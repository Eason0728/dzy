/**
 * modules/payroll/bridge.js — 薪酬頁（iframe）與管理系統之間的轉接（純函式，node 測試直接 import）
 *
 * 薪酬頁不拿任何金鑰、也拿不到管理系統的登入 token：它把 {type:'dzy-payroll-call', v:1, id, action, body}
 * postMessage 給父頁（targetOrigin 寫死管理系統網址），父頁（本模組）驗過來源後用 ctx.api.call('payroll', …) 走代轉，
 * 再把結果還原成薪酬頁原本認得的扁平形狀 {ok, …} 回傳 {type:'dzy-payroll-result', v:1, id, result}。
 */
'use strict';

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
  return { id: data.id, action: data.action, payload };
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

/**
 * payrollNoMasterAlerts 的回應 → 首頁提醒列（純函式，node 測試直接 import；2026-12-25）。
 * 後端 data.items[i]＝{unit, unit_name, count, names[], no_acct, unknown_unit}（unknown_unit＝所屬單位空白或不在組織裡，只給能設定單位會計的人）；一個單位一則，級別 warn（需要處理），點了到「1 員工設定」（差異清單在那裡）。
 * 沒有項目、回應不是 ok、格式不對 → undefined（殼視為沒有可列的，不顯示錯誤）。只用單位名稱與姓名。
 */
export function noMasterAlertRows(r) {
  const items = r && r.ok && r.data && Array.isArray(r.data.items) ? r.data.items : [];
  const out = [];
  items.forEach((it) => {
    if (!it || (!it.unknown_unit && (typeof it.unit_name !== 'string' || !it.unit_name))) return;
    const names = Array.isArray(it.names) ? it.names.filter((n) => typeof n === 'string' && n) : [];
    const n = Number(it.count) > 0 ? Math.floor(Number(it.count)) : names.length;
    if (!n) return;
    const more = names.length < n ? '…等' : '';
    if (it.unknown_unit) {
      out.push({ level: 'warn', text: `有 ${n} 位新人有打卡、還沒建薪資主檔，但同仁名單沒有填所屬單位，或填的單位對不上：${names.join('、')}${more}。請先補正單位，再到「薪酬管理 → 差異清單」的「① 新人」按「帶入」。`, view: 'emp' });
      return;
    }
    const text = `${it.unit_name} 有 ${n} 位新人有打卡、還沒建薪資主檔：${names.join('、')}${more}。請到「薪酬管理 → 差異清單」的「① 新人」按「帶入」。${it.no_acct ? '（此單位尚未設定單位會計）' : ''}`;
    out.push({ level: 'warn', text, view: 'emp' });
  });
  return out.length ? out : undefined;
}
