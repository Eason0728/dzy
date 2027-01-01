// node test/dd/pnl_month_random.mjs —— 資料帶入測試：損益試算「本月損益」畫面的資料層（含下載的 Excel 與「當日損益（估）」卡片）
//
// 每次全部重抽各科目金額（0、負數、小數、分攤月數、上月帶來、不計入費用、自己加的項目），印種子；E2E_SEED=<n> 重現。
// 預期的區塊小計、淨利、收款別八列、占收入、當日卡片各欄由本檔自己用「分（整數）」加總，不呼叫受測函式算預期。
// 公式依據：損益 docs/spec.md 2.1（營業淨利＝營收−食材−包材−人事−可控−不可控；稅後淨利＝營業淨利−營業稅＋營業外收入）、
//           7.3（總部：淨利＝營業收入−雜項支出−人事；實際耗用淨利＝淨利−用掉的庫存）、dzy PR #309／#327／#329／#343 說明。
// 受測物：modules/pnl/views/month-lib.js（buildSheet、netCard）、export-xlsx-lib.js（buildMonthAoa）、daily-lib.js。
// 後端的科目金額（result.accounts／blocks／net_profit）在另一個 repo 算，這裡由本檔照上面公式造出來餵給畫面，不測後端引擎。
// ⚠ 店名、廠商名一律假名（dzy 是 public repo）。不打任何網路。
//
// 證明抓得到錯：E2E_MUTATE=hide_hq_pack｜bill_note｜drop_cost_block｜pay_row｜hide_negative｜daily_tax（只改記憶體裡的原始碼，預期變紅）。

'use strict';

import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { seeded, checker, sourceReader } from './dd1230_lib.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const VIEWS = path.join(ROOT, 'modules', 'pnl', 'views');
const read = sourceReader({
  hide_hq_pack: { file: 'month-lib.js', from: 'const HIDDEN_SHARED = { A006: true, A070: true };', to: 'const HIDDEN_SHARED = { A006: true, A024: true, A070: true };' },
  bill_note: { file: 'export-xlsx-lib.js', from: "if (r.sumNote && r.kind !== 'input') bits.push(r.sumNote);", to: '' },
  drop_cost_block: { file: 'month-lib.js', from: "const COST_BLOCKS = ['食材', '包材', '人事', '可控', '不可控'];", to: "const COST_BLOCKS = ['食材', '包材', '人事', '可控'];" },
  pay_row: { file: 'month-lib.js', from: "['jk', '街口', ['jkp', 'jko']]", to: "['jk', '街口', ['jkp']]" },
  hide_negative: { file: 'month-lib.js', from: 'lastEntries.length > 0 || value !== 0 ||', to: 'lastEntries.length > 0 || value > 0 ||' },
  daily_tax: { file: 'daily-lib.js', from: "blockOf(o, '營業外收入') - blockOf(o, '營業稅')", to: "blockOf(o, '營業外收入') + blockOf(o, '營業稅')" },
  row_amount: { file: 'month-lib.js', from: 'amount: one ? Number(one.amount) : null, miss:', to: 'amount: one ? Number(one.amount) + 1 : null, miss:' },
  last_split: { file: 'month-lib.js', from: 'lastEntries.reduce((t, e) => t + (Number(e.amount) || 0) / (Number(e.split_months) > 1 ? Number(e.split_months) : 1), 0)', to: 'lastEntries.reduce((t, e) => t + (Number(e.amount) || 0), 0)' },
  inv_split: { file: 'month-lib.js', from: 'row.nowAmount = entries.length ? entries.reduce((t, e) => t + (Number(e.amount) || 0) / (Number(e.split_months) > 1 ? Number(e.split_months) : 1), 0) : null;', to: 'row.nowAmount = entries.length ? entries.reduce((t, e) => t + (Number(e.amount) || 0), 0) : null;' },
  missing_empty: { file: 'month-lib.js', from: 'missingIds(data, accounts, month, thisMonth).forEach((id) => { miss[id] = true; });', to: '' },
  xlsx_pct_blank: { file: 'export-xlsx-lib.js', from: "const pctOf = (amount, st) => P(typeof amount === 'number'", to: "const pctOf = (amount, st) => P(false && typeof amount === 'number'" }
});
// 受測模組一律經由 data: URL 載入（才能在記憶體裡改壞）；相對 import 改成絕對路徑
async function loadEsm(file, rewrites) {
  let code = read(path.join(VIEWS, file));
  Object.entries(rewrites || {}).forEach(([from, to]) => { if (!code.includes("'" + from + "'")) throw new Error(file + ' 找不到 import ' + from); code = code.replace("'" + from + "'", "'" + to + "'"); });
  const url = 'data:text/javascript;base64,' + Buffer.from(code, 'utf8').toString('base64');
  return { url, mod: await import(url) };
}
const ML = await loadEsm('month-lib.js', { './dashboard-lib.js': pathToFileURL(path.join(VIEWS, 'dashboard-lib.js')).href });
const EX = await loadEsm('export-xlsx-lib.js', { './month-lib.js': ML.url });
const DL = await loadEsm('daily-lib.js');
const { buildSheet, netCard, missingIds, finalizeLists } = ML.mod;
const { buildMonthAoa } = EX.mod;
const { tableRows, summary, revDiffText, fmtNum } = DL.mod;

const R = seeded();
const { SEED, ri, pick, chance, shuffle } = R;
const C = checker(SEED, 'test/dd/pnl_month_random.mjs');
console.log('E2E_SEED=' + SEED);
const cover = {};
const hit = (k) => { cover[k] = (cover[k] || 0) + 1; };
const near = (a, b) => typeof a === 'number' && Math.abs(a - b) < 0.0051;
const cents = (v) => Math.round(v * 100);
const BLOCKS = ['營收', '食材', '包材', '人事', '可控', '不可控', '營業稅', '營業外收入'];
const COSTS = ['食材', '包材', '人事', '可控', '不可控'];
const TITLE = { 營收: '營業收入', 食材: '食材', 包材: '包材', 人事: '人事', 可控: '可控費用', 不可控: '不可控費用', 營業稅: '營業稅', 營業外收入: '其他收入' };

// ============================================================
// 科目清單（結構抄自損益 seed v7 與總部清單 UNIT_ACCOUNT_SEEDS_.S30，2026-12-30 取 mala-pnl-auto 7275254；名稱換假名）
// 寫法：代號:取值方式:旗標（n＝不計入損益、m＝sign:-1、c<代號>＝上月庫存帶自該科目、o＝optional）
// ============================================================
const SHARED_SPEC = {
  營收: 'A001:匯入:n A002:匯入:n A003:匯入:n A004:匯入:n A005:匯入:n A006:公式 A098:手動:o',
  食材: 'A007:手動 A008:手動 A009:手動 A010:手動 A011:手動 A012:手動 A013:手動 A014:手動 A015:手動 A016:連接器 A017:連接器:m A018:連接器:m A019:連接器 A020:手動:cA021 A021:手動:m A101:手動 A103:匯入',
  包材: 'A022:手動 A023:手動:n A024:公式 A025:手動 A026:連接器 A027:連接器 A028:連接器:m A029:手動:cA030 A030:手動:m A099:手動 A100:手動 A108:匯入',
  人事: 'A031:連接器 A032:連接器 A033:連接器 A034:連接器 A035:連接器 A036:連接器 A037:連接器 A038:手動 A039:手動 A040:連接器 A041:連接器 A042:連接器 A043:連接器 A044:連接器 A045:固定 A046:連接器 A047:手動 A048:手動 A049:手動 A050:手動:m A051:連接器:m A052:連接器:m A053:連接器:m A096:連接器:m A097:連接器 A109:手動:m A110:手動',
  可控: 'A054:連接器 A055:手動 A056:手動 A057:連接器 A060:手動 A061:連接器 A063:連接器 A064:固定 A065:手動 A066:手動 A067:連接器 A068:手動 A069:手動 A070:匯入:n A071:公式 A072:公式 A073:公式 A074:公式 A075:手動 A077:固定 A095:連接器 A102:匯入 A104:匯入 A105:匯入 A106:匯入 A107:匯入',
  不可控: 'A080:手動 A081:固定 A082:固定 A083:手動 A084:固定 A085:固定 A086:固定 A087:固定 A088:固定',
  營業稅: 'A089:手動 A090:手動',
  營業外收入: 'A091:固定 A092:連接器 A093:連接器 A094:連接器'
};
// 總部清單：區塊/大項/中項:科目…（沒有員旅費用 A221、中秋禮金 A222、專案津貼 A223）
const HQ_SPEC = [
  ['營收', '營業收入', '', 'A201:手動 A202:手動 A203:手動 A204:手動 A205:手動:o A206:手動:o A207:公式 A208:手動:n A209:手動:n'],
  ['可控', '雜項支出', '', 'A211:手動 A212:手動 A213:手動:o A214:手動:o A102:匯入:oh A104:匯入:oh A105:匯入:oh A106:匯入:oh A107:匯入:oh A057:連接器:oh'],
  ['食材', '雜項支出', '', 'A103:匯入:oh'],
  ['人事', '人事', '薪資', 'A031:連接器 A036:連接器 A032:連接器:oh A033:連接器:oh A034:連接器:oh A035:連接器:oh A037:連接器:oh A097:連接器:oh'],
  ['人事', '人事', '保險費用', 'A041:連接器 A042:連接器 A043:連接器 A044:連接器:oh'],
  ['人事', '人事', '其他費用', 'A046:連接器 A224:手動:o'],
  ['人事', '人事', '', 'A050:手動:om'],
  ['包材', '庫存', '', 'A231:手動:cA232 A232:手動:m A233:手動:cA234 A234:手動:m A235:手動:cA236 A236:手動:m A237:手動:cA238 A238:手動:m']
];
function parseAcc(token, block, group, sub, sort) {
  const [id, mode, flags = ''] = token.split(':');
  const params = {};
  const m = /c(A\d+)/.exec(flags);
  if (m) params.carry_from = m[1];
  const rest = flags.replace(/c A?\d+|cA\d+/g, '');
  if (rest.includes('m')) params.sign = -1;
  if (rest.includes('o')) params.optional = true;
  if (rest.includes('h')) params.hide_empty = true;
  if (group) params.group = group;
  if (sub) params.sub = sub;
  return { acc_id: id, block, name: '科目' + id, mode, params, active: true, in_pnl: !rest.includes('n'), sort };
}
const sharedAccounts = () => Object.entries(SHARED_SPEC).flatMap(([b, s]) => s.split(' ').map((t, i) => parseAcc(t, b, '', '', (i + 1) * 10)));
const hqAccounts = () => { let n = 0; return HQ_SPEC.flatMap(([b, g, sub, s]) => s.split(' ').map((t) => parseAcc(t, b, g, sub, ++n))); };

// ============================================================
// 造一個月的資料
// ============================================================
const POS = '匯入:POS自動';
const PAY_KEYS = ['cash', 'card', 'lp', 'lpo', 'fp', 'ue', 'jkp', 'jko', 'qy', 'qyo', 'misc'];
const amountCents = () => pick([0, ri(1, 99), ri(100, 999999), ri(1000, 90000) * 100, ri(1, 5000000), 50, 49, 1234567, ri(1, 30) * 100 + 50]);
const machineSource = (a) => (a.mode === '匯入' ? (a.acc_id <= 'A005' ? POS : '匯入:費用請款') : a.block === '人事' ? '連接器:薪資計算' : '連接器:現金帳');

let rowSeq = 0;
const E = (acc, amt, source, extra) => Object.assign({ row_id: 'r' + (++rowSeq), acc_id: acc.acc_id, amount: amt / 100, source, split_months: 1, void: false, note: '' }, extra || {});

/** 回 {entries, vals:{代號:分}}；density＝這個月有多少科目有資料 */
function genMonth(accounts, density) {
  const entries = [], vals = {};
  accounts.forEach((a) => { vals[a.acc_id] = 0; });
  accounts.forEach((a) => {
    const sign = a.params.sign === -1 ? -1 : 1;
    if (a.mode === '公式') return;
    if (!chance(density)) return;
    const kind = pick(['one', 'one', 'one', 'multi', 'split', 'zero', 'negative']);
    const list = [];
    if (kind === 'zero') list.push(E(a, 0, a.mode === '手動' ? pick(['手動', '確認為0']) : machineSource(a)));
    else if (kind === 'negative') { list.push(E(a, -ri(1, 500000), a.mode === '手動' ? pick(['手動', '匯入:T02']) : machineSource(a))); hit('entry_negative'); }
    else if (kind === 'multi') for (let i = 0, n = ri(2, 4); i < n; i++) list.push(E(a, amountCents(), pick(['手動', '匯入:T02', machineSource(a)])));
    else if (kind === 'split') { const months = pick([2, 3, 6, 12]); const per = ri(1, 100000); list.push(E(a, per * months, '手動', { split_months: months })); }
    else list.push(E(a, amountCents(), a.mode === '手動' || a.params.carry_from ? '手動' : a.mode === '固定' ? '固定' : machineSource(a)));
    if (chance(0.08)) list.push(E(a, ri(1, 99999), '手動', { void: true }));
    entries.push(...list);
    vals[a.acc_id] = sign * list.filter((e) => !e.void).reduce((t, e) => t + Math.round(cents(e.amount) / e.split_months), 0);
    if (sign < 0 && vals[a.acc_id]) hit('sign_minus_nonzero');
  });
  accounts.filter((a) => a.mode === '公式').forEach((a) => {
    if (a.acc_id === 'A006') vals.A006 = ['A001', 'A002', 'A003', 'A004', 'A005'].reduce((t, id) => t + (vals[id] || 0), 0);
    else if (a.acc_id === 'A024') vals.A024 = chance(0.3) ? 0 : (vals.A023 || 0) - (vals.A085 || 0) - (vals.A087 || 0);   // 總公司包材＝帳單−管理費−POS費（可為負）
    else if (a.acc_id === 'A207') vals.A207 = Math.round(((vals.A208 || 0) + (vals.A209 || 0)) * 0.05);
    else { vals[a.acc_id] = chance(density) ? pick([ri(0, 400000), ri(1, 400000), -ri(1, 100000)]) : 0; if (vals[a.acc_id] < 0) hit('formula_negative'); }
  });
  return { entries, vals };
}
const blocksOf = (accounts, vals) => {
  const b = Object.fromEntries(BLOCKS.map((k) => [k, 0]));
  accounts.forEach((a) => { if (a.active && a.in_pnl) b[a.block] += vals[a.acc_id] || 0; });
  return b;
};
const netOf = (b) => b['營收'] - COSTS.reduce((t, k) => t + b[k], 0) - b['營業稅'] + b['營業外收入'];
const floatMap = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v / 100]));

const MONTH = '2026-11';
const fmtInt = (v) => String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** 畫面上一列代表的金額（分）：庫存合成列＝上月＋這月；收款別八列＝畫面值 */
const rowCents = (r, vals) => (r.acc ? cents(r.value) : r.ids.reduce((t, id) => t + (vals[id] || 0), 0));
const allRows = (g) => g.sections.flatMap((s) => s.rows);

// ---- 這個月的周邊資料：還缺清單的來源、上月用過什麼、庫存盤點帶入 ----
const HIDDEN = ['A006', 'A070'];
const liveByAcc = (entries) => entries.reduce((m, e) => { if (e.void !== true) (m[e.acc_id] = m[e.acc_id] || []).push(e); return m; }, {});
/** 庫存兩格：{這個月那格: 上個月那格}（上個月那格的 carry_from 指向 sign:-1 的這個月那格） */
function pairsOf(list) {
  const byId = Object.fromEntries(list.map((a) => [a.acc_id, a])), out = {};
  list.forEach((a) => { const t = byId[a.params.carry_from]; if (t && t.params.sign === -1) out[t.acc_id] = a.acc_id; });
  return out;
}
function genContext(accounts, entries) {
  const live = liveByAcc(entries);
  const some = (p, f) => Object.fromEntries(accounts.filter(() => chance(p)).map((a) => [a.acc_id, f()]));
  const manual_fixed = accounts.filter((a) => a.mode === '固定' && chance(0.2)).map((a) => a.acc_id);
  const prefill = chance(0.6) ? some(pick([0.05, 0.3]), () => ({ amount: ri(1, 9999), month: '2026-10' })) : {};
  const suggest = chance(0.3) ? some(0.1, () => ({ amount: ri(1, 9999), from: 'S99' })) : {};
  const prev = { accounts: chance(0.7) ? some(pick([0.1, 0.5]), () => pick([0, ri(1, 9999)])) : {} };
  const pp = pick([0, 0.3, 0.8, 1]);
  const pending = accounts.filter((a) => !(live[a.acc_id] || []).length && chance(pp)).map((a) => a.acc_id);   // 後端：沒有任何有效明細的科目
  if (chance(0.1)) pending.push('Z999');
  let inventory;
  if (chance(0.6)) {
    const driven = {};
    Object.keys(pairsOf(accounts.filter((a) => a.active))).forEach((id) => { if (chance(0.7)) driven[id] = pick(['庫存盤點', '門市盤點']); });
    inventory = { driven, prev_status: pick(['草稿', '定稿']) };
  }
  return { manual_fixed, prefill, suggest, prev, pending, inventory };
}

/** 「還缺」該是哪些（照 month-lib missingIds 的說明自己算）：後端待補 − 公式 − 這單位從沒用過 − 本月系統還會自動帶入的 */
function expectMissing(accounts, ctx, own, month, thisMonth) {
  const byId = Object.fromEntries(accounts.map((a) => [a.acc_id, a]));
  return ctx.pending.filter((id) => {
    const a = byId[id];
    if (!a || a.mode === '公式') return false;
    const used = own || a.params.custom === true || !!ctx.prefill[id] || !!ctx.suggest[id] || !!ctx.prev.accounts[id];
    const auto = a.mode === '連接器' || a.mode === '匯入' || (a.mode === '固定' && !ctx.manual_fixed.includes(id));
    return used && (!auto || month < thisMonth);
  });
}

const fmt2 = (v) => {
  const x = Math.round(v * 100) / 100, [i, d] = Math.abs(x).toFixed(2).split('.'), dec = d.replace(/0+$/, '');
  return (x < 0 ? '-' : '') + i.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (dec ? '.' + dec : '');
};
const isHumanSrc = (s) => s === '手動' || s === '確認為0' || s === '上月結轉' || /^匯入:T\d/.test(s);
const oneHuman = (l) => (l.length === 1 && isHumanSrc(l[0].source) && !(l[0].split_months > 1) ? l[0] : null);
const perMonth = (l) => (l.length ? l.reduce((t, e) => t + e.amount / (e.split_months > 1 ? e.split_months : 1), 0) : null);
const sameNum = (a, b) => (a === null || b === null ? a === b : typeof a === 'number' && Math.abs(a - b) < 0.0051);

/**
 * 逐列比對：格子裡的金額、筆數、上個月金額、列的種類、庫存盤點帶入的字、還缺。
 * 回傳 {info: Map(列 → 預期), missingRows: 應該標「還缺」的列代號}
 */
function checkRows(sheet, data, accounts, vals, own, label, dump) {
  const list = accounts.filter((a) => a.active && (own || !HIDDEN.includes(a.acc_id)));
  const byId = Object.fromEntries(list.map((a) => [a.acc_id, a]));
  const live = liveByAcc(data.entries), lastOf = pairsOf(list), isLast = new Set(Object.values(lastOf));
  const manualFixed = data.manual_fixed, paid = data.entries.some((e) => e.void !== true && e.source.includes('薪資'));
  const miss = new Set(expectMissing(accounts, { pending: data.result.pending, prefill: data.prefill, suggest: data.suggest, prev: data.prev, manual_fixed: manualFixed }, own, MONTH, data.thisMonth));
  const missingRows = list.filter((a) => !isLast.has(a.acc_id) && (miss.has(a.acc_id) || (lastOf[a.acc_id] && miss.has(lastOf[a.acc_id])))).map((a) => a.acc_id);
  const info = new Map();
  sheet.groups.forEach((g) => allRows(g).forEach((r) => {
    if (r.acc) { C.eq([r.amount, r.miss, r.count], [null, false, (live.A001 || []).length], label + ' 收款別列 ' + r.id, dump); info.set(r, { kind: 'auto', amount: null, miss: false }); return; }
    const a = byId[r.id], l = live[r.id] || [], one = oneHuman(l), lastId = lastOf[r.id];
    const x = { amount: one ? one.amount : null, miss: missingRows.includes(r.id) };
    C.eq([r.count, r.amount, r.entry ? r.entry.row_id : null, r.miss], [l.length, x.amount, one ? one.row_id : null, x.miss], label + ' 列 ' + r.id + ' 格子金額／筆數／還缺', dump);
    if (x.amount !== null) hit('cell_amount');
    if (lastId) {
      const ll = live[lastId] || [], l1 = oneHuman(ll), drivenBy = data.inventory && data.inventory.driven[r.id];
      x.lastAmount = perMonth(ll);
      x.lastCount = ll.length;
      C.eq([r.last && r.last.id, r.last && r.last.count, r.last && r.last.entry ? r.last.entry.row_id : null], [lastId, ll.length, l1 ? l1.row_id : null], label + ' 列 ' + r.id + ' 上個月那格', dump);
      C.ok(!!r.last && sameNum(r.last.amount, x.lastAmount), label + ' 列 ' + r.id + ' 上個月金額（分攤只算一個月）', { got: r.last && r.last.amount, want: x.lastAmount, entries: ll, dump });
      if (ll.some((e) => e.split_months > 1)) hit('last_split');
      // 盤點帶入或科目帶 pair 的兩格只有一格有明細＝引擎不算，列上要講
      if ((drivenBy || a.params.pair) && (l.length > 0) !== (ll.length > 0)) x.pairNote = '上個月、這個月兩格都有金額才會算，' + (l.length ? '這個月的金額' : '上個月的金額') + '目前沒算進去';
      C.eq(r.pairNote, x.pairNote, label + ' 列 ' + r.id + ' 只有一格的說明', dump);
      if (drivenBy) {
        x.kind = 'inv';
        x.source = drivenBy;
        x.nowAmount = perMonth(l);
        x.nowNote = l.length ? '' : drivenBy === '門市盤點' ? '本月尚未完成盤點' : '還沒盤點';
        x.lastNote = ll.length ? '' : data.inventory.prev_status === '定稿' ? '還沒帶入（第一次使用到庫存盤點填期初）' : '上月尚未定稿';
        C.eq([r.kind, r.source, r.nowNote, r.lastNote], [x.kind, x.source, x.nowNote, x.lastNote], label + ' 列 ' + r.id + ' 庫存盤點帶入', dump);
        C.ok(sameNum(r.nowAmount, x.nowAmount), label + ' 列 ' + r.id + ' 盤點帶入的本月金額', { got: r.nowAmount, want: x.nowAmount, entries: l, dump });
        hit('inv_row'); if (l.some((e) => e.split_months > 1)) hit('inv_split'); if (!l.length) hit('inv_now_empty'); if (!ll.length) hit('inv_last_empty_' + data.inventory.prev_status);
      } else {
        x.kind = l.length > 1 || (l.length === 1 && !one) ? 'multi' : 'stock';
        C.eq(r.kind, x.kind, label + ' 列 ' + r.id + ' 庫存列種類', dump);
      }
    } else {
      const manual = a.mode === '手動' || (a.mode === '固定' && manualFixed.includes(a.acc_id));
      x.kind = a.mode === '公式' || (a.mode === '固定' && !manual) ? 'calc' : one ? 'input' : l.length && l.every((e) => !isHumanSrc(e.source)) ? 'auto'
        : l.length ? 'multi' : manual ? 'input' : own && paid && a.block === '人事' ? 'auto' : 'wait';
      C.eq(r.kind, x.kind, label + ' 列 ' + r.id + ' 種類', dump);
    }
    info.set(r, x);
  }));
  C.eq(sheet.missing.map((m) => m.id).sort(), missingRows.slice().sort(), label + ' 「還缺」清單', dump);
  if (missingRows.length) hit('missing_some');
  const wantMissIds = expectMissing(accounts, { pending: data.result.pending, prefill: data.prefill, suggest: data.suggest, prev: data.prev, manual_fixed: manualFixed }, own, MONTH, data.thisMonth);
  C.eq(missingIds(data, accounts, MONTH, data.thisMonth), wantMissIds, label + ' missingIds（首頁提醒用）', dump);
  const ask = expectMissing(accounts, { pending: data.result.pending, prefill: data.prefill, suggest: data.suggest, prev: data.prev, manual_fixed: manualFixed }, own, '', '9');
  C.eq(finalizeLists(data, accounts), { ask, rest: data.result.pending.filter((id) => !ask.includes(id)) }, label + ' 定稿時要勾的清單', dump);
  return { info, missingRows };
}

/** Excel「本月損益」分頁逐格：金額、占收入（該有數字的一定要是數字且值對，該空白的才能空白）、說明欄、狀態列的還缺 */
function checkXlsx(sheet, aoa, data, accounts, vals, own, den, groupTitles, checked, label, dump) {
  const val = (c) => (c && c.t === 'n' ? cents(c.v) : null);
  const pctOk = (cell, amt, what) => {
    if (amt === null || !(den > 0)) { C.ok(!!cell && cell.t !== 'n' && cell.v === '', label + ' Excel 占收入應空白 ' + what, { cell, dump }); hit('pct_blank'); return; }
    const want = Math.round(amt / den * 1000) / 1000;
    const tie = (amt * 2000) % den === 0 && ((amt * 2000) / den) % 2 !== 0;      // 正好落在 0.05% 上，浮點進哪邊都可以
    C.ok(!!cell && cell.t === 'n' && (Math.abs(cell.v - want) < 1e-9 || (tie && Math.abs(cell.v - want) < 0.0011)), label + ' Excel 占收入 ' + what, { got: cell, want, dump });
    hit('pct_number');
  };
  const inPnl = (id) => { const a = accounts.find((x) => x.acc_id === id); return !a || a.in_pnl; };
  const nMiss = checked.missingRows.filter((id) => !(own && !inPnl(id))).length;
  C.eq((String(aoa[1][1].v).match(/還缺 (\d+) 項/) || [null, '0'])[1], String(nMiss), label + ' Excel 狀態列的還缺項數', dump);
  groupTitles.forEach((title) => {
    const g = sheet.groups.find((x) => x.title === title);
    const rowsOfG = aoa.filter((r) => r.length === 6 && r[0].v === title);
    const items = rowsOfG.filter((r) => r[2].v !== '小計' && r[2].v !== '');
    const uiRows = allRows(g).filter((r) => !(own && r.notInPnl));
    C.eq(items.map((r) => r[2].v), uiRows.map((r) => r.name), label + ' Excel ' + title + ' 列名', dump);
    uiRows.forEach((r, i) => {
      const x = checked.info.get(r), row = items[i];
      if (!row) return;
      const amt = x.kind === 'wait' && !r.value ? null : rowCents(r, vals);
      C.eq(val(row[3]), amt === null ? null : amt || 0, label + ' Excel ' + r.id + ' 金額', dump);
      pctOk(row[4], amt, r.id);
      let note = null;
      if (x.kind === 'stock') note = '上個月 ' + (x.lastAmount === null ? '—' : fmt2(x.lastAmount)) + '，這個月 ' + (x.amount === null ? '—' : fmt2(x.amount));
      if (x.kind === 'inv') note = '上個月 ' + (x.lastCount ? fmt2(x.lastAmount) : x.lastNote) + '，這個月 ' + (x.nowAmount === null ? x.nowNote : fmt2(x.nowAmount)) + '；自動：' + x.source;
      if (note !== null && x.pairNote) note += '；' + x.pairNote;
      if (note !== null) { C.eq(row[5].v, note + (x.miss ? '；還缺' : ''), label + ' Excel ' + r.id + ' 說明欄', dump); hit('note_' + x.kind); }
    });
    g.sections.filter((s) => s.key && s.rows.some((r) => !(own && r.notInPnl))).forEach((s) => {
      const row = rowsOfG.find((r) => r[2].v === '小計' && r[1].v === s.name);
      C.ok(!!row, label + ' Excel ' + title + ' 有中項小計列 ' + s.name, dump);
      if (row) { C.eq(val(row[3]), cents(s.sum) || 0, label + ' Excel ' + title + '／' + s.name + ' 中項小計金額', dump); pctOk(row[4], val(row[3]), title + '／' + s.name + ' 小計'); }
    });
    const total = rowsOfG.find((r) => r[2].v === '小計' && r[1].v === '');
    if (total) pctOk(total[4], val(total[3]), title + ' 大項小計');
  });
  aoa.filter((r) => r.length === 6 && r[0].v === '總計').forEach((r) => {
    const name = r[2].v, v = val(r[3]);
    pctOk(r[4], name === '收入' && den > 0 ? den : name === '支出' || name === '營業稅' ? Math.abs(v) : v, '總計 ' + name);
  });
}

// ============================================================
// 1. 一般門市（共用科目＋自己加的項目）
// ============================================================
const SHARED_N = 600;
for (let n = 0; n < SHARED_N; n++) {
  const accounts = sharedAccounts();
  // 自己加的項目（收入加、支出減；可不計入費用）
  for (let i = 0, k = pick([0, 0, 1, 2, 4]); i < k; i++) {
    const block = pick(['營收', '食材', '包材', '人事', '可控', '不可控']);
    accounts.push({ acc_id: 'G' + (900 + i), block, name: '自己加的' + i, mode: '手動', params: { custom: true, group: block, sub: chance(0.3) ? 'sub1' : '' }, active: true, in_pnl: !chance(0.2), sort: 900 + i });
    hit(accounts[accounts.length - 1].in_pnl ? 'custom_item' : 'custom_not_in_pnl');
  }
  if (chance(0.2)) accounts.push({ acc_id: 'A999', block: '可控', name: '停用科目', mode: '手動', params: {}, active: false, in_pnl: true, sort: 999 });
  const density = pick([0, 0.15, 0.4, 0.8, 1]);
  const { entries, vals } = genMonth(accounts, density);

  // 收款別附記
  const story = pick(['none', 'ok', 'ok', 'ok', 'off_by_cent', 'bad_order', 'missing_key', 'two_segments', 'v2', 'manual_nonzero', 'manual_zero_a001', 'manual_zero_a002', 'two_machine', 'voided_manual']);
  let pay = null, expectSplit = false;
  if (story !== 'none') {
    for (let i = entries.length - 1; i >= 0; i--) if (/^A00[1-5]$/.test(entries[i].acc_id)) entries.splice(i, 1);
    pay = Object.fromEntries(PAY_KEYS.map((k) => [k, pick([0, ri(0, 5000000), ri(1, 999), ri(1, 90000) * 100])]));
    const sum = PAY_KEYS.reduce((t, k) => t + pay[k], 0) + (story === 'off_by_cent' ? pick([1, -1]) : 0);
    let parts = PAY_KEYS.map((k) => k + ':' + (pay[k] / 100));
    if (story === 'bad_order') parts = [parts[1], parts[0], ...parts.slice(2)];
    if (story === 'missing_key') parts = parts.slice(0, -1);
    let note = '系統；pay11=' + (story === 'v2' ? 'v2' : 'v1') + '|' + parts.join('|');
    if (story === 'two_segments') note += '；pay11=v1|' + parts.join('|');
    entries.push({ row_id: 'pos', acc_id: 'A001', amount: Math.max(sum, 0) / 100, source: POS, split_months: 1, void: false, note });
    ['A001', 'A002', 'A003', 'A004', 'A005'].forEach((id) => { vals[id] = 0; });
    vals.A001 = Math.max(sum, 0);
    if (story === 'two_machine') { entries.push({ row_id: 'pos2', acc_id: 'A001', amount: 0, source: POS, split_months: 1, void: false, note: '' }); }
    if (story === 'manual_nonzero') { const id = pick(['A001', 'A002', 'A005']); const amt = ri(1, 99999); entries.push({ row_id: 'm1', acc_id: id, amount: amt / 100, source: '手動', split_months: 1, void: false }); vals[id] += amt; }
    if (story === 'manual_zero_a001') entries.push({ row_id: 'm2', acc_id: 'A001', amount: 0, source: '確認為0', split_months: 1, void: false });
    if (story === 'manual_zero_a002') entries.push({ row_id: 'm3', acc_id: 'A003', amount: 0, source: '確認為0', split_months: 1, void: false });
    if (story === 'voided_manual') entries.push({ row_id: 'm4', acc_id: 'A002', amount: 55, source: '手動', split_months: 1, void: true });
    vals.A006 = ['A001', 'A002', 'A003', 'A004', 'A005'].reduce((t, id) => t + vals[id], 0);
    // PR #327：附記格式合、機器明細剛好一筆、沒有人工金額、11 欄加總＝帳上（差 1 分就不分列）
    const sumMatches = PAY_KEYS.reduce((t, k) => t + pay[k], 0) === ['A001', 'A002', 'A003', 'A004', 'A005'].reduce((t, id) => t + vals[id], 0);
    // 「A002～A005 的人工 0 元也不分列」PR 說明沒寫（寫的是非 0 才擋），依程式註解驗現況，另在第 4 段標已知差異
    expectSplit = ['ok', 'off_by_cent', 'manual_zero_a001', 'voided_manual'].includes(story) && sumMatches;
  }
  hit('pay_' + story);
  const blocks = blocksOf(accounts, vals), net = netOf(blocks);
  const estimated = chance(0.1);
  const ctx = genContext(accounts, entries);
  // 墨竹亭帶入是 A001～A005 一次寫齊（其餘四科 0 元也有明細），分八列時 A002～A005 不會在待補裡
  if (expectSplit) ctx.pending = ctx.pending.filter((id) => !/^A00[2-5]$/.test(id));
  const thisMonth = pick([MONTH, '2026-12']);
  hit(thisMonth === MONTH ? 'current_month' : 'past_month');
  const data = { status: pick(['草稿', '定稿']), manual_fixed: ctx.manual_fixed, prefill: ctx.prefill, suggest: ctx.suggest, prev: ctx.prev, inventory: ctx.inventory, thisMonth, entries, subs: [{ group: '可控', sub: 'sub1', name: '自訂分組' }],
    result: { accounts: floatMap(vals), blocks: floatMap(blocks), net_profit: net / 100, pending: ctx.pending, estimates: {}, block_estimates: estimated ? { 食材: { label: '估' } } : {} } };
  const sheet = buildSheet({ data, accounts, month: MONTH, thisMonth });
  const dump = { n, story, density, thisMonth };
  const checked = checkRows(sheet, data, accounts, vals, false, '一般 #' + n, dump);
  const rev = blocks['營收'], expense = COSTS.reduce((t, k) => t + blocks[k], 0);

  C.eq(sheet.groups.map((g) => g.title), BLOCKS.map((b) => TITLE[b]), '一般 #' + n + ' 大項順序', dump);
  sheet.groups.forEach((g, gi) => {
    const b = BLOCKS[gi];
    C.ok(near(g.sum, blocks[b] / 100), '一般 #' + n + ' ' + b + ' 小計', { got: g.sum, want: blocks[b] / 100, dump });
    // 中項小計＝該中項裡計入損益科目的加總（含沒顯示的列）
    g.sections.filter((s) => s.key).forEach((s) => {      // 沒名稱的那一段畫面與 Excel 都不印小計
      hit('sub_section_' + (s.key === '庫存' ? 'stock' : 'custom'));
      const ids = accounts.filter((a) => a.active && a.in_pnl && a.block === b && (s.key === '庫存' ? (a.params.carry_from || /^A0(21|30)$/.test(a.acc_id)) : s.key === 'sub1' ? a.params.sub === 'sub1' : !a.params.carry_from && !/^A0(21|30)$/.test(a.acc_id) && a.params.sub !== 'sub1')).map((a) => a.acc_id);
      C.ok(near(s.sum, ids.reduce((t, id) => t + (vals[id] || 0), 0) / 100), '一般 #' + n + ' ' + b + '／' + s.key + ' 中項小計', { got: s.sum, dump });
    });
    // 畫面上看得到的列加起來要等於小計
    const shown = allRows(g).filter((r) => !r.notInPnl || (b === '營收' && (/^A001-/.test(r.id) || /^A00[1-5]$/.test(r.id))));
    const shownSum = shown.reduce((t, r) => t + rowCents(r, vals), 0);
    C.ok(shownSum === blocks[b], '一般 #' + n + ' ' + b + ' 看得到的列加起來＝小計', { shownSum, block: blocks[b], rows: shown.map((r) => [r.id, r.value]), dump });
    if (b === '包材') {
      // 總公司帳單不進小計（列上要講）；總公司-包材有金額就要列、0 元不列
      C.eq(allRows(g).filter((r) => r.id === 'A023').map((r) => r.note), allRows(g).some((r) => r.id === 'A023') ? ['不計入小計'] : [], '一般 #' + n + ' 總公司帳單標不計入小計', dump);
      C.eq(allRows(g).filter((r) => r.id === 'A024').map((r) => cents(r.value)), vals.A024 !== 0 ? [vals.A024] : [], '一般 #' + n + ' 總公司-包材列', dump);
      if (vals.A024 > 0) hit('a024_shown'); if (vals.A024 < 0) hit('a024_negative'); if (vals.A024 === 0) hit('a024_zero');
    }
    // 每一列顯示的值＝該科目金額
    allRows(g).filter((r) => !r.acc).forEach((r) => C.ok(near(r.value, (vals[r.id] || 0) / 100), '一般 #' + n + ' 列 ' + r.id + ' 金額', { got: r.value, want: (vals[r.id] || 0) / 100, dump }));
    const wantPct = COSTS.includes(b) && rev > 0 ? Math.round((blocks[b] / 100) / (rev / 100) * 100) : null;
    C.eq(g.pct, wantPct, '一般 #' + n + ' ' + b + ' 占收入', dump);
  });
  // 收款別八列
  const revRows = allRows(sheet.groups[0]);
  const payRows = revRows.filter((r) => /^A001-/.test(r.id));
  if (expectSplit) {
    hit('split_applied');
    const want = [['現金', pay.cash], ['LINE Pay', pay.lp + pay.lpo], ['foodpanda', pay.fp], ['Uber Eats', pay.ue], ['街口', pay.jkp + pay.jko], ['全盈', pay.qy + pay.qyo], ['信用卡', pay.card], ['外送', pay.misc]];
    C.eq(payRows.map((r) => [r.name, cents(r.value)]), want, '一般 #' + n + ' 收款別八列（名稱、順序、金額）', dump);
    C.eq(payRows.reduce((t, r) => t + cents(r.value), 0), vals.A006, '一般 #' + n + ' 八列加總＝營業額', dump);
    const others = revRows.filter((r) => !/^A001-/.test(r.id) && !r.notInPnl).reduce((t, r) => t + rowCents(r, vals), 0);
    C.eq(payRows.reduce((t, r) => t + cents(r.value), 0) + others, blocks['營收'], '一般 #' + n + ' 八列＋其他營收列＝營收小計', dump);
    C.ok(!revRows.some((r) => /^A00[1-5]$/.test(r.id)), '一般 #' + n + ' 分列後沒有重複的五列', dump);
  } else C.ok(payRows.length === 0, '一般 #' + n + ' 不該分列（' + story + '）', { rows: payRows.map((r) => r.id), dump });

  C.ok(near(sheet.income, rev / 100) && near(sheet.expense, expense / 100) && near(sheet.net, net / 100) && sheet.real === null, '一般 #' + n + ' 收入／支出／淨利', { got: [sheet.income, sheet.expense, sheet.net], want: [rev / 100, expense / 100, net / 100], dump });
  const wantLines = [['收入', rev], ['支出', -expense], ['營業稅', -blocks['營業稅']], ['其他收入', blocks['營業外收入']], ['淨利', net]];
  C.eq(sheet.lines.map((l) => [l[0], cents(l[1]) || 0]), wantLines.map((l) => [l[0], l[1] || 0]), '一般 #' + n + ' 總計列', dump);
  const card = netCard(sheet, fmtInt);
  C.eq([card.title, card.big, card.neg], ['淨利', fmtInt(net / 100), net < 0], '一般 #' + n + ' 淨利卡', dump);
  if (net < 0) hit('net_negative');
  if (rev <= 0) hit('rev_zero_or_negative');

  // 下載的 Excel「本月損益」分頁
  const aoa = buildMonthAoa(sheet, { storeName: '假店', month: MONTH, status: data.status, values: data.result.accounts });
  const val = (c) => (c && c.t === 'n' ? cents(c.v) : 0);
  const den = rev;
  BLOCKS.forEach((b) => {
    const rowsOfG = aoa.filter((r) => r.length === 6 && r[0].v === TITLE[b]);
    const items = rowsOfG.filter((r) => r[2].v !== '小計' && r[2].v !== '');
    const total = rowsOfG.find((r) => r[2].v === '小計' && r[1].v === '');
    C.ok(!!total && val(total[3]) === blocks[b], '一般 #' + n + ' Excel ' + b + ' 小計', { got: total && total[3], want: blocks[b] / 100, dump });
    const uiRows = allRows(sheet.groups[BLOCKS.indexOf(b)]);
    C.eq(items.map((r) => val(r[3])), uiRows.map((r) => (r.kind === 'wait' && !r.value ? 0 : rowCents(r, vals))), '一般 #' + n + ' Excel ' + b + ' 各列金額＝畫面', dump);
    if (b === '包材') {
      // Excel 上扣掉標了不計入的總公司帳單、不計入費用的自加項目，其餘列加起來＝小計
      const counted = items.filter((r, i) => !uiRows[i].notInPnl);
      C.ok(counted.reduce((t, r) => t + val(r[3]), 0) === blocks[b], '一般 #' + n + ' Excel 包材列加起來＝小計', { got: counted.map((r) => val(r[3])), block: blocks[b], dump });
      items.forEach((r, i) => { if (uiRows[i].id === 'A023') C.ok(String(r[5].v).includes('不計入小計'), '一般 #' + n + ' Excel 總公司帳單說明欄', { note: r[5].v, kind: uiRows[i].kind, dump }); });
    }
  });
  C.eq(aoa.filter((r) => r.length === 6 && r[0].v === '總計').map((r) => [r[2].v, val(r[3])]), wantLines.map((l) => [l[0], l[1] || 0]), '一般 #' + n + ' Excel 總計列', dump);
  checkXlsx(sheet, aoa, data, accounts, vals, false, den, BLOCKS.map((b) => TITLE[b]), checked, '一般 #' + n, dump);
}

// ============================================================
// 2. 總部（自己的清單；沒有專案津貼）
// ============================================================
const HQ_N = 300;
for (let n = 0; n < HQ_N; n++) {
  const accounts = hqAccounts();
  if (chance(0.5)) { accounts.push({ acc_id: 'A223', block: '人事', name: '專案津貼（已停用）', mode: '連接器', params: { group: '人事' }, active: false, in_pnl: true, sort: 99 }); hit('hq_disabled_item'); }
  const density = pick([0, 0.2, 0.5, 0.9, 1]);
  const { entries, vals } = genMonth(accounts, density);
  const blocks = blocksOf(accounts, vals), net = netOf(blocks);
  const ctx = genContext(accounts, entries), thisMonth = pick([MONTH, '2026-12']);
  const data = { own_accounts: true, accounts, status: '草稿', manual_fixed: ctx.manual_fixed, prefill: ctx.prefill, suggest: ctx.suggest, prev: ctx.prev, inventory: ctx.inventory, thisMonth, entries, subs: [],
    result: { accounts: floatMap(vals), blocks: floatMap(blocks), net_profit: net / 100, pending: ctx.pending, estimates: {} } };
  const sheet = buildSheet({ data, accounts: [], month: MONTH, thisMonth });
  const dump = { n, density, thisMonth };
  const checked = checkRows(sheet, data, accounts, vals, true, '總部 #' + n, dump);
  const sumGroup = (name) => accounts.filter((a) => a.active && a.in_pnl && a.params.group === name).reduce((t, a) => t + (vals[a.acc_id] || 0), 0);
  const income = sumGroup('營業收入'), misc = sumGroup('雜項支出'), people = sumGroup('人事'), used = sumGroup('庫存');
  const plain = income - misc - people;
  C.eq(sheet.groups.map((g) => [g.title, cents(g.sum)]), [['營業收入', income], ['雜項支出', misc], ['人事', people], ['庫存盤點', used]], '總部 #' + n + ' 四大項小計', dump);
  C.ok(plain - used === net, '總部 #' + n + ' 測試資料自洽：淨利−用掉庫存＝引擎淨利', { plain, used, net });
  C.ok(near(sheet.income, income / 100) && near(sheet.net, plain / 100) && near(sheet.real, (plain - used) / 100) && near(sheet.expense, (income - plain) / 100),
    '總部 #' + n + ' 收入／支出／淨利／耗用淨利', { got: [sheet.income, sheet.expense, sheet.net, sheet.real], want: [income, income - plain, plain, plain - used], dump });
  C.eq(sheet.lines.map((l) => [l[0], cents(l[1]) || 0]), [['收入', income], ['支出', -(income - plain)], ['淨利', plain], ['這個月用掉的庫存', -used], ['實際耗用淨利', plain - used]].map((l) => [l[0], l[1] || 0]), '總部 #' + n + ' 總計列', dump);
  const card = netCard(sheet, fmtInt);
  const left = checked.missingRows.length ? '還缺的 ' + checked.missingRows.length + ' 項沒算進去' : '';   // 這組資料沒有估算，還缺的全部沒算進去
  C.eq([card.title, card.big, card.neg, card.small], ['耗用淨利', fmtInt((plain - used) / 100), plain - used < 0, ['淨利 ' + fmtInt(sheet.net), left].filter(Boolean).join('，')], '總部 #' + n + ' 淨利卡', dump);
  sheet.groups.forEach((g) => {
    const want = { 營業收入: income, 雜項支出: misc, 人事: people, 庫存盤點: used }[g.title];
    const shown = allRows(g).filter((r) => !r.notInPnl);
    C.eq(shown.reduce((t, r) => t + rowCents(r, vals), 0), want, '總部 #' + n + ' ' + g.title + ' 看得到的列加起來＝小計', dump);
    g.sections.filter((s) => s.key).forEach((s) => C.eq(cents(s.sum), accounts.filter((a) => a.active && a.in_pnl && a.params.group === g.key && a.params.sub === s.key).reduce((t, a) => t + (vals[a.acc_id] || 0), 0), '總部 #' + n + ' ' + s.key + ' 中項小計', dump));
    C.ok(!allRows(g).some((r) => r.id === 'A223'), '總部 #' + n + ' 停用的專案津貼不出現', dump);
  });
  if (used !== 0) hit('hq_stock_used');
  if (plain - used < 0) hit('hq_net_negative');
  const aoa = buildMonthAoa(sheet, { storeName: '假總部', month: MONTH, status: '草稿', values: data.result.accounts });
  const val = (c) => (c && c.t === 'n' ? cents(c.v) : 0);
  C.eq(aoa.filter((r) => r.length === 6 && r[2].v === '小計' && r[1].v === '').map((r) => [r[0].v, val(r[3])]), [['營業收入', income], ['雜項支出', misc], ['人事', people], ['庫存盤點', used]], '總部 #' + n + ' Excel 大項小計', dump);
  ['營業收入', '雜項支出', '人事', '庫存盤點'].forEach((t, i) => {
    const items = aoa.filter((r) => r.length === 6 && r[0].v === t && r[2].v !== '小計' && r[2].v !== '');
    C.eq(items.reduce((s, r) => s + val(r[3]), 0), [income, misc, people, used][i], '總部 #' + n + ' Excel ' + t + ' 各列加起來＝小計', dump);
  });
  C.eq(aoa.filter((r) => r.length === 6 && r[0].v === '總計').map((r) => val(r[3])), [income, -(income - plain) || 0, plain, -used || 0, plain - used], '總部 #' + n + ' Excel 總計列', dump);
  checkXlsx(sheet, aoa, data, accounts, vals, true, income, ['營業收入', '雜項支出', '人事', '庫存盤點'], checked, '總部 #' + n, dump);
}

// ============================================================
// 3. 當日損益（估）卡片的表與上半兩行（PR #309）
// ============================================================
const DAILY_N = 300;
for (let n = 0; n < DAILY_N; n++) {
  const D = ri(1, 31);
  const finalized = chance(0.3);
  const mk = () => Object.fromEntries(BLOCKS.map((k) => [k, k === '營收' ? pick([0, ri(1, 20000000)]) : pick([0, ri(1, 3000000), -ri(1, 100000), ri(0, 99) * 100 + 50])]));
  const days = [];
  for (let i = 1; i <= D; i++) {
    const b = mk();
    days.push({ date: '2026-12-' + String(i).padStart(2, '0'), pos: pick(['ok', 'ok', 'ok', 'missing', 'zero']), b });
  }
  const sum = Object.fromEntries(BLOCKS.map((k) => [k, days.reduce((t, d) => t + d.b[k], 0)]));
  const mtdB = finalized && chance(0.6) ? mk() : sum;      // 已定稿：本月合計＝帳上，可能跟每天加總不同
  const data = { finalized, through: days[D - 1].date, d: D,
    days: days.map((d) => ({ date: d.date, pos: d.pos, blocks: floatMap(d.b), net_profit: netOf(d.b) / 100 })),
    mtd: { blocks: floatMap(mtdB), net_profit: netOf(mtdB) / 100 } };
  const t = tableRows(data);
  const wantCells = (b) => ({ rev: b['營收'], food: b['食材'] + b['包材'], labor: b['人事'], ctrl: b['可控'], fixed: b['不可控'], tax: b['營業外收入'] - b['營業稅'], net: netOf(b) });
  const gotCells = (r) => Object.fromEntries(Object.entries(r.cells).map(([k, v]) => [k, cents(v) || 0]));
  const z = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v || 0]));
  C.eq(t.rows.map(gotCells), days.map((d) => z(wantCells(d.b))), '當日 #' + n + ' 每天各欄');
  C.eq(gotCells(t.total), z(wantCells(mtdB)), '當日 #' + n + ' 本月至今各欄');
  [...t.rows, t.total].forEach((r) => { const c = gotCells(r); C.ok(c.rev - c.food - c.labor - c.ctrl - c.fixed + c.tax === c.net, '當日 #' + n + ' 橫向相加＝當日損益', c); });
  if (!finalized) { ['rev', 'food', 'labor', 'ctrl', 'fixed', 'tax', 'net'].forEach((k) => C.ok(t.rows.reduce((s, r) => s + gotCells(r)[k], 0) === gotCells(t.total)[k], '當日 #' + n + ' 直向相加 ' + k)); hit('daily_open'); }
  else hit('daily_finalized');
  C.eq(t.cols.filter((c) => c.est).map((c) => c.id), finalized ? [] : ['food', 'labor', 'ctrl', 'fixed', 'tax', 'net'], '當日 #' + n + ' 「估」標在哪幾欄');
  const s = summary(data);
  const net = netOf(mtdB), rev = mtdB['營收'];
  const pctV = rev > 0 ? Math.round((net / 100) / (rev / 100) * 1000) / 10 : null;
  C.eq([cents(s.latest.rev), cents(s.latest.net) || 0, cents(s.mtd.rev), cents(s.mtd.net) || 0, s.mtd.range, s.mtd.pct],
    [days[D - 1].b['營收'], netOf(days[D - 1].b) || 0, rev, net || 0, '1–' + D, pctV === null ? '' : (pctV < 0 ? '−' : '') + Math.abs(pctV).toFixed(1) + '%'], '當日 #' + n + ' 上半兩行');
  if (pctV !== null && pctV < 0) hit('daily_loss');
  const a = ri(-900000, 900000) / 100, b = chance(0.3) ? a + pick([0.5, -0.5, 1.5]) : ri(-900000, 900000) / 100;
  const ra = Math.round(a), rb = Math.round(b);
  C.eq(revDiffText({ asof: { rev_diff: { daily: a, ledger: b } } }),
    '每天的營業額加起來是 ' + fmtNum(ra) + ' 元，帳上的營業額是 ' + fmtNum(rb) + ' 元，相差 ' + fmtNum(Math.abs(ra - rb)) + ' 元。每天的數字是照每天的營業額估的，加起來不一定等於本月合計。', '當日 #' + n + ' 已定稿差額那行');
  C.eq(fmtNum(a), (Math.round(a) < 0 ? '−' : '') + fmtInt(Math.abs(Math.round(a))), '當日 #' + n + ' 整數顯示照 Math.round');
}

// ============================================================
// 4. 已知差異與規格沒寫到的行為（固定案例）
// ============================================================
{
  const accounts = sharedAccounts();
  const vals = Object.fromEntries(accounts.map((a) => [a.acc_id, 0]));
  vals.A023 = 1943000; vals.A085 = 600000; vals.A087 = 178000; vals.A024 = 1943000 - 600000 - 178000;
  const entries = [E({ acc_id: 'A023' }, 1943000, '手動'), E({ acc_id: 'A085' }, 600000, '固定'), E({ acc_id: 'A087' }, 178000, '固定')];
  const blocks = blocksOf(accounts, vals);
  const sheet = buildSheet({ data: { entries, result: { accounts: floatMap(vals), blocks: floatMap(blocks), net_profit: netOf(blocks) / 100, pending: [] } }, accounts, month: MONTH, thisMonth: MONTH });
  const pack = sheet.groups[2];
  const counted = allRows(pack).filter((r) => !r.notInPnl).reduce((t, r) => t + cents(r.value), 0);
  C.eq([cents(pack.sum), counted], [1165000, 1165000], '固定案例：包材小計 11,650＝看得到且計入的列');
  C.eq(allRows(pack).filter((r) => r.value !== 0).map((r) => [r.id, r.value, r.note || r.source]), [['A023', 19430, '不計入小計'], ['A024', 11650, '總公司帳單扣管理費、POS 費']], '固定案例：有金額的只有總公司帳單、總公司-包材兩列');
  const items = buildMonthAoa(sheet, { storeName: '假店', month: MONTH, status: '草稿', values: floatMap(vals) }).filter((r) => r.length === 6 && r[0].v === '包材' && r[2].v !== '' && r[3].v !== 0);
  C.eq(items.map((r) => [r[2].v, r[3].v, r[5].v]), [['科目A023', 19430, '不計入小計'], ['科目A024', 11650, '自動：總公司帳單扣管理費、POS 費'], ['小計', 11650, '']], '固定案例：Excel 包材');
}

{
  const accounts = sharedAccounts();
  const vals = Object.fromEntries(accounts.map((a) => [a.acc_id, 0]));
  vals.A001 = 10000; vals.A006 = 10000;
  const note = 'pay11=v1|' + PAY_KEYS.map((k) => k + ':' + (k === 'cash' ? 100 : 0)).join('|');
  const blocks = blocksOf(accounts, vals);
  const run = (extra) => buildSheet({ data: { entries: [{ row_id: 'pos', acc_id: 'A001', amount: 100, source: POS, split_months: 1, void: false, note }, ...extra], result: { accounts: floatMap(vals), blocks: floatMap(blocks), net_profit: netOf(blocks) / 100, pending: [] } }, accounts, month: MONTH, thisMonth: MONTH });
  const n8 = (sheet) => allRows(sheet.groups[0]).filter((r) => /^A001-/.test(r.id)).length;
  C.eq(n8(run([])), 8, '固定案例：沒有人工明細時分八列');
  C.known(n8(run([{ row_id: 'z', acc_id: 'A003', amount: 0, source: '確認為0', split_months: 1, void: false }])) === 0,
    'PR #327 說明寫「A001 到 A005 有非 0 的人工明細」才不分列；A003 人工 0 元系統也不分列（modules/pnl/views/month-lib.js:145）',
    '程式註解說明是刻意的（分列會把那一列拿掉，人工 0 元就看不到、作廢不了）；是 PR 說明沒寫到，金額不受影響。');
}

const MUST = ['formula_negative', 'sub_section_stock', 'sub_section_custom', 'entry_negative', 'sign_minus_nonzero', 'custom_item', 'custom_not_in_pnl', 'net_negative', 'rev_zero_or_negative', 'a024_shown', 'a024_negative', 'a024_zero', 'split_applied',
  'pay_none', 'pay_ok', 'pay_off_by_cent', 'pay_bad_order', 'pay_missing_key', 'pay_two_segments', 'pay_v2', 'pay_manual_nonzero', 'pay_manual_zero_a001', 'pay_manual_zero_a002', 'pay_two_machine', 'pay_voided_manual',
  'hq_disabled_item', 'hq_stock_used', 'hq_net_negative', 'daily_open', 'daily_finalized', 'daily_loss',
  'cell_amount', 'last_split', 'inv_row', 'inv_split', 'inv_now_empty', 'inv_last_empty_草稿', 'inv_last_empty_定稿', 'missing_some', 'pct_number', 'pct_blank', 'note_stock', 'note_inv', 'past_month', 'current_month'];
C.ok(MUST.every((k) => cover[k]), '每一種分支都抽到', MUST.filter((k) => !cover[k]));
console.log('\n抽樣分布：一般門市 ' + SHARED_N + ' 組、總部清單 ' + HQ_N + ' 組、當日損益卡 ' + DAILY_N + ' 組');
console.log('分支次數：' + MUST.map((k) => k + '=' + (cover[k] || 0)).join(' '));
C.done();
