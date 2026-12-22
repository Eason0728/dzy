#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""「我的資料」改外觀（個人資料、我的單位、單位通訊錄、待審核、打卡對照）假資料預覽＋截圖＋橫向捲動量測（2026-12-22）。
全程 mock、人名電話地址全是虛構；只綁 127.0.0.1，page.route 擋掉所有外網（導出去的請求會被記下來，有就 FAIL）。

用法：
  本機預覽（自己點，要在有螢幕的電腦上跑）：
    python3 test/e2e/shots_me_ui.py --serve [埠] [--headless] [--user DZY102] [--page team]
      → 開一個瀏覽器視窗、已用假帳號登入，網址印在終端機；關掉視窗（或 Ctrl-C）就結束。縮到 860px 以下看手機版。
        假後端是這個瀏覽器視窗自己攔截的，把網址貼到別的瀏覽器登不進去。--headless＝不開視窗，只確認起得來。
      示範帳號（--user）：DZY100 一般同仁｜DZY101 有兼任與多來源權限的主管｜DZY102 門市店長（我的單位 14 人）
        DZY103 只有「可新增同仁」例外（我的單位上面有自行申請待審區）｜DZY104 兼任兩家店長（門市切換）
        DZY105 店長但沒有待審核｜DZY106 店長、單位 86 人｜DZY107 品牌辦公室主管（看不到生日地址、有我的區域）
      --page：profile｜team｜unit｜review｜clock（預設 team；DZY100/101 預設 profile）。
  「⋯」選單點得到檢查（2026-12-22 加）：
    python3 test/e2e/shots_me_ui.py --menu-check [埠]
      → 我的單位 14 人（DZY102）、86 人（DZY106）名單的第一列與最後一列，在 1384／390／320 × 字體 1／3，
        打開「⋯」後對每個選單項目用 document.elementFromPoint(項目中心) 確認點到的是該項目本身（不是底部分頁列、提示訊息或別的元素），
        任一不是就 FAIL、結束碼 1。
  截圖＋量橫捲：
    python3 test/e2e/shots_me_ui.py <輸出資料夾> [埠] [--only 關鍵字,關鍵字]
      → 每個情境 × 寬度 1384、390、320 各拍一張，量 scrollWidth <= innerWidth，結果寫 <輸出資料夾>/橫捲量測.txt；
        有一張超過就印 FAIL、結束碼 1。
埠只用 9391–9394。
"""
import json
import os
import re
import socket
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import USERS, MockBackend, login, start_server

from playwright.sync_api import sync_playwright

WIDTHS = [1384, 390, 320]
EXTERNAL = re.compile(r'^https?://(?!127\.0\.0\.1)')

ORG = {
    'brands': [{'code': 'mzt', 'name': '墨竹亭'}, {'code': 'mala', 'name': '小辛辣'}, {'code': 'dzy', 'name': '鼎兆元總部'}, {'code': 'ck', 'name': '中央工廠'}],
    'units': [{'code': 'mala-gf', 'name': '小辛辣 新竹光復', 'parent': 'mala', 'ladder': 'store'},
              {'code': 'mala-ml', 'name': '小辛辣 台中美村', 'parent': 'mala', 'ladder': 'store'},
              {'code': 'mzt-js', 'name': '墨竹亭 新竹金山', 'parent': 'mzt', 'ladder': 'store'},
              {'code': 'ck', 'name': '中央工廠', 'parent': 'ck', 'ladder': 'store'},
              {'code': 'mala-of', 'name': '小辛辣 品牌辦公室', 'parent': 'mala', 'ladder': 'office'},
              {'code': 'dzy-hq', 'name': '鼎兆元總部', 'parent': 'dzy', 'ladder': 'hq'}],
    'depts': [{'code': 'fin', 'name': '財務部', 'parent': 'dzy-hq'}, {'code': 'hr', 'name': '人資部', 'parent': 'dzy-hq'}, {'code': 'mgmt', 'name': '管理部', 'parent': 'dzy-hq'}],
    'titles': [{'code': 'pt', 'name': '計時同仁', 'parent': 'store', 'rank': 1}, {'code': 'ft', 'name': '正職同仁', 'parent': 'store', 'rank': 2},
               {'code': 'sm', 'name': '店長', 'parent': 'store', 'rank': 3}, {'code': 'sv', 'name': '督導', 'parent': 'office', 'rank': 2},
               {'code': 'hs', 'name': '部門同仁', 'parent': 'hq', 'rank': 1}, {'code': 'hm', 'name': '總監', 'parent': 'hq', 'rank': 3}],
}
UNIT_NAME = {u['code']: u['name'] for u in ORG['units']}
TITLE_NAME = {t['code']: t['name'] for t in ORG['titles']}
DEPT_NAME = {d['code']: d['name'] for d in ORG['depts']}
BRAND_OF = {u['code']: u['parent'] for u in ORG['units']}
BRAND_NAME = {b['code']: b['name'] for b in ORG['brands']}

PERMS = {
    'DZY100': ['platform.self'],
    'DZY101': ['platform.self', 'platform.review', 'platform.staff'],
    'DZY102': ['platform.self', 'platform.review', 'platform.unitstaff'],
    'DZY103': ['platform.self', 'platform.unitstaff'],
    'DZY104': ['platform.self', 'platform.review', 'platform.unitstaff'],
    'DZY105': ['platform.self', 'platform.review', 'platform.unitstaff'],
    'DZY106': ['platform.self', 'platform.review', 'platform.unitstaff'],
    'DZY107': ['platform.self', 'platform.review'],
}
NAMES = {'DZY100': '示範同仁甲', 'DZY101': '示範總監乙', 'DZY102': '示範店長丙', 'DZY103': '示範正職丁', 'DZY104': '示範店長戊',
         'DZY105': '示範店長己', 'DZY106': '示範店長庚', 'DZY107': '示範督導辛'}
for _k, _p in PERMS.items():
    USERS[_k] = {'password': 'pw-' + _k, 'perms': _p, 'user': {'id': 'u-' + _k, 'name': NAMES[_k], 'role': 'staff', 'node': ''}}

PROFILES = {
    'DZY100': dict(unit='mala-gf', title='ft', dept='', birthday='1995-05-05', phone='0900000100', address='示範市示範路 100 號', status='active'),
    'DZY101': dict(unit='dzy-hq', title='hm', dept='mgmt', birthday='1980-01-01', phone='0900000101', address='示範市示範路 101 號', status='active',
                   extra_dept_names=['財務部', '人資部'], extra_titles=['hs', 'hm']),
    'DZY102': dict(unit='mala-gf', title='sm', dept='', birthday='1988-08-08', phone='0900000102', address='示範市示範路 102 號', status='active'),
    'DZY103': dict(unit='mala-gf', title='ft', dept='', birthday='1992-02-02', phone='0900000103', address='示範市示範路 103 號', status='active'),
    'DZY104': dict(unit='mala-gf', title='sm', dept='', birthday='1989-09-09', phone='0900000104', address='示範市示範路 104 號', status='active'),
    'DZY105': dict(unit='mzt-js', title='sm', dept='', birthday='1990-10-10', phone='0900000105', address='示範市示範路 105 號', status='active'),
    'DZY106': dict(unit='mala-ml', title='sm', dept='', birthday='1991-11-11', phone='0900000106', address='示範市示範路 106 號', status='active'),
    'DZY107': dict(unit='mala-of', title='sv', dept='', birthday='1985-05-15', phone='0900000107', address='示範市示範路 107 號', status='active'),
}
# 我能用的功能（myPerms）：一般同仁一項、主管多來源
MY_PERMS = {
    'DZY100': {'items': [{'perm': 'dorm.read', 'source': 'exception', 'until': '2027-01-31', 'name_zh': '看宿舍清單'}], 'audit_scope': 'none'},
    'DZY101': {'items': [
        {'perm': 'platform.review', 'source': 'title'}, {'perm': 'platform.review', 'source': 'acting'},
        {'perm': 'audit.read.brand', 'source': 'title', 'name_zh': '看品牌稽核'}, {'perm': 'audit.write', 'source': 'implied'},
        {'perm': 'platform.staff', 'source': 'dept'}, {'perm': 'platform.att', 'source': 'dept', 'name_zh': '考勤管理'},
        {'perm': 'platform.sched', 'source': 'exception', 'until': '2027-03-31', 'name_zh': '排班管理'},
        {'perm': 'cashbook.write', 'source': 'fin', 'via': 'extra', 'name_zh': '收支管理'}, {'perm': 'transfer.write', 'source': 'fin', 'name_zh': '調撥管理'},
        {'perm': 'platform.remit', 'source': 'fin', 'name_zh': '匯款清單'}, {'perm': 'platform.storeops', 'source': 'title', 'name_zh': '門市營運'},
        {'perm': 'dorm.read', 'source': 'role', 'name_zh': '看宿舍清單'}, {'perm': 'dorm.write', 'source': 'exception', 'name_zh': '宿舍建約點交'},
        {'perm': 'platform.bulletin', 'source': 'title'}], 'audit_scope': ['mala-gf', 'mala-ml', 'mzt-js']},
}
for _k in ('DZY102', 'DZY104', 'DZY105', 'DZY106'):
    MY_PERMS[_k] = {'items': [{'perm': 'platform.review', 'source': 'title'}, {'perm': 'platform.unitstaff', 'source': 'title'},
                              {'perm': 'audit.read.own', 'source': 'title'}, {'perm': 'platform.att', 'source': 'title', 'name_zh': '考勤管理'}], 'audit_scope': ['mala-gf']}
MY_PERMS['DZY104']['items'].append({'perm': 'platform.review', 'source': 'acting'})
MY_PERMS['DZY103'] = {'items': [{'perm': 'platform.unitstaff', 'source': 'exception', 'until': '', 'name_zh': '我的單位'}], 'audit_scope': 'none'}
MY_PERMS['DZY107'] = {'items': [{'perm': 'platform.review', 'source': 'title'}, {'perm': 'audit.read.brand', 'source': 'title', 'name_zh': '看品牌稽核'}], 'audit_scope': ['mala-gf', 'mala-ml']}

SURNAMES = '甲乙丙丁戊己庚辛壬癸'


def person(n, name, unit, title, status='active', **kw):
    r = {'emp_no': 'DZY%03d' % n, 'name': name, 'status': status, 'unit': unit, 'unit_name': UNIT_NAME[unit], 'title': title, 'title_name': TITLE_NAME[title],
         'hire_date': '2025-0%d-01' % (1 + n % 9), 'last_day': '', 'can_cancel_leave': False, 'clocks': [], 'clock_total': 0, 'clock_stopped': 0,
         'clock_job': None, 'is_self': False, 'name_diff': False, 'unit_empty': False, 'no_home': False}
    r.update(kw)
    return r


def clk(store, name, eid, role='home', active=True):
    return {'store_code': store, 'store_name': name, 'emp_id': eid, 'role': role, 'roster_active': active}


def team_small(unit='mala-gf'):
    """門市店長看的單位名單：14 人，有未開通／待確認／已退回／離職中／已停用"""
    t = [person(102, '示範店長丙', unit, 'sm', is_self=True, clocks=[clk('malagf', '小辛辣光復', 'G02')], clock_total=1),
         person(110, '示範正職一', unit, 'ft', clocks=[clk('malagf', '小辛辣光復', 'G10')], clock_total=1),
         person(111, '示範計時二', unit, 'pt', status='unclaimed', clocks=[clk('malagf', '小辛辣光復', 'G11')], clock_total=1),
         person(112, '示範計時三', unit, 'pt', clocks=[clk('malagf', '小辛辣光復', 'G12')], clock_total=1),
         person(113, '示範正職四', unit, 'ft', status='pending', clocks=[clk('malagf', '小辛辣光復', 'G13')], clock_total=1),
         person(114, '示範計時五', unit, 'pt', last_day='2026-12-31', can_cancel_leave=True, clocks=[clk('malagf', '小辛辣光復', 'G14')], clock_total=1),
         person(115, '示範計時六', unit, 'pt', status='rejected'),
         person(116, '示範計時七', unit, 'pt', clocks=[clk('malagf', '小辛辣光復', 'G16')], clock_total=1),
         person(117, '示範正職八', unit, 'ft', clocks=[clk('malagf', '小辛辣光復', 'G17'), clk('malaml', '小辛辣美村', 'M17', 'support')], clock_total=2),
         person(118, '示範計時九', unit, 'pt', status='unclaimed'),
         person(119, '示範計時十', unit, 'pt', clocks=[clk('malagf', '小辛辣光復', 'G19')], clock_total=1),
         person(120, '示範計時十一', unit, 'pt', status='disabled', last_day='2026-11-30', clocks=[clk('malagf', '小辛辣光復', 'G20', 'home', False)], clock_total=1, clock_stopped=1),
         person(121, '示範計時十二', unit, 'pt', status='disabled', last_day='2026-10-15'),
         person(122, '示範計時十三', unit, 'pt', clocks=[clk('malagf', '小辛辣光復', 'G22')], clock_total=1)]
    return t


def team_big(unit='mala-ml', n=86):
    out = [person(106, '示範店長庚', unit, 'sm', is_self=True)]
    for i in range(n - 1):
        out.append(person(200 + i, '示範同仁%s%02d' % (SURNAMES[i % 10], i), unit, ['pt', 'ft', 'pt', 'pt'][i % 4],
                          status='unclaimed' if i == 7 else ('disabled' if i in (30, 55, 70) else 'active'),
                          last_day='2027-01-15' if i == 12 else '', clocks=[clk('malaml', '小辛辣美村', 'M%02d' % i)], clock_total=1))
    return out


def team_other(unit, base_n):
    return [person(base_n + i, '示範美村同仁%d' % i, unit, ['sm', 'ft', 'pt'][i % 3]) for i in range(6)]


def profile_obj(who):
    d = PROFILES[who]
    o = {'emp_no': who, 'name': NAMES[who], 'status': d['status'], 'phone': d['phone'], 'birthday': d['birthday'], 'address': d['address'],
         'reject_reason': '', 'claimed_at': '', 'brand': BRAND_OF[d['unit']], 'unit': d['unit'], 'dept': d['dept'], 'title': d['title'],
         'brand_name': BRAND_NAME[BRAND_OF[d['unit']]], 'unit_name': UNIT_NAME[d['unit']], 'dept_name': DEPT_NAME.get(d['dept'], ''), 'title_name': TITLE_NAME[d['title']],
         'extra_depts': ['x'] * len(d.get('extra_dept_names', [])), 'extra_dept_names': d.get('extra_dept_names', []), 'extra_titles': d.get('extra_titles', []),
         'has_pending_change': False, 'flags': []}
    for f in ('brand', 'unit', 'dept', 'title'):
        o['p_' + f] = ''
        o['p_' + f + '_name'] = ''
    # 品牌名已經在單位名裡（小辛辣 新竹光復）就不重複
    if o['brand_name'] and o['unit_name'].startswith(o['brand_name']):
        o['brand_name'] = ''
    return o


class M(MockBackend):
    ORG = ORG

    def __init__(self, base_url):
        super().__init__(base_url)
        self.staff = []
        self.me_calls = []      # (who, action, payload)：「我的資料」相關請求流水帳（改版前後比對用）
        self.applies = [
            {'apply_id': 'AP001', 'name': '示範新進一', 'unit': 'mala-gf', 'unit_name': '小辛辣 新竹光復', 'dept_name': '', 'title': 'pt', 'title_name': '計時同仁', 'phone': '0900000301', 'created_at': '2026-12-22 09:10:00'},
            {'apply_id': 'AP002', 'name': '示範新進二', 'unit': 'mala-gf', 'unit_name': '小辛辣 新竹光復', 'dept_name': '', 'title': 'ft', 'title_name': '正職同仁', 'phone': '0900000302', 'created_at': '2026-12-21 17:40:00'}]
        self.claims = [
            {'emp_no': 'DZY131', 'name': '示範認領甲', 'birthday': '1999-09-09', 'phone': '0900000311', 'address': '示範市示範路 131 號', 'claimed_at': '2026-12-22 08:40:00',
             'brand': 'mala', 'unit': 'mala-gf', 'dept': '', 'title': 'pt', 'brand_name': '小辛辣', 'unit_name': '小辛辣 新竹光復', 'dept_name': '', 'title_name': '計時同仁'},
            {'emp_no': 'DZY132', 'name': '示範認領乙', 'birthday': '2000-01-20', 'phone': '0900000312', 'address': '示範市示範路 132 號', 'claimed_at': '2026-12-21 20:05:00',
             'brand': 'mala', 'unit': 'mala-gf', 'dept': '', 'title': 'ft', 'brand_name': '小辛辣', 'unit_name': '小辛辣 新竹光復', 'dept_name': '', 'title_name': '正職同仁'}]
        self.maps = [
            {'emp_no': 'DZY116', 'name': '示範計時七', 'unit': 'mala-gf', 'unit_name': '小辛辣 新竹光復', 'store_code': 'malagf', 'store_name': '小辛辣光復', 'emp_id': 'G16', 'role': 'home',
             'state': 'suggested', 'source': 'name_match', 'roster_active': True, 'last_punch': '2026-12-21 18:02'},
            {'emp_no': 'DZY112', 'name': '示範計時三', 'unit': 'mala-gf', 'unit_name': '小辛辣 新竹光復', 'store_code': 'malagf', 'store_name': '小辛辣光復', 'emp_id': 'G12', 'role': 'home',
             'state': 'suggested', 'source': 'name_match', 'roster_active': True, 'last_punch': ''},
            {'emp_no': 'DZY117', 'name': '示範正職八', 'unit': 'mala-gf', 'unit_name': '小辛辣 新竹光復', 'store_code': 'malaml', 'store_name': '小辛辣美村', 'emp_id': 'M17', 'role': 'support',
             'state': 'suggested', 'source': 'name_match', 'roster_active': True, 'last_punch': '2026-12-18 12:30'}]
        self.empty_review = set()
        self.unit_people = {}
        self.regions = {}

    # ---- 單位名單：依登入的人給 ----
    def _team(self, who, payload):
        if who == 'DZY101':   # 總部：看全部單位（後端回 unit＝空），有人沒打卡主店、有已停用的人可復職
            ppl = team_small() + team_other('mala-ml', 300) + team_other('mzt-js', 400)
            for x in ppl:
                if x['emp_no'] == 'DZY122':
                    x['no_home'] = True
            return {'people': ppl, 'unit': '', 'unit_name': '', 'units': []}
        if who == 'DZY106':
            return {'people': team_big(), 'unit': 'mala-ml', 'unit_name': UNIT_NAME['mala-ml'], 'units': []}
        if who == 'DZY104':
            unit = payload.get('unit') or 'mala-gf'
            ppl = team_small(unit) if unit == 'mala-gf' else team_other(unit, 300)
            return {'people': ppl, 'unit': unit, 'unit_name': UNIT_NAME[unit], 'units': [{'code': 'mala-gf', 'name': UNIT_NAME['mala-gf']}, {'code': 'mala-ml', 'name': UNIT_NAME['mala-ml']}]}
        if who == 'DZY105':
            return {'people': [person(105, '示範店長己', 'mzt-js', 'sm', is_self=True)] + team_other('mzt-js', 400)[:5], 'unit': 'mzt-js', 'unit_name': UNIT_NAME['mzt-js'], 'units': []}
        ppl = team_small()
        if who == 'DZY103':
            ppl = [p for p in ppl if p['emp_no'] != 'DZY102'] + [person(103, '示範正職丁', 'mala-gf', 'ft', is_self=True)]
        return {'people': ppl, 'unit': 'mala-gf', 'unit_name': UNIT_NAME['mala-gf'], 'units': []}

    def staff_action(self, action, body):
        p = body.get('payload') or {}
        who = (body.get('token') or '').replace('e2e-token-', '')
        if who in PROFILES:
            if action not in ('orgOptions',):
                self.me_calls.append((who, action, p))
            if action == 'myProfile':
                return {'ok': True, 'data': profile_obj(who)}
            if action == 'saveMyProfile':
                o = profile_obj(who)
                o['phone'] = p.get('phone', o['phone'])
                o['address'] = p.get('address', o['address'])
                PROFILES[who]['phone'], PROFILES[who]['address'] = o['phone'], o['address']
                return {'ok': True, 'data': o}
            if action == 'myPerms':
                d = MY_PERMS.get(who) or {'items': [], 'audit_scope': 'none'}
                return {'ok': True, 'data': dict(d, enabled=True)}
            if action == 'staffUnitList':
                return {'ok': True, 'data': self._team(who, p)}
            if action == 'clockAlerts':
                return {'ok': True, 'data': {'outbox_failed': [], 'counts': {}, 'pending_confirm': {'count': 0, 'items': []}, 'needs_hq_count': 0}}
            if action == 'myUnit':
                if who == 'DZY107':
                    ppl = [{'emp_no': 'DZY%03d' % (140 + i), 'name': '示範辦公室同仁%s' % SURNAMES[i], 'title': 'sv', 'title_name': '督導', 'phone': '09000004%02d' % i} for i in range(5)]
                    regs = [{'code': 'r-1', 'name': '北區', 'stores': [
                        {'unit': 'mala-gf', 'unit_name': '小辛辣 新竹光復', 'people': [{'emp_no': 'DZY%03d' % (150 + i), 'name': '示範光復同仁%s' % SURNAMES[i], 'title': 'pt', 'title_name': ['店長', '正職同仁', '計時同仁'][i % 3], 'phone': '' if i == 2 else '09000005%02d' % i} for i in range(4)]},
                        {'unit': 'mala-ml', 'unit_name': '小辛辣 台中美村', 'people': [{'emp_no': 'DZY%03d' % (160 + i), 'name': '示範美村同仁%02d' % i, 'title': 'pt', 'title_name': '計時同仁', 'phone': '09000006%02d' % i} for i in range(32)]}]},
                        {'code': 'r-2', 'name': '南區', 'stores': []}]
                    return {'ok': True, 'data': {'unit_name': '小辛辣 品牌辦公室', 'private': False, 'people': ppl, 'regions': regs}}
                ppl = [dict(emp_no=x['emp_no'], name=x['name'], title=x['title'], title_name=x['title_name'], phone='' if x['emp_no'] == 'DZY116' else '09000002%02d' % (int(x['emp_no'][3:]) - 100),
                            birthday='' if x['emp_no'] == 'DZY118' else '199%d-0%d-1%d' % (int(x['emp_no'][3:]) % 10, 1 + int(x['emp_no'][3:]) % 9, int(x['emp_no'][3:]) % 9),
                            address='' if x['emp_no'] == 'DZY118' else '示範市示範路 %s 號之 %d' % (x['emp_no'][3:], 5)) for x in team_small() if x['status'] == 'active']
                return {'ok': True, 'data': {'unit_name': UNIT_NAME['mala-gf'], 'private': True, 'people': ppl}}
            if action == 'unitPending':
                if who in ('DZY105',):
                    return {'ok': True, 'data': {'people': [], 'applies': [], 'scope_name': UNIT_NAME['mzt-js'], 'all_units': False}}
                if who == 'DZY103':
                    return {'ok': True, 'data': {'people': [], 'applies': list(self.applies), 'scope_name': UNIT_NAME['mala-gf'], 'all_units': False}}
                return {'ok': True, 'data': {'people': list(self.claims), 'applies': list(self.applies), 'scope_name': UNIT_NAME['mala-gf'], 'all_units': False}}
            if action == 'clockMapList':
                rows = list(self.maps)
                return {'ok': True, 'data': {'suggested': [r for r in rows if r['state'] == 'suggested'], 'confirmed': [], 'needs_hq': [], 'candidates': [], 'confirmed_count': 0, 'built_at': ''}}
            if action in ('unitApprove', 'unitReject', 'applyApprove', 'applyReject', 'clockMapDecide', 'staffLeave', 'staffLeaveCancel', 'staffRename', 'clockAddHome', 'staffReinstate', 'clockSetHome'):
                if action == 'applyApprove':
                    return {'ok': True, 'data': {'emp_no': 'DZY190'}}
                if action == 'staffRename':
                    return {'ok': True, 'data': {'name': p.get('name'), 'clock_stores_to_fix': []}}
                if action == 'staffReinstate' and p.get('preview'):
                    return {'ok': True, 'data': {'maps': []}}
                if action == 'staffLeave':
                    return {'ok': True, 'data': {'last_day': p.get('last_day')}}
                return {'ok': True, 'data': {}}
            if action == 'clockLink':
                return {'ok': True, 'data': {'job_id': 'J1', 'store_code': 'malagf'}}
            if action == 'clockJobStatus':
                return {'ok': True, 'data': {'job_id': p.get('job_id'), 'state': 'done', 'emp_id': 'G99', 'store_code': 'malagf', 'link_key': 'KEY-DEMO-0001'}}
            if action == 'staffCreateByUnit':
                return {'ok': True, 'data': {'emp_no': 'DZY199', 'job_id': 'J2', 'store_code': 'malagf'}}
            if action == 'changePassword':
                return {'ok': True, 'data': {'token': 'e2e-token-' + who}}
        return super().staff_action(action, body)


def prepare(context, page, mock):
    """擋外網（只放行 127.0.0.1）、裝假後端。Playwright 後註冊的 route 先比對，所以擋外網的先裝。"""
    blocked = []

    def gate(route):
        blocked.append(route.request.url)
        route.abort()
    page.route(EXTERNAL, gate)
    mock.install(page)
    return blocked


def free_port(preferred):
    want = [preferred] + [p for p in range(9391, 9395) if p != preferred]
    for p in want:
        if not 9391 <= p <= 9394:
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
    raise SystemExit('9391–9394 都被佔住了')


# ---------------- 截圖情境 ----------------
def goto(page, base, hash_, wait):
    page.goto(base + '/index.html?ui=new#' + hash_)
    page.wait_for_selector(wait, state='attached', timeout=15000)
    page.wait_for_timeout(500)


def click_first_dots(page, w):
    page.locator('[data-act="row-menu"]').first.click()
    page.wait_for_selector('[data-role="team-menu"]')


def scenes():
    """每個情境：名稱、登入帳號、網址、等什麼出現、（可選）拍完全頁後再做的動作＋檔名後綴"""
    S = []

    def add(name, user, hash_, wait, extra=None):
        S.append({'name': name, 'user': user, 'hash': hash_, 'wait': wait, 'extra': extra or []})

    def open_edit(page, w):
        page.click('[data-act="edit-profile"]')
        page.wait_for_selector('[data-role="form"]:not([hidden])')
        return '修改表單展開'

    def open_pw(page, w):
        page.click('[data-act="change-password"]')
        page.wait_for_selector('#pw-old', timeout=8000)
        return '修改密碼'

    def pw_missing(page, w):
        # 把殼的兩顆改密碼按鈕都移掉再按「修改密碼」：要跳出說明去哪裡改的提示（2026-12-22 補測）
        page.evaluate("() => document.querySelectorAll('[data-nav=\"__password__\"], [data-m-act=\"password\"]').forEach((e) => e.remove())")
        page.click('[data-act="change-password"]')
        page.wait_for_selector('.toast-warn', timeout=5000)
        txt = page.inner_text('.toast-warn')
        need = ('左下角', '改密碼', '我', '修改密碼')
        if not all(k in txt for k in need) or page.locator('#pw-old').count():
            raise SystemExit('FAIL 找不到殼的改密碼按鈕時，提示沒說清楚去哪裡改，或不該開的對話框開了：%r' % txt)
        print('ok   寬%d 兩顆改密碼按鈕都不在：提示＝%s' % (w, txt))
        return '修改密碼_找不到按鈕的提示'

    def seg_click(seg):
        def f(page, w):
            page.click('[data-seg="%s"]' % seg)
            page.wait_for_selector('[data-role="team-row"], .c-none')
            return '標籤_' + seg
        return f

    def menu_open(page, w):
        click_first_dots(page, w)
        return '點開選單'

    def menu_open_last(page, w):
        # 捲到最底、點最後一列的「⋯」：選單要整個在畫面裡、不被底部分頁列蓋住（這張只拍畫面上看得到的範圍，不拍全頁）
        page.evaluate('window.scrollTo(0, document.documentElement.scrollHeight)')
        page.wait_for_timeout(200)
        page.locator('[data-role="team-row"]').last.locator('[data-act="row-menu"]').click()
        page.wait_for_selector('[data-role="team-menu"]')
        return '點開最後一列選單'

    def switch_unit(page, w):
        page.select_option('[data-role="unit-switch"]', 'mala-ml')
        page.wait_for_selector('[data-role="team-row"][data-emp="DZY300"]')
        return '切到美村'

    def unit_open(page, w):
        page.locator('[data-role="unit-row"] summary').nth(1).click()
        page.wait_for_selector('details[open] [data-field="birthday"]')
        return '點開一列'

    def search(page, w):
        page.fill('[data-role="team-search"]', '示範同仁甲')
        page.wait_for_timeout(300)
        return '搜尋_示範同仁甲'

    add('個人資料_一般同仁', 'DZY100', '/me/profile', '[data-role="id-card"]', [('展開修改', open_edit), ('修改密碼', open_pw), ('改密碼提示', pw_missing)])
    add('個人資料_主管多來源', 'DZY101', '/me/profile', '[data-role="my-perm-group"]')
    add('我的單位_店長', 'DZY102', '/me/team', '[data-role="team-row"]', [('標籤', seg_click('unopened')), ('標籤', seg_click('left')), ('選單', menu_open), ('最後一列', lambda p, w: (p.keyboard.press('Escape'), p.click('[data-seg="work"]'), menu_open_last(p, w))[-1])])
    add('我的單位_86人', 'DZY106', '/me/team', '[data-role="team-row"]', [('搜尋', search), ('選單', menu_open), ('最後一列', lambda p, w: (p.keyboard.press('Escape'), p.fill('[data-role="team-search"]', ''), p.wait_for_timeout(300), menu_open_last(p, w))[-1])])
    add('我的單位_門市切換', 'DZY104', '/me/team', '[data-role="unit-switch"]', [('切換', switch_unit)])
    add('我的單位_可新增同仁加待審', 'DZY103', '/me/team', '[data-role="apply-section"]')
    add('單位通訊錄_看得到生日地址', 'DZY102', '/me/unit', '[data-role="unit-row"]', [('點開', unit_open)])
    add('單位通訊錄_看不到生日地址', 'DZY107', '/me/unit', '[data-role="region-row"]')
    add('待審核_有資料', 'DZY102', '/me/review', '[data-role="review-row"]')
    add('待審核_沒資料', 'DZY105', '/me/review', '[data-role="review-empty"]')
    add('打卡對照', 'DZY102', '/me/clock', '[data-role="cm-row"]')
    return S


def measure(page):
    return page.evaluate('() => [document.documentElement.scrollWidth, window.innerWidth]')


def shoot(out, port, only=()):
    os.makedirs(out, exist_ok=True)
    httpd, base = start_server(port)
    lines, bad = [], 0
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for sc in scenes():
            if only and not any(k in sc['name'] for k in only):
                continue
            mock = M(base)
            for w in WIDTHS:
                context = browser.new_context(viewport={'width': w, 'height': 900})
                page = context.new_page()
                blocked = prepare(context, page, mock)
                login(page, base, sc['user'], '?ui=new')
                page.wait_for_timeout(3500)   # 等「登入成功」的提示自己消失
                goto(page, base, sc['hash'], sc['wait'])
                shots = [(sc['name'], measure(page))]
                page.screenshot(path=os.path.join(out, '%s_%d.png' % (sc['name'], w)), full_page=True)
                for _lab, fn in sc['extra']:
                    label = fn(page, w)
                    page.wait_for_timeout(350)
                    page.screenshot(path=os.path.join(out, '%s_%s_%d.png' % (sc['name'], label, w)), full_page=not (label.endswith('最後一列選單') or '提示' in label))
                    shots.append((sc['name'] + '·' + label, measure(page)))
                    if label == '修改密碼':
                        page.keyboard.press('Escape')
                        page.wait_for_timeout(200)
                for name, (sw, iw) in shots:
                    ok = sw <= iw
                    if not ok:
                        bad += 1
                    lines.append('%s｜寬 %d｜scrollWidth=%d innerWidth=%d｜%s' % (name, w, sw, iw, '沒有橫向捲動' if ok else 'FAIL 有橫向捲動'))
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


# ---------------- 「⋯」選單點得到檢查 ----------------
MENU_HEIGHT = {1384: 900, 390: 844, 320: 568}   # 手機高度用常見機型：390x844、320x568（小螢幕）

MENU_PROBE = """() => {
  const menu = document.querySelector('[data-role="team-menu"]');
  if (!menu) return {err: 'no-menu'};
  let items = [...menu.querySelectorAll('.me-mi')];
  if (!items.length) items = [...menu.querySelectorAll('.me-mi-none')];   // 沒有動作的人：選單只有一句說明，也要看得到
  const vw = window.innerWidth, vh = window.innerHeight;
  const out = items.map((it) => {
    const r = it.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const inView = cx > 0 && cx < vw && cy > 0 && cy < vh;
    const hit = inView ? document.elementFromPoint(cx, cy) : null;
    const ok = !!hit && (hit === it || it.contains(hit));
    let who = '';
    if (!ok) {
      who = !inView ? '在視窗外' : (hit ? (hit.closest('.m-tabs') ? '底部分頁列' : hit.closest('[data-role="toast"], .toast') ? '提示訊息' : hit.tagName + '.' + String(hit.className).slice(0, 30)) : 'null');
    }
    return {act: it.getAttribute('data-act'), text: it.textContent.trim(), ok, who, top: Math.round(r.top), bottom: Math.round(r.bottom)};
  });
  const mr = menu.getBoundingClientRect();
  // 到職日要看得到：電腦版在列上（.c-hire），手機在點開的選單裡（.me-i-hire）
  const row = menu.closest('tr');
  const vis = (e) => !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
  const hireShown = vis(row && row.querySelector('.c-hire')) || vis(menu.querySelector('.me-i-hire'));
  return {hireShown, items: out, menuTop: Math.round(mr.top), menuBottom: Math.round(mr.bottom), vh, vw, sw: document.documentElement.scrollWidth};
}"""

BTN_PROBE = """b => { const e = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return !!e && !!e.closest('[data-act="row-menu"]'); }"""


def menu_check(port):
    httpd, base = start_server(port)
    total, bad = 0, 0
    # 最後一個欄位＝搜尋字：搜出只剩一位「動作最多」（改離職日、撤銷離職、顯示打卡連結、改名＝4 項）的同仁，名單只有一列、選單最長
    cases = [('DZY102', '14人', 'work', ''), ('DZY102', '14人已離職', 'left', ''), ('DZY106', '86人', 'work', ''), ('DZY102', '14人只剩一列', 'work', '示範計時五')]
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for user, label, seg, q in cases:
            for w in WIDTHS:
                for fz in (1, 3):
                    context = browser.new_context(viewport={'width': w, 'height': MENU_HEIGHT[w]})
                    page = context.new_page()
                    mock = M(base)
                    blocked = prepare(context, page, mock)
                    login(page, base, user, '?ui=new')
                    page.wait_for_timeout(3500)
                    page.evaluate("fz => document.documentElement.setAttribute('data-fz', String(fz))", fz)
                    goto(page, base, '/me/team', '[data-role="team-row"]')
                    if seg != 'work':
                        page.click('[data-seg="%s"]' % seg)
                        page.wait_for_selector('[data-role="team-row"]')
                    if q:
                        page.fill('[data-role="team-search"]', q)
                        page.wait_for_timeout(300)
                    n_rows = page.locator('[data-role="team-row"]').count()
                    for which in ('first', 'last'):
                        page.evaluate("w => window.scrollTo(0, w === 'last' ? document.documentElement.scrollHeight : 0)", which)
                        page.wait_for_timeout(200)
                        row = page.locator('[data-role="team-row"]').nth(0 if which == 'first' else n_rows - 1)
                        emp = row.get_attribute('data-emp')
                        btn = row.locator('[data-act="row-menu"]')
                        tag = '%s %s 寬%d fz%d %s %s' % (user, label, w, fz, which, emp)
                        total += 1
                        # 像使用者一樣：點得到那顆「⋯」才算（它被底部分頁列蓋住就是 FAIL）
                        if not page.evaluate(BTN_PROBE, btn.bounding_box()):
                            bad += 1
                            print('FAIL %s：「⋯」按鈕本身點不到' % tag)
                            continue
                        btn.click()
                        page.wait_for_selector('[data-role="team-menu"][data-emp="%s"]' % emp)
                        page.wait_for_timeout(250)
                        res = page.evaluate(MENU_PROBE)
                        total += 1
                        probs = [i for i in res.get('items', []) if not i['ok']]
                        if res.get('err') or not res['items'] or probs or res['sw'] > res['vw'] or not res['hireShown']:
                            bad += 1
                            why = res if (res.get('err') or not res['items']) else (('橫捲 %s>%s ' % (res['sw'], res['vw']) if res['sw'] > res['vw'] else '') + ('' if res['hireShown'] else '到職日在畫面上看不到；') + '；'.join('%s→%s' % (i['text'], i['who']) for i in probs))
                            print('FAIL %s：%s' % (tag, why))
                        else:
                            print('ok   %s：%d 個選項都點得到（選單 %d–%d／視窗高 %d）' % (tag, len(res['items']), res['menuTop'], res['menuBottom'], res['vh']))
                        page.keyboard.press('Escape')
                    if blocked or mock.leaked:
                        bad += 1
                        print('FAIL 有外網請求被擋或流出：%s %s' % (blocked[:3], mock.leaked[:3]))
                    context.close()
        browser.close()
    httpd.shutdown()
    print('統計：檢查 %d 項、FAIL %d 項 → %s' % (total, bad, '全過' if not bad else 'FAIL'))
    sys.exit(1 if bad else 0)


def serve(port, args):
    user = args[args.index('--user') + 1] if '--user' in args else 'DZY102'
    page_name = args[args.index('--page') + 1] if '--page' in args else ('profile' if user in ('DZY100', 'DZY101') else 'team')
    route = {'profile': '/me/profile', 'team': '/me/team', 'unit': '/me/unit', 'review': '/me/review', 'clock': '/me/clock'}.get(page_name, '/me/team')
    httpd, base = start_server(port)
    mock = M(base)
    headless = '--headless' in args
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=headless)
        context = browser.new_context(viewport={'width': 1384, 'height': 900})
        page = context.new_page()
        blocked = prepare(context, page, mock)
        login(page, base, user, '?ui=new')
        page.goto(base + '/index.html?ui=new#' + route)
        print('預覽網址（只有這個瀏覽器視窗連得上假資料，已用示範帳號 %s 登入）：%s/index.html?ui=new#%s' % (user, base, route))
        print('換帳號：--user DZY100｜101｜102｜103｜104｜105｜106｜107；假資料，縮到 860px 以下看手機版；關掉視窗就結束。')
        sys.stdout.flush()
        if headless:
            page.wait_for_selector('[data-role="view-content"]', state='attached', timeout=15000)
            page.wait_for_timeout(1500)
            print('headless 啟動檢查：頁面已載入、外網請求被擋 %d 個、流出 %d 個。' % (len(blocked), len(mock.leaked)))
        else:
            page.wait_for_event('close', timeout=0)
    httpd.shutdown()


if __name__ == '__main__':
    args = sys.argv[1:]
    nums = [a for a in args if a.isdigit()]
    if '--menu-check' in args:
        menu_check(free_port(int(nums[0]) if nums else 9391))
    elif '--serve' in args:
        serve(free_port(int(nums[0]) if nums else 9391), args)
    else:
        only = args[args.index('--only') + 1].split(',') if '--only' in args else []
        skip = {args[args.index('--only') + 1]} if '--only' in args else set()
        out = next((a for a in args if not a.startswith('--') and not a.isdigit() and a not in skip), None)
        if not out:
            raise SystemExit(__doc__)
        shoot(out, free_port(int(nums[0]) if nums else 9391), only)
