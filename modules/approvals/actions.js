/**
 * modules/approvals/actions.js — 卡片上的動作（核准／退回／簽名／已處理／改派／作廢／撤回）
 * 每個動作都帶畫面當下的 rev＋step（api.md；後端不符回 conflict）。權限由後端判，前端 form.can 只決定按鈕出不出現。
 */
'use strict';

import { errText, isConflict } from './lib.js';
import { domOf } from './widgets.js';
import { uploadSignature } from './photo.js';
import { showLeaveChecklist } from '../staff-shared/leave-checklist.js';

const REASON_HTML = (id, label, hint) => `<div class="field"><label class="field-label" for="${id}">${label}</label>
  <textarea class="input" id="${id}" rows="3" maxlength="200"></textarea>${hint ? `<p class="field-hint">${hint}</p>` : ''}</div>`;

export async function send(ctx, action, payload, okMsg) {
  ctx.ui.loading(true);
  let r;
  try { r = await ctx.api.call('approvals', action, payload); } finally { ctx.ui.loading(false); }
  if (!r || !r.ok) {
    ctx.ui.toast(errText(r), isConflict(r) ? 'warn' : 'danger');
    return { ok: false, conflict: isConflict(r) };
  }
  if (okMsg) ctx.ui.toast(okMsg, 'ok');
  return { ok: true, data: r.data };
}

export async function reasonDialog(ctx, title, label, okLabel, variant, required) {
  const body = domOf(REASON_HTML('apv-reason', label));
  const v = await ctx.ui.dialog({ title, body, actions: [
    { label: '取消', value: null, variant: 'secondary' }, { label: okLabel, value: 'ok', variant }] });
  if (v !== 'ok') return null;
  const text = body.querySelector('#apv-reason').value.trim();
  if (required && !text) { ctx.ui.toast('請填寫原因', 'warn'); return null; }
  return text;
}

/**
 * @returns {Promise<boolean>} true＝後端有動到資料或發生 conflict（呼叫端應重讀列表）
 */
export async function runAction(ctx, form, act) {
  const base = { id: form.id, rev: form.rev, step: form.step };
  if (act === 'approve') {
    if (!(await ctx.ui.confirm(`核准 ${form.id}？`))) return false;
    const r = await send(ctx, 'apvDecide', { ...base, decision: 'approve' }, '已核准');
    return r.ok || r.conflict;
  }
  if (act === 'reject') {
    const note = await reasonDialog(ctx, `退回 ${form.id}`, '退回原因（必填，送件人會看到）', '退回', 'danger', true);
    if (note === null) return false;
    const r = await send(ctx, 'apvDecide', { ...base, decision: 'reject', note }, '已退回');
    return r.ok || r.conflict;
  }
  if (act === 'sign') return signFlow(ctx, form, base);
  if (act === 'done') {
    if (form.type === 'personnel') {
      const lv = await leaveDoneFlow(ctx, form, base);   // 離職單：已處理＝登記離職＋結案（其他人事單、讀不到現況時走下面原本的備註對話框）
      if (lv !== null) return lv;
    }
    const note = await reasonDialog(ctx, `已處理 ${form.id}`, '承辦備註（選填）', '已處理', 'primary', false);
    if (note === null) return false;
    const r = await send(ctx, 'apvHandle', { ...base, result: 'done', note }, '已標為處理完成');
    return r.ok || r.conflict;
  }
  if (act === 'return') {
    const note = await reasonDialog(ctx, `退回送件人 ${form.id}`, '退回原因（必填；送件人改完要重新核准）', '退回', 'danger', true);
    if (note === null) return false;
    const r = await send(ctx, 'apvHandle', { ...base, result: 'return', note }, '已退回送件人');
    return r.ok || r.conflict;
  }
  if (act === 'withdraw') {
    if (!(await ctx.ui.confirm(`撤回 ${form.id}？撤回後不會再有人簽。`))) return false;
    const r = await send(ctx, 'apvWithdraw', base, '已撤回');
    return r.ok || r.conflict;
  }
  if (act === 'reassign') return reassignFlow(ctx, form, base);
  if (act === 'void') {
    const reason = await reasonDialog(ctx, `作廢 ${form.id}`, '作廢原因（必填）', '作廢', 'danger', true);
    if (reason === null) return false;
    const r = await send(ctx, 'apvVoid', { ...base, reason }, '已作廢');
    return r.ok || r.conflict;
  }
  if (act === 'resubmit') { ctx.nav('submit', { resubmit: form.id }); return false; }
  return false;
}

const LEAVE_HINT = '確認後會登記離職：日期是今天或更早，帳號登入當場停用；未來日期，那天過後的半夜停用帳號與打卡。';

function leaveDialogBody(ctx, form, info, preset) {
  const esc = ctx.fmt.esc;
  const who = form.subject ? `${esc(form.subject.name || '')}（${esc(form.subject.emp || '')}）` : '這位同仁';
  const notes = [];
  if (info.disabled) notes.push('這位同仁的帳號已經停用，不能再登記離職；若只是補結案，請選「只結案，不登記離職」並寫原因。');
  else if (info.last_day) notes.push(`這位同仁已登記離職日 ${esc(info.last_day)}；確認後會改成下面填的日期。`);
  if (info.block && !info.disabled) notes.push(`目前登記不會成功：${esc(info.block)}`);
  return domOf(`<div class="stack" data-role="leave-dialog">
    <p>對象：<strong>${who}</strong></p>
    ${notes.map((n) => `<p class="field-hint" data-role="leave-note" style="color:var(--warn,#a15c00)">${n}</p>`).join('')}
    ${preset.error ? `<p class="field-hint" data-role="leave-error" style="color:var(--danger,#b00020)">${esc(preset.error)}</p>` : ''}
    <div class="field"><label class="field-label" for="apv-leave-day">最後上班日</label>
      <input class="input" id="apv-leave-day" type="date" value="${esc(preset.day || '')}"></div>
    <div class="field"><label class="field-label" for="apv-reason">承辦備註（選填；選「只結案，不登記離職」時要寫原因）</label>
      <textarea class="input" id="apv-reason" rows="3" maxlength="200">${esc(preset.note || '')}</textarea></div>
    <p class="field-hint">${esc(LEAVE_HINT)}</p>
  </div>`);
}

/**
 * 離職單的「已處理」：先讀單據現況（apvGet 的 leave_info，只有承辦人拿得到），再開對話框。
 * 回 null＝不是離職單／讀不到現況（呼叫端走原本的備註對話框，等於舊行為）；true／false＝這個流程處理完了（true＝要重讀列表）。
 */
async function leaveDoneFlow(ctx, form, base) {
  ctx.ui.loading(true);
  let g;
  try { g = await ctx.api.call('approvals', 'apvGet', { id: form.id }); } finally { ctx.ui.loading(false); }
  const info = g && g.ok && g.data && g.data.leave_info;
  if (!info) return null;
  const eff = g.data.form && g.data.form.body && g.data.form.body.effective;
  const preset = { day: eff || '', note: '', error: '' };
  for (;;) {
    const body = leaveDialogBody(ctx, form, info, preset);
    const v = await ctx.ui.dialog({ title: `已處理 ${form.id}（離職）`, body, actions: [
      { label: '取消', value: null, variant: 'secondary' },
      { label: '只結案，不登記離職', value: 'skip', variant: 'secondary' },
      { label: '登記離職並結案', value: 'ok', variant: 'primary' }] });
    if (v !== 'ok' && v !== 'skip') return false;
    preset.day = body.querySelector('#apv-leave-day').value.trim();
    preset.note = body.querySelector('#apv-reason').value.trim();
    preset.error = '';
    if (v === 'ok' && !/^\d{4}-\d{2}-\d{2}$/.test(preset.day)) { preset.error = '請填最後上班日'; continue; }
    if (v === 'skip' && !preset.note) { preset.error = '選「只結案，不登記離職」要在承辦備註寫原因'; continue; }
    const leave = v === 'skip' ? { skip: true } : { last_day: preset.day };
    ctx.ui.loading(true);
    let r;
    try { r = await ctx.api.call('approvals', 'apvHandle', { ...base, result: 'done', note: preset.note, leave }); } finally { ctx.ui.loading(false); }
    if (r && r.ok) {
      const lv = (r.data && r.data.leave) || {};
      const msg = lv.registered === false ? '已結案（沒有登記離職）'
        : lv.registered ? `已登記離職（最後上班日 ${lv.last_day}）並結案${lv.immediate ? '；帳號登入已停用' : '；帳號會在那天過後的半夜停用'}`
        : '已標為處理完成';
      ctx.ui.toast(msg, 'ok');
      // 跟同仁名單登記離職同一個提示（純提示，不等他關）
      if (lv.registered && form.subject) showLeaveChecklist({ ctx, mod: 'approvals' }, { emp_no: form.subject.emp, name: form.subject.name, last_day: lv.last_day });
      return true;
    }
    if (isConflict(r)) { ctx.ui.toast(errText(r), 'warn'); return true; }
    if (r && r.error === 'leave_failed') { preset.error = errText(r); continue; }   // 登記沒成功、單子仍在承辦中：把原因寫在對話框裡讓他改
    ctx.ui.toast(errText(r), 'danger');
    return false;
  }
}

async function reassignFlow(ctx, form, base) {
  const body = domOf(`<div class="field"><label class="field-label" for="apv-to">改派給（DZY 編號）</label>
    <input class="input" id="apv-to" maxlength="12" placeholder="DZY9xx"></div>${REASON_HTML('apv-reason', '改派原因（必填）')}
    <p class="field-hint">對象必須是這一關該有的職稱或更高的在職同仁，後端會檢查。</p>`);
  const v = await ctx.ui.dialog({ title: `改派 ${form.id}`, body, actions: [
    { label: '取消', value: null, variant: 'secondary' }, { label: '改派', value: 'ok', variant: 'primary' }] });
  if (v !== 'ok') return false;
  const to = body.querySelector('#apv-to').value.trim().toUpperCase();
  const reason = body.querySelector('#apv-reason').value.trim();
  if (!/^DZY\d{3,}$/.test(to)) { ctx.ui.toast('請填正確的 DZY 編號', 'warn'); return false; }
  if (!reason) { ctx.ui.toast('請填改派原因', 'warn'); return false; }
  const r = await send(ctx, 'apvReassign', { ...base, to, reason }, '已改派');
  return r.ok || r.conflict;
}

/** 離職單的本人簽名關：簽名板 → PNG → 上傳 kind=sign → apvSign */
async function signFlow(ctx, form, base) {
  const body = domOf(`<p>${ctx.fmt.esc(form.id)} 離職單，請在下面簽名確認是你本人。</p>
    <canvas data-role="sign-pad" style="width:100%;height:160px;border:1px solid var(--line);border-radius:var(--radius);background:var(--card);touch-action:none"></canvas>
    <div class="btn-row"><button type="button" class="btn btn-secondary" data-act="clear">清除重簽</button></div>`);
  const p = ctx.ui.dialog({ title: '本人簽名', body, actions: [
    { label: '取消', value: null, variant: 'secondary' }, { label: '簽好了，送出', value: 'ok', variant: 'primary' }] });
  const pad = ctx.ui.signaturePad(body.querySelector('[data-role="sign-pad"]'));
  body.querySelector('[data-act="clear"]').addEventListener('click', () => pad.clear());
  const v = await p;
  const empty = pad.isEmpty();
  const dataUrl = empty ? '' : pad.toDataURL();
  if (typeof pad.destroy === 'function') pad.destroy();
  if (v !== 'ok') return false;
  if (empty) { ctx.ui.toast('請先簽名', 'warn'); return false; }
  ctx.ui.loading(true);
  let up;
  try { up = await uploadSignature(dataUrl); } finally { ctx.ui.loading(false); }
  if (!up.ok) { ctx.ui.toast(errText({ error: up.error }), 'danger'); return false; }
  const r = await send(ctx, 'apvSign', { ...base, sign_file: up.id }, '已簽名');
  return r.ok || r.conflict;
}
