#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""手機版走查（2026-12-23 改版驗收）：三種身分把每個看得到的功能走一遍。

用法：python3 test/e2e/mobile_walk.py <樹> <輸出資料夾> [--role admin|manager|staff|all]
       [--width 390,375,320] [--fz std,xl] [--only 模組[,模組]] [--no-scenarios] [--silent-wait 16]

身分與權限：walk_backend.mjs 把 <樹> 的 apps-script/platform/*.gs 載進 vm，用程式預設規則算
（admin＝系統管理者、manager＝門市店長 sm、staff＝門市一般正職 ft）。
嵌入頁（考勤／排班／營運工具／貨單…）一律換假頁（walk_common.FakeEmbeds），外網全擋。

互動流程用第一個寬度＋第一個字體跑一次；版面檢查（橫捲、切字）在每個到過的畫面原地
切換所有「寬度×字體」組合檢查。任何一格不合格 → 結束碼 1。
輸出：results.md（每功能一列）、results.json（含失敗細節）、items.md（各身分看得到哪些項目）、
      shots/<身分>/<模組>.png（第一個寬度，從「功能」點進去的第一個畫面）。
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402
import cashbook_mock  # noqa: E402
import walk_common as W  # noqa: E402

from playwright.sync_api import sync_playwright  # noqa: E402

# ------------------------------------------------------------
# 所有 DOM 選擇器集中在這裡。圖示頁的節點名稱是暫定的（改版的人定案後只改這裡）。
# 返回鈕／標題／底部四格是 platform/shell.js 現有的屬性。
# ------------------------------------------------------------
SELECTORS = {
    'icon_menu': '[data-role="icon-menu"]',
    'icon_tile': '[data-role="icon-tile"][data-view]',          # 在 icon_menu 裡面
    'icon_badge': '.badge, .ma-badge, [data-role="icon-badge"]',  # 在格子裡面
    'back': '.m-bar [data-m-act="back"]',
    'title': '.m-bar .m-title',
    'mbar': '[data-role="m-bar"]',
    'tab': '[data-role="m-tabs"] [data-m-tab="%s"]',
    'module_tile': '[data-role="m-grid"][data-kind="apps"] [data-role="m-tile"][data-module="%s"]',
    'all_module_tiles': '[data-role="m-grid"][data-kind="apps"] [data-role="m-tile"][data-module]',
    'view_nav': '[data-role="view-nav"]',
    # 首頁／待處理裡「點了會進某功能」的列
    'todo_row': '[data-role="view-content"] [data-role="alert-row"][data-target]:visible',   # :visible 是 Playwright 寫法
    # 要檢查文字沒被切的元件
    'clip': '[data-role="icon-tile"], [data-role="m-tile"], .m-row, .m-list > *, .m-card, button, a.btn, .btn, .m-title',
}

WIDTH_H = 844
FZ = {'std': 1, 'big': 2, 'xl': 3}
ROLE_ZH = {'admin': '管理員', 'manager': '門市店長', 'staff': '一般正職'}
COLUMNS = [('entry', '入口'), ('tiles_badge', '紅數字'), ('tablink', '新分頁連結'), ('title', '項目標題'), ('notabs', '無分頁列'),
           ('back', '返回鈕順序'), ('gesture', '手勢順序'), ('mixed', '鈕＋手勢混用'), ('reenter', '再進來'),
           ('noreload', '嵌入不重載'), ('todo', '待處理直達'), ('home', '首頁提醒直達'), ('sc_select', '要選店'),
           ('sc_loginfail', '登入失敗'), ('sc_silent', '沒回應'), ('sc_switch', '換店變少'), ('sc_two', '剩兩項'),
           ('sc_one', '剩一項'), ('hscroll', '橫向捲動'), ('clip', '文字被切'), ('console', 'console')]

_STATE_JS = """(S) => {
  const vis = (el) => { if (!el || !el.getClientRects().length) return false; if (el.closest('[hidden]')) return false;
    const c = getComputedStyle(el); return c.visibility !== 'hidden' && +c.opacity !== 0; };
  const q = (s) => Array.from(document.querySelectorAll(s));
  const menu = q(S.icon_menu).find(vis) || null;
  const tiles = menu ? Array.from(menu.querySelectorAll(S.icon_tile)).filter(vis).map((t) => {
    const b = Array.from(t.querySelectorAll(S.icon_badge)).filter(vis)[0];
    const clone = t.cloneNode(true); clone.querySelectorAll(S.icon_badge).forEach((x) => x.remove());
    return { view: t.getAttribute('data-view'), name: clone.textContent.trim(), badge: b ? b.textContent.trim() : '' };
  }) : [];
  const nav = document.querySelector(S.view_nav);
  const navItems = nav && vis(nav) ? Array.from(nav.querySelectorAll('[data-view]')).filter(vis).map((b) => b.getAttribute('data-view')) : [];
  const navAll = nav && vis(nav) ? Array.from(nav.querySelectorAll('.nav-item[data-view]')).map((b) => ({ view: b.getAttribute('data-view'),
      name: (b.querySelector('span') || b).textContent.trim() })) : [];
  const moreBtn = nav ? Array.from(nav.querySelectorAll('[data-vt-more]')).filter(vis).length : 0;
  const bar = document.querySelector(S.mbar); const title = document.querySelector(S.title); const back = document.querySelector(S.back);
  const content = document.querySelector('[data-role="view-content"]');
  const frame = content ? Array.from(content.querySelectorAll('iframe')).find(vis) : null;
  let iframe = null;
  if (frame) { const r = frame.getBoundingClientRect(); const x = Math.min(innerWidth - 2, Math.max(1, r.left + r.width / 2));
    const y = Math.min(innerHeight - 90, Math.max(1, r.top + Math.min(r.height / 2, 120))); const hit = document.elementFromPoint(x, y);
    iframe = { w: Math.round(r.width), h: Math.round(r.height), uncovered: hit === frame }; }
  return { hash: location.hash, page: bar ? bar.getAttribute('data-page') : '', title: title ? title.textContent.trim() : '',
    icon: !!menu, tiles, navItems, navAll, moreBtn, back: vis(back), iframe,
    text: content ? (content.innerText || '').trim().slice(0, 300) : '',
    down: q('[data-role$="-down"]').filter(vis).length,
    links: q('a[href]').filter(vis).map((a) => a.getAttribute('href')) };
}"""

_LAYOUT_JS = """(S) => {
  const de = document.documentElement; const vw = de.clientWidth;
  const h = []; const cut = [];
  const desc = (el) => { let s = el.tagName.toLowerCase(); if (el.getAttribute('data-role')) s += '[data-role=' + el.getAttribute('data-role') + ']';
    else if (typeof el.className === 'string' && el.className) s += '.' + el.className.trim().split(/\\s+/).join('.');
    return s + ' 「' + (el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 24) + '」'; };
  const xScroller = (el) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const o = getComputedStyle(p).overflowX; if ((o === 'auto' || o === 'scroll') && p.scrollWidth > p.clientWidth + 1) return true; } return false; };
  const shown = (el) => { if (!el.getClientRects().length || el.closest('[hidden]')) return false; const c = getComputedStyle(el); return c.visibility !== 'hidden' && +c.opacity !== 0; };
  if (de.scrollWidth > de.clientWidth) h.push('document ' + de.scrollWidth + '>' + de.clientWidth);
  if (document.body.scrollWidth > de.clientWidth) h.push('body ' + document.body.scrollWidth + '>' + de.clientWidth);
  for (const s of ['.app-main', '.page', '[data-role="view-content"]', S.icon_menu]) {
    const el = document.querySelector(s); if (!el) continue; const o = getComputedStyle(el).overflowX;
    if ((o === 'auto' || o === 'scroll') && el.scrollWidth > el.clientWidth + 1) h.push(s + ' ' + el.scrollWidth + '>' + el.clientWidth); }
  if (h.length) { const off = Array.from(document.body.querySelectorAll('*')).filter((e) => shown(e) && e.getBoundingClientRect().right > vw + 1 && !xScroller(e));
    off.slice(0, 3).forEach((e) => h.push('超出右緣 ' + desc(e))); }
  const textNodes = (root) => { const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); const out = []; let n;
    while ((n = w.nextNode())) { const p = n.parentElement; if (!n.textContent.trim() || !p || /^(SCRIPT|STYLE|OPTION)$/.test(p.tagName) || !shown(p)) continue; out.push(n); } return out; };
  const rects = (n) => { const r = document.createRange(); r.selectNodeContents(n); return Array.from(r.getClientRects()).filter((x) => x.width >= 1); };
  for (const el of Array.from(document.querySelectorAll(S.clip))) {
    if (!shown(el)) continue; const box = el.getBoundingClientRect(); if (box.width < 2 || box.height < 2) continue;
    const c = getComputedStyle(el); const why = [];
    // scroll 尺寸只看「會把內容裁掉」的元素（overflow 不是 visible）；沒裁的元素字跑出框，靠下面的文字矩形抓
    if (c.display !== 'inline') {
      if (c.overflowX !== 'visible' && el.scrollWidth > el.clientWidth + 1) why.push('寬 ' + el.scrollWidth + '>' + el.clientWidth);
      if (c.overflowY !== 'visible' && el.scrollHeight > el.clientHeight + 1) why.push('高 ' + el.scrollHeight + '>' + el.clientHeight); }
    for (const n of textNodes(el)) {
      let abs = false; for (let p = n.parentElement; p && p !== el; p = p.parentElement) if (getComputedStyle(p).position === 'absolute') { abs = true; break; }
      // 上下只比「字身」（行中心 ± 半個字級）：Range 矩形含字型上下留白，大字配緊行高的按鈕會誤判
      const fs = parseFloat(getComputedStyle(n.parentElement).fontSize) || 0;
      if (!abs) for (const r of rects(n)) { const mid = (r.top + r.bottom) / 2, half = Math.min(r.height, fs) / 2;
        if (r.left < box.left - 1 || r.right > box.right + 1 || mid - half < box.top - 1.5 || mid + half > box.bottom + 1.5) { why.push('字超出框「' + n.textContent.trim().slice(0, 12) + '」'); break; } }
      for (let p = n.parentElement; p && el.contains(p) && p !== el; p = p.parentElement) { const s = getComputedStyle(p);
        if (s.display !== 'inline' && (s.overflowX !== 'visible' || s.textOverflow === 'ellipsis') && (p.scrollWidth > p.clientWidth + 1)) { why.push('字被省略「' + n.textContent.trim().slice(0, 12) + '」'); break; } } }
    if (why.length) cut.push(desc(el) + '：' + Array.from(new Set(why)).join('、'));
  }
  for (const n of textNodes(document.body)) { if (xScroller(n.parentElement)) continue;
    if (rects(n).some((r) => r.right > vw + 1 && r.left < vw || r.left < -1 && r.right > 0)) cut.push('超出畫面 ' + desc(n.parentElement)); }
  return { hscroll: h, clip: Array.from(new Set(cut)) };
}"""


# ------------------------------------------------------------
# 本機權限後端（node 子程序）
# ------------------------------------------------------------

def start_backend(tree):
    node = shutil.which('node') or os.path.expanduser('~/.local/node/bin/node')
    port = W.free_port()
    env = dict(os.environ, TREE=tree, PORT=str(port))
    proc = subprocess.Popen([node, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'walk_backend.mjs')],
                            env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, universal_newlines=True)
    lines = []
    while True:
        line = proc.stdout.readline()
        if not line:
            raise SystemExit('walk_backend.mjs 沒起來：\n' + ''.join(lines[-20:]))
        lines.append(line)
        if line.startswith('READY '):
            return proc, 'http://127.0.0.1:%d' % port, json.loads(line[6:])


class Walk:
    def __init__(self, browser, tree, base, backend, role, account, args):
        self.role, self.account, self.args = role, account, args
        self.base, self.backend = base, backend
        self.width, self.fz = args.widths[0], args.fzs[0]
        self.cur_w, self.cur_fz = self.width, 1
        self.embeds = W.FakeEmbeds(role)
        self.mock = common.MockBackend(base)
        self.unknown, self.errors = [], []
        self.ctx = browser.new_context(viewport={'width': self.width, 'height': WIDTH_H}, timezone_id='Asia/Taipei',
                                       locale='zh-TW', reduced_motion='reduce', has_touch=True)
        self.ctx.route(W.EXTERNAL, self.route)
        self.page = self.ctx.new_page()
        self.page.set_default_timeout(5000)
        self.page.on('console', lambda m: m.type == 'error' and self.errors.append(W.console_text(m)))
        self.page.on('pageerror', lambda e: self.errors.append('pageerror: %s' % e))
        self.inflight = W.Inflight(self.page)
        self.shots = os.path.join(args.out, 'shots', role)
        os.makedirs(self.shots, exist_ok=True)
        self.rows = {}
        self.items = {}          # module -> [(id, name, badge)]
        self.shown = {}          # module -> 畫面上實際看到的項目名稱
        self.mods = []
        self.extra = []          # 身分層級的發現

    # ---- 假後端 ----
    def route(self, route):
        req = route.request
        url = req.url
        if W.is_embed_document(req):
            return self.embeds.fulfill(route)
        if req.method == 'OPTIONS':
            return W.json_reply(route, {})
        if '/purchase/api/' in url:
            return W.json_reply(route, W.PURCHASE_COUNTS)
        if '/__gw/' in url:
            return W.json_reply(route, {'ok': True})
        if '/platform/svc/ai-help' in url:
            return W.json_reply(route, {'ok': True, 'data': {'on': False, 'reason': 'off', 'left_today': 0}})
        path = url.split('?')[0]
        if path.endswith('/platform/proxy'):
            status, obj = self.proxy(json.loads(req.post_data or '{}'))
            return W.json_reply(route, obj, status)
        if path.endswith('/platform/api'):
            return W.json_reply(route, self.platform(req.post_data or '{}'))
        self.unknown.append(url)
        return route.fulfill(status=204, body='')

    def platform(self, raw):
        body = json.loads(raw)
        action = body.get('action')
        if action == 'ssoTicket':
            aud = (body.get('payload') or {}).get('aud')
            self.embeds.tickets[aud] = self.embeds.tickets.get(aud, 0) + 1
            return {'ok': True, 'data': {'ticket': W.FAKE_TICKET}}
        if action == 'myPrefsGet':
            return {'ok': True, 'data': {'alerts_off': [], 'font_size': self.cur_fz, 'updated_at': ''}}
        if action == 'myPrefsSave':
            return {'ok': True, 'data': {'alerts_off': [], 'font_size': self.cur_fz, 'updated_at': ''}}
        r = urllib.request.urlopen(urllib.request.Request(self.backend + '/platform/api', data=raw.encode('utf-8'),
                                                          method='POST'), timeout=20)
        return json.loads(r.read().decode('utf-8'))

    def proxy(self, body):
        ns, action = body.get('ns'), body.get('action')
        payload = body.get('payload') or {}
        if ns == 'audit':
            if action in ('markOpsRest', 'cancelOpsRest'):
                return 200, self.audit_rest(action, payload)
            return 200, self.mock.audit_fixture
        if ns == 'attendance':
            if action == 'attAlerts':
                return 200, W.ATT_ALERTS
            if action == 'ckAlerts':
                return 200, W.CK_ALERTS
            items = W.ATT_PENDING if action == 'reqPending' else []
            return 200, {'ok': True, 'data': {'items': items, 'partial': False, 'asOf': ''}}
        if ns == 'schedule':
            return 200, W.SCHED_ALERTS
        if ns == 'dorm':
            flat = dict(payload, action=action)
            flat['pass'] = common.DORM_SECRET
            return 200, self.mock.dorm_action(action, flat)
        if ns == 'cashbook':
            return cashbook_mock.proxy(self.mock, dict(body, token='e2e-token-admin'))
        return 200, {'ok': True, 'data': {}}

    def audit_rest(self, action, payload):
        """營運稽核「本月不稽核」／取消：寫進這次走查記憶體裡的假資料（照真後端：已稽核的月份擋下、取消只刪輪休那筆）"""
        fx = self.mock.audit_fixture
        store, month = payload.get('store'), payload.get('month')
        key = '%s_%s' % (store, month)
        recs = [r for r in fx['ops_records'] if not (r['record_key'] == key and r['status'] == '輪休')]
        if action == 'markOpsRest':
            if any(r['record_key'] == key for r in recs):
                return {'ok': False, 'error': '這家店這個月已經稽核過，不能改成本月不稽核'}
            recs.append({'record_key': key, 'store': store, 'month': month, 'status': '輪休', 'audit_date': month + '-01'})
        fx['ops_records'] = recs
        return {'ok': True}

    # ---- 基本動作 ----
    def settle(self, quiet=360, max_ms=7000):
        W.settle(self.page, self.inflight, quiet_ms=quiet, max_ms=max_ms)

    def state(self):
        return self.page.evaluate(_STATE_JS, SELECTORS)

    def size(self, width, fz):
        if width != self.cur_w:
            self.page.set_viewport_size({'width': width, 'height': WIDTH_H})
            self.cur_w = width
        if fz != self.cur_fz:
            self.cur_fz = fz
            got = self.page.evaluate("""async (c) => { const m = await import('/platform/font-size.js'); m.choose(c);
                return document.documentElement.getAttribute('data-fz'); }""", fz)
            if got != str(fz):
                raise SystemExit('字體大小沒設上：要 %d 得到 %s' % (fz, got))

    def open(self, hash_):
        """整頁重載到某個網址（歷史紀錄只剩它前面一筆 about:blank）"""
        pg = self.page
        pg.goto('about:blank')
        pg.goto(self.base + '/index.html' + hash_)
        pg.wait_for_selector('[data-role="view-content"]', state='attached', timeout=15000)
        self.settle()
        now = pg.evaluate("document.documentElement.getAttribute('data-fz')")
        if now != str(self.cur_fz):
            want, self.cur_fz = self.cur_fz, int(now or 1)
            self.size(self.cur_w, want)
            self.settle()

    def click(self, selector, nth=0):
        try:
            self.page.locator(selector).nth(nth).click(timeout=3000)
        except Exception as e:
            return '點不到 %s（%s）' % (selector, str(e).splitlines()[0][:80])
        self.settle()
        return ''

    def back_button(self):
        return self.click(SELECTORS['back'])

    def gesture(self):
        self.page.go_back()
        self.settle()

    def embed_frame(self):
        for f in self.page.frames:
            if f != self.page.main_frame and f.url.startswith('http'):
                return f
        return None

    def open_module(self, mid):
        """功能頁點磚；動態分頁的模組再等假嵌入頁把分頁清單送到"""
        err = self.click(SELECTORS['module_tile'] % mid)
        if not err and mid in W.DYNAMIC and self.embeds.scenario == 'normal':
            for _ in range(40):
                f = self.embed_frame()
                try:
                    if f and f.evaluate('window.__navSent || 0'):
                        break
                except Exception:
                    pass
                self.page.wait_for_timeout(100)
            self.settle()
        return err

    def open_item(self, mid, vid):
        """從目前畫面進到某一項：有圖示頁點格子；沒有就照使用者在舊版的做法點分頁（收在「⋯」的先打開）"""
        tile = '%s %s[data-view="%s"]' % (SELECTORS['icon_menu'], '[data-role="icon-tile"]', vid)
        if self.state()['icon']:
            return self.click(tile)
        tab = '%s .nav-item[data-view="%s"]' % (SELECTORS['view_nav'], vid)
        if self.page.locator(tab).count():
            if self.page.locator(tab).first.is_visible():
                return self.click(tab)
            more = self.page.locator(SELECTORS['view_nav'] + ' [data-vt-more]')
            if more.count() and more.first.is_visible():
                err = self.click(SELECTORS['view_nav'] + ' [data-vt-more]')
                return err or self.click('%s .vt-menu [data-view="%s"]' % (SELECTORS['view_nav'], vid))
        self.page.evaluate('(h) => { location.hash = h; }', '#/%s/%s' % (mid, vid))
        self.settle()
        return ''

    # ---- 記錄 ----
    def put(self, mid, key, ok, why=''):
        """同一格多次檢查：任何一次不合格就是不合格"""
        cell = self.rows[mid]['checks'].setdefault(key, {'ok': True, 'why': []})
        if not ok:
            cell['ok'] = False
            if why and why not in cell['why'] and len(cell['why']) < 40:
                cell['why'].append(why)

    def sweep(self, mid, where):
        found = {'hscroll': [], 'clip': []}
        for width in self.args.widths:
            for fz in self.args.fzs:
                self.size(width, fz)
                self.page.wait_for_timeout(90)
                r = self.page.evaluate(_LAYOUT_JS, SELECTORS)
                for k in found:
                    found[k] += ['%d/%s %s｜%s' % (width, [n for n, v in FZ.items() if v == fz][0], where, x) for x in r[k]]
        self.size(self.width, self.fz)
        self.page.wait_for_timeout(60)
        for k in found:
            self.put(mid, k, not found[k], found[k][0] if found[k] else '')
            cell = self.rows[mid]['checks'][k]
            cell.setdefault('all', []).extend(found[k])

    def is_icon_page(self, st, items):
        return st['icon'] and len(st['tiles']) == len(items) and [t['view'] for t in st['tiles']] == [i[0] for i in items]

    def where(self, st):
        return '畫面：page=%s hash=%s 標題=%s 圖示頁=%s 格數=%d 分頁=%d' % (
            st['page'], st['hash'], st['title'], '有' if st['icon'] else '沒有', len(st['tiles']), len(st['navItems']))

    # ---- 主流程 ----
    def login(self):
        pg = self.page
        pg.goto(self.base + '/index.html')
        pg.fill('#login-username', self.account['username'])
        pg.fill('#login-password', self.account['password'])
        pg.click('[data-role="submit"]')
        pg.wait_for_selector('[data-role="view-content"]', state='attached', timeout=15000)
        self.settle()
        self.size(self.width, self.fz)
        self.manifests = pg.evaluate("""async () => { const r = await import('/platform/registry.js');
          return (await r.loadManifests(() => true)).map((m) => ({ id: m.id, name: m.name, requires: m.requires,
            dynamic: !!m.dynamicTabs, tabLink: m.tabLink ? m.tabLink.href : '',
            views: m.views.map((v) => ({ id: v.id, name: v.name, requires: v.requires || [] })) })); }""")
        perms = self.account['perms']
        can = lambda p: p == 'platform.login' or '*' in perms or p in perms
        for m in self.manifests:
            if not any(can(p) for p in m['requires']):
                continue
            if m['dynamic']:
                items = [(t['id'], t['label'], t['badge']) for t in self.embeds.tabs(m['id'])]
            else:
                items = [(v['id'], v['name'], None) for v in m['views'] if not v['requires'] or any(can(p) for p in v['requires'])]
            self.mods.append(m)
            self.items[m['id']] = items

    def walk_module(self, m):
        mid, items, n = m['id'], self.items[m['id']], len(self.items[m['id']])
        self.rows[mid] = {'role': self.role, 'module': mid, 'name': m['name'], 'n': n, 'checks': {}}
        err0 = len(self.errors)
        self.embeds.scenario, self.embeds.count = 'normal', None
        self.open('#/apps')
        aud = 'purchase' if mid == 'purchase' else 'store'
        loads0, tickets0 = self.embeds.loads.get(mid, 0), self.embeds.tickets.get(aud, 0)
        err = self.open_module(mid)
        if err:
            self.put(mid, 'entry', False, err)
            return
        st = self.state()
        self.page.screenshot(path=os.path.join(self.shots, mid + '.png'))
        shown = st['tiles'] or st['navAll']
        self.shown[mid] = [x['name'] for x in shown] or ['（殼沒顯示清單或分頁，直接進內容：%s）' % st['title']]

        if n >= 3:
            self.put(mid, 'entry', self.is_icon_page(st, items),
                     '%s（應 %d 格）｜%s' % ('圖示頁的格數或順序不對' if st['icon'] else '沒有圖示頁', n, self.where(st)))
            if st['icon']:
                self.put(mid, 'entry', st['title'] == m['name'] and not st['navItems'], '圖示頁標題應是模組名、不可有分頁列｜' + self.where(st))
                self.put(mid, 'entry', [t['name'] for t in st['tiles']] == [i[1] for i in items],
                         '格子名稱不對：%s' % [t['name'] for t in st['tiles']])
            if any(i[2] is not None for i in items):
                got = {t['view']: t['badge'] for t in st['tiles']}
                want = {i[0]: (str(i[2]) if i[2] else '') for i in items}
                self.put(mid, 'tiles_badge', got == want, '格子紅數字 %s 應為 %s' % (got, want))
            if m['tabLink']:
                self.put(mid, 'tablink', st['icon'] and m['tabLink'] in st['links'], '圖示頁上沒有「在新分頁開啟」連結')
        else:
            ok = not st['icon'] and (bool(st['text']) or bool(st['iframe']))
            self.put(mid, 'entry', ok, '%d 項應直接進內容｜%s' % (n, self.where(st)))
            want_nav = 2 if n == 2 else 0
            self.put(mid, 'entry', len(st['navItems']) == want_nav,
                     '%d 項時上方切換應有 %d 顆，實際 %d' % (n, want_nav, len(st['navItems'])))
            if m['tabLink']:
                self.put(mid, 'tablink', m['tabLink'] in st['links'], '畫面上沒有「在新分頁開啟」連結')
        self.sweep(mid, '入口')

        # 逐項
        for idx, (vid, name, _b) in enumerate(items):
            if n >= 3:
                err = self.open_item(mid, vid)
            elif idx:
                err = self.open_item(mid, vid)
            else:
                err = ''
            if err:
                self.put(mid, 'title', False, err)
                continue
            st = self.state()
            if n >= 3:
                self.put(mid, 'title', st['title'] == name and not st['icon'], '點「%s」後標題是「%s」%s' % (name, st['title'], '（仍在圖示頁）' if st['icon'] else ''))
                self.put(mid, 'notabs', not st['navItems'] and not st['moreBtn'], '「%s」上方還有分頁列（%d 顆）' % (name, len(st['navItems'])))
            if st['iframe']:
                self.put(mid, 'entry', st['iframe']['uncovered'], '「%s」嵌入頁被蓋住' % name)
            self.sweep(mid, '項目 %s' % name)
            if n >= 3:
                err = self.back_button() if st['back'] else '沒有返回鈕'
                st = self.state()
                self.put(mid, 'back', not err and self.is_icon_page(st, items) and st['title'] == m['name'],
                         '從「%s」按返回應到圖示頁｜%s %s' % (name, err, self.where(st)))
                if not st['icon']:          # 沒回到圖示頁：從功能頁再點進去接著驗（不整頁重載，重載次數才算得準）
                    if st['page'] != 'apps':
                        self.click(SELECTORS['tab'] % 'apps')
                    self.open_module(mid)

        # 最後一段：回「功能」
        err = self.back_button()
        st = self.state()
        self.put(mid, 'back', not err and st['page'] == 'apps', '最後按返回應回「功能」｜%s %s' % (err, self.where(st)))
        # 再從功能點進來：≥3 要回到圖示頁（不是停在上次那一項）
        if st['page'] == 'apps':
            self.open_module(mid)
            st = self.state()
            if n >= 3:
                self.put(mid, 'reenter', self.is_icon_page(st, items), '再從功能進來應是圖示頁｜' + self.where(st))
            else:
                self.put(mid, 'reenter', not st['icon'], self.where(st))
        if mid in W.DYNAMIC:
            loads, tickets = self.embeds.loads.get(mid, 0) - loads0, self.embeds.tickets.get(aud, 0) - tickets0
            # 貨單的首頁張數也會換券，所以券數只在營運系統三個模組斷言
            self.put(mid, 'noreload', loads == 1 and (mid == 'purchase' or tickets == 1),
                     '嵌入頁載入 %d 次、換券 %d 次（應各 1）' % (loads, tickets))

        self.gestures(m)
        self.put(mid, 'console', len(self.errors) == err0, ' ／ '.join(self.errors[err0:][:3]))

    def gestures(self, m):
        mid, items, n = m['id'], self.items[m['id']], len(self.items[m['id']])

        def fresh():
            self.open('#/apps')
            return self.open_module(mid)

        if n >= 3:
            vid, name = items[0][0], items[0][1]
            # 兩次手勢
            fresh()
            self.open_item(mid, vid)
            self.gesture()
            a = self.state()
            self.put(mid, 'gesture', self.is_icon_page(a, items), '「%s」手勢上一頁應到圖示頁｜%s' % (name, self.where(a)))
            self.gesture()
            b = self.state()
            self.put(mid, 'gesture', b['page'] == 'apps', '圖示頁手勢上一頁應到「功能」｜' + self.where(b))
            # 返回鈕之後接手勢：返回鈕不可多疊一層歷史
            fresh()
            self.open_item(mid, vid)
            self.back_button()
            self.gesture()
            c = self.state()
            self.put(mid, 'mixed', c['page'] == 'apps', '返回鈕回圖示頁後，手勢應到「功能」｜' + self.where(c))
            fresh()
            self.open_item(mid, vid)
            self.gesture()
            self.back_button()
            d = self.state()
            self.put(mid, 'mixed', d['page'] == 'apps', '手勢回圖示頁後，返回鈕應到「功能」｜' + self.where(d))
        else:
            fresh()
            if n == 2:
                self.open_item(mid, items[1][0])
            self.gesture()
            a = self.state()
            self.put(mid, 'gesture', a['page'] == 'apps', '手勢上一頁應回「功能」（與返回鈕相同）｜' + self.where(a))

    # ---- 待處理／首頁提醒直達 ----
    def walk_rows(self, source):
        key = 'todo' if source == 'todo' else 'home'
        page_hash = '#/%s' % source

        def fresh():
            self.open(page_hash)
            self.settle(quiet=800, max_ms=9000)

        fresh()
        count = self.page.locator(SELECTORS['todo_row']).count()
        self.extra.append('%s頁可點的提醒列 %d 列' % ('待處理' if source == 'todo' else '首頁', count))
        self.sweep_page(source)
        done = {}
        for i in range(min(count, 40)):
            fresh()
            if i >= self.page.locator(SELECTORS['todo_row']).count():
                break
            row = self.page.locator(SELECTORS['todo_row']).nth(i)
            target = row.get_attribute('data-target') or ''
            label = ' '.join(row.inner_text().split())[:30]
            mid = target[2:].split('/')[0] if target.startswith('#/') else ''
            if mid not in self.rows:
                continue
            vid_target = target.split('?')[0].split('/')
            vid_target = vid_target[2] if len(vid_target) > 2 else ''
            if done.get((mid, vid_target)) or sum(1 for k in done if k[0] == mid) >= 2:
                continue
            done[(mid, vid_target)] = True
            self.embeds.scenario, self.embeds.count = 'normal', None
            items = self.items[mid]
            names = {x[0]: x[1] for x in items}
            n = len(items)
            err = self.click(SELECTORS['todo_row'], i)
            if mid in W.DYNAMIC:
                self.page.wait_for_timeout(500)
                self.settle()
            st = self.state()
            if err:
                self.put(mid, key, False, err)
                continue
            vid = st['hash'].split('?')[0].split('/')
            vid = vid[2] if len(vid) > 2 else vid_target
            self.put(mid, key, not st['icon'], '點「%s」應直達那一項，卻是圖示頁（這列若本來沒指定項目，停在圖示頁是否可接受要人判斷）' % label)
            if n >= 3:
                self.put(mid, key, vid in names and st['title'] == names.get(vid), '點「%s」後標題「%s」應為「%s」' % (label, st['title'], names.get(vid, vid)))
                self.put(mid, key, not st['navItems'], '點「%s」後上方還有分頁列' % label)
                self.back_button()
                a = self.state()
                self.put(mid, key, self.is_icon_page(a, items), '直達後按返回應到圖示頁｜' + self.where(a))
                self.back_button()
                b = self.state()
                self.put(mid, key, b['page'] == source, '圖示頁再返回應回%s｜%s' % (source, self.where(b)))
                fresh()
                self.click(SELECTORS['todo_row'], i)
                self.gesture()
                c = self.state()
                self.put(mid, key, self.is_icon_page(c, items), '直達後手勢上一頁應到圖示頁｜' + self.where(c))
                self.gesture()
                d = self.state()
                self.put(mid, key, d['page'] == source, '再手勢應回%s｜%s' % (source, self.where(d)))
            else:
                self.back_button()
                a = self.state()
                self.put(mid, key, a['page'] == source, '返回應回%s｜%s' % (source, self.where(a)))
                fresh()
                self.click(SELECTORS['todo_row'], i)
                self.gesture()
                c = self.state()
                self.put(mid, key, c['page'] == source, '手勢應回%s｜%s' % (source, self.where(c)))

    def sweep_page(self, name):
        key = {'home': '（首頁）', 'todo': '（待處理頁）', 'apps': '（功能頁）', 'account': '（我的頁）'}[name]
        if key not in self.rows:
            self.rows[key] = {'role': self.role, 'module': key, 'name': key, 'n': '', 'checks': {}}
        err0 = len(self.errors)
        self.sweep(key, key)
        self.page.screenshot(path=os.path.join(self.shots, '_page_%s.png' % name))
        self.put(key, 'console', len(self.errors) == err0, ' ／ '.join(self.errors[err0:][:3]))

    # ---- 嵌入頁情境 ----
    def scenarios(self, m):
        mid = m['id']
        full = self.items[mid]
        n = len(full)
        err0 = len(self.errors)

        def start(scenario, count=None):
            self.embeds.scenario, self.embeds.count = scenario, count
            self.open('#/apps')
            return self.open_module(mid)

        def shows_embed(st, key, what):
            self.put(mid, key, bool(st['iframe']) and st['iframe']['uncovered'] and st['iframe']['h'] > 150 and not st['icon'],
                     '%s：應看得到嵌入頁原本畫面｜iframe=%s %s' % (what, st['iframe'], self.where(st)))

        start('select')
        st = self.state()
        shows_embed(st, 'sc_select', '要先選店')
        f = self.embed_frame()
        if f:
            try:
                f.click('#pick', timeout=2000)
                self.settle(quiet=600)
                st = self.state()
                if n >= 3:
                    self.put(mid, 'sc_select', self.is_icon_page(st, full), '選完店應出現圖示頁｜' + self.where(st))
            except Exception as e:
                self.put(mid, 'sc_select', False, '嵌入頁裡的選店鈕點不到：%s' % str(e).splitlines()[0][:80])

        start('loginfail')
        shows_embed(self.state(), 'sc_loginfail', '登入失敗')

        start('silent')
        st = self.state()
        self.put(mid, 'sc_silent', not st['icon'] and (bool(st['iframe']) or '載入' in st['text']), '剛進去應是載入中或嵌入頁｜' + self.where(st))
        self.page.wait_for_timeout(int(self.args.silent_wait * 1000))
        st = self.state()
        shows_embed(st, 'sc_silent', '完全沒回應（%s 秒後）' % self.args.silent_wait)
        if self.args.silent_wait >= 16:
            self.put(mid, 'sc_silent', st['down'] > 0, '逾時後沒看到「暫時連不上」提示')

        if n > 3:
            fewer = self.embeds.tabs(mid, 3)
            left = [(t['id'], t['label'], t['badge']) for t in fewer]
            start('normal')
            self.embed_frame().evaluate('(l) => window.__switchStore(l)', fewer)
            self.settle(quiet=600)
            st = self.state()
            self.put(mid, 'sc_switch', self.is_icon_page(st, left), '在圖示頁換店後應剩 3 格｜' + self.where(st))
            start('normal')
            self.open_item(mid, full[0][0])
            self.embed_frame().evaluate('(l) => window.__switchStore(l)', fewer)
            self.settle(quiet=600)
            self.back_button()
            st = self.state()
            self.put(mid, 'sc_switch', self.is_icon_page(st, left), '在項目內換店後返回，圖示頁應剩 3 格｜' + self.where(st))

        if n >= 2:
            start('normal', 2)
            st = self.state()
            self.put(mid, 'sc_two', not st['icon'] and len(st['navItems']) == 2, '只送兩項應直接進、上方兩顆切換｜' + self.where(st))
            if len(st['navItems']) == 2:
                self.open_item(mid, full[1][0])
                self.back_button()
                st = self.state()
                self.put(mid, 'sc_two', st['page'] == 'apps', '兩項切換後返回應到「功能」｜' + self.where(st))
        start('normal', 1)
        st = self.state()
        self.put(mid, 'sc_one', not st['icon'] and not st['navItems'], '只送一項應直接進、沒有切換｜' + self.where(st))
        self.back_button()
        st = self.state()
        self.put(mid, 'sc_one', st['page'] == 'apps', '返回應到「功能」｜' + self.where(st))

        self.embeds.scenario, self.embeds.count = 'normal', None
        errs = self.errors[err0:]
        if errs:
            self.put(mid, 'console', False, ' ／ '.join(errs[:3]))

    def run(self):
        self.login()
        only = self.args.only
        mods = [m for m in self.mods if not only or m['id'] in only]
        self.open('#/apps')
        tiles = self.page.eval_on_selector_all(SELECTORS['all_module_tiles'], "els => els.map(e => e.getAttribute('data-module'))")
        want = sorted(m['id'] for m in self.mods)
        if sorted(tiles) != want:
            self.extra.append('功能頁的磚與權限算出的不一致：畫面 %s／應為 %s' % (sorted(tiles), want))
        for m in mods:
            print('[%s] %s（%d 項）' % (self.role, m['name'], len(self.items[m['id']])), flush=True)
            self.safely(m['id'], lambda: self.walk_module(m))
        if not only:
            for name in ('apps', 'account'):
                self.open('#/' + name)
                self.sweep_page(name)
        for source in ('todo', 'home'):
            print('[%s] 從%s直達' % (self.role, '待處理' if source == 'todo' else '首頁'), flush=True)
            self.safely(None, lambda: self.walk_rows(source))
        if not self.args.no_scenarios:
            for m in mods:
                if m['id'] in W.DYNAMIC:
                    print('[%s] %s 嵌入頁情境' % (self.role, m['name']), flush=True)
                    self.safely(m['id'], lambda: self.scenarios(m))

    def safely(self, mid, fn):
        """走查本身出錯要看得見、也不能讓後面的功能不跑"""
        try:
            fn()
        except Exception as e:
            msg = '走查中斷：%s' % str(e).splitlines()[0][:200]
            self.extra.append('%s %s' % (mid or '', msg))
            if mid and mid in self.rows:
                self.put(mid, 'entry', False, msg)
            try:
                self.size(self.width, self.fz)
            except Exception:
                pass


def cell_text(row, key):
    c = row['checks'].get(key)
    if c is None:
        return '—'
    return 'OK' if c['ok'] else 'NG'


def write_reports(out, tree, args, walks):
    rows = [r for w in walks for r in w.rows.values()]
    cols = [(k, t) for k, t in COLUMNS if any(k in r['checks'] for r in rows)]
    total = sum(len(r['checks']) for r in rows)
    fail = sum(1 for r in rows for c in r['checks'].values() if not c['ok'])
    failed = lambda k: sum(1 for r in rows if k in r['checks'] and not r['checks'][k]['ok'])
    no_icon = sum(1 for r in rows if isinstance(r['n'], int) and r['n'] >= 3 and
                  any('沒有圖示頁' in x for x in r['checks'].get('entry', {}).get('why', [])))
    big = sum(1 for r in rows if isinstance(r['n'], int) and r['n'] >= 3)
    summary = ('SUMMARY roles=%d features=%d checks=%d pass=%d fail=%d | 三項以上功能=%d 其中沒有圖示頁=%d | '
               '橫向捲動NG=%d 文字被切NG=%d consoleNG=%d' % (len(walks), sum(1 for r in rows if isinstance(r['n'], int)), total,
                                                       total - fail, fail, big, no_icon, failed('hscroll'), failed('clip'), failed('console')))
    lines = ['# 手機版走查', '', '- 樹：%s' % tree, '- 寬度 %s、字體 %s' % (args.widths, args.fz),
             '- OK＝合格、NG＝不合格（原因在下面）、—＝不適用或沒有這種情況', '', summary, '',
             '| 身分 | 功能 | n | ' + ' | '.join(t for _k, t in cols) + ' |',
             '|---|---|---|' + '---|' * len(cols)]
    for r in rows:
        lines.append('| %s | %s | %s | %s |' % (ROLE_ZH[r['role']], r['name'], r['n'], ' | '.join(cell_text(r, k) for k, _t in cols)))
    lines += ['', '## 不合格原因（每格最多列 3 條，全部在 results.json）', '']
    title = dict(COLUMNS)
    for r in rows:
        for k, _t in cols:
            c = r['checks'].get(k)
            if c and not c['ok']:
                lines.append('- %s／%s／%s：%s' % (ROLE_ZH[r['role']], r['name'], title[k], ' ／ '.join(c['why'][:3])))
    lines += ['', '## 其他', '']
    for w in walks:
        for x in w.extra:
            lines.append('- %s：%s' % (ROLE_ZH[w.role], x))
        if w.unknown:
            lines.append('- %s：假後端沒涵蓋、回空的外部請求：%s' % (ROLE_ZH[w.role], sorted(set(w.unknown))[:8]))
    open(os.path.join(out, 'results.md'), 'w', encoding='utf-8').write('\n'.join(lines) + '\n')
    json.dump({'tree': tree, 'summary': summary, 'rows': rows, 'extra': {w.role: w.extra for w in walks}},
              open(os.path.join(out, 'results.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

    il = ['# 各身分看得到哪些功能與項目', '', '- 樹：%s' % tree,
          '- 「應看得到」＝用該樹的權限規則＋各模組 manifest 算（動態分頁模組＝假嵌入頁送的清單，照營運系統／貨單現行分頁表抄）',
          '- 「畫面上」＝從功能頁點進去殼實際列出的圖示格或分頁（含收在「⋯」的；嵌入頁自己畫的步驟列不算，例如薪酬計算）', '',
          '| 身分 | 功能 | n | 應看得到 | 畫面上 |', '|---|---|---|---|---|']
    for w in walks:
        for m in w.mods:
            mid = m['id']
            il.append('| %s | %s | %d | %s | %s |' % (ROLE_ZH[w.role], m['name'], len(w.items[mid]),
                                                    '、'.join(i[1] for i in w.items[mid]), '、'.join(w.shown.get(mid, ['（沒走）']))))
    il += ['', '## 權限碼', '']
    for w in walks:
        il.append('- %s：%s' % (ROLE_ZH[w.role], ', '.join(w.account['perms'])))
    open(os.path.join(out, 'items.md'), 'w', encoding='utf-8').write('\n'.join(il) + '\n')
    return summary, fail


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('tree')
    ap.add_argument('out')
    ap.add_argument('--role', default='all', choices=['admin', 'manager', 'staff', 'all'])
    ap.add_argument('--width', default='390,375,320')
    ap.add_argument('--fz', default='std,xl')
    ap.add_argument('--only', default='')
    ap.add_argument('--no-scenarios', action='store_true', help='不跑嵌入頁情境（要選店／登入失敗／沒回應／換店／剩一兩項）')
    ap.add_argument('--silent-wait', type=float, default=16, help='「完全沒回應」等幾秒（嵌入頁逾時是 15 秒）')
    args = ap.parse_args()
    args.widths = [int(x) for x in args.width.split(',')]
    args.fzs = [FZ[x] for x in args.fz.split(',')]
    args.only = [x for x in args.only.split(',') if x]
    tree = os.path.abspath(args.tree)
    os.makedirs(args.out, exist_ok=True)

    httpd, base = W.serve_tree(tree)
    proc, backend, info = start_backend(tree)
    print('權限後端：', json.dumps(info['setup'], ensure_ascii=False))
    walks = []
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(args=W.BROWSER_ARGS)
            for role in (['admin', 'manager', 'staff'] if args.role == 'all' else [args.role]):
                w = Walk(browser, tree, base, backend, role, info['accounts'][role], args)
                walks.append(w)
                w.run()
                w.ctx.close()
                write_reports(args.out, tree, args, walks)   # 每個身分跑完先存一次
            browser.close()
    finally:
        proc.terminate()      # 只停自己開的子程序
        proc.wait(timeout=10)
        httpd.shutdown()
    bad = [x for x in args.only if not any(m['id'] == x for w in walks for m in w.mods)]
    summary, fail = write_reports(args.out, tree, args, walks)
    if bad:
        print('注意：--only 指定的模組這些身分都看不到或不存在：%s' % ', '.join(bad))
    print(summary)
    sys.exit(1 if fail or bad else 0)


if __name__ == '__main__':
    main()
