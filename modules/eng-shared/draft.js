/**
 * modules/eng-shared/draft.js — 表單草稿：打到一半的字，按返回、切到別頁、重新整理再回來都還在。
 *
 * 選 sessionStorage（不選模組記憶體）的理由：
 *   1. 模組記憶體在「離開模組」時會跟著卸載、重新整理也會清掉；手機瀏覽器背景放一陣子也常會把頁面重新載入，
 *      現場拍照填單很容易被切去相機或通訊軟體，回來字就不見。sessionStorage 在同一個分頁裡這些情況都還在。
 *   2. 關掉分頁就清掉：草稿裡可能有加盟主的資料，不該留在共用手機上很久（不選 localStorage 的理由）。
 * 存不進去（隱私模式、滿了）就退回記憶體，至少同一次使用不會掉。
 * 什麼時候清：存檔成功、或使用者按「放棄，不存了」。除此之外一律保留。
 */
'use strict';

const PREFIX = 'eng.draft:';
const mem = new Map();

function store() { try { return window.sessionStorage; } catch (_) { return null; } }

/** 讀草稿：{ values, uploads, at } 或 null */
export function load(key) {
  const s = store();
  let raw = null;
  if (s) { try { raw = s.getItem(PREFIX + key); } catch (_) { raw = null; } }
  if (raw == null) raw = mem.get(key) || null;
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (_) { return null; }
}

/** 存草稿（每次輸入都存）。沒有任何內容就當沒有草稿 */
export function save(key, draft) {
  const raw = JSON.stringify(Object.assign({ at: Date.now() }, draft));
  mem.set(key, raw);
  const s = store();
  if (s) { try { s.setItem(PREFIX + key, raw); } catch (_) { /* 滿了：記憶體那份還在 */ } }
}

/** 清掉草稿（存檔成功、使用者放棄）；一起清掉這張表單的編號與 req_id */
export function clear(key) {
  mem.delete(key);
  mem.delete('meta:' + key);
  const s = store();
  if (s) { try { s.removeItem(PREFIX + key); s.removeItem(META + key); } catch (_) { /* 沒關係 */ } }
}

const META = 'eng.meta:';
/**
 * 這張表單送出時用的編號與 req_id（新增類的前端編號、修改類的 req_id）。
 * 跟著草稿存：斷線後重按、重新整理再按，用的是同一個編號，後端才認得「這是同一筆」，不會變兩筆。
 */
export function meta(key) {
  const s = store();
  let raw = null;
  if (s) { try { raw = s.getItem(META + key); } catch (_) { raw = null; } }
  if (raw == null) raw = mem.get('meta:' + key) || null;
  try { return raw ? JSON.parse(raw) : {}; } catch (_) { return {}; }
}
export function saveMeta(key, obj) {
  const raw = JSON.stringify(obj || {});
  mem.set('meta:' + key, raw);
  const s = store();
  if (s) { try { s.setItem(META + key, raw); } catch (_) { /* 滿了：記憶體那份還在 */ } }
}

/** 草稿裡有沒有東西（有填任何字、選任何項目、或有上傳的檔案） */
export function hasContent(draft) {
  if (!draft) return false;
  const v = draft.values || {};
  const filled = Object.keys(v).some((k) => (Array.isArray(v[k]) ? v[k].length : String(v[k] == null ? '' : v[k]).length) > 0);
  return filled || ((draft.uploads || {}).items || []).length > 0 || Object.values(draft.uploads || {}).some((x) => Array.isArray(x) && x.length);
}
