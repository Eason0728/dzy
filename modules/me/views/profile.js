/**
 * modules/me/views/profile.js — 個人資料（docs/personnel/spec.md §6.2／§7.4）
 * 顯示狀態、已確認值與待確認值；可改品牌／單位／部門／職稱（要重新確認）、手機、地址。
 * 生日與姓名只能找後台改（生日是忘記密碼的驗證依據）。
 * 2026-12-22 改外觀（只改畫面）：左邊一張身分卡（姓名、編號、單位職稱、手機、生日、地址、兼任），右下「修改密碼」「修改資料」；
 *   修改表單按了「修改資料」才展開；右邊「我能用的功能」依公告與我／人／店／錢分組（perm-block.js）。
 *   送出的請求（saveMyProfile 的欄位、改手機要帶目前密碼）與「修改密碼」的對話框（殼的同一個）都沒動。
 */
'use strict';

import { orgFieldsHtml, bindOrgFields, readOrgFields } from '../../staff-shared/org-fields.js';
import { mountPermBlock } from '../perm-block.js';
import { mountDormBlock } from '../dorm-self.js';
import { ME_CSS } from '../../staff-shared/clock-ui.js';

const STATUS_TEXT = {
  pending: ['tag tag-warn', '等後台確認'],
  rejected: ['tag tag-danger', '被退回'],
  active: ['tag tag-ok', '已確認'],
  unclaimed: ['tag', '未開通'],
  disabled: ['tag', '已停用']
};

export function mountProfile(el, ctx) {
  const esc = ctx.fmt.esc;
  let alive = true;
  el.innerHTML = '<div class="card"><p class="text-muted">讀取中…</p></div>';

  async function load() {
    const [res, org] = await Promise.all([ctx.api.call('me', 'myProfile', {}), ctx.api.call('me', 'orgOptions', {})]);
    if (!alive) return;
    if (!res.ok) { el.innerHTML = `<div class="card"><p>${esc(res.error || '讀不到資料')}</p></div>`; return; }
    if (res.data.none) {
      el.innerHTML = '<div class="card"><div class="card-title">這是系統帳號</div><p class="text-muted">系統帳號（例如 BOSS、會計）沒有個人資料。同仁請用自己的 DZY 編號登入。</p></div>'
        + `<style>${ME_CSS}</style><div class="me-root"><div class="me-slot" data-role="dorm-slot"></div></div>`;
      mountDormBlock(el.querySelector('[data-role="dorm-slot"]'), ctx, () => alive);   // 系統帳號也可能住宿舍（首頁提醒會帶到這頁）
      return;
    }
    draw(res.data, org.ok ? org.data : { brands: [], units: [], depts: [], titles: [] });
  }

  function orgLine(p, prefix) {
    const n = (k) => p[prefix + k + '_name'];
    return [n('brand'), n('unit'), n('dept'), n('title')].filter(Boolean).join('／');
  }

  function draw(p, org) {
    const [cls, txt] = STATUS_TEXT[p.status] || ['tag', p.status];
    const confirmed = orgLine(p, '');
    const pending = orgLine(p, 'p_');
    const initial = p.has_pending_change
      ? { brand: p.p_brand, unit: p.p_unit, dept: p.p_dept, title: p.p_title }
      : { brand: p.brand, unit: p.unit, dept: p.dept, title: p.title };
    const extra = (p.extra_dept_names || []).length
      ? `<div class="me-sb" data-role="extra-depts">兼任：${esc(p.extra_dept_names.map((n, i) => n + ((p.extra_titles || [])[i] === 'hm' ? '（總監）' : (p.extra_titles || [])[i] === 'hs' ? '（同仁）' : '')).join('、'))}</div>` : '';
    const stTag = p.status === 'active' ? '' : ` <span class="${cls}">${esc(txt)}</span>`;   // 只標不正常的，已確認不寫
    el.innerHTML = `<style>${ME_CSS}</style><div class="me-root" data-role="me-root"><div class="me-two">
      <div class="me-col">
        <div class="me-card" data-role="id-card">
          <div class="me-idh"><span class="me-av" aria-hidden="true">${esc(String(p.name || '').slice(0, 1))}</span>
            <div><div class="me-nm">${esc(p.name)}${stTag}</div><div class="me-sb">${esc(p.emp_no)}</div>${extra}</div></div>
          ${p.status === 'rejected' ? `<div class="me-idn"><div class="toast toast-danger">退回原因：${esc(p.reject_reason)}。請修改後再按「送出」。</div></div>` : ''}
          <dl class="me-kv">
            <div class="me-kvr" data-role="org-confirmed"><dt>單位職稱</dt><dd>${esc(confirmed || '（還沒有）')}${confirmed && p.status === 'active' ? '<span class="me-muted me-nw">　已確認</span>' : ''}</dd></div>
            ${pending ? `<div class="me-kvr" data-role="org-pending"><dt>等確認</dt><dd>${esc(pending)}</dd></div>` : ''}
            <div class="me-kvr"><dt>手機</dt><dd>${p.phone ? esc(p.phone) : '—'}</dd></div>
            <div class="me-kvr"><dt>生日</dt><dd>${esc(p.birthday)}<span class="me-muted">（要改請找後台）</span></dd></div>
            <div class="me-kvr"><dt>地址</dt><dd>${p.address ? esc(p.address) : '—'}</dd></div>
          </dl>
          <div class="me-idf">
            <button type="button" class="btn btn-secondary" data-act="change-password" data-role="change-password">修改密碼</button>
            <button type="button" class="btn btn-primary" data-act="edit-profile" data-role="edit-profile" aria-expanded="false">修改資料</button>
          </div>
        </div>
        <form class="me-card me-edit stack" data-role="form" novalidate hidden>
          <div class="card-title">修改資料</div>
          <div class="toast toast-danger" data-role="error" hidden></div>
          ${orgFieldsHtml('me')}
          <p class="field-hint">改品牌、單位、部門、職稱要等後台確認；確認前沿用原本的。</p>
          <div class="form-grid-2">
            <div class="field"><label class="field-label" for="me-phone">手機</label>
              <input class="input" id="me-phone" type="tel" inputmode="numeric" value="${esc(p.phone)}"></div>
            <div class="field"><label class="field-label" for="me-address">居住地址</label>
              <input class="input" id="me-address" type="text" value="${esc(p.address)}"></div>
          </div>
          <div class="field" data-role="curpw-wrap" hidden>
            <label class="field-label" for="me-curpw">目前的密碼（改手機要輸入）</label>
            <input class="input" id="me-curpw" type="password" autocomplete="current-password">
            <p class="field-hint">手機是忘記密碼時確認本人用的，改手機要先確認是你本人。</p>
          </div>
          <div class="card-row">
            <button class="btn btn-primary" type="submit" data-role="submit">${p.status === 'rejected' ? '送出' : '儲存'}</button>
            <button class="btn btn-secondary" type="button" data-act="cancel-edit" data-role="cancel-edit">取消</button>
          </div>
        </form>
        <div class="me-slot" data-role="dorm-slot"></div>
      </div>
      <div class="me-slot" data-role="perm-slot"></div>
    </div></div>`;
    bindOrgFields(el, 'me', org, initial);
    mountDormBlock(el.querySelector('[data-role="dorm-slot"]'), ctx, () => alive);   // 我的宿舍合約（沒有合約、開關沒開時整塊不出現）
    mountPermBlock(el.querySelector('[data-role="perm-slot"]'), ctx, p, () => alive); // 右邊：我能用的功能（myPerms enabled:false 時不顯示）
    const form = el.querySelector('[data-role="form"]');
    const box = el.querySelector('[data-role="error"]');
    // 改手機要帶目前密碼（2026-10-12 後端修正：防偷到登入的人改手機再走忘記密碼搶帳號）
    const phoneEl = el.querySelector('#me-phone');
    const curpwWrap = el.querySelector('[data-role="curpw-wrap"]');
    const curpwEl = el.querySelector('#me-curpw');
    const cleanPhone = () => phoneEl.value.replace(/[\s-]/g, '');
    const phoneChanged = () => cleanPhone() !== String(p.phone || '');
    phoneEl.addEventListener('input', () => { curpwWrap.hidden = !phoneChanged(); });
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const payload = Object.assign(readOrgFields(el, 'me'), {
        phone: cleanPhone(),
        address: el.querySelector('#me-address').value.trim()
      });
      if (phoneChanged()) {
        curpwWrap.hidden = false;
        if (!curpwEl.value) { box.textContent = '改手機要輸入目前的密碼'; box.hidden = false; curpwEl.focus(); return; }
        payload.current_password = curpwEl.value;
      }
      box.hidden = true;
      ctx.ui.loading(true);
      let r;
      try { r = await ctx.api.call('me', 'saveMyProfile', payload); } finally { ctx.ui.loading(false); }
      if (!alive) return;
      // 後端訊息原樣顯示（「改手機要輸入目前的密碼」「目前密碼不正確」「嘗試次數過多，請 15 分鐘後再試」）
      if (!r.ok) { box.textContent = r.error || '儲存失敗，請稍後再試'; box.hidden = false; return; }
      ctx.ui.toast(r.data.has_pending_change || r.data.status === 'pending' ? '已送出，等後台確認' : '已儲存', 'ok');
      draw(r.data, org);
    });
  }

  // 「修改密碼」開殼的同一個對話框（平台層功能，模組不能直接呼叫；點側邊欄／「我」頁那顆既有的按鈕，送出的請求與驗證都在殼那邊、沒動）
  function openPassword() {
    const b = typeof document !== 'undefined' && document.querySelector
      ? (document.querySelector('[data-nav="__password__"]') || document.querySelector('[data-m-act="password"]')) : null;
    if (b && b.click) { b.click(); return; }
    ctx.ui.toast('這裡開不了改密碼視窗。電腦版請按畫面左下角的「改密碼」；手機請點最下面的「我」，再按「修改密碼」。', 'warn');
  }

  // 修改表單按了才展開
  function onClick(e) {
    const btn = e.target && e.target.closest ? e.target.closest('[data-act]') : null;
    if (!btn) return;
    const a = btn.getAttribute('data-act');
    const form = el.querySelector('[data-role="form"]');
    const edit = el.querySelector('[data-role="edit-profile"]');
    if (a === 'change-password') { openPassword(); return; }
    if (a === 'edit-profile' && form) {
      form.hidden = false;
      if (edit && edit.setAttribute) edit.setAttribute('aria-expanded', 'true');
      if (form.scrollIntoView) form.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      return;
    }
    if (a === 'cancel-edit' && form) {
      form.hidden = true;
      if (edit && edit.setAttribute) edit.setAttribute('aria-expanded', 'false');
    }
  }
  el.addEventListener('click', onClick);

  load();
  return () => { alive = false; el.removeEventListener('click', onClick); };
}
