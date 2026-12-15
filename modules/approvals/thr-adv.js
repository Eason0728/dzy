/**
 * modules/approvals/thr-adv.js — 核決權限頁的「個人代墊新規則」唯讀區（2026-12-14；資料來自 apvThresholdGet.data.adv，形狀見 docs/approvals/adv-matrix.md 第 4 節）
 * 純字串函式、不碰 DOM。規則改動只能改後端設定，這裡讓管理者上線前（開關還關著）就能核對級距、指定簽核人與警示。
 */
'use strict';

import { money, ADV_WARN_TEXT } from './lib.js';

/** 現有級距表（核決權限）上方的說明：講清楚新規則啟用後這張表還用在哪些單 */
export function advIntroText(adv) {
  if (!adv || typeof adv !== 'object') return '';
  // 2026-12-15 第二版（APV_ROUTE_V2_ON）：個人代墊與差旅餐費都改走新規則，所有身分都在表上
  if (adv.v2_on) return '個人代墊與差旅餐費已改走 12/15 新規則（見本頁最下方）。這張級距表現在只用在：單位請款、請購、舊的費用請款，以及已送出的舊單。';
  if (adv.on) return '個人代墊已改走新規則（見本頁最下方）。這張級距表現在只用在：單位請款、請購、舊的費用請款，以及個人代墊裡新規則沒列到的送件人（例如工讀、正職同仁、董事長）。';
  return '個人代墊的新規則還沒啟用（見本頁最下方，可先核對）。現在個人代墊、單位請款、請購都用這張表；啟用後，個人代墊改走新規則，這張表只用在其餘單與新規則沒列到的送件人。';
}

const HEAD_ERR = {
  not_found: '查無這位同仁', inactive: '已離職或未開通帳號', bad_format: '設定格式不對'
};
const SOURCE_TEXT = { assigned: '指定', dept_head: '沒指定，由部門總監擔任', none: '沒有人' };

function rangeLine(rows, i) {
  const lo = i === 0 ? 0 : (rows[i - 1].max + 1);
  const r = rows[i];
  if (r.max === null || r.max === undefined) return `${money(lo)} 元以上`;
  return i === 0 ? `${money(r.max)} 元以下` : `${money(lo)}～${money(r.max)} 元`;
}

function tableHtml(t, esc) {
  const rows = Array.isArray(t.rows) ? t.rows : [];
  return `<div class="stack" data-role="adv-table" data-key="${esc(t.key)}">
    <div class="field-label">${esc(t.name)}送出的個人代墊${t.v2 ? '、差旅餐費' : ''}</div>
    ${rows.map((r, i) => `<div data-role="adv-row" style="padding:4px 0;border-bottom:1px solid var(--line)"><strong>${esc(rangeLine(rows, i))}</strong>　${esc((r.signers || []).map((s) => s.label).join(' → '))}</div>`).join('')}
  </div>`;
}

function headHtml(h, esc) {
  const people = Array.isArray(h.people) ? h.people : [];
  let who;
  if (h.emp_no) who = `${esc(SOURCE_TEXT[h.source] || '')}：${esc(h.name || '')}（${esc(h.emp_no)}）`;
  else if (people.length > 1) who = `有 ${people.length} 位：${esc(people.map((p) => p.name).join('、'))}（沒指定，任一位都可簽）`;
  else if (people.length === 1) who = `${esc(SOURCE_TEXT[h.source] || SOURCE_TEXT.dept_head)}：${esc(people[0].name)}`;
  else who = esc(SOURCE_TEXT.none);
  const bad = h.ok === false;
  const err = bad && h.error ? `（${esc(HEAD_ERR[h.error] || '設定有問題')}）` : '';
  return `<li data-role="adv-head" data-ok="${bad ? '0' : '1'}"${bad ? ' style="color:var(--danger)"' : ''}>${esc(h.label)}：${who}${err}${bad ? '　這一關現在沒人能簽，會略過往上' : ''}</li>`;
}

export function warningText(w) {
  const label = w.label || '';
  const scope = w.scope && /[一-鿿]/.test(w.scope) ? `（${w.scope}）` : '';
  const names = (w.names || []).join('、');
  if (w.code === 'multi') return `${label}${scope}：有 ${(w.names || []).length} 位（${names}），任一位都可簽；要只讓一位簽，請在設定指定。`;
  if (w.code === 'vacant') return `${label}${scope}：目前沒有人擔任，這一關會略過、由更高一級補。`;
  return `${label}${scope}：${ADV_WARN_TEXT[w.code] || '設定有問題'}`;
}

export function advSectionHtml(adv, esc) {
  if (!adv || typeof adv !== 'object') return '';
  const tables = Array.isArray(adv.tables) ? adv.tables : [];
  const heads = Array.isArray(adv.heads) ? adv.heads : [];
  const warns = Array.isArray(adv.warnings) ? adv.warnings : [];
  const onTag = adv.on ? '<span class="tag tag-ok" data-role="adv-on">已啟用</span>' : '<span class="tag tag-warn" data-role="adv-on">未啟用</span>';
  const monTag = adv.monthly_on ? '<span class="tag tag-ok">已啟用</span>' : '<span class="tag tag-warn">未啟用</span>';
  const v2 = !!adv.v2_on;   // 2026-12-15 第二版開著（只有這時後端才給 v2_on；關＝畫面與改版前相同）
  return `
  <div class="card stack" data-role="thr-adv">
    <div class="card-row row-wrap"><div class="card-title">${v2 ? '個人代墊、差旅餐費簽核規則（12/15 新版，只能看，不能改）' : '個人代墊新規則（只能看，不能改）'}</div>${v2 ? '<span class="tag tag-ok" data-role="adv-on">已啟用</span>' : onTag}</div>
    <p class="text-muted">${v2
      ? '新送出的個人代墊與差旅餐費，依送件人身分與金額（差旅看整張合計），從送件人的上一級起由低到高逐關簽（店長不簽、不自簽、同一人出現在兩關只簽一次、某關沒人就往上補），簽完直接進匯款清單，不經財務部主管。單位請款不變。已送出的單照原本的路線簽完。'
      : adv.on
      ? '新送出的個人代墊，依送件人身分與單筆金額，由低到高逐關簽，簽完進匯款清單。已送出的單照原本的路線簽完。'
      : '還沒啟用：現在送出的個人代墊仍照上面的核決權限表簽，最後一關財務部主管。下面是啟用後會用的規則，上線前請先核對。'}</p>
    <p>月底彙整清單：${monTag}　<span class="text-muted">每月底把同仁當月送出的個人代墊彙整成一張，請主管再簽一次。</span></p>
  </div>
  <div class="card stack" data-role="adv-tables"><div class="card-title">各身分的簽核關卡（金額是單筆）</div>
    <p class="field-hint">箭頭表示由低到高逐關都要簽。某一關查不到人會略過；送件人本人就是那一關時也會略過。</p>
    ${tables.map((t) => tableHtml(v2 ? Object.assign({}, t, { v2: true }) : t, esc)).join('') || '<p class="text-muted">讀不到級距表</p>'}
  </div>
  <div class="card stack" data-role="adv-heads"><div class="card-title">${v2 ? '各部門總監（總部部門同仁的第一關）' : '指定簽核人（訓練部總監、工程部總監、財務部總監）'}</div>
    <ul>${heads.map((h) => headHtml(h, esc)).join('') || '<li class="text-muted">沒有資料</li>'}</ul>
    <p class="field-hint">${v2 ? '可指定一位；沒指定時，由該部門的主要總監擔任。沒有總監的部門會略過、由執行長簽。改指定人要請資訊部門改後端設定。' : '沒指定時，由該部門的主要總監擔任。改指定人要請資訊部門改後端設定。'}</p>
  </div>
  <div class="card stack" data-role="adv-warnings"><div class="card-title">要注意的地方</div>
    ${warns.length ? `<ul>${warns.map((w) => `<li data-role="adv-warning" data-code="${esc(w.code)}">${esc(warningText(w))}</li>`).join('')}</ul>` : '<p class="text-muted">目前沒有警示。</p>'}
  </div>`;
}
