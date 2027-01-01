#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""匯款清單改外觀（匯款清單、例行款、廠商帳戶、薪資分頁頂部）假資料預覽＋截圖＋橫向捲動量測＋「⋯」可點性檢查（2026-12-23，第 6 批）。
全程 mock、廠商與單位名稱全是虛構（範例○○行、示範○○店）、經辦人是「示範會計」，沒有真名、沒有真實帳號與金額（帳號全是 0001… 這種明顯假的）；
只綁 127.0.0.1，page.route 擋掉所有外網。時間固定在 2026-12-23（週三；本週＝12/21 週一到 12/27 週日）。

用法：
  本機預覽（自己點，要在有螢幕的電腦上跑）：
    python3 test/e2e/shots_remit_ui.py --serve <埠> [--headless] [--scene normal|many|empty|nomanage]
      → 開瀏覽器、已用假管理者登入，印出網址；關掉視窗就結束。縮到 860px 以下看手機版。
        情境：normal＝三段都有、有過期、有沒帳戶、有待填金額、已匯款；many＝超過 500 筆（只回前 500）；empty＝沒有任何款項；
              nomanage＝沒有修改權限、只能標記已匯款的身分。
        （假後端是這個瀏覽器視窗自己攔截的，把網址貼到別的瀏覽器登不進去。）
  截圖＋量橫捲：
    python3 test/e2e/shots_remit_ui.py <輸出資料夾> [埠] [--pages 名稱關鍵字,…] [--old <改版前程式樹>]
      → 每個情境 × 每個頁面 × 寬度 1384、390、375、320 各拍一張，量 scrollWidth <= innerWidth，
        結果寫 <輸出資料夾>/橫捲量測.txt；有一張超過就印 FAIL、結束碼 1。
      --old <目錄>：改拍改版前的畫面（目錄＝git archive 出來的 origin/main 樹），匯款清單、例行款、廠商帳戶各一組當對照。
  「⋯」與主按鈕可點性自動檢查：
    python3 test/e2e/shots_remit_ui.py --menucheck [埠]
      → 寬度 1384、1024、880（電腦版）與 390、375、360、320（手機版）× 字體標準與特大（照 platform/font-size.js 的 choose() 真正設定，並驗 --fz 真的變了）。
        電腦版：匯款清單、例行款、廠商帳戶各表的第一列與最後一列的「⋯」，打開後對每個項目 document.elementFromPoint(項目中心) 必須命中該項目本身
        （且整個選單在可視範圍內、不被手機底部分頁列蓋住）；匯款清單「每一列」的主按鈕也要點得到。
        手機版：點各表第一列與最後一列 → 底部面板，每個動作按鈕都要點得到、面板在可視範圍內。任一不是 → FAIL、結束碼 1。
預覽埠只用 9356–9359。
"""
import copy
import json
import os
import socket
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402
from common import MockBackend, login, start_server  # noqa: E402

from playwright.sync_api import sync_playwright  # noqa: E402

WIDTHS = [1384, 390, 375, 320]
PIN = '2026-12-23T10:00:00+08:00'   # 預覽與截圖固定的「現在」：週三，本週＝12/21～12/27
TODAY = '2026-12-23'
MONTH = '2026-12'

UNITS = {'demo-gf': '示範光復店', 'demo-ck': '示範央廚', 'demo-hq': '示範總部'}
BANK = {'bank_code': '000', 'bank_name': '範例銀行', 'branch': '範例分行', 'acct_name': '範例戶名', 'acct_no': '0001000200030004'}


def bank(n):
    b = dict(BANK)
    b['acct_no'] = '000%d000200030004' % n
    return b


def acc(unit):
    return [{'emp': 'DEMO909', 'name': '示範會計'}] if unit != 'demo-hq' else []


def form_row(rid, unit, type_, date, payee, desc, amount, category='其他', bank_=None, state='pending', mine=True, **kw):
    """表單來的（個人代墊 advance／單位請款 unitpay／差旅 travel）"""
    r = {'id': rid, 'rev': 1, 'type': type_, 'type_name': {'advance': '個人代墊', 'unitpay': '單位請款', 'travel': '差旅'}[type_], 'unit': unit, 'unit_name': UNITS[unit],
         'sender': {'emp': 'DEMO901', 'name': '示範店員'}, 'date': date,
         'date_label': {'advance': '支出日', 'unitpay': '希望付款日', 'travel': '出差日'}[type_],
         'payee': payee, 'vendor_name': payee if type_ == 'unitpay' else '', 'desc': desc, 'category': category, 'amount': amount, 'state': state,
         'bank': bank_, 'self_pay': type_ != 'unitpay', 'overdue': False, 'accountants': acc(unit), 'mine': mine and unit != 'demo-hq', 'own': False}
    r.update(kw)
    return r


def extra_row(rid, unit, kind, date, payee, desc, amount, category='店舖租金', bank_=None, state='pending', manage=True, **kw):
    """例行款（recur，虛擬列或已落地）／手動款（manual）"""
    r = {'id': rid, 'rev': 1, 'type': kind, 'type_name': {'recur': '例行款', 'manual': '手動匯款'}[kind], 'unit': unit, 'unit_name': UNITS[unit], 'sender': None,
         'date': date, 'date_label': '付款日', 'payee': payee, 'vendor_name': payee, 'vendor_id': 'V' + rid[-3:], 'desc': desc, 'category': category, 'category_id': 'rent',
         'amount': amount, 'need_amount': amount is None, 'state': state, 'bank': bank_, 'self_pay': False, 'vendor_inactive': False,
         'overdue': False, 'accountants': acc(unit), 'mine': unit != 'demo-hq', 'own': False, 'extra': True, 'kind': kind, 'virtual': False,
         'recur_id': 'RC0001' if kind == 'recur' else '', 'month': MONTH, 'can_manage': manage, 'log': []}
    r.update(kw)
    return r


def paid(row, date, pnl_text='', pnl_state=''):
    row['state'] = 'paid'
    row['paid'] = {'date': date, 'by': 'DEMO909', 'by_name': '示範會計', 'at': 0, 'note': ''}
    if pnl_text:
        row['pnl_text'] = pnl_text
        row['pnl_state'] = pnl_state
    return row


def base_rows(manage=True):
    rows = [
        # ── 示範光復店：已過付款日 2 筆、本週 4 筆、之後 2 筆、沒有付款日 3 筆、已匯款 3 筆 ──
        form_row('APV-261218-001', 'demo-gf', 'unitpay', '2026-12-20', '範例水電行', '冷氣維修', 6800, '維修', bank(1), overdue=True),
        extra_row('APV-261222-001', 'demo-gf', 'manual', '2026-12-22', '範例清運行', '臨時清運費', 1234, '其他', bank(2), manage=manage, overdue=True, vendor_id='V301'),
        form_row('APV-261219-002', 'demo-gf', 'unitpay', '2026-12-24', '範例冷凍食品行', '12 月貨款', 4200, '食材', bank(3)),
        extra_row('RC0001@2026-12', 'demo-gf', 'recur', '2026-12-25', '範例房東', '12 月店面租金', 5678, '店舖租金', bank(4), manage=manage, virtual=True, rev=0, id_note='', vendor_id='V101'),
        form_row('APV-261220-003', 'demo-gf', 'unitpay', '2026-12-26', '範例瓦斯行', '瓦斯桶 20 桶', 4250, '食材', None),
        extra_row('RC0002@2026-12', 'demo-gf', 'recur', '2026-12-27', '範例電力公司', '12 月電費', None, '電費', bank(5), manage=manage, virtual=True, rev=0, vendor_id='V102'),
        form_row('APV-261221-004', 'demo-gf', 'unitpay', '2026-12-31', '範例清潔公司', '12 月清潔', 3333, '其他', bank(6)),
        extra_row('RC0003@2026-12', 'demo-gf', 'recur', '2027-01-05', '範例舊廠商', '設備月租', 2222, '其他', None, manage=manage, vendor_inactive=True, virtual=True, rev=0, vendor_id='V103'),
        form_row('APV-261222-005', 'demo-gf', 'advance', '2026-12-22', '示範店員（DEMO901）', '買紙箱', 560, '雜支', None, own=True),
        form_row('APV-261217-006', 'demo-gf', 'travel', '2026-12-18', '示範督導（DEMO902）', '出差：示範店巡視', 1380, '差旅', None,
                 travel={'drive': 480, 'transit': 300, 'park': 100, 'meal': 500}),
        form_row('APV-261216-007', 'demo-gf', 'unitpay', '', '範例未訂日行', '付款日未填', 999, '其他', bank(7)),
        paid(form_row('APV-261201-008', 'demo-gf', 'unitpay', '2026-12-05', '範例包材行', '外帶盒', 7777, '包材', bank(8)), '2026-12-10'),
        paid(extra_row('APV-261205-002', 'demo-gf', 'recur', '2026-12-05', '範例房東（舊約）', '12 月店面租金補差額', 3456, '店舖租金', bank(9), manage=manage, month=MONTH, recur_id='RC0009'),
             '2026-12-11', '已入損益：示範光復店 12 月店舖租金 3,456', 'done'),
        paid(extra_row('APV-261206-003', 'demo-gf', 'manual', '2026-12-06', '範例自來水公司', '11 月水費', 888, '水費', bank(10), manage=manage),
             '2026-12-12', '沒有入損益：11 月損益已定稿，請會計決定要不要記到本月', 'finalized'),
        # ── 示範央廚 ──
        form_row('APV-261218-009', 'demo-ck', 'unitpay', '2026-12-21', '範例乾貨行', '乾貨', 8888, '食材', bank(11), mine=True, overdue=True),
        form_row('APV-261219-010', 'demo-ck', 'unitpay', '2027-01-10', '範例機具行', '烤箱零件', 9876, '維修', bank(12)),
        paid(form_row('APV-261202-011', 'demo-ck', 'unitpay', '2026-12-06', '範例運輸行', '運費', 4321, '運費', bank(13)), '2026-12-09'),
        # ── 示範總部（沒設定會計） ──
        form_row('APV-261220-012', 'demo-hq', 'unitpay', '2026-12-28', '範例文具行', '辦公文具', 1111, '雜支', bank(14), mine=False),
    ]
    for r in rows:
        r.pop('id_note', None)
    return rows


def many_rows():
    rows = []
    for i in range(520):
        d = '2026-12-%02d' % (1 + i % 28)
        rows.append(form_row('APV-2612X-%03d' % i, 'demo-gf' if i % 2 else 'demo-ck', 'unitpay', d, '範例大量行%03d' % i, '大量款項', 1000 + i, '其他', bank(i % 9)))
    return rows


RECURS = [
    {'id': 'RC0001', 'rev': 2, 'active': True, 'vendor_id': 'V101', 'payee': '範例房東', 'desc': '店面租金', 'unit': 'demo-gf', 'unit_name': UNITS['demo-gf'], 'category': 'rent', 'category_name': '店舖租金',
     'amount_mode': 'fixed', 'amount': 5678, 'pay_day': 25, 'start_month': '2026-01', 'end_month': '', 'can_manage': True,
     'this_month': {'state': 'pending', 'id': 'RC0001@2026-12', 'rev': 0, 'text': '已排入匯款清單（待出帳）'}, 'pnl_rule': '推損益：店舖租金，付款當月取代損益的每月固定',
     'log': [{'at': 1790000000000, 'actor_name': '示範會計', 'action': 'recur_add', 'note': ''}]},
    {'id': 'RC0002', 'rev': 1, 'active': True, 'vendor_id': 'V102', 'payee': '範例電力公司', 'desc': '電費', 'unit': 'demo-gf', 'unit_name': UNITS['demo-gf'], 'category': 'elec', 'category_name': '電費',
     'amount_mode': 'monthly', 'amount': None, 'pay_day': 27, 'start_month': '2026-03', 'end_month': '', 'can_manage': True,
     'this_month': {'state': 'pending', 'id': 'RC0002@2026-12', 'rev': 0, 'text': '已排入，待填金額'}, 'pnl_rule': '推損益：電費，若損益已有自己填或上傳的金額就沿用那筆', 'log': []},
    {'id': 'RC0003', 'rev': 1, 'active': True, 'vendor_id': 'V103', 'payee': '範例清潔公司', 'desc': '清潔費', 'unit': 'demo-hq', 'unit_name': UNITS['demo-hq'], 'category': 'other', 'category_name': '其他',
     'amount_mode': 'fixed', 'amount': 3333, 'pay_day': 31, 'start_month': '2026-06', 'end_month': '2027-06', 'can_manage': False,
     'this_month': {'state': 'paid', 'id': 'RC0003@2026-12', 'rev': 1, 'text': '已匯款'}, 'pnl_rule': '', 'log': []},
    {'id': 'RC0004', 'rev': 3, 'active': False, 'vendor_id': 'V104', 'payee': '範例舊倉庫行', 'desc': '舊倉庫租金', 'unit': 'demo-ck', 'unit_name': UNITS['demo-ck'], 'category': 'rent', 'category_name': '店舖租金',
     'amount_mode': 'fixed', 'amount': 2468, 'pay_day': 5, 'start_month': '2025-01', 'end_month': '2026-10', 'can_manage': True,
     'this_month': {'state': 'none', 'id': '', 'rev': 0, 'text': ''}, 'pnl_rule': '', 'log': []},
]

VENDORS = [
    {'id': 'V101', 'name': '範例房東', 'active': True, 'bank_code': '000', 'bank_name': '範例銀行', 'branch': '範例分行', 'acct_name': '範例戶名甲', 'acct_no': '0001000200030004', 'note': '每月 25 日', 'updated_at': 'u1',
     'log': [{'at': 1790000000000, 'actor_name': '示範會計', 'action': 'add'}]},
    {'id': 'V102', 'name': '範例電力公司', 'active': True, 'bank_code': '000', 'bank_name': '範例銀行', 'branch': '', 'acct_name': '範例戶名乙', 'acct_no': '0005000600070008', 'note': '', 'updated_at': 'u2', 'log': []},
    {'id': 'V103', 'name': '範例瓦斯行', 'active': True, 'bank_code': '', 'bank_name': '', 'branch': '', 'acct_name': '', 'acct_no': '', 'note': '還沒給帳號', 'updated_at': 'u3', 'log': []},
    {'id': 'V104', 'name': '範例舊倉庫行', 'active': False, 'bank_code': '000', 'bank_name': '範例銀行', 'branch': '', 'acct_name': '範例戶名丙', 'acct_no': '0009000100020003', 'note': '', 'updated_at': 'u4',
     'log': [{'at': 1790000000000, 'actor_name': '示範會計', 'action': 'disable'}]},
]


class M(MockBackend):
    """匯款清單假後端：apvRemitList／apvRecurList／apvVendorList／apvGet 回假資料；寫入類動作記下請求（calls_remit：[action, payload]）並改記憶體裡的狀態"""

    def __init__(self, base, scene='normal'):
        super().__init__(base)
        self.scene = scene
        manage = scene != 'nomanage'
        self.manage = manage
        self.rows = [] if scene == 'empty' else (many_rows() if scene == 'many' else base_rows(manage))
        self.recurs = copy.deepcopy(RECURS)
        for r in self.recurs:
            if not manage:
                r['can_manage'] = False
        self.vendors = copy.deepcopy(VENDORS)
        self.calls_remit = []
        self.seq = 100

    # ── 平台後端 ──
    def platform_action(self, action, body):
        payload = body.get('payload') or {}
        if action.startswith(('apvRemit', 'apvRecur', 'apvVendor', 'apvSalary', 'apvAcct')) or action == 'apvGet':
            return self.remit_action(action, payload)
        return super().platform_action(action, body)

    def proxy(self, body):
        if body.get('ns') == 'payroll':
            return 200, self.payroll(body.get('action'), body.get('payload') or {})
        return super().proxy(body)

    def payroll(self, action, payload):
        if action == 'payroll_net_list':
            return {'ok': True, 'data': {
                'stores': [{'store': 'demo-gf', 'name': '示範光復店', 'dzy_node': 'demo-gf', 'status': 'final'}, {'store': 'demo-ck', 'name': '示範央廚', 'dzy_node': 'demo-ck', 'status': 'draft'}],
                'rows': [{'store': 'demo-gf', 'emp_id': 'D001', 'name': '示範員工甲', 'is_full_time': True, 'net': 31111, 'bonus': 0, 'bank': {'bank_code': '000', 'bank_name': '範例銀行', 'branch': '', 'acct_name': '示範員工甲', 'acct_mask': '0001****0004'}},
                         {'store': 'demo-gf', 'emp_id': 'D002', 'name': '示範員工乙', 'is_full_time': False, 'net': 12345, 'bonus': 1000, 'bank': None}]}}
        return {'ok': False, 'error': 'mock 沒有這個薪資 action：' + str(action)}

    def listing(self, payload):
        month = payload.get('month') or MONTH
        rows = [r for r in self.rows if r['state'] == 'pending' or (r.get('paid') or {}).get('date', '')[:7] == month]
        summary = {'pending': len([r for r in self.rows if r['state'] == 'pending']), 'paid': len([r for r in self.rows if r['state'] == 'paid' and (r.get('paid') or {}).get('date', '')[:7] == month])}
        return {'ok': True, 'data': {'month': month, 'state': payload.get('state', 'all'), 'rows': copy.deepcopy(rows[:500]), 'summary': summary, 'today': TODAY, 'can_add': self.manage}}

    def recur_list(self):
        return {'ok': True, 'data': {
            'month': MONTH, 'today': TODAY, 'can_add': self.manage, 'can_all': True, 'rules': copy.deepcopy(self.recurs),
            'units': [{'unit': u, 'unit_name': n} for u, n in UNITS.items()],
            'vendors': [{'id': v['id'], 'name': v['name']} for v in self.vendors if v['active']],
            'categories': [{'id': 'rent', 'name': '店舖租金'}, {'id': 'elec', 'name': '電費'}, {'id': 'water', 'name': '水費'}, {'id': 'misc', 'name': '其他'}]}}

    def remit_action(self, action, payload):
        read = ('apvRemitList', 'apvRecurList', 'apvVendorList', 'apvGet', 'apvSalaryPaidList', 'apvRemitSummary')
        if action not in read:
            self.calls_remit.append([action, copy.deepcopy(payload)])
        by_id = {r['id']: r for r in self.rows}
        if action == 'apvRemitList':
            return self.listing(payload)
        if action == 'apvRemitSummary':
            return {'ok': True, 'data': {'pending': 3, 'overdue': 1, 'mine': 2, 'unassigned': 0}}
        if action == 'apvRecurList':
            return self.recur_list()
        if action == 'apvVendorList':
            return {'ok': True, 'data': {'vendors': copy.deepcopy(self.vendors)}}
        if action == 'apvSalaryPaidList':
            return {'ok': True, 'data': {'rows': []}}
        if action == 'apvGet':
            r = by_id.get(payload.get('id'))
            if not r:
                return {'ok': False, 'error': 'not_found'}
            return {'ok': True, 'data': {'form': {'id': r['id'], 'type': r['type'], 'status': 'handling', 'rev': 1, 'step': None, 'amount': r['amount'], 'unit_name': r['unit_name'],
                                                 'body': {'pay_date': r['date'], 'spend_date': r['date'], 'category': 'other', 'amount': r['amount'], 'vendor_name': r['payee'], 'desc': r['desc']},
                                                 'files': [], 'route': {'steps': []}}, 'events': []}}
        if action == 'apvRemitMark':
            r = by_id.get(payload.get('id'))
            if not r:
                return {'ok': False, 'error': 'not_found'}
            if r.get('need_amount'):
                return {'ok': False, 'error': 'need_amount'}
            paid(r, payload.get('paid_date') or TODAY)
            return {'ok': True, 'data': {'status': 'done', 'id': r['id']}}
        if action == 'apvRemitUnmark':
            r = by_id.get(payload.get('id'))
            if not r:
                return {'ok': False, 'error': 'not_found'}
            r['state'] = 'pending'
            r.pop('paid', None)
            return {'ok': True, 'data': {'id': r['id']}}
        if action in ('apvRemitItemSkip', 'apvRemitItemDelete'):
            self.rows = [x for x in self.rows if x['id'] != payload.get('id')]
            return {'ok': True, 'data': {}}
        if action == 'apvRemitItemEdit':
            r = by_id.get(payload.get('id'))
            if r and 'amount' in payload:
                r['amount'] = payload['amount']
                r['need_amount'] = False
            return {'ok': True, 'data': {}}
        if action == 'apvRemitAdd':
            self.seq += 1
            v = next((x for x in self.vendors if x['id'] == payload.get('vendor_id')), None)
            row = extra_row('APV-261223-%03d' % self.seq, payload.get('unit') or 'demo-gf', 'manual', payload.get('pay_date'), v['name'] if v else '', payload.get('desc'), payload.get('amount'), '其他',
                            bank(1) if v and v['acct_no'] else None, manage=True)
            self.rows.append(row)
            return {'ok': True, 'data': {'id': row['id']}}
        if action == 'apvRecurSave':
            return {'ok': True, 'data': {}}
        if action == 'apvRecurToggle':
            for x in self.recurs:
                if x['id'] == payload.get('id'):
                    x['active'] = bool(payload.get('active'))
            return {'ok': True, 'data': {}}
        if action == 'apvVendorSave':
            if payload.get('id'):
                for x in self.vendors:
                    if x['id'] == payload['id']:
                        x.update({k: payload.get(k, '') for k in ('name', 'bank_code', 'bank_name', 'branch', 'acct_name', 'acct_no', 'note')})
            else:
                self.vendors.append({'id': 'V%d' % (200 + len(self.vendors)), 'active': True, 'updated_at': 'u9', 'log': [], **{k: payload.get(k, '') for k in ('name', 'bank_code', 'bank_name', 'branch', 'acct_name', 'acct_no', 'note')}})
            return {'ok': True, 'data': {}}
        if action == 'apvVendorToggle':
            for x in self.vendors:
                if x['id'] == payload.get('id'):
                    x['active'] = bool(payload.get('active'))
            return {'ok': True, 'data': {}}
        return {'ok': False, 'error': 'bad_request', 'message': 'mock 沒有這個 action：' + action}


# ---- 要拍的頁面 ----
def _mobile(w):
    return w <= 860


def _open_row_menu(page, w, scope):
    """電腦：第一列的「⋯」打開；手機：點第一列開面板（動作都在面板裡）"""
    if _mobile(w):
        page.locator(scope + ' [data-role="remit-row"]').first.click()
        page.wait_for_selector('.dialog [data-role="remit-panel"]')
        return [('手機面板', '點一列', 'viewport')]
    page.locator(scope + ' [data-role="remit-row"] [data-role=dots]').nth(1).click()
    page.wait_for_selector(scope + ' .rmx-menu:not([hidden])')
    return [('更多選單打開', '「⋯」打開', 'viewport')]


def _open_nomain_menu(page, w, scope):
    """電腦：沒帳戶那列的「⋯」（裡面有標記已匯款）；手機：點那一列"""
    row = page.locator(scope + ' [data-role="remit-row"]', has_text='範例瓦斯行')
    if _mobile(w):
        page.keyboard.press('Escape')
        row.click()
        page.wait_for_selector('.dialog [data-role="remit-panel"]')
        return [('沒帳戶那列的面板', '點沒帳戶的一列', 'viewport')]
    page.keyboard.press('Escape')
    row.locator('[data-role=dots]').click()
    page.wait_for_selector(scope + ' .rmx-menu:not([hidden])')
    return [('沒帳戶那列的選單', '沒帳戶的「⋯」', 'viewport')]


def _mark_dialog(page, w, scope):
    """標記已匯款的確認框（主按鈕；手機從面板按）"""
    page.keyboard.press('Escape')
    page.wait_for_timeout(150)
    row = page.locator(scope + ' [data-role="remit-row"]', has_text='範例冷凍食品行')
    if _mobile(w):
        row.click()
        page.wait_for_selector('.dialog [data-role="remit-panel"]')
        page.locator('.dialog .dialog-actions button', has_text='標記已匯款').click()
    else:
        row.locator('[data-act=mark]').click()
    page.wait_for_selector('.dialog #remit-pd')
    return [('標記確認框', '按標記已匯款', 'viewport')]


def _close_dialog(page):
    page.keyboard.press('Escape')
    page.wait_for_timeout(200)


def _add_form(page, w, scope):
    _close_dialog(page)
    page.locator(scope + ' [data-act=add]').first.click()
    page.wait_for_selector('.dialog [data-role="manual-form"]')
    return [('新增匯款表單', '＋ 新增匯款', 'viewport')]


def _state_paid(page, w, scope):
    _close_dialog(page)
    page.locator(scope + ' .rmx-segb[data-state=paid]').click()
    page.wait_for_selector(scope + ' [data-role="remit-row"][data-state=paid]')
    return [('已匯款', '已匯款', None)]


def _state_all(page, w, scope):
    page.locator(scope + ' .rmx-segb[data-state=all]').click()
    page.wait_for_selector(scope + ' [data-role="remit-seg"][data-seg=paid]')
    return [('全部', '全部', None)]


def _search(page, w, scope):
    page.locator(scope + ' [data-role=q]').fill('範例')
    page.wait_for_timeout(300)
    page.locator(scope + ' [data-role=q]').fill('冷凍')
    page.wait_for_timeout(300)
    return [('搜尋冷凍', '搜尋「冷凍」', None)]


def _unit_ck(page, w, scope):
    page.locator(scope + ' [data-role=q]').fill('')
    page.select_option(scope + ' #remit-unit', 'demo-ck')
    page.wait_for_timeout(300)
    return [('換單位', '換成示範央廚', None)]


def _unit_hq_mine(page, w, scope):
    page.select_option(scope + ' #remit-unit', 'demo-hq')
    page.wait_for_timeout(300)
    return [('換單位_總部', '換成示範總部（沒設定會計）', None)]


def _recur_off(page, w, scope):
    _close_dialog(page)
    page.locator(scope + ' .rmx-segb[data-tab=off]').click()
    page.wait_for_timeout(300)
    return [('已停用', '已停用', None)]


def _recur_menu(page, w, scope):
    if _mobile(w):
        page.locator(scope + ' [data-role="recur-row"]').first.click()
        page.wait_for_selector('.dialog [data-role="recur-panel"]')
        return [('手機面板', '點一列', 'viewport')]
    page.locator(scope + ' [data-role="recur-row"]').first.locator('[data-role=dots]').click()
    page.wait_for_selector(scope + ' .rmx-menu:not([hidden])')
    return [('更多選單打開', '「⋯」打開', 'viewport')]


def _recur_edit(page, w, scope):
    _close_dialog(page)
    if _mobile(w):
        page.locator(scope + ' [data-role="recur-row"]').first.click()
        page.wait_for_selector('.dialog [data-role="recur-panel"]')
        page.locator('.dialog .dialog-actions button', has_text='編輯').click()
    else:
        page.locator(scope + ' [data-role="recur-row"]').first.locator('td.c-date').click()
    page.wait_for_selector('.dialog [data-role="rule-form"]')
    return [('編輯', '點一列編輯', 'viewport')]


def _recur_log(page, w, scope):
    _close_dialog(page)
    if _mobile(w):
        page.locator(scope + ' [data-role="recur-row"]').first.click()
        page.wait_for_selector('.dialog [data-role="recur-panel"]')
        page.locator('.dialog .dialog-actions button', has_text='紀錄').click()
    else:
        page.locator(scope + ' [data-role="recur-row"]').first.locator('[data-role=dots]').click()
        page.locator(scope + ' [data-role="recur-row"]').first.locator('[data-act=log]').click()
    page.wait_for_selector('.dialog .remit-log')
    return [('紀錄', '「⋯」→紀錄', 'viewport')]


def _vendor_edit(page, w, scope):
    if _mobile(w):
        page.locator(scope + ' [data-role="vendor-row"]').first.click()
        page.wait_for_selector('.dialog [data-role="vendor-panel"]')
        return [('手機面板', '點一列', 'viewport')]
    page.locator(scope + ' [data-role="vendor-row"]').first.locator('td.c-main').click()
    page.wait_for_selector('.dialog #vd-name')
    return [('編輯', '點一列編輯', 'viewport')]


def _vendor_menu(page, w, scope):
    _close_dialog(page)
    if _mobile(w):
        return []
    page.locator(scope + ' [data-role="vendor-row"]').first.locator('[data-role=dots]').click()
    page.wait_for_selector(scope + ' .rmx-menu:not([hidden])')
    return [('更多選單打開', '「⋯」打開', 'viewport')]


K = 'remit'
LIST_X = [_open_row_menu, _open_nomain_menu, _mark_dialog, _add_form, _state_paid, _state_all, _search, _unit_ck, _unit_hq_mine]
PAGES = [
    {'name': '匯款清單', 'keep': K, 'hash': '#/remit/list', 'wait': '[data-role="remit-row"]', 'scenes': ['normal'], 'extra': LIST_X, 'unit': 'demo-gf'},
    {'name': '匯款清單_超過500筆', 'keep': K, 'hash': '#/remit/list', 'wait': '[data-role="remit-row"]', 'scenes': ['many'], 'unit': 'demo-gf'},
    {'name': '匯款清單_空狀態', 'keep': K, 'hash': '#/remit/list', 'wait': '[data-role="empty"]', 'scenes': ['empty']},
    {'name': '匯款清單_只能標記的身分', 'keep': K, 'hash': '#/remit/list', 'wait': '[data-role="remit-row"]', 'scenes': ['nomanage'], 'extra': [_open_row_menu], 'unit': 'demo-gf'},
    {'name': '例行款', 'keep': K, 'hash': '#/remit/recur', 'wait': '[data-role="recur-row"]', 'scenes': ['normal'], 'extra': [_recur_menu, _recur_edit, _recur_log, _recur_off]},
    {'name': '例行款_只能看的身分', 'keep': K, 'hash': '#/remit/recur', 'wait': '[data-role="recur-row"]', 'scenes': ['nomanage'], 'extra': [_recur_menu]},
    {'name': '廠商帳戶', 'keep': K, 'hash': '#/remit/vendors', 'wait': '[data-role="vendor-row"]', 'scenes': ['normal'], 'extra': [_vendor_edit, _vendor_menu]},
    {'name': '薪資_頂部', 'keep': K, 'hash': '#/remit/salary', 'wait': '[data-role="salary-top"]', 'scenes': ['normal']},
]
# 改版前的對照（--old）：選擇器是舊畫面的
OLD_PAGES = [
    {'name': '匯款清單', 'keep': K, 'hash': '#/remit/list', 'wait': '[data-role="remit-row"]', 'scenes': ['normal'], 'unit': 'demo-gf'},
    {'name': '例行款', 'keep': K, 'hash': '#/remit/recur', 'wait': '[data-role="recur-row"]', 'scenes': ['normal']},
    {'name': '廠商帳戶', 'keep': K, 'hash': '#/remit/vendors', 'wait': '[data-role="vendor-row"]', 'scenes': ['normal']},
]
SCENES = ['normal', 'many', 'empty', 'nomanage']


def pin_time_js():
    return """(() => {
      const Real = Date; const off = new Real(%r).getTime() - Real.now();
      class FakeDate extends Real {
        constructor(...a) { if (a.length === 0) super(Real.now() + off); else super(...a); }
        static now() { return Real.now() + off; }
      }
      window.Date = FakeDate;
      let seed = 20261223;
      Math.random = () => { seed = (seed * 1664525 + 1013904223) %% 4294967296; return seed / 4294967296; };
    })();""" % PIN


def prepare(context, page, mock):
    """擋外網（只放行本機）、裝假後端、固定時間。Playwright 後註冊的 route 先比對，所以擋外網的先裝。"""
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
    return blocked


def free_port(preferred):
    """只在 9356–9359 裡找沒人用的埠（只用能不能 bind 判斷）"""
    want = [preferred] + [p for p in range(9356, 9360) if p != preferred]
    for p in want:
        if not 9356 <= p <= 9359:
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
    raise SystemExit('9356–9359 全都被佔用，請稍後再試')


def open_page(page, base, pg, scope, w):
    page.goto('about:blank')   # 只換 # 不會重載頁面，模組會留著上一頁的狀態；先清掉
    page.goto(base + '/index.html?ui=new' + pg['hash'])
    page.wait_for_selector(pg['wait'], timeout=15000)
    page.wait_for_timeout(500)
    if pg.get('unit'):
        sel = scope + ' #remit-unit'
        if page.locator(sel).count() and page.input_value(sel) != pg['unit']:
            page.select_option(sel, pg['unit'])
            page.wait_for_timeout(300)


def to_top(page):
    page.evaluate('() => window.scrollTo(0, 0)')
    page.wait_for_timeout(150)


def measure(page):
    return page.evaluate('() => [document.documentElement.scrollWidth, window.innerWidth]')


def serve(port, scene, headless):
    httpd, base = start_server(port)
    mock = M(base, scene)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=headless)
        context = browser.new_context(viewport={'width': 1384, 'height': 900})
        page = context.new_page()
        blocked = prepare(context, page, mock)
        login(page, base, 'admin', '?ui=new')
        page.goto(base + '/index.html?ui=new#/remit/list')
        print('預覽網址（只有這個瀏覽器視窗連得上假資料）：%s/index.html?ui=new#/remit/list' % base)
        print('例行款：%s/index.html?ui=new#/remit/recur' % base)
        print('廠商帳戶：%s/index.html?ui=new#/remit/vendors' % base)
        print('薪資：%s/index.html?ui=new#/remit/salary' % base)
        print('情境 %s；假資料、時間固定在 %s；縮到 860px 以下看手機版；關掉視窗就結束。' % (scene, PIN[:10]))
        sys.stdout.flush()
        if headless:
            page.wait_for_timeout(1500)
        else:
            page.wait_for_event('close', timeout=0)
        if blocked:
            print('擋掉的外網請求：%d 個' % len(blocked))
    httpd.shutdown()


def shoot(out, port, only=(), old_tree=None):
    os.makedirs(out, exist_ok=True)
    if old_tree:
        common.ROOT = os.path.abspath(old_tree)
    httpd, base = start_server(port)
    pages_all = OLD_PAGES if old_tree else PAGES
    lines, bad = [], 0
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for scene in SCENES:
            pages = [pg for pg in pages_all if scene in pg['scenes'] and (not only or any(k in pg['name'] for k in only))]
            if not pages:
                continue
            mock = M(base, scene)
            for w in WIDTHS:
                context = browser.new_context(viewport={'width': w, 'height': 900})
                page = context.new_page()
                blocked = prepare(context, page, mock)
                login(page, base, 'admin', '?ui=new')
                page.wait_for_timeout(3500)   # 等「登入成功」的提示自己消失
                for pg in pages:
                    scope = '[data-keep="%s"]' % pg['keep']
                    open_page(page, base, pg, scope, w)
                    shots = [(pg['name'], measure(page))]
                    to_top(page)
                    page.screenshot(path=os.path.join(out, '%s_%d.png' % (pg['name'], w)), full_page=True)
                    for fn in pg.get('extra', []):
                        for suffix, _label, *opt in fn(page, w, scope):
                            page.wait_for_timeout(250)
                            vp = bool(opt and opt[0] == 'viewport')
                            if not vp:
                                to_top(page)
                            page.screenshot(path=os.path.join(out, '%s_%s_%d.png' % (pg['name'], suffix, w)), full_page=not vp)
                            shots.append((pg['name'] + '·' + suffix, measure(page)))
                    for name, (sw, iw) in shots:
                        ok = sw <= iw
                        if not ok:
                            bad += 1
                        lines.append('%s｜%s｜寬 %d｜scrollWidth=%d innerWidth=%d｜%s' % (scene, name, w, sw, iw, '沒有橫向捲動' if ok else 'FAIL 有橫向捲動'))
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


MENU_WIDTHS = [1384, 1024, 880, 390, 375, 360, 320]
MENU_JS = r"""(menu) => {
  const out = { n: 0, bad: [], inView: true };
  const vw = document.documentElement.clientWidth, vh = window.innerHeight;
  const r = menu.getBoundingClientRect();
  out.inView = r.left >= 0 && r.top >= 0 && r.right <= vw && r.bottom <= vh;
  out.rect = [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)];
  menu.querySelectorAll('.rmx-mi').forEach((it) => {
    const b = it.getBoundingClientRect();
    const x = b.left + b.width / 2, y = b.top + b.height / 2;
    const hit = document.elementFromPoint(x, y);
    out.n += 1;
    if (hit !== it) out.bad.push({ text: it.textContent, x: Math.round(x), y: Math.round(y), hit: hit ? (hit.tagName + '.' + String(hit.className).slice(0, 30)) : null });
  });
  return out;
}"""
PANEL_JS = r"""() => {
  const dlg = document.querySelector('.dialog');
  const out = { n: 0, bad: [], inView: true };
  if (!dlg) return { n: 0, bad: [], inView: false, rect: null };
  const vw = document.documentElement.clientWidth, vh = window.innerHeight;
  const r = dlg.getBoundingClientRect();
  out.inView = r.left >= 0 && r.top >= 0 && r.right <= vw && r.bottom <= vh;
  out.rect = [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)];
  dlg.querySelectorAll('.dialog-actions button').forEach((it) => {
    const b = it.getBoundingClientRect();
    const x = b.left + b.width / 2, y = b.top + b.height / 2;
    const hit = document.elementFromPoint(x, y);
    out.n += 1;
    if (hit !== it) out.bad.push({ text: it.textContent, x: Math.round(x), y: Math.round(y), hit: hit ? (hit.tagName + '.' + String(hit.className).slice(0, 30)) : null });
  });
  return out;
}"""
BTN_JS = r"""(btn) => {
  const b = btn.getBoundingClientRect();
  const vw = document.documentElement.clientWidth, vh = window.innerHeight;
  const x = b.left + b.width / 2, y = b.top + b.height / 2;
  const hit = document.elementFromPoint(x, y);
  return { ok: hit === btn || btn.contains(hit), inView: b.left >= 0 && b.right <= vw && b.top >= 0 && b.bottom <= vh, hit: hit ? (hit.tagName + '.' + String(hit.className).slice(0, 30)) : null };
}"""


def set_fz(page, code):
    """字體大小：照 platform/font-size.js 的 choose()（同一個模組實例），不是只改 data-fz 屬性；並驗 --fz 真的變了"""
    page.evaluate("(c) => import('/platform/font-size.js').then((m) => m.choose(c))", code)
    page.wait_for_timeout(200)
    got = page.evaluate("() => getComputedStyle(document.documentElement).getPropertyValue('--fz').trim()")
    want = {1: '1', 2: '1.15', 3: '1.3'}[code]
    return got == want, got


def menucheck(port):
    httpd, base = start_server(port)
    st = {'menus': 0, 'items': 0, 'btns': 0, 'panels': 0, 'fail': 0}
    lines = []
    scope = '[data-keep=remit]'

    def fail(label, probs):
        st['fail'] += 1
        lines.append('FAIL %s｜%s' % (label, '；'.join(probs)))

    def check_menu(page, row, label):
        dots = row.locator('[data-role=dots]')
        dots.scroll_into_view_if_needed()
        dots.click()
        menu = dots.locator('xpath=following-sibling::div[contains(@class,"rmx-menu")]')
        menu.wait_for(state='visible', timeout=5000)
        res = menu.evaluate(MENU_JS)
        st['menus'] += 1
        st['items'] += res['n']
        probs = []
        if res['n'] == 0:
            probs.append('選單沒有項目')
        if not res['inView']:
            probs.append('選單超出可視範圍 %s' % res['rect'])
        if res['bad']:
            probs.append('點不到的項目 %s' % res['bad'])
        if probs:
            fail(label, probs)
        page.keyboard.press('Escape')
        page.wait_for_timeout(60)

    def check_main(page, row, label):
        btn = row.locator('.rmx-main')
        if btn.count() == 0:
            return
        btn.first.evaluate("(b) => b.scrollIntoView({ block: 'center', inline: 'nearest' })")   # 使用者本來就會捲到看得到；置中避免剛好貼在視窗邊
        res = btn.first.evaluate(BTN_JS)
        st['btns'] += 1
        if not res['ok'] or not res['inView']:
            fail(label, ['主按鈕點不到或不在可視範圍：%s' % res])

    def check_panel(page, row, label):
        row.scroll_into_view_if_needed()
        row.locator('td.c-main').first.click()
        page.wait_for_selector('.dialog', timeout=5000)
        res = page.evaluate(PANEL_JS)
        st['panels'] += 1
        st['items'] += res['n']
        probs = []
        if res['n'] == 0:
            probs.append('面板沒有按鈕')
        if not res['inView']:
            probs.append('面板超出可視範圍 %s' % res['rect'])
        if res['bad']:
            probs.append('點不到的按鈕 %s' % res['bad'])
        if probs:
            fail(label, probs)
        page.keyboard.press('Escape')
        page.wait_for_timeout(150)

    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for w in MENU_WIDTHS:
            for fz in (1, 3):
                mock = M(base, 'normal')
                context = browser.new_context(viewport={'width': w, 'height': 800 if w > 500 else 740})
                page = context.new_page()
                blocked = prepare(context, page, mock)
                login(page, base, 'admin', '?ui=new')
                page.wait_for_timeout(3500)
                tag0 = '寬%d 字體%s' % (w, '標準' if fz == 1 else '特大')
                for pname, hashv, sel, row_sel in (('匯款清單', '#/remit/list', '[data-role="remit-row"]', '[data-role="remit-row"]'),
                                                  ('例行款', '#/remit/recur', '[data-role="recur-row"]', '[data-role="recur-row"]'),
                                                  ('廠商帳戶', '#/remit/vendors', '[data-role="vendor-row"]', '[data-role="vendor-row"]')):
                    page.goto('about:blank')
                    page.goto(base + '/index.html?ui=new' + hashv)
                    page.wait_for_selector(scope + ' ' + sel, timeout=15000)
                    ok, got = set_fz(page, fz)
                    if not ok:
                        fail('%s｜%s' % (tag0, pname), ['字體沒有真的套用：--fz=%s' % got])
                    if pname == '匯款清單' and page.locator(scope + ' #remit-unit').count():
                        page.select_option(scope + ' #remit-unit', 'demo-gf')   # 光復店：列最多（含三段、沒帳戶、待填金額、已匯款要換到「全部」）
                        page.locator(scope + ' .rmx-segb[data-state=all]').click()
                        page.wait_for_selector(scope + ' [data-role="remit-seg"][data-seg=paid]')
                    page.wait_for_timeout(300)
                    rows = page.locator(scope + ' ' + row_sel)
                    n = rows.count()
                    if w > 860:
                        for lbl, idx in (('第一列', 0), ('最後一列', n - 1)):
                            check_menu(page, rows.nth(idx), '%s｜%s｜%s「⋯」' % (tag0, pname, lbl))
                        if pname == '匯款清單':
                            for i in range(n):
                                check_main(page, rows.nth(i), '%s｜%s｜第 %d 列主按鈕' % (tag0, pname, i + 1))
                    else:
                        for lbl, idx in (('第一列', 0), ('最後一列', n - 1)):
                            check_panel(page, rows.nth(idx), '%s｜%s｜%s面板' % (tag0, pname, lbl))
                if blocked or mock.leaked:
                    fail(tag0, ['有外網請求被擋或流出'])
                context.close()
        browser.close()
    httpd.shutdown()
    print('\n'.join(lines))
    print('選單可點性檢查：電腦版選單 %d 個、手機面板 %d 個、共 %d 個項目、主按鈕 %d 顆、FAIL %d' % (st['menus'], st['panels'], st['items'], st['btns'], st['fail']))
    sys.exit(1 if st['fail'] else 0)


def main():
    args = sys.argv[1:]
    nums = [a for a in args if a.isdigit()]
    only = args[args.index('--pages') + 1].split(',') if '--pages' in args else []
    old = args[args.index('--old') + 1] if '--old' in args else None
    skip = set()
    for flag in ('--pages', '--old', '--scene'):
        if flag in args:
            skip.add(args[args.index(flag) + 1])
    out = next((a for a in args if not a.startswith('--') and not a.isdigit() and a not in skip), None)
    if not out:
        raise SystemExit(__doc__)
    shoot(out, free_port(int(nums[0]) if nums else 9356), only, old)


if __name__ == '__main__':
    if '--menucheck' in sys.argv:
        _nums = [a for a in sys.argv[1:] if a.isdigit()]
        menucheck(free_port(int(_nums[0]) if _nums else 9356))
    elif '--serve' in sys.argv:
        _args = sys.argv[1:]
        _nums = [a for a in _args if a.isdigit()]
        _scene = _args[_args.index('--scene') + 1] if '--scene' in _args else 'normal'
        if _scene not in SCENES:
            raise SystemExit('--scene 只能是 %s' % '、'.join(SCENES))
        serve(free_port(int(_nums[0]) if _nums else 9356), _scene, '--headless' in _args)
    else:
        main()
