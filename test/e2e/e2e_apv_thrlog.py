#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e：核決權限「修改紀錄」（2026-12-24）。全程 mock（沿用 shots_apv_cfg 的假後端）、全部假名假金額、零真實網路。

用法：python3 test/e2e/e2e_apv_thrlog.py [埠]      （埠只用 9375–9379；站台只綁 127.0.0.1）
情境：
  A. 假後端 apvThresholdGet 回 log 兩筆＋log_total 25 → 看得到「修改紀錄」連結（button）→ 點開 → 兩筆的時間、姓名、改了什麼都對
     →「只顯示最近 2 筆（共 25 筆）」→ 用關閉鈕、Esc、再按連結各關一次；整個開關過程 apvThresholdGet／apvThresholdSave 都沒有多打。
  B. 假後端不回 log（舊後端或非管理者）→ 沒有連結、沒有清單；表格、說明、儲存鈕照常。
  C. 寬 1384／390／320 都不橫向捲動；連結與關閉鈕的點擊處高度 >= 44px。
  D. 打開修改紀錄後照常改上限、儲存：儲存前確認文字與 payload 跟沒開時一樣。
⚠ 寫好先不跑：由大腦統一排隊（開瀏覽器）。
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common
from common import check, finish, login, start_server
import shots_apv_cfg as S

from playwright.sync_api import sync_playwright

WIDTHS = [1384, 390, 320]


def n_calls(mock, action):
    return len([c for c in mock.apv_state['calls'] if c[0] == action])


def main():
    nums = [a for a in sys.argv[1:] if a.isdigit()]
    port = S.free_port(int(nums[0]) if nums else 9375)
    httpd, base = start_server(port)
    assert base.startswith('http://127.0.0.1:')
    blocked = []
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            # ── A. 有 log：連結、點開、內容、說明、關閉、請求次數 ──
            mock = S.Mock(base, with_adv=False)
            ctx = S.new_ctx(browser, 1384, 900, blocked)
            page = ctx.new_page()
            mock.install_travel(page)
            login(page, base, 'admin', '?ui=new')
            S.open_view(page, base, 'thr', '[data-role="thr-row"]')
            link = page.locator('[data-role="thr-log-link"]')
            check(link.count() == 1 and link.inner_text().strip() == '修改紀錄' and link.evaluate('(e) => e.tagName') == 'BUTTON', '★有 data.log → 右上角有「修改紀錄」連結（button）')
            check(page.locator('[data-role="thr-log"]').count() == 0, '還沒點 → 清單沒展開')
            get0, save0 = n_calls(mock, 'apvThresholdGet'), n_calls(mock, 'apvThresholdSave')
            link.click()
            page.wait_for_selector('[data-role="thr-log"]')
            rows = page.locator('[data-role="thr-log-row"]')
            check(rows.count() == S.THR_LOG_ROWS, '★點開 → 兩筆')
            t0, t1 = rows.nth(0).inner_text(), rows.nth(1).inner_text()
            check('第 2 級：金額上限 8,000 → 9,000' in t0 and '示範管理員' in t0 and '2026-10-17 22:00:00' in t0, '★第一筆：時間（台北時區）、姓名、改了什麼（金額上限 8,000 → 9,000）：%s' % t0.replace('\n', ' / '))
            check('這一筆的內容讀不出來' in t1 and 'DZY902' in t1 and '2026-10-15 00:00:00' in t1, '★第二筆：before 是 null → 讀不出來；by_name 空 → 顯示 by；時間：%s' % t1.replace('\n', ' / '))
            check(page.locator('[data-role="thr-log-note"]').inner_text().strip() == '只顯示最近 2 筆（共 25 筆）', '★底下「只顯示最近 2 筆（共 25 筆）」')
            check(link.get_attribute('aria-expanded') == 'true', 'aria-expanded=true')
            page.locator('[data-role="thr-log-card"] [data-act="thr-log-close"]').click()
            check(page.locator('[data-role="thr-log"]').count() == 0, '★關閉鈕 → 收起')
            link.click(); page.wait_for_selector('[data-role="thr-log"]')
            page.keyboard.press('Escape')
            check(page.locator('[data-role="thr-log"]').count() == 0, '★Esc → 收起')
            link.focus(); page.keyboard.press('Enter'); page.wait_for_selector('[data-role="thr-log"]')
            check(True, '鍵盤（Enter）可以開')
            link.click()
            check(page.locator('[data-role="thr-log"]').count() == 0, '再按連結 → 收起')
            check(n_calls(mock, 'apvThresholdGet') == get0 and n_calls(mock, 'apvThresholdSave') == save0, '★開關修改紀錄過程沒有多打任何後端請求（apvThresholdGet／Save 次數不變）')
            check(page.locator('[data-role="thr-row"]').count() == 4 and page.locator('[data-act="save"]').count() == 1, '其他部分照常（四級、儲存鈕）')
            # ── D. 開著修改紀錄也能照常改、存：確認文字與 payload 不變 ──
            link.click(); page.wait_for_selector('[data-role="thr-log"]')
            page.fill('#thr-max-0', '3500')
            page.click('[data-act="save"]')
            page.wait_for_selector('[data-role="thr-diff"]')
            check(page.inner_text('[data-role="thr-diff"]').strip() == '第 1 級：金額上限 3,000 → 3,500', '★儲存前確認文字照舊：%s' % page.inner_text('[data-role="thr-diff"]'))
            page.locator('.dialog-actions .btn', has_text='確定儲存').click()
            page.wait_for_selector('.toast-ok:has-text("已儲存")', timeout=8000)
            sv = [c for c in mock.apv_state['calls'] if c[0] == 'apvThresholdSave'][-1][1]
            check(set(sv.keys()) == {'expected_ver', 'rows'} and sv['rows'][0]['max'] == 3500 and len(sv['rows']) == 4, '★儲存 payload 只有 expected_ver、rows：%s' % sorted(sv.keys()))
            ctx.close()

            # ── B. 沒有 log（舊後端或非管理者）──
            mock = S.Mock(base, with_adv=False, with_log=False)
            ctx = S.new_ctx(browser, 1384, 900, blocked)
            page = ctx.new_page()
            mock.install_travel(page)
            login(page, base, 'admin', '?ui=new')
            S.open_view(page, base, 'thr', '[data-role="thr-row"]')
            check(page.locator('[data-role="thr-log-link"]').count() == 0 and page.locator('[data-role="thr-log"]').count() == 0 and '修改紀錄' not in page.inner_text('[data-role="view-content"]'), '★後端不回 log → 沒有連結、沒有清單、頁面沒有「修改紀錄」字樣')
            check(page.locator('[data-role="thr-row"]').count() == 4 and page.locator('[data-act="save"]').count() == 1 and '目前版本' in page.inner_text('[data-role="view-content"]'), '其他部分照常')
            ctx.close()

            # ── C. 三種寬度：不橫向捲動、點擊處夠大 ──
            for w in WIDTHS:
                mock = S.Mock(base, with_adv=True)
                ctx = S.new_ctx(browser, w, 900, blocked)
                page = ctx.new_page()
                mock.install_travel(page)
                login(page, base, 'admin', '?ui=new')
                S.open_view(page, base, 'thr', '[data-role="thr-row"]')
                page.locator('[data-role="thr-log-link"]').click()
                page.wait_for_selector('[data-role="thr-log"]')
                page.wait_for_timeout(200)
                sw, iw = S.measure(page)
                check(sw <= iw, '★寬 %d 展開修改紀錄不橫向捲動（scrollWidth=%d innerWidth=%d）' % (w, sw, iw))
                hs = page.evaluate('() => [\'[data-role="thr-log-link"]\', \'[data-act="thr-log-close"]\'].map((q) => document.querySelector(q).getBoundingClientRect().height)')
                check(min(hs) >= 44, '★寬 %d 連結與關閉鈕高度 >= 44px：%s' % (w, hs))
                fz = page.evaluate('() => getComputedStyle(document.querySelector(\'[data-role="thr-log-row"] .apvs-tl-ch\')).fontSize')
                check(fz.endswith('px'), '寬 %d 清單字級有值：%s' % (w, fz))
                ctx.close()
            browser.close()
    finally:
        httpd.shutdown()
    check(not blocked, '沒有外網請求被擋下：%s' % blocked[:3])
    finish()


if __name__ == '__main__':
    main()
