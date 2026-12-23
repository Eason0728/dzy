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

/**
 * alerts() 的總時限（從呼叫起算）。首頁對整個 alerts() 只等 5 秒（platform/shell.js BADGE_TIMEOUT_MS，呼叫後立刻起算），
 * 逾時就整組畫「暫時讀不到」，所以要早 1 秒收手：新人名單只能用剩下的時間，已經列好的提醒才回得去。首頁那邊改短要一起改。
 */
const ALERTS_DEADLINE_MS = 4000;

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
    const deadline = Date.now() + ALERTS_DEADLINE_MS;
    let r;
    try {
      r = await ctx.api.call('eval', 'evMe', {});
    } catch (err) {
      console.warn('[eval] 首頁提醒資料讀取失敗', err);
      return null;
    }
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
      // 合法回應只有 {ok:true, data:{list:[…]}}；拋錯、失敗、格式不對、太慢一律視同讀不到，上面列好的提醒照回
      let list = null;
      const left = deadline - Date.now();
      if (left > 0) {   // evMe 已經用完時限就不讀名單了
        let timer;
        try {
          // 時限先到＝n 是 undefined；之後名單才失敗由 race 接住，不會變成 unhandledrejection
          const n = await Promise.race([
            ctx.api.call('eval', 'evNewbieList', {}),
            new Promise((resolve) => { timer = setTimeout(resolve, left); })
          ]);
          const got = n && n.ok && n.data && n.data.list;
          // 主執行緒卡住時計時器會晚到，名單可能搶在它前面進來，所以再看一次時鐘
          if (Date.now() < deadline && Array.isArray(got) && got.every((x) => x && typeof x === 'object' && !Array.isArray(x))) list = got;
        } catch (err) {
          console.warn('[eval] 新人待考核名單讀取失敗', err);
        } finally {
          clearTimeout(timer);
        }
      }
      // 名單讀不到、又沒有別的提醒可列 → 如實回讀不到，不要說成「沒有待辦」
      if (!list && !out.length) return null;
      const due = (list || []).filter((x) => x.state === 'due');
      if (due.length) out.push({ level: due.some((x) => x.late) ? 'error' : 'warn', text: `${due.length} 位新人到職滿一個月，待考核`, view: 'newbie' });
    }
    return out;   // 沒有可列的回空陣列（首頁＝沒有待辦）；null 只留給讀不到（首頁＝暫時讀不到）
  }
};
