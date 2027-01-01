/**
 * modules/audit-ops/views/overview.js — 營運稽核表・總覽畫面（T2-5）
 *
 * 正本規格：docs/spec.md §4.6（mount(el,ctx) 回傳 unmount）、§4.7（ctx 逐字元形狀）、
 * §4.10（ctx.ui／ctx.fmt 簽章；UI 一律用 platform/css/components.css 既有 class，
 * 不新增色碼、不內嵌樣式）。
 *
 * 來源：~/mala-audit/js/views/opsoverview.js（144 行，window.Views.opsoverview = {render}）。
 * 版面刻意跟月初盤點的總覽（js/views/overview.js）長一樣（原檔檔頭註解就是這麼寫的），
 * 這裡沿用 modules/audit-stock/views/overview.js（T2-2 已驗收的範本）同一套 DOM 建構
 * 手法與 class 疊法：拿掉全部行內 style，改疊 platform 既有的 .card／.table／
 * .table-wrap／.btn／.tag／.field 等 class；結構性 id／class（overview-toolbar／
 * overview-actions／overview-grid-wrap／overview-grid／grid-cell，含
 * data-store／data-month／data-clickable）原樣保留。
 *
 * 與 audit-stock/views/overview.js 的差異只在資料語意：這裡讀 ops_records（不是
 * records）、格子數字是 rec.pass_rate（不是 correct_rate），而且原版 opsoverview.js
 * 本來沒有「標記輪休」。2026-12-24 主管要求營運稽核也要能「本月不稽核」：黃色區塊每家店多一顆
 * 「本月不稽核」（按下先跳確認框、不填原因），標記後列在下面的「本月不稽核」清單、可按「取消」。
 * 後端 action＝markOpsRest／cancelOpsRest，紀錄寫在營運稽核紀錄、狀態值沿用「輪休」（畫面一律叫本月不稽核）。
 * 這裡用平台的 ctx.ui.confirm，不搬 audit-stock 那組可選任意月份的表單。
 * 手機版（≤860px）沒有黃色區塊，改在清單下方放「標記本月不稽核」連結：同一個確認框加選店欄（2026-12-24）。
 *
 * 角色判斷：舊版用 app.state.role === 'accountant' 決定要不要顯示「開始稽核」鈕。
 * 新系統改用 ctx.can('audit.write')，理由同 audit-stock/views/overview.js 的檔頭說明
 * （can() 才是穩定的判斷介面，角色代號不是模組該拿來做業務判斷的東西）。
 *
 * 資料一律經 audit-shared/api.js 的 getAll(ctx) 取得（不自己呼叫 ctx.api）。
 *
 * 【2026-12-22 改外觀（管理部門改版第 1 批，只改畫面）】跟盤點抽查總覽同一套畫面零件
 * （audit-shared/api.js 的 createOverviewShell）：工具列一排、摘要四格（追蹤中幾項）、黃色區塊（本月還沒稽核的店，
 * 每家一列、右邊「本月不稽核」（次要）與「開始稽核」（主要））、12 個月表依合格率上色、手機本月一列一家。
 * 動作沒變：點已稽核的格子開報告、「開始稽核」導到 fill（黃色區塊那顆多帶店與月份，同首頁待辦的導法）。
 */

'use strict';

import { sortUnits } from '../../staff-shared/unit-order.js';
import * as sharedApi from '../../audit-shared/api.js';
import { Format, OpsChecklist } from '../../audit-shared/umd-bridge.js';
import { currentMonth as currentYm, listDrafts } from './fill-submit.js';
import { auditYears, defaultYear } from '../../audit-shared/years.js';

const el = sharedApi.auEl;

// 年份下拉＝2026 起到今年（台北時間）每一年、預設今年（2026-12-23 起不再寫死；兩個稽核模組共用 audit-shared/years.js）

/**
 * @param {HTMLElement} root 殼／index.js 給的掛載點
 * @param {object} ctx spec §4.7
 * @returns {function} unmount
 */
export function mountOverview(root, ctx) {
  let destroyed = false;
  let config = { stores: [] };
  let records = [];
  let details = [];
  const canWrite = ctx.can('audit.write');
  const draftOwner = ctx.user && ctx.user.id ? String(ctx.user.id) : '';

  // ============================================================
  // 畫面骨架（共用零件，見 audit-shared/api.js）
  // ============================================================

  const shell = sharedApi.createOverviewShell(root, ctx, {
    canWrite,
    years: auditYears(),
    defaultYear: defaultYear(),
    yearId: 'ops-overview-year',
    startId: 'btn-start-ops',
    hasRest: true,
    restLabel: '本月不稽核',
    rateKey: 'pass_rate',
    restText: '本月不稽核',
    doneVerb: '稽核',
    tierOf: Format.scoreTier,
    note: '格子數字是合格率，合格數 ÷ ' + OpsChecklist.total + ' 項。點已稽核的格子看該月報告。',
    on: {
      year: () => renderAll(),
      start: () => { ctx.nav('fill'); },
      startStore: (store, month) => { ctx.nav('fill', { store, month }); },
      restStore: (store, month) => { markRest(store, month); },
      cancelRest: (store, month) => { sendRest('cancelOpsRest', store, month); },
      cell: (store, month) => { ctx.nav('report', { store, month }); },
      markThis: () => { markThisMonth(); }
    }
  });

  // ============================================================
  // 渲染
  // ============================================================

  function signed(n) {
    return (n > 0 ? '+' : '−') + Math.abs(n);
  }

  /** 這個月標成不稽核的店（照店的順序） */
  function restingStores(stores, month) {
    return stores
      .filter((s) => records.some((r) => r.store === s.code && r.month === month && r.status === '輪休'))
      .map((s) => ({ code: s.code, name: s.name }));
  }

  /** 手機版第一句與清單（2026-12-23）：一律講「現在這個月」，跟工具列選哪一年無關。 */
  function buildMobile(stores) {
    const cur = currentYm();
    const sum = Format.overviewSummary({ stores, records, month: cur, rateKey: 'pass_rate' });
    const items = Format.opsTrackItems({ stores, records, details });
    const text = Format.mobileSentence({ summary: sum, month: cur, verb: '稽核', restText: '不稽核', trackCount: items.length });
    const drafts = draftOwner ? listDrafts(draftOwner).filter((d) => d.month === cur) : [];
    return {
      title: text.title,
      sub: text.sub,
      month: cur,
      resting: restingStores(stores, cur),
      todoLabel: canWrite ? '選一家開始' : '還沒稽核的店',
      rows: sum.pending.map((p) => {
        let line = p.last ? '上次 ' + Format.monthText(p.last.month, cur) + '，合格率 ' + p.last.rate + '%' : '還沒有紀錄';
        const n = drafts.filter((d) => d.store === p.code).length;
        if (n > 0) line += '，有 ' + n + ' 份沒送出的草稿';
        // 能填的人點了直接填本月；只能看的人點了看上次那份報告，沒有紀錄就不能點
        const act = canWrite ? 'fill' : (p.last ? 'report' : null);
        return { code: p.code, name: p.name, sub: line, act, month: canWrite ? cur : (p.last ? p.last.month : '') };
      }),
      track: items.map((t) => ({ store: t.store, month: t.month, text: t.text, sub: t.name + '，' + Format.monthText(t.month, cur) + '稽核' }))
    };
  }

  function buildModel() {
    const year = shell.getYear();
    const stores = (config.stores || []).slice().sort((a, b) => a.order - b.order);
    const cur = currentYm();
    const thisMonth = cur.slice(0, 4) === year ? cur : null;
    const mNo = thisMonth ? Number(thisMonth.slice(5)) : 0;
    const model = {
      year, thisMonth, stores, records,
      prevMonth: thisMonth ? Format.prevMonth(thisMonth) : '',
      kpis: [], pending: [], resting: [], mobile: buildMobile(stores)
    };
    if (!thisMonth) {
      model.kpis = [
        { k: '本月進度', v: '—' }, { k: '平均合格率', v: '—' }, { k: '還沒做', v: '—' }, { k: '追蹤中', v: '—' }
      ];
      return model;
    }
    const sum = Format.overviewSummary({ stores, records, month: thisMonth, rateKey: 'pass_rate' });
    const track = Format.opsTrackSummary({ stores, records, details });
    const delta = sum.avg !== null && sum.prevAvg !== null ? sum.avg - sum.prevAvg : null;
    model.kpis = [
      {
        k: mNo + ' 月進度', v: String(sum.done), unit: '/ ' + sum.due + ' 家',
        sub: sum.rest > 0 ? '另有 ' + sum.rest + ' 家本月不稽核' : OpsChecklist.total + ' 個檢查項目'
      },
      {
        k: '平均合格率', v: sum.avg === null ? '—' : sum.avg + '%',
        sub: delta === null ? '' : (delta === 0 ? '與上月相同' : '比上月 ' + signed(delta))
      },
      {
        k: '還沒做', v: String(sum.pending.length), unit: '家', bad: sum.pending.length > 0,
        sub: sum.pending.length > 0 ? '月底前要完成' : '都做完了'
      },
      {
        k: '追蹤中', v: String(track.count), unit: '項',
        sub: track.count > 0 ? '分布在 ' + track.stores + ' 家' : '目前沒有追蹤項目'
      }
    ];
    const drafts = draftOwner ? listDrafts(draftOwner).filter((d) => d.month === thisMonth) : [];
    model.pending = sum.pending.map((p) => {
      const parts = [p.last ? '上次 ' + Format.monthText(p.last.month, cur) + ' · ' + p.last.rate + ' 分' : '還沒有稽核紀錄'];
      const t = track.byStore[p.code] || 0;
      if (p.last && t > 0) parts.push(t + ' 項追蹤中');
      const n = drafts.filter((d) => d.store === p.code).length;
      if (n > 0) parts.push('有 ' + n + ' 份沒送出的草稿');
      return { code: p.code, name: p.name, sub: parts.join(' · ') };
    });
    model.resting = restingStores(stores, thisMonth);
    return model;
  }

  function renderAll() {
    shell.setModel(buildModel());
  }

  // ============================================================
  // 本月不稽核／取消
  // ============================================================

  let busy = false; // 確認框開著或請求送出中，不收第二次點擊

  function restQuestion(store, month) {
    const info = (config.stores || []).find((s) => s.code === store);
    const name = info ? info.name : store;
    return '「' + name + '」' + month.slice(0, 4) + ' 年 ' + Number(month.slice(5)) + ' 月要標記為「本月不稽核」嗎？';
  }

  async function markRest(store, month) {
    if (busy) return;
    busy = true;
    const yes = await ctx.ui.confirm(restQuestion(store, month));
    busy = false;
    if (destroyed || !yes) return;
    await sendRest('markOpsRest', store, month);
  }

  let restDialog = null; // 開著的選店確認框（手機），卸載時要關掉

  /** 手機清單下方的「標記本月不稽核」：同一個確認框（ctx.ui.confirm 底下就是這個 dialog），多一個選店欄、預選第一家還沒做的。 */
  async function markThisMonth() {
    if (busy) return;
    const month = currentYm();
    const stores = (config.stores || []).slice().sort((a, b) => a.order - b.order);
    const pending = Format.overviewSummary({ stores, records, month, rateKey: 'pass_rate' }).pending;
    if (!pending.length) return;
    busy = true;
    const select = el('select', { id: 'ops-rest-store', class: 'input' }, sortUnits(pending, (p) => p.code).map((p) => el('option', { value: p.code, text: p.name })));
    select.value = pending[0].code;
    const question = el('p', { 'data-role': 'ops-rest-question', text: restQuestion(select.value, month) });
    select.addEventListener('change', () => { question.textContent = restQuestion(select.value, month); });
    restDialog = ctx.ui.dialog({
      body: el('div', { class: 'stack' }, [
        question,
        el('div', { class: 'field' }, [el('label', { for: 'ops-rest-store', class: 'field-label', text: '店別' }), select])
      ]),
      actions: [{ label: '取消', value: false, variant: 'secondary' }, { label: '確定', value: true, variant: 'primary' }]
    });
    const yes = (await restDialog) === true;
    restDialog = null;
    busy = false;
    if (destroyed || !yes) return;
    await sendRest('markOpsRest', select.value, month);
  }

  async function sendRest(action, store, month) {
    if (busy) return;
    busy = true;
    const failText = action === 'markOpsRest' ? '標記本月不稽核失敗，請重試' : '取消失敗，請重試';
    try {
      const res = await sharedApi.submit(ctx, action, { store, month });
      if (destroyed) return;
      if (!res || res.ok !== true) {
        ctx.ui.toast((res && res.error) || failText, 'danger');
        sharedApi.invalidate(); // 被擋多半是別人剛改過（例如剛送出稽核），重抓一次讓畫面跟上
      }
      await loadData();
    } catch {
      if (!destroyed) ctx.ui.toast(failText, 'danger');
    } finally {
      busy = false;
    }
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
        shell.setStatus('稽核資料讀不到', '請稍後再試');
        ctx.ui.toast((res && res.error) || '發生錯誤，請稍後再試', 'danger');
        return;
      }
      config = (res.data && res.data.config) || { stores: [] };
      records = (res.data && res.data.ops_records) || [];
      details = (res.data && res.data.ops_details) || [];
      renderAll();
    } catch {
      if (!destroyed) shell.setStatus('稽核資料讀不到', '請稍後再試');
      if (!destroyed) ctx.ui.toast('發生錯誤，請稍後再試', 'danger');
    } finally {
      if (!destroyed) ctx.ui.loading(false);
    }
  }

  loadData();

  return function unmount() {
    destroyed = true;
    if (restDialog && restDialog.close) restDialog.close(false);
    shell.destroy();
  };
}
