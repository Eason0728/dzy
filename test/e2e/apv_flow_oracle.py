# -*- coding: utf-8 -*-
"""單位請款固定三關＋個人代墊（第二版核決表）的「隨機世界＋獨立預期值」。

預期值只照規格寫（docs/approvals/spec.md §18、adv-matrix.md §10、§3、adv-cost-unit.md），
不 import、不呼叫系統的路線／金額函式。受測後端＝dd_apv_bridge.mjs（真的 .gs，記憶體假試算表）。
全部假人（DZY9xx、測○○）。
"""
import json
import os
import shutil
import subprocess
from datetime import datetime, timedelta, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
TPE = timezone(timedelta(hours=8))
PROPS = {'APV_UNITPAY_V2_ON': '1', 'APV_ROUTE_V2_ON': '1', 'APV_ADV_COST_UNIT_ON': '1', 'APV_ADV_MONTHLY_ON': '1'}

# ── 組織（照 Staff.gs 的預設組織抄成常數：啟用中的單位） ──
UNITS = {  # code: (單位名, 品牌代碼, ladder)
    'mzt-js': ('新竹金山', 'mzt', 'store'), 'mzt-gf': ('新竹光復', 'mzt', 'store'), 'mzt-lzl': ('台北六張犁', 'mzt', 'store'),
    'mzt-hq': ('墨竹亭品牌辦公室', 'mzt', 'office'), 'mala-gf': ('新竹光復', 'mala', 'store'), 'mala-hq': ('小辛辣品牌辦公室', 'mala', 'office'),
    'yiwu-js': ('新竹金山', 'yiwu', 'store'), 'yiwu-wx': ('竹北文興', 'yiwu', 'store'), 'yiwu-hq': ('一悟燒肉品牌辦公室', 'yiwu', 'office'),
    'ck': ('中央工廠（央廚）', 'ck', 'store'), 'dzy-hq': ('鼎兆元總部', 'dzy', 'hq'),
}
NO_PNL = ('yiwu-js', 'yiwu-wx', 'yiwu-hq')   # 這些單位沒有損益表
DEPT_NAME = {'purchase': '採購部', 'training': '訓練部', 'eng': '工程部', 'hr': '人資部', 'it': '資訊部', 'marketing': '行銷部', 'franchise': '加盟部', 'ops': '營運部', 'fin': '財務部'}
ROLE_NAME = {'adv_area': '區經理', 'adv_ops': '營運總監', 'adv_ck': '廚藝總監', 'ceo': '執行長', 'gm': '總經理', 'chair': '董事長', 'fin_head': '財務部主管', 'unit_acct': '單位會計'}
CATS = ['repair', 'food', 'misc', 'transport', 'supplies', 'other']
CAT_NAME = {'repair': '修繕', 'food': '食材', 'misc': '雜項', 'transport': '交通', 'supplies': '耗材', 'other': '其他'}

# 送單人類型（每個世界都有這些位子；空缺的位子不會被抽來送單）
SENDERS_UP = ['store_pt', 'store_sm', 'mzt_sm', 'yiwu_sm', 'ofs', 'area', 'odir', 'rdd', 'ck_ft', 'hq_staff', 'hq_dir', 'finhead', 'acct_a', 'ceo', 'gm', 'chair']
SENDERS_ADV = SENDERS_UP + ['area_am', 'ck_fm', 'store_ft']
ADV_AMOUNTS = [1, 1999, 2000, 2001, 4999, 5000, 5001, 9999, 10000, 10001, 'big', 'rand']
UP_AMOUNTS = [1, 5000, 5001, 10000, 10001, 30000, 30001, 'big', 'rand']
VAC_PLANS = [(), (), (), (), (), ('ceo',), ('gm',), ('chair',), ('odir',), ('rdd',), ('finhead',), ('area',), ('acct',), ('hq_dir',),
             ('ceo', 'gm'), ('gm', 'chair'), ('odir', 'ceo'), ('finhead', 'gm'), ('area', 'odir'), ('acct', 'finhead'), ('ceo', 'gm', 'chair')]


def ms(y, m, d, hh=10, mm=0):
    return int(datetime(y, m, d, hh, mm, tzinfo=TPE).timestamp() * 1000)


def tpe(t):
    return datetime.fromtimestamp(t / 1000, TPE)


def ymd(t):
    return tpe(t).strftime('%Y-%m-%d')


def month_end(y, m):
    return (datetime(y + (m == 12), m % 12 + 1, 1) - timedelta(days=1)).day


def remit_due(t):
    d = tpe(t)
    y, m = (d.year + 1, 1) if d.month == 12 else (d.year, d.month + 1)
    return '%04d-%02d-10' % (y, m)


def money(n):
    return '{:,}'.format(int(n))


def amount_from(rng, spec):
    if spec == 'rand':
        return rng.randint(2, 40000)
    if spec == 'big':
        return rng.choice([rng.randint(40001, 999999), rng.randint(1000000, 10000000), 10000000])
    return spec


def submit_time(rng, stratum, y, m):
    """送單時刻分層：月初、月中、次月 10 日前後（9／10／11 號）、月底（含 23:59）"""
    s = stratum % 4
    if s == 0:
        return ms(y, m, rng.randint(1, 3), rng.randint(0, 23), rng.randint(0, 59))
    if s == 1:
        return ms(y, m, rng.randint(12, 26), rng.randint(0, 23), rng.randint(0, 59))
    if s == 2:
        return ms(y, m, rng.choice([9, 10, 11]), rng.randint(0, 23), rng.randint(0, 59))
    last = month_end(y, m)
    return rng.choice([ms(y, m, last - 1, 12, 0), ms(y, m, last, 0, 5), ms(y, m, last, 23, 59), ms(y, m, last, 18, 30)])


class World:
    def __init__(self, rng, idx):
        self.idx = idx
        vac = set(VAC_PLANS[idx % len(VAC_PLANS)])
        self.vac = vac
        nums = rng.sample(range(901, 961), 30)
        chars = rng.sample('甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉戌亥松柏梅蘭竹菊山川雲雨風雷', 30)
        self.dept = rng.choice(['purchase', 'training', 'eng', 'hr', 'it', 'marketing', 'franchise', 'ops'])
        P = {}
        it = iter(zip(nums, chars))

        def add(slot, unit, title, dept='', role='staff', **x):
            n, c = next(it)
            P[slot] = dict(slot=slot, emp='DZY%d' % n, name='測' + c + ('員' if len(P) % 2 else '某'), unit=unit, title=title, dept=dept, role=role,
                           extra=x.get('extra', ''), status=x.get('status', 'active'), acting=x.get('acting', []))

        add('ceo', 'dzy-hq', 'ceo', 'mgmt')
        gm_fin = rng.random() < 0.3 or ('finhead' in vac and rng.random() < 0.6)   # 總經理兼任財務部總監
        add('gm', 'dzy-hq', 'gm', 'mgmt', role='remit' if gm_fin else 'staff', extra='fin:hm' if gm_fin else '')
        add('chair', 'dzy-hq', 'chair', 'mgmt')
        add('odir', 'mala-hq', 'odir', acting=['mzt-js'] if rng.random() < 0.25 else [])
        add('odir_mzt', 'mzt-hq', 'odir')
        add('rdd', 'ck', 'rdd')
        add('finhead', 'dzy-hq', 'hm', 'fin', role='remit')
        add('acct_a', 'dzy-hq', 'hs', 'fin', role='remit')
        add('acct_b', 'dzy-hq', 'hs', 'fin', role='remit')
        add('hq_dir', 'dzy-hq', 'hm', self.dept)
        add('hq_staff', 'dzy-hq', 'hs', self.dept)
        add('area', 'mala-hq', 'osv')
        add('area_am', 'mzt-js', 'am')
        add('store_pt', 'mala-gf', 'pt')
        add('store_ft', 'mala-gf', 'ft')
        add('store_sm', 'mala-gf', 'sm')
        add('mzt_sm', 'mzt-gf', 'sm')
        add('yiwu_sm', 'yiwu-js', 'sm')
        add('ofs', 'mala-hq', 'ofs')
        add('ck_ft', 'ck', 'ft')
        add('ck_fm', 'ck', 'fm')
        self.people = P
        self.gone = set()
        if 'odir' in vac:
            self.gone.update(['odir', 'odir_mzt'])
        for k in ('ceo', 'gm', 'chair', 'rdd', 'finhead', 'hq_dir'):
            if k in vac:
                self.gone.add(k)
        for k in self.gone:            # 空缺：一半是整列不存在、一半是「還沒開通」
            P[k]['status'] = 'unclaimed'
        area_on = 'area' not in vac
        self.regions = [
            {'code': 'r-mala-a', 'name': '小辛辣一區', 'brand': 'mala', 'stores': 'mala-gf', 'supervisor': P['area']['emp'] if area_on else ''},
            {'code': 'r-mzt-a', 'name': '墨竹亭一區', 'brand': 'mzt', 'stores': 'mzt-gf,mzt-js', 'supervisor': P['area_am']['emp'] if area_on else ''},
        ]
        self.accts = {}
        for unit in UNITS:
            main = 'acct_a' if UNITS[unit][1] in ('mala', 'ck') else 'acct_b'
            r = rng.random()
            if 'acct' in vac or r < 0.12:
                lst = []
            elif r < 0.55:
                lst = [main]
            elif r < 0.75:
                lst = ['acct_a', 'acct_b']                      # 兩位會計
            elif r < 0.90 and 'finhead' not in vac:
                lst = ['finhead']                               # 會計＝財務部主管（相鄰同一人）
            else:
                lst = [main]
            if lst:
                self.accts[unit] = lst
        self.heads = {}                                          # APV_ADV_HEADS：偶爾把部門總監指定成總經理／執行長（同一人兩關 → 合併）
        r = rng.random()
        if r < 0.12:
            self.heads[self.dept] = 'gm'
        elif r < 0.18:
            self.heads[self.dept] = 'ceo'

    # ── 查人 ──
    def emp(self, slot):
        p = self.people.get(slot)
        return p['emp'] if p and p['status'] == 'active' else None

    def by_emp(self, emp):
        return next(p for p in self.people.values() if p['emp'] == emp)

    def name(self, emp):
        return self.by_emp(emp)['name']

    def active(self, slot):
        return self.people[slot]['status'] == 'active'

    def fin_heads(self):
        return sorted(p['emp'] for p in self.people.values() if p['status'] == 'active' and
                      ((p['dept'] == 'fin' and p['title'] == 'hm') or p['extra'] == 'fin:hm'))

    def unit_accts(self, unit):
        return sorted(e for e in (self.emp(s) for s in self.accts.get(unit, [])) if e)

    def remit_people(self):
        return [p['emp'] for p in self.people.values() if p['role'] == 'remit' and p['status'] == 'active']

    def people_rows(self):
        out = []
        for p in self.people.values():
            x = {'status': p['status'], 'extra': p['extra']}
            if p['acting']:
                x['acting'] = p['acting']
            out.append([p['emp'], p['name'], p['role'], p['unit'], p['dept'], p['title'], x])
        return out

    def props(self):
        d = dict(PROPS)
        if self.heads:
            d['APV_ADV_HEADS'] = ','.join('%s:%s' % (k, self.people[v]['emp']) for k, v in self.heads.items())
        return d

    def unit_label(self, code):
        return UNITS[code][0]


# ============================================================
# 預期值（照規格）
# ============================================================
# 一關＝{'role','label','cands':[emp…],'auto':None|'self'|'vacant'|'merged'}；cands 為空且 auto None＝走到這裡變 exception

def gate(role, cands, auto=None, label=None):
    return {'role': role, 'label': label or ROLE_NAME[role], 'cands': sorted(cands), 'auto': auto}


def unitpay_plan(w, sender):
    """spec §18.1：三關，不分金額"""
    p = w.by_emp(sender)
    unit, brand = p['unit'], UNITS[p['unit']][1]
    holder = {'adv_ops': w.emp('odir') if brand == 'mala' else w.emp('odir_mzt') if brand == 'mzt' else None,
              'adv_ck': w.emp('rdd'), 'ceo': w.emp('ceo'), 'gm': w.emp('gm'), 'chair': w.emp('chair')}
    first = 'ceo' if unit == 'dzy-hq' else 'adv_ck' if unit == 'ck' else 'adv_ops'
    chain = [first] + [r for r in ('ceo', 'gm', 'chair') if r != first]
    g1 = next((gate(r, [holder[r]]) for r in chain if holder[r] and holder[r] != sender), None)
    plan = [g1 or gate(first, [])]
    accts = w.unit_accts(unit)
    if sender in accts:
        plan.append(gate('unit_acct', [sender], 'self'))
    elif not accts:
        plan.append(gate('unit_acct', [], 'vacant'))
    else:
        plan.append(gate('unit_acct', accts))
    fins = w.fin_heads()
    if sender in fins:
        plan.append(gate('fin_head', [sender], 'self'))
    elif fins:
        plan.append(gate('fin_head', fins))
    else:
        # 「執行長以上（現行做法）」：現行做法另有「同一條職級線上要比送件人高」——總經理送的單找董事長、董事長送的單沒有人（回報裡列為規格字面差異）
        low = {'gm': ('ceo',), 'chair': ('ceo', 'gm')}.get(p['title'], ())
        up = next((r for r in ('ceo', 'gm', 'chair') if r not in low and holder[r] and holder[r] != sender), None)
        plan.append(gate(up, [holder[up]]) if up else gate('fin_head', []))
    return plan


TABLES = {  # adv-matrix.md §10.2：key: ([(關, 從第幾級金額起)], 往上補的順序)
    'store': ([('adv_area', 1), ('adv_ops', 2), ('ceo', 3), ('gm', 4)], ['adv_area', 'adv_ops', 'ceo', 'gm', 'chair']),
    'area': ([('adv_ops', 2), ('ceo', 3), ('gm', 4)], ['adv_ops', 'ceo', 'gm', 'chair']),
    'dept': ([('adv_dept', 2), ('ceo', 3), ('gm', 4)], ['adv_dept', 'ceo', 'gm', 'chair']),
    'ck': ([('adv_ck', 2), ('ceo', 3), ('gm', 4)], ['adv_ck', 'ceo', 'gm', 'chair']),
    'director': ([('ceo', 3), ('gm', 4)], ['ceo', 'gm', 'chair']),
    'ceo': ([('gm', 1)], ['gm', 'chair']),
    'gm': ([('chair', 1)], ['chair', 'ceo']),
    'chair': ([('gm', 1)], ['gm', 'ceo']),
}


def adv_level(amount):
    return 1 if amount <= 2000 else 2 if amount <= 5000 else 3 if amount <= 10000 else 4


def adv_table_key(p):
    t = p['title']
    if t in ('ceo', 'gm', 'chair'):
        return t
    if t in ('hm', 'odir', 'rdd', 'bd'):
        return 'director'
    if t in ('am', 'sv', 'osv', 'oam', 'ofs'):
        return 'area'
    if p['unit'] == 'ck':
        return 'ck'
    if p['unit'] == 'dzy-hq':
        return 'dept'
    return 'store'


def adv_plan(w, sender, amount):
    p = w.by_emp(sender)
    unit, brand = p['unit'], UNITS[p['unit']][1]
    area = next((r['supervisor'] for r in w.regions if unit in r['stores'].split(',') and r['supervisor']), None)
    head_slot = w.heads.get(p['dept'])
    dhead = (w.emp(head_slot) if head_slot else w.emp('hq_dir') if p['dept'] == w.dept else
             (w.fin_heads() and w.emp('finhead')) if p['dept'] == 'fin' else None) or None
    holder = {'adv_area': area, 'adv_ops': w.emp('odir') if brand == 'mala' else w.emp('odir_mzt') if brand == 'mzt' else None,
              'adv_dept': dhead, 'adv_ck': w.emp('rdd'), 'ceo': w.emp('ceo'), 'gm': w.emp('gm'), 'chair': w.emp('chair')}
    rows, chain = TABLES[adv_table_key(p)]
    lv = adv_level(amount)
    need = [r for r, from_lv in rows if from_lv <= lv] or [rows[0][0]]
    ok = lambda r: bool(holder[r]) and holder[r] != sender
    use = [r for r in need if ok(r)]
    exc = None
    if not ok(need[-1]):                      # 最高一級沒人（或就是本人）→ 往上找
        up = next((r for r in chain[chain.index(need[-1]) + 1:] if ok(r)), None)
        if up:
            use.append(up)
        else:
            exc = need[-1]

    def label(r):
        return DEPT_NAME[p['dept']] + '總監' if r == 'adv_dept' else ROLE_NAME[r]

    plan = []
    for i, r in enumerate(use):               # 同一人出現在兩關 → 只在較高那一關簽
        merged = any(holder[x] == holder[r] for x in use[i + 1:])
        plan.append(gate(r, [holder[r]], 'merged' if merged else None, label(r)))
    if exc:
        plan.append(gate(exc, [], None, label(exc)))
    return plan


class Sim:
    """照 plan 走：current() 回目前等簽的那一關（None＝簽完或卡住）；approve(emp) 前進。
    done＝[(label, 實際簽的人, 'sign'|'self'|'dup')]，依關卡順序；本人自簽的關送出時就算簽了（視同核准）。"""

    def __init__(self, plan):
        self.plan, self.i, self.prev, self.status = plan, 0, None, 'signing'
        self.signed = 0
        self.marks = {i: (g['label'], g['cands'][0], 'self') for i, g in enumerate(plan) if g['auto'] == 'self'}
        self._run()

    @property
    def done(self):
        return [self.marks[i] for i in sorted(self.marks)]

    def _run(self):
        while self.i < len(self.plan):
            g = self.plan[self.i]
            if g['auto'] in ('vacant', 'merged'):
                pass
            elif g['auto'] == 'self':
                self.prev = None
            elif not g['cands']:
                self.status = 'exception'
                return
            elif self.prev and self.prev in g['cands']:
                self.marks[self.i] = (g['label'], self.prev, 'dup')
            else:
                return
            self.i += 1
        self.status = 'handling'

    def current(self):
        return self.plan[self.i] if self.status == 'signing' else None

    def approve(self, emp):
        g = self.plan[self.i]
        self.marks[self.i] = (g['label'], emp, 'sign')
        self.prev = emp
        self.signed += 1
        self.i += 1
        self._run()


def cost_units(w, sender):
    """adv-cost-unit.md：可替哪些單位代墊（不含自己單位）"""
    p = w.by_emp(sender)
    t = p['title']
    if t not in ('am', 'osv', 'odir', 'rdd', 'hm', 'ceo', 'gm', 'chair'):
        return []
    out = set()
    if t in ('ceo', 'gm', 'chair', 'hm', 'rdd'):
        out = set(UNITS)
    elif t == 'odir':
        out = {u for u, v in UNITS.items() if v[1] == UNITS[p['unit']][1] and v[2] == 'store'}
    else:
        for r in w.regions:
            if r['supervisor'] == sender:
                out.update(r['stores'].split(','))
    out.update(p['acting'])
    if p['extra']:
        out.add('dzy-hq')
    out.discard(p['unit'])
    return sorted(out)


# ============================================================
# 受測後端（子行程）
# ============================================================

class Bridge:
    def __init__(self, gs_dir=None):
        env = dict(os.environ)
        if gs_dir:
            env['APV_GS_DIR'] = gs_dir
        node = shutil.which('node') or os.path.expanduser('~/.local/node/bin/node')
        self.p = subprocess.Popen([node, os.path.join(HERE, 'dd_apv_bridge.mjs')], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, bufsize=1, env=env)
        assert json.loads(self.p.stdout.readline()).get('ready')
        self.n = 0

    def call(self, op, **kw):
        kw['op'] = op
        self.p.stdin.write(json.dumps(kw, ensure_ascii=False) + '\n')
        self.p.stdin.flush()
        line = self.p.stdout.readline()
        if not line:
            raise RuntimeError('bridge 中斷')
        return json.loads(line)

    def post(self, who, action, payload=None):
        return self.call('post', who=who, action=action, payload=payload or {})

    def now(self, t):
        self.call('now', now=t)

    def upload(self, emp, b64=''):
        return self.call('put', emp=emp, b64=b64)['data']['id']

    def init_world(self, w, now):
        r = self.call('init', people=w.people_rows(), regions=w.regions, props=w.props(), now=now)
        assert r.get('ok'), r
        for unit, slots in w.accts.items():     # 單位會計：只能存在職的財務部同仁
            emps = w.unit_accts(unit)
            if emps:
                r = self.post('admin', 'apvAcctSave', {'unit': unit, 'emps': emps, 'expected_updated_at': 0})
                assert r.get('ok'), (unit, emps, r)

    def form(self, fid):
        return self.post('admin', 'apvGet', {'id': fid})['data']['form']

    def close(self):
        self.p.stdin.close()
        self.p.wait(timeout=10)


# ── 單據內容 ──
def make_body(rng, typ, amount, t, serial):
    date = ymd(t - rng.randint(0, 3) * 86400000)
    cat = rng.choice(CATS)
    b = {'category': cat, 'amount': amount, 'desc': '測試支出 %s-%d' % (serial, rng.randint(1000, 9999))}
    if typ == 'unitpay':
        b['pay_date'] = ymd(t + rng.randint(0, 25) * 86400000)
        b['vendor_name'] = rng.choice(['範例冷凍行', '範例電力公司', '範例房東', '範例清潔社'])
    else:
        b['spend_date'] = date
        if cat == 'other' and rng.random() < 0.5:
            b['category_note'] = rng.choice(['花藝', '郵資', '印刷'])
    return b
