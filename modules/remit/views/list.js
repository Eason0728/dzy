/**
 * 匯款清單分頁：待出帳／已匯款／全部，依月份（已匯款看匯款日的月份）；「只看我負責的單位」。
 * 每列：標記已匯款（選匯款日、備註）、單位請款沒帳戶 → 設定帳戶、已匯款 → 取消（要寫原因）、明細（收據照片＋簽核紀錄）。
 * 2026-12-08（主管）：頂端「單位」下拉選單，一次只看一個單位——清單、筆數、合計、匯出都只算選的那個單位，沒有「全部」混在一起；
 *   選項只來自後端回的列（不多露出沒看到的單位），預設第一個有待出帳的單位，記住上次選的（localStorage）。
 * 2026-12-08：例行款（每月自動排入）與手動新增的單次匯款也列在這裡（標「例行」「手動」）；能設定該單位的人多「修改／填金額／本月跳過／刪除」，
 *   右上「＋ 新增匯款」只給 admin、財務部主管、單位會計（後端每個動作也擋）。
 */
'use strict';

import { money, taipeiToday, monthsBack, monthLabel, bankText, visibleRows, totalOf, unitsOf, pickUnit, rowsOfUnit, UNIT_KEY, checkPaidDate, toCsv, errText, KIND_TAG, LOG_ZH, pnlLineHtml } from '../lib.js';
import { openVendorForm } from './vendors.js';
import { loadOptions, openManualForm, openFillAmount, openReasonAction } from './extra-form.js';
import { detailHtml } from '../../approvals/cards.js';
import { domOf, hydrateImages, showBig } from '../../approvals/widgets.js';

export function mountList(el, ctx) {
  const esc = ctx.fmt.esc;
  let alive = true;
  const p = ctx.params || {};
  let state = ['pending', 'paid', 'all'].indexOf(p.state) !== -1 ? p.state : 'pending';
  const today = taipeiToday();
  let month = /^\d{4}-\d{2}$/.test(p.month || '') ? p.month : today.slice(0, 7);
  let mineOnly = p.mine === '1';
  let data = null;
  let seq = 0;
  let unit = '';          // 目前選的單位代號（空字串＝還沒有任何單位）
  let known = [];         // 這個畫面讀過的單位（換月份時不會因為那個月沒資料就從選單消失）
  let unitChosen = false; // 使用者（或記住的值）已決定單位；第一次讀到資料前為 false
  const readSaved = () => { try { return window.localStorage.getItem(UNIT_KEY) || ''; } catch (e) { return ''; } };
  const writeSaved = (u) => { try { window.localStorage.setItem(UNIT_KEY, u); } catch (e) { /* 瀏覽器不給存就算了 */ } };
  const unitName = () => { const u = known.find((x) => x.unit === unit); return u ? u.unit_name : ''; };

  function toolbar() {
    const chip = (id, label) => `<button type="button" class="remit-chip" data-state="${id}" aria-pressed="${state === id}">${esc(label)}</button>`;
    const unitRows = rowsOfUnit((data && data.rows) || [], unit);
    const pendN = unitRows.filter((r) => r.state === 'pending').length;   // 目前單位的待出帳筆數（跟清單、選單一致）
    const unitOpts = unitsOf((data && data.rows) || [], known).map((u) => `<option value="${esc(u.unit)}"${u.unit === unit ? ' selected' : ''}>${esc(u.unit_name)}｜待出帳 ${u.pending} 筆</option>`).join('');
    const months = monthsBack(today.slice(0, 7), 13).map((m) => `<option value="${m}"${m === month ? ' selected' : ''}>${esc(monthLabel(m))}</option>`).join('');
    return `<div class="card stack">
      <div class="remit-bar">
        <label class="field-label" for="remit-unit">單位</label>
        <select class="input" id="remit-unit" data-role="unit" style="width:auto;max-width:100%"${unitOpts ? '' : ' disabled'}>${unitOpts || '<option>目前沒有款項</option>'}</select>
      </div>
      <div class="remit-bar">
        ${chip('pending', `待出帳 ${pendN}`)}${chip('paid', '已匯款')}${chip('all', '全部')}
        <label class="field-label" for="remit-month" ${state === 'pending' ? 'hidden' : ''}>匯款月份</label>
        <select class="input" id="remit-month" data-role="month" style="width:auto" ${state === 'pending' ? 'hidden' : ''}>${months}</select>
        <span class="checkbox-row"><input type="checkbox" id="remit-mine" data-role="mine"${mineOnly ? ' checked' : ''}><label for="remit-mine">只看我負責的單位</label></span>
        <button type="button" class="btn btn-secondary" data-act="export">匯出（Excel 可開）</button>
        ${data && data.can_add ? '<button type="button" class="btn btn-primary" data-act="add">＋ 新增匯款</button>' : ''}
      </div>
      <div class="remit-bar"><span class="remit-sum" data-role="sum"></span></div>
    </div>`;
  }

  function rowHtml(r) {
    const acts = [];
    if (r.state === 'pending' && r.extra) {
      if (r.need_amount) {
        if (r.can_manage) acts.push(`<button type="button" class="btn btn-primary" data-act="fill" data-id="${esc(r.id)}">填金額</button>`);
      } else acts.push(`<button type="button" class="btn btn-primary" data-act="mark" data-id="${esc(r.id)}">標記已匯款</button>`);   // 沒有帳號也能標記（2026-12-09 主管）；「還沒設定帳戶」紅字照留
      if (r.can_manage) {
        acts.push(`<button type="button" class="btn btn-secondary" data-act="edit" data-id="${esc(r.id)}">修改</button>`);
        acts.push(r.kind === 'recur'
          ? `<button type="button" class="btn btn-secondary" data-act="skip" data-id="${esc(r.id)}">本月跳過</button>`
          : `<button type="button" class="btn btn-secondary" data-act="delete" data-id="${esc(r.id)}">刪除</button>`);
      }
    } else if (r.state === 'pending') {
      if (!r.self_pay && !r.bank) acts.push(`<button type="button" class="btn btn-secondary" data-act="set-bank" data-id="${esc(r.id)}">設定帳戶</button>`);
      acts.push(`<button type="button" class="btn btn-primary" data-act="mark" data-id="${esc(r.id)}">標記已匯款</button>`);   // 沒有帳號也能標記（2026-12-09 主管）
    } else {
      acts.push(`<button type="button" class="btn btn-secondary" data-act="unmark" data-id="${esc(r.id)}">取消已匯款</button>`);
    }
    acts.push(`<button type="button" class="btn btn-secondary" data-act="detail" data-id="${esc(r.id)}">明細</button>`);
    const accts = r.accountants && r.accountants.length ? r.accountants.map((a) => a.name).join('、') : '還沒設定';
    const status = r.state === 'paid'
      ? `<span class="tag tag-ok">已匯款 ${esc((r.paid && r.paid.date) || '')}</span>${r.paid && r.paid.by_name ? `<div class="remit-sub">${esc(r.paid.by_name)}</div>` : ''}${pnlLineHtml(r, esc)}`
      : `<span class="tag tag-warn">待出帳</span>${r.overdue ? `<div class="remit-due">${r.extra ? '已過付款日' : '已過希望付款日'}</div>` : ''}`;
    return `<tr data-role="remit-row" data-id="${esc(r.id)}" data-state="${esc(r.state)}">
      <td class="remit-nw" data-label="${esc(r.date_label)}">${esc(r.date || '—')}${r.own ? '<div class="remit-sub">本人的單</div>' : ''}</td>
      <td class="remit-nw" data-label="種類">${r.extra ? `<span class="tag tag-info" data-role="kind" title="${esc(r.type_name)}">${esc(KIND_TAG[r.kind] || '')}</span>` : esc(r.type_name)}<div class="remit-sub">${esc(r.category)}</div></td>
      <td data-label="單位">${esc(r.unit_name)}<div class="remit-sub">會計：${esc(accts)}</div></td>
      <td class="remit-payee" data-label="對象">${esc(r.payee)}</td>
      <td data-label="說明">${esc(r.desc)}</td>
      <td class="num" data-label="金額" data-role="amount">${r.need_amount ? '<span class="tag tag-warn">待填金額</span>' : esc(money(r.amount))}</td>
      <td data-label="帳戶" class="remit-bank">${r.self_pay ? '<span class="tag tag-info">同仁代墊</span>' : r.bank ? bankHtml(r.bank) : `<span class="tag tag-danger">${r.extra && r.vendor_inactive ? '廠商帳戶已停用' : '還沒設定帳戶'}</span>`}</td>
      <td data-label="狀態">${status}</td>
      <td><div class="remit-acts">${acts.join('')}</div></td>
    </tr>`;
  }

  function bankHtml(b) {
    return [esc([b.bank_code, b.bank_name, b.branch].filter(Boolean).join(' ')), b.acct_name ? `戶名 ${esc(b.acct_name)}` : '', `<span class="remit-no">${esc(b.acct_no)}</span>`].filter(Boolean).join('<br>');
  }

  /** 後端單次最多回 500 列：summary 的待出帳＋已匯款比拿到的列多，就提醒資料沒有全部顯示 */
  function truncatedHtml() {
    const sm = (data && data.summary) || {};
    const total = (Number(sm.pending) || 0) + (Number(sm.paid) || 0);
    return data && Array.isArray(data.rows) && total > data.rows.length ? '<div class="card"><p class="text-muted" data-role="truncated">資料超過 500 筆，僅顯示前 500 筆</p></div>' : '';
  }

  /** 目前畫面上的列：選的單位 → 目前分頁（待出帳／已匯款／全部）→（勾了的話）只看我負責的 */
  function rowsNow() {
    const inTab = ((data && data.rows) || []).filter((r) => state === 'all' || r.state === state);
    return visibleRows(rowsOfUnit(inTab, unit), mineOnly);
  }

  function render() {
    const rows = rowsNow();
    const body = rows.length
      ? `<div class="table-wrap"><table class="table remit-table" data-role="remit-table"><thead><tr><th>日期</th><th>種類</th><th>單位</th><th>對象</th><th>說明</th><th class="num">金額</th><th>銀行帳戶</th><th>狀態</th><th></th></tr></thead>
         <tbody>${rows.map(rowHtml).join('')}</tbody></table></div>`
      : `<div class="card"><p class="text-muted" data-role="empty">${state === 'pending' ? `${esc(unitName())}目前沒有待出帳的單。個人代墊、單位請款經財務部主管核准後、例行款每月 1 號，會自動出現在這裡。` : `${esc(unitName())} ${esc(monthLabel(month))}沒有已匯款的紀錄。`}</p></div>`;
    el.innerHTML = toolbar() + truncatedHtml() + body;
    const pend = rows.filter((r) => r.state === 'pending');
    const paid = rows.filter((r) => r.state === 'paid');
    const parts = [];
    if (state !== 'paid') parts.push(`待出帳 ${pend.length} 筆，合計 ${money(totalOf(pend))} 元`);
    if (state !== 'pending') parts.push(`已匯款 ${paid.length} 筆，合計 ${money(totalOf(paid))} 元`);
    el.querySelector('[data-role="sum"]').textContent = parts.join('　');
  }

  async function load() {
    const my = ++seq;
    if (!data) el.innerHTML = '<div class="card"><p class="text-muted">讀取中…</p></div>';
    const r = await ctx.api.call('remit', 'apvRemitList', { state: 'all', month });
    if (!alive || my !== seq) return;
    if (!r || !r.ok) { el.innerHTML = `<div class="card" data-role="remit-error"><p class="text-muted">${esc(errText(r))}</p></div>`; return; }
    data = r.data;
    const list = unitsOf(data.rows, known);
    known = list.map((u) => ({ unit: u.unit, unit_name: u.unit_name }));
    if (!unitChosen || !list.some((u) => u.unit === unit)) {
      // 預設：記住的單位 → 第一個有待出帳的單位（從首頁「待你出帳」點進來時，只算我負責的）→ 第一個
      unit = pickUnit(unitsOf(visibleRows(data.rows, mineOnly), known), unitChosen ? '' : (p.mine === '1' ? '' : readSaved()));
      unitChosen = true;
    }
    render();
  }

  const findRow = (id) => ((data && data.rows) || []).find((x) => x.id === id);

  async function onMark(r) {
    const box = domOf(`<div class="stack">
      <p>${esc(r.payee)}　NT$ ${esc(money(r.amount))}</p>
      ${r.self_pay ? '<p class="text-muted">個人代墊：匯到送件同仁的帳戶。</p>' : bankText(r) ? `<p class="remit-bank">${esc(bankText(r))}</p>` : '<p class="text-muted">這家廠商還沒設定帳戶，也可以先標記已匯款。</p>'}
      <div class="field"><label class="field-label" for="remit-pd">匯款日</label><input class="input" id="remit-pd" type="date" max="${today}" value="${today}"></div>
      <div class="field"><label class="field-label" for="remit-note">備註（選填）</label><input class="input" id="remit-note" maxlength="200"></div>
      <p class="field-hint" data-role="dlg-msg"></p></div>`);
    const v = await ctx.ui.dialog({ title: '標記已匯款', body: box, actions: [{ label: '取消', value: null, variant: 'secondary' }, { label: '確定已匯款', value: 'ok', variant: 'primary' }] });
    if (v !== 'ok' || !alive) return;
    const pd = box.querySelector('#remit-pd').value;
    const bad = checkPaidDate(pd, today);
    if (bad) { ctx.ui.toast(bad, 'warn'); return; }
    ctx.ui.loading(true);
    let res;
    try { res = await ctx.api.call('remit', 'apvRemitMark', { id: r.id, rev: r.rev, paid_date: pd, note: box.querySelector('#remit-note').value.trim() }); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!res || !res.ok) { ctx.ui.toast(errText(res), 'danger'); if (res && res.error === 'conflict') load(); return; }
    if (res.dryrun) { ctx.ui.toast('試跑模式，未真的寫入', 'info'); return; }
    ctx.ui.toast('已標記匯款，這張單結案了', 'ok');
    load();
  }

  async function onUnmark(r) {
    const box = domOf(`<div class="stack"><p>${esc(r.payee)}　NT$ ${esc(money(r.amount))}　匯款日 ${esc((r.paid && r.paid.date) || '')}</p>
      <p class="text-muted">取消後這張單回到「待出帳」。已推進損益的金額不會重推、也不會撤回。</p>
      <div class="field"><label class="field-label" for="remit-reason">原因（必填）</label><input class="input" id="remit-reason" maxlength="200"></div></div>`);
    const v = await ctx.ui.dialog({ title: '取消已匯款？', body: box, actions: [{ label: '不要', value: null, variant: 'secondary' }, { label: '確定取消', value: 'ok', variant: 'danger' }] });
    if (v !== 'ok' || !alive) return;
    const reason = box.querySelector('#remit-reason').value.trim();
    if (!reason) { ctx.ui.toast('請寫取消的原因', 'warn'); return; }
    ctx.ui.loading(true);
    let res;
    try { res = await ctx.api.call('remit', 'apvRemitUnmark', { id: r.id, rev: r.rev, reason }); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!res || !res.ok) { ctx.ui.toast(errText(res), 'danger'); return; }
    if (res.dryrun) { ctx.ui.toast('試跑模式，未真的寫入', 'info'); return; }
    ctx.ui.toast('已取消，回到待出帳', 'ok');
    load();
  }

  async function onDetail(r) {
    if (r.extra) { onExtraDetail(r); return; }
    ctx.ui.loading(true);
    let res;
    try { res = await ctx.api.call('remit', 'apvGet', { id: r.id }); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!res || !res.ok) { ctx.ui.toast(errText(res), 'danger'); return; }
    const box = domOf(`<div>${detailHtml(res.data, esc, ctx.fmt)}</div>`);
    box.addEventListener('click', (e) => { const img = e.target && e.target.closest && e.target.closest('img[data-file]'); if (img) showBig(ctx, img.getAttribute('src')); });
    hydrateImages(box);
    await ctx.ui.dialog({ title: `${r.type_name}　${r.id}`, body: box, actions: [{ label: '關閉', value: null, variant: 'primary' }] });
  }

  async function onExtraDetail(r) {
    const line = (k, v) => `<div><span class="text-muted">${esc(k)}</span>　${v}</div>`;
    const logs = (r.log || []).map((l) => `<li>${esc(ctx.fmt.datetime(l.at))}　${esc(l.actor_name)}　${esc(LOG_ZH[l.action] || l.action)}${l.note ? '：' + esc(l.note) : ''}</li>`).join('');
    const box = domOf(`<div class="stack">
      ${line('種類', esc(r.type_name) + (r.kind === 'recur' ? `（${esc(r.recur_id)}，每月自動排入）` : '（手動新增，不經簽核）'))}
      ${line('單位', esc(r.unit_name))}${line('對象', esc(r.payee))}${line('說明', esc(r.desc))}${line('科目', esc(r.category))}
      ${line('金額', r.need_amount ? '待填金額' : esc(money(r.amount)) + ' 元')}${line('付款日', esc(r.date))}
      ${r.pnl_text ? line('損益', pnlLineHtml(r, esc)) : ''}
      ${r.virtual ? '<p class="field-hint">這筆是本月自動排入的例行款，第一次有人操作時才會給單號。</p>' : line('單號', esc(r.id))}
      ${logs ? `<div><span class="text-muted">紀錄</span><ul class="remit-log">${logs}</ul></div>` : ''}</div>`);
    await ctx.ui.dialog({ title: `${r.type_name}　${r.desc}`, body: box, actions: [{ label: '關閉', value: null, variant: 'primary' }] });
  }

  async function withOptions(fn) {
    ctx.ui.loading(true);
    let opts;
    try { opts = await loadOptions(ctx); } finally { ctx.ui.loading(false); }
    if (!opts || !alive) return;
    const saved = await fn(opts);
    if (saved && alive) load();
  }

  function onExport() {
    const rows = rowsNow();
    if (!rows.length) { ctx.ui.toast('沒有資料可以匯出', 'warn'); return; }
    const blob = new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `匯款清單_${unitName() || '單位'}_${state === 'pending' ? '待出帳_' + today : month}.csv`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  function onClick(e) {
    const t = e.target;
    if (!t || !t.closest) return;
    const chip = t.closest('[data-state]');
    if (chip && chip.classList.contains('remit-chip')) { state = chip.getAttribute('data-state'); render(); load(); return; }
    const b = t.closest('[data-act]');
    if (!b) return;
    const a = b.getAttribute('data-act');
    if (a === 'export') { onExport(); return; }
    if (a === 'add') { withOptions((opts) => openManualForm(ctx, opts, null, unit)); return; }
    const r = findRow(b.getAttribute('data-id'));
    if (!r) return;
    if (a === 'mark') onMark(r);
    else if (a === 'unmark') onUnmark(r);
    else if (a === 'detail') onDetail(r);
    else if (a === 'fill') openFillAmount(ctx, r).then((saved) => { if (saved && alive) load(); });
    else if (a === 'edit') withOptions((opts) => openManualForm(ctx, opts, r));
    else if (a === 'skip' || a === 'delete') openReasonAction(ctx, r, a).then((saved) => { if (saved && alive) load(); });
    else if (a === 'set-bank') onSetBank(r);
  }
  /** 設定帳戶：廠商已經建好名稱、只是還沒填帳戶（2026-12-08 起可以）→ 打開那家來修改；真的沒有這家才新增 */
  async function onSetBank(r) {
    const key = (n) => String(n || '').trim().replace(/\s+/g, ' ').toLowerCase();
    let v = null;
    try {
      const res = await ctx.api.call('remit', 'apvVendorList', {});
      const list = res && res.ok && res.data && Array.isArray(res.data.vendors) ? res.data.vendors : [];
      v = list.find((x) => x.active && key(x.name) === key(r.vendor_name)) || null;
    } catch (e) { v = null; }
    if (!alive) return;
    const saved = await openVendorForm(ctx, v || { name: r.vendor_name });
    if (saved && alive) load();
  }
  function onChange(e) {
    const t = e.target;
    if (!t || !t.getAttribute) return;
    if (t.getAttribute('data-role') === 'unit') { unit = t.value; writeSaved(unit); render(); }
    else if (t.getAttribute('data-role') === 'month') { month = t.value; load(); }
    else if (t.getAttribute('data-role') === 'mine') { mineOnly = !!t.checked; render(); }
  }
  el.addEventListener('click', onClick);
  el.addEventListener('change', onChange);
  load();

  return () => {
    alive = false;
    el.removeEventListener('click', onClick);
    el.removeEventListener('change', onChange);
  };
}
