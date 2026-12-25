/**
 * modules/eng-newstore/index.js — 新店工程（完工預覽：假資料，按鈕示範流程，不真的存檔）
 * 這一檔只管：畫哪一頁、把點擊分給外殼或各段、首頁提醒。畫面在 eng-shared/shell.js 與 sec-*.js。
 */
'use strict';

import { STYLE } from '../eng-shared/style.js';
import * as U from '../eng-shared/ui.js';
import { PROJECTS } from '../eng-shared/data.js';
import * as C from '../eng-shared/calc.js';
import { SECTIONS, visible, byId, allCss } from '../eng-shared/sections.js';
import * as SH from '../eng-shared/shell.js';
import todoSec from '../eng-shared/sec-todo.js';

/** 畫面狀態（篩選選到哪、專案頁用哪種排法）。lay 只有原型用來比較幾種排法；d（照舊版排法）是預設。 */
const st = { lay: 'd', list: { filter: 'live' }, sec: {} };
SECTIONS.forEach((s) => { st.sec[s.id] = {}; });

let currentEl = null;
let cleanup = [];

function roleOf(ctx) {
  if (ctx.can('platform.eng-edit')) return 'eng';
  if (ctx.can('platform.eng-fin')) return 'fin';
  return 'ops';
}
function runCleanup() {
  cleanup.forEach((fn) => { try { fn(); } catch (_) { /* 關不掉就算了 */ } });
  cleanup = [];
}

function render(el, ctx) {
  runCleanup();
  while (el.firstChild) el.removeChild(el.firstChild);
  const style = document.createElement('style');
  style.textContent = [STYLE, SH.css || '', allCss()].join('\n');
  el.appendChild(style);
  const host = document.createElement('div');
  host.className = 'eng-root';
  el.appendChild(host);

  const role = roleOf(ctx);
  const params = ctx.params || {};
  if (/^[abcd]$/.test(params.lay || '')) st.lay = params.lay;
  const p = ctx.viewId === 'projects' ? C.projectById(params.id) : null;

  const env = {
    ctx, role, p, params, st,
    nav: (prm, view) => ctx.nav(view || 'projects', prm || {}),
    rerender: () => render(el, ctx),
    toast: (text, kind) => ctx.ui.toast(text, kind),
    demo: () => ctx.ui.toast('這是預覽畫面，正式版才會存檔'),
    panel: (opts) => {
      const h = U.openPanel(ctx, opts);
      if (h && typeof h.close === 'function') cleanup.push(() => h.close());
      return h;
    },
    dialogForm: (opts) => U.dialogForm(ctx, opts)
  };
  const secEnv = (s) => Object.assign({}, env, { st: st.sec[s.id] });

  let shown = null;       // 目前畫面上是哪一段（給它的 after 用）
  if (ctx.viewId === 'todo') { host.innerHTML = todoSec.allTodoPage(role, st.sec.todo, params); shown = todoSec; }
  else if (ctx.viewId === 'tpl') { host.innerHTML = todoSec.templatePage(role, st.sec.todo, params); shown = todoSec; }
  else if (p) { const out = SH.projectView(p, role, st, params); host.innerHTML = out.html; shown = out.sec || null; }
  else host.innerHTML = SH.listView(role, st, params);

  const onClick = (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || !host.contains(b)) return;
    const act = b.getAttribute('data-act');
    if (act === 'tel') return;                       // 撥電話：讓瀏覽器自己處理 tel: 連結
    e.preventDefault();
    if (act === 'go' || act === 'back') {          // 返回列也是換頁，參數一樣放 data-go
      let prm = {};
      try { prm = JSON.parse(b.getAttribute('data-go') || '{}'); } catch (_) { prm = {}; }
      const view = prm._view;
      delete prm._view;
      env.nav(prm, view);
      return;
    }
    if (SH.on && SH.on(act, b, env)) return;
    for (const s of SECTIONS) { if (s.on && s.on(act, b, secEnv(s))) return; }
    env.demo();
  };
  host.addEventListener('click', onClick);
  cleanup.push(() => host.removeEventListener('click', onClick));

  if (SH.after) SH.after(host, env);
  if (shown && shown.after) shown.after(host, secEnv(shown));
  const unfit = U.fitFooter(host);
  if (typeof unfit === 'function') cleanup.push(unfit);
}

/** 首頁提醒：句子與數字都從各段的 today() 與 calc.js 來，跟畫面同一個來源 */
function buildAlerts(role) {
  const live = PROJECTS.filter(C.isLive);
  const out = [];
  live.forEach((p) => {
    visible(role).forEach((s) => {
      (s.today(p, role) || []).forEach((t) => {
        if (role === 'ops' && !t.overdue) return;      // 營運部：快到期的不逐項列，最後用一句「7 天內到期 N 項」講
        out.push({ level: t.bad ? 'error' : 'warn', when: t.overdue ? 'overdue' : 'today', text: `${p.store}：${t.title}${t.alertTail ? '，' + t.alertTail : ''}`, view: 'projects', params: t.go });
      });
    });
  });
  if (role === 'ops') {
    live.filter((p) => p.late > 0).forEach((p) => {
      const o = C.openLine(p);
      out.unshift({ level: 'warn', when: 'today', text: `${p.store}：${o.main}，${o.tail}`, view: 'projects', params: { id: p.id } });
    });
  }
  if (role === 'fin') {
    live.forEach((p) => {
      const b = C.budgetLine(p, U.money);
      if (b.kind === 'bad') out.push({ level: 'warn', when: 'today', text: `${p.store}：${b.text}`, view: 'projects', params: { id: p.id } });
    });
  }
  if (role !== 'fin') {
    const soon = C.allTodoStats(role === 'ops' ? '營運部' : '').soon.length;
    if (soon) out.push({ level: 'info', when: 'week', text: `${role === 'ops' ? '營運部 ' : ''}7 天內到期的待辦 ${soon} 項`, view: 'todo' });
  }
  return out;
}

export default {
  mount(el, ctx) {
    currentEl = el;
    render(el, ctx);
    return function unmount() { runCleanup(); U.closeAll(); currentEl = null; };
  },
  onRoute(ctx) {
    if (currentEl) render(currentEl, ctx);
  },
  /** 首頁「待辦與異常」：正式版由後端算，這裡是預覽 */
  alerts(ctx) {
    return buildAlerts(roleOf(ctx));
  }
};
