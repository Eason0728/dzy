#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""人員管理（系統帳號管理）改外觀：假資料預覽＋截圖＋橫向捲動量測＋「⋯」選單可點性檢查（2026-12-23，第 5 批）。
全程 mock、姓名全是虛構（示範管理員甲、示範會計乙…），沒有真名、沒有真實資料；只綁 127.0.0.1，page.route 擋掉所有外網。

用法：
  本機預覽（自己點，要在有螢幕的電腦上跑）：
    python3 test/e2e/shots_users_ui.py --serve <埠> [--headless] [--as admin|mgr|mgrstaff]
      → 開瀏覽器、已用假帳號登入，印出網址；關掉視窗就結束。縮到 860px 以下看手機版。時間固定在 2026-12-22。
        --as：admin＝系統管理者（預設）；mgr＝非 admin、只有 platform.users（同仁名單不能點）；mgrstaff＝非 admin、有 platform.users＋platform.staff（同仁名單是連結）。
        （假後端是這個瀏覽器視窗自己攔截的，把網址貼到別的瀏覽器登不進去。）
  截圖＋量橫捲：
    python3 test/e2e/shots_users_ui.py <輸出資料夾> [埠] [--pages 名稱關鍵字,…] [--old <改版前程式樹>]
      → 每個頁面 × 寬度 1384、390、375、320 各拍一張，量 scrollWidth <= innerWidth，
        結果寫 <輸出資料夾>/橫捲量測.txt；有一張超過就印 FAIL、結束碼 1。
      --old <目錄>：改拍改版前的清單（目錄＝git archive 出來的 origin/main 樹），當對照。
  「⋯」選單可點性自動檢查：
    python3 test/e2e/shots_users_ui.py --menucheck [埠]
      → 寬度 1384、390、375、360、320 × 字體標準與特大（照 platform/font-size.js 的 choose() 真正設定，並驗 --fz 真的變了），
        對清單第一列、最後一列、中間一列的「⋯」：打開後對每個項目 document.elementFromPoint(項目中心) 必須命中該項目本身，
        且整個選單在可視範圍內（含手機底部分頁列之上）、「⋯」本身沒被卡片切掉。任一不是 → FAIL、結束碼 1。
預覽埠只用 9361–9364。
"""
import copy
import json
import os
import socket
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402
from common import MockBackend, login, start_server  # noqa: E402

from playwright.sync_api import sync_playwright  # noqa: E402

WIDTHS = [1384, 390, 375, 320]
PIN = '2026-12-22T10:00:00+08:00'   # 預覽與截圖固定的「現在」

# 另外兩個視角（非 admin）：只有 platform.users／加上 platform.staff
common.USERS['umgr'] = {'password': 'e2e-umgr', 'user': {'id': 'u-umgr', 'name': '示範人資丁', 'role': 'manager', 'node': ''},
                        'perms': ['platform.users']}
common.USERS['umgrs'] = {'password': 'e2e-umgrs', 'user': {'id': 'u-umgrs', 'name': '示範人資戊', 'role': 'manager', 'node': ''},
                         'perms': ['platform.users', 'platform.staff']}

ROLES = [('admin', '系統管理者'), ('manager', '部門主管'), ('accountant', '會計'), ('storelead', '店長'), ('staff', '員工')]
NODES = [{'value': 'demo-gf', 'label': '示範小辛辣 光復店'}, {'value': 'demo-ck', 'label': '示範中央廚房'},
         {'value': 'demo-js', 'label': '示範墨竹亭 金山店'}, {'value': 'demo-lzl', 'label': '示範墨竹亭 六張犁店'}]
# (id, 帳號, 姓名, 角色, 節點, 啟用, 建立時間, 最後登入)
FIX = [
    ('u-admin', 'admin', '示範管理員甲', 'admin', '', True, '2026-01-02 09:00:00', '2026-12-22 09:12:00'),
    ('u-umgr', 'umgr', '示範人資丁', 'manager', '', True, '2026-03-05 10:00:00', '2026-12-21 18:20:00'),
    ('u-umgrs', 'umgrs', '示範人資戊', 'manager', '', True, '2026-03-05 10:05:00', '2026-12-18 08:30:00'),
    ('u003', 'acc01', '示範會計乙', 'accountant', '', True, '2026-02-10 09:30:00', '2026-12-21 18:20:00'),
    ('u004', 'acc02', '示範會計丙', 'accountant', '', True, '2026-02-10 09:35:00', '2026-12-18 17:02:00'),
    ('u005', 'mgr01', '示範主管己', 'manager', '', True, '2026-04-01 08:00:00', '2026-12-22 08:01:00'),
    ('u006', 'mgr02', '示範主管庚', 'manager', 'demo-ck', True, '2026-04-01 08:05:00', '2026-11-30 12:40:00'),
    ('u007', 'gf01', '示範店長辛', 'storelead', 'demo-gf', False, '2026-05-01 09:00:00', '2026-10-02 09:41:00'),
    ('u008', 'js01', '示範店長壬', 'storelead', 'demo-js', True, '2026-05-01 09:10:00', '2026-12-20 20:15:00'),
    ('u009', 'lzl01', '示範店長癸', 'storelead', 'demo-lzl', True, '2026-05-01 09:20:00', '2026-12-19 21:30:00'),
    ('u010', 'gf02', '示範店長子', 'storelead', 'demo-gf', True, '2026-05-08 09:00:00', '2026-12-22 07:55:00'),
    ('u011', 'js02', '示範店長丑', 'storelead', 'demo-js', True, '2026-05-08 09:10:00', '2026-12-17 19:05:00'),
    ('u012', 'lzl02', '示範店長寅', 'storelead', 'demo-lzl', False, '2026-05-08 09:20:00', '2025-11-03 10:11:00'),
    ('u013', 'gf03', '示範店長卯', 'storelead', 'demo-gf', True, '2026-06-01 09:00:00', '2026-12-15 13:00:00'),
    ('u014', 'js03', '示範店長辰', 'storelead', 'demo-js', True, '2026-06-01 09:10:00', '2026-12-16 11:45:00'),
    ('u015', 'lzl03', '示範店長巳', 'storelead', 'demo-lzl', True, '2026-06-01 09:20:00', '2026-12-14 16:20:00'),
    ('u016', 'st01', '示範員工午', 'staff', 'demo-gf', True, '2026-07-01 09:00:00', '2026-12-13 12:00:00'),
    ('u017', 'st02', '示範員工未', 'staff', 'demo-js', True, '2026-07-01 09:05:00', ''),
    ('u018', 'st03', '示範員工申', 'staff', 'demo-lzl', True, '2026-07-01 09:10:00', '2026-12-10 09:09:00'),
    ('u019', 'st04', '示範員工酉', 'staff', 'demo-gf', False, '2026-07-01 09:15:00', '2026-09-15 18:00:00'),
    ('u020', 'st05', '示範員工戌', 'staff', 'demo-ck', True, '2026-07-02 09:00:00', '2026-12-09 15:10:00'),
    ('u021', 'st06', '示範員工亥', 'staff', 'demo-ck', True, '2026-07-02 09:05:00', '2026-12-08 10:10:00'),
    ('u022', 'demo.long.account.name.for.wrap.test', '示範超長名稱測試帳號用來看換行的店長', 'storelead', 'demo-lzl', True, '2026-08-01 09:00:00', '2026-12-07 10:00:00'),
    ('u023', 'old01', '示範停用帳號', 'staff', 'demo-gf', False, '2026-01-20 09:00:00', '2026-02-02 08:00:00'),
]


class M(MockBackend):
    """人員管理假後端：listUsers／listRoles／saveUser／setActive／resetPassword 回假資料；寫入類請求記在 calls_users。"""

    def __init__(self, base):
        super().__init__(base)
        self.users = [dict(id=i, username=u, name=n, role=r, node=nd, active='TRUE' if a else 'FALSE', created_at=c, last_login_at=l)
                      for i, u, n, r, nd, a, c, l in FIX]
        self.calls_users = []   # [action, payload]
        self.roles_fail = False
        self.seq = 100

    def _who(self, body):
        return common.USERS.get((body.get('token') or '').replace('e2e-token-', ''))

    def platform_action(self, action, body):
        if action not in ('listUsers', 'listRoles', 'saveUser', 'setActive', 'resetPassword'):
            return super().platform_action(action, body)
        p = copy.deepcopy(body.get('payload') or {})
        u = self._who(body)
        if not u or ('*' not in u['perms'] and 'platform.users' not in u['perms']):
            return {'ok': False, 'error': '沒有權限'}
        self.calls_users.append([action, p])
        if action == 'listRoles':
            if self.roles_fail:
                return {'ok': False, 'error': '暫時讀不到角色清單'}
            return {'ok': True, 'data': {'roles': [{'role': r, 'name_zh': z, 'perms': []} for r, z in ROLES]}}
        if action == 'listUsers':
            return {'ok': True, 'data': {'users': copy.deepcopy(self.users), 'nodes': copy.deepcopy(NODES)}}
        if action == 'saveUser':
            if p.get('id'):
                x = next((x for x in self.users if x['id'] == p['id']), None)
                if not x:
                    return {'ok': False, 'error': '找不到這個帳號'}
                x.update({k: p[k] for k in ('username', 'name', 'role', 'node') if k in p})
                return {'ok': True, 'data': {'id': x['id']}}
            if any(x['username'].lower() == str(p.get('username', '')).lower() for x in self.users):
                return {'ok': False, 'error': '帳號已被使用'}
            self.seq += 1
            self.users.append(dict(id='u%d' % self.seq, username=p['username'], name=p['name'], role=p['role'], node=p.get('node', ''),
                                   active='TRUE', created_at='2026-12-22 10:00:00', last_login_at=''))
            return {'ok': True, 'data': {'id': self.users[-1]['id']}}
        if action == 'setActive':
            x = next((x for x in self.users if x['id'] == p.get('id')), None)
            if not x:
                return {'ok': False, 'error': '找不到這個帳號'}
            if x['id'] == u['user']['id'] and not p.get('active'):
                return {'ok': False, 'error': '不能停用自己'}
            x['active'] = 'TRUE' if p.get('active') else 'FALSE'
            return {'ok': True, 'data': {}}
        if action == 'resetPassword':
            return {'ok': True, 'data': {}}


# ---- 要拍的頁面 ----
SC = '[data-host="users"]'


def reset(page):
    """每個情境開始前：關對話框／選單、關面板，回到乾淨的清單"""
    page.keyboard.press('Escape')
    page.keyboard.press('Escape')
    page.wait_for_timeout(80)
    close = page.locator(SC + ' [data-role=panel][data-open="1"] [data-role=panel-close]')
    if close.count():
        vis = [i for i in range(close.count()) if close.nth(i).is_visible()]
        if vis:
            close.nth(vis[0]).click()
            page.wait_for_timeout(120)
    page.evaluate('() => window.scrollTo(0, 0)')


def row(page, name):
    return page.locator(SC + ' [data-role=user-row]', has_text=name).first


def open_menu(page, name):
    r = row(page, name)
    r.scroll_into_view_if_needed()
    r.locator('[data-role=dots]').click()
    page.wait_for_selector(SC + ' .usr-menu:not([hidden])')
    return r


def _panel(page, w, scope):
    reset(page)
    row(page, '示範會計乙').locator('.usr-nm').click()
    page.wait_for_selector(SC + ' [data-role=panel][data-open="1"]')
    page.wait_for_timeout(200)
    return [('明細面板', '點一列', 'viewport')]


def _panel_disabled(page, w, scope):
    reset(page)
    row(page, '示範店長辛').locator('.usr-nm').click()
    page.wait_for_selector(SC + ' [data-role=panel][data-open="1"]')
    page.wait_for_timeout(200)
    return [('明細面板_停用帳號', '點停用的那列', 'viewport')]


def _panel_self(page, w, scope):
    reset(page)
    row(page, '示範管理員甲').locator('.usr-nm').click()
    page.wait_for_selector(SC + ' [data-role=panel][data-open="1"]')
    page.wait_for_timeout(200)
    return [('明細面板_自己', '點自己那列（沒有停用）', 'viewport')]


def _menu(page, w, scope):
    reset(page)
    open_menu(page, '示範店長壬')
    return [('更多選單', '「⋯」打開', 'viewport')]


def _menu_last(page, w, scope):
    reset(page)
    r = page.locator(SC + ' [data-role=user-row]').last
    r.scroll_into_view_if_needed()
    r.locator('[data-role=dots]').click()
    page.wait_for_selector(SC + ' .usr-menu:not([hidden])')
    return [('更多選單_最後一列', '最後一列的「⋯」打開', 'viewport')]


def _menu_self(page, w, scope):
    reset(page)
    open_menu(page, '示範管理員甲')
    return [('更多選單_自己', '自己那列的「⋯」（沒有停用）', 'viewport')]


def _add_dialog(page, w, scope):
    reset(page)
    page.locator(SC + ' [data-role=add-user]').click()
    page.wait_for_selector('[data-role=user-form-overlay]')
    return [('新增對話框', '新增使用者', 'viewport')]


def _edit_dialog(page, w, scope):
    reset(page)
    open_menu(page, '示範會計乙')
    page.locator(SC + ' .usr-menu:not([hidden]) [data-action=edit-user]').click()
    page.wait_for_selector('[data-role=user-form-overlay]')
    return [('編輯對話框', '編輯', 'viewport')]


def _pw_dialog(page, w, scope):
    reset(page)
    open_menu(page, '示範會計乙')
    page.locator(SC + ' .usr-menu:not([hidden]) [data-action=reset-password]').click()
    page.wait_for_selector('[data-role=password-form-overlay]')
    return [('重設密碼對話框', '重設密碼', 'viewport')]


def _toggle_confirm(page, w, scope):
    reset(page)
    open_menu(page, '示範店長壬')
    page.locator(SC + ' .usr-menu:not([hidden]) [data-action=toggle-active]').click()
    page.wait_for_selector('.dialog')
    return [('停用確認', '停用', 'viewport')]


def _enable_confirm(page, w, scope):
    reset(page)
    open_menu(page, '示範店長辛')
    page.locator(SC + ' .usr-menu:not([hidden]) [data-action=toggle-active]').click()
    page.wait_for_selector('.dialog')
    return [('啟用確認', '啟用', 'viewport')]


def _panel_edit(page, w, scope):
    """面板底部的動作（手機整頁明細的動作列）：編輯"""
    _panel(page, w, scope)
    page.locator(SC + ' [data-role=panel] [data-action=edit-user]').click()
    page.wait_for_selector('[data-role=user-form-overlay]')
    return [('明細面板_編輯', '面板裡按編輯', 'viewport')]


def _filter_off(page, w, scope):
    reset(page)
    page.locator(SC + ' [data-role=status-filter] [data-v=off]').click()
    page.wait_for_timeout(200)
    return [('只看停用', '篩「停用」', 'viewport')]


def _filter_empty(page, w, scope):
    reset(page)
    page.locator(SC + ' [data-role=status-filter] [data-v=all]').click()
    page.fill(SC + ' [data-role=search]', '不存在的字')
    page.wait_for_timeout(200)
    return [('搜尋沒有結果', '搜尋沒有結果', 'viewport')]


def _link_staff(page, w, scope):
    reset(page)
    return []


PAGES = [
    {'name': '人員清單', 'login': 'admin', 'extra': [_panel, _panel_disabled, _panel_self, _menu, _menu_last, _menu_self, _add_dialog, _edit_dialog,
                                                      _pw_dialog, _toggle_confirm, _enable_confirm, _panel_edit, _filter_off, _filter_empty]},
    {'name': '非admin_有同仁名單權限', 'login': 'umgrs', 'extra': [_menu]},
    {'name': '非admin_沒有同仁名單權限', 'login': 'umgr', 'extra': [_menu_self]},
]
OLD_PAGES = [{'name': '人員清單', 'login': 'admin', 'old': True}]


def pin_time_js():
    return """(() => {
      const Real = Date; const off = new Real(%r).getTime() - Real.now();
      class FakeDate extends Real {
        constructor(...a) { if (a.length === 0) super(Real.now() + off); else super(...a); }
        static now() { return Real.now() + off; }
      }
      window.Date = FakeDate;
      let seed = 20261223;
      Math.random = () => { seed = (seed * 1664525 + 1013904223) %% 4294967296; return seed / 4294967296; };
    })();""" % PIN


def prepare(context, page, mock):
    """擋外網（只放行本機）、裝假後端、固定時間。Playwright 後註冊的 route 先比對，所以擋外網的先裝。"""
    blocked = []

    def gate(route):
        u = route.request.url
        if u.startswith('http://127.0.0.1') or u.startswith('data:') or u.startswith('blob:'):
            route.continue_()
        else:
            blocked.append(u)
            route.abort()
    page.route('**/*', gate)
    mock.install(page)
    context.add_init_script(pin_time_js())
    return blocked


def free_port(preferred):
    """只在 9361–9364 裡找沒人用的埠（只用能不能 bind 判斷）"""
    want = [preferred] + [p for p in range(9361, 9365) if p != preferred]
    for p in want:
        if not 9361 <= p <= 9364:
            continue
        s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            s.bind(('127.0.0.1', p))
            return p
        except OSError:
            pass
        finally:
            s.close()
    raise SystemExit('9361–9364 全都被佔用，請稍後再試')


def open_list(page, base, wait='[data-role=user-row]'):
    page.goto('about:blank')   # 只換 # 不會重載頁面，模組會留著上一頁的狀態；先清掉
    page.goto(base + '/index.html?ui=new#/users/list')
    page.wait_for_selector(wait, timeout=15000)
    page.wait_for_timeout(500)


def to_top(page):
    page.evaluate('() => window.scrollTo(0, 0)')
    page.wait_for_timeout(150)


def measure(page):
    return page.evaluate('() => [document.documentElement.scrollWidth, window.innerWidth]')


def serve(port, headless, who):
    httpd, base = start_server(port)
    mock = M(base)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=headless)
        context = browser.new_context(viewport={'width': 1384, 'height': 900})
        page = context.new_page()
        blocked = prepare(context, page, mock)
        login(page, base, {'admin': 'admin', 'mgr': 'umgr', 'mgrstaff': 'umgrs'}[who], '?ui=new')
        page.goto(base + '/index.html?ui=new#/users/list')
        print('預覽網址（只有這個瀏覽器視窗連得上假資料）：%s/index.html?ui=new#/users/list' % base)
        print('視角 %s；假資料 %d 個帳號、時間固定在 %s；縮到 860px 以下看手機版；關掉視窗就結束。' % (who, len(mock.users), PIN[:10]))
        sys.stdout.flush()
        if headless:
            page.wait_for_timeout(1500)
        else:
            page.wait_for_event('close', timeout=0)
        if blocked:
            print('擋掉的外網請求：%d 個' % len(blocked))
    httpd.shutdown()


def shoot(out, port, only=(), old_tree=None):
    os.makedirs(out, exist_ok=True)
    if old_tree:
        common.ROOT = os.path.abspath(old_tree)
    httpd, base = start_server(port)
    pages = OLD_PAGES if old_tree else PAGES
    pages = [pg for pg in pages if not only or any(k in pg['name'] for k in only)]
    lines, bad = [], 0
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for w in WIDTHS:
            for pg in pages:
                mock = M(base)
                context = browser.new_context(viewport={'width': w, 'height': 900})
                page = context.new_page()
                blocked = prepare(context, page, mock)
                login(page, base, pg['login'], '?ui=new')
                page.wait_for_timeout(3500)   # 等「登入成功」的提示自己消失
                open_list(page, base)
                shots = [(pg['name'], measure(page))]
                to_top(page)
                page.screenshot(path=os.path.join(out, '%s_%d.png' % (pg['name'], w)), full_page=True)
                for fn in pg.get('extra', []):
                    for suffix, _label, *opt in fn(page, w, SC):
                        page.wait_for_timeout(200)
                        vp = bool(opt and opt[0] == 'viewport')
                        if not vp:
                            to_top(page)
                        page.screenshot(path=os.path.join(out, '%s_%s_%d.png' % (pg['name'], suffix, w)), full_page=not vp)
                        shots.append((pg['name'] + '·' + suffix, measure(page)))
                for name, (sw, iw) in shots:
                    ok = sw <= iw
                    if not ok:
                        bad += 1
                    lines.append('%s｜寬 %d｜scrollWidth=%d innerWidth=%d｜%s' % (name, w, sw, iw, '沒有橫向捲動' if ok else 'FAIL 有橫向捲動'))
                if blocked or mock.leaked:
                    bad += 1
                    lines.append('FAIL 有外網請求被擋或流出：%s %s' % (blocked[:3], mock.leaked[:3]))
                context.close()
        browser.close()
    httpd.shutdown()
    open(os.path.join(out, '橫捲量測.txt'), 'w', encoding='utf-8').write('\n'.join(lines) + '\n')
    print('\n'.join(lines))
    print('結果：%s' % ('全部沒有橫向捲動' if not bad else 'FAIL %d 項' % bad))
    sys.exit(1 if bad else 0)


MENU_WIDTHS = [1384, 390, 375, 360, 320]
MENU_JS = r"""(menu) => {
  const out = { n: 0, bad: [], inView: true };
  const vw = document.documentElement.clientWidth, vh = window.innerHeight;
  const r = menu.getBoundingClientRect();
  out.inView = r.left >= 0 && r.top >= 0 && r.right <= vw && r.bottom <= vh;
  out.rect = [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)];
  const tabs = document.querySelector('.m-tabs');
  if (tabs && getComputedStyle(tabs).display !== 'none' && getComputedStyle(tabs).position === 'fixed') {
    const t = tabs.getBoundingClientRect();
    if (r.bottom > t.top + 0.5) out.inView = false;
  }
  menu.querySelectorAll('.usr-mi').forEach((it) => {
    const b = it.getBoundingClientRect();
    const x = b.left + b.width / 2, y = b.top + b.height / 2;
    const hit = document.elementFromPoint(x, y);
    out.n += 1;
    if (hit !== it) out.bad.push({ text: it.textContent, x: Math.round(x), y: Math.round(y), hit: hit ? (hit.tagName + '.' + String(hit.className).slice(0, 30)) : null });
  });
  return out;
}"""
DOTS_JS = r"""(d) => { const r = d.getBoundingClientRect(); return { right: Math.round(r.right), left: Math.round(r.left), w: document.documentElement.clientWidth, vis: r.width > 0 && r.height > 0 }; }"""


def set_fz(page, code):
    """字體大小：照 platform/font-size.js 的 choose()（同一個模組實例），不是只改 data-fz 屬性；並驗 --fz 真的變了"""
    page.evaluate("(c) => import('/platform/font-size.js').then((m) => m.choose(c))", code)
    page.wait_for_timeout(200)
    got = page.evaluate("() => getComputedStyle(document.documentElement).getPropertyValue('--fz').trim()")
    want = {1: '1', 2: '1.15', 3: '1.3'}[code]
    return got == want, got


def menucheck(port):
    httpd, base = start_server(port)
    st = {'menus': 0, 'items': 0, 'fail': 0}
    lines = []

    def check_menu(page, dots, label, want_items):
        dots.scroll_into_view_if_needed()
        d = dots.evaluate(DOTS_JS)
        probs = []
        if not d['vis'] or d['right'] > d['w']:
            probs.append('「⋯」按鈕被切到畫面外 %s' % d)
        dots.click()
        menu = dots.locator('xpath=following-sibling::div[contains(@class,"usr-menu")]')
        menu.wait_for(state='visible', timeout=5000)
        res = menu.evaluate(MENU_JS)
        st['menus'] += 1
        st['items'] += res['n']
        if res['n'] != want_items:
            probs.append('選單項目數 %d（應為 %d）' % (res['n'], want_items))
        if not res['inView']:
            probs.append('選單超出可視範圍或被底部分頁列蓋住 %s' % res['rect'])
        if res['bad']:
            probs.append('點不到的項目 %s' % res['bad'])
        if probs:
            st['fail'] += 1
            lines.append('FAIL %s｜%s' % (label, '；'.join(probs)))
        page.keyboard.press('Escape')
        page.wait_for_timeout(60)

    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for w in MENU_WIDTHS:
            for fz in (1, 3):
                mock = M(base)
                context = browser.new_context(viewport={'width': w, 'height': 800 if w > 500 else 740})
                page = context.new_page()
                blocked = prepare(context, page, mock)
                login(page, base, 'admin', '?ui=new')
                page.wait_for_timeout(3500)
                tag0 = '寬%d 字體%s' % (w, '標準' if fz == 1 else '特大')
                open_list(page, base)
                ok, got = set_fz(page, fz)
                if not ok:
                    st['fail'] += 1
                    lines.append('FAIL %s｜字體沒有真的套用：--fz=%s' % (tag0, got))
                page.wait_for_timeout(300)
                rows = page.locator(SC + ' [data-role=user-row]')
                n = rows.count()
                # 第一列是 admin 自己（沒有停用，2 項）；最後一列是停用帳號（3 項，「啟用」）；中間一列是啟用中的別人（3 項）
                for lbl, idx, want in (('第一列（自己）', 0, 2), ('中間一列', n // 2, 3), ('最後一列', n - 1, 3)):
                    check_menu(page, rows.nth(idx).locator('[data-role=dots]'), '%s｜%s' % (tag0, lbl), want)
                # 篩成只看停用後，最後一列也要點得到（畫面變短）
                page.locator(SC + ' [data-role=status-filter] [data-v=off]').click()
                page.wait_for_timeout(200)
                rows = page.locator(SC + ' [data-role=user-row]')
                check_menu(page, rows.nth(rows.count() - 1).locator('[data-role=dots]'), '%s｜只看停用的最後一列' % tag0, 3)
                if blocked or mock.leaked:
                    st['fail'] += 1
                    lines.append('FAIL %s｜有外網請求被擋或流出' % tag0)
                context.close()
        browser.close()
    httpd.shutdown()
    print('\n'.join(lines))
    print('選單可點性檢查：檢查 %d 個選單、%d 個項目、FAIL %d' % (st['menus'], st['items'], st['fail']))
    sys.exit(1 if st['fail'] else 0)


def main():
    args = sys.argv[1:]
    nums = [a for a in args if a.isdigit()]
    only = args[args.index('--pages') + 1].split(',') if '--pages' in args else []
    old = args[args.index('--old') + 1] if '--old' in args else None
    skip = set()
    for flag in ('--pages', '--old', '--as'):
        if flag in args:
            skip.add(args[args.index(flag) + 1])
    out = next((a for a in args if not a.startswith('--') and not a.isdigit() and a not in skip), None)
    if not out:
        raise SystemExit(__doc__)
    shoot(out, free_port(int(nums[0]) if nums else 9361), only, old)


if __name__ == '__main__':
    if '--menucheck' in sys.argv:
        _nums = [a for a in sys.argv[1:] if a.isdigit()]
        menucheck(free_port(int(_nums[0]) if _nums else 9361))
    elif '--serve' in sys.argv:
        _args = sys.argv[1:]
        _nums = [a for a in _args if a.isdigit()]
        _who = _args[_args.index('--as') + 1] if '--as' in _args else 'admin'
        if _who not in ('admin', 'mgr', 'mgrstaff'):
            raise SystemExit('--as 只能是 admin、mgr、mgrstaff')
        serve(free_port(int(_nums[0]) if _nums else 9361), '--headless' in _args, _who)
    else:
        main()
