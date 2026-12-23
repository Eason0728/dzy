/**
 * modules/eval/index.js — 績效評核模組本體（分頁分派做法同 modules/approvals/index.js）
 */
'use strict';

import { mountFill } from './views/fill.js';
import { mountSelf } from './views/self.js';
import { mountMine } from './views/mine.js';
import { mountNewbie } from './views/newbie.js';
import { mountResults } from './views/results.js';
import { mountSettings } from './views/settings.js';
import { addStyle } from './lib.js';

const VIEW_MOUNTERS = { fill: mountFill, self: mountSelf, mine: mountMine, newbie: mountNewbie, results: mountResults, settings: mountSettings };
let currentEl = null;
let viewUnmount = null;

function renderView(el, ctx) {
  if (typeof viewUnmount === 'function') viewUnmount();
  viewUnmount = null;
  while (el.firstChild) el.removeChild(el.firstChild);
  addStyle(el);
  const host = document.createElement('div');
  host.className = 'ev-wrap';
  el.appendChild(host);
  const mounter = VIEW_MOUNTERS[ctx.viewId] || mountFill;
  const r = mounter(host, ctx);
  viewUnmount = typeof r === 'function' ? r : null;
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
  /** 首頁提醒：填寫期間還沒送出互評／自評；店長有待考核新人 */
  async alerts(ctx) {
    const r = await ctx.api.call('eval', 'evMe', {});
    if (!r || !r.ok || !r.data) return null;
    const d = r.data;
    const out = [];
    if (d.evaluable && d.windowOpen && d.bankReady) {
      // 填寫期間＝每季第一個月 1～5 號 → 期限是這個月 5 號（手機「待處理」依它排已逾期／今天／這週）
      const due = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 8) + '05';
      if (!d.peerDone) out.push({ level: 'warn', text: '本季績效互評還沒填（每季第一個月 1～5 號）', view: 'fill', due });
      if (!d.selfDone) out.push({ level: 'warn', text: '本季自評還沒填', view: 'self', due });
    }
    if (d.perms && d.perms.manage) {
      // 合法回應只有 {ok:true, data:{list:[…]}}；拋錯、失敗、格式不對一律視同讀不到，上面列好的提醒照回
      let list = null;
      try {
        const n = await ctx.api.call('eval', 'evNewbieList', {});
        const got = n && n.ok && n.data && n.data.list;
        if (Array.isArray(got) && got.every((x) => x && typeof x === 'object')) list = got;
      } catch (err) {
        console.warn('[eval] 新人待考核名單讀取失敗', err);
      }
      // 名單讀不到、又沒有別的提醒可列 → 如實回讀不到，不要說成「沒有待辦」
      if (!list && !out.length) return null;
      const due = (list || []).filter((x) => x.state === 'due');
      if (due.length) out.push({ level: due.some((x) => x.late) ? 'error' : 'warn', text: `${due.length} 位新人到職滿一個月，待考核`, view: 'newbie' });
    }
    return out;   // 沒有可列的回空陣列（首頁＝沒有待辦）；null 只留給讀不到（首頁＝暫時讀不到）
  }
};
