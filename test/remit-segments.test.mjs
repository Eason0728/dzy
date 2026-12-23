// node test/remit-segments.test.mjs —— 匯款清單「依付款日分段」與「摘要四格」的算法（2026-12-23 改外觀；純函式，只用前端已拿到的列算）
// 重點：三段（已過付款日／本週／之後）＋沒有付款日＋已匯款，每一列剛好落在一段 → 筆數相加＝清單總筆數、合計相加＝原本的合計（totalOf）；
//       「本週」＝台北時間的週一到週日，週日 23:59 與週一 00:00 要切在對的地方；沒有付款日的列另一段。
'use strict';

import { segmentRows, segmentOf, remitKpis, weekRange, addDays, daysBetween, taipeiToday, totalOf, hasPayDate, isOverdue, isThisWeek, overdueDays, matchRow, SEG_ORDER } from '../modules/remit/lib.js';

let passed = 0, failed = 0;
function ok(c, label, extra) { if (c) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); } }

// 假資料：今天＝2026-12-23（週三）；本週＝12/21（一）～12/27（日）
const TODAY = '2026-12-23';
const r = (id, type, date, amount, extra) => Object.assign({ id, type, date, amount, state: 'pending', unit: 'u1' }, extra || {});
const ROWS = [
  r('A1', 'unitpay', '2026-12-20', 6800),                          // 已過付款日（上週日）
  r('A2', 'manual', '2026-12-22', 1234, { extra: true }),          // 已過付款日（本週一）
  r('B1', 'unitpay', '2026-12-23', 100),                           // 今天：算本週（不算過期）
  r('B2', 'recur', '2026-12-27', 5678, { extra: true }),           // 本週最後一天（週日）
  r('B3', 'unitpay', '2026-12-25', 4200),
  r('C1', 'unitpay', '2026-12-28', 3333),                          // 下週一：之後
  r('C2', 'recur', '2027-01-05', 2222, { extra: true }),
  r('D1', 'advance', '2026-12-18', 560),                           // 個人代墊：日期是支出日，沒有付款日
  r('D2', 'travel', '2026-12-30', 1380),                           // 差旅：出差日（未來也不算付款日）
  r('D3', 'unitpay', '', 999),                                     // 單位請款但沒填付款日
  r('E1', 'recur', '2026-12-24', null, { extra: true, need_amount: true }),   // 待填金額：算 0 元、仍算筆數
  r('P1', 'unitpay', '2026-12-05', 7777, { state: 'paid' }),
  r('P2', 'manual', '2026-12-06', 888, { extra: true, state: 'paid' })
];

// ── 週的算法（台北時間）──
ok(weekRange('2026-12-23').start === '2026-12-21' && weekRange('2026-12-23').end === '2026-12-27', '週三 → 本週 12/21（一）～12/27（日）');
ok(weekRange('2026-12-21').start === '2026-12-21' && weekRange('2026-12-27').start === '2026-12-21' && weekRange('2026-12-27').end === '2026-12-27', '週一、週日都落在同一週');
ok(weekRange('2026-12-28').start === '2026-12-28' && weekRange('2027-01-03').end === '2027-01-03', '跨月跨年：12/28（一）～1/3（日）');
ok(addDays('2026-12-31', 1) === '2027-01-01' && addDays('2027-03-01', -1) === '2027-02-28' && daysBetween('2026-12-20', '2026-12-23') === 3, '加減天數、相差天數');
// 台北時間的邊界：UTC 週日 15:59 ＝台北週日 23:59（還是本週）；UTC 週日 16:00 ＝台北週一 00:00（下一週）
const sun2359 = Date.UTC(2026, 11, 27, 15, 59, 0);   // 台北 2026-12-27 23:59
const mon0000 = Date.UTC(2026, 11, 27, 16, 0, 0);    // 台北 2026-12-28 00:00
ok(taipeiToday(sun2359) === '2026-12-27' && taipeiToday(mon0000) === '2026-12-28', 'taipeiToday：週日 23:59 與週一 00:00 差一天');
const rowsB = [r('X1', 'unitpay', '2026-12-27', 10), r('X2', 'unitpay', '2026-12-28', 20), r('X3', 'unitpay', '2027-01-03', 40)];
let segs = segmentRows(rowsB, taipeiToday(sun2359));   // 週日 23:59：X1 是今天（本週）；X2、X3 在之後
ok(segs.map((s) => s.key + ':' + s.rows.map((x) => x.id).join('+')).join('|') === 'week:X1|later:X2+X3', '週日 23:59：12/27 在本週，12/28 起算之後', segs.map((s) => s.key));
segs = segmentRows(rowsB, taipeiToday(mon0000));       // 週一 00:00：X1 已過；X2、X3 同在新的一週（12/28～1/3）
ok(segs.map((s) => s.key + ':' + s.rows.map((x) => x.id).join('+')).join('|') === 'overdue:X1|week:X2+X3', '週一 00:00：12/27 變已過付款日，12/28～1/3 是新的一週', segs.map((s) => s.key));

// ── 分段 ──
segs = segmentRows(ROWS, TODAY);
const keys = segs.map((s) => s.key);
ok(keys.join() === 'overdue,week,later,nodate,paid' && keys.every((k) => SEG_ORDER.indexOf(k) !== -1), '段落順序：已過付款日、本週、之後、沒有付款日、已匯款', keys);
const ids = (k) => segs.find((s) => s.key === k).rows.map((x) => x.id).join();
ok(ids('overdue') === 'A1,A2', '已過付款日：付款日早於今天（單位請款、手動款）', ids('overdue'));
ok(ids('week') === 'B1,B2,B3,E1', '本週：今天到週日（含今天、含週日；待填金額的例行款也在）', ids('week'));
ok(ids('later') === 'C1,C2', '之後：下週一以後', ids('later'));
ok(ids('nodate') === 'D1,D2,D3', '沒有付款日：個人代墊、差旅（日期是支出日／出差日）、單位請款沒填付款日', ids('nodate'));
ok(ids('paid') === 'P1,P2', '已匯款：自成一段', ids('paid'));
ok(segs.reduce((n, s) => n + s.n, 0) === ROWS.length && segs.every((s) => s.n === s.rows.length), '各段筆數相加＝清單總筆數（每一列剛好在一段）', segs.map((s) => s.n));
ok(segs.reduce((t, s) => t + s.total, 0) === totalOf(ROWS) && totalOf(ROWS) === 6800 + 1234 + 100 + 5678 + 4200 + 3333 + 2222 + 560 + 1380 + 999 + 7777 + 888, '各段合計相加＝原本的合計（totalOf：待填金額算 0）', segs.map((s) => s.total));
ok(segs.find((s) => s.key === 'week').total === 100 + 5678 + 4200 && segs.find((s) => s.key === 'overdue').total === 8034, '本週合計 9,978（待填金額 0）、已過付款日合計 8,034');
// 只看待出帳：段落只有四種，合計＝待出帳合計
const pend = ROWS.filter((x) => x.state === 'pending');
const ps = segmentRows(pend, TODAY);
ok(ps.every((s) => s.key !== 'paid') && ps.reduce((n, s) => n + s.n, 0) === pend.length && ps.reduce((t, s) => t + s.total, 0) === totalOf(pend), '待出帳分頁：段落不含已匯款，筆數與合計相加＝待出帳的', ps.map((s) => s.key));
ok(segmentRows([], TODAY).length === 0 && segmentRows(null, TODAY).length === 0, '沒有列 → 沒有段落');
ok(segmentOf(r('Z', 'unitpay', '2026-12-23', 1), TODAY) === 'week' && segmentOf(r('Z', 'unitpay', '2026-12-22', 1), TODAY) === 'overdue', '今天不算過期、昨天算');
ok(segmentOf(r('Z', 'unitpay', '2026-12-30', 1, { state: 'paid' }), TODAY) === 'paid', '已匯款不看日期，一律在已匯款段');

// ── 判斷函式 ──
ok(hasPayDate(r('Z', 'unitpay', '2026-12-30', 1)) && hasPayDate(r('Z', 'recur', '2026-12-30', 1, { extra: true })) && !hasPayDate(r('Z', 'advance', '2026-12-30', 1)) && !hasPayDate(r('Z', 'unitpay', '', 1)), 'hasPayDate：只有單位請款與例行／手動款有付款日，且日期格式要對');
ok(isOverdue(ROWS[0], TODAY) && !isOverdue(ROWS[2], TODAY) && !isOverdue(ROWS[7], TODAY) && !isOverdue(ROWS[11], TODAY), 'isOverdue：待出帳＋有付款日＋早於今天；代墊、已匯款不算');
ok(isThisWeek(ROWS[2], TODAY) && isThisWeek(ROWS[3], TODAY) && !isThisWeek(ROWS[5], TODAY) && !isThisWeek(ROWS[0], TODAY), 'isThisWeek：今天～週日');
ok(overdueDays(ROWS[0], TODAY) === 3 && overdueDays(ROWS[1], TODAY) === 1 && overdueDays(ROWS[2], TODAY) === 0, '過 N 天：12/20 → 3 天、12/22 → 1 天、今天 → 0');

// ── 摘要四格（待出帳、已過付款日、本週要付、已匯款）──
const k = remitKpis(ROWS, TODAY);
ok(k.pending.n === 11 && k.pending.total === totalOf(pend), '待出帳：11 筆、合計＝待出帳列的合計', k.pending);
ok(k.overdue.n === 2 && k.overdue.total === 8034, '已過付款日：2 筆 8,034', k.overdue);
ok(k.week.n === 4 && k.week.total === 9978, '本週要付：4 筆 9,978（含今天、含週日、待填金額算 0）', k.week);
ok(k.paid.n === 2 && k.paid.total === 8665, '已匯款：2 筆 8,665', k.paid);
ok(remitKpis([], TODAY).pending.n === 0 && remitKpis(null, TODAY).week.total === 0, '沒有列 → 四格都是 0');
// 範圍：呼叫端只丟「目前單位」的列，別的單位的不會混進來（remitKpis 只算傳進來的）
ok(remitKpis(ROWS.filter((x) => x.id === 'A1'), TODAY).pending.total === 6800, '只傳一列 → 只算那一列');

// ── 搜尋 ──
ok(matchRow({ payee: '範例水電行', desc: '冷氣維修', amount: 6800 }, '水電') && matchRow({ payee: 'x', desc: 'y', amount: 6800 }, '6,800') && matchRow({ payee: 'x', desc: 'y', amount: 6800 }, '6800') && !matchRow({ payee: 'x', desc: 'y', amount: 6800 }, '電費') && matchRow({ payee: 'x' }, ''), 'matchRow：對象、說明、金額（有沒有逗號都找得到）；空白＝全部');

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
