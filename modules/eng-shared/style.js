/**
 * modules/eng-shared/style.js — 工程部門共用零件的樣式（搭配 ui.js，用法看 redesign/KIT.md）。
 *
 * 規矩（照 house-platform.md 第 6 節）：
 * - class 一律 eng- 開頭，狀態用 is-；顏色只用平台變數；字級一律乘 --fz；手機斷點 860px。
 * - 零件只出現在頁面（.eng-root）裡；要蓋過平台 class（.btn、.input）的才用 SC 這個範圍。
 * - 手機上可以按的東西高度一律 44px 以上：看起來比較小的（膠囊 36、打勾圓圈 26）是「按鈕本身 44、裡面畫小的」。
 */
'use strict';

const H = 'var(--hairline, var(--line))';                              // 列與列之間的細線
const SOFT = 'var(--ma-soft, var(--hairline, var(--line)))';           // 淡灰底：膠囊、切換鈕的軌道、縮圖
const PRESS = 'color-mix(in srgb, var(--ink) 6%, transparent)';        // 按下去的底色回饋
const FAINT = 'color-mix(in srgb, var(--muted) 52%, transparent)';     // 很淡的灰：右箭頭、空心圈
const SC = '.eng-root';
const f = (n) => `calc(${n}px * var(--fz))`;

export const STYLE = `
/* ───────── 根、共用 ───────── */
.eng-root{display:flex;flex-direction:column;gap:12px;min-width:0;max-width:1080px;color:var(--ink);font-size:${f(15)};line-height:1.5}
${SC} :is(h2,h3,p,ol,ul){margin:0;padding:0}
${SC} b{font-weight:600}
.eng-bad{color:var(--danger)}
.eng-muted{color:var(--muted)}
.eng-good{color:var(--ok)}
.eng-num{font-variant-numeric:tabular-nums}
.eng-ic{display:block;flex:none;width:24px;height:24px}
${SC} :is(button,a,[role="button"],[tabindex]){-webkit-tap-highlight-color:transparent;touch-action:manipulation}
${SC} :is(button,a,[role="button"],input,select,textarea):focus-visible{outline:2px solid var(--brand);outline-offset:2px}

/* ───────── 返回列：細箭頭＋文字，不是按鈕的樣子 ───────── */
.eng-back{display:inline-flex;align-items:center;align-self:flex-start;gap:1px;min-height:44px;margin:-8px 0 -8px -6px;padding:0 12px 0 0;border:0;border-radius:10px;background:none;color:var(--brand);font-size:${f(15)};font-weight:600;line-height:1.3;text-align:left;cursor:pointer}
.eng-back .eng-ic{width:22px;height:22px}
.eng-back:active{opacity:.55}

/* ───────── 一句現況、頁標題、小灰標 ───────── */
.eng-hl{display:flex;flex-direction:column;min-width:0;padding:2px 0}
.eng-hl-n{margin:0 0 2px;font-size:${f(15)};font-weight:600;line-height:1.4;overflow-wrap:anywhere}
.eng-hl-t{font-size:${f(22)};font-weight:700;line-height:1.35;overflow-wrap:anywhere;text-wrap:balance}
.eng-hl-s{margin-top:4px;font-size:${f(14)};color:var(--muted);line-height:1.5;overflow-wrap:anywhere}
.eng-hl-s + .eng-hl-s{margin-top:0}
.eng-pt{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px 12px;min-width:0}
.eng-pt-t{font-size:${f(18)};font-weight:700;line-height:1.35;overflow-wrap:anywhere}
.eng-lead{min-width:0;margin-top:-8px}
.eng-lead-m{font-size:${f(15)};line-height:1.5;overflow-wrap:anywhere}
.eng-lead-s{font-size:${f(14)};color:var(--muted);line-height:1.5;overflow-wrap:anywhere}
.eng-pt-r{display:flex;align-items:center;gap:8px 16px;flex-wrap:wrap;margin-left:auto}
.eng-lab{display:flex;align-items:baseline;justify-content:space-between;gap:12px;min-width:0;margin:8px 0 -4px;padding:0 16px;font-size:${f(13)};font-weight:600;color:var(--muted);line-height:1.5}
.eng-lab > span:first-child{min-width:0;overflow-wrap:anywhere}
.eng-lab-r{flex:0 0 auto;font-weight:400}

/* ───────── 白卡 ───────── */
.eng-card{min-width:0;border-radius:14px;background:var(--card);overflow:hidden}
.eng-pad{padding:14px 16px}
.eng-card > .eng-foot-line{display:flex;align-items:baseline;justify-content:space-between;flex-wrap:wrap;gap:4px 12px;padding:12px 16px;border-top:1px solid ${H};font-size:${f(14)};color:var(--muted)}

/* ───────── 清單的一列 ───────── */
.eng-row{position:relative;display:grid;grid-template-columns:auto minmax(0,1fr) fit-content(56%) auto;align-items:baseline;align-content:center;width:100%;min-height:56px;margin:0;padding:12px 16px;border:0;border-top:1px solid ${H};border-radius:0;background:none;color:inherit;font:inherit;text-align:left}
.eng-card > .eng-row:first-child,.eng-td-m > .eng-row{border-top:0}
.eng-row-lead{grid-column:1;grid-row:1 / span 2;align-self:start;display:flex;margin-right:12px}
.eng-row-t{grid-column:2;grid-row:1;min-width:0;font-size:${f(16)};font-weight:600;line-height:1.4;overflow-wrap:anywhere}
.eng-row-t.is-bad{color:var(--danger)}
.eng-row-s{grid-column:2;grid-row:2;min-width:0;margin-top:2px;font-size:${f(14)};color:var(--muted);line-height:1.45;overflow-wrap:anywhere}
.eng-row-r{grid-column:3;grid-row:1;margin-left:12px;font-size:${f(15)};font-weight:600;line-height:1.4;font-variant-numeric:tabular-nums;text-align:right}
.eng-row-r2{grid-column:3;grid-row:2;justify-self:end;margin:2px 0 0 12px;font-size:${f(14)};color:var(--muted);line-height:1.45;font-variant-numeric:tabular-nums;text-align:right}
.eng-row-chev{grid-column:4;grid-row:1 / span 2;align-self:center;width:18px;height:18px;margin:0 -6px 0 6px;color:${FAINT}}
.eng-row-chev .eng-ic{width:18px;height:18px}
.eng-row-below{grid-column:1 / -1;grid-row:3;display:flex;flex-direction:column;gap:10px;min-width:0;margin-top:10px}
.eng-tr .eng-row-below{margin-top:2px}
.eng-row-todo{font-size:${f(14)};color:var(--muted);line-height:1.45;font-variant-numeric:tabular-nums}
.eng-row.is-act{min-height:62px;cursor:pointer}
.eng-row.is-act:active{background:${PRESS}}
.eng-row.is-act:focus-visible{outline-offset:-2px}
.eng-row.is-sel{background:var(--brand-light)}
.eng-row:has(.eng-row-lead .eng-check.is-on) .eng-row-t{color:var(--muted);font-weight:400}

/* ───────── 卡內灰色分段帶 ───────── */
.eng-band{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:36px;padding:7px 16px;border-top:1px solid ${H};background:var(--bg);font-size:${f(13)};font-weight:600;color:var(--muted);line-height:1.5}
.eng-card > .eng-band:first-child{border-top:0}
.eng-band > span:first-child{min-width:0;overflow-wrap:anywhere}
.eng-band-r{flex:0 0 auto;font-weight:400;font-variant-numeric:tabular-nums}

/* ───────── 例外標籤 ───────── */
.eng-tag{display:inline-flex;align-items:center;min-height:24px;padding:0 8px;border-radius:6px;font-size:${f(13)};font-weight:600;line-height:1.4;white-space:nowrap;vertical-align:middle}
.eng-tag.is-bad{background:var(--danger-light);color:var(--danger)}
.eng-tag.is-warn{background:var(--warn-light);color:var(--warn)}
.eng-tag.is-ok{background:var(--ok-light);color:var(--ok)}
.eng-tag.is-info{background:var(--brand-light);color:var(--brand)}
.eng-tag.is-mute{background:color-mix(in srgb, var(--ink) 7%, transparent);color:var(--muted)}

/* ───────── 篩選膠囊：按鈕 44 高，看得到的膠囊 36 高 ───────── */
.eng-pills{display:flex;flex-wrap:wrap;gap:0 8px;min-width:0;margin:-4px 0}
.eng-pill{position:relative;z-index:0;display:inline-flex;align-items:center;gap:5px;min-height:44px;padding:0 14px;border:0;background:none;color:var(--ink);font-size:${f(14)};font-weight:600;line-height:1.2;white-space:nowrap;cursor:pointer}
.eng-pill::before{content:"";position:absolute;inset:4px 0;z-index:-1;border-radius:999px;background:${SOFT}}
.eng-pill b{color:var(--muted);font-variant-numeric:tabular-nums}
.eng-pill.is-on{color:var(--card)}
.eng-pill.is-on::before{background:var(--ink)}
.eng-pill.is-on b{color:inherit;opacity:.72}
.eng-pill:active::before{filter:brightness(.94)}

/* ───────── 切換鈕：淡灰圓角條＋白色滑塊，整條 44 高 ───────── */
.eng-seg{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);min-width:0;border-radius:11px;background:${SOFT}}
.eng-seg-b{position:relative;z-index:0;display:flex;align-items:center;justify-content:center;gap:5px;min-width:0;min-height:44px;padding:4px 10px;border:0;background:none;color:var(--muted);font-size:${f(15)};font-weight:400;line-height:1.2;cursor:pointer}
.eng-seg-b::before{content:"";position:absolute;inset:3px;z-index:-1;border-radius:8px}
.eng-seg-b b{font-weight:inherit;font-variant-numeric:tabular-nums}
.eng-seg-b.is-on{color:var(--ink);font-weight:600}
.eng-seg-b.is-on::before{background:var(--card);box-shadow:0 1px 3px rgba(0,0,0,.12)}

/* ───────── 底線文字分頁 ───────── */
.eng-tabs{display:flex;gap:14px;min-width:0;border-bottom:1px solid ${H};overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch}
.eng-tabs::-webkit-scrollbar{display:none}
.eng-tab{flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;gap:4px;min-width:44px;min-height:44px;padding:8px 0 5px;border:0;border-bottom:3px solid transparent;border-radius:0;background:none;color:var(--muted);font-size:${f(15)};font-weight:400;line-height:1.3;white-space:nowrap;cursor:pointer}
.eng-tab.is-on{border-bottom-color:var(--brand);color:var(--ink);font-weight:700}
.eng-tab-n{font-style:normal;font-size:${f(13)};font-weight:700;color:var(--danger);font-variant-numeric:tabular-nums}

/* ───────── 搜尋框 ───────── */
.eng-search{position:relative;display:flex;align-items:center;min-width:0;color:var(--muted)}
.eng-search .eng-ic{position:absolute;left:12px;top:50%;width:20px;height:20px;margin-top:-10px;pointer-events:none}
${SC} .eng-search-i{display:block;width:100%;min-height:44px;margin:0;padding:0 12px 0 40px;border:1px solid var(--line);border-radius:11px;background:var(--card);color:var(--ink);font-size:${f(16)};line-height:1.4;appearance:none;-webkit-appearance:none}
.eng-search-i::placeholder{color:var(--muted);opacity:1}
${SC} .eng-search-i:focus{outline:none;border-color:var(--brand);box-shadow:0 0 0 3px var(--brand-light)}

/* ───────── 摘要格（最多三格） ───────── */
.eng-sum{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr)}
.eng-sum-c{min-width:0;padding:12px 16px;border-left:1px solid ${H}}
.eng-sum-c:first-child{border-left:0}
.eng-sum-k{font-size:${f(13)};color:var(--muted);line-height:1.5;overflow-wrap:anywhere}
.eng-sum-v{font-size:${f(22)};font-weight:700;line-height:1.3;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.eng-sum-v.is-bad{color:var(--danger)}
.eng-sum-u{margin-left:3px;font-size:${f(14)};font-weight:400;color:var(--muted)}

/* ───────── 直排算式 ───────── */
.eng-sums{display:flex;flex-direction:column;gap:6px;padding:14px 16px}
.eng-sums-l{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:baseline;column-gap:12px}
.eng-sums-l.has-op{grid-template-columns:1.3em minmax(0,1fr) auto;column-gap:0}
.eng-sums-l.has-op .eng-sums-v{margin-left:12px}
.eng-sums-op{font-size:${f(15)};color:var(--muted)}
.eng-sums-k{min-width:0;font-size:${f(15)};line-height:1.45;overflow-wrap:anywhere}
.eng-sums-sub{display:block;font-size:${f(13)};color:var(--muted)}
.eng-sums-v{font-size:${f(16)};font-weight:600;line-height:1.45;font-variant-numeric:tabular-nums;text-align:right;white-space:nowrap}
.eng-sums-l.is-bad .eng-sums-v{color:var(--danger)}
.eng-sums-l.is-strong{margin-top:6px;padding-top:12px;border-top:1px solid var(--line)}
.eng-sums-l.is-strong .eng-sums-k{font-weight:600}
.eng-sums-l.is-strong .eng-sums-v{font-size:${f(24)};font-weight:700;line-height:1.25}
.eng-sums-end{font-size:${f(14)};color:var(--muted);line-height:1.45;text-align:right;overflow-wrap:anywhere}
.eng-sums-end.is-bad{font-weight:600;color:var(--danger)}
.eng-sums-end.is-ok{font-weight:600;color:var(--ok)}

/* ───────── 直排步驟 ───────── */
.eng-steps{--eng-dot:calc((${f(16)} * 1.4 - 20px) / 2);list-style:none;padding:6px 0}
.eng-step{position:relative}
.eng-step:not(:last-child)::before{content:"";position:absolute;left:25.25px;top:calc(10px + var(--eng-dot) + 23px);bottom:calc(-7px - var(--eng-dot));width:1.5px;border-radius:1px;background:var(--line)}
.eng-step-b{display:grid;grid-template-columns:20px minmax(0,1fr) fit-content(50%);align-items:baseline;column-gap:12px;width:100%;min-height:44px;margin:0;padding:10px 16px;border:0;border-radius:0;background:none;color:inherit;font:inherit;text-align:left}
button.eng-step-b{min-height:56px;cursor:pointer}
button.eng-step-b:active{background:${PRESS}}
button.eng-step-b:focus-visible{outline-offset:-2px}
.eng-step-dot{grid-column:1;grid-row:1 / span 2;align-self:start;display:grid;place-items:center;width:20px;height:20px;margin-top:var(--eng-dot);border:2px solid var(--eng-ring);border-radius:50%;color:var(--card)}
.eng-step-dot .eng-ic{width:13px;height:13px;stroke-width:3}
.eng-step.is-done .eng-step-dot{border-color:var(--ok);background:var(--ok)}
.eng-step.is-now .eng-step-dot{border:2px solid var(--brand)}
.eng-step.is-now .eng-step-dot::after{content:"";width:8px;height:8px;border-radius:50%;background:var(--brand)}
.eng-step-t{grid-column:2;min-width:0;font-size:${f(16)};line-height:1.4;overflow-wrap:anywhere}
.eng-step.is-now .eng-step-t{font-weight:700}
.eng-step.is-todo .eng-step-t{color:var(--muted)}
.eng-step-d{grid-column:3;font-size:${f(14)};color:var(--muted);line-height:1.4;font-variant-numeric:tabular-nums;text-align:right}
.eng-step.is-now .eng-step-d{color:var(--ink);font-weight:600}
.eng-step-s{grid-column:2 / -1;min-width:0;margin-top:1px;font-size:${f(14)};color:var(--muted);line-height:1.45;overflow-wrap:anywhere}
.eng-step-s.is-bad{color:var(--danger)}

/* ───────── 細進度條（全模組只有點交用） ───────── */
.eng-prog{height:6px;border-radius:99px;background:${SOFT};overflow:hidden}
.eng-prog i{display:block;height:100%;border-radius:99px;background:var(--brand)}

/* ───────── 打勾的圓圈：按鈕 44，圓圈 26 ───────── */
.eng-check{flex:none;display:grid;place-items:center;width:44px;height:44px;margin:0;padding:0;border:0;border-radius:50%;background:none;color:var(--card);cursor:pointer}
.eng-check-c{display:grid;place-items:center;width:26px;height:26px;border:2px solid var(--eng-ring);border-radius:50%;background:var(--card);transition:background-color .15s ease,border-color .15s ease,transform .1s ease}
.eng-check-c .eng-ic{width:16px;height:16px;stroke-width:2.75;opacity:0;transition:opacity .15s ease}
.eng-check.is-on .eng-check-c{border-color:var(--ok);background:var(--ok)}
.eng-check.is-on .eng-check-c .eng-ic{opacity:1}
.eng-check:active .eng-check-c{transform:scale(.9)}
.eng-row-lead .eng-check{margin:calc((${f(16)} * 1.4 - 26px) / 2 - 9px) -9px -9px -9px}

/* ───────── 兩段大按鈕（確認｜有問題） ───────── */
.eng-two{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:2px;min-width:0;padding:3px;border-radius:11px;background:${SOFT}}
.eng-two-b{min-width:0;min-height:44px;margin:0;padding:4px 8px;border:0;border-radius:9px;background:none;color:var(--muted);font-size:${f(15)};font-weight:600;line-height:1.2;cursor:pointer;transition:background-color .15s ease,color .15s ease}
.eng-two-b.is-yes.is-on{background:var(--ok-light);color:var(--ok)}
.eng-two-b.is-no.is-on{background:var(--danger-light);color:var(--danger)}

/* ───────── 照片縮圖（示意）、空狀態、說明 ───────── */
.eng-thumbs{display:flex;flex-wrap:wrap;gap:8px}
.eng-thumbs i,.eng-thumbs img{width:56px;height:56px;border-radius:8px;background:${SOFT};object-fit:cover;display:block}
.eng-thumbs img.is-fail{outline:1px dashed var(--line)}
.eng-empty{display:flex;flex-direction:column;align-items:center;gap:6px;padding:40px 20px;text-align:center}
.eng-empty-t{font-size:${f(18)};font-weight:700;line-height:1.4}
.eng-empty-s{max-width:30em;font-size:${f(14)};color:var(--muted);line-height:1.5}
.eng-empty .btn{margin-top:10px}
.eng-empty .eng-acts{margin-top:10px;justify-content:center;align-self:stretch}
.eng-empty .eng-acts > .btn{margin-top:0}
.eng-none{padding:24px 16px;font-size:${f(14)};color:var(--muted);text-align:center}
.eng-note{padding:10px 14px;border-radius:10px;background:var(--brand-light);font-size:${f(14)};line-height:1.5;overflow-wrap:anywhere}
.eng-note.is-bad{background:var(--danger-light)}
.eng-note.is-warn{background:var(--warn-light)}
.eng-hint{margin:0;padding:0 4px;font-size:${f(13)};color:var(--muted);line-height:1.5;overflow-wrap:anywhere}
.eng-ro{margin-top:4px;padding:0 16px;font-size:${f(13)};color:var(--muted);text-align:center}

/* ───────── 按鈕、文字連結 ───────── */
${SC} .eng-btn{font-weight:600;max-width:100%}
.eng-btn .eng-ic{width:20px;height:20px;margin-left:-4px}
${SC} .eng-btn.is-text{padding:0 10px;border-color:transparent;background:none;color:var(--brand)}
.eng-acts{display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;min-width:0}
.eng-acts > .btn{flex:1 1 auto}
.eng-link{display:inline-flex;align-items:center;justify-content:center;gap:4px;min-width:44px;min-height:44px;margin:-12px 0;padding:0;border:0;border-radius:6px;background:none;color:var(--brand);font-size:${f(14)};font-weight:600;line-height:1.3;text-decoration:none;white-space:nowrap;cursor:pointer}
.eng-link .eng-ic{width:18px;height:18px}
.eng-link:active{opacity:.55}
.eng-pm-link{margin-top:10px}
.eng-pm-link .eng-link{margin:0;justify-content:flex-start;font-size:${f(15)}}
.eng-pm-add{display:inline-flex;align-items:center;min-height:32px;padding:0 12px;border-radius:99px;background:var(--brand-light);color:var(--brand);font-size:${f(14)};font-weight:600}
.eng-card > .eng-link{display:flex;width:100%;min-height:48px;margin:0;padding:0 16px;border-top:1px solid ${H};border-radius:0;font-size:${f(15)}}
.eng-card > .eng-link:active{background:${PRESS};opacity:1}

/* ───────── 表單 ───────── */
.eng-form{display:flex;flex-direction:column;gap:20px;padding:16px}
.eng-field{display:flex;flex-direction:column;min-width:0}
.eng-field-l{margin:0 0 8px;font-size:${f(14)};font-weight:700;color:var(--ink);line-height:1.4}
.eng-field-l .eng-muted{margin-left:6px;font-size:${f(13)};font-weight:400}
.eng-field-h{margin-top:6px;font-size:${f(13)};color:var(--muted);line-height:1.5}
.eng-chips{display:flex;flex-wrap:wrap;gap:8px;min-width:0}
.eng-chip{min-height:44px;margin:0;padding:0 16px;border:1px solid transparent;border-radius:999px;background:${SOFT};color:var(--ink);font-size:${f(15)};font-weight:400;line-height:1.2;white-space:nowrap;cursor:pointer;transition:background-color .15s ease,border-color .15s ease}
.eng-chip.is-on{border-color:var(--brand);background:var(--brand-light);color:var(--brand);font-weight:600}
.eng-vpick{margin-top:8px}
.eng-vpick-list{margin-top:8px}
.eng-photo-w{display:flex;flex-direction:column;gap:8px;min-width:0}
.eng-photo{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;width:100%;min-height:88px;margin:0;padding:10px 12px;border:1.5px dashed ${FAINT};border-radius:12px;background:var(--bg);color:var(--ink);font-size:${f(15)};font-weight:600;line-height:1.4;cursor:pointer}
.eng-photo-in{display:inline-flex;align-items:center;gap:8px}
.eng-photo-in .eng-ic{color:var(--muted)}
.eng-photo-h{font-size:${f(13)};font-weight:400;color:var(--muted)}
.eng-photo:active{background:${SOFT}}

/* ───────── 表格：電腦是表格，手機同一份 DOM 變成兩行的列 ───────── */
.eng-tbl{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
.eng-tbl th{padding:10px 16px;border-bottom:1px solid ${H};font-size:calc(13px * var(--fz-tbl));font-weight:600;color:var(--muted);text-align:left;white-space:nowrap}
.eng-tbl td{height:52px;padding:10px 16px;border-top:1px solid ${H};font-size:calc(15px * var(--fz-tbl));line-height:1.45;vertical-align:middle;overflow-wrap:anywhere}
.eng-tbl tbody tr:first-child td{border-top:0}
.eng-tbl td:first-child{font-weight:600}
.eng-tbl :is(th,td).is-right{text-align:right;white-space:nowrap}
.eng-tbl td.eng-td-m{display:none}
.eng-tr.is-act{cursor:pointer}
.eng-tr.is-act:focus-visible{outline-offset:-2px}
.eng-tr.is-sel{background:var(--brand-light)}

/* ───────── 固定在底部的操作列（電腦是一般的一列） ───────── */
.eng-foot{display:flex;align-items:center;gap:12px;min-width:0;background:var(--card)}
.eng-foot{padding:10px 16px;border-radius:14px}
.eng-foot-n{flex:1 1 0;min-width:0;font-size:${f(14)};color:var(--muted);line-height:1.4;overflow-wrap:anywhere}
.eng-foot-n.is-bad{font-weight:600;color:var(--danger)}
.eng-foot.eng-foot .btn.btn{flex:0 0 auto;min-height:46px;max-width:64%;padding:6px 22px;font-weight:600;line-height:1.25;white-space:normal}


.eng-err{font-size:${f(14)};font-weight:600;color:var(--danger);line-height:1.45}
.eng-err:empty{display:none}

/* ───────── 電腦：左右兩欄（左 340、右邊自動） ───────── */
.eng-cols,.eng-col,.eng-stack{display:flex;flex-direction:column;gap:12px;min-width:0}

@media (hover:hover){
  .eng-row.is-act:hover,.eng-tr.is-act:hover,button.eng-step-b:hover,.eng-card > .eng-link:hover{background:var(--bg)}
  .eng-row.is-sel:hover,.eng-tr.is-sel:hover{background:var(--brand-light)}
  .eng-link:hover,.eng-back:hover{text-decoration:underline;text-underline-offset:3px}
  .eng-card > .eng-link:hover{text-decoration:none}
}
/* 滑鼠停在上面時 :hover 的底色（同樣的權重、寫在後面）會蓋掉 :active，所以按下去的底色要寫在 hover 之後 */
.eng-row.is-act:active,.eng-tr.is-act:active,button.eng-step-b:active,.eng-card > .eng-link:active{background:${PRESS}}

@media (min-width:861px){
  .eng-card{box-shadow:var(--shadow);border:1px solid ${H}}
  .eng-cols{display:grid;grid-template-columns:340px minmax(0,1fr);gap:24px;align-items:start}
  .eng-seg{display:inline-grid;align-self:flex-start;grid-auto-columns:minmax(108px,1fr);max-width:100%}
  .eng-search{max-width:320px}
  .eng-foot{border:1px solid ${H};box-shadow:var(--shadow)}
}

@media (max-width:860px){
  .eng-tabs{position:sticky;top:calc(var(--m-bar-h, 0px) + var(--m-nav-h, 0px));z-index:2;margin:0 -16px;padding:0 9px;background:var(--bg)}
  .eng-tbl,.eng-tbl tbody,.eng-tr{display:block}
  .eng-tbl thead,.eng-tbl td{display:none}
  .eng-tbl td.eng-td-m{display:block;height:auto;padding:0;border:0;font-weight:400}
  .eng-tr + .eng-tr{border-top:1px solid ${H}}
  .eng-tr.is-act .eng-row{min-height:62px}
  .eng-tr.is-act:active{background:${PRESS}}
  .eng-root:has(.eng-foot){padding-bottom:calc(var(--eng-foot-h, 67px) + 4px)}
  .eng-foot{position:fixed;left:0;right:0;bottom:var(--eng-nav, calc(var(--bottom-nav-h, 56px) + 9px + env(safe-area-inset-bottom, 0px)));z-index:25;border-top:1px solid var(--line);border-radius:0}
  body:has(.eng-foot) .toast-stack{bottom:var(--eng-toast, calc(150px + env(safe-area-inset-bottom, 0px)))}
}
@media (max-width:860px) and (max-height:500px){
  .eng-root:has(.eng-foot){padding-bottom:0}
  .eng-foot{position:static;margin:0 -16px;border-radius:0}
}
@media (prefers-reduced-motion:reduce){
  .eng-check-c,.eng-check-c .eng-ic,.eng-two-b,.eng-chip{transition:none}
}

/* ═════════ 排法照舊版的幾塊 ═════════ */
/* 圈圈與線：做完綠、現在主色、還沒到灰（對白底至少 3:1） */
.eng-root{--eng-ring:color-mix(in srgb, var(--muted) 72%, var(--card));--eng-rail:color-mix(in srgb, var(--muted) 34%, var(--card))}

/* 專案卡 */
.eng-pj-a{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:0 12px;align-items:baseline;padding:11px 16px 9px}
.eng-pj-n{font-size:${f(22)};font-weight:700;line-height:1.35;overflow-wrap:anywhere}
.eng-pj-d{font-size:${f(14)};color:var(--muted);line-height:1.3;text-align:right;white-space:nowrap}
.eng-pj-d b{margin-right:4px;font-size:${f(26)};font-weight:700;letter-spacing:-.01em;color:var(--ink);font-variant-numeric:tabular-nums}
.eng-pj-m{align-self:center;font-size:${f(14)};color:var(--muted);line-height:1.45}
.eng-pj-t{justify-self:end}
.eng-pj-b{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:44px;padding:0 16px;border-top:1px solid ${H};font-size:${f(15)}}
.eng-pj-o{min-width:0;padding:6px 0;line-height:1.35;overflow-wrap:anywhere}
.eng-pj-o i{margin-right:8px;font-style:normal;color:var(--muted)}
.eng-pj-p{flex:0 0 auto;display:inline-flex;align-items:center;gap:6px;min-height:44px;color:var(--brand);font-weight:600;font-variant-numeric:tabular-nums;text-decoration:none}
.eng-pj-p .eng-ic{width:19px;height:19px;transform:translateY(1px)}

/* 六格分頁 */
.eng-tray{display:grid;grid-template-columns:repeat(var(--m),minmax(0,1fr));gap:4px;padding:4px;border-radius:14px;background:var(--card)}
.eng-tray-b{display:flex;align-items:center;justify-content:center;gap:6px;min-width:0;min-height:46px;margin:0;padding:4px;border:0;border-radius:10px;background:color-mix(in srgb, var(--bg) 70%, var(--card));color:var(--ink);font:inherit;font-size:${f(16)};font-weight:600;line-height:1.2;white-space:nowrap;cursor:pointer}
.eng-tray-b:active{background:${PRESS}}
.eng-tray-b.is-on{background:var(--brand);color:var(--card)}
.eng-tray-b.is-on .eng-tray-n{box-shadow:0 0 0 1.5px var(--card)}
.eng-tray-n{display:grid;place-items:center;min-width:20px;height:20px;padding:0 5px;border-radius:99px;background:var(--danger);color:var(--card);font-size:${f(13)};font-style:normal;font-weight:700;line-height:1;font-variant-numeric:tabular-nums}

.eng-tray + .eng-stack > .eng-lead{margin-top:0}

/* 四格數字 */
.eng-kp-g{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
.eng-kp-c{display:flex;flex-direction:column;min-width:0;margin:0;padding:12px 16px 13px;border:0;border-top:1px solid ${H};border-left:1px solid ${H};border-radius:0;background:none;color:inherit;font:inherit;text-align:left}
.eng-kp-c:nth-child(odd){border-left:0}
.eng-kp-c:nth-child(-n+2){border-top:0}
.eng-kp-c.is-act{cursor:pointer}
.eng-kp-c.is-act:active{background:${PRESS}}
.eng-kp-k{display:flex;align-items:baseline;justify-content:space-between;gap:8px;font-size:${f(14)};color:var(--muted);line-height:1.5}
/* 特大字體時金額縮到剛好放得下一格，不然最後一位數會掉到下一行 */
.eng-kp-v{font-size:min(${f(24)}, 7vw);font-weight:700;line-height:1.32;letter-spacing:-.01em;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.eng-kp-v small{margin-left:4px;font-size:${f(15)};font-weight:400;letter-spacing:0;color:var(--muted)}
.eng-kp-s{font-size:${f(14)};color:var(--muted);line-height:1.45;overflow-wrap:anywhere}
.eng-kp-s.is-bad{color:var(--danger);font-weight:600}
.eng-kp-s.is-ok{color:var(--ok);font-weight:600}
.eng-kp-s.is-warn{color:var(--warn);font-weight:600}
.eng-kp-f{display:flex;align-items:center;gap:8px 12px;padding:11px 16px;border-top:1px solid ${H};background:var(--warn-light);font-size:${f(14)};line-height:1.5}

/* 卡片標題列、做完的記號 */
.eng-ch{display:flex;align-items:baseline;justify-content:space-between;gap:12px;padding:14px 16px 10px}
.eng-ch h3{font-size:${f(18)};font-weight:700;line-height:1.4}
.eng-ch-r{flex:0 0 auto;font-feature-settings:"halt";font-variant-numeric:tabular-nums;font-size:${f(14)};color:var(--muted)}
.eng-okm{display:inline-flex;align-items:center;gap:4px;color:var(--ok);font-size:${f(14)};font-weight:600;white-space:nowrap}
.eng-okm .eng-ic{width:18px;height:18px;stroke-width:2.5}

/* 時間線 */
.eng-tl{list-style:none;padding:0 0 8px}
.eng-tl-i{position:relative;align-items:start;align-content:start;min-height:56px;display:grid;grid-template-columns:28px minmax(0,1fr) auto;column-gap:12px;padding:8px 16px}
.eng-tl-i:last-child{min-height:0}
.eng-tl-i:not(:last-child)::after{content:"";position:absolute;left:29px;top:36px;bottom:-8px;width:2px;border-radius:2px;background:var(--eng-rail)}
.eng-tl-i.is-done:not(:last-child)::after{background:var(--ok)}
.eng-tl-o{display:grid;place-items:center;width:28px;height:28px;border-radius:50%;font-size:${f(14)};font-weight:700;line-height:1;font-variant-numeric:tabular-nums}
.eng-tl-o .eng-ic{width:17px;height:17px;stroke-width:2.75}
.is-done > .eng-tl-o{background:var(--ok);color:var(--card)}
.is-now > .eng-tl-o{background:var(--brand);color:var(--card)}
.is-todo > .eng-tl-o{border:2px solid var(--eng-ring);color:var(--muted)}
.eng-tl-n{display:flex;flex-wrap:wrap;align-items:center;gap:2px 8px;min-height:28px;font-size:${f(16)};font-weight:600;line-height:1.35}
.is-now > .eng-tl-n{font-size:${f(18)};font-weight:700}
.eng-tl-d{display:grid;grid-template-columns:auto minmax(${f(42)},auto);column-gap:6px;align-content:start;align-items:baseline;padding-top:calc((28px - ${f(20)}) / 2);font-size:${f(15)};color:var(--muted);line-height:calc(20 / 15);text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.eng-tl-d i{font-style:normal;font-size:${f(14)}}
.eng-tl-d b{font-weight:600}
.is-todo > .eng-tl-d b,.is-now > .eng-tl-d b{color:var(--ink)}
.is-now > .eng-tl-d b{font-weight:700}
.eng-tl-d small{font-size:${f(13)};font-weight:400;color:var(--muted)}
.eng-tl-w{grid-column:2 / -1;padding-right:2px;font-size:${f(14)};color:var(--muted);line-height:1.5}
.eng-tl-i.is-now{margin:6px 8px;padding:12px 8px 12px;border-radius:12px;background:var(--brand-light)}
.eng-tl-i:has(+ .is-now)::after{bottom:-18px;z-index:1}
.eng-tl-i.is-now::after{left:21px;top:40px;bottom:-14px;background:color-mix(in srgb, var(--brand) 26%, transparent)}
.eng-tl-a{grid-column:2 / -1;display:grid;grid-template-columns:auto minmax(0,1fr);gap:8px;margin-top:12px}

/* 橫排四步 */
.eng-fl{list-style:none;display:grid;grid-template-columns:repeat(calc(var(--n) - 1),minmax(max-content,1fr)) auto;margin:0}
.eng-fl li{position:relative;display:flex;flex-direction:column;align-items:flex-start;gap:6px;min-width:0;font-size:${f(13)};color:var(--muted);line-height:1.4;white-space:nowrap}
.eng-fl li:not(:last-child){padding-right:8px}
.eng-fl li:not(:last-child)::before{content:"";position:absolute;top:10px;left:28px;right:6px;height:2px;border-radius:2px;background:var(--eng-rail)}
.eng-fl li.is-done:not(:last-child)::before{background:var(--ok)}
.eng-fl-o{display:grid;place-items:center;width:22px;height:22px;border-radius:50%}
.eng-fl-o .eng-ic{width:14px;height:14px;stroke-width:3}
.eng-fl .is-done .eng-fl-o{background:var(--ok);color:var(--card)}
.eng-fl .is-now .eng-fl-o{border:6px solid var(--brand);background:var(--card)}
.eng-fl .is-todo .eng-fl-o{border:2px solid var(--eng-ring)}
.eng-fl .is-now{color:var(--ink);font-weight:700}
.eng-fl small{display:block;font-size:inherit;font-weight:400;color:var(--muted);font-variant-numeric:tabular-nums}

/* 按鈕：白底框線（次要）、淡藍底（列上的動作） */
${SC} .btn.eng-btn.is-line{border:1.5px solid color-mix(in srgb, var(--muted) 45%, transparent);background:var(--card);color:var(--ink)}
${SC} .btn.eng-btn:disabled{border-color:transparent;background:var(--card);color:var(--muted)}
${SC} .btn.eng-btn.is-outline{border:1.5px solid var(--brand);background:var(--card);color:var(--brand)}
${SC} .btn.eng-btn.is-tonal{border:1.5px solid transparent;background:var(--brand-light);color:var(--brand)}
${SC} .btn.eng-btn{min-height:46px;padding:6px 14px;gap:6px}
/* 按下去要有反應：白底框線、淡藍底、實心主色按鈕原本只有平台的 :hover（手機點了才亮、放開還留著），補 :active */
${SC} .btn.eng-btn:active:not(:disabled){transform:scale(.97)}
${SC} .btn.eng-btn.is-line:active:not(:disabled),${SC} .btn.eng-btn.is-outline:active:not(:disabled){background:color-mix(in srgb, var(--ink) 9%, var(--card))}
${SC} .btn.eng-btn.is-tonal:active:not(:disabled){background:color-mix(in srgb, var(--brand) 22%, var(--brand-light))}
${SC} .btn.btn-primary.eng-btn:active:not(:disabled){background:var(--brand-dark);border-color:var(--brand-dark)}
${SC} .btn.eng-btn.is-text:active:not(:disabled){background:${PRESS}}
.eng-btn .eng-ic{margin:0 0 0 -2px}

@media (min-width:861px){
  /* 電腦寬度：這一站的兩顆按鈕只佔需要的寬度，不拉成整列（手機仍是滿寬、平分） */
  .eng-tl-a{grid-template-columns:auto minmax(0,max-content);justify-content:start}
  .eng-empty .eng-acts > .btn{flex:0 1 auto}
  .eng-fbody{max-width:680px}
  .eng-cg-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;align-items:start}
  .eng-tray{grid-template-columns:repeat(var(--n),minmax(0,1fr));border:1px solid ${H};box-shadow:var(--shadow)}
  .eng-kp-g{grid-template-columns:repeat(4,minmax(0,1fr))}
  .eng-kp-c:nth-child(n){border-top:0;border-left:1px solid ${H}}
  .eng-kp-c:first-child{border-left:0}
}

/* ═════════ 整頁表單、上傳框 ═════════ */
.eng-fbody{gap:12px}
.eng-end{display:flex;justify-content:flex-end}
/* 紅字的刪除跟「放棄，不存了」分開：兩顆 44 高的點擊範圍不重疊 */
.eng-rm.is-apart .eng-link,.eng-rm.is-apart ~ .eng-end .eng-link{margin:0}
.eng-rm.is-apart{margin-bottom:8px}
.eng-link.is-danger{color:var(--danger)}
.eng-link:disabled{color:var(--muted);opacity:.55;cursor:default;text-decoration:none}
.eng-root p.eng-why{margin:0;padding:0 4px;font-size:${f(14)};color:var(--muted);line-height:1.5}
.eng-root p.eng-note.is-pad{padding:10px 14px}
.eng-own{margin-top:12px}
.eng-draft{background:var(--warn-light)}
.eng-form .input,.eng-form .eng-in{width:100%;min-height:48px;font-size:${f(16)}}
.eng-form textarea.eng-in{min-height:88px;line-height:1.5}
.eng-form input[type="date"].eng-in{display:block;min-width:0;-webkit-appearance:none;appearance:none}
.eng-up{display:flex;flex-direction:column;gap:8px;min-width:0}
.eng-up-list{display:flex;flex-direction:column;gap:8px;min-width:0}
.eng-up-list:empty{display:none}
.eng-up-file{display:none}
.eng-up-row{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;min-width:0;padding:8px 10px;border:1px solid ${H};border-radius:12px;background:var(--bg)}
.eng-up-row.is-fail{border-color:var(--danger);background:var(--danger-light)}
.eng-up-ic{flex:none;display:grid;place-items:center;width:40px;height:40px;border-radius:8px;background:${SOFT};color:var(--muted)}
.eng-up-ic .eng-ic{width:20px;height:20px}
.eng-up-t{flex:1 1 0;min-width:0;display:flex;flex-direction:column;font-size:${f(14)};line-height:1.4}
.eng-up-t b{font-size:${f(15)};font-weight:600;overflow-wrap:anywhere}
.eng-up-t > span{color:var(--muted)}
.eng-up-row.is-fail .eng-up-t > span{color:var(--danger)}
.eng-up-row.is-fail .eng-up-t{flex-basis:calc(100% - 52px)}
.eng-up-row.is-fail .eng-up-b:first-of-type{margin-left:50px}
.eng-root .btn.btn-block.eng-btn{white-space:normal;line-height:1.3}
.eng-up-b.btn.btn{flex:none;min-height:44px;padding:4px 12px;font-size:${f(14)}}
.eng-root .eng-field .eng-note[hidden],.eng-root .eng-note[hidden]{display:none}
.eng-root [hidden]{display:none !important}
.eng-field.is-err .eng-in{border-color:var(--danger);box-shadow:0 0 0 1px var(--danger)}
.eng-field.is-err .eng-field-l{color:var(--danger)}
.eng-test{margin:0 0 12px;padding:10px 14px;border-radius:10px;background:var(--warn-light, #fff4d6);color:var(--text);font-size:${f(14)};font-weight:600;line-height:1.5}
.eng-launch .eng-field{margin-top:12px}
.eng-launch p{line-height:1.6}
.eng-launch .eng-ln{margin:8px 0 0;font-size:${f(14)};color:var(--muted)}
.eng-launch .eng-acts{margin-top:12px}
.eng-foot.eng-foot .btn.btn-secondary[data-act="form-ok"]{background:var(--card);border:1.5px solid var(--line);color:var(--muted);box-shadow:none}
.eng-foot.eng-foot .btn[data-act="form-ok"][disabled]{opacity:.7}
`;
