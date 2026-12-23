/**
 * modules/inspection/lib.js — 營運巡檢共用：樣式、草稿、照片上傳／讀取、錯誤訊息
 *
 * 照片：沿用表單簽核的照片庫（<平台主機>/platform/svc/apv-file-put|get，kind receipt，JPEG ≤180KB），
 *   壓縮做法照 modules/approvals/photo.js（模組之間不互相 import，所以複製一份；兩份行為一致）。
 *   上傳拿到檔號，送出巡檢時後端把檔號綁到這筆巡檢；之後誰看得到這筆巡檢、誰就看得到照片。
 * 試跑模式 ?dryrun=1：照片不上傳（回假檔號 F-DRYRUN-…），送出由平台攔下。
 * 草稿：localStorage `dzy.u.<user id>.insp_draft`（只認本人，規矩同稽核草稿）；照片只存檔號。
 */
'use strict';

import { BACKENDS } from '../../platform/config.js';
import { routeUrl } from '../../platform/route.js';
import { getToken } from '../../platform/auth.js';

export const STYLE = `
.ip-wrap{display:flex;flex-direction:column;gap:14px;max-width:900px}
.ip-note{color:var(--muted);font-size:calc(14px*var(--fz));line-height:1.6}
.ip-row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
.ip-grid2{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.ip-tabs{display:flex;gap:6px;flex-wrap:wrap;position:sticky;top:0;z-index:2;background:var(--bg);padding:6px 0}
/* 手機：上面有殼的頁名列＋分頁列黏著（2026-12-23），評分分類列接在它們下面 */
@media (max-width:860px){.ip-tabs{top:calc(var(--m-bar-h,0px) + var(--m-nav-h,0px))}}
.ip-tab{border:1px solid var(--line);background:var(--card);border-radius:999px;padding:6px 14px;font-size:calc(15px*var(--fz));cursor:pointer}
.ip-tab.on{background:var(--ink);color:var(--card);border-color:var(--ink)}
.ip-tab .n{font-size:calc(12px*var(--fz));margin-left:4px;color:var(--danger)}
.ip-tab.on .n{color:inherit}
.ip-score{display:flex;gap:10px;flex-wrap:wrap}
.ip-score>div{flex:1;min-width:120px;border:1px solid var(--line);border-radius:var(--radius);background:var(--card);padding:10px 12px}
.ip-score b{display:block;font-size:calc(24px*var(--fz));font-variant-numeric:tabular-nums}
.ip-score small{color:var(--muted)}
.ip-cat{font-weight:700;margin:6px 0 2px}
.ip-item{border:1px solid var(--line);border-radius:var(--radius);background:var(--card);padding:10px 12px;display:flex;flex-direction:column;gap:8px}
.ip-item.bad{border-color:var(--danger)}
.ip-text{white-space:pre-wrap;line-height:1.55}
.ip-pts{display:flex;gap:6px;flex-wrap:wrap}
.ip-pt{min-width:42px;height:40px;border:1px solid var(--line);border-radius:8px;background:var(--card);font-size:calc(17px*var(--fz));cursor:pointer;font-variant-numeric:tabular-nums}
.ip-pt.on{background:var(--ink);color:var(--card);border-color:var(--ink)}
.ip-pt.on.low{background:var(--danger);border-color:var(--danger)}
.ip-ev{display:flex;flex-direction:column;gap:6px}
.ip-ev textarea,.ip-ev input[type=text]{width:100%;box-sizing:border-box}
.ip-photos{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.ip-thumb{position:relative;width:72px;height:72px;border-radius:8px;overflow:hidden;border:1px solid var(--line);background:var(--bg)}
.ip-thumb img{width:100%;height:100%;object-fit:cover;display:block}
.ip-thumb .x{position:absolute;top:2px;right:2px;width:22px;height:22px;border-radius:50%;border:0;background:rgba(0,0,0,.6);color:#fff;cursor:pointer;line-height:calc(22px*var(--fz));padding:0}
.ip-thumb.busy{display:flex;align-items:center;justify-content:center;font-size:calc(12px*var(--fz));color:var(--muted)}
.ip-bigphotos{display:flex;gap:8px;flex-wrap:wrap}
.ip-bigphotos img{width:160px;height:120px;object-fit:cover;border-radius:8px;border:1px solid var(--line)}
.ip-table td.num,.ip-table th.num{text-align:right;font-variant-numeric:tabular-nums}
.ip-grade{display:inline-block;min-width:1.6em;text-align:center;font-weight:700;border-radius:6px;padding:0 6px;background:var(--bg)}
.ip-grade.g-A,.ip-grade.g-B{color:var(--ok)}
.ip-grade.g-D,.ip-grade.g-E,.ip-grade.g-未達{color:var(--danger)}
.ip-def{border-left:3px solid var(--danger);padding:6px 10px;display:flex;flex-direction:column;gap:4px}
.ip-def small{color:var(--muted)}
.ip-sticky{position:sticky;bottom:0;background:var(--bg);padding:10px 0;border-top:1px solid var(--line);display:flex;gap:10px;flex-wrap:wrap;align-items:center;justify-content:space-between}
@media (max-width:640px){.ip-grid2{grid-template-columns:1fr}.ip-pt{min-width:38px}}
/* 手機（2026-12-23）：殼的底部四格是固定列，原本 bottom:0 的存檔列被它蓋住按不到。改停在四格上面
   （--ip-nav＝trackBottomNav 量到的四格實高，已含安全區）；z-index 要高過評分分類列（2），矮螢幕捲到頂才不會被它壓住。
   提示訊息讓到存檔列上面（84px＝頁面底部留白，存檔列捲到底時停在那；--ip-save-h＝fill.js 量到的存檔列高）。
   可視高度很矮（鍵盤彈出、小手機橫拿）：存檔列與分類列都不黏，不然整個畫面被固定列佔滿、備註欄看不到。 */
@media (max-width:860px){
  .ip-sticky{z-index:3;bottom:var(--ip-nav, calc(var(--bottom-nav-h, 56px) + 9px + env(safe-area-inset-bottom, 0px)))}
  body:has([data-keep="inspection"]:not([hidden]) .ip-sticky) .toast-stack{bottom:calc(84px + env(safe-area-inset-bottom, 0px) + var(--ip-save-h, 104px) + 8px)}
}
@media (max-width:860px) and (max-height:500px){
  .ip-sticky,.ip-tabs{position:static}
}
`;

// ── 2026-12-22 改外觀（只改畫面）：巡檢紀錄、題目設定、新增巡檢頂部的樣式 ─────────────
// 沿用同仁名單、稽核、表單簽核已上線的做法（工具列一排、白底圓角卡、右側 360px 面板、「⋯」選單、手機固定底列）；
// 模組之間不互相 import，所以樣式在這裡自己寫一份，class 一律 ipx-／ipl-／ipb-／ipf- 前綴，字級＝設計 px × var(--fz)，顏色走 tokens。
const H = 'var(--hairline, var(--line))';

/** 三個畫面共用：下拉、月份、「⋯」選單、白底卡、寬版容器 */
export const STYLE_COMMON = `
.ip-wrap.ipx-wide{max-width:none;min-width:0}
.ipx-root{display:flex;flex-direction:column;gap:12px;min-width:0}
.ipx-root *{box-sizing:border-box}
.ipx-bar{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.ipx-sp{flex:1 1 0;min-width:0}
.ipx-selw{position:relative;display:inline-flex;min-width:0;max-width:100%}
.ipx-selw::after{content:"";position:absolute;right:13px;top:50%;width:7px;height:7px;border:solid var(--muted);border-width:0 1.5px 1.5px 0;transform:translateY(-70%) rotate(45deg);pointer-events:none}
.ipx-sel{appearance:none;-webkit-appearance:none;height:38px;max-width:100%;min-width:0;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink);font:inherit;font-size:calc(15px * var(--fz));font-weight:600;padding:0 34px 0 12px;cursor:pointer;text-overflow:ellipsis}
.ipx-month{height:38px;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink);font:inherit;font-size:calc(15px * var(--fz));font-weight:600;padding:0 10px;min-width:calc(8.4em + 44px)}
.ipx-sel:focus-visible,.ipx-month:focus-visible,.ipx-dots:focus-visible,.ipx-link:focus-visible{outline:2px solid var(--brand);outline-offset:1px}
.ipx-add{height:38px;white-space:nowrap}
.ipl-allm{height:38px;padding:0 10px;border-radius:10px}
.ipl-allm.is-on{color:var(--ink);cursor:default;text-decoration:none}
.ipx-card{background:var(--card);border-radius:14px;box-shadow:var(--shadow);overflow:hidden;min-width:0}
.ipx-link{border:0;background:none;padding:0 4px;font:inherit;font-size:calc(14px * var(--fz));font-weight:600;color:var(--brand);cursor:pointer;white-space:nowrap}
.ipx-link:hover{text-decoration:underline}
.ipx-dw{position:relative;display:inline-flex;flex:0 0 auto}
.ipx-dots{appearance:none;-webkit-appearance:none;display:grid;place-items:center;width:36px;height:36px;padding:0;border:0;border-radius:10px;background:transparent;color:var(--muted);font:inherit;font-size:calc(20px * var(--fz));line-height:1;letter-spacing:1px;cursor:pointer}
.ipx-dots:hover,.ipx-dots[aria-expanded="true"]{background:color-mix(in srgb, var(--ink) 8%, transparent);color:var(--ink)}
.ipx-menu{position:fixed;left:0;top:0;z-index:60;display:flex;flex-direction:column;min-width:150px;max-width:calc(100vw - 16px);padding:6px;border:1px solid var(--line);border-radius:12px;background:var(--card);box-shadow:var(--shadow-float);overflow-y:auto;overscroll-behavior:contain}   /* 位置一律由 placeMenu() 量按鈕與視窗後設定（固定在視窗座標，不會被卡片切掉） */
.ipx-menu[hidden]{display:none}
.ipx-mi{appearance:none;-webkit-appearance:none;height:42px;padding:0 12px;border:0;border-radius:8px;background:none;color:var(--ink);font:inherit;font-size:calc(15px * var(--fz));text-align:left;white-space:nowrap;cursor:pointer}
.ipx-mi:hover,.ipx-mi:focus-visible{background:color-mix(in srgb, var(--ink) 7%, transparent);outline:0}
.ipx-mi:disabled{color:var(--muted);opacity:.5;cursor:default;background:none}
.ipx-mi.is-danger{color:var(--danger)}
@media (max-width:860px){
  .ipx-menu{min-width:168px}
  .ipx-mi{height:46px}
  .ipx-dots{width:40px;height:40px}
}
`;

/** 巡檢紀錄 */
export const STYLE_LIST = `
.ipl-kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr))}
.ipl-kpi{padding:14px 18px;border-left:1px solid ${H};min-width:0}
.ipl-kpi:first-child{border-left:0}
.ipl-k{font-size:calc(13px * var(--fz));color:var(--muted)}
.ipl-v{font-size:calc(24px * var(--fz));font-weight:700;line-height:1.35;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.ipl-v small{font-size:calc(14px * var(--fz));font-weight:500;color:var(--muted);margin-left:4px}
.ipl-v.is-bad{color:var(--danger)}
.ipl-s{font-size:calc(12.5px * var(--fz));color:var(--muted);min-height:1.3em;overflow-wrap:anywhere}
.ipl-main{display:grid;grid-template-columns:minmax(0,1fr);gap:16px;align-items:start}
.ipl-left{min-width:0;display:flex;flex-direction:column;gap:12px}
.ipl-table{width:100%;min-width:0;table-layout:auto;border-collapse:collapse;font-variant-numeric:tabular-nums}
.ipl-table th{padding:10px 12px;text-align:left;font-size:calc(12.5px * var(--fz-tbl));font-weight:600;color:var(--muted);border-bottom:1px solid ${H};white-space:nowrap}
.ipl-table td{padding:12px;border-bottom:1px solid ${H};vertical-align:middle;overflow-wrap:anywhere}
.ipl-table th.r,.ipl-table td.r{text-align:right;white-space:nowrap}
.ipl-table tbody tr{cursor:pointer}
.ipl-table tbody tr:last-child td{border-bottom:0}
.ipl-table tbody tr:hover{background:var(--bg)}
.ipl-table tbody tr.is-sel{background:var(--brand-light);box-shadow:inset 3px 0 0 var(--brand)}
.ipl-table tbody tr:focus-visible{outline:2px solid var(--brand);outline-offset:-2px}
.ipl-table td.c-st{font-weight:700}
.ipl-table td.c-tot{font-size:calc(16px * var(--fz));font-weight:700}
.ipl-table td.c-sub{display:none}
.ipl-low{color:var(--danger)}
.ipl-g{margin-left:6px;font-size:calc(12px * var(--fz));font-weight:700}
.ipl-more{margin:0;padding:10px 16px;font-size:calc(13px * var(--fz));color:var(--muted);border-top:1px solid ${H}}
.ipl-emptyc{background:var(--card);border-radius:14px;box-shadow:var(--shadow);padding:56px 16px;display:flex;flex-direction:column;align-items:center;gap:12px;text-align:center}
.ipl-emptyc h3{margin:0;font-size:calc(20px * var(--fz));font-weight:700}
.ipl-emptyc p{margin:0 0 6px;font-size:calc(15px * var(--fz));color:var(--muted);max-width:34em}
.ipl-load{padding:28px 16px;text-align:center;color:var(--muted)}

/* ---- 右邊面板（360px） ---- */
.ipl-panel{display:none;background:var(--card);border-radius:14px;box-shadow:var(--shadow);overflow:hidden;min-width:0;outline:0}
.ipl-panel[data-open="1"]{display:flex;flex-direction:column}
.ipl-ph{position:relative;padding:16px 20px 12px;flex:0 0 auto;border-bottom:1px solid ${H}}
.ipl-pm{font-size:calc(13.5px * var(--fz));color:var(--muted);padding-right:34px;overflow-wrap:anywhere}
.ipl-pn{font-size:calc(18px * var(--fz));font-weight:700;margin-top:2px;overflow-wrap:anywhere}
.ipl-big{font-size:calc(30px * var(--fz));font-weight:700;margin-top:6px;font-variant-numeric:tabular-nums}
.ipl-big small{font-size:calc(14px * var(--fz));font-weight:600;margin-left:6px}
.ipl-ps{font-size:calc(13px * var(--fz));color:var(--muted)}
.ipl-x{position:absolute;right:12px;top:10px;width:34px;height:34px;border:0;border-radius:8px;background:none;color:var(--muted);font-size:calc(17px * var(--fz));cursor:pointer}
.ipl-x:hover{background:${H}}
.ipl-back{display:none}
.ipl-pscroll{flex:1 1 auto;min-height:0;overflow-y:auto;padding:12px 20px}
.ipl-gt{font-size:calc(13px * var(--fz));color:var(--muted);font-weight:600;margin-bottom:6px}
.ipl-def{padding:9px 0;border-top:1px solid ${H}}
.ipl-def:first-of-type{border-top:0}
.ipl-dt{font-size:calc(15px * var(--fz));font-weight:600;overflow-wrap:anywhere}
.ipl-dd{font-size:calc(13px * var(--fz));color:var(--muted);overflow-wrap:anywhere}
.ipl-dr{font-size:calc(13px * var(--fz));margin-top:2px;overflow-wrap:anywhere}
.ipl-foot{flex:0 0 auto;display:flex;align-items:center;gap:10px;padding:12px 20px;border-top:1px solid ${H};background:var(--card)}
.ipl-b-main{flex:1 1 0;white-space:nowrap}

@media (min-width: 1340px){
  .ipl-root[data-panel="1"] .ipl-main{grid-template-columns:minmax(0,1fr) 360px}
  .ipl-panel{position:sticky;top:12px;max-height:calc(100vh - 24px)}
}
@media (min-width: 861px) and (max-width: 1339px){
  .ipl-panel[data-open="1"]{position:fixed;top:0;right:0;bottom:0;width:360px;max-width:100vw;z-index:calc(var(--z-dialog, 100) - 5);border-radius:0;box-shadow:var(--shadow-float)}
}
@media (max-width:860px){
  .ipl-bar .ipx-selw{flex:1 1 100%}
  .ipl-bar .ipx-sel{width:100%;font-size:calc(16px * var(--fz))}
  .ipl-bar .ipx-month{flex:1 1 calc(8.4em + 44px);font-size:calc(16px * var(--fz))}   /* 窄螢幕寬度不夠就換行，不再把月份字截斷 */
  .ipl-bar .ipl-allm{flex:0 0 auto}
  .ipl-bar .ipl-sp{display:none}
  .ipl-bar .ipx-add{flex:1 1 100%}
  .ipl-kpis{grid-template-columns:repeat(2,minmax(0,1fr))}   /* 手機 2×2 四格都顯示 */
  .ipl-kpi{padding:12px}
  .ipl-kpi:nth-child(odd){border-left:0}
  .ipl-kpi:nth-child(n+3){border-top:1px solid ${H}}
  .ipl-v{font-size:calc(20px * var(--fz))}
  .ipl-table thead{display:none}
  .ipl-table,.ipl-table tbody{display:block}
  .ipl-table tbody tr{display:grid;grid-template-columns:minmax(0,1fr) auto;grid-template-areas:"st tot" "sub sub";gap:3px 10px;padding:12px 14px;border-bottom:1px solid ${H}}
  .ipl-table tbody tr:last-child{border-bottom:0}
  .ipl-table td{display:block;padding:0;border:0;min-width:0}
  .ipl-table td.c-dt,.ipl-table td.c-who,.ipl-table td.c-s1,.ipl-table td.c-s2,.ipl-table td.c-s3,.ipl-table td.c-def{display:none}
  .ipl-table td.c-st{grid-area:st}
  .ipl-table td.c-tot{grid-area:tot}
  .ipl-table td.c-sub{display:block;grid-area:sub;font-size:calc(13px * var(--fz));color:var(--muted)}
  .ipl-panel[data-open="1"]{position:fixed;inset:0;z-index:calc(var(--z-dialog, 100) - 5);border-radius:0;box-shadow:none;background:var(--card)}
  .ipl-back{display:block;text-align:left;padding:14px 20px;margin:-16px -20px 10px;width:calc(100% + 40px);border:0;border-bottom:1px solid ${H};background:var(--card);color:var(--brand);font:inherit;font-weight:700;cursor:pointer}
  .ipl-x{display:none}
  .ipl-foot{padding:12px 16px calc(12px + env(safe-area-inset-bottom, 0px))}
  .ipl-foot .btn{min-height:44px}
}
`;

/** 題目設定 */
export const STYLE_BANK = `
.ipb-note{margin:0;font-size:calc(13px * var(--fz));color:var(--muted);line-height:1.6}
.ipb-ver{font-size:calc(13.5px * var(--fz));color:var(--muted)}
.ipb-act{display:flex;align-items:center;gap:10px;margin-left:auto}
.ipb-dirty{font-size:calc(14px * var(--fz));color:var(--muted);white-space:nowrap}
.ipb-dirty.is-on{color:var(--warn);font-weight:600}
.ipb-main{display:grid;grid-template-columns:300px minmax(0,1fr);gap:16px;align-items:start}
.ipb-left{display:flex;flex-direction:column;gap:12px;min-width:0}
.ipb-ch{padding:14px 16px 10px;font-weight:700;font-size:calc(16px * var(--fz))}
.ipb-tab{display:flex;align-items:center;gap:8px;width:100%;padding:12px 16px;border:0;border-top:1px solid ${H};background:none;color:var(--ink);font:inherit;font-size:calc(15px * var(--fz));text-align:left;cursor:pointer}
.ipb-tab:hover{background:var(--bg)}
.ipb-tab.is-on{background:var(--brand-light);box-shadow:inset 3px 0 0 var(--brand);font-weight:700}
.ipb-tab:focus-visible{outline:2px solid var(--brand);outline-offset:-2px}
.ipb-tab .n{margin-left:auto;font-size:calc(13px * var(--fz));font-weight:500;color:var(--muted);white-space:nowrap}
.ipb-tab .w{font-size:calc(12px * var(--fz));font-weight:600;color:var(--danger);white-space:nowrap}
.ipb-wt{padding:12px 16px 14px;border-top:1px solid ${H}}
.ipb-wh{font-weight:700;font-size:calc(15px * var(--fz));margin-bottom:8px;overflow-wrap:anywhere}
.ipb-wr{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:4px 0}
.ipb-wr span{min-width:0;overflow-wrap:anywhere;font-size:calc(14.5px * var(--fz))}
.ipb-pct{display:inline-flex;align-items:center;gap:4px;flex:0 0 auto;font-size:calc(14px * var(--fz));color:var(--muted)}
.ipb-pct input{width:76px;height:36px;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink);font:inherit;font-size:calc(15px * var(--fz));padding:0 10px;text-align:right}
.ipb-sum{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:8px;padding-top:10px;border-top:1px solid ${H};font-weight:700;font-size:calc(15px * var(--fz))}
.ipb-chip{display:inline-block;padding:3px 10px;border-radius:999px;background:var(--ok-light);color:var(--ok);font-size:calc(13px * var(--fz));font-weight:700;text-align:right}
.ipb-chip.is-bad{background:var(--danger-light);color:var(--danger)}
.ipb-why{margin:8px 0 0;font-size:calc(12.5px * var(--fz));line-height:1.55;color:var(--danger)}
.ipb-bn{margin:10px 0 0;font-size:calc(12.5px * var(--fz));line-height:1.55;color:var(--muted)}
.ipb-bn.is-bad{color:var(--danger)}
.ipb-rh{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:14px 16px 10px}
.ipb-rt{font-weight:700;font-size:calc(16px * var(--fz))}
.ipb-rt small{margin-left:8px;font-size:calc(13px * var(--fz));font-weight:500;color:var(--muted)}
.ipb-head{display:flex;align-items:center;gap:8px;margin-left:auto;min-width:0;font-size:calc(13px * var(--fz));color:var(--muted)}
.ipb-head input{width:260px;max-width:100%;height:34px;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink);font:inherit;font-size:calc(14px * var(--fz));padding:0 10px;min-width:0}
.ipb-cat,.ipb-cat.ip-item{display:block;gap:0;padding:0;border:0;border-top:1px solid ${H};border-radius:0;background:none}   /* 留著舊的 ip-item class（e2e 認它），樣式蓋掉 */
.ipb-cathd{display:flex;align-items:center;gap:10px;padding:8px 8px 8px 16px;background:var(--bg);min-width:0}
.ipb-cn{flex:1 1 0;min-width:0;display:flex;align-items:center;gap:8px;font-weight:700;font-size:calc(14px * var(--fz));cursor:text;border-radius:8px;padding:4px 6px;margin-left:-6px;overflow-wrap:anywhere}
.ipb-cn:hover{background:color-mix(in srgb, var(--ink) 6%, transparent)}
.ipb-cn input{flex:1 1 0;min-width:0;height:34px;border:1px solid transparent;border-radius:10px;background:transparent;color:var(--ink);font:inherit;font-size:calc(15px * var(--fz));padding:0 10px}
.ipb-cn input:hover,.ipb-cn input:focus{border-color:var(--line);background:var(--card)}
.ipb-row.is-edit .ipb-type{display:none}
.ipb-role{flex:0 0 auto;font-size:calc(12px * var(--fz));font-weight:600;padding:1px 8px;border-radius:999px;background:${H};color:var(--muted)}
.ipb-cw{flex:0 0 auto;font-size:calc(13px * var(--fz));color:var(--muted);white-space:nowrap}
.ipb-cw.is-bad{color:var(--danger);font-weight:600}
.ipb-row{display:grid;grid-template-columns:36px minmax(0,1fr) auto 40px;align-items:center;gap:8px;padding:6px 8px 6px 16px;border-top:1px solid ${H};cursor:pointer;min-width:0}
.ipb-row:hover{background:var(--bg)}
.ipb-row.is-edit{cursor:default;background:var(--bg);align-items:start;padding-top:10px;padding-bottom:12px}
.ipb-no{color:var(--muted);font-variant-numeric:tabular-nums;font-size:calc(14px * var(--fz))}
.ipb-txt{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;line-clamp:2;margin:6px 0;line-height:1.5;font-size:calc(15px * var(--fz));overflow:hidden;overflow-wrap:anywhere}   /* 最多兩行，超過才截斷；點開看全文 */
.ipb-type{font-size:calc(13.5px * var(--fz));color:var(--muted);white-space:nowrap;text-align:right}
.ipb-ed{display:flex;flex-direction:column;gap:8px;min-width:0}
.ipb-ed textarea{width:100%;min-height:76px;resize:vertical;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink);font:inherit;font-size:calc(15px * var(--fz));line-height:1.55;padding:8px 10px}
.ipb-fl{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.ipb-fl label{white-space:nowrap;display:inline-flex;align-items:center;gap:6px;font-size:calc(13.5px * var(--fz));color:var(--muted)}
.ipb-fl select,.ipb-fl input{height:36px;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink);font:inherit;font-size:calc(15px * var(--fz));padding:0 8px;min-width:0}
.ipb-fl input[type=number]{width:70px}
.ipb-empty{margin:0;padding:12px 16px;font-size:calc(14px * var(--fz));color:var(--muted)}
.ipb-adds{display:flex;gap:8px;flex-wrap:wrap;padding:12px 16px;border-top:1px solid ${H}}
.ipb-hint{margin:0;padding:10px 16px 14px;font-size:calc(13px * var(--fz));color:var(--muted)}
.ipb-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}

@media (max-width:860px){
  .ipb-root{padding-bottom:84px}
  .ipb-bar .ipx-selw{flex:1 1 100%}
  .ipb-bar .ipx-sel{width:100%;font-size:calc(16px * var(--fz))}
  .ipb-bar .ipb-ver{flex:1 1 100%}
  .ipb-act{position:fixed;left:0;right:0;bottom:var(--ip-nav, calc(var(--bottom-nav-h, 56px) + 9px + env(safe-area-inset-bottom, 0px)));z-index:25;margin:0;padding:10px 16px;border-top:1px solid var(--line);background:var(--card);box-shadow:0 -4px 14px rgba(0,0,0,.08)}
  .ipb-dirty{flex:1 1 auto;min-width:0;white-space:normal}
  .ipb-main{grid-template-columns:minmax(0,1fr);gap:12px}
  .ipb-left{display:contents}
  .ipb-tabs-card{background:none;box-shadow:none;border-radius:0;overflow:visible;order:1}
  .ipb-ch{display:none}
  .ipb-tabs{display:flex;gap:8px;overflow-x:auto;-webkit-overflow-scrolling:touch;padding-bottom:2px}
  .ipb-tab{width:auto;flex:0 0 auto;gap:6px;height:36px;padding:0 14px;border:0;border-radius:999px;background:${H};font-size:calc(14px * var(--fz));font-weight:600}
  .ipb-tab.is-on{background:var(--ink);color:var(--card);box-shadow:none}
  .ipb-tab.is-on .n{color:inherit;opacity:.8}
  .ipb-wt-card{order:2}
  .ipb-right{order:3}
  .ipb-head{flex:1 1 100%;margin-left:0}
  .ipb-head input{flex:1 1 0;width:auto}
  .ipb-row{grid-template-columns:28px minmax(0,1fr) 40px;grid-template-areas:"no body dw" ". type dw";gap:0 8px;padding-left:12px}
  .ipb-row .ipb-no{grid-area:no}
  .ipb-row .ipb-body{grid-area:body}
  .ipb-row .ipb-type{grid-area:type;text-align:left;font-size:calc(12.5px * var(--fz))}
  .ipb-row .ipx-dw{grid-area:dw}
  .ipb-row.is-edit{grid-template-areas:"no body dw"}
  .ipb-row.is-edit .ipb-type{display:none}
  .ipb-cathd{display:grid;grid-template-columns:auto minmax(0,1fr) auto;grid-template-areas:"cn cn dw" "role cw add";align-items:center;gap:2px 10px;padding-left:12px}
  .ipb-cathd>.ipb-role{grid-area:role}
  .ipb-cathd>.ipb-cn{grid-area:cn;min-width:0}
  .ipb-cathd>.ipx-dw{grid-area:dw;justify-self:end}   /* 「⋯」固定在分類標題列最右，標題再長也不會被擠到下一行 */
  .ipb-cathd>.ipb-cw{grid-area:cw;justify-self:start}
  .ipb-cathd>.ipx-link{grid-area:add;justify-self:end}
}
`;

/** 新增巡檢頂部：門市、日期、開始放同一排 */
export const STYLE_FILL = `
.ipf-start{display:flex;align-items:flex-end;gap:12px;flex-wrap:wrap}
.ipf-start label{display:flex;flex-direction:column;gap:4px;min-width:0;font-size:calc(14px * var(--fz));color:var(--muted)}
.ipf-start label.f-unit{flex:1 1 220px}
.ipf-start label.f-date{flex:0 1 190px}
.ipf-start .input{width:100%;height:40px;min-width:0}
.ipf-start .btn{height:40px;white-space:nowrap;flex:0 0 auto}
@media (max-width:640px){
  .ipf-start label.f-unit,.ipf-start label.f-date{flex:1 1 100%}
  .ipf-start .btn{flex:1 1 100%}
}
`;

const VIEW_STYLES = { list: STYLE_COMMON + STYLE_LIST, bank: STYLE_COMMON + STYLE_BANK, fill: STYLE_FILL };

export function addStyle(el, viewId) {
  const s = document.createElement('style');
  s.textContent = STYLE + (VIEW_STYLES[viewId] || '');
  el.appendChild(s);
}

/** 「⋯」選單的 HTML。items:[{text, attrs（已 esc 過的屬性字串，例：data-act="void" data-id="…"）, danger?, disabled?}]。選項一開始就在畫面結構裡（hidden），點「⋯」才展開 */
export function menuHtml(esc, label, items) {
  return `<span class="ipx-dw"><button type="button" class="ipx-dots" data-role="dots" aria-label="${esc(label)}" aria-haspopup="menu" aria-expanded="false">⋯</button>` +
    `<div class="ipx-menu" role="menu" hidden>${items.map((it) => `<button type="button" role="menuitem" class="ipx-mi${it.danger ? ' is-danger' : ''}" ${it.attrs || ''}${it.disabled ? ' disabled' : ''}>${esc(it.text)}</button>`).join('')}</div></span>`;
}

/** 讓 root 底下的「⋯」可以開關（點外面、按 Esc、再點一次都會關；靠近畫面底部時往上開）。回傳拆掉監聽的函式 */
export function trackMenus(root) {
  function closeAll(except) {
    root.querySelectorAll('.ipx-menu:not([hidden])').forEach((m) => {
      if (m === except) return;
      m.hidden = true;
      const b = m.parentNode && m.parentNode.querySelector('[data-role="dots"]');
      if (b) b.setAttribute('aria-expanded', 'false');
    });
  }
  function onDoc(e) {
    const dots = e.target.closest && e.target.closest('[data-role="dots"]');
    if (dots && root.contains(dots)) {
      const menu = dots.parentNode.querySelector('.ipx-menu');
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
  // 選單是固定在視窗座標：畫面捲動或換大小（手機網址列縮放也算）後重新量按鈕位置再放一次（選單本身在捲不算）
  function onMove(e) {
    if (e && e.target && e.target.nodeType === 1 && e.target.closest && e.target.closest('.ipx-menu')) return;
    root.querySelectorAll('.ipx-menu:not([hidden])').forEach((m) => {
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

/** 手機底部會蓋住內容的固定列（平台分頁列、題目設定的固定存檔列）：回視窗底部扣掉它們之後的可用下緣 */
function usableBottom() {
  let bottom = window.innerHeight;
  ['.m-tabs', '.ipb-act'].forEach((sel) => {
    const n = document.querySelector(sel);
    if (!n) return;
    const cs = window.getComputedStyle(n);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.position !== 'fixed') return;
    const r = n.getBoundingClientRect();
    if (r.height > 0 && r.top > window.innerHeight / 3 && r.top < bottom) bottom = r.top;
  });
  return bottom;
}

/**
 * 把展開的選單放到「整個都在可視範圍內」的位置：先量按鈕與選單的實際大小，
 * 水平：預設右緣對齊按鈕右緣（向左展開），左邊放不下就改成左緣對齊按鈕左緣（向右展開），最後再夾進視窗；
 * 垂直：預設在按鈕下方，下方（扣掉手機底部分頁列與固定存檔列）放不下就往上，兩邊都不夠就選空間大的那邊並限制高度、選單內自己捲。
 * 「⋯」在題目、分類、巡檢紀錄面板都用這一支。
 */
export function placeMenu(btn, menu) {
  const M = 8, GAP = 4;
  menu.style.maxHeight = '';
  menu.style.left = '0px'; menu.style.top = '0px';
  const vw = document.documentElement.clientWidth || window.innerWidth;
  const b = btn.getBoundingClientRect();
  const w = menu.offsetWidth;
  let h = menu.offsetHeight;
  let left = b.right - w;
  if (left < M) left = b.left;
  left = Math.max(M, Math.min(left, vw - M - w));
  const bottom = usableBottom();
  const below = bottom - M - (b.bottom + GAP);
  const above = b.top - GAP - M;
  let top;
  if (h <= below) top = b.bottom + GAP;
  else if (h <= above) top = b.top - GAP - h;
  else if (below >= above) { h = Math.max(80, below); menu.style.maxHeight = h + 'px'; top = b.bottom + GAP; }
  else { h = Math.max(80, above); menu.style.maxHeight = h + 'px'; top = b.top - GAP - h; }
  menu.style.left = Math.round(left) + 'px';
  menu.style.top = Math.round(top) + 'px';
}

/**
 * 手機固定底列要貼在平台底部分頁列（.m-tabs）上面：平台沒有給分頁列高度的變數，所以量 .m-tabs 的實際高度寫到根節點的 --ip-nav，
 * 視窗大小或分頁列高度變了就重量（做法同 modules/audit-shared/api.js auTrackBottomNav）。量不到就不設，CSS 用 --bottom-nav-h 的預設值。回傳拆掉監聽的函式。
 */
export function trackBottomNav(rootEl) {
  if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return () => {};
  if (!rootEl || !rootEl.style || typeof rootEl.style.setProperty !== 'function') return () => {};
  const tabs = document.querySelector('.m-tabs');
  function apply() {
    const rect = tabs && typeof tabs.getBoundingClientRect === 'function' ? tabs.getBoundingClientRect() : null;
    const h = (rect && rect.height) || (tabs && tabs.offsetHeight) || 0;
    if (h) rootEl.style.setProperty('--ip-nav', Math.round(h * 100) / 100 + 'px');
    else if (typeof rootEl.style.removeProperty === 'function') rootEl.style.removeProperty('--ip-nav');
  }
  apply();
  const hasWin = typeof window !== 'undefined' && window && typeof window.addEventListener === 'function';
  if (hasWin) window.addEventListener('resize', apply);
  let ro = null;
  if (tabs && typeof ResizeObserver === 'function') { ro = new ResizeObserver(apply); ro.observe(tabs); }
  return function stop() {
    if (hasWin && typeof window.removeEventListener === 'function') window.removeEventListener('resize', apply);
    if (ro) ro.disconnect();
  };
}

export function errText(r) {
  if (!r) return '連不上伺服器，請稍後再試';
  if (r.message) return r.message;
  const map = { not_inited: '營運巡檢還沒初始化，請系統管理者先按「初始化營運巡檢」', forbidden: '你沒有權限', not_found: '找不到這筆巡檢',
    busy: '系統忙碌中，請稍後再試', DRYRUN: '試跑模式：沒有真的送出' };
  return map[r.error] || map[r.code] || r.error || '發生錯誤';
}

export function gradeTag(esc, g) {
  if (!g) return '';
  return `<span class="ip-grade g-${esc(g)}">${esc(g === '未評' ? '未評' : g)}</span>`;
}
export const r1 = (n) => (n === null || n === undefined || n === '' ? '—' : String(Math.round(Number(n) * 10) / 10));

export function todayStr() {
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  return d.toISOString().slice(0, 10);
}
/** 巡檢編號 INS-<時間36進位>-<亂數>（後端 INSP_ID_RE） */
export function newId() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let s = '';
  for (let i = 0; i < 6; i++) s += chars.charAt(Math.floor(Math.random() * chars.length));
  return 'INS-' + Date.now().toString(36).toUpperCase() + '-' + s;
}

// ── 草稿（只認本人）──────────────────────────────────
function draftKey(user) { return `dzy.u.${user && user.id ? user.id : 'x'}.insp_draft`; }
export function loadDraft(user) {
  try { const s = localStorage.getItem(draftKey(user)); return s ? JSON.parse(s) : null; } catch (e) { return null; }
}
export function saveDraft(user, d) {
  try { localStorage.setItem(draftKey(user), JSON.stringify(d)); return true; } catch (e) { return false; }
}
export function clearDraft(user) {
  try { localStorage.removeItem(draftKey(user)); } catch (e) { /* 無妨 */ }
}

// ── 照片 ─────────────────────────────────────────────
const MAX_EDGE = 1600;
const MAX_BYTES = 180 * 1024;
const QUALITY_STEPS = [0.85, 0.72, 0.6, 0.5, 0.4];

function fitSize(w, h, max) {
  const long = Math.max(w, h);
  if (!(long > 0)) return { w: 0, h: 0 };
  if (long <= max) return { w: Math.round(w), h: Math.round(h) };
  const s = max / long;
  return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) };
}
async function loadSource(file) {
  if (typeof createImageBitmap === 'function') {
    try { const b = await createImageBitmap(file); return { src: b, w: b.width, h: b.height }; } catch (e) { /* 退回 Image */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => { const im = new Image(); im.onload = () => resolve(im); im.onerror = () => reject(new Error('讀不到圖片')); im.src = url; });
    return { src: img, w: img.naturalWidth, h: img.naturalHeight };
  } finally { URL.revokeObjectURL(url); }
}
async function compress(file) {
  const { src, w: sw, h: sh } = await loadSource(file);
  let { w, h } = fitSize(sw, sh, MAX_EDGE);
  for (let round = 0; round < 4; round++) {
    for (const q of (round === 0 ? QUALITY_STEPS : QUALITY_STEPS.slice(1))) {
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      c.getContext('2d').drawImage(src, 0, 0, w, h);
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', q));
      if (blob && blob.size <= MAX_BYTES) return blob;
    }
    w = Math.max(1, Math.round(w * 0.8)); h = Math.max(1, Math.round(h * 0.8));
  }
  return null;
}
function blobToB64(blob) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => { const s = String(fr.result || ''); resolve(s.slice(s.indexOf(',') + 1)); };
    fr.onerror = () => reject(new Error('讀不到圖片'));
    fr.readAsDataURL(blob);
  });
}
function svcUrl(name) {
  const u = routeUrl(BACKENDS.platform || '');
  return /\/api$/.test(u) ? u.replace(/\/api$/, '/svc/' + name) : '';
}
function token() { try { return getToken() || ''; } catch (e) { return ''; } }
export function isDryRun() {
  try { return new URLSearchParams(window.location.search).get('dryrun') === '1'; } catch (e) { return false; }
}

const photoCache = new Map();
let dryN = 0;

/** File → 壓縮 → 上傳。回 {ok, id, preview} 或 {ok:false, error 中文} */
export async function uploadPhoto(file) {
  let blob;
  try { blob = await compress(file); } catch (e) { return { ok: false, error: '讀不到這張照片' }; }
  if (!blob) return { ok: false, error: '照片太大，壓不下來' };
  const b64 = await blobToB64(blob);
  const preview = 'data:image/jpeg;base64,' + b64;
  if (isDryRun()) { const id = 'F-DRYRUN-' + (++dryN); photoCache.set(id, preview); return { ok: true, id, preview, dryRun: true }; }
  const url = svcUrl('apv-file-put');
  if (!url) return { ok: false, error: '連不上伺服器' };
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ token: token(), kind: 'receipt', mime: 'image/jpeg', b64 }) });
    const j = await res.json();
    if (j && j.ok === true && j.data && j.data.id) { photoCache.set(j.data.id, preview); return { ok: true, id: j.data.id, preview }; }
    const m = { quota: '今天上傳的照片已達上限', forbidden: '你的帳號不能上傳照片', file_too_large: '照片太大', unauthorized: '登入過期，請重新登入' };
    return { ok: false, error: m[j && j.error] || '照片上傳失敗' };
  } catch (e) { return { ok: false, error: '照片上傳失敗（網路）' }; }
}

/** 檔號 → data URL；讀不到回 null */
export async function fetchPhoto(id) {
  if (photoCache.has(id)) return photoCache.get(id);
  const url = svcUrl('apv-file-get');
  if (!url) return null;
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ token: token(), id }) });
    const j = await res.json();
    if (j && j.ok === true && j.data && j.data.b64) {
      const d = `data:${j.data.mime || 'image/jpeg'};base64,${j.data.b64}`;
      photoCache.set(id, d);
      return d;
    }
  } catch (e) { /* 讀不到就不顯示 */ }
  return null;
}
/** 把容器裡的 img[data-fid] 補上圖 */
export function hydratePhotos(root) {
  root.querySelectorAll('img[data-fid]').forEach(async (img) => {
    if (img.getAttribute('src')) return;
    const d = await fetchPhoto(img.dataset.fid);
    if (d) img.src = d; else img.alt = '（照片讀不到）';
  });
}
