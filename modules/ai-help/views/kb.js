/**
 * 知識庫：搜尋、狀態篩選、新增／編輯、上架／下架、看歷史並「回到這個版本」（把快照帶回編輯框，仍要按儲存才生效）。
 * 寫入鈕在試跑模式鎖住。到期日用台北今天比對，已過期或 14 天內到期會標出來。
 * 2026-12-23 改外觀（只改畫面）：一題一列（問題、找誰、有效到、更新），上方用 全部／上架中／草稿／已下架／快到期 切換（切換在前端分組，不另外打請求；
 * 搜尋照舊送 aihKbList{q}）；編輯、下架（或上架）、歷史收進每列的「⋯」，送出的請求與確認步驟跟以前一樣；點一列展開看完整答案。
 */
'use strict';

import { h, clear, errText, busyBtn, lockIfDryrun, loadPages, pageLabel, taipeiDay, keepPlace, dotsMenu, mdHmOf, mdOf, metaParts } from '../lib.js';
import { createEditor } from '../editor.js';

const STATUS_ZH = { live: '上架中', draft: '草稿', off: '已下架' };
const ACTION_ZH = { create: '新增', publish: '上架', unpublish: '下架', update: '修改', pause_on: '暫停小幫手', pause_off: '恢復小幫手', expire: '到期下架' };
const SEGS = [['all', '全部'], ['live', '上架中'], ['draft', '草稿'], ['off', '已下架'], ['soon', '快到期']];

function addDays(ymd, n) {
  const d = new Date(Date.parse(ymd + 'T00:00:00Z') + n * 86400000);
  return d.toISOString().slice(0, 10);
}

export function mountKb(el, ctx, shared) {
  let alive = true;
  let q = '';
  let seg = 'live';
  let items = [];
  let pages = [];
  const search = h('input', { class: 'aim-search', type: 'search', placeholder: '搜尋問題、答案、找誰', 'data-role': 'kb-search', 'aria-label': '搜尋知識庫', autocomplete: 'off' });
  const segEl = h('div', { class: 'aim-seg', role: 'group', 'aria-label': '狀態', 'data-role': 'kb-status' });
  const addBtn = lockIfDryrun(h('button', { type: 'button', class: 'btn btn-primary', 'data-act': 'kb-new' }, '＋ 新增一題'));
  const bar = h('div', { class: 'aim-bar' }, [search, segEl, h('span', { class: 'aim-sp' }), addBtn]);
  const newHost = h('div', { 'data-role': 'kb-new-host' });
  const list = h('div', { 'data-role': 'kb-list' });
  el.appendChild(bar); el.appendChild(newHost); el.appendChild(list);

  let timer = null;
  search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { q = search.value.trim(); load(); }, 250); });

  // 「快到期」的門檻沿用改版前：expires_at ≤ 今天 起算 14 天內（已過期的也算，另標紅）
  function expireTag(it) {
    if (it.status !== 'live') return '';
    const today = taipeiDay();
    if (!it.expires_at || it.expires_at <= today) return '　·　⚠ 已過期（不會給 AI 用）';
    if (it.expires_at <= addDays(today, 14)) return '　·　⚠ 快到期';
    return '';
  }
  const inSeg = (it, s) => s === 'all' || (s === 'soon' ? expireTag(it) !== '' : it.status === s);

  function drawSegs() {
    clear(segEl);
    SEGS.forEach(([k, label]) => {
      const n = items.filter((it) => inSeg(it, k)).length;
      const b = h('button', { type: 'button', class: (k === seg ? 'is-on ' : '') + (k === 'soon' && n ? 'is-warn' : ''), 'data-s': k, 'aria-pressed': k === seg ? 'true' : 'false' }, [label, h('span', { class: 'n' }, String(n))]);
      b.addEventListener('click', () => { seg = k; drawSegs(); render(); });
      segEl.appendChild(b);
    });
    const on = segEl.querySelector('.is-on');
    if (on && on.scrollIntoView && segEl.scrollWidth > segEl.clientWidth) segEl.scrollLeft = Math.max(0, on.offsetLeft - 40);   // 手機分段太長要左右滑：目前選的那顆留在看得到的地方
  }

  // stayId：重新載入後停在這一列的位置（上架、下架、儲存後用），不先清空清單，畫面才不會縮回頂端
  async function load(stayId) {
    const back = stayId ? keepPlace(list, stayId) : null;
    if (!back) { clear(list); list.appendChild(h('p', { class: 'aim-load' }, '載入中…')); }
    const payload = {};
    if (q) payload.q = q;
    const [r, pg] = await Promise.all([ctx.api.call('platform', 'aihKbList', payload), loadPages()]);
    if (!alive) return;
    pages = pg;
    if (!r || !r.ok) {
      clear(list);
      list.appendChild(r && r.error === 'not_inited' && shared && shared.notInited ? shared.notInited(true)
        : h('div', { class: 'card' }, [h('p', null, r && r.error === 'not_inited' ? '小幫手還沒初始化。請系統管理者按上方的「初始化小幫手」。' : errText(r))]));
      return;
    }
    items = (r.data && Array.isArray(r.data.items)) ? r.data.items : [];
    drawSegs();
    render();
    if (back) back();
  }

  function render() {
    clear(list);
    const shown = items.filter((it) => inSeg(it, seg));
    list.appendChild(h('p', { class: 'aim-note', 'data-role': 'kb-count' }, '共 ' + shown.length + ' 題'));
    const card = h('div', { class: 'aim-card' });
    const inner = h('div', { class: 'aim-list' });
    if (!shown.length) {
      if (q) {
        // 搜尋後這個分類裡沒有結果：講清楚是「這個分類」找不到，並給一個回到全部分類（或清除搜尋）的連結
        const inAll = seg !== 'all' && items.length > 0;   // 其他分類有東西才給「看全部分類」；全部都沒有就只能清除搜尋
        const go = h('button', { type: 'button', class: 'aim-link', 'data-role': inAll ? 'kb-empty-all' : 'kb-empty-clear' }, inAll ? '看全部分類' : '清除搜尋');
        go.addEventListener('click', () => {
          if (inAll) { seg = 'all'; drawSegs(); render(); return; }
          search.value = ''; q = ''; load();
        });
        inner.appendChild(h('div', { class: 'aim-empty', 'data-role': 'kb-empty' }, [
          h('p', { style: 'margin:0 0 8px' }, (inAll ? '這個分類裡' : '') + '找不到符合「' + q + '」的題目。'), go]));
      } else inner.appendChild(h('p', { class: 'aim-empty', 'data-role': 'kb-empty' }, items.length ? '沒有符合的題目。' : '知識庫還是空的。可以到「待回答」分頁右上角的「⋯」匯入初始知識庫，或按「新增一題」。'));
    } else {
      inner.appendChild(h('div', { class: 'aim-khd', 'aria-hidden': 'true' }, [h('span', null, '問題'), h('span', null, '找誰'), h('span', null, '有效到'), h('span', null, '更新'), h('span')]));
      shown.forEach((it) => inner.appendChild(card2(it)));
    }
    card.appendChild(inner);
    list.appendChild(card);
  }

  function expCell(it) {
    const tag = expireTag(it);
    if (tag.indexOf('已過期') !== -1) return h('span', { class: 'aim-pill is-expired', 'data-role': 'kb-exp' }, (it.expires_at ? mdOf(it.expires_at + 'T00:00:00+08:00') + ' ' : '') + '已過期');
    if (tag) return h('span', { class: 'aim-pill', 'data-role': 'kb-exp' }, mdOf(it.expires_at + 'T00:00:00+08:00') + ' 到期');
    return h('span', { 'data-role': 'kb-exp' }, it.expires_at || '—');
  }

  function card2(it) {
    const box = h('div', { class: 'aim-kitem', 'data-role': 'kb-item', 'data-id': it.id, 'data-status': it.status });
    const msg = h('p', { class: 'field-hint aim-kmsg', 'data-role': 'kb-msg' });
    const zone = h('div', { class: 'aim-kx', hidden: true });
    const zoneEdit = h('div');
    const zoneHist = h('div');
    zone.appendChild(zoneEdit); zone.appendChild(zoneHist);
    const syncZone = () => { zone.hidden = !(zoneEdit.firstChild || zoneHist.firstChild); };
    let editor = null;
    let histOpen = false;

    function save(extra, btn) {
      return async () => {
        const f = editor.get();
        if (!f.question || !f.answer) { msg.textContent = '問題和答案都要填'; return; }
        const expErr = editor.expError();
        if (expErr) { msg.textContent = expErr; return; }
        const done = busyBtn(btn, '儲存中');
        const r = await ctx.api.call('platform', 'aihKbSave', Object.assign({ id: it.id, expected_updated_at: it.updated_at }, f, extra));
        if (!alive) return;
        done(true);
        if (!r || !r.ok) { msg.textContent = '儲存失敗：' + errText(r); return; }
        if (r.dryrun) { ctx.ui.toast('試跑模式：沒有真的儲存', 'info'); return; }
        ctx.ui.toast(r.data && r.data.changed === false ? '沒有任何變更' : '已儲存', 'ok');
        load(it.id);
      };
    }

    function openEdit(seed) {
      if (!editor) {
        editor = createEditor({ pages, isEdit: true });
        const saveBtn = lockIfDryrun(h('button', { type: 'button', class: 'btn btn-primary', 'data-act': 'save' }, '儲存'));
        const cancel = h('button', { type: 'button', class: 'btn btn-secondary', 'data-act': 'cancel' }, '取消');
        saveBtn.addEventListener('click', save({}, saveBtn));
        cancel.addEventListener('click', () => { clear(zoneEdit); editor = null; syncZone(); });
        editor.el.appendChild(h('div', { class: 'aim-act' }, [saveBtn, cancel]));
        zoneEdit.appendChild(editor.el);
      }
      editor.fill(seed);
      syncZone();
      editor.focus();
    }

    async function onToggle(ev) {
      const btn = ev.currentTarget;
      const done = busyBtn(btn, '處理中');
      const r = await ctx.api.call('platform', 'aihKbSave', { id: it.id, expected_updated_at: it.updated_at, status: it.status === 'live' ? 'off' : 'live' });
      if (!alive) return;
      if (!r || !r.ok) { done(true); msg.textContent = errText(r); return; }
      if (r.dryrun) { done(true); ctx.ui.toast('試跑模式：沒有真的更新', 'info'); return; }
      ctx.ui.toast(it.status === 'live' ? '已下架' : '已上架', 'ok');
      load(it.id);
    }

    async function onHist(ev) {
      const btn = ev.currentTarget;
      if (histOpen) { clear(zoneHist); histOpen = false; syncZone(); return; }
      const done = busyBtn(btn, '讀取中');
      const r = await ctx.api.call('platform', 'aihKbHist', { kb_id: it.id });
      if (!alive) return;
      done(true);
      if (!r || !r.ok) { msg.textContent = errText(r); return; }
      histOpen = true;
      const rows = (r.data && Array.isArray(r.data.items)) ? r.data.items : [];
      const box2 = h('div', { class: 'aim-hist', 'data-role': 'kb-hist' });
      if (!rows.length) box2.appendChild(h('p', { class: 'aim-note' }, '沒有歷史紀錄。'));
      rows.forEach((x) => {
        const snap = x.snapshot && typeof x.snapshot === 'object' ? x.snapshot : null;
        const row = h('div', { class: 'aim-hist-row', 'data-role': 'kb-hist-row', 'data-hist': x.hist_id }, [
          h('div', { class: 'aim-meta' }, (ACTION_ZH[x.action] || x.action) + '　·　' + (x.by || '') + '　·　' + (x.at || '')),
          snap && snap.question ? h('div', { class: 'aim-a' }, snap.answer || '') : null
        ]);
        if (snap && snap.question) {
          const back = lockIfDryrun(h('button', { type: 'button', class: 'btn btn-secondary', 'data-act': 'restore' }, '回到這個版本'));
          back.addEventListener('click', () => { openEdit(snap); msg.textContent = '已把這個版本帶進編輯框，確認後按「儲存」才會生效。'; });
          row.appendChild(back);
        }
        box2.appendChild(row);
      });
      zoneHist.appendChild(box2);
      syncZone();
    }

    const menu = dotsMenu('這一題的更多動作', [
      { text: '編輯', act: 'edit', locked: true, on: { click: () => openEdit(it) } },
      { text: it.status === 'live' ? '下架' : '上架', act: it.status === 'live' ? 'off' : 'on', locked: true, on: { click: onToggle } },
      { text: '歷史', act: 'hist', on: { click: onHist } }
    ]);

    const qLine = h('div', { class: 'aim-kq' }, [h('div', { class: 'aim-q', 'data-role': 'kb-q' }, it.question)]);
    if (seg === 'all' && it.status !== 'live') qLine.appendChild(h('span', { class: 'aim-chip is-off' }, STATUS_ZH[it.status] || it.status));
    const exp = h('div', { class: 'aim-kc c-exp', 'data-l': '有效到' }, [expCell(it)]);
    const row = h('div', { class: 'aim-krow' + (it.status === 'off' ? ' is-off' : ''), title: pageLabel(pages, it.m, it.v) + expireTag(it) }, [
      h('div', { class: 'aim-kmain' }, [qLine, h('div', { class: 'aim-a aim-ka', 'data-role': 'kb-a' }, it.answer),
        h('div', { class: 'aim-meta aim-kd', 'data-role': 'kb-detail' }, metaParts(['這題屬於：' + pageLabel(pages, it.m, it.v), it.source ? '依據：' + it.source : '', STATUS_ZH[it.status] || it.status]))]),
      h('div', { class: 'aim-kmeta' }, [
        h('div', { class: 'aim-kc c-who', 'data-l': '找' }, it.who || ''),
        exp,
        h('div', { class: 'aim-kc c-upd', 'data-l': '更新' }, [mdOf(it.updated_at) || '—', it.updated_by ? h('small', { title: mdHmOf(it.updated_at) }, it.updated_by) : null])
      ]),
      menu
    ]);
    row.addEventListener('click', (e) => {
      if (e.target.closest && e.target.closest('.aim-dw')) return;
      row.classList.toggle('is-open');
    });
    box.appendChild(row); box.appendChild(msg); box.appendChild(zone);
    return box;
  }

  addBtn.addEventListener('click', async () => {
    if (newHost.firstChild) { clear(newHost); return; }
    const pg = await loadPages();
    if (!alive) return;
    const ed = createEditor({ pages: pg });
    ed.fill({});
    const msg = h('p', { class: 'field-hint' });
    const draftBtn = lockIfDryrun(h('button', { type: 'button', class: 'btn btn-secondary', 'data-act': 'new-draft' }, '存成草稿'));
    const liveBtn = lockIfDryrun(h('button', { type: 'button', class: 'btn btn-primary', 'data-act': 'new-live' }, '直接上架'));
    const cancel = h('button', { type: 'button', class: 'btn btn-secondary' }, '取消');
    const submit = (st, btn) => async () => {
      const f = ed.get();
      if (!f.question || !f.answer) { msg.textContent = '問題和答案都要填'; return; }
      const expErr = ed.expError();
      if (expErr) { msg.textContent = expErr; return; }
      const done = busyBtn(btn, '儲存中');
      const r = await ctx.api.call('platform', 'aihKbSave', Object.assign({}, f, { status: st }));
      if (!alive) return;
      done(true);
      if (!r || !r.ok) { msg.textContent = '儲存失敗：' + errText(r); return; }
      if (r.dryrun) { ctx.ui.toast('試跑模式：沒有真的儲存', 'info'); return; }
      ctx.ui.toast('已新增', 'ok');
      clear(newHost);
      if (seg !== 'all' && seg !== st) { seg = st; }   // 切到剛存的那個狀態，才看得到這一題
      load();
    };
    draftBtn.addEventListener('click', submit('draft', draftBtn));
    liveBtn.addEventListener('click', submit('live', liveBtn));
    cancel.addEventListener('click', () => clear(newHost));
    ed.el.appendChild(h('div', { class: 'aim-act' }, [liveBtn, draftBtn, cancel]));
    ed.el.appendChild(msg);
    newHost.appendChild(h('div', { class: 'aim-card aim-pad' }, [ed.el]));
    ed.focus();
  });

  load();
  return () => { alive = false; clearTimeout(timer); };
}
