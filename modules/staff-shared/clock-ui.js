/**
 * modules/staff-shared/clock-ui.js — 員工名單統一：共用畫面（D1～D4、D6；契約 docs/personnel/master-data/api.md）
 *
 * 同仁名單（staff 模組，總部）與我的資料（me 模組，店長）共用同一份，差別只在 viewer：
 *   viewer = { isHq, isLead, user }；mod = 呼叫 ctx.api.call 時用的模組 id（'staff' 或 'me'，兩者同一支平台後端）。
 * 權限只是「不顯示按鈕」，真正的檢查在後端；後端回的白話錯誤訊息一律原樣 toast。
 * 打卡連結金鑰只存在對話框的 DOM（關閉就清掉）；不寫 localStorage／sessionStorage、不進網址、不進 console。
 * 模組不得 import platform/，所以只依賴 ctx 與同資料夾的檔案。
 */
'use strict';

import { sortUnits } from './unit-order.js';
import { esc } from './esc.js';
import { orgFieldsHtml, bindOrgFields, readOrgFields, titlesForUnit } from './org-fields.js';
import { showLeaveChecklist } from './leave-checklist.js';
import {
  ymd, leaveMinDate, leaveDateError, leaveLabel, stoppedLabel, personActions, addFormErrors,
  pollJob, linkOutcome, clockLinkUrl, jobKindText, isDupAdd, permanentHint, personFilter, isDryRunResult, storeLeadOnlyText, homeAction, payDiffText
} from './clock-lib.js';

const domOf = (html) => { const d = document.createElement('div'); d.innerHTML = html; return d; };
const CANCEL = { label: '取消', value: null, variant: 'secondary' };

function call(ctx, mod, action, payload) {
  return ctx.api.call(mod, action, payload || {});
}
async function callBusy(ctx, mod, action, payload) {
  ctx.ui.loading(true);
  try { return await call(ctx, mod, action, payload); } finally { ctx.ui.loading(false); }
}

// ============================================================
// 名單上的小標籤與按鈕（hq 表格與店長卡片共用）
// ============================================================

/** 狀態旁的補充標籤：「10/31 離職」「打卡已停 n/m」「打卡建檔中…」 */
export function clockTagsHtml(p) {
  const out = [];
  if (p.last_day) out.push(`<span class="tag tag-warn" data-role="leave-tag">${esc(leaveLabel(p.last_day))}</span>`);
  const s = stoppedLabel(p);
  if (s) out.push(`<span class="tag" data-role="stopped-tag">${esc(s)}</span>`);
  if (p.clock_job && p.clock_job.state !== 'done' && p.clock_job.state !== 'failed') out.push('<span class="tag tag-warn" data-role="job-tag">打卡建檔中…</span>');
  if (p.clock_job && p.clock_job.state === 'failed') out.push('<span class="tag tag-danger" data-role="job-tag">打卡未建</span>');
  return out.join(' ');
}

/** 每列的打卡相關按鈕（依 personActions 決定出現與否） */
export function clockButtonsHtml(p, viewer) {
  const a = personActions(p, viewer);
  const b = (act, label, cls) => `<button type="button" class="btn ${cls || 'btn-secondary'}" data-act="${act}" data-emp="${esc(p.emp_no)}">${label}</button>`;
  const out = [];
  if (a.leave) out.push(b('leave', p.last_day ? '改離職日' : '登記離職'));
  if (a.cancelLeave) out.push(b('leave-cancel', '撤銷離職'));
  if (a.link) out.push(b('link', '顯示打卡連結'));
  if (a.rename) out.push(b('rename-clock', '改名'));
  if (a.reinstate) out.push(b('reinstate', '復職'));
  if (a.addHome) out.push(b('add-home', '在主店建打卡帳號', 'btn-primary'));
  return out.join(' ');
}

const CLOCK_ACTS = ['leave', 'leave-cancel', 'link', 'rename-clock', 'reinstate', 'add-home'];
export function isClockAct(act) { return CLOCK_ACTS.indexOf(act) !== -1; }

/** 點擊分派。env = { ctx, mod, viewer, reload } */
export async function handleClockAct(act, p, env) {
  if (act === 'leave') return openLeave(env, p);
  if (act === 'leave-cancel') return cancelLeave(env, p);
  if (act === 'link') return openLink(env, p);
  if (act === 'rename-clock') return openRename(env, p);
  if (act === 'reinstate') return openReinstate(env, p);
  if (act === 'add-home') return openAddHome(env, p);
  return undefined;
}

// ============================================================
// 在主店建打卡帳號（總部，no_home_map 異常列；後端 clockAddHome）
// ============================================================

async function openAddHome(env, p) {
  const { ctx, mod } = env;
  const unit = p.unit_name || p.unit || '';
  const body = domOf(`<p>要在 <b>${esc(p.emp_no)} ${esc(p.name)}</b> 的主店${unit ? `（單位：${esc(unit)}）` : ''}建一個打卡帳號嗎？</p>
    <p class="field-hint">送出後會開一張打卡建檔單，由同步程式到打卡系統建立；建好前名單上會顯示「打卡建檔中…」。他在別家店原本的打卡帳號不會自動停用；原本是主店的話，建好後首頁會問你要不要停用。</p>`);
  const v = await ctx.ui.dialog({ title: `在主店建打卡帳號 ${p.emp_no}`, body, actions: [CANCEL, { label: '建立', value: 'ok', variant: 'primary' }] });
  if (v !== 'ok') return false;
  const r = await callBusy(ctx, mod, 'clockAddHome', { emp_no: p.emp_no });
  if (!r || !r.ok) { ctx.ui.toast((r && r.error) || '建立失敗，請稍後再試', 'danger'); return false; }
  if (isDryRunResult(r)) { ctx.ui.toast('試跑模式，未寫入', 'warn'); return false; }
  ctx.ui.toast(r.data && r.data.state === 'done' ? '這家店的打卡帳號本來就建好了，已設為主店' : '已送出，打卡建檔中…', 'ok');
  await env.reload();
  return true;
}

// ============================================================
// D2 登記離職／撤銷離職
// ============================================================

async function openLeave(env, p) {
  const { ctx, mod, viewer } = env;
  const today = ymd(new Date());
  const min = leaveMinDate(today, viewer.isHq);
  let value = p.last_day || today;
  for (;;) {
    const hint = viewer.isHq ? '總部可以補登過去的日期。' : '最多往回補 7 天，更早的請找總部。';
    const body = domOf(`<div class="field"><label class="field-label" for="lv-date">最後上班日</label>
      <input class="input" id="lv-date" type="date" value="${esc(value)}"${min ? ` min="${esc(min)}"` : ''}></div>
      <p class="field-hint" data-role="leave-hint">${hint}可以選今天或未來的日子；這天之後系統會自動停用帳號與打卡（半夜 00:10 處理）。</p>`);
    const v = await ctx.ui.dialog({ title: `${p.last_day ? '改離職日' : '登記離職'} ${p.emp_no} ${p.name}`, body, actions: [CANCEL, { label: '送出', value: 'ok', variant: 'primary' }] });
    if (v !== 'ok') return false;
    value = body.querySelector('#lv-date').value;
    const err = leaveDateError(value, today, viewer.isHq);
    if (err) { ctx.ui.toast(err, 'warn'); continue; }
    const r = await callBusy(ctx, mod, 'staffLeave', { emp_no: p.emp_no, last_day: value });
    if (!r || !r.ok) { ctx.ui.toast((r && r.error) || '登記失敗，請稍後再試', 'danger'); continue; }
    ctx.ui.toast(`已登記：${leaveLabel(r.data.last_day || value)}`, 'ok');
    await env.reload();
    showLeaveChecklist(env, Object.assign({}, p, { last_day: r.data.last_day || value }));   // 純提示，不等他關
    return true;
  }
}

async function cancelLeave(env, p) {
  const { ctx, mod } = env;
  if (!(await ctx.ui.confirm(`撤銷 ${p.emp_no} ${p.name} 的離職登記？（${leaveLabel(p.last_day)}）`))) return false;
  const r = await callBusy(ctx, mod, 'staffLeaveCancel', { emp_no: p.emp_no });
  if (!r || !r.ok) { ctx.ui.toast((r && r.error) || '撤銷失敗', 'danger'); return false; }
  ctx.ui.toast('已撤銷離職', 'ok');
  await env.reload();
  return true;
}

// ============================================================
// D3 顯示打卡連結（金鑰只在對話框裡，關掉就清）
// ============================================================

async function openLink(env, p) {
  const { ctx, mod } = env;
  const store = (p.clocks || []).filter((c) => c.role === 'home')[0] || (p.clocks || [])[0] || null;
  const storeCode = (env.storeCode) || (store && store.store_code) || undefined;
  const r = await callBusy(ctx, mod, 'clockLink', storeCode ? { emp_no: p.emp_no, store_code: storeCode } : { emp_no: p.emp_no });
  if (!r || !r.ok) { ctx.ui.toast((r && r.error) || '取不到打卡連結', 'danger'); return false; }
  if (isDryRunResult(r)) { ctx.ui.toast('試跑模式，未寫入（不取打卡連結）', 'warn'); return false; }
  return showLinkDialog(ctx, mod, r.data.job_id, p, storeCode || (r.data.store_code || ''));
}

/** 已拿到 link 單的 job_id → 輪詢 → 顯示。openLink 與新增成功畫面共用 */
export async function showLinkDialog(ctx, mod, jobId, p, storeCode) {
  let stopped = false;
  const body = domOf('<p data-role="link-wait" class="text-muted">正在向打卡系統取連結…</p><div data-role="link-box"></div>');
  const dlg = ctx.ui.dialog({ title: `打卡連結 ${p.emp_no} ${p.name}`, body, actions: [{ label: '關閉', value: 'x', variant: 'secondary' }] });
  dlg.then(() => { stopped = true; body.innerHTML = ''; }); // 離開畫面即清掉金鑰
  const res = await pollJob(() => call(ctx, mod, 'clockJobStatus', { job_id: jobId }), { shouldStop: () => stopped });
  if (stopped) return false;
  const o = linkOutcome(res);
  const box = body.querySelector('[data-role="link-box"]');
  const wait = body.querySelector('[data-role="link-wait"]');
  if (o.kind !== 'ok') {
    wait.textContent = o.kind === 'expired' ? '連結已經取走或過期了，請關掉重新按「顯示打卡連結」。'
      : o.kind === 'timeout' ? '打卡系統還沒回應，請稍後再按一次「顯示打卡連結」。'
        : `取不到連結${o.error ? `（${o.error}）` : ''}，請稍後再試或通知總部。`;
    return false;
  }
  wait.remove();
  const url = clockLinkUrl(storeCode || (res.job && res.job.store_code), o.key);
  const shown = url || o.key;
  box.innerHTML = `<div class="field"><label class="field-label" for="lk-url">${url ? '專屬打卡網址' : '專屬金鑰（網址前綴查不到，請接在該店打卡頁後面 ?k=）'}</label>
      <input class="input" id="lk-url" type="text" readonly value="${esc(shown)}" data-role="link-url"></div>
    <div class="card-row"><button type="button" class="btn btn-primary" data-role="link-copy">複製</button></div>
    <p class="field-hint">這個連結只顯示這一次，關掉畫面就看不到了；請當場傳給同仁本人，不要貼在群組。</p>`;
  box.querySelector('[data-role="link-copy"]').addEventListener('click', async () => {
    const inp = box.querySelector('#lk-url');
    let done = false;
    try { await navigator.clipboard.writeText(inp.value); done = true; } catch (e) { /* 改走選取 */ }
    if (!done) { inp.select(); try { done = document.execCommand('copy'); } catch (e) { done = false; } }
    ctx.ui.toast(done ? '已複製' : '請長按文字手動複製', done ? 'ok' : 'warn');
  });
  return true;
}

// ============================================================
// 改名／復職（只總部）
// ============================================================

async function openRename(env, p) {
  const { ctx, mod } = env;
  const body = domOf(`<div class="field"><label class="field-label" for="rn2-name">新姓名</label><input class="input" id="rn2-name" value="${esc(p.name)}" maxlength="20"></div>
    <p class="field-hint">改名後，打卡端姓名要另外請各店改成一致；改完前首頁會提醒「打卡姓名不同」。</p>`);
  const v = await ctx.ui.dialog({ title: `改名 ${p.emp_no}`, body, actions: [CANCEL, { label: '儲存', value: 'ok', variant: 'primary' }] });
  if (v !== 'ok') return false;
  const name = body.querySelector('#rn2-name').value.trim();
  if (!name) { ctx.ui.toast('請填姓名', 'warn'); return false; }
  const r = await callBusy(ctx, mod, 'staffRename', { emp_no: p.emp_no, name });
  if (!r || !r.ok) { ctx.ui.toast((r && r.error) || '改名失敗', 'danger'); return false; }
  const fix = (r.data.clock_stores_to_fix || []);
  if (fix.length) {
    const names = fix.map((code) => ((p.clocks || []).find((c) => c.store_code === code) || {}).store_name || code);
    await ctx.ui.dialog({ title: '還要到打卡端改名', body: domOf(`<p>已改成「${esc(r.data.name || name)}」。請到這幾家店的打卡端把姓名改成一致：</p><p data-role="fix-stores"><b>${esc(names.join('、'))}</b></p>`), actions: [{ label: '知道了', value: 'ok', variant: 'primary' }] });
  } else ctx.ui.toast('已改名', 'ok');
  await env.reload();
  return true;
}

async function openReinstate(env, p) {
  const { ctx, mod } = env;
  const pv = await callBusy(ctx, mod, 'staffReinstate', { emp_no: p.emp_no, preview: true, accounts: [] });
  if (!pv || !pv.ok) { ctx.ui.toast((pv && pv.error) || '無法復職', 'danger'); return false; }
  const maps = pv.data.maps || [];
  // cross_brand：小辛辣與墨竹亭不能互相支援（2026-11-06），那家不給勾
  // 同一家店可能有兩個帳號（已生效＋等確認）：每筆標打卡編號與狀態；這家已有生效帳號時，等確認的那筆預設不勾
  const waiting = (m) => m.state === 'suggested';
  const twin = (m) => maps.some((x) => x !== m && x.store_code === m.store_code);
  const rows = maps.map((m, i) => `<div class="checkbox-row"><input type="checkbox" id="rs-${i}" data-i="${i}"${m.cross_brand ? ' disabled' : waiting(m) && twin(m) ? '' : ' checked'}>
      <label for="rs-${i}">${esc(m.store_name || m.store_code)}　${esc(m.emp_id)}（${m.role === 'home' ? '主店' : '支援'}${waiting(m) ? '・對照等確認' : twin(m) ? '・已生效' : ''}${m.roster_active === false ? '・打卡已停' : ''}${m.cross_brand ? '・跨品牌，不能恢復' : ''}）</label></div>`).join('');
  const body = domOf(`<p>要恢復 ${esc(p.emp_no)} ${esc(p.name)} 的帳號。勾選要一起恢復打卡的店：</p>
    ${maps.some(twin) ? '<p class="text-muted" data-role="rs-twin">同一家店有兩個打卡帳號，請看打卡編號，只勾要用的那個。</p>' : ''}
    ${rows || '<p class="text-muted">他沒有已確認的打卡對照，只會恢復帳號。</p>'}`);
  const v = await ctx.ui.dialog({ title: `復職 ${p.emp_no}`, body, actions: [CANCEL, { label: '復職', value: 'ok', variant: 'primary' }] });
  if (v !== 'ok') return false;
  const picked = Array.from(body.querySelectorAll('input[type=checkbox]')).filter((c) => c.checked).map((c) => maps[Number(c.getAttribute('data-i'))]);
  const accounts = picked.map((m) => ({ store_code: m.store_code, emp_id: m.emp_id }));
  // 後端以 accounts（店＋打卡編號）為準；stores 只給還沒更新的後端用
  const r = await callBusy(ctx, mod, 'staffReinstate', { emp_no: p.emp_no, accounts, stores: accounts.map((m) => m.store_code) });
  if (!r || !r.ok) { ctx.ui.toast((r && r.error) || '復職失敗', 'danger'); return false; }
  ctx.ui.toast(accounts.length ? `已復職，${accounts.length} 個打卡帳號恢復中` : '已復職', 'ok');
  await env.reload();
  return true;
}

// ============================================================
// D1 新增同仁（店長版固定單位；總部版可選）
// ============================================================

/**
 * env = { ctx, mod, viewer, org, myUnit, myUnitName, reload }
 * 流程：表單（驗不過就帶著填過的值重開）→ staffCreateByUnit → 輪詢 clockJobStatus → 三種結果畫面
 */
export async function openAddFlow(env) {
  const { ctx, mod, viewer, org } = env;
  const today = ymd(new Date());
  const val = { name: '', hire_date: today, phone: '', title: '', brand: '', unit: '', dept: '' };
  // 店長新增：單位固定是自己的單位 → 職稱依該單位過濾（單位限定職稱，例如中央工廠只有計時／正職／廠長／廚藝總監）
  const myUnitObj = (org.units || []).find((u) => u.code === env.myUnit);
  const myTitles = myUnitObj ? titlesForUnit(org, myUnitObj) : (org.titles || []).filter((t) => t.parent === 'store');
  for (;;) {
    const unitPart = viewer.isHq
      ? orgFieldsHtml('ad')
      : `<div class="field"><span class="field-label">單位</span><div data-role="fixed-unit"><b>${esc(env.myUnitName || '你的單位')}</b>
          <span class="text-muted">（固定，不能選）</span></div></div>
        <div class="field"><label class="field-label" for="ad-title">職稱</label><select class="input" id="ad-title">
          <option value="">請選擇</option>${myTitles.map((t) => `<option value="${esc(t.code)}"${t.code === val.title ? ' selected' : ''}>${esc(t.name)}</option>`).join('')}</select></div>`;
    const body = domOf(`<div class="field"><label class="field-label" for="ad-name">姓名（全名）</label><input class="input" id="ad-name" maxlength="20" value="${esc(val.name)}"></div>
      ${unitPart}
      <div class="form-grid-2">
        <div class="field"><label class="field-label" for="ad-hire">到職日</label><input class="input" id="ad-hire" type="date" value="${esc(val.hire_date)}"></div>
        <div class="field"><label class="field-label" for="ad-phone">手機</label><input class="input" id="ad-phone" type="tel" inputmode="numeric" value="${esc(val.phone)}" placeholder="09xxxxxxxx"></div>
      </div>
      <p class="field-hint">同單位有同名的在職同仁時會擋下，請在姓名後加註（例如「王小明（二）」）。名單上有同名、還沒開通的同仁（不分單位）也會擋，遇到時照提示處理。</p>`);
    if (viewer.isHq) bindOrgFields(body, 'ad', org, { brand: val.brand, unit: val.unit, dept: val.dept, title: val.title });
    const v = await ctx.ui.dialog({ title: '新增同仁', body, actions: [CANCEL, { label: '送出', value: 'ok', variant: 'primary' }] });
    if (v !== 'ok') return false;
    val.name = body.querySelector('#ad-name').value.trim();
    val.hire_date = body.querySelector('#ad-hire').value;
    val.phone = body.querySelector('#ad-phone').value.replace(/[\s-]/g, '');
    let payload;
    if (viewer.isHq) {
      const o = readOrgFields(body, 'ad');
      Object.assign(val, o);
      payload = { name: val.name, title: o.title, hire_date: val.hire_date, phone: val.phone, unit: o.unit };
      if (o.dept) payload.dept = o.dept;
      if (!o.unit) { ctx.ui.toast('請選單位', 'warn'); continue; }
    } else {
      val.title = body.querySelector('#ad-title').value;
      payload = { name: val.name, title: val.title, hire_date: val.hire_date, phone: val.phone };
      if (env.myUnit) payload.unit = env.myUnit;   // 兼任店長管多家：新增到目前切換的那家（後端只收自己管得到的門市）
    }
    const errs = addFormErrors({ name: val.name, title: payload.title, hire_date: val.hire_date, phone: val.phone }, today);
    if (errs.length) { ctx.ui.toast(errs[0], 'warn'); continue; }
    const r = await callBusy(ctx, mod, 'staffCreateByUnit', payload);
    // 同名被擋的提示比較長（要教人下一步），toast 只停 3 秒、手機看不完：改用跟「還要到打卡端改名」一樣的「知道了」對話框，按完回表單（填的值還在）
    if (r && !r.ok && r.error && ((r.data && r.data.code) || r.code) === 'duplicate_name') {   // api.js 把後端 code 放在 r.data.code
      await ctx.ui.dialog({ title: '已有同名的同仁', body: domOf(`<p>${esc(r.error)}</p>`), actions: [{ label: '知道了', value: 'ok', variant: 'primary' }] });
      continue;
    }
    if (!r || !r.ok) { ctx.ui.toast((r && r.error) || '新增失敗，請稍後再試', 'danger'); continue; }
    if (isDryRunResult(r)) { ctx.ui.toast('試跑模式，未寫入（不會建立同仁，也不會輪詢打卡）', 'warn'); return false; }
    await showAddResult(env, r.data, val.name);
    return true;
  }
}

async function showAddResult(env, data, name) {
  const { ctx, mod, viewer } = env;
  const { emp_no: empNo, job_id: jobId } = data;
  if (!jobId) {
    await ctx.ui.dialog({ title: `${empNo} 已建立`, body: domOf(`<p data-role="add-nojob"><b>${esc(empNo)} ${esc(name)}</b> 已建立。</p><p data-role="no-clock">這個單位沒有打卡系統，不需要建打卡編號。</p>`), actions: [{ label: '完成', value: 'ok', variant: 'primary' }] });
    await env.reload();
    return;
  }
  let closed = false;
  const body = domOf(`<p data-role="add-created"><b>${esc(empNo)} ${esc(name)}</b> 已建立，打卡建檔中…</p>
    <p class="text-muted" data-role="add-wait">每 3 秒查一次，最多等 1 分鐘。</p><div data-role="add-result"></div>`);
  const dlg = ctx.ui.dialog({ title: '新增同仁', body, actions: [{ label: '關閉', value: 'x', variant: 'secondary' }] });
  dlg.then(() => { closed = true; });
  const res = await pollJob(() => call(ctx, mod, 'clockJobStatus', { job_id: jobId }), { shouldStop: () => closed });
  if (closed) { await env.reload(); return; }
  const out = body.querySelector('[data-role="add-result"]');
  body.querySelector('[data-role="add-wait"]').remove();
  const created = body.querySelector('[data-role="add-created"]');
  if (res.status === 'done') {
    const j = res.job;
    created.innerHTML = `<b>${esc(empNo)} ${esc(name)}</b> 已建立，打卡也建好了。`;
    out.setAttribute('data-state', 'done');
    out.innerHTML = `<div class="stack">
        <div>DZY 編號：<b data-role="res-dzy">${esc(empNo)}</b></div>
        <div>打卡編號：<b data-role="res-clock">${esc(j.emp_id)}</b></div></div>
      <div class="card-row"><button type="button" class="btn btn-primary" data-role="add-show-link">顯示打卡連結</button></div>
      <p class="field-hint" data-role="line-help">LINE 綁定：請同仁加入打卡的 LINE 官方帳號，輸入自己的全名完成綁定，之後就能用 LINE 打卡；
        也可以按上面的「顯示打卡連結」，把專屬連結當場傳給他。</p>`;
    const fresh = out.querySelector('[data-role="add-show-link"]');
    fresh.addEventListener('click', async () => {
      const lr = await callBusy(ctx, mod, 'clockLink', { emp_no: empNo, store_code: j.store_code || data.store_code });
      if (!lr || !lr.ok) { ctx.ui.toast((lr && lr.error) || '取不到打卡連結', 'danger'); return; }
      if (isDryRunResult(lr)) { ctx.ui.toast('試跑模式，未寫入（不取打卡連結）', 'warn'); return; }
      showLinkDialog(ctx, mod, lr.data.job_id, { emp_no: empNo, name }, j.store_code || data.store_code);
    });
  } else if (res.status === 'timeout') {
    created.innerHTML = `<b>${esc(empNo)} ${esc(name)}</b> 已建立。`;
    out.setAttribute('data-state', 'timeout');
    out.innerHTML = '<p data-role="add-timeout"><b>打卡還在建，稍後到同仁名單看。</b></p><p class="field-hint">不用重新新增；名單上的「打卡建檔中…」消失、出現打卡編號就好了。</p>';
  } else {
    created.innerHTML = `<b>${esc(empNo)} ${esc(name)}</b> 已建立，但打卡沒建成。`;
    out.setAttribute('data-state', 'failed');
    const next = permanentHint('add', res.job && res.job.last_error, viewer.isHq)
      || (viewer.isHq ? '你可以在那裡按「重試」。' : '請通知總部按「重試」，你不用重新新增。');
    out.innerHTML = `<p data-role="add-failed"><b>打卡建檔失敗。</b>首頁「待辦與異常」會出現這一筆，${esc(next)}</p>
      ${viewer.isHq ? '<div class="card-row"><button type="button" class="btn btn-secondary" data-role="add-retry">現在重試</button></div>' : ''}`;
    const rb = out.querySelector('[data-role="add-retry"]');
    if (rb) rb.addEventListener('click', async () => {
      const rr = await callBusy(ctx, mod, 'clockOutboxRetry', { job_id: jobId });
      ctx.ui.toast(rr && rr.ok ? '已重新排隊，稍後到同仁名單看結果' : ((rr && rr.error) || '重試失敗'), rr && rr.ok ? 'ok' : 'danger');
      if (rr && rr.ok) rb.disabled = true;
    });
  }
  await env.reload();
}

// ============================================================
// D4 打卡對照（店長＝只有 suggested；總部＝全部）
// ============================================================

const KIND_TEXT = {
  ambiguous: '同名多人', dup_in_store: '同店兩個編號', conflict: '同人同店已有打卡帳號，請確認使用哪一筆',
  rejected: '對照被退回，需重指定', escalated: '店長說不對，轉總部'
};
const ROLE_TEXT = { home: '主店', support: '支援' };
const SOURCE_TEXT = { auto_support_map: '自動（已確認身分的跨店支援）', auto_support: '自動（LINE 首次支援）' };
const HQ_TABS = [['all', '全部對照'], ['needs', '需總部處理'], ['cand', '候選新人'], ['oldhome', '舊主店'], ['jobs', '待辦單'], ['paydiff', '薪資對照']];


// 打卡對照（總部）的表格列與標籤：模組自己注入，class 一律 cmr- 前綴；只在 isHq 時才注入（店長版維持卡片）
const CM_CSS = `
.cmr-tabs{display:flex;gap:8px;flex-wrap:wrap}
.cmr-tag{height:32px;padding:0 14px;border:0;border-radius:999px;background:var(--hairline, var(--line));color:var(--ink);font:inherit;font-size:calc(14px * var(--fz));font-weight:600;white-space:nowrap;cursor:pointer}
.cmr-tag.is-on{background:var(--ink);color:var(--card)}
.cmr-tag:focus-visible{outline:2px solid var(--brand);outline-offset:1px}
.cmr-card{background:var(--card);border-radius:14px;box-shadow:var(--shadow);overflow:hidden;min-width:0}
.cmr-table{min-width:0;width:100%;table-layout:auto}
.cmr-table th,.cmr-table td{white-space:normal;overflow-wrap:anywhere;vertical-align:middle;padding:10px 12px;border-bottom:1px solid var(--hairline, var(--line))}
.cmr-table .cmr-name{font-weight:600}
.cmr-table .cmr-emp,.cmr-table .cmr-eid,.cmr-table .cmr-last{white-space:nowrap}
.cmr-sub{font-size:calc(12.5px * var(--fz-tbl));color:var(--muted);font-weight:400}
.cmr-btns{display:flex;flex-wrap:wrap;gap:6px;justify-content:flex-end}
.cmr-btns .btn{white-space:nowrap}
.cmr-drop{color:var(--danger);border-color:rgba(179,38,30,.45);margin-left:auto}
@media (max-width: 1180px){
  .cmr-table thead{display:none}
  .cmr-table tbody{display:flex;flex-direction:column}
  .cmr-table tbody tr{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 10px;padding:12px 14px;border-bottom:1px solid var(--hairline, var(--line))}
  .cmr-table td{display:block;padding:0;border:0}
  .cmr-table .cmr-name{grid-column:1}.cmr-table .cmr-emp{grid-column:2;color:var(--muted)}
  .cmr-table .cmr-store,.cmr-table .cmr-eid,.cmr-table .cmr-last,.cmr-table .cmr-st,.cmr-table .cmr-act{grid-column:1 / -1}
  .cmr-table .cmr-eid::before{content:"帳號 ";color:var(--muted)}
  .cmr-table .cmr-last::before{content:"最近打卡 ";color:var(--muted)}
  .cmr-btns{justify-content:flex-start}
}
`;

/** env = { ctx, mod, viewer, org, tab? } */
export function mountClockMap(el, env) {
  const { ctx, mod, viewer } = env;
  const isHq = viewer.isHq;
  let alive = true;
  let data = { suggested: [], confirmed: [], needs_hq: [], candidates: [], confirmed_count: 0, built_at: '' };
  let alerts = {};
  let tab = (ctx.params && ctx.params.t) || (isHq ? 'all' : 'suggested');
  if (tab === 'suggested') tab = 'all';
  if (!isHq) tab = 'all';
  el.innerHTML = '<div class="card"><p class="text-muted">讀取中…</p></div>';

  async function load() {
    const [r, a] = await Promise.all([call(ctx, mod, 'clockMapList', {}), isHq ? call(ctx, mod, 'clockAlerts', {}) : Promise.resolve(null)]);
    if (!alive) return;
    if (!r || !r.ok) { el.innerHTML = `<div class="card"><p data-role="store-lead-only">${esc(storeLeadOnlyText(r) || (r && r.error) || '讀不到打卡對照')}</p></div>`; return; }
    data = Object.assign(data, r.data);
    alerts = a && a.ok ? (a.data || {}) : {};
    draw();
  }

  const unitOf = (x) => x.unit_name || x.unit || '單位未填（未認領）';

  function mapCard(x) {
    const confirmed = x.state === 'confirmed';
    return `
      <div class="card stack me-cmr" data-role="cm-row" data-state="${esc(x.state)}" data-store="${esc(x.store_code)}" data-emp-id="${esc(x.emp_id)}">
        <div class="card-row"><div class="card-title">${esc(x.name)}　${esc(x.emp_no)}</div>
          <span class="tag ${confirmed ? 'tag-ok' : x.state === 'rejected' ? 'tag-danger' : 'tag-warn'}">${confirmed ? '已確認' : x.state === 'rejected' ? '已退回' : '等確認'}</span></div>
        ${SOURCE_TEXT[x.source] ? `<div><span class="tag" data-role="cm-source">${esc(SOURCE_TEXT[x.source])}</span></div>` : ''}
        <div class="text-muted">${esc(unitOf(x))}｜打卡：${esc(x.store_name || x.store_code)} 編號 ${esc(x.emp_id)}（${esc(ROLE_TEXT[x.role] || x.role)}）${x.last_punch ? `｜最近打卡 ${esc(x.last_punch)}` : ''}</div>
        ${confirmed ? '' : `<p class="field-hint">這個人在打卡系統的 ${esc(x.emp_id)}，就是 ${esc(x.name)} 本人嗎？</p>`}
        <div class="btn-row">
          ${confirmed ? '' : `<button type="button" class="btn btn-ok" data-act="cm-yes" data-store="${esc(x.store_code)}" data-eid="${esc(x.emp_id)}">對</button>
          <button type="button" class="btn btn-danger" data-act="cm-no" data-store="${esc(x.store_code)}" data-eid="${esc(x.emp_id)}">不對</button>`}
          ${homeAction(x, { isHq }) === 'btn' ? `<button type="button" class="btn btn-secondary" data-act="cm-home" data-emp="${esc(x.emp_no)}" data-store="${esc(x.store_code)}">設為主店</button>` : ''}
          ${homeAction(x, { isHq }) === 'mark' ? `<span class="tag tag-ok" data-role="home-mark">主店${x.pinned ? '（已指定）' : ''}</span>` : ''}
          ${isHq ? `<button type="button" class="btn btn-secondary" data-act="cm-assign" data-store="${esc(x.store_code)}" data-eid="${esc(x.emp_id)}">${confirmed ? '改指定…' : '指定給別人…'}</button>` : ''}
          ${isHq && confirmed ? `<button type="button" class="btn btn-danger" data-act="cm-drop" data-store="${esc(x.store_code)}" data-eid="${esc(x.emp_id)}" data-name="${esc(x.name)}" data-store-name="${esc(x.store_name || x.store_code)}">移除這筆對照</button>` : ''}
        </div>
      </div>`;
  }

  // 總部「全部對照」：每人一列（姓名、編號、打卡店、帳號、最近打卡、狀態、動作），按鈕與動作跟卡片版逐顆相同；「移除」放最右邊、紅字
  function mapRow(x) {
    const confirmed = x.state === 'confirmed';
    return `
      <tr data-role="cm-row" data-state="${esc(x.state)}" data-store="${esc(x.store_code)}" data-emp-id="${esc(x.emp_id)}">
        <td class="cmr-name"><b>${esc(x.name)}</b><div class="cmr-sub">${esc(unitOf(x))}</div></td>
        <td class="cmr-emp">${esc(x.emp_no)}</td>
        <td class="cmr-store">${esc(x.store_name || x.store_code)}<div class="cmr-sub">${esc(ROLE_TEXT[x.role] || x.role)}</div></td>
        <td class="cmr-eid">${esc(x.emp_id)}</td>
        <td class="cmr-last">${x.last_punch ? esc(x.last_punch) : '—'}</td>
        <td class="cmr-st"><span class="tag ${confirmed ? 'tag-ok' : x.state === 'rejected' ? 'tag-danger' : 'tag-warn'}">${confirmed ? '已確認' : x.state === 'rejected' ? '已退回' : '等確認'}</span>${SOURCE_TEXT[x.source] ? `<div><span class="tag" data-role="cm-source">${esc(SOURCE_TEXT[x.source])}</span></div>` : ''}${confirmed ? '' : `<div class="cmr-sub">${esc(x.emp_id)} 是 ${esc(x.name)} 本人嗎？</div>`}</td>
        <td class="cmr-act"><div class="cmr-btns">
          ${confirmed ? '' : `<button type="button" class="btn btn-ok" data-act="cm-yes" data-store="${esc(x.store_code)}" data-eid="${esc(x.emp_id)}">對</button>
          <button type="button" class="btn btn-danger" data-act="cm-no" data-store="${esc(x.store_code)}" data-eid="${esc(x.emp_id)}">不對</button>`}
          ${homeAction(x, { isHq }) === 'btn' ? `<button type="button" class="btn btn-secondary" data-act="cm-home" data-emp="${esc(x.emp_no)}" data-store="${esc(x.store_code)}">設為主店</button>` : ''}
          ${homeAction(x, { isHq }) === 'mark' ? `<span class="tag tag-ok" data-role="home-mark">主店${x.pinned ? '（已指定）' : ''}</span>` : ''}
          <button type="button" class="btn btn-secondary" data-act="cm-assign" data-store="${esc(x.store_code)}" data-eid="${esc(x.emp_id)}">${confirmed ? '改指定…' : '指定給別人…'}</button>
          ${isHq && confirmed ? `<button type="button" class="btn btn-secondary cmr-drop" data-act="cm-drop" data-store="${esc(x.store_code)}" data-eid="${esc(x.emp_id)}" data-name="${esc(x.name)}" data-store-name="${esc(x.store_name || x.store_code)}">移除這筆對照</button>` : ''}
        </div></td>
      </tr>`;
  }

  function suggestedHtml() {
    // 總部「全部對照」＝待確認＋已生效；店長只有待確認
    const rows = (data.suggested || []).concat(isHq ? (data.confirmed || []) : []);
    if (!rows.length) return `<div class="card" data-role="cm-empty"><p class="text-muted">${isHq ? '目前沒有任何對照' : '目前沒有要你確認的打卡對照'}</p></div>`;
    if (isHq) {
      return `<div class="cmr-card"><table class="table cmr-table"><thead><tr><th>姓名</th><th>編號</th><th>打卡店</th><th>帳號</th><th>最近打卡</th><th>狀態</th><th>動作</th></tr></thead><tbody>${rows.map(mapRow).join('')}</tbody></table></div>`;
    }
    return rows.map(mapCard).join('');
  }

  function needsHtml() {
    const rows = data.needs_hq || [];
    if (!rows.length) return '<div class="card" data-role="cm-empty"><p class="text-muted">沒有需要總部處理的對照</p></div>';
    return rows.map((x, i) => `
      <div class="card stack" data-role="needs-row">
        <div class="card-row"><div class="card-title">${esc(x.name)}</div><span class="tag tag-warn">${esc(KIND_TEXT[x.kind] || x.kind)}</span></div>
        <div class="text-muted">打卡編號：${(x.entries || []).map((e) => `${esc(e.store_code)}:${esc(e.emp_id)}`).join('、')}</div>
        <div class="text-muted">可能是：${(x.options || []).map((o) => `${esc(o.emp_no)} ${esc(o.name)}（${esc(o.unit)}）`).join('、') || '—'}</div>
        <div class="card-row"><button type="button" class="btn btn-primary" data-act="needs-assign" data-i="${i}">指定</button></div>
      </div>`).join('');
  }

  function candHtml() {
    const rows = data.candidates || [];
    if (!rows.length) return '<div class="card" data-role="cm-empty"><p class="text-muted">沒有候選新人</p></div>';
    return `<div class="card"><p class="text-muted">這些人在打卡系統是在職，但管理系統找不到同名同仁。先確認是不是真人（排除測試帳號、錯字），再按「建立」補進同仁名單。</p></div>` + rows.map((x, i) => `
      <div class="card stack" data-role="cand-row" data-key="${esc(x.key)}">
        <div class="card-row"><div class="card-title">${esc(x.name)}</div></div>
        <div class="text-muted">打卡：${(x.entries || []).map((e) => `${esc(e.store_code)}:${esc(e.emp_id)}`).join('、')}</div>
        <div class="card-row"><button type="button" class="btn btn-primary" data-act="cand-create" data-i="${i}">建立同仁</button>
          <button type="button" class="btn btn-secondary" data-act="cand-dismiss" data-i="${i}">排除</button></div>
      </div>`).join('');
  }

  function oldHomeHtml() {
    const rows = alerts.transfer_ask || [];
    if (!rows.length) return '<div class="card" data-role="cm-empty"><p class="text-muted">沒有待決定的舊主店</p></div>';
    return `<div class="card"><p class="text-muted">這些同仁調店後，舊主店變成「支援」。要不要把舊店的打卡停掉？</p></div>` + rows.map((x, i) => `
      <div class="card stack" data-role="oldhome-row">
        <div class="card-row"><div class="card-title">${esc(x.name || '')}　${esc(x.emp_no)}</div><span class="text-muted">舊主店 ${esc(x.store_code)}</span></div>
        <div class="card-row"><button type="button" class="btn btn-danger" data-act="old-stop" data-i="${i}">停用舊店打卡</button>
          <button type="button" class="btn btn-secondary" data-act="old-keep" data-i="${i}">保留（當支援）</button></div>
      </div>`).join('');
  }

  function jobsHtml() {
    const rows = alerts.outbox_failed || [];
    if (!rows.length) return '<div class="card" data-role="cm-empty"><p class="text-muted">沒有失敗的待辦單</p></div>';
    return rows.map((x, i) => `
      <div class="card stack" data-role="job-row" data-job="${esc(x.job_id)}">
        <div class="card-row"><div class="card-title">${esc(x.emp_no || '')} ${esc(jobKindText(x.kind))}</div><span class="tag tag-danger">失敗（試了 ${esc(x.tries)} 次）</span></div>
        <div class="text-muted">${esc(x.store_code || '')}｜${esc(x.last_error || '')}</div>
        ${isDupAdd(x.kind, x.last_error) ? `<p class="field-hint" data-role="job-hint">${esc(permanentHint(x.kind, x.last_error, true, x.transfer))}</p>` : ''}
        <div class="card-row"><button type="button" class="btn btn-primary" data-act="job-retry" data-i="${i}">重試</button>
          <button type="button" class="btn btn-secondary" data-act="job-cancel" data-i="${i}">結案</button></div>
      </div>`).join('');
  }

  function payDiffHtml() {
    const rows = alerts.payroll_diff || [];
    const miss = alerts.payroll_check_missing || [];
    const head = `<div class="card"><p class="text-muted">薪資主檔（薪酬管理 → 員工設定）每一筆在職的工號，都要對得到打卡名冊上同一個人。對不上時，這位同仁的打卡工時進不了薪資。這裡只提醒，不會擋任何操作；改好後隔天自動消失。</p></div>`;
    const missHtml = miss.length ? `<div class="card" data-role="paydiff-missing"><div class="card-title">這次沒檢查到</div>
        <p class="text-muted">${miss.map((m) => esc(m.store_name || m.store_code)).join('、')} 這次沒讀到薪資主檔，下面顯示的是上次的結果，不代表沒問題。${miss.some((m) => m.at) ? '（上次檢查：' + esc(miss.filter((m) => m.at).map((m) => m.at)[0]) + '）' : ''}</p></div>` : '';
    if (!rows.length) return head + missHtml + '<div class="card" data-role="cm-empty"><p class="text-muted">薪資主檔和打卡名冊目前沒有對不上的</p></div>';
    return head + missHtml + rows.map((x) => {
      const t = payDiffText(x);
      return `<div class="card stack" data-role="paydiff-row" data-kind="${esc(x.kind || 'name')}" data-store="${esc(x.store_code)}" data-emp-id="${esc(x.emp_id)}">
        <div class="card-row"><div class="card-title">${esc(t.title)}</div><span class="tag tag-warn">${esc(x.emp_id)}</span></div>
        <div>${esc(t.what)}</div>
        <div class="text-muted">${esc(t.fix)}</div>
        ${t.note ? `<div class="text-muted">${esc(t.note)}</div>` : ''}
      </div>`;
    }).join('');
  }

  function draw() {
    const counts = { paydiff: (alerts.payroll_diff || []).length, all: (data.suggested || []).length + (data.confirmed || []).length, needs: (data.needs_hq || []).length, cand: (data.candidates || []).length, oldhome: (alerts.transfer_ask || []).length, jobs: (alerts.outbox_failed || []).length };
    const head = isHq
      ? `<div class="card stack" data-role="cm-head">
          <div class="card-row"><div class="card-title">打卡對照</div><span class="text-muted">已生效 ${esc(data.confirmed_count)} 筆${data.built_at ? `｜上次建立 ${esc(data.built_at)}` : ''}</span></div>
          <p class="text-muted">把打卡系統裡的人，一對一對到管理系統的同仁。同一個人同一家店只能有一個生效編號。</p>
          <div class="card-row"><button type="button" class="btn btn-primary" data-act="build" data-role="build">建立打卡對照</button></div>
          <div class="cmr-tabs" data-role="cm-tabs">${HQ_TABS.map(([k, n]) => `<button type="button" class="cmr-tag${k === tab ? ' is-on' : ''}" data-act="tab" data-t="${k}" data-role="cm-tab" aria-pressed="${k === tab}">${n}${counts[k] ? ` ${counts[k]}` : ''}</button>`).join(' ')}</div>
        </div>`
      : `<div class="me-head" data-role="cm-head"><b>打卡對照</b></div>
          <p class="me-note">打卡系統裡的人，系統猜他是你單位的哪位同仁。請核對：是本人按「對」，不是按「不對」（會轉給總部處理）。</p>`;
    const bodyHtml = !isHq ? suggestedHtml() : ({ all: suggestedHtml, needs: needsHtml, cand: candHtml, oldhome: oldHomeHtml, jobs: jobsHtml, paydiff: payDiffHtml }[tab] || suggestedHtml)();
    const inner = head + `<div data-role="cm-body" data-tab="${esc(tab)}">${bodyHtml}</div>`;
    // 店長版（我的資料 → 打卡對照）套「我的資料」共用外觀（只換外觀、版面邏輯與按鈕不動）；總部版照舊
    el.innerHTML = isHq ? `<style>${CM_CSS}</style>` + inner : `<style>${ME_CSS}</style><div class="me-root" data-role="cm-root">${inner}</div>`;
  }

  async function act(fn) {
    const ok = await fn();
    if (ok !== false && alive) await load();
  }

  async function decide(payload, okMsg) {
    const r = await callBusy(ctx, mod, 'clockMapDecide', payload);
    if (!r || !r.ok) { ctx.ui.toast((r && r.error) || '操作失敗', 'danger'); return false; }
    ctx.ui.toast(r.data && r.data.escalated ? '已轉給總部處理' : okMsg, 'ok');
    return true;
  }

  async function assignDialog(entries, options, title) {
    const optList = (options || []).map((o) => `<option value="${esc(o.emp_no)} ${esc(o.name)}"></option>`).join('');
    const body = domOf(`${entries.length > 1 ? `<div class="field"><label class="field-label" for="as-entry">哪一個打卡編號</label><select class="input" id="as-entry">
        ${entries.map((e, i) => `<option value="${i}">${esc(e.store_code)}:${esc(e.emp_id)}</option>`).join('')}</select></div>` : `<p>打卡編號：<b>${esc(entries[0].store_code)}:${esc(entries[0].emp_id)}</b></p>`}
      <div class="field"><label class="field-label" for="as-emp">指給哪位同仁（DZY 編號）</label>
        <input class="input" id="as-emp" list="as-opts" placeholder="DZY001" autocomplete="off"><datalist id="as-opts">${optList}</datalist></div>
      <div class="field"><label class="field-label" for="as-role">這是他的</label><select class="input" id="as-role">
        <option value="">維持原本</option><option value="home">主店</option><option value="support">支援店</option></select></div>`);
    const v = await ctx.ui.dialog({ title, body, actions: [CANCEL, { label: '確認指定', value: 'ok', variant: 'primary' }] });
    if (v !== 'ok') return null;
    const emp = (body.querySelector('#as-emp').value.match(/DZY\d+/i) || [''])[0].toUpperCase();
    if (!emp) { ctx.ui.toast('請輸入同仁的 DZY 編號', 'warn'); return null; }
    const sel = body.querySelector('#as-entry');
    return { entry: entries[sel ? Number(sel.value) : 0], emp_no: emp, role: body.querySelector('#as-role').value };
  }

  async function onClick(e) {
    const btn = e.target && e.target.closest ? e.target.closest('[data-act]') : null;
    if (!btn) return;
    const a = btn.getAttribute('data-act');
    const i = Number(btn.getAttribute('data-i'));
    const store = btn.getAttribute('data-store');
    const eid = btn.getAttribute('data-eid');
    if (a === 'tab') { tab = btn.getAttribute('data-t'); draw(); return; }
    if (a === 'cm-yes') return act(() => decide({ store_code: store, emp_id: eid, decision: 'confirm' }, '已確認'));
    if (a === 'cm-no') {
      if (!(await ctx.ui.confirm('確定不是這位同仁？這筆會轉給總部處理。'))) return;
      return act(() => decide({ store_code: store, emp_id: eid, decision: 'reject' }, '已退回'));
    }
    if (a === 'cm-drop') {   // 2026-11-13：總部移除已確認的對照（後端 clockMapDecide reject；總部不限狀態）
      const who = btn.getAttribute('data-name') || '';
      const at = btn.getAttribute('data-store-name') || store;
      if (!(await ctx.ui.confirm(`確定移除？${at} 的打卡編號 ${eid} 之後不再算是 ${who} 的，薪資也不會再從這家店帶他的時數（最多 6 小時後生效）。`))) return;
      return act(() => decide({ store_code: store, emp_id: eid, decision: 'reject' }, '已移除'));
    }
    if (a === 'cm-home') {
      const emp = btn.getAttribute('data-emp');
      if (!(await ctx.ui.confirm(`要把 ${emp} 的主店指定為 ${store} 嗎？（只改主店／支援店標記，不會動打卡系統）`))) return;
      return act(async () => {
        const r = await callBusy(ctx, mod, 'clockSetHome', { emp_no: emp, store_code: store });
        if (!r || !r.ok) { ctx.ui.toast((r && r.error) || '指定失敗', 'danger'); return false; }
        ctx.ui.toast('已指定主店', 'ok');
        return true;
      });
    }
    if (a === 'cm-assign') {
      const r = await assignDialog([{ store_code: store, emp_id: eid }], [], `指定 ${store}:${eid}`);
      if (!r) return;
      return act(() => decide(Object.assign({ store_code: r.entry.store_code, emp_id: r.entry.emp_id, decision: 'confirm', emp_no: r.emp_no }, r.role ? { role: r.role } : {}), '已指定'));
    }
    if (a === 'needs-assign') {
      const x = (data.needs_hq || [])[i];
      if (!x) return;
      const r = await assignDialog(x.entries || [], x.options || [], `指定 ${x.name}`);
      if (!r) return;
      return act(() => decide(Object.assign({ store_code: r.entry.store_code, emp_id: r.entry.emp_id, decision: 'confirm', emp_no: r.emp_no }, r.role ? { role: r.role } : {}), '已指定'));
    }
    if (a === 'build') {
      if (!(await ctx.ui.confirm('要重新讀取六家店的打卡名冊、建立對照嗎？已確認的不會被動到。'))) return;
      const r = await callBusy(ctx, mod, 'clockMapBuild', {});
      if (!r || !r.ok) { ctx.ui.toast((r && r.error) || '前置檢查沒過，無法建立', 'danger'); return; }
      if (isDryRunResult(r)) { ctx.ui.toast('試跑模式，未寫入（不會建立對照）', 'warn'); return; }
      ctx.ui.toast('已送出，正在建立對照…', 'ok');
      const res = await pollJob(() => call(ctx, mod, 'clockJobStatus', { job_id: r.data.job_id }), { shouldStop: () => !alive });
      if (!alive) return;
      ctx.ui.toast(res.status === 'done' ? '對照建立完成' : res.status === 'failed' ? '建立失敗，請看「待辦單」' : '還在跑，稍後重新整理看結果', res.status === 'done' ? 'ok' : 'warn');
      await load();
      return;
    }
    if (a === 'cand-create') {
      const x = (data.candidates || [])[i];
      if (!x) return;
      return act(() => createCandidate(x));
    }
    if (a === 'cand-dismiss') {
      const x = (data.candidates || [])[i];
      if (!x || !(await ctx.ui.confirm(`排除「${x.name}」？之後重建對照不會再出現（用在測試帳號或錯字）。`))) return;
      return act(async () => {
        const r = await callBusy(ctx, mod, 'clockCandidateDismiss', { candidate_key: x.key });
        if (!r || !r.ok) { ctx.ui.toast((r && r.error) || '排除失敗', 'danger'); return false; }
        ctx.ui.toast('已排除', 'ok');
        return true;
      });
    }
    if (a === 'old-stop' || a === 'old-keep') {
      const x = (alerts.transfer_ask || [])[i];
      if (!x) return;
      const stop = a === 'old-stop';
      if (stop && !(await ctx.ui.confirm(`停用 ${x.emp_no} 在 ${x.store_code} 的打卡？`))) return;
      return act(async () => {
        const r = await callBusy(ctx, mod, 'clockOldHomeDecide', { emp_no: x.emp_no, store_code: x.store_code, deactivate: stop });
        if (!r || !r.ok) { ctx.ui.toast((r && r.error) || '操作失敗', 'danger'); return false; }
        ctx.ui.toast(stop ? '已排停用' : '已保留', 'ok');
        return true;
      });
    }
    if (a === 'job-retry') {
      const x = (alerts.outbox_failed || [])[i];
      if (!x) return;
      return act(async () => {
        const r = await callBusy(ctx, mod, 'clockOutboxRetry', { job_id: x.job_id });
        if (!r || !r.ok) { ctx.ui.toast((r && r.error) || '重試失敗', 'danger'); return false; }
        ctx.ui.toast('已重新排隊', 'ok');
        return true;
      });
    }
    if (a === 'job-cancel') {
      const x = (alerts.outbox_failed || [])[i];
      if (!x) return;
      const body = domOf(`<p>確定這筆「${esc(jobKindText(x.kind))}」不用做了？結案後就不再重試，首頁紅燈會消失。</p>
        <div class="field"><label class="field-label" for="jc-reason">結案原因（必填）</label><input class="input" id="jc-reason" maxlength="100"></div>`);
      const v = await ctx.ui.dialog({ title: `結案 ${x.emp_no || ''}`, body, actions: [CANCEL, { label: '結案', value: 'ok', variant: 'danger' }] });
      if (v !== 'ok') return;
      const reason = body.querySelector('#jc-reason').value.trim();
      if (!reason) { ctx.ui.toast('請填結案原因', 'warn'); return; }
      return act(async () => {
        const r = await callBusy(ctx, mod, 'clockOutboxCancel', { job_id: x.job_id, reason });
        if (!r || !r.ok) { ctx.ui.toast((r && r.error) || '結案失敗', 'danger'); return false; }
        ctx.ui.toast('已結案', 'ok');
        return true;
      });
    }
    return undefined;
  }

  async function createCandidate(x) {
    const org = env.org || { brands: [], units: [], depts: [], titles: [] };
    const body = domOf(`<p>為「<b>${esc(x.name)}</b>」建立同仁（未開通，沒有手機；他之後自己認領）。</p>${orgFieldsHtml('cc')}
      <div class="field"><label class="field-label" for="cc-hire">到職日（選填）</label><input class="input" id="cc-hire" type="date"></div>`);
    bindOrgFields(body, 'cc', org, {});
    const v = await ctx.ui.dialog({ title: '建立候選新人', body, actions: [CANCEL, { label: '建立', value: 'ok', variant: 'primary' }] });
    if (v !== 'ok') return false;
    const o = readOrgFields(body, 'cc');
    if (!o.unit || !o.title) { ctx.ui.toast('請選單位與職稱', 'warn'); return false; }
    const payload = { candidate_key: x.key, unit: o.unit, title: o.title };
    if (o.dept) payload.dept = o.dept;
    const hd = body.querySelector('#cc-hire').value;
    if (hd) payload.hire_date = hd;
    const r = await callBusy(ctx, mod, 'clockCandidateCreate', payload);
    if (!r || !r.ok) { ctx.ui.toast((r && r.error) || '建立失敗', 'danger'); return false; }
    ctx.ui.toast(`已建立 ${r.data.emp_no}`, 'ok');
    return true;
  }

  el.addEventListener('click', onClick);
  load();
  return () => { alive = false; el.removeEventListener('click', onClick); };
}

// ============================================================
// 「我的資料」共用外觀（2026-12-22 改外觀，只改畫面）：工具列、帶數字的標籤、一人一列、「⋯」選單、單位通訊錄列、個人資料身分卡
// 模組自己注入樣式（模組不能改 platform/css），class 一律 me- 前綴、只作用在 .me-root 底下；
// 字級＝設計 px × var(--fz)，顏色取管理系統 token。views/profile.js、unit.js、review.js 也用這一份（import ME_CSS）。
// ============================================================

const MH = 'var(--hairline, var(--line))';

export const ME_CSS = `
.me-root{display:flex;flex-direction:column;gap:12px;min-width:0}
.me-root *{box-sizing:border-box}
.me-root [hidden]{display:none!important}
.me-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.me-muted{color:var(--muted)}
.me-nw{white-space:nowrap}
[data-role="team-applies"]+div .me-root{margin-top:18px}
.me-note{margin:0;font-size:calc(13px * var(--fz));color:var(--muted);overflow-wrap:anywhere}
.me-head{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap}
.me-head b{font-size:calc(17px * var(--fz))}
.me-empty{padding:22px 16px;text-align:center;color:var(--muted)}
.me-pad{padding:14px 16px}

/* ---- 工具列：搜尋、下拉、帶數字的標籤，右邊主要按鈕 ---- */
.me-bar{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.me-sp{flex:1 1 0;min-width:0}
.me-searchw{position:relative;display:inline-flex;width:300px;max-width:100%;color:var(--muted)}
.me-searchw svg{position:absolute;left:11px;top:50%;width:16px;height:16px;margin-top:-8px;pointer-events:none}
.me-search{width:100%;height:38px;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink);font:inherit;font-size:calc(15px * var(--fz));padding:0 12px 0 34px;min-width:0}
.me-search::placeholder{color:var(--muted);opacity:1}
.me-selw{position:relative;display:inline-flex;min-width:0;max-width:100%}
.me-selw::after{content:"";position:absolute;right:13px;top:50%;width:7px;height:7px;border:solid var(--muted);border-width:0 1.5px 1.5px 0;transform:translateY(-70%) rotate(45deg);pointer-events:none}
.me-sel{appearance:none;-webkit-appearance:none;height:38px;max-width:100%;min-width:0;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink);font:inherit;font-size:calc(15px * var(--fz));font-weight:600;padding:0 34px 0 12px;cursor:pointer;text-overflow:ellipsis}
.me-seg{display:inline-flex;gap:2px;padding:3px;border-radius:11px;background:color-mix(in srgb, var(--ink) 8%, transparent);min-width:0;max-width:100%}
.me-sg{appearance:none;-webkit-appearance:none;flex:0 1 auto;min-width:0;height:34px;padding:0 14px;border:0;border-radius:8px;background:transparent;color:var(--muted);font:inherit;font-size:calc(14.5px * var(--fz));font-weight:600;white-space:nowrap;cursor:pointer}
.me-sg:hover{color:var(--ink)}
.me-sg.is-on{background:var(--card);color:var(--ink);box-shadow:0 1px 2px rgba(0,0,0,.14)}
.me-search:focus-visible,.me-sel:focus-visible,.me-sg:focus-visible,.me-dots:focus-visible,.me-mi:focus-visible,.me-tel:focus-visible{outline:2px solid var(--brand);outline-offset:1px}
.me-add{height:38px;white-space:nowrap}

/* ---- 名單卡與一人一列的表格 ---- */
.me-card{background:var(--card);border-radius:14px;box-shadow:var(--shadow);min-width:0}
.me-table{width:100%;table-layout:auto;border-collapse:collapse}
.me-table th{text-align:left;font-size:calc(12.5px * var(--fz-tbl));color:var(--muted);font-weight:600;padding:10px 12px;border-bottom:1px solid ${MH}}
.me-table td{padding:10px 12px;border-bottom:1px solid ${MH};vertical-align:middle;overflow-wrap:anywhere}
.me-table tbody tr:last-child td{border-bottom:0}
.me-table .c-emp{color:var(--muted);white-space:nowrap;width:1%}
.me-table .c-name{white-space:nowrap;font-weight:700}
.me-table .c-hire{white-space:nowrap;color:var(--muted);font-size:calc(13.5px * var(--fz-tbl))}
.me-table .c-status .tag{margin-right:4px}
.me-i-hire,.me-hire-only{display:none}
/* 側邊欄佔掉 252px，視窗 1280 以下表格放不下第七欄：到職日改回選單裡（跟手機一樣） */
@media (max-width: 1280px){
  .me-table .c-hire{display:none}
  .me-i-hire{display:block}
  .me-hire-only{display:block}
}
.me-table .c-act{width:1%;text-align:right;position:relative;padding-left:0}
.me-table .c-br{display:none}
.me-table .c-none{text-align:center;color:var(--muted);padding:26px 12px}
.me-dots{width:34px;height:34px;border:0;border-radius:8px;background:none;color:var(--muted);font:inherit;font-size:calc(20px * var(--fz));line-height:1;letter-spacing:1px;cursor:pointer}
.me-dots:hover,.me-dots[aria-expanded="true"]{background:${MH};color:var(--ink)}
.me-menu{position:absolute;right:8px;top:calc(100% - 6px);z-index:30;display:flex;flex-direction:column;min-width:184px;max-width:260px;padding:6px;border:1px solid var(--line);border-radius:12px;background:var(--card);box-shadow:var(--shadow-float);text-align:left;font-size:calc(15px * var(--fz))}
.me-menu.is-up{top:auto;bottom:calc(100% - 6px)}
.me-menu.is-fit{overflow-y:auto;overscroll-behavior:contain}
.me-mi-info{padding:6px 10px 8px;margin-bottom:4px;border-bottom:1px solid ${MH};font-size:calc(13px * var(--fz));color:var(--muted);overflow-wrap:anywhere;white-space:normal}
.me-mi-none{padding:8px 10px;font-size:calc(13px * var(--fz));color:var(--muted);white-space:normal}
.me-mi{appearance:none;-webkit-appearance:none;height:42px;padding:0 12px;border:0;border-radius:8px;background:none;color:var(--ink);font:inherit;font-size:calc(15px * var(--fz));text-align:left;white-space:nowrap;cursor:pointer}
.me-mi:hover{background:color-mix(in srgb, var(--ink) 7%, transparent)}
.me-mi.is-danger{color:var(--danger)}

/* ---- 單位通訊錄：一人一列，生日、地址點開才看 ---- */
.me-ul{display:flex;flex-direction:column}
.me-ur{border-bottom:1px solid ${MH};min-width:0}
.me-ur:last-child{border-bottom:0}
.me-urs{display:flex;align-items:center;gap:12px;padding:12px 16px;list-style:none;min-width:0}
.me-urs::-webkit-details-marker{display:none}
details.me-ur > .me-urs{cursor:pointer}
details.me-ur > .me-urs::after{content:"";flex:0 0 auto;width:7px;height:7px;border:solid var(--muted);border-width:0 1.5px 1.5px 0;transform:rotate(45deg);margin:-3px 2px 0 0}
details.me-ur[open] > .me-urs::after{transform:rotate(-135deg);margin-top:3px}
.me-un{flex:1 1 0;min-width:0;overflow-wrap:anywhere}
.me-un b{font-weight:700}
.me-un .me-muted{font-size:calc(13.5px * var(--fz))}
.me-tel{flex:0 0 auto;color:var(--brand);font-weight:600;white-space:nowrap;text-decoration:none}
.me-ph{flex:0 0 auto;color:var(--muted)}
.me-urd{display:grid;gap:4px;padding:0 16px 12px;font-size:calc(14.5px * var(--fz));overflow-wrap:anywhere}
.me-sect{font-weight:700;font-size:calc(16px * var(--fz));padding:4px 2px 0}
.me-rs{border-bottom:1px solid ${MH}}
.me-rs:last-child{border-bottom:0}
.me-rs > summary{display:flex;align-items:center;gap:10px;padding:12px 16px;cursor:pointer;list-style:none}
.me-rs > summary::-webkit-details-marker{display:none}
.me-rs > summary::after{content:"";margin-left:auto;width:7px;height:7px;border:solid var(--muted);border-width:0 1.5px 1.5px 0;transform:rotate(45deg)}
.me-rs[open] > summary::after{transform:rotate(-135deg)}

.me-cmr{padding:12px 16px;gap:6px}
.me-cmr .card-title{font-size:calc(16px * var(--fz))}

/* ---- 個人資料：左身分卡、右「我能用的功能」 ---- */
.me-two{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px;align-items:start}
.me-col{display:flex;flex-direction:column;gap:16px;min-width:0}
.me-slot:empty{display:none}
.me-idh{display:flex;align-items:center;gap:14px;padding:20px 22px 10px}
.me-av{flex:0 0 auto;width:56px;height:56px;border-radius:50%;display:grid;place-items:center;background:var(--brand-light, #e8f0fb);color:var(--brand);font-size:calc(22px * var(--fz));font-weight:700}
.me-nm{font-size:calc(22px * var(--fz));font-weight:700;overflow-wrap:anywhere}
.me-sb{font-size:calc(14px * var(--fz));color:var(--muted);overflow-wrap:anywhere}
.me-kv{margin:0;padding:6px 22px 16px}
.me-kvr{display:flex;gap:14px;padding:6px 0;font-size:calc(15px * var(--fz))}
.me-kvr dt{flex:0 0 5em;color:var(--muted);margin:0}
.me-kvr dd{flex:1 1 0;min-width:0;margin:0;overflow-wrap:anywhere}
.me-idn{padding:0 22px 12px}
.me-idf{display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap;padding:14px 22px;border-top:1px solid ${MH}}
.me-edit{padding:18px 22px}
.me-ph2{padding:16px 20px;font-weight:700;font-size:calc(17px * var(--fz))}
.me-pg{padding:12px 20px 14px;border-top:1px solid ${MH}}
.me-pgt{font-size:calc(13px * var(--fz));color:var(--muted);font-weight:600;margin-bottom:8px}
.me-chips{display:flex;flex-wrap:wrap;gap:8px}
.me-chip{display:inline-flex;align-items:baseline;flex-wrap:wrap;gap:2px 8px;padding:5px 12px;border-radius:12px;background:color-mix(in srgb, var(--ink) 6%, transparent);font-size:calc(14.5px * var(--fz));overflow-wrap:anywhere;min-width:0;max-width:100%}
.me-chip small{font-size:calc(12px * var(--fz));color:var(--muted)}
.me-pf{padding:12px 20px 16px;border-top:1px solid ${MH}}

/* ---- 手機（≤860px，跟殼的手機斷點一致）：一人一列、不要一人一大段 ---- */
@media (max-width: 860px){
  .me-sp{display:none}
  .me-searchw{flex:1 1 0;width:auto}
  .me-sel,.me-search{font-size:calc(16px * var(--fz))}
  .me-seg{order:3;flex:1 1 100%;overflow-x:auto}
  .me-sg{flex:1 1 auto;padding:0 10px}
  .me-add{flex:0 0 auto;padding:0 14px}
  .me-card.is-list{background:none;box-shadow:none;border-radius:0}
  .me-table thead{display:none}
  .me-table tbody{display:flex;flex-direction:column;gap:8px}
  .me-table tbody tr{position:relative;display:flex;flex-wrap:wrap;align-items:center;gap:0;padding:10px 12px;background:var(--card);border-radius:12px;box-shadow:var(--shadow)}
  .me-table td{display:block;padding:0;border:0;min-width:0;width:auto}
  .me-table .c-name{order:1;flex:1 1 0;white-space:normal}
  .me-table .c-status{order:2;margin-left:8px}
  .me-table .c-status:empty{display:none}
  .me-table .c-act{order:3;position:static;width:auto;padding:0;margin-right:-6px;margin-left:4px}
  .me-table .c-br{display:block;order:4;flex:0 0 100%;height:0}
  .me-table .c-emp,.me-table .c-title,.me-table .c-unit{font-size:calc(13.5px * var(--fz));color:var(--muted)}
  .me-table .c-emp{order:5;width:auto}
  .me-table .c-title{order:6}
  .me-table .c-unit{order:7}
  .me-table .c-title::before,.me-table .c-unit::before{content:"・";margin:0 5px}
  .me-table .c-none{flex:1 1 100%;order:1}
  .me-menu{right:10px;top:44px}
  .me-menu.is-up{top:auto;bottom:calc(100% - 4px)}
  .me-table .c-hire{display:none}
  .me-i-hire{display:block}
  .me-hire-only{display:block}
  .me-mi{height:46px}
  .me-two{grid-template-columns:minmax(0,1fr)}
  .me-idh{padding:16px 16px 8px}
  .me-kv{padding:4px 16px 14px}
  .me-idn{padding:0 16px 10px}
  .me-idf{padding:12px 16px}
  .me-idf .btn{flex:1 1 auto;min-height:44px}
  .me-edit{padding:16px}
  .me-ph2{padding:14px 16px}
  .me-pg{padding:12px 16px 12px}
  .me-pf{padding:12px 16px 14px}
  .me-urs{padding:12px}
  .me-urd{padding:0 12px 12px}
}
`.replace(/\/\*[\s\S]*?\*\//g, '');

// 管理系統帳號狀態：字樣與人資「同仁名單」（modules/staff/views/list.js statusHtml）完全相同，不發明新字；
// 2026-12-22 起只標不正常的（還沒開通、待確認、已退回、停用），已開通與在職不寫
export function acctStatusHtml(p) {
  if (p.status === 'pending') return '<span class="tag tag-warn" data-role="acct-tag" data-status="pending">待確認</span>';
  if (p.status === 'unclaimed') return '<span class="tag tag-warn" data-role="acct-tag" data-status="unclaimed">還沒開通</span>';
  if (p.status === 'rejected') return '<span class="tag tag-danger" data-role="acct-tag" data-status="rejected">已退回</span>';
  if (p.status === 'disabled') return `<span class="tag" data-role="acct-tag" data-status="disabled">停用${p.last_day ? '・' + esc(leaveLabel(p.last_day)) : ''}</span>`;
  return '';
}

/** 還沒開通管理系統帳號＝未開通、待確認、已退回（已開通、已停用不算）；沒帶 status 的舊回應不算 */
export function isUnopened(p) { return p.status === 'unclaimed' || p.status === 'pending' || p.status === 'rejected'; }

const SEARCH_SVG = '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M13 13l4.5 4.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';

/** 「⋯」選單裡的動作（依 personActions；data-act、標題與改版前每顆按鈕逐字相同） */
export function clockMenuItemsHtml(p, viewer) {
  const a = personActions(p, viewer);
  const it = (act, label, cls) => `<button type="button" class="me-mi${cls ? ' ' + cls : ''}" role="menuitem" data-act="${act}" data-emp="${esc(p.emp_no)}">${label}</button>`;
  const out = [];
  if (a.leave) out.push(it('leave', p.last_day ? '改離職日' : '登記離職', 'is-danger'));
  if (a.cancelLeave) out.push(it('leave-cancel', '撤銷離職'));
  if (a.link) out.push(it('link', '顯示打卡連結'));
  if (a.rename) out.push(it('rename-clock', '改名'));
  if (a.reinstate) out.push(it('reinstate', '復職'));
  if (a.addHome) out.push(it('add-home', '在主店建打卡帳號'));
  return out.join('');
}

// ============================================================
// 店長「我的單位」：staffUnitList（沒有手機、生日、地址）
// 2026-12-22 改外觀（只改畫面）：上面一排（搜尋、單位、在職／還沒開通／已離職標籤、新增同仁），一人一列（編號、姓名、職稱、單位、狀態），
//   狀態只標不正常的，改名、登記離職等動作收進每列「⋯」。後端範圍、欄位、每個動作送出的請求都沒動。
// ============================================================

/**
 * 「我的單位」搜尋框打字。做法照抄 modules/remit/style.js 的 bindSearch（只留這一頁需要的；模組之間不互相引用）。
 * draw() 整塊重畫會換掉輸入框，注音組字中不能畫。選完字：字立刻記下，重畫排到下一輪——組字常是「點別的地方」
 * 結束的，當場重畫會換掉正被按住的元素，那一下就沒了；所以按著滑鼠／手指、剛按開下拉時都先不畫。
 * busy()：draw() 開頭用。組字中回 true（選完字那次一起補畫）；回 false＝這次就畫了，排著的那次取消。
 */
function bindTeamSearch(el, set, draw) {
  const doc = typeof document !== 'undefined' && typeof document.addEventListener === 'function' ? document : null;
  const boxNow = () => el.querySelector('[data-role="team-search"]');
  let box = null;    // 正在組字的輸入框
  let due = false;   // 有一次重畫排著
  let timer = 0;
  let down = false;  // 滑鼠／手指／筆按著
  let sel = null;    // 剛按開的下拉：重畫會把它關掉
  const composing = () => !!box && boxNow() === box;   // 輸入框已經不在畫面上就不算
  const later = () => { if (due) { clearTimeout(timer); timer = setTimeout(flush, 0); } };
  function flush() {
    if (!due || down || sel || composing()) return;
    due = false;
    if (!boxNow()) return;   // 畫面已經換成「讀取中」或錯誤訊息
    // 焦點已經移到別的控制項（Tab）：重畫後留在原本那個
    const a = doc && doc.activeElement;
    const key = a && el.contains && el.contains(a) && ['data-seg', 'data-emp', 'data-role'].find((n) => a.hasAttribute(n));
    draw();
    if (key && a.getAttribute(key) !== 'team-search') {
      const same = el.querySelector(`${a.tagName.toLowerCase()}[${key}="${a.getAttribute(key)}"]`);
      if (same) same.focus({ preventScroll: true });
    }
  }
  const typed = (e) => {
    const t = e.target;
    if (!t || !t.getAttribute || t.getAttribute('data-role') !== 'team-search') return;
    if (e.type === 'compositionstart') { box = t; return; }
    if (e.type === 'input' && (e.isComposing || box === t)) return;
    box = null;
    set(t.value || '');
    if (e.type === 'compositionend') { due = true; later(); return; }
    if (!due) draw();   // 剛選完字、重畫還排著：交給它
  };
  const other = (e) => {
    if (e.type === 'mousedown') { down = true; sel = (e.target && e.target.closest && e.target.closest('select')) || null; return; }
    if (e.type === 'change' || e.type === 'focusout') { if (e.target !== sel) return; sel = null; } else down = false;
    later();
  };
  const types = ['input', 'compositionstart', 'compositionend'];
  const docTypes = ['mousedown', 'mouseup', 'pointerup', 'pointercancel', 'dragend', 'contextmenu', 'keydown', 'change', 'focusout'];
  types.forEach((n) => el.addEventListener(n, typed));
  if (doc) docTypes.forEach((n) => doc.addEventListener(n, other, true));
  return {
    busy: () => { if (composing()) return true; due = false; return false; },
    stop: () => {
      clearTimeout(timer);
      types.forEach((n) => el.removeEventListener(n, typed));
      if (doc) docTypes.forEach((n) => doc.removeEventListener(n, other, true));
    }
  };
}

/** env = { ctx, mod, viewer }；店長版名單，含新增、離職、打卡連結 */
export function mountTeam(el, env) {
  const { ctx, mod, viewer } = env;
  const f = (ctx.params && ctx.params.f) || '';
  let alive = true;
  let people = [];
  let unitName = '';
  let unit = '';
  let isAll = false;     // 總部／admin：後端回全部單位（沒有單一所屬單位）
  let filterUnit = '';   // 全部單位時的單位篩選
  let myUnits = [];      // 管兩家以上（兼任店長）時後端回 [{code,name}]，畫門市切換
  let pickUnit = '';     // 目前切換到的門市（空＝後端預設第一家）
  let seg = 'work';      // 標籤：work 在職｜unopened 還沒開通｜left 已離職
  let q = '';            // 搜尋姓名、編號
  let menuEmp = '';      // 打開「⋯」選單的那一位
  let org = { brands: [], units: [], depts: [], titles: [] };
  let failed = [];
  el.innerHTML = '<div class="card"><p class="text-muted">讀取中…</p></div>';

  async function load() {
    const [r, o, a] = await Promise.all([call(ctx, mod, 'staffUnitList', pickUnit ? { unit: pickUnit } : {}), call(ctx, mod, 'orgOptions', {}), call(ctx, mod, 'clockAlerts', {})]);
    if (!alive) return;
    if (!r || !r.ok) { el.innerHTML = `<div class="card"><p data-role="store-lead-only">${esc(storeLeadOnlyText(r) || (r && r.error) || '讀不到單位名單')}</p></div>`; return; }
    people = r.data.people || [];
    isAll = !r.data.unit;
    unit = r.data.unit || (people[0] && people[0].unit) || '';
    myUnits = Array.isArray(r.data.units) ? r.data.units : [];
    if (o && o.ok) org = o.data;
    unitName = r.data.unit_name || (people.find((p) => p.unit === unit) || {}).unit_name || (org.units.find((u) => u.code === unit) || {}).name || '';
    failed = a && a.ok && a.data ? (a.data.outbox_failed || []) : [];
    if (!unitName) unitName = (org.units.find((u) => u.code === unit) || {}).name || '你的單位';
    menuEmp = '';
    draw();
  }

  // 單位範圍內的人（總部全部單位時看單位篩選），不含標籤、搜尋與提醒篩選：統計用這份
  function inScope() {
    return isAll && filterUnit ? people.filter((p) => p.unit === filterUnit) : people;
  }

  function counts() {
    const scope = inScope();
    const c = { work: 0, unopened: 0, left: 0, unclaimed: 0, pending: 0, rejected: 0 };
    scope.forEach((p) => {
      if (p.status === 'disabled') c.left++; else c.work++;
      if (isUnopened(p)) { c.unopened++; c[p.status]++; }
    });
    return c;
  }

  function visible() {
    let list = inScope();
    if (seg === 'unopened') list = list.filter(isUnopened);
    else if (seg === 'left') list = list.filter((p) => p.status === 'disabled');
    else list = list.filter((p) => p.status !== 'disabled');
    if (f) list = list.filter((p) => personFilter(f, p, ymd(new Date())));
    const k = q.trim().toLowerCase();
    if (k) list = list.filter((p) => String(p.name || '').toLowerCase().indexOf(k) !== -1 || String(p.emp_no || '').toLowerCase().indexOf(k) !== -1);
    return list;
  }

  function titleUnitText() {
    if (!isAll) return unitName;
    if (!filterUnit) return '全部單位';
    return (org.units.find((u) => u.code === filterUnit) || {}).name || filterUnit;
  }

  function unitFilterHtml() {
    if (!isAll) {
      if (myUnits.length < 2) return '';
      return `<span class="me-selw"><select class="me-sel" data-role="unit-switch" aria-label="切換門市">${sortUnits(myUnits, (u) => u.code).map((u) => `<option value="${esc(u.code)}"${u.code === unit ? ' selected' : ''}>${esc(u.name || u.code)}</option>`).join('')}</select></span>`;
    }
    return `<span class="me-selw"><select class="me-sel" data-role="unit-filter" aria-label="單位篩選"><option value="">全部單位</option>${org.units.map((u) => `<option value="${esc(u.code)}"${u.code === filterUnit ? ' selected' : ''}>${esc(u.name)}</option>`).join('')}</select></span>`;
  }

  function segHtml(c) {
    const tabs = [['work', '在職', c.work]];
    if (c.unopened || seg === 'unopened') tabs.push(['unopened', '還沒開通', c.unopened]);
    tabs.push(['left', '已離職', c.left]);
    return `<div class="me-seg" role="group" aria-label="名單分類" data-role="team-seg">${tabs.map(([k, n, v]) =>
      `<button type="button" class="me-sg${k === seg ? ' is-on' : ''}" data-act="seg" data-seg="${k}" data-role="seg-${k}" aria-pressed="${k === seg}">${n} ${v}</button>`).join('')}</div>`;
  }

  function unopenedNoteHtml(c) {
    if (seg !== 'unopened' || !c.unopened) return '';
    const parts = [['unclaimed', '未開通'], ['pending', '待確認'], ['rejected', '已退回']].filter((x) => c[x[0]]).map((x) => `${x[1]} ${c[x[0]]}`).join('・');
    return `<p class="me-note" data-role="unopened-bar"><span data-role="unopened-count"><b>${isAll ? '目前列出的' : '本單位'} ${c.unopened} 位未開通</b>（還沒開通管理系統帳號：${parts}）</span></p>`;
  }

  function menuHtml(p) {
    const clocks = (p.clocks || []).length ? `打卡：${p.clocks.map((c) => `${esc(c.store_name || c.store_code)} ${esc(c.emp_id)}${c.role === 'home' ? '（主店）' : ''}`).join('、')}` : '';
    // 到職日：電腦版直接在列上（到職欄），手機列放不下，改寫在選單最上面（.me-i-hire 只在手機顯示）；打卡編號兩邊都在選單裡
    const info = [p.hire_date ? `<div class="me-i-hire">到職 ${esc(p.hire_date)}</div>` : '', clocks ? `<div>${clocks}</div>` : ''].filter(Boolean).join('');
    const items = clockMenuItemsHtml(p, viewer);
    return `<div class="me-menu" role="menu" data-role="team-menu" data-emp="${esc(p.emp_no)}">${info ? `<div class="me-mi-info${clocks ? '' : ' me-hire-only'}" data-role="team-info">${info}</div>` : ''}${items || '<div class="me-mi-none">這位同仁目前沒有可用的動作</div>'}</div>`;
  }

  // 手機底部分頁列（.m-tabs）實際上緣：量實際矩形（高度會跟字體倍率、iPhone 底部安全區變，不寫死）；電腦版沒有分頁列（display:none、高度 0）→ 視窗高
  function bottomEdge() {
    const vh = window.innerHeight;
    const tabs = document.querySelector('.m-tabs');
    const r = tabs && tabs.getBoundingClientRect ? tabs.getBoundingClientRect() : null;
    return r && r.height > 0 && r.top < vh ? r.top : vh;
  }
  // 手機上方黏住的兩條（頁名列 .m-bar＋接在下面的分頁列 view-nav）下緣；電腦版沒有頁名列＝0
  function topEdge() {
    const rectOf = (sel) => { const n = document.querySelector(sel); return n && n.getBoundingClientRect ? n.getBoundingClientRect() : null; };
    const bar = rectOf('.m-bar');
    if (!bar || !(bar.height > 0)) return 0;
    const nav = rectOf('[data-role="view-nav"]');
    return Math.max(0, bar.bottom, nav && nav.height > 0 ? nav.bottom : 0);
  }

  // 「⋯」選單放哪：先往下；下面放不下（含被底部分頁列蓋住）改往上；上下都放不下就把頁面捲到放得下；
  // 視窗本身比選單還矮才限高、讓選單自己捲。只量位置、不動資料與請求。
  function placeMenu() {
    if (!menuEmp || typeof window === 'undefined' || typeof document === 'undefined' || typeof el.querySelector !== 'function') return;
    const menu = el.querySelector('[data-role="team-menu"]');
    const dots = el.querySelector('[data-act="row-menu"][aria-expanded="true"]');
    if (!menu || !dots || !menu.getBoundingClientRect || !menu.classList) return;
    const gap = 8;
    const fits = () => { const r = menu.getBoundingClientRect(); return r.top >= topEdge() + gap && r.bottom <= bottomEdge() - gap; };
    menu.classList.remove('is-up', 'is-fit');
    menu.style.maxHeight = '';
    if (fits()) return;
    menu.classList.add('is-up');
    if (fits()) return;
    // 上下都放不下：往下放，把頁面往上捲一段（選單是絕對定位，頁面會跟著變長，最後一列也捲得動）
    menu.classList.remove('is-up');
    const r0 = menu.getBoundingClientRect();
    const need = r0.bottom - (bottomEdge() - gap);
    const room = r0.top - (topEdge() + gap);
    if (need > 0 && room > 0 && typeof window.scrollBy === 'function') window.scrollBy(0, Math.min(need, room));
    if (fits()) return;
    // 還是放不下（視窗比選單矮）：選單限高、自己捲
    const r1 = menu.getBoundingClientRect();
    const up = r1.top - (topEdge() + gap) > bottomEdge() - gap - r1.top;
    if (up) menu.classList.add('is-up');
    const avail = Math.floor(up ? dots.getBoundingClientRect().top + 6 - (topEdge() + gap) : bottomEdge() - gap - menu.getBoundingClientRect().top);
    menu.classList.add('is-fit');
    menu.style.maxHeight = Math.max(120, avail) + 'px';
  }

  function statusHtml(p) {
    const a = acctStatusHtml(p);
    // 離職日、打卡停用進度、建檔中：已停用的人離職日已寫在「停用・M/D 離職」裡，不重複（同同仁名單）
    const ct = clockTagsHtml(p.status === 'disabled' ? Object.assign({}, p, { last_day: '' }) : p);
    return [a, ct].filter(Boolean).join(' ');
  }

  function rowHtml(p) {
    const open = menuEmp === p.emp_no;
    return `<tr class="me-r" data-role="team-row" data-emp="${esc(p.emp_no)}" data-status="${esc(p.status || '')}">
      <td class="c-emp">${esc(p.emp_no)}</td>
      <td class="c-name">${esc(p.name)}</td>
      <td class="c-title">${esc(p.title_name || '—')}</td>
      <td class="c-unit">${esc(p.unit_name || '—')}</td>
      <td class="c-hire" data-role="team-hire">${esc(p.hire_date || '—')}</td>
      <td class="c-br"></td>
      <td class="c-status">${statusHtml(p)}</td>
      <td class="c-act"><button type="button" class="me-dots" data-act="row-menu" data-emp="${esc(p.emp_no)}" aria-label="${esc(p.name)} 的更多動作" aria-haspopup="menu" aria-expanded="${open}">⋯</button>${open ? menuHtml(p) : ''}</td>
    </tr>`;
  }

  function searchFocused() {
    try { const a = typeof document !== 'undefined' ? document.activeElement : null; return !!(a && a.getAttribute && a.getAttribute('data-role') === 'team-search'); } catch (e) { return false; }
  }

  function draw() {
    if (search.busy()) return;   // 注音組字中：選完字再畫
    const c = counts();
    if (seg === 'unopened' && !c.unopened) seg = 'work'; // 全開通了（或換單位後沒有）→ 自動回在職，不留空畫面
    const list = visible();
    const hadFocus = searchFocused();
    const caret = hadFocus ? document.activeElement.selectionStart : null;
    // 每筆的下一步可能不同：全部相同就在卡片底下寫一次，不同才逐筆寫
    const hints = failed.map((x) => permanentHint(x.kind, x.last_error, false, x.transfer) || '請通知總部按「重試」；你不用重新新增。');
    const oneHint = hints.every((h) => h === hints[0]);
    const hintP = (h) => `<p class="field-hint">${esc(h)}</p>`;
    const failRows = failed.length ? `<div class="card stack" data-role="team-failed">
        <div class="card-title">打卡待辦單失敗（${failed.length}）</div>
        ${failed.map((x, i) => `<div class="text-muted">${esc(x.emp_no || '')} ${esc(jobKindText(x.kind))}：${esc(x.last_error || '失敗')}</div>${oneHint ? '' : hintP(hints[i])}`).join('')}
        ${oneHint ? hintP(hints[0]) : ''}</div>` : '';
    el.innerHTML = `<style>${ME_CSS}</style><div class="me-root" data-role="team-root">
      <div class="me-head"><b>我的單位｜${esc(titleUnitText())}</b><span class="me-muted">共 ${c.work + c.left} 位</span></div>
      <div class="me-bar">
        <label class="me-searchw"><span class="me-sr">搜尋同仁</span>${SEARCH_SVG}<input class="me-search" type="search" data-role="team-search" placeholder="找姓名、編號" autocomplete="off" value="${esc(q)}"></label>
        ${unitFilterHtml()}
        ${segHtml(c)}
        <span class="me-sp"></span>
        <button type="button" class="btn btn-primary me-add" data-act="add" data-role="add-staff">新增同仁</button>
      </div>
      ${unopenedNoteHtml(c)}
      ${failRows}
      <div class="me-card is-list"><table class="me-table"><thead><tr><th>編號</th><th>姓名</th><th>職稱</th><th>單位</th><th class="c-hire">到職日</th><th>狀態</th><th></th></tr></thead>
        <tbody data-role="team-rows">${list.map(rowHtml).join('') || '<tr><td class="c-none" colspan="7">沒有符合的同仁</td></tr>'}</tbody></table></div>
      <p class="me-note">只列你單位的同仁，不含手機、生日、地址。新增同仁會當場建好打卡編號。${f ? '（已套用提醒篩選）' : ''}狀態空白＝在職而且已開通；改名、登記離職等動作在每列的「⋯」。</p>
    </div>`;
    if (hadFocus && typeof el.querySelector === 'function') {
      const s = el.querySelector('[data-role="team-search"]');
      if (s && typeof s.focus === 'function') { const at = typeof caret === 'number' ? caret : q.length; s.focus(); try { s.setSelectionRange(at, at); } catch (e) { /* 不影響 */ } }
    }
    placeMenu();
  }

  const envOf = () => ({ ctx, mod, viewer, org, myUnit: unit, myUnitName: unitName, reload: load });

  async function onClick(e) {
    const btn = e.target && e.target.closest ? e.target.closest('[data-act]') : null;
    if (!btn) { if (menuEmp) { menuEmp = ''; draw(); } return; }
    const a = btn.getAttribute('data-act');
    if (a === 'add') { menuEmp = ''; await openAddFlow(envOf()); return; }
    if (a === 'seg') { seg = btn.getAttribute('data-seg') || 'work'; menuEmp = ''; draw(); return; }
    if (a === 'row-menu') { const emp = btn.getAttribute('data-emp'); menuEmp = menuEmp === emp ? '' : emp; draw(); return; }
    const p = people.find((x) => x.emp_no === btn.getAttribute('data-emp'));
    if (p && isClockAct(a)) {
      if (menuEmp) { menuEmp = ''; draw(); }
      await handleClockAct(a, p, envOf());
    }
  }

  function onChange(e) {
    const t = e.target;
    if (!t || !t.getAttribute) return;
    if (t.getAttribute('data-role') === 'unit-switch') {
      pickUnit = t.value || '';
      el.innerHTML = '<div class="card"><p class="text-muted">讀取中…</p></div>';
      load();
      return;
    }
    if (t.getAttribute('data-role') !== 'unit-filter') return;
    filterUnit = t.value || '';
    menuEmp = '';
    draw();
  }

  // 點選單外面、按 Esc 收起「⋯」選單
  function onDocClick(e) {
    if (!menuEmp) return;
    const t = e.target;
    if (t && t.closest && t.closest('[data-role="team-menu"], [data-act="row-menu"]')) return;
    if (el.contains && !el.contains(t)) { menuEmp = ''; draw(); }
  }
  function onKey(e) { if (e.key === 'Escape' && menuEmp) { menuEmp = ''; draw(); } }
  function onResize() { placeMenu(); }

  el.addEventListener('click', onClick);
  el.addEventListener('change', onChange);
  const search = bindTeamSearch(el, (v) => { q = v; menuEmp = ''; }, draw);
  if (typeof document !== 'undefined' && document.addEventListener) { document.addEventListener('click', onDocClick); document.addEventListener('keydown', onKey); }
  if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('resize', onResize);
  load();
  return () => {
    alive = false;
    el.removeEventListener('click', onClick); el.removeEventListener('change', onChange); search.stop();
    if (typeof document !== 'undefined' && document.removeEventListener) { document.removeEventListener('click', onDocClick); document.removeEventListener('keydown', onKey); }
    if (typeof window !== 'undefined' && window.removeEventListener) window.removeEventListener('resize', onResize);
  };
}
