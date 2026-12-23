#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""管理部門改外觀（盤點抽查、營運稽核）假資料預覽＋截圖＋橫向捲動量測（2026-12-22）。
全程 mock、店名全是虛構（測試一店…），沒有真名、沒有真實金額；只綁 127.0.0.1，page.route 擋掉所有外網。

用法：
  本機預覽（自己點，要在有螢幕的電腦上跑）：
    python3 test/e2e/shots_audit_ui.py --serve [埠] [--scene normal|done|many]
      → 開一個瀏覽器視窗、已用假會計帳號登入，網址印在終端機；關掉視窗就結束。縮到 860px 以下看手機版。
        資料全是示範假資料，時間固定在 2026-12-22（所以「本月」是 12 月）。「本月不抽查」會改這份假資料（只在記憶體，關掉就沒了）。
        （假後端是這個瀏覽器視窗自己攔截的，把網址貼到別的瀏覽器登不進去。）
      情境：normal＝3 家本月還沒做（有草稿、有不抽查、有低分）；done＝全部做完（黃色區塊不顯示）；many＝12 家店、7 家還沒做（黃色區塊收合＋「看全部」）。
  截圖＋量橫捲：
    python3 test/e2e/shots_audit_ui.py <輸出資料夾> [埠] [--pages 名稱關鍵字,關鍵字]   （--pages：只拍名稱含關鍵字的頁，例 盤點抽查填寫,盤點抽查報告）
      → 每個情境 × 每個頁面（PAGES）× 寬度 1384、390、320 各拍一張，量 scrollWidth <= innerWidth，
        結果寫 <輸出資料夾>/橫捲量測.txt；有一張超過就印 FAIL、結束碼 1。
埠只用 9361–9369。之後其他頁（填寫、報告…）要加進來：在 PAGES 加一筆（hash、等什麼出現）即可。
"""
import copy
import os
import socket
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import AUDIT_SECRET, USERS, MockBackend, login, start_server

from playwright.sync_api import sync_playwright

WIDTHS = [1384, 390, 320]
PIN = '2026-12-22T10:00:00+08:00'   # 預覽與截圖固定的「現在」：本月＝2026-12
STORE_NAMES = ['測試一店', '測試二店', '測試三店', '測試四店', '測試五店', '測試六店', '測試七店', '測試八店',
               '測試九店', '測試十店', '測試十一店', '測試十二店']
R = 'R'   # 輪休（盤點畫面叫不抽查）
N = None  # 沒有紀錄

# 1–11 月分數；12 月依情境另外給。每家店各有特色：t1 全綠、t2 有草稿、t3 沒草稿、t4 有不抽查、t5 前三個月沒資料、t6 橘、t7 紅、t8 滿分
STOCK = {
    't1': [96, 100, 95, 97, 100, 95, 98, 100, 96, 95, 97],
    't2': [91, 85, 95, 78, 92, 96, 100, 90, 93, 95, 92],
    't3': [88, 92, 95, 95, 84, 100, 96, 97, 90, 94, 95],
    't4': [96, 95, R, R, 94, 95, 96, R, 95, 100, 97],
    't5': [N, N, N, 97, 92, 90, 95, 95, 100, 96, 93],
    't6': [85, 80, 79, 88, 92, 91, 89, 94, 95, 96, 90],
    't7': [72, 75, 80, 85, 70, 79, 95, 60, 88, 91, 89],
    't8': [100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100],
    't9': [93, 95, 95, 96, 100, 100, 94, 95, 97, 96, 95],
    't10': [86, 90, 92, 88, 95, 95, 91, 96, 90, 92, 94],
    't11': [N, N, 95, 90, 85, 92, 96, 100, 95, 94, 90],
    't12': [97, 95, 100, 96, 95, 95, 100, 97, 95, 96, 100],
}
OPS = {
    't1': [95, 100, 95, 95, 95, 100, 95, 95, 100, 95, 95],
    't2': [84, 89, 79, 89, 95, 89, 95, 100, 89, 95, 95],
    't3': [79, 84, 84, 89, 74, 84, 89, 89, 95, 89, 89],
    't4': [89, 89, 95, 95, 89, R, 89, 95, 89, 95, 89],
    't5': [N, N, N, 63, 74, 79, 84, 79, 84, 89, 84],
    't6': [68, 74, 79, 84, 79, 89, 84, 89, 79, 84, 89],
    't7': [95, 95, 100, 95, 95, 100, 95, 95, 100, 100, 95],
    't8': [89, 84, 89, 95, 89, 89, 95, 89, 89, 95, 69],
    't9': [90, 92, 95, 94, 96, 91, 95, 97, 95, 93, 96],
    't10': [88, 90, 92, 85, 91, 95, 93, 90, 92, 94, 91],
    't11': [N, N, 85, 90, 92, 88, 94, 90, 95, 91, 89],
    't12': [95, 95, 100, 100, 95, 95, 100, 95, 100, 95, 100],
}
# 12 月：數字＝已做、'R'＝不抽查、None＝本月還沒做
DEC = {
    'normal': {
        'stock': {'t1': 96, 't2': N, 't3': N, 't4': R, 't5': N, 't6': 85, 't7': 72, 't8': 91},
        'ops': {'t1': 95, 't2': 84, 't3': N, 't4': 89, 't5': N, 't6': N, 't7': 95, 't8': 47},
    },
    'done': {
        'stock': {'t1': 96, 't2': 93, 't3': 96, 't4': R, 't5': 100, 't6': 85, 't7': 72, 't8': 91},
        'ops': {'t1': 95, 't2': 84, 't3': 89, 't4': 89, 't5': 84, 't6': 79, 't7': 95, 't8': 47},
    },
    'many': {
        'stock': {'t1': 96, 't2': N, 't3': N, 't4': R, 't5': N, 't6': 85, 't7': 72, 't8': 91, 't9': N, 't10': N, 't11': N, 't12': N},
        'ops': {'t1': 95, 't2': N, 't3': N, 't4': 89, 't5': N, 't6': N, 't7': 95, 't8': 47, 't9': N, 't10': N, 't11': N, 't12': N},
    },
}
TRACK = {'t3': 3, 't6': 2, 't7': 1}   # 營運稽核：各店最新一筆還在追蹤的項目數


# ---- 盤點抽查（第 2 批）用的假品項、假明細：全部虛構 ----
ITEM_NAMES = ['測試雞排', '測試寬粉', '測試花椒油', '測試鴨血', '測試豆皮', '測試杏鮑菇', '測試牛五花', '測試底醬', '測試冬粉', '測試米血',
              '測試豆腐', '測試金針菇', '測試高麗菜', '測試玉米筍', '測試火鍋肉片', '測試魚餃', '測試貢丸', '測試蛋餃', '測試凍豆腐', '測試海帶',
              '測試王子麵', '測試烏龍麵', '測試辣油', '測試醬油']
ITEM_UNITS = ['片', '包', '罐', '盒', '包', '包', '盒', '桶']
REASONS = ['盤點錯誤（門市盤錯）', '損耗未記', '單位混淆', '進出貨未入帳', '其他']
# 異常明細：(店, 月, 品項序號, 門市數, 複盤數, 原因)；累犯：品項 3（測試花椒油）最多次
ANOM = [('t2', '2026-07', 3, 6, 4, REASONS[1]), ('t3', '2026-08', 3, 8, 6, REASONS[1]), ('t6', '2026-09', 3, 5, 3, REASONS[0]),
        ('t7', '2026-10', 3, 9, 7, REASONS[2]), ('t6', '2026-11', 3, 6, 4, REASONS[1]), ('t6', '2026-11', 9, 12, 10, REASONS[3]),
        ('t3', '2026-10', 7, 4, 2, REASONS[0]), ('t7', '2026-11', 7, 3, 1, REASONS[4]), ('t2', '2026-09', 12, 20, 18, REASONS[0]),
        ('t3', '2026-11', 5, 30, 28, REASONS[2]), ('t7', '2026-08', 12, 14, 13, REASONS[1]), ('t2', '2026-11', 1, 40, 39, REASONS[0])]
DETAIL_MONTHS = {'t3': ['2026-10', '2026-11'], 't6': ['2026-11'], 't8': ['2026-11'], 't2': ['2026-11']}   # 這些店月有整份 20 列明細（報告用）


def stock_details(records):
    out = []
    recs = {r['record_key']: r for r in records}
    anom_keys = {}
    for st, mo, no, bk, rc, why in ANOM:
        anom_keys.setdefault('%s_%s' % (st, mo), []).append((no, bk, rc, why))
    for st, months in DETAIL_MONTHS.items():
        for mo in months:
            key = '%s_%s' % (st, mo)
            if key not in recs:
                continue
            bad = {no: (bk, rc, why) for no, bk, rc, why in anom_keys.get(key, [])}
            for no in range(1, 21):
                name, unit = ITEM_NAMES[no - 1], ITEM_UNITS[(no - 1) % len(ITEM_UNITS)]
                if no in bad:
                    bk, rc, why = bad[no]
                    out.append({'record_key': key, 'store': st, 'month': mo, 'item': name, 'unit': unit, 'book_qty': bk, 'recount_qty': rc, 'verdict': '異常', 'reason': why, 'note': ''})
                else:
                    out.append({'record_key': key, 'store': st, 'month': mo, 'item': name, 'unit': unit, 'book_qty': 10 + no, 'recount_qty': 10 + no, 'verdict': '正確', 'reason': '', 'note': ''})
    # 沒有整份明細的店月：只放異常那幾列（給「異常分析」用）
    for st, mo, no, bk, rc, why in ANOM:
        key = '%s_%s' % (st, mo)
        if key in recs and not (st in DETAIL_MONTHS and mo in DETAIL_MONTHS[st]):
            out.append({'record_key': key, 'store': st, 'month': mo, 'item': ITEM_NAMES[no - 1], 'unit': ITEM_UNITS[(no - 1) % len(ITEM_UNITS)],
                        'book_qty': bk, 'recount_qty': rc, 'verdict': '異常', 'reason': why, 'note': ''})
    # 報告頁要的金庫、異常說明：補在有整份明細的紀錄上
    for key, rec in recs.items():
        st, mo = key.split('_', 1)
        if st in DETAIL_MONTHS and mo in DETAIL_MONTHS[st]:
            rec.update({'change_fund': '正確', 'petty_cash': '正確', 'tip_amount': 1260, 'tip_match': '相符'})
            bad = [d for d in out if d['record_key'] == key and d['verdict'] == '異常']
            rec['sample_count'] = 20
            rec['correct_count'] = 20 - len(bad)
            rec['correct_rate'] = round((20 - len(bad)) * 100 / 20)
            rec['anomaly_text'] = '\n'.join('%d. %s 盤點 %s／複盤 %s %s（%s）' % (i + 1, d['item'], d['book_qty'], d['recount_qty'], d['unit'], d['reason']) for i, d in enumerate(bad))
            if bad:
                rec['note'] = '測試備註：複盤時已請店長確認。'
    return out


def _codes(scene):
    return list(DEC[scene]['stock'].keys())


def build_fixture(scene):
    """getAll 的回傳（扁平 {ok, config, items, records, details, ops_records, ops_details}）。資料全是虛構。"""
    codes = _codes(scene)
    stores = [{'code': c, 'name': STORE_NAMES[int(c[1:]) - 1], 'order': i + 1} for i, c in enumerate(codes)]
    records, ops_records, ops_details, items = [], [], [], []
    for c in codes:
        for src, out, kind in ((STOCK, records, 'stock'), (OPS, ops_records, 'ops')):
            vals = list(src[c]) + [DEC[scene][kind][c]]
            for m, v in enumerate(vals, 1):
                if v is None:
                    continue
                month = '2026-%02d' % m
                key = '%s_%s' % (c, month)
                if v == R:
                    out.append({'record_key': key, 'store': c, 'month': month, 'status': '輪休', 'audit_date': month + '-05'})
                elif kind == 'stock':
                    out.append({'record_key': key, 'store': c, 'month': month, 'status': '已稽核', 'audit_date': month + '-05',
                                'sample_count': 20, 'correct_count': round(v / 5), 'correct_rate': v, 'change_fund': '', 'petty_cash': '',
                                'tip_amount': '', 'tip_match': '', 'anomaly_text': '', 'note': ''})
                else:
                    out.append({'record_key': key, 'store': c, 'month': month, 'status': '已稽核', 'audit_date': month + '-05',
                                'pass_count': round(v * 19 / 100), 'total_count': 19, 'pass_rate': v, 'fail_summary': '', 'auditor': '測試稽核員'})
        # 營運稽核：最新一筆已稽核紀錄的追蹤項目
        last = [r for r in ops_records if r['store'] == c and r['status'] == '已稽核']
        if last and TRACK.get(c):
            lk = max(last, key=lambda r: r['month'])['record_key']
            for i in range(TRACK[c]):
                ops_details.append({'record_key': lk, 'store': c, 'month': lk.split('_')[1], 'item_id': 'c0g0i%d' % i, 'cat': '消防安全',
                                    'group': '逃生動線', 'text': '測試檢查項目%d' % (i + 1), 'verdict': '未完成', 'track': True, 'note': '測試說明'})
        for n in range(1, 25):
            items.append({'store': c, 'name': ITEM_NAMES[n - 1], 'unit': ('' if (c == 't3' and n == 7) else ITEM_UNITS[(n - 1) % len(ITEM_UNITS)]), 'active': True})
    details = stock_details(records)
    all_stores = [dict(s, active=True) for s in stores] + [{'code': 'tx', 'name': '測試停用店', 'order': len(stores) + 1, 'active': False}]
    return {'ok': True, 'config': {'reasons': REASONS, 'change_fund_std': 10000, 'petty_cash_std': 10000, 'stores': stores, 'all_stores': all_stores, 'accountant_ok': True},
            'items': items, 'records': records, 'details': details, 'ops_records': ops_records, 'ops_details': ops_details}


class M(MockBackend):
    """audit 假後端：getAll 回我們的假資料；markRest／markOpsRest／cancelOpsRest 寫進記憶體（預覽時按得到結果）。"""

    def __init__(self, base, scene='normal'):
        super().__init__(base)
        self.scene = scene
        self.audit_fixture = build_fixture(scene)
        augment_ops_fill(self.audit_fixture, scene)
        self.writes = []

    def dispatch(self, backend, body):
        if backend == 'audit' and body.get('code') == AUDIT_SECRET and body.get('action') == 'markRest':
            self.calls.append((backend, 'markRest'))
            self.writes.append(copy.deepcopy(body))
            key = '%s_%s' % (body['store'], body['month'])
            recs = [r for r in self.audit_fixture['records'] if r['record_key'] != key]
            recs.append({'record_key': key, 'store': body['store'], 'month': body['month'], 'status': '輪休', 'audit_date': '2026-12-22'})
            self.audit_fixture['records'] = recs
            return {'ok': True}
        if backend == 'audit' and body.get('code') == AUDIT_SECRET and body.get('action') in ('markOpsRest', 'cancelOpsRest'):
            self.calls.append((backend, body['action']))
            self.writes.append(copy.deepcopy(body))
            key = '%s_%s' % (body['store'], body['month'])
            recs = [r for r in self.audit_fixture['ops_records'] if not (r['record_key'] == key and r['status'] == '輪休')]
            if body['action'] == 'markOpsRest':
                if any(r['record_key'] == key for r in recs):
                    return {'ok': False, 'error': '這家店這個月已經稽核過，不能改成本月不稽核'}
                recs.append({'record_key': key, 'store': body['store'], 'month': body['month'], 'status': '輪休', 'audit_date': '2026-12-22'})
            self.audit_fixture['ops_records'] = recs
            return {'ok': True}
        return super().dispatch(backend, body)


# ---- 要拍的頁面清單：之後的人要加填寫頁、報告…就在這裡加一筆 ----
# keep＝模組的 data-keep（兩個模組都留在畫面上，選擇器要加範圍）；wait＝這頁畫好的標記（selector；手機版 12 個月表是藏起來的，所以等摘要格）；extra(page, w, scope) 選填，回傳 [(名稱後綴, 說明)]，會在主截圖之後做額外動作並各拍一張。
def _mobile_full(page, w, scope):
    """手機：按「看全年」進 12 個月表"""
    if w > 860:
        return []
    page.locator(scope + ' [data-role="au-mob"] [data-act="show-full"]').click()
    page.wait_for_timeout(300)
    return [('看全年', '手機按「看全年」')]


def _pending_more(page, w, scope):
    more = page.locator(scope + ' [data-act="pending-more"]')
    if more.count() == 0 or not more.first.is_visible():
        return []
    more.first.click()
    page.wait_for_timeout(300)
    return [('看全部', '黃色區塊按「看全部」')]


PAGES = [
    {'name': '盤點抽查總覽', 'keep': 'audit-stock', 'hash': '#/audit-stock/overview',
     'wait': '[data-keep="audit-stock"] [data-role="au-kpis"] .au-kpi:nth-child(2)', 'extra': [_pending_more, _mobile_full]},
    {'name': '營運稽核總覽', 'keep': 'audit-ops', 'hash': '#/audit-ops/overview',
     'wait': '[data-keep="audit-ops"] [data-role="au-kpis"] .au-kpi:nth-child(2)', 'extra': [_mobile_full]},
]

# ---- 第 2 批：盤點抽查的填寫、報告、異常分析、門市管理（只用「有未做」一個情境；noscene＝檔名不加情境）----
STOCK_SCOPE = '[data-keep="audit-stock"]'


def _fill_half(page, w, scope):
    """準備：抽 20 項、前 8 項填數量（2 項異常：一項選原因、一項選「其他」不填備註）、金庫填一半。"""
    page.locator(scope + ' #audit-draw').click()
    page.wait_for_selector(scope + ' #audit-items li', timeout=5000)
    for i in range(8):
        li = page.locator(scope + ' #audit-items li').nth(i)
        book = 10 + i * 3
        bad = i in (2, 5)
        li.locator('.audit-book-qty').fill(str(book))
        li.locator('.audit-recount-qty').fill(str(book - 2 if bad else book))
        if bad:
            li.locator('[data-group="verdict"][data-value="異常"]').click()
            li = page.locator(scope + ' #audit-items li').nth(i)
            li.locator('.audit-reason').select_option(index=1 if i == 2 else 5)
        else:
            li.locator('[data-group="verdict"][data-value="正確"]').click()
    page.locator(scope + ' [data-group="change_fund"][data-value="正確"]').click()
    page.locator(scope + ' [data-group="petty_cash"][data-value="不正確"]').click()
    page.wait_for_timeout(200)


def _fill_anomaly(page, w, scope):
    """準備：切「只填異常項」、加 3 個異常品項（一項補單位）、2 項填完整"""
    page.locator(scope + ' .audit-mode-btn[data-mode="anomaly"]').click()
    for nm in ('測試花椒油', '測試牛五花', '測試辣油'):
        page.fill(scope + ' #audit-add-input', nm)
        page.fill(scope + ' #audit-add-unit', '')
        page.press(scope + ' #audit-add-input', 'Enter')
        page.wait_for_timeout(100)
        if page.locator(scope + ' #audit-add-error').is_visible():
            page.fill(scope + ' #audit-add-unit', '罐')
            page.press(scope + ' #audit-add-input', 'Enter')
    for i in range(2):
        li = page.locator(scope + ' #audit-items li').nth(i)
        li.locator('.audit-book-qty').fill(str(8 + i))
        li.locator('.audit-recount-qty').fill(str(6 + i))
        li.locator('.audit-reason').select_option(index=2)
    page.wait_for_timeout(200)


def _menu_row(page, w, scope):
    """第 2 列「⋯」打開"""
    page.locator(scope + ' #audit-items li').nth(2).locator('.au-dots').click()
    page.wait_for_timeout(200)
    return [('列選單', '品項列「⋯」打開')]


def _menu_draft(page, w, scope):
    btn = page.locator(scope + ' #audit-drafts-list .au-dots')
    if btn.count() == 0:
        return []
    btn.first.click()
    page.wait_for_timeout(200)
    return [('草稿選單', '草稿一覽「⋯」打開')]


def _menu_store(page, w, scope):
    page.locator(scope + ' #store-list tr[data-store="t2"] .au-dots').click()
    page.wait_for_timeout(200)
    return [('選單', '門市「⋯」打開')]


def _report_fold(page, w, scope):
    btn = page.locator(scope + ' [data-act="fold-toggle"]')
    if btn.count() == 0:
        return []
    btn.first.click()
    page.wait_for_timeout(200)
    return [('展開明細', '「全部合格」展開明細')]


PAGES += [
    {'name': '盤點抽查填寫_空白', 'keep': 'audit-stock', 'noscene': True, 'hash': '#/audit-stock/fill?store=t3&month=2026-12',
     'wait': STOCK_SCOPE + ' [data-role="au-prog"]:not(:empty)', 'extra': [_menu_draft]},
    {'name': '盤點抽查填寫_填到一半', 'keep': 'audit-stock', 'noscene': True, 'hash': '#/audit-stock/fill?store=t3&month=2026-12',
     'wait': STOCK_SCOPE + ' [data-role="au-prog"]:not(:empty)', 'prep': _fill_half, 'extra': [_menu_row]},
    {'name': '盤點抽查填寫_只填異常項', 'keep': 'audit-stock', 'noscene': True, 'hash': '#/audit-stock/fill?store=t3&month=2026-12',
     'wait': STOCK_SCOPE + ' [data-role="au-prog"]:not(:empty)', 'prep': _fill_anomaly},
    {'name': '盤點抽查報告_有異常', 'keep': 'audit-stock', 'noscene': True, 'hash': '#/audit-stock/report?store=t6&month=2026-11',
     'wait': STOCK_SCOPE + ' .report-print-area'},
    {'name': '盤點抽查報告_全部合格', 'keep': 'audit-stock', 'noscene': True, 'hash': '#/audit-stock/report?store=t8&month=2026-11',
     'wait': STOCK_SCOPE + ' .report-print-area', 'extra': [_report_fold]},
    {'name': '盤點抽查報告_沒有紀錄', 'keep': 'audit-stock', 'noscene': True, 'hash': '#/audit-stock/report?store=t5&month=2026-01',
     'wait': STOCK_SCOPE + ' .report-print-area'},
    {'name': '盤點抽查異常分析', 'keep': 'audit-stock', 'noscene': True, 'hash': '#/audit-stock/analysis',
     'wait': STOCK_SCOPE + ' #an-repeat table'},
    {'name': '盤點抽查門市管理', 'keep': 'audit-stock', 'noscene': True, 'hash': '#/audit-stock/stores',
     'wait': STOCK_SCOPE + ' #store-list tbody tr', 'extra': [_menu_store]},
]
SCENES = [('有未做', 'normal'), ('全部做完', 'done'), ('很多家未做', 'many')]


# ============================================================
# 營運稽核「稽核填寫」「報告」（第 1 批第二段，audit-b2-ops）——我的項目集中在這一段
# 專用情境 opsfill（只給下面 scenes=['opsfill'] 的頁面用，其他頁不會在這個情境裡拍）：
#   t1 本月全部合格、t2 本月有 2 項未完成（已送過）、t3 本月沒紀錄、t6 本月還沒做（填寫頁空白）
# ============================================================
from dd_mgmt_dataset import OPS_FLAT   # 19 項檢查表（id／分類／群組／文字）

DEC['opsfill'] = {
    'stock': dict(DEC['normal']['stock']),
    'ops': {'t1': 100, 't2': 84, 't3': N, 't4': 89, 't5': N, 't6': N, 't7': 95, 't8': 47},
}
PRIVATE_SCENES = {'opsfill'}


def augment_ops_fill(fx, scene):
    """opsfill 情境：替 t1（全部合格）、t2（2 項未完成）的 12 月紀錄補上 19 項明細；都是虛構文字。"""
    if scene != 'opsfill':
        return

    def put(code, verdicts, notes, tracks):
        key = '%s_2026-12' % code
        for i, it in enumerate(OPS_FLAT):
            fx['ops_details'].append({'record_key': key, 'store': code, 'month': '2026-12', 'item_id': it['id'], 'cat': it['cat'],
                                      'group': it['group'], 'text': it['text'], 'verdict': verdicts.get(i, '合格'),
                                      'track': i in tracks, 'note': notes.get(i, '')})
    put('t1', {}, {4: '已改用固定架'}, {})
    put('t2', {2: '未完成', 17: '未完成', 14: '未檢查'},
        {2: '客席區那支已過期，已請店長聯絡廠商更換', 17: '洗手台酒精用完，補貨中', 5: '標示已更新'}, {2})
    for r in fx['ops_records']:
        if r['record_key'] == 't1_2026-12':
            r.update({'pass_count': 19, 'fail_count': 0, 'pending_count': 0, 'track_count': 0, 'total_count': 19, 'pass_rate': 100})
        if r['record_key'] == 't2_2026-12':
            r.update({'pass_count': 16, 'fail_count': 2, 'pending_count': 1, 'track_count': 1, 'total_count': 19, 'pass_rate': 84})


FILL_SCOPE = '[data-keep="audit-ops"]'


def _fill_hash(store):
    return '#/audit-ops/fill?store=%s&month=2026-12' % store


def _item(page, i):
    return '%s .ops-item[data-item="%s"]' % (FILL_SCOPE, OPS_FLAT[i]['id'])


def _fill_midway(page, w, scope=''):
    """填到一半：稽核人員、4 項合格、1 項未完成（寫說明）、1 項打星、1 項先判未完成寫了說明再切回合格（說明收起但還在）"""
    page.fill('#ops-auditor', '測試稽核員')
    for i in (0, 1, 3, 4):
        page.click(_item(page, i) + ' .ops-vbtn[data-verdict="合格"]')
    page.click(_item(page, 2) + ' .ops-vbtn[data-verdict="未完成"]')
    page.fill(_item(page, 2) + ' .ops-note', '客席區那支已過期，已請店長聯絡廠商更換')
    page.click(_item(page, 6) + ' .ops-tbtn')
    page.click(_item(page, 5) + ' .ops-vbtn[data-verdict="未完成"]')
    page.fill(_item(page, 5) + ' .ops-note', '瓦斯桶沒有固定')
    page.click(_item(page, 5) + ' .ops-vbtn[data-verdict="合格"]')


def _filter_extra(key, name):
    def fn(page, w, scope):
        page.click('%s .ops-filter[data-filter="%s"]' % (scope, key))
        page.wait_for_timeout(200)
        return [('篩選' + name, '點「%s」標籤' % name)]
    return fn


def _viewport_shot(page, w, scope):
    """手機：只拍視窗（full page 看不出固定在底部的送出列）"""
    if w > 860:
        return []
    page.evaluate('window.scrollTo(0, 0)')
    return [('手機視窗', '手機視窗（送出列固定在底部）', 'viewport')]


def _report_expand(page, w, scope):
    page.click(scope + ' .auo-allpass > summary')
    page.wait_for_timeout(200)
    return [('展開', '展開全部題目')]


PAGES += [
    {'name': '營運稽核填寫空白', 'keep': 'audit-ops', 'hash': _fill_hash('t6'), 'scenes': ['opsfill'],
     'wait': '[data-keep="audit-ops"] #ops-list .ops-item', 'extra': [_viewport_shot]},
    {'name': '營運稽核填寫進行中', 'keep': 'audit-ops', 'hash': _fill_hash('t6'), 'scenes': ['opsfill'], 'prep': _fill_midway,
     'wait': '[data-keep="audit-ops"] #ops-list .ops-item', 'extra': [_viewport_shot] + [_filter_extra(k, n) for k, n in (('pending', '還沒檢查'), ('fail', '未完成'), ('pass', '合格'), ('track', '追蹤'))]},
    {'name': '營運稽核填寫已送過', 'keep': 'audit-ops', 'hash': _fill_hash('t2'), 'scenes': ['opsfill'],
     'wait': '[data-keep="audit-ops"] #ops-list .ops-item', 'extra': [_viewport_shot]},
    {'name': '營運稽核報告有未完成', 'keep': 'audit-ops', 'hash': '#/audit-ops/report?store=t2&month=2026-12', 'scenes': ['opsfill'],
     'wait': '[data-keep="audit-ops"] .report-month .report-rate'},
    {'name': '營運稽核報告全部合格', 'keep': 'audit-ops', 'hash': '#/audit-ops/report?store=t1&month=2026-12', 'scenes': ['opsfill'],
     'wait': '[data-keep="audit-ops"] .report-month .auo-allpass', 'extra': [_report_expand]},
    {'name': '營運稽核報告沒有紀錄', 'keep': 'audit-ops', 'hash': '#/audit-ops/report?store=t3&month=2026-12', 'scenes': ['opsfill'],
     'wait': '[data-keep="audit-ops"] .report-month .report-empty'},
]
SCENES.append(('營運稽核', 'opsfill'))


def _fz_viewport(page, w, scope):
    """手機：字體倍率調到「特大」（--fz 1.3）再拍視窗，看固定送出列有沒有蓋到／離開底部分頁列；拍完還原"""
    if w > 860:
        return []
    page.evaluate("document.documentElement.setAttribute('data-fz', '3')")
    page.wait_for_timeout(300)
    page.evaluate('window.scrollTo(0, 0)')
    return [('字體特大手機視窗', '字體特大、手機視窗', 'viewport')]


def _fz_restore(page, w, scope):
    page.evaluate("document.documentElement.setAttribute('data-fz', '1')")
    page.wait_for_timeout(200)
    return []


# 盤點抽查填寫補拍手機「視窗」（固定送出列的位置），營運稽核填寫已有；字體特大另拍一張（拍完立刻還原）
for _pg in PAGES:
    if _pg['name'] in ('盤點抽查填寫_空白', '盤點抽查填寫_填到一半', '盤點抽查填寫_只填異常項'):
        _pg['extra'] = [_viewport_shot] + _pg.get('extra', [])
    if _pg['name'] in ('盤點抽查填寫_填到一半', '營運稽核填寫進行中'):
        _ex = _pg['extra']
        _pg['extra'] = _ex[:1] + [_fz_viewport, _fz_restore] + _ex[1:]

# 預覽／截圖用的草稿（只放在瀏覽器的 localStorage，key 照真實規則：dzy.u.<使用者 id>.…）
def draft_seed_js():
    uid = USERS['acct']['user']['id']
    return """(() => {
      const uid = %r;
      const put = (k, v) => { try { if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
      put('dzy.u.' + uid + '.draft_t2_2026-12', {store: 't2', month: '2026-12', items: [{name: '測試品項1', unit: '包', book_qty: 3, recount_qty: 2, verdict: '異常', reason: '', note: ''}], vault: {}});
      put('dzy.u.' + uid + '.ops_draft_t3_2026-12', {store: 't3', month: '2026-12', auditor: '測試稽核員', entries: {}});
    })();""" % uid


def pin_time_js():
    return """(() => {
      const Real = Date; const off = new Real(%r).getTime() - Real.now();
      class FakeDate extends Real {
        constructor(...a) { if (a.length === 0) super(Real.now() + off); else super(...a); }
        static now() { return Real.now() + off; }
      }
      window.Date = FakeDate;
      let seed = 20261222;   // 固定亂數：「隨機抽 20 項」每次抽到一樣的品項，截圖才能前後對照
      Math.random = () => { seed = (seed * 1664525 + 1013904223) %% 4294967296; return seed / 4294967296; };
    })();""" % PIN


def prepare(context, page, mock):
    """擋外網（只放行本機）、裝假後端、固定時間、放草稿。注意 Playwright 後註冊的 route 先比對，所以擋外網的先裝。"""
    blocked = []

    def gate(route):
        u = route.request.url
        if u.startswith('http://127.0.0.1') or u.startswith('data:') or u.startswith('blob:'):
            route.continue_()
        else:
            blocked.append(u)
            route.abort()
    page.route('**/*', gate)
    mock.install(page)
    context.add_init_script(pin_time_js())
    context.add_init_script(draft_seed_js())
    return blocked


def free_port(preferred):
    """只在 9361–9369 裡找沒人用的埠（只用能不能 bind 判斷）"""
    want = [preferred] + [p for p in range(9361, 9370) if p != preferred]
    for p in want:
        if not 9361 <= p <= 9369:
            continue
        s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            s.bind(('127.0.0.1', p))
            return p
        except OSError:
            pass
        finally:
            s.close()
    raise SystemExit('9361–9369 全都被佔用，請稍後再試')


def open_page(page, base, pg, scope='', w=1384):
    page.goto('about:blank')   # 只換 # 不會重載頁面、模組會留著上一頁的狀態（開著的選單、填到一半的內容）；先清掉
    page.goto(base + '/index.html?ui=new' + pg['hash'])
    page.wait_for_selector(pg['wait'], timeout=15000)
    page.wait_for_timeout(500)
    if pg.get('prep'):   # 拍之前先做一些操作（填寫頁的「填到一半」）
        pg['prep'](page, w, scope)
        page.wait_for_timeout(300)


def to_top(page):
    """拍整頁前先捲回最上面：填寫時點過下面的東西，頁面捲動過，側邊欄和分頁列（sticky）會被拍到錯的位置"""
    page.evaluate('() => window.scrollTo(0, 0)')
    page.wait_for_timeout(150)


def scene_ok(pg, scene):
    """盤點抽查的頁（noscene）只在 normal 拍；營運稽核填寫／報告的頁（scenes）只在指定情境拍；其他頁不進專用情境（PRIVATE_SCENES）"""
    scenes = pg.get('scenes')
    if scenes is not None:
        return scene in scenes
    if scene in PRIVATE_SCENES:
        return False
    return scene == 'normal' or not pg.get('noscene')


def measure(page):
    return page.evaluate('() => [document.documentElement.scrollWidth, window.innerWidth]')


def main():
    args = sys.argv[1:]
    nums = [a for a in args if a.isdigit()]
    only = args[args.index('--pages') + 1].split(',') if '--pages' in args else []
    skip = {args[args.index('--pages') + 1]} if '--pages' in args else set()
    out = next((a for a in args if not a.startswith('--') and not a.isdigit() and a not in skip), None)
    if not out:
        raise SystemExit(__doc__)
    shoot(out, free_port(int(nums[0]) if nums else 9361), only)


def serve(port, scene):
    httpd, base = start_server(port)
    mock = M(base, scene)
    headless = '--headless' in sys.argv
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=headless)
        context = browser.new_context(viewport={'width': 1384, 'height': 900})
        page = context.new_page()
        blocked = prepare(context, page, mock)
        login(page, base, 'acct', '?ui=new')
        page.goto(base + '/index.html?ui=new#/audit-stock/overview')
        print('預覽網址（只有這個瀏覽器視窗連得上假資料）：%s/index.html?ui=new#/audit-stock/overview' % base)
        print('營運稽核總覽：%s/index.html?ui=new#/audit-ops/overview' % base)
        print('情境 %s；假資料、固定在 %s；縮到 860px 以下看手機版；關掉視窗就結束。' % (scene, PIN[:10]))
        sys.stdout.flush()
        page.wait_for_event('close', timeout=0)
        if blocked:
            print('擋掉的外網請求：%d 個' % len(blocked))
    httpd.shutdown()


def shoot(out, port, only=()):
    os.makedirs(out, exist_ok=True)
    httpd, base = start_server(port)
    lines, bad = [], 0
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for scen_name, scene in SCENES:
            pages = [pg for pg in PAGES if (not only or any(k in pg['name'] for k in only)) and scene_ok(pg, scene)]
            if not pages:
                continue
            mock = M(base, scene)
            for w in WIDTHS:
                context = browser.new_context(viewport={'width': w, 'height': 900})
                page = context.new_page()
                blocked = prepare(context, page, mock)
                login(page, base, 'acct', '?ui=new')
                page.wait_for_timeout(3500)   # 等「登入成功」的提示自己消失，免得蓋在截圖上
                for pg in pages:
                    scope = '[data-keep="%s"]' % pg['keep']
                    open_page(page, base, pg, scope, w)
                    tag = '' if pg.get('noscene') else '_' + scen_name
                    shots = [(pg['name'], measure(page))]
                    to_top(page)
                    page.screenshot(path=os.path.join(out, '%s%s_%d.png' % (pg['name'], tag, w)), full_page=True)
                    for fn in pg.get('extra', []):
                        for suffix, _label, *opt in fn(page, w, scope):
                            page.wait_for_timeout(200)
                            to_top(page)
                            page.screenshot(path=os.path.join(out, '%s%s_%s_%d.png' % (pg['name'], tag, suffix, w)), full_page=not (opt and opt[0] == 'viewport'))
                            shots.append((pg['name'] + '·' + suffix, measure(page)))
                    for name, (sw, iw) in shots:
                        ok = sw <= iw
                        if not ok:
                            bad += 1
                        lines.append('%s｜%s｜寬 %d｜scrollWidth=%d innerWidth=%d｜%s' % ('-' if pg.get('noscene') else scen_name, name, w, sw, iw, '沒有橫向捲動' if ok else 'FAIL 有橫向捲動'))
                if blocked or mock.leaked:
                    bad += 1
                    lines.append('FAIL 有外網請求被擋或流出：%s %s' % (blocked[:3], mock.leaked[:3]))
                context.close()
        browser.close()
    httpd.shutdown()
    open(os.path.join(out, '橫捲量測.txt'), 'w', encoding='utf-8').write('\n'.join(lines) + '\n')
    print('\n'.join(lines))
    print('結果：%s' % ('全部沒有橫向捲動' if not bad else 'FAIL %d 項' % bad))
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    if '--serve' in sys.argv:
        _args = sys.argv[1:]
        _nums = [a for a in _args if a.isdigit()]
        _scene = _args[_args.index('--scene') + 1] if '--scene' in _args else 'normal'
        if _scene not in DEC:
            raise SystemExit('--scene 只能是 %s' % '、'.join(DEC))
        serve(free_port(int(_nums[0]) if _nums else 9361), _scene)
    else:
        main()
