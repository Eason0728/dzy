/**
 * 上月庫存沒有實際金額 → 定稿前先擋下說明（2026-12-30；後端 getMonth 的 opening_missing，正本 mala-pnl-auto gas/inventory.js）。
 * 只加提醒：金額欄位、待補清單不動；舊後端沒有 opening_missing 時畫面與原本相同。
 */
import assert from 'node:assert/strict';
import { buildSheet, finalizeLists, openingBlocks, staleCarries, estimateApplied } from '../modules/pnl/views/month-lib.js';
import { exportRows as buildExportRows, lastText, canEstimate, estimateMissing } from '../modules/pnl/views/inventory-lib.js';
import * as ops from '../modules/pnl/views/settings-ops.js';

let n = 0;
const t = (name, fn) => { fn(); n++; console.log('PASS ' + name); };
const A = (acc_id, block, name, mode, params) => ({ acc_id, block, name, mode, params: params || {}, active: true, in_pnl: true, sort: Number(acc_id.slice(1)) });
const E = (acc_id, amount, source) => ({ row_id: 'r' + acc_id, acc_id, amount, source: source || '手動', split_months: 1, void: false });
const ACC = [A('A001', '營收', '內用外帶其他', '匯入'), A('A020', '食材', '食材-上月庫存', '手動', { carry_from: 'A021' }), A('A021', '食材', '食材-本月庫存', '手動', { sign: -1 })];
const MSG = '「食材庫存盤點」這個月有盤點金額，但上個月的庫存只有 0、沒有實際金額。';
const gap = (o) => Object.assign({ last_id: 'A020', now_id: 'A021', name: '食材庫存盤點', reason: 'PREV_AMOUNT', has_zero: true, driven: true, prev_month: '2026-11', prev_status: '草稿', message: MSG }, o);
const data = (extra) => Object.assign({ status: '草稿', entries: [E('A001', 100, '匯入:POS自動'), E('A020', 0, '確認為0'), E('A021', 20, '門市盤點')], prev: null, prefill: {},
  inventory: { driven: { A021: '門市盤點' }, last_of: { A020: 'A021' }, prev_status: '草稿' },
  result: { accounts: { A001: 100, A020: 0, A021: -20 }, blocks: { 營收: 100, 食材: -20 }, net_profit: 120, pending: [] } }, extra || {});
const rowOf = (d) => buildSheet({ data: d, accounts: ACC, month: '2026-12', thisMonth: '2027-01' }).groups.flatMap((g) => g.sections.flatMap((s) => s.rows)).filter((r) => r.id === 'A021')[0];

t('列上說明：上個月是 0／還沒有金額；沒有 opening_missing（舊後端）或已定稿就不寫', () => {
  assert.equal(rowOf(data({ opening_missing: [gap()] })).pairNote, '上個月的庫存是 0、不是實際盤點金額，淨利會多算，補好才能定稿');
  const manual = data({ inventory: null, entries: [E('A001', 100, '匯入:POS自動'), E('A021', 20)], opening_missing: [gap({ has_zero: false, driven: false })] });
  assert.equal(rowOf(manual).pairNote, '上個月的庫存還沒有金額，淨利會多算，補好才能定稿');
  assert.equal(rowOf(data()).pairNote, undefined);
  assert.equal(rowOf(data({ status: '定稿', opening_missing: [gap()] })).pairNote, undefined);
});
t('成對只填一格：原本那句和不能定稿的提醒都看得到', () => {
  const d = data({ entries: [E('A001', 100, '匯入:POS自動'), E('A021', 20, '門市盤點')], opening_missing: [gap({ has_zero: false })] });
  assert.equal(rowOf(d).pairNote, '上個月、這個月兩格都有金額才會算，這個月的金額目前沒算進去；上個月的庫存還沒有金額，補好才能定稿');
});
t('反過來（上月有、本月沒盤）：過去的月份才在列上講；這個月還沒過完不講；系統補的 0 一律講', () => {
  const entries = [E('A001', 100, '匯入:POS自動'), E('A020', 30, '上月結轉')];
  const at = (o, thisMonth, more) => { const d = data({ inventory: null, entries: entries.concat(more || []), opening_missing: [gap(Object.assign({ reason: 'NOW_MISSING', has_zero: false, driven: false }, o))] });
    return buildSheet({ data: d, accounts: ACC, month: '2026-12', thisMonth }).groups.flatMap((g) => g.sections.flatMap((s) => s.rows)).filter((r) => r.id === 'A021')[0].pairNote; };
  assert.equal(at({}, '2027-01'), '這個月的盤點還沒有金額，淨利會少算，補好才能定稿');
  assert.equal(at({}, '2026-12'), undefined);
  assert.equal(at({ has_zero: true }, '2026-12', [E('A021', 0, '確認為0')]), '這個月的盤點是 0、不是實際盤點金額，淨利會少算，補好才能定稿');
});
t('上月格缺、本月也還沒盤：過去的月份才講；這個月還沒過完不講；本月已經盤出 0 就講；選填成對講「多算」', () => {
  const at = (o, thisMonth, more) => { const d = data({ inventory: null, entries: [E('A001', 100, '匯入:POS自動')].concat(more || []), opening_missing: [gap(Object.assign({ has_zero: false, driven: false }, o))] });
    return buildSheet({ data: d, accounts: ACC, month: '2026-12', thisMonth }).groups.flatMap((g) => g.sections.flatMap((s) => s.rows)).filter((r) => r.id === 'A021')[0].pairNote; };
  const text = '上個月的庫存還沒有金額，淨利會多算，補好才能定稿';
  assert.equal(at({ now_blank: true }, '2027-01'), text);
  assert.equal(at({ now_blank: true }, '2026-12'), undefined);
  assert.equal(at({ now_blank: false }, '2026-12', [E('A021', 0)]), text);
  assert.equal(at({ reason: 'NOW_MISSING', now_blank: true, uncalc: true }, '2027-01', [E('A020', 30, '上月結轉')]), '這個月的盤點還沒有金額，淨利會多算，補好才能定稿');
});
t('估計值：列上小字、可標記的格子（只有自己填、大於 0 的；上個月有盤點金額時上月格不給標）', () => {
  const row = (entries, more) => rowOf(data(Object.assign({ inventory: null, inventory_estimates: [], entries: [E('A001', 100, '匯入:POS自動')].concat(entries) }, more || {})));
  let r = row([E('A020', 30, '上月結轉'), E('A021', 20)]);
  assert.equal(r.estNote, undefined);
  assert.deepEqual(r.marks, [{ id: 'A021', to: true, which: '這個月' }]);
  r = row([E('A020', 30, '上月結轉'), E('A021', 20)], { inventory_estimates: [{ acc_id: 'A020', carried: true }, { acc_id: 'A021', carried: false }] });
  assert.equal(r.estNote, '上個月、這個月是估計值，沒有實際盤點');
  assert.deepEqual(r.marks, [{ id: 'A021', to: false, which: '這個月' }]);
  assert.deepEqual(row([E('A020', 30), E('A021', 20)]).marks.map((m) => m.id), ['A020', 'A021']);
  assert.deepEqual(row([E('A020', 30), E('A021', 20)], { prev: { accounts: { A021: -30 } } }).marks.map((m) => m.id), ['A021']);
  assert.deepEqual(row([E('A020', 0), E('A021', 0, '確認為0')]).marks, []);
  assert.deepEqual(rowOf(data({ inventory_estimates: [{ acc_id: 'A020', carried: false }] })).marks, [], '盤點帶入的列不在這裡標');
  assert.equal(rowOf(data({ inventory_estimates: [{ acc_id: 'A020', carried: false }] })).estNote, '上個月是估計值，沒有實際盤點');
});
t('估計值：舊後端（沒回 inventory_estimates）不畫按鈕；上月真的盤出 0 也不給標上月格；上月已有盤點的估計值不給「改成實際盤點」', () => {
  const row = (more) => rowOf(data(Object.assign({ inventory: null, entries: [E('A001', 100, '匯入:POS自動'), E('A020', 30), E('A021', 20)] }, more)));
  assert.deepEqual(row({}).marks, []);
  assert.deepEqual(row({ inventory_estimates: [] }).marks.map((m) => m.id), ['A020', 'A021']);
  assert.deepEqual(row({ inventory_estimates: [], inventory_prev_counted: ['A021'], prev: { accounts: { A021: 0 } } }).marks.map((m) => m.id), ['A021']);
  assert.deepEqual(row({ inventory_estimates: [{ acc_id: 'A020', carried: false }], inventory_prev_counted: ['A021'] }).marks.map((m) => m.id), ['A021']);
});
t('估計值：送出後重讀，清單裡真的有（沒有）才算成功；庫存盤點頁同一個規則，舊後端不畫欄位', () => {
  assert.equal(estimateApplied({ inventory_estimates: [{ acc_id: 'A021' }] }, 'A021', true), true);
  assert.equal(estimateApplied({ inventory_estimates: [] }, 'A021', true), false);
  assert.equal(estimateApplied({}, 'A021', true), false);
  assert.equal(estimateApplied({ inventory_estimates: [] }, 'A021', false), true);
  assert.equal(estimateApplied({ inventory_estimates: [{ acc_id: 'A021' }] }, 'A021', false), false);
  assert.equal(estimateMissing({ groups: [{ now_id: 'A021', last_estimate: true }] }, 'A021', 'last_estimate'), '');
  assert.match(estimateMissing({ groups: [{ now_id: 'A021' }] }, 'A021', 'now_estimate'), /沒有標成估計值/);
  assert.deepEqual([canEstimate({ can_estimate: true }), canEstimate({}), canEstimate(null)], [true, false, false]);
});
t('估計值過期（上個月才補盤）：列上講清楚要換掉，這個月還沒過完也講', () => {
  const d = data({ inventory: null, entries: [E('A001', 100, '匯入:POS自動'), E('A020', 1234), E('A021', 20)], inventory_estimates: [{ acc_id: 'A020', carried: false }],
    opening_missing: [gap({ has_zero: false, outdated: { from: 1234, to: 8000 } })] });
  assert.equal(buildSheet({ data: d, accounts: ACC, month: '2026-12', thisMonth: '2026-12' }).groups.flatMap((g) => g.sections.flatMap((s) => s.rows)).filter((r) => r.id === 'A021')[0].pairNote,
    '「上個月」還是之前的估計值，上個月現在的盤點是 8,000，換掉才能定稿');
});
t('庫存盤點頁：估計值寫在上月格與匯出表', () => {
  assert.equal(lastText({ last_amount: 2000, last_source: '期初', last_estimate: true }), '2,000（估計值）');
  const rows = buildExportRows({ store: '總部', month: '2026-12', status: '草稿', cats: [], groups: [{ name: '食材庫存盤點', last_amount: 2000, last_estimate: true, counted: false, now_amount: null, now_estimate: 1500 }, { name: '包材庫存盤點', last_amount: 5, counted: true, now_amount: 6 }] }, '總部');
  assert.deepEqual(rows.filter((x) => /材庫存盤點$/.test(String(x[0])) && x.length > 1), [['食材庫存盤點', 2000, 1500, '上月、本月是估計值'], ['包材庫存盤點', 5, 6]]);
});
t('舊結轉提醒：有才列、已定稿不列', () => {
  assert.deepEqual(staleCarries(data()), []);
  assert.equal(staleCarries(data({ carry_stale: [{ message: 'x' }] })).length, 1);
  assert.deepEqual(staleCarries(data({ status: '定稿', carry_stale: [{ message: 'x' }] })), []);
});
t('只加說明：拿掉 opening_missing 後整頁內容（金額、還缺、待補分組）相同', () => {
  const strip = (d) => { const s = buildSheet({ data: d, accounts: ACC, month: '2026-12', thisMonth: '2027-01' }); s.groups.forEach((g) => g.sections.forEach((x) => x.rows.forEach((r) => { delete r.pairNote; }))); return s; };
  assert.deepEqual(strip(data({ opening_missing: [gap()] })), strip(data()));
  assert.deepEqual(finalizeLists(data({ opening_missing: [gap()] }), ACC), finalizeLists(data(), ACC));
});
t('openingBlocks：沒有資料、舊後端、已定稿都回空的', () => {
  assert.deepEqual(openingBlocks(null), []);
  assert.deepEqual(openingBlocks(data()), []);
  assert.deepEqual(openingBlocks(data({ status: '定稿', opening_missing: [gap()] })), []);
  assert.equal(openingBlocks(data({ opening_missing: [gap()] })).length, 1);
});
t('庫存盤點頁：上月格只有「確認為 0」時不顯示 0，顯示說明', () => {
  assert.equal(lastText({ last_amount: null, last_source: '確認為0', last_note: '上月尚未定稿' }), '上月尚未定稿');
});
t('設定→月份作業：有缺就列原因、不給勾 0、定稿鈕不能按；沒缺照舊', () => {
  const month = Object.values(ops).flatMap((v) => (Array.isArray(v) ? v : [v])).filter((v) => v && v.id === 'month')[0];
  assert.ok(month, '找得到月份作業區塊');
  const html = (gaps, stale) => month.render({ esc: (x) => String(x), data: { stores: [{ store_id: 'S01', name: '甲店', active: true }], accounts: ACC },
    ops: { msgs: {}, finZero: {}, fin: { store_id: 'S01', month: '2026-12', status: '草稿', pending: ['A020'], gaps, stale } } });
  const bad = html([gap()]), ok = html([]), old = html([], [{ message: '上個月的金額還是舊的' }]);
  assert.ok(old.includes('上個月的金額還是舊的') && !/data-role="pnl-fin-do" disabled/.test(old), '舊結轉只提醒、不擋');
  assert.ok(bad.includes(MSG) && !bad.includes('data-f="fin-zero"') && /data-role="pnl-fin-do" disabled/.test(bad));
  assert.ok(ok.includes('data-f="fin-zero"') && !/data-role="pnl-fin-do" disabled/.test(ok));
});

console.log('\n' + n + ' 項通過');
