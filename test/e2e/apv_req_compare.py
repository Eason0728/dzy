#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""表單簽核清單改版：同一組假資料、同一串操作，量「送給後端的寫入請求（action＋payload）」與匯出 CSV，改版前後逐欄比對。

用法：
  python3 test/e2e/apv_req_compare.py old <改版前的程式樹根目錄> <輸出.json>   # 用舊畫面的選擇器（卡片上的按鈕）
  python3 test/e2e/apv_req_compare.py new <改版後的程式樹根目錄> <輸出.json>   # 用新畫面（點一列開面板、面板底部、「⋯」）
  兩個輸出檔 diff 應該完全相同（apvMine／apvTodo／apvGet 這類讀取不比，改版後讀取本來就不同：列表一律先讀、事由用 apvGet 補）。
操作：核准、退回（含原因）、已處理（非離職）、退回送件人、已處理（離職：登記最後上班日／只結案）、撤回、改派、作廢、匯出 CSV。
假資料取自 shots_apv_ui.py（全是虛構）；全程 mock、只連 127.0.0.1。
"""
import copy
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import common  # noqa: E402

mode, tree, out = sys.argv[1], os.path.abspath(sys.argv[2]), sys.argv[3]
common.ROOT = tree   # 要服務哪一棵程式樹（舊的＝git archive 出來的基準版）

import shots_apv_ui as S  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

# 改版前（基準 9a290c4）實際送出的寫入請求，逐筆寫死在這裡：新畫面一定要送出一模一樣的 action／payload（含確認步驟：退回、作廢、改派都先填原因；核准、撤回先按確定）
EXPECTED = [
    ['apvDecide', {'decision': 'reject', 'id': 'APV-261222-101', 'note': '金額與收據不符', 'rev': 1, 'step': 1}],
    ['apvDecide', {'decision': 'approve', 'id': 'APV-261220-102', 'rev': 1, 'step': 0}],
    ['apvHandle', {'id': 'APV-261221-203', 'note': '已處理完畢', 'result': 'done', 'rev': 1, 'step': None}],
    ['apvHandle', {'id': 'APV-261218-201', 'note': '品項要重寫', 'result': 'return', 'rev': 1, 'step': None}],
    ['apvHandle', {'id': 'APV-261217-202', 'leave': {'last_day': '2026-12-30'}, 'note': '交接完成', 'result': 'done', 'rev': 1, 'step': None}],
    ['apvHandle', {'id': 'APV-261217-208', 'leave': {'skip': True}, 'note': '本人改留任', 'result': 'done', 'rev': 1, 'step': None}],
    ['apvWithdraw', {'id': 'APV-261222-301', 'rev': 1, 'step': 0}],
    ['apvReassign', {'id': 'APV-261216-205', 'reason': '董事長本人送單，請總經理代簽', 'rev': 1, 'step': None, 'to': 'DZY905'}],
    ['apvVoid', {'id': 'APV-261213-403', 'reason': '重複送單', 'rev': 1, 'step': None}],
    ['apvExport', {'month': None}],   # month 填入執行當月
]
READS = {'apvMine', 'apvTodo', 'apvGet', 'apvList', 'apvAdvMonthlyList', 'apvAdvMonthlyGet'}
NEW = mode == 'new'


def dlg(page, label):
    page.locator('.dialog-actions .btn', has_text=label).click()


def goto(page, tab):
    page.evaluate("location.hash = '#/approvals/%s'" % tab)
    page.wait_for_selector('[data-role="apv-card"]', timeout=15000)
    page.wait_for_timeout(600)


def card(page, fid):
    return page.locator('[data-role="apv-card"][data-id="%s"]' % fid)


def press(page, fid, name):
    """點某張單的動作鈕：舊＝卡片上；新＝點一列開面板、點面板底部"""
    if NEW:
        from apv_list_helpers import act
        act(page, fid, name)
    else:
        card(page, fid).locator('[data-act="%s"]' % name).click()


def menu_press(page, fid, name):
    """全部單據的改派、作廢：舊＝卡片上；新＝該列的「⋯」"""
    if NEW:
        from apv_list_helpers import menu_act
        menu_act(page, fid, name)
    else:
        card(page, fid).locator('[data-act="%s"]' % name).click()


def gone(page, fid):
    page.wait_for_selector('[data-role="apv-card"][data-id="%s"]' % fid, state='detached', timeout=10000)


def main():
    httpd, base = common.start_server(9373)
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        ctx = browser.new_context(viewport={'width': 1384, 'height': 900})
        page = ctx.new_page()
        mock = S.M(base)
        # 多一張離職承辦單（走「只結案」）
        extra = copy.deepcopy([f for f in mock.apv_state['forms'] if f['id'] == 'APV-261217-202'][0])
        extra['id'] = 'APV-261217-208'
        extra['subject'] = {'emp': 'DZY958', 'name': '示範同仁壬'}
        mock.apv_state['forms'].append(extra)
        mock.apv_state['events'][extra['id']] = copy.deepcopy(mock.apv_state['events']['APV-261217-202'])
        mock.install(page)
        S.login(page, base, 'admin', '?ui=new')
        page.wait_for_timeout(500)

        # 待我簽：退回（含原因）、核准
        goto(page, 'sign')
        press(page, 'APV-261222-101', 'reject')
        page.fill('#apv-reason', '金額與收據不符')
        dlg(page, '退回')
        gone(page, 'APV-261222-101')
        press(page, 'APV-261220-102', 'approve')
        dlg(page, '確定')
        gone(page, 'APV-261220-102')

        # 待我辦：已處理（非離職）、退回送件人、離職（登記／只結案）
        goto(page, 'handle')
        press(page, 'APV-261221-203', 'done')
        page.fill('#apv-reason', '已處理完畢')
        dlg(page, '已處理')
        gone(page, 'APV-261221-203')
        press(page, 'APV-261218-201', 'return')
        page.fill('#apv-reason', '品項要重寫')
        dlg(page, '退回')
        gone(page, 'APV-261218-201')
        press(page, 'APV-261217-202', 'done')
        page.wait_for_selector('[data-role="leave-dialog"]', timeout=8000)
        page.fill('#apv-leave-day', '2026-12-30')
        page.fill('#apv-reason', '交接完成')
        dlg(page, '登記離職並結案')
        gone(page, 'APV-261217-202')
        press(page, 'APV-261217-208', 'done')
        page.wait_for_selector('[data-role="leave-dialog"]', timeout=8000)
        page.fill('#apv-reason', '本人改留任')
        dlg(page, '只結案，不登記離職')
        gone(page, 'APV-261217-208')

        # 我的單：撤回
        goto(page, 'mine')
        press(page, 'APV-261222-301', 'withdraw')
        dlg(page, '確定')
        page.wait_for_selector('[data-role="apv-card"][data-id="APV-261222-301"][data-status="withdrawn"]', timeout=10000)

        # 全部單據：改派、作廢、匯出
        goto(page, 'all')
        menu_press(page, 'APV-261216-205', 'reassign')
        page.fill('#apv-to', 'DZY905')
        page.fill('#apv-reason', '董事長本人送單，請總經理代簽')
        dlg(page, '改派')
        page.wait_for_timeout(800)
        menu_press(page, 'APV-261213-403', 'void')
        page.fill('#apv-reason', '重複送單')
        dlg(page, '作廢')
        page.wait_for_selector('[data-role="apv-card"][data-id="APV-261213-403"][data-status="voided"]', timeout=10000)
        with page.expect_download() as dl:
            page.click('[data-role="apv-export"]')
        raw = open(dl.value.path(), 'rb').read()
        calls = [[c[0], c[1]] for c in mock.apv_state['calls'] if (c[0] not in READS or c[0] == 'apvExport') and c[0] != 'apvRemitSummary']
        res = {'mode': mode, 'calls': calls, 'csv_hex': raw.hex(), 'csv_text': raw.decode('utf-8-sig')}
        browser.close()
    httpd.shutdown()
    open(out, 'w', encoding='utf-8').write(json.dumps(res, ensure_ascii=False, indent=1, sort_keys=True))
    print('寫入請求 %d 筆、CSV %d bytes → %s' % (len(calls), len(raw), out))
    for c in calls:
        print('  ', c[0], json.dumps(c[1], ensure_ascii=False, sort_keys=True))
    import time as _t
    exp = copy.deepcopy(EXPECTED)
    exp[-1][1]['month'] = _t.strftime('%Y-%m', _t.gmtime(_t.time() + 8 * 3600))
    same = calls == exp
    print('%s：寫入請求（action、payload、順序）與改版前逐筆相同（共 %d 筆）' % ('PASS' if same else 'FAIL', len(exp)))
    csv_ok = raw[:3] == b'\xef\xbb\xbf' and res['csv_text'].split('\r\n')[0].startswith('單號,版次,種類,單位,送件人,金額')
    print('%s：匯出 CSV 有 BOM、表頭照舊' % ('PASS' if csv_ok else 'FAIL'))
    sys.exit(0 if same and csv_ok else 1)


main()
