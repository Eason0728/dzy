#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e ㉚：新外觀首頁「今天要處理的事」（2026-12-15 首頁改版）。全程 mock、示範資料（營運工具用真模組本體吃 mock 的 ckAlerts，其他功能換成示範 alerts()）。

① 電腦 1384：標題、件數（全部／已逾期／今天／這週＝清單上的行數）、依部門分段、營運工具巡檢合成一行（副標＋區域小標籤、異常不合）、
   側邊欄與卡片件數＝合併後行數、右欄「都處理好了」「讀不到→再讀一次」。
② 篩選「已逾期」：只剩逾期的行、沒有逾期的功能不出現；切回全部。
③ 手機 390：同一份清單與篩選、「都處理好了 N 個功能」收成一行點了展開、沒有常用、底部「待處理」數字。
④ 舊外觀（?ui=old）：沒有新首頁、卡片照舊。
⑤ 沒給 sub／tags 的提醒列跟以前一樣（只有文字）。
⑥ 2026-12-16 三個小問題：只有 badge 的功能 badge 失敗＝暫時讀不到（正常回 0／null 仍是都處理好了）；讀取中先按篩選、被篩掉的卡片數字照樣寫進卡片；
   手機「都處理好了 N」不算提醒已關閉的功能、展開後標「提醒已關閉」。
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import shots_home_today as S
from common import MockBackend, check, finish, start_server

from playwright.sync_api import sync_playwright

PORT = 8877


def seg(page):
    return {b.get_attribute('data-hn-seg'): b.locator('b').inner_text() for b in page.locator('[data-hn-seg]').all()}


def main():
    httpd, base = start_server(PORT)
    mock = MockBackend(base)
    errors = []
    try:
        with sync_playwright() as pw:
            # ① ② 電腦
            browser, page = S.run_page(pw, mock, base, 1384, 1, 'a')
            page.on('pageerror', lambda e: errors.append(str(e)))
            check(page.inner_text('.topbar .page-title') == '今天要處理的事', '①頁首標題「今天要處理的事」')
            check('郭○○' in page.inner_text('.topbar .sub') and '/' in page.inner_text('.topbar .sub') and '（' in page.inner_text('.topbar .sub'), '①標題下一行：姓名・職稱　日期：%s' % page.inner_text('.topbar .sub'))
            rows = page.locator('[data-role="m-todo"] .hn2-row').count()
            counts = seg(page)
            check(counts['all'] == str(rows) and int(counts['overdue']) + int(counts['today']) + int(counts['week']) + page.locator('.hn2-row[data-g=info]').count() == rows,
                  '①件數＝清單行數：%s、清單 %d 行' % (counts, rows))
            check(counts['overdue'] == '2' and counts['today'] == '6' and counts['week'] == '5', '①已逾期 2、今天 6、這週 5（巡檢 5 行合併後算）：%s' % counts)
            deps = page.locator('.hn2-dep').all_inner_texts()
            check(deps == ['營運部門', '管理部門', '人資部門', '財務部門'], '①依部門順序分段：%s' % deps)
            so = page.locator('[data-role="module-card"][data-module="storeops"]')
            check(so.locator('.hn2-row').count() == 5, '①營運工具 12 筆原始提醒合成 5 行：%d' % so.locator('.hn2-row').count())
            first = so.locator('.hn2-row').first
            check(first.locator('.hn2-t').inner_text() == '新竹光復：昨天開班 5 區沒做完' and first.locator('.hn2-sub').inner_text() == '點進去看是哪幾項'
                  and first.locator('.hn2-tags i').all_inner_texts() == ['外場', '內場', '吧台', '廁所', '收銀'] and first.get_attribute('data-g') == 'overdue',
                  '①昨天沒做完：主行、副標、5 個區域標籤、已逾期')
            texts = so.locator('.hn2-row .tx').all_inner_texts()
            check(any('開班 外場有 2 項異常' in t for t in texts) and all('：' in t for t in texts), '①異常照樣一條（不合併）：%s' % texts)
            check(page.inner_text('[data-role="badge"][data-module="storeops"]') == '5' and page.inner_text('[data-nav="storeops"] .badge') == '5', '①卡片與側邊欄徽章＝合併後 5')
            check(first.get_attribute('data-target') == '#/storeops/checklist', '①點一行走 alertTarget：%s' % first.get_attribute('data-target'))
            side = page.locator('.hn2-side [data-role="module-card"]')
            check(page.locator('.hn2-side .hn2-as-done').count() >= 10 and all('沒有待辦' in t for t in page.locator('.hn2-side .hn2-as-done .todo-body').all_inner_texts()), '①右欄「都處理好了」：沒有待辦的功能一個名字一行')
            fail = page.locator('.hn2-as-fail[data-module="eval"]')
            check(fail.count() == 1 and '暫時讀不到' in fail.inner_text() and '其他功能不受影響' in fail.inner_text() and fail.locator('[data-hn-retry="eval"]').inner_text() == '再讀一次', '①讀不到的功能獨立一小塊：績效評核「再讀一次」')
            check(page.locator('.hn2-main .hn2-as-done, .hn2-main .hn2-as-fail, .hn2-main .hn2-as-load').count() == 0, '①左欄只有有提醒的功能')
            check(page.locator('.hn2-note').inner_text() == '同一家店、同一種提醒合成一行；點一行直接進到那一頁。', '①最下方小字')
            # ⑤ 沒給 sub／tags 的列
            plain = page.locator('[data-role="module-card"][data-module="attendance"] .hn2-row').first
            check(plain.locator('.hn2-sub').count() == 0 and plain.locator('.hn2-tags').count() == 0 and plain.locator('.tx').inner_text() == '本月還有 6 天沒核定工時', '⑤沒給 sub／tags：列只有文字')
            # 點一行進營運系統巡檢分頁
            # ② 篩選
            page.click('[data-hn-seg="overdue"]')
            gs = set(page.locator('.hn2-list .hn2-row:visible').evaluate_all('els => els.map(e => e.dataset.g)'))
            mods = page.locator('.hn2-list [data-role="module-card"]').evaluate_all('els => els.map(e => e.dataset.module)')
            check(gs == {'overdue'} and mods == ['storeops', 'attendance'], '②篩選「已逾期」：只剩逾期的行（%s）、只剩有逾期的功能（%s）' % (gs, mods))
            check(page.locator('.hn2-segbtn.on').inner_text().startswith('已逾期') and page.locator('.hn2-list .hn2-row:visible').count() == 2, '②按鈕選中、行數＝件數 2')
            page.click('[data-hn-seg="week"]')
            check(page.locator('.hn2-list .hn2-row:visible').count() == 5, '②這週 5 行')
            page.click('[data-hn-seg="all"]')
            check(page.locator('.hn2-list .hn2-row:visible').count() == rows, '②切回全部')
            # 再讀一次
            page.click('[data-hn-retry="eval"]')
            page.wait_for_timeout(800)
            check(page.locator('.hn2-as-fail[data-module="eval"]').count() == 1 and not errors, '①再讀一次：只重讀那個功能（示範資料仍讀不到、沒有 JS 錯誤）')
            # 點一行 → 進模組
            page.click('[data-role="module-card"][data-module="staff"] .todo-head')
            page.wait_for_function("() => location.hash.startsWith('#/staff')", timeout=8000)
            check(True, '①點卡片進該模組：%s' % page.evaluate('location.hash'))
            browser.close()

            # ③ 手機
            browser, page = S.run_page(pw, mock, base, 390, 1, 'a')
            page.on('pageerror', lambda e: errors.append(str(e)))
            # 2026-12-23 手機版 A 版：標題改成一句「還有 N 件事要處理」，清單照 已逾期／今天／這週／提醒 分段，所以不再有篩選鈕
            check(page.inner_text('[data-role="home-title"]').startswith('還有 ') and page.locator('[data-hn-seg]').count() == 0, '③手機：第一句講剩幾件，沒有篩選鈕：%s' % page.inner_text('[data-role="home-title"]'))
            check(page.locator('[data-role="hn-home"] [data-role="m-tile"]').count() == 0 and page.locator('[data-m-act="fav-edit"]').count() == 0 and page.locator('[data-role="hn-home"] :text-is("常用")').count() == 0, '③首頁沒有常用（磚、標題、「編輯」都沒有）')
            gap = page.evaluate("""() => { const r = s => document.querySelector(s).getBoundingClientRect(); return r('.hn2-donebar').top - r('.hn2-list').bottom; }""")
            check(0 <= gap <= 32, '③清單 → 都處理好了，中間不多留空白：%.0fpx' % gap)
            bar = page.locator('.hn2-donebar')
            check('都處理好了' in bar.inner_text() and '展開' in bar.inner_text() and not page.locator('.hn2-donebox .hn2-sidecard').is_visible(), '③「都處理好了 N 個功能」收成一行：%s' % bar.inner_text().replace('\n', ' '))
            bar.click()
            check(page.locator('.hn2-donebox .hn2-sidecard').is_visible() and page.locator('.hn2-donebox .hn2-as-done:visible').count() >= 10, '③點了展開')
            n_todo = int(page.inner_text('[data-role="m-todo-badge"]'))
            non_info = page.locator('.hn2-list .m-row:not([data-g=info])').count()
            check(n_todo == non_info and page.inner_text('[data-role="home-title"]') == '還有 %d 件事要處理' % non_info, '③底部「待處理」數字＝第一句的件數＝清單上非「提醒」的行數：%d／%d' % (n_todo, non_info))
            seq = page.locator('.hn2-list .m-row').evaluate_all('els => els.map(e => e.dataset.g)')
            check(seq == sorted(seq, key=['overdue', 'today', 'week', 'info'].index) and 'today' in seq, '③清單依 已逾期 → 今天 → 這週 → 提醒：%s' % seq)
            so_rows = page.locator('.hn2-list .m-row[data-target^="#/storeops"]')
            check(so_rows.count() == 5 and '外場' in so_rows.first.inner_text(), '③營運工具一樣 5 行，區域寫在小字：%s' % so_rows.first.inner_text().replace('\n', ' '))
            check(page.evaluate('document.documentElement.scrollWidth') <= 390, '③390 寬沒有橫捲')
            browser.close()

            # ⑥-1 只有 badge 的功能：remit 的 badge() 拋錯＝暫時讀不到；pnl 的 badge() 正常回 0 / audit-stock 回 null＝都處理好了
            for w, sc in ((1384, 'i'), (390, 'i')):
                browser, page = S.run_page(pw, mock, base, w, 1, sc, demo={'badgeOnly': {'pnl': 0}})
                page.on('pageerror', lambda e: errors.append(str(e)))
                f = page.locator('.hn2-as-fail[data-module="remit"]')
                check(f.count() == 1 and '暫時讀不到' in f.inner_text() and f.locator('[data-hn-retry="remit"]').count() == 1,
                      '⑥只有 badge 的功能 badge 失敗（%d 寬）：進「暫時讀不到」附再讀一次' % w)
                check(page.locator('.hn2-as-done[data-module="remit"]').count() == 0, '⑥它不在「都處理好了」（%d 寬）' % w)
                check(page.locator('.hn2-as-done[data-module="pnl"]').count() == 1 and page.locator('.hn2-as-fail[data-module="pnl"]').count() == 0,
                      '⑥badge 正常回 0 的功能仍是都處理好了（%d 寬）' % w)
                browser.close()
            # ⑥-2 讀取中先按篩選：remit（只有 badge、回 3）晚 1.5 秒回來，這時卡片被「已逾期」篩掉、不在畫面上；切回全部要看到數字 3
            def early_filter(pg):
                pg.wait_for_selector('[data-hn-seg="overdue"]', timeout=10000)
                pg.click('[data-hn-seg="overdue"]')
            browser, page = S.run_page(pw, mock, base, 1384, 1, 'a', demo={'badgeOnly': {'remit': 3}, 'delay': {'remit': 1500}}, early=early_filter)
            page.wait_for_timeout(300)
            check(page.locator('.hn2-segbtn.on').inner_text().startswith('已逾期'), '⑥先按了「已逾期」')
            check(page.locator('.hn2-list [data-role="module-card"][data-module="remit"]').count() == 0, '⑥結果回來時卡片被篩掉、不在左欄')
            page.click('[data-hn-seg="all"]')
            badge = page.locator('.hn2-list [data-role="module-card"][data-module="remit"] [data-role="badge"]')
            check(badge.count() == 1 and badge.inner_text() == '3' and 'stale' not in (badge.get_attribute('class') or ''), '⑥切回全部：卡片數字 3（不是空白或灰字）：%r' % (badge.inner_text() if badge.count() else None))
            browser.close()
            # ⑥-3 手機：關掉提醒（pnl、remit）不算進「都處理好了 N 個功能」，展開後仍列出並標「提醒已關閉」
            browser, page = S.run_page(pw, mock, base, 390, 1, 'j')
            page.on('pageerror', lambda e: errors.append(str(e)))
            bar_txt = page.inner_text('.hn2-donebar span')
            listed = page.locator('.hn2-donebox .hn2-as-done').count()
            muted_cards = page.locator('.hn2-donebox .hn2-as-done [data-role="muted-note"]').count()
            check(muted_cards == 2 and bar_txt == '都處理好了 %d 個功能' % (listed - muted_cards), '⑥手機 N 不算關掉提醒的（列 %d、關閉 %d）：%s' % (listed, muted_cards, bar_txt))
            check(page.locator('.hn2-donebox .hn2-sidecard').is_visible() and '提醒已關閉' in page.locator('.hn2-donebox .hn2-as-done[data-module="pnl"]').inner_text(), '⑥展開後關掉提醒的功能仍列出、標「提醒已關閉」')
            check(page.evaluate('document.documentElement.scrollWidth') <= 390, '⑥390 寬沒有橫捲')
            browser.close()

            # ⑥-4 營運工具：巡檢提醒讀取真的失敗（代轉 504）→ 暫時讀不到；沒權限（403）／空清單 → 都處理好了
            browser, page = S.run_page(pw, mock, base, 1384, 1, 'b', ck_status=504)
            page.on('pageerror', lambda e: errors.append(str(e)))
            f = page.locator('.hn2-as-fail[data-module="storeops"]')
            check(f.count() == 1 and '暫時讀不到' in f.inner_text() and f.locator('[data-hn-retry="storeops"]').count() == 1, '⑥營運工具巡檢讀取失敗（504）：進「暫時讀不到」附再讀一次')
            check(page.locator('.hn2-as-done[data-module="storeops"]').count() == 0, '⑥它不在「都處理好了」')
            browser.close()
            browser, page = S.run_page(pw, mock, base, 1384, 1, 'b', ck_status=403)
            check(page.locator('.hn2-as-done[data-module="storeops"]').count() == 1 and page.locator('.hn2-as-fail[data-module="storeops"]').count() == 0, '⑥營運工具沒權限（403）／沒有提醒：仍是都處理好了')
            browser.close()
            browser, page = S.run_page(pw, mock, base, 1384, 1, 'b')
            check(page.locator('.hn2-as-done[data-module="storeops"]').count() == 1, '⑥營運工具空清單：都處理好了')
            browser.close()

            # ④ 舊外觀
            browser, page = S.run_page(pw, mock, base, 1384, 1, 'h', '?ui=old')
            check(page.evaluate('document.documentElement.getAttribute("data-ui")') != 'new' and page.locator('[data-role="hn-home"]').count() == 0
                  and page.locator('[data-role="module-card"]').count() >= 20 and page.locator('.todo-groups').count() == 1, '④舊外觀：沒有新首頁、功能卡片照舊')
            browser.close()
        check(not errors, '沒有 JS 錯誤：%s' % errors)
        check(not mock.leaked, '沒有請求流出 mock：%s' % mock.leaked)
    finally:
        httpd.shutdown()
    finish()


if __name__ == '__main__':
    main()
