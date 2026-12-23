/**
 * modules/audit-shared/years.js — 稽核兩個模組（盤點抽查、營運稽核）共用的「可選年份」純函式（2026-12-23）
 *
 * 為什麼有這支：原本兩個模組各自把年份寫死 2026（總覽下拉、填寫頁的 12 個月、首頁待辦的「本月」判斷），
 * 2027/1/1 起同仁選不到 2027、填寫頁也會把 2027 的月份擋回 2026-01。改成「從 2026 起到今年（台北時間）每一年」，
 * 跨年後自動可用，2026 的舊資料照常看得到。
 *
 * 這支是純 ESM（跟 api.js 同一類，模組直接 import），不是 UMD，所以不必經過 umd-bridge.js。
 * 每個函式都吃一個可注入的「現在」（Date），測試用；不傳就用真實現在。
 * 「今年」一律台北時間：台灣沒有日光節約，+8 小時後取 UTC 欄位＝台北的年月，不受執行環境時區影響
 * （跨年當晚 UTC 還在前一年；同 audit-stock/views/fill-submit.js 的 taipei()）。
 */

/** 稽核資料的起始年份（最早的一年）。 */
export const FIRST_YEAR = 2026;

function pad2(n) {
  return (n < 10 ? '0' : '') + n;
}

/** 今年（台北時間），數字。 */
export function taipeiYear(now) {
  const t = new Date((now || new Date()).getTime() + 8 * 3600e3);
  return t.getUTCFullYear();
}

/** 可選年份（字串、由舊到新）：FIRST_YEAR 到今年；今年早於 FIRST_YEAR（時鐘錯亂）時至少回 FIRST_YEAR。 */
export function auditYears(now) {
  const last = Math.max(FIRST_YEAR, taipeiYear(now));
  const out = [];
  for (let y = FIRST_YEAR; y <= last; y++) out.push(String(y));
  return out;
}

/** 預設選的年份＝今年（字串）；範圍外時退成最近的可選年份。 */
export function defaultYear(now) {
  const yrs = auditYears(now);
  return yrs[yrs.length - 1];
}

/** 這個年份（字串或數字）是不是可選年份。 */
export function isAuditYear(year, now) {
  return auditYears(now).indexOf(String(year)) !== -1;
}

/** 填寫頁的月份清單：每個可選年份 12 個月，由舊到新（'2026-01' … '今年-12'）。 */
export function auditMonthList(now) {
  const months = [];
  auditYears(now).forEach((y) => {
    for (let m = 1; m <= 12; m++) months.push(y + '-' + pad2(m));
  });
  return months;
}

/** 'YYYY-MM' 的年份在可選範圍內就原樣回傳，否則回第一年一月（舊行為：2026-01）。 */
export function clampMonth(month, now) {
  const m = String(month || '');
  return isAuditYear(m.slice(0, 4), now) ? m : FIRST_YEAR + '-01';
}

/** 草稿一覽用的月份標籤：'2026-06' → '2026 年 6 月'（跨年後同月份的草稿才分得出來）；格式不對原樣回傳。 */
export function yearMonthLabel(month) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(month || ''));
  return m ? m[1] + ' 年 ' + Number(m[2]) + ' 月' : String(month || '');
}
