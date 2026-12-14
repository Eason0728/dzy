/**
 * 送單 › 差旅餐費（docs/approvals/travel-spec.md 第 8.1 節；畫面示意 confirm-v5）。
 *
 * 前端**不算錢**：公里數、金額、上限、餐費、合計、簽核層級一律是後端 apvTravelQuote 試算回來的值；
 * 每改一次輸入，0.5 秒後（deps.debounceMs）重新請後端試算，試算中顯示「試算中…」、失敗顯示原因，不顯示任何前端自己算的數字。
 * 出差單與地圖距離由 mini 的 apv-trips／apv-geo 查（travel-net.js），查到的結果後端自己存，送單時只認後端的紀錄。
 *
 * mountTravelForm(root, ctx, { cfg, state, resub, today, onState, onDraft, deps }) → { build(), draft(), destroy() }
 *   cfg   apvTravelCfgGet 回的 data（stations、landmarks、cfg…）
 *   state travel-state.js 的狀態（草稿或改完再送帶入）；沒給就是空白單
 *   build() → {error} | {body, files, amount, route}
 */
'use strict';

import { TRAVEL_MODE_LABEL, TRAVEL_GEO_MSG, TRAVEL_MAX_ITEMS, ROLE_LABEL, errText, money, fmtTenth, changeText } from '../lib.js';
import { createPhotoPicker } from '../widgets.js';
import { fetchTrips, fetchGeo, netErrText } from '../travel-net.js';
import { dateText, flagTags, driveFormula, transitFormula, parkFormula, stayFormula, mealText } from '../travel-cards.js';
import {
  newState, newItem, activeLandmarks, endpointPick, pickEndpoint, endpointReady, PLACE_OTHER, daysBetween, rangeProblem, resolveStation, endpointBody, geoKey, geoCurrent, manualKm,
  buildBody, filesOf, localProblems, groupErrors, itemErrorCodes, draftOf, tripBadText, tripBadDates
} from '../travel-state.js';

const TRIP_STATUS = { approved: '已核准', pending: '審核中', ok: '已核准' };
const BOX = 'border:1px solid var(--line);border-radius:var(--radius);padding:var(--space-3);background:var(--card)';
const RED = 'color:var(--danger)';
const SIDE = 'display:flex;justify-content:space-between;gap:var(--space-3);align-items:baseline';
const AMT = 'white-space:nowrap;font-weight:var(--fw-medium)';
const MANUAL_ONEWAY = '請填單程的開車距離，選來回系統會自動乘 2。';
// 交通備註：同一天同一段路第二筆（含來回與單程重疊、捷運公車同一天第二筆）後端要求寫原因（dup_need_note，2026-12-14 審查 B1）
const NOTE_LABEL = '備註（選填；同一天同一段路第二筆必填原因）';
// 住宿（2026-12-14）：人資辦法「連續出差外縣市有住宿需求〈需提報主管〉，補助 1200 元/天，發票開立統編」；每晚上限放差旅設定（stay_cap，預設 1200），畫面一律顯示設定值
const STAY_REASON_HINT = '請寫住宿原因，以及已向哪位主管提報';
const stayHintText = (cap) => `每晚最多補助 ${money(typeof cap === 'number' ? cap : 1200)} 元（依設定），發票請開公司統編，超過的部分自付`;
/** 這種明細要附照片嗎（停車、住宿、非開車的大眾運輸）；開車騎車不用 */
const hasPhoto = (it) => it.k === 'park' || it.k === 'stay' || it.tmode !== 'drive';

function toMs(v) {
  if (typeof v === 'number' && isFinite(v)) return v;
  if (typeof v === 'string' && v) { const n = Number(v); if (isFinite(n)) return n; const t = Date.parse(v); return isFinite(t) ? t : null; }
  return null;
}
function hhmm(ms) { return ms === null ? '' : new Date(ms + 8 * 3600 * 1000).toISOString().slice(11, 16); }

export function mountTravelForm(root, ctx, opts) {
  const o = opts || {};
  const esc = ctx.fmt.esc;
  const cfg = o.cfg || {};
  const stations = Array.isArray(cfg.stations) ? cfg.stations : [];
  const landmarks = activeLandmarks(cfg.landmarks);   // 只列啟用中的（同仁版後端本來就只給啟用的；admin 版濾掉停用）
  const today = o.today || '';
  const stayCap = cfg.cfg && typeof cfg.cfg.stay_cap === 'number' ? cfg.cfg.stay_cap : 1200;
  const stayOffered = () => cfg.stay_on === true || S.items.some((x) => x.k === 'stay');   // 住宿開關開著才讓人新增；退回再送、原本就有住宿的單照樣能改（後端同口徑）
  const deps = { fetchTrips, fetchGeo, debounceMs: 500, ...(o.deps || {}) };
  const S = o.state || newState(today);
  if (!S.items) S.items = [];
  if (!S.claims) S.claims = [];
  let alive = true;
  let ver = 1;                 // 每改一次輸入加 1：試算結果的 ver 跟它一樣才算「是最新的」
  let qSeq = 0;
  let tSeq = 0;
  let qTimer = null;
  const q = { state: 'idle', ver: 0, data: null, msg: '' };         // idle｜loading｜ok｜error
  const trips = { state: 'idle', days: {}, fresh_at: null, msg: '', noMapping: false }; // idle｜loading｜ok｜error
  const pickers = new Map();   // uid → picker
  const geoBusy = new Set();   // 正在查距離的 uid

  const $ = (sel) => root.querySelector(sel);
  const itemOf = (uid) => S.items.find((x) => x.uid === uid);
  const itemEl = (uid) => root.querySelector(`[data-role="tv-item"][data-uid="${uid}"]`);

  // ── 基本畫面 ────────────────────────────────────────
  function modeOptions(cur) {
    return Object.keys(TRAVEL_MODE_LABEL).map((k) => `<option value="${k}"${cur === k ? ' selected' : ''}>${esc(TRAVEL_MODE_LABEL[k])}</option>`).join('');
  }
  function dayOptions(cur, forStay) {
    let days = daysBetween(S.date_from, S.date_to);
    if (forStay) days = days.slice(0, -1);    // 入住日不能是出差迄日（住宿要在迄日前離開；當天來回沒有「晚」可報）
    return `<option value="">請選日期</option>${days.map((d) => `<option value="${d}"${cur === d ? ' selected' : ''}>${esc(dateText(d))}</option>`).join('')}`;
  }
  function endpointHtml(it, which, label) {
    const e = it[which];
    const id = `${it.uid}-${which}`;
    const textInput = (v) => `<input class="input" id="${id}-text" data-f="${which}_text" data-uid="${it.uid}" maxlength="80" placeholder="請打完整地址：縣市＋鄉鎮市區＋路名＋門牌號，例：新竹市東區某某路1號" aria-label="${esc(label)}（完整地址）" value="${esc(v)}">`;
    const pk = endpointPick(e, landmarks);
    const stale = pk.stale
      ? `<p class="field-hint" style="${RED}" data-role="lm-stale">原本選的地標${pk.name ? `「${esc(pk.name)}」` : ''}已停用，請重新選擇${landmarks.length ? '地點' : '，或改填完整地址'}</p>` : '';
    if (!landmarks.length) {
      // 沒有任何啟用中的地標：維持文字框（已停用的舊地標要看得出來、打字就改成文字）
      return `<div class="field"><label class="field-label" for="${id}-text">${esc(label)}</label>
        <input class="input" id="${id}-text" data-f="${which}_text" data-uid="${it.uid}" maxlength="80" placeholder="地址或地點名稱" value="${esc(e.mode === 'lm' ? '' : e.text)}">${stale}</div>`;
    }
    const opts = [`<option value="">請選擇地點</option>`]
      .concat(landmarks.map((l) => `<option value="${esc(l.id)}"${pk.value === l.id ? ' selected' : ''}>${esc(l.name)}</option>`))
      .concat([`<option value="${PLACE_OTHER}"${pk.value === PLACE_OTHER ? ' selected' : ''}>其他地點（自己輸入地址）</option>`]).join('');
    return `<div class="field"><label class="field-label" for="${id}">${esc(label)}</label>
      <select class="input" id="${id}" data-f="${which}_lm" data-uid="${it.uid}">${opts}</select>${stale}
      ${pk.value === PLACE_OTHER ? `<div style="margin-top:var(--space-2)">${textInput(e.text)}</div>` : ''}</div>`;
  }
  function stationHtml(it, which, label) {
    const id = `${it.uid}-${which}`;
    const text = it[which + '_text'];
    return `<div class="field"><label class="field-label" for="${id}">${esc(label)}</label>
      <input class="input" id="${id}" data-f="${which}_text" data-uid="${it.uid}" list="tv-stations" autocomplete="off" placeholder="打字篩選，例如 新竹" value="${esc(text)}">
      <p class="field-hint" data-role="st-hint-${which}">${it[which] ? '' : text ? '清單裡找不到這個站，請從清單選' : ''}</p></div>`;
  }
  /** 手填公里旁的說明：單程（來回由系統乘 2，後端 apvTravelQuote：legs＝round ? 2 : 1）；已手填時多一句標記說明 */
  const manualHint = (filled, hasLm) => MANUAL_ONEWAY + (filled ? '已手填，簽核人會看到「手填公里」標記；金額仍由系統算。' : hasLm ? '也可以改選地標後重新查距離。' : '');
  function geoHtml(it) {
    const cur = geoCurrent(it);
    const g = it.geo;
    if (geoBusy.has(it.uid)) return '<p class="text-muted" data-role="geo-state">查詢中…（最多約 20 秒）</p>';
    const queryBtn = (label) => `<button type="button" class="btn btn-secondary" data-act="geo" data-uid="${it.uid}"${endpointReady(it.from, landmarks) && endpointReady(it.to, landmarks) ? '' : ' disabled'}>${label}</button>`;
    if (!g) return `<div class="btn-row">${queryBtn('查距離')}</div>`;
    if (!cur) return `<p class="field-hint" data-role="geo-state">起點或終點改過了，請重新查距離</p><div class="btn-row">${queryBtn('查距離')}</div>`;
    if (g.state === 'ok') {
      return `<p data-role="geo-state">地圖找到：${esc(g.from_label || '')} → ${esc(g.to_label || '')}　${esc(fmtTenth(g.km10))} 公里</p><div class="btn-row">${queryBtn('重新查')}</div>`;
    }
    if (g.state === 'fail') {
      const mk = manualKm(it);
      return `<p style="${RED}" data-role="geo-state">${esc(TRAVEL_GEO_MSG[g.status] || TRAVEL_GEO_MSG.unavailable)}</p>
        <div class="field"><label class="field-label" for="${it.uid}-manual">手填公里數（0.1～500，最多 1 位小數）</label>
        <input class="input" id="${it.uid}-manual" data-f="manual" data-uid="${it.uid}" type="number" inputmode="decimal" step="0.1" min="0.1" max="500" value="${esc(it.manual)}">
        <p class="field-hint">${manualHint(mk !== null, landmarks.length > 0)}</p></div>
        <div class="btn-row">${queryBtn('重新查')}</div>`;
    }
    return `<p style="${RED}" data-role="geo-state">${esc(g.msg || '查詢失敗，請再試一次')}</p><div class="btn-row">${queryBtn('再查一次')}</div>`;
  }
  function itemHtml(it, idx) {
    const head = it.k === 'stay' ? '住宿' : it.k === 'park' ? '停車費' : `交通・${TRAVEL_MODE_LABEL[it.tmode]}`;
    let body;
    if (it.k === 'stay') {
      body = `<div class="form-grid-2">
          <div class="field"><label class="field-label" for="${it.uid}-date">入住日期</label><select class="input" id="${it.uid}-date" data-f="date" data-uid="${it.uid}">${dayOptions(it.date, true)}</select></div>
          <div class="field"><label class="field-label" for="${it.uid}-nights">住幾晚</label><input class="input" id="${it.uid}-nights" data-f="nights" data-uid="${it.uid}" type="number" inputmode="numeric" step="1" min="1" max="30" value="${esc(it.nights)}"></div>
        </div>
        ${daysBetween(S.date_from, S.date_to).length <= 1 ? `<p class="field-hint" style="${RED}" data-role="stay-oneday">出差只有一天（當天來回）不能報住宿；住宿要先把出差起迄日改成跨夜</p>` : ''}
        <div class="field"><label class="field-label" for="${it.uid}-paid">發票總金額（元）</label><input class="input" id="${it.uid}-paid" data-f="paid" data-uid="${it.uid}" type="number" inputmode="numeric" step="1" min="1" value="${esc(it.paid)}"></div>
        <div class="field"><label class="field-label" for="${it.uid}-reason">住宿事由（必填）</label><input class="input" id="${it.uid}-reason" data-f="reason" data-uid="${it.uid}" maxlength="100" placeholder="${esc(STAY_REASON_HINT)}" value="${esc(it.reason)}">
          <p class="field-hint">${esc(STAY_REASON_HINT)}</p></div>
        <p class="field-hint" data-role="stay-hint">${esc(stayHintText(stayCap))}</p>
        <div class="field"><div class="field-label">發票（收據）照片（必填，1 張）</div><div data-role="photo-slot"></div></div>`;
    } else if (it.k === 'park') {
      body = `<div class="form-grid-2">
          <div class="field"><label class="field-label" for="${it.uid}-date">日期</label><select class="input" id="${it.uid}-date" data-f="date" data-uid="${it.uid}">${dayOptions(it.date)}</select></div>
          <div class="field"><label class="field-label" for="${it.uid}-paid">實付金額（元）</label><input class="input" id="${it.uid}-paid" data-f="paid" data-uid="${it.uid}" type="number" inputmode="numeric" step="1" min="1" value="${esc(it.paid)}"></div>
        </div>
        <div class="field"><label class="field-label" for="${it.uid}-note">備註（選填）</label><input class="input" id="${it.uid}-note" data-f="note" data-uid="${it.uid}" maxlength="60" value="${esc(it.note)}"></div>
        <div class="field"><div class="field-label">收據照片（必填，1 張）</div><div data-role="photo-slot"></div></div>`;
    } else {
      const common = `<div class="form-grid-2">
          <div class="field"><label class="field-label" for="${it.uid}-date">日期</label><select class="input" id="${it.uid}-date" data-f="date" data-uid="${it.uid}">${dayOptions(it.date)}</select></div>
          <div class="field"><label class="field-label" for="${it.uid}-mode">種類</label><select class="input" id="${it.uid}-mode" data-f="tmode" data-uid="${it.uid}">${modeOptions(it.tmode)}</select></div>
        </div>`;
      if (it.tmode === 'drive') {
        body = `${common}
          ${endpointHtml(it, 'from', '起點')}${endpointHtml(it, 'to', '終點')}
          <div class="field"><div class="field-label">趟數</div>
            <div class="checkbox-row"><input type="radio" name="${it.uid}-round" id="${it.uid}-r1" value="0" data-f="round" data-uid="${it.uid}"${it.round ? '' : ' checked'}><label for="${it.uid}-r1">單程</label></div>
            <div class="checkbox-row"><input type="radio" name="${it.uid}-round" id="${it.uid}-r2" value="1" data-f="round" data-uid="${it.uid}"${it.round ? ' checked' : ''}><label for="${it.uid}-r2">來回</label></div></div>
          <div data-role="geo">${geoHtml(it)}</div>
          <div class="field"><label class="field-label" for="${it.uid}-note">${NOTE_LABEL}</label><input class="input" id="${it.uid}-note" data-f="note" data-uid="${it.uid}" maxlength="100" value="${esc(it.note)}"></div>`;
      } else {
        const sts = it.tmode === 'metro' ? '<p class="field-hint">捷運、公車不設上限，照實付金額核給。</p>'
          : `<div class="form-grid-2">${stationHtml(it, 'st_from', '起站（離你最近的火車站）')}${stationHtml(it, 'st_to', '迄站（離你最近的火車站）')}</div>
             <p class="field-hint">超過同區間自強號票價的部分不給；每筆填單程，來回請加兩筆。</p>`;
        body = `${common}${sts}
          <div class="form-grid-2"><div class="field"><label class="field-label" for="${it.uid}-paid">實付金額（元，單程）</label><input class="input" id="${it.uid}-paid" data-f="paid" data-uid="${it.uid}" type="number" inputmode="numeric" step="1" min="1" value="${esc(it.paid)}"></div>
          <div class="field"><label class="field-label" for="${it.uid}-note">${NOTE_LABEL}</label><input class="input" id="${it.uid}-note" data-f="note" data-uid="${it.uid}" maxlength="100" value="${esc(it.note)}"></div></div>
          <div class="field"><div class="field-label">票根或收據照片（必填，1 張）</div><div data-role="photo-slot"></div></div>`;
      }
    }
    return `<div class="stack" data-role="tv-item" data-uid="${it.uid}" data-k="${it.k}" style="${BOX}">
      <div style="${SIDE}"><div class="card-title">第 ${idx + 1} 筆　${esc(head)}</div>
        <button type="button" class="btn btn-secondary" data-act="del" data-uid="${it.uid}">刪除</button></div>
      ${body}
      <div data-role="calc" data-uid="${it.uid}"></div>
    </div>`;
  }

  function shell() {
    root.innerHTML = `<div class="stack" data-role="tv">
      <p class="field-hint">出差一趟填一張。金額由系統依費率、地圖距離、票價上限算出，你不能改；交通與停車一定要附收據。</p>
      <div class="form-grid-2">
        <div class="field"><label class="field-label" for="tv-from">出差起日</label><input class="input" id="tv-from" data-f="date_from" type="date" max="${esc(today)}" value="${esc(S.date_from)}"></div>
        <div class="field"><label class="field-label" for="tv-to">出差迄日</label><input class="input" id="tv-to" data-f="date_to" type="date" max="${esc(today)}" value="${esc(S.date_to)}"></div>
      </div>
      <p class="field-hint" data-role="range-msg"></p>
      <div class="stack" data-role="days"></div>
      <div class="field"><label class="field-label" for="tv-desc">出差事由（必填）</label><textarea class="input" id="tv-desc" data-f="desc" rows="2" maxlength="200">${esc(S.desc)}</textarea></div>
      <datalist id="tv-stations">${stations.map((p) => `<option value="${esc(p[1])}">${esc(p[0])}</option>`).join('')}</datalist>
      <div class="stack" data-role="items"></div>
      <div class="btn-row"><button type="button" class="btn btn-secondary" data-act="add-transit">＋ 交通</button><button type="button" class="btn btn-secondary" data-act="add-park">＋ 停車</button>${stayOffered() ? '<button type="button" class="btn btn-secondary" data-act="add-stay">＋ 住宿</button>' : ''}</div>
      ${stayOffered() ? `<p class="field-hint" data-role="stay-offer-hint">住宿：${esc(stayHintText(stayCap))}</p>` : ''}
      <div class="stack" data-role="result"></div>
    </div>`;
    renderItems();
    renderRange();
    renderDays();
    renderResult();
  }

  // ── 出差日與出差單 ──────────────────────────────────
  function renderRange() {
    const m = $('[data-role="range-msg"]');
    if (!m) return;
    const p = rangeProblem(S.date_from, S.date_to, today);
    m.textContent = p;
    m.style.color = p ? 'var(--danger)' : '';
  }
  function qDay(date) {
    const ds = q.state === 'ok' && q.data && q.data.calc && Array.isArray(q.data.calc.days) ? q.data.calc.days : [];
    return ds.find((d) => d && d.date === date) || null;
  }
  function dayState(date) {
    if (trips.state === 'ok' && trips.days[date]) return trips.days[date];
    const qd = qDay(date);
    if (qd && qd.trip) return { state: qd.trip.state, rows: qd.trip.rows || [] };
    return null;
  }
  function tripRowsHtml(rows) {
    return (rows || []).map((r) => `<div data-role="trip-row">${esc(TRIP_STATUS[r.status] || r.status || '')}　地點 ${esc(r.place || '（未填）')}　事由 ${esc(r.why || '')}　${r.hours_raw_bad === true ? (r.status === 'approved' ? `<span data-role="trip-hours-bad" style="${RED}">${esc(tripBadText(''))}</span>` : '<span data-role="trip-hours-ignored">時數資料有誤（這列還不是已核准，不影響）</span>') : r.hours !== undefined && r.hours !== null && r.hours !== '' ? `${esc(r.hours)} 小時` : '時數未填'}</div>`).join('');
  }
  function mealHtml(date, ds) {
    const qd = qDay(date);
    if (q.state === 'loading' || (q.state === 'ok' && q.ver !== ver)) return '<div class="text-muted" data-role="meal-line">餐費補助：試算中…</div>';
    if (!qd || !qd.meal) return q.state === 'error' ? '<div class="text-muted" data-role="meal-line">餐費補助：試算失敗，見下方</div>' : '';
    const m = qd.meal;
    const c = q.data.calc.cfg || cfg.cfg || {};
    const claimItem = (q.data.calc.items || []).find((it) => it && it.k === 'meal_claim' && it.date === date);
    return `<div data-role="meal-line"><div style="${SIDE}"><div>餐費補助 <span class="tag">系統自動</span><div class="field-hint">${esc(mealText(m, c))}</div></div><div style="${AMT}">${esc(typeof m.amount === 'number' ? money(m.amount) : '—')}</div></div>
      ${claimItem && claimItem.calc ? flagTags(claimItem.calc.flags, esc) : ''}</div>`;
  }
  function dayHtml(date) {
    const ds = dayState(date);
    let info;
    if (trips.state === 'loading') info = '<span class="text-muted">查詢出差單中…</span>';
    else if (trips.state === 'error' && !ds) info = `<span style="${RED}">出差單查詢失敗：${esc(trips.msg)}</span> <button type="button" class="btn btn-secondary" data-act="retry-trips">重新帶入</button>`;
    else if (!ds) info = '<span class="text-muted">尚未查詢</span>';
    else if (ds.state === 'ok') info = `<b>已帶入出差單</b>${tripRowsHtml(ds.rows)}`;
    else if (ds.state === 'pending') info = `<b>出差單審核中</b>（還沒核准，不會自動給餐費）${tripRowsHtml(ds.rows)}`;
    else if (ds.state === 'unavailable' && trips.noMapping) info = `<span style="${RED}">找不到你的打卡帳號對照，出差單帶不進來</span>（請洽人資確認打卡帳號；這天要餐費可勾選申請，簽核人會看到標記）`;
    else if (ds.state === 'unavailable') info = `<span style="${RED}">讀不到出差單</span>（系統暫時讀不到；簽核人會看到標記） <button type="button" class="btn btn-secondary" data-act="retry-trips">重新帶入</button>`;
    else info = '查無出差單';
    const claimable = !!ds && ['none', 'pending', 'unavailable'].indexOf(ds.state) !== -1 || (trips.state === 'error' && !ds);
    const claimed = S.claims.indexOf(date) !== -1;
    const claim = claimable
      ? `<div class="checkbox-row"><input type="checkbox" id="tv-claim-${date}" data-f="claim" data-date="${date}"${claimed ? ' checked' : ''}><label for="tv-claim-${date}">申請這天的餐費（簽核人會看到「查無出差單」標記）</label></div>`
      : '';
    return `<div class="stack" data-role="tv-day" data-date="${date}" style="${BOX}">
      <div class="card-title">${esc(dateText(date))}</div><div>${info}</div>${claim}${mealHtml(date, ds)}</div>`;
  }
  function renderDays() {
    const box = $('[data-role="days"]');
    if (!box) return;
    const days = daysBetween(S.date_from, S.date_to);
    if (rangeProblem(S.date_from, S.date_to, today) || !days.length) { box.innerHTML = ''; return; }
    const t = toMs(trips.fresh_at);
    box.innerHTML = days.map(dayHtml).join('') + (trips.state === 'ok' && t !== null ? `<p class="field-hint" data-role="fresh">出差單資料更新於 ${esc(hhmm(t))}</p>` : '');
  }

  async function loadTrips() {
    const p = rangeProblem(S.date_from, S.date_to, today);
    if (p) { trips.state = 'idle'; trips.days = {}; renderDays(); return; }
    const my = ++tSeq;
    trips.state = 'loading';
    renderDays();
    let r;
    try { r = await deps.fetchTrips(S.date_from, S.date_to); } catch (e) { r = { ok: false, error: 'network' }; }
    if (!alive || my !== tSeq) return;
    if (r && r.ok && r.data && Array.isArray(r.data.days)) {
      trips.state = 'ok';
      trips.days = {};
      r.data.days.forEach((d) => { if (d && d.date) trips.days[d.date] = d; });
      trips.fresh_at = r.data.fresh_at === undefined ? null : r.data.fresh_at;
      trips.noMapping = r.data.no_mapping === true;   // 平台沒有這個人已確認的打卡帳號對照（後端把每天標成讀不到）
      // 事由預設帶第一張出差單的事由（同仁沒動過才帶）
      if (!S.descTouched && !String(S.desc || '').trim()) {
        const first = r.data.days.map((d) => (d && Array.isArray(d.rows) ? d.rows.find((x) => x && x.why) : null)).find(Boolean);
        if (first) { S.desc = String(first.why).slice(0, 200); const ta = $('#tv-desc'); if (ta) ta.value = S.desc; }
      }
      // 這天已經有出差單了：申請餐費的勾選拿掉
      const days = daysBetween(S.date_from, S.date_to);
      S.claims = S.claims.filter((d) => days.indexOf(d) !== -1 && trips.days[d] && ['none', 'pending', 'unavailable'].indexOf(trips.days[d].state) !== -1);
    } else {
      trips.state = 'error';
      trips.days = {};
      trips.msg = netErrText(r);
    }
    renderDays();
  }

  // ── 試算 ────────────────────────────────────────────
  /** 輸入變了：舊的試算結果作廢（畫面改顯示「試算中…」，不留舊數字）；hold＝先不排試算（等出差單帶完再排） */
  function touch(hold) {
    ver += 1;
    clearTimeout(qTimer);
    if (rangeProblem(S.date_from, S.date_to, today)) { q.state = 'idle'; q.data = null; renderResult(); renderAllCalc(); renderDays(); notifyDraft(); return; }
    q.state = 'loading';
    renderResult();
    renderAllCalc();
    renderDays();
    if (hold !== true) qTimer = setTimeout(() => runQuote(false), deps.debounceMs);
    notifyDraft();
  }
  function needsRefresh(r) {
    if (!r) return false;
    if (r.error === 'trip_refresh') return true;
    const d = r.data || {};
    if (d.trip_refresh || d.error === 'trip_refresh') return true;
    return (Array.isArray(d.errors) ? d.errors : []).some((e) => e && e.code === 'trip_refresh');
  }
  async function runQuote(retried) {
    const my = ++qSeq;
    const myVer = ver;
    q.state = 'loading';
    renderResult();
    const payload = { body: buildBody(S) };
    if (o.resub && o.resub.id) payload.id = o.resub.id;
    let r;
    try { r = await ctx.api.call('approvals', 'apvTravelQuote', payload); } catch (e) { r = { ok: false, error: 'network' }; }
    if (!alive || my !== qSeq) return;
    if (needsRefresh(r) && !retried) {
      await loadTrips();
      if (!alive || my !== qSeq) return;
      await runQuote(true);
      return;
    }
    if (myVer !== ver) return;   // 試算期間又改了：等下一輪（touch 已排了新的）
    if (r && r.dryrun) { q.state = 'error'; q.msg = '試跑模式不試算'; q.data = null; }
    else if (r && r.ok && r.data && r.data.calc) { q.state = 'ok'; q.data = r.data; q.msg = ''; q.ver = myVer; }
    else {
      q.state = 'error';
      q.data = null;
      q.msg = needsRefresh(r) ? '出差單資料還沒帶進來，請按日期下方的「重新帶入」後再試' : (r && r.error === 'network') ? '連不上系統，請檢查網路' : errText(r);
    }
    renderAll();
  }

  function calcOf(idx, it) {
    if (!(q.state === 'ok' && q.ver === ver && q.data && q.data.calc && Array.isArray(q.data.calc.items))) return null;
    const c = q.data.calc.items[idx];
    return c && c.k === (it.k === 'park' ? 'park' : it.k === 'stay' ? 'stay' : it.tmode === 'drive' ? 'drive' : 'transit') ? c : null;
  }
  function errorsByItem() { return groupErrors(q.state === 'ok' && q.ver === ver && q.data ? q.data.errors : [], S.items.length); }

  function calcHtml(it, idx) {
    // 就近只提示「最容易漏」的幾種（沒附照片、沒查距離、公里手填不對、站名不在清單）；其他沒填的欄位集中列在最下方「還不能送出」
    const loc = localProblems({ ...S, items: [it], claims: [] }, today, landmarks).filter((p) => p.uid === it.uid && /照片|查距離|手填|清單|已停用|事由|晚數/.test(p.msg)).map((p) => p.msg.replace(/^第 \d+ 筆：/, ''));
    const be = errorsByItem().byItem[idx] || [];
    const parts = [];
    if (q.state === 'loading' || (q.state === 'ok' && q.ver !== ver)) parts.push('<p class="text-muted" data-role="calc-line">試算中…</p>');
    else if (q.state === 'error') parts.push('<p class="text-muted" data-role="calc-line">試算失敗，見下方</p>');
    else {
      const c = calcOf(idx, it);
      if (c && c.calc) {
        const f = c.k === 'drive' ? driveFormula(c) : c.k === 'park' ? parkFormula(c, (q.data.calc.cfg || {}).park_cap) : c.k === 'stay' ? stayFormula(c) : transitFormula(c);
        const amt = c.k === 'drive' ? c.calc.amount : c.calc.granted;
        parts.push(`<div data-role="calc-line"><div style="${SIDE}"><div class="field-hint">${esc(f)}（系統算，不能改）</div><div style="${AMT}">${esc(typeof amt === 'number' ? money(amt) : '—')}</div></div>${flagTags(c.calc.flags, esc)}</div>`);
      }
    }
    const probs = be.concat(loc.filter((m) => be.indexOf(m) === -1));
    if (probs.length) parts.push(`<ul data-role="item-problems" style="${RED};margin:0;padding-left:var(--space-4)">${probs.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>`);
    // 手填公里被後端拒絕（這段起訖現在地圖查得到了，2026-12-14 審查）：就近給「重新查距離」
    if (it.tmode === 'drive' && stateOk() && itemErrorCodes(q.data.errors, idx).indexOf('manual_not_allowed') !== -1 && !geoBusy.has(it.uid)) {
      parts.push(`<div class="btn-row" data-role="requery"><button type="button" class="btn btn-secondary" data-act="geo" data-uid="${it.uid}">重新查距離</button></div>`);
    }
    return parts.join('');
  }
  function renderCalc(it) {
    const el = root.querySelector(`[data-role="calc"][data-uid="${it.uid}"]`);
    if (el) el.innerHTML = calcHtml(it, S.items.indexOf(it));
  }
  function renderAllCalc() { S.items.forEach(renderCalc); }

  function routeHtml(route) {
    const steps = (route && route.steps) || [];
    if (!steps.length) return '';
    const lines = steps.map((s, i) => {
      const names = (s.candidates || []).map((c) => c.name).filter(Boolean).join('、');
      const label = (s.override && s.override.to) ? `指派 ${s.override.to}` : (ROLE_LABEL[s.role] || s.role);
      const selfTxt = s.role === 'fin_head' ? '（你本人就是財務部主管，送出即核准）' : '（你本人，在核決權限內，送出即核准）';
      return `<li>第 ${i + 1} 關：${esc(label)}${s.self ? selfTxt : names ? `（${esc(names)}）` : ''}</li>`;
    }).join('');
    return `<div class="field-hint">送出後依合計金額自動決定簽到哪一級</div><ol data-role="route" style="margin:0;padding-left:var(--space-4)">${lines}</ol><p class="field-hint">簽完進財務部匯款清單，由單位會計出帳。</p>`;
  }
  function stateOk() { return q.state === 'ok' && q.ver === ver && !!q.data; }
  function problems() {
    const out = localProblems(S, today, landmarks).map((p) => p.msg);
    if (trips.state === 'ok') {
      const inRange = daysBetween(S.date_from, S.date_to);
      tripBadDates(trips.days).filter((d) => inRange.indexOf(d) !== -1).forEach((d) => out.push(tripBadText(d)));   // 後端試算也會回 trip_bad；這裡先擋、同一句不重複
    }
    if (pickerBusy()) out.push('照片還在上傳，請稍等');
    if (geoBusy.size) out.push('地圖還在查詢，請稍等');
    if (q.state === 'loading' || (q.state === 'ok' && q.ver !== ver)) out.push('試算中，請稍等');
    else if (q.state === 'error') out.push(`試算失敗：${q.msg}`);
    else if (q.state === 'idle') out.push('還沒有試算結果');
    else if (stateOk()) {
      const g = groupErrors(q.data.errors, S.items.length);
      Object.keys(g.byItem).forEach((i) => g.byItem[i].forEach((m) => out.push(`第 ${Number(i) + 1} 筆：${m}`)));
      g.general.forEach((m) => { if (out.indexOf(m) === -1) out.push(m); });
      if (!(typeof q.data.amount === 'number' && q.data.amount > 0)) out.push('這張單沒有可核給的金額');
    }
    return out;
  }
  function pickerBusy() { return Array.from(pickers.values()).some((p) => p.busy()); }

  function renderResult() {
    const box = $('[data-role="result"]');
    if (!box) return;
    let html;
    if (q.state === 'loading' || (q.state === 'ok' && q.ver !== ver)) {
      html = `<div style="${BOX}" data-role="totals"><div style="${SIDE}"><div class="card-title">合計</div><div class="text-muted" data-role="total">試算中…</div></div></div>`;
    } else if (q.state === 'error') {
      html = `<div style="${BOX}" data-role="totals"><div style="${SIDE}"><div class="card-title">合計</div><div data-role="total">—</div></div>
        <p style="${RED}" data-role="quote-error">試算失敗：${esc(q.msg)}</p><div class="btn-row"><button type="button" class="btn btn-secondary" data-act="retry-quote">重新試算</button></div></div>`;
    } else if (q.state === 'ok') {
      const t = (q.data.calc && q.data.calc.totals) || {};
      const sub = (label, v) => `<div style="${SIDE}"><div>${label}</div><div style="${AMT}">${esc(typeof v === 'number' ? money(v) : '—')}</div></div>`;
      const g = groupErrors(q.data.errors, S.items.length);
      const warns = Array.isArray(q.data.calc && q.data.calc.warns) ? q.data.calc.warns : [];
      html = `<div style="${BOX}" class="stack" data-role="totals">
        ${sub('開車騎車', t.drive)}${sub('大眾運輸', t.transit)}${sub('停車', t.park)}${sub('餐費', t.meal)}${t.stay !== undefined ? sub('住宿', t.stay) : ''}
        <div style="${SIDE}"><div class="card-title">合計</div><div class="card-title" style="${AMT}" data-role="total">${esc(typeof q.data.amount === 'number' ? `${money(q.data.amount)} 元` : '—')}</div></div>
        ${g.general.length ? `<ul data-role="general-errors" style="${RED};margin:0;padding-left:var(--space-4)">${g.general.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>` : ''}
        ${warns.length ? `<div class="btn-row" data-role="warns">${flagTags(warns.map((w) => w.code), esc)}</div>` : ''}
        ${(() => { const rc = warns.find((w) => w && w.code === 'resubmit_changed'); return rc && changeText(rc.changed) ? `<p class="field-hint" data-role="resubmit-changed">這次改了：${esc(changeText(rc.changed))}（簽核人會看到）</p>` : ''; })()}
        ${routeHtml(q.data.route)}</div>`;
    } else {
      html = `<div style="${BOX}" data-role="totals"><div style="${SIDE}"><div class="card-title">合計</div><div data-role="total">—</div></div><p class="field-hint">填好日期、事由與明細後會自動試算。</p></div>`;
    }
    const probs = q.state === 'loading' ? [] : problems().filter((m) => !/^試算/.test(m));
    box.innerHTML = html + (probs.length ? `<div data-role="send-problems" class="field-hint" style="${RED}">還不能送出：<ul style="margin:0;padding-left:var(--space-4)">${probs.slice(0, 6).map((m) => `<li>${esc(m)}</li>`).join('')}${probs.length > 6 ? `<li>…還有 ${probs.length - 6} 項</li>` : ''}</ul></div>` : '');
    notifyState();
  }
  function renderAll() { renderDays(); renderAllCalc(); renderResult(); }
  function notifyState() {
    if (typeof o.onState !== 'function') return;
    const p = problems();
    o.onState({ canSend: p.length === 0, hint: p[0] || '', problems: p });
  }
  function notifyDraft() { if (typeof o.onDraft === 'function') o.onDraft(); }

  // ── 明細 ────────────────────────────────────────────
  function destroyPickers() { pickers.forEach((p) => p.destroy()); pickers.clear(); }
  function mountPicker(it) {
    const el = itemEl(it.uid);
    const slot = el && el.querySelector('[data-role="photo-slot"]');
    if (!slot) return;
    const old = pickers.get(it.uid);
    if (old) old.destroy();
    const pk = createPhotoPicker(ctx, {
      max: 1, initial: it.file ? [{ id: it.file }] : [], label: it.k === 'stay' ? '拍發票／選照片' : it.k === 'park' ? '拍收據／選照片' : '拍票根／選照片',
      onChange: (ids) => { it.file = ids[0] || ''; touch(); }
    });
    pickers.set(it.uid, pk);
    slot.appendChild(pk.el);
  }
  function renderItems() {
    destroyPickers();
    const box = $('[data-role="items"]');
    if (!box) return;
    box.innerHTML = S.items.map(itemHtml).join('');
    S.items.forEach((it) => { if (hasPhoto(it)) mountPicker(it); });
    renderAllCalc();
  }
  function rerenderItem(it) {
    const el = itemEl(it.uid);
    if (!el) return;
    const keep = pickers.get(it.uid);
    if (keep) { keep.destroy(); pickers.delete(it.uid); }
    const idx = S.items.indexOf(it);
    el.outerHTML = itemHtml(it, idx);
    if (hasPhoto(it)) mountPicker(it);
    renderCalc(it);
  }
  function dateFits(d) { return daysBetween(S.date_from, S.date_to).indexOf(d) !== -1; }
  function addItem(k) {
    if (S.items.length >= TRAVEL_MAX_ITEMS) { ctx.ui.toast(`明細最多 ${TRAVEL_MAX_ITEMS} 筆`, 'warn'); return; }
    const it = newItem(k, k !== 'stay' && daysBetween(S.date_from, S.date_to).length === 1 ? S.date_from : '');   // 住宿的入住日不能是迄日：單日出差不預填
    S.items.push(it);
    const box = $('[data-role="items"]');
    box.insertAdjacentHTML('beforeend', itemHtml(it, S.items.length - 1));
    if (hasPhoto(it)) mountPicker(it);
    touch();
    const el = itemEl(it.uid);
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
  }

  async function queryGeo(it) {
    if (geoBusy.has(it.uid)) return;
    if (!endpointReady(it.from, landmarks) || !endpointReady(it.to, landmarks)) { ctx.ui.toast('請先選好起點和終點', 'warn'); return; }
    const key = geoKey(it);
    geoBusy.add(it.uid);
    refreshGeo(it);
    renderResult();
    let r;
    try { r = await deps.fetchGeo(endpointBody(it.from), endpointBody(it.to)); } catch (e) { r = { ok: false, error: 'network' }; }
    geoBusy.delete(it.uid);
    if (!alive || !itemOf(it.uid)) return;
    if (geoKey(it) !== key) { refreshGeo(it); renderResult(); return; }   // 查的時候起訖又改了：結果作廢
    if (r && r.ok && r.data && r.data.status === 'ok' && r.data.geo_id) {
      it.geo = { key, state: 'ok', id: String(r.data.geo_id), status: 'ok', km10: r.data.km10, from_label: r.data.from_label || '', to_label: r.data.to_label || '' };
      it.manual = '';
    } else if (r && r.ok && r.data && r.data.status && r.data.geo_id) {
      it.geo = { key, state: 'fail', id: String(r.data.geo_id), status: r.data.status };   // not_found｜unavailable｜quota：可手填公里
    } else {
      it.geo = { key, state: 'error', msg: netErrText(r) };                                 // 連不上我們自己的路由：沒有查詢紀錄，不能手填，請再試
    }
    refreshGeo(it);
    touch();
  }
  function refreshGeo(it) {
    const el = itemEl(it.uid);
    const g = el && el.querySelector('[data-role="geo"]');
    if (g) g.innerHTML = geoHtml(it);
  }

  // ── 事件 ────────────────────────────────────────────
  function onClick(e) {
    const b = e.target && e.target.closest ? e.target.closest('[data-act]') : null;
    if (!b || !root.contains(b)) return;
    const a = b.getAttribute('data-act');
    const uid = b.getAttribute('data-uid');
    const it = uid ? itemOf(uid) : null;
    if (a === 'add-transit') addItem('transit');
    else if (a === 'add-park') addItem('park');
    else if (a === 'add-stay') addItem('stay');
    else if (a === 'del' && it) {
      const p = pickers.get(uid);
      if (p) { p.destroy(); pickers.delete(uid); }
      S.items.splice(S.items.indexOf(it), 1);
      const el = itemEl(uid);
      if (el) el.remove();
      root.querySelectorAll('[data-role="tv-item"]').forEach((card, i) => { const t = card.querySelector('.card-title'); if (t) t.textContent = t.textContent.replace(/^第 \d+ 筆/, `第 ${i + 1} 筆`); });
      touch();
    } else if (a === 'geo' && it) queryGeo(it);
    else if (a === 'retry-trips') { loadTrips().then(() => { if (alive) touch(); }); }
    else if (a === 'retry-quote') { touch(); }
  }
  function onInput(e) {
    const t = e.target;
    const f = t && t.getAttribute ? t.getAttribute('data-f') : null;
    if (!f) return;
    const uid = t.getAttribute('data-uid');
    const it = uid ? itemOf(uid) : null;
    if (f === 'desc') { S.desc = t.value; S.descTouched = true; touch(); return; }
    if (!it) return;
    if (f === 'from_text' || f === 'to_text') {
      const which = f === 'from_text' ? 'from' : 'to';
      if (it[which].mode === 'lm') it[which] = { mode: 'text', text: t.value, lm: '', lmName: '' };   // 停用地標的欄位：一打字就改成文字
      else it[which].text = t.value;
      refreshGeo(it);
      touch();
    } else if (f === 'st_from_text' || f === 'st_to_text') {
      const which = f === 'st_from_text' ? 'st_from' : 'st_to';
      it[which + '_text'] = t.value;
      it[which] = resolveStation(t.value, stations);
      const h = itemEl(uid).querySelector(`[data-role="st-hint-${which}"]`);
      if (h) h.textContent = it[which] || !t.value.trim() ? '' : '清單裡找不到這個站，請從清單選';
      touch();
    } else if (f === 'paid' || f === 'note' || f === 'manual' || f === 'nights' || f === 'reason') {
      it[f] = t.value;
      if (f === 'manual') { const hint = itemEl(uid).querySelector('[data-role="geo"] .field-hint'); if (hint) hint.textContent = manualHint(manualKm(it) !== null, landmarks.length > 0); }
      touch();
    }
  }
  function onChange(e) {
    const t = e.target;
    const f = t && t.getAttribute ? t.getAttribute('data-f') : null;
    if (!f) return;
    const uid = t.getAttribute('data-uid');
    const it = uid ? itemOf(uid) : null;
    if (f === 'date_from' || f === 'date_to') {
      S[f] = t.value;
      if (f === 'date_from' && validDateText(S.date_from) && (!validDateText(S.date_to) || S.date_to < S.date_from)) { S.date_to = S.date_from; const x = $('#tv-to'); if (x) x.value = S.date_to; }
      S.items.forEach((x) => { if (x.date && !dateFits(x.date)) x.date = ''; });
      S.claims = S.claims.filter(dateFits);
      renderRange();
      renderItems();
      touch(true);
      loadTrips().then(() => { if (alive) touch(); });
      return;
    }
    if (f === 'claim') {
      const d = t.getAttribute('data-date');
      S.claims = S.claims.filter((x) => x !== d);
      if (t.checked) S.claims.push(d);
      touch();
      return;
    }
    if (!it) return;
    if (f === 'date') { it.date = t.value; touch(); }
    else if (f === 'tmode') {
      const wasDrive = it.tmode === 'drive';
      it.tmode = t.value;
      if (wasDrive !== (it.tmode === 'drive')) { it.file = ''; it.paid = ''; it.geo = null; it.manual = ''; }
      rerenderItem(it);
      touch();
    } else if (f === 'round') { it.round = t.value === '1'; touch(); }
    else if (f === 'from_lm' || f === 'to_lm') {
      const which = f === 'from_lm' ? 'from' : 'to';
      it[which] = pickEndpoint(it[which], t.value, landmarks);   // 選地標＝不顯示文字框；選其他＝出現文字框；選「請選擇」＝清空
      rerenderItem(it);      // 起訖換了：geoKey 跟著變，舊的公里結果自動作廢（要重新按「查距離」）；起訖沒選齊不能查
      touch();
      const box = itemEl(it.uid);
      const nx = box && box.querySelector(t.value === PLACE_OTHER ? `[data-f="${which}_text"]` : `[data-f="${f}"]`);   // 重畫後把游標還給同一欄（選其他＝直接進文字框）
      if (nx && nx.focus) nx.focus();
    } else if (f === 'st_from_text' || f === 'st_to_text') { /* 已在 input 事件處理 */ }
  }
  function validDateText(d) { return /^\d{4}-\d{2}-\d{2}$/.test(String(d || '')); }

  root.addEventListener('click', onClick);
  root.addEventListener('input', onInput);
  root.addEventListener('change', onChange);
  shell();
  // 開場：有日期就先帶出差單，再試算
  loadTrips().then(() => { if (alive) touch(); });

  return {
    build() {
      const p = problems();
      if (p.length) return { error: p[0] };
      return { amount: q.data.amount, body: buildBody(S), files: filesOf(S), route: q.data.route };
    },
    draft() { return draftOf(S); },
    destroy() {
      alive = false;
      clearTimeout(qTimer);
      destroyPickers();
      root.removeEventListener('click', onClick);
      root.removeEventListener('input', onInput);
      root.removeEventListener('change', onChange);
    }
  };
}
