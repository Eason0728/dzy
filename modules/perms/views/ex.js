/**
 * modules/perms/views/ex.js — 個別例外分頁（admin；人資主管只看得到、只能設 store.void／att.extra／platform.bulletin；spec §7.1-2、docs/approver/spec.md §13.1）
 * 2026-10-26：admin 多一個「指定門市只看考勤」→ 出現門市下拉，送出 att.view@<門市>（docs/att-support/spec.md §2）。
 * 2026-10-29：admin 與人資主管多一個「兼任店長」→ 出現門市下拉，送出 store.sm@<門市>（docs/att-hr-acting/spec.md）。
 * 清單：同仁、功能、多給／拿掉、到期、原因、建立者；過期與已撤銷灰掉；可撤銷。
 * 新增：同仁（編號或姓名，名單取自 staffList）、功能、模式、到期日（可空）、原因（必填 ≤50 字）。
 * 2026-12-22 改外觀（只改畫面，請求、欄位、顯示條件都沒動）：一筆一列（同仁、多給／拿掉什麼、原因、到期、「⋯」裡撤銷）；
 * 「有效」與「過期、已撤銷」分兩段切換；工具列有搜尋（姓名、編號、功能、原因）；新增表單按「＋ 新增例外」才展開。
 */
'use strict';

import { sortUnits } from '../../staff-shared/unit-order.js';
import { exFeatureList, ATT_VIEW_CHOICE, ATT_VIEW_CHOICE_NAME, attViewCode, ACTING_CHOICE, ACTING_CHOICE_NAME, actingCode, STAFF_ADD_CHOICE, STAFF_ADD_CHOICE_NAME, staffAddCode, SCHED_ADMIN_CHOICE, SCHED_ADMIN_CHOICE_NAME, schedAdminCode, PAYROLL_STORE_CHOICE, PAYROLL_STORE_CHOICE_NAME, payrollStoreCode, parsePayrollStores, payrollStoreLabel, featureName, errorText, exStatus, untilText, resolvePerson, removeAuditReadHint, exSegments, exMatches, daysLeft, noPermText, PU_CSS, PU_SEARCH_ICON, puMenuHtml, puBindMenus, puTrack } from '../lib.js';

export function mountEx(el, ctx) {
  const esc = ctx.fmt.esc;
  let alive = true;
  let items = [];
  let staff = [];
  let units = [];   // 2026-10-26 指定門市只看考勤：後端只回給 admin（permExList.att_view_units）
  let actingUnits = [];   // 2026-10-29 兼任店長：admin 與人資主管都有（permExList.acting_units）
  let exData = null;   // permExList 整包（grantable 給功能下拉用，2026-10-29）
  let staffAddUnits = [];   // 2026-10-30 可新增同仁：admin 與人資主管都有（permExList.staff_add_units）
  let schedUnits = [];   // 2026-11-15 排班管理（指定門市）：admin 與人資主管都有（permExList.sched_admin_units）
  let payStores = null;   // 薪資門市清單（只在 admin 開表單時讀；null＝沒讀到，改手動輸入）
  let payStoresTried = false;
  let notInited = false;
  let seg = 'live';   // 清單分段：live＝有效、other＝過期與已撤銷
  let query = '';
  let unbindMenus = null;
  const stopTrack = puTrack(el);

  const styled = (inner) => `<style>${PU_CSS}</style>${inner}`;
  const msgCard = (text, title) => styled(`<div class="pu-root"><div class="pu-card pu-msg">${title ? `<b>${esc(title)}</b>` : ''}${esc(text)}</div></div>`);
  el.innerHTML = styled('<div class="pu-root"><div class="pu-card pu-msg"><span class="text-muted">讀取中…</span></div></div>');

  async function load() {
    const [r, s] = await Promise.all([ctx.api.call('perms', 'permExList', {}), ctx.api.call('perms', 'staffList', {})]);
    if (!alive) return;
    if (!r.ok) { const np = noPermText(r, 'ex'); el.innerHTML = msgCard(np || r.error || '讀不到例外清單', np ? '沒有權限' : ''); return; }
    notInited = r.data.inited === false;
    items = r.data.items || [];
    units = Array.isArray(r.data.att_view_units) ? r.data.att_view_units : [];
    actingUnits = Array.isArray(r.data.acting_units) ? r.data.acting_units : [];
    exData = r.data;
    staffAddUnits = Array.isArray(r.data.staff_add_units) ? r.data.staff_add_units : [];
    schedUnits = Array.isArray(r.data.sched_admin_units) ? r.data.sched_admin_units : [];
    if (ctx.can('platform.permex') && !payStoresTried) {   // 只有 admin 會用到；失敗不擋畫面
      payStoresTried = true;
      try { payStores = parsePayrollStores(await ctx.api.call('payroll', 'payroll_store_get', {})); } catch (e) { payStores = null; }
      if (!alive) return;
    }
    staff = s.ok ? ((s.data && s.data.staff) || []).filter((p) => p.status === 'active') : [];
    draw();
  }

  // 清單顯示名稱用：兩份門市清單合起來
  const allUnits = () => units.concat(actingUnits, staffAddUnits, schedUnits);

  function exRowHtml(x) {
    const st = exStatus(x);
    const dl = x.until ? daysLeft(x.until) : null;
    const soon = !st.dim && dl !== null && dl >= 0 && dl <= 14;
    const modeTag = x.mode === 'remove' ? '<span class="pu-tag is-del">拿掉</span>' : '<span class="pu-tag is-add">多給</span>';
    const act = st.revocable ? puMenuHtml('更多動作', [{ text: '撤銷', act: 'revoke', attrs: `data-ex="${esc(x.ex_id)}"` }]) : '';
    return `<div class="pu-ex-r${st.dim ? ' is-dim' : ''}${act ? ' has-act' : ''}" data-role="ex-item" data-ex="${esc(x.ex_id)}" data-status="${esc(x.status)}">
        <div class="pu-c-who"><b>${esc(x.name || '')}</b><span class="pu-sub">${esc(x.emp_no)}</span></div>
        <div class="pu-c-perm">${modeTag}<span>${esc(featureName(x.perm, allUnits(), payStores))}</span></div>
        <div class="pu-c-note"><span>${esc(x.note)}</span><span class="pu-sub">建立者：${esc(x.created_by_name || x.created_by)}${x.created_at ? `（${esc(String(x.created_at).slice(0, 10))}）` : ''}</span></div>
        <div class="pu-c-until"><span>${esc(untilText(x.until))}</span>${st.dim ? `<span><span class="pu-tag">${st.text}</span></span>` : (soon ? `<span class="pu-soon">${dl === 0 ? '今天到期' : `剩 ${dl} 天`}</span>` : '')}</div>
        <div class="pu-c-act">${act}</div>
      </div>`;
  }

  function listHtml() {
    if (!items.length) return '<p class="pu-empty" data-role="ex-empty">目前沒有任何例外。</p>';
    const segs = exSegments(items);
    const shown = (seg === 'live' ? segs.live : segs.other).filter((x) => exMatches(x, query, (p) => featureName(p, allUnits(), payStores)));
    if (!shown.length) {
      return `<p class="pu-empty" data-role="ex-empty">${query.trim() ? '找不到符合的例外。' : (seg === 'live' ? '目前沒有生效中的例外。' : '沒有過期或已撤銷的例外。')}</p>`;
    }
    return `<div class="pu-ex-h"><div>同仁</div><div>跟職稱不同的地方</div><div>原因</div><div>到期</div><div></div></div>${shown.map(exRowHtml).join('')}`;
  }

  function segHtml() {
    const segs = exSegments(items);
    return `<button type="button" data-act="seg" data-seg="live" class="${seg === 'live' ? 'is-on' : ''}" aria-pressed="${seg === 'live'}">有效 ${segs.live.length}</button>`
      + `<button type="button" data-act="seg" data-seg="other" class="${seg === 'other' ? 'is-on' : ''}" aria-pressed="${seg === 'other'}">過期、已撤銷 ${segs.other.length}</button>`;
  }

  function drawList() {
    const host = el.querySelector('[data-role="ex-list"]');
    if (host) host.innerHTML = listHtml();
    const sg = el.querySelector('[data-role="ex-seg"]');
    if (sg) sg.innerHTML = segHtml();
  }

  function draw() {
    if (notInited) {
      el.innerHTML = msgCard('請先到「對照表」分頁按「初始化」。', '權限設定還沒初始化');
      return;
    }
    // 人資主管（沒有 platform.permex）只能選三碼；admin 全部。清單以後端 permExList 回的 grantable 為準（2026-10-29，與對照表一致；舊後端沒回才用前端清單）
    const isAdmin = ctx.can('platform.permex');
    const featList = exFeatureList(exData, isAdmin);
    // 2026-10-26「指定門市只看考勤」只給 admin（後端也只有 admin 能存）；選了才出現門市下拉
    const attViewOn = isAdmin && units.length > 0;
    const actingOn = actingUnits.length > 0;
    const staffAddOn = staffAddUnits.length > 0;
    const schedOn = schedUnits.length > 0;
    const featOpts = featList.map((p) => `<option value="${esc(p)}">${esc(featureName(p))}</option>`).join('') +
      (attViewOn ? `<option value="${ATT_VIEW_CHOICE}">${esc(ATT_VIEW_CHOICE_NAME)}</option>` : '') +
      (actingOn ? `<option value="${ACTING_CHOICE}">${esc(ACTING_CHOICE_NAME)}</option>` : '') +
      (staffAddOn ? `<option value="${STAFF_ADD_CHOICE}">${esc(STAFF_ADD_CHOICE_NAME)}</option>` : '') +
      (schedOn ? `<option value="${SCHED_ADMIN_CHOICE}">${esc(SCHED_ADMIN_CHOICE_NAME)}</option>` : '') +
      (isAdmin ? `<option value="${PAYROLL_STORE_CHOICE}">${esc(PAYROLL_STORE_CHOICE_NAME)}</option>` : '');   // 薪酬負責門市：只有 admin（人資主管的 featList 只有三碼）
    const payOpts = '<option value="">請選擇門市</option>' + sortUnits(payStores, (st) => st.code).map((st) => `<option value="${esc(st.code)}">${esc(payrollStoreLabel(st))}</option>`).join('');
    const unitOpts = '<option value="">請選擇門市</option>' + units.map((u) => `<option value="${esc(u.code)}">${esc(u.name || u.code)}</option>`).join('');
    const staffAddOpts = '<option value="">請選擇門市</option>' + staffAddUnits.map((u) => `<option value="${esc(u.code)}">${esc(u.name || u.code)}</option>`).join('');
    const schedOpts = '<option value="">請選擇門市</option>' + schedUnits.map((u) => `<option value="${esc(u.code)}">${esc(u.name || u.code)}</option>`).join('');
    const actingOpts = '<option value="">請選擇門市</option>' + actingUnits.map((u) => `<option value="${esc(u.code)}">${esc(u.name || u.code)}</option>`).join('');
    const staffOpts = staff.map((p) => `<option value="${esc(p.emp_no)} ${esc(p.name)}"></option>`).join('');
    el.innerHTML = styled(`<div class="pu-root" data-role="ex-root">
      <div class="pu-tb">
        <label class="pu-searchw" for="ex-q">${PU_SEARCH_ICON}<input class="pu-search" id="ex-q" data-role="ex-q" type="search" placeholder="找姓名、編號、功能" autocomplete="off" value="${esc(query)}"></label>
        <div class="pu-seg" data-role="ex-seg" role="group" aria-label="例外清單分段">${segHtml()}</div>
        <span class="pu-sp"></span>
        <button type="button" class="btn btn-primary pu-btn" data-act="ex-new" data-role="ex-new" aria-expanded="false">＋ 新增例外</button>
      </div>
      <form class="pu-card pu-ex-form" data-role="ex-form" novalidate hidden>
        <div class="card-title">新增個別例外</div>
        <div class="toast toast-danger" data-role="ex-error" hidden></div>
        <div class="form-grid-2">
          <div class="field"><label class="field-label" for="ex-who">同仁（編號或姓名）</label>
            <input class="input" id="ex-who" list="ex-staff-list" autocomplete="off" data-role="ex-who" placeholder="例如 DZY001 或 王小明">
            <datalist id="ex-staff-list">${staffOpts}</datalist></div>
          <div class="field"><label class="field-label" for="ex-perm">功能</label>
            <select class="input" id="ex-perm" data-role="ex-perm">${featOpts}</select></div>
          ${attViewOn ? `<div class="field" data-role="ex-unit-field" hidden><label class="field-label" for="ex-unit">門市（只看這家店的考勤）</label>
            <select class="input" id="ex-unit" data-role="ex-unit">${unitOpts}</select></div>` : ''}
          ${actingOn ? `<div class="field" data-role="ex-acting-field" hidden><label class="field-label" for="ex-acting">兼任哪一家店的店長</label>
            <select class="input" id="ex-acting" data-role="ex-acting">${actingOpts}</select></div>` : ''}
          ${staffAddOn ? `<div class="field" data-role="ex-staffadd-field" hidden><label class="field-label" for="ex-staffadd">可以新增哪一家店的同仁（要是對方所屬的店）</label>
            <select class="input" id="ex-staffadd" data-role="ex-staffadd">${staffAddOpts}</select></div>` : ''}
          ${schedOn ? `<div class="field" data-role="ex-sched-field" hidden><label class="field-label" for="ex-sched">可以排哪一家店的班（要多家就新增多筆）</label>
            <select class="input" id="ex-sched" data-role="ex-sched">${schedOpts}</select></div>` : ''}
          ${isAdmin ? (payStores
            ? `<div class="field" data-role="ex-pay-field" hidden><label class="field-label" for="ex-pay">薪酬負責門市（一次一家，要多家就新增多筆）</label>
            <select class="input" id="ex-pay" data-role="ex-pay">${payOpts}</select></div>`
            : `<div class="field" data-role="ex-pay-field" hidden><label class="field-label" for="ex-pay">薪酬負責門市代碼（無法讀取薪資門市清單，請手動輸入，例如 CF）</label>
            <input class="input" id="ex-pay" type="text" maxlength="12" autocomplete="off" data-role="ex-pay"></div>`) : ''}
          <div class="field"><label class="field-label" for="ex-mode">多給或拿掉</label>
            <select class="input" id="ex-mode" data-role="ex-mode"><option value="add">多給</option><option value="remove">拿掉</option></select></div>
          <div class="field"><label class="field-label" for="ex-until">到期日（可空＝不到期）</label>
            <input class="input" id="ex-until" type="date" data-role="ex-until"></div>
        </div>
        <div class="field"><label class="field-label" for="ex-note">原因（必填，50 字內）</label>
          <input class="input" id="ex-note" type="text" maxlength="50" data-role="ex-note"></div>
        <p class="field-hint" data-role="ex-hint" hidden></p>
        <div class="btn-row"><button class="btn btn-primary" type="submit" data-role="ex-submit">新增例外</button><button class="btn btn-secondary" type="button" data-act="ex-cancel">取消</button></div>
      </form>
      <div class="pu-card" data-role="ex-list">${listHtml()}</div>
    </div>`);
    if (unbindMenus) unbindMenus();
    unbindMenus = puBindMenus(el);
    const form = el.querySelector('[data-role="ex-form"]');
    const permEl = el.querySelector('[data-role="ex-perm"]');
    const modeEl = el.querySelector('[data-role="ex-mode"]');
    const hintEl = el.querySelector('[data-role="ex-hint"]');
    const box = el.querySelector('[data-role="ex-error"]');
    const unitField = el.querySelector('[data-role="ex-unit-field"]');
    const unitEl = el.querySelector('[data-role="ex-unit"]');
    const actingField = el.querySelector('[data-role="ex-acting-field"]');
    const actingEl = el.querySelector('[data-role="ex-acting"]');
    const staffAddField = el.querySelector('[data-role="ex-staffadd-field"]');
    const staffAddEl = el.querySelector('[data-role="ex-staffadd"]');
    const schedField = el.querySelector('[data-role="ex-sched-field"]');
    const schedEl = el.querySelector('[data-role="ex-sched"]');
    const payField = el.querySelector('[data-role="ex-pay-field"]');
    const payEl = el.querySelector('[data-role="ex-pay"]');
    const syncHint = () => {
      const av = permEl.value === ATT_VIEW_CHOICE;
      const ac = permEl.value === ACTING_CHOICE;
      const pv = permEl.value === PAYROLL_STORE_CHOICE;
      const sa = permEl.value === STAFF_ADD_CHOICE;
      const sd = permEl.value === SCHED_ADMIN_CHOICE;
      if (unitField) unitField.hidden = !av;
      if (actingField) actingField.hidden = !ac;
      if (payField) payField.hidden = !pv;
      if (staffAddField) staffAddField.hidden = !sa;
      if (schedField) schedField.hidden = !sd;
      if (av || ac || pv || sa || sd) modeEl.value = 'add';   // 只看考勤、兼任店長、負責門市、可新增同仁只能多給（要收回＝撤銷那筆例外）
      modeEl.disabled = av || ac || pv || sa || sd;
      const h = av ? '只看不核：對方在考勤管理看得到這家店所有打卡同仁的工時與申請，不能核定。'
        : ac ? '當作這家店的店長：核同仁工時與加班／請假／忘打卡、排班、營運工具、新人開通審核、人事異動與 5,000 元以下請購請款第一關、績效評核打分、看這家店的稽核。本人的考勤照原身分。建議設到期日。'
        : sa ? '跟店長一樣管這家店的同仁名單：新增同仁（自動建打卡，職稱不能比自己高）、登記離職（只能對職級比自己低的人）、拿本店同仁的打卡連結、打卡對照。不能審核開通、不能核考勤（考勤另開「額外考勤核定」）。調到別家店就自動失效。'
        : sd ? '跟店長一樣排這家店的班：排班、自動排班、鎖定與解鎖、送 LINE 班表，也看得到同仁特休、生日、手機。不能在排班頁新增同仁，也不會多出考勤核定或其他店長權限。要多家店就各新增一筆。'
        : pv ? '對方在薪酬計算只看得到、算得了這家店的薪資；要多家就各新增一筆。集團總覽仍只有系統管理者看得到。'
        : removeAuditReadHint(permEl.value, modeEl.value);
      hintEl.textContent = h;
      hintEl.hidden = !h;
    };
    permEl.addEventListener('change', syncHint);
    modeEl.addEventListener('change', syncHint);
    form.addEventListener('input', () => { box.hidden = true; });
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const fail = (m) => { box.textContent = m; box.hidden = false; };
      const who = resolvePerson(el.querySelector('[data-role="ex-who"]').value, staff);
      if (who.error) return fail(who.error);
      let perm = permEl.value;
      if (perm === ATT_VIEW_CHOICE) {
        perm = attViewCode(unitEl ? unitEl.value : '');
        if (!perm) return fail('請選擇門市');
      } else if (perm === ACTING_CHOICE) {
        perm = actingCode(actingEl ? actingEl.value : '');
        if (!perm) return fail('請選擇門市');
      } else if (perm === STAFF_ADD_CHOICE) {
        perm = staffAddCode(staffAddEl ? staffAddEl.value : '');
        if (!perm) return fail('請選擇門市');
      } else if (perm === SCHED_ADMIN_CHOICE) {
        perm = schedAdminCode(schedEl ? schedEl.value : '');
        if (!perm) return fail('請選擇門市');
      }
      if (perm === PAYROLL_STORE_CHOICE) {
        perm = payrollStoreCode(payEl ? payEl.value : '');
        if (!perm) return fail(payStores ? '請選擇門市' : '門市代碼格式不對（2～12 碼英數）');
      }
      const note = el.querySelector('[data-role="ex-note"]').value.trim();
      if (!note) return fail('原因必填');
      if (Array.from(note).length > 50) return fail('原因最多 50 個字');
      box.hidden = true;
      ctx.ui.loading(true);
      let r;
      try {
        r = await ctx.api.call('perms', 'permExSave', {
          emp_no: who.person.emp_no, perm, mode: permEl.value === ATT_VIEW_CHOICE || permEl.value === ACTING_CHOICE || permEl.value === PAYROLL_STORE_CHOICE || permEl.value === SCHED_ADMIN_CHOICE ? 'add' : modeEl.value,
          until: el.querySelector('[data-role="ex-until"]').value || '', note
        });
      } finally { ctx.ui.loading(false); }
      if (!alive || r.dryrun) return;
      if (!r.ok) return fail(errorText(r));
      ctx.ui.toast('已新增例外', 'ok');
      resetForm(form);   // 成功新增後清空（load 也會整頁重畫，這行讓沒重畫的情況也一樣乾淨）
      await load();
    });
  }

  async function onRevoke(id) {
    const x = items.find((i) => i.ex_id === id);
    const yes = await ctx.ui.confirm(`要撤銷這筆例外嗎？（${x ? `${x.name} ${x.emp_no}：${x.mode === 'remove' ? '拿掉' : '多給'}${featureName(x.perm, allUnits(), payStores)}` : id}）`);
    if (!yes || !alive) return;
    ctx.ui.loading(true);
    let r;
    try { r = await ctx.api.call('perms', 'permExRevoke', { ex_id: id }); } finally { ctx.ui.loading(false); }
    if (!alive || r.dryrun) return;
    if (!r.ok) { ctx.ui.toast(errorText(r), 'danger'); return; }
    ctx.ui.toast('已撤銷', 'ok');
    await load();
  }

  // 表單回預設值（欄位清空、下拉回第一項、錯誤與提示收起、依功能顯示的門市欄重算）
  function resetForm(form) {
    form.reset();
    const box = form.querySelector('[data-role="ex-error"]');
    if (box) { box.textContent = ''; box.hidden = true; }
    const permEl = form.querySelector('[data-role="ex-perm"]');
    if (permEl) permEl.dispatchEvent(new Event('change'));
  }

  const onClick = (ev) => {
    const btn = ev.target.closest('[data-act]');
    if (!btn || !el.contains(btn)) return;
    const act = btn.getAttribute('data-act');
    if (act === 'revoke') onRevoke(btn.getAttribute('data-ex'));
    else if (act === 'seg') { seg = btn.getAttribute('data-seg') === 'other' ? 'other' : 'live'; drawList(); }
    else if (act === 'ex-new' || act === 'ex-cancel') {
      const form = el.querySelector('[data-role="ex-form"]');
      const open = act === 'ex-new' ? form.hidden : false;   // 再按一次「＋ 新增例外」＝收起
      if (act === 'ex-cancel') resetForm(form);   // 2026-12-23「取消」＝清空回預設值再收起（重開不留舊值）；不碰送出的資料
      form.hidden = !open;
      const nb = el.querySelector('[data-role="ex-new"]');
      if (nb) nb.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open) { const who = el.querySelector('[data-role="ex-who"]'); if (who && who.focus) who.focus(); }
    }
  };
  const onInput = (ev) => {
    if (!ev.target.matches || !ev.target.matches('[data-role="ex-q"]')) return;
    query = ev.target.value;
    drawList();
  };
  el.addEventListener('click', onClick);
  el.addEventListener('input', onInput);
  load();
  return () => {
    alive = false;
    stopTrack();
    if (unbindMenus) unbindMenus();
    el.removeEventListener('click', onClick);
    el.removeEventListener('input', onInput);
  };
}
