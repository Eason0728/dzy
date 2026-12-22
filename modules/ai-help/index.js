/**
 * modules/ai-help/index.js — 小幫手管理模組本體（docs/ai-helper/spec.md §8、§12.11）
 * 三個分頁：待回答 pending／知識庫 kb／用量 usage。
 * 2026-12-23 改外觀（只改畫面）：運作狀態縮成一行（運作中／已暫停＋今天幾題），只在第一個分頁「待回答」顯示；
 * 「暫停／恢復小幫手」（aihPauseSet）、「匯入初始知識庫」（aihKbImport → {added, skipped}）收進這一行的「⋯」，確認步驟與送出的請求都跟以前一樣。
 * 「初始化小幫手」（只在 not_inited 且是系統管理者時出現）：待回答分頁在狀態列；知識庫、用量分頁沒有狀態列，改在「還沒初始化」那張卡裡。
 * 試跑模式（?dryrun=1）時三個寫入動作鎖住。
 * 首頁提醒 alerts()：「小幫手有 N 題待回答」。
 */
'use strict';

import { mountPending } from './views/pending.js';
import { mountKb } from './views/kb.js';
import { mountUsage } from './views/usage.js';
import { h, clear, addStyle, errText, busyBtn, lockIfDryrun, dotsMenu, trackMenus, taipeiDay } from './lib.js';

const VIEW_MOUNTERS = { pending: mountPending, kb: mountKb, usage: mountUsage };
let currentEl = null;
let viewUnmount = null;
let stopMenus = null;
let renderSeq = 0;

/** 「初始化小幫手」按鈕（只有系統管理者；確認步驟、請求與以前相同） */
function setupButton(ctx, rerender) {
  const b = lockIfDryrun(h('button', { type: 'button', class: 'btn btn-primary', 'data-act': 'setup' }, '初始化小幫手'));
  b.addEventListener('click', async () => {
    if (!(await ctx.ui.confirm('建立小幫手需要的資料表？重按不會蓋掉資料。'))) return;
    const done = busyBtn(b, '初始化中');
    const x = await ctx.api.call('platform', 'aihSetup', {});
    done(true);
    if (!x || !x.ok) { ctx.ui.toast('初始化失敗：' + errText(x), 'danger'); return; }
    if (x.dryrun) { ctx.ui.toast('試跑模式：沒有真的初始化', 'info'); return; }
    ctx.ui.toast('已初始化小幫手', 'ok');
    rerender();
  });
  return b;
}

/** 頁頂狀態列：讀 aihUsage 看有沒有初始化／有沒有暫停，畫一行狀態＋「⋯」 */
async function mountTop(topEl, ctx, seq, rerender) {
  const r = await ctx.api.call('platform', 'aihUsage', {});
  if (seq !== renderSeq) return;
  clear(topEl);
  const isAdmin = !!(ctx.user && ctx.user.role === 'admin');
  if (r && r.error === 'not_inited') {
    topEl.appendChild(h('span', { class: 'aim-chip is-off', 'data-role': 'top-state' }, '還沒初始化'));
    if (isAdmin) topEl.appendChild(setupButton(ctx, rerender));
    else topEl.appendChild(h('span', { class: 'aim-note' }, '請系統管理者登入後按「初始化小幫手」。'));
    return;
  }
  if (!r || !r.ok) {
    topEl.appendChild(h('span', { class: 'aim-chip is-off' }, '狀態讀不到'));
    topEl.appendChild(h('span', { class: 'aim-note' }, errText(r)));
    return;
  }
  const paused = !!(r.data && r.data.paused);
  topEl.appendChild(h('span', { class: 'aim-chip' + (paused ? ' is-paused' : ''), 'data-role': 'top-state' }, paused ? '小幫手已暫停' : '小幫手運作中'));
  const days = r.data && Array.isArray(r.data.by_day) ? r.data.by_day : null;
  if (days) {
    const hit = days.find((x) => x && x.day === taipeiDay());
    topEl.appendChild(h('span', { class: 'aim-today', 'data-role': 'top-today' }, '今天 ' + (hit ? hit.count || 0 : 0) + ' 題'));
  }
  topEl.appendChild(h('span', { class: 'aim-sp' }));

  async function onPause(ev) {
    const pauseBtn = ev.currentTarget;
    const msg = paused ? '恢復小幫手？同仁就又能問問題了。' : '暫停後，同仁畫面上的小幫手按鈕會消失（已打開的對話框會顯示『目前沒有開放』）。確定暫停？';
    if (!(await ctx.ui.confirm(msg))) return;
    const done = busyBtn(pauseBtn, '處理中');
    const x = await ctx.api.call('platform', 'aihPauseSet', { paused: !paused });
    done(true);
    if (!x || !x.ok) { ctx.ui.toast('操作失敗：' + errText(x), 'danger'); return; }
    if (x.dryrun) { ctx.ui.toast('試跑模式：沒有真的' + (paused ? '恢復' : '暫停'), 'info'); return; }
    ctx.ui.toast(paused ? '已恢復小幫手' : '已暫停小幫手', 'ok');
    rerender();
  }
  async function onImport(ev) {
    const impBtn = ev.currentTarget;
    if (!(await ctx.ui.confirm('匯入初始知識庫？匯進來的題目都是草稿，要到「知識庫」逐題上架；已經匯過的題目不會重複。'))) return;
    const done = busyBtn(impBtn, '匯入中');
    const x = await ctx.api.call('platform', 'aihKbImport', {});
    done(true);
    if (!x || !x.ok) { ctx.ui.toast('匯入失敗：' + errText(x), 'danger'); return; }
    if (x.dryrun) { ctx.ui.toast('試跑模式：沒有真的匯入', 'info'); return; }
    const d = x.data || {};
    ctx.ui.toast('匯入 ' + (d.added || 0) + ' 題，略過 ' + (d.skipped || 0) + ' 題（已存在）', 'ok');
    rerender();
  }
  topEl.appendChild(dotsMenu('小幫手更多動作', [
    { text: paused ? '恢復小幫手' : '暫停小幫手', act: 'pause', locked: true, on: { click: onPause } },
    { text: '匯入初始知識庫', act: 'import', locked: true, on: { click: onImport } }
  ]));
}

/** 其他分頁讀到 not_inited 時畫的卡（沒有狀態列，所以系統管理者的「初始化小幫手」放在這裡；withBtn＝false 表示上方狀態列已經有） */
function notInitedCard(ctx, rerender, withBtn) {
  const isAdmin = !!(ctx.user && ctx.user.role === 'admin');
  const kids = [h('p', null, withBtn ? '小幫手還沒初始化。請系統管理者按下方的「初始化小幫手」。' : '小幫手還沒初始化。請系統管理者按上方的「初始化小幫手」。')];
  if (withBtn) kids.push(isAdmin ? h('div', { class: 'aim-act' }, [setupButton(ctx, rerender)]) : h('p', { class: 'aim-note' }, '請系統管理者登入後按「初始化小幫手」。'));
  return h('div', { class: 'aim-card aim-pad', 'data-role': 'not-inited' }, kids);
}

function renderView(el, ctx) {
  renderSeq += 1;
  const seq = renderSeq;
  if (typeof viewUnmount === 'function') viewUnmount();
  viewUnmount = null;
  if (typeof stopMenus === 'function') stopMenus();
  stopMenus = null;
  clear(el);
  addStyle(el);
  const first = !ctx.viewId || ctx.viewId === 'pending';   // 運作狀態只在第一個分頁顯示
  const root = h('div', { class: 'aim-root', 'data-role': 'ai-root' });
  const top = first ? h('div', { class: 'aim-status', 'data-role': 'ai-top' }) : null;
  const body = h('div', { 'data-role': 'ai-body' });
  if (top) root.appendChild(top);
  root.appendChild(body);
  el.appendChild(root);
  const rerender = () => { if (currentEl) renderView(currentEl, ctx); };
  const shared = { root, rerender, notInited: (withBtn) => notInitedCard(ctx, rerender, withBtn) };
  stopMenus = trackMenus(root);
  const mounter = VIEW_MOUNTERS[ctx.viewId] || mountPending;
  const r = mounter(body, ctx, shared);
  viewUnmount = typeof r === 'function' ? r : null;
  if (top) mountTop(top, ctx, seq, rerender);
}

export default {
  mount(el, ctx) {
    currentEl = el;
    renderView(el, ctx);
    return function unmount() {
      renderSeq += 1;
      if (typeof viewUnmount === 'function') viewUnmount();
      viewUnmount = null;
      if (typeof stopMenus === 'function') stopMenus();
      stopMenus = null;
      currentEl = null;
    };
  },
  onRoute(ctx) {
    if (currentEl) renderView(currentEl, ctx);
  },
  /** 首頁提醒：小幫手有 N 題待回答（讀不到＝算不出來；還沒初始化＝沒有提醒） */
  async alerts(ctx) {
    const r = await ctx.api.call('platform', 'aihPendingList', { status: 'open' });
    if (r && r.error === 'not_inited') return [];
    if (!r || !r.ok || !r.data) return null;
    const n = typeof r.data.open_count === 'number' ? r.data.open_count : (Array.isArray(r.data.items) ? r.data.items.length : 0);
    return n > 0 ? [{ level: 'warn', text: '小幫手有 ' + n + ' 題待回答', view: 'pending' }] : [];
  }
};
