/**
 * 核決權限（spec §7、§14.1）：照 Eason 的「門店支出」表——一張表、一級一列：金額上限輸入框、門市與總部各一個下拉選權限人、
 * 新增一級／刪除、儲存前顯示「改了什麼」、儲存帶 expected_ver（不符回 conflict）。只有 role admin 看得到分頁（manifest）。
 * 請購、請款共用這一張表。
 * 2026-12-22 改外觀（只動畫面）：原本每級一張卡、每列 10 顆按鈕，改成一張表＋下拉；存出去的 payload（rows、expected_ver）逐欄不變。
 * 「下一級的起點」（上一級上限＋1）只是畫面顯示，不進 payload。
 * 修改紀錄（2026-12-24）：右上角「修改紀錄」連結，只有 apvThresholdGet 回了 data.log（陣列）才畫（只有系統管理者拿得到；舊後端沒有這個鍵 → 不畫、不留空白）。
 *   點了在頁內展開最近的紀錄（跟差旅設定同一種做法），資料就是讀取時已經拿到的 data.log／data.log_total，開關不重新打後端。
 *   「改了什麼」重用儲存前確認那一支 diffThr（lib.js thrLogChange）；來自後端的字串一律 esc。
 */
'use strict';

import {
  THR_ROLES, THR_ROLE_STORE_LABEL, THR_ROLE_HQ_LABEL, validateThr, normThrRows, diffThr, toNum, errText, isConflict,
  THR_LOG_SHOW_MAX, thrLogVisible, thrLogChange, thrLogNote
} from '../lib.js';
import { domOf } from '../widgets.js';
import { advIntroText, advSectionHtml, THR_ADV_CSS, APVS_BASE_CSS, UNITPAY_INTRO, UNITPAY_GATES, UNITPAY_OUTRO } from '../thr-adv.js';


const H = 'var(--hairline, var(--line))';
const THR_CSS = `
${APVS_BASE_CSS}
/* ---- 核決權限：一張表，一級一列 ---- */
.apvs-thead,.apvs-trow{display:grid;grid-template-columns:76px minmax(250px,1.25fr) minmax(0,1.15fr) minmax(0,1fr) 56px;gap:12px;align-items:center;padding:12px 18px}
.apvs-thead{background:var(--bg);color:var(--muted);font-size:calc(12.5px * var(--fz));font-weight:600}
.apvs-trow{border-top:1px solid ${H}}
.apvs-lv{font-weight:700;font-size:calc(15px * var(--fz));white-space:nowrap}
.apvs-rg{display:grid;grid-template-columns:minmax(48px,auto) 22px minmax(96px,1fr);gap:6px;align-items:center}
.apvs-lo{text-align:right;color:var(--muted);font-size:calc(15px * var(--fz));white-space:nowrap}
.apvs-to{color:var(--muted);font-size:calc(13px * var(--fz));text-align:center}
.apvs-foot{display:flex;align-items:center;gap:var(--space-3);padding:14px 18px;border-top:1px solid ${H};flex-wrap:wrap}
.apvs-foot-l{flex:1 1 260px;min-width:0;display:flex;flex-direction:column;gap:4px}

@media (max-width: 860px){
  .apvs-thead{display:none}
  .apvs-trow{grid-template-columns:minmax(0,1fr) minmax(0,1fr);grid-template-areas:"lv del" "rg rg" "st hq";gap:10px 12px;padding:14px 16px}
  .apvs-c-lv{grid-area:lv}
  .apvs-c-del{grid-area:del;text-align:right}
  .apvs-c-rg{grid-area:rg}
  .apvs-c-st{grid-area:st}
  .apvs-c-hq{grid-area:hq}
  .apvs-lb{display:block;font-size:calc(12.5px * var(--fz));color:var(--muted);font-weight:600;margin:0 0 4px}
  .apvs-c-rg .apvs-lb{margin-bottom:4px}
  .apvs-c-rg{display:block}
  .apvs-c-rg .apvs-rg{margin-top:0}
  .apvs-foot{padding:14px 16px}
  .apvs-acts{width:100%}
  .apvs-acts .btn{flex:1 1 0}
}
@media (max-width: 520px){
  .apvs-trow{grid-template-columns:minmax(0,1fr) auto;grid-template-areas:"lv del" "rg rg" "st st" "hq hq"}
}
${THR_ADV_CSS}
/* ---- thr-log：右上角連結＋頁內展開 ---- */
.apvs-thr-top{display:flex;align-items:flex-start;gap:8px 12px}
.apvs-thr-top .apvs-desc{flex:1 1 0;min-width:0}
.apvs-tl-link{border:0;background:none;padding:0 6px;min-height:44px;min-width:44px;margin-left:auto;font:inherit;font-size:calc(14px * var(--fz));font-weight:600;color:var(--brand);cursor:pointer;white-space:nowrap}
.apvs-tl-link:focus-visible{outline:2px solid var(--brand);outline-offset:1px}
.apvs-tl-head{display:flex;align-items:center;gap:12px;padding:6px 18px 0;flex-wrap:wrap}
.apvs-tl-head h2{margin:0;font-size:calc(16px * var(--fz));font-weight:700;line-height:var(--lh-tight);flex:1 1 auto;min-width:0}
.apvs-tl-list{list-style:none;margin:0;padding:0}
.apvs-tl-row{padding:12px 18px;border-top:1px solid ${H};display:flex;flex-direction:column;gap:3px;min-width:0}
.apvs-tl-ch{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:2px;font-size:calc(14px * var(--fz));font-weight:600;overflow-wrap:anywhere}
.apvs-tl-m{font-size:calc(12.5px * var(--fz));color:var(--muted);overflow-wrap:anywhere}
.apvs-tl-none{padding:10px 18px 16px;color:var(--muted);font-size:calc(14px * var(--fz));line-height:var(--lh-base)}
.apvs-tl-note{padding:10px 18px 14px;border-top:1px solid ${H};color:var(--muted);font-size:calc(13px * var(--fz));line-height:var(--lh-base)}
@media (max-width: 860px){ .apvs-tl-head,.apvs-tl-row,.apvs-tl-none,.apvs-tl-note{padding-left:16px;padding-right:16px} }
`;

export function mountThr(el, ctx) {
  const esc = ctx.fmt.esc;
  let alive = true;
  let ver = 0;
  let orig = [];   // 伺服器上的版本（正規化）
  let rows = [];   // 編輯中：{max: string|null, store_role, hq_role}
  let adv = null;  // 個人代墊新規則（唯讀；apvThresholdGet.data.adv，只有系統管理者拿得到；其他人與舊後端沒有就 null）
  let log = null;      // 修改紀錄（apvThresholdGet.data.log；沒有這個鍵＝null＝不畫連結）
  let logTotal = null; // data.log_total（後端總筆數；比畫出來的多才加一行說明）
  let logOpen = false; // 修改紀錄是否展開（只是畫面）
  let unitpayV2 = false;   // 單位請款固定三關開著（apvThresholdGet.data.unitpay_v2_on；舊後端、開關關沒有這欄）

  function fresh(list) {
    return list.map((r) => ({ max: r.max === null || r.max === undefined ? null : String(r.max), store_role: r.store_role, hq_role: r.hq_role }));
  }
  function loText(i) {
    const lo = i === 0 ? 0 : (toNum(rows[i - 1].max) + 1);
    return isFinite(lo) ? lo.toLocaleString('en-US') : '?';
  }
  function opts(which, i) {
    const labels = which === 'store' ? THR_ROLE_STORE_LABEL : THR_ROLE_HQ_LABEL;
    const cur = rows[i][which === 'store' ? 'store_role' : 'hq_role'];
    return THR_ROLES.map((r) => `<option value="${r}"${cur === r ? ' selected' : ''}>${esc(labels[r])}</option>`).join('');
  }
  function logHtml() {
    const list = (log || []).slice(0, THR_LOG_SHOW_MAX);
    const note = thrLogNote(list.length, logTotal);
    const body = list.length ? `<ul class="apvs-tl-list">${list.map((e) => {
      const en = e && typeof e === 'object' ? e : {};
      const ch = thrLogChange(en);
      const at = en.at ? ctx.fmt.datetime(en.at) : '';
      const who = en.by_name ? String(en.by_name) : (en.by ? String(en.by) : '');
      return `<li class="apvs-tl-row" data-role="thr-log-row"><ul class="apvs-tl-ch">${ch.lines.map((t) => `<li>${esc(t)}</li>`).join('')}</ul><div class="apvs-tl-m">${esc(at)}　${esc(who)}</div></li>`;
    }).join('')}</ul>` : '<p class="apvs-tl-none">還沒有修改紀錄。</p>';
    return `<div class="apvs-card" data-role="thr-log-card"><div class="apvs-tl-head"><h2>修改紀錄</h2><button type="button" class="apvs-tl-link" data-act="thr-log-close">關閉</button></div><div id="thr-log" data-role="thr-log">${body}</div>${note ? `<p class="apvs-tl-note" data-role="thr-log-note">${esc(note)}</p>` : ''}</div>`;
  }
  function draw(msg) {
    curMsg = msg || '';
    const hasLog = log !== null;
    const desc = `<p class="apvs-desc">請購與費用請款共用這一張表。金額落在哪一級，就只有那一級的權限人簽一關。門市（含中央工廠、品牌辦公室）與總部各選一個權限人。目前版本 ${esc(ver)}。</p>`;
    const last = rows.length - 1;
    el.innerHTML = `<style>${THR_CSS}</style>
      <div class="apvs-root apvs-thr">
        <h2 class="card-title apvs-sr">核決權限（費用請款）</h2>
        ${hasLog ? `<div class="apvs-thr-top">${desc}<button type="button" class="apvs-tl-link" data-role="thr-log-link" data-act="thr-log" aria-expanded="${logOpen ? 'true' : 'false'}" aria-controls="thr-log">修改紀錄</button></div>${logOpen ? logHtml() : ''}` : desc}
        ${adv ? `<p class="apvs-desc apvs-desc-adv" data-role="thr-adv-intro">${esc(advIntroText(adv))}</p>` : ''}${unitpayV2 ? `
        <div class="apvs-desc apvs-desc-adv" data-role="thr-unitpay"><p>${esc(UNITPAY_INTRO)}</p><ol class="apvs-adv-ul">${UNITPAY_GATES.map((g) => `<li>${esc(g)}</li>`).join('')}</ol><p>${esc(UNITPAY_OUTRO)}</p></div>` : ''}
        <div class="apvs-card">
          <div class="apvs-thead" aria-hidden="true"><span>級別</span><span>金額範圍（元）</span><span>門市、央廚的單</span><span>總部的單</span><span></span></div>
          ${rows.map((r, i) => `
          <div class="apvs-trow" data-role="thr-row" data-i="${i}">
            <div class="apvs-c-lv apvs-lv">第 ${i + 1} 級</div>
            <div class="apvs-c-rg"><label class="apvs-lb" for="thr-max-${i}">金額上限（元，含）</label>
              <div class="apvs-rg"><span class="apvs-lo" data-role="range">${esc(loText(i))}</span><span class="apvs-to">到</span>${i === last
    ? `<input class="input" id="thr-max-${i}" value="以上全部" disabled>`
    : `<input class="input" id="thr-max-${i}" type="number" inputmode="numeric" min="1" step="1" data-max="${i}" value="${esc(r.max === null ? '' : r.max)}">`}</div></div>
            <div class="apvs-c-st"><label class="apvs-lb" for="thr-store-${i}">門市、央廚的單</label><select class="input" id="thr-store-${i}" data-pick="store" data-i="${i}" aria-label="第 ${i + 1} 級門市權限人">${opts('store', i)}</select></div>
            <div class="apvs-c-hq"><label class="apvs-lb" for="thr-hq-${i}">總部的單</label><select class="input" id="thr-hq-${i}" data-pick="hq" data-i="${i}" aria-label="第 ${i + 1} 級總部權限人">${opts('hq', i)}</select></div>
            <div class="apvs-c-del"><button type="button" class="apvs-del" data-act="del" data-i="${i}"${rows.length <= 1 ? ' disabled' : ''}>刪除</button></div>
          </div>`).join('')}
          <div class="apvs-foot">
            <div class="apvs-foot-l"><p class="apvs-hint">改上限，下一級的起點會自動跟著變。儲存後新送出的單才適用。</p><p class="apvs-msg" data-role="thr-msg">${esc(msg || '')}</p></div>
            <div class="apvs-acts">
              <button type="button" class="btn btn-secondary" data-act="add">新增一級</button>
              <button type="button" class="btn btn-secondary" data-act="reset">放棄修改</button>
              <button type="button" class="btn btn-primary" data-act="save">儲存</button>
            </div>
          </div>
        </div>
        ${advSectionHtml(adv, esc)}
      </div>`;
  }

  async function load() {
    el.innerHTML = '<div class="card"><p class="text-muted">讀取中…</p></div>';
    const r = await ctx.api.call('approvals', 'apvThresholdGet', {});
    if (!alive) return;
    if (r && r.error === 'not_inited') {
      // 第一次上線：資料表還沒建（只有 admin 看得到本頁）→ 給一顆初始化按鈕，免下指令
      el.innerHTML = `<style>${THR_CSS}</style><div class="apvs-root"><div class="apvs-card apvs-pad" data-role="apv-init"><p>表單簽核還沒初始化。按下面按鈕會建立資料表，並寫入預設核決權限（店長 5,000／品牌總監 10,000／總經理 30,000／以上董事長）。</p>
        <div class="apvs-acts"><button type="button" class="btn btn-primary" data-act="init">初始化表單簽核</button></div><p class="apvs-msg" data-role="thr-msg"></p></div></div>`;
      el.querySelector('[data-act="init"]').addEventListener('click', async () => {
        const x = await ctx.api.call('approvals', 'apvSetup', {});
        if (!alive) return;
        if (x && x.ok) { load(); return; }
        setMsg(errText(x));
      });
      return;
    }
    if (!r || !r.ok) { el.innerHTML = `<div class="card" data-role="apv-error"><p class="text-muted">${esc(errText(r))}</p></div>`; return; }
    const d = r.data || {};
    ver = d.ver || 0;
    adv = d.adv && typeof d.adv === 'object' ? d.adv : null;
    unitpayV2 = d.unitpay_v2_on === true;
    log = thrLogVisible(d) ? d.log : null;   // 舊後端、非系統管理者沒有 log → 不畫連結
    logTotal = log ? d.log_total : null;
    if (!log) logOpen = false;
    if (adv && unitpayV2) adv = Object.assign({}, adv, { unitpay_v2_on: true });   // 唯讀區的文字也要跟著改
    orig = normThrRows(fresh(Array.isArray(d.rows) ? d.rows : []));
    rows = fresh(orig);
    draw();
  }

  let curMsg = '';
  function toggleLog(open) {
    logOpen = open;
    draw(curMsg);
    const l = el.querySelector && el.querySelector('[data-role="thr-log-link"]');
    if (l && l.focus) l.focus();
  }
  function setMsg(t) { curMsg = t || ''; const m = el.querySelector('[data-role="thr-msg"]'); if (m) m.textContent = t || ''; }

  function addLevel() {
    const last = rows[rows.length - 1];
    const prevMax = rows.length >= 2 ? toNum(rows[rows.length - 2].max) : 0;
    // 原本最後一級（以上全部）補一個金額上限，新的最後一級接在後面
    const base = isFinite(prevMax) ? prevMax : 0;
    last.max = String(base > 0 ? base * 2 : 10000);
    rows.push({ max: null, store_role: last.store_role, hq_role: last.hq_role });
    draw('已新增一級，請改金額與權限人');
  }
  function delLevel(i) {
    if (rows.length <= 1) return;
    rows.splice(i, 1);
    rows[rows.length - 1].max = null;
    draw();
  }

  async function save() {
    const err = validateThr(rows);
    if (err) { setMsg(err); ctx.ui.toast(err, 'warn'); return; }
    const next = normThrRows(rows);
    const diffs = diffThr(orig, next);
    if (!diffs.length) { setMsg('沒有改動'); ctx.ui.toast('沒有改動', 'info'); return; }
    const body = domOf(`<p>儲存後，新送出的單照新的表走；已送出的單不受影響。</p><ul data-role="thr-diff">${diffs.map((d) => `<li>${esc(d)}</li>`).join('')}</ul>`);
    const v = await ctx.ui.dialog({ title: '確認要改的地方', body, actions: [
      { label: '取消', value: null, variant: 'secondary' }, { label: '確定儲存', value: 'ok', variant: 'primary' }] });
    if (v !== 'ok') return;
    ctx.ui.loading(true);
    let r;
    try { r = await ctx.api.call('approvals', 'apvThresholdSave', { expected_ver: ver, rows: next }); } finally { ctx.ui.loading(false); }
    if (!alive) return;
    if (!r || !r.ok) {
      if (isConflict(r)) { ctx.ui.toast('這張表剛被別人改過，已重新讀取最新版，請再確認', 'warn'); await load(); return; }
      setMsg(errText(r)); ctx.ui.toast(errText(r), 'danger'); return;
    }
    ctx.ui.toast('已儲存', 'ok');
    await load();
  }

  function onClick(e) {
    const t = e.target;
    if (!t || !t.closest) return;
    const b = t.closest('[data-act]');
    if (!b) return;
    const a = b.getAttribute('data-act');
    if (a === 'add') addLevel();
    else if (a === 'del') delLevel(Number(b.getAttribute('data-i')));
    else if (a === 'reset') { rows = fresh(orig); draw('已還原成伺服器上的版本'); }
    else if (a === 'save') save();
    else if (a === 'thr-log') toggleLog(!logOpen);
    else if (a === 'thr-log-close') toggleLog(false);
  }
  function onKey(e) { if (e && e.key === 'Escape' && logOpen) toggleLog(false); }
  function onInput(e) {
    const t = e.target;
    if (!t || !t.getAttribute) return;
    const pick = t.getAttribute('data-pick');
    if (pick) {   // 權限人下拉：只記下選的值（不重畫，下拉保持對焦）
      rows[Number(t.getAttribute('data-i'))][pick === 'store' ? 'store_role' : 'hq_role'] = t.value;
      return;
    }
    if (t.getAttribute('data-max') === null) return;
    rows[Number(t.getAttribute('data-max'))].max = t.value;
    // 下一級的起點＝這一級上限＋1：只是畫面顯示，不進 payload
    el.querySelectorAll('[data-role="thr-row"]').forEach((card, i) => {
      const r = card.querySelector('[data-role="range"]');
      if (r) r.textContent = loText(i);
    });
  }
  el.addEventListener('click', onClick);
  el.addEventListener('input', onInput);
  el.addEventListener('change', onInput);
  el.addEventListener('keydown', onKey);
  load();
  return () => { alive = false; el.removeEventListener('keydown', onKey); el.removeEventListener('click', onClick); el.removeEventListener('input', onInput); el.removeEventListener('change', onInput); };
}
