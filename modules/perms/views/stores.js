/**
 * modules/perms/views/stores.js — 店別對照分頁（admin；spec §7.1-3）
 * 組織的門市單位 ↔ 稽核系統的店別代碼。選項＝已經對照過的稽核店（permStoreGet 回傳）＋「其他代碼」自行輸入；可清空。
 * 2026-12-22 改外觀（只改畫面）：一張表（門市單位、稽核店別下拉、狀態）；還沒對照的標紅；每列各自儲存——那一列改了才出現該列的「儲存」，
 * 請求跟以前一樣一筆一筆送（permStoreSave {unit, audit_store}）。
 */
'use strict';

import { sortUnits } from '../../staff-shared/unit-order.js';
import { errorText, unmappedStoreUnits, noPermText, PU_CSS, puTrack, storeCodeLabel } from '../lib.js';

export function mountStores(el, ctx) {
  const esc = ctx.fmt.esc;
  let alive = true;
  let data = null;
  const stopTrack = puTrack(el);
  const styled = (inner) => `<style>${PU_CSS}</style>${inner}`;
  const msgCard = (text, title) => styled(`<div class="pu-root"><div class="pu-card pu-msg">${title ? `<b>${esc(title)}</b>` : ''}${esc(text)}</div></div>`);

  el.innerHTML = styled('<div class="pu-root"><div class="pu-card pu-msg"><span class="text-muted">讀取中…</span></div></div>');

  async function load() {
    const r = await ctx.api.call('perms', 'permStoreGet', {});
    if (!alive) return;
    if (!r.ok) { const np = noPermText(r, 'stores'); el.innerHTML = msgCard(np || r.error || '讀不到店別對照', np ? '沒有權限' : ''); return; }
    data = r.data || {};
    draw();
  }

  /** 這一列畫面上現在選的值（跟 onSave 送出的同一個算法） */
  function rowValue(row) {
    const sel = row.querySelector('[data-role="store-sel"]');
    return sel.value === '__other__' ? row.querySelector('[data-role="store-other"]').value.trim() : sel.value;
  }

  function draw() {
    if (data.inited === false) {
      el.innerHTML = msgCard('請先到「對照表」分頁按「初始化」。', '權限設定還沒初始化');
      return;
    }
    const mapOf = {};
    (data.items || []).forEach((i) => { mapOf[i.unit] = i.audit_store; });
    const codes = sortUnits(Array.from(new Set((data.items || []).map((i) => i.audit_store).filter(Boolean))).sort());
    const units = (data.units || []).filter((u) => u.ladder === 'store');
    const missing = unmappedStoreUnits(data).length;
    const rows = units.map((u) => {
      const cur = mapOf[u.code] || '';
      const known = !cur || codes.indexOf(cur) !== -1;
      const opts = ['<option value="">（不對照）</option>']
        .concat(codes.map((c) => `<option value="${esc(c)}"${c === cur ? ' selected' : ''}>${esc(storeCodeLabel(data, c))}</option>`))
        .concat(['<option value="__other__">其他代碼…</option>']).join('');
      return `<div class="pu-st-r" data-role="store-row" data-unit="${esc(u.code)}" data-cur="${esc(cur)}">
        <div class="pu-st-n">${esc(u.name)}</div>
        <div class="pu-st-c">
          <div class="pu-selw"><label class="pu-sr" for="st-${esc(u.code)}">${esc(u.name)} 稽核店別</label>
            <select class="pu-in${cur ? '' : ' is-need'}" id="st-${esc(u.code)}" data-role="store-sel">${opts}</select></div>
          <div class="field" data-role="store-other-wrap" hidden><label class="field-label" for="sto-${esc(u.code)}">稽核店別代碼</label>
            <input class="pu-in" id="sto-${esc(u.code)}" type="text" maxlength="32" data-role="store-other" value="${known ? '' : esc(cur)}" placeholder="英數字與 - _"></div>
        </div>
        <div class="pu-st-s" data-role="store-state">${cur ? `<span class="pu-tag is-ok">已對照</span>` : '<span class="pu-tag is-bad">還沒對照</span>'}</div>
        <div class="pu-st-a"><button type="button" class="btn btn-primary" data-act="save" data-unit="${esc(u.code)}" hidden>儲存</button></div>
      </div>`;
    }).join('');
    el.innerHTML = styled(`<div class="pu-root" data-role="stores-root">
      <p class="pu-note">店長與區督導能看哪幾家的稽核，是靠這張對照。${missing ? `<strong>還有 ${missing} 個門市單位沒對照。</strong>` : '全部門市單位都已對照。'}<br>每一列改了才會出現「儲存」，一列存一筆。</p>
      <div class="pu-card">${units.length ? `<div class="pu-st-h"><div>門市單位</div><div>稽核店別</div><div>狀態</div><div></div></div>${rows}` : '<p class="pu-empty">沒有門市單位。</p>'}</div>
    </div>`);
    el.querySelectorAll('[data-role="store-sel"]').forEach((sel) => {
      const row = sel.closest('[data-role="store-row"]');
      const wrap = row.querySelector('[data-role="store-other-wrap"]');
      const saveBtn = row.querySelector('[data-act="save"]');
      const cur = row.getAttribute('data-cur') || '';
      const sync = () => {
        wrap.hidden = sel.value !== '__other__';
        saveBtn.hidden = rowValue(row) === cur;   // 這一列改了才出現它的「儲存」
        sel.classList.toggle('is-need', !rowValue(row));
      };
      sel.addEventListener('change', sync);
      row.querySelector('[data-role="store-other"]').addEventListener('input', sync);
      // 目前對照的值不在選項裡（理論上不會）→ 直接切到「其他」顯示它
      if (cur && codes.indexOf(cur) === -1) { sel.value = '__other__'; }
      sync();
    });
  }

  async function onSave(unit) {
    const row = el.querySelector(`[data-role="store-row"][data-unit="${CSS.escape(unit)}"]`);
    const store = rowValue(row);
    ctx.ui.loading(true);
    let r;
    try { r = await ctx.api.call('perms', 'permStoreSave', { unit, audit_store: store }); } finally { ctx.ui.loading(false); }
    if (!alive || r.dryrun) return;
    if (!r.ok) { ctx.ui.toast(errorText(r), 'danger'); return; }
    ctx.ui.toast(store ? '已對照' : '已清除對照', 'ok');
    await load();
  }

  const onClick = (ev) => {
    const btn = ev.target.closest('[data-act="save"]');
    if (btn && el.contains(btn)) onSave(btn.getAttribute('data-unit'));
  };
  el.addEventListener('click', onClick);
  load();
  return () => { alive = false; stopTrack(); el.removeEventListener('click', onClick); };
}
