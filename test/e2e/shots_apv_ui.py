#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""表單簽核「清單頁」改外觀的本機預覽與截圖（2026-12-22 第 2 批）。全程 mock、假名假金額、擋外網，不碰真後端。

用法：
  python3 test/e2e/shots_apv_ui.py --serve <埠> [--headless]
      本機假資料預覽（只綁 127.0.0.1；預設開出瀏覽器視窗、已用示範帳號登入表單簽核；--headless 不開視窗，只起服務等人連，Ctrl-C 結束）。
      建議埠 9371～9374。網址：http://127.0.0.1:<埠>/index.html?ui=new#/approvals/sign
  python3 test/e2e/shots_apv_ui.py <輸出資料夾> [埠]
      拍 1384／390／320 三種寬度，量每一張的橫向捲動（scrollWidth > innerWidth 印 FAIL、結束碼非 0），結果寫 <輸出資料夾>/橫捲量測.txt。

要加畫面（例如另一位工程師的「核決權限」「差旅設定」）：在下面 PAGES 清單加一個 dict，欄位見 PAGES 上方說明；資料不夠就在 build_state 補。
"""
import base64
import copy
import io
import os
import re
import sys
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import apv_mock
from common import MockBackend, login, start_server

from playwright.sync_api import sync_playwright

WIDTHS = [int(x) for x in os.environ.get('APV_SHOTS_WIDTHS', '1384,390,320').split(',')]
HOUR = 3600 * 1000
EXTERNAL = re.compile(r'^https?://(?!127\.0\.0\.1)')   # 外網守門：只放行本機

SND1 = {'emp': 'DZY901', 'name': '示範店員甲', 'unit_name': '示範光復店', 'brand_name': '示範品牌', 'dept_name': ''}
SND2 = {'emp': 'DZY921', 'name': '示範店長乙', 'unit_name': '示範中山店', 'brand_name': '示範品牌', 'dept_name': ''}
SND3 = {'emp': 'DZY931', 'name': '示範督導丙', 'unit_name': '示範品牌辦公室', 'brand_name': '示範品牌', 'dept_name': ''}
SND4 = {'emp': 'DZY941', 'name': '示範同仁丁', 'unit_name': '示範中央工廠', 'brand_name': '示範品牌', 'dept_name': ''}
ME = {'emp': 'DZY990', 'name': '示範管理員', 'unit_name': '示範總部', 'brand_name': '示範品牌', 'dept_name': ''}
P_AREA = {'emp': 'DZY902', 'name': '示範區經理'}
P_OPS = {'emp': 'DZY903', 'name': '示範營運總監'}
P_HEAD = {'emp': 'DZY904', 'name': '示範店長戊'}
P_GM = {'emp': 'DZY905', 'name': '示範總經理'}
# 極端資料（第 6 點）：很長的姓名、單位名、事由、退回原因，金額到百萬
SNDX = {'emp': 'DZY961', 'name': '示範歐陽司徒慕容諸葛', 'unit_name': '示範品牌中區第二營運處台中西屯文心旗艦直營門市', 'brand_name': '示範品牌', 'dept_name': ''}
LONG_REASON = '十二月第三週三家門市聯合採購促銷活動用耗材與包材（含外帶提袋、封口貼紙、保冷袋、杯套）及配送運費，請核准後轉交採購部門統一下單，如有疑問請洽示範營運部門窗口'
LONG_NOTE = '發票上的統一編號與公司登記不符，另外有兩項品名看不清楚，請向廠商重新開立發票並補拍清楚的收據照片後再送出，謝謝配合，若廠商無法補開請改附原因說明'
assert len(LONG_REASON) >= 60 and len(LONG_NOTE) >= 60
BIG = 1234567


def jpeg(color):
    from PIL import Image
    buf = io.BytesIO()
    Image.new('RGB', (96, 96), color).save(buf, 'JPEG', quality=80)
    return base64.b64encode(buf.getvalue()).decode()


def step(role, label, status='pending', cands=None, **kw):
    d = {'role': role, 'label': label, 'mx': 1, 'scope': 'x', 'of': 'DZY901', 'status': status, 'candidates': cands or []}
    d.update(kw)
    return d


def matrix_route(steps):
    return {'v': 1, 'thr_ver': 0, 'row': None, 'handler': 'fin', 'matrix': {'v': 1, 'table': 'store', 'name': '店長', 'chain': []}, 'steps': steps}


def plain_route(role, name, handler='fin'):
    return {'v': 1, 'thr_ver': 1, 'row': None, 'handler': handler, 'steps': [{'role': role, 'scope': 'brand', 'status': 'pending', 'candidates': [{'emp': 'DZY904', 'name': name}]}]}


TRAVEL_BODY = {
    'v': 1, 'date_from': '2026-12-18', 'date_to': '2026-12-18', 'desc': '12/18 員林巡店',
    'cfg': {'ver': 3, 'rate_c': 450, 'park_cap': 240, 'meal_amt': 100, 'meal_min_h': 6, 'deadline_days': 30, 'fare_ver': 'TDX-2026-10-04'},
    'days': [{'date': '2026-12-18', 'trip': {'state': 'ok', 'rows': [{'place': '示範員林店', 'why': '巡店', 'hours': 8, 'status': 'approved', 'store': 'x'}]}, 'meal': {'amount': 100, 'basis': 'trip'}}],
    'items': [
        {'k': 'drive', 'date': '2026-12-18', 'from': {'text': '總部'}, 'to': {'text': '示範員林店'}, 'round': True, 'calc': {'src': 'map', 'km10': 1260, 'legs': 2, 'rate_c': 450, 'amount': 1134, 'from_label': '總部', 'to_label': '示範員林店', 'flags': []}},
        {'k': 'park', 'date': '2026-12-18', 'paid': 300, 'file': 'F1', 'calc': {'day_cap_left': 240, 'granted': 240, 'flags': ['cap_cut']}},
    ],
    'totals': {'drive': 1134, 'transit': 0, 'park': 240, 'meal': 100, 'total': 1474}, 'warns': [],
}


def mk_form(fid, typ, status, sender, amount, body, created_h, updated_h=None, step_no=0, route=None, files=1, own='', subject=None, **kw):
    now = int(time.time() * 1000)
    f = {'id': fid, 'type': typ, 'status': status, 'rev': 1, 'step': step_no if status == 'signing' else None, 'sender': sender, 'amount': amount, 'body': body,
         'files': [{'id': 'F%s-%d' % (fid[-3:], i), 'kind': 'receipt', 'bytes': 1} for i in range(files)],
         'route': route or plain_route('brand_dir', '示範總監'), 'handler_dept': 'fin',
         'created_at': now - int(created_h * HOUR), 'updated_at': now - int((created_h if updated_h is None else updated_h) * HOUR), 'stuck': False, 'own': own}
    if subject:
        f['subject'] = subject
    f.update(kw)
    return f


def item(fid, date, desc, amount, status, need, **kw):
    now = int(time.time() * 1000)
    d = {'form_id': fid, 'form_rev': 1, 'submitted_at': now, 'date': date, 'desc': desc, 'category': 'other', 'amount': amount, 'status': status,
         'need': [{'role': r, 'label': l} for r, l in need], 'carry': False, 'prev_list': '', 'now': {'status': status, 'rev': 1, 'amount': amount}, 'valid': True, 'superseded': False, 'moved_to': ''}
    d.update(kw)
    return d


def mlist(lid, month, status, sender, items, steps, **kw):
    now = int(time.time() * 1000)
    d = {'id': lid, 'month': month, 'status': status, 'rev': 1, 'step': 0, 'sender': sender, 'count': len(items), 'total': sum(i['amount'] for i in items if i['valid']),
         'total_valid': sum(i['amount'] for i in items if i['valid']), 'steps': steps, 'items': items, 'created_at': now, 'updated_at': now,
         'events': [{'at': now, 'rev': 1, 'actor': sender, 'action': 'submit', 'note': ''}]}
    d.update(kw)
    return d


def build_state(empty=False, extreme=False):
    """示範資料（人名、單位、金額全是虛構）。admin 同時是簽核人、承辦人、也自己送過單（own='admin'）；lead 沒用到"""
    st = apv_mock.new_state()
    now = int(time.time() * 1000)
    st['forms'], st['events'] = [], {}
    if empty:
        return st, {}
    A, O = ('adv_area', '區經理'), ('adv_ops', '營運總監')
    F = [
        # ── 待我簽（admin 能核准）：每個種類一張，等的天數不同 ──
        mk_form('APV-261222-101', 'advance', 'signing', SND1, 2480, {'spend_date': '2026-12-22', 'category': 'supplies', 'amount': 2480, 'desc': '員工聚餐用紙杯、餐具', 'payee': 'self'}, 3, step_no=1,
                route=matrix_route([step('adv_area', '區經理', 'done', [P_AREA]), step('adv_ops', '營運總監', 'pending', [P_OPS]), step('ceo', '執行長', 'pending', [P_GM])])),
        mk_form('APV-261220-102', 'unitpay', 'signing', SND2, 18600, {'pay_date': '2026-12-26', 'category': 'repair', 'amount': 18600, 'vendor_name': '示範冷凍設備行', 'desc': '冷藏櫃壓縮機更換'}, 50, files=2),
        mk_form('APV-261219-103', 'travel', 'signing', SND3, 1474, TRAVEL_BODY, 75, warn_n=1),
        mk_form('APV-261221-104', 'expense', 'signing', SND1, 860, {'spend_date': '2026-12-21', 'category': 'repair', 'amount': 860, 'desc': '門口燈管更換', 'payee': 'vendor', 'vendor_name': '示範五金行'}, 20),
        mk_form('APV-261221-105', 'purchase', 'signing', SND4, 9400, {'items': [{'name': '外帶提袋', 'qty': 2000, 'unit': '個', 'price': 4}, {'name': '封口貼紙', 'qty': 30, 'unit': '捲', 'price': 47}], 'vendor': '示範包材行', 'purpose': '外帶提袋 2,000 個', 'need_date': '2026-12-28'}, 28, files=0),
        mk_form('APV-261220-106', 'personnel', 'signing', SND2, None, {'kind': 'raise', 'effective': '2027-01-01', 'from': {'unit': '示範光復店', 'title': '正職同仁', 'pay': 38000}, 'to': {'unit': '示範光復店', 'title': '正職同仁', 'pay': 40000}, 'reason': '年度考核優良'}, 30, files=0,
                route={'v': 1, 'thr_ver': 1, 'row': None, 'handler': 'hr', 'steps': [{'role': 'direct', 'scope': 'unit', 'status': 'pending', 'candidates': [{'emp': 'DZY904', 'name': '示範店長戊'}]}]}, subject={'emp': 'DZY951', 'name': '示範同仁己'}),
        mk_form('APV-261217-107', 'personnel', 'signing', SND1, None, {'kind': 'leave', 'effective': '2027-01-10', 'from': {'unit': '示範光復店', 'title': '店員'}, 'to': {}, 'reason': '個人規劃'}, 110, files=1, stuck=True,
                route={'v': 1, 'thr_ver': 1, 'row': None, 'handler': 'hr', 'steps': [{'role': 'self_sign', 'scope': 'self', 'status': 'pending', 'candidates': []}]}, subject={'emp': 'DZY901', 'name': '示範店員甲'}, handler_dept='hr'),
        # ── 待我辦（承辦中，非匯款類）＋找不到簽核人 ──
        mk_form('APV-261218-201', 'purchase', 'handling', SND3, 12000, {'items': [{'name': '壓力鍋', 'qty': 2, 'unit': '台', 'price': 6000}], 'vendor': '示範廚具行', 'purpose': '中央工廠壓力鍋汰換', 'need_date': '2026-12-30'}, 100, files=1, handler_dept='purchase', route=plain_route('head', '示範店長戊', 'purchase')),
        mk_form('APV-261217-202', 'personnel', 'handling', SND2, None, {'kind': 'leave', 'effective': time.strftime('%Y-%m-%d', time.localtime(time.time() + 7 * 86400)), 'from': {'unit': '示範中山店', 'title': '計時同仁'}, 'to': {}, 'reason': '搬家'}, 90, files=1,
                handler_dept='hr', subject={'emp': 'DZY952', 'name': '示範同仁庚'}),
        mk_form('APV-261221-203', 'expense', 'handling', SND1, 450, {'spend_date': '2026-12-20', 'category': 'misc', 'amount': 450, 'desc': '停車費', 'payee': 'self'}, 8, files=1),
        mk_form('APV-261219-204', 'personnel', 'handling', SND4, None, {'kind': 'transfer', 'effective': '2027-01-05', 'from': {'unit': '示範中央工廠', 'title': '正職同仁'}, 'to': {'unit': '示範光復店', 'title': '正職同仁'}, 'reason': '門市缺人'}, 60, files=0,
                handler_dept='hr', subject={'emp': 'DZY953', 'name': '示範同仁辛'}),
        mk_form('APV-261216-205', 'expense', 'exception', SND2, 720, {'spend_date': '2026-12-15', 'category': 'supplies', 'amount': 720, 'desc': '清潔用品補貨', 'payee': 'self'}, 120, files=1, stuck=True,
                route={'v': 1, 'thr_ver': 1, 'row': None, 'handler': 'fin', 'steps': [{'role': 'head', 'scope': 'unit', 'status': 'pending', 'candidates': []}]}),
        # ── 我送的單（own=admin） ──
        mk_form('APV-261222-301', 'advance', 'signing', ME, 1320, {'spend_date': '2026-12-22', 'category': 'supplies', 'amount': 1320, 'desc': '總部會議茶水', 'payee': 'self'}, 5, own='admin',
                route=matrix_route([step('adv_area', '區經理', 'pending', [P_AREA]), step('adv_ops', '營運總監', 'pending', [P_OPS])])),
        mk_form('APV-261219-302', 'advance', 'rejected', ME, 300, {'spend_date': '2026-12-19', 'category': 'misc', 'amount': 300, 'desc': '停車費', 'payee': 'self'}, 70, own='admin',
                reject_note={'note': '收據看不清楚，請重拍', 'by': '示範區經理', 'at': now}),
        mk_form('APV-261218-303', 'unitpay', 'handling', ME, 5000, {'pay_date': '2026-12-25', 'category': 'other', 'amount': 5000, 'vendor_name': '示範印刷行', 'desc': '年節海報印製'}, 100, own='admin'),
        mk_form('APV-261210-304', 'expense', 'done', ME, 800, {'spend_date': '2026-12-09', 'category': 'supplies', 'amount': 800, 'desc': '文具', 'payee': 'self'}, 300, own='admin'),
        mk_form('APV-261205-305', 'advance', 'voided', ME, 300, {'spend_date': '2026-12-04', 'category': 'misc', 'amount': 300, 'desc': '重複送出', 'payee': 'self'}, 400, own='admin'),
        # ── 其他人的已結束單（只在全部單據看得到） ──
        mk_form('APV-261215-401', 'expense', 'done', SND3, 2600, {'spend_date': '2026-12-14', 'category': 'repair', 'amount': 2600, 'desc': '烤箱門修理', 'payee': 'vendor', 'vendor_name': '示範設備行'}, 200),
        mk_form('APV-261214-402', 'purchase', 'done', SND4, 9400, {'items': [{'name': '紙箱', 'qty': 100, 'unit': '個', 'price': 94}], 'vendor': '示範包材行', 'purpose': '出貨紙箱', 'need_date': '2026-12-16'}, 220),
        mk_form('APV-261213-403', 'expense', 'rejected', SND1, 300, {'spend_date': '2026-12-12', 'category': 'misc', 'amount': 300, 'desc': '停車費', 'payee': 'self'}, 240, reject_note={'note': '請補停車單', 'by': '示範店長戊', 'at': now}),
        mk_form('APV-261212-404', 'expense', 'voided', SND1, 300, {'spend_date': '2026-12-12', 'category': 'misc', 'amount': 300, 'desc': '重複送出', 'payee': 'self'}, 250),
    ]
    if extreme:
        F += [
            mk_form('APV-261221-901', 'expense', 'signing', SNDX, BIG, {'spend_date': '2026-12-21', 'category': 'repair', 'amount': BIG, 'desc': LONG_REASON, 'payee': 'vendor', 'vendor_name': '示範設備工程股份有限公司台中第二分公司'}, 80, stuck=True),
            mk_form('APV-261220-902', 'advance', 'rejected', ME, BIG, {'spend_date': '2026-12-20', 'category': 'supplies', 'amount': BIG, 'desc': LONG_REASON, 'payee': 'self'}, 60, own='admin',
                    reject_note={'note': LONG_NOTE, 'by': '示範區經理歐陽司徒', 'at': now}),
            mk_form('APV-261219-903', 'purchase', 'handling', SNDX, BIG, {'items': [{'name': '特大號外帶提袋（附提把、可印刷、食品級）', 'qty': 20000, 'unit': '個', 'price': 61}], 'vendor': '示範包材股份有限公司', 'purpose': LONG_REASON, 'need_date': '2026-12-30'}, 40, handler_dept='purchase', route=plain_route('head', '示範店長戊', 'purchase')),
            mk_form('APV-261218-904', 'expense', 'done', SNDX, BIG, {'spend_date': '2026-12-18', 'category': 'repair', 'amount': BIG, 'desc': LONG_REASON, 'payee': 'self'}, 120),
        ]
    st['forms'] = F
    for f in F:
        st['events'][f['id']] = [{'at': f['created_at'], 'rev': 1, 'actor': {'emp': f['sender']['emp'], 'name': f['sender']['name']}, 'action': 'submit', 'note': ''}]
    st['events']['APV-261222-101'].append({'at': now - 2 * HOUR, 'rev': 1, 'actor': P_AREA, 'action': 'approve', 'note': ''})
    st['events']['APV-261213-403'].append({'at': now - 230 * HOUR, 'rev': 1, 'actor': {'emp': 'DZY904', 'name': '示範店長戊'}, 'action': 'reject', 'note': '請補停車單'})   # 真後端的 apvList 不帶 reject_note，要從 apvGet 的處理紀錄補
    if extreme:
        st['events']['APV-261220-902'].append({'at': now - 50 * HOUR, 'rev': 1, 'actor': {'emp': 'DZY902', 'name': '示範區經理歐陽司徒'}, 'action': 'reject', 'note': LONG_NOTE})
    st['events']['APV-261219-302'].append({'at': now - 60 * HOUR, 'rev': 1, 'actor': P_AREA, 'action': 'reject', 'note': '收據看不清楚，請重拍'})
    for f in F:   # 照片：每張單不同顏色的方塊（有附件的才用得到）
        for i, x in enumerate(f['files']):
            st['files'][x['id']] = {'kind': 'receipt', 'mime': 'image/jpeg', 'b64': jpeg(((int(f['id'][-3:]) * 53 + i * 70) % 200 + 40, (int(f['id'][-3:]) * 97 + 90) % 200 + 40, (i * 80 + 150) % 200 + 40))}
    A_, O_ = ('adv_area', '區經理'), ('adv_ops', '營運總監')
    lists = {
        'ADM-202611-DZY901': mlist('ADM-202611-DZY901', '2026-11', 'signing', SND1, [
            item('APV-261101-901', '2026-11-01', '冷藏櫃修理', 4800, 'handling', [A_, O_]),
            item('APV-261130-902', '2026-11-30', '文具耗材', 2500, 'signing', [A_], carry=True),
            item('APV-261105-903', '2026-11-05', '交通費（重複，已作廢）', 1200, 'voided', [A_], valid=False, now={'status': 'voided', 'rev': 1, 'amount': 1200}),
        ], [step('adv_area', '區經理', 'pending', [P_AREA]), step('adv_ops', '營運總監', 'pending', [P_OPS])]),
        'ADM-202610-DZY990': mlist('ADM-202610-DZY990', '2026-10', 'rejected', ME, [
            item('APV-261001-905', '2026-10-01', '清潔用品', 1800, 'done', [A_]),
            item('APV-261008-906', '2026-10-08', '備料食材', 3200, 'done', [A_, O_]),
        ], [step('adv_area', '區經理', 'pending', rej='DZY902'), step('adv_ops', '營運總監', 'pending')], step=None,
            reject_note={'note': '有一筆重複，請先請人資作廢', 'by': '示範區經理', 'at': now}),
    }
    lists['ADM-202610-DZY990']['events'].append({'at': now, 'rev': 1, 'actor': P_AREA, 'action': 'reject', 'note': '有一筆重複，請先請人資作廢'})
    return st, lists


class M(MockBackend):
    """表單簽核的假後端：讀取（apvMine／apvTodo／apvGet／apvList／apvAdvMonthly*）自己回示範資料，寫入交給 apv_mock.dispatch（它會記進 apv_state['calls']）"""

    def __init__(self, base, empty=False, extreme=False):
        super().__init__(base)
        self.apv_state, self.lists = build_state(empty, extreme)

    def can_of(self, f, who):
        c = {'decide': False, 'sign': False, 'resubmit': False, 'withdraw': False, 'handle': False, 'reassign': False, 'void': False}
        if who == 'admin':
            first = f['route']['steps'][0]['role'] if f['route']['steps'] else ''
            c['decide'] = f['status'] == 'signing' and first != 'self_sign' and f.get('own') != 'admin'
            c['handle'] = f['status'] == 'handling' and f['type'] not in ('advance', 'unitpay', 'travel')
            c['reassign'] = f['status'] in ('signing', 'exception')
            c['void'] = f['status'] not in ('done', 'voided')
            c['resubmit'] = f['status'] == 'rejected' and f.get('own') == 'admin'
            c['withdraw'] = f['status'] == 'signing' and f.get('own') == 'admin'
        return c

    def out(self, f, who, body=False, note=False):
        o = {k: v for k, v in f.items() if k not in ('body', 'own') and (note or k != 'reject_note')}   # 真後端只有 apvMine 帶 reject_note
        if body:
            o['body'] = f['body']
        o['can'] = self.can_of(f, who)
        return o

    def mout(self, l, who, full=False):
        o = {k: v for k, v in l.items() if k not in ('items', 'events', 'total_valid')}
        o['can'] = {'decide': who == 'admin' and l['status'] == 'signing' and l['sender']['emp'] != 'DZY990', 'resend': who == 'admin' and l['status'] == 'rejected' and l['sender']['emp'] == 'DZY990'}
        if full:
            o['items'], o['events'], o['total_valid'] = l['items'], l['events'], l['total_valid']
        return o

    def apv_action(self, action, payload, token=''):
        who = (token or '').replace('e2e-token-', '')
        st = self.apv_state
        F = st['forms']
        if action in ('apvMine', 'apvTodo', 'apvGet', 'apvList', 'apvExport', 'apvAdvMonthlyList', 'apvAdvMonthlyGet'):
            st['calls'].append((action, copy.deepcopy(payload), who))
        if action == 'apvMine':
            return {'ok': True, 'data': {'forms': [self.out(f, who, note=True) for f in F if f.get('own') == who]}}
        if action == 'apvTodo':
            sign = [self.out(f, who) for f in F if f['status'] == 'signing' and f.get('own') != who and (self.can_of(f, who)['decide'] or f['stuck'])]
            handle = [self.out(f, who) for f in F if self.can_of(f, who)['handle']]
            exc = [self.out(f, who) for f in F if f['status'] == 'exception']
            d = {'sign': sign, 'handle': handle, 'exception': exc}
            mon = [dict(self.mout(l, who), act='sign') for l in self.lists.values() if l['status'] == 'signing']
            if mon:
                d['monthly'] = mon
            return {'ok': True, 'data': d}
        if action == 'apvGet':
            f = [x for x in F if x['id'] == payload.get('id')]
            if not f:
                return {'ok': False, 'error': 'not_found'}
            data = {'form': self.out(f[0], who, True), 'events': st['events'].get(f[0]['id'], []), 'revisions': []}
            if f[0]['type'] == 'personnel' and f[0]['body'].get('kind') == 'leave' and f[0]['status'] == 'handling':
                data['leave_info'] = {'last_day': '', 'disabled': False, 'block': ''}
            return {'ok': True, 'data': data}
        if action == 'apvList':
            lst = F
            if payload.get('type'):
                lst = [f for f in lst if f['type'] == payload['type']]
            if payload.get('status'):
                lst = [f for f in lst if f['status'] == payload['status']]
            return {'ok': True, 'data': {'forms': [self.out(f, who) for f in lst]}}
        if action == 'apvExport':
            return {'ok': True, 'data': {'rows': [{'id': 'APV-261210-304', 'rev': 1, 'type': 'expense', 'unit_name': '示範總部', 'sender_name': '示範管理員', 'amount': 800, 'category': 'supplies', 'vendor': '', 'desc': '文具', 'created_at': 1, 'approved_at': 1, 'done_at': 1, 'handle_note': ''}]}}
        if action == 'apvAdvMonthlyList':
            return {'ok': True, 'data': {'on': True, 'lists': [self.mout(l, who) for l in self.lists.values() if l['sender']['emp'] == 'DZY990']}}
        if action == 'apvAdvMonthlyGet':
            l = self.lists.get(payload.get('id'))
            return {'ok': True, 'data': {'list': self.mout(l, who, True)}} if l else {'ok': False, 'error': 'not_found'}
        return super().apv_action(action, payload, token)


# ── 要拍的畫面 ─────────────────────────────────────────────
# 每一項：name＝檔名前綴；hash＝要開的網址；who＝登入帳號（預設 admin）；empty＝用「完全沒有單」的資料；
# shots＝要拍的清單 [(檔名後綴, 動作)]，動作是 fn(page)，做完才拍；動作回 False 代表這個寬度不適用（略過）。
# 加新畫面：照樣加一個 dict；這一批（第 2 批簽核清單）的項目全部集中在 PAGES 的 BATCH2 區。
def ready(scope):
    return '.apl-root[data-scope="%s"]' % scope


def wait_rows(page, scope, n=1):
    page.wait_for_function("([s, n]) => document.querySelectorAll('.apl-root[data-scope=\"' + s + '\"] [data-role=\"apv-card\"]').length >= n", arg=[scope, n], timeout=15000)
    # 事由是列捲進畫面才讀：先逐列捲過一遍再等全部讀完，最後捲回最上面
    for i in range(page.locator('.apl-root [data-role="apv-card"]').count()):
        page.locator('.apl-root [data-role="apv-card"]').nth(i).scroll_into_view_if_needed()
    page.wait_for_function("() => document.querySelectorAll('.apl-root [data-role=\"apv-reason\"].is-wait').length === 0", timeout=15000)   # 事由都讀完了才拍
    page.evaluate('window.scrollTo(0, 0)')


def open_row(page, fid):
    page.locator('[data-role="apv-card"][data-id="%s"]' % fid).first.click()
    page.wait_for_selector('[data-role="apv-panel"][data-open="1"] [data-role="detail-body"]', timeout=10000)
    page.wait_for_function("() => [...document.querySelectorAll('[data-role=\"apv-panel\"] img[data-file]')].every((i) => i.getAttribute('src'))", timeout=8000)
    page.wait_for_timeout(250)


def open_monthly(page, lid):
    page.locator('[data-role="apv-monthly-card"][data-id="%s"]' % lid).first.click()
    page.wait_for_selector('[data-role="apv-panel"][data-open="1"] [data-role="monthly-detail-body"]', timeout=10000)
    page.wait_for_timeout(200)


def close_panel(page):
    loc = page.locator('[data-role="apv-panel"][data-open="1"] [data-role="panel-close"]:visible')
    if loc.count():
        loc.first.click()
        page.wait_for_selector('[data-role="apv-panel"][data-open="0"]', state='attached', timeout=5000)


def reset_view(page):
    """每張圖之前回到乾淨狀態：關對話框、關選單、關面板（手機整頁明細會蓋住清單，不關就點不到下一列）"""
    cancel = page.locator('.dialog-actions .btn', has_text='取消')
    if cancel.count():
        cancel.first.click()
        page.wait_for_timeout(150)
    page.keyboard.press('Escape')
    page.wait_for_timeout(100)
    close_panel(page)


def rows_shot(fid_by_name):
    return [(('面板_' + n), (lambda p, f=f: open_row(p, f))) for n, f in fid_by_name]


BATCH2 = [
    dict(name='待我簽', hash='#/approvals/sign', scope='sign', shots=[('清單', lambda p: None)]
         + rows_shot([('個人代墊', 'APV-261222-101'), ('單位請款', 'APV-261220-102'), ('差旅', 'APV-261219-103'), ('費用請款舊', 'APV-261221-104'), ('請購舊', 'APV-261221-105'), ('人事調薪', 'APV-261220-106'), ('離職本人簽名關', 'APV-261217-107')]
                    + [])
         + [('月底彙整面板', lambda p: open_monthly(p, 'ADM-202611-DZY901'))]),
    dict(name='待我簽_空狀態', hash='#/approvals/sign', scope='sign', empty=True, wait_empty=True, shots=[('空狀態', lambda p: None)]),
    dict(name='待我辦', hash='#/approvals/handle', scope='handle', shots=[('清單', lambda p: None), ('面板_請購', lambda p: open_row(p, 'APV-261218-201')), ('面板_離職單', lambda p: open_row(p, 'APV-261217-202')),
                                                                         ('面板_找不到簽核人', lambda p: open_row(p, 'APV-261216-205')),
                                                                         ('離職已處理對話框', lambda p: (open_row(p, 'APV-261217-202'), p.locator('[data-role="apv-foot"] [data-act="done"]').click(), p.wait_for_selector('[data-role="leave-dialog"]', timeout=8000), p.wait_for_timeout(200)))]),
    dict(name='我的單', hash='#/approvals/mine', scope='mine', shots=[('清單', lambda p: None), ('面板_簽核中可撤回', lambda p: open_row(p, 'APV-261222-301')), ('面板_被退回', lambda p: open_row(p, 'APV-261219-302')),
                                                                  ('面板_月底清單被退回', lambda p: open_monthly(p, 'ADM-202610-DZY990')),
                                                                  ('狀態標籤_退回', lambda p: (close_panel(p), p.locator('[data-role="apv-status-tags"] [data-s="rejected"]').click(), p.wait_for_timeout(200)))]),
    dict(name='全部單據', hash='#/approvals/all', scope='all', shots=[('清單', lambda p: None), ('狀態_簽核中', lambda p: (p.locator('[data-s="signing"]').click(), p.wait_for_timeout(200))),
                                                                  ('狀態_承辦中', lambda p: (p.locator('[data-s="handling"]').click(), p.wait_for_timeout(200))),
                                                                  ('狀態_退回', lambda p: (p.locator('[data-s="rejected"]').click(), p.wait_for_timeout(200))),
                                                                  ('狀態_作廢', lambda p: (p.locator('[data-s="voided"]').click(), p.wait_for_timeout(200))),
                                                                  ('三點選單', lambda p: (p.locator('[data-s=""]').click(), p.locator('[data-role="apv-card"][data-id="APV-261220-102"] [data-act="menu"]:visible').click() if p.viewport_size['width'] > 860 else None, p.wait_for_timeout(200))),
                                                                  ('作廢確認框', lambda p: (open_row(p, 'APV-261220-102'), p.locator('[data-role="apv-foot"] [data-act="void"]:visible').click(), p.wait_for_selector('.dialog-actions', timeout=8000), p.wait_for_timeout(200)) if p.viewport_size['width'] <= 860 else (p.locator('[data-role="apv-card"][data-id="APV-261220-102"] [data-act="menu"]').click(), p.locator('[data-role="apv-menu"] [data-act="void"]').click(), p.wait_for_selector('.dialog-actions', timeout=8000), p.wait_for_timeout(200))),
                                                                  ('面板', lambda p: (p.keyboard.press('Escape'), p.wait_for_timeout(100), p.locator('.dialog-actions .btn', has_text='取消').click() if p.locator('.dialog-actions').count() else None, open_row(p, 'APV-261220-102')))]),
]
def fz_check(page):
    """字體特大時：面板底部動作列一定要完整在畫面內（右緣不超出視窗、每顆鈕都看得到）"""
    return page.evaluate('''() => {
      const foot = document.querySelector('[data-role="apv-panel"][data-open="1"] [data-role="apv-foot"]');
      if (!foot || !foot.getBoundingClientRect().width) return 'no-foot';   // 全部單據在電腦版沒有底部動作列（動作收在每列「⋯」）
      const vw = window.innerWidth, vh = window.innerHeight, bad = [];
      foot.querySelectorAll('button').forEach((b) => { const r = b.getBoundingClientRect(); if (r.right > vw + 0.5 || r.left < -0.5 || r.bottom > vh + 0.5 || r.width < 40) bad.push(b.textContent.trim() + ':' + Math.round(r.left) + '-' + Math.round(r.right)); });
      return bad.join(',');
    }''')


# 第 6 點：極端資料（百萬金額、超長事由／姓名／單位名／退回原因）與字體特大（--fz 1.3）
EXTRA = [
    dict(name='極端資料_待我簽', hash='#/approvals/sign', scope='sign', extreme=True, shots=[('清單', lambda p: None), ('面板', lambda p: open_row(p, 'APV-261221-901'))]),
    dict(name='極端資料_待我辦', hash='#/approvals/handle', scope='handle', extreme=True, shots=[('清單', lambda p: None), ('面板', lambda p: open_row(p, 'APV-261219-903'))]),
    dict(name='極端資料_我的單', hash='#/approvals/mine', scope='mine', extreme=True, shots=[('清單', lambda p: None), ('面板_被退回', lambda p: open_row(p, 'APV-261220-902'))]),
    dict(name='極端資料_全部單據', hash='#/approvals/all', scope='all', extreme=True, shots=[('清單', lambda p: None), ('面板', lambda p: open_row(p, 'APV-261221-901'))]),
    dict(name='字體特大_待我簽', hash='#/approvals/sign', scope='sign', fz=3, shots=[('清單', lambda p: None), ('面板_個人代墊', lambda p: open_row(p, 'APV-261222-101')), ('面板_差旅', lambda p: open_row(p, 'APV-261219-103'))]),
    dict(name='字體特大_待我辦', hash='#/approvals/handle', scope='handle', fz=3, shots=[('清單', lambda p: None), ('面板_請購', lambda p: open_row(p, 'APV-261218-201')), ('面板_離職單', lambda p: open_row(p, 'APV-261217-202'))]),
    dict(name='字體特大_我的單', hash='#/approvals/mine', scope='mine', fz=3, shots=[('清單', lambda p: None), ('面板_簽核中可撤回', lambda p: open_row(p, 'APV-261222-301')), ('面板_被退回', lambda p: open_row(p, 'APV-261219-302'))]),
    dict(name='字體特大_全部單據', hash='#/approvals/all', scope='all', fz=3, shots=[('清單', lambda p: None), ('面板', lambda p: open_row(p, 'APV-261220-102')), ('面板_退回', lambda p: open_row(p, 'APV-261213-403'))]),
    dict(name='極端特大_待我簽', hash='#/approvals/sign', scope='sign', extreme=True, fz=3, shots=[('清單', lambda p: None), ('面板', lambda p: open_row(p, 'APV-261221-901'))]),
    dict(name='極端特大_我的單', hash='#/approvals/mine', scope='mine', extreme=True, fz=3, shots=[('清單', lambda p: None), ('面板_被退回', lambda p: open_row(p, 'APV-261220-902'))]),
    dict(name='極端特大_全部單據', hash='#/approvals/all', scope='all', extreme=True, fz=3, shots=[('清單', lambda p: None), ('面板', lambda p: open_row(p, 'APV-261221-901'))]),
]
PAGES = BATCH2 + EXTRA   # 另一位工程師在別的分支加核決權限、差旅設定時，在這裡再接他的清單


def hide_toasts(page):
    page.add_style_tag(content='[class*="toast"]{visibility:hidden!important}')


def measure(page):
    return page.evaluate('() => [document.documentElement.scrollWidth, window.innerWidth]')


def new_context(browser, width, height=900):
    ctx = browser.new_context(viewport={'width': width, 'height': height})
    return ctx


def make_page(browser, base, width, empty=False, who='admin', extreme=False):
    ext = []
    ctx = new_context(browser, width)
    page = ctx.new_page()
    page.route(EXTERNAL, lambda route: (ext.append(route.request.url), route.abort()))   # 先註冊、後註冊的 mock 路由優先；沒被 mock 接住的外網請求一律中止並記錄
    mock = M(base, empty, extreme)
    mock.install(page)
    login(page, base, who, '?ui=new')
    return ctx, page, mock, ext


def serve(port, headless):
    httpd, base = start_server(port)
    ext = []
    with sync_playwright() as pw:
        mock = M(base)
        print('預覽網址（只綁 127.0.0.1、全程假資料）：%s/index.html?ui=new#/approvals/sign' % base)
        if headless:
            browser = pw.chromium.launch()
        else:
            browser = pw.chromium.launch(headless=False)
        ctx = browser.new_context(viewport={'width': 1384, 'height': 900})
        page = ctx.new_page()
        page.route(EXTERNAL, lambda route: (ext.append(route.request.url), route.abort()))
        mock.install(page)
        login(page, base, 'admin', '?ui=new')
        page.goto(base + '/index.html?ui=new#/approvals/sign')
        page.wait_for_selector(ready('sign'), timeout=15000)
        print('已用示範帳號登入表單簽核（待我簽）；縮到 860px 以下看手機版。%s' % ('Ctrl-C 結束。' if headless else '關掉視窗就結束。'))
        try:
            if headless:
                threading.Event().wait()
            else:
                page.wait_for_event('close', timeout=0)
        except KeyboardInterrupt:
            pass
        browser.close()
    httpd.shutdown()
    if ext:
        print('有外網請求被擋：%s' % ext)


def shoot(out, port):
    os.makedirs(out, exist_ok=True)
    httpd, base = start_server(port)
    lines, bad = [], 0
    ext_all = []
    only = [x for x in os.environ.get('APV_SHOTS_ONLY', '').split(',') if x]   # 除錯用：只拍指定的畫面名稱，例如 APV_SHOTS_ONLY=全部單據
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for w in WIDTHS:
            for pg in PAGES:
                if only and pg['name'] not in only:
                    continue
                ctx, page, mock, ext = make_page(browser, base, w, pg.get('empty', False), pg.get('who', 'admin'), pg.get('extreme', False))
                page.goto(base + '/index.html?ui=new' + pg['hash'])
                if pg.get('wait_empty'):
                    page.wait_for_selector('.apl-root[data-empty="1"] [data-role="apv-empty"]', timeout=15000)
                else:
                    page.wait_for_selector(ready(pg['scope']), timeout=15000)
                    wait_rows(page, pg['scope'])
                if pg.get('fz'):   # 管理系統「字體」設定＝<html data-fz>（1 標準／2 大／3 特大；platform/font-size.js setFz 也只做這件事）
                    page.evaluate("v => document.documentElement.setAttribute('data-fz', String(v))", pg['fz'])
                    page.wait_for_timeout(300)
                    if not pg.get('wait_empty'):
                        wait_rows(page, pg['scope'])
                hide_toasts(page)
                page.wait_for_timeout(300)
                for suffix, act in pg['shots']:
                    try:
                        reset_view(page)
                        r = act(page)
                    except Exception as e:   # 一個動作失敗不要整支停：記下來、標 FAIL
                        lines.append('FAIL｜%s｜%s｜寬 %d｜動作失敗：%s' % (pg['name'], suffix, w, str(e).splitlines()[0][:160]))
                        bad += 1
                        continue
                    if r is False:
                        continue
                    page.wait_for_timeout(250)
                    name = '%s_%s_%d.png' % (pg['name'], suffix, w)
                    open_panel = page.locator('[data-role="apv-panel"][data-open="1"]').count() > 0
                    page.screenshot(path=os.path.join(out, name), full_page=(w <= 860 and not open_panel))
                    sw, iw = measure(page)
                    ok = sw <= iw
                    if pg.get('fz') and open_panel:
                        fc = fz_check(page)
                        if fc not in ('', 'no-foot'):
                            ok = False
                            lines.append('FAIL｜%s｜%s｜寬 %d｜底部動作列有鈕超出視窗：%s' % (pg['name'], suffix, w, fc))
                    if not ok:
                        bad += 1
                    lines.append('%s｜%s｜%s｜寬 %d｜scrollWidth=%d innerWidth=%d' % ('OK  ' if ok else 'FAIL', pg['name'], suffix, w, sw, iw))
                    if not ok:
                        print('FAIL 橫向捲動：%s' % name)
                ext_all += ext
                ctx.close()
        browser.close()
    httpd.shutdown()
    if ext_all:
        lines.append('FAIL｜有外網請求：%s' % ext_all)
        bad += 1
    open(os.path.join(out, '橫捲量測.txt'), 'w', encoding='utf-8').write('\n'.join(lines) + '\n')
    print('\n'.join(lines))
    print('結束：%s' % ('有 %d 項 FAIL' % bad if bad else '全部沒有橫向捲動、沒有外網請求'))
    sys.exit(1 if bad else 0)


def main():
    argv = sys.argv[1:]
    if '--serve' in argv:
        nums = [a for a in argv if a.isdigit()]
        serve(int(nums[0]) if nums else 9371, '--headless' in argv)
        return
    if not argv:
        print(__doc__)
        sys.exit(2)
    shoot(argv[0], int(argv[1]) if len(argv) > 1 else 9372)


if __name__ == '__main__':
    main()
