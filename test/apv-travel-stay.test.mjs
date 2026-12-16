// node test/apv-travel-stay.test.mjs —— 差旅餐費「住宿」明細（k:'stay'）計算核心（ApprovalTravel.gs 純函式）
// 規則（人資辦法＋主管同意「每天最多 1,200 元」）與設計：docs/approvals/travel-spec.md 第 17 節。每個案例在註解寫手算式。
// ⚠ 姓名、工號全是假資料（測試甲、DZY9xx；dzy 是 public repo）。

'use strict';

import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const DIR = path.join(ROOT, 'apps-script', 'platform');

let passed = 0;
let failed = 0;
function ok(cond, label, extra) {
  if (cond) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); }
}
const J = (x) => JSON.stringify(x);

function loadSb(fareSrc, travelSrc) {
  const sb = {};
  vm.createContext(sb);
  vm.runInContext(fareSrc, sb, { filename: 'ApprovalTravelFare.gs' });
  vm.runInContext(travelSrc, sb, { filename: 'ApprovalTravel.gs' });
  return sb;
}
const FARE_SRC = fs.readFileSync(path.join(DIR, 'ApprovalTravelFare.gs'), 'utf8');
const sb = loadSb(FARE_SRC, fs.readFileSync(path.join(DIR, 'ApprovalTravel.gs'), 'utf8'));

// ── 共用假資料（同 apv-travel-calc.test.mjs）──
const EMP = 'DZY901';
const NOW = Date.parse('2026-12-20T10:00:00+08:00');          // 台北今天＝2026-12-20（期限 30 天 → 最早 2026-11-20）
const MIN = 60 * 1000;
const CFG = sb.apvTravelCfgSnap_(null).cfg;                    // 預設：4.5 元、240、100、6 小時、30 天（沒有 stay_cap：舊設定）
const CFGS = Object.assign({}, CFG, { stay_cap: 1200 });       // 新設定快照（帶 stay_cap）
const D = (n) => '2026-12-' + String(n).padStart(2, '0');

const tripDay = (rows) => ({ state: rows.length ? 'ok' : 'none', fetched_at: NOW - 5 * MIN, fresh_at: NOW - 10 * MIN, rows });
const NONE = () => tripDay([]);
function daysOf(from, to) {
  const out = {};
  for (let ms = Date.parse(from + 'T00:00:00Z'); !isNaN(ms) && ms <= Date.parse(to + 'T00:00:00Z'); ms += 86400000) out[new Date(ms).toISOString().slice(0, 10)] = NONE();
  return out;
}
const shaOfId = (id) => crypto.createHash('sha256').update('photo:' + id).digest('hex');
function autoSha(body, others) {
  const m = {};
  const take = (b) => {
    if (typeof b === 'string') { try { b = JSON.parse(b); } catch (_) { return; } }
    ((b && Array.isArray(b.items)) ? b.items : []).forEach((it) => { if (it && typeof it.file === 'string' && it.file.trim()) m[it.file.trim()] = shaOfId(it.file.trim()); });
  };
  take(body);
  (others || []).forEach((x) => take(x && x.body));
  return m;
}
/** o.body 蓋在預設表頭上；預設開關開、設定＝新快照（帶 stay_cap 1200） */
function run(o, S) {
  const api = S || sb;
  const body = Object.assign({ v: 1, date_from: D(16), date_to: D(18), desc: '測試出差' }, o.body);
  const base = Object.assign({ cfg: CFGS, emp: EMP, now_ms: NOW, stay_on: true, trips: daysOf(body.date_from, body.date_to), geos: {}, others: [] }, o, { body });
  if (!('file_sha' in o)) base.file_sha = autoSha(body, base.others);
  return api.apvTravelCalc_(base);
}
const codes = (r) => r.errors.map((e) => e.code);
let seq = 0;
const stay = (date, nights, paid, o) => Object.assign({ k: 'stay', date, nights, paid, file: 'FS' + (++seq), reason: '連續出差，已向測試主管提報' }, o || {});
const park = (date, paid) => ({ k: 'park', date, paid, file: 'FP' + (++seq) });
const metro = (date, paid) => ({ k: 'transit', date, mode: 'metro', paid, file: 'FM' + (++seq), note: '測試' });
/** 別張有效單的存檔形狀（只含查重要看的欄位） */
const otherForm = (id, items) => ({ id, body: { v: 1, items, days: [] } });
const stayStored = (date, nights, paid) => Object.assign(stay(date, nights, paid), { calc: { nights, cap_night: 1200, cap_total: nights * 1200, granted: Math.min(paid, nights * 1200), flags: [] } });

// ============================================================
// 1. 核給＝min(發票總金額, 晚數 × 每晚上限)
// ============================================================
{
  // 剛好上限：1 晚 × 1,200＝1,200，發票 1,200 → 核給 1,200，沒有 cap_cut
  const r = run({ body: { items: [stay(D(16), 1, 1200)] } });
  const c = r.calc && r.calc.items[0].calc;
  ok(r.errors.length === 0 && J(c) === J({ nights: 1, cap_night: 1200, cap_total: 1200, granted: 1200, flags: [] }), 'S1 剛好上限：1 晚、發票 1,200 → 核給 1,200、無旗標', { c, e: r.errors });
  ok(r.amount === 1200 + 0 && r.calc.totals.stay === 1200 && r.calc.totals.total === 1200, 'S1 合計 1,200（totals.stay 1,200）', r.calc && r.calc.totals);
  // 超過：1 晚、發票 1,500 → 核給 1,200，cap_cut
  const r2 = run({ body: { items: [stay(D(16), 1, 1500)] } });
  ok(r2.errors.length === 0 && r2.calc.items[0].calc.granted === 1200 && J(r2.calc.items[0].calc.flags) === J(['cap_cut']), 'S2 超過：發票 1,500 → 只給 1,200、cap_cut', r2.calc && r2.calc.items[0].calc);
  // 低於：1 晚、發票 1,000 → 核給 1,000
  const r3 = run({ body: { items: [stay(D(16), 1, 1000)] } });
  ok(r3.errors.length === 0 && r3.calc.items[0].calc.granted === 1000 && r3.calc.items[0].calc.flags.length === 0, 'S3 低於：發票 1,000 → 核給 1,000、無旗標');
  // 多晚：2 晚 × 1,200＝2,400，發票 3,000 → 核給 2,400
  const r4 = run({ body: { items: [stay(D(16), 2, 3000)] } });
  ok(r4.errors.length === 0 && r4.calc.items[0].calc.granted === 2400 && r4.calc.items[0].calc.cap_total === 2400, 'S4 多晚：2 晚、發票 3,000 → 2,400', r4.calc && r4.calc.items[0].calc);
  // 多晚、發票低於合計上限：2 晚、發票 2,000 → 核給 2,000（不要求每晚都滿）
  ok(run({ body: { items: [stay(D(16), 2, 2000)] } }).calc.items[0].calc.granted === 2000, 'S4b 2 晚、發票 2,000（低於 2,400）→ 2,000');
  // 晚數上限：最多 2 晚（16→18）；3 晚超出迄日 → stay_out（見第 3 節）；這裡驗每晚上限來自設定
  const r5 = run({ body: { items: [stay(D(16), 2, 9000)] }, cfg: Object.assign({}, CFGS, { stay_cap: 1000 }) });
  ok(r5.calc.items[0].calc.cap_night === 1000 && r5.calc.items[0].calc.granted === 2000 && r5.calc.cfg.stay_cap === 1000, 'S5 設定 stay_cap 1,000：2 晚 × 1,000＝2,000、快照記 stay_cap 1,000', r5.calc && r5.calc.cfg);
  // 上限 0：核給 0、cap_cut；單獨一筆 → 合計 0 不能送
  const r6 = run({ body: { items: [stay(D(16), 1, 500)] }, cfg: Object.assign({}, CFGS, { stay_cap: 0 }) });
  ok(r6.calc.items[0].calc.granted === 0 && codes(r6).includes('zero_total'), 'S6 stay_cap 0：核給 0、這張單沒有可核給的金額');
  // 算式文字：前後端一致（前端 travel-cards.js stayFormula 同一句，由 test/apv-travel-front.test.mjs 比對）
  ok(sb.apvTravelStayFormula_(2, 1200, 3000, 2400) === '2 晚 × 上限 1,200＝2,400，發票 3,000，核給 2,400', 'S7 算式文字', sb.apvTravelStayFormula_(2, 1200, 3000, 2400));
  ok(sb.apvTravelStayFormula_(1, 1200, 999, 999) === '1 晚 × 上限 1,200＝1,200，發票 999，核給 999', 'S7b 算式文字（低於上限）');
}

// ============================================================
// 2. 欄位驗證：晚數、發票總金額、事由、收據
// ============================================================
{
  const bad = (n, label) => { const r = run({ body: { items: [stay(D(16), n, 1000)] } }); ok(r.errors.length > 0 && codes(r).includes('bad_nights') && r.calc.items[0].calc === null && r.calc.totals.stay === 0, label, { n, c: codes(r) }); };
  bad(0, 'N1 0 晚 → bad_nights');
  bad(-1, 'N1 負數晚數 → bad_nights');
  bad(1.5, 'N1 小數晚數 1.5 → bad_nights');
  bad('1.5', 'N1 字串小數 "1.5" → bad_nights');
  bad('99999999999999999999', 'N1 超長數字字串 → bad_nights');
  bad(1e21, 'N1 超大數字 1e21 → bad_nights');
  bad('', 'N1 空字串 → bad_nights');
  bad(null, 'N1 null → bad_nights');
  bad('二', 'N1 非數字 → bad_nights');
  bad(true, 'N1 true → bad_nights');
  bad(31, 'N1 31 晚（超過一張單 31 天的上限）→ bad_nights');
  const okn = run({ body: { date_from: D(16), date_to: D(18), items: [stay(D(16), '2', 2400)] } });
  ok(okn.errors.length === 0 && okn.calc.items[0].nights === 2 && okn.calc.items[0].paid === 2400, 'N2 數字字串 "2" 可以，存成數字 2', okn.errors);
  const badp = (p, label) => { const r = run({ body: { items: [stay(D(16), 1, p)] } }); ok(codes(r).includes('bad_paid'), label, { p, c: codes(r) }); };
  badp(0, 'P1 發票 0 → bad_paid'); badp(-100, 'P1 發票負數 → bad_paid'); badp(1200.5, 'P1 發票小數 → bad_paid'); badp('1200.5', 'P1 發票字串小數 → bad_paid');
  badp('99999999999999999999', 'P1 發票超長數字字串 → bad_paid'); badp(100001, 'P1 發票 100,001（超過 100,000）→ bad_paid'); badp('', 'P1 發票空白 → bad_paid'); badp(undefined, 'P1 發票沒填 → bad_paid');
  ok(run({ body: { items: [stay(D(16), 1, 100000)] } }).errors.length === 0, 'P2 發票剛好 100,000 可以（核給仍受上限）');
  // 事由必填
  const noRes = (v) => run({ body: { items: [stay(D(16), 1, 1000, { reason: v })] } });
  ok(codes(noRes('')).includes('stay_need_reason') && codes(noRes('   ')).includes('stay_need_reason') && codes(noRes(undefined)).includes('stay_need_reason'), 'R1 住宿事由空白／只有空白／沒填 → stay_need_reason');
  ok(noRes('x'.repeat(101)).errors.some((e) => e.code === 'stay_need_reason') && noRes('x'.repeat(100)).errors.length === 0, 'R1 事由最多 100 字');
  const rr = noRes('  連續出差，已向測試主管提報  ');
  ok(rr.calc.items[0].reason === '連續出差，已向測試主管提報', 'R2 事由去前後空白後存');
  ok(noRes('').errors.find((e) => e.code === 'stay_need_reason').msg.includes('請寫住宿原因，以及已向哪位主管提報'), 'R3 錯誤訊息＝提示文字');
  // 收據必附
  const r0 = run({ body: { items: [stay(D(16), 1, 1000, { file: '' })] } });
  ok(codes(r0).includes('need_file'), 'F1 沒附收據 → need_file');
  // 收據防重：同單、與停車用同一張（內容雜湊相同）、別張單
  const pk = park(D(17), 100);
  const dupFile = run({ body: { items: [stay(D(16), 1, 1000, { file: 'FA' }), Object.assign(pk, { file: 'FB' })] }, file_sha: { FA: shaOfId('same'), FB: shaOfId('same') } });
  ok(codes(dupFile).includes('file_dup'), 'F2 住宿與停車用內容相同的照片 → file_dup', dupFile.errors);
  const dupId = run({ body: { items: [stay(D(16), 1, 1000, { file: 'FA' }), stay(D(17), 1, 1000, { file: 'FA' })] } });
  ok(codes(dupId).includes('file_dup'), 'F2 同一個檔號用在兩筆 → file_dup');
  const dupOther = run({ body: { items: [stay(D(16), 1, 1000, { file: 'FA' })] }, others: [otherForm('APV-X1', [Object.assign(park(D(17), 100), { file: 'FO', calc: { granted: 100 } })])], file_sha: { FA: shaOfId('same2'), FO: shaOfId('same2') } });
  ok(codes(dupOther).includes('file_dup') && dupOther.errors[0].msg.includes('APV-X1'), 'F3 照片與本人別張有效單的收據相同 → file_dup（指出單號）', dupOther.errors);
  const noHash = run({ body: { items: [stay(D(16), 1, 1000)] }, file_sha: {} });
  ok(codes(noHash).includes('file_hash_missing'), 'F4 查不到收據雜湊 → 不放行（file_hash_missing）');
}

// ============================================================
// 3. 日期：入住日 ≥ 出差起日、入住日＋晚數 ≤ 出差迄日；當天來回不能報
// ============================================================
{
  // 出差 12/16–12/18：入住 12/16 住 2 晚（16、17 晚）→ 12/18 離開 ＝ 迄日，可以
  ok(run({ body: { items: [stay(D(16), 2, 1000)] } }).errors.length === 0, 'T1 入住 12/16 住 2 晚（離開日 12/18＝迄日）→ 可以');
  // 迄日當晚要擋：入住 12/18 住 1 晚 → 離開 12/19 > 迄日
  const e1 = run({ body: { items: [stay(D(18), 1, 1000)] } });
  ok(codes(e1).includes('stay_out') && e1.errors[0].path === 'items.0.nights', 'T2 迄日當晚（入住 12/18、1 晚）→ 擋（stay_out）', e1.errors);
  // 住 3 晚：12/16 → 離開 12/19 > 12/18
  ok(codes(run({ body: { items: [stay(D(16), 3, 1000)] } })).includes('stay_out'), 'T3 12/16 住 3 晚（離開 12/19 > 迄日）→ stay_out');
  // 入住日早於起日
  ok(codes(run({ body: { date_from: D(16), date_to: D(18), items: [stay(D(15), 1, 1000)] } })).includes('date_out'), 'T4 入住日早於出差起日 → date_out');
  // 入住日不是日期
  ok(codes(run({ body: { items: [stay('2026-02-30', 1, 1000)] } })).includes('bad_date') && codes(run({ body: { items: [stay('', 1, 1000)] } })).includes('bad_date'), 'T5 入住日不是真的日期 → bad_date');
  // 當天來回：起訖同一天，住 1 晚 → 離開 12/17 > 12/16
  const sd = run({ body: { date_from: D(16), date_to: D(16), items: [stay(D(16), 1, 1000)] } });
  ok(codes(sd).includes('stay_out'), 'T6 當天來回（起迄同日）不能報住宿', sd.errors);
  // 起迄兩天：只能住 12/16 一晚
  ok(run({ body: { date_from: D(16), date_to: D(17), items: [stay(D(16), 1, 1000)] } }).errors.length === 0 && codes(run({ body: { date_from: D(16), date_to: D(17), items: [stay(D(17), 1, 1000)] } })).includes('stay_out'), 'T7 起迄 12/16–12/17：入住 12/16 可以、入住 12/17 擋');
  // 跨月：11/30 起、12/02 迄（今天 12/20，期限 11/20 前可）；入住 11/30 住 2 晚 → 離開 12/02 ＝ 迄日
  const cm = run({ body: { date_from: '2026-11-30', date_to: '2026-12-02', items: [stay('2026-11-30', 2, 2000)] } });
  ok(cm.errors.length === 0 && cm.calc.items[0].calc.granted === 2000, 'T8 跨月：11/30 入住 2 晚（11/30、12/01 兩晚）→ 可以', cm.errors);
  const cm3 = run({ body: { date_from: '2026-11-30', date_to: '2026-12-02', items: [stay('2026-11-30', 3, 2000)] } });
  ok(codes(cm3).includes('stay_out'), 'T8b 跨月 11/30 住 3 晚 → 擋（離開 12/03 > 12/02）');
  // 跨月跨年：12/31 → 隔年 1/02（出差日不能是未來，所以用 NOW 往後的 now_ms）
  const NOW2 = Date.parse('2027-01-05T10:00:00+08:00');
  const nyTrips = daysOf('2026-12-31', '2027-01-02');
  Object.keys(nyTrips).forEach((d) => { nyTrips[d] = Object.assign({}, nyTrips[d], { fetched_at: NOW2 - 5 * MIN, fresh_at: NOW2 - 10 * MIN }); });
  const ny = run({ body: { date_from: '2026-12-31', date_to: '2027-01-02', items: [stay('2026-12-31', 2, 2000)] }, now_ms: NOW2, trips: nyTrips });
  ok(ny.errors.length === 0 && ny.calc.items[0].calc.granted === 2000, 'T9 跨年：12/31 住 2 晚（12/31、1/01）→ 可以', ny.errors);
}

// ============================================================
// 4. 同一人同一晚不可重複：同單、別張有效單（部分重疊也算）；退回與作廢不算
// ============================================================
{
  // 同單：A 12/16 住 2 晚（16、17），B 12/17 住 1 晚（17）→ B 擋、指出 2026-12-17
  const r = run({ body: { items: [stay(D(16), 2, 2000), stay(D(17), 1, 1000)] } });
  const e = r.errors.find((x) => x.code === 'stay_dup');
  ok(e && e.path === 'items.1.date' && e.msg.includes('2026-12-17') && !e.msg.includes('2026-12-16') && e.msg.includes('第 1 筆'), 'D1 同單重疊（12/17 一晚）→ 第 2 筆擋、指出日期 2026-12-17 與第 1 筆', r.errors);
  ok(r.calc.items[1].calc === null && r.calc.totals.stay === 2000, 'D1 被擋那筆不進合計');
  // 同單相鄰不算重疊：A 住 12/16 一晚、B 住 12/17 一晚
  ok(run({ body: { items: [stay(D(16), 1, 1000), stay(D(17), 1, 1000)] } }).errors.length === 0, 'D2 同單相鄰（16 一晚、17 一晚）不算重疊');
  // 同單完全相同
  ok(codes(run({ body: { items: [stay(D(16), 1, 1000), stay(D(16), 1, 1000)] } })).includes('stay_dup'), 'D3 同單同一晚報兩筆 → stay_dup');
  // 重疊兩晚時兩個日期都列
  const two = run({ body: { date_from: D(15), date_to: D(19), items: [stay(D(15), 3, 3000), stay(D(16), 3, 3000)] } });
  ok(two.errors.some((x) => x.code === 'stay_dup' && x.msg.includes('2026-12-16') && x.msg.includes('2026-12-17')), 'D4 重疊 12/16、12/17 兩晚 → 兩個日期都列出', two.errors);
  // 別張有效單：部分重疊（別張 12/15 住 2 晚＝15、16；這張 12/16 住 2 晚＝16、17）→ 擋 12/16
  const o1 = [otherForm('APV-261210-001', [stayStored(D(15), 2, 2000)])];
  const x1 = run({ body: { date_from: D(15), date_to: D(19), items: [stay(D(16), 2, 2000)] }, others: o1 });
  const xe = x1.errors.find((x) => x.code === 'stay_dup');
  ok(xe && xe.msg.includes('2026-12-16') && !xe.msg.includes('2026-12-17') && xe.msg.includes('APV-261210-001'), 'D5 跨單部分重疊 → 擋、指出 2026-12-16 與單號', x1.errors);
  // 別張不重疊（別張 15、16 兩晚；這張 17 一晚）→ 可以
  ok(run({ body: { date_from: D(15), date_to: D(19), items: [stay(D(17), 1, 1000)] }, others: o1 }).errors.length === 0, 'D6 跨單相鄰不重疊 → 可以');
  // 退回再送排除自己：form_id＝別張那張（原單）→ 不跟自己比
  ok(run({ body: { date_from: D(15), date_to: D(19), items: [stay(D(16), 2, 2000)] }, others: o1, form_id: 'APV-261210-001' }).errors.length === 0, 'D7 退回再送（form_id＝原單）排除自己 → 可以');
  // others 只含有效單（signing／handling／done／exception）由 Approvals.gs 挑；退回、作廢的不傳進來 → 不擋（Approvals.gs 接線在 mock 測試驗）
  ok(run({ body: { date_from: D(15), date_to: D(19), items: [stay(D(16), 2, 2000)] }, others: [] }).errors.length === 0, 'D8 沒有其他有效單 → 可以');
  // 別張單的住宿資料壞掉 → 不放行
  const badOther = run({ body: { date_from: D(15), date_to: D(19), items: [stay(D(16), 1, 1000)] }, others: [otherForm('APV-261210-002', [Object.assign(stay(D(15), 1, 1000), { nights: 'x', calc: {} })])] });
  ok(codes(badOther).includes('other_form_bad'), 'D9 別張單的住宿晚數讀不到 → other_form_bad（不放行）');
  // 停車、餐費不受住宿影響：別張單有停車，這張有住宿同日 → 沒事
  const op = run({ body: { items: [stay(D(16), 1, 1000)] }, others: [otherForm('APV-261210-003', [Object.assign(park(D(16), 100), { calc: { granted: 100 } })])] });
  ok(op.errors.length === 0, 'D10 別張單同一天有停車，不影響住宿');
}

// ============================================================
// 5. 開關：沒開＝拒收新送含住宿的單；沒有住宿的單不受影響
// ============================================================
{
  [undefined, false, 'true', 1, '1'].forEach((v) => {
    const r = run({ body: { items: [stay(D(16), 1, 1000)] }, stay_on: v });
    ok(codes(r).includes('stay_off') && r.errors.find((e) => e.code === 'stay_off').path === 'items.0.k', `W1 stay_on＝${J(v)}（不是 boolean true）→ 拒收（stay_off）`, r.errors);
  });
  ok(run({ body: { items: [stay(D(16), 1, 1000)] }, stay_on: true }).errors.length === 0, 'W2 stay_on＝true → 可以');
  // 沒有住宿的單：開不開都一樣
  const items = [park(D(16), 300), metro(D(17), 45)];
  const a = run({ body: { items }, stay_on: false }), b = run({ body: { items }, stay_on: true }), c = run({ body: { items }, stay_on: undefined });
  ok(J(a) === J(b) && J(b) === J(c), 'W3 不含住宿的單：開關開、關、沒給，輸出逐字相同');
}

// ============================================================
// 6. 舊設定快照（沒有 stay_cap）：既有單不壞、金額與算式逐字不變；新設定缺欄位當 1,200
// ============================================================
{
  // 不含住宿：設定沒有 stay_cap → 輸出的 cfg 沒有 stay_cap 這個鍵（逐字不變）
  const r = run({ body: { items: [park(D(16), 300)] }, cfg: CFG });
  ok(r.errors.length === 0 && !('stay_cap' in r.calc.cfg) && !('stay' in r.calc.totals) && J(r.calc.cfg) === J(CFG), 'O1 舊快照、不含住宿：cfg 沒有 stay_cap、totals 沒有 stay', r.calc.cfg);
  // 含住宿但快照沒有 stay_cap（例如舊設定版本）：讀成 1,200，快照補上 stay_cap 1200
  const s = run({ body: { items: [stay(D(16), 2, 3000)] }, cfg: CFG });
  ok(s.errors.length === 0 && s.calc.items[0].calc.granted === 2400 && s.calc.cfg.stay_cap === 1200, 'O2 舊快照＋含住宿：stay_cap 當 1,200（2 晚 × 1,200＝2,400），快照補 stay_cap 1200', s.calc && s.calc.cfg);
  // 設定表：舊版本沒有 stay_cap → 讀成 1,200（快照不帶鍵；顯示與計算都用 1,200）
  const snap = sb.apvTravelCfgSnap_({ ver: 3, cfg: { rate_c: 450, park_cap: 240, meal_amt: 100, meal_min_h: 6, deadline_days: 30, nomeal_keys: ['總部'] } });
  ok(snap.ok && !('stay_cap' in snap.cfg) && sb.apvTravelStayCapOf_(snap.cfg) === 1200, 'O3 設定表舊版本（沒有 stay_cap）→ 快照可用、每晚上限讀成 1,200', snap);
  const snap2 = sb.apvTravelCfgSnap_({ ver: 4, cfg: { rate_c: 450, park_cap: 240, meal_amt: 100, meal_min_h: 6, deadline_days: 30, nomeal_keys: ['總部'], stay_cap: 1500 } });
  ok(snap2.ok && snap2.cfg.stay_cap === 1500 && sb.apvTravelStayCapOf_(snap2.cfg) === 1500, 'O3b 設定表新版本 stay_cap 1,500 → 快照帶 stay_cap 1500');
  ok(!sb.apvTravelCfgSnap_({ ver: 4, cfg: { rate_c: 450, park_cap: 240, meal_amt: 100, meal_min_h: 6, deadline_days: 30, nomeal_keys: [], stay_cap: -1 } }).ok
    && !sb.apvTravelCfgSnap_({ ver: 4, cfg: { rate_c: 450, park_cap: 240, meal_amt: 100, meal_min_h: 6, deadline_days: 30, nomeal_keys: [], stay_cap: 100001 } }).ok
    && !sb.apvTravelCfgSnap_({ ver: 4, cfg: { rate_c: 450, park_cap: 240, meal_amt: 100, meal_min_h: 6, deadline_days: 30, nomeal_keys: [], stay_cap: 12.5 } }).ok
    && !sb.apvTravelCfgSnap_({ ver: 4, cfg: { rate_c: 450, park_cap: 240, meal_amt: 100, meal_min_h: 6, deadline_days: 30, nomeal_keys: [], stay_cap: '1200' } }).ok, 'O4 stay_cap 有填但不是 0–100000 整數 → 設定壞（不補預設）');
  // 存設定
  const n = sb.apvTravelCfgNorm_({ rate: 4.5, park_cap: 240, meal_amt: 100, meal_min_h: 6, deadline_days: 30, nomeal_keys: [], stay_cap: 1500 });
  ok(n.ok && n.cfg.stay_cap === 1500, 'O5 存設定：stay_cap 1,500 → 存進 cfg', n);
  const n0 = sb.apvTravelCfgNorm_({ rate: 4.5, park_cap: 240, meal_amt: 100, meal_min_h: 6, deadline_days: 30, nomeal_keys: [], stay_cap: 0 });
  ok(n0.ok && n0.cfg.stay_cap === 0, 'O5 stay_cap 0 可以（0–100000）');
  ok(sb.apvTravelCfgNorm_({ rate: 4.5, park_cap: 240, meal_amt: 100, meal_min_h: 6, deadline_days: 30, nomeal_keys: [], stay_cap: 100000 }).ok, 'O5 stay_cap 100,000 可以');
  [-1, 100001, 12.5, 'abc', '', '99999999999999999999', null].forEach((v) => {
    const bad = sb.apvTravelCfgNorm_({ rate: 4.5, park_cap: 240, meal_amt: 100, meal_min_h: 6, deadline_days: 30, nomeal_keys: [], stay_cap: v });
    ok(!bad.ok && bad.errors.some((e) => e.path === 'stay_cap'), `O6 存設定 stay_cap＝${J(v)} → 拒絕`, bad);
  });
  const none = sb.apvTravelCfgNorm_({ rate: 4.5, park_cap: 240, meal_amt: 100, meal_min_h: 6, deadline_days: 30, nomeal_keys: [] });
  ok(none.ok && !('stay_cap' in none.cfg), 'O7 存設定沒帶 stay_cap（舊前端）→ 純函式不補值（由 apvTravelCfgSave 沿用目前版本）');
}

// ============================================================
// 7. 與停車、餐費併算、層級門檻
// ============================================================
{
  // 停車 300 → 240、捷運 45、餐費 100（出差單：非直營 8 小時）、住宿 2 晚發票 3,000 → 2,400
  const trips = daysOf(D(16), D(18));
  trips[D(16)] = tripDay([{ place: '頭份尚順店', why: '測試', hours: 8, start: '', end: '', status: 'approved', store: 'mztjs' }]);
  const r = run({ body: { items: [park(D(16), 300), metro(D(16), 45), stay(D(16), 2, 3000)] }, trips });
  const t = r.calc.totals;
  ok(r.errors.length === 0 && J(t) === J({ drive: 0, transit: 45, park: 240, meal: 100, stay: 2400, total: 2785 }), 'M1 停車 240＋捷運 45＋餐費 100＋住宿 2,400＝2,785（totals 鍵序：…meal, stay, total）', t);
  ok(r.amount === 2785, 'M1 amount＝合計 2,785');
  // 層級門檻：核決第 1 級 ≤5,000。停車（捷運）4,900 ＋ 住宿 1,200 ＝ 6,100 → 要升級（金額 > 5,000）
  const big = run({ body: { date_from: D(16), date_to: D(17), items: [metro(D(16), 4900), stay(D(16), 1, 1200)] } });
  ok(big.errors.length === 0 && big.amount === 6100 && big.calc.totals.transit === 4900 && big.calc.totals.stay === 1200, 'M2 捷運 4,900＋住宿 1,200＝6,100（超過第 1 級 5,000，走整張合計）', big.calc && big.calc.totals);
  // 住宿單獨一筆也可以成單（沒有交通停車、沒有餐費）
  ok(run({ body: { date_from: D(16), date_to: D(17), items: [stay(D(16), 1, 1200)] } }).amount === 1200, 'M3 只有住宿一筆（無餐費）合計 1,200，可以送');
  // 30 筆上限含住宿
  ok(codes(run({ body: { date_from: D(1), date_to: D(19), items: Array.from({ length: 31 }, (_, i) => stay(D(1 + (i % 18)), 1, 100)) } })).includes('bad_items'), 'M4 明細（含住宿）超過 30 筆 → bad_items');
  // 前端塞的核給金額、上限一律不看
  const dirty = run({ body: { items: [Object.assign(stay(D(16), 1, 1500), { granted: 99999, cap_night: 99999, cap_total: 99999, calc: { granted: 99999 }, amount: 99999 })] } });
  ok(dirty.calc.items[0].calc.granted === 1200 && dirty.calc.items[0].granted === undefined && dirty.calc.items[0].amount === undefined && dirty.amount === 1200, 'M5 前端塞的 granted／cap／calc／amount 全忽略，核給 1,200、不存進正規化結果');
}

// ============================================================
// 8. 再送變更提示：住宿的晚數、日期、發票金額有變要報
// ============================================================
{
  const prev = run({ body: { items: [stay(D(16), 2, 2400, { file: 'FA1' })] } }).calc;
  const mk = (o) => run({ body: { items: [stay(D(o.d || 16), o.n || 2, o.p || 2400, { file: 'FA2' })] } }).calc;
  ok(J(sb.apvTravelResubmitChanges_(prev, mk({}))) === J([]), 'C1 住宿沒變（收據檔號不比）→ 無提示');
  ok(J(sb.apvTravelResubmitChanges_(prev, mk({ n: 1 }))) === J(['route']), 'C2 晚數 2→1 → route（起訖那一類）');
  ok(J(sb.apvTravelResubmitChanges_(prev, mk({ p: 2000 }))) === J(['paid']), 'C3 發票金額變 → paid');
  ok(J(sb.apvTravelResubmitChanges_(prev, mk({ d: 17, n: 1 }))).includes('date'), 'C4 入住日變 → 含 date');
  const prevNo = run({ body: { items: [park(D(16), 100), park(D(17), 100)] } }).calc;
  ok(sb.apvTravelResubmitChanges_(prevNo, mk({})).indexOf('count') >= 0, 'C5 退回後多加一筆住宿 → count');
}

// ============================================================
// 9. 對照：不含住宿的單，新舊 .gs 同輸入輸出逐字相同（舊＝加住宿之前的 2ed06f1）
// ============================================================
{
  const BASE_SHA = '2ed06f1';
  let oldSrc = null;
  try { oldSrc = execFileSync('git', ['-C', ROOT, 'show', BASE_SHA + ':apps-script/platform/ApprovalTravel.gs'], { encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'ignore'] }); } catch (_) { oldSrc = null; }
  if (!oldSrc) {
    console.log('SKIP: 找不到 ' + BASE_SHA + '（淺層複製？）→ 新舊對照略過');
  } else {
    const old = loadSb(FARE_SRC, oldSrc);
    let seed = 20261214;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    const pick = (a) => a[Math.floor(rnd() * a.length)];
    const GEOS = {
      G1: { id: 'G1', owner: EMP, from_key: sb.apvTravelPlaceKey_({ text: 'A地' }), to_key: sb.apvTravelPlaceKey_({ text: 'B地' }), from_text: 'A地', to_text: 'B地', from_label: 'A', to_label: 'B', meters: 23500, status: 'ok' },
      GF: { id: 'GF', owner: EMP, from_key: sb.apvTravelPlaceKey_({ text: 'C地' }), to_key: sb.apvTravelPlaceKey_({ text: 'D地' }), from_text: 'C地', to_text: 'D地', from_label: '', to_label: '', meters: null, status: 'not_found' }
    };
    const dates = [D(15), D(16), D(17), D(18), '2026-12-25', 'x', ''];
    let same = 0, diff = null, withErr = 0, withOk = 0;
    for (let i = 0; i < 3000; i++) {
      const n = Math.floor(rnd() * 5);
      const items = [];
      for (let j = 0; j < n; j++) {
        const t = pick(['drive', 'transit', 'park', 'bogus']);   // 2026-12-16 起 meal_claim 不再與 2ed06f1 同輸出（查無出差單不能申請餐費），另在 X3 驗
        const date = pick(dates);
        if (t === 'drive') items.push(rnd() < 0.5 ? { k: 'drive', date, from: { text: 'A地' }, to: { text: 'B地' }, round: rnd() < 0.5, geo_id: 'G1', note: rnd() < 0.5 ? '再跑一趟' : '' } : { k: 'drive', date, from: { text: 'C地' }, to: { text: 'D地' }, round: true, manual_km: pick([12.3, 0, 600, '7']), geo_fail_id: 'GF' });
        else if (t === 'transit') items.push({ k: 'transit', date, mode: pick(['hsr', 'tra', 'metro', 'taxi', 'zzz']), st_from: pick(['1210', '3300', '1000', '9999']), st_to: pick(['1210', '3300', '1000']), paid: pick([45, 300, 0, -1, 1.5, '88', 'x']), file: rnd() < 0.8 ? 'FT' + i + '_' + j : '', note: rnd() < 0.5 ? '備註' : '' });
        else if (t === 'park') items.push({ k: 'park', date, paid: pick([100, 300, 0, '50']), file: rnd() < 0.8 ? 'FP' + i + '_' + j : '' });
        else items.push(pick([null, 7, { k: 'stayx' }, { k: 'lodging', date }]));
      }
      const body = { v: 1, date_from: pick([D(15), D(16)]), date_to: pick([D(17), D(18), D(16)]), desc: pick(['出差', '', '測試出差事由']), items };
      const trips = daysOf(D(14), D(19));
      trips[D(16)] = tripDay([{ place: pick(['頭份', '總部']), why: 'x', hours: pick([8, 5, '']), start: '', end: '', status: 'approved', store: 'hq' }]);
      const others = rnd() < 0.3 ? [otherForm('APV-O1', [Object.assign(park(D(16), 100), { calc: { granted: pick([100, 240]) } })])] : [];
      const input = { body, cfg: CFG, emp: EMP, now_ms: NOW, trips, geos: GEOS, others, file_sha: autoSha(body, others) };
      const a = J(old.apvTravelCalc_(JSON.parse(J(input)))), b = J(sb.apvTravelCalc_(JSON.parse(J(input))));
      if (a === b) same++; else if (!diff) diff = { input, a: a.slice(0, 400), b: b.slice(0, 400) };
      if (JSON.parse(a).errors.length) withErr++; else withOk++;
    }
    ok(same === 3000 && !diff, 'X1 不含住宿的單（3000 組亂數輸入；含各種錯誤）：新舊 apvTravelCalc_ 輸出逐字相同（舊＝' + BASE_SHA + '）', diff);
    ok(withErr > 300 && withOk > 100, 'X1 亂數輸入兩種結果都夠多（有錯 ' + withErr + '、成功 ' + withOk + '）', { withErr, withOk });
    // X3（2026-12-16）：帶 meal_claim 的輸入（含舊前端快取、手改請求）新版一律不放行、也不給餐費：
    //   範圍內的日期 → 一定有 claim_no_trip 或 claim_has_trip（同一天有已核准出差單）；而且絕不會有「成功且 basis=claim／帶 no_trip_claim」的結果
    let x3 = 0, x3bad = null;
    for (let i = 0; i < 600; i++) {
      const date = pick([D(16), D(17)]);
      const items = [{ k: 'meal_claim', date }];
      if (rnd() < 0.5) items.push({ k: 'park', date: pick([D(16), D(17)]), paid: 100, file: 'FQ' + i });
      const body = { v: 1, date_from: D(16), date_to: D(17), desc: '出差', items };
      const trips = daysOf(D(14), D(19));
      const st = pick(['none', 'pending', 'unavailable', 'ok']);
      if (st === 'pending') trips[date] = tripDay([{ place: '頭份', why: 'x', hours: 8, start: '', end: '', status: 'pending', store: 'hq' }]);
      else if (st === 'unavailable') trips[date] = { state: 'unavailable', fetched_at: NOW - 60000, fresh_at: null, rows: [] };
      else if (st === 'ok') trips[date] = tripDay([{ place: '頭份', why: 'x', hours: 8, start: '', end: '', status: 'approved', store: 'hq' }]);
      const input = { body, cfg: CFG, emp: EMP, now_ms: NOW, trips, geos: {}, others: [], file_sha: autoSha(body, []) };
      const r = sb.apvTravelCalc_(JSON.parse(J(input)));
      const cs = r.errors.map((e) => e.code);
      const good = (cs.includes('claim_no_trip') || cs.includes('claim_has_trip') || (st === 'unavailable' && cs.includes('trip_unavailable'))) && !J(r.calc || {}).includes('no_trip_claim') && !J(r.calc || {}).includes('"basis":"claim"');
      if (good) x3++; else if (!x3bad) x3bad = { st, cs, items };
    }
    ok(x3 === 600 && !x3bad, 'X3 帶 meal_claim（查無／審核中／讀不到／有出差單）600 組：一律被擋（claim_no_trip／claim_has_trip；讀不到＝整張擋 trip_unavailable），沒有任何 claim 餐費', x3bad);
    // X4（2026-12-16 讀不到出差單整張擋）：對照改動前的 86b8085。
    //   ① 沒有任何一天「讀不到」（查無／審核中／有已核准）→ 輸出逐字相同（含餐費申請被擋等既有錯誤）；
    //   ② 有「讀不到」的日子 → calc 逐字相同，只多一筆 trip_unavailable（且原本的 claim_no_trip 被它取代，不重複顯示），其他錯誤不變
    let prev = null;
    try { prev = execFileSync('git', ['-C', ROOT, 'show', '86b8085:apps-script/platform/ApprovalTravel.gs'], { encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'ignore'] }); } catch (_) { prev = null; }
    if (!prev) console.log('SKIP: 找不到 86b8085（淺層複製？）→ X4 新舊對照略過');
    else {
      const prevSb = loadSb(FARE_SRC, prev);
      let s4 = 0, bad4 = null, nUn = 0, nOther = 0, nMap = 0;
      for (let i = 0; i < 3000; i++) {
        const items = [];
        const n = Math.floor(rnd() * 4);
        for (let j = 0; j < n; j++) {
          const t = pick(['park', 'transit', 'claim', 'drive']);
          const date = pick([D(16), D(17)]);
          if (t === 'park') items.push({ k: 'park', date, paid: pick([100, 300]), file: 'FP' + i + '_' + j });
          else if (t === 'transit') items.push({ k: 'transit', date, mode: 'hsr', st_from: '1000', st_to: '1210', paid: pick([45, 300]), file: 'FT' + i + '_' + j });
          else if (t === 'claim') items.push({ k: 'meal_claim', date });
          else items.push({ k: 'drive', date, from: { text: 'A地' }, to: { text: 'B地' }, round: true, geo_id: 'G1' });
        }
        const body = { v: 1, date_from: D(16), date_to: pick([D(16), D(17)]), desc: '出差', items };
        const trips = daysOf(D(14), D(19));
        let hasUn = false;
        [D(16), D(17)].forEach((d) => {
          const st = pick(['none', 'pending', 'ok', 'unavailable']);
          if (st === 'pending') trips[d] = tripDay([{ place: '頭份', why: 'x', hours: 8, start: '', end: '', status: 'pending', store: 'hq' }]);
          else if (st === 'ok') trips[d] = tripDay([{ place: pick(['頭份', '總部']), why: 'x', hours: pick([8, 5]), start: '', end: '', status: 'approved', store: 'hq' }]);
          else if (st === 'unavailable') { trips[d] = { state: 'unavailable', fetched_at: NOW - 60000, fresh_at: null, rows: [] }; if (d <= body.date_to) hasUn = true; }
        });
        const input = { body, cfg: CFG, emp: EMP, now_ms: NOW, trips, geos: GEOS, others: [], file_sha: autoSha(body, []) };
        const a = prevSb.apvTravelCalc_(JSON.parse(J(input))), b = sb.apvTravelCalc_(JSON.parse(J(input)));
        let good;
        if (!hasUn) { nOther++; good = J(a) === J(b); }
        else {
          nUn++;
          const bu = b.errors.filter((e) => e.code === 'trip_unavailable');
          const rest = b.errors.filter((e) => e.code !== 'trip_unavailable');
          // 合計類錯誤（沒有可核給金額等）只在「沒有其他錯誤」時才產生，新版多了 trip_unavailable 所以這幾個不會再出現；其他錯誤逐筆不變
          const aRest = a.errors.filter((e) => !(e.code === 'claim_no_trip' && /暫時讀不到/.test(e.msg)) && ['no_items_no_meal', 'zero_total', 'too_much'].indexOf(e.code) < 0);
          good = bu.length === 1 && bu[0].msg === '系統暫時讀不到出差單，請稍後再試；一直不行請找資訊部' && J(a.calc) === J(b.calc) && J(aRest) === J(rest) && J(a.amount) === J(b.amount);
        }
        // 沒有打卡帳號對照（no_mapping:true，Approvals.gs 重查後才傳）：不論有沒有讀不到的日子，輸出都與改動前逐字相同
        if (good && hasUn) { const b2 = sb.apvTravelCalc_(JSON.parse(J(Object.assign({}, input, { no_mapping: true })))); if (J(a) !== J(b2)) good = false; else nMap++; }
        // no_mapping 不是 true（false／字串／數字）都不放寬
        if (good && hasUn) { const b3 = sb.apvTravelCalc_(JSON.parse(J(Object.assign({}, input, { no_mapping: pick([false, 'true', 1, null]) })))); if (J(b3) !== J(b)) good = false; }
        if (good) s4++; else if (!bad4) bad4 = { hasUn, a: J(a).slice(0, 500), b: J(b).slice(0, 500) };
      }
      ok(s4 === 3000 && !bad4 && nUn > 500 && nOther > 500 && nMap === nUn, 'X4 對照 86b8085（3000 組）：沒有讀不到的日子 → 輸出逐字相同（' + nOther + ' 組）；有讀不到 → 只多一筆 trip_unavailable、其餘不變（' + nUn + ' 組）；沒有打卡帳號對照（no_mapping）→ 與改動前逐字相同（' + nMap + ' 組）', bad4);
    }
    // 設定檢查與快照：舊設定輸入逐字相同
    const sA = J(old.apvTravelCfgSnap_(null)), sB = J(sb.apvTravelCfgSnap_(null));
    ok(sA === sB, 'X2 預設設定快照逐字相同');
    const stored = { ver: 2, cfg: { rate_c: 500, park_cap: 200, meal_amt: 90, meal_min_h: 5, deadline_days: 20, nomeal_keys: ['總部'] } };
    ok(J(old.apvTravelCfgSnap_(stored)) === J(sb.apvTravelCfgSnap_(stored)), 'X2 舊設定表一列（沒有 stay_cap）快照逐字相同');
    const raw = { rate: 4.5, park_cap: 240, meal_amt: 100, meal_min_h: 6, deadline_days: 30, nomeal_keys: ['總部'], landmarks: [] };
    ok(J(old.apvTravelCfgNorm_(raw)) === J(sb.apvTravelCfgNorm_(raw)), 'X2 存設定（沒帶 stay_cap）輸出逐字相同');
  }
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
