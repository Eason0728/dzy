/**
 * modules/eng-docs/index.js — 文件圖面（每家店一個資料夾）。畫面在 eng-shared/sec-docs.js，資料一律來自 eng-shared/store.js。
 */
'use strict';

import { STYLE } from '../eng-shared/style.js';
import * as U from '../eng-shared/ui.js';
import * as C from '../eng-shared/calc.js';
import * as Store from '../eng-shared/store.js';
import * as Forms from '../eng-shared/forms.js';
import docs from '../eng-shared/sec-docs.js';

const st = {};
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
    nav: (prm) => ctx.nav('stores', prm || {}),
    rerender: () => render(el, ctx),
    toast: (text, kind) => ctx.ui.toast(text, kind),
    confirm: (text) => ctx.ui.confirm(text),
    docParams: (x) => Object.assign({ id: params.id }, x)
  };

  let html = '';
  let formAfter = null;
  let list = null;
  if (params.form) {
    const out = await Forms.page(env);
    html = out.html; formAfter = out.after;
  } else if (params.id) {
    const ds = await Store.getDocStore(params.id);
    if (!ds) html = U.backRow('全部門市', C.goAttr({})) + U.empty('找不到這家店的資料夾', '回清單重新選');
    else {
      const out = docs.storePage(ds, v, params);
      html = out.crumb ? U.backRow(out.crumb.backText, C.goAttr(out.crumb.backGo)) + U.pageTitle(out.crumb.title) + `<div class="eng-stack">${out.html}</div>` : out.html;
    }
  } else {
    list = await Store.listDocStores();
    html = docs.storesPage(v, list, st);
  }
  if (mine !== seq) return;

  runCleanup();
  while (el.firstChild) el.removeChild(el.firstChild);
  const style = document.createElement('style');
  style.textContent = [STYLE, docs.css || ''].join('\n');
  el.appendChild(style);
  const host = document.createElement('div');
  host.className = 'eng-root';
  host.innerHTML = html;
  el.appendChild(host);

  const onClick = (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || !host.contains(b)) return;
    const act = b.getAttribute('data-act');
    if (act === 'go' || act === 'back') {          // 返回列也是換頁，參數一樣放 data-go
      e.preventDefault();
      let prm = {};
      try { prm = JSON.parse(b.getAttribute('data-go') || '{}'); } catch (_) { prm = {}; }
      delete prm._view;
      env.nav(prm);
      return;
    }
    if (params.form) return;
    e.preventDefault();
    docs.on(act, b, env);
  };
  host.addEventListener('click', onClick);
  cleanup.push(() => host.removeEventListener('click', onClick));
  if (formAfter) { const stop = formAfter(host, env); if (typeof stop === 'function') cleanup.push(stop); }
  if (list) {
    // 找店名：只重畫下面的清單，不整頁重畫（打字時游標才不會掉）
    const box = host.querySelector('.eng-dl');
    cleanup.push(U.onInput(host, (act, input) => { st.q = input.value; if (box) box.innerHTML = docs.storeRows(list, st.q); }));
  }
  const unfit = U.fitFooter(host);
  if (typeof unfit === 'function') cleanup.push(unfit);
}

export default {
  mount(el, ctx) {
    currentEl = el;
    render(el, ctx);
    return function unmount() { seq += 1; runCleanup(); currentEl = null; };
  },
  onRoute(ctx) {
    if (currentEl) render(currentEl, ctx);
  }
};
