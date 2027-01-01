/**
 * modules/remit/style.js — 匯款清單自己的樣式與小零件（由模組注入，platform 零改動；同 modules/staff/views/list-cards.js 的做法）
 * 兩段 CSS：
 *   OLD_CSS（.remit-*）：單位會計分頁、薪資分頁的表格仍用它（那兩頁沒改外觀；薪資只有頂部工具列換新樣式）。
 *   NEW_CSS（.rmx-*，根 class＝.rmx-root）：2026-12-23 改外觀——匯款清單、例行款、廠商帳戶的工具列、摘要、依付款日分段的表格、「⋯」選單。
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
.rmx-sel.is-unit{max-width:300px}
.rmx-sel:disabled{color:var(--muted);cursor:default}
.rmx-sel:focus-visible,.rmx-search:focus-visible,.rmx-segb:focus-visible,.rmx-dots:focus-visible,.rmx-chk:focus-within{outline:2px solid var(--brand);outline-offset:1px}
.rmx-searchw{position:relative;display:inline-flex;width:200px;max-width:100%;color:var(--muted)}
.rmx-searchw svg{position:absolute;left:11px;top:50%;width:16px;height:16px;margin-top:-8px;pointer-events:none}
.rmx-search{width:100%;height:38px;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink);font:inherit;font-size:calc(15px * var(--fz));padding:0 12px 0 34px;min-width:0}
.rmx-search::placeholder{color:var(--muted);opacity:1}
.rmx-seg{display:inline-flex;background:${H};border-radius:10px;padding:3px;gap:2px}
.rmx-segb{height:32px;padding:0 14px;border:0;border-radius:8px;background:none;color:var(--ink);font:inherit;font-size:calc(14px * var(--fz));font-weight:600;white-space:nowrap;cursor:pointer}
.rmx-segb:hover{background:rgba(255,255,255,.5)}
.rmx-segb[aria-pressed="true"]{background:var(--card);box-shadow:0 1px 3px rgba(0,0,0,.12)}
.rmx-grp{display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap}
.rmx-usum-h{padding:10px 14px;font-size:calc(13px * var(--fz));color:var(--muted);font-weight:600}
.rmx-usum-list{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(240px,100%),1fr))}
.rmx-usum-row{appearance:none;-webkit-appearance:none;display:block;width:100%;min-height:44px;padding:10px 14px;border:0;border-top:1px solid ${H};border-right:1px solid ${H};background:none;color:var(--ink);font:inherit;font-size:calc(14.5px * var(--fz));font-variant-numeric:tabular-nums;text-align:left;overflow-wrap:anywhere;cursor:pointer}
.rmx-usum-row:hover{background:var(--bg)}
.rmx-usum-row[aria-pressed="true"]{background:var(--bg);box-shadow:inset 4px 0 0 var(--brand);font-weight:700}
.rmx-usum-row:focus-visible{outline:2px solid var(--brand);outline-offset:-2px}
.rmx-end{display:flex;align-items:center;gap:10px;margin-left:auto}
.rmx-sumbar{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.rmx-tbl td .tag{white-space:nowrap}
.rmx-tbl.no-st th.c-st,.rmx-tbl.no-st td.c-st{display:none}
.rmx-chk{display:inline-flex;align-items:center;gap:7px;height:38px;padding:0 12px;border:1px solid var(--line);border-radius:10px;background:var(--card);font-size:calc(14.5px * var(--fz));font-weight:600;white-space:nowrap;cursor:pointer}
.rmx-chk input{margin:0;width:16px;height:16px}
.rmx-chk label{cursor:pointer}
.rmx-mo{display:inline-flex;align-items:center;gap:6px}
.rmx-mo[hidden]{display:none}
.rmx-lbl{font-size:calc(13px * var(--fz));color:var(--muted);white-space:nowrap}
.rmx-hint{margin:0;font-size:calc(13px * var(--fz));color:var(--muted);line-height:1.5}
.rmx-warnbar{margin:0;padding:9px 14px;border-radius:10px;background:var(--warn-light);color:var(--warn);font-size:calc(13.5px * var(--fz));font-weight:600}

/* ---- 摘要四格 ---- */
.rmx-card{background:var(--card);border-radius:14px;box-shadow:var(--shadow);overflow:hidden;min-width:0}
.rmx-kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr))}
.rmx-kpi{padding:14px 18px;border-left:1px solid ${H};min-width:0}
.rmx-kpi:first-child{border-left:0}
.rmx-k{font-size:calc(13px * var(--fz));color:var(--muted)}
.rmx-v{font-size:calc(24px * var(--fz));font-weight:700;line-height:1.35;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.rmx-v.is-bad{color:var(--danger)}
.rmx-s{font-size:calc(12.5px * var(--fz));color:var(--muted);min-height:1.3em;overflow-wrap:anywhere}

/* ---- 表格（依付款日分段） ---- */
.rmx-scroll{overflow-x:auto;-webkit-overflow-scrolling:touch}
.rmx-tbl{width:100%;border-collapse:collapse;font-size:calc(14.5px * var(--fz-tbl));font-variant-numeric:tabular-nums}
.rmx-tbl th{font-size:calc(12.5px * var(--fz-tbl));color:var(--muted);text-align:left;font-weight:600;padding:10px 14px;border-bottom:1px solid ${H};white-space:nowrap}
.rmx-tbl td{padding:11px 14px;border-top:1px solid ${H};vertical-align:middle;overflow-wrap:anywhere}
.rmx-tbl th.num,.rmx-tbl td.num{text-align:right;white-space:nowrap}
.rmx-tbl td.nw{white-space:nowrap}
.rmx-tbl tr.rmx-sg td{background:var(--bg);font-size:calc(13px * var(--fz-tbl));color:var(--muted);font-weight:600;padding:8px 14px;border-top:1px solid ${H}}
.rmx-sgh{display:block;font-weight:400;font-size:calc(12.5px * var(--fz-tbl));margin-top:2px;overflow-wrap:anywhere}
.rmx-tbl tr.rmx-sg.is-overdue td{color:var(--danger)}
.rmx-tbl tbody tr:first-child td{border-top:0}
.rmx-tbl .rmx-r:hover{background:var(--bg)}
.rmx-tbl .rmx-r.is-click{cursor:pointer}
.rmx-tbl .rmx-r:focus-visible{outline:2px solid var(--brand);outline-offset:-2px}
.rmx-tbl .rmx-r.is-off td{color:var(--muted)}
.rmx-tbl .rmx-r.is-off td:not(.c-act){opacity:.62}
.rmx-tbl td.c-desc{min-width:8em}
.rmx-nw{white-space:nowrap}
.rmx-n1{font-weight:700;overflow-wrap:anywhere}
.rmx-n2{font-size:calc(13px * var(--fz-tbl));color:var(--muted);line-height:1.5;overflow-wrap:anywhere}
.rmx-bank{font-size:calc(12.5px * var(--fz-tbl));color:var(--muted);line-height:1.5;overflow-wrap:anywhere}
.rmx-bank b{font-weight:700;color:var(--ink)}
.rmx-due{color:var(--danger);font-weight:700}
.rmx-pill{display:inline-block;font-size:calc(12px * var(--fz-tbl));font-weight:700;border-radius:6px;padding:2px 7px;margin-left:6px;white-space:nowrap;background:${H};color:var(--muted);vertical-align:middle}
.rmx-pill.is-bad{background:var(--danger-light);color:var(--danger)}
.rmx-pill.is-warn{background:var(--warn-light);color:var(--warn)}
.rmx-pill.is-info{background:var(--bg);color:var(--ink)}
.rmx-tbl .remit-pnl{font-size:calc(12.5px * var(--fz-tbl));margin-top:3px;max-width:24em}
.rmx-mob{display:none}
.rmx-mpnl{color:var(--danger);font-weight:700}
.rmx-tbl td.c-act{width:1%;white-space:nowrap}
.rmx-acts{display:flex;align-items:center;justify-content:flex-end;gap:4px}
.rmx-main{height:34px;padding:0 12px;white-space:nowrap}
.rmx-pick{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 14px;border-bottom:1px solid ${H}}
.rmx-pick .rmx-pick-sum{flex:1 1 auto;font-weight:700;font-variant-numeric:tabular-nums}
.rmx-pick .btn{min-height:44px}
.rmx-pick.is-none .rmx-pick-sum,.rmx-pick.is-none .btn{visibility:hidden}
.rmx-tbl th.c-pick,.rmx-tbl td.c-pick{width:1%;padding-left:6px;padding-right:0}
.rmx-pk{display:flex;align-items:center;justify-content:center;min-width:36px;min-height:40px;cursor:pointer}
.rmx-pk input{margin:0;width:18px;height:18px}
.rmx-note{margin:0;padding:10px 14px;font-size:calc(13px * var(--fz));color:var(--muted);border-top:1px solid ${H}}
.rmx-empty{padding:40px 16px;text-align:center;color:var(--muted);margin:0}
.rmx-load{padding:28px 16px;text-align:center;color:var(--muted)}
.rmx-tbl .c-msub,.rmx-tbl .c-mpnl,.rmx-tbl td.c-mo{display:none}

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
  /* 861–1100：「來源」欄照常顯示；空間不夠就讓字折成兩行（太長才截成「…」，滑鼠移上去看全名），整張表盡量塞得進視窗、不用左右捲 */
  .rmx-tbl th.c-src,.rmx-tbl td.c-src{padding-left:6px;padding-right:6px;white-space:normal}
  .rmx-tbl td.c-src .rmx-srct{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;overflow-wrap:anywhere;line-height:1.35;text-wrap:balance}
}
/* 861–1439：比改版前多兩欄，有「狀態」欄（已匯款）時會塞不下 → 欄距收窄、匯款日與損益說明可以折行 */
@media (min-width:861px) and (max-width:1439px){
  .rmx-tbl td,.rmx-tbl th{padding-left:8px;padding-right:8px}
  .rmx-tbl td.c-st .tag-ok{display:inline-block;white-space:normal;text-align:center;border-radius:8px}   /* 「已匯款」與日期可分兩行；日期不拆（.rmx-nw） */
  .rmx-tbl td.c-st .remit-pnl{max-width:9em}
  .rmx-tbl:not(.no-st) .rmx-acts{flex-direction:column;align-items:flex-end;gap:2px}
}
@media (min-width:1181px){.rmx-tbl .rmx-bank b{white-space:nowrap}}
/* 861–1180（側欄還在、表格框只剩 550～860px）：年份自己一行、「希望付款日」可折行、主按鈕與「⋯」上下排，保住金額與按鈕 */
@media (min-width:861px) and (max-width:1180px){
  .rmx-tbl td,.rmx-tbl th{padding-left:4px;padding-right:4px}
  .rmx-tbl th.c-src,.rmx-tbl td.c-src{padding-left:3px;padding-right:3px}
  .rmx-tbl th{white-space:normal;min-width:calc(2.2em + 8px)}   /* 表頭最多折成兩行，不會一字一行 */
  .rmx-tbl th.c-pick{min-width:0}
  .rmx-tbl th.num{white-space:nowrap}
  .rmx-pk{min-width:28px}
  .rmx-y{display:block;font-size:calc(12px * var(--fz-tbl));font-weight:400;color:var(--muted)}
  .rmx-tbl td.c-pay .rmx-n2{white-space:normal;width:3.2em;font-size:calc(11px * var(--fz-tbl));line-height:1.35}
  .rmx-tbl td.c-desc{min-width:5.5em}
  .rmx-tbl td.c-main{min-width:8.5em}
  .rmx-acts{flex-direction:column;align-items:flex-end;gap:2px}
  .rmx-main{padding:0 6px;font-size:calc(13.5px * var(--fz-tbl))}
  /* 表格框仍放不下時（特大字、看已匯款）只有表格左右捲，按鈕固定在右緣；選單打開的那格要蓋在其他列上面 */
  .rmx-tbl .rmx-r td.c-act{position:sticky;right:0;z-index:1;background:var(--card)}
  .rmx-tbl .rmx-r:hover td.c-act{background:var(--bg)}
  .rmx-tbl .rmx-r td.c-act:has([aria-expanded="true"]){z-index:3}
}
@media (min-width:861px) and (max-width:960px){
  .rmx-tbl{font-size:calc(13.5px * var(--fz-tbl))}
  .rmx-tbl td.c-main{min-width:7.5em}
  .rmx-tbl td.c-desc{min-width:5em}
  .rmx-tbl th.c-pick,.rmx-tbl td.c-pick{padding-left:2px}
  .rmx-tbl td.c-amt .tag,.rmx-tbl td.c-src .tag{padding-left:3px;padding-right:3px}
  .rmx-tbl td.c-st .tag-ok{padding-left:2px;padding-right:2px}
  .rmx-tbl td.c-st .tag-warn{padding-left:4px;padding-right:4px}
  .rmx-tbl td.c-st{padding-left:3px;padding-right:3px}
}
@media (max-width:860px){
  .rmx-bar{gap:8px}
  .rmx-searchw{flex:1 1 100%;width:100%}
  .rmx-bar .rmx-selw{flex:1 1 130px}
  .rmx-bar .rmx-selw.is-unit{flex-basis:260px}
  .rmx-bar .rmx-sel,.rmx-bar .rmx-sel.is-unit{width:100%;max-width:100%}
  .rmx-sp{display:none}
  .rmx-end{margin-left:0;flex:1 1 100%}
  .rmx-end .btn{flex:1 1 0}
  .rmx-seg{width:100%}
  .rmx-segb{flex:1 1 0;padding:0 6px}
  .rmx-usum-list{max-height:40vh;overflow-y:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch}
  .rmx-grp{width:100%}
  .rmx-grp .rmx-seg{flex:1 1 200px;width:auto}
  .rmx-kpis{grid-template-columns:repeat(2,minmax(0,1fr))}
  .rmx-kpi{padding:10px 12px}
  .rmx-kpi:nth-child(odd){border-left:0}
  .rmx-kpi:nth-child(n+3){border-top:1px solid ${H}}
  .rmx-v{font-size:calc(19px * var(--fz))}
  .rmx-menu{min-width:168px}
  .rmx-mi{height:46px}
  .rmx-tbl,.rmx-tbl tbody{display:block}
  .rmx-tbl thead{display:none}
  .rmx-tbl tr{display:block}
  .rmx-tbl tr.rmx-sg td{display:block}
  .rmx-tbl tr.rmx-r{display:grid;grid-template-columns:minmax(0,1fr) auto;grid-template-areas:"name amt" "desc desc" "sub st";gap:3px 10px;align-items:center;padding:11px 14px;border-top:1px solid ${H};cursor:pointer}
  .rmx-tbl tbody tr:first-child{border-top:0}
  .rmx-tbl tr.rmx-r td{display:none;padding:0;border:0}
  .rmx-tbl tr.rmx-r td.c-main{display:block;grid-area:name}
  .rmx-tbl tr.rmx-r td.c-main .rmx-dk{display:none}
  .rmx-tbl tr.rmx-r td.c-desc{display:block;grid-area:desc;min-width:0}
  .rmx-tbl tr.rmx-r td.c-desc .rmx-dk{display:none}
  .rmx-tbl tr.rmx-r td.c-amt{display:block;grid-area:amt;font-weight:700;text-align:right}
  .rmx-tbl tr.rmx-r td.c-msub{display:block;grid-area:sub;font-size:calc(13px * var(--fz-tbl));color:var(--muted);overflow-wrap:anywhere}
  .rmx-tbl tr.rmx-r td.c-st{display:block;grid-area:st;text-align:right}
  .rmx-tbl tr.rmx-r td.c-st .rmx-dk,.rmx-tbl tr.rmx-r td.c-st .rmx-n2,.rmx-tbl tr.rmx-r td.c-st .remit-pnl{display:none}
  .rmx-tbl tr.rmx-r td.c-mpnl{display:block;grid-column:1 / -1;font-size:calc(12.5px * var(--fz-tbl))}
  .rmx-pick .btn{flex:1 1 100%}
  .rmx-tbl tr.rmx-r.has-pick{grid-template-columns:44px minmax(0,1fr) auto;grid-template-areas:"pick name amt" "pick desc desc" "pick sub st";padding-left:4px}
  .rmx-tbl tr.rmx-r td.c-pick{display:flex;grid-area:pick;align-self:stretch;width:auto}
  .rmx-pk{flex:1 1 0;min-width:44px;min-height:44px}
  .rmx-note{display:none}
  .rmx-mob{display:inline-block}
  .rmx-tbl tr.rmx-r td.c-st .tag{margin:0}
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
export function ensureStyle() {
  if (typeof document === 'undefined' || document.getElementById('remit-style')) return;
  const st = document.createElement('style');
  st.id = 'remit-style';
  st.textContent = OLD_CSS + NEW_CSS;
  document.head.appendChild(st);
}
