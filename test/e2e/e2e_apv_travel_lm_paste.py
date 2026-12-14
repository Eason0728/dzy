#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e：差旅設定「一次貼上多筆地標」。全部假名稱假座標、全程 mock、零真實網路（沿用 e2e_apv_travel_front 的 TravelMock）。
貼 35 筆 → 加入清單 → 儲存 → 確認框列 35 筆新增 → 假後端收到 35 筆且名稱座標逐筆相同；另驗：壞行整批不加、375 寬無橫向捲動。
截圖存 LM_SHOTS（預設 <系統暫存>/lm-paste-shots）。"""
import json
import os
import random
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e2e_apv_travel_front as base_e2e
from e2e_apv_travel_front import TravelMock, tcalls
from common import check, finish, login, start_server
from playwright.sync_api import sync_playwright

PORT = int(os.environ.get('E2E_PORT') or random.randint(41000, 49000))
SHOT_DIR = os.environ.get('LM_SHOTS') or os.path.join(tempfile.gettempdir(), 'lm-paste-shots')
os.makedirs(SHOT_DIR, exist_ok=True)

# 35 筆假地標：名稱含空格、HTML 字元；座標 24.xxxx／120.xxxx
ROWS = []
for i in range(1, 36):
    nm = '測試地標%d' % i
    if i == 5:
        nm = '測試 地標 5'
    if i == 6:
        nm = '<b>測試</b>&"地標6'
    ROWS.append((nm, '%.4f' % (24.0 + i / 100.0), '%.4f' % (120.0 + i / 100.0)))
SEPS = [',', '，', '\t']
LINES = []
for i, (n, la, ln) in enumerate(ROWS):
    s = SEPS[i % 3]
    LINES.append(('  ' if i == 10 else '') + n + s + la + s + ln)
    if i in (7, 20):
        LINES.append('   ')          # 空白行
TEXT = '\n'.join(LINES)


def no_hscroll(pg):
    return pg.evaluate("() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1 && document.body.scrollWidth <= document.body.clientWidth + 1")


def main():
    httpd, base = start_server(PORT)
    mock = TravelMock(base)
    shots = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            ctx = browser.new_context(viewport={'width': 1280, 'height': 900})
            pg = ctx.new_page()
            mock.install_travel(pg)
            login(pg, base, 'admin')
            pg.wait_for_selector('[data-role="module-card"][data-module="approvals"]', timeout=10000)
            pg.click('[data-nav="approvals"]')
            pg.wait_for_selector('[data-role="view-nav"] .nav-item')
            pg.locator('[data-role="view-nav"] .nav-item', has_text='差旅設定').first.click()
            pg.wait_for_selector('#lm-paste')
            pg.set_viewport_size({'width': 375, 'height': 800})   # 桌機版才找得到模組卡，進到設定頁後縮成 375 寬
            pg.wait_for_timeout(300)
            check(no_hscroll(pg), '375 寬：載入後沒有橫向捲動')

            # 先做一個其他未存編輯
            pg.fill('#tc-rate', '5')
            # 壞行：整批不加
            bad = ROWS[0][0] + ',24.5,120.5\n壞行甲,121.5,24.5\n某廠商,24.5,120.5'
            pg.fill('#lm-paste', bad)
            pg.click('[data-act="lm-paste-add"]')
            msg = pg.inner_text('[data-role="lm-paste-msg"]')
            check('整批沒有加入' in msg and '第 2 行' in msg and '填反' in msg and '第 3 行' in msg and '已經有了' in msg, '壞行：指出第 2、3 行與原因：%s' % msg.replace('\n', ' | '))
            check(pg.locator('[data-role="lm-row"]').count() == 2 and pg.input_value('#lm-paste') == bad, '壞行：清單仍 2 筆、文字保留')
            check(pg.input_value('#tc-rate') == '5', '壞行：其他未存編輯（費率 5）還在')
            check(no_hscroll(pg), '375 寬：錯誤訊息出現後沒有橫向捲動')

            # 35 筆
            pg.fill('#lm-paste', TEXT)
            pg.evaluate("() => document.querySelector('#lm-paste').scrollIntoView({block:'start'})")
            f0 = os.path.join(SHOT_DIR, 'lm-paste-1-before-add-375.png')
            pg.screenshot(path=f0, full_page=False)
            shots.append(f0)
            pg.click('[data-act="lm-paste-add"]')
            pg.wait_for_function("() => document.querySelectorAll('[data-role=\"lm-row\"]').length === 37")
            check('已加入 35 筆，還沒儲存，請按最下面的儲存' in pg.inner_text('[data-role="lm-paste-msg"]'), '成功提示文字')
            check(pg.input_value('#tc-rate') == '5', '加入後費率未存編輯還在')
            check(not [c for c in tcalls(mock, 'apvTravelCfgSave')], '加入時沒有打存檔')
            check(pg.locator('[data-lm="on"]:checked').count() == 37, '新加的 35 筆都是啟用（連同原有 2 筆共 37 勾）')
            check(pg.locator('[data-role="lm-row"] [data-lm="name"]').nth(7).input_value() == '<b>測試</b>&"地標6', '含 HTML 字元的名稱在輸入欄位原樣顯示')
            check(pg.evaluate("() => !document.querySelector('[data-role=\"lm-list\"] b')"), '沒有被當成 HTML 解析')
            check(no_hscroll(pg), '375 寬：加入 35 筆後沒有橫向捲動')
            pg.evaluate("() => document.querySelector('[data-role=\"lm-paste-msg\"]').scrollIntoView({block:'center'})")
            f1 = os.path.join(SHOT_DIR, 'lm-paste-1b-after-add-375.png')
            pg.screenshot(path=f1, full_page=False)
            shots.append(f1)

            # 儲存 → 確認框
            pg.click('[data-act="save"]')
            pg.wait_for_selector('[data-role="tcfg-diff"]')
            diff = pg.inner_text('[data-role="tcfg-diff"]')
            added = [l for l in diff.split('\n') if l.startswith('新增地標：')]
            check(len(added) == 35, '確認框列出 35 筆新增地標（實際 %d 行）' % len(added))
            check('每公里費率：4.5 元 → 5 元' in diff, '確認框也列出費率變更（其他未存編輯沒丟）')
            check(no_hscroll(pg), '375 寬：確認框開著沒有橫向捲動')
            f2 = os.path.join(SHOT_DIR, 'lm-paste-2-confirm-375.png')
            pg.screenshot(path=f2, full_page=False)
            shots.append(f2)
            pg.locator('.dialog-actions .btn', has_text='確定儲存').click()
            pg.wait_for_function("() => document.querySelectorAll('[data-role=\"lm-row\"]').length === 37 && document.querySelector('[data-role=\"tcfg-log\"]')", timeout=8000)

            sv = tcalls(mock, 'apvTravelCfgSave')
            check(len(sv) == 1, '假後端只收到 1 次存檔')
            lms = sv[0][1]['cfg']['landmarks']
            check(len(lms) == 37, '假後端收到 37 筆地標（原 2＋新 35）：%d' % len(lms))
            new = lms[2:]
            same = len(new) == 35 and all(n['name'] == r[0] and n['lat'] == float(r[1]) and n['lng'] == float(r[2]) and n['on'] is True for n, r in zip(new, ROWS))
            check(same, '35 筆名稱座標逐筆相同（含空格、HTML 字元、三種分隔、空白行略過）')
            check(sv[0][1]['expected_ver'] == 1 and sv[0][1]['cfg']['rate_c'] == 500, '存檔帶 expected_ver，費率同時更新')
            check(not mock.leaked, '沒有請求漏出 mock：%s' % mock.leaked)
            browser.close()
    finally:
        httpd.shutdown()
    print('截圖：')
    for s in shots:
        print('  ' + s)
    finish()


if __name__ == '__main__':
    main()
