/**
 * modules/staff/views/list-cards.js — 同仁名單的版面樣式（2026-12-22 改版；取代 2026-10-26 的手機卡片＋「更多」）
 *
 * 電腦：工具列一排、黃色待確認卡、篩選標籤、一列一人的表格；點一列，右邊開 360px 資料面板
 *   （視窗 ≥1340px 面板跟名單並排；861～1339px 面板從右邊滑出蓋在名單上）。
 * 手機（≤860px，跟殼的手機斷點一致）：搜尋、篩選標籤、黃色卡（最多 2 位）、一人一張卡；點卡開全螢幕面板。
 * 樣式由模組自己注入（模組不能改 platform/css），class 一律 stf- 前綴，只作用在 .stf-root 底下；
 * 顏色、圓角取管理系統 token（var(--…)），字級＝設計 px × var(--fz)。
 */
'use strict';

const H = 'var(--hairline, var(--line))';

export const STAFF_CSS = `
.stf-root{display:flex;flex-direction:column;gap:12px;min-width:0}
.stf-root *{box-sizing:border-box}
.stf-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}

/* ---- 工具列：左搜尋＋下拉，右主要按鈕 ---- */
.stf-bar{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.stf-sp{flex:1 1 0;min-width:0}
.stf-orgtools{display:flex;flex-wrap:wrap;gap:6px;max-width:100%}
.stf-searchw{position:relative;display:inline-flex;width:300px;max-width:100%;color:var(--muted)}
.stf-searchw svg{position:absolute;left:11px;top:50%;width:16px;height:16px;margin-top:-8px;pointer-events:none}
.stf-search{width:100%;height:38px;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink);font:inherit;font-size:calc(15px * var(--fz));padding:0 12px 0 34px;min-width:0}
.stf-search::placeholder{color:var(--muted);opacity:1}
.stf-selw{position:relative;display:inline-flex;min-width:0;max-width:100%}
.stf-selw::after{content:"";position:absolute;right:13px;top:50%;width:7px;height:7px;border:solid var(--muted);border-width:0 1.5px 1.5px 0;transform:translateY(-70%) rotate(45deg);pointer-events:none}
.stf-sel{appearance:none;-webkit-appearance:none;height:38px;max-width:100%;min-width:0;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink);font:inherit;font-size:calc(15px * var(--fz));font-weight:600;padding:0 34px 0 12px;cursor:pointer;text-overflow:ellipsis}
.stf-search:focus-visible,.stf-sel:focus-visible,.stf-tag:focus-visible,.stf-link:focus-visible,.stf-dots:focus-visible{outline:2px solid var(--brand);outline-offset:1px}
.stf-add{height:38px;white-space:nowrap}

/* ---- 黃色待確認卡 ---- */
.stf-pend{background:var(--warn-light);border:1px solid rgba(184,134,11,.28);border-radius:14px;overflow:hidden}
.stf-pt{padding:12px 16px;font-weight:700;font-size:calc(16px * var(--fz))}
.stf-pi{display:flex;align-items:center;gap:14px;padding:10px 16px;border-top:1px solid rgba(184,134,11,.22)}
.stf-pe{flex:0 0 74px;color:var(--muted);font-size:calc(13.5px * var(--fz))}
.stf-pw{flex:1 1 0;min-width:0;display:flex;flex-direction:column;gap:1px}
.stf-pw b{font-size:calc(15px * var(--fz))}
.stf-nw{white-space:nowrap}
.stf-ps{font-size:calc(13px * var(--fz));color:var(--warn);overflow-wrap:anywhere}
.stf-pb{flex:0 0 auto;display:flex;gap:8px}
.stf-pmore{display:none}

/* ---- 名單卡：篩選標籤＋表格 ---- */
.stf-main{display:grid;grid-template-columns:minmax(0,1fr);gap:16px;align-items:start}
.stf-left{min-width:0;display:flex;flex-direction:column;gap:12px}
.stf-card{background:var(--card);border-radius:14px;box-shadow:var(--shadow);overflow:hidden;min-width:0}
.stf-tagrow{display:flex;align-items:center;gap:12px;padding:12px 16px;flex-wrap:wrap}
.stf-tags{display:flex;gap:8px;flex-wrap:wrap;flex:0 1 auto;min-width:0}
.stf-tag{height:32px;padding:0 14px;border:0;border-radius:999px;background:${H};color:var(--ink);font:inherit;font-size:calc(14px * var(--fz));font-weight:600;white-space:nowrap;cursor:pointer}
.stf-tag.is-on{background:var(--ink);color:var(--card)}
.stf-other{width:auto;height:32px;font-size:calc(13.5px * var(--fz));font-weight:500;color:var(--muted);flex:0 0 auto}
.stf-priv{margin-left:auto;display:inline-flex;align-items:center;gap:6px;font-size:calc(13.5px * var(--fz));color:var(--muted);white-space:nowrap;cursor:pointer}
.stf-wrap{border:0;border-radius:0;border-top:1px solid ${H};overflow-x:visible}
.stf-table{min-width:0;table-layout:auto;width:100%}
.stf-table th,.stf-table td{white-space:normal;overflow-wrap:anywhere;vertical-align:middle;border-bottom:1px solid ${H}}
.stf-table th{font-size:calc(12.5px * var(--fz-tbl));padding:10px 12px}
.stf-table td{padding:11px 12px}
.stf-table .c-emp{color:var(--muted);white-space:nowrap;width:1%}
.stf-table .c-name{font-weight:600;white-space:nowrap}
.stf-table .c-name b{font-weight:700}
.stf-table .c-name .tag{font-weight:600;white-space:normal}
.stf-table .c-claim{color:var(--muted);white-space:nowrap;width:1%}
.stf-table .c-act{width:1%;text-align:right;padding-left:0}
.stf-table .c-none{text-align:center;color:var(--muted);padding:28px 12px}
.stf-sub{font-size:calc(12.5px * var(--fz-tbl));color:var(--muted);font-weight:400}
.stf-r{cursor:pointer}
.stf-r:hover{background:var(--bg)}
.stf-r.is-sel{background:var(--brand-light, #e8f0fb);box-shadow:inset 3px 0 0 var(--brand)}
.stf-dots{width:34px;height:34px;border:0;border-radius:8px;background:none;color:var(--muted);font-size:calc(20px * var(--fz));line-height:1;cursor:pointer}
.stf-dots:hover{background:${H}}
.stf-tr-none{display:none}

/* ---- 資料面板（右邊 360px） ---- */
.stf-panel{display:none;background:var(--card);border-radius:14px;box-shadow:var(--shadow);overflow:hidden;min-width:0;outline:0}
.stf-panel[data-open="1"]{display:block}
.stf-ph{position:relative;padding:18px 20px 12px}
.stf-pn{font-size:calc(21px * var(--fz));font-weight:700;padding-right:32px;overflow-wrap:anywhere}
.stf-pm{font-size:calc(13.5px * var(--fz));color:var(--muted);margin-top:2px;overflow-wrap:anywhere}
.stf-x{position:absolute;right:12px;top:12px;width:34px;height:34px;border:0;border-radius:8px;background:none;color:var(--muted);font-size:calc(17px * var(--fz));cursor:pointer}
.stf-x:hover{background:${H}}
.stf-back{display:none}
.stf-dl{margin:0;padding:4px 20px 14px}
.stf-kv{display:flex;gap:14px;padding:6px 0;font-size:calc(14.5px * var(--fz))}
.stf-kv dt{flex:0 0 64px;color:var(--muted);margin:0}
.stf-kv dd{flex:1 1 0;min-width:0;margin:0;overflow-wrap:anywhere}
.stf-link{border:0;background:none;padding:0;font:inherit;font-weight:600;color:var(--brand);cursor:pointer}
.stf-grp{padding:12px 20px 14px;border-top:1px solid ${H}}
.stf-gt{font-size:calc(13px * var(--fz));color:var(--muted);font-weight:600;margin-bottom:8px}
.stf-grp-danger .stf-gt{color:var(--danger)}
.stf-gb{display:flex;flex-wrap:wrap;gap:8px}
.stf-gb .btn{white-space:nowrap}
.stf-b-danger{color:var(--danger);border-color:rgba(179,38,30,.45)}

/* ---- 寬螢幕：面板跟名單並排 ---- */
@media (min-width: 1340px){
  .stf-root[data-panel="1"] .stf-main{grid-template-columns:minmax(0,1fr) 360px}
  .stf-panel{position:sticky;top:12px;max-height:calc(100vh - 24px);overflow-y:auto}   /* 實際高度上限由 list.js fitPanel 依「面板離視窗頂多遠」算 */
}
/* ---- 中間寬度：面板從右邊滑出蓋在名單上 ---- */
@media (min-width: 861px) and (max-width: 1339px){
  .stf-panel[data-open="1"]{position:fixed;top:0;right:0;bottom:0;width:360px;max-width:100vw;z-index:calc(var(--z-dialog, 100) - 5);border-radius:0;box-shadow:var(--shadow-float);overflow-y:auto}
}

/* ---- 手機（≤860px）：搜尋、標籤、黃色卡（最多 2 位）、一人一張卡；點卡開全螢幕面板 ---- */
@media (max-width: 860px){
  .stf-sp,.stf-orgtools{display:none}
  /* 品牌／單位下拉放第二列（第一列搜尋＋新增；::before 是換列用的空格子） */
  .stf-bar{row-gap:4px}
  .stf-bar::before{content:"";order:1;flex:0 0 100%;height:0}
  .stf-selw.stf-desk{display:inline-flex;order:2;flex:1 1 0}
  .stf-selw.stf-desk .stf-sel{width:100%}
  .stf-searchw{flex:1 1 0;width:auto}
  .stf-add{flex:0 0 auto;padding:0 14px}
  .stf-pi{flex-wrap:wrap;gap:6px 10px;padding:10px 12px}
  .stf-pe{display:none}
  .stf-pw{flex:1 1 100%}
  .stf-pb{flex:1 1 100%}
  .stf-pb .btn{flex:1 1 0}
  .stf-pi-more{display:none}
  .stf-pmore{display:block;width:100%;padding:12px;border:0;border-top:1px solid rgba(184,134,11,.22);background:none;color:var(--brand);font:inherit;font-weight:700;cursor:pointer}
  .stf-card{background:none;box-shadow:none;border-radius:0;overflow:visible}
  .stf-tagrow{padding:0 0 10px}
  .stf-tags{flex-wrap:nowrap;overflow-x:auto;-webkit-overflow-scrolling:touch;padding-bottom:2px}
  .stf-search,.stf-sel{font-size:calc(16px * var(--fz))}
  .stf-priv{flex:1 1 100%}
  .stf-wrap{border:0;overflow:visible}
  .stf-table{background:transparent}
  .stf-table thead{display:none}
  .stf-table tbody{display:flex;flex-direction:column;gap:10px}
  .stf-table tbody tr{display:grid;grid-template-columns:minmax(0,1fr) auto;grid-template-areas:"name emp" "org org" "status status";gap:4px 8px;padding:12px 14px;background:var(--card);border-radius:12px;box-shadow:var(--shadow)}
  .stf-table tbody tr:hover{background:var(--card)}
  .stf-table tbody tr.is-sel{box-shadow:inset 3px 0 0 var(--brand),var(--shadow)}
  .stf-table td{display:block;padding:0;border:0;min-width:0;width:auto}
  .stf-table td.c-emp{grid-area:emp;font-size:calc(13px * var(--fz));align-self:baseline;width:auto}
  .stf-table td.c-name{grid-area:name;align-self:baseline;white-space:normal}
  .stf-table td.c-org{grid-area:org;color:var(--muted)}
  .stf-table td.c-status{grid-area:status}
  .stf-table td.c-status:empty{display:none}
  .stf-table td.c-claim,.stf-table td.c-act{display:none}
  .stf-table td.c-none{grid-column:1 / -1;grid-area:auto}
  .stf-table .stf-sub{display:block}
  .stf-panel[data-open="1"]{position:fixed;inset:0;z-index:calc(var(--z-dialog, 100) - 5);border-radius:0;box-shadow:none;overflow-y:auto;-webkit-overflow-scrolling:touch;background:var(--card)}
  .stf-back{display:block;width:100%;text-align:left;padding:14px 20px;border:0;border-bottom:1px solid ${H};background:var(--card);color:var(--brand);font:inherit;font-weight:700;cursor:pointer;z-index:1}
  .stf-x{display:none}
  .stf-ph{padding:0}
  .stf-pn,.stf-pm{padding-left:20px;padding-right:20px}
  .stf-pn{margin-top:14px}
  .stf-pm{margin-bottom:6px}
  .stf-gb .btn{flex:1 1 auto;min-height:44px}
}
`;
