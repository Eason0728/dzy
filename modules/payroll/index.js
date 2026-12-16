/**
 * modules/payroll/index.js — 薪酬管理：把薪資管理頁整頁嵌進內容區（iframe），呼叫一律由本模組代轉（見 bridge.js）。
 * 只理會「這個 iframe 本身」且 origin 正確的訊息；回覆時 targetOrigin 寫死薪酬頁網址。
 */
'use strict';
import { fzParam, bindFrameFz } from '../../platform/font-size.js';


import { payrollTarget, parseCall, toPageResult, navMessage, routeOf, wantsSteps, stepsMessage, parseGo, permittedIds } from './bridge.js';
import manifest from './manifest.js';

/** 新外觀（管理系統 <html data-ui="new">，2026-11-16）＋字體大小（2026-12-04，&fz=1|2|3）：帶給嵌入頁，讓子系統跟著換 */
function uiParam() {
  let ui = '';
  try { ui = document.documentElement.getAttribute('data-ui') === 'new' ? '&ui=new' : ''; } catch (e) { ui = ''; }
  return ui + fzParam();
}

const LOAD_TIMEOUT_MS = 20000;
let state = null;   // { el, ctx, frame, target, down, timer, bar, styleEl, steps }

/** 新版選單（薪酬頁自己畫進度條，2026-12-16）：iframe 標了 data-steps="1" 且薪酬模組正在畫面上，才把殼的分頁列藏起來。
 *  條件綁在 [data-keep="payroll"]:not([hidden]) 上：切去別的模組（容器被殼設 hidden）、30 分鐘保留期間，別人的分頁列都不受影響；回到薪酬仍藏。 */
const STEPS_CSS = '.app-main:has([data-keep="payroll"]:not([hidden]) [data-role="payroll-frame"][data-steps="1"]) > [data-role="view-nav"] { display: none !important; }';

/** 切換新版選單：on＝標記 iframe、藏灰字 bar；off＝還原（分頁列與 bar 都回來） */
function setSteps(on) {
  if (!state) return;
  state.steps = !!on;
  if (on) state.frame.setAttribute('data-steps', '1'); else state.frame.removeAttribute('data-steps');
  if (state.bar) state.bar.hidden = !!on;
}

function clearDown() {
  if (!state) return;
  if (state.timer) { clearTimeout(state.timer); state.timer = null; }
  if (state.down && state.down.parentNode) state.down.parentNode.removeChild(state.down);
  state.down = null;
}

/** 告訴薪酬頁切到目前分頁（管理系統的分頁列＝薪酬頁的選單） */
function sendNav() {
  if (!state || !state.ready || !state.frame.contentWindow) return;
  state.frame.contentWindow.postMessage(navMessage(state.ctx.viewId), state.target.origin);
}

function showDown() {
  if (!state || state.down) return;
  setSteps(false);   // 連不上：把殼的分頁列還回來（薪酬頁沒載入就沒有自己的選單）
  const n = document.createElement('div');
  n.className = 'card';
  n.setAttribute('data-role', 'payroll-down');
  n.textContent = '薪酬計算暫時連不上，請稍後重新整理。';
  state.el.insertBefore(n, state.frame);
  state.down = n;
}

async function onMessage(e) {
  if (!state || e.origin !== state.target.origin || e.source !== state.frame.contentWindow) return;
  const d = e.data;
  if (d && d.type === 'dzy-payroll-ready' && d.v === 1) {
    clearDown();
    state.ready = true;
    if (wantsSteps(d)) {
      // 新版薪酬頁：先告訴它哪些分頁可看（它才畫進度條），再照舊送目前分頁；同時藏殼的分頁列與灰字 bar
      setSteps(true);
      state.frame.contentWindow.postMessage(stepsMessage(permittedIds(manifest.views, state.ctx.can)), state.target.origin);
    } else {
      setSteps(false);
    }
    sendNav();
    return;
  }
  const go = parseGo(d);
  if (go) {
    // 點進度條／小連結：驗過權限才換網址；頁面不自己先切，等 onRoute 回送 nav（網址與畫面一致）
    if (permittedIds(manifest.views, state.ctx.can).indexOf(go.p) >= 0) state.ctx.nav(go.p);
    return;
  }
  const call = parseCall(d);
  if (!call) return;
  const frame = state.frame, origin = state.target.origin, ctx = state.ctx;
  let r;
  const to = routeOf(call);
  try { r = await ctx.api.call(to.ns, to.action, to.payload); } catch (err) { r = { ok: false, error: '網路連線失敗，請稍後再試', status: 0 }; }
  if (!state || state.frame !== frame || !frame.contentWindow) return;   // 已切走
  frame.contentWindow.postMessage({ type: 'dzy-payroll-result', v: 1, id: call.id, result: toPageResult(r) }, origin);
}

export default {
  mount(el, ctx) {
    const target = payrollTarget(location.hostname);
    const bar = document.createElement('div');
    bar.className = 'bulletin-bar';
    bar.textContent = '薪資資料只有被開通「薪酬計算」權限的人看得到；所有修改都會記錄是誰做的。';
    const frame = document.createElement('iframe');
    frame.title = '薪酬計算';
    frame.className = 'bulletin-frame';
    frame.setAttribute('data-role', 'payroll-frame');
    frame.addEventListener('error', () => showDown());
    const styleEl = document.createElement('style');
    styleEl.setAttribute('data-role', 'payroll-steps-style');
    styleEl.textContent = STEPS_CSS;
    state = { el, ctx, frame, target, down: null, timer: null, ready: false, bar, styleEl, steps: false };
    state.offFz = bindFrameFz(frame, target.origin);   // 字體大小（2026-12-04）：切換時送 {type:'dzy-fz', fz}
    window.addEventListener('message', onMessage);
    el.appendChild(styleEl);   // 放在模組自己的容器裡：卸載時一起清掉；容器被藏（保留中）不影響樣式生效
    el.appendChild(bar);
    el.appendChild(frame);
    state.timer = setTimeout(showDown, LOAD_TIMEOUT_MS);
    frame.src = target.url + uiParam();
    return function unmount() {
      window.removeEventListener('message', onMessage);
      clearDown();
      if (state && state.offFz) state.offFz();
      if (state && state.styleEl && state.styleEl.parentNode) state.styleEl.parentNode.removeChild(state.styleEl);
      state = null;
      while (el.firstChild) el.removeChild(el.firstChild);
    };
  },
  onRoute(ctx) {
    if (!state) return;
    state.ctx = ctx;
    sendNav();
  }
};
