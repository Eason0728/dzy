/**
 * 待回答：列出 open 的題目（小幫手答不出來／被按 👎）。
 * 2026-12-23 改外觀（只改畫面）：左邊題目清單、右邊直接寫答案（手機：點一題開整頁，按鈕固定在底部）。
 * 「AI 擬答」→ svc op draft 帶入右邊的欄位（只有按了才呼叫，載入、切換題目都不會呼叫）；「上架」＝aihKbSave（status live）＋aihPendingSet（done，帶 kb_id）；「略過」＝ignored。
 * 每一題各自一份編輯內容（切到別題再切回來，打到一半的字還在；也不會帶到別題送出）；處理完一題後清單重畫，其他題沒上架的內容保留。
 * 寫入鈕在試跑模式鎖住。
 */
'use strict';

import { h, clear, errText, busyBtn, lockIfDryrun, loadPages, pageLabel, mdHmOf, metaParts } from '../lib.js';
import { createEditor } from '../editor.js';
import { getClient } from '../../../platform/helper/client.js';

const REASON = { unknown: '小幫手答不出來', thumbs_down: '被按了 👎' };

export function mountPending(el, ctx, shared) {
  let alive = true;
  const client = (shared && shared.client) || getClient();
  const root = shared && shared.root;
  const states = new Map();   // 題目 id → {editor, msgEl, drafting, busy}：每一題自己的編輯內容
  let items = [];
  let pages = [];
  let selId = '';
  let q = '';

  const isMobile = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 860px)').matches;

  const body = h('div', { 'data-role': 'pending-body' });
  el.appendChild(body);
  const countEl = h('p', { class: 'aim-note', 'data-role': 'pending-count' });
  const search = h('input', { class: 'aim-search', type: 'search', placeholder: '找問題', 'data-role': 'pending-search', 'aria-label': '搜尋待回答的題目', autocomplete: 'off' });
  const listEl = h('div', { class: 'aim-list', 'data-role': 'pending-list' });
  const panelHost = h('div', { 'data-role': 'pending-panel-host' });
  const left = h('div', { class: 'aim-pleft' }, [countEl, search, h('div', { class: 'aim-card' }, [listEl])]);
  const wrap = h('div', { class: 'aim-pend' }, [left, panelHost]);
  search.addEventListener('input', () => { q = search.value.trim().toLowerCase(); drawList(); });

  function setOpen() { if (root) root.setAttribute('data-open', selId ? '1' : '0'); }

  // after：處理完一題後傳 {idx}（那題原本在清單的位置）＝停在原地（桌機選它下一題、手機回清單）；沒傳＝開頁
  async function load(after) {
    if (!after) { clear(body); body.appendChild(h('p', { class: 'aim-note' }, '載入中…')); }
    const [r, pg] = await Promise.all([ctx.api.call('platform', 'aihPendingList', { status: 'open' }), loadPages()]);
    if (!alive) return;
    pages = pg;
    clear(body);
    if (!r || !r.ok) {
      body.appendChild(r && r.error === 'not_inited' && shared && shared.notInited ? shared.notInited(false)
        : h('div', { class: 'card' }, [h('p', null, r && r.error === 'not_inited' ? '小幫手還沒初始化。請系統管理者按上方的「初始化小幫手」。' : errText(r))]));
      return;
    }
    items = (r.data && Array.isArray(r.data.items)) ? r.data.items : [];
    const ids = new Set(items.map((x) => x.id));
    for (const k of Array.from(states.keys())) if (!ids.has(k)) states.delete(k);   // 已處理掉的題目才丟掉編輯內容
    countEl.textContent = '待回答 ' + items.length + ' 題';
    if (!items.length) {
      selId = ''; setOpen();
      body.appendChild(h('p', { class: 'aim-note', 'data-role': 'pending-count' }, '待回答 0 題'));
      body.appendChild(h('div', { class: 'aim-card aim-pend-empty', 'data-role': 'pending-empty' }, [h('p', null, '目前沒有待回答的題目。')]));
      return;
    }
    if (after && typeof after.idx === 'number') selId = isMobile() ? '' : items[Math.min(Math.max(after.idx, 0), items.length - 1)].id;
    else if (!ids.has(selId)) selId = isMobile() ? '' : items[0].id;
    body.appendChild(wrap);
    setOpen();
    drawList();
    drawPanel();
  }

  function visible() { return q ? items.filter((it) => String(it.q || '').toLowerCase().indexOf(q) !== -1) : items; }

  function drawList() {
    clear(listEl);
    const rows = visible();
    if (!rows.length) { listEl.appendChild(h('p', { class: 'aim-empty' }, '沒有符合的題目。')); return; }
    rows.forEach((it) => listEl.appendChild(row(it)));
  }

  function row(it) {
    const meta = metaParts([pageLabel(pages, it.m, it.v), REASON[it.reason] || it.reason || '', it.count > 1 ? '出現 ' + it.count + ' 次' : '', it.ts ? mdHmOf(it.ts) : '']);
    const r = h('div', { class: 'aim-prow' + (it.id === selId ? ' is-sel' : ''), 'data-role': 'pending-item', 'data-id': it.id, role: 'button', tabindex: '0', 'aria-pressed': it.id === selId ? 'true' : 'false' }, [
      h('div', { class: 'aim-pmain' }, [
        h('div', { class: 'aim-q', 'data-role': 'pending-q' }, it.q || '（問題內容已清除）'),
        h('div', { class: 'aim-psub', 'data-role': 'pending-meta' }, meta)
      ]),
      h('span', { class: 'aim-go' }, '回答 ›')
    ]);
    r.addEventListener('click', () => select(it.id));
    r.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(it.id); } });
    return r;
  }

  function select(id) {
    selId = id;
    setOpen();
    drawList();
    drawPanel();
  }

  function stateOf(it) {
    let st = states.get(it.id);
    if (!st) {
      const editor = createEditor({ pages });
      editor.fill({ question: it.q, m: it.m, v: it.v });
      st = { editor, msgEl: h('p', { class: 'field-hint', 'data-role': 'pending-msg' }), drafting: false, busy: false };
      states.set(it.id, st);
    }
    return st;
  }

  function drawPanel() {
    clear(panelHost);
    const it = items.find((x) => x.id === selId);
    if (!it) {
      if (!isMobile()) panelHost.appendChild(h('div', { class: 'aim-card aim-pend-empty', 'data-role': 'pending-placeholder' }, [h('p', null, '點左邊的一題來回答。')]));
      return;
    }
    const st = stateOf(it);
    const backBtn = h('button', { type: 'button', class: 'aim-back', 'data-act': 'back' }, '‹ 待回答');
    backBtn.addEventListener('click', () => { selId = ''; setOpen(); drawList(); drawPanel(); });

    const skipBtn = lockIfDryrun(h('button', { type: 'button', class: 'btn btn-secondary', 'data-act': 'ignore' }, '略過'));
    const draftBtn = lockIfDryrun(h('button', { type: 'button', class: 'btn btn-secondary', 'data-act': 'draft' }, 'AI 擬答'));
    const pubBtn = lockIfDryrun(h('button', { type: 'button', class: 'btn btn-primary', 'data-act': 'publish' }, '上架'));
    if (st.drafting) { draftBtn.disabled = true; draftBtn.textContent = 'AI 擬答中…'; }
    if (st.busy) { skipBtn.disabled = true; pubBtn.disabled = true; }
    // 動作跑到一半使用者切去別題又切回來，這顆鈕是新畫的、舊的已拆掉：結束時補畫一次，狀態才對
    const settle = (btn) => { if (!btn.isConnected && selId === it.id) drawPanel(); };

    // 「AI 擬答」只有按了這顆才呼叫（會花錢）；載入、切換題目、開面板都不呼叫
    draftBtn.addEventListener('click', async () => {
      if (st.drafting) return;
      st.drafting = true;
      const done = busyBtn(draftBtn, 'AI 擬答中');
      st.msgEl.textContent = '';
      const r = await client.draft({ pendingId: it.id });
      if (!alive) return;
      st.drafting = false;
      done(true);
      if (!r.ok) { st.msgEl.textContent = 'AI 擬答失敗：' + r.error; settle(draftBtn); return; }
      const d = r.data || {};
      const cur = st.editor.get();
      st.editor.fill({ question: d.question || it.q, answer: d.answer || '', who: d.who || '', m: d.m || it.m || '', v: d.v || it.v || '', source: cur.source, go_m: cur.go_m, go_v: cur.go_v });
      st.msgEl.textContent = 'AI 擬的答案只是草稿，請對照規定確認後再上架。';
      settle(draftBtn);
    });

    pubBtn.addEventListener('click', async () => {
      const f = st.editor.get();
      if (!f.question || !f.answer) { st.msgEl.textContent = '問題和答案都要填'; return; }
      const expErr = st.editor.expError();
      if (expErr) { st.msgEl.textContent = expErr; return; }
      st.busy = true;
      const done = busyBtn(pubBtn, '上架中');
      const s = await ctx.api.call('platform', 'aihKbSave', Object.assign({}, f, { status: 'live' }));
      if (!alive) return;
      if (!s || !s.ok) { st.busy = false; done(true); st.msgEl.textContent = '上架失敗：' + errText(s); settle(pubBtn); return; }
      if (s.dryrun) { st.busy = false; done(true); ctx.ui.toast('試跑模式：沒有真的上架', 'info'); settle(pubBtn); return; }
      const p = await ctx.api.call('platform', 'aihPendingSet', { id: it.id, status: 'done', kb_id: s.data.id });
      if (!alive) return;
      st.busy = false;
      if (!p || !p.ok) { done(true); st.msgEl.textContent = '已上架成題目 ' + s.data.id + '，但沒能把這筆待回答標成已處理：' + errText(p); settle(pubBtn); return; }
      ctx.ui.toast('已上架', 'ok');
      load({ idx: items.findIndex((x) => x.id === it.id) });
    });

    skipBtn.addEventListener('click', async () => {
      st.busy = true;
      const done = busyBtn(skipBtn, '處理中');
      const r = await ctx.api.call('platform', 'aihPendingSet', { id: it.id, status: 'ignored' });
      if (!alive) return;
      st.busy = false;
      if (!r || !r.ok) { done(true); st.msgEl.textContent = errText(r); settle(skipBtn); return; }
      if (r.dryrun) { done(true); ctx.ui.toast('試跑模式：沒有真的略過', 'info'); settle(skipBtn); return; }
      load({ idx: items.findIndex((x) => x.id === it.id) });
    });

    const meta = metaParts(['在「' + pageLabel(pages, it.m, it.v) + '」問的', it.count > 1 ? '出現 ' + it.count + ' 次' : '', it.ts ? mdHmOf(it.ts) : '', REASON[it.reason] || it.reason || '']);
    const panel = h('aside', { class: 'aim-card aim-ppanel', 'data-role': 'pending-panel', 'data-id': it.id, 'aria-label': '回答這一題' }, [
      backBtn,
      h('div', { class: 'aim-ph' }, [
        h('h3', { class: 'aim-pq', 'data-role': 'panel-q' }, it.q || '（問題內容已清除）'),
        h('p', { class: 'aim-pm' }, meta)
      ]),
      h('div', { class: 'aim-pscroll' }, [st.editor.el, st.msgEl]),
      h('div', { class: 'aim-foot', 'data-role': 'pending-foot' }, [skipBtn, h('span', { class: 'aim-sp' }), draftBtn, pubBtn])
    ]);
    panelHost.appendChild(panel);
  }

  load();
  return () => { alive = false; };
}
