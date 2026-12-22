/**
 * modules/me/views/unit.js — 單位通訊錄（docs/personnel/spec.md §6.4）
 * 店長以上（總部為總監以上）看同單位已確認同仁的姓名、職稱、手機；後端決定看不看得到。
 * 生日、地址（Eason 2026-10-25）：只有門市與央廚主管，後端回 private:true 才顯示這兩行；空的顯示「—」。
 * 2026-12-22 改外觀（只改畫面）：一人一列（姓名、職稱、手機可直接撥打 tel:），生日與地址點開那一列才看；
 *   誰看得到生日地址的規則不動（後端沒回 private 就沒有可點開的內容）。
 * 我的區域（docs/regions/spec.md 第 4 節）：後端回 regions 非空時接在辦公室同事下面；每區一個標題、每家店一個
 * 可收合區塊（店名＋人數），只有姓名、職稱、手機（不給生日地址）；超過 30 人的店預設收合。
 */
'use strict';

import { ME_CSS } from '../../staff-shared/clock-ui.js';

export const REGION_COLLAPSE_OVER = 30;

/** 手機：可直接撥打（tel:）；空的顯示「—」 */
function phoneHtml(phone, esc) {
  if (!phone) return '<span class="me-ph" data-field="phone">—</span>';
  const dial = String(phone).replace(/[^\d+]/g, '');
  return `<a class="me-tel" data-field="phone" href="tel:${esc(dial)}">${esc(phone)}</a>`;
}

/** 「我的區域」那段 HTML；沒有 regions（或空陣列）→ '' */
export function regionsHtml(regions, esc) {
  if (!Array.isArray(regions) || !regions.length) return '';
  const person = (p) => `<div class="me-ur" data-role="region-row" data-emp="${esc(p.emp_no)}"><div class="me-urs">
      <div class="me-un"><b>${esc(p.name)}</b>　<span class="me-muted">${esc(p.title_name)}${p.emp_no ? '・' + esc(p.emp_no) : ''}</span></div>
      ${phoneHtml(p.phone, esc)}
    </div></div>`;
  const store = (s) => {
    const people = Array.isArray(s.people) ? s.people : [];
    const open = people.length <= REGION_COLLAPSE_OVER ? ' open' : '';
    return `<details class="me-card me-rs" data-role="region-store" data-unit="${esc(s.unit)}"${open}>
      <summary><b>${esc(s.unit_name || '已停用的門市')}</b><span class="me-muted">${people.length} 位</span></summary>
      <div class="me-ul">${people.length ? people.map(person).join('') : '<p class="me-note me-pad">目前沒有已確認的同仁</p>'}</div>
    </details>`;
  };
  return `<div class="me-sect" data-role="my-regions">我的區域</div>` +
    regions.map((r) => `<div class="me-root" data-role="region" data-code="${esc(r.code || '')}">
      <div class="me-sect">${esc(r.name)}</div>
      ${(r.stores || []).length ? r.stores.map(store).join('') : '<p class="me-note">這個區域目前沒有門市</p>'}
    </div>`).join('');
}

export function mountUnit(el, ctx) {
  const esc = ctx.fmt.esc;
  let alive = true;
  el.innerHTML = '<div class="card"><p class="text-muted">讀取中…</p></div>';
  ctx.api.call('me', 'myUnit', {}).then((res) => {
    if (!alive) return;
    if (!res.ok) {
      el.innerHTML = `<div class="card"><p class="text-muted">${esc(res.error)}</p></div>`;
      return;
    }
    const priv = res.data.private === true;
    const people = res.data.people;
    const line = (label, field, val) =>
      `<div data-field="${field}"><span class="me-muted">${label}</span>　${val ? esc(val) : '—'}</div>`;
    const rows = people.map((p) => {
      const head = `<div class="me-un"><b>${esc(p.name)}</b>　<span class="me-muted">${esc(p.title_name)}・${esc(p.emp_no)}</span></div>${phoneHtml(p.phone, esc)}`;
      // 生日、地址只有後端回 private:true 才有；點開那一列才看
      if (!priv) return `<div class="me-ur" data-role="unit-row" data-emp="${esc(p.emp_no)}"><div class="me-urs">${head}</div></div>`;
      return `<details class="me-ur" data-role="unit-row" data-emp="${esc(p.emp_no)}"><summary class="me-urs">${head}</summary>
        <div class="me-urd">${line('生日', 'birthday', p.birthday)}${line('地址', 'address', p.address)}</div></details>`;
    }).join('');
    el.innerHTML = `<style>${ME_CSS}</style><div class="me-root" data-role="unit-root">
      <div class="me-head"><b>${esc(res.data.unit_name)}</b><span class="me-muted">${people.length ? '共 ' + people.length + ' 位已確認的同仁' : '目前沒有已確認的同仁'}</span></div>
      ${people.length ? `<div class="me-card me-ul">${rows}</div>` : ''}${priv && people.length ? '<p class="me-note">點開一列可看生日與地址。</p>' : ''}
      ${regionsHtml(res.data.regions, esc)}</div>`;
  });
  return () => { alive = false; };
}
