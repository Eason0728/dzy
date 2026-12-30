/**
 * modules/eng-equip/index.js — 工程部門：設備與保養（第四批；後端 EngEquip.gs，規格 docs/eng/spec-batch2.md）
 * 這一檔只管：開門（讀 engExtMe）、向 data.js 拿資料、畫哪一頁、把點擊分給各動作、首頁提醒（badge／alerts 來自 engExtAlerts，三個模組合計只打一次）。
 * 畫面在 screens.js（HTML 字串）、forms.js（整頁表單）；資料一律來自後端（data.js → eng-shared/ext-api.js），這裡不算任何日期。
 * 網址：stores（設備清冊：各店）→ stores?site=<店>（一家店的設備）→ stores?id=<EQ>（設備卡）；due（保養到期，跨店）。首頁提醒帶 {id} 或 {site}。
 * 三個會留下痕跡的動作有二次確認（平台殼的 ctx.ui.confirm，字裡寫店名與設備名）：報廢、作廢保養（表單頁的 ask）、恢復使用（在這裡）。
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
import { EQUIP_STYLE } from './style.js';

/** 畫面狀態（搜尋的字、報廢那一段有沒有打開）。放在模組記憶體，離開模組就清掉 */
const st = { stores: { q: '', showRetired: false }, launch: {} };
const reqs = {};

let currentEl = null;
let cleanup = [];
let seq = 0;

function runCleanup() {
  cleanup.forEach((fn) => { try { fn(); } catch (_) { /* 關不掉就算了 */ } });
  cleanup = [];
}
const STYLES = [STYLE, EXT_STYLE, EQUIP_STYLE, TEST_BAR_STYLE].join('\n');

/** 報修功能對這個人開著（設備卡上的報修紀錄才做成連結） */
const repairOpen = (v) => { const f = v && v.me && v.me.features && v.me.features.repair; return !!(f && f.inited && f.open); };

async function render(el, ctx, force) {
  const mine = (seq += 1);
  const params = ctx.params || {};
  const viewId = ctx.viewId === 'due' ? 'due' : 'stores';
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
  let entries = null;       // 各店清單：打字搜尋時只重畫清單那一塊用
  const cur = { equip: null };   // 設備卡的資料：恢復使用要用目前的 ver
  if (!boot.ok) {
    html = S.bootFail(boot);
  } else if (params.form) {
    const out = await Forms.page(env);
    html = out.html; formAfter = out.after;
  } else if (viewId === 'due') {
    const d = await D.listDue();
    // 沒有要保養的：再讀一次全部（含報廢），分得出「一台都沒登記」跟「都還沒到期」。讀不到就照舊講沒有要保養的
    let noEquip = false;
    if (d && !(d.rows || []).length) { const all = await D.listAll(); noEquip = !!all && !(all.stores || []).length; }
    html = d ? S.duePage(v, d, { noEquip }) : S.readFail('保養到期', D.lastError);
  } else if (params.id) {
    const d = await D.getEquip(params.id);
    if (!d) html = D.lastError && D.lastError.code === 'not_found' ? U.backRow('設備清冊', C.goAttr({ _view: 'stores' })) + U.empty('找不到這台設備', '可能已經被清除了，回清單看看') : S.readFail('設備', D.lastError);
    else { cur.equip = d.equip; html = S.equipPage(v, d, { repairLink: repairOpen(v) }); }
  } else if (params.site) {
    const d = await D.listSite(params.site);
    if (!d) html = S.readFail('這家店的設備', D.lastError);
    else {
      const first = (d.rows || [])[0];
      const known = (v.sites || []).find((s) => s.site === params.site);
      const sameName = known ? (v.sites || []).filter((s) => s.name === known.name).length > 1 : false;   // 不同品牌同店名 → 標題也帶品牌
      html = S.storePage(v, d, { name: known ? (sameName && known.brand ? `${known.name}（${known.brand}）` : known.name) : (first ? first.store : '這家店'), site: params.site, showRetired: st.stores.showRetired });
    }
  } else {
    const d = await D.listStores();
    if (!d) html = S.readFail('設備清冊', D.lastError);
    else { entries = S.storeEntries(d.stores, v.sites); html = S.storesPage(v, d, st.stores) + (v.isAdmin ? Launch.panel(v, st.launch, D.FEAT) : ''); }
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
    if (params.form && act !== 'retry') return;      // 表單頁的按鈕（存檔、放棄、選項）由 forms／ext-form 接
    e.preventDefault();
    (async () => {
      const id = params.id;
      switch (act) {
        case 'retry': render(el, ctx, true); return;
        case 'eq-new': go({ form: 'eq-new', v: params.site || '' }, 'stores'); return;
        case 'eq-edit': case 'eq-retire': case 'mt-add': go({ form: act, id }, 'stores'); return;
        case 'mt-void': go({ form: 'mt-void', id, v: b.getAttribute('data-id') }, 'stores'); return;
        case 'eq-settings': go({ form: 'eq-settings' }, 'stores'); return;
        case 'eq-retired-toggle': st.stores.showRetired = !st.stores.showRetired; env.rerender(); return;
        case 'eq-restore': {
          const e0 = cur.equip;
          if (!e0) return;
          if (!(await env.confirm(Forms.restoreAsk(e0)))) return;
          await env.run(`eq-restore:${e0.id}`, (reqId) => D.restoreEquip(e0.id, e0.ver, reqId), '恢復使用了，會重新提醒保養', b);
          return;
        }
        default:
          if (await Launch.on(act, b, Object.assign(Object.create(env), { st: st.launch, feat: D.FEAT }))) return;
      }
    })();
  };
  host.addEventListener('click', onClick);
  cleanup.push(() => host.removeEventListener('click', onClick));

  if (formAfter) { const stop = formAfter(host, env); if (typeof stop === 'function') cleanup.push(stop); }
  if (entries && !params.form) {
    // 搜尋：只重畫下面的清單，不整頁重畫（打字時游標才不會掉）
    const box = host.querySelector('.eng-rl');
    cleanup.push(U.onInput(host, (act, input) => {
      if (act === 'eq-q') { st.stores.q = input.value; if (box) box.innerHTML = S.storeList(entries, st.stores); }
    }));
  }
  const unfit = U.fitFooter(host);
  if (typeof unfit === 'function') cleanup.push(unfit);
}

export default {
  mount(el, ctx) {
    currentEl = el;
    render(el, ctx);
    return function unmount() { seq += 1; runCleanup(); F.revokeAll(); currentEl = null; };
  },
  onRoute(ctx) {
    if (currentEl) render(currentEl, ctx);
  },
  /** 首頁「待辦與異常」：後端 engExtAlerts 已組好句子（level／when／text／sub），原樣轉給首頁。讀不到會拋錯，殼會標「暫時讀不到」 */
  async alerts(ctx) {
    const a = await Api.alerts(ctx);
    return Api.alertItems(a.equip);
  },
  async badge(ctx) {
    const a = await Api.alerts(ctx);
    return a.equip ? Number(a.equip.badge) || 0 : 0;
  }
};
