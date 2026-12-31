# -*- coding: utf-8 -*-
"""dd_apv_unitpay.py／dd_apv_adv.py 共用的畫面工具。

假後端：common.MockBackend 的登入／首頁照舊，apv* 與照片路由改接 dd_apv_bridge.mjs（真的 apps-script/platform/*.gs 跑在記憶體裡），
所以畫面看到的路線、狀態、金額都是真後端算的；預期值由 apv_flow_oracle.py 照規格另外算。全部假人、零真實網路。
"""
import os
import random
import re
from datetime import datetime

import apv_mock
import common
from apv_flow_oracle import TPE, UNITS, Bridge, World, money, ms
from apv_list_helpers import close_panel, open_row, wait_list
from common import MockBackend, check, open_module, start_server
from dd_mgmt_clickmap import _KEY_LOGIC, KEY_JS, ROOTS, SCAN_JS, SKIP, ClickMap

TINY_JPEG = __import__('base64').b64decode(apv_mock.TINY_JPEG_B64)
BRAND_NAME = {'mzt': '墨竹亭', 'mala': '麻的小辛辣', 'yiwu': '一悟燒肉', 'ck': '中央工廠', 'dzy': '鼎兆元總部'}


def unit_text(code):
    return '%s・%s' % (BRAND_NAME[UNITS[code][1]], UNITS[code][0])


def the_seed():
    s = int(os.environ.get('E2E_SEED') or random.SystemRandom().randint(1, 10 ** 6))
    print('E2E_SEED=%d' % s)
    return s


class RealApv(MockBackend):
    def __init__(self, base, bridge):
        super().__init__(base)
        self.br = bridge

    def apv_action(self, action, payload, token=''):
        if not action.startswith('apv'):
            return None
        return self.br.post((token or '').replace('e2e-token-', ''), action, payload)

    def dispatch(self, backend, body):
        if backend == 'svc':
            self.calls.append((backend, ''))
            if self.last_url.endswith('apv-file-put'):
                who = (body.get('token') or '').replace('e2e-token-', '')
                return self.br.call('put', emp=who, kind=body.get('kind'), b64=body.get('b64'), mime=body.get('mime'))
            return self.br.call('get', id=body.get('id'))
        return super().dispatch(backend, body)


class Clicks(ClickMap):
    """key 裡的流水號、張數換成 #（同一顆鈕在資料變了之後仍算同一顆）"""

    @staticmethod
    def norm(k):
        if not k:
            return k
        k = re.sub(r'#e-([a-z]+)-[-\w]+', r'#e-\1-*', k)
        return re.sub(r'\d[\d,]*', '#', k)

    def scan(self, page, screen):
        for k in page.evaluate(SCAN_JS, ROOTS):
            if k:
                self.seen.setdefault(self.norm(k), screen)

    def mark(self, key, verified):
        if key:
            self.clicked[self.norm(key)] = verified


FIND_JS = """
([roots, want, nth]) => {
  const keyOf = (e) => {%s};
  const norm = (k) => k.replace(/#e-([a-z]+)-[-\\w]+/, '#e-$1-*').replace(/\\d[\\d,]*/g, '#');
  const sel = 'button, a[href], a[data-r], summary, input[type=checkbox], select';
  for (const r of roots) for (const root of document.querySelectorAll(r)) for (const e of root.querySelectorAll(sel)) {
    if ((e.offsetParent !== null || e.tagName === 'SUMMARY') && norm(keyOf(e)) === want) return e;
  }
  return null;
}
""" % _KEY_LOGIC


class Ui:
    """一次測試的全部狀態：世界、受測後端、瀏覽器、每個人一個分頁"""

    def __init__(self, pw, seed, port):
        self.seed = seed
        self.rng = random.Random(seed)
        self.w = World(self.rng, seed)
        self.br = Bridge(os.environ.get('APV_GS_DIR'))
        self.y, self.m = self.rng.choice([2027, 2028]), self.rng.randint(1, 12)
        self.t = ms(self.y, self.m, self.rng.choice([1, 2, 9, 10, 11]), 9, 0)
        self.br.init_world(self.w, self.t)
        for p in self.w.people.values():
            common.USERS[p['emp']] = {'password': 'e2e-' + p['emp'], 'user': {'id': 'u' + p['emp'][3:], 'name': p['name'], 'role': p['role'], 'node': ''},
                                      'perms': ['platform.self', 'platform.remit'] if p['role'] == 'remit' else ['platform.self']}
        self.httpd, self.base = start_server(port)
        self.mock = RealApv(self.base, self.br)
        self.browser = pw.chromium.launch()
        self.pages, self.errors = {}, []
        self.cm = Clicks()
        self.n = 0

    def close(self):
        self.browser.close()
        self.httpd.shutdown()
        self.br.close()

    def tick(self, t=None):
        """後端時間前進（瀏覽器時間在每次進畫面前同步）"""
        self.t = t if t is not None else self.t + 3600 * 1000
        self.br.now(self.t)

    def page(self, emp):
        if emp not in self.pages:
            ctx = self.browser.new_context(viewport={'width': 1280, 'height': 900}, accept_downloads=True, timezone_id='Asia/Taipei')
            page = ctx.new_page()
            page.on('pageerror', lambda e, emp=emp: self.errors.append('%s: %s' % (emp, e)))
            self.mock.install(page)
            page.clock.set_fixed_time(datetime.fromtimestamp(self.t / 1000, TPE))   # 只固定 Date，計時器照跑
            common.login(page, self.base, emp)
            self.pages[emp] = page
        return self.pages[emp]

    def go(self, emp, module, view):
        """重新整理後進到指定模組分頁（每次都拿最新資料）"""
        page = self.page(emp)
        page.clock.set_fixed_time(datetime.fromtimestamp(self.t / 1000, TPE))
        page.goto(self.base + '/index.html')
        page.wait_for_selector('[data-role="view-content"]', state='attached', timeout=15000)
        open_module(page, module)
        nav = page.locator('[data-role="view-nav"] .nav-item[data-view="%s"]' % view).first
        key = nav.evaluate(KEY_JS)      # 只登記這顆分頁鈕；模組預設分頁的內容不在本輪稽核畫面裡
        nav.click()
        self.cm.mark(key, '分頁切換')
        if module == 'approvals':
            if view == 'submit':
                page.wait_for_selector('[data-role="apv-submit"]', timeout=15000)
            else:
                wait_list(page, view)
        else:
            page.wait_for_selector('[data-role="remit-root"]', timeout=15000)
        return page

    # ── 對話框 ──
    def dbtn(self, page, label, verified='對話框按鈕'):
        page.wait_for_selector('.dialog', timeout=10000)
        self.cm.scan(page, '對話框')
        loc = page.locator('.dialog').last.locator('.dialog-actions .btn').filter(has_text=re.compile('^%s$' % re.escape(label)))
        key = loc.first.evaluate(KEY_JS)
        loc.first.click()
        self.cm.mark(key, verified)

    def dialog_text(self, page):
        page.wait_for_selector('.dialog .dialog-body', timeout=10000)
        return page.locator('.dialog .dialog-body').last.inner_text()

    def toast(self, page, text):
        loc = page.locator('.toast').filter(has_text=text).last
        loc.wait_for(timeout=15000)
        return loc.inner_text()

    def open_row(self, page, fid):
        """開面板；面板上的上一張／下一張／關閉順手各點一次（清單只有一張時沒有前兩顆）"""
        pn = open_row(page, fid)
        for role in ('panel-next', 'panel-prev'):
            btn = pn.locator('[data-role="%s"]' % role)
            if btn.count() and btn.first.is_enabled():
                key = btn.first.evaluate(KEY_JS)
                btn.first.click()
                self.cm.mark(key, '面板換張')
        x = page.locator('[data-role="apv-panel"][data-open="1"] [data-role="panel-close"]:visible').first
        key = x.evaluate(KEY_JS)
        x.click()
        self.cm.mark(key, '關閉面板')
        return open_row(page, fid)

    def foot(self, page, act, verified):
        sel = '[data-role="apv-panel"][data-open="1"] [data-role="apv-foot"] [data-act="%s"]' % act
        self.cm.click(page, sel, verified, screen='面板')

    # ── 照片 ──
    def add_photos(self, scope, n):
        scope.locator('[data-role="photo-file"]').first.set_input_files(
            [{'name': 'r%d.jpg' % i, 'mimeType': 'image/jpeg', 'buffer': TINY_JPEG} for i in range(n)])
        self.wait_photos(scope, n)

    def wait_photos(self, scope, n):
        scope.locator('[data-role="photo-count"]').filter(has_text=re.compile(r'^%d/' % n)).first.wait_for(timeout=20000)

    # ── 送單確認框／預覽框：逐關比對 ──
    def route_lines(self, gates, lines, tag):
        pos, ok = 0, True
        for g in gates:
            if g['auto'] == 'merged':
                continue
            if g['auto'] == 'vacant':
                need = ['沒有設定單位會計']
            elif g['auto'] == 'self':
                need = [g['label'], '你']
            elif g['cands']:
                need = [g['label']] + [self.w.name(e) for e in g['cands']]
            else:
                continue
            hit = next((i for i in range(pos, len(lines)) if all(x in lines[i] for x in need)), None)
            if hit is None:
                ok = False
                break
            pos = hit + 1
        check(ok, '%s 逐關：%s｜畫面 %s' % (tag, [(g['label'], g['cands'], g['auto']) for g in gates], lines))

    def panel_steps(self, page, sim, tag, matrix):
        lines = page.locator('[data-role="apv-panel"][data-open="1"] li[data-role="apv-step"]').all_inner_texts()
        lines = [' '.join(x.split()) for x in lines]
        done = [x for x in lines if x.startswith('✓')]
        ok = len(done) == len(sim.done)
        if ok:
            for line, (label, emp, how) in zip(done, sim.done):
                want = {'sign': '：已簽' if matrix else label, 'self': '本人', 'dup': '前面已簽過' if matrix else '同一人一併完成'}[how]
                ok = ok and label in line and want in line
        check(ok, '%s 已簽的關：預期 %s｜畫面 %s' % (tag, sim.done, done))
        if sim.status == 'signing':
            g = sim.current()
            cur = [x for x in lines if x.startswith('▶')]
            check(len(cur) == 1 and g['label'] in cur[0] and all(self.w.name(e) in cur[0] for e in g['cands']),
                  '%s 目前這一關：預期 %s %s｜畫面 %s' % (tag, g['label'], [self.w.name(e) for e in g['cands']], cur))

    def mine_row(self, sender, fid, sim, amount, tag, status=None):
        page = self.go(sender, 'approvals', 'mine')
        row = page.locator('[data-role="apv-card"][data-id="%s"]' % fid)
        row.first.wait_for(timeout=10000)
        status = status or sim.status
        check(row.get_attribute('data-status') == status, '%s 我的單狀態＝%s（畫面 %s）' % (tag, status, row.get_attribute('data-status')))
        check(row.locator('.apl-c-amt').inner_text().strip() == 'NT$ %s' % money(amount), '%s 我的單金額 NT$ %s' % (tag, money(amount)))
        where = row.locator('[data-role="apv-where"]')
        text = where.inner_text() if where.count() else ''
        if status == 'signing':
            g = sim.current()
            check(text.startswith('卡在：') and g['label'] in text and all(self.w.name(e) in text for e in g['cands']), '%s 卡在誰：%s' % (tag, text))
        elif status == 'handling':
            check(text == '已核准，等財務部匯款', '%s 狀態文字：%s' % (tag, text))
        elif status == 'exception':
            check(text == '找不到合格的簽核人，等人資指派', '%s 狀態文字：%s' % (tag, text))
        return page, row

    def approve(self, fid, sim, amount, tag, matrix, decision='approve', note=''):
        """目前這一關的人登入、看面板、核准或退回。回實際簽的人"""
        g = sim.current()
        actor = self.rng.choice(g['cands'])
        self.tick()
        page = self.go(actor, 'approvals', 'sign')
        row = page.locator('[data-role="apv-card"][data-id="%s"]' % fid)
        row.first.wait_for(timeout=10000)
        check(row.locator('.apl-c-amt').inner_text().strip() == 'NT$ %s' % money(amount), '%s 待我簽金額 NT$ %s' % (tag, money(amount)))
        pn = self.open_row(page, fid)
        check(pn.locator('[data-role="panel-amount"]').inner_text().strip() == '%s 元' % money(amount), '%s 面板金額 %s 元' % (tag, money(amount)))
        self.panel_steps(page, sim, tag, matrix)
        if decision == 'approve':
            self.foot(page, 'approve', '核准')
            self.dbtn(page, '取消', '取消＝不核准')
            check(self.br.form(fid)['status'] == 'signing', '%s 按取消後單子沒動' % tag)
            self.foot(page, 'approve', '核准')
            self.dbtn(page, '確定', '確定核准')
            self.toast(page, '已核准')
            sim.approve(actor)
        else:
            self.foot(page, 'reject', '退回')
            self.dbtn(page, '取消', '取消＝不退回')
            self.foot(page, 'reject', '退回')
            page.fill('#apv-reason', note)
            self.dbtn(page, '退回', '確定退回')
            self.toast(page, '已退回')
            sim.status = 'rejected'
        return actor

    # ── 匯款清單 ──
    def remit_flow(self, fid, unit, amount, desc, tag, unmark=False):
        who = self.rng.choice(self.w.remit_people())
        self.tick(self.t + 86400000)
        page = self.go(who, 'remit', 'list')
        unit_sel = page.locator('select[data-role="unit"]')
        self.cm.scan(page, '匯款清單')
        unit_sel.select_option(unit)
        self.cm.mark(unit_sel.evaluate(KEY_JS), '切單位')
        row = page.locator('[data-role="remit-row"][data-id="%s"]' % fid)
        row.wait_for(timeout=10000)
        check(row.locator('[data-role="amount"]').inner_text().strip() == money(amount), '%s 匯款清單金額 %s' % (tag, money(amount)))
        accts = [self.w.name(e) for e in self.w.unit_accts(unit)]
        hint = page.locator('[data-role="unit-accts"]').inner_text()
        check((all(n in hint for n in accts) if accts else '還沒設定單位會計' in hint), '%s 匯款清單單位會計 %s：%s' % (tag, accts, hint))

        def act(a, verified):
            main = page.locator('[data-role="remit-row"][data-id="%s"] .rmx-main[data-act="%s"]' % (fid, a))
            if not main.count():
                self.cm.click(page, '[data-role="remit-row"][data-id="%s"] [data-role="dots"]' % fid, '開更多動作', screen='匯款清單')
                main = page.locator('[data-role="remit-row"][data-id="%s"] .rmx-menu [data-act="%s"]' % (fid, a))
            self.cm.scan(page, '匯款清單')
            key = main.first.evaluate(KEY_JS)
            main.first.click()
            self.cm.mark(key, verified)

        if page.locator('[data-role="remit-row"][data-id="%s"] [data-act="set-bank"]' % fid).count():
            act('set-bank', '設定帳戶（開了不存）')
            self.dbtn(page, '取消')
        act('detail', '明細')
        check(desc in self.dialog_text(page), '%s 匯款明細看得到說明「%s」' % (tag, desc))
        self.dbtn(page, '關閉')
        act('mark', '標記已匯款')
        check(money(amount) in self.dialog_text(page), '%s 標記匯款框金額' % tag)
        self.dbtn(page, '取消')
        check(self.br.form(fid)['status'] == 'handling', '%s 取消標記沒動' % tag)
        act('mark', '標記已匯款')
        self.dbtn(page, '確定已匯款')
        self.toast(page, '已標記匯款')
        check(self.br.form(fid)['status'] == 'done', '%s 匯款後後端已完成' % tag)
        self.cm.click(page, '[data-role="remit-bar"] [data-state="paid"]', '已匯款分頁', screen='匯款清單')
        row.wait_for(timeout=10000)
        today = datetime.fromtimestamp(self.t / 1000, TPE).strftime('%Y-%m-%d')
        check('已匯款 %s' % today in row.inner_text(), '%s 狀態「已匯款 %s」' % (tag, today))
        if unmark:
            act('unmark', '取消已匯款')
            self.dbtn(page, '不要')
            act('unmark', '取消已匯款')
            page.fill('#remit-reason', '測試取消匯款')
            self.dbtn(page, '確定取消')
            self.toast(page, '已取消')
            check(self.br.form(fid)['status'] == 'handling', '%s 取消已匯款後回待出帳' % tag)
            self.cm.click(page, '[data-role="remit-bar"] [data-state="pending"]', '待出帳分頁', screen='匯款清單')
            row.wait_for(timeout=10000)
        self.cm.click(page, '[data-role="remit-bar"] [data-state="all"]', '全部分頁', screen='匯款清單')
        row.wait_for(timeout=10000)
        with page.expect_download() as dl:
            self.cm.click(page, '[data-role="remit-bar"] [data-act="export"]', '匯出', screen='匯款清單')
        csv = open(dl.value.path(), encoding='utf-8-sig').read()
        line = next((x for x in csv.splitlines() if desc in x), '')
        check(line != '' and str(amount) in line.replace(',', ''), '%s 匯出檔有這筆且金額對：%s' % (tag, line))
        return page

    # ── 覆蓋稽核 ──
    def sweep(self, page, screen, restore):
        """這個畫面上還沒點過的按鈕／連結／勾選／下拉逐一點過：點完沒有網頁錯誤；開了對話框就按取消類的鈕。"""
        restore()
        for _ in range(80):
            self.cm.scan(page, screen)
            todo = [k for k in (self.cm.norm(x) for x in page.evaluate(SCAN_JS, ROOTS) if x) if k not in self.cm.clicked and k not in SKIP]
            if not todo:
                return
            key = todo[0]
            el = page.evaluate_handle(FIND_JS, [ROOTS, key, 0]).as_element()
            if el is None:
                self.cm.clicked[key] = '畫面已換掉'
                continue
            before = len(self.errors)
            if el.evaluate('e => e.disabled === true || e.target === "_blank"'):
                self.cm.clicked[key] = '停用中或另開分頁（不點）'
                continue
            if el.evaluate('e => e.tagName') == 'SELECT':
                values = el.evaluate('e => [...e.options].map(o => o.value)')
                el.select_option(values[-1])
                page.wait_for_timeout(200)
            else:
                el.click(timeout=5000)
                page.wait_for_timeout(300)
            self.close_extra(page)
            check(len(self.errors) == before, '%s 點「%s」沒有網頁錯誤' % (screen, key))
            self.cm.clicked[key] = '掃過'
            restore()

    def close_extra(self, page):
        for _ in range(3):
            dlg = page.locator('.dialog')
            if not dlg.count():
                return
            btn = dlg.last.locator('.dialog-actions .btn').filter(has_text=re.compile('^(再檢查|取消|不要|知道了|關閉|先不要)$'))
            if btn.count():
                btn.first.click()
            else:
                page.keyboard.press('Escape')
            page.wait_for_timeout(200)

    def finish_checks(self):
        r = self.cm.report()
        print('clickmap：看到 %d、點過 %d' % (r['total'], r['clicked']))
        check(not r['missed'], 'clickmap 沒有漏點：%s' % r['missed'])
        check(not self.errors, '全程沒有網頁錯誤：%s' % self.errors[:5])
        check(not self.mock.leaked, '沒有請求流到外部：%s' % self.mock.leaked[:5])


def close_open_panel(page):
    close_panel(page)
