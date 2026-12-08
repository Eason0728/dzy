/**
 * 例行款分頁（2026-12-08）：每月固定匯款（房租、月費…）設定一次，每月 1 號起自動排進匯款清單「待出帳」。
 * 使用中／已停用；可新增、編輯、本月跳過、停用／重新啟用。按鈕只給能設定該單位的人（admin、財務部主管、該單位會計）——後端每個動作也擋。
 */
'use strict';

import { ruleAmountText, periodText, THIS_MONTH_TEXT, LOG_ZH, errText } from '../lib.js';
import { openRuleForm, openReasonAction } from './extra-form.js';
import { domOf } from '../../approvals/widgets.js';

export function mountRecur(el, ctx) {
  const esc = ctx.fmt.esc;
  let alive = true;
  let data = null;
  let tab = 'active';

  function render() {
    const all = data.rules || [];
    const act = all.filter((r) => r.active);
    const rows = tab === 'active' ? act : all.filter((r) => !r.active);
    const chip = (id, label) => `<button type="button" class="remit-chip" data-tab="${id}" aria-pressed="${tab === id}">${esc(label)}</button>`;
    el.innerHTML = `<div class="card stack"><div class="remit-bar">
        ${chip('active', `使用中 ${act.length}`)}${chip('off', '已停用')}
        ${data.can_add ? '<button type="button" class="btn btn-primary" data-act="add">＋ 新增例行款</button>' : ''}
      </div>
      <p class="field-hint">每月固定要付的款（房租、月費…）設定一次，每月 1 號起自動排進匯款清單「待出帳」，不用再送單。${data.can_add ? (data.can_all ? '' : '你可以設定自己負責的單位。') : '只有財務部主管、系統管理者或該單位的會計可以新增或修改。'}</p></div>
      ${rows.length ? `<div class="table-wrap"><table class="table remit-table" data-role="recur-table"><thead><tr><th>每月</th><th>單位</th><th>對象</th><th>科目</th><th class="num">金額</th><th>期間</th><th>本月（${esc(String(Number(data.month.slice(5, 7))))} 月）</th><th></th></tr></thead><tbody>
      ${rows.map(rowHtml).join('')}</tbody></table></div>`
      : `<div class="card"><p class="text-muted" data-role="empty">${tab === 'active' ? '還沒有例行款。' + (data.can_add ? '按「新增例行款」設定第一筆。' : '') : '沒有已停用的例行款。'}</p></div>`}`;
  }

  function rowHtml(r) {
    const acts = [];
    if (r.can_manage) {
      acts.push(`<button type="button" class="btn btn-secondary" data-act="edit" data-id="${esc(r.id)}">編輯</button>`);
      if (r.active && r.this_month.state === 'pending') acts.push(`<button type="button" class="btn btn-secondary" data-act="skip" data-id="${esc(r.id)}">本月跳過</button>`);
      acts.push(`<button type="button" class="btn btn-secondary" data-act="toggle" data-id="${esc(r.id)}">${r.active ? '停用' : '重新啟用'}</button>`);
    }
    acts.push(`<button type="button" class="btn btn-secondary" data-act="log" data-id="${esc(r.id)}">紀錄</button>`);
    const tm = r.this_month.state;
    const tmTag = `<span class="tag ${tm === 'paid' ? 'tag-ok' : tm === 'pending' ? 'tag-info' : ''}">${esc(r.active || tm !== 'none' ? (THIS_MONTH_TEXT[tm] || tm) : '已停用')}</span>`;
    return `<tr data-role="recur-row" data-id="${esc(r.id)}">
      <td class="remit-nw" data-label="每月">${esc(String(r.pay_day))} 號</td>
      <td data-label="單位">${esc(r.unit_name)}</td>
      <td class="remit-payee" data-label="對象">${esc(r.payee)}<div class="remit-sub">${esc(r.desc)}</div>
        <div class="remit-pnl-lines" data-role="pnl-lines"><div data-role="pnl-rule">${esc(r.pnl_rule || '')}</div>${r.this_month && r.this_month.text ? `<div data-role="month-text">${esc(r.this_month.text)}</div>` : ''}</div></td>
      <td data-label="科目">${esc(r.category_name)}</td>
      <td class="num" data-label="金額">${esc(ruleAmountText(r))}</td>
      <td class="remit-nw" data-label="期間">${esc(periodText(r))}</td>
      <td data-label="本月">${tmTag}</td>
      <td><div class="remit-acts">${acts.join('')}</div></td>
    </tr>`;
  }

  async function load() {
    const r = await ctx.api.call('remit', 'apvRecurList', {});
    if (!alive) return;
    if (!r || !r.ok) { el.innerHTML = `<div class="card" data-role="remit-error"><p class="text-muted">${esc(errText(r))}</p></div>`; return; }
    data = r.data;
    render();
  }

  async function onToggle(r) {
    const go = await ctx.ui.dialog({ title: r.active ? `停用「${r.desc}」？` : `重新啟用「${r.desc}」？`,
      body: domOf(`<p>${r.active ? '停用後下個月起不再自動排進匯款清單。這個月已排進來的那筆照舊；這個月也不付的話，請在那筆按「本月跳過」。' : '重新啟用後從這個月起每月自動排進匯款清單；停用期間的月份不會補排。'}</p>`),
      actions: [{ label: '取消', value: null, variant: 'secondary' }, { label: r.active ? '停用' : '重新啟用', value: 'ok', variant: r.active ? 'danger' : 'primary' }] });
    if (go !== 'ok' || !alive) return;
    ctx.ui.loading(true);
    let res;
    try { res = await ctx.api.call('remit', 'apvRecurToggle', { id: r.id, rev: r.rev, active: !r.active }); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!res || !res.ok) { ctx.ui.toast(errText(res), 'danger'); if (res && res.error === 'conflict') load(); return; }
    if (res.dryrun) { ctx.ui.toast('試跑模式，未真的寫入', 'info'); return; }
    ctx.ui.toast(r.active ? '已停用' : '已重新啟用', 'ok');
    load();
  }

  async function onLog(r) {
    const lines = (r.log || []).map((l) => `<li>${esc(ctx.fmt.datetime(l.at))}　${esc(l.actor_name)}　${esc(LOG_ZH[l.action] || l.action)}${l.note ? '：' + esc(l.note) : ''}</li>`).join('');
    await ctx.ui.dialog({ title: `${r.desc}　異動紀錄`, body: domOf(`<div class="stack"><p>${esc(r.unit_name)}　${esc(r.payee)}　每月 ${esc(String(r.pay_day))} 號　${esc(ruleAmountText(r))}${r.amount_mode === 'fixed' ? ' 元' : ''}</p>
      ${lines ? `<ul class="remit-log">${lines}</ul>` : '<p class="text-muted">沒有紀錄</p>'}<p class="field-hint">只列最近 5 筆。</p></div>`),
      actions: [{ label: '關閉', value: null, variant: 'primary' }] });
  }

  function onClick(e) {
    const t = e.target;
    if (!t || !t.closest || !data) return;
    const chip = t.closest('[data-tab]');
    if (chip) { tab = chip.getAttribute('data-tab'); render(); return; }
    const b = t.closest('[data-act]');
    if (!b) return;
    const a = b.getAttribute('data-act');
    if (a === 'add') { openRuleForm(ctx, data, null).then((ok) => { if (ok && alive) load(); }); return; }
    const r = (data.rules || []).find((x) => x.id === b.getAttribute('data-id'));
    if (!r) return;
    if (a === 'edit') openRuleForm(ctx, data, r).then((ok) => { if (ok && alive) load(); });
    else if (a === 'toggle') onToggle(r);
    else if (a === 'log') onLog(r);
    else if (a === 'skip') {
      openReasonAction(ctx, { id: r.this_month.id, rev: r.this_month.rev || 0, unit_name: r.unit_name, payee: r.payee, desc: `${Number(data.month.slice(5, 7))} 月${r.desc}` }, 'skip')
        .then((ok) => { if (ok && alive) load(); });
    }
  }
  el.addEventListener('click', onClick);
  el.innerHTML = '<div class="card"><p class="text-muted">讀取中…</p></div>';
  load();
  return () => { alive = false; el.removeEventListener('click', onClick); };
}

