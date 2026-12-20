/**
 * modules/cashbook/style.js — 收支管理新外觀的樣式（2026-12-20，財務三功能改外觀 #2）。
 * 不動 platform/css：模組自帶一份 <style id="cb-style">，掛進 <head>（模組 mount 時放一次、unmount 時拿掉），
 * class 一律 cb- 前綴；顏色、圓角、陰影全部取管理系統的 token（var(--…)），字級＝原型 px × var(--fz)。
 * 版型切換看「模組自己那一欄的寬度」（container query，不看視窗寬）：左側欄展開時內容欄比視窗窄很多，
 * 看視窗寬會在 861–1100px 之間排擠；原型的手機版（≤860px）對應這裡的 ≤640px 欄寬（手機視窗扣掉邊距後一定落在這裡）。
 */
'use strict';

export const STYLE_ID = 'cb-style';

const H = 'var(--hairline, var(--line))';   // 清單內的細分隔線（新外觀 #e5e5ea；舊外觀退回 --line）

export const CSS = `
.cb-root{container-type:inline-size;container-name:cb;display:flex;flex-direction:column;gap:12px;min-width:0}
.cb-root *{box-sizing:border-box}

/* ---- 工具列 ---- */
.cb-bar{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.cb-sp{flex:1 1 0;min-width:0}
.cb-selw{position:relative;display:inline-flex;min-width:0;max-width:100%}
.cb-selw::after{content:"";position:absolute;right:13px;top:50%;width:7px;height:7px;border:solid var(--muted);border-width:0 1.5px 1.5px 0;transform:translateY(-70%) rotate(45deg);pointer-events:none}
.cb-sel{appearance:none;-webkit-appearance:none;height:38px;max-width:100%;min-width:0;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink);font:inherit;font-size:calc(15px * var(--fz));font-weight:600;padding:0 34px 0 12px;cursor:pointer;text-overflow:ellipsis}
.cb-sel:focus-visible,.cb-search:focus-visible,.cb-segb:focus-visible,.cb-link:focus-visible{outline:2px solid var(--brand);outline-offset:1px}
.cb-searchw{position:relative;display:inline-flex;width:240px;max-width:100%;color:var(--muted)}
.cb-searchw svg{position:absolute;left:11px;top:50%;width:16px;height:16px;margin-top:-8px;pointer-events:none}
.cb-search{width:100%;height:38px;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink);font:inherit;font-size:calc(15px * var(--fz));padding:0 12px 0 34px;min-width:0}
.cb-search::placeholder{color:var(--muted);opacity:1}
.cb-seg{display:inline-flex;background:${H};border-radius:10px;padding:3px;gap:2px}
.cb-segb{height:32px;padding:0 14px;border:0;border-radius:8px;background:none;color:var(--ink);font:inherit;font-size:calc(14px * var(--fz));font-weight:600;white-space:nowrap;cursor:pointer}
.cb-segb:hover{background:rgba(255,255,255,.5)}
.cb-segb.is-on{background:var(--card);box-shadow:0 1px 3px rgba(0,0,0,.12)}
.cb-msg{margin:0;font-size:calc(13px * var(--fz));color:var(--muted)}
.cb-msg:empty{display:none}

/* ---- 摘要五格 ---- */
.cb-card{background:var(--card);border-radius:14px;box-shadow:var(--shadow);overflow:hidden;min-width:0}
.cb-kpis{display:grid;grid-template-columns:repeat(5,minmax(0,1fr))}
.cb-kpi{padding:14px 18px;border-left:1px solid ${H};min-width:0}
.cb-kpi:first-child{border-left:0}
.cb-k{font-size:calc(13px * var(--fz));color:var(--muted)}
.cb-v{font-size:calc(22px * var(--fz));font-weight:700;line-height:1.3;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
.cb-v.is-neg{color:var(--danger)}
.cb-v.is-lock{font-size:calc(17px * var(--fz));padding-top:4px}
.cb-s{font-size:calc(12.5px * var(--fz));color:var(--muted);min-height:1.2em}
.cb-badge{display:inline-block;font-size:calc(12.5px * var(--fz));font-weight:700;border-radius:6px;padding:2px 8px;white-space:nowrap;background:var(--bg);color:var(--muted)}
.cb-badge.is-warn{background:var(--warn-light);color:var(--warn)}
.cb-badge.is-ok{background:var(--ok-light);color:var(--ok)}
.cb-link{border:0;background:none;padding:0;font:inherit;font-size:calc(12.5px * var(--fz));font-weight:600;color:var(--brand);cursor:pointer;white-space:nowrap}
.cb-link:hover{text-decoration:underline}

/* ---- 明細表（依日期分組） ---- */
.cb-scroll{overflow-x:auto;-webkit-overflow-scrolling:touch}
.cb-tbl{width:100%;border-collapse:collapse;font-size:calc(14.5px * var(--fz-tbl));font-variant-numeric:tabular-nums}
.cb-tbl th{font-size:calc(12.5px * var(--fz-tbl));color:var(--muted);text-align:left;font-weight:600;padding:10px 16px;border-bottom:1px solid ${H};background:var(--bg);white-space:nowrap}
.cb-tbl td{padding:11px 16px;border-top:1px solid ${H};vertical-align:middle}
.cb-tbl .cb-day td{background:var(--bg);font-size:calc(13px * var(--fz-tbl));color:var(--muted);font-weight:600;padding:7px 16px}
.cb-tbl .cb-r{cursor:pointer}
.cb-tbl .cb-r:hover{background:var(--bg)}
.cb-w-subj{width:150px}.cb-w-doc{width:90px}.cb-w-amt{width:130px}.cb-w-st{width:90px}
.cb-subj{display:inline-block;font-size:calc(12.5px * var(--fz-tbl));border-radius:6px;padding:2px 8px;background:${H};color:var(--ink);white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis;vertical-align:middle}
.cb-name{overflow-wrap:anywhere}
.cb-tbl .cb-amt{text-align:right;font-weight:600;white-space:nowrap}
.cb-tbl th.cb-amt{font-weight:600}
.cb-st{text-align:right;white-space:nowrap}
.cb-tbl td.cb-vd{text-decoration:line-through;color:var(--muted);opacity:.6}
.cb-detail td{background:var(--bg);padding:12px 16px}
.cb-note{margin:0;padding:8px 16px;font-size:calc(13px * var(--fz));color:var(--muted);border-bottom:1px solid ${H}}
.cb-tbl td.cb-empty{padding:28px 16px;text-align:center;color:var(--muted)}
.cb-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}

/* ---- 只缺欄寬的中間地帶：摘要縮一點 ---- */
@container cb (max-width: 899px){
  .cb-kpi{padding:12px 12px}
  .cb-v{font-size:calc(18px * var(--fz))}
  .cb-v.is-lock{font-size:calc(15px * var(--fz))}
  .cb-w-subj{width:120px}
}

/* ---- 手機（欄寬 ≤640px）：摘要三格＋卡片列表 ---- */
@container cb (max-width: 640px){
  .cb-bar{gap:8px}
  .cb-bar .cb-selw{flex:1 1 130px}
  .cb-bar .cb-sel{width:100%}
  .cb-searchw{width:100%;flex:1 1 100%}
  .cb-sp{display:none}
  .cb-seg{width:100%}
  .cb-segb{flex:1 1 0}
  .cb-kpis{grid-template-columns:repeat(3,minmax(0,1fr))}
  .cb-kpi{padding:10px 12px}
  .cb-kpi.cb-desk{display:none}
  .cb-s,.cb-cur,.cb-mo{display:none}
  .cb-v{font-size:calc(16px * var(--fz))}
  .cb-tbl,.cb-tbl tbody{display:block}
  .cb-tbl thead{display:none}
  .cb-tbl tr{display:block}
  .cb-tbl tr.cb-r{display:grid;grid-template-columns:auto auto minmax(0,1fr) auto;grid-template-areas:"name name name amt" "subj doc . st";gap:3px 8px;align-items:center;padding:11px 14px;border-top:1px solid ${H}}
  .cb-tbl tr.cb-r td{display:block;padding:0;border:0}
  .cb-tbl tr.cb-day td{display:block}
  .cb-tbl td.cb-name{grid-area:name;font-weight:600}
  .cb-tbl td.cb-amt{grid-area:amt}
  .cb-tbl td.cb-subjc{grid-area:subj}
  .cb-tbl td.cb-doc{grid-area:doc;font-size:calc(12.5px * var(--fz-tbl));color:var(--muted)}
  .cb-tbl td.cb-st{grid-area:st}
  .cb-tbl tr.cb-detail,.cb-tbl tr.cb-detail td{display:block}
  .cb-tbl tr.cb-detail td{padding:12px 14px;border-top:1px solid ${H}}
  .cb-tbl tr.cb-empty-row,.cb-tbl tr.cb-empty-row td{display:block}
}
`;

/** 掛進 <head>（已經有就不重複掛）；模組 mount 時叫一次 */
export function ensureStyle() {
  if (typeof document === 'undefined') return;
  if (document.getElementById(STYLE_ID)) return;
  const s = document.createElement('style');
  s.id = STYLE_ID;
  s.textContent = CSS;
  document.head.appendChild(s);
}

/** 模組 unmount 時拿掉 */
export function removeStyle() {
  if (typeof document === 'undefined') return;
  const s = document.getElementById(STYLE_ID);
  if (s && s.parentNode) s.parentNode.removeChild(s);
}
