/**
 * modules/approvals/submit-style.js — 送單頁自己的樣式（2026-12-15 送單頁改版；由模組注入，platform 零改動；同 modules/remit/style.js 的做法）
 * 所有選擇器都掛在 .apv-sub 底下，只影響「表單簽核 › 送單」；其他分頁、其他模組不受影響。
 * 顏色、圓角、間距、字級一律用 platform/css/tokens.css（與 ui-new.css 蓋過的同名變數）；字級乘 --fz，「字體大小設定」照常有效。
 *
 * 版面：窄（預設）單欄＝切換列 → 表單 → 送出後會經過 → 送出區（三塊接成一張卡）；
 *       寬（送單區塊 ≥ 900px，用容器寬度判斷，不看視窗：側邊欄占掉的寬度也算進去）＝左表單最寬 720、右「送出後會經過」300。
 */
'use strict';

const CSS = `
.apv-sub{container:apv / inline-size;max-width:1044px}

/* ── 單種切換列：灰底、選中白底深字（不用藍色） ── */
.apv-sub .apv-tabs{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:4px;padding:4px;background:var(--line);border-radius:calc(var(--radius) + 4px);max-width:720px;margin:0 0 var(--space-4)}
.apv-sub .apv-tab{min-width:0;min-height:44px;padding:0 6px;border:0;border-radius:var(--radius);background:transparent;color:var(--ink);font:inherit;font-size:var(--fs-base);font-weight:var(--fw-medium);line-height:1.2;white-space:nowrap;overflow:hidden;cursor:pointer}
.apv-sub .apv-tab[aria-pressed="true"]{background:var(--card);font-weight:var(--fw-bold);box-shadow:0 1px 3px rgba(0,0,0,.14)}
.apv-sub .apv-tab:focus-visible{outline:2px solid var(--brand);outline-offset:1px}
.apv-sub .apv-resub{margin:0 0 var(--space-4)}
.apv-sub .apv-resub-title{margin:0 0 var(--space-1);font-size:var(--fs-xl);font-weight:var(--fw-bold)}
.apv-sub .apv-resub p{margin:0}

/* ── 版面骨架：表單卡、右欄、送出區 ── */
.apv-sub .apv-grid{display:grid;grid-template-columns:minmax(0,1fr);max-width:720px;align-items:start}
.apv-sub .apv-card{background:var(--card);border:1px solid var(--line);box-shadow:var(--shadow);padding:28px}
.apv-sub .apv-formcard{border-radius:var(--radius-lg) var(--radius-lg) 0 0;border-bottom:0;padding-bottom:22px;min-width:0}
.apv-sub .apv-route{border-width:0 1px;border-radius:0;box-shadow:none;padding:0 28px 22px;min-width:0}
.apv-sub .apv-route-in{background:var(--bg);border-radius:var(--radius);padding:18px}
.apv-sub .apv-foot{border-radius:0 0 var(--radius-lg) var(--radius-lg);border-top:0;padding-top:0}
.apv-sub .apv-foot-in{display:flex;justify-content:space-between;align-items:flex-end;gap:var(--space-4);border-top:1px solid var(--line);padding-top:20px}
.apv-sub .apv-foot-l{min-width:0;font-size:var(--fs-sm);color:var(--muted);line-height:var(--lh-base)}
.apv-sub .apv-foot-l p{display:inline;margin:0 var(--space-2) 0 0}
.apv-sub .apv-foot-r{display:flex;flex-direction:column;align-items:flex-end;gap:var(--space-2);text-align:right}
.apv-sub .apv-msg{margin:0;max-width:420px;color:var(--danger);font-size:var(--fs-sm);font-weight:var(--fw-medium);line-height:var(--lh-base)}
.apv-sub .apv-msg:empty{display:none}
.apv-sub .apv-send{min-width:140px}

@container apv (min-width:900px){
  .apv-sub .apv-grid{grid-template-columns:minmax(0,720px) 300px;grid-template-rows:auto 1fr;column-gap:24px;max-width:1044px}
  .apv-sub .apv-formcard{grid-column:1;grid-row:1}
  .apv-sub .apv-foot{grid-column:1;grid-row:2}
  .apv-sub .apv-route{grid-column:2;grid-row:1 / span 2;border-width:1px;border-radius:var(--radius-lg);box-shadow:var(--shadow);padding:24px 22px}
  .apv-sub .apv-route-in{background:none;border-radius:0;padding:0}
}

/* ── 表單：欄位名稱 14px 深色粗體、欄位間距 22px ── */
.apv-sub .apv-form,
.apv-sub .stack{display:flex;flex-direction:column;gap:22px}
.apv-sub .stack > * + *{margin-top:0}
.apv-sub .stack > :empty{display:none}
.apv-sub .field{margin:0}
.apv-sub .field-label{font-size:calc(14px * var(--fz));font-weight:var(--fw-bold);color:var(--ink);margin-bottom:var(--space-2)}
.apv-sub .apv-opt{margin-left:var(--space-2);font-size:var(--fs-xs);font-weight:var(--fw-normal);color:var(--muted)}
.apv-sub .field-hint{font-size:var(--fs-sm);margin-top:6px;line-height:var(--lh-base)}
.apv-sub .field-hint:empty{display:none}
.apv-sub .apv-intro{margin:0;color:var(--muted);font-size:var(--fs-sm);line-height:var(--lh-base)}
.apv-sub .form-grid-2{grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:22px var(--space-4)}
.apv-sub .apv-row3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:22px var(--space-4)}
.apv-sub .apv-choices{display:flex;flex-wrap:wrap;gap:0 var(--space-5)}
.apv-sub .checkbox-row input[type="radio"]{width:20px;height:20px;accent-color:var(--brand);flex-shrink:0}
.apv-sub .checkbox-row label{display:flex;align-items:center;flex:1;min-height:44px;cursor:pointer}
.apv-sub .apv-sec{display:flex;flex-direction:column;gap:14px;border-top:1px solid var(--line);padding-top:var(--space-4)}
.apv-sub .apv-sec-title{margin:0;font-size:calc(14px * var(--fz));font-weight:var(--fw-bold);color:var(--muted)}
.apv-sub .apv-sys{margin:0;padding:var(--space-3) var(--space-4);border-radius:var(--radius);background:var(--warn-light);color:var(--ink);font-size:var(--fs-sm);line-height:var(--lh-base)}
.apv-sub .apv-pad{display:block;width:100%;height:160px;border:1px solid var(--line);border-radius:var(--radius);background:var(--card);touch-action:none}
.apv-sub .apv-pad-bar{margin-top:var(--space-2)}

/* ── 小字連結（清除草稿、預覽簽核路線） ── */
.apv-sub .apv-old{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:0 var(--space-3);margin:0 0 var(--space-4)}
.apv-sub .apv-old p{margin:0}
.apv-sub .apv-link{display:inline-flex;align-items:center;min-height:32px;padding:0 2px;border:0;background:none;color:var(--brand);font:inherit;font-size:var(--fs-sm);text-decoration:underline;cursor:pointer}
.apv-sub .apv-link:disabled{color:var(--muted);text-decoration:none;cursor:not-allowed}
.apv-sub .apv-link:focus-visible{outline:2px solid var(--brand);outline-offset:2px;border-radius:var(--radius-sm)}

/* ── 照片區：淺底虛線框，按鈕和張數放裡面 ── */
.apv-sub .apv-photo{gap:var(--space-3);padding:var(--space-4);background:var(--bg);border:2px dashed var(--line);border-radius:var(--radius)}
.apv-sub .apv-photo-list{display:flex;flex-wrap:wrap;gap:var(--space-3)}
.apv-sub .apv-photo-list:empty{display:none}
.apv-sub .apv-thumb{display:flex;flex-direction:column;align-items:stretch;gap:var(--space-1);width:88px}
.apv-sub .apv-thumb img{display:block;width:88px;height:88px;object-fit:cover;border-radius:var(--radius);border:1px solid var(--line);background:var(--card);cursor:zoom-in}
.apv-sub .apv-thumb .btn{min-height:36px;padding:0;font-size:var(--fs-sm)}
.apv-sub .apv-photo-bar{display:flex;flex-wrap:wrap;align-items:center;gap:var(--space-2) var(--space-3)}
.apv-sub .apv-photo-count{font-size:var(--fs-sm);font-weight:var(--fw-medium);color:var(--ink)}
.apv-sub .apv-photo-hint{font-size:var(--fs-sm);color:var(--muted)}
.apv-sub .apv-photo-bar .btn[data-act="add-doc"]{font-size:var(--fs-sm)}

/* ── 送出後會經過 ── */
.apv-sub .apv-route-title{margin:0;font-size:calc(16px * var(--fz));font-weight:var(--fw-bold);color:var(--ink)}
.apv-sub .apv-route-lead{margin:var(--space-2) 0 0;font-size:var(--fs-sm);color:var(--muted)}
.apv-sub .apv-route-note{margin:var(--space-2) 0 0;font-size:var(--fs-sm);color:var(--muted);line-height:var(--lh-base)}
/* 核決階梯：這個職位每一關一個「簽」圓點，連線＋箭頭用 CSS；等寬欄、min-width:0，300px 寬放 4 關不溢出 */
.apv-sub .apv-ladder{--lad-d:calc(30px * var(--fz));margin:var(--space-3) 0 0;min-width:0}
.apv-sub .apv-ladder.is-stale{opacity:.5}
.apv-sub .apv-lad-row{list-style:none;margin:0;padding:0;display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);align-items:start}
.apv-sub .apv-lad-gate{position:relative;min-width:0;display:flex;flex-direction:column;align-items:center;gap:2px;text-align:center;color:var(--ink)}
.apv-sub .apv-lad-dot{position:relative;z-index:1;box-sizing:border-box;display:flex;align-items:center;justify-content:center;width:var(--lad-d);height:var(--lad-d);border-radius:50%;border:2px solid var(--ink);background:var(--card);color:var(--ink);font-size:calc(13px * var(--fz));font-weight:var(--fw-bold);line-height:1}
.apv-sub .apv-lad-name{display:block;max-width:100%;font-size:calc(12.5px * var(--fz));font-weight:var(--fw-bold);line-height:1.35;overflow-wrap:anywhere}
.apv-sub .apv-lad-amt{display:block;max-width:100%;font-size:calc(12px * var(--fz));line-height:1.35;color:var(--muted);overflow-wrap:anywhere}
.apv-sub .apv-lad-amt b{display:block;color:var(--ink);font-weight:var(--fw-bold)}
.apv-sub .apv-lad-gate.is-link::before{content:"";position:absolute;top:calc(var(--lad-d) / 2 - 1px);height:2px;left:calc(-50% + var(--lad-d) / 2 + 3px);width:calc(100% - var(--lad-d) - 6px);background:var(--ink);opacity:.45}
.apv-sub .apv-lad-gate.is-link::after{content:"";position:absolute;top:calc(var(--lad-d) / 2 - 5px);left:calc(50% - var(--lad-d) / 2 - 8px);border:5px solid transparent;border-left:7px solid var(--ink);border-right:0;opacity:.6}
.apv-sub .apv-lad-gate.is-on .apv-lad-dot{border-color:var(--danger);background:var(--danger-light);color:var(--danger)}
.apv-sub .apv-lad-gate.is-on.is-link::before{background:var(--danger)}
.apv-sub .apv-lad-gate.is-on.is-link::after{border-left-color:var(--danger)}
.apv-sub .apv-lad-gate.is-on .apv-lad-name{color:var(--danger)}
.apv-sub .apv-lad-gate[data-end="1"] .apv-lad-dot{box-shadow:0 0 0 3px var(--danger-light),0 0 0 4px var(--danger)}
.apv-sub .apv-lad-gate.is-off .apv-lad-dot{border-color:var(--line);background:var(--bg);color:var(--muted)}
.apv-sub .apv-lad-gate.is-off.is-link::before{background:var(--line);opacity:1}
.apv-sub .apv-lad-gate.is-off.is-link::after{border-left-color:var(--line);opacity:1}
.apv-sub .apv-lad-gate.is-off .apv-lad-name{color:var(--muted);font-weight:var(--fw-medium)}
.apv-sub .apv-lad-hint{margin:var(--space-3) 0 0;font-size:var(--fs-sm);color:var(--muted);line-height:var(--lh-base)}
.apv-sub .apv-steps{list-style:none;margin:var(--space-3) 0 0;padding:0;counter-reset:apv-st;display:flex;flex-direction:column}
.apv-sub .apv-steps.is-stale{opacity:.5}
.apv-sub .apv-st{position:relative;counter-increment:apv-st;padding:0 0 22px 40px;min-height:28px;font-size:var(--fs-base);line-height:var(--lh-base)}
.apv-sub .apv-st:last-child{padding-bottom:0}
.apv-sub .apv-st::before{content:counter(apv-st);position:absolute;left:0;top:0;display:flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:50%;background:var(--ink);color:var(--card);font-size:var(--fs-sm);font-weight:var(--fw-bold)}
.apv-sub .apv-st::after{content:"";position:absolute;left:13px;top:32px;bottom:4px;width:2px;background:var(--line)}
.apv-sub .apv-st:last-child::after{display:none}
.apv-sub .apv-st-b{display:block;padding-top:3px}
.apv-sub .apv-st-t{font-weight:var(--fw-bold);color:var(--ink)}
.apv-sub .apv-st-s{display:inline-block;color:var(--muted)}
.apv-sub .apv-st-w{display:block;margin-top:2px;font-size:var(--fs-xs);color:var(--muted)}
.apv-sub .apv-st.is-skip::before{background:var(--line);color:var(--ink)}
.apv-sub .apv-st.is-skip .apv-st-t{font-weight:var(--fw-medium);color:var(--muted)}
.apv-sub .apv-st.apv-st-end::before{content:"✓";background:var(--card);color:var(--ink);border:2px solid var(--ink);box-sizing:border-box}
.apv-sub .apv-route-act{margin-top:var(--space-3)}

/* ── 差旅餐費、人事異動：逐筆項目用分隔線，不再卡片包卡片 ── */
.apv-sub .apv-item,
.apv-sub .apv-day{border-top:1px solid var(--line);padding-top:22px}
.apv-sub .apv-item .card-title,
.apv-sub .apv-day .card-title{margin:0;font-size:calc(15px * var(--fz))}
.apv-sub .apv-totals{background:var(--bg);border-radius:var(--radius);padding:var(--space-4);gap:var(--space-3)}
.apv-sub .apv-totals .card-title{margin:0;font-size:calc(15px * var(--fz))}

/* ── 個人代墊：一次多張、確認框 ── */
.apv-sub .apv-entry{display:flex;flex-direction:column;gap:14px;border-top:2px solid var(--line);padding-top:var(--space-4);min-width:0;scroll-margin-top:96px}
.apv-sub .apv-entry-head{display:flex;flex-wrap:wrap;align-items:center;gap:var(--space-2) var(--space-3)}
.apv-sub .apv-entry-head .apv-link{margin-left:auto}
.apv-sub .apv-entry-msg{margin:0;color:var(--danger);font-size:var(--fs-sm);font-weight:var(--fw-medium);line-height:var(--lh-base);overflow-wrap:anywhere}
.apv-sub .apv-entry-msg.is-warn{color:var(--ink);background:var(--warn-light);border-radius:var(--radius);padding:var(--space-2) var(--space-3)}
.apv-sub .apv-entry-msg:empty{display:none}
.apv-sub .apv-entry-dl{margin:0;display:flex;flex-direction:column;gap:6px;font-size:var(--fs-sm)}
.apv-sub .apv-entry-dl > div{display:flex;gap:var(--space-3)}
.apv-sub .apv-entry-dl dt{flex:none;width:7em;color:var(--muted)}
.apv-sub .apv-entry-dl dd{margin:0;min-width:0;overflow-wrap:anywhere}
.apv-sub .apv-cost-pnl{color:var(--danger)}
.apv-sub select.input{min-width:0;max-width:100%}

/* ── 手機（860px 以下） ── */
@media (max-width:860px){
  .apv-sub .apv-tab{font-size:var(--fs-sm);padding:0 2px}
  .apv-sub .apv-card{padding:var(--space-4)}
  .apv-sub .apv-formcard{padding-bottom:var(--space-4)}
  .apv-sub .apv-route{padding:0 var(--space-4) var(--space-4)}
  .apv-sub .apv-foot{padding-top:0}
  .apv-sub .apv-foot-in{flex-direction:column-reverse;align-items:stretch;gap:var(--space-3);padding-top:var(--space-4)}
  .apv-sub .apv-foot-r{align-items:stretch;text-align:left}
  .apv-sub .apv-send{width:100%;min-width:0}
  .apv-sub .form-grid-2,
  .apv-sub .apv-row3{grid-template-columns:minmax(0,1fr)}
  .apv-sub .input,
  .apv-sub select.input,
  .apv-sub textarea.input{font-size:calc(16px * var(--fz))}
  .apv-sub .apv-link{min-height:44px}
  .apv-sub .apv-thumb .btn{min-height:44px}
  .apv-sub .apv-photo-bar .btn{flex:1 1 auto}
}
`;

export function ensureSubmitStyle() {
  if (typeof document === 'undefined' || document.getElementById('apv-submit-style')) return;
  const st = document.createElement('style');
  st.id = 'apv-submit-style';
  st.textContent = CSS;
  document.head.appendChild(st);
}

export const SUBMIT_CSS = CSS;
