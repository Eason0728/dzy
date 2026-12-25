/**
 * modules/eng-shared/uploader.js — 上傳框的行為：選檔、立刻上傳、一個檔一列、失敗的可以只重傳那一個。
 * 框的 HTML 在 ui.js 的 uploadBox；上傳動作走 files.js（真的 svc 協議：照片壓成 JPEG ≤180KB 一段送完，PDF／大圖分段）。
 * 狀態：up 上傳中｜ok 已上傳（拿到檔號，之後由業務動作綁定）｜fail 沒傳上去（寫出原因與「重傳這張」，重傳只補沒送到的段）。
 * 不收的格式、太大的檔，選檔當下就擋掉並講白話，不佔一列。
 */
'use strict';

import * as U from './ui.js';
import * as F from './files.js';
import * as Store from './store.js';

function rowHtml(it, i) {
  const tail = it.state === 'ok' ? U.okMark('已上傳')
    : it.state === 'up' ? `<span class="eng-muted">${it.total > 1 ? `上傳中 ${it.sent || 0}／${it.total}` : '上傳中…'}</span>`
      : `<span class="eng-bad">${U.esc(it.err || '沒傳上去')}</span>`;
  const retryText = it.lost ? '重新選檔' : '重傳這張';
  return `<div class="eng-up-row is-${it.state}" data-i="${i}">` +
    `<span class="eng-up-ic">${U.icon.photo}</span>` +
    `<span class="eng-up-t"><b>${U.esc(it.name)}</b><span>第 ${i + 1} 個 · ${tail}</span></span>` +
    (it.state === 'fail' ? `<button type="button" class="btn eng-btn is-line eng-up-b" data-up-retry="${i}">${retryText}</button>` : '') +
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
  it.state = 'up'; it.err = ''; it.sent = 0; it.lost = false;
  draw(box);
  const kind = box.getAttribute('data-kind') === 'photo' ? 'photo' : 'doc';
  let res;
  try {
    res = await F.uploadFile(it.file, { kind, limits: box._up.limits, session: it.session, onProgress: (p) => { it.sent = p.sent; it.total = p.total; draw(box, true); } });
  } catch (_) { res = { ok: false, error: '傳不上去，按「重傳這張」再試一次', code: 'network' }; }
  if (!box._up || box._up.items.indexOf(it) < 0) return;      // 中途被移除了
  if (res.ok) { it.state = 'ok'; it.id = res.id; it.session = null; it.file = null; }
  else if (res.final) { box._up.items.splice(box._up.items.indexOf(it), 1); if (typeof box._up.onReject === 'function') box._up.onReject(it.name, res.error); }
  else { it.state = 'fail'; it.err = res.error || '沒傳上去'; it.session = res.session || it.session; }
  draw(box);
}

/** 接上一個上傳框。onChange：任何一列變了就叫（表單用來存草稿、更新底部那句話）；onReject(檔名, 原因)：選檔當下就被擋掉的 */
export function mount(box, onChange, onReject) {
  const t = box.querySelector('.eng-photo-t');
  if (t) t.setAttribute('data-first', t.textContent);
  const lim = Store.me() && Store.me().limits;
  box._up = { items: [], onChange, onReject, limits: lim || null, replace: -1 };
  const input = box.querySelector('.eng-up-file');
  const kind = box.getAttribute('data-kind') === 'photo' ? 'photo' : 'doc';
  box.addEventListener('click', (e) => {
    const el = e.target && e.target.closest ? e.target : null;
    if (!el) return;
    if (el.closest('[data-up-add]')) { box._up.replace = -1; input.click(); return; }
    const retry = el.closest('[data-up-retry]');
    if (retry) {
      const k = Number(retry.getAttribute('data-up-retry'));
      const it = box._up.items[k];
      if (!it) return;
      if (it.file) send(box, it);
      else { box._up.replace = k; input.click(); }       // 重新整理之後檔案內容沒了：請他重新選那一個
      return;
    }
    const del = el.closest('[data-up-del]');
    if (del) { box._up.items.splice(Number(del.getAttribute('data-up-del')), 1); draw(box); }
  });
  input.addEventListener('change', () => {
    const files = Array.from(input.files || []);
    input.value = '';
    const rep = box._up.replace; box._up.replace = -1;
    if (box.hasAttribute('data-single') && rep < 0) box._up.items = [];
    files.forEach((f, n) => {
      const pre = F.precheck(f, kind, box._up.limits);
      if (!pre.ok) { if (onReject) onReject(f.name || '這個檔', pre.error); return; }
      const it = { name: f.name || '照片.jpg', size: f.size || 0, type: f.type || '', state: 'up', err: '', file: f, session: null, total: 1 };
      if (rep >= 0 && n === 0 && box._up.items[rep]) box._up.items[rep] = it; else box._up.items.push(it);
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
    out[w.getAttribute('data-name')] = (w._up ? w._up.items : []).map((x) => ({ name: x.name, size: x.size, type: x.type, state: x.state, err: x.err, id: x.id }));
  });
  return out;
}

/** 從草稿還原。已上傳的檔號還在（24 小時內有效）；沒傳完的，檔案內容沒了，標「沒傳上去」讓他重新選那一個 */
export function restore(box, snap) {
  box.querySelectorAll('.eng-up[data-name]').forEach((w) => {
    const list = snap && snap[w.getAttribute('data-name')];
    if (!list || !w._up) return;
    w._up.items = list.map((x) => (x.state === 'ok' ? Object.assign({}, x, { file: null, session: null })
      : Object.assign({}, x, { state: 'fail', err: '重新整理後這個檔要重新選一次', file: null, session: null, lost: true })));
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
