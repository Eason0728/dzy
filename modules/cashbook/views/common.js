/**
 * modules/cashbook/views/common.js — 四個分頁共用的小零件（工具列、店別／月份選單、提示列、錯誤卡）
 * 工具列（2026-12-20 新外觀）：頁頂一排，左邊篩選（店別、月份、搜尋），右邊這頁的切換（分段按鈕）；
 * data-role／id 沿用舊的（cb-store、cb-month、cb-msg），事件處理不用改。
 */
'use strict';

import { monthOptions } from '../lib/util.js';

const SEARCH_ICON = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="7" cy="7" r="4.8"/><path d="M10.6 10.6 14 14"/></svg>';

export function storeSelectHtml(esc, stores, cur, id) {
  return `<span class="cb-selw"><select class="cb-sel" id="${id}" data-role="cb-store" aria-label="店別">${stores.map((s) => `<option value="${esc(s.code)}"${s.code === cur ? ' selected' : ''}>${esc(s.name || s.code)}</option>`).join('')}</select></span>`;
}

/** 月份選單：最近 24 個月；目前選的月份若更早（網址帶來的）一併列出 */
export function monthSelectHtml(esc, cur, id, now, n) {
  const list = monthOptions(now || new Date(), n || 24);
  if (cur && list.indexOf(cur) === -1) list.push(cur);
  return `<span class="cb-selw"><select class="cb-sel" id="${id}" data-role="cb-month" aria-label="月份">${list.map((m) => `<option value="${esc(m)}"${m === cur ? ' selected' : ''}>${esc(m)}</option>`).join('')}</select></span>`;
}

/** 搜尋框（只在收支明細用；純前端篩選，不送任何請求） */
export function searchHtml(esc, value) {
  return `<span class="cb-searchw">${SEARCH_ICON}<input type="search" class="cb-search" data-role="cb-search" placeholder="找項目、科目" aria-label="搜尋項目或科目" autocomplete="off" value="${esc(value || '')}"></span>`;
}

/** 全部／支出／收入 分段按鈕（只在收支明細用） */
export function segHtml(cur) {
  const b = (label, kind) => `<button type="button" class="cb-segb${cur === kind ? ' is-on' : ''}" data-role="cb-seg" data-kind="${kind}" aria-pressed="${cur === kind ? 'true' : 'false'}">${label}</button>`;
  return `<div class="cb-seg" role="group" aria-label="收支別">${b('全部', '')}${b('支出', '支出')}${b('收入', '收入')}</div>`;
}

/**
 * 頁頂工具列。o: { esc, stores, store, month（不給＝這頁不選月份）, withSearch, query, withSeg, kind }
 * 右邊的分段按鈕靠 .cb-sp 推到最右。
 */
export function toolbarHtml(o) {
  const esc = o.esc;
  return `<div class="cb-bar" data-role="cb-bar">${storeSelectHtml(esc, o.stores, o.store, 'cb-store')}`
    + (o.month !== undefined ? monthSelectHtml(esc, o.month, 'cb-month') : '')
    + (o.withSearch ? searchHtml(esc, o.query) : '')
    + (o.withSeg ? `<span class="cb-sp"></span>${segHtml(o.kind || '')}` : '')
    + '</div>';
}

/** 工具列下面的提示列（讀取中、錯誤；沒有字就不佔位）。level 只給匯出頁用 */
export function msgHtml(esc, msg, level) {
  return `<p class="cb-msg" data-role="cb-msg"${level !== undefined ? ` data-level="${esc(level || '')}"` : ''}>${esc(msg || '')}</p>`;
}

export function noticeHtml(esc, text, role) {
  return `<div class="card" data-role="${role || 'cb-notice'}"><p class="text-muted">${esc(text)}</p></div>`;
}

export const NO_STORES = '目前現金帳裡還沒有任何門市的帳。';
