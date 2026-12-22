/**
 * modules/mktplan/lib.js — 年度計畫共用：樣式、格子位置、字數、錯誤訊息、台北時間
 * 顏色一律取系統 tokens（platform/css/tokens.css），這裡不寫色碼；元件沿用 .card／.btn／.input／.tag。
 * 手機斷點 860px 跟全站一致（platform/css/components.css）。
 */
'use strict';

/** 項目順序：本月主軸（theme，week 固定 0）＋四種項目（week 1–4） */
export const ROW_KINDS = ['event', 'exec', 'collab', 'note'];
export const WEEKS = [1, 2, 3, 4];
export const DEFAULT_KIND_LABELS = { theme: '本月主軸', event: '檔期／新品', exec: '執行細節', collab: '聯名進度', note: '備註' };
export const TEXT_MAX = 2000;

/** 格子鍵 '<月>|<項目>|<週>'（同後端 mktCsvToCells_ 的鍵；theme 的週一律 0） */
export function keyOf(month, kind, week) {
  return `${month}|${kind}|${kind === 'theme' ? 0 : week}`;
}
export function parseKey(k) {
  const [m, kind, w] = String(k).split('|');
  return { month: Number(m), kind, week: Number(w) };
}

/** 換行統一成 LF（同後端：CRLF、單獨 CR 都換成 LF） */
export function normText(s) {
  return String(s === null || s === undefined ? '' : s).replace(/\r\n?/g, '\n');
}
/** 字數以 Unicode 字元計（emoji 算 1），跟後端一致 */
export function charCount(s) {
  return Array.from(normText(s)).length;
}

/** 現在的台北年、月 */
export function taipeiNow() {
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 };
}

const CODE_MSG = {
  forbidden: '你沒有這個動作的權限',
  unauthorized: '登入已失效，請重新登入',
  not_inited: '年度計畫還沒初始化，請系統管理者先按「初始化年度計畫」',
  not_found: '找不到這份計畫',
  busy: '系統忙碌中，請稍後再試',
  too_long: '內容太長了',
  too_large: '檔案太大',
  csv_invalid: '檔案格式不對',
  conflict: '這一格剛被別人改過',
  exists: '這份計畫已經存在',
  bad_request: '送出的資料不對'
};

/** 後端錯誤 → 給人看的中文。經 platform/api.js 之後：res.error＝代碼、res.data.message＝中文 */
export function errText(r) {
  if (!r) return '連不上伺服器，請稍後再試';
  if (r.data && r.data.message) return String(r.data.message);
  if (r.message) return String(r.message);
  const e = String(r.error || '');
  if (CODE_MSG[e]) return CODE_MSG[e];
  if (/^[a-z][a-z0-9_]*$/.test(e)) return '發生錯誤（' + e + '）';
  return e || '發生錯誤';
}

/** 把搜尋字標示在文字裡（大小寫不分），回傳已轉義的 HTML */
export function highlight(esc, text, q) {
  const s = String(text || '');
  const x = String(q || '');
  if (!x) return esc(s);
  const low = s.toLowerCase();
  const key = x.toLowerCase();
  let out = '';
  let i = 0;
  for (;;) {
    const n = low.indexOf(key, i);
    if (n < 0) break;
    out += esc(s.slice(i, n)) + '<mark>' + esc(s.slice(n, n + x.length)) + '</mark>';
    i = n + x.length;
  }
  return out + esc(s.slice(i));
}

export const STYLE = `
.mp-wrap{min-width:0;max-width:100%;--mp-nav:0px;--mp-bar:0px;--mp-head:0px}
.mp-note{color:var(--muted);font-size:var(--fs-sm);line-height:1.6}
.mp-tools{display:flex;flex-wrap:wrap;gap:var(--space-2);align-items:center}
.mp-tools .input{width:auto;max-width:100%;min-width:0}
.mp-tools .mp-q{flex:1 1 200px;max-width:280px;width:auto}
.mp-sp{flex:1 1 0}
.mp-tools .btn{min-height:40px;padding:0 var(--space-3)}
.mp-status{margin:var(--space-2) 0 0;color:var(--muted);font-size:var(--fs-sm)}
.mp-status b{color:var(--ink)}
.mp-state{text-align:center;padding:var(--space-6) var(--space-4)}
.mp-state p{margin:0 0 var(--space-3);color:var(--muted)}
.mp-state .mp-big-msg{color:var(--ink);font-size:var(--fs-lg);font-weight:var(--fw-bold)}
.mp-months{display:flex;gap:2px;position:sticky;top:var(--mp-nav);z-index:15;background:var(--bg);padding:var(--space-2) 0 6px;margin-top:var(--space-3)}
.mp-mb{flex:1 1 0;border:0;background:none;border-radius:var(--radius-sm);padding:4px 0;min-height:34px;font-size:calc(14px*var(--fz-tbl));color:var(--muted);cursor:pointer;position:relative;white-space:nowrap}
.mp-mb:hover:not(:disabled){background:var(--line)}
.mp-mb.on{background:var(--brand-light);color:var(--brand);font-weight:var(--fw-bold)}
.mp-mb.now::after{content:"";position:absolute;left:50%;bottom:3px;width:5px;height:5px;margin-left:-2.5px;border-radius:50%;background:var(--brand)}
.mp-mb:disabled{opacity:.3;cursor:default}
.mp-tbl{width:100%;border-collapse:separate;border-spacing:0;table-layout:fixed;background:var(--card);border-radius:var(--radius);box-shadow:var(--shadow);font-size:calc(14px*var(--fz-tbl))}
.mp-tbl thead th{position:sticky;top:calc(var(--mp-nav) + var(--mp-bar));z-index:14;background:var(--card);border-bottom:1px solid var(--line);color:var(--muted);font-size:calc(13px*var(--fz-tbl));font-weight:var(--fw-bold);text-align:left;padding:9px 11px}
.mp-tbl thead th:first-child{border-top-left-radius:var(--radius)}
.mp-tbl thead th:last-child{border-top-right-radius:var(--radius)}
.mp-tbl td,.mp-tbl tbody th{border-bottom:1px solid var(--line);vertical-align:top;text-align:left;padding:0;font-weight:inherit}
.mp-tbl tbody+tbody tr:first-child>*{border-top:6px solid var(--bg)}
.mp-mo{border-right:1px solid var(--line)}
.mp-mo-in{position:sticky;top:calc(var(--mp-nav) + var(--mp-bar) + var(--mp-head) + var(--space-2));padding:12px 6px 12px 12px}
.mp-mo-in strong{display:block;font-size:calc(24px*var(--fz-tbl));line-height:1.1;padding-left:8px}
.mp-now-tag{display:inline-block;margin:4px 0 2px 8px;padding:0 8px;border-radius:var(--radius-pill);background:var(--brand);color:var(--ink-inverse);font-size:var(--fs-xs);line-height:1.7}
.mp-tbl .mp-k{padding:10px 8px 10px 11px;font-weight:var(--fw-bold);font-size:calc(13px*var(--fz-tbl));color:var(--muted)}
.mp-k.mp-event{color:var(--brand)}
.mp-tbl tbody.is-now .mp-mo{box-shadow:inset 4px 0 0 var(--brand)}
.mp-c{display:block;width:100%;min-height:42px;border:0;background:none;text-align:left;padding:9px 10px;white-space:pre-wrap;overflow-wrap:anywhere;border-radius:var(--radius-sm);line-height:1.5;color:var(--ink);font-family:inherit;font-size:inherit;font-weight:inherit}
button.mp-c{cursor:pointer}
button.mp-c:hover{box-shadow:inset 0 0 0 2px var(--line);background:var(--bg)}
button.mp-c.is-empty:hover::before{content:"＋ 新增";color:var(--brand)}
.mp-th{font-size:calc(13.5px*var(--fz-tbl));padding:6px 8px;min-height:36px}
.mp-th.is-empty::before{content:"（未填主軸）";color:var(--muted)}
.mp-th.is-empty.ro::before{content:"（未填）"}
.mp-wrap mark{background:var(--warn-light);color:var(--ink);border-radius:3px;box-shadow:0 0 0 1px var(--warn)}
.mp-ed{padding:6px;background:var(--card);box-shadow:inset 0 0 0 2px var(--brand);border-radius:var(--radius-sm)}
.mp-ed textarea{display:block;width:100%;border:0;outline:0;resize:none;padding:3px 4px;line-height:1.5;background:none;overflow:hidden;font-family:inherit;font-size:calc(14px*var(--fz-tbl));color:var(--ink);min-height:3em}
.mp-ed-bar{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;align-items:center}
.mp-ed-bar .btn{min-height:34px;padding:0 10px;font-size:var(--fs-sm)}
.mp-cnt{margin-left:auto;color:var(--muted);font-size:var(--fs-xs)}
.mp-cnt.over{color:var(--danger);font-weight:var(--fw-bold)}
.mp-err{margin:6px 0 0;color:var(--danger);font-size:var(--fs-sm);line-height:1.5}
.mp-none{padding:var(--space-6) var(--space-4);text-align:center;color:var(--muted);background:var(--card);border-radius:var(--radius)}
.mp-pm h3{font-size:var(--fs-md);margin:18px 0 6px}
.mp-pm h3:first-child{margin-top:16px}
.mp-pm .mp-list{background:var(--card);border-radius:var(--radius);overflow:hidden}
.mp-pm .mp-r{display:grid;grid-template-columns:42px minmax(0,1fr);border-top:1px solid var(--line)}
.mp-pm .mp-r:first-child{border-top:0}
.mp-pm .mp-r>span{padding:12px 0 0 13px;color:var(--muted);font-size:var(--fs-sm)}
.mp-pm .mp-c{min-height:46px;padding:11px 12px 11px 6px;font-size:var(--fs-base)}
.mp-pm .mp-big{background:var(--card);border-radius:var(--radius);font-size:var(--fs-lg);font-weight:var(--fw-bold);padding:12px 14px;min-height:48px}
.mp-pm .mp-big.is-empty::before{content:"（未填主軸）";color:var(--muted);font-weight:var(--fw-normal);font-size:var(--fs-base)}
.mp-pm .mp-big.ro.is-empty::before{content:"（未填）"}
.mp-pm .mp-list .mp-ed{border-radius:0}
.mp-nav{display:flex;justify-content:space-between;gap:var(--space-2);margin-top:18px}
.mp-nav .btn{min-height:44px}
.mp-print{display:none}
.dialog:has(.mp-wide){max-width:min(720px,100%)}
.mp-wide{color:var(--ink)}
.mp-wide p{margin:0 0 var(--space-3)}
.mp-two{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(240px,100%),1fr));gap:12px}
.mp-two pre,.mp-hi pre,.mp-chg pre{font-family:inherit;font-size:var(--fs-sm);white-space:pre-wrap;margin:4px 0 0;padding:10px 12px;background:var(--bg);border-radius:var(--radius);min-height:44px;overflow-wrap:anywhere}
.mp-hi{border-top:1px solid var(--line);padding:12px 0}
.mp-hi:first-of-type{border-top:0}
.mp-hi .mp-who{font-size:var(--fs-sm);color:var(--muted)}
.mp-sum{display:flex;flex-wrap:wrap;gap:6px 16px;font-size:var(--fs-base)}
.mp-op-add{color:var(--ok)}
.mp-op-update{color:var(--warn)}
.mp-op-clear{color:var(--danger)}
.mp-warn{background:var(--danger-light);color:var(--danger);border-radius:var(--radius);padding:10px 12px;font-size:var(--fs-sm);line-height:1.6}
.mp-chgs{max-height:46vh;overflow-y:auto;overscroll-behavior:contain;border-top:1px solid var(--line)}
.mp-chg{border-bottom:1px solid var(--line);padding:10px 0}
.mp-chg>b{font-size:var(--fs-sm)}
.mp-chg .mp-two{margin-top:4px}
.mp-chg small{color:var(--muted)}
.mp-fld{display:block;margin-bottom:var(--space-3)}
.mp-fld>span{display:block;font-size:var(--fs-sm);color:var(--muted);margin-bottom:4px}
td.mp-event .mp-c,.mp-list.mp-event .mp-c{font-weight:var(--fw-bold)}
.mp-tbl col.mp-c1{width:138px}
.mp-tbl col.mp-c2{width:88px}
@media (max-width:1100px){.mp-tbl col.mp-c1{width:100px}.mp-tbl col.mp-c2{width:88px}}
@media (max-width:860px){
  .mp-tools .input{flex:1 1 40%}
  .mp-tools .mp-q{flex:1 1 100%;max-width:none}
  .mp-sp{display:none}
  .mp-tools .btn{min-height:44px;flex:1 1 40%}
  .mp-dk{display:none!important}
  .mp-months{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:4px;position:static;background:none;padding:0;margin-top:var(--space-3)}
  .mp-mb{min-height:44px;background:var(--card);border:1px solid var(--line);font-size:var(--fs-base)}
  .mp-mb.on{background:var(--brand);color:var(--ink-inverse);border-color:var(--brand)}
  .mp-mb.on.now::after{background:var(--ink-inverse)}
  .mp-ed textarea{font-size:calc(16px*var(--fz))}
  .mp-ed-bar .btn{min-height:44px;padding:0 13px}
  .mp-state{padding:var(--space-5) var(--space-3)}
}
@media print{
  body:has([data-keep="mktplan"]:not([hidden])) :is(.sidebar,.topbar,[data-role="view-nav"],.m-bar,.m-tabs,.toast-stack,.loading-overlay,.dialog-overlay,.aih-root){display:none!important}
  body:has([data-keep="mktplan"]:not([hidden])) .app-main .page{padding:0!important;max-width:none!important}
  [data-keep="mktplan"] .mp-screen{display:none!important}
  [data-keep="mktplan"] .mp-print{display:block}
  .mp-print h2{font-size:14pt;margin:0 0 2mm;color:var(--ink)}
  .mp-print .mp-pmeta{font-size:8pt;margin:0 0 3mm;color:var(--muted)}
  .mp-pt{width:100%;border-collapse:collapse;table-layout:fixed;font-size:8.5pt;line-height:1.35;color:var(--ink)}
  .mp-pt thead{display:table-header-group}
  .mp-pt th,.mp-pt td{border:1px solid var(--muted);padding:1.2mm 1.6mm;vertical-align:top;overflow-wrap:anywhere;white-space:pre-wrap;text-align:left;font-weight:inherit}
  .mp-pt thead th{font-weight:700}
  .mp-pt tbody{break-inside:avoid;page-break-inside:avoid}
  .mp-pt tr{break-inside:avoid;page-break-inside:avoid}
  .mp-pt .mp-pk{width:20mm;font-weight:700}
  .mp-pt .mp-pmo{width:28mm}
  .mp-pt .mp-pmo b{display:block;font-size:11pt}
  .mp-pt tr.is-empty td,.mp-pt tr.is-empty th{padding-top:.6mm;padding-bottom:.6mm}
}
`;

export function addStyle(el) {
  const s = document.createElement('style');
  s.textContent = STYLE;
  el.appendChild(s);
}
