#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e ㉙：字體大小設定（2026-12-04 Eason「字體大小設定」，管理系統端）。全程 mock 後端（假帳號假資料），外部網址一律擋掉或用假頁面，零真實資料。

① 電腦：左下「字體」鈕 → 小視窗；點「大」／「特大」立刻生效（<html data-fz>、--fz、body 字級 15 → 17.25 → 19.5）、存帳號（myPrefsSave {font_size}）、
   記本機 dzy.fz；點別處／Esc 收起小視窗。
② 重新整理：開頁（連登入頁）先套本機上次的大小，不閃。
③ 換一個瀏覽器（沒有本機快取）登入同帳號：自動是同一個大小（跟著帳號）。
④ 我的資料 → 設定最上面那張「字體大小」卡：點了立刻生效，跟左下小視窗同步。
⑤ 手機 390：「我」分頁帳號區最上面一列；點「大」立刻換。三段 × 390／375 寬（首頁、功能、待處理、我、設定、表單簽核、同仁名單）整頁左右捲 0。
⑥ 共用電腦換人：甲設特大、登出，乙登入看到乙自己的（標準）；甲再登入回到特大。
⑦ 試跑模式（?dryrun=1）：畫面照換、不存後端、不寫本機快取，有提示。
⑧ 存檔失敗：畫面照換、有提示、標 dirty；下次進來（後端回舊值）以本機為準並補存。
⑨ 嵌入頁：網址帶 &fz=；已開著的營運系統 iframe（含切走保留中的）收到 {type:'dzy-fz', fz}，targetOrigin 是營運系統網域。
⑩ 列印固定標準：emulate print 時 --fz 是 1。
⑪ 抽 20 個字量大小：大＝原本 ×1.15、特大＝×1.3（誤差 0.5px 內；框內表格 .table 最多 ×1.15 另算）。
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import MockBackend, USERS, check, finish, start_server

from playwright.sync_api import sync_playwright

PORT = 9318
SHOTS = os.environ.get('SHOTS', '')
STORE = 'https://dzy-bulletin.github.io'
FRAME_HTML = """<!doctype html><meta charset=utf-8><body>store<script>
window.__got = [];
addEventListener('message', (e) => __got.push({ o: e.origin, d: e.data }));
parent.postMessage({ type: 'dzy-store-ready', v: 1 }, '*');
</script>"""


def login(page, base, username, query=''):
    """mini 上登入頁偶爾出不來（主線 e2e 一樣）：最多重開三次"""
    for i in range(3):
        try:
            page.goto(base + '/index.html' + query)
            page.wait_for_selector('#login-username', timeout=10000)
            break
        except Exception:
            if i == 2:
                raise
    page.fill('#login-username', username)
    page.fill('#login-password', USERS[username]['password'])
    page.click('[data-role="submit"]')
    page.wait_for_selector('[data-role="view-content"]', state='attached', timeout=15000)


def new_page(browser, mock, base, width=1280, height=800):
    ctx = browser.new_context(viewport={'width': width, 'height': height})
    page = ctx.new_page()
    page.route(lambda u: not (u.startswith(base) or u.startswith('data:')), lambda r: r.abort())
    mock.install(page)
    page.route(STORE + '/dzy-store/**', lambda r: r.fulfill(status=200, content_type='text/html', body=FRAME_HTML))
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    return ctx, page, errors


def fz(page):
    return page.evaluate("document.documentElement.getAttribute('data-fz')")


def body_px(page):
    return page.evaluate("parseFloat(getComputedStyle(document.body).fontSize)")


def ls(page, key):
    return page.evaluate("(k) => localStorage.getItem(k)", key)


def saves(mock):
    return [s.get('font_size') for s in getattr(mock, 'pref_saves', []) if 'font_size' in s]


def shot(page, name):
    if SHOTS:
        os.makedirs(SHOTS, exist_ok=True)
        page.screenshot(path=os.path.join(SHOTS, name), full_page=True)


def hscroll(page):
    return page.evaluate("[document.documentElement.scrollWidth, window.innerWidth]")


def main():
    httpd, base = start_server(PORT)
    mock = MockBackend(base)
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()

            # ① 電腦：左下「字體」鈕＋小視窗
            ctx, page, errs = new_page(browser, mock, base)
            login(page, base, 'admin')
            page.wait_for_selector('[data-nav=__font__]', timeout=10000)
            B = body_px(page)   # 電腦版新外觀 body 是 16px（var(--fs-md)）；以下都用「原本 × 倍率」比，不寫死 15
            check(fz(page) == '1' and B == 16.0, '①a 預設標準：data-fz=1、body %spx（原本的 16px）' % B)
            check(page.locator('[data-role=nav-desktop] .su-act button').all_inner_texts() == ['字體', '改密碼', '登出'], '①b 左下帳號區：字體／改密碼／登出')
            check(page.locator('[data-role=fz-pop]').count() == 0, '①c 小視窗一開始沒開')
            page.click('[data-nav=__font__]')
            page.wait_for_selector('[data-role=fz-pop]')
            check(page.locator('[data-role=fz-pop] button').all_inner_texts() == ['標準', '大', '特大'], '①d 點「字體」開小視窗：標準／大／特大')
            check(page.locator('[data-role=fz-pop] button[aria-pressed=true]').inner_text() == '標準', '①e 目前是標準')
            shot(page, 'fz-desk-pop-1.png')
            page.click('[data-role=fz-pop] [data-fz-set="2"]')
            page.wait_for_timeout(300)
            check(fz(page) == '2' and abs(body_px(page) - B * 1.15) < 0.01, '①f 點「大」立刻生效：data-fz=2、body ×1.15＝%spx（%s）' % (B * 1.15, body_px(page)))
            check(page.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--fz').trim()") == '1.15', '①g --fz＝1.15')
            check(page.locator('[data-role=fz-pop] button[aria-pressed=true]').inner_text() == '大', '①h 小視窗「大」變成按下狀態')
            check(saves(mock) == [2], '①i 存到帳號：myPrefsSave {font_size:2}（%s）' % saves(mock))
            check(all(set(s.keys()) == {'font_size'} for s in mock.pref_saves), '①j 只送 font_size，不夾帶提醒開關')
            check(ls(page, 'dzy.fz') == '2' and ls(page, 'dzy.u.u-admin.fz') == '2', '①k 本機快取：dzy.fz＝2、dzy.u.<id>.fz＝2')
            shot(page, 'fz-desk-pop-2.png')
            page.click('[data-role=fz-pop] [data-fz-set="3"]')
            page.wait_for_timeout(300)
            check(fz(page) == '3' and abs(body_px(page) - B * 1.3) < 0.01, '①l 點「特大」：body ×1.3＝%spx（%s）' % (B * 1.3, body_px(page)))
            check(saves(mock) == [2, 3], '①m 兩次都存（依序）：%s' % saves(mock))
            shot(page, 'fz-desk-pop-3.png')
            page.click('.topbar .page-title')
            page.wait_for_timeout(200)
            check(page.locator('[data-role=fz-pop]').count() == 0, '①n 點別處收起小視窗')
            page.click('[data-nav=__font__]')
            page.wait_for_selector('[data-role=fz-pop]')
            page.keyboard.press('Escape')
            check(page.locator('[data-role=fz-pop]').count() == 0, '①o 按 Esc 收起小視窗')
            # 特大時左下三顆鈕與側邊欄仍放得下（不超出側邊欄）
            sb = page.evaluate("""() => { const s = document.querySelector('[data-role=nav-desktop]').getBoundingClientRect();
              return [...document.querySelectorAll('[data-role=nav-desktop] .su-act button, [data-role=nav-desktop] .nav-item')].filter((b) => b.getBoundingClientRect().right > s.right + 0.5).length; }""")
            check(sb == 0, '①p 特大時側邊欄的選單與三顆鈕都沒超出側邊欄（超出 %s 個）' % sb)
            check(errs == [], '①q 沒有 JS 錯誤：%s' % errs)

            # ② 重新整理：開頁先套快取
            page.goto(base + '/index.html', wait_until='commit')
            page.wait_for_function("document.documentElement.getAttribute('data-fz') !== null", timeout=5000)
            check(fz(page) == '3', '②a 重新整理：一開頁 data-fz 就是上次的 3（%s）' % fz(page))
            page.wait_for_selector('[data-role=view-content]', state='attached', timeout=15000)
            check(fz(page) == '3', '②b 登入還原後仍是特大')
            ctx.close()

            # ③ 換一個瀏覽器：沒有本機快取，同帳號登入自動是特大
            ctx2, page2, errs2 = new_page(browser, mock, base)
            login(page2, base, 'admin')
            page2.wait_for_function("document.documentElement.getAttribute('data-fz') === '3'", timeout=8000)
            check(fz(page2) == '3', '③a 換新瀏覽器登入同帳號：自動是特大（跟著帳號）')
            check(ls(page2, 'dzy.fz') == '3' and ls(page2, 'dzy.u.u-admin.fz') == '3', '③b 本機快取跟著後端補上')

            # ④ 我的資料 → 設定：最上面的字體卡
            page2.goto(page2.url.split('#')[0] + '#/me/settings')
            page2.wait_for_selector('[data-role=fz-card]', timeout=10000)
            first = page2.evaluate("document.querySelector('[data-role=view-content] .card, [data-role=fz-card]').getAttribute('data-role')")
            check(first == 'fz-card', '④a 設定頁最上面第一張卡是「字體大小」')
            check(page2.locator('[data-role=fz-card] button').all_inner_texts() == ['標準', '大', '特大'], '④b 卡片有標準／大／特大')
            check(page2.locator('[data-role=fz-card] button[aria-pressed=true]').inner_text() == '特大', '④c 目前是特大（跟帳號）')
            page2.click('[data-role=fz-card] [data-fz-set="1"]')
            page2.wait_for_timeout(300)
            check(fz(page2) == '1' and body_px(page2) == B, '④d 點「標準」立刻生效、不用存檔也不用重新整理（body %spx）' % body_px(page2))
            check(page2.locator('[data-role=fz-status]').inner_text().startswith('已套用'), '④e 卡片上說明已套用並存到帳號（%s）' % page2.locator('[data-role=fz-status]').inner_text())
            page2.wait_for_selector('[data-role=alert-pref]', timeout=10000)
            check(page2.locator('[data-role=alert-pref]').count() > 0, '④f 提醒開關照舊在下面')
            page2.click('[data-nav=__font__]')
            page2.wait_for_selector('[data-role=fz-pop]')
            check(page2.locator('[data-role=fz-pop] button[aria-pressed=true]').inner_text() == '標準', '④g 左下小視窗同步顯示標準')
            page2.click('[data-role=fz-card] [data-fz-set="2"]')
            page2.wait_for_timeout(200)
            check(page2.locator('[data-role=fz-pop] button[aria-pressed=true]').inner_text() == '大', '④h 設定頁改「大」→ 左下小視窗同步變「大」')
            shot(page2, 'fz-settings-2.png')
            # 提醒開關與字體互不覆蓋：關掉一個提醒，字體不變
            box = page2.locator('[data-role=alert-pref] input').first
            box.evaluate("(b) => b.click()")
            page2.wait_for_timeout(500)
            check(fz(page2) == '2', '④i 切提醒開關不影響字體')
            last = mock.pref_saves[-1]
            check('alerts_off' in last and 'font_size' not in last, '④j 提醒開關存檔只送 alerts_off（%s）' % last)
            data = mock.prefs.get('e2e-token-admin')
            check(data and data['font_size'] == 2 and len(data['alerts_off']) == 1, '④k 後端兩個都在：%s' % data)
            ctx2.close()

            # ⑤ 手機：「我」分頁一列；三段 × 390／375 不橫捲
            mock.prefs = {}
            for w in (390, 375):
                ctx3, page3, errs3 = new_page(browser, mock, base, width=w, height=812)
                login(page3, base, 'admin')
                page3.wait_for_selector('[data-role=m-tabs]', timeout=10000)
                page3.click('[data-m-tab=account]')
                page3.wait_for_selector('[data-role=m-fs]', timeout=10000)
                if w == 390:
                    check(page3.evaluate("document.querySelector('[data-role=m-fs]').parentElement.firstElementChild === document.querySelector('[data-role=m-fs]')"), '⑤a 手機「我」：字體大小在帳號區最上面一列')
                    check(page3.locator('[data-role=m-fs] button').all_inner_texts() == ['標準', '大', '特大'], '⑤b 三顆：標準／大／特大')
                for code, px in ((1, 15.0), (2, 17.25), (3, 19.5)):
                    page3.click('[data-role=m-fs] [data-fz-set="%d"]' % code)
                    page3.wait_for_timeout(250)
                    check(fz(page3) == str(code) and abs(body_px(page3) - px) < 0.01, '⑤c %d 寬點第 %d 段立刻生效（body %spx）' % (w, code, body_px(page3)))
                    check(page3.locator('[data-role=m-fs] button[aria-pressed=true]').count() == 1, '⑤d %d 寬：按下狀態只有一顆' % w)
                    for label, hsh in (('首頁', '#/home'), ('功能', '#/apps'), ('待處理', '#/todo'), ('我', '#/account'), ('設定', '#/me/settings'), ('表單簽核', '#/approvals/sign'), ('同仁名單', '#/staff/list'), ('我的資料', '#/me/profile')):
                        page3.evaluate("(h) => { location.hash = h; }", hsh)
                        page3.wait_for_timeout(700)
                        sw, iw = hscroll(page3)
                        check(sw <= iw, '⑤e %d 寬 第 %d 段「%s」整頁左右捲 0（scrollWidth %d ≤ %d）' % (w, code, label, sw, iw))
                        if w == 390 and label == '我':
                            shot(page3, 'fz-mobile-account-%d.png' % code)
                    page3.evaluate("(h) => { location.hash = h; }", '#/account')
                    page3.wait_for_selector('[data-role=m-fs]')
                check(errs3 == [], '⑤f %d 寬沒有 JS 錯誤：%s' % (w, errs3))
                ctx3.close()

            # ⑥ 換人各看各的
            mock.prefs = {}
            ctx4, page4, errs4 = new_page(browser, mock, base)
            login(page4, base, 'admin')
            page4.click('[data-nav=__font__]')
            page4.click('[data-role=fz-pop] [data-fz-set="3"]')
            page4.wait_for_timeout(300)
            check(fz(page4) == '3', '⑥a 甲（管理者）設特大')
            page4.click('[data-nav=__logout__]')
            page4.wait_for_selector('#login-username', timeout=15000)
            check(fz(page4) == '3', '⑥b 登出後的登入頁用這台上次的大小（特大）')
            page4.fill('#login-username', 'mgr')
            page4.fill('#login-password', USERS['mgr']['password'])
            page4.click('[data-role="submit"]')
            page4.wait_for_selector('[data-role="view-content"]', state='attached', timeout=15000)
            page4.wait_for_timeout(800)
            check(fz(page4) == '1', '⑥c 乙（部門主管）登入：看到乙自己的標準，不是甲的特大（%s）' % fz(page4))
            check(ls(page4, 'dzy.fz') == '1', '⑥d 這台「上次用的」換成乙的值')
            page4.click('[data-nav=__logout__]')
            page4.wait_for_selector('#login-username', timeout=15000)
            page4.fill('#login-username', 'admin')
            page4.fill('#login-password', USERS['admin']['password'])
            page4.click('[data-role="submit"]')
            page4.wait_for_selector('[data-role="view-content"]', state='attached', timeout=15000)
            page4.wait_for_timeout(800)
            check(fz(page4) == '3', '⑥e 甲再登入：回到自己的特大')
            ctx4.close()

            # ⑦ 試跑模式
            mock.prefs = {}
            n0 = len(getattr(mock, 'pref_saves', []))
            ctx5, page5, errs5 = new_page(browser, mock, base)
            login(page5, base, 'admin', '?dryrun=1')
            page5.wait_for_selector('[data-nav=__font__]')
            page5.click('[data-nav=__font__]')
            page5.click('[data-role=fz-pop] [data-fz-set="2"]')
            page5.wait_for_timeout(500)
            check(fz(page5) == '2' and abs(body_px(page5) - B * 1.15) < 0.01, '⑦a 試跑模式：畫面照換（body %spx）' % body_px(page5))
            check(len(getattr(mock, 'pref_saves', [])) == n0, '⑦b 試跑模式：沒有送出 myPrefsSave')
            check(ls(page5, 'dzy.fz') in (None, '1') and ls(page5, 'dzy.u.u-admin.fz') in (None, '1'), '⑦c 試跑模式：沒寫本機快取（dzy.fz=%s）' % ls(page5, 'dzy.fz'))
            check('試跑' in page5.locator('.toast-stack').inner_text(), '⑦d 有提示「試跑模式…不會存」')
            ctx5.close()

            # ⑧ 存檔失敗 → dirty → 下次進來補存
            mock.prefs = {}
            mock.prefs_fail = True
            ctx6, page6, errs6 = new_page(browser, mock, base)
            login(page6, base, 'admin')
            page6.click('[data-nav=__font__]')
            page6.click('[data-role=fz-pop] [data-fz-set="3"]')
            page6.wait_for_timeout(600)
            check(fz(page6) == '3', '⑧a 存檔失敗：畫面照換')
            check('還沒存到帳號' in page6.locator('.toast-stack').inner_text(), '⑧b 有提示沒存到帳號')
            check(ls(page6, 'dzy.u.u-admin.fz_dirty') == '1' and ls(page6, 'dzy.u.u-admin.fz') == '3', '⑧c 標 dirty、本機仍記特大')
            mock.prefs_fail = False
            n1 = len(mock.pref_saves)
            page6.goto(base + '/index.html')
            page6.wait_for_selector('[data-role=view-content]', state='attached', timeout=15000)
            page6.wait_for_timeout(1500)
            check(fz(page6) == '3', '⑧d 重開：後端沒值也不被蓋成標準（以本機為準）')
            check(saves(mock)[n1 - len(saves(mock)):][-1:] == [3] or mock.pref_saves[-1].get('font_size') == 3, '⑧e 重開後補存一次 font_size=3（%s）' % mock.pref_saves[n1:])
            check(ls(page6, 'dzy.u.u-admin.fz_dirty') is None, '⑧f 補存成功後 dirty 解除')
            ctx6.close()

            # ⑨ 嵌入頁：網址帶 fz=、切換時 postMessage（含保留中）
            mock.prefs = {}
            ctx7, page7, errs7 = new_page(browser, mock, base)
            login(page7, base, 'admin')
            page7.click('[data-nav=__font__]')
            page7.click('[data-role=fz-pop] [data-fz-set="2"]')
            page7.wait_for_timeout(300)
            page7.click('.topbar .page-title')
            page7.evaluate("() => { location.hash = '#/storeops'; }")
            page7.wait_for_selector('[data-role=store-frame]', timeout=15000)
            src = page7.get_attribute('[data-role=store-frame]', 'src')
            check('&fz=2' in src and src.startswith(STORE + '/dzy-store/?embed=dzy'), '⑨a 開營運系統：iframe 網址帶 fz=2（%s）' % src)
            fr = None
            for _ in range(30):
                fr = next((f for f in page7.frames if f.url.startswith(STORE + '/dzy-store/')), None)
                if fr:
                    try:
                        fr.evaluate('window.__got')
                        break
                    except Exception:
                        pass
                page7.wait_for_timeout(200)
            check(fr is not None, '⑨b 假的營運系統頁載入')
            page7.click('[data-nav=__font__]')
            page7.click('[data-role=fz-pop] [data-fz-set="3"]')
            page7.wait_for_timeout(400)
            got = fr.evaluate('window.__got')
            fzmsg = [g for g in got if isinstance(g['d'], dict) and g['d'].get('type') == 'dzy-fz']
            check(fzmsg and fzmsg[-1]['d'] == {'type': 'dzy-fz', 'fz': 3}, '⑨c 開著的營運系統頁收到 {type:dzy-fz, fz:3}（%s）' % fzmsg)
            check(fzmsg and fzmsg[-1]['o'] == base, '⑨d 訊息來源 origin 是管理系統（%s）' % (fzmsg and fzmsg[-1]['o']))
            # 切走（保留 30 分鐘）→ 換大小 → 切回：保留中的 iframe 也收到
            page7.evaluate("() => { location.hash = '#/home'; }")
            page7.wait_for_timeout(500)
            hidden = page7.evaluate("document.querySelector('[data-role=store-frame]') && document.querySelector('[data-role=store-frame]').closest('[hidden]') !== null")
            check(hidden, '⑨e 切走後營運系統 iframe 還在、只是藏起來（保留中）')
            page7.click('[data-nav=__font__]')
            page7.click('[data-role=fz-pop] [data-fz-set="1"]')
            page7.wait_for_timeout(400)
            got2 = fr.evaluate('window.__got')
            fz2 = [g['d'] for g in got2 if isinstance(g['d'], dict) and g['d'].get('type') == 'dzy-fz']
            check(fz2 and fz2[-1] == {'type': 'dzy-fz', 'fz': 1}, '⑨f 保留中的營運系統頁也收到 fz:1（%s）' % fz2)
            check(page7.get_attribute('[data-role=store-frame]', 'src') == src, '⑨g 沒有重載 iframe（網址沒變）')
            ctx7.close()

            # ⑩⑪ 列印固定標準、抽 20 個字量大小
            mock.prefs = {}
            ctx8, page8, errs8 = new_page(browser, mock, base)
            login(page8, base, 'admin')
            page8.wait_for_selector('[data-nav=__font__]')
            page8.evaluate("() => { location.hash = '#/home'; }")
            page8.wait_for_selector('[data-nav=approvals] .badge', timeout=10000)   # 首頁資料（待辦數字）到齊再抽樣，畫面不會再重畫
            page8.wait_for_timeout(2500)
            sample_js = """() => {
              const els = [...document.querySelectorAll('body *')].filter((e) => {
                if (e.closest('[data-fz-ui]') || e.closest('.table') || !e.closest('.sidebar, .topbar')) return false;   // 只抽側邊欄與頁頭（首頁卡片會隨資料陸續到齊重畫，標記會掉）
                if (!e.children.length || [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) {
                  const r = e.getBoundingClientRect();
                  return r.width > 0 && r.height > 0 && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
                }
                return false;
              });
              const step = Math.max(1, Math.floor(els.length / 20));
              const picked = els.filter((_, i) => i % step === 0).slice(0, 20);
              picked.forEach((e, i) => e.setAttribute('data-fzs', String(i)));
              return picked.map((e) => parseFloat(getComputedStyle(e).fontSize));
            }"""
            base_sizes = page8.evaluate(sample_js)
            check(len(base_sizes) >= 15, '⑪a 抽到 %d 個有字的元素' % len(base_sizes))
            for code, scale in ((2, 1.15), (3, 1.3)):
                page8.click('[data-nav=__font__]')
                page8.click('[data-role=fz-pop] [data-fz-set="%d"]' % code)
                page8.wait_for_timeout(300)
                page8.click('.topbar .page-title')
                now = page8.evaluate("() => [...document.querySelectorAll('[data-fzs]')].sort((a, b) => a.dataset.fzs - b.dataset.fzs).map((e) => parseFloat(getComputedStyle(e).fontSize))")
                bad = [(i, round(b * scale, 2), n) for i, (b, n) in enumerate(zip(base_sizes, now)) if abs(b * scale - n) > 0.5]
                check(len(now) == len(base_sizes) and not bad, '⑪b 第 %d 段：%d 個字的大小＝原本 ×%s（誤差 0.5px 內；不符：%s）' % (code, len(now), scale, bad))
            page8.emulate_media(media='print')
            pv = page8.evaluate("[getComputedStyle(document.documentElement).getPropertyValue('--fz').trim(), parseFloat(getComputedStyle(document.body).fontSize), getComputedStyle(document.documentElement).getPropertyValue('--fz-tbl').trim()]")
            check(fz(page8) == '3' and pv == ['1', B, '1'], '⑩ 特大時列印：--fz 與 --fz-tbl 都是 1、body 回到原本的 %spx（%s）' % (B, pv))
            ctx8.close()

            # ⑫ 表格裡的表頭與狀態標籤＝表格倍率（最多「大」）；表格外的 .tag 照全頁倍率
            mock.prefs = {}
            ctx9, page9, errs9 = new_page(browser, mock, base)
            login(page9, base, 'admin')
            page9.wait_for_selector('[data-nav=__font__]')
            sizes_js = """() => {
              const host = document.querySelector('[data-role=view-content]');
              let box = document.getElementById('fz-t12');
              if (!box) {
                box = document.createElement('div'); box.id = 'fz-t12';
                box.innerHTML = '<div class="table-wrap"><table class="table"><thead><tr><th>店別</th></tr></thead><tbody><tr><td><span class="tag tag-ok">正常</span> 內文</td></tr></tbody></table></div><span class="tag tag-warn" id="fz-out">表格外</span>';
                host.prepend(box);
              }
              const px = (e) => parseFloat(getComputedStyle(e).fontSize);
              return { th: px(box.querySelector('th')), td: px(box.querySelector('td')), tag: px(box.querySelector('td .tag')), out: px(box.querySelector('#fz-out')) };
            }"""
            for hsh, label in (('#/users/list', '人員管理'), ('#/staff/list', '同仁名單'), ('#/cashbook/rows', '收支登記')):
                page9.evaluate("(h) => { location.hash = h; }", hsh)
                page9.wait_for_timeout(1200)
                for code, tbl, full in ((1, 1.0, 1.0), (2, 1.15, 1.15), (3, 1.15, 1.3)):
                    page9.evaluate("(c) => document.documentElement.setAttribute('data-fz', String(c))", code)
                    r = page9.evaluate(sizes_js)
                    check(abs(r['th'] - 12 * tbl) < 0.01 and abs(r['tag'] - 12 * tbl) < 0.01 and abs(r['td'] - 13 * tbl) < 0.01,
                          '⑫ %s 第 %d 段：表頭 %.2f＝12×%s、表內標籤 %.2f＝12×%s、表身 %.2f＝13×%s' % (label, code, r['th'], tbl, r['tag'], tbl, r['td'], tbl))
                    check(abs(r['out'] - 12 * full) < 0.01, '⑫ %s 第 %d 段：表格外的標籤 %.2f＝12×%s（照全頁倍率）' % (label, code, r['out'], full))
                page9.evaluate("() => document.getElementById('fz-t12') && document.getElementById('fz-t12').remove()")
            ctx9.close()

            check(mock.leaked == [], '沒有請求流到真後端：%s' % mock.leaked)
            browser.close()
    finally:
        httpd.shutdown()
    finish()


if __name__ == '__main__':
    main()
