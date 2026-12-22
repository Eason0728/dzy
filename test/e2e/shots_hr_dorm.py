#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""宿舍合約改外觀截圖＋橫向捲動量測（2026-12-22）。全程 mock、示範資料（人名全是虛構），不碰真後端。

用法：python3 test/e2e/shots_hr_dorm.py <輸出資料夾> [埠]
  情境：有快到期／沒有快到期；寬度 1384、390、320；另拍「建立合約表單」「⋯ 選單」，每張量 scrollWidth <= innerWidth，結果寫 <輸出資料夾>/橫捲量測.txt。
  本機預覽（要在有螢幕的電腦上跑）：python3 test/e2e/shots_hr_dorm.py --serve [埠]
"""
import datetime
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import MockBackend, login, start_server

from playwright.sync_api import sync_playwright


def d(n):
    return (datetime.date.today() + datetime.timedelta(days=n)).isoformat()


def contract(i, name, room, bed, rent, start, end, status='在住', no=1, flag=''):
    disp = (room + ' ' + bed).strip()
    return {'contract_id': 'DEMO-C%03d' % i, 'name': name, 'room': room, 'bed': bed, 'room_bed_display': disp, 'rent': rent,
            'term_start': start, 'term_end': end, 'term_no': no, 'status': status, 'terminate_flag': flag,
            'signed_at': (start + ' 10:00') if status != '待簽' else '', 'md': ''}


def fill(mock, soon):
    far = d(41)
    rows = [
        contract(1, '示範甲', '三樓1號房', '雙人床位A', 3500, d(-140), far),
        contract(2, '示範乙', '三樓1號房', '雙人床位B', 1600, d(-140), far, flag='已標記終止'),
        contract(3, '示範丙', '二樓四人房', '1號床位', 2000, d(-100), d(200)),
        contract(4, '示範丁', '二樓單人房', '', 3500, d(-300), d(10) if soon else d(120)),
        contract(5, '示範戊', '二樓四人房', '2號床位', 1750, d(-30), d(300), status='待簽'),
        contract(6, '示範己', '二樓四人房', '3號床位', 1750, d(-400), d(-20), status='已退宿', no=2),
    ]
    mock.contracts = {c['contract_id']: c for c in rows}


def measure(page):
    return page.evaluate('() => [document.documentElement.scrollWidth, window.innerWidth]')


def main():
    if '--serve' in sys.argv:
        nums = [a for a in sys.argv[1:] if a.isdigit()]
        httpd, base = start_server(int(nums[0]) if nums else 8875)
        mock = MockBackend(base)
        fill(mock, True)
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=False)
            page = browser.new_context(viewport={'width': 1384, 'height': 900}).new_page()
            mock.install(page)
            login(page, base, 'admin', '?ui=new')
            page.goto(base + '/index.html?ui=new#/dorm')
            print('已開出瀏覽器視窗（假資料、已用示範帳號登入宿舍合約）；關掉視窗就結束。')
            page.wait_for_event('close', timeout=0)
        httpd.shutdown()
        return
    out = sys.argv[1]
    port = int(sys.argv[2]) if len(sys.argv) > 2 else 8876
    os.makedirs(out, exist_ok=True)
    httpd, base = start_server(port)
    lines = []
    bad = 0

    def shot(page, name, w, label):
        nonlocal bad
        page.wait_for_timeout(300)
        page.screenshot(path=os.path.join(out, '%s_%d.png' % (name, w)), full_page=True)
        sw, iw = measure(page)
        ok = sw <= iw
        bad += 0 if ok else 1
        lines.append('%s｜寬 %d｜scrollWidth=%d innerWidth=%d｜%s' % (label, w, sw, iw, '沒有橫向捲動' if ok else '有橫向捲動'))

    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for scen, soon in (('有快到期', True), ('沒有快到期', False)):
            mock = MockBackend(base)
            fill(mock, soon)
            for w in (1384, 390, 320):
                ctx = browser.new_context(viewport={'width': w, 'height': 900})
                page = ctx.new_page()
                mock.install(page)
                login(page, base, 'admin', '?ui=new')
                page.goto(base + '/index.html?ui=new#/dorm')
                page.wait_for_selector('[data-role="contract-row"]', timeout=15000)
                page.wait_for_timeout(500)
                if w == 1384 and soon:
                    lines.append('預設分頁｜%s｜分頁 %s' % (page.evaluate('() => location.hash'), ' / '.join(page.locator('[data-role="view-nav"] .nav-item').all_inner_texts())))
                shot(page, '合約清單_%s' % scen, w, '%s｜合約清單（在住）' % scen)
                page.click('[data-seg="all"]')
                shot(page, '合約清單_%s_全部' % scen, w, '%s｜合約清單（全部）' % scen)
                if soon:
                    page.click('[data-seg="active"]')
                    page.locator('[data-action="more"]:visible').first.click()
                    shot(page, '合約清單_更多選單', w, '更多選單打開')
                    page.keyboard.press('Escape')
                    page.click('[data-action="open-create"]:visible')
                    page.wait_for_selector('#dorm-create-name', timeout=15000)
                    page.select_option('#dorm-create-room', '二樓四人房')
                    shot(page, '建立合約表單', w, '建立合約表單')
                ctx.close()
        browser.close()
    httpd.shutdown()
    open(os.path.join(out, '橫捲量測.txt'), 'w').write('\n'.join(lines) + '\n')
    print('\n'.join(lines))
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
