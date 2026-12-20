/**
 * modules/cashbook/lib/util.js — 收支管理的純函式（不碰 DOM、不碰網路，node 測試直接 import）
 * 日期一律用台北時間（UTC+8）算，不吃瀏覽器所在時區。
 */
'use strict';

/** 台北現在的年月日 */
export function taipeiParts(now) {
  const t = new Date((now instanceof Date ? now : new Date()).getTime() + 8 * 3600 * 1000);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

const pad2 = (n) => (n < 10 ? '0' : '') + n;
export const ymKey = (y, m) => y + '-' + pad2(m);

/** 上一個月 → 'YYYY-MM' */
export function lastMonthOf(now) {
  const { y, m } = taipeiParts(now);
  return m === 1 ? ymKey(y - 1, 12) : ymKey(y, m - 1);
}

export function currentMonthOf(now) {
  const { y, m } = taipeiParts(now);
  return ymKey(y, m);
}

/** 預設月份：每月 1–10 日是上個月（會計月初對帳），其餘當月 */
export function defaultMonth(now) {
  return taipeiParts(now).d <= 10 ? lastMonthOf(now) : currentMonthOf(now);
}

/** 首頁提醒用：每月 1–10 日回上個月 'YYYY-MM'，其餘回 null */
export function alertMonth(now) {
  return taipeiParts(now).d <= 10 ? lastMonthOf(now) : null;
}

/** 從當月往前數 n 個月（含當月），新的在前 */
export function monthOptions(now, n) {
  const { y, m } = taipeiParts(now);
  const out = [];
  let yy = y, mm = m;
  for (let i = 0; i < n; i++) {
    out.push(ymKey(yy, mm));
    mm -= 1;
    if (mm === 0) { mm = 12; yy -= 1; }
  }
  return out;
}

/** 'YYYY-MM' → '9 月'（提醒用） */
export function monthNum(ym) {
  const m = /^\d{4}-(\d{2})$/.exec(String(ym));
  return m ? String(Number(m[1])) : String(ym);
}

/** 鎖定紀錄是否為「有效鎖定」（status 為 鎖定） */
export function isLocked(rec) {
  return !!rec && String(rec.status) === '鎖定';
}

/** 鎖定來源：acct 會計、store 店長、其他（舊資料）＝未知 */
export function lockKind(rec) {
  if (!isLocked(rec)) return 'none';
  if (rec.lockedVia === 'acct') return 'acct';
  if (rec.lockedVia === 'store') return 'store';
  return 'unknown';
}

export function lockLabel(rec) {
  const k = lockKind(rec);
  return k === 'acct' ? '會計鎖定' : k === 'store' ? '店長鎖定' : k === 'unknown' ? '已鎖定' : '未鎖';
}

/** 這個月還沒被「會計」鎖（沒有鎖、或是店長鎖的、舊資料來源不明）→ true */
export function needsAcctLock(locks, month) {
  const rec = (Array.isArray(locks) ? locks : []).find((x) => x && x.month === month && isLocked(x));
  return lockKind(rec) !== 'acct';
}

/**
 * 首頁提醒要列哪些店：stores=[{code,name}]、locksByStore={code:[lock…]}、liveByStore={code:bool 上個月有沒有未作廢的帳}
 * 沒帳的店（例如新店還沒開始記）不提醒。回 [{code,name}]
 */
export function storesToAlert(stores, locksByStore, month, liveByStore) {
  // null＝那家店讀取失敗（鎖定或明細讀不到），不能斷言「還沒月結」→ 不列（2026-10-29）；undefined＝沒查（已被會計鎖的店）照原規則
  return (Array.isArray(stores) ? stores : []).filter((s) => s && (locksByStore || {})[s.code] !== null && needsAcctLock((locksByStore || {})[s.code], month) && (liveByStore || {})[s.code] !== false && (liveByStore || {})[s.code] !== null);
}

/** 錯誤碼（現金帳伺服器）與代轉層訊息 → 給人看的話 */
const ERR = {
  LOCKED: '這個月已經月結鎖定，不能這樣改',
  LOCKED_BY_ACCT: '這個月是會計鎖的',
  BAD_INPUT: '資料格式不對，請檢查後再試',
  FORBIDDEN: '沒有權限',
  AUTH_FAIL: '收支管理連線金鑰不對，請聯絡管理者',
  NOT_FOUND: '找不到這筆資料',
  MOVED_TO_DZY: '這個功能已搬到管理系統'
};
export function errText(r) {
  const e = r && r.error;
  if (!e) return '沒有成功，請再試一次';
  return ERR[e] || String(e);
}

/** 一行一個科目的文字 → 清單（去空白、去空行、去重；順序保留） */
export function parseSubjects(text) {
  const out = [];
  String(text || '').split(/\r?\n/).forEach((line) => {
    const t = line.trim();
    if (t && out.indexOf(t) === -1) out.push(t);
  });
  return out;
}

/** 科目清單檢查：1–100 個、單一名稱 30 字內；回 null＝合格，否則中文原因 */
export function validateSubjects(list, label) {
  if (!Array.isArray(list) || list.length < 1) return label + '至少要有 1 個科目';
  if (list.length > 100) return label + '最多 100 個科目（現在 ' + list.length + ' 個）';
  const long = list.find((s) => s.length > 30);
  if (long) return label + '「' + long.slice(0, 12) + '…」超過 30 字';
  return null;
}

/** 只有 http(s) 網址才當圖片連結（收據照片網址來自現金帳伺服器，仍擋掉 javascript: 之類） */
export function safeUrl(u) {
  const s = String(u || '').trim();
  return /^https?:\/\//i.test(s) ? s : '';
}

// ------------------------------------------------------------
// 收支明細新外觀（2026-12-20）：日期分組、搜尋／分段、比上月。合計一律用 matrix.js 的 summarize()（唯一來源），這裡不重算。
// ------------------------------------------------------------

const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
const VOID = '作廢';

/** 'YYYY-MM' → 上一個月 'YYYY-MM'；格式不對回 ''（不用本機時區，純字串算術） */
export function prevMonth(ym) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(ym || ''));
  if (!m) return '';
  let y = Number(m[1]);
  let mo = Number(m[2]) - 1;
  if (mo === 0) { mo = 12; y -= 1; }
  return y + '-' + (mo < 10 ? '0' : '') + mo;
}

/** 'YYYY-MM-DD' → '12/01（二）'；星期用 UTC 算（日期本身就是台北日曆日，不受瀏覽器時區影響）；格式不對回原字串 */
export function dayLabel(date) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(date || ''));
  if (!m) return String(date || '');
  const wd = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay();
  return m[2] + '/' + m[3] + '（' + WEEK[wd] + '）';
}

/**
 * 搜尋（項目、科目；不分大小寫、前後空白略過）＋分段（全部／支出／收入）。
 * 回新陣列、不動原資料；kind 不是「支出」「收入」就當全部。
 */
export function filterRows(rows, opts) {
  const q = String((opts && opts.q) || '').trim().toLowerCase();
  const kind = opts && (opts.kind === '支出' || opts.kind === '收入') ? opts.kind : '';
  return (Array.isArray(rows) ? rows : []).filter((r) => {
    if (!r) return false;
    if (kind && r.kind !== kind) return false;
    if (!q) return true;
    return String(r.name || '').toLowerCase().indexOf(q) !== -1 || String(r.subject || '').toLowerCase().indexOf(q) !== -1;
  });
}

/**
 * 依日期分組：日期由舊到新；同一天內保持伺服器給的先後（穩定排序）。
 * 回 [{ date, label, rows[] }]。伺服器是依登記先後（rowid）給列，補登舊日期的帳會夾在後面，
 * 所以不能只合併「相鄰同一天」，否則同一天會出現兩個日期列。
 */
export function groupByDate(rows) {
  const list = (Array.isArray(rows) ? rows : []).map((r, i) => ({ r, i }));
  list.sort((a, b) => {
    const da = String(a.r.date || '');
    const db = String(b.r.date || '');
    if (da !== db) return da < db ? -1 : 1;
    return a.i - b.i;
  });
  const out = [];
  list.forEach(({ r }) => {
    const d = String(r.date || '');
    const last = out[out.length - 1];
    if (last && last.date === d) last.rows.push(r);
    else out.push({ date: d, label: dayLabel(d), rows: [r] });
  });
  return out;
}

/** 金額欄的符號：支出「−」（真正的減號）、收入「＋」 */
export function amountSign(kind) {
  return kind === '收入' ? '+' : '−';
}

/** 作廢幾筆 */
export function voidCount(rows) {
  return (Array.isArray(rows) ? rows : []).filter((r) => r && r.status === VOID).length;
}

/**
 * 比上月：本月支出 vs 上月支出。上月讀不到（prevExpense 不是有限數字）或上月支出為 0（除以 0）→ 回 null，畫面不顯示那行小字。
 * 回 { pct（整數，四捨五入）, sign: '+'|'−'|'' , text: '+8%'|'−8%'|'持平' }
 */
export function compareToPrev(curExpense, prevExpense) {
  const cur = Number(curExpense);
  const prev = Number(prevExpense);
  if (!Number.isFinite(cur) || prevExpense === null || prevExpense === undefined || !Number.isFinite(prev) || prev <= 0) return null;
  const pct = Math.round(((cur - prev) / prev) * 100);
  if (pct === 0) return { pct: 0, sign: '', text: '持平' };
  return pct > 0 ? { pct, sign: '+', text: '+' + pct + '%' } : { pct, sign: '−', text: '−' + Math.abs(pct) + '%' };
}

/** 單據：有發票＝「發票」、沒有＝「收據」（現金帳 hasInvoice 的白話） */
export function docLabel(r) {
  return r && r.hasInvoice ? '發票' : '收據';
}
