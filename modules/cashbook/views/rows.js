/**
 * 收支明細（spec §7；2026-12-20 新外觀，docs 見 PR）：頁頂一排工具列（店別、月份、搜尋、全部／支出／收入）→ 摘要五格 →
 * 依日期分組的明細；點一列展開照片／登記資料／作廢鈕。
 * 作廢：已鎖定月份或已作廢的列不顯示作廢鈕；按下去填原因（1–200 字）→ adminVoid。
 * 只改畫面：讀寫的 API、送出的內容跟改版前一樣；唯一多的一個動作是「比上月」要再讀一次上月的 adminList（讀不到就不顯示那行小字）。
 */
'use strict';

import { getStores, settle, sel } from '../state.js';
import { summarize } from '../lib/matrix.js';
import { errText, safeUrl, monthNum } from '../lib/util.js';
import { prevMonth, filterRows, groupByDate, amountSign, voidCount, compareToPrev, docLabel } from '../lib/rows-view.js';
import { toolbarHtml, msgHtml, noticeHtml, NO_STORES } from './common.js';

export function mountRows(el, ctx) {
  const esc = ctx.fmt.esc;
  const money = ctx.fmt.money;
  let alive = true;
  let stores = [];
  let data = null;      // adminList 的回應
  let openId = null;
  let busy = false;
  let seq = 0;          // 避免舊的回應蓋掉新選的店月
  let query = '';       // 搜尋字（項目、科目；純前端篩選，換店月也保留）
  let kind = '';        // 分段：''＝全部、'支出'、'收入'
  let prev = null;      // 上月支出合計 { store, month, expense }；讀不到就維持 null（那行小字不顯示）

  /** 金額加美元符號式的 $ 前綴（原型的寫法）；負數把「−」放最前面。數字本體包在 <b data-k> 裡給測試讀 */
  function amountCell(n, k) {
    const neg = n < 0;
    return `<div class="cb-v${neg ? ' is-neg' : ''}">${neg ? '<span class="cb-sgn">−</span>' : ''}<span class="cb-cur">$</span><b data-k="${k}">${esc(money(Math.abs(n)))}</b></div>`;
  }

  function summaryHtml(rows) {
    const sum = summarize(rows);
    const locked = !!(data && data.locked);
    const m = monthNum(sel.month);
    const pm = prevMonth(sel.month);
    const cmp = prev && prev.store === sel.store && prev.month === pm ? compareToPrev(sum.expense, prev.expense) : null;
    const nv = voidCount(rows);
    return `<div class="cb-card cb-kpis" data-role="cb-sum">
      <div class="cb-kpi"><div class="cb-k"><span class="cb-mo">${esc(m)} 月</span>支出</div>${amountCell(sum.expense, 'expense')}
        <div class="cb-s" data-role="cb-cmp">${cmp ? `比 ${esc(monthNum(pm))} 月 ${esc(cmp.text)}` : ''}</div></div>
      <div class="cb-kpi"><div class="cb-k">收入</div>${amountCell(sum.income, 'income')}<div class="cb-s"></div></div>
      <div class="cb-kpi"><div class="cb-k">淨額</div>${amountCell(sum.net, 'net')}<div class="cb-s"></div></div>
      <div class="cb-kpi cb-desk"><div class="cb-k">筆數</div><div class="cb-v"><b data-k="count">${esc(sum.count)}</b></div>
        <div class="cb-s" data-role="cb-voidn">${nv ? `作廢 ${esc(nv)} 筆` : '沒有作廢'}</div></div>
      <div class="cb-kpi cb-desk"><div class="cb-k">月結</div>
        <div class="cb-v is-lock"><span class="cb-badge ${locked ? 'is-ok' : 'is-warn'}" data-role="cb-locked" data-locked="${locked ? '1' : '0'}">${locked ? '已鎖定' : '還沒鎖定'}</span></div>
        <div class="cb-s"><button type="button" class="cb-link" data-act="gotolock">去月結 ›</button></div></div>
    </div>`;
  }

  function detailHtml(r, locked) {
    const url = safeUrl(r.photo);
    const photo = url
      ? `<a href="${esc(url)}" target="_blank" rel="noopener"><img src="${esc(url)}" alt="收據照片" loading="lazy" class="thumb"></a>`
      : '<span class="text-muted">沒有收據照片</span>';
    const voided = r.status === '作廢';
    const info = [
      `收據編號 ${esc(r.seq)}　未稅 ${esc(money(r.net))}　稅額 ${esc(money(r.tax))}`,
      `登記時間 ${esc(r.createdAt || '')}　填表人 ${esc(r.author || '')}`,
      voided ? `作廢：${esc(r.voidReason || '')}（${esc(r.voidedBy || '')}　${esc(r.voidedAt || '')}）` : ''
    ].filter(Boolean).map((t) => `<div>${t}</div>`).join('');
    const btn = (!voided && !locked)
      ? `<button type="button" class="btn btn-danger" data-act="void" data-id="${esc(r.id)}">作廢這一筆</button>` : '';
    return `<tr class="cb-detail" data-role="cb-detail" data-id="${esc(r.id)}"><td colspan="5"><div class="stack">${photo}${info}${btn}</div></td></tr>`;
  }

  function rowHtml(r, locked) {
    const voided = r.status === '作廢';
    const vd = voided ? ' cb-vd' : '';
    const out = r.kind !== '收入';
    return `<tr data-role="cb-row" class="cb-r is-clickable${voided ? ' cb-void' : ''}" data-id="${esc(r.id)}">
        <td class="cb-subjc${vd}"><span class="cb-subj">${esc(r.subject)}</span></td>
        <td class="cb-name${vd}">${esc(r.name)}</td>
        <td class="cb-doc${vd}">${esc(docLabel(r))}</td>
        <td class="cb-amt ${out ? 'is-out' : 'is-in'}${vd}">${amountSign(r.kind)}${esc(money(Math.abs(Number(r.amount) || 0)))}</td>
        <td class="cb-st">${voided ? '<span class="cb-badge">已作廢</span>' : ''}</td></tr>`
      + (openId === String(r.id) ? detailHtml(r, locked) : '');
  }

  function tableHtml(rows) {
    const locked = !!data.locked;
    const shown = filterRows(rows, { q: query, kind });
    let body;
    if (!rows.length) body = '<tr class="cb-empty-row"><td colspan="5" class="cb-empty" data-role="cb-empty">這個月沒有任何收支紀錄</td></tr>';
    else if (!shown.length) body = '<tr class="cb-empty-row"><td colspan="5" class="cb-empty" data-role="cb-empty">沒有符合的紀錄</td></tr>';
    else {
      body = groupByDate(shown).map((g) => `<tr class="cb-day" data-role="cb-day" data-date="${esc(g.date)}"><td colspan="5">${esc(g.label)}</td></tr>`
        + g.rows.map((r) => rowHtml(r, locked)).join('')).join('');
    }
    const note = (query.trim() || kind) && shown.length
      ? `<p class="cb-note" data-role="cb-filter-note">符合 ${esc(shown.length)} 筆；上面的摘要仍是整個月的合計，不受搜尋影響</p>` : '';
    return `<div class="cb-card">${note}<div class="cb-scroll"><table class="cb-tbl" data-role="cb-table" data-store="${esc(sel.store)}" data-month="${esc(data.month || sel.month)}">
        <thead><tr><th class="cb-w-subj">科目</th><th>項目</th><th class="cb-w-doc">單據</th><th class="cb-w-amt cb-amt">金額</th><th class="cb-w-st"><span class="cb-sr">狀態</span></th></tr></thead>
        <tbody>${body}</tbody></table></div></div>`;
  }

  function bodyHtml() {
    if (!data) return '';
    const rows = Array.isArray(data.rows) ? data.rows : [];
    return summaryHtml(rows) + tableHtml(rows);
  }

  function draw(msg) {
    el.innerHTML = `<div class="cb-root">${toolbarHtml({ esc, stores, store: sel.store, month: sel.month, withSearch: true, query, withSeg: true, kind })}`
      + `${msgHtml(esc, msg)}<div data-role="cb-body">${bodyHtml()}</div></div>`;
  }

  /** 只重畫摘要＋明細（搜尋、分段、展開收合、上月讀回來時用；工具列不重畫，搜尋框才不會掉游標） */
  function drawBody() {
    const b = el.querySelector('[data-role="cb-body"]');
    if (b) b.innerHTML = bodyHtml();
  }

  async function load() {
    const mine = ++seq;
    if (!sel.store) { el.innerHTML = noticeHtml(esc, NO_STORES); return; }
    data = null;
    draw('讀取中…');
    let r;
    try { r = await ctx.api.call('cashbook', 'adminList', { store: sel.store, month: sel.month }); } catch (e) { r = null; }
    if (!alive || mine !== seq) return;
    if (!r || !r.ok) { draw(errText(r)); return; }
    data = r.data || {};
    draw('');
    loadPrev(mine);
  }

  /** 比上月：多讀一次同一家店上個月的 adminList（同一店同一月已經讀過就不再讀）；讀不到、格式不對就不顯示，不影響本月畫面 */
  async function loadPrev(mine) {
    const store = sel.store;
    const pm = prevMonth(sel.month);
    if (!pm || (prev && prev.store === store && prev.month === pm)) return;
    prev = null;
    let r;
    try { r = await ctx.api.call('cashbook', 'adminList', { store, month: pm }); } catch (e) { r = null; }
    if (!alive || mine !== seq) return;
    if (!r || !r.ok || !Array.isArray(r.data && r.data.rows)) return;
    prev = { store, month: pm, expense: summarize(r.data.rows).expense };
    drawBody();
  }

  async function askReason(r) {
    for (;;) {
      const ta = document.createElement('div');
      ta.innerHTML = `<p>${esc(r.date)}　${esc(r.subject)}・${esc(r.name)}　${esc(money(r.amount))} 元</p>
        <div class="field"><label class="field-label" for="cb-void-reason">作廢原因（必填，200 字內）</label>
        <textarea class="input" id="cb-void-reason" rows="3" maxlength="200" data-role="cb-void-reason"></textarea></div>`;
      const v = await ctx.ui.dialog({ title: '作廢這一筆？', body: ta, actions: [
        { label: '取消', value: null, variant: 'secondary' }, { label: '確定作廢', value: 'ok', variant: 'danger' }] });
      if (v !== 'ok') return null;
      const text = String(ta.querySelector('textarea').value || '').trim();
      if (text.length >= 1 && text.length <= 200) return text;
      ctx.ui.toast('請填作廢原因（1–200 字）', 'warn');
    }
  }

  async function doVoid(id) {
    if (busy || !data) return;
    const r = (data.rows || []).find((x) => String(x.id) === String(id));
    if (!r) return;
    const reason = await askReason(r);
    if (!alive || reason === null) return;
    busy = true;
    ctx.ui.loading(true);
    let res;
    try { res = await ctx.api.call('cashbook', 'adminVoid', { store: sel.store, id: r.id, reason }); } catch (e) { res = null; } finally { ctx.ui.loading(false); busy = false; }
    if (!alive) return;
    if (!res || !res.ok) { ctx.ui.toast(errText(res), 'danger'); await load(); return; }
    ctx.ui.toast(res.data && res.data.dryRun ? '試跑模式：未實際寫入' : '已作廢', 'ok');
    await load();
  }

  function onClick(e) {
    const t = e.target;
    if (!t || !t.closest) return;
    const v = t.closest('[data-act="void"]');
    if (v) { doVoid(v.getAttribute('data-id')); return; }
    if (t.closest('[data-act="gotolock"]')) { ctx.nav('lock', { store: sel.store, month: sel.month }); return; }
    const sg = t.closest('[data-role="cb-seg"]');
    if (sg) {
      kind = sg.getAttribute('data-kind') || '';
      el.querySelectorAll('[data-role="cb-seg"]').forEach((b) => {
        const on = (b.getAttribute('data-kind') || '') === kind;
        b.classList.toggle('is-on', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      drawBody();
      return;
    }
    if (t.closest('a')) return;
    const row = t.closest('[data-role="cb-row"]');
    if (row) {
      const id = row.getAttribute('data-id');
      openId = openId === id ? null : id;
      drawBody();
    }
  }
  function onInput(e) {
    const t = e.target;
    if (t && t.getAttribute && t.getAttribute('data-role') === 'cb-search') { query = t.value; drawBody(); }
  }
  function onChange(e) {
    const t = e.target;
    const role = t && t.getAttribute && t.getAttribute('data-role');
    if (role === 'cb-store') { sel.store = t.value; openId = null; load(); }
    else if (role === 'cb-month') { sel.month = t.value; openId = null; load(); }
  }

  el.addEventListener('click', onClick);
  el.addEventListener('change', onChange);
  el.addEventListener('input', onInput);
  (async () => {
    el.innerHTML = noticeHtml(esc, '讀取中…');
    const s = await getStores(ctx);
    if (!alive) return;
    if (!s.ok) { el.innerHTML = noticeHtml(esc, errText(s.raw), 'cb-error'); return; }
    stores = s.stores;
    settle(stores, ctx.params);
    load();
  })();
  return () => { alive = false; el.removeEventListener('click', onClick); el.removeEventListener('change', onChange); el.removeEventListener('input', onInput); };
}
