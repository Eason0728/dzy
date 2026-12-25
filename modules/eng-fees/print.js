/**
 * modules/eng-fees/print.js — 對帳單的列印版面（瀏覽器列印／存 PDF）、下載 CSV、給加盟主簽的報價確認單。規格 6.5。
 * 數字一律是後端算好的（stmt.total、lines[].total、items[].amount…），這裡只排版、加千分位；沒有任何加總、算稅。
 * 列印做法：把 <section class="eng-print"> 複製一份放到 <body> 最外層（#eng-print-root），列印時其他東西全部 display:none，
 * 這樣不管平台殼外面有多少層捲動容器、固定高度，都不會被切到；列印完（或離開頁面）就移掉。
 * 版面：A4 直式；抬頭（店名、月份、對帳單編號與版次、產生日、確認日、付款期限）、明細表（日期、項目、數量、單價、金額；表頭每頁重複、一列不被切開）、
 * 合計、「金額均含稅」、備註欄、頁尾；草稿印「草稿，尚未確認」、作廢印「已作廢」。
 */
'use strict';

import * as U from '../eng-shared/ui.js';
import * as C from '../eng-shared/calc.js';
import { amt, monthLabel, taipeiDate, stmtStateName } from './fmt.js';

const E = U.esc;
const dw = (d) => (d ? C.dw(d) : '');
const fmtQty = (q) => String(Number(q));

/* ───────────────────────── 對帳單 ───────────────────────── */

/** 頁首大字：草稿、作廢才有；其他狀態回空字串 */
export function markOf(stmt) {
  if (stmt.state === 'draft') return `<p class="eng-print-mark is-draft" role="note">草稿，尚未確認</p>`;
  if (stmt.state === 'void') return `<p class="eng-print-mark is-void" role="note">已作廢</p>`;
  return '';
}

function metaRows(stmt) {
  const due = stmt.dueOn ? dw(stmt.dueOn) : (stmt.state === 'draft' ? '確認後才會訂' : '');
  const rows = [
    ['店名', E(stmt.store)],
    ['對帳月份', E(monthLabel(stmt.month))],
    ['對帳單編號', `${E(stmt.id)}　第 ${Number(stmt.rev)} 版`],
    ['產生日', E(dw(taipeiDate(stmt.createdAt)))],
    stmt.confirmedOn ? ['確認日', E(dw(stmt.confirmedOn))] : null,
    ['付款期限', E(due)],
    stmt.state === 'paid' && stmt.paidOn ? ['付款日', E(dw(stmt.paidOn))] : null,
    stmt.state === 'void' && stmt.voidReason ? ['作廢原因', E(stmt.voidReason)] : null
  ].filter(Boolean);
  return rows.map(([k, v]) => `<tr><th scope="row">${k}</th><td>${v}</td></tr>`).join('');
}

function feeGroup(l) {
  const items = Array.isArray(l.items) ? l.items : [];
  const signed = l.signedOn ? `（${C.d(l.signedOn)} 簽回報價單）` : '';
  const head = `<tr class="is-fee"><td class="d" data-l="日期">${E(dw(l.feeOn))}</td><td class="t" colspan="4"><b>${E(l.title)}</b><span class="s">${E(signed)}</span></td></tr>`;
  // 表頭 5 欄（日期｜項目｜數量｜單價｜金額）：每一種列的格數（含 colspan）都要是 5。品項列第一格留空（日期只寫在費用標題列）。
  const body = items.map((it) => `<tr class="is-item"><td class="e"></td><td class="n">${E(it.name)}</td>`
    + `<td class="q is-right" data-l="數量">${E(fmtQty(it.qty))} ${E(it.unit)}</td>`
    + `<td class="p is-right" data-l="單價">${amt(it.price, false)}</td>`
    + `<td class="a is-right" data-l="金額">${amt(it.amount, false)}</td></tr>`).join('');
  const sub = `<tr class="is-sub"><td class="k" colspan="4">小計・${E(l.title)}</td><td class="a is-right">${amt(l.total, false)}</td></tr>`;
  return `<tbody class="eng-print-fee" data-fee="${E(l.feeId)}">${head}${body}${sub}</tbody>`;
}

/** 對帳單整份（畫面預覽與列印共用）。stmt：engStmtGet 的 stmt */
export function statementHtml(stmt) {
  const lines = Array.isArray(stmt.lines) ? stmt.lines : [];
  const groups = lines.length ? lines.map(feeGroup).join('') : `<tbody><tr class="is-none"><td colspan="5">這張對帳單裡沒有費用</td></tr></tbody>`;
  return `<section class="eng-print" data-stmt="${E(stmt.id)}" data-state="${E(stmt.state)}" aria-label="工程費用對帳單">`
    + markOf(stmt)
    + `<h2 class="eng-print-h">工程費用對帳單</h2>`
    + `<table class="eng-print-meta"><tbody>${metaRows(stmt)}</tbody></table>`
    + `<table class="eng-print-t"><thead><tr><th scope="col">日期（星期）</th><th scope="col">項目</th><th scope="col" class="is-right">數量</th><th scope="col" class="is-right">單價（元）</th><th scope="col" class="is-right">金額（元）</th></tr></thead>`
    + groups
    + `<tbody class="eng-print-sum"><tr class="is-total"><td class="k" colspan="4">合計（${lines.length} 筆費用）</td><td class="a is-right">${amt(stmt.total)}</td></tr></tbody></table>`
    + `<p class="eng-print-tax">金額均含稅</p>`
    + `<div class="eng-print-note"><span>備註：</span></div>`
    + `<p class="eng-print-foot">${E(stmt.store)}・${E(monthLabel(stmt.month))}對帳單・${E(stmt.id)} 第 ${Number(stmt.rev)} 版・${E(stmtStateName(stmt))}</p>`
    + `</section>`;
}

/* ───────────────────────── CSV ───────────────────────── */

export const CSV_HEAD = ['對帳單編號', '店名', '對帳月份', '版次', '狀態', '費用日期', '費用', '品項', '單位', '數量', '單價', '金額', '費用小計', '簽回日'];

/**
 * 一格：含逗號、雙引號、換行就加引號（雙引號寫兩個）；數字原樣、空值空白。
 * 文字開頭是 = + - @、tab、CR 時（Excel／Sheets 會當公式執行），前面先加一個單引號 '，再照上面的規則加引號。數字（typeof number）不動，負數也一樣。
 */
export function csvCell(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
/** 數字欄（數量、單價、金額、小計）：後端給的是數字就原樣；萬一是數字字串，轉成數字（不能被當文字加單引號）；空的留空 */
const csvNum = (v) => (v === '' || v === null || v === undefined ? '' : (Number.isFinite(Number(v)) ? Number(v) : v));
const csvLine = (cells) => cells.map(csvCell).join(',');

/**
 * 整份 CSV 文字：UTF-8 的 BOM 開頭、CRLF 換行；每個品項一列，金額欄（單價、金額、費用小計）是純數字（沒有逗號、沒有「元」）。
 * 費用小計只寫在每筆費用的第一列，最後一列是合計（也在費用小計欄），所以直接加總「金額」欄＝合計。
 */
export function statementCsv(stmt) {
  const head = [stmt.id, stmt.store, stmt.month, Number(stmt.rev), stmtStateName(stmt)];
  const out = [csvLine(CSV_HEAD)];
  (stmt.lines || []).forEach((l) => {
    const items = Array.isArray(l.items) && l.items.length ? l.items : [null];
    items.forEach((it, i) => {
      out.push(csvLine(head.concat([l.feeOn, l.title, it ? it.name : '', it ? it.unit : '', it ? csvNum(it.qty) : '', it ? csvNum(it.price) : '', it ? csvNum(it.amount) : '', i === 0 ? csvNum(l.total) : '', l.signedOn || ''])));
    });
  });
  out.push(csvLine(head.concat(['', '合計', '', '', '', '', '', csvNum(stmt.total), ''])));
  return '﻿' + out.join('\r\n') + '\r\n';
}
const FILE_BAD = /[\\/:*?"<>|\r\n]/g;
/** 對帳單-<店名>-<YYYY-MM>-v<rev>.csv */
export const csvName = (stmt) => `對帳單-${String(stmt.store || '').replace(FILE_BAD, '_')}-${stmt.month}-v${Number(stmt.rev)}.csv`;

/* ───────────────────────── 給加盟主簽的報價確認單 ───────────────────────── */

/** fee：engFeeGet 的 fee。列印出來請加盟主簽名、蓋章後拍照上傳（簽回）。 */
export function quoteHtml(fee) {
  const rows = (fee.lines || []).map((l) => `<tr class="is-item"><td class="n">${E(l.name)}</td><td class="q is-right" data-l="數量">${E(fmtQty(l.qty))} ${E(l.unit)}</td>`
    + `<td class="p is-right" data-l="單價">${amt(l.price, false)}</td><td class="a is-right" data-l="金額">${amt(l.amount, false)}</td></tr>`).join('');
  return `<section class="eng-print is-quote" data-fee="${E(fee.id)}" aria-label="工程費用報價確認單">`
    + `<h2 class="eng-print-h">工程費用報價確認單</h2>`
    + `<table class="eng-print-meta"><tbody>`
    + `<tr><th scope="row">店名</th><td>${E(fee.store)}</td></tr>`
    + `<tr><th scope="row">項目</th><td>${E(fee.title)}</td></tr>`
    + `<tr><th scope="row">費用日期</th><td>${E(dw(fee.feeOn))}</td></tr>`
    + `<tr><th scope="row">編號</th><td>${E(fee.id)}</td></tr></tbody></table>`
    + `<table class="eng-print-t"><thead><tr><th scope="col">項目</th><th scope="col" class="is-right">數量</th><th scope="col" class="is-right">單價（元）</th><th scope="col" class="is-right">金額（元）</th></tr></thead>`
    + `<tbody class="eng-print-fee">${rows}</tbody>`
    + `<tbody class="eng-print-sum"><tr class="is-total"><td class="k" colspan="3">合計</td><td class="a is-right">${amt(fee.total)}</td></tr></tbody></table>`
    + `<p class="eng-print-tax">金額均含稅</p>`
    + `<div class="eng-print-sign"><p>加盟主簽名或蓋章：</p><p>簽回日期：　　　年　　月　　日</p></div>`
    + `</section>`;
}

/* ───────────────────────── 會碰畫面的：列印、下載 ───────────────────────── */

export const PRINT_ROOT_ID = 'eng-print-root';
/** 列印時才存在的樣式（@page 是全域的，所以只在列印的那一刻放進頁面） */
export const PRINT_ROOT_CSS = `@page{size:A4 portrait;margin:14mm}
#${PRINT_ROOT_ID}{display:none}
@media print{
  html,body{height:auto !important;overflow:visible !important;background:#fff !important}
  body.eng-printing > *:not(#${PRINT_ROOT_ID}){display:none !important}
  body.eng-printing #${PRINT_ROOT_ID}{display:block !important}
}`;

/** 移掉列印用的暫時節點（列印完、離開頁面都叫一次） */
export function cleanupPrint() {
  if (typeof document === 'undefined') return;
  document.body.classList.remove('eng-printing');
  const old = document.getElementById(PRINT_ROOT_ID);
  if (old) old.remove();
}

/** 列印／存 PDF：html 是 statementHtml 或 quoteHtml 的結果。回 true＝已叫出列印視窗 */
export function printHtml(html) {
  if (typeof document === 'undefined' || typeof window === 'undefined' || typeof window.print !== 'function') return false;
  cleanupPrint();
  const root = document.createElement('div');
  root.id = PRINT_ROOT_ID;
  root.innerHTML = `<style>${PRINT_ROOT_CSS}</style>${html}`;
  document.body.appendChild(root);
  document.body.classList.add('eng-printing');
  const done = () => { window.removeEventListener('afterprint', done); cleanupPrint(); };
  window.addEventListener('afterprint', done);
  try { window.print(); } catch (_) { done(); return false; }
  return true;
}

/** 下載 CSV（先在使用者點下去的當下就做完，手機才不會被擋） */
export function downloadCsv(name, text) {
  if (typeof document === 'undefined' || typeof Blob === 'undefined') return false;
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 4000);
  return true;
}
