/**
 * 損益設定頁「匯出 Excel」（modules/pnl/views/export-xlsx-lib.js）：
 * 用 SheetJS（vendor/xlsx.full.min.js）真的寫出 xlsx、再讀回來驗：分頁名與順序、本月損益各類小計＝畫面（buildSheet）同月同店的數、
 * 金額是數值格式、明細分頁＝舊 CSV（buildEntriesCsvRows）逐列相同。全部假資料。
 * 要把範例檔存下來看：node test/pnl-export-xlsx.test.mjs --keep <資料夾>（預設不存；styled-*.xlsx 是有版面、有顏色的版本，可用 Quick Look 看）。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildSheet } from '../modules/pnl/views/month-lib.js';
import { buildEntriesCsvRows, numCell } from '../modules/pnl/views/settings-lib.js';
import { buildPnlCsvRows } from '../modules/pnl/views/dashboard-lib.js';
import { buildMonthAoa, buildDetailAoa, buildWorkbook, workbookBytes, sheetNameOf, xlsxFilename, statusLabel, buildPnlTableAoa, PNL_TABLE_LAST, unprefix, buildErrorAoa, COLORS, GROUP_COLORS, BRANDS, brandPalette } from '../modules/pnl/views/export-xlsx-lib.js';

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
  assert.deepEqual(r.map((x) => x[4]), [1, 0.53, 0.05, 0, 0.42], '總計列占收入：收入100%、支出與營業稅取絕對值（與畫面一致）、淨利 41984.5/100000＝0.42（留到 0.1%）');
});
t('本月損益：金額是數值格式（千分位），不是文字', () => {
  const ws = one.wb.Sheets['本月損益'];
  const cells = Object.keys(ws).filter((k) => /^D\d+$/.test(k) && Number(k.slice(1)) > 4 && ws[k].v !== '');   // 空白格（大項標題列、沒金額的細項）不算
  assert.ok(cells.length > 10);
  const nums = cells.filter((k) => ws[k].t === 'n');
  assert.equal(nums.length, cells.length);
  nums.forEach((k) => assert.ok(ws[k].z === '#,##0;[Red]-#,##0' || ws[k].z === '#,##0;-#,##0', k + ' ' + ws[k].z));   // 負數紅字；淨利列改用底色／字色表示正負，不疊紅字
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


// ======================================================================= 版面與顏色（xlsx-js-style 才寫得進樣式；上面的測試用 SheetJS 社群版，資料一樣）
const XS = (() => { const m = { exports: {} }; new Function('module', 'exports', fs.readFileSync(new URL('../modules/pnl/vendor/xlsx-js-style.min.js', import.meta.url), 'utf8'))(m, m.exports); return m.exports; })();
const dataNeg = Object.assign({}, data, { status: '定稿', result: Object.assign({}, data.result, { net_profit: -12345 }) });
const sheetNeg = buildSheet({ data: dataNeg, accounts: ACCS, month: M, thisMonth: M });
const OWN = [A('A201', '營收', '新竹光復店', '手動', { group: '營業收入' }), A('A211', '可控', '中鼎系統', '手動', { group: '雜項支出', fee: 1 }),
  A('A231', '包材', '制服－上個月', '手動', { group: '庫存', carry_from: 'A232', pair: 'A232' }), A('A232', '包材', '制服－這個月', '手動', { group: '庫存', sign: -1, pair: 'A231' })];
const ownVals = { A201: 5000, A211: 401, A231: 1000, A232: -900 };
const sheetOwn = buildSheet({ data: { status: '定稿', own_accounts: true, accounts: OWN, entries: [E('A201', 5000), E('A211', 400), E('A231', 1000, '上月結轉'), E('A232', 900)], suggest: {}, prefill: {}, prev: null, subs: [],
  result: { accounts: ownVals, blocks: { 營收: 5000, 可控: 401, 包材: 100 }, net_profit: 4499, pending: [] } }, accounts: [], month: M, thisMonth: M });
const AT = '2026-12-08 15:30';
const msheet = (name, sh, store, status, vals) => ({ name, aoa: buildMonthAoa(sh, { storeName: store, month: M, status, values: vals, downloadedAt: AT }) });
const styledBytes = (monthSheets, lastAoa, last) => workbookBytes(XS, buildWorkbook(XS, monthSheets, lastAoa || buildDetailAoa(csvRows), last));
const msheetB = (name, sh, store, status, vals, brand) => ({ name, aoa: buildMonthAoa(sh, { storeName: store, month: M, status, values: vals, downloadedAt: AT, brand }) });
const BRAND_FX = { mala: ['麻的小辛辣', '小辛辣'], mzt: ['墨竹亭', '墨竹亭'], dzy: ['鼎兆元', '總部'] };
const FXB = {};
Object.keys(BRAND_FX).forEach((k) => { FXB[k] = styledBytes([msheetB('本月損益', sheet, BRAND_FX[k][0], '草稿', data.result.accounts, BRAND_FX[k][1])], buildDetailAoa(csvRows, BRAND_FX[k][1])); });
const FX = {
  single: styledBytes([msheet('本月損益', sheet, '光復店', '草稿', data.result.accounts)]),
  all: styledBytes([msheetB('本月損益-光復店', sheet, '光復店', '草稿', data.result.accounts, '鼎兆元'), msheetB('本月損益-南昌店', sheetNeg, '南昌店', '定稿', dataNeg.result.accounts, '墨竹亭'),
    msheetB('本月損益-小辛辣總部', sheetOwn, '小辛辣總部', '定稿', ownVals, '小辛辣'), { name: '本月損益-逾時店', aoa: buildErrorAoa('逾時店', M, '逾時', '小辛辣') }]),
  pnl: styledBytes([msheet('本月損益', sheet, '光復店', '草稿', data.result.accounts)], buildPnlTableAoa(buildPnlCsvRows(ACCS, data.result)), PNL_TABLE_LAST)
};

// 讀回樣式：直接解 xlsx 裡的 styles.xml 與 sheet xml（不靠函式庫的讀取）
const zipText = (bytes) => { const z = XS.CFB.read(bytes, { type: 'array' }); const o = {}; z.FullPaths.forEach((p, i) => { if (/\.(xml|rels)$/.test(p)) o[p.replace(/^Root Entry\//, '')] = new TextDecoder('utf-8').decode(z.FileIndex[i].content); }); return o; };
const blocks = (xml, tag, item) => { const m = xml.match(new RegExp('<' + tag + '[ >][\\s\\S]*?</' + tag + '>')); return m ? (m[0].match(new RegExp('<' + item + '(?: [^>]*?)?(?:/>|>[\\s\\S]*?</' + item + '>)', 'g')) || []) : []; };
function styleReader(bytes, sheetNo) {
  const f = zipText(bytes), st = f['xl/styles.xml'], sh = f['xl/worksheets/sheet' + sheetNo + '.xml'];
  const fonts = blocks(st, 'fonts', 'font'), fills = blocks(st, 'fills', 'fill'), borders = blocks(st, 'borders', 'border'), xfs = blocks(st, 'cellXfs', 'xf');
  const numFmts = {}; (st.match(/<numFmt [^>]*\/>/g) || []).forEach((x) => { numFmts[x.match(/numFmtId="(\d+)"/)[1]] = x.match(/formatCode="([^"]*)"/)[1].replace(/&amp;/g, '&'); });
  const attr = (x, a) => { const m = x.match(new RegExp(' ' + a + '="([^"]*)"')); return m ? m[1] : null; };
  const style = (ref) => {
    const m = sh.match(new RegExp('<c r="' + ref + '"[^>]*>')); if (!m) return null;
    const xf = xfs[Number(attr(m[0], 's') || 0)], font = fonts[Number(attr(xf, 'fontId'))], fill = fills[Number(attr(xf, 'fillId'))], border = borders[Number(attr(xf, 'borderId'))];
    const fg = fill.match(/<fgColor rgb="FF([0-9A-F]{6})"/);
    return { bold: /<b\/>|<b /.test(font), sz: Number(font.match(/<sz val="([^"]+)"/)[1]), color: (font.match(/<color rgb="FF([0-9A-F]{6})"/) || [])[1] || null, fill: fg ? fg[1] : null,
      numFmt: numFmts[attr(xf, 'numFmtId')] || ({ 9: '0%' })[attr(xf, 'numFmtId')] || attr(xf, 'numFmtId'), align: (xf.match(/horizontal="(\w+)"/) || [])[1] || null, wrap: /wrapText="(1|true)"/.test(xf), indent: Number((xf.match(/indent="(\d+)"/) || [])[1] || 0),
      top: (border.match(/<top style="(\w+)"/) || [])[1] || null, bottom: (border.match(/<bottom style="(\w+)"/) || [])[1] || null, left: (border.match(/<left style="(\w+)"/) || [])[1] || null };
  };
  return { style, files: f, sheetXml: sh };
}
const lum = (hex) => { const c = [0, 2, 4].map((i) => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const sbook = XS.read(FX.single, { type: 'array', cellNF: true });
const R = styleReader(FX.single, 1);
const rowNo = (name, pred) => aoaOf(sbook, name).findIndex(pred) + 1;   // Excel 列號（1 起算）

t('版面：資料不變——有樣式的檔案讀回的資料，與沒樣式版（SheetJS 社群版寫的）逐格相同（只多了狀態列右邊的下載時間）', () => {
  const a = aoaOf(sbook, '本月損益'), b = aoaOf(one.wb, '本月損益');
  assert.equal(a.length, b.length);
  a.forEach((r, i) => assert.deepEqual(r.slice(0, 5), b[i].slice(0, 5), '第 ' + (i + 1) + ' 列'));
  assert.equal(a[1][5], '下載時間 ' + AT);
  assert.deepEqual(aoaOf(sbook, '明細'), aoaOf(one.wb, '明細'));
  assert.equal(sbook.Sheets['本月損益'].D6.t, 'n');
});
t('版面：標題列合併 A1:F1、粗體 16pt、鼎兆元深藍底白字（沒指定品牌）；狀態列小字灰色，下載時間在右邊', () => {
  assert.ok(sbook.Sheets['本月損益']['!merges'].some((m) => m.s.r === 0 && m.s.c === 0 && m.e.r === 0 && m.e.c === 5));
  const s = R.style('A1');
  assert.deepEqual([s.bold, s.sz, s.fill, s.color], [true, 16, '1E4470', 'FFFFFF']);
  assert.equal(R.style('F1').fill, '1E4470');   // 合併範圍內的格子也上底色
  const st = R.style('B2'), dl = R.style('F2');
  assert.ok(st.sz <= 9 && st.color === '5B6672' && dl.sz <= 9 && dl.align === 'right');
});
t('版面：表頭列（大項｜分組｜項目｜金額｜占收入｜說明）品牌色底粗體置中（沒指定品牌＝鼎兆元深藍、白字）；明細分頁表頭也是', () => {
  const h = rowNo('本月損益', (r) => r[0] === '大項');
  assert.equal(h, 4);
  'ABCDEF'.split('').forEach((c) => { const s = R.style(c + h); assert.deepEqual([s.bold, s.fill, s.color, s.align], [true, '1E4470', 'FFFFFF', 'center']); });
  const D = styleReader(FX.single, 2);
  for (let i = 0; i < 14; i++) { const s = D.style(String.fromCharCode(65 + i) + '1'); assert.deepEqual([s.bold, s.fill, s.color], [true, '1E4470', 'FFFFFF']); }
  assert.equal(D.style('A2').fill, null);   // 明細的內容列不加底色（只動表頭）
});
t('版面：標題列與表頭依門市品牌換色——小辛辣辣椒紅（白字）、墨竹亭薄荷綠（深藍字）、鼎兆元／總部／無品牌／未知品牌深藍（白字）；明細分頁表頭跟著該店', () => {
  assert.deepEqual([brandPalette('麻的小辛辣').main, brandPalette('小辛辣').main, brandPalette('墨竹亭').main, brandPalette('鼎兆元').main, brandPalette('總部').main, brandPalette('').main, brandPalette(undefined).main, brandPalette('新品牌').main],
    ['E43D26', 'E43D26', '86C4BE', '1E4470', '1E4470', '1E4470', '1E4470', '1E4470']);
  const want = { mala: ['E43D26', 'FFFFFF', 'F09C84'], mzt: ['86C4BE', '1F3A6E', 'CDE7E4'], dzy: ['1E4470', 'FFFFFF', '9DB5D1'] };
  Object.keys(FXB).forEach((k) => {
    const r = styleReader(FXB[k], 1), d = styleReader(FXB[k], 2);
    ['A1', 'F1', 'A4', 'C4', 'F4'].forEach((c) => { const s = r.style(c); assert.equal(s.fill, want[k][0], k + ' ' + c); });
    assert.equal(r.style('A1').color, want[k][1], k + ' 標題字'); assert.equal(r.style('D4').color, want[k][1], k + ' 表頭字');
    assert.equal(r.style('A1').bottom, 'medium');
    assert.ok(r.files['xl/styles.xml'].includes('rgb="FF' + want[k][2] + '"'), k + ' 標題下細線色');
    assert.deepEqual([d.style('A1').fill, d.style('N1').fill, d.style('A1').color], [want[k][0], want[k][0], want[k][1]], k + ' 明細表頭');
    assert.equal(r.style('A5').fill, GROUP_COLORS.營業收入.head);   // 大項色不隨品牌變
  });
  // 全部門市：每店分頁各用自己的品牌色（鼎兆元、墨竹亭、小辛辣、錯誤分頁沿用該店品牌）；明細表頭用鼎兆元深藍
  const exp = ['1E4470', '86C4BE', 'E43D26', 'E43D26'];
  exp.forEach((c, i) => assert.equal(styleReader(FX.all, i + 1).style('A1').fill, c, '全部門市第 ' + (i + 1) + ' 頁'));
  assert.equal(styleReader(FX.all, 5).style('A1').fill, '1E4470');
});
t('版面：每個大項一個專屬色——標題列淺底粗體、小計列更淡底粗體＋上框線＋同色字；細項縮排、無底色', () => {
  const r = aoaOf(sbook, '本月損益');
  const seen = [];
  sheet.groups.forEach((g) => {
    const gc = GROUP_COLORS[g.title];
    const head = r.findIndex((x, i) => i > 3 && x[0] === g.title && x[2] === '') + 1;
    const sub = r.findLastIndex((x) => x[0] === g.title && x[2] === '小計') + 1;
    const hs = R.style('A' + head), ss = R.style('C' + sub), sd = R.style('D' + sub);
    assert.deepEqual([hs.fill, hs.color, hs.bold], [gc.head, gc.ink, true], g.title + ' 標題列');
    assert.ok(sbook.Sheets['本月損益']['!merges'].some((m) => m.s.r === head - 1 && m.e.c === 5), g.title + ' 標題列合併');
    assert.deepEqual([ss.fill, ss.color, ss.bold, ss.top], [gc.sub, gc.ink, true, 'thin'], g.title + ' 小計列');
    assert.equal(sd.numFmt, '#,##0;[Red]-#,##0');
    assert.equal(sd.align, 'right');
    assert.ok(head < sub);
    seen.push(gc.head);
    if (sub - head > 1) { const item = R.style('C' + (head + 1)); assert.ok(item.indent >= 1 && item.fill === null, g.title + ' 細項'); }
  });
  assert.equal(new Set(seen).size, seen.length, '每個大項的色不同');
  assert.equal(R.style('F' + rowNo('本月損益', (x) => x[2] === '雜費')).wrap, true);   // 說明欄自動換行
});
t('版面：大項的色票淺底上的字對比 ≥ 4.5（WCAG AA）；表頭白字壓深藍、淨利列的字壓底色也一樣', () => {
  Object.keys(GROUP_COLORS).forEach((k) => { const c = GROUP_COLORS[k]; assert.ok(contrast(c.ink, c.head) >= 4.5, k + ' 標題 ' + contrast(c.ink, c.head).toFixed(2)); assert.ok(contrast(c.ink, c.sub) >= 4.5, k + ' 小計'); assert.ok(contrast('5B6672', 'FFFFFF') >= 4.5); });
  assert.equal(Object.keys(GROUP_COLORS).length, 8);
  Object.keys(BRANDS).forEach((k) => { const b = BRANDS[k]; assert.ok(contrast(b.ink, b.main) >= 3, k + ' 大字（標題 16pt、本月損益表頭 14pt 粗體）'); });
  assert.ok(contrast(BRANDS.mzt.ink, BRANDS.mzt.main) >= 4.5 && contrast(BRANDS.dzy.ink, BRANDS.dzy.main) >= 4.5);   // 這兩色連一般字體也過 AA（辣椒紅上白字 4.2:1，只過大字標準）
  assert.equal(R.style('D4').sz, 14);
  assert.ok(contrast(BRANDS.mzt.ink, BRANDS.mzt.main) >= 4.5 && contrast('FFFFFF', BRANDS.mzt.main) < 4.5, '薄荷綠上要用深藍字');
  assert.ok(contrast(BRANDS.dzy.ink, BRANDS.dzy.main) >= 4.5);
  assert.ok(contrast(COLORS.white, COLORS.upSolid) >= 4.5 && contrast(COLORS.white, COLORS.downSolid) >= 4.5);
  assert.ok(contrast(COLORS.up, COLORS.upBg) >= 4.5 && contrast(COLORS.down, COLORS.downBg) >= 4.5);
  assert.ok(contrast('0F2A44', COLORS.brandLight) >= 4.5 && contrast(COLORS.muted, COLORS.white) >= 4.5 && contrast(COLORS.muted, 'E8F1FC') >= 4.5);
});
t('版面：總計區——淨利是主數字時粗體加大、雙線上框、正數綠底；金額數字格式、占收入 0%、右對齊', () => {
  const n = rowNo('本月損益', (x) => x[0] === '總計' && x[2] === '淨利');
  ['A', 'C', 'D', 'F'].forEach((c) => { const s = R.style(c + n); assert.equal(s.fill, COLORS.upSolid); assert.equal(s.top, 'double'); });
  const d = R.style('D' + n);
  assert.deepEqual([d.bold, d.sz, d.color, d.align, d.numFmt], [true, 14, 'FFFFFF', 'right', '#,##0;-#,##0']);
  const inc = rowNo('本月損益', (x) => x[0] === '總計' && x[2] === '收入'), exp = rowNo('本月損益', (x) => x[0] === '總計' && x[2] === '支出');
  assert.equal(R.style('D' + inc).fill, COLORS.brandLight);
  assert.equal(R.style('D' + exp).numFmt, '#,##0;[Red]-#,##0');
  assert.deepEqual([R.style('E' + exp).numFmt, R.style('E' + exp).align], ['0.0%', 'right']);
  const g = aoaOf(sbook, '本月損益').findLastIndex((x) => x[2] === '小計' && x[0] === '食材') + 1;
  assert.deepEqual([R.style('E' + g).numFmt, R.style('E' + g).align], ['0.0%', 'right']);
});
t('版面：有庫存資料的單位——耗用淨利最醒目（14pt、深色實心），淨利降成 12pt 淺色底；負數換紅色系', () => {
  const O = styleReader(FX.all, 3), ob = XS.read(FX.all, { type: 'array' });
  const rn = (name, pred) => aoaOf(ob, name).findIndex(pred) + 1;
  const real = rn('本月損益-小辛辣總部', (x) => x[2] === '實際耗用淨利'), net = rn('本月損益-小辛辣總部', (x) => x[0] === '總計' && x[2] === '淨利');
  const a = O.style('D' + real), b = O.style('D' + net);
  assert.deepEqual([a.sz, a.bold, a.fill, a.color], [14, true, COLORS.upSolid, 'FFFFFF']);
  assert.deepEqual([b.sz, b.bold, b.fill, b.color], [12, true, COLORS.upBg, COLORS.up]);
  assert.ok(O.style('C' + real).top === 'double' && O.style('C' + net).top === 'double');
  const N2 = styleReader(FX.all, 2), nn = rn('本月損益-南昌店', (x) => x[0] === '總計' && x[2] === '淨利');
  assert.deepEqual([N2.style('D' + nn).fill, N2.style('D' + nn).color, N2.style('D' + nn).sz], [COLORS.downSolid, 'FFFFFF', 14]);
  assert.equal(aoaOf(ob, '本月損益-南昌店')[nn - 1][3], -12345);
});
t('版面：欄寬（項目 28、金額 14、占收入 9、說明 36）、列高、細框線、錯誤分頁', () => {
  const x = R.sheetXml;
  const widths = [...x.matchAll(/<col min="(\d)" max="\d" width="([\d.]+)"/g)].map((m) => Math.round(Number(m[2])));
  assert.deepEqual(widths.slice(2), [29, 15, 10, 37]);   // 檔案裡的寬度＝字元數 ＋ 邊距（SheetJS 寫法）：28、14、9、36 個字
  const row = rowNo('本月損益', (r) => r[2] === '雜費');
  ['A', 'C', 'D', 'F'].forEach((c) => { const s = R.style(c + row); assert.ok(s.top === 'thin' && s.bottom === 'thin' && s.left === 'thin', c); });
  const ob = XS.read(FX.all, { type: 'array' });
  assert.deepEqual(ob.SheetNames, ['本月損益-光復店', '本月損益-南昌店', '本月損益-小辛辣總部', '本月損益-逾時店', '明細']);
  assert.equal(aoaOf(ob, '本月損益-逾時店')[1][0], '讀取失敗：逾時');
  assert.equal(aoaOf(ob, '本月損益-逾時店')[0][0], '逾時店　2026-11　本月損益');
});
t('版面：凍結窗格（本月損益凍到表頭以下、明細／損益表凍首列）、A4 直向寬度一頁、重複列印表頭、頁尾頁碼', () => {
  const x = R.sheetXml;
  assert.ok(/<pane ySplit="4" topLeftCell="A5" activePane="bottomLeft" state="frozen"\/>/.test(x), 'freeze');
  assert.ok(/<sheetPr><pageSetUpPr fitToPage="1"\/><\/sheetPr><dimension/.test(x), 'fitToPage');
  assert.ok(/<pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="0"\/>/.test(x), 'A4 portrait');
  assert.ok(/<pageMargins left="0\.5" right="0\.5" top="0\.7" bottom="0\.7"/.test(x));
  assert.ok(/<oddFooter>/.test(x));
  assert.ok(x.indexOf('<mergeCells') < x.indexOf('<pageMargins') && x.indexOf('<pageMargins') < x.indexOf('<pageSetup') && x.indexOf('<pageSetup') < x.indexOf('<ignoredErrors'), '元素順序');
  assert.ok(/<definedName name="_xlnm\.Print_Titles" localSheetId="0">(?:'|&apos;)本月損益(?:'|&apos;)!\$4:\$4<\/definedName>/.test(R.files['xl/workbook.xml']), 'print titles');
  const D = styleReader(FX.single, 2).sheetXml;
  assert.ok(/<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"\/>/.test(D));
  assert.ok(!/<pageSetup/.test(D));
  const P = styleReader(FX.pnl, 2).sheetXml, ps = XS.read(FX.pnl, { type: 'array' });
  assert.ok(/<pane ySplit="1"/.test(P)); assert.deepEqual(ps.SheetNames, ['本月損益', '損益表']);
  // 全部門市：每個本月損益分頁都有自己的重複表頭設定
  const all = styleReader(FX.all, 1).files['xl/workbook.xml'];
  [0, 1, 2].forEach((i) => assert.ok(all.includes('localSheetId="' + i + '"'), 'localSheetId ' + i));
  assert.ok(!all.includes('localSheetId="3"'));
});
t('版面：防注入字串在有樣式的檔裡仍是字串（t=s、不是公式）、數值仍是數值', () => {
  const rows = [buildEntriesCsvRows([], {})[0]].concat(['=SUM(A1)', '+1', '-5 補差額', '@cmd'].map((x) => buildEntriesCsvRows([{ store_id: 'S01', month: M, acc_id: 'A050', amount: 1, split_months: 1, source: '手動', note: x, created_by: '', created_at: '', void: false }], { storeName: (id) => id })[1]));
  const b = XS.read(workbookBytes(XS, buildWorkbook(XS, [msheet('本月損益', sheet, '光復店', '草稿', data.result.accounts)], buildDetailAoa(rows))), { type: 'array' });
  ['=SUM(A1)', '+1', '-5 補差額', '@cmd'].forEach((x, i) => { const c = b.Sheets['明細'][XLSX.utils.encode_cell({ r: i + 1, c: 8 })]; assert.equal(c.t, 's'); assert.equal(c.v, x); assert.equal(c.f, undefined); });
  assert.equal(b.Sheets['明細'].E2.t, 'n');
});
t('版面：沒有 xlsx-js-style 的環境（SheetJS 社群版）照樣寫得出來，只是沒有樣式；樣式函式庫載入檔不改 window.XLSX', () => {
  assert.ok(!/xlsx-js-style/.test(fs.readFileSync(new URL('../modules/pnl/lib/load-xlsx.js', import.meta.url), 'utf8')));
  assert.ok(/window\.XLSX = prev/.test(fs.readFileSync(new URL('../modules/pnl/lib/load-xlsx-style.js', import.meta.url), 'utf8')));
  assert.ok(!/https?:\/\//.test(fs.readFileSync(new URL('../modules/pnl/lib/load-xlsx-style.js', import.meta.url), 'utf8')), '不連外部網址');
  const wb = XLSX.read(workbookBytes(XLSX, buildWorkbook(XLSX, [msheet('本月損益', sheet, '光復店', '草稿', data.result.accounts)], buildDetailAoa(csvRows))), { type: 'array' });
  assert.deepEqual(wb.SheetNames, ['本月損益', '明細']);
});

t('「計入損益」沒勾的科目（央廚叫貨 A208／A209）：本月損益分頁不列，央廚退佣 A207 照列，小計與總計不變；畫面的 buildSheet 仍有那兩列', () => {
  const HQ = [A('A201', '營收', '新竹光復店', '手動', { group: '營業收入' }), A('A207', '營收', '央廚退佣', '公式', { group: '營業收入', formula: '(A208 + A209) * 0.05' }),
    A('A208', '營收', '央廚叫貨－新竹光復', '手動', { group: '營業收入', note: '只用來算退佣' }, false), A('A209', '營收', '央廚叫貨－員林南昌', '手動', { group: '營業收入', note: '只用來算退佣' }, false),
    A('A211', '可控', '中鼎系統', '手動', { group: '雜項支出', fee: 1 })];
  const mk = (accounts, vals) => buildSheet({ data: { status: '草稿', own_accounts: true, accounts, entries: [E('A201', 5000), E('A208', 124027), E('A209', 41360), E('A211', 400)], suggest: {}, prefill: {}, prev: null, subs: [],
    result: { accounts: vals, blocks: { 營收: 5000 + 8269.35, 可控: 400 }, net_profit: 12869.35, pending: [] } }, accounts: [], month: M, thisMonth: M });
  const vals = { A201: 5000, A207: 8269.35, A208: 124027, A209: 41360, A211: 400 };
  const sh = mk(HQ, vals);
  const ids = []; sh.groups.forEach((g) => g.sections.forEach((x) => x.rows.forEach((r) => ids.push(r.id))));
  assert.ok(ids.includes('A208') && ids.includes('A209'), '畫面（buildSheet）仍有兩個輸入列');
  const rowsOf = (aoa) => aoa.map((r) => r.map((c) => (c && c.v !== undefined ? c.v : '')));
  const aoa = rowsOf(buildMonthAoa(sh, { storeName: '小辛辣總部', month: M, status: '草稿', values: vals }));
  const flat = JSON.stringify(aoa);
  assert.ok(!flat.includes('央廚叫貨') && !flat.includes('只用來算退佣') && !flat.includes('124027') && !flat.includes('41360'), '不出現叫貨列與叫貨金額');
  assert.ok(aoa.some((r) => r[2] === '央廚退佣' && r[3] === 8269.35), 'A207 照列退佣金額');
  // 小計、總計與「那兩格本來就沒勾」的版本一致：拿掉 A208／A209 兩個科目重算，Excel 的數字完全相同
  const without = mk(HQ.filter((a) => a.acc_id !== 'A208' && a.acc_id !== 'A209'), vals);
  const strip = (a) => a.filter((r) => !JSON.stringify(r).includes('央廚叫貨'));
  const same = strip(rowsOf(buildMonthAoa(sh, { storeName: '小辛辣總部', month: M, status: '草稿', values: vals })));
  const base = rowsOf(buildMonthAoa(without, { storeName: '小辛辣總部', month: M, status: '草稿', values: vals }));
  assert.deepEqual(same, base);
  const subtotal = (a) => a.find((r) => r[0] === '營業收入' && r[2] === '小計');
  assert.equal(subtotal(aoa)[3], sh.groups.find((g) => g.title === '營業收入').sum);
  assert.equal(subtotal(aoa)[3], 5000 + 8269.35, '營業收入小計不含叫貨金額');
});
t('「計入損益」沒勾的科目：共用科目表的店（POS 各通路營收 A001）照列，不然營業收入整段空白；有勾的科目也照列', () => {
  const rows = (aoa) => aoa.map((r) => r.map((c) => (c && c.v !== undefined ? c.v : '')));
  const accs = [A('A001', '營收', '內用外帶其他', '匯入', {}, false), A('A006', '營收', '營業額', '公式', { formula: 'A001' }, true), A('A030', '包材', '金采-包材', '手動')];
  const sh2 = buildSheet({ data: { status: '草稿', manual_fixed: [], prefill: {}, suggest: {}, prev: null, accounts: accs, entries: [E('A001', 7000, '匯入:POS自動'), E('A030', 800)],
    result: { accounts: { A001: 7000, A006: 7000, A030: 800 }, blocks: { 營收: 7000, 包材: 800 }, net_profit: 6200, pending: [] } }, accounts: accs, month: M, thisMonth: M });
  const out = rows(buildMonthAoa(sh2, { storeName: '光復店', month: M, status: '草稿', values: { A001: 7000, A006: 7000, A030: 800 } }));
  assert.ok(out.some((r) => r[2] === '內用、外帶' && r[3] === 7000), '共用科目店的 A001 仍列');
  assert.ok(out.some((r) => r[2] === '金采' && r[3] === 800));
  assert.equal(out.find((r) => r[0] === '營業收入' && r[2] === '小計')[3], 7000);
});

t('占收入（2026-12-08）：一般門市每個細項、小計、總計都算，分母＝營業收入小計（＝畫面 sheet.income）；0.0% 格式', () => {
  const aoa = aoaOf(one.wb, '本月損益');
  const inc = sheet.groups.find((g) => g.title === '營業收入');
  assert.equal(inc.sum, sheet.income, '一般門市：營業收入大項小計＝sheet.income');
  const pct = (f) => aoa.find(f)[4];
  assert.equal(pct((x) => x[0] === '營業收入' && x[2] === '小計'), 1);
  assert.equal(pct((x) => x[2] === '內用、外帶'), 0.9, '營業收入細項也算：90000/100000');
  assert.equal(pct((x) => x[2] === '雜費'), 0.012);
  assert.equal(pct((x) => x[0] === '包材' && x[2] === '小計'), 0.008);
  assert.equal(aoa.findLast((x) => x[0] === '食材' && x[2] === '小計')[4], Math.round(12845.5 / 100000 * 1000) / 1000, '大項小計');
  assert.equal(pct((x) => x[0] === '食材' && x[1] === '庫存盤點' && x[2] === '小計'), 0.005, '中項（庫存）小計');
  assert.equal(pct((x) => x[0] === '總計' && x[2] === '收入'), 1);
  assert.equal(one.wb.Sheets['本月損益'][XLSX.utils.encode_cell({ r: aoa.findIndex((x) => x[2] === '雜費'), c: 4 })].z, '0.0%');
  // 每個有金額的細項列、小計列都有比例（沒有金額的空白列才留空）
  aoa.forEach((x) => { if ((x[2] === '小計' || x[0] === '總計') && typeof x[3] === 'number') assert.equal(typeof x[4], 'number', x[0] + x[2]); });
});
t('占收入：負金額照算（負比例）；分母 0 或負數整欄留空，沒有 NaN／Infinity', () => {
  const aoa = aoaOf(one.wb, '本月損益');
  assert.ok(aoa.filter((x) => typeof x[4] === 'number').every((x) => isFinite(x[4])));
  [0, -500].forEach((rev) => {
    const sh0 = buildSheet({ data: { ...data, result: { ...data.result, blocks: { ...data.result.blocks, 營收: rev } } }, accounts: ACCS, month: M, thisMonth: M });
    const out = buildMonthAoa(sh0, { storeName: '光復店', month: M, status: '草稿', values: data.result.accounts });
    const cells = out.slice(4).map((r) => r[4]).filter(Boolean);
    assert.ok(cells.length > 0);
    cells.forEach((c) => { assert.equal(c.t, 's'); assert.equal(c.v, '', '分母 ' + rev + '：占收入留空'); });
    assert.ok(out.some((r) => r[2] && r[2].v === '小計' && typeof r[3].v === 'number'), '金額照列');
  });
});
t('占收入：自己清單的單位（小辛辣總部）也算；分母＝營業收入大項小計；央廚退佣有比例、叫貨列不出現', () => {
  const HQ = [A('A201', '營收', '新竹光復店', '手動', { group: '營業收入' }), A('A207', '營收', '央廚退佣', '公式', { group: '營業收入', formula: '(A208 + A209) * 0.05' }),
    A('A208', '營收', '央廚叫貨－新竹光復', '手動', { group: '營業收入', note: '只用來算退佣' }, false),
    A('A211', '可控', '中鼎系統', '手動', { group: '雜項支出', fee: 1 }), A('A212', '可控', '虧損項', '手動', { group: '雜項支出' })];
  const vals = { A201: 8000, A207: 2000, A208: 40000, A211: 1000, A212: -500 };
  const sh = buildSheet({ data: { status: '草稿', own_accounts: true, accounts: HQ, entries: [E('A201', 8000), E('A208', 40000), E('A211', 1000), E('A212', -500)], suggest: {}, prefill: {}, prev: null, subs: [],
    result: { accounts: vals, blocks: { 營收: 10000, 可控: 500 }, net_profit: 9500, pending: [] } }, accounts: [], month: M, thisMonth: M });
  assert.equal(sh.groups.find((g) => g.title === '營業收入').sum, sh.income, '這個例子：營業收入大項小計＝sheet.income（沒有營業外收入時相同）');
  const aoa = buildMonthAoa(sh, { storeName: '小辛辣總部', month: M, status: '草稿', values: vals }).map((r) => r.map((c) => (c && c.v !== undefined ? c.v : '')));
  const pct = (f) => aoa.find(f)[4];
  assert.equal(pct((x) => x[2] === '新竹光復店'), 0.8);
  assert.equal(pct((x) => x[2] === '央廚退佣'), 0.2);
  assert.equal(pct((x) => x[0] === '營業收入' && x[2] === '小計'), 1);
  assert.equal(pct((x) => x[2] === '虧損項'), -0.05, '負金額＝負比例');
  assert.equal(pct((x) => x[0] === '雜項支出' && x[2] === '小計'), 0.05);
  assert.equal(pct((x) => x[0] === '總計' && x[2] === '收入'), 1);
  assert.equal(pct((x) => x[0] === '總計' && x[2] === '淨利'), 0.95);
  assert.ok(!aoa.some((x) => String(x[2]).includes('央廚叫貨')));
});
t('占收入：自己清單的單位——營業外收入併入「收入」時，收入列仍是 100%（分母用營業收入大項小計）', () => {
  const O = [A('A201', '營收', '店', '手動', { group: '營業收入' }), A('A215', '營業外收入', '利息', '手動', { group: '營業收入' })];
  const sh = buildSheet({ data: { status: '草稿', own_accounts: true, accounts: O, entries: [E('A201', 1000), E('A215', 100)], suggest: {}, prefill: {}, prev: null, subs: [],
    result: { accounts: { A201: 1000, A215: 100 }, blocks: { 營收: 1000, 營業外收入: 100 }, net_profit: 1100, pending: [] } }, accounts: [], month: M, thisMonth: M });
  const grp = sh.groups.find((g) => g.title === '營業收入');
  console.log('  [info] own：營業收入大項小計 ' + grp.sum + '／sheet.income ' + sh.income);
  const aoa = buildMonthAoa(sh, { storeName: '小辛辣總部', month: M, status: '草稿', values: { A201: 1000, A215: 100 } }).map((r) => r.map((c) => (c && c.v !== undefined ? c.v : '')));
  assert.equal(aoa.find((x) => x[0] === '總計' && x[2] === '收入')[4], 1);
});

t('收款別分列（墨竹亭）：本月損益分頁是八列，小計與占收入照舊；沒有附記時整份與原本相同', () => {
  const note = '本月累計至 12/3；through_date=2026-12-03；days_covered=2；pay11=v1|cash:13500|card:2000|lp:3000|lpo:500|fp:1200|ue:2300|jkp:0|jko:0|qy:0|qyo:0|misc:0；墨竹亭每日營收表';
  const accs = ['A001', 'A002', 'A003', 'A004', 'A005'].map((id, i) => A(id, '營收', ['內用外帶其他', 'UE 營收', 'Panda 營收', 'foodomo 營收', '你訂 ND 營收'][i], '匯入', {}, false))
    .concat(A('A006', '營收', '營業額', '公式'), A('A007', '食材', '鮮味嘉', '手動'));
  const mk = (text) => {
    const d = { status: '草稿', manual_fixed: [], prefill: {}, suggest: {}, prev: null, accounts: accs,
      entries: accs.slice(0, 5).map((a, i) => E(a.acc_id, i ? 0 : 22500, '匯入:POS自動', { note: i ? '' : text })).concat(E('A007', 100)),
      result: { accounts: { A001: 22500, A002: 0, A003: 0, A004: 0, A005: 0, A006: 22500, A007: 100 }, blocks: { 營收: 22500, 食材: 100 }, net_profit: 22400, pending: [] } };
    return buildMonthAoa(buildSheet({ data: d, accounts: accs, month: M, thisMonth: M }), { storeName: '墨竹亭', month: M, status: '草稿', values: d.result.accounts });
  };
  const vals = (aoa) => aoa.map((r) => r.map((c) => (c && c.v !== undefined ? c.v : '')));
  const rows = vals(mk(note)).filter((x) => x[0] === '營業收入' && x[2] !== '');
  assert.deepEqual(rows.map((x) => [x[2], x[3]]), [['現金', 13500], ['LINE Pay', 3500], ['foodpanda', 1200], ['Uber Eats', 2300], ['街口', 0], ['全盈', 0], ['信用卡', 2000], ['外送', 0], ['小計', 22500]]);
  assert.deepEqual(rows.map((x) => x[4]), [0.6, 0.156, 0.053, 0.102, 0, 0, 0.089, 0, 1]);
  assert.ok(rows.slice(0, 8).every((x) => x[5] === '自動：POS'));
  const plain = vals(mk('days_covered=2；墨竹亭每日營收表'));
  assert.deepEqual(plain.filter((x) => x[0] === '營業收入' && x[2] !== '').map((x) => x[2]), ['內用、外帶', 'Uber Eats', 'foodpanda', 'foodomo', '你訂', '小計']);
  assert.deepEqual(plain, vals(mk(note.replace('v1|', 'v2|'))));
});

const keep = process.argv.indexOf('--keep');
if (keep > 0) {
  const dir = path.resolve(process.argv[keep + 1]);
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, xlsxFilename('明細', '光復店', M));
  fs.writeFileSync(f, one.bytes);   // 沒有樣式的版本（SheetJS 社群版寫的）
  console.log('範例檔已存：' + f);
  Object.keys(FXB).forEach((k) => { const g = path.join(dir, 'styled-brand-' + k + '.xlsx'); fs.writeFileSync(g, FXB[k]); console.log('品牌色範例檔已存：' + g); });
  Object.keys(FX).forEach((k) => { const g = path.join(dir, 'styled-' + k + '.xlsx'); fs.writeFileSync(g, FX[k]); console.log('有版面的範例檔已存：' + g); });
}
console.log('\n' + n + ' passed');
