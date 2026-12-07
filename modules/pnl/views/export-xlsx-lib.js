/**
 * modules/pnl/views/export-xlsx-lib.js — 設定頁「匯出 Excel」的純函式（不碰 DOM；SheetJS 由呼叫端傳進來，node 可直接測）
 * 第一個分頁「本月損益」＝畫面上「本月損益」頁的同一份排版（buildSheet，month-lib.js）：營業收入 → 各費用大項（細項 → 小計）→ 稅、其他收入、淨利等總計列。
 * 不另算一套：金額、分組、隱藏空科目、淨利說明全部取自 buildSheet 的結果。
 * 最後一個分頁「明細」＝原本匯出 CSV 的逐筆明細（欄位、順序不變，buildEntriesCsvRows 同一支），金額三欄存成數值。
 */
'use strict';

import { cellText, netCard } from './month-lib.js';

const NUM_FMT = '#,##0;-#,##0';
const DETAIL_NUM_COLS = { 4: '#,##0.00;-#,##0.00', 5: '0', 6: '#,##0.00;-#,##0.00' };   // 金額、分攤月數、認列金額（0 起算的欄）

const T = (s) => ({ t: 's', v: s == null ? '' : String(s) });
const N = (v, z) => (typeof v === 'number' && isFinite(v) ? { t: 'n', v: Math.round(v * 100) / 100, z: z || NUM_FMT } : T(''));
const P = (frac) => (typeof frac === 'number' && isFinite(frac) ? { t: 'n', v: frac, z: '0%' } : T(''));

/** 「本月損益」畫面最上面那行狀態文字（與 month.js 一致） */
export function statusLabel(status) { return status === '定稿' ? '已定稿' : status === '無' ? '還沒開始填' : '填寫中，尚未定稿'; }

/** 「淨利」卡片的小字（與畫面同一支 netCard）：沒有庫存資料＝畫面小字；有庫存資料畫面主數字是耗用淨利，淨利那一列只留「含估算」 */
export function netNote(sheet) {
  if (sheet.real === null) return netCard(sheet, (n) => Math.round(n).toLocaleString('en-US')).small;
  return sheet.estimated ? '含估算' : '';
}

function rowNote(r) {
  const bits = [];
  if (r.kind === 'stock') {
    const l = r.last || {};
    bits.push('上個月 ' + (l.amount === null || l.amount === undefined ? '—' : cellText(l.amount)) + '，這個月 ' + (r.amount === null || r.amount === undefined ? '—' : cellText(r.amount)));
  } else if (r.kind === 'multi') bits.push(r.count + ' 筆');
  else if (r.kind === 'input') { if (r.note) bits.push(r.note); if (r.estimated) bits.push('先估 ' + Math.round(r.value).toLocaleString('en-US') + '，填了就換掉'); }
  else if (r.kind === 'inv') {   // 庫存盤點帶入：兩格都只能看，到庫存盤點頁改（畫面同款文字）
    const l = r.last || {};
    bits.push('上個月 ' + (l.count ? cellText(l.amount) : r.lastNote) + '，這個月 ' + (r.nowAmount === null ? r.nowNote : cellText(r.nowAmount)) + '；自動：' + (r.source || '庫存盤點'));
  } else if (r.kind === 'wait') bits.push(r.value ? '自動：' + (r.source || '系統帶入') + '（先估）' : '還沒帶入');
  else bits.push('自動：' + (r.source || '系統帶入'));
  if (r.miss) bits.push('還缺');
  return bits.join('；');
}

/**
 * 「本月損益」分頁的二維表（每格是 {t,v,z}）。sheet＝buildSheet() 的結果；meta＝{ storeName, month, status }。
 * 欄：大項｜分組｜項目｜金額｜占收入｜說明
 * meta.values＝getMonth 的 result.accounts：庫存兩格合成一列時，金額＝兩格相加（＝這個月用掉的，與畫面中項合計同一算法）。
 */
export function buildMonthAoa(sheet, meta) {
  const aoa = [];
  aoa.push([T((meta.storeName || '') + '　' + meta.month + '　本月損益')]);
  aoa.push([T('狀態'), T(statusLabel(meta.status) + (sheet.missing.length ? '；還缺 ' + sheet.missing.length + ' 項' : '') + (sheet.estimated ? '；含估算' : ''))]);
  aoa.push([]);
  aoa.push(['大項', '分組', '項目', '金額', '占收入', '說明'].map(T));
  const inc = sheet.income, vals = meta.values || null;
  sheet.groups.forEach((g) => {
    g.sections.forEach((s) => {
      s.rows.forEach((r) => {
        const blank = r.kind === 'wait' && !r.value;
        const amount = r.ids.length > 1 && vals ? r.ids.reduce((t, id) => t + (typeof vals[id] === 'number' && isFinite(vals[id]) ? vals[id] : 0), 0) : r.value;
        aoa.push([T(g.title), T(s.name || ''), T(r.name), blank ? T('') : N(amount), T(''), T(rowNote(r))]);
      });
      if (s.key && s.rows.length) aoa.push([T(g.title), T(s.name), T('小計'), N(s.sum), T(''), T('')]);
    });
    const small = g.stock ? '這個月用掉（兩格都填才算）' : (g.estimated ? '含估算' : '');
    aoa.push([T(g.title), T(''), T('小計'), N(g.sum), g.pct === null ? T('') : P(g.pct / 100), T(small)]);
  });
  aoa.push([]);
  sheet.lines.forEach((l) => {
    const isExpense = l[0] === '支出';
    aoa.push([T('總計'), T(''), T(l[0]), N(l[1]), isExpense && !sheet.own && inc > 0 ? P(Math.round(sheet.expense / inc * 100) / 100) : T(''), T(l[0] === '淨利' ? netNote(sheet) : l[0] === '實際耗用淨利' ? '畫面上的「耗用淨利」（算進庫存後）' : '')]);
  });
  return aoa;
}

// CSV 防注入前綴（textCell 在「= + - @ |」或 tab／CR 開頭的文字前面加一個單引號）。xlsx 的文字儲存格（t:'s'）不會被當公式，
// 前綴只會變成看得見的多餘字元，所以寫進 xlsx 前拿掉；拿掉後仍寫成文字格。
const INJECTION_RE = /^\s*[=+\-@|]|^[\t\r]/;
export function unprefix(c) {
  const s = c === null || c === undefined ? '' : String(c);
  return s.charAt(0) === "'" && INJECTION_RE.test(s.slice(1)) ? s.slice(1) : s;
}
const TX = (c) => T(unprefix(c));

/** 「明細」分頁：把 buildEntriesCsvRows 的列放進去（欄位、順序不變），金額、分攤月數、認列金額轉成數值（空字串維持空白），文字拿掉 CSV 防注入前綴 */
export function buildDetailAoa(csvRows) {
  return csvRows.map((row, i) => row.map((c, j) => {
    if (i > 0 && DETAIL_NUM_COLS[j] && c !== '' && c !== null && c !== undefined && isFinite(Number(c))) return { t: 'n', v: Number(c), z: DETAIL_NUM_COLS[j] };
    return TX(c);
  }));
}

/** 「損益表」分頁：buildPnlCsvRows 的列（區塊、acc_id、科目、取值方式、金額、佔營收%、是否估算），金額欄（第 5 欄）轉成數值 */
export function buildPnlTableAoa(csvRows) {
  return csvRows.map((row, i) => row.map((c, j) => (i > 0 && j === 4 && c !== '' && isFinite(Number(c)) ? { t: 'n', v: Number(c), z: '#,##0.00;-#,##0.00' } : TX(c))));
}

/** 分頁名稱：去掉 Excel 不允許的字元（[]:*?/\）、最長 31 字、不重複 */
export function sheetNameOf(raw, used) {
  let base = String(raw == null ? '' : raw).replace(/[\[\]:*?/\\]/g, '_').trim().slice(0, 31) || '分頁';
  let name = base, i = 2;
  while (used[name.toLowerCase()]) { const suf = '(' + i++ + ')'; name = base.slice(0, 31 - suf.length) + suf; }
  used[name.toLowerCase()] = true;
  return name;
}

/** 檔名：沿用 csvFilename 規則（前綴_門市_月份），只換副檔名 */
export function xlsxFilename(prefix, storeLabelText, month) {
  return prefix + '_' + String(storeLabelText == null ? '' : storeLabelText).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_') + '_' + month + '.xlsx';
}

function toSheet(XLSX, aoa, widths) {
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  if (widths) ws['!cols'] = widths.map((w) => ({ wch: w }));
  return ws;
}

/**
 * 組活頁簿。monthSheets：[{ name: '本月損益'｜'本月損益-店名', aoa }]（放在最前面，照順序）；lastAoa：最後一個分頁的內容；last：{ name, widths }，預設「明細」（損益表下載傳 { name: '損益表', widths }）。
 * 回傳 SheetJS workbook。
 */
export function buildWorkbook(XLSX, monthSheets, lastAoa, last) {
  last = last || { name: '明細', widths: [14, 9, 9, 22, 14, 9, 14, 14, 20, 12, 20, 6, 14, 10] };
  const wb = XLSX.utils.book_new();
  const used = {};
  monthSheets.forEach((m) => XLSX.utils.book_append_sheet(wb, toSheet(XLSX, m.aoa, [10, 14, 24, 14, 9, 36]), sheetNameOf(m.name, used)));
  XLSX.utils.book_append_sheet(wb, toSheet(XLSX, lastAoa, last.widths), sheetNameOf(last.name, used));
  return wb;
}

/** 損益表下載的最後一個分頁設定 */
export const PNL_TABLE_LAST = { name: '損益表', widths: [10, 8, 24, 10, 14, 9, 9] };

/** 活頁簿 → xlsx 位元組（Uint8Array） */
export function workbookBytes(XLSX, wb) {
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  return out instanceof Uint8Array ? out : new Uint8Array(out);
}
