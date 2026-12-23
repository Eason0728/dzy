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

/** W1–W4 的日期：1–7、8–14、15–21、22–月底 */
export function weekDays(year, month, w) {
  return w < 4 ? [w * 7 - 6, w * 7] : [22, new Date(Date.UTC(year, month, 0)).getUTCDate()];
}
export const weekOf = (day) => Math.min(4, Math.ceil(day / 7));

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
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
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

/** 「⋯」選單放到整個都看得到的位置（固定在視窗座標）：右緣對齊按鈕；下方放不下（扣掉手機底部分頁列）就往上開 */
export function placeMenu(btn, menu) {
  const M = 8;
  const GAP = 4;
  menu.style.maxHeight = '';
  menu.style.left = '0px';
  menu.style.top = '0px';
  const vw = document.documentElement.clientWidth || window.innerWidth;
  const tabs = document.querySelector('.m-tabs');
  const tr = tabs ? tabs.getBoundingClientRect() : null;
  const bottom = tr && tr.height > 0 ? Math.min(tr.top, window.innerHeight) : window.innerHeight;
  const b = btn.getBoundingClientRect();
  const w = menu.offsetWidth;
  let h = menu.offsetHeight;
  const left = Math.max(M, Math.min(b.right - w, vw - M - w));
  const below = bottom - M - (b.bottom + GAP);
  const above = b.top - GAP - M;
  let top = b.bottom + GAP;
  if (h > below) {
    if (h <= above || above > below) { h = Math.min(h, Math.max(80, above)); top = b.top - GAP - h; }
    else h = Math.max(80, below);
    menu.style.maxHeight = h + 'px';
  }
  menu.style.left = Math.round(left) + 'px';
  menu.style.top = Math.round(top) + 'px';
}

export const STYLE = `
.mp-wrap{min-width:0;max-width:100%;--mp-nav:0px;--mp-bar:0px;--mp-head:0px;
  --mp-line-row:color-mix(in srgb,var(--line) 40%,var(--card));--mp-line-col:color-mix(in srgb,var(--line) 62%,var(--card));
  --mp-tint:color-mix(in srgb,var(--bg) 65%,var(--card));--mp-hover:color-mix(in srgb,var(--brand) 6%,var(--card))}
.mp-note{color:var(--muted);font-size:var(--fs-sm);line-height:1.6}
.mp-tools{display:flex;flex-wrap:wrap;gap:var(--space-2);align-items:center}
.mp-tools .input{width:auto;max-width:100%;min-width:0;min-height:40px}
.mp-tools .mp-q{flex:1 1 180px;max-width:260px}
.mp-status{display:flex;flex-wrap:wrap;gap:var(--space-1) var(--space-3);margin:0 0 0 var(--space-1);color:var(--muted);font-size:var(--fs-sm);white-space:nowrap}
.mp-status:empty{display:none}
.mp-status b{color:var(--ink)}
.mp-sp{flex:1 1 0}
.mp-acts{display:flex;gap:var(--space-2);align-items:center;margin-left:auto}
.mp-acts>.btn{min-height:40px;padding:0 var(--space-3);white-space:nowrap}
.mp-acts>.mp-more{min-width:40px;font-size:calc(18px*var(--fz));line-height:1}
.mp-menu{position:fixed;left:0;top:0;z-index:60;display:flex;flex-direction:column;min-width:168px;max-width:calc(100vw - 16px);padding:6px;border:1px solid var(--line);border-radius:12px;background:var(--card);box-shadow:var(--shadow-float);overflow-y:auto;overscroll-behavior:contain}
.mp-menu[hidden]{display:none}
.mp-wrap .mp-menu button{display:flex;align-items:center;justify-content:flex-start;flex:none;width:100%;min-height:42px;padding:0 var(--space-3);border:0;border-radius:var(--radius-sm);background:none;color:var(--ink);font-family:inherit;font-size:var(--fs-base);font-weight:var(--fw-normal);white-space:nowrap;cursor:pointer}
.mp-wrap .mp-menu button:hover:not(:disabled),.mp-wrap .mp-menu button:focus-visible{background:var(--bg)}
.mp-wrap .mp-menu button:disabled{opacity:.45;cursor:default}
.mp-seg{display:inline-flex;flex:none;padding:3px;border-radius:var(--radius);background:color-mix(in srgb,var(--line) 70%,var(--bg))}
.mp-seg button{border:0;background:none;min-height:34px;padding:0 14px;border-radius:calc(var(--radius) - 3px);font-family:inherit;font-size:var(--fs-sm);font-weight:var(--fw-bold);color:var(--muted);cursor:pointer;white-space:nowrap}
.mp-seg button[aria-pressed="true"]{background:var(--card);color:var(--ink);box-shadow:var(--shadow)}
.mp-seg button:focus-visible{outline:2px solid var(--brand);outline-offset:1px}
.mp-year{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:1px;margin-top:var(--space-3);background:var(--card);border:1px solid var(--line);border-radius:var(--radius);overflow:hidden}
.mp-y{display:flex;flex-direction:column;align-items:stretch;min-width:0;min-height:204px;padding:12px 14px 11px;border:0;margin:0;background:var(--card);color:var(--ink);font-family:inherit;font-size:calc(14px*var(--fz-tbl));line-height:1.45;text-align:left;cursor:pointer;box-shadow:0 0 0 1px var(--line)}
.mp-y:focus-visible{outline:2px solid var(--brand);outline-offset:-3px}
.mp-y.is-none{background:var(--mp-tint)}
.mp-y.is-now{background:var(--brand-light)}
.mp-y-h{display:flex;align-items:center;gap:var(--space-2);color:var(--muted);font-size:calc(13px*var(--fz-tbl));font-weight:var(--fw-bold)}
.mp-y-h .mp-now-tag{margin:0}
.mp-y-t{display:block;margin:2px 0 10px;font-size:calc(17px*var(--fz-tbl));font-weight:var(--fw-bold);line-height:1.35;overflow-wrap:anywhere}
.mp-y.is-none .mp-y-t,.mp-y-t.is-empty{color:var(--muted);font-weight:var(--fw-normal);font-size:calc(14px*var(--fz-tbl))}
.mp-y-e{display:grid;grid-template-columns:calc(46px*var(--fz-tbl)) minmax(0,1fr);gap:0 6px;margin-bottom:5px}
.mp-y-e time{color:var(--muted);font-size:calc(12.5px*var(--fz-tbl));line-height:1.65;font-variant-numeric:tabular-nums;white-space:nowrap}
.mp-y-e>span{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;overflow-wrap:anywhere}
.mp-y-e.is-hit>span{display:block;overflow:visible}
.mp-y-e.is-wk time{color:var(--brand);font-weight:var(--fw-bold)}
.mp-y-f{margin-top:auto;padding-top:6px;color:var(--muted);font-size:calc(12.5px*var(--fz-tbl))}
.mp-wd{margin-left:6px;font-weight:var(--fw-normal);font-variant-numeric:tabular-nums}
.mp-tbl td.is-wk{background:var(--brand-light)}
.mp-r>span .mp-wd{display:block;margin:0;font-size:var(--fs-xs);white-space:nowrap}
.mp-state{text-align:center;padding:var(--space-6) var(--space-4)}
.mp-state p{margin:0 0 var(--space-3);color:var(--muted)}
.mp-state .mp-big-msg{color:var(--ink);font-size:var(--fs-lg);font-weight:var(--fw-bold)}
.mp-months{display:flex;gap:2px;position:sticky;top:var(--mp-nav);z-index:15;background:var(--bg);padding:6px 0;margin-top:var(--space-2)}
.mp-mb{flex:1 1 0;border:0;background:none;border-radius:var(--radius-sm);padding:2px 0 5px;min-height:30px;font-size:calc(13.5px*var(--fz-tbl));font-weight:var(--fw-bold);color:var(--ink);cursor:pointer;position:relative;white-space:nowrap}
.mp-mb.blank{color:var(--muted);font-weight:var(--fw-normal)}
.mp-mb.on{background:var(--brand-light);color:var(--brand);font-weight:var(--fw-bold)}
.mp-mb.now::after{content:"";position:absolute;left:50%;bottom:2px;width:5px;height:5px;margin-left:-2.5px;border-radius:50%;background:var(--brand)}
.mp-mb:disabled{opacity:.3;cursor:default}

.mp-k-event{--mp-dot:var(--brand)}
.mp-k-exec{--mp-dot:var(--ok)}
.mp-k-collab{--mp-dot:var(--dot-warn,var(--warn))}
.mp-k-note{--mp-dot:var(--muted)}

.mp-tbl{width:100%;border-collapse:separate;border-spacing:0;table-layout:fixed;background:var(--card);border-radius:var(--radius);box-shadow:var(--shadow);font-size:calc(14px*var(--fz-tbl));line-height:1.45}
.mp-tbl col.mp-c1{width:150px}
.mp-tbl col.mp-c2{width:calc(30px + 68px*var(--fz-tbl))}
.mp-tbl thead th{position:sticky;top:calc(var(--mp-nav) + var(--mp-bar));z-index:14;background:var(--card);border-bottom:1px solid var(--line);color:var(--muted);font-size:calc(12.5px*var(--fz-tbl));font-weight:var(--fw-bold);text-align:left;white-space:nowrap;padding:7px 10px}
.mp-tbl thead th.mp-hm{padding-left:14px;border-top-left-radius:var(--radius)}
.mp-tbl thead th.mp-hk{padding-left:22px;padding-right:4px}
.mp-tbl thead th.mp-hw{border-left:1px solid var(--mp-line-col)}
.mp-tbl thead th:last-child{border-top-right-radius:var(--radius)}
.mp-tbl td,.mp-tbl tbody th{vertical-align:top;text-align:left;padding:0;font-weight:inherit;border-top:1px solid var(--mp-line-row)}
.mp-tbl tbody tr:first-child>*{border-top:0}
.mp-tbl tbody+tbody tr:first-child>*{border-top:8px solid var(--bg)}
.mp-tbl td.mp-w{position:relative;height:1px;border-left:1px solid var(--mp-line-col)}
.mp-tbl .mp-mo{background:var(--mp-tint);border-right:1px solid var(--line)}
.mp-tbl tbody.is-now .mp-mo{background:var(--brand-light)}
.mp-tbl tbody:last-child tr:first-child>.mp-mo{border-bottom-left-radius:var(--radius)}
.mp-mo-in{position:sticky;top:calc(var(--mp-nav) + var(--mp-bar) + var(--mp-head));padding:6px 0}
.mp-mo-in.has-ed{z-index:6}
.mp-mo-in strong{display:block;font-size:calc(22px*var(--fz-tbl));line-height:1.25;padding:0 14px}
.mp-now-tag{display:inline-block;margin:2px 0 0 14px;padding:0 8px;border-radius:var(--radius-pill);background:var(--brand);color:var(--ink-inverse);font-size:var(--fs-xs);line-height:1.6}
.mp-tbl .mp-k{position:relative;padding:6px 4px 6px 22px;font-weight:var(--fw-bold);font-size:calc(13px*var(--fz-tbl));line-height:1.55;color:var(--muted);white-space:nowrap}
.mp-k::before{content:"";position:absolute;left:10px;top:calc(6px + .775em - 3.5px);width:7px;height:7px;border-radius:50%;background:var(--mp-dot)}

.mp-c{display:flex;flex-direction:column;justify-content:flex-start;align-items:stretch;width:100%;border:0;background:none;text-align:left;margin:0;white-space:pre-wrap;overflow-wrap:anywhere;line-height:inherit;color:var(--ink);font-family:inherit;font-size:inherit;font-weight:inherit;letter-spacing:inherit}
.mp-t{display:block}
button.mp-c{cursor:pointer}
button.mp-c:focus-visible{background:var(--mp-hover)}
button.mp-c:focus-visible{outline:2px solid var(--brand);outline-offset:-2px}
.mp-tbl td.mp-w>.mp-c{height:100%;min-height:32px;padding:6px 10px}
.mp-tbl td.mp-w>button.mp-c.is-empty:focus-visible::before{content:"＋";color:var(--brand)}
.mp-tbl tr.mp-fresh button.mp-c.is-empty::before{content:"＋";color:var(--muted);opacity:.6}
.mp-k-event .mp-c{font-weight:var(--fw-bold)}
.mp-tbl .mp-th{font-size:calc(15px*var(--fz-tbl));font-weight:var(--fw-bold);line-height:1.4;padding:3px 8px 3px 14px;min-height:28px}
.mp-th.is-empty::before{content:"未填主軸";color:var(--muted);font-size:calc(12.5px*var(--fz-tbl));font-weight:var(--fw-normal)}
button.mp-th.is-empty:focus-visible::before{content:"＋ 填主軸";color:var(--brand)}
.mp-wrap mark{background:var(--warn-light);color:var(--ink);border-radius:3px;box-shadow:0 0 0 1px var(--warn)}
.mp-tbl td.mp-adds{padding:3px 10px 4px 13px}
.mp-tbl tr.mp-blank td.mp-adds{vertical-align:top;padding-top:8px}
.mp-add{border:0;background:none;margin:0 var(--space-1) 0 0;padding:0 9px;min-height:26px;border-radius:var(--radius-sm);font-family:inherit;font-size:calc(12.5px*var(--fz-tbl));color:var(--muted);cursor:pointer;white-space:nowrap}
.mp-add:focus-visible{background:var(--bg);color:var(--ink)}
@media (hover:hover) and (min-width:861px){
  .mp-y:hover{background:var(--mp-hover)}
  .mp-mb:not(.on):hover:not(:disabled){background:var(--line)}
  button.mp-c:hover{background:var(--mp-hover)}
  .mp-tbl td.mp-w>button.mp-c.is-empty:hover::before{content:"＋";color:var(--brand)}
  .mp-tbl button.mp-th.is-empty:hover::before{content:"＋ 填主軸";color:var(--brand)}
  .mp-add:hover{background:var(--bg);color:var(--ink)}
}
@media (hover:none) and (min-width:861px){
  .mp-tbl td.mp-w>button.mp-c.is-empty::before{content:"＋";color:var(--muted);opacity:.6}
  .mp-tbl button.mp-th.is-empty::before{content:"＋ 填主軸"}
}

.mp-ed{padding:8px 10px;background:var(--card);box-shadow:inset 0 0 0 2px var(--brand);border-radius:var(--radius-sm);text-align:left;white-space:normal;font-weight:var(--fw-normal);line-height:1.5}
.mp-tbl .mp-ed{position:absolute;left:0;z-index:6;width:max(100%,calc(340px + (var(--fz) - 1)*120px));box-shadow:inset 0 0 0 2px var(--brand),var(--shadow-float)}
.mp-ed-who{margin:-8px -10px 8px;padding:5px 10px;background:var(--brand);color:var(--ink-inverse);border-radius:var(--radius-sm) var(--radius-sm) 0 0;font-size:calc(13px*var(--fz));font-weight:var(--fw-bold);line-height:1.45}
.mp-ghost{visibility:hidden;white-space:pre-wrap;overflow-wrap:anywhere;padding:6px 10px;min-height:32px}
.mp-tbl .mp-ghost.mp-th{padding:3px 8px 3px 14px}
.mp-ed textarea{display:block;width:100%;border:0;outline:0;resize:none;padding:0;line-height:1.5;background:none;overflow:hidden;font-family:inherit;font-size:calc(14px*var(--fz-tbl));color:var(--ink);min-height:3em}
.mp-ed-bar{display:flex;gap:var(--space-2);margin-top:var(--space-2);align-items:center}
.mp-ed-bar .btn{flex:none;min-height:32px;padding:0 var(--space-3);font-size:var(--fs-sm);white-space:nowrap}
.mp-ed-bar .btn.mp-link{border:0;background:none;padding:0 var(--space-1);color:var(--brand);font-weight:var(--fw-normal);text-decoration:underline;text-underline-offset:3px}
.mp-cnt{margin-left:auto;color:var(--muted);font-size:var(--fs-xs);white-space:nowrap}
.mp-cnt.over{color:var(--danger);font-weight:var(--fw-bold)}
.mp-err{margin:6px 0 0;color:var(--danger);font-size:var(--fs-sm);line-height:1.5}
.mp-none{margin-top:var(--space-3);padding:var(--space-6) var(--space-4);text-align:center;color:var(--muted);background:var(--card);border-radius:var(--radius)}

.mp-mtitle{margin-top:var(--space-3);padding:8px 0 4px;background:var(--card);border-radius:var(--radius)}
.mp-mtitle.is-now{background:var(--brand-light)}
.mp-mno{display:block;padding:0 14px;color:var(--muted);font-size:var(--fs-sm)}
.mp-pm .mp-big{min-height:46px;padding:6px 14px 8px;border-radius:var(--radius);font-size:var(--fs-xl);font-weight:var(--fw-bold);line-height:1.35}
.mp-pm .mp-big.is-empty::before{content:"未填主軸";color:var(--muted);font-weight:var(--fw-normal);font-size:var(--fs-base)}
button.mp-big.is-empty::after{content:"點這裡填寫";color:var(--brand);font-weight:var(--fw-normal);font-size:var(--fs-sm)}
.mp-card{margin-top:var(--space-3);background:var(--card);border-radius:var(--radius);overflow:hidden}
.mp-card h3{position:relative;margin:0;padding:10px 14px 8px 28px;font-size:var(--fs-sm);line-height:1.4;color:var(--muted)}
.mp-card h3::before{content:"";position:absolute;left:14px;top:calc(10px + .7em - 4px);width:8px;height:8px;border-radius:50%;background:var(--mp-dot)}
.mp-r{display:grid;grid-template-columns:42px minmax(0,1fr);border-top:1px solid var(--mp-line-row)}
.mp-r>span{padding:13px 0 0 14px;color:var(--muted);font-size:var(--fs-sm)}
.mp-r>.mp-c{min-height:46px;padding:11px 12px 11px 6px;font-size:var(--fs-base);line-height:1.5}
.mp-r.is-ed{grid-template-columns:minmax(0,1fr)}
.mp-r.is-ed>span{padding:10px 14px 4px}
.mp-chips{display:flex;flex-wrap:wrap;gap:var(--space-2);padding:8px 14px 10px;border-top:1px solid var(--mp-line-row)}
.mp-chips>.mp-chip{width:auto;min-width:56px;min-height:44px;align-items:center;justify-content:center;border:1px solid var(--line);border-radius:10px;color:var(--muted);font-size:var(--fs-sm);font-weight:var(--fw-normal)}
.mp-additem{display:block;width:100%;min-height:44px;margin-top:var(--space-2);padding:0 14px;border:0;border-radius:var(--radius);background:var(--card);text-align:left;font-family:inherit;font-size:var(--fs-sm);color:var(--muted);cursor:pointer}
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
@media (max-width:1100px){.mp-year{grid-template-columns:repeat(3,minmax(0,1fr))}.mp-tbl col.mp-c1{width:128px}}
@media (max-width:960px){.mp-tbl col.mp-c1{width:112px}}
@media (min-width:861px) and (max-width:1100px){
  .mp-tools .mp-q{flex-basis:90px;min-width:90px}
  .mp-sp{display:none}
  .mp-status{order:9;flex:1 0 100%;margin:0}
  :root[data-fz="2"] .mp-tools .mp-q,:root[data-fz="3"] .mp-tools .mp-q{order:8;flex-basis:260px}
  :root[data-fz="2"] .mp-status,:root[data-fz="3"] .mp-status{flex:0 1 auto}
}
@media (max-width:860px){
  .mp-tools .input{flex:1 1 40%;min-height:44px}
  .mp-tools .mp-q{flex:1 1 60%;max-width:none}
  .mp-sp{display:none}
  .mp-seg{order:-1;flex:1 0 100%}
  .mp-seg button{flex:1;min-height:44px;font-size:var(--fs-base)}
  .mp-year{grid-template-columns:minmax(0,1fr)}
  .mp-y{display:grid;grid-template-columns:62px minmax(0,1fr);min-height:0;padding:12px 14px;font-size:var(--fs-base)}
  .mp-y>*{grid-column:2}
  .mp-y>.mp-y-h{grid-column:1;grid-row:1/9;flex-direction:column;align-items:flex-start;gap:4px;font-size:var(--fs-lg);color:var(--ink)}
  .mp-y-t{margin:0 0 4px;font-size:var(--fs-md)}
  .mp-y-e{margin-bottom:2px;grid-template-columns:calc(48px*var(--fz-tbl)) minmax(0,1fr)}
  .mp-y-f{padding-top:2px}
  .mp-r{grid-template-columns:calc(58px*var(--fz)) minmax(0,1fr)}
  .mp-r>span{padding-bottom:10px}
  .mp-r.is-ed>span .mp-wd{display:inline;margin-left:6px}
  .mp-acts>.btn{min-height:44px}
  .mp-acts>.mp-more{min-width:48px}
  .mp-status{order:9;flex:1 0 100%;margin:0}
  .mp-wrap .mp-menu button{min-height:46px}
  .mp-dk{display:none!important}
  .mp-months{position:relative;top:auto;overflow-x:auto;gap:6px;background:none;padding:2px 0;margin-top:var(--space-3);scrollbar-width:none}
  .mp-months::-webkit-scrollbar{display:none}
  .mp-mb{flex:0 0 auto;min-width:56px;min-height:44px;background:var(--card);border:1px solid var(--line);border-radius:var(--radius-pill);font-size:var(--fs-base)}
  .mp-mb.on{background:var(--brand);color:var(--ink-inverse);border-color:var(--brand)}
  .mp-mb.on.now::after{background:var(--ink-inverse)}
  .mp-ed textarea{font-size:calc(16px*var(--fz))}
  .mp-ed-bar{flex-wrap:wrap}
  .mp-ed-bar .btn{min-height:44px}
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
