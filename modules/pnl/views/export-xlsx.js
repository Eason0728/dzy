/**
 * modules/pnl/views/export-xlsx.js — 匯出 Excel 的共用步驟（設定頁「匯出 Excel」、比較走勢頁「下載損益表 Excel」共用；純函式在 export-xlsx-lib.js）
 * 「本月損益」分頁的資料＝「本月損益」頁同一支 getMonth＋buildSheet，不另算。
 */
'use strict';

import { call, errText } from '../lib/api.js';
import { currentMonth } from '../bridge.js';
import { buildSheet } from './month-lib.js';
import { buildMonthAoa, buildErrorAoa } from './export-xlsx-lib.js';

const two = (n) => (n < 10 ? '0' : '') + n;
/** 下載時間（本機時間）YYYY-MM-DD HH:mm，顯示在「本月損益」分頁的狀態列 */
export function stamp(d) { d = d || new Date(); return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + ' ' + two(d.getHours()) + ':' + two(d.getMinutes()); }

export function downloadXlsxFile(filename, bytes) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.setAttribute('data-role', 'pnl-download');
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * 一家一頁的「本月損益」分頁。o：{ ids, month, accounts, labelOf(id), brandOf(id)（品牌字串，決定標題列顏色；沒給＝鼎兆元色）, first?: {id, data}（已經讀好的那一家，不再讀）, isAlive(), onProgress(i, n) }
 * 單店：分頁名「本月損益」，讀不到就回 { ok:false, error }；多店：「本月損益-店名」，某店讀不到只在該分頁寫錯誤說明、記進 failed。
 * 頁面已離開回 null。
 */
export async function collectMonthSheets(ctx, o) {
  const multi = o.ids.length > 1, sheets = [], failed = [], at = stamp();
  for (let i = 0; i < o.ids.length; i++) {
    const id = o.ids[i], label = o.labelOf(id), name = multi ? '本月損益-' + label : '本月損益';
    let data = o.first && o.first.id === id ? o.first.data : null, err = '';
    if (!data) {
      if (multi && o.onProgress) o.onProgress(i + 1, o.ids.length);
      const m = await call(ctx, 'getMonth', { store_id: id, month: o.month });
      if (!o.isAlive()) return null;
      if (!m.ok || !m.data || !m.data.result) err = errText(m); else data = m.data;
    }
    if (!data) {
      if (!multi) return { ok: false, error: err };
      failed.push(label);
      sheets.push({ name, aoa: buildErrorAoa(label, o.month, err, o.brandOf && o.brandOf(id)) });
      continue;
    }
    const sheet = buildSheet({ data, accounts: o.accounts, month: o.month, thisMonth: currentMonth() });
    sheets.push({ name, aoa: buildMonthAoa(sheet, { storeName: label, month: o.month, status: data.status, values: data.result.accounts, downloadedAt: at, brand: o.brandOf ? o.brandOf(id) : '' }) });
  }
  return { ok: true, sheets, failed };
}
