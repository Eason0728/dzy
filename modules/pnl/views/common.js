/**
 * modules/pnl/views/common.js — 各分頁共用的小零件（門市／月份選單、讀取中、錯誤卡）
 * 樣式一律用管理系統既有 class（card、field、input、btn、table、tag…），不帶損益舊網站的品牌主題。
 */
'use strict';

import { sortUnits } from '../../staff-shared/unit-order.js';
import { call, errText } from '../lib/api.js';
import { storeOptions } from '../state.js';
import { monthPickerHtml, bindMonthPickers } from './month-picker.js';
import { buildEntriesCsvRows, buildCsv, withBom, csvFilename } from './dashboard-lib.js';

/** 最近 n 個月（含本月，新到舊）'YYYY-MM' */
export function monthList(cur, n) {
  const out = [];
  let y = Number(cur.slice(0, 4)), m = Number(cur.slice(5, 7));
  for (let i = 0; i < (n || 24); i++) {
    out.push(y + '-' + String(m).padStart(2, '0'));
    m--; if (m < 1) { m = 12; y--; }
  }
  return out;
}

export function storeSelectHtml(esc, options, cur, id) {
  return `<div class="field"><label class="field-label" for="${id}">門市</label>
    <select class="input" id="${id}" data-role="pnl-store">${sortUnits(options, (s) => s.store_id).map((s) => `<option value="${esc(s.store_id)}"${s.store_id === cur ? ' selected' : ''}>${esc(s.name || s.store_id)}</option>`).join('')}</select></div>`;
}

/** 月份選單（年＋月兩個下拉）：可選範圍＝本月往前 24 個月；目前選的月份若不在範圍（網址帶來的）一併可選。隱藏欄位 data-role="pnl-month" 帶 'YYYY-MM'。 */
export function monthSelectHtml(esc, cur, thisMonth, id) {
  return `<div class="field"><label class="field-label" for="${id}">月份</label>
    ${monthPickerHtml(esc, { value: cur, max: thisMonth, id, role: 'pnl-month' })}</div>`;
}

export { monthPickerHtml, bindMonthPickers };

/** 讀取中（管理系統樣式；任何畫面都不會出現登入表單） */
export function loadingHtml(text) {
  return `<div class="card" data-role="pnl-loading"><p class="text-muted">${text || '讀取中…'}</p></div>`;
}

export function noticeHtml(esc, text, role) {
  return `<div class="card" data-role="${role || 'pnl-notice'}"><p class="text-muted">${esc(text)}</p></div>`;
}

export function errorHtml(esc, text) {
  return `<div class="card" data-role="pnl-error"><p>${esc(text)}</p><button type="button" class="btn" data-act="pnl-retry">重新整理</button></div>`;
}

/** 金額（整數元，千分位；小數 2 位內照實顯示） */
export function money(n) {
  if (typeof n !== 'number' || !isFinite(n)) return '';
  const r = Math.round(n * 100) / 100;
  return r.toLocaleString('zh-TW', { maximumFractionDigits: 2 });
}

export function downloadCsvFile(filename, csvWithBom) {
  const url = URL.createObjectURL(new Blob([csvWithBom], { type: 'text/csv;charset=utf-8;' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.setAttribute('data-role', 'pnl-download');
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 下載明細 CSV（本月損益、比較走勢共用）；單位自己的科目名稱由後端 unit_accounts 帶回 */
export async function downloadEntriesCsv(ctx, btn, o) {
  btn.disabled = true;
  const r = await call(ctx, 'exportEntries', { store_id: o.store, month: o.month });
  if (!o.isAlive()) return;
  btn.disabled = false;
  if (!r.ok) { ctx.ui.toast(errText(r), 'error'); return; }
  const stores = {}, names = {};
  storeOptions(o.settings, false).forEach((x) => { stores[x.store_id] = x; });
  ((o.settings && o.settings.accounts) || []).forEach((a) => { names[a.acc_id] = a.name; });
  ((r.data && r.data.unit_accounts) || []).forEach((a) => { names[a.store_id + '|' + a.acc_id] = a.name; });
  const rows = buildEntriesCsvRows((r.data && r.data.entries) || [], {
    accountName: (id, sid) => names[sid + '|' + id] || names[id] || id,
    storeName: (sid) => (stores[sid] && stores[sid].name) || sid,
    storeBrand: (sid) => (stores[sid] && stores[sid].brand) || ''
  });
  downloadCsvFile(csvFilename('明細', o.label, o.month), withBom(buildCsv(rows)));
}
