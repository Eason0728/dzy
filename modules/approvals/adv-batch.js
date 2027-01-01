/**
 * modules/approvals/adv-batch.js — 個人代墊、單位請款「一次送多張」的純邏輯（docs/approvals/adv-cost-unit.md 第 7 節、unitpay-cost-unit.md 第 4 節）
 * 單張送出（個人代墊、單位請款）結果不明時也用同一套狀態與快照（第 7 節「單張送出結果不明」）：那一張就是只有 1 筆的 batch。
 * 不碰 DOM、不碰網路：逐張呼叫傳進來的 send()，每筆有自己的 client_id（後端同一人＋同一個 client_id 回原單，重送不會多一張）。
 *
 * 每筆的狀態：
 *   new      還沒送
 *   failed   確定沒送出（欄位、範圍、照片、系統忙碌、登入過期），可以改、可以重送
 *   unsure   不確定有沒有送出（逾時、斷線、送到一半離開、問到一半登入過期）：內容鎖住，只能用原本的 client_id 再問
 *   sent     已送出（有單號）
 *   warn     已送出，但回應記的歸屬單位跟這次選的不一樣（要請他撤回重送）
 *   conflict 沒送出：這個 client_id 已經用不同內容送過（id＝原單號），或原單已撤回／作廢（was＝原單狀態）；要他選「換新 client_id 另送一張」或「放棄」
 * 送出前先把那一筆標成 unsure 並交給 onChange 存起來：頁面在等回應時被關掉，重開後就是「不確定」，不會當成沒送過。
 */
'use strict';

import { CATEGORY, checkExpenseAmount, toNum, resolveAdvCat, errText, GONE_STATUS, goneText } from './lib.js';

export const MAX_ENTRIES = 10;
export const UNSURE_TEXT = '不確定有沒有送出（連線逾時或中斷）';
/** echo＝回應記的歸屬單位代碼（沒回＝沒記到） */
export const warnText = (id, echo) => `單號 ${id} ${echo ? '記的歸屬單位跟這次選的不一樣' : '沒記到歸屬單位'}，請撤回重送`;
export const DUP_CODE = 'duplicate_mismatch';
export const conflictText = (id) => `未送出：這筆已用不同內容送過（原單 ${id || '單號見「我的單」'}）`;

const STATUSES = ['new', 'failed', 'unsure', 'sent', 'warn', 'conflict'];
// sent_files：送出那次的照片檔號，只給後端比對用（重新整理後照片挑選器是空的）；不拿來綁檔
// prev_id：按過「另送一張」的原單號（原照片已綁在那張單，這筆要重新附）
const FIELDS = ['client_id', 'status', 'id', 'msg', 'spend_date', 'category', 'category_note', 'amount', 'desc', 'cost_unit', 'sent_files', 'prev_id'];
/** 後端看過 client_id 之後才會回的錯誤碼：回這些＝這一筆確定沒有建單 */
const NOT_RECEIVED = ['bad_request', 'no_files', 'file_invalid', 'file_too_large', 'bad_amount', 'quota', 'not_inited'];
/** 代轉層擋下的 HTTP 狀態：請求沒進到後端 */
const REFUSED_STATUS = [400, 403, 404, 413, 429, 501];

/** 一筆新的內容。cost_unit：''＝自己單位 */
export function newEntry(clientId, v = {}) {
  return {
    client_id: clientId, status: 'new', id: '', msg: '',
    spend_date: v.spend_date || '', category: v.category || Object.keys(CATEGORY)[0], category_note: v.category_note || '',
    amount: v.amount === undefined || v.amount === null ? '' : v.amount, desc: v.desc || '', cost_unit: v.cost_unit || '', sent_files: [], prev_id: ''
  };
}

/** 單位請款的一筆（一次送多張，以及單張送出結果不明時留的快照） */
export function unitEntry(clientId, v = {}) {
  return Object.assign(newEntry(clientId, v), { pay_date: v.pay_date || '', vendor_name: v.vendor_name || '' });
}

export const isPending = (e) => e.status === 'new' || e.status === 'failed' || e.status === 'unsure';
export const isEditable = (e) => e.status === 'new' || e.status === 'failed';
export const pendingOf = (entries) => entries.filter(isPending);
/** 還沒了結的（含等他決定的衝突）：有任何一筆就要留草稿、不能當成全部完成 */
export const isOpen = (e) => isPending(e) || e.status === 'conflict';
export const openOf = (entries) => entries.filter(isOpen);
/** 衝突的那筆「以新內容另送一張」：換新 client_id，內容保留、回到可改。照片不能沿用（後端不收已綁在別張單的檔），畫面要清掉挑選器 */
export function renewEntry(e, clientId) {
  Object.assign(e, { prev_id: e.id, client_id: clientId, status: 'new', id: '', msg: '', sent_files: [] });
  delete e.was;
  return e;
}

/**
 * 一筆 → apvSubmit 的 body（欄位與單筆送單相同）。回 {body} 或 {error}。
 * opts: { fileCount, own（自己單位代碼）, withCost（畫面有沒有「費用歸屬單位」欄；沒有就不帶 cost_unit 這個鍵）, type（'unitpay'＝單位請款的那一筆） }
 * unsure 的那筆不再要求照片：重新整理後照片不在草稿裡，後端先比 client_id，收過就回原單。
 */
export function entryBody(e, opts = {}) {
  if (opts.type === 'unitpay') return unitBody(e, opts);
  if (!e.spend_date) return { error: '請選支出日' };
  if (!checkExpenseAmount(e.amount)) return { error: '金額要是 1 以上的整數元' };
  if (!String(e.desc || '').trim()) return { error: '請填說明' };
  if (e.status !== 'unsure' && !opts.fileCount) return { error: '個人代墊至少要附一張收據照片' };
  const cat = resolveAdvCat(e.category, e.category_note);
  if (cat.error) return { error: cat.error };
  const body = { ...cat, amount: toNum(e.amount), desc: String(e.desc).trim(), spend_date: e.spend_date };
  withCostUnit(body, e, opts);
  return { body };
}

function withCostUnit(body, e, opts) {
  if (opts.withCost) body.cost_unit = e.cost_unit || opts.own;
  else if (e.status === 'unsure' && e.cost_unit) body.cost_unit = e.cost_unit;   // 再問要問「當初送的那一份」，欄位現在沒顯示也照帶
}

function unitBody(e, opts) {
  // 費用日期：結果不明的那筆內容鎖住改不了，舊畫面存的快照沒有這項也要能再問
  if (e.status !== 'unsure' && !e.spend_date) return { error: '請選費用日期' };
  if (!e.pay_date) return { error: '請選希望付款日' };
  if (!checkExpenseAmount(e.amount)) return { error: '金額要是 1 以上的整數元' };
  const vendor = String(e.vendor_name || '').trim().replace(/\s+/g, ' ');
  if (!vendor) return { error: '請填廠商名稱' };
  if (!String(e.desc || '').trim()) return { error: '請填說明' };
  if (e.status !== 'unsure' && !opts.fileCount) return { error: '單位請款至少要附一張單據照片' };
  const cat = resolveAdvCat(e.category, e.category_note);
  if (cat.error) return { error: cat.error };
  const body = { ...cat, amount: toNum(e.amount), desc: String(e.desc).trim(), pay_date: e.pay_date, vendor_name: vendor };
  if (e.spend_date) body.spend_date = e.spend_date;   // 鍵的順序跟 views/submit.js 的 build() 一樣（內容指紋看順序）
  withCostUnit(body, e, opts);
  return { body };
}

/** 一筆的 apvSubmit 內容。沒有照片可帶（重新整理後再問）時，附上那次送的檔號給後端比對 */
export function payloadOf(e, body, files, type = 'advance') {
  const base = { client_id: e.client_id, type, body, files };
  return !files.length && e.sent_files && e.sent_files.length ? { ...base, sent_files: e.sent_files.slice() } : base;
}

/** 後端回應 → 'sent'｜'failed'｜'conflict'｜'auth'｜'unsure'｜'dryrun'。wasUnsure＝送這次之前就不確定：只有「確定沒收到」的錯誤才能改判 */
export function classify(res, wasUnsure) {
  if (res && res.ok) {
    if (res.dryrun || (res.data && res.data.dryRun)) return 'dryrun';
    return res.data && res.data.id ? 'sent' : 'unsure';
  }
  const code = res && res.error;
  const status = res && res.status;
  if (code === 'unauthorized' || status === 401) return 'auth';
  if (code === DUP_CODE) return 'conflict';
  if (res && (res.reason || (res.data && res.data.reason)) === 'unit_no_acct') return 'failed';   // 明確拒絕、沒有留單：結果不明的那筆也解鎖、可改選單位
  if (NOT_RECEIVED.indexOf(code) !== -1) return 'failed';
  if (code === 'busy' || code === 'forbidden' || REFUSED_STATUS.indexOf(status) !== -1) return wasUnsure ? 'unsure' : 'failed';
  return 'unsure';
}

/**
 * 依序一張一張送（不並行）。直接改 entries 裡的物件。
 * opts: {
 *   send(entry) → Promise<後端回應>（丟例外＝斷線）
 *   chosenOf(entry) → 這次送的「別的單位」代碼；沒有＝''
 *   costWrong(entry, res) → 選填（單位請款）：回應記的歸屬單位跟這次送的不同就回 {echo}，相同回 null；有給就不用 chosenOf／echoOf
 *   echoOf(code) → 回應的歸屬單位換成跟 chosenOf 同一套說法（自己單位＝''；調職調進原單歸屬單位後再問會用到）
 *   filesOf(entry) → 這次帶的照片檔號（記進草稿的 sent_files；空的就保留上次記的）
 *   onChange(entry)：狀態一變就呼叫（畫面與草稿在這裡更新）
 *   isAlive() → 送單畫面還在不在；不在就送完手上這張、不再往下送
 * }
 * 回 {stop}：''＝整輪跑完；'warn'／'unsure'／'auth'／'dryrun'／'left'＝停在哪個原因
 */
export async function runBatch(entries, opts) {
  const alive = opts.isAlive || (() => true);
  const changed = opts.onChange || (() => {});
  const once = async (e) => { try { return await opts.send(e); } catch (err) { return { ok: false, error: (err && err.message) || '網路連線失敗' }; } };
  for (const e of entries.filter(isPending)) {
    if (!alive()) return { stop: 'left' };
    const before = { status: e.status, msg: e.msg };
    let wasUnsure = e.status === 'unsure';   // 這一輪只要出現過不確定就維持，直到拿到證明沒建單的回應
    const ids = opts.filesOf ? opts.filesOf(e) : [];
    if (ids && ids.length) e.sent_files = ids.slice();   // 要在存草稿之前
    e.status = 'unsure';
    e.msg = '';
    e.sending = true;
    changed(e);
    let res = await once(e);
    let kind = classify(res, wasUnsure);
    if (kind === 'unsure' && alive()) {   // 用同一個 client_id 自動再問一次
      wasUnsure = true;
      res = await once(e);
      kind = classify(res, true);
    }
    e.sending = false;
    let stop = '';
    if (kind === 'sent' && GONE_STATUS.indexOf(res.data.status) !== -1) {   // 原單已撤回／作廢：回的是那張舊單，沒有任何單在跑
      e.status = 'conflict';
      e.id = res.data.id;
      e.was = res.data.status;
      e.msg = goneText(e.id, e.was);
    } else if (kind === 'sent') {
      const want = opts.chosenOf ? opts.chosenOf(e) : '';
      const echo = res.data.cost_unit || '';
      e.id = res.data.id;
      const wrong = opts.costWrong ? opts.costWrong(e, res) : (opts.echoOf ? opts.echoOf(echo) : echo) !== want ? { echo } : null;
      if (wrong) { e.status = 'warn'; e.msg = warnText(e.id, wrong.echo); stop = 'warn'; }
      else { e.status = 'sent'; e.msg = ''; }
    } else if (kind === 'conflict') {
      e.status = 'conflict';
      e.id = (res.data && res.data.id) || '';
      e.msg = conflictText(e.id);
      if (res.data && res.data.status) e.was = res.data.status;   // 單位請款才會帶原單狀態
    } else if (kind === 'failed') {
      e.status = 'failed';
      e.msg = errText(res);
    } else if (kind === 'auth') {
      e.status = wasUnsure ? 'unsure' : 'failed';
      e.msg = wasUnsure ? UNSURE_TEXT : errText({ error: 'unauthorized' });
      stop = 'auth';
    } else if (kind === 'dryrun') {
      e.status = before.status;
      e.msg = before.msg;
      stop = 'dryrun';
    } else {
      e.status = 'unsure';
      e.msg = UNSURE_TEXT;
      stop = 'unsure';
    }
    changed(e);
    if (stop) return { stop };
  }
  return { stop: '' };
}

// ── 草稿 ────────────────────────────────────────────────
// 跟單筆的草稿放同一個位置，形狀是 {batch:[每筆]}（不含照片檔號：未綁定 24 小時會被清）
const UNIT_FIELDS = ['pay_date', 'vendor_name', 'was'];   // 有值才帶：單位請款的欄位、原單狀態
const clean = (e) => UNIT_FIELDS.reduce((o, k) => { if (e[k] !== undefined) o[k] = e[k]; return o; },
  FIELDS.reduce((o, k) => { o[k] = e[k] === undefined ? '' : e[k]; return o; }, {}));

export const draftOf = (entries) => ({ batch: entries.map(clean) });

/** 草稿 → 每筆；不是多張草稿回 null */
export function fromDraft(d) {
  if (!d || !Array.isArray(d.batch)) return null;
  const list = d.batch.filter((e) => e && typeof e.client_id === 'string' && e.client_id).slice(0, MAX_ENTRIES)
    .map((e) => ({ ...clean(e), status: STATUSES.indexOf(e.status) === -1 ? 'unsure' : e.status }));
  return list.length ? list : null;
}

/** 畫面已經離開、舊的那一輪才拿到結果：只改草稿裡那一筆（照 client_id），其他筆不動。回新草稿；null＝沒有要留的了 */
export function patchDraft(d, entry) {
  const list = fromDraft(d);
  if (!list) return null;
  const next = list.map((e) => (e.client_id === entry.client_id ? clean(entry) : e));
  return next.some(isOpen) ? { batch: next } : null;
}
