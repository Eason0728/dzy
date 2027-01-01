/**
 * modules/eng-shared/ext-style.js — 第二～四批專用的樣式（搭配 style.js 的 STYLE 一起放進頁面；style.js 不動）。
 * 規矩同 style.js：class 一律 eng- 開頭、顏色只用平台變數、字級一律乘 --fz、手機斷點 860px、可按的東西 ≥44px、:active 有回饋、:hover 包 @media (hover:hover)。
 * 內容：五站進度條與報修頁用的小零件（第二批）、選店／選廠商格子、欄位錯誤紅框、費用明細表（第三批）、對帳單列印版（第三批）、設備到期標籤（第四批）。
 */
'use strict';

const f = (n) => `calc(${n}px * var(--fz))`;
const H = 'var(--hairline, var(--line))';
const SOFT = 'var(--ma-soft, var(--hairline, var(--line)))';
const PRESS = 'color-mix(in srgb, var(--ink) 6%, transparent)';

/** 試用期「測試中」提示條的加強版（加盟店費用、設備與保養用）：黏在頂端、往下捲也看得到、框線清楚。--eng-top 由 ui.js fitFooter 在電腦版量分頁列高度 */
export const TEST_BAR_STYLE = `
.eng-root p.eng-test{position:sticky;top:var(--eng-top, calc(var(--m-bar-h, 0px) + var(--m-nav-h, 0px)));z-index:3;padding:10px 14px;border:1.5px solid var(--warn);background:var(--warn-light);color:var(--ink);font-weight:700}
`;

export const EXT_STYLE = `
/* ───────── 五站進度條（報修單）：五小段，走過的綠、現在這站主色、還沒到灰 ───────── */
.eng-stbar{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:4px;padding:2px 0}
.eng-stbar i{display:block;height:8px;border-radius:99px;background:${SOFT}}
.eng-stbar i.is-done{background:var(--ok)}
.eng-stbar i.is-now{background:var(--brand)}
.eng-stbar.is-void i{background:${SOFT}}
.eng-st-now{display:flex;align-items:baseline;justify-content:space-between;gap:8px 12px;flex-wrap:wrap;margin:0 0 8px}
.eng-st-now b{font-size:${f(18)};font-weight:700;line-height:1.4}
.eng-st-now span{font-size:${f(14)};color:var(--muted)}

/* ───────── 文字：保留使用者打的換行 ───────── */
.eng-pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:${f(15)};line-height:1.6}
.eng-meta{font-size:${f(14)};color:var(--muted);line-height:1.5;overflow-wrap:anywhere}
.eng-wd{margin:6px 0 0;font-size:${f(13)};color:var(--muted);line-height:1.5}
.eng-tel{display:inline-flex;align-items:center;gap:6px;min-height:44px;color:var(--brand);font-weight:600;text-decoration:none;font-variant-numeric:tabular-nums}
.eng-tel .eng-ic{width:19px;height:19px}
.eng-tel:active{opacity:.55}
.eng-vend{display:flex;flex-direction:column;gap:2px;padding:14px 16px}
.eng-vend-n{font-size:${f(17)};font-weight:700;line-height:1.4;overflow-wrap:anywhere}
.eng-vend-s{font-size:${f(14)};color:var(--muted);line-height:1.5;overflow-wrap:anywhere}

/* ───────── 選店、選廠商：格子。手機一列一個、電腦一列三個；選中是淡藍底 ───────── */
.eng-pick{display:flex;flex-direction:column;gap:10px;min-width:0}
.eng-pick-g{display:flex;flex-direction:column;gap:6px;min-width:0}
.eng-pick-b{margin:6px 0 0;font-size:${f(13)};font-weight:700;color:var(--muted);line-height:1.5}
.eng-pickg{display:grid;grid-template-columns:minmax(0,1fr);gap:8px;min-width:0}
.eng-pickg .eng-chip{display:flex;flex-direction:column;align-items:flex-start;justify-content:center;gap:2px;width:100%;min-height:48px;padding:6px 14px;border-radius:12px;text-align:left;white-space:normal;line-height:1.4;overflow-wrap:anywhere}
.eng-pickg .eng-chip small{font-size:${f(13)};font-weight:400;color:var(--muted);line-height:1.4}
.eng-pickg .eng-chip.is-on small{color:inherit;opacity:.85}
.eng-pick-new{display:inline-flex;align-items:center;min-height:24px;margin-left:6px;padding:0 6px;border-radius:6px;background:var(--brand-light);color:var(--brand);font-size:${f(13)};font-weight:600;line-height:1.4}
.eng-pick-none{padding:12px 4px;font-size:${f(14)};color:var(--muted)}
.eng-pick-fall{margin:0 0 8px;font-size:${f(13)};color:var(--muted);line-height:1.5}
.eng-pick-fall[hidden]{display:none}
/* 一般 p 的 padding 被 style.js 的「.eng-root :is(h2,h3,p…){padding:0}」壓掉了：空狀態那行字貼著卡片邊，這裡補回來（只在第二批以後的模組有效） */
.eng-root p.eng-none{padding:20px 16px}

/* ───────── 必填標示 ───────── */
.eng-req{margin-left:6px;font-size:${f(13)};font-weight:600;color:var(--danger)}

/* ───────── 選店格子裡的品牌標題獨立一整列（不佔按鈕格，不然同店名會認錯品牌） ───────── */
.eng-pickg .eng-pick-b{grid-column:1 / -1}

/* ───────── 上線準備：預設收合，標題那一列就是開關 ───────── */
.eng-launch-d > summary{display:block;list-style:none;min-height:44px;cursor:pointer}
.eng-launch-d > summary::-webkit-details-marker{display:none}
.eng-launch-d > summary h3{display:flex;align-items:center;gap:6px}
.eng-launch-chev{display:inline-flex}
.eng-launch-chev .eng-ic{width:18px;height:18px}
.eng-launch-d[open] .eng-launch-chev{transform:rotate(90deg)}
.eng-root .eng-launch p.eng-scope{margin-top:8px;font-size:${f(14)}}

/* ───────── 欄位錯誤：紅框＋一行白話 ───────── */
.eng-field-e{margin:6px 0 0;font-size:${f(14)};font-weight:600;color:var(--danger);line-height:1.45}
.eng-field.is-err .eng-chips,.eng-field.is-err .eng-up,.eng-field.is-err .eng-pickg{padding:6px;border-radius:12px;box-shadow:0 0 0 1.5px var(--danger)}

/* ───────── 底部提示條（平台 toast）還在時，頁面底部多留一段空間，不蓋住最後一段內容 ───────── */
body:has(.toast-stack .toast) .eng-root{padding-bottom:calc(76px * var(--fz))}
@media (max-width:860px) and (min-height:501px){
  body:has(.toast-stack .toast) .eng-root:has(.eng-foot){padding-bottom:calc(var(--eng-foot-h, 67px) + 4px + 76px * var(--fz))}
}

/* 手機：提示條改貼在頂列與分頁列的下面，並在頁面最上面留出同高的空間——頁面捲在最上面時，提示條不會蓋住畫面下方的「下一步」按鈕或第一列內容
   （開放前修正 F10；上面「底部多留空間」那兩條照舊，捲到最底時也不被蓋）。電腦版（>860）照平台原本的右下角 */
@media (max-width:860px){
  body:has(.eng-root) .toast-stack{top:calc(var(--m-bar-h, 0px) + var(--m-nav-h, 0px) + 8px);bottom:auto}
  body:has(.toast-stack .toast) .eng-root{padding-top:calc(64px * var(--fz))}
}

/* ───────── 下一步按鈕那一塊 ───────── */
.eng-next{display:flex;flex-direction:column;gap:6px;padding:14px 16px}
.eng-next-t{font-size:${f(14)};color:var(--muted);line-height:1.5}
.eng-next .eng-acts{margin-top:2px}
.eng-vsum{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
.eng-vend-b{display:flex;flex-direction:column;gap:6px;align-items:flex-start}
.eng-set{display:flex;flex-direction:column;gap:8px;margin:0 0 14px}
.eng-tail{margin-top:4px;padding:0 4px}

/* ───────── 設備到期標籤（第四批） ───────── */
.eng-due{display:inline-flex;align-items:center;min-height:24px;padding:0 8px;border-radius:6px;font-size:${f(13)};font-weight:600;line-height:1.4;white-space:nowrap}
.eng-due.is-late{background:var(--danger-light);color:var(--danger)}
.eng-due.is-today{background:var(--warn-light);color:var(--warn)}
.eng-due.is-soon{background:var(--brand-light);color:var(--brand)}

/* ───────── 整列是連結（a，不是 button；連到別的模組：報修詳情的設備、設備卡的報修紀錄） ───────── */
.eng-rlink{text-decoration:none;color:inherit;cursor:pointer}
.eng-rlink:active{background:${PRESS}}
@media (hover:hover){
  .eng-rlink:hover{background:var(--bg)}
}

/* ───────── 費用明細表（第三批）：電腦是表格，手機每一項上下兩行排，不橫向捲動 ───────── */
.eng-ft{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
.eng-ft th{padding:8px 12px;border-bottom:1px solid ${H};font-size:${f(13)};font-weight:600;color:var(--muted);text-align:left}
.eng-ft td{padding:10px 12px;border-top:1px solid ${H};font-size:${f(15)};line-height:1.45;vertical-align:top;overflow-wrap:anywhere}
.eng-ft .is-right{text-align:right;white-space:nowrap}
@media (max-width:860px){
  .eng-ft thead{display:none}
  .eng-ft,.eng-ft tbody,.eng-ft tr,.eng-ft td{display:block}
  .eng-ft tr{padding:8px 0;border-top:1px solid ${H}}
  .eng-ft td{padding:2px 16px;border:0}
  .eng-ft .is-right{text-align:left}
}

/* ───────── 對帳單列印版（第三批）：瀏覽器列印，只印 .eng-print ───────── */
.eng-print{padding:16px;background:var(--card);color:var(--ink)}
.eng-print h2{margin:0 0 8px;font-size:${f(20)};font-weight:700}
.eng-print table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
.eng-print th,.eng-print td{padding:8px 10px;border:1px solid var(--line);font-size:${f(14)};text-align:left;vertical-align:top}
.eng-print .is-right{text-align:right}
.eng-print tr{break-inside:avoid}
@media print{
  body *{visibility:hidden}
  .eng-print,.eng-print *{visibility:visible}
  .eng-print{position:absolute;left:0;top:0;width:100%;padding:0}
  .eng-print tr{break-inside:avoid}
}

/* ───────── 按下去的回饋、滑鼠停上去 ───────── */
.eng-pickg .eng-chip:active{background:${PRESS}}
@media (hover:hover){
  .eng-pickg .eng-chip:hover{filter:brightness(.97)}
}
@media (min-width:861px){
  .eng-pickg{grid-template-columns:repeat(3,minmax(0,1fr))}
  .eng-vsum{grid-template-columns:repeat(4,minmax(0,1fr))}
}
`;
