/**
 * modules/eng-equip/style.js — 設備與保養模組自己的樣式（搭配 style.js 的 STYLE 與 ext-style.js 的 EXT_STYLE 一起放進頁面；那兩份不動）。
 * 規矩同 style.js：class 一律 eng- 開頭、顏色只用平台變數、字級一律乘 --fz、手機斷點 860px、可按的東西 ≥44px、:active 有回饋、:hover 包 @media (hover:hover)。
 * 顏色：逾期紅、今天與快到期橘、正常灰（到期標籤用 U.tag 的 is-bad／is-warn／is-mute；這裡只管「下次保養日」那一大塊）。
 */
'use strict';

const f = (n) => `calc(${n}px * var(--fz))`;

export const EQUIP_STYLE = `
/* ───────── 下次保養日那一大塊 ───────── */
.eng-eq-due{display:flex;flex-direction:column;gap:6px;padding:16px;min-width:0}
.eng-eq-due-k{font-size:${f(14)};color:var(--muted);line-height:1.4}
.eng-eq-due-d{font-size:${f(22)};font-weight:700;line-height:1.3;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.eng-eq-due-s{display:flex;align-items:center;flex-wrap:wrap;gap:6px 10px;font-size:${f(15)};line-height:1.45;color:var(--muted)}
.eng-eq-due.is-late .eng-eq-due-d{color:var(--danger)}
.eng-eq-due.is-soon .eng-eq-due-d{color:var(--warn)}
.eng-eq-d{font-variant-numeric:tabular-nums;white-space:nowrap}

/* ───────── 設備資料：左邊名稱、右邊內容（長的內容換行靠右） ───────── */
.eng-kv .eng-row{min-height:48px;padding-top:10px;padding-bottom:10px}
.eng-kv .eng-row-r{font-weight:400;overflow-wrap:anywhere}
`;
