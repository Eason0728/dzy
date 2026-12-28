/**
 * modules/approvals/adv-batch.js — 個人代墊「一次送多張」的純邏輯（docs/approvals/adv-cost-unit.md 第 7 節）
 * 不碰 DOM、不碰網路：逐張呼叫傳進來的 send()，每筆有自己的 client_id（後端同一人＋同一個 client_id 回原單，重送不會多一張）。
 *
 * 每筆的狀態：
 *   new    還沒送
 *   failed 確定沒送出（欄位、範圍、照片、系統忙碌、登入過期），可以改、可以重送
 *   unsure 不確定有沒有送出（逾時、斷線、送到一半離開）：內容鎖住，只能用原本的 client_id 再問
 *   sent   已送出（有單號）
 *   warn   已送出，但回應沒記到選的歸屬單位（要請他撤回重送）
 * 送出前先把那一筆標成 unsure 並交給 onChange 存起來：頁面在等回應時被關掉，重開後就是「不確定」，不會當成沒送過。
 */
'use strict';

import { CATEGORY, checkExpenseAmount, toNum, resolveAdvCat, errText } from './lib.js';

export const MAX_ENTRIES = 10;
export const UNSURE_TEXT = '不確定有沒有送出（連線逾時或中斷）';
export const warnText = (id) => `單號 ${id} 沒記到歸屬單位，請撤回重送`;

const STATUSES = ['new', 'failed', 'unsure', 'sent', 'warn'];
const FIELDS = ['client_id', 'status', 'id', 'msg', 'spend_date', 'category', 'category_note', 'amount', 'desc', 'cost_unit'];
/** 後端看過 client_id 之後才會回的錯誤碼：回這些＝這一筆確定沒有建單 */
const NOT_RECEIVED = ['bad_request', 'no_files', 'file_invalid', 'file_too_large', 'bad_amount', 'quota', 'not_inited'];
/** 代轉層擋下的 HTTP 狀態：請求沒進到後端 */
const REFUSED_STATUS = [400, 403, 404, 413, 429, 501];

/** 一筆新的內容。cost_unit：''＝自己單位 */
export function newEntry(clientId, v = {}) {
  return {
    client_id: clientId, status: 'new', id: '', msg: '',
    spend_date: v.spend_date || '', category: v.category || Object.keys(CATEGORY)[0], category_note: v.category_note || '',
    amount: v.amount === undefined || v.amount === null ? '' : v.amount, desc: v.desc || '', cost_unit: v.cost_unit || ''
  };
}

export const isPending = (e) => e.status === 'new' || e.status === 'failed' || e.status === 'unsure';
export const isEditable = (e) => e.status === 'new' || e.status === 'failed';
export const pendingOf = (entries) => entries.filter(isPending);

/**
 * 一筆 → apvSubmit 的 body（欄位與單筆送單相同）。回 {body} 或 {error}。
 * opts: { fileCount, own（自己單位代碼）, withCost（畫面有沒有「費用歸屬單位」欄；沒有就不帶 cost_unit 這個鍵） }
 * unsure 的那筆不再要求照片：重新整理後照片不在草稿裡，後端先比 client_id，收過就回原單。
 */
export function entryBody(e, opts = {}) {
  if (!e.spend_date) return { error: '請選支出日' };
  if (!checkExpenseAmount(e.amount)) return { error: '金額要是 1 以上的整數元' };
  if (!String(e.desc || '').trim()) return { error: '請填說明' };
  if (e.status !== 'unsure' && !opts.fileCount) return { error: '個人代墊至少要附一張收據照片' };
  const cat = resolveAdvCat(e.category, e.category_note);
  if (cat.error) return { error: cat.error };
  const body = { ...cat, amount: toNum(e.amount), desc: String(e.desc).trim(), spend_date: e.spend_date };
  if (opts.withCost) body.cost_unit = e.cost_unit || opts.own;
  return { body };
}

/** 後端回應 → 'sent'｜'failed'｜'auth'｜'unsure'｜'dryrun'。wasUnsure＝送這次之前就不確定：只有「確定沒收到」的錯誤才能改判 */
export function classify(res, wasUnsure) {
  if (res && res.ok) {
    if (res.dryrun || (res.data && res.data.dryRun)) return 'dryrun';
    return res.data && res.data.id ? 'sent' : 'unsure';
  }
  const code = res && res.error;
  const status = res && res.status;
  if (code === 'unauthorized' || status === 401) return 'auth';
  if (NOT_RECEIVED.indexOf(code) !== -1) return 'failed';
  if (code === 'busy' || code === 'forbidden' || REFUSED_STATUS.indexOf(status) !== -1) return wasUnsure ? 'unsure' : 'failed';
  return 'unsure';
}

/**
 * 依序一張一張送（不並行）。直接改 entries 裡的物件。
 * opts: {
 *   send(entry) → Promise<後端回應>（丟例外＝斷線）
 *   chosenOf(entry) → 這次送的「別的單位」代碼；沒有＝''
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
    const wasUnsure = e.status === 'unsure';
    e.status = 'unsure';
    e.msg = '';
    e.sending = true;
    changed(e);
    let res = await once(e);
    let kind = classify(res, wasUnsure);
    if (kind === 'unsure' && alive()) {   // 用同一個 client_id 自動再問一次
      res = await once(e);
      kind = classify(res, true);
    }
    e.sending = false;
    let stop = '';
    if (kind === 'sent') {
      const want = opts.chosenOf ? opts.chosenOf(e) : '';
      e.id = res.data.id;
      if (want && res.data.cost_unit !== want) { e.status = 'warn'; e.msg = warnText(e.id); stop = 'warn'; }
      else { e.status = 'sent'; e.msg = ''; }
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
const clean = (e) => FIELDS.reduce((o, k) => { o[k] = e[k] === undefined ? '' : e[k]; return o; }, {});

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
  return next.some(isPending) ? { batch: next } : null;
}
