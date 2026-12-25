/**
 * modules/eng-fees/style.js — 加盟店費用模組自己的樣式（搭配 style.js 的 STYLE 與 ext-style.js 的 EXT_STYLE 一起放進頁面；那兩份不動）。
 * 規矩同 style.js：class 一律 eng- 開頭、顏色只用平台變數、字級一律乘 --fz（列印版例外：列印不是螢幕，用 pt）、手機斷點 860px、
 * 可按的東西 ≥44px、:active 有回饋、:hover 包 @media (hover:hover)。手機 390 寬任何表格都不橫向捲動（改成上下兩行排）。
 * 列印版：@page 與「隱藏其他東西」在 print.js 的 PRINT_ROOT_CSS（只在列印的那一刻放進頁面）；這裡是版面本身。
 * 注意：列印時手機斷點不能用 max-width（列印的頁寬也小於 860），所以手機排法一律寫 @media screen and (max-width:860px)。
 */
'use strict';

const f = (n) => `calc(${n}px * var(--fz))`;
const PRESS = 'color-mix(in srgb, var(--ink) 6%, transparent)';

export const FEES_STYLE = `
/* ───────── 金額與提示 ───────── */
.eng-amt{font-variant-numeric:tabular-nums;white-space:nowrap}
.eng-diff{display:block;font-size:${f(13)};font-weight:600;line-height:1.4;color:var(--warn)}
.eng-docs-link{align-self:flex-start}

/* ───────── 清單上方：店與月份下拉、月份切換 ───────── */
.eng-fil{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;min-width:0}
.eng-root .eng-fil-s{display:block;width:100%;min-width:0;min-height:48px;margin:0;padding:0 10px;border:1px solid var(--line);border-radius:11px;background:var(--card);color:var(--ink);font-size:${f(15)};line-height:1.4}
.eng-mnav{display:flex;align-items:center;gap:8px;min-width:0}
.eng-mnav-b{flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;width:48px;height:48px;margin:0;padding:0;border:1px solid var(--line);border-radius:12px;background:var(--card);color:var(--ink);cursor:pointer}
.eng-mnav-b[disabled]{opacity:.35;cursor:default}
.eng-mnav-b:active:not([disabled]){background:${PRESS}}
.eng-mnav-t{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;align-items:center;text-align:center;line-height:1.4}
.eng-mnav-t b{font-size:${f(18)};font-weight:700}
.eng-mnav-t span{font-size:${f(14)};color:var(--muted);overflow-wrap:anywhere}

/* ───────── 費用表單的明細：一項一個小卡，上下排（手機不橫向捲動） ───────── */
.eng-lines{display:flex;flex-direction:column;gap:12px;min-width:0}
.eng-lns{display:flex;flex-direction:column;gap:14px;min-width:0}
.eng-ln{display:flex;flex-direction:column;gap:10px;min-width:0;padding:14px;border:1px solid var(--line);border-radius:12px}
.eng-ln-h{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:24px;font-size:${f(15)}}
.eng-ln-pk{margin-top:-2px}
.eng-ln-g{display:grid;grid-template-columns:minmax(0,1fr);gap:10px;min-width:0}
.eng-qty{display:flex;align-items:center;gap:6px;min-width:0}
.eng-qty .eng-in{flex:1 1 0;min-width:0;text-align:center}
.eng-qty-b{flex:0 0 48px;width:48px;height:48px;margin:0;padding:0;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink);font-size:${f(18)};font-weight:700;line-height:1;cursor:pointer}
.eng-qty-b:active{background:${PRESS}}
.eng-ln-d{margin:0;font-size:${f(13)};font-weight:600;line-height:1.4;color:var(--warn)}
.eng-ln-d[hidden]{display:none}
.eng-pi{display:flex;flex-direction:column;gap:8px;min-width:0;padding:10px;border:1px solid var(--line);border-radius:12px;background:var(--bg)}
.eng-pi[hidden]{display:none}
.eng-pi-list{display:flex;flex-direction:column;gap:6px;min-width:0;max-height:280px;overflow-y:auto}
.eng-pi-i{display:flex;flex-direction:column;align-items:flex-start;gap:1px;width:100%;min-height:48px;margin:0;padding:6px 12px;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink);text-align:left;cursor:pointer}
.eng-pi-i[hidden]{display:none}
.eng-pi-i:active{background:${PRESS}}
.eng-pi-n{font-size:${f(15)};font-weight:600;line-height:1.4;overflow-wrap:anywhere}
.eng-pi-s{font-size:${f(13)};color:var(--muted);line-height:1.4;overflow-wrap:anywhere}

/* ───────── 對帳單本體（畫面預覽與列印共用）：電腦是表格，手機每一項上下兩行 ───────── */
.eng-print-wrap{min-width:0}
.eng-print{min-width:0;padding:16px;background:var(--card);color:var(--ink);overflow:hidden}
.eng-print .eng-print-h{margin:0 0 10px;font-size:${f(20)};font-weight:700;line-height:1.3}
.eng-print-mark{margin:0 0 12px;padding:10px 14px;border:3px solid var(--warn);border-radius:8px;color:var(--warn);font-size:${f(22)};font-weight:800;letter-spacing:.08em;text-align:center;line-height:1.3}
.eng-print-mark.is-void{border-color:var(--danger);color:var(--danger)}
.eng-print .eng-print-meta{width:100%;margin:0 0 14px;border-collapse:collapse}
.eng-print .eng-print-meta th{width:96px;padding:3px 10px 3px 0;border:0;font-size:${f(14)};font-weight:600;color:var(--muted);text-align:left;vertical-align:top}
.eng-print .eng-print-meta td{padding:3px 0;border:0;font-size:${f(15)};line-height:1.5;overflow-wrap:anywhere}
.eng-print .eng-print-t{width:100%;border-collapse:collapse}
.eng-print .eng-print-t th{background:var(--bg);font-size:${f(13)};font-weight:600;color:var(--muted)}
.eng-print .eng-print-t td{overflow-wrap:anywhere}
.eng-print .eng-print-t td.is-right,.eng-print .eng-print-t th.is-right{text-align:right}
.eng-print .eng-print-t tr.is-fee td{background:var(--bg);font-weight:600}
.eng-print .eng-print-t tr.is-fee .s{font-weight:400;color:var(--muted)}
.eng-print .eng-print-t tr.is-sub td{font-weight:600}
.eng-print .eng-print-t tr.is-total td{font-size:${f(17)};font-weight:800}
.eng-print .eng-print-t tr.is-none td{color:var(--muted);text-align:center}
.eng-print-tax{margin:14px 0 0;font-size:${f(15)};font-weight:700}
.eng-print-note{margin:12px 0 0;min-height:72px;padding:8px 10px;border:1px solid var(--line);font-size:${f(14)};color:var(--muted)}
.eng-print-foot{margin:12px 0 0;font-size:${f(13)};color:var(--muted);line-height:1.5;overflow-wrap:anywhere}
.eng-print-sign{margin:28px 0 0;display:flex;flex-direction:column;gap:22px;font-size:${f(15)}}
.eng-print-sign p{margin:0;padding-bottom:6px;border-bottom:1px solid var(--line)}

@media screen and (max-width:860px){
  .eng-print .eng-print-t thead{display:none}
  .eng-print .eng-print-t,.eng-print .eng-print-t tbody{display:block}
  .eng-print .eng-print-t tr{display:grid;grid-template-columns:auto auto minmax(0,1fr);column-gap:14px;padding:8px 0;border-top:1px solid var(--line)}
  .eng-print .eng-print-t td{display:block;min-width:0;padding:0;border:0;font-size:${f(15)};line-height:1.5}
  .eng-print .eng-print-t td[data-l]::before{content:attr(data-l) " ";font-size:${f(13)};color:var(--muted)}
  .eng-print .eng-print-t tr.is-fee{padding:10px 8px;background:var(--bg)}
  .eng-print .eng-print-t tr.is-fee td{grid-column:1 / -1;background:none}
  .eng-print .eng-print-t tr.is-fee td.d{font-size:${f(13)};color:var(--muted)}
  .eng-print .eng-print-t tr.is-fee td.d::before{content:none}
  .eng-print .eng-print-t tr.is-item td.e{display:none}
  .eng-print .eng-print-t tr.is-item td.n{grid-column:1 / -1;font-weight:600}
  .eng-print .eng-print-t tr.is-item td.q{grid-column:1;grid-row:2;text-align:left}
  .eng-print .eng-print-t tr.is-item td.p{grid-column:2;grid-row:2;text-align:left}
  .eng-print .eng-print-t tr.is-item td.a{grid-column:3;grid-row:2;text-align:right;font-weight:600}
  .eng-print .eng-print-t tr.is-sub td.k,.eng-print .eng-print-t tr.is-total td.k{grid-column:1 / 3}
  .eng-print .eng-print-t tr.is-sub td.a,.eng-print .eng-print-t tr.is-total td.a{grid-column:3;text-align:right}
  .eng-print .eng-print-t tr.is-none td{grid-column:1 / -1}
}

/* ───────── 按下去的回饋、滑鼠停上去 ───────── */
@media (hover:hover){
  .eng-pi-i:hover,.eng-qty-b:hover,.eng-mnav-b:hover:not([disabled]){filter:brightness(.97)}
}
@media (min-width:861px){
  .eng-ln-g{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}
  .eng-fil{max-width:520px}
}

/* ───────── 列印版（A4 直式）：只在 body.eng-printing 時生效；字用 pt，不跟著畫面字級 ───────── */
@media print{
  #eng-print-root .eng-print{position:static !important;width:auto !important;padding:0 !important;background:#fff !important;color:#000 !important;overflow:visible !important;font-size:10.5pt}
  #eng-print-root .eng-print *{color:#000;font-size:inherit !important;visibility:visible}
  #eng-print-root .eng-print .eng-print-h{margin:0 0 6pt;font-size:16pt !important}
  #eng-print-root .eng-print .eng-print-mark{margin:0 0 8pt;padding:6pt 10pt;border:2.5pt solid #000;font-size:20pt !important;font-weight:800}
  #eng-print-root .eng-print .eng-print-meta{margin:0 0 10pt;width:auto}
  #eng-print-root .eng-print .eng-print-meta th{width:70pt;padding:1.5pt 8pt 1.5pt 0;color:#333;font-weight:600}
  #eng-print-root .eng-print .eng-print-meta td{padding:1.5pt 0}
  #eng-print-root .eng-print .eng-print-t{width:100%;border-collapse:collapse}
  #eng-print-root .eng-print .eng-print-t th,#eng-print-root .eng-print .eng-print-t td{padding:4pt 6pt;border:0.5pt solid #444;vertical-align:top}
  #eng-print-root .eng-print .eng-print-t thead{display:table-header-group}
  #eng-print-root .eng-print .eng-print-t th{background:#eee !important;font-weight:700;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  #eng-print-root .eng-print .eng-print-t tr{break-inside:avoid;page-break-inside:avoid}
  #eng-print-root .eng-print .eng-print-t tr.is-fee td{background:#f3f3f3 !important;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  #eng-print-root .eng-print .eng-print-t tr.is-total td{font-size:12pt !important;font-weight:800}
  #eng-print-root .eng-print .eng-print-tax{margin:8pt 0 0;font-weight:700}
  #eng-print-root .eng-print .eng-print-note{margin:8pt 0 0;min-height:60pt;border:0.5pt solid #444;padding:4pt 6pt}
  #eng-print-root .eng-print .eng-print-foot{margin:8pt 0 0;font-size:9pt !important;color:#444}
  #eng-print-root .eng-print .eng-print-sign{margin:24pt 0 0;gap:18pt}
  #eng-print-root .eng-print .eng-print-sign p{border-bottom:0.5pt solid #000}
}
`;
