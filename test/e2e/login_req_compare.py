#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""登入前畫面改外觀：同一串操作對「改版前的程式樹」與「改版後的程式樹」各跑一次，比
  ① 所有送給後端的請求（action＋payload，照順序；token 不比）、
  ② 畫面上的提示文字（錯誤、冷卻、成功、標題、按鈕與連結文字）與欄位屬性（id／name／type／autocomplete／inputmode…）、
  ③ 最後的網址（路徑＋#）與 localStorage／sessionStorage 的鍵名（不比值）、
  ④ 對外網的請求（全部被擋，記下網址）。
用法：
  python3 test/e2e/login_req_compare.py old <改版前程式樹> <輸出.json> [--ui new|old]
  python3 test/e2e/login_req_compare.py new <改版後程式樹> <輸出.json> [--ui new|old]
  兩個輸出檔 diff 應該完全相同（腳本最後也會自己印一次「identical」）。
流程：登入成功（點按鈕、Enter）、密碼錯、帳號空白／密碼空白、被鎖（含冷卻中再點）、等審核／被退回／停用、帳號前後空白；
  第一次使用全流程（成功、查無→申請帳號入口、被限流、同名、資料不符、送出限流、前端驗證各條）；
  忘記密碼全流程（成功回登入帶入編號、格式錯、密碼太短／不一樣、資料不符、鎖 1 小時、鎖 24 小時）；
  申請帳號送出與查進度（審核中、通過、退回、查無、限流、名冊已有→導第一次使用）；
  line.html 各分支（準備中、載入中、重設成功、被限流、密碼太短、各種擋下的狀態、導回登入頁…）；
  登入後登出再登入、登出沒送到（離線補送）、補送先於登入、帶 #/bulletin 等深連結未登入進來登入後導回原頁、
  手機主畫面啟動清 # 的邏輯（standalone：#/bulletin 清掉、#/claim 保留、同一次使用再載入不再清）、Tab 順序。
全程 mock、只連 127.0.0.1、亂數固定。
"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import common  # noqa: E402

mode, tree, out = sys.argv[1], os.path.abspath(sys.argv[2]), sys.argv[3]
UI = sys.argv[sys.argv.index('--ui') + 1] if '--ui' in sys.argv else 'new'
common.ROOT = tree   # 要服務哪一棵程式樹

import shots_login_ui as S  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

S.UI = UI

SNAP_JS = r"""() => {
  const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return !e.hidden && r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const txt = (e) => e.textContent.replace(/\s+/g, ' ').trim();
  const root = document.querySelector('.login-card') || document.body;
  const out = {};
  out.title = document.title;
  out.h1 = Array.from(root.querySelectorAll('h1')).map(txt);
  out.toasts = Array.from(document.querySelectorAll('.login-card .toast, .toast-stack .toast')).filter(vis).map((e) => e.className.replace(/\s+/g, ' ') + '｜' + txt(e));
  out.paras = Array.from(root.querySelectorAll('p')).filter(vis).map((e) => (e.getAttribute('data-role') || '') + '｜' + txt(e));
  out.buttons = Array.from(root.querySelectorAll('button, a.btn')).filter(vis).map((e) => (e.getAttribute('data-role') || e.tagName) + '｜' + txt(e) + (e.disabled ? '｜disabled' : '') + (e.getAttribute('href') ? '｜' + e.getAttribute('href') : ''));
  out.links = Array.from(root.querySelectorAll('a')).filter(vis).map((e) => (e.getAttribute('data-role') || '') + '｜' + txt(e) + '｜' + e.getAttribute('href'));
  out.fields = Array.from(root.querySelectorAll('input, select')).filter((e) => !e.closest('[hidden]')).map((e) => ({ id: e.id, name: e.getAttribute('name'), type: e.getAttribute('type'), ac: e.getAttribute('autocomplete'), im: e.getAttribute('inputmode'), ap: e.getAttribute('autocapitalize'), ao: e.getAttribute('autocorrect'), ph: e.getAttribute('placeholder'), req: e.required, dis: e.disabled, val: e.type === 'password' ? (e.value ? '(有值)' : '') : e.value }));
  out.form = Array.from(root.querySelectorAll('form')).map((f) => f.getAttribute('data-role') + '|novalidate=' + f.noValidate);
  out.active = document.activeElement ? (document.activeElement.id || document.activeElement.getAttribute('data-role') || document.activeElement.tagName) : null;
  out.hash = location.hash;
  out.hero = !!document.querySelector('.login-bg[data-hero]');
  out.screen = Array.from(document.querySelectorAll('[data-screen]')).map((e) => e.getAttribute('data-screen'));
  out.noscroll = document.documentElement.scrollWidth <= window.innerWidth;
  return out;
}"""
STORE_JS = r"""() => ({
  url: location.pathname + location.hash,
  search: location.search,
  ls: Object.keys(localStorage).sort(),
  ss: Object.keys(sessionStorage).sort(),
})"""

RES = {}
CORE = {'login', 'logout', 'claimLookup', 'claimSubmit', 'orgOptions', 'forgotReset', 'applySubmit', 'applyStatus'}


class Flow:
    def __init__(self, browser, name, w=1384, h=900, init=None, line=False):
        self.name = name
        self.ctx = browser.new_context(viewport={'width': w, 'height': h})
        self.page = self.ctx.new_page()
        self.mock = S.M(self.base)
        self.hold = S.Hold()
        self.blocked = S.prepare(self.ctx, self.page, self.mock, self.hold)
        if init:
            self.ctx.add_init_script(init)
        self.obs = []
        self.ext = []
        self.page.on('request', lambda r: self.ext.append(r.url) if not r.url.startswith(('http://127.0.0.1', 'data:', 'blob:')) and 'script.google' not in r.url and '/platform/api' not in r.url else None)

    base = None

    def snap(self, label):
        self.obs.append([label, self.page.evaluate(SNAP_JS)])

    def done(self):
        st = self.page.evaluate(STORE_JS)
        RES[self.name] = {
            'obs': self.obs,
            # 登入前畫面自己送的請求（嚴格比順序）；登入成功後殼在背景並行送的（首頁、待辦…）順序每次不同，只比次數與內容（排序後）
            'reqs': [r for r in self.mock.reqs if r[0] in CORE],
            'reqs_background': sorted(json.dumps(r, ensure_ascii=False, sort_keys=True) for r in self.mock.reqs if r[0] not in CORE),
            'final': st,
            'blocked': sorted(set(u.split('?')[0] for u in self.blocked)),
            'leaked': self.mock.leaked,
            'external': sorted(set(u.split('?')[0] for u in self.ext)),
        }
        self.ctx.close()


def login_page(f, hash_=''):
    S.open_login(f.page, f.base, hash_)


def do_login(f, user, pw, how='click', wait_app=False):
    f.page.fill('#login-username', user)
    f.page.fill('#login-password', pw)
    if how == 'enter':
        f.page.press('#login-password', 'Enter')
    else:
        f.page.click('.login-card [data-role="submit"]')
    if wait_app:
        f.page.wait_for_selector('[data-role="view-content"]', state='attached', timeout=10000)
        f.page.wait_for_timeout(2500)
    else:
        f.page.wait_for_timeout(500)


def flows(browser, base):
    Flow.base = base

    # ---- 登入 ----
    for how in ('click', 'enter'):
        f = Flow(browser, 'login_ok_' + how)
        login_page(f)
        f.snap('空白登入頁')
        do_login(f, 'admin', 'e2e-admin', how, wait_app=True)
        f.snap('登入後')
        f.done()

    f = Flow(browser, 'login_trim_username')
    login_page(f)
    do_login(f, '  admin  ', 'e2e-admin', 'click', wait_app=True)
    f.done()

    f = Flow(browser, 'login_badpw')
    login_page(f)
    do_login(f, 'admin', 'wrong-pass')
    f.snap('密碼錯誤')
    f.page.fill('#login-password', 'e2e-admin')
    f.page.click('.login-card [data-role="submit"]')
    f.page.wait_for_selector('[data-role="view-content"]', state='attached', timeout=10000)
    f.page.wait_for_timeout(2500)
    f.snap('改對後登入')
    f.done()

    f = Flow(browser, 'login_empty')
    login_page(f)
    f.page.click('.login-card [data-role="submit"]')
    f.snap('都空白')
    f.page.fill('#login-username', 'admin')
    f.page.click('.login-card [data-role="submit"]')
    f.snap('只填帳號')
    f.page.fill('#login-username', '')
    f.page.fill('#login-password', 'x')
    f.page.click('.login-card [data-role="submit"]')
    f.snap('只填密碼')
    f.page.fill('#login-username', '   ')
    f.page.click('.login-card [data-role="submit"]')
    f.snap('帳號全空白字元')
    f.done()

    f = Flow(browser, 'login_locked_backend')
    login_page(f)
    do_login(f, 'LOCK001', 'demo-pass-1')
    f.snap('後端說被鎖')
    f.done()

    f = Flow(browser, 'login_cooldown')
    login_page(f)
    for i in range(3):
        do_login(f, 'admin', 'wrong-pass')
        f.snap('第%d次錯' % (i + 1))
    f.page.fill('#login-password', 'e2e-admin')
    f.page.click('.login-card [data-role="submit"]', force=True)
    f.page.wait_for_timeout(300)
    f.snap('冷卻中再點（不送）')
    f.page.press('#login-password', 'Enter')
    f.page.wait_for_timeout(300)
    f.snap('冷卻中按 Enter（不送）')
    f.done()

    for nm, user, pw in (('login_pending', 'PEND001', 'right-pass'), ('login_rejected', 'REJ001', 'right-pass'), ('login_disabled', 'OFF001', 'x'),
                         ('login_pending_wrongpw', 'PEND001', 'wrong-pass')):
        f = Flow(browser, nm)
        login_page(f)
        do_login(f, user, pw)
        f.snap('結果')
        f.done()

    f = Flow(browser, 'login_links_tab_order')
    login_page(f)
    f.snap('連結')
    order = []
    f.page.focus('#login-username')
    for _ in range(6):
        order.append(f.page.evaluate("() => document.activeElement.id || document.activeElement.getAttribute('data-role') || document.activeElement.tagName"))
        f.page.keyboard.press('Tab')
    f.obs.append(['Tab 順序', order])
    f.done()

    # ---- 第一次使用 ----
    f = Flow(browser, 'claim_full')
    login_page(f)
    f.page.click('[data-role="to-claim"]')
    f.page.wait_for_selector('#claim-name')
    f.snap('第一步')
    f.page.click('.login-card [data-role="submit"]')
    f.snap('沒填名字')
    f.page.fill('#claim-name', '示範甲')
    f.page.press('#claim-name', 'Enter')
    f.page.wait_for_selector('#claim-pw')
    f.snap('第二步')
    S.fill_claim_form(f.page)
    f.page.fill('#claim-pw', 'short')
    f.page.fill('#claim-pw2', 'short')
    S.submit(f.page)
    f.snap('密碼太短')
    f.page.fill('#claim-pw', 'demo-pass-1')
    f.page.fill('#claim-pw2', 'demo-pass-9')
    S.submit(f.page)
    f.snap('兩次不一樣')
    f.page.fill('#claim-pw2', 'demo-pass-1')
    f.page.select_option('#claim-title', '')
    S.submit(f.page)
    f.snap('沒選職稱')
    f.page.select_option('#claim-title', 'pt')
    S.submit(f.page)
    f.page.wait_for_selector('[data-role="claim-sent"]')
    f.snap('已送出')
    f.page.click('.login-card [data-role="back"]')
    f.page.wait_for_selector('#login-username')
    f.snap('回登入頁（帶入編號）')
    do_login(f, 'DZY901', 'demo-pass-1')
    f.snap('用新編號登入（等審核）')
    f.done()

    f = Flow(browser, 'claim_notfound_to_apply')
    login_page(f, '#/claim')
    f.page.fill('#claim-name', '示範查無')
    S.submit(f.page)
    f.snap('查無')
    f.page.click('[data-role="to-apply"]')
    f.page.wait_for_selector('#apply-name')
    f.snap('申請帳號頁')
    f.page.go_back()
    f.page.wait_for_timeout(400)
    f.snap('上一頁')
    f.done()

    f = Flow(browser, 'claim_notfound_to_status')
    login_page(f, '#/claim')
    f.page.fill('#claim-name', '示範查無')
    S.submit(f.page)
    f.page.click('[data-role="to-apply-status"]')
    f.page.wait_for_selector('#apst-name')
    f.snap('查進度頁')
    f.done()

    for nm, name in (('claim_ratelimit', '示範乙'), ('claim_ambiguous', '示範同名'), ('claim_already', '示範已開通')):
        f = Flow(browser, nm)
        login_page(f, '#/claim')
        f.page.fill('#claim-name', name)
        S.submit(f.page)
        f.snap('結果')
        f.done()

    for nm, phone in (('claim_submit_mismatch', '0900000000'), ('claim_submit_ratelimit', '0911111111')):
        f = Flow(browser, nm)
        login_page(f, '#/claim')
        S.goto_claim_form(f.page)
        S.fill_claim_form(f.page, phone=phone)
        S.submit(f.page)
        f.snap('結果')
        f.page.click('.login-card [data-role="back"]')
        f.page.wait_for_selector('#claim-name')
        f.snap('這不是我，回上一步')
        f.done()

    f = Flow(browser, 'claim_back_to_login')
    login_page(f, '#/claim')
    f.page.click('.login-card [data-role="back"]')
    f.page.wait_for_selector('#login-username')
    f.snap('回登入')
    f.done()

    # ---- 忘記密碼 ----
    f = Flow(browser, 'forgot_cases')
    login_page(f, '#/forgot')
    f.snap('空白')
    S.fill_forgot(f.page, emp='ABC12')
    S.submit(f.page)
    f.snap('編號格式錯')
    S.fill_forgot(f.page)
    f.page.fill('#forgot-pw', 'short')
    f.page.fill('#forgot-pw2', 'short')
    S.submit(f.page)
    f.snap('密碼太短')
    f.page.fill('#forgot-pw', 'demo-pass-2')
    f.page.fill('#forgot-pw2', 'demo-pass-3')
    S.submit(f.page)
    f.snap('兩次不一樣')
    S.fill_forgot(f.page, birthday='1999-09-09')
    S.submit(f.page)
    f.snap('資料不符')
    S.fill_forgot(f.page, emp='dzy777')
    S.submit(f.page)
    f.snap('鎖 1 小時（小寫編號會轉大寫）')
    S.fill_forgot(f.page, emp='DZY888')
    S.submit(f.page)
    f.snap('鎖 24 小時')
    f.done()

    f = Flow(browser, 'forgot_ok')
    login_page(f, '#/forgot')
    S.fill_forgot(f.page)
    S.submit(f.page)
    f.page.wait_for_selector('#login-username')
    f.snap('成功回登入')
    f.done()

    f = Flow(browser, 'forgot_back')
    login_page(f, '#/forgot')
    f.page.click('.login-card [data-role="back"]')
    f.page.wait_for_selector('#login-username')
    f.snap('回登入')
    f.done()

    # ---- 申請帳號／查進度 ----
    f = Flow(browser, 'apply_cases')
    login_page(f, '#/apply')
    f.page.wait_for_selector('#apply-name')
    f.snap('空白')
    S.submit(f.page)
    f.snap('沒填名字')
    S.fill_apply_form(f.page)
    f.page.fill('#apply-pw2', 'zzzz-zzzz')
    S.submit(f.page)
    f.snap('密碼不一樣')
    S.fill_apply_form(f.page)
    f.page.select_option('#apply-title', '')
    S.submit(f.page)
    f.snap('沒選職稱')
    S.fill_apply_form(f.page, name='示範在名冊')
    S.submit(f.page)
    f.snap('名冊已有')
    f.page.click('[data-role="to-claim"]')
    f.page.wait_for_selector('#claim-name')
    f.snap('導去第一次使用')
    f.done()

    f = Flow(browser, 'apply_limit')
    login_page(f, '#/apply')
    f.page.wait_for_selector('#apply-name')
    S.fill_apply_form(f.page, name='示範限流')
    S.submit(f.page)
    f.snap('申請太多')
    f.done()

    f = Flow(browser, 'apply_ok_then_status')
    login_page(f, '#/apply')
    f.page.wait_for_selector('#apply-name')
    S.fill_apply_form(f.page)
    S.submit(f.page)
    f.page.wait_for_selector('[data-role="apply-sent"]')
    f.snap('已送出')
    f.page.click('[data-role="to-status"]')
    f.page.wait_for_selector('#apst-name')
    f.snap('查進度')
    f.done()

    for ph, nm in (('0911000001', 'pending'), ('0911000002', 'approved'), ('0911000003', 'rejected'), ('0911000004', 'none'), ('0911000005', 'limit')):
        f = Flow(browser, 'status_' + nm)
        login_page(f, '#/apply-status')
        f.page.fill('#apst-name', '示範丙')
        f.page.fill('#apst-phone', ph)
        S.submit(f.page)
        f.snap('結果')
        if nm == 'approved':
            f.page.click('[data-role="to-login"]')
            f.page.wait_for_selector('#login-username')
            f.snap('用這個編號登入')
        f.done()

    f = Flow(browser, 'status_validation')
    login_page(f, '#/apply-status')
    S.submit(f.page)
    f.snap('沒填名字')
    f.page.fill('#apst-name', '示範丙')
    f.page.fill('#apst-phone', '12345')
    S.submit(f.page)
    f.snap('手機格式錯')
    f.page.click('[data-role="to-apply"]')
    f.page.wait_for_selector('#apply-name')
    f.snap('我要申請帳號')
    f.page.click('[data-role="to-status"]')
    f.page.wait_for_selector('#apst-name')
    f.page.click('.login-card [data-role="back"]')
    f.page.wait_for_selector('#login-username')
    f.snap('回登入')
    f.done()

    # ---- line.html ----
    line_states = [('reset', '', None), ('reset_pw_ok', '', 'ok'), ('reset_short', '', 'short'), ('reset_rate', '', 'rate'), ('loading', '', None),
                   ('preparing', '', None), ('not_trusted_wait', '', None), ('not_trusted_punch', '', None), ('not_bound', '', None),
                   ('ambiguous', '', None), ('blocked', '', None), ('need_review', '', None), ('off', '', None), ('wrong_op', '', None),
                   ('net', '', None), ('reopen', '', None), ('reset_badlink', '&m=xyz', None), ('reset_claim', '&m=claim', None), ('liff_error', '', None)]
    for st, search, act in line_states:
        real = {'reset_pw_ok': 'reset', 'reset_short': 'reset', 'reset_badlink': 'reset', 'reset_claim': 'reset'}.get(st, st)
        f = Flow(browser, 'line_' + st)
        S.open_line(f.page, f.base, real, search)
        f.snap('畫面')
        if act == 'ok':
            S._line_reset_pw(f.page)
            f.snap('送出後')
        elif act == 'short':
            S._line_reset_short(f.page)
            f.snap('密碼太短')
        elif act == 'rate':
            S._line_reset_pw(f.page)
            f.snap('被限流')
        f.obs.append(['fetch 呼叫', f.page.evaluate('() => window.__calls')])
        f.done()

    # ---- 登出／補送／深連結／standalone ----
    f = Flow(browser, 'relogin_after_logout')
    login_page(f)
    do_login(f, 'admin', 'e2e-admin', wait_app=True)
    f.page.click('[data-role="nav-desktop"] [data-nav="__logout__"]')
    f.page.wait_for_selector('#login-username', timeout=10000)
    f.page.wait_for_timeout(800)
    f.snap('登出後')
    do_login(f, 'admin', 'e2e-admin', wait_app=True)
    f.snap('再登入')
    f.done()

    f = Flow(browser, 'logout_offline_pending')
    login_page(f)
    do_login(f, 'admin', 'e2e-admin', wait_app=True)
    f.page.route(lambda u: '/platform/api' in u, lambda r: r.abort() if 'logout' in (r.request.post_data or '') else r.fallback())
    f.page.click('[data-role="nav-desktop"] [data-nav="__logout__"]')
    f.page.wait_for_selector('#login-username', timeout=15000)
    f.page.wait_for_timeout(800)
    f.snap('登出（後端沒收到）')
    f.done()

    f = Flow(browser, 'pending_logout_flushed_before_login',
             init="try { if (!localStorage.getItem('seeded')) { localStorage.setItem('seeded', '1'); localStorage.setItem('dzy.pendingLogout', 'e2e-token-admin'); } } catch (e) {}")
    login_page(f)
    f.page.wait_for_timeout(800)
    f.snap('開頁')
    do_login(f, 'admin', 'e2e-admin', wait_app=True)
    f.done()

    f = Flow(browser, 'deeplink_bulletin')
    f.page.goto('about:blank')
    f.page.goto('%s/index.html?ui=%s#/bulletin' % (f.base, UI))
    f.page.wait_for_selector('#login-username')
    f.snap('未登入帶 #/bulletin')
    do_login(f, 'admin', 'e2e-admin', wait_app=True)
    f.snap('登入後')
    f.done()

    f = Flow(browser, 'hash_switch_on_login')
    login_page(f)
    f.page.evaluate("() => { location.hash = '#/forgot'; }")
    f.page.wait_for_selector('#forgot-emp')
    f.snap('切到 forgot')
    f.page.evaluate("() => { location.hash = '#/claim'; }")
    f.page.wait_for_selector('#claim-name')
    f.snap('切到 claim')
    f.page.evaluate("() => { location.hash = ''; }")
    f.page.wait_for_selector('#login-username')
    f.snap('切回登入')
    f.done()

    standalone = "Object.defineProperty(window.navigator, 'standalone', { get: () => true });"
    for nm, h in (('standalone_bulletin', '#/bulletin'), ('standalone_claim', '#/claim'), ('standalone_forgot', '#/forgot'), ('standalone_apply', '#/apply'), ('standalone_home', '')):
        f = Flow(browser, nm, init=standalone)
        f.page.goto('about:blank')
        f.page.goto('%s/index.html?ui=%s%s' % (f.base, UI, h))
        f.page.wait_for_selector('.login-card')
        f.page.wait_for_timeout(300)
        f.snap('第一次載入')
        f.page.goto('about:blank')
        f.page.goto('%s/index.html?ui=%s%s' % (f.base, UI, h))
        f.page.wait_for_selector('.login-card')
        f.page.wait_for_timeout(300)
        f.snap('第二次載入（同一次使用）')
        f.done()


def main():
    httpd, base = common.start_server(S.free_port(9332))
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        flows(browser, base)
        browser.close()
    httpd.shutdown()
    open(out, 'w', encoding='utf-8').write(json.dumps(RES, ensure_ascii=False, indent=1, sort_keys=True))
    nreq = sum(len(v['reqs']) + len(v['reqs_background']) for v in RES.values())
    nobs = sum(len(v['obs']) for v in RES.values())
    leaked = [k for k, v in RES.items() if v['leaked']]
    print('[%s ui=%s] %d 個流程、%d 筆畫面快照、%d 筆後端請求 → %s；流出：%s' % (mode, UI, len(RES), nobs, nreq, out, leaked or '無'))


main()
