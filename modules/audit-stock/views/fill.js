/**
 * modules/audit-stock/views/fill.js — 月初盤點抽查・稽核填寫畫面（T2-3）
 *
 * 正本規格：docs/spec.md §4.6（mount(el,ctx) 回傳 unmount）、§4.7（ctx，含 viewId／params）、
 * §4.10（ctx.ui／ctx.fmt 簽章；UI 一律用 platform/css/components.css 既有 class，
 * 不新增色碼、不內嵌樣式）。
 *
 * 來源：~/mala-audit/js/views/audit.js（1157 行，window.Views.audit = {render}），
 * 拆成三支：本檔（骨架＋抽樣區＋品項清單，對照原檔 T4「抽樣區」段落）、
 * fill-cashbox.js（金庫抽查，對照原檔 615-645 行）、fill-submit.js（驗證／建送出內容／
 * 草稿，不碰 DOM 的純函式，對照原檔 44-97、252-300、647-777 行）。三支的行為合起來
 * 就是原檔的 render()，DOM 結構與 class 名盡量原樣保留（既有 e2e 的選擇器才不會失效）：
 * id（audit-store／audit-month／audit-drafts-card／audit-drafts-list／audit-mode-group／
 * audit-mode-hint／audit-draw／audit-add-input／audit-item-datalist／audit-add-unit／
 * audit-add-btn／audit-add-hint／audit-add-error／audit-count-warning／audit-items／
 * audit-vault-card／audit-vault-body／audit-tip-amount／audit-note／audit-submit-error／
 * audit-submit-btn／audit-retry-btn）與結構性 class（audit-item-row／audit-item-fill／
 * audit-item-qty-row／audit-choice-group／audit-verdict-btn／audit-vault-btn／
 * audit-anomaly-detail／audit-draft-row 等）都保留；舊版用 JS 內嵌 <style> 標記 active／
 * 顏色，這裡改疊 platform 既有的 .card／.table／.btn／.btn-primary／.btn-secondary／
 * .tag／.field／.input 等 class 負責外觀（spec §4.10：不新增色碼、不內嵌樣式）。
 *
 * 資料一律經 audit-shared/api.js 的 getAll(ctx)／submit(ctx, action, payload) 取得與
 * 送出（不自己呼叫 ctx.api），成功送出後 submit() 會自動 invalidate() 快取，下一次
 * 進報告頁（T2-4，尚未實作）呼叫 getAll() 就會拿到剛送出的新資料——這也是本檔不必
 * 像舊版 app.reload() 那樣手動重抓一次的原因（見下方 performSubmit() 的說明）。
 *
 * 寫入權限一律用 ctx.can('audit.write') 判斷（不比對角色代號字串，同 overview.js 的
 * 理由：manifest.js 的 fill 分頁本身就 requires:['audit.write']，正常路由不會讓沒權限
 * 的人進到這裡；這裡的 canWrite 檢查是第二道防線——見 spec §4.6 對「模組不得只信任
 * 平台已經擋過一次」的一貫做法，overview.js 的 canWrite 也是同樣用途）。沒有寫入權限
 * 時完全不畫表單，只顯示提示卡片，符合「看不到送出控制項」這條驗收。
 *
 * 覆蓋確認：舊版用一張行內卡片（#audit-overwrite-dialog）＋自己的確認／取消鈕；
 * 這裡改用 ctx.ui.confirm()（spec §4.10 已提供的標準確認框）——對使用者來說是同一個
 * 操作（送出前被問一次「確定要覆蓋嗎」）、同一個結果（確認才送出、取消不送出），
 * 只是介面元件從模組自己刻的卡片換成平台既有元件，行為等價，DOM 少了一組 id
 * （audit-overwrite-dialog 等），這點記在任務回報的「與舊版差異」。
 *
 * 抽查標準項數 SAMPLE_SIZE、金庫抽查、驗證、建送出內容、草稿存取都在另外兩支，
 * 本檔只負責畫面骨架、抽樣/品項清單的 DOM 與事件、以及把各段串起來。
 *
 * 【2026-12-22 改外觀（管理部門改版第 2 批；只改畫面，送出的請求、草稿鍵與格式、抽樣邏輯都沒動）】
 * 工具列一排（店、月份、完整／只填異常項、右邊草稿存檔時間）；電腦左右兩欄：左邊品項一項一列、
 * 右邊 360px 放金庫抽查、整單備註、送出（「還差幾項沒填」在送出旁邊）；手機一項一張卡、送出列固定在底部。
 * 換一項／加備註／刪除、草稿一覽的丟棄都收進該列「⋯」（audit-shared/api.js 的 auMenu；選項一直在畫面結構裡、
 * 只是藏起來，舊的 class／data 屬性照掛）。上面列的 id 與 data-role／data-act 都保留；舊的 .card／.btn 外觀 class
 * 換成 audit-shared/api.js 的 au- 系列。草稿存檔時間只記在這次畫面的記憶體（草稿格式不加欄位）。
 *
 * 【狀態保留（Eason 2026-08-15 指示補，任務①）】index.js 呼叫本函式時會多傳一個第三參數
 * `moduleState`（{get(), set(patch)}，見 modules/audit-stock/index.js 檔頭說明）：掛載時若
 * `moduleState.get().store`／`.month` 有值，優先當預設店別／月份（僅次於 ctx.params——那代表
 * 「從總覽點格子進來」的明確指定，優先序最高，同時也會回寫 moduleState，讓之後切到別的分頁
 * 延續這組明確指定）；使用者改選店／月時寫回 moduleState.set()，讓切到 report 分頁能接著看到
 * 同一組值。獨立單元測試（test/audit-stock-fill.test.mjs）呼叫 `mountFill(root, ctx)`
 * 不帶第三參數，`moduleState` 是 `undefined`，下面每處使用都先判斷存在才呼叫，行為與原本
 * 完全一致（既有測試斷言不受影響）。
 */
'use strict';

import { sortUnits } from '../../staff-shared/unit-order.js';
import * as sharedApi from '../../audit-shared/api.js';
import { auSeg, auMenu, auCloseMenus } from '../../audit-shared/api.js';
import { Sampling, Format } from '../../audit-shared/umd-bridge.js';
import * as FillSubmit from './fill-submit.js';
import { auditMonthList, yearMonthLabel } from '../../audit-shared/years.js';
import { mountVaultCard, buildChoiceGroup } from './fill-cashbox.js';

const { MODE_FULL, MODE_ANOMALY, SAMPLE_SIZE } = FillSubmit;

// ============================================================
// 小工具：DOM 建構（做法同 overview.js／fill-cashbox.js，模組自己一份）
// ============================================================

function el(tag, attrs, children) {
  const node = document.createElement(tag);
  if (attrs) {
    for (const key of Object.keys(attrs)) {
      const value = attrs[key];
      if (value === undefined || value === null) continue;
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      // hidden 走 IDL 屬性（同真實 DOM 的反映規則），因為畫面其餘地方一律用
      // `.hidden = true/false` 這個屬性切換顯示，不是走 attribute——兩邊要用同一套。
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

function pad2(n) {
  return (n < 10 ? '0' : '') + n;
}

// 可選月份＝2026 起到今年（台北時間）每年 12 個月，由 audit-shared/years.js 算（同總覽的年份下拉；2026-12-23 起不再寫死 2026）。
function buildMonthList() {
  return auditMonthList();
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
      el('div', { class: 'card-title', text: '稽核填寫' }),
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

  // ---- 資料狀態（destroyed 之前都可能被 loadData() 更新）----
  let config = { stores: [], reasons: [] };
  let allItems = [];
  let allDetails = [];
  let records = [];

  // ---- 畫面狀態 ----
  let mode = FillSubmit.loadMode();
  let currentStore = '';
  let currentMonth = '';
  let items = []; // [{name, unit, lastDrawn, book_qty, recount_qty, verdict, reason, note}]
  let vaultState = { change_fund: '', petty_cash: '', tip_amount: '', tip_match: '', note: '' };

  const months = buildMonthList();
  const params = ctx.params || {};

  // ============================================================
  // 骨架
  // ============================================================

  const selw = (node) => el('span', { class: 'au-selw' }, [node]);

  const storeSelect = el('select', { id: 'audit-store', class: 'au-sel', 'aria-label': '店' });
  const monthSelect = el('select', { id: 'audit-month', class: 'au-sel', 'aria-label': '月份' });
  months.forEach((m) => monthSelect.appendChild(el('option', { value: m, text: m + '（' + Format.monthLabel(m) + '）' })));

  const modeGroup = el('span', { id: 'audit-mode-group' });
  const draftTimeEl = el('span', { class: 'au-quiet au-draft-t', 'data-role': 'au-draft-time' });
  const bar = el('div', { class: 'au-bar', 'data-role': 'au-fillbar' }, [
    selw(storeSelect), selw(monthSelect), modeGroup, el('span', { class: 'au-sp' }), draftTimeEl
  ]);
  const modeHint = el('p', { id: 'audit-mode-hint', class: 'au-hint' });

  const draftsList = el('ul', { id: 'audit-drafts-list', class: 'au-dl' });
  const draftsCard = el('div', { class: 'au-pend is-open', id: 'audit-drafts-card', hidden: 'true' }, [
    el('div', { class: 'au-pt', text: '未送出的草稿' }),
    el('p', { class: 'au-dh', text: '填到一半離開的內容都還在，點一下就接著填。' }),
    draftsList
  ]);

  const drawBtn = el('button', { type: 'button', id: 'audit-draw', class: 'btn btn-secondary', text: '隨機抽 ' + SAMPLE_SIZE + ' 項' });
  const addInput = el('input', { type: 'text', id: 'audit-add-input', class: 'au-in', list: 'audit-item-datalist', 'aria-label': '品項名稱' });
  const datalist = el('datalist', { id: 'audit-item-datalist' });
  const addUnitInput = el('input', { type: 'text', id: 'audit-add-unit', class: 'au-in is-unit', placeholder: '單位', 'aria-label': '單位' });
  const addBtn = el('button', { type: 'button', id: 'audit-add-btn', class: 'btn btn-secondary' });
  const addHintEl = el('p', { id: 'audit-add-hint', class: 'au-hint' });
  const addErrorEl = el('p', { id: 'audit-add-error', class: 'au-err', hidden: 'true' });
  const warningEl = el('p', { id: 'audit-count-warning', class: 'au-warn', hidden: 'true' });
  const itemsEl = el('ul', { id: 'audit-items', class: 'au-il' });
  const countEl = el('span', { class: 'au-cnt', 'data-role': 'au-count' });
  const headEl = el('div', { class: 'au-ih', 'aria-hidden': 'true' });
  const emptyEl = el('p', { class: 'au-empty', 'data-role': 'au-empty', hidden: 'true' });

  const samplingCard = el('div', { class: 'au-card au-ic is-open', 'data-role': 'au-items-card', 'data-anom': '0' }, [
    el('div', { class: 'au-ch' }, [
      el('h3', { class: 'card-title', text: '品項抽查' }), countEl, el('span', { class: 'au-sp' }), drawBtn
    ]),
    el('div', { id: 'audit-add-row', class: 'au-add' }, [addInput, datalist, addUnitInput, addBtn]),
    el('div', { class: 'au-add-msg' }, [addHintEl, addErrorEl]),
    warningEl,
    headEl,
    itemsEl,
    emptyEl
  ]);

  const submitErrorEl = el('p', { id: 'audit-submit-error', class: 'au-err au-suberr', hidden: 'true' });
  const submitBtn = el('button', { type: 'button', id: 'audit-submit-btn', class: 'btn btn-secondary', text: '送出稽核' });
  const retryBtn = el('button', { type: 'button', id: 'audit-retry-btn', class: 'btn btn-secondary', text: '重試送出', hidden: 'true' });
  const progMain = el('b', { 'data-role': 'au-prog' });
  const progSub = el('small', { 'data-role': 'au-prog-sub' });
  const progDraft = el('small', { class: 'au-sub-d au-draft-t', 'data-role': 'au-draft-time-m' });
  const submitBar = el('div', { class: 'au-sub', 'data-role': 'au-sub' }, [
    el('div', { class: 'au-sub-t' }, [progMain, progSub, progDraft]),
    el('div', { class: 'au-sub-b' }, [retryBtn, submitBtn])
  ]);

  const vaultCardHandle = mountVaultCard(ctx, () => config, () => vaultState, (patch) => {
    vaultState = Object.assign({}, vaultState, patch);
    saveDraft();
    updateProgress();
  }, el('div', { class: 'au-subwrap' }, [submitErrorEl, submitBar]));

  const styleEl = el('style', { text: sharedApi.auFormStyleText() });
  const rootEl = el('div', { class: 'au-root au-fill', 'data-role': 'au-root' }, [
    bar,
    modeHint,
    draftsCard,
    el('div', { class: 'au-cols has-side' }, [samplingCard, el('div', { class: 'au-side' }, [vaultCardHandle.el])])
  ]);
  root.appendChild(styleEl);
  root.appendChild(rootEl);
  const stopNavTrack = sharedApi.auTrackBottomNav(rootEl);

  // ============================================================
  // 衍生資料
  // ============================================================

  function currentStoreItems() {
    return allItems.filter((it) => it.store === currentStore && it.active !== false);
  }
  function currentStoreDetails() {
    return allDetails.filter((d) => d.store === currentStore);
  }
  function libraryItem(name) {
    return currentStoreItems().filter((it) => it.name === name)[0] || null;
  }
  function findIndexByName(name) {
    return items.findIndex((it) => it.name === name);
  }

  // ============================================================
  // 渲染：填寫方式
  // ============================================================

  function renderMode() {
    // 兩段按鈕（auSeg）；按鈕文字是中文標籤、值是 MODE_FULL/MODE_ANOMALY（data-mode／.audit-mode-btn 沿用舊慣例）。
    while (modeGroup.firstChild) modeGroup.removeChild(modeGroup.firstChild);
    modeGroup.appendChild(auSeg({
      wrapClass: 'audit-choice-group',
      current: mode,
      btnClass: 'audit-mode-btn',
      options: [
        { value: MODE_FULL, label: '完整 ' + SAMPLE_SIZE + ' 項', attrs: { 'data-mode': MODE_FULL } },
        { value: MODE_ANOMALY, label: '只填異常項', attrs: { 'data-mode': MODE_ANOMALY } }
      ],
      onPick: onModeChange
    }));
    samplingCard.setAttribute('data-anom', mode === MODE_ANOMALY ? '1' : '0');

    if (mode === MODE_ANOMALY) {
      modeHint.textContent = '只輸入異常的品項，其餘視同正確；正確率固定以 ' + SAMPLE_SIZE + ' 項為分母計算。';
      drawBtn.hidden = true;
      addInput.setAttribute('placeholder', '輸入異常品項名稱加入');
      addBtn.textContent = '加入異常品項';
    } else {
      modeHint.textContent = '抽滿 ' + SAMPLE_SIZE + ' 項逐項核定正確／異常，正確率以實際清單項數為分母。';
      drawBtn.hidden = false;
      addInput.setAttribute('placeholder', '輸入品項名稱加入');
      addBtn.textContent = '加入品項';
    }
    hideAddError();
  }

  function onModeChange(next) {
    if (next === mode) return;
    saveDraft(); // 先把目前模式的內容存起來，再換過去（兩把 key 各存各的）
    mode = next;
    FillSubmit.persistMode(mode);
    tryRestoreOrReset();
  }

  // ============================================================
  // 渲染：品項清單
  // ============================================================

  function renderDatalist() {
    while (datalist.firstChild) datalist.removeChild(datalist.firstChild);
    currentStoreItems().forEach((it) => {
      datalist.appendChild(el('option', { value: it.name }));
    });
  }

  function setWarning(text, kind) {
    warningEl.className = 'au-warn' + (kind ? ' tag ' + kind : '');
    warningEl.textContent = text || '';
    warningEl.hidden = !text;
  }

  function renderWarning() {
    if (mode === MODE_ANOMALY) {
      if (FillSubmit.tooManyAnomalies(mode, items.length, SAMPLE_SIZE)) {
        setWarning('異常 ' + items.length + ' 項，已超過標準 ' + SAMPLE_SIZE + ' 項，請刪除多餘項目後再送出', 'tag-danger');
        return;
      }
      const counts = Format.anomalyOnlyCounts(items.length, SAMPLE_SIZE);
      setWarning('異常 ' + items.length + ' 項，其餘視同正確 → 正確率 ' + counts.correct_rate +
        '%（' + counts.correct_count + '／' + SAMPLE_SIZE + '，分母固定 ' + SAMPLE_SIZE + ' 項）', 'tag');
      return;
    }
    if (items.length === SAMPLE_SIZE) {
      setWarning('', '');
    } else {
      // 品項庫不足 SAMPLE_SIZE 項時會抽不滿——這是正常情況、不是錯誤，只用提示告知，
      // 不擋任何操作（會計可以用下面的「加入品項」現場補，也可以不補直接送出）。
      setWarning('目前 ' + items.length + ' 項（標準 ' + SAMPLE_SIZE + ' 項）', 'tag-warn');
    }
  }

  function hideAddError() {
    addErrorEl.hidden = true;
    addErrorEl.textContent = '';
  }
  function showAddError(msg) {
    addErrorEl.textContent = msg;
    addErrorEl.hidden = false;
  }

  // ---- 進度（「填好 5 / 20」「還差幾項沒填」）：規則照 FillSubmit.validate 的逐項檢查，只用來顯示、不擋任何動作 ----
  function reasonOk(it) {
    if (!it.reason) return false;
    return !(it.reason === '其他' && !(it.note && it.note.trim()));
  }
  function itemDone(it) {
    if (!it.unit || !String(it.unit).trim()) return false;
    if (FillSubmit.isBlankNumber(it.book_qty) || FillSubmit.isBlankNumber(it.recount_qty)) return false;
    if (mode === MODE_ANOMALY) return reasonOk(it);
    if (it.verdict === '正確') return true;
    return it.verdict === '異常' && reasonOk(it);
  }
  function vaultLeft() {
    const v = vaultState;
    let n = 0;
    if (v.change_fund !== '正確' && v.change_fund !== '不正確') n++;
    if (v.petty_cash !== '正確' && v.petty_cash !== '不正確') n++;
    if (FillSubmit.isBlankNumber(v.tip_amount)) n++;
    if (v.tip_match !== '相符' && v.tip_match !== '不相符') n++;
    return n;
  }

  function updateProgress() {
    const total = items.length;
    const done = items.filter(itemDone).length;
    countEl.textContent = mode === MODE_ANOMALY ? '已填 ' + total + ' 項' : '填好 ' + done + ' / ' + total;
    const itemsLeft = total - done;
    const vLeft = vaultLeft();
    const left = itemsLeft + vLeft;
    if (mode !== MODE_ANOMALY && total === 0) {
      progMain.textContent = '還沒抽樣';
      progSub.textContent = '先按「隨機抽 ' + SAMPLE_SIZE + ' 項」';
    } else if (left === 0) {
      progMain.textContent = '都填好了';
      progSub.textContent = '可以送出';
    } else {
      progMain.textContent = '還差 ' + left + ' 項沒填';
      progSub.textContent = [itemsLeft ? '品項 ' + itemsLeft : '', vLeft ? '金庫 ' + vLeft : ''].filter(Boolean).join('、');
    }
    const ready = left === 0 && !(mode !== MODE_ANOMALY && total === 0);
    submitBtn.className = 'btn ' + (ready ? 'btn-primary' : 'btn-secondary');
  }

  // ---- 草稿存檔時間：只記在這次畫面的記憶體（草稿本身的格式不加欄位）----
  let draftStamp = '';
  let draftRestored = false;
  let stampMuted = false;
  function hhmm() {
    const t = new Date(Date.now() + 8 * 3600e3); // 台北時間，同 fill-submit.js 的日期慣例
    return pad2(t.getUTCHours()) + ':' + pad2(t.getUTCMinutes());
  }
  function draftHasContent() {
    const v = vaultState;
    return items.length > 0 || !!(v.change_fund || v.petty_cash || v.tip_amount || v.tip_match || v.note);
  }
  function updateDraftTime() {
    const text = draftStamp ? '草稿 ' + draftStamp + ' 已存' : (draftRestored ? '已載入先前的草稿' : '');
    draftTimeEl.textContent = text;
    progDraft.textContent = text;
  }

  // 一列「⋯」裡「加備註」打開的品項（只在這次畫面裡記著；備註有內容或原因選「其他」時本來就會顯示）
  const noteOpen = new Set();
  let focusNoteFor = '';
  const noteInputs = {};

  function buildItemRow(it, idx) {
    const anomalyMode = mode === MODE_ANOMALY;
    const isAnomaly = anomalyMode || it.verdict === '異常';
    const unitTxt = it.unit ? '（' + it.unit + '）' : '';

    const flagSpan = it.lastDrawn
      ? escEl(ctx, 'span', { class: 'audit-item-flag au-flag' }, '⚠ ' + it.lastDrawn + ' 抽過')
      : null;
    const nameBlock = el('div', { class: 'au-nm' }, [escEl(ctx, 'span', { class: 'audit-item-name' }, it.name), flagSpan]);

    const bookInput = el('input', {
      type: 'number', step: 'any', inputmode: 'decimal', class: 'au-in is-num audit-book-qty', 'aria-label': '門市盤點數',
      value: it.book_qty === undefined || it.book_qty === null ? '' : it.book_qty
    });
    const recountInput = el('input', {
      type: 'number', step: 'any', inputmode: 'decimal', class: 'au-in is-num audit-recount-qty', 'aria-label': '會計複盤數',
      value: it.recount_qty === undefined || it.recount_qty === null ? '' : it.recount_qty
    });
    function markDiff() {
      const diff = !FillSubmit.isBlankNumber(bookInput.value) && !FillSubmit.isBlankNumber(recountInput.value) &&
        Number(bookInput.value) !== Number(recountInput.value);
      recountInput.className = 'au-in is-num audit-recount-qty' + (diff ? ' is-diff' : '');
    }
    markDiff();
    bookInput.addEventListener('input', () => {
      it.book_qty = bookInput.value;
      markDiff();
      saveDraft();
      updateProgress();
    });
    recountInput.addEventListener('input', () => {
      it.recount_qty = recountInput.value;
      markDiff();
      saveDraft();
      updateProgress();
    });
    const bookCell = el('label', { class: 'au-q is-book' }, [el('span', { class: 'au-ql', text: '門市盤點' + unitTxt }), bookInput]);
    const recountCell = el('label', { class: 'au-q is-rec' }, [el('span', { class: 'au-ql', text: '會計複盤' + unitTxt }), recountInput]);

    let unitCell;
    if (it.unit) {
      unitCell = el('div', { class: 'au-un' }, [escEl(ctx, 'span', { class: 'audit-item-unit' }, it.unit)]);
    } else {
      // 品項庫有項目當初沒印單位（留空），抽到這種項目異常說明會少一塊，缺單位的當場補。
      const unitInput = el('input', {
        type: 'text', class: 'au-in is-need audit-item-unit-input audit-unit-fix', value: '', placeholder: '缺單位', 'aria-label': '單位（缺，請補）'
      });
      unitInput.addEventListener('input', () => {
        it.unit = unitInput.value;
        saveDraft();
        updateProgress();
      });
      unitCell = el('label', { class: 'au-un is-fix' }, [el('span', { class: 'au-ql', text: '單位（缺，請補上）' }), unitInput]);
    }

    const verdictCell = anomalyMode ? null : el('div', { class: 'au-vd' }, [buildChoiceGroup(
      'verdict', ['正確', '異常'], it.verdict, (g, v) => onVerdictChange(it.name, v), 'audit-verdict-btn', { block: true }
    )]);

    let reasonCell = null;
    let noteCell = null;
    const noteVisible = isAnomaly && (it.reason === '其他' || !!(it.note && String(it.note).trim()) || noteOpen.has(it.name));
    if (isAnomaly) {
      const reasonSelect = el('select', { class: 'au-sel audit-reason', 'aria-label': '異常原因' });
      reasonSelect.appendChild(el('option', { value: '', text: '請選擇異常原因' }));
      (config.reasons || []).forEach((r) => reasonSelect.appendChild(el('option', { value: r, text: r })));
      reasonSelect.value = it.reason || '';
      reasonSelect.addEventListener('change', () => {
        it.reason = reasonSelect.value;
        saveDraft();
        renderItems();
      });
      reasonCell = el('div', { class: 'au-rs' }, [el('span', { class: 'au-selw is-fill' }, [reasonSelect])]);
    }
    if (noteVisible) {
      const noteInput = el('input', {
        type: 'text', class: 'au-in audit-item-note', value: it.note || '', 'aria-label': '備註',
        placeholder: it.reason === '其他' ? '必填：請說明原因' : '備註（選填）'
      });
      noteInput.addEventListener('input', () => {
        it.note = noteInput.value;
        saveDraft();
        updateProgress();
      });
      noteInputs[it.name] = noteInput;
      noteCell = el('div', { class: 'au-nt' }, [noteInput]);
    }

    // 換一項／加備註／刪除都收進「⋯」；選項照舊帶 .audit-item-redraw／.audit-item-remove 與 data-name
    const menuItems = [];
    if (isAnomaly && !noteVisible) {
      menuItems.push({ text: '加備註', cls: 'audit-item-note-add', attrs: { 'data-act': 'note', 'data-name': it.name }, onClick: () => onAddNote(it.name) });
    }
    if (!anomalyMode) {
      menuItems.push({ text: '換一項', cls: 'audit-item-redraw', attrs: { 'data-act': 'redraw', 'data-name': it.name }, onClick: () => onRedraw(it.name) });
    }
    menuItems.push({ text: '刪除', cls: 'audit-item-remove', danger: true, attrs: { 'data-act': 'remove', 'data-name': it.name }, onClick: () => onRemove(it.name) });
    const menu = auMenu({ label: '「' + it.name + '」的更多動作', items: menuItems });

    return el('li', {
      class: 'audit-item-row au-row' + (isAnomaly && !anomalyMode ? ' is-bad' : ''), 'data-item': it.name, 'data-unit': it.unit
    }, [el('span', { class: 'au-ix', text: String(idx + 1) }), nameBlock, bookCell, recountCell, unitCell, verdictCell, reasonCell, menu.el, noteCell]);
  }

  function renderHead() {
    while (headEl.firstChild) headEl.removeChild(headEl.firstChild);
    const cols = [['#', ''], ['品項', ''], ['門市盤點', 'is-r'], ['會計複盤', 'is-r'], ['單位', '']];
    if (mode !== MODE_ANOMALY) cols.push(['正確／異常', '']);
    cols.push(['異常原因', ''], ['', '']);
    cols.forEach((c) => headEl.appendChild(el('span', { class: c[1], text: c[0] })));
  }

  function renderItems() {
    auCloseMenus();
    while (itemsEl.firstChild) itemsEl.removeChild(itemsEl.firstChild);
    Object.keys(noteInputs).forEach((k) => { delete noteInputs[k]; });
    items.forEach((it, idx) => itemsEl.appendChild(buildItemRow(it, idx)));
    renderHead();
    headEl.hidden = !items.length;
    emptyEl.hidden = items.length > 0;
    emptyEl.textContent = mode === MODE_ANOMALY
      ? '沒有異常品項的話，不用加品項，直接填下面的金庫抽查再送出（其餘 ' + SAMPLE_SIZE + ' 項視同正確）。'
      : '按右上角「隨機抽 ' + SAMPLE_SIZE + ' 項」開始，或在上面一格輸入品項名稱加入。';
    renderWarning();
    saveDraft();
    updateProgress();
    if (focusNoteFor) {
      const target = noteInputs[focusNoteFor];
      focusNoteFor = '';
      if (target && typeof target.focus === 'function') target.focus();
    }
  }

  function setItems(newItems) {
    items = newItems;
    renderItems();
  }

  function onAddNote(name) {
    noteOpen.add(name);
    focusNoteFor = name;
    renderItems();
  }

  function onRedraw(name) {
    const idx = findIndexByName(name);
    if (idx === -1) return;
    const currentNames = items.map((it) => it.name);
    const replacement = Sampling.redrawOne(currentNames, currentStoreItems(), currentStoreDetails());
    if (replacement) {
      items = items.slice();
      items[idx] = FillSubmit.normalizeItem(replacement, mode);
      renderItems();
    } else {
      ctx.ui.toast('已無其他品項可替換', 'warn');
    }
  }

  function onRemove(name) {
    items = items.filter((it) => it.name !== name);
    renderItems();
  }

  function onVerdictChange(name, verdict) {
    const idx = findIndexByName(name);
    if (idx === -1) return;
    items[idx].verdict = verdict;
    if (verdict !== '異常') {
      items[idx].reason = '';
      items[idx].note = '';
    }
    renderItems();
  }

  function addItemByName(name) {
    hideAddError();
    name = (name || '').trim();
    if (!name) {
      showAddError('請先輸入品項名稱');
      return;
    }
    if (items.some((it) => it.name === name)) {
      showAddError('「' + name + '」已在清單中');
      return;
    }
    const hit = libraryItem(name);
    const unit = hit ? (addUnitInput.value.trim() || hit.unit || '') : addUnitInput.value.trim();
    if (!unit) {
      showAddError(hit
        ? '品項庫沒有填「' + name + '」的單位，請補一個（例：包、盒、公斤）'
        : '「' + name + '」不在品項庫，請一併填單位（例：包、盒、公斤）');
      return;
    }
    items = items.concat([FillSubmit.normalizeItem({
      name, unit, lastDrawn: Sampling.lastDrawnOf(name, currentStoreDetails())
    }, mode)]);
    renderItems();
    addInput.value = '';
    addUnitInput.value = '';
    addHintEl.textContent = '';
  }

  // ============================================================
  // 草稿還原／重置
  // ============================================================

  function saveDraft() {
    FillSubmit.saveDraft(draftOwner, currentStore, currentMonth, mode, items, vaultState);
    if (!stampMuted && draftHasContent()) {
      draftStamp = hhmm();
      draftRestored = false;
      updateDraftTime();
    }
  }

  function applyDraft(draft) {
    items = (draft.items || []).map((it) => FillSubmit.normalizeItem(it, mode));
    const v = draft.vault || {};
    vaultState = {
      change_fund: v.change_fund || '',
      petty_cash: v.petty_cash || '',
      tip_amount: v.tip_amount !== undefined && v.tip_amount !== null ? v.tip_amount : '',
      tip_match: v.tip_match || '',
      note: v.note || ''
    };
  }

  function resetState() {
    items = [];
    vaultState = { change_fund: '', petty_cash: '', tip_amount: '', tip_match: '', note: '' };
  }

  function tryRestoreOrReset() {
    const draft = FillSubmit.loadDraft(draftOwner, currentStore, currentMonth, mode);
    if (draft) {
      applyDraft(draft);
    } else {
      resetState();
    }
    noteOpen.clear();
    // 重畫時會順手把同一份內容再存一次，那不算「剛存的」：存檔時間留到使用者真的改了東西才更新
    stampMuted = true;
    renderMode();
    renderItems();
    vaultCardHandle.refresh();
    stampMuted = false;
    draftStamp = '';
    draftRestored = !!draft && draftHasContent();
    updateDraftTime();
    updateProgress();
    renderDrafts();
    hideSubmitError();
    retryBtn.hidden = true;
  }

  // ============================================================
  // 未送出草稿一覽
  // ============================================================

  function storeLabel(code) {
    const hit = (config.stores || []).find((s) => s.code === code);
    return hit ? hit.name : code;
  }

  function renderDrafts() {
    const others = FillSubmit.listDrafts(draftOwner).filter(
      (d) => !(d.store === currentStore && d.month === currentMonth && d.mode === mode)
    );
    while (draftsList.firstChild) draftsList.removeChild(draftsList.firstChild);
    if (!others.length) {
      draftsCard.hidden = true;
      return;
    }
    draftsCard.hidden = false;
    others.forEach((d) => {
      const modeTxt = d.mode === MODE_ANOMALY ? '只填異常項' : '完整 ' + SAMPLE_SIZE + ' 項';
      const resumeBtn = escEl(ctx, 'button', {
        type: 'button', class: 'audit-draft-resume', 'data-key': d.key
      }, storeLabel(d.store) + '　' + yearMonthLabel(d.month) + '（' + modeTxt + '·已填 ' + d.count + ' 項）');
      resumeBtn.addEventListener('click', () => resumeDraft(d.key));

      // 丟棄草稿收進「⋯」：動作照舊（只刪這一把草稿 key、重畫一覽），舊的 class／data-key 掛在選項上
      const menu = auMenu({
        label: '這份草稿的更多動作',
        items: [{
          text: '丟棄草稿', cls: 'audit-draft-drop', danger: true, attrs: { 'data-key': d.key },
          onClick: () => {
            FillSubmit.dropDraft(draftOwner, d.key);
            renderDrafts();
          }
        }]
      });

      draftsList.appendChild(el('li', { class: 'audit-draft-row au-dr' }, [resumeBtn, menu.el]));
    });
  }

  function resumeDraft(key) {
    const payload = FillSubmit.readDraftByKey(draftOwner, key);
    if (!payload) return;
    saveDraft(); // 先保住目前這一份
    currentStore = payload.store;
    currentMonth = payload.month;
    mode = /_anomaly$/.test(key) ? MODE_ANOMALY : MODE_FULL;
    FillSubmit.persistMode(mode);
    writeModuleState(moduleState, { store: currentStore, month: currentMonth });
    storeSelect.value = currentStore;
    monthSelect.value = currentMonth;
    renderDatalist();
    tryRestoreOrReset();
  }

  // ============================================================
  // 送出
  // ============================================================

  function hideSubmitError() {
    submitErrorEl.hidden = true;
    submitErrorEl.textContent = '';
  }
  function showSubmitError(msg) {
    submitErrorEl.textContent = msg;
    submitErrorEl.hidden = false;
  }
  function showSubmitFailure() {
    showSubmitError('送出失敗，草稿已保留，請按下方「重試送出」再試一次');
    retryBtn.hidden = false;
    ctx.ui.toast('送出失敗，請重試', 'danger');
  }

  async function performSubmit() {
    hideSubmitError();
    retryBtn.hidden = true;
    submitBtn.disabled = true;
    submitBtn.textContent = '送出中…';
    const record = FillSubmit.buildRecord({ store: currentStore, month: currentMonth, mode, items, vault: vaultState, sampleSize: SAMPLE_SIZE });
    const details = FillSubmit.buildDetails({ store: currentStore, month: currentMonth, items, mode });
    try {
      const res = await sharedApi.submit(ctx, 'submitAudit', { record, details });
      if (destroyed) return;
      submitBtn.disabled = false;
      submitBtn.textContent = '送出稽核';
      if (res && res.ok && res.data && res.data.dryRun) {
        // 試跑模式（?dryrun=1）：audit-shared/api.js 攔下寫入、回 {dryRun:true}。
        // 不能當成功——草稿保留、不導頁，否則會計以為送成了、內容卻沒進正式表（2026-10-29，同 stores.js）。
        ctx.ui.toast('試跑模式：未實際寫入，草稿已保留', 'ok');
      } else if (res && res.ok) {
        // submit() 成功時已經呼叫過 invalidate()（見 audit-shared/api.js），下一次
        // 進報告頁（T2-4）呼叫 getAll() 就會拿到剛送出的新資料，不必像舊版
        // app.reload() 那樣在這裡手動重抓一次。
        FillSubmit.clearDraft(draftOwner, currentStore, currentMonth);
        ctx.ui.toast('稽核已送出', 'ok');
        ctx.nav('report', { store: currentStore, month: currentMonth });
      } else {
        showSubmitFailure();
      }
    } catch (e) {
      if (destroyed) return;
      submitBtn.disabled = false;
      submitBtn.textContent = '送出稽核';
      showSubmitFailure();
    }
  }

  async function doSubmit() {
    hideSubmitError();
    const errors = FillSubmit.validate({ mode, items, vault: vaultState, sampleSize: SAMPLE_SIZE });
    if (errors.length) {
      showSubmitError(errors.join('\n'));
      ctx.ui.toast('請修正下列問題再送出', 'danger');
      return;
    }
    const key = Format.recordKey(currentStore, currentMonth);
    const existing = records.find((r) => r.record_key === key);
    if (existing) {
      const ok = await ctx.ui.confirm('將覆蓋 ' + (existing.audit_date || '') + ' 的紀錄，確定送出？');
      if (!ok || destroyed) return;
    }
    await performSubmit();
  }

  // ============================================================
  // 事件：選店／選月
  // ============================================================

  function onStoreChange() {
    saveDraft();
    currentStore = storeSelect.value;
    FillSubmit.persistLastStore(currentStore);
    writeModuleState(moduleState, { store: currentStore });
    renderDatalist();
    tryRestoreOrReset();
  }
  function onMonthChange() {
    saveDraft();
    currentMonth = monthSelect.value;
    writeModuleState(moduleState, { month: currentMonth });
    tryRestoreOrReset();
  }
  storeSelect.addEventListener('change', onStoreChange);
  monthSelect.addEventListener('change', onMonthChange);

  drawBtn.addEventListener('click', () => {
    setItems(Sampling.drawSample(currentStoreItems(), currentStoreDetails(), SAMPLE_SIZE).map((it) => FillSubmit.normalizeItem(it, mode)));
  });
  addBtn.addEventListener('click', () => addItemByName(addInput.value));
  addInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault ? e.preventDefault() : null;
      addItemByName(addInput.value);
    }
  });

  submitBtn.addEventListener('click', () => { doSubmit(); });
  retryBtn.addEventListener('click', () => { performSubmit(); });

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
      config = (res.data && res.data.config) || { stores: [], reasons: [] };
      allItems = (res.data && res.data.items) || [];
      allDetails = (res.data && res.data.details) || [];
      records = (res.data && res.data.records) || [];

      while (storeSelect.firstChild) storeSelect.removeChild(storeSelect.firstChild);
      sortUnits((config.stores || []).slice().sort((a, b) => (a.order || 0) - (b.order || 0)), (s) => s.code).forEach((s) => {
        storeSelect.appendChild(escEl(ctx, 'option', { value: s.code }, s.name));
      });

      currentStore = pickDefaultStore();
      storeSelect.value = currentStore;

      // 月份優先序：ctx.params（從總覽點格子進來，明確指定）＞ moduleState（切分頁帶過來的
      // 選擇，任務①）＞ 草稿續填 ＞ 當月／預設。carriedMonth 只在沒有 params.month 時才採用，
      // 理由同 pickDefaultStore()：params 代表更明確的使用者意圖，優先序最高。
      const carriedMonth = params.month ? null : readModuleState(moduleState).month;
      const useCarriedMonth = carriedMonth && months.indexOf(carriedMonth) !== -1;
      // 不是從別處帶 month 進來、也沒有可用的 moduleState 月份時，若這家店有未送出的草稿，
      // 落在那份草稿的月份與模式上（同舊版 latestDraftForStore()：否則只回到店、月份卻是
      // 當月，看起來像內容不見了）。
      const resumeTarget = (params.month || useCarriedMonth) ? null : FillSubmit.latestDraftForStore(draftOwner, currentStore);
      const realMonthStr = FillSubmit.currentMonth(); // 台北時間（2026-10-29，同 index.js badge）
      currentMonth = params.month
        ? params.month
        : (useCarriedMonth
            ? carriedMonth
            : (resumeTarget ? resumeTarget.month : (months.indexOf(realMonthStr) !== -1 ? realMonthStr : months[0])));
      if (months.indexOf(currentMonth) === -1) currentMonth = months[0];
      monthSelect.value = currentMonth;
      mode = resumeTarget ? resumeTarget.mode : mode;

      // 把（可能來自 params／草稿續填／預設值算出來的）最終選擇同步回模組層狀態，讓切到
      // 別的分頁也能延續這組值（任務①：不只是「使用者手動改選時才寫回」，掛載當下算出來的
      // 有效選擇本身就代表「目前選的店別／月份」）。
      writeModuleState(moduleState, { store: currentStore, month: currentMonth });

      renderDatalist();
      tryRestoreOrReset();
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
    auCloseMenus();
    stopNavTrack();
    [rootEl, styleEl].forEach((n) => {
      if (n && n.parentNode) n.parentNode.removeChild(n);
    });
  };
}
