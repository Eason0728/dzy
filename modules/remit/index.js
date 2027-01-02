/**
 * modules/remit/index.js — 匯款清單模組本體（docs/remit/progress.md）
 * 五個分頁：匯款清單 list、例行款 recur（2026-12-08）、薪資 salary（2026-12-09，已鎖定月份的同仁實付）、廠商帳戶 vendors、單位會計 accts。
 * 首頁：badge＝待出帳筆數；alerts＝我負責的單位有幾筆待出帳（過了希望付款日的標紅）、沒設定會計的單位有幾筆。
 */
'use strict';

import { mountList } from './views/list.js';
import { mountRecur } from './views/recur.js';
import { mountVendors } from './views/vendors.js';
import { mountAccts } from './views/accts.js';
import { mountSalary } from './views/salary.js';
import { ensureStyle } from './style.js';
import { svgOf } from '../../platform/line-icons.js';

// 操作說明（靜態頁 assets/guides/remit-guide.html）。五個分頁共用這一個連結，各分頁不另外放。
// 不放 modules/：那是字級掃描的畫面範圍，這頁是定稿的獨立文件。相對網址，在根網址＋hash 路由下會解析到站內這一份。
export const GUIDE_URL = 'assets/guides/remit-guide.html';
const guideHtml = () => `<a class="remit-guide-link" data-role="remit-guide" href="${GUIDE_URL}" target="_blank" rel="noopener" aria-label="操作說明">${svgOf('question')}<span>操作說明</span></a>`;

const VIEW_MOUNTERS = { list: mountList, recur: mountRecur, salary: mountSalary, vendors: mountVendors, accts: mountAccts };

let currentEl = null;
let viewUnmount = null;

function renderView(el, ctx) {
  if (typeof viewUnmount === 'function') viewUnmount();
  viewUnmount = null;
  while (el.firstChild) el.removeChild(el.firstChild);
  ensureStyle();
  // 上面一列放操作說明，分頁畫在下面自己的容器（各分頁整塊重畫 innerHTML，不會蓋掉連結）
  const top = el.ownerDocument.createElement('div');
  top.className = 'remit-guide';
  top.innerHTML = guideHtml();
  const body = el.ownerDocument.createElement('div');
  el.appendChild(top);
  el.appendChild(body);
  const r = (VIEW_MOUNTERS[ctx.viewId] || mountList)(body, ctx);
  viewUnmount = typeof r === 'function' ? r : null;
}

async function summary(ctx) {
  const r = await ctx.api.call('remit', 'apvRemitSummary', {});
  return r && r.ok && r.data ? r.data : null;
}

export default {
  mount(el, ctx) {
    currentEl = el;
    renderView(el, ctx);
    return function unmount() {
      if (typeof viewUnmount === 'function') viewUnmount();
      viewUnmount = null;
      currentEl = null;
    };
  },
  onRoute(ctx) {
    if (currentEl) renderView(currentEl, ctx);
  },
  async badge(ctx) {
    const s = await summary(ctx);
    return s ? s.pending : null;
  },
  async alerts(ctx) {
    const s = await summary(ctx);
    if (!s) return null;
    const out = [];
    if (s.mine > 0) out.push({ level: s.overdue > 0 ? 'error' : 'warn', text: `${s.mine} 筆待你出帳${s.overdue > 0 ? `（${s.overdue} 筆已過希望付款日）` : ''}`, view: 'list', params: { mine: '1' }, when: s.overdue > 0 ? 'overdue' : 'today' });
    if (s.need_amount > 0) out.push({ level: 'info', text: `${s.need_amount} 筆例行款待填金額`, view: 'list', params: {} });
    if (s.unassigned > 0) out.push({ level: 'info', text: `${s.unassigned} 筆待出帳的單位還沒設定會計`, view: 'accts', params: {} });
    if (!out.length && s.pending > 0) out.push({ level: 'info', text: `匯款清單有 ${s.pending} 筆待出帳`, view: 'list', params: {} });
    return out;
  }
};
