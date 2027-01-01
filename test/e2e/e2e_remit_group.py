#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e：匯款清單「彙整方式」（付款日／單位／對象／月份，2026-12-31）。全部假名、全程 mock、零真實網路。

1280 與 390 各跑一次：預設付款日分段不變 → 「單位」出現各單位小計區、點另一個單位下拉與清單跟著換 → 切對象／月份的段頭與小計
→ 搭配搜尋、單位下拉 → 「全部」分頁把待出帳與已匯款分開寫 → 切換不重讀、摘要四格不變 → 沒有橫向捲軸。
另用 30 個單位各跑一次：390 的小計區不超過半個視窗、自己捲、選到的那列看得見；1280 的小計區是多欄。
截圖存 REMIT_GROUP_SHOTS（預設系統暫存資料夾的 remitgrp-shots，不進 repo）。
"""
import base64
import json
import os
import re
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import apv_mock
from apv_list_helpers import open_row
from common import MockBackend, check, finish, login, start_server
from e2e_remit_recur import Bridge   # 匯入時一併登記 remitacct 帳號
import common

for _n, _u, _name in (('upsender', 'u901', '測試甲'), ('upboss', 'u903', '測試丙'), ('upfin', 'u912', '測試丑')):
    common.USERS[_n] = {'password': 'e2e-' + _n, 'user': {'id': _u, 'name': _name, 'role': 'staff', 'node': ''}, 'perms': ['platform.self']}

from playwright.sync_api import sync_playwright

PORT = 8837
SHOT_DIR = os.environ.get('REMIT_GROUP_SHOTS') or os.path.join(tempfile.gettempdir(), 'remitgrp-shots')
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


MANY = [mk('U%02d' % i, 'z-%02d' % i, '測試第%02d店' % i, '甲水電行', '2026-12-20', 100 + i) for i in range(1, 31)]


class GroupMock(MockBackend):
    list_calls = 0
    rows = ROWS

    def apv_action(self, action, payload, token=''):
        if action == 'apvRemitList':
            self.list_calls += 1
            n = sum(1 for r in self.rows if r['state'] == 'pending')
            return {'ok': True, 'data': {'rows': self.rows, 'summary': {'pending': n, 'paid': len(self.rows) - n}, 'can_add': True, 'today': '2026-12-23', 'month': '2026-12'}}
        return super().apv_action(action, payload, token)


def segs(page):
    return [''.join(t.split()) for t in page.locator('[data-role="remit-seg"]').all_text_contents()]


def want(*texts):
    return [''.join(t.split()) for t in texts]


def sums(page):
    return [''.join(t.split()) for t in page.locator('[data-role="unit-summary"] [data-usum]').all_text_contents()]


def ids(page):
    return page.locator('[data-role="remit-row"]').evaluate_all('els => els.map(e => e.dataset.id)')


def group(page, key):
    # 2027-01-02 重新設計：彙整方式是下拉；手機收在「篩選」裡
    if not page.is_visible('#remit-group'):
        page.click('[data-role="filter-toggle"]')
    page.select_option('#remit-group', key)
    check(page.input_value('#remit-group') == key, '彙整方式下拉停在 ' + key)


def hero(page):
    """待出帳分頁（沒搜尋）的合計＝上面的大字"""
    return page.inner_text('[data-role="kpi-pending"] .rmx-v') + '/' + page.inner_text('[data-role="kpi-pending"] .rmx-s').split('筆')[0].strip()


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
    check(page.input_value('#remit-group') == 'date', tag + '：預設彙整方式是付款日')
    default = segs(page)
    check(default == want('已過付款日 2 筆 4,000', '本週 1 筆 2,000'), '%s：預設仍是付款日分段：%s' % (tag, default))
    before, calls = kpis(page), mock.list_calls
    shot(page, tag + '-date')

    group(page, 'unit')
    both = want('測試乙店・1 筆・共 9,000 元', '測試甲店・3 筆・共 6,000 元')   # 順序同下拉（筆畫：乙在甲前）
    check(sums(page) == both, '%s：各單位小計（不套單位下拉）：%s' % (tag, sums(page)))
    opts = [t.split('｜')[0] for t in page.locator('#remit-unit option').all_inner_texts()]
    check([t.split('・')[0] for t in page.locator('[data-usum]').all_inner_texts()] == opts, '%s：小計列的順序與名稱＝「單位」下拉：%s' % (tag, opts))
    check(page.locator('[data-usum="u-a"]').get_attribute('aria-pressed') == 'true' and page.locator('[data-usum="u-b"]').get_attribute('aria-pressed') == 'false', tag + '：目前選的單位有標示')
    check(segs(page) == default and ids(page) == ['A1', 'A3', 'A2'], '%s：下面清單仍只列選到的單位、付款日分段：%s' % (tag, ids(page)))
    check(kpis(page) == before and hero(page) == '6,000/3' and page.locator('[data-role="sum"]').count() == 0, tag + '：四格與合計仍只算選到的單位')
    no_hscroll(page, tag + '：各單位小計')
    shot(page, tag + '-unit')
    page.click('[data-usum="u-b"]')
    check(page.input_value('#remit-unit') == 'u-b' and ids(page) == ['B1'], '%s：點乙店那列，下拉與清單跟著換：%s' % (tag, ids(page)))
    check(hero(page) == '9,000/1' and kpis(page) != before, tag + '：合計與四格跟著換')
    check(sums(page) == both and page.locator('[data-usum="u-b"]').get_attribute('aria-pressed') == 'true', tag + '：小計區不變、標示移到乙店')
    check(page.evaluate("localStorage.getItem('dzy.remit.unit')") == 'u-b', tag + '：選的單位有記住（同下拉）')
    page.fill('#remit-q', '水電')
    check(sums(page) == want('測試乙店・0 筆・共 0 元', '測試甲店・2 筆・共 5,000 元'), '%s：搜尋後小計跟著變、選到的單位 0 筆仍列：%s' % (tag, sums(page)))
    page.fill('#remit-q', '')
    page.focus('[data-usum="u-a"]')
    page.keyboard.press('Enter')
    check(page.input_value('#remit-unit') == 'u-a' and page.evaluate("document.activeElement.dataset.usum") == 'u-a', tag + '：鍵盤 Enter 切得過去、焦點留在那一列')
    check(mock.list_calls == calls, '%s：切「單位」與點小計列都不重新讀資料（%d → %d）' % (tag, calls, mock.list_calls))
    page.click('.rmx-segb[data-state="all"]')
    page.wait_for_selector('[data-role="remit-row"][data-state="paid"]')
    check(sums(page) == want('測試乙店・1 筆・共 9,000 元', '測試甲店・待出帳 3 筆 6,000 元・已匯款 2 筆 1,200 元'), '%s：「全部」分頁各單位小計分開寫：%s' % (tag, sums(page)))
    page.click('.rmx-segb[data-state="pending"]')
    page.wait_for_selector('[data-role="remit-row"][data-state="paid"]', state='detached')
    page.wait_for_timeout(800)   # 切分頁本來就會重讀，等它讀完再記次數
    calls = mock.list_calls
    page.select_option('#remit-unit', 'u-b')
    group(page, 'payee')
    check(segs(page) == want(LONG + ' 1 筆 9,000'), '%s：很長的對象名當段名' % tag)
    no_hscroll(page, tag + '：長段名')
    page.select_option('#remit-unit', 'u-a')
    check(segs(page) == want('王小明 1 筆 1,000', '甲水電行 2 筆 5,000'), '%s：對象彙整（依名稱排序）：%s' % (tag, segs(page)))
    check(page.locator('[data-role="remit-row"]').evaluate_all('els => els.map(e => e.dataset.id)') == ['A1', 'A2', 'A3'], tag + '：段內順序沿用原本的')
    shot(page, tag + '-payee')

    group(page, 'month')
    check(segs(page) == want('2026 年 12 月 2 筆 3,000', '2026 年 11 月 1 筆 3,000'), '%s：月份彙整（新的在上）：%s' % (tag, segs(page)))
    check(hero(page) == '6,000/3', tag + '：合計不變，各段加總＝合計')
    check(kpis(page) == before, tag + '：摘要四格不變')
    check(mock.list_calls == calls, '%s：切換彙整方式不重新讀資料（%d → %d）' % (tag, calls, mock.list_calls))

    page.fill('#remit-q', '水電')
    check(segs(page) == want('2026 年 12 月 1 筆 2,000', '2026 年 11 月 1 筆 3,000'), '%s：搭配搜尋：%s' % (tag, segs(page)))
    check(page.inner_text('[data-role="sum"]') == '目前列出 2 筆，合計 5,000 元', tag + '：搜尋後寫目前列出的筆數合計')
    page.fill('#remit-q', '')

    page.click('.rmx-segb[data-state="all"]')
    page.wait_for_selector('[data-role="remit-row"][data-state="paid"]')
    group(page, 'payee')
    check(segs(page) == want('王小明 待出帳 1 筆 1,000 元・已匯款 1 筆 700 元', '甲水電行 待出帳 2 筆 5,000 元・已匯款 1 筆 500 元'),
          '%s：「全部」分頁待出帳與已匯款分開寫：%s' % (tag, segs(page)))
    shot(page, tag + '-all-payee')
    group(page, 'month')
    check(segs(page)[-1] == want('2026 年 10 月 1 筆 700')[0], '%s：整段都是已匯款只寫一個數字：%s' % (tag, segs(page)))

    for key in ('date', 'unit', 'payee', 'month'):
        group(page, key)
        no_hscroll(page, '%s：%s' % (tag, key))
    group(page, 'date')
    page.click('.rmx-segb[data-state="pending"]')
    page.wait_for_selector('[data-role="remit-row"][data-state="paid"]', state='detached')
    check(segs(page) == default, '%s：切回付款日、待出帳，跟一開始一樣：%s' % (tag, segs(page)))
    check(mock.leaked == [], '%s：沒有請求流到真後端 %s' % (tag, mock.leaked))
    ctx.close()


def run_many(browser, base, width, height):
    tag = '%d-30units' % width
    mock = GroupMock(base)
    mock.rows = MANY
    ctx = browser.new_context(viewport={'width': width, 'height': height})
    page = ctx.new_page()
    mock.install(page)
    login(page, base, 'admin')
    if width <= 860:
        page.wait_for_selector('[data-role="m-tabs"]', timeout=10000)
    page.evaluate("location.hash = '#/remit/list'")
    page.wait_for_selector('[data-role="remit-row"]', timeout=10000)
    group(page, 'unit')
    check(page.locator('[data-usum]').count() == 30, tag + '：30 個單位都列')

    def picked_visible():
        return page.evaluate('''() => { const box = document.querySelector('.rmx-usum-list'), row = box.querySelector('[aria-pressed="true"]');
          const a = box.getBoundingClientRect(), b = row.getBoundingClientRect(); return b.top >= a.top - 1 && b.bottom <= a.bottom + 1; }''')

    if width <= 860:
        h = page.locator('[data-role="unit-summary"]').bounding_box()['height']
        check(h <= height / 2, '%s：「各單位」區高度不超過視窗一半（%d ≤ %d）' % (tag, h, height / 2))
        top = page.evaluate("document.querySelector('[data-role=\"remit-seg\"]').getBoundingClientRect().top + window.scrollY")
        check(top < height * 2, '%s：清單第一段往下捲不超過一個視窗高就看得到（%d < %d）' % (tag, top, height * 2))
        page.evaluate('window.scrollTo(0, 0)')
        page.select_option('#remit-unit', 'z-30')
        check(picked_visible(), tag + '：下拉選最後一個單位，小計區捲到那一列')
        check(page.evaluate('window.scrollY') == 0, tag + '：捲的是小計區，整頁沒被捲走')
        page.click('[data-usum="z-29"]')
        check(picked_visible() and page.input_value('#remit-unit') == 'z-29', tag + '：點小計列重畫後，選到的那列仍看得見')
    else:
        tops = page.locator('[data-usum]').evaluate_all('els => els.map(e => Math.round(e.getBoundingClientRect().top))')
        check(len(tops) > len(set(tops)), '%s：小計區是多欄（30 列只占 %d 排）' % (tag, len(set(tops))))
    no_hscroll(page, tag)
    shot(page, tag)
    check(mock.leaked == [], '%s：沒有請求流到真後端 %s' % (tag, mock.leaked))
    ctx.close()


def run_unitpay_date(browser, base, width, height):
    """單位請款「費用日期」整段走一遍（2027-01-02）：送單 → 簽核明細 → 匯款清單。後端＝真的 .gs（remit_gas_bridge.mjs），資料全假。"""
    tag = '%d-unitpay-date' % width
    out = os.environ.get('UNITPAY_SHOTS') or SHOT_DIR
    os.makedirs(out, exist_ok=True)
    bridge = Bridge()

    def snap(page, name):
        page.screenshot(path=os.path.join(out, name + '.png'), full_page=True)

    class FlowMock(MockBackend):
        def apv_action(self, action, payload, token=''):
            return bridge.call((token or '').replace('e2e-token-', ''), action, payload)

        def dispatch(self, backend, body):
            if backend == 'svc' and self.last_url.endswith('apv-file-put'):
                bridge.p.stdin.write(json.dumps({'bridge': 'upload', 'who': 'upsender'}) + '\n')
                bridge.p.stdin.flush()
                return json.loads(bridge.p.stdout.readline())
            return super().dispatch(backend, body)

    def open_as(who, hash_, sel):
        mock = FlowMock(base)
        ctx = browser.new_context(viewport={'width': width, 'height': height})
        page = ctx.new_page()
        mock.install(page)
        login(page, base, who)
        if width <= 860:
            page.wait_for_selector('[data-role="m-tabs"]', timeout=10000)
        page.evaluate("location.hash = '%s'" % hash_)
        page.wait_for_selector(sel, timeout=10000)
        return mock, ctx, page

    try:
        mock, ctx, page = open_as('upsender', '#/approvals/submit', '[data-type="unitpay"]')
        page.click('[data-type="unitpay"]')
        page.wait_for_selector('#f-pdate')
        check(page.input_value('#f-date') == '', tag + '：費用日期不預設今天')
        a, b = page.locator('#f-date').bounding_box(), page.locator('#f-pdate').bounding_box()
        check((a['y'], a['x']) < (b['y'], b['x']), tag + '：費用日期在希望付款日前面')
        page.fill('#f-amount', '8600')
        page.fill('#f-pdate', '2026-12-25')
        page.fill('#f-vname', '範例冷凍行')
        page.fill('#f-desc', '示範冷藏櫃維修')
        page.set_input_files('[data-role="photo-file"]', files=[{'name': 'r.jpg', 'mimeType': 'image/jpeg', 'buffer': base64.b64decode(apv_mock.TINY_JPEG_B64)}])
        page.wait_for_selector('[data-role="photo-list"] img', timeout=10000)
        page.click('[data-act="send"]')
        page.wait_for_function("document.querySelector('[data-role=\\\"send-msg\\\"]').textContent === '請選費用日期'")
        check(not [c for c in bridge.calls if c[1] == 'apvSubmit'], tag + '：沒填費用日期，沒有送到後端')
        page.fill('#f-date', '2026-12-03')
        page.wait_for_timeout(700)
        no_hscroll(page, tag + '：送單表單')
        page.evaluate("document.querySelectorAll('[class*=\"toast\"]').forEach(x => x.remove())")
        snap(page, tag + '-1-form')
        page.click('[data-act="send"]')
        page.click('.modal button:has-text("確定送出"), [role="dialog"] button:has-text("確定送出")')
        page.wait_for_function("location.hash.indexOf('#/approvals/mine') === 0", timeout=10000)
        mine = bridge.call('upsender', 'apvMine', {})['data']
        fid = [f for f in (mine.get('forms') or mine.get('rows')) if f['type'] == 'unitpay' and f['amount'] == 8600 and f['status'] == 'signing'][-1]['id']
        check(bridge.call('admin', 'apvGet', {'id': fid})['data']['form']['body']['spend_date'] == '2026-12-03', tag + '：後端存了費用日期')
        check(mock.leaked == [], '%s：送單沒有請求流到真後端 %s' % (tag, mock.leaked))
        ctx.close()

        mock, ctx, page = open_as('upboss', '#/approvals/sign', '[data-id="%s"]' % fid)
        pn = open_row(page, fid)
        text = ''.join(pn.inner_text().split())
        check('費用日期2026-12-03' in text and text.index('費用日期') < text.index('希望付款日'), tag + '：簽核明細看得到費用日期，在希望付款日前面')
        no_hscroll(page, tag + '：簽核明細')
        snap(page, tag + '-2-sign')
        ctx.close()

        for who in ('upboss', 'upfin'):
            f = bridge.call('admin', 'apvGet', {'id': fid})['data']['form']
            check(bridge.call(who, 'apvDecide', {'id': fid, 'rev': f['rev'], 'step': f['step'], 'decision': 'approve'})['ok'], '%s：%s 簽核通過' % (tag, who))

        mock, ctx, page = open_as('remitacct', '#/remit/list', '[data-role="remit-row"]')
        page.select_option('#remit-unit', 'mala-gf')
        tr = page.locator('[data-role="remit-row"][data-id="%s"]' % fid)
        tr.wait_for()
        if width <= 860:
            # 假資料是 2026 年；用真的今天跑，跨年後日期會帶年份
            check(re.search(r'費用 (2026/)?12/03・付款 (2026/)?12/25', tr.locator('.c-msub').inner_text()), tag + '：手機一列兩個日期都看得到：' + tr.locator('.c-msub').inner_text())
        else:
            check(tr.locator('.c-exp [title]').get_attribute('title') == '2026-12-03' and '12/03' in tr.locator('.c-exp').inner_text()
                  and tr.locator('.c-pay [title]').get_attribute('title') == '2026-12-25' and '12/25' in tr.locator('.c-pay').inner_text(), tag + '：匯款清單費用日期與付款日各在自己欄')
        no_hscroll(page, tag + '：匯款清單')
        tr.scroll_into_view_if_needed()
        snap(page, tag + '-3-remit')
        ctx.close()
    finally:
        bridge.close()


def main():
    httpd, base = start_server(PORT)
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            for width, height in ((1280, 900), (390, 844)):
                run(browser, base, width, height)
                run_many(browser, base, width, height)
                run_unitpay_date(browser, base, width, height)
            browser.close()
    finally:
        httpd.shutdown()
    finish()


if __name__ == '__main__':
    main()
