/**
 * 匯款清單「薪資」分頁（2026-12-09，主管定案做法 C；docs/remit-salary/progress.md）
 * 依門市分組列出「已鎖定」月份每位同仁的實付（一人一筆；兩店有薪就兩筆），會計匯完標記已匯款。
 *   - 名單、金額、遮好的帳號：薪資後端 payroll_net_list（經 Mac mini 代轉，平台強制帶負責門市範圍）
 *   - 已匯款標記：平台 apvSalaryPaidList／Mark／Unmark（RemitSalary.gs；不推損益）
 *   - 沒鎖定的店只顯示一行狀態；實付 0 不列（後端已濾）；負數標紅、不能標記
 *   - 標記時存下當下金額；之後解鎖重算金額不同 → 紅字「金額已變動」（不擋解鎖）
 *   - 帳號預設遮中段；「看帳號全碼」一家店一次、每次在薪資後端留操作紀錄；匯出 CSV 一律只有遮中段的帳號
 * 權限：要 platform.remit＋薪資門市（payroll.store@X；admin／財務部＝全部），少一個後端就擋，這裡顯示原因。
 * 2026-12-23：只有頂部工具列（月份、匯出）換成新樣式；下面的表格、動作、看帳號全碼、CSV 一律照舊。
 */
'use strict';

import { money, taipeiToday, monthsBack, monthLabel, checkPaidDate } from '../lib.js';
import { prevMonth, STORE_STATUS_TEXT, mergeSalary, markable, markItems, salaryCsv, stateText, salaryErrText } from '../salary-lib.js';
import { domOf } from '../../approvals/widgets.js';

export function mountSalary(el, ctx) {
  const esc = ctx.fmt.esc;
  let alive = true;
  const p = ctx.params || {};
  const today = taipeiToday();
  let ym = /^\d{4}-\d{2}$/.test(p.ym || '') ? p.ym : prevMonth(today);
  let groups = null;
  let seq = 0;
  const revealed = {};   // store → { emp_id: 全碼 }（只放畫面上，不進匯出、換月份就清掉）
  const picked = {};     // 'store|emp_id' → true（勾選要標記的）

  function toolbar() {
    const months = monthsBack(today.slice(0, 7), 13).map((m) => `<option value="${m}"${m === ym ? ' selected' : ''}>${esc(monthLabel(m))}</option>`).join('');
    return `<div class="rmx-root rmx-top" data-role="salary-top">
      <div class="rmx-bar">
        <span class="rmx-mo"><label class="rmx-lbl" for="salary-ym">薪資月份</label><span class="rmx-selw"><select class="rmx-sel" id="salary-ym" data-role="ym">${months}</select></span></span>
        <span class="rmx-sp"></span>
        <button type="button" class="btn btn-secondary" data-act="export">匯出（Excel 可開，帳號遮中段）</button>
      </div>
      <p class="rmx-hint">只列已鎖定的門市；實付 0 不列；負數標紅、不能標記。標記後薪資若解鎖重算、金額不同，會標紅「金額已變動」。這裡標記不會推進損益。</p>
    </div>`;
  }

  function acctHtml(g, r) {
    if (r.gone) return '';
    if (r.bank_bad) return '<span class="tag tag-danger">帳戶資料對不準（同店同工號兩列），請到薪資員工設定整理</span>';
    if (!r.bank) return '<span class="tag tag-danger">還沒設定帳戶</span>';
    const full = revealed[g.store] && revealed[g.store][r.emp_id];
    const head = [r.bank.bank_code, r.bank.bank_name, r.bank.branch].filter(Boolean).join(' ');
    return [esc(head), r.bank.acct_name ? `戶名 ${esc(r.bank.acct_name)}` : '', `<span class="remit-no" data-role="acct">${esc(full || r.bank.acct_mask)}</span>`].filter(Boolean).join('<br>');
  }

  function rowHtml(g, r) {
    const key = `${r.store}|${r.emp_id}`;
    const kind = `${r.is_full_time ? '正職' : '計時'}${r.left ? '・<span class="remit-due">本月離職</span>' : ''}`;
    const net = r.gone ? '—' : (r.state === 'bad' ? '<span class="remit-due">讀不到</span>' : (r.net < 0 ? `<span class="remit-due" data-role="neg">${esc(money(r.net))}</span>` : esc(money(r.net))));
    const bonusTitle = (r.bonus_items || []).map((b) => `${b.label} ${money(b.amount)}`).join('、');
    const bonus = r.gone || !r.bonus ? '—' : `<span title="${esc(bonusTitle)}">${esc(money(r.bonus))}</span>`;
    let status;
    if (r.state === 'paid') {
      status = `<span class="tag tag-ok">已匯款 ${esc(r.mark.paid_date || '')}</span>`
        + (r.mark.by_name ? `<div class="remit-sub">${esc(r.mark.by_name)}</div>` : '')
        + (r.changed ? `<div class="remit-due" data-role="changed">金額已變動${r.gone ? '（這個月已不在名單）' : ''}：標記時 ${esc(money(r.mark.amount))} 元${r.gone ? '' : `，現在 ${esc(money(r.net))} 元`}</div>` : '');
    } else status = `<span class="tag ${r.state === 'pending' ? 'tag-warn' : 'tag-danger'}">${esc(stateText(r))}</span>`;
    const box = markable(r) ? `<input type="checkbox" data-role="pick" data-key="${esc(key)}"${picked[key] ? ' checked' : ''} aria-label="勾選 ${esc(r.name)}">` : '';
    const act = r.state === 'paid' ? `<button type="button" class="btn btn-secondary" data-act="unmark" data-key="${esc(key)}">取消已匯款</button>` : '';
    return `<tr data-role="salary-row" data-key="${esc(key)}" data-state="${esc(r.state)}">
      <td>${box}</td>
      <td class="remit-nw" data-label="員工編號">${esc(r.emp_id)}</td>
      <td class="remit-payee" data-label="姓名">${esc(r.name)}<div class="remit-sub">${kind}</div></td>
      <td class="num" data-label="實付" data-role="net">${net}</td>
      <td class="num" data-label="其中獎金">${bonus}</td>
      <td class="remit-bank" data-label="帳戶">${acctHtml(g, r)}</td>
      <td data-label="狀態">${status}</td>
      <td><div class="remit-acts">${act}</div></td>
    </tr>`;
  }

  function groupHtml(g) {
    if (g.status !== 'final') {
      return `<div class="card" data-role="salary-store" data-store="${esc(g.store)}" data-status="${esc(g.status)}"><b>${esc(g.name)}</b>
        <p class="text-muted">${esc(STORE_STATUS_TEXT[g.status] || '還沒鎖定')}${g.marked ? `（這個月已有 ${g.marked} 筆標記匯款，鎖定後會再比對金額）` : ''}</p></div>`;
    }
    const sum = `${g.people} 人，合計 ${money(g.total)} 元；待匯款 ${g.pending} 人 ${money(g.pending_total)} 元${g.changed ? `；<span class="remit-due">${g.changed} 筆金額已變動</span>` : ''}`;
    const hasBank = g.rows.some((r) => r.bank && !r.gone);
    const body = g.rows.length
      ? `<div class="table-wrap"><table class="table remit-table"><thead><tr><th><input type="checkbox" data-role="pick-all" data-store="${esc(g.store)}" aria-label="全選 ${esc(g.name)}"></th><th>員工編號</th><th>姓名</th><th class="num">實付</th><th class="num">其中獎金</th><th>銀行帳戶</th><th>狀態</th><th></th></tr></thead>
         <tbody>${g.rows.map((r) => rowHtml(g, r)).join('')}</tbody></table></div>`
      : '<p class="text-muted">這個月沒有要匯的同仁。</p>';
    return `<div class="card stack" data-role="salary-store" data-store="${esc(g.store)}" data-status="final">
      <div class="remit-bar"><b>${esc(g.name)}</b><span class="remit-sum">${sum}</span></div>
      <div class="remit-bar">
        <button type="button" class="btn btn-primary" data-act="mark" data-store="${esc(g.store)}">勾選的標記已匯款</button>
        ${hasBank && !revealed[g.store] ? `<button type="button" class="btn btn-secondary" data-act="reveal" data-store="${esc(g.store)}">看帳號全碼</button>` : ''}
      </div>${body}</div>`;
  }

  function render() {
    if (!groups) return;
    const list = groups.length ? groups.map(groupHtml).join('') : '<div class="card"><p class="text-muted" data-role="empty">你負責的門市這個月沒有薪資資料。</p></div>';
    el.innerHTML = toolbar() + list;
  }

  async function load() {
    const my = ++seq;
    el.innerHTML = toolbar() + '<div class="card"><p class="text-muted">讀取中…</p></div>';
    const [net, marks] = await Promise.all([
      ctx.api.call('payroll', 'payroll_net_list', { ym }),
      ctx.api.call('remit', 'apvSalaryPaidList', { ym })
    ]);
    if (!alive || my !== seq) return;
    const bad = (!net || !net.ok) ? net : ((!marks || !marks.ok) ? marks : null);
    if (bad !== null) { el.innerHTML = toolbar() + `<div class="card" data-role="salary-error"><p class="text-muted">${esc(salaryErrText(bad))}</p></div>`; return; }
    groups = mergeSalary(net.data, (marks.data && marks.data.rows) || []);
    render();
  }

  const findGroup = (store) => (groups || []).find((g) => g.store === store);
  const findRow = (key) => { for (const g of groups || []) { const r = g.rows.find((x) => `${x.store}|${x.emp_id}` === key); if (r) return r; } return null; };

  async function onMark(store) {
    const g = findGroup(store);
    if (!g) return;
    const rows = g.rows.filter((r) => picked[`${r.store}|${r.emp_id}`] && markable(r));
    if (!rows.length) { ctx.ui.toast('請先勾選要標記的同仁', 'warn'); return; }
    const items = markItems(rows);
    const total = items.reduce((t, x) => t + x.amount, 0);
    const noBank = rows.filter((r) => !r.bank).length;
    const box = domOf(`<div class="stack">
      <p>${esc(g.name)}　${esc(monthLabel(ym))}薪資　${items.length} 人，合計 NT$ ${esc(money(total))}</p>
      ${noBank ? `<p class="remit-due">其中 ${noBank} 人還沒設定帳戶（照樣可以標記，例如領現金）。</p>` : ''}
      <div class="field"><label class="field-label" for="salary-pd">匯款日</label><input class="input" id="salary-pd" type="date" max="${today}" value="${today}"></div>
      <div class="field"><label class="field-label" for="salary-note">備註（選填）</label><input class="input" id="salary-note" maxlength="200"></div></div>`);
    const v = await ctx.ui.dialog({ title: '標記已匯款', body: box, actions: [{ label: '取消', value: null, variant: 'secondary' }, { label: '確定已匯款', value: 'ok', variant: 'primary' }] });
    if (v !== 'ok' || !alive) return;
    const pd = box.querySelector('#salary-pd').value;
    const badDate = checkPaidDate(pd, today);
    if (badDate) { ctx.ui.toast(badDate, 'warn'); return; }
    ctx.ui.loading(true);
    let res;
    try { res = await ctx.api.call('remit', 'apvSalaryPaidMark', { ym, paid_date: pd, note: box.querySelector('#salary-note').value.trim(), items }); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!res || !res.ok) { ctx.ui.toast(salaryErrText(res), 'danger'); if (res && res.error === 'conflict') load(); return; }
    if (res.dryrun) { ctx.ui.toast('試跑模式，未真的寫入', 'info'); return; }
    rows.forEach((r) => { delete picked[`${r.store}|${r.emp_id}`]; });
    ctx.ui.toast(`已標記 ${items.length} 人匯款`, 'ok');
    load();
  }

  async function onUnmark(key) {
    const r = findRow(key);
    if (!r || !r.mark) return;
    const box = domOf(`<div class="stack"><p>${esc(r.name)}（${esc(r.emp_id)}）　標記時 NT$ ${esc(money(r.mark.amount))}　匯款日 ${esc(r.mark.paid_date || '')}</p>
      <div class="field"><label class="field-label" for="salary-reason">原因（必填）</label><input class="input" id="salary-reason" maxlength="200"></div></div>`);
    const v = await ctx.ui.dialog({ title: '取消已匯款？', body: box, actions: [{ label: '不要', value: null, variant: 'secondary' }, { label: '確定取消', value: 'ok', variant: 'danger' }] });
    if (v !== 'ok' || !alive) return;
    const reason = box.querySelector('#salary-reason').value.trim();
    if (!reason) { ctx.ui.toast('請寫取消的原因', 'warn'); return; }
    ctx.ui.loading(true);
    let res;
    try { res = await ctx.api.call('remit', 'apvSalaryPaidUnmark', { ym, store: r.store, emp_id: r.emp_id, reason }); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!res || !res.ok) { ctx.ui.toast(salaryErrText(res), 'danger'); if (res && res.error === 'conflict') load(); return; }
    if (res.dryrun) { ctx.ui.toast('試跑模式，未真的寫入', 'info'); return; }
    ctx.ui.toast('已取消，回到待匯款', 'ok');
    load();
  }

  async function onReveal(store) {
    const g = findGroup(store);
    if (!g) return;
    const box = domOf(`<div class="stack"><p>${esc(g.name)}　${esc(monthLabel(ym))}：顯示這家店名單上每個人的完整帳號。</p>
      <p class="text-muted">每按一次都會在薪資系統留下紀錄（誰、什麼時候看的）。匯出的檔案仍然只有遮中段的帳號。</p></div>`);
    const v = await ctx.ui.dialog({ title: '看帳號全碼？', body: box, actions: [{ label: '不要', value: null, variant: 'secondary' }, { label: '顯示全碼', value: 'ok', variant: 'primary' }] });
    if (v !== 'ok' || !alive) return;
    const myYm = ym;
    ctx.ui.loading(true);
    let res;
    try { res = await ctx.api.call('payroll', 'payroll_bank_reveal', { ym: myYm, store }); } finally { ctx.ui.loading(false); }
    if (!alive || myYm !== ym) return;
    if (!res || !res.ok) { ctx.ui.toast(salaryErrText(res), 'danger'); return; }
    const accts = (res.data && res.data.accts) || {};
    const out = {};
    Object.keys(accts).forEach((id) => { if (accts[id] && accts[id].acct_no) out[id] = String(accts[id].acct_no); });
    revealed[store] = out;
    render();
  }

  function onExport() {
    const gs = (groups || []).filter((g) => g.status === 'final' && g.rows.length);
    if (!gs.length) { ctx.ui.toast('沒有資料可以匯出', 'warn'); return; }
    const blob = new Blob([salaryCsv(gs)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `匯款清單_薪資_${ym}.csv`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  function onClick(e) {
    const t = e.target;
    if (!t || !t.closest) return;
    const b = t.closest('[data-act]');
    if (!b) return;
    const a = b.getAttribute('data-act');
    if (a === 'export') onExport();
    else if (a === 'mark') onMark(b.getAttribute('data-store'));
    else if (a === 'unmark') onUnmark(b.getAttribute('data-key'));
    else if (a === 'reveal') onReveal(b.getAttribute('data-store'));
  }
  function onChange(e) {
    const t = e.target;
    if (!t || !t.getAttribute) return;
    const role = t.getAttribute('data-role');
    if (role === 'ym') {
      ym = t.value;
      Object.keys(revealed).forEach((k) => { delete revealed[k]; });
      Object.keys(picked).forEach((k) => { delete picked[k]; });
      groups = null;
      load();
    } else if (role === 'pick') {
      const k = t.getAttribute('data-key');
      if (t.checked) picked[k] = true; else delete picked[k];
    } else if (role === 'pick-all') {
      const g = findGroup(t.getAttribute('data-store'));
      if (!g) return;
      g.rows.filter(markable).forEach((r) => { const k = `${r.store}|${r.emp_id}`; if (t.checked) picked[k] = true; else delete picked[k]; });
      const card = t.closest('[data-role="salary-store"]');
      if (card) card.querySelectorAll('input[data-role="pick"]').forEach((x) => { x.checked = !!t.checked; });
    }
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
