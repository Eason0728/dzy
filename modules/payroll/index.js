/**
 * modules/payroll/index.js — 薪酬管理：把薪資管理頁整頁嵌進內容區（iframe），呼叫一律由本模組代轉（見 bridge.js）。
 * 只理會「這個 iframe 本身」且 origin 正確的訊息；回覆時 targetOrigin 寫死薪酬頁網址。
 */
'use strict';
import { fzParam, bindFrameFz } from '../../platform/font-size.js';


import { payrollTarget, parseCall, toPageResult, navMessage, routeOf, wantsSteps, stepsMessage, parseGo, permittedIds,
  wantsPreview, peekUrlOf, buildPeekBody, parsePeek, blockedWhileHolding, createPreviewTracker, previewMessage, previewVoidMessage, PREVIEW_BLOCK_MSG, PREVIEW_RELOAD_MSG, PEEK_TIMEOUT_MS,
  callKey, parsePreviewDrop, isOkResult } from './bridge.js';
import manifest from './manifest.js';
import { proxyUrl } from '../../platform/api.js';
import { getToken } from '../../platform/auth.js';

/** 新外觀（管理系統 <html data-ui="new">，2026-11-16）＋字體大小（2026-12-04，&fz=1|2|3）：帶給嵌入頁，讓子系統跟著換 */
function uiParam() {
  let ui = '';
  try { ui = document.documentElement.getAttribute('data-ui') === 'new' ? '&ui=new' : ''; } catch (e) { ui = ''; }
  return ui + fzParam();
}

const LOAD_TIMEOUT_MS = 20000;
let state = null;   // { el, ctx, frame, target, down, timer, bar, styleEl, steps, pv }

/** 問 mini 有沒有先算好的結果（薪資快速通道 C1-3）：任何失敗（入口不存在＝開關關、沒登入、逾時、格式不對、沒有先算結果）一律當沒有，不登出、不提示 */
async function peekOnce(call) {
  const url = peekUrlOf(proxyUrl('payroll'));
  if (!url || typeof fetch !== 'function') return null;
  let tok = '';
  try { tok = getToken() || ''; } catch (e) { tok = ''; }
  if (!tok) return null;
  const ac = typeof AbortController === 'function' ? new AbortController() : null;
  const tm = ac ? setTimeout(() => ac.abort(), PEEK_TIMEOUT_MS) : null;
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(buildPeekBody(tok, call)), signal: ac ? ac.signal : undefined });
    if (!res || res.status !== 200) return null;
    return parsePeek(await res.json());
  } catch (e) { return null; } finally { if (tm) clearTimeout(tm); }
}

/** 新版選單（薪酬頁自己畫進度條，2026-12-16）：iframe 標了 data-steps="1" 且薪酬模組正在畫面上，才把殼的分頁列藏起來。
 *  條件綁在 [data-keep="payroll"]:not([hidden]) 上：切去別的模組（容器被殼設 hidden）、30 分鐘保留期間，別人的分頁列都不受影響；回到薪酬仍藏。 */
const STEPS_NAV_CSS = '.app-main:has([data-keep="payroll"]:not([hidden]) [data-role="payroll-frame"][data-steps="1"]) > [data-role="view-nav"] { display: none !important; }';

/** 分頁列與灰字 bar 藏起來後，把 iframe 拉高吃掉下方空白（只動 data-steps="1" 的薪酬 iframe，舊薪酬頁高度不變）。
 *  高度＝100dvh − 殼頂列（頁名那塊，依新舊外觀與字體大小量出來的實測值）− 約 10px；
 *  margin-bottom 負值抵掉 .page 底部留白（電腦 70px、手機 84px＋安全區，是給底部四格讓位的），不然外層會多一條捲軸。
 *  手機（≤860）另算：扣底部四格＋頂列（實測合計 129–142px，取 150px；四格高度含安全區，所以也加 env）。 */
const F = '[data-role="payroll-frame"][data-steps="1"]';
const STEPS_SIZE_CSS = [
  '@media (min-width: 861px) {',
  ':root ' + F + ' { height: calc(100dvh - 103px); min-height: 300px; margin-bottom: -64px; }',
  ':root[data-fz="2"] ' + F + ' { height: calc(100dvh - 110px); }',
  ':root[data-fz="3"] ' + F + ' { height: calc(100dvh - 118px); }',
  ':root[data-ui="new"] ' + F + ' { height: calc(100dvh - 116px); }',
  ':root[data-ui="new"][data-fz="2"] ' + F + ' { height: calc(100dvh - 124px); }',
  ':root[data-ui="new"][data-fz="3"] ' + F + ' { height: calc(100dvh - 132px); }',
  '}',
  '@media (max-width: 860px) {',
  ':root ' + F + ' { height: calc(100dvh - 150px - env(safe-area-inset-bottom, 0px)); min-height: 300px; margin-bottom: -30px; }',
  '}'
].join('\n');
/** 新版選單（data-steps="1"）：原型沒有 iframe 外面那圈框線——拿掉外框線與圓角、背景跟殼一致（同營運系統嵌入頁 store-frame 的做法）。沒開 steps 的舊薪酬頁不受影響（選擇器要有 data-steps="1"）。 */
const STEPS_LOOK_CSS = ':root ' + F + ' { border: 0; border-radius: 0; background: var(--bg); }';
const STEPS_CSS = STEPS_NAV_CSS + '\n' + STEPS_SIZE_CSS + '\n' + STEPS_LOOK_CSS;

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
    state.pv.reset();   // 頁面（重新）載入：之前的預覽都不在畫面上了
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
  const dropId = parsePreviewDrop(d);
  if (dropId) { state.pv.drop(dropId); return; }
  const call = parseCall(d);
  if (!call) return;
  const frame = state.frame, origin = state.target.origin, ctx = state.ctx, pv = state.pv;
  // 預覽中（畫面上是 mini 先算的數字、Google 的還沒成功回來）：寫入與匯出不送（第二道擋；薪酬頁自己也會擋）。沒有人送 preview:1 時永遠不會進來
  // 例外：payroll_calc 在「沒有任何官方請求在途」時一律放行——Google 那趟失敗或逾時後，重算要能重試（不然永遠被自己上一趟的失敗卡住）
  if (pv.holding() && blockedWhileHolding(call.action) && !(call.action === 'payroll_calc' && !pv.anyInflight())) {
    // 作廢訊息送出後薪酬頁 10 秒內沒回 drop：提示改成叫人重新整理頁面
    const message = pv.voidOverdue() ? PREVIEW_RELOAD_MSG : PREVIEW_BLOCK_MSG;
    frame.contentWindow.postMessage({ type: 'dzy-payroll-result', v: 1, id: call.id, result: { ok: false, error: 'preview_pending', message } }, origin);
    return;
  }
  let r;
  const to = routeOf(call);
  // 沒有 preview:1 的呼叫不得跑任何新增程式——不算鍵、不登記、不碰狀態機（主線逐案相同，含 BigInt／循環參照等序列化會丟例外的參數）。
  // 唯一例外：「預覽留著（stale）」時，普通呼叫成功才解除同一份請求的擋；這個判斷放在回應回來之後，沒有任何預覽的頁面永遠走不到。
  // 所有新增計算都包在 try 裡：算不出鍵（序列化失敗）＝當作不預覽、照主線走。
  let key = null, registered = false, token;
  if (wantsPreview(call)) {
    try {
      key = callKey(call);
      // 同一個訊息 ID 還有一筆預覽在途：這一筆不預覽、也不動既有狀態（tracker 以 ID 為鍵，重用會清掉前一筆的保護）
      if (!pv.inflight(call.id)) {
        token = pv.start(call.id, key); registered = true;   // token＝這一筆的內部序號：訊息 ID 會被重用，晚到的偷看靠序號認人
        peekOnce(call).then((hit) => {
          if (!hit || !state || state.frame !== frame || !frame.contentWindow || !pv.canPreview(call.id, token)) return;
          pv.markShown(call.id, token);
          frame.contentWindow.postMessage(previewMessage(call.id, hit.result, hit.ageMs, Date.now(), hit.dataAt), origin);
        });
      }
    } catch (err) { registered = false; key = null; }
  }
  try { r = await ctx.api.call(to.ns, to.action, to.payload); } catch (err) { r = { ok: false, error: '網路連線失敗，請稍後再試', status: 0 }; }
  let voided = false;
  try {
    const ok = isOkResult(r);
    if (registered) voided = pv.finish(call.id, key, ok, token);   // 之後才到的預覽一律丟；失敗＝預覽留著、繼續擋（並通知薪酬頁作廢）；成功＝同一份請求的預覽都解除
    else if (ok && pv.staleCount() > 0) pv.release(key !== null ? key : callKey(call));   // 沒登記的呼叫只能「解除同一份請求的 stale」，不碰別人的在途狀態；算不出鍵＝不解除（多擋）
  } catch (err) { /* 狀態機出錯不影響結果照送；最壞是多擋（維持原狀） */ }
  if (!state || state.frame !== frame || !frame.contentWindow) return;   // 已切走
  // 先算的數字已經顯示、Google 那趟卻失敗或逾時：先通知作廢（要在正式結果之前，薪酬頁收到結果就不再認這個 id），薪酬頁回 drop 才放開存檔
  if (voided) frame.contentWindow.postMessage(previewVoidMessage(call.id), origin);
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
    state = { el, ctx, frame, target, down: null, timer: null, ready: false, bar, styleEl, steps: false, pv: createPreviewTracker() };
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
