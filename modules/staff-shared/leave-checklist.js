/**
 * modules/staff-shared/leave-checklist.js — 離職／停用後「要人工確認的事」提示（docs/personnel/spec.md「離職提醒」）
 *
 * 純提示：不擋流程、不寫任何資料。同仁名單（staff）與我的資料（me，店長）共用。
 * 待簽件數、是不是店長／值班主管由平台後端 staffLeaveChecklist 回（權限同登記離職）；
 * 宿舍用既有的 dorm list 以姓名比對（只有本來就有 dorm.read 的人才查），只顯示份數。
 * 文字要跟系統實際行為一致：
 * ・一般簽核關：簽核人停用後單子會自動交給同一關其他人或往上一級（ApprovalRoute.gs apvAdvance_）。
 *   例外：改派給他的請購、費用請款、舊路線單位請款（不在 APV_OVCHECK_TYPES），停用後直接往上一級；月底彙整清單沒有改派。
 * ・本人簽名關（例：他自己的離職單）：停用後單子變 exception 且不能改派；最後上班日當天起就不能登入（clkLeaveBlocks_）。
 * ・薪資主檔：有人打開該店薪資頁、讀同仁名單時才自動同步（薪資.js payMsyncPlan_），不是每天自動跑。
 */
'use strict';

import { esc } from './esc.js';
import { ymd } from './clock-lib.js';

export const CHECKLIST_TITLE = '離職還要人工確認的事';
const LIVE_CONTRACT = ['待簽', '在住'];
const normName = (s) => String(s || '').replace(/[\s　]+/g, '');

/** 宿舍合約（dorm list 的回應）裡，同名且還在進行中的份數 */
export function dormMatchCount(contracts, name) {
  const n = normName(name);
  if (!n) return 0;
  return (contracts || []).filter((c) => c && LIVE_CONTRACT.indexOf(c.status) !== -1 && normName(c.name) === n).length;
}

/** 後端讀不到時的退路：只看職稱（店長、廠長） */
export const isStoreLeadTitle = (p) => !!p && (p.title === 'sm' || p.title === 'fm');

/** 簽核那一行：本人簽名（不能改派）與其他待簽分開講；兩種都 0 回 ''＝不顯示 */
function approvalText(p, info, disabled, today) {
  if (!info || typeof info.pending_sign !== 'number') {
    return '讀不到待簽件數，請到表單簽核確認有沒有等他簽的單。要他本人簽名的單（例：他自己的離職單）不能改派，要在最後上班日前請他簽完。';
  }
  const self = Number(info.pending_self_sign) || 0;
  const other = info.pending_sign;
  const out = [];
  if (self > 0) {
    out.push(disabled
      ? `停用前有 ${self} 件要他本人簽名的單還沒簽：他已不能登入，這些單會停住、也不能改派，請人資到表單簽核確認。`
      : p.last_day && p.last_day <= today
        ? `要他本人簽名的單有 ${self} 件（例：他自己的離職單）：不能改派，而最後上班日已到、他已不能登入，請人資到表單簽核確認。`
        : `要他本人簽名的單有 ${self} 件（例：他自己的離職單）：不能改派。最後上班日當天起（或帳號停用後）他就不能登入，請在那之前請他本人簽完。`);
  }
  if (other > 0) {
    const lead = self > 0 ? '其他' : '';
    out.push(disabled
      ? `停用前有 ${other} 件${lead}輪到他簽的單：會自動交給同一關其他人，沒有人就往上一級；都沒有人可簽才會停住。要改交給別人，請到表單簽核「改派」（個人代墊月底彙整清單不能改派）。`
      : `${lead}輪到他簽的單有 ${other} 件：停用後會自動交給同一關其他人，沒有人就往上一級；都沒有人可簽才會停住。想指定接手人，請在停用前到表單簽核「改派」（個人代墊月底彙整清單不能改派）。`);
    out.push('例外：別人改派給他的請購、費用請款、舊流程的單位請款單，停用後不會交給同一關其他人，會直接往上一級。');
  }
  return out.join('');
}

/**
 * p＝名單上那個人；data＝{ info: {pending_self_sign, pending_sign, store_lead}|null, dorm: 份數|null（沒查） }；
 * opts.disabled＝帳號已經停用（件數是停用前讀的）；opts.today 只給測試用。回 [{key, title, text}]。
 */
export function leaveChecklistItems(p, data, opts) {
  const info = (data && data.info) || null;
  const dorm = data && typeof data.dorm === 'number' ? data.dorm : null;
  const disabled = !!(opts && opts.disabled) || p.status === 'disabled';
  const today = (opts && opts.today) || ymd(new Date());
  const out = [];

  const dormHit = data && data.dormLate ? '宿舍合約這次讀不到（不代表沒有）。' : dorm === null ? '' : dorm > 0
    ? `用姓名比對到 ${dorm} 份進行中的宿舍合約（同名不一定是本人）。`
    : '用姓名比對沒有找到進行中的宿舍合約。';
  out.push({ key: 'dorm', title: '宿舍', text: `${dormHit}請確認是否住宿舍；有住請安排退宿點交（宿舍合約 → 退宿點交）。` });

  const approval = approvalText(p, info, disabled, today);
  if (approval) out.push({ key: 'approval', title: '表單簽核', text: approval });

  const unknown = !info && p.title === undefined;   // 表單簽核那條路沒有職稱可退
  if (unknown || (info ? info.store_lead === true : isStoreLeadTitle(p))) {
    out.push({ key: 'password', title: '門市共用密碼', text: `${unknown ? '讀不到他是不是店長／值班主管；如果是，' : '他是店長／值班主管：'}請更換營運系統門市帳號、貨單門市帳號、現金帳、調撥的共用密碼。` });
  }

  out.push({ key: 'payroll', title: '薪資主檔', text: p.last_day
    ? '不是每天自動跑：要有人在管理系統打開他發薪那家店的薪資頁，才會依最後上班日自動填離職日、過了那天自動停用（離職月照算到這一天），請打開確認。手填的離職日跟名單不同、該月已鎖定、在發薪店沒有打卡帳號的人不會自動處理，要手動填離職日並停用。'
    : '沒有登記最後上班日，薪資主檔不會自動停用。請到薪資計算手動填離職日並停用（只停用、沒填離職日，離職月會算不到他）。' });
  return out;
}

export function leaveChecklistHtml(items) {
  return `<ul data-role="leave-checklist-items">${items.map((x) => `<li data-item="${x.key}"><b>${esc(x.title)}</b>：${esc(x.text)}</li>`).join('')}</ul>`;
}

const quiet = async (fn) => { try { return await fn(); } catch (e) { return null; } };

/** 待簽件數與店長身分；讀不到（舊後端、沒權限、試跑）回 null */
export async function fetchLeaveInfo(ctx, mod, p) {
  const r = await quiet(() => ctx.api.call(mod, 'staffLeaveChecklist', { emp_no: p.emp_no }));
  return r && r.ok && !r.dryrun && r.data ? r.data : null;
}

/** 讀取加時間上限，逾時回 late（api.js 收到回應標頭就解除逾時，內容卡住不會自己結束） */
function within(promise, ms, late) {
  let timer;
  const limit = new Promise((resolve) => { timer = setTimeout(resolve, ms, late); });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

/** 停用前的預讀：最多等 5 秒，逾時回 null，停用照送 */
export function fetchLeaveInfoBeforeDisable(ctx, mod, p) {
  return within(fetchLeaveInfo(ctx, mod, p), 5000, null);
}

/** 同名進行中宿舍合約份數；沒有宿舍權限或讀不到回 null */
export async function fetchDormCount(ctx, p) {
  if (!ctx.can || !ctx.can('dorm.read')) return null;
  const r = await quiet(() => ctx.api.call('dorm', 'list', {}));
  return r && r.ok && r.data && Array.isArray(r.data.contracts) ? dormMatchCount(r.data.contracts, p.name) : null;
}

/** 提示視窗與面板要的資料：待簽、宿舍各最多等 8 秒（一支卡住不拖掉另一支）；info 有給（停用前讀好的）就不再讀 */
export function fetchChecklistData(ctx, mod, p, info) {
  const late = {};
  return Promise.all([
    info !== undefined ? info : within(fetchLeaveInfo(ctx, mod, p), 8000, null),
    within(fetchDormCount(ctx, p), 8000, late)
  ]).then(([i, dorm]) => (dorm === late ? { info: i, dorm: null, dormLate: true } : { info: i, dorm }));
}

/**
 * 登記離職／停用成功後跳的提示（可關閉）。先開窗、資料到了再補上，不讓人等。
 * opts：disabled（剛停用）、info（停用前先讀好的；有給就不再讀）。回對話框的 promise。
 */
export function showLeaveChecklist(env, p, opts) {
  const { ctx, mod } = env;
  const o = opts || {};
  const body = document.createElement('div');
  const paint = (data, loading) => {
    body.innerHTML = `${loading ? '<p class="text-muted">正在查待簽件數與宿舍…</p>' : leaveChecklistHtml(leaveChecklistItems(p, data, o))}`;
  };
  paint(null, true);
  const dlg = ctx.ui.dialog({ title: `${CHECKLIST_TITLE} ${p.emp_no} ${p.name}`, body, actions: [{ label: '知道了', value: 'ok', variant: 'primary' }] });
  fetchChecklistData(ctx, mod, p, o.info).then((data) => paint(data, false));
  return dlg;
}
