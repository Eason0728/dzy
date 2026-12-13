/**
 * modules/payroll/index.js — 薪酬管理：把薪資管理頁整頁嵌進內容區（iframe），呼叫一律由本模組代轉（見 bridge.js）。
 * 只理會「這個 iframe 本身」且 origin 正確的訊息；回覆時 targetOrigin 寫死薪酬頁網址。
 */
'use strict';
import { fzParam, bindFrameFz } from '../../platform/font-size.js';


import { payrollTarget, parseCall, toPageResult, navMessage, routeOf,
  wantsPreview, peekUrlOf, buildPeekBody, parsePeek, blockedWhileHolding, createPreviewTracker, previewMessage, PREVIEW_BLOCK_MSG, PEEK_TIMEOUT_MS,
  callKey, parsePreviewDrop, isOkResult } from './bridge.js';
import { proxyUrl } from '../../platform/api.js';
import { getToken } from '../../platform/auth.js';

/** 新外觀（管理系統 <html data-ui="new">，2026-11-16）＋字體大小（2026-12-04，&fz=1|2|3）：帶給嵌入頁，讓子系統跟著換 */
function uiParam() {
  let ui = '';
  try { ui = document.documentElement.getAttribute('data-ui') === 'new' ? '&ui=new' : ''; } catch (e) { ui = ''; }
  return ui + fzParam();
}

const LOAD_TIMEOUT_MS = 20000;
let state = null;   // { el, ctx, frame, target, down, timer, pv }

/** 偷看 mini 記憶體裡上一次的結果（A2）：任何失敗（入口不存在＝開關關、沒登入、逾時、格式不對）一律當沒有，不登出、不提示 */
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
  if (d && d.type === 'dzy-payroll-ready' && d.v === 1) { clearDown(); state.ready = true; state.pv.reset(); sendNav(); return; }   // 頁面（重新）載入：之前的預覽都不在畫面上了
  const dropId = parsePreviewDrop(d);
  if (dropId) { state.pv.drop(dropId); return; }
  const call = parseCall(d);
  if (!call) return;
  const frame = state.frame, origin = state.target.origin, ctx = state.ctx, pv = state.pv;
  // 預覽中（畫面上是上次的資料、最新的還沒成功回來）：寫入與匯出不送（第二道擋；薪酬頁自己也會擋）。沒有人送 preview:1 時永遠不會進來
  if (pv.holding() && blockedWhileHolding(call.action)) {
    frame.contentWindow.postMessage({ type: 'dzy-payroll-result', v: 1, id: call.id, result: { ok: false, error: 'preview_pending', message: PREVIEW_BLOCK_MSG } }, origin);
    return;
  }
  let r;
  const to = routeOf(call);
  // 2026-12-13 外部審查：沒有 preview:1 的呼叫不得跑任何新增程式——不算鍵、不登記、不碰狀態機（主線逐案相同，含 BigInt／循環參照等序列化會丟例外的參數）。
  // 唯一例外：之前真的顯示過預覽、正式讀取失敗而「預覽還留著」（stale）時，普通讀取成功要能解除同一份請求的擋（5h）；沒有任何預覽的頁面永遠走不到。
  // 所有新增計算都包在 try 裡：算不出鍵（序列化失敗）＝當作不預覽、照主線走。
  let key = null, registered = false, releasing = false;
  if (wantsPreview(call)) {
    try {
      key = callKey(call);
      // 同一個訊息 ID 還有一筆預覽在途：這一筆不預覽、也不動既有狀態（tracker 以 ID 為鍵，重用會清掉前一筆的保護）
      if (!pv.inflight(call.id)) {
        pv.start(call.id, key); registered = true;
        peekOnce(call).then((hit) => {
          if (!hit || !state || state.frame !== frame || !frame.contentWindow || !pv.canPreview(call.id)) return;
          pv.markShown(call.id);
          frame.contentWindow.postMessage(previewMessage(call.id, hit.result, hit.ageMs, Date.now()), origin);
        });
      } else releasing = true;
    } catch (err) { registered = false; releasing = false; key = null; }
  } else if (pv.staleCount() > 0) {
    try { key = callKey(call); releasing = true; } catch (err) { key = null; releasing = false; }
  }
  try { r = await ctx.api.call(to.ns, to.action, to.payload); } catch (err) { r = { ok: false, error: '網路連線失敗，請稍後再試', status: 0 }; }
  try {
    const ok = isOkResult(r);
    if (registered) pv.finish(call.id, key, ok);   // 之後才到的預覽一律丟；失敗＝預覽留著、繼續擋；成功＝同一份請求的預覽都解除
    else if (releasing && ok) pv.release(key);     // 沒登記的呼叫只能「解除同一份請求的 stale」，不碰別人的在途狀態
  } catch (err) { /* 狀態機出錯不影響結果照送；最壞是多擋（維持原狀） */ }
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
    state = { el, ctx, frame, target, down: null, timer: null, ready: false, pv: createPreviewTracker() };
    state.offFz = bindFrameFz(frame, target.origin);   // 字體大小（2026-12-04）：切換時送 {type:'dzy-fz', fz}
    window.addEventListener('message', onMessage);
    el.appendChild(bar);
    el.appendChild(frame);
    state.timer = setTimeout(showDown, LOAD_TIMEOUT_MS);
    frame.src = target.url + uiParam();
    return function unmount() {
      window.removeEventListener('message', onMessage);
      clearDown();
      if (state && state.offFz) state.offFz();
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
