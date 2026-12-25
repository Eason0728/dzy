/**
 * modules/eng-shared/uploader.js — 上傳框的行為：選檔、立刻上傳、一個檔一列、失敗的可以只重傳那一個。
 * 框的 HTML 在 ui.js 的 uploadBox；上傳動作一律走 store.uploadFile（現階段是假的）。
 * 狀態：up 上傳中｜ok 已上傳｜fail 沒傳上去（寫出原因與「重傳這張」）。
 */
'use strict';

import * as U from './ui.js';
import * as Store from './store.js';

const STATE_TEXT = { up: '上傳中…', ok: '已上傳', fail: '沒傳上去' };

function rowHtml(it, i) {
  const tail = it.state === 'ok' ? U.okMark('已上傳')
    : it.state === 'up' ? `<span class="eng-muted">${STATE_TEXT.up}</span>`
      : `<span class="eng-bad">${U.esc(it.err || STATE_TEXT.fail)}</span>`;
  return `<div class="eng-up-row is-${it.state}" data-i="${i}">` +
    `<span class="eng-up-ic">${U.icon.photo}</span>` +
    `<span class="eng-up-t"><b>${U.esc(it.name)}</b><span>第 ${i + 1} 個 · ${tail}</span></span>` +
    (it.state === 'fail' ? `<button type="button" class="btn eng-btn is-line eng-up-b" data-up-retry="${i}">重傳這張</button>` : '') +
    (it.state !== 'up' ? `<button type="button" class="btn eng-btn is-text eng-up-b" data-up-del="${i}" aria-label="移除 ${U.esc(it.name)}">移除</button>` : '') +
    `</div>`;
}

function draw(box, quiet) {
  const st = box._up;
  box.querySelector('.eng-up-list').innerHTML = st.items.map(rowHtml).join('');
  box.setAttribute('data-n', String(st.items.filter((x) => x.state === 'ok').length));
  const t = box.querySelector('.eng-photo-t');
  if (t) t.textContent = st.items.length ? (box.hasAttribute('data-single') ? '換一個檔案' : '再加一張') : t.getAttribute('data-first') || t.textContent;
  if (!quiet && typeof st.onChange === 'function') st.onChange();
}

async function send(box, it) {
  it.state = 'up'; it.err = '';
  draw(box);
  let res;
  try { res = await Store.uploadFile({ name: it.name, size: it.size, type: it.type, retryOf: it.retryOf }); } catch (_) { res = { ok: false, error: '傳不上去，再試一次' }; }
  if (!box.isConnected && !box._up) return;
  if (res.ok) { it.state = 'ok'; it.id = res.id; it.retryOf = res.id; }
  else { it.state = 'fail'; it.err = res.error || '沒傳上去'; if (res.retryOf) it.retryOf = res.retryOf; }
  draw(box);
}

/** 接上一個上傳框。onChange：任何一列變了就叫（表單用來存草稿、更新底部那句話） */
export function mount(box, onChange) {
  const t = box.querySelector('.eng-photo-t');
  if (t) t.setAttribute('data-first', t.textContent);
  box._up = { items: [], onChange };
  const input = box.querySelector('.eng-up-file');
  box.addEventListener('click', (e) => {
    const el = e.target && e.target.closest ? e.target : null;
    if (!el) return;
    if (el.closest('[data-up-add]')) { input.click(); return; }
    const retry = el.closest('[data-up-retry]');
    if (retry) { const it = box._up.items[Number(retry.getAttribute('data-up-retry'))]; if (it) send(box, it); return; }
    const del = el.closest('[data-up-del]');
    if (del) { box._up.items.splice(Number(del.getAttribute('data-up-del')), 1); draw(box); }
  });
  input.addEventListener('change', () => {
    const files = Array.from(input.files || []);
    input.value = '';
    if (box.hasAttribute('data-single')) box._up.items = [];
    files.forEach((f) => {
      const it = { name: f.name || '照片.jpg', size: f.size || 0, type: f.type || '', state: 'up', err: '' };
      box._up.items.push(it);
      send(box, it);
    });
    draw(box);
  });
  draw(box, true);
}

/** 存進草稿的樣子（不含檔案本身） */
export function snapshot(box) {
  const out = {};
  box.querySelectorAll('.eng-up[data-name]').forEach((w) => {
    out[w.getAttribute('data-name')] = (w._up ? w._up.items : []).map((x) => ({ name: x.name, size: x.size, type: x.type, state: x.state, err: x.err, id: x.id, retryOf: x.retryOf }));
  });
  return out;
}

/** 從草稿還原。上傳到一半就離開的，回來時算「沒傳上去」，讓使用者重傳那一張 */
export function restore(box, snap) {
  box.querySelectorAll('.eng-up[data-name]').forEach((w) => {
    const list = snap && snap[w.getAttribute('data-name')];
    if (!list || !w._up) return;
    w._up.items = list.map((x) => (x.state === 'up' ? Object.assign({}, x, { state: 'fail', err: '上傳中斷了，請重傳這張' }) : Object.assign({}, x)));
    draw(w, true);
  });
}

/** 這個框現在的狀況：{ ok, fail, busy, ids:[已上傳的代號] } */
export function status(box) {
  const all = [];
  box.querySelectorAll('.eng-up[data-name]').forEach((w) => { if (w._up) all.push(...w._up.items); });
  return {
    ok: all.filter((x) => x.state === 'ok').length,
    fail: all.filter((x) => x.state === 'fail').length,
    busy: all.filter((x) => x.state === 'up').length,
    ids: all.filter((x) => x.state === 'ok').map((x) => x.id),
    failIdx: all.map((x, i) => (x.state === 'fail' ? i + 1 : 0)).filter(Boolean)
  };
}
