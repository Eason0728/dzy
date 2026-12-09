/**
 * modules/pnl/views/settings-inventory.js — 設定 →「門市盤點分類對照」（2026-12-07 庫存盤點，定案第 7 題）
 *   門市營運的商品類別（蔬菜、火鍋料、包材…）各算到哪一組「本月庫存盤點」；沒設的照名稱自動配（標「自動」），可改成「不計入」。
 *   讀 getInventory {map:true}、存 saveInventory {op:'saveMap', rows, base_version}（只有管理者；後端再擋一次）。
 *   存檔後還沒定稿、已抓到盤點的門市月份會照新對照重算。
 */
'use strict';

import { call, errText } from '../lib/api.js';

function load(S) {
  if (S.invMap && (S.invMap.loading || S.invMap.data)) return;
  S.invMap = { loading: true, data: null, draft: null, err: '' };
  call(S.ctx, 'getInventory', { map: true }).then((r) => {
    if (!S.alive) return;
    S.invMap = r.ok && r.data ? { loading: false, data: r.data, draft: r.data.rows.map((x) => ({ cat: x.cat, acc_id: x.acc_id, auto: x.auto })), err: '' }
      : { loading: false, data: null, draft: null, err: errText(r) };
    if (S.tab === 'invmap') S.redraw();
  });
}

export const invMapSection = {
  id: 'invmap', label: '門市盤點分類對照',
  render(S) {
    const esc = S.esc;
    load(S);
    const m = S.invMap;
    if (m.loading) return '<div class="card"><p class="text-muted">讀取中…</p></div>';
    if (!m.data) return `<div class="card"><p class="pnl-set-err">${esc(m.err)}</p><button type="button" class="btn" data-act="invmap-reload">重新整理</button></div>`;
    const opts = (cur) => `<option value=""${cur ? '' : ' selected'}>不計入</option>` + m.data.options.map((o) => `<option value="${esc(o.acc_id)}"${o.acc_id === cur ? ' selected' : ''}>${esc(o.name)}</option>`).join('');
    return `<div class="card stack" data-role="pnl-set-invmap"><div class="card-title">門市盤點分類對照</div>
      <p class="field-hint">營運工具「完成盤點」的商品類別，各算到哪一組庫存盤點。標「自動」的是照名稱自動配的，存檔後就固定下來。改了會重算還沒定稿的月份。</p>
      <table class="table"><thead><tr><th>商品類別</th><th>算到</th></tr></thead><tbody>${m.draft.map((r, i) => `<tr data-role="pnl-invmap-row"><td>${esc(r.cat)}${r.auto ? ' <span class="tag">自動</span>' : ''}</td>
        <td><select class="input" data-fc="invmap" data-i="${i}" aria-label="${esc(r.cat)} 算到">${opts(r.acc_id)}</select></td></tr>`).join('')}</tbody></table>
      <div class="card-row"><input class="input" style="max-width:220px" data-role="pnl-invmap-new" maxlength="30" placeholder="新增商品類別名稱" aria-label="新增商品類別">
        <button type="button" class="btn btn-secondary" data-act="invmap-add">加一列</button>
        <button type="button" class="btn btn-primary" data-act="invmap-save" data-role="pnl-invmap-save">存檔</button></div></div>`;
  },
  async event(S, kind, t) {
    const m = S.invMap;
    if (kind === 'click' && t.dataset.act === 'invmap-reload') { S.invMap = null; S.redraw(); return; }
    if (!m || !m.draft) return;
    if (kind === 'change' && t.dataset.fc === 'invmap') { const r = m.draft[Number(t.dataset.i)]; if (r) { r.acc_id = t.value; r.auto = false; } return; }
    if (kind !== 'click') return;
    if (t.dataset.act === 'invmap-add') {
      const inp = S.panelEl.querySelector('[data-role="pnl-invmap-new"]'), name = inp ? inp.value.trim() : '';
      if (!name) return S.toast('請輸入商品類別名稱', 'warn');
      if (m.draft.some((r) => r.cat === name)) return S.toast('已經有「' + name + '」', 'warn');
      m.draft.push({ cat: name, acc_id: '', auto: false });
      S.redraw();
      return;
    }
    if (t.dataset.act !== 'invmap-save') return;
    if (!(await S.ask('存檔門市盤點分類對照', '存檔後，還沒定稿、已經抓到盤點的門市月份會照新的對照重算庫存盤點金額。', '確認存檔'))) return;
    S.ctx.ui.loading(true);
    let r;
    try { r = await call(S.ctx, 'saveInventory', { op: 'saveMap', base_version: m.data.version, rows: m.draft.map((x) => ({ cat: x.cat, acc_id: x.acc_id })) }); } finally { S.ctx.ui.loading(false); }
    if (!S.alive) return;
    if (!r.ok) {
      S.toast(errText(r), r.error === 'CONFLICT' ? 'warn' : 'danger');
      if (r.error === 'CONFLICT') { S.invMap = null; S.redraw(); }
      return;
    }
    S.invMap = { loading: false, data: r.data, draft: r.data.rows.map((x) => ({ cat: x.cat, acc_id: x.acc_id, auto: x.auto })), err: '' };
    S.toast('已存檔', 'ok');
    S.redraw();
  }
};
