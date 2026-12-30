// node test/dd/eng_fee_random.mjs —— 資料帶入測試：工程部門加盟店費用、對帳單、新店專案變更單與預算
//
// 每次全部重抽（數量含 .5、單價、費用日期跨月、改店、作廢、確認、付款、專案改對應門市、變更單、請款），印種子；E2E_SEED=<n> 重現。
// 做法：本檔照規格自己記一本帳（每列金額、合計、哪張對帳單收哪些費用、版次、付款期限、逾期、預估總額），
//       每做一個操作就把後端（真的 .gs 載進 vm，走 doPost）的每一筆費用、每一張對帳單逐欄比對。預期值不呼叫後端的計算函式。
// 規格：docs/eng/spec-batch2.md 3.3、3.4、4.1～4.3；docs/eng/spec.md「金額」D 節（變更單、預算、請款）。
// ⚠ 店名、金額一律假資料（dzy 是 public repo）。不打任何網路。
//
// 證明抓得到錯：E2E_MUTATE=line_floor｜total_skip｜void_no_recalc｜due_days｜month_end｜change_state｜over_one（只改記憶體裡的後端，預期變紅）。

'use strict';

import crypto from 'node:crypto';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { buildWorld } from '../eng-world.mjs';
import { seeded, checker, stable, sourceReader } from './dd1230_lib.mjs';

const GAS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'apps-script', 'platform');
const MUTATIONS = {
  line_floor: { file: 'EngCalc2.gs', from: 'Math.floor((qty100 * price + 50) / 100)', to: 'Math.floor((qty100 * price) / 100)' },
  total_skip: { file: 'EngFee.gs', from: '(lines || []).forEach(function (l) { t += Number(l.amount) || 0; });', to: '(lines || []).slice(1).forEach(function (l) { t += Number(l.amount) || 0; });' },
  void_no_recalc: { file: 'EngFee.gs', from: 's.total = engStmtSum_(st, s);\n      if (!s.fee_ids.length)', to: 'if (!s.fee_ids.length)' },
  due_days: { file: 'EngFee.gs', from: 'engAddDays_(confirmedOn, days)', to: 'engAddDays_(confirmedOn, days + 1)' },
  month_end: { file: 'EngFee.gs', from: 'f.fee_on <= end', to: 'f.fee_on < end' },
  change_state: { file: 'EngCalc.gs', from: "c.state === 'signed' || c.state === 'work' || c.state === 'done'", to: "c.state === 'signed' || c.state === 'work'" },
  over_one: { file: 'EngCalc.gs', from: 'else if (over > 0) line =', to: 'else if (over > 1) line =' }
};
const read = sourceReader(MUTATIONS);

const R = seeded();
const { SEED, ri, pick, chance, shuffle } = R;
const C = checker(SEED, 'test/dd/eng_fee_random.mjs');
console.log('E2E_SEED=' + SEED);
const cover = {};
const hit = (k) => { cover[k] = (cover[k] || 0) + 1; };

// ---- 自己的日期與金額工具 ----
const DAY = 86400000;
const toMs = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const addDays = (d, n) => iso(toMs(d) + n * DAY);
const diffDays = (a, b) => Math.round((toMs(b) - toMs(a)) / DAY);
const prevMonth = (d) => iso(toMs(d.slice(0, 7) + '-01') - DAY).slice(0, 7);
const nextMonth = (m) => iso(toMs(m + '-28') + 7 * DAY).slice(0, 7);
const monthEnd = (m) => addDays(nextMonth(m) + '-01', -1);
/** 每列金額＝數量×單價，四捨五入到元（用 BigInt 算，跟受測的浮點寫法分開） */
const lineAmount = (q100, price) => Number((BigInt(q100) * BigInt(price) + 50n) / 100n);
const genQ100 = () => pick([50, 100, 150, 250, ri(1, 20) * 100, ri(1, 40) * 50, ri(1, 999), ri(1, 40) * 25, 999999]);
const genPrice = () => pick([0, 1, 3, 99, 101, 333, 999, ri(1, 5000), ri(1, 5000) * 100 + 99, 9999999]);

// ============================================================
// 甲段：費用明細計算與日期（大量純計算）
// ============================================================
const PURE_N = 2000;
const base = buildWorld();
if (process.env.E2E_MUTATE) applyMutation(base.sb);
function applyMutation(sb) {
  const name = process.env.E2E_MUTATE, m = MUTATIONS[name];
  if (!m) throw new Error('不認得的 E2E_MUTATE=' + name);
  vm.runInContext(read(path.join(GAS, m.file)), sb, { filename: m.file });
}
{
  const sb = base.sb;
  for (let n = 0; n < PURE_N; n++) {
    const fault = pick(['', '', '', '', '', 'qty3', 'qty0', 'qtyNeg', 'qtyStr', 'qtyBig', 'priceDec', 'priceStr', 'priceNeg', 'priceBig', 'zeroTotal', 'bigLine', 'bigTotal', 'noLines', 'tooMany', 'noName', 'noUnit']);
    const k = fault === 'tooMany' ? 51 : pick([1, 1, 2, 3, ri(1, 8), 50]);
    const lines = [], q = [], pr = [];
    for (let i = 0; i < k; i++) { q.push(pick([50, 150, ri(1, 3000), ri(1, 20) * 100])); pr.push(pick([0, 1, 99, 333, 999, ri(1, 20000)])); }
    if (fault === '' && chance(0.3)) { q[0] = genQ100(); pr[0] = genPrice(); }
    for (let i = 0; i < k; i++) lines.push({ name: '示範項' + i, unit: '式', qty: q[i] / 100, price: pr[i], amount: ri(0, 9), total: 1 });
    const at = ri(0, k - 1);
    if (fault === 'qty3') lines[at].qty = ri(1, 999) + 0.001 * ri(1, 9);
    if (fault === 'qty0') lines[at].qty = 0;
    if (fault === 'qtyNeg') lines[at].qty = -1.5;
    if (fault === 'qtyStr') lines[at].qty = '1.5';
    if (fault === 'qtyBig') lines[at].qty = 10000;
    if (fault === 'priceDec') lines[at].price = 10.5;
    if (fault === 'priceStr') lines[at].price = '1,200';
    if (fault === 'priceNeg') lines[at].price = -1;
    if (fault === 'priceBig') lines[at].price = 10000000;
    if (fault === 'noName') lines[at].name = ' ';
    if (fault === 'noUnit') lines[at].unit = '';
    if (fault === 'zeroTotal') lines.forEach((l) => { l.price = 0; });
    if (fault === 'bigLine') { lines[at].qty = 9999.99; lines[at].price = 9999999; }
    if (fault === 'bigTotal') { lines.length = 0; for (let i = 0; i < 2; i++) lines.push({ name: '大', unit: '式', qty: 10, price: ri(5100000, 9999999) }); }
    let want;
    if (fault === 'noLines') want = { error: 'bad_request' };
    else if (fault === 'tooMany' || fault === 'noName' || fault === 'noUnit') want = { error: 'bad_request' };
    else if (/^qty/.test(fault)) want = { error: 'bad_qty' };
    else if (/^price/.test(fault)) want = { error: 'amount_invalid' };
    else {
      const amts = lines.map((l) => lineAmount(Math.round(l.qty * 100), l.price));
      const total = amts.reduce((a, b) => a + b, 0);
      want = amts.some((a) => a > 99999999) || total < 1 || total > 99999999 ? { error: 'bad_amount' } : { total, amounts: amts };
    }
    const r = sb.engFeeCalc_(fault === 'noLines' ? [] : lines, () => null);
    C.eq(r.ok ? { total: r.total, amounts: Array.from(r.lines, (l) => l.amount) } : { error: r.error }, want, '甲 #' + n + ' 費用明細（' + (fault || '正常') + '）', { lines: lines.slice(0, 4) });
    hit('calc_' + (want.error || 'ok'));

    const d = addDays('2027-01-01', ri(-400, 900));
    const m = d.slice(0, 7), days = pick([1, 15, 30, 90, ri(1, 90)]);
    C.eq([sb.engMonthEnd_(m), sb.engStmtDeadline_(m), sb.engStmtDueOn_(d, days), sb.engPrevMonth_(d)],
      [monthEnd(m), addDays(nextMonth(m) + '-01', 4), addDays(d, days), prevMonth(d)], '甲 #' + n + ' 月底／確認期限／付款期限／上月 ' + d);
    const today = addDays(d, ri(-20, 40));
    C.eq(sb.engStmtOverdueDays_(d, today), Math.max(0, diffDays(d, today)), '甲 #' + n + ' 逾期天數');
  }
  // 兩列各有毛病時，排前面的那一列決定錯誤碼與紅框（使用者照紅框改一格、再送出會指到下一格）
  const big = { name: '大', unit: '式', qty: 100, price: 9999999 };
  const gone = { item_id: 'EI-DDGONE00000-0001', qty: 1, price: 1 };
  const first = (lines) => { const r = sb.engFeeCalc_(lines, () => null); return [r.error, r.field]; };
  C.eq(first([big, gone]), ['bad_amount', 'lines[0].qty'], '甲 超額列在前、作廢品項在後');
  C.eq(first([gone, big]), ['bad_item', 'lines[0].item_id'], '甲 作廢品項在前、超額列在後');
}

// ============================================================
// 乙段：整套流程（多個世界，每個世界連續隨機操作）
// ============================================================
const WORLDS = 6, STEPS = 420;
const PLANS = ['2026-11-03', '2026-11-17', '2026-11-24', '2026-12-21', '2027-01-12', '2027-01-19', '2027-01-26', '2027-01-29'];
const FEE_STATES_OPEN = ['draft', 'signed'];

function runWorld(wi) {
  const w = wi === 0 ? base : buildWorld();
  const sb = w.sb;
  // 後端的單號尾碼用 Math.random：換成跟種子走的，同一個 E2E_SEED 才能完全重現（單號影響「同時建立的兩張草稿留哪張」）
  let idr = (SEED + wi * 7919) >>> 0;
  vm.runInContext('(function (f) { Math.random = f; })', sb)(() => { idr = (Math.imul(idr, 1664525) + 1013904223) >>> 0; return idr / 4294967296; });
  if (wi > 0 && process.env.E2E_MUTATE) applyMutation(sb);
  const P = (a, p) => w.post(a, p || {}, w.admin);
  let seq = 0;
  const ID = (pre) => { seq++; return pre + '-DD' + String(wi) + String(seq).padStart(5, '0') + '-' + String(seq % 10000).padStart(4, '0'); };
  let today = pick(['2027-01-02', '2027-01-28', '2027-02-27', '2028-02-25', '2027-12-20']);
  let ms = 0;
  const tick = () => { ms += 1000; w.clock.ms = Date.parse(today + 'T04:00:00Z') + (ms % 3600000); };
  tick();
  if (!P('engSetup').ok || !P('engExtSetup', { feature: 'fee' }).ok) throw new Error('初始化失敗');
  const actor = sb.engEnter_(w.admin, 'edit').actor;
  let fileSeq = 0;
  const upload = () => {
    fileSeq++;
    const hex = crypto.createHash('sha256').update('dd' + wi + '-' + fileSeq).digest('hex');
    const r = sb.engFileRegister_(actor, { kind: 'doc', mime: 'application/pdf', bytes: 1000 + fileSeq, sha256: hex, name: 'x' });
    const c = r.ok && sb.engFileCommit_(r.id, { bytes: 1000 + fileSeq, sha256: hex });
    if (!c || !c.ok) throw new Error('假上傳失敗');
    return r.id;
  };
  const table = (n) => Array.from(sb.engStore_().all(n));
  const stores = P('engExtMe').data.sites.filter((s) => s.kind === 'store').map((s) => ({ site: s.site, unit: s.site.slice(2), name: s.name }));
  const SHOPS = shuffle(stores.slice()).slice(0, 4);
  const storeName = Object.fromEntries(stores.map((s) => [s.unit, s.name]));

  // ---- 帳本 ----
  const M = { prices: {}, fees: {}, stmts: {}, projects: {}, changes: {}, bills: {}, feeGen: {}, dueDays: 15, dueAt: null };
  const where = () => 'W' + wi + ' 第 ' + step + ' 步 ' + op + ' 今天 ' + today;
  let step = -1, op = 'init';

  const key = (site) => {
    if (site.startsWith('P:')) { const p = M.projects[site.slice(2)]; if (p && !p.voided && p.unit) return 'U:' + p.unit; }
    return site;
  };
  const siteName = (site) => {
    const k = key(site);
    if (k.startsWith('U:')) return storeName[k.slice(2)] || k.slice(2);
    const p = M.projects[k.slice(2)];
    return p && !p.voided ? p.name : '（已作廢的專案）';
  };
  const liveProjects = () => Object.values(M.projects).filter((p) => !p.voided);
  const anySite = () => (chance(0.35) && liveProjects().length ? 'P:' + pick(liveProjects()).id : pick(SHOPS).site);

  function newProject() {
    const id = ID('EP'), unit = chance(0.4) ? pick(SHOPS).unit : '', name = '示範新店' + seq, budget = pick([0, 1000, ri(1, 40) * 100000, 999999999]);
    const r = P('engProjectCreate', { id, store_name: name, brand: 'mzt', kind: '直營店', unit, budget, plans: PLANS });
    if (!r.ok) throw new Error('建專案失敗 ' + JSON.stringify(r));
    M.projects[id] = { id, unit, name, budget, voided: false };
  }

  // ---- 對帳單產生（規格 4.2） ----
  const nonVoidStmts = () => Object.values(M.stmts).filter((s) => s.state !== 'void');
  function modelGenerate(month, only, genBy, onlyFees) {
    const end = monthEnd(month), groups = {}, stmtsOf = {}, out = { created: [], refreshed: [], skipped: [], merged: [] };
    Object.values(M.fees).forEach((f) => {
      if (f.state !== 'signed' || f.stmt !== '' || f.feeOn > end || (onlyFees && !onlyFees[f.id])) return;
      const k = key(f.site);
      if (only && k !== only) return;
      (groups[k] = groups[k] || []).push(f);
    });
    Object.values(M.stmts).forEach((s) => {
      if (s.month !== month) return;
      const k = key(s.siteKey);
      if (only && k !== only) return;
      (stmtsOf[k] = stmtsOf[k] || []).push(s);
    });
    const keys = new Set(Object.keys(groups));
    Object.entries(stmtsOf).forEach(([k, l]) => { if (l.filter((s) => s.state === 'draft').length > 1) keys.add(k); });
    [...keys].sort().forEach((k) => {
      const add = (groups[k] || []), same = stmtsOf[k] || [];
      const locked = same.some((s) => s.state === 'confirmed' || s.state === 'paid');
      const drafts = same.filter((s) => s.state === 'draft').sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1));
      if (locked) { if (add.length) { out.skipped.push({ siteKey: k, reason: 'locked' }); hit('gen_skipped_locked'); } return; }
      if (drafts.length) {
        const main = drafts[0];
        drafts.slice(1).forEach((o) => {
          const moved = o.feeIds.filter((id) => M.fees[id].stmt === o.id && M.fees[id].state === 'signed');
          moved.forEach((id) => { M.fees[id].stmt = main.id; if (!main.feeIds.includes(id)) main.feeIds.push(id); });
          o.state = 'void'; o.voidReason = '已併入 ' + main.id;
          out.merged.push({ id: o.id, into: main.id });
          hit('gen_merged');
        });
        add.forEach((f) => { f.stmt = main.id; if (!main.feeIds.includes(f.id)) main.feeIds.push(f.id); });
        main.total = main.feeIds.reduce((t, id) => t + M.fees[id].total, 0);
        main.siteKey = k; main.siteName = siteName(k);
        if (add.length) { out.refreshed.push({ siteKey: k, total: main.total, feeN: main.feeIds.length, added: add.length }); hit('gen_refreshed'); }
        return;
      }
      if (!add.length) return;
      const rev = 1 + Math.max(0, ...same.map((s) => s.rev));
      const voids = same.filter((s) => s.state === 'void');
      const top = voids.length ? Math.max(...voids.map((s) => s.rev)) : 0;
      const s = { id: null, siteKey: k, siteName: siteName(k), month, rev, feeIds: add.map((f) => f.id), total: add.reduce((t, f) => t + f.total, 0), state: 'draft', genBy,
        dueOn: '', confirmedOn: '', paidOn: '', voidReason: '', replacesAny: voids.filter((v) => v.rev === top).map((v) => v.id), replaces: '', createdAt: '' };
      out.created.push({ siteKey: k, rev, total: s.total, feeN: s.feeIds.length, obj: s });
      hit('gen_created'); if (rev > 1) hit('gen_rev2');
    });
    if (!only) M.feeGen[month] = true;
    return out;
  }
  /** 新開的單編號是後端給的：用（月份、歸戶鍵、版次）在後端找回來掛到帳本上 */
  function adopt(created) {
    const rows = table('eng_stmts').filter((r) => !M.stmts[r.id]);
    created.forEach((x) => {
      const i = rows.findIndex((r) => r.month === x.obj.month && r.site_key === x.siteKey && r.rev === x.rev);
      if (i < 0) { C.ok(false, where() + ' 後端沒有開出應有的對帳單', x); return; }
      const r = rows.splice(i, 1)[0], s = x.obj;
      s.id = r.id;
      s.createdAt = r.created_at;
      s.replaces = s.replacesAny.includes(r.replaces) ? r.replaces : (s.replacesAny[0] || '');
      M.stmts[r.id] = s;
      s.feeIds.forEach((id) => { M.fees[id].stmt = r.id; });
    });
    C.ok(rows.length === 0, where() + ' 後端多開了對帳單', rows.map((r) => [r.month, r.site_key, r.rev, r.total]));
  }

  // ---- 全表比對 ----
  function compare() {
    const fees = {}, stmts = {};
    table('eng_fees').forEach((f) => { fees[f.id] = [f.site, f.fee_on, f.total, f.state, f.stmt_id || '']; });
    table('eng_stmts').forEach((s) => { stmts[s.id] = [s.site_key, s.site_name, s.month, s.rev, Array.from(s.fee_ids).slice().sort(), s.total, s.state, s.due_on || '', s.confirmed_on || '', s.paid_on || '', s.void_reason || '', s.replaces || '', s.gen_by]; });
    const wf = {}, ws = {};
    Object.values(M.fees).forEach((f) => { wf[f.id] = [f.site, f.feeOn, f.total, f.state, f.stmt]; });
    Object.values(M.stmts).forEach((s) => { ws[s.id] = [s.siteKey, s.siteName, s.month, s.rev, s.feeIds.slice().sort(), s.total, s.state, s.dueOn, s.confirmedOn, s.paidOn, s.voidReason, s.replaces, s.genBy]; });
    Object.keys(wf).concat(Object.keys(fees).filter((k) => !wf[k])).forEach((id) => C.ok(stable(fees[id]) === stable(wf[id]), where() + ' 費用 ' + id, { got: fees[id], want: wf[id] }));
    Object.keys(ws).concat(Object.keys(stmts).filter((k) => !ws[k])).forEach((id) => C.ok(stable(stmts[id]) === stable(ws[id]), where() + ' 對帳單 ' + id, { got: stmts[id], want: ws[id] }));
    // 有效對帳單的合計＝裡面每筆費用合計的加總
    Object.values(M.stmts).filter((s) => s.state !== 'void').forEach((s) => {
      const row = stmts[s.id];
      if (row) C.eq(row[5], row[4].reduce((t, id) => t + (fees[id] ? fees[id][2] : 0), 0), where() + ' 對帳單 ' + s.id + ' 合計＝各筆加總');
    });
  }

  const verOf = (t, id) => { const r = table(t).find((o) => o.id === id); return r ? r.ver : 0; };
  const expectR = (r, want, label) => C.eq(r.ok ? 'ok' : r.error, want, where() + ' ' + label + ' 回應', r.ok ? undefined : r.message);
  const stale = () => chance(0.04);

  // ---- 操作：單價表 ----
  function opPrice() {
    const items = Object.values(M.prices);
    const kind = !items.length ? 'new' : pick(['new', 'set', 'set', 'void']);
    const eff = addDays(today, ri(-90, 60));
    if (kind === 'new') {
      const id = ID('EI'), price = genPrice(), name = '示範品項' + seq;
      const r = P('engPriceSave', { id, item_id: id, name, unit: '式', price, eff_from: eff });
      expectR(r, 'ok', '新品項');
      M.prices[id] = { id, name, unit: '式', vers: [{ id, price, eff, active: true }] };
      return;
    }
    const it = pick(items);
    if (kind === 'set') {
      const id = ID('EI'), price = genPrice(), dup = chance(0.15) && it.vers.some((v) => v.active);
      const on = dup ? pick(it.vers.filter((v) => v.active)).eff : eff;
      const want = it.vers.some((v) => v.active && v.eff === on) ? 'price_dup_date' : 'ok';
      expectR(P('engPriceSet', { id, item_id: it.id, price, eff_from: on }), want, '調價');
      if (want === 'ok') it.vers.push({ id, price, eff: on, active: true });
      hit('price_' + want);
      return;
    }
    const act = it.vers.filter((v) => v.active);
    if (!act.length) return;
    const v = pick(act);
    expectR(P('engPriceVoid', { id: v.id, ver: verOf('eng_prices', v.id), reason: '示範打錯' }), 'ok', '作廢價格');
    v.active = false; hit('price_void');
  }
  const tableAt = (it, d) => { const l = it.vers.filter((v) => v.active && v.eff <= d).sort((a, b) => (a.eff < b.eff ? 1 : -1)); return l.length ? l[0].price : null; };

  function genLines(feeOn) {
    const k = pick([1, 1, 2, 3, ri(1, 6)]), send = [], want = [];
    const items = Object.values(M.prices);
    for (let i = 0; i < k; i++) {
      const q = pick([50, 150, 250, 100, ri(1, 12) * 50, ri(1, 3000)]);
      if (items.length && chance(0.45)) {
        const it = pick(items), dead = !it.vers.some((v) => v.active);
        const t = tableAt(it, feeOn), price = t !== null && chance(0.6) ? t : pick([ri(1, 3000), 999, 333]);
        send.push({ item_id: it.id, qty: q / 100, price });
        want.push({ item_id: it.id, name: it.name, unit: it.unit, qty: q / 100, price, amount: lineAmount(q, price), table_price: t, dead });
        hit(t === null ? 'line_item_not_effective' : t === price ? 'line_item_price' : 'line_item_diff');
      } else {
        const price = pick([0, 1, 99, 333, 999, ri(1, 30000)]), name = '自由項' + i;
        send.push({ name, unit: '次', qty: q / 100, price });
        want.push({ item_id: '', name, unit: '次', qty: q / 100, price, amount: lineAmount(q, price), table_price: null });
      }
      if (q % 100 === 50) hit('qty_half');
    }
    return { send, want };
  }

  // ---- 操作：費用新增／修改（含改店） ----
  function opFeeSave(edit) {
    const drafts = Object.values(M.fees).filter((f) => f.state === (chance(0.85) ? 'draft' : pick(['signed', 'billed', 'void'])));
    const f = edit && drafts.length ? pick(drafts) : null;
    const id = f ? f.id : ID('EF');
    const fault = chance(0.14) ? pick(['future', 'bad_qty', 'bad_price', 'zero', 'no_title', 'stale']) : '';
    const feeOn = fault === 'future' ? addDays(today, ri(61, 90)) : pick([addDays(today, ri(-75, 0)), addDays(today, ri(-75, 0)), addDays(today, ri(0, 60)), monthEnd(prevMonth(today)), prevMonth(today) + '-01', addDays(today, 60)]);
    const site = f && chance(0.6) ? f.site : anySite();
    const { send, want } = genLines(feeOn);
    let title = '示範費用' + seq;
    if (fault === 'bad_qty') send[0].qty = pick([0, 1.234, -1, '2']);
    if (fault === 'bad_price') send[0].price = pick([1.5, -3, '1,200', 10000000]);
    if (fault === 'zero') send.forEach((l) => { l.price = 0; });
    if (fault === 'no_title') title = '';
    const body = { id, site, title, fee_on: feeOn, lines: send };
    if (f) body.ver = fault === 'stale' && f ? 999 : verOf('eng_fees', f.id);
    let exp = 'ok', expField = '';
    const total = want.reduce((t, l) => t + l.amount, 0);
    if (fault === 'no_title') exp = 'bad_request';
    else if (fault === 'future') exp = 'bad_date';
    else if (f && fault === 'stale') exp = 'conflict';
    else if (f && f.state !== 'draft') exp = 'bad_state';
    else if (site.startsWith('P:') && M.projects[site.slice(2)].voided) { exp = 'bad_request'; hit('fee_on_void_project'); }   // 3.3：site 要有效
    else {
      // 逐列檢查（4.1、engFeeSave 的 field＝哪一格）：第一個不合的列決定錯誤碼與紅框。
      // 一列之內：品項 → 數量 → 單價 → 這一列金額 ≤99,999,999；每一列都過了才看合計。
      for (let i = 0; i < want.length && exp === 'ok'; i++) {
        const bad = want[i].dead ? ['bad_item', 'item_id']
          : i === 0 && fault === 'bad_qty' ? ['bad_qty', 'qty']
            : i === 0 && fault === 'bad_price' ? ['amount_invalid', 'price']
              : fault !== 'zero' && want[i].amount > 99999999 ? ['bad_amount', 'qty'] : null;
        if (bad) { exp = bad[0]; expField = 'lines[' + i + '].' + bad[1]; }
      }
      if (exp === 'ok' && (fault === 'zero' || total < 1 || total > 99999999)) { exp = 'bad_amount'; expField = 'lines'; }
    }
    const r = P('engFeeSave', body);
    expectR(r, exp, f ? '改費用' : '新費用');
    if (expField) C.eq(r.field, expField, where() + ' ' + (f ? '改費用' : '新費用') + ' 紅框是哪一格', r.message);
    hit('fee_' + exp);
    if (exp !== 'ok' || !r.ok) return;
    if (f && f.site !== site) hit('fee_change_site');
    const got = Array.from(table('eng_fees').find((o) => o.id === id).lines, (l) => ({ item_id: l.item_id, name: l.name, unit: l.unit, qty: l.qty, price: l.price, amount: l.amount, table_price: l.table_price }));
    const exl = want.map(({ dead, ...l }) => l);
    C.eq(got, exl, where() + ' 費用 ' + id + ' 明細逐列');
    C.eq([r.data.fee.total, r.data.fee.siteKey, r.data.fee.store], [total, key(site), siteName(site)], where() + ' 費用回傳合計與店');
    C.eq(Array.from(r.data.fee.lines, (l) => [l.amount, l.tablePrice, l.diff]), exl.map((l) => [l.amount, l.table_price, l.table_price !== null && l.table_price !== l.price]), where() + ' 費用回傳各列');
    M.fees[id] = { id, site, feeOn, total, state: 'draft', stmt: '', lines: exl, title, signedOn: '' };
  }

  function opSign() {
    const pool = Object.values(M.fees).filter((f) => f.state === (chance(0.92) ? 'draft' : pick(['signed', 'void'])));
    if (!pool.length) return;
    const f = pick(pool), future = chance(0.04), on = future ? addDays(today, ri(1, 5)) : addDays(today, -ri(0, 10));
    let exp = 'ok';
    if (future) exp = 'bad_date';
    else if (f.state !== 'draft') exp = 'bad_state';
    else if (f.site.startsWith('P:') && M.projects[f.site.slice(2)].voided) exp = 'project_void';
    expectR(P('engFeeSign', { id: f.id, ver: verOf('eng_fees', f.id), signed_on: on, files: [upload()] }), exp, '簽回 ' + f.id);
    hit('sign_' + exp);
    if (exp === 'ok') { f.state = 'signed'; f.signedOn = on; }
  }

  function opFeeVoid() {
    const inStmt = Object.values(M.fees).filter((f) => f.stmt !== '');
    const all = Object.values(M.fees);
    if (!all.length) return;
    const f = inStmt.length && chance(0.6) ? pick(inStmt) : pick(all);
    const s = f.stmt ? M.stmts[f.stmt] : null;
    const exp = f.state === 'billed' || (s && s.state !== 'draft') ? 'bad_state' : f.state === 'void' ? 'bad_state' : 'ok';
    expectR(P('engFeeVoid', { id: f.id, ver: verOf('eng_fees', f.id), reason: '示範作廢' }), exp, '作廢費用 ' + f.id);
    hit('feevoid_' + exp);
    if (exp !== 'ok') return;
    f.state = 'void';
    if (s) {
      s.feeIds = s.feeIds.filter((x) => x !== f.id);
      s.total = s.feeIds.reduce((t, x) => t + M.fees[x].total, 0);
      if (!s.feeIds.length) { s.state = 'void'; s.voidReason = '裡面的費用都作廢了'; hit('stmt_emptied'); } else hit('stmt_shrunk');
    }
    f.stmt = '';
  }

  // ---- 操作：產生、排程、確認、作廢、付款 ----
  function opGenerate() {
    const r0 = ri(1, 100);
    const month = r0 <= 6 ? pick([today.slice(0, 7), nextMonth(today.slice(0, 7))]) : r0 <= 75 ? prevMonth(today) : prevMonth(prevMonth(today) + '-01');
    const only = chance(0.25) ? anySite() : '';
    if (month > prevMonth(today)) { expectR(P('engStmtGenerate', { month }), 'bad_month', '產生未過完的月份'); hit('gen_bad_month'); return; }
    const plan = modelGenerate(month, only ? key(only) : '', 'manual');
    const r = P('engStmtGenerate', { month, site_key: only });
    expectR(r, 'ok', '產生 ' + month);
    if (!r.ok) return;
    adopt(plan.created);
    const d = r.data, byKey = (a, b) => (a.siteKey < b.siteKey ? -1 : 1);
    C.eq(Array.from(d.created, (x) => ({ siteKey: x.siteKey, rev: x.rev, total: x.total, feeN: x.feeN })).sort(byKey), plan.created.map(({ obj, ...x }) => x).sort(byKey), where() + ' 產生回傳：新開');
    C.eq(Array.from(d.refreshed, (x) => ({ siteKey: x.siteKey, total: x.total, feeN: x.feeN, added: x.added })).sort(byKey), plan.refreshed.slice().sort(byKey), where() + ' 產生回傳：補進');
    C.eq(Array.from(d.skipped, (x) => ({ siteKey: x.siteKey, reason: x.reason })).sort(byKey), plan.skipped.slice().sort(byKey), where() + ' 產生回傳：略過');
    C.eq(Array.from(d.merged, (x) => x.id + '>' + x.into).sort(), plan.merged.map((x) => x.id + '>' + x.into).sort(), where() + ' 產生回傳：合併');
  }
  function opJob() {
    const month = prevMonth(today), done = M.feeGen[month];
    const plan = done ? null : modelGenerate(month, '', 'auto');
    const r = sb.engFeeMonthJob_(today);
    expectR(r, 'ok', '排程 ' + month);
    if (!r.ok) return;
    if (done) { C.eq(r.data.skipped, 'done', where() + ' 排程同月不重做'); hit('job_done'); return; }
    adopt(plan.created);
    C.eq(r.data.created.length, plan.created.length, where() + ' 排程新開張數');
    hit('job_run');
  }
  const pickStmt = (want) => {
    const all = Object.values(M.stmts);
    const good = all.filter((s) => want.includes(s.state));
    return good.length && chance(0.85) ? pick(good) : all.length ? pick(all) : null;
  };
  function opConfirm() {
    const s = pickStmt(['draft']);
    if (!s) return;
    const exp = stale() ? 'conflict' : s.state === 'draft' ? 'ok' : 'bad_state';
    const r = P('engStmtConfirm', { id: s.id, ver: exp === 'conflict' ? 999 : verOf('eng_stmts', s.id) });
    expectR(r, exp, '確認 ' + s.id);
    hit('confirm_' + exp);
    if (exp !== 'ok' || !r.ok) return;
    s.state = 'confirmed'; s.confirmedOn = today; s.dueOn = addDays(today, M.dueDays); s.siteName = siteName(s.siteKey);
    s.feeIds.forEach((id) => { M.fees[id].state = 'billed'; });
    s.total = s.feeIds.reduce((t, id) => t + M.fees[id].total, 0);
    s.snap = s.feeIds.map((id) => snapOf(M.fees[id]));
  }
  const snapOf = (f) => ({ feeId: f.id, feeOn: f.feeOn, title: f.title, total: f.total, items: f.lines.map((l) => ({ name: l.name, unit: l.unit, qty: l.qty, price: l.price, amount: l.amount })), signedOn: f.signedOn });
  function opStmtVoid() {
    const s = pickStmt(chance(0.15) ? ['paid'] : ['draft', 'confirmed']);
    if (!s) return;
    const exp = s.state === 'draft' || s.state === 'confirmed' ? 'ok' : 'bad_state';
    expectR(P('engStmtVoid', { id: s.id, ver: verOf('eng_stmts', s.id), reason: '示範重開' }), exp, '作廢對帳單 ' + s.id);
    hit('stmtvoid_' + exp + '_' + s.state);
    if (exp !== 'ok') return;
    s.feeIds.forEach((id) => { const f = M.fees[id]; if (f.stmt !== s.id) return; if (f.state === 'billed') f.state = 'signed'; f.stmt = ''; });
    s.state = 'void'; s.voidReason = '示範重開';
  }
  function opPay() {
    const paid = chance(0.65);
    const s = pickStmt(paid ? ['confirmed'] : ['paid']);
    if (!s) return;
    if (paid) {
      const bad = chance(0.18) ? pick(['future', 'early']) : '';
      const lo = s.confirmedOn || today;
      const on = bad === 'future' ? addDays(today, ri(1, 9)) : bad === 'early' ? addDays(lo, -ri(1, 5)) : addDays(lo, ri(0, Math.max(0, diffDays(lo, today))));
      const exp = on > today ? 'bad_date' : s.state !== 'confirmed' ? 'bad_state' : on < s.confirmedOn ? 'bad_date' : 'ok';
      expectR(P('engStmtPay', { id: s.id, ver: verOf('eng_stmts', s.id), paid: true, paid_on: on }), exp, '付款 ' + s.id);
      hit('pay_' + exp);
      if (exp === 'ok') { s.state = 'paid'; s.paidOn = on; }
    } else {
      const exp = s.state === 'paid' ? 'ok' : 'bad_state';
      expectR(P('engStmtPay', { id: s.id, ver: verOf('eng_stmts', s.id), paid: false, reason: '示範撤回' }), exp, '撤回付款 ' + s.id);
      hit('unpay_' + exp);
      if (exp === 'ok') { s.state = 'confirmed'; s.paidOn = ''; }
    }
  }
  function opDueDays() {
    const v = pick([1, 7, 15, 30, 90, ri(1, 90), 0, 91]);
    let r = P('engExtSettingSave', { key: 'fee_due_days', value: v, expected_at: M.dueAt || '' });
    if (!r.ok && r.error === 'conflict') r = P('engExtSettingSave', { key: 'fee_due_days', value: v, expected_at: r.current.updatedAt });
    const exp = v >= 1 && v <= 90 ? 'ok' : 'bad_request';
    expectR(r, exp, '付款天數 ' + v);
    if (r.ok) { M.dueDays = v; M.dueAt = r.data.updatedAt; hit('due_days_changed'); }
  }

  // ---- 操作：專案改對應門市（改店）、作廢專案（規格 4.2） ----
  function opRebind() {
    const pool = liveProjects();
    if (!pool.length) return;
    const withStmt = pool.filter((p) => Object.values(M.fees).some((f) => f.site === 'P:' + p.id && f.stmt !== ''));
    const p = withStmt.length && chance(0.8) ? pick(withStmt) : pick(pool);
    const myMonths = new Set(Object.values(M.fees).filter((f) => f.site === 'P:' + p.id && f.stmt !== '').map((f) => M.stmts[f.stmt].month));
    const crowded = SHOPS.filter((s) => s.unit !== p.unit && Object.values(M.stmts).some((x) => x.state === 'draft' && myMonths.has(x.month) && key(x.siteKey) === s.site)).map((s) => s.unit);
    const newUnit = crowded.length && chance(0.6) ? pick(crowded) : pick([...SHOPS.map((s) => s.unit), '']);
    const site = 'P:' + p.id, first = p.unit === '', drafts = new Set();
    let locked = false;
    if (newUnit !== p.unit) Object.values(M.fees).forEach((f) => {
      if (f.site !== site || f.stmt === '') return;
      const s = M.stmts[f.stmt];
      if (s.state === 'draft' && f.state === 'signed') { drafts.add(s.id); return; }
      if (first && (s.state === 'confirmed' || s.state === 'paid') && s.siteKey === site) { hit('rebind_first_keeps_confirmed'); return; }
      locked = true;
    });
    const exp = locked ? 'stmt_locked' : 'ok';
    const ver = table('eng_projects').find((o) => o.id === p.id).ver;
    const before = table('eng_stmts').map((r) => r.id);
    const r = P('engProjectSave', { id: p.id, ver, unit: newUnit });
    expectR(r, exp, '改對應門市 ' + p.id + ' ' + (p.unit || '（無）') + ' → ' + (newUnit || '（無）'));
    hit('rebind_' + exp);
    if (exp !== 'ok' || !r.ok) return;
    p.unit = newUnit;
    const newKey = key(site), moves = [], created = [];
    [...drafts].map((id) => M.stmts[id]).sort((a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : (a.id < b.id ? -1 : 1))).forEach((s) => {
      const mine = Object.values(M.fees).filter((f) => f.stmt === s.id && f.site === site);
      if (!mine.length) return;
      const set = Object.fromEntries(mine.map((f) => [f.id, true])), total = mine.reduce((t, f) => t + f.total, 0);
      const lockedThere = Object.values(M.stmts).some((x) => x.month === s.month && (x.state === 'confirmed' || x.state === 'paid') && key(x.siteKey) === newKey);
      if (!lockedThere && key(s.siteKey) === newKey) { s.siteKey = newKey; s.siteName = siteName(site); hit('rebind_whole_stmt'); }
      else {
        mine.forEach((f) => { f.stmt = ''; });
        const rest = s.feeIds.filter((id) => !set[id]);
        if (rest.length) { s.feeIds = rest; s.total = rest.reduce((t, id) => t + M.fees[id].total, 0); hit('rebind_stmt_rest'); }
        else { s.state = 'void'; s.voidReason = '專案改對應門市，費用改歸到「' + siteName(site) + '」'; hit('rebind_stmt_emptied'); }
      }
      const plan = modelGenerate(s.month, newKey, 'manual', set);
      created.push(...plan.created);
      // 這一輪新開的單要先認回來，下一個月份才接得上
      plan.created.forEach((x) => {
        const row = table('eng_stmts').find((z) => !M.stmts[z.id] && !before.includes(z.id) && z.month === x.obj.month && z.site_key === x.siteKey && z.rev === x.rev);
        if (!row) { C.ok(false, where() + ' 改店後應有新草稿', x); return; }
        x.obj.id = row.id;
        x.obj.createdAt = row.created_at;
        x.obj.replaces = x.obj.replacesAny.includes(row.replaces) ? row.replaces : (x.obj.replacesAny[0] || '');
        M.stmts[row.id] = x.obj;
        x.obj.feeIds.forEach((id) => { M.fees[id].stmt = row.id; });
      });
      moves.push({ month: s.month, feeN: mine.length, total, from: s.id, to: M.fees[mine[0].id].stmt });
      if (!M.fees[mine[0].id].stmt) hit('rebind_wait_next_month');
    });
    C.eq(Array.from(r.data.feeMoves || [], (x) => ({ month: x.month, feeN: x.feeN, total: x.total, from: x.from, to: x.to })), moves, where() + ' 改店回傳的搬移清單');
    C.eq(table('eng_stmts').filter((z) => !M.stmts[z.id]).length, 0, where() + ' 改店沒有多開單');
  }
  function opProjVoid() {
    const pool = liveProjects();
    if (pool.length < 2) return;
    const p = pick(pool), site = 'P:' + p.id;
    let inStmt = false, open = 0;
    Object.values(M.fees).forEach((f) => {
      if (f.site !== site) return;
      const s = f.stmt ? M.stmts[f.stmt] : null;
      if (s && s.state !== 'void') inStmt = true; else if (f.state !== 'draft' && f.state !== 'void') open++;
    });
    const exp = inStmt ? 'stmt_active' : open ? 'fee_open' : 'ok';
    const ver = table('eng_projects').find((o) => o.id === p.id).ver;
    expectR(P('engProjectVoid', { id: p.id, ver, reason: '示範取消' }), exp, '作廢專案 ' + p.id);
    hit('projvoid_' + exp);
    if (exp === 'ok') { p.voided = true; newProject(); }
  }

  // ---- 操作：變更單、請款、原預算（spec.md D 節） ----
  const changesOf = (pid) => Object.values(M.changes).filter((c) => c.pid === pid);
  const billsOf = (pid) => Object.values(M.bills).filter((b) => b.pid === pid && !b.voided);
  function sumOf(p, budget) {
    const cs = changesOf(p.id).filter((c) => c.state !== 'void');
    const counted = cs.filter((c) => ['signed', 'work', 'done'].includes(c.state)), wait = cs.filter((c) => c.state === 'wait');
    const delta = counted.reduce((t, c) => t + c.amount, 0), billed = billsOf(p.id).reduce((t, b) => t + b.amount, 0);
    const base_ = budget === undefined ? p.budget : budget, est = base_ + delta;
    const money = (v) => String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const line = billed > est ? { text: '已請款超過預估總額 ' + money(billed - est), kind: 'bad' }
      : delta > 0 ? { text: '超出原預算 ' + money(delta), kind: 'bad' }
        : delta < 0 ? { text: '比原預算少 ' + money(-delta), kind: 'ok' } : { text: '在原預算內', kind: '' };
    return { delta, est, over: delta, countedN: counted.length, waitN: wait.length, waitAmt: wait.reduce((t, c) => t + c.amount, 0), unbilled: est - billed, billedPct: est > 0 ? Math.round(billed * 100 / est) : null, line, billed };
  }
  function checkProject(p, view) {
    if (!view) { C.ok(false, where() + ' 回應沒有帶專案', p.id); return; }
    const want = sumOf(p), { billed, ...sum } = want;
    C.eq([view.budget, view.billed, view.sum], [p.budget, billed, sum], where() + ' 專案 ' + p.id + ' 預算／已請款／加總');
    const cur = changesOf(p.id).filter((c) => c.state !== 'void').map((c) => [c.id, c.amount, c.state]).sort();
    C.eq(Array.from(view.changes, (c) => [c.id, c.amt, c.state]).sort(), cur, where() + ' 專案 ' + p.id + ' 變更單');
    C.eq(Array.from(view.bills, (b) => [b.id, b.amt]).sort(), billsOf(p.id).map((b) => [b.id, b.amount]).sort(), where() + ' 專案 ' + p.id + ' 請款');
    if (billed > want.est) hit('billed_over'); else if (want.delta > 0) hit('over_budget'); else if (want.delta < 0) hit('under_budget'); else hit('in_budget');
  }
  const genChangeAmount = (p) => pick([ri(1, 200000), -ri(1, 200000), -(p.budget + ri(1, 5000)) || -1, 99999999, -99999999, 38000]);
  function clampChange(v) { return Math.max(-99999999, Math.min(99999999, v)) || 1; }
  function opChange() {
    const pool = liveProjects();
    const p = pick(pool);
    const cs = changesOf(p.id).filter((c) => c.state !== 'void');
    // 簽回→通知→完工的鏈長，有走到一半的單就優先往下推
    const has = (st) => cs.some((c) => c.state === st);
    const act = !cs.length ? 'create' : has('work') && chance(0.35) ? 'done' : has('signed') && chance(0.3) ? 'notify' : pick(['create', 'create', 'save', 'sign', 'sign', 'sign', 'notify', 'done', 'void']);
    if (act === 'create') {
      const id = ID('EC'), bad = chance(0.1), amount = bad ? pick([0, 1.5, '38,000', 100000000, -100000000]) : clampChange(genChangeAmount(p));
      const r = P('engChangeCreate', { id, project_id: p.id, title: '示範變更' + seq, amount });
      expectR(r, bad ? 'amount_invalid' : 'ok', '開變更單 ' + amount);
      hit('change_create_' + (bad ? 'invalid' : amount < 0 ? 'minus' : 'plus'));
      if (!bad && r.ok) { M.changes[id] = { id, pid: p.id, amount, state: 'wait', opened: today, signed: '', notified: '' }; checkProject(p, r.data.project); }
      return;
    }
    const want = { save: 'wait', sign: 'wait', notify: 'signed', done: 'work', void: 'wait' }[act];
    const good = cs.filter((c) => c.state === want);
    const c = good.length && chance(0.85) ? pick(good) : pick(cs);
    const ver = verOf('eng_changes', c.id);
    let r, exp = 'ok', apply;
    if (act === 'save') {
      const amount = clampChange(genChangeAmount(p));
      exp = c.state === 'wait' ? 'ok' : 'bad_state';
      r = P('engChangeSave', { id: c.id, ver, amount });
      apply = () => { c.amount = amount; };
    } else if (act === 'sign') {
      const on = c.opened < today && chance(0.5) ? c.opened : today;
      const neg = sumOf(p).est + c.amount < 0;
      exp = c.state !== 'wait' ? 'bad_state' : neg ? 'bad_amount' : 'ok';
      r = P('engChangeSign', { id: c.id, ver, signed_on: on, files: [upload()] });
      apply = () => { c.state = 'signed'; c.signed = on; };
    } else if (act === 'notify') {
      exp = c.state === 'wait' ? 'not_signed' : c.state === 'signed' ? 'ok' : 'bad_state';
      r = P('engChangeNotify', { id: c.id, ver });
      apply = () => { c.state = 'work'; c.notified = today; };
    } else if (act === 'done') {
      exp = c.state === 'work' ? 'ok' : 'bad_state';
      r = P('engChangeDone', { id: c.id, ver, finished_on: today });
      apply = () => { c.state = 'done'; };
    } else {
      exp = c.state === 'wait' ? 'ok' : 'bad_state';
      r = P('engChangeVoid', { id: c.id, ver, reason: '示範不做' });
      apply = () => { c.state = 'void'; };
    }
    expectR(r, exp, '變更單 ' + act + '（' + c.state + '）');
    hit('change_' + act + '_' + exp);
    if (exp === 'ok' && r.ok) { apply(); checkProject(p, r.data.project); }
  }
  function opBill() {
    const pool = liveProjects();
    const p = pick(pool);
    const bs = billsOf(p.id);
    if (bs.length && chance(0.3)) {
      const b = pick(bs);
      const r = P('engBillVoid', { id: b.id, ver: verOf('eng_bills', b.id), reason: '示範作廢' });
      expectR(r, 'ok', '作廢請款');
      if (r.ok) { b.voided = true; checkProject(p, r.data.project); }
      hit('bill_void');
      return;
    }
    const id = ID('EB'), bad = chance(0.1) ? pick(['amount', 'date']) : '';
    const est = sumOf(p).est;
    const amount = bad === 'amount' ? pick([0, -1, 1.5, 100000000]) : Math.max(1, Math.min(99999999, pick([ri(1, 300000), est, est + 1, Math.round(est / 2), 99999999])));
    const on = bad === 'date' ? addDays(today, ri(1, 9)) : addDays(today, -ri(0, 40));
    const r = P('engBillAdd', { id, project_id: p.id, billed_on: on, amount });
    expectR(r, bad === 'amount' ? 'amount_invalid' : bad === 'date' ? 'bad_date' : 'ok', '登錄請款 ' + amount);
    hit('bill_' + (bad || 'ok'));
    if (!bad && r.ok) { M.bills[id] = { id, pid: p.id, amount, voided: false }; checkProject(p, r.data.project); }
  }
  function opBudget() {
    const minus = liveProjects().filter((x) => sumOf(x).delta < -1);      // 追減中的專案：原預算改太低會讓預估總額變負
    const p = minus.length && chance(0.6) ? pick(minus) : pick(liveProjects());
    const d0 = sumOf(p).delta;
    const budget = d0 < -1 && chance(0.4) ? ri(0, -d0 - 1) : pick([0, p.budget, ri(0, 30) * 100000, ri(0, 300000), 999999999, -1, 1000000000]);
    const reason = chance(0.8) ? '示範追加' : '';
    const invalid = budget < 0 || budget > 999999999;
    const exp = invalid ? 'amount_invalid' : budget !== p.budget && !reason ? 'need_reason' : budget !== p.budget && sumOf(p, budget).est < 0 ? 'bad_amount' : 'ok';
    const ver = table('eng_projects').find((o) => o.id === p.id).ver;
    const r = P('engProjectSave', { id: p.id, ver, budget, reason });
    expectR(r, exp, '改原預算 ' + budget);
    hit('budget_' + exp);
    if (exp === 'ok' && r.ok) { p.budget = budget; checkProject(p, r.data.project); }
  }

  // ---- 讀取比對 ----
  function readStmts() {
    const month = chance(0.7) ? prevMonth(today) : prevMonth(prevMonth(today) + '-01');
    const r = P('engStmtList', { month });
    expectR(r, 'ok', '對帳單清單 ' + month);
    if (!r.ok) return;
    const all = Object.values(M.stmts).filter((s) => s.month === month), live = all.filter((s) => s.state !== 'void');
    const over = (s) => (s.state === 'confirmed' ? Math.max(0, diffDays(s.dueOn, today)) : 0);
    const sum = (l) => l.reduce((t, s) => t + s.total, 0), conf = live.filter((s) => s.state === 'confirmed');
    C.eq(r.data.sum, { draftN: live.filter((s) => s.state === 'draft').length, confirmedN: conf.length, paidN: live.filter((s) => s.state === 'paid').length,
      overdueN: conf.filter((s) => over(s) > 0).length, voidN: all.length - live.length, total: sum(live), unpaid: sum(conf) }, where() + ' 清單合計 ' + month);
    C.eq(r.data.deadline, addDays(nextMonth(month) + '-01', 4), where() + ' 確認期限');
    C.eq(Array.from(r.data.rows, (x) => [x.id, x.total, x.overdueDays, x.feeN, x.dueOn]).sort(), live.map((s) => [s.id, s.total, over(s), s.feeIds.length, s.dueOn]).sort(), where() + ' 清單各列 ' + month);
    if (conf.some((s) => over(s) > 0)) hit('overdue_seen');
    const any = Object.values(M.stmts);
    if (!any.length) return;
    const s = pick(any.some((x) => x.snap) && chance(0.6) ? any.filter((x) => x.snap) : any);
    const g = P('engStmtGet', { id: s.id });
    expectR(g, 'ok', '對帳單內容');
    if (!g.ok) return;
    // 確認過（含之後作廢）的讀確認當下的快照；草稿讀費用現在的內容
    const want = s.snap || s.feeIds.map((id) => snapOf(M.fees[id]));
    const norm = (l) => l.map((x) => ({ feeId: x.feeId, feeOn: x.feeOn, title: x.title, total: x.total, items: Array.from(x.items, (i) => ({ name: i.name, unit: i.unit, qty: i.qty, price: i.price, amount: i.amount })), signedOn: x.signedOn })).sort((a, b) => (a.feeId < b.feeId ? -1 : 1));
    C.eq(norm(Array.from(g.data.stmt.lines)), norm(want), where() + ' 對帳單 ' + s.id + ' 明細逐列');
    if (s.state !== 'void') C.eq(g.data.stmt.total, want.reduce((t, x) => t + x.total, 0), where() + ' 對帳單合計＝明細加總');
    want.forEach((x) => C.eq(x.total, x.items.reduce((t, i) => t + i.amount, 0), where() + ' 費用合計＝各列加總'));
    if (s.snap) hit('snap_read');
  }

  // 分層保底：靠隨機很少走到的幾條路，每個世界開頭固定走一次（數字仍重抽）
  function strata() {
    op = '保底';
    // ① 專案名下有已簽回、還沒收款的費用 → 作廢專案要被擋（fee_open）
    newProject();
    const p = Object.values(M.projects).pop(), id = ID('EF'), q = genQ100(), price = ri(1, 900), amt = lineAmount(q, price);
    const line = { name: '保底項', unit: '式', qty: q / 100, price };
    expectR(P('engFeeSave', { id, site: 'P:' + p.id, title: '保底費用', fee_on: today, lines: [line] }), 'ok', '保底費用');
    M.fees[id] = { id, site: 'P:' + p.id, feeOn: today, total: amt, state: 'draft', stmt: '', lines: [{ item_id: '', ...line, amount: amt, table_price: null }], title: '保底費用', signedOn: '' };
    expectR(P('engFeeSign', { id, ver: verOf('eng_fees', id), signed_on: today, files: [upload()] }), 'ok', '保底簽回');
    M.fees[id].state = 'signed'; M.fees[id].signedOn = today;
    const projVer = () => table('eng_projects').find((o) => o.id === p.id).ver;
    expectR(P('engProjectVoid', { id: p.id, ver: projVer(), reason: '示範取消' }), 'fee_open', '保底作廢專案'); hit('projvoid_fee_open');
    // ② 追減簽回後，原預算不能改到比追減金額低
    const base_ = ri(20, 90) * 1000, cut = ri(1, 19) * 1000, cid = ID('EC');
    const save = (budget, exp) => { const r = P('engProjectSave', { id: p.id, ver: projVer(), budget, reason: '示範追加' }); expectR(r, exp, '保底改原預算 ' + budget); if (r.ok) { p.budget = budget; checkProject(p, r.data.project); } };
    if (p.budget !== base_) save(base_, 'ok');
    const made = P('engChangeCreate', { id: cid, project_id: p.id, title: '保底追減', amount: -cut });
    expectR(made, 'ok', '保底追減');
    M.changes[cid] = { id: cid, pid: p.id, amount: -cut, state: 'wait', opened: today, signed: '', notified: '' };
    const signed = P('engChangeSign', { id: cid, ver: verOf('eng_changes', cid), signed_on: today, files: [upload()] });
    expectR(signed, 'ok', '保底追減簽回');
    M.changes[cid].state = 'signed';
    if (signed.ok) checkProject(p, signed.data.project);
    save(cut - 1, 'bad_amount'); hit('budget_bad_amount');
    save(cut, 'ok');
    // ③ 剛好超出原預算 1 元、再追減成剛好少 1 元（提示文字的邊界）
    newProject();
    const q1 = Object.values(M.projects).pop();
    const budget1 = ri(20, 90) * 1000;      // 原預算要夠大，追減後預估總額才不會小於 0
    if (q1.budget !== budget1) {
      const r = P('engProjectSave', { id: q1.id, ver: table('eng_projects').find((o) => o.id === q1.id).ver, budget: budget1, reason: '示範追加' });
      expectR(r, 'ok', '保底邊界改原預算');
      if (r.ok) q1.budget = budget1;
    }
    [[1, '超出原預算 1', 'over_by_one'], [-2, '比原預算少 1', 'under_by_one']].forEach(([amount, text, key]) => {
      const eid = ID('EC');
      expectR(P('engChangeCreate', { id: eid, project_id: q1.id, title: '保底邊界', amount }), 'ok', '保底邊界變更 ' + amount);
      M.changes[eid] = { id: eid, pid: q1.id, amount, state: 'wait', opened: today, signed: '', notified: '' };
      const r = P('engChangeSign', { id: eid, ver: verOf('eng_changes', eid), signed_on: today, files: [upload()] });
      expectR(r, 'ok', '保底邊界簽回 ' + amount);
      if (!r.ok) return;
      M.changes[eid].state = 'signed';
      checkProject(q1, r.data.project);
      C.eq(r.data.project.sum.line.text, text, where() + ' 剛好差 1 元的提示');
      hit(key);
    });
    compare();
  }

  for (let i = 0; i < 4; i++) newProject();
  for (let i = 0; i < 4; i++) opPrice();
  strata();
  const OPS = [['price', 4, opPrice], ['fee', 17, () => opFeeSave(false)], ['edit', 7, () => opFeeSave(true)], ['sign', 17, opSign], ['feevoid', 6, opFeeVoid], ['gen', 9, opGenerate], ['job', 3, opJob],
    ['confirm', 7, opConfirm], ['stmtvoid', 3, opStmtVoid], ['pay', 6, opPay], ['due', 1, opDueDays], ['rebind', 6, opRebind], ['projvoid', 1, opProjVoid],
    ['change', 12, opChange], ['bill', 5, opBill], ['budget', 2, opBudget], ['read', 5, readStmts]];
  const WEIGHT = OPS.reduce((t, o) => t + o[1], 0);
  for (step = 0; step < STEPS; step++) {
    if (chance(0.09)) today = addDays(today, chance(0.12) ? ri(20, 40) : ri(1, 8));
    tick();
    let x = ri(1, WEIGHT), o = OPS[0];
    for (const cand of OPS) { x -= cand[1]; if (x <= 0) { o = cand; break; } }
    op = o[0];
    o[2]();
    if (op !== 'read' && op !== 'change' && op !== 'bill' && op !== 'budget' && op !== 'price') compare();
  }
  op = '收尾'; compare();
  // 清單 KPI：超出原預算家數與金額、等簽回張數與金額、已請款合計（只算進行中）
  const kl = P('engProjectList', {});
  if (kl.ok) {
    const sums = liveProjects().map((p) => sumOf(p));
    const k = kl.data.kpis || kl.data.kpi || {};
    C.eq([k.waitN, k.waitAmt, k.overBudgetN, k.overBudgetSum, k.billedTotal],
      [sums.reduce((t, s) => t + s.waitN, 0), sums.reduce((t, s) => t + s.waitAmt, 0), sums.filter((s) => s.delta > 0).length, sums.reduce((t, s) => t + Math.max(0, s.delta), 0), sums.reduce((t, s) => t + s.billed, 0)], where() + ' 專案清單上方合計');
  } else C.ok(false, where() + ' 專案清單', kl);
  return { fees: Object.keys(M.fees).length, stmts: Object.keys(M.stmts).length, changes: Object.keys(M.changes).length, bills: Object.keys(M.bills).length };
}

const made = { fees: 0, stmts: 0, changes: 0, bills: 0 };
for (let wi = 0; wi < WORLDS; wi++) Object.entries(runWorld(wi)).forEach(([k, v]) => { made[k] += v; });

const MUST = ['calc_ok', 'calc_bad_qty', 'calc_amount_invalid', 'calc_bad_amount', 'calc_bad_request', 'qty_half', 'line_item_price', 'line_item_diff', 'line_item_not_effective',
  'fee_ok', 'fee_bad_state', 'fee_bad_item', 'fee_change_site', 'sign_ok', 'sign_bad_state', 'feevoid_ok', 'feevoid_bad_state', 'stmt_emptied', 'stmt_shrunk',
  'gen_created', 'gen_rev2', 'gen_refreshed', 'gen_skipped_locked', 'gen_merged', 'gen_bad_month', 'job_run', 'job_done', 'confirm_ok', 'stmtvoid_ok_draft', 'stmtvoid_ok_confirmed', 'stmtvoid_bad_state_paid',
  'pay_ok', 'pay_bad_date', 'unpay_ok', 'overdue_seen', 'snap_read', 'due_days_changed', 'rebind_ok', 'rebind_stmt_locked', 'rebind_whole_stmt', 'rebind_stmt_rest', 'rebind_stmt_emptied',
  'projvoid_ok', 'projvoid_fee_open', 'projvoid_stmt_active', 'change_create_plus', 'change_create_minus', 'change_create_invalid', 'change_sign_ok', 'change_sign_bad_amount', 'change_notify_ok', 'change_done_ok', 'change_void_ok',
  'change_save_bad_state', 'bill_ok', 'bill_void', 'budget_ok', 'budget_need_reason', 'budget_bad_amount', 'over_budget', 'under_budget', 'in_budget', 'billed_over', 'over_by_one', 'under_by_one'];
C.ok(MUST.every((k) => cover[k]), '每一種分支都抽到', MUST.filter((k) => !cover[k]));
console.log('\n抽樣分布：費用明細純計算 ' + PURE_N + ' 組；流程 ' + WORLDS + ' 個世界 × ' + STEPS + ' 步，費用 ' + made.fees + '、對帳單 ' + made.stmts + '、變更單 ' + made.changes + '、請款 ' + made.bills);
console.log('分支次數：' + MUST.map((k) => k + '=' + (cover[k] || 0)).join(' '));
C.done();
