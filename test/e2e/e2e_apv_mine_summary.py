#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e：我的單「月份彙整」（月份×單位，2026-12-31）。全部假名、全程 mock、零真實網路。

① 1280：預設展開；格子與總計對得上 mock（作廢不算、台北 12/1 凌晨算 12 月、歸屬單位另一欄）→ 種類篩選跟著變、不被收起
   → 點「作廢」整張表不顯示 → 「待我簽」沒有這張表。
② 手機 390：預設收起；點開後搜尋重畫不會又收起；欄多時框內橫向捲、整頁不撐寬。
截圖存 APV_MS_SHOTS（預設系統暫存資料夾的 shots-apv-mine-summary，不進 repo）。
"""
import datetime
import os
import random
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import apv_mock
from common import MockBackend, check, finish, login, start_server
from apv_list_helpers import wait_list

from playwright.sync_api import sync_playwright

PORT = int(os.environ.get('E2E_PORT') or random.randint(41000, 49000))
SHOT_DIR = os.environ.get('APV_MS_SHOTS') or os.path.join(tempfile.gettempdir(), 'shots-apv-mine-summary')
BOX = '[data-role="apv-month-summary"]'
TOTAL = BOX + ' [data-role="apv-ms-total"]'


def ms(month, day, hour=4):
    return int(datetime.datetime(2026, month, day, hour, tzinfo=datetime.timezone.utc).timestamp() * 1000)


def mine_form(n, type_, amount, at, status='done', cost=None):
    f = {'id': 'APV-261201-%03d' % n, 'type': type_, 'status': status, 'rev': 1, 'step': None,
         'sender': {'emp': 'DZY903', 'name': '測試主管', 'unit_name': '測試光復店'}, 'amount': amount,
         'body': {'desc': '測試事由%d' % n, 'amount': amount, 'category': 'misc'}, 'files': [], 'route': apv_mock._route('head', '測試店長'),
         'handler_dept': 'fin', 'created_at': at, 'updated_at': at, 'stuck': False}
    if status == 'rejected':
        f['reject_note'] = {'note': '收據看不清楚', 'by': '測試店長'}
    if cost:
        f['cost_unit'] = {'unit': cost, 'unit_name': cost, 'brand_name': '測試品牌甲'}
    return f


FORMS = [
    mine_form(1, 'advance', 8600, ms(12, 15)),
    mine_form(2, 'unitpay', 400, ms(12, 16), status='rejected'),
    mine_form(3, 'advance', 300, ms(12, 17), cost='測試北屯店'),
    mine_form(4, 'advance', 1200, ms(11, 10), cost='測試北屯店'),
    mine_form(5, 'unitpay', 999, ms(12, 18), status='voided'),
    mine_form(6, 'unitpay', 100, ms(11, 30, 16)),   # 台北 12/01 00:00
    mine_form(7, 'advance', 50, ms(11, 11), cost='測試西屯中央廚房旗艦店'),
    mine_form(8, 'advance', 60, ms(11, 12), cost='測試南屯向上路口門市'),
]


class MineMock(MockBackend):
    def __init__(self, base):
        super().__init__(base)
        st = apv_mock.new_state()
        st['forms'] = [dict(f) for f in FORMS]
        self.apv_state = st


def shot(page, name):
    os.makedirs(SHOT_DIR, exist_ok=True)
    page.screenshot(path=os.path.join(SHOT_DIR, name + '.png'), full_page=True)


def flat(loc):
    return ' '.join(loc.inner_text().split())


def goto(page, scope):
    page.evaluate("location.hash = '#/approvals/%s'" % scope)
    wait_list(page, scope)


def is_open(page):
    return page.locator(BOX).evaluate('e => e.open')


def main():
    httpd, base = start_server(PORT)
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            for width, height in ((1280, 900), (390, 844)):
                mock = MineMock(base)
                page = browser.new_context(viewport={'width': width, 'height': height}).new_page()
                mock.install(page)
                login(page, base, 'admin')
                page.wait_for_selector('[data-role="m-tabs"]' if width <= 860 else '[data-role="module-card"][data-module="approvals"]', timeout=10000)
                goto(page, 'mine')
                page.wait_for_selector(BOX)
                if width > 860:
                    check(is_open(page), '1280：預設展開')
                    total = flat(page.locator(TOTAL))
                    check('7 張 10,710 元 其中退回 1 張' in total,'★總計＝7 張 10,710 元（作廢不算）、退回 1 張：%s' % total)
                    dec = flat(page.locator(BOX + ' [data-month="2026-12"]'))
                    check('3 張 9,100 元 其中退回 1 張' in dec and '4 張 9,400 元' in dec, '★12 月：光復店 3 張 9,100（含台北 12/1 凌晨那張）、月合計 4 張 9,400：%s' % dec)
                    head = flat(page.locator(BOX + ' thead'))
                    check('測試北屯店' in head and '測試光復店' in head and '測試品牌甲' not in head, '★歸屬單位另成一欄（欄名只有單位名稱）：%s' % head)
                    months = page.locator(BOX + ' tbody tr[data-month]').evaluate_all('els => els.map(e => e.dataset.month)')
                    check(months == ['2026-12', '2026-11'], '★月份列由新到舊：%s' % months)
                    col = page.locator(BOX + ' thead th').all_inner_texts().index('測試北屯店')
                    unit_total = flat(page.locator(TOTAL + ' > *').nth(col))
                    check(unit_total == '2 張 1,500 元', '★北屯店欄合計＝2 張 1,500 元：%s' % unit_total)
                    shot(page, 'mine-summary-1280')
                    page.select_option('#apl-type', 'advance')
                    total = flat(page.locator(TOTAL))
                    check('5 張 10,210 元' in total and is_open(page), '★種類篩「個人代墊」：表跟著變、仍展開：%s' % total)
                    page.select_option('#apl-type', '')
                    page.click('[data-s="voided"]')
                    page.wait_for_selector(BOX, state='hidden', timeout=8000)
                    check(not page.locator(BOX).is_visible(), '★只剩作廢的單：整張表不顯示')
                    page.click('[data-s=""]')
                    page.wait_for_selector(BOX, state='visible', timeout=8000)
                    goto(page, 'sign')
                    check(page.locator(BOX).count() == 0, '★待我簽沒有這張表')
                    goto(page, 'all')
                    check(page.locator(BOX).count() == 0, '★全部單據沒有這張表')
                else:
                    check(not is_open(page), '★390：預設收起')
                    page.click(BOX + ' > summary')
                    page.fill('#apl-q', '測試主管')   # 搜送件人（事由是捲到才讀，不能拿來搜）
                    check(is_open(page), '390：點開後搜尋重畫，仍展開')
                    wrap = page.locator(BOX + ' .table-wrap').evaluate('e => [e.scrollWidth, e.clientWidth]')
                    check(wrap[0] > wrap[1], '390：欄多時框內可橫向捲：%s' % wrap)
                    over = page.evaluate('[document.documentElement.scrollWidth, document.documentElement.clientWidth]')
                    check(over[0] <= over[1], '★390：整頁沒有橫向溢出：%s' % over)
                    shot(page, 'mine-summary-390')
                check(not mock.leaked, '沒有請求漏出 mock：%s' % mock.leaked)
            browser.close()
    finally:
        httpd.shutdown()
    finish()


if __name__ == '__main__':
    main()
