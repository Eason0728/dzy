/**
 * modules/eng-newstore/index.js — 新店工程
 * 這一檔只管：先向 store 拿好資料、畫哪一頁、把點擊分給外殼或各段、首頁提醒。畫面在 eng-shared/shell.js、sec-*.js、forms.js。
 * 資料一律來自 eng-shared/store.js（現階段是假資料，按鈕是真的會改記憶體裡的資料；重新整理就回到原樣）。
 */
'use strict';

import { STYLE } from '../eng-shared/style.js';
import * as U from '../eng-shared/ui.js';
import * as C from '../eng-shared/calc.js';
import * as Store from '../eng-shared/store.js';
import * as Forms from '../eng-shared/forms.js';
import { SECTIONS, visible, allCss } from '../eng-shared/sections.js';
import * as SH from '../eng-shared/shell.js';
import todoSec from '../eng-shared/sec-todo.js';

/** 畫面狀態（篩選選到哪）。放在模組記憶體，離開模組就清掉 */
const st = { list: { filter: 'live' }, sec: {} };
SECTIONS.forEach((s) => { st.sec[s.id] = {}; });

let currentEl = null;
let cleanup = [];
let seq = 0;

function runCleanup() {
  cleanup.forEach((fn) => { try { fn(); } catch (_) { /* 關不掉就算了 */ } });
  cleanup = [];
}

async function render(el, ctx) {
  const mine = (seq += 1);
  const v = Store.setViewer(ctx);
  const params = ctx.params || {};
  const env = {
    ctx, v, p: null, params, st,
    nav: (prm, view) => ctx.nav(view || 'projects', prm || {}),
    rerender: () => render(el, ctx),
    toast: (text, kind) => ctx.ui.toast(text, kind),
    confirm: (text) => ctx.ui.confirm(text),
    /** 送出一個資料動作：失敗講原因、成功講一句並重畫 */
    run: async (fn, okText) => {
      let r;
      try { r = await fn(); } catch (_) { r = { ok: false, error: '沒成功，再試一次' }; }
      if (!r || !r.ok) { ctx.ui.toast((r && r.error) || '沒成功，再試一次', 'warn'); return r; }
      if (okText) ctx.ui.toast(okText, 'ok');
      render(el, ctx);
      return r;
    },
    docParams: (x) => Object.assign({ id: params.id, tab: 'docs' }, x)
  };
  const secEnv = (s) => Object.assign({}, env, { st: st.sec[s.id] });

  let html = '';
  let shown = null;
  let formAfter = null;
  if (params.form) {
    const out = await Forms.page(env);
    html = out.html; formAfter = out.after;
  } else if (ctx.viewId === 'todo') {
    if (st.sec.todo.allDept === undefined) st.sec.todo.allDept = v.eng ? '' : '營運部';
    html = todoSec.allTodoPage(v, st.sec.todo, await Store.listTodos(st.sec.todo.allDept));
    shown = todoSec;
  } else if (ctx.viewId === 'tpl') {
    html = todoSec.templatePage(v, st.sec.todo, await Store.getTemplate());
    shown = todoSec;
  } else if (params.id) {
    const p = await Store.getProject(params.id);
    env.p = p;
    if (!p) html = U.backRow('全部專案', C.goAttr({})) + U.empty('找不到這個專案', '可能被刪掉了，回清單看看');
    else {
      const sec = SH.pickSection(v, params);
      const data = sec && sec.load ? await sec.load(p, v, Store) : null;
      const out = SH.projectView(p, v, st, params, data);
      html = out.html; shown = out.sec;
    }
  } else {
    html = SH.listView(v, st, await Store.listProjects());
  }
  if (mine !== seq) return;                   // 等資料的時候又換頁了：這一張作廢

  runCleanup();
  while (el.firstChild) el.removeChild(el.firstChild);
  const style = document.createElement('style');
  style.textContent = [STYLE, SH.css || '', allCss()].join('\n');
  el.appendChild(style);
  const host = document.createElement('div');
  host.className = 'eng-root';
  host.innerHTML = html;
  el.appendChild(host);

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
    if (params.form) return;                         // 表單頁的按鈕（存檔、放棄、選項）由 forms.js 接
    e.preventDefault();
    (async () => {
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

/** 首頁提醒：句子與數字都從各段的 today() 與 store 算好的欄位來，跟畫面同一個來源 */
async function buildAlerts(v, projects) {
  const live = projects.filter((p) => p.live);
  const out = [];
  live.forEach((p) => {
    visible(v).forEach((s) => {
      (s.today(p, v) || []).forEach((t) => {
        if (!v.eng && !t.overdue) return;      // 不是工程部：快到期的不逐項列，最後用一句「7 天內到期 N 項」講
        out.push({ level: t.bad ? 'error' : 'warn', when: t.overdue ? 'overdue' : 'today', text: `${p.store}：${t.title}${t.alertTail ? '，' + t.alertTail : ''}`, view: 'projects', params: t.go });
      });
    });
  });
  if (v.progress && !v.eng) {
    live.filter((p) => p.late > 0).forEach((p) => {
      const o = C.openLine(p);
      out.unshift({ level: 'warn', when: 'today', text: `${p.store}：${o.main}，${o.tail}`, view: 'projects', params: { id: p.id } });
    });
  }
  if (v.changes && !v.eng) {
    live.forEach((p) => {
      const b = C.budgetLine(p, U.money);
      if (b.kind === 'bad') out.push({ level: 'warn', when: 'today', text: `${p.store}：${b.text}`, view: 'projects', params: { id: p.id } });
    });
  }
  if (v.todo) {
    const soon = C.mergeTodoStats(projects, v.eng ? '' : '營運部').soon.length;
    if (soon) out.push({ level: 'info', when: 'week', text: `${v.eng ? '' : '營運部 '}7 天內到期的待辦 ${soon} 項`, view: 'todo' });
  }
  return out;
}

export default {
  mount(el, ctx) {
    currentEl = el;
    render(el, ctx);
    return function unmount() { seq += 1; runCleanup(); currentEl = null; };
  },
  onRoute(ctx) {
    if (currentEl) render(currentEl, ctx);
  },
  /** 首頁「待辦與異常」：正式版由後端算，這裡跟畫面同一個 store */
  async alerts(ctx) {
    const v = Store.setViewer(ctx);
    return buildAlerts(v, await Store.listProjects());
  }
};
