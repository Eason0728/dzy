/**
 * modules/mktplan/index.js — 年度計畫模組本體（只有一個分頁 plan）
 */
'use strict';

import { mountPlan } from './views/plan.js';
import { addStyle } from './lib.js';

let unmountView = null;

export default {
  mount(el, ctx) {
    while (el.firstChild) el.removeChild(el.firstChild);
    addStyle(el);
    const host = document.createElement('div');
    host.className = 'mp-wrap';
    el.appendChild(host);
    const r = mountPlan(host, ctx);
    unmountView = typeof r === 'function' ? r : null;
    return function unmount() {
      if (typeof unmountView === 'function') unmountView();
      unmountView = null;
    };
  },
  onRoute() { /* 只有一個分頁，沒有東西要換 */ }
};
