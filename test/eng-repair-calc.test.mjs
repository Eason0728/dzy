// node test/eng-repair-calc.test.mjs —— 工程部門第二批：廠商統計與首頁提醒的算例（apps-script/platform/EngRepair.gs；docs/eng/spec-batch2.md 4.4 A1～A10、4.6 T6；A9、A10 是 2F 修正包加的）
// 純函式測試：engRepairStats_（派工次數、完工天數、平均）、engRepairDays_、engRepairAlertItems_。數字照規格，不調整。
// ⚠ dzy 是公開 repo：全部假資料（示範水電行、示範竹北店）。
'use strict';

import { buildWorld } from './eng-world.mjs';

let passed = 0, failed = 0;
const J = (x) => JSON.stringify(x);
function ok(cond, label, extra) {
  if (cond) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + J(extra).slice(0, 1800) : '')); }
}
const eq = (got, want, label) => ok(J(got) === J(want), label, { got, want });

const sb = buildWorld().sb;
const V_A = 'EW-MJ8Z00-0001', V_B = 'EW-MJ8Z00-0002', V_C = 'EW-MJ8Z00-0003';

// 一張單＋它的事件。steps＝[[from,to,on,vendor?,text?]]；repair 的 vendor_id＝結案或目前的廠商
let evSeq = 0;
function mk(id, state, vendor, steps, extra) {
  const repair = Object.assign({ id, state, vendor_id: vendor || '', purged: '', site: 'U:demo-zb', title: '示範報修', reported_on: '2026-11-15' }, extra || {});
  const events = steps.map(([from, to, on, v]) => ({ id: 'EN-' + (++evSeq), type: 'repair_step', parent_id: id, on, from_state: from, to_state: to, vendor_id: v || '', state: 'active', purged: '' }));
  return { repair, events };
}
const flat = (list) => ({ repairs: list.map((x) => x.repair), events: [].concat(...list.map((x) => x.events)) });
const norm = (m) => J(m);

// A1：派 12/1、完工 12/5、結案 12/6 → 4 天
const a1 = mk('ER-A1', 'closed', V_A, [['wait', 'sent', '2026-12-01', V_A], ['sent', 'doing', '2026-12-01'], ['doing', 'check', '2026-12-05'], ['check', 'closed', '2026-12-06']]);
eq(sb.engRepairDays_(a1.repair, a1.events), 4, 'A1：派 12/1、完工 12/5、結案 12/6 → 4 天（結案日不算）');
// A2：派 12/1、當天完工 → 0 天
const a2 = mk('ER-A2', 'closed', V_A, [['wait', 'sent', '2026-12-01', V_A], ['sent', 'doing', '2026-12-01'], ['doing', 'check', '2026-12-01'], ['check', 'closed', '2026-12-02']]);
eq(sb.engRepairDays_(a2.repair, a2.events), 0, 'A2：派 12/1、當天完工 → 0 天');
// A3：派 12/1 給甲、12/2 退回待處理、12/3 派給乙、12/10 完工、結案
const a3 = mk('ER-A3', 'closed', V_B, [['wait', 'sent', '2026-12-01', V_A], ['sent', 'wait', '2026-12-02'], ['wait', 'sent', '2026-12-03', V_B], ['sent', 'doing', '2026-12-03'], ['doing', 'check', '2026-12-10'], ['check', 'closed', '2026-12-11']]);
eq(sb.engRepairDays_(a3.repair, a3.events), 7, 'A3：乙 7 天（從最後一次派工 12/3 算到 12/10）');
{
  const s = sb.engRepairStats_(...Object.values(flat([a3])));
  ok(s[V_B].dispatchN === 1 && s[V_B].doneN === 1 && s[V_B].avgDays === 7 && s[V_A].dispatchN === 1 && s[V_A].doneN === 0 && s[V_A].avgDays === null, 'A3：乙 dispatchN+1、doneN+1、平均 7；甲 dispatchN+1、不進平均（avgDays＝null）', s);
}
// A4：派 12/1、完工 12/4、12/5 退回處理中、完工 12/9、結案 → 8 天
const a4 = mk('ER-A4', 'closed', V_A, [['wait', 'sent', '2026-12-01', V_A], ['sent', 'doing', '2026-12-01'], ['doing', 'check', '2026-12-04'], ['check', 'doing', '2026-12-05'], ['doing', 'check', '2026-12-09'], ['check', 'closed', '2026-12-10']]);
eq(sb.engRepairDays_(a4.repair, a4.events), 8, 'A4：完工後退回重修、再完工 12/9 → 8 天（用最後一次完工）');
// A5：派 11/20、還在處理中
const a5 = mk('ER-A5', 'doing', V_A, [['wait', 'sent', '2026-11-20', V_A], ['sent', 'doing', '2026-11-20']]);
eq(sb.engRepairDays_(a5.repair, a5.events), null, 'A5：還在處理中的單沒有完工天數');
{
  const s = sb.engRepairStats_(...Object.values(flat([a5])));
  ok(s[V_A].dispatchN === 1 && s[V_A].openN === 1 && s[V_A].doneN === 0 && s[V_A].avgDays === null && s[V_A].lastSentOn === '2026-11-20', 'A5：不進平均、openN 1、dispatchN 1', s);
}
// A6：示範水電行有 A1、A2、A4 → 4、0、8 → dispatchN 3、doneN 3、avgDays 4.0；加 A5 則 dispatchN 4
{
  const s = sb.engRepairStats_(...Object.values(flat([a1, a2, a4])));
  ok(s[V_A].dispatchN === 3 && s[V_A].doneN === 3 && s[V_A].avgDays === 4 && s[V_A].openN === 0, 'A6：A1、A2、A4 → 派工 3、完工 3、平均 4.0', s);
  const s2 = sb.engRepairStats_(...Object.values(flat([a1, a2, a4, a5])));
  ok(s2[V_A].dispatchN === 4 && s2[V_A].doneN === 3 && s2[V_A].avgDays === 4 && s2[V_A].openN === 1, 'A6：加上 A5 → 派工 4、完工仍 3、平均仍 4.0、處理中 1', s2);
  ok(J(s2[V_A].avgDays) === '4' && sb.engRound1_(4) === 4, 'A6：平均顯示成 4.0（數字 4，前端補小數一位）');
}
// A7：天數 1、1、2 → 1.3；2、2、1 → 1.7；1、2 → 1.5（各自用 A 廠商，只改完工日）
{
  const make = (days) => flat(days.map((d, i) => {
    const on = '2026-12-01', end = sb.engAddDays_(on, d);
    return mk('ER-A7-' + days.join('') + '-' + i, 'closed', V_C, [['wait', 'sent', on, V_C], ['sent', 'doing', on], ['doing', 'check', end], ['check', 'closed', end]]);
  }));
  const avg = (days) => { const f = make(days); return sb.engRepairStats_(f.repairs, f.events)[V_C].avgDays; };
  eq([avg([1, 1, 2]), avg([2, 2, 1]), avg([1, 2])], [1.3, 1.7, 1.5], 'A7：平均四捨五入到小數一位（1、1、2→1.3；2、2、1→1.7；1、2→1.5）');
}
// A8：派 12/1 完工 12/3 但 check 時作廢 → 不算任何次數
{
  const a8 = mk('ER-A8', 'void', V_A, [['wait', 'sent', '2026-12-01', V_A], ['sent', 'doing', '2026-12-01'], ['doing', 'check', '2026-12-03'], ['check', 'void', '2026-12-04']]);
  const s = sb.engRepairStats_(...Object.values(flat([a8])));
  ok(J(s) === '{}', 'A8：完工待確認時作廢的單，不算任何廠商的任何次數（派工、完工、處理中都不算）', s);
  const s2 = sb.engRepairStats_(...Object.values(flat([a1, a8])));
  ok(s2[V_A].dispatchN === 1 && s2[V_A].doneN === 1, 'A8：混在一起時作廢的那張不影響別張', s2);
}
// A9（規格 4.4 的「派工後退回已派廠商」算例）：12/1 派、12/2 處理中、12/8 退回已派廠商、12/8 處理中、12/10 完工、結案 → 9 天
// （起算日只認「待處理→已派廠商」那一筆；處理中退回已派廠商那筆 to 也是 sent，但不重算起點）
const a9 = mk('ER-A9', 'closed', V_A, [['wait', 'sent', '2026-12-01', V_A], ['sent', 'doing', '2026-12-02'], ['doing', 'sent', '2026-12-08'], ['sent', 'doing', '2026-12-08'], ['doing', 'check', '2026-12-10'], ['check', 'closed', '2026-12-11']]);
eq(sb.engRepairDays_(a9.repair, a9.events), 9, 'A9：12/1 派、12/8 退回已派廠商、12/10 完工 → 9 天（12/1 到 12/10；不從退回那天 12/8 算）');
{
  const s = sb.engRepairStats_(...Object.values(flat([a9])))[V_A];
  ok(s.dispatchN === 1 && s.doneN === 1 && s.avgDays === 9 && s.lastSentOn === '2026-12-01', 'A9：統計 dispatchN 1、doneN 1、avgDays 9（退回那筆沒有廠商，不影響 lastSentOn）', s);
}
// A10（舊資料防線）：12/2 派、12/3 處理中、12/20 退回已派廠商、補登 12/5 完工、12/6 結案 → 3 天（12/2 到 12/5；新資料已擋不下這種補登，這裡只驗純函式）
const a10 = mk('ER-A10', 'closed', V_A, [['wait', 'sent', '2026-12-02', V_A], ['sent', 'doing', '2026-12-03'], ['doing', 'sent', '2026-12-20'], ['sent', 'check', '2026-12-05'], ['check', 'closed', '2026-12-06']]);
eq(sb.engRepairDays_(a10.repair, a10.events), 3, 'A10：補登較早完工日 → 3 天（不再算成負數）');
// 跳站（待處理直接到完工）：跳站寫的那筆是 wait→sent，也算起點。12/1 跳站派＋完工 12/4 → 3 天
{
  const jump = mk('ER-J', 'closed', V_B, [['wait', 'sent', '2026-12-01', V_B], ['sent', 'doing', '2026-12-01'], ['doing', 'check', '2026-12-04'], ['check', 'closed', '2026-12-05']]);
  eq(sb.engRepairDays_(jump.repair, jump.events), 3, '跳站：wait→sent 12/1、完工 12/4 → 3 天');
}
// 日期非法、或完工早於派工（舊資料）的單：不計入平均、不拋例外，其他單照算
{
  const badDate = mk('ER-BD', 'closed', V_C, [['wait', 'sent', '2026-12-01', V_C], ['sent', 'doing', '2026-12-01'], ['doing', 'check', '2026-13-45'], ['check', 'closed', '2026-12-05']]);
  const emptyDate = mk('ER-ED', 'closed', V_C, [['wait', 'sent', '', V_C], ['sent', 'doing', ''], ['doing', 'check', ''], ['check', 'closed', '']]);
  const neg = mk('ER-NG', 'closed', V_C, [['wait', 'sent', '2026-12-10', V_C], ['sent', 'doing', '2026-12-10'], ['doing', 'check', '2026-12-05'], ['check', 'closed', '2026-12-11']]);
  const good = mk('ER-GD', 'closed', V_C, [['wait', 'sent', '2026-12-01', V_C], ['sent', 'doing', '2026-12-01'], ['doing', 'check', '2026-12-03'], ['check', 'closed', '2026-12-04']]);
  eq([sb.engRepairDays_(badDate.repair, badDate.events), sb.engRepairDays_(emptyDate.repair, emptyDate.events), sb.engRepairDays_(neg.repair, neg.events)], [null, null, null], '[非法] 日期不合法（13 月 45 日、空白）、完工早於派工 → engRepairDays_ 回 null（不是負數）');
  let s = null, threw = null;
  try { s = sb.engRepairStats_(...Object.values(flat([badDate, emptyDate, neg, good])))[V_C]; } catch (e) { threw = e; }
  ok(!threw && s && s.dispatchN === 4 && s.doneN === 1 && s.avgDays === 2 && s.openN === 0, '[非法] 統計不丟例外：壞資料的單不進 doneN／平均，好的那張 2 天照算', { threw: String(threw), s });
}
// 其他邊界：被清掉的單不算；事件被作廢不算；結案單缺事件不進平均
{
  const gone = mk('ER-G', 'closed', V_A, [['wait', 'sent', '2026-12-01', V_A], ['sent', 'doing', '2026-12-01'], ['doing', 'check', '2026-12-02'], ['check', 'closed', '2026-12-03']], { purged: 'FB-TEST00-0000' });
  eq(J(sb.engRepairStats_(...Object.values(flat([gone])))), '{}', '[邊界] 被清測試資料的單不算');
  const noEv = mk('ER-N', 'closed', V_A, []);
  const s = sb.engRepairStats_(...Object.values(flat([noEv, a1])));
  ok(s[V_A].doneN === 1 && s[V_A].avgDays === 4, '[邊界] 結案單缺站點事件（資料不完整）→ 不進平均、不拋錯', s);
  const voidEv = mk('ER-V', 'closed', V_A, [['wait', 'sent', '2026-12-01', V_A], ['sent', 'doing', '2026-12-01'], ['doing', 'check', '2026-12-09'], ['check', 'closed', '2026-12-10']]);
  voidEv.events[2].state = 'void';
  eq(sb.engRepairDays_(voidEv.repair, voidEv.events.filter((e) => e.state !== 'void')), null, '[邊界] （前置）事件作廢＝缺完工事件');
  eq(J(sb.engRepairStats_(...Object.values(flat([voidEv])))[V_A]), J({ dispatchN: 1, doneN: 0, avgDays: null, openN: 0, lastSentOn: '2026-12-01' }), '[邊界] 作廢的事件不算：完工事件作廢 → 不進平均');
  eq(sb.engRepairStats_([], []), {}, '[邊界] 空資料 → {}');
  eq(sb.engRepairStats_(undefined, undefined), {}, '[邊界] undefined → {}（不拋錯）');
  // 同一張派兩次給同一家只算 1 張
  const twice = mk('ER-T', 'doing', V_A, [['wait', 'sent', '2026-12-01', V_A], ['sent', 'wait', '2026-12-02'], ['wait', 'sent', '2026-12-04', V_A], ['sent', 'doing', '2026-12-04']]);
  const st = sb.engRepairStats_(...Object.values(flat([twice])))[V_A];
  ok(st.dispatchN === 1 && st.lastSentOn === '2026-12-04', '[邊界] 同一張單派給同一家兩次，dispatchN 只算 1；最近派工日取較晚那次', st);
}

// ── T6：首頁提醒 ──
{
  const rows = [
    { id: 'ER-W', store: '示範竹北店', title: '冷藏櫃不冷', state: 'wait', urgent: '', reportedOn: '2026-12-20', sentOn: '', vendorName: '' },
    { id: 'ER-S', store: '示範竹北店', title: '排煙馬達異音', state: 'sent', urgent: '', reportedOn: '2026-12-10', sentOn: '2026-12-16', vendorName: '示範水電行' }
  ];
  const r = sb.engRepairAlertItems_(rows, '2026-12-24', 7);
  ok(r.items.some((x) => x.text === '示範竹北店：冷藏櫃不冷 還沒派廠商（第 4 天）' && x.level === 'warn' && x.view === 'tickets' && x.params.id === 'ER-W'), 'T6：待處理、報修日 12/20、今天 12/24 → 「…還沒派廠商（第 4 天）」', r);
  ok(r.items.some((x) => x.text === '示範竹北店：排煙馬達異音 派給示範水電行 8 天還沒修好' && x.level === 'warn' && x.params.id === 'ER-S'), 'T6：設定 7 天，派工日 12/16、今天 12/24 → 「派給示範水電行 8 天還沒修好」', r);
  eq(r.badge, 2, 'T6：badge＝兩則（error＋warn）');
  // 剛好 7 天不提醒、8 天才提醒（> 設定天數）
  const edge = (sentOn) => sb.engRepairAlertItems_([{ id: 'ER-E', store: '示範竹北店', title: 't', state: 'doing', urgent: '', reportedOn: '2026-12-01', sentOn, vendorName: '示範水電行' }], '2026-12-24', 7).items.length;
  eq([edge('2026-12-17'), edge('2026-12-16')], [0, 1], 'T6：派出去剛好 7 天（12/17→12/24）不提醒、8 天才提醒（> 設定天數）');
  eq(sb.engRepairAlertItems_([{ id: 'ER-E', store: '店', title: 't', state: 'doing', urgent: '', reportedOn: '2026-12-01', sentOn: '2026-12-16', vendorName: 'x' }], '2026-12-24', 10).items.length, 0, 'T6：設定改成 10 天 → 8 天不提醒');
  // 影響營業＝error、排在前面；等確認＝warn；第 N 天最少 1
  const rows2 = [
    { id: 'ER-1', store: '示範竹北店', title: '一般', state: 'wait', urgent: '', reportedOn: '2026-12-24', sentOn: '', vendorName: '' },
    { id: 'ER-2', store: '示範竹北店', title: '急', state: 'wait', urgent: '1', reportedOn: '2026-12-22', sentOn: '', vendorName: '' },
    { id: 'ER-3', store: '示範新豐店', title: '修好了', state: 'check', urgent: '', reportedOn: '2026-12-10', sentOn: '2026-12-11', checkOn: '2026-12-23', vendorName: '示範水電行' },
    { id: 'ER-4', store: '示範新豐店', title: '已結案', state: 'closed', urgent: '', reportedOn: '2026-12-01', sentOn: '2026-12-02', vendorName: '示範水電行' }
  ];
  const r2 = sb.engRepairAlertItems_(rows2, '2026-12-24', 7);
  ok(r2.items[0].level === 'error' && r2.items[0].text === '示範竹北店：急 還沒派廠商（第 2 天）' && r2.items[0].sub === '影響營業・12/22 報修', 'T6：影響營業的待處理排第一、error、sub 帶「影響營業・M/D 報修」', r2.items[0]);
  ok(r2.items[1].text === '示範新豐店：修好了 完工了，等你確認' || r2.items[1].text.indexOf('第 1 天') !== -1, 'T6：warn 排在 error 後面', r2.items.map((x) => x.text));
  ok(r2.items.some((x) => x.text === '示範竹北店：一般 還沒派廠商（第 1 天）'), 'T6：報修日就是今天 → 第 1 天（最少 1）', r2.items);
  ok(r2.items.some((x) => x.text === '示範新豐店：修好了 完工了，等你確認' && x.level === 'warn') && !r2.items.some((x) => /已結案/.test(x.text)), 'T6：完工待確認每張 warn；已結案不出現', r2.items);
  eq(r2.badge, 3, 'T6：badge＝3（結案不算）');
  eq(sb.engRepairAlertItems_([], '2026-12-24', 7), { badge: 0, items: [] }, 'T6：沒有報修 → badge 0、空');
}

console.log('\n通過 ' + passed + ' / 失敗 ' + failed + '（共 ' + (passed + failed) + '）');
process.exit(failed ? 1 : 0);
