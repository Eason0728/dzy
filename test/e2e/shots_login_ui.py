#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""登入前畫面改外觀（登入、第一次使用、忘記密碼、申請帳號、查申請進度、line.html）假資料預覽＋截圖＋量測（2026-12-23，第 6 批）。
全程 mock、姓名全是虛構（示範甲／示範乙…）、編號是 DZY9xx 假號，沒有真名、沒有真實資料；只綁 127.0.0.1，page.route 擋掉所有外網
（含 LINE 的 liff.line.me；line.html 的 LIFF 與 fetch 用 window.__LINE_AUTH_TEST__ 注入假的，那個掛勾只在 127.0.0.1 生效）。

用法：
  本機預覽（自己點）：
    python3 test/e2e/shots_login_ui.py --serve <埠> [--headless] [--ui new|old]
      → 開瀏覽器到登入頁，印出可以試的假帳號與情境；關掉視窗就結束。縮到 860px 以下看手機版。
        （假後端是這個瀏覽器視窗自己攔截的，把網址貼到別的瀏覽器登不進去。）
  截圖＋量測：
    python3 test/e2e/shots_login_ui.py <輸出資料夾> [埠] [--only 名稱關鍵字,…] [--ui new|old] [--old <改版前程式樹>]
      → 每個情境 × 寬度 1384、390、375、320、390×600（矮視窗模擬鍵盤彈出）各拍一張（1384、390、320 另拍字體特大），
        量：橫向捲動（scrollWidth<=innerWidth）、主要按鈕是否在視窗內且沒被遮（elementFromPoint）、對比值（白底上每個可見文字，
        一般字 4.5:1、大字 3:1；停用中的元件另列）、手機整頁下半部有沒有大片深色；結果寫 <輸出資料夾>/量測.txt，有一項 FAIL 就印 FAIL、結束碼 1。
      --ui old：全部改用 ?ui=old 舊外觀拍（舊外觀只量橫捲與按鈕，不量對比）。
      --old <目錄>：改拍改版前的畫面（目錄＝git archive 出來的 origin/main 樹），同一組情境（選擇器沒變）。
      → 另外固定加跑「橫向」一段（2026-12-23）：手機橫拿 844×390、667×375、568×320 × 三張品牌照（麻的小辛辣、墨竹亭、一悟），
        量登入頁的品牌標誌有沒有完整顯示（用 .login-blur 的實際框＋background-size／position 算出照片實際貼法，標誌在照片上的比例框要整個落在可見範圍內）、
        帳號欄是否一進來就在視窗內、無橫向捲動；截圖 <輸出資料夾>/橫向_<寬>x<高>_<照片>.png，結果併進量測.txt（用 --only 篩情境時不跑；--only 橫向 只跑這一段）。
      → 橫向尺寸另含 800×600、860×640（2026-12-24）；除登入頁外，橫向也拍忘記密碼、第一次使用（只用麻的小辛辣一張照片）；
        登入頁在視窗高 ≤400 的橫向（568×320、667×375、844×390；341–400 是 2026-12-25 加判）另斷言「送出鈕與下方連結的 bottom ≤ 視窗高」（不用捲就看得到）；高於 400 的橫向只記錄；忘記密碼頁欄位多、本來就要捲，只記錄不判 FAIL。
引擎：環境變數 E2E_ENGINE（預設 chromium，可設 webkit，接近 iPhone Safari；webkit 要先 playwright install webkit）。
預覽埠只用 9331–9339。
"""
import copy
import json
import os
import socket
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402
from common import MockBackend, USERS, start_server  # noqa: E402

from playwright.sync_api import sync_playwright  # noqa: E402

VIEWS = [('1384', 1384, 900), ('390', 390, 844), ('375', 375, 667), ('320', 320, 568), ('390x600', 390, 600)]
FZ3_VIEWS = {'1384', '390', '320'}
UI = 'new'
ENGINE = os.environ.get('E2E_ENGINE', 'chromium').strip().lower() or 'chromium'
if ENGINE not in ('chromium', 'webkit'):
    raise SystemExit('E2E_ENGINE 只能是 chromium 或 webkit（目前：%s）' % ENGINE)


def launch_browser(pw, **kw):
    """依 E2E_ENGINE 啟動瀏覽器（預設 chromium）"""
    return getattr(pw, ENGINE).launch(**kw)


# ---------------- 假後端 ----------------
class M(MockBackend):
    """登入前各動作的假回應；所有 platform 請求（不含 token）記在 reqs。姓名一律虛構。"""

    def __init__(self, base):
        super().__init__(base)
        self.reqs = []

    def platform_action(self, action, body):
        payload = copy.deepcopy(body.get('payload') or {})
        self.reqs.append([action, payload])
        p = payload
        if action == 'login':
            name = p.get('username')
            if name == 'LOCK001':
                return {'ok': False, 'error': '嘗試次數過多，請 15 分鐘後再試'}
            if name == 'PEND001' or name == 'DZY901':
                return {'ok': False, 'error': '帳號還在等主管審核'} if p.get('password') == 'right-pass' or name == 'DZY901' else {'ok': False, 'error': '帳號或密碼錯誤'}
            if name == 'REJ001':
                return {'ok': False, 'error': '帳號資料被退回，請找人資重新開通'} if p.get('password') == 'right-pass' else {'ok': False, 'error': '帳號或密碼錯誤'}
            if name == 'OFF001':
                return {'ok': False, 'error': '帳號已停用'}
            return super().platform_action(action, body)
        if action == 'claimLookup':
            n = (p.get('name') or '').strip()
            if n == '示範甲':
                return {'ok': True, 'data': {'emp_no': 'DZY901'}}
            if n == '示範乙':
                return {'ok': False, 'error': '操作太頻繁，請稍後再試', 'code': 'too_many'}
            if n == '示範同名':
                return {'ok': False, 'error': '名單上有同名的人，請找後台', 'code': 'name_ambiguous'}
            if n == '示範已開通':
                return {'ok': False, 'error': '這個名字已經開通，請用編號登入', 'code': 'already_claimed'}
            return {'ok': False, 'error': '名單上找不到這個名字，請申請帳號', 'code': 'not_in_roster'}
        if action == 'claimSubmit':
            if p.get('phone') == '0900000000':
                return {'ok': False, 'error': '姓名與編號對不上，請重新輸入全名'}
            if p.get('phone') == '0911111111':
                return {'ok': False, 'error': '操作太頻繁，請稍後再試'}
            return {'ok': True, 'pending': True, 'data': {'pending': True, 'emp_no': p.get('emp_no')}}
        if action == 'forgotReset':
            e = p.get('emp_no')
            if e == 'DZY777':
                return {'ok': False, 'error': '錯太多次，請 1 小時後再試，或找後台'}
            if e == 'DZY888':
                return {'ok': False, 'error': '忘記密碼已鎖住，請找後台解鎖，或 24 小時後再試'}
            if p.get('birthday') == '1999-09-09':
                return {'ok': False, 'error': '資料不符，請確認或找後台'}
            return {'ok': True, 'data': {}}
        if action == 'applySubmit':
            if p.get('name') == '示範在名冊':
                return {'ok': False, 'error': '名冊上已經有這個名字，請用「第一次使用」', 'code': 'name_in_roster'}
            if p.get('name') == '示範限流':
                return {'ok': False, 'error': '目前申請太多，請稍後再試或找主管'}
            return {'ok': True, 'data': {'pending': True}}
        if action == 'applyStatus':
            ph = p.get('phone')
            if ph == '0911000001':
                return {'ok': True, 'data': {'status': 'pending'}}
            if ph == '0911000002':
                return {'ok': True, 'data': {'status': 'approved', 'emp_no': 'DZY902'}}
            if ph == '0911000003':
                return {'ok': True, 'data': {'status': 'rejected', 'reason': '示範：資料不完整，請重新填寫'}}
            if ph == '0911000005':
                return {'ok': False, 'error': '查詢次數過多，請稍後再試'}
            return {'ok': True, 'data': {'status': 'none'}}
        return super().platform_action(action, body)


class Hold:
    """把平台請求先扣住（不回），好拍「載入中／送出中」畫面；release() 放行"""

    def __init__(self):
        self.on = False
        self.held = []

    def handler(self, route):
        if self.on:
            self.held.append(route)
        else:
            route.fallback()

    def release(self):
        self.on = False
        held, self.held = self.held, []
        for r in held:
            r.fallback()


def prepare(context, page, mock, hold=None):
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
    if hold is not None:
        page.route(lambda u: '/platform/api' in u, hold.handler)
    context.add_init_script("""(() => {
      let seed = 20261223;
      Math.random = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
    })();""")
    return blocked


def free_port(preferred):
    want = [preferred] + [p for p in range(9331, 9340) if p != preferred]
    for p in want:
        if not 9331 <= p <= 9339:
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
    raise SystemExit('9331–9339 全都被佔用，請稍後再試')


# ---------------- 開頁／動作小工具 ----------------
def open_login(page, base, hash_='', hero=None):
    page.goto('about:blank')
    page.goto('%s/index.html?ui=%s%s' % (base, UI, hash_))
    page.wait_for_selector('.login-card', timeout=15000)
    page.wait_for_timeout(250)
    if hero:
        page.evaluate("(h) => document.querySelector('.login-bg').setAttribute('data-hero', h)", hero)


def card(page):
    return page.locator('.login-card')


def fill(page, sel, val):
    page.fill(sel, val)


def submit(page):
    page.click('.login-card [data-role="submit"]')
    page.wait_for_timeout(350)


def goto_claim_form(page, name='示範甲'):
    page.fill('#claim-name', name)
    submit(page)
    page.wait_for_selector('#claim-pw', timeout=5000)


def fill_claim_form(page, phone='0912345678'):
    page.fill('#claim-pw', 'demo-pass-1')
    page.fill('#claim-pw2', 'demo-pass-1')
    page.select_option('#claim-brand', 'mzt')
    page.select_option('#claim-unit', 'mzt-gf')
    page.select_option('#claim-title', 'pt')
    page.fill('#claim-birthday', '2000-01-01')
    page.fill('#claim-phone', phone)
    page.fill('#claim-address', '示範市示範路 1 號')


def fill_apply_form(page, name='示範丙'):
    page.fill('#apply-name', name)
    page.fill('#apply-pw', 'demo-pass-1')
    page.fill('#apply-pw2', 'demo-pass-1')
    page.select_option('#apply-brand', 'mzt')
    page.select_option('#apply-unit', 'mzt-gf')
    page.select_option('#apply-title', 'pt')
    page.fill('#apply-birthday', '2001-02-03')
    page.fill('#apply-phone', '0912345678')
    page.fill('#apply-address', '示範市示範路 2 號')


def fill_forgot(page, emp='DZY901', birthday='2000-01-01'):
    page.fill('#forgot-emp', emp)
    page.fill('#forgot-birthday', birthday)
    page.fill('#forgot-phone', '0912345678')
    page.fill('#forgot-pw', 'demo-pass-2')
    page.fill('#forgot-pw2', 'demo-pass-2')


# ---------------- 情境（名稱、準備函式、使用的品牌照片）----------------
# 每個函式拿 (page, base, ctx) 做到畫面停在要拍的樣子；ctx 有 hold、mock。
def sc_login_empty(page, base, ctx):
    open_login(page, base, hero='mala')


def sc_login_filled(page, base, ctx):
    open_login(page, base, hero='mzt')
    page.fill('#login-username', 'DZY001')
    page.fill('#login-password', 'demo-pass-1')


def sc_login_focus(page, base, ctx):
    open_login(page, base, hero='yakiniku')
    page.fill('#login-username', 'DZY001')
    page.click('#login-password')


def sc_login_badpw(page, base, ctx):
    open_login(page, base, hero='mala')
    page.fill('#login-username', 'admin')
    page.fill('#login-password', 'wrong-pass')
    submit(page)
    page.wait_for_selector('.login-card [data-role="error"]:not([hidden])')


def sc_login_noinput(page, base, ctx):
    open_login(page, base, hero='mzt')
    submit(page)


def sc_login_locked_msg(page, base, ctx):
    open_login(page, base, hero='yakiniku')
    page.fill('#login-username', 'LOCK001')
    page.fill('#login-password', 'demo-pass-1')
    submit(page)


def sc_login_cooldown(page, base, ctx):
    open_login(page, base, hero='mala')
    page.fill('#login-username', 'admin')
    for _ in range(3):
        page.fill('#login-password', 'wrong-pass')
        page.click('.login-card [data-role="submit"]')
        page.wait_for_timeout(450)
    page.wait_for_selector('.login-card [data-role="hint"]:not(:empty)')


def sc_login_loading(page, base, ctx):
    open_login(page, base, hero='mzt')
    page.fill('#login-username', 'admin')
    page.fill('#login-password', 'wrong-pass')   # 放行後是「帳號或密碼錯誤」；用對的密碼會真的登進去，token 留在這個 context，後面的登入前畫面就拍不到了
    ctx['hold'].on = True
    page.click('.login-card [data-role="submit"]')
    page.wait_for_timeout(500)
    ctx['release'] = True


def sc_login_pending(page, base, ctx):
    open_login(page, base, hero='yakiniku')
    page.fill('#login-username', 'PEND001')
    page.fill('#login-password', 'right-pass')
    submit(page)


def sc_login_rejected(page, base, ctx):
    open_login(page, base, hero='mala')
    page.fill('#login-username', 'REJ001')
    page.fill('#login-password', 'right-pass')
    submit(page)


def sc_claim_name(page, base, ctx):
    open_login(page, base, '#/claim', hero='mala')


def sc_claim_name_loading(page, base, ctx):
    open_login(page, base, '#/claim', hero='mzt')
    page.fill('#claim-name', '示範甲')
    ctx['hold'].on = True
    page.click('.login-card [data-role="submit"]')
    page.wait_for_timeout(500)
    ctx['release'] = True


def sc_claim_notfound(page, base, ctx):
    open_login(page, base, '#/claim', hero='yakiniku')
    page.fill('#claim-name', '示範查無')
    submit(page)
    page.wait_for_selector('[data-role="apply-links"]')


def sc_claim_ratelimit(page, base, ctx):
    open_login(page, base, '#/claim', hero='mala')
    page.fill('#claim-name', '示範乙')
    submit(page)


def sc_claim_form(page, base, ctx):
    open_login(page, base, '#/claim', hero='mzt')
    goto_claim_form(page)


def sc_claim_form_filled(page, base, ctx):
    open_login(page, base, '#/claim', hero='yakiniku')
    goto_claim_form(page)
    fill_claim_form(page)


def sc_claim_form_pwerr(page, base, ctx):
    open_login(page, base, '#/claim', hero='mala')
    goto_claim_form(page)
    fill_claim_form(page)
    page.fill('#claim-pw2', 'other-pass-9')
    submit(page)


def sc_claim_mismatch(page, base, ctx):
    open_login(page, base, '#/claim', hero='mzt')
    goto_claim_form(page)
    fill_claim_form(page, phone='0900000000')
    submit(page)
    page.wait_for_timeout(300)


def sc_claim_sent(page, base, ctx):
    open_login(page, base, '#/claim', hero='yakiniku')
    goto_claim_form(page)
    fill_claim_form(page)
    submit(page)
    page.wait_for_selector('[data-role="claim-sent"]')


def sc_forgot_empty(page, base, ctx):
    open_login(page, base, '#/forgot', hero='mala')


def sc_forgot_filled(page, base, ctx):
    open_login(page, base, '#/forgot', hero='mzt')
    fill_forgot(page)


def sc_forgot_formaterr(page, base, ctx):
    open_login(page, base, '#/forgot', hero='yakiniku')
    fill_forgot(page, emp='ABC12')
    submit(page)


def sc_forgot_mismatch(page, base, ctx):
    open_login(page, base, '#/forgot', hero='mala')
    fill_forgot(page, birthday='1999-09-09')
    submit(page)


def sc_forgot_timelock(page, base, ctx):
    open_login(page, base, '#/forgot', hero='mzt')
    fill_forgot(page, emp='DZY777')
    submit(page)


def sc_forgot_locked24(page, base, ctx):
    open_login(page, base, '#/forgot', hero='yakiniku')
    fill_forgot(page, emp='DZY888')
    submit(page)


def sc_forgot_sending(page, base, ctx):
    open_login(page, base, '#/forgot', hero='mala')
    fill_forgot(page)
    ctx['hold'].on = True
    page.click('.login-card [data-role="submit"]')
    page.wait_for_timeout(500)
    ctx['release'] = True
    # 放行後成功會自己切回登入畫面；要等它切完再進下一個情境，不然 WebKit 會在畫面轉換中被 goto('about:blank') 卡住（原本放行後馬上換頁）
    ctx['settle'] = '#login-username'


def sc_forgot_done(page, base, ctx):
    open_login(page, base, '#/forgot', hero='mzt')
    fill_forgot(page)
    submit(page)
    page.wait_for_selector('#login-username')


def sc_apply_form(page, base, ctx):
    open_login(page, base, '#/apply', hero='yakiniku')
    page.wait_for_selector('#apply-name')


def sc_apply_filled(page, base, ctx):
    open_login(page, base, '#/apply', hero='mala')
    page.wait_for_selector('#apply-name')
    fill_apply_form(page)


def sc_apply_inroster(page, base, ctx):
    open_login(page, base, '#/apply', hero='mzt')
    page.wait_for_selector('#apply-name')
    fill_apply_form(page, name='示範在名冊')
    submit(page)


def sc_apply_sent(page, base, ctx):
    open_login(page, base, '#/apply', hero='yakiniku')
    page.wait_for_selector('#apply-name')
    fill_apply_form(page)
    submit(page)
    page.wait_for_selector('[data-role="apply-sent"]')


def _status(phone):
    def fn(page, base, ctx):
        open_login(page, base, '#/apply-status', hero='mala' if phone.endswith('1') else 'mzt' if phone.endswith('2') else 'yakiniku')
        page.fill('#apst-name', '示範丙')
        page.fill('#apst-phone', phone)
        submit(page)
    return fn


def sc_status_empty(page, base, ctx):
    open_login(page, base, '#/apply-status', hero='mala')


def sc_status_badphone(page, base, ctx):
    open_login(page, base, '#/apply-status', hero='mzt')
    page.fill('#apst-name', '示範丙')
    page.fill('#apst-phone', '12345')
    submit(page)


# ---- line.html ----
LINE_JS = r"""
(() => {
  const STATE = %s;
  window.__calls = [];
  const R = {
    reset: { check: { ok: true, mode: 'reset', name: '示範甲', emp_no: 'DZY901', nonce: 'n1' }, reset: { ok: true, mode: 'done' } },
    reset_rate: { check: { ok: true, mode: 'reset', name: '示範甲', emp_no: 'DZY901', nonce: 'n1' }, reset: { ok: false, error: 'rate_limited' } },
    not_trusted_wait: { check: { ok: false, error: 'not_trusted', reason: 'wait', days_left: 3 } },
    not_trusted_punch: { check: { ok: false, error: 'not_trusted', reason: 'need_line_punch' } },
    not_bound: { check: { ok: false, error: 'not_bound' } },
    ambiguous: { check: { ok: false, error: 'ambiguous' } },
    blocked: { check: { ok: false, error: 'blocked' } },
    need_review: { check: { ok: false, error: 'need_review' } },
    off: { check: { ok: false, error: 'off' } },
    wrong_op: { check: { ok: true, mode: 'wrong_op', expected_mode: 'claim' } },
    net: { check: { ok: false, error: 'network' } },
    reopen: { check: { ok: false, error: 'invalid_token' } },
  };
  window.__LINE_AUTH_TEST__ = {
    liffId: STATE === 'preparing' ? '' : 'demo-liff-id',
    url: 'http://127.0.0.1/demo/line-auth',
    liff: STATE === 'liff_error'
      ? { init: async () => { throw new Error('x'); }, isLoggedIn: () => false, getIDToken: () => '', login() {} }
      : { init: async () => {}, isLoggedIn: () => true, getIDToken: () => 'demo-token', login() {} },
    fetch: (url, opts) => {
      const body = JSON.parse(opts.body);
      window.__calls.push({ op: body.op, want: body.want, has_pw: !!body.new_password });
      if (STATE === 'loading') return new Promise(() => {});
      const r = (R[STATE] || R.reset)[body.op] || { ok: false, error: 'server_error' };
      return Promise.resolve({ json: async () => JSON.parse(JSON.stringify(r)) });
    },
  };
})();
"""


def open_line(page, base, state, search='', hero=None):
    page.goto('about:blank')
    page.add_init_script(LINE_JS % json.dumps(state))
    page.goto('%s/line.html?ui=%s%s' % (base, UI, search))
    page.wait_for_selector('#line-app .card', timeout=10000)
    page.wait_for_timeout(300)
    if hero:
        page.evaluate("(h) => document.getElementById('line-bg').setAttribute('data-hero', h)", hero)


def _line(state, search='', hero=None, act=None):
    def fn(page, base, ctx):
        open_line(page, base, state, search, hero)
        if act:
            act(page)
    return fn


def _line_reset_pw(page):
    page.fill('#line-pw', 'demo-pass-3')
    page.fill('#line-pw2', 'demo-pass-3')
    page.click('[data-role="line-card"] [data-role="submit"]')
    page.wait_for_timeout(400)


def _line_reset_short(page):
    page.fill('#line-pw', 'abc')
    page.fill('#line-pw2', 'abc')
    page.click('[data-role="line-card"] [data-role="submit"]')
    page.wait_for_timeout(300)


SCENES = [
    ('登入_空白', sc_login_empty), ('登入_輸入中', sc_login_filled), ('登入_游標在密碼欄', sc_login_focus),
    ('登入_密碼錯誤', sc_login_badpw), ('登入_帳號空白', sc_login_noinput), ('登入_被鎖訊息', sc_login_locked_msg),
    ('登入_連錯三次冷卻', sc_login_cooldown), ('登入_載入中', sc_login_loading), ('登入_等主管審核', sc_login_pending),
    ('登入_被退回', sc_login_rejected),
    ('第一次使用_1輸入全名', sc_claim_name), ('第一次使用_1查詢中', sc_claim_name_loading), ('第一次使用_1查無', sc_claim_notfound),
    ('第一次使用_1被限流', sc_claim_ratelimit), ('第一次使用_2填資料', sc_claim_form), ('第一次使用_2填好', sc_claim_form_filled),
    ('第一次使用_2密碼不一樣', sc_claim_form_pwerr), ('第一次使用_2資料不符', sc_claim_mismatch), ('第一次使用_3已送出等審核', sc_claim_sent),
    ('忘記密碼_空白', sc_forgot_empty), ('忘記密碼_填好', sc_forgot_filled), ('忘記密碼_編號格式錯', sc_forgot_formaterr),
    ('忘記密碼_資料不符', sc_forgot_mismatch), ('忘記密碼_鎖1小時', sc_forgot_timelock), ('忘記密碼_鎖24小時', sc_forgot_locked24),
    ('忘記密碼_送出中', sc_forgot_sending), ('忘記密碼_成功回登入', sc_forgot_done),
    ('申請帳號_空白', sc_apply_form), ('申請帳號_填好', sc_apply_filled), ('申請帳號_名冊已有', sc_apply_inroster), ('申請帳號_已送出', sc_apply_sent),
    ('查申請進度_空白', sc_status_empty), ('查申請進度_手機格式錯', sc_status_badphone), ('查申請進度_審核中', _status('0911000001')),
    ('查申請進度_已通過', _status('0911000002')), ('查申請進度_被退回', _status('0911000003')), ('查申請進度_查無', _status('0911000004')),
    ('查申請進度_被限流', _status('0911000005')),
    ('LINE_重設密碼', _line('reset', hero='mala')), ('LINE_密碼太短', _line('reset', hero='mzt', act=_line_reset_short)),
    ('LINE_被限流', _line('reset_rate', hero='yakiniku', act=_line_reset_pw)), ('LINE_已完成', _line('reset', hero='mala', act=_line_reset_pw)),
    ('LINE_確認身分中', _line('loading', hero='mzt')), ('LINE_功能準備中', _line('preparing', hero='yakiniku')),
    ('LINE_綁定要等', _line('not_trusted_wait', hero='mala')), ('LINE_要先打卡', _line('not_trusted_punch', hero='mzt')),
    ('LINE_找不到綁定', _line('not_bound', hero='yakiniku')), ('LINE_對到多位', _line('ambiguous', hero='mala')),
    ('LINE_不能用', _line('blocked', hero='mzt')), ('LINE_尚未開放', _line('off', hero='yakiniku')),
    ('LINE_還沒開通', _line('wrong_op', hero='mala')), ('LINE_連線失敗', _line('net', hero='mzt')),
    ('LINE_請重新開啟', _line('reopen', hero='yakiniku')), ('LINE_連結不正確', _line('reset', search='&m=xyz', hero='mala')),
    ('LINE_第一次使用導回', _line('reset', search='&m=claim', hero='mzt')), ('LINE_無法連到LINE', _line('liff_error', hero='yakiniku')),
]


# ---------------- 量測 ----------------
MEASURE_JS = r"""(newui) => {
  const out = { sw: document.documentElement.scrollWidth, iw: window.innerWidth, ih: window.innerHeight, sh: document.documentElement.scrollHeight };
  const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const prim = Array.from(document.querySelectorAll('.login-card .btn-primary')).filter(vis)[0] || null;
  if (prim) {
    const r = prim.getBoundingClientRect();
    out.btn = { text: prim.textContent.trim(), top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), h: Math.round(r.height), disabled: prim.disabled };
  }
  out.card = (() => { const c = document.querySelector('.login-card'); const r = c.getBoundingClientRect(); return { bottom: Math.round(r.bottom + window.scrollY) }; })();
  // 點擊區：可點的東西（按鈕、連結、輸入框）高度 >= 44
  out.small = [];
  document.querySelectorAll('.login-card a, .login-card button, .login-card input:not([type=hidden]), .login-card select').forEach((e) => {
    if (!vis(e)) return;
    const r = e.getBoundingClientRect();
    if (r.height < 43.5) out.small.push((e.id || e.getAttribute('data-role') || e.tagName) + ':' + Math.round(r.height));
  });
  // 下拉選單高度要跟同頁文字輸入框一樣（誤差 1px 內，2026-12-25）：WebKit 的原生下拉會無視 min-height，以前只有 23px
  out.selh = [];
  const txt = Array.from(document.querySelectorAll('.login-card input:not([type=hidden]):not([type=checkbox]):not([type=radio])')).filter(vis)[0];
  out.txth = txt ? txt.getBoundingClientRect().height : null;
  document.querySelectorAll('.login-card select').forEach((e) => { if (vis(e)) out.selh.push((e.id || e.getAttribute('data-role') || 'select') + ':' + e.getBoundingClientRect().height.toFixed(1)); });
  out.selbad = txt ? Array.from(document.querySelectorAll('.login-card select')).filter(vis).filter((e) => Math.abs(e.getBoundingClientRect().height - out.txth) > 1).map((e) => (e.id || 'select') + ':' + e.getBoundingClientRect().height.toFixed(1) + '≠' + out.txth.toFixed(1)) : [];
  // 輸入框字級（px，已乘倍率）
  out.inputfs = Array.from(document.querySelectorAll('.login-card input:not([type=hidden]), .login-card select')).filter(vis).map((e) => parseFloat(getComputedStyle(e).fontSize));
  if (!newui) return out;
  // 對比：每個可見文字元素 vs 有效背景（這個頁面登入卡片底是白色，沒有圖）
  const parse = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); const p = m[1].split(',').map(parseFloat); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
  const over = (t, b) => ({ r: t.r * t.a + b.r * (1 - t.a), g: t.g * t.a + b.g * (1 - t.a), b: t.b * t.a + b.b * (1 - t.a), a: 1 });
  const bgOf = (el) => { const st = []; for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); st.push(c); if (c.a >= 0.99) break; } let base = { r: 255, g: 255, b: 255, a: 1 }; for (let i = st.length - 1; i >= 0; i--) base = over(st[i], base); return base; };
  const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const lum = (c) => 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const rows = [];
  const check = (el, label, fg, bg, disabled) => {
    const s = getComputedStyle(el);
    const px = parseFloat(s.fontSize), bold = parseInt(s.fontWeight, 10) >= 700;
    const large = px >= 24 || (px >= 18.66 && bold);
    const fgc = over(fg, bg);
    const r = ratio(fgc, bg);
    rows.push({ label, ratio: Math.round(r * 100) / 100, need: large ? 3 : 4.5, ok: r >= (large ? 3 : 4.5), disabled: !!disabled, px: Math.round(px * 10) / 10, text: (el.textContent || el.placeholder || '').trim().slice(0, 24) });
  };
  document.querySelectorAll('.login-card *').forEach((e) => {
    if (!vis(e) || ['OPTION', 'SELECT', 'INPUT', 'STYLE', 'SCRIPT'].includes(e.tagName)) return;
    const own = Array.from(e.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim());
    if (!own) return;
    const s = getComputedStyle(e);
    const bg = bgOf(e);
    check(e, e.tagName.toLowerCase() + (e.className ? '.' + String(e.className).trim().split(/\s+/).join('.') : ''), parse(s.color), bg, e.disabled);
  });
  document.querySelectorAll('.login-card input:not([type=hidden]), .login-card select').forEach((e) => {
    if (!vis(e)) return;
    const bg = bgOf(e);
    if (e.tagName === 'INPUT' && !e.value && e.placeholder) check(e, 'placeholder#' + e.id, parse(getComputedStyle(e, '::placeholder').color), bg, e.disabled);
    else check(e, 'input#' + e.id, parse(getComputedStyle(e).color), bg, e.disabled);
  });
  out.contrast = rows;
  return out;
}"""
REACH_JS = r"""() => {
  const prim = Array.from(document.querySelectorAll('.login-card .btn-primary')).filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; })[0];
  if (!prim) return null;
  prim.scrollIntoView({ block: 'nearest' });
  const r = prim.getBoundingClientRect();
  const x = r.left + r.width / 2, y = r.top + r.height / 2;
  const hit = document.elementFromPoint(x, y);
  return { inView: r.top >= 0 && r.bottom <= window.innerHeight && r.left >= 0 && r.right <= window.innerWidth, hitOk: !!hit && prim.contains(hit), hit: hit ? hit.tagName + '.' + String(hit.className).slice(0, 40) : null };
}"""


def dark_fraction(png_path, w, h):
    """手機：下半部「整條都是深灰」的列有多少比例（亮度 < 80 且幾乎無色的像素佔該列一半以上才算）。
    文字、輸入框邊框、藍色按鈕不會讓一列過半變深灰；大片深灰底（舊版下半部）或沒拿掉的照片會。"""
    try:
        from PIL import Image
    except ImportError:
        return None
    im = Image.open(png_path).convert('RGB')
    W, H = im.size
    rows = 0
    dark_rows = 0
    for y in range(H // 2, H, 2):
        row = [im.getpixel((x, y)) for x in range(0, W, 3)]
        rows += 1
        dark = sum(1 for (r, g, b) in row if (0.299 * r + 0.587 * g + 0.114 * b) < 80 and max(r, g, b) - min(r, g, b) < 40)
        if dark > len(row) * 0.5:
            dark_rows += 1
    return dark_rows / float(rows or 1)


# ---------------- 橫向（手機橫拿）：品牌標誌有沒有被切 ----------------
LAND_VIEWS = [(844, 390), (667, 375), (568, 320), (800, 600), (860, 640)]
HEROES = ['mala', 'mzt', 'yakiniku']
# 橫向要拍的頁面：(名稱, 網址 hash, 用哪幾張照片)。登入頁三張都拍；忘記密碼、第一次使用只拍一張，避免組合爆量
LAND_PAGES = [('登入', '', HEROES), ('忘記密碼', '#/forgot', ['mala']), ('第一次使用', '#/claim', ['mala'])]
# 照片原尺寸與「標誌所在的比例框」(x0, y0, x1, y1)，量自照片本身（assets/brand-photos/*.jpg，標誌含文字與周圍圖樣）
HERO_IMG = {
    'mala': (900, 650, (0.05, 0.07, 0.34, 0.28)),
    'mzt': (1080, 1080, (0.09, 0.05, 0.18, 0.27)),
    'yakiniku': (1600, 1000, (0.41, 0.24, 0.59, 0.76)),
}
LOGO_JS = r"""([nw, nh, box]) => {
  const el = document.querySelector('.login-blur');
  const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
  const vw = window.innerWidth, vh = window.innerHeight;
  const out = { box: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)], size: cs.backgroundSize, pos: cs.backgroundPosition, attach: cs.backgroundAttachment };
  let scale;
  if (cs.backgroundSize === 'cover') scale = Math.max(r.width / nw, r.height / nh);
  else if (cs.backgroundSize === 'contain') scale = Math.min(r.width / nw, r.height / nh);
  else { out.unsupported = true; return out; }
  const iw = nw * scale, ih = nh * scale;
  const pp = cs.backgroundPosition.split(' ').map((t) => parseFloat(t) / 100);
  const ox = r.left + (r.width - iw) * pp[0], oy = r.top + (r.height - ih) * pp[1];
  const L = ox + box[0] * iw, T = oy + box[1] * ih, R = ox + box[2] * iw, B = oy + box[3] * ih;
  // 可見範圍＝.login-blur 的框 ∩ 視窗
  const vx0 = Math.max(r.left, 0), vy0 = Math.max(r.top, 0), vx1 = Math.min(r.right, vw), vy1 = Math.min(r.bottom, vh);
  const ix = Math.max(0, Math.min(R, vx1) - Math.max(L, vx0)), iy = Math.max(0, Math.min(B, vy1) - Math.max(T, vy0));
  out.logo = [Math.round(L), Math.round(T), Math.round(R), Math.round(B)];
  out.logoPx = [Math.round(R - L), Math.round(B - T)];
  out.visibleFrac = (R - L) * (B - T) > 0 ? (ix * iy) / ((R - L) * (B - T)) : 0;
  const inp = Array.from(document.querySelectorAll('.login-card input:not([type=hidden])')).filter((e) => e.getBoundingClientRect().width > 0)[0];
  if (inp) { const q = inp.getBoundingClientRect(); out.input = { top: Math.round(q.top), bottom: Math.round(q.bottom), inView: q.top >= 0 && q.bottom <= vh }; }
  out.sw = document.documentElement.scrollWidth; out.iw = vw; out.ih = vh;
  // 送出鈕與下方連結（第一次使用／用 LINE 重設密碼／回登入）的底邊，要都在視窗內（不用捲）
  const bottomOf = (e) => { const q = e.getBoundingClientRect(); return q.width > 0 && q.height > 0 ? Math.round(q.bottom * 10) / 10 : null; };
  const sub = document.querySelector('.login-card [data-role="submit"]');
  const links = Array.from(document.querySelectorAll('.login-card .login-links a, .login-card .login-links button')).map(bottomOf).filter((b) => b !== null);
  out.reach = { submit: sub ? bottomOf(sub) : null, links: links, maxLink: links.length ? Math.max.apply(null, links) : null };
  return out;
}"""


def landscape_pass(browser, base, out):
    lines, bad = [], 0
    for (w, h) in LAND_VIEWS:
        for (pname, hash_, heroes) in LAND_PAGES:
            for hero in heroes:
                tag = '%dx%d_%s' % (w, h, hero) if not hash_ else '%dx%d_%s_%s' % (w, h, pname, hero)
                context = browser.new_context(viewport={'width': w, 'height': h})
                page = context.new_page()
                mock = M(base)
                blocked = prepare(context, page, mock, Hold())
                try:
                    open_login(page, base, hash_=hash_, hero=hero)
                    page.wait_for_timeout(200)
                    nw, nh, box = HERO_IMG[hero]
                    m = page.evaluate(LOGO_JS, [nw, nh, list(box)])
                    page.screenshot(path=os.path.join(out, '橫向_%s.png' % tag))
                    probs = []
                    if m.get('unsupported'):
                        probs.append('background-size 不是 cover／contain（%s），算不出標誌位置' % m['size'])
                    else:
                        if m['visibleFrac'] < 0.999:
                            probs.append('標誌被切（可見 %.0f%%）' % (m['visibleFrac'] * 100))
                        if m['logoPx'][1] < 60:
                            probs.append('標誌太小（高 %dpx）' % m['logoPx'][1])
                    if m.get('input') and not m['input']['inView']:
                        probs.append('帳號欄一進來不在視窗內（top=%d bottom=%d）' % (m['input']['top'], m['input']['bottom']))
                    if m['sw'] > m['iw']:
                        probs.append('橫向捲動 %d>%d' % (m['sw'], m['iw']))
                    # 送出鈕與下方連結的 bottom ≤ 視窗高：登入頁、視窗高 ≤400（≤340 是 568×320 那一包、341–400 是 667×375／844×390，2026-12-25 加判）一律要過；
                    # 高於 400 的橫向（800×600、860×640）只記錄不判；其他頁欄位多、本來就要捲，只記錄
                    rc = m.get('reach') or {}
                    note = ''
                    if rc.get('submit') is None or rc.get('maxLink') is None:
                        if not hash_:
                            probs.append('找不到送出鈕或下方連結（submit=%s links=%s）' % (rc.get('submit'), rc.get('links')))
                    else:
                        over = max(rc['submit'], rc['maxLink']) > m['ih']
                        note = '｜送出鈕底 %s、連結底 %s（視窗高 %d）' % (rc['submit'], rc['links'], m['ih'])
                        if over and not hash_ and m['ih'] <= 400:
                            probs.append('送出鈕或下方連結超出視窗（送出鈕底 %s、連結底 %s，視窗高 %d）' % (rc['submit'], rc['links'], m['ih']))
                        elif over and hash_:
                            note += '（這頁欄位多、需捲動，只記錄）'
                        elif over:
                            note += '（視窗高 >400，只記錄）'
                    if blocked or mock.leaked:
                        probs.append('外網請求被擋或流出')
                    lines.append('%s｜橫向%s｜照片框 %s、%s %s｜標誌落在 %s（約 %s px）可見 %.0f%%｜帳號欄 %s%s｜%s' % (
                        'FAIL' if probs else 'OK', tag, m['box'], m['size'], m['pos'], m.get('logo'), m.get('logoPx'),
                        m.get('visibleFrac', 0) * 100, m.get('input'), note, '；'.join(probs) if probs else '標誌完整、帳號欄在視窗內、無橫向捲動、送出鈕與連結在視窗內'))
                    bad += 1 if probs else 0
                except Exception as e:
                    bad += 1
                    lines.append('FAIL｜橫向%s｜準備失敗：%s' % (tag, str(e).splitlines()[0][:120]))
                context.close()
    return lines, bad


def shoot(out, port, only=(), old_tree=None):
    global UI
    os.makedirs(out, exist_ok=True)
    if old_tree:
        common.ROOT = os.path.abspath(old_tree)
    httpd, base = start_server(port)
    lines, bad = [], 0
    newui = UI == 'new' and not old_tree
    with sync_playwright() as pw:
        browser = launch_browser(pw)
        land_only = bool(only) and all('橫向' in k for k in only)
        for vname, w, h in ([] if land_only else VIEWS):
            for fz in (1, 3):
                if fz == 3 and vname not in FZ3_VIEWS:
                    continue
                tag = vname + ('_特大' if fz == 3 else '')
                context = browser.new_context(viewport={'width': w, 'height': h})
                if fz == 3:
                    context.add_init_script("try { localStorage.setItem('dzy.fz', '3'); } catch (e) {}")
                page = context.new_page()
                mock = M(base)
                hold = Hold()
                blocked = prepare(context, page, mock, hold)
                for name, fn in SCENES:
                    if only and not any(k in name for k in only):
                        continue
                    ctx = {'hold': hold, 'mock': mock}
                    try:
                        fn(page, base, ctx)
                    except Exception as e:  # 畫面沒到要拍的樣子就明講
                        bad += 1
                        print('SCENE_ERR %s %s %s' % (name, tag, str(e)[:600]), flush=True)
                        lines.append('FAIL｜%s｜%s｜情境準備失敗：%s' % (name, tag, ' / '.join(x.strip() for x in str(e).splitlines()[:3])[:300]))
                        hold.release()
                        continue
                    page.wait_for_timeout(200)
                    m = page.evaluate(MEASURE_JS, newui)
                    path = os.path.join(out, '%s_%s.png' % (name, tag))
                    page.evaluate('() => window.scrollTo(0, 0)')
                    page.screenshot(path=path, full_page=(vname != '390x600'))
                    probs = []
                    if m['sw'] > m['iw']:
                        probs.append('橫向捲動 %d>%d' % (m['sw'], m['iw']))
                    reach = None if ctx.get('release') else page.evaluate(REACH_JS)
                    if reach:
                        if not reach['hitOk']:
                            probs.append('主要按鈕被蓋住（點到 %s）' % reach['hit'])
                    if newui:
                        if m['small']:
                            probs.append('點擊區 <44px：%s' % ','.join(m['small'][:4]))
                        if m.get('selbad'):
                            probs.append('下拉選單與輸入框不同高：%s' % ','.join(m['selbad'][:4]))
                        small_fs = [f for f in m['inputfs'] if f < 16 - 0.01]   # 電腦、手機輸入框都 ≥16px（2026-12-23 主管同意電腦 15→16）
                        if small_fs:
                            probs.append('輸入框字級 <16px：%s' % small_fs)
                        offs = [r for r in m.get('contrast', []) if not r['ok'] and not r['disabled']]
                        if offs:
                            probs.append('對比不足：%s' % '；'.join('%s %.2f<%.1f「%s」' % (r['label'], r['ratio'], r['need'], r['text']) for r in offs[:4]))
                        if w <= 860 and name.startswith(('登入', '第一次', '忘記', '申請', '查申請', 'LINE')) and vname != '390x600' and not ctx.get('release'):
                            df = dark_fraction(path, w, h)
                            if df is not None and df > 0.02:
                                probs.append('手機下半部深色比例 %.1f%%' % (df * 100))
                        # 登入主畫面（空白）在每種視窗都要一進來就看得到按鈕（含 390×600 矮視窗）；特大字體只要求按鈕可捲到
                        if name in ('登入_空白', '登入_輸入中', '登入_密碼錯誤', '登入_被鎖訊息') and fz == 1 and m.get('btn') and (m['btn']['bottom'] > m['ih']):
                            probs.append('登入鈕一進來就在視窗外（bottom=%d > %d）' % (m['btn']['bottom'], m['ih']))
                    dis = [r for r in m.get('contrast', []) if not r['ok'] and r['disabled']]
                    note = ''
                    if reach:
                        note = '｜按鈕：進來時%s、捲到後%s' % ('在視窗內' if (m.get('btn') and m['btn']['bottom'] <= m['ih'] and m['btn']['top'] >= 0) else '需捲動', '可點' if reach['hitOk'] else '被蓋住')
                    if dis:
                        note += '｜停用中元件對比 %s（停用不要求）' % ','.join('%.1f' % r['ratio'] for r in dis[:3])
                    if m.get('selh'):
                        note += '｜下拉高度 %s 輸入框 %s' % (','.join(m['selh']), ('%.1f' % m['txth']) if m.get('txth') else '無')
                    minr = min([r['ratio'] for r in m.get('contrast', []) if not r['disabled']] or [0])
                    lines.append('%s｜%s｜%s｜scrollWidth=%d innerWidth=%d%s%s｜%s' % (
                        'FAIL' if probs else 'OK', name, tag, m['sw'], m['iw'],
                        ('｜最低對比 %.2f' % minr) if newui and m.get('contrast') else '', note, '；'.join(probs) if probs else '無橫向捲動、按鈕可點'))
                    if probs:
                        bad += 1
                    if ctx.get('release'):
                        hold.release()
                        if ctx.get('settle'):
                            page.wait_for_selector(ctx['settle'], timeout=10000)
                if blocked or mock.leaked:
                    bad += 1
                    lines.append('FAIL 有外網請求被擋或流出（%s）：%s %s' % (tag, blocked[:3], mock.leaked[:3]))
                context.close()
        if not only or any('橫向' in k for k in only):
            ll, lb = landscape_pass(browser, base, out)
            lines += ll
            bad += lb
        browser.close()
    httpd.shutdown()
    open(os.path.join(out, '量測.txt'), 'w', encoding='utf-8').write('\n'.join(lines) + '\n')
    print('\n'.join(lines[-12:]))
    print('共 %d 行，結果：%s' % (len(lines), '全部通過' if not bad else 'FAIL %d 項' % bad))
    sys.exit(1 if bad else 0)


def serve(port, headless):
    httpd, base = start_server(port)
    mock = M(base)
    with sync_playwright() as pw:
        browser = launch_browser(pw, headless=headless)
        context = browser.new_context(viewport={'width': 1384, 'height': 900})
        page = context.new_page()
        blocked = prepare(context, page, mock, Hold())
        page.goto('%s/index.html?ui=%s' % (base, UI))
        print('預覽網址（只有這個瀏覽器視窗連得上假資料）：%s/index.html?ui=%s' % (base, UI))
        print('登入成功：admin／e2e-admin；其他帳號一律「帳號或密碼錯誤」；PEND001＋right-pass＝等主管審核；REJ001＋right-pass＝被退回；LOCK001＝被鎖；OFF001＝已停用')
        print('第一次使用：全名 示範甲＝查到 DZY901；示範乙＝被限流；示範同名；示範已開通；其他＝查無（出現申請帳號入口）；手機 0900000000＝資料不符、0911111111＝限流')
        print('忘記密碼：編號 DZY901＋任意生日手機＝成功；生日 1999-09-09＝資料不符；DZY777＝鎖 1 小時；DZY888＝鎖 24 小時')
        print('申請：名字 示範在名冊＝名冊已有、示範限流＝申請太多；查進度手機 0911000001 審核中／02 通過／03 退回／04 查無／05 限流')
        print('line.html：%s/line.html?ui=%s（要有 LIFF 才有內容，這裡不接；截圖腳本用假 LIFF）' % (base, UI))
        print('縮到 860px 以下看手機版；關掉視窗就結束。')
        sys.stdout.flush()
        if headless:
            page.wait_for_timeout(1500)
        else:
            page.wait_for_event('close', timeout=0)
        if blocked:
            print('擋掉的外網請求：%d 個' % len(blocked))
    httpd.shutdown()


def main():
    global UI
    args = sys.argv[1:]
    if '--ui' in args:
        UI = args[args.index('--ui') + 1]
        if UI not in ('new', 'old'):
            raise SystemExit('--ui 只能是 new 或 old')
    nums = [a for a in args if a.isdigit()]
    only = args[args.index('--only') + 1].split(',') if '--only' in args else []
    old = args[args.index('--old') + 1] if '--old' in args else None
    skip = set()
    for flag in ('--only', '--old', '--ui'):
        if flag in args:
            skip.add(args[args.index(flag) + 1])
    if '--serve' in args:
        serve(free_port(int(nums[0]) if nums else 9331), '--headless' in args)
        return
    out = next((a for a in args if not a.startswith('--') and not a.isdigit() and a not in skip), None)
    if not out:
        raise SystemExit(__doc__)
    shoot(out, free_port(int(nums[0]) if nums else 9331), only, old)


if __name__ == '__main__':
    main()
