/**
 * modules/eng-fees/fmt.js — 加盟店費用模組的「顯示用」小工具：金額寫法、月份寫法、台北日期、狀態名稱。
 * 規矩：金額一律是後端算好的整數；這裡只加千分位，不加總、不算稅。月份只做「月份 ±1」這種日曆運算（不是金額）。
 */
'use strict';

import * as U from '../eng-shared/ui.js';

export const FEE_STATE_NAME = { draft: '等簽回', signed: '已簽回', billed: '已列入對帳單', void: '已作廢' };
export const STMT_STATE_NAME = { draft: '草稿', confirmed: '已確認', paid: '已付款', void: '已作廢' };

const intOf = (n) => Math.round(Number(n) || 0);

/**
 * 一個金額：千分位、整數、後面帶「元」。包在 span 裡並把數字放進 data-amt，
 * 測試與列印版用它確認畫面上每一個金額都是後端給的那個數字。unit:false 只寫數字（表格欄頭已經寫了「元」時用）。
 */
export function amt(n, unit) {
  const v = intOf(n);
  return `<span class="eng-amt" data-amt="${v}">${U.money(v)}${unit === false ? '' : ' 元'}</span>`;
}
/** 純文字的金額（確認視窗、CSV 以外的句子用）：1,500 元 */
export const amtText = (n) => `${U.money(intOf(n))} 元`;

/** '2027-01' → '2027 年 1 月' */
export function monthLabel(ym) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(ym || ''));
  return m ? `${m[1]} 年 ${Number(m[2])} 月` : String(ym || '');
}
/** '2027-01' → '1 月'（同一年的短寫法） */
export function monthShort(ym) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(ym || ''));
  return m ? `${Number(m[2])} 月` : String(ym || '');
}
/** 月份加減（日曆運算）：addMonth('2027-01', -1) → '2026-12' */
export function addMonth(ym, n) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(ym || ''));
  if (!m) return String(ym || '');
  const t = Number(m[1]) * 12 + (Number(m[2]) - 1) + Number(n);
  const y = Math.floor(t / 12);
  return `${y}-${String(t - y * 12 + 1).padStart(2, '0')}`;
}
/** 今天（YYYY-MM-DD）的上個月（YYYY-MM） */
export const prevMonthOf = (today) => addMonth(String(today || '').slice(0, 7), -1);

/** '2027-02-01T02:10:00Z' → '2027-02-01'（台北日期；台灣沒有日光節約，固定 +8 小時）；不是時間字串回空 */
export function taipeiDate(iso) {
  const ms = Date.parse(String(iso || ''));
  return Number.isFinite(ms) ? new Date(ms + 8 * 3600000).toISOString().slice(0, 10) : '';
}

export const feeStateName = (f) => (f && f.stateName) || FEE_STATE_NAME[f && f.state] || '';
export const stmtStateName = (s) => (s && s.stateName) || STMT_STATE_NAME[s && s.state] || '';

/** 費用狀態標籤：等簽回＝橘、已簽回＝藍、已列入＝綠勾、作廢＝灰 */
export function feeTag(f) {
  const s = f && f.state;
  if (s === 'draft') return U.tag('等簽回', 'warn');
  if (s === 'signed') return U.tag('已簽回', 'info');
  if (s === 'billed') return U.okMark('已列入對帳單');
  if (s === 'void') return U.tag('已作廢', 'mute');
  return U.tag(U.esc(feeStateName(f)), 'mute');
}
/** 對帳單狀態標籤：草稿＝橘、已確認＝藍（逾期＝紅）、已付＝綠勾、作廢＝灰 */
export function stmtTag(s) {
  const st = s && s.state;
  if (st === 'draft') return U.tag('草稿', 'warn');
  if (st === 'confirmed') return Number(s.overdueDays) > 0 ? U.tag('已確認・逾期', 'bad') : U.tag('已確認', 'info');
  if (st === 'paid') return U.okMark('已付款');
  if (st === 'void') return U.tag('已作廢', 'mute');
  return U.tag(U.esc(stmtStateName(s)), 'mute');
}

/** 檔案分兩種：照片（縮圖）與文件（PDF 之類，一個按鈕開） */
export const isDocFile = (f) => !!f && typeof f === 'object' && (f.kind === 'doc' || /pdf|doc/i.test(String(f.type || '')));
export const idsOf = (list) => (Array.isArray(list) ? list : []).map((f) => (f && typeof f === 'object' ? f.id : f)).filter(Boolean);
