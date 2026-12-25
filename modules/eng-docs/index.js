/**
 * modules/eng-docs/index.js — 文件圖面（完工預覽）。畫面在 eng-shared/sec-docs.js。
 */
'use strict';

import { STYLE } from '../eng-shared/style.js';
import * as U from '../eng-shared/ui.js';
import * as C from '../eng-shared/calc.js';
import docs from '../eng-shared/sec-docs.js';

const st = {};
let currentEl = null;
let cleanup = [];
function runCleanup() {
  cleanup.forEach((fn) => { try { fn(); } catch (_) { /* 關不掉就算了 */ } });
  cleanup = [];
}

function render(el, ctx) {
  runCleanup();
  while (el.firstChild) el.removeChild(el.firstChild);
  const style = document.createElement('style');
  style.textContent = [STYLE, docs.css || ''].join('\n');
  el.appendChild(style);
  const host = document.createElement('div');
  host.className = 'eng-root';
  el.appendChild(host);

  const params = ctx.params || {};
  const store = C.docStore(params.id);
  const env = {
    ctx, role: 'eng', p: store, params, st,
    nav: (prm) => ctx.nav('stores', prm || {}),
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
  host.innerHTML = store ? docs.storePage(store, 'eng', st, params) : docs.storesPage('eng', st, params);

  const onClick = (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || !host.contains(b)) return;
    const act = b.getAttribute('data-act');
    e.preventDefault();
    if (act === 'go' || act === 'back') {          // 返回列也是換頁，參數一樣放 data-go
      let prm = {};
      try { prm = JSON.parse(b.getAttribute('data-go') || '{}'); } catch (_) { prm = {}; }
      env.nav(prm);
      return;
    }
    if (docs.on && docs.on(act, b, env)) return;
    env.demo();
  };
  host.addEventListener('click', onClick);
  cleanup.push(() => host.removeEventListener('click', onClick));
  if (docs.after) docs.after(host, env);
  const unfit = U.fitFooter(host);
  if (typeof unfit === 'function') cleanup.push(unfit);
}

export default {
  mount(el, ctx) {
    currentEl = el;
    render(el, ctx);
    return function unmount() { runCleanup(); U.closeAll(); currentEl = null; };
  },
  onRoute(ctx) {
    if (currentEl) render(currentEl, ctx);
  }
};
