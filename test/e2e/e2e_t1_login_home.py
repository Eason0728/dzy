#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e ①：登入 → 首頁卡片正確（admin 看到四張卡、圖示載入、待辦數字）。

順手產出 T4-3 的兩張驗收截圖：shots/home-1280.png、shots/home-375.png。
全程 mock 後端，不碰真資料（見 common.py 檔頭）。
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import MockBackend, SHOTS, check, finish, login, registry_modules, start_server

from playwright.sync_api import sync_playwright

PORT = 8791


def main():
    httpd, base = start_server(PORT)
    mock = MockBackend(base)
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()

            # ---- 桌機 1280 ----
            ctx = browser.new_context(viewport={'width': 1280, 'height': 800})
            page = ctx.new_page()
            mock.install(page)
            login(page, base, 'admin')

            page.wait_for_selector('[data-role="module-card"]')
            cards = page.locator('[data-role="module-card"]')
            reg = registry_modules()      # [(id, name)]：從 registry.js＋各 manifest 算，加新模組不用回頭改這支
            N = len(reg)
            check(N >= 20 and cards.count() == N, 'admin 首頁模組卡片數＝registry 模組數（%d 組；admin 全權限，每組都該出現）' % N)

            ids = page.locator('[data-role="module-card"]').evaluate_all('els => els.map(e => e.dataset.module)')   # 一次取完：卡片會隨結果搬位置
            # 2026-12-15 首頁改版：卡片依「有待辦（左欄、依部門）／都處理好了（右欄）」排，DOM 順序不再等於 registry 順序；
            # 驗的行為不變：每個模組一張卡片、標題＝manifest.name（改比集合）
            check(sorted(ids) == sorted(m[0] for m in reg), '卡片＝registry 模組（每個一張，不重不漏），實際：%s' % ids)

            titles = dict(page.locator('[data-role="module-card"]').evaluate_all('els => els.map(e => [e.dataset.module, e.querySelector(".card-title").textContent])'))
            check(titles == {m[0]: m[1] for m in reg}, '卡片標題顯示 manifest.name，實際：%s' % titles)

            # 圖示真的載入（不是 404 的裂圖）
            icons_ok = page.evaluate(
                """() => [...document.querySelectorAll('.module-icon')]
                       .map(img => img.complete && img.naturalWidth > 0)"""
            )
            page.wait_for_function("() => [...document.querySelectorAll('.module-icon')].every(i => i.complete && i.naturalWidth > 0)", timeout=8000)
            icons_ok = page.evaluate("() => [...document.querySelectorAll('.module-icon')].map(img => img.complete && img.naturalWidth > 0)")
            check(len(icons_ok) == N and all(icons_ok), '%d 顆模組圖示全部載入成功（naturalWidth > 0）：%s' % (N, icons_ok))

            # 待辦數字：fixture 只到 2026-07，本月（依系統日期）五店皆未稽核 → 盤點 badge = 5
            page.wait_for_function(
                """() => document.querySelector('[data-role="badge"][data-module="audit-stock"]')
                          ?.textContent === '5'""",
                timeout=8000,
            )
            check(True, '盤點抽查 badge = 5（五店本月未稽核，模組自己算的）')

            os.makedirs(SHOTS, exist_ok=True)
            page.screenshot(path=os.path.join(SHOTS, 'home-1280.png'), full_page=True)
            ctx.close()

            # ---- 手機 375（T4-3 驗收另一張；同時驗無橫向捲動）----
            ctx2 = browser.new_context(viewport={'width': 375, 'height': 812})
            page2 = ctx2.new_page()
            mock.install(page2)
            login(page2, base, 'admin')
            # 2026-11-06 手機版改版：手機首頁＝「你要處理的事」＋底部四格，電腦版的模組卡片藏起來
            page2.wait_for_selector('[data-role="m-tabs"]')
            page2.wait_for_selector('[data-role="m-todo"]')
            # 2026-12-15 首頁改版：手機也是同一份「今天要處理的事」（卡片就是清單）；驗的行為改為：電腦版右欄的卡片（都處理好了／讀取中）在手機不佔畫面
            page2.wait_for_selector('.hn2-sidecard', state='attached')
            check(not page2.locator('.hn2-sidecard').first.is_visible() and page2.locator('[data-role="home-title"]').is_visible() and '件事要處理' in page2.inner_text('[data-role="home-title"]'), '375px：電腦版右欄卡片收起、手機第一句「還有 N 件事要處理」在（2026-12-23 A 版）')
            check(not page2.locator('[data-role="nav-desktop"]').is_visible(), '375px：左側選單藏起來')
            no_hscroll = page2.evaluate('() => document.documentElement.scrollWidth <= 375')
            check(no_hscroll, '375px 寬無橫向捲動')
            page2.screenshot(path=os.path.join(SHOTS, 'home-375.png'), full_page=True)
            ctx2.close()

            browser.close()

        check(mock.leaked == [], '真實網路零流出（未被 mock 的 script.google.com 請求：%s）' % mock.leaked)
    finally:
        httpd.shutdown()
    finish()


if __name__ == '__main__':
    main()
