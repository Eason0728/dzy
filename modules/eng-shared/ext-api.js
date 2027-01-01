/**
 * modules/eng-shared/ext-api.js — 工程部門第二～四批（報修派工、加盟店費用、設備與保養）共用的「跟後端說話」。
 * 第一批的 store.js 不動，這裡只借它的 normalize／newId／newReq。規格：docs/eng/spec-batch2.md 第 3.0、5.1、6.2 節。
 *
 * 規矩：
 *  - 第二批每支 action 後端都先過 engExtEnter_：營、財＝forbidden、功能還沒初始化＝not_inited、非管且還沒開放＝not_open。
 *  - 錯誤一律 { ok:false, code, error:'白話', field?, conflict?, data?, network?, dryrun? }；白話優先用後端的 message，沒有就查下面的 EXT_ERR。
 *  - 寫入帶 req_id（同一次按下＝同一個，網路斷線重按用同一個；後端明確說不行就換新的）；新增類的編號由呼叫的人給（重送同號＝同一筆）。
 *  - 金額、天數、狀態、統計一律後端算，這裡不算。
 * 寫入一律走 ctx.api.call（平台的試跑模式才攔得到）。
 */
'use strict';

import { normalize, newId, newReq } from './store.js';

export { newId, newReq };

let CTX = null;
let ME = null;
let meAt = 0;
const ME_TTL = 20000;
const triedSetup = {};

/** 每個後端錯誤碼的白話（後端有附 message 就用後端的；這張表是沒附時的備案，每個碼都要有） */
export const EXT_ERR = {
  unauthorized: '登入過期了，請重新登入',
  forbidden: '這個操作只有工程部可以做',
  not_inited: '這個功能還沒初始化，請系統管理者先打開一次',
  not_open: '這個功能還在由系統管理者試用，開放後就能用',
  bad_request: '填的內容有地方不對，請檢查一下',
  not_found: '找不到這筆資料，可能已經被作廢了',
  conflict: '剛被別人改過，已更新成最新的',
  busy: '系統忙碌中，請稍後再按一次',
  reason_required: '要寫原因',
  bad_date: '日期不對，請檢查一下',
  bad_state: '現在這個狀態不能做這件事',
  amount_invalid: '金額要填整數元',
  file_invalid: '檔案不對，請重新上傳',
  file_too_large: '這個檔案太大了，請改傳照片或剪短',
  quota: '今天上傳的檔案已達上限，明天再傳，或請系統管理者處理',
  disk_full: '伺服器空間不足，請通知系統管理者',
  test_rows_left: '還有測試資料沒清掉，請先清除測試資料',
  already_live: '已經開始正式使用了',
  dup_name: '已經有同名的廠商',
  vendor_off: '這家廠商已停用，請挑別家',
  need_vendor: '派工一定要挑一家廠商',
  need_photo: '要至少附一張照片',
  bad_qty: '數量不對，最多兩位小數',
  bad_amount: '合計金額不對',
  bad_item: '這個品項已經作廢或找不到',
  price_dup_date: '同一天已經有一個價格了',
  bad_month: '只能產生已經過完的月份',
  no_fees: '這個月沒有要對帳的費用',
  not_signed: '有費用加盟主還沒簽回',
  site_changed: '有費用現在不屬於這家店了，請作廢這張對帳單再重新產生',
  project_void: '這筆費用的專案已作廢，不能簽回，要先把這筆費用作廢',
  need_signed_file: '要先上傳加盟主簽回的報價單',
  network: '網路不穩，這次沒送出去。你打的字都還在，網路好了再按一次就好。'
};

/** 後端沒指出是哪一格時，依錯誤碼猜表單上的欄位名（各畫面的輸入框名稱照後端參數名取，所以多半同名） */
export const CODE_FIELD = {
  need_photo: 'photos', need_vendor: 'vendor_id', vendor_off: 'vendor_id', dup_name: 'name', reason_required: 'reason',
  amount_invalid: 'amount', bad_amount: 'amount', need_signed_file: 'files', file_invalid: 'photos'
};

export const errText = (code, fallback) => EXT_ERR[code] || fallback || '沒成功，請再試一次';

/** normalize 之後再補：沒有 message 的碼用 EXT_ERR；帶 field 保留；conflict 附最新的那份（data.current） */
function fix(r) {
  if (r.ok || r.network || r.dryrun) return r;
  const data = r.data || {};
  if (!data.message && EXT_ERR[r.code]) r.error = EXT_ERR[r.code];
  if (r.conflict) { r.error = EXT_ERR.conflict; if (data.current) r.current = data.current; }
  if (!r.field && CODE_FIELD[r.code]) r.guess = CODE_FIELD[r.code];
  return r;
}

export function attach(ctx) { CTX = ctx; }
export function ctxOf() { return CTX; }

/** 讀取或寫入都走這支。回 normalize 後的 { ok, data } 或 { ok:false, code, error, ... } */
export async function call(action, payload) {
  let r;
  try { r = normalize(await CTX.api.call('platform', action, payload || {})); } catch (_) { r = normalize(null); }
  return fix(r);
}

/**
 * 寫入：自動帶 req_id（呼叫的人給了就用它；修改類的後端靠它判斷重送）。
 * 回 { ok:true, id, ver, dup, data } 或錯誤（同 call）。
 */
export async function write(action, payload, reqId) {
  const body = Object.assign({}, payload);
  if (body.req_id === undefined) body.req_id = reqId || newReq();
  const r = await call(action, body);
  if (!r.ok) return r;
  const d = r.data || {};
  return { ok: true, id: d.id, ver: d.ver, dup: !!d.dup, data: d };
}

/* ───────────────────────── 身分與功能開關（engExtMe） ───────────────────────── */

// epoch：每次 forget 加 1。boot 讀 engExtMe 時若中途被 forget（例如剛按完「開始正式使用」），讀回來的舊資料不准寫進快取（開放前修正 F4）
let epoch = 0;
export const forget = () => { ME = null; meAt = 0; epoch += 1; };
/** 功能狀態變了幾次（清除測試資料、復原、開始正式使用…）：模組自己記的東西用它判斷要不要重讀 */
export const epochOf = () => epoch;
export const me = () => ME;
export const sitesOf = () => (ME && Array.isArray(ME.sites) ? ME.sites : []);
export const skillsOf = (opts) => ((ME && Array.isArray(ME.skills)) ? ME.skills : []).filter((s) => (opts && opts.all) || !s.off);
export const skillName = (code) => { const s = ((ME && ME.skills) || []).find((x) => x.code === code); return s ? s.name : ''; };
export const siteName = (site) => { const s = sitesOf().find((x) => x.site === site); return s ? s.name : ''; };

/** 這一功能（repair／fee／equip）現在的畫面用旗標 */
export function viewerOf(me0, feat) {
  const f = (me0 && me0.features && me0.features[feat]) || {};
  return {
    me: me0, feat, today: (me0 && me0.today) || '', isAdmin: !!(me0 && me0.isAdmin),
    inited: !!f.inited, live: !!f.live, liveAt: f.liveAt || '', open: !!f.open,
    edit: true, sites: (me0 && me0.sites) || [], skills: (me0 && me0.skills) || [], settings: (me0 && me0.settings) || {},
    limits: (me0 && me0.limits) || null, settingsAt: (me0 && me0.settingsAt) || {}
  };
}

/**
 * 每次畫面開始畫之前呼叫：登記 ctx、讀 engExtMe。回
 *   { ok:true, v, me } 或 { ok:false, state:'not_open'|'not_inited'|'forbidden'|'unsupported'|'error', error, admin }
 * 管＋功能還沒初始化＝自動 engExtSetup(feat) 一次；非管且功能沒開放＝state 'not_open'（畫面講「還在試用」）。
 */
export async function boot(ctx, feat, force) {
  CTX = ctx;
  if (!force && ME && Date.now() - meAt < ME_TTL) return fromMe(ME, feat);
  const ep = epoch;
  let r = await call('engExtMe');
  if (r.ok) {
    const f = (r.data.features || {})[feat] || {};
    if (!f.inited && r.data.isAdmin && !triedSetup[feat]) {
      triedSetup[feat] = true;
      const s = await call('engExtSetup', { feature: feat });
      if (s.ok) r = await call('engExtMe');
    }
  }
  if (!r.ok) {
    if (r.dryrun) return { ok: false, state: 'error', error: '試跑模式讀不到這個功能的資料', admin: false };
    // 舊後端沒有這支 action：平台回的是一句中文（不是代碼）→ 當成「功能還沒部署」
    const state = r.network ? (r.detail ? 'unsupported' : 'error') : r.code === 'forbidden' ? 'forbidden' : r.code === 'not_open' ? 'not_open' : r.code === 'not_inited' ? 'not_inited' : 'error';
    return { ok: false, state, error: state === 'unsupported' ? '暫時用不了，請稍後再試' : r.error, admin: false };
  }
  if (ep !== epoch) {
    // 讀的途中功能狀態變了（有人按了初始化／清除／開始正式使用）：這份可能是變之前的舊資料，這次照用，但算「已過期」（meAt＝0），下一次畫面一定重讀
    ME = r.data; meAt = 0;
    return fromMe(ME, feat);
  }
  ME = r.data; meAt = Date.now();
  return fromMe(ME, feat);
}
function fromMe(me0, feat) {
  const v = viewerOf(me0, feat);
  if (!v.inited) return { ok: false, state: 'not_inited', error: EXT_ERR.not_inited, admin: v.isAdmin };
  if (!v.open && !v.isAdmin) return { ok: false, state: 'not_open', error: EXT_ERR.not_open, admin: false };
  return { ok: true, v, me: me0 };
}

/* ───────────────────────── 首頁提醒（三個模組合計只打一次） ───────────────────────── */

let alertP = null;
let alertAt = 0;
/**
 * engExtAlerts：同一個 promise 共用 5 秒（三個模組的 badge()／alerts() 合計只打一次）。
 * 讀不到會 reject（殼靠這個標「暫時讀不到」，spec.md §4.6）；拿到的是 { repair?, fee?, equip? }。
 */
export function alerts(ctx) {
  if (ctx) CTX = ctx;
  if (alertP && Date.now() - alertAt < 5000) return alertP;
  alertAt = Date.now();
  const p = call('engExtAlerts').then((r) => {
    if (r.dryrun) return {};
    if (!r.ok) throw new Error(r.error || '讀不到提醒');
    return r.data || {};
  });
  alertP = p;
  p.catch(() => { if (alertP === p) alertP = null; });
  return p;
}
export const forgetAlerts = () => { alertP = null; alertAt = 0; };

/** 一個功能那一塊的首頁項目（後端已組好句子與 level，原樣轉給殼；每則一定帶 sub） */
export function alertItems(block) {
  return ((block && block.items) || []).map((it) => ({ level: it.level, when: it.when, text: it.text, sub: it.sub || '', view: it.view, params: it.params || {} }));
}

/* ───────────────────────── 管理員：上線準備與設定 ───────────────────────── */

// 初始化、清除測試資料、復原、開始正式使用：成功後功能狀態（engExtMe 快取）一律作廢，下一次畫面重讀（開放前修正 F4）
export async function setup(feature) { const r = await call('engExtSetup', { feature }); if (r.ok) forget(); return r; }
export async function goLive(feature, confirm) { const r = await call('engExtGoLive', { feature, confirm }); if (r.ok) forget(); return r; }
export async function purge(feature, confirm) { const r = await call('engExtPurge', { feature, confirm }); if (r.ok) forget(); return r; }
export async function undoPurge(feature, batch) { const r = await call('engExtPurge', { feature, undo_batch: batch }); if (r.ok) forget(); return r; }
/** key ∈ skills、repair_slow_days、fee_due_days、equip_cats、equip_remind_days；expectedAt＝上次讀到的 updated_at */
export async function saveSetting(key, value, expectedAt) {
  const r = await call('engExtSettingSave', { key, value, expected_at: expectedAt || '' });
  if (r.ok) forget();
  return r.ok ? { ok: true, data: r.data } : r;
}
