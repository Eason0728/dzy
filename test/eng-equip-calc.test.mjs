// node test/eng-equip-calc.test.mjs —— 工程部門第四批：設備與保養的算例（apps-script/platform/EngEquip.gs；docs/eng/spec-batch2.md 4.5 N1～N8、4.6 T1～T4）
// 純函式測試：engNextDue_、engMaintPlan_、engMaintVoidPlan_、engEquipCycle_、engEquipDueInfo_、engEquipAlertItems_；數字照規格，不調整。
// 另證明：日期運算不受主機時區影響（用不同 TZ 各跑一次）、「台灣今天」在台灣 23:59／00:00 的換日。
// ⚠ dzy 是公開 repo：全部假資料（示範竹北店、消防設備、滅火器）。
'use strict';

import { buildWorld } from './eng-world.mjs';

let passed = 0, failed = 0;
const J = (x) => JSON.stringify(x);
function ok(cond, label, extra) {
  if (cond) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + J(extra).slice(0, 1800) : '')); }
}
const eq = (got, want, label) => ok(J(got) === J(want), label, { got, want });

const w = buildWorld();
const sb = w.sb;
const nd = (on, cy, ov) => sb.engNextDue_(on, cy, ov);
const date = (on, cy, ov) => { const r = nd(on, cy, ov); return r.ok ? r.date : r.error + '/' + r.field; };

// ════════════════════════════════════════════════════════════════════
// 4.5 下次保養日 N1～N8
// ════════════════════════════════════════════════════════════════════
eq(date('2026-08-31', 6), '2027-02-28', 'N1：on 2026-08-31、週期 6 → 2027-02-28（月底）');
eq(date('2027-08-31', 6), '2028-02-29', 'N2：on 2027-08-31、週期 6 → 2028-02-29（閏年）');
eq(date('2028-02-29', 12), '2029-02-28', 'N3：on 2028-02-29、週期 12 → 2029-02-28');
eq([date('2027-01-31', 1), date('2026-11-30', 3), date('2027-03-31', 6)], ['2027-02-28', '2027-02-28', '2027-09-30'], 'N4：1/31＋1 個月 → 2027-02-28；2026-11-30＋3 → 2027-02-28；2027-03-31＋6 → 2027-09-30');
eq(date('2027-03-01', 6), '2027-09-01', 'N5：原訂 2027-03-15，提早 3/1 保養，週期 6 → 2027-09-01（以實際保養日為基準，不是原訂日）');
eq(date('2027-04-10', 6), '2027-10-10', 'N6：原訂 2027-03-15，延後 4/10 保養，週期 6 → 2027-10-10');
eq(date('2027-03-01', 6, '2027-08-15'), '2027-08-15', 'N7：週期 6、on 3/1、override 2027-08-15 → 2027-08-15（override 優先）');
eq(nd('2027-03-01', 6, '2027-08-15').source, 'override', 'N7：回 source＝override');
eq(date('2027-03-01', 6, '2027-03-01'), 'bad_date/next_due', 'N7：override 2027-03-01（等於 on，≤on）→ bad_date（field next_due）');
eq(date('2027-03-01', 6, '2027-02-28'), 'bad_date/next_due', 'N7：override 早於 on → bad_date');
{
  // N8：last_maint_on 2027-03-01，補登 2026-09-01 → next_due、last_maint_on 都不動
  const cur = { next_due: '2027-09-01', last_maint_on: '2027-03-01' };
  const p = sb.engMaintPlan_(cur, 6, '2026-09-01', '');
  ok(p.ok && p.backdated === true && p.nextDue === '2027-09-01' && p.lastMaintOn === '2027-03-01', 'N8：last_maint_on 2027-03-01，補登 2026-09-01 → 只記歷史，next_due、last_maint_on 不變', p);
  const p2 = sb.engMaintPlan_(cur, 6, '2026-09-01', '2028-01-01');
  ok(p2.ok === false && p2.error === 'bad_request' && p2.field === 'next_due', 'N8：補登較早的保養不能指定下次保養日 → bad_request（field next_due）', p2);
  const p3 = sb.engMaintPlan_(cur, 6, '2027-03-01', '');
  ok(p3.ok && p3.backdated === false && p3.nextDue === '2027-09-01' && p3.lastMaintOn === '2027-03-01', 'N8：同一天再登一筆不算補登（≥最近一次），照算 on＋週期', p3);
  const p4 = sb.engMaintPlan_({ next_due: '2027-05-01', last_maint_on: '2027-03-01' }, 6, '2027-04-10', '');
  ok(p4.ok && !p4.backdated && p4.nextDue === '2027-10-10' && p4.lastMaintOn === '2027-04-10', '登較新的保養 → next_due 往後、last_maint_on 更新', p4);
  const p5 = sb.engMaintPlan_({ next_due: '2027-05-01', last_maint_on: '' }, null, '2027-04-10', '');
  ok(p5.ok && p5.nextDue === '2027-05-01' && p5.lastMaintOn === '2027-04-10', '沒週期、沒 override → next_due 不變，只更新 last_maint_on（N：週期空）', p5);
  const p6 = sb.engMaintPlan_({ next_due: '', last_maint_on: '' }, null, '2027-04-10', '2027-12-31');
  ok(p6.ok && p6.nextDue === '2027-12-31', '沒週期但自己指定下次保養日 → 用指定的', p6);
}

// ════════════════════════════════════════════════════════════════════
// 月份加法：月底、閏年、跨年
// ════════════════════════════════════════════════════════════════════
eq([date('2028-02-29', 1), date('2028-01-31', 1), date('2027-12-31', 2), date('2028-01-30', 1), date('2027-01-31', 13)], ['2028-03-29', '2028-02-29', '2028-02-29', '2028-02-29', '2028-02-29'], '月底與閏年：2/29＋1＝3/29；1/31＋1（閏年）＝2/29；12/31＋2＝隔年 2/29；1/30＋1（閏年）＝2/29；2027-01-31＋13＝2028-02-29');
eq([date('2026-12-15', 1), date('2026-12-31', 1), date('2026-10-31', 4), date('2026-12-31', 12), date('2026-05-31', 9)], ['2027-01-15', '2027-01-31', '2027-02-28', '2027-12-31', '2027-02-28'], '跨年：12/15＋1＝1/15；12/31＋1＝1/31；10/31＋4＝2/28；12/31＋12＝隔年 12/31；5/31＋9＝2/28');
eq([date('2026-01-15', 60), date('2024-02-29', 60), date('2026-01-31', 1)], ['2031-01-15', '2029-02-28', '2026-02-28'], '週期上限 60 個月：2026-01-15 → 2031-01-15；2024-02-29＋60 → 2029-02-28（非閏年）');
// 回傳的天數是日曆日，不因 31 天或 30 天的月份而偏移
eq(date('2027-03-30', 1), '2027-04-30', '3/30＋1＝4/30（4 月有 30 天）');
eq(date('2027-03-31', 1), '2027-04-30', '3/31＋1＝4/30（用該月最後一天）');

// ════════════════════════════════════════════════════════════════════
// 週期：空白、0、負數、小數、字串、過大
// ════════════════════════════════════════════════════════════════════
{
  const none = [undefined, null, '', '  '].map((x) => { const r = nd('2027-03-01', x); return r.ok && r.date === '' && r.source === 'none'; });
  ok(none.every(Boolean), '週期空（undefined／null／空字串／空白）→ 不定期：date 空字串（呼叫端保留原本的 next_due）', none);
  const bad = [0, -1, -6, 1.5, 6.0001, 61, 100, Infinity, NaN, '6', 'x', true, [], {}].map((x) => { const r = nd('2027-03-01', x); return [x, r.ok === false && r.error === 'bad_request' && r.field === 'cycle_months']; });
  ok(bad.every(([, b]) => b), '週期 0／負數／小數／>60／無限／NaN／字串／布林／陣列／物件 → bad_request（field cycle_months）', bad.filter(([, b]) => !b));
  const good = [1, 3, 6, 12, 60].map((x) => nd('2027-03-01', x).ok);
  ok(good.every(Boolean), '週期 1、3、6、12、60 都可以');
  eq(date('2027-03-01', 0, '2027-08-15'), 'bad_request/cycle_months', '週期不合法，就算給了 override 也一律擋（週期是設備資料，先要正確）');
  eq(sb.engEquipCycle_(6), { ok: true, months: 6 }, 'engEquipCycle_：6 → months 6');
  eq(sb.engEquipCycle_(''), { ok: true, months: null }, 'engEquipCycle_：空 → months null');
}
{
  const badOn = ['2027-02-30', '2027-13-01', '2027-1-1', '27-03-01', '', null, undefined, 20270301, '2027/03/01'].map((x) => { const r = nd(x, 6); return r.ok === false && r.error === 'bad_date' && r.field === 'on'; });
  ok(badOn.every(Boolean), '保養日不是合法日期（2/30、13 月、沒補零、民國年、空、數字、斜線）→ bad_date（field on）', badOn);
  const badOv = ['2027-02-30', '2027/08/15', 20270815, '2027-8-15'].map((x) => { const r = nd('2027-03-01', 6, x); return r.ok === false && r.error === 'bad_date' && r.field === 'next_due'; });
  ok(badOv.every(Boolean), 'override 不是合法日期 → bad_date（field next_due）', badOv);
  ok(nd('2027-03-01', 6, '').source === 'cycle' && nd('2027-03-01', 6, null).source === 'cycle' && nd('2027-03-01', 6, undefined).source === 'cycle' && nd('2027-03-01', 6, '  ').source === 'cycle', 'override 空（空字串、null、undefined、空白）＝沒給，照週期算');
}

// ════════════════════════════════════════════════════════════════════
// 作廢最新一筆：還原
// ════════════════════════════════════════════════════════════════════
{
  const cur = { next_due: '2027-09-01', last_maint_on: '2027-03-01' };
  const v = sb.engMaintVoidPlan_(cur, { next_before: '2027-03-15', next_after: '2027-09-01' }, '2026-09-01');
  eq(v, { nextDue: '2027-03-15', lastMaintOn: '2026-09-01' }, '作廢最新一筆：next_due ← 該筆 next_before；last_maint_on ← 前一筆有效保養的日期');
  eq(sb.engMaintVoidPlan_(cur, { next_before: '2027-03-15', next_after: '2027-09-01' }, ''), { nextDue: '2027-03-15', lastMaintOn: '' }, '作廢唯一的一筆：last_maint_on 變空');
  eq(sb.engMaintVoidPlan_(cur, { next_before: '2027-09-01', next_after: '2027-09-01' }, '2026-09-01'), { nextDue: '2027-09-01', lastMaintOn: '2026-09-01' }, '這筆沒改過 next_due（補登、沒週期）：next_due 不動');
  eq(sb.engMaintVoidPlan_({ next_due: '2027-12-01', last_maint_on: '2027-03-01' }, { next_before: '2027-03-15', next_after: '2027-03-15' }, ''), { nextDue: '2027-12-01', lastMaintOn: '' }, '這筆沒改過 next_due、後來人工改過設備的 next_due：不會被舊值蓋掉');
  eq(sb.engMaintVoidPlan_({ next_due: '2027-09-01', last_maint_on: '2027-03-01' }, { next_before: '', next_after: '2027-09-01' }, ''), { nextDue: '', lastMaintOn: '' }, '設備原本沒有下次保養日、這筆指定了 → 作廢回到沒有');
}

// ════════════════════════════════════════════════════════════════════
// 4.6 提醒的判斷 T1～T4（N＝14）
// ════════════════════════════════════════════════════════════════════
const row = (id, nextDue, extra) => Object.assign({ id, siteKey: 'U:demo-zb', store: '示範竹北店', cat: 'fire', catName: '消防設備', name: '示範滅火器' + id.slice(-1), nextDue }, extra || {});
const alerts = (rows, today, n) => sb.engEquipAlertItems_(rows, today, n === undefined ? 14 : n);
{
  const a = alerts([row('EQ-1', '2027-03-15')], '2027-03-01');
  ok(a.items.length === 1 && a.items[0].level === 'info' && /14 天內到期/.test(a.items[0].text) && a.badge === 0, 'T1：今天 2027-03-01、next_due 3/15 → info「14 天內到期」；info 不算 badge', a);
  ok(alerts([row('EQ-1', '2027-03-16')], '2027-03-01').items.length === 0, 'T1：next_due 3/16（15 天後）→ 不出現');
  eq(a.items[0].when, 'info', 'T1：14 天後到期（>7 天）→ when＝info');
}
{
  const a = alerts([row('EQ-1', '2027-03-01')], '2027-03-01');
  ok(a.items.length === 1 && a.items[0].level === 'warn' && a.items[0].when === 'today' && /今天到期/.test(a.items[0].text) && a.badge === 1, 'T2：next_due 3/1、今天 3/1 → warn「今天到期」，badge 1', a);
  const b = alerts([row('EQ-1', '2027-02-27')], '2027-03-01');
  ok(b.items.length === 1 && b.items[0].level === 'error' && b.items[0].when === 'overdue' && /保養逾期（最久 2 天）/.test(b.items[0].text) && b.badge === 1, 'T2：next_due 2/27、今天 3/1 → error「逾期 2 天」，badge 1', b);
}
{
  // T3：主機時間 2027-02-28T17:00Z（台北 3/1 01:00）→ 今天＝3/1
  w.clock.ms = Date.parse('2027-02-28T17:00:00Z');
  eq(sb.engToday_(), '2027-03-01', 'T3：主機時間 2027-02-28T17:00Z（台北 3/1 01:00）→ 今天＝2027-03-01');
  const today = sb.engToday_();
  const a = alerts([row('EQ-1', '2027-03-01')], today);
  ok(a.items.length === 1 && a.items[0].level === 'warn' && /今天到期/.test(a.items[0].text), 'T3：用台灣今天算，next_due 3/1 是「今天到期」而不是還有 1 天', a);
  // 台灣換日的前後一秒
  w.clock.ms = Date.parse('2027-02-28T15:59:59Z');
  eq(sb.engToday_(), '2027-02-28', '換日前一秒：台灣 2/28 23:59:59 → 今天＝2027-02-28');
  w.clock.ms = Date.parse('2027-02-28T16:00:00Z');
  eq(sb.engToday_(), '2027-03-01', '換日：台灣 3/1 00:00:00 → 今天＝2027-03-01');
  w.clock.ms = Date.parse('2027-12-31T15:59:59Z');
  eq(sb.engToday_(), '2027-12-31', '年底前一秒：台灣 12/31 23:59:59 → 2027-12-31');
  w.clock.ms = Date.parse('2027-12-31T16:00:00Z');
  eq(sb.engToday_(), '2028-01-01', '跨年：台灣 2028-01-01 00:00:00 → 2028-01-01');
  w.clock.ms = Date.parse('2028-02-28T16:00:00Z');
  eq(sb.engToday_(), '2028-02-29', '閏年：台灣 2028-02-29 00:00:00 → 2028-02-29');
  // 23:59 與 00:00 的提醒：next_due 3/1 的設備，2/28 23:59 還有 1 天（info），3/1 00:00 就是今天到期（warn）
  w.clock.ms = Date.parse('2027-02-28T15:59:00Z');
  const t1 = alerts([row('EQ-1', '2027-03-01')], sb.engToday_());
  w.clock.ms = Date.parse('2027-02-28T16:00:00Z');
  const t2 = alerts([row('EQ-1', '2027-03-01')], sb.engToday_());
  ok(t1.items[0].level === 'info' && /1 天內到期/.test(t1.items[0].text) && t2.items[0].level === 'warn' && /今天到期/.test(t2.items[0].text), '台灣 23:59 還剩 1 天（info）、00:00 就是今天到期（warn）', [t1.items, t2.items]);
  w.clock.ms = Date.parse('2026-12-24T04:00:00Z');
}
{
  // T4：示範竹北店消防 3 台，2 台逾期（3、5 天）、1 台 10 天後
  const a = alerts([row('EQ-1', '2027-02-26'), row('EQ-2', '2027-02-24'), row('EQ-3', '2027-03-11')], '2027-03-01');
  eq(a.items.map((x) => [x.level, x.text]), [['error', '示範竹北店：消防設備 2 台保養逾期（最久 5 天）'], ['info', '示範竹北店：消防設備 1 台 10 天內到期']], 'T4：兩則——error「2 台保養逾期（最久 5 天）」＋info「1 台 10 天內到期」（同店同類合成一則，件數＝行數）');
  eq(a.badge, 1, 'T4：badge＝error＋warn 的則數＝1（info 不算）');
  ok(a.items.every((x) => typeof x.sub === 'string' && x.sub !== '' && x.view === 'stores' && x.params), 'T4：每則都帶 sub、view、params', a.items);
  ok(a.items[0].sub.indexOf('示範滅火器2') !== -1 && a.items[0].sub.indexOf('示範滅火器1') !== -1 && a.items[0].params.site === 'U:demo-zb', 'T4：逾期那則的 sub 列出設備名、params 帶 site（多台）', a.items[0]);
  eq(a.items[1].params, { id: 'EQ-3' }, 'T4：只有一台那則 params 直接帶設備編號');
}

// ---- 分組、排序、邊界 ----
{
  const rows = [
    row('EQ-1', '2027-02-26'),                                                                              // 竹北 消防 逾期 3
    row('EQ-2', '2027-03-01', { cat: 'water', catName: '濾水設備', name: '示範濾水器' }),                       // 竹北 濾水 今天
    row('EQ-3', '2027-03-04', { siteKey: 'U:demo-xf', store: '示範新豐店' }),                                  // 新豐 消防 3 天後（week）
    row('EQ-4', '2027-02-20', { siteKey: 'U:demo-xf', store: '示範新豐店', cat: 'water', catName: '濾水設備' }), // 新豐 濾水 逾期 9
    row('EQ-5', '2027-03-08', { siteKey: 'U:demo-xf', store: '示範新豐店' })                                   // 新豐 消防 7 天後（week）
  ];
  const a = alerts(rows, '2027-03-01');
  eq(a.items.map((x) => x.level + '/' + x.when), ['error/overdue', 'error/overdue', 'warn/today', 'info/week'], '排序：error（最早到期的在前）→ warn → info；不同店、不同類各自一則');
  eq(a.items.map((x) => x.text), ['示範新豐店：濾水設備 1 台保養逾期（最久 9 天）', '示範竹北店：消防設備 1 台保養逾期（最久 3 天）', '示範竹北店：濾水設備 1 台今天到期', '示範新豐店：消防設備 2 台 7 天內到期'], '文字：同店同類同狀況合成一則（新豐消防 3、7 天後合成「2 台 7 天內到期」）');
  eq(a.badge, 3, 'badge＝error 2＋warn 1＝3');
  eq(a.items[3].when, 'week', '最近一台 ≤7 天 → when＝week');
  ok(alerts([row('EQ-1', '2027-03-08')], '2027-03-01').items[0].when === 'week' && alerts([row('EQ-1', '2027-03-09')], '2027-03-01').items[0].when === 'info', '剛好 7 天後＝week、8 天後＝info（邊界）');
  ok(alerts([row('EQ-1', '2027-03-31')], '2027-03-01', 30).items.length === 1 && alerts([row('EQ-1', '2027-04-01')], '2027-03-01', 30).items.length === 0, '提醒天數改成 30：30 天後出現、31 天後不出現（邊界；Q-12 的後端部分）');
  ok(alerts([row('EQ-1', '2027-03-15')], '2027-03-01', 7).items.length === 0 && alerts([row('EQ-1', '2027-03-08')], '2027-03-01', 7).items.length === 1, '提醒天數改成 7：8 天後的不出現');
  ok(alerts([row('EQ-1', '2027-03-15')], '2027-03-01', undefined).items.length === 1 && alerts([row('EQ-1', '2027-03-15')], '2027-03-01', 0).items.length === 1, '提醒天數不合法（undefined、0）→ 用預設 14');
  ok(alerts([], '2027-03-01').badge === 0 && alerts(undefined, '2027-03-01').items.length === 0, '沒有設備 → badge 0、items 空');
  ok(alerts([row('EQ-1', 'not-a-date'), row('EQ-2', '')], '2027-03-01').items.length === 0, 'next_due 壞掉或空 → 略過，不拋錯');
  const many = alerts(['1', '2', '3', '4'].map((n) => row('EQ-' + n, '2027-02-2' + n)), '2027-03-01');
  ok(many.items.length === 1 && /4 台保養逾期（最久 8 天）/.test(many.items[0].text) && /等 4 台/.test(many.items[0].sub), '超過 3 台：sub 只列前 3 台名稱＋「等 4 台」', many.items[0]);
}

// ---- 到期狀態（列表與設備卡用）----
{
  const info = (state, cy, nd2, today, n) => J(sb.engEquipDueInfo_(state, cy, nd2, today, n));
  eq(JSON.parse(info('active', 6, '2027-03-15', '2027-03-01', 14)), { left: 14, level: 'soon' }, '到期狀態：14 天後、N＝14 → soon');
  eq(JSON.parse(info('active', 6, '2027-03-16', '2027-03-01', 14)), { left: 15, level: 'ok' }, '到期狀態：15 天後 → ok（不提醒）');
  eq(JSON.parse(info('active', 6, '2027-03-01', '2027-03-01', 14)), { left: 0, level: 'today' }, '到期狀態：今天到期 → today');
  eq(JSON.parse(info('active', 6, '2027-02-27', '2027-03-01', 14)), { left: -2, level: 'overdue' }, '到期狀態：逾期 2 天 → left＝−2、overdue');
  eq(JSON.parse(info('retired', 6, '2027-02-27', '2027-03-01', 14)), { left: null, level: 'none' }, '到期狀態：報廢的不看（none）');
  eq(JSON.parse(info('void', 6, '2027-02-27', '2027-03-01', 14)), { left: null, level: 'none' }, '到期狀態：作廢的不看（none）');
  eq(JSON.parse(info('active', null, '2027-02-27', '2027-03-01', 14)), { left: null, level: 'none' }, '到期狀態：沒週期（不定期）不看（none）');
  eq(JSON.parse(info('active', 6, '', '2027-03-01', 14)), { left: null, level: 'none' }, '到期狀態：沒日期不看（none）');
}

// ---- 4G 作廢最新一筆保養後的下次保養日（規格 4.5 新規則；算例 N9～N11）----
{
  const vp = (cur, ev, prev, first) => sb.engMaintVoidPlan_(cur, ev, prev, first);
  // N9（規則①）：週期 6，登 12/10（next 2027-06-10）、補登 12/05；作廢 12/10 → 12/05＋6 個月
  eq(vp({ cycle_months: 6, next_due: '2027-06-10', last_maint_on: '2026-12-10' }, { next_before: '2026-12-01', next_after: '2027-06-10' }, '2026-12-05'), { nextDue: '2027-06-05', lastMaintOn: '2026-12-05' }, 'N9：還有其他保養＋有週期 → 剩下最新一筆＋週期（2027-06-05），最近一次＝12/05');
  eq(vp({ cycle_months: 6, next_due: '2027-01-31', last_maint_on: '2026-12-10' }, { next_before: '2026-12-01', next_after: '2027-06-10' }, '2026-08-31'), { nextDue: '2027-02-28', lastMaintOn: '2026-08-31' }, 'N9：月底照日曆（2026-08-31＋6 個月＝2027-02-28）；手改過的 next_due 被取代');
  eq(vp({ cycle_months: 12, next_due: '2028-03-01', last_maint_on: '2027-03-01' }, { next_before: '2027-01-01', next_after: '2028-03-01' }, '2027-02-28'), { nextDue: '2028-02-28', lastMaintOn: '2027-02-28' }, 'N9：週期 12（2027-02-28＋12 個月＝2028-02-28）');
  // 規則②：沒有其他有效保養 → 退回該筆的 next_before（沒改過就維持現在的值）
  eq(vp({ cycle_months: 6, next_due: '2027-06-10', last_maint_on: '2026-12-10' }, { next_before: '2026-12-01', next_after: '2027-06-10' }, ''), { nextDue: '2026-12-01', lastMaintOn: '' }, 'N11 規則②：只有這一筆 → 退回 next_before（2026-12-01）');
  eq(vp({ cycle_months: 6, next_due: '2027-06-05', last_maint_on: '' }, { next_before: '2027-06-10', next_after: '2027-06-10' }, ''), { nextDue: '2027-06-05', lastMaintOn: '' }, '規則②：沒改過 next_due 的那筆（補登）→ 維持現在的值，不被它的舊紀錄蓋掉');
  // 規則③：算出來是空字串、但有週期 → 保留作廢前的下次保養日（N10）
  eq(vp({ cycle_months: 6, next_due: '2027-01-05', last_maint_on: '2026-12-10' }, { next_before: '', next_after: '2027-01-05' }, ''), { nextDue: '2027-01-05', lastMaintOn: '' }, 'N10 規則③：原本沒有下次日、後來設了週期 → 保留 2027-01-05（有週期的設備不可以沒有下次保養日）');
  eq(vp({ cycle_months: 6, next_due: '2027-01-05', last_maint_on: '' }, { next_before: '', next_after: '' }, ''), { nextDue: '2027-01-05', lastMaintOn: '' }, '規則③：該筆沒改過 → 維持現在的值');
  // 規則④：設備沒有週期 → 退回 next_before（可為空）
  eq(vp({ cycle_months: null, next_due: '2027-03-01', last_maint_on: '2026-12-10' }, { next_before: '', next_after: '2027-03-01' }, ''), { nextDue: '', lastMaintOn: '' }, 'N11 規則④：沒週期 → 退回 next_before（空）');
  eq(vp({ cycle_months: null, next_due: '2027-03-01', last_maint_on: '2026-12-10' }, { next_before: '', next_after: '2027-03-01' }, '2026-11-01'), { nextDue: '', lastMaintOn: '2026-11-01' }, '規則④：沒週期、還有其他保養 → 不套週期，仍退回 next_before');
  eq(vp({ next_due: '2027-03-01', last_maint_on: '2026-12-10' }, { next_before: '2027-01-01', next_after: '2027-03-01' }, '2026-11-01'), { nextDue: '2027-01-01', lastMaintOn: '2026-11-01' }, '規則④：cur 沒帶週期欄位（舊呼叫方式）→ 當沒週期');
  // ---- 開放前修正 F1：①人工指定的下次保養日要沿用；②全部作廢後退回「最早一筆保養的 next_before」（原始值）----
  const cyc6 = { cycle_months: 6, next_due: '2027-06-10', last_maint_on: '2026-12-20' };
  // N12（規則①細分）：前一筆當初人工指定了 2027-03-01（≠ 12/10＋6 個月）→ 作廢後面那筆，回 2027-03-01，不是 2027-06-10
  eq(vp(cyc6, { next_before: '2027-03-01', next_after: '2027-06-20' }, { on: '2026-12-10', next_before: '2026-12-01', next_after: '2027-03-01' }, { next_before: '2026-12-01' }), { nextDue: '2027-03-01', lastMaintOn: '2026-12-10' }, 'N12：前一筆是人工指定的下次保養日 → 沿用它的 next_after（2027-03-01）');
  // 前一筆是自動算的（next_after＝保養日＋現在的週期）→ 照舊 保養日＋週期
  eq(vp(cyc6, { next_before: '2027-06-10', next_after: '2027-06-20' }, { on: '2026-12-10', next_before: '2026-12-01', next_after: '2027-06-10' }, { next_before: '2026-12-01' }), { nextDue: '2027-06-10', lastMaintOn: '2026-12-10' }, 'N12：前一筆是自動算的 → 保養日＋週期（2027-06-10）');
  // 前一筆是補登（next_before＝next_after，沒動到下次保養日）→ 當成自動算的，不沿用它存的值
  eq(vp(cyc6, { next_before: '2027-06-10', next_after: '2027-06-20' }, { on: '2026-12-05', next_before: '2027-06-10', next_after: '2027-06-10' }, { next_before: '2026-12-01' }), { nextDue: '2027-06-05', lastMaintOn: '2026-12-05' }, 'N12：前一筆是補登（沒改過下次保養日）→ 保養日＋週期（2027-06-05）');
  // 只給日期字串（舊呼叫方式）→ 當成自動算的
  eq(vp(cyc6, { next_before: '2027-06-10', next_after: '2027-06-20' }, '2026-12-10', { next_before: '2026-12-01' }), { nextDue: '2027-06-10', lastMaintOn: '2026-12-10' }, 'N12：prev 只給日期字串 → 當成自動算的');
  // N13（規則②）：沒有其他有效保養 → 退回最早一筆（含已作廢）的 next_before，不是被作廢那筆的
  eq(vp({ cycle_months: 6, next_due: '2027-06-05', last_maint_on: '2026-12-05' }, { next_before: '2027-06-10', next_after: '2027-06-10' }, '', { next_before: '2026-12-01' }), { nextDue: '2026-12-01', lastMaintOn: '' }, 'N13：全部作廢完 → 最早一筆的 next_before（2026-12-01），不是這筆補登的 2027-06-10');
  eq(vp({ cycle_months: null, next_due: '2027-03-01', last_maint_on: '2026-12-10' }, { next_before: '2027-03-01', next_after: '2027-03-01' }, '', { next_before: '' }), { nextDue: '', lastMaintOn: '' }, 'N13：沒週期、全部作廢完 → 最早一筆的 next_before（空）');
  // 規則③仍有效：最早一筆的 next_before 是空、但設備有週期 → 保留作廢前的日期
  eq(vp({ cycle_months: 6, next_due: '2027-01-05', last_maint_on: '2026-12-10' }, { next_before: '', next_after: '2027-01-05' }, '', { next_before: '' }), { nextDue: '2027-01-05', lastMaintOn: '' }, 'N13：規則③不變（有週期不可以沒日期）');
}

// ---- 與時區無關（測試用不同 TZ 各跑一次；這裡確認字串運算沒有碰 Date 的本地時間）----
ok(process.env.TZ === undefined || typeof process.env.TZ === 'string', '（資訊）本次 TZ＝' + (process.env.TZ || '系統預設'));

console.log('\n通過 ' + passed + ' / 失敗 ' + failed + '（共 ' + (passed + failed) + '）');
process.exit(failed ? 1 : 0);
