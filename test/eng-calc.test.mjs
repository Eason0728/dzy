// node test/eng-calc.test.mjs —— 工程部門：EngCalc.gs 純函式（docs/eng/spec.md C、D、E、F、G 節＋修正單 1）
// D1–D10、F1–F7 照規格算例逐條；E 每個擋點正反各一；C 三身分裁切掃整包 JSON；自由文字防漏正反各一組。
// ⚠ 全部假資料（dzy 是 public repo）：示範竹北店、示範工程師甲、示範加盟主甲、0900-000-001、示範水電行。

'use strict';

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'platform', 'EngCalc.gs'), 'utf8');

let passed = 0;
let failed = 0;
const J = (x) => JSON.stringify(x);
function ok(cond, label, extra) {
  if (cond) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + J(extra) : '')); }
}
const eq = (a, b, label) => ok(J(a) === J(b), label, { got: a, want: b });
const isErr = (r, code, label) => ok(r && r.ok === false && r.error === code, label + ' → ' + code, r);
const isOk = (r, label) => ok(r && r.ok === true, label + ' → ok', r);
const clone = (x) => JSON.parse(JSON.stringify(x));

const sb = { console };
vm.createContext(sb);
vm.runInContext(SRC, sb, { filename: 'EngCalc.gs' });
// vm 內建立的物件原型不同，比對前一律轉 JSON
const C = new Proxy(sb, { get: (t, k) => (typeof t[k] === 'function' ? (...a) => { const r = t[k](...a.map((x) => (x === undefined ? x : x))); return r === undefined || r === null ? r : clone(r); } : t[k]) });

// ── 0. 檔頭介面與實作一致 ──
{
  const head = SRC.slice(0, SRC.indexOf('════════════════════════════════════════════════════════════════════════════════════════════════════════════════'));
  const names = Array.from(new Set((head.match(/\beng[A-Za-z]+_(?=\()/g) || [])));
  const missing = names.filter((n) => n !== 'engRoles_' && typeof sb[n] !== 'function'); // engRoles_ 是 Eng.gs 的（檔頭只提到不撞名）
  ok(names.length >= 30 && missing.length === 0, `檔頭介面列的 ${names.length} 個函式都有實作`, missing);
  const stubs = SRC.split('\n').filter((l) => /throw new Error\('TODO'\)/.test(l));
  ok(stubs.length === 0, '沒有殘留 TODO 函式', stubs);
}

// ── 假資料工具 ──
const R = { edit: { edit: true }, ops: { ops: true }, fin: { fin: true }, opsfin: { ops: true, fin: true }, admin: ['*'], admin2: { admin: true } };
const NONE = [{}, [], ['platform.mktplan'], null, { edit: 'true' }];
function stations(origs, plans, dones, lates, whys) {
  return origs.map((o, i) => ({ idx: i + 1, orig: o, plan: (plans && plans[i]) || o, done: (dones && dones[i]) || '', late: (lates && lates[i]) || 0, why: (whys && whys[i]) || '' }));
}
/** 把 engShift_ 的結果套回 stations／todos（模擬 Eng.gs 寫表） */
function apply(st, todos, res) {
  const s2 = clone(st), t2 = clone(todos);
  res.stations.forEach((x) => Object.assign(s2.find((s) => s.idx === x.idx), x.set));
  res.todos.forEach((x) => Object.assign(t2.find((t) => t.id === x.id), x.set));
  return { st: s2, todos: t2 };
}
const planOf = (st, i) => st.find((s) => s.idx === i).plan;
const td = (id, dept, text, anchor, offset, st, extra) => {
  const a = st.find((s) => s.idx === anchor);
  return Object.assign({ id, seq: Number(id.split('-').pop()), dept, text, due: sb.engAddDays_(a.plan, offset), anchor_idx: anchor, offset_days: offset, done_at: '', done_by: '', checker: 'eng', state: '', ver: 1 }, extra || {});
};
const LEAK_CB = { owners: ['示範加盟主甲'], vendors: ['示範水電行', '示範空調工程', '示範木作行'] };

// ════════════ F 延後連動（竹北：建立 → F1 → F2 → F3） ════════════
const CB_ORIG = ['2026-11-03', '2026-11-17', '2026-11-24', '2026-12-21', '2027-01-09', '2027-01-16', '2027-01-27', '2027-01-29'];
let cbSt = stations(CB_ORIG);
let cbTodos = [
  td('ET-CB-1', 'eng', '水電圖送審', 3, -7, cbSt),
  td('ET-CB-2', 'eng', '消防安檢申請', 5, -20, cbSt),
  td('ET-CB-3', 'eng', '瓦斯管線檢查', 5, -12, cbSt),
  td('ET-CB-4', 'eng', '招牌安裝', 5, -7, cbSt),
  td('ET-CB-5', 'ops', '店長人選確認', 4, -14, cbSt),
  td('ET-CB-6', 'ops', '人員招募', 6, -24, cbSt),
  td('ET-CB-7', 'ops', 'POS 與外送平台開通', 6, -16, cbSt),
  td('ET-CB-8', 'ops', '教育訓練排程', 6, -12, cbSt),
  td('ET-CB-9', 'purchase', '開店物料下單', 4, -9, cbSt),
  td('ET-CB-10', 'purchase', '餐具與包材到貨確認', 6, -9, cbSt),
  td('ET-CB-11', 'fin', '加盟金入帳確認', 1, 2, cbSt),
  td('ET-CB-12', 'fin', '發票機申請', 7, -30, cbSt),
  td('ET-CB-13', 'marketing', '開幕活動規劃', 8, -22, cbSt),
  td('ET-CB-14', 'eng', '進場前現場清潔', 3, -1, cbSt),
  Object.assign(td('ET-CB-15', 'eng', '舊資料沒有錨站', 8, 0, cbSt), { anchor_idx: '', offset_days: '', due: '2027-01-20' }),
  Object.assign(td('ET-CB-16', 'ops', '作廢的待辦', 6, -3, cbSt), { state: 'void' })
];
{
  // 簽約當天完成（準時，不推）
  let r = C.engShift_(cbSt, cbTodos, { kind: 'done', idx: 1, value: '2026-11-03' }, '2026-11-03');
  ok(r.ok && r.delay === null && r.todos.length === 0 && r.stations.length === 1, '簽約準時完成：只改一站、不寫延後', r);
  ({ st: cbSt, todos: cbTodos } = apply(cbSt, cbTodos, r));
  const set = (id, k, v) => { cbTodos.find((t) => t.id === id)[k] = v; };
  set('ET-CB-11', 'done_at', '2026-11-04');
  set('ET-CB-1', 'done_at', '2026-11-14');
}
const preF1 = { st: clone(cbSt), todos: clone(cbTodos) };
{
  // F1（修正單 16：只有改預計日會連動）：圖面定稿 11/17 → 11/20，原因「加盟主要求改吧台位置（變更單 01）」，再於 11/20 標完成
  const r = C.engShift_(cbSt, cbTodos, { kind: 'plan', idx: 2, value: '2026-11-20', reason: '加盟主要求改吧台位置（變更單 01）', leak: LEAK_CB }, '2026-11-20');
  ok(r.ok && r.delta === 3, 'F1 delta +3', r);
  ({ st: cbSt, todos: cbTodos } = apply(cbSt, cbTodos, r));
  eq(cbSt.find((s) => s.idx === 2).late, 3, 'F1 圖面定稿 late 3');
  eq(cbSt.map((s) => s.plan), ['2026-11-03', '2026-11-20', '2026-11-27', '2026-12-24', '2027-01-12', '2027-01-19', '2027-01-30', '2027-02-01'], 'F1 進場施工 11/24→11/27、設備進場 12/21→12/24 … 開幕 1/29→2/1');
  eq(cbSt.map((s) => s.orig), CB_ORIG, 'F1 orig 全不動');
  ok(r.delay && r.delay.kind === 'plan' && r.delay.days === 3 && r.delay.moved.stations.length === 7, 'F1 延後紀錄：該站＋後面 6 站的前後值', r.delay);
  ok(!r.todos.some((t) => ['ET-CB-1', 'ET-CB-11', 'ET-CB-15', 'ET-CB-16'].includes(t.id)), 'F1 已完成、錨站 1、沒錨站、作廢的待辦不動', r.todos);
  ok(r.todos.some((t) => t.id === 'ET-CB-14'), 'F1 錨在第 3 站的未完成待辦 +3（錨站 ≥ 2）');
  const d = C.engShift_(cbSt, cbTodos, { kind: 'done', idx: 2, value: '2026-11-20' }, '2026-11-20');
  ok(d.ok && d.delay === null && d.todos.length === 0 && d.stations.length === 1, 'F1 接著準時標完成：不推、不要原因', d);
  ({ st: cbSt, todos: cbTodos } = apply(cbSt, cbTodos, d));
}
{
  // 修正單 16：晚完成但沒改預計日 → 要原因、只記該站 late，不推任何站與待辦
  const a = C.engShift_(preF1.st, preF1.todos, { kind: 'done', idx: 2, value: '2026-11-20', reason: '' }, '2026-11-20');
  isErr(a, 'reason_required', 'F1b 晚 3 天標完成沒寫原因');
  const b = C.engShift_(preF1.st, preF1.todos, { kind: 'done', idx: 2, value: '2026-11-20', reason: '加盟主要求改吧台位置（變更單 01）' }, '2026-11-20');
  ok(b.ok && b.todos.length === 0 && b.stations.length === 1 && b.stations[0].set.late === 3 && b.delay.days === 3 && b.delay.moved.stations.length === 0,
    'F1b 晚完成：該站 late 3、後面各站與待辦都不推', b);
}
{
  // 第 3 站 11/27 準時完成；店長人選 12/12 完成；14 號 11/26 先不勾（F2 要看它不動）
  const r = C.engShift_(cbSt, cbTodos, { kind: 'done', idx: 3, value: '2026-11-27' }, '2026-11-27');
  ({ st: cbSt, todos: cbTodos } = apply(cbSt, cbTodos, r));
  cbTodos.find((t) => t.id === 'ET-CB-5').done_at = '2026-12-12';
}
{
  // F2：設備進場 12/24 → 12/29，原因「排煙風管改道（變更單 03）」
  const before = clone(cbTodos);
  const r = C.engShift_(cbSt, cbTodos, { kind: 'plan', idx: 4, value: '2026-12-29', reason: '排煙風管改道（變更單 03），等材料到', leak: LEAK_CB }, '2026-12-22');
  ok(r.ok && r.delta === 5, 'F2 delta +5', r);
  ({ st: cbSt, todos: cbTodos } = apply(cbSt, cbTodos, r));
  eq(cbSt.find((s) => s.idx === 4).late, 5, 'F2 設備進場 late 5');
  eq([5, 6, 7, 8].map((i) => planOf(cbSt, i)), ['2027-01-17', '2027-01-24', '2027-02-04', '2027-02-06'], 'F2 點交 1/17、教育訓練 1/24、試營運 2/4、開幕 2/6');
  eq(C.engProjectDates_(cbSt).late, 8, 'F2 專案 late 8（＝原型數字）');
  eq(C.engProjectDates_(cbSt).lateLine, { text: '比原訂晚 8 天', kind: 'bad' }, 'F2 lateLine');
  const due = (id) => cbTodos.find((t) => t.id === id).due;
  eq(['ET-CB-2', 'ET-CB-3', 'ET-CB-4', 'ET-CB-6', 'ET-CB-7', 'ET-CB-8', 'ET-CB-9', 'ET-CB-10', 'ET-CB-12', 'ET-CB-13'].map(due),
    ['2026-12-28', '2027-01-05', '2027-01-10', '2026-12-31', '2027-01-08', '2027-01-12', '2026-12-20', '2027-01-15', '2027-01-05', '2027-01-15'],
    'F2 錨在第 4～8 站的未完成待辦 +5，期限＝原型的數字');
  eq(due('ET-CB-5'), before.find((t) => t.id === 'ET-CB-5').due, 'F2 已完成的「店長人選確認」不動');
  eq(due('ET-CB-14'), before.find((t) => t.id === 'ET-CB-14').due, 'F2 錨在第 3 站的待辦不動');
  eq(due('ET-CB-15'), '2027-01-20', 'F2 沒有錨站的舊待辦不動');
  eq(due('ET-CB-16'), before.find((t) => t.id === 'ET-CB-16').due, 'F2 作廢的待辦不動');
  eq(r.delay.moved.todos.length, 10, 'F2 延後紀錄記了 10 筆待辦的前後值');
}
{
  // F3：改點交 plan 但 reason 空白 → reason_required，什麼都不變
  const snap = J([cbSt, cbTodos]);
  const r = C.engShift_(cbSt, cbTodos, { kind: 'plan', idx: 5, value: '2027-01-20', reason: '   ' }, '2026-12-24');
  isErr(r, 'reason_required', 'F3 原因空白');
  ok(!('stations' in r) && !('todos' in r), 'F3 錯誤時不回任何要寫的格子', r);
  eq(J([cbSt, cbTodos]), snap, 'F3 輸入資料完全不變（ver 由 Eng.gs 只在 ok 時 +1）');
  isErr(C.engShift_(cbSt, cbTodos, { kind: 'plan', idx: 5, value: '2027-01-20', reason: 'x'.repeat(201) }, '2026-12-24'), 'reason_required', 'F3 原因超過 200 字');
  isErr(C.engShift_(cbSt, cbTodos, { kind: 'plan', idx: 5, value: '2027-01-20', reason: '等示範水電行', leak: LEAK_CB }, '2026-12-24'), 'ops_text_leak', 'F3 原因寫了廠商名');
  isErr(C.engShift_(cbSt, cbTodos, { kind: 'plan', idx: 5, value: '2027-01-20', reason: '多花 38,000' }, '2026-12-24'), 'ops_text_leak', 'F3 原因寫了金額（沒給 ctx 也擋樣式）');
}
// 竹北最後一筆：14 號 11/26 已做完（給後面 C、G 用）
cbTodos.find((t) => t.id === 'ET-CB-14').done_at = '2026-11-26';

// F4、F5：南屯
const NT_ORIG = ['2026-12-08', '2026-12-30', '2027-01-11', '2027-02-15', '2027-03-01', '2027-03-08', '2027-03-17', '2027-03-20'];
let ntSt = stations(NT_ORIG, null, ['2026-12-08']);
let ntTodos = [
  td('ET-NT-1', 'eng', '平面圖給加盟主確認', 2, -3, ntSt),
  td('ET-NT-2', 'eng', '水電圖送審', 3, -7, ntSt),
  td('ET-NT-3', 'fin', '加盟金入帳確認', 1, 2, ntSt, { done_at: '2026-12-09' }),
  td('ET-NT-4', 'ops', '店長人選確認', 4, -14, ntSt)
];
{
  const r = C.engShift_(ntSt, ntTodos, { kind: 'plan', idx: 2, value: '2026-12-27', reason: '加盟主提早確認', leak: { owners: ['示範加盟主丙'], vendors: [] } }, '2026-12-24');
  ok(r.ok && r.delta === -3, 'F4 delta −3', r);
  const a = apply(ntSt, ntTodos, r);
  eq(a.st.map((s) => s.plan), ['2026-12-08', '2026-12-27', '2027-01-08', '2027-02-12', '2027-02-26', '2027-03-05', '2027-03-14', '2027-03-17'], 'F4 後面各站都 −3、簽約（已完成）不動');
  eq(a.todos.map((t) => t.due), ['2026-12-24', '2027-01-01', '2026-12-10', '2027-01-29'], 'F4 錨站 ≥2 的未完成待辦 −3、已完成的加盟金不動');
  eq(a.st[1].late, -3, 'F4 圖面定稿 late −3（提前也照 late += delta）');
  eq(C.engProjectDates_(a.st).lateLine, { text: '比原訂早 3 天', kind: 'ok' }, 'F4 修正單 16：late<0「比原訂早 3 天」kind ok');
  isErr(C.engShift_(ntSt, ntTodos, { kind: 'plan', idx: 2, value: '2026-12-07', reason: '測試' }, '2026-12-24'), 'station_order', 'F5 圖面定稿 12/07 早於簽約完成日 12/08');
  const back = C.engShift_(ntSt, ntTodos, { kind: 'plan', idx: 3, value: '2026-12-20', reason: '補登' }, '2026-12-24');
  isErr(back, 'station_order', 'F5b 進場施工早於圖面定稿預計日（前一站未完成看 plan）');
  const past = C.engShift_(ntSt, ntTodos, { kind: 'plan', idx: 2, value: '2026-12-20', reason: '補登' }, '2026-12-24');
  ok(past.ok && past.delta === -10, '修正單 13：預計日可以早於今天（補登）', past);
  const same = C.engShift_(ntSt, ntTodos, { kind: 'plan', idx: 2, value: '2026-12-30', reason: '' }, '2026-12-24');
  ok(same.ok && same.noop && same.stations.length === 0, 'delta 0：什麼都不做、不要原因', same);
  isErr(C.engShift_(ntSt, ntTodos, { kind: 'plan', idx: 2, value: '2026/12/30', reason: 'x' }, '2026-12-24'), 'bad_date', '日期格式不對');
  isErr(C.engShift_(ntSt, ntTodos, { kind: 'plan', idx: 9, value: '2026-12-30', reason: 'x' }, '2026-12-24'), 'bad_request', '站別不對');
}
// F6：中壢（已完成的設備進場改 plan）
const ZL_ORIG = ['2026-10-06', '2026-10-20', '2026-10-27', '2026-12-08', '2026-12-26', '2026-12-29', '2027-01-06', '2027-01-09'];
const zlSt = stations(ZL_ORIG, null, ['2026-10-06', '2026-10-20', '2026-10-27', '2026-12-08']);
isErr(C.engShift_(zlSt, [], { kind: 'plan', idx: 4, value: '2026-12-10', reason: '測試' }, '2026-12-24'), 'station_done', 'F6 已完成的設備進場改 plan');
{
  // F7：兩人同時用 ver 5
  let row = { ver: 5, last_req: '' };
  let st = clone(ntSt);
  const a = C.engVerCheck_(row, 5, 'req-A');
  isOk(a, 'F7 甲 ver 5');
  const ra = C.engShift_(st, [], { kind: 'plan', idx: 2, value: '2027-01-02', reason: '加盟主出國' }, '2026-12-24');
  st = apply(st, [], ra).st; row = { ver: 6, last_req: 'req-A' };
  const b = C.engVerCheck_(row, 5, 'req-B');
  isErr(b, 'conflict', 'F7 乙也用 ver 5');
  eq(planOf(st, 2), '2027-01-02', 'F7 乙被擋：只有甲的 +3，不會變成 +5');
  ok(C.engVerCheck_(row, 5, 'req-A').replay === true, 'F7 甲斷線重送（同 req_id）→ 視為已成功');
  ok(C.engVerCheck_({ ver: 6, last_req: 'req-A', updated_by: 'E001' }, 5, 'req-A', 'E001').replay === true, '重送：同 req_id 且上次改的人＝這次的人 → replay');
  isErr(C.engVerCheck_({ ver: 6, last_req: 'req-A', updated_by: 'E001' }, 5, 'req-A', 'E002'), 'conflict', '不同人用同一個 req_id → conflict（不當重送）');
  isErr(C.engVerCheck_({ ver: 6, last_req: 'req-A', updated_by: 'E001' }, undefined, 'req-A', 'E002'), 'conflict', '不同人、沒帶 ver、同 req_id → conflict');
  ok(C.engHvStartGate_({ hv_started_at: '2026-12-23T02:00:00Z', last_req: 'r1', updated_by: 'E001' }, 'r1', 'E001').replay === true, '點交開始重送：同人同 req_id → replay');
  isErr(C.engHvStartGate_({ hv_started_at: '2026-12-23T02:00:00Z', last_req: 'r1', updated_by: 'E001' }, 'r1', 'E002'), 'bad_state', '點交開始：不同人同 req_id → bad_state');
  isErr(C.engVerCheck_(row, undefined, 'req-C'), 'conflict', '修正單 3：ver 沒帶 → conflict');
  isErr(C.engVerCheck_(row, '', ''), 'conflict', 'ver 空字串 → conflict');
}
{
  // 標完成的其他邊界
  const st = clone(cbSt);
  isErr(C.engShift_(st, [], { kind: 'done', idx: 4, value: '2026-12-25' }, '2026-12-24'), 'bad_date', '完成日晚於今天');
  const st2 = clone(st); st2[2].done = '2026-12-20';
  isErr(C.engShift_(st2, [], { kind: 'done', idx: 4, value: '2026-12-19' }, '2026-12-24'), 'station_order', '完成日早於前一站完成日');
  const early = C.engShift_(st, cbTodos, { kind: 'done', idx: 4, value: '2026-12-23' }, '2026-12-24');
  ok(early.ok && early.todos.length === 0 && early.stations.length === 1 && early.delay === null && !('late' in early.stations[0].set), '提早完成：不推、不要原因、late 不變', early);
  const st3 = clone(st); st3[3].done = '2026-12-23';
  const cancel = C.engShift_(st3, cbTodos, { kind: 'done', idx: 4, value: '' }, '2026-12-24');
  ok(cancel.ok && cancel.stations[0].set.done === '' && cancel.todos.length === 0 && cancel.delay === null, '取消完成：不回推日期', cancel);
  ok(C.engShift_(st3, [], { kind: 'done', idx: 4, value: '2026-12-23' }, '2026-12-24').noop === true, '同一天重送標完成 → noop（冪等）');
  isErr(C.engShift_(st3, [], { kind: 'done', idx: 4, value: '2026-12-22' }, '2026-12-24'), 'station_done', '已完成的站換完成日要先取消');
  // 審查 NOTE 3：晚完成記進該站 late；取消完成要扣回來，再標完成不重複累加
  const stL = clone(st); stL[3].plan = '2026-12-20'; stL[3].late = 0;
  const lateDone = C.engShift_(stL, [], { kind: 'done', idx: 4, value: '2026-12-23', reason: '材料延遲' }, '2026-12-24');
  ok(lateDone.ok && lateDone.stations[0].set.late === 3 && lateDone.next[3].late === 3, 'NOTE3：晚 3 天完成 → late 3', lateDone);
  const stL2 = clone(stL); stL2[3].done = '2026-12-23'; stL2[3].late = 3;
  const lateCancel = C.engShift_(stL2, [], { kind: 'done', idx: 4, value: '' }, '2026-12-24');
  ok(lateCancel.ok && lateCancel.stations[0].set.done === '' && lateCancel.stations[0].set.late === 0 && lateCancel.next[3].late === 0, 'NOTE3：取消完成 → late 扣回 0', lateCancel);
  const stL3 = clone(stL2); stL3[3].late = 5;   // 之前改預計日已累積 2 天
  eq(C.engShift_(stL3, [], { kind: 'done', idx: 4, value: '' }, '2026-12-24').stations[0].set, { done: '', late: 2 }, 'NOTE3：只扣標完成時加的 3 天，之前改預計日累積的 2 天留著');
  const stL4 = clone(stL3); stL4[3].late = 5; stL4[3].done = '2026-12-19';   // 提早完成的站：取消完成不動 late
  eq(C.engShift_(stL4, [], { kind: 'done', idx: 4, value: '' }, '2026-12-24').stations[0].set, { done: '' }, 'NOTE3：提早完成再取消：late 不動');
  const st4 = clone(st); st4[3].done = '2026-12-23';
  isErr(C.engShift_(st4, [], { kind: 'done', idx: 5, value: '2026-12-24', handoverState: 'doing' }, '2026-12-24'), 'handover_open', 'E 點交未完不能把第 5 站標完成');
  ok(C.engShift_(st4, [], { kind: 'done', idx: 5, value: '2026-12-24', handoverState: 'done', reason: 'x' }, '2026-12-24').ok, 'E 點交完成後可以標第 5 站');
  const st5 = clone(st); st5[1].done = ''; // 修正單 16：站點不要求照順序完成
  ok(C.engShift_(st5, [], { kind: 'done', idx: 4, value: '2026-12-23' }, '2026-12-24').ok, '前一站沒完成也能標完成（不要求照順序）');
}
{
  // 最後一站（開幕）要前面各站都完成才能標完成（2026-12-25 工程部驗收；M 節替主管做的決定）。只擋第 8 站，其他站順序不限
  const LO = ['2026-11-03', '2026-11-17', '2026-11-24', '2026-12-01', '2026-12-08', '2026-12-10', '2026-12-15', '2026-12-20'];
  const allBut = (open) => stations(LO, null, LO.map((d, i) => (open.indexOf(i + 1) >= 0 || i === 7 ? '' : d)));
  const TODAY_L = '2026-12-24';
  ok(C.engLastStationGate_(allBut([])) === null, '最後一站：前 7 站都完成 → 可以（gate 回 null）');
  const g1 = C.engLastStationGate_(allBut([4]));
  ok(g1 && g1.ok === false && g1.error === 'earlier_open' && /前面還有站沒完成，不能標開幕/.test(g1.message) && /設備進場/.test(g1.message) && !/簽約/.test(g1.message), '最後一站：缺第 4 站 → earlier_open、message 白話並指出是設備進場', g1);
  ok(/設備進場、教育訓練/.test(C.engLastStationGate_(allBut([4, 6])).message), '最後一站：缺兩站 → message 列出兩個站名');
  const okAll = C.engShift_(allBut([]), [], { kind: 'done', idx: 8, value: '2026-12-20' }, TODAY_L);
  ok(okAll.ok && !okAll.noop && okAll.stations.length === 1 && okAll.stations[0].idx === 8 && okAll.stations[0].set.done === '2026-12-20', '最後一站：前 7 站都完成 → engShift_ 可標完成', okAll);
  const stOpen = allBut([4]);
  const before = J(stOpen);
  isErr(C.engShift_(stOpen, [], { kind: 'done', idx: 8, value: '2026-12-20' }, TODAY_L), 'earlier_open', '最後一站：缺一站 → engShift_ 擋下');
  ok(J(stOpen) === before, '最後一站被擋：傳進去的站資料原封不動');
  isErr(C.engShift_(allBut([1, 2, 3, 4, 5, 6, 7]), [], { kind: 'done', idx: 8, value: '2026-12-20' }, TODAY_L), 'earlier_open', '最後一站：前面一站都沒完成 → 擋下');
  // 其他站不加順序限制：第 7 站在前面都沒完成時照樣能標
  ok(C.engShift_(allBut([1, 2, 3, 4, 5, 6, 7]), [], { kind: 'done', idx: 7, value: '2026-12-15' }, TODAY_L).ok, '其他站不受影響：第 7 站不用前面都完成');
  ok(C.engShift_(allBut([1, 2, 3, 4, 5, 6, 7]), [], { kind: 'done', idx: 3, value: '2026-11-24' }, TODAY_L).ok, '其他站不受影響：第 3 站不用第 1、2 站完成');
  // 取消完成再完成：取消不受限；取消後再標回去，一樣要前面都完成
  const opened = stations(LO, null, LO);
  const cancel8 = C.engShift_(opened, [], { kind: 'done', idx: 8, value: '' }, TODAY_L);
  ok(cancel8.ok && cancel8.stations[0].set.done === '', '取消第 8 站完成：不受限制', cancel8);
  const again = C.engShift_(apply(opened, [], cancel8).st, [], { kind: 'done', idx: 8, value: '2026-12-20' }, TODAY_L);
  ok(again.ok && again.stations[0].set.done === '2026-12-20', '取消後再標完成：前 7 站還是都完成 → 可以', again);
  // 第四輪（審查 NOTE 1）：開幕已完成時，取消第 1～7 站要擋 opened_locked（先取消開幕）；取消第 8 站不受限；取消開幕後前面的站又可以取消
  const beforeOpened = J(opened);
  for (let i = 1; i <= 7; i++) {
    const lk = C.engShift_(opened, [], { kind: 'done', idx: i, value: '' }, TODAY_L);
    ok(lk.ok === false && lk.error === 'opened_locked' && lk.message === '已經標開幕了，要先取消開幕才能改前面的站', '開幕已完成：取消第 ' + i + ' 站 → opened_locked（白話 message）', lk);
  }
  ok(J(opened) === beforeOpened, '開幕已完成取消前站被擋：傳進去的站資料原封不動');
  ok(C.engOpenedLockGate_(opened, 3).error === 'opened_locked' && C.engOpenedLockGate_(opened, 8) === null && C.engOpenedLockGate_(allBut([]), 3) === null, 'engOpenedLockGate_：第 8 站已完成才擋 1～7；取消第 8 站、或第 8 站沒完成都放行');
  const afterCancel8 = apply(opened, [], cancel8).st;
  const cancel4 = C.engShift_(afterCancel8, [], { kind: 'done', idx: 4, value: '' }, TODAY_L);
  ok(cancel4.ok && cancel4.stations[0].set.done === '', '取消開幕（第 8 站）之後，前面的站又可以取消（第 4 站）', cancel4);
  ok(C.engShift_(allBut([8]), [], { kind: 'done', idx: 4, value: '' }, TODAY_L).ok, '第 8 站沒完成時取消第 4 站：不受限制');
  // 沒完成的前站取消＝noop，不因開幕鎖而報錯（取消是「設成未完成」，本來就沒完成）
  ok(C.engShift_(stations(LO, null, LO.map((d, i) => (i === 3 ? '' : d))), [], { kind: 'done', idx: 4, value: '' }, TODAY_L).noop === true, '本來就沒完成的站取消 → 照舊 noop');
  ok(C.engShift_(opened, [], { kind: 'done', idx: 8, value: '2026-12-20' }, TODAY_L).noop === true, '開幕已完成、同一天重送 → 照舊 noop');
}
{
  // 錨站（F 第 4 步＋修正單 16）
  eq(C.engTodoAnchor_(cbSt, '2027-01-01'), { anchor_idx: 4, offset_days: 3 }, '新增待辦：錨站＝下一個未完成站（設備進場 12/29）、offset＝due−plan');
  eq(C.engTodoAnchor_(cbSt, '2027-01-10', 5), { anchor_idx: 5, offset_days: -7 }, '手動改 due：錨站不變、重算 offset');
  const allDone = cbSt.map((s) => Object.assign({}, s, { done: s.plan }));
  eq(C.engTodoAnchor_(allDone, '2027-02-10'), { anchor_idx: 8, offset_days: 4 }, '全部完成：錨在第 8 站');
}

// ════════════ D 數字 ════════════
const chg = (id, no, amount, state, extra) => Object.assign({ id, no, title: '變更單' + no, amount, days: 0, vendor: '示範水電行', opened_on: '2026-12-01', signed_on: '', signed_files: [], quote_files: [], notified_on: '', finished_on: '', void_reason: '', state, ver: 1 }, extra || {});
const bill = (id, amount, extra) => Object.assign({ id, billed_on: '2026-12-10', amount, note: '', void_reason: '', state: '', ver: 1 }, extra || {});
const CB_CHANGES = [
  chg('EC-CB-4', '04', 38000, 'wait', { title: '加裝一組冷藏展示櫃電源', opened_on: '2026-12-20', vendor: '示範水電行' }),
  chg('EC-CB-3', '03', 52000, 'work', { title: '排煙風管改道（避開樑）', days: 5, opened_on: '2026-12-19', signed_on: '2026-12-22', notified_on: '2026-12-22', vendor: '示範空調工程', signed_files: ['ECB3SIGNED0001'] }),
  chg('EC-CB-2', '02', -14000, 'done', { title: '取消後場一面隔間', vendor: '示範木作行', finished_on: '2026-12-05' }),
  chg('EC-CB-1', '01', 48000, 'done', { title: '吧台位置改到入口右側', days: 3, vendor: '示範木作行', finished_on: '2026-12-08' })
];
const CB_BILLS = [bill('EB-CB-1', 1120000, { note: '第一期' })];
{
  const s = C.engSum_(2800000, CB_CHANGES, CB_BILLS);
  eq([s.delta, s.countedN, s.est, s.over, s.line.text, s.line.kind, s.waitN, s.waitAmt, s.billedPct, s.unbilled],
    [86000, 3, 2886000, 86000, '超出原預算 86,000', 'bad', 1, 38000, 39, 1766000], 'D1 竹北');
  const s2 = C.engSum_(2600000, [chg('a', '02', 66000, 'done'), chg('b', '01', 58000, 'done')], [bill('x', 2180000)]);
  eq([s2.est, s2.line.text, s2.billedPct], [2724000, '超出原預算 124,000', 80], 'D2 中壢');
  const s3 = C.engSum_(3200000, [], [bill('x', 320000)]);
  eq([s3.delta, s3.countedN, s3.est, s3.line.text, s3.line.kind, s3.billedPct], [0, 0, 3200000, '在原預算內', '', 10], 'D3 南屯');
  const s4 = C.engSum_(2400000, [chg('a', '01', -30000, 'done')], [bill('x', 2370000)]);
  eq([s4.est, s4.line.text, s4.line.kind, s4.unbilled, s4.billedPct], [2370000, '比原預算少 30,000', 'ok', 0, 100], 'D4 永康');
  const signed = clone(CB_CHANGES); signed[0].state = 'signed';
  const s5 = C.engSum_(2800000, signed, CB_BILLS);
  eq([s5.delta, s5.countedN, s5.est, s5.waitN], [124000, 4, 2924000, 0], 'D5 竹北 04 簽回後');
  const s6 = C.engSum_(1000000, [chg('a', '01', 20000, 'signed'), chg('b', '02', -20000, 'work'), chg('c', '03', 5000, 'void')], []);
  eq([s6.delta, s6.countedN, s6.line.text], [0, 2, '在原預算內'], 'D6 正負抵銷、作廢不計');
  eq(C.engBilled_([bill('a', 300000, { state: 'void' }), bill('b', 200000)]), 200000, 'D7 作廢第一筆請款後 billed 200,000');
  const s8 = C.engSum_(0, [], []);
  eq([s8.est, s8.billedPct], [0, null], 'D8 budget 0 → billedPct null');
  ['38,000', 1.5, 0, NaN, null, '38000'].forEach((v) => isErr(C.engAmountCheck_('change', v), 'amount_invalid', 'D9 變更單 amount ' + J(v)));
  isOk(C.engAmountCheck_('change', -14000), '變更單負數');
  isOk(C.engAmountCheck_('change', 99999999), '變更單上限 99,999,999');
  isErr(C.engAmountCheck_('change', 100000000), 'amount_invalid', '變更單 1 億');
  isOk(C.engAmountCheck_('budget', 0), '預算 0');
  isOk(C.engAmountCheck_('budget', 999999999), '預算上限');
  isErr(C.engAmountCheck_('budget', -1), 'amount_invalid', '預算負數');
  isErr(C.engAmountCheck_('bill', 0), 'amount_invalid', '請款 0');
  isErr(C.engAmountCheck_('bill', -5), 'amount_invalid', '請款負數');
  isOk(C.engAmountCheck_('bill', 1), '請款 1');
  // 修正單 14：已請款可大於預估總額
  const s9 = C.engSum_(1000000, [chg('a', '01', -50000, 'done')], [bill('a', 1000000)]);
  eq([s9.est, s9.unbilled, s9.billedPct, s9.line], [950000, -50000, 105, { text: '已請款超過預估總額 50,000', kind: 'bad' }], '修正單 14：已請款超過預估總額');
  eq(C.engMoney_(-14000), '-14,000', 'engMoney_ 負數');
  ok(C.engSum_(1000, [chg('a', '01', 1, 'wait', { state: 'wait', purged: 'B1' })], []).waitN === 0, '修正單 4：purged 非空的列不算');
}

// 四家店的完整 raw（C、D10、G 用）
const CB = {
  project: { id: 'EP-CB', store_name: '示範竹北店', unit: '', brand: 'mala', kind: '加盟店', pm_emp: 'E01', pm_name: '示範工程師甲', budget: 2800000, hv_started_at: '', note: '', void_reason: '', state: '', ver: 12, test: false },
  owner: { name: '示範加盟主甲', phone: '0900-000-001' },
  stations: cbSt, todos: cbTodos, changes: CB_CHANGES, bills: CB_BILLS,
  diary: [{ id: 'ED-CB-1', date: '2026-12-23', by: '示範工程師甲', trades: ['空調', '木作'], note: '天花板骨架完成約七成', issue: '', photos: ['EP1', 'EP2'], state: '', ver: 1 }],
  hvItems: [], defects: [], docs: { files: 7, updated: '2026-12-22' }, files: { ECB3SIGNED0001: { mime: 'application/pdf', bytes: 120000, state: 'bound' } }
};
const ZL = {
  project: { id: 'EP-ZL', store_name: '示範中壢店', unit: '', brand: 'mala', kind: '加盟店', pm_name: '示範工程師乙', budget: 2600000, hv_started_at: '2026-12-23T02:00:00Z', state: '', ver: 3 },
  owner: { name: '示範加盟主乙', phone: '0900-000-002' },
  stations: zlSt,
  todos: [
    { id: 'ET-ZL-1', seq: 1, dept: 'eng', text: '消防安檢申請', due: '2026-12-10', anchor_idx: 5, offset_days: -16, done_at: '2026-12-09', state: '' },
    { id: 'ET-ZL-2', seq: 2, dept: 'eng', text: '點交缺失複查', due: '2026-12-26', anchor_idx: 5, offset_days: 0, done_at: '', state: '' },
    { id: 'ET-ZL-3', seq: 3, dept: 'ops', text: '人員招募', due: '2026-12-15', anchor_idx: 6, offset_days: -14, done_at: '2026-12-14', state: '' },
    { id: 'ET-ZL-4', seq: 4, dept: 'ops', text: '教育訓練排程', due: '2026-12-27', anchor_idx: 6, offset_days: -2, done_at: '', state: '' },
    { id: 'ET-ZL-5', seq: 5, dept: 'purchase', text: '開店物料下單', due: '2026-12-18', anchor_idx: 4, offset_days: 10, done_at: '2026-12-17', state: '' },
    { id: 'ET-ZL-6', seq: 6, dept: 'marketing', text: '開幕活動規劃', due: '2026-12-30', anchor_idx: 8, offset_days: -10, done_at: '', state: '' }
  ],
  changes: [chg('EC-ZL-2', '02', 66000, 'done', { title: '廚房加一台製冰機（含給排水）' }), chg('EC-ZL-1', '01', 58000, 'done', { title: '外帶區加做層板與插座', vendor: '示範木作行' })],
  bills: [bill('EB-ZL-1', 2180000)],
  diary: [],
  hvItems: [
    { id: 'EH-ZL-1', seq: 1, area: '廚房設備', name: '製冰機', result: 'bad', photos: ['p'], state: '' },
    { id: 'EH-ZL-2', seq: 2, area: '裝修', name: '吧台檯面', result: 'bad', photos: ['p'], state: '' },
    { id: 'EH-ZL-3', seq: 3, area: '廚房設備', name: '排煙機', result: 'ok', photos: ['p'], state: '' }
  ],
  defects: [
    { id: 'EX-ZL-1', item_id: 'EH-ZL-2', text: '吧台檯面右側有刮痕', vendor: '示範木作行', due: '2026-12-29', state: 'open' },
    { id: 'EX-ZL-2', item_id: 'EH-ZL-1', text: '製冰機排水管漏水', vendor: '示範水電行', due: '2026-12-24', fixed_on: '2026-12-23', state: 'fixed' }
  ],
  docs: { files: 9, updated: '2026-12-08' }
};
const NT = {
  project: { id: 'EP-NT', store_name: '示範南屯店', brand: 'mzt', kind: '加盟店', pm_name: '示範工程師甲', budget: 3200000, state: '', ver: 2 },
  owner: { name: '示範加盟主丙', phone: '0900-000-003' },
  stations: ntSt, todos: ntTodos, changes: [], bills: [bill('EB-NT-1', 320000)], diary: [], hvItems: [], defects: []
};
const YK_DATES = ['2026-08-25', '2026-09-08', '2026-09-15', '2026-10-27', '2026-11-14', '2026-11-17', '2026-11-25', '2026-11-28'];
const YK = {
  project: { id: 'EP-YK', store_name: '示範永康店', brand: 'yiwu', kind: '直營店', pm_name: '示範工程師乙', budget: 2400000, state: '', ver: 9 },
  owner: null, stations: stations(YK_DATES, null, YK_DATES),
  todos: [{ id: 'ET-YK-1', dept: 'eng', text: '消防安檢申請', due: '2026-10-30', done_at: '', state: '' }],
  changes: [chg('EC-YK-1', '01', -30000, 'done', { vendor: '示範鐵件行' })], bills: [bill('EB-YK-1', 2370000)], diary: [], hvItems: [], defects: []
};
const VOIDP = { project: { id: 'EP-VOID', store_name: '示範作廢店', brand: 'mala', budget: 999, state: 'void' }, stations: stations(CB_ORIG), todos: [], changes: [], bills: [] };
const ALL = [CB, ZL, NT, YK, VOIDP];
const TODAY = '2026-12-24';
{
  const f = C.engViewList_(R.fin, ALL, TODAY);
  eq(f.kpis, { waitN: 1, waitAmt: 38000, overBudgetN: 2, overBudgetSum: 210000, billedTotal: 3620000 }, 'D10 財 KPI：超出原預算 2 家 210,000、等簽回 1 張 38,000、已請款 3,620,000');
  ok(!('live' in f.kpis) && !('firstOpen' in f.kpis), '修正單 9：財的 kpis 沒有 live、firstOpen');
  eq(f.rows.length, 3, 'D10 進行中 3 家（永康已開幕、作廢的不列）');
  const o = C.engViewList_(R.ops, ALL, TODAY);
  eq(Object.keys(o.kpis).sort(), ['firstOpen', 'late', 'live', 'overdueN', 'soonN'], '營 KPI 只有進度類');
  eq([o.kpis.live, o.kpis.late, o.kpis.firstOpen && o.kpis.firstOpen.store], [3, [{ id: 'EP-CB', store: '示範竹北店', late: 8 }], '示範中壢店'], '營 KPI：3 家進行中、竹北晚 8 天、最早開幕中壢');
  eq([o.kpis.overdueN, o.kpis.soonN], [1, 6], '營 KPI：逾期 1 項、7 天內 6 項（只算進行中）');
  const done = C.engViewList_(R.edit, ALL, TODAY, { filter: 'done' });
  eq(done.rows.map((r) => r.store), ['示範永康店'], '已開幕分頁只有永康');
}

// ════════════ E 流程擋點 ════════════
{
  const w = chg('c', '04', 38000, 'wait', { opened_on: '2026-12-20' });
  const sg = chg('c', '05', 10000, 'signed', { opened_on: '2026-12-01', signed_on: '2026-12-10', signed_files: ['EF1'] });
  const wk = chg('c', '03', 52000, 'work', { signed_on: '2026-12-10', notified_on: '2026-12-12' });
  // 變更單四步
  isOk(C.engChangeGate_('sign', w, { signed_on: '2026-12-22', files: ['EF1'], est: 2886000 }, TODAY), 'sign：等簽回＋有檔');
  isErr(C.engChangeGate_('sign', w, { signed_on: '2026-12-22', files: [], est: 2886000 }, TODAY), 'need_signed_file', 'sign：沒簽回檔');
  isErr(C.engChangeGate_('sign', sg, { signed_on: '2026-12-22', files: ['EF2'] }, TODAY), 'bad_state', 'sign：已簽回的再簽一次');
  isErr(C.engChangeGate_('sign', w, { signed_on: '2026-12-25', files: ['EF1'] }, TODAY), 'bad_date', '修正單 13：signed_on 晚於今天');
  isErr(C.engChangeGate_('sign', w, { signed_on: '2026-12-19', files: ['EF1'] }, TODAY), 'bad_date', 'signed_on 早於開單日');
  isErr(C.engChangeGate_('sign', chg('c', '06', -60000, 'wait'), { signed_on: '2026-12-22', files: ['EF1'], est: 50000 }, TODAY), 'bad_amount', '修正單 14：簽回會讓預估總額 <0');
  isOk(C.engChangeGate_('sign', chg('c', '06', -50000, 'wait'), { signed_on: '2026-12-22', files: ['EF1'], est: 50000 }, TODAY), '簽回後預估總額剛好 0');
  isOk(C.engChangeGate_('notify', sg, { files: { EF1: { state: 'bound' } } }, TODAY), 'notify：已簽回＋檔有效');
  isErr(C.engChangeGate_('notify', w, { files: {} }, TODAY), 'not_signed', 'notify：還沒簽回');
  isErr(C.engChangeGate_('notify', sg, { files: { EF1: { state: 'purged' } } }, TODAY), 'need_signed_file', 'notify：簽回檔不見了');
  isErr(C.engChangeGate_('notify', sg, { files: { EF1: { state: 'bound', purged: 'B9' } } }, TODAY), 'need_signed_file', 'notify：簽回檔被清');
  isErr(C.engChangeGate_('notify', wk, { files: {} }, TODAY), 'bad_state', 'notify：已在施工');
  isErr(C.engChangeGate_('notify', sg, { files: { EF1: { state: 'bound' } }, notified_on: '2026-12-09' }, TODAY), 'bad_date', '修正單 13：notified_on 早於 signed_on');
  isErr(C.engChangeGate_('notify', sg, { files: { EF1: { state: 'bound' } }, notified_on: '2026-12-25' }, TODAY), 'bad_date', 'notified_on 晚於今天');
  isOk(C.engChangeGate_('done', wk, { finished_on: '2026-12-20' }, TODAY), 'done：施工中→完工');
  isErr(C.engChangeGate_('done', sg, { finished_on: '2026-12-20' }, TODAY), 'bad_state', 'done：還沒通知廠商');
  isErr(C.engChangeGate_('done', wk, { finished_on: '2026-12-11' }, TODAY), 'bad_date', 'finished_on 早於 notified_on');
  isErr(C.engChangeGate_('done', wk, { finished_on: '2026-12-25' }, TODAY), 'bad_date', 'finished_on 晚於今天');
  // 簽回後不能改金額或作廢
  isOk(C.engChangeGate_('save', w, { amount: 40000 }, TODAY), 'save：等簽回可改金額');
  isErr(C.engChangeGate_('save', sg, { amount: 40000 }, TODAY), 'bad_state', 'save：簽回後不能改金額');
  isErr(C.engChangeGate_('save', w, { amount: '40,000' }, TODAY), 'amount_invalid', 'save：金額字串');
  isOk(C.engChangeGate_('void', w, { reason: '加盟主不做了' }, TODAY), 'void：等簽回可作廢');
  isErr(C.engChangeGate_('void', wk, { reason: '加盟主不做了' }, TODAY), 'bad_state', 'void：簽回後不能作廢');
  isErr(C.engChangeGate_('void', w, { reason: ' ' }, TODAY), 'reason_required', 'void：沒寫原因');
  // 點交缺失全複查通過才算完成
  eq(C.engHandoverState_('', [], []), 'todo', '點交還沒開始 → todo');
  eq(C.engHandoverState_('2026-12-23', [], []), 'doing', '開始了但沒有項目 → doing');
  const items = [{ id: 'i1', result: 'ok' }, { id: 'i2', result: 'ok' }];
  eq(C.engHandoverState_('2026-12-23', items, [{ item_id: 'i2', state: 'fixed' }]), 'doing', '有缺失修好但還沒複查 → doing');
  eq(C.engHandoverState_('2026-12-23', items, [{ item_id: 'i2', state: 'open' }]), 'doing', '有缺失待修 → doing');
  eq(C.engHandoverState_('2026-12-23', [{ id: 'i1', result: 'ok' }, { id: 'i2', result: 'bad' }], []), 'doing', '有一項還是 bad → doing');
  eq(C.engHandoverState_('2026-12-23', items, [{ item_id: 'i2', state: 'closed' }, { item_id: 'i1', state: 'void' }]), 'done', '全部 ok、缺失全 closed → done');
  eq(C.engHandoverState_('2026-12-23', items.concat([{ id: 'i3', result: 'todo', state: 'void' }]), []), 'done', '作廢的項目不算');
  eq(C.engHandoverState_('2026-12-23', items, [{ item_id: 'i2', state: 'open', purged: 'B1' }]), 'done', '被清掉的缺失不算');
  eq(C.engHvItemAuto_({ id: 'i2' }, [{ item_id: 'i2', state: 'closed' }, { item_id: 'i2', state: 'closed' }]), 'ok', '某項缺失全部 closed → 自動 ok');
  eq(C.engHvItemAuto_({ id: 'i2' }, [{ item_id: 'i2', state: 'closed' }, { item_id: 'i2', state: 'fixed' }]), null, '還有一筆等複查 → 不改');
  eq(C.engHvItemAuto_({ id: 'i2' }, []), null, '沒有缺失 → 不改');
  isOk(C.engHvItemGate_('check', {}, { result: 'ok', photos: ['p'] }), '點交 ok 有照片');
  isErr(C.engHvItemGate_('check', {}, { result: 'ok', photos: [] }), 'bad_request', '點交 ok 沒照片');
  isErr(C.engHvItemGate_('check', {}, { result: 'bad', photos: ['p'], defect: { text: ' ' } }), 'bad_request', '點交 bad 沒寫缺失');
  isOk(C.engHvItemGate_('check', {}, { result: 'bad', photos: ['p'], defect: { text: '刮痕' } }), '點交 bad 有照片有缺失');
  // 審查 NOTE 1：第 5 站已完成（hvDone）→ 不能新增項目、不能判有問題；判沒問題不擋
  isErr(C.engHvItemGate_('add', {}, {}, [], true), 'station_done', 'NOTE1：第 5 站已完成 → 不能新增點交項目');
  isOk(C.engHvItemGate_('add', {}, {}, [], false), 'NOTE1：第 5 站還沒完成 → 可以新增');
  isOk(C.engHvItemGate_('add', {}, {}, []), 'NOTE1：沒傳 hvDone（舊呼叫）＝不擋');
  isErr(C.engHvItemGate_('check', {}, { result: 'bad', photos: ['p'], defect: { text: '刮痕' } }, [], true), 'station_done', 'NOTE1：第 5 站已完成 → 不能判有問題');
  isOk(C.engHvItemGate_('check', {}, { result: 'ok', photos: ['p'] }, [], true), 'NOTE1：第 5 站已完成 → 判沒問題不擋');
  isErr(C.engHvItemGate_('check', {}, { result: 'bad', photos: [], defect: { text: '刮痕' } }, [], true), 'bad_request', 'NOTE1：輸入不合時仍先回 bad_request（沒照片）');
  eq(C.engHvItemGate_('add', {}, {}, [], true).message, '點交這一站已經標完成，要先取消完成才能再加', 'NOTE1：白話 message');
  // 修正單 6：點交不可靠作廢繞過
  isErr(C.engHvItemGate_('void', { id: 'i2' }, {}, [{ item_id: 'i2', state: 'fixed' }]), 'has_open_defect', '修正單 6：有等複查缺失的項目不能作廢');
  isErr(C.engHvItemGate_('void', { id: 'i2' }, {}, [{ item_id: 'i2', state: 'open' }]), 'has_open_defect', '有待修缺失的項目不能作廢');
  isOk(C.engHvItemGate_('void', { id: 'i2' }, {}, [{ item_id: 'i2', state: 'closed' }, { item_id: 'i9', state: 'open' }]), '缺失都 closed（別項的不算）→ 可作廢');
  eq(C.engDefectGate_('fix', { state: 'open' }, { fixed_on: '2026-12-23' }, TODAY), { ok: true, state: 'fixed' }, '缺失 open→fixed');
  isErr(C.engDefectGate_('fix', { state: 'fixed' }, { fixed_on: '2026-12-23' }, TODAY), 'bad_state', '已修好的再修一次');
  isErr(C.engDefectGate_('fix', { state: 'open' }, { fixed_on: '2026-12-25' }, TODAY), 'bad_date', '修好日晚於今天');
  eq(C.engDefectGate_('recheck', { state: 'fixed' }, { pass: true }, TODAY), { ok: true, state: 'closed' }, '複查通過 fixed→closed');
  isErr(C.engDefectGate_('recheck', { state: 'fixed' }, { pass: false, note: '' }, TODAY), 'reason_required', '複查不通過沒寫原因');
  eq(C.engDefectGate_('recheck', { state: 'fixed' }, { pass: false, note: '還有刮痕' }, TODAY), { ok: true, state: 'open' }, '複查不通過 fixed→open');
  isErr(C.engDefectGate_('recheck', { state: 'open' }, { pass: true }, TODAY), 'bad_state', '還沒修好不能複查');
  // 修正單 17：engHvStart 冪等
  isOk(C.engHvStartGate_({ hv_started_at: '' }, 'r1'), '點交還沒開始 → 可開始');
  ok(C.engHvStartGate_({ hv_started_at: '2026-12-23T02:00:00Z', last_req: 'r1' }, 'r1').replay === true, '同 req_id 重送 → replay，不重複建項目');
  isErr(C.engHvStartGate_({ hv_started_at: '2026-12-23T02:00:00Z', last_req: 'r1' }, 'r2'), 'bad_state', '已開始、不同請求 → bad_state');
  // 修正單 13、15、17：請款、預算、待辦
  isOk(C.engBillGate_({ amount: 300000, billed_on: '2026-12-24' }, TODAY), '請款今天');
  isErr(C.engBillGate_({ amount: 300000, billed_on: '2026-12-25' }, TODAY), 'bad_date', '修正單 13：billed_on 晚於今天');
  isErr(C.engBillGate_({ amount: '300000', billed_on: '2026-12-24' }, TODAY), 'amount_invalid', '請款金額字串');
  isErr(C.engBudgetGate_(2800000, 2900000, ' '), 'need_reason', '修正單 15：改原預算沒寫原因');
  eq(C.engBudgetGate_(2800000, 2900000, '加盟主追加座位區'), { ok: true, changed: true }, '改原預算有原因');
  eq(C.engBudgetGate_(2800000, 2800000, ''), { ok: true, changed: false }, '預算沒變不用原因');
  isErr(C.engBudgetGate_(2800000, 2800000.5, 'x'), 'amount_invalid', '預算小數');
  isOk(C.engTodoGate_({ text: '人員招募', dept: 'ops', due: '2026-12-31' }, LEAK_CB), '待辦合法');
  isErr(C.engTodoGate_({ text: '人員招募', dept: '營運部', due: '2026-12-31' }), 'bad_dept', '修正單 17：dept 寫中文名 → bad_dept');
  isErr(C.engTodoGate_({ text: '人員招募', dept: 'hr', due: '2026-12-31' }), 'bad_dept', 'dept 不在清單');
  isErr(C.engTodoGate_({ text: '人員招募', dept: 'ops', due: '12/31' }), 'bad_date', '期限格式不對');
  isErr(C.engTodoGate_({ text: '  ', dept: 'ops', due: '2026-12-31' }), 'bad_request', '待辦名稱空白');
  isErr(C.engTodoGate_({ text: '請示範水電行來看', dept: 'eng', due: '2026-12-31' }, LEAK_CB), 'ops_text_leak', '待辦名稱含廠商');
}

// ════════════ C 欄位裁切 ════════════
// 每個欄位都填獨特假值的完整專案；每一列（含 raw 本身）都多塞 secretX
const S = 'LEAK-123';
const U_AMT = { budget: 2812345, c1: 38123, c2: 52345, c3: -14567, c4: 48789, b1: 1120111, b2: 230017 };
const U = {
  secretX: S,
  project: { id: 'EP-UQ', store_name: '示範竹北店', unit: 'demo-zb', brand: 'mala', kind: '加盟店', pm_emp: 'EMP-UQ-PM', pm_name: '示範工程師甲', budget: U_AMT.budget, hv_started_at: '2026-12-20T01:00:00Z', note: 'PROJ-NOTE-UQ', void_reason: '', state: '', ver: 41, test: true, last_req: 'REQ-UQ', created_by: 'CREATOR-UQ', secretX: S },
  owner: { name: '示範加盟主甲', phone: '0900-000-001', secretX: S },
  stations: stations(CB_ORIG, cbSt.map((s) => s.plan), cbSt.map((s) => s.done), cbSt.map((s) => s.late), ['', 'WHY-UQ-2', '', 'WHY-UQ-4']).map((s) => Object.assign(s, { secretX: S, updated_by: 'UPD-UQ' })),
  todos: [
    { id: 'ET-UQ-1', seq: 1, dept: 'ops', text: 'TODO-UQ-1', due: '2026-12-20', anchor_idx: 4, offset_days: -9, done_at: '', done_by: '', checker: 'eng', tpl_id: 'EK-UQ', state: '', ver: 71, secretX: S },
    { id: 'ET-UQ-2', seq: 2, dept: 'eng', text: 'TODO-UQ-2', due: '2026-12-28', anchor_idx: 5, offset_days: -20, done_at: '2026-12-01', done_by: '示範工程師甲', checker: 'eng', state: '', ver: 72, secretX: S },
    { id: 'ET-UQ-3', seq: 3, dept: 'ops', text: 'TODO-UQ-VOID', due: '2026-12-26', anchor_idx: 5, offset_days: -22, state: 'void', ver: 73, secretX: S }
  ],
  changes: [
    chg('EC-UQ-1', '04', U_AMT.c1, 'wait', { title: 'CHG-TITLE-UQ-1', vendor: '假廠商甲行', opened_on: '2026-12-20', quote_files: ['EQUOTEUQ00001'], secretX: S, ver: 81 }),
    chg('EC-UQ-2', '03', U_AMT.c2, 'work', { title: 'CHG-TITLE-UQ-2', vendor: '假廠商乙行', signed_on: '2026-12-10', notified_on: '2026-12-11', signed_files: ['ESIGNEDUQ0001'], quote_files: ['EQUOTEUQ00002'], secretX: S, ver: 82 }),
    chg('EC-UQ-3', '02', U_AMT.c3, 'done', { title: 'CHG-TITLE-UQ-3', vendor: '假廠商丙行', finished_on: '2026-12-05', secretX: S, ver: 83 }),
    chg('EC-UQ-4', '01', U_AMT.c4, 'signed', { title: 'CHG-TITLE-UQ-4', vendor: '假廠商丁行', signed_on: '2026-12-02', signed_files: ['ESIGNEDUQ0002'], secretX: S, ver: 84 }),
    chg('EC-UQ-5', '05', 77777, 'void', { title: 'CHG-TITLE-UQ-VOID', vendor: '假廠商戊行', void_reason: 'VOID-REASON-UQ', secretX: S, ver: 85 })
  ],
  bills: [bill('EB-UQ-1', U_AMT.b1, { note: 'BILL-NOTE-UQ-1', secretX: S, ver: 91 }), bill('EB-UQ-2', U_AMT.b2, { billed_on: '2026-12-15', note: 'BILL-NOTE-UQ-2', secretX: S, ver: 92 })],
  diary: [{ id: 'ED-UQ-1', date: '2026-12-23', by: '示範工程師甲', trades: ['空調'], note: 'DIARY-NOTE-UQ', issue: 'DIARY-ISSUE-UQ', photos: ['EDIARYPHOTOUQ1'], state: '', ver: 61, secretX: S }],
  hvItems: [{ id: 'EH-UQ-1', seq: 1, area: 'HV-AREA-UQ', name: 'HV-NAME-UQ', result: 'bad', photos: ['EHVPHOTOUQ1'], checked_by: 'CHECKER-UQ', checked_at: '2026-12-21T01:00:00Z', state: '', ver: 51, secretX: S }],
  defects: [{ id: 'EX-UQ-1', item_id: 'EH-UQ-1', text: 'DEFECT-UQ', vendor: '假廠商丙行', due: '2026-12-29', photos: ['EDEFPHOTOUQ1'], fixed_on: '', fixed_photos: [], closed_on: '', closed_by: '', recheck_note: 'RECHECK-UQ', state: 'open', ver: 52, secretX: S }],
  docs: { files: 5, updated: '2026-12-22', secretX: S },
  files: { ESIGNEDUQ0001: { mime: 'application/pdf', bytes: 120001, state: 'bound', path: 'PATH-UQ', secretX: S }, ESIGNEDUQ0002: { mime: 'image/jpeg', bytes: 120002, state: 'bound' }, EQUOTEUQ00001: { mime: 'application/pdf', bytes: 9, state: 'bound' } }
};
const uSum = sb.engSum_(U_AMT.budget, U.changes, U.bills);
const AMOUNTS = Array.from(new Set(Object.values(U_AMT).concat([uSum.delta, uSum.est, uSum.over, uSum.waitAmt, uSum.unbilled, sb.engBilled_(U.bills), 77777]).map(Math.abs)));
const amountStrings = AMOUNTS.flatMap((n) => [String(n), sb.engMoney_(n)]);
const VENDORS = ['假廠商甲行', '假廠商乙行', '假廠商丙行', '假廠商丁行', '假廠商戊行'];
const OWNER_VALS = ['示範加盟主甲', '0900-'];
const EDIT_ONLY_VALS = ['DIARY-NOTE-UQ', 'DIARY-ISSUE-UQ', 'DEFECT-UQ', 'HV-NAME-UQ', 'EQUOTEUQ00001', 'EQUOTEUQ00002', 'VOID-REASON-UQ', 'RECHECK-UQ', 'EDIARYPHOTOUQ1'];
const NEVER = [S, 'PATH-UQ', 'REQ-UQ', 'CREATOR-UQ', 'UPD-UQ', 'EMP-UQ-PM', 'PROJ-NOTE-UQ', 'TODO-UQ-VOID', 'CHG-TITLE-UQ-VOID'];
function allKeys(x, out = new Set()) {
  if (Array.isArray(x)) x.forEach((y) => allKeys(y, out));
  else if (x && typeof x === 'object') Object.keys(x).forEach((k) => { out.add(k); allKeys(x[k], out); });
  return out;
}
function scan(label, out, { noVals = [], noKeys = [] }) {
  const s = J(out);
  const keys = allKeys(out);
  const badVals = noVals.filter((v) => s.includes(v));
  const badKeys = noKeys.filter((k) => keys.has(k));
  ok(out !== null && out !== undefined && badVals.length === 0 && badKeys.length === 0, label, { badVals, badKeys });
}
const OPS_RULE = {
  noVals: amountStrings.concat(VENDORS, OWNER_VALS, EDIT_ONLY_VALS, NEVER, ['CHG-TITLE-UQ', 'BILL-NOTE-UQ', 'ESIGNEDUQ']),
  noKeys: ['owner', 'budget', 'billed', 'sum', 'changes', 'bills', 'diary', 'handover', 'docs', 'ver', 'test', 'waitN', 'waitAmt', 'overBudgetN', 'overBudgetSum', 'billedTotal', 'amt', 'vendor', 'trades', 'docCats', 'limits']
};
const FIN_RULE = {
  noVals: OWNER_VALS.concat(EDIT_ONLY_VALS, NEVER, ['TODO-UQ-1', 'TODO-UQ-2', 'WHY-UQ-2', 'WHY-UQ-4']),
  noKeys: ['owner', 'todos', 'stations', 'diary', 'handover', 'docs', 'progress', 'todoSum', 'ver', 'test', 'quoteFiles', 'voidReason', 'live', 'firstOpen', 'overdueN', 'soonN', 'trades', 'docCats', 'limits']
};
const VIEWS = {
  engViewProject_: (r) => C.engViewProject_(r, U, TODAY, { includeVoid: true }),
  engViewList_: (r) => C.engViewList_(r, [U, CB], TODAY),
  engViewTodoList_: (r) => C.engViewTodoList_(r, [U], TODAY, { include_done: true }),
  engViewTodo_: (r) => C.engViewTodo_(r, U.todos[0], TODAY),
  engViewTodo_項目: (r) => C.engViewTodo_(r, U.todos[1], TODAY, { projectId: 'EP-UQ', store: '示範竹北店' }),
  engViewChange_: (r) => C.engViewChange_(r, U.changes[1], TODAY, U.files),
  engViewBill_: (r) => C.engViewBill_(r, U.bills[0]),
  engViewStation_: (r) => C.engViewStation_(r, U.stations[3], TODAY),
  engViewMe_: (r) => C.engViewMe_(r, { today: TODAY, isAdmin: false, live: true, stations: ['簽約'], depts: [{ code: 'eng', name: '工程部' }], trades: ['水電'], docCats: [{ code: 'plan', name: '平面圖' }], limits: { partBytes: 184320 }, secretX: S }),
  engAlerts_: (r) => { const rr = sb.engRolesOf_(r); return rr ? C.engAlerts_(r, [sb.engViewProject_(r, U, TODAY)], TODAY) : C.engAlerts_(r, [], TODAY); }
};
const OPS_NULL = ['engViewChange_', 'engViewBill_'];
const FIN_NULL = ['engViewTodoList_', 'engViewTodo_', 'engViewTodo_項目', 'engViewStation_'];
for (const [name, fn] of Object.entries(VIEWS)) {
  const o = fn(R.ops), f = fn(R.fin), e = fn(R.edit), a = fn(R.admin), a2 = fn(R.admin2), of = fn(R.opsfin);
  if (OPS_NULL.includes(name)) ok(o === null, `C ${name} 營 → null（呼叫端回 forbidden）`, o);
  else scan(`C ${name} 營：沒有金額、廠商、加盟主、0900-、只給工的值與鍵`, o, OPS_RULE);
  if (FIN_NULL.includes(name)) ok(f === null, `C ${name} 財 → null`, f);
  else scan(`C ${name} 財：沒有加盟主、待辦、時間線、日誌、點交、圖面`, f, name === 'engViewMe_' ? Object.assign({}, FIN_RULE, { noKeys: FIN_RULE.noKeys.filter((k) => k !== 'stations' && k !== 'live') }) : FIN_RULE);
  scan(`C ${name} 工：白名單以外的 secretX 不漏`, e, { noVals: NEVER.filter((v) => !v.includes('VOID') && v !== 'EMP-UQ-PM'), noKeys: ['secretX', 'path'] });   // EMP-UQ-PM＝pm_emp：2026-12-25 起工程部看得到（改負責工程師要預選）；營、財、營＋財的掃描仍在 NEVER 裡
  ok(J(a) === J(e) && J(a2) === J(e) || name === 'engAlerts_' || name === 'engViewMe_', `C ${name} 管（'*'／admin）＝三種都有`, { a, e });
  scan(`C ${name} 營＋財聯集：仍沒有加盟主、日誌、點交`, of, { noVals: OWNER_VALS.concat(EDIT_ONLY_VALS, NEVER), noKeys: ['owner', 'diary', 'handover', 'docs', 'ver', 'test', 'quoteFiles'] });
  for (const n of NONE) ok(fn(n) === null, `C ${name} 沒有 eng 權限 ${J(n)} → null`);
  ok(![o, f, e, a, of].some((x) => J(x).includes(S)), `C ${name} 三身分＋聯集＋管都找不到 ${S}`);
}
{
  const e = C.engViewProject_(R.edit, U, TODAY);
  const o = C.engViewProject_(R.ops, U, TODAY);
  const f = C.engViewProject_(R.fin, U, TODAY);
  const of = C.engViewProject_(R.opsfin, U, TODAY);
  const ad = C.engViewProject_(R.admin, U, TODAY);
  eq(e.owner, { name: '示範加盟主甲', phone: '0900-000-001' }, '工拿到加盟主');
  ok(e.diary.length === 1 && e.handover.defects.length === 1 && e.docs.folder === 'P:EP-UQ' && e.ver === 41 && e.test === true && e.can.edit === true, '工拿到日誌、點交、圖面連結、ver、test、can.edit', e);
  eq([o.can, f.can], [{ edit: false }, { edit: false }], '修正單 9：營、財 can.edit=false');
  ok(e.todos.every((t) => typeof t.ver === 'number') && e.bills.every((b) => typeof b.ver === 'number') && e.handover.items.every((x) => x.ver === 51) && e.handover.defects[0].ver === 52, '修正單 8：待辦、請款、點交項目、缺失帶 ver（工）');
  ok(o.todos.every((t) => !('ver' in t)) && f.bills.every((b) => !('ver' in b)), '修正單 8：唯讀身分不帶 ver');
  ok(o.todos.length === 2 && o.todos.every((t) => t.canCheck === false), '營看全部部門待辦（作廢的不列）、canCheck false');
  ok(e.todos.every((t) => t.canCheck === true), '工 canCheck true（checker＝eng）');
  ok(f.changes.length === 4 && f.changes.every((c) => !('quoteFiles' in c)), '財拿整張變更單（不含作廢、不含報價單）');
  eq(f.changes.find((c) => c.no === '03').signedFiles, [{ id: 'ESIGNEDUQ0001', mime: 'application/pdf', bytes: 120001 }], '財的 signedFiles 只有檔號、型態、大小');
  ok(C.engViewProject_(R.edit, U, TODAY, { includeVoid: true }).changes.length === 5 && C.engViewProject_(R.fin, U, TODAY, { includeVoid: true }).changes.length === 4, 'include_void 只對工有效');
  ok(of.stations && of.todos && of.sum && of.changes && !of.owner && !of.diary, '營＋財＝進度、待辦、預算與變更單的聯集');
  eq(Object.keys(ad).sort(), Object.keys(e).sort(), '管＝工的全部鍵');
  eq(f.sum, sb.engSum_(U_AMT.budget, U.changes, U.bills), '財的 sum 與 engSum_ 相同');
  // engNeeds_：營、財的路徑不讀的表
  eq(C.engNeeds_(R.ops), { owner: false, stations: true, todos: true, changes: false, bills: false, diary: false, hv: false, docs: false, files: false }, 'engNeeds_ 營');
  eq(C.engNeeds_(R.fin), { owner: false, stations: true, todos: false, changes: true, bills: true, diary: false, hv: false, docs: false, files: true }, 'engNeeds_ 財');
  ok(C.engNeeds_({}) === null, 'engNeeds_ 沒權限 → null');
  // 營、財路徑根本不碰不該讀的那幾塊（用 getter 記錄被讀了哪些鍵）
  const touched = (roles) => {
    const seen = new Set();
    const raw = {};
    for (const k of Object.keys(U)) Object.defineProperty(raw, k, { enumerable: true, get() { seen.add(k); return U[k]; } });
    sb.engViewProject_(roles, raw, TODAY);
    sb.engViewList_(roles, [raw], TODAY);
    return seen;
  };
  const to = touched(R.ops), tf = touched(R.fin);
  ok(!['owner', 'diary', 'hvItems', 'defects', 'docs', 'changes', 'bills', 'files'].some((k) => to.has(k)), '營的裁切連讀都不讀 owner／diary／點交／docs／changes／bills', Array.from(to));
  ok(!['owner', 'diary', 'hvItems', 'defects', 'docs', 'todos'].some((k) => tf.has(k)), '財的裁切連讀都不讀 owner／diary／點交／docs／todos', Array.from(tf));
  // engViewMe_
  const meO = C.engViewMe_(R.ops, { today: TODAY, trades: ['水電'], docCats: [1], limits: {} });
  ok(meO.canUpload === false && !('trades' in meO) && !('docCats' in meO) && !('limits' in meO), '修正單 10：營的 engMe 不給 trades、docCats、limits，canUpload false', meO);
  ok(C.engViewMe_(R.admin, { trades: ['水電'] }).canUpload === true, '管可以上傳');
  {
    const info = { today: TODAY, live: true, liveAt: '2026-12-20', staff: [{ emp: 'D001', name: '示範工程師甲' }], trades: ['水電'] };
    const me = C.engViewMe_(R.edit, info), mo = C.engViewMe_(R.ops, info), mf = C.engViewMe_(R.fin, info), mof = C.engViewMe_(R.opsfin, info);
    ok(J(me.staff) === J(info.staff) && me.liveAt === '2026-12-20' && mo.liveAt === '2026-12-20' && mf.liveAt === '2026-12-20', 'engViewMe_：工有 staff；工、營、財都有 liveAt');
    ok(!('staff' in mo) && !('staff' in mf) && !('staff' in mof) && !J([mo, mf, mof]).includes('示範工程師甲'), 'engViewMe_：營、財、營＋財沒有 staff，也沒有任何同仁姓名');
    ok(C.engViewMe_(R.admin, info).staff.length === 1, 'engViewMe_：管有 staff');
  const infoHv = Object.assign({}, info, { hvList: [{ area: '外觀', name: '招牌與外牆' }] });
  ok(J(C.engViewMe_(R.edit, infoHv).hvList) === J(infoHv.hvList) && J(C.engViewMe_(R.admin, infoHv).hvList) === J(infoHv.hvList), 'engViewMe_：工、管有 hvList（先看點交清單用）');
  ok(!('hvList' in C.engViewMe_(R.ops, infoHv)) && !('hvList' in C.engViewMe_(R.fin, infoHv)) && !('hvList' in C.engViewMe_(R.opsfin || { ops: true, fin: true, edit: false }, infoHv)) && !J([mo, mf]).includes('招牌與外牆'), 'engViewMe_：營、財、營＋財沒有 hvList，也沒有清單裡的字');
  }
  eq(C.engPick_({ a: 1, b: 2 }, ['b', 'c']), { b: 2 }, 'engPick_ 只挑清單內、src 有的鍵');
  const noDelete = SRC.split('\n').filter((l) => /\bdelete\s/.test(l));
  ok(noDelete.length === 0, '裁切不用 delete（黑名單）', noDelete);
}

// ════════════ G 首頁提醒 ════════════
{
  const viewsOf = (roles) => ALL.map((raw) => sb.engViewProject_(roles, raw, TODAY)).filter(Boolean);
  const ops = C.engAlerts_(R.ops, viewsOf(R.ops), TODAY);
  const fin = C.engAlerts_(R.fin, viewsOf(R.fin), TODAY);
  const eng = C.engAlerts_(R.edit, viewsOf(R.edit), TODAY);
  const adm = C.engAlerts_(R.admin, viewsOf(R.admin), TODAY);
  const find = (res, text) => res.items.find((x) => x.text === text);
  const late = find(ops, '示範竹北店：預計 2/6 開幕，比原訂晚 8 天');
  ok(late && late.sub === '圖面定稿晚 3 天、設備進場晚 5 天' && late.level === 'warn' && late.when === 'today' && J(late.params) === J({ id: 'EP-CB' }), 'G 營：開幕延後＋晚在哪幾站', ops.items);
  const od = find(ops, '示範竹北店：開店物料下單 逾期 4 天');
  ok(od && od.sub === '採購部・期限 12/20' && od.level === 'error' && od.when === 'overdue' && od.params.tab === 'todo', 'G 營：逾期待辦（全部部門）', od);
  const wk = find(ops, '營運部 7 天內到期的待辦 2 項');
  ok(wk && wk.level === 'info' && wk.when === 'week' && wk.sub === '最近：示範中壢店・期限 12/27' && J(wk.params) === J({ dept: 'ops' }), 'G 營：營運部 7 天內 2 項（只算營運部的）', wk);
  eq(ops.badge, ops.items.filter((x) => x.level !== 'info').length, 'G badge＝error＋warn 則數');
  eq(ops.badge, 2, 'G 營 badge 2（開幕延後 1＋逾期 1）');
  const opsText = J(ops);
  ok(!/\d{1,3}(,\d{3})+|NT\$|\d{4,}/.test(opsText.replace(/"20\d\d-\d\d-\d\d"/g, '').replace(/EP-[A-Z]+/g, '')) && !['示範水電行', '示範空調工程', '示範木作行', '變更單', '缺失', '示範加盟主'].some((v) => opsText.includes(v)), 'G 營的句子不含金額、廠商、變更單、缺失、加盟主', ops);
  ok(!find(ops, '示範永康店') && !opsText.includes('示範永康店') && !opsText.includes('示範作廢店'), 'G 只算進行中（已開幕、作廢的不列）');
  const w4 = find(fin, '示範竹北店：變更單 04 等加盟主簽回，第 4 天');
  ok(w4 && w4.sub === '加裝一組冷藏展示櫃電源' && w4.params.tab === 'budget', 'G 財：等簽回（tab=budget）', fin.items);
  const ov = find(fin, '示範中壢店：超出原預算 124,000');
  ok(ov && ov.sub === '已請款 80%' && ov.params.tab === 'budget', 'G 財：超出原預算＋已請款 %', ov);
  ok(find(fin, '示範竹北店：超出原預算 86,000').sub === '已請款 39%', 'G 財：竹北超出 86,000、已請款 39%');
  ok(!fin.items.some((x) => /待辦|逾期|開幕/.test(x.text)), 'G 財沒有待辦類、開幕延後', fin.items);
  ok(eng.items.every((x) => !/開幕，比原訂晚|超出原預算/.test(x.text)), 'G 工不收開幕延後與超支（照原型）');
  ok(find(eng, '示範竹北店：變更單 04 等加盟主簽回，第 4 天').params.tab === 'changes', 'G 工：等簽回 tab=changes');
  const d1 = find(eng, '示範中壢店：點交缺失：吧台檯面右側有刮痕');
  ok(d1 && d1.sub === '示範木作行・期限 12/29' && d1.params.tab === 'handover', 'G 工：點交缺失待修', d1);
  ok(find(eng, '示範中壢店：缺失修好了，等你複查：製冰機排水管漏水').sub === '示範水電行・12/23 修好', 'G 工：缺失等複查');
  ok(find(eng, '7 天內到期的待辦 6 項') && find(eng, '7 天內到期的待辦 6 項').sub === '最近：示範中壢店・期限 12/26', 'G 工：7 天內到期 6 項（全部部門）');
  ok(eng.items.every((x) => typeof x.sub === 'string' && x.sub.length > 0) && ops.items.concat(fin.items).every((x) => x.sub), 'G 每一則都帶 sub');
  const order = eng.items.map((x) => x.level);
  ok(J(order) === J(order.slice().sort((a, b) => ({ error: 0, warn: 1, info: 2 }[a] - { error: 0, warn: 1, info: 2 }[b]))), 'G 依 error→warn→info 排');
  // 已簽回未通知廠商
  const cb2 = clone(CB); cb2.changes = clone(CB_CHANGES).concat([chg('EC-CB-5', '05', 9000, 'signed', { title: '加一組插座', signed_on: '2026-12-23', signed_files: ['F5'] })]);
  const e2 = C.engAlerts_(R.edit, [sb.engViewProject_(R.edit, cb2, TODAY)], TODAY);
  ok(find(e2, '示範竹北店：變更單 05 已簽回，還沒通知廠商') && find(e2, '示範竹北店：變更單 05 已簽回，還沒通知廠商').sub === '加一組插座', 'G 工：已簽回未通知廠商');
  const f2 = C.engAlerts_(R.fin, [sb.engViewProject_(R.fin, cb2, TODAY)], TODAY);
  ok(!f2.items.some((x) => x.text.includes('還沒通知廠商')), 'G 財不收「還沒通知廠商」');
  // 聯集去重
  const texts = adm.items.map((x) => x.text + '|' + x.sub);
  ok(texts.length === new Set(texts).size, 'G 管（三種都有）各類聯集、同一句去重');
  ok(find(adm, '示範竹北店：預計 2/6 開幕，比原訂晚 8 天') && find(adm, '示範中壢店：超出原預算 124,000') && find(adm, '示範中壢店：點交缺失：吧台檯面右側有刮痕'), 'G 管＝工＋營＋財三類都有');
  ok(find(adm, '示範竹北店：變更單 04 等加盟主簽回，第 4 天').params.tab === 'changes', 'G 有工時等簽回連到 changes');
  ok(C.engAlerts_({}, [], TODAY) === null, 'G 沒權限 → null');
}

// ════════════ 自由文字防漏 ════════════
{
  const ctx = LEAK_CB;
  const PASS = [
    '加盟主要求改吧台位置（變更單 01）', '排煙風管改道（變更單 03），等材料到', '預計 2/6 開幕', '比原訂晚 8 天', '延 3 天',
    '冷凍櫃 2 台先到', '第 3 期工程', '變更單 03 簽回後再排', '12/29-1/17 之間進場', '2027-01-17 點交', '2027年1月開幕', '2027 年底前',
    '2027/1/17 前完成', 'POS 與外送平台開通', '水電圖送審', '示範竹北店', '教育訓練 3 梯次、每梯 12 人', '100% 完成', '下午 2:30 驗收',
    '變更單 03、04、05 一起處理', '以防萬一先備料', '千萬不要先封板', '冷凍櫃 200kg 要兩人搬', '03 04 05 06 號櫃位', '1F 與 B1 都要清', '第 12 項到第 14 項', '補 3 塊磁磚', '換 2 塊層板',
    '2027/01/17 點交', '2027/01/17', '12/29', '拾起來放好', '萬一缺料先備料', '拾級而上的階梯', '階梯拾級而上'
  ];
  PASS.forEach((t) => isOk(C.engTextLeak_(t, ctx), '不該擋：' + t));
  const BLOCK = [
    ['多花 38,000', 'amount'], ['追加 5萬', 'amount'], ['NT$52000', 'amount'], ['$ 1200 押金', 'amount'], ['300 元', 'amount'],
    ['38，000', 'amount'], ['報價 52000', 'amount'], ['大概三萬', 'amount'], ['5k 以內', 'amount'], ['兩千就好', 'amount'], ['3.8萬', 'amount'],
    ['請聯絡 0900-000-001', 'phone'], ['0900000001', 'phone'], ['02 2345 6789', 'phone'], ['０９００-０００-００１', 'phone'], ['+886 900 000 001', 'phone'],
    ['0900.123.987', 'phone'], ['0900/123/987', 'phone'], ['(03)5551234', 'phone'], ['(03) 555-1234', 'phone'], ['(03)555 1234', 'phone'],
    ['拾萬元', 'amount'], ['壹拾萬', 'amount'], ['伍仟元', 'amount'], ['貳佰萬', 'amount'],
    ['示範加盟主甲要求延後', 'owner'], ['示範 加盟主甲 說', 'owner'], ['等示範水電行報價', 'vendor'], ['示範空調工程來不及', 'vendor']
  ];
  BLOCK.forEach(([t, hit]) => { const r = C.engTextLeak_(t, ctx); ok(r.ok === false && r.error === 'ops_text_leak' && r.hit === hit && r.message === '這一句營運部看得到，不能寫金額、電話、加盟主姓名或廠商名', '該擋（' + hit + '）：' + t, r); });
  ok(PASS.length >= 12 && BLOCK.length >= 8, `防漏測試句數：不該擋 ${PASS.length}、該擋 ${BLOCK.length}`);
  // 財可見文字（修正單 2）：只擋加盟主與電話，金額不擋
  ['加裝一組冷藏展示櫃電源', '示範水電行', '第一期 1,120,000', '38000', '2026-12-10 第一期', '請款 12000000', 'NT$52,000'].forEach((t) => isOk(C.engFinTextLeak_(t, { owners: ['示範加盟主甲'] }), '財不該擋：' + t));
  ['2027/01/17', '2027-01-17', '12/29', '03 04 05 06 號櫃位', '2027/01/17 點交', '拾起', '萬一'].forEach((t) => isOk(C.engFinTextLeak_(t, { owners: ['示範加盟主甲'] }), '財不該擋（日期、櫃位號）：' + t));
  [['示範加盟主甲同意', 'owner'], ['聯絡 0900-000-001', 'phone'], ['02-2345-6789', 'phone'], ['0900.123.987', 'phone'], ['0900/123/987', 'phone'], ['(03)5551234', 'phone'], ['(03) 555-1234', 'phone']].forEach(([t, hit]) => {
    const r = C.engFinTextLeak_(t, { owners: ['示範加盟主甲'] });
    ok(r.ok === false && r.error === 'fin_text_leak' && r.hit === hit, '財該擋（' + hit + '）：' + t, r);
  });
  // 反向檢查（修正單 1b、2）
  const raw = clone(CB);
  raw.todos = raw.todos.concat([{ id: 'ET-X', text: '等示範鐵件行來量', state: '' }]);
  raw.stations[4].why = '示範鐵件行缺料';
  const rv = C.engReverseLeak_('示範鐵件行', C.engOpsTexts_(raw), 'ops_text_leak');
  ok(rv.ok === false && rv.error === 'ops_text_leak' && rv.hits.length === 2 && rv.hits[0].label === '待辦「等示範鐵件行來量」' && rv.hits[1].label === '點交的延後原因' && rv.message.includes('營運部看得到'), '反向：新廠商名出現在待辦與延後原因 → 回命中哪兩段', rv);
  isOk(C.engReverseLeak_('示範木工坊', C.engOpsTexts_(raw), 'ops_text_leak'), '反向：沒出現 → ok');
  isOk(C.engReverseLeak_('甲', C.engOpsTexts_(raw), 'ops_text_leak'), '反向：名字不到 2 字不比');
  const raw2 = clone(CB); raw2.bills = [bill('EB-Y', 1000, { note: '示範加盟主戊 付款' })];
  const rf = C.engReverseLeak_('示範加盟主戊', C.engFinTexts_(raw2), 'fin_text_leak');
  ok(rf.ok === false && rf.error === 'fin_text_leak' && rf.hits[0].kind === 'bill_note' && rf.hits[0].label === '已請款 12/10 的備註', '反向：改加盟主姓名時掃財看得到的字（請款備註）', rf);
  const rs = C.engReverseLeak_('示範加盟主戊', C.engOpsTexts_(Object.assign(clone(CB), { project: Object.assign({}, CB.project, { store_name: '示範加盟主戊的店' }) })), 'ops_text_leak');
  ok(rs.ok === false && rs.hits[0].kind === 'store', '反向：店名也掃');
  ok(C.engOpsTexts_(raw).every((x) => x.kind !== 'todo' || x.id !== 'ET-CB-16'), '反向：作廢的待辦不掃');
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
