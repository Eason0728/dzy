/**
 * modules/approvals/travel-state.js — 差旅餐費送單頁的狀態與純函式（不碰 DOM，方便測試）
 * 契約：docs/approvals/travel-spec.md 第 1.2 節（送進去的 body）、1.3 節（後端存回來的結果）、第 9 節（apvTravelQuote）。
 *
 * 這裡**不算錢**：只做「同仁填的東西 → 送給後端試算／送單的 body」、日期清單、本機檢查（沒填、沒附收據、地圖沒查）。
 * 公里數、金額、上限、餐費、合計一律是後端試算回來的值。
 */
'use strict';

import { TRAVEL_MAX_DAYS, TRAVEL_MAX_ITEMS } from './lib.js';

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
let uidSeq = 0;
export function nextUid() { uidSeq += 1; return 'i' + uidSeq; }

/** 兩個端點：{mode:'text', text} 或 {mode:'lm', lm, lmName} */
export function newEndpoint() { return { mode: 'text', text: '', lm: '', lmName: '' }; }
export function endpointBody(e) {
  if (e && e.mode === 'lm' && e.lm) return { lm: e.lm };
  return { text: String((e && e.text) || '').trim() };
}
export function endpointFilled(e) {
  if (e && e.mode === 'lm') return !!e.lm;
  return !!String((e && e.text) || '').trim();
}
export function endpointLabel(e) { return e && e.mode === 'lm' ? (e.lmName || e.lm || '') : String((e && e.text) || '').trim(); }

// ── 地點下拉（2026-12-14）：有啟用中的地標時，起訖用下拉選（請選擇地點／地標…／其他地點），選「其他」才出現文字框 ──
export const PLACE_OTHER = '__other';
/** 啟用中的地標（同仁版後端只給啟用的；admin 版含停用，on:false 的濾掉）。只留有 id 與名稱的 */
export function activeLandmarks(list) {
  return (Array.isArray(list) ? list : []).filter((l) => l && l.id && l.name && l.on !== false).map((l) => ({ id: String(l.id), name: String(l.name) }));
}
function hasLm(active, id) { return (Array.isArray(active) ? active : []).some((l) => String(l.id) === String(id)); }
/** 起訖的地標已停用（或不在目前清單；沒給清單＝不檢查）：單上原本是地標，但現在選不到了。畫面要看得出需重選，不能默默換成別的地點 */
export function endpointStale(e, active) { return Array.isArray(active) && !!(e && e.mode === 'lm' && e.lm && !hasLm(active, e.lm)); }
/** 下拉現在該選哪一項：{value: ''｜地標 id｜PLACE_OTHER, stale, name}；name＝停用地標原本的名稱 */
export function endpointPick(e, active) {
  if (endpointStale(e, active)) return { value: '', stale: true, name: e.lmName || '' };
  if (e && e.mode === 'lm') return { value: String(e.lm), stale: false, name: e.lmName || '' };
  if (e && e.mode === 'text' && (e.other || String(e.text || '').trim())) return { value: PLACE_OTHER, stale: false, name: '' };
  return { value: '', stale: false, name: '' };
}
/** 選了下拉的某一項 → 新的端點（原物件不改）。不認得的值＝維持原樣 */
export function pickEndpoint(e, value, active) {
  if (!value) return newEndpoint();
  if (value === PLACE_OTHER) return e && e.mode === 'text' ? { ...e, other: true } : { ...newEndpoint(), other: true };
  const l = (Array.isArray(active) ? active : []).find((x) => String(x.id) === String(value));
  return l ? { mode: 'lm', text: '', lm: String(l.id), lmName: String(l.name) } : e;
}
/** 可以拿去查距離／送單的端點：有填，而且不是已停用的地標 */
export function endpointReady(e, active) { return endpointFilled(e) && !endpointStale(e, active); }

export function newItem(k, date) {
  const base = { uid: nextUid(), k, date: date || '', file: '', note: '' };
  if (k === 'park') return { ...base, paid: '' };
  // 住宿（2026-12-14）：入住日期（date）、晚數、發票總金額（paid）、收據照片（file）、住宿事由（reason）
  if (k === 'stay') return { ...base, nights: '1', paid: '', reason: '' };
  // 交通：tmode＝drive｜hsr｜tra｜bus｜taxi｜metro
  return { ...base, k: 'transit', tmode: 'drive', from: newEndpoint(), to: newEndpoint(), round: true, geo: null, manual: '',
    st_from: '', st_to: '', st_from_text: '', st_to_text: '', paid: '' };
}

export function newState(today) {
  return { date_from: today || '', date_to: today || '', desc: '', descTouched: false, items: [], claimsDropped: [] };
}

// ── 日期 ────────────────────────────────────────────────
function parts(d) { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(d || '')); return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null; }
export function validDate(d) {
  const p = parts(d);
  if (!p) return false;
  const t = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  return t.getUTCFullYear() === p[0] && t.getUTCMonth() === p[1] - 1 && t.getUTCDate() === p[2];
}
/** from～to 每一天（含頭尾）；日期不合法、迄日早於起日回 []；最多回 TRAVEL_MAX_DAYS + 1 天（讓呼叫端判斷超過） */
export function daysBetween(from, to) {
  if (!validDate(from) || !validDate(to) || to < from) return [];
  const a = parts(from);
  const out = [];
  for (let i = 0; i <= TRAVEL_MAX_DAYS; i++) {
    const t = new Date(Date.UTC(a[0], a[1] - 1, a[2] + i));
    const s = t.toISOString().slice(0, 10);
    out.push(s);
    if (s >= to) break;
  }
  return out;
}
export function rangeProblem(from, to, today) {
  if (!validDate(from) || !validDate(to)) return '請選出差起日與迄日';
  if (to < from) return '迄日不能早於起日';
  if (daysBetween(from, to).length > TRAVEL_MAX_DAYS) return `出差日期最多 ${TRAVEL_MAX_DAYS} 天，請拆成兩張單`;
  if (today && (from > today || to > today)) return '出差日期不能是未來的日子';
  return '';
}

// ── 站名 ────────────────────────────────────────────────
/** 打的站名 → 站代碼；找不到回 ''。台／臺通用；stations＝[[id, name]] */
export function resolveStation(text, stations) {
  const norm = (s) => String(s || '').trim().replace(/\s+/g, '').replace(/台/g, '臺');
  const t = norm(text);
  if (!t) return '';
  const list = Array.isArray(stations) ? stations : [];
  const hit = list.find((p) => norm(p[1]) === t) || list.find((p) => String(p[0]) === t);
  return hit ? String(hit[0]) : '';
}
export function stationNameOf(id, stations) {
  const hit = (Array.isArray(stations) ? stations : []).find((p) => String(p[0]) === String(id));
  return hit ? String(hit[1]) : String(id || '');
}

// ── 組 body ─────────────────────────────────────────────
export function geoKey(it) { return JSON.stringify([endpointBody(it.from), endpointBody(it.to)]); }
/** 這筆開車的地圖查詢結果還有效嗎（起訖沒改過） */
export function geoCurrent(it) { return !!(it && it.geo && it.geo.key === geoKey(it)); }
export function manualKm(it) {
  const s = String((it && it.manual) || '').trim();
  return /^\d{1,3}(\.\d)?$/.test(s) && Number(s) >= 0.1 && Number(s) <= 500 ? Number(s) : null;
}
/** 晚數：1～30 的整數（輸入的是字串）；不合格回 null（最多 30 晚＝一張單 31 天） */
export const STAY_NIGHTS_MAX = 30;
export const STAY_REASON_MAX = 100;
export function nightsNum(v) {
  const s = String(v === undefined || v === null ? '' : v).trim();
  return /^\d{1,2}$/.test(s) && Number(s) >= 1 && Number(s) <= STAY_NIGHTS_MAX ? Number(s) : null;
}
export function paidNum(v) {
  const s = String(v === undefined || v === null ? '' : v).trim();
  return /^\d{1,6}$/.test(s) && Number(s) >= 1 && Number(s) <= 100000 ? Number(s) : null;
}

/** 單筆明細 → body.items 的一筆（契約 1.2）。沒填完的欄位照實送（後端會回錯誤），不在這裡補任何值 */
export function itemBody(it) {
  if (it.k === 'stay') {
    const o = { k: 'stay', date: it.date, nights: nightsNum(it.nights) === null ? String(it.nights || '') : nightsNum(it.nights), paid: paidNum(it.paid) === null ? String(it.paid || '') : paidNum(it.paid), reason: String(it.reason || '').trim() };
    if (it.file) o.file = it.file;
    return o;
  }
  if (it.k === 'park') {
    const o = { k: 'park', date: it.date, paid: paidNum(it.paid) === null ? String(it.paid || '') : paidNum(it.paid) };
    if (it.file) o.file = it.file;
    if (String(it.note || '').trim()) o.note = String(it.note).trim();
    return o;
  }
  if (it.tmode === 'drive') {
    const o = { k: 'drive', date: it.date, from: endpointBody(it.from), to: endpointBody(it.to), round: !!it.round };
    if (geoCurrent(it) && it.geo.id) {
      if (it.geo.state === 'ok') o.geo_id = it.geo.id;
      else if (it.geo.state === 'fail' && manualKm(it) !== null) { o.manual_km = manualKm(it); o.geo_fail_id = it.geo.id; }
    }
    if (it.file) o.file = it.file;   // 收據選填
    if (String(it.note || '').trim()) o.note = String(it.note).trim();   // 同一天同一段路第二筆要寫原因（後端 dup_need_note）
    return o;
  }
  const o = { k: 'transit', date: it.date, mode: it.tmode };
  if (it.tmode !== 'metro') { o.st_from = it.st_from; o.st_to = it.st_to; }
  o.paid = paidNum(it.paid) === null ? String(it.paid || '') : paidNum(it.paid);
  if (it.file) o.file = it.file;
  if (String(it.note || '').trim()) o.note = String(it.note).trim();
  return o;
}
/** 整張 body（契約 1.2）。2026-12-16 起不再有「同仁申請餐費」（meal_claim）：查無出差單不能申請餐費，餐費只由後端依已核准出差單判斷 */
export function buildBody(S) {
  const items = S.items.map(itemBody);
  return { v: 1, date_from: S.date_from, date_to: S.date_to, desc: String(S.desc || '').trim(), items };
}
/** 附上的照片檔號（每筆最多 1 張；開車騎車選填），照明細順序 */
export function filesOf(S) { return S.items.map((it) => it.file).filter(Boolean); }

// ── 本機檢查（只擋「沒填、沒附、地圖沒查」；金額與期限的對錯由後端說了算）──
export function localProblems(S, today, active) {
  const out = [];
  const add = (msg, uid) => out.push({ msg, uid: uid || '' });
  const rp = rangeProblem(S.date_from, S.date_to, today);
  if (rp) add(rp);
  if (!String(S.desc || '').trim()) add('請填出差事由');
  // 2026-12-14（外部審查第 2 輪）：不在這裡擋「沒有任何明細」。純餐費單（一天已核准的非直營出差滿時數、沒有交通停車）後端算得出錢；
  // 有沒有東西可核給一律以後端試算為準：合計 > 0 才能送（travel-form problems()），0 筆又沒有餐費時後端回 no_items_no_meal 顯示在合計下方
  if (S.items.length > TRAVEL_MAX_ITEMS) add(`明細最多 ${TRAVEL_MAX_ITEMS} 筆`);
  const days = daysBetween(S.date_from, S.date_to);
  S.items.forEach((it, i) => {
    const n = i + 1;
    const where = `第 ${n} 筆`;
    if (!it.date || days.indexOf(it.date) === -1) add(`${where}：請選日期（要在出差起訖日內）`, it.uid);
    if (it.k === 'stay') {
      if (nightsNum(it.nights) === null) add(`${where}：住宿晚數要是 1～${STAY_NIGHTS_MAX} 的整數`, it.uid);
      else if (it.date && days.indexOf(it.date) !== -1 && days.indexOf(it.date) + nightsNum(it.nights) > days.length - 1) add(`${where}：入住日加晚數不能超過出差迄日（當天來回不能報住宿）`, it.uid);
      if (paidNum(it.paid) === null) add(`${where}：發票總金額要是 1～100,000 的整數元`, it.uid);
      if (!it.file) add(`${where}：住宿一定要附發票（收據）照片`, it.uid);
      if (!String(it.reason || '').trim()) add(`${where}：請寫住宿原因，以及已向哪位主管提報`, it.uid);
      else if (String(it.reason).trim().length > STAY_REASON_MAX) add(`${where}：住宿事由最多 ${STAY_REASON_MAX} 字`, it.uid);
      return;
    }
    if (it.k === 'park') {
      if (paidNum(it.paid) === null) add(`${where}：實付金額要是 1～100,000 的整數元`, it.uid);
      if (!it.file) add(`${where}：停車一定要附收據照片`, it.uid);
      return;
    }
    if (it.tmode === 'drive') {
      const stale = [['from', '起點'], ['to', '終點']].filter((x) => endpointStale(it[x[0]], active));
      if (stale.length) add(`${where}：${stale.map((x) => `${x[1]}的地標「${it[x[0]].lmName || it[x[0]].lm}」已停用`).join('、')}，請重新選擇地點`, it.uid);
      else if (!endpointFilled(it.from) || !endpointFilled(it.to)) add(Array.isArray(active) && active.length ? `${where}：請選擇起點和終點的地點` : `${where}：請填起點和終點（或選地標）`, it.uid);
      else if (!geoCurrent(it)) add(`${where}：請按「查距離」`, it.uid);
      else if (it.geo.state === 'ok') { /* 地圖查得 */ }
      else if (it.geo.state === 'fail' && manualKm(it) === null) add(`${where}：地圖查不到，請改選地標重查，或手填公里數（0.1～500，最多 1 位小數）`, it.uid);
      else if (it.geo.state !== 'ok' && it.geo.state !== 'fail') add(`${where}：請再按一次「查距離」`, it.uid);
      return;
    }
    if (it.tmode !== 'metro') {
      if (!it.st_from || !it.st_to) add(`${where}：請從清單選起站和迄站（選離你最近的火車站）`, it.uid);
    }
    if (paidNum(it.paid) === null) add(`${where}：實付金額要是 1～100,000 的整數元`, it.uid);
    if (!it.file) add(`${where}：大眾運輸、計程車一定要附票根或收據照片`, it.uid);
  });
  return out;
}

// ── 後端回的錯誤 → 就近顯示 ─────────────────────────────
/** errors:[{path,code,msg}] → {byItem: {<index>: [msg]}, general: [msg]}；path 形如 items[2].file、items.2.date */
/** 出差單時數資料有問題（mini 帶 hours_raw_bad、或後端試算回 trip_bad 的時數那種）給人看的中文；date 可省略 */
export function tripBadText(date) {
  return `${date ? `${date}：` : ''}這張出差單的時數資料有問題，請洽人資或資訊`;
}
/** 帶入的出差單裡「已核准、而且 hours_raw_bad」的列的日期（升冪）；days＝{日期: {rows}}。
 *  平台只對已核准（state ok）的列判斷時數，審核中、已作廢的壞時數列不影響餐費，所以不能因為它們擋送出（2026-12-14 外部審查第 2 輪） */
export function tripBadDates(days) {
  return Object.keys(days || {}).sort().filter((d) => days[d] && Array.isArray(days[d].rows) && days[d].rows.some((r) => r && r.hours_raw_bad === true && r.status === 'approved'));
}
/** 後端 trip_bad 錯誤（路徑 days.YYYY-MM-DD；訊息提到時數）→ 清楚的中文；其他 trip_bad 維持後端訊息 */
function errorText(e) {
  if (e && e.code === 'trip_bad' && /時數/.test(String(e.msg || ''))) {
    const m = /^days\.(\d{4}-\d{2}-\d{2})$/.exec(String(e.path || ''));
    return tripBadText(m ? m[1] : '');
  }
  return (e && (e.msg || e.code)) || '有欄位沒填對';
}

/**
 * 後端 errors 要給人看之前先過一遍（2026-12-16）：開車那筆已經按過「查距離」、結果是查不到（等著手填公里）時，
 * 後端試算回的 drive_no_km（「要先按『查距離』」）已經不對——同仁按過了，真正要做的是手填，本機檢查會顯示「地圖查不到…手填公里數」，所以這句拿掉，不要兩句互相矛盾。
 */
export function visibleErrors(errors, items) {
  return (Array.isArray(errors) ? errors : []).filter((e) => {
    if (!e || e.code !== 'drive_no_km') return true;
    const m = /^items(?:\[(\d+)\]|\.(\d+))/.exec(String(e.path || ''));
    const it = m ? (Array.isArray(items) ? items : [])[Number(m[1] !== undefined ? m[1] : m[2])] : null;
    return !(it && geoCurrent(it) && it.geo.state === 'fail');
  });
}

export function groupErrors(errors, itemCount) {
  const byItem = {};
  const general = [];
  (Array.isArray(errors) ? errors : []).forEach((e) => {
    const text = errorText(e);
    const m = /^items(?:\[(\d+)\]|\.(\d+))/.exec(String((e && e.path) || ''));
    const idx = m ? Number(m[1] !== undefined ? m[1] : m[2]) : -1;
    if (idx >= 0 && idx < itemCount) (byItem[idx] = byItem[idx] || []).push(text);
    else general.push(text);
  });
  return { byItem, general };
}

/** 後端 errors 裡第 idx 筆明細的錯誤碼（就近顯示按鈕用，例如 manual_not_allowed → 「重新查距離」） */
export function itemErrorCodes(errors, idx) {
  return (Array.isArray(errors) ? errors : []).filter((e) => {
    const m = /^items(?:\[(\d+)\]|\.(\d+))/.exec(String((e && e.path) || ''));
    return m && Number(m[1] !== undefined ? m[1] : m[2]) === idx;
  }).map((e) => String((e && e.code) || ''));
}

// ── 草稿（不存照片檔號、不存地圖查詢結果：回來要重附、重查）──
export function draftOf(S) {
  return {
    date_from: S.date_from, date_to: S.date_to, desc: S.desc,
    items: S.items.map((it) => (it.k === 'stay'
      ? { k: 'stay', date: it.date, nights: it.nights, paid: it.paid, reason: it.reason }
      : it.k === 'park'
      ? { k: 'park', date: it.date, paid: it.paid, note: it.note }
      : { k: 'transit', date: it.date, tmode: it.tmode, from: it.from, to: it.to, round: it.round, manual: it.manual,
        st_from: it.st_from, st_to: it.st_to, st_from_text: it.st_from_text, st_to_text: it.st_to_text, paid: it.paid, note: it.note }))
  };
}
function cleanEndpoint(e) {
  const x = e && typeof e === 'object' ? e : {};
  const o = { mode: x.mode === 'lm' ? 'lm' : 'text', text: String(x.text || ''), lm: String(x.lm || ''), lmName: String(x.lmName || '') };
  if (x.other === true && o.mode === 'text') o.other = true;   // 選了「其他地點」但還沒打字
  return o;
}
export function stateFromDraft(d, today) {
  const S = newState(today);
  if (!d || typeof d !== 'object') return S;
  if (validDate(d.date_from)) S.date_from = d.date_from;
  if (validDate(d.date_to)) S.date_to = d.date_to;
  S.desc = String(d.desc || '');
  S.descTouched = !!S.desc;
  // 舊草稿可能帶 claims（以前的「申請這天的餐費」）：不再載入，只記下哪幾天，畫面提醒一句
  S.claimsDropped = Array.isArray(d.claims) ? d.claims.filter(validDate) : [];
  (Array.isArray(d.items) ? d.items : []).slice(0, TRAVEL_MAX_ITEMS).forEach((x) => {
    if (!x || typeof x !== 'object') return;
    if (x.k === 'stay') { const it = newItem('stay', x.date); it.nights = String(x.nights === undefined ? '1' : x.nights); it.paid = String(x.paid === undefined ? '' : x.paid); it.reason = String(x.reason || ''); S.items.push(it); return; }
    if (x.k === 'park') { const it = newItem('park', x.date); it.paid = String(x.paid === undefined ? '' : x.paid); it.note = String(x.note || ''); S.items.push(it); return; }
    const it = newItem('transit', x.date);
    it.tmode = ['drive', 'hsr', 'tra', 'bus', 'taxi', 'metro'].indexOf(x.tmode) !== -1 ? x.tmode : 'drive';
    it.from = cleanEndpoint(x.from); it.to = cleanEndpoint(x.to); it.round = x.round !== false; it.manual = String(x.manual || '');
    it.st_from = String(x.st_from || ''); it.st_to = String(x.st_to || ''); it.st_from_text = String(x.st_from_text || ''); it.st_to_text = String(x.st_to_text || '');
    it.paid = String(x.paid === undefined ? '' : x.paid); it.note = String(x.note || '');
    S.items.push(it);
  });
  return S;
}

// ── 改完再送：後端存的正規化 body（1.3）→ 狀態 ──
export function stateFromBody(body, cfg) {
  const b = body && typeof body === 'object' ? body : {};
  const lms = (cfg && Array.isArray(cfg.landmarks) ? cfg.landmarks : []);
  const lmName = (id) => { const l = lms.find((x) => String(x.id) === String(id)); return l ? l.name : ''; };
  const S = newState('');
  S.date_from = validDate(b.date_from) ? b.date_from : '';
  S.date_to = validDate(b.date_to) ? b.date_to : '';
  S.desc = String(b.desc || '');
  S.descTouched = true;
  const ep = (x, label) => (x && x.lm ? { mode: 'lm', text: '', lm: String(x.lm), lmName: lmName(x.lm) || label || '' } : { mode: 'text', text: String((x && x.text) || ''), lm: '', lmName: '' });
  (Array.isArray(b.items) ? b.items : []).forEach((x) => {
    if (!x || typeof x !== 'object') return;
    if (x.k === 'meal_claim') { if (validDate(x.date)) S.claimsDropped.push(x.date); return; }   // 舊單的「同仁申請餐費」不帶進新的再送（見 buildBody）
    if (x.k === 'stay') {
      const it = newItem('stay', x.date);
      it.nights = String(x.nights === undefined ? '1' : x.nights); it.paid = String(x.paid === undefined ? '' : x.paid); it.file = String(x.file || ''); it.reason = String(x.reason || '');
      S.items.push(it); return;
    }
    if (x.k === 'park') {
      const it = newItem('park', x.date);
      it.paid = String(x.paid === undefined ? '' : x.paid); it.file = String(x.file || ''); it.note = String(x.note || '');
      S.items.push(it); return;
    }
    const it = newItem('transit', x.date);
    const c = x.calc || {};
    if (x.k === 'drive') {
      it.tmode = 'drive';
      it.file = String(x.file || '');
      it.from = ep(x.from, c.from_label); it.to = ep(x.to, c.to_label); it.round = x.round !== false;
      if (x.geo_id) it.geo = { key: geoKey(it), state: 'ok', id: String(x.geo_id), status: 'ok', km10: c.km10, from_label: c.from_label || '', to_label: c.to_label || '' };
      else if (x.geo_fail_id) { it.geo = { key: geoKey(it), state: 'fail', id: String(x.geo_fail_id), status: 'manual' }; it.manual = x.manual_km === undefined ? '' : String(x.manual_km); }
      it.note = String(x.note || '');
    } else {
      it.tmode = ['hsr', 'tra', 'bus', 'taxi', 'metro'].indexOf(x.mode) !== -1 ? x.mode : 'tra';
      it.st_from = String(x.st_from || ''); it.st_to = String(x.st_to || '');
      it.st_from_text = x.st_from ? stationNameOf(x.st_from, cfg && cfg.stations) : ''; it.st_to_text = x.st_to ? stationNameOf(x.st_to, cfg && cfg.stations) : '';
      it.paid = String(x.paid === undefined ? '' : x.paid); it.file = String(x.file || ''); it.note = String(x.note || '');
    }
    S.items.push(it);
  });
  return S;
}
