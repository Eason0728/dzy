/**
 * modules/eng-repair/index.js — 工程部門：報修派工與廠商（第二批；後端 EngExt／EngVendor／EngRepair，規格 docs/eng/spec-batch2.md）
 * 這一檔只管：開門（讀 engExtMe）、向 data.js 拿資料、畫哪一頁、把點擊分給各動作、首頁提醒（badge／alerts 來自 engExtAlerts，三個模組合計只打一次）。
 * 畫面在 screens.js（HTML 字串）、forms.js（整頁表單）；資料一律來自後端（data.js → eng-shared/ext-api.js），這裡不算任何數字。
 */
'use strict';

import { STYLE } from '../eng-shared/style.js';
import { EXT_STYLE } from '../eng-shared/ext-style.js';
import * as U from '../eng-shared/ui.js';
import * as C from '../eng-shared/calc.js';
import * as F from '../eng-shared/files.js';
import * as Host from '../eng-shared/host.js';
import * as Api from '../eng-shared/ext-api.js';
import * as Launch from '../eng-shared/ext-launch.js';
import * as D from './data.js';
import * as S from './screens.js';
import * as Forms from './forms.js';
import * as Player from './player.js';

/** 畫面狀態（篩選選到哪）。放在模組記憶體，離開模組就清掉 */
const st = { tickets: { filter: 'open', sub: '', q: '' }, vendors: { q: '', skill: '', showOff: false }, launch: {} };
const reqs = {};

let currentEl = null;
let cleanup = [];
let seq = 0;

function runCleanup() {
  cleanup.forEach((fn) => { try { fn(); } catch (_) { /* 關不掉就算了 */ } });
  cleanup = [];
}
const STYLES = [STYLE, EXT_STYLE].join('\n');

/**
 * 提示條（平台 ui.toast，貼在畫面底部）只該陪「剛做完那個動作」的那一頁：
 * 每次畫新的一頁，已經陪過上一頁的提示條（有 data-eng-seen 記號）收掉；這一刻才發出、還沒陪過任何頁的，留給這一頁並做記號。
 * 提示條還在的時候，頁面底部多留一段空間不讓它蓋住最後一段內容（ext-style.js：body:has(.toast-stack .toast)）。
 */
export function settleToasts(doc) {
  try {
    const list = (doc || document).querySelectorAll('.toast-stack .toast');
    Array.from(list).forEach((t) => {
      if (t.hasAttribute('data-eng-seen')) { if (t.parentNode) t.parentNode.removeChild(t); } else t.setAttribute('data-eng-seen', '1');
    });
  } catch (_) { /* 沒有畫面環境 */ }
}

async function render(el, ctx, force) {
  const mine = (seq += 1);
  const params = ctx.params || {};
  const viewId = ctx.viewId === 'vendors' ? 'vendors' : 'tickets';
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
  let vendor = null;         // 廠商資料卡：停用／恢復要用目前的 ver
  if (!boot.ok) {
    html = S.bootFail(boot);
  } else if (params.form) {
    const out = await Forms.page(env);
    html = out.html; formAfter = out.after;
  } else if (viewId === 'vendors') {
    if (params.id) {
      const d = await D.getVendor(params.id);
      if (!d) html = D.lastError && D.lastError.code === 'not_found' ? U.backRow('全部廠商', C.goAttr({})) + U.empty('找不到這家廠商', '回清單看看') : S.readFail('廠商資料', D.lastError);
      else { vendor = d.vendor; html = S.vendorPage(v, d); }
    } else {
      const d = await D.listVendors({ include_off: true });
      if (!d) html = S.readFail('廠商', D.lastError);
      else { listRows = d.rows || []; html = S.vendorsPage(v, d, st.vendors); }
    }
  } else if (params.id) {
    const d = await D.getRepair(params.id);
    if (!d) html = D.lastError && D.lastError.code === 'not_found' ? U.backRow('全部報修單', C.goAttr({})) + U.empty('找不到這張報修單', '可能被作廢了，回清單看看') : S.readFail('報修單', D.lastError);
    else {
      // 連到設備（第四批）：設備功能對這個人開著才去讀那台設備現在的狀態（報廢、被清掉的只顯示文字，不給連結）
      if (d.repair && d.repair.equip && d.repair.equip.id && Forms.equipOpen(v)) d.equipInfo = await D.equipInfo(d.repair.equip.id);
      html = S.detailPage(v, d);
    }
  } else {
    const d = await D.listRepairs(st.tickets.filter);
    if (!d) html = S.readFail('報修單', D.lastError);
    else { listRows = d.rows || []; html = S.listPage(v, d, st.tickets) + (v.isAdmin ? Launch.panel(v, st.launch, D.FEAT) : ''); }
  }
  if (mine !== seq) return;                   // 等資料的時候又換頁了：這一張作廢

  runCleanup();
  settleToasts();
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
    if (act === 'tel') return;                       // 撥電話：讓瀏覽器自己處理 tel: 連結
    if (act === 'go' || act === 'back') {          // 返回列也是換頁，參數一樣放 data-go
      e.preventDefault();
      let prm = {};
      try { prm = JSON.parse(b.getAttribute('data-go') || '{}'); } catch (_) { prm = {}; }
      const view = prm._view;
      delete prm._view;
      go(prm, view);
      return;
    }
    if (params.form && act !== 'retry') return;      // 表單頁的按鈕（存檔、放棄、選項）由 forms.js 接
    e.preventDefault();
    (async () => {
      const id = params.id;
      switch (act) {
        case 'retry': render(el, ctx, true); return;
        case 'rp-new': go({ form: 'rp-new' }); return;
        case 'rp-filter': st.tickets.filter = b.getAttribute('data-v'); st.tickets.sub = ''; env.rerender(); return;
        case 'rp-kpi': { const k = b.getAttribute('data-v'); st.tickets.sub = st.tickets.sub === k ? '' : k; env.rerender(); return; }
        case 'rp-dispatch': case 'rp-edit': case 'rp-back': case 'rp-note': case 'rp-void': go({ form: act, id }); return;
        case 'rp-step': go({ form: 'rp-step', id, to: b.getAttribute('data-to') }); return;
        case 'rp-openfile':
          if (b.hasAttribute('data-video')) await Player.openVideo(ctx, b.getAttribute('data-id'));      // 影片：頁內播放器
          else await env.openFile(b.getAttribute('data-id'));                                              // 圖面、報價單 PDF：開新分頁
          return;
        case 'vd-new': go({ form: 'vd-new' }, 'vendors'); return;
        case 'vd-edit': case 'vd-quote': go({ form: act, id }, 'vendors'); return;
        case 'vd-qvoid': go({ form: 'vd-qvoid', id, q: b.getAttribute('data-id') }, 'vendors'); return;
        case 'vd-settings': go({ form: 'vd-settings' }, 'vendors'); return;
        case 'vd-skill': st.vendors.skill = b.getAttribute('data-v') || ''; env.rerender(); return;
        case 'vd-offtoggle': st.vendors.showOff = !st.vendors.showOff; env.rerender(); return;
        case 'vd-off':
          if (!vendor || !(await env.confirm(`停用「${vendor.name}」之後，派工時就挑不到他；舊的報修單還是看得到。確定嗎？`))) return;
          await env.run(`vd-off:${vendor.id}`, (reqId) => D.offVendor(vendor.id, vendor.ver, true, '', reqId), '已停用', b);
          return;
        case 'vd-on':
          if (!vendor) return;
          await env.run(`vd-on:${vendor.id}`, (reqId) => D.offVendor(vendor.id, vendor.ver, false, '', reqId), '恢復使用了', b);
          return;
        default:
          if (await Launch.on(act, b, Object.assign(Object.create(env), { st: st.launch, feat: D.FEAT }))) return;
      }
    })();
  };
  host.addEventListener('click', onClick);
  cleanup.push(() => host.removeEventListener('click', onClick));

  if (formAfter) { const stop = formAfter(host, env); if (typeof stop === 'function') cleanup.push(stop); }
  if (listRows && !params.form) {
    // 搜尋：只重畫下面的清單，不整頁重畫（打字時游標才不會掉）
    const box = host.querySelector(viewId === 'vendors' ? '.eng-vl' : '.eng-rl');
    cleanup.push(U.onInput(host, (act, input) => {
      if (act === 'rp-q') { st.tickets.q = input.value; if (box) box.innerHTML = S.ticketList(listRows, st.tickets, st.tickets.filter); }
      if (act === 'vd-q') { st.vendors.q = input.value; if (box) box.innerHTML = S.vendorList(listRows, st.vendors); }
    }));
  }
  const unfit = U.fitFooter(host);
  if (typeof unfit === 'function') cleanup.push(unfit);
}

export default {
  mount(el, ctx) {
    currentEl = el;
    render(el, ctx);
    return function unmount() { seq += 1; runCleanup(); Player.closePlayer(); F.revokeAll(); currentEl = null; };
  },
  onRoute(ctx) {
    if (currentEl) render(currentEl, ctx);
  },
  /** 首頁「待辦與異常」：後端 engExtAlerts 已組好句子（level／when／text／sub），原樣轉給首頁。讀不到會拋錯，殼會標「暫時讀不到」 */
  async alerts(ctx) {
    const a = await Api.alerts(ctx);
    return Api.alertItems(a.repair);
  },
  async badge(ctx) {
    const a = await Api.alerts(ctx);
    return a.repair ? Number(a.repair.badge) || 0 : 0;
  }
};
