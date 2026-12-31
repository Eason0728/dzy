#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e：差旅餐費（type＝travel）前端（C 包；docs/approvals/travel-spec.md 第 8、9 節）。全部假名、全程 mock、零真實網路。

後端（apvTravelQuote／apvTravelCfgGet／apvTravelCfgSave）、mini 路由（apv-trips／apv-geo）都是這支測試裡的假回應，形狀照 spec 第 9 節。
假後端自己「算」一份金額只是為了讓畫面有東西顯示；被測的是前端：
  送單頁不自己算錢（金額只出現在假後端回應之後）、試算中／失敗的狀態、必要收據、地圖失敗改手填、查無出差單不能申請餐費（2026-12-16 起；舊單仍顯示標記）、開關關閉不出現、
  明細卡片算式、改完再送、差旅設定頁、390／320／1280 寬度。
截圖存 TRAVEL_SHOTS（預設 ~/加盟名單平台/_brain_out/travel-exp-1213/shots）。埠：預設隨機高埠（E2E_PORT 可指定）。
"""
import base64
import copy
import datetime
import hashlib
import io
import json
import os
import random
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import apv_mock
from common import MockBackend, check, finish, login, open_module, start_server
from apv_list_helpers import act, open_row, panel

from playwright.sync_api import sync_playwright

PORT = int(os.environ.get('E2E_PORT') or random.randint(41000, 49000))
SHOT_DIR = os.environ.get('TRAVEL_SHOTS') or os.path.expanduser('~/加盟名單平台/_brain_out/travel-exp-1213/shots')
TINY_JPEG = base64.b64decode(apv_mock.TINY_JPEG_B64)
_PHOTOS = {}


def photo(n):
    """第 n 張「不同的照片」（純色 16x16 JPEG，顏色不同＝內容不同；同一個 n＝同一張照片再上傳一次）"""
    if n not in _PHOTOS:
        from PIL import Image
        buf = io.BytesIO()
        Image.new('RGB', (16, 16), ((n * 53 + 20) % 256, (n * 97 + 60) % 256, (n * 29 + 100) % 256)).save(buf, 'JPEG', quality=90)
        _PHOTOS[n] = buf.getvalue()
    return _PHOTOS[n]

TODAY = datetime.date.today()
D1 = (TODAY - datetime.timedelta(days=3)).isoformat()   # 有已核准出差單的那天
D2 = (TODAY - datetime.timedelta(days=2)).isoformat()   # 查無出差單的那天
D3 = (TODAY - datetime.timedelta(days=4)).isoformat()   # 出差單時數資料有問題的那天（第 2 輪）
D4 = (TODAY - datetime.timedelta(days=5)).isoformat()   # 純餐費：一天已核准、非直營、剛好 6 小時，沒有交通停車（第 2 輪）
D5 = (TODAY - datetime.timedelta(days=6)).isoformat()   # 只有「審核中」的壞時數列（第 2 輪：不影響、不擋送）

STATIONS = [['1000', '臺北'], ['1210', '新竹'], ['3300', '臺中']]
FARE = {frozenset(['1210', '3300']): 278, frozenset(['1000', '1210']): 253, frozenset(['1000', '3300']): 500}
LANDMARKS = [{'id': 'LM1', 'name': '某廠商'}, {'id': 'LM2', 'name': '台北辦公室'}]
CFG = {'ver': 1, 'rate_c': 450, 'park_cap': 240, 'stay_cap': 1200, 'meal_amt': 100, 'meal_min_h': 6, 'deadline_days': 30,
       'nomeal_keys': ['光復', '總部'], 'fare_ver': 'TDX-2026-10-04',
       'landmarks': [{'id': 'LM1', 'name': '某廠商', 'lat': 24.8, 'lng': 120.97, 'on': True}, {'id': 'LM2', 'name': '台北辦公室', 'lat': 25.04, 'lng': 121.52, 'on': True}]}
MODE_STATION = ('hsr', 'tra', 'bus', 'taxi')


def shot(page, name):
    os.makedirs(SHOT_DIR, exist_ok=True)
    page.screenshot(path=os.path.join(SHOT_DIR, name + '.png'), full_page=True)


def shot_el(loc, name):
    """只截某個元素（整頁截圖會把固定的導覽列疊在中間）"""
    os.makedirs(SHOT_DIR, exist_ok=True)
    loc.screenshot(path=os.path.join(SHOT_DIR, name + '.png'))


class TravelMock(MockBackend):
    """在三支後端 mock 上加：差旅的 platform action、兩個 svc 路由（用 page.route 補，見 install_travel）"""

    def __init__(self, base_url):
        super().__init__(base_url)
        self.travel_on = False
        self.stay_on = False             # 住宿開關（APV_TRAVEL_STAY_ON）：關＝前端不畫「＋ 住宿」、假後端回 stay_off
        self.quote_fail = False          # 試算一律失敗（網路層：回 ok:false）
        self.refresh_once = False        # 下一次試算回 trip_refresh
        self.cfg = copy.deepcopy(CFG)
        self.cfg_log = []
        self.tcalls = []
        self.trip_calls = []
        self.geo_calls = []
        self.supersede = False           # 第 2 輪：手填公里的前提已失效（這段起訖後來查得到了）→ 假後端回 manual_not_allowed
        self.landmarks_visible = LANDMARKS   # 同仁版 apvTravelCfgGet 的 landmarks（只有啟用中的）；設 [] ＝沒有任何啟用地標
        self.geo_all_ok = False          # 第 2 輪：地圖不論起訖都查得到（模擬「之後同一起訖查成功」）
        self.trips = {D1: {'state': 'ok', 'rows': [{'place': '頭份尚順店', 'why': '新人訓練', 'hours': 8, 'start': '09:00', 'end': '17:00', 'status': 'approved', 'store': 'mztsc'}]},
                      D2: {'state': 'none', 'rows': []},
                      D3: {'state': 'ok', 'rows': [{'place': '頭份尚順店', 'why': '新人訓練', 'hours': -1, 'hours_raw_bad': True, 'start': '09:00', 'end': '17:00', 'status': 'approved', 'store': 'mztsc'}]},
                      D4: {'state': 'ok', 'rows': [{'place': '頭份尚順店', 'why': '新人訓練', 'hours': 6, 'start': '09:00', 'end': '15:00', 'status': 'approved', 'store': 'mztsc'}]},
                      D5: {'state': 'pending', 'rows': [{'place': '頭份尚順店', 'why': '新人訓練', 'hours': '?', 'hours_raw_bad': True, 'start': '09:00', 'end': '17:00', 'status': 'pending', 'store': 'mztsc'}]}}

    # ---- 差旅 platform action ----
    def apv_action(self, action, payload, token=''):
        who = (token or '').replace('e2e-token-', '')
        if action.startswith('apvTravel'):
            self.tcalls.append((action, copy.deepcopy(payload)))
        if action == 'apvTravelCfgGet':
            d = {'on': self.travel_on, 'stay_on': self.stay_on, 'cfg': self.cfg, 'landmarks': self.landmarks_visible, 'stations': STATIONS, 'fare_ver': CFG['fare_ver'], 'ver': self.cfg['ver']}
            if who == 'admin':
                d['log'] = self.cfg_log
            return {'ok': True, 'data': d}
        if action == 'apvRemitList':
            # 匯款清單：只列差旅單（住宿 e2e 用；形狀照後端 apvRemitRow_：travel 小計只有含住宿的單才有 stay）
            rows = []
            for f in (getattr(self, 'apv_state', None) or {'forms': []})['forms']:
                if f['type'] == 'travel' and f['status'] in ('handling', 'done'):
                    t = f['body']['totals']
                    rows.append({'id': f['id'], 'rev': f['rev'], 'type': 'travel', 'type_name': '差旅餐費', 'category': '差旅餐費', 'date': f['body']['date_from'], 'date_label': '出差日',
                                 'unit': 'mala-gf', 'unit_name': '測試光復店', 'payee': '測試店員甲（DZY901）', 'desc': f['body']['desc'], 'amount': f['amount'], 'self_pay': True,
                                 'state': 'pending', 'own': False, 'accountants': [{'emp': 'DZY909', 'name': '王會計'}], 'travel': {k: t[k] for k in ('drive', 'transit', 'park', 'meal', 'stay') if k in t}})
            return {'ok': True, 'data': {'rows': rows, 'summary': {'pending': len(rows), 'paid': 0}}}
        if action == 'apvTravelCfgSave':
            if who != 'admin':
                return {'ok': False, 'error': 'forbidden'}
            if payload.get('expected_ver') != self.cfg['ver']:
                return {'ok': False, 'error': 'conflict'}
            self.cfg = dict(payload['cfg'], ver=self.cfg['ver'] + 1, fare_ver=CFG['fare_ver'])
            self.cfg_log.insert(0, {'ver': self.cfg['ver'], 'at': apv_mock.NOW, 'by_name': '管理者', 'changes': ['每公里費率已改']})
            return {'ok': True, 'data': {'ver': self.cfg['ver']}}
        if action == 'apvTravelQuote':
            if self.quote_fail:
                return {'ok': False, 'error': 'busy'}
            if self.refresh_once:
                self.refresh_once = False
                return {'ok': False, 'error': 'trip_refresh'}
            return {'ok': True, 'data': self.quote(payload['body'], payload.get('id'))}
        if action == 'apvSubmit' and payload.get('type') == 'travel':
            if not hasattr(self, 'apv_state'):
                self.apv_state = apv_mock.new_state()
            self.apv_state['calls'].append((action, copy.deepcopy(payload), who))
            q = self.quote(payload['body'], None)
            if q['errors']:
                return {'ok': False, 'error': 'bad_request', 'data': {'message': q['errors'][0]['msg']}}
            st = self.apv_state
            st['seq'] += 1
            f = {'id': 'APV-261213-%03d' % st['seq'], 'type': 'travel', 'status': 'signing', 'rev': 1, 'step': 0, 'sender': apv_mock.SENDER,
                 'amount': q['amount'], 'body': q['calc'], 'files': [{'id': i, 'kind': 'receipt', 'bytes': 1} for i in payload.get('files', [])],
                 'route': q['route'], 'handler_dept': 'fin', 'created_at': apv_mock.NOW, 'updated_at': apv_mock.NOW, 'stuck': False}
            st['forms'].append(f)
            return {'ok': True, 'data': {'id': f['id'], 'status': 'signing', 'route': f['route']}}
        if action == 'apvResubmit' and hasattr(self, 'apv_state') and any(x['id'] == payload.get('id') and x['type'] == 'travel' for x in self.apv_state['forms']):
            q = self.quote(payload['body'], payload['id'])        # 先試算（跟上一版比要在覆蓋之前）
            res = super().apv_action(action, payload, token)
            if res.get('ok'):
                f = [x for x in self.apv_state['forms'] if x['id'] == payload['id']][0]
                f['body'], f['amount'] = q['calc'], q['amount']
            return res
        return super().apv_action(action, payload, token)

    # ---- 假後端試算（只為了讓畫面有東西；規則簡化自 spec 第 5、6 節）----
    def sha_of(self, fid):
        st = getattr(self, 'apv_state', None)
        f = st['files'].get(fid) if st else None
        return hashlib.sha256((f.get('b64') or '').encode()).hexdigest() if f else ''

    def quote(self, body, form_id=None):
        c = self.cfg
        # 第 2 輪 B1：收據照片以內容雜湊防重（單內 ＋ 本人其他有效差旅單；再送排除原單）
        used_sha = {}
        for x in (getattr(self, 'apv_state', None) or {'forms': []})['forms']:
            if x['type'] == 'travel' and x['status'] in ('signing', 'handling', 'done', 'exception') and x['id'] != form_id:
                for xi in (x.get('body') or {}).get('items', []):
                    if xi.get('file') and self.sha_of(xi['file']):
                        used_sha.setdefault(self.sha_of(xi['file']), x['id'])
        seen_sha = {}
        days = []
        d = datetime.date.fromisoformat(body['date_from'])
        end = datetime.date.fromisoformat(body['date_to'])
        while d <= end:
            days.append(d.isoformat())
            d += datetime.timedelta(days=1)
        errors, items, flags_by_day = [], [], {}
        stay_seen = {}
        dup_seen, warns = {}, []
        tot = {'drive': 0, 'transit': 0, 'park': 0, 'meal': 0}
        park_used = {}
        for i, it in enumerate(body['items']):
            o = dict(it)
            k = it['k']
            if k == 'drive':
                if it.get('geo_id'):
                    km10 = 1680 if it['geo_id'] == 'G1' else 100
                    src = 'landmark' if ('lm' in it['from'] or 'lm' in it['to']) else 'map'
                elif it.get('manual_km') and it.get('geo_fail_id'):
                    if self.supersede:
                        errors.append({'path': 'items.%d.geo_fail_id' % i, 'code': 'manual_not_allowed', 'msg': '這段起訖現在地圖查得到了，不能手填公里，請按「重新查」'})
                        items.append(o)
                        continue
                    km10 = int(round(it['manual_km'] * 10))
                    src = 'manual'
                else:
                    errors.append({'path': 'items[%d]' % i, 'code': 'need_geo', 'msg': '開車騎車要先查距離'})
                    items.append(o)
                    continue
                legs = 2 if it.get('round') else 1
                amt = (km10 * c['rate_c'] * legs + 500) // 1000
                fl = ['manual_km'] if src == 'manual' else (['map_landmark'] if src == 'landmark' else [])
                # 第 2 輪：同一天同一段路（起訖文字相同）第二筆起要備註（規則簡化自 spec 5.x；真正的方向／來回判斷在後端單元測試）
                dkey = (it['date'], json.dumps(it['from'], ensure_ascii=False), json.dumps(it['to'], ensure_ascii=False))
                if dkey in dup_seen:
                    if not str(it.get('note') or '').strip():
                        errors.append({'path': 'items.%d.note' % i, 'code': 'dup_need_note', 'msg': '同一天同一段路已經報過了（第 %d 筆），請在備註寫為什麼有第二趟' % (dup_seen[dkey] + 1)})
                        items.append(o)
                        continue
                    fl = fl + ['dup_item']
                    warns.append({'code': 'dup_item', 'date': it['date'], 'k': 'drive', 'item': i, 'same_item': dup_seen[dkey], 'other_form': '', 'note': it['note']})
                else:
                    dup_seen[dkey] = i
                o['calc'] = {'src': src, 'km10': km10, 'legs': legs, 'rate_c': c['rate_c'], 'amount': amt, 'from_label': (it['from'].get('text') or '某廠商'), 'to_label': (it['to'].get('text') or '某廠商'), 'flags': fl}
                tot['drive'] += amt
            elif k in ('transit', 'park') and it.get('file') and self.sha_of(it['file']) and (self.sha_of(it['file']) in seen_sha or self.sha_of(it['file']) in used_sha):
                sh = self.sha_of(it['file'])
                if sh in seen_sha:
                    errors.append({'path': 'items.%d.file' % i, 'code': 'file_dup', 'msg': '這張照片內容和第 %d 筆的收據相同，同一張照片不能用在兩筆明細' % (seen_sha[sh] + 1)})
                else:
                    errors.append({'path': 'items.%d.file' % i, 'code': 'file_dup', 'msg': '這張照片和你的另一張差旅單（%s）已經用過的收據相同，同一張照片不能重複報' % used_sha[sh]})
                items.append(o)
                continue
            elif k == 'transit':
                if it.get('file') and self.sha_of(it['file']):
                    seen_sha.setdefault(self.sha_of(it['file']), i)
                if not it.get('file'):
                    errors.append({'path': 'items[%d].file' % i, 'code': 'need_receipt', 'msg': '大眾運輸、計程車要附收據照片'})
                paid = it.get('paid') if isinstance(it.get('paid'), int) else 0
                cap = None
                src = 'none'
                fl = []
                if it['mode'] != 'metro':
                    cap = FARE.get(frozenset([it.get('st_from'), it.get('st_to')]))
                    src = 'tra' if cap else 'no_fare'
                    if not cap:
                        fl.append('no_fare')
                granted = min(paid, cap) if cap else paid
                if cap and paid > cap:
                    fl.append('cap_cut')
                o['calc'] = {'cap': cap, 'cap_src': src, 'granted': granted, 'flags': fl}
                tot['transit'] += granted
            elif k == 'park':
                if it.get('file') and self.sha_of(it['file']):
                    seen_sha.setdefault(self.sha_of(it['file']), i)
                if not it.get('file'):
                    errors.append({'path': 'items[%d].file' % i, 'code': 'need_receipt', 'msg': '停車要附收據照片'})
                paid = it.get('paid') if isinstance(it.get('paid'), int) else 0
                left = c['park_cap'] - park_used.get(it['date'], 0)
                granted = min(paid, max(left, 0))
                park_used[it['date']] = park_used.get(it['date'], 0) + granted
                o['calc'] = {'day_cap_left': left, 'granted': granted, 'flags': ['cap_cut'] if paid > granted else []}
                tot['park'] += granted
            elif k == 'stay':
                # 住宿（簡化自 ApprovalTravel.gs；真正的規則與邊界在 test/apv-travel-stay.test.mjs）：核給＝min(發票總金額, 晚數 × 每晚上限)
                n = it.get('nights')
                paid = it.get('paid')
                bad = False
                if not self.stay_on:
                    errors.append({'path': 'items.%d.k' % i, 'code': 'stay_off', 'msg': '住宿補助目前還沒開放送單'})
                    bad = True
                if not (isinstance(n, int) and 1 <= n <= 30):
                    errors.append({'path': 'items.%d.nights' % i, 'code': 'bad_nights', 'msg': '住宿晚數要 1–30 的整數'})
                    bad = True
                if not (isinstance(paid, int) and 1 <= paid <= 100000):
                    errors.append({'path': 'items.%d.paid' % i, 'code': 'bad_paid', 'msg': '發票總金額要 1–100000 的整數元'})
                    bad = True
                if not it.get('file'):
                    errors.append({'path': 'items.%d.file' % i, 'code': 'need_file', 'msg': '要附 1 張收據或票根照片'})
                    bad = True
                if not str(it.get('reason') or '').strip():
                    errors.append({'path': 'items.%d.reason' % i, 'code': 'stay_need_reason', 'msg': '請寫住宿原因，以及已向哪位主管提報（最多 100 字）'})
                    bad = True
                if not bad:
                    d0 = datetime.date.fromisoformat(it['date'])
                    leave = d0 + datetime.timedelta(days=n)
                    if leave.isoformat() > body['date_to']:
                        errors.append({'path': 'items.%d.nights' % i, 'code': 'stay_out', 'msg': '入住 %s 住 %d 晚，離開日 %s 超過出差迄日 %s（住宿要在迄日前離開；當天來回不能報住宿）' % (it['date'], n, leave.isoformat(), body['date_to'])})
                        bad = True
                    else:
                        nights = [(d0 + datetime.timedelta(days=x)).isoformat() for x in range(n)]
                        dups = [x for x in nights if x in stay_seen]
                        for x in (getattr(self, 'apv_state', None) or {'forms': []})['forms']:
                            if x['type'] == 'travel' and x['status'] in ('signing', 'handling', 'done', 'exception') and x['id'] != form_id:
                                for xi in (x.get('body') or {}).get('items', []):
                                    if xi.get('k') == 'stay':
                                        xd = datetime.date.fromisoformat(xi['date'])
                                        for y in range(int(xi['nights'])):
                                            dd = (xd + datetime.timedelta(days=y)).isoformat()
                                            if dd in nights and dd not in dups:
                                                dups.append(dd)
                        if dups:
                            errors.append({'path': 'items.%d.date' % i, 'code': 'stay_dup', 'msg': '同一晚不能重複報住宿：%s 這幾晚已經報過住宿' % '、'.join(sorted(dups))})
                            bad = True
                        for x in nights:
                            stay_seen.setdefault(x, i)
                if not bad:
                    cap = c.get('stay_cap', 1200)
                    granted = min(paid, n * cap)
                    o['calc'] = {'nights': n, 'cap_night': cap, 'cap_total': n * cap, 'granted': granted, 'flags': ['cap_cut'] if paid > n * cap else []}
                    tot['stay'] = tot.get('stay', 0) + granted
            elif k == 'meal_claim':
                o['calc'] = None      # 2026-12-16：後端不再接受（下面逐日判斷回 claim_no_trip）
            items.append(o)
        out_days = []
        for dt in days:
            t = self.trips.get(dt, {'state': 'none', 'rows': []})
            meal = {'amount': 0, 'basis': 'none', 'reason': '查無出差單', 'hours_counted': 0}
            if any(r.get('hours_raw_bad') and r.get('status') == 'approved' for r in t['rows']):   # 平台只對已核准的列判斷時數
                # 真實後端：mini 原樣傳來的壞時數 → trip_bad；平台存回的列不帶 hours_raw_bad
                errors.append({'path': 'days.' + dt, 'code': 'trip_bad', 'msg': dt + ' 的出差單時數格式不對，請聯絡管理者'})
                out_days.append({'date': dt, 'trip': None, 'meal': {'amount': 0, 'basis': 'none', 'reason': '出差單時數格式不對', 'hours_counted': None}})
                continue
            if t['state'] == 'ok':
                good = [r for r in t['rows'] if r.get('status') == 'approved' and not any(kw in r['place'] for kw in c['nomeal_keys'])]
                hrs = sum((r['hours'] or 0) for r in good)
                if hrs >= c['meal_min_h']:
                    meal = {'amount': c['meal_amt'], 'basis': 'trip', 'reason': '', 'hours_counted': hrs}
                else:
                    meal['reason'] = '未滿 %s 小時' % c['meal_min_h']
            if t['state'] != 'ok' and any(x['k'] == 'meal_claim' and x['date'] == dt for x in body['items']):
                errors.append({'path': 'items', 'code': 'claim_no_trip', 'msg': dt + ' 查無出差單，不能申請餐費；請先補出差單（LINE 申請），核准後再回來送單'})
            tot['meal'] += meal['amount']
            out_days.append({'date': dt, 'trip': {'state': t['state'], 'fetched_at': apv_mock.NOW, 'fresh_at': apv_mock.NOW, 'rows': t['rows']}, 'meal': meal})
        total = sum(tot.values())
        tot['total'] = total
        if not errors and not body['items'] and tot['meal'] < 1:
            errors.append({'path': 'items', 'code': 'no_items_no_meal', 'msg': '沒有交通或停車明細時，至少要有一天的餐費可以核給'})
        if not body.get('desc'):
            errors.append({'path': 'desc', 'code': 'need_desc', 'msg': '請填出差事由'})
        calc = {'v': 1, 'date_from': body['date_from'], 'date_to': body['date_to'], 'desc': body.get('desc', ''), 'cfg': {k: c[k] for k in ('ver', 'rate_c', 'park_cap', 'meal_amt', 'meal_min_h', 'deadline_days', 'nomeal_keys')} | {'fare_ver': c['fare_ver']} | ({'stay_cap': c.get('stay_cap', 1200)} if any(i.get('k') == 'stay' for i in body.get('items', [])) else {}),   # 後端：含住宿的單，快照帶 stay_cap
                'days': out_days, 'items': items, 'totals': tot, 'warns': warns}
        # 第 2 輪 #7：退回後再送，跟上一版比有哪幾類變了（簡化自 apvTravelResubmitChanges_）
        prev_form = [x for x in (getattr(self, 'apv_state', None) or {'forms': []})['forms'] if form_id and x['id'] == form_id]
        if prev_form and prev_form[0].get('body', {}).get('items') is not None:
            pb = prev_form[0]['body']
            sig = lambda b: {'date': sorted(i.get('date', '') for i in b['items']), 'paid': sorted(i['paid'] for i in b['items'] if i.get('k') in ('transit', 'park') and isinstance(i.get('paid'), int)),
                             'mode': sorted((i['k'] + ':' + i.get('mode', '')) if i.get('k') == 'transit' else i.get('k', '') for i in b['items'])}
            sp, sn = sig(pb), sig(calc)
            changed = []
            if (pb.get('date_from'), pb.get('date_to')) != (calc['date_from'], calc['date_to']):
                changed.append('range')
            if (pb.get('desc') or '').strip() != (calc['desc'] or '').strip():
                changed.append('desc')
            if len(pb['items']) != len(calc['items']):
                changed.append('count')
            changed += [kk for kk in ('date', 'mode', 'paid') if sp[kk] != sn[kk]]
            if changed:
                warns.append({'code': 'resubmit_changed', 'changed': changed})
        route = {'steps': [{'role': 'head', 'scope': 'unit', 'status': 'pending', 'candidates': [{'emp': 'DZY902', 'name': '測試店長'}]}], 'handler': 'fin'}
        return {'calc': calc, 'amount': total, 'errors': errors, 'route': route}

    # ---- 兩個 svc 路由 ----
    def svc_route(self, route):
        req = route.request
        body = json.loads(req.post_data or '{}')
        if req.url.endswith('apv-trips'):
            self.trip_calls.append(body)
            d = datetime.date.fromisoformat(body['from'])
            end = datetime.date.fromisoformat(body['to'])
            days = []
            while d <= end:
                t = self.trips.get(d.isoformat(), {'state': 'none', 'rows': []})
                days.append({'date': d.isoformat(), 'state': t['state'], 'rows': t['rows']})
                d += datetime.timedelta(days=1)
            resp = {'ok': True, 'data': {'days': days, 'fresh_at': apv_mock.NOW}}
        else:
            self.geo_calls.append(body)
            text = json.dumps(body.get('from'), ensure_ascii=False) + json.dumps(body.get('to'), ensure_ascii=False)
            if '找不到' in text and not self.geo_all_ok:
                resp = {'ok': True, 'data': {'geo_id': 'GF1', 'status': 'not_found', 'from_label': '', 'to_label': ''}}
            elif '不通' in text:
                resp = {'ok': True, 'data': {'geo_id': 'GF2', 'status': 'unavailable'}}
            else:
                resp = {'ok': True, 'data': {'geo_id': 'G1', 'status': 'ok', 'km10': 1680, 'from_label': '新竹縣竹北市總部', 'to_label': '某廠商（測試）'}}
        route.fulfill(status=200, headers={'Access-Control-Allow-Origin': '*'}, content_type='application/json', body=json.dumps(resp))

    def install_travel(self, page):
        self.install(page)
        # 後註冊的 route 優先：兩個差旅 svc 路由由這裡接，不走通用的 _route
        host = self.urls['platform'][:-len('/api')]
        for h in (host, host.replace(self.host_new, self.host_old)):
            page.route(h + '/svc/apv-trips*', self.svc_route)
            page.route(h + '/svc/apv-geo*', self.svc_route)


def calls(mock, action):
    return [c for c in mock.apv_state['calls'] if c[0] == action]


def tcalls(mock, action):
    return [c for c in mock.tcalls if c[0] == action]


def wait_quote(pg, timeout=8000):
    """等試算做完：合計不再顯示「試算中…」"""
    pg.wait_for_function("() => { const t = document.querySelector('[data-role=\"totals\"] [data-role=\"total\"]'); return !!t && !/試算中/.test(t.innerText); }", timeout=timeout)


def total_text(pg):
    return pg.inner_text('[data-role="totals"] [data-role="total"]').strip()


def overflow(pg):
    return pg.evaluate('document.documentElement.scrollWidth')


def open_submit(pg, base, mock, user='lead'):
    login(pg, base, user)
    pg.wait_for_selector('[data-role="m-todo"], [data-role="module-card"]', timeout=10000)
    open_module(pg, 'approvals')
    pg.wait_for_selector('[data-role="icon-tile"]' if pg.viewport_size['width'] <= 860 else '[data-role="view-nav"] .nav-item')   # 手機三項以上先出現圖示頁（2026-12-23）
    pg.evaluate("location.hash = '#/approvals/submit'")
    pg.wait_for_selector('[data-type="advance"]')


def place(it, which, text):
    """起訖填一個地址：有地標時是下拉，先選「其他地點」才出現文字框（2026-12-14）；沒有地標時直接是文字框"""
    sel = it.locator('select[data-f="%s_lm"]' % which)
    if sel.count():
        sel.select_option('__other')
    it.locator('[data-f="%s_text"]' % which).fill(text)


def item(pg, n):
    return pg.locator('[data-role="tv-item"]').nth(n)


def stale_upload(browser, base, mock):
    """上傳請求先扣住（模擬很慢的上傳），改完欄位才放行；比對畫面張數與送出／試算 payload 的 file"""

    def start(tmode, n):
        c = browser.new_context(viewport={'width': 390, 'height': 900})
        pg = c.new_page()
        mock.install_travel(pg)
        held = []
        pg.route('**/svc/apv-file-put*', lambda r: held.append(r))   # 後註冊的優先；放行時交回原本的假後端
        open_submit(pg, base, mock)
        pg.wait_for_selector('[data-type="travel"]')
        pg.click('[data-type="travel"]')
        pg.wait_for_selector('[data-role="tv"]')
        pg.fill('#tv-from', D1)
        pg.fill('#tv-to', D1)
        pg.dispatch_event('#tv-from', 'change')
        pg.dispatch_event('#tv-to', 'change')
        pg.wait_for_selector('[data-role="tv-day"]')
        pg.click('[data-act="add-transit"]')
        it = item(pg, 0)
        if tmode == 'drive':
            place(it, 'from', '總部')
            place(it, 'to', '某廠商')
            it.locator('[data-act="geo"]').click()
            it.locator('[data-role="geo-state"]:has-text("地圖找到")').wait_for(timeout=8000)
        else:
            it.locator('[data-f="tmode"]').select_option(tmode)
        wait_quote(pg)
        it.locator('[data-role="photo-file"]').set_input_files({'name': 'u.jpg', 'mimeType': 'image/jpeg', 'buffer': photo(n)})
        for _ in range(100):
            if held:
                break
            pg.wait_for_timeout(50)
        check(len(held) == 1, '上傳請求已扣住（模擬上傳中）：%d' % len(held))
        return c, pg, it, held

    def release(pg, held):
        for r in held:
            r.fallback()
        held.clear()
        pg.wait_for_timeout(1500)   # 上傳回來＋0.5 秒防抖的重新試算
        wait_quote(pg)

    def shown(it):
        return it.locator('[data-role="photo-picker"] img').count()

    def send(pg):
        pg.click('[data-act="send"]')
        pg.wait_for_selector('.dialog-actions')
        pg.locator('.dialog-actions .btn', has_text='確定送出').click()
        pg.wait_for_selector('[data-role="apv-card"]', timeout=8000)
        return calls(mock, 'apvSubmit')[-1][1]

    # A 開車→台鐵→開車
    c, pg, it, held = start('drive', 51)
    it.locator('[data-f="tmode"]').select_option('tra')
    it.locator('[data-f="tmode"]').select_option('drive')
    place(it, 'from', '總部')
    place(it, 'to', '某廠商')
    it.locator('[data-act="geo"]').click()
    it.locator('[data-role="geo-state"]:has-text("地圖找到")').wait_for(timeout=8000)
    wait_quote(pg)
    check(pg.locator('[data-role="send-btn"]').is_enabled(), 'A 舊欄位的上傳還沒回來：不卡送出')
    release(pg, held)
    n = shown(it)
    s = send(pg)
    check(n == 0 and s['files'] == [] and not s['body']['items'][0].get('file'), '★A 開車→台鐵→開車：畫面 %d 張、payload files=%s' % (n, s['files']))
    c.close()

    # B 高鐵→開車→高鐵（大眾運輸沒照片不能送：看送單用的同一份 body＝試算 payload）
    c, pg, it, held = start('hsr', 52)
    it.locator('[data-f="tmode"]').select_option('drive')
    it.locator('[data-f="tmode"]').select_option('hsr')
    release(pg, held)
    it.locator('[data-f="paid"]').fill('100')
    wait_quote(pg)
    n = shown(it)
    f = tcalls(mock, 'apvTravelQuote')[-1][1]['body']['items'][0].get('file')
    check(n == 0 and not f and pg.locator('[data-role="send-btn"]').is_disabled(), '★B 高鐵→開車→高鐵：畫面 %d 張、payload file=%s、沒附照片不能送' % (n, f))
    c.close()

    # C 上傳中改起訖日期
    c, pg, it, held = start('drive', 53)
    pg.fill('#tv-to', D2)
    pg.dispatch_event('#tv-to', 'change')
    pg.wait_for_function("() => document.querySelectorAll('[data-role=\"tv-day\"]').length === 2")
    wait_quote(pg)
    it = item(pg, 0)
    check(pg.locator('[data-role="send-btn"]').is_disabled() and '照片還在上傳' in pg.inner_text('[data-role="send-problems"]'), '★C 上傳中改起訖日期：仍擋送出（照片還在上傳）')
    release(pg, held)
    n = shown(it)
    s = send(pg)
    check(n == 1 and len(s['files']) == 1 and s['body']['items'][0].get('file') == s['files'][0], '★C 上傳中改起訖日期：畫面 %d 張、payload files=%s' % (n, s['files']))
    c.close()


def main():
    httpd, base = start_server(PORT)
    mock = TravelMock(base)
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()

            # ── ① 開關關閉：送單頁沒有差旅餐費；既有種類照舊 ──────────
            c0 = browser.new_context(viewport={'width': 390, 'height': 900})
            pg0 = c0.new_page()
            mock.install_travel(pg0)
            open_submit(pg0, base, mock)
            pg0.wait_for_timeout(800)
            tabs = [t.strip() for t in pg0.locator('[data-role="type-tabs"] [data-type]').all_inner_texts()]
            check(tabs == ['個人代墊', '單位請款', '人事異動'], '★開關關閉：送單頁沒有「差旅餐費」，既有三種照舊：%s' % tabs)
            check(len(tcalls(mock, 'apvTravelCfgGet')) >= 1, '送單頁有問後端開關（apvTravelCfgGet）')
            pg0.click('[data-type="personnel"]')
            pg0.click('[data-type="advance"]')
            check(pg0.locator('#f-amount').count() == 1 and pg0.locator('[data-role="tv"]').count() == 0, '個人代墊表單照舊（金額欄還在、沒有差旅畫面）')
            c0.close()

            # ── ② 開關開啟：390 手機寬 ─────────────────────────────
            mock.travel_on = True
            ctx = browser.new_context(viewport={'width': 390, 'height': 900})
            pg = ctx.new_page()
            mock.install_travel(pg)
            open_submit(pg, base, mock)
            pg.wait_for_selector('[data-type="travel"]', timeout=8000)
            tabs = [t.strip() for t in pg.locator('[data-role="type-tabs"] [data-type]').all_inner_texts()]
            check(tabs == ['個人代墊', '單位請款', '差旅餐費', '人事異動'], '★開關開啟：送單頁出現「差旅餐費」：%s' % tabs)
            pg.click('[data-type="travel"]')
            pg.wait_for_selector('[data-role="tv"]')
            check(pg.locator('[data-role="send-btn"]').is_disabled(), '★一開始（沒填）送出鍵不能按')
            # 日期：起訖
            pg.fill('#tv-from', D1)
            pg.fill('#tv-to', D2)
            pg.dispatch_event('#tv-from', 'change')
            pg.dispatch_event('#tv-to', 'change')
            pg.wait_for_selector('[data-role="tv-day"][data-date="%s"]' % D1)
            pg.wait_for_function("() => document.querySelectorAll('[data-role=\"tv-day\"]').length === 2")
            wait_quote(pg)
            day1 = pg.locator('[data-role="tv-day"][data-date="%s"]' % D1).inner_text()
            day2 = pg.locator('[data-role="tv-day"][data-date="%s"]' % D2).inner_text()
            check('已帶入出差單' in day1 and '頭份尚順店' in day1 and '新人訓練' in day1 and '8 小時' in day1, '★第一天：已帶入出差單（地點、事由、時數）：%s' % day1.replace('\n', ' '))
            check('查無出差單，不能申請餐費；請先補出差單（LINE 申請），核准後再回來送單' in day2 and pg.locator('input[id^="tv-claim-"], [data-f="claim"]').count() == 0, '★第二天：查無出差單＋白話一句「不能申請餐費」，整頁沒有「申請這天的餐費」勾選框；有出差單的那天也沒有')
            check('申請這天的餐費' not in pg.inner_text('[data-role="tv"]') and '可勾選申請' not in pg.inner_text('[data-role="tv"]'), '畫面上沒有「申請這天的餐費」字樣')
            check(pg.locator('[data-role="tv-day"][data-date="%s"] [data-f="date"], [data-act="add-park"]' % D2).count() >= 1, '同一天仍可新增交通、停車明細（按鈕還在）')
            check('餐費補助' in day1 and '出差地點不是直營門市、當天出差滿 6 小時，系統自動加' in day1 and '100' in day1, '第一天餐費 100：原因一句話（後端回的值）')
            check(pg.input_value('#tv-desc') == '新人訓練', '事由預設帶第一張出差單的事由')
            check(total_text(pg) == '100 元', '只有餐費時合計是後端回的 100 元：%s' % total_text(pg))
            check(pg.locator('[data-role="trip-fresh"], [data-role="fresh"]').count() == 1, '最下面有「出差單資料更新於 HH:MM」')
            check(len(mock.trip_calls) >= 1 and set(mock.trip_calls[-1].keys()) == {'token', 'from', 'to'}, '改日期會打 apv-trips（只帶 token、from、to）：%s' % mock.trip_calls[-1:])
            # 開車
            pg.click('[data-act="add-transit"]')
            it0 = item(pg, 0)
            it0.locator('[data-f="date"]').select_option(D1)
            place(it0, 'from', '總部')
            place(it0, 'to', '某廠商')
            check(it0.locator('[data-act="geo"]').is_enabled(), '起訖填好後「查距離」可按')
            check('請按「查距離」' in it0.inner_text() or '請按「查距離」' in pg.inner_text('[data-role="send-problems"]'), '★地圖還沒查：提示請按「查距離」')
            check(pg.locator('[data-role="send-btn"]').is_disabled(), '地圖沒查：送出鍵不能按')
            it0.locator('[data-act="geo"]').click()
            it0.locator('[data-role="geo-state"]:has-text("地圖找到")').wait_for(timeout=8000)
            wait_quote(pg)
            check('168.0 公里' in it0.locator('[data-role="geo"]').inner_text(), '★地圖找到：顯示地址解析結果與 168.0 公里')
            calc0 = it0.locator('[data-role="calc-line"]').inner_text()
            check('地圖查得 168.0 公里 × 2 × 每公里 4.5 元＝1,512' in calc0 and '系統算，不能改' in calc0, '★開車算式：地圖查得 168.0 公里 × 2 × 每公里 4.5 元＝1,512（系統算，不能改）：%s' % calc0.replace('\n', ' '))
            check(it0.locator('input[data-f="amount"], [data-f="granted"], [data-f="km"]').count() == 0, '★同仁沒有任何可改金額／公里的欄位（地圖查得的情況）')
            check(total_text(pg) == '1,612 元', '合計 1,612＝1,512＋餐費 100（後端回的）：%s' % total_text(pg))
            check(geo_ok(mock), '查距離只送起訖文字（apv-geo 請求只有 token、from、to）：%s' % mock.geo_calls[-1:])
            # 停車：沒附收據不能送
            pg.click('[data-act="add-park"]')
            it1 = item(pg, 1)
            it1.locator('[data-f="date"]').select_option(D1)
            it1.locator('[data-f="paid"]').fill('300')
            wait_quote(pg)
            check(pg.locator('[data-role="send-btn"]').is_disabled() and '停車一定要附收據' in pg.inner_text('[data-role="send-problems"]'), '★停車沒附收據：送出鍵不能按、錯誤就近顯示')
            check('收據' in it1.locator('[data-role="item-problems"]').inner_text(), '錯誤就在那一筆下面（紅字）')
            it1.locator('[data-role="photo-file"]').set_input_files({'name': 'r.jpg', 'mimeType': 'image/jpeg', 'buffer': photo(1)})
            it1.locator('[data-role="photo-picker"] img').wait_for(timeout=8000)
            wait_quote(pg)
            calc1 = it1.locator('[data-role="calc-line"]').inner_text()
            check('實付 300，上限 240，核給 240' in calc1 and '超過上限只給上限' in calc1, '★停車算式：實付 300，上限 240，核給 240＋黃色標記：%s' % calc1.replace('\n', ' '))
            check(total_text(pg) == '1,852 元', '★合計 1,852（1,512＋240＋100，跟確認頁示意一致，數字是後端回的）：%s' % total_text(pg))
            check(pg.locator('[data-role="send-btn"]').is_enabled() and pg.locator('[data-role="route"] li').count() >= 1, '條件齊了：送出鍵可按；顯示簽核路線（後端回的）')
            shot(pg, 'submit-390-full')
            check(overflow(pg) <= 390, '★手機 390 寬沒有橫向捲動：%d' % overflow(pg))

            # 試算中：輸入後立刻只看到「試算中…」、不顯示舊數字
            it1.locator('[data-f="paid"]').fill('100')
            check(total_text(pg) == '試算中…' and pg.locator('[data-role="send-btn"]').is_disabled(), '★改了輸入：合計變「試算中…」（不留舊數字）、送出鍵暫停')
            wait_quote(pg)
            check(total_text(pg) == '1,712 元', '改實付 100 → 停車核給 100，合計 1,712：%s' % total_text(pg))
            it1.locator('[data-f="paid"]').fill('300')
            wait_quote(pg)

            # 試算失敗
            mock.quote_fail = True
            it1.locator('[data-f="note"]').fill('地下停車場')
            pg.wait_for_selector('[data-role="quote-error"]', timeout=8000)
            check(pg.locator('[data-role="send-btn"]').is_disabled() and total_text(pg) == '—', '★試算失敗：明確顯示失敗原因、合計不顯示數字、送出鍵不能按：%s' % pg.inner_text('[data-role="quote-error"]'))
            shot(pg, 'submit-390-quote-error')
            mock.quote_fail = False
            pg.click('[data-act="retry-quote"]')
            wait_quote(pg)
            check(total_text(pg) == '1,852 元' and pg.locator('[data-role="send-btn"]').is_enabled(), '重新試算後恢復')

            # 地圖失敗 → 選地標／手填公里
            pg.click('[data-act="add-transit"]')
            it2 = item(pg, 2)
            it2.locator('[data-f="date"]').select_option(D2)
            place(it2, 'from', '找不到的地方')
            place(it2, 'to', '某廠商')
            it2.locator('[data-act="geo"]').click()
            it2.locator('[data-role="geo-state"]:has-text("地圖找不到")').wait_for(timeout=8000)
            check('縣市＋鄉鎮市區＋路名＋門牌號' in it2.locator('[data-role="geo-state"]').inner_text() and '地點完整正式名稱' in it2.locator('[data-role="geo-state"]').inner_text() and '單程' in it2.locator('[data-role="geo"]').inner_text() and '自動乘 2' in it2.locator('[data-role="geo"]').inner_text(), '★地圖找不到：訊息寫明完整地址格式與地點正式名稱，手填公里旁註明單程、來回自動乘 2')
            check('改選地標，或手填公里數' in it2.inner_text() or '可改選地標，或手填公里數' in it2.inner_text(), '★地圖查不到：紅字說明可改選地標或手填公里（簽核人會看到標記）')
            check(it2.locator('[data-f="manual"]').count() == 1 and it2.locator('[data-f="to_lm"]').count() == 1, '出現「手填公里」欄位與「選地標」')
            wait_quote(pg)
            check(pg.locator('[data-role="send-btn"]').is_disabled(), '地圖失敗又沒手填：送出鍵不能按（不會靜默當 0）')
            it2.locator('[data-f="manual"]').fill('30')
            wait_quote(pg)
            calc2 = it2.locator('[data-role="calc-line"]').inner_text()
            check('手填 30.0 公里' in calc2 and '手填公里' in calc2, '★手填公里：算式與黃色「手填公里」標記：%s' % calc2.replace('\n', ' '))
            body = tcalls(mock, 'apvTravelQuote')[-1][1]['body']
            drv = [i for i in body['items'] if i['k'] == 'drive' and 'manual_km' in i][0]
            check(drv['manual_km'] == 30 and drv['geo_fail_id'] == 'GF1' and 'geo_id' not in drv, '手填的明細帶 manual_km＋失敗紀錄號 geo_fail_id（不帶 geo_id）：%s' % drv)
            shot(pg, 'submit-390-geo-fail')
            # 改選地標重查
            it2.locator('[data-f="from_lm"]').select_option('LM2')
            it2.locator('[data-act="geo"]').click()
            it2.locator('[data-role="geo-state"]:has-text("地圖找到")').wait_for(timeout=8000)
            check(it2.locator('[data-f="manual"]').count() == 0 and mock.geo_calls[-1]['from'] == {'lm': 'LM2'}, '★改選地標後重查：送的是 {lm}、成功後手填欄位消失')
            wait_quote(pg)
            check('用地標' in it2.locator('[data-role="calc-line"]').inner_text(), '用地標：灰色說明標記')
            # 刪掉這一筆
            it2.locator('[data-act="del"]').click()
            wait_quote(pg)
            check(pg.locator('[data-role="tv-item"]').count() == 2 and total_text(pg) == '1,852 元', '刪除一筆後回到 1,852')
            # 台鐵：選站
            pg.click('[data-act="add-transit"]')
            it3 = item(pg, 2)
            it3.locator('[data-f="date"]').select_option(D2)
            it3.locator('[data-f="tmode"]').select_option('tra')
            it3.locator('[data-f="st_from_text"]').fill('新竹')
            it3.locator('[data-f="st_to_text"]').fill('台中')
            it3.locator('[data-f="paid"]').fill('300')
            it3.locator('[data-role="photo-file"]').set_input_files({'name': 't.jpg', 'mimeType': 'image/jpeg', 'buffer': photo(2)})
            it3.locator('[data-role="photo-picker"] img').wait_for(timeout=8000)
            wait_quote(pg)
            calc3 = it3.locator('[data-role="calc-line"]').inner_text()
            check('實付 300，自強號上限 278，核給 278' in calc3, '★台鐵新竹→臺中：實付 300，自強號上限 278，核給 278：%s' % calc3.replace('\n', ' '))
            check(body_has(mock, lambda b: any(i['k'] == 'transit' and i['st_from'] == '1210' and i['st_to'] == '3300' and i['file'] for i in b['items'])), '站名換成站代碼 1210／3300 送給後端（台／臺通用）')
            # 捷運公車：不選站
            it3.locator('[data-f="tmode"]').select_option('metro')
            check(item(pg, 2).locator('[data-f="st_from_text"]').count() == 0, '捷運公車沒有起迄站欄位')
            it3 = item(pg, 2)
            it3.locator('[data-f="paid"]').fill('45')
            it3.locator('[data-act="del"]').click()
            wait_quote(pg)
            # 查無出差單那天：沒有申請餐費可勾，餐費補助 0（後端說了算）
            check(pg.locator('[data-role="tv-day"][data-date="%s"] input[type="checkbox"]' % D2).count() == 0, '★查無出差單那天沒有任何勾選框')
            check(total_text(pg) == '1,852 元', '★合計 1,852（沒有申請餐費那 100）：%s' % total_text(pg))
            # trip_refresh：後端說出差單快照太舊 → 前端自動重打 apv-trips 再試
            n_trips = len(mock.trip_calls)
            mock.refresh_once = True
            it0.locator('[data-f="round"][value="0"]').check()
            wait_quote(pg)
            check(len(mock.trip_calls) == n_trips + 1 and total_text(pg).endswith('元') and not pg.locator('[data-role="quote-error"]').count(), '★後端回 trip_refresh：前端自動重新帶入出差單再試一次（apv-trips +1），最後成功')
            it0.locator('[data-f="round"][value="1"]').check()
            wait_quote(pg)
            # 送出
            check(pg.locator('[data-role="send-btn"]').is_enabled() and total_text(pg) == '1,852 元', '送出前：合計 1,852')
            shot(pg, 'submit-390-ready')
            check(pg.evaluate("() => { const b = document.querySelector('[data-role=\"send-btn\"]'); return !b.disabled; }"), '截圖之後送出鍵仍是可按（截圖時淡色是整頁截圖的假象或樣式）')
            pg.click('[data-act="send"]')
            pg.wait_for_selector('.dialog-actions')
            dtext = pg.inner_text('.dialog')
            check('1,852' in dtext and '差旅餐費' in dtext, '確認視窗：合計與種類（金額是後端的）：%s' % dtext.replace('\n', ' '))
            pg.locator('.dialog-actions .btn', has_text='確定送出').click()
            pg.wait_for_selector('[data-role="apv-card"]', timeout=8000)
            sub = calls(mock, 'apvSubmit')[-1][1]
            b = sub['body']
            check(sub['type'] == 'travel' and sub['client_id'] and len(sub['files']) == 1, '★apvSubmit：type=travel、files＝需要收據的筆數（只剩停車 1 張）：%s' % json.dumps({k: sub[k] for k in ('type', 'files')}))
            txt = json.dumps(b, ensure_ascii=False)
            check(not re.search(r'amount|km10|granted|cap|total|rate|calc', txt), '★送出的 body 沒有任何前端算的金額／公里／上限／合計：%s' % txt)
            check(b['date_from'] == D1 and b['date_to'] == D2 and b['desc'] == '新人訓練' and [i['k'] for i in b['items']] == ['drive', 'park'], 'body 形狀照契約：日期、事由、明細（不再有申請餐費 meal_claim）：%s' % [i['k'] for i in b['items']])
            ls = pg.evaluate("Object.keys(localStorage).filter(k => k.indexOf('apv_draft_travel') !== -1)")
            check(ls == [], '送成功後草稿清掉：%s' % ls)

            # ── ③ 我的單：卡片與明細 ──────────────────────────────
            # 舊單（2026-12-16 之前送出、帶「同仁申請餐費」）：直接改假後端存的那張單成舊形狀，驗簽核／我的單頁仍照舊顯示標記、金額
            lf = [x for x in mock.apv_state['forms'] if x['type'] == 'travel'][0]
            lb = lf['body']
            lb['items'].append({'k': 'meal_claim', 'date': D2, 'calc': {'amount': 100, 'flags': ['no_trip_claim']}})
            for dd in lb['days']:
                if dd['date'] == D2:
                    dd['meal'] = {'amount': 100, 'basis': 'claim', 'reason': '查無出差單，同仁申請', 'hours_counted': None}
            lb['totals']['meal'] += 100
            lb['totals']['total'] += 100
            lf['amount'] += 100
            pg.evaluate("location.hash = '#/approvals/sign'")
            pg.evaluate("location.hash = '#/approvals/mine'")
            pg.wait_for_selector('[data-role="apv-card"]')
            tid = [f['id'] for f in mock.apv_state['forms'] if f['type'] == 'travel'][0]
            card = pg.locator('[data-role="apv-card"][data-id="%s"]' % tid)
            check('差旅餐費' in card.inner_text() and '1,952' in card.inner_text(), '我的單：列上顯示種類與合計')
            pn = open_row(pg, tid)   # 點一列開面板（手機＝整頁明細）；差旅明細在裡面
            pn.locator('[data-role="travel-body"]').wait_for(timeout=8000)
            det = pn.inner_text()
            check('地圖查得 168.0 公里 × 2 × 每公里 4.5 元＝1,512' in det and '實付 300，上限 240，核給 240' in det, '★明細逐筆列算式（開車、停車）')
            check('有 2 項要注意' in det and '超過上限只給上限' in det and '查無出差單（同仁申請餐費）' in det, '★明細最上方黃色「有 N 項要注意」＋旗標中文：%s' % det[:120].replace('\n', ' '))
            check('出差地點不是直營門市' in det and '查無出差單' in det and '本單費率：每公里 4.5 元、停車每日 240、餐費 100、滿 6 小時；票價表 TDX-2026-10-04' in det, '逐天餐費原因、費率快照一行')
            check('合計' in det and '1,952' in det and '開車騎車' in det and '大眾運輸' in det, '四類小計與合計')
            shot(pg, 'mine-390-detail')
            check(overflow(pg) <= 390, '我的單明細 390 寬沒有橫向捲動：%d' % overflow(pg))

            # ── ④ 退回後改完再送 ──────────────────────────────────
            f = [x for x in mock.apv_state['forms'] if x['id'] == tid][0]
            f['status'], f['step'] = 'rejected', None
            pg.evaluate("location.hash = '#/approvals/sign'")
            pg.evaluate("location.hash = '#/approvals/mine'")
            pg.wait_for_selector('[data-role="apv-card"][data-id="%s"][data-status="rejected"]' % tid)
            act(pg, tid, 'resubmit')
            pg.wait_for_selector('[data-role="tv"]', timeout=8000)
            wait_quote(pg)
            check(len(pg.locator('[data-role="tv-item"]').all()) == 2 and pg.input_value('#tv-from') == D1, '★改完再送：帶入原本的明細與日期')
            check(pg.locator('input[id^="tv-claim-"]').count() == 0 and '餐費不能再自己申請' in pg.inner_text('[data-role="claims-dropped"]') and D2 in pg.inner_text('[data-role="claims-dropped"]'), '★舊單（帶申請餐費）改完再送：不帶勾選、畫面提醒「餐費不能再自己申請」')
            check(len(tcalls(mock, 'apvTravelQuote')[-1][1]['body']['items']) == 2 and not any(i['k'] == 'meal_claim' for i in tcalls(mock, 'apvTravelQuote')[-1][1]['body']['items']), '★再送試算的 body 沒有 meal_claim')
            check(tcalls(mock, 'apvTravelQuote')[-1][1].get('id') == tid, '再送試算帶原單號 id（後端用原單日期算期限）')
            check(pg.locator('[data-type]').count() == 0, '改完再送：沒有種類分頁（鎖定同一種）')
            it0 = item(pg, 0)
            check('168.0 公里' in it0.locator('[data-role="geo"]').inner_text(), '舊的地圖查詢結果（geo_id）帶回，不用重查')
            check(pg.locator('[data-role="send-btn"]').is_enabled(), '改完再送：條件齊全可再送出')
            pg.fill('#tv-desc', '新人訓練（補充）')
            wait_quote(pg)
            pg.click('[data-act="send"]')
            pg.wait_for_selector('.dialog-actions')
            pg.locator('.dialog-actions .btn', has_text='確定送出').click()
            pg.wait_for_selector('[data-role="apv-card"]', timeout=8000)
            rs = calls(mock, 'apvResubmit')
            check(len(rs) == 1 and rs[-1][1]['id'] == tid and rs[-1][1]['body']['desc'] == '新人訓練（補充）' and len(rs[-1][1]['files']) == 1, '★apvResubmit 帶 id／rev／body／files：%s' % {k: v for k, v in rs[-1][1].items() if k != 'body'})
            ctx.close()

            # ── ⑤ 桌機 1280 ＋ 320 ────────────────────────────────
            c3 = browser.new_context(viewport={'width': 1280, 'height': 900})
            pd = c3.new_page()
            mock.install_travel(pd)
            open_submit(pd, base, mock)
            pd.wait_for_selector('[data-type="travel"]')
            pd.click('[data-type="travel"]')
            pd.wait_for_selector('[data-role="tv"]')
            pd.fill('#tv-from', D1)
            pd.dispatch_event('#tv-from', 'change')
            pd.wait_for_selector('[data-role="tv-day"]')
            pd.click('[data-act="add-transit"]')
            i0 = item(pd, 0)
            i0.locator('[data-f="date"]').select_option(D1)
            place(i0, 'from', '總部')
            place(i0, 'to', '某廠商')
            i0.locator('[data-act="geo"]').click()
            i0.locator('[data-role="geo-state"]:has-text("地圖找到")').wait_for(timeout=8000)
            pd.click('[data-act="add-park"]')
            i1 = item(pd, 1)
            i1.locator('[data-f="date"]').select_option(D1)
            i1.locator('[data-f="paid"]').fill('300')
            i1.locator('[data-role="photo-file"]').set_input_files({'name': 'r.jpg', 'mimeType': 'image/jpeg', 'buffer': photo(3)})
            i1.locator('[data-role="photo-picker"] img').wait_for(timeout=8000)
            wait_quote(pd)
            check(total_text(pd) == '1,852 元', '桌機 1280：同樣流程合計 1,852：%s' % total_text(pd))
            check(pd.locator('[data-role="send-btn"]').is_enabled(), '桌機：條件齊了送出鍵可按')
            shot(pd, 'submit-1280')
            check(overflow(pd) <= 1280, '桌機沒有橫向捲動')
            c3.close()

            c4 = browser.new_context(viewport={'width': 320, 'height': 800})
            ps = c4.new_page()
            mock.install_travel(ps)
            open_submit(ps, base, mock)
            ps.wait_for_selector('[data-type="travel"]')
            ps.click('[data-type="travel"]')
            ps.wait_for_selector('[data-role="tv"]')
            ps.fill('#tv-from', D1)
            ps.fill('#tv-to', D2)
            ps.dispatch_event('#tv-from', 'change')
            ps.dispatch_event('#tv-to', 'change')
            ps.wait_for_function("() => document.querySelectorAll('[data-role=\"tv-day\"]').length === 2")
            ps.click('[data-act="add-transit"]')
            j = item(ps, 0)
            j.locator('[data-f="tmode"]').select_option('tra')
            j.locator('[data-f="st_from_text"]').fill('新竹')
            wait_quote(ps)
            check(overflow(ps) <= 320, '★320 寬（含站名輸入、日期、明細）沒有橫向捲動：%d' % overflow(ps))
            shot(ps, 'submit-320')
            c4.close()

            # ── ⑤d 地點下拉（2026-12-14）：有啟用地標＝起訖是下拉（請選擇地點／地標／其他地點），選其他才出文字框 ────
            PICK_OPTS = ['請選擇地點', '某廠商', '台北辦公室', '其他地點（自己輸入地址）']

            def open_travel(w):
                cc = browser.new_context(viewport={'width': w, 'height': 900})
                pp = cc.new_page()
                mock.install_travel(pp)
                open_submit(pp, base, mock)
                pp.wait_for_selector('[data-type="travel"]')
                pp.click('[data-type="travel"]')
                pp.wait_for_selector('[data-role="tv"]')
                pp.fill('#tv-from', D1)
                pp.fill('#tv-to', D1)
                pp.dispatch_event('#tv-from', 'change')
                pp.dispatch_event('#tv-to', 'change')
                pp.wait_for_selector('[data-role="tv-day"][data-date="%s"]' % D1)
                pp.click('[data-act="add-transit"]')
                x = item(pp, 0)
                x.locator('[data-f="date"]').select_option(D1)
                return cc, pp, x

            for w in (1280, 375):
                cd, pd2, x = open_travel(w)
                fs, ts = x.locator('select[data-f="from_lm"]'), x.locator('select[data-f="to_lm"]')
                check(fs.count() == 1 and ts.count() == 1, '★%d 寬：有啟用地標時起點、終點各是一個下拉選單' % w)
                check(fs.locator('option').all_inner_texts() == PICK_OPTS and ts.locator('option').all_inner_texts() == PICK_OPTS, '★選項順序：請選擇地點、全部啟用中的地標、其他地點（自己輸入地址）：%s' % fs.locator('option').all_inner_texts())
                check(fs.input_value() == '' and ts.input_value() == '', '一開始都停在「請選擇地點」')
                check(x.locator('[data-f="from_text"], [data-f="to_text"]').count() == 0, '★沒選其他：不顯示文字框')
                fid = fs.get_attribute('id')
                check(x.locator('label[for="%s"]' % fid).inner_text().strip() == '起點' and x.locator('label[for="%s"]' % ts.get_attribute('id')).inner_text().strip() == '終點', '下拉有正確 label（起點、終點，for 對到 id）')
                check(x.locator('[data-act="geo"]').is_disabled(), '★起訖沒選齊：「查距離」不能按')
                fs.select_option('LM1')
                check(x.locator('[data-f="from_text"]').count() == 0 and x.locator('[data-act="geo"]').is_disabled(), '★選了地標：不顯示文字框；終點還沒選，仍不能查')
                shot_el(item(pd2, 0), 'place-select-%d' % w)
                ts.select_option('__other')
                tx = x.locator('[data-f="to_text"]')
                check(tx.count() == 1 and tx.get_attribute('placeholder') == '完整地址（縣市＋鄉鎮市區＋路名＋門牌號），或地點正式名稱' and x.locator('[data-f="from_text"]').count() == 0, '★選「其他」：只有終點出現文字框，提示「完整地址（縣市＋鄉鎮市區＋路名＋門牌號），或地點正式名稱」')
                check(tx.get_attribute('aria-label') and x.locator('label[for="%s"]' % tx.get_attribute('id')).count() == 0 and '完整地址' in tx.get_attribute('aria-label'), '文字框有 aria-label')
                check(x.locator('[data-act="geo"]').is_disabled(), '其他但沒打字：仍不能查距離')
                tx.fill('某地址 1 號')
                shot_el(item(pd2, 0), 'place-other-%d' % w)
                check(overflow(pd2) <= w, '★%d 寬沒有橫向捲動：scrollWidth=%d' % (w, overflow(pd2)))
                if w == 375:
                    check(x.locator('[data-act="geo"]').is_enabled(), '起訖選齊：可以查距離')
                    n0 = len(mock.geo_calls)
                    x.locator('[data-act="geo"]').click()
                    x.locator('[data-role="geo-state"]:has-text("地圖找到")').wait_for(timeout=8000)
                    wait_quote(pd2)
                    check(len(mock.geo_calls) == n0 + 1 and mock.geo_calls[-1]['from'] == {'lm': 'LM1'} and mock.geo_calls[-1]['to'] == {'text': '某地址 1 號'}, '★送給查距離的形狀不變：地標 {lm}、文字 {text}：%s' % mock.geo_calls[-1:])
                    qb = tcalls(mock, 'apvTravelQuote')[-1][1]['body']['items'][0]
                    check(qb.get('geo_id') and qb['from'] == {'lm': 'LM1'} and qb['to'] == {'text': '某地址 1 號'}, '試算 body 帶 geo_id、from {lm}、to {text}')
                    ts.select_option('LM2')
                    wait_quote(pd2)
                    check(x.locator('[data-f="to_text"]').count() == 0 and '起點或終點改過了' in x.locator('[data-role="geo"]').inner_text(), '★換了終點：文字框收起、舊公里作廢（提示重新查距離）')
                    qb = tcalls(mock, 'apvTravelQuote')[-1][1]['body']['items'][0]
                    check('geo_id' not in qb and qb['to'] == {'lm': 'LM2'} and len(mock.geo_calls) == n0 + 1, '★試算 body 不再帶舊 geo_id、換地點後沒有自動打 apv-geo（要使用者按）')
                    check(pd2.locator('[data-role="send-btn"]').is_disabled(), '舊公里作廢：送出鍵不能按')
                    x.locator('[data-act="geo"]').click()
                    x.locator('[data-role="geo-state"]:has-text("地圖找到")').wait_for(timeout=8000)
                    check(len(mock.geo_calls) == n0 + 2 and mock.geo_calls[-1]['to'] == {'lm': 'LM2'}, '★按「重新查」：用新的起訖重查（+1）')
                    ts.select_option('')
                    check(x.locator('[data-act="geo"]').is_disabled() and '請重新查距離' in x.locator('[data-role="geo"]').inner_text(), '★終點改回「請選擇地點」：不能查、舊公里作廢')
                    check(len(mock.geo_calls) == n0 + 2, '起訖沒選齊：沒有發任何查詢')
                cd.close()

            # 沒有任何啟用中地標：維持原本文字框，畫面不變
            mock.landmarks_visible = []
            cn, pn, x = open_travel(375)
            check(x.locator('select[data-f="from_lm"], select[data-f="to_lm"]').count() == 0 and x.locator('input[data-f="from_text"]').count() == 1 and x.locator('input[data-f="to_text"]').count() == 1, '★沒有啟用地標：起訖維持文字框、沒有下拉')
            check(x.locator('input[data-f="from_text"]').get_attribute('placeholder') == '完整地址，或地點正式名稱', '沒有地標：文字框提示「完整地址，或地點正式名稱」')
            check(overflow(pn) <= 375, '沒有地標 375 寬沒有橫向捲動')
            shot_el(item(pn, 0), 'place-no-landmarks-375')
            cn.close()
            mock.landmarks_visible = LANDMARKS

            # 退回單還原：文字、地標、原地標已停用
            f = [x for x in mock.apv_state['forms'] if x['id'] == tid][0]
            f['status'], f['step'] = 'rejected', None
            cr = browser.new_context(viewport={'width': 375, 'height': 900})
            pr8 = cr.new_page()
            mock.install_travel(pr8)
            open_submit(pr8, base, mock)
            pr8.evaluate("location.hash = '#/approvals/mine'")
            pr8.wait_for_selector('[data-role="apv-card"][data-id="%s"][data-status="rejected"]' % tid)
            act(pr8, tid, 'resubmit')
            pr8.wait_for_selector('[data-role="tv"]', timeout=8000)
            wait_quote(pr8)
            r0 = item(pr8, 0)
            check(r0.locator('select[data-f="from_lm"]').input_value() == '__other' and r0.locator('[data-f="from_text"]').input_value() == '總部' and r0.locator('[data-f="to_text"]').input_value() == '某廠商', '★退回單（文字）：下拉停在「其他地點」，文字框帶回原本的地址')
            check(pr8.locator('[data-role="send-btn"]').is_enabled() and 'geo_id' in tcalls(mock, 'apvTravelQuote')[-1][1]['body']['items'][0], '退回單（文字、沒改）：舊公里照帶、可再送')
            cr.close()
            f['body']['items'][0]['from'] = {'lm': 'LM1'}
            cr = browser.new_context(viewport={'width': 375, 'height': 900})
            pr8 = cr.new_page()
            mock.install_travel(pr8)
            open_submit(pr8, base, mock)
            pr8.evaluate("location.hash = '#/approvals/mine'")
            pr8.wait_for_selector('[data-role="apv-card"][data-id="%s"][data-status="rejected"]' % tid)
            act(pr8, tid, 'resubmit')
            pr8.wait_for_selector('[data-role="tv"]', timeout=8000)
            wait_quote(pr8)
            r0 = item(pr8, 0)
            check(r0.locator('select[data-f="from_lm"]').input_value() == 'LM1' and r0.locator('[data-f="from_text"]').count() == 0, '★退回單（地標）：下拉停在原地標、沒有文字框')
            cr.close()
            f['body']['items'][0]['from'] = {'lm': 'LM9'}
            f['body']['items'][0]['calc']['from_label'] = '假舊地標'
            cr = browser.new_context(viewport={'width': 375, 'height': 900})
            pr8 = cr.new_page()
            mock.install_travel(pr8)
            open_submit(pr8, base, mock)
            pr8.evaluate("location.hash = '#/approvals/mine'")
            pr8.wait_for_selector('[data-role="apv-card"][data-id="%s"][data-status="rejected"]' % tid)
            act(pr8, tid, 'resubmit')
            pr8.wait_for_selector('[data-role="tv"]', timeout=8000)
            wait_quote(pr8)
            r0 = item(pr8, 0)
            stale = r0.locator('[data-role="lm-stale"]')
            check(r0.locator('select[data-f="from_lm"]').input_value() == '' and stale.count() == 1 and '假舊地標' in stale.inner_text() and '已停用' in stale.inner_text() and '重新選擇' in stale.inner_text(), '★退回單（原地標已停用）：下拉回「請選擇地點」，紅字寫明「原本選的地標「假舊地標」已停用，請重新選擇地點」：%s' % stale.inner_text())
            check(r0.locator('select[data-f="to_lm"]').input_value() == '__other', '沒有默默換成別的地點（起點空白需重選；終點的文字照舊）')
            check(pr8.locator('[data-role="send-btn"]').is_disabled() and '已停用' in pr8.inner_text('[data-role="send-problems"]'), '★原地標已停用：送出鍵不能按、「還不能送出」點名要重選')
            shot_el(item(pr8, 0), 'place-stale-375')
            check(overflow(pr8) <= 375, '停用地標畫面 375 寬沒有橫向捲動')
            r0.locator('select[data-f="from_lm"]').select_option('LM2')
            wait_quote(pr8)
            check(r0.locator('[data-role="lm-stale"]').count() == 0 and '起點或終點改過了' in r0.locator('[data-role="geo"]').inner_text() and pr8.locator('[data-role="send-btn"]').is_disabled(), '★重選地標後：紅字消失、舊公里作廢，要重新查距離才能送')
            cr.close()

            # ── ⑤b 第 2 輪（2026-12-14）：重複那筆要填備註、手填被拒的「重新查距離」、出差單時數資料有問題 ────
            c6 = browser.new_context(viewport={'width': 390, 'height': 900})
            pr = c6.new_page()
            mock.install_travel(pr)
            open_submit(pr, base, mock)
            pr.wait_for_selector('[data-type="travel"]')
            pr.click('[data-type="travel"]')
            pr.wait_for_selector('[data-role="tv"]')
            pr.fill('#tv-from', D1)
            pr.fill('#tv-to', D1)
            pr.dispatch_event('#tv-from', 'change')
            pr.dispatch_event('#tv-to', 'change')
            pr.wait_for_selector('[data-role="tv-day"][data-date="%s"]' % D1)
            for n in range(2):
                pr.click('[data-act="add-transit"]')
                x = item(pr, n)
                x.locator('[data-f="date"]').select_option(D1)
                place(x, 'from', '總部')
                place(x, 'to', '某廠商')
                x.locator('[data-act="geo"]').click()
                x.locator('[data-role="geo-state"]:has-text("地圖找到")').wait_for(timeout=8000)
            wait_quote(pr)
            second = item(pr, 1)
            check(item(pr, 0).locator('[data-role="item-problems"]').count() == 0, '★重複：第 1 筆沒有錯誤（要備註的是後面那筆）')
            probs = second.locator('[data-role="item-problems"]').inner_text()
            check('備註' in probs and '同一天同一段路' in probs, '★重複：第 2 筆（同一天同一段路）紅字提示要在備註寫原因：%s' % probs.replace('\n', ' '))
            check(pr.locator('[data-role="send-btn"]').is_disabled() and '第 2 筆' in pr.inner_text('[data-role="send-problems"]') and '備註' in pr.inner_text('[data-role="send-problems"]'), '★重複沒備註：送出鍵不能按、「還不能送出」清單點名第 2 筆')
            check('備註（選填；同一天同一段路第二筆必填原因）' in second.inner_text(), '備註欄標籤寫明「同一天同一段路第二筆必填原因」')
            check(total_text(pr) == '1,612 元', '重複那筆不進合計（只有第 1 筆 1,512＋餐費 100）：%s' % total_text(pr))
            shot(pr, 'r2-dup-need-note-390')
            second.locator('[data-f="note"]').fill('下午又跑一趟送樣品')
            wait_quote(pr)
            check(second.locator('[data-role="item-problems"]').count() == 0 and pr.locator('[data-role="send-btn"]').is_enabled(), '★填了備註：錯誤消失、送出鍵可按')
            check('同一天同一段路重複（看備註）' in second.inner_text() and total_text(pr) == '3,124 元', '★填了備註：第 2 筆照算（合計 3,124＝1,512×2＋100）並標「同一天同一段路重複（看備註）」：%s' % total_text(pr))
            check(len([w for w in pr.locator('[data-role="warns"] [data-flag="dup_item"]').all()]) == 1, '整張只出現 1 個 dup_item 標記（不重複算）')
            shot(pr, 'r2-dup-with-note-390')
            # 很少見①：手填公里後，這段起訖之後被別人查成功 → 後端回 manual_not_allowed → 就近「重新查距離」
            pr.click('[data-act="add-transit"]')
            third = item(pr, 2)
            third.locator('[data-f="date"]').select_option(D1)
            place(third, 'from', '找不到的地方')
            place(third, 'to', '某廠商')
            third.locator('[data-act="geo"]').click()
            third.locator('[data-role="geo-state"]:has-text("地圖找不到")').wait_for(timeout=8000)
            third.locator('[data-f="manual"]').fill('30')
            wait_quote(pr)
            check(third.locator('[data-role="requery"]').count() == 0 and '手填 30.0 公里' in third.locator('[data-role="calc-line"]').inner_text(), '手填成功（前提還成立）：沒有「重新查距離」鈕')
            mock.supersede = True
            third.locator('[data-f="manual"]').fill('31')
            wait_quote(pr)
            rq = third.locator('[data-role="requery"] [data-act="geo"]')
            check(rq.count() == 1 and rq.inner_text().strip() == '重新查距離' and '不能手填公里' in third.locator('[data-role="item-problems"]').inner_text(), '★手填被後端拒絕（manual_not_allowed）：該筆紅字說明＋出現「重新查距離」鈕')
            check(pr.locator('[data-role="send-btn"]').is_disabled(), '手填被拒：送出鍵不能按')
            shot(pr, 'r2-manual-requery-390')
            n_geo = len(mock.geo_calls)
            mock.supersede = False
            mock.geo_all_ok = True
            rq.click()
            third.locator('[data-role="geo-state"]:has-text("地圖找到")').wait_for(timeout=8000)
            wait_quote(pr)
            check(len(mock.geo_calls) == n_geo + 1 and third.locator('[data-role="requery"]').count() == 0 and third.locator('[data-f="manual"]').count() == 0 and '168.0 公里' in third.locator('[data-role="geo"]').inner_text(), '★按「重新查距離」：重打 apv-geo（+1）、查到後手填欄位與按鈕消失、改用地圖距離')
            mock.geo_all_ok = False
            third.locator('[data-act="del"]').click()
            wait_quote(pr)
            # 出差單時數資料有問題（mini 帶 hours_raw_bad）
            pr.fill('#tv-from', D3)
            pr.fill('#tv-to', D3)
            pr.dispatch_event('#tv-from', 'change')
            pr.dispatch_event('#tv-to', 'change')
            pr.wait_for_function("() => /時數資料有問題/.test(document.querySelector('[data-role=\"tv-day\"]').innerText)", timeout=8000)
            dayb = pr.locator('[data-role="tv-day"][data-date="%s"]' % D3)
            check(dayb.locator('[data-role="trip-hours-bad"]').count() == 1 and '這張出差單的時數資料有問題，請洽人資或資訊' in dayb.inner_text(), '★hours_raw_bad：出差單那一列顯示「這張出差單的時數資料有問題，請洽人資或資訊」（不顯示 -1 小時）：%s' % dayb.inner_text().replace('\n', ' '))
            check('-1 小時' not in dayb.inner_text(), '壞時數不原樣顯示')
            pr.locator('[data-role="tv-item"]').nth(0).locator('[data-f="date"]').select_option(D3)
            pr.locator('[data-role="tv-item"]').nth(1).locator('[data-f="date"]').select_option(D3)
            wait_quote(pr)
            sp = pr.inner_text('[data-role="send-problems"]')
            check(pr.locator('[data-role="send-btn"]').is_disabled() and '這張出差單的時數資料有問題，請洽人資或資訊' in sp and sp.count('時數資料有問題') == 1, '★試算回 trip_bad＋本機已知：送出鍵不能按、「還不能送出」只出現一句清楚的中文（不重複）：%s' % sp.replace('\n', ' '))
            ge = pr.locator('[data-role="general-errors"]').inner_text()
            check('時數資料有問題' in ge and '請聯絡管理者' not in ge, '合計下方錯誤清單也是同一句中文（不是後端原文）：%s' % ge)
            shot(pr, 'r2-trip-hours-bad-390')
            check(overflow(pr) <= 390, '第 2 輪畫面 390 寬沒有橫向捲動：%d' % overflow(pr))
            c6.close()


            # ── ⑤c 第 2 輪（2026-12-14）：純餐費單可送、同一張照片兩筆、審核中的壞時數不擋、再送變更提示 ────
            c7 = browser.new_context(viewport={'width': 390, 'height': 900})
            p7 = c7.new_page()
            mock.install_travel(p7)
            open_submit(p7, base, mock)
            p7.wait_for_selector('[data-type="travel"]')
            p7.click('[data-type="travel"]')
            p7.wait_for_selector('[data-role="tv"]')

            def set_range(a, b):
                p7.fill('#tv-from', a)
                p7.fill('#tv-to', b)
                p7.dispatch_event('#tv-from', 'change')
                p7.dispatch_event('#tv-to', 'change')
                p7.wait_for_selector('[data-role="tv-day"][data-date="%s"]' % a)
                p7.wait_for_function("() => /出差單|查無/.test(document.querySelector('[data-role=\"tv-day\"]').innerText)", timeout=8000)

            def new_metro(n, d, file_no, note=''):
                p7.click('[data-act="add-transit"]')
                x = item(p7, n)
                x.locator('[data-f="date"]').select_option(d)
                x.locator('[data-f="tmode"]').select_option('metro')
                x.locator('[data-f="paid"]').fill('60')
                if note:
                    x.locator('[data-f="note"]').fill(note)
                x.locator('[data-role="photo-file"]').set_input_files({'name': 'p%d.jpg' % file_no, 'mimeType': 'image/jpeg', 'buffer': photo(file_no)})
                x.locator('[data-role="photo-picker"] img').wait_for(timeout=8000)
                return x

            # (a) 查無出差單、沒有任何明細：後端說沒有可核給的餐費 → 送不出去
            set_range(D2, D2)
            p7.fill('#tv-desc', '純餐費測試')
            wait_quote(p7)
            check(p7.locator('[data-role="send-btn"]').is_disabled() and total_text(p7) == '0 元', '★第 2 輪：沒有明細、合計 0 → 送出鍵不能按：%s' % total_text(p7))
            check('至少要有一天的餐費' in p7.inner_text('[data-role="send-problems"]'), '說明是後端的原因（沒有交通或停車明細時至少要有一天的餐費）')
            # (b) 一天已核准、非直營、6 小時，沒有任何明細 → 100 元、可送
            set_range(D4, D4)
            wait_quote(p7)
            check(len(p7.locator('[data-role="tv-item"]').all()) == 0, '純餐費：沒有任何明細列')
            check(total_text(p7) == '100 元' and p7.locator('[data-role="send-btn"]').is_enabled() and p7.locator('[data-role="send-problems"]').count() == 0, '★第 2 輪：一天已核准非直營 6 小時、沒有任何明細 → 合計 100 元、送出鍵可按：%s' % total_text(p7))
            shot(p7, 'r2-meal-only-390')
            p7.click('[data-act="send"]')
            p7.wait_for_selector('.dialog-actions')
            check('100' in p7.inner_text('.dialog'), '確認視窗顯示 100')
            p7.locator('.dialog-actions .btn', has_text='確定送出').click()
            p7.wait_for_selector('[data-role="apv-card"]', timeout=8000)
            sub0 = calls(mock, 'apvSubmit')[-1][1]
            check(sub0['type'] == 'travel' and sub0['body']['items'] == [] and sub0['files'] == [] and sub0['body']['date_from'] == D4, '★純餐費單送出：items 空陣列、沒有照片：%s' % json.dumps(sub0['body'], ensure_ascii=False))
            check([f for f in mock.apv_state['forms'] if f['type'] == 'travel'][-1]['amount'] == 100, '後端存的金額 100')

            # (c) 當天只有「審核中」的壞時數列、同仁只報交通 → 不擋送
            p7.evaluate("location.hash = '#/approvals/submit'")
            p7.wait_for_selector('[data-type="travel"]')
            p7.click('[data-type="travel"]')
            p7.wait_for_selector('[data-role="tv"]')
            set_range(D5, D5)
            p7.fill('#tv-desc', '審核中壞時數測試')
            m1 = new_metro(0, D5, 10)
            wait_quote(p7)
            d5 = p7.locator('[data-role="tv-day"][data-date="%s"]' % D5).inner_text()
            check(p7.locator('[data-role="trip-hours-bad"]').count() == 0 and '不影響' in d5, '★審核中的壞時數列：不顯示紅字「請洽人資」，只註明不影響：%s' % d5.replace('\n', ' '))
            check(total_text(p7) == '60 元' and p7.locator('[data-role="send-btn"]').is_enabled(), '★只有審核中的壞時數列、只報交通 → 可送（60 元）：%s' % total_text(p7))
            check(p7.locator('[data-role="send-problems"]').count() == 0, '沒有任何擋送說明')

            # (d) 同一張照片兩筆（兩個檔號、內容相同）→ 第 2 筆擋下
            m2 = new_metro(1, D5, 10, '回程')
            wait_quote(p7)
            check(m1.locator('[data-role="item-problems"]').count() == 0, '同一張照片：第 1 筆沒有錯誤')
            pb = m2.locator('[data-role="item-problems"]').inner_text()
            check('同一張照片' in pb and '第 1 筆' in pb, '★同一張照片上傳兩次（兩個檔號）：第 2 筆紅字「內容和第 1 筆的收據相同」：%s' % pb.replace('\n', ' '))
            check(p7.locator('[data-role="send-btn"]').is_disabled() and total_text(p7) == '60 元', '★送出鍵不能按、合計仍是 60（不是 120）：%s' % total_text(p7))
            shot(p7, 'r2-same-photo-390')
            # 刪掉這一筆、重新加一筆換成不同的照片 → 可送
            m2.locator('[data-act="del"]').click()
            m2 = new_metro(1, D5, 11, '回程')
            wait_quote(p7)
            check(m2.locator('[data-role="item-problems"]').count() == 0 and total_text(p7) == '120 元' and p7.locator('[data-role="send-btn"]').is_enabled(), '★換成不同的照片：錯誤消失、合計 120、可送：%s' % total_text(p7))
            p7.click('[data-act="send"]')
            p7.wait_for_selector('.dialog-actions')
            p7.locator('.dialog-actions .btn', has_text='確定送出').click()
            p7.wait_for_selector('[data-role="apv-card"]', timeout=8000)
            tf = [f for f in mock.apv_state['forms'] if f['type'] == 'travel'][-1]

            # (e) 跨單：另一張單用同一張照片（重新上傳）→ 擋，訊息寫出是哪一張單
            p7.evaluate("location.hash = '#/approvals/submit'")
            p7.wait_for_selector('[data-type="travel"]')
            p7.click('[data-type="travel"]')
            p7.wait_for_selector('[data-role="tv"]')
            set_range(D5, D5)
            p7.fill('#tv-desc', '跨單同照片測試')
            m3 = new_metro(0, D5, 11, '另一趟')
            wait_quote(p7)
            pb3 = m3.locator('[data-role="item-problems"]').inner_text()
            check(tf['id'] in pb3 and p7.locator('[data-role="send-btn"]').is_disabled(), '★跨單：同一張照片（重新上傳）→ 紅字寫出是哪一張單（%s）、不能送：%s' % (tf['id'], pb3.replace('\n', ' ')))
            tf['status'] = 'rejected'
            m3.locator('[data-f="paid"]').fill('61')
            wait_quote(p7)
            check(m3.locator('[data-role="item-problems"]').count() == 0 and p7.locator('[data-role="send-btn"]').is_enabled(), '★那張單被退回就釋放照片：可以送')
            c7.close()

            # (f) 再送有變更：試算顯示「這次改了…」、送出後單上有黃色提示
            c8 = browser.new_context(viewport={'width': 390, 'height': 900})
            p8 = c8.new_page()
            mock.install_travel(p8)
            login(p8, base, 'lead')
            p8.wait_for_selector('[data-role="m-todo"], [data-role="module-card"]', timeout=10000)
            open_module(p8, 'approvals')
            p8.wait_for_selector('[data-role="icon-tile"]')
            tid2 = tf['id']
            f2 = [x for x in mock.apv_state['forms'] if x['id'] == tid2][0]
            f2['status'], f2['step'] = 'rejected', None
            p8.evaluate("location.hash = '#/approvals/mine'")
            p8.wait_for_selector('[data-role="apv-card"][data-id="%s"][data-status="rejected"]' % tid2)
            act(p8, tid2, 'resubmit')
            p8.wait_for_selector('[data-role="tv"]', timeout=8000)
            wait_quote(p8)
            check(p8.locator('[data-role="resubmit-changed"]').count() == 0, '再送頁一打開（沒改任何東西）：沒有「這次改了」提示')
            p8.fill('#tv-desc', '改過的事由')
            item(p8, 1).locator('[data-f="paid"]').fill('70')
            wait_quote(p8)
            rc = p8.locator('[data-role="resubmit-changed"]').inner_text()
            check('事由' in rc and '實付金額' in rc and p8.locator('[data-role="warns"] [data-flag="resubmit_changed"]').count() == 1, '★再送頁：改了事由與實付金額 → 黃色「退回後再送：日期或明細有變更」＋「這次改了：事由、實付金額」：%s' % rc)
            shot(p8, 'r2-resubmit-changed-390')
            p8.click('[data-act="send"]')
            p8.wait_for_selector('.dialog-actions')
            p8.locator('.dialog-actions .btn', has_text='確定送出').click()
            p8.wait_for_selector('[data-role="apv-card"]', timeout=8000)
            card8 = open_row(p8, tid2)
            card8.locator('[data-role="travel-body"]').wait_for(timeout=8000)
            det8 = card8.inner_text()
            check('退回後再送：日期或明細有變更（事由、實付金額）' in det8 and card8.locator('[data-role="travel-notes"] [data-flag="resubmit_changed"]').count() == 1, '★單上（送件人與簽核人看到的明細）：黃色「退回後再送：日期或明細有變更（事由、實付金額）」')
            c8.close()

            # ── ⑦ 住宿（2026-12-14）：開關、送單、錯誤、375／320 寬、簽核人明細、匯款清單 ──────────────
            D6 = (TODAY - datetime.timedelta(days=9)).isoformat()   # 這趟出差 D6～D8：最多住 D6、D7 兩晚（D8 是離開日）
            D7 = (TODAY - datetime.timedelta(days=8)).isoformat()
            D8 = (TODAY - datetime.timedelta(days=7)).isoformat()
            STAY_HINT = '每晚最多補助 1,200 元（依設定），發票請開公司統編，超過的部分自付'

            def open_travel(pw_, width):
                ctx_ = browser.new_context(viewport={'width': width, 'height': 900})
                pg_ = ctx_.new_page()
                mock.install_travel(pg_)
                open_submit(pg_, base, mock)
                pg_.wait_for_selector('[data-type="travel"]')
                pg_.click('[data-type="travel"]')
                pg_.wait_for_selector('[data-role="tv"]')
                return ctx_, pg_

            def range_to(pg_, a, b):
                pg_.fill('#tv-from', a)
                pg_.fill('#tv-to', b)
                pg_.dispatch_event('#tv-from', 'change')
                pg_.dispatch_event('#tv-to', 'change')
                pg_.wait_for_selector('[data-role="tv-day"][data-date="%s"]' % a)
                pg_.wait_for_function("() => /出差單|查無/.test(document.querySelector('[data-role=\"tv-day\"]').innerText)", timeout=8000)

            # (a) 住宿開關關：送單頁沒有「＋ 住宿」也沒有住宿提示；交通、停車照舊
            mock.stay_on = False
            cs0, ps0 = open_travel(p, 375)
            check(ps0.locator('[data-act="add-stay"]').count() == 0 and ps0.locator('[data-role="stay-offer-hint"]').count() == 0, '★住宿開關關：送單頁沒有「＋ 住宿」、沒有住宿提示')
            check(ps0.locator('[data-act="add-transit"]').count() == 1 and ps0.locator('[data-act="add-park"]').count() == 1, '住宿開關關：「＋ 交通」「＋ 停車」照舊')
            cs0.close()

            # (b) 開關開：375 寬送單
            mock.stay_on = True
            cs1, ps1 = open_travel(p, 375)
            check(ps1.locator('[data-act="add-stay"]').count() == 1, '★住宿開關開：有「＋ 住宿」')
            check(STAY_HINT in ps1.inner_text('[data-role="stay-offer-hint"]'), '★送單頁提示：「%s」：%s' % (STAY_HINT, ps1.inner_text('[data-role="stay-offer-hint"]')))
            range_to(ps1, D6, D8)
            ps1.fill('#tv-desc', '住宿 e2e')
            ps1.click('[data-act="add-stay"]')
            st1 = item(ps1, 0)
            check(STAY_HINT in st1.locator('[data-role="stay-hint"]').inner_text() and '請寫住宿原因，以及已向哪位主管提報' in st1.inner_text(), '★住宿明細卡：有每晚上限提示、事由提示「請寫住宿原因，以及已向哪位主管提報」')
            opts = st1.locator('[data-f="date"] option').all_inner_texts()
            check(len(opts) == 3 and not any(D8[5:].replace('-', '/') in o for o in opts[1:]), '★入住日期選單不含出差迄日當天（只有 D6、D7 可選）：%s' % opts)
            st1.locator('[data-f="date"]').select_option(D6)
            st1.locator('[data-f="nights"]').fill('3')
            st1.locator('[data-f="paid"]').fill('3000')
            st1.locator('[data-role="photo-file"]').set_input_files({'name': 's1.jpg', 'mimeType': 'image/jpeg', 'buffer': photo(31)})
            st1.locator('[data-role="photo-picker"] img').wait_for(timeout=8000)
            wait_quote(ps1)
            check('不能超過出差迄日' in st1.locator('[data-role="item-problems"]').inner_text() and ps1.locator('[data-role="send-btn"]').is_disabled(), '★住 3 晚超過迄日：這一筆紅字（後端 stay_out）、送出鍵不能按：%s' % st1.locator('[data-role="item-problems"]').inner_text().replace('\n', ' '))
            st1.locator('[data-f="nights"]').fill('2')
            wait_quote(ps1)
            check('請寫住宿原因' in ps1.inner_text('[data-role="send-problems"]') and ps1.locator('[data-role="send-btn"]').is_disabled(), '★沒寫住宿事由：擋送、說明寫出提示')
            st1.locator('[data-f="reason"]').fill('連續出差，已向測試主管提報')
            wait_quote(ps1)
            calc_s = st1.locator('[data-role="calc-line"]').inner_text()
            check('2 晚 × 上限 1,200＝2,400，發票 3,000，核給 2,400' in calc_s, '★算式：2 晚 × 上限 1,200＝2,400，發票 3,000，核給 2,400：%s' % calc_s.replace('\n', ' '))
            check('超過上限只給上限' in calc_s, '發票超過上限：黃色旗標「超過上限只給上限」')
            check(total_text(ps1) == '2,400 元' and '住宿' in ps1.inner_text('[data-role="totals"]') and ps1.locator('[data-role="send-btn"]').is_enabled(), '★合計 2,400 元、小計有「住宿」、可送：%s' % total_text(ps1))
            check(ps1.locator('[data-role="send-problems"]').count() == 0, '沒有任何擋送說明')
            check(overflow(ps1) <= 375, '★375 寬：送單頁沒有橫向捲軸（scrollWidth %d）' % overflow(ps1))
            shot(ps1, 'stay-375-submit')
            # 前端送出的 body：不帶任何核給金額
            ps1.click('[data-act="send"]')
            ps1.wait_for_selector('.dialog-actions')
            check('2,400' in ps1.inner_text('.dialog'), '確認視窗顯示 2,400')
            ps1.locator('.dialog-actions .btn', has_text='確定送出').click()
            ps1.wait_for_selector('[data-role="apv-card"]', timeout=8000)
            subs = calls(mock, 'apvSubmit')[-1][1]
            sitem = [i for i in subs['body']['items'] if i['k'] == 'stay'][0]
            check(sitem['date'] == D6 and sitem['nights'] == 2 and sitem['paid'] == 3000 and sitem['reason'] == '連續出差，已向測試主管提報' and sitem['file'] and not any(k in sitem for k in ('granted', 'amount', 'calc', 'cap_night', 'cap_total')) and len(subs['files']) == 1,
                  '★送給後端的住宿：入住日、晚數、發票金額、事由、收據；沒有任何核給金額：%s' % json.dumps(sitem, ensure_ascii=False))
            sf = [f for f in mock.apv_state['forms'] if f['type'] == 'travel'][-1]
            check(sf['amount'] == 2400 and sf['body']['totals']['stay'] == 2400, '後端存的金額 2,400、totals.stay 2,400')
            # 我的單明細
            open_row(ps1, sf['id']).locator('[data-role="travel-body"]').wait_for(timeout=8000)
            cs1.close()

            # (c) 同一晚重複：另一張單報同一晚 → 擋、指出日期
            cs2, ps2 = open_travel(p, 375)
            range_to(ps2, D6, D8)
            ps2.fill('#tv-desc', '重複住宿 e2e')
            ps2.click('[data-act="add-stay"]')
            st2 = item(ps2, 0)
            st2.locator('[data-f="date"]').select_option(D7)
            st2.locator('[data-f="nights"]').fill('1')
            st2.locator('[data-f="paid"]').fill('1000')
            st2.locator('[data-f="reason"]').fill('再報一次')
            st2.locator('[data-role="photo-file"]').set_input_files({'name': 's2.jpg', 'mimeType': 'image/jpeg', 'buffer': photo(32)})
            st2.locator('[data-role="photo-picker"] img').wait_for(timeout=8000)
            wait_quote(ps2)
            pb = st2.locator('[data-role="item-problems"]').inner_text()
            check(D7 in pb and sf['id'] in pb or D7 in pb, '★同一晚（%s）別張單已報：紅字指出日期：%s' % (D7, pb.replace('\n', ' ')))
            check(ps2.locator('[data-role="send-btn"]').is_disabled(), '同一晚重複：送出鍵不能按')
            st2.locator('[data-f="date"]').select_option(D7)
            sf['status'] = 'rejected'
            st2.locator('[data-f="paid"]').fill('1100')
            wait_quote(ps2)
            check(st2.locator('[data-role="item-problems"]').count() == 0 and ps2.locator('[data-role="send-btn"]').is_enabled(), '★那張單被退回後同一晚不算：可以送')
            sf['status'] = 'signing'
            cs2.close()

            # (d) 320 寬：送單頁含住宿不橫捲
            cs3, ps3 = open_travel(p, 320)
            range_to(ps3, D6, D8)
            ps3.fill('#tv-desc', '320 寬住宿')
            ps3.click('[data-act="add-stay"]')
            st3 = item(ps3, 0)
            st3.locator('[data-f="date"]').select_option(D6)
            st3.locator('[data-f="nights"]').fill('1')
            st3.locator('[data-f="paid"]').fill('1500')
            st3.locator('[data-f="reason"]').fill('連續出差，已向測試主管提報')
            sf['status'] = 'rejected'
            wait_quote(ps3)
            check(overflow(ps3) <= 320, '★320 寬：送單頁（含住宿）沒有橫向捲軸（scrollWidth %d）' % overflow(ps3))
            shot(ps3, 'stay-320-submit')
            sf['status'] = 'signing'
            cs3.close()

            # (e) 簽核人（admin）看到的明細：375 寬
            cs4 = browser.new_context(viewport={'width': 375, 'height': 900})
            ps4 = cs4.new_page()
            mock.install_travel(ps4)
            login(ps4, base, 'admin')
            ps4.wait_for_selector('[data-role="m-todo"], [data-role="module-card"]', timeout=10000)
            open_module(ps4, 'approvals')
            ps4.wait_for_selector('[data-role="icon-tile"]')
            ps4.evaluate("location.hash = '#/approvals/sign'")
            ps4.wait_for_selector('[data-role="apv-card"][data-id="%s"]' % sf['id'], timeout=8000)
            card4 = open_row(ps4, sf['id'])
            card4.locator('[data-role="travel-body"]').wait_for(timeout=8000)
            det4 = card4.inner_text()
            check('2 晚 × 上限 1,200＝2,400，發票 3,000，核給 2,400' in det4 and '住宿事由：連續出差，已向測試主管提報' in det4 and '住宿 2 晚' in det4, '★簽核人明細：住宿 2 晚、算式、住宿事由：%s' % det4.replace('\n', ' ')[:300])
            check(card4.locator('[data-role="travel-stay-total"]').count() == 1 and '交通、停車與住宿' in det4 and '住宿每晚 1,200' in det4, '簽核人明細：小計有「住宿」、費率列帶住宿每晚上限')
            check(card4.locator('[data-flag="cap_cut"]').count() >= 1, '簽核人明細：發票超過上限的旗標')
            check(overflow(ps4) <= 375, '★375 寬：簽核人明細沒有橫向捲軸（scrollWidth %d）' % overflow(ps4))
            shot(ps4, 'stay-375-sign-detail')
            cs4.close()

            # (f) 匯款清單：簽完進待出帳後，清單上的金額含住宿；明細看得到住宿
            sf['status'] = 'handling'
            cs5 = browser.new_context(viewport={'width': 375, 'height': 900})
            ps5 = cs5.new_page()
            mock.install_travel(ps5)
            login(ps5, base, 'admin')
            ps5.wait_for_selector('[data-role="m-todo"], [data-role="module-card"]', timeout=10000)
            ps5.evaluate("location.hash = '#/remit/list'")
            ps5.wait_for_selector('[data-role="remit-row"]', timeout=10000)
            rtxt = ps5.locator('[data-role="remit-row"]').first.inner_text()
            check('2,400' in rtxt and '差旅餐費' in rtxt, '★匯款清單：差旅單金額 2,400（含住宿）：%s' % rtxt.replace('\n', ' '))
            # 2026-12-23 匯款清單改外觀：手機一列不放按鈕，點進去（底部面板）才有「明細」
            ps5.locator('[data-role="remit-row"] td.c-main').first.click()
            ps5.wait_for_selector('.dialog [data-role="remit-panel"]', timeout=8000)
            ps5.locator('.dialog-actions .btn', has_text='明細').click()
            ps5.wait_for_selector('.dialog [data-role="detail-body"]', timeout=8000)
            dtxt = ps5.inner_text('.dialog')
            check('住宿' in dtxt and '2,400' in dtxt, '匯款清單「明細」：看得到住宿與 2,400：%s' % dtxt.replace('\n', ' ')[:200])
            check(overflow(ps5) <= 375, '★375 寬：匯款清單沒有橫向捲軸（scrollWidth %d）' % overflow(ps5))
            shot(ps5, 'stay-375-remit-detail')
            ps5.locator('.dialog-actions .btn', has_text='關閉').click()
            ps5.wait_for_timeout(300)
            shot(ps5, 'stay-375-remit-list')
            cs5.close()
            sf['status'] = 'signing'
            mock.stay_on = False

            # ── ⑥ 管理者：差旅設定 ────────────────────────────────
            c5 = browser.new_context(viewport={'width': 1280, 'height': 900})
            pa = c5.new_page()
            mock.install_travel(pa)
            login(pa, base, 'admin')
            pa.wait_for_selector('[data-role="module-card"][data-module="approvals"]', timeout=10000)
            pa.click('[data-nav="approvals"]')
            pa.wait_for_selector('[data-role="view-nav"] .nav-item')
            tabs = [t.strip() for t in pa.locator('[data-role="view-nav"] .nav-item').all_inner_texts()]
            check(tabs == ['送單', '我的單', '待我簽', '待我辦', '全部單據', '核決權限', '差旅設定'], '★管理者看得到「差旅設定」（核決權限旁）：%s' % tabs)
            pa.locator('[data-role="view-nav"] .nav-item', has_text='差旅設定').first.click()
            pa.wait_for_selector('#tc-rate')
            check(pa.input_value('#tc-rate') == '4.5' and pa.input_value('#tc-park') == '240' and pa.input_value('#tc-meal') == '100' and pa.input_value('#tc-minh') == '6' and pa.input_value('#tc-dl') == '30', '設定頁帶入後端的值（費率 4.5）')
            check('光復' in pa.input_value('#tc-keys') and '總部' in pa.input_value('#tc-keys'), '關鍵字一行一個')
            shot(pa, 'tcfg-1280')
            pa.fill('#tc-rate', '4.555')
            pa.click('[data-act="save"]')
            check('費率' in pa.inner_text('[data-role="tcfg-msg"]') and not calls_exist(mock, 'apvTravelCfgSave'), '費率 3 位小數：前端擋、沒打後端')
            pa.fill('#tc-rate', '5')
            pa.click('[data-act="save"]')
            pa.wait_for_selector('[data-role="tcfg-diff"]')
            check('每公里費率：4.5 元 → 5 元' in pa.inner_text('[data-role="tcfg-diff"]'), '儲存前列出改了什麼')
            pa.locator('.dialog-actions .btn', has_text='確定儲存').click()
            pa.wait_for_function("() => document.querySelector('#tc-rate') && document.querySelector('#tc-rate').value === '5'", timeout=8000)
            sv = tcalls(mock, 'apvTravelCfgSave')[-1][1]
            check(sv['expected_ver'] == 1 and sv['cfg']['rate_c'] == 500 and sv['cfg']['nomeal_keys'] == ['光復', '總部'] and len(sv['cfg']['landmarks']) == 2, '★apvTravelCfgSave：帶 expected_ver、費率 rate_c=500：%s' % json.dumps(sv, ensure_ascii=False))
            check('第 2 版' in pa.inner_text('[data-role="tcfg-log"]'), '修改紀錄列出新的一版')
            # 住宿每晚上限（2026-12-14）
            check(pa.input_value('#tc-stay') == '1200', '★設定頁：住宿每晚上限預設 1200')
            pa.fill('#tc-stay', '100001')
            pa.click('[data-act="save"]')
            check('住宿每晚上限' in pa.inner_text('[data-role="tcfg-msg"]') and len(tcalls(mock, 'apvTravelCfgSave')) == 1, '住宿每晚上限超出 0～100000：前端擋、沒打後端')
            pa.fill('#tc-stay', '1500')
            pa.click('[data-act="save"]')
            pa.wait_for_selector('[data-role="tcfg-diff"]')
            check('住宿每晚上限：1200 → 1500' in pa.inner_text('[data-role="tcfg-diff"]'), '★儲存前列出「住宿每晚上限：1200 → 1500」')
            pa.locator('.dialog-actions .btn', has_text='確定儲存').click()
            pa.wait_for_function("() => document.querySelector('#tc-stay') && document.querySelector('#tc-stay').value === '1500'", timeout=8000)
            check(tcalls(mock, 'apvTravelCfgSave')[-1][1]['cfg']['stay_cap'] == 1500, '★apvTravelCfgSave 帶 stay_cap 1500')
            c5.close()

            # ── ⑦ 開車騎車的收據照片（選填，2026-12-30）──────────────
            c9 = browser.new_context(viewport={'width': 390, 'height': 900})
            p9 = c9.new_page()
            mock.install_travel(p9)
            open_submit(p9, base, mock)
            p9.wait_for_selector('[data-type="travel"]')
            p9.click('[data-type="travel"]')
            p9.wait_for_selector('[data-role="tv"]')
            p9.fill('#tv-from', D1)
            p9.fill('#tv-to', D1)
            p9.dispatch_event('#tv-from', 'change')
            p9.dispatch_event('#tv-to', 'change')
            p9.wait_for_selector('[data-role="tv-day"]')
            p9.click('[data-act="add-transit"]')
            d9 = item(p9, 0)
            check('收據照片（選填）' in d9.inner_text() and d9.locator('[data-role="photo-picker"] [data-act="add"]').inner_text() == '拍收據／選照片'
                  and d9.locator('[data-role="photo-picker"] [data-act="add-doc"]').is_visible(), '★開車明細看得到收據照片（選填）：拍照與選 PDF／HEIC 兩顆')
            place(d9, 'from', '總部')
            place(d9, 'to', '某廠商')
            d9.locator('[data-act="geo"]').click()
            d9.locator('[data-role="geo-state"]:has-text("地圖找到")').wait_for(timeout=8000)
            wait_quote(p9)
            no_photo = total_text(p9)
            check(p9.locator('[data-role="send-btn"]').is_enabled(), '★開車沒附照片照樣能送')
            d9.locator('[data-role="photo-file"]').set_input_files({'name': 'd.jpg', 'mimeType': 'image/jpeg', 'buffer': photo(41)})
            d9.locator('[data-role="photo-picker"] img').wait_for(timeout=8000)
            wait_quote(p9)
            check(total_text(p9) == no_photo, '★附了照片合計不變：%s／%s' % (no_photo, total_text(p9)))
            d9.locator('[data-role="photo-picker"]').evaluate('e => { e.dataset.mark = "1"; }')
            place(d9, 'from', '台北辦公室')
            d9 = item(p9, 0)
            check(d9.locator('[data-role="photo-picker"][data-mark="1"] img').count() == 1 and d9.locator('[data-role="photo-picker"]').count() == 1, '★換起點重畫欄位：沿用同一個挑選器、照片還在')
            d9.locator('[data-act="geo"]').click()
            d9.locator('[data-role="geo-state"]:has-text("地圖找到")').wait_for(timeout=8000)
            wait_quote(p9)
            check(p9.locator('[data-role="send-btn"]').is_enabled() and overflow(p9) <= 390, '附了照片可送出、390 寬沒有橫向捲動')
            shot(p9, 'drive-receipt-390')
            p9.click('[data-act="send"]')
            p9.wait_for_selector('.dialog-actions')
            p9.locator('.dialog-actions .btn', has_text='確定送出').click()
            p9.wait_for_selector('[data-role="apv-card"]', timeout=8000)
            s9 = calls(mock, 'apvSubmit')[-1][1]
            d0 = s9['body']['items'][0]
            check(d0['k'] == 'drive' and d0.get('file') and s9['files'] == [d0['file']], '★送出的 payload 帶開車收據 file：%s' % json.dumps({'files': s9['files'], 'item': d0}, ensure_ascii=False))
            # 切換種類照舊清照片（開車 → 台鐵）
            p9.evaluate("location.hash = '#/approvals/submit'")
            p9.wait_for_selector('[data-type="travel"]')
            p9.click('[data-type="travel"]')
            p9.wait_for_selector('[data-role="tv"]')
            p9.click('[data-act="add-transit"]')
            x9 = item(p9, p9.locator('[data-role="tv-item"]').count() - 1)
            x9.locator('[data-role="photo-file"]').set_input_files({'name': 'e.jpg', 'mimeType': 'image/jpeg', 'buffer': photo(42)})
            x9.locator('[data-role="photo-picker"] img').wait_for(timeout=8000)
            x9.locator('[data-f="tmode"]').select_option('tra')
            x9 = item(p9, p9.locator('[data-role="tv-item"]').count() - 1)
            check(x9.locator('[data-role="photo-picker"] img').count() == 0 and x9.locator('[data-role="photo-picker"] [data-act="add"]').inner_text() == '拍票根／選照片', '切換種類（開車→台鐵）清照片、按鈕文字換回票根')
            c9.close()

            # ── ⑧ 照片上傳中重畫欄位：畫面顯示幾張，送出的 payload 就帶幾張（2026-12-31）────
            stale_upload(browser, base, mock)

            check(not mock.leaked,'沒有請求漏出 mock：%s' % mock.leaked)
            browser.close()
    finally:
        httpd.shutdown()
    finish()


def calls_exist(mock, action):
    return bool(tcalls(mock, action))


def geo_ok(mock):
    return bool(mock.geo_calls) and set(mock.geo_calls[0].keys()) == {'token', 'from', 'to'}


def body_has(mock, fn):
    return any(fn(c[1]['body']) for c in mock.tcalls if c[0] == 'apvTravelQuote')


if __name__ == '__main__':
    main()
