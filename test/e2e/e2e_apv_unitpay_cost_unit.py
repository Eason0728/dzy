#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e：單位請款比照個人代墊（docs/approvals/unitpay-cost-unit.md）。全部假名、零真實網路。
表單簽核、匯款清單的後端動作交給 apv_unitpay_gas_bridge.mjs（真的 .gs 放在 node vm、記憶體假資料）。

① 主管選別的單位送單 → 預告寫出第 2 關是哪個單位的會計 → 第 1 關核准 → 歸屬單位會計核准 → 財務部主管核准 → 匯款清單出現在歸屬單位。
② 一次送 3 張（不同歸屬、其中兩張自訂類別）。
③ 單張自訂類別，我的單、待我簽明細看得到名稱。
每個畫面在 1280／390／320 檢查沒有橫向捲動與超出畫面的欄位；截圖存 APV_UP_SHOTS（預設系統暫存資料夾 apv-unitpay-shots，不進 repo）。
"""
import datetime
import json
import os
import random
import subprocess
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import apv_mock
import common
from common import MockBackend, check, finish, login, start_server

from playwright.sync_api import sync_playwright

PORT = int(os.environ.get('E2E_PORT') or random.randint(41000, 49000))
SHOT_DIR = os.environ.get('APV_UP_SHOTS') or os.path.join(tempfile.gettempdir(), 'apv-unitpay-shots')
BRIDGE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'apv_unitpay_gas_bridge.mjs')
PHOTO = {'name': 'r.jpg', 'mimeType': 'image/jpeg', 'buffer': __import__('base64').b64decode(apv_mock.TINY_JPEG_B64)}
WIDTHS = ((1280, 900), (390, 844), (320, 720))
TODAY = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8))).date()
SPEND = (TODAY - datetime.timedelta(days=3)).isoformat()
PAY = (TODAY + datetime.timedelta(days=5)).isoformat()

for key, uid, name, role, perms in (('upboss', 'u930', '測試斗', 'staff', ['platform.self']), ('uphead', 'u924', '測試亢', 'staff', ['platform.self']),
                                    ('upacct', 'u928', '測試尾', 'remit', ['platform.self', 'platform.remit']), ('upfin', 'u912', '測試丑', 'remit', ['platform.self', 'platform.remit'])):
    common.USERS[key] = {'password': 'e2e-' + key, 'user': {'id': uid, 'name': name, 'role': role, 'node': ''}, 'perms': perms}


class Bridge:
    def __init__(self):
        self.p = subprocess.Popen(['node', BRIDGE], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        assert json.loads(self.p.stdout.readline()).get('ready')
        self.calls = []

    def send(self, obj):
        self.p.stdin.write(json.dumps(obj, ensure_ascii=False) + '\n')
        self.p.stdin.flush()
        return json.loads(self.p.stdout.readline())

    def call(self, who, action, payload=None):
        self.calls.append((who, action, payload or {}))
        return self.send({'who': who, 'action': action, 'payload': payload or {}})

    def close(self):
        try:
            self.p.stdin.close()
            self.p.wait(timeout=5)
        except Exception:
            self.p.kill()


class UpMock(MockBackend):
    def __init__(self, base, bridge):
        super().__init__(base)
        self.bridge = bridge

    def apv_action(self, action, payload, token=''):
        if not action.startswith('apv'):
            return None
        return self.bridge.call((token or '').replace('e2e-token-', ''), action, payload)

    def dispatch(self, backend, body):
        if backend == 'svc' and self.last_url.endswith('apv-file-put'):
            return self.bridge.send({'bridge': 'upload', 'who': (body.get('token') or '').replace('e2e-token-', '')})
        return super().dispatch(backend, body)


def open_page(browser, mock, base, user):
    ctx = browser.new_context(viewport={'width': 1280, 'height': 900})
    page = ctx.new_page()
    mock.install(page)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    login(page, base, user)
    return ctx, page, errors


def go(page, hash_):
    page.evaluate("location.hash = '%s'" % hash_)
    page.wait_for_timeout(500)


OVERFLOW_JS = """() => {
  const w = document.documentElement.clientWidth;
  const bad = [];
  document.querySelectorAll('[data-role="view-content"] input, [data-role="view-content"] select, [data-role="view-content"] textarea, [data-role="view-content"] button, [data-role="view-content"] dd, [data-role="view-content"] .apv-st-t, [data-role="view-content"] .apv-st-s').forEach((e) => {
    const r = e.getBoundingClientRect();
    if (!r.width || e.closest('[hidden]') || e.closest('.table-wrap') || e.closest('.apl-tagrow')) return;   // .apl-tagrow＝手機版篩選列，本來就左右滑
    if (r.right > w + 1 || r.left < -1) bad.push((e.id || e.className || e.tagName) + ' ' + Math.round(r.left) + '-' + Math.round(r.right));
  });
  return { scroll: document.documentElement.scrollWidth, width: window.innerWidth, bad: bad.slice(0, 6) };
}"""


def shots(page, name, before=None):
    os.makedirs(SHOT_DIR, exist_ok=True)
    for w, h in WIDTHS:
        page.set_viewport_size({'width': w, 'height': h})
        page.wait_for_timeout(300)
        if before:
            before()
        m = page.evaluate(OVERFLOW_JS)
        check(m['scroll'] <= m['width'] and not m['bad'], '%s %d：沒有橫向捲動、沒有超出畫面的欄位 %s' % (name, w, '' if not m['bad'] else m['bad']))
        page.screenshot(path=os.path.join(SHOT_DIR, '%s-%d.png' % (name, w)), full_page=True)
    page.set_viewport_size({'width': 1280, 'height': 900})
    page.wait_for_timeout(200)


def to_unitpay(page):
    go(page, '#/approvals/mine')
    go(page, '#/approvals/submit')
    page.wait_for_selector('[data-role="apv-submit"] [data-role="form"] .apv-intro', timeout=8000)
    page.click('[data-type="unitpay"]')
    page.wait_for_selector('#f-vname', timeout=8000)
    page.wait_for_selector('[data-role="cost-unit"]', timeout=8000)


def fill_single(page, amount, desc, cat='repair'):
    page.fill('#f-amount', amount)
    page.fill('#f-date', SPEND)
    page.fill('#f-pdate', PAY)
    page.select_option('#f-cat', cat)
    page.fill('#f-vname', '範例冷凍行')
    page.fill('#f-desc', desc)
    page.set_input_files('[data-role="photo-file"]', PHOTO)
    page.wait_for_selector('[data-role="photo-picker"] img[alt="照片 1"]', timeout=8000)


def fill_row(page, i, amount, vendor, desc, cost=None, custom=None):
    row = page.locator('[data-role="adv-entry"]').nth(i)
    row.locator('[data-bf="amount"]').fill(amount)
    row.locator('[data-bf="spend_date"]').fill(SPEND)
    row.locator('[data-bf="pay_date"]').fill(PAY)
    if custom:
        row.locator('[data-bf="category"]').select_option('__new')
        row.locator('[data-bf="category_note"]').fill(custom)
    else:
        row.locator('[data-bf="category"]').select_option('misc')
    row.locator('[data-bf="vendor_name"]').fill(vendor)
    if cost:
        row.locator('[data-bf="cost_unit"]').select_option(cost)
    row.locator('[data-bf="desc"]').fill(desc)
    row.locator('[data-role="photo-file"]').set_input_files(PHOTO)
    row.locator('img[alt="照片 1"]').wait_for(timeout=8000)


def confirm_send(page):
    page.click('[data-role="send-btn"]')
    page.wait_for_selector('.dialog .dialog-actions button:has-text("確定送出")', timeout=8000)
    text = page.inner_text('.dialog')
    page.click('.dialog .dialog-actions button:has-text("確定送出")')
    return text


def forms(bridge):
    return bridge.call('upboss', 'apvMine', {})['data']['forms']


def detail(bridge, fid):
    return bridge.call('admin', 'apvGet', {'id': fid})['data']['form']


def open_sign(page, fid):
    go(page, '#/approvals/mine')
    go(page, '#/approvals/sign')
    page.wait_for_selector('[data-role="apv-card"][data-id="%s"]' % fid, timeout=8000)
    page.click('[data-role="apv-card"][data-id="%s"]' % fid)
    page.wait_for_selector('[data-role="apv-foot"] [data-act="approve"]', timeout=8000)
    page.wait_for_selector('[data-role="detail-body"]', timeout=8000)


def approve(page):
    page.click('[data-role="apv-foot"] [data-act="approve"]')
    page.wait_for_selector('.dialog .dialog-actions button.btn-primary', timeout=8000)
    page.click('.dialog .dialog-actions button.btn-primary')
    page.wait_for_timeout(800)


def main():
    httpd, base = start_server(PORT)
    bridge = Bridge()
    errors = []
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            mock = UpMock(base, bridge)
            ctx, page, errs = open_page(browser, mock, base, 'upboss')

            # ① 選別的單位送單
            to_unitpay(page)
            opts = page.eval_on_selector_all('#f-cost option', 'els => els.map((e) => [e.value, e.textContent.trim(), e.disabled])')
            check([o[0] for o in opts][0] == 'mzt-hq' and {o[0] for o in opts} == {'mzt-hq', 'mzt-js', 'mzt-lzl'}, '費用歸屬單位：自己單位＋金山＋六張犁 %r' % opts)
            if 'no_acct' in bridge.call('upboss', 'apvCostUnits')['data']['unitpay']:
                lzl = [o for o in opts if o[0] == 'mzt-lzl'][0]
                check(lzl[2] is True and '還沒設單位會計' in lzl[1], '沒設單位會計的單位不能選 %r' % lzl)
            fill_single(page, '1200', '冷藏櫃壓縮機維修')
            page.wait_for_timeout(700)
            shots(page, '01-送單-自己單位')
            page.select_option('#f-cost', 'mzt-js')
            page.wait_for_function("() => /金山 單位會計/.test(document.querySelector('[data-role=\"route-body\"]').textContent)", timeout=8000)
            route = page.inner_text('[data-role="route-body"]')
            check('測試尾' in route, '預告第 2 關是金山的會計：%s' % route.replace('\n', ' '))
            shots(page, '02-送單-別單位')
            text = confirm_send(page)
            check('費用歸屬單位' in text and '金山 單位會計' in text, '確認框寫歸屬單位與第 2 關')
            page.wait_for_function("() => location.hash.indexOf('mine') !== -1", timeout=8000)
            page.wait_for_selector('[data-role="apv-card"]', timeout=8000)
            first = forms(bridge)[0]['id']
            check(detail(bridge, first)['cost_unit']['unit'] == 'mzt-js', '單上歸屬單位＝金山')

            # ② 一次送 3 張
            to_unitpay(page)
            page.click('[data-act="add-entry"]')
            page.click('[data-act="add-entry"]')
            check(page.locator('[data-role="adv-entry"]').count() == 3, '三張')
            fill_row(page, 0, '3000', '範例冷凍行', '排油管清洗', cost='mzt-js')
            fill_row(page, 1, '800', '範例招牌社', '招牌燈管', custom='招牌清洗')
            fill_row(page, 2, '12500', '範例水電行', '配電盤更換', cost='mzt-js', custom='水電緊急搶修工程')
            page.wait_for_timeout(700)
            shots(page, '03-送單-一次多張')
            before = len(forms(bridge))
            text = confirm_send(page)
            check(text.count('簽核：') == 3 and '範例招牌社' in text, '確認框逐筆列三張')
            page.wait_for_function("() => location.hash.indexOf('mine') !== -1", timeout=15000)
            made = forms(bridge)
            check(len(made) == before + 3, '多了三張，沒有多開')
            got = sorted((f['amount'], (f.get('cost_unit') or {}).get('unit', '')) for f in made if f['id'] != first)
            check(got == [(800, ''), (3000, 'mzt-js'), (12500, 'mzt-js')], '金額與歸屬逐張正確 %r' % got)
            sent = [c[2] for c in bridge.calls if c[1] == 'apvSubmit']
            check([p.get('batch') for p in sent[-3:]] == [{'n': 3, 'i': 1}, {'n': 3, 'i': 2}, {'n': 3, 'i': 3}] and 'batch' not in sent[0], '多張帶 batch、單張不帶')

            # ③ 單張自訂類別
            to_unitpay(page)
            page.select_option('#f-cat', '__new')
            page.fill('#f-catnote', '招牌清洗與燈箱維修保養')
            fill_single(page, '950', '燈箱清洗', cat='__new')
            page.wait_for_timeout(700)
            shots(page, '04-送單-自訂類別')
            confirm_send(page)
            page.wait_for_function("() => location.hash.indexOf('mine') !== -1", timeout=8000)
            page.wait_for_selector('[data-role="apv-card"]', timeout=8000)
            page.wait_for_timeout(800)
            shots(page, '05-我的單')
            custom = [f for f in forms(bridge) if f['amount'] == 950][0]['id']
            page.click('[data-role="apv-card"][data-id="%s"]' % custom)
            page.wait_for_selector('[data-role="detail-body"]', timeout=8000)
            check('招牌清洗與燈箱維修保養' in page.inner_text('[data-role="detail-body"]'), '我的單明細顯示自訂名稱')
            errors += errs
            ctx.close()

            # 第 1 關
            ctx, page, errs = open_page(browser, mock, base, 'uphead')
            open_sign(page, first)
            approve(page)
            check(detail(bridge, first)['route']['steps'][0]['status'] == 'done', '第 1 關核准')
            big = [f for f in bridge.call('uphead', 'apvTodo')['data']['sign'] if f['amount'] == 12500][0]['id']
            open_sign(page, big)
            approve(page)
            errors += errs
            ctx.close()

            # 第 2 關：歸屬單位的會計
            ctx, page, errs = open_page(browser, mock, base, 'upacct')
            open_sign(page, big)
            panel = page.inner_text('[data-role="detail-body"]')
            check('水電緊急搶修工程' in panel, '待我簽明細顯示自訂名稱')
            cu = page.inner_text('.apl-kv[data-role="cost-unit"]')
            check('費用歸屬' in cu and '金山' in cu, '待我簽看得出費用歸屬單位 %s' % cu.replace('\n', ' '))
            shots(page, '06-待我簽明細')
            open_sign(page, first)
            approve(page)
            check(detail(bridge, first)['route']['steps'][1]['status'] == 'done', '歸屬單位會計核准')
            open_sign(page, big)
            approve(page)
            errors += errs
            ctx.close()

            # 第 3 關後：匯款清單列在歸屬單位
            for fid in (first, big):
                g = detail(bridge, fid)
                r = bridge.call('upfin', 'apvDecide', {'id': fid, 'rev': g['rev'], 'step': g['step'], 'decision': 'approve'})
                check(r.get('ok') is True, '財務部主管核准 %s' % fid)
            ctx, page, errs = open_page(browser, mock, base, 'upacct')
            go(page, '#/remit/list')
            page.wait_for_selector('#remit-unit option[value="mzt-js"]', state='attached', timeout=10000)
            page.select_option('#remit-unit', 'mzt-js')
            page.wait_for_selector('[data-role="remit-row"][data-id="%s"]' % first, state='attached', timeout=8000)
            row = page.locator('[data-role="remit-row"][data-id="%s"]' % big).inner_text()
            check('水電緊急搶修工程' in page.locator('[data-role="remit-row"][data-id="%s"]' % big).text_content(), '匯款清單顯示自訂名稱')
            check('費用歸屬' in page.locator('[data-role="remit-row"][data-id="%s"]' % first).text_content() and '代墊' not in page.locator('[data-role="remit-row"][data-id="%s"]' % first).text_content(), '匯款清單出現在歸屬單位、寫費用歸屬 %s' % row.replace('\n', ' ')[:80])
            shots(page, '07-匯款清單')
            errors += errs
            ctx.close()

            check(not errors, '沒有頁面錯誤 %r' % errors[:3])
            check(not mock.leaked, '沒有流出去的請求 %r' % mock.leaked[:3])
            browser.close()
    finally:
        bridge.close()
        httpd.shutdown()
    finish()


if __name__ == '__main__':
    main()
