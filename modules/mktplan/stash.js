/**
 * modules/mktplan/stash.js — 沒存的草稿暫存（sessionStorage）的「唯一關卡」
 *
 * 為什麼有暫存：平台對 keepAlive 模組只是切走時藏起來，保留時間（30 分鐘）到了、或登出，才呼叫模組的 unmount；
 * 那時文字框裡沒存的字會消失。unmount 時把草稿放進這裡，下次打開同一份計畫再還給使用者。
 *
 * 不變式（test/mktplan-front.test.mjs 逐條鎖住）：
 *  ① 草稿只會被「同一位使用者、同一份計畫、未過期、格式完整」的人取回（格式＝u、plan、k、ver、text、at 型別都對，
 *     k 是標準格式的合法格子位置、ver 是非負整數）。任何一筆不符，在讀的當下就從儲存區刪掉（內容可能是還沒公布的計畫）。
 *  ② 儲存格式是「依 plan_id 區分的集合」：寫一份計畫的草稿，絕不動同一人其他計畫的草稿；取回時只移除那一份。
 *  ③ 取回後一定看得到、存得了：這是 plan.js 的事（還原前清搜尋、手機切到那個月），不在這裡。
 *  ④ 整個模組只有這個檔案碰 sessionStorage 與 STASH_KEY；其他檔案不可以直接讀寫（單元測試掃原始碼）。
 *  ⑤ 寫入失敗（瀏覽器拒絕、容量滿、被禁用）一律吞掉、回 false，不丟例外——否則 unmount 會壞掉。
 *     這是已知殘餘風險：這種情況下草稿就是找不回。
 *  登出時不清（同一人登出再登入要找得回）；換人的清理發生在下一位使用者進入年度計畫時。
 */
'use strict';

import { keyOf } from './lib.js';

export const STASH_KEY = 'dzy.mktplan.draft';
export const STASH_TTL_MS = 12 * 60 * 60 * 1000;
const FUTURE_SLACK_MS = 60 * 1000;
const KINDS = ['theme', 'event', 'exec', 'collab', 'note'];

function store(storage) {
  if (storage) return storage;
  try { return typeof sessionStorage !== 'undefined' ? sessionStorage : null; } catch (e) { return null; }
}

/** 格子位置必須是 keyOf() 產生的標準格式（月 1–12 整數、theme 的週是 0、其他 1–4） */
export function validCellKey(k) {
  if (typeof k !== 'string') return false;
  const m = /^(\d{1,2})\|([a-z]+)\|(\d)$/.exec(k);
  if (!m) return false;
  const month = Number(m[1]);
  const kind = m[2];
  const week = Number(m[3]);
  if (!KINDS.includes(kind) || month < 1 || month > 12) return false;
  if (kind === 'theme' ? week !== 0 : (week < 1 || week > 4)) return false;
  return keyOf(month, kind, week) === k;
}

/** 一筆草稿是否完整、屬於這個人、沒過期 */
export function validEntry(e, key, uid, now) {
  if (!e || typeof e !== 'object' || Array.isArray(e)) return false;
  if (!uid || typeof e.u !== 'string' || e.u !== uid) return false;
  if (typeof e.plan !== 'string' || !e.plan || e.plan !== key) return false;
  if (!validCellKey(e.k)) return false;
  if (typeof e.ver !== 'number' || !Number.isInteger(e.ver) || e.ver < 0) return false;
  if (typeof e.text !== 'string') return false;
  if (typeof e.at !== 'number' || !Number.isFinite(e.at)) return false;
  if (!(now - e.at < STASH_TTL_MS) || e.at - now > FUTURE_SLACK_MS) return false;
  return true;
}

/** 讀整個儲存區，逐筆檢查；不合格的當場刪掉（寫回只剩合格的；一筆都不剩就整個鍵拿掉）。回傳 { plan_id: 草稿 } */
function load(storage, uid, now) {
  const ss = store(storage);
  if (!ss) return {};
  let raw = null;
  try { raw = ss.getItem(STASH_KEY); } catch (e) { return {}; }
  if (raw === null || raw === undefined) return {};
  let parsed = null;
  try { parsed = JSON.parse(raw); } catch (e) { parsed = null; }
  const keep = Object.create(null);
  let dropped = false;
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    Object.keys(parsed).forEach((key) => {
      const e = parsed[key];
      if (validEntry(e, key, uid, now)) keep[key] = { u: e.u, plan: e.plan, k: e.k, ver: e.ver, text: e.text, at: e.at };
      else dropped = true;
    });
  } else {
    dropped = true;
  }
  if (dropped) save(ss, keep);
  return keep;
}

function save(ss, entries) {
  try {
    if (Object.keys(entries).length) ss.setItem(STASH_KEY, JSON.stringify(entries));
    else ss.removeItem(STASH_KEY);
    return true;
  } catch (e) {
    return false;   // ⑤ 瀏覽器拒絕、容量滿：算了
  }
}

/** 進模組時呼叫：清掉不是這個人的、過期的、格式壞的 */
export function purgeStash(uid, storage, now) {
  load(storage, uid, now === undefined ? Date.now() : now);
}

/** 暫放一份計畫的草稿（只動這一份）。成功回 true，失敗回 false、不丟例外 */
export function putDraft(uid, draft, storage, now) {
  try {
    const t = now === undefined ? Date.now() : now;
    const ss = store(storage);
    if (!ss || !uid) return false;
    const entries = load(ss, uid, t);
    const e = { u: String(uid), plan: String(draft.plan), k: draft.k, ver: draft.ver, text: draft.text, at: t };
    if (!validEntry(e, e.plan, uid, t)) return false;
    entries[e.plan] = e;
    return save(ss, entries);
  } catch (e) {
    return false;
  }
}

/** 取回這個人、這份計畫的草稿；只把這一份從儲存區移除，其他計畫的原封不動 */
export function takeDraft(uid, planId, storage, now) {
  try {
    const t = now === undefined ? Date.now() : now;
    const ss = store(storage);
    if (!ss) return null;
    const entries = load(ss, uid, t);
    const e = entries[planId];
    if (!e) return null;
    delete entries[planId];
    save(ss, entries);
    return e;
  } catch (e) {
    return null;
  }
}
