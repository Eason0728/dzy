/**
 * modules/cashbook/lib/rows-view.js — 收支明細新外觀用的純函式（不碰 DOM、不碰網路，node 測試直接 import）
 * 日期分組、星期、搜尋／分段篩選、比上月。合計一律用 matrix.js 的 summarize()（唯一來源），這裡不重算。
 */
'use strict';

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
