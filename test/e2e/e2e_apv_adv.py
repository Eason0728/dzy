#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e：個人代墊核決表（多關簽核）＋月底彙整清單的前端（docs/approvals/adv-matrix.md 第 7 節）。全部假名、全程 mock、零真實網路。

後端是這支測試裡的假回應（形狀照 adv-matrix.md 第 2、4 節；規則正本在 apps-script/platform/ApprovalRoute.gs、ApprovalAdvMonthly.gs，由 node 測試驗）。
① 管理者 1280：送個人代墊（金額預告會經過哪幾關）→ 確認框逐關 → 待我簽展開看每一關（區經理、略過、本人略過、前面已簽過、警示）→ 逐關核准
   → 首頁提醒／月底清單核准（兩關）、退回（必填原因）→ 核決權限頁唯讀看六張表、三位指定簽核人、警示。
② 店長 375：我的單看到被退回的清單與原因 → 補說明重新送簽（必填）；320 寬也量一次。
③ 管理者 375／320：待我簽、我的單、核決權限、首頁待處理都沒有橫向捲動。
④ 開關關：送單不預告、我的單沒有月底清單入口、核決權限頁標明「未啟用」。
全程檢查畫面文字不出現 adv_ 代碼。截圖存 APV_ADV_SHOTS（預設 scratchpad/adv-shots，不進 repo；2026-12-14 起另有 monthly-pair-375、monthly-voided-375）。
"""
import copy
import os
import random
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import apv_mock
from common import MockBackend, check, finish, login, open_module, start_server

from playwright.sync_api import sync_playwright

PORT = int(os.environ.get('E2E_PORT') or random.randint(41000, 49000))
SHOT_DIR = os.environ.get('APV_ADV_SHOTS') or '/private/tmp/claude-501/-Users-dingzhaoyuan/89baeec0-e8e8-4b52-b454-466cd98a524f/scratchpad/adv-shots'
TINY_JPEG = __import__('base64').b64decode(apv_mock.TINY_JPEG_B64)
NOW = apv_mock.NOW
SENDER = apv_mock.SENDER
SND = dict(SENDER, brand_name='測試品牌甲', dept_name='')   # 月底清單的送件人（2026-12-14 起後端多給 brand_name、dept_name）
SND_B = dict(SENDER, brand_name='測試品牌乙', dept_name='')   # 同名單位、另一個品牌（同月分兩張用）
EXTERNAL = re.compile(r'^https?://(?!127\.0\.0\.1)')

P_AREA = {'emp': 'DZY902', 'name': '測試區經理'}
P_TOP = {'emp': 'DZY904', 'name': '測試高層'}   # 同一人兼執行長與總經理 → 總經理關「前面已簽過」


def step(role, label, status='pending', cands=None, **kw):
    d = {'role': role, 'label': label, 'mx': 1, 'scope': 'x', 'of': 'DZY901', 'status': status, 'candidates': cands or []}
    d.update(kw)
    return d


def matrix_route(amount, table_name='店長'):
    """店長表：≤2,000 區經理；≤5,000＋營運總監（這裡沒人）；≤10,000＋執行長；以上＋總經理（和執行長同一人）"""
    chain = [('adv_area', '區經理', [P_AREA]), ('adv_ops', '營運總監', []), ('ceo', '執行長', [P_TOP]), ('gm', '總經理', [P_TOP])]
    n = 1 if amount <= 2000 else 2 if amount <= 5000 else 3 if amount <= 10000 else 4
    return {'v': 1, 'thr_ver': 0, 'row': {'seq': n, 'max': amount, 'role': chain[n - 1][0]}, 'handler': 'fin',
            'matrix': {'v': 1, 'table': 'store', 'name': table_name, 'chain': [c[0] for c in chain] + ['chair']},
            'steps': [step(r, l, 'pending', c) for r, l, c in chain[:n]]}


LADDER_STORE = [{'max': 2000, 'role': 'adv_area', 'label': '區經理'}, {'max': 5000, 'role': 'adv_ops', 'label': '營運總監'},
                {'max': 10000, 'role': 'ceo', 'label': '執行長'}, {'max': None, 'role': 'gm', 'label': '總經理'}]


def preview_matrix(r):
    """送單預覽的 matrix：多回 ladder（整張店長表）與 at（這筆金額落在第幾級，0 起）；送出後凍結的路線不帶這兩欄"""
    return dict(r['matrix'], ladder=LADDER_STORE, at=len(r['steps']) - 1)


def freeze(route):
    """送出時：沒人的關先略過"""
    for s in route['steps']:
        if not s['candidates']:
            s['status'] = 'skipped'
    return route


def first_pending(route):
    for i, s in enumerate(route['steps']):
        if s['status'] == 'pending':
            return i
    return None


ADV = {
    'on': True, 'monthly_on': True,
    'tables': [
        {'key': 'store', 'name': '店長', 'rows': [{'max': 2000, 'signers': [{'role': 'adv_area', 'label': '區經理'}]},
                                                 {'max': 5000, 'signers': [{'role': 'adv_area', 'label': '區經理'}, {'role': 'adv_ops', 'label': '營運總監'}]},
                                                 {'max': 10000, 'signers': [{'role': 'adv_area', 'label': '區經理'}, {'role': 'adv_ops', 'label': '營運總監'}, {'role': 'ceo', 'label': '執行長'}]},
                                                 {'max': None, 'signers': [{'role': 'adv_area', 'label': '區經理'}, {'role': 'adv_ops', 'label': '營運總監'}, {'role': 'ceo', 'label': '執行長'}, {'role': 'gm', 'label': '總經理'}]}]},
        {'key': 'area', 'name': '區經理、督導', 'rows': [{'max': 3000, 'signers': [{'role': 'adv_ops', 'label': '營運總監'}]}, {'max': 8000, 'signers': [{'role': 'adv_ops', 'label': '營運總監'}, {'role': 'ceo', 'label': '執行長'}]}, {'max': None, 'signers': [{'role': 'adv_ops', 'label': '營運總監'}, {'role': 'ceo', 'label': '執行長'}, {'role': 'gm', 'label': '總經理'}]}]},
        {'key': 'trainer', 'name': '訓練專員', 'rows': [{'max': 3000, 'signers': [{'role': 'adv_train', 'label': '訓練部總監'}]}, {'max': 8000, 'signers': [{'role': 'adv_train', 'label': '訓練部總監'}, {'role': 'ceo', 'label': '執行長'}]}, {'max': None, 'signers': [{'role': 'adv_train', 'label': '訓練部總監'}, {'role': 'ceo', 'label': '執行長'}, {'role': 'gm', 'label': '總經理'}]}]},
        {'key': 'engineer', 'name': '工程主任', 'rows': [{'max': 3000, 'signers': [{'role': 'adv_eng', 'label': '工程部總監'}]}, {'max': 8000, 'signers': [{'role': 'adv_eng', 'label': '工程部總監'}, {'role': 'ceo', 'label': '執行長'}]}, {'max': None, 'signers': [{'role': 'adv_eng', 'label': '工程部總監'}, {'role': 'ceo', 'label': '執行長'}, {'role': 'gm', 'label': '總經理'}]}]},
        {'key': 'pm', 'name': '專案經理', 'rows': [{'max': 3000, 'signers': [{'role': 'adv_fin', 'label': '財務部總監'}]}, {'max': 8000, 'signers': [{'role': 'adv_fin', 'label': '財務部總監'}, {'role': 'ceo', 'label': '執行長'}]}, {'max': None, 'signers': [{'role': 'adv_fin', 'label': '財務部總監'}, {'role': 'ceo', 'label': '執行長'}, {'role': 'gm', 'label': '總經理'}]}]},
        {'key': 'director', 'name': '總監', 'rows': [{'max': 9000, 'signers': [{'role': 'ceo', 'label': '執行長'}]}, {'max': None, 'signers': [{'role': 'ceo', 'label': '執行長'}, {'role': 'gm', 'label': '總經理'}]}]},
    ],
    'heads': [
        {'dept': 'training', 'dept_name': '訓練部', 'role': 'adv_train', 'label': '訓練部總監', 'emp_no': 'DZY915', 'name': '測試辰', 'ok': True, 'source': 'assigned', 'error': '', 'people': [{'emp': 'DZY915', 'name': '測試辰'}]},
        {'dept': 'eng', 'dept_name': '工程部', 'role': 'adv_eng', 'label': '工程部總監', 'emp_no': 'DZY999', 'name': '', 'ok': False, 'source': 'assigned', 'error': 'not_found', 'people': []},
        {'dept': 'fin', 'dept_name': '財務部', 'role': 'adv_fin', 'label': '財務部總監', 'emp_no': '', 'name': '', 'ok': True, 'source': 'dept_head', 'error': '', 'people': [{'emp': 'DZY912', 'name': '測試甲'}, {'emp': 'DZY934', 'name': '測試乙'}]},
    ],
    'warnings': [
        {'code': 'head_not_found', 'role': 'adv_eng', 'label': '工程部總監', 'scope': 'eng', 'names': []},
        {'code': 'multi', 'role': 'adv_fin', 'label': '財務部總監', 'scope': 'dzy-hq/fin', 'names': ['測試甲', '測試乙']},
        {'code': 'vacant', 'role': 'adv_ops', 'label': '營運總監', 'scope': '墨竹亭', 'names': []},
    ],
}


def item(fid, date, desc, amount, status, need, **kw):
    d = {'form_id': fid, 'form_rev': 1, 'submitted_at': NOW, 'date': date, 'desc': desc, 'category': 'other', 'amount': amount, 'status': status,
         'need': [{'role': r, 'label': l} for r, l in need], 'carry': False, 'prev_list': '', 'now': {'status': status, 'rev': 1, 'amount': amount}, 'valid': True, 'superseded': False, 'moved_to': ''}
    d.update(kw)
    return d


def mlist(lid, month, status, items, steps, **kw):
    valid = sum(i['amount'] for i in items if i['valid'])
    d = {'id': lid, 'month': month, 'status': status, 'rev': 1, 'step': 0, 'sender': SND, 'count': len(items), 'total': sum(i['amount'] for i in items),
         'total_valid': valid, 'steps': steps, 'items': items, 'created_at': NOW, 'updated_at': NOW,
         'events': [{'at': NOW, 'rev': 1, 'actor': SENDER, 'action': 'submit', 'note': ''}]}
    d.update(kw)
    return d


class AdvMock(MockBackend):
    def __init__(self, base):
        super().__init__(base)
        self.adv_on = True
        self.apv_state = apv_mock.new_state()
        st = self.apv_state
        # 已在簽核中的一張新規則單：每一種關卡狀態都有（done／略過／本人略過／前面已簽過／等人／警示）
        st['forms'].append({
            'id': 'APV-261214-910', 'type': 'advance', 'status': 'signing', 'rev': 1, 'step': 3, 'sender': SENDER, 'amount': 12000,
            'body': {'spend_date': '2026-12-13', 'category': 'repair', 'amount': 12000, 'desc': '冷凍庫門修理', 'payee': 'self'},
            'files': [{'id': 'F001', 'kind': 'receipt', 'bytes': 90000}], 'handler_dept': 'fin', 'created_at': NOW - 3 * apv_mock.HOUR, 'updated_at': NOW - apv_mock.HOUR, 'stuck': False,
            'route': {'v': 1, 'thr_ver': 0, 'row': {'seq': 4, 'max': 12000, 'role': 'gm'}, 'handler': 'fin',
                      'matrix': {'v': 1, 'table': 'store', 'name': '店長', 'chain': []},
                      'steps': [step('adv_area', '區經理', 'done', [P_AREA], by='DZY902'),
                                step('adv_ops', '營運總監', 'skipped'),
                                step('adv_eng', '工程部總監', 'skipped', self_skip=True),
                                step('ceo', '執行長', 'pending', [P_TOP, {'emp': 'DZY905', 'name': '測試執行長乙'}], warn='multi'),
                                step('gm', '總經理', 'done', [P_TOP], dup=True)]}})
        st['events']['APV-261214-910'] = [{'at': NOW - 3 * apv_mock.HOUR, 'rev': 1, 'actor': SENDER, 'action': 'submit', 'note': ''},
                                          {'at': NOW - apv_mock.HOUR, 'rev': 1, 'actor': {'emp': 'DZY902', 'name': '測試區經理'}, 'action': 'approve', 'note': ''}]
        # 月底清單：L1 等區經理、營運總監逐關簽（核准用）；L2 用來退回；L3 已退回（店長補說明重送用）
        A = ('adv_area', '區經理')
        O = ('adv_ops', '營運總監')
        self.lists = {
            'ADM-202611-DZY901': mlist('ADM-202611-DZY901', '2026-11', 'signing', [
                item('APV-261101-901', '2026-11-01', '冷藏櫃修理', 4800, 'handling', [A, O]),
                item('APV-261130-902', '2026-11-30', '文具耗材', 2500, 'signing', [A], carry=True),
                item('APV-261105-903', '2026-11-05', '交通費（重複，已作廢）', 1200, 'voided', [A], valid=False, now={'status': 'voided', 'rev': 1, 'amount': 1200}),
                item('APV-261108-904', '2026-11-08', '補貨計程車', 600, 'signing', [A], prev_list='ADM-202610-DZY901'),
            ], [step('adv_area', '區經理', 'pending', [P_AREA]), step('adv_ops', '營運總監', 'pending', [{'emp': 'DZY903', 'name': '測試營運總監'}])]),
            'ADM-202610-DZY901': mlist('ADM-202610-DZY901', '2026-10', 'signing', [
                item('APV-261001-905', '2026-10-01', '清潔用品', 1800, 'done', [A]),
                item('APV-261008-906', '2026-10-08', '備料食材', 3200, 'done', [A, O]),
            ], [step('adv_area', '區經理', 'pending', [P_AREA]), step('adv_ops', '營運總監', 'pending', [{'emp': 'DZY903', 'name': '測試營運總監'}])]),
            'ADM-202609-DZY901': mlist('ADM-202609-DZY901', '2026-09', 'rejected', [
                item('APV-260901-907', '2026-09-01', '設備零件', 2700, 'done', [A]),
                item('APV-260902-908', '2026-09-02', '設備零件（重複）', 2700, 'done', [A]),
                item('APV-260915-909', '2026-09-15', '冷凍庫門封條', 3300, 'signing', [A], valid=False, superseded=True, moved_to='ADM-202610-DZY901', now=None),
                item('APV-260920-910', '2026-09-20', '清潔用品', 800, 'signing', [A], valid=False, superseded=True, now=None),
            ], [step('adv_area', '區經理', 'pending', rej='DZY902'), step('adv_ops', '營運總監', 'pending')],   # 退回後後端不附候選人
                step=None, count=2, total=5400, total_valid=5400, reject_note={'note': '有一筆重複，請先請人資作廢', 'by': '測試區經理', 'at': NOW}),
        }
        self.lists['ADM-202609-DZY901']['events'].append({'at': NOW, 'rev': 1, 'actor': P_AREA, 'action': 'reject', 'note': '有一筆重複，請先請人資作廢'})

    # ---- 輸出 ----
    def can_of(self, l, who):
        return {'decide': who == 'admin' and l['status'] == 'signing', 'resend': who == 'lead' and l['status'] == 'rejected'}

    def out(self, l, who, full=False):
        o = {k: v for k, v in l.items() if k not in ('items', 'events', 'total_valid')}
        o['can'] = self.can_of(l, who)
        if full:
            o['items'], o['events'], o['total_valid'] = l['items'], l['events'], l['total_valid']
        return o

    def visible(self, who):
        if who == 'admin':
            return [l for l in self.lists.values()]
        if who == 'lead':
            return [l for l in self.lists.values() if l['sender']['emp'] == 'DZY901']
        return []

    # ---- action ----
    def apv_action(self, action, payload, token=''):
        who = (token or '').replace('e2e-token-', '')
        st = self.apv_state
        if action == 'apvThresholdGet':
            res = super().apv_action(action, payload, token)
            if who == 'admin' or self.adv_on:
                adv = copy.deepcopy(ADV)
                adv['on'] = self.adv_on
                adv['monthly_on'] = self.adv_on
                res['data']['adv'] = adv
            return res
        if action == 'apvRoutePreview' and payload.get('type') == 'advance' and self.adv_on:
            r = matrix_route(int(payload.get('amount') or 0))
            return {'ok': True, 'data': {'steps': r['steps'], 'handler': 'fin', 'matrix': preview_matrix(r)}}
        if action == 'apvTodo':
            res = super().apv_action(action, payload, token)
            mon = []
            if self.adv_on or any(l['status'] in ('signing', 'rejected') for l in self.visible(who)):
                if who == 'admin':
                    mon = [dict(self.out(l, who), act='sign') for l in self.lists.values() if l['status'] == 'signing']
                elif who == 'lead':
                    mon = [dict(self.out(l, who), act='resend') for l in self.lists.values() if l['status'] == 'rejected']
            if mon:
                res['data']['monthly'] = mon
            return res
        if action == 'apvSubmit' and payload.get('type') == 'advance' and self.adv_on:
            res = super().apv_action(action, payload, token)
            if res.get('ok'):
                f = [x for x in st['forms'] if x['id'] == res['data']['id']][0]
                f['route'] = freeze(matrix_route(f['amount']))
                f['step'] = first_pending(f['route'])
                res['data']['route'] = f['route']
            return res
        if action == 'apvDecide':
            f = [x for x in st['forms'] if x['id'] == payload.get('id')]
            if f and f[0]['route'].get('matrix') and payload.get('decision') == 'approve':
                st['calls'].append((action, copy.deepcopy(payload), who))
                f = f[0]
                if payload.get('rev') != f['rev'] or payload.get('step') != f['step']:
                    return {'ok': False, 'error': 'conflict'}
                steps = f['route']['steps']
                steps[f['step']]['status'] = 'done'
                who_emp = (steps[f['step']]['candidates'] or [{}])[0].get('emp')
                nxt = f['step'] + 1
                while nxt < len(steps):
                    s = steps[nxt]
                    if s['status'] == 'skipped':
                        nxt += 1
                        continue
                    if who_emp and any(c['emp'] == who_emp for c in s['candidates']):
                        s['status'], s['dup'] = 'done', True
                        nxt += 1
                        continue
                    break
                if nxt >= len(steps):
                    f['status'], f['step'] = 'handling', None
                else:
                    f['step'] = nxt
                return {'ok': True, 'data': {'status': f['status'], 'step': f['step']}}
        if action == 'apvAdvMonthlyList':
            return {'ok': True, 'data': {'on': self.adv_on, 'lists': [self.out(l, who) for l in self.visible(who)]}}
        if action == 'apvAdvMonthlyGet':
            l = self.lists.get(payload.get('id'))
            if not l or l not in self.visible(who):
                return {'ok': False, 'error': 'not_found'}
            return {'ok': True, 'data': {'list': self.out(l, who, True)}}
        if action in ('apvAdvMonthlyDecide', 'apvAdvMonthlyResend'):
            st['calls'].append((action, copy.deepcopy(payload), who))
            l = self.lists.get(payload.get('id'))
            if not l or l not in self.visible(who):
                return {'ok': False, 'error': 'not_found'}
            note = (payload.get('note') or '').strip()
            if action == 'apvAdvMonthlyDecide':
                if not self.can_of(l, who)['decide']:
                    return {'ok': False, 'error': 'forbidden'}
                if payload.get('rev') != l['rev'] or payload.get('step') != l['step']:
                    return {'ok': False, 'error': 'conflict'}
                if payload.get('decision') == 'reject':
                    if not 1 <= len(note) <= 200:
                        return {'ok': False, 'error': 'bad_request', 'data': {'message': '退回要寫原因'}}
                    l['steps'][l['step']]['rej'] = P_AREA['emp']
                    for s in l['steps']:
                        s['candidates'] = []   # 同真後端：不在簽核中就不附候選人
                    l['status'], l['step'] = 'rejected', None
                    l['reject_note'] = {'note': note, 'by': '測試區經理', 'at': NOW}
                    l['events'].append({'at': NOW, 'rev': l['rev'], 'actor': P_AREA, 'action': 'reject', 'note': note})
                else:
                    l['steps'][l['step']]['status'] = 'done'
                    l['events'].append({'at': NOW, 'rev': l['rev'], 'actor': P_AREA, 'action': 'approve', 'note': ''})
                    if l['step'] + 1 >= len(l['steps']):
                        l['status'], l['step'] = 'done', None
                    else:
                        l['step'] += 1
                return {'ok': True, 'data': {'status': l['status'], 'step': l['step']}}
            if not self.can_of(l, who)['resend']:
                return {'ok': False, 'error': 'forbidden'}
            if payload.get('rev') != l['rev']:
                return {'ok': False, 'error': 'conflict'}
            if not 1 <= len(note) <= 200:
                return {'ok': False, 'error': 'bad_request', 'data': {'message': '請寫補充說明'}}
            l['rev'] += 1
            l['status'], l['step'] = 'signing', 0
            l.pop('reject_note', None)
            for s in l['steps']:
                s['status'] = 'pending'
                s.pop('rej', None)
                s['candidates'] = [P_AREA] if s['role'] == 'adv_area' else [{'emp': 'DZY903', 'name': '測試營運總監'}]
            l['events'].append({'at': NOW, 'rev': l['rev'], 'actor': SENDER, 'action': 'submit', 'note': note})
            return {'ok': True, 'data': {'status': 'signing', 'rev': l['rev'], 'count': l['count'], 'total': l['total']}}
        return super().apv_action(action, payload, token)


def shot(page, name):
    os.makedirs(SHOT_DIR, exist_ok=True)
    hide = page.add_style_tag(content='[class*="toast"]{visibility:hidden!important}')   # 拍畫面時不要讓「登入成功」之類的提示蓋住內容
    page.screenshot(path=os.path.join(SHOT_DIR, name + '.png'), full_page=False)
    hide.evaluate('(e) => e.remove()')


def calls(mock, action):
    return [c for c in mock.apv_state['calls'] if c[0] == action]


def overflow(page):
    return page.evaluate('document.documentElement.scrollWidth')


def dlg(page, label):
    page.locator('.dialog-actions .btn', has_text=label).click()


def goto_tab(page, tab):
    page.locator('[data-role="view-nav"] .nav-item', has_text=tab).first.click()
    page.wait_for_function("(t) => { if (t === '送單') return !!document.querySelector('[data-role=\"view-content\"] [data-role=\"apv-submit\"]'); const e = document.querySelector('[data-role=\"view-content\"] .card-title'); return !!e && e.innerText.indexOf(t) !== -1; }", arg=tab, timeout=8000)
    page.wait_for_function("() => !document.querySelector('[data-role=\"view-content\"]').innerText.includes('讀取中')", timeout=8000)


def no_code(page, label):
    """整個畫面文字（含對話框）不出現 adv_ 代碼"""
    txt = page.evaluate("document.body.innerText + ' ' + document.body.innerHTML.replace(/data-[a-z-]+=\"[^\"]*\"/g, '')")
    check('adv_' not in txt, '★畫面不含 adv_：%s' % label)


def new_page(browser, mock, width, height=900, ext=None):
    ctx = browser.new_context(viewport={'width': width, 'height': height})
    page = ctx.new_page()
    # 外網守門：先註冊（後註冊的 mock 路由優先），沒被 mock 接住的非本機請求一律中止並記錄
    page.route(EXTERNAL, lambda route: (ext.append(route.request.url), route.abort()))
    mock.install(page)
    return ctx, page


def main():
    httpd, base = start_server(PORT)
    mock = AdvMock(base)
    ext = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()

            # ── ① 管理者 1280 ───────────────────────────────
            ctx, ad = new_page(browser, mock, 1280, 900, ext)
            login(ad, base, 'admin')
            ad.wait_for_selector('[data-role="module-card"][data-module="approvals"]', timeout=10000)
            ad.wait_for_function("() => document.querySelector('[data-role=\"module-card\"][data-module=\"approvals\"]').innerText.includes('月底代墊彙整')", timeout=8000)
            card = ad.inner_text('[data-role="module-card"][data-module="approvals"]')
            check('月底代墊彙整待我簽 2 張' in card, '★首頁提醒有月底彙整待我簽 2 張：%s' % card.replace('\n', ' '))
            shot(ad, 'home-1280')
            no_code(ad, '首頁')
            ad.click('[data-nav="approvals"]')
            ad.wait_for_selector('[data-role="view-nav"] .nav-item')
            tabs = [t.strip() for t in ad.locator('[data-role="view-nav"] .nav-item').all_inner_texts()]
            check(tabs == ['送單', '我的單', '待我簽', '待我辦', '全部單據', '核決權限', '差旅設定'], '★月底清單放在既有分頁裡，沒有新增分頁：%s' % tabs)

            # 送單：金額預告
            goto_tab(ad, '送單')
            ad.wait_for_selector('[data-type="advance"]')
            ad.click('[data-type="advance"]')
            check(ad.locator('[data-role="adv-route-hint"]').count() == 0, '還沒填金額：沒有預告')
            ad.fill('#f-amount', '4800')
            ad.wait_for_selector('[data-role="adv-route-hint"]', timeout=5000)
            hint = ad.inner_text('[data-role="adv-route-hint"]')
            hint_steps = ad.inner_text('[data-role="adv-route-hint"] [data-role="route"]')   # 2026-12-15 起預告裡多了整張表的階梯（列出每一級角色），「會經過誰」要只看逐關清單
            check('4,800' in hint and '區經理' in hint and '營運總監（目前沒有人，略過）' in hint and '執行長' not in hint_steps, '★送單預告：4,800 → 區經理、營運總監（沒人略過）：%s' % hint)
            ad.fill('#f-amount', '12000')
            ad.wait_for_function("() => document.querySelector('[data-role=\"adv-route-hint\"] [data-role=\"route\"]').innerText.indexOf('總經理') !== -1", timeout=5000)
            check('執行長' in ad.inner_text('[data-role="adv-route-hint"] [data-role="route"]'), '金額改 12,000 → 預告跟著變（多執行長、總經理）')
            ad.fill('#f-amount', '4800')
            ad.wait_for_function("() => document.querySelector('[data-role=\"adv-route-hint\"] [data-role=\"route\"]').innerText.indexOf('總經理') === -1", timeout=5000)
            # 核決階梯：data-end 的那一關跟著金額走（4,800 → 營運總監；12,000 → 總經理；再改回 4,800）
            def ladder_end():
                return ad.evaluate("() => { const g = [...document.querySelectorAll('[data-role=\"route-ladder\"] [data-role=\"ladder-gate\"]')]; return {n: g.length, end: g.findIndex((x) => x.dataset.end === '1'), on: g.filter((x) => x.dataset.on === '1').length, txt: g.map((x) => x.innerText.replace(/\\s+/g, ' ').trim())}; }")
            lad = ladder_end()
            check(lad['n'] == 4 and lad['end'] == 1 and lad['on'] == 2, '★核決階梯：4 關、4,800 → 簽到第 2 關（營運總監）：%s' % lad)
            check('2,000 以內' in lad['txt'][0] and '超過 10,000' in lad['txt'][3], '★階梯金額字樣：%s' % lad['txt'])
            check('這張 4,800 元，簽到『營運總監』為止' in ad.inner_text('[data-role="ladder-hint"]'), '★階梯說明小字：%s' % ad.inner_text('[data-role="ladder-hint"]'))
            ad.fill('#f-amount', '12000')
            ad.wait_for_function("() => { const g = document.querySelector('[data-role=\"ladder-gate\"][data-end=\"1\"]'); return !!g && g.innerText.indexOf('總經理') !== -1; }", timeout=5000)
            lad = ladder_end()
            check(lad['end'] == 3 and lad['on'] == 4, '★金額改 12,000 → 簽到最後一關（總經理）、四關全亮：%s' % lad)
            ad.fill('#f-amount', '4800')
            ad.wait_for_function("() => { const g = document.querySelector('[data-role=\"ladder-gate\"][data-end=\"1\"]'); return !!g && g.innerText.indexOf('營運總監') !== -1; }", timeout=5000)
            check(ladder_end()['end'] == 1, '★金額改回 4,800 → 簽到營運總監')
            ad.fill('#f-desc', '測試維修')
            ad.set_input_files('[data-role="photo-file"]', {'name': 'r.jpg', 'mimeType': 'image/jpeg', 'buffer': TINY_JPEG})
            ad.wait_for_selector('[data-role="photo-picker"] img[alt="照片 1"]', timeout=8000)
            shot(ad, 'submit-hint-1280')
            no_code(ad, '送單頁')
            ad.click('[data-act="preview"]')
            ad.wait_for_selector('.dialog-actions')
            body = ad.inner_text('.dialog-body')
            check('第 1 關：區經理：由 測試區經理 簽' in body and '第 2 關：營運總監：目前沒有人，略過' in body, '★預覽簽核路線逐關：區經理、營運總監略過：%s' % body.replace('\n', ' / '))
            shot(ad, 'submit-route-dialog-1280')
            no_code(ad, '路線確認框')
            dlg(ad, '知道了')
            ad.click('[data-act="send"]')
            ad.wait_for_selector('.dialog-actions')
            dlg(ad, '確定送出')
            ad.wait_for_selector('[data-role="apv-card"]', timeout=8000)
            sub = calls(mock, 'apvSubmit')[-1][1]
            check(sub['type'] == 'advance' and sub['body']['amount'] == 4800, '送出 payload 不變：%s' % sub['body'])

            # 待我簽：新規則單逐關顯示＋月底清單
            goto_tab(ad, '待我簽')
            ad.wait_for_selector('[data-role="apv-monthly-card"]')
            check(ad.locator('[data-role="apv-monthly-card"]').count() == 2, '待我簽：月底代墊彙整 2 張（區塊在標題下、單據之前）')
            check(ad.locator('[data-role="apv-card"]').count() >= 2, '待我簽：一般單據照常')
            c910 = ad.locator('[data-role="apv-card"][data-id="APV-261214-910"]')
            c910.locator('[data-act="view"]').click()
            c910.locator('[data-role="detail-body"]').wait_for(timeout=8000)
            txt = c910.inner_text()
            check('區經理：已簽' in txt and '營運總監：目前沒有人，略過' in txt and '工程部總監：送件人本人，略過' in txt and '執行長：等 測試高層、測試執行長乙 簽' in txt
                  and '總經理：前面已簽過，自動完成' in txt and '有兩位以上同職稱' in txt, '★逐關顯示：已簽／略過／本人略過／等誰簽／自動完成／同職稱警示：%s' % txt.replace('\n', ' / '))
            check('卡在：執行長' in c910.inner_text(), '卡在誰用中文職稱')
            check(c910.inner_text().count('略過') == 2 and '略過 營運總監' not in c910.inner_text() and '略過 工程部總監' not in c910.inner_text(), '★略過只寫一次（圖示不再重複寫字）：兩個略過的關各一次：%s' % c910.inner_text().replace('\n', ' / '))
            c910.scroll_into_view_if_needed()
            shot(ad, 'sign-steps-1280')
            no_code(ad, '待我簽（展開明細）')
            # 逐關核准剛送的那張（4,800：區經理 → 營運總監沒人略過 → 完成）
            new_id = [f['id'] for f in mock.apv_state['forms'] if f['type'] == 'advance' and f['id'] not in ('APV-261018-901', 'APV-261016-903', 'APV-261214-910') and f['route'].get('matrix')][0]
            cn = ad.locator('[data-role="apv-card"][data-id="%s"]' % new_id)
            cn.locator('[data-act="view"]').click()
            cn.locator('[data-role="detail-body"]').wait_for(timeout=8000)
            tn = cn.inner_text()
            check('區經理：等 測試區經理 簽' in tn and '營運總監：目前沒有人，略過' in tn, '★剛送的單：區經理等人簽、營運總監略過：%s' % tn.replace('\n', ' / '))
            cn.locator('[data-act="approve"]').click()
            dlg(ad, '確定')
            ad.wait_for_selector('[data-role="apv-card"][data-id="%s"]' % new_id, state='detached', timeout=8000)
            check(calls(mock, 'apvDecide')[-1][1] == {'id': new_id, 'rev': 1, 'step': 0, 'decision': 'approve'}, '核准 payload 帶 rev＋step：%s' % calls(mock, 'apvDecide')[-1][1])
            f_new = [f for f in mock.apv_state['forms'] if f['id'] == new_id][0]
            check(f_new['status'] == 'handling', '營運總監沒人被略過，簽完進匯款清單（待承辦）')

            # 月底清單：展開明細
            m1 = ad.locator('[data-role="apv-monthly-card"][data-id="ADM-202611-DZY901"]')
            m1.locator('[data-mact="view"]').click()
            m1.locator('[data-role="monthly-detail-body"]').wait_for(timeout=8000)
            t1 = m1.inner_text()
            check('APV-261101-901' in t1 and '4,800' in t1 and '冷藏櫃修理' in t1 and '2026-11-01' in t1, '★清單明細：單號、日期、事由、金額')
            check('上個月底最後送出，改列本月' in t1 and '已不算數' not in t1 and '目前單據「已作廢」，不計入合計' in t1 and '退回後再送，之前列在 ADM-202610-DZY901' in t1, '★carry、作廢不計入、退回再送改列說明：%s' % t1.replace('\n', ' / '))
            check('合計 NT$ 9,100（清單產生時）；目前仍計入 NT$ 7,900' in t1, '★合計與目前仍計入的合計並列：%s' % re.findall(r'合計[^\n]*', t1))
            check('這筆需要：區經理、營運總監' in t1, '每筆需要的簽核人')
            geo1 = m1.evaluate("""(root) => Array.from(root.querySelectorAll('[data-role="monthly-item"]')).map((it) => { const h = it.querySelector('[data-role="monthly-item-head"]'); const d = h.children[0].children[0].getBoundingClientRect(); const a = h.querySelector('[data-role="monthly-item-amount"]').getBoundingClientRect(); return Math.abs(a.top - d.top) < 3; })""")
            check(len(geo1) == 4 and all(geo1), '1280 明細每一筆金額與日期同一行')
            m1.scroll_into_view_if_needed()
            shot(ad, 'monthly-detail-1280')
            no_code(ad, '月底清單明細')

            # 核准（兩關）
            m1.locator('[data-mact="approve"]').click()
            dlg(ad, '確定')
            ad.wait_for_function("() => { const e = document.querySelector('[data-role=\"apv-monthly-card\"][data-id=\"ADM-202611-DZY901\"]'); return !!e && e.innerText.indexOf('卡在：營運總監') !== -1; }", timeout=8000)
            d = calls(mock, 'apvAdvMonthlyDecide')[-1][1]
            check(d == {'id': 'ADM-202611-DZY901', 'rev': 1, 'step': 0, 'decision': 'approve'}, '★清單核准 payload（id／rev／step／decision）：%s' % d)
            ad.locator('[data-role="apv-monthly-card"][data-id="ADM-202611-DZY901"] [data-mact="approve"]').click()
            dlg(ad, '確定')
            ad.wait_for_selector('[data-role="apv-monthly-card"][data-id="ADM-202611-DZY901"]', state='detached', timeout=8000)
            check(mock.lists['ADM-202611-DZY901']['status'] == 'done', '兩關都核准 → 清單完成、離開待我簽')

            # 退回：必填原因
            m2 = ad.locator('[data-role="apv-monthly-card"][data-id="ADM-202610-DZY901"]')
            m2.locator('[data-mact="reject"]').click()
            dlg(ad, '退回')
            check(ad.locator('.toast-warn:has-text("請填寫原因")').count() >= 1 and len(calls(mock, 'apvAdvMonthlyDecide')) == 2, '★退回沒寫原因被擋、沒打後端（payload 數沒增加）')
            m2 = ad.locator('[data-role="apv-monthly-card"][data-id="ADM-202610-DZY901"]')
            m2.locator('[data-mact="reject"]').click()
            ad.fill('#apv-reason', '十月有一筆金額不對，請重新確認')
            dlg(ad, '退回')
            ad.wait_for_selector('[data-role="apv-monthly-card"][data-id="ADM-202610-DZY901"]', state='detached', timeout=8000)
            d = calls(mock, 'apvAdvMonthlyDecide')[-1][1]
            check(d['decision'] == 'reject' and d['note'] == '十月有一筆金額不對，請重新確認' and d['rev'] == 1 and d['step'] == 0, '★退回 payload 帶原因：%s' % d)
            shot(ad, 'sign-after-1280')

            # 核決權限
            goto_tab(ad, '核決權限')
            ad.wait_for_selector('[data-role="thr-adv"]')
            check(ad.locator('[data-role="adv-table"]').count() == 6, '★核決權限頁：六張級距表（唯讀）')
            check(ad.locator('[data-role="thr-row"]').count() == 4, '原本可編輯的級距表照舊（4 級）')
            tt = ad.inner_text('[data-role="view-content"]')
            check('已啟用' in tt and '只用在：單位請款' in tt, '★標明新規則已啟用、級距表只用在哪些單')
            check('指定：測試辰（DZY915）' in tt and '有 2 位：測試甲、測試乙' in tt and '查無這位同仁' in tt, '三位指定簽核人（含查無、兩位並列）')
            check(ad.locator('[data-role="adv-head"][data-ok="0"]').count() == 1, 'ok:false 的那位紅字')
            check('指定的簽核人查無此人' in tt and '任一位都可簽' in tt and '目前沒有人擔任' in tt, '★警示白話')
            ad.locator('[data-role="thr-adv"]').scroll_into_view_if_needed()
            shot(ad, 'thr-adv-1280')
            no_code(ad, '核決權限')
            ad.close()

            # ── ② 店長 375：被退回的清單補說明重新送簽 ─────────────
            ctx2, ld = new_page(browser, mock, 375, 800, ext)
            login(ld, base, 'lead')
            ld.wait_for_selector('[data-role="m-todo"]', timeout=10000)
            ld.wait_for_function("() => document.querySelector('[data-role=\"m-todo\"]').innerText.indexOf('月底代墊彙整') !== -1", timeout=10000)
            check('被退回 2 張' in ld.inner_text('[data-role="m-todo"]'), '★手機待處理：月底代墊彙整被退回 2 張：%s' % ld.inner_text('[data-role="m-todo"]').replace('\n', ' '))
            shot(ld, 'home-375')
            open_module(ld, 'approvals')
            ld.wait_for_selector('[data-role="view-nav"] .nav-item')
            ld.evaluate("location.hash = '#/approvals/mine'")
            ld.wait_for_selector('[data-role="apv-monthly-card"]', timeout=8000)
            check(ld.locator('[data-role="apv-monthly-card"]').count() == 3, '★我的單：月底代墊彙整清單 3 張')
            r9 = ld.locator('[data-role="apv-monthly-card"][data-id="ADM-202609-DZY901"]')
            check('有一筆重複，請先請人資作廢' in r9.inner_text() and r9.locator('[data-mact="resend"]').count() == 1, '★被退回的清單：看得到原因與「補說明重新送簽」')
            check(overflow(ld) <= 375, '我的單 375 沒有橫向捲軸：%d' % overflow(ld))
            r9.locator('[data-mact="view"]').click()
            r9.locator('[data-role="monthly-detail-body"]').wait_for(timeout=8000)
            check(overflow(ld) <= 375, '清單明細展開 375 沒有橫向捲軸：%d' % overflow(ld))
            t9 = r9.inner_text()
            check('已改列到 ADM-202610-DZY901' in t9 and '已重新送出' in t9 and '共 2 筆，合計 NT$ 5,400' in t9 and '另有 2 筆已改列或不算數' in t9, '★superseded：已改列到 <清單編號>／已重新送出，筆數、合計用後端的 count、total：%s' % t9.replace('\n', ' / '))
            check('區經理：已退回（測試區經理）' in t9 and '營運總監：尚未輪到' in t9 and '輪到時會略過' not in t9, '★被退回的清單：退回的那關寫「已退回（姓名）」、後面寫「尚未輪到」')
            check(r9.locator('[data-role="monthly-item"][data-state="superseded"] [data-role="monthly-item-amount"]').evaluate_all("els => els.every(e => getComputedStyle(e).textDecorationLine.indexOf('line-through') !== -1)"), '★superseded 的金額劃掉')
            geo = r9.evaluate("""(root) => Array.from(root.querySelectorAll('[data-role="monthly-item"]')).map((it) => { const h = it.querySelector('[data-role="monthly-item-head"]'); const d = h.children[0].children[0].getBoundingClientRect(); const a = h.querySelector('[data-role="monthly-item-amount"]').getBoundingClientRect(); const hr = h.getBoundingClientRect(); return { dTop: d.top, aTop: a.top, aRight: Math.round(a.right), hRight: Math.round(hr.right) }; })""")
            check(len(geo) == 4 and all(abs(g['aTop'] - g['dTop']) < 3 for g in geo) and len(set(g['aRight'] for g in geo)) == 1 and all(g['aRight'] <= g['hRight'] for g in geo), '★375 明細每一筆金額都跟日期同一行、靠右對齊（四筆排法一致）：%s' % geo)
            r9.scroll_into_view_if_needed()
            shot(ld, 'monthly-detail-375')
            no_code(ld, '我的單 375')
            r9.locator('[data-mact="resend"]').click()
            dlg(ld, '重新送簽')
            check(ld.locator('.toast-warn:has-text("請填寫原因")').count() >= 1 and len(calls(mock, 'apvAdvMonthlyResend')) == 0, '★重新送簽沒寫說明被擋、沒打後端')
            r9 = ld.locator('[data-role="apv-monthly-card"][data-id="ADM-202609-DZY901"]')
            r9.locator('[data-mact="resend"]').click()
            shot(ld, 'resend-dialog-375')
            ld.fill('#apv-reason', '已請人資作廢重複的那一筆')
            dlg(ld, '重新送簽')
            ld.wait_for_function("() => { const e = document.querySelector('[data-role=\"apv-monthly-card\"][data-id=\"ADM-202609-DZY901\"]'); return !!e && e.dataset.status === 'signing'; }", timeout=8000)
            d = calls(mock, 'apvAdvMonthlyResend')[-1][1]
            check(d == {'id': 'ADM-202609-DZY901', 'rev': 1, 'note': '已請人資作廢重複的那一筆'}, '★重新送簽 payload（id／rev／note）：%s' % d)
            check(mock.lists['ADM-202609-DZY901']['rev'] == 2 and mock.lists['ADM-202609-DZY901']['status'] == 'signing', '版次 +1、重新簽核')
            check(overflow(ld) <= 375, '重送後 375 沒有橫向捲軸：%d' % overflow(ld))
            ld.set_viewport_size({'width': 320, 'height': 700})
            ld.wait_for_timeout(300)
            check(overflow(ld) <= 320, '我的單 320 沒有橫向捲軸：%d' % overflow(ld))
            shot(ld, 'mine-320')
            ld.evaluate("location.hash = '#/approvals/submit'")
            ld.wait_for_selector('#f-amount')
            ld.fill('#f-amount', '4800')
            ld.wait_for_selector('[data-role="adv-route-hint"]', timeout=5000)
            check(overflow(ld) <= 320, '送單（有預告）320 沒有橫向捲軸：%d' % overflow(ld))
            shot(ld, 'submit-hint-320')
            ld.set_viewport_size({'width': 375, 'height': 800})
            ld.wait_for_timeout(300)
            check(overflow(ld) <= 375, '送單（有預告）375 沒有橫向捲軸：%d' % overflow(ld))
            shot(ld, 'submit-hint-375')
            ctx2.close()

            # ── ③ 管理者 375／320：待我簽、核決權限 ───────────────
            # 先補回兩張待簽清單（上面核准與退回用掉了）
            mock.lists['ADM-202611-DZY901'].update(status='signing', step=0)
            for s in mock.lists['ADM-202611-DZY901']['steps']:
                s['status'] = 'pending'
            ctx3, am = new_page(browser, mock, 375, 800, ext)
            login(am, base, 'admin')
            am.wait_for_selector('[data-role="m-todo"]', timeout=10000)
            am.click('[data-m-tab="todo"]')   # 首頁只放前幾件，完整的在「待處理」分頁
            am.wait_for_function("() => { const e = document.querySelector('[data-role=\"m-todo\"]'); return !!e && e.innerText.indexOf('月底代墊彙整') !== -1; }", timeout=10000)
            check('月底代墊彙整待我簽 2 張' in am.inner_text('[data-role="m-todo"]'), '★手機「待處理」（管理者）：月底代墊彙整待我簽 2 張')
            shot(am, 'home-admin-375')
            open_module(am, 'approvals')
            am.wait_for_selector('[data-role="view-nav"] .nav-item')
            am.evaluate("location.hash = '#/approvals/sign'")
            am.wait_for_selector('[data-role="apv-monthly-card"]', timeout=8000)
            check(overflow(am) <= 375, '待我簽（有月底清單）375 沒有橫向捲軸：%d' % overflow(am))
            shot(am, 'sign-375')
            c910 = am.locator('[data-role="apv-card"][data-id="APV-261214-910"]')
            c910.locator('[data-act="view"]').click()
            c910.locator('[data-role="detail-body"]').wait_for(timeout=8000)
            check(overflow(am) <= 375, '待我簽（展開每關）375 沒有橫向捲軸：%d' % overflow(am))
            c910.scroll_into_view_if_needed()
            shot(am, 'sign-steps-375')
            no_code(am, '待我簽 375')
            am.evaluate("location.hash = '#/approvals/thr'")
            am.wait_for_selector('[data-role="thr-adv"]', timeout=8000)
            check(overflow(am) <= 375, '核決權限 375 沒有橫向捲軸：%d' % overflow(am))
            am.locator('[data-role="adv-tables"]').scroll_into_view_if_needed()
            shot(am, 'thr-adv-375')
            am.set_viewport_size({'width': 320, 'height': 700})
            am.wait_for_timeout(300)
            check(overflow(am) <= 320, '核決權限 320 沒有橫向捲軸：%d' % overflow(am))
            am.evaluate("location.hash = '#/approvals/sign'")
            am.wait_for_selector('[data-role="apv-monthly-card"]', timeout=8000)
            am.wait_for_timeout(300)
            check(overflow(am) <= 320, '待我簽 320 沒有橫向捲軸：%d' % overflow(am))
            shot(am, 'sign-320')
            ctx3.close()

            # ── ④ 開關關：沒有入口、沒有預告，核決權限頁標明未啟用 ───────
            mock.adv_on = False
            for l in mock.lists.values():
                l['status'] = 'done'      # 沒有待辦、沒有被退回
            ctx4, off = new_page(browser, mock, 1280, 900, ext)
            login(off, base, 'lead')
            off.wait_for_selector('[data-role="module-card"][data-module="approvals"]', timeout=10000)
            off.click('[data-nav="approvals"]')
            off.wait_for_selector('[data-role="view-nav"] .nav-item')
            goto_tab(off, '我的單')
            off.wait_for_selector('[data-role="apv-card"]', timeout=8000)
            check(off.locator('[data-role="apv-monthly-card"]').count() == 3, '開關關但清單還在：照常看得到（已產生的照常可看）')
            for l in mock.lists.values():
                l['sender'] = {'emp': 'DZY999', 'name': '別人', 'unit_name': '別店'}   # 這位店長沒有任何清單
            goto_tab(off, '待我簽')
            goto_tab(off, '我的單')
            off.wait_for_selector('[data-role="apv-card"]', timeout=8000)
            check(off.locator('[data-role="apv-monthly-card"], [data-role="apv-monthly-empty"], [data-role="apv-monthly-head"]').count() == 0, '★開關關且沒有清單：我的單不顯示月底清單入口')
            goto_tab(off, '送單')
            off.wait_for_selector('[data-type="advance"]')
            off.click('[data-type="advance"]')
            off.fill('#f-amount', '4800')
            off.wait_for_timeout(900)
            check(off.locator('[data-role="adv-route-hint"]').count() == 0, '★開關關：送單不顯示預告')
            shot(off, 'submit-off-1280')
            no_code(off, '開關關的送單')
            ctx4.close()

            ctx5, adm = new_page(browser, mock, 1280, 900, ext)
            login(adm, base, 'admin')
            adm.wait_for_selector('[data-role="module-card"][data-module="approvals"]', timeout=10000)
            adm.click('[data-nav="approvals"]')
            adm.wait_for_selector('[data-role="view-nav"] .nav-item')
            goto_tab(adm, '核決權限')
            adm.wait_for_selector('[data-role="thr-adv"]', timeout=8000)
            tt = adm.inner_text('[data-role="view-content"]')
            check('未啟用' in tt and '還沒啟用' in tt and '個人代墊的新規則還沒啟用' in tt, '★開關關：核決權限頁標明「未啟用」、說明現在怎麼簽（管理者上線前核對用）')
            check(adm.locator('[data-role="adv-table"]').count() == 6, '開關關也看得到六張表')
            adm.locator('[data-role="thr-adv"]').scroll_into_view_if_needed()
            shot(adm, 'thr-adv-off-1280')
            no_code(adm, '開關關的核決權限')
            ctx5.close()

            # ── ⑥ 同一人同月兩張（調動）＋ 已作廢清單：375 ───────────────
            mock.adv_on = True
            A2 = ('adv_area', '區經理')
            two_steps = lambda: [step('adv_area', '區經理', 'pending', [P_AREA]), step('adv_ops', '營運總監', 'pending', [{'emp': 'DZY903', 'name': '測試營運總監'}])]
            mock.lists = {
                'ADM-202612-DZY901': mlist('ADM-202612-DZY901', '2026-12', 'signing', [item('APV-261205-911', '2026-12-05', '冷藏櫃修理', 4000, 'signing', [A2])], two_steps()),
                'ADM-202612-DZY901-2': mlist('ADM-202612-DZY901-2', '2026-12', 'signing', [item('APV-261221-912', '2026-12-21', '文具耗材', 1500, 'signing', [A2])], two_steps(), sender=SND_B),
                'ADM-202611-DZY901': mlist('ADM-202611-DZY901', '2026-11', 'voided', [
                    item('APV-261105-913', '2026-11-05', '補貨計程車', 1200, 'signing', [A2], valid=False, superseded=True, moved_to='ADM-202612-DZY901', now=None)],
                    two_steps(), step=None, count=0, total=0, total_valid=0),
            }
            ctx6, p6 = new_page(browser, mock, 375, 900, ext)
            login(p6, base, 'lead')
            p6.wait_for_selector('[data-role="module-card"][data-module="approvals"], [data-role="m-todo"]', timeout=10000)
            open_module(p6, 'approvals')
            p6.wait_for_selector('[data-role="view-nav"] .nav-item')
            p6.evaluate("location.hash = '#/approvals/mine'")
            p6.wait_for_selector('[data-role="apv-monthly-card"]', timeout=8000)
            titles = p6.locator('[data-role="monthly-title"]').all_inner_texts()
            check(len(titles) == 3 and titles[0] != titles[1] and '測試品牌甲' in ' '.join(titles) and '測試品牌乙' in ' '.join(titles) and all('測試光復店' in t for t in titles), '★標題帶品牌與單位，兩張同名單位靠品牌分得出來：%s' % titles)
            c1 = p6.locator('[data-role="apv-monthly-card"][data-id="ADM-202612-DZY901"]')
            c2 = p6.locator('[data-role="apv-monthly-card"][data-id="ADM-202612-DZY901-2"]')
            check('這個月換過單位，所以分成兩張' in c1.inner_text() and '這個月換過單位，所以分成兩張' in c2.inner_text(), '★同月兩張：各有一句白話說明')
            check('換過單位' not in p6.locator('[data-role="apv-monthly-card"][data-id="ADM-202611-DZY901"]').inner_text(), '只有一張的月份：沒有分兩張的說明')
            check(overflow(p6) <= 375, '兩張清單並列 375 沒有橫向捲軸：%d' % overflow(p6))
            p6.set_viewport_size({'width': 375, 'height': 1180})   # 兩張清單並列在同一張圖裡
            p6.wait_for_timeout(300)
            p6.locator('[data-role="apv-monthly-head"]').scroll_into_view_if_needed()
            shot(p6, 'monthly-pair-375')
            p6.set_viewport_size({'width': 375, 'height': 900})
            v = p6.locator('[data-role="apv-monthly-card"][data-id="ADM-202611-DZY901"]')
            vt = v.inner_text()
            check('已作廢' in vt and '不用再簽' in vt and v.locator('[data-mact="approve"], [data-mact="reject"], [data-mact="resend"]').count() == 0 and v.locator('[data-mact="view"]').count() == 1, '★voided 清單：已作廢、不用再簽，沒有核准／退回／重送鈕：%s' % vt.replace('\n', ' / '))
            v.locator('[data-mact="view"]').click()
            v.locator('[data-role="monthly-detail-body"]').wait_for(timeout=8000)
            check('已改列到 ADM-202612-DZY901' in v.inner_text() and '共 0 筆，合計 NT$ 0' in v.inner_text(), 'voided 明細：改列的那筆還看得到、共 0 筆')
            v.scroll_into_view_if_needed()
            shot(p6, 'monthly-voided-375')
            no_code(p6, '兩張清單／作廢清單')
            ctx6.close()

            check(ext == [], '沒有外網請求（只准 127.0.0.1）：%s' % ext)
            check(not mock.leaked, '沒有請求漏出 mock：%s' % mock.leaked)
            browser.close()
    finally:
        httpd.shutdown()
    finish()


if __name__ == '__main__':
    main()
