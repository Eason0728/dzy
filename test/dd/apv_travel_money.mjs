// node test/dd/apv_travel_money.mjs —— 資料帶入測試：差旅餐費（含停車、大眾運輸、住宿）金額
//
// 每次全部重抽（費率、上限、餐費門檻、關鍵字、日期、出差單、里程、起訖、實付、晚數、別張單已給額），印種子；E2E_SEED=<n> 重現。
// 預期值由本檔照規格自己算（docs/approvals/travel-spec.md 1.3、2.3、3、4.4、5、6、17；路線 adv-matrix.md 第 10 節與 spec.md 核決權限預設表），
// 不呼叫任何系統計算函式。受測物＝apps-script/platform 的真 .gs 載進 node vm。
//   甲段：apvTravelCalc_（純函式）逐張逐筆比對金額、錯誤碼、餐費、提醒。
//   乙段：走 doPost（設定存檔→出差單快照→地圖紀錄→收據→試算→送單→簽核／退回／撤回／作廢／匯款→再送），跨張單上限、匯款清單、簽核級距。
// ⚠ 姓名、工號、店名、地址全是假資料（dzy 是 public repo）。不打任何網路。
//
// 「今天」不看真實時鐘：乙段每批由種子決定一個假時間（含台北 00:00 整與 23:59:59），裝進沙盒的 Date；同一個種子哪天跑都一樣。
// 證明抓得到錯：E2E_MUTATE=park_cap｜drive_floor｜drop_park_subtotal｜meal_strict｜spend_level｜now_minus_day｜resub_route（只改記憶體裡的原始碼，預期變紅）。

'use strict';

import crypto from 'node:crypto';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { seeded, checker, stable, sourceReader } from './dd1230_lib.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DIR = path.join(ROOT, 'apps-script', 'platform');
const read = sourceReader({
  park_cap: { file: 'ApprovalTravel.gs', from: 'var gr = Math.min(pp, left);', to: 'var gr = Math.min(pp, snap.park_cap);' },
  drive_floor: { file: 'ApprovalTravel.gs', from: 'Math.floor((km10 * snap.rate_c * legs + 500) / 1000)', to: 'Math.floor((km10 * snap.rate_c * legs) / 1000)' },
  drop_park_subtotal: { file: 'ApprovalTravel.gs', from: 'totals.total = totals.drive + totals.transit + totals.park + totals.meal + stayTotal;', to: 'totals.total = totals.drive + totals.transit + totals.meal + stayTotal;' },
  meal_strict: { file: 'ApprovalTravel.gs', from: 'if (sum >= minC)', to: 'if (sum > minC)' },
  spend_level: { file: 'Approvals.gs', from: "['spend', 1, 5000,", to: "['spend', 1, 4999," },
  now_minus_day: { file: 'Approvals.gs', from: 'function apvNow_() { return Date.now(); }', to: 'function apvNow_() { return Date.now() - 86400000; }' },
  // 只改「再送」那一條路：路線用 1 元去算（送單不受影響）
  resub_route: { file: 'Approvals.gs', from: "var rt = apvRouteFor_(c, f, norm.kind, norm.amount, norm.subject, f.type === 'personnel'", to: "var rt = apvRouteFor_(c, f, norm.kind, 1, norm.subject, f.type === 'personnel'" }
});
const FILES = ['Auth.gs', 'Users.gs', 'Staff.gs', 'StaffClock.gs', 'Regions.gs', 'Perms.gs', 'PermActions.gs', 'ApprovalRoute.gs', 'ApprovalTravelFare.gs', 'ApprovalTravel.gs', 'ApprovalAdvMonthly.gs', 'Approvals.gs', 'Code.gs'];
const SRC = FILES.map((f) => [f, read(path.join(DIR, f))]);

const R = seeded();
const { SEED, ri, pick, chance, shuffle } = R;
const C = checker(SEED, 'test/dd/apv_travel_money.mjs');
console.log('E2E_SEED=' + SEED);
const cover = {};
const hit = (k) => { cover[k] = (cover[k] || 0) + 1; };

const DAY = 86400000, TZ = 8 * 3600000;
const ymdOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const addDays = (ymd, n) => ymdOf(Date.parse(ymd + 'T00:00:00Z') + n * DAY);
const diffDays = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY);
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

// ============================================================
// 甲段沙盒與票價表（自己解碼，不呼叫 apvTraFare_）
// ============================================================
const pure = {};
vm.createContext(pure);
SRC.filter(([f]) => f === 'ApprovalTravelFare.gs' || f === 'ApprovalTravel.gs').forEach(([f, code]) => vm.runInContext(code, pure, { filename: f }));
const STATIONS = pure.APV_TRA_STATIONS.map((s) => s[0]);
const FARE = new Map();
{
  let off = 0;
  for (let i = 0; i < STATIONS.length; i++) for (let j = i + 1; j < STATIONS.length; j++) {
    const v = parseInt(pure.APV_TRA_FARE_PACK.slice(off, off + 3), 36);
    FARE.set(STATIONS[i] + '|' + STATIONS[j], v); FARE.set(STATIONS[j] + '|' + STATIONS[i], v);
    off += 3;
  }
  C.ok(STATIONS.length === 241 && off === pure.APV_TRA_FARE_PACK.length, '票價表 241 站、上三角 28,920 格長度相符');
  const code = (name) => pure.APV_TRA_STATIONS.find((s) => s[1] === name)[0];
  // 規格 3.1 抽查值
  [['臺北', '新竹', 253], ['新竹', '臺中', 278], ['臺北', '臺中', 500], ['新竹', '竹北', 34], ['新竹', '苗栗', 115]].forEach(([a, b, v]) => C.eq(FARE.get(code(a) + '|' + code(b)), v, '票價抽查 ' + a + '–' + b));
}
const FARE_VER = 'TDX-2026-10-04';

// ============================================================
// 起訖點：canon 是「同一個地方」的正本寫法，variant 是同仁可能打的樣子（空白、全形）
// ============================================================
const CANON = ['測試市假想路1號', '樣本市示範街22號', '模擬市abc大樓', '虛構里3號', '範例路四段'];
const VARIANTS = new Map();
CANON.forEach((c, i) => {
  const full = c.replace(/[0-9a-z]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0xFEE0));
  [c, c.slice(0, 3) + ' ' + c.slice(3), '　' + c + ' ', full, c.toUpperCase()].forEach((v) => VARIANTS.set(v, i));
});
const VARIANT_LIST = [...VARIANTS.keys()];
const canonText = (v) => CANON[VARIANTS.get(v)];
const keyOf = (p) => (p && p.lm ? 'lm:' + p.lm : p && typeof p.text === 'string' && VARIANTS.has(p.text.trim()) ? 't:' + canonText(p.text.trim()) : p && VARIANTS.has(p.text) ? 't:' + canonText(p.text) : '');

// ============================================================
// 出差單
// ============================================================
const DEFAULT_KEYS = ['光復', '金山', '六張犁', '瑞光', '美村', '文心', '總部', '鼎兆元'];
const NONDIRECT = ['頭份示範點', '竹北假想飯店', '央廚', '員林樣本場', '客戶甲公司'];
const directPlace = (keys) => { const k = pick(keys); return pick(['台中' + k + '店', k, k.slice(0, 1) + ' ' + k.slice(1) + '門市', '　' + k + '　', '甲地、' + k]); };
function genHours(minH, badP) {
  const m = Math.round(minH * 1000);
  const milli = pick([m - 1, m, m + 1, m - 10, m + 10, m - 250, m + 250, 250, 1000, 8000, 24000, ri(1, 12000), ri(1, 24000), 3100, 2900, 5990, 5995, 5999, 6000]);
  const kind = ri(1, 100);
  if (kind <= 14) { hit('hours_blank'); return pick(['', null, 0, '0', '0.0']); }
  if (chance(badP)) { hit('hours_bad'); return pick([-1, 24.001, 25, '6h', '   ', '-3', 'abc', 100]); }
  const v = Math.min(Math.max(milli, 1), 24000) / 1000;
  return chance(0.7) ? v : String(v);
}
/** 時數解讀（規格 5.1 第 3 點）：null＝整天；-1＝壞值；其他＝千分之一小時 */
function parseHours(v) {
  if (v === '' || v === null || v === undefined) return null;
  let n;
  if (typeof v === 'number') n = v;
  else if (typeof v === 'string' && /^\d+(\.\d+)?$/.test(v.trim())) n = Number(v.trim());
  else return -1;
  if (!(n >= 0 && n <= 24)) return -1;
  return n === 0 ? null : Math.round(n * 1000);
}
function genRows(cfg, profile, badP) {
  const rows = [];
  const n = pick([1, 1, 1, 2, 2, 3]);
  for (let i = 0; i < n; i++) {
    const kind = profile === 'direct' ? 'direct' : profile === 'mixed' ? (i === 0 ? 'direct' : 'non') : pick(['non', 'non', 'non', 'direct', 'blank']);
    const place = kind === 'direct' && cfg.nomeal_keys.length ? directPlace(cfg.nomeal_keys) : kind === 'blank' ? pick(['', '　 ']) : pick(NONDIRECT);
    const row = { place, why: '測試事由', hours: genHours(cfg.meal_min_h, badP), start: '', end: '', status: 'approved', store: 'hq' };
    if (chance(badP / 2)) { row.hours_raw_bad = true; hit('hours_raw_bad'); }
    rows.push(row);
  }
  if (chance(0.15)) rows.push({ place: pick(NONDIRECT), why: '作廢的', hours: pick([8, -5, 'x']), start: '', end: '', status: pick(['cancelled', 'rejected', 'pending']), store: 'hq' });
  return shuffle(rows);
}
function genDayTrip(cfg, nowMs, forceState, badP = 0.008) {
  const fresh = (fetched) => pick([fetched - 60000, fetched - 60000, fetched - 29 * 60000 - 59999, fetched - 30 * 60000, fetched - 5 * 3600000, null]);
  const state = forceState || pick(['ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'none', 'pending', 'unavailable']);
  const fetched = nowMs - pick([60000, 300000, 3600000, 7200000]);      // 7,200,000＝剛好 2 小時，仍有效
  const out = { state, fetched_at: fetched, fresh_at: fresh(fetched), rows: [] };
  if (state === 'ok') out.rows = genRows(cfg, pick(['any', 'any', 'any', 'direct', 'mixed']), badP);
  if (state === 'pending') out.rows = [{ place: pick(NONDIRECT), why: '審核中', hours: 8, start: '', end: '', status: 'pending', store: 'hq' }];
  return out;
}

// ============================================================
// 預期值（照規格）
// ============================================================
function driveAmount(km10, rateC, legs) {        // 6.1：公里(0.1)×費率×趟數，只在這一步四捨五入到元
  const milliYuan = km10 * rateC * legs;
  return Math.floor(milliYuan / 1000) + (milliYuan % 1000 >= 500 ? 1 : 0);
}
const isIntPaid = (v) => (typeof v === 'number' ? Number.isInteger(v) : typeof v === 'string' && /^\d{1,9}$/.test(v.trim())) ? Number(v) : null;
const legsOf = (it) => {
  if (it.k === 'drive') { const a = keyOf(it.from), b = keyOf(it.to); if (!a || !b) return []; return it.round === true ? [...new Set(['d|' + a + '>' + b, 'd|' + b + '>' + a])] : ['d|' + a + '>' + b]; }
  if (it.k === 'transit' && it.mode !== 'metro' && ['hsr', 'tra', 'bus', 'taxi'].includes(it.mode)) return ['t|' + it.mode + '|' + it.st_from + '>' + it.st_to];
  return [];
};

/**
 * ctx：{cfg, today, nowMs, emp, baseDate, baseRange, formId, trips, geos, others:[{id, items, days}], sha:{檔號:雜湊}, stayOn, noMapping}
 * others[].items 用本檔自己的形狀：{k, date, from, to, round, mode, st_from, st_to, nights, granted, file}
 */
function expectCalc(body, ctx) {
  const cfg = ctx.cfg, errors = [];
  const E = (p, c) => errors.push(p + '|' + c);
  if (body.v !== 1) E('v', 'bad_request');
  if (!String(body.desc || '').trim() || String(body.desc).trim().length > 200) E('desc', 'bad_desc');
  const df = body.date_from, dt = body.date_to;
  let datesOk = true;
  if (df > dt) { E('date_to', 'bad_date'); datesOk = false; }
  if (datesOk && diffDays(df, dt) + 1 > 31) { E('date_to', 'too_many_days'); datesOk = false; }
  if (datesOk && dt > ctx.today) E('date_to', 'future_date');
  let base = ctx.today;
  if (ctx.baseDate) {
    if (ctx.baseDate > ctx.today) E('base_date', 'bad_request');
    else if (ctx.baseRange && datesOk && df >= ctx.baseRange.date_from && dt <= ctx.baseRange.date_to) base = ctx.baseDate;
  }
  if (datesOk && df < addDays(base, -cfg.deadline_days)) E('date_from', 'too_late');
  const days = [];
  if (datesOk) for (let d = df; d <= dt; d = addDays(d, 1)) days.push(d);

  // 別張有效單已用掉的
  const oPark = {}, oMeal = new Set(), oLeg = new Set(), oNight = new Set(), oSha = new Set();
  (ctx.others || []).filter((o) => !(ctx.formId && o.id === ctx.formId)).forEach((o) => {
    o.days.forEach((d) => { if (d.amount > 0) oMeal.add(d.date); });
    o.items.forEach((it) => {
      if (it.k === 'park') oPark[it.date] = (oPark[it.date] || 0) + it.granted;
      if (it.k === 'stay') for (let n = 0; n < it.nights; n++) oNight.add(addDays(it.date, n));
      legsOf(it).forEach((l) => oLeg.add(it.date + '#' + l));
      if (it.file) oSha.add(ctx.sha[it.file]);
    });
  });

  let items = body.items;
  if (items.length > 30) { E('items', 'bad_items'); items = items.slice(0, 30); }
  const used = {}, files = new Set(), shas = new Set(), legs = new Set(), nightsSeen = new Set(), claims = {};
  const totals = { drive: 0, transit: 0, park: 0, meal: 0 };
  let stayTotal = 0, hasStay = false;
  const out = [], warns = [];
  items.forEach((raw, i) => {
    const p = 'items.' + i, mine = [];
    const e = (sub, code) => { mine.push(code); E(sub ? p + '.' + sub : p, code); };
    const k = raw.k, date = raw.date;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date)) || ymdOf(Date.parse(date + 'T00:00:00Z') || 0) !== date) e('date', 'bad_date');
    else if (!days.includes(date)) e('date', 'date_out');
    const needFile = k === 'transit' || k === 'park' || k === 'stay';
    const file = typeof raw.file === 'string' ? raw.file.trim() : '';
    const hasFile = needFile || (k === 'drive' && raw.file != null && raw.file !== '');   // 2026-12-30：開車騎車收據選填
    if (hasFile && (!file || file.length > 64)) e('file', 'need_file');
    if (!hasFile && raw.file != null && raw.file !== '') e('file', 'no_file');
    if (hasFile && file) {
      if (files.has(file)) e('file', 'file_dup');
      else {
        files.add(file);
        const h = ctx.sha[file];
        if (!h) e('file', 'file_hash_missing');
        else if (shas.has(h) || oSha.has(h)) e('file', 'file_dup');
        else shas.add(h);
      }
    }
    const note = raw.note == null ? '' : String(raw.note).trim();
    if (note.length > 100) e('note', 'bad_note');
    let calc = null;
    if (k === 'drive') {
      const a = keyOf(raw.from), b = keyOf(raw.to);
      if (!a) e('from', 'bad_place');
      if (!b) e('to', 'bad_place');
      if (raw.round !== true && raw.round !== false) e('round', 'bad_round');
      const manual = raw.manual_km != null && raw.manual_km !== '';
      const byGeo = raw.geo_id != null && raw.geo_id !== '';
      const match = (g) => g && g.owner === ctx.emp && g.from_key === a && g.to_key === b;
      let km10 = null, src = '';
      const flags = [];
      if (manual === byGeo) e('', manual ? 'drive_both' : 'drive_no_km');
      else if (byGeo) {
        const g = ctx.geos[raw.geo_id];
        if (!match(g) || g.status !== 'ok' || !(g.meters > 0)) e('geo_id', 'geo_bad');
        else {
          km10 = Math.floor((Math.round(g.meters * 10) + 500) / 1000);      // 2.3：km10＝round(公尺÷100)
          if (km10 < 1) { e('geo_id', 'km_zero'); km10 = null; }
          src = raw.from.lm || raw.to.lm ? 'landmark' : 'map';
          if (src === 'landmark') flags.push('map_landmark');
        }
      } else {
        const m = Number(raw.manual_km);
        const oneDecimal = /^\d+(\.\d)?$/.test(String(raw.manual_km));
        const g = ctx.geos[raw.geo_fail_id];
        if (!oneDecimal || m < 0.1 || m > 500) e('manual_km', 'bad_km');
        else if (!match(g) || !['not_found', 'unavailable', 'quota'].includes(g.status)) e('geo_fail_id', 'manual_not_allowed');
        else if (g.superseded === true) e('geo_fail_id', 'manual_not_allowed');
        else { km10 = Math.round(m * 10); src = 'manual'; flags.push('manual_km'); }
      }
      if (!mine.length && km10 !== null) {
        const legsN = raw.round ? 2 : 1;
        calc = { src, km10, legs: legsN, rate_c: cfg.rate_c, amount: driveAmount(km10, cfg.rate_c, legsN), flags };
        totals.drive += calc.amount;
        hit('drive_' + src); hit(raw.round ? 'drive_round' : 'drive_single');
        if ((km10 * cfg.rate_c * legsN) % 1000 === 500) hit('drive_half_yuan');
      }
    } else if (k === 'transit') {
      const mode = raw.mode, paid = isIntPaid(raw.paid);
      const okMode = ['hsr', 'tra', 'bus', 'taxi', 'metro'].includes(mode);
      if (!okMode) e('mode', 'bad_mode');
      if (paid === null || paid < 1 || paid > 100000) e('paid', 'bad_paid');
      if (okMode && mode !== 'metro') {
        if (!STATIONS.includes(raw.st_from)) e('st_from', 'bad_station');
        if (!STATIONS.includes(raw.st_to)) e('st_to', 'bad_station');
      }
      if (!mine.length) {
        if (mode === 'metro') { calc = { cap: null, cap_src: 'none', granted: paid, flags: [] }; hit('transit_metro'); }
        else if (raw.st_from === raw.st_to) { calc = { cap: null, cap_src: 'no_fare', granted: paid, flags: ['no_fare'] }; hit('transit_same_station'); }   // 3.3
        else {
          const cap = FARE.get(raw.st_from + '|' + raw.st_to);
          calc = { cap, cap_src: 'tra', granted: Math.min(paid, cap), flags: paid > cap ? ['cap_cut'] : [] };
          hit(paid > cap ? 'transit_over_cap' : paid === cap ? 'transit_at_cap' : 'transit_under_cap');
        }
        totals.transit += calc.granted;
      }
    } else if (k === 'park') {
      const paid = isIntPaid(raw.paid);
      if (paid === null || paid < 1 || paid > 100000) e('paid', 'bad_paid');
      if (!mine.length) {
        const left = Math.max(cfg.park_cap - (oPark[date] || 0) - (used[date] || 0), 0);
        const granted = Math.min(paid, left);
        calc = { day_cap_left: left, granted, flags: granted < paid ? ['cap_cut'] : [] };
        if (used[date] !== undefined) hit('park_same_day_multi');
        if (oPark[date]) hit(left === 0 ? 'park_other_full' : 'park_other_partial');
        hit(granted < paid ? 'park_cut' : 'park_full_pay');
        used[date] = (used[date] || 0) + granted;
        totals.park += granted;
      }
    } else if (k === 'stay') {
      hasStay = true;
      const n = isIntPaid(raw.nights), paid = isIntPaid(raw.paid);
      const reason = String(raw.reason == null ? '' : raw.reason).trim();
      if (ctx.stayOn !== true) e('k', 'stay_off');
      const nOk = n !== null && n >= 1 && n <= 30;
      if (!nOk) e('nights', 'bad_nights');
      if (paid === null || paid < 1 || paid > 100000) e('paid', 'bad_paid');
      if (!reason || reason.length > 100) e('reason', 'stay_need_reason');
      if (nOk && days.includes(date)) {
        if (addDays(date, n) > dt) e('nights', 'stay_out');
        const list = [];
        for (let x = 0; x < n; x++) list.push(addDays(date, x));
        if (list.some((d) => nightsSeen.has(d) || oNight.has(d))) e('date', 'stay_dup');
        list.forEach((d) => nightsSeen.add(d));
      }
      if (!mine.length) {
        const capNight = Number.isInteger(cfg.stay_cap) ? cfg.stay_cap : 1200;
        const granted = Math.min(paid, n * capNight);
        calc = { nights: n, cap_night: capNight, cap_total: n * capNight, granted, flags: paid > n * capNight ? ['cap_cut'] : [] };
        stayTotal += granted;
        hit(paid > n * capNight ? 'stay_cut' : 'stay_under');
      }
    } else if (k === 'meal_claim') {
      if (!mine.length) { if (claims[date] !== undefined) e('', 'claim_dup'); else claims[date] = i; }
    } else e('k', 'bad_item');

    if (calc && (k === 'drive' || k === 'transit')) {      // 6.4 同一段路重複
      const ls = legsOf(raw);
      const dup = ls.some((l) => legs.has(date + '#' + l) || oLeg.has(date + '#' + l));
      const sameIdx = out.findIndex((o, idx) => o.legs.some((l) => ls.includes(l)) && items[idx].date === date);
      ls.forEach((l) => legs.add(date + '#' + l));
      if (dup) {
        if (!note) { e('note', 'dup_need_note'); totals[k] -= k === 'drive' ? calc.amount : calc.granted; calc = null; hit('dup_blocked'); }
        else { calc.flags.push('dup_item'); warns.push('dup_item|' + date + '|' + i); hit(sameIdx >= 0 ? 'dup_noted_same' : 'dup_noted_other'); }
      }
      out.push({ calc, legs: ls });
    } else out.push({ calc, legs: [] });
    mine.forEach((c) => hit('err_' + c));
  });

  // 逐日：出差單與餐費（4.4、5.1）
  const dayOut = [];
  let unavSeen = false;
  days.forEach((d) => {
    const p = 'days.' + d, ts = ctx.trips[d];
    const row = { date: d, amount: 0, basis: 'none', reason: null, hours_counted: null };
    dayOut.push(row);
    if (!ts || ctx.nowMs - ts.fetched_at > 2 * 3600000) { E(p, 'trip_refresh'); hit('err_trip_refresh'); return; }
    const rows = ts.state === 'unavailable' ? [] : ts.rows;
    const approved = rows.filter((r) => r.status === 'approved');
    const state = ts.state === 'unavailable' ? 'unavailable' : approved.length ? 'ok' : rows.some((r) => r.status === 'pending') ? 'pending' : 'none';
    if (state !== 'unavailable' && (ts.fresh_at === null || ts.fetched_at - ts.fresh_at >= 30 * 60000)) { warns.push('trip_stale|' + d + '|'); hit('trip_stale'); }
    const ci = claims[d];
    if (state === 'ok') {
      if (ci !== undefined) { E('items.' + ci, 'claim_has_trip'); hit('err_claim_has_trip'); }
      const parsed = approved.map((r) => {
        const t = String(r.place).replace(/[\s　]/g, '');
        return { direct: !t || cfg.nomeal_keys.some((key) => t.includes(key)), blank: !t, milli: r.hours_raw_bad === true ? -1 : parseHours(r.hours) };
      });
      if (parsed.some((x) => x.milli === -1)) { E(p, 'trip_bad'); hit('err_trip_bad'); return; }
      const non = parsed.filter((x) => !x.direct);
      if (parsed.length > non.length && non.length) hit('meal_mixed_day');
      if (!non.length) { if (parsed.some((x) => !x.blank)) row.reason = '直營門市'; hit(parsed.every((x) => x.blank) ? 'meal_blank_place' : 'meal_direct'); return; }
      const whole = non.some((x) => x.milli === null);
      const centi = whole ? null : Math.floor(non.reduce((a, x) => a + x.milli, 0) / 10);
      row.hours_counted = whole ? null : centi / 100;
      if (whole || centi >= Math.round(cfg.meal_min_h * 100)) {
        if (oMeal.has(d)) { row.reason = '重複'; warns.push('meal_dup|' + d + '|'); hit('meal_dup'); }
        else { row.amount = cfg.meal_amt; row.basis = 'trip'; totals.meal += cfg.meal_amt; hit(whole ? 'meal_whole_day' : centi === Math.round(cfg.meal_min_h * 100) ? 'meal_at_threshold' : 'meal_over_threshold'); }
      } else { row.reason = '未滿 ' + cfg.meal_min_h + ' 小時'; hit(Math.round(cfg.meal_min_h * 100) - centi === 1 ? 'meal_just_under' : 'meal_under'); }
    } else {
      row.reason = state === 'pending' ? '出差單審核中' : state === 'unavailable' ? '讀不到出差單' : '查無出差單';
      hit('day_' + state);
      const block = state === 'unavailable' && ctx.noMapping !== true;
      if (block && !unavSeen) { unavSeen = true; E(p, 'trip_unavailable'); hit('err_trip_unavailable'); }
      if (ci !== undefined && !block) { E('items.' + ci, 'claim_no_trip'); hit('err_claim_no_trip'); }
    }
  });
  const total = totals.drive + totals.transit + totals.park + totals.meal + stayTotal;
  const t = hasStay ? { drive: totals.drive, transit: totals.transit, park: totals.park, meal: totals.meal, stay: stayTotal, total } : { drive: totals.drive, transit: totals.transit, park: totals.park, meal: totals.meal, total };
  if (!errors.length) {
    if (!items.length && totals.meal < 1) E('items', 'no_items_no_meal');
    else if (total < 1) E('totals', 'zero_total');
    if (!items.length && !errors.length) hit('meal_only_form');
  }
  errors.forEach((x) => { const c = x.split('|')[1]; if (['no_items_no_meal', 'zero_total', 'too_late', 'future_date', 'too_many_days', 'bad_desc', 'bad_items'].includes(c)) hit('err_' + c); });
  return { errors: errors.sort(), items: out.map((o) => o.calc), days: dayOut, totals: t, warns: warns.sort() };
}

/** 系統輸出 → 同一個比對形狀（只挑金額相關欄位） */
function actualOf(res, exp) {
  const calc = res.calc;
  const pickC = (c) => { if (!c) return null; const o = {}; ['src', 'km10', 'legs', 'rate_c', 'amount', 'flags', 'cap', 'cap_src', 'granted', 'day_cap_left', 'nights', 'cap_night', 'cap_total'].forEach((k) => { if (c[k] !== undefined) o[k] = c[k]; }); return o; };
  return {
    errors: res.errors.map((e) => e.path + '|' + e.code).sort(),
    items: calc.items.map((it) => pickC(it.calc)),
    days: calc.days.map((d, i) => ({ date: d.date, amount: d.meal.amount, basis: d.meal.basis, reason: exp.days[i] && exp.days[i].reason !== null ? d.meal.reason : null, hours_counted: d.meal.hours_counted })),
    totals: calc.totals,
    warns: calc.warns.filter((w) => w.code !== 'resubmit_changed').map((w) => w.code + '|' + w.date + '|' + (w.item === undefined ? '' : w.item)).sort()
  };
}

// ============================================================
// 表單產生器（甲乙段共用）
// ============================================================
let seq = 0;
/**
 * env：{cfg, dates, today, emp, landmarks:[id], geo(from,to,o)→id, file(sha?)→id, others, stayOn, faults}
 */
function genItem(env, kind, prev) {
  const date = pick(env.dates);
  const place = () => (env.landmarks.length && chance(0.25) ? { lm: pick(env.landmarks) } : { text: pick(VARIANT_LIST) });
  if (kind === 'drive') {
    const reuse = prev.filter((x) => x.k === 'drive' && x.from && x.to);
    let from = place(), to = place(), d = date;
    if (reuse.length && chance(0.3)) { const o = pick(reuse); from = o.from; to = o.to; d = o.date; if (chance(0.5)) [from, to] = [to, from]; }
    else if (env.reuseLegs.length && chance(0.3)) { const o = pick(env.reuseLegs); from = o.from; to = o.to; d = o.date; if (chance(0.5)) [from, to] = [to, from]; }
    const it = { k: 'drive', date: d, from, to, round: chance(0.5), note: chance(0.45) ? '下午再去一次' : pick(['', '', '  ']) };
    const rate = env.cfg.rate_c;
    // 里程：一般、0.1 公里、.x5 公里（取到 0.1 的邊界）、剛好讓金額落在 .5 元、500 公里
    const meters = pick([ri(100, 500000), ri(1000, 2000000) / 10, ri(1, 900) * 100 + 50, ri(1, 900) * 100 + 49.9, 50, 100, 149.9, 500000, ri(1, 4999) * 100, halfMeters(rate, it.round)]);
    if (chance(0.22)) {
      it.manual_km = pick([0.1, ri(1, 5000) / 10, ri(1, 4999) / 10, 500, String(ri(1, 500) / 10), halfMeters(rate, it.round) / 1000]);
      it.geo_fail_id = env.geo(from, to, { status: pick(['not_found', 'unavailable', 'quota']) });
    } else it.geo_id = env.geo(from, to, { meters });
    if (chance(0.5)) it.file = env.file();   // 開車騎車收據選填：一半附、一半不附
    return it;
  }
  if (kind === 'transit') {
    const mode = pick(['hsr', 'tra', 'bus', 'taxi', 'metro']);
    const hub = () => (chance(0.6) ? pick(['1000', '1210', '1150', '3300', '0900'].filter((s) => STATIONS.includes(s))) : pick(STATIONS));
    let a = hub(), b = chance(0.1) ? a : hub(), d = date;
    const reuse = prev.filter((x) => x.k === 'transit' && x.st_from);
    if (reuse.length && chance(0.3)) { const o = pick(reuse); a = o.st_from; b = o.st_to; d = o.date; if (chance(0.4)) [a, b] = [b, a]; }
    const cap = FARE.get(a + '|' + b) || 100;
    const paid = pick([ri(1, 3000), cap, cap + 1, Math.max(cap - 1, 1), 1, 100000, String(ri(1, 800)), ' ' + ri(1, 800) + ' ']);
    const it = { k: 'transit', date: d, mode, paid, file: env.file(), note: chance(0.45) ? '第二趟' : '' };
    if (mode !== 'metro') { it.st_from = a; it.st_to = b; }
    return it;
  }
  if (kind === 'park') {
    const cap = env.cfg.park_cap;
    const d = prev.some((x) => x.k === 'park') && chance(0.6) ? prev.find((x) => x.k === 'park').date : date;
    return { k: 'park', date: d, paid: pick([ri(1, 600), cap || 1, cap + 1, Math.max(cap - 1, 1), Math.ceil((cap || 2) / 2), 1, 100000]), file: env.file() };
  }
  if (kind === 'stay') {
    const i = ri(0, env.dates.length - 1);
    const nights = chance(0.85) ? ri(1, Math.max(1, env.dates.length - 1 - i)) : ri(1, 4);
    const cap = Number.isInteger(env.cfg.stay_cap) ? env.cfg.stay_cap : 1200;
    return { k: 'stay', date: env.dates[i], nights, paid: pick([nights * cap || 1, nights * cap + 1, Math.max(nights * cap - 1, 1), ri(1, 6000), 100000]), file: env.file(), reason: '已向主管甲提報' };
  }
  return { k: 'meal_claim', date };
}
/** 讓「公里×費率×趟數」的金額剛好落在 .5 元的公尺數（找不到就回一般值） */
function halfMeters(rateC, round) {
  const legs = round ? 2 : 1, start = ri(1, 4000);
  for (let k = start; k < start + 1000; k++) if ((k * rateC * legs) % 1000 === 500) return k * 100;
  return ri(100, 90000);
}
const FAULTS = [
  (it) => { it.date = '2001-01-01'; },
  (it) => { if (it.paid !== undefined) it.paid = pick([0, -5, 100001, 1.5, '12a', '3e2', '']); else it.note = 'x'.repeat(101); },
  (it) => { if (it.file !== undefined) it.file = ''; else it.file = 'F_STRAY'; },
  (it) => { it.note = '註'.repeat(101); },
  (it) => { if (it.k === 'drive') { delete it.geo_id; delete it.manual_km; delete it.geo_fail_id; } else it.k = 'boat'; },
  (it, env) => { if (it.k === 'drive' && it.geo_id) env.geos[it.geo_id].owner = 'DZY999'; else if (it.k === 'transit') it.mode = 'plane'; else it.date = 'x'; },
  (it, env) => { if (it.k === 'drive' && it.geo_id) env.geos[it.geo_id].status = pick(['not_found', 'quota']); else if (it.k === 'transit' && it.mode !== 'metro') it.st_from = '9999'; else it.note = 'z'.repeat(150); },
  (it, env) => { if (it.k === 'drive' && it.geo_id) env.geos[it.geo_id].meters = pick([1, 49, 49.9]); else if (it.k === 'drive') { it.manual_km = pick([0, 0.04, 500.1, 12.34]); } else if (it.k === 'stay') it.nights = pick([0, 31, 1.5]); else it.date = '2001-01-02'; },
  (it, env) => { if (it.k === 'drive' && it.manual_km !== undefined) env.geos[it.geo_fail_id].status = 'ok'; else if (it.k === 'drive') it.manual_km = 3; else if (it.k === 'stay') it.reason = pick(['', '  ', '理'.repeat(101)]); else it.date = '2001-01-03'; },
  (it, env) => { if (it.k === 'drive' && it.manual_km !== undefined) env.geos[it.geo_fail_id].superseded = true; else if (it.k === 'drive') it.from = { text: '' }; else if (it.k === 'stay') it.nights = 30; else it.date = '2001-01-04'; },
  (it, env) => { if (it.k === 'drive') it.round = 'yes'; else if (it.file) delete env.sha[it.file]; },
  (it, env, prev) => { const o = prev.find((x) => x.file && env.sha[x.file]); if (it.file && o) { if (chance(0.5)) it.file = o.file; else env.sha[it.file] = env.sha[o.file]; } },
  (it, env) => { const o = env.otherShas; if (it.file && o.length) env.sha[it.file] = pick(o); }
];
function genItems(env, focus) {
  const items = [];
  const weights = {
    mixed: ['drive', 'transit', 'park'], park: ['park', 'park', 'park', 'drive'], drive: ['drive'], transit: ['transit'],
    stay: ['stay', 'stay', 'park'], meal: [], claim: ['claim', 'claim', 'park'], faults: ['drive', 'transit', 'park', 'stay'], form: ['park', 'drive'], dup: ['drive', 'transit']
  }[focus];
  const n = !weights.length ? (chance(0.7) ? 0 : 1) : focus === 'form' && chance(0.1) ? 31 : ri(focus === 'dup' ? 3 : 1, 8);
  for (let i = 0; i < n; i++) {
    const kind = weights.length ? pick(weights) : 'park';
    const it = genItem(env, kind, items);
    if (focus === 'faults' ? chance(0.6) : chance(0.04)) pick(FAULTS)(it, env, items);
    items.push(it);
  }
  return items;
}
const FOCUS = ['mixed', 'park', 'drive', 'transit', 'stay', 'meal', 'claim', 'faults', 'faults', 'form', 'dup'];

function genCfg() {
  const keys = chance(0.7) ? DEFAULT_KEYS.slice() : shuffle(DEFAULT_KEYS).slice(0, ri(0, 5)).concat(chance(0.5) ? ['示範店'] : []);
  const cfg = {
    ver: ri(0, 9),
    rate_c: pick([450, 450, 450, 455, 500, 1, 333, 10000, ri(1, 2000)]),
    park_cap: pick([240, 240, 240, 0, 100, 1, ri(1, 1000)]),
    meal_amt: pick([100, 100, 100, 1, 0, ri(1, 500)]),
    meal_min_h: pick([6, 6, 6, 6, 5.5, 6.25, 8, 0, 24]),
    deadline_days: pick([30, 30, 30, ri(1, 60)]),
    nomeal_keys: keys, fare_ver: FARE_VER
  };
  if (chance(0.7)) cfg.stay_cap = pick([1200, 1200, 1500, 0, ri(1, 3000)]);
  return cfg;
}

// ============================================================
// 甲段：純函式
// ============================================================
const PURE_N = 1500;
let pureErrForms = 0, pureOkForms = 0;
for (let n = 0; n < PURE_N; n++) {
  const focus = FOCUS[n % FOCUS.length];
  const cfg = genCfg();
  const nowMs = Date.UTC(2026, ri(9, 17), ri(1, 28), pick([0, 2, 15, 16, 23, ri(0, 23)]), ri(0, 59));      // 含台北跨日前後
  const today = ymdOf(nowMs + TZ);
  const len = focus === 'stay' ? pick([3, 4, 5, 8, 31]) : pick([1, 1, 2, 2, 3, 4, 7, 31]);
  let dt = addDays(today, -pick([0, 0, 1, 2, 3]));
  let df = addDays(dt, -(len - 1));
  if (df < addDays(today, -cfg.deadline_days)) { df = addDays(today, -cfg.deadline_days); dt = addDays(df, Math.min(len - 1, cfg.deadline_days)); }
  const emp = 'DZY9' + pick(['01', '02', '55']);
  const env = { cfg, today, emp, landmarks: ['L1', 'L2'], sha: {}, geos: {}, otherShas: [], reuseLegs: [], others: [] };
  env.file = () => { const id = 'F' + (++seq); env.sha[id] = sha('photo' + seq); return id; };
  env.geo = (from, to, o) => { const id = 'G' + (++seq); env.geos[id] = Object.assign({ id, owner: emp, from_key: keyOf(from), to_key: keyOf(to), from_text: from.text || '', to_text: to.text || '', from_label: '起', to_label: '迄', status: 'ok', meters: null }, o); return id; };

  // 表單層的故事
  const body = { v: 1, date_from: df, date_to: dt, desc: '測試出差' };
  let baseDate, baseRange, formId;
  if (focus === 'form') {
    const story = pick(['desc_empty', 'desc_long', 'ver', 'reversed', 'too_many', 'future', 'too_late', 'edge_late', 'resub_in', 'resub_out', 'base_future']);
    hit('form_' + story);
    if (story === 'desc_empty') body.desc = pick(['', '   ']);
    if (story === 'desc_long') body.desc = '事'.repeat(pick([200, 201]));
    if (story === 'ver') body.v = 2;
    if (story === 'reversed') { body.date_from = dt; body.date_to = addDays(dt, -1); }
    if (story === 'too_many') { body.date_from = addDays(dt, -31); }
    if (story === 'future') { body.date_to = addDays(today, 1); body.date_from = body.date_to; }
    if (story === 'too_late') { body.date_from = body.date_to = addDays(today, -cfg.deadline_days - 1); }
    if (story === 'edge_late') { body.date_from = body.date_to = addDays(today, -cfg.deadline_days); }
    if (story === 'resub_in' || story === 'resub_out') {
      baseDate = addDays(today, -ri(5, 40));
      body.date_from = addDays(baseDate, -cfg.deadline_days); body.date_to = addDays(body.date_from, 1);
      baseRange = { date_from: body.date_from, date_to: body.date_to };
      if (story === 'resub_out') baseRange = { date_from: addDays(body.date_from, 1), date_to: body.date_to };
      formId = 'T-SELF';
    }
    if (story === 'base_future') baseDate = addDays(today, 1);
  }
  const dates = [];
  if (body.date_from <= body.date_to && diffDays(body.date_from, body.date_to) < 32) for (let d = body.date_from; d <= body.date_to; d = addDays(d, 1)) dates.push(d);
  env.dates = dates.length ? dates : [body.date_from];

  // 別張有效單（跨單上限、餐費、同一段路、住宿、照片）
  const nOthers = chance(0.45) ? ri(1, 3) : 0;
  for (let j = 0; j < nOthers; j++) {
    const o = { id: 'T-OTHER' + j, items: [], days: [] };
    const d = () => pick(env.dates);
    if (chance(0.6)) o.items.push({ k: 'park', date: d(), granted: pick([cfg.park_cap, cfg.park_cap + 50, Math.floor(cfg.park_cap / 2), 1]) });
    if (chance(0.5)) { const leg = { k: 'drive', date: d(), from: { text: pick(VARIANT_LIST) }, to: { text: pick(VARIANT_LIST) }, round: chance(0.5) }; o.items.push(leg); env.reuseLegs.push(leg); }
    if (chance(0.3)) o.items.push({ k: 'transit', date: d(), mode: 'tra', st_from: '1000', st_to: '1210' });
    if (chance(0.25)) o.items.push({ k: 'stay', date: d(), nights: ri(1, 2) });
    if (chance(0.5)) { const f = 'F' + (++seq); env.sha[f] = sha('other' + seq); env.otherShas.push(env.sha[f]); o.items.push({ k: 'park', date: '2001-01-01', granted: 0, file: f }); }
    env.dates.forEach((x) => { if (chance(0.35)) o.days.push({ date: x, amount: pick([100, 100, 0]) }); });
    env.others.push(o);
  }
  // 再送時「自己這張原單」也在清單裡，必須被排除
  if (formId) env.others.push({ id: formId, items: env.dates.map((x) => ({ k: 'park', date: x, granted: 99999 })), days: env.dates.map((x) => ({ date: x, amount: 100 })) });

  body.items = genItems(env, focus);
  const noMapping = chance(0.15);
  const stayOn = !chance(0.08);
  const trips = {};
  const forced = focus === 'meal' || focus === 'park' ? 'ok' : undefined;
  env.dates.forEach((d) => {
    if (focus === 'faults' && chance(0.05)) return;                                   // 沒有快照
    trips[d] = genDayTrip(cfg, nowMs, forced || (focus === 'claim' ? pick(['none', 'pending', 'ok', 'unavailable']) : focus !== 'faults' && chance(0.85) ? 'ok' : undefined), focus === 'faults' ? 0.12 : 0.008);
    if (focus === 'faults' && chance(0.05)) trips[d].fetched_at = nowMs - 2 * 3600000 - 1;      // 超過 2 小時
  });
  const exp = expectCalc(body, { cfg, today, nowMs, emp, baseDate, baseRange, formId, trips, geos: env.geos, others: env.others, sha: env.sha, stayOn, noMapping });
  // 別張單轉成系統存的 body_json 形狀
  const sysOthers = env.others.map((o) => {
    const b = { items: o.items.map((it) => Object.assign({}, it, { calc: it.k === 'park' ? { granted: it.granted } : {} })), days: o.days.map((x) => ({ date: x.date, meal: { amount: x.amount } })) };
    return { id: o.id, body: chance(0.5) ? JSON.stringify(b) : b };
  });
  const sent = JSON.parse(JSON.stringify(body));
  if (chance(0.3)) { sent.amount = 999999; sent.totals = { total: 1 }; sent.items.forEach((x) => { x.calc = { amount: 99999, granted: 99999 }; x.granted = 99999; }); }   // 前端塞的數字一律忽略
  const res = pure.apvTravelCalc_({ body: sent, cfg, emp, now_ms: nowMs, base_date: baseDate, base_range: baseRange, form_id: formId, trips: JSON.parse(JSON.stringify(trips)), geos: env.geos, others: sysOthers, file_sha: env.sha, stay_on: stayOn, no_mapping: noMapping });
  const ctxDump = { n, focus, cfg, today, body, trips, others: env.others };
  if (!res.calc) { C.ok(false, '甲 #' + n + '（' + focus + '）系統沒有回 calc', { res, ctxDump }); continue; }
  const got = actualOf(res, exp);
  ['errors', 'items', 'days', 'totals', 'warns'].forEach((k) => C.eq(got[k], exp[k], '甲 #' + n + '（' + focus + '）' + k, ctxDump));
  C.eq(res.amount, exp.totals.total, '甲 #' + n + ' amount');
  if (exp.errors.length) pureErrForms++; else pureOkForms++;
}

// ============================================================
// 甲段附：規格 3.3「起迄同站或查不到區間 → 實付照給＋no_fare」的「查不到區間」那一半
// 現行票價表每一對都有值（產生器自檢），正常走不到；在另一個沙盒把查表函式改成回 null 來看分支行為。
// ============================================================
{
  const sb = {};
  vm.createContext(sb);
  SRC.filter(([f]) => f === 'ApprovalTravelFare.gs' || f === 'ApprovalTravel.gs').forEach(([f, code]) => vm.runInContext(code, sb, { filename: f }));
  vm.runInContext('apvTraFare_ = function () { return null; };', sb);
  const now = Date.parse('2026-12-20T10:00:00+08:00');
  const res = sb.apvTravelCalc_({ body: { v: 1, date_from: '2026-12-18', date_to: '2026-12-18', desc: 'x', items: [{ k: 'transit', date: '2026-12-18', mode: 'tra', st_from: '1000', st_to: '1210', paid: 300, file: 'F1' }] },
    cfg: { ver: 0, rate_c: 450, park_cap: 240, meal_amt: 100, meal_min_h: 6, deadline_days: 30, nomeal_keys: [], fare_ver: FARE_VER }, emp: 'DZY901', now_ms: now,
    trips: { '2026-12-18': { state: 'none', fetched_at: now, fresh_at: now, rows: [] } }, geos: {}, others: [], file_sha: { F1: sha('1') } });
  C.known(res.errors.length === 1 && res.errors[0].code === 'fare_missing' && res.calc.items[0].calc === null,
    '查不到票價區間（起迄不同站）→ 系統回 fare_missing 擋下（apps-script/platform/ApprovalTravel.gs:545）',
    'travel-spec.md 3.3 寫「起站＝迄站或查不到區間：cap_src no_fare、實付照給」。目前票價表每對都有值，同仁實際走不到。');
}

// ============================================================
// 乙段：走 doPost（資料表、跨張單、簽核級距、匯款清單、再送）
// ============================================================
function makeSheet(rows) {
  const data = (rows || []).map((r) => r.slice());
  return {
    getLastRow: () => data.length,
    getLastColumn: () => data.reduce((m, r) => Math.max(m, r.length), 0),
    getRange(row, col, numRows, numCols) {
      numRows = numRows || 1; numCols = numCols || 1;
      const range = {
        getValues() { const out = []; for (let r = 0; r < numRows; r++) { const src = data[row - 1 + r] || []; const o = []; for (let c = 0; c < numCols; c++) { const v = src[col - 1 + c]; o.push(v === undefined ? '' : v); } out.push(o); } return out; },
        setValue(v) { range.setValues([[v]]); },
        setValues(vals) { for (let r = 0; r < vals.length; r++) { const i = row - 1 + r; while (data.length <= i) data.push([]); for (let c = 0; c < vals[r].length; c++) { while (data[i].length <= col - 1 + c) data[i].push(''); data[i][col - 1 + c] = vals[r][c]; } } return range; },
        setNumberFormat() { return range; }
      };
      return range;
    },
    appendRow(r) { data.push(r.slice()); },
    _data: data
  };
}
const bytes = (v) => (Buffer.isBuffer(v) ? v : typeof v === 'string' ? Buffer.from(v, 'utf8') : Buffer.from(v.map((b) => (b < 0 ? b + 256 : b) & 0xff)));
const signed = (buf) => Array.from(buf, (b) => (b > 127 ? b - 256 : b));
/** 沙盒專用的 Date：「現在」＝clock.ms（真實時鐘完全不進來） */
const fakeDate = (clock) => class extends Date {
  constructor(...a) { if (a.length) super(...a); else super(clock.ms); }
  static now() { return clock.ms; }
};
let uuidN = 0;
const fakeUuid = () => { const h = sha('uuid-' + SEED + '-' + (++uuidN)); return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20, 32); };
function load(seed, clock = { ms: Date.parse('2027-03-15T12:00:00+08:00') }) {
  const sheets = {};
  Object.keys(seed).forEach((k) => { sheets[k] = makeSheet(seed[k]); });
  const ss = { getSheetByName: (n) => sheets[n] || null, insertSheet: (n) => { sheets[n] = makeSheet([]); return sheets[n]; } };
  const cache = new Map();
  const props = { HMAC_SECRET: 'fake-hmac-dd1230' };
  const sb = {
    console,
    Date: fakeDate(clock),
    SpreadsheetApp: { getActive: () => ss },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      computeDigest: (_a, v) => signed(crypto.createHash('sha256').update(bytes(v)).digest()),
      computeHmacSha256Signature: (v, k) => signed(crypto.createHmac('sha256', bytes(k)).update(bytes(v)).digest()),
      base64Encode: (d) => bytes(d).toString('base64'), base64Decode: (s) => signed(Buffer.from(String(s), 'base64')),
      getUuid: fakeUuid
    },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] || null, setProperty: (k, v) => { props[k] = v; } }) },
    CacheService: { getScriptCache: () => ({ get: (k) => (cache.has(k) ? cache.get(k) : null), put: (k, v) => cache.set(k, v), remove: (k) => cache.delete(k) }) },
    ContentService: { MimeType: { JSON: 'JSON' }, createTextOutput: (t) => ({ setMimeType() { return this; }, getContent: () => t }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) }
  };
  vm.createContext(sb);
  SRC.forEach(([f, code]) => vm.runInContext(code, sb, { filename: f }));
  return { sb, sheets, props };
}
// [工號, 姓名, 帳號角色, 單位, 部門, 職稱]（全部虛構）
const PEOPLE = [
  ['DZY901', '測試甲', 'staff', 'mala-gf', '', 'ft'], ['DZY902', '測試乙', 'staff', 'mala-gf', '', 'sm'], ['DZY903', '測試丙', 'staff', 'mala-hq', '', 'odir'],
  ['DZY904', '測試丁', 'staff', 'dzy-hq', 'mgmt', 'gm'], ['DZY905', '測試戊', 'staff', 'dzy-hq', 'mgmt', 'ceo'], ['DZY906', '測試己', 'staff', 'dzy-hq', 'mgmt', 'chair'],
  ['DZY909', '測試壬', 'remit', 'dzy-hq', 'fin', 'hs'], ['DZY910', '測試癸', 'hr', 'dzy-hq', 'hr', 'hm'], ['DZY912', '測試丑', 'remit', 'dzy-hq', 'fin', 'hm'],
  ['DZY915', '測試辰', 'staff', 'mala-gf', '', 'pt'], ['DZY916', '測試巳', 'staff', 'mala-hq', '', 'osv']
];
const mz = (e) => 'u' + e.slice(3);
const SENDERS = ['DZY901', 'DZY915'];
let HASH = null;
function freshApp(v2, clock) {
  if (!HASH) { const h = load({ users: [[]], roles: [[]], module_secrets: [[]], login_log: [[]] }).sb; HASH = h.hashPassword_('fake-pw-dd1230', 'salt-x'); }
  const users = [['id', 'username', 'name', 'role', 'node', 'salt', 'hash', 'active', 'created_at', 'last_login_at'], ['u001', 'BOSS', '系統管理者', 'admin', '', 'salt-x', HASH, 'TRUE', '', '']];
  PEOPLE.forEach((p) => users.push([mz(p[0]), p[0], p[1], p[2], '', 'salt-x', HASH, 'TRUE', '', '']));
  const app = load({ users, roles: [['role', 'name_zh', 'perms'], ['admin', '系統管理者', '*'], ['staff', '員工', 'platform.self'], ['hr', '人資', 'platform.staff,platform.self'], ['remit', '財務', 'platform.self,platform.remit']],
    module_secrets: [['backend_id', 'level', 'secret']], login_log: [['at', 'username', 'ip_hash', 'result']] }, clock);
  app.sb.setupStaff();
  PEOPLE.forEach((p) => {
    const row = new Array(app.sb.STF_COL_COUNT).fill('');
    const put = (k, v) => { row[app.sb.STF_COL[k]] = v; };
    put('emp_no', p[0]); put('user_id', mz(p[0])); put('name', p[1]); put('status', 'active'); put('unit', p[3]); put('dept', p[4]); put('title', p[5]);
    app.sheets.staff._data.push(row);
  });
  app.sb.setupApprovals();
  // 一個假的區域（讓第二版路線的區經理那關有人）
  if (!app.sheets.regions) app.sheets.regions = makeSheet([['code', 'name', 'brand', 'stores', 'supervisor', 'active', 'updated_at', 'updated_by']]);
  app.sheets.regions._data.push(['r-test', '測試區', 'mala', 'mala-gf', 'DZY916', 'TRUE', '', '']);
  app.props.APV_TRAVEL_ON = '1';
  app.props.APV_TRAVEL_STAY_ON = '1';
  if (v2) app.props.APV_ROUTE_V2_ON = '1';
  app.tok = { admin: app.sb.issueToken_({ id: 'u001', role: 'admin', node: '' }) };
  PEOPLE.forEach((p) => { app.tok[p[0]] = app.sb.issueToken_({ id: mz(p[0]), role: p[2], node: '' }); });
  return app;
}
const post = (app, who, action, payload) => JSON.parse(app.sb.doPost({ postData: { contents: JSON.stringify({ action, token: app.tok[who], payload: payload || {} }) } }).getContent());
const sheetRows = (app, name) => { const d = app.sheets[name]._data; return d.slice(1).map((r) => Object.fromEntries(d[0].map((h, i) => [h, r[i]]))); };

/** 簽核級距（照規格）：回「實際要簽的關卡代碼」清單 */
function expectRoute(amount, v2) {
  if (v2) {   // adv-matrix.md 10.1／10.2 store 表：≤2,000 區經理、≤5,000 ＋營運總監、≤10,000 ＋執行長、以上＋總經理
    const all = ['adv_area', 'adv_ops', 'ceo', 'gm'];
    const lv = amount <= 2000 ? 1 : amount <= 5000 ? 2 : amount <= 10000 ? 3 : 4;
    return all.slice(0, lv);
  }
  // spec.md 核決權限預設表（門市欄）：≤5,000 店長、≤10,000 品牌總監、≤30,000 總經理、以上董事長；再加財務部主管
  return [amount <= 5000 ? 'head' : amount <= 10000 ? 'brand_dir' : amount <= 30000 ? 'gm' : 'chair', 'fin_head'];
}
const BOUNDARIES = { v1: [1, 4999, 5000, 5001, 10000, 10001, 30000, 30001], v2: [1, 1999, 2000, 2001, 5000, 5001, 10000, 10001] };
/** 乙段的「現在」：由種子抽（2027～2028），刻意含台北 00:00:00 與 23:59:59.999 */
const fakeNow = () => Date.parse('2027-01-01T00:00:00+08:00') + ri(0, 729) * DAY + pick([0, DAY - 1, ri(0, DAY - 1), ri(0, DAY - 1), ri(0, DAY - 1)]);

/** 實際路線（略過的關不算）＝規格級距 */
function checkRoute(route, amount, v2, label, dump) {
  const steps = ((route && route.steps) || []).filter((s) => s.status !== 'skipped').map((s) => s.role);
  C.eq(steps, expectRoute(amount, v2), label + ' 簽核級距（金額 ' + amount + '、' + (v2 ? '第二版' : '第一版') + '）', dump);
}

const nextLimit = [0, 0];
let e2eSubmitted = 0, e2eRejected = 0, e2eResub = 0, cid = 0;
const BATCHES = 26, PER_BATCH = 9;
const WHO = { head: 'DZY902', brand_dir: 'DZY903', gm: 'DZY904', chair: 'DZY906', fin_head: 'DZY912', adv_area: 'DZY916', adv_ops: 'DZY903', ceo: 'DZY905' };

// ---- 乙-0：同一張單「退回→改金額再送」把兩條路線的每個級距邊界走一遍（升級、降級都有） ----
for (const v2 of [false, true]) {
  const clock = { ms: fakeNow() };
  const app = freshApp(v2, clock);
  const emp = pick(SENDERS), today = ymdOf(clock.ms + TZ), date = addDays(today, -ri(0, 5));
  const fetched = new Date(clock.ms - 60000).toISOString();
  const put = app.sb.apvTravelSnapPut_(emp, [{ date, state: 'none', fetched_at: fetched, fresh_at: fetched, rows: [] }]);
  if (!put.ok) throw new Error('快照失敗 ' + JSON.stringify(put));
  let fileN = 0;
  const bodyFor = (amount) => {
    const up = app.sb.apvFileRegister_(emp, { kind: 'receipt', bytes: 1000, sha256: sha('walk-' + SEED + '-' + v2 + '-' + (++fileN)) });
    if (!up.ok || !app.sb.apvFileCommit_(up.id).ok) throw new Error('上傳失敗 ' + JSON.stringify(up));
    return { v: 1, date_from: date, date_to: date, desc: '測試出差', items: [{ k: 'transit', date, mode: 'metro', paid: amount, file: up.id }] };
  };
  const lim = v2 ? BOUNDARIES.v2 : BOUNDARIES.v1;
  const first = post(app, emp, 'apvSubmit', { client_id: 'dd1230-walk-' + (v2 ? 2 : 1) + '-' + SEED, type: 'travel', body: bodyFor(1) });
  if (!first.ok) { C.ok(false, '乙-0 首次送單', first); continue; }
  const id = first.data.id;
  let level = expectRoute(1, v2).join('+');
  for (const amount of shuffle(lim.slice()).concat(lim[lim.length - 1], 1)) {
    const g = post(app, 'admin', 'apvGet', { id }).data.form;
    const d = post(app, WHO[g.route.steps[g.step].role], 'apvDecide', { id, rev: g.rev, step: g.step, decision: 'reject', reason: '測試', note: '測試' });
    if (!d.ok) { C.ok(false, '乙-0 退回', d); break; }
    const back = post(app, 'admin', 'apvGet', { id }).data.form;
    const rs = post(app, emp, 'apvResubmit', { id, rev: back.rev, step: null, body: bodyFor(amount) });
    if (!rs.ok) { C.ok(false, '乙-0 再送 ' + amount, rs); break; }
    const dump = { v2, amount, today, date };
    checkRoute(rs.data.route, amount, v2, '乙-0 再送回應', dump);
    checkRoute(post(app, 'admin', 'apvGet', { id }).data.form.route, amount, v2, '乙-0 再送後存的路線', dump);
    C.eq(Number(sheetRows(app, 'apv_forms').find((f) => f.id === id).amount), amount, '乙-0 再送後存的金額', dump);
    const next = expectRoute(amount, v2).join('+');
    hit('resub_' + (v2 ? 'v2_' : 'v1_') + next);
    if (next !== level) hit('resub_level_changed_' + (v2 ? 'v2' : 'v1'));
    level = next;
  }
}

for (let b = 0; b < BATCHES; b++) {
  const v2 = b % 2 === 1;
  const clock = { ms: fakeNow() };
  const app = freshApp(v2, clock);
  const today = ymdOf(clock.ms + TZ);
  let cfg, ver = 0, lmIds = [];
  const saveCfg = () => {
    const c = genCfg();
    c.deadline_days = 30;
    const r = post(app, 'admin', 'apvTravelCfgSave', { expected_ver: ver, cfg: { rate_c: c.rate_c, park_cap: c.park_cap, meal_amt: c.meal_amt, meal_min_h: c.meal_min_h, deadline_days: 30, nomeal_keys: c.nomeal_keys, stay_cap: Number.isInteger(c.stay_cap) ? c.stay_cap : 1200,
      landmarks: lmIds.length ? lmIds.map((id, i) => ({ id, name: '測試地標' + i, lat: 24.5 + i / 10, lng: 121, on: true })) : [{ name: '測試地標0', lat: 24.5, lng: 121, on: true }, { name: '測試地標1', lat: 24.6, lng: 121, on: true }] } });
    if (!r.ok) { if (r.error !== 'no_change') throw new Error('設定存檔失敗 ' + JSON.stringify(r)); return; }
    const g = post(app, 'admin', 'apvTravelCfgGet');
    ver = g.data.ver;
    lmIds = g.data.landmarks.map((l) => l.id);
    cfg = Object.assign(c, { ver, deadline_days: 30, stay_cap: Number.isInteger(c.stay_cap) ? c.stay_cap : 1200 });
  };
  saveCfg();
  const emp = pick(SENDERS);
  // 這位同仁最近 5 天的出差單（整批固定，同一人同一天只有一份快照）
  const dates = [4, 3, 2, 1, 0].map((n) => addDays(today, -n));
  const trips = {};
  dates.forEach((d) => {
    const ts = genDayTrip(cfg, clock.ms, pick(['ok', 'ok', 'ok', 'ok', 'ok', 'none', 'pending']));
    ts.fetched_at = clock.ms - 1000; ts.fresh_at = ts.fetched_at - 60000;
    ts.rows.forEach((r) => { if (parseHours(r.hours) === -1 && chance(0.7)) r.hours = 8; if (chance(0.8)) delete r.hours_raw_bad; });
    if (chance(0.04)) ts.state = 'unavailable', ts.rows = [];
    trips[d] = ts;
  });
  const put = app.sb.apvTravelSnapPut_(emp, dates.map((d) => ({ date: d, state: trips[d].state, fetched_at: new Date(trips[d].fetched_at).toISOString(), fresh_at: new Date(trips[d].fresh_at).toISOString(), rows: trips[d].rows })));
  if (!put.ok) throw new Error('快照失敗 ' + JSON.stringify(put));

  const model = [];      // 本人送出的單（本檔自己的帳）
  const env = { emp, today, sha: {}, geos: {}, otherShas: [], reuseLegs: [], own: {} };
  env.file = () => { const id = 'PEND' + (++seq); env.sha[id] = sha('e2e' + SEED + '-' + seq); return id; };
  let geoClock = clock.ms - 3600000;
  const okAt = {};
  env.geo = (from, to, o) => {
    const id = 'GPEND' + (++seq);
    env.geos[id] = { id, owner: emp, from, to, from_key: keyOf(from), to_key: keyOf(to), status: o.status || 'ok', meters: o.meters === undefined ? 1000 : o.meters };
    return id;
  };
  const putGeo = (g, status, meters) => {
    const at = ++geoClock;
    const r = app.sb.apvTravelGeoPut_(g.owner, { at: new Date(at).toISOString(), from_text: g.from.text || '', to_text: g.to.text || '', from_key: g.from_key, to_key: g.to_key, from_label: '起', to_label: '迄', meters: status === 'ok' ? meters : '', status, err: status === 'ok' ? '' : 'test' }, []);
    if (!r.ok) throw new Error('geo 失敗 ' + JSON.stringify(r));
    if (status === 'ok') okAt[g.from_key + '\n' + g.to_key] = at;
    return { id: r.id, at };
  };
  /** 把 body 裡的暫時代號換成系統實際發的代號（同時寫進系統） */
  const flush = (body) => {
    const fileMap = {}, geoMap = {};
    body.items.forEach((it) => {
      if (typeof it.file === 'string' && it.file.startsWith('PEND')) {
        if (!fileMap[it.file]) {
          const h = env.sha[it.file];
          if (!h) fileMap[it.file] = 'FNOTUPLOADED' + (++seq);      // 從沒上傳成功的檔號＝查不到雜湊
          else {
            const r = app.sb.apvFileRegister_(emp, { kind: 'receipt', bytes: 1000, sha256: h });
            if (!r.ok || !app.sb.apvFileCommit_(r.id).ok) throw new Error('上傳失敗 ' + JSON.stringify(r));
            fileMap[it.file] = r.id; env.sha[r.id] = h;
          }
        }
        it.file = fileMap[it.file];
      }
      ['geo_id', 'geo_fail_id'].forEach((k) => {
        const id = it[k];
        if (typeof id !== 'string' || !id.startsWith('GPEND')) return;
        if (!geoMap[id]) {
          const g = env.geos[id];
          if (!g.from_key || !g.to_key) { it[k] = 'GNONE' + (++seq); return; }      // 起訖空白：系統不收這種紀錄
          const put1 = putGeo(g, g.status, g.meters);
          geoMap[id] = put1.id;
          env.geos[put1.id] = { id: put1.id, owner: g.owner, from_key: g.from_key, to_key: g.to_key, status: g.status, meters: g.status === 'ok' ? g.meters : null, at: put1.at };
          if (g.superseded) putGeo(g, 'ok', 5000);      // 失敗紀錄之後同起訖查到了 → 不能再手填
        }
        it[k] = geoMap[id];
      });
    });
    return body;
  };
  const effective = () => model.filter((m) => ['signing', 'handling', 'done', 'exception'].includes(m.status));
  const expectFor = (body, extra) => {
    Object.entries(env.geos).filter(([id]) => !id.startsWith('GPEND')).forEach(([, g]) => { g.superseded = g.status !== 'ok' && (okAt[g.from_key + '\n' + g.to_key] || 0) > g.at; });
    return expectCalc(body, Object.assign({ cfg, today, nowMs: clock.ms, emp, trips, geos: env.geos, others: effective(), sha: env.sha, stayOn: true, noMapping: false }, extra || {}));
  };
  const storedShape = (body, exp) => ({
    items: body.items.map((it, i) => ({ k: it.k, date: it.date, from: it.from, to: it.to, round: it.round, mode: it.mode, st_from: it.st_from, st_to: it.st_to, nights: Number(it.nights), granted: exp.items[i] ? exp.items[i].granted : 0, file: ['drive', 'park', 'transit', 'stay'].includes(it.k) ? it.file : undefined })),
    days: exp.days.map((d) => ({ date: d.date, amount: d.amount }))
  });
  const newBody = (focus) => {
    const from = pick(dates.slice(0, 4)), to = chance(0.6) ? from : addDays(from, ri(1, diffDays(from, today)));
    const range = dates.filter((d) => d >= from && d <= to);
    env.dates = range;
    env.cfg = cfg;
    env.landmarks = lmIds;
    env.reuseLegs = effective().flatMap((m) => m.items).filter((it) => it.k === 'drive' && range.includes(it.date));
    env.otherShas = effective().flatMap((m) => m.items).filter((it) => it.file).map((it) => env.sha[it.file]);
    return { v: 1, date_from: from, date_to: to, desc: '測試出差', items: genItems(env, focus) };
  };
  /** 合計剛好等於指定金額：先放一般明細，再用一筆捷運（不設上限）補足差額 */
  const exactBody = (target) => {
    const body = flush(newBody(pick(['drive', 'park'])));
    const e0 = expectFor(body);
    if (e0.errors.length) body.items = [];
    let rest = target - expectFor(body).totals.total;
    if (rest < 0) { body.items = []; rest = target - expectFor(body).totals.total; }
    if (rest > 0 && rest <= 100000) body.items.push({ k: 'transit', date: body.date_from, mode: 'metro', paid: rest, file: env.file() });
    flush(body);
    return body;
  };
  const submitAndCheck = (body, label) => {
    flush(body);
    const exp = expectFor(body);
    const q = post(app, emp, 'apvTravelQuote', { body });
    const dump = { seedBatch: b, label, cfg, body, emp };
    if (!q.ok) { C.ok(false, label + ' 試算失敗', { q, dump }); return null; }
    const got = actualOf(q.data, exp);
    ['errors', 'items', 'days', 'totals', 'warns'].forEach((k) => C.eq(got[k], exp[k], label + ' 試算 ' + k, dump));
    const before = sheetRows(app, 'apv_forms').length;
    const r = post(app, emp, 'apvSubmit', { client_id: 'dd1230-' + (++cid) + '-' + SEED, type: 'travel', body });
    if (exp.errors.length) {
      e2eRejected++;
      C.ok(!r.ok && sheetRows(app, 'apv_forms').length === before, label + ' 有錯的單送不出、不寫列', { r, exp: exp.errors, dump });
      if (!r.ok && r.errors) C.eq(r.errors.map((x) => x.path + '|' + x.code).sort(), exp.errors, label + ' 送單錯誤碼', dump);
      return null;
    }
    if (!r.ok) { C.ok(false, label + ' 應該送得出去', { r, dump }); return null; }
    e2eSubmitted++;
    const row = sheetRows(app, 'apv_forms').find((f) => f.id === r.data.id);
    C.eq(Number(row.amount), exp.totals.total, label + ' 存的金額', dump);
    C.eq(JSON.parse(row.body_json).totals, exp.totals, label + ' 存的小計', dump);
    checkRoute(r.data.route, exp.totals.total, v2, label, dump);
    hit('route_' + (v2 ? 'v2_' : 'v1_') + expectRoute(exp.totals.total, v2).join('+'));
    const m = Object.assign({ id: r.data.id, status: r.data.status, rev: 1, body, totals: exp.totals }, storedShape(body, exp));
    model.push(m);
    return m;
  };
  const getForm = (id) => post(app, 'admin', 'apvGet', { id }).data.form;
  const decide = (m, decision) => {
    const g = getForm(m.id);
    const role = g.route.steps[g.step].role;
    return post(app, WHO[role], 'apvDecide', { id: m.id, rev: g.rev, step: g.step, decision, reason: '測試', note: '測試' });
  };

  const limits = v2 ? BOUNDARIES.v2 : BOUNDARIES.v1;
  for (let n = 0; n < PER_BATCH; n++) {
    if (n === 5 && chance(0.5)) saveCfg();      // 中途改費率／上限：之後的單照新設定，舊單不重算
    const exact = n % 3 === 0;
    const target = exact ? limits[nextLimit[v2 ? 1 : 0]++ % limits.length] : 0;
    const body = exact ? exactBody(target) : newBody(pick(['mixed', 'park', 'park', 'drive', 'transit', 'stay', 'meal', 'dup', 'mixed', 'faults']));
    const m = submitAndCheck(body, '乙 batch ' + b + ' #' + n + (exact ? '（湊 ' + target + '）' : ''));
    if (!m) continue;
    if (exact && m.totals.total === target) hit('amt_' + (v2 ? 'v2_' : 'v1_') + target);
    // 之後的命運
    const fate = pick(['keep', 'keep', 'keep', 'reject', 'withdraw', 'void', 'pay', 'resubmit', 'resubmit']);
    if (fate === 'reject' || fate === 'resubmit') {
      const d = decide(m, 'reject');
      if (!d.ok) { C.ok(false, '退回失敗', d); continue; }
      m.status = 'rejected'; hit('fate_rejected');
      if (fate === 'resubmit') {
        if (chance(0.5)) saveCfg();      // 再送用當下費率重算
        const body2 = JSON.parse(JSON.stringify(m.body));
        body2.items.forEach((it) => { if ((it.k === 'park' || it.k === 'transit') && chance(0.5)) it.paid = ri(1, 900); });
        flush(body2);
        const exp = expectFor(body2, { formId: m.id, baseDate: today, baseRange: { date_from: m.body.date_from, date_to: m.body.date_to } });
        const q = post(app, emp, 'apvTravelQuote', { body: body2, id: m.id });
        if (!q.ok) { C.ok(false, '再送試算失敗', q); continue; }
        const got = actualOf(q.data, exp);
        ['errors', 'items', 'days', 'totals'].forEach((k) => C.eq(got[k], exp[k], '乙 batch ' + b + ' 再送試算 ' + k, { body2, cfg }));
        const rs = post(app, emp, 'apvResubmit', { id: m.id, rev: m.rev, step: null, body: body2 });
        C.ok(rs.ok === !exp.errors.length, '乙 batch ' + b + ' 再送可否與預期一致', { rs, errors: exp.errors });
        if (rs.ok) {
          e2eResub++; hit('fate_resubmit');
          Object.assign(m, { status: rs.data.status, rev: rs.data.rev, body: body2, totals: exp.totals }, storedShape(body2, exp));
          C.eq(Number(sheetRows(app, 'apv_forms').find((f) => f.id === m.id).amount), exp.totals.total, '乙 再送後存的金額', { body2, cfg });
          checkRoute(rs.data.route, exp.totals.total, v2, '乙 batch ' + b + ' 再送回應', { body2, cfg });
          checkRoute(getForm(m.id).route, exp.totals.total, v2, '乙 batch ' + b + ' 再送後存的路線', { body2, cfg });
        }
      }
    } else if (fate === 'withdraw') {
      const g = getForm(m.id);
      const w = post(app, emp, 'apvWithdraw', { id: m.id, rev: g.rev, step: g.step });
      C.ok(w.ok, '撤回成功', w); if (w.ok) { m.status = 'withdrawn'; hit('fate_withdrawn'); }
    } else if (fate === 'void') {
      const g = getForm(m.id);
      const v = post(app, 'DZY910', 'apvVoid', { id: m.id, rev: g.rev, step: g.step, reason: '測試作廢' });
      C.ok(v.ok, '作廢成功', v); if (v.ok) { m.status = 'voided'; hit('fate_voided'); }
    } else if (fate === 'pay') {
      let guard = 0, st = getForm(m.id).status;
      while (st === 'signing' && guard++ < 6) { const d = decide(m, 'approve'); if (!d.ok) { C.ok(false, '簽核失敗', d); break; } st = d.data.status; }
      m.status = st;
      C.eq(st, 'handling', '簽完進匯款清單', { id: m.id });
      if (st === 'handling' && chance(0.5)) {
        const g = getForm(m.id);
        const mk = post(app, 'DZY909', 'apvRemitMark', { id: m.id, rev: g.rev, paid_date: today });
        C.ok(mk.ok, '標記已匯款', mk); if (mk.ok) { m.status = 'done'; hit('fate_done'); }
      } else hit('fate_handling');
    }
  }
  // 匯款清單：每張待出帳／已匯款的金額與小計
  const list = post(app, 'DZY909', 'apvRemitList', {});
  const listDone = post(app, 'DZY909', 'apvRemitList', { state: 'paid' });
  const rows = [];
  [list, listDone].forEach((x) => { if (x.ok) (x.data.items || x.data.rows || x.data.forms || []).forEach((r) => { if (!rows.some((y) => y.id === r.id)) rows.push(r); }); });
  model.filter((m) => m.status === 'handling' || m.status === 'done').forEach((m) => {
    const row = rows.find((r) => r.id === m.id);
    const t = m.totals;
    const parts = { drive: t.drive, transit: t.transit, park: t.park, meal: t.meal };
    if (t.stay !== undefined) parts.stay = t.stay;
    if (m.status === 'handling' || row) {
      C.ok(!!row, '匯款清單有這張 ' + m.status, { id: m.id, keys: list.data && Object.keys(list.data) });
      if (row) { C.eq(row.amount, t.total, '匯款清單金額'); C.eq(row.travel, parts, '匯款清單四（五）項小計'); hit('remit_row'); }
    }
  });
}

// ============================================================
// 覆蓋檢查：分層抽樣要真的抽到每一種分支
// ============================================================
const MUST = ['drive_map', 'drive_manual', 'drive_landmark', 'drive_round', 'drive_single', 'drive_half_yuan',
  'transit_metro', 'transit_same_station', 'transit_over_cap', 'transit_at_cap', 'transit_under_cap',
  'park_same_day_multi', 'park_other_full', 'park_other_partial', 'park_cut', 'park_full_pay', 'stay_cut', 'stay_under',
  'meal_dup', 'meal_direct', 'meal_blank_place', 'meal_mixed_day', 'meal_whole_day', 'meal_at_threshold', 'meal_over_threshold', 'meal_under', 'meal_just_under', 'meal_only_form',
  'dup_blocked', 'dup_noted_same', 'dup_noted_other', 'trip_stale', 'day_none', 'day_pending', 'day_unavailable', 'hours_bad', 'hours_blank', 'hours_raw_bad',
  'err_date_out', 'err_bad_date', 'err_bad_paid', 'err_need_file', 'err_no_file', 'err_bad_note', 'err_drive_no_km', 'err_geo_bad', 'err_km_zero', 'err_bad_km', 'err_manual_not_allowed', 'err_drive_both',
  'err_bad_place', 'err_bad_round', 'err_bad_station', 'err_bad_mode', 'err_bad_item', 'err_file_dup', 'err_file_hash_missing', 'err_stay_off', 'err_bad_nights', 'err_stay_need_reason', 'err_stay_out', 'err_stay_dup',
  'err_claim_no_trip', 'err_claim_has_trip', 'err_claim_dup', 'err_trip_refresh', 'err_trip_bad', 'err_trip_unavailable', 'err_no_items_no_meal', 'err_zero_total', 'err_too_late', 'err_future_date', 'err_too_many_days', 'err_bad_desc', 'err_bad_items',
  'form_resub_in', 'form_resub_out', 'form_edge_late',
  ...BOUNDARIES.v1.map((x) => 'amt_v1_' + x), ...BOUNDARIES.v2.map((x) => 'amt_v2_' + x),
  'fate_rejected', 'fate_resubmit', 'fate_withdrawn', 'fate_voided', 'fate_done', 'fate_handling', 'remit_row',
  'route_v1_head+fin_head', 'route_v1_brand_dir+fin_head', 'route_v1_gm+fin_head', 'route_v1_chair+fin_head', 'route_v2_adv_area', 'route_v2_adv_area+adv_ops', 'route_v2_adv_area+adv_ops+ceo', 'route_v2_adv_area+adv_ops+ceo+gm',
  'resub_v1_head+fin_head', 'resub_v1_brand_dir+fin_head', 'resub_v1_gm+fin_head', 'resub_v1_chair+fin_head', 'resub_v2_adv_area', 'resub_v2_adv_area+adv_ops', 'resub_v2_adv_area+adv_ops+ceo', 'resub_v2_adv_area+adv_ops+ceo+gm', 'resub_level_changed_v1', 'resub_level_changed_v2'];
const missing = MUST.filter((k) => !cover[k]);
C.ok(missing.length === 0, '每一種分支都抽到', missing);

console.log('\n抽樣分布：甲段 ' + PURE_N + ' 張（可送 ' + pureOkForms + '、有錯 ' + pureErrForms + '）；乙段走 doPost 送出 ' + e2eSubmitted + ' 張、擋下 ' + e2eRejected + ' 張、再送 ' + e2eResub + ' 張');
console.log('分支次數：' + MUST.map((k) => k + '=' + (cover[k] || 0)).join(' '));
C.done();
