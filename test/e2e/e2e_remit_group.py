#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e：匯款清單「彙整方式」（付款日／單位／對象／月份，2026-12-31）。全部假名、全程 mock、零真實網路。

1280 與 390 各跑一次：預設付款日分段不變 → 切單位／對象／月份的段頭與小計 → 搭配搜尋、單位下拉 → 「全部」分頁把待出帳與已匯款分開寫
→ 切換不重讀、摘要四格不變 → 沒有橫向捲軸。
截圖存 REMIT_GROUP_SHOTS。
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import MockBackend, check, finish, login, start_server

from playwright.sync_api import sync_playwright

PORT = 8837
SHOT_DIR = os.environ.get('REMIT_GROUP_SHOTS') or '/private/tmp/claude-501/s/179745833070/scratchpad/remitgrp-shots'
LONG = '丙地區非常非常長的範例冷凍食品原物料供應股份有限公司測試分公司'


def mk(id_, unit, unit_name, payee, date, amount, state='pending'):
    r = {'id': id_, 'rev': 1, 'type': 'unitpay', 'type_name': '單位請款', 'unit': unit, 'unit_name': unit_name, 'payee': payee, 'vendor_name': payee,
         'date': date, 'date_label': '希望付款日', 'desc': '假款項' + id_, 'category': '雜支', 'amount': amount, 'state': state,
         'bank': None, 'self_pay': False, 'accountants': [], 'mine': False, 'own': False}
    if state == 'paid':
        r['paid'] = {'date': '2026-12-22', 'by_name': '王會計'}
    return r


ROWS = [
    mk('A1', 'u-a', '測試甲店', '王小明', '2026-12-20', 1000),
    mk('A2', 'u-a', '測試甲店', '甲水電行', '2026-12-25', 2000),
    mk('A3', 'u-a', '測試甲店', '甲水電行', '2026-11-05', 3000),
    mk('B1', 'u-b', '測試乙店', LONG, '2026-12-10', 9000),
    mk('P1', 'u-a', '測試甲店', '甲水電行', '2026-12-01', 500, 'paid'),
    mk('P2', 'u-a', '測試甲店', '王小明', '2026-10-31', 700, 'paid'),
]


class GroupMock(MockBackend):
    list_calls = 0

    def apv_action(self, action, payload, token=''):
        if action == 'apvRemitList':
            self.list_calls += 1
            n = sum(1 for r in ROWS if r['state'] == 'pending')
            return {'ok': True, 'data': {'rows': ROWS, 'summary': {'pending': n, 'paid': len(ROWS) - n}, 'can_add': True, 'today': '2026-12-23', 'month': '2026-12'}}
        return super().apv_action(action, payload, token)


def segs(page):
    return [''.join(t.split()) for t in page.locator('[data-role="remit-seg"]').all_text_contents()]


def want(*texts):
    return [''.join(t.split()) for t in texts]


def group(page, key):
    page.click('[data-role="group-by"] [data-group="%s"]' % key)
    page.wait_for_selector('[data-group="%s"][aria-pressed="true"]' % key)


def kpis(page):
    return page.inner_text('[data-role="kpis"]')


def no_hscroll(page, label):
    w = page.evaluate('[document.documentElement.scrollWidth, window.innerWidth]')
    check(w[0] <= w[1], '%s：沒有橫向捲軸（%d ≤ %d）' % (label, w[0], w[1]))


def shot(page, name):
    os.makedirs(SHOT_DIR, exist_ok=True)
    page.screenshot(path=os.path.join(SHOT_DIR, name + '.png'), full_page=True)


def run(browser, base, width, height):
    tag = str(width)
    mock = GroupMock(base)
    ctx = browser.new_context(viewport={'width': width, 'height': height})
    page = ctx.new_page()
    mock.install(page)
    login(page, base, 'admin')
    if width <= 860:
        page.wait_for_selector('[data-role="m-tabs"]', timeout=10000)
    page.evaluate("location.hash = '#/remit/list'")
    page.wait_for_selector('[data-role="remit-row"]', timeout=10000)
    page.select_option('#remit-unit', 'u-a')

    # 預設＝付款日分段（跟改版前一樣）
    check(page.locator('[data-group="date"]').get_attribute('aria-pressed') == 'true', tag + '：預設彙整方式是付款日')
    default = segs(page)
    check(default == want('已過付款日 2 筆・合計 4,000 元', '本週 1 筆・合計 2,000 元'), '%s：預設仍是付款日分段：%s' % (tag, default))
    before, calls = kpis(page), mock.list_calls
    shot(page, tag + '-date')

    group(page, 'unit')
    check(segs(page) == want('測試甲店・3 筆・共 6,000 元'), '%s：單位彙整（下拉選甲店）：%s' % (tag, segs(page)))
    page.select_option('#remit-unit', 'u-b')
    check(segs(page) == want('測試乙店・1 筆・共 9,000 元'), '%s：單位下拉換乙店，小計跟著變、彙整方式保留：%s' % (tag, segs(page)))
    group(page, 'payee')
    check(segs(page) == want(LONG + '・1 筆・共 9,000 元'), '%s：很長的對象名當段名' % tag)
    no_hscroll(page, tag + '：長段名')
    page.select_option('#remit-unit', 'u-a')
    check(segs(page) == want('王小明・1 筆・共 1,000 元', '甲水電行・2 筆・共 5,000 元'), '%s：對象彙整（依名稱排序）：%s' % (tag, segs(page)))
    check(page.locator('[data-role="remit-row"]').evaluate_all('els => els.map(e => e.dataset.id)') == ['A1', 'A2', 'A3'], tag + '：段內順序沿用原本的')
    shot(page, tag + '-payee')

    group(page, 'month')
    check(segs(page) == want('2026 年 12 月・2 筆・共 3,000 元', '2026 年 11 月・1 筆・共 3,000 元'), '%s：月份彙整（新的在上）：%s' % (tag, segs(page)))
    check('待出帳 3 筆，合計 6,000 元' in page.inner_text('[data-role="sum"]'), tag + '：合計文字不變，各段加總＝合計')
    check(kpis(page) == before, tag + '：摘要四格不變')
    check(mock.list_calls == calls, '%s：切換彙整方式不重新讀資料（%d → %d）' % (tag, calls, mock.list_calls))

    page.fill('#remit-q', '水電')
    check(segs(page) == want('2026 年 12 月・1 筆・共 2,000 元', '2026 年 11 月・1 筆・共 3,000 元'), '%s：搭配搜尋：%s' % (tag, segs(page)))
    check('待出帳 2 筆，合計 5,000 元' in page.inner_text('[data-role="sum"]'), tag + '：搜尋後合計跟段落一致')
    page.fill('#remit-q', '')

    page.click('.rmx-segb[data-state="all"]')
    page.wait_for_selector('[data-role="remit-row"][data-state="paid"]')
    group(page, 'payee')
    check(segs(page) == want('王小明・待出帳 1 筆 1,000 元・已匯款 1 筆 700 元', '甲水電行・待出帳 2 筆 5,000 元・已匯款 1 筆 500 元'),
          '%s：「全部」分頁待出帳與已匯款分開寫：%s' % (tag, segs(page)))
    shot(page, tag + '-all-payee')
    group(page, 'month')
    check(segs(page)[-1] == want('2026 年 10 月・1 筆・共 700 元')[0], '%s：整段都是已匯款只寫一個數字：%s' % (tag, segs(page)))

    for key in ('date', 'unit', 'payee', 'month'):
        group(page, key)
        no_hscroll(page, '%s：%s' % (tag, key))
    group(page, 'date')
    page.click('.rmx-segb[data-state="pending"]')
    page.wait_for_selector('[data-role="remit-row"][data-state="paid"]', state='detached')
    check(segs(page) == default, '%s：切回付款日、待出帳，跟一開始一樣：%s' % (tag, segs(page)))
    check(mock.leaked == [], '%s：沒有請求流到真後端 %s' % (tag, mock.leaked))
    ctx.close()


def main():
    httpd, base = start_server(PORT)
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            for width, height in ((1280, 900), (390, 844)):
                run(browser, base, width, height)
            browser.close()
    finally:
        httpd.shutdown()
    finish()


if __name__ == '__main__':
    main()
