/**
 * 損益試算「庫存盤點」（2026-12-07）：inventory-lib.js 純函式＋本月損益頁的庫存盤點列（month-lib buildSheet）
 *   金額一律是後端算好的；這裡驗排版、提醒、匯出表、輸入檢查、改名（只改顯示）。
 */
import assert from 'node:assert/strict';
import { parseQty, visibleOptions, qtyText, diffInfo, lastText, statusLine, storeCatTarget, exportRows, exportFilename, jobFinished, taipeiTime } from '../modules/pnl/views/inventory-lib.js';
import { buildSheet, stockName, partName } from '../modules/pnl/views/month-lib.js';
import manifest from '../modules/pnl/manifest.js';
import { PNL_PAGES, PNL_ACTIONS } from '../modules/pnl/bridge.js';

let n = 0;
const t = (name, fn) => { fn(); n++; console.log('PASS ' + name); };

t('數量／單價：小數最多 4 位、空白＝沒盤、負數與文字擋', () => {
  assert.deepEqual(parseQty('3.5'), { value: 3.5 });
  assert.deepEqual(parseQty('0.3333'), { value: 0.3333 });
  assert.deepEqual(parseQty('１，０００'), { value: 1000 });
  assert.deepEqual(parseQty(''), { value: null });
  assert.deepEqual(parseQty('0'), { value: 0 });
  assert.match(parseQty('0.33333').error, /最多 4 位小數/);
  assert.match(parseQty('-1').error, /^數量不能填負數/);
  assert.match(parseQty('abc', '單價').error, /^單價只能填數字/);
  assert.equal(qtyText(0.3333), '0.3333');
  assert.equal(qtyText(1000), '1,000');
  assert.equal(qtyText(null), '');
});

t('總部下拉選單：只列已有的組，kind new（新建一組庫存盤點）不列；舊資料已選的 new 只留它自己', () => {
  const opts = [{ acc_id: 'A1', name: '食材庫存盤點', kind: 'pair' }, { acc_id: 'A3', name: '制服', kind: 'pair' }, { acc_id: 'X9', name: '影印費', kind: 'new' }, { acc_id: 'X8', name: '郵電費', kind: 'new' }];
  assert.deepEqual(visibleOptions(opts, '').map((o) => o.name), ['食材庫存盤點', '制服']);
  assert.deepEqual(visibleOptions(opts, 'A1').map((o) => o.name), ['食材庫存盤點', '制服']);
  assert.deepEqual(visibleOptions(opts, 'X9').map((o) => o.name), ['食材庫存盤點', '制服', '影印費']);
  assert.deepEqual(visibleOptions(undefined, ''), []);
});

t('差異提醒：用後端的 diff_warn；上月沒盤、這個月沒盤不比', () => {
  // 手算：12 月 1,275 → 1 月 500：(500−1275)/1275＝−60.8% → −61%，標黃
  assert.deepEqual(diffInfo({ counted: true, total: 500, prev_total: 1275, diff_warn: true }), { text: '上月 1,275，-61%', warn: true });
  // 手算：1,000 → 1,200＝+20%，不標
  assert.deepEqual(diffInfo({ counted: true, total: 1200, prev_total: 1000, diff_warn: false }), { text: '上月 1,000，+20%', warn: false });
  assert.deepEqual(diffInfo({ counted: false, total: 0, prev_total: 1000 }), { text: '', warn: false });
  assert.deepEqual(diffInfo({ counted: true, total: 10, prev_total: null }), { text: '', warn: false });
  assert.deepEqual(diffInfo({ counted: true, total: 10, prev_total: 0 }), { text: '上月 0', warn: false });
});

t('上月格與頁首：期初、上月尚未定稿、定稿鎖住、沿用上月品項', () => {
  assert.equal(lastText({ last_amount: 1275, last_source: '上月結轉' }), '1,275');
  assert.equal(lastText({ last_amount: 2000, last_source: '期初' }), '2,000（期初）');
  assert.equal(lastText({ last_amount: null, last_note: '上月尚未定稿' }), '上月尚未定稿');
  assert.match(statusLine({ status: '定稿', mode: 'hq' }), /已定稿/);
  assert.match(statusLine({ status: '草稿', mode: 'hq', template_from: '2026-12', materialized: false }), /沿用 2026-12 的分類與品項（單價照舊、數量空白）/);
  assert.equal(statusLine({ status: '草稿', mode: 'hq', template_from: null, materialized: true }), '');
  assert.equal(storeCatTarget({ acc_id: 'A021', acc_name: '食材庫存盤點', auto: true }), '食材庫存盤點（自動配對）');
  assert.equal(storeCatTarget({ acc_id: '', acc_name: '不計入' }), '不計入');
});

const HQ = {
  store_id: 'S10', month: '2026-12', mode: 'hq', status: '草稿', total: 1925,
  cats: [
    { cat_id: 'c1', name: '食材', acc_name: '食材庫存盤點', counted: true, total: 1275, prev_total: null, items: [
      { name: '牛肉', unit: '公斤', price: 250, qty: 3.5, amount: 875, note: '冷凍庫' }, { name: '高麗菜', unit: '顆', price: 40, qty: 10, amount: 400, note: '' }] },
    { cat_id: 'c2', name: '包材', acc_name: '包材庫存盤點', counted: true, total: 650, prev_total: null, items: [
      { name: '外帶盒', unit: '個', price: 2.5, qty: 120, amount: 300, note: '' }, { name: '筷子', unit: '雙', price: 0.35, qty: null, amount: null, note: '' }] }],
  groups: [{ name: '食材庫存盤點', last_amount: 2000, last_source: '期初', counted: true, now_amount: 1275 }, { name: '包材庫存盤點', last_amount: null, last_note: '上月尚未定稿', counted: true, now_amount: 650 }]
};

t('匯出 Excel 表：每個分類一段、數字留數字、沒盤留空、最後各組上月／本月與合計', () => {
  const rows = exportRows(HQ, '鼎兆元總部');
  assert.deepEqual(rows[0], ['庫存盤點', '鼎兆元總部', '2026-12', '未定稿']);
  assert.deepEqual(rows.filter((r) => r[0] === '牛肉')[0], ['牛肉', '公斤', 250, 3.5, 875, '冷凍庫']);
  assert.deepEqual(rows.filter((r) => r[0] === '筷子')[0], ['筷子', '雙', 0.35, '', '', '']);
  assert.deepEqual(rows.filter((r) => r[0] === '小計').map((r) => r[4]), [1275, 650]);
  assert.deepEqual(rows.filter((r) => /庫存盤點$/.test(r[0]) && r.length === 3), [['食材庫存盤點', 2000, 1275], ['包材庫存盤點', '上月尚未定稿', 650]]);
  assert.deepEqual(rows[rows.length - 1], ['合計', '', 1925]);
  const st = exportRows({ store_id: 'S01', month: '2026-12', mode: 'store', status: '定稿', store: { finish: { at: '2026-12-30T15:00:00Z' } }, cats: [{ name: '清潔用品', total: 80, acc_id: '' }], groups: [] }, '光復');
  assert.deepEqual(st.filter((r) => r[0] === '清潔用品')[0], ['清潔用品', 80, '不計入']);
  assert.equal(exportFilename('鼎兆元 總部/央廚', '2026-12'), '庫存盤點_鼎兆元_總部_央廚_2026-12.xlsx');
});

t('重新抓取：只認按下去之後結束的工作；台北時間', () => {
  assert.equal(jobFinished({ status: 'done', at: '2026-12-07T10:00:05Z' }, '2026-12-07T10:00:00Z'), true);
  assert.equal(jobFinished({ status: 'done', at: '2026-12-07T09:00:00Z' }, '2026-12-07T10:00:00Z'), false);
  assert.equal(jobFinished({ status: 'queued', at: '' }, ''), false);
  assert.equal(jobFinished(null, ''), false);
  assert.equal(taipeiTime('2026-11-30T18:50:22.104Z'), '2026-12-01 02:50');
  assert.equal(taipeiTime('x'), '');
});

const A = (acc_id, block, name, mode, params) => ({ acc_id, block, name, mode, params: params || {}, active: true, in_pnl: true, sort: Number(acc_id.slice(1)) });
const E = (acc_id, amount, source) => ({ row_id: 'r' + acc_id + amount, acc_id, amount, source: source || '手動', split_months: 1, void: false });
const ACC = [A('A001', '營收', '內用外帶其他', '匯入'), A('A020', '食材', '食材-上月庫存', '手動', { carry_from: 'A021', pair: 'A021' }), A('A021', '食材', '食材-本月庫存', '手動', { sign: -1, pair: 'A020' }),
  A('A029', '包材', '包材-上月庫存', '手動', { carry_from: 'A030' }), A('A030', '包材', '包材-本月庫存', '手動', { sign: -1 })];
const rowsOf = (s) => Object.fromEntries(s.groups.flatMap((g) => g.sections.flatMap((x) => x.rows.map((r) => [r.id, r]))));

t('本月損益：庫存盤點帶入的組只能看（上月尚未定稿、還沒盤點）；沒在用的組照舊可以填；中項叫「庫存盤點」', () => {
  const data = { status: '草稿', accounts: ACC, entries: [E('A001', 1000, '匯入:POS自動'), E('A021', 1275, '庫存盤點'), E('A029', 300)],
    result: { accounts: { A001: 1000, A020: 0, A021: 0, A029: 300, A030: 0 }, blocks: { 營收: 1000, 食材: 0, 包材: 300 }, net_profit: 700, pending: [] },
    inventory: { driven: { A021: '庫存盤點' }, last_of: { A020: 'A021' }, prev_status: '草稿' } };
  const s = buildSheet({ data, accounts: ACC, month: '2026-12', thisMonth: '2026-12' });
  const r = rowsOf(s);
  assert.equal(r.A021.kind, 'inv');
  assert.equal(r.A021.name, '食材庫存盤點');
  assert.equal(r.A021.nowAmount, 1275);
  assert.equal(r.A021.lastNote, '上月尚未定稿');
  assert.equal(r.A030.kind, 'stock');   // 包材沒在用盤點：照舊兩格自己填
  assert.equal(r.A030.name, '包材庫存盤點');
  const food = s.groups.filter((g) => g.key === '食材')[0];
  assert.deepEqual(food.sections.filter((x) => x.key).map((x) => [x.key, x.name]), [['庫存', '庫存盤點']]);
  // 門市：還沒完成盤點 → 提示
  const st = buildSheet({ data: Object.assign({}, data, { entries: [E('A020', 500, '上月結轉')], inventory: { driven: { A021: '門市盤點' }, last_of: { A020: 'A021' }, prev_status: '定稿' } }), accounts: ACC, month: '2026-12', thisMonth: '2026-12' });
  const x = rowsOf(st).A021;
  assert.equal(x.kind, 'inv');
  assert.equal(x.nowNote, '本月尚未完成盤點');
  assert.equal(x.nowAmount, null);
  assert.equal(x.last.amount, 500);
  assert.equal(x.lastNote, '');
  // 沒有 inventory（沒在用）→ 跟以前一樣是 stock
  assert.equal(rowsOf(buildSheet({ data: Object.assign({}, data, { inventory: undefined, entries: [] }), accounts: ACC, month: '2026-12', thisMonth: '2026-12' })).A021.kind, 'stock');
  assert.equal(partName('庫存'), '庫存盤點');
  assert.equal(partName('雜項'), '雜項');
  assert.equal(stockName('制服－這個月'), '制服');
});

t('分頁與白名單：庫存盤點看級就看得到；getInventory／saveInventory 在代轉清單', () => {
  assert.deepEqual(PNL_PAGES[1], ['inventory', '庫存盤點']);
  assert.ok(manifest.views.filter((v) => v.id === 'inventory')[0].requires.includes('pnl.read'));
  assert.ok(PNL_ACTIONS.includes('getInventory') && PNL_ACTIONS.includes('saveInventory'));
});

console.log(n + ' passed');
