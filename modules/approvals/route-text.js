/**
 * modules/approvals/route-text.js — 送單時「簽核路線」確認框的 HTML（純字串函式，從 views/submit.js 抽出來好測試）
 * 沒有 route.matrix 的路線（舊單、其他單種、個人代墊新規則關著）＝與改版前逐字相同；
 * 個人代墊新規則（2026-12-14）：每一關寫中文職稱；沒人的關寫「目前沒有人，略過」。
 */
'use strict';

import { REMIT_TYPES, DEPT_LABEL, isMatrixRoute, advStepLine, stepLabel, unitpayNote, unitpayGateTitle } from './lib.js';

export function routeHtml(data, type, esc) {
  const steps = (data && data.steps) || [];
  if (isMatrixRoute(data)) {
    const m = data.matrix || {};
    // 差旅餐費（2026-12-15）跟個人代墊用同一張核決表：文字不寫「個人代墊」，免得同仁以為送錯單種；個人代墊的文字不變
    const lead = m.table === 'spend' || !m.name ? '依核決權限表的金額級距' : type === 'travel' ? `依「${m.name}」的核決表（與個人代墊同一張）` : `依「${m.name}」的個人代墊核決表`;
    const lines = steps.map((s, i) => {
      const x = advStepLine(s, false, true);
      const body = s.self ? `${stepLabel(s)}（你本人，在核決權限內，送出即核准）` : x.text;
      return `<li>第 ${i + 1} 關：${esc(body)}${x.warn ? `<span class="field-hint">　${esc(x.warn)}</span>` : ''}</li>`;
    });
    return `<p data-role="route-lead">${esc(lead)}，要經過 ${steps.length} 關，由低到高逐關簽。</p><ol>${lines.join('')}</ol><p>簽完進財務部匯款清單，由單位會計出帳。</p>`;
  }
  const lines = steps.map((s, i) => {
    const names = (s.candidates || []).map((c) => c.name).filter(Boolean).join('、');
    const label = (s.override && s.override.to) ? `指派 ${s.override.to}` : unitpayGateTitle(s, data) || stepLabel(s);
    const up = unitpayNote(s, data, true, true);   // 單位請款固定三關（2026-12-23）；其他路線是空字串
    const selfTxt = s.role === 'fin_head' ? '（你本人就是財務部主管，送出即核准）' : '（你本人，在核決權限內，送出即核准）';
    return `<li>第 ${i + 1} 關：${esc(label)}${up ? `（${up}）` : s.self ? selfTxt : names ? `（${esc(names)}）` : s.status === 'skipped' ? '（目前沒人可簽，會自動往上）' : ''}</li>`;
  });
  const h = DEPT_LABEL[data && data.handler] || (data && data.handler) || '';
  if (REMIT_TYPES.indexOf(type) !== -1) return `<ol>${lines.join('')}</ol><p>簽完進財務部匯款清單，由單位會計出帳。</p>`;
  return `<ol>${lines.join('')}</ol>${h ? `<p>簽完交 ${esc(h)} 承辦。</p>` : ''}`;
}
