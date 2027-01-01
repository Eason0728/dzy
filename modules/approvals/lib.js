/**
 * modules/approvals/lib.js — 表單簽核前端的純函式（不碰 DOM，方便單元測試）
 * 契約正本：docs/approvals/api.md（型別、錯誤碼）、spec.md §7／§14。
 */
'use strict';

import { apvCalcAmount } from '../approvals-shared/amount.js';

export const TYPES = [
  { id: 'advance', name: '個人代墊' },
  { id: 'unitpay', name: '單位請款' },
  { id: 'travel', name: '差旅餐費' },   // 2026-12-13：新種類；送單頁只在後端開關（APV_TRAVEL_ON）開著時才出現這個分頁（submit.js），其他地方（全部單據的種類篩選）照常列
  { id: 'personnel', name: '人事異動' }
];
// 2026-11-02 Eason：請購停用（送單不再出現；舊單照常顯示），請款改名「費用請款」
// 2026-11-18 Eason：費用請款拆成「個人代墊」（同仁先墊、公司還）與「單位請款」（公司付給廠商）；單位請款照核決權限簽、最後一關財務部主管；個人代墊 2026-12-14 起另有一張表（docs/approvals/adv-matrix.md），簽完都進財務部匯款清單
export const TYPE_LABEL = { purchase: '請購', expense: '費用請款', personnel: '人事異動', advance: '個人代墊', unitpay: '單位請款', travel: '差旅餐費' };
/** 請款類（有金額、類別、收據）：舊費用請款＋兩種新的 */
export const PAY_TYPES = ['expense', 'advance', 'unitpay', 'travel'];
/** 簽完進匯款清單的種類（待我辦不出現，改在匯款清單出帳） */
export const REMIT_TYPES = ['advance', 'unitpay', 'travel'];
export const KIND_LABEL = { leave: '離職', transfer: '調職', raise: '調薪' };
export const CATEGORY = { repair: '設備維修', food: '食材臨時採購', misc: '雜支', transport: '交通', supplies: '文具耗材', other: '其他' };
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
/** 類別顯示名：個人代墊、單位請款選了自訂類別（category=other＋category_note）就顯示自訂名稱，否則照舊查名稱表；只認自己的鍵（constructor 這類字不會查到 Object 原型） */
export function catLabel(type, b) {
  const x = b || {};
  if ((type === 'advance' || type === 'unitpay') && x.category === 'other' && typeof x.category_note === 'string' && x.category_note.trim()) return x.category_note.trim();
  return hasOwn(CATEGORY, x.category) ? CATEGORY[x.category] : x.category;
}

// ── 個人代墊自訂類別（2026-12-15；後端 Approvals.gs apvCatNoteCheck_ 是正本，這裡只是先擋）──
export const CAT_NOTE_MAX = 20;
export const CAT_NEW = '__new';     // 下拉「＋ 新增自訂類別」的內部值，只在畫面上用，絕不送後端
export const CAT_SAVED = 'c:';      // 本機記住的自訂類別的內部值前綴（c:<名稱>），同樣不送後端
export const ADV_CATS_MAX = 20;
/** 自訂類別名稱正規化：連續空白與換行併成一個空白、去頭尾；空＝沒有。回 {ok, name} 或 {ok:false, msg} */
export function normCatName(v) {
  const s = String(v === undefined || v === null ? '' : v).replace(/\s+/g, ' ').trim();
  if (/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁤⁦-⁩﻿]/.test(s)) return { ok: false, msg: '自訂類別名稱不能含控制字元' };
  if (Array.from(s).length > CAT_NOTE_MAX) return { ok: false, msg: `自訂類別名稱最多 ${CAT_NOTE_MAX} 字` };
  if (hasOwn(CATEGORY, s)) return { ok: false, msg: '這個名稱不能使用，請換一個' };   // 跟內部代碼（repair、other…）同字的後端不收
  return { ok: true, name: s };
}
/** 下拉的值＋自訂名稱欄 → 要送的 {category, category_note?}。自訂名稱同既有名稱（例「交通」）→ 選回既有類別、不帶 note。回 {error} 表示要擋下 */
export function resolveAdvCat(sel, note) {
  const s = typeof sel === 'string' ? sel : '';
  let name = null;
  if (s === CAT_NEW) name = note;
  else if (s.indexOf(CAT_SAVED) === 0) name = s.slice(CAT_SAVED.length);
  if (name === null) return hasOwn(CATEGORY, s) ? { category: s } : { error: '請選類別' };
  const n = normCatName(name);
  if (!n.ok) return { error: n.msg };
  if (!n.name) return { error: '請填自訂類別名稱' };
  const same = Object.keys(CATEGORY).filter((k) => CATEGORY[k] === n.name)[0];
  if (same) return { category: same };
  return { category: 'other', category_note: n.name };
}
/** 送單畫面下拉的狀態：從草稿或舊單的 body 還原。回 {sel, note}（sel 是下拉值）；saved＝本機記住的名稱 */
export function advCatState(v, saved) {
  const x = v || {};
  const list = Array.isArray(saved) ? saved : [];
  let note = typeof x.category_note === 'string' ? x.category_note : '';
  let sel = typeof x.category === 'string' ? x.category : '';
  if (sel === 'other' && note.trim()) sel = CAT_NEW;                       // 舊單、退回再送：category=other＋category_note
  if (sel.indexOf(CAT_SAVED) === 0) { note = sel.slice(CAT_SAVED.length); sel = CAT_NEW; }
  if (sel === CAT_NEW) {
    const n = normCatName(note);
    if (n.ok && n.name && list.indexOf(n.name) !== -1) return { sel: CAT_SAVED + n.name, note: n.name };   // 記住的清單裡有 → 直接選那一項
    return { sel: CAT_NEW, note };
  }
  return { sel, note: '' };
}
export function advCatsKey(userId) { return `dzy.u.${userId}.apv_adv_cats`; }
export function loadAdvCats(storage, userId) {
  if (!storage || !userId) return [];
  try {
    const a = JSON.parse(storage.getItem(advCatsKey(userId)) || '[]');
    if (!Array.isArray(a)) return [];
    const out = [];
    a.forEach((x) => { if (typeof x === 'string') { const n = normCatName(x); if (n.ok && n.name && out.indexOf(n.name) === -1 && out.length < ADV_CATS_MAX) out.push(n.name); } });
    return out;
  } catch (e) { return []; }
}
function saveAdvCats(storage, userId, list) {
  if (!storage || !userId) return false;
  try { storage.setItem(advCatsKey(userId), JSON.stringify(list.slice(0, ADV_CATS_MAX))); return true; } catch (e) { return false; }
}
/** 送出成功後記住這個自訂名稱（最新的排最前面，最多 20 個）；讀寫失敗不影響送單 */
export function rememberAdvCat(storage, userId, name) {
  const n = normCatName(name);
  if (!n.ok || !n.name) return false;
  const list = loadAdvCats(storage, userId).filter((x) => x !== n.name);
  list.unshift(n.name);
  return saveAdvCats(storage, userId, list);
}
/** 從本機選單移除（不影響已送出的單） */
export function forgetAdvCat(storage, userId, name) {
  return saveAdvCats(storage, userId, loadAdvCats(storage, userId).filter((x) => x !== name));
}
export const DEPT_LABEL = { purchase: '採購部', fin: '財務部', hr: '人資部' };
// brand_dir：品牌辦公室總監；中央工廠是廚藝總監（docs/org/spec.md 第 15 節）。head：門市店長、中央工廠廠長
export const ROLE_LABEL = { fin_head: '財務部主管', unit_acct: '單位會計', head: '單位主管', brand_dir: '品牌總監／廚藝總監', ceo: '執行長', gm: '總經理', chair: '董事長', direct: '直屬主管', self_sign: '本人簽名',
  // 2026-12-14 個人代墊核決表（docs/approvals/adv-matrix.md）的五個新關卡；畫面一律顯示中文職稱，不顯示 adv_* 代碼
  adv_area: '區經理', adv_ops: '營運總監', adv_train: '訓練部總監', adv_eng: '工程部總監', adv_fin: '財務部總監',
  // 2026-12-15 部門同仁給自己部門的總監：後端 step.label 會是「<部門>總監」，這裡只是沒有 label 時的保底
  adv_dept: '部門總監', adv_ck: '廚藝總監' };
/** 權限表可選的權限人（由低到高，spec §2） */
export const THR_ROLES = ['head', 'brand_dir', 'ceo', 'gm', 'chair'];
export const THR_ROLE_STORE_LABEL = { head: '店長／廠長', brand_dir: '品牌總監／廚藝總監', ceo: '執行長', gm: '總經理', chair: '董事長' };
export const THR_ROLE_HQ_LABEL = { head: '總監', brand_dir: '品牌總監', ceo: '執行長', gm: '總經理', chair: '董事長' };

/** status → [中文, tag 色 class] */
export const STATUS = {
  signing: ['簽核中', 'tag-warn'],
  handling: ['待承辦', 'tag-warn'],
  done: ['已完成', 'tag-ok'],
  rejected: ['已退回', 'tag-danger'],
  withdrawn: ['已撤回', ''],
  exception: ['找不到簽核人', 'tag-danger'],
  voided: ['已作廢', '']
};

/** 各分頁哪些動作可以出現在卡片上；真正顯不顯示還要看伺服器算好的 form.can（前端只拿來顯示按鈕） */
export const SCOPE_ACTS = {
  sign: ['approve', 'reject', 'sign'],
  handle: ['done', 'return', 'reassign'],
  mine: ['resubmit', 'withdraw'],
  all: ['reassign', 'void']
};
export const ACT_DEF = {
  approve: { label: '核准', variant: 'btn-primary', can: 'decide' },
  reject: { label: '退回', variant: 'btn-danger', can: 'decide' },
  sign: { label: '本人簽名', variant: 'btn-primary', can: 'sign' },
  done: { label: '已處理', variant: 'btn-primary', can: 'handle' },
  return: { label: '退回送件人', variant: 'btn-danger', can: 'handle' },
  resubmit: { label: '改完再送', variant: 'btn-primary', can: 'resubmit' },
  withdraw: { label: '撤回', variant: 'btn-secondary', can: 'withdraw' },
  reassign: { label: '改派', variant: 'btn-secondary', can: 'reassign' },
  void: { label: '作廢', variant: 'btn-danger', can: 'void' }
};

/** 這張單在這個分頁該出現哪些按鈕（依 form.can） */
export function visibleActions(form, scope) {
  const can = (form && form.can) || {};
  return (SCOPE_ACTS[scope] || []).filter((a) => can[ACT_DEF[a].can] === true).map((a) => ({ act: a, ...ACT_DEF[a] }));
}

/** 錯誤碼 → 給人看的中文（api.md；error 是碼，message 在 res.data.message） */
export function errText(res) {
  const code = res && res.error;
  const msg = res && res.data && res.data.message;
  switch (code) {
    case 'conflict': return '這張單剛被別人處理過，請重新整理';
    case 'forbidden': return msg || '你沒有權限做這件事';
    case 'unauthorized': return '登入已過期，請重新登入';
    case 'not_found': return '找不到這張單';
    case 'no_files': return msg || '請款至少要附一張收據或單據照片';
    // 後端把「已綁在別張單」與「已失效」併成同一句，分不開 → 兩種都說；其他 file_invalid（格式、種類）照舊
    case 'file_invalid': return String(msg || '').indexOf('已使用') !== -1 ? '這張照片已經用過或已失效，請移除後重新附一張' : '照片格式不對，請重新拍一張';
    case 'file_too_large': return '照片太大，請重新拍一張';
    case 'quota': return '今天上傳的照片太多了，明天再試';
    case 'pdf_invalid': return '這份 PDF 打不開（可能有密碼或檔案損壞），請改用拍照或截圖上傳';
    case 'pdf_pages': return `這份 PDF 有 ${res.data.pages} 頁，這裡最多還能加 ${res.data.room} 張，請分開上傳或只留需要的頁`;
    case 'busy': return '系統忙碌，請稍後再試';
    case 'network': return msg || '連線失敗，請確認網路後再試一次';
    case 'bad_amount': return msg || '金額不對，請檢查數量與單價';
    case 'bad_request': return msg || '有欄位沒填對';
    case 'trip_unavailable': return msg || '系統暫時讀不到出差單，請稍後再試；一直不行請找資訊部';   // 差旅單送出時後端讀不到出差單（2026-12-16 主管：先擋住不能送）
    case 'trip_refresh': return '出差單資料已過期，請改一下日期或按「重新帶入」讓系統重新讀取，試算完成後再送出';   // 差旅單送出時後端發現快照過期（頂層 error＝trip_refresh）
    default: return msg || (typeof code === 'string' && code ? code : '操作失敗，請稍後再試');
  }
}

export function isConflict(res) { return !!res && res.ok === false && res.error === 'conflict'; }

// ── 金額 ───────────────────────────────────────────────
/** 請購金額：呼叫 approvals-shared 的 apvCalcAmount 並把回傳正規化成 {ok, amount, subtotals} */
export function calcPurchase(items) {
  const nums = (items || []).map((it) => ({ qty: toNum(it.qty), price: toNum(it.price) }));
  let r;
  try { r = apvCalcAmount('purchase', { items: nums }); } catch (e) { return { ok: false, amount: 0, subtotals: [] }; }
  if (typeof r === 'number') return { ok: isFinite(r) && r > 0, amount: isFinite(r) ? r : 0, subtotals: [] };
  if (!r || r.ok === false) return { ok: false, amount: 0, subtotals: (r && r.subtotals) || [], row: r && r.row };
  return { ok: true, amount: r.amount, subtotals: r.subtotals || [] };
}
export function toNum(v) {
  if (typeof v === 'number') return v;
  const s = String(v == null ? '' : v).trim();
  if (s === '') return NaN;
  return Number(s);
}
/** 請款金額：整數元 1～10,000,000（spec §14.6） */
export function checkExpenseAmount(v) {
  const n = toNum(v);
  return Number.isInteger(n) && n >= 1 && n <= 10000000;
}

// ── 草稿（請購／請款存 localStorage；人事單不存，spec §14.7）──────
export const DRAFT_TYPES = ['purchase', 'expense', 'advance', 'unitpay', 'travel'];
export function draftKey(userId, type) { return `dzy.u.${userId}.apv_draft_${type}`; }
/**
 * 單位請款有兩組鍵，不混用（2027-01-02）：後端有 unitpay 能力旗標＝新版那組（草稿與「不確定」記號都用這個代號），沒有＝原本的 'unitpay'。
 * 還開著的舊分頁只認得原本那組，才不會把「費用算金山」的草稿或新版那一筆的編號拿去用。鍵仍是 apv_draft_ 開頭：登出時兩組草稿一起清。
 */
export const UNITPAY_V2 = 'unitpay_v2';
const draftable = (type) => DRAFT_TYPES.indexOf(type) !== -1 || type === UNITPAY_V2;
export function loadDraft(storage, userId, type) {
  if (!storage || !userId || !draftable(type)) return null;
  try {
    const raw = storage.getItem(draftKey(userId, type));
    const v = raw ? JSON.parse(raw) : null;
    return v && typeof v === 'object' ? v : null;
  } catch (e) { return null; }
}
export function saveDraft(storage, userId, type, data) {
  if (!storage || !userId || !draftable(type)) return false;
  try { storage.setItem(draftKey(userId, type), JSON.stringify(data)); return true; } catch (e) { return false; }
}
export function clearDraft(storage, userId, type) {
  if (!storage || !userId) return;
  try { storage.removeItem(draftKey(userId, type)); } catch (e) { /* ignore */ }
}
/**
 * 新版那組什麼都沒有時，把原本那組「整組」搬過來（草稿＋不確定記號；client_id 在這兩個裡面）。新版那組有任何一樣就完全不碰原本那組。
 * 寫不進去、或刪之前發現原本那組被別的分頁改過：撤掉剛寫的、原本那組不動，下次進畫面再搬（不會只搬一半）。
 */
export function adoptUnitpayDraft(storage, userId) {
  if (!storage || !userId) return;
  try {
    if (loadDraft(storage, userId, UNITPAY_V2) || loadUnsure(storage, userId, UNITPAY_V2)) return;
    loadUnsure(storage, userId, 'unitpay');   // 過期的舊記號照原規則丟掉，不搬
    const keys = (t) => [draftKey(userId, t), unsureKey(userId, t)];
    const from = keys('unitpay'), to = keys(UNITPAY_V2);
    const had = from.map((k) => storage.getItem(k));
    if (had.every((v) => v === null)) return;
    const undo = () => to.forEach((k) => storage.removeItem(k));
    try { had.forEach((v, i) => { if (v !== null) storage.setItem(to[i], v); }); } catch (e) { undo(); return; }
    if (from.some((k, i) => storage.getItem(k) !== had[i])) { undo(); return; }
    from.forEach((k) => storage.removeItem(k));
  } catch (e) { /* 讀寫不了就當沒有草稿 */ }
}

// ── 送出結果不明的記號（2026-12-29）─────────────────
// 不放在 apv_draft_ 底下：登出、登入過期會清草稿，清掉之後再送就換了 client_id、多一張單。
// 只存 client_id 與內容指紋（雜湊），不含任何表單內容（人事異動有薪資，spec §14.7）。
/** 原單在這兩種狀態＝沒有單在跑 */
export const GONE_STATUS = ['withdrawn', 'voided'];
export const goneText = (id, status) => `單號 ${id} 已經${status === 'voided' ? '作廢' : '撤回'}，這次沒有送出`;
const unsureKey = (userId, type) => `dzy.u.${userId}.apv_unsure_${type}`;
/** 記號只認 24 小時：放太久再帶出來，多半是在填另一筆 */
export const UNSURE_TTL_MS = 24 * 60 * 60 * 1000;
/** keepCid＝畫面手上正拿著的 client_id：那一筆不看時間（分頁放超過一天再按，仍要知道它在等結果） */
export function loadUnsure(storage, userId, type, keepCid) {
  if (!storage || !userId) return null;
  try {
    const v = JSON.parse(storage.getItem(unsureKey(userId, type)));
    if (!v || typeof v.cid !== 'string' || !v.cid) return null;
    if (v.cid !== keepCid && !(Date.now() - v.at < UNSURE_TTL_MS)) {   // 沒有 at 的舊記號也算過期
      storage.removeItem(unsureKey(userId, type));
      return null;
    }
    return { cid: v.cid, fp: String(v.fp || '') };
  } catch (e) { return null; }
}
/** 只看不動（過期的也不刪）：這組有沒有 24 小時內的「不確定」記號 */
export function hasUnsure(storage, userId, type) {
  if (!storage || !userId) return false;
  try {
    const v = JSON.parse(storage.getItem(unsureKey(userId, type)));
    return !!(v && typeof v.cid === 'string' && v.cid && Date.now() - v.at < UNSURE_TTL_MS);
  } catch (e) { return false; }
}
export function saveUnsure(storage, userId, type, cid, fp) {
  if (!storage || !userId) return;
  try { storage.setItem(unsureKey(userId, type), JSON.stringify({ cid, fp, at: Date.now() })); } catch (e) { /* ignore */ }
}
/** 給 cid＝只清那一筆的記號（別筆的不動）；不給＝整個清掉 */
export function clearUnsure(storage, userId, type, cid) {
  const m = loadUnsure(storage, userId, type, cid);
  if (!m || (cid && m.cid !== cid)) return;
  try { storage.removeItem(unsureKey(userId, type)); } catch (e) { /* ignore */ }
}
/** 同仁填的內容的指紋：照片、簽名、地圖查詢編號每次可能不同，不算；差旅明細不看順序 */
export function contentPrint(body, subject) {
  const skip = ['file', 'paper_files', 'sign_file', 'geo_id', 'geo_fail_id'];
  const b = JSON.parse(JSON.stringify(body || {}, (k, v) => (skip.indexOf(k) === -1 ? v : undefined)));
  if (Array.isArray(b.items)) b.items = b.items.map((x) => JSON.stringify(x)).sort();
  const s = JSON.stringify([subject || '', b]);
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return `${(h >>> 0).toString(36)}-${s.length.toString(36)}`;
}

// ── 卡在誰 ─────────────────────────────────────────────
/** 這一關顯示的職稱：優先用後端給的 label（中文），其次 ROLE_LABEL；個人代墊的新關卡代碼（adv_*）絕不外露 */
export function stepLabel(step) {
  if (!step) return '';
  const r = step.role || '';
  return step.label || ROLE_LABEL[r] || (/^adv_/.test(r) ? '簽核關卡' : r);
}
export function stepWho(step) {
  if (!step) return '';
  const names = (step.candidates || []).map((c) => c.name).filter(Boolean);
  const role = (step.override && step.override.to) ? `指派：${step.override.to}` : stepLabel(step);
  return names.length ? `${role}（${names.join('、')}）` : role;
}

// ── 單位請款固定三關（2026-12-23，docs/approvals/spec.md 第 18 節）：路線帶 unitpay、第 1、2 關帶 gate；舊路線、舊後端兩者都沒有 ──
/** 費用算別的單位時的第 2 關名稱「品牌・單位 單位會計」。只有送單預告帶得到單位名稱（route.unitpay.cost_unit 是物件）；沒有就回空字串 */
export function unitpayGateTitle(step, route) {
  const cu = route && route.unitpay && route.unitpay.cost_unit;
  return step && step.gate === 'unit_acct' && cu && typeof cu === 'object' ? `${unitLabel(cu)} 單位會計` : '';
}
/** 固定三關的路線上，這一關要另外說明的事（不含括號）；沒有就回空字串（其他路線一律空字串＝畫面照舊）。
 * own＝看畫面的人就是送件人（送單預告、「我的單」）；live＝還沒簽完（送單預告、簽核中）。只照後端給的欄位寫，不推算誰簽 */
export function unitpayNote(step, route, own, live) {
  const s = step || {};
  if (!route || !route.unitpay) return '';
  if (s.gate === 'unit_acct') {
    const cost = route.unitpay.cost_unit ? '費用歸屬單位' : '';   // 費用算別的單位：講明看的是哪一邊的會計
    if (s.self) return own ? `你就是${cost ? `${cost}的會計` : '單位會計'}，自動通過` : `送件人本人就是${cost ? `${cost}的會計` : '單位會計'}，自動通過`;
    if (s.self_skip) return '送件人本人，略過';
    // 改派的人不能簽而換回原規則（略過且帶 override）不是「沒有會計」
    if ((live && s.vacant_skip) || (s.status === 'skipped' && !s.override)) return `${cost}沒有設定單位會計，直接到財務部主管`;
  }
  return s.dup ? '同一人一併完成' : '';
}

// ── 個人代墊核決表（2026-12-14，docs/approvals/adv-matrix.md）：多關簽核的白話說明 ──
/** 這張單（或預覽）走的是新規則嗎：路線上帶 matrix */
export function isMatrixRoute(route) { return !!(route && route.matrix); }
export const ADV_WARN_TEXT = {
  multi: '有兩位以上同職稱，任一位簽都算',
  head_not_found: '指定的簽核人查無此人，這一關視為沒人',
  head_inactive: '指定的簽核人已離職或未開通，這一關視為沒人',
  head_bad_format: '指定簽核人的設定格式有誤，這一關視為沒人',
  vacant: '目前沒有人擔任這個職位'
};
/** 一關的白話狀態（新規則的單才用）：回 {mark, text, warn}。current＝這一關正輪到簽（單還在簽核中）；preview＝送單前預覽（沒人的關寫「目前沒有人，略過」）。
 * at＝{status（單或清單的狀態）, events（處理紀錄）, by（退回的人的姓名，沒有紀錄時用）}：已經不在簽核中時，退回的那關寫「已退回（某某）」、其後寫「尚未輪到」；撤回、作廢寫「未簽」 */
export function advStepLine(step, current, preview, at) {
  const s = step || {};
  const label = stepLabel(s);
  const names = (s.candidates || []).map((c) => c.name).filter(Boolean).join('、');
  const warn = s.warn ? (ADV_WARN_TEXT[s.warn] || '') : '';
  let mark = '○';
  let text;
  if (s.status === 'done') {
    mark = '✓';
    text = s.dup ? `${label}：前面已簽過，自動完成` : s.self ? `${label}：送件人本人核准` : `${label}：已簽`;
  } else if (s.status === 'skipped') {
    mark = '－';   // 圖示只放符號；「略過」兩個字寫在 text 裡，不重複
    text = s.merged ? `${label}：與後面的${ROLE_LABEL[s.merged] || '關卡'}同一人，合併到那一關簽` : s.self_skip ? `${label}：送件人本人，略過` : `${label}：目前沒有人，略過`;
  } else if (s.self) {
    text = `${label}：送件人本人核准`;
  } else if (s.rej) {
    const who = rejectedBy(s.rej, at);
    mark = '✕';
    text = `${label}：已退回${who ? `（${who}）` : ''}`;
  } else if (at && at.status === 'rejected') {
    return { mark, text: `${label}：尚未輪到`, warn: '' };
  } else if (at && (at.status === 'withdrawn' || at.status === 'voided')) {
    return { mark, text: `${label}：未簽`, warn: '' };
  } else {
    if (current) mark = '▶';
    text = names ? `${label}：${current ? '等' : '由'} ${names} 簽` : `${label}：${preview ? '目前沒有人，略過' : '目前沒有人，輪到時會略過'}`;
    if (current && !names) text = `${label}：目前沒有人可簽，等人資指派`;
  }
  return { mark, text, warn };
}

/** 退回的人的姓名：路線上只有編號（rej），姓名從處理紀錄最後一筆退回找 */
function rejectedBy(emp, at) {
  const ev = ((at && at.events) || []).filter((e) => e && e.action === 'reject' && e.actor && e.actor.emp === emp && e.actor.name).pop();
  return ev ? ev.actor.name : (at && at.by) || '';
}

export function whereText(form) {
  if (!form) return '';
  const st = form.status;
  if (st === 'signing') {
    const steps = (form.route && form.route.steps) || [];
    const s = steps[form.step];
    return s ? `卡在：${stepWho(s)}` : '簽核中';
  }
  if (st === 'handling' && REMIT_TYPES.indexOf(form.type) !== -1) return '已核准，等財務部匯款';
  if (st === 'handling') return `等承辦：${DEPT_LABEL[form.handler_dept] || form.handler_dept || ''}`;
  if (st === 'exception') return '找不到合格的簽核人，等人資指派';
  return '';
}

// ── 個人代墊費用歸屬單位（2026-12-28；docs/approvals/adv-cost-unit.md）──
/** 「品牌・單位」：不同品牌有同名門市，一定要帶品牌 */
export function unitLabel(u) { return u ? [u.brand_name, u.unit_name || u.unit].filter(Boolean).join('・') : ''; }
/** 單上有歸屬單位（跟送件人單位不同）→ 個人代墊「替 品牌・單位 代墊」、單位請款「費用歸屬 品牌・單位」（付給廠商，不是代墊）；沒有回 '' */
export function costText(cu, type) {
  if (!cu) return '';
  return type === 'unitpay' ? `費用歸屬 ${unitLabel(cu)}` : `替 ${unitLabel(cu)} 代墊`;
}

// ── CSV（spec §14.12）──────────────────────────────────
export const CSV_COLUMNS = [
  ['id', '單號'], ['rev', '版次'], ['type', '種類'], ['unit_name', '單位'], ['sender_name', '送件人'], ['amount', '金額'],
  ['category', '類別'], ['vendor', '廠商'], ['desc', '說明'], ['created_at', '送件日'], ['approved_at', '核准日'], ['done_at', '處理日'], ['handle_note', '承辦備註'],
  // 差旅餐費的四個小計（後端算好、只有 travel 有值；其他種類留空）。列內形狀＝匯款清單同一份：r.travel = {drive, transit, park, meal[, stay]}
  ['travel_drive', '開車騎車'], ['travel_transit', '大眾運輸'], ['travel_park', '停車'], ['travel_meal', '餐費'],
  // 住宿（2026-12-14）：只加在差旅小計欄的最後，既有欄序不動；只有含住宿的差旅單有值（沒有住宿的單留空）
  ['travel_stay', '住宿']
];
/** 費用歸屬單位（最後一欄，每列都有）：後端給「品牌・單位」，沒填歸屬＝送件人單位；按這欄加總＝單位當月總表的已處理金額 */
export const CSV_COST_COLUMN = ['cost_unit_name', '費用歸屬單位'];
/** 從匯出列取差旅小計：優先 r.travel.<項>，其次平的 r.travel_<項>；沒有就空（不是 0，其他種類不該有這欄） */
export function travelPart(r, part) {
  if (r && r.travel && typeof r.travel === 'object' && r.travel[part] !== undefined && r.travel[part] !== null) return r.travel[part];
  const flat = r ? r['travel_' + part] : undefined;
  return flat === undefined || flat === null ? '' : flat;
}
/** 以 = + - @ Tab CR 開頭的文字格前面加 '（試算表公式注入）；含逗號／引號／換行的加雙引號 */
export function csvCell(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return isFinite(v) ? String(v) : '';
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  if (/[",\r\n]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
  return s;
}
export function toCsv(rows, fmtTime) {
  const ft = typeof fmtTime === 'function' ? fmtTime : (x) => x;
  const timeKeys = { created_at: 1, approved_at: 1, done_at: 1 };
  const cols = CSV_COLUMNS.concat([CSV_COST_COLUMN]);
  const head = cols.map((c) => csvCell(c[1])).join(',');
  const lines = (rows || []).map((r) => cols.map(([k]) => {
    let v = r[k];
    if (k.indexOf('travel_') === 0) v = travelPart(r, k.slice(7));
    if (timeKeys[k] && v) v = ft(v);
    if (k === 'type') v = TYPE_LABEL[v] || v;
    if (k === 'category') v = r.type === 'travel' && (!v || v === 'travel') ? '差旅餐費' : (hasOwn(CATEGORY, v) ? CATEGORY[v] : v);
    if (k === 'desc' && r.pnl_note) v = `${v === undefined || v === null ? '' : v}【${r.pnl_note}】`;   // 差旅單單位沒有損益對照（後端給；2026-12-14 審查 B3），不加欄、加在說明後面
    return csvCell(v);
  }).join(','));
  return '﻿' + [head].concat(lines).join('\r\n');
}

// ── 核決權限表 ─────────────────────────────────────────
/** 前端檢查（後端才是正本）：金額嚴格遞增、只有最後一列 max 空、role 合法、至少一列 */
export function validateThr(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return '至少要有一級';
  let prev = 0;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const last = i === rows.length - 1;
    if (THR_ROLES.indexOf(r.store_role) === -1 || THR_ROLES.indexOf(r.hq_role) === -1) return `第 ${i + 1} 級還沒選權限人`;
    if (last) {
      if (r.max !== null && r.max !== undefined && r.max !== '') return '最後一級金額要留空（＝以上全部）';
    } else {
      const m = toNum(r.max);
      if (!Number.isInteger(m) || m < 1) return `第 ${i + 1} 級金額要填正整數`;
      if (m <= prev) return `第 ${i + 1} 級金額要比上一級大`;
      prev = m;
    }
  }
  return '';
}
export function normThrRows(rows) {
  return rows.map((r, i) => ({
    seq: i + 1,
    max: i === rows.length - 1 ? null : toNum(r.max),
    store_role: r.store_role,
    hq_role: r.hq_role
  }));
}
function rangeText(rows, i) {
  const lo = i === 0 ? 0 : (rows[i - 1].max + 1);
  return rows[i].max === null ? `${lo.toLocaleString('en-US')} 以上` : `${lo.toLocaleString('en-US')}～${rows[i].max.toLocaleString('en-US')}`;
}
/** 儲存前顯示「改了什麼」：回字串陣列（空＝沒改） */
export function diffThr(before, after) {
  const out = [];
  const n = Math.max(before.length, after.length);
  for (let i = 0; i < n; i++) {
    const a = before[i];
    const b = after[i];
    if (a && !b) { out.push(`刪除第 ${i + 1} 級（${rangeText(before, i)}）`); continue; }
    if (!a && b) {
      out.push(`新增第 ${i + 1} 級（${rangeText(after, i)}）：門市 ${THR_ROLE_STORE_LABEL[b.store_role]}、總部 ${THR_ROLE_HQ_LABEL[b.hq_role]}`);
      continue;
    }
    const parts = [];
    if (a.max !== b.max) parts.push(`金額上限 ${a.max === null ? '以上全部' : a.max.toLocaleString('en-US')} → ${b.max === null ? '以上全部' : b.max.toLocaleString('en-US')}`);
    if (a.store_role !== b.store_role) parts.push(`門市 ${THR_ROLE_STORE_LABEL[a.store_role]} → ${THR_ROLE_STORE_LABEL[b.store_role]}`);
    if (a.hq_role !== b.hq_role) parts.push(`總部 ${THR_ROLE_HQ_LABEL[a.hq_role]} → ${THR_ROLE_HQ_LABEL[b.hq_role]}`);
    if (parts.length) out.push(`第 ${i + 1} 級：${parts.join('；')}`);
  }
  return out;
}

// ── 核決權限「修改紀錄」（2026-12-24；資料＝apvThresholdGet.data.log，只有系統管理者拿得到）──
export const THR_LOG_SHOW_MAX = 20;      // 後端最多回 20 筆；畫面也最多畫 20 筆
const THR_LOG_LEVELS_MAX = 20;           // 一邊超過 20 級就當壞資料（正常最多四五級）
export const THR_LOG_UNREADABLE = '這一筆的內容讀不出來';
export const THR_LOG_SAME = '沒有變更內容';
/** 有 data.log 陣列才畫「修改紀錄」連結；舊後端或不是系統管理者沒有這個鍵 → false */
export function thrLogVisible(data) { return !!data && typeof data === 'object' && Array.isArray(data.log); }
/** 紀錄裡的一邊（before 或 after）→ 可以餵給 diffThr 的列；壞資料（不是陣列、元素不是物件、金額或權限人不合法）回 null */
export function thrLogSide(v) {
  if (!Array.isArray(v) || v.length > THR_LOG_LEVELS_MAX) return null;
  if (!v.every((r) => r && typeof r === 'object' && !Array.isArray(r))) return null;
  const sorted = v.map((r, i) => ({ r, i })).sort((a, b) => (Number(a.r.seq) - Number(b.r.seq)) || (a.i - b.i)).map((x) => x.r);
  const out = normThrRows(sorted.map((r) => ({ max: r.max, store_role: r.store_role, hq_role: r.hq_role })));
  for (let i = 0; i < out.length; i++) {
    const r = out[i];
    if (i < out.length - 1 && !(typeof r.max === 'number' && isFinite(r.max))) return null;
    if (THR_ROLES.indexOf(r.store_role) < 0 || THR_ROLES.indexOf(r.hq_role) < 0) return null;
  }
  return out;
}
/** 一筆紀錄「改了什麼」：{kind:'unreadable'|'same'|'diff', lines:[文字]}；比較與文字重用 diffThr（儲存前確認用的同一支） */
export function thrLogChange(entry) {
  const e = entry && typeof entry === 'object' ? entry : {};
  const b = thrLogSide(e.before);
  const a = thrLogSide(e.after);
  if (!b || !a) return { kind: 'unreadable', lines: [THR_LOG_UNREADABLE] };
  const lines = diffThr(b, a);
  return lines.length ? { kind: 'diff', lines } : { kind: 'same', lines: [THR_LOG_SAME] };
}
/** 底下那一行：畫出 shown 筆、後端總數 total 比較多才有字，否則空字串 */
export function thrLogNote(shown, total) {
  const n = Number(shown);
  const t = Number(total);
  return isFinite(n) && isFinite(t) && t > n ? `只顯示最近 ${n} 筆（共 ${t} 筆）` : '';
}

// ── 雜項 ───────────────────────────────────────────────
export function newClientId() {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch (e) { /* fallthrough */ }
  return 'c-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}
export function money(n) { return typeof n === 'number' && isFinite(n) ? n.toLocaleString('en-US') : ''; }

// ── 清單依月份分段、小計、匯出（我的單、全部單據共用；畫面、CSV、列印都用這幾支，數字才會一致）──
// shortcut: 後端一次最多 200 張（APV_LIST_MAX），單量超過時要改後端加月份參數
export const LIST_CAP = 200;
const EXCLUDED_STATUS = ['voided', 'rejected', 'withdrawn'];
const isCounted = (f) => EXCLUDED_STATUS.indexOf(f.status) === -1;
/**
 * 唯一的加總規則（2026-12-30 Eason 指示）：作廢、退回、撤回的單不計入張數與金額（清單照常顯示）；
 * 其他狀態都計入，金額是數字才加（沒有金額的單算張數、不加錢）。excluded＝被排除的張數
 */
export function tally(fs) {
  const kept = fs.filter(isCounted);
  return { count: kept.length, total: kept.reduce((a, f) => a + (typeof f.amount === 'number' ? f.amount : 0), 0), excluded: fs.length - kept.length };
}
export const excludedNote = (n) => (n ? `（另有作廢／退回／撤回 ${n} 張不計入）` : '');
/** 「N 張・共 X 元」＋被排除的加註（上方摘要與合計列共用） */
export const tallyText = (fs) => { const t = tally(fs); return `${t.count} 張・共 ${money(t.total)} 元${excludedNote(t.excluded)}`; };
/** 毫秒時間 → 台北（固定 UTC+8，不看瀏覽器時區；同後端 apvTaipei_）的 ISO 字串；沒有時間回 '' */
const taipeiIso = (ms) => (typeof ms === 'number' && ms > 0 && ms < 8e15 ? new Date(ms + 8 * 3600 * 1000).toISOString() : '');
export const taipeiDate = (ms) => taipeiIso(ms).slice(0, 10);
export const taipeiTime = (ms) => `${taipeiDate(ms)} ${taipeiIso(ms).slice(11, 16)}`;
/** 這張單算哪個月（送件月份 YYYY-MM，同後端 apvMonth_） */
export const formMonth = (f) => taipeiIso(f.created_at).slice(0, 7);
/** 這張單算哪個單位：有費用歸屬單位就用它（品牌・單位），沒有才用送件人單位 */
export const formUnit = (f) => unitLabel(f.cost_unit) || (f.sender && f.sender.unit_name) || '';

/** 依月份分段（新到舊，日期不明排最後）。shown＝篩選後要列的單、loaded＝後端這次回的全部（判斷有沒有碰到 200 張上限） */
export function monthGroups(shown, loaded) {
  const oldest = loaded.length >= LIST_CAP ? loaded.map(formMonth).filter(Boolean).sort()[0] : '';
  const by = (list, key) => list.reduce((m, f) => m.set(key(f), (m.get(key(f)) || []).concat([f])), new Map());
  const months = by(shown, formMonth);
  return Array.from(months.keys()).sort().reverse().map((month) => {
    const forms = months.get(month);
    const units = by(forms, (f) => formUnit(f) || '未設單位');
    return {
      month, label: month || '日期不明', forms, ...tally(forms), partial: !!oldest && month === oldest,
      units: units.size > 1 ? Array.from(units.keys()).sort((a, b) => a.localeCompare(b, 'zh-Hant')).map((name) => ({ name, ...tally(units.get(name)) })) : []
    };
  });
}
export const groupTitle = (g) => `${g.label}・${g.count} 張・小計 ${money(g.total)} 元${excludedNote(g.excluded)}`;
export const unitLine = (u) => `${u.name} ${u.count} 張 ${money(u.total)} 元`;
export const totalLine = (fs) => `合計 ${tallyText(fs)}`;

/**
 * 「我的單」月份彙整表（月份×單位，2026-12-31）。分月、單位名稱、加總規則全部沿用上面的 monthGroups／formUnit／tally，
 * 跟下面各月分段小計才會一致。欄只列至少有一張計入的單位。每格與合計都是 tally() 的結果。
 * shortcut: 只統計已載入的單（上限 LIST_CAP 張），要完整統計需後端提供彙整。
 */
export function monthSummary(shown) {
  const unit = (f) => formUnit(f) || '未設單位';
  const units = Array.from(new Set(shown.filter(isCounted).map(unit))).sort((a, b) => a.localeCompare(b, 'zh-Hant'));
  const cells = (fs) => units.map((u) => tally(fs.filter((f) => unit(f) === u)));
  return {
    units,
    months: monthGroups(shown, []).map((g) => ({ month: g.month, label: g.label, cells: cells(g.forms), sum: tally(g.forms) })),
    colSums: cells(shown),
    total: tally(shown)
  };
}

/** 「我的單」匯出 CSV 的全文（UTF-8 BOM；儲存格跳脫與公式中和沿用 csvCell） */
export function mineCsv(shown, loaded, capNote, note) {
  const rows = note ? [[note]] : [];
  if (loaded.length >= LIST_CAP) rows.push([capNote]);
  rows.push(['月份', '單位', '單號', '種類', '狀態', '金額', '計入小計', '送單日期', '送件人', '不計入張數']);
  monthGroups(shown, loaded).forEach((g) => {
    // 月份寫成「2026年12月」：寫 2026-12 的話 Excel 會自動轉成日期
    const month = g.month ? `${g.month.slice(0, 4)}年${g.month.slice(5)}月` : g.label;
    g.forms.forEach((f) => rows.push([month, formUnit(f), f.id, TYPE_LABEL[f.type] || f.type, (STATUS[f.status] || [f.status])[0], typeof f.amount === 'number' ? f.amount : '', isCounted(f) ? '是' : '否', taipeiDate(f.created_at), (f.sender && f.sender.name) || '', '']));
    rows.push([`${month} 小計`, '', '', '', '', g.total, '', '', '', g.excluded]);
  });
  const all = tally(shown);
  rows.push(['合計', '', '', '', '', all.total, '', '', '', all.excluded]);
  return '\uFEFF' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
}

/**
 * 清單的列印版面（A4 直式）。o＝{title, info:[一行一句], cols:[{h, w（欄寬 %）, cell(f)→已跳脫的 HTML, amount?, nowrap?, keep?（中文詞不拆字，只在空白與標點換行）}], shown, loaded, capNote, units?（月份標題下列各單位）, foot?（合計後的附註）}
 * 欄寬固定（colgroup），各月的表格才會對齊。月份標題放在 thead：跨頁時跟欄名一起重複；小計放 tbody 最後一列（tfoot 會每頁重複）。
 */
export function listPrintHtml(o, esc) {
  const at = o.cols.findIndex((c) => c.amount);
  const cls = (c) => (c.amount ? ' class="r"' : c.nowrap ? ' class="n"' : c.keep ? ' class="k"' : '');
  const colgroup = `<colgroup>${o.cols.map((c) => `<col style="width:${c.w}%">`).join('')}</colgroup>`;
  const table = (g) => `<table>${colgroup}<thead><tr><th colspan="${o.cols.length}">${esc(groupTitle(g))}${g.partial ? '（可能不完整）' : ''}${o.units ? g.units.map((u) => `<div class="u">${esc(unitLine(u))}</div>`).join('') : ''}</th></tr>
    <tr>${o.cols.map((c) => `<th${cls(c)}>${esc(c.h)}</th>`).join('')}</tr></thead><tbody>${g.forms.map((f) => `<tr data-role="print-item">${o.cols.map((c) => `<td${cls(c)}>${c.cell(f)}</td>`).join('')}</tr>`).join('')}
    <tr data-role="print-subtotal"><th colspan="${at}">${esc(`${g.label} 小計${excludedNote(g.excluded)}`)}</th><th class="r">${esc(money(g.total))}</th><th colspan="${o.cols.length - at - 1}"></th></tr></tbody></table>`;
  return `<h1>${esc(o.title)}</h1><p>${o.info.map(esc).join('<br>')}</p>
    ${o.loaded.length >= LIST_CAP ? `<p><b>${esc(o.capNote)}</b></p>` : ''}${monthGroups(o.shown, o.loaded).map(table).join('')}
    <p class="t" data-role="print-total">${esc(totalLine(o.shown))}</p>${o.foot ? `<p>${esc(o.foot)}</p>` : ''}`;
}
/** 首頁提醒用：待我簽／待我辦／卡關（卡關用紅色，exception 另列） */
export function buildAlerts(data) {
  const d = data || {};
  const sign = Array.isArray(d.sign) ? d.sign : [];
  const handle = Array.isArray(d.handle) ? d.handle : [];
  const exc = Array.isArray(d.exception) ? d.exception : [];
  const mon = Array.isArray(d.monthly) ? d.monthly : [];   // 個人代墊月底彙整清單（開關關且沒有待辦時後端不回這欄）
  const out = [];
  if (sign.length) out.push({ level: sign.some((f) => f && f.stuck) ? 'error' : 'warn', text: `待我簽 ${sign.length} 張`, view: 'sign' });
  if (handle.length) out.push({ level: handle.some((f) => f && f.stuck) ? 'error' : 'warn', text: `待我辦 ${handle.length} 張`, view: 'handle' });
  if (exc.length) out.push({ level: 'error', text: `${exc.length} 張單找不到合格簽核人，要指派`, view: 'handle' });
  const monSign = mon.filter((m) => m && (m.act === 'sign' || !m.act));
  const monResend = mon.filter((m) => m && m.act === 'resend');
  const monExc = mon.filter((m) => m && m.act === 'exception');
  if (monSign.length) out.push({ level: 'warn', text: `月底代墊彙整待我簽 ${monSign.length} 張`, view: 'sign' });
  if (monResend.length) out.push({ level: 'warn', text: `月底代墊彙整被退回 ${monResend.length} 張，請補說明重送`, view: 'mine' });
  if (monExc.length) out.push({ level: 'error', text: `${monExc.length} 張月底代墊彙整找不到合格簽核人`, view: 'sign' });
  return out;
}

// ── 差旅餐費（2026-12-13；契約正本 docs/approvals/travel-spec.md 第 1.3、9 節）──
// 前端不算錢：金額、上限、餐費、合計一律用後端試算（apvTravelQuote）或單上存的結果；這裡只放顯示用的文字對照與純字串格式化。
export const TRAVEL_FLAG_LABEL = {
  manual_km: '手填公里（地圖查不到）', map_landmark: '用地標', no_fare: '查無自強號區間（實付照給）', cap_cut: '超過上限只給上限',
  no_trip_claim: '查無出差單（同仁申請餐費）', trip_pending: '出差單審核中', trip_unavailable: '出差單讀不到',
  trip_stale: '出差單資料超過 30 分鐘沒更新', dup_item: '同一天同一段路重複（看備註）', meal_dup: '這天餐費別張單已給',
  resubmit_changed: '退回後再送：日期或明細有變更'
};
/** resubmit_changed 旗標的 changed 類別碼 → 中文（後端 apvTravelResubmitChanges_） */
export const TRAVEL_CHANGE_LABEL = { range: '出差起訖日', desc: '事由', count: '明細筆數', date: '明細日期', mode: '交通種類', route: '起訖', paid: '實付金額', unknown: '無法和上一版比對' };
/** changed 陣列 → 「出差起訖日、事由」；沒有可讀的類別回空字串 */
export function changeText(changed) {
  return (Array.isArray(changed) ? changed : []).map((c) => TRAVEL_CHANGE_LABEL[c]).filter(Boolean).join('、');
}
/** 只是說明來源、不算異常（不計入「有 N 項要注意」） */
export const TRAVEL_FLAG_INFO = ['map_landmark'];
export const TRAVEL_MODE_LABEL = { drive: '自行開車騎車', hsr: '高鐵', tra: '台鐵', bus: '客運', taxi: '計程車', metro: '捷運公車' };
export const TRAVEL_GEO_MSG = {
  not_found: '地圖找不到。請打完整地址（縣市＋鄉鎮市區＋路名＋門牌號，里名可不寫），或地點完整正式名稱（例：南投縣立體育場，前面不加縣市區）；也可改選地標，或手填公里數（簽核人會看到標記）',
  unavailable: '地圖服務暫時不通：可手填公里數（簽核人會看到標記）',
  quota: '今天的地圖查詢額度用完：可手填公里數（簽核人會看到標記）'
};
export const TRAVEL_MAX_DAYS = 31;
export const TRAVEL_MAX_ITEMS = 30;

/** 整數 → 小數 1 位的字串（地圖公里 km10＝公里×10 → '168.0'）。只改字串，不做運算 */
export function fmtTenth(n) {
  if (typeof n !== 'number' || !isFinite(n) || !Number.isInteger(n)) return '';
  const neg = n < 0;
  const s = String(Math.abs(n)).padStart(2, '0');
  return (neg ? '-' : '') + s.slice(0, -1) + '.' + s.slice(-1);
}
/** 整數 → 小數 2 位後去掉尾端 0（費率 rate_c＝元×100 → 450 → '4.5'、500 → '5'）。只改字串 */
export function fmtHundredth(n) {
  if (typeof n !== 'number' || !isFinite(n) || !Number.isInteger(n)) return '';
  const s = String(Math.abs(n)).padStart(3, '0');
  const out = (s.slice(0, -2) + '.' + s.slice(-2)).replace(/\.?0+$/, '');
  return (n < 0 ? '-' : '') + out;
}
/** 設定頁輸入「每公里 4.5 元」→ 後端欄位 rate_c（元×100，整數）。只做字串拆解；不是 1 到 2 位小數的正數回 null。這是設定值的單位轉換，不是任何一張單的金額 */
export function rateToC(text) {
  const m = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(String(text === undefined || text === null ? '' : text).trim());
  if (!m) return null;
  const n = Number(m[1] + (m[2] || '').padEnd(2, '0'));
  return n >= 1 && n <= 10000 ? n : null;
}

/** 做完會改變待簽數字的動作後，請殼重算（ctx.refreshBadges）。舊殼快取沒有這個方法就算了；不等它，失敗不影響原本流程 */
export function refreshBadges(ctx) {
  try {
    const p = typeof ctx.refreshBadges === 'function' ? ctx.refreshBadges() : null;
    if (p && typeof p.then === 'function') p.then(null, () => {});
  } catch (e) { console.error('[approvals] 重算待簽數字失敗', e); }
}

/** 送單前的一行預告：「區經理 → 營運總監（目前沒有人，略過）」。只有新規則（route.matrix）才有；steps 沒東西回空字串 */
export function advHintText(route) {
  const steps = (route && route.steps) || [];
  if (!isMatrixRoute(route) || !steps.length) return '';
  return steps.map((s) => {
    const label = stepLabel(s);
    const names = (s.candidates || []).map((c) => c.name).filter(Boolean);
    if (s.self) return `${label}（你本人，免簽）`;
    if (s.status === 'skipped' || (s.status === 'pending' && !names.length)) return `${label}（目前沒有人，略過）`;
    return label;
  }).join(' → ');
}
