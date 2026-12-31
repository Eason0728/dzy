#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""非瀏覽器驗證：單位請款固定三關＋個人代墊（第二版核決表）的隨機整套流程，預期值（test/e2e/apv_flow_oracle.py，照規格）
逐步對照真的平台後端（apps-script/platform/*.gs，載進 node vm）。

用法：python3 test/dd/apv_flow_oracle_check.py [種子數，預設 300]
  E2E_SEED=起始種子（預設隨機，會印出來）；APV_GS_DIR=改用別的 .gs 資料夾（變異驗證用）。
"""
import collections
import json
import os
import random
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'e2e'))
from apv_flow_oracle import (ADV_AMOUNTS, NO_PNL, SENDERS_ADV, SENDERS_UP, UP_AMOUNTS, Bridge, Sim, World, adv_plan, amount_from,
                             cost_units, make_body, month_end, ms, remit_due, submit_time, tpe, unitpay_plan, ymd)

N = int(sys.argv[1]) if len(sys.argv) > 1 else 300
SEED0 = int(os.environ.get('E2E_SEED') or random.SystemRandom().randint(1, 10 ** 6))

fails = collections.OrderedDict()
checks = collections.Counter()
cover = collections.Counter()


def expect(cond, key, seed, detail):
    checks[key] += 1
    if not cond:
        fails.setdefault(key, []).append((seed, detail))


class Run:
    def __init__(self, br, seed):
        self.br, self.seed = br, seed
        self.rng = random.Random(seed)
        self.w = World(self.rng, seed)
        self.pending = {}      # fid → 金額（待出帳中）
        self.adv = {}          # fid → {sender, amount, t, status, roles}
        self.n = 0
        self.y = self.rng.choice([2027, 2028])
        self.m = self.rng.randint(1, 12)

    def ex(self, cond, key, detail):
        expect(cond, key, self.seed, detail)

    def state(self, fid, sim, typ, tag):
        g = self.br.form(fid)
        who = '%s %s %s' % (tag, typ, fid)
        self.ex(g['status'] == sim.status, typ + ':狀態', '%s 預期 %s 實際 %s｜預期簽核鏈 %s｜實際 %s' % (who, sim.status, g['status'], brief(sim.plan), brief_real(g)))
        if g['status'] != sim.status:
            return None
        steps = g['route']['steps']
        real_done = [(s.get('label') or LABEL.get(s['role'], s['role']), s.get('by'), 'self' if s.get('self') else 'dup' if s.get('dup') else 'sign')
                     for s in steps if s['status'] == 'done']
        self.ex(real_done == sim.done, typ + ':已簽各關（關名、實際簽的人、自簽／自動完成）', '%s 預期 %s 實際 %s' % (who, sim.done, real_done))
        if sim.status == 'signing':
            cur = sim.current()
            s = steps[g['step']]
            label = s.get('label') or LABEL.get(s['role'], s['role'])
            cands = sorted(c['emp'] for c in s.get('candidates', []))
            self.ex(label == cur['label'], typ + ':目前這一關的關名', '%s 預期 %s 實際 %s' % (who, cur['label'], label))
            self.ex(cands == cur['cands'], typ + ':目前這一關誰能簽', '%s %s 預期 %s 實際 %s' % (who, cur['label'], cur['cands'], cands))
        return g

    def one(self, k, typ, sender_slot, amount_spec):
        br, w, rng = self.br, self.w, self.rng
        sender = w.emp(sender_slot)
        if not sender:
            sender_slot = rng.choice([s for s in (SENDERS_ADV if typ == 'advance' else SENDERS_UP) if w.emp(s)])
            sender = w.emp(sender_slot)
        cover['送單人:' + sender_slot] += 1
        amount = amount_from(rng, amount_spec)
        cover['%s 金額:%s' % (typ, amount_spec)] += 1
        stratum = self.seed + k
        t = submit_time(rng, stratum, self.y, self.m)
        br.now(t)
        self.n += 1
        body = make_body(rng, typ, amount, t, '%d-%d' % (self.seed, self.n))
        cost = None
        if typ == 'advance':
            allowed = cost_units(w, sender)
            r = br.post(sender, 'apvCostUnits')
            got = sorted(u['unit'] for u in r['data']['units'])
            self.ex(got == allowed, '代墊:費用歸屬單位可選清單', '%s(%s) 預期 %s 實際 %s' % (sender, sender_slot, allowed, got))
            if allowed and rng.random() < 0.6:
                cost = rng.choice(allowed)
                body['cost_unit'] = cost
                cover['費用歸屬:替別單位'] += 1
            elif rng.random() < 0.15 and [u for u in ('mzt-lzl', 'yiwu-wx', 'dzy-hq', 'mala-gf') if u not in allowed and u != w.by_emp(sender)['unit']]:
                bad = rng.choice([u for u in ('mzt-lzl', 'yiwu-wx', 'dzy-hq', 'mala-gf') if u not in allowed and u != w.by_emp(sender)['unit']])
                b2 = dict(body, cost_unit=bad)
                r = br.post(sender, 'apvSubmit', {'client_id': 'bad-%d-%d-cost' % (self.seed, self.n), 'type': typ, 'body': b2, 'files': [br.upload(sender)]})
                self.ex(not r['ok'], '代墊:不在清單的費用歸屬單位要拒絕', '%s 選 %s 被收下' % (sender_slot, bad))
        if rng.random() < 0.06:
            bad = rng.choice([0, -1, 10000001, 1.5, '12x', ''])
            r = br.post(sender, 'apvSubmit', {'client_id': 'bad-%d-%d-amt' % (self.seed, self.n), 'type': typ, 'body': dict(body, amount=bad), 'files': [br.upload(sender)]})
            self.ex(not r['ok'], typ + ':不合法金額要拒絕', repr(bad))
        nfile = rng.choice([1, 1, 2, 3, 5])
        files = [br.upload(sender) for _ in range(nfile)]
        r = br.post(sender, 'apvSubmit', {'client_id': 'c-%d-%d-main' % (self.seed, self.n), 'type': typ, 'body': body, 'files': files})
        plan = unitpay_plan(w, sender) if typ == 'unitpay' else adv_plan(w, sender, amount)
        if not r.get('ok'):
            self.ex(False, typ + ':送單失敗', '%s(%s) %s %s｜空缺 %s' % (sender, sender_slot, amount, r, sorted(w.vac)))
            return
        fid = r['data']['id']
        sim = Sim(plan)
        rejected_once = False
        rev = 1
        while True:
            g = self.state(fid, sim, typ, '%s(%s) %d 空缺%s' % (sender, sender_slot, amount, sorted(w.vac)))
            if g is None:
                break
            self.ex(g['amount'] == amount, typ + ':單據金額', '%s 預期 %s 實際 %s' % (fid, amount, g['amount']))
            self.ex(len(g['files']) == nfile, typ + ':附件張數', '%s 預期 %d 實際 %d' % (fid, nfile, len(g['files'])))
            if sim.status != 'signing':
                break
            cur = sim.current()
            base = {'id': fid, 'rev': g['rev'], 'step': g['step']}
            outsiders = [p['emp'] for p in w.people.values() if p['status'] == 'active' and p['emp'] not in cur['cands']]
            x = sender if rng.random() < 0.3 and sender not in cur['cands'] else rng.choice(outsiders)
            r = br.post(x, 'apvDecide', dict(base, decision='approve'))
            self.ex(not r['ok'], typ + ':不是這一關的人不能核准', '%s %s 由 %s 核准成功' % (fid, cur['label'], x))
            if r['ok']:
                break
            roll = rng.random()
            if roll < 0.07:
                r = br.post(sender, 'apvWithdraw', base)
                ok = sim.signed == 0
                self.ex(r['ok'] == ok, typ + ':撤回資格', '%s 已有 %d 人簽，撤回結果 %s' % (fid, sim.signed, r.get('ok')))
                if r['ok']:
                    cover['撤回'] += 1
                    self.ex(br.form(fid)['status'] == 'withdrawn', typ + ':撤回後狀態', fid)
                    break
            actor = rng.choice(cur['cands'])
            if roll > 0.86 and not rejected_once:
                rejected_once = True
                r = br.post(actor, 'apvDecide', dict(base, decision='reject', note='測試退回原因 %s' % fid))
                self.ex(r['ok'], typ + ':退回', '%s %s' % (fid, r))
                g2 = br.form(fid)
                self.ex(g2['status'] == 'rejected', typ + ':退回後狀態', '%s %s' % (fid, g2['status']))
                sim.status = 'rejected'
                if rng.random() < 0.85:
                    t = t + rng.choice([3600 * 1000, 86400000, 9 * 86400000, 30 * 86400000])
                    br.now(t)
                    amount = amount_from(rng, rng.choice(ADV_AMOUNTS if typ == 'advance' else UP_AMOUNTS))
                    body = make_body(rng, typ, amount, t, '%d-%dr' % (self.seed, self.n))
                    if typ == 'advance':
                        allowed = cost_units(w, sender)
                        pick = rng.choice(allowed + ['', None]) if allowed else None
                        if pick is not None:          # ''＝改回自己單位；不帶欄位＝沿用原本的（adv-cost-unit.md §4）
                            body['cost_unit'] = pick
                            cost = pick or None
                        cover['重送費用歸屬:' + ('沿用' if pick is None else '自己' if pick == '' else '換單位')] += 1
                    nfile = rng.choice([1, 2, 4])
                    r = br.post(sender, 'apvResubmit', {'id': fid, 'rev': g2['rev'], 'step': None, 'body': body, 'files': [br.upload(sender) for _ in range(nfile)]})
                    self.ex(r['ok'], typ + ':改內容重送', '%s %s' % (fid, r))
                    if not r['ok']:
                        break
                    rev += 1
                    cover['退回後重送'] += 1
                    sim = Sim(unitpay_plan(w, sender) if typ == 'unitpay' else adv_plan(w, sender, amount))
                    self.ex(br.form(fid)['rev'] == rev, typ + ':重送版次', fid)
                    continue
                break
            br.now(t + 60000 * (len(sim.done) + 1))
            r = br.post(actor, 'apvDecide', dict(base, decision='approve'))
            self.ex(r['ok'], typ + ':該簽的人核准', '%s %s %s %s' % (fid, cur['label'], actor, r))
            if not r['ok']:
                break
            sim.approve(actor)
        for g_ in sim.plan:
            if g_['auto'] in ('vacant', 'merged'):
                cover['略過:' + g_['auto']] += 1
        for _, _, how in sim.done:
            cover['關卡:' + how] += 1
        cover['結果:' + sim.status] += 1
        final = br.form(fid)
        if typ == 'advance':
            roles = {x_['role'] for x_ in sim.plan if x_['auto'] is None}
            self.adv[fid] = dict(sender=sender, amount=final['amount'], t=t, status=final['status'], roles=roles)
        if sim.status != 'handling' or final['status'] != 'handling':
            return
        unit = cost or w.by_emp(sender)['unit']
        if typ == 'advance':
            due = remit_due(t)
            self.ex(final.get('remit_due') == due, '代墊:預計匯款日（次月 10 日）', '%s 送出 %s 預期 %s 實際 %s' % (fid, ymd(t), due, final.get('remit_due')))
            y_, m_ = int(due[:4]), int(due[5:7])
            br.now(ms(y_, m_, 10, 23, 59))
            self.ex(br.form(fid)['stuck'] is False, '代墊:10 日當天不算卡住', fid)
            br.now(ms(y_, m_, 11, 0, 1))
            self.ex(br.form(fid)['stuck'] is True, '代墊:11 日起算卡住', fid)
            br.now(t + 3600 * 1000)
        else:
            self.ex('remit_due' not in final, '單位請款:沒有預計匯款日', fid)
        self.pending[fid] = amount
        self.remit(fid, typ, sender, unit, amount, body, t)

    def remit(self, fid, typ, sender, unit, amount, body, t):
        br, w, rng = self.br, self.w, self.rng
        who = rng.choice(w.remit_people())
        d = br.post(who, 'apvRemitList', {'state': 'pending'})['data']
        rows = {r['id']: r for r in d['rows']}
        row = rows.get(fid)
        self.ex(row is not None, '匯款清單:有這張', fid)
        if row is None:
            return
        self.ex(row['unit'] == unit, '匯款清單:列在哪個單位', '%s 預期 %s 實際 %s' % (fid, unit, row['unit']))
        self.ex(row['amount'] == amount, '匯款清單:金額', '%s 預期 %s 實際 %s' % (fid, amount, row['amount']))
        acc = sorted(a['emp'] for a in row['accountants'])
        self.ex(acc == w.unit_accts(unit), '匯款清單:單位會計', '%s %s 預期 %s 實際 %s' % (fid, unit, w.unit_accts(unit), acc))
        nopnl = unit != w.by_emp(sender)['unit'] and unit in NO_PNL
        self.ex((row.get('pnl_state') == 'no_store') == nopnl, '匯款清單:沒有損益表的歸屬單位', '%s %s %s' % (fid, unit, row.get('pnl_state')))
        total = sum(self.pending.values())
        self.ex(d['summary']['pending_total'] == total and d['summary']['pending'] == len(self.pending), '匯款清單:待出帳筆數與合計',
                '預期 %d 筆 %d，實際 %s' % (len(self.pending), total, d['summary']))
        if rng.random() < 0.65:
            pay_t = t + rng.choice([3600 * 1000, 5 * 86400000, 20 * 86400000])
            br.now(pay_t)
            g = br.form(fid)
            r = br.post(who, 'apvRemitMark', {'id': fid, 'rev': g['rev'], 'paid_date': ymd(pay_t + 86400000)})
            self.ex(not r['ok'], '匯款:未來日期要拒絕', fid)
            r = br.post(who, 'apvRemitMark', {'id': fid, 'rev': g['rev'], 'paid_date': ymd(pay_t)})
            self.ex(r['ok'], '匯款:標記已匯款', '%s %s' % (fid, r))
            if r['ok']:
                del self.pending[fid]
                cover['已匯款'] += 1
                self.ex(br.form(fid)['status'] == 'done', '匯款:標記後狀態已完成', fid)

    def monthly(self):
        br = self.br
        last = month_end(self.y, self.m)
        cutoff = ms(self.y, self.m, last, 23, 59) + 59000
        br.now(cutoff)
        r = br.call('monthly', when=None)
        self.ex(r.get('ok'), '月結:產生', str(r))
        by = collections.defaultdict(list)
        for fid, a in self.adv.items():
            if a['t'] <= cutoff and a['status'] in ('signing', 'handling', 'done', 'exception'):
                by[a['sender']].append(fid)
        lists = br.call('rows', sheet='apv_adv_monthly')['data']
        items = br.call('rows', sheet='apv_adv_monthly_items')['data']
        real = {l['emp']: l for l in lists}
        self.ex(sorted(real) == sorted(by), '月結:誰有清單', '預期 %s 實際 %s' % (sorted(by), sorted(real)))
        for emp, fids in by.items():
            l = real.get(emp)
            if not l:
                continue
            cover['月結清單'] += 1
            if len(fids) > 1:
                cover['月結:一人多筆'] += 1
            total = sum(self.adv[f]['amount'] for f in fids)
            self.ex(l['id'] == 'ADM-%04d%02d-%s' % (self.y, self.m, emp), '月結:清單編號', l['id'])
            self.ex(int(l['count']) == len(fids) and int(l['total']) == total, '月結:筆數與合計', '%s 預期 %d 筆 %d 實際 %s 筆 %s' % (emp, len(fids), total, l['count'], l['total']))
            its = sorted(i['form_id'] for i in items if i['list_id'] == l['id'])
            self.ex(its == sorted(fids), '月結:明細單號', '%s 預期 %s 實際 %s' % (emp, sorted(fids), its))
            want = sorted(set().union(*[self.adv[f]['roles'] for f in fids]))
            got = sorted({s['role'] for s in json.loads(l['route_json'])['steps']})
            self.ex(want == got, '月結:清單簽核人＝各單需要的關聯集', '%s 預期 %s 實際 %s' % (emp, want, got))


LABEL = {'adv_area': '區經理', 'adv_ops': '營運總監', 'adv_ck': '廚藝總監', 'ceo': '執行長', 'gm': '總經理', 'chair': '董事長', 'fin_head': '財務部主管', 'unit_acct': '單位會計'}


def brief(plan):
    return ' → '.join('%s%s' % (g['label'], '(%s)' % g['auto'] if g['auto'] else '') for g in plan)


def brief_real(g):
    return ' → '.join('%s:%s%s' % (s.get('label') or LABEL.get(s['role'], s['role']), s['status'], '/' + s['by'] if s.get('by') else '') for s in g['route']['steps'])


def main():
    print('E2E_SEED=%d，%d 個種子' % (SEED0, N))
    br = Bridge(os.environ.get('APV_GS_DIR'))
    for seed in range(SEED0, SEED0 + N):
        run = Run(br, seed)
        br.init_world(run.w, ms(run.y, run.m, 1, 8, 0))
        for k in range(4):
            typ = 'unitpay' if k % 2 == 0 else 'advance'
            pool, amts = (SENDERS_UP, UP_AMOUNTS) if typ == 'unitpay' else (SENDERS_ADV, ADV_AMOUNTS)
            run.one(k, typ, pool[(seed + k * 5) % len(pool)], amts[(seed // 2 + k) % len(amts)])
        for k in (4, 5):          # 同一人再送兩張代墊（月結要合計多筆）
            if run.adv:
                sender = next(iter(run.adv.values()))['sender']
                slot = run.w.by_emp(sender)['slot']
                run.one(k, 'advance', slot, ADV_AMOUNTS[(seed + k) % len(ADV_AMOUNTS)])
        run.monthly()
    br.close()
    print('\n覆蓋：' + '，'.join('%s=%d' % (k, v) for k, v in sorted(cover.items())))
    print('\n檢查：')
    for k, v in sorted(checks.items()):
        print('  %s %s：%d 次，不符 %d' % ('FAIL' if k in fails else 'ok  ', k, v, len(fails.get(k, []))))
    for k, lst in fails.items():
        print('\n== %s（%d）' % (k, len(lst)))
        for seed, d in lst[:4]:
            print('  seed=%d %s' % (seed, d[:700]))
    print('\n共 %d 項檢查，%d 項不符（%d 類）' % (sum(checks.values()), sum(len(v) for v in fails.values()), len(fails)))
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
