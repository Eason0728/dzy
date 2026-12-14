#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e：個人代墊「自訂類別」＋說明文字（2026-12-15）。全部假名、全程 mock、零真實網路。

後端是假回應（形狀照 docs/approvals/api.md；規則正本在 apps-script/platform/Approvals.gs，由 node 測試 test/apv-adv-custom-cat.test.mjs 驗）。
① 店長 1280：說明文字已改 → 下拉六項＋「＋ 新增自訂類別」→ 選了才出現名稱框 → 沒填名稱擋下 → 填名稱送出（category=other＋category_note）
   → 下次下拉看得到記住的名稱（六項之後、新增之前）→ 選到記住的項目有「從選單移除」→ 移除只影響本機選單 → 單位請款沒有自訂選項、送出不帶 category_note。
② 草稿帶回自訂名稱；改回既有類別送出時沒有 category_note；退回再送帶回自訂名稱；我的單展開看得到自訂名稱（含 HTML 跳脫）。
③ localStorage 寫不進去也能照常送單。
④ 手機 375：送單（選了自訂）、退回再送沒有橫向捲動。
截圖存 APV_CAT_SHOTS（預設 scratchpad/shots，不進 repo）。
"""
import json
import os
import random
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import apv_mock
from common import MockBackend, check, finish, login, open_module, start_server

from playwright.sync_api import sync_playwright

PORT = int(os.environ.get('E2E_PORT') or random.randint(41000, 49000))
SHOT_DIR = os.environ.get('APV_CAT_SHOTS') or '/private/tmp/claude-501/-Users-dingzhaoyuan/11f8a1b7-bb7e-4bc9-b4e1-aec0f8cc5701/scratchpad/shots'
TINY_JPEG = __import__('base64').b64decode(apv_mock.TINY_JPEG_B64)
NOW = apv_mock.NOW
SENDER = apv_mock.SENDER
EXTERNAL = re.compile(r'^https?://(?!127\.0\.0\.1)')
CATS = ['設備維修', '食材臨時採購', '雜支', '交通', '文具耗材', '其他']
XSS = '<b onclick=1>"&'


class CatMock(MockBackend):
    def __init__(self, base):
        super().__init__(base)
        self.apv_state = apv_mock.new_state()
        st = self.apv_state
        # 被退回、帶自訂類別的個人代墊（退回再送要帶回名稱）＋一張含 HTML 的自訂名稱（驗跳脫）
        for fid, note, status in (('APV-261217-950', '加班餐費', 'rejected'), ('APV-261217-951', XSS, 'handling')):
            st['forms'].append({
                'id': fid, 'type': 'advance', 'status': status, 'rev': 1, 'step': None, 'sender': SENDER, 'amount': 800,
                'body': {'spend_date': '2026-12-10', 'category': 'other', 'category_note': note, 'amount': 800, 'desc': '加班晚餐', 'payee': 'self'},
                'files': [{'id': 'F950', 'kind': 'receipt', 'bytes': 70000}], 'route': apv_mock._route('head', '測試店長'), 'handler_dept': 'fin',
                'created_at': NOW - 3 * apv_mock.HOUR, 'updated_at': NOW - 2 * apv_mock.HOUR, 'stuck': False})
        st['events']['APV-261217-950'] = [{'at': NOW - apv_mock.HOUR, 'rev': 1, 'actor': {'emp': 'DZY902', 'name': '測試店長'}, 'action': 'reject', 'note': '請補收據'}]

    def apv_action(self, action, payload, token=''):
        if action == 'apvSubmit' and payload.get('type') in ('advance', 'unitpay'):
            b = payload.get('body') or {}
            ids = ['repair', 'food', 'misc', 'transport', 'supplies', 'other']
            # 同後端驗證：類別只能是六項；category_note 只有個人代墊＋other
            if b.get('category') not in ids or ('category_note' in b and (payload['type'] != 'advance' or b['category'] != 'other')):
                return {'ok': False, 'error': 'bad_request', 'data': {'message': '假後端：類別或 category_note 不合法'}}
        return super().apv_action(action, payload, token)


def shot(page, name):
    os.makedirs(SHOT_DIR, exist_ok=True)
    hide = page.add_style_tag(content='[class*="toast"]{visibility:hidden!important}')
    page.screenshot(path=os.path.join(SHOT_DIR, name + '.png'), full_page=False)
    hide.evaluate('(e) => e.remove()')


def calls(mock, action):
    return [c for c in mock.apv_state['calls'] if c[0] == action]


def overflow(page):
    return page.evaluate('document.documentElement.scrollWidth')


def dlg(page, label):
    page.locator('.dialog-actions .btn', has_text=label).click()


def new_page(browser, mock, width, height=900, ext=None, init=None):
    ctx = browser.new_context(viewport={'width': width, 'height': height})
    if init:
        ctx.add_init_script(init)
    page = ctx.new_page()
    page.route(EXTERNAL, lambda route: (ext.append(route.request.url), route.abort()))
    mock.install(page)
    return ctx, page


def to_submit(page):
    page.evaluate("location.hash = '#/approvals/submit'")
    page.wait_for_selector('#f-cat', timeout=8000)


def options(page):
    return page.eval_on_selector_all('#f-cat option', 'els => els.map(e => e.textContent)')


def saved_cats(page):
    return page.evaluate("""() => { const k = Object.keys(localStorage).filter((x) => /\\.apv_adv_cats$/.test(x))[0]; return k ? JSON.parse(localStorage.getItem(k)) : null; }""")


def fill_common(page, amount='320', desc='午餐外送'):
    page.fill('#f-amount', amount)
    page.fill('#f-desc', desc)
    page.set_input_files('[data-role="photo-file"]', {'name': 'r.jpg', 'mimeType': 'image/jpeg', 'buffer': TINY_JPEG})
    page.wait_for_selector('[data-role="photo-picker"] img[alt="照片 1"]', timeout=8000)


def send(page):
    page.click('[data-act="send"]')
    page.wait_for_selector('.dialog-actions', timeout=8000)
    dlg(page, '確定送出')
    page.wait_for_selector('[data-role="apv-card"]', timeout=8000)


def main():
    httpd, base = start_server(PORT)
    mock = CatMock(base)
    ext = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()

            # ── ① 店長 1280 ───────────────────────────────
            ctx, ld = new_page(browser, mock, 1280, 900, ext)
            login(ld, base, 'lead')
            ld.wait_for_selector('[data-role="module-card"][data-module="approvals"]', timeout=10000)
            open_module(ld, 'approvals')
            to_submit(ld)
            check(ld.locator('[data-type="advance"][aria-pressed="true"]').count() == 1, '預設個人代墊')
            hint = ld.locator('[data-role="form"] .field-hint').first.inner_text()
            check('下個月 10 號會將代墊款項撥款到個人帳戶' in hint and '財務部會匯到你的帳戶' not in ld.inner_text('[data-role="view-content"]'), '★說明文字已改：%s' % hint)
            check(options(ld) == CATS + ['＋ 新增自訂類別'], '★下拉＝既有六項＋「＋ 新增自訂類別」：%s' % options(ld))
            check(ld.locator('[data-role="cat-new"]').is_hidden() and ld.locator('[data-role="cat-rm"]').is_hidden(), '沒選新增：不顯示名稱框、不顯示移除鈕')
            ld.select_option('#f-cat', label='＋ 新增自訂類別')
            ld.wait_for_selector('#f-catnote', state='visible')
            check('自訂類別名稱（最多 20 字）' in ld.inner_text('[data-role="cat-new"]'), '★選了新增：出現「自訂類別名稱（最多 20 字）」輸入框')
            # 沒填名稱：前端擋下
            ld.fill('#f-amount', '320')
            ld.fill('#f-desc', '午餐外送')
            ld.set_input_files('[data-role="photo-file"]', {'name': 'r.jpg', 'mimeType': 'image/jpeg', 'buffer': TINY_JPEG})
            ld.wait_for_selector('[data-role="photo-picker"] img[alt="照片 1"]', timeout=8000)
            ld.click('[data-act="send"]')
            ld.wait_for_function("() => document.querySelector('[data-role=\"send-msg\"]').innerText.indexOf('自訂類別名稱') !== -1", timeout=5000)
            check(len(calls(mock, 'apvSubmit')) == 0, '★選了自訂沒填名稱：前端擋下、沒有送到後端：%s' % ld.inner_text('[data-role="send-msg"]'))
            ld.fill('#f-catnote', '一' * 21)
            ld.click('[data-act="send"]')
            ld.wait_for_function("() => document.querySelector('[data-role=\"send-msg\"]').innerText.indexOf('20 字') !== -1", timeout=5000)
            check(len(calls(mock, 'apvSubmit')) == 0, '超過 20 字：前端擋下')
            ld.fill('#f-catnote', '  外送\n費 ')
            shot(ld, 'custom-1280')
            check(overflow(ld) <= 1280, '1280 沒有橫向捲軸')
            send(ld)
            sub = calls(mock, 'apvSubmit')[-1][1]
            check(sub['type'] == 'advance' and sub['body']['category'] == 'other' and sub['body']['category_note'] == '外送 費' and sub['body']['amount'] == 320
                  and '__new' not in json.dumps(sub), '★送出 payload：category=other＋category_note（正規化後）、沒有內部值：%s' % json.dumps(sub['body'], ensure_ascii=False))
            check(saved_cats(ld) == ['外送 費'], '送出成功後記在本機 localStorage：%s' % saved_cats(ld))
            key = ld.evaluate("Object.keys(localStorage).filter((x) => /apv_adv_cats$/.test(x))[0]")
            check(re.match(r'^dzy\.u\.[^.]+\.apv_adv_cats$', key) is not None, '鍵比照草稿 dzy.u.<id>.…：%s' % key)

            # 我的單展開看得到自訂名稱
            new_id = [f['id'] for f in mock.apv_state['forms'] if f['body'].get('category_note') == '外送 費'][0]
            card = ld.locator('[data-role="apv-card"][data-id="%s"]' % new_id)
            card.locator('[data-act="view"]').click()
            card.locator('[data-role="detail-body"]').wait_for(timeout=8000)
            check('外送 費' in card.inner_text() and re.search(r'類別\s*外送 費', card.inner_text()), '★我的單展開：類別顯示自訂名稱')
            xs = ld.locator('[data-role="apv-card"][data-id="APV-261217-951"]')
            xs.locator('[data-act="view"]').click()
            xs.locator('[data-role="detail-body"]').wait_for(timeout=8000)
            check(XSS in xs.inner_text() and xs.locator('b').count() == 0, '★自訂名稱含 HTML：照字顯示、沒有被當成標籤（XSS 跳脫）')

            # 下次：下拉看得到
            to_submit(ld)
            ld.wait_for_function("() => document.querySelectorAll('#f-cat option').length === 8", timeout=5000)
            check(options(ld) == CATS + ['外送 費', '＋ 新增自訂類別'], '★下次下拉：既有六項之後、「＋ 新增」之前列出記住的名稱：%s' % options(ld))
            ld.select_option('#f-cat', label='外送 費')
            check(ld.locator('[data-role="cat-rm"]').is_visible() and ld.locator('[data-role="cat-new"]').is_hidden(), '選到記住的項目：有「從選單移除」、沒有名稱框')
            fill_common(ld, '450', '再訂一次')
            shot(ld, 'saved-1280')
            n0 = len(calls(mock, 'apvSubmit'))
            send(ld)
            sub = calls(mock, 'apvSubmit')[-1][1]
            check(len(calls(mock, 'apvSubmit')) == n0 + 1 and sub['body']['category'] == 'other' and sub['body']['category_note'] == '外送 費' and '"c:' not in json.dumps(sub), '選記住的項目送出：同樣 other＋note，沒有 c: 內部值：%s' % json.dumps(sub['body'], ensure_ascii=False))
            check(saved_cats(ld) == ['外送 費'], '重複使用不會重複記')

            # 再加一個、移除
            to_submit(ld)
            ld.select_option('#f-cat', label='＋ 新增自訂類別')
            fill_common(ld, '90', '停車')
            ld.fill('#f-catnote', '停車費')
            send(ld)
            check(saved_cats(ld) == ['停車費', '外送 費'], '最新用的排最前面：%s' % saved_cats(ld))
            to_submit(ld)
            ld.wait_for_function("() => document.querySelectorAll('#f-cat option').length === 9", timeout=5000)
            ld.select_option('#f-cat', label='停車費')
            ld.click('[data-act="rm-cat"]')
            ld.wait_for_function("() => document.querySelectorAll('#f-cat option').length === 8", timeout=5000)
            check(options(ld) == CATS + ['外送 費', '＋ 新增自訂類別'] and saved_cats(ld) == ['外送 費'], '★從選單移除：只拿掉那一個，本機清單同步：%s／%s' % (options(ld), saved_cats(ld)))
            check(ld.eval_on_selector('#f-cat', 'e => e.value') == '__new' and ld.locator('[data-role="cat-new"]').is_visible() and ld.input_value('#f-catnote') == '', '移除後回到「新增自訂類別」、名稱框空白')
            old_forms = [f for f in mock.apv_state['forms'] if f['body'].get('category_note') == '停車費']
            check(len(old_forms) == 1, '移除不影響已送出的單（後端那張還在、名稱還在）')

            # 草稿：自訂名稱帶回
            ld.select_option('#f-cat', label='＋ 新增自訂類別')
            ld.fill('#f-catnote', '草稿類別')
            ld.fill('#f-amount', '55')
            ld.wait_for_timeout(700)
            ld.evaluate("location.hash = '#/approvals/mine'")
            ld.wait_for_selector('[data-role="apv-card"]')
            to_submit(ld)
            check(ld.eval_on_selector('#f-cat', 'e => e.value') == '__new' and ld.input_value('#f-catnote') == '草稿類別' and ld.input_value('#f-amount') == '55', '★草稿帶回自訂名稱：%s' % ld.input_value('#f-catnote'))
            # 改回既有類別：category_note 不送
            ld.select_option('#f-cat', label='交通')
            check(ld.locator('[data-role="cat-new"]').is_hidden(), '改選既有類別：名稱框收起來')
            fill_common(ld, '55', '計程車')
            send(ld)
            sub = calls(mock, 'apvSubmit')[-1][1]
            check(sub['body']['category'] == 'transport' and 'category_note' not in sub['body'], '★改回既有類別：category_note 清掉、不送：%s' % json.dumps(sub['body'], ensure_ascii=False))
            # 自訂名稱同既有名稱：選回既有
            to_submit(ld)
            ld.select_option('#f-cat', label='＋ 新增自訂類別')
            ld.fill('#f-catnote', '交通')
            fill_common(ld, '70', '捷運')
            send(ld)
            sub = calls(mock, 'apvSubmit')[-1][1]
            check(sub['body']['category'] == 'transport' and 'category_note' not in sub['body'], '自訂名稱打成「交通」→ 直接選回既有類別：%s' % json.dumps(sub['body'], ensure_ascii=False))

            # 單位請款：沒有自訂選項、不帶內部值
            to_submit(ld)
            ld.select_option('#f-cat', label='＋ 新增自訂類別')
            ld.fill('#f-catnote', '不該被帶過去')
            ld.click('[data-type="unitpay"]')
            ld.wait_for_selector('#f-pdate')
            check(options(ld) == CATS and ld.locator('#f-catnote').count() == 0, '★單位請款：下拉只有六項、沒有自訂選項、沒有名稱框：%s' % options(ld))
            ld.fill('#f-pdate', '2026-12-25')
            ld.fill('#f-vname', '範例行')
            fill_common(ld, '800', '單位請款')
            send(ld)
            sub = calls(mock, 'apvSubmit')[-1][1]
            check(sub['type'] == 'unitpay' and sub['body']['category'] == 'repair' and 'category_note' not in sub['body'] and '__new' not in json.dumps(sub) and '不該被帶過去' not in json.dumps(sub, ensure_ascii=False),
                  '★單位請款送出：category 是既有六項之一、不帶 category_note、沒有自訂內部值：%s' % json.dumps(sub['body'], ensure_ascii=False))

            # 退回再送：帶回自訂名稱
            ld.evaluate("location.hash = '#/approvals/mine'")
            ld.wait_for_selector('[data-role="apv-card"][data-id="APV-261217-950"]')
            ld.locator('[data-role="apv-card"][data-id="APV-261217-950"] [data-act="resubmit"]').click()
            ld.wait_for_selector('#f-cat', timeout=8000)
            check(ld.eval_on_selector('#f-cat', 'e => e.value') == '__new' and ld.input_value('#f-catnote') == '加班餐費' and ld.locator('[data-role="cat-new"]').is_visible(), '★退回再送：帶回「新增自訂」與名稱：%s' % ld.input_value('#f-catnote'))
            ld.fill('#f-desc', '加班晚餐（補收據）')
            send(ld)
            r = calls(mock, 'apvResubmit')[-1][1]
            check(r['body']['category'] == 'other' and r['body']['category_note'] == '加班餐費', '退回再送 payload 帶回 category_note：%s' % json.dumps(r['body'], ensure_ascii=False))
            ctx.close()

            # ── ② 改選既有類別的退回再送 ───────────────────
            for f in mock.apv_state['forms']:
                if f['id'] == 'APV-261217-950':
                    f['status'], f['rev'] = 'rejected', 1
            ctx2, l2 = new_page(browser, mock, 1280, 900, ext)
            login(l2, base, 'lead')
            l2.wait_for_selector('[data-role="module-card"][data-module="approvals"]', timeout=10000)
            l2.evaluate("location.hash = '#/approvals/submit?resubmit=APV-261217-950'")
            l2.wait_for_selector('#f-cat', timeout=8000)
            l2.select_option('#f-cat', label='雜支')
            l2.click('[data-act="send"]')
            l2.wait_for_selector('.dialog-actions', timeout=8000)
            dlg(l2, '確定送出')
            l2.wait_for_selector('[data-role="apv-card"]', timeout=8000)
            r = calls(mock, 'apvResubmit')[-1][1]
            check(r['body']['category'] == 'misc' and 'category_note' not in r['body'], '★退回再送改回既有類別：category_note 清掉：%s' % json.dumps(r['body'], ensure_ascii=False))
            ctx2.close()

            # ── ③ localStorage 寫不進去、讀也失敗：照常送單 ───────────────────
            broken = "() => { Storage.prototype.setItem = function () { throw new Error('quota'); }; Storage.prototype.getItem = function () { throw new Error('denied'); }; }"
            ctx3, b3 = new_page(browser, mock, 1280, 900, ext)
            login(b3, base, 'lead')
            b3.wait_for_selector('[data-role="module-card"][data-module="approvals"]', timeout=10000)
            b3.evaluate(broken)   # 登入後才壞掉（登入本身要存 token）
            to_submit(b3)
            check(options(b3) == CATS + ['＋ 新增自訂類別'], 'localStorage 讀失敗：下拉照常（只有六項＋新增）')
            b3.select_option('#f-cat', label='＋ 新增自訂類別')
            b3.fill('#f-catnote', '壞掉的儲存空間')
            fill_common(b3, '120', '測試')
            n0 = len(calls(mock, 'apvSubmit'))
            send(b3)
            sub = calls(mock, 'apvSubmit')[-1][1]
            check(len(calls(mock, 'apvSubmit')) == n0 + 1 and sub['body']['category_note'] == '壞掉的儲存空間', '★localStorage 讀寫都失敗：照常送出：%s' % json.dumps(sub['body'], ensure_ascii=False))
            ctx3.close()

            # ── ④ 手機 375 ───────────────────────────────
            for f in mock.apv_state['forms']:
                if f['id'] == 'APV-261217-950':
                    f['status'], f['rev'] = 'rejected', 1
                    f['body'] = {'spend_date': '2026-12-10', 'category': 'other', 'category_note': '加班餐費', 'amount': 800, 'desc': '加班晚餐', 'payee': 'self'}
            ctx4, m4 = new_page(browser, mock, 375, 900, ext)
            login(m4, base, 'lead')
            m4.wait_for_selector('[data-role="module-card"][data-module="approvals"], [data-role="m-todo"], [data-role="m-tabs"]', timeout=10000)
            m4.evaluate("location.hash = '#/approvals/submit'")
            m4.wait_for_selector('#f-cat', timeout=8000)
            check(overflow(m4) <= 375, '375 送單（預設）沒有橫向捲軸：%d' % overflow(m4))
            m4.select_option('#f-cat', label='＋ 新增自訂類別')
            m4.fill('#f-catnote', '手機上的自訂類別名稱')
            fill_common(m4, '320', '午餐外送')
            check(overflow(m4) <= 375, '★375 選了自訂（名稱框出現）沒有橫向捲軸：%d' % overflow(m4))
            m4.locator('#f-cat').scroll_into_view_if_needed()
            shot(m4, 'custom-375')
            m4.select_option('#f-cat', label='外送 費') if '外送 費' in options(m4) else None
            m4.evaluate("location.hash = '#/approvals/mine'")
            m4.wait_for_selector('[data-role="apv-card"]')
            m4.locator('[data-role="apv-card"][data-id="APV-261217-950"] [data-act="resubmit"]').click()
            m4.wait_for_selector('#f-cat', timeout=8000)
            check(overflow(m4) <= 375, '375 退回再送（帶自訂名稱）沒有橫向捲軸：%d' % overflow(m4))
            shot(m4, 'resubmit-375')
            ctx4.close()

            check(ext == [], '沒有外網請求（只准 127.0.0.1）：%s' % ext)
            check(not mock.leaked, '沒有請求漏出 mock：%s' % mock.leaked)
            browser.close()
    finally:
        httpd.shutdown()
    finish()


if __name__ == '__main__':
    main()
