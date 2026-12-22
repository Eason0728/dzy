/**
 * modules/ai-help/lib.js — 小幫手管理的共用小工具
 * 規矩（spec §12.4）：問題、答案、who、label 等一律當純文字（textContent／createTextNode），本模組不用 innerHTML。
 */
'use strict';

import { isDryRun } from '../../platform/dryrun.js';

export { isDryRun };

/** 建 DOM：h('div', {class:'x', 'data-role':'y', on:{click:fn}}, ['文字', 子節點...])；字串子項一律是文字節點 */
export function h(tag, attrs, kids) {
  const e = document.createElement(tag);
  const a = attrs || {};
  for (const k of Object.keys(a)) {
    const v = a[k];
    if (v === undefined || v === null || v === false) continue;
    if (k === 'on') { for (const ev of Object.keys(v)) e.addEventListener(ev, v[ev]); continue; }
    if (k === 'value') { e.value = v; continue; }
    e.setAttribute(k, v === true ? '' : String(v));
  }
  (Array.isArray(kids) ? kids : (kids === undefined || kids === null ? [] : [kids])).forEach((c) => {
    if (c === undefined || c === null || c === false) return;
    e.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  });
  return e;
}

export function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); }

const ERR_ZH = {
  not_inited: '小幫手還沒初始化，請系統管理者先按「初始化小幫手」',
  unauthorized: '請重新登入',
  forbidden: '沒有權限',
  bad_request: '資料格式不對',
  not_found: '找不到這一筆',
  conflict: '這一題已經被別人改過，請重新整理再改',
  busy: '系統忙碌，請稍後再試'
};

/** 錯誤回應 → 給人看的字（platform 的 {error:code, data:{message}}、svc client 的 {error:中文}、api 的 {error:string} 都收） */
export function errText(r) {
  if (!r) return '連不上伺服器，請稍後再試';
  const m = (r.data && typeof r.data.message === 'string' && r.data.message) || (typeof r.message === 'string' && r.message) || '';
  if (m) return m;
  const e = typeof r.error === 'string' ? r.error : '';
  return ERR_ZH[e] || e || '發生錯誤';
}

/** 台北今天 YYYY-MM-DD */
export function taipeiDay(ms) {
  const t = new Date((ms === undefined ? Date.now() : ms) + 8 * 3600 * 1000);
  const p = (n) => (n < 10 ? '0' : '') + n;
  return t.getUTCFullYear() + '-' + p(t.getUTCMonth() + 1) + '-' + p(t.getUTCDate());
}

export const pct = (x) => (typeof x === 'number' && isFinite(x) ? Math.round(x * 1000) / 10 + '%' : '—');

/** 頁面選項（從 registry 的 manifest 讀；讀不到就空，編輯器退回純文字輸入）。結果快取 */
let pagesCache = null;
export async function loadPages() {
  if (pagesCache) return pagesCache;
  const out = [];
  try {
    const reg = await import('../../platform/registry.js');
    for (const entry of reg.MODULES) {
      let mod;
      try { mod = await entry.load(); } catch (e) { continue; }
      const m = mod && mod.default;
      if (!m || !Array.isArray(m.views)) continue;
      out.push({ m: String(m.id), v: '', label: String(m.name) + '（整個模組）' });
      m.views.forEach((v) => out.push({ m: String(m.id), v: String(v.id), label: String(m.name) + '・' + String(v.name) }));
    }
  } catch (e) { /* 沒有就空 */ }
  pagesCache = out;
  return out;
}

/** m,v → 中文頁名（沒有就顯示代碼；m 空＝通用） */
export function pageLabel(pages, m, v) {
  if (!m) return '通用（不限頁面）';
  const hit = pages.find((p) => p.m === m && p.v === (v || ''));
  return hit ? hit.label : (m + (v ? '/' + v : ''));
}

/** 慢動作按鈕：按下去顯示「文字…」，完成還原 */
export function busyBtn(btn, text) {
  const orig = btn.textContent;
  btn.disabled = true;
  btn.textContent = text + '…';
  return (enable = true) => { btn.textContent = orig; btn.disabled = !enable; };
}

/** 寫入鈕在試跑模式要鎖住 */
export function lockIfDryrun(btn) {
  if (isDryRun()) { btn.disabled = true; btn.setAttribute('title', '試跑模式：不能寫入'); btn.setAttribute('data-dryrun-locked', '1'); }
  return btn;
}

// ── 2026-12-23 改外觀（只改畫面）：沿用同仁名單、表單簽核、營運巡檢已上線的做法（工具列一排、白底圓角卡、一題一列、「⋯」選單、手機整頁面板＋固定底列）。
// 模組之間不互相 import，所以樣式在這裡自己寫一份；class 一律 aim- 前綴、掛在 .aim-root 底下；字級＝設計 px × var(--fz)，顏色走 tokens。
const H = 'var(--hairline, var(--line))';
const STYLE = `
.aim-root{display:flex;flex-direction:column;gap:12px;min-width:0}
.aim-root *{box-sizing:border-box}
.aim-root [hidden]{display:none !important}
.aim-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.aim-sp{flex:1 1 0;min-width:0}
.aim-note{color:var(--muted);font-size:calc(13px * var(--fz));overflow-wrap:anywhere}
.aim-meta{font-size:calc(13px * var(--fz));color:var(--muted);margin:4px 0;overflow-wrap:anywhere}
.aim-q{font-weight:700;white-space:pre-wrap;overflow-wrap:anywhere}
.aim-a{white-space:pre-wrap;overflow-wrap:anywhere;margin:6px 0}
.aim-card{background:var(--card);border-radius:14px;box-shadow:var(--shadow);overflow:hidden;min-width:0}
.aim-pad{padding:14px 16px}
.aim-card .card-title{margin:0 0 8px}
.aim-card>.card-title.aim-pad{padding-bottom:0;margin:0}
.aim-card>p.aim-pad{margin:0}
.aim-chip{display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:999px;font-size:calc(13px * var(--fz));font-weight:600;background:var(--ok-light);color:var(--ok);white-space:nowrap}
.aim-chip.is-paused{background:var(--warn-light);color:var(--warn)}
.aim-chip.is-off{background:${H};color:var(--muted)}
.aim-chip.is-danger{background:var(--danger-light);color:var(--danger)}
.aim-status .aim-chip::before{content:"";width:8px;height:8px;border-radius:50%;background:currentColor}

/* ---- 狀態列（只在第一個分頁） ---- */
.aim-status{display:flex;align-items:center;gap:10px;flex-wrap:wrap;min-height:40px}
.aim-today{font-size:calc(14px * var(--fz));color:var(--muted)}

/* ---- 工具列 ---- */
.aim-bar{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.aim-search{width:300px;max-width:100%;height:38px;border:1px solid var(--line);border-radius:10px;background:var(--card) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%238e8e93' stroke-width='2.2' stroke-linecap='round'%3E%3Ccircle cx='11' cy='11' r='7'/%3E%3Cpath d='M20 20l-3.5-3.5'/%3E%3C/svg%3E") no-repeat 11px center;color:var(--ink);font:inherit;font-size:calc(15px * var(--fz));padding:0 12px 0 34px;min-width:0}
.aim-search::placeholder{color:var(--muted);opacity:1}
.aim-sel{appearance:none;-webkit-appearance:none;height:38px;max-width:100%;min-width:0;border:1px solid var(--line);border-radius:10px;background:var(--card) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='8' viewBox='0 0 12 8' fill='none' stroke='%238e8e93' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M1 1.5l5 5 5-5'/%3E%3C/svg%3E") no-repeat right 13px center;color:var(--ink);font:inherit;font-size:calc(15px * var(--fz));font-weight:600;padding:0 34px 0 12px;cursor:pointer}
.aim-search:focus-visible,.aim-sel:focus-visible,.aim-dots:focus-visible,.aim-seg button:focus-visible,.aim-prow:focus-visible,.aim-link:focus-visible,.aim-lhead:focus-visible{outline:2px solid var(--brand);outline-offset:1px}
.aim-seg{display:inline-flex;gap:2px;padding:3px;border-radius:12px;background:${H};max-width:100%;overflow-x:auto;-webkit-overflow-scrolling:touch}
.aim-seg button{flex:0 0 auto;height:32px;padding:0 14px;border:0;border-radius:9px;background:none;color:var(--ink);font:inherit;font-size:calc(14px * var(--fz));font-weight:600;white-space:nowrap;cursor:pointer}
.aim-seg button.is-on{background:var(--card);box-shadow:var(--shadow)}
.aim-seg .n{margin-left:4px;color:var(--muted);font-weight:500}
.aim-seg .is-warn .n{color:var(--warn);font-weight:700}
.aim-link{border:0;background:none;padding:0 4px;font:inherit;font-size:calc(14px * var(--fz));font-weight:600;color:var(--brand);cursor:pointer;white-space:nowrap}

/* ---- 「⋯」選單（固定在視窗座標，位置由 placeMenu() 量按鈕與視窗後設定） ---- */
.aim-dw{position:relative;display:inline-flex;flex:0 0 auto}
.aim-dots{appearance:none;-webkit-appearance:none;display:grid;place-items:center;width:36px;height:36px;padding:0;border:0;border-radius:10px;background:transparent;color:var(--muted);font:inherit;font-size:calc(20px * var(--fz));line-height:1;letter-spacing:1px;cursor:pointer}
.aim-dots:hover,.aim-dots[aria-expanded="true"]{background:color-mix(in srgb, var(--ink) 8%, transparent);color:var(--ink)}
.aim-menu{position:fixed;left:0;top:0;z-index:60;display:flex;flex-direction:column;min-width:150px;max-width:calc(100vw - 16px);padding:6px;border:1px solid var(--line);border-radius:12px;background:var(--card);box-shadow:var(--shadow-float);overflow-y:auto;overscroll-behavior:contain}
.aim-menu[hidden]{display:none}
.aim-mi{appearance:none;-webkit-appearance:none;height:42px;padding:0 12px;border:0;border-radius:8px;background:none;color:var(--ink);font:inherit;font-size:calc(15px * var(--fz));text-align:left;white-space:nowrap;cursor:pointer}
.aim-mi:hover,.aim-mi:focus-visible{background:color-mix(in srgb, var(--ink) 7%, transparent);outline:0}
.aim-mi:disabled{color:var(--muted);opacity:.5;cursor:default;background:none}
.aim-mi.is-danger{color:var(--danger)}

/* ---- 待回答：左清單＋右面板 ---- */
.aim-pend{display:grid;grid-template-columns:minmax(240px,360px) minmax(0,1fr);gap:16px;align-items:start}
.aim-pleft{display:flex;flex-direction:column;gap:10px;min-width:0}
.aim-pleft .aim-search{flex:none;width:100%}
.aim-prow{display:flex;gap:10px;align-items:flex-start;padding:12px 16px;border-bottom:1px solid ${H};cursor:pointer;min-width:0}
.aim-prow:last-child{border-bottom:0}
.aim-prow:hover{background:var(--bg)}
.aim-prow.is-sel{background:var(--brand-light);box-shadow:inset 3px 0 0 var(--brand)}
.aim-pmain{flex:1 1 0;min-width:0}
.aim-prow .aim-q{font-size:calc(15.5px * var(--fz));display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
.aim-psub{font-size:calc(13px * var(--fz));color:var(--muted);margin-top:2px;overflow-wrap:anywhere}
.aim-mp{display:inline-block;white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis;vertical-align:bottom}
.aim-mp:not(:last-child)::after{content:"·";display:inline-block;margin:0 7px}
.aim-tag{flex:0 0 auto;max-width:42%;padding:3px 9px;border-radius:8px;background:${H};color:var(--muted);font-size:calc(12.5px * var(--fz));font-weight:600;overflow-wrap:anywhere}
.aim-go{display:none;color:var(--brand);font-size:calc(14px * var(--fz));font-weight:600;white-space:nowrap}
.aim-ppanel{display:flex;flex-direction:column;min-width:0}
.aim-ph{padding:18px 20px 6px}
.aim-pq{margin:0;font-size:calc(20px * var(--fz));font-weight:700;overflow-wrap:anywhere;white-space:pre-wrap}
.aim-pm{margin:4px 0 0;font-size:calc(13.5px * var(--fz));color:var(--muted);overflow-wrap:anywhere}
.aim-pscroll{padding:8px 20px 16px}
.aim-back{display:none}
.aim-foot{display:flex;align-items:center;gap:10px;padding:12px 20px;border-top:1px solid ${H};background:var(--card)}
.aim-foot .btn{white-space:nowrap}
.aim-empty{padding:36px 16px;text-align:center;color:var(--muted)}
.aim-pend-empty{padding:56px 16px;text-align:center;color:var(--muted)}

/* ---- 編輯欄位（待回答右面板、知識庫編輯、新增一題共用） ---- */
.aim-edit .field{margin-bottom:12px}
.aim-edit textarea.input{min-height:calc(9em * 1.5)}
.aim-row2{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px}
.aim-more{margin:0 0 10px}
.aim-more>summary{cursor:pointer;color:var(--brand);font-size:calc(14px * var(--fz));font-weight:600;padding:4px 0}
.aim-more[open]>summary{margin-bottom:8px}

/* ---- 知識庫：一題一列 ---- */
.aim-khd,.aim-krow{display:grid;grid-template-columns:minmax(0,1fr) calc(130px * var(--fz)) calc(150px * var(--fz)) calc(110px * var(--fz)) 40px;gap:12px;align-items:center;padding:12px 16px}
.aim-khd{padding:10px 16px;font-size:calc(12.5px * var(--fz));color:var(--muted);font-weight:600;border-bottom:1px solid ${H}}
.aim-kitem{border-bottom:1px solid ${H};min-width:0}
.aim-kitem:last-child{border-bottom:0}
.aim-krow{cursor:pointer;min-width:0}
.aim-krow:hover{background:var(--bg)}
.aim-kq{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}
.aim-kmsg{margin:0;padding:0 16px 10px}
.aim-kmsg:empty{display:none}
.aim-kmain{min-width:0}
.aim-kmain .aim-q{font-size:calc(15.5px * var(--fz))}
.aim-krow .aim-ka{margin:2px 0 0;color:var(--muted);font-size:calc(13.5px * var(--fz));display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:1;overflow:hidden}
.aim-krow.is-open .aim-ka{-webkit-line-clamp:unset;color:var(--ink)}
.aim-kd{display:none;margin:6px 0 0}
.aim-krow.is-open .aim-kd{display:block}
.aim-kmeta{display:contents}
.aim-kc{font-size:calc(14.5px * var(--fz));min-width:0;overflow-wrap:anywhere}
.aim-kc small{display:block;color:var(--muted);font-size:calc(12px * var(--fz))}
.aim-pill{display:inline-block;padding:2px 10px;border-radius:999px;background:var(--warn-light);color:var(--warn);font-size:calc(13px * var(--fz));font-weight:700;white-space:nowrap}
.aim-pill.is-expired{background:var(--danger-light);color:var(--danger)}
.aim-krow.is-off .aim-q,.aim-krow.is-off .aim-kc{color:var(--muted)}
.aim-kx{padding:0 16px 14px}
.aim-kx .aim-edit{margin-top:6px}
.aim-hist{margin-top:8px;border-left:3px solid var(--line);padding-left:10px}
.aim-hist-row{padding:6px 0;border-bottom:1px solid var(--line);overflow-wrap:anywhere}
.aim-act{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}

/* ---- 用量 ---- */
.aim-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));background:var(--card);border-radius:14px;box-shadow:var(--shadow);overflow:hidden}
.aim-stat{padding:14px 18px;border-left:1px solid ${H};min-width:0}
.aim-stat:first-child{border-left:0}
.aim-stat b{display:block;font-size:calc(24px * var(--fz));line-height:1.35;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.aim-stat small{display:block;min-height:1.3em;font-size:calc(12.5px * var(--fz));color:var(--muted)}
.aim-bar10{height:8px;background:${H};border-radius:4px;overflow:hidden;margin-top:6px}
.aim-bar10 i{display:block;height:100%;background:var(--brand)}
.aim-chart{display:flex;align-items:flex-end;gap:3px;height:120px;margin:12px 0 6px}
.aim-day{position:relative;flex:1 1 0;min-width:2px;height:100%;display:flex;align-items:flex-end}
.aim-day i{display:block;width:100%;min-height:2px;border-radius:3px 3px 0 0;background:color-mix(in srgb, var(--brand) 38%, var(--card))}
.aim-day.is-last i{background:var(--brand)}
.aim-day.is-zero i{height:2px;background:${H}}
.aim-axis{display:flex;justify-content:space-between;gap:8px;font-size:calc(12.5px * var(--fz));color:var(--muted)}
.aim-lrow{border-bottom:1px solid ${H};min-width:0}
.aim-lrow:last-child{border-bottom:0}
.aim-lhead{display:grid;grid-template-columns:calc(96px * var(--fz)) minmax(0,1fr) auto;gap:12px;align-items:start;padding:12px 16px;cursor:pointer}
.aim-lrow.no-open .aim-lhead{cursor:default}
.aim-lhead:hover{background:var(--bg)}
.aim-ltime{font-size:calc(14px * var(--fz));color:var(--muted);white-space:nowrap}
.aim-lmain{min-width:0}
.aim-lq{font-size:calc(15px * var(--fz));display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
.aim-lrow.is-open .aim-lq{-webkit-line-clamp:unset}
.aim-lres{display:flex;gap:6px;align-items:center;flex-wrap:wrap;justify-content:flex-end}
.aim-lans{padding:0 16px 12px calc(96px * var(--fz) + 28px)}
.aim-lans .aim-a{margin:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.aim-lrow.is-open .aim-lans .aim-a{white-space:pre-wrap;overflow:visible}
.aim-lrow.is-open .aim-lans .aim-a{background:var(--bg);border-radius:10px;padding:10px 12px;color:var(--ink)}
.aim-lans .btn{min-height:0;padding:2px 10px;font-size:calc(13px * var(--fz));margin-top:6px}
.aim-load{padding:28px 16px;text-align:center;color:var(--muted)}

/* ---- 寬螢幕以外 ---- */
@media (min-width:861px){
  .aim-root{padding-bottom:96px}   /* 右下角小幫手浮動鈕（右下 20px、60px 大）不要蓋住頁底的按鈕 */
  .aim-foot{padding-right:84px}    /* 按鈕列離視窗右緣留出浮動鈕的寬度（面板右緣離視窗 32px） */
}
@media (max-width:1180px){
  .aim-khd{display:none}
  .aim-krow{grid-template-columns:minmax(0,1fr) 40px;grid-template-areas:"main dots" "meta meta";gap:4px 8px}
  .aim-kmain{grid-area:main}
  .aim-krow .aim-dw{grid-area:dots;justify-self:end}
  .aim-kmeta{display:flex;grid-area:meta;flex-wrap:wrap;gap:2px 14px;align-items:baseline}
  .aim-kc{font-size:calc(13px * var(--fz));color:var(--muted)}
  .aim-kc small{display:inline;margin-left:4px}
  .aim-kc::before{content:attr(data-l);margin-right:4px}
  .aim-kc.c-who:empty{display:none}
  .aim-kc.c-who::before{margin-right:0}
}
@media (max-width:860px){
  .aim-bar .aim-search{flex:1 1 100%;width:auto}
  .aim-search,.aim-sel{font-size:calc(16px * var(--fz))}
  .aim-bar .btn{flex:0 0 auto}
  .aim-status{background:var(--card);border-radius:14px;box-shadow:var(--shadow);padding:6px 12px}
  .aim-pend{grid-template-columns:minmax(0,1fr)}
  .aim-ppanel{display:none}
  .aim-root[data-open="1"] .aim-ppanel{display:flex;position:fixed;inset:0;z-index:calc(var(--z-dialog, 300) - 5);border-radius:0;box-shadow:none;background:var(--card);overflow:hidden}
  .aim-root[data-open="1"] .aim-pscroll{flex:1 1 auto;min-height:0;overflow-y:auto;-webkit-overflow-scrolling:touch}
  .aim-back{display:block;text-align:left;padding:14px 20px;width:100%;border:0;border-bottom:1px solid ${H};background:var(--card);color:var(--brand);font:inherit;font-weight:700;cursor:pointer;flex:0 0 auto}
  .aim-ph{padding:14px 16px 4px}
  .aim-pscroll{padding:8px 16px 16px}
  .aim-foot{padding:12px 16px calc(12px + env(safe-area-inset-bottom, 0px));flex:0 0 auto}
  .aim-foot .btn{min-height:44px}
  .aim-go{display:inline}
  .aim-tag{display:none}
  .aim-seg{width:100%}
  .aim-menu{min-width:168px}
  .aim-mi{height:46px}
  .aim-dots{width:40px;height:40px}
  .aim-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
  .aim-stat:nth-child(odd){border-left:0}
  .aim-stat:nth-child(n+3){border-top:1px solid ${H}}
  .aim-lhead{grid-template-columns:minmax(0,1fr) auto;grid-template-areas:"main res" "time time";gap:4px 10px;padding:12px 14px}
  .aim-lmain{grid-area:main}
  .aim-lres{grid-area:res}
  .aim-ltime{grid-area:time;font-size:calc(13px * var(--fz))}
  .aim-lans{padding:0 14px 12px}
  .aim-row2{grid-template-columns:minmax(0,1fr)}
  .aim-krow{padding:12px 14px}
  .aim-kx{padding:0 14px 14px}
}
`;

export function addStyle(el) {
  el.appendChild(h('style', null, STYLE));
}

/**
 * 重新載入清單時讓畫面停在原地（Eason 2026-11-03：按上架後不要跳回最上面）。
 * 先記下「錨點那張卡片」（找不到就用它的下一張）在畫面上的位置；清單重畫後把同一張卡捲回同一個高度。
 * 用法：const back = keepPlace(listEl, id); …重畫… back();
 */
export function keepPlace(listEl, id) {
  const scroller = scrollParent(listEl);
  const startTop = scroller.scrollTop;
  const sel = (x) => listEl.querySelector('[data-id="' + String(x).replace(/["\\]/g, '') + '"]');
  const cur = id ? sel(id) : null;
  const next = cur && cur.nextElementSibling && cur.nextElementSibling.getAttribute('data-id');
  const anchors = [id, next].filter(Boolean).map((x) => ({ id: x, top: sel(x) ? sel(x).getBoundingClientRect().top : null })).filter((a) => a.top !== null);
  return function back() {
    for (const a of anchors) {
      const el = sel(a.id);
      if (el) { scroller.scrollTop += el.getBoundingClientRect().top - a.top; return; }
    }
    scroller.scrollTop = startTop;
  };
}

function scrollParent(el) {
  for (let p = el && el.parentElement; p; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight) return p;
  }
  return document.scrollingElement || document.documentElement;
}

/** 台北 MM/DD（ISO 時間字串或毫秒）；解析不了回空字串 */
export function mdOf(ts) {
  const ms = typeof ts === 'number' ? ts : Date.parse(ts);
  if (isNaN(ms)) return '';
  const d = new Date(ms + 8 * 3600 * 1000);
  return (d.getUTCMonth() + 1) + '/' + d.getUTCDate();
}

/** 台北 MM/DD HH:mm */
export function mdHmOf(ts) {
  const ms = typeof ts === 'number' ? ts : Date.parse(ts);
  if (isNaN(ms)) return '';
  const d = new Date(ms + 8 * 3600 * 1000);
  const p = (n) => (n < 10 ? '0' : '') + n;
  return p(d.getUTCMonth() + 1) + '/' + p(d.getUTCDate()) + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes());
}

// ── 「⋯」選單：做法抄 modules/inspection/lib.js（menuHtml／trackMenus／placeMenu／usableBottom），
//    本模組不用 innerHTML（§12.4），所以選單用 h() 建 DOM。固定在視窗座標、開啟時量位置決定展開方向（扣掉手機底部分頁列與固定按鈕列）。

/**
 * 建一個「⋯」＋選單。items:[{text, act, danger?, locked?, on:{click}}]；act 寫進 data-act（e2e 與舊畫面同名）。
 * locked＝試跑模式要鎖的寫入動作（disabled＋提示）。
 */
export function dotsMenu(label, items) {
  const dots = h('button', { type: 'button', class: 'aim-dots', 'data-role': 'dots', 'aria-label': label, 'aria-haspopup': 'menu', 'aria-expanded': 'false' }, '⋯');
  const menu = h('div', { class: 'aim-menu', role: 'menu', hidden: true });
  const btns = {};
  items.forEach((it) => {
    const b = h('button', { type: 'button', role: 'menuitem', class: 'aim-mi' + (it.danger ? ' is-danger' : ''), 'data-act': it.act }, it.text);
    if (it.locked) lockIfDryrun(b);
    if (it.on) for (const ev of Object.keys(it.on)) b.addEventListener(ev, it.on[ev]);
    btns[it.act] = b;
    menu.appendChild(b);
  });
  const wrap = h('span', { class: 'aim-dw' }, [dots, menu]);
  wrap.items = btns;
  return wrap;
}

/** 手機底部會蓋住內容的固定列（平台分頁列、待回答面板的固定按鈕列）：回視窗底部扣掉它們之後的可用下緣 */
export function usableBottom() {
  let bottom = window.innerHeight;
  ['.m-tabs', '.aim-foot'].forEach((sel) => {
    const nodes = document.querySelectorAll(sel);
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const cs = window.getComputedStyle(n);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      // .aim-foot 平常在面板裡（桌機不固定）；只有它外面的面板是固定定位時才算
      if (sel === '.aim-foot') {
        const pn = n.closest('.aim-ppanel');
        if (!pn || window.getComputedStyle(pn).position !== 'fixed') continue;
      } else if (cs.position !== 'fixed') continue;
      const r = n.getBoundingClientRect();
      if (r.height > 0 && r.top > window.innerHeight / 3 && r.top < bottom) bottom = r.top;
    }
  });
  return bottom;
}

/** 把展開的選單放到整個都在可視範圍內：水平預設右緣對齊按鈕（向左展開），放不下改左緣對齊，再夾進視窗；垂直預設在按鈕下方，放不下往上，兩邊都不夠選大的那邊並限制高度 */
export function placeMenu(btn, menu) {
  const M = 8, GAP = 4;
  menu.style.maxHeight = '';
  menu.style.left = '0px'; menu.style.top = '0px';
  const vw = document.documentElement.clientWidth || window.innerWidth;
  const b = btn.getBoundingClientRect();
  const w = menu.offsetWidth;
  let hh = menu.offsetHeight;
  let left = b.right - w;
  if (left < M) left = b.left;
  left = Math.max(M, Math.min(left, vw - M - w));
  const bottom = usableBottom();
  const below = bottom - M - (b.bottom + GAP);
  const above = b.top - GAP - M;
  let top;
  if (hh <= below) top = b.bottom + GAP;
  else if (hh <= above) top = b.top - GAP - hh;
  else if (below >= above) { hh = Math.max(80, below); menu.style.maxHeight = hh + 'px'; top = b.bottom + GAP; }
  else { hh = Math.max(80, above); menu.style.maxHeight = hh + 'px'; top = b.top - GAP - hh; }
  menu.style.left = Math.round(left) + 'px';
  menu.style.top = Math.round(top) + 'px';
}

/** 讓 root 底下的「⋯」可以開關（點外面、按 Esc、再點一次都會關）。回傳拆掉監聽的函式 */
export function trackMenus(root) {
  function closeAll(except) {
    root.querySelectorAll('.aim-menu:not([hidden])').forEach((m) => {
      if (m === except) return;
      m.hidden = true;
      const b = m.parentNode && m.parentNode.querySelector('[data-role="dots"]');
      if (b) b.setAttribute('aria-expanded', 'false');
    });
  }
  function onDoc(e) {
    const dots = e.target.closest && e.target.closest('[data-role="dots"]');
    if (dots && root.contains(dots)) {
      const menu = dots.parentNode.querySelector('.aim-menu');
      if (!menu) return;
      closeAll(menu);
      const open = menu.hidden;
      menu.hidden = !open;
      dots.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open) placeMenu(dots, menu);
      return;
    }
    closeAll(null);
  }
  function onKey(e) { if (e.key === 'Escape') closeAll(null); }
  function onMove(e) {
    if (e && e.target && e.target.nodeType === 1 && e.target.closest && e.target.closest('.aim-menu')) return;
    root.querySelectorAll('.aim-menu:not([hidden])').forEach((m) => {
      const b = m.parentNode && m.parentNode.querySelector('[data-role="dots"]');
      if (b) placeMenu(b, m);
    });
  }
  document.addEventListener('click', onDoc);
  document.addEventListener('keydown', onKey);
  const hasWin = typeof window !== 'undefined' && window && typeof window.addEventListener === 'function';
  if (hasWin) { window.addEventListener('scroll', onMove, true); window.addEventListener('resize', onMove); }
  return () => {
    document.removeEventListener('click', onDoc); document.removeEventListener('keydown', onKey);
    if (hasWin) { window.removeEventListener('scroll', onMove, true); window.removeEventListener('resize', onMove); }
  };
}

/** 一行小字的資訊：每一段是一個不斷行的小塊，中間用「·」隔開（寬度不夠時整段換行，不會把「·」孤零零留在行首） */
export function metaParts(parts) {
  return parts.filter((x) => x !== undefined && x !== null && x !== '' && x !== false).map((x) => h('span', { class: 'aim-mp' }, String(x)));
}
