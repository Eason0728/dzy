/**
 * modules/approvals/list-view.js — 單據清單共用骨架（我的單／待我簽／待我辦／全部單據都用它）
 *
 * 2026-12-22 改外觀（只改畫面；每個動作送出的請求、確認步驟都沒動，動作仍由 actions.js 的 runAction 處理）：
 *   工具列一排（搜尋、種類、單位、右邊一句摘要）、一張單一列（種類標籤、事由、送件人、金額、時間、「已等 N 天」）、
 *   點一列在右邊開 360px 面板（金額最大、欄位、附件、簽核進度，底部固定動作）；全部單據改表格＋帶數字的狀態標籤＋每列「⋯」。
 *   手機（≤860px）：一列一張卡，點進去整頁明細，動作固定在底部。樣式與寫法照同仁名單（modules/staff/views/list-cards.js）。
 * load() → Promise<{ok, error?, sections:[{title, forms:[Form]}]}>；骨架負責畫、搜尋篩選（前端過濾已載入的清單，不改請求）、開面板、動作分派、重讀。
 * 列表資料沒帶 body（後端不給），所以「事由」要靠 apvGet：列捲進畫面才在背景讀（一次 3 張），讀到才填上。
 */
'use strict';

import { unitRank } from '../staff-shared/unit-order.js';
import { rowHtml, tableRowHtml, panelHtml, reasonText, rejectNoteHtml } from './cards.js';
import { runAction } from './actions.js';
import { hydrateImages, showBig } from './widgets.js';
import { errText, TYPE_LABEL, visibleActions, monthGroups, groupTitle, unitLine, totalLine, LIST_CAP, refreshBadges } from './lib.js';
import { loadStationNames } from './travel-cards.js';
import { placeMenu } from './menu-place.js';

const H = 'var(--hairline, var(--line))';

export const APL_CSS = `
.apl-root{position:relative;display:flex;flex-direction:column;gap:12px;min-width:0}
.apl-root *{box-sizing:border-box}
.apl-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}

/* ---- 工具列 ---- */
.apl-bar{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.apl-sp{flex:1 1 0;min-width:0}
.apl-searchw{position:relative;display:inline-flex;width:300px;max-width:100%;color:var(--muted)}
.apl-searchw svg{position:absolute;left:11px;top:50%;width:16px;height:16px;margin-top:-8px;pointer-events:none}
.apl-search{width:100%;height:38px;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink);font:inherit;font-size:calc(15px * var(--fz));padding:0 12px 0 34px;min-width:0}
.apl-search::placeholder{color:var(--muted);opacity:1}
.apl-selw{position:relative;display:inline-flex;min-width:0;max-width:100%}
.apl-selw::after{content:"";position:absolute;right:13px;top:50%;width:7px;height:7px;border:solid var(--muted);border-width:0 1.5px 1.5px 0;transform:translateY(-70%) rotate(45deg);pointer-events:none}
.apl-sel{appearance:none;-webkit-appearance:none;height:38px;max-width:100%;min-width:0;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink);font:inherit;font-size:calc(15px * var(--fz));font-weight:600;padding:0 34px 0 12px;cursor:pointer;text-overflow:ellipsis}
.apl-month{height:38px;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink);font:inherit;font-size:calc(15px * var(--fz));font-weight:600;padding:0 10px;min-width:0}
.apl-search:focus-visible,.apl-sel:focus-visible,.apl-month:focus-visible,.apl-chip:focus-visible,.apl-link:focus-visible,.apl-dots:focus-visible,.apl-r:focus-visible{outline:2px solid var(--brand);outline-offset:1px}
.apl-sum{font-size:calc(14px * var(--fz));color:var(--muted);white-space:nowrap}
.apl-link{border:0;background:none;padding:0 4px;font:inherit;font-size:calc(15px * var(--fz));font-weight:600;color:var(--brand);cursor:pointer;white-space:nowrap}
.apl-expw{display:flex;flex-direction:column;align-items:flex-end;gap:1px;max-width:340px;min-width:0}
.apl-expn{font-size:calc(12px * var(--fz));line-height:1.35;color:var(--muted);text-align:right;overflow-wrap:anywhere}

/* ---- 我的單：月份彙整（可收合；欄多時在框內橫向捲，不撐寬整頁） ---- */
.apl-ms{background:var(--card);border-radius:14px;box-shadow:var(--shadow);overflow:hidden;min-width:0}
.apl-ms summary{padding:12px 16px;font-size:calc(15px * var(--fz));font-weight:700;cursor:pointer}
.apl-root .apl-ms .table-wrap{border:0;border-radius:0;box-shadow:none;border-top:1px solid ${H}}
.apl-root .apl-ms .table{min-width:0}
.apl-ms tr>*{vertical-align:top;font-variant-numeric:tabular-nums}
.apl-ms tr>*+*{text-align:right}
.apl-ms tr>:first-child{position:sticky;left:0}
.apl-ms small{display:block;min-width:9em;white-space:normal;color:var(--muted)}
.apl-ms p{display:none;margin:0;padding:10px 16px;border-top:1px solid ${H};font-size:calc(13px * var(--fz));color:var(--muted);overflow-wrap:anywhere}
/* 手機：格內加註會把那一列撐高、又要往右捲才看得到，改成表格下方一行（捲動框外面） */
@media (max-width: 860px){
  .apl-ms small{display:none}
  .apl-ms p{display:block}
}

/* ---- 清單卡 ---- */
.apl-main{display:grid;grid-template-columns:minmax(0,1fr);gap:16px;align-items:start}
.apl-left{min-width:0;display:flex;flex-direction:column;gap:12px}
.apl-card{background:var(--card);border-radius:14px;box-shadow:var(--shadow);overflow:hidden;min-width:0}
.apl-tagrow{display:flex;gap:8px;flex-wrap:wrap;padding:12px 16px}
.apl-chip{height:32px;padding:0 14px;border:0;border-radius:999px;background:${H};color:var(--ink);font:inherit;font-size:calc(14px * var(--fz));font-weight:600;white-space:nowrap;cursor:pointer;flex:0 0 auto}
.apl-chip.is-on{background:var(--ink);color:var(--card)}
.apl-chips-m{display:none}
.apl-hd,.apl-r{display:grid;grid-template-columns:112px minmax(0,1fr) calc(124px * var(--fz)) 132px;gap:12px;align-items:center;padding:12px 16px}
.apl-hd{padding:10px 16px;font-size:calc(12.5px * var(--fz));color:var(--muted);font-weight:600;border-bottom:1px solid ${H}}
.apl-hd .r{text-align:right}
.apl-r{border-bottom:1px solid ${H};cursor:pointer}
.apl-r:last-child{border-bottom:0}
.apl-r:hover{background:var(--bg)}
.apl-r.is-sel{background:var(--brand-light, #e8f1fc);box-shadow:inset 3px 0 0 var(--brand)}
.apl-ty{display:inline-block;padding:3px 10px;border-radius:8px;font-size:calc(13px * var(--fz));font-weight:700;white-space:nowrap}
.apl-ty-b{background:var(--brand-light, #e8f1fc);color:var(--brand)}
.apl-ty-w{background:var(--warn-light);color:var(--warn)}
.apl-ty-g{background:${H};color:var(--muted)}
.apl-c-main{display:flex;flex-direction:column;gap:2px;min-width:0}
.apl-reason{font-size:calc(15.5px * var(--fz));font-weight:700;overflow-wrap:anywhere}
.apl-reason.is-wait{font-weight:400;color:var(--muted)}
.apl-sub{font-size:calc(13px * var(--fz));color:var(--muted);overflow-wrap:anywhere}
.apl-unit{display:block}
.apl-note{font-size:calc(13px * var(--fz));color:var(--danger);overflow-wrap:anywhere}
.apl-note-box{margin:0;padding:10px 20px;background:var(--danger-light)}
.apl-r .apl-note{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}   /* 列上的退回原因：最多兩行，其餘截斷（完整的在面板與 title） */
.apl-table .apl-r .apl-note,.apl-table .apl-note{margin-top:2px;-webkit-line-clamp:1}
.apl-table .c-no .apl-stk{margin-left:6px;vertical-align:baseline}
.apl-tags{display:flex;gap:6px;flex-wrap:wrap;margin-top:2px}
.apl-c-amt{white-space:nowrap;text-align:right;font-size:calc(16px * var(--fz));font-weight:700;font-variant-numeric:tabular-nums}
.apl-c-time{display:flex;flex-direction:column;gap:1px;font-size:calc(14px * var(--fz));min-width:0}
.apl-wait{font-style:normal;font-size:calc(13px * var(--fz));color:var(--danger);font-weight:600}
.apl-due{font-style:normal;font-size:calc(13px * var(--fz));color:var(--muted)}
.apl-sec{padding:10px 16px;font-size:calc(13.5px * var(--fz));font-weight:700;background:var(--bg);border-bottom:1px solid ${H}}
.apl-emptyc{background:var(--card);border-radius:14px;box-shadow:var(--shadow);padding:44px 16px;display:flex;flex-direction:column;align-items:center;gap:14px;text-align:center}
.apl-emptyc p{margin:0;font-size:calc(16px * var(--fz));color:var(--muted)}
.apl-root[data-empty="1"] > .apl-bar,.apl-root[data-empty="1"] > .apl-main{display:none}
.apl-root:not([data-empty="1"]) > .apl-emptyc{display:none}
.apl-none{padding:28px 16px;text-align:center;color:var(--muted)}
.apl-peek-hd{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 10px}
.apl-peek-hd small{font-size:calc(13px * var(--fz));font-weight:400;color:var(--muted)}
.apl-peek-err .btn{margin-top:10px;min-height:44px}

/* ---- 依月份分段與匯出（我的單、全部單據） ---- */
.apl-root[data-has="0"] .apl-onlyhas{display:none !important}   /* 一張單都沒有：不放月份下拉與匯出 */
.apl-msec .apl-sub{display:block;font-weight:400}
.apl-part{margin-left:8px;color:var(--warn);font-weight:600}
.apl-link:disabled{color:var(--muted);cursor:default}
.apl-cap{margin:0;padding:10px 16px;background:var(--warn-light);color:var(--warn);font-size:calc(13.5px * var(--fz));font-weight:600}
.apl-table tr.apl-mrow td{padding:0}
.apl-root[data-scope="mine"] .apl-expw .apl-link{min-height:44px}
/* 桌機：匯出那組靠右；我的單的總計句跟按鈕同一列時兩者中線對齊（都從列頂算、同高 38px，說明小字掛在按鈕下面） */
@media (min-width: 861px){
  .apl-expw{margin-left:auto}
  .apl-root[data-scope="mine"] > .apl-bar{align-items:flex-start}
  .apl-root[data-scope="mine"] .apl-sum{display:flex;align-items:center;min-height:38px}
  .apl-root[data-scope="mine"] .apl-expw .apl-link{min-height:38px}
}

/* ---- 全部單據的表格 ---- */
.apl-wrap{border:0;border-radius:0;border-top:1px solid ${H};overflow-x:visible}
.apl-table{min-width:0;table-layout:auto;width:100%}
.apl-table th,.apl-table td{white-space:normal;overflow-wrap:anywhere;vertical-align:middle;border-bottom:1px solid ${H}}
.apl-table th{font-size:calc(12.5px * var(--fz-tbl));padding:10px 12px}
.apl-table td{padding:11px 12px}
.apl-table tr.apl-tr{display:table-row;padding:0}
.apl-table .c-id{color:var(--muted);white-space:nowrap}
.apl-table .c-ty{white-space:nowrap}
.apl-table .c-am,.apl-table th.r{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
.apl-table .c-mn{width:1%;text-align:right;padding-left:0}
.apl-table .c-no{min-width:120px}
.apl-table tr.is-done .c-no,.apl-na{color:var(--muted)}
.apl-table tr.is-void td,.apl-table tr.is-void .apl-reason{color:var(--muted)}
.apl-wtag{display:inline-block;margin-left:6px;padding:1px 8px;border-radius:999px;background:var(--danger-light);color:var(--danger);font-size:calc(12.5px * var(--fz-tbl));font-weight:600;white-space:nowrap}
.apl-dtag{display:inline-block;margin-left:6px;padding:1px 8px;border-radius:999px;background:${H};color:var(--muted);font-size:calc(12.5px * var(--fz-tbl));font-weight:600;white-space:nowrap}
.apl-dots{width:34px;height:34px;border:0;border-radius:8px;background:none;color:var(--muted);font-size:calc(20px * var(--fz));line-height:1;cursor:pointer}
.apl-dots:hover{background:${H}}
.apl-menu{position:fixed;left:0;top:0;z-index:calc(var(--z-dialog, 100) - 4);min-width:140px;max-width:calc(100vw - 16px);overflow-y:auto;overscroll-behavior:contain;background:var(--card);border:1px solid var(--line);border-radius:10px;box-shadow:var(--shadow-lift, 0 4px 16px rgba(0,0,0,.12));padding:4px}   /* 位置一律由 menu-place.js 量按鈕與視窗後設定（固定在視窗座標，下方放不下就往上，不會被視窗底切掉） */
.apl-menu button{display:block;width:100%;text-align:left;border:0;background:none;padding:10px 12px;border-radius:8px;font:inherit;font-size:calc(15px * var(--fz));cursor:pointer;color:var(--ink)}
.apl-menu button:hover{background:var(--bg)}
.apl-menu .apl-b-danger{color:var(--danger)}

/* ---- 右邊面板（360px） ---- */
.apl-panel{display:none;background:var(--card);border-radius:14px;box-shadow:var(--shadow);overflow:hidden;min-width:0;outline:0}
.apl-panel[data-open="1"]{display:flex;flex-direction:column}
.apl-ph{position:relative;padding:16px 20px 8px;flex:0 0 auto}
.apl-pm{display:flex;justify-content:space-between;align-items:center;gap:8px;padding-right:34px;font-size:calc(13.5px * var(--fz));color:var(--muted);overflow-wrap:anywhere}
.apl-pnav{display:inline-flex;align-items:center;gap:2px;white-space:nowrap;font-size:calc(14px * var(--fz));color:var(--ink)}
.apl-nb{width:26px;height:26px;border:0;border-radius:6px;background:none;color:var(--brand);font-size:calc(18px * var(--fz));line-height:1;cursor:pointer}
.apl-nb:disabled{color:var(--muted);opacity:.45;cursor:default}
.apl-big{font-size:calc(30px * var(--fz));font-weight:700;margin-top:6px;font-variant-numeric:tabular-nums}
.apl-pn{font-size:calc(16px * var(--fz));font-weight:600;margin-top:2px;overflow-wrap:anywhere}
.apl-ptags{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-top:8px}
.apl-x{position:absolute;right:12px;top:10px;width:34px;height:34px;border:0;border-radius:8px;background:none;color:var(--muted);font-size:calc(17px * var(--fz));cursor:pointer}
.apl-x:hover{background:${H}}
.apl-back{display:none}
.apl-pscroll{flex:1 1 auto;min-height:0;overflow-y:auto}
.apl-dl{margin:0;padding:6px 20px 8px}
.apl-kv{display:flex;gap:14px;padding:5px 0;font-size:calc(14.5px * var(--fz))}
.apl-kv dt{flex:0 0 5.4em;color:var(--muted);margin:0}   /* 隨字級放大（五個字的「最後上班日」特大字體也不折行） */
.apl-kv dd{flex:1 1 0;min-width:0;margin:0;overflow-wrap:anywhere}
.apl-grp{padding:12px 20px;border-top:1px solid ${H}}
.apl-gt{font-size:calc(13px * var(--fz));color:var(--muted);font-weight:600;margin-bottom:8px}
.apl-item{display:flex;justify-content:space-between;gap:12px;padding:3px 0;font-size:calc(14px * var(--fz))}
.apl-item b{white-space:nowrap;font-weight:600}
.apl-item-total{border-top:1px solid var(--hairline);margin-top:4px;padding-top:6px;font-weight:600}
.apl-thumbs{display:flex;gap:8px;flex-wrap:wrap}
.apl-th{width:72px;height:72px;object-fit:cover;border-radius:var(--radius);border:1px solid var(--line);background:var(--bg);cursor:pointer}
.apl-steps{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.apl-steps li{display:flex;gap:10px;align-items:baseline;font-size:calc(14px * var(--fz))}
.apl-steps i{flex:0 0 auto;min-width:22px;height:22px;padding:0 4px;border-radius:999px;background:${H};color:var(--muted);font-style:normal;font-size:calc(12px * var(--fz));display:inline-flex;align-items:center;justify-content:center}
.apl-steps li.is-cur i{background:var(--warn-light);color:var(--warn)}
.apl-steps li.is-cur{font-weight:700}
.apl-ev{margin:0;padding-left:18px;font-size:calc(13px * var(--fz));color:var(--muted)}
.apl-loading{padding:12px 20px;margin:0}
.apl-pscroll [data-role="travel-body"],.apl-pscroll [data-role="monthly-detail-body"] > *{margin-left:20px;margin-right:20px}
.apl-pscroll [data-role="travel-body"]{margin-top:8px;margin-bottom:14px}
.apl-foot{flex:0 0 auto;display:flex;gap:10px;padding:12px 20px;border-top:1px solid ${H};background:var(--card)}
.apl-foot .btn{white-space:nowrap}
.apl-foot-all{display:none}
.apl-b-main{flex:1 1 0}
.apl-b-danger{color:var(--danger);border-color:rgba(215,0,21,.45)}
.apl-foot .apl-b-danger:hover:not(:disabled){background:var(--danger-light);color:var(--danger)}

/* ---- 寬螢幕：面板跟清單並排 ---- */
@media (min-width: 1340px){
  .apl-root[data-panel="1"] .apl-main{grid-template-columns:minmax(0,1fr) 360px}
  .apl-panel{position:sticky;top:12px;max-height:calc(100vh - 24px)}   /* 實際高度上限由 fitPanel 依「面板離視窗頂多遠」算 */
}
/* ---- 中間寬度：面板從右邊滑出蓋在清單上 ---- */
@media (min-width: 861px) and (max-width: 1339px){
  .apl-panel[data-open="1"]{position:fixed;top:0;right:0;bottom:0;width:360px;max-width:100vw;z-index:calc(var(--z-dialog, 100) - 5);border-radius:0;box-shadow:var(--shadow-float)}
}

/* ---- 手機（≤860px）：一列一張卡，點進去整頁明細，動作固定在底部 ---- */
@media (max-width: 860px){
  .apl-searchw{flex:1 1 100%;width:auto}
  .apl-search,.apl-sel,.apl-month{font-size:calc(16px * var(--fz))}
  .apl-root:not([data-scope="all"]) .apl-selw,.apl-sp{display:none}
  .apl-root:not([data-scope="all"]) .apl-selw.apl-keep{display:inline-flex;flex:1 1 0}
  .apl-keep .apl-sel{width:100%}
  .apl-table tr.apl-mrow{display:block}
  .apl-month{flex:1 1 0}
  .apl-sum{flex:1 1 100%;font-size:calc(13.5px * var(--fz));white-space:normal;word-break:keep-all;overflow-wrap:anywhere}   /* 加註「另有…不計入」後一行放不下：320 寬要換行 */
  .apl-expw{flex:1 1 100%;max-width:none;flex-direction:row;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:2px 10px}
  .apl-expn{text-align:left;flex:1 1 180px;font-size:calc(12.5px * var(--fz))}
  .apl-card{background:none;box-shadow:none;border-radius:0;overflow:visible}
  .apl-tagrow{padding:0 0 10px;flex-wrap:nowrap;overflow-x:auto;-webkit-overflow-scrolling:touch}
  .apl-chips-m{display:flex}
  .apl-hd{display:none}
  .apl-list{background:var(--card);border-radius:14px;box-shadow:var(--shadow);overflow:hidden}
  .apl-r{grid-template-columns:auto minmax(0,1fr) auto;grid-template-areas:"main main amt" "ty time time";gap:6px 10px;padding:12px 14px;align-items:start}
  .apl-c-main{grid-area:main}
  .apl-c-amt{grid-area:amt}
  .apl-c-ty{grid-area:ty;align-self:center}
  .apl-c-time{grid-area:time;flex-direction:row;gap:8px;justify-content:flex-end;align-items:baseline;font-size:calc(13px * var(--fz));color:var(--muted)}
  .apl-wrap{border:0;overflow:visible}
  .apl-table thead{display:none}
  .apl-table,.apl-table tbody{display:block;background:transparent}
  .apl-table tbody{background:var(--card);border-radius:14px;box-shadow:var(--shadow);overflow:hidden}
  .apl-table tr.apl-tr{display:grid;grid-template-columns:auto minmax(0,1fr) auto;grid-template-areas:"re re am" "ty se se" "no no no";gap:3px 10px;padding:12px 14px;border-bottom:1px solid ${H}}
  .apl-table tr.apl-tr:last-child{border-bottom:0}
  .apl-table td{display:block;padding:0;border:0;min-width:0;width:auto}
  .apl-table td.c-id,.apl-table td.c-mn{display:none}
  .apl-table td.c-re{grid-area:re}
  .apl-table td.c-am{grid-area:am;font-size:calc(16px * var(--fz));font-weight:700}
  .apl-table td.c-ty{grid-area:ty;color:var(--muted);font-size:calc(13px * var(--fz))}
  .apl-table td.c-se{grid-area:se;color:var(--muted);font-size:calc(13px * var(--fz));text-align:right}
  .apl-table td.c-no{grid-area:no;font-size:calc(13px * var(--fz));min-width:0}
  .apl-table td.c-none{grid-column:1 / -1;grid-area:auto}
  .apl-unit{display:inline;margin-left:6px}
  .apl-panel[data-open="1"]{position:fixed;inset:0;z-index:calc(var(--z-dialog, 100) - 5);border-radius:0;box-shadow:none;background:var(--card)}
  .apl-back{display:block;text-align:left;padding:14px 20px;margin:-16px -20px 0;width:calc(100% + 40px);border:0;border-bottom:1px solid ${H};background:var(--card);color:var(--brand);font:inherit;font-weight:700;cursor:pointer}
  .apl-x{display:none}
  .apl-pm{padding-right:0;margin-top:12px}
  .apl-foot{padding:12px 16px calc(12px + env(safe-area-inset-bottom, 0px))}
  .apl-foot .btn{min-height:44px}
  .apl-foot-all{display:flex}
  .apl-menu{display:none}
}
`;

const SEARCH_ICON = '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M13 13l4.5 4.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
const HYDRATE_PARALLEL = 3;
const PEEK_PARALLEL = 2;   // 只能看的那一區另外的名額，不佔自己清單的
const HYDRATE_FALLBACK = 40;   // 沒有 IntersectionObserver 的環境：只先讀最前面這幾張的事由

const senderUnit = (f) => (f.sender && f.sender.unit_name) || '';
/** 下拉與標籤篩選（種類、單位、月份）：sel＝目前選的值（''＝全部）。unitOf／monthOf 決定「這張單算哪個單位、哪個月」；skip＝算下拉數字時略過自己那一項 */
export function passPick(f, sel, unitOf, monthOf, skip) {
  if (sel.type && f.type !== sel.type && skip !== 'type') return false;
  if (sel.unit && (unitOf || senderUnit)(f) !== sel.unit && skip !== 'unit') return false;
  if (sel.month && monthOf && monthOf(f) !== sel.month) return false;
  return true;
}

/**
 * @param {object} cfg { scope, empty, emptyGo?:true（沒有單時整頁一張空狀態卡、附「去送單」）, table?:true（全部單據的表格版面）,
 *   summary?: (forms)=>string（工具列右邊那句）, noType?:true（種類由 cfg.bar 自己放）, noUnit?:true,
 *   statusTags?: [[status, 標籤字]]（帶數字的狀態標籤；點標籤＝改用該狀態重讀，請求同改版前的狀態下拉；數字取自沒篩狀態的那份清單）, bar?: {html():string（搜尋後面接的欄位）, right?():string, bind(root, reload)},
 *   unitOf?: (f)=>string（單位下拉用哪個單位；沒給＝送件人單位）, monthOf?: (f)=>'YYYY-MM'（給了就多一個月份下拉，手機也顯示月份與單位下拉）,
 *   byMonth?: {cap: 到 200 張上限的提示字, units?: true（月份標題下列各單位）, total?: ()=>bool（清單最後要不要合計列）}（給了就依月份分段、每段小計）,
 *   bar.bind 的第三個參數＝{ready(), shown(), loaded(), filters(), unsure(), missNote(), loadReasons(getList, onProgress), printReason(f)}（匯出用）,
 *   load: (status)=>Promise, extra?: (slot, reload, host)=>{unmount}, after?: (box, sections, total, host)=>void,
 *   top?: (slot, shownForms)=>void（清單最上面的插槽；載入、篩選、搜尋後都會重呼叫，拿到的是當下顯示的那一批）,
 *   peek?: {title, note, empty, cap, load():Promise<{ok, forms, capped}>}（清單下面另一區、只能看：列與面板沒有任何動作；自己讀、自己報錯，跟著清單重讀） }
 * @returns {() => void} unmount
 */
export function mountCardList(el, ctx, cfg) {
  const esc = ctx.fmt.esc;
  const scope = cfg.scope;
  let alive = true;
  let forms = new Map();
  let secs = [];
  let statusBase = [];           // 沒篩狀態的那份清單（狀態標籤上的數字用）
  let loaded = false;
  let panelToken = 0;
  let typeCounts = { counts: {}, more: [], total: 0 };
  const state = { q: '', type: '', unit: '', month: '', status: '', sel: '' };
  const unitOf = cfg.unitOf || senderUnit;
  let ready = false;             // 目前的清單讀成功了（匯出只在這時候做）
  let loading = null;            // 清單正在讀＝那個 promise
  const reasons = new Map();     // id → {rev, text, miss?}（miss＝讀失敗，畫面先拿單號頂著）
  const pinned = new Map();      // id → 讀完要叫的函式（匯出在等這幾張：不可因為捲出畫面就從佇列拿掉）
  const sought = new Set();      // 這次搜尋要補齊事由的單（進度的分母）
  const inflight = new Set();
  const notes = new Map();       // id → {note, by}（退回原因：列表沒帶時由 mine.js 補）
  const hydrateQ = [];
  const peekQ = [];              // 只能看的那一區的事由佇列（沒有 cfg.peek 時永遠是空的）
  const peekSought = new Set();  // 這次搜尋那一區要補齊事由的單
  let peekRun = 0;
  const hydrateSeen = new Set();
  let hydrateRun = 0;
  let io = null;
  let panelPeek = false;         // 面板上這張是從只能看的那一區開的（上一張／下一張只在那一區裡走）
  let owner = null;              // 面板現在屬於誰：null＝一般單據；monthly.js 掛進來的清單有自己的 onClick
  const extraInfo = { n: 0, busy: false };
  let menuEl = null;
  let dropMenu = null;

  // ── 外殼 ──
  el.innerHTML = `<style>${APL_CSS}</style>
    <div class="apl-root" data-scope="${esc(scope)}" data-panel="0" data-empty="0"${cfg.monthOf ? ' data-has="0"' : ''}>
      <div class="apl-bar" data-role="apv-toolbar">
        <label class="apl-searchw"><span class="apl-sr">搜尋</span>${SEARCH_ICON}<input class="apl-search" id="apl-q" type="search" placeholder="找事由、送件人、單號" autocomplete="off"></label>
        ${cfg.bar ? cfg.bar.html() : ''}
        ${cfg.monthOf ? '<label class="apl-selw apl-keep apl-onlyhas"><span class="apl-sr">月份</span><select class="apl-sel" id="apl-month" data-role="apv-month"></select></label>' : ''}
        ${cfg.noType ? '' : '<label class="apl-selw"><span class="apl-sr">種類</span><select class="apl-sel" id="apl-type" data-role="apv-type"></select></label>'}
        ${cfg.noUnit ? '' : `<label class="apl-selw${cfg.monthOf ? ' apl-keep' : ''}"><span class="apl-sr">單位</span><select class="apl-sel" id="apl-unit" data-role="apv-unit"></select></label>`}
        <span class="apl-sp"></span>
        <span class="apl-sum" data-role="apv-summary"></span>
        ${cfg.bar && cfg.bar.right ? cfg.bar.right() : ''}
      </div>
      <div class="apl-main">
        <div class="apl-left">
          ${cfg.top ? '<div data-role="apv-top" hidden></div>' : ''}
          ${cfg.extra ? '<div class="apl-card" data-role="apv-extra" hidden></div>' : ''}
          <div class="apl-card" data-role="apv-list"><p class="text-muted apl-none">讀取中…</p></div>
          ${cfg.peek ? '<div class="apl-card" data-role="apv-peek"></div>' : ''}
        </div>
        <aside class="apl-panel" data-role="apv-panel" data-open="0" tabindex="-1" aria-label="單據明細"></aside>
      </div>
      <div class="apl-emptyc" data-role="apv-empty"><p>${esc(cfg.empty)}</p>${cfg.emptyGo ? '<button type="button" class="btn btn-primary" data-act="go-submit">去送單</button>' : ''}</div>
    </div>`;
  const rootEl = el.querySelector('.apl-root');
  const listCard = el.querySelector('[data-role="apv-list"]');
  const panel = el.querySelector('[data-role="apv-panel"]');
  const extraSlot = el.querySelector('[data-role="apv-extra"]');
  const topSlot = el.querySelector('[data-role="apv-top"]');
  const peekSlot = cfg.peek ? el.querySelector('[data-role="apv-peek"]') : null;
  const q = (s) => el.querySelector(s);
  const rowNode = (id) => Array.from(el.querySelectorAll('[data-role="apv-card"]')).find((n) => n.getAttribute('data-id') === id) || null;

  // ── 篩選（前端對已載入的清單過濾） ──
  const matches = (f, skip) => {
    if (!passPick(f, state, unitOf, cfg.monthOf, skip)) return false;
    if (state.q) {
      const hay = [f.id, TYPE_LABEL[f.type], f.sender && f.sender.name, f.sender && f.sender.unit_name, f.subject && f.subject.name, reasonOf(f), typeof f.amount === 'number' ? String(f.amount) : '']
        .filter(Boolean).join('\n').toLowerCase();
      if (hay.indexOf(state.q.toLowerCase()) === -1) return false;
    }
    return true;
  };
  const allForms = () => secs.reduce((a, s) => a.concat(s.forms), []);
  const reasonOf = (f) => { const r = reasons.get(f.id); return r && r.rev === f.rev && r.text ? r.text : reasonText(f, null); };
  const gotReason = (f) => { const r = reasons.get(f.id); return !!r && r.rev === f.rev && !r.miss; };
  const triedReason = (f) => { const r = reasons.get(f.id); return !!r && r.rev === f.rev; };   // 讀過了（含讀失敗）
  const queueOf = (id) => (cfg.peek && !forms.has(id) ? peekQ : hydrateQ);
  const enqueue = (f) => { const list = queueOf(f.id); if (!inflight.has(f.id) && list.indexOf(f.id) === -1) { hydrateSeen.add(`${f.id}#${f.rev}`); list.push(f.id); } };
  // ── 打字搜尋要比對事由，但清單不帶 body：通過其他篩選（月份、單位、種類、狀態）的單，事由全部補讀回來，搜尋結果與小計才完整 ──
  const inScope = (f) => passPick(f, state, unitOf, cfg.monthOf) && (!state.status || f.status === state.status);
  const unsure = () => (state.q ? allForms().filter((f) => inScope(f) && !f.body && !gotReason(f)) : []);
  /** 把還沒讀過的排進佇列（讀失敗的不重排）。清掉搜尋字或換篩選，排隊中而不再需要的拿掉 */
  function seekReasons() {
    if (!ready) return;   // 清單這次沒讀成功（讀取中、讀失敗）：不對上一批排新的讀取
    const want = state.q ? allForms().filter((f) => inScope(f) && !f.body && (sought.has(f.id) || !triedReason(f))) : [];
    const ids = new Set(want.map((f) => f.id));
    sought.forEach((id) => { if (!ids.has(id)) { sought.delete(id); dropReason(id); } });
    want.forEach((f) => { sought.add(f.id); if (!triedReason(f)) enqueue(f); });
    pump();
  }
  function searchNote() {
    const left = unsure();
    if (!left.length) return '';
    const waiting = ready ? left.filter((f) => !triedReason(f)).length : 0;   // 沒排讀取時不說「讀取中」
    const text = waiting ? `事由讀取中（${sought.size - waiting}／${sought.size}），搜尋結果與小計稍後更新` : `部分單據的事由還沒讀到（${left.length} 張），搜尋結果與小計可能不完整`;
    return `<p class="apl-cap" data-role="apv-q-note">${text}</p>`;
  }
  /**
   * 匯出用：把 getList() 這批的事由補齊（走同一個佇列，同時最多 HYDRATE_PARALLEL 個 apvGet；上次讀失敗的再試一次）。回 false＝等的時候頁面已經離開。
   * 完成＝目前清單上每張的「目前版次」都讀到了，或這次試過確定讀不到。等的途中清單重讀、版次變了：舊版次的回應不算，接著讀新的
   */
  async function loadReasons(getList, onProgress) {
    const asked = new Set();   // 這次等過的 id#rev
    for (;;) {
      while (loading) await loading;   // 清單正在重讀：等新的那批回來再算
      if (!alive) return false;
      const need = getList().filter((f) => !gotReason(f) && !(asked.has(`${f.id}#${f.rev}`) && triedReason(f)));
      let done = 0;
      onProgress(0, need.length);
      if (!need.length) return true;
      const all = need.map((f) => new Promise((res) => {
        asked.add(`${f.id}#${f.rev}`);
        const prev = pinned.get(f.id);   // 兩個匯出同時在等同一張：都要叫到
        pinned.set(f.id, () => { if (prev) prev(); pinned.delete(f.id); onProgress(++done, need.length); res(); });
        enqueue(f);
      }));
      pump();
      await Promise.all(all);
    }
  }
  const shownSecs = () => secs.map((s) => ({ title: s.title, forms: s.forms.filter((f) => matches(f) && (!state.status || f.status === state.status)) }));
  const shownForms = () => shownSecs().reduce((a, s) => a.concat(s.forms), []);

  function drawBar() {
    const forms0 = allForms();
    // 有月份下拉的清單（我的單）：下拉選項連沒篩狀態的那份一起看，切狀態標籤時選好的月份、單位、種類不會被清掉
    const pool = cfg.monthOf ? statusBase.concat(forms0) : forms0;
    const msel = cfg.monthOf ? q('#apl-month') : null;
    if (msel) {
      rootEl.setAttribute('data-has', pool.length ? '1' : '0');
      const months = Array.from(new Set(pool.map(cfg.monthOf).filter(Boolean))).sort().reverse();
      msel.innerHTML = `<option value="">全部月份</option>${months.map((m) => `<option value="${esc(m)}">${esc(m)}</option>`).join('')}`;
      msel.value = state.month;
      if (msel.value !== state.month) { state.month = ''; msel.value = ''; }
    }
    const tsel = q('#apl-type');
    if (tsel) {
      const counts = {};
      forms0.forEach((f) => { if (matches(f, 'type')) counts[f.type] = (counts[f.type] || 0) + 1; });
      // 打字搜尋中（事由還在補讀、暫時 0 張）也不清掉選好的種類
      if ((cfg.monthOf || state.q) && state.type && !counts[state.type] && pool.some((f) => f.type === state.type)) counts[state.type] = 0;
      // 只在「只能看的那一區」出現的種類：可以選，但不給數字（數字只算自己的單）
      const more = Array.from(new Set(peers().filter((f) => !(f.type in counts) && (matches(f, 'type') || f.type === state.type)).map((f) => f.type)));
      typeCounts = { counts, more, total: Object.keys(counts).reduce((a, k) => a + counts[k], 0) };
      tsel.innerHTML = `<option value="">全部種類</option>${Object.keys(counts).map((k) => `<option value="${esc(k)}">${esc(TYPE_LABEL[k] || k)} ${counts[k]}</option>`).join('')}${more.map((k) => `<option value="${esc(k)}">${esc(TYPE_LABEL[k] || k)}</option>`).join('')}`;
      tsel.value = state.type;
      if (tsel.value !== state.type) { state.type = ''; tsel.value = ''; }
    }
    const usel = q('#apl-unit');
    if (usel) {
      const units = [];
      pool.concat(peers()).forEach((f) => { const u = unitOf(f); if (u && units.indexOf(u) === -1) units.push(u); });
      units.sort((a, b) => unitRank(a) - unitRank(b) || String(a).localeCompare(String(b), 'zh-Hant'));
      usel.innerHTML = `<option value="">全部單位</option>${units.map((u) => `<option value="${esc(u)}">${esc(u)}</option>`).join('')}`;
      usel.value = state.unit;
      if (usel.value !== state.unit) { state.unit = ''; usel.value = ''; }
    }
    const sum = q('[data-role="apv-summary"]');
    if (sum) sum.textContent = loaded && cfg.summary ? cfg.summary(shownForms()) : '';
    if (cfg.top) {
      if (ready) cfg.top(topSlot, shownForms());
      else topSlot.hidden = true;   // 這次沒讀成功（讀取中、讀失敗）：搜尋、換篩選重畫時不可帶出上一批的數字
    }
  }

  function tagsHtml() {
    const parts = [];
    const base = statusBase.filter((f) => matches(f));
    const cnt = (g) => base.filter((f) => f.status === g).length;
    if (cfg.statusTags) {
      const tags = cfg.statusTags.slice();
      if ((cnt('withdrawn') || state.status === 'withdrawn') && !tags.some(([g]) => g === 'withdrawn')) tags.push(['withdrawn', '已撤回']);
      if ((cnt('exception') || state.status === 'exception') && !tags.some(([g]) => g === 'exception')) tags.push(['exception', '找不到簽核人']);
      parts.push(`<div class="apl-tagrow" data-role="apv-status-tags">${tags.map(([g, n]) => `<button type="button" class="apl-chip${state.status === g ? ' is-on' : ''}" data-s="${esc(g)}" aria-pressed="${state.status === g}">${esc(n)} ${g ? cnt(g) : base.length}</button>`).join('')}</div>`);
    }
    if (!cfg.noType) {
      const keys = Object.keys(typeCounts.counts);
      const more = typeCounts.more;
      // 選著只在那一區的種類時，籤一定要在（手機沒有種類下拉，不然切不回全部）
      if (keys.length + more.length > 1 || ((cfg.monthOf || state.q || more.indexOf(state.type) !== -1) && state.type)) parts.push(`<div class="apl-tagrow apl-chips-m" data-role="apv-type-chips"><button type="button" class="apl-chip${state.type ? '' : ' is-on'}" data-t="">全部 ${typeCounts.total}</button>${keys.map((k) => `<button type="button" class="apl-chip${state.type === k ? ' is-on' : ''}" data-t="${esc(k)}">${esc(TYPE_LABEL[k] || k)} ${typeCounts.counts[k]}</button>`).join('')}${more.map((k) => `<button type="button" class="apl-chip${state.type === k ? ' is-on' : ''}" data-t="${esc(k)}">${esc(TYPE_LABEL[k] || k)}</button>`).join('')}</div>`);
    }
    return parts.join('');
  }

  function drawList() {
    const ss = shownSecs();
    const total = ss.reduce((a, s) => a + s.forms.length, 0);
    const now = Date.now();
    const opt = (f) => ({ now, reason: reasonOf(f), notes, sel: state.sel === `f:${f.id}`, menu: scope === 'all' && visibleActions(f, 'all').length > 0 });
    const by = cfg.byMonth;
    const shown = ss.reduce((a, s) => a.concat(s.forms), []);
    const groups = by ? monthGroups(shown, allForms()) : null;
    const cap = (by && allForms().length >= LIST_CAP ? `<p class="apl-cap" data-role="apv-cap">${esc(by.cap)}</p>` : '') + searchNote();
    const monthHead = (g) => `<div class="apl-sec apl-msec" data-role="apv-month-sec" data-month="${esc(g.month)}">${esc(groupTitle(g))}${g.partial ? '<span class="apl-part">可能不完整</span>' : ''}${by.units ? g.units.map((u) => `<span class="apl-sub" data-role="apv-month-unit">${esc(unitLine(u))}</span>`).join('') : ''}</div>`;
    const grand = by && total && by.total && by.total() ? `<div class="apl-sec apl-msec" data-role="apv-month-total">${esc(totalLine(shown))}</div>` : '';
    let body;
    if (cfg.table) {
      const tr = (f) => tableRowHtml(f, esc, ctx.fmt, opt(f));
      const wrap = (html) => `<tr class="apl-mrow"><td colspan="7">${html}</td></tr>`;
      const rows = !total ? `<tr><td class="apl-none c-none" colspan="7" data-role="apv-empty">${esc(allForms().length ? '沒有符合的單' : cfg.empty)}</td></tr>`
        : groups ? groups.map((g) => wrap(monthHead(g)) + g.forms.map(tr).join('')).join('') + (grand ? wrap(grand) : '')
          : shown.map(tr).join('');
      body = `${tagsHtml()}${cap}<div class="table-wrap apl-wrap"><table class="table apl-table"><thead><tr><th>單號</th><th>種類</th><th>事由</th><th>送件人</th><th class="r">金額</th><th>現在在誰那裡</th><th><span class="apl-sr">更多</span></th></tr></thead><tbody data-role="apv-results">${rows}</tbody></table></div>`;
    } else {
      const row = (f) => rowHtml(f, scope, esc, ctx.fmt, opt(f));
      const rows = groups ? groups.map((g) => monthHead(g) + g.forms.map(row).join('')).join('') + grand
        : ss.map((s) => (s.forms.length ? `${s.title ? `<div class="apl-sec" data-role="apv-sec">${esc(s.title)}（${s.forms.length}）</div>` : ''}${s.forms.map(row).join('')}` : '')).join('');
      // 選了狀態標籤時，清單是後端篩過的：0 張不代表「沒送過單」
      const none = `<div class="apl-none" data-role="apv-nomatch">${esc(allForms().length ? '沒有符合的單' : (state.status ? '這個條件下沒有單' : (secs.emptyText || cfg.empty)))}</div>`;
      body = `${tagsHtml()}${cap}<div class="apl-list" data-role="apv-results">${total ? `<div class="apl-hd"><span>種類</span><span>事由</span><span class="r">金額</span><span>送出</span></div>${rows}` : none}</div>`;
    }
    listCard.innerHTML = body;
    drawPeek();
    hydrateImages(listCard);
    observeRows();
  }

  const redrawn = () => { if (cfg.onRedraw) cfg.onRedraw(); };   // 換篩選、重讀（事由補讀的重畫不算：列印視窗開著時不可清）
  function refreshAll() { redrawn(); drawBar(); seekReasons(); seekPeek(); drawList(); relayout(); }

  // ── 只能看的附加區（cfg.peek；目前只有系統管理員的「所有人待簽的單」） ──
  // 資料另存一份，不進 secs／forms：summary（一鍵核定、張數合計）與 doAct 都拿不到這些單；面板用 scope 'peek'，沒有任何動作
  let peekData = null;           // null＝還沒讀到或讀不到
  let peekCapped = false;
  let peekError = '';
  let peekSeq = 0;
  let settled = false;           // 自己的清單回過一次了（成功或失敗）：之前不畫這一區，免得把自己的單也列進來
  const peers = () => (peekData ? peekData.filter((f) => !forms.has(f.id)) : []);   // forms＝自己清單上的單，那些不重複列
  const shownPeers = () => peers().filter((f) => matches(f));
  const formOf = (id) => forms.get(id) || (peekData || []).find((f) => f.id === id);
  /** 打字搜尋時補讀那一區的事由：跟自己清單分開排、分開算進度，自己清單沒讀好也不靠它 */
  function seekPeek() {
    if (!cfg.peek || !settled) return;
    const want = state.q ? peers().filter((f) => inScope(f) && !f.body && (peekSought.has(f.id) || !triedReason(f))) : [];
    const ids = new Set(want.map((f) => f.id));
    peekSought.forEach((id) => { if (!ids.has(id)) { peekSought.delete(id); dropReason(id); } });
    want.forEach((f) => { peekSought.add(f.id); if (!triedReason(f)) enqueue(f); });
    pump();
  }
  function peekNote() {
    const left = state.q ? peers().filter((f) => inScope(f) && !f.body && !gotReason(f)) : [];
    if (!left.length) return '';
    const waiting = left.filter((f) => !triedReason(f)).length;
    const text = waiting ? `事由讀取中（${peekSought.size - waiting}／${peekSought.size}），搜尋結果稍後更新` : `部分單據的事由還沒讀到（${left.length} 張），搜尋結果可能不完整`;
    return `<p class="apl-cap" data-role="apv-peek-q-note">${text}</p>`;
  }
  function drawPeek() {
    if (!cfg.peek) return;
    const p = cfg.peek;
    const wait = !peekError && (!peekData || !settled);
    const list = wait || peekError ? [] : shownPeers();
    const now = Date.now();
    const head = `<div class="apl-sec apl-peek-hd"><span>${esc(p.title)}</span><small>${esc(p.note)}</small>${wait || peekError ? '' : `<small data-role="apv-peek-count">${list.length} 張</small>`}</div>`;
    let body;
    if (peekError) body = `<div class="apl-none apl-peek-err" data-role="apv-peek-error">讀不到${esc(p.title)}：${esc(peekError)}<br><button type="button" class="btn btn-secondary" data-role="apv-peek-retry">重試</button></div>`;
    else if (wait) body = '<p class="text-muted apl-none">讀取中…</p>';
    else if (list.length) body = `<div class="apl-hd"><span>種類</span><span>事由</span><span class="r">金額</span><span>送出</span></div>${list.map((f) => rowHtml(f, 'peek', esc, ctx.fmt, { now, reason: reasonOf(f), notes, sel: state.sel === `f:${f.id}` })).join('')}`;
    else body = `<div class="apl-none" data-role="apv-peek-none">${esc(peers().length ? '沒有符合的單' : (peekData.length ? '除了上面列的單，沒有其他待簽的單' : p.empty))}</div>`;
    peekSlot.innerHTML = `${head}${peekCapped && !wait && !peekError ? `<p class="apl-cap" data-role="apv-peek-cap">${esc(p.cap)}</p>` : ''}${wait || peekError ? '' : peekNote()}<div class="apl-list" data-role="apv-peek-results">${body}</div>`;
  }
  /** 這一區的資料換了：自己的清單讀好了才整份重畫（下拉選項要跟著變）；還在重讀時只畫這一區，不可拿上一批去算摘要與一鍵核定 */
  function redrawPeek() {
    if (ready) { seekReasons(); seekPeek(); refreshList(); } else { seekPeek(); drawPeek(); observeRows(); }
  }
  async function loadPeek() {
    if (!cfg.peek) return;
    const my = ++peekSeq;
    // 重讀前先拿掉原本在自己清單上的單：剛核掉的那張不可用舊資料跑到這一區
    if (peekData) peekData = peekData.filter((f) => !forms.has(f.id));
    if (peekError || !peekData) { peekError = ''; drawPeek(); }
    let r;
    try { r = await cfg.peek.load(); } catch (e) { r = null; }
    if (!alive || my !== peekSeq) return;
    // 先逐張試畫：有一張畫不出來（例 candidates 不是陣列）就整批當讀取失敗，壞資料進不了下拉、種類籤、搜尋與面板，不會拖垮自己的清單
    if (r && r.ok) {
      try { r.forms.forEach((f) => `${f.rev}` + rowHtml(f, 'peek', esc, ctx.fmt, { reason: reasonOf(f), notes })); } catch (e) { r = { ok: false, error: '資料格式不對' }; }
    }
    const good = !!(r && r.ok);
    // 讀失敗：排隊中的事由一併拿掉記號，重試讀到後才會再讀
    if (!good) peekQ.splice(0).forEach((id) => { const f = formOf(id); if (f) hydrateSeen.delete(`${id}#${f.rev}`); });
    peekData = good ? r.forms : null;
    peekCapped = good && !!r.capped;
    peekError = good ? '' : errText(r);
    if (state.sel.indexOf('f:') === 0 && !formOf(state.sel.slice(2))) closePanel();   // 面板上那張已經不在兩區裡
    redrawPeek();
  }

  /** 沒有任何單（含月底彙整清單）而且不是全部單據 → 整頁只放一張空狀態卡 */
  function relayout() {
    const empty = !cfg.table && !cfg.peek && loaded && !extraInfo.busy && !state.status && allForms().length === 0 && extraInfo.n === 0;   // 選了狀態標籤的 0 張要留著工具列與標籤
    rootEl.setAttribute('data-empty', empty ? '1' : '0');
    if (empty && state.sel) closePanel();
  }

  // ── 事由：列捲進畫面才背景讀 apvGet（列表資料沒有 body；讀取只用來顯示，不改任何資料） ──
  // 背景補讀有上限也會取消：同時最多 3 個在讀；排隊的只有「現在在畫面附近的列」，列捲出畫面（dropReason）、被篩掉或重畫（pruneQueue）就從佇列拿掉，
  // 之後捲回來會再排；離開頁面（unmount）整個清空。每張單每個版次最多讀成功一次。
  function dropReason(id) {
    const list = peekQ.indexOf(id) !== -1 ? peekQ : hydrateQ;
    const i = list.indexOf(id);
    if (i === -1 || pinned.has(id) || sought.has(id) || peekSought.has(id)) return;   // 匯出在等、或搜尋要用：捲出畫面、被篩掉都不拿掉
    list.splice(i, 1);
    const f = formOf(id);
    if (f) hydrateSeen.delete(`${id}#${f.rev}`);
  }
  function pruneQueue() {
    const present = new Set(Array.from(el.querySelectorAll('[data-role="apv-card"]')).map((n) => n.getAttribute('data-id')));
    hydrateQ.concat(peekQ).forEach((id) => { if (!present.has(id)) dropReason(id); });
  }
  function wantReason(id) {
    const f = formOf(id);
    if (!f || hydrateSeen.has(`${id}#${f.rev}`)) return;
    const r = reasons.get(id);
    if (r && r.rev === f.rev) return;
    hydrateSeen.add(`${id}#${f.rev}`);
    queueOf(id).push(id);
    pump();
  }
  function pump() {
    while (alive && hydrateRun < HYDRATE_PARALLEL && hydrateQ.length) read(hydrateQ.shift(), false);
    // 只能看的那一區排後面：自己的都讀完才開始，而且用另外的名額，之後自己有要讀的不用等它
    while (alive && peekRun < PEEK_PARALLEL && peekQ.length && !hydrateQ.length && !hydrateRun) read(peekQ.shift(), true);
  }
  function read(id, peek) {
    if (peek) peekRun++; else hydrateRun++;
    inflight.add(id);
    const at = formOf(id);   // 開始讀時的那一版
    fetchReason(id).catch(() => { if (at) setReason(at, id, true); }).catch(() => {}).then(() => {   // 讀的程式自己出錯：當讀不到，不可卡在「讀取中」
      if (peek) peekRun--; else hydrateRun--;
      inflight.delete(id);
      const cb = pinned.get(id);
      if (cb) cb();
      const f = formOf(id);
      if (f && at && f.rev !== at.rev && (sought.has(id) || peekSought.has(id)) && !triedReason(f)) enqueue(f);   // 讀的途中清單重讀、版次變了：新版次再讀一次（同版次不重排）
      pump();
    });
  }
  async function fetchReason(id) {
    const f = formOf(id);
    if (!f) return;
    let r = null;
    try { r = await ctx.api.call('approvals', 'apvGet', { id }); } catch (e) { r = null; }
    if (!alive) return;
    const text = r && r.ok && r.data && r.data.form ? reasonText(f, r.data.form.body) : '';
    if (r && r.ok && r.data) learnNote(f, r.data);
    setReason(f, text || f.id, !(r && r.ok && r.data && r.data.form));   // 讀不到或沒填事由：退而顯示單號
  }
  /** 退回的單：列表資料（apvList）沒帶退回原因，從 apvGet 的處理紀錄補（同面板的算法：最後一筆有備註的退回／已處理） */
  function learnNote(f, data) {
    if (!f || f.status !== 'rejected' || noteLearned(f)) return;
    const ev = ((data && data.events) || []).filter((e) => e && (e.action === 'reject' || e.action === 'handle') && e.note).pop();
    if (!ev) return;
    notes.set(f.id, { note: String(ev.note), by: (ev.actor && ev.actor.name) || '' });
    patchNote(f.id);
  }
  const noteLearned = (f) => !!(f.reject_note && (typeof f.reject_note === 'string' || f.reject_note.note)) || notes.has(f.id);
  /** 列已經畫好時把退回原因補上去（不整份重畫）：我的單列在 .apl-c-main、全部單據表格列在事由那格 */
  function patchNote(id) {
    const row = rowNode(id);
    const f = forms.get(id);
    if (!row || !f || row.querySelector('[data-role="reject-note"]')) return;
    const tmp = document.createElement('div');
    tmp.innerHTML = rejectNoteHtml(f, esc, notes);
    const main = row.querySelector('.apl-c-main') || row.querySelector('.c-re');
    if (main && tmp.firstChild) main.insertBefore(tmp.firstChild, main.querySelector('.apl-tags'));
  }
  function setReason(f, text, miss) {
    reasons.set(f.id, { rev: f.rev, text, miss });
    const node = rowNode(f.id) && rowNode(f.id).querySelector('[data-role="apv-reason"]');
    if (node) { node.textContent = text; node.classList.remove('is-wait'); }
    if (state.q && ready) refreshList();   // 搜尋中：新讀到的事由可能讓這張符合；清單沒讀成功時只進快取，不可蓋掉錯誤畫面
    else if (state.q && cfg.peek && !forms.has(f.id)) { drawPeek(); observeRows(); }
  }
  function refreshList() { drawBar(); drawList(); }
  function observeRows() {
    if (io) { io.disconnect(); io = null; }
    pruneQueue();
    const rows = Array.from(el.querySelectorAll('[data-role="apv-card"]'));
    if (typeof IntersectionObserver === 'function') {
      io = new IntersectionObserver((ents) => {
        ents.forEach((e) => { const id = e.target.getAttribute('data-id'); if (e.isIntersecting) wantReason(id); else dropReason(id); });
      }, { rootMargin: '200px 0px' });
      rows.forEach((r) => io.observe(r));
    } else {
      rows.slice(0, HYDRATE_FALLBACK).forEach((r) => wantReason(r.getAttribute('data-id')));
    }
  }

  // ── 載入 ──
  function reload() {
    const p = fetchList().finally(() => { if (loading === p) loading = null; });
    loading = p;
    loadPeek();   // 這一區一起重讀；不等它
    return p;
  }
  async function fetchList() {
    if (!loaded) listCard.innerHTML = '<p class="text-muted apl-none">讀取中…</p>';
    ready = false;
    redrawn();   // 重讀失敗也要清
    let res;
    let baseRes = null;
    // 狀態標籤的數字要用沒篩狀態的清單算：選了狀態時先讀一份沒篩的、再讀篩過的（篩過的這次請求與改版前選狀態下拉完全相同）
    if (cfg.statusTags && state.status) { try { baseRes = await cfg.load(''); } catch (e) { baseRes = null; } }
    try { res = await cfg.load(state.status); } catch (e) { res = { ok: false, error: '讀取失敗' }; }
    if (!alive) return;
    settled = true;
    if (!res || !res.ok) {
      ready = false;   // 重讀重疊時，先回來的那次可能已經設成 true
      if (cfg.top) topSlot.hidden = true;   // 清單讀不到：不要留著上一批的彙整數字
      listCard.innerHTML = `<div class="apl-none" data-role="apv-error">${esc(res && res.message ? res.message : errText(res))}</div>`;
      seekPeek();
      drawPeek();   // 自己的清單讀不到，只能看的那一區照樣畫
      observeRows();
      return;
    }
    forms = new Map();
    secs = (res.sections || []).map((s) => ({ title: s.title, forms: s.forms || [] }));
    secs.emptyText = res.empty;
    secs.forEach((s) => s.forms.forEach((f) => { forms.set(f.id, f); }));
    // 重讀後面板那張換了區（自己的 ↔ 只能看的那一區）：關掉；closePanel 會換 panelToken，途中的 apvGet 回來不再畫
    if (cfg.peek && state.sel.indexOf('f:') === 0 && panelPeek === forms.has(state.sel.slice(2))) closePanel();
    const baseSecs = baseRes && baseRes.ok ? baseRes.sections || [] : (state.status ? [] : secs);
    statusBase = baseSecs.reduce((a, s) => a.concat(s.forms || []), []);
    loaded = true;
    ready = true;
    refreshAll();
    if (cfg.after) cfg.after(listCard, secs, forms.size, host);
  }

  // ── 面板 ──
  function setSel(key, id) {
    state.sel = key;
    rootEl.setAttribute('data-panel', key ? '1' : '0');
    panel.setAttribute('data-open', key ? '1' : '0');
    if (id) panel.setAttribute('data-id', id); else panel.removeAttribute('data-id');
    el.querySelectorAll('[data-key]').forEach((n) => n.classList.toggle('is-sel', !!key && n.getAttribute('data-key') === key));
    syncDocListeners();
  }
  function closePanel() {
    panelToken++;
    owner = null;
    panel.innerHTML = '';
    setSel('', '');
  }
  async function openForm(id) {
    const f = formOf(id);
    if (!f) return;
    const own = forms.has(id);
    const sc = own ? scope : 'peek';   // 只能看的那一區：面板沒有任何動作
    panelPeek = !own;
    owner = null;
    const token = ++panelToken;
    setSel(`f:${id}`, id);
    const list = own ? shownForms() : shownPeers();
    const idx = list.findIndex((x) => x.id === id);
    const o = { now: Date.now(), notes, reason: reasonOf(f), nav: idx >= 0 ? { i: idx + 1, n: list.length } : null };
    panel.innerHTML = panelHtml(f, null, sc, esc, ctx.fmt, o);
    focusPanel();
    let r;
    try { r = await ctx.api.call('approvals', 'apvGet', { id }); } catch (e) { r = null; }
    if (!alive || token !== panelToken) return;
    if (!r || !r.ok || !r.data) {
      const ld = q('[data-role="detail-loading"]');
      if (ld) ld.textContent = '讀不到明細';
      ctx.ui.toast(errText(r), 'danger');
      return;
    }
    if (r.data.form && r.data.form.type === 'travel') await loadStationNames(ctx);   // 差旅單只存站代碼：先補站名（讀不到就顯示代碼）
    if (!alive || token !== panelToken) return;
    const text = reasonText(f, r.data.form && r.data.form.body);
    if (text) { o.reason = text; setReason(f, text); }
    learnNote(f, r.data);
    panel.innerHTML = panelHtml(f, r.data, sc, esc, ctx.fmt, o);
    hydrateImages(panel);
    fitPanel();
  }
  function focusPanel() { if (panel.focus) { try { panel.focus({ preventScroll: true }); } catch (e) { /* 舊瀏覽器沒有選項 */ } } fitPanel(); }
  function step(d) {
    const list = panelPeek && state.sel.indexOf('f:') === 0 ? shownPeers() : shownForms();
    const idx = list.findIndex((x) => `f:${x.id}` === state.sel);
    const nx = list[idx + d];
    if (nx) openForm(nx.id);
  }

  // 寬桌機（≥1340px）面板跟清單並排：高度只准用到視窗底，內容自己捲（最後一顆按鈕永遠看得到）
  function fitPanel() {
    if (!alive || !state.sel || typeof window === 'undefined' || !window.matchMedia) return;
    if (!window.matchMedia('(min-width: 1340px)').matches) { panel.style.maxHeight = ''; panel.style.top = ''; return; }
    const nav = document.querySelector('[data-role="view-nav"]');
    const stick = (nav && nav.offsetHeight ? nav.offsetHeight : 0) + 12;
    panel.style.top = `${stick}px`;
    const top = Math.max(panel.getBoundingClientRect().top, stick);
    panel.style.maxHeight = `${Math.max(240, Math.floor(window.innerHeight - top - 12))}px`;
  }
  const onEsc = (e) => {
    if (e.key !== 'Escape') return;
    if (document.querySelector('.dialog-overlay')) return;   // 對話框開著：Esc 歸對話框
    if (menuEl) { closeMenu(); return; }
    if (state.sel) closePanel();
  };
  let docOn = false;
  function syncDocListeners() {
    if (typeof document === 'undefined' || !document.addEventListener) return;
    if (state.sel && !docOn) {
      docOn = true;
      document.addEventListener('keydown', onEsc);
      window.addEventListener('scroll', fitPanel, { passive: true });
      window.addEventListener('resize', fitPanel);
    } else if (!state.sel && docOn) dropDocListeners();
    if (state.sel) fitPanel();
  }
  function dropDocListeners() {
    if (!docOn) return;
    docOn = false;
    document.removeEventListener('keydown', onEsc);
    window.removeEventListener('scroll', fitPanel);
    window.removeEventListener('resize', fitPanel);
  }

  // ── 「⋯」選單（全部單據：改派、作廢；作廢仍要先填原因、確認） ──
  function closeMenu() {
    if (menuEl && menuEl.parentNode) menuEl.parentNode.removeChild(menuEl);
    menuEl = null;
    if (dropMenu) { dropMenu(); dropMenu = null; }
  }
  function openMenu(btn) {
    const row = btn.closest('[data-role="apv-card"]');
    const f = row && forms.get(row.getAttribute('data-id'));
    const wasOpen = !!menuEl && !!f && menuEl.getAttribute('data-id') === f.id;
    closeMenu();
    if (!f || wasOpen) return;
    const acts = visibleActions(f, 'all');
    if (!acts.length) return;
    menuEl = document.createElement('div');
    menuEl.className = 'apl-menu';
    menuEl.setAttribute('data-role', 'apv-menu');
    menuEl.setAttribute('data-id', f.id);
    menuEl.innerHTML = acts.map((a) => `<button type="button" class="${a.variant === 'btn-danger' ? 'apl-b-danger' : ''}" data-act="${a.act}">${esc(a.label)}</button>`).join('');
    rootEl.appendChild(menuEl);
    placeMenu(btn, menuEl);
    // 選單固定在視窗座標：頁面捲動或視窗換大小後，重新量按鈕位置再放一次（選單自己在捲不算）
    const onMove = (e) => {
      if (!menuEl) return;
      if (e && e.target && e.target.nodeType === 1 && menuEl.contains(e.target)) return;
      // keepAlive：切到別的模組時容器只是被藏起來，按鈕已不在畫面上就把選單關掉（同時拆掉這兩個監聽）
      if (!btn.isConnected || btn.offsetParent === null) { closeMenu(); return; }
      placeMenu(btn, menuEl);
    };
    window.addEventListener('scroll', onMove, true);
    window.addEventListener('resize', onMove);
    const onDoc = (e) => { if (menuEl && !menuEl.contains(e.target)) closeMenu(); };
    const onMenuKey = (e) => { if (e.key === 'Escape' && !document.querySelector('.dialog-overlay')) closeMenu(); };   // 沒開面板時 Esc 也要能關選單
    setTimeout(() => { if (menuEl) document.addEventListener('click', onDoc); }, 0);
    document.addEventListener('keydown', onMenuKey);
    dropMenu = () => { document.removeEventListener('click', onDoc); document.removeEventListener('keydown', onMenuKey); window.removeEventListener('scroll', onMove, true); window.removeEventListener('resize', onMove); };
  }

  // ── 動作（核准、退回、已處理…）：請求與確認步驟全在 actions.js 的 runAction，這裡只轉交 ──
  async function doAct(btn, id) {
    const form = forms.get(id);
    if (!form || btn.disabled) return;
    const act = btn.getAttribute('data-act');
    btn.disabled = true;
    try {
      const changed = await runAction(ctx, form, act);
      if (changed) {
        const again = alive ? reload() : null;
        refreshBadges(ctx);   // 清單重讀先送出去再重算數字，清單不會被併批拖住
        await again;
        if (alive && state.sel === `f:${id}`) { if (forms.has(id)) openForm(id); else closePanel(); }
      }
    } finally { btn.disabled = false; }
  }

  async function onClick(e) {
    const t = e.target;
    if (!t || !t.closest) return;
    const img = t.closest('img[data-file]');
    if (img) { showBig(ctx, img.getAttribute('src')); return; }
    if (t.closest('[data-role="panel-close"]')) { closePanel(); return; }
    if (t.closest('[data-role="panel-prev"]')) { step(-1); return; }
    if (t.closest('[data-role="panel-next"]')) { step(1); return; }
    if (t.closest('[data-role="apv-peek-retry"]')) { loadPeek(); return; }
    const chip = t.closest('[data-s]');
    if (chip) { state.status = chip.getAttribute('data-s'); closePanel(); reload(); return; }
    const tchip = t.closest('[data-t]');
    if (tchip) { state.type = tchip.getAttribute('data-t'); refreshAll(); return; }
    if (owner && owner.onClick && panel.contains(t)) { await owner.onClick(e); return; }
    const btn = t.closest('[data-act]');
    if (btn) {
      const act = btn.getAttribute('data-act');
      if (act === 'go-submit') { ctx.nav('submit'); return; }
      if (act === 'menu') { openMenu(btn); return; }
      const holder = btn.closest('[data-id]');
      if (!holder) return;
      const id = holder.getAttribute('data-id');
      if (holder === menuEl) closeMenu();
      await doAct(btn, id);
      return;
    }
    const row = t.closest('[data-role="apv-card"]');
    if (row) { closeMenu(); openForm(row.getAttribute('data-id')); }
  }
  const onKey = (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const tr = e.target;
    if (tr && tr.getAttribute && (tr.getAttribute('data-role') === 'apv-card' || tr.getAttribute('data-role') === 'apv-monthly-card')) { e.preventDefault(); tr.click(); }
  };
  rootEl.addEventListener('click', onClick);
  rootEl.addEventListener('keydown', onKey);

  // ── 工具列 ──
  q('#apl-q').addEventListener('input', (e) => { state.q = e.target.value.trim(); refreshAll(); });
  const tsel = q('#apl-type');
  if (tsel) tsel.addEventListener('change', (e) => { state.type = e.target.value; refreshAll(); });
  const usel = q('#apl-unit');
  if (usel) usel.addEventListener('change', (e) => { state.unit = e.target.value; refreshAll(); });
  const msel = cfg.monthOf ? q('#apl-month') : null;
  if (msel) msel.addEventListener('change', (e) => { state.month = e.target.value; refreshAll(); });
  if (cfg.bar) {
    // unsure＝有搜尋字時事由還沒讀到的單（匯出前要等它讀齊）；missNote＝試過仍讀不到時，檔案裡要註明的那一句
    const missNote = () => { const n = unsure().length; return n ? `有 ${n} 張事由讀不到，搜尋結果可能不完整` : ''; };
    cfg.bar.bind(el.querySelector('[data-role="apv-toolbar"]'), reload, { ready: () => ready, shown: shownForms, loaded: allForms, filters: () => Object.assign({}, state), unsure, missNote, loadReasons, printReason: (f) => (gotReason(f) ? reasonOf(f) : '') });
  }

  // ── 給 monthly.js 這類掛進來的清單用 ──
  const host = {
    /** 開面板：o＝{render(panelEl, stillCurrent), onClick(e)}；key 標示是哪一列（列上要有 data-key） */
    open(key, o) {
      owner = o;
      const token = ++panelToken;
      setSel(key, '');
      o.render(panel, () => alive && token === panelToken && state.sel === key);
      focusPanel();
    },
    close() { closePanel(); },
    /** 掛進來的清單目前有幾張、還在不在讀（空狀態判斷用） */
    setExtra(n, busy) {
      extraInfo.n = n || 0;
      extraInfo.busy = !!busy;
      if (extraSlot) extraSlot.hidden = !(extraSlot.innerHTML || '').trim();
      relayout();
    },
    busy(b) { extraInfo.busy = !!b; relayout(); },
    /** mine.js 補退回原因（列表沒帶時） */
    setNote(id, n) {
      notes.set(id, n);
      patchNote(id);
    },
    esc
  };
  const extra = cfg.extra ? cfg.extra(extraSlot, () => reload(), host) : null;

  reload();
  return () => {
    alive = false;
    hydrateQ.length = 0;
    peekQ.length = 0;
    Array.from(pinned.values()).forEach((cb) => cb());   // 有匯出在等：讓它結束（alive＝false，不出檔）
    closeMenu();
    dropDocListeners();
    if (io) { io.disconnect(); io = null; }
    rootEl.removeEventListener('click', onClick);
    rootEl.removeEventListener('keydown', onKey);
    if (extra && extra.unmount) extra.unmount();
  };
}
