/**
 * modules/eng-shared/sched.js — 「新增專案」時，把簽約日到開幕日之間先排出八站的預計日（表單的預設值，之後可一站一站改）。
 * 這是「輸入」不是算結果：後端要求建立時給滿八個日期，並自己檢查順序與格式；延後連動、金額一律是後端算。
 */
'use strict';

const FRAC = [0, 0.12, 0.22, 0.55, 0.75, 0.85, 0.92, 1];
const ms = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '')); return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : NaN; };
const pad = (n) => String(n).padStart(2, '0');
const iso = (t) => { const x = new Date(t); return `${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}`; };

/** 回八個 'YYYY-MM-DD'；日期不對回 null */
export function defaultPlans(signDate, openDate) {
  const a = ms(signDate); const b = ms(openDate);
  if (!(a >= 0) || !(b >= 0) || b < a) return null;
  const span = Math.round((b - a) / 86400000);
  return FRAC.map((f, i) => (i === 7 ? openDate : iso(a + Math.round(span * f) * 86400000)));
}
