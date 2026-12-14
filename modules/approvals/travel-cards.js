/**
 * modules/approvals/travel-cards.js — 差旅餐費單的明細 HTML（純字串函式，不碰 DOM，方便測試）
 * 設計：docs/approvals/travel-spec.md 第 8.2 節。簽核人、財務、送件人展開明細都走這裡（cards.js bodyHtml 的 travel 分支）。
 *
 * 不算錢：每個金額都是後端寫進單子的值（body.items[].calc.amount／granted、body.days[].meal.amount、body.totals）；
 * 算式文字只是把後端存的欄位（km10、legs、rate_c、cap、granted…）串成一句話，不做運算。
 */
'use strict';

import { TRAVEL_FLAG_LABEL, TRAVEL_FLAG_INFO, TRAVEL_MODE_LABEL, money, fmtTenth, fmtHundredth, changeText } from './lib.js';

// 站代碼 → 站名（單上只存代碼；明細開啟前由 loadStationNames 補，沒載到就顯示代碼）
let stationNames = null;
export function setStationNames(list) {
  stationNames = new Map();
  (Array.isArray(list) ? list : []).forEach((p) => { if (Array.isArray(p) && p.length >= 2) stationNames.set(String(p[0]), String(p[1])); });
}
export function stationName(id) {
  const k = String(id === undefined || id === null ? '' : id);
  return (stationNames && stationNames.get(k)) || k;
}
let namesLoading = null;
/** 讀一次 apvTravelCfgGet 拿站名表（只在要展開差旅單明細時呼叫；失敗就算了，畫面顯示代碼） */
export function loadStationNames(ctx) {
  if (stationNames) return Promise.resolve();
  if (!namesLoading) {
    namesLoading = ctx.api.call('approvals', 'apvTravelCfgGet', {}).then((r) => {
      if (r && r.ok && r.data && Array.isArray(r.data.stations)) setStationNames(r.data.stations);
    }).catch(() => {}).then(() => { namesLoading = null; });
  }
  return namesLoading;
}

const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
export function weekday(date) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ''));
  if (!m) return '';
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return WEEK[d.getUTCDay()] || '';
}
export function dateText(date) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ''));
  return m ? `${m[1]}/${m[2]}/${m[3]}（${weekday(date)}）` : String(date || '');
}
function hhmm(ms) {
  if (typeof ms !== 'number' || !isFinite(ms)) return '';
  // 台北時間，不靠瀏覽器時區
  return new Date(ms + 8 * 3600 * 1000).toISOString().slice(11, 16);
}

export function flagLabel(code) { return TRAVEL_FLAG_LABEL[code] || String(code || ''); }
/** 旗標 → tag HTML；說明來源類（用地標）灰色，其餘黃色 */
export function flagTags(flags, esc) {
  const list = Array.isArray(flags) ? flags : [];
  return list.map((c) => `<span class="tag ${TRAVEL_FLAG_INFO.indexOf(c) !== -1 ? '' : 'tag-warn'}" data-flag="${esc(c)}">${esc(flagLabel(c))}</span>`).join(' ');
}

/** 一張單上所有「要注意」的事（含明細旗標、整張提醒、出差單狀態）：[{code, date?, k?}]；用地標不算 */
export function travelNotes(body) {
  const b = body || {};
  const out = [];
  const has = (code, date) => out.some((o) => o.code === code && o.date === date);
  (Array.isArray(b.items) ? b.items : []).forEach((it) => {
    const fl = (it && it.calc && Array.isArray(it.calc.flags)) ? it.calc.flags : [];
    // dup_item 每筆在 warns 已有一筆（含備註），明細旗標不重複算（同後端 apvTravelWarnN_）
    fl.forEach((c) => { if (TRAVEL_FLAG_INFO.indexOf(c) === -1 && c !== 'dup_item') out.push({ code: c, date: it.date, k: it.k }); });
  });
  (Array.isArray(b.warns) ? b.warns : []).forEach((w) => { if (w && w.code) out.push({ code: w.code, date: w.date, k: w.k, changed: Array.isArray(w.changed) ? w.changed : undefined }); });
  (Array.isArray(b.days) ? b.days : []).forEach((d) => {
    const t = (d && d.trip) || {};
    if (t.state === 'pending' && !has('trip_pending', d.date)) out.push({ code: 'trip_pending', date: d.date });
    if (t.state === 'unavailable' && !has('trip_unavailable', d.date)) out.push({ code: 'trip_unavailable', date: d.date });
    if (typeof t.fetched_at === 'number' && typeof t.fresh_at === 'number' && t.fetched_at - t.fresh_at >= 30 * 60 * 1000 && !has('trip_stale', d.date)) out.push({ code: 'trip_stale', date: d.date });
  });
  return out;
}
/** 卡片黃色 tag 用的件數：後端算好的 warn_n（列表列不帶 body，只帶這個數字）優先；沒有才從 body 自己數；兩者都沒有回 0 */
export function travelFlagCount(form) {
  if (form && typeof form.warn_n === 'number' && isFinite(form.warn_n) && form.warn_n > 0) return form.warn_n;
  if (form && typeof form.warn_n === 'number') return 0;
  const b = form && form.body;
  return b && typeof b === 'object' ? travelNotes(b).length : 0;
}

const SIDE = 'display:flex;justify-content:space-between;gap:var(--space-3);align-items:baseline';
const AMT = 'white-space:nowrap;font-weight:var(--fw-medium)';
const BOX = 'border:1px solid var(--line);border-radius:var(--radius);padding:var(--space-3);background:var(--card)';
const WARN_BOX = 'border:1px solid var(--warn);border-radius:var(--radius);padding:var(--space-3);background:var(--warn-light)';

function nz(v) { return typeof v === 'number' && isFinite(v) ? money(v) : '—'; }

/** 開車騎車的第二行算式（後端存的欄位串成句，不運算） */
export function driveFormula(it) {
  const c = (it && it.calc) || {};
  const src = c.src === 'manual' ? '手填' : c.src === 'landmark' ? '地標＋地圖' : '地圖查得';
  return `${src} ${fmtTenth(c.km10)} 公里 × ${c.legs === undefined ? '' : c.legs} × 每公里 ${fmtHundredth(c.rate_c)} 元＝${nz(c.amount)}`;
}
/** 交通（非開車）的第二行算式 */
export function transitFormula(it) {
  const c = (it && it.calc) || {};
  const paid = `實付 ${nz(it && it.paid)}`;
  if (c.cap_src === 'tra' && typeof c.cap === 'number') return `${paid}，自強號上限 ${nz(c.cap)}，核給 ${nz(c.granted)}`;
  if (c.cap_src === 'no_fare') return `${paid}，查無自強號區間（不設上限），核給 ${nz(c.granted)}`;
  return `${paid}，不設上限，核給 ${nz(c.granted)}`;
}
/** 停車的第二行算式。parkCap＝本單費率快照的每日上限 */
export function parkFormula(it, parkCap) {
  const c = (it && it.calc) || {};
  const paid = `實付 ${nz(it && it.paid)}`;
  const left = c.day_cap_left;
  if (typeof left === 'number' && typeof parkCap === 'number' && left !== parkCap) return `${paid}，當日剩餘上限 ${nz(left)}（每日上限 ${nz(parkCap)}），核給 ${nz(c.granted)}`;
  return `${paid}，上限 ${nz(typeof left === 'number' ? left : parkCap)}，核給 ${nz(c.granted)}`;
}
/** 住宿的第二行算式，例「2 晚 × 上限 1,200＝2,400，發票 3,000，核給 2,400」（後端 apvTravelStayFormula_ 同一句；欄位都是後端存的，不運算） */
export function stayFormula(it) {
  const c = (it && it.calc) || {};
  return `${c.nights === undefined ? '' : c.nights} 晚 × 上限 ${nz(c.cap_night)}＝${nz(c.cap_total)}，發票 ${nz(it && it.paid)}，核給 ${nz(c.granted)}`;
}
export function mealText(meal, cfg) {
  const m = meal || {};
  if (m.basis === 'claim') return '同仁申請（查無出差單，簽核人整張判斷）';
  if (m.basis === 'trip' && Number(m.amount) > 0) return `出差地點不是直營門市、當天出差滿 ${cfg && cfg.meal_min_h !== undefined ? cfg.meal_min_h : ''} 小時，系統自動加`;
  return m.reason ? String(m.reason) : '不給餐費';
}

/** 一個項目（明細一列）：標題＋金額、算式、旗標 */
function itemRowHtml(it, cfg, esc) {
  const c = it.calc || {};
  let title; let formula; let amount;
  if (it.k === 'drive') {
    title = `${esc(dateText(it.date))}　交通・自行開車騎車　${esc(c.from_label || '')} → ${esc(c.to_label || '')}　${it.round ? '來回' : '單程'}`;
    formula = driveFormula(it);
    amount = c.amount;
  } else if (it.k === 'transit') {
    const mode = TRAVEL_MODE_LABEL[it.mode] || it.mode || '';
    const route = it.mode === 'metro' ? '' : `　${stationName(it.st_from)} → ${stationName(it.st_to)}`;
    title = `${esc(dateText(it.date))}　交通・${esc(mode)}${esc(route)}`;
    formula = transitFormula(it);
    amount = c.granted;
  } else if (it.k === 'park') {
    title = `${esc(dateText(it.date))}　停車費${it.note ? `　${esc(it.note)}` : ''}`;
    formula = parkFormula(it, cfg && cfg.park_cap);
    amount = c.granted;
  } else if (it.k === 'stay') {
    title = `入住 ${esc(dateText(it.date))}　住宿 ${esc(it.nights === undefined ? '' : it.nights)} 晚`;
    formula = stayFormula(it);
    amount = c.granted;
  } else {
    return '';
  }
  return `<div class="stack" data-role="travel-item" data-k="${esc(it.k)}" style="${BOX}">
    <div style="${SIDE}"><div>${title}</div><div style="${AMT}">${esc(nz(amount))}</div></div>
    <div class="field-hint" data-role="travel-formula">${esc(formula)}</div>
    ${it.k === 'stay' ? `<div class="field-hint" data-role="travel-stay-reason">住宿事由：${esc(it.reason || '')}</div>` : it.k !== 'park' && it.note ? `<div class="field-hint" data-role="travel-note">備註：${esc(it.note)}</div>` : ''}
    ${flagTags(c.flags, esc) ? `<div class="btn-row">${flagTags(c.flags, esc)}</div>` : ''}
  </div>`;
}

function dayHtml(d, items, cfg, esc) {
  const t = d.trip || {};
  const rows = Array.isArray(t.rows) ? t.rows : [];
  const stateTxt = t.state === 'ok' ? '已帶入出差單' : t.state === 'pending' ? '出差單審核中' : t.state === 'unavailable' ? '送單當時讀不到出差單' : '查無出差單';
  const when = hhmm(t.fetched_at);
  const rowsHtml = rows.map((r) => `<div data-role="travel-trip-row">${esc(r.status === 'approved' ? '已核准' : r.status === 'pending' ? '審核中' : (r.status || ''))}　地點 ${esc(r.place || '（未填）')}　事由 ${esc(r.why || '')}　${r.hours !== undefined && r.hours !== null && r.hours !== '' ? `${esc(r.hours)} 小時` : '時數未填'}${r.store ? `　${esc(r.store)}` : ''}</div>`).join('');
  const claims = items.filter((it) => it.k === 'meal_claim' && it.date === d.date);
  const mealFlags = claims.reduce((acc, it) => acc.concat((it.calc && it.calc.flags) || []), []);
  const m = d.meal || {};
  return `<div class="stack" data-role="travel-day" data-date="${esc(d.date)}" style="${BOX}">
    <div style="${SIDE}"><div class="card-title">${esc(dateText(d.date))}</div><div class="field-hint">${esc(stateTxt)}${when ? `（資料時間 ${esc(when)}）` : ''}</div></div>
    ${rowsHtml}
    <div style="${SIDE}"><div>餐費補助<span class="field-hint">　${esc(mealText(m, cfg))}</span></div><div style="${AMT}">${esc(nz(m.amount === undefined ? 0 : m.amount))}</div></div>
    ${flagTags(mealFlags, esc) ? `<div class="btn-row">${flagTags(mealFlags, esc)}</div>` : ''}
  </div>`;
}

/** 差旅單展開後的明細（cards.js bodyHtml 的 travel 分支）。body 是後端存的正規化結果（1.3 節） */
export function travelBodyHtml(form, esc) {
  const b = (form && form.body) || {};
  const cfg = b.cfg || {};
  const items = Array.isArray(b.items) ? b.items : [];
  const days = Array.isArray(b.days) ? b.days : [];
  const t = b.totals || {};
  const notes = travelNotes(b);
  const noteHtml = notes.length
    ? `<div data-role="travel-notes" style="${WARN_BOX}"><div class="card-title">有 ${notes.length} 項要注意</div>
        <div class="btn-row">${notes.map((n) => `<span class="tag tag-warn" data-flag="${esc(n.code)}">${esc(n.date ? `${n.date.slice(5).replace('-', '/')} ` : '')}${esc(flagLabel(n.code))}${n.code === 'resubmit_changed' && changeText(n.changed) ? esc(`（${changeText(n.changed)}）`) : ''}</span>`).join(' ')}</div></div>`
    : '';
  const period = b.date_from ? (b.date_to && b.date_to !== b.date_from ? `${b.date_from} ～ ${b.date_to}` : b.date_from) : '';
  const itemRows = items.map((it) => itemRowHtml(it, cfg, esc)).join('');
  const hasStay = items.some((it) => it && it.k === 'stay');
  const rate = cfg.rate_c !== undefined
    ? `本單費率：每公里 ${fmtHundredth(cfg.rate_c)} 元、停車每日 ${nz(cfg.park_cap)}${hasStay && typeof cfg.stay_cap === 'number' ? `、住宿每晚 ${nz(cfg.stay_cap)}` : ''}、餐費 ${nz(cfg.meal_amt)}、滿 ${cfg.meal_min_h} 小時${cfg.fare_ver ? `；票價表 ${cfg.fare_ver}` : ''}`
    : '';
  return `<div class="stack" data-role="travel-body">
    ${noteHtml}
    <table class="table" style="min-width:0"><tbody><tr><th>出差期間</th><td style="white-space:normal">${esc(period)}</td></tr><tr><th>事由</th><td style="white-space:normal">${esc(b.desc || '')}</td></tr></tbody></table>
    ${days.map((d) => dayHtml(d, items, cfg, esc)).join('')}
    ${itemRows ? `<div class="card-title">${hasStay ? '交通、停車與住宿' : '交通與停車'}</div>${itemRows}` : ''}
    <div class="stack" data-role="travel-totals" style="${BOX}">
      <div style="${SIDE}"><div>開車騎車</div><div style="${AMT}">${esc(nz(t.drive))}</div></div>
      <div style="${SIDE}"><div>大眾運輸</div><div style="${AMT}">${esc(nz(t.transit))}</div></div>
      <div style="${SIDE}"><div>停車</div><div style="${AMT}">${esc(nz(t.park))}</div></div>
      <div style="${SIDE}"><div>餐費</div><div style="${AMT}">${esc(nz(t.meal))}</div></div>
      ${t.stay !== undefined ? `<div style="${SIDE}" data-role="travel-stay-total"><div>住宿</div><div style="${AMT}">${esc(nz(t.stay))}</div></div>` : ''}
      <div style="${SIDE}"><div class="card-title">合計</div><div class="card-title" style="${AMT}">NT$ ${esc(nz(t.total !== undefined ? t.total : form && form.amount))}</div></div>
    </div>
    ${rate ? `<div class="field-hint" data-role="travel-rate">${esc(rate)}</div>` : ''}
  </div>`;
}
