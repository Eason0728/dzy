/**
 * modules/payroll/bridge.js — 薪酬頁（iframe）與管理系統之間的轉接（純函式，node 測試直接 import）
 *
 * 薪酬頁不拿任何金鑰、也拿不到管理系統的登入 token：它把 {type:'dzy-payroll-call', v:1, id, action, body}
 * postMessage 給父頁（targetOrigin 寫死管理系統網址），父頁（本模組）驗過來源後用 ctx.api.call('payroll', …) 走代轉，
 * 再把結果還原成薪酬頁原本認得的扁平形狀 {ok, …} 回傳 {type:'dzy-payroll-result', v:1, id, result}。
 */
'use strict';
import { isReadAction, isDryRun } from '../../platform/dryrun.js';

export const PAYROLL_ORIGIN = 'https://eason0728.github.io';
export const PAYROLL_URL = PAYROLL_ORIGIN + '/mala-clock-in/payroll.html';
// 本機開發：管理系統跑在 localhost 時，嵌 mala-clock-in 的 mock 伺服器（mock/mock_server.py，預設 8911）
export const DEV_PAYROLL_ORIGIN = 'http://localhost:8911';

const ACTION_RE = /^payroll_[a-z_]{1,40}$/;
const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;

/** 目前環境下薪酬頁的 origin 與網址 */
export function payrollTarget(hostname) {
  const dev = hostname === 'localhost' || hostname === '127.0.0.1';
  const origin = dev ? DEV_PAYROLL_ORIGIN : PAYROLL_ORIGIN;
  return { origin, url: origin + (dev ? '/payroll.html' : '/mala-clock-in/payroll.html') + '?embed=dzy' };
}

/** 驗證一則來自薪酬頁的呼叫；不合格回 null（直接忽略，不回覆） */
export function parseCall(data) {
  if (!data || typeof data !== 'object' || data.type !== 'dzy-payroll-call' || data.v !== 1) return null;
  if (typeof data.id !== 'string' || !ID_RE.test(data.id)) return null;
  if (typeof data.action !== 'string' || !ACTION_RE.test(data.action)) return null;
  const body = data.body === undefined || data.body === null ? {} : data.body;
  if (typeof body !== 'object' || Array.isArray(body)) return null;
  const payload = Object.assign({}, body);
  delete payload.action;
  delete payload.admin_key;   // 金鑰只在 mini 那邊帶
  delete payload.token;
  const out = { id: data.id, action: data.action, payload };
  // 先顯示先算的結果（C1，2026-12-17）：薪酬頁明說 preview:1 才帶旗標；沒帶＝跟改版前完全一樣（回傳物件也一樣）
  if (data.preview === 1) out.preview = true;
  return out;
}

/** 薪酬頁要的「管理系統自己的資料」（2026-10-28 差異清單＋一鍵帶入）：這幾個 action 不送薪資後端，改打平台後端。
 *  只帶白名單欄位（門市代碼、本店主檔 emp_ids），其他一律丟掉。 */
export const PLATFORM_ROUTES = {
  payroll_dzy_staff: { action: 'payrollStaffRoster', keys: ['store', 'emp_ids'] },
  // 跨店支援時數自動帶入（2026-11-05）：同仁 ↔ 各店打卡帳號對照，不帶任何欄位
  payroll_dzy_xmap: { action: 'payrollXmap', keys: [] }
};

/** 一則呼叫該送哪裡：{ns, action, payload} */
export function routeOf(call) {
  const p = PLATFORM_ROUTES[call.action];
  if (!p) return { ns: 'payroll', action: call.action, payload: call.payload };
  const payload = {};
  p.keys.forEach((k) => {
    const v = call.payload[k];
    // emp_ids：本店主檔編號（平台只回這些的打卡對照，payroll-scope fix2-2）；只收陣列、只留字串元素
    if (k === 'emp_ids') { if (Array.isArray(v)) payload[k] = v.filter((x) => typeof x === 'string'); }
    else if (typeof v === 'string') payload[k] = v;
  });
  return { ns: 'platform', action: p.action, payload };
}

/** ctx.api.call 的結果（{ok,data}／{ok:false,error,data?,status?}）→ 薪酬頁原本的扁平回應 */
export function toPageResult(r) {
  if (!r || typeof r !== 'object') return { ok: false, error: 'bad_response', message: '伺服器回應格式錯誤' };
  // 試跑模式：平台攔下寫入、回 ok:true＋dryrun，不能讓薪酬頁以為存好了（比照 modules/pnl/bridge.js）
  if (r.dryrun) return { ok: false, error: 'dryrun', message: '試跑模式，未寫入' };
  const data = r.data && typeof r.data === 'object' && !Array.isArray(r.data) ? r.data : {};
  if (r.ok === true) return Object.assign({}, data, { ok: true });
  const out = Object.assign({}, data, { ok: false, error: String(r.error || '請求失敗') });
  // 代轉層的錯誤（沒有權限、逾時、登入失效）薪酬頁原本不認得：補 message 讓它的 toast 顯示中文
  if (r.status || !('error' in data)) {
    if (typeof out.message !== 'string' || !out.message) out.message = out.error;
  }
  return out;
}

/** 薪酬頁的分頁（2026-10-20 Eason：要跟「薪酬管理」同一列，所以由管理系統的分頁列畫，薪酬頁自己的選單在嵌入時隱藏）。
 *  id＝薪酬頁 #nav button 的 data-p；順序＝會計結算的先後，1～8 是步驟編號（2026-11-10 Eason）；第一個分頁要維持 dash（殼用 views[0] 判斷進不進得了模組）。manifest.js 的 views 要跟這裡一致（測試比對）。 */
export const PAYROLL_PAGES = [
  ['dash', '儀表板'], ['group', '集團總覽'],
  ['emp', '1 員工設定'], ['cfg', '2 參數設定'], ['punch', '3 打卡紀錄'], ['att', '4 出勤資料'],
  ['bonus', '5 獎金計算'], ['run', '6 薪資計算'], ['slip', '7 薪資單'], ['export', '8 匯出'],
  ['attexp', '出勤紀錄表'], ['oplog', '操作紀錄'], ['guide', '操作手冊']
];

/** 管理系統換分頁 → 通知薪酬頁切換的訊息；不認得的分頁一律回儀表板 */
export function navMessage(viewId) {
  const ok = PAYROLL_PAGES.some((x) => x[0] === viewId);
  return { type: 'dzy-payroll-nav', v: 1, p: ok ? viewId : 'dash' };
}

/** 薪酬頁要不要走「自己畫進度條」的新版選單：ready 訊息帶 steps:1 才算（舊薪酬頁沒有這欄＝行為完全照舊） */
export function wantsSteps(readyMsg) {
  return !!readyMsg && typeof readyMsg === 'object' && readyMsg.type === 'dzy-payroll-ready' && readyMsg.v === 1 && readyMsg.steps === 1;
}

/** views（manifest.views）依 can(權限) 過濾出「這個使用者可看的分頁 id」；規則同殼的 isViewPermitted（requires 空＝人人可看，否則任一命中） */
export function permittedIds(views, can) {
  const list = Array.isArray(views) ? views : [];
  return list.filter((v) => {
    const req = Array.isArray(v && v.requires) ? v.requires : [];
    if (req.length === 0) return true;
    return req.some((p) => { try { return !!can(p); } catch (e) { return false; } });
  }).map((v) => v.id);
}

/** 回給薪酬頁的「可看的分頁」訊息：只留認得的分頁 id，順序照 PAYROLL_PAGES（不信任傳進來的順序與內容） */
export function stepsMessage(canIds) {
  const have = new Set(Array.isArray(canIds) ? canIds.filter((x) => typeof x === 'string') : []);
  return { type: 'dzy-payroll-steps', v: 1, can: PAYROLL_PAGES.map((x) => x[0]).filter((id) => have.has(id)) };
}

/** 薪酬頁點進度條／小連結 → 要求切到某分頁；不合格回 null（忽略）。是否有權限由呼叫端再驗 */
export function parseGo(data) {
  if (!data || typeof data !== 'object' || data.type !== 'dzy-payroll-go' || data.v !== 1) return null;
  if (typeof data.p !== 'string' || !PAYROLL_PAGES.some((x) => x[0] === data.p)) return null;
  return { p: data.p };
}

/* ═════ 先顯示 mini 先算的結果（薪資快速通道 C1-3，2026-12-17；取代 A2「讀取暫存」；設計稿 payroll-to-mini-1217 第 4 節）═════
 * 薪酬頁的呼叫帶 preview:1、而且動作在 PREVIEW_ACTIONS 裡 → 轉接同時送兩個請求：
 *   真的送（照舊 ctx.api.call，跟改版前一模一樣）＋偷看（POST <平台>/proxy-peek；mini 代轉問本機 payfast 有沒有先算好的結果，永不打薪資後端）。
 * 偷看先回而且有資料、真的還沒回 → 送 {type:'dzy-payroll-preview', v:1, id, result, cached_at, data_at}（舊薪酬頁不認得、直接忽略；data_at＝先算用的資料時間，畫面一定要標）；
 * 真的回來照舊送 'dzy-payroll-result'（Google 的結果永遠是最後一個）。之後才到的預覽一律丟掉。
 * 第二道擋：有「預覽已送、正式結果還沒回」的請求時，寫入與匯出直接回失敗（PREVIEW_BLOCK_MSG），不送到 mini。
 * 開關在 mini（.env PAYROLL_FAST、PAYROLL_FAST_STORES）：沒開時偷看入口 404／回沒有，這裡一律當沒有，畫面跟現在一樣。 */

/** 跟 mini apps/dzy-platform/proxy-hook.js PAYROLL_FAST_ACTIONS 相同（test/payroll-preview.test.mjs 比對；兩邊都列才會用）。
 *  payroll_month 等 w5 匯出加欄上線（payfast 才會回）再加，兩邊一起改 */
export const PREVIEW_ACTIONS = ['payroll_calc'];
export const PREVIEW_BLOCK_MSG = '正在更新最新資料，請稍候再按一次';   // 設計稿 §7 字串 3（主管核字）
export const PEEK_TIMEOUT_MS = 4000;
// 先算作廢（Google 那趟失敗或逾時）：送給薪酬頁後，等它回 dzy-payroll-preview-drop；超過這個時間還沒回，擋下的提示改成叫人重新整理頁面
export const PREVIEW_VOID_WAIT_MS = 10000;
export const PREVIEW_RELOAD_MSG = '畫面上的資料還沒更新好，請先重新整理這個頁面，再操作一次';   // 新字串（工程師寫的，未經主管核字）
// 同 platform/api.js buildRequestBody_ 對代轉 payload 剝掉的欄位：偷看要算出跟真的讀同一把鍵，送出的 payload 必須一樣
const PEEK_STRIP = ['action', 'code', 'pass', 'admin_key', 'operator', 'adminKey', 'pin_master', 'key', 'level', 'scope', 'account'];

/** 這次呼叫要不要偷看 */
export function wantsPreview(call) {
  if (!(call && call.preview === true && !PLATFORM_ROUTES[call.action] && PREVIEW_ACTIONS.indexOf(call.action) !== -1)) return false;
  // 試跑模式（?dryrun=1）：寫入會在 api.js 被攔下、根本不送出，不能顯示一份「好像算過」的預覽
  if (isDryRun() && !isReadAction('payroll', call.action, call.payload)) return false;
  return true;
}

/** 偷看入口網址：代轉網址（…/platform/proxy）換成 …/platform/proxy-peek；推不出來回 '' */
export function peekUrlOf(proxyUrl) {
  return typeof proxyUrl === 'string' && /\/proxy$/.test(proxyUrl) ? proxyUrl.replace(/\/proxy$/, '/proxy-peek') : '';
}

/** 偷看的請求本文（形狀同代轉 {token, ns, action, payload}） */
export function buildPeekBody(token, call) {
  const payload = Object.assign({}, call && call.payload && typeof call.payload === 'object' ? call.payload : {});
  PEEK_STRIP.forEach((k) => { delete payload[k]; });
  return { token: typeof token === 'string' ? token : '', ns: 'payroll', action: call.action, payload };
}

/** 偷看的回應 → {result（薪酬頁認得的扁平形狀）, ageMs, dataAt}；沒有、格式不對、先算的不是成功的、沒有資料時間 → null */
export function parsePeek(json) {
  if (!json || typeof json !== 'object' || json.ok !== true || json.hit !== true) return null;
  const age = json.age_ms;
  if (typeof age !== 'number' || !isFinite(age) || age < 0) return null;
  const dataAt = json.data_at;
  if (typeof dataAt !== 'string' || !isFinite(Date.parse(dataAt))) return null;   // 畫面一定要標資料時間；沒有就不顯示
  const res = json.res;
  if (!res || typeof res !== 'object' || Array.isArray(res) || res.ok !== true) return null;
  const data = Object.assign({}, res);
  delete data.ok;
  return { result: toPageResult({ ok: true, data }), ageMs: age, dataAt };
}

/** 這個回應算不算「正式讀取成功」：跟 toPageResult(r).ok===true 同一個判斷，但不建物件（不影響送給薪酬頁的內容） */
export function isOkResult(r) {
  return !!(r && typeof r === 'object' && !r.dryrun && r.ok === true);
}

/** 預覽期間（有預覽已送、正式還沒回）這個動作要不要擋：寫入與匯出擋，讀取與改打平台的不擋 */
export function blockedWhileHolding(action) {
  if (PLATFORM_ROUTES[action]) return false;
  if (action === 'payroll_attendance_export') return true;
  return !isReadAction('payroll', action);
}

/** 同一份請求的識別（動作＋參數，物件鍵排序）：正式讀取失敗後，要等「同一份」重讀成功才解除擋 */
export function callKey(call) {
  const canon = (v) => {
    if (Array.isArray(v)) return '[' + v.map((x) => (x === undefined ? 'null' : canon(x))).join(',') + ']';
    if (v && typeof v === 'object') return '{' + Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
    return v === undefined ? 'null' : JSON.stringify(v);
  };
  return String(call && call.action) + '|' + canon(call && call.payload && typeof call.payload === 'object' ? call.payload : {});
}

/**
 * 每個 iframe 一份的預覽狀態機（設計稿 §6-甲）：
 *   沒有預覽 ──送出預覽──▶ 預覽中（擋寫入與匯出）
 *   預覽中 ──同一份請求的正式結果成功──▶ 解除
 *   預覽中 ──正式結果失敗／逾時──▶ 送「先算作廢」給薪酬頁；預覽留著（擋寫入與匯出；payroll_calc 沒有在途的官方請求就放行，才能重試）
 *   預覽留著 ──同一份請求（動作＋參數相同）之後任何一次正式讀取成功──▶ 解除
 *   預覽留著 ──薪酬頁說「這份預覽我丟掉了」（dzy-payroll-preview-drop）或頁面重新載入（dzy-payroll-ready）──▶ 解除
 */
export function createPreviewTracker(nowFn) {
  const now = typeof nowFn === 'function' ? nowFn : () => Date.now();
  const waiting = new Map();   // id → key：正式結果還沒回
  const tokens = new Map();    // id → 這一筆登記的內部序號（每次 start 遞增；訊息 ID 可能被重用，序號不會）
  const shown = new Set();     // 已送過預覽、正式結果還沒回的 id
  const stale = new Map();     // id → key：送過預覽、正式結果沒成功＝畫面上可能還是預覽
  const staleAt = new Map();   // id → 作廢訊息送出的時間（毫秒）：薪酬頁 PREVIEW_VOID_WAIT_MS 內沒回 drop，擋下的提示改叫人重新整理
  let seq = 0;
  const mine = (id, token) => token === undefined || tokens.get(id) === token;
  const unstale = (sid) => { stale.delete(sid); staleAt.delete(sid); };
  return {
    /** 登記一筆預覽請求；回這一筆的內部序號（之後 canPreview／markShown／finish 帶回來，才不會被重用同一個訊息 ID 的別筆請求混淆） */
    start(id, key) { waiting.set(id, typeof key === 'string' ? key : String(id)); seq += 1; tokens.set(id, seq); return seq; },
    /** 這個 id 已經有一筆預覽登記在途（正式結果還沒回）：同 id 的第二個呼叫不可再登記，否則會清掉前一筆的保護 */
    inflight(id) { return waiting.has(id); },
    /** 有沒有任何一筆登記過預覽的正式請求還在途：沒有＝payroll_calc 一律放行（重試不能被自己上一趟的失敗卡住） */
    anyInflight() { return waiting.size > 0; },
    /** 沒登記的呼叫（普通讀取）成功：只解除「同一份請求」留下的預覽，不碰任何在途的登記 */
    release(key) { if (typeof key === 'string') for (const [sid, k] of Array.from(stale.entries())) if (k === key) unstale(sid); },
    /** 正式結果還沒回、也還沒送過預覽、而且還是「這一筆」（序號對得上）才可以送 */
    canPreview(id, token) { return waiting.has(id) && !shown.has(id) && mine(id, token); },
    markShown(id, token) { if (waiting.has(id) && mine(id, token)) shown.add(id); },
    /** 正式結果要送出前呼叫（登記過的呼叫）：ok＝正式讀取成功。之後到的預覽一律丟。序號對不上（別筆請求重用了這個 id）＝只做「成功就解除同一份」。
     *  回傳 true＝這一筆預覽已送過、正式沒成功（失敗或逾時）→ 呼叫端要送「先算作廢」給薪酬頁 */
    finish(id, key, ok, token) {
      let voided = false;
      if (mine(id, token)) {
        if (shown.has(id) && !ok) { stale.set(id, waiting.get(id) || key); staleAt.set(id, now()); voided = true; }
        waiting.delete(id); shown.delete(id); tokens.delete(id);
      }
      if (ok && typeof key === 'string') for (const [sid, k] of Array.from(stale.entries())) if (k === key) unstale(sid);
      return voided;
    },
    /** 薪酬頁已不再顯示某個 id 的預覽 */
    drop(id) { unstale(id); },
    /** 頁面重新載入：全部清掉 */
    reset() { waiting.clear(); tokens.clear(); shown.clear(); stale.clear(); staleAt.clear(); },
    /** 擋：有預覽已送、正式還沒回；或正式沒成功、預覽還留著 */
    holding() { return shown.size > 0 || stale.size > 0; },
    staleCount() { return stale.size; },
    /** 作廢訊息送出後 PREVIEW_VOID_WAIT_MS 內薪酬頁一直沒回 drop 的預覽還在嗎（在＝擋下的提示要叫人重新整理頁面） */
    voidOverdue() { const t = now(); for (const at of staleAt.values()) if (t - at >= PREVIEW_VOID_WAIT_MS) return true; return false; }
  };
}

/** 薪酬頁通知「某個 id 的預覽已經不在畫面上」：{type:'dzy-payroll-preview-drop', v:1, id} */
export function parsePreviewDrop(data) {
  if (!data || typeof data !== 'object' || data.type !== 'dzy-payroll-preview-drop' || data.v !== 1) return null;
  return typeof data.id === 'string' && ID_RE.test(data.id) ? data.id : null;
}

/** 先算作廢：官方（Google）那趟失敗或逾時，通知薪酬頁「這個 id 的先算數字不算數」。沿用預覽訊息的形狀（舊薪酬頁看到 result 是 null 會直接忽略），多一個 preview_void:true */
export function previewVoidMessage(id) {
  return { type: 'dzy-payroll-preview', v: 1, id, result: null, cached_at: null, data_at: null, preview_void: true };
}

/** 薪酬頁收到的預覽訊息 */
export function previewMessage(id, result, ageMs, nowMs, dataAt) {
  return { type: 'dzy-payroll-preview', v: 1, id, result, cached_at: Math.round(nowMs - ageMs), data_at: dataAt };
}

