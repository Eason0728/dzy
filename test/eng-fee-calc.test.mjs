// node test/eng-fee-calc.test.mjs —— 工程部門第三批：加盟店費用與對帳單的算例（apps-script/platform/EngFee.gs；docs/eng/spec-batch2.md 4.1 C1～C4、4.2 S1～S7 與付款期限、4.3 P1～P4、4.6 T5）
// 純函式為主（engFeeCalc_、engPriceAt_、engStmtPlan_、engStmtDueOn_／engStmtOverdueDays_、engFeeAlertItems_）；P2～P4、S5、月份跨日的部分用測試世界打真的 action。
// 數字照規格，不調整；另加邊界：0 元、最大金額、月底跨月（1/31、2/28、閏年 2/29）、台灣時間 23:59 與 00:00 的月份歸屬。
// ⚠ dzy 是公開 repo：全部假資料、假價格（示範竹北店、冷氣清洗 1,200 元這類明顯的假數字）。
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
const calc = (lines, lookup) => sb.engFeeCalc_(lines, lookup || (() => null));
const L = (name, qty, price, extra) => Object.assign({ name, unit: '式', qty, price }, extra || {});
const err = (r) => (r && r.ok === false ? r.error + (r.field ? '@' + r.field : '') : 'ok');

// ════════════════════════════════════════════════════════════════════
// 4.1 費用小計與合計：C1～C4
// ════════════════════════════════════════════════════════════════════
{
  const c1 = calc([L('冷氣清洗', 2, 1500, { unit: '台' }), L('管線', 1.5, 999, { unit: '米' })]);
  ok(c1.ok, 'C1：計算成功', c1);
  eq(c1.lines.map((l) => l.amount), [3000, 1499], 'C1：冷氣清洗 2 × 1,500 = 3,000；管線 1.5 × 999 = 1,499（1,498.5 進位）');
  eq(c1.total, 4499, 'C1：total 4,499');
  eq(c1.lines.map((l) => l.qty), [2, 1.5], 'C1：數量照原樣存（2、1.5）');
  const c2 = calc([L('示範甲', 0.33, 100), L('示範乙', 2.25, 333)]);
  eq(c2.lines.map((l) => l.amount), [33, 749], 'C2：0.33 × 100 = 33；2.25 × 333 = 749（749.25 捨去）');
  eq(c2.total, 782, 'C2：合計 782');
  eq(err(calc([L('x', 1.234, 100)])), 'bad_qty@lines[0].qty', 'C3：qty 1.234（三位小數）→ bad_qty');
  eq(err(calc([L('x', 0, 100)])), 'bad_qty@lines[0].qty', 'C3：qty 0 → bad_qty');
  eq(err(calc([L('x', '2', 100)])), 'bad_qty@lines[0].qty', 'C3：qty "2"（字串）→ bad_qty');
  eq(err(calc([L('x', 1, 1.5)])), 'amount_invalid@lines[0].price', 'C3：price 1.5 → amount_invalid');
  eq(err(calc([L('x', 1, '1,500')])), 'amount_invalid@lines[0].price', 'C3：price "1,500" → amount_invalid');
  const c4 = calc([L('保固免費', 1, 0)]);
  ok(c4.ok === false && c4.error === 'bad_amount' && c4.message === '合計是 0 元不用開費用' && c4.field === 'lines', 'C4：qty 1 × 0 → bad_amount「合計是 0 元不用開費用」', c4);
}

// ════════════════════════════════════════════════════════════════════
// 4.1 邊界：0 元、最大金額、四捨五入、浮點、非數字、前端送的金額不採信
// ════════════════════════════════════════════════════════════════════
{
  eq(err(calc([L('x', 1, 0), L('y', 2, 0)])), 'bad_amount@lines', '[邊界] 全部 0 元 → bad_amount');
  ok(calc([L('保固', 1, 0), L('工資', 1, 1)]).total === 1, '[邊界] 一列 0 元＋一列 1 元 → 合計 1（0 元的列可以有）');
  eq(calc([L('x', 1, 9999999)]).total, 9999999, '[邊界] 單價上限 9,999,999 可以');
  eq(err(calc([L('x', 1, 10000000)])), 'amount_invalid@lines[0].price', '[邊界] 單價 10,000,000 → amount_invalid');
  eq(err(calc([L('x', 1, -1)])), 'amount_invalid@lines[0].price', '[邊界] 單價負數 → amount_invalid（規格沒有折讓列）');
  eq(err(calc([L('x', 1, NaN)])), 'amount_invalid@lines[0].price', '[邊界] 單價 NaN → amount_invalid');
  eq(err(calc([L('x', 1, ' 100 ')])), 'amount_invalid@lines[0].price', '[邊界] 單價 " 100 "（字串帶空白）→ amount_invalid');
  eq(err(calc([L('x', 1, null)])), 'amount_invalid@lines[0].price', '[邊界] 單價沒填 → amount_invalid（不會變成 0）');
  eq(err(calc([L('x', -1, 100)])), 'bad_qty@lines[0].qty', '[邊界] 數量負數 → bad_qty');
  eq(err(calc([L('x', 10000, 1)])), 'bad_qty@lines[0].qty', '[邊界] 數量 10,000（> 9,999.99）→ bad_qty');
  eq(err(calc([L('x', Infinity, 1)])), 'bad_qty@lines[0].qty', '[邊界] 數量 Infinity → bad_qty');
  eq(err(calc([L('x', ' 2 ', 1)])), 'bad_qty@lines[0].qty', '[邊界] 數量 " 2 "（字串帶空白）→ bad_qty');
  eq(err(calc([L('x', '1,5', 1)])), 'bad_qty@lines[0].qty', '[邊界] 數量 "1,5" → bad_qty');
  eq(calc([L('x', 9999.99, 1)]).total, 10000, '[邊界] 數量上限 9,999.99 × 1 = 10,000（9,999.99 進位）');
  eq(calc([L('x', 1.15, 100)]).lines[0].amount, 115, '[浮點] 1.15 × 100 = 115（1.15×100 在浮點是 114.999…，仍算兩位小數）');
  eq(calc([L('x', 0.29, 100)]).lines[0].amount, 29, '[浮點] 0.29 × 100 = 29');
  eq([calc([L('x', 0.5, 1)]).lines[0].amount, calc([L('x', 0.49, 1), L('y', 1, 1)]).lines[0].amount, calc([L('x', 0.01, 50), L('y', 1, 1)]).lines[0].amount, calc([L('x', 0.01, 49), L('y', 1, 1)]).lines[0].amount], [1, 0, 1, 0],
    '[四捨五入] 0.5 元 → 1；0.49 元 → 0；0.01 × 50 = 0.5 → 1；0.01 × 49 = 0.49 → 0');
  // 合計上限 99,999,999：10 列 9,999,999 = 99,999,990，再加 9 元剛好上限；再多 1 元就擋
  const ten = Array.from({ length: 10 }, (_, i) => L('項' + i, 1, 9999999));
  eq(calc(ten.concat([L('零頭', 1, 9)])).total, 99999999, '[邊界] 合計剛好 99,999,999 → 可以');
  eq(err(calc(ten.concat([L('零頭', 1, 10)]))), 'bad_amount@lines', '[邊界] 合計 100,000,000 → bad_amount');
  eq(err(calc([L('x', 9999.99, 9999999)])), 'bad_amount@lines[0].qty', '[邊界] 一列 9,999.99 × 9,999,999 超過 99,999,999 → bad_amount（那一列）');
  eq(calc([L('x', 10, 9999999)]).total, 99999990, '[邊界] 一列 10 × 9,999,999 = 99,999,990 → 可以');
  // 前端送的 amount／total 一律不看
  const fake = calc([Object.assign(L('冷氣清洗', 2, 1500), { amount: 1, total: 1, table_price: 1 })]);
  ok(fake.ok && fake.lines[0].amount === 3000 && fake.total === 3000 && fake.lines[0].table_price === null, '[不採信前端] 送 amount 1、total 1 → 後端照算 3,000；自由品項 table_price＝null', fake);
  eq(Object.keys(fake.lines[0]).sort(), ['amount', 'item_id', 'name', 'price', 'qty', 'table_price', 'unit'], '[不採信前端] 存下來的欄位只有規格那 7 個');
  // 列數與格式
  eq(err(calc([])), 'bad_request@lines', '[列數] 0 列 → bad_request');
  eq(err(calc('x')), 'bad_request@lines', '[列數] 不是陣列 → bad_request');
  ok(calc(Array.from({ length: 50 }, () => L('x', 1, 1))).total === 50 && err(calc(Array.from({ length: 51 }, () => L('x', 1, 1)))) === 'bad_request@lines', '[列數] 50 列可以、51 列 → bad_request');
  eq(err(calc([null])), 'bad_request@lines[0]', '[格式] 一列是 null → bad_request');
  eq(err(calc([L('', 1, 1)])), 'bad_request@lines[0].name', '[格式] 自由品項沒名稱 → bad_request name');
  eq(err(calc([L('x', 1, 1, { unit: '' })])), 'bad_request@lines[0].unit', '[格式] 沒單位 → bad_request unit');
  eq(err(calc([L('x', 1, 1), L('y', 0, 1)])), 'bad_qty@lines[1].qty', '[格式] 第二列錯 → field 指到 lines[1]');
  // 單價表品項
  const look = (id) => (id === 'EI-MJC100-0001' ? { name: '冷氣清洗', unit: '台', tablePrice: 1200 } : id === 'EI-MJC100-0002' ? { name: '未生效品項', unit: '台', tablePrice: null } : null);
  const it = calc([{ item_id: 'EI-MJC100-0001', qty: 1, price: 1500 }, { item_id: 'EI-MJC100-0002', name: '自己改的名', qty: 1, price: 10 }], look);
  ok(it.ok && it.lines[0].name === '冷氣清洗' && it.lines[0].unit === '台' && it.lines[0].table_price === 1200 && it.lines[0].price === 1500 && it.lines[1].table_price === null && it.lines[1].name === '自己改的名', '[單價表] 挑品項：名稱單位帶單價表的；單價照打的（報價單為準）、table_price 記單價表那天的價；還沒生效＝null', it);
  eq(err(calc([{ item_id: 'EI-MJC100-0009', qty: 1, price: 1 }], look)), 'bad_item@lines[0].item_id', '[單價表] item_id 不存在或作廢 → bad_item');
  eq(err(calc([{ item_id: 'bad', name: 'x', unit: '式', qty: 1, price: 1 }], look)), 'bad_item@lines[0].item_id', '[單價表] item_id 格式錯 → bad_item');
  eq(sb.engFeeTotal_([{ amount: 3000 }, { amount: 1499 }]), 4499, '[合計] engFeeTotal_＝Σ amount（M1：不另計稅）');
}

// ════════════════════════════════════════════════════════════════════
// 4.3 單價表：P1、P4（純函式）
// ════════════════════════════════════════════════════════════════════
const IA = 'EI-MJC200-0001';
const ver = (id, price, eff, state) => ({ id, item_id: IA, price, eff_from: eff, state: state || 'active', purged: '' });
{
  const rows = [ver(IA, 1200, '2026-01-01'), ver('EI-MJC200-0002', 1500, '2027-02-01')];
  eq([sb.engPriceAt_(rows, IA, '2027-01-31'), sb.engPriceAt_(rows, IA, '2027-02-01'), sb.engPriceAt_(rows, IA, '2025-12-31')], [1200, 1500, null], 'P1：A 1,200 生效 2026-01-01、B 1,500 生效 2027-02-01 → 1/31 1,200；2/1 1,500；2025-12-31 null');
  const p4 = [ver(IA, 1200, '2026-01-01'), ver('EI-MJC200-0002', 1500, '2027-02-01', 'void')];
  eq([sb.engPriceAt_(p4, IA, '2027-02-01'), sb.engPriceAt_(p4, IA, '2027-12-31')], [1200, 1200], 'P4：作廢版本 B → 2/1 以後回到 1,200');
  const pur = [ver(IA, 1200, '2026-01-01'), Object.assign(ver('EI-MJC200-0003', 900, '2026-06-01'), { purged: 'FB-X00000-0000' })];
  eq(sb.engPriceAt_(pur, IA, '2026-07-01'), 1200, '[單價表] 被清掉的版本不算');
  eq(sb.engPriceAt_([ver(IA, 0, '2026-01-01')], IA, '2026-01-01'), 0, '[單價表] 單價 0 元也是有效單價（不是 null）');
}

// ════════════════════════════════════════════════════════════════════
// 4.2 對帳單規劃：S1～S4、S6、S7（純函式）
// ════════════════════════════════════════════════════════════════════
const ZB = 'U:demo-zb';
const keyOf = (site) => (site === 'P:X' ? ZB : site);
const fee = (id, feeOn, total, state, extra) => Object.assign({ id, site: ZB, fee_on: feeOn, total, state, stmt_id: '', purged: '' }, extra || {});
const stmt = (id, month, rev, state, extra) => Object.assign({ id, site_key: ZB, month, rev, state, purged: '' }, extra || {});
const sum = (fees, ids) => ids.reduce((s, id) => s + fees.find((f) => f.id === id).total, 0);
{
  // S1：F1 1/5 簽回 2,000；F2 1/20 還沒簽回 3,000；F3 12/28（12 月已確認後才簽回）500。2/1 產生 1 月
  const fees = [fee('F1', '2027-01-05', 2000, 'signed'), fee('F2', '2027-01-20', 3000, 'draft'), fee('F3', '2026-12-28', 500, 'signed')];
  const stmts = [stmt('ES-DEC', '2026-12', 1, 'confirmed')];
  const p = sb.engStmtPlan_(fees, stmts, '2027-01', keyOf, '');
  eq(p, { create: [{ siteKey: ZB, feeIds: ['F3', 'F1'], rev: 1, replaces: '' }], refresh: [], skipped: [] }, 'S1：新草稿 rev 1，收 F1、F3（依日期排）；F2 不收');
  eq(sum(fees, p.create[0].feeIds), 2500, 'S1：total 2,500');
  // S2：接 S1，F2 於 2/3 簽回，再按「產生上月對帳單」
  const f2 = [fee('F1', '2027-01-05', 2000, 'signed', { stmt_id: 'ES-1' }), fee('F2', '2027-01-20', 3000, 'signed'), fee('F3', '2026-12-28', 500, 'signed', { stmt_id: 'ES-1' })];
  const s2 = sb.engStmtPlan_(f2, stmts.concat([stmt('ES-1', '2027-01', 1, 'draft')]), '2027-01', keyOf, '');
  eq(s2, { create: [], refresh: [{ stmtId: 'ES-1', siteKey: ZB, addIds: ['F2'] }], skipped: [] }, 'S2：refresh 補 F2');
  eq(sum(f2, ['F1', 'F3', 'F2']), 5500, 'S2：total 5,500');
  // S3：接 S1 已確認，F2 於 2/10 簽回，再產生 1 月 → skipped locked；F2 等 2 月（3/1 產生，fee_on 1/20 照印）
  const f3 = [fee('F1', '2027-01-05', 2000, 'billed', { stmt_id: 'ES-1' }), fee('F2', '2027-01-20', 3000, 'signed'), fee('F3', '2026-12-28', 500, 'billed', { stmt_id: 'ES-1' })];
  const st3 = stmts.concat([stmt('ES-1', '2027-01', 1, 'confirmed')]);
  eq(sb.engStmtPlan_(f3, st3, '2027-01', keyOf, ''), { create: [], refresh: [], skipped: [{ siteKey: ZB, reason: 'locked', feeIds: ['F2'] }] }, 'S3：1 月已確認 → skipped locked');
  eq(sb.engStmtPlan_(f3, st3, '2027-02', keyOf, ''), { create: [{ siteKey: ZB, feeIds: ['F2'], rev: 1, replaces: '' }], refresh: [], skipped: [] }, 'S3：3/1 產生 2 月 → F2（fee_on 1/20）收進 2 月對帳單');
  eq(sb.engStmtPlan_(f3, st3.concat([stmt('ES-P', '2027-01', 2, 'paid')]), '2027-01', keyOf, '').skipped[0].reason, 'locked', 'S3：已付（paid）也算鎖定');
  // S4：接 S1 已確認 → 作廢 → 作廢 F3 → 新開 F3′ 450 並簽回 → 產生 1 月
  const f4 = [fee('F1', '2027-01-05', 2000, 'signed'), fee('F2', '2027-01-20', 3000, 'draft'), fee('F3', '2026-12-28', 500, 'void'), fee('F3b', '2026-12-28', 450, 'signed')];
  const s4 = sb.engStmtPlan_(f4, stmts.concat([stmt('ES-1', '2027-01', 1, 'void')]), '2027-01', keyOf, '');
  eq(s4, { create: [{ siteKey: ZB, feeIds: ['F3b', 'F1'], rev: 2, replaces: 'ES-1' }], refresh: [], skipped: [] }, 'S4：新草稿 rev 2、replaces＝rev 1、收 F1、F3′');
  eq(sum(f4, s4.create[0].feeIds), 2450, 'S4：total 2,450');
  const s4b = sb.engStmtPlan_(f4, stmts.concat([stmt('ES-1', '2027-01', 1, 'void'), stmt('ES-2', '2027-01', 2, 'void'), stmt('ES-OTHER', '2027-01', 7, 'void', { site_key: 'U:other' })]), '2027-01', keyOf, '');
  ok(s4b.create[0].rev === 3 && s4b.create[0].replaces === 'ES-2', 'S4：作廢兩次 → rev 3、replaces＝最新作廢的 rev 2（別家店的版次不算）', s4b);
  eq(sb.engStmtPlan_(f4, stmts.concat([stmt('ES-1', '2027-01', 1, 'void', { purged: 'FB-X00000-0000' })]), '2027-01', keyOf, '').create[0].rev, 1, 'S4：被清掉的測試對帳單不算版次');
  // S6：1 月沒有任何可列入的費用
  eq(sb.engStmtPlan_([fee('F2', '2027-01-20', 3000, 'draft'), fee('FV', '2027-01-02', 10, 'void'), fee('FP', '2027-01-02', 10, 'signed', { purged: 'FB-X00000-0000' })], [], '2027-01', keyOf, ''), { create: [], refresh: [], skipped: [] }, 'S6：沒有可列入的（等簽回、作廢、被清的都不收）→ 三個空陣列');
  // S7：新店專案 P:X 已對應門市 U:demo-zb；F4 掛 P:X、F5 掛 U:demo-zb → 同一張
  const s7 = sb.engStmtPlan_([fee('F4', '2027-01-10', 100, 'signed', { site: 'P:X' }), fee('F5', '2027-01-11', 200, 'signed')], [], '2027-01', keyOf, '');
  eq(s7, { create: [{ siteKey: ZB, feeIds: ['F4', 'F5'], rev: 1, replaces: '' }], refresh: [], skipped: [] }, 'S7：同一張對帳單（siteKey U:demo-zb）');
  // onlySite、多店分組
  const multi = [fee('A1', '2027-01-03', 1, 'signed', { site: 'U:b' }), fee('A2', '2027-01-04', 2, 'signed'), fee('A3', '2027-01-05', 3, 'signed', { site: 'U:a' })];
  eq(sb.engStmtPlan_(multi, [], '2027-01', keyOf, '').create.map((x) => x.siteKey), ['U:a', 'U:b', ZB], '[分組] 每家店一張、依歸戶鍵排序');
  eq(sb.engStmtPlan_(multi, [], '2027-01', keyOf, 'U:b').create.map((x) => x.feeIds), [['A1']], '[分組] 指定一家店只做那一家');
  eq(sb.engStmtPlan_(multi, [], '2027-13', keyOf, ''), { create: [], refresh: [], skipped: [] }, '[月份] 不合法的月份 → 什麼都不做');
}

// ═════════════════════════════════════════════════════════════════
// 開放前修正 F7：同店同月（歸戶後）多張草稿 → 主單＝最早建立的、其餘 mergeIds；有已確認／已付 → 不併
// ═════════════════════════════════════════════════════════════════
{
  const dr = (id, createdAt, extra) => stmt(id, '2027-01', 1, 'draft', Object.assign({ created_at: createdAt }, extra || {}));
  const newFee = [fee('F9', '2027-01-09', 100, 'signed')];
  // 兩張草稿（一張存的是舊的 P: 鍵、歸戶後同一家店）＋ 1 筆新費用：主單＝較早建立的那張（即使編號排後面）
  const two = sb.engStmtPlan_(newFee, [dr('ES-B', '2027-01-03T01:00:00Z'), dr('ES-A', '2027-01-04T01:00:00Z', { site_key: 'P:X' })], '2027-01', keyOf, '');
  eq(two, { create: [], refresh: [{ stmtId: 'ES-B', siteKey: ZB, addIds: ['F9'], mergeIds: ['ES-A'] }], skipped: [] }, 'F7：兩張草稿 → 主單＝建立較早的 ES-B、ES-A 併進去、新費用補進主單');
  // 三張；建立時間相同就看編號
  const three = sb.engStmtPlan_(newFee, [dr('ES-C', '2027-01-05T00:00:00Z'), dr('ES-B', '2027-01-05T00:00:00Z'), dr('ES-A', '2027-01-06T00:00:00Z')], '2027-01', keyOf, '');
  eq(three.refresh, [{ stmtId: 'ES-B', siteKey: ZB, addIds: ['F9'], mergeIds: ['ES-C', 'ES-A'] }], 'F7：三張草稿 → 建立時間相同看編號（ES-B 先）；其餘依序併入');
  // 沒有新費用也要併；只做一家時只併那一家
  const none = sb.engStmtPlan_([], [dr('ES-1', '2027-01-03T00:00:00Z'), dr('ES-2', '2027-01-04T00:00:00Z'), dr('ES-3', '2027-01-03T00:00:00Z', { site_key: 'U:other' }), dr('ES-4', '2027-01-04T00:00:00Z', { site_key: 'U:other' })], '2027-01', keyOf, '');
  eq(none.refresh.map((x) => [x.stmtId, x.siteKey, x.addIds, x.mergeIds]), [['ES-1', ZB, [], ['ES-2']], ['ES-3', 'U:other', [], ['ES-4']]], 'F7：沒有新費用也會併（依歸戶鍵排序）');
  eq(sb.engStmtPlan_([], [dr('ES-1', '2027-01-03T00:00:00Z'), dr('ES-2', '2027-01-04T00:00:00Z'), dr('ES-3', '2027-01-03T00:00:00Z', { site_key: 'U:other' }), dr('ES-4', '2027-01-04T00:00:00Z', { site_key: 'U:other' })], '2027-01', keyOf, 'U:other').refresh.map((x) => x.stmtId), ['ES-3'], 'F7：指定一家店 → 只併那一家');
  // 只有一張草稿、沒有新費用 → 什麼都不做（沒有 mergeIds 欄位）
  eq(sb.engStmtPlan_([], [dr('ES-1', '2027-01-03T00:00:00Z')], '2027-01', keyOf, ''), { create: [], refresh: [], skipped: [] }, 'F7：只有一張草稿又沒有新費用 → 不動');
  // 其中一張已確認（或已付款）→ 草稿不併；新費用 skipped locked
  const lk = sb.engStmtPlan_(newFee, [dr('ES-A', '2027-01-03T00:00:00Z'), dr('ES-B', '2027-01-04T00:00:00Z'), stmt('ES-L', '2027-01', 1, 'confirmed', { site_key: 'P:X' })], '2027-01', keyOf, '');
  eq(lk, { create: [], refresh: [], skipped: [{ siteKey: ZB, reason: 'locked', feeIds: ['F9'] }] }, 'F7：有已確認的單 → 不併、不補（等下個月）');
  eq(sb.engStmtPlan_([], [dr('ES-A', '2027-01-03T00:00:00Z'), dr('ES-B', '2027-01-04T00:00:00Z'), stmt('ES-P', '2027-01', 1, 'paid')], '2027-01', keyOf, ''), { create: [], refresh: [], skipped: [] }, 'F7：有已付款的單、沒有新費用 → 什麼都不做（草稿不併）');
  // 別的月份的草稿、作廢的、被清掉的不算
  eq(sb.engStmtPlan_([], [dr('ES-A', '2027-01-03T00:00:00Z'), Object.assign(dr('ES-B', '2027-01-04T00:00:00Z'), { month: '2027-02' }), Object.assign(dr('ES-C', '2027-01-05T00:00:00Z'), { state: 'void' }), Object.assign(dr('ES-D', '2027-01-06T00:00:00Z'), { purged: 'FB-X00000-0000' })], '2027-01', keyOf, ''), { create: [], refresh: [], skipped: [] }, 'F7：別的月份、作廢、被清掉的不算草稿');
}

// ════════════════════════════════════════════════════════════════════
// 4.2 邊界：月底跨月（1/31、2/28、閏年 2/29）
// ════════════════════════════════════════════════════════════════════
{
  const ids = (fees, m) => [].concat(...sb.engStmtPlan_(fees, [], m, keyOf, '').create.map((x) => x.feeIds));
  const fs = [fee('J31', '2027-01-31', 1, 'signed'), fee('F01', '2027-02-01', 1, 'signed'), fee('F28', '2027-02-28', 1, 'signed'), fee('M01', '2027-03-01', 1, 'signed')];
  eq(ids(fs, '2027-01'), ['J31'], '[月底] 1/31 算 1 月；2/1 不算');
  eq(ids(fs, '2027-02'), ['J31', 'F01', 'F28'], '[月底] 2027 年 2 月到 2/28 為止（平年）；3/1 不算；1 月漏掉的也收');
  const leap = [fee('L28', '2028-02-28', 1, 'signed'), fee('L29', '2028-02-29', 1, 'signed'), fee('L31', '2028-03-01', 1, 'signed')];
  eq(ids(leap, '2028-02'), ['L28', 'L29'], '[閏年] 2028 年 2 月含 2/29；3/1 不算');
  eq([sb.engStmtDeadline_('2027-01'), sb.engStmtDeadline_('2027-02'), sb.engStmtDeadline_('2028-02'), sb.engStmtDeadline_('2027-12')], ['2027-02-05', '2027-03-05', '2028-03-05', '2028-01-05'], '[期限] 月份 M 的確認期限＝下個月 5 日（跨年也對）');
}

// ════════════════════════════════════════════════════════════════════
// 4.2 付款期限與逾期
// ════════════════════════════════════════════════════════════════════
{
  eq(sb.engStmtDueOn_('2027-02-03', 15), '2027-02-18', '[期限] 2/3 確認、15 天 → 2/18 到期');
  eq([sb.engStmtOverdueDays_('2027-02-18', '2027-02-17'), sb.engStmtOverdueDays_('2027-02-18', '2027-02-18'), sb.engStmtOverdueDays_('2027-02-18', '2027-02-19')], [0, 0, 1], '[期限] 2/18 不算逾期；2/19 逾期 1 天');
  eq(sb.engStmtDueOn_('2027-02-20', 15), '2027-03-07', '[期限] 跨月：2/20＋15 → 3/7（平年 2 月 28 天）');
  eq(sb.engStmtDueOn_('2028-02-20', 15), '2028-03-06', '[期限] 閏年：2028/2/20＋15 → 3/6');
  eq(sb.engStmtDueOn_('2027-12-25', 15), '2028-01-09', '[期限] 跨年：12/25＋15 → 1/9');
  eq(sb.engStmtOverdueDays_('', '2027-02-19'), 0, '[期限] 沒有期限（草稿）→ 不算逾期');
  // 「設定改成 30 天後，2/3 那張仍是 2/18」在 eng-fee.mock.test.mjs 用真的 action 驗（due_on 確認當下就寫死）
}

// ════════════════════════════════════════════════════════════════════
// 4.6 T5：對帳單提醒
// ════════════════════════════════════════════════════════════════════
{
  const drafts = [{ month: '2027-01' }, { month: '2027-01' }, { month: '2027-01' }];
  const a = sb.engFeeAlertItems_({ drafts }, '2027-02-04');
  eq(a.items.map((i) => [i.level, i.when, i.text]), [['warn', 'today', '1 月對帳單還有 3 張沒確認（請在 2/5 前）']], 'T5：今天 2/4，1 月草稿 3 張 → warn「1 月對帳單還有 3 張沒確認（請在 2/5 前）」');
  const b = sb.engFeeAlertItems_({ drafts }, '2027-02-06');
  eq(b.items.map((i) => [i.level, i.when, i.text]), [['error', 'overdue', '已過 2/5，1 月對帳單還有 3 張沒確認']], 'T5：今天 2/6 → error「已過 2/5，1 月對帳單還有 3 張沒確認」');
  eq(sb.engFeeAlertItems_({ drafts }, '2027-02-05').items[0].level, 'warn', 'T5：期限當天 2/5 仍是 warn');
  ok(a.badge === 1 && b.badge === 1 && a.items[0].sub && a.items[0].view === 'stmts' && a.items[0].params.month === '2027-01', 'T5：badge＝則數；帶 sub、view、params', a);
  const mix = sb.engFeeAlertItems_({
    drafts: [{ month: '2026-12' }, { month: '2027-01' }],
    unpaid: [{ id: 'ES-A', store: '示範竹北店', month: '2027-01', dueOn: '2027-02-18' }, { id: 'ES-B', store: '示範新豐店', month: '2027-01', dueOn: '2027-02-19' }],
    waitFees: [{ id: 'EF-A', store: '示範竹北店', title: '冷藏櫃壓縮機更換', createdOn: '2027-02-19', feeOn: '2027-02-10' }, { id: 'EF-B', store: '示範竹北店', title: '示範乙', createdOn: '2027-02-15', feeOn: '2027-02-01' }]
  }, '2027-02-19');
  eq(mix.items.map((i) => i.level + '|' + i.text), [
    'error|已過 1/5，2026 年 12 月對帳單還有 1 張沒確認',
    'error|已過 2/5，1 月對帳單還有 1 張沒確認',
    'warn|示範竹北店 1 月對帳單逾期未付（1 天）',
    'warn|示範竹北店：冷藏櫃壓縮機更換 等加盟主簽回（第 1 天）',
    'warn|示範竹北店：示範乙 等加盟主簽回（第 4 天）'
  ],'[提醒] 兩個月的草稿各一則（error 在前；不同年又不是上個月的加年份）；逾期未付每張一則（到期當天的不算）；等簽回每筆一則（當天建＝第 1 天）');
  eq(mix.badge, 5, '[提醒] badge＝error＋warn 則數');
  eq(sb.engFeeAlertItems_({}, '2027-02-19'), { badge: 0, items: [] }, '[提醒] 沒有東西 → badge 0、空');
  eq(sb.engFeeMonthLabel_('2026-12', '2027-01-04'), '12 月', '[提醒] 上個月跨年仍寫「12 月」');
  eq(sb.engFeeMonthLabel_('2025-11', '2027-01-04'), '2025 年 11 月', '[提醒] 更早又不同年 → 加年份');
}

// ════════════════════════════════════════════════════════════════════
// 3.4 狀態擋點（純函式）
// ════════════════════════════════════════════════════════════════════
{
  const g = (a, s) => { const r = sb.engStmtGate_(a, { state: s }); return r ? r.error : 'ok'; };
  eq(['draft', 'confirmed', 'paid', 'void'].map((s) => g('confirm', s)), ['ok', 'bad_state', 'bad_state', 'bad_state'], '[擋點] 確認：只有草稿');
  eq(['draft', 'confirmed', 'paid', 'void'].map((s) => g('void', s)), ['ok', 'ok', 'bad_state', 'bad_state'], '[擋點] 作廢：草稿、已確認可以；已付不能直接作廢（M6）');
  eq(sb.engStmtGate_('void', { state: 'paid' }).message, '已登錄付款，要先撤回付款', '[擋點] 已付作廢的訊息');
  eq(['draft', 'confirmed', 'paid', 'void'].map((s) => g('pay', s)), ['bad_state', 'ok', 'bad_state', 'bad_state'], '[擋點] 登錄付款：只有已確認');
  eq(['draft', 'confirmed', 'paid', 'void'].map((s) => g('unpay', s)), ['bad_state', 'bad_state', 'ok', 'bad_state'], '[擋點] 撤回付款：只有已付');
}

// ════════════════════════════════════════════════════════════════════
// 用真的 action：P2～P4、S5、台灣時間 23:59／00:00 的月份歸屬
// ════════════════════════════════════════════════════════════════════
{
  const A = w.admin;
  const P = (a, p) => w.post(a, p || {}, A);
  ok(P('engSetup').ok && P('engExtSetup', { feature: 'fee' }).ok, '[前置] 初始化第一批與 fee 功能');
  const I = 'EI-MJC300-0001';
  ok(P('engPriceSave', { id: I, item_id: I, name: '冷氣清洗', unit: '台', cat: '冷氣', price: 1200, eff_from: '2026-01-01' }).ok, '[前置] 冷氣清洗 1,200 生效 2026-01-01');
  const site = P('engExtMe').data.sites.find((s) => s.kind === 'store').site;
  const F = 'EF-MJC300-0001';
  const f = P('engFeeSave', { id: F, site, title: '示範冷氣清洗', fee_on: '2026-12-20', lines: [{ item_id: I, qty: 1, price: 1200 }] });
  ok(f.ok && f.data.fee.lines[0].price === 1200 && f.data.fee.lines[0].tablePrice === 1200 && f.data.fee.total === 1200, 'P2：1/20 開的費用用 1,200（快照）', f);
  const B = 'EI-MJC300-0002';
  const set = P('engPriceSet', { id: B, item_id: I, price: 1500, eff_from: '2027-02-01', note: '示範調價' });
  ok(set.ok && set.data.item.next && set.data.item.next.price === 1500, '[前置] 2027-02-01 起 1,500', set);
  const g1 = P('engFeeGet', { id: F }).data.fee;
  ok(g1.lines[0].price === 1200 && g1.lines[0].tablePrice === 1200 && g1.total === 1200, 'P2：改價後那筆費用仍 1,200（快照不變）', g1.lines);
  const dup = P('engPriceSet', { id: 'EI-MJC300-0003', item_id: I, price: 1600, eff_from: '2027-02-01' });
  ok(dup.ok === false && dup.error === 'price_dup_date' && dup.field === 'eff_from', 'P3：再新增一個 2027-02-01 的版本 → price_dup_date', dup);
  const at = (d) => P('engPriceList', { at: d }).data.items.find((x) => x.itemId === I).price;
  eq([at('2027-01-31'), at('2027-02-01'), at('2025-12-31')], [1200, 1500, null], 'P1（真的 action）：1/31 1,200；2/1 1,500；2025-12-31 null');
  // 用 1,500 開一筆（fee_on 2/1 之後）再作廢版本 B
  w.setToday('2027-01-20');
  const F2 = 'EF-MJC300-0002';
  const f2 = P('engFeeSave', { id: F2, site, title: '示範二月清洗', fee_on: '2027-02-02', lines: [{ item_id: I, qty: 1, price: 1500 }] });
  ok(f2.ok && f2.data.fee.lines[0].tablePrice === 1500, '[前置] 2/2 的費用帶到單價表 1,500', f2);
  const v = P('engPriceVoid', { id: B, ver: set.data.ver, reason: '示範：價格打錯' });
  ok(v.ok && v.data.item.next === null, 'P4：作廢版本 B', v);
  eq(at('2027-02-01'), 1200, 'P4：2/1 以後回到 1,200');
  const g2 = P('engFeeGet', { id: F2 }).data.fee;
  ok(g2.lines[0].price === 1500 && g2.lines[0].tablePrice === 1500 && g2.total === 1500, 'P4：已用 1,500 開的費用不變', g2.lines);
  // S5：今天 2/1，要產生 2 月 → bad_month
  w.setToday('2027-02-01');
  const s5 = P('engStmtGenerate', { month: '2027-02' });
  ok(s5.ok === false && s5.error === 'bad_month' && s5.message === '只能產生已經過完的月份', 'S5：今天 2/1，要產生 2 月 → bad_month', s5);
  eq(P('engStmtGenerate', { month: '2027-01' }).ok, true, 'S5：同一天產生 1 月可以');
  // 台灣時間的月份歸屬：2027-01-31 23:59（台北）＝ 15:59Z；2027-02-01 00:00（台北）＝ 16:00Z
  w.clock.ms = Date.parse('2027-01-31T15:59:00Z');
  eq(sb.engToday_(), '2027-01-31', '[台灣時間] 1/31 23:59（台北）→ 今天 1/31');
  eq(P('engStmtGenerate', { month: '2027-01' }).error, 'bad_month', '[台灣時間] 1/31 23:59 → 1 月還沒過完，產生 1 月 → bad_month');
  eq(P('engStmtGenerate', { month: '2026-12' }).ok, true, '[台灣時間] 1/31 23:59 → 上個月是 12 月');
  w.clock.ms = Date.parse('2027-01-31T16:00:00Z');
  eq(sb.engToday_(), '2027-02-01', '[台灣時間] 2/1 00:00（台北，UTC 仍是 1/31）→ 今天 2/1');
  eq(P('engStmtGenerate', { month: '2027-01' }).ok, true, '[台灣時間] 2/1 00:00 → 可以產生 1 月');
  eq([sb.engFeeTaipeiDate_('2027-01-31T15:59:59.000Z'), sb.engFeeTaipeiDate_('2027-01-31T16:00:00.000Z'), sb.engFeeTaipeiDate_('2028-02-28T16:00:00.000Z'), sb.engFeeTaipeiDate_('bad')], ['2027-01-31', '2027-02-01', '2028-02-29', ''], '[台灣時間] 建立時間換成台北日期（等簽回第幾天用）：15:59Z＝當天、16:00Z＝隔天、閏日');
  // 排程函式也用台北日期判斷「上個月」
  w.clock.ms = Date.parse('2027-02-28T15:59:00Z');
  const j1 = sb.engFeeMonthJob_();
  ok(j1.ok && j1.data.skipped === 'done' && j1.data.month === '2027-01', '[台灣時間] 排程 2/28 23:59（台北）→ 上個月＝1 月（已做過 → done）', j1);
  w.clock.ms = Date.parse('2027-02-28T16:00:00Z');
  const j2 = sb.engFeeMonthJob_();
  ok(j2.ok && j2.data.month === '2027-02' && Array.isArray(j2.data.created), '[台灣時間] 排程 3/1 00:00（台北，UTC 仍是 2/28）→ 產生 2 月', j2);
  ok(j2.data.created.length === 0 && j2.data.skipped.length === 0, '[台灣時間] 2 月沒有已簽回的費用 → 三個空陣列（S6 的形狀）', j2.data);
}

console.log('\n通過 ' + passed + ' / 失敗 ' + failed + '（共 ' + (passed + failed) + '）');
process.exit(failed ? 1 : 0);
