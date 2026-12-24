/**
 * modules/ai-help/usage-count.js — 用量四格的「幾題沒答出來」「👎 幾題」（純函式，不碰畫面）。
 * 2026-12-24：後端 aihUsage 多回 unanswered_count、down_count（逐列數出來的實際題數）→ 有就用；
 * 沒回（Mac mini 還沒更新）或不合理（不是 0 以上、不大於題數的整數）→ 退回舊算法：題數×比例 四捨五入。
 */
'use strict';

/** 題數×比例 四捨五入；題數或比例不是數字 → null（舊算法，原樣保留） */
export const countOf = (n, ratio) => (typeof n === 'number' && typeof ratio === 'number' && isFinite(ratio) ? Math.round(n * ratio) : null);

/** 後端給的實際題數是否可用：0 以上、不大於題數的整數 */
export const validCount = (v, total) => typeof v === 'number' && typeof total === 'number' && Number.isInteger(v) && v >= 0 && v <= total;

/** 沒答出來幾題：優先 d.unanswered_count；否則 題數 − 答得出來題數（反推）；都算不出 → null */
export function unansweredOf(d) {
  if (!d || typeof d !== 'object') return null;
  if (validCount(d.unanswered_count, d.count)) return d.unanswered_count;
  const a = countOf(d.count, d.answered_ratio);
  return typeof d.count === 'number' && a !== null ? d.count - a : null;
}

/** 👎 幾題：優先 d.down_count；否則 題數×down_ratio 四捨五入；算不出 → null */
export function downOf(d) {
  if (!d || typeof d !== 'object') return null;
  if (validCount(d.down_count, d.count)) return d.down_count;
  return countOf(d.count, d.down_ratio);
}
