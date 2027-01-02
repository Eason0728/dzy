/**
 * modules/approvals/route-card.js — 送單頁右欄「送出後會經過」的 HTML（純字串函式，不碰 DOM，方便單元測試；2026-12-15 送單頁改版）
 *
 * 誰要簽一律來自後端回的路線（apvRoutePreview 或差旅試算的 route）：前端只負責把後端給的關卡寫成白話，不自己推算簽核人。
 * 最後一步（簽完之後誰接手）是固定的文字，依單種：代墊＝財務部匯到本人帳戶；單位請款＝財務部匯給廠商；
 * 人事異動＝人資承辦；差旅＝財務部匯到本人帳戶（匯款清單 payee＝送件人，docs/approvals/travel-spec.md §7）。
 * 舊費用請款、請購只剩退回再送：照後端回的承辦部門寫。
 */
'use strict';

import { stepLabel, isMatrixRoute, ADV_WARN_TEXT, DEPT_LABEL, unitpayNote, unitpayGateTitle } from './lib.js';

/** 簽完之後的最後一步 */
export function finalStepText(type, route) {
  const h = (route && DEPT_LABEL[route.handler]) || '';
  if (type === 'advance' || type === 'travel') return { title: '財務部匯款', note: '匯到你本人的帳戶' };
  if (type === 'unitpay') return { title: '財務部匯款', note: '匯給廠商' };
  if (type === 'personnel') return { title: `${h || '人資部'}承辦`, note: '' };
  return { title: h ? `${h}承辦` : '承辦部門處理', note: '' };
}

/** 沒有路線資料時的說明（不可留空白） */
export function emptyNote(type, why) {
  if (why === 'off') return '按下方「預覽簽核路線」，可以看到這張單會經過哪幾關。';
  if (why === 'error') return '暫時查不到誰要簽；送出前會再顯示完整的簽核路線。';
  if (type === 'personnel') return '選好種類（調職、調薪要再填好對象）後，這裡會顯示誰要簽。';
  if (type === 'travel') return '填好日期、事由與明細、系統試算完，這裡會顯示誰要簽。';
  return '填完金額後會顯示誰要簽。';
}

/** 一關 → {title, note, cls}：note 一律含全形括號，和 title 接在同一行（innerText 連在一起：「營運總監（目前沒有人，略過）」） */
export function stepView(s, route) {
  const st = s || {};
  const title = (st.override && st.override.to) ? `指派 ${st.override.to}` : unitpayGateTitle(st, route) || stepLabel(st);
  const names = (st.candidates || []).map((c) => c && c.name).filter(Boolean).join('、');
  const up = unitpayNote(st, route, true, true);   // 單位請款固定三關（2026-12-23）；這張卡只用在送單頁，看的人就是送件人
  if (up) return { title, note: up, cls: st.self ? 'is-self' : st.dup ? 'is-done' : 'is-skip' };
  if (st.self || st.self_skip) return { title, note: '你本人，免簽', cls: 'is-self' };
  if (st.status === 'skipped' && st.merged) return { title, note: '同一人，合併到後面那一關簽', cls: 'is-skip' };   // 第二版（2026-12-15）
  if (st.status === 'done') return { title, note: st.dup ? '前面已簽過，自動完成' : '已完成', cls: 'is-done' };
  if (st.status === 'skipped' || (!names && st.role !== 'self_sign')) return { title, note: '目前沒有人，略過', cls: 'is-skip' };
  return { title, note: names, cls: '' };
}

const num = (n) => Number(n).toLocaleString('en-US');
const escDefault = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/**
 * 個人代墊的核決階梯（2026-12-15）：這個職位在核決表的每一關各一個「簽」圓點，下面是角色名與金額上限。
 * 資料只能來自後端 apvRoutePreview 的 matrix.ladder／matrix.at（前端不內建級距、不自己推算落在哪一關）；
 * 後端沒回 ladder（舊後端、現行核決權限 spend、其他單種）→ 回空字串，畫面與沒有這個功能時逐字相同。
 * at＝這筆金額落在第幾關（0 起）：第 0～at 關亮朱紅（is-on、data-on=1），at 之後淡灰（is-off），at 那關另標 data-end=1；沒有 at＝全部中性色。
 * amountText：這筆金額（已加千分位），只用在說明小字；stale：查詢中，整塊淡色。
 */
export function ladderHtml(matrix, amountText, esc, stale) {
  const e = typeof esc === 'function' ? esc : escDefault;
  const lad = matrix && Array.isArray(matrix.ladder) ? matrix.ladder : null;
  if (!lad || !lad.length || lad.some((g) => !g || typeof g.label !== 'string' || !g.label)) return '';
  const at = Number.isInteger(matrix.at) && matrix.at >= 0 && matrix.at < lad.length ? matrix.at : -1;
  const gates = lad.map((g, i) => {
    const cap = typeof g.max === 'number' && isFinite(g.max);
    const prev = i > 0 && lad[i - 1] && typeof lad[i - 1].max === 'number' ? lad[i - 1].max : null;
    const amt = cap ? `<b>${num(g.max)}</b> 以內` : prev !== null ? `超過 <b>${num(prev)}</b>` : '不限金額';
    const state = at === -1 ? '' : i <= at ? ' is-on' : ' is-off';
    const attrs = (at !== -1 && i <= at ? ' data-on="1"' : '') + (i === at ? ' data-end="1"' : '');
    return `<li class="apv-lad-gate${state}${i > 0 ? ' is-link' : ''}" data-role="ladder-gate"${attrs}><span class="apv-lad-dot">簽</span><span class="apv-lad-name">${e(g.label)}</span><span class="apv-lad-amt">${amt}</span></li>`;
  }).join('');
  const hint = at === -1
    ? '金額在標示數字以內，簽到那一關為止'
    : `這張${amountText ? ` ${amountText} 元` : '單'}，簽到『${lad[at].label}』為止`;
  return `<div class="apv-ladder${stale ? ' is-stale' : ''}" data-role="route-ladder"><ol class="apv-lad-row">${gates}</ol><p class="apv-lad-hint" data-role="ladder-hint">${e(hint)}</p></div>`;
}

/**
 * 路線卡的內容（不含外框與標題、預覽連結）。
 * st：{kind:'idle'|'loading'|'ok'|'error'|'off', route, amount, stale, msg}
 *   ok＝route 是後端回的；loading＋stale 時舊結果淡色保留（避免打字時整塊閃爍），但不當成最新的
 */
export function routeBodyHtml(type, st, esc) {
  const s = st || { kind: 'idle' };
  const route = s.route;
  const steps = (route && route.steps) || [];
  const dim = s.stale || s.kind === 'loading' ? ' is-stale' : '';
  if (!steps.length || (s.kind !== 'ok' && s.kind !== 'loading')) {
    const why = s.kind === 'off' ? 'off' : s.kind === 'error' ? 'error' : '';
    const fin = finalStepText(type, route);
    const line = s.kind === 'loading' ? '查詢誰要簽中…' : s.kind === 'error' && s.msg ? `暫時查不到誰要簽（${s.msg}）；送出前會再顯示完整的簽核路線。` : emptyNote(type, why);
    return `<p class="apv-route-note" data-role="route-note">${esc(line)}</p>${endOnlyHtml(fin, esc)}`;
  }
  const items = steps.map((x) => {
    const v = stepView(x, route);
    const warn = x.warn && ADV_WARN_TEXT[x.warn] ? `<span class="apv-st-w">${esc(ADV_WARN_TEXT[x.warn])}</span>` : '';
    return `<li class="apv-st ${v.cls}"><span class="apv-st-b"><span class="apv-st-t">${esc(v.title)}</span>${v.note ? `<span class="apv-st-s">（${esc(v.note)}）</span>` : ''}${warn}</span></li>`;
  }).join('');
  const fin = finalStepText(type, route);
  const end = `<li class="apv-st apv-st-end"><span class="apv-st-b"><span class="apv-st-t">${esc(fin.title)}</span>${fin.note ? `<span class="apv-st-s">（${esc(fin.note)}）</span>` : ''}</span></li>`;
  let lead = '';
  if (isMatrixRoute(route) && typeof s.amount === 'number') {
    const nm = route.matrix && route.matrix.name && route.matrix.table !== 'spend' ? `，依「${route.matrix.name}」的核決表` : '，依核決權限表';
    lead = `<p class="apv-route-lead" data-role="route-lead">金額 NT$ ${esc(s.amountText || String(s.amount))}${esc(nm)}</p>`;
  }
  const ladder = route.matrix ? ladderHtml(route.matrix, s.amountText || (typeof s.amount === 'number' ? num(s.amount) : ''), esc, !!dim) : '';
  return `${lead}${ladder}<ol class="apv-steps${dim}" data-role="route">${items}${end}</ol>`;
}

function endOnlyHtml(fin, esc) {
  return `<ol class="apv-steps" data-role="route-end"><li class="apv-st apv-st-end"><span class="apv-st-b"><span class="apv-st-t">${esc(fin.title)}</span>${fin.note ? `<span class="apv-st-s">（${esc(fin.note)}）</span>` : ''}</span></li></ol>`;
}
