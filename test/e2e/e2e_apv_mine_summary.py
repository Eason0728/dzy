#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e：我的單「月份彙整」（月份×單位，2026-12-31）。全部假名、全程 mock、零真實網路。

① 1280：預設展開；格子與總計對得上 mock（作廢、退回、撤回不算、台北 12/1 凌晨算 12 月、歸屬單位「品牌・單位」另一欄），
   跟下面各月分段小計同數字、同單位名稱 → 月份／單位／種類／狀態／搜尋篩選跟著變、不被收起 → 「待我簽」沒有這張表。
② 手機 390：預設收起；點開後搜尋重畫不會又收起；各列等高、不計入改在表格下方一行（不用橫向捲）；欄多時框內橫向捲、整頁不撐寬（含 320／375、特大字）。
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
NOTE = '（另有作廢／退回／撤回 %d 張不計入）'
BEITUN = '測試品牌甲・測試北屯店'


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
                    total = flat(page.locator(TOTAL + ' > *').last)
                    check(total == '6 張 10,310 元 ' + NOTE % 2, '★總計＝6 張 10,310 元（作廢、退回不算）：%s' % total)
                    dec = page.locator(BOX + ' [data-month="2026-12"] > *').all_inner_texts()
                    dec = [' '.join(x.split()) for x in dec]
                    check('2 張 8,700 元' in dec and dec[-1] == '3 張 9,000 元 ' + NOTE % 2, '★12 月：光復店 2 張 8,700（含台北 12/1 凌晨那張）、月合計 3 張 9,000：%s' % dec)
                    sec = flat(page.locator('[data-role="apv-month-sec"][data-month="2026-12"]'))
                    check('3 張・小計 9,000 元' + NOTE % 2 in sec and '測試光復店 2 張 8,700 元' in sec and BEITUN + ' 1 張 300 元' in sec, '★跟下面 12 月分段同數字、同單位名稱：%s' % sec)
                    head = page.locator(BOX + ' thead th').all_inner_texts()
                    check(BEITUN in head and '測試光復店' in head, '★歸屬單位另成一欄（品牌・單位，同下面分段）：%s' % head)
                    months = page.locator(BOX + ' tbody tr[data-month]').evaluate_all('els => els.map(e => e.dataset.month)')
                    check(months == ['2026-12', '2026-11'], '★月份列由新到舊：%s' % months)
                    unit_total = flat(page.locator(TOTAL + ' > *').nth(head.index(BEITUN)))
                    check(unit_total == '2 張 1,500 元', '★北屯店欄合計＝2 張 1,500 元：%s' % unit_total)
                    line = page.locator(BOX + ' [data-role="apv-ms-excluded"]')
                    check(not line.is_visible() and page.locator(TOTAL + ' small').is_visible(), '★1280：加註在格子裡，表格下方那行不顯示')
                    shot(page, 'mine-summary-1280')
                    page.select_option('#apl-type', 'advance')
                    total = flat(page.locator(TOTAL + ' > *').last)
                    check(total == '5 張 10,210 元' and is_open(page), '★種類篩「個人代墊」：表跟著變、仍展開：%s' % total)
                    page.select_option('#apl-type', '')
                    page.select_option('#apl-month', '2026-11')
                    total = flat(page.locator(TOTAL + ' > *').last)
                    check(total == '3 張 1,310 元', '★月份下拉：表跟著變：%s' % total)
                    page.select_option('#apl-month', '')
                    page.select_option('#apl-unit', BEITUN)
                    total = flat(page.locator(TOTAL + ' > *').last)
                    check(total == '2 張 1,500 元' and page.locator(BOX + ' thead th').count() == 3, '★單位下拉：只剩那一欄：%s' % total)
                    page.select_option('#apl-unit', '')
                    page.fill('#apl-q', '沒有這種單')
                    page.wait_for_selector(BOX, state='hidden', timeout=8000)
                    check(not page.locator(BOX).is_visible(), '★篩到一張都沒有：整張表不顯示')
                    page.fill('#apl-q', '')
                    page.click('[data-s="voided"]')
                    page.wait_for_function("() => document.querySelectorAll('[data-role=\"apv-month-summary\"] tr[data-month]').length === 1")
                    total = flat(page.locator(TOTAL + ' > *').last)
                    check(total == '0 張 0 元 ' + NOTE % 1, '★狀態篩「作廢」：0 張 0 元＋加註：%s' % total)
                    page.click('[data-s=""]')
                    page.wait_for_function("() => document.querySelectorAll('[data-role=\"apv-month-summary\"] tr[data-month]').length === 2")
                    goto(page, 'sign')
                    check(page.locator(BOX).count() == 0, '★待我簽沒有這張表')
                    goto(page, 'all')
                    check(page.locator(BOX).count() == 0, '★全部單據沒有這張表')
                else:
                    check(not is_open(page), '★390：預設收起')
                    page.click(BOX + ' > summary')
                    page.fill('#apl-q', '測試主管')   # 搜送件人（事由是捲到才讀，不能拿來搜）
                    check(is_open(page), '390：點開後搜尋重畫，仍展開')
                    shown = page.locator(BOX + ' small').evaluate_all('els => els.filter(e => e.getClientRects().length).length')
                    check(shown == 0, '★390：格子裡的加註不顯示（還看得到 %d 個）' % shown)
                    heights = page.locator(BOX + ' tbody tr').evaluate_all('els => els.map(e => e.getBoundingClientRect().height)')
                    check(len(heights) == 3 and max(heights) - min(heights) <= 1, '★390：各月份列與合計列等高：%s' % heights)
                    line = page.locator(BOX + ' [data-role="apv-ms-excluded"]')
                    text = flat(line)
                    check(text == '不計入：2026-12 有 2 張（作廢、退回、撤回）', '★390：表格下方列出不計入張數：%s' % text)
                    at = line.bounding_box()
                    inside = line.evaluate('e => !e.closest(".table-wrap")')
                    check(inside and at['x'] >= 0 and at['x'] + at['width'] <= width, '★390：那一行在捲動框外、不用橫向捲就看得到：%s' % at)
                    wrap = page.locator(BOX + ' .table-wrap').evaluate('e => [e.scrollWidth, e.clientWidth]')
                    check(wrap[0] > wrap[1], '390：欄多時框內可橫向捲：%s' % wrap)
                    over = page.evaluate('[document.documentElement.scrollWidth, document.documentElement.clientWidth]')
                    check(over[0] <= over[1], '★390：整頁沒有橫向溢出：%s' % over)
                    shot(page, 'mine-summary-390')
                    for w in (375, 320):
                        page.set_viewport_size({'width': w, 'height': 700})
                        for fz in (1, 3):
                            page.evaluate("v => document.documentElement.setAttribute('data-fz', String(v))", fz)
                            page.wait_for_timeout(200)
                            over = page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')
                            check(over <= 0, '★%d 寬（字級 %d）表展開：整頁沒有橫向溢出（多 %s px）' % (w, fz, over))
                    shot(page, 'mine-summary-320-xl')
                check(not mock.leaked, '沒有請求漏出 mock：%s' % mock.leaked)
            browser.close()
    finally:
        httpd.shutdown()
    finish()


if __name__ == '__main__':
    main()
