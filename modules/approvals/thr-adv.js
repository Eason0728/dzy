/**
 * modules/approvals/thr-adv.js — 核決權限頁的「個人代墊新規則」唯讀區（2026-12-14；資料來自 apvThresholdGet.data.adv，形狀見 docs/approvals/adv-matrix.md 第 4 節）
 * 純字串函式、不碰 DOM。規則改動只能改後端設定，這裡讓管理者上線前（開關還關著）就能核對級距、指定簽核人與警示。
 */
'use strict';

import { money, ADV_WARN_TEXT } from './lib.js';

const H = 'var(--hairline, var(--line))';
/** 核決權限、差旅設定兩頁共用的底（卡片、輸入框、下拉、文字按鈕、訊息列）。選擇器都掛在 .apvs-root／apvs- 前綴底下 */
export const APVS_BASE_CSS = `
.apvs-root{display:flex;flex-direction:column;gap:var(--space-3);min-width:0;max-width:1100px}
.apvs-root *{box-sizing:border-box}
.apvs-root p{margin:0}
.apvs-desc{color:var(--muted);font-size:calc(14.5px * var(--fz));line-height:var(--lh-base);overflow-wrap:anywhere}
.apvs-desc-adv{color:var(--ink)}
.apvs-card{background:var(--card);border-radius:14px;box-shadow:var(--shadow);overflow:hidden;min-width:0}
.apvs-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.apvs-root .input{min-height:42px;padding:6px 10px;border-radius:10px}
.apvs-root input.input[type="number"]{text-align:right}
.apvs-root input.input:disabled{text-align:left;background:transparent;border-color:transparent;color:var(--muted);padding-left:2px}
.apvs-root select.input{padding-right:6px}
.apvs-root .input:focus-visible{outline:2px solid var(--brand);outline-offset:1px}
.apvs-lb{display:none}
.apvs-del{border:0;background:none;padding:6px 4px;font:inherit;font-size:calc(14px * var(--fz));font-weight:600;color:var(--danger);cursor:pointer;text-align:right;white-space:nowrap}
.apvs-del:disabled{color:var(--muted);opacity:.45;cursor:not-allowed}
.apvs-del:focus-visible{outline:2px solid var(--brand);outline-offset:1px}
.apvs-hint{font-size:calc(13px * var(--fz));color:var(--muted);line-height:var(--lh-base)}
.apvs-msg{font-size:calc(13px * var(--fz));color:var(--danger);font-weight:500;line-height:var(--lh-base);overflow-wrap:anywhere}
.apvs-msg:empty{display:none}
.apvs-acts{display:flex;gap:8px;flex:0 0 auto;flex-wrap:wrap}
.apvs-acts .btn{white-space:nowrap}
`;

/** 唯讀區的樣式（2026-12-22 改外觀；只換外觀，文字與 data-role 不變）。由 views/thr.js 一起注入，選擇器都掛在 .apvs-root 底下 */
export const THR_ADV_CSS = `
.apvs-root .apvs-pad{padding:16px 18px;display:flex;flex-direction:column;gap:10px}
.apvs-root .apvs-ct{font-size:calc(16px * var(--fz));font-weight:700;line-height:var(--lh-tight)}
.apvs-root .apvs-ct-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.apvs-root .apvs-adv-note{font-size:calc(13px * var(--fz));color:var(--muted);line-height:var(--lh-base)}
.apvs-root .apvs-adv-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,330px),1fr));gap:14px 22px}
.apvs-root .apvs-adv-t{min-width:0}
.apvs-root .apvs-adv-tn{font-size:calc(13px * var(--fz));color:var(--muted);font-weight:600;margin-bottom:2px}
.apvs-root .apvs-adv-r{display:grid;grid-template-columns:minmax(110px,34%) minmax(0,1fr);gap:4px 12px;padding:7px 0;border-top:1px solid ${H};font-size:calc(14px * var(--fz));overflow-wrap:anywhere}
.apvs-root .apvs-adv-r strong{font-weight:700}
.apvs-root .apvs-adv-ul{margin:0;padding-left:1.2em;display:flex;flex-direction:column;gap:6px;font-size:calc(14px * var(--fz));line-height:var(--lh-base);overflow-wrap:anywhere}
@media (max-width: 520px){ .apvs-root .apvs-adv-r{grid-template-columns:minmax(0,1fr)} }
`;

/** 單位請款固定三關的說明（2026-12-23；apvThresholdGet.data.unitpay_v2_on 才顯示；docs/approvals/spec.md 第 18 節） */
export const UNITPAY_INTRO = '單位請款已不看這張級距表，不分金額，依序三關都要簽。';
export const UNITPAY_GATES = [
  '單位主管：總部各部門由執行長簽；門市、品牌辦公室由同品牌營運總監簽；中央工廠由廚藝總監簽。送件人是總監時改由執行長簽，執行長送單由總經理簽，總經理、董事長送單由執行長簽。該職位沒人就往上找。店長、區經理、區督導、部門總監不簽，兼任不算。',
  '單位會計：匯款清單「單位會計」設定的人，任一位可簽。送件人本人就是會計＝自動通過；沒有設定＝直接到財務部主管。',
  '財務部主管：本人送單視同核准。'
];
export const UNITPAY_OUTRO = '相鄰兩關是同一人只簽一次。已送出的單照原本的路線簽完。';

/** 現有級距表（核決權限）上方的說明：講清楚新規則啟用後這張表還用在哪些單。
 * adv.unitpay_v2_on＝單位請款固定三關開著（views/thr.js 從 data.unitpay_v2_on 帶進來）→ 不再把單位請款算進這張表 */
export function advIntroText(adv) {
  if (!adv || typeof adv !== 'object') return '';
  const text = advIntroBase(adv);
  return adv.unitpay_v2_on ? text.replace('單位請款、請購', '請購') : text;
}
function advIntroBase(adv) {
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
  return `<div class="apvs-adv-t" data-role="adv-table" data-key="${esc(t.key)}">
    <div class="apvs-adv-tn">${esc(t.name)}送出的個人代墊${t.v2 ? '、差旅餐費' : ''}</div>
    ${rows.map((r, i) => `<div class="apvs-adv-r" data-role="adv-row"><strong>${esc(rangeLine(rows, i))}</strong><span>${esc((r.signers || []).map((s) => s.label).join(' → '))}</span></div>`).join('')}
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
  <div class="apvs-card apvs-pad" data-role="thr-adv">
    <div class="apvs-ct-row"><div class="apvs-ct">${v2 ? '個人代墊、差旅餐費簽核規則（12/15 新版，只能看，不能改）' : '個人代墊新規則（只能看，不能改）'}</div>${v2 ? '<span class="tag tag-ok" data-role="adv-on">已啟用</span>' : onTag}</div>
    <p class="apvs-adv-note">${v2
      ? '新送出的個人代墊與差旅餐費，依送件人身分與金額（差旅看整張合計），從送件人的上一級起由低到高逐關簽（店長不簽、不自簽、同一人出現在兩關只簽一次、某關沒人就往上補），簽完直接進匯款清單，不經財務部主管。' + (adv.unitpay_v2_on ? '' : '單位請款不變。') + '已送出的單照原本的路線簽完。'
      : adv.on
      ? '新送出的個人代墊，依送件人身分與單筆金額，由低到高逐關簽，簽完進匯款清單。已送出的單照原本的路線簽完。'
      : '還沒啟用：現在送出的個人代墊仍照上面的核決權限表簽，最後一關財務部主管。下面是啟用後會用的規則，上線前請先核對。'}</p>
    <p>月底彙整清單：${monTag}　<span class="apvs-adv-note">每月底把同仁當月送出的個人代墊彙整成一張，請主管再簽一次。</span></p>
  </div>
  <div class="apvs-card apvs-pad" data-role="adv-tables"><div class="apvs-ct">各身分的簽核關卡（金額是單筆）</div>
    <p class="apvs-adv-note">箭頭表示由低到高逐關都要簽。某一關查不到人會略過；送件人本人就是那一關時也會略過。</p>
    <div class="apvs-adv-grid">${tables.map((t) => tableHtml(v2 ? Object.assign({}, t, { v2: true }) : t, esc)).join('') || '<p class="apvs-adv-note">讀不到級距表</p>'}</div>
  </div>
  <div class="apvs-card apvs-pad" data-role="adv-heads"><div class="apvs-ct">${v2 ? '各部門總監（總部部門同仁的第一關）' : '指定簽核人（訓練部總監、工程部總監、財務部總監）'}</div>
    <ul class="apvs-adv-ul">${heads.map((h) => headHtml(h, esc)).join('') || '<li class="apvs-adv-note">沒有資料</li>'}</ul>
    <p class="apvs-adv-note">${v2 ? '可指定一位；沒指定時，由該部門的主要總監擔任。沒有總監的部門會略過、由執行長簽。改指定人要請資訊部門改後端設定。' : '沒指定時，由該部門的主要總監擔任。改指定人要請資訊部門改後端設定。'}</p>
  </div>
  <div class="apvs-card apvs-pad" data-role="adv-warnings"><div class="apvs-ct">要注意的地方</div>
    ${warns.length ? `<ul class="apvs-adv-ul">${warns.map((w) => `<li data-role="adv-warning" data-code="${esc(w.code)}">${esc(warningText(w))}</li>`).join('')}</ul>` : '<p class="apvs-adv-note">目前沒有警示。</p>'}
  </div>`;
}
