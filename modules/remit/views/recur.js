/**
 * 例行款分頁（2026-12-08）：每月固定匯款（房租、月費…）設定一次，每月 1 號起自動排進匯款清單「待出帳」。
 * 使用中／已停用；可新增、編輯、本月跳過、停用／重新啟用。按鈕只給能設定該單位的人（admin、財務部主管、該單位會計）——後端每個動作也擋。
 * 2026-12-23 改外觀（只改畫面）：跟匯款清單同一種表格——點一列編輯，本月跳過、紀錄、停用／重新啟用收進每列的「⋯」，停用的整列灰；
 *   手機一筆一列，點進去（平台對話框當底部面板）才有動作。每個動作送的請求與確認步驟照舊。
 */
'use strict';

import { ruleAmountText, periodText, THIS_MONTH_TEXT, LOG_ZH, errText, brandRow } from '../lib.js';
import { menuHtml, trackMenus, isMobile, searchHtml, restoreSearch } from '../style.js';
import { openRuleForm, openReasonAction } from './extra-form.js';
import { domOf } from '../../approvals/widgets.js';

export function mountRecur(el, ctx) {
  const esc = ctx.fmt.esc;
  let alive = true;
  let data = null;
  let tab = 'active';
  let q = '';
  let stopMenus = null;

  /** 這一列的動作：改版前每顆按鈕出現的條件不變（編輯／停用／本月跳過只給 can_manage；紀錄人人有） */
  function actionsOf(r) {
    const items = [];
    if (r.can_manage) {
      items.push({ act: 'edit', text: '編輯' });
      if (r.active && r.this_month.state === 'pending') items.push({ act: 'skip', text: '本月跳過' });
    }
    items.push({ act: 'log', text: '紀錄' });
    if (r.can_manage) items.push({ act: 'toggle', text: r.active ? '停用' : '重新啟用', danger: r.active });
    return items;
  }
  const matchRule = (r) => {
    const kw = q.trim().toLowerCase();
    return !kw || [r.payee, r.desc, r.unit_name, r.category_name].some((x) => String(x || '').toLowerCase().indexOf(kw) !== -1);
  };

  function render() {
    const all = data.rules || [];
    const act = all.filter((r) => r.active);
    const rows = (tab === 'active' ? act : all.filter((r) => !r.active)).filter(matchRule);
    const chip = (id, label) => `<button type="button" class="rmx-segb" data-tab="${id}" aria-pressed="${tab === id}">${esc(label)}</button>`;
    el.innerHTML = `<div class="rmx-root" data-role="recur-root"><div class="rmx-bar">
        ${searchHtml(esc, 'recur-q', q, '找廠商、單位、說明')}
        <span class="rmx-seg">${chip('active', `使用中 ${act.length}`)}${chip('off', `已停用 ${all.length - act.length}`)}</span>
        <span class="rmx-sp"></span>
        ${data.can_add ? '<button type="button" class="btn btn-primary" data-act="add">＋ 新增例行款</button>' : ''}
      </div>
      <p class="rmx-hint">每月固定要付的款（房租、月費…）設定一次，每月 1 號起自動排進匯款清單「待出帳」，不用再送單。${data.can_add ? (data.can_all ? '' : '你可以設定自己負責的單位。') : '只有財務部主管、系統管理者或該單位的會計可以新增或修改。'}</p>
      ${rows.length ? `<div class="rmx-card"><div class="rmx-scroll"><table class="rmx-tbl" data-role="recur-table"><thead><tr><th>每月</th><th>收款對象</th><th>單位</th><th>科目</th><th class="num">金額</th><th>期間</th><th>本月（${esc(String(Number(data.month.slice(5, 7))))} 月）</th><th></th></tr></thead><tbody>
      ${rows.map(rowHtml).join('')}</tbody></table></div>
      <p class="rmx-note">${all.some((r) => r.can_manage) ? '點一列就能編輯；' : ''}「⋯」裡面是：${all.some((r) => r.can_manage) ? '編輯、本月跳過、' : ''}紀錄${all.some((r) => r.can_manage) ? '、停用／重新啟用' : ''}。</p></div>`
      : `<div class="rmx-card"><p class="rmx-empty" data-role="empty">${q.trim() ? '找不到符合的例行款。' : tab === 'active' ? '還沒有例行款。' + (data.can_add ? '按「新增例行款」設定第一筆。' : '') : '沒有已停用的例行款。'}</p></div>`}</div>`;
  }

  function rowHtml(r) {
    const items = actionsOf(r);
    const menu = menuHtml(esc, '更多動作', items.map((it) => ({ text: it.text, attrs: `data-act="${it.act}" data-id="${esc(r.id)}"`, danger: it.danger })));
    const tm = r.this_month.state;
    const tmTag = `<span class="tag ${tm === 'paid' ? 'tag-ok' : tm === 'pending' ? 'tag-info' : ''}">${esc(r.active || tm !== 'none' ? (THIS_MONTH_TEXT[tm] || tm) : '已停用')}</span>`;
    const msub = [r.desc, r.unit_name, `每月 ${r.pay_day} 號`].filter(Boolean).join('・');
    return `<tr data-role="recur-row" data-id="${esc(r.id)}" class="rmx-r is-click${r.active ? '' : ' is-off'}" tabindex="0">
      <td class="nw c-date" data-label="每月">${esc(String(r.pay_day))} 號</td>
      <td class="c-main remit-payee" data-label="對象"><div class="rmx-n1">${esc(r.payee)}${r.active ? '' : '<span class="rmx-pill">已停用</span>'}</div><div class="rmx-n2 rmx-dk">${esc(r.desc)}</div>
        <div class="rmx-n2 rmx-dk" data-role="pnl-lines"><div data-role="pnl-rule">${esc(r.pnl_rule || '')}</div>${r.this_month && r.this_month.text ? `<div data-role="month-text">${esc(r.this_month.text)}</div>` : ''}</div></td>
      <td class="c-unit" data-label="單位">${esc(r.unit_name)}</td>
      <td class="c-cat" data-label="科目">${esc(r.category_name)}</td>
      <td class="num c-amt" data-label="金額">${esc(ruleAmountText(r))}</td>
      <td class="nw c-per" data-label="期間">${esc(periodText(r))}</td>
      <td class="c-st" data-label="本月">${tmTag}</td>
      <td class="c-msub">${esc(msub)}</td>
      <td class="c-act"><div class="rmx-acts">${menu}</div></td>
    </tr>`;
  }

  async function load() {
    const r = await ctx.api.call('remit', 'apvRecurList', {});
    if (!alive) return;
    if (!r || !r.ok) { el.innerHTML = `<div class="rmx-root"><div class="rmx-card" data-role="remit-error"><p class="rmx-empty">${esc(errText(r))}</p></div></div>`; return; }
    data = Object.assign({}, r.data, { rules: (r.data.rules || []).map(brandRow) });   // 兩家光復帶品牌（只改顯示名稱）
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

  function runAct(a, r) {
    if (a === 'edit') openRuleForm(ctx, data, r).then((ok) => { if (ok && alive) load(); });
    else if (a === 'toggle') onToggle(r);
    else if (a === 'log') onLog(r);
    else if (a === 'skip') {
      openReasonAction(ctx, { id: r.this_month.id, rev: r.this_month.rev || 0, unit_name: r.unit_name, payee: r.payee, desc: `${Number(data.month.slice(5, 7))} 月${r.desc}` }, 'skip')
        .then((ok) => { if (ok && alive) load(); });
    }
  }

  /** 手機：點一列 → 底部面板（平台對話框）列出這筆例行款與所有動作 */
  async function openPanel(r) {
    const kv = (k, v) => `<div class="kv"><span>${esc(k)}</span><span>${v}</span></div>`;
    const box = domOf(`<div class="rmx-pn" data-role="recur-panel">
      <div class="big">${esc(ruleAmountText(r))}${r.amount_mode === 'fixed' ? ' 元' : ''}</div>
      ${kv('對象', esc(r.payee))}${kv('說明', esc(r.desc))}${kv('單位', esc(r.unit_name))}${kv('科目', esc(r.category_name))}${kv('每月', `${esc(String(r.pay_day))} 號`)}${kv('期間', esc(periodText(r)))}
      ${kv(`本月（${Number(data.month.slice(5, 7))} 月）`, esc(r.active || r.this_month.state !== 'none' ? (THIS_MONTH_TEXT[r.this_month.state] || r.this_month.state) : '已停用'))}${r.active ? '' : kv('狀態', '已停用')}</div>`);
    const actions = actionsOf(r).map((it, i) => ({ label: it.text, value: it.act, variant: i === 0 && it.act === 'edit' ? 'primary' : it.danger ? 'danger' : 'secondary' }));
    actions.push({ label: '關閉', value: null, variant: 'secondary' });
    const v = await ctx.ui.dialog({ title: r.desc || r.payee, body: box, actions });
    if (v && alive) runAct(v, r);
  }

  function onClick(e) {
    const t = e.target;
    if (!t || !t.closest || !data) return;
    const chip = t.closest('[data-tab]');
    if (chip) { tab = chip.getAttribute('data-tab'); render(); return; }
    const b = t.closest('[data-act]');
    if (!b) {
      // 點一列：電腦＝編輯（不能編輯的人＝看紀錄）；手機＝開面板。點在按鈕、選單、輸入框上不算
      if (t.closest('.rmx-dw, button, a, input, select, label')) return;
      const tr = t.closest('[data-role="recur-row"]');
      const row = tr && (data.rules || []).find((x) => x.id === tr.getAttribute('data-id'));
      if (!row) return;
      if (isMobile()) openPanel(row);
      else runAct(row.can_manage ? 'edit' : 'log', row);
      return;
    }
    const a = b.getAttribute('data-act');
    if (a === 'add') { openRuleForm(ctx, data, null).then((ok) => { if (ok && alive) load(); }); return; }
    const r = (data.rules || []).find((x) => x.id === b.getAttribute('data-id'));
    if (!r) return;
    runAct(a, r);
  }
  function onInput(e) {
    const t = e.target;
    if (!t || !t.getAttribute || t.getAttribute('data-role') !== 'q' || !data) return;
    q = t.value;
    const pos = t.selectionStart;
    render();
    restoreSearch(el, 'recur-q', pos);
  }
  function onKey(e) {
    if (e.key !== 'Enter' || !e.target || !e.target.matches || !e.target.matches('tr[data-role="recur-row"]')) return;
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
