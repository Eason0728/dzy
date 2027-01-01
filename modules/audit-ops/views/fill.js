/**
 * modules/audit-ops/views/fill.js — 營運稽核表・稽核填寫畫面（T2-5）
 *
 * 正本規格：docs/spec.md §4.6（mount(el,ctx) 回傳 unmount）、§4.7（ctx，含 viewId／params）、
 * §4.10（ctx.ui／ctx.fmt 簽章；UI 一律用 platform/css/components.css 既有 class，
 * 不新增色碼、不內嵌樣式）。
 *
 * 來源：~/mala-audit/js/views/ops.js（457 行，window.Views.ops = {render}）。原檔是單一
 * render() 直接組 innerHTML 字串＋querySelectorAll 綁事件；這裡照 audit-stock/views/fill.js
 * （T2-3 已驗收的範本）的做法改成 DOM 建構（el()/escEl()）＋目標式局部重繪，純規則
 * （驗證／建送出內容／草稿）抽到 fill-submit.js，不碰 DOM 方便單元測試。DOM 結構與
 * class 名盡量原樣保留（既有 e2e 的選擇器才不會全部失效）：id（ops-store／ops-month／
 * ops-auditor／ops-submit／ops-message／ops-s-pass／ops-s-fail／ops-s-pending）與
 * 結構性 class（ops-drafts／ops-draft-link／ops-filter／ops-group／ops-item／
 * is-fail／is-pass／ops-item-text／ops-tag-track／ops-item-btns／ops-vbtn／
 * sel-pass／sel-fail／ops-tbtn／sel／ops-note／ops-empty／ops-stats／ops-filters）
 * 都保留；舊版用 JS 內嵌 class 標記顏色，這裡改疊 platform 既有的 .card／.btn／
 * .btn-primary／.btn-secondary／.tag／.tag-ok／.tag-danger／.tag-warn／.field／
 * .input 等 class 負責外觀（spec §4.10：不新增色碼、不內嵌樣式）。
 *
 * 【2026-12-22 改外觀（只改畫面，送出的請求、草稿格式、localStorage 鍵都沒動）】
 * 上排店／月份／稽核人員一排；題目一題一行（題號、題目、「合格｜未完成」兩段按鈕、☆追蹤）；
 * 說明框只有判「未完成」或打星才展開，切回合格收起但值留在 entries（草稿與送出都照舊帶著，
 * 收起又有說明時列上有「有說明」小連結可再打開）；上面一排篩選標籤帶題數；右邊 360px 面板
 * （已檢查、目前合格率、還差幾題、送出，已送過時醒目提示會整筆蓋掉）；手機版送出列固定在底部四格上面。
 * 樣式 AUO_CSS 放這支（報告頁也用），共用零件在 audit-shared/api.js 的 AU_CSS；舊 id／結構性 class 照留。
 *
 * 這張表不能拿掉的兩條規則（任務指示明講：拿掉任何一條就是把這張表變成裝飾品）：
 * ①未完成的項目必填說明 ②稽核人員必填。兩條都在 fill-submit.js 的 auditorError()／
 * missingNoteError() 裡各自獨立實作，這裡的 doSubmit() 依原檔順序（先查稽核人員、
 * 再查未完成說明）呼叫，行為逐字元對照原檔 submit()。
 *
 * 資料一律經 audit-shared/api.js 的 getAll(ctx)／submit(ctx, action, payload) 取得與
 * 送出（不自己呼叫 ctx.api），成功送出後 submit() 會自動 invalidate() 快取。
 *
 * 寫入權限一律用 ctx.can('audit.write') 判斷（不比對角色代號字串，同 audit-stock 的
 * fill.js／overview.js 的理由）。沒有寫入權限時完全不畫表單，只顯示提示卡片，符合
 * 「看不到送出控制項」這條驗收。
 *
 * 與舊版行為上的已知差異，見檔案最下方「與舊版差異」註記。
 *
 * 【狀態保留（Eason 2026-08-15 指示補，任務①）】index.js 呼叫本函式時會多傳一個第三參數
 * `moduleState`（{get(), set(patch)}，見 modules/audit-ops/index.js 檔頭說明；這是
 * audit-ops 自己的一份，不與 audit-stock 共用）：做法逐字元照抄
 * modules/audit-stock/views/fill.js（任務①已驗收的範本）。獨立單元測試
 * （test/audit-ops.test.mjs）呼叫 `mountFill(root, ctx)` 不帶第三參數時行為不變。
 */
'use strict';

import { sortUnits } from '../../staff-shared/unit-order.js';
import * as sharedApi from '../../audit-shared/api.js';
import { OpsChecklist, Format } from '../../audit-shared/umd-bridge.js';
import * as FillSubmit from './fill-submit.js';
import { auditMonthList, yearMonthLabel } from '../../audit-shared/years.js';

// 篩選標籤的順序與字樣（2026-12-22 改版）：全部、還沒檢查、未完成、合格、追蹤；每個帶「符合的題數」。
// key 與篩選規則不變（追蹤＝打星的＋判未完成的，同舊版）。
const FILTERS = [
  { key: 'all', label: '全部' },
  { key: 'pending', label: '還沒檢查' },
  { key: 'fail', label: '未完成' },
  { key: 'pass', label: '合格' },
  { key: 'track', label: '追蹤' }
];

// 篩選規則（純函式；畫面與標籤上的數字共用同一支，數字＝點下去會看到的題數）
function entryMatches(filterKey, entry) {
  if (filterKey === 'all') return true;
  if (filterKey === 'pass') return entry.verdict === '合格';
  if (filterKey === 'fail') return entry.verdict === '未完成';
  if (filterKey === 'pending') return entry.verdict === '未檢查';
  if (filterKey === 'track') return !!entry.track || entry.verdict === '未完成';
  return true;
}

const H = 'var(--hairline, var(--line))';
const WARN_LINE = 'color-mix(in srgb, var(--warn) 28%, transparent)';

// 填寫頁、報告頁共用的樣式（掛在 .au-root 底下、class 一律 auo- 前綴或既有 ops-／report- class）。
// 共用零件（.au-sel、.au-bar、.au-card、.au-link…）在 audit-shared/api.js 的 AU_CSS，這裡只放營運稽核自己要的。
// 放在這支而不是新檔：新增模組檔會讓 platform/preload-map.js 過期。
export const AUO_CSS = `
.au-root [hidden]{display:none !important}
.au-root button{font-family:inherit}

/* ---- 上排：店、月份、稽核人員 ---- */
.auo-bar{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.auo-inw{display:inline-flex;align-items:center;gap:8px;min-width:0;max-width:100%;height:38px;border:1px solid var(--line);border-radius:10px;background:var(--card);padding:0 12px 0 12px;cursor:text}
.auo-inl{flex:0 0 auto;color:var(--muted);font-size:calc(14px * var(--fz));white-space:nowrap}
.auo-in{width:150px;min-width:0;max-width:100%;height:100%;border:0;background:transparent;color:var(--ink);font:inherit;font-size:calc(15px * var(--fz));padding:0;outline:0}
.auo-inw:focus-within{outline:2px solid var(--brand);outline-offset:1px}
.auo-in::placeholder{color:var(--muted);opacity:1}
.auo-note:focus-visible,.auo-tag:focus-visible,.auo-seg button:focus-visible,.ops-tbtn:focus-visible,.auo-peek:focus-visible,.auo-draft:focus-visible{outline:2px solid var(--brand);outline-offset:1px}
.auo-drafts{display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px;font-size:calc(13.5px * var(--fz));color:var(--muted)}
.auo-draft{height:30px;padding:0 12px;border:1px solid var(--line);border-radius:999px;background:var(--card);color:var(--brand);font-size:calc(13.5px * var(--fz));font-weight:600;cursor:pointer}

/* ---- 主體：左邊題目、右邊面板（手機與窄螢幕上下排） ---- */
.auo-main{display:grid;grid-template-columns:minmax(0,1fr);gap:12px;align-items:start}
.auo-side{display:contents}
.auo-notice{order:1}
.auo-sum{order:2}
.auo-listcard{order:3}
.auo-foot{order:4}
.auo-listcard{background:var(--card);border-radius:14px;box-shadow:var(--shadow);overflow:hidden;min-width:0}
.auo-tags{display:flex;gap:8px;flex-wrap:wrap;padding:12px 16px;min-width:0}
.auo-tag{height:32px;padding:0 14px;border:0;border-radius:999px;background:${H};color:var(--ink);font-size:calc(14px * var(--fz));font-weight:600;white-space:nowrap;cursor:pointer}
.auo-tag b{font-weight:600;margin-left:4px;font-variant-numeric:tabular-nums}
.auo-tag.is-on{background:var(--ink);color:var(--card)}

/* ---- 題目清單：一題一行 ---- */
.auo-list{border-top:1px solid ${H}}
.auo-list .ops-group{margin:0;padding:8px 16px;background:var(--bg);color:var(--muted);font-size:calc(13px * var(--fz));font-weight:600;border-bottom:1px solid ${H}}
.auo-list .ops-group:not(:first-child){border-top:1px solid ${H}}
.auo-list .ops-item{display:grid;grid-template-columns:30px minmax(0,1fr) auto 40px;column-gap:12px;align-items:center;padding:9px 12px 9px 13px;border-left:3px solid transparent;border-bottom:1px solid ${H}}
.auo-list .ops-item:last-child{border-bottom:0}
.auo-list .ops-item.is-fail{background:color-mix(in srgb, var(--danger-light) 55%, var(--card));border-left-color:var(--danger)}
.auo-n{color:var(--muted);font-size:calc(13px * var(--fz));font-variant-numeric:tabular-nums;text-align:right}
.auo-list .ops-item-text{margin:0;font-size:calc(15px * var(--fz));line-height:1.45;overflow-wrap:anywhere;min-width:0}
.auo-seg{display:inline-flex;gap:2px;padding:3px;border-radius:10px;background:${H}}
.auo-seg .ops-vbtn{height:34px;min-width:76px;padding:0 14px;border:0;border-radius:8px;background:transparent;color:var(--muted);font-size:calc(14.5px * var(--fz));font-weight:600;cursor:pointer;white-space:nowrap}
.auo-seg .ops-vbtn.sel-pass{background:var(--ok);color:var(--ink-inverse)}
.auo-seg .ops-vbtn.sel-fail{background:var(--danger);color:var(--ink-inverse)}
.auo-list .ops-tbtn{width:40px;height:40px;padding:0;border:0;border-radius:10px;background:none;color:var(--muted);font-size:calc(22px * var(--fz));line-height:1;cursor:pointer}
.auo-list .ops-tbtn.sel{color:var(--warn)}
.auo-notewrap{grid-column:2 / -1;margin-top:8px}
.auo-note{display:block;width:100%;min-height:58px;padding:8px 12px;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink);font:inherit;font-size:calc(14.5px * var(--fz));line-height:1.45;resize:vertical}
.auo-note::placeholder{color:var(--muted);opacity:1}
.auo-note.is-need{border-color:var(--danger)}
.auo-peek{grid-column:2 / -1;justify-self:start;max-width:100%;margin-top:4px;padding:0;border:0;background:none;color:var(--brand);font-size:calc(13px * var(--fz));font-weight:600;cursor:pointer;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.auo-list .ops-empty{margin:0;padding:22px 16px;text-align:center}

/* ---- 右邊面板 ---- */
.auo-sum{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:baseline;gap:6px 12px;background:var(--card);border-radius:14px;box-shadow:var(--shadow);padding:14px 16px;min-width:0}
.auo-chk{font-size:calc(14px * var(--fz));color:var(--muted)}
.auo-chk b{color:var(--ink);font-variant-numeric:tabular-nums}
.auo-rate-row{display:flex;align-items:baseline;gap:8px;font-size:calc(14px * var(--fz));color:var(--muted)}
.auo-rate{font-size:calc(28px * var(--fz));font-weight:700;line-height:1.2;color:var(--ink);font-variant-numeric:tabular-nums}
.auo-prog{grid-column:1 / -1;height:6px;border-radius:99px;background:${H};overflow:hidden}
.auo-prog i{display:block;height:100%;border-radius:99px;background:var(--brand)}
.auo-break{grid-column:1 / -1;margin:0;font-size:calc(13.5px * var(--fz));color:var(--muted)}
.auo-break b{color:var(--ink);font-variant-numeric:tabular-nums}
.auo-rule{grid-column:1 / -1;margin:0;font-size:calc(12.5px * var(--fz));color:var(--muted)}
.auo-notice{margin:0;display:flex;flex-direction:column;gap:2px;padding:12px 14px;border:1px solid ${WARN_LINE};border-radius:14px;background:var(--warn-light);color:var(--ink);font-size:calc(14px * var(--fz));line-height:1.5}
.auo-notice b{color:var(--warn);font-size:calc(15px * var(--fz))}
.auo-foot{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;padding:12px 16px;background:var(--card);border-radius:14px;box-shadow:var(--shadow);min-width:0;position:sticky;bottom:0;z-index:5}
.auo-msg{flex:1 1 100%;margin:0;color:var(--danger);font-size:calc(13.5px * var(--fz));overflow-wrap:anywhere}
.auo-msg.is-busy{color:var(--muted)}
.auo-left{flex:1 1 0;min-width:0;font-size:calc(13.5px * var(--fz));color:var(--muted)}
.auo-submit{flex:0 0 auto;height:40px;padding:0 22px;white-space:nowrap}

@media (min-width:1300px){
  .auo-main{grid-template-columns:minmax(0,1fr) 360px;gap:16px}
  .auo-listcard{grid-column:1;grid-row:1}
  .auo-side{display:flex;flex-direction:column;grid-column:2;grid-row:1;position:sticky;top:var(--auo-top,72px);min-width:0}
  .auo-notice{margin-bottom:12px}
  .auo-sum{display:flex;flex-direction:column;align-items:stretch;gap:6px;border-radius:14px 14px 0 0;box-shadow:none;padding:16px 18px 14px}
  .auo-rate-row{flex-direction:column-reverse;gap:0}
  .auo-rate{font-size:calc(40px * var(--fz))}
  .auo-prog{margin-top:6px}
  .auo-foot{position:static;border-radius:0 0 14px 14px;border-top:1px solid ${H};box-shadow:var(--shadow);padding:14px 18px}
}
@media (max-width:860px){
  .auo-bar>.au-selw:nth-child(1){flex:1 1 100%}
  .auo-bar>.au-selw:nth-child(2){flex:0 0 auto}
  .auo-bar>.au-selw .au-sel{width:100%}
  .auo-inw{flex:1 1 0}
  .auo-inl{display:none}
  .auo-in{width:100%}
  .auo-bar .au-sp{display:none}
  .auo-main{padding-bottom:76px}
  .auo-break,.auo-rule{display:none}
  .auo-tags{padding:10px 12px;gap:6px}
  .auo-tag{padding:0 12px;height:34px}
  .auo-list .ops-group{padding:8px 14px}
  .auo-list .ops-item{grid-template-columns:minmax(0,1fr) 40px;row-gap:8px;padding:12px 8px 12px 14px}
  .auo-n{display:none}
  .auo-list .ops-item-text{grid-column:1;grid-row:1}
  .auo-list .ops-tbtn{grid-column:2;grid-row:1}
  .auo-seg{grid-column:1 / -1;grid-row:2;display:flex}
  .auo-seg .ops-vbtn{flex:1 1 0;height:42px;min-width:0}
  .auo-notewrap,.auo-peek{grid-column:1 / -1}
  .auo-notewrap{margin-top:0}
  .auo-peek{margin-top:0}
  .auo-foot{position:fixed;left:0;right:0;bottom:var(--auo-tabs,calc(var(--bottom-nav-h,56px) + 9px + env(safe-area-inset-bottom,0px)));z-index:25;border-radius:0;box-shadow:0 -2px 12px rgba(0,0,0,.08);border-top:1px solid ${H};padding:10px 16px}
  .auo-foot .auo-msg{max-height:28vh;overflow-y:auto}
}

/* ---- 報告頁 ---- */
.auo-rep{padding:16px 18px;min-width:0}
.auo-rep .report-header h3{margin:0 0 6px;font-size:calc(18px * var(--fz));overflow-wrap:anywhere}
.auo-rep .report-meta{margin:0 0 8px}
.auo-rep h4{margin:16px 0 8px;font-size:calc(15px * var(--fz))}
.auo-rep .report-rate{display:inline-block;margin-bottom:8px}
.auo-rep .ops-stats{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:4px}
.auo-allpass{border:1px solid ${H};border-radius:12px;overflow:hidden}
.auo-allpass>summary{padding:12px 14px;cursor:pointer;list-style:none;background:var(--ok-light);color:var(--ok);font-weight:600;font-size:calc(14.5px * var(--fz))}
.auo-allpass>summary::-webkit-details-marker{display:none}
.auo-allpass>summary::before{content:"▸ ";display:inline-block;width:1.1em}
.auo-allpass[open]>summary::before{content:"▾ "}
.auo-allpass .table-wrap{margin:0;border:0;border-radius:0}
.auo-rep .table-wrap{overflow-x:auto}
@media (max-width:860px){
  .auo-rep{padding:14px 12px}
  .auo-bar .au-link{margin-left:auto}
}
`;

// 可選月份＝2026 起到今年（台北時間）每年 12 個月，由 audit-shared/years.js 算（同總覽的年份下拉；2026-12-23 起不再寫死 2026）。
function buildMonthList() {
  return auditMonthList();
}

// ============================================================
// 小工具：DOM 建構（做法同 audit-stock/views/fill.js，模組自己一份）
// ============================================================

function el(tag, attrs, children) {
  const node = document.createElement(tag);
  if (attrs) {
    for (const key of Object.keys(attrs)) {
      const value = attrs[key];
      if (value === undefined || value === null) continue;
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key === 'hidden') node.hidden = true;
      else node.setAttribute(key, value);
    }
  }
  if (children) {
    for (const child of children) if (child) node.appendChild(child);
  }
  return node;
}

function escEl(ctx, tag, attrs, value) {
  const node = el(tag, attrs);
  node.innerHTML = ctx.fmt.esc(value);
  return node;
}

/** 讀取模組層狀態（moduleState 可能是 undefined，見檔頭「狀態保留」說明）。 */
function readModuleState(moduleState) {
  if (moduleState && typeof moduleState.get === 'function') return moduleState.get() || {};
  return {};
}
function writeModuleState(moduleState, patch) {
  if (moduleState && typeof moduleState.set === 'function') moduleState.set(patch);
}

/**
 * @param {HTMLElement} root 殼／index.js 給的掛載點
 * @param {object} ctx spec §4.7
 * @param {{get:function, set:function}} [moduleState] 模組層「目前選的店別／月份」（任務①，選填）
 * @returns {function} unmount
 */
export function mountFill(root, ctx, moduleState) {
  let destroyed = false;
  const canWrite = ctx.can('audit.write');

  if (!canWrite) {
    const card = el('div', { class: 'card' }, [
      el('div', { class: 'card-title', text: '營運稽核填寫' }),
      el('p', { class: 'field-hint', text: '沒有填寫權限，無法使用這個分頁。' })
    ]);
    root.appendChild(card);
    return function unmount() {
      destroyed = true;
      if (card.parentNode) card.parentNode.removeChild(card);
    };
  }

  // 草稿只認目前登入者（GPT 複審第 2 條）：換人登入看不到前一個人的草稿
  const draftOwner = ctx.user && ctx.user.id ? String(ctx.user.id) : '';

  // ---- 資料狀態 ----
  let config = { stores: [] };
  let opsData = { ops_records: [], ops_details: [] };

  // ---- 畫面狀態 ----
  let store = '';
  let month = '';
  let auditor = '';
  let entries = FillSubmit.blankEntries();
  let filter = 'all'; // 同舊版：換店／換月／換草稿不重置篩選，只有第一次載入預設 'all'
  let source = 'new';
  let submitting = false;

  const months = buildMonthList();
  const params = ctx.params || {};

  // ============================================================
  // 骨架
  // ============================================================

  const storeSelect = el('select', { id: 'ops-store', class: 'au-sel' });
  const monthSelect = el('select', { id: 'ops-month', class: 'au-sel' });
  months.forEach((m) => monthSelect.appendChild(el('option', { value: m, text: m.slice(0, 4) + ' 年 ' + Number(m.slice(5)) + ' 月' })));
  const auditorInput = el('input', { type: 'text', id: 'ops-auditor', class: 'auo-in', placeholder: '稽核人員（必填）', 'aria-label': '稽核人員' });
  const auditorWrap = el('label', { class: 'auo-inw' }, [el('span', { class: 'auo-inl', text: '稽核人員' }), auditorInput]);

  const styleEl = el('style', { text: sharedApi.AU_CSS + AUO_CSS });
  const wrapEl = el('div', { class: 'au-root auo-fill', 'data-role': 'au-root' });

  // 上排：店、月份、稽核人員放同一排（手機：店一排、月份與稽核人員一排）
  const barEl = el('div', { class: 'au-bar auo-bar' }, [
    el('span', { class: 'au-selw' }, [el('label', { class: 'au-sr', for: 'ops-store', text: '店別' }), storeSelect]),
    el('span', { class: 'au-selw' }, [el('label', { class: 'au-sr', for: 'ops-month', text: '月份' }), monthSelect]),
    auditorWrap,
    el('span', { class: 'au-sp' })
  ]);

  const draftsEl = el('div', { class: 'ops-drafts auo-drafts', id: 'ops-drafts', hidden: 'true' });

  // 右邊面板
  const noticeEl = el('p', { class: 'field-hint auo-notice', 'data-role': 'ops-overwrite', hidden: 'true' });
  const statChecked = el('b', { id: 'ops-s-checked', text: '0' });
  const statTotal = el('b', { id: 'ops-s-total', text: '0' });
  const statRate = el('b', { id: 'ops-s-rate', class: 'auo-rate', text: '0%' });
  const statPass = el('b', { id: 'ops-s-pass', text: '0' });
  const statFail = el('b', { id: 'ops-s-fail', text: '0' });
  const statTrack = el('b', { id: 'ops-s-track', text: '0' });
  const statPending = el('b', { id: 'ops-s-pending', text: '0' });
  const progBar = el('i');
  const sumEl = el('div', { class: 'auo-sum', 'data-role': 'ops-summary' }, [
    el('div', { class: 'auo-chk' }, [el('span', { text: '已檢查 ' }), statChecked, el('span', { text: ' / ' }), statTotal]),
    el('div', { class: 'auo-rate-row' }, [el('span', { text: '目前合格率' }), statRate]),
    el('div', { class: 'auo-prog' }, [progBar]),
    el('p', { class: 'auo-break' }, [
      el('span', { text: '合格 ' }), statPass, el('span', { text: '　未完成 ' }), statFail,
      el('span', { text: '　★追蹤 ' }), statTrack, el('span', { text: '　還沒檢查 ' }), statPending
    ]),
    el('p', { class: 'auo-rule', text: '合格率＝合格題數 ÷ 全部題數，還沒檢查的題目先不算合格。' })
  ]);

  const messageEl = el('p', { id: 'ops-message', class: 'field-hint auo-msg', hidden: 'true' });
  const leftEl = el('span', { class: 'auo-left', text: '' });
  const submitBtn = el('button', { type: 'button', id: 'ops-submit', class: 'btn btn-primary auo-submit', text: '送出營運稽核' });
  const footEl = el('div', { class: 'auo-foot', 'data-role': 'ops-foot' }, [messageEl, leftEl, submitBtn]);

  // 左邊：篩選標籤＋題目清單
  const filtersEl = el('div', { class: 'ops-filters auo-tags' });
  const listEl = el('div', { class: 'ops-list auo-list', id: 'ops-list' });
  const listCard = el('div', { class: 'auo-listcard' }, [filtersEl, listEl]);

  const sideEl = el('div', { class: 'auo-side' }, [noticeEl, sumEl, footEl]);
  const mainEl = el('div', { class: 'auo-main' }, [listCard, sideEl]);
  [barEl, draftsEl, mainEl].forEach((n) => wrapEl.appendChild(n));
  root.appendChild(styleEl);
  root.appendChild(wrapEl);

  // 右邊面板在電腦版黏在頁頂分頁列下面、手機的送出列貼在底部四格上面：兩個高度都量 DOM（沒有就用 CSS 預設值）
  function fitSide() {
    if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return;
    if (!wrapEl.style || typeof wrapEl.style.setProperty !== 'function') return;
    const nav = document.querySelector('[data-role="view-nav"]');
    wrapEl.style.setProperty('--auo-top', ((nav && nav.offsetHeight ? nav.offsetHeight : 0) + 12) + 'px');
    const tabs = document.querySelector('.m-tabs');
    const rect = tabs && typeof tabs.getBoundingClientRect === 'function' ? tabs.getBoundingClientRect() : null;
    const th = (rect && rect.height) || (tabs && tabs.offsetHeight) || 0;
    if (th) wrapEl.style.setProperty('--auo-tabs', Math.round(th * 100) / 100 + 'px');
  }
  const hasWin = typeof window !== 'undefined' && window && typeof window.addEventListener === 'function';
  if (hasWin) window.addEventListener('resize', fitSide);
  // 「字體」倍率一改，底部分頁列就變高：除了視窗大小，分頁列自己的高度變了也要重量
  let tabsObserver = null;
  if (typeof document !== 'undefined' && typeof document.querySelector === 'function' && typeof ResizeObserver === 'function') {
    const tabsNode = document.querySelector('.m-tabs');
    if (tabsNode) {
      tabsObserver = new ResizeObserver(fitSide);
      tabsObserver.observe(tabsNode);
    }
  }

  // ============================================================
  // 渲染：頂部（店／月／稽核人員／覆蓋提示）
  // ============================================================

  function renderTop() {
    storeSelect.value = store;
    monthSelect.value = month;
    auditorInput.value = auditor;
    const submitted = source === 'submitted';
    const key = store + '_' + month;
    const resting = !submitted && (opsData.ops_records || []).some((r) => r.record_key === key && r.status === '輪休');
    noticeEl.hidden = !submitted && !resting;
    while (noticeEl.firstChild) noticeEl.removeChild(noticeEl.firstChild);
    if (submitted) {
      noticeEl.appendChild(escEl(ctx, 'b', {}, '這家店 ' + Format.monthText(month, FillSubmit.currentMonth()) + '已經送出過'));
      noticeEl.appendChild(el('span', { text: '現在是修改模式。再送出一次，會整筆蓋掉原本送出的內容。' }));
    } else if (resting) {
      noticeEl.appendChild(escEl(ctx, 'b', {}, '這家店 ' + Format.monthText(month, FillSubmit.currentMonth()) + '標記為本月不稽核'));
      noticeEl.appendChild(el('span', { text: '照常填寫送出的話，會改成已稽核。' }));
    }
  }

  // ============================================================
  // 渲染：未送出草稿一覽（同舊版 render() 裡的 draftsHtml，排除正在填的這筆）
  // ============================================================

  function storeLabel(code) {
    const hit = (config.stores || []).filter((s) => s.code === code)[0];
    return hit ? hit.name : code;
  }

  function renderDrafts() {
    while (draftsEl.firstChild) draftsEl.removeChild(draftsEl.firstChild);
    const currentKey = Format.recordKey(store, month);
    const others = FillSubmit.listDrafts(draftOwner).filter((d) => d.record_key !== currentKey);
    if (!others.length) {
      draftsEl.hidden = true;
      return;
    }
    draftsEl.hidden = false;
    draftsEl.appendChild(el('span', { text: '未送出草稿：' }));
    others.forEach((d) => {
      const label = storeLabel(d.store) + ' ' + yearMonthLabel(d.month);
      const btn = escEl(ctx, 'button', {
        type: 'button', class: 'auo-draft ops-draft-link',
        'data-store': d.store, 'data-month': d.month
      }, label);
      btn.addEventListener('click', () => {
        store = d.store;
        month = d.month;
        writeModuleState(moduleState, { store, month });
        loadEntriesForCurrent();
      });
      draftsEl.appendChild(btn);
    });
  }

  // ============================================================
  // 渲染：統計
  // ============================================================

  function renderStats() {
    const c = FillSubmit.counts(entries);
    const checked = c.pass + c.fail;
    statChecked.textContent = String(checked);
    statTotal.textContent = String(c.total);
    statRate.textContent = c.pass_rate + '%';
    statPass.textContent = String(c.pass);
    statFail.textContent = String(c.fail);
    statTrack.textContent = String(c.track);
    statPending.textContent = String(c.pending);
    progBar.style.width = (c.total > 0 ? Math.round(checked / c.total * 100) : 0) + '%';
    leftEl.textContent = c.pending > 0 ? '還有 ' + c.pending + ' 項沒檢查' : '全部 ' + c.total + ' 項都檢查完了';
  }

  // ============================================================
  // 渲染：篩選鈕
  // ============================================================

  function filterCount(key) {
    return OpsChecklist.flat.filter((it) => entryMatches(key, entries[it.id] || FillSubmit.emptyEntry())).length;
  }

  function renderFilters() {
    while (filtersEl.firstChild) filtersEl.removeChild(filtersEl.firstChild);
    FILTERS.forEach((f) => {
      const active = filter === f.key;
      const btn = el('button', {
        type: 'button',
        id: 'ops-f-' + f.key,
        class: 'auo-tag ops-filter' + (active ? ' is-on sel' : ''),
        'data-filter': f.key,
        'aria-pressed': active ? 'true' : 'false'
      }, [el('span', { text: f.label }), el('b', { text: String(filterCount(f.key)) })]);
      btn.addEventListener('click', () => {
        filter = f.key;
        renderFilters();
        renderList();
      });
      filtersEl.appendChild(btn);
    });
  }

  // ============================================================
  // 渲染：清單（依分類分組、依篩選顯示；同舊版 listHtml()／itemHtml()）
  // ============================================================

  function matchesFilter(entry) {
    return entryMatches(filter, entry);
  }

  function onVerdictClick(id, v) {
    const entry = entries[id];
    entry.verdict = (entry.verdict === v) ? '未檢查' : v; // 再點一次取消，回未檢查（同舊版）
    delete openNotes[id]; // 手動打開的說明框，換判定就照規則收合（未完成／打星才展開）
    saveDraftNow();
    renderStats();
    renderFilters(); // 標籤上的題數跟著變
    renderList();
  }

  function onTrackClick(id) {
    entries[id].track = !entries[id].track;
    delete openNotes[id];
    saveDraftNow();
    renderStats(); // 追蹤數也在面板統計裡（2026-10-29 資料帶入測試抓到沒更新）
    renderFilters();
    renderList();
  }

  // 說明框：判「未完成」或打星時展開；其他時候收起來，但已寫的說明一直留在 entries 裡
  // （草稿、送出的 payload 都照舊帶著）；收起來又有說明的題目，列上留一個「有說明」小連結可以再打開。
  const openNotes = {};

  function noteClass(e) {
    return 'auo-note ops-note' + (e.verdict === '未完成' && !String(e.note || '').trim() ? ' is-need' : '');
  }

  function buildItemNode(it, no) {
    const e = entries[it.id] || FillSubmit.emptyEntry();
    const isFail = e.verdict === '未完成';
    const isPass = e.verdict === '合格';
    const hasNote = String(e.note || '').trim() !== '';
    const noteOpen = isFail || !!e.track || !!openNotes[it.id];
    const cls = 'ops-item' + (isFail ? ' is-fail' : '') + (isPass ? ' is-pass' : '') + (e.track ? ' is-track' : '');

    const numEl = el('span', { class: 'auo-n', text: String(no) });
    const textEl = escEl(ctx, 'p', { class: 'ops-item-text' }, it.text);

    const passBtn = el('button', {
      type: 'button',
      class: 'ops-vbtn' + (isPass ? ' sel-pass' : ''),
      'data-verdict': '合格', 'data-item': it.id, 'aria-pressed': isPass ? 'true' : 'false', text: '合格'
    });
    passBtn.addEventListener('click', () => onVerdictClick(it.id, '合格'));

    const failBtn = el('button', {
      type: 'button',
      class: 'ops-vbtn' + (isFail ? ' sel-fail' : ''),
      'data-verdict': '未完成', 'data-item': it.id, 'aria-pressed': isFail ? 'true' : 'false', text: '未完成'
    });
    failBtn.addEventListener('click', () => onVerdictClick(it.id, '未完成'));

    const segEl = el('div', { class: 'ops-item-btns auo-seg', role: 'group', 'aria-label': '判定' }, [passBtn, failBtn]);

    const trackBtn = el('button', {
      type: 'button',
      class: 'ops-tbtn' + (e.track ? ' sel' : ''),
      'data-track': '1', 'data-item': it.id, title: e.track ? '追蹤中（再點取消）' : '加入追蹤',
      'aria-label': e.track ? '追蹤中，再點取消' : '加入追蹤', 'aria-pressed': e.track ? 'true' : 'false',
      text: e.track ? '★' : '☆'
    });
    trackBtn.addEventListener('click', () => onTrackClick(it.id));

    const noteEl = el('textarea', {
      class: noteClass(e), 'data-item': it.id, rows: '2',
      placeholder: isFail ? '缺失說明（判未完成必填）' : '備註（選填）'
    });
    noteEl.value = e.note || '';
    // input 只存不重畫（同舊版：每打一個字就重畫會把輸入游標搶走，打到一半跳掉）。
    noteEl.addEventListener('input', () => {
      entries[it.id].note = noteEl.value;
      noteEl.className = noteClass(entries[it.id]);
      saveDraftNow();
    });
    const noteWrap = el('div', { class: 'auo-notewrap', hidden: noteOpen ? null : 'true' }, [noteEl]);

    const kids = [numEl, textEl, segEl, trackBtn, noteWrap];
    if (!noteOpen && hasNote) {
      const peek = el('button', { type: 'button', class: 'auo-peek', 'data-item': it.id, 'data-act': 'open-note' });
      const oneLine = String(e.note).replace(/\s+/g, ' ').trim();
      peek.textContent = '有說明：' + (oneLine.length > 40 ? oneLine.slice(0, 40) + '…' : oneLine);
      peek.addEventListener('click', () => {
        openNotes[it.id] = true;
        renderList();
      });
      kids.push(peek);
    }
    return el('div', { class: cls, 'data-item': it.id }, kids);
  }

  function renderList() {
    while (listEl.firstChild) listEl.removeChild(listEl.firstChild);
    let lastGroup = null;
    let shown = 0;
    OpsChecklist.flat.forEach((it, idx) => {
      const e = entries[it.id] || FillSubmit.emptyEntry();
      if (!matchesFilter(e)) return;
      if (it.group !== lastGroup) {
        listEl.appendChild(escEl(ctx, 'h3', { class: 'ops-group' }, it.cat + '｜' + it.group));
        lastGroup = it.group;
      }
      listEl.appendChild(buildItemNode(it, idx + 1));
      shown++;
    });
    if (!shown) listEl.appendChild(el('p', { class: 'ops-empty field-hint', text: '這個篩選沒有項目。' }));
  }

  function fullRender() {
    fitSide();
    renderTop();
    renderDrafts();
    renderStats();
    renderFilters();
    renderList();
  }

  // ============================================================
  // 草稿存取
  // ============================================================

  function saveDraftNow() {
    FillSubmit.saveDraft(draftOwner, store, month, auditor, entries);
  }

  function loadEntriesForCurrent() {
    hideMessage();
    const loaded = FillSubmit.loadEntriesFor(draftOwner, store, month, opsData);
    entries = loaded.entries;
    auditor = loaded.auditor;
    source = loaded.from;
    FillSubmit.persistLastStore(store);
    fullRender();
  }

  // ============================================================
  // 訊息列
  // ============================================================

  function hideMessage() {
    messageEl.hidden = true;
    messageEl.textContent = '';
  }
  function showMessage(text, busy) {
    messageEl.textContent = text;
    messageEl.className = 'field-hint auo-msg' + (busy ? ' is-busy' : '');
    messageEl.hidden = false;
  }

  // ============================================================
  // 送出
  // ============================================================

  async function performSubmit() {
    submitting = true;
    submitBtn.disabled = true;
    submitBtn.textContent = '送出中…';
    showMessage('送出中…', true);

    const details = FillSubmit.detailList(entries);
    const record = FillSubmit.buildRecord({ store, month, auditor, details });
    const payloadDetails = FillSubmit.buildDetails({ store, month, details });

    try {
      const res = await sharedApi.submit(ctx, 'submitOpsAudit', { record, details: payloadDetails });
      if (destroyed) return;
      submitting = false;
      submitBtn.disabled = false;
      submitBtn.textContent = '送出營運稽核';
      if (res && res.ok && res.data && res.data.dryRun) {
        // 試跑模式（?dryrun=1）：寫入被 audit-shared/api.js 攔下。不當成功——草稿保留、不導頁（2026-10-29，同 audit-stock）。
        hideMessage();
        ctx.ui.toast('試跑模式：未實際寫入，草稿已保留', 'ok');
      } else if (res && res.ok) {
        // submit() 成功時已經呼叫過 invalidate()（見 audit-shared/api.js），下一次進報告頁
        // 呼叫 getAll() 就會拿到剛送出的新資料，不必像舊版 app.reload() 那樣手動重抓一次。
        FillSubmit.clearDraft(draftOwner, record.record_key);
        hideMessage();
        ctx.ui.toast('營運稽核已送出', 'ok');
        ctx.nav('report', { store, month });
      } else {
        showMessage('送出失敗：' + ((res && res.error) || '請重試'));
      }
    } catch (e) {
      if (destroyed) return;
      submitting = false;
      submitBtn.disabled = false;
      submitBtn.textContent = '送出營運稽核';
      showMessage('送出失敗：' + e);
    }
  }

  async function doSubmit() {
    hideMessage();
    const details = FillSubmit.detailList(entries);

    // 規則①：稽核人員必填——沒填就只顯示這一條，不疊加其他錯誤（同舊版短路順序）。
    const aErr = FillSubmit.auditorError(auditor);
    if (aErr) {
      showMessage(aErr);
      return;
    }

    // 規則②：判「未完成」的項目必填說明——擋下並把篩選切到「未完成」，方便直接補（同舊版）。
    const mErr = FillSubmit.missingNoteError(details);
    if (mErr) {
      showMessage(mErr.message);
      filter = 'fail';
      renderFilters();
      renderList();
      return;
    }

    await performSubmit();
  }

  submitBtn.addEventListener('click', () => {
    if (submitting) return;
    doSubmit();
  });

  // ============================================================
  // 事件：選店／選月／稽核人員
  // ============================================================

  function onStoreChange() {
    store = storeSelect.value;
    writeModuleState(moduleState, { store });
    loadEntriesForCurrent();
  }
  function onMonthChange() {
    month = monthSelect.value;
    writeModuleState(moduleState, { month });
    loadEntriesForCurrent();
  }
  storeSelect.addEventListener('change', onStoreChange);
  monthSelect.addEventListener('change', onMonthChange);

  auditorInput.addEventListener('input', () => {
    auditor = auditorInput.value;
    saveDraftNow();
  });

  // ============================================================
  // 初始化
  // ============================================================

  function pickDefaultStore() {
    const codes = (config.stores || []).map((s) => s.code);
    if (params.store && codes.indexOf(params.store) !== -1) return params.store;
    const carried = readModuleState(moduleState).store;
    if (carried && codes.indexOf(carried) !== -1) return carried;
    const saved = FillSubmit.loadLastStore();
    if (saved && codes.indexOf(saved) !== -1) return saved;
    return codes[0] || '';
  }

  async function loadData() {
    ctx.ui.loading(true);
    try {
      const res = await sharedApi.getAll(ctx);
      if (destroyed) return;
      if (!res || res.ok !== true) {
        ctx.ui.toast((res && res.error) || '發生錯誤，請稍後再試', 'danger');
        return;
      }
      config = (res.data && res.data.config) || { stores: [] };
      opsData = {
        ops_records: (res.data && res.data.ops_records) || [],
        ops_details: (res.data && res.data.ops_details) || []
      };

      while (storeSelect.firstChild) storeSelect.removeChild(storeSelect.firstChild);
      sortUnits((config.stores || []).slice().sort((a, b) => (a.order || 0) - (b.order || 0)), (s) => s.code).forEach((s) => {
        storeSelect.appendChild(escEl(ctx, 'option', { value: s.code }, s.name));
      });

      store = pickDefaultStore();
      storeSelect.value = store;

      // 月份優先序同 audit-stock/views/fill.js：params ＞ moduleState（任務①）＞ 當月／預設。
      const carriedMonth = params.month ? null : readModuleState(moduleState).month;
      const realMonthStr = FillSubmit.currentMonth();   // 台北時間（2026-10-29，同 audit-stock）
      month = params.month
        || (carriedMonth && months.indexOf(carriedMonth) !== -1 ? carriedMonth : null)
        || (months.indexOf(realMonthStr) !== -1 ? realMonthStr : months[0]);
      if (months.indexOf(month) === -1) month = months[0];
      monthSelect.value = month;
      writeModuleState(moduleState, { store, month });

      loadEntriesForCurrent();
    } catch (e) {
      if (!destroyed) ctx.ui.toast('發生錯誤，請稍後再試', 'danger');
    } finally {
      if (!destroyed) ctx.ui.loading(false);
    }
  }

  loadData();

  return function unmount() {
    destroyed = true;
    storeSelect.removeEventListener('change', onStoreChange);
    monthSelect.removeEventListener('change', onMonthChange);
    if (hasWin && typeof window.removeEventListener === 'function') window.removeEventListener('resize', fitSide);
    if (tabsObserver) tabsObserver.disconnect();
    [wrapEl, styleEl].forEach((n) => {
      if (n && n.parentNode) n.parentNode.removeChild(n);
    });
  };
}

// ============================================================
// 與舊版差異（供任務回報引用，行為都是刻意的等價轉換，不是遺漏）：
//
// 1. 舊版把「填寫進度」存在模組層 var st（IIFE 模組級變數），只要整個 SPA 沒重新整理，
//    使用者在稽核填寫頁與其他頁之間切換，即使完全沒動過任何欄位，回到這頁也會停在
//    剛才選的店／月。新架構每次切分頁都是全新 mount()（見 spec §4.6），這個「純瀏覽、
//    沒有任何輸入」狀態下的記憶點沒有對應物件可以延續。使用者一旦做過任何輸入（含只是
//    選了店／月，因為 store 切換會呼叫 persistLastStore()），資料就已經進草稿或
//    ops_last_store，重新進頁仍會回到同一份內容——只有「選了店月、完全沒填任何東西、
//    幾秒內就切走又切回」這種極短暫的中間態不會被記住，不影響任何資料完整性。
// 2. 「讀不到店別清單，請重新登入」這條錯誤文案沒有搬：canWrite 本身已代表登入成功
//    （沒有合法 token 走不到這裡），config.stores 為空是理論上不會發生的情況，同
//    audit-stock/views/fill.js 也沒有對這個邊界情況加防禦文案。
// ============================================================
