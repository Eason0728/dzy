/**
 * modules/eng-fees/index.js — 工程部門：加盟店費用、每月對帳單、單價表（第三批；後端 EngFee.gs，規格 docs/eng/spec-batch2.md）
 * 這一檔只管：開門（讀 engExtMe）、向 data.js 拿資料、畫哪一頁、把點擊分給各動作、首頁提醒（badge／alerts 來自 engExtAlerts，三個模組合計只打一次）。
 * 畫面在 screens.js（HTML 字串）、forms.js（整頁表單）、print.js（列印版與 CSV）；資料一律來自後端（data.js → eng-shared/ext-api.js），這裡不算任何金額。
 * 四個重要動作有二次確認（平台殼的 ctx.ui.confirm，字裡寫店名、月份、總金額）：確認對帳單（在這裡）、作廢、登錄付款、撤回付款（表單頁的 ask）。
 */
'use strict';

import { STYLE } from '../eng-shared/style.js';
import { EXT_STYLE, TEST_BAR_STYLE } from '../eng-shared/ext-style.js';
import * as U from '../eng-shared/ui.js';
import * as C from '../eng-shared/calc.js';
import * as F from '../eng-shared/files.js';
import * as Host from '../eng-shared/host.js';
import * as Api from '../eng-shared/ext-api.js';
import * as Launch from '../eng-shared/ext-launch.js';
import * as D from './data.js';
import * as S from './screens.js';
import * as Forms from './forms.js';
import * as Print from './print.js';
import { FEES_STYLE } from './style.js';
import { amtText, monthLabel } from './fmt.js';

/** 畫面狀態（篩選選到哪）。放在模組記憶體，離開模組就清掉 */
const st = { fees: { filter: 'all', site: '', month: '', q: '' }, stmts: { month: '', filter: 'all', result: null, err: null, appliedParam: '' }, prices: { q: '', cat: '' }, launch: {} };
const reqs = {};

let currentEl = null;
let cleanup = [];
let seq = 0;

function runCleanup() {
  cleanup.forEach((fn) => { try { fn(); } catch (_) { /* 關不掉就算了 */ } });
  cleanup = [];
}
const STYLES = [STYLE, EXT_STYLE, FEES_STYLE, TEST_BAR_STYLE].join('\n');

/** 二次確認用的字（確認對帳單）。給 ctx.ui.confirm 的是純文字，平台會自己跳脫 */
export const confirmText = (s) => `確認「${s.store}・${monthLabel(s.month)}對帳單」嗎？總金額 ${amtText(s.total)}（${Number(s.feeN)} 筆費用）。確認之後金額就鎖定，不能再改，只能作廢重開。`;

async function render(el, ctx, force) {
  const mine = (seq += 1);
  const params = ctx.params || {};
  const viewId = ctx.viewId === 'stmts' ? 'stmts' : ctx.viewId === 'prices' ? 'prices' : 'fees';
  const boot = await Api.boot(ctx, D.FEAT, force);
  const v = boot.ok ? boot.v : null;
  const env = Host.makeEnv({
    ctx, params, st, reqs,
    nav: (prm, view) => ctx.nav(view || viewId, prm || {}),
    rerender: () => render(el, ctx),
    reboot: () => render(el, ctx, true)
  }, v);

  let html = '';
  let formAfter = null;
  let listRows = null;       // 打字搜尋時只重畫清單那一塊用
  const cur = { fee: null, stmt: null, item: null, month: '' };   // 詳情頁／清單頁的資料：按鈕要用
  if (!boot.ok) {
    html = S.bootFail(boot);
  } else if (params.form) {
    const out = await Forms.page(env);
    html = out.html; formAfter = out.after;
  } else if (viewId === 'fees') {
    if (params.id) {
      const d = await D.getFee(params.id);
      if (!d) html = D.lastError && D.lastError.code === 'not_found' ? U.backRow('全部費用', C.goAttr({})) + U.empty('找不到這筆費用', '可能已經被清除了，回清單看看') : S.readFail('費用', D.lastError);
      else { cur.fee = d.fee; html = S.feeDetailPage(v, d); }
    } else {
      const d = await D.listFees(st.fees.filter, { site: st.fees.site || undefined, month: st.fees.month || undefined });
      if (!d) html = S.readFail('費用', D.lastError);
      else { listRows = d.rows || []; html = S.feesPage(v, d, st.fees) + (v.isAdmin ? Launch.panel(v, st.launch, D.FEAT) : ''); }
    }
  } else if (viewId === 'stmts') {
    if (params.id) {
      const d = await D.getStmt(params.id);
      if (!d) html = D.lastError && D.lastError.code === 'not_found' ? U.backRow('全部對帳單', C.goAttr({})) + U.empty('找不到這張對帳單', '可能已經被清除了，回清單看看') : S.readFail('對帳單', D.lastError);
      else {
        cur.stmt = d.stmt;
        if (st.stmts.err && st.stmts.err.id !== d.stmt.id) st.stmts.err = null;
        html = S.stmtDetailPage(v, d, st.stmts);
      }
    } else {
      if (params.month && st.stmts.appliedParam !== params.month) { st.stmts.month = params.month; st.stmts.appliedParam = params.month; st.stmts.filter = 'all'; st.stmts.result = null; }
      const d = await D.listStmts({ month: st.stmts.month || undefined, filter: st.stmts.filter });
      if (!d) html = S.readFail('對帳單', D.lastError);
      else { st.stmts.month = d.month; cur.month = d.month; html = S.stmtsPage(v, d, st.stmts); }
    }
  } else if (params.id) {
    const d = await D.getItem(params.id);
    if (!d) html = D.lastError && D.lastError.code === 'not_found' ? U.backRow('單價表', C.goAttr({})) + U.empty('找不到這個品項', '回單價表看看') : S.readFail('品項', D.lastError);
    else { cur.item = d.item; html = S.priceItemPage(v, d); }
  } else {
    const d = await D.listPrices({});
    if (!d) html = S.readFail('單價表', D.lastError);
    else { listRows = d.items || []; html = S.pricesPage(v, d, st.prices); }
  }
  if (mine !== seq) return;                   // 等資料的時候又換頁了：這一張作廢

  runCleanup();
  F.revokeUrls();
  while (el.firstChild) el.removeChild(el.firstChild);
  const style = document.createElement('style');
  style.textContent = STYLES;
  el.appendChild(style);
  const host = document.createElement('div');
  host.className = 'eng-root';
  host.innerHTML = Launch.testBanner(v) + html;
  el.appendChild(host);
  Host.afterPaint(host);

  const go = (prm, view) => env.nav(prm, view);
  const onClick = (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || !host.contains(b)) return;
    const act = b.getAttribute('data-act');
    if (act === 'go' || act === 'back') {          // 返回列也是換頁，參數一樣放 data-go
      e.preventDefault();
      let prm = {};
      try { prm = JSON.parse(b.getAttribute('data-go') || '{}'); } catch (_) { prm = {}; }
      const view = prm._view;
      delete prm._view;
      go(prm, view);
      return;
    }
    if (params.form && act !== 'retry') return;      // 表單頁的按鈕（存檔、放棄、選項、明細）由 forms／ext-form 接
    e.preventDefault();
    (async () => {
      const id = params.id;
      const val = b.getAttribute('data-v');
      switch (act) {
        case 'retry': render(el, ctx, true); return;
        /* 費用 */
        case 'fe-new': go({ form: 'fe-new' }); return;
        case 'fe-filter': st.fees.filter = val; env.rerender(); return;
        case 'fe-edit': case 'fe-sign': case 'fe-void': go({ form: act, id }); return;
        case 'fe-openfile': await env.openFile(b.getAttribute('data-id')); return;
        case 'fe-print-quote':
          if (cur.fee && !Print.printHtml(Print.quoteHtml(cur.fee))) env.toast('這個瀏覽器不能列印，請換一個瀏覽器試試', 'warn');
          return;
        /* 對帳單 */
        case 'st-month': st.stmts.month = val; st.stmts.filter = 'all'; st.stmts.result = null; env.rerender(); return;
        case 'st-kpi': st.stmts.filter = st.stmts.filter === val ? 'all' : val; env.rerender(); return;
        case 'st-gen': {
          const month = cur.month;
          if (!month) return;
          await env.run(`st-gen:${month}`, async (reqId) => { const r = await D.generate(month, '', reqId); if (r.ok) st.stmts.result = r.data; return r; }, '', b);
          return;
        }
        case 'st-refresh': {
          const s = cur.stmt;
          if (!s) return;
          await env.run(`st-refresh:${s.id}`, async (reqId) => {
            const r = await D.generate(s.month, s.siteKey, reqId);
            if (r.ok) {
              const n = (r.data.refreshed || []).reduce((a, x) => a + (Number(x.added) || 0), 0), mg = (r.data.merged || []).length;
              env.toast(mg ? `同一家店重複的草稿已併成一張${n ? `，另外補進 ${n} 筆費用` : ''}` : n ? `補進來了，新增 ${n} 筆費用` : '沒有新的費用可以補', 'ok');
            }
            return r;
          }, '', b);
          return;
        }
        case 'st-confirm': {
          const s = cur.stmt;
          if (!s) return;
          if (!(await env.confirm(confirmText(s)))) return;
          st.stmts.err = null;
          const r = await env.run(`st-confirm:${s.id}`, (reqId) => D.confirmStmt(s.id, s.ver, reqId), '確認好了，可以列印或下載給加盟主', b);
          if (r && !r.ok && (r.code === 'not_signed' || r.code === 'site_changed')) { st.stmts.err = { id: s.id, code: r.code, hits: r.hits || (r.data && r.data.hits) || [] }; env.rerender(); }
          return;
        }
        case 'st-pay': case 'st-void': case 'st-unpay': go({ form: act, id }); return;
        case 'st-print':
          if (cur.stmt && !Print.printHtml(Print.statementHtml(cur.stmt))) env.toast('這個瀏覽器不能列印，請換一個瀏覽器試試', 'warn');
          return;
        case 'st-csv':
          if (cur.stmt) Print.downloadCsv(Print.csvName(cur.stmt), Print.statementCsv(cur.stmt));
          return;
        /* 單價表 */
        case 'pr-new': case 'fee-settings': go({ form: act }); return;
        case 'pr-set': case 'pr-edit': go({ form: act, id }); return;
        case 'pr-void': go({ form: 'pr-void', id, v: b.getAttribute('data-id') }); return;
        case 'pr-cat': st.prices.cat = val || ''; env.rerender(); return;
        default:
          if (await Launch.on(act, b, Object.assign(Object.create(env), { st: st.launch, feat: D.FEAT }))) return;
      }
    })();
  };
  host.addEventListener('click', onClick);
  cleanup.push(() => host.removeEventListener('click', onClick));

  if (formAfter) { const stop = formAfter(host, env); if (typeof stop === 'function') cleanup.push(stop); }
  if (!params.form && boot.ok) {
    // 搜尋：只重畫下面的清單，不整頁重畫（打字時游標才不會掉）；店與月份的下拉選單要重讀資料
    const box = host.querySelector(viewId === 'prices' ? '.eng-pl' : '.eng-rl');
    cleanup.push(U.onInput(host, (act, input) => {
      if (act === 'fe-q') { st.fees.q = input.value; if (box && listRows) box.innerHTML = S.feeList(listRows, st.fees); }
      else if (act === 'pr-q') { st.prices.q = input.value; if (box && listRows) box.innerHTML = S.priceList(S.filterItems(listRows, st.prices), st.prices); }
      else if (act === 'fe-site') { st.fees.site = input.value; env.rerender(); }
      else if (act === 'fe-month') { st.fees.month = input.value; env.rerender(); }
    }));
  }
  const unfit = U.fitFooter(host);
  if (typeof unfit === 'function') cleanup.push(unfit);
}

export default {
  mount(el, ctx) {
    currentEl = el;
    render(el, ctx);
    return function unmount() { seq += 1; runCleanup(); F.revokeAll(); Print.cleanupPrint(); currentEl = null; };
  },
  onRoute(ctx) {
    if (currentEl) render(currentEl, ctx);
  },
  /** 首頁「待辦與異常」：後端 engExtAlerts 已組好句子（level／when／text／sub），原樣轉給首頁。讀不到會拋錯，殼會標「暫時讀不到」 */
  async alerts(ctx) {
    const a = await Api.alerts(ctx);
    return Api.alertItems(a.fee);
  },
  async badge(ctx) {
    const a = await Api.alerts(ctx);
    return a.fee ? Number(a.fee.badge) || 0 : 0;
  }
};
