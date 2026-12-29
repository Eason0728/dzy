/**
 * modules/eng-newstore/index.js — 新店工程
 * 這一檔只管：開門（讀 engMe）、向 store 拿資料、畫哪一頁、把點擊分給外殼或各段、首頁提醒（badge／alerts 來自 engAlerts，後端已依身分裁好）。
 * 畫面在 eng-shared/shell.js、sec-*.js、forms.js、launch.js；資料一律來自 eng-shared/store.js（後端）。
 */
'use strict';

import { STYLE } from '../eng-shared/style.js';
import * as U from '../eng-shared/ui.js';
import * as C from '../eng-shared/calc.js';
import * as Store from '../eng-shared/store.js';
import * as Forms from '../eng-shared/forms.js';
import * as F from '../eng-shared/files.js';
import * as Launch from '../eng-shared/launch.js';
import * as Host from '../eng-shared/host.js';
import { SECTIONS, allCss } from '../eng-shared/sections.js';
import * as SH from '../eng-shared/shell.js';
import todoSec from '../eng-shared/sec-todo.js';

/** 畫面狀態（篩選選到哪）。放在模組記憶體，離開模組就清掉 */
const st = { list: { filter: 'live' }, sec: {}, launch: {} };
SECTIONS.forEach((s) => { st.sec[s.id] = {}; });
const reqs = {};
const primedMap = {};

let currentEl = null;
let cleanup = [];
let seq = 0;

function runCleanup() {
  cleanup.forEach((fn) => { try { fn(); } catch (_) { /* 關不掉就算了 */ } });
  cleanup = [];
}

async function render(el, ctx, force) {
  const mine = (seq += 1);
  const params = ctx.params || {};
  const boot = await Store.boot(ctx, force);
  let v = boot.ok ? boot.v : null;
  const env = Host.makeEnv({
    ctx, params, st, reqs,
    nav: (prm, view) => ctx.nav(view || 'projects', prm || {}),
    rerender: () => render(el, ctx),
    reboot: () => render(el, ctx, true),
    docParams: (x) => Object.assign({ id: params.id, tab: 'docs' }, x),
    primed: (p) => { primedMap[p.id] = p; }
  }, v);
  const secEnv = (s) => Object.assign(Object.create(env), { st: st.sec[s.id] });

  let html = '';
  let shown = null;
  let formAfter = null;
  if (!boot.ok) {
    html = Host.bootFail(boot);
  } else if (params.form) {
    const out = await Forms.page(env);
    html = out.html; formAfter = out.after;
  } else if (ctx.viewId === 'todo') {
    if (st.sec.todo.allDept === undefined) st.sec.todo.allDept = v.eng ? '' : 'ops';
    const g = await Store.listTodos(st.sec.todo.allDept);
    html = g ? todoSec.allTodoPage(v, st.sec.todo, g) : U.empty('讀不到待辦', '稍後再試一次');
    shown = todoSec;
  } else if (ctx.viewId === 'tpl') {
    const t = await Store.getTemplate();
    html = t ? todoSec.templatePage(v, st.sec.todo, t) : U.empty('讀不到範本', '稍後再試一次');
    shown = todoSec;
  } else if (ctx.viewId === 'hvtpl') {
    const t = v.tpl ? await Store.getHvTemplate() : null;
    html = t ? todoSec.hvTplPage(v, st.sec.todo, t) : U.empty('讀不到預設點交清單', v.tpl ? '稍後再試一次' : '只有工程部可以看');
    shown = todoSec;
  } else if (params.id) {
    const p = primedMap[params.id] || await Store.getProject(params.id);
    delete primedMap[params.id];
    env.p = p;
    if (!p) html = U.backRow('全部專案', C.goAttr({})) + U.empty('找不到這個專案', '可能被刪掉了，回清單看看');
    else {
      const pv = Object.assign({}, v, { edit: !!(p.can && p.can.edit) });
      const sec = SH.pickSection(pv, params, p);
      const data = sec && sec.load ? await sec.load(p, pv, Store) : null;
      const out = SH.projectView(p, v, st, params, data);
      html = out.html; shown = out.sec;
      env.v = pv;
    }
  } else {
    const lists = await Store.listProjects();
    html = lists ? SH.listView(v, st, lists) + (v.isAdmin ? Launch.panel(v, st.launch) : '') : U.empty('讀不到專案清單', '稍後再試一次', U.btn('再試一次', 'retry', { kind: 'primary' }));
  }
  if (mine !== seq) return;                   // 等資料的時候又換頁了：這一張作廢

  runCleanup();
  F.revokeUrls();
  while (el.firstChild) el.removeChild(el.firstChild);
  const style = document.createElement('style');
  style.textContent = [STYLE, SH.css || '', allCss()].join('\n');
  el.appendChild(style);
  const host = document.createElement('div');
  host.className = 'eng-root';
  host.innerHTML = Host.banner(v) + html;
  el.appendChild(host);
  Host.afterPaint(host);
  if (!params.form) st.sec.todo.hvStale = st.sec.handover.hvStale = false;   // 「別人剛改過」那一行只顯示這一次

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
      env.nav(prm, view);
      return;
    }
    if (params.form && act !== 'retry') return;      // 表單頁的按鈕（存檔、放棄、選項）由 forms.js 接
    e.preventDefault();
    (async () => {
      if (act === 'retry') { render(el, ctx, true); return; }
      if (await Launch.on(act, b, Object.assign(Object.create(env), { st: st.launch }))) return;
      if (await SH.on(act, b, env)) return;
      for (const s of SECTIONS) { if (s.on && await s.on(act, b, secEnv(s))) return; }
    })();
  };
  host.addEventListener('click', onClick);
  cleanup.push(() => host.removeEventListener('click', onClick));

  if (formAfter) { const stop = formAfter(host, env); if (typeof stop === 'function') cleanup.push(stop); }
  if (shown && shown.after) shown.after(host, secEnv(shown));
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
  /** 首頁「待辦與異常」：後端 engAlerts 已依身分裁好，這裡原樣轉給首頁 */
  async alerts(ctx) {
    Store.attach(ctx);
    const a = await Store.alerts();
    return (a.items || []).map((it) => ({ level: it.level, when: it.when, text: it.text, sub: it.sub, view: it.view, params: it.params }));
  },
  async badge(ctx) {
    Store.attach(ctx);
    const a = await Store.alerts();
    return Number(a.badge) || 0;
  }
};
