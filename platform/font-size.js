/**
 * platform/font-size.js — 字體大小設定（2026-12-04 Eason「字體大小設定」；docs/font-size/progress.md）
 *
 * 代號 fz＝1 標準／2 大／3 特大 → CSS 倍率 --fz＝1／1.15／1.3（tokens.css `:root[data-fz]`）。
 * 管理系統所有寫死的字級都是「原本 px × var(--fz)」，標準段（--fz:1）算出來跟改之前一模一樣。
 *
 * 存放：帳號（後端 user_prefs 的 font_size，Prefs.gs）＋本機 localStorage 快取。
 *   dzy.fz              這台最後一次用的值：開頁（連登入頁）先套它，不閃一下標準再變大（index.html 開頭行內程式同一套驗證）。
 *   dzy.u.<id>.fz       每個帳號各自的快取：共用電腦換人登入，各看各的（沒有＝標準，不拿上一個人的）。
 *   dzy.u.<id>.fz_dirty 上次沒存進帳號（連不上）：下次進來以本機為準、重新存一次，不被後端舊值蓋掉。
 * 非法值一律當 1。列印固定 1（tokens.css @media print）。
 *
 * 嵌入的子系統（營運系統等，不同網域讀不到這裡的設定）：開網址時帶 fz=<1|2|3>（fzParam，跟 ui=new 同一處 uiParam），
 * 已開著的（含切走保留 30 分鐘的）切換時收到 {type:'dzy-fz', fz}（fzMessage；各嵌入模組用 onFzChange 訂閱後 postMessage，驗過來源才送）。
 *
 * 純資料層＋一個 DOM 屬性（<html data-fz>）：node 測試可直接 import。
 */
'use strict';

export const FZ_CODES = [1, 2, 3];
export const FZ_SCALE = { 1: 1, 2: 1.15, 3: 1.3 };
export const FZ_NAMES = { 1: '標準', 2: '大', 3: '特大' };
export const FZ_KEY = 'dzy.fz';
const USER_KEY = (uid) => `dzy.u.${uid}.fz`;
const DIRTY_KEY = (uid) => `dzy.u.${uid}.fz_dirty`;

/** 清洗：只收 1／2／3（數字或字串 '1'／'2'／'3'）；其他（含 null、1.15、'big'）一律當 1 */
export function cleanFz(v) {
  if (v === 1 || v === 2 || v === 3) return v;
  if (v === '1' || v === '2' || v === '3') return Number(v);
  return 1;
}

function rootEl() {
  try { return typeof document !== 'undefined' && document && document.documentElement ? document.documentElement : null; } catch (e) { return null; }
}

function localStore() {
  try { return typeof window !== 'undefined' && window && window.localStorage ? window.localStorage : null; } catch (e) { return null; }
}

function readKey(storage, key) {
  if (!storage) return null;
  try { const v = storage.getItem(key); return v === null || v === undefined ? null : v; } catch (e) { return null; }
}

function writeKey(storage, key, val) {
  if (!storage) return;
  try { storage.setItem(key, String(val)); } catch (e) { /* 私密視窗寫不進去就算了，帳號裡還有 */ }
}

function removeKey(storage, key) {
  if (!storage) return;
  try { storage.removeItem(key); } catch (e) { /* 同上 */ }
}

let cur = 1;
let curUid = '';
let dryRun = false;
const listeners = new Set();

// 載入時以 <html data-fz>（index.html 開頭行內程式已先套）為準，沒有就看 dzy.fz
{
  const root = rootEl();
  const attr = root && typeof root.getAttribute === 'function' ? root.getAttribute('data-fz') : null;
  cur = attr !== null && attr !== undefined ? cleanFz(attr) : cleanFz(readKey(localStore(), FZ_KEY));
}

export function getFz() { return cur; }
export function getScale() { return FZ_SCALE[cur]; }

/** 嵌入頁網址要加的參數（接在 ui=new 後面；永遠帶，標準也帶 fz=1） */
export function fzParam() { return `&fz=${cur}`; }

/** 通知嵌入頁用的訊息（約定：{type:'dzy-fz', fz}） */
export function fzMessage(fz) { return { type: 'dzy-fz', fz: cleanFz(fz === undefined ? cur : fz) }; }

/** 訂閱字體大小變化；回傳取消訂閱。callback(fz) */
export function onFzChange(cb) {
  if (typeof cb !== 'function') return () => {};
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

/** 把值套到畫面（<html data-fz>）並通知訂閱者；回 true＝跟原本不同。不寫任何儲存 */
export function setFz(v) {
  const next = cleanFz(v);
  const root = rootEl();
  if (root && typeof root.setAttribute === 'function') root.setAttribute('data-fz', String(next));
  if (next === cur) return false;
  cur = next;
  for (const cb of [...listeners]) {
    try { cb(next); } catch (e) { /* 一個訂閱者壞了不影響其他人 */ }
  }
  return true;
}

/** 試跑模式：畫面照換、但不寫本機快取也不存後端 */
export function setDryRun(on) { dryRun = !!on; }

/** 登入（或還原登入）時：換成這個帳號自己的本機快取（沒有＝標準，不沿用上一個人的）；回目前值 */
export function loadFor(uid) {
  curUid = uid ? String(uid) : '';
  const st = localStore();
  const mine = curUid ? readKey(st, USER_KEY(curUid)) : null;
  setFz(mine === null ? 1 : mine);
  if (curUid && !dryRun) writeKey(st, FZ_KEY, cur);
  return cur;
}

/** 登出：只放掉帳號歸屬；畫面與 dzy.fz 留著（登入頁用這台上次的值） */
export function leave() { curUid = ''; }

export function isDirty() {
  return !!curUid && readKey(localStore(), DIRTY_KEY(curUid)) === '1';
}

/** 使用者按了一個大小：立刻套用；非試跑模式把本機快取記下來。回 true＝值有變 */
export function choose(v) {
  const changed = setFz(v);
  if (!dryRun) {
    const st = localStore();
    writeKey(st, FZ_KEY, cur);
    if (curUid) writeKey(st, USER_KEY(curUid), cur);
  }
  return changed;
}

/** 後端回來的值（myPrefsGet／myPrefsSave 的 font_size，沒設過是 null）：
 *  以後端為準；但上次沒存成功（dirty）時以本機為準。回 'dirty'＝要重存、'changed'＝畫面換了、'same'＝沒變 */
export function applyServer(serverVal) {
  if (isDirty()) return 'dirty';
  const changed = setFz(serverVal === null || serverVal === undefined ? 1 : serverVal);
  const st = localStore();
  if (!dryRun) {
    writeKey(st, FZ_KEY, cur);
    if (curUid) writeKey(st, USER_KEY(curUid), cur);
  }
  return changed ? 'changed' : 'same';
}

export function markSaved() { if (curUid) removeKey(localStore(), DIRTY_KEY(curUid)); }
export function markDirty() { if (curUid) writeKey(localStore(), DIRTY_KEY(curUid), '1'); }

/**
 * 嵌入模組用：把這個 iframe 跟字體大小綁在一起（切換時送 {type:'dzy-fz', fz}；含切走保留中的）。
 * - targetOrigin 一律用嵌入頁自己的網域（送不到別人手上）；iframe 還沒載好、contentWindow 不在就略過。
 * - 載入期間使用者剛好換了大小（網址上帶的是舊值）：載入完成時補送一次。
 * 回傳取消綁定（模組卸載時呼叫）。必須在設 frame.src「之前」呼叫（用呼叫當下的值當網址上的值）。
 */
export function bindFrameFz(frame, origin) {
  const usedInUrl = cur;
  const post = (fz) => {
    try {
      if (frame && frame.contentWindow && typeof frame.contentWindow.postMessage === 'function') frame.contentWindow.postMessage(fzMessage(fz), origin);
    } catch (e) { /* iframe 已不在 */ }
  };
  const off = onFzChange(post);
  const onLoad = () => { if (cur !== usedInUrl) post(cur); };
  if (frame && typeof frame.addEventListener === 'function') frame.addEventListener('load', onLoad);
  return () => {
    off();
    if (frame && typeof frame.removeEventListener === 'function') frame.removeEventListener('load', onLoad);
  };
}
