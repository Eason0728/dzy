#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e ㉞：手機版改版 A 版收工後留下的四個少見情況（2026-12-25）。規則：docs/mobile-v2/spec.md「對話框」「圖示頁與返回」。

全程 mock（假後端、假營運系統同 e2e ㉜／㉝），不碰任何真後端。
  ① 營運系統代轉出錯時首頁「營運工具」那一格：代轉層 500、營運系統回 403／404＝寫「暫時讀不到」；平台自己的 403、舊版不認得動作（502 UPSTREAM_HTTP_400）、
     空清單、代轉未啟用（501）＝不寫（手機 390 與電腦 1280 同一套）。
  ② 點灰底關對話框：手機寬度下第二下（同一位置、400ms 內）不穿到底下的按鈕或底部四格；過一下重開再按照常；電腦寬度照舊。
  ③ 歷史滿 50 筆、圖示頁與底下的殼頁面都被擠掉之後，按返回要在 1.5 秒內有反應（原本約 3.6 秒）。
  ④ 直接用網址進某一項、沒點任何東西就返回：該項 → 圖示頁 → 功能。自動化的返回不會略過「沒有使用者手勢時加的歷史紀錄」（Chrome 只在真的按返回鍵時略過），
     所以這一段只驗殼補的歷史順序沒錯；Chrome 真的會不會直接離開網站在這裡驗不到，見回報。
環境變數 T34_ONLY=1,2,3,4 只跑指定的幾段。
"""
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import MockBackend, check, finish, login, start_server
from e2e_t32_mobile_icons import FAKE_STORE, STORE   # 順便登記 ic-lead 帳號
from e2e_t33_mobile_dialog import M as BaseMock, OPEN

from playwright.sync_api import sync_playwright

PORT = 8870
ONLY = set((os.environ.get('T34_ONLY') or '1,2,3,4').split(','))
BACK_MAX_MS = 1500   # 第 3 段：返回要在這麼久之內有反應


M = BaseMock   # 假後端的 ckAlerts 回應用 mock.ck_status／mock.ck_alerts 指定（common.py）


def main():
    httpd, base = start_server(PORT)
    mock = M(base)
    with sync_playwright() as pw:
        br = pw.chromium.launch()

        def page_for(user, width=390, fz=1):
            ctx = br.new_context(viewport={'width': width, 'height': 844 if width < 861 else 800}, has_touch=width < 861)
            pg = ctx.new_page()
            pg.set_default_timeout(8000)
            pg.errs = []
            pg.on('pageerror', lambda e: pg.errs.append(str(e)))
            pg.route(lambda u: not u.startswith(base) and not u.startswith(('data:', 'blob:', 'about:')), lambda r: (mock.leaked.append(r.request.url), r.abort()))
            mock.install(pg)
            pg.route(STORE + '/**', lambda r: r.fulfill(status=200, content_type='text/html; charset=utf-8', body=FAKE_STORE.replace('__MODE__', 'ok')))
            pg.route('http://localhost:8795/**', lambda r: r.fulfill(status=200, content_type='text/html; charset=utf-8', body='<!doctype html>假頁'))
            pg.route('http://localhost:8794/**', lambda r: r.fulfill(status=200, content_type='application/json', headers={'Access-Control-Allow-Origin': '*'}, body='{"review":0,"failed":0}'))
            pg.route('http://127.0.0.1:8787/**', lambda r: r.fulfill(status=200, content_type='text/html; charset=utf-8', body='<!doctype html>假頁'))
            login(pg, base, user)
            if width <= 860:
                pg.wait_for_selector('[data-role="m-tabs"]', state='attached')
                if pg.evaluate("() => document.documentElement.getAttribute('data-fz')") != str(fz):
                    pg.click('[data-m-tab="account"]')
                    pg.click('[data-role="m-fs"] [data-fz-set="%d"]' % fz)
                    pg.click('[data-m-tab="home"]')
            return pg

        hash_ = lambda pg: pg.evaluate('() => location.hash')
        dialogs = lambda pg: pg.locator('.dialog-overlay').count()
        frame = lambda pg: next((f for f in pg.frames if f.url.startswith(STORE)), None)

        def wait_hash(pg, want, ms=6000):
            try:
                pg.wait_for_function('(w) => location.hash === w', arg=want, timeout=ms)
            except Exception:
                pass
            return hash_(pg)

        # ============================================================
        # ① 營運工具那一格：誰會被寫「暫時讀不到」
        # ============================================================
        if '1' in ONLY:
            CARD = "() => { const c = document.querySelector('[data-role=\"module-card\"][data-module=\"storeops\"]'); return c ? c.textContent : ''; }"
            EMPTY = (200, {'ok': True, 'data': {'ok': True, 'data': {'items': [], 'asOf': 'x'}}})   # 假後端預設的形狀也是空清單
            # (說明, 身分, 假回應, 要不要寫讀不到)
            cases = [
                ('代轉層自己出錯 500 INTERNAL', 'ic-lead', (500, {'ok': False, 'error': 'INTERNAL'}), True),
                ('營運系統回 403（金鑰不符）', 'ic-lead', (502, {'ok': False, 'error': 'UPSTREAM_HTTP_403'}), True),
                ('營運系統回 404（代轉網址打錯）', 'ic-lead', (502, {'ok': False, 'error': 'UPSTREAM_HTTP_404'}), True),
                ('營運系統連不上（12/24 已修）', 'ic-lead', (502, {'ok': False, 'error': 'UPSTREAM_UNREACHABLE'}), True),
                ('沒有權限／系統帳號：平台自己回 403', 'ic-lead', (403, {'ok': False, 'error': '沒有權限', 'code': 'FORBIDDEN'}), False),
                ('舊版營運系統不認得動作：502 UPSTREAM_HTTP_400', 'ic-lead', (502, {'ok': False, 'error': 'UPSTREAM_HTTP_400'}), False),
                ('沒開功能／非試點店／停用或離職：營運系統回 200 空清單', 'ic-staff', EMPTY, False),
                ('代轉尚未啟用 501', 'ic-lead', (501, {'ok': False, 'error': 'PROXY_NOT_READY'}), False),
            ]
            for width in (390, 1280):
                rows = []
                for label, user, resp, want in cases:
                    mock.ck_status, mock.ck_alerts = resp
                    pg = page_for(user, width)
                    pg.wait_for_timeout(2500)
                    txt = pg.evaluate(CARD)
                    got = '讀不到' in txt
                    rows.append((label, resp[0], got))
                    check(bool(txt) and got == want, '① %d %s（HTTP %s）：首頁營運工具%s寫讀不到「%s」' % (width, label, resp[0], '要' if want else '不', txt.strip()[:40]))
                    check(not pg.errs, '① %d %s：沒有程式錯誤 %s' % (width, label, pg.errs[:2]))
                    pg.context.close()
                print('① 表（%d）：' % width + '；'.join('%s→%s' % (a, '暫時讀不到' if c else '沒有事') for a, _, c in rows))
            # 沒有營運工具權限的人（lead：只有稽核）：這一格根本不存在，代轉再壞也不會被寫讀不到
            mock.ck_status, mock.ck_alerts = 500, {'ok': False, 'error': 'INTERNAL'}
            for who in ('lead', 'acct'):
                pg = page_for(who, 390)
                pg.wait_for_timeout(2500)
                check(pg.evaluate(CARD) == '' and '營運工具' not in pg.inner_text('body'), '① 390 沒有營運工具權限的人（%s）：代轉 500 時首頁沒有營運工具那一格、也不寫它讀不到' % who)
                pg.context.close()
            mock.ck_status, mock.ck_alerts = 200, {'ok': True, 'data': {'items': [], 'asOf': ''}}

        # ============================================================
        # ② 點灰底關對話框的連按防護
        # ============================================================
        if '2' in ONLY:
            def to_overview(pg):
                pg.click('[data-m-tab="apps"]')
                pg.click('[data-role="m-grid"][data-kind="apps"] [data-role="m-tile"][data-module="audit-ops"]')
                pg.click('[data-role="icon-tile"][data-view="overview"]')
                pg.wait_for_selector('[data-act="m-mark"]:visible')
                pg.wait_for_selector('.loading-overlay', state='detached')

            # 灰底上挑一顆底下的按鈕（對話框是貼底的面板，面板上方的灰底下面就是頁面內容）：數有幾下點擊真的到了它
            PICK = """() => { const sheet = document.querySelector('.dialog').getBoundingClientRect();
              for (const n of document.querySelectorAll('button, a[href], [data-target]')) {
                if (n.closest('.dialog-overlay') || !n.getClientRects().length) continue;
                const r = n.getBoundingClientRect();
                const x = r.left + r.width / 2, y = r.top + r.height / 2;
                if (r.width < 30 || r.height < 30 || y < 70 || y > sheet.top - 40 || x < 20 || x > innerWidth - 20) continue;
                if (!document.elementFromPoint(x, y).closest('.dialog-overlay')) continue;   // 灰底蓋著它
                window.__under = 0; document.addEventListener('click', (e) => { if (!e.target.closest('.dialog-overlay') && Math.hypot(e.clientX - x, e.clientY - y) < 3) window.__under++; }, true);   // 點擊真的落到灰底以外的東西（換頁重畫也數得到）
                return { x, y, what: (n.getAttribute('data-role') || n.getAttribute('data-m-act') || n.tagName) + ' ' + (n.textContent || '').trim().slice(0, 10) };
              }
              return null; }"""
            for width, fz in ((390, 1), (320, 3)):
                tag = '%d %s' % (width, '標準' if fz == 1 else '特大')
                pg = page_for('admin', width, fz)
                pg.evaluate(OPEN, ['灰底測試'])
                pg.wait_for_selector('.dialog-overlay')
                pt = pg.evaluate(PICK)
                check(pt is not None, '② %s：灰底上找得到一顆底下的按鈕可以當第二下的目標 %s' % (tag, pt))
                if not pt:
                    pg.context.close()
                    continue
                pg.touchscreen.tap(pt['x'], pt['y'])
                pg.wait_for_timeout(90)
                pg.touchscreen.tap(pt['x'], pt['y'])   # 連按的第二下
                pg.wait_for_timeout(500)
                under = pg.evaluate('() => window.__under')
                check(dialogs(pg) == 0 and under == 0, '② %s：點灰底關掉，連按的第二下沒有穿到底下的按鈕（%s 收到 %s 下）' % (tag, pt['what'], under))
                check(pg.evaluate('() => window.__got') == [False], '② %s：點灰底仍當取消 %s' % (tag, pg.evaluate('() => window.__got')))
                # 過一下再按（正常速度）：照樣點得到底下
                pg.wait_for_timeout(500)
                pg.touchscreen.tap(pt['x'], pt['y'])
                pg.wait_for_timeout(300)
                check(pg.evaluate('() => window.__under') == 1, '② %s：關掉後過 0.5 秒再按照常點到底下的按鈕 %s' % (tag, pg.evaluate('() => window.__under')))
                # 灰底關掉後過 0.5 秒重開、按「確定」：不被擋
                pg.evaluate(OPEN, ['再開一次'])
                pg.wait_for_selector('.dialog-overlay')
                pg.touchscreen.tap(pt['x'], pt['y'])
                pg.wait_for_timeout(500)
                pg.evaluate(OPEN, ['再開一次'])
                pg.wait_for_selector('.dialog-overlay')
                ok = pg.locator('.dialog-actions .btn-primary').last.bounding_box()
                pg.touchscreen.tap(ok['x'] + ok['width'] / 2, ok['y'] + ok['height'] / 2)
                pg.wait_for_timeout(300)
                check(pg.evaluate('() => window.__got') == [True] and dialogs(pg) == 0, '② %s：灰底關掉、過 0.5 秒重開再按「確定」不被擋 %s' % (tag, pg.evaluate('() => window.__got')))
                check(not pg.errs, '② %s：沒有程式錯誤 %s' % (tag, pg.errs[:3]))
                pg.context.close()

            # 電腦寬度：灰底關掉後同一位置的下一下照常點到底下
            pg = page_for('admin', 1280)
            pg.evaluate(OPEN, ['電腦版'])
            pg.wait_for_selector('.dialog-overlay')
            pg.evaluate("() => { window.__clicks = 0; document.addEventListener('click', (e) => { if (!e.target.closest('.dialog-overlay')) window.__clicks++; }); }")
            pg.mouse.click(5, 5)
            pg.wait_for_timeout(60)
            pg.mouse.click(5, 5)
            pg.wait_for_timeout(200)
            check(dialogs(pg) == 0 and pg.evaluate('() => window.__clicks') == 1, '② 1280：點灰底關掉後，下一下照常點到底下 %s' % pg.evaluate('() => window.__clicks'))
            pg.context.close()

        # ============================================================
        # ③ 歷史滿 50 筆、底層被擠掉時的返回時間
        # ============================================================
        if '3' in ONLY:
            def back_times(how):
                pg = page_for('ic-lead')
                pg.click('[data-m-tab="apps"]')
                pg.click('[data-role="m-grid"][data-kind="apps"] [data-role="m-tile"][data-module="attendance"]')
                pg.wait_for_selector('[data-role="icon-tile"]:visible', timeout=8000)
                pg.click('[data-role="icon-tile"][data-view="request"]')
                pg.wait_for_function("() => document.querySelector('.m-title').textContent === '申請審核'")
                pg.wait_for_timeout(700)
                # 在嵌入頁裡一直換分頁（用很久）：每次嵌入頁疊一筆、殼補一筆，圖示頁與功能頁都被擠出 50 筆之外
                for i in range(70):
                    t = 'qr' if i % 2 else 'roster'
                    frame(pg).evaluate('(t) => window.goTab(t)', t)
                    pg.wait_for_function('(t) => location.hash.endsWith(t)', arg='/' + t, timeout=5000)
                    pg.wait_for_timeout(60)
                pg.wait_for_timeout(700)
                n = pg.evaluate('() => history.length')
                out = []
                for want in ('#/attendance', '#/apps'):   # 第一次返回到圖示頁，第二次到功能頁（底下的紀錄被擠掉，殼要改成直接換頁）
                    before = hash_(pg)
                    t0 = time.time()
                    if how == 'arrow':
                        pg.click('[data-m-act="back"]')
                    else:
                        pg.evaluate('() => history.back()')
                    try:
                        pg.wait_for_function('(w) => location.hash === w', arg=want, timeout=9000)
                    except Exception:
                        pass
                    out.append((before, hash_(pg), int((time.time() - t0) * 1000)))
                    pg.wait_for_timeout(300)
                pg.context.close()
                return n, out, pg.errs

            for how in ('arrow', 'gesture'):
                n, out, errs = back_times(how)
                print('③ %s：歷史 %d 筆；每一次返回（從→到、毫秒）：%s' % (how, n, out))
                check(n == 50, '③ %s：歷史真的滿 50 筆 %s' % (how, n))
                check([o[1] for o in out] == ['#/attendance', '#/apps'] and not errs, '③ %s：返回依序到圖示頁、功能頁（不卡在原地）%s %s' % (how, [o[1] for o in out], errs[:2]))
                check(all(ms <= BACK_MAX_MS for _, _, ms in out), '③ %s：兩次返回都在 %d 毫秒內到位 %s' % (how, BACK_MAX_MS, [ms for _, _, ms in out]))

        # ============================================================
        # ④ 直接用網址進某一項、沒點任何東西就返回
        # ============================================================
        if '4' in ONLY:
            for how in ('arrow', 'gesture'):
                pg = page_for('ic-lead')
                pg.goto(base + '/index.html?x=4#/attendance/request')
                pg.wait_for_function("() => document.querySelector('.m-title') && document.querySelector('.m-title').textContent === '申請審核'", timeout=10000)
                pg.wait_for_timeout(900)
                n = pg.evaluate('() => history.length')
                seq = []
                for want in ('#/attendance', '#/home'):
                    if how == 'arrow':
                        pg.click('[data-m-act="back"]')
                    else:
                        pg.evaluate('() => history.back()')
                    seq.append(wait_hash(pg, want))
                check(seq == ['#/attendance', '#/home'] and pg.url.startswith(base), '④ %s：直接開網址進某一項（沒點任何東西）→ 返回：圖示頁 → 首頁 %s（歷史 %d 筆）' % (how, seq, n))
                pg.context.close()

        br.close()
    check(not mock.leaked, '沒有任何請求流到真後端 %s' % mock.leaked[:3])
    httpd.shutdown()
    finish()


if __name__ == '__main__':
    main()
