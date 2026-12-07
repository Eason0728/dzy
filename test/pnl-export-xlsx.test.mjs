/**
 * 損益設定頁「匯出 Excel」（modules/pnl/views/export-xlsx-lib.js）：
 * 用 SheetJS（vendor/xlsx.full.min.js）真的寫出 xlsx、再讀回來驗：分頁名與順序、本月損益各類小計＝畫面（buildSheet）同月同店的數、
 * 金額是數值格式、明細分頁＝舊 CSV（buildEntriesCsvRows）逐列相同。全部假資料。
 * 要把範例檔存下來看：node test/pnl-export-xlsx.test.mjs --keep <資料夾>（預設不存）。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildSheet } from '../modules/pnl/views/month-lib.js';
import { buildEntriesCsvRows, numCell } from '../modules/pnl/views/settings-lib.js';
import { buildPnlCsvRows } from '../modules/pnl/views/dashboard-lib.js';
import { buildMonthAoa, buildDetailAoa, buildWorkbook, workbookBytes, sheetNameOf, xlsxFilename, statusLabel, buildPnlTableAoa, PNL_TABLE_LAST, unprefix } from '../modules/pnl/views/export-xlsx-lib.js';

const XLSX = (() => { const m = { exports: {} }; new Function('module', 'exports', fs.readFileSync(new URL('../modules/pnl/vendor/xlsx.full.min.js', import.meta.url), 'utf8'))(m, m.exports); return m.exports; })();

let n = 0;
const t = (name, fn) => { fn(); n++; console.log('PASS ' + name); };
const A = (acc_id, block, name, mode, params, in_pnl) => ({ acc_id, block, name, mode, params: params || {}, active: true, in_pnl: in_pnl !== false, sort: Number(acc_id.slice(1)) });
const E = (acc_id, amount, source, extra) => Object.assign({ row_id: 'r' + acc_id, acc_id, amount, source: source || '手動', split_months: 1, void: false }, extra || {});
const M = '2026-11';

const ACCS = [A('A001', '營收', '內用外帶其他', '匯入'), A('A002', '營收', 'UE 營收', '匯入'), A('A006', '營收', '營業額', '公式', {}, false),
  A('A007', '食材', '鮮味嘉-火鍋料類+油條', '手動'), A('A008', '食材', '沒用過', '手動'),
  A('A020', '食材', '食材-上月庫存', '手動', { carry_from: 'A021' }), A('A021', '食材', '食材-本月庫存', '手動', { sign: -1 }),
  A('A030', '包材', '金采-包材', '手動'),
  A('A031', '人事', '薪資-正職', '連接器'), A('A032', '人事', '計時薪資/PT', '連接器'),
  A('A050', '可控', '雜費(現金)', '手動'), A('A051', '可控', 'foodpanda-抽成(32%)', '公式', { formula: 'A002*0.32' }),
  A('A084', '不可控', '租金', '固定'), A('A090', '營業外收入', '利息', '手動')];
const data = {
  status: '草稿', manual_fixed: [], prefill: {}, suggest: {}, prev: { accounts: { A007: 50 } },
  entries: [E('A001', 90000, '匯入:POS自動'), E('A002', 10000, '匯入:POS自動'), E('A007', 12345.5), E('A020', 3000, '上月結轉'), E('A021', 2500), E('A030', 800),
    E('A031', 20000, '連接器:薪資計算'), E('A050', 1200), E('A084', 15000, '固定'), E('A090', 30)],
  result: {
    accounts: { A001: 90000, A002: 10000, A006: 100000, A007: 12345.5, A020: 3000, A021: -2500, A030: 800, A031: 20000, A032: 0, A050: 1200, A051: 3200, A084: 15000, A090: 30 },
    blocks: { 營收: 100000, 食材: 12845.5, 包材: 800, 人事: 20000, 可控: 4400, 不可控: 15000, 營業稅: 5000, 營業外收入: 30 },
    net_profit: 41984.5, pending: ['A032'], estimates: {}
  }
};
const sheet = buildSheet({ data, accounts: ACCS, month: M, thisMonth: M });
const stores = { S01: { store_id: 'S01', name: '光復店', brand: '鼎兆元' }, S02: { store_id: 'S02', name: '南昌/店', brand: '鼎兆元' } };
const entries = [
  { store_id: 'S01', month: M, acc_id: 'A007', amount: 12345.5, split_months: 1, source: '手動', note: '含運', created_by: 'u1', created_at: '2026-11-03 10:00:00', void: false },
  { store_id: 'S01', month: M, acc_id: 'A050', amount: '1200', split_months: 3, source: '手動', note: '=危險', created_by: 'u1', created_at: '2026-11-04 10:00:00', void: false },
  { store_id: 'S01', month: M, acc_id: 'A050', amount: 'abc', split_months: 0, source: '手動', note: '', created_by: 'u2', created_at: '2026-11-05 10:00:00', void: true },
  { store_id: 'S02', month: M, acc_id: 'A030', amount: 800, split_months: 1, source: '匯入:進貨系統', note: '', created_by: 'sys', created_at: '2026-11-06 10:00:00', void: false }];
const names = {}; ACCS.forEach((a) => { names[a.acc_id] = a.name; });
const csvRows = buildEntriesCsvRows(entries, { accountName: (id) => names[id] || id, storeName: (id) => stores[id].name, storeBrand: (id) => stores[id].brand });

const build = (monthSheets) => {
  const bytes = workbookBytes(XLSX, buildWorkbook(XLSX, monthSheets, buildDetailAoa(csvRows)));
  assert.ok(bytes.byteLength > 0);
  return { bytes, wb: XLSX.read(bytes, { type: 'array', cellNF: true }) };
};
const build2 = (monthSheets, lastAoa, last) => {
  const bytes = workbookBytes(XLSX, buildWorkbook(XLSX, monthSheets, lastAoa, last));
  return { bytes, wb: XLSX.read(bytes, { type: 'array', cellNF: true }) };
};
const aoaOf = (wb, name) => XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: '' });
const one = build([{ name: '本月損益', aoa: buildMonthAoa(sheet, { storeName: '光復店', month: M, status: data.status, values: data.result.accounts }) }]);

t('單店：分頁順序＝本月損益、明細；是 zip 格式的 xlsx', () => {
  assert.deepEqual(one.wb.SheetNames, ['本月損益', '明細']);
  assert.equal(String.fromCharCode(one.bytes[0], one.bytes[1]), 'PK');
});
t('檔名：沿用 csvFilename 規則，只換副檔名', () => {
  assert.equal(xlsxFilename('明細', '光復店', M), '明細_光復店_2026-11.xlsx');
  assert.equal(xlsxFilename('明細', '全部', M), '明細_全部_2026-11.xlsx');
  assert.equal(xlsxFilename('明細', 'a/b:c', M), '明細_a_b_c_2026-11.xlsx');
});
t('本月損益：標題、狀態、表頭，大項順序與畫面一致', () => {
  const r = aoaOf(one.wb, '本月損益');
  assert.equal(r[0][0], '光復店　2026-11　本月損益');
  assert.equal(r[1][1].startsWith('填寫中，尚未定稿'), true);
  assert.deepEqual(r[3], ['大項', '分組', '項目', '金額', '占收入', '說明']);
  const order = [];
  r.slice(4).forEach((x) => { if (x[0] && x[0] !== '總計' && order[order.length - 1] !== x[0]) order.push(x[0]); });
  assert.deepEqual(order, sheet.groups.map((g) => g.title));
  assert.deepEqual(order, ['營業收入', '食材', '包材', '人事', '可控費用', '不可控費用', '營業稅', '其他收入']);
});
t('本月損益：每個大項的「小計」＝畫面上同月同店的大項合計；細項在小計前面', () => {
  const r = aoaOf(one.wb, '本月損益').slice(4);
  sheet.groups.forEach((g) => {
    const idx = [];
    r.forEach((x, i) => { if (x[0] === g.title) idx.push(i); });
    const sub = r[idx[idx.length - 1]];
    assert.equal(sub[2], '小計');
    assert.equal(sub[3], Math.round(g.sum * 100) / 100, g.title + ' 小計');
    if (g.title === '可控費用') {   // 沒有庫存的大項：細項加總＝小計
      const items = idx.slice(0, -1).map((i) => r[i]).filter((x) => x[3] !== '');
      assert.ok(items.length >= 2);
      assert.ok(Math.abs(items.reduce((a, x) => a + x[3], 0) - g.sum) < 0.011, g.title + ' 細項加總');
    }
  });
  const food = r.filter((x) => x[0] === '食材');
  assert.equal(food[food.length - 1][2], '小計');
  assert.ok(food.length > 2);
  assert.equal(food[food.length - 1][3], 12845.5);
});
t('本月損益：隱藏的空科目照畫面規則（沒用過的、營業額合計）不出現；細項名稱用畫面顯示名', () => {
  const names2 = aoaOf(one.wb, '本月損益').map((x) => x[2]);
  assert.ok(!names2.includes('沒用過') && !names2.includes('營業額'));
  assert.ok(names2.includes('鮮味嘉') && names2.includes('foodpanda 抽成') && names2.includes('食材庫存盤點'));
});
t('本月損益：總計列＝畫面「收入、支出、營業稅、其他收入、淨利」', () => {
  const r = aoaOf(one.wb, '本月損益').filter((x) => x[0] === '總計');
  assert.deepEqual(r.map((x) => x[2]), sheet.lines.map((l) => l[0]));
  assert.deepEqual(r.map((x) => x[3]), sheet.lines.map((l) => l[1]));
  assert.deepEqual(r.map((x) => x[3]), [100000, -53045.5, -5000, 30, 41984.5]);
  assert.equal(r[4][5], '已扣營業稅、加其他收入');
  assert.equal(r[1][4], 0.53);   // 支出占收入（畫面 53%）
});
t('本月損益：金額是數值格式（千分位），不是文字', () => {
  const ws = one.wb.Sheets['本月損益'];
  const cells = Object.keys(ws).filter((k) => /^D\d+$/.test(k) && Number(k.slice(1)) > 4);
  assert.ok(cells.length > 10);
  const nums = cells.filter((k) => ws[k].t === 'n');
  assert.ok(nums.length >= cells.length - 2);
  nums.forEach((k) => assert.equal(ws[k].z, '#,##0;-#,##0'));
});
t('明細：表頭與逐列內容＝舊 CSV（buildEntriesCsvRows）；金額、分攤月數、認列金額是數值，空白維持空白', () => {
  const r = aoaOf(one.wb, '明細');
  assert.equal(r.length, csvRows.length);
  assert.deepEqual(r[0], csvRows[0]);
  assert.equal(r[0].length, 14);
  csvRows.forEach((row, i) => row.forEach((c, j) => {
    const got = r[i][j];
    if (i > 0 && (j === 4 || j === 6) && c !== '') assert.equal(numCell(got, 2), c, `第 ${i} 列第 ${j} 欄`);
    else if (i > 0 && j === 5 && c !== '') assert.equal(String(got), c);
    else assert.equal(got, unprefix(c), `第 ${i} 列第 ${j} 欄`);   // 文字格：只差 CSV 防注入前綴
  }));
  assert.equal(r[3][4], '');          // 金額壞掉的那筆：金額、認列金額留空
  assert.equal(r[3][12], '金額格式錯');
  assert.equal(csvRows[2][8], "'=危險");   // CSV 版有防注入前綴
  assert.equal(r[2][8], '=危險');          // xlsx 版拿掉前綴，讀回仍是文字
  const ws = one.wb.Sheets['明細'];
  assert.equal(ws.E2.t, 'n'); assert.equal(ws.F2.t, 'n'); assert.equal(ws.G2.t, 'n'); assert.equal(ws.A2.t, 's');
});
t('文字以 = + - @ 開頭：xlsx 寫成字串儲存格（t=s，不是公式），讀回原文字，沒有多的單引號', () => {
  const bad = ['=SUM(A1)', '+1', '-5 補差額', '@cmd', ' =x', '|x'];
  const rows = [['備註']].concat(bad.map((x) => { const e = buildEntriesCsvRows([{ store_id: 'S01', month: M, acc_id: 'A050', amount: 1, split_months: 1, source: '手動', note: x, created_by: '', created_at: '', void: false }], { storeName: (id) => id })[1]; return e; }));
  const noteCol = 8;
  const aoa = buildDetailAoa([buildEntriesCsvRows([], {})[0]].concat(rows.slice(1)));
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'x');
  const back = XLSX.read(workbookBytes(XLSX, wb), { type: 'array' }).Sheets.x;
  bad.forEach((x, i) => {
    const cell = back[XLSX.utils.encode_cell({ r: i + 1, c: noteCol })];
    assert.equal(cell.t, 's', x); assert.equal(cell.v, x); assert.equal(cell.f, undefined);
  });
  assert.equal(unprefix("'已經有的單引號"), "'已經有的單引號");
});
t('損益表下載（比較走勢頁）：第一頁本月損益，最後一頁「損益表」＝原損益表 CSV 的列，金額欄是數值', () => {
  const pr = buildPnlCsvRows(ACCS, data.result);
  const b = build2([{ name: '本月損益', aoa: buildMonthAoa(sheet, { storeName: '光復店', month: M, status: data.status, values: data.result.accounts }) }], buildPnlTableAoa(pr), PNL_TABLE_LAST);
  assert.deepEqual(b.wb.SheetNames, ['本月損益', '損益表']);
  const r = aoaOf(b.wb, '損益表');
  assert.equal(r.length, pr.length);
  assert.deepEqual(r[0], pr[0]);
  pr.forEach((row, i) => row.forEach((c, j) => {
    if (i > 0 && j === 4 && c !== '') assert.equal(numCell(r[i][j], 2), c);
    else assert.equal(r[i][j], unprefix(c));
  }));
  assert.equal(b.wb.Sheets['損益表'].E2.t, 'n');
  assert.equal(r[r.length - 1][2], '稅後淨利'); assert.equal(r[r.length - 1][4], 41984.5);
  // 第一頁與設定頁匯出的第一頁是同一份
  assert.deepEqual(aoaOf(b.wb, '本月損益'), aoaOf(one.wb, '本月損益'));
});
t('全部門市：每家門市一個「本月損益-店名」分頁，放在明細前面；Excel 不能用的字元換掉、超長截斷、重名加序號', () => {
  const s2 = buildSheet({ data: Object.assign({}, data, { status: '定稿' }), accounts: ACCS, month: M, thisMonth: M });
  const all = build([
    { name: '本月損益-光復店', aoa: buildMonthAoa(sheet, { storeName: '光復店', month: M, status: '草稿' }) },
    { name: '本月損益-南昌/店', aoa: buildMonthAoa(s2, { storeName: '南昌/店', month: M, status: '定稿' }) },
    { name: '本月損益-南昌_店', aoa: [[{ t: 's', v: '讀取失敗：逾時' }]] }]);
  assert.deepEqual(all.wb.SheetNames, ['本月損益-光復店', '本月損益-南昌_店', '本月損益-南昌_店(2)', '明細']);
  assert.equal(aoaOf(all.wb, '本月損益-南昌_店')[1][1], '已定稿');
  assert.equal(sheetNameOf('本月損益-' + '長'.repeat(40), {}).length, 31);
  assert.equal(statusLabel('無'), '還沒開始填');
});
t('自己清單的單位（庫存兩格、實際耗用淨利）：總計列多出「這個月用掉的庫存」「實際耗用淨利」，與畫面同一份', () => {
  const OWN = [A('A201', '營收', '新竹光復店', '手動', { group: '營業收入' }), A('A211', '可控', '中鼎系統', '手動', { group: '雜項支出', fee: 1 }),
    A('A231', '包材', '制服－上個月', '手動', { group: '庫存', carry_from: 'A232', pair: 'A232' }), A('A232', '包材', '制服－這個月', '手動', { group: '庫存', sign: -1, pair: 'A231' })];
  const so = buildSheet({ data: {
    status: '定稿', own_accounts: true, accounts: OWN, entries: [E('A201', 5000), E('A211', 400), E('A231', 1000, '上月結轉'), E('A232', 900)], suggest: {}, prefill: {}, prev: null, subs: [],
    result: { accounts: { A201: 5000, A211: 401, A231: 1000, A232: -900 }, blocks: { 營收: 5000, 可控: 401, 包材: 100 }, net_profit: 4499, pending: [] } }, accounts: [], month: M, thisMonth: M });
  const so_vals = { A201: 5000, A211: 401, A231: 1000, A232: -900 };
  const b = build([{ name: '本月損益', aoa: buildMonthAoa(so, { storeName: '小辛辣總部', month: M, status: '定稿', values: so_vals }) }]);
  const r = aoaOf(b.wb, '本月損益');
  const tot = r.filter((x) => x[0] === '總計');
  assert.deepEqual(tot.map((x) => [x[2], x[3]]), so.lines.map((l) => [l[0], l[1]]));
  assert.ok(tot.some((x) => x[2] === '實際耗用淨利' && x[3] === 4499));
  assert.equal(tot.find((x) => x[2] === '淨利')[5], '');   // 有庫存資料：畫面主數字是耗用淨利，淨利列不再重複說明
  assert.equal(tot.find((x) => x[2] === '實際耗用淨利')[5], '畫面上的「耗用淨利」（算進庫存後）');
  assert.equal(r.find((x) => x[0] === '庫存盤點' && x[2] === '小計')[3], 100);   // 自己清單的「庫存」大項畫面顯示「庫存盤點」
  assert.equal(r.find((x) => x[2] === '制服')[5], '上個月 1,000，這個月 900');
  assert.equal(r.find((x) => x[2] === '制服')[3], 100);   // 庫存兩格相加＝這個月用掉的
  assert.equal(aoaOf(one.wb, '本月損益').find((x) => x[2] === '食材庫存盤點')[3], 500);
});

t('庫存盤點帶入的列（#172，kind=inv）：分頁上的文字與畫面一致，金額＝兩格相加', () => {
  const d = Object.assign({}, data, { inventory: { driven: { A021: '門市盤點' }, prev_status: '定稿' } });
  const sh = buildSheet({ data: d, accounts: ACCS, month: M, thisMonth: M });
  const row = sh.groups.flatMap((g) => g.sections.flatMap((x) => x.rows)).find((x) => x.id === 'A021');
  assert.equal(row.kind, 'inv');
  const b = build([{ name: '本月損益', aoa: buildMonthAoa(sh, { storeName: '光復店', month: M, status: '草稿', values: d.result.accounts }) }]);
  const r = aoaOf(b.wb, '本月損益').find((x) => x[2] === '食材庫存盤點');
  assert.equal(r[3], 500);
  assert.equal(r[5], '上個月 3,000，這個月 2,500；自動：門市盤點');
  // 沒有庫存資料的店：淨利列沿用畫面小字
  assert.equal(aoaOf(one.wb, '本月損益').find((x) => x[0] === '總計' && x[2] === '淨利')[5], '已扣營業稅、加其他收入');
});

const keep = process.argv.indexOf('--keep');
if (keep > 0) {
  const dir = path.resolve(process.argv[keep + 1]);
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, xlsxFilename('明細', '光復店', M));
  fs.writeFileSync(f, one.bytes);
  console.log('範例檔已存：' + f);
}
console.log('\n' + n + ' passed');
