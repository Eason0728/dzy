/**
 * modules/eng-equip/fmt.js — 設備的日期怎麼寫。設備的日期常常跨年（2025 年裝的、下次保養在明年），
 * 只寫「1/10（日）」會分不出是哪一年，所以：跟「今天」同一年的寫「12/24（四）」（跟全站一樣），不同年的多寫年份「2027/1/10（日）」。
 * 這裡只比較兩個 YYYY-MM-DD 字串的前四碼（不做日期運算）；沒給今天（例如二次確認的字）就一律寫出年份。
 */
'use strict';

import * as C from '../eng-shared/calc.js';

const WD = '日一二三四五六';

/** '2027-01-10' → '2027/1/10（日）'；不是 ISO 的原樣放回；空的回空字串 */
export function dwFull(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ''));
  if (!m) return s ? C.d(s) : '';
  return `${m[1]}/${Number(m[2])}/${Number(m[3])}（${WD[new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay()]}）`;
}
/** 跟今天同一年就不寫年份（12/24（四）），不同年才寫 */
export function dwNear(s, today) {
  const m = /^(\d{4})-/.exec(String(s || ''));
  const t = /^(\d{4})-/.exec(String(today || ''));
  if (!s) return '';
  return m && t && m[1] === t[1] ? C.dw(s) : dwFull(s);
}
/** 沒有星期的短日期（保養紀錄右邊「下次保養 …」）：同年 12/1、不同年 2027/12/1 */
export function dNear(s, today) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ''));
  const t = /^(\d{4})-/.exec(String(today || ''));
  if (!m) return s ? String(s) : '';
  return t && m[1] === t[1] ? C.d(s) : `${m[1]}/${Number(m[2])}/${Number(m[3])}`;
}
