/**
 * 損益畫面說明字（2026-12-30）：淨利卡講還缺幾項沒算進去、庫存只有一格有金額要講沒算進去、
 * 沿用按鈕寫分幾個月、當日損益寫跟上面淨利算法不同、「怎麼估的」講換算方式。只加字，金額欄位不動。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildSheet, netCard, missingCount, prefillLabel, prefillSplitNote } from '../modules/pnl/views/month-lib.js';
import { buildMonthAoa } from '../modules/pnl/views/export-xlsx-lib.js';
import { summary, howGroups } from '../modules/pnl/views/daily-lib.js';

let n = 0;
const t = (name, fn) => { fn(); n++; console.log('PASS ' + name); };
const A = (acc_id, block, name, mode, params, in_pnl) => ({ acc_id, block, name, mode, params: params || {}, active: true, in_pnl: in_pnl !== false, sort: Number(acc_id.slice(1)) });
const E = (acc_id, amount, source) => ({ row_id: 'r' + acc_id, acc_id, amount, source: source || '手動', split_months: 1, void: false });
const rowsOf = (sheet) => Object.fromEntries(sheet.groups.flatMap((g) => g.sections.flatMap((s) => s.rows.map((r) => [r.id, r]))));
const M = '2026-12';
const fmt = (v) => String(v);

const ACC = [A('A001', '營收', '內用外帶其他', '匯入'), A('A007', '食材', '鮮味嘉', '手動'),
  A('A020', '食材', '食材-上月庫存', '手動', { carry_from: 'A021' }), A('A021', '食材', '食材-本月庫存', '手動', { sign: -1 }),
  A('A023', '包材', '總公司帳單', '手動', {}, false), A('A065', '可控', '水費', '手動'), A('A083', '不可控', '蚊蟲防治', '手動')];
const data = (result, extra) => Object.assign({ status: '草稿', entries: [E('A001', 1000, '匯入:POS自動')], prev: { accounts: { A007: 1, A023: 1, A065: 1, A083: 1 } }, prefill: {},
  result: Object.assign({ accounts: { A001: 1000 }, blocks: { 營收: 1000 }, net_profit: 1000, pending: ['A007', 'A023', 'A065', 'A083'] }, result) }, extra || {});
const sheetOf = (d) => buildSheet({ data: d, accounts: ACC, month: M, thisMonth: M });

t('淨利卡：還缺而且沒有估算代打的項數要寫出來；有估算的不算在內', () => {
  const none = sheetOf(data({}));
  assert.equal(none.unpriced, 4);
  assert.equal(netCard(none, fmt).small, '已扣營業稅、加其他收入，還缺的 4 項沒算進去');
  const some = sheetOf(data({ estimates: { A065: 30 }, cost_estimate_basis: { A065: { source: 'utility_daily_avg' } } }));
  assert.equal(some.unpriced, 3);
  assert.equal(netCard(some, fmt).small, '已扣營業稅、加其他收入，含估算，還缺的項目有 3 項沒算進去');
});
t('淨利卡：食材／包材整塊估算涵蓋的科目不算沒算進去；不計入小計的總公司帳單照算沒進去', () => {
  const s = sheetOf(data({ block_estimates: { 食材: { acc_ids: ['A007'] }, 包材: { acc_ids: ['A023'] } } }));
  assert.equal(s.unpriced, 3);
});
t('淨利卡：沒有還缺就不寫；自己清單、沒庫存資料的單位只寫還缺', () => {
  assert.equal(netCard(sheetOf(data({ pending: [] })), fmt).small, '已扣營業稅、加其他收入');
  assert.equal(netCard({ own: true, net: 1, real: null, estimated: false, unpriced: 2, missing: [1, 2] }, fmt).small, '還缺的 2 項沒算進去');
});

const inv = (entries, driven) => sheetOf(data({ pending: [] }, { entries, prev: { accounts: { A021: 1 } }, prefill: { A021: { month: '2026-11', amount: 1, split_months: 1 } }, inventory: driven === false ? null : { driven: { A021: '門市盤點' }, last_of: { A020: 'A021' }, prev_status: '草稿' } }));
const stockNote = (s) => s.groups.flatMap((g) => g.sections.flatMap((x) => x.rows)).filter((r) => r.id === 'A021')[0].pairNote;
t('庫存盤點帶入：只有一格有金額＝寫沒算進去；兩格都有或都沒有不寫；上月確認為0 算有', () => {
  assert.equal(stockNote(inv([E('A021', 840, '門市盤點')])), '上個月、這個月兩格都有金額才會算，這個月的金額目前沒算進去');
  assert.equal(stockNote(inv([E('A020', 500, '上月結轉')])), '上個月、這個月兩格都有金額才會算，上個月的金額目前沒算進去');
  assert.equal(stockNote(inv([E('A020', 500, '上月結轉'), E('A021', 840, '門市盤點')])), undefined);
  assert.equal(stockNote(inv([E('A020', 0, '確認為0'), E('A021', 840, '門市盤點')])), undefined);
  assert.equal(stockNote(inv([])), undefined);
});
t('庫存：共用科目手填那兩格（沒有 pair）只填一格本來就會算，不寫', () => {
  assert.equal(stockNote(inv([E('A021', 840)], false)), undefined);
});
t('庫存：Excel 說明欄帶同一句', () => {
  const s = inv([E('A021', 840, '門市盤點')]);
  const row = buildMonthAoa(s, { storeName: '假店', month: M, status: '草稿' }).filter((r) => r.length === 6 && r[2].v === '食材庫存盤點')[0];
  assert.ok(row[5].v.includes('這個月的金額目前沒算進去'), row[5].v);
});
t('沿用按鈕：分幾個月算的要寫出來，一個月的照舊', () => {
  assert.equal(prefillLabel({ month: '2026-09', amount: 1234, split_months: 2 }, M), '沿用 9 月 1,234');
  assert.equal(prefillSplitNote({ split_months: 2 }), '（分 2 個月算）');
  assert.equal(prefillLabel({ month: '2025-12', amount: 5 }, M), '沿用 2025 年 12 月 5');
  assert.equal(prefillSplitNote({ split_months: 1 }), '');
  assert.equal(prefillSplitNote({}), '');
});

t('還缺項數（本月損益、比較走勢共用）：庫存兩格都缺、只缺一格都算 1 項，兩格都有算 0', () => {
  const count = (pending) => {
    const args = { data: data({ pending }, { prev: { accounts: { A020: 1, A021: 1 } } }), accounts: ACC, month: M, thisMonth: M };
    assert.equal(missingCount(args), buildSheet(args).missing.length);
    return missingCount(args);
  };
  assert.equal(count(['A020', 'A021']), 1);
  assert.equal(count(['A020']), 1);
  assert.equal(count(['A021']), 1);
  assert.equal(count([]), 0);
  assert.ok(readFileSync(new URL('../modules/pnl/views/dashboard.js', import.meta.url), 'utf8').includes('missingCount({ data, accounts, month, thisMonth: nowMonth() })'), '比較走勢用同一支');
});

const day = { date: '2026-12-01', pos: 'ok', blocks: { 營收: 100 }, net_profit: 10 };
const daily = (extra) => Object.assign({ status: '草稿', d: 1, n: 31, through: '2026-12-01', days: [day], mtd: { blocks: { 營收: 100 }, net_profit: 10 }, items: {}, notes: [] }, extra || {});
t('當日損益：草稿寫跟上面淨利算法不同，定稿不寫', () => {
  assert.match(summary(daily()).vsMonth, /^和上面的淨利算法不同.*兩個數字可能不一樣。$/);
  assert.equal(summary(daily({ finalized: true })).vsMonth, '');
});
t('怎麼估的：有估算組才帶換算說明；沒有估算不帶', () => {
  const g = howGroups(daily({ items: { A065: { kind: 'estimate', value: 100, basis: { source: 'recent_month', month: '2026-09', month_raw: 200, month_days: 30, days: 1 } }, A001: { kind: 'prorate', value: 1, basis: {} } } }), (id) => id);
  const by = Object.fromEntries(g.map((x) => [x.key, x]));
  assert.match(by.estimate.hint, /可能和列上「沿用」按鈕的整筆金額不同/);
  assert.match(by.estimate.hint, /下面只列用以前月份估的項目，已有實際金額的不在這裡。$/);
  assert.equal(by.prorate.hint, undefined);
  assert.equal(by.estimate.lines.length, 1);
});

console.log('\n' + n + ' 項通過');
