#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""營運巡檢改外觀：同一組假資料、同一串操作，量「送給後端的寫入請求（action＋payload）」，改版前後逐欄比對。

用法：
  python3 test/e2e/insp_req_compare.py old <改版前的程式樹根目錄> <輸出.json>   # 舊畫面的選擇器（一題一個大格子、按鈕都攤在外面）
  python3 test/e2e/insp_req_compare.py new <改版後的程式樹根目錄> <輸出.json>   # 新畫面（點一題變格子、上移下移刪除在「⋯」、權重在左邊）
  兩個輸出檔 diff 應該完全相同。
操作（題目設定，最後按一次存檔，比 inspBankSave 的整包 payload）：改題目文字、改給分方式、改每項分數（加分項、加重扣分）、
  切加分項（打勾↔自由填寫）、加重扣分分類、題目上移／下移／刪除、新增題目、改分類權重、分類上移／下移、改表頭。
另比：巡檢作廢（完整報告頁的作廢鈕；新畫面另外走清單面板的「⋯」）、新增巡檢按「開始」送的 inspBankGet、清單換門市／月份送的 inspList。
全程 mock、只連 127.0.0.1；時間與亂數固定（新增分類的亂數 id 另外標準化成 NEW1、NEW2…）。
"""
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import common  # noqa: E402

mode, tree, out = sys.argv[1], os.path.abspath(sys.argv[2]), sys.argv[3]
common.ROOT = tree   # 要服務哪一棵程式樹

import shots_insp_ui as S  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

NEW = mode == 'new'
CATS = '[data-keep=inspection] [data-role=cats] > .ip-item'


def cat(page, ci):
    return page.locator(CATS).nth(ci)


def open_item(page, ci, ii):
    if not NEW:
        return cat(page, ci)
    row = cat(page, ci).locator('[data-role=item]').nth(ii)
    if row.locator('[data-act=text]').count() == 0:
        row.click()
        row.locator('[data-act=text]').wait_for()
    return row


def field(page, ci, ii, act):
    """某一題的欄位（text／type／points／max）"""
    if NEW:
        return open_item(page, ci, ii).locator('[data-act=%s]' % act)
    return cat(page, ci).locator('.ip-ev').nth(ii).locator('[data-act=%s]' % act)   # 舊畫面每題一個 .ip-ev 區塊（points／max 不是每題都有）


def item_act(page, ci, ii, act):
    if NEW:
        row = cat(page, ci).locator('[data-role=item]').nth(ii)
        row.locator('[data-role=dots]').click()
        row.locator('[data-act=%s]' % act).click()
    else:
        cat(page, ci).locator('[data-act=%s]' % act).nth(ii).click()


def cat_act(page, ci, act):
    if NEW:
        cat(page, ci).locator('.ipb-cathd [data-role=dots]').click()
        cat(page, ci).locator('.ipb-cathd [data-act=%s]' % act).click()
    else:
        cat(page, ci).locator('[data-act=%s]' % act).click()


def weight(page, ci, v):
    if NEW:
        page.locator('[data-keep=inspection] [data-act=weight][data-ci="%d"]' % ci).fill(str(v))
    else:
        cat(page, ci).locator('[data-act=weight]').fill(str(v))


def tab(page, tid):
    page.locator('[data-keep=inspection] [data-tab=%s]' % tid).click()
    page.wait_for_timeout(200)


def goto(page, base, view):
    page.goto('about:blank')
    page.goto(base + '/index.html?ui=new#/inspection/' + view)


def confirm(page, label='確定'):
    page.locator('.dialog button', has_text=label).click()


def norm(obj, ids):
    """新增分類的亂數 id → NEW1、NEW2…（兩棵樹各跑一次、亂數序列不同也能比）"""
    s = json.dumps(obj, ensure_ascii=False, sort_keys=True)
    for k, rid in enumerate(ids):
        s = s.replace(rid, 'NEW%d' % (k + 1))
    return json.loads(s)


def main():
    httpd, base = common.start_server(S.free_port(9382))
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        ctx = browser.new_context(viewport={'width': 1384, 'height': 900})
        page = ctx.new_page()
        mock = S.M(base, 'normal')
        S.prepare(ctx, page, mock)
        S.login(page, base, 'admin', '?ui=new')
        page.wait_for_timeout(3500)
        forms0 = mock.forms
        # 找經營評鑑裡「加分項」分類的位置、菜色裡「加重扣分」分類的位置（由假資料算，不寫死）
        def cat_idx(fid, role, n=0):
            f = next(f for f in forms0 if f['id'] == fid)
            return [i for i, c in enumerate(f['categories']) if c['role'] == role][n]

        # ── 題目設定 ──
        goto(page, base, 'bank')
        page.wait_for_selector(CATS, timeout=15000)
        page.wait_for_timeout(300)
        # 服務表：改字、改給分方式、上移、下移、刪除、新增、權重、分類移動、加分項／加重扣分分類
        field(page, 0, 0, 'text').fill('改過的題目一')
        field(page, 0, 1, 'type').select_option('binary')
        field(page, 0, 2, 'type').select_option('critical')
        item_act(page, 1, 3, 'itemup')
        item_act(page, 1, 1, 'itemdown')
        item_act(page, 0, 3, 'itemdel')
        cat(page, 2).locator('[data-act=additem]').click()
        n2 = cat(page, 2).locator('[data-role=item]').count() if NEW else cat(page, 2).locator('[data-act=text]').count()
        field(page, 2, n2 - 1, 'text').fill('新增的題目')
        weight(page, 0, 30)
        weight(page, 1, 30)
        cat_act(page, 1, 'catup')
        cat_act(page, 0, 'catdown')
        n_before = page.locator(CATS).count()
        page.locator('[data-keep=inspection] [data-act=addcat][data-role-v=bonus]').click()
        field(page, n_before, 0, 'type').select_option('bonus_free')
        field(page, n_before, 0, 'points').fill('3')
        field(page, n_before, 0, 'max').fill('4')
        field(page, n_before, 0, 'text').fill('新加分項')
        page.locator('[data-keep=inspection] [data-act=addcat][data-role-v=penalty]').click()
        field(page, n_before + 1, 0, 'points').fill('12')
        field(page, n_before + 1, 0, 'text').fill('新加重扣分')
        cat(page, n_before).locator('[data-act=additem]').click()
        field(page, n_before, 1, 'text').fill('第二個加分')
        field(page, n_before, 1, 'type').select_option('bonus')     # 自由填寫→打勾（切加分項）
        field(page, n_before, 1, 'points').fill('5')
        page.locator('[data-keep=inspection] [data-role=heading]').fill('改過的表頭')
        # 經營評鑑：加分項的分數
        tab(page, 'management')
        bi = cat_idx('management', 'bonus')
        field(page, bi, 0, 'points').fill('8')
        field(page, bi, 1, 'max').fill('3')
        field(page, bi, 1, 'type').select_option('bonus')           # 自由填寫→打勾
        # 菜色：加重扣分的分數
        tab(page, 'food')
        pi = cat_idx('food', 'penalty')
        field(page, pi, 0, 'points').fill('15')
        # 環境：刪一個分類（確認步驟），再放棄不存也不影響
        tab(page, 'environment')
        cat_act(page, 0, 'catdel')
        confirm(page)
        # 存檔（第一次權重合計不是 100% 會被前端擋下：環境刪了一個評分分類）
        page.wait_for_timeout(300)
        page.locator('[data-keep=inspection] [data-act=save]').click()
        page.wait_for_timeout(500)
        blocked_first = len([c for c in mock.calls_insp if c[0] == 'inspBankSave']) == 0
        # 補回合計 100%（把剩下的評分分類權重改成合計 100）
        env = page.locator(CATS)
        n_env = env.count()
        sc = [i for i in range(n_env) if (cat(page, i).locator('.ipb-role', has_text='評分題').count() if NEW else cat(page, i).locator('strong', has_text='評分題').count())]
        base_w = 100 // len(sc)
        for k, i in enumerate(sc):
            weight(page, i, base_w if k < len(sc) - 1 else 100 - base_w * (len(sc) - 1))
        page.locator('[data-keep=inspection] [data-act=save]').click()
        page.wait_for_function("()=>document.querySelector('.toast-stack') && document.querySelector('.toast-stack').innerText.includes('題目已存檔')", timeout=10000)

        saves = [c for c in mock.calls_insp if c[0] == 'inspBankSave']
        new_ids = []
        for c in saves:
            for f in c[1]['forms']:
                for cc in f['categories']:
                    if re.fullmatch(r'c[0-9a-z]{6,}', cc['id']) and cc['id'] not in [x['id'] for g in forms0 for x in g['categories']]:
                        new_ids.append(cc['id'])
        res = {'bank_save_first_attempt_blocked_by_front_check': blocked_first,
               'bank_saves': [norm(c, new_ids) for c in saves]}

        # ── 作廢（完整報告頁）、新增巡檢開始、清單篩選 ──
        mark = len(mock.calls_insp)
        goto(page, base, 'list')
        page.wait_for_selector('[data-keep=inspection] [data-role=month]', timeout=15000)
        if NEW:
            page.fill('[data-keep=inspection] [data-role=month]', '')
            page.dispatch_event('[data-keep=inspection] [data-role=month]', 'change')
        page.wait_for_selector('[data-keep=inspection] tbody tr', timeout=15000)
        page.select_option('[data-keep=inspection] [data-role=unit]', 'demo-2')
        page.wait_for_timeout(400)
        page.fill('[data-keep=inspection] [data-role=month]', '2026-11')
        page.dispatch_event('[data-keep=inspection] [data-role=month]', 'change')
        page.wait_for_timeout(500)
        lists = [c for c in mock.calls_insp[mark:] if c[0] == 'inspList']
        res['list_after_unit_and_month_filter'] = lists[-1]
        # 作廢：完整報告頁的作廢鈕（按取消不送、按確定才送）
        goto(page, base, 'list')
        page.goto(base + '/index.html?ui=new#/inspection/list?id=INS-DEMO-04')
        page.wait_for_selector('[data-keep=inspection] [data-act=void]', timeout=15000)
        mark2 = len(mock.calls_insp)
        page.locator('[data-keep=inspection] [data-act=void]').click()
        confirm(page, '取消')
        page.wait_for_timeout(300)
        res['void_cancel_sent_nothing'] = len([c for c in mock.calls_insp[mark2:] if c[0] == 'inspVoid']) == 0
        page.locator('[data-keep=inspection] [data-act=void]').click()
        confirm(page)
        page.wait_for_selector('[data-keep=inspection] [data-role=unit]', timeout=15000)
        page.wait_for_timeout(500)
        # 作廢：從清單
        if NEW:
            goto(page, base, 'list')
            page.wait_for_selector('[data-keep=inspection] [data-row="INS-DEMO-02"]', timeout=15000)
            page.locator('[data-keep=inspection] [data-row="INS-DEMO-02"]').click()
            page.wait_for_selector('[data-keep=inspection] [data-role=panel][data-open="1"] [data-role=dots]')
            page.locator('[data-keep=inspection] [data-role=panel] [data-role=dots]').click()
            page.locator('[data-keep=inspection] [data-role=panel] [data-act=void]').click()
            confirm(page, '取消')
            page.wait_for_timeout(300)
            page.locator('[data-keep=inspection] [data-role=panel] [data-role=dots]').click()
            page.locator('[data-keep=inspection] [data-role=panel] [data-act=void]').click()
            confirm(page)
        else:
            goto(page, base, 'list')
            page.wait_for_selector('[data-keep=inspection] [data-open]', timeout=15000)
            page.goto(base + '/index.html?ui=new#/inspection/list?id=INS-DEMO-02')
            page.wait_for_selector('[data-keep=inspection] [data-act=void]', timeout=15000)
            page.locator('[data-keep=inspection] [data-act=void]').click()
            confirm(page)
        page.wait_for_timeout(800)
        res['voids'] = [c for c in mock.calls_insp if c[0] == 'inspVoid']
        # 新增巡檢：選店、日期、按開始 → inspBankGet
        goto(page, base, 'fill')
        page.wait_for_selector('#ip-unit', timeout=15000)
        mark3 = len(mock.calls_insp)
        page.select_option('#ip-unit', 'demo-4')
        page.fill('#ip-date', '2026-12-20')
        page.locator('[data-keep=inspection] [data-act=start]').click()
        page.wait_for_selector('[data-keep=inspection] .ip-tab', timeout=15000)
        res['start'] = [c for c in mock.calls_insp[mark3:] if c[0] in ('inspBankGet',)]
        res['leaked'] = mock.leaked
        browser.close()
    httpd.shutdown()
    open(out, 'w', encoding='utf-8').write(json.dumps(res, ensure_ascii=False, indent=1, sort_keys=True))
    n_items = sum(len(c['items']) for f in res['bank_saves'][-1][1]['forms'] for c in f['categories'])
    print('inspBankSave %d 次（最後一包 %d 題）、作廢 %d 次、開始巡檢讀題庫 %s → %s' % (len(res['bank_saves']), n_items, len(res['voids']), [c[1] for c in res['start']], out))
    print('前端第一次存檔被擋（權重合計不是 100%%）：%s；作廢取消不送：%s' % (blocked_first, res['void_cancel_sent_nothing']))


main()
