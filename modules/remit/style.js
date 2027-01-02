/**
 * modules/remit/style.js — 匯款清單自己的樣式與小零件（由模組注入，platform 零改動；同 modules/staff/views/list-cards.js 的做法）
 * 三段 CSS：
 *   OLD_CSS（.remit-*）：單位會計分頁、薪資分頁的表格仍用它（那兩頁沒改外觀；薪資只有頂部工具列換新樣式）。
 *   NEW_CSS（.rmx-*，根 class＝.rmx-root）：2026-12-23 改外觀——例行款、廠商帳戶的工具列與表格、「⋯」選單、手機面板；匯款清單只沿用其中一部分。
 *   LIST_CSS（根 class＝.rml）：2027-01-02 匯款清單重新設計，只影響匯款清單分頁。
 *   手機（≤860px）一筆一列，點進去才有動作（用平台 ctx.ui.dialog 當底部面板，內容放 .rmx-pn）。
 * 「⋯」選單用視窗座標固定定位、開啟時量位置決定往哪邊展開（做法同 modules/inspection/lib.js 的 menuHtml／trackMenus／placeMenu／usableBottom，抄一份、不 import 別的模組）。
 * 顏色一律用平台的 CSS 變數，新舊外觀都跟著走；字級與行高用 calc(Npx * var(--fz))。
 */
'use strict';

const OLD_CSS = `
.remit-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.remit-bar .remit-sum{margin-left:auto;font-weight:700;font-variant-numeric:tabular-nums}
.remit-chip{border:1px solid var(--line);background:var(--card);color:var(--ink);border-radius:999px;padding:4px 12px;font:inherit;cursor:pointer}
.remit-chip[aria-pressed="true"]{background:var(--brand);border-color:var(--brand);color:#fff;font-weight:700}
.remit-table td.num,.remit-table th.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.remit-table .remit-acts{display:flex;flex-wrap:wrap;gap:6px;justify-content:flex-end}
.remit-table .remit-sub{color:var(--muted);font-size:.86em}
.remit-table th,.remit-table td{white-space:normal;vertical-align:top}
.remit-bank{font-size:.9em;line-height:1.45;min-width:11em;max-width:15em;overflow-wrap:anywhere}
.remit-bank .remit-no{font-variant-numeric:tabular-nums;font-weight:700}
.remit-table td.remit-nw{white-space:nowrap}
.remit-due{color:var(--danger);font-weight:700}
.remit-pnl{color:var(--muted);font-size:.86em;line-height:1.45;margin-top:2px;max-width:22em}
.remit-pnl-bad{color:var(--danger);font-weight:700}
.remit-pnl-lines{color:var(--muted);font-size:.86em;line-height:1.5;margin-top:4px;font-weight:400}
.remit-log{margin:4px 0 0;padding-left:1.2em;font-size:.9em;line-height:1.6}
@media (max-width:860px){
  .remit-table thead{display:none}
  .remit-table,.remit-table tbody,.remit-table tr,.remit-table td{display:block;width:100%}
  .remit-table tr{background:var(--card);border:1px solid var(--line);border-radius:var(--radius);padding:10px 12px;margin-bottom:10px}
  .remit-table td{border:0;padding:2px 0;max-width:none}
  .remit-bank{min-width:0;max-width:none}
  .remit-table td[data-label]::before{content:attr(data-label) "　";color:var(--muted);font-size:.86em}
  .remit-table td.num{text-align:left;font-size:1.1em;font-weight:700}
  .remit-table td.remit-payee{font-weight:700;font-size:1.02em}
  .remit-table .remit-acts{justify-content:flex-start;margin-top:6px}
  .remit-bar .remit-sum{margin-left:0;width:100%}
}
`;

const H = 'var(--hairline, var(--line))';

const NEW_CSS = `
.rmx-root{display:flex;flex-direction:column;gap:12px;min-width:0}
.rmx-root *{box-sizing:border-box}
.rmx-top{margin-bottom:12px}

/* ---- 工具列 ---- */
.rmx-bar{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.rmx-sp{flex:1 1 0;min-width:0}
.rmx-bar .btn{height:38px;white-space:nowrap}
.rmx-selw{position:relative;display:inline-flex;min-width:0;max-width:100%}
.rmx-selw::after{content:"";position:absolute;right:13px;top:50%;width:7px;height:7px;border:solid var(--muted);border-width:0 1.5px 1.5px 0;transform:translateY(-70%) rotate(45deg);pointer-events:none}
.rmx-sel{appearance:none;-webkit-appearance:none;height:38px;max-width:100%;min-width:0;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink);font:inherit;font-size:calc(15px * var(--fz));font-weight:600;padding:0 34px 0 12px;cursor:pointer;text-overflow:ellipsis}
.rmx-sel:disabled{color:var(--muted);cursor:default}
.rmx-sel:focus-visible,.rmx-search:focus-visible,.rmx-segb:focus-visible,.rmx-dots:focus-visible{outline:2px solid var(--brand);outline-offset:1px}
.rmx-searchw{position:relative;display:inline-flex;width:200px;max-width:100%;color:var(--muted)}
.rmx-searchw svg{position:absolute;left:11px;top:50%;width:16px;height:16px;margin-top:-8px;pointer-events:none}
.rmx-search{width:100%;height:38px;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink);font:inherit;font-size:calc(15px * var(--fz));padding:0 12px 0 34px;min-width:0}
.rmx-search::placeholder{color:var(--muted);opacity:1}
.rmx-seg{display:inline-flex;background:${H};border-radius:10px;padding:3px;gap:2px}
.rmx-segb{height:32px;padding:0 14px;border:0;border-radius:8px;background:none;color:var(--ink);font:inherit;font-size:calc(14px * var(--fz));font-weight:600;white-space:nowrap;cursor:pointer}
.rmx-segb:hover{background:rgba(255,255,255,.5)}
.rmx-segb[aria-pressed="true"]{background:var(--card);box-shadow:0 1px 3px rgba(0,0,0,.12)}
.rmx-tbl td .tag{white-space:nowrap}
.rmx-mo{display:inline-flex;align-items:center;gap:6px}
.rmx-mo[hidden]{display:none}
.rmx-lbl{font-size:calc(13px * var(--fz));color:var(--muted);white-space:nowrap}
.rmx-hint{margin:0;font-size:calc(13px * var(--fz));color:var(--muted);line-height:1.5}
.rmx-warnbar{margin:0;padding:9px 14px;border-radius:10px;background:var(--warn-light);color:var(--warn);font-size:calc(13.5px * var(--fz));font-weight:600}

/* ---- 卡片 ---- */
.rmx-card{background:var(--card);border-radius:14px;box-shadow:var(--shadow);overflow:hidden;min-width:0}

/* ---- 表格 ---- */
.rmx-scroll{overflow-x:auto;-webkit-overflow-scrolling:touch}
.rmx-tbl{width:100%;border-collapse:collapse;font-size:calc(14.5px * var(--fz-tbl));font-variant-numeric:tabular-nums}
.rmx-tbl th{font-size:calc(12.5px * var(--fz-tbl));color:var(--muted);text-align:left;font-weight:600;padding:10px 14px;border-bottom:1px solid ${H};white-space:nowrap}
.rmx-tbl td{padding:11px 14px;border-top:1px solid ${H};vertical-align:middle;overflow-wrap:anywhere}
.rmx-tbl th.num,.rmx-tbl td.num{text-align:right;white-space:nowrap}
.rmx-tbl td.nw{white-space:nowrap}
.rmx-tbl tbody tr:first-child td{border-top:0}
.rmx-tbl .rmx-r:hover{background:var(--bg)}
.rmx-tbl .rmx-r.is-click{cursor:pointer}
.rmx-tbl .rmx-r:focus-visible{outline:2px solid var(--brand);outline-offset:-2px}
.rmx-tbl .rmx-r.is-off td{color:var(--muted)}
.rmx-tbl .rmx-r.is-off td:not(.c-act){opacity:.62}
.rmx-nw{white-space:nowrap}
.rmx-n1{font-weight:700;overflow-wrap:anywhere}
.rmx-n2{font-size:calc(13px * var(--fz-tbl));color:var(--muted);line-height:1.5;overflow-wrap:anywhere}
.rmx-pill{display:inline-block;font-size:calc(12px * var(--fz-tbl));font-weight:700;border-radius:6px;padding:2px 7px;margin-left:6px;white-space:nowrap;background:${H};color:var(--muted);vertical-align:middle}
.rmx-pill.is-bad{background:var(--danger-light);color:var(--danger)}
.rmx-pill.is-warn{background:var(--warn-light);color:var(--warn)}
.rmx-pill.is-info{background:var(--bg);color:var(--ink)}
.rmx-mpnl{color:var(--danger);font-weight:700}
.rmx-tbl td.c-act{width:1%;white-space:nowrap}
.rmx-acts{display:flex;align-items:center;justify-content:flex-end;gap:4px}
.rmx-note{margin:0;padding:10px 14px;font-size:calc(13px * var(--fz));color:var(--muted);border-top:1px solid ${H}}
.rmx-empty{padding:40px 16px;text-align:center;color:var(--muted);margin:0}
.rmx-load{padding:28px 16px;text-align:center;color:var(--muted)}
.rmx-tbl .c-msub,.rmx-tbl td.c-mo{display:none}

/* ---- 「⋯」選單（視窗座標固定定位，位置由 placeMenu 量） ---- */
.rmx-dw{position:relative;display:inline-flex;flex:0 0 auto}
.rmx-dots{appearance:none;-webkit-appearance:none;display:grid;place-items:center;width:36px;height:36px;padding:0;border:0;border-radius:10px;background:transparent;color:var(--muted);font:inherit;font-size:calc(20px * var(--fz));line-height:1;letter-spacing:1px;cursor:pointer}
.rmx-dots:hover,.rmx-dots[aria-expanded="true"]{background:color-mix(in srgb, var(--ink) 8%, transparent);color:var(--ink)}
.rmx-menu{position:fixed;left:0;top:0;z-index:60;display:flex;flex-direction:column;min-width:150px;max-width:calc(100vw - 16px);padding:6px;border:1px solid var(--line);border-radius:12px;background:var(--card);box-shadow:var(--shadow-float);overflow-y:auto;overscroll-behavior:contain}
.rmx-menu[hidden]{display:none}
.rmx-mi{appearance:none;-webkit-appearance:none;height:42px;padding:0 12px;border:0;border-radius:8px;background:none;color:var(--ink);font:inherit;font-size:calc(15px * var(--fz));text-align:left;white-space:nowrap;cursor:pointer}
.rmx-mi:hover,.rmx-mi:focus-visible{background:color-mix(in srgb, var(--ink) 7%, transparent);outline:0}
.rmx-mi:disabled{color:var(--muted);opacity:.5;cursor:default;background:none}
.rmx-mi.is-danger{color:var(--danger)}

/* ---- 手機點進去的底部面板（放在平台對話框裡，所以掛自己的 .rmx-pn 根 class） ---- */
.rmx-pn{display:flex;flex-direction:column;gap:2px;color:var(--ink)}
.rmx-pn .kv{display:flex;gap:12px;justify-content:space-between;padding:7px 0;border-bottom:1px solid ${H};font-size:calc(14.5px * var(--fz))}
.rmx-pn .kv:last-child{border-bottom:0}
.rmx-pn .kv>span:first-child{color:var(--muted);flex:0 0 auto}
.rmx-pn .kv>span:last-child{text-align:right;overflow-wrap:anywhere;min-width:0}
.rmx-pn .big{font-size:calc(24px * var(--fz));font-weight:700;font-variant-numeric:tabular-nums}
.rmx-pn .bad{color:var(--danger);font-weight:700}
.dialog:has(.rmx-pn) .dialog-actions .btn{flex:1 1 calc(50% - 8px);white-space:nowrap}

@media (max-width:1100px){
  .rmx-tbl td,.rmx-tbl th{padding-left:8px;padding-right:8px}
}
@media (min-width:861px) and (max-width:1439px){
  .rmx-tbl td,.rmx-tbl th{padding-left:8px;padding-right:8px}
  .rmx-tbl td.c-st .tag-ok{display:inline-block;white-space:normal;text-align:center;border-radius:8px}
  .rmx-tbl:not(.no-st) .rmx-acts{flex-direction:column;align-items:flex-end;gap:2px}
}
/* 861–1180（側欄還在、表格框只剩 550～860px）：例行款、廠商帳戶的欄距收窄、按鈕固定在右緣 */
@media (min-width:861px) and (max-width:1180px){
  .rmx-tbl td,.rmx-tbl th{padding-left:4px;padding-right:4px}
  .rmx-tbl th{white-space:normal;min-width:calc(2.2em + 8px)}   /* 表頭最多折成兩行，不會一字一行 */
  .rmx-tbl th.num{white-space:nowrap}
  .rmx-tbl td.c-main{min-width:8.5em}
  .rmx-acts{flex-direction:column;align-items:flex-end;gap:2px}
  /* 表格框仍放不下時（特大字）只有表格左右捲，按鈕固定在右緣；選單打開的那格要蓋在其他列上面 */
  .rmx-tbl .rmx-r td.c-act{position:sticky;right:0;z-index:1;background:var(--card)}
  .rmx-tbl .rmx-r:hover td.c-act{background:var(--bg)}
  .rmx-tbl .rmx-r td.c-act:has([aria-expanded="true"]){z-index:3}
}
@media (min-width:861px) and (max-width:960px){
  .rmx-tbl{font-size:calc(13.5px * var(--fz-tbl))}
  .rmx-tbl td.c-main{min-width:7.5em}
  .rmx-tbl td.c-amt .tag{padding-left:3px;padding-right:3px}
  .rmx-tbl td.c-st .tag-ok{padding-left:2px;padding-right:2px}
  .rmx-tbl td.c-st .tag-warn{padding-left:4px;padding-right:4px}
  .rmx-tbl td.c-st{padding-left:3px;padding-right:3px}
}
@media (max-width:860px){
  .rmx-bar{gap:8px}
  .rmx-searchw{flex:1 1 100%;width:100%}
  .rmx-bar .rmx-selw{flex:1 1 130px}
  .rmx-bar .rmx-sel{width:100%;max-width:100%}
  .rmx-sp{display:none}
  .rmx-seg{width:100%}
  .rmx-segb{flex:1 1 0;padding:0 6px}
  .rmx-menu{min-width:168px}
  .rmx-mi{height:46px}
  .rmx-tbl,.rmx-tbl tbody{display:block}
  .rmx-tbl thead{display:none}
  .rmx-tbl tr{display:block}
  .rmx-tbl tr.rmx-r{display:grid;grid-template-columns:minmax(0,1fr) auto;grid-template-areas:"name amt" "desc desc" "sub st";gap:3px 10px;align-items:center;padding:11px 14px;border-top:1px solid ${H};cursor:pointer}
  .rmx-tbl tbody tr:first-child{border-top:0}
  .rmx-tbl tr.rmx-r td{display:none;padding:0;border:0}
  .rmx-tbl tr.rmx-r td.c-main{display:block;grid-area:name}
  .rmx-tbl tr.rmx-r td.c-main .rmx-dk{display:none}
  .rmx-tbl tr.rmx-r td.c-amt{display:block;grid-area:amt;font-weight:700;text-align:right}
  .rmx-tbl tr.rmx-r td.c-msub{display:block;grid-area:sub;font-size:calc(13px * var(--fz-tbl));color:var(--muted);overflow-wrap:anywhere}
  .rmx-tbl tr.rmx-r td.c-st{display:block;grid-area:st;text-align:right}
  .rmx-tbl tr.rmx-r td.c-st .rmx-dk,.rmx-tbl tr.rmx-r td.c-st .rmx-n2,.rmx-tbl tr.rmx-r td.c-st .remit-pnl{display:none}
  .rmx-note{display:none}
  .rmx-tbl tr.rmx-r td.c-st .tag{margin:0}
}
`;

/* ============ 匯款清單分頁（2027-01-02 重新設計）。全部掛在 .rml 底下，其他四個分頁不受影響 ============ */
const LIST_CSS = `
.rml.rmx-root{gap:0;color:var(--ink);font-variant-numeric:tabular-nums}
.rml .rmx-card{box-shadow:none;border-radius:12px}
.rml .rmx-warnbar{margin-top:12px;border-radius:12px;overflow-wrap:anywhere}
.rml .rml-emptyc{margin-top:14px}
.rml-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}

/* ---- 單位標題與匯出／新增 ---- */
.rml-top{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px 16px}
.rml-unit{display:flex;align-items:center;flex-wrap:wrap;gap:2px 16px;flex:1 1 180px;min-width:0}
.rml-unitw{position:relative;display:inline-flex;align-items:center;gap:12px;min-height:44px;max-width:100%;padding-right:6px;border-radius:8px}
.rml-unitw::after{content:"";flex:0 0 auto;width:8px;height:8px;border:solid var(--muted);border-width:0 2px 2px 0;transform:translateY(-2px) rotate(45deg)}
.rml-unitw:has(select:focus-visible){outline:2px solid var(--brand);outline-offset:2px}
.rml-unit-name{min-width:0;font-size:calc(20px * var(--fz));font-weight:700;line-height:1.3;overflow-wrap:anywhere}
.rml-unit-sel{position:absolute;inset:0;width:100%;height:100%;margin:0;border:0;opacity:0;appearance:none;-webkit-appearance:none;font:inherit;font-size:calc(16px * var(--fz));cursor:pointer}
.rml-unit-sel:disabled{cursor:default}
.rml-accts{font-size:calc(13px * var(--fz));color:var(--muted);overflow-wrap:anywhere;min-width:0}
.rml-actions{display:flex;gap:8px;margin-left:auto}
.rml .rml-actions .btn{height:auto;min-height:38px;padding:0 16px;gap:0;border-radius:10px;font-weight:600;white-space:nowrap}
.rml .rml-actions .btn-secondary{background:var(--hairline, var(--line));border-color:transparent;color:var(--ink)}
.rml .rml-actions .btn-secondary:hover:not(:disabled){background:var(--line)}

/* ---- 摘要：大字總額＋三個小數字 ---- */
.rml-kpis{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:16px 40px;margin:20px 0 14px}
.rml-hero{min-width:0}
.rml-hero .rmx-k{font-size:calc(14px * var(--fz));color:var(--muted)}
.rml-hero .rmx-v{font-size:calc(46px * var(--fz));font-weight:700;line-height:1.14;letter-spacing:-.02em;overflow-wrap:anywhere}
.rml-hero .rmx-s{font-size:calc(13px * var(--fz));color:var(--muted)}
.rml-mins{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:12px 40px;margin-left:auto;text-align:right;min-width:0}
.rml-min .rmx-k{font-size:calc(13px * var(--fz));color:var(--muted)}
.rml-min .rmx-v{font-size:calc(21px * var(--fz));font-weight:600;line-height:1.35}
.rml-min .rmx-s{font-size:calc(12.5px * var(--fz));color:var(--muted)}
.rml .rmx-v.is-bad{color:var(--danger)}

/* ---- 分頁籤與篩選 ---- */
.rml-bar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;column-gap:20px;border-bottom:1px solid var(--line)}
.rml-tabs{display:flex;gap:26px}
.rml .rml-tabs .rmx-segb{flex:0 0 auto;height:auto;min-width:44px;min-height:46px;margin-bottom:-1px;padding:0;border:0;border-bottom:2px solid transparent;border-radius:0;background:none;box-shadow:none;color:var(--muted);font-size:calc(16px * var(--fz));font-weight:500}
.rml .rml-tabs .rmx-segb:hover{color:var(--ink)}
.rml .rml-tabs .rmx-segb[aria-pressed="true"]{border-bottom-color:var(--ink);color:var(--ink);font-weight:700}
.rml-tabn{font-weight:500;color:var(--muted)}
.rml-tools{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:8px 16px;margin-left:auto;padding:6px 0;min-width:0;max-width:100%}
.rml-filters{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:8px 16px}
.rml-mine{display:inline-flex;align-items:center;gap:7px;min-height:36px;font-size:calc(14px * var(--fz));white-space:nowrap;cursor:pointer}
.rml-mine input{width:17px;height:17px;margin:0;accent-color:var(--brand)}
.rml-mine:focus-within{outline:2px solid var(--brand);outline-offset:2px;border-radius:6px}
.rml .rmx-sel{height:36px;border:0;background:transparent;font-size:calc(14px * var(--fz));font-weight:500;padding:0 24px 0 6px;text-overflow:clip}
.rml .rmx-selw::after{right:8px}
.rml .rmx-searchw{width:calc(236px * var(--fz));max-width:100%}
.rml .rmx-searchw svg{display:none}
.rml .rmx-search{height:36px;border:0;border-radius:9px;background:var(--hairline, var(--line));font-size:calc(14px * var(--fz));padding:0 12px}
.rml-fbtn{display:none}
.rml-line{margin:10px 0 0;font-size:calc(13px * var(--fz));color:var(--muted);overflow-wrap:anywhere}

/* ---- 各單位小計（彙整方式＝單位） ---- */
.rml [data-role="unit-summary"]{margin-top:14px}
.rml .rmx-usum-h{padding:10px 14px;font-size:calc(13px * var(--fz));color:var(--muted);font-weight:600}
.rml .rmx-usum-list{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(240px,100%),1fr))}
.rml .rmx-usum-row{appearance:none;-webkit-appearance:none;display:block;width:100%;min-height:44px;padding:10px 14px;border:0;border-top:1px solid ${H};border-right:1px solid ${H};background:none;color:var(--ink);font:inherit;font-size:calc(14.5px * var(--fz));font-variant-numeric:tabular-nums;text-align:left;overflow-wrap:anywhere;cursor:pointer}
.rml .rmx-usum-row:hover{background:var(--bg)}
.rml .rmx-usum-row[aria-pressed="true"]{background:var(--brand-light);font-weight:700}
.rml .rmx-usum-row:focus-visible{outline:2px solid var(--brand);outline-offset:-2px}

/* ---- 表格（寬版）：每個分段一塊白底圓角，段名在塊外 ---- */
.rml .rmx-scroll{overflow:visible}
.rml-tbl{width:100%;table-layout:fixed;border-collapse:separate;border-spacing:0;margin-top:6px;font-size:calc(14.5px * var(--fz-tbl));line-height:1.4}
.rml-c-pick{width:44px}
.rml-c-pay{width:calc(86px * var(--fz-tbl))}
.rml-c-exp{width:calc(76px * var(--fz-tbl))}
.rml-c-desc{width:17%}
.rml-c-amt{width:calc(108px * var(--fz-tbl))}
.rml-c-st{width:calc(108px * var(--fz-tbl))}
.rml-c-act{width:calc(82px * var(--fz-tbl) + 56px)}
/* 金額或小計上千萬：金額欄加寬（不然會壓到旁邊），寬度從費用日期與請款名稱讓出來 */
.rml-tbl.is-big .rml-c-amt{width:calc(112px * var(--fz-tbl) + 22px)}
.rml-tbl.is-big .rml-c-exp{width:calc(73px * var(--fz-tbl))}
.rml-tbl.is-big .rml-c-desc{width:15%}
@media (min-width:1181px) and (max-width:1320px){   /* 再加狀態欄就擠到收款對象：動作改上下排、請款名稱再收一點 */
  .rml-tbl.is-big.has-st .rml-c-desc{width:13%}
  .rml-tbl.is-big.has-st .rml-c-act{width:calc(82px * var(--fz-tbl) + 22px)}
  .rml .rml-tbl.is-big.has-st .rmx-acts{flex-direction:column;align-items:flex-end}
}
.rml-tbl th{height:54px;padding:0 10px;color:var(--muted);font-size:calc(12.5px * var(--fz-tbl));font-weight:500;text-align:left;vertical-align:middle}
.rml-tbl th.num,.rml-tbl td.num{text-align:right}
.rml-tbl .rmx-r td{padding:12px 10px;border-top:1px solid ${H};background:var(--card);vertical-align:middle;overflow-wrap:anywhere}
.rml-tbl th.c-pick,.rml-tbl .rmx-r td.c-pick{padding:0 0 0 6px}
@media (min-width:1181px){.rml-tbl th.c-main,.rml-tbl .rmx-r td.c-main{padding-left:8px;padding-right:8px}}
.rml-tbl .rmx-sg + .rmx-r td{border-top:0}
.rml-tbl .rmx-sg + .rmx-r td:first-child{border-top-left-radius:12px}
.rml-tbl .rmx-sg + .rmx-r td.c-act{border-top-right-radius:12px}
.rml-tbl tbody .rmx-r:last-child td:first-child{border-bottom-left-radius:12px}
.rml-tbl tbody .rmx-r:last-child td.c-act{border-bottom-right-radius:12px}
.rml-tbl .rmx-r.is-on td{background:color-mix(in srgb, var(--brand) 5%, var(--card))}
.rml-tbl .rmx-sg td{padding:22px 10px 9px;vertical-align:baseline;color:var(--muted);font-size:calc(14px * var(--fz-tbl));overflow-wrap:anywhere}
.rml-tbl thead + tbody .rmx-sg td{padding-top:8px}
.rml-tbl .rml-sgt{color:var(--ink);font-size:calc(16px * var(--fz-tbl));font-weight:700}
.rml-sgn{margin-left:10px}
.rml-tbl .rmx-sg td.rml-sgs{font-weight:700;white-space:nowrap}
.rml-tbl .rmx-sg.is-overdue .rml-sgt,.rml-tbl .rmx-sg.is-overdue td.rml-sgs{color:var(--danger)}
.rml .rmx-sgh{display:block;margin-top:2px;font-size:calc(12.5px * var(--fz-tbl));font-weight:400;overflow-wrap:anywhere}

.rml-date{font-weight:600}
.rml-yr{display:block;font-size:calc(12px * var(--fz-tbl));font-weight:400;color:var(--muted);line-height:1.3}
.rml .rmx-due,.rml .rmx-due .rml-yr{color:var(--danger)}
.rml-tbl td.c-exp{color:var(--muted)}
.rml-tbl td.c-pay .rmx-n2{font-size:calc(12.5px * var(--fz-tbl))}
.rml-payee{margin-right:8px}
.rml-tag{display:inline-block;margin-right:8px;color:var(--muted);font-size:calc(12.5px * var(--fz-tbl));font-weight:600;white-space:nowrap}
.rml-tag.is-bad{color:var(--danger)}
.rml-tag.is-warn{color:var(--warn)}
.rml-tag.rml-unsure{padding:1px 7px;border-radius:6px;background:var(--warn-light)}
.rml-tag.rml-noacct{display:block;white-space:normal}
.rml-acct{display:flex;flex-wrap:wrap;align-items:baseline;column-gap:10px;color:var(--muted);font-size:calc(12.5px * var(--fz-tbl));font-weight:400;line-height:1.5;overflow-wrap:anywhere}
.rml-acct b{color:var(--ink);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:calc(13.5px * var(--fz-tbl));font-weight:600;letter-spacing:-.02em;max-width:100%;overflow-wrap:anywhere}
.rml-tbl td.c-desc .rmx-n2{font-size:calc(12.5px * var(--fz-tbl))}
.rml-tbl td.c-amt{font-size:calc(17px * var(--fz-tbl));font-weight:700;white-space:nowrap}
.rml-need{color:var(--warn)}
.rml-st{font-size:calc(13px * var(--fz-tbl));font-weight:600}
.rml-st.is-pend{color:var(--warn)}
.rml-st.is-paid{color:var(--ok)}
.rml .rml-tbl .remit-pnl{font-size:calc(12px * var(--fz-tbl))}
.rml-tbl td.c-act{padding-left:0}
.rml .rml-tbl .rmx-acts{flex-direction:row;align-items:center;justify-content:flex-end;gap:2px}
.rml-act{appearance:none;-webkit-appearance:none;display:inline-flex;align-items:center;justify-content:center;min-height:36px;padding:0 8px;border:0;border-radius:8px;background:none;color:var(--brand);font:inherit;font-size:calc(14px * var(--fz-tbl));font-weight:600;white-space:nowrap;cursor:pointer}
.rml-act:hover:not(:disabled){background:color-mix(in srgb, var(--brand) 10%, transparent)}
.rml-act.is-warn{color:var(--warn)}
.rml-act.is-warn:hover:not(:disabled){background:var(--warn-light)}
.rml-act:focus-visible,.rml-fbtn:focus-visible{outline:2px solid var(--brand);outline-offset:1px}
.rml-act:disabled{opacity:.5;cursor:default}
.rml-tbl .c-msub,.rml-tbl .c-mpnl{display:none}
.rml-pk{display:flex;align-items:center;justify-content:center;gap:8px;min-width:36px;min-height:40px;cursor:pointer}
.rml-pk input{width:18px;height:18px;margin:0;accent-color:var(--brand)}
.rml-pk-t{display:none}
.rml-all{display:none}   /* 手機清單上方的全選列；電腦版用表頭那一格 */

/* ---- 勾選後的表頭橫條 ---- */
.rml-tbl thead.is-sel th{position:sticky;top:var(--rml-top, 0px);z-index:5;height:54px;background:var(--brand-light);color:var(--ink);font-size:calc(15px * var(--fz-tbl));font-weight:600}
.rml-tbl thead.is-sel th:first-child{border-radius:12px 0 0 12px}
.rml-tbl thead.is-sel th:last-child{border-radius:0 12px 12px 0}
.rml-tbl thead.is-sel th.rml-selgo{padding-right:7px;text-align:right}
.rml-selsum{margin-right:14px}
.rml .rml-selgo .btn{min-height:44px;border-radius:10px;font-weight:600}

/* ---- 861–1180：側欄還在、放不下七欄 → 一筆兩層（付款日／費用日期、對象帳戶／請款名稱、金額／動作），不左右捲 ---- */
@media (min-width:861px) and (max-width:1180px){
  .rml-tbl,.rml-tbl thead,.rml-tbl tbody{display:block}
  .rml-tbl colgroup{display:none}
  .rml-tbl tr{display:grid;grid-template-columns:calc(86px * var(--fz-tbl)) minmax(0,1fr) calc(86px * var(--fz-tbl) + 60px);grid-template-areas:"pay main amt" "exp desc act";align-content:center}
  .rml-tbl.has-st tr{grid-template-areas:"pay main amt" "exp desc st" "exp desc act"}
  .rml-tbl.has-pick tr{grid-template-columns:44px calc(86px * var(--fz-tbl)) minmax(0,1fr) calc(86px * var(--fz-tbl) + 60px);grid-template-areas:"pick pay main amt" "pick exp desc act"}
  .rml-tbl.has-pick.has-st tr{grid-template-areas:"pick pay main amt" "pick exp desc st" "pick exp desc act"}
  .rml-tbl th,.rml-tbl .rmx-r td{display:block;min-width:0}
  .rml-tbl .rmx-r td.c-msub,.rml-tbl .rmx-r td.c-mpnl{display:none}
  .rml-tbl th{height:auto;padding:2px 8px}
  .rml-tbl thead:not(.is-sel) tr{min-height:54px;padding:0;align-items:center}   /* 跟勾選後的橫條同高，勾第一筆清單不跳版 */
  .rml-tbl th.c-pick,.rml-tbl td.c-pick{grid-area:pick;align-self:center}
  .rml-tbl .c-pay{grid-area:pay}
  .rml-tbl .c-exp{grid-area:exp}
  .rml-tbl .c-main{grid-area:main}
  .rml-tbl .c-desc{grid-area:desc}
  .rml-tbl .c-amt{grid-area:amt}
  .rml-tbl .rmx-r td.c-st{grid-area:st;text-align:right}
  .rml-tbl .rmx-r td.c-act{grid-area:act;align-self:end}
  .rml-tbl thead:not(.is-sel) th.c-st,.rml-tbl thead:not(.is-sel) th.c-act{display:none}
  .rml-tbl .rmx-r{padding:8px 2px;border-top:1px solid ${H};background:var(--card)}
  .rml-tbl .rmx-sg + .rmx-r{border-top:0;border-radius:12px 12px 0 0}
  .rml-tbl tbody .rmx-r:last-child{border-radius:0 0 12px 12px}
  .rml-tbl tbody .rmx-sg + .rmx-r:last-child{border-radius:12px}
  .rml-tbl .rmx-r.is-on{background:color-mix(in srgb, var(--brand) 5%, var(--card))}
  .rml-tbl .rmx-r td,.rml-tbl .rmx-r.is-on td{padding:3px 8px;border:0;border-radius:0;background:none}
  .rml-tbl .rmx-r td.c-pick{padding:0 0 0 4px}
  .rml-tbl .rmx-r td.c-act{padding:0}
  .rml-tbl td.c-exp:not(.has-val){visibility:hidden}
  .rml-tbl td.c-exp.has-val::before{content:"費用";display:block;font-size:calc(12px * var(--fz-tbl))}
  .rml-tbl tr.rmx-sg{display:flex;align-items:baseline}
  .rml-tbl .rmx-sg td{display:block;padding-left:12px;padding-right:10px}
  .rml-tbl .rmx-sg td.rml-sgl{flex:1 1 auto;min-width:0}
  .rml-tbl .rmx-sg td.rml-sgs{flex:0 0 auto}
  .rml-tbl .rmx-sg td.rml-sge{display:none}
  .rml-tbl thead.is-sel{position:sticky;top:var(--rml-top, 0px);z-index:5}
  .rml-tbl thead.is-sel tr{display:flex;align-items:center;gap:8px;padding:5px 7px 5px 2px;border-radius:12px;background:var(--brand-light)}
  .rml-tbl thead.is-sel th{position:static;height:auto;padding:0 4px;border-radius:0;background:none;line-height:1.25}
  .rml-tbl thead.is-sel th.rml-selinfo{flex:1 1 0}
  .rml-tbl thead.is-sel th.rml-selgo{flex:0 0 auto;padding-right:0}
  .rml-selsum{margin-right:6px}
}

/* ---- 手機 ---- */
@media (max-width:860px){
  .rml .rml-actions .btn{min-height:44px}
  .rml-accts{display:none}
  .rml-accts.is-none{display:block;flex-basis:100%}
  .rml-lg{display:none}
  .rml-kpis{display:block;margin:12px 0 4px}
  .rml-hero .rmx-v{font-size:min(calc(40px * var(--fz)), 12vw)}
  .rml-mins{justify-content:space-between;margin:12px 0 0;gap:8px 12px;text-align:left}
  .rml-min .rmx-v{font-size:calc(18px * var(--fz))}
  .rml-min .rmx-s{display:none}
  .rml-min .rmx-s:has([data-role="amt-pending"]){display:block}   /* 有待填金額的格才留這行（只剩「含 N 筆待填」） */
  .rml-min .rml-cnt{display:none}
  .rml-all{display:flex;align-items:center;gap:10px;width:fit-content;min-height:44px;margin-top:4px;padding:0 10px 0 4px;color:var(--muted);font-size:calc(13.5px * var(--fz));cursor:pointer}
  .rml-all-box{display:flex;justify-content:center;width:44px}
  .rml-all input{width:18px;height:18px;margin:0;accent-color:var(--brand)}
  .rml-all + .rmx-scroll .rml-tbl{margin-top:0}
  .rml-all + .rmx-scroll .rml-tbl thead + tbody tr.rmx-sg{padding-top:4px}
  .rml-bar{display:block;border-bottom:0}
  .rml-tabs{border-bottom:1px solid var(--line)}
  .rml-tools{justify-content:flex-start;gap:10px;margin:10px 0 0;padding:0}
  .rml .rml-tools .rmx-searchw{order:1;flex:1 1 calc(160px * var(--fz));width:auto}
  .rml .rmx-search{height:44px;border-radius:11px;background:var(--card);font-size:max(16px, calc(15px * var(--fz)))}
  .rml-fbtn{order:2;display:inline-flex;align-items:center;justify-content:center;gap:5px;flex:0 0 auto;min-height:44px;min-width:64px;margin-left:auto;padding:0 6px;border:0;border-radius:10px;background:none;color:var(--ink);font:inherit;font-size:calc(15px * var(--fz));font-weight:600;white-space:nowrap;cursor:pointer}
  .rml-fbtn::after{content:"";width:6px;height:6px;margin-left:3px;border:solid var(--muted);border-width:0 1.5px 1.5px 0;transform:translateY(-2px) rotate(45deg)}
  .rml-fbtn[aria-expanded="true"]::after{transform:translateY(1px) rotate(225deg)}
  .rml-fbtn.is-on{background:var(--brand-light);color:var(--brand)}
  .rml-fn{display:inline-grid;place-items:center;min-width:18px;height:18px;padding:0 4px;border-radius:9px;background:var(--brand);color:var(--ink-inverse);font-size:calc(12px * var(--fz));font-weight:700}
  .rml-filters{order:3;display:none;flex:1 1 100%;justify-content:flex-start;padding:6px 12px;border-radius:12px;background:var(--card)}
  .rml-filters.is-open{display:flex}
  .rml-mine{min-height:44px;flex:1 1 100%}
  .rml .rmx-sel{height:44px;font-size:max(16px, calc(14px * var(--fz)))}
  .rml .rmx-usum-list{max-height:40vh;overflow-y:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch}
  .rml-tbl,.rml-tbl tbody{display:block}
  .rml-tbl colgroup,.rml-tbl thead{display:none}
  .rml-tbl tr.rmx-sg{display:flex;align-items:baseline;gap:8px;padding:18px 14px 8px}
  .rml-tbl thead + tbody tr.rmx-sg{padding-top:14px}
  .rml-tbl .rmx-sg td,.rml-tbl thead + tbody .rmx-sg td{display:block;padding:0}
  .rml-tbl .rmx-sg td.rml-sgl{flex:1 1 auto;min-width:0}
  .rml-tbl .rmx-sg td.rml-sgs{flex:0 0 auto}
  .rml-tbl .rmx-sg td.rml-sge{display:none}
  .rml-tbl tr.rmx-r{display:grid;grid-template-columns:minmax(0,1fr) auto;grid-template-areas:"name amt" "desc amt" "sub amt";column-gap:10px;row-gap:1px;align-items:center;padding:12px 14px;border-top:1px solid ${H};background:var(--card);cursor:pointer}
  .rml-tbl tr.rmx-r.has-st{grid-template-areas:"name amt" "desc amt" "sub st"}
  .rml-tbl tr.rmx-r.has-pick{grid-template-columns:44px minmax(0,1fr) auto;grid-template-areas:"pick name amt" "pick desc amt" "pick sub amt";padding-left:4px}
  .rml-tbl tr.rmx-r.has-pick.has-st{grid-template-areas:"pick name amt" "pick desc amt" "pick sub st"}
  .rml-tbl .rmx-sg + tr.rmx-r{border-top:0;border-radius:14px 14px 0 0}
  .rml-tbl tbody tr.rmx-r:last-child{border-radius:0 0 14px 14px}
  .rml-tbl tbody .rmx-sg + tr.rmx-r:last-child{border-radius:14px}
  .rml-tbl tr.rmx-r.is-on{background:color-mix(in srgb, var(--brand) 5%, var(--card))}
  .rml-tbl .rmx-r td,.rml-tbl .rmx-r.is-on td{display:none;padding:0;border:0;border-radius:0;background:none}
  .rml-tbl .rmx-r td.c-pick{display:flex;grid-area:pick;align-self:center;justify-content:center;padding:0}
  .rml-tbl .rmx-r td.c-main{display:block;grid-area:name;min-width:0}
  .rml-tbl .rmx-r td.c-desc{display:block;grid-area:desc;min-width:0}
  .rml-tbl .rmx-r td.c-amt{display:block;grid-area:amt;justify-self:end}
  .rml-tbl .rmx-r td.c-msub{display:block;grid-area:sub;min-width:0;color:var(--muted);font-size:calc(12.5px * var(--fz-tbl))}
  .rml-tbl .rmx-r td.c-st{display:block;grid-area:st;justify-self:end;align-self:end;text-align:right}
  .rml-tbl .rmx-r td.c-st .rmx-n2,.rml-tbl .rmx-r td.c-st .remit-pnl{display:none}
  .rml-tbl .rmx-r td.c-mpnl{display:block;grid-column:1 / -1;font-size:calc(12.5px * var(--fz-tbl))}
  .rml-tbl .rmx-r td .rmx-dk{display:none}
  .rml-tag.rml-noacct{display:inline-block}
  .rml-pk{min-width:44px;min-height:44px}
  /* 有勾選：表頭變成固定在底部分頁列上方的橫條 */
  .rml-tbl thead.is-sel{display:block;position:fixed;left:0;right:0;bottom:var(--rml-tabs, 0px);z-index:25;padding:6px 14px 8px;border-top:1px solid var(--line);background:var(--brand-light)}
  .rml-tbl thead.is-sel tr{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px}
  .rml-tbl thead.is-sel th{display:block;position:static;height:auto;padding:0;border-radius:0;background:none;text-align:left}
  .rml-tbl thead.is-sel th.c-pick{padding:0}
  .rml-tbl thead.is-sel .rml-pk-t{display:inline;font-size:calc(14px * var(--fz))}
  .rml-tbl thead.is-sel th.rml-selinfo{display:flex;flex:1 1 0;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:0 8px;min-width:0}
  .rml-selsum{margin-right:0}
  .rml-selinfo .rml-act{min-height:44px;margin-left:auto}
  .rml-tbl thead.is-sel th.rml-selgo{flex:1 1 100%;padding:0}
  .rml .rml-selgo .btn{width:100%}
  .rml.rmx-root.has-sel{padding-bottom:var(--rml-barh, 0px)}
}
`;

/** 「⋯」選單的 HTML。items:[{text, attrs（已 esc 過的屬性字串，例：data-act="skip" data-id="…"）, danger?, disabled?}]。選項一開始就在畫面結構裡（hidden），點「⋯」才展開 */
export function menuHtml(esc, label, items) {
  return `<span class="rmx-dw"><button type="button" class="rmx-dots" data-role="dots" aria-label="${esc(label)}" aria-haspopup="menu" aria-expanded="false">⋯</button>` +
    `<div class="rmx-menu" role="menu" hidden>${items.map((it) => `<button type="button" role="menuitem" class="rmx-mi${it.danger ? ' is-danger' : ''}" ${it.attrs || ''}${it.disabled ? ' disabled' : ''}>${esc(it.text)}</button>`).join('')}</div></span>`;
}

/** 讓 root 底下的「⋯」可以開關（點外面、按 Esc、再點一次都會關；靠近畫面邊緣時換方向展開）。回傳拆掉監聽的函式；沒有 DOM（單元測試的假環境）就什麼都不做 */
export function trackMenus(root) {
  if (typeof document === 'undefined' || typeof document.addEventListener !== 'function' || !root || typeof root.querySelectorAll !== 'function') return () => {};
  function closeAll(except) {
    root.querySelectorAll('.rmx-menu:not([hidden])').forEach((m) => {
      if (m === except) return;
      m.hidden = true;
      const b = m.parentNode && m.parentNode.querySelector('[data-role="dots"]');
      if (b) b.setAttribute('aria-expanded', 'false');
    });
  }
  function onDoc(e) {
    const dots = e.target.closest && e.target.closest('[data-role="dots"]');
    if (dots && root.contains(dots)) {
      const menu = dots.parentNode.querySelector('.rmx-menu');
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
    if (e && e.target && e.target.nodeType === 1 && e.target.closest && e.target.closest('.rmx-menu')) return;
    root.querySelectorAll('.rmx-menu:not([hidden])').forEach((m) => {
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

/** 手機底部會蓋住內容的固定列（平台分頁列）：回視窗底部扣掉它之後的可用下緣 */
function usableBottom() {
  let bottom = window.innerHeight;
  const n = document.querySelector('.m-tabs');
  if (n) {
    const cs = window.getComputedStyle(n);
    if (cs.display !== 'none' && cs.visibility !== 'hidden' && cs.position === 'fixed') {
      const r = n.getBoundingClientRect();
      if (r.height > 0 && r.top > window.innerHeight / 3 && r.top < bottom) bottom = r.top;
    }
  }
  return bottom;
}

/**
 * 把展開的選單放到「整個都在可視範圍內」的位置：先量按鈕與選單的實際大小，
 * 水平：預設右緣對齊按鈕右緣（向左展開），左邊放不下就改成左緣對齊按鈕左緣（向右展開），最後再夾進視窗；
 * 垂直：預設在按鈕下方，下方（扣掉手機底部分頁列）放不下就往上，兩邊都不夠就選空間大的那邊並限制高度、選單內自己捲。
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

/** 電腦版黏在最上面的分頁列有多高（表頭橫條要停在它下面）；沒有 DOM 回 0 */
export function stickyTop() {
  if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return 0;
  const n = document.querySelector('[data-role="view-nav"]');
  return n && window.getComputedStyle(n).position === 'sticky' ? n.offsetHeight : 0;
}
/** 手機底部分頁列占掉的高度（固定橫條要疊在它上面） */
export function bottomInset() {
  if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return 0;
  return Math.max(0, window.innerHeight - usableBottom());
}

/** 手機寬度（≤860px，同平台的手機斷點）；沒有 matchMedia（單元測試的假環境）一律當電腦 */
export function isMobile() {
  return typeof window !== 'undefined' && window && typeof window.matchMedia === 'function' && window.matchMedia('(max-width:860px)').matches;
}

/** 搜尋框（放大鏡＋輸入框） */
export function searchHtml(esc, id, value, placeholder) {
  return `<span class="rmx-searchw"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="9" cy="9" r="5.5"/><path d="M13.2 13.2L17 17"/></svg>` +
    `<input class="rmx-search" id="${esc(id)}" data-role="q" type="search" autocomplete="off" aria-label="${esc(placeholder)}" placeholder="${esc(placeholder)}" value="${esc(value)}"></span>`;
}

/** render() 整個重畫會丟掉搜尋框的游標：重畫後把焦點與游標位置放回去 */
export function restoreSearch(el, id, pos) {
  if (!el || typeof el.querySelector !== 'function') return;
  const inp = el.querySelector('#' + id);
  if (inp && typeof inp.focus === 'function') { inp.focus(); try { inp.setSelectionRange(pos, pos); } catch (err) { /* 有些輸入類型不支援，略過 */ } }
}

/**
 * 接搜尋框打字（匯款清單、例行款、廠商帳戶共用）。set(字) 只記下搜尋詞，draw() 才重畫。
 * 注音組字中不能重畫（會換掉輸入框、打斷組字）。選完字：字立刻記下，重畫排到下一輪——組字常常是「點別的地方」結束的，
 * 當場重畫會換掉正被按住的元素，那一下就沒了；所以按著滑鼠／手指、剛按開下拉、「⋯」開著時都先不畫。
 * busy()：render() 開頭用。組字中回 true（選完字那次一起補畫）；回 false＝這次就畫了，排著的那次取消。
 */
export function bindSearch(el, id, set, draw) {
  const doc = typeof document !== 'undefined' && typeof document.addEventListener === 'function' ? document : null;
  let box = null;    // 正在組字的輸入框
  let due = false;   // 有一次重畫排著
  let timer = 0;
  let down = false;  // 滑鼠／手指／筆按著（觸控與筆也會發 mousedown、mouseup）
  let sel = null;    // 剛按開的下拉：重畫會把它關掉
  const composing = () => !!box && el.querySelector('#' + id) === box;   // 輸入框已經不在畫面上就不算
  const later = () => { if (due) { clearTimeout(timer); timer = setTimeout(flush, 0); } };
  /** 重畫後焦點留在原本那個控制項（點擊、Tab 移過去的不搶回搜尋框）；那個控制項被濾掉了就給搜尋框後面第一個 */
  function flush() {
    if (!due || down || sel || composing() || el.querySelector('.rmx-menu:not([hidden])')) return;
    due = false;
    const inp = el.querySelector('#' + id);
    if (!inp) return;   // 畫面已經換成別的（讀取失敗…）
    const a = typeof document !== 'undefined' ? document.activeElement : null;
    if (a === inp) { const pos = a.selectionStart; draw(); restoreSearch(el, id, pos); return; }
    if (!a || !el.contains || !el.contains(a)) { draw(); return; }
    const key = a.id ? '#' + a.id : a.tagName.toLowerCase() + ['data-role', 'data-act', 'data-state', 'data-id', 'data-usum', 'data-pick', 'data-batch', 'data-tab']
      .map((n) => (a.hasAttribute(n) ? `[${n}="${a.getAttribute(n)}"]` : '')).join('');
    const nth = Array.from(el.querySelectorAll(key)).indexOf(a);
    draw();
    const same = el.querySelectorAll(key)[nth];
    if (same) { same.focus({ preventScroll: true }); return; }
    const all = Array.from(el.querySelectorAll('button,input,select,a[href],[tabindex]'));
    all.slice(all.indexOf(el.querySelector('#' + id)) + 1).some((x) => { x.focus({ preventScroll: true }); return document.activeElement === x; });
  }
  const typed = (e) => {
    const t = e.target;
    if (!t || !t.getAttribute || t.getAttribute('data-role') !== 'q') return;
    if (e.type === 'compositionstart') { box = t; return; }
    if (e.type === 'input' && (e.isComposing || box === t)) return;
    box = null;
    set(t.value);
    if (e.type === 'compositionend') { due = true; later(); return; }
    if (due) return;   // 剛選完字、重畫還排著：交給它
    const pos = t.selectionStart;
    draw();
    restoreSearch(el, id, pos);
  };
  const other = (e) => {
    if (e.type === 'mousedown') { down = true; sel = (e.target && e.target.closest && e.target.closest('select')) || null; return; }
    if (e.type === 'change' || e.type === 'focusout') { if (e.target !== sel) return; sel = null; } else down = false;
    later();
  };
  const types = ['input', 'compositionstart', 'compositionend'];
  const docTypes = ['mousedown', 'mouseup', 'pointerup', 'pointercancel', 'dragend', 'contextmenu', 'keydown', 'change', 'focusout'];
  types.forEach((n) => el.addEventListener(n, typed));
  if (doc) docTypes.forEach((n) => doc.addEventListener(n, other, true));
  return {
    busy: () => { if (composing()) return true; due = false; return false; },
    stop: () => {
      clearTimeout(timer);
      types.forEach((n) => el.removeEventListener(n, typed));
      if (doc) docTypes.forEach((n) => doc.removeEventListener(n, other, true));
    }
  };
}
/* ============ 五個分頁共用的「操作說明」連結（index.js 畫在分頁內容上面、靠右；點擊區至少 44×44） ============ */
const GUIDE_CSS = `
.remit-guide{display:flex;justify-content:flex-end;margin:-6px 0 4px}
.remit-guide-link{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-width:44px;min-height:44px;padding:0 8px;border-radius:10px;color:var(--brand);font-size:calc(14px * var(--fz));font-weight:600;line-height:1.4;text-decoration:none;white-space:nowrap}
.remit-guide-link svg{width:20px;height:20px;flex:0 0 auto}
.remit-guide-link:hover{background:color-mix(in srgb, var(--brand) 10%, transparent);text-decoration:none}
.remit-guide-link:focus-visible{outline:2px solid var(--brand);outline-offset:1px}
`;

export function ensureStyle() {
  if (typeof document === 'undefined' || document.getElementById('remit-style')) return;
  const st = document.createElement('style');
  st.id = 'remit-style';
  st.textContent = OLD_CSS + NEW_CSS + LIST_CSS + GUIDE_CSS;
  document.head.appendChild(st);
}
