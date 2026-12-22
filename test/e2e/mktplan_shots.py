#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""年度計畫截圖（真實管理系統外框＋假計畫資料）。用法：python3 test/e2e/mktplan_shots.py <輸出資料夾>
起本機測試後端（mktplan_backend.mjs，已初始化）＋靜態站台，用 Playwright 開真正的管理系統（左側選單、分頁列、手機底部四格），
行銷部同仁登入 → 灌一份虛構的 12 個月計畫 → 存：1-desktop-1280（電腦總表）、2-editing（編輯中）、3-phone-390（手機單月）、
3b-phone-390-full（手機整頁）、4-conflict（衝突並列）、5-print.pdf（列印 A4 橫式）。
資料全是虛構（前綴「假」）；輸出資料夾請放 repo 以外，截圖不要進 repo。"""
import os
import shutil
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mktplan_harness import Env, login, go, wait_table, cleanup, taipei_now, fake_cells, csv_text

from playwright.sync_api import sync_playwright

Y, M = taipei_now()


def quiet(page):
    """登入成功等提示訊息消失後再截圖（不要蓋住畫面）"""
    page.wait_for_function("()=>!document.querySelector('.toast-stack .toast')", timeout=15000)
    page.wait_for_timeout(200)


def main():
    out = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else 'mktplan-shots')
    os.makedirs(out, exist_ok=True)
    env = Env(port=int(os.environ.get('E2E_PORT', '8844')), backend_port=int(os.environ.get('E2E_BACKEND_PORT', '8845'))).start()
    try:
        tok = env.token('mkt')
        tok_b = env.token('mktHm')
        r = env.api('mktplanCreate', {'brand': 'mzt', 'year': Y}, tok)
        assert r.get('ok'), r
        pid = r['data']['plan']['plan_id']
        csv = csv_text(fake_cells(), bom=True)
        pv = env.api('mktplanImport', {'plan_id': pid, 'csv': csv, 'mode': 'preview'}, tok)
        assert pv.get('ok'), pv
        exp = [{'month': c['month'], 'kind': c['kind'], 'week': c['week'], 'ver': c['ver']} for c in pv['data']['changes']]
        cm = env.api('mktplanImport', {'plan_id': pid, 'csv': csv, 'mode': 'commit', 'expected': exp}, tok)
        assert cm.get('ok'), cm
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            ctx, page = env.new_page(browser, 1280, 900)
            login(env, page, 'mkt')
            go(env, page)
            wait_table(page)
            quiet(page)
            page.screenshot(path=os.path.join(out, '1b-desktop-1280-now.png'))   # 開啟時的樣子：已捲到本月
            page.evaluate('()=>window.scrollTo(0,0)')
            page.wait_for_timeout(300)
            page.screenshot(path=os.path.join(out, '1-desktop-1280.png'))
            # 編輯中：點一個有字的活動格
            key = '2|event|1'
            page.locator('[data-keep=mktplan] [data-k="%s"]' % key).click()
            ta = page.locator('[data-keep=mktplan] #mp-ta')
            ta.fill(ta.input_value() + '（改到一半，還沒存）')
            page.wait_for_timeout(200)
            page.screenshot(path=os.path.join(out, '2-editing.png'))
            # 衝突：另一位同事先存了同一格
            ck = env.cells(tok, pid)[key]
            env.api('mktplanCellSave', {'plan_id': pid, 'month': 2, 'kind': 'event', 'week': 1, 'text': '（假）同事剛剛改成這樣', 'expected_ver': ck['ver']}, tok_b)
            page.locator('[data-keep=mktplan] [data-a=save]').click()
            page.wait_for_selector('.dialog [data-role=mp-mine]')
            page.wait_for_timeout(200)
            page.screenshot(path=os.path.join(out, '4-conflict.png'))
            page.locator('.dialog button', has_text='保留目前內容').click()
            page.wait_for_selector('[data-keep=mktplan] #mp-ta', state='detached')
            # 列印（A4 橫式 PDF）
            page.evaluate('()=>{window.print=()=>{}}')
            page.locator('[data-keep=mktplan] [data-a=print]').click()
            page.emulate_media(media='print')
            page.pdf(path=os.path.join(out, '5-print.pdf'), prefer_css_page_size=True, print_background=True)
            page.emulate_media(media='screen')
            cleanup(page, env)
            ctx.close()
            # 手機
            ctx, page = env.new_page(browser, 390, 844, device_scale_factor=2, is_mobile=True, has_touch=True)
            login(env, page, 'mkt')
            go(env, page)
            wait_table(page)
            quiet(page)
            page.screenshot(path=os.path.join(out, '3-phone-390.png'))
            page.screenshot(path=os.path.join(out, '3b-phone-390-full.png'), full_page=True)
            cleanup(page, env)
            ctx.close()
            browser.close()
    finally:
        env.stop()
    print('已存到', out)
    for f in sorted(os.listdir(out)):
        print('  ', f)


if __name__ == '__main__':
    main()
