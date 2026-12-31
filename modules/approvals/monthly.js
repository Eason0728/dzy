/**
 * modules/approvals/monthly.js — 個人代墊「月底彙整清單」（2026-12-14；契約正本 docs/approvals/adv-matrix.md 第 3、4 節）
 * 每位送件人每月一張，列當月送出的每一筆個人代墊，請各單所需的主管再簽一次；不影響原單簽核、出帳、損益、匯款清單。
 * 入口放在既有分頁：「待我簽」（輪到我簽、找不到簽核人）與「我的單」（我送的、被退回要補說明重送）。
 * 前端不算錢：total／total_valid 都是後端給的。畫面不出現 adv_* 代碼（職稱一律用後端 label）。
 */
'use strict';

import { STATUS, money, errText, isConflict, stepWho, advStepLine, costText, unitLabel, refreshBadges } from './lib.js';
import { eventsHtml } from './cards.js';
import { send, reasonDialog } from './actions.js';

const STRIKE = 'text-decoration:line-through;opacity:.6';

export function monthText(m) {
  const x = /^(\d{4})-(\d{2})$/.exec(String(m || ''));
  return x ? `${x[1]} 年 ${Number(x[2])} 月` : String(m || '');
}

/** 清單現在卡在哪（白話） */
export function monthlyWhere(list) {
  const l = list || {};
  if (l.status === 'signing') {
    const s = (l.steps || [])[l.step];
    return s ? `卡在：${stepWho(s)}` : '簽核中';
  }
  if (l.status === 'rejected') return '已退回，等送件人補說明後重新送簽';
  if (l.status === 'exception') return '找不到合格的簽核人，等人資指派';
  if (l.status === 'done') return '各關都簽完了';
  if (l.status === 'voided') return '這張清單已作廢：裡面的單都不算數了，不用再簽';
  return '';
}

export function monthlyTag(status, esc) {
  const s = STATUS[status] || [status || '', ''];
  return `<span class="tag ${s[1]}">${esc(s[0])}</span>`;
}

/** 這張清單是哪個單位的：品牌＋單位，總部再加部門（單位名稱已含品牌或部門名就不重複）。不同品牌可能有同名的店，所以一定要帶品牌 */
export function listScope(sender) {
  const s = sender || {};
  const brand = s.brand_name || '';
  const unit = s.unit_name || '';
  const dept = s.dept_name || '';
  const parts = [];
  if (brand && unit.indexOf(brand) === -1) parts.push(brand);
  if (unit) parts.push(unit);
  if (dept && unit.indexOf(dept) === -1) parts.push(dept);
  return parts.join(' ');
}

/** 同一人同月有兩張以上（月中換過單位）：一句白話說明各張是哪個單位的；只有真的有兩張以上才有字。all＝同一個畫面上的所有清單 */
export function splitNote(list, all) {
  const l = list || {};
  const others = (Array.isArray(all) ? all : []).filter((x) => x && x.id !== l.id && x.month === l.month && x.sender && l.sender && x.sender.emp === l.sender.emp);
  if (!others.length) return '';
  const n = others.length + 1;
  const mine = listScope(l.sender);
  const rest = others.map((x) => listScope(x.sender)).filter(Boolean);
  return `這個月換過單位，所以分成${n === 2 ? '兩' : n}張。${mine ? `這張是「${mine}」時期送的` : '這張是其中一個單位送的'}${rest.length ? `，另${n === 2 ? '一張' : '外'}是「${rest.join('」「')}」` : ''}。`;
}

/** 列表上的一張清單卡片。actions 依 list.can（後端算好）；scope＝sign 時不放「重新送簽」；all＝同一畫面的所有清單（找同月另一張用） */
export function monthlyCardHtml(list, scope, esc, all) {
  const l = list || {};
  const can = l.can || {};
  const unitText = listScope(l.sender);
  const who = l.sender && l.sender.name ? l.sender.name : '';
  const where = monthlyWhere(l);
  const split = splitNote(l, all);
  const rej = l.status === 'rejected' && l.reject_note && l.reject_note.note
    ? `<p class="field-hint" data-role="monthly-reject">退回原因：${esc(l.reject_note.note)}${l.reject_note.by ? `（${esc(l.reject_note.by)}）` : ''}</p>` : '';
  const btns = [];
  if (can.decide && l.status === 'signing') {
    btns.push('<button type="button" class="btn btn-primary" data-mact="approve">核准</button>');
    btns.push('<button type="button" class="btn btn-danger" data-mact="reject">退回</button>');
  }
  if (can.resend && l.status === 'rejected' && scope !== 'sign') btns.push('<button type="button" class="btn btn-primary" data-mact="resend">補說明重新送簽</button>');
  return `
  <div class="card stack" data-role="apv-monthly-card" data-id="${esc(l.id)}" data-status="${esc(l.status)}">
    <div class="card-row row-wrap">
      <div class="card-title" data-role="monthly-title">${esc(monthText(l.month))}　個人代墊月底彙整${unitText ? `（${esc(unitText)}）` : ''}</div>
      <div class="btn-row">${monthlyTag(l.status, esc)}</div>
    </div>
    ${split ? `<p class="field-hint" data-role="monthly-split">${esc(split)}</p>` : ''}
    <p class="text-muted">${esc(who)}｜共 ${esc(l.count)} 筆｜合計 NT$ ${esc(money(l.total))}｜${esc(l.id)}</p>
    ${where ? `<p>${esc(where)}</p>` : ''}
    ${rej}
    <div data-role="detail"></div>
    <div class="btn-row">
      <button type="button" class="btn btn-secondary" data-mact="view">展開明細</button>
      ${btns.join('')}
    </div>
  </div>`;
}

/** 2026-12-22 清單改版：月底彙整清單也是「一列一張」，跟一般單據排在同一個清單卡裡（列的欄位＝改版前卡片上的每一項） */
export function monthlyRowHtml(list, scope, esc, all, sel) {
  const l = list || {};
  const unitText = listScope(l.sender);
  const who = l.sender && l.sender.name ? l.sender.name : '';
  const where = monthlyWhere(l);
  const split = splitNote(l, all);
  const rej = l.status === 'rejected' && l.reject_note && l.reject_note.note
    ? `<span class="apl-note" data-role="monthly-reject">退回原因：${esc(l.reject_note.note)}${l.reject_note.by ? `（${esc(l.reject_note.by)}）` : ''}</span>` : '';
  return `<div class="apl-r apl-mrow${sel ? ' is-sel' : ''}" role="button" tabindex="0" data-role="apv-monthly-card" data-id="${esc(l.id)}" data-key="m:${esc(l.id)}" data-status="${esc(l.status)}">
    <span class="apl-c-ty"><span class="apl-ty apl-ty-b">月底彙整</span></span>
    <span class="apl-c-main"><b class="apl-reason" data-role="monthly-title">${esc(monthText(l.month))}　個人代墊月底彙整${unitText ? `（${esc(unitText)}）` : ''}</b>
      <span class="apl-sub">${esc(who)}｜共 ${esc(l.count)} 筆｜${esc(l.id)}</span>
      ${where ? `<span class="apl-sub">${esc(where)}</span>` : ''}
      ${split ? `<span class="apl-sub" data-role="monthly-split">${esc(split)}</span>` : ''}${rej}
      <span class="apl-tags">${monthlyTag(l.status, esc)}</span></span>
    <span class="apl-c-amt">${esc(money(l.total))}</span>
    <span class="apl-c-time"></span>
  </div>`;
}

/** 右邊面板：標題（金額最大）、送件資料、明細（apvAdvMonthlyGet 回來後才有）、底部固定動作（data-mact） */
export function monthlyPanelHtml(list, data, scope, esc, fmt, all) {
  const l = list || {};
  const can = l.can || {};
  const unitText = listScope(l.sender);
  const where = monthlyWhere(l);
  const split = splitNote(l, all);
  const btns = [];
  if (can.decide && l.status === 'signing') {
    btns.push('<button type="button" class="btn btn-secondary apl-b-danger" data-mact="reject">退回</button>');
    btns.push('<button type="button" class="btn btn-primary apl-b-main" data-mact="approve">核准</button>');
  }
  if (can.resend && l.status === 'rejected' && scope !== 'sign') btns.push('<button type="button" class="btn btn-primary apl-b-main" data-mact="resend">補說明重新送簽</button>');
  const kv = (k, v) => `<div class="apl-kv"><dt>${k}</dt><dd>${v}</dd></div>`;
  return `<div class="apl-ph"><button type="button" class="apl-back" data-role="panel-close" aria-label="關閉明細">‹ 返回</button>
      <button type="button" class="apl-x" data-role="panel-close" aria-label="關閉明細">✕</button>
      <div class="apl-pm"><span>${esc(l.id)}・月底彙整</span></div>
      <div class="apl-big" data-role="panel-amount">${esc(money(l.total))} 元</div>
      <div class="apl-pn" data-role="panel-reason">${esc(monthText(l.month))}　個人代墊月底彙整${unitText ? `（${esc(unitText)}）` : ''}</div>
      <div class="apl-ptags">${monthlyTag(l.status, esc)}</div></div>
    <div class="apl-pscroll">
      ${l.status === 'rejected' && l.reject_note && l.reject_note.note ? `<p class="apl-note apl-note-box" data-role="monthly-reject">退回原因：${esc(l.reject_note.note)}${l.reject_note.by ? `（${esc(l.reject_note.by)}）` : ''}</p>` : ''}
      <dl class="apl-dl">${kv('送件人', esc(l.sender && l.sender.name ? l.sender.name : '—'))}${unitText ? kv('單位', esc(unitText)) : ''}${kv('筆數', `共 ${esc(l.count)} 筆`)}${where ? kv('現在', esc(where)) : ''}</dl>
      ${split ? `<p class="field-hint" style="padding:0 20px" data-role="monthly-split-note">${esc(split)}</p>` : ''}
      ${data ? monthlyDetailHtml(data, esc, fmt) : '<p class="text-muted apl-loading" data-role="detail-loading">讀取中…</p>'}
    </div>
    ${btns.length ? `<div class="apl-foot" data-role="apv-foot">${btns.join('')}</div>` : ''}`;
}

function itemHtml(it, esc) {
  const valid = it.valid !== false;
  // 原單已重新送出（有更新的版次）：後端只給 superseded，不給新版內容（now 是 null）；moved_to 也只在讀者看得到那張清單時才有。舊資料只有 moved_to 時也當成已改列
  const sup = it.superseded === true || (it.superseded === undefined && !!it.moved_to);
  const notes = [];
  if (it.carry) notes.push('上個月底最後送出，改列本月');
  if (it.prev_list) notes.push(`退回後再送，之前列在 ${esc(it.prev_list)}`);
  if (!valid) {
    if (sup) notes.push(it.moved_to ? `已改列到 ${esc(it.moved_to)}，這張清單不計入` : '已重新送出，這一筆不計入');
    else {
      const st = it.now && it.now.status ? (STATUS[it.now.status] || [it.now.status])[0] : '';
      notes.push(`目前單據${st ? `「${esc(st)}」` : '已不算數'}，不計入合計`);
    }
  }
  const need = (it.need || []).map((n) => n && (n.label || '')).filter(Boolean);
  if (need.length) notes.push(`這筆需要：${esc(need.join('、'))}`);
  const st = (STATUS[it.status] || [it.status || ''])[0];
  const strike = valid ? '' : ` style="${STRIKE}"`;
  // 第一列：左邊日期＋單號（單號另起一行），右邊金額固定靠右不換行；每一筆排法一致，375 寬也不會把金額擠到下一行
  return `<div class="stack" data-role="monthly-item" data-valid="${valid ? '1' : '0'}" data-state="${valid ? 'ok' : sup ? 'superseded' : 'void'}" style="padding:8px 0;border-bottom:1px solid var(--line)">
    <div data-role="monthly-item-head" style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px">
      <div style="min-width:0;flex:1 1 auto"><div${strike}>${esc(it.date || '')}</div><div class="text-muted" style="font-size:.85em;overflow-wrap:anywhere">${esc(it.form_id)}</div></div>
      <strong data-role="monthly-item-amount" style="flex:none;white-space:nowrap${valid ? '' : ';text-decoration:line-through;opacity:.6'}">NT$ ${esc(money(it.amount))}</strong>
    </div>
    <div${strike}>${esc(it.desc || '')}${st ? `<span class="text-muted">（${esc(st)}）</span>` : ''}</div>${it.cost_unit ? `<div class="field-hint" data-role="cost-unit">${esc(costText(it.cost_unit))}</div>` : ''}
    ${notes.map((n) => `<div class="field-hint">${n}</div>`).join('')}
  </div>`;
}

/** 依歸屬單位小計（後端只在有人替別的單位代墊時給 by_unit）；沒有就什麼都不加 */
function byUnitHtml(byUnit, esc) {
  if (!Array.isArray(byUnit) || !byUnit.length) return '';
  return `<div data-role="monthly-by-unit"><div class="field-hint">依費用歸屬單位小計</div>${byUnit.map((g) => `<p data-role="monthly-unit-total">${esc(unitLabel(g))}：${esc(g.count)} 筆，NT$ ${esc(money(g.total))}</p>`).join('')}</div>`;
}

/** 展開後的明細（apvAdvMonthlyGet 回來的 {list}） */
export function monthlyDetailHtml(data, esc, fmt) {
  const l = (data && data.list) || {};
  const items = Array.isArray(l.items) ? l.items : [];
  const steps = (l.steps || []).map((s, i) => {
    const x = advStepLine(s, i === l.step && l.status === 'signing', false, { status: l.status, events: l.events, by: l.reject_note && l.reject_note.by });
    return `<li>${esc(x.mark)} ${esc(x.text)}${x.warn ? `<span class="field-hint">　${esc(x.warn)}</span>` : ''}</li>`;
  }).join('');
  const frozen = typeof l.total === 'number' ? l.total : 0;
  const valid = typeof l.total_valid === 'number' ? l.total_valid : frozen;
  const cnt = typeof l.count === 'number' ? l.count : items.filter((it) => it.valid !== false).length;
  const extra = items.length > cnt ? `（另有 ${items.length - cnt} 筆已改列或不算數，只留著看）` : '';
  const totalLine = valid === frozen
    ? `<p data-role="monthly-total">共 ${esc(cnt)} 筆，合計 NT$ ${esc(money(frozen))}${esc(extra)}</p>`
    : `<p data-role="monthly-total">共 ${esc(cnt)} 筆，合計 NT$ ${esc(money(frozen))}（清單產生時）；目前仍計入 NT$ ${esc(money(valid))}${esc(extra)}</p>`;
  return `<div class="stack" data-role="monthly-detail-body">
    <p class="field-hint">這張清單把 ${esc(monthText(l.month))} 送出的個人代墊彙整在一起，請每一筆需要的主管再簽一次；不影響各單原本的簽核、匯款與損益。${l.rev > 1 ? `（第 ${esc(l.rev)} 版）` : ''}</p>
    <div>${items.map((it) => itemHtml(it, esc)).join('') || '<p class="text-muted">沒有明細</p>'}</div>
    ${totalLine}${byUnitHtml(l.by_unit, esc)}
    ${steps ? `<div class="field-hint">簽核路線</div><ul>${steps}</ul>` : ''}
    ${eventsHtml(l.events, esc, fmt)}
  </div>`;
}

/**
 * 把清單區塊掛進 slot。回 {set(lists, on), fetch(), unmount()}。
 * cfg: { title, hint, scope:'sign'|'mine', showEmptyOn?:boolean（有開但目前沒有清單時給一行說明）, onChanged?: ()=>void }
 */
export function mountMonthly(slot, ctx, cfg) {
  const esc = ctx.fmt.esc;
  const host = cfg.host || null;   // 有 host＝掛在新版清單裡（一列一張、點列開右邊面板）；沒有＝舊的卡片寫法（單元測試與獨立使用）
  let alive = true;
  let lists = [];
  let on = false;
  let sel = '';
  let busy = false;
  const byId = () => new Map(lists.map((l) => [l.id, l]));

  function drawRows() {
    if (!lists.length) {
      slot.innerHTML = cfg.showEmptyOn && on ? '<div class="apl-none" data-role="apv-monthly-empty">目前沒有月底代墊彙整清單。每月底系統會把你當月送出的個人代墊彙整成一張，請主管再簽一次。</div>' : '';
    } else {
      slot.innerHTML = `<div class="apl-sec" data-role="apv-monthly-head">${esc(cfg.title)}（${lists.length}）</div>${lists.map((l) => monthlyRowHtml(l, cfg.scope, esc, lists, sel === l.id)).join('')}`;
    }
    host.setExtra(lists.length, busy);
  }

  function draw() {
    if (!alive) return;
    if (host) { drawRows(); return; }
    if (!lists.length) {
      slot.innerHTML = cfg.showEmptyOn && on
        ? `<div class="card" data-role="apv-monthly-empty"><div class="card-title">${esc(cfg.title)}</div><p class="text-muted">目前沒有清單。每月底系統會把你當月送出的個人代墊彙整成一張，請主管再簽一次。</p></div>`
        : '';
      return;
    }
    slot.innerHTML = `<div class="card stack" data-role="apv-monthly-head"><div class="card-title">${esc(cfg.title)}（${lists.length}）</div>
      ${cfg.hint ? `<p class="text-muted">${esc(cfg.hint)}</p>` : ''}</div>${lists.map((l) => monthlyCardHtml(l, cfg.scope, esc, lists)).join('')}`;
  }

  async function view(card, list) {
    const box = card.querySelector('[data-role="detail"]');
    if (box.innerHTML) { box.innerHTML = ''; return; }
    box.innerHTML = '<p class="text-muted">讀取中…</p>';
    ctx.ui.loading(true);
    let r;
    try { r = await ctx.api.call('approvals', 'apvAdvMonthlyGet', { id: list.id }); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!r || !r.ok || !r.data) { box.innerHTML = ''; ctx.ui.toast(errText(r), 'danger'); return; }
    box.innerHTML = monthlyDetailHtml(r.data, esc, ctx.fmt);
  }

  /** 新版：點一列在右邊面板讀明細（讀的 action、payload 與舊的「展開明細」相同：apvAdvMonthlyGet {id}） */
  function openPanel(list) {
    sel = list.id;
    host.open(`m:${list.id}`, {
      onClick: onPanelClick,
      render: async (box, current) => {
        box.setAttribute('data-id', list.id);
        box.innerHTML = monthlyPanelHtml(list, null, cfg.scope, esc, ctx.fmt, lists);
        let r;
        try { r = await ctx.api.call('approvals', 'apvAdvMonthlyGet', { id: list.id }); } catch (e) { r = null; }
        if (!alive || !current()) return;
        if (!r || !r.ok || !r.data) {
          const ld = box.querySelector('[data-role="detail-loading"]');
          if (ld) ld.textContent = '讀不到明細';
          ctx.ui.toast(errText(r), 'danger');
          return;
        }
        box.innerHTML = monthlyPanelHtml(list, r.data, cfg.scope, esc, ctx.fmt, lists);
      }
    });
    slot.querySelectorAll('[data-key]').forEach((n) => n.classList.toggle('is-sel', n.getAttribute('data-key') === `m:${list.id}`));
  }

  async function onPanelClick(e) {
    const btn = e.target.closest('[data-mact]');
    if (!btn) return;
    const list = byId().get(btn.closest('[data-id]') ? btn.closest('[data-id]').getAttribute('data-id') : '');
    if (!list || btn.disabled) return;
    btn.disabled = true;
    try {
      const changed = await act(list, btn.getAttribute('data-mact'));
      if (changed) {
        if (alive) { host.close(); sel = ''; }
        await afterChange();
      }
    } finally { btn.disabled = false; }
  }

  /** 動作有改到資料後：清單重讀先送出去，再請殼重算待簽數字（同 list-view 的 doAct） */
  async function afterChange() {
    const again = alive && cfg.onChanged ? cfg.onChanged() : null;
    refreshBadges(ctx);
    await again;
  }

  async function act(list, a) {
    let r = null;
    if (a === 'approve') {
      if (!(await ctx.ui.confirm(`核准 ${monthText(list.month)} 的月底代墊彙整（共 ${list.count} 筆、NT$ ${money(list.total)}）？`))) return false;
      r = await send(ctx, 'apvAdvMonthlyDecide', { id: list.id, rev: list.rev, step: list.step, decision: 'approve' }, '已核准');
    } else if (a === 'reject') {
      const note = await reasonDialog(ctx, `退回月底代墊彙整 ${monthText(list.month)}`, '退回原因（必填，送件人會看到）', '退回', 'danger', true);
      if (note === null) return false;
      r = await send(ctx, 'apvAdvMonthlyDecide', { id: list.id, rev: list.rev, step: list.step, decision: 'reject', note }, '已退回');
    } else if (a === 'resend') {
      const note = await reasonDialog(ctx, `重新送簽 ${monthText(list.month)} 的月底代墊彙整`, '補充說明（必填，簽核人會看到；例如已請人資作廢重複的單）', '重新送簽', 'primary', true);
      if (note === null) return false;
      r = await send(ctx, 'apvAdvMonthlyResend', { id: list.id, rev: list.rev, note }, '已重新送簽');
    }
    return !!r && (r.ok || r.conflict);
  }

  async function onClick(e) {
    const t = e.target;
    if (!t || !t.closest) return;
    if (host) {
      const row = t.closest('[data-role="apv-monthly-card"]');
      const list = row ? byId().get(row.getAttribute('data-id')) : null;
      if (list) openPanel(list);
      return;
    }
    const btn = t.closest('[data-mact]');
    if (!btn) return;
    const card = btn.closest('[data-role="apv-monthly-card"]');
    if (!card) return;
    const list = byId().get(card.getAttribute('data-id'));
    if (!list) return;
    const a = btn.getAttribute('data-mact');
    if (a === 'view') { await view(card, list); return; }
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      const changed = await act(list, a);
      if (changed) await afterChange();
    } finally { btn.disabled = false; }
  }
  slot.addEventListener('click', onClick);

  return {
    set(ls, o) { lists = Array.isArray(ls) ? ls : []; on = !!o; draw(); },
    /** 「我的單」用：自己讀 apvAdvMonthlyList（讀不到＝當成沒有，不擋原本的畫面） */
    async fetch() {
      let r = null;
      if (host) { busy = true; host.busy(true); }
      try { r = await ctx.api.call('approvals', 'apvAdvMonthlyList', {}); } catch (e) { r = null; }
      busy = false;
      if (!alive) return;
      if (!r || !r.ok || !r.data) { lists = []; on = false; draw(); return; }
      lists = Array.isArray(r.data.lists) ? r.data.lists : [];
      on = r.data.on === true;
      draw();
    },
    unmount() { alive = false; slot.removeEventListener('click', onClick); }
  };
}
