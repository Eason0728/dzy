/**
 * 廠商帳戶分頁：列出全部廠商（啟用在前）、新增、修改、停用／重新啟用；每家看最近 5 筆異動。
 * openVendorForm 也給匯款清單「設定帳戶」用（帶入廠商名稱）。同名廠商（不分大小寫、空白）後端會擋。
 * 2026-12-23 改外觀（只改畫面）：跟匯款清單同一種表格——點一列編輯，修改、停用／重新啟用收進每列的「⋯」，停用的整列灰；手機一筆一列，點進去才有動作。
 */
'use strict';

import { checkVendor, errText } from '../lib.js';
import { menuHtml, trackMenus, isMobile, searchHtml, restoreSearch } from '../style.js';
import { domOf } from '../../approvals/widgets.js';

const ACTION_ZH = { add: '新增', edit: '修改', enable: '重新啟用', disable: '停用' };

/** 開廠商表單對話框。v＝既有廠商（修改）或 {name}（新增）。存成功回 true */
export async function openVendorForm(ctx, v) {
  const esc = ctx.fmt.esc;
  const isEdit = !!(v && v.id);
  const val = (k) => esc((v && v[k]) || '');
  const box = domOf(`<div class="stack">
    <div class="field"><label class="field-label" for="vd-name">廠商名稱（跟送單時打的名稱一樣）</label><input class="input" id="vd-name" maxlength="60" value="${val('name')}"></div>
    <div class="form-grid-2">
      <div class="field"><label class="field-label" for="vd-code">銀行代碼（3 碼，選填）</label><input class="input" id="vd-code" inputmode="numeric" maxlength="3" value="${val('bank_code')}"></div>
      <div class="field"><label class="field-label" for="vd-bank">銀行名稱（選填）</label><input class="input" id="vd-bank" maxlength="30" value="${val('bank_name')}"></div>
      <div class="field"><label class="field-label" for="vd-branch">分行（選填）</label><input class="input" id="vd-branch" maxlength="30" value="${val('branch')}"></div>
      <div class="field"><label class="field-label" for="vd-an">戶名（選填）</label><input class="input" id="vd-an" maxlength="60" value="${val('acct_name')}"></div>
    </div>
    <div class="field"><label class="field-label" for="vd-no">帳號（選填）</label><input class="input" id="vd-no" inputmode="numeric" maxlength="24" value="${val('acct_no')}"></div>
    <div class="field"><label class="field-label" for="vd-note">備註（選填，例：月結、統編）</label><input class="input" id="vd-note" maxlength="100" value="${val('note')}"></div>
    <p class="field-hint">只有廠商名稱一定要填，帳戶可以之後再補。設定好帳號後，同名廠商的單位請款會自動帶出這個帳戶；還沒填帳號的，單位請款會顯示「還沒設定帳戶」，一樣可以標記已匯款。每次修改都會留紀錄。</p></div>`);
  for (;;) {
    const go = await ctx.ui.dialog({ title: isEdit ? `修改 ${v.name} 的帳戶` : '設定廠商銀行帳戶', body: box,
      actions: [{ label: '取消', value: null, variant: 'secondary' }, { label: '儲存', value: 'ok', variant: 'primary' }] });
    if (go !== 'ok') return false;
    const g = (id) => box.querySelector('#' + id).value.trim();
    const p = { name: g('vd-name'), bank_code: g('vd-code'), bank_name: g('vd-bank'), branch: g('vd-branch'), acct_name: g('vd-an'), acct_no: g('vd-no'), note: g('vd-note') };
    const bad = checkVendor(p);
    if (bad) { ctx.ui.toast(bad, 'warn'); continue; }
    if (isEdit) { p.id = v.id; p.expected_updated_at = v.updated_at; }
    ctx.ui.loading(true);
    let r;
    try { r = await ctx.api.call('remit', 'apvVendorSave', p); } finally { ctx.ui.loading(false); }
    if (!r || !r.ok) { ctx.ui.toast(errText(r), 'danger'); if (r && (r.error === 'dup' || r.error === 'bad_request')) continue; return false; }
    if (r.dryrun) { ctx.ui.toast('試跑模式，未真的寫入', 'info'); return false; }
    ctx.ui.toast('已儲存廠商帳戶', 'ok');
    return true;
  }
}

export function mountVendors(el, ctx) {
  const esc = ctx.fmt.esc;
  let alive = true;
  let list = [];
  let q = '';
  let stopMenus = null;

  /** 銀行欄：代碼＋名稱＋分行，全空就顯示 — */
  function bankCell(v) {
    const t = [v.bank_code, v.bank_name, v.branch].filter(Boolean).map(esc).join(' ');
    return t || '—';
  }

  function render() {
    const kw = q.trim().toLowerCase();
    const rows = list.filter((v) => !kw || v.name.toLowerCase().indexOf(kw) !== -1);
    el.innerHTML = `<div class="rmx-root" data-role="vendors-root"><div class="rmx-bar">
        ${searchHtml(esc, 'vd-q', q, '找廠商名稱')}
        <span class="rmx-hint">共 ${list.filter((v) => v.active).length} 家啟用</span>
        <span class="rmx-sp"></span>
        <button type="button" class="btn btn-primary" data-act="add">＋ 新增廠商帳戶</button></div>
      ${rows.length ? `<div class="rmx-card"><div class="rmx-scroll"><table class="rmx-tbl" data-role="vendor-table"><thead><tr><th>廠商</th><th>銀行</th><th>戶名</th><th>帳號</th><th>最近異動</th><th></th></tr></thead><tbody>
        ${rows.map(rowHtml).join('')}
      </tbody></table></div><p class="rmx-note">點一列就能修改；「⋯」裡面是：修改、停用／重新啟用。</p></div>` : `<div class="rmx-card"><p class="rmx-empty" data-role="empty">${list.length ? '找不到符合的廠商' : '還沒有廠商帳戶。單位請款送進來後，可以在匯款清單按「設定帳戶」，或在這裡先新增。'}</p></div>`}</div>`;
  }

  function rowHtml(v) {
    const menu = menuHtml(esc, '更多動作', [{ text: '修改', attrs: `data-act="edit" data-id="${esc(v.id)}"` }, { text: v.active ? '停用' : '重新啟用', attrs: `data-act="toggle" data-id="${esc(v.id)}"`, danger: v.active }]);
    const bank = bankCell(v);
    const msub = [bank === '—' ? '' : bank, v.acct_name, v.acct_no].filter(Boolean).join('・');
    return `<tr data-role="vendor-row" data-id="${esc(v.id)}" class="rmx-r is-click${v.active ? '' : ' is-off'}" tabindex="0">
      <td class="c-main remit-payee" data-label="廠商"><div class="rmx-n1">${esc(v.name)}${v.active ? '' : '<span class="rmx-pill">已停用</span>'}</div>${v.note ? `<div class="rmx-n2 rmx-dk">${esc(v.note)}</div>` : ''}</td>
      <td class="c-unit" data-label="銀行">${bank}</td>
      <td class="c-cat" data-label="戶名">${esc(v.acct_name) || '—'}</td>
      <td class="nw c-per" data-label="帳號">${v.acct_no ? esc(v.acct_no) : '<span class="rmx-pill is-warn" style="margin-left:0" data-role="no-acct">未設定帳戶</span>'}</td>
      <td class="rmx-n2 c-recent" data-label="最近異動">${(v.log || []).slice(0, 3).map((l) => `${esc(ctx.fmt.datetime(l.at))} ${esc(l.actor_name)} ${esc(ACTION_ZH[l.action] || l.action)}`).join('<br>') || '—'}</td>
      <td class="c-st c-mo">${v.acct_no ? '' : '<span class="tag tag-warn">未設定帳戶</span>'}</td>
      <td class="c-msub">${esc(msub)}</td>
      <td class="c-act"><div class="rmx-acts">${menu}</div></td>
    </tr>`;
  }

  async function load() {
    const r = await ctx.api.call('remit', 'apvVendorList', {});
    if (!alive) return;
    if (!r || !r.ok) { el.innerHTML = `<div class="rmx-root"><div class="rmx-card" data-role="remit-error"><p class="rmx-empty">${esc(errText(r))}</p></div></div>`; return; }
    list = (r.data && r.data.vendors) || [];
    render();
  }

  async function onToggle(v) {
    const go = await ctx.ui.dialog({ title: v.active ? `停用 ${v.name}？` : `重新啟用 ${v.name}？`,
      body: domOf(`<p>${v.active ? '停用後，這家廠商的單位請款會顯示「還沒設定帳戶」，不會帶出帳號，但一樣可以標記已匯款。' : '重新啟用後，同名廠商的單位請款會帶出這個帳戶。'}</p>`),
      actions: [{ label: '取消', value: null, variant: 'secondary' }, { label: v.active ? '停用' : '重新啟用', value: 'ok', variant: v.active ? 'danger' : 'primary' }] });
    if (go !== 'ok' || !alive) return;
    const r = await ctx.api.call('remit', 'apvVendorToggle', { id: v.id, active: !v.active, expected_updated_at: v.updated_at });
    if (!alive) return;
    if (!r || !r.ok) { ctx.ui.toast(errText(r), 'danger'); return; }
    if (r.dryrun) { ctx.ui.toast('試跑模式，未真的寫入', 'info'); return; }
    ctx.ui.toast(v.active ? '已停用' : '已重新啟用', 'ok');
    load();
  }

  function runAct(a, v) {
    if (a === 'edit') openVendorForm(ctx, v).then((ok) => { if (ok && alive) load(); });
    else if (a === 'toggle') onToggle(v);
  }

  /** 手機：點一列 → 底部面板（平台對話框）列出這家廠商與動作 */
  async function openPanel(v) {
    const kv = (k, x) => `<div class="kv"><span>${esc(k)}</span><span>${x}</span></div>`;
    const box = domOf(`<div class="rmx-pn" data-role="vendor-panel">
      ${kv('銀行', bankCell(v))}${kv('戶名', esc(v.acct_name) || '—')}${kv('帳號', v.acct_no ? esc(v.acct_no) : '<span class="bad">未設定帳戶</span>')}${v.note ? kv('備註', esc(v.note)) : ''}${v.active ? '' : kv('狀態', '已停用')}
      ${kv('最近異動', (v.log || []).slice(0, 3).map((l) => `${esc(ctx.fmt.datetime(l.at))} ${esc(l.actor_name)} ${esc(ACTION_ZH[l.action] || l.action)}`).join('<br>') || '—')}</div>`);
    const x = await ctx.ui.dialog({ title: v.name, body: box, actions: [
      { label: '修改', value: 'edit', variant: 'primary' },
      { label: v.active ? '停用' : '重新啟用', value: 'toggle', variant: v.active ? 'danger' : 'secondary' },
      { label: '關閉', value: null, variant: 'secondary' }] });
    if (x && alive) runAct(x, v);
  }

  function onClick(e) {
    const t = e.target;
    const b = t && t.closest && t.closest('[data-act]');
    if (!b) {
      // 點一列：電腦＝修改；手機＝開面板。點在按鈕、選單、輸入框上不算
      if (!t || !t.closest || t.closest('.rmx-dw, button, a, input, select, label')) return;
      const tr = t.closest('[data-role="vendor-row"]');
      const row = tr && list.find((x) => x.id === tr.getAttribute('data-id'));
      if (!row) return;
      if (isMobile()) openPanel(row); else runAct('edit', row);
      return;
    }
    const a = b.getAttribute('data-act');
    if (a === 'add') { openVendorForm(ctx, {}).then((ok) => { if (ok && alive) load(); }); return; }
    const v = list.find((x) => x.id === b.getAttribute('data-id'));
    if (!v) return;
    runAct(a, v);
  }
  function onInput(e) {
    if (e.target && e.target.getAttribute && e.target.getAttribute('data-role') === 'q') {
      q = e.target.value;
      const pos = e.target.selectionStart;
      render();
      restoreSearch(el, 'vd-q', pos);
    }
  }
  function onKey(e) {
    if (e.key !== 'Enter' || !e.target || !e.target.matches || !e.target.matches('tr[data-role="vendor-row"]')) return;
    onClick({ target: e.target });
  }
  el.addEventListener('click', onClick);
  el.addEventListener('input', onInput);
  el.addEventListener('keydown', onKey);
  stopMenus = trackMenus(el);
  el.innerHTML = '<div class="rmx-root"><div class="rmx-card"><p class="rmx-load">讀取中…</p></div></div>';
  load();
  return () => { alive = false; el.removeEventListener('click', onClick); el.removeEventListener('input', onInput); el.removeEventListener('keydown', onKey); if (stopMenus) stopMenus(); };
}
