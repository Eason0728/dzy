/**
 * modules/approvals/travel-net.js — 差旅餐費送單頁連 mini Node 路由的兩個呼叫（契約：docs/approvals/travel-spec.md 第 9 節）
 *   apv-trips  {token, from, to}                     → {ok, data:{days:[{date, state, rows}], fresh_at}}
 *   apv-geo    {token, from:{text}|{lm}, to:{...}}   → {ok, data:{geo_id, status, km10?, from_label, to_label}}
 * 走法同 photo.js：不經 ctx.api（那是 JSON action 通道），直接 POST <平台主機>/platform/svc/<名稱>，token 跟平台拿。
 * 試跑模式（?dryrun=1）：這兩個路由會寫查詢紀錄與快取，一律不送，回 {ok:false, error:'dryrun'}。
 */
'use strict';

import { svcUrl } from './photo.js';
import { getToken } from '../../platform/auth.js';

function readToken() { try { return getToken() || ''; } catch (e) { return ''; } }
function dryRun() {
  try { return typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('dryrun') === '1'; } catch (e) { return false; }
}

async function post(name, payload, fetchFn, ms) {
  if (dryRun()) return { ok: false, error: 'dryrun' };
  const url = svcUrl(name);
  if (!url) return { ok: false, error: 'network' };
  const f = fetchFn || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
  if (!f) return { ok: false, error: 'network' };
  let ctrl = null;
  let timer = null;
  try {
    if (typeof AbortController === 'function') { ctrl = new AbortController(); timer = setTimeout(() => ctrl.abort(), ms || 30000); }
    const res = await f(url, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ token: readToken(), ...payload }), signal: ctrl ? ctrl.signal : undefined });
    const json = await res.json();
    if (json && json.ok === true && json.data) return { ok: true, data: json.data };
    return { ok: false, error: (json && json.error) || 'network', data: json && json.data };
  } catch (e) {
    return { ok: false, error: 'network' };
  } finally { if (timer) clearTimeout(timer); }
}

/** 查這段日期（含頭尾）每天的出差單；from／to 都是 YYYY-MM-DD */
export function fetchTrips(from, to, fetchFn) { return post('apv-trips', { from, to }, fetchFn, 20000); }
/** 查距離。from／to 是 {text} 或 {lm}（地標代號）。後端一次查詢最多 20 秒，這裡多給一點 */
export function fetchGeo(from, to, fetchFn) { return post('apv-geo', { from, to }, fetchFn, 30000); }

export function netErrText(res) {
  const code = res && res.error;
  const msg = res && res.data && res.data.message;
  if (code === 'dryrun') return '試跑模式不查詢';
  if (code === 'network') return '連不上系統，請檢查網路後再試一次';
  if (code === 'unauthorized') return '登入已過期，請重新登入';
  if (code === 'forbidden') return msg || '你沒有權限做這件事（要用 DZY 開頭的同仁帳號）';
  if (code === 'busy' || code === 'rate_limited') return '系統忙碌，請稍後再試';
  return msg || (typeof code === 'string' && code ? code : '查詢失敗，請稍後再試');
}
