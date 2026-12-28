/**
 * modules/staff-shared/leave-checklist.js — 離職／停用後「要人工確認的事」提示（docs/personnel/spec.md「離職提醒」）
 *
 * 純提示：不擋流程、不寫任何資料。同仁名單（staff）與我的資料（me，店長）共用。
 * 待簽件數、是不是店長／值班主管由平台後端 staffLeaveChecklist 回（權限同登記離職）；
 * 宿舍用既有的 dorm list 以姓名比對（只有本來就有 dorm.read 的人才查），只顯示份數。
 * 文字要跟系統實際行為一致：簽核人停用後單子會自動往下一位／上一級走（ApprovalRoute.gs apvAdvance_）；
 * 薪資主檔由薪資頁讀同仁名單時自動同步（薪資.js payMsyncPlan_），不是登記當下。
 */
'use strict';

import { esc } from './esc.js';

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

/**
 * p＝名單上那個人；data＝{ info: {pending_sign, store_lead}|null, dorm: 份數|null（沒查） }；
 * opts.disabled＝帳號已經停用（件數是停用前讀的）。回 [{key, title, text}]。
 */
export function leaveChecklistItems(p, data, opts) {
  const info = (data && data.info) || null;
  const dorm = data && typeof data.dorm === 'number' ? data.dorm : null;
  const disabled = !!(opts && opts.disabled) || p.status === 'disabled';
  const out = [];

  const dormHit = dorm === null ? '' : dorm > 0
    ? `用姓名比對到 ${dorm} 份進行中的宿舍合約（同名不一定是本人）。`
    : '用姓名比對沒有找到進行中的宿舍合約。';
  out.push({ key: 'dorm', title: '宿舍', text: `${dormHit}請確認是否住宿舍；有住請安排退宿點交（宿舍合約 → 退宿點交）。` });

  const n = info && typeof info.pending_sign === 'number' ? info.pending_sign : null;
  if (n === null) {
    out.push({ key: 'approval', title: '表單簽核', text: '讀不到待簽件數，請到表單簽核確認有沒有等他簽的單。' });
  } else if (n > 0) {
    out.push({ key: 'approval', title: '表單簽核', text: disabled
      ? `停用前有 ${n} 件單輪到他簽。系統會自動改給同一關的其他人，沒有人就往上一級；沒人可簽的單會停住，請到表單簽核確認，需要時按「改派」。`
      : `目前有 ${n} 件單輪到他簽。帳號停用後，系統會自動改給同一關的其他人，沒有人就往上一級；要指定接手人，請在停用前由人資到表單簽核按「改派」。` });
  }

  if (info ? info.store_lead === true : isStoreLeadTitle(p)) {
    out.push({ key: 'password', title: '門市共用密碼', text: '他是店長／值班主管：請更換營運系統門市帳號、貨單門市帳號、現金帳、調撥的共用密碼。' });
  }

  out.push({ key: 'payroll', title: '薪資主檔', text: p.last_day
    ? '薪資計算打開他發薪的那家店時，才會依最後上班日自動填離職日，過了那天自動停用（離職月照算到這一天）。請到薪資計算確認；手填過離職日、該月已鎖定、在發薪店沒有打卡帳號的人不會自動處理，要手動填離職日並停用。'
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

/** 同名進行中宿舍合約份數；沒有宿舍權限或讀不到回 null */
export async function fetchDormCount(ctx, p) {
  if (!ctx.can || !ctx.can('dorm.read')) return null;
  const r = await quiet(() => ctx.api.call('dorm', 'list', {}));
  return r && r.ok && r.data && Array.isArray(r.data.contracts) ? dormMatchCount(r.data.contracts, p.name) : null;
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
  Promise.all([o.info !== undefined ? o.info : fetchLeaveInfo(ctx, mod, p), fetchDormCount(ctx, p)])
    .then(([info, dorm]) => paint({ info, dorm }, false));
  return dlg;
}
