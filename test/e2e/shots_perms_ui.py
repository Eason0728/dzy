#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""權限設定改外觀（第 5 批，2026-12-22；12-23 加 375 寬、底列文字遮擋量測、兩個極端假資料：身分 46 個、個別例外 62 筆）假資料預覽＋截圖＋量測（橫向捲動、「⋯」選單與固定儲存列有沒有被蓋住）。
全程 mock、人名店名全是虛構（測試甲…、示範一店…），沒有真名；只綁 127.0.0.1，page.route 擋掉所有外網；假資料有「小幫手浮動鈕」（照正式環境：status 回 on）。

用法：
  本機預覽（自己點，要在有螢幕的電腦上跑）：
    python3 test/e2e/shots_perms_ui.py --serve [埠] [--headless] [--user admin|hrm|dir]
      → 開瀏覽器視窗、已用假帳號登入（admin＝系統管理員、hrm＝人資部總監、dir＝其他有「改權限對照表」的總監），網址印在終端機；關掉視窗就結束。
        縮到 860px 以下看手機版；假資料固定在 2026-12-22；改動只在記憶體。
  截圖＋量測：
    python3 test/e2e/shots_perms_ui.py <輸出資料夾> [埠] [--pages 關鍵字,關鍵字] [--old <改版前的程式樹根目錄>]
      → 每頁 × 1384、390、375、320 各拍一張，量 scrollWidth <= innerWidth；每個「⋯」選單的最後一列、每條固定儲存列，用 elementFromPoint 確認點得到
        （被手機底部分頁列／小幫手浮動鈕／視窗底蓋住就 FAIL）；<html data-fz=3>（最大字體）也再量一次。結果寫 <輸出資料夾>/量測.txt；有 FAIL 結束碼 1。
      --old：拍「改版前」的四個分頁（用舊程式樹，不量遮擋）。
埠只用 9376–9379。
"""
import copy
import json
import os
import socket
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import common  # noqa: E402

if '--old' in sys.argv:
    common.ROOT = os.path.abspath(sys.argv[sys.argv.index('--old') + 1])   # 要服務哪一棵程式樹（改版前＝git archive 出來的基準版）

from common import USERS, login, start_server  # noqa: E402
import e2e_t11_perms as T  # noqa: E402

from playwright.sync_api import sync_playwright  # noqa: E402

WIDTHS = [1384, 390, 375, 320]
PIN = '2026-12-22T10:00:00+08:00'
HR_EX = list(T.HR_EX)
AT_PREFIX = ('store.sm@', 'staff.add@', 'sched.admin@')   # 人資主管也能設的帶門市碼（後端 permAcExAuth_）

STAFF = [('DZY011', '測試甲'), ('DZY012', '測試乙'), ('DZY013', '測試丙'), ('DZY014', '測試丁'), ('DZY015', '測試戊'), ('DZY016', '測試己')]
UNITS = [('s1', '示範一店'), ('s2', '示範二店'), ('s3', '示範三店'), ('s4', '示範四店'), ('s5', '示範五店'), ('s6', '示範六店'), ('s7', '示範七店'), ('s8', '示範八店')]
STORE_MAP = {'s1': 'demo-a', 's2': 'demo-b', 's3': 'demo-c', 's4': 'demo-d', 's5': 'demo-e'}   # s6、s7、s8 還沒對照


def ex_item(i, emp, name, perm, mode, until, note, status='active', created='2026-12-01'):
    return {'ex_id': 'X%03d' % i, 'emp_no': emp, 'name': name, 'perm': perm, 'mode': mode, 'until': until, 'note': note,
            'active': status != 'revoked', 'status': status, 'created_at': created + ' 09:00:00', 'created_by': '示範管理者',
            'revoked_at': '', 'revoked_by': ''}


class PM(T.Mock11):
    """權限設定假後端：沿用 e2e_t11 的 Mock11（permMapGet／Save、permWho…），人名換成虛構，另外補個別例外、店別、異動的資料與規則。"""

    def __init__(self, base):
        super().__init__(base)
        USERS['hrm'] = {'password': 'e2e-pw', 'perms': ['platform.self', 'platform.staff', 'platform.permmap'],
                        'user': {'id': 'u-hrm', 'name': '示範人資總監', 'role': 'staff', 'node': ''}}
        USERS['dir'] = {'password': 'e2e-pw', 'perms': ['platform.self', 'platform.permmap'],
                        'user': {'id': 'u-dir', 'name': '示範營運總監', 'role': 'staff', 'node': ''}}
        self.staff = [{'emp_no': e, 'name': n, 'status': 'active', 'brand': 'mzt', 'unit': 's1', 'title': 'sm', 'reset_fail': 0} for e, n in STAFF]
        self.staff += [{'emp_no': 'DZY901', 'name': '測試店長', 'status': 'active', 'brand': 'mzt', 'unit': 's1', 'title': 'sm', 'reset_fail': 0},
                       {'emp_no': 'DZY903', 'name': '測試店長二', 'status': 'active', 'brand': 'mzt', 'unit': 's1', 'title': 'sm', 'reset_fail': 0}]
        self.my['DZY901'] = {'enabled': True, 'audit_scope': ['demo-a'], 'items': [
            {'perm': 'audit.read.own', 'name_zh': '稽核：我的門市', 'source': 'title', 'rule_id': 'R001'},
            {'perm': 'dorm.read', 'name_zh': '宿舍：查看', 'source': 'exception', 'ex_id': 'X001', 'until': '2026-12-31'}]}
        self.inited = True
        self.rules = [{'rule_id': 'R%03d' % (i + 1), 'ladder': a, 'dept': b, 'title': c, 'perm': d} for i, (a, b, c, d) in enumerate(T.DEFAULT_RULES)]
        self.exs = [
            ex_item(1, 'DZY011', '測試甲', 'cashbook.write', 'add', '2026-12-31', '會計請假代班'),
            ex_item(2, 'DZY012', '測試乙', 'payroll.store@DEMO', 'add', '', '負責三店薪資', created='2026-11-20'),
            ex_item(3, 'DZY013', '測試丙', 'staff.add@s3', 'add', '2027-01-15', '店長請假', created='2026-12-10'),
            ex_item(4, 'DZY014', '測試丁', 'dorm.write', 'remove', '', '改由區督導處理', created='2026-12-05'),
            ex_item(5, 'DZY015', '測試戊', 'audit.read', 'add', '2026-11-30', '專案已結束', status='expired', created='2026-10-20'),
            ex_item(6, 'DZY011', '測試甲', 'dorm.read', 'add', '2026-10-31', '代理宿舍業務', status='expired', created='2026-10-01'),
            ex_item(7, 'DZY012', '測試乙', 'att.extra', 'add', '', '臨時支援', status='revoked', created='2026-09-12'),
            ex_item(8, 'DZY013', '測試丙', 'store.void', 'add', '2026-12-20', '代理店長作廢', status='revoked', created='2026-12-02'),
            ex_item(9, 'DZY016', '測試己', 'platform.bulletin', 'add', '2027-02-28', '代發公告', created='2026-12-12'),
            ex_item(10, 'DZY014', '測試丁', 'sched.admin@s2', 'add', '', '支援排班', created='2026-12-08'),
        ]
        self.store_map = dict(STORE_MAP)
        self.audit = [
            {'row': 2, 'at': '2026-12-15 10:00:00', 'by': '示範管理者', 'emp_no': 'DZY011', 'name': '測試甲', 'added': '', 'removed': 'audit.read.own', 'cause': 'staff_edit', 'seen': True},
            {'row': 3, 'at': '2026-12-18 11:20:00', 'by': '示範管理者', 'emp_no': '', 'name': '', 'added': '{}', 'removed': '', 'cause': 'perm_map', 'seen': False,
             'detail': {'rules_added': ['R020'], 'rules_removed': [], 'affected': 5, 'people': [
                 {'emp_no': 'DZY011', 'name': '測試甲', 'added': ['platform.bulletin'], 'removed': []},
                 {'emp_no': 'DZY012', 'name': '測試乙', 'added': ['platform.bulletin'], 'removed': []},
                 {'emp_no': 'DZY013', 'name': '測試丙', 'added': ['platform.bulletin'], 'removed': ['dorm.read']}]}},
            {'row': 4, 'at': '2026-12-19 09:05:00', 'by': '示範人資總監', 'emp_no': 'DZY013', 'name': '測試丙', 'added': 'staff.add@s3', 'removed': '', 'cause': 'perm_ex', 'seen': False},
            {'row': 5, 'at': '2026-12-20 16:40:00', 'by': '示範管理者', 'emp_no': 'DZY014', 'name': '測試丁', 'added': 'audit.read.brand,dorm.read', 'removed': 'dorm.write', 'cause': 'confirm', 'seen': False},
            {'row': 6, 'at': '2026-12-21 08:30:00', 'by': '示範管理者', 'emp_no': '', 'name': '', 'added': '{}', 'removed': '', 'cause': 'perm_map', 'seen': True,
             'detail': {'rules_added': [], 'rules_removed': ['R008'], 'affected': 2, 'people': [{'emp_no': 'DZY901', 'name': '測試店長', 'added': [], 'removed': ['store.void']}]}},
        ]
        self.writes = []
        self.is_shots = True

    # ---- 極端假資料（12-23）：身分 46 個、個別例外 62 筆 ----
    def xl_roles(self):
        self.extra_depts = [{'code': 'xd%02d' % i, 'name': '示範部門%02d' % i, 'unit': 'dzy-hq'} for i in range(1, 15)]

    def xl_ex(self):
        pool = ['cashbook.write', 'dorm.read', 'platform.bulletin', 'store.void', 'att.extra', 'pnl.read']
        for i in range(11, 73):
            e, n = STAFF[i % len(STAFF)]
            self.exs.append(ex_item(i, e, n, pool[i % len(pool)], 'add' if i % 3 else 'remove', '2027-03-%02d' % (1 + i % 28), '極端情境第 %d 筆' % i))

    # ---- 讀取要給的店別 ----
    def _units_for_ex(self):
        return [{'code': c, 'name': '示範品牌 ' + n} for c, n in UNITS]

    def staff_action(self, action, body):
        if action == 'staffList':
            who = (body.get('token') or '').replace('e2e-token-', '')
            perms = USERS.get(who, {}).get('perms', [])
            if '*' not in perms and 'platform.staff' not in perms:
                return {'ok': False, 'error': '沒有權限'}
            return {'ok': True, 'data': {'staff': [self._staff_obj(r) for r in self.staff]}}
        return super().staff_action(action, body)

    def aih_dispatch(self, body):   # 小幫手 status：開（浮動鈕出現）；其他一律空
        self.aih_calls = getattr(self, 'aih_calls', []) + [body.get('op')]
        if body.get('op') == 'status':
            return {'ok': True, 'data': {'on': True, 'left_today': 20}}
        return {'ok': True, 'data': {}}

    def proxy(self, body):   # 薪資門市清單（個別例外「薪酬負責門市」的下拉用）；其餘照 MockBackend
        if body.get('ns') == 'payroll' and body.get('action') == 'payroll_store_get':
            return 200, {'ok': True, 'data': {'stores': [{'code': 'DEMO', 'name': '示範薪資店', 'active': 'true'}, {'code': 'DEMO2', 'name': '示範薪資二店', 'active': 'true'}]}}
        return super().proxy(body)

    def perm_action(self, action, body):
        p = body.get('payload') or {}
        who, u, is_admin = self._who(body)
        if u and action in ('permMapSave', 'permInit', 'permExSave', 'permExRevoke', 'permStoreSave', 'permAuditSeen', 'permWho'):
            # 寫入請求（加上查同仁）記流水帳（preview 也記，payload 裡有 preview:true）；perms_req_compare.py 用
            self.writes.append([action, copy.deepcopy(p)])
        if u and action in ('permExList', 'permExSave', 'permExRevoke'):
            return self.ex_action(action, p, who, u, is_admin)
        if u and action == 'permStoreGet' and is_admin:
            return {'ok': True, 'data': {
                'inited': True,
                'items': [{'unit': k, 'unit_name': k, 'audit_store': v} for k, v in self.store_map.items() if v],
                'units': [{'code': c, 'name': '示範品牌 ' + n, 'brand': 'demo', 'ladder': 'store'} for c, n in UNITS]
                + [{'code': 'hq', 'name': '示範總部', 'brand': 'demo', 'ladder': 'hq'}]}}
        if u and action == 'permStoreSave' and is_admin:
            store = p.get('audit_store') or ''
            if store and any(k != p['unit'] and v == store for k, v in self.store_map.items()):
                return self._err('dup_store', '這家稽核店已經對照給別的單位了')
            self.store_map[p['unit']] = store
            return {'ok': True, 'data': {'unit': p['unit'], 'audit_store': store}}
        res = super().perm_action(action, body)
        if action == 'permMapGet' and getattr(self, 'extra_depts', None) and res.get('ok') and res['data'].get('inited'):
            res['data']['depts'] = list(res['data'].get('depts') or []) + self.extra_depts
        return res

    def ex_action(self, action, p, who, u, is_admin):
        # 後端 permAcExAuth_：admin 放行；人資部總監（hrm）放行且只能碼 HR_EX＋帶門市碼、不能設自己；其他人（含 dir）no_perm
        hr = who == 'hrm'
        if not (is_admin or hr):
            return self._err('no_perm', '沒有權限')
        ok_perm = lambda c: is_admin or c in HR_EX or any(c.startswith(x) for x in AT_PREFIX)
        if action == 'permExList':
            items = [dict(x) for x in self.exs if is_admin or ok_perm(x['perm'])]
            data = {'inited': True, 'items': items, 'grantable': list(T.MOCK_GRANTABLE) if is_admin else list(HR_EX),
                    'acting_units': self._units_for_ex(), 'staff_add_units': self._units_for_ex(), 'sched_admin_units': self._units_for_ex()}
            if is_admin:
                data['att_view_units'] = self._units_for_ex()
            return {'ok': True, 'data': data}
        if action == 'permExSave':
            if not ok_perm(p.get('perm') or ''):
                return self._err('no_perm', '沒有權限')
            if not (p.get('note') or '').strip():
                return self._err('bad_note', '原因必填，1 到 50 個字')
            hit = next((s for s in self.staff if s['emp_no'] == p.get('emp_no')), None)
            if not hit:
                return self._err('no_staff', '找不到這位同仁')
            self.last_ex = p
            nid = len(self.exs) + 1
            self.exs.append(ex_item(nid, p['emp_no'], hit['name'], p['perm'], p['mode'], p.get('until') or '', p['note'], created='2026-12-22'))
            self.exs[-1]['created_by'] = u['user']['name']
            return {'ok': True, 'data': {'ex_id': self.exs[-1]['ex_id']}}
        hit = next((x for x in self.exs if x['ex_id'] == p.get('ex_id')), None)
        if not hit:
            return self._err('no_ex', '找不到這筆例外')
        hit.update({'active': False, 'status': 'revoked'})
        return {'ok': True, 'data': {'ex_id': hit['ex_id']}}


# ---------------------------------------------------------------------------
# 瀏覽器端：遮擋量測
# ---------------------------------------------------------------------------
COVER_JS = r"""
(args) => {
  const out = [];
  const hitOk = (el, label) => {
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    if (cx < 0 || cy < 0 || cx > innerWidth || cy > innerHeight) { out.push(label + ' 在視窗外（' + Math.round(cx) + ',' + Math.round(cy) + '）'); return; }
    const hit = document.elementFromPoint(cx, cy);
    if (!(hit && (hit === el || el.contains(hit)))) out.push(label + ' 被 ' + (hit ? hit.tagName + '.' + String(hit.className).slice(0, 30) : 'null') + ' 蓋住（' + Math.round(cx) + ',' + Math.round(cy) + '）');
  };
  if (args.kind === 'bar') {
    if (document.querySelector('.dialog-overlay')) return out;   // 開著對話框（看名單）時，底列本來就被對話框遮罩蓋住；其他頁照查
    document.querySelectorAll('[data-pu-bar]').forEach((bar) => {
      const r = bar.getBoundingClientRect();
      if (!r.width || !r.height) return;
      bar.querySelectorAll('button').forEach((b) => hitOk(b, '固定儲存列「' + b.textContent.trim() + '」'));
      // 2026-12-23 底列文字：「改了 N 項」要完整、點得到（沒被截成「改了 …」）；手機要看得到身分名；有提示句時也要完整看得到
      const m = bar.querySelector('[data-role="bar-msg"].is-click');
      if (m) {
        const bl = m.querySelector('.pu-bl'), b = bl && bl.querySelector('b');
        if (!b) { out.push('底列沒有「改了 N 項」'); return; }
        const br = b.getBoundingClientRect(), lr = bl.getBoundingClientRect();
        if (!/^改了 \d+ 項$/.test(b.textContent.trim()) || br.right > lr.right + 1 || br.width < 10) out.push('底列「改了 N 項」被截斷（' + b.textContent + '，b 右 ' + Math.round(br.right) + ' > 容器右 ' + Math.round(lr.right) + '）');
        hitOk(b, '底列「改了 N 項」');
        if (innerWidth <= 860) {
          const w = m.querySelector('.pu-bw');
          if (!w || !w.offsetParent || !w.textContent.replace('・', '').trim()) out.push('手機底列沒有顯示涉及的身分');
          else { const wr = w.getBoundingClientRect(); if (wr.right > lr.right + 1) out.push('手機底列身分名超出底列'); }
        }
        const nt = m.querySelector('[data-role="bar-notice"]');
        if (nt) { const nr = nt.getBoundingClientRect(); if (nr.right > r.right + 1 || nr.bottom > r.bottom + 1) out.push('底列提示句超出底列'); hitOk(nt, '底列提示句'); }
        const full = bar.querySelector('[data-role="bar-full"]');
        if (full) { const fr = full.getBoundingClientRect(), mr = m.getBoundingClientRect(); const btn = bar.querySelector('[data-act="save"]').getBoundingClientRect(); if (fr.bottom > btn.top + 1 || fr.bottom > mr.top + 1) out.push('展開的完整清單蓋到底列文字或儲存鈕'); if (fr.top < 0) out.push('展開的完整清單超出視窗上緣'); }
      }
    });
  }
  return out;
}
"""


def free_port(preferred):
    want = [preferred] + [p for p in range(9376, 9380) if p != preferred]
    for p in want:
        if not 9376 <= p <= 9379:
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
    raise SystemExit('9376–9379 全都被佔用，請稍後再試')


def pin_time_js():
    return """(() => {
      const Real = Date; const off = new Real(%r).getTime() - Real.now();
      class FakeDate extends Real {
        constructor(...a) { if (a.length === 0) super(Real.now() + off); else super(...a); }
        static now() { return Real.now() + off; }
      }
      window.Date = FakeDate;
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


# ---------------------------------------------------------------------------
# 頁面與操作
# ---------------------------------------------------------------------------
def role(page, name):
    w = page.viewport_size['width']
    if w <= 860:
        opts = page.locator('[data-role="role-select"] option')
        for i in range(opts.count()):
            if name in opts.nth(i).inner_text():
                page.select_option('[data-role="role-select"]', index=i)
                return
        raise RuntimeError('找不到身分 ' + name)
    page.locator('.pu-role, .pm-role', has=page.locator('span', has_text=name)).first.click()


def toggle(page, perm):
    page.locator('[data-perm="%s"] [data-act="toggle"]' % perm).first.click()


def p_map(page, w):
    page.wait_for_selector('[data-role="feature-row"]')


def p_map_changes(page, w):
    p_map(page, w)
    toggle(page, 'platform.bulletin')


def p_map_changes3(page, w):
    p_map(page, w)
    role(page, '店長')
    for perm in ('platform.bulletin', 'dorm.read', 'audit.read.brand'):
        toggle(page, perm)


def p_map_other(page, w):
    p_map(page, w)
    role(page, '人資部・總監')
    toggle(page, 'dorm.write')


def p_map_cross(page, w):
    """改店長一項 → 切到人資部・總監 → 再改一項（底列要寫兩個身分名、有「含其他身分」提示）"""
    p_map(page, w)
    role(page, '店長')
    toggle(page, 'dorm.read')
    role(page, '人資部・總監')
    toggle(page, 'att.extra')


def p_map_cross_one(page, w):
    """只改店長一項、切到人資部・總監（底列仍寫店長＋提示）"""
    p_map(page, w)
    role(page, '店長')
    toggle(page, 'dorm.read')
    role(page, '人資部・總監')


def p_map_expand(page, w):
    p_map_cross(page, w)
    page.click('[data-act="bar-open"]')
    page.wait_for_selector('[data-role="bar-full"]')


def role_idx(page, i):
    """依序號選身分（極端情境：身分很多，最後一個要選得到）"""
    w = page.viewport_size['width']
    if w <= 860:
        page.select_option('[data-role="role-select"]', index=i)
    else:
        page.locator('.pu-role').nth(i).click()


def p_xl_roles(page, w):
    p_map(page, w)
    n = page.locator('[data-role="role-select"] option').count()
    assert n >= 40, '極端身分情境只有 %d 個身分' % n
    toggle(page, 'dorm.read')
    role_idx(page, n - 1)
    toggle(page, 'platform.bulletin')
    page.click('[data-act="bar-open"]')


def p_xl_ex(page, w):
    page.wait_for_selector('[data-role="ex-item"]')
    n = page.locator('[data-role="ex-item"]').count()
    assert n >= 60, '極端例外情境只有 %d 筆' % n


def p_map_help(page, w):
    p_map(page, w)
    page.click('[data-act="help"]')


def p_map_who(page, w):
    p_map(page, w)
    page.fill('[data-role="who-input"]', 'DZY901')
    page.wait_for_selector('[data-role="who-item"]')


def p_map_preview(page, w):
    p_map_changes3(page, w)
    page.click('[data-act="save"]')
    page.wait_for_selector('[data-role="preview-body"]')


def close_dialog(page, w):
    page.locator('.dialog-actions .btn', has_text='取消').click()


def p_ex(page, w):
    page.wait_for_selector('[data-role="ex-item"]')


def p_ex_other(page, w):
    p_ex(page, w)
    page.click('[data-act="seg"][data-seg="other"]')
    page.wait_for_selector('[data-role="ex-item"][data-status="expired"]')


def open_form(page):
    page.click('[data-act="ex-new"]')
    page.wait_for_selector('[data-role="ex-form"]:not([hidden])')


def p_ex_form(choice=None, extra=None):
    def f(page, w):
        p_ex(page, w)
        open_form(page)
        page.fill('[data-role="ex-who"]', 'DZY011 測試甲')
        if choice:
            page.select_option('[data-role="ex-perm"]', choice)
        if extra:
            extra(page)
        page.fill('[data-role="ex-note"]', '示範原因')
    return f


def p_ex_menu(page, w):
    p_ex(page, w)
    page.locator('[data-role="ex-item"] [data-role="menu-btn"]').first.click()


def p_stores(page, w):
    page.wait_for_selector('[data-role="store-row"]')


def p_stores_changed(page, w):
    p_stores(page, w)
    row = page.locator('[data-role="store-row"][data-unit="s6"]')
    row.locator('select').select_option('demo-a')
    page.locator('[data-role="store-row"][data-unit="s2"] select').select_option('__other__')
    page.locator('[data-role="store-row"][data-unit="s2"] [data-role="store-other"]').fill('demo-x')


def p_audit(page, w):
    page.wait_for_selector('[data-role="audit-item"]')


def p_audit_open(page, w):
    p_audit(page, w)
    page.locator('[data-role="audit-item"] [data-act="toggle"]').first.click()
    page.wait_for_selector('[data-role="people"]')


def p_audit_seen(page, w):
    p_audit(page, w)
    page.locator('[data-role="audit-item"][data-row="4"] [data-act="seen"]').click()
    page.wait_for_function("() => document.querySelector('[data-role=\"audit-item\"][data-row=\"4\"]').getAttribute('data-seen') === '1'")


def p_noperm(page, w):
    page.wait_for_selector('.pu-msg, .card')
    page.wait_for_timeout(300)


# (名稱, 使用者, hash, 操作, 有「⋯」選單要量最後一列, 收尾)
PAGES = [
    ('對照表', 'admin', '#/perms/map', p_map, False, None),
    ('對照表_改了一項', 'admin', '#/perms/map', p_map_changes, False, None),
    ('對照表_改了三項', 'admin', '#/perms/map', p_map_changes3, False, None),
    ('對照表_其他身分', 'admin', '#/perms/map', p_map_other, False, None),
    ('對照表_跨身分只改一項', 'admin', '#/perms/map', p_map_cross_one, False, None),
    ('對照表_跨身分改兩項', 'admin', '#/perms/map', p_map_cross, False, None),
    ('對照表_展開完整清單', 'admin', '#/perms/map', p_map_expand, False, None),
    ('對照表_看名單再儲存', 'admin', '#/perms/map', p_map_preview, False, close_dialog),
    ('對照表_這頁怎麼用', 'admin', '#/perms/map', p_map_help, False, None),
    ('對照表_查同仁', 'admin', '#/perms/map', p_map_who, False, None),
    ('對照表_人資總監鎖碼', 'hrm', '#/perms/map', p_map, False, None),
    ('個別例外_有效', 'admin', '#/perms/ex', p_ex, True, None),
    ('個別例外_過期與已撤銷', 'admin', '#/perms/ex', p_ex_other, True, None),
    ('個別例外_選單展開', 'admin', '#/perms/ex', p_ex_menu, True, None),
    ('個別例外_新增表單_一般碼', 'admin', '#/perms/ex', p_ex_form(), False, None),
    ('個別例外_新增_只看考勤', 'admin', '#/perms/ex', p_ex_form('__att_view__'), False, None),
    ('個別例外_新增_兼任店長', 'admin', '#/perms/ex', p_ex_form('__acting__'), False, None),
    ('個別例外_新增_可新增同仁', 'admin', '#/perms/ex', p_ex_form('__staff_add__'), False, None),
    ('個別例外_新增_排班管理', 'admin', '#/perms/ex', p_ex_form('__sched_admin__'), False, None),
    ('個別例外_新增_薪酬負責門市', 'admin', '#/perms/ex', p_ex_form('__payroll_store__'), False, None),
    ('個別例外_人資總監視角', 'hrm', '#/perms/ex', p_ex_form(), True, None),
    ('店別對照_有未對照', 'admin', '#/perms/stores', p_stores, False, None),
    ('店別對照_改了兩列', 'admin', '#/perms/stores', p_stores_changed, False, None),
    ('權限異動', 'admin', '#/perms/audit', p_audit, False, None),
    ('權限異動_展開名單', 'admin', '#/perms/audit', p_audit_open, False, None),
    ('權限異動_已看過', 'admin', '#/perms/audit', p_audit_seen, False, None),
    ('沒有權限_個別例外', 'dir', '#/perms/ex', p_noperm, False, None),
    ('極端_身分46個', 'admin', '#/perms/map', p_xl_roles, False, None),
    ('極端_例外62筆', 'admin', '#/perms/ex', p_xl_ex, True, None),
]
# 改版前（--old）：四個分頁各一組
OLD_PAGES = [
    ('對照表', 'admin', '#/perms/map', p_map, False, None),
    ('個別例外', 'admin', '#/perms/ex', lambda pg, w: pg.wait_for_selector('[data-role="ex-item"]'), False, None),
    ('店別對照', 'admin', '#/perms/stores', p_stores, False, None),
    ('權限異動', 'admin', '#/perms/audit', p_audit, False, None),
]


def measure(page):
    return page.evaluate('() => [document.documentElement.scrollWidth, window.innerWidth]')


def cover_checks(page, menus):
    """回傳 FAIL 說明清單：固定儲存列的按鈕（捲到頂／捲到底各量一次）、「⋯」選單的最後一列（捲到最底再展開）"""
    fails = []
    for pos in ('top', 'bottom'):
        page.evaluate("(p) => window.scrollTo(0, p === 'top' ? 0 : document.documentElement.scrollHeight)", pos)
        page.wait_for_timeout(120)
        fails += ['捲到%s：%s' % ('頂' if pos == 'top' else '底', x) for x in page.evaluate(COVER_JS, {'kind': 'bar'})]
    if menus:
        btns = page.locator('[data-role="ex-item"] [data-role="menu-btn"]')
        n = btns.count()
        if n:
            for which in ('last', 'first'):
                btn = btns.nth(n - 1 if which == 'last' else 0)
                btn.evaluate("el => el.closest('[data-role=\"ex-item\"]').scrollIntoView({block: 'end'})")
                page.wait_for_timeout(120)
                btn.click()
                page.wait_for_timeout(120)
                res = page.evaluate(r"""() => {
                  const m = document.querySelector('.pu-menu:not([hidden])'); if (!m) return ['選單沒有展開'];
                  const items = m.querySelectorAll('.pu-mi'); const last = items[items.length - 1];
                  const r = last.getBoundingClientRect(); const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
                  if (cy > innerHeight || cy < 0) return ['選單最後一列在視窗外'];
                  const hit = document.elementFromPoint(cx, cy);
                  return (hit && (hit === last || last.contains(hit))) ? [] : ['選單最後一列被 ' + (hit ? hit.tagName + '.' + String(hit.className).slice(0, 30) : 'null') + ' 蓋住'];
                }""")
                fails += ['%s一筆的「⋯」：%s' % ('最後' if which == 'last' else '第', x) for x in res]
                page.keyboard.press('Escape')
    return fails


def to_top(page):
    page.evaluate('() => window.scrollTo(0, 0)')
    page.wait_for_timeout(150)


def shoot(out, port, old=False):
    os.makedirs(out, exist_ok=True)
    httpd, base = start_server(port)
    lines, bad = [], 0
    pages = OLD_PAGES if old else PAGES
    only = []
    args = sys.argv[1:]
    if '--pages' in args:
        only = args[args.index('--pages') + 1].split(',')
        pages = [pg for pg in pages if any(k in pg[0] for k in only)]
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for w in WIDTHS:
            for user in ('admin', 'hrm', 'dir'):
                mine = [pg for pg in pages if pg[1] == user]
                if not mine:
                    continue
                for pg in mine:
                    name, _u, h, op, menus, after = pg
                    mock = PM(base)
                    if name.startswith('極端_身分'):
                        mock.xl_roles()
                    if name.startswith('極端_例外'):
                        mock.xl_ex()
                    context = browser.new_context(viewport={'width': w, 'height': 900})
                    page = context.new_page()
                    blocked = prepare(context, page, mock)
                    login(page, base, user, '?ui=new')
                    page.wait_for_timeout(3300)
                    page.goto('about:blank')
                    page.goto(base + '/index.html?ui=new' + h)
                    page.wait_for_selector('[data-role="view-content"]', state='attached', timeout=15000)
                    op(page, w)
                    if not old and w > 860:   # 手機（≤860px）殼把右下角浮動鈕收起來（改由右上角「?」開），電腦版才有
                        # 小幫手浮動鈕要在畫面上，遮擋量測才有意義
                        page.wait_for_function("() => { const f = document.querySelector('[data-role=\"aih-fab\"]'); if (!f) return false; const r = f.getBoundingClientRect(); return r.width > 0 && r.height > 0; }", timeout=15000)
                    page.wait_for_timeout(700)
                    to_top(page)
                    # 有固定儲存列的頁拍視窗（才看得到固定列在視窗底、小幫手旁邊的樣子），其餘拍整頁
                    page.screenshot(path=os.path.join(out, '%s_%d.png' % (name, w)), full_page=old or not name.startswith(('對照表', '極端_身分')))
                    sw, iw = measure(page)
                    ok = sw <= iw
                    bad += 0 if ok else 1
                    lines.append('%s｜寬 %d｜scrollWidth=%d innerWidth=%d｜%s' % (name, w, sw, iw, '沒有橫向捲動' if ok else 'FAIL 有橫向捲動'))
                    if not old:
                        for fz in (1, 3):
                            page.evaluate("(z) => document.documentElement.setAttribute('data-fz', String(z))", fz)
                            page.wait_for_timeout(250)
                            sw, iw = measure(page)
                            if sw > iw:
                                bad += 1
                                lines.append('%s｜寬 %d｜fz=%d｜FAIL 有橫向捲動 %d > %d' % (name, w, fz, sw, iw))
                            fails = cover_checks(page, menus)
                            for f in fails:
                                bad += 1
                                lines.append('%s｜寬 %d｜fz=%d｜FAIL %s' % (name, w, fz, f))
                            if not fails:
                                lines.append('%s｜寬 %d｜fz=%d｜遮擋檢查通過（固定列／「⋯」最後一列）' % (name, w, fz))
                        page.evaluate("() => document.documentElement.setAttribute('data-fz', '1')")
                    if after:
                        after(page, w)
                    if blocked or mock.leaked:
                        bad += 1
                        lines.append('FAIL 有外網請求被擋或流出：%s %s' % (blocked[:3], mock.leaked[:3]))
                    context.close()
        browser.close()
    httpd.shutdown()
    open(os.path.join(out, '量測.txt'), 'w', encoding='utf-8').write('\n'.join(lines) + '\n')
    print('\n'.join(lines))
    print('結果：%s' % ('全部通過（無橫向捲動、無遮擋）' if not bad else 'FAIL %d 項' % bad))
    sys.exit(1 if bad else 0)


def serve(port, user, headless):
    httpd, base = start_server(port)
    mock = PM(base)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=headless)
        context = browser.new_context(viewport={'width': 1384, 'height': 900})
        page = context.new_page()
        blocked = prepare(context, page, mock)
        login(page, base, user, '?ui=new')
        page.goto(base + '/index.html?ui=new#/perms/map')
        print('預覽網址（只有這個瀏覽器視窗連得上假資料；登入身分 %s）：%s/index.html?ui=new#/perms/map' % (user, base))
        print('分頁：#/perms/ex（個別例外）、#/perms/stores（店別對照）、#/perms/audit（權限異動）；縮到 860px 以下看手機版；關掉視窗就結束。')
        sys.stdout.flush()
        if headless:
            page.wait_for_timeout(10 ** 9)
        else:
            page.wait_for_event('close', timeout=0)
        if blocked:
            print('擋掉的外網請求：%d 個' % len(blocked))
    httpd.shutdown()


def main():
    args = sys.argv[1:]
    nums = [a for a in args if a.isdigit()]
    port = free_port(int(nums[0]) if nums else 9376)
    if '--serve' in args:
        user = args[args.index('--user') + 1] if '--user' in args else 'admin'
        serve(port, user, '--headless' in args)
        return
    skipvals = set()
    for k in ('--pages', '--old'):
        if k in args:
            skipvals.add(args[args.index(k) + 1])
    out = next((a for a in args if not a.startswith('--') and not a.isdigit() and a not in skipvals), None)
    if not out:
        raise SystemExit(__doc__)
    shoot(out, port, old='--old' in args)


if __name__ == '__main__':
    main()
