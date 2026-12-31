/**
 * 例行款／手動新增匯款共用表單（2026-12-08，docs/remit/progress.md「例行款＋手動新增匯款」）。
 * opts＝apvRecurList 回的選項（units 我能設的單位、vendors 啟用中的廠商帳戶、categories 科目、month、today）。
 * 例行款多「固定金額／每月填金額」「每月幾號」「期間」；單次款改成「付款日」。存成功回 true。
 */
'use strict';

import { checkRule, checkManual, errText, payDateOf, brandRow } from '../lib.js';
import { sortUnits } from '../../staff-shared/unit-order.js';
import { domOf } from '../../approvals/widgets.js';

/** 讀新增表單要的選項；失敗回 null（已跳提示） */
export async function loadOptions(ctx) {
  const r = await ctx.api.call('remit', 'apvRecurList', {});
  if (!r || !r.ok) { ctx.ui.toast(errText(r), 'danger'); return null; }
  return r.data;
}

function selectHtml(esc, id, list, cur, placeholder, valKey, nameKey) {
  const opts = list.map((o) => `<option value="${esc(o[valKey])}"${o[valKey] === cur ? ' selected' : ''}>${esc(o[nameKey])}</option>`).join('');
  return `<select class="input" id="${id}"><option value="">${esc(placeholder)}</option>${opts}</select>`;
}

function baseFields(esc, opts, v, keepUnit) {
  // 修改既有那筆時，原單位若不在我能設的清單（不會發生，後端也擋），仍顯示出來避免選單空白
  const units = opts.units.map(brandRow);
  if (keepUnit && v.unit && !units.some((u) => u.unit === v.unit)) units.push(brandRow({ unit: v.unit, unit_name: v.unit_name || v.unit }));
  const vendors = opts.vendors.slice();
  if (v.vendor_id && !vendors.some((x) => x.id === v.vendor_id)) vendors.push({ id: v.vendor_id, name: (v.payee || v.vendor_id) + '（已停用）' });
  return `
    <div class="field"><label class="field-label" for="xf-vendor">對象（從廠商帳戶挑）</label>${selectHtml(esc, 'xf-vendor', vendors, v.vendor_id || '', '請選廠商', 'id', 'name')}
      ${opts.vendors.length ? '' : '<p class="field-hint">還沒有廠商帳戶，請先到「廠商帳戶」新增。</p>'}</div>
    <div class="form-grid-2">
      <div class="field"><label class="field-label" for="xf-unit">單位</label>${selectHtml(esc, 'xf-unit', sortUnits(units, (u) => u.unit), v.unit || (units.length === 1 ? units[0].unit : ''), '請選單位', 'unit', 'unit_name')}</div>
      <div class="field"><label class="field-label" for="xf-cat">科目（推損益用）</label>${selectHtml(esc, 'xf-cat', opts.categories, v.category || '', '請選科目', 'id', 'name')}</div>
    </div>`;
}

/** 例行款：新增（rule 不給）或修改 */
export async function openRuleForm(ctx, opts, rule) {
  const esc = ctx.fmt.esc;
  const isEdit = !!(rule && rule.id);
  const v = Object.assign({ amount_mode: 'fixed', pay_day: 5, start_month: opts.month, end_month: '' }, rule || {});
  const box = domOf(`<div class="stack" data-role="rule-form">
    ${baseFields(esc, opts, v, isEdit)}
    <div class="field"><span class="field-label">金額</span>
      <div class="checkbox-row"><input type="radio" name="xf-mode" id="xf-mode-fixed" value="fixed"${v.amount_mode === 'fixed' ? ' checked' : ''}><label for="xf-mode-fixed">固定金額</label>
        <input class="input" id="xf-amount" inputmode="numeric" style="width:9em;min-width:0" placeholder="例：85000" value="${esc(v.amount_mode === 'fixed' && v.amount ? String(v.amount) : '')}"></div>
      <div class="checkbox-row"><input type="radio" name="xf-mode" id="xf-mode-monthly" value="monthly"${v.amount_mode === 'monthly' ? ' checked' : ''}><label for="xf-mode-monthly">每月填金額（電費、瓦斯這類每月不一樣的）</label></div>
    </div>
    <div class="form-grid-2">
      <div class="field"><label class="field-label" for="xf-day">每月幾號付</label><input class="input" id="xf-day" type="number" min="1" max="31" inputmode="numeric" value="${esc(String(v.pay_day))}"></div>
      <div class="field"><label class="field-label" for="xf-start">從哪個月開始</label><input class="input" id="xf-start" type="month" placeholder="YYYY-MM" value="${esc(v.start_month)}"></div>
      <div class="field"><label class="field-label" for="xf-end">到哪個月結束（空白＝不結束）</label><input class="input" id="xf-end" type="month" placeholder="YYYY-MM（空白＝不結束）" value="${esc(v.end_month || '')}"></div>
    </div>
    <div class="field"><label class="field-label" for="xf-desc">說明（每月那筆會自動加上月份，例：12 月店面租金）</label><input class="input" id="xf-desc" maxlength="40" value="${esc(v.desc || '')}"></div>
    <p class="field-hint">${isEdit ? '改了之後只影響還沒排進匯款清單的月份；已排進來的那筆照舊，要改請在那筆上改。' : '每月 1 號起，這筆會自動出現在匯款清單「待出帳」，不用再送單。小月沒有 31 號就排在月底。'}</p>
  </div>`);
  for (;;) {
    const go = await ctx.ui.dialog({ title: isEdit ? '修改例行款' : '新增例行款', body: box,
      actions: [{ label: '取消', value: null, variant: 'secondary' }, { label: '儲存', value: 'ok', variant: 'primary' }] });
    if (go !== 'ok') return false;
    const g = (id) => box.querySelector('#' + id).value.trim();
    const mode = (box.querySelector('input[name="xf-mode"]:checked') || {}).value || '';
    const p = { vendor_id: g('xf-vendor'), unit: g('xf-unit'), category: g('xf-cat'), amount_mode: mode, amount: mode === 'fixed' ? g('xf-amount').replace(/[,\s]/g, '') : '',
      pay_day: Number(g('xf-day')), start_month: g('xf-start'), end_month: g('xf-end'), desc: g('xf-desc') };
    const bad = checkRule(p);
    if (bad) { ctx.ui.toast(bad, 'warn'); continue; }
    if (p.amount_mode === 'fixed') p.amount = Number(p.amount);
    if (isEdit) { p.id = rule.id; p.rev = rule.rev; }
    ctx.ui.loading(true);
    let r;
    try { r = await ctx.api.call('remit', 'apvRecurSave', p); } finally { ctx.ui.loading(false); }
    if (!r || !r.ok) { ctx.ui.toast(errText(r), 'danger'); if (r && r.error === 'bad_request') continue; return false; }
    if (r.dryrun) { ctx.ui.toast('試跑模式，未真的寫入', 'info'); return false; }
    const from = p.start_month > opts.month ? p.start_month : opts.month;
    ctx.ui.toast(isEdit ? '已儲存例行款' : `已新增例行款，${Number(from.slice(5, 7))} 月起每月 ${p.pay_day} 號（首筆 ${payDateOf(from, p.pay_day)}）自動排進匯款清單`, 'ok');
    return true;
  }
}

/** 單次匯款：新增（row 不給）或修改待出帳那一筆（例行款那筆、手動款都用這個；row＝匯款清單那列） */
export async function openManualForm(ctx, opts, row, defaultUnit) {
  const esc = ctx.fmt.esc;
  const isEdit = !!(row && row.id);
  const v = isEdit ? { unit: row.unit, unit_name: row.unit_name, vendor_id: row.vendor_id, payee: row.payee, category: row.category_id, amount: row.amount, pay_date: row.date, desc: row.desc }
    : { pay_date: opts.today, unit: defaultUnit && opts.units.some((u) => u.unit === defaultUnit) ? defaultUnit : '' };   // 新增：單位預設帶清單目前選的單位（要是自己能設的）
  const box = domOf(`<div class="stack" data-role="manual-form">
    ${baseFields(esc, opts, v, isEdit)}
    <div class="form-grid-2">
      <div class="field"><label class="field-label" for="xf-amount">金額</label><input class="input" id="xf-amount" inputmode="numeric" value="${esc(v.amount ? String(v.amount) : '')}"></div>
      <div class="field"><label class="field-label" for="xf-pd">付款日</label><input class="input" id="xf-pd" type="date" value="${esc(v.pay_date || '')}"></div>
    </div>
    <div class="field"><label class="field-label" for="xf-desc">說明</label><input class="input" id="xf-desc" maxlength="60" value="${esc(v.desc || '')}"></div>
    <p class="field-hint">${isEdit ? '只有還沒標記匯款的可以改；每次修改都會留紀錄。' : '不用走表單簽核，存了就直接出現在「待出帳」。標記已匯款後跟單位請款一樣推進損益。'}</p>
  </div>`);
  for (;;) {
    const go = await ctx.ui.dialog({ title: isEdit ? `修改 ${row.type_name}` : '新增匯款（單次）', body: box,
      actions: [{ label: '取消', value: null, variant: 'secondary' }, { label: '儲存', value: 'ok', variant: 'primary' }] });
    if (go !== 'ok') return false;
    const g = (id) => box.querySelector('#' + id).value.trim();
    const p = { vendor_id: g('xf-vendor'), unit: g('xf-unit'), category: g('xf-cat'), amount: g('xf-amount').replace(/[,\s]/g, ''), pay_date: g('xf-pd'), desc: g('xf-desc') };
    const bad = checkManual(p);
    if (bad) { ctx.ui.toast(bad, 'warn'); continue; }
    p.amount = Number(p.amount);
    let action = 'apvRemitAdd';
    if (isEdit) {
      action = 'apvRemitItemEdit';
      p.id = row.id; p.rev = row.rev;
      if (p.unit === row.unit) delete p.unit;   // 沒改單位就不送（後端不再比單位權限）
    }
    ctx.ui.loading(true);
    let r;
    try { r = await ctx.api.call('remit', action, p); } finally { ctx.ui.loading(false); }
    if (!r || !r.ok) { ctx.ui.toast(errText(r), 'danger'); if (r && r.error === 'bad_request') continue; return false; }
    if (r.dryrun) { ctx.ui.toast('試跑模式，未真的寫入', 'info'); return false; }
    ctx.ui.toast(isEdit ? '已儲存' : '已新增，在待出帳等出帳', 'ok');
    return true;
  }
}

/** 「每月填金額」那筆：只填金額 */
export async function openFillAmount(ctx, row) {
  const esc = ctx.fmt.esc;
  const box = domOf(`<div class="stack"><p>${esc(row.unit_name)}　${esc(row.payee)}　${esc(row.desc)}</p>
    <div class="field"><label class="field-label" for="xf-fill">這個月的金額</label><input class="input" id="xf-fill" inputmode="numeric"></div></div>`);
  for (;;) {
    const go = await ctx.ui.dialog({ title: '填金額', body: box, actions: [{ label: '取消', value: null, variant: 'secondary' }, { label: '儲存', value: 'ok', variant: 'primary' }] });
    if (go !== 'ok') return false;
    const a = box.querySelector('#xf-fill').value.trim().replace(/[,\s]/g, '');
    if (!/^\d+$/.test(a) || Number(a) < 1 || Number(a) > 1e9) { ctx.ui.toast('金額要是 1～1,000,000,000 的整數', 'warn'); continue; }
    ctx.ui.loading(true);
    let r;
    try { r = await ctx.api.call('remit', 'apvRemitItemEdit', { id: row.id, rev: row.rev, amount: Number(a) }); } finally { ctx.ui.loading(false); }
    if (!r || !r.ok) { ctx.ui.toast(errText(r), 'danger'); if (r && r.error === 'bad_request') continue; return false; }
    if (r.dryrun) { ctx.ui.toast('試跑模式，未真的寫入', 'info'); return false; }
    ctx.ui.toast('已填金額，可以標記已匯款了', 'ok');
    return true;
  }
}

/** 本月跳過（例行款那筆）／刪除（手動款）：都要寫原因 */
export async function openReasonAction(ctx, row, kind) {
  const esc = ctx.fmt.esc;
  const skip = kind === 'skip';
  const box = domOf(`<div class="stack"><p>${esc(row.unit_name)}　${esc(row.payee)}　${esc(row.desc)}</p>
    <p class="text-muted">${skip ? '這個月這筆不付，從待出帳拿掉；下個月照常排。' : '刪掉後不在匯款清單上，紀錄會留著。'}</p>
    <div class="field"><label class="field-label" for="xf-reason">原因（必填）</label><input class="input" id="xf-reason" maxlength="200"></div></div>`);
  const go = await ctx.ui.dialog({ title: skip ? '本月跳過？' : '刪除這筆匯款？', body: box,
    actions: [{ label: '不要', value: null, variant: 'secondary' }, { label: skip ? '確定跳過' : '確定刪除', value: 'ok', variant: 'danger' }] });
  if (go !== 'ok') return false;
  const reason = box.querySelector('#xf-reason').value.trim();
  if (!reason) { ctx.ui.toast('請寫原因', 'warn'); return false; }
  ctx.ui.loading(true);
  let r;
  try { r = await ctx.api.call('remit', skip ? 'apvRemitItemSkip' : 'apvRemitItemDelete', { id: row.id, rev: row.rev, reason }); } finally { ctx.ui.loading(false); }
  if (!r || !r.ok) { ctx.ui.toast(errText(r), 'danger'); return false; }
  if (r.dryrun) { ctx.ui.toast('試跑模式，未真的寫入', 'info'); return false; }
  ctx.ui.toast(skip ? '這個月已跳過' : '已刪除', 'ok');
  return true;
}
