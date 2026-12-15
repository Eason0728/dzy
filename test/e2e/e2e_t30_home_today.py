#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e ㉚：新外觀首頁「今天要處理的事」（2026-12-15 首頁改版）。全程 mock、示範資料（營運工具用真模組本體吃 mock 的 ckAlerts，其他功能換成示範 alerts()）。

① 電腦 1384：標題、件數（全部／已逾期／今天／這週＝清單上的行數）、依部門分段、營運工具巡檢合成一行（副標＋區域小標籤、異常不合）、
   側邊欄與卡片件數＝合併後行數、右欄「都處理好了」「讀不到→再讀一次」。
② 篩選「已逾期」：只剩逾期的行、沒有逾期的功能不出現；切回全部。
③ 手機 390：同一份清單與篩選、「都處理好了 N 個功能」收成一行點了展開、常用還在、底部「待處理」數字。
④ 舊外觀（?ui=old）：沒有新首頁、卡片照舊。
⑤ 沒給 sub／tags 的提醒列跟以前一樣（只有文字）。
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
            check(any('開班 外場有 2 項異常' in t for t in texts) and all('｜' in t or '區' in t for t in texts), '①異常照樣一條（不合併）：%s' % texts)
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
            check(page.inner_text('.hn2-title') == '今天要處理的事' and page.locator('[data-hn-seg]').count() == 4, '③手機：標題＋四個篩選鈕')
            check(page.locator('.hn2-fav [data-role="m-tile"]').count() == 6 and page.locator('[data-m-act="fav-edit"]').count() == 1, '③常用（m-tile，可編輯）還在')
            order = page.evaluate("""() => { const q = s => document.querySelector(s).getBoundingClientRect().top; return [q('.hn2-list'), q('.hn2-fav'), q('.hn2-donebar')]; }""")
            check(order == sorted(order), '③順序：清單 → 常用 → 都處理好了：%s' % order)
            bar = page.locator('.hn2-donebar')
            check('都處理好了' in bar.inner_text() and '展開' in bar.inner_text() and not page.locator('.hn2-donebox .hn2-sidecard').is_visible(), '③「都處理好了 N 個功能」收成一行：%s' % bar.inner_text().replace('\n', ' '))
            bar.click()
            check(page.locator('.hn2-donebox .hn2-sidecard').is_visible() and page.locator('.hn2-donebox .hn2-as-done:visible').count() >= 10, '③點了展開')
            n_todo = int(page.inner_text('[data-role="m-todo-badge"]'))
            non_info = page.locator('.hn2-list .hn2-row:not([data-g=info])').count()
            check(n_todo == non_info, '③底部「待處理」數字＝清單上非「提醒」的行數：%d／%d' % (n_todo, non_info))
            page.click('[data-hn-seg="today"]')
            check(set(page.locator('.hn2-list .hn2-row:visible').evaluate_all('els => els.map(e => e.dataset.g)')) == {'today'}, '③手機篩選「今天」')
            check(page.evaluate('document.documentElement.scrollWidth') <= 390, '③390 寬沒有橫捲')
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
