/**
 * modules/audit-stock/views/overview.js — 月初盤點抽查・總覽畫面（T2-2）
 *
 * 正本規格：docs/spec.md §4.6（mount(el,ctx) 回傳 unmount）、§4.7（ctx 逐字元形狀）、
 * §4.10（ctx.ui／ctx.fmt 簽章；UI 一律用 platform/css/components.css 既有 class，
 * 不新增色碼、不內嵌樣式）。
 *
 * 來源：~/mala-audit/js/views/overview.js（204 行，window.Views.overview = {render}）。
 * DOM 結構與資料語意盡量原樣保留（既有 e2e 的選擇器才不會全部失效）：id
 * （overview-year／btn-start-audit／btn-mark-rest／rest-dialog／rest-store／
 * rest-month／rest-error／rest-confirm／rest-cancel）與舊版的結構性 class
 * （overview-toolbar／overview-actions／overview-grid-wrap／overview-grid／
 * grid-cell，含 data-store／data-month／data-clickable）都保留，但拿掉全部行內
 * style，改疊上 platform 既有的 .card／.table／.table-wrap／.btn／.tag／.field
 * 等 class 負責實際外觀——舊版本身就沒有這套元件可用，是這次搬遷才補上的。
 *
 * 資料一律經 audit-shared/api.js 的 getAll(ctx)／submit(ctx, action, payload)
 * 取得與送出（不自己呼叫 ctx.api），成功送出後 submit() 會自動 invalidate 快取。
 *
 * 角色判斷：舊版用 app.state.role === 'accountant' 決定要不要顯示「開始稽核」
 * 「本月不抽查」兩個動作。舊系統只有 accountant／viewer 兩種角色，只有 accountant
 * 能寫入；新系統的權限碼對照（spec §4.2／§4.3）裡，也只有 accountant（與萬用字元
 * admin）持有 audit.write，其餘角色都沒有——與舊版行為等價，所以改用
 * ctx.can('audit.write') 判斷，而不是比對角色代號字串（角色代號本身不是 ctx 該給
 * 模組拿來做業務判斷的東西，spec §4.7 只保證 ctx.user.role 存在，沒保證角色清單
 * 不會再變動；can() 才是穩定的判斷介面）。
 *
 * 【2026-12-22 改外觀（管理部門改版第 1 批，只改畫面）】工具列一排（年份、右邊「開始稽核」）、摘要四格、
 * 黃色區塊（本月還沒抽查的店，每家一列：本月不抽查／開始稽核）、12 個月表依分數上色（本月沒做＝紅色虛線「未做」）、
 * 手機本月一列一家。畫面零件在 audit-shared/api.js 的 createOverviewShell（營運稽核總覽共用）。
 * 動作都沒變：markRest 的 action 與 payload、已稽核月份前端擋、點格子開報告、開始稽核導到 fill（黃色區塊那顆多帶店與月份，
 * 跟首頁待辦點進來是同一種導法）。原本的「本月不抽查」鈕（#btn-mark-rest）改成工具列（年份旁）的小連結「標記其他月份不抽查」，
 * 黃色區塊每家店的「本月不抽查」用同一個確認表單、預先選好店與本月。
 */

'use strict';

import { sortUnits } from '../../staff-shared/unit-order.js';
import * as sharedApi from '../../audit-shared/api.js';
import { Format } from '../../audit-shared/umd-bridge.js';
import { currentMonth as currentYm, listDrafts } from './fill-submit.js';
import { auditYears, defaultYear } from '../../audit-shared/years.js';

// 年份下拉＝2026 起到今年（台北時間）每一年、預設今年（2026-12-23 起不再寫死；兩個稽核模組共用 audit-shared/years.js）

// 對照 modules/audit-shared/format.js 的 monthLabel()：純顯示用的靜態月份中文對照表，
// 不是業務邏輯，不值得為了這一個用途另外搭一層 UMD→ESM 轉接（那是後續任務要做的事）。
const MONTH_LABELS = {
  '01': '一月', '02': '二月', '03': '三月', '04': '四月',
  '05': '五月', '06': '六月', '07': '七月', '08': '八月',
  '09': '九月', '10': '十月', '11': '十一月', '12': '十二月'
};

function monthLabel(month) {
  const mm = String(month).split('-')[1];
  return MONTH_LABELS[mm] || mm;
}

function pad2(n) {
  return (n < 10 ? '0' : '') + n;
}

function monthCols() {
  const cols = [];
  for (let m = 1; m <= 12; m++) cols.push(pad2(m));
  return cols;
}

const el = sharedApi.auEl;

/**
 * @param {HTMLElement} root 殼／index.js 給的掛載點
 * @param {object} ctx spec §4.7
 * @returns {function} unmount
 */
export function mountOverview(root, ctx) {
  let destroyed = false;
  let config = { stores: [] };
  let records = [];
  let recordMap = {}; // record_key -> record，renderAll() 重建，onRestConfirmClick() 讀
  const canWrite = ctx.can('audit.write');
  const draftOwner = ctx.user && ctx.user.id ? String(ctx.user.id) : '';

  // ---- 本月不抽查表單（後端 action 與狀態值仍叫 markRest／輪休，2026-11-06 只改顯示名）（會計限定，預設隱藏；沿用舊版「行內卡片」而非浮層對話框）----
  let restDialogCard = null;
  let restStoreSelect = null;
  let restMonthSelect = null;
  let restErrorEl = null;
  let restConfirmBtn = null;
  let restCancelBtn = null;

  if (canWrite) {
    restStoreSelect = el('select', { id: 'rest-store', class: 'input' });
    restMonthSelect = el('select', { id: 'rest-month', class: 'input' });
    restErrorEl = el('p', { id: 'rest-error', class: 'field-hint', hidden: true });
    restConfirmBtn = el('button', {
      type: 'button', id: 'rest-confirm', class: 'btn btn-primary', text: '確認'
    });
    restCancelBtn = el('button', {
      type: 'button', id: 'rest-cancel', class: 'btn btn-secondary', text: '取消'
    });

    restDialogCard = el('div', { id: 'rest-dialog', class: 'card au-dlg', hidden: true }, [
      el('div', { class: 'card-title', text: '本月不抽查' }),
      el('p', { class: 'field-hint', text: '標記後這家店這個月不算未盤點，首頁不再提醒。' }),
      el('div', { class: 'field' }, [
        el('label', { for: 'rest-store', class: 'field-label', text: '店別' }),
        restStoreSelect
      ]),
      el('div', { class: 'field' }, [
        el('label', { for: 'rest-month', class: 'field-label', text: '月份' }),
        restMonthSelect
      ]),
      restErrorEl,
      el('div', { class: 'dialog-actions' }, [restCancelBtn, restConfirmBtn])
    ]);
  }

  // ============================================================
  // 畫面骨架（共用零件，見 audit-shared/api.js）
  // ============================================================

  const shell = sharedApi.createOverviewShell(root, ctx, {
    canWrite,
    years: auditYears(),
    defaultYear: defaultYear(),
    yearId: 'overview-year',
    startId: 'btn-start-audit',
    markId: 'btn-mark-rest',
    hasRest: true,
    rateKey: 'correct_rate',
    restText: '不抽查',
    doneVerb: '抽查',
    tierOf: Format.scoreTier,
    on: {
      year: () => renderAll(),
      start: () => { ctx.nav('fill'); },
      startStore: (store, month) => { ctx.nav('fill', { store, month }); },
      restStore: (store, month) => openRestDialog(store, month.slice(5)),
      cell: (store, month) => { ctx.nav('report', { store, month }); },
      markOther: () => openRestDialog(null, null),
      markThis: () => markThisMonth()
    }
  });
  if (restDialogCard) shell.top.appendChild(restDialogCard);

  // ============================================================
  // 渲染
  // ============================================================

  function sortedStores() {
    return (config.stores || []).slice().sort((a, b) => a.order - b.order);
  }

  function signed(n) {
    return (n > 0 ? '+' : '−') + Math.abs(n);
  }

  function thisMonthSummary(stores) {
    return Format.overviewSummary({ stores, records, month: currentYm(), rateKey: 'correct_rate' });
  }

  /** 手機版第一句與清單（2026-12-23）：一律講「現在這個月」，跟工具列選哪一年無關。 */
  function buildMobile(stores) {
    const cur = currentYm();
    const sum = thisMonthSummary(stores);
    const text = Format.mobileSentence({ summary: sum, month: cur, verb: '盤點', restText: '不抽查' });
    const drafts = draftOwner ? listDrafts(draftOwner).filter((d) => d.month === cur) : [];
    return {
      title: text.title,
      sub: text.sub,
      todoLabel: canWrite ? '選一家開始' : '還沒盤點的店',
      rows: sum.pending.map((p) => {
        let line = p.last ? '上次 ' + Format.monthText(p.last.month, cur) + '，' + p.last.rate + ' 分' : '還沒有紀錄';
        const n = drafts.filter((d) => d.store === p.code).length;
        if (n > 0) line += '，有 ' + n + ' 份沒送出的草稿';
        // 能填的人點了直接填本月；只能看的人點了看上次那份報告，沒有紀錄就不能點
        const act = canWrite ? 'fill' : (p.last ? 'report' : null);
        return { code: p.code, name: p.name, sub: line, act, month: canWrite ? cur : (p.last ? p.last.month : '') };
      })
    };
  }

  /** 手機清單下方的「標記本月不抽查」：同一張確認表單，年份切回今年、月份本月、店預選第一家還沒做的。 */
  function markThisMonth() {
    const cur = currentYm();
    if (shell.getYear() !== cur.slice(0, 4)) shell.setYear(cur.slice(0, 4));
    const first = thisMonthSummary(sortedStores()).pending[0];
    openRestDialog(first ? first.code : null, cur.slice(5));
  }

  function buildModel() {
    const year = shell.getYear();
    const stores = sortedStores();
    const cur = currentYm();
    const thisMonth = cur.slice(0, 4) === year ? cur : null;
    const mNo = thisMonth ? Number(thisMonth.slice(5)) : 0;
    const model = {
      year, thisMonth, stores, records,
      prevMonth: thisMonth ? Format.prevMonth(thisMonth) : '',
      kpis: [], pending: [], mobile: buildMobile(stores)
    };
    if (!thisMonth) {
      model.kpis = [
        { k: '本月進度', v: '—' }, { k: '平均分數', v: '—' }, { k: '還沒做', v: '—' }, { k: '低於 90 分', v: '—' }
      ];
      return model;
    }
    const sum = Format.overviewSummary({ stores, records, month: thisMonth, rateKey: 'correct_rate' });
    const delta = sum.avg !== null && sum.prevAvg !== null ? sum.avg - sum.prevAvg : null;
    model.kpis = [
      {
        k: mNo + ' 月進度', v: String(sum.done), unit: '/ ' + sum.due + ' 家',
        sub: sum.rest > 0 ? '另有 ' + sum.rest + ' 家本月不抽查' : ''
      },
      {
        k: '平均分數', v: sum.avg === null ? '—' : String(sum.avg),
        sub: delta === null ? '' : (delta === 0 ? '與上月相同' : '比上月 ' + signed(delta))
      },
      {
        k: '還沒做', v: String(sum.pending.length), unit: '家', bad: sum.pending.length > 0,
        sub: sum.pending.length > 0 ? '月底前要完成' : '都做完了'
      },
      {
        k: '低於 90 分', v: String(sum.low.length), unit: '家',
        sub: sum.low.length
          ? sum.low[0].name + ' ' + sum.low[0].rate + (sum.low.length > 1 ? ' 等' : '')
          : '沒有'
      }
    ];
    const drafts = draftOwner ? listDrafts(draftOwner).filter((d) => d.month === thisMonth) : [];
    model.pending = sum.pending.map((p) => {
      const parts = [p.last ? '上次 ' + Format.monthText(p.last.month, cur) + ' · ' + p.last.rate + ' 分' : '還沒有稽核紀錄'];
      const n = drafts.filter((d) => d.store === p.code).length;
      if (n > 0) parts.push('有 ' + n + ' 份沒送出的草稿');
      return { code: p.code, name: p.name, sub: parts.join(' · ') };
    });
    return model;
  }

  function renderAll() {
    const stores = sortedStores();
    const cols = monthCols();
    recordMap = {};
    records.forEach((r) => { recordMap[r.record_key] = r; });
    shell.setModel(buildModel());
    if (canWrite) renderRestOptions(stores, cols);
  }

  function renderRestOptions(stores, cols) {
    const year = shell.getYear();
    while (restStoreSelect.firstChild) restStoreSelect.removeChild(restStoreSelect.firstChild);
    sortUnits(stores, (s) => s.code).forEach((s) => {
      restStoreSelect.appendChild(el('option', { value: s.code, text: s.name }));
    });
    if (stores[0]) restStoreSelect.value = stores[0].code;   // 預設店照舊

    while (restMonthSelect.firstChild) restMonthSelect.removeChild(restMonthSelect.firstChild);
    cols.forEach((mm) => {
      restMonthSelect.appendChild(el('option', { value: mm, text: monthLabel(year + '-' + mm) }));
    });
    const now = currentYm();
    if (now.slice(0, 4) === year && cols.indexOf(now.slice(5)) >= 0) restMonthSelect.value = now.slice(5);
  }

  // ============================================================
  // 資料載入
  // ============================================================

  async function loadData() {
    ctx.ui.loading(true);
    try {
      const res = await sharedApi.getAll(ctx);
      if (destroyed) return;
      if (!res || res.ok !== true) {
        shell.setStatus('盤點資料讀不到', '請稍後再試');
        ctx.ui.toast((res && res.error) || '發生錯誤，請稍後再試', 'danger');
        return;
      }
      config = (res.data && res.data.config) || { stores: [] };
      records = (res.data && res.data.records) || [];
      renderAll();
    } catch {
      if (!destroyed) shell.setStatus('盤點資料讀不到', '請稍後再試');
      if (!destroyed) ctx.ui.toast('發生錯誤，請稍後再試', 'danger');
    } finally {
      if (!destroyed) ctx.ui.loading(false);
    }
  }

  // ============================================================
  // 事件
  // ============================================================

  /** 開「本月不抽查」確認表單；store／mm 有給就預先選好（黃色區塊每家店的那顆），沒給就維持原本的預設（店別第一家、本月）。 */
  function openRestDialog(store, mm) {
    if (!restDialogCard) return;
    if (store) restStoreSelect.value = store;
    if (mm) restMonthSelect.value = mm;
    restErrorEl.hidden = true;
    restDialogCard.hidden = false;
    if (typeof restDialogCard.scrollIntoView === 'function') restDialogCard.scrollIntoView({ block: 'nearest' });
  }

  function onRestCancelClick() {
    restDialogCard.hidden = true;
  }

  async function onRestConfirmClick() {
    const storeCode = restStoreSelect.value;
    const mm = restMonthSelect.value;
    const month = shell.getYear() + '-' + mm;
    const existing = recordMap[storeCode + '_' + month];
    if (existing && existing.status === '已稽核') {
      restErrorEl.textContent = '這家店這個月已經稽核過，不能改成不抽查';
      restErrorEl.hidden = false;
      return;
    }
    restConfirmBtn.disabled = true;
    try {
      const res = await sharedApi.submit(ctx, 'markRest', { store: storeCode, month });
      if (destroyed) return;
      if (res && res.ok) {
        restDialogCard.hidden = true;
        await loadData();
      } else {
        restErrorEl.textContent = '標記不抽查失敗，請重試';
        restErrorEl.hidden = false;
      }
    } finally {
      if (!destroyed) restConfirmBtn.disabled = false;
    }
  }

  if (canWrite) {
    restCancelBtn.addEventListener('click', onRestCancelClick);
    restConfirmBtn.addEventListener('click', onRestConfirmClick);
  }

  loadData();

  return function unmount() {
    destroyed = true;
    if (canWrite) {
      restCancelBtn.removeEventListener('click', onRestCancelClick);
      restConfirmBtn.removeEventListener('click', onRestConfirmClick);
    }
    shell.destroy();
  };
}
