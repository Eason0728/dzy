#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e：個人代墊「費用歸屬單位」與一次送多張（docs/approvals/adv-cost-unit.md 第 9 節）。全部假名、全程 mock、零真實網路。

① 一般同仁（沒得選）：送單畫面的 HTML、草稿、確認框、送出內容，跟開關關時逐字相同；開關關：有得選的人也沒有欄位。
   設 APV_COST_BASE=<git 版本>（本功能之前的 main 是 2b8555a）再多比一次「跟那一版逐字相同」；
   不設不比，免得日後合法改版面時這支跟著紅。
② 主管單張：預設自己單位、品牌・單位、沒有損益表的提示、草稿帶得回、確認框、送出內容、清單與明細顯示「替…代墊」。
③ 三筆不同單位：一筆沒填好一張都不送；中間一張被後端擋 → 說明、只重送那一張、不重複；連按兩次只送一輪。
④ 回應遺失（後端已收下）自動再問不多一張；兩次都不通 → 停住、重新整理後照原 client_id 續送。
⑤ 送出中離開畫面、登入中的頁面沒記到歸屬單位的警示、再送時原單位已不在範圍。
⑥ 匯款清單顯示送件人單位、月底清單顯示歸屬單位與小計。
⑦ 手機 375／390 不橫向捲動（截圖存 APV_COST_SHOTS）。
"""
import copy
import functools
import io
import json
import os
import random
import subprocess
import sys
import tarfile
import tempfile
import threading
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import apv_mock
import common
from common import MockBackend, check, finish, login, start_server

from playwright.sync_api import sync_playwright

PORT = int(os.environ.get('E2E_PORT') or random.randint(41000, 49000))
SHOT_DIR = os.environ.get('APV_COST_SHOTS') or os.path.join(common.SHOTS, 'cost-unit')
BASE_REV = os.environ.get('APV_COST_BASE') or ''
TINY_JPEG = __import__('base64').b64decode(apv_mock.TINY_JPEG_B64)
PHOTO = {'name': 'r.jpg', 'mimeType': 'image/jpeg', 'buffer': TINY_JPEG}

OWN = {'unit': 'mzt-hq', 'unit_name': '墨竹亭品牌辦公室', 'brand_name': '墨竹亭', 'pnl': True}
UNITS = [{'unit': 'mzt-js', 'unit_name': '新竹金山', 'brand_name': '墨竹亭', 'pnl': True},
         {'unit': 'mala-gf', 'unit_name': '新竹光復', 'brand_name': '小辛辣', 'pnl': True},
         {'unit': 'yiwu-js', 'unit_name': '新竹金山', 'brand_name': '一悟燒肉', 'pnl': False}]

# 兩個同仁帳號：boss 有得選、plain 沒得選（開關開著）
for name, label in (('boss', '測試區督導'), ('plain', '測試店員甲')):
    common.USERS[name] = {'password': 'e2e-' + name, 'user': {'id': 'u-' + name, 'name': label, 'role': 'staff', 'node': ''}, 'perms': ['platform.self']}


class CostMock(MockBackend):
    """apvSubmit 可以照劇本出狀況：'ok'｜'bad'（後端擋）｜'lost'（收下但回應遺失）｜'drop'（沒收到、回應遺失）｜'noecho'（舊後端）｜'hold'（先不回）"""

    def __init__(self, base, on=True):
        super().__init__(base)
        self.apv_state = apv_mock.new_state()
        self.apv_state['cost_by'] = {'boss': {'on': on, 'own': OWN, 'units': UNITS if on else []}, 'plain': {'on': on, 'own': OWN, 'units': []}}
        self.plan = []
        self.held = []

    def _route(self, route):
        req = route.request
        body = {}
        if req.method == 'POST':
            try:
                body = json.loads(req.post_data or '{}')
            except ValueError:
                body = {}
        if body.get('action') != 'apvSubmit' or not self.plan:
            return super()._route(route)
        step = self.plan.pop(0)
        if step == 'ok':
            return super()._route(route)
        who = (body.get('token') or '').replace('e2e-token-', '')
        payload = body.get('payload') or {}
        headers = {'Access-Control-Allow-Origin': '*'}

        def reply(obj, status=200):
            route.fulfill(status=status, headers=headers, content_type='application/json', body=json.dumps(obj))

        if step == 'bad':
            self.apv_state['calls'].append(('apvSubmit', copy.deepcopy(payload), who))
            return reply({'ok': False, 'error': 'bad_request', 'message': '「新竹光復」不在你負責的範圍，請重新選費用歸屬單位'})
        if step == 'drop':
            self.apv_state['calls'].append(('apvSubmit', copy.deepcopy(payload), who))
            return route.fulfill(status=504, headers=headers, content_type='text/plain', body='gateway timeout')
        res = apv_mock.dispatch(self.apv_state, 'apvSubmit', payload, who)
        if step == 'lost':
            return route.fulfill(status=504, headers=headers, content_type='text/plain', body='gateway timeout')
        if step == 'noecho':
            res['data'].pop('cost_unit', None)
            return reply(res)
        if step == 'hold':
            self.held.append((route, res, headers))
            return None
        raise AssertionError(step)

    def release(self):
        for route, res, headers in self.held:
            route.fulfill(status=200, headers=headers, content_type='application/json', body=json.dumps(res))
        self.held = []

    def submits(self):
        return [c[1] for c in self.apv_state['calls'] if c[0] == 'apvSubmit']

    def made(self):
        return [f for f in self.apv_state['forms'] if f['id'] > 'APV-261018-905']


def open_page(browser, mock, base, user, width=1280, height=900, extra_route=None):
    ctx = browser.new_context(viewport={'width': width, 'height': height})
    page = ctx.new_page()
    mock.install(page)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    login(page, base, user)
    return ctx, page, errors


def to_submit(page):
    page.evaluate("location.hash = '#/approvals/mine'")
    page.wait_for_function("() => location.hash.indexOf('mine') !== -1 && !document.querySelector('[data-role=\"apv-submit\"]')", timeout=8000)
    page.evaluate("location.hash = '#/approvals/submit'")
    page.wait_for_selector('[data-role="apv-submit"] [data-role="form"] .apv-intro', timeout=8000)


def settle(page):
    page.wait_for_timeout(700)   # 背景讀可選單位、草稿延遲存檔（400ms）


def fill_single(page, amount='500', desc='幫門市墊的清潔用品'):
    page.fill('#f-amount', amount)
    page.fill('#f-date', '2026-10-15')
    page.fill('#f-desc', desc)
    page.set_input_files('[data-role="photo-file"]', PHOTO)
    page.wait_for_selector('[data-role="photo-picker"] img[alt="照片 1"]', timeout=8000)


def rows(page):
    return page.locator('[data-role="adv-entry"]')


def fill_row(page, i, amount, unit=None, desc=None, photo=True):
    r = rows(page).nth(i)
    r.locator('[data-bf="amount"]').fill(amount)
    r.locator('[data-bf="spend_date"]').fill('2026-10-15')
    r.locator('[data-bf="desc"]').fill(desc or '第%d筆代墊' % (i + 1))
    if unit:
        r.locator('[data-bf="cost_unit"]').select_option(unit)
    if photo:
        r.locator('[data-role="photo-file"]').set_input_files(PHOTO)
        r.locator('[data-role="photo-picker"] img[alt="照片 1"]').wait_for(timeout=8000)


def statuses(page):
    return page.eval_on_selector_all('[data-role="adv-entry"]', 'els => els.map(e => e.dataset.status)')


def dialog_button(page, label):
    page.wait_for_selector('.dialog-actions', timeout=8000)
    page.click('.dialog-actions button:has-text("%s")' % label)


def press_send(page, confirm=True):
    page.click('[data-act="send"]')
    page.wait_for_selector('.dialog-actions', timeout=8000)
    text = page.locator('.dialog-actions').locator('xpath=..').inner_text()
    if confirm:
        dialog_button(page, '確定送出')
    return text


def overflow(page):
    return page.evaluate('() => document.documentElement.scrollWidth')


def shot(page, name):
    os.makedirs(SHOT_DIR, exist_ok=True)
    page.screenshot(path=os.path.join(SHOT_DIR, name + '.png'), full_page=True)


def drafts(page):
    return page.evaluate("""() => { const k = Object.keys(localStorage).filter((x) => /\\.apv_draft_advance$/.test(x))[0]; return k ? JSON.parse(localStorage.getItem(k)) : null; }""")


def drop_entry(page, i):
    rows(page).nth(i).locator('[data-act="drop-entry"]').click()
    page.wait_for_selector('.dialog-actions', timeout=8000)
    page.locator('.dialog-actions button').last.click()
    page.wait_for_selector('.dialog-actions', state='detached', timeout=8000)


def need_new_photo(page, old_id, label):
    """另送一張之後：原照片清掉、明白寫原因、沒補照片送不出去"""
    note = page.locator('[data-role="photo-again"]')
    check(note.count() == 1 and note.is_visible() and '原本的照片已附在單號 %s，這張請重新附照片' % old_id in note.inner_text()
          and page.locator('[data-role="photo-picker"] img').count() == 0, '★%s：照片清掉、提示要重附' % label)
    page.click('[data-act="send"]')
    page.wait_for_timeout(500)
    check(page.locator('.dialog-actions').count() == 0 and '收據照片' in page.inner_text('[data-role="send-msg"]'), '%s：沒補照片送不出去' % label)


def attach_new(page):
    page.set_input_files('[data-role="photo-file"]', PHOTO)
    page.wait_for_selector('[data-role="photo-picker"] img[alt="照片 1"]', timeout=8000)
    check(page.locator('[data-role="photo-again"]').is_hidden(), '附上新照片後提示收起')


def clear_storage(page):
    page.evaluate("() => Object.keys(localStorage).filter((x) => /apv_draft_|apv_adv_cats/.test(x)).forEach((x) => localStorage.removeItem(x))")


def serve_base():
    """加功能之前那一版的前端（git archive 到暫存資料夾）另開一個靜態伺服器"""
    tmp = tempfile.mkdtemp(prefix='apv-cost-base-')
    tar = subprocess.check_output(['git', '-C', common.ROOT, 'archive', BASE_REV, 'index.html', 'platform', 'modules'])
    with tarfile.open(fileobj=io.BytesIO(tar)) as t:
        t.extractall(tmp)
    port = common.pick_port(PORT + 1)
    httpd = ThreadingHTTPServer(('127.0.0.1', port), functools.partial(common.NoCacheHandler, directory=tmp))
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, 'http://127.0.0.1:%d' % port


def general_user_run(browser, base, on=True):
    """一般同仁走一次：回（剛進畫面的 HTML、填完的 HTML、草稿、確認框文字、送出內容、有沒有叫 apvCostUnits）"""
    mock = CostMock(base, on=on)
    ctx, page, errors = open_page(browser, mock, base, 'plain')
    to_submit(page)
    settle(page)
    html = lambda: page.inner_html('[data-role="apv-submit"] [data-role="form"]')
    first = html()
    foot = page.inner_html('[data-role="apv-submit"] .apv-foot')
    fill_single(page)
    settle(page)
    filled = html()
    draft = drafts(page)
    text = press_send(page)
    page.wait_for_selector('[data-role="apv-card"]', timeout=8000)
    sub = mock.submits()[-1]
    sub = dict(sub, client_id='X', files=len(sub['files']))
    asked = any(c[0] == 'apvCostUnits' for c in mock.apv_state['calls'])
    check(not errors and not mock.leaked, '一般同仁：沒有頁面錯誤、沒有流出請求：%s %s' % (errors, mock.leaked))
    ctx.close()
    return [first, foot, filled, draft, text, sub], asked


def main():
    httpd, base = start_server(PORT)
    old_httpd, old_base = serve_base() if BASE_REV else (None, '')
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()

            # ── ① 一般同仁、開關關 ─────────────────────────
            after, asked_new = general_user_run(browser, base)
            check(asked_new, '一般同仁：有問過後端能不能選（下面的比對不是因為沒問）')
            pairs = [('開關關時', general_user_run(browser, base, on=False)[0])]
            if BASE_REV:
                old, asked_old = general_user_run(browser, old_base)
                check(not asked_old, '對照組真的是舊版（沒問可選單位）')
                pairs.append(('加功能之前（%s）' % BASE_REV, old))
            for name, before in pairs:
                for label, a, b in zip(['剛進畫面的表單', '送出區', '填完的表單', '草稿', '確認框', '送出內容'], before, after):
                    check(a == b, '★一般同仁：%s跟%s逐字相同%s' % (label, name, '' if a == b else '：%r ≠ %r' % (a, b)))
            check('cost_unit' not in after[5]['body'], '一般同仁：payload 沒有 cost_unit 這個鍵')

            off = CostMock(base, on=False)
            ctx, page, errors = open_page(browser, off, base, 'boss')
            to_submit(page)
            settle(page)
            check(page.locator('[data-role="cost-unit"]').count() == 0 and page.locator('[data-act="add-entry"]').count() == 0
                  and '費用歸屬' not in page.inner_text('[data-role="view-content"]'), '★開關關：沒有欄位、沒有「再加一筆」、畫面沒有「費用歸屬」字樣')
            fill_single(page)
            press_send(page)
            page.wait_for_selector('[data-role="apv-card"]', timeout=8000)
            check('cost_unit' not in off.submits()[-1]['body'], '開關關：payload 沒有 cost_unit')
            ctx.close()

            # ── ② 主管單張 ────────────────────────────────
            mock = CostMock(base)
            ctx, page, errors = open_page(browser, mock, base, 'boss')
            to_submit(page)
            page.wait_for_selector('#f-cost', timeout=8000)
            check(page.input_value('#f-cost') == 'mzt-hq', '★主管：預設自己的單位')
            opts = page.eval_on_selector_all('#f-cost option', 'els => els.map(e => e.textContent)')
            check(opts == ['墨竹亭・墨竹亭品牌辦公室（我的單位）', '墨竹亭・新竹金山', '小辛辣・新竹光復', '一悟燒肉・新竹金山'], '選項寫「品牌・單位」（同名門市分得出來）：%s' % opts)
            check(page.locator('[data-role="cost-pnl"]').is_hidden(), '有損益表的單位：不提示')
            page.select_option('#f-cost', 'yiwu-js')
            check(page.locator('[data-role="cost-pnl"]').is_visible(), '沒有損益表的單位：提示不會自動進損益')
            page.select_option('#f-cost', 'mzt-js')
            fill_single(page, '800')
            settle(page)
            check(drafts(page)['cost_unit'] == 'mzt-js', '草稿記得選的單位')
            to_submit(page)
            page.wait_for_selector('#f-cost', timeout=8000)
            check(page.input_value('#f-cost') == 'mzt-js' and page.input_value('#f-amount') == '800', '★草稿帶得回歸屬單位')
            page.set_input_files('[data-role="photo-file"]', PHOTO)
            page.wait_for_selector('[data-role="photo-picker"] img[alt="照片 1"]', timeout=8000)
            text = press_send(page)
            check('費用歸屬單位：墨竹亭・新竹金山' in text, '確認框寫出費用歸屬單位')
            page.wait_for_selector('[data-role="apv-card"]', timeout=8000)
            sub = mock.submits()[-1]
            check(sub['body']['cost_unit'] == 'mzt-js' and len(mock.made()) == 1, '★送出內容帶 cost_unit=mzt-js：%s' % sub['body'])
            new_id = mock.made()[-1]['id']
            card = page.locator('[data-role="apv-card"][data-id="%s"]' % new_id)
            check('替 墨竹亭・新竹金山 代墊' in card.inner_text(), '我的單列表顯示「替…代墊」')
            card.click()
            page.wait_for_selector('[data-role="detail-body"]', timeout=8000)
            panel = page.inner_text('[data-role="apv-panel"]') if page.locator('[data-role="apv-panel"]').count() else page.inner_text('[data-role="view-content"]')
            check('費用歸屬' in panel and '替 墨竹亭・新竹金山 代墊' in panel and '測試光復店' in panel, '★明細面板：送件人單位與歸屬單位都看得到')
            # 簽核畫面（待我簽）
            ctx2, adm, _ = open_page(browser, mock, base, 'admin')
            adm.evaluate("location.hash = '#/approvals/sign'")
            adm.wait_for_selector('[data-role="apv-card"][data-id="%s"]' % new_id, timeout=8000)
            check('替 墨竹亭・新竹金山 代墊' in adm.inner_text('[data-role="apv-card"][data-id="%s"]' % new_id), '★待我簽：顯示「替…代墊」')
            ctx2.close()
            # 選回自己單位：帶自己的代碼
            to_submit(page)
            page.wait_for_selector('#f-cost', timeout=8000)
            check(page.input_value('#f-cost') == 'mzt-hq', '送出後下一張回到預設（自己單位）')
            fill_single(page, '120')
            text = press_send(page)
            page.wait_for_selector('[data-role="apv-card"]', timeout=8000)
            check(mock.submits()[-1]['body']['cost_unit'] == 'mzt-hq' and '費用歸屬' not in text, '選自己：payload 帶自己的代碼、確認框不多一行')

            # ── ③ 三筆不同單位、其中一張失敗 ───────────────
            clear_storage(page)
            to_submit(page)
            page.wait_for_selector('[data-act="add-entry"]', timeout=8000)
            page.fill('#f-amount', '500')
            page.fill('#f-date', '2026-10-15')
            page.fill('#f-desc', '第1筆代墊')
            page.select_option('#f-cost', 'mzt-js')
            page.set_input_files('[data-role="photo-file"]', PHOTO)
            page.wait_for_selector('[data-role="photo-picker"] img[alt="照片 1"]', timeout=8000)
            page.click('[data-act="add-entry"]')
            page.click('[data-act="add-entry"]')
            check(rows(page).count() == 3 and rows(page).nth(0).locator('[data-bf="amount"]').input_value() == '500'
                  and rows(page).nth(0).locator('[data-bf="cost_unit"]').input_value() == 'mzt-js'
                  and rows(page).nth(0).locator('[data-role="photo-picker"] img[alt="照片 1"]').count() == 1, '★再加一筆：第 1 筆的內容與照片帶過來')
            check(rows(page).nth(1).locator('[data-bf="cost_unit"]').input_value() == 'mzt-hq', '新的一筆預設自己單位')
            rows(page).nth(2).locator('[data-act="del-entry"]').click()
            check(rows(page).count() == 2, '可以刪掉多的那一筆')
            page.click('[data-act="add-entry"]')
            fill_row(page, 1, '900', 'mala-gf')
            fill_row(page, 2, '100', 'yiwu-js', photo=False)
            n0 = len(mock.submits())
            page.click('[data-act="send"]')
            page.wait_for_function("() => document.querySelector('[data-role=\"send-msg\"]').innerText.indexOf('第 3 筆') !== -1", timeout=8000)
            check(len(mock.submits()) == n0 and page.locator('.dialog-actions').count() == 0 and '收據照片' in rows(page).nth(2).inner_text(), '★有一筆沒填好：一張都不送，寫在那一筆上')
            rows(page).nth(2).locator('[data-role="photo-file"]').set_input_files(PHOTO)
            rows(page).nth(2).locator('[data-role="photo-picker"] img[alt="照片 1"]').wait_for(timeout=8000)
            settle(page)
            check(rows(page).nth(2).locator('[data-role="entry-msg"]').inner_text() == '' and page.inner_text('[data-role="send-msg"]') == '', '補了照片：那一筆與底部的提示清掉')
            d = drafts(page)
            check([e['cost_unit'] for e in d['batch']] == ['mzt-js', 'mala-gf', 'yiwu-js'] and all(e['client_id'] for e in d['batch']) and 'F0' not in json.dumps(d), '草稿記每筆的內容與 client_id、不存照片')
            check(page.inner_text('[data-role="send-btn"]') == '送出 3 筆', '送出鈕寫「送出 3 筆」')
            shot(page, 'multi-1280')
            made0 = len(mock.made())
            mock.plan = ['ok', 'bad', 'ok']
            text = press_send(page, confirm=False)
            check('會拆成 3 張單，各自簽核' in text and '墨竹亭・新竹金山' in text and '小辛辣・新竹光復' in text and '一悟燒肉・新竹金山' in text and '測試總監' in text,
                  '★確認框逐筆列歸屬單位、金額、誰要簽：%s' % text.replace('\n', '｜'))
            page.evaluate("() => { const b = document.querySelector('[data-act=\"send\"]'); b.click(); b.click(); }")   # 確認框開著時再按兩次
            dialog_button(page, '確定送出')
            page.wait_for_function("() => document.querySelectorAll('[data-role=\"adv-entry\"][data-status=\"sent\"]').length === 2", timeout=10000)
            page.wait_for_function("() => document.querySelector('[data-role=\"send-btn\"]').innerText === '重送沒成功的 1 筆'", timeout=8000)
            check(page.locator('.dialog-actions').count() == 0 and len(mock.submits()) == n0 + 3, '★連按兩次只送一輪（3 次呼叫）')
            check(statuses(page) == ['sent', 'failed', 'sent'] and len(mock.made()) == made0 + 2, '★中間一張失敗：兩張成功、一張沒送出：%s' % statuses(page))
            r2 = rows(page).nth(1)
            check('不在你負責的範圍' in r2.inner_text() and r2.locator('[data-bf="amount"]').count() == 1, '失敗那張寫原因、可以改')
            check(rows(page).nth(0).locator('input, select, textarea').count() == 0 and 'APV-261018-' in rows(page).nth(0).inner_text(), '成功的鎖住不能改、寫單號')
            shot(page, 'multi-partial-1280')
            first_cid = mock.submits()[n0 + 1]['client_id']
            r2.locator('[data-bf="cost_unit"]').select_option('mzt-js')
            text = press_send(page)
            check('會拆成 1 張單' in text, '重送的確認框只列沒成功的：%s' % text.replace('\n', '｜'))
            page.wait_for_selector('[data-role="apv-card"]', timeout=8000)
            subs = mock.submits()
            check(len(subs) == n0 + 4 and subs[-1]['client_id'] == first_cid and len(mock.made()) == made0 + 3, '★只重送失敗的那張（同一個 client_id）、共三張不重複')
            check([f['cost_unit']['unit'] for f in mock.made()[-3:]] == ['mzt-js', 'yiwu-js', 'mzt-js'] and drafts(page) is None, '三張各自的歸屬單位；全部成功後清草稿、到我的單')

            # ── ④ 回應遺失與重新整理續送 ───────────────────
            to_submit(page)
            page.wait_for_selector('[data-act="add-entry"]', timeout=8000)
            fill_single(page, '300')
            page.click('[data-act="add-entry"]')
            fill_row(page, 1, '400', 'mzt-js')
            made0, n0 = len(mock.made()), len(mock.submits())
            mock.plan = ['lost', 'ok', 'drop', 'drop']
            press_send(page)
            page.wait_for_function("() => document.querySelectorAll('[data-role=\"adv-entry\"][data-status=\"unsure\"]').length === 1 && document.querySelector('[data-role=\"send-btn\"]').innerText === '重送沒成功的 1 筆'", timeout=10000)
            subs = mock.submits()[n0:]
            check(len(subs) == 4 and subs[0]['client_id'] == subs[1]['client_id'] and subs[2]['client_id'] == subs[3]['client_id'] and len(mock.made()) == made0 + 1,
                  '★第 1 張回應遺失→自動再問、不多一張；第 2 張兩次不通→停住')
            check(statuses(page) == ['sent', 'unsure'] and '不確定有沒有送出' in rows(page).nth(1).inner_text() and rows(page).nth(1).locator('input, select, textarea').count() == 0,
                  '不確定那張：標示清楚、內容鎖住、不能刪')
            cid2 = subs[2]['client_id']
            page.reload()
            page.wait_for_selector('[data-role="adv-entry"]', timeout=10000)
            settle(page)
            check(statuses(page) == ['sent', 'unsure'] and '照片要重新附' in page.inner_text('[data-role="draft-note"]'), '★重新整理後：狀態與 client_id 都在')
            mock.plan = ['ok']
            press_send(page)
            page.wait_for_function("() => document.querySelector('[data-role=\"adv-entry\"][data-status=\"failed\"]') !== null", timeout=10000)
            check(mock.submits()[-1]['client_id'] == cid2 and mock.submits()[-1]['files'] == [] and '收據' in rows(page).nth(1).inner_text(),
                  '★照原 client_id 再問（不帶照片）：後端沒收過→改判沒送出、請補照片')
            rows(page).nth(1).locator('[data-role="photo-file"]').set_input_files(PHOTO)
            rows(page).nth(1).locator('[data-role="photo-picker"] img[alt="照片 1"]').wait_for(timeout=8000)
            press_send(page)
            page.wait_for_selector('[data-role="apv-card"]', timeout=8000)
            check(len(mock.made()) == made0 + 2 and drafts(page) is None, '補照片後送出：兩筆共兩張、草稿清掉')

            # ── ⑤ 送出中離開畫面 ──────────────────────────
            to_submit(page)
            page.wait_for_selector('[data-act="add-entry"]', timeout=8000)
            fill_single(page, '210')
            page.click('[data-act="add-entry"]')
            fill_row(page, 1, '220', 'mzt-js')
            made0, n0 = len(mock.made()), len(mock.submits())
            mock.plan = ['hold']
            press_send(page)
            page.wait_for_function("() => document.querySelector('[data-role=\"adv-entry\"] [data-role=\"entry-tag\"]').innerText.indexOf('送出中') !== -1", timeout=8000)
            check(page.locator('[data-role="send-btn"]').is_disabled() and page.locator('[data-role="adv-entry"] input').count() == 0, '送出中：按鈕停用、內容鎖住')
            page.click('[data-type="unitpay"]')
            check(page.locator('[data-role="adv-entry"]').count() == 2, '送出中不能切單種')
            check(drafts(page)['batch'][0]['status'] == 'unsure', '★等回應時草稿已標「不確定」')
            page.evaluate("location.hash = '#/approvals/mine'")
            page.wait_for_selector('[data-role="apv-card"]', timeout=8000)
            mock.release()
            settle(page)
            d = drafts(page)
            check(len(mock.submits()) - n0 == 0 or len(mock.submits()) - n0 == 1, '離開後不再往下送')
            check([e['status'] for e in d['batch']] == ['sent', 'new'] and len(mock.made()) == made0 + 1, '★離開後回應到了：只改草稿裡那一筆、第 2 筆沒送：%s' % [e['status'] for e in d['batch']])
            page.evaluate("location.hash = '#/approvals/submit'")
            page.wait_for_selector('[data-role="adv-entry"]', timeout=8000)
            check(statuses(page) == ['sent', 'new'] and '還沒送' in rows(page).nth(1).inner_text(), '回來看得到哪張送了、哪張還沒')
            page.click('[data-act="clear-draft"]')
            page.wait_for_selector('#f-amount', timeout=8000)
            check(drafts(page) is None and page.inner_text('[data-role="send-btn"]') == '送出' and rows(page).count() == 0, '清除草稿：回到單筆畫面')

            # ── ⑤ 沒記到歸屬單位（舊後端） ─────────────────
            page.wait_for_selector('#f-cost', timeout=8000)
            page.select_option('#f-cost', 'mzt-js')
            fill_single(page, '230')
            mock.plan = ['noecho']
            press_send(page)
            page.wait_for_selector('[data-role="cost-warn"]', timeout=8000)
            warn = page.locator('[data-role="cost-warn"]')
            check('沒記到歸屬單位，請撤回重送' in warn.inner_text() and 'APV-' in warn.inner_text(), '★單筆：回應沒有 cost_unit → 紅字警示：%s' % warn.inner_text())
            dialog_button(page, '知道了')
            page.wait_for_selector('[data-role="apv-card"]', timeout=8000)

            # ── ⑤ 改完再送：原單位已不在負責範圍 ────────────
            mock.apv_state['cost_by']['lead'] = {'on': True, 'own': OWN, 'units': UNITS[:1]}
            mock.apv_state['forms'].append({'id': 'APV-261018-800', 'type': 'advance', 'status': 'rejected', 'rev': 1, 'step': None, 'sender': apv_mock.SENDER, 'amount': 700,
                                            'body': {'spend_date': '2026-10-15', 'category': 'misc', 'amount': 700, 'desc': '退回的代墊', 'payee': 'self', 'cost_unit': 'mala-gf'},
                                            'cost_unit': {'unit': 'mala-gf', 'unit_name': '新竹光復', 'brand_name': '小辛辣'},
                                            'files': [{'id': 'F002', 'kind': 'receipt', 'bytes': 1}], 'route': apv_mock._route('head', '測試店長'), 'handler_dept': 'fin',
                                            'created_at': apv_mock.NOW, 'updated_at': apv_mock.NOW, 'stuck': False})
            ctx3, ld, _ = open_page(browser, mock, base, 'lead')
            ld.evaluate("location.hash = '#/approvals/submit?resubmit=APV-261018-800'")
            ld.wait_for_selector('#f-cost', timeout=8000)
            sel = ld.eval_on_selector('#f-cost', 'e => e.options[e.selectedIndex].textContent')
            check(ld.input_value('#f-cost') == 'mala-gf' and sel == '小辛辣・新竹光復（目前不在你負責的範圍，請重選）', '★再送：原單位仍列出、標示請重選：%s' % sel)
            check(ld.locator('[data-act="add-entry"]').count() == 0, '再送模式沒有「再加一筆」')
            ld.click('[data-act="send"]')
            ld.wait_for_function("() => document.querySelector('[data-role=\"send-msg\"]').innerText.indexOf('請重選') !== -1", timeout=8000)
            check(not [c for c in mock.apv_state['calls'] if c[0] == 'apvResubmit'], '沒重選就按再送：擋下')
            ld.select_option('#f-cost', 'mzt-js')
            press_send(ld)
            ld.wait_for_selector('[data-role="apv-card"]', timeout=8000)
            res = [c[1] for c in mock.apv_state['calls'] if c[0] == 'apvResubmit'][-1]
            check(res['body']['cost_unit'] == 'mzt-js', '重選後再送帶新的 cost_unit')
            ctx3.close()

            check(not errors, '主管流程沒有頁面錯誤：%s' % errors)
            check(not mock.leaked, '沒有流出請求：%s' % mock.leaked)
            ctx.close()

            # ── ⑧ 兩個分頁載入同一份多張草稿（外部審查 B1） ──
            two = CostMock(base)
            ctx, a, errors = open_page(browser, two, base, 'boss')
            to_submit(a)
            a.wait_for_selector('[data-act="add-entry"]', timeout=8000)
            fill_single(a, '111')
            a.select_option('#f-cost', 'mzt-js')
            a.click('[data-act="add-entry"]')
            fill_row(a, 1, '50', 'mala-gf')
            settle(a)
            b = ctx.new_page()
            two.install(b)
            b.on('pageerror', lambda e: errors.append(str(e)))
            b.goto(base + '/index.html#/approvals/submit')
            b.wait_for_selector('[data-role="adv-entry"]', timeout=10000)
            settle(b)
            rows(b).nth(0).locator('[data-bf="amount"]').fill('777')
            rows(b).nth(0).locator('[data-bf="cost_unit"]').select_option('mzt-hq')
            for i in (0, 1):
                rows(b).nth(i).locator('[data-role="photo-file"]').set_input_files(PHOTO)
                rows(b).nth(i).locator('[data-role="photo-picker"] img[alt="照片 1"]').wait_for(timeout=8000)
            made0 = len(two.made())
            press_send(a)
            a.wait_for_selector('[data-role="apv-card"]', timeout=8000)
            check(len(two.made()) == made0 + 2, '雙分頁：A 分頁兩張送出')
            first_id = two.made()[made0]['id']
            press_send(b)
            b.wait_for_function("() => document.querySelectorAll('[data-role=\"adv-entry\"][data-status=\"conflict\"]').length === 2", timeout=10000)
            text = rows(b).nth(0).inner_text()
            check('未送出：這筆已用不同內容送過' in text and first_id in text and len(two.made()) == made0 + 2, '★雙分頁：B 分頁不顯示成功，寫原單號：%s' % text.replace('\n', '｜'))
            check(b.locator('[data-role="apv-card"]').count() == 0 and '已送出' not in text, 'B 分頁留在送單畫面')
            shot(b, 'conflict-1280')
            b.set_viewport_size({'width': 375, 'height': 844})
            b.wait_for_timeout(300)
            check(overflow(b) <= 375, '手機 375 衝突畫面不橫向捲動（%d）' % overflow(b))
            shot(b, 'conflict-375')
            b.set_viewport_size({'width': 1280, 'height': 900})
            n0 = len(two.submits())
            b.click('[data-act="send"]')
            b.wait_for_timeout(500)
            check(len(two.submits()) == n0 and '另送一張' in b.inner_text('[data-role="send-msg"]'), '還沒決定就按送出：不送任何東西')
            dropped = rows(b).nth(1).get_attribute('data-cid')
            rows(b).nth(0).locator('[data-act="renew-entry"]').click()   # 兩筆狀態下另送（多張路徑）
            note = rows(b).nth(0).locator('[data-role="photo-again"]')
            note.wait_for(timeout=8000)
            check(note.is_visible() and '原本的照片已附在單號 %s' % first_id in note.inner_text() and rows(b).nth(0).locator('[data-role="photo-picker"] img').count() == 0,
                  '★多張另送：那一筆照片清掉、提示要重附')
            n1 = len(two.submits())
            b.click('[data-act="send"]')
            b.wait_for_timeout(500)
            check(len(two.submits()) == n1 and b.locator('.dialog-actions').count() == 0 and '收據照片' in b.inner_text('[data-role="send-msg"]'), '多張另送：沒補照片一張都不送')
            drop_entry(b, 1)
            b.wait_for_selector('#f-amount', timeout=8000)
            check(rows(b).count() == 0 and drafts(b) is not None and dropped not in json.dumps(drafts(b)), '★放棄另一筆：畫面與草稿都不留那一筆')
            check(b.input_value('#f-amount') == '777' and b.input_value('#f-cost') == 'mzt-hq', '★另送一張：內容保留、回到可改')
            need_new_photo(b, first_id, '多張另送')
            b.set_viewport_size({'width': 375, 'height': 844})
            b.wait_for_timeout(300)
            check(overflow(b) <= 375, '手機 375 重附照片畫面不橫向捲動（%d）' % overflow(b))
            b.evaluate("() => document.querySelectorAll('.toast').forEach((t) => t.remove())")   # 只為截圖：提示框會蓋住那一行
            b.locator('[data-role="photo-again"]').scroll_into_view_if_needed()
            b.screenshot(path=os.path.join(SHOT_DIR, 'photo-again-375.png'))
            b.set_viewport_size({'width': 1280, 'height': 900})
            attach_new(b)
            press_send(b)
            b.wait_for_selector('[data-role="apv-card"]', timeout=8000)
            subs = two.submits()
            check(len(two.made()) == made0 + 3 and two.made()[-1]['body']['amount'] == 777 and subs[-1]['client_id'] != subs[n0 - 2]['client_id'] and drafts(b) is None,
                  '★777 元用新的 client_id 另開一張、草稿清掉')
            b.close()

            # ── ⑨ 單張：回應遺失後改了內容再按（O2） ──────
            for choice in ('以新內容另送一張', '放棄這筆'):
                to_submit(a)
                a.wait_for_selector('#f-cost', timeout=8000)
                a.select_option('#f-cost', 'mzt-js')
                fill_single(a, '320')
                made0 = len(two.made())
                two.plan = ['lost']
                press_send(a)
                a.wait_for_function("() => document.querySelector('[data-role=\"send-msg\"]').innerText !== ''", timeout=8000)
                a.select_option('#f-cost', 'mzt-hq')   # 改回自己的單位
                press_send(a)
                a.wait_for_selector('[data-role="dup-warn"]', timeout=8000)
                warn = a.inner_text('[data-role="dup-warn"]')
                check(two.made()[made0]['id'] in warn and '沒有送出' in warn and len(two.made()) == made0 + 1, '★單張改了歸屬再送：不顯示成功、寫原單號（選「%s」）' % choice)
                n0 = len(two.submits())
                dialog_button(a, choice)
                if choice == '放棄這筆':
                    a.wait_for_selector('[data-role="apv-card"]', timeout=8000)
                    check(len(two.submits()) == n0 and drafts(a) is None, '放棄：不送、清草稿、到我的單')
                    to_submit(a)
                    settle(a)
                    check(a.input_value('#f-amount') == '' and a.locator('[data-role="photo-picker"] img').count() == 0 and a.locator('[data-role="photo-again"]').count() == 0 and drafts(a) is None,
                          '★單張放棄後回送單畫面：空白表單，不留殘筆')
                else:
                    a.wait_for_timeout(300)
                    check('按「送出」' in a.inner_text('[data-role="send-msg"]') and a.input_value('#f-amount') == '320', '另送：內容留著，等他按送出')
                    need_new_photo(a, two.made()[made0]['id'], '單張另送')
                    a.reload()
                    a.wait_for_selector('#f-cost', timeout=10000)
                    settle(a)
                    check(drafts(a).get('prev_id') == two.made()[made0]['id'] and a.input_value('#f-amount') == '320', '另送後的草稿記著原單號')
                    need_new_photo(a, two.made()[made0]['id'], '單張另送後重新整理')
                    attach_new(a)
                    press_send(a)
                    a.wait_for_selector('[data-role="apv-card"]', timeout=8000)
                    subs = two.submits()
                    check(len(two.made()) == made0 + 2 and subs[-1]['client_id'] != subs[n0 - 1]['client_id'] and not two.made()[-1].get('cost_unit'), '★新 client_id 另開一張、算自己單位')
            # 舊格式的單筆草稿（沒有 prev_id）照常帶回，不出現提示
            to_submit(a)
            a.wait_for_selector('#f-amount', timeout=8000)
            check(a.locator('[data-role="photo-again"]').count() == 0, '送成功後的下一張沒有重附提示')
            a.fill('#f-amount', '1')
            settle(a)
            a.evaluate("() => { const k = Object.keys(localStorage).find((x) => /apv_draft_advance$/.test(x)); localStorage.setItem(k, JSON.stringify({ spend_date: '2026-10-15', category: 'misc', amount: '45', desc: 'old draft' })); }")
            a.reload()
            a.wait_for_selector('#f-cost', timeout=10000)
            settle(a)
            check(a.input_value('#f-amount') == '45' and a.input_value('#f-desc') == 'old draft' and a.locator('[data-role="photo-again"]').count() == 0, '★舊草稿（沒有新欄位）照常帶回')
            clear_storage(a)
            
            # ── ⑩ 衝突的每一筆都放棄 → 不留殘筆 ──────
            to_submit(a)
            a.wait_for_selector('[data-act="add-entry"]', timeout=8000)
            fill_single(a, '61')
            a.click('[data-act="add-entry"]')
            fill_row(a, 1, '62', 'mzt-js')
            settle(a)
            b = ctx.new_page()
            two.install(b)
            b.goto(base + '/index.html#/approvals/submit')
            b.wait_for_selector('[data-role="adv-entry"]', timeout=10000)
            settle(b)
            for i in (0, 1):
                rows(b).nth(i).locator('[data-role="photo-file"]').set_input_files(PHOTO)
                rows(b).nth(i).locator('[data-role="photo-picker"] img[alt="照片 1"]').wait_for(timeout=8000)
            press_send(a)
            a.wait_for_selector('[data-role="apv-card"]', timeout=8000)
            press_send(b)
            b.wait_for_function("() => document.querySelectorAll('[data-role=\"adv-entry\"][data-status=\"conflict\"]').length === 2", timeout=10000)
            n0 = len(two.submits())
            drop_entry(b, 0)
            b.wait_for_function("() => document.querySelectorAll('[data-role=\"adv-entry\"]').length === 1", timeout=8000)
            drop_entry(b, 0)
            b.wait_for_selector('#f-amount', timeout=8000)
            settle(b)
            check(rows(b).count() == 0 and b.input_value('#f-amount') == '' and drafts(b) is None and len(two.submits()) == n0 and b.inner_text('[data-role="send-btn"]') == '送出',
                  '★兩筆都放棄：回空白單筆畫面、草稿清掉、沒有再送')
            b.close()
            
            check(not errors and not two.leaked, '衝突流程沒有頁面錯誤、沒有流出請求：%s %s' % (errors, two.leaked))
            ctx.close()

            # ── ⑪ 單張結果未確認後轉多張：鎖住的第 1 筆用送出當時的內容（N3）；調職後再問不跳假警示（N1） ──
            three = CostMock(base)
            ctx, c, errors = open_page(browser, three, base, 'boss')

            def wipe():   # 先離開送單畫面（離開時會補存草稿）再清
                c.evaluate("location.hash = '#/approvals/mine'")
                c.wait_for_timeout(500)
                clear_storage(c)
            
            def unsure_single(amount):
                to_submit(c)
                c.wait_for_selector('[data-act="add-entry"]', timeout=8000)
                fill_single(c, amount, '原本送出的說明')
                c.select_option('#f-cost', 'mzt-js')
                press_send(c)
                c.wait_for_function("() => document.querySelector('[data-role=\"send-msg\"]').innerText !== ''", timeout=8000)

            def locked_first(amount, label):
                r = rows(c).nth(0)
                text = r.inner_text()
                check(statuses(c)[0] == 'unsure' and r.locator('input, select, textarea').count() == 0 and ('NT$ %s' % amount) in text and '原本送出的說明' in text, '★%s：第 1 筆鎖住、是當時送出的內容' % label)

            def send_both(label, made0, amount):
                fill_row(c, 1, '40', 'mala-gf')
                c.click('[data-act="send"]')
                c.wait_for_timeout(1200)
                if c.locator('.dialog-actions').count() == 0:
                    check(False, '★%s：整批送得出去（卡住：%s）' % (label, c.inner_text('[data-role="send-msg"]')))
                else:
                    dialog_button(c, '確定送出')
                    c.wait_for_timeout(1500)
                    got = [f['amount'] for f in three.made()[made0:]]
                    check(c.locator('[data-role="apv-card"]').count() > 0 and got == [amount, 40] and drafts(c) is None, '★%s：兩張各一次、沒有衝突或重複：%s' % (label, got))
                wipe()

            made0 = len(three.made())
            three.plan = ['lost']
            unsure_single('320')
            c.fill('#f-amount', '')
            c.fill('#f-desc', '')
            c.click('[data-act="add-entry"]')
            locked_first('320', '清掉金額與說明後再加一筆')
            check('保留當時送出的內容' in rows(c).nth(0).inner_text(), '有改過就講明保留的是送出的那份')
            send_both('清掉欄位後（原本已收下）', made0, 320)

            made0 = len(three.made())
            three.plan = ['drop']
            unsure_single('330')
            c.fill('#f-amount', '999')
            c.click('[data-act="add-entry"]')
            locked_first('330', '改了金額後再加一筆')
            send_both('改了金額（原本沒收到）', made0, 330)

            made0 = len(three.made())
            three.plan = ['lost']
            unsure_single('340')
            c.set_input_files('[data-role="photo-file"]', PHOTO)
            c.wait_for_selector('[data-role="photo-picker"] img[alt="照片 2"]', timeout=8000)
            c.click('[data-act="add-entry"]')
            locked_first('340', '多加一張照片後再加一筆')
            send_both('多加照片（原本已收下）', made0, 340)

            # 重送拿到「確定沒收到」的回應 → 解除未確認，改好的內容照常帶進第 1 筆、可改
            three.plan = ['drop', 'bad']
            unsure_single('350')
            press_send(c)
            c.wait_for_function("() => document.querySelector('[data-role=\"send-msg\"]').innerText.indexOf('不在你負責') !== -1", timeout=8000)
            c.fill('#f-amount', '360')
            c.click('[data-act="add-entry"]')
            check(statuses(c)[0] != 'unsure' and rows(c).nth(0).locator('[data-bf="amount"]').count() == 1 and rows(c).nth(0).locator('[data-bf="amount"]').input_value() == '360',
                  '★確定沒收到之後：第 1 筆可改、是改好的內容：%s' % statuses(c))
            settle(c)
            wipe()

            # 調進原單歸屬的那家店之後，重新整理再問
            to_submit(c)
            c.wait_for_selector('[data-act="add-entry"]', timeout=8000)
            fill_single(c, '70')
            c.click('[data-act="add-entry"]')
            fill_row(c, 1, '80', 'mzt-js')
            three.plan = ['ok', 'lost', 'drop']
            press_send(c)
            c.wait_for_function("() => document.querySelectorAll('[data-role=\"adv-entry\"][data-status=\"unsure\"]').length === 1 && !document.querySelector('[data-role=\"send-btn\"]').disabled", timeout=10000)
            made1 = len(three.made())
            three.apv_state['cost_by']['boss'] = {'on': True, 'own': UNITS[0], 'units': UNITS[1:]}
            c.reload()
            c.wait_for_selector('[data-role="adv-entry"]', timeout=10000)
            settle(c)
            press_send(c)
            c.wait_for_timeout(1500)
            check(c.locator('[data-role="apv-card"]').count() > 0 and c.locator('[data-role="adv-entry"][data-status="warn"]').count() == 0 and len(three.made()) == made1,
                  '★調進金山後再問：已送出、不叫他撤回重送：%s' % (statuses(c) if c.locator('[data-role="adv-entry"]').count() else ''))
            check(not errors and not three.leaked, '轉多張流程沒有頁面錯誤、沒有流出請求：%s %s' % (errors, three.leaked))
            ctx.close()

            # ── ⑥ 匯款清單、月底清單 ────────────────────────
            class ListMock(CostMock):
                def apv_action(self, action, payload, token=''):
                    cu = {'unit': 'mzt-js', 'unit_name': '新竹金山', 'brand_name': '墨竹亭'}
                    if action == 'apvRemitList':
                        row = {'id': 'APV-261018-700', 'rev': 1, 'type_name': '個人代墊', 'kind': 'form', 'unit': 'mzt-js', 'unit_name': '新竹金山', 'payee': '測試區督導（DZY930）',
                               'desc': '幫金山墊的燈管', 'category': '雜支', 'amount': 800, 'date': '2026-11-10', 'date_label': '預定匯款日', 'state': 'pending', 'self_pay': True, 'own': False, 'mine': True,
                               'accountants': [], 'sender': {'emp': 'DZY930', 'name': '測試區督導', 'unit_name': '墨竹亭品牌辦公室'}, 'sender_unit': OWN, 'cost_brand_name': '墨竹亭'}
                        return {'ok': True, 'data': {'rows': [row], 'summary': {'pending': 1, 'paid': 0, 'pending_total': 800, 'mine': 1}}}
                    if action == 'apvAdvMonthlyList':
                        return {'ok': True, 'data': {'on': True, 'lists': [self.month(False)]}}
                    if action == 'apvAdvMonthlyGet':
                        return {'ok': True, 'data': {'list': self.month(True, cu)}}
                    return super().apv_action(action, payload, token)

                def month(self, full, cu=None):
                    m = {'id': 'ADM-202610-DZY930', 'month': '2026-10', 'status': 'signing', 'rev': 1, 'step': 0, 'count': 2, 'total': 1300, 'created_at': apv_mock.NOW, 'updated_at': apv_mock.NOW,
                         'sender': {'emp': 'DZY930', 'name': '測試區督導', 'unit_name': '墨竹亭品牌辦公室', 'brand_name': '墨竹亭', 'dept_name': ''},
                         'steps': [{'role': 'adv_area', 'label': '營運總監', 'status': 'pending', 'candidates': []}], 'can': {'decide': False, 'resend': False}}
                    if full:
                        base_item = {'form_rev': 1, 'submitted_at': apv_mock.NOW, 'category': 'misc', 'status': 'signing', 'need': [], 'valid': True}
                        m.update(total_valid=1300, events=[], items=[dict(base_item, form_id='APV-1', date='2026-10-01', desc='自己單位的', amount=500),
                                                                     dict(base_item, form_id='APV-2', date='2026-10-02', desc='替金山墊的', amount=800, cost_unit=cu)],
                                 by_unit=[dict(OWN, count=1, total=500), dict(cu, count=1, total=800)])
                    return m

            lm = ListMock(base)
            ctx, adm, errors = open_page(browser, lm, base, 'admin')
            adm.evaluate("location.hash = '#/remit/list'")
            adm.wait_for_selector('[data-role="remit-row"]', timeout=10000)
            row = adm.inner_text('[data-role="remit-row"]')
            check('送件人單位：墨竹亭・墨竹亭品牌辦公室（替 墨竹亭・新竹金山 代墊）' in row, '★匯款清單：看得到送件人單位與歸屬單位：%s' % row.replace('\n', '｜'))
            adm.set_viewport_size({'width': 375, 'height': 800})
            adm.wait_for_timeout(300)
            check(overflow(adm) <= 375 and '送件人單位' in adm.inner_text('[data-role="remit-row"]'), '手機 375 匯款清單：有送件人單位、不橫向捲動（%d）' % overflow(adm))
            adm.set_viewport_size({'width': 1280, 'height': 900})
            adm.evaluate("location.hash = '#/approvals/mine'")   # 「我的單」自己讀 apvAdvMonthlyList
            adm.wait_for_selector('[data-role="apv-monthly-card"]', timeout=10000)
            adm.click('[data-role="apv-monthly-card"]')
            adm.wait_for_selector('[data-role="monthly-detail-body"]', timeout=8000)
            body = adm.inner_text('[data-role="monthly-detail-body"]')
            check('替 墨竹亭・新竹金山 代墊' in body and '依費用歸屬單位小計' in body and '墨竹亭・新竹金山：1 筆，NT$ 800' in body, '★月底清單：逐筆標示＋依歸屬單位小計')
            check(not errors and not lm.leaked, '清單畫面沒有頁面錯誤、沒有流出請求：%s %s' % (errors, lm.leaked))
            ctx.close()

            # ── ⑦ 手機 ────────────────────────────────────
            for width in (375, 390):
                mm = CostMock(base)
                ctx, page, errors = open_page(browser, mm, base, 'boss', width, 844)
                page.evaluate("location.hash = '#/approvals/submit'")
                page.wait_for_selector('#f-cost', timeout=10000)
                page.select_option('#f-cost', 'yiwu-js')
                fill_single(page, '1200')
                check(overflow(page) <= width, '手機 %d 單筆（有歸屬單位欄）不橫向捲動（%d）' % (width, overflow(page)))
                shot(page, 'single-%d' % width)
                page.click('[data-act="add-entry"]')
                fill_row(page, 1, '900', 'mala-gf')
                check(overflow(page) <= width, '★手機 %d 兩筆不橫向捲動（%d）' % (width, overflow(page)))
                shot(page, 'multi-%d' % width)
                page.click('[data-act="send"]')
                page.wait_for_selector('.dialog-actions', timeout=8000)
                check(overflow(page) <= width, '手機 %d 確認框不橫向捲動' % width)
                shot(page, 'confirm-%d' % width)
                mm.plan = ['ok', 'bad']
                dialog_button(page, '確定送出')
                page.wait_for_function("() => document.querySelector('[data-role=\"adv-entry\"][data-status=\"failed\"]') !== null", timeout=10000)
                page.wait_for_timeout(300)
                check(overflow(page) <= width, '手機 %d 部分失敗畫面不橫向捲動' % width)
                shot(page, 'partial-%d' % width)
                check(not errors and not mm.leaked, '手機 %d 沒有頁面錯誤、沒有流出請求：%s' % (width, errors))
                ctx.close()
            browser.close()
    finally:
        httpd.shutdown()
        if old_httpd:
            old_httpd.shutdown()
    finish()


if __name__ == '__main__':
    main()
