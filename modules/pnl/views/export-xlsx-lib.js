/**
 * modules/pnl/views/export-xlsx-lib.js — 設定頁「匯出 Excel」的純函式（不碰 DOM；SheetJS 由呼叫端傳進來，node 可直接測）
 * 第一個分頁「本月損益」＝畫面上「本月損益」頁的同一份排版（buildSheet，month-lib.js）：營業收入 → 各費用大項（細項 → 小計）→ 稅、其他收入、淨利等總計列。
 * 不另算一套：金額、分組、隱藏空科目、淨利說明全部取自 buildSheet 的結果。
 * 最後一個分頁「明細」＝原本匯出 CSV 的逐筆明細（欄位、順序不變，buildEntriesCsvRows 同一支），金額三欄存成數值。
 *
 * 版面（2026-12-08 主管指示「本月損益要有版面設計、要有顏色」）：每格可帶 s＝樣式（要用 xlsx-js-style 才寫得進去；SheetJS 社群版會直接忽略，資料不變）。
 * 資料（文字、數值、列順序）只多了「每個大項前面一列大項標題」；其餘全是樣式。
 * 分頁層級的設定（合併、凍結、欄寬、列高、A4 列印、重複列印表頭）放在 aoa.layout，由 buildWorkbook／workbookBytes 套用。
 */
'use strict';

import { cellText, netCard } from './month-lib.js';

const NUM_FMT = '#,##0;[Red]-#,##0';          // 本月損益分頁：負數紅字
const NUM_FMT_PLAIN = '#,##0;-#,##0';          // 淨利列：底色／字色已經表示正負，不再疊紅字（紅字壓在粉紅底上看不清楚）
const DETAIL_NUM_COLS = { 4: '#,##0.00;-#,##0.00', 5: '0', 6: '#,##0.00;-#,##0.00' };   // 金額、分攤月數、認列金額（0 起算的欄）

// ---------------------------------------------------------------- 配色
// 標題列、表頭的主色依門市品牌換色（2026-12-08 主管定案，色碼取自各品牌 logo）；大項各一組色，深色字壓淺底（對比 ≥ 4.5，test 會算）。
export const BRANDS = {
  mala: { name: '麻的小辛辣', main: 'E43D26', ink: 'FFFFFF', light: 'F09C84' },   // 辣椒紅，白字
  mzt: { name: '墨竹亭', main: '86C4BE', ink: '1F3A6E', light: 'CDE7E4' },          // 薄荷綠，深藍字（薄荷綠上白字對比不足）
  dzy: { name: '鼎兆元', main: '1E4470', ink: 'FFFFFF', light: '9DB5D1' }           // 深藍，白字（總部、無品牌、未知品牌、全部門市合計都用這個）
};
/** 品牌文字（門市資料的 brand 欄，自由輸入）→ 色組。用「包含」比對，認不得一律鼎兆元 */
export function brandPalette(brand) {
  const b = String(brand == null ? '' : brand);
  return /小辛辣|麻的/.test(b) ? BRANDS.mala : /墨竹/.test(b) ? BRANDS.mzt : BRANDS.dzy;
}
export const COLORS = {
  brandLight: 'E8F1FC', white: 'FFFFFF', text: '1F2933', muted: '5B6672', grid: 'C3CDD8',
  upBg: 'C8E6C9', up: '1B5E20', upSolid: '1E7B3A', downBg: 'FFCDD2', down: '8E1B1B', downSolid: 'B3261E'
};
// head＝大項標題列底（淺）、sub＝小計列底（更淡）、ink＝字（深）
export const GROUP_COLORS = {
  營業收入: { head: 'C8E6C9', sub: 'E8F5E9', ink: '1B5E20' },   // 綠
  食材: { head: 'FFE0B2', sub: 'FFF3E0', ink: '8A3B00' },       // 橘
  包材: { head: 'E6CFB0', sub: 'F5EBDD', ink: '5A3A14' },       // 棕
  人事: { head: 'BBDEFB', sub: 'E3F2FD', ink: '0D47A1' },       // 藍
  可控費用: { head: 'E1BEE7', sub: 'F3E5F5', ink: '4A148C' },   // 紫
  不可控費用: { head: 'CFD8DC', sub: 'ECEFF1', ink: '263C4F' }, // 灰藍
  營業稅: { head: 'DCDCDC', sub: 'F0F0F0', ink: '333333' },     // 灰
  其他收入: { head: 'B2DFDB', sub: 'E0F2F1', ink: '004D40' }    // 青
};
const GROUP_FALLBACK = { head: 'DCE6F0', sub: 'EEF3F8', ink: '1F3A55' };   // 自己清單的單位有別的大項名（庫存盤點、雜項支出…）
const groupColor = (title) => GROUP_COLORS[title] || GROUP_FALLBACK;

const MONTH_COLS = [9, 11, 28, 14, 9, 36];   // 大項、分組、項目、金額、占收入、說明
const MONTH_HEADER_ROW = 3;                  // 表頭列（0 起算）：標題、狀態、空白、表頭

// xlsx-js-style 的字色、框線色照原樣寫進檔案：要給 8 碼 ARGB（FF＋RGB），6 碼 Excel 會讀成透明／黑色
const argb = (hex) => 'FF' + hex;
const edge = (style, rgb) => ({ style, color: { rgb: argb(rgb) } });
/** 樣式物件。o：{ sz, bold, color, fill, h, v, wrap, indent, top, topColor, bottom, bottomColor } ；預設有細框線 */
function sty(o) {
  const g = edge('thin', COLORS.grid);
  const s = {
    font: { name: 'Calibri', sz: o.sz || 11, bold: !!o.bold, color: { rgb: argb(o.color || COLORS.text) } },
    alignment: { horizontal: o.h || 'left', vertical: o.v || 'center', wrapText: !!o.wrap },
    border: { top: o.top ? edge(o.top, o.topColor || COLORS.grid) : g, bottom: o.bottom ? edge(o.bottom, o.bottomColor || COLORS.grid) : g, left: g, right: g }
  };
  if (o.indent) s.alignment.indent = o.indent;
  if (o.fill) s.fill = { patternType: 'solid', fgColor: { rgb: argb(o.fill) } };
  return s;
}
const T = (s, st) => { const c = { t: 's', v: s == null ? '' : String(s) }; if (st) c.s = st; return c; };
const N = (v, z, st) => { const c = typeof v === 'number' && isFinite(v) ? { t: 'n', v: Math.round(v * 100) / 100, z: z || NUM_FMT } : { t: 's', v: '' }; if (st) c.s = st; return c; };
const PCT_FMT = '0.0%';
const P = (frac, st) => { const c = typeof frac === 'number' && isFinite(frac) ? { t: 'n', v: frac, z: PCT_FMT } : { t: 's', v: '' }; if (st) c.s = st; return c; };
const pad = (row, n, st) => { while (row.length < n) row.push(T('', st)); return row; };

// sz：本月損益的表頭用 14pt 粗體（WCAG 的「大字」，對比只要 3:1——辣椒紅上白字是 4.2:1，一般字體不到 4.5）；明細／損益表欄位窄，維持 11pt
const headerStyle = (pal, sz) => sty({ sz, bold: true, color: pal.ink, fill: pal.main, h: 'center', wrap: true });
const titleStyle = (pal) => sty({ sz: 16, bold: true, color: pal.ink, fill: pal.main, indent: 1, bottom: 'medium', bottomColor: pal.light });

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
    bits.push('上個月 ' + (l.amount === null || l.amount === undefined ? '—' : cellText(l.amount)) + '，這個月 ' + (r.amount === null || r.amount === undefined ? '—' : cellText(r.amount)) + (r.pairNote ? '；' + r.pairNote : ''));
  } else if (r.kind === 'multi') bits.push(r.count + ' 筆');
  else if (r.kind === 'input') { if (r.note) bits.push(r.note); if (r.estimated) bits.push('先估 ' + Math.round(r.value).toLocaleString('en-US') + '，填了就換掉'); }
  else if (r.kind === 'inv') {   // 庫存盤點帶入：兩格都只能看，到庫存盤點頁改（畫面同款文字）
    const l = r.last || {};
    bits.push('上個月 ' + (l.count ? cellText(l.amount) : r.lastNote) + '，這個月 ' + (r.nowAmount === null ? r.nowNote : cellText(r.nowAmount)) + '；自動：' + (r.source || '庫存盤點') + (r.pairNote ? '；' + r.pairNote : ''));
  } else if (r.kind === 'wait') bits.push(r.value ? '自動：' + (r.source || '系統帶入') + '（先估）' : '還沒帶入');
  else bits.push('自動：' + (r.source || '系統帶入'));
  if (r.estNote) bits.push(r.estNote);   // 庫存估計值（那個月沒有實際盤點）
  if (r.sumNote && r.kind !== 'input') bits.push(r.sumNote);   // input 的已經在 r.note 裡
  if (r.miss) bits.push('還缺');
  return bits.join('；');
}

/**
 * 「本月損益」分頁的二維表（每格是 {t,v,z,s}）。sheet＝buildSheet() 的結果；meta＝{ storeName, month, status, brand?（門市資料的品牌欄，決定標題列與表頭的顏色）, downloadedAt?（顯示在狀態列右邊） }。
 * 欄：大項｜分組｜項目｜金額｜占收入｜說明
 * meta.values＝getMonth 的 result.accounts：庫存兩格合成一列時，金額＝兩格相加（＝這個月用掉的，與畫面中項合計同一算法）。
 * 回傳的陣列上掛 layout（合併、列高、凍結、欄寬、列印），給 buildWorkbook 用。
 */
export function buildMonthAoa(sheet, meta) {
  const aoa = [], merges = [], heights = {}, pal = brandPalette(meta.brand);
  const C = COLORS, NC = MONTH_COLS.length;
  const at = () => aoa.length;
  // 標題列：主色深藍底白字 16pt，A:F 合併
  heights[at()] = 30; merges.push({ s: { r: at(), c: 0 }, e: { r: at(), c: NC - 1 } });
  aoa.push(pad([T((meta.storeName || '') + '　' + meta.month + '　本月損益', titleStyle(pal))], NC, sty({ fill: pal.main, bottom: 'medium', bottomColor: pal.light })));
  // 狀態列：小字灰色（B:E 合併），右邊放下載時間
  const nMissing = sheet.groups.reduce((t, g) => t + g.sections.reduce((u, s) => u + s.rows.filter((r) => r.miss && !(sheet.own && r.notInPnl)).length, 0), 0);   // 隱藏的列不算「還缺」
  const small = sty({ sz: 9, color: C.muted, border: false });
  merges.push({ s: { r: at(), c: 1 }, e: { r: at(), c: 4 } });
  aoa.push(pad([T('狀態', small), T(statusLabel(meta.status) + (nMissing ? '；還缺 ' + nMissing + ' 項' : '') + (sheet.estimated ? '；含估算' : ''), small)], 5, small)
    .concat([T(meta.downloadedAt ? '下載時間 ' + meta.downloadedAt : '', sty({ sz: 9, color: C.muted, h: 'right' }))]));
  aoa.push([]);
  heights[at()] = 26;
  aoa.push(['大項', '分組', '項目', '金額', '占收入', '說明'].map((x) => T(x, headerStyle(pal, 14))));
  const vals = meta.values || null;
  // 占收入的分母＝這個月「營業收入」大項的小計（一般門市＝畫面的 sheet.income；自己清單的單位用營業收入大項小計，找不到才用 sheet.income）。≤0 或不是數字＝整欄留空。
  const incGroup = sheet.groups.filter((g) => g.title === '營業收入')[0];
  const den = incGroup && typeof incGroup.sum === 'number' && isFinite(incGroup.sum) ? incGroup.sum : sheet.income;
  const pctOf = (amount, st) => P(typeof amount === 'number' && isFinite(amount) && typeof den === 'number' && den > 0 ? Math.round(amount / den * 1000) / 1000 : null, st);   // 負數照算（負比例），留到 0.1%
  sheet.groups.forEach((g) => {
    const gc = groupColor(g.title);
    // 大項標題列：該大項的淺色底、粗體、深色字，A:F 合併
    heights[at()] = 20; merges.push({ s: { r: at(), c: 0 }, e: { r: at(), c: NC - 1 } });
    aoa.push(pad([T(g.title, sty({ sz: 12, bold: true, color: gc.ink, fill: gc.head, indent: 1 }))], NC, sty({ fill: gc.head })));
    const band = () => sty({ sz: 9, bold: true, color: gc.ink, fill: gc.head, h: 'center' });   // 最左欄：該大項顏色的色條
    const note = (txt) => T(txt, sty({ sz: 9, color: C.muted, wrap: true }));
    g.sections.forEach((s) => {
      // 自己清單的單位（小辛辣總部）裡「計入損益」沒勾的科目（例：央廚叫貨只用來算退佣）不列，只留算出來的結果（央廚退佣）。
      // 共用科目的店不套：那裡沒勾的是 POS 各通路營收（A001–A005，營業額 A006 本來就不顯示），隱藏會讓營業收入整段空白。
      const shown = s.rows.filter((r) => !(sheet.own && r.notInPnl));
      shown.forEach((r) => {
        const blank = r.kind === 'wait' && !r.value;
        const amount = r.ids.length > 1 && vals ? r.ids.reduce((t, id) => t + (typeof vals[id] === 'number' && isFinite(vals[id]) ? vals[id] : 0), 0) : r.value;
        aoa.push([T(g.title, band()), T(s.name || '', sty({ sz: 9, color: gc.ink })), T(r.name, sty({ indent: 2 })),
          blank ? T('', sty({ h: 'right' })) : N(amount, NUM_FMT, sty({ h: 'right' })), blank ? T('', sty({ h: 'right' })) : pctOf(amount, sty({ h: 'right' })), note(rowNote(r))]);
      });
      if (s.key && shown.length) {   // 分組小計（例：庫存盤點）：該大項的更淡底、不粗體
        const st = sty({ color: gc.ink, fill: gc.sub, indent: 2 });
        aoa.push([T(g.title, band()), T(s.name, sty({ sz: 9, color: gc.ink, fill: gc.sub })), T('小計', st), N(s.sum, NUM_FMT, sty({ color: gc.ink, fill: gc.sub, h: 'right' })), pctOf(s.sum, sty({ color: gc.ink, fill: gc.sub, h: 'right' })), T('', sty({ fill: gc.sub }))]);
      }
    });
    // 大項小計：粗體、上框線（該大項的深色）、更淡底、該色字
    const bold = (o) => sty(Object.assign({ bold: true, color: gc.ink, fill: gc.sub, top: 'thin', topColor: gc.ink }, o || {}));
    const smallTxt = g.stock ? '這個月用掉（兩格都填才算）' : (g.estimated ? '含估算' : '');
    aoa.push([T(g.title, Object.assign(band(), { border: bold().border })), T('', bold()), T('小計', bold({ indent: 1 })), N(g.sum, NUM_FMT, bold({ h: 'right' })), pctOf(g.sum, bold({ h: 'right' })), T(smallTxt, bold({ sz: 9, bold: false, wrap: true }))]);
  });
  aoa.push([]);
  // 總計區：收入、支出、營業稅、其他收入、淨利、（有庫存資料時）實際耗用淨利。淨利與耗用淨利加大、上方雙線、依正負上綠／紅色。
  const hasReal = sheet.lines.some((l) => l[0] === '實際耗用淨利');
  const mainLabel = hasReal ? '實際耗用淨利' : '淨利';   // 畫面上的主數字
  sheet.lines.forEach((l) => {
    const label = l[0], isNet = label === '淨利' || label === '實際耗用淨利', value = l[1];
    // 收入列＝100%；支出、營業稅取絕對值（與畫面「占收入 53%」一致）；其餘照金額算（負金額＝負比例）
    const pct = pctOf(label === '收入' && den > 0 ? den : (label === '支出' || label === '營業稅') && typeof value === 'number' ? Math.abs(value) : value);
    const noteText = label === '淨利' ? netNote(sheet) : label === '實際耗用淨利' ? '畫面上的「耗用淨利」（算進庫存後）' : '';
    let st, z = NUM_FMT, rowH = 20;
    if (!isNet) st = (o) => sty(Object.assign({ fill: C.brandLight, color: '0F2A44' }, o || {}));
    else {
      const neg = typeof value === 'number' && value < 0, main = label === mainLabel;
      z = NUM_FMT_PLAIN;
      const fill = main ? (neg ? C.downSolid : C.upSolid) : (neg ? C.downBg : C.upBg), color = main ? C.white : (neg ? C.down : C.up);
      st = (o) => sty(Object.assign({ fill, color, bold: true, sz: main ? 14 : 12, top: 'double', topColor: main ? '0F2A44' : color, bottom: main ? 'medium' : 'thin', bottomColor: main ? '0F2A44' : color }, o || {}));
      rowH = main ? 34 : 26;
    }
    heights[at()] = rowH;
    const lab = isNet ? st({ indent: 1 }) : st({ bold: true, indent: 1 });
    aoa.push([T('總計', st({ sz: 9, h: 'center', bold: isNet })), T('', st()), T(label, lab), N(value, z, st({ h: 'right' })),
      Object.assign(pct, { s: st({ h: 'right' }) }), T(noteText, st({ sz: 9, bold: false, wrap: true }))]);
  });
  aoa.layout = { kind: 'month', merges, heights, cols: MONTH_COLS, freezeRows: MONTH_HEADER_ROW + 1, printTitleRow: MONTH_HEADER_ROW + 1, print: true };
  return aoa;
}

/** 「某店讀不到」的分頁：標題＋錯誤說明（資料與以前相同，只加標題樣式） */
export function buildErrorAoa(label, month, err, brand) {
  const C = COLORS, pal = brandPalette(brand);
  const aoa = [pad([T(label + '　' + month + '　本月損益', titleStyle(pal))], 4, sty({ fill: pal.main })),
    [T('讀取失敗：' + err, sty({ color: C.down, border: false, wrap: true }))]];
  aoa.layout = { kind: 'error', merges: [{ s: { r: 0, c: 0 }, e: { r: 0, c: 3 } }, { s: { r: 1, c: 0 }, e: { r: 1, c: 3 } }], heights: { 0: 30 }, cols: [20, 20, 20, 20] };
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
const withHeader = (aoa, brand) => { const pal = brandPalette(brand); if (aoa[0]) aoa[0].forEach((c) => { c.s = headerStyle(pal); }); aoa.layout = { kind: 'table', freezeRows: 1 }; return aoa; };

/** 「明細」分頁：把 buildEntriesCsvRows 的列放進去（欄位、順序不變），金額、分攤月數、認列金額轉成數值（空字串維持空白），文字拿掉 CSV 防注入前綴；表頭加粗＋品牌色底、凍結首列（brand＝單店下載時該店的品牌；全部門市不傳＝鼎兆元色） */
export function buildDetailAoa(csvRows, brand) {
  return withHeader(csvRows.map((row, i) => row.map((c, j) => {
    if (i > 0 && DETAIL_NUM_COLS[j] && c !== '' && c !== null && c !== undefined && isFinite(Number(c))) return { t: 'n', v: Number(c), z: DETAIL_NUM_COLS[j] };
    return TX(c);
  })), brand);
}

/** 「損益表」分頁：buildPnlCsvRows 的列（區塊、acc_id、科目、取值方式、金額、佔營收%、是否估算），金額欄（第 5 欄）轉成數值；表頭加粗＋底色、凍結首列 */
export function buildPnlTableAoa(csvRows, brand) {
  return withHeader(csvRows.map((row, i) => row.map((c, j) => (i > 0 && j === 4 && c !== '' && isFinite(Number(c)) ? { t: 'n', v: Number(c), z: '#,##0.00;-#,##0.00' } : TX(c)))), brand);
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
  const L = aoa.layout || {};
  const cols = L.cols || widths;
  if (cols) ws['!cols'] = cols.map((w) => ({ wch: w }));
  if (L.merges && L.merges.length) ws['!merges'] = L.merges;
  if (L.heights) { const rows = []; Object.keys(L.heights).forEach((r) => { rows[Number(r)] = { hpt: L.heights[r] }; }); for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = {}; ws['!rows'] = rows; }
  if (L.print) ws['!margins'] = { left: 0.5, right: 0.5, top: 0.7, bottom: 0.7, header: 0.3, footer: 0.3 };
  return ws;
}

/**
 * 組活頁簿。monthSheets：[{ name: '本月損益'｜'本月損益-店名', aoa }]（放在最前面，照順序）；lastAoa：最後一個分頁的內容；last：{ name, widths }，預設「明細」（損益表下載傳 { name: '損益表', widths }）。
 * 回傳 SheetJS workbook（xlsx-js-style 也是同一個 API）。各分頁的凍結／列印設定記在 wb.dzyLayouts，workbookBytes 寫檔時補進 xlsx。
 */
export function buildWorkbook(XLSX, monthSheets, lastAoa, last) {
  last = last || { name: '明細', widths: [14, 9, 9, 22, 14, 9, 14, 14, 20, 12, 20, 6, 14, 10] };
  const wb = XLSX.utils.book_new();
  const used = {}, layouts = [], titles = [];
  const add = (aoa, rawName, widths) => {
    const name = sheetNameOf(rawName, used);
    XLSX.utils.book_append_sheet(wb, toSheet(XLSX, aoa, widths), name);
    layouts.push(aoa.layout || {});
    if (aoa.layout && aoa.layout.printTitleRow) titles.push({ Name: '_xlnm.Print_Titles', Ref: "'" + name.replace(/'/g, "''") + "'!$" + aoa.layout.printTitleRow + ':$' + aoa.layout.printTitleRow, Sheet: layouts.length - 1 });
  };
  monthSheets.forEach((m) => add(m.aoa, m.name, MONTH_COLS));
  add(lastAoa, last.name, last.widths);
  if (titles.length) wb.Workbook = { Names: titles };
  wb.dzyLayouts = layouts;
  return wb;
}

/** 損益表下載的最後一個分頁設定 */
export const PNL_TABLE_LAST = { name: '損益表', widths: [10, 8, 24, 10, 14, 9, 9] };

/** 補進 sheet XML：凍結窗格、A4 直向寬度一頁、頁尾頁碼（xlsx-js-style／SheetJS 不會寫這幾項） */
export function patchSheetXml(xml, L) {
  if (L.freezeRows) {
    const y = L.freezeRows;
    xml = xml.replace(/<sheetView([^>]*?)\/>/, '<sheetView$1><pane ySplit="' + y + '" topLeftCell="A' + (y + 1) + '" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A' + (y + 1) + '" sqref="A' + (y + 1) + '"/></sheetView>');
  }
  if (L.print) {
    if (!/<sheetPr[ >/]/.test(xml)) xml = xml.replace('<dimension', '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension');
    const setup = '<pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="0"/><headerFooter><oddFooter>&amp;C第 &amp;P 頁／共 &amp;N 頁</oddFooter></headerFooter>';
    if (/<pageMargins[^>]*\/>/.test(xml)) xml = xml.replace(/(<pageMargins[^>]*\/>)/, '<printOptions horizontalCentered="1"/>$1' + setup);
    else xml = xml.replace(/<ignoredErrors|<\/worksheet>/, (m) => '<printOptions horizontalCentered="1"/><pageMargins left="0.5" right="0.5" top="0.7" bottom="0.7" header="0.3" footer="0.3"/>' + setup + m);
  }
  return xml;
}

/** 活頁簿 → xlsx 位元組（Uint8Array）。有凍結／列印設定的分頁，寫完後從 zip 裡補（找不到就維持原樣） */
export function workbookBytes(XLSX, wb) {
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  let bytes = out instanceof Uint8Array ? out : new Uint8Array(out);
  const layouts = wb.dzyLayouts;
  if (!layouts || !layouts.some((L) => L.freezeRows || L.print) || !XLSX.CFB || typeof TextDecoder === 'undefined') return bytes;
  try {
    const zip = XLSX.CFB.read(bytes, { type: 'array' });
    let changed = false;
    layouts.forEach((L, i) => {
      const k = zip.FullPaths.findIndex((p) => /xl\/worksheets\/sheet(\d+)\.xml$/.test(p) && Number(RegExp.$1) === i + 1);
      if (k < 0) return;
      const entry = zip.FileIndex[k];
      const before = new TextDecoder('utf-8').decode(entry.content), after = patchSheetXml(before, L);
      if (after === before) return;
      const enc = new TextEncoder().encode(after);
      entry.content = enc; entry.size = enc.length; changed = true;
    });
    if (changed) { const w = XLSX.CFB.write(zip, { fileType: 'zip', type: 'array' }); bytes = w instanceof Uint8Array ? w : new Uint8Array(w); }
  } catch (e) { /* 補不進去也沒關係：樣式與資料已經在，只是少了凍結／列印設定 */ }
  return bytes;
}
