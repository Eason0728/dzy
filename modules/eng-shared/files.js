/**
 * modules/eng-shared/files.js — 檔案上傳與讀回（工程檔案庫 svc 協議，見 spec H 節）。
 *
 * 上傳 POST <平台主機>/platform/svc/eng-file-put（body 都帶 token）：
 *   照片：先壓成 JPEG ≤180KB，op=one 一段送完。
 *   PDF／大圖：op=begin（kind、mime、size、sha256、name）→ part×N（n 從 0 起，每段 184,320 bytes）→ end；
 *   節流每分鐘最多 80 段（影片放慢到 40 段，見 VIDEO_PUT_PER_MIN）、遇 429 退避後重送「那一段」、end 回 parts_missing 就只補缺的段；
 *   同一個檔失敗後重傳（session 保留）只送還沒送到的段，不從頭來。
 * 讀回 POST …/svc/eng-file-get {token,id,part}：每段 1MiB，組成 Blob（多段每段隔 1 秒、429 退避重試、可中止）；離開頁面要 revokeAll()。
 *   影片（報修建單才收，kind 'media'）：mp4／mov、≤20MB，原檔照傳（不壓縮、不轉檔），一律分段（20MB＝114 段）。
 * 試跑模式（?dryrun=1）：上傳是寫入，不送，回假檔號（同 approvals 的照片上傳）。
 * 全部對使用者講白話；token、網址、fetch 都可換（單元測試用 __set）。
 */
'use strict';

import { BACKENDS } from '../../platform/config.js';
import { routeUrl } from '../../platform/route.js';
import { getToken } from '../../platform/auth.js';
import { LIMITS } from './consts.js';

export const PART_BYTES = 184320;
export const PARTS_PER_MIN = 80;
/** 影片分段多（20MB＝116 個請求），整個管理系統的 /api 對同一個對外 IP 共用每分鐘 120 次，所以影片自己放慢到每分鐘 40 段，留空間給同辦公室的人 */
export const VIDEO_PUT_PER_MIN = 40;
/** 讀回分段（每段 1MiB）：每段之間至少隔這麼久＝每分鐘最多 60 段；單段的小檔不會等 */
export const READ_GAP_MS = 1000;
/** 前幾段不隔（5MB 以內的圖面、PDF 跟以前一樣快）；第 6 段起才每段隔 READ_GAP_MS */
export const READ_FREE_PARTS = 5;
/** 429 退避等多久（毫秒），一格＝重試一次：上傳 7 次（共 8 次嘗試）、讀回 4 次 */
const UP_WAITS = [1000, 2000, 4000, 8000, 16000, 16000, 16000];
const READ_WAITS = [2000, 4000, 8000, 16000];

const env = { fetch: null, token: null, url: null, sleep: null, now: null, dry: null, compress: null, sha: null };
/** 測試用：換掉 fetch／token／網址／睡覺／時鐘／試跑判斷／壓圖／sha256 */
export function __set(o) { Object.assign(env, o || {}); stamps.length = 0; urls.clear(); }
const sleep = (ms) => (env.sleep ? env.sleep(ms) : new Promise((r) => setTimeout(r, ms)));
const nowMs = () => (env.now ? env.now() : Date.now());

function svcUrl(name) {
  if (env.url) return env.url.replace('{name}', name);
  const u = routeUrl(BACKENDS.platform || '');
  return /\/api$/.test(u) ? u.replace(/\/api$/, '/svc/' + name) : '';
}
function token() { try { return env.token ? env.token() : (getToken() || ''); } catch (_) { return ''; } }
export function isDryRun() {
  if (env.dry !== null) return !!env.dry;
  try { return new URLSearchParams(window.location.search).get('dryrun') === '1'; } catch (_) { return false; }
}

/* ───────────────────────── 白話 ───────────────────────── */
const ERR = {
  file_invalid: '這個檔案格式不對或已經損壞，換一個檔再試',
  file_too_large: '這個檔案太大了',
  quota: '今天上傳的檔案已達上限，明天再傳，或請工程部主管處理',
  disk_full: '伺服器空間不足，請通知系統管理者',
  forbidden: '你的帳號不能上傳檔案',
  unauthorized: '登入過期了，請重新登入後再傳',
  upload_expired: '這個檔案放太久沒傳完，已經取消。請按「重傳這張」，會從頭開始傳。',
  busy: '系統忙碌中，等一下再按「重傳這張」',
  network: '網路不穩，沒傳上去。按「重傳這張」會接著傳，不用重來'
};
const errText = (c, video) => (video && VID_ERR[c]) || ERR[c] || '沒傳上去，請按「重傳這張」再試一次';
/** 影片專用的白話（其餘錯誤沿用上面那一份） */
const VID_ERR = {
  file_invalid: '這支影片格式不對（只收 mp4、mov）或已經損壞，換一支再試',
  file_too_large: '影片太大（上限 20MB），請剪短一點再傳'
};
export const sizeText = (n) => { const b = Number(n) || 0; return b >= 1048576 ? `${Math.round(b / 104857.6) / 10} MB` : `${Math.max(1, Math.round(b / 1024))} KB`; };

const extOf = (n) => { const m = /\.([A-Za-z0-9]+)$/.exec(String(n || '')); return m ? m[1].toLowerCase() : ''; };
/** 報修影片：mp4、mov 兩種，單檔 20MB（與後端 EngFiles.gs、mini eng-files.js 一致）；不壓縮、不轉檔 */
export const VIDEO_MAX = 20971520;
const VIDEO_EXTS = ['mp4', 'mov'];
const VIDEO_MIME_OF = { mp4: 'video/mp4', mov: 'video/quicktime' };
const OTHER_VIDEO_EXTS = ['m4v', '3gp', '3g2', 'avi', 'mkv', 'webm', 'wmv', 'mpg', 'mpeg', 'flv', 'ogv'];
/** 影片的 {ext, mime}：以副檔名為準（mini 要求檔名副檔名與 mime 一致）；沒有副檔名時看 file.type。不是 mp4／mov 回 null */
export function videoInfo(f) {
  const t = String((f && f.type) || '').toLowerCase(); const e = extOf(f && f.name);
  if (VIDEO_EXTS.indexOf(e) !== -1) return { ext: e, mime: VIDEO_MIME_OF[e] };
  if (!e) { if (t === 'video/mp4') return { ext: 'mp4', mime: 'video/mp4' }; if (t === 'video/quicktime') return { ext: 'mov', mime: 'video/quicktime' }; }
  return null;
}
export function kindOfFile(f) {
  const t = String(f.type || '').toLowerCase(); const e = extOf(f.name);
  if (t === 'application/pdf' || e === 'pdf') return 'pdf';
  if (t.indexOf('image/') === 0 || ['jpg', 'jpeg', 'png', 'heic', 'heif', 'webp'].indexOf(e) !== -1) return 'image';
  if (t.indexOf('video/') === 0 || VIDEO_EXTS.indexOf(e) !== -1 || OTHER_VIDEO_EXTS.indexOf(e) !== -1) return 'video';
  return '';
}

/**
 * 上傳前先擋：不收的格式、太大的檔。kind：photo（只收照片）｜doc（照片或 PDF）｜media（照片或影片；只有報修建單用）。
 * 影片只在 media 收：mp4／mov、單檔 ≤20MB（limits.videoMax 可覆寫）。回 {ok:true,kind} 或 {ok:false,error}
 */
export function precheck(file, kind, limits) {
  const lim = Object.assign({}, LIMITS, limits || {});
  const k = kindOfFile(file || {});
  if (k === 'video') {
    if (kind !== 'media') return { ok: false, error: kind === 'photo' ? '這裡只收照片，影片請到報修單附上' : '這裡只收照片或 PDF，影片請到報修單附上' };
    if (!videoInfo(file)) return { ok: false, error: '影片只收 mp4 或 mov 格式，這支沒辦法上傳（手機錄影通常就是這兩種）' };
    const max = Number(lim.videoMax) > 0 ? Number(lim.videoMax) : VIDEO_MAX;
    if (!(Number(file.size) > 0)) return { ok: false, error: '這支影片是空的，換一支再傳' };
    if (Number(file.size) > max) return { ok: false, error: `影片太大（上限 ${Math.round(max / 1048576)}MB），請剪短一點再傳` };
    return { ok: true, kind: 'video' };
  }
  if (!k) return { ok: false, error: kind === 'media' ? '這個檔不是照片，也不是影片，沒辦法上傳' : '這個檔不是照片，也不是 PDF，沒辦法上傳' };
  if (k === 'pdf' && (kind === 'photo' || kind === 'media')) return { ok: false, error: kind === 'media' ? '這裡只收照片或影片，PDF 請到圖面或變更單上傳' : '這裡只收照片，PDF 請到圖面或變更單上傳' };
  if (k === 'pdf' && Number(file.size) > lim.docMax) return { ok: false, error: `這個檔 ${sizeText(file.size)}，最大只能 ${sizeText(lim.docMax)}` };
  if (k === 'image' && Number(file.size) > 60 * 1048576) return { ok: false, error: `這張照片 ${sizeText(file.size)}，太大了，請換一張` };
  return { ok: true, kind: k };
}

/* ───────────────────────── 壓圖、編碼 ───────────────────────── */
async function loadSource(file) {
  if (typeof createImageBitmap === 'function') {
    try { const b = await createImageBitmap(file); return { src: b, w: b.width, h: b.height }; } catch (_) { /* 退回 Image */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => { const im = new Image(); im.onload = () => resolve(im); im.onerror = () => reject(new Error('讀不到圖片')); im.src = url; });
    return { src: img, w: img.naturalWidth, h: img.naturalHeight };
  } finally { URL.revokeObjectURL(url); }
}
const QUALITY = [0.85, 0.72, 0.6, 0.5, 0.4];
/** 照片 → JPEG Blob，≤maxBytes；縮到底還太大回 null */
async function compressImage(file, maxBytes, maxEdge) {
  if (env.compress) return env.compress(file, maxBytes, maxEdge);
  const { src, w: sw, h: sh } = await loadSource(file);
  const long = Math.max(sw, sh);
  const s = long > maxEdge ? maxEdge / long : 1;
  let w = Math.max(1, Math.round(sw * s)); let h = Math.max(1, Math.round(sh * s));
  for (let round = 0; round < 5; round++) {
    for (const q of (round === 0 ? QUALITY : QUALITY.slice(1))) {
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      c.getContext('2d').drawImage(src, 0, 0, w, h);
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', q));
      if (blob && blob.size <= maxBytes) return blob;
    }
    w = Math.max(1, Math.round(w * 0.8)); h = Math.max(1, Math.round(h * 0.8));
  }
  return null;
}
const toBytes = async (blob) => new Uint8Array(await blob.arrayBuffer());
const toHex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
async function sha256(bytes) {
  if (env.sha) return env.sha(bytes);
  const sub = globalThis.crypto && globalThis.crypto.subtle;
  if (!sub) throw new Error('nosha');
  return toHex(await sub.digest('SHA-256', bytes));
}
function b64Of(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function bytesOfB64(b64) {
  const s = atob(b64); const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i += 1) out[i] = s.charCodeAt(i);
  return out;
}

/* ───────────────────────── 傳送 ───────────────────────── */
const stamps = [];
async function throttle(perMin) {
  const limit = perMin > 0 ? perMin : PARTS_PER_MIN;
  for (;;) {
    const t = nowMs();
    while (stamps.length && t - stamps[0] >= 60000) stamps.shift();
    if (stamps.length < limit) { stamps.push(t); return; }
    await sleep(Math.max(200, 60000 - (t - stamps[0]) + 50));
  }
}
const urls = new Map();
async function post(name, body) {
  const f = env.fetch || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
  const url = svcUrl(name);
  if (!f || !url) return { ok: false, error: 'network' };
  try {
    const res = await f(url, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(Object.assign({ token: token() }, body)) });
    if (res.status === 429) return { ok: false, error: 'rate', status: 429 };
    let j = null;
    try { j = await res.json(); } catch (_) { j = null; }
    if (!j) return { ok: false, error: 'network' };
    if (j.ok === true) return { ok: true, data: j.data || {} };
    return Object.assign({ ok: false, error: j.error || 'network' }, j.missing ? { missing: j.missing } : {}, j.data && j.data.missing ? { missing: j.data.missing } : {});
  } catch (_) { return { ok: false, error: 'network' }; }
}
/**
 * 429（系統忙碌）退避重送：上傳與讀回共用這一個。send() 回 post 的結果；遇 rate 就等 waits[i] 毫秒再送，
 * waits 用完仍被擋 → {ok:false,error:'busy'}。hooks.onWait(ms)：開始等之前通知（畫面顯示「系統忙碌…」）；hooks.aborted()：回 true 就不再送，回 {ok:false,error:'aborted'}。
 */
async function retryRate(send, waits, hooks) {
  const h = hooks || {};
  for (let i = 0; ; i += 1) {
    if (h.aborted && h.aborted()) return { ok: false, error: 'aborted' };
    const r = await send();
    if (r.error !== 'rate') return r;
    if (i >= waits.length) return { ok: false, error: 'busy' };
    if (typeof h.onWait === 'function') { try { h.onWait(waits[i]); } catch (_) { /* 只是顯示用 */ } }
    await sleep(waits[i]);
  }
}
/** 送一段（遇 429 退避重送、網路錯誤快速重試兩次）。perMin：這個檔每分鐘最多送幾段（不給＝照片與 PDF 的 80） */
function postRetry(name, body, perMin) {
  let net = 0;
  return retryRate(async () => {
    for (;;) {
      await throttle(perMin);
      const r = await post(name, body);
      if (r.error === 'network' && net < 2) { net += 1; await sleep(600); continue; }
      return r;
    }
  }, UP_WAITS);
}

let dryN = 0;
/**
 * 上傳一個檔案。opts：kind 'photo'｜'doc'｜'media'（照片或影片，只有報修建單）；limits；onProgress({sent,total})；session（上次失敗留下的，傳進來就接著傳）。
 * 影片（kind 'media' 才收）：原檔照傳、不壓縮不轉檔，一律分段（20MB 約 114 段）。回 {ok:true,id,name,bytes} 或 {ok:false,error(白話),code,session}。
 */
export async function uploadFile(file, opts) {
  const o = opts || {};
  const kind = o.kind === 'photo' || o.kind === 'media' ? o.kind : 'doc';
  let name = String(file.name || '').trim() || '照片.jpg';
  if (isDryRun()) { dryN += 1; return { ok: true, id: 'E-DRYRUN-' + dryN, name, bytes: 0, dryRun: true }; }
  const lim = Object.assign({}, LIMITS, o.limits || {});
  const sess = o.session || {};
  const fail = (code, extra) => Object.assign({ ok: false, code, error: errText(code, sess.kind === 'video'), session: sess }, extra || {});
  if (!sess.bytes) {
    const pre = precheck(file, kind, lim);
    if (!pre.ok) return { ok: false, code: 'precheck', error: pre.error, session: null, final: true };
    try {
      if (pre.kind === 'image') {
        const asPhoto = kind !== 'doc';
        const blob = await compressImage(file, asPhoto ? lim.photoMax : 1.5 * 1048576, asPhoto ? 2000 : 3200);
        if (!blob) return { ok: false, code: 'precheck', error: '這張照片壓不下來，請換一張或拍小一點', session: null, final: true };
        sess.bytes = await toBytes(blob); sess.mime = 'image/jpeg';
      } else if (pre.kind === 'video') {      // 影片：原檔位元組照傳，不壓縮、不轉檔
        const vi = videoInfo(file);
        sess.bytes = await toBytes(file); sess.mime = vi.mime;
        if (extOf(name) !== vi.ext) name = name.replace(/\.[A-Za-z0-9]+$/, '') + '.' + vi.ext;      // 沒有副檔名（或副檔名大小寫以外不同）時補上，mini 要求檔名與格式一致
      } else { sess.bytes = await toBytes(file); sess.mime = 'application/pdf'; }
      sess.sha = await sha256(sess.bytes);
    } catch (e) {
      return { ok: false, code: 'read', error: e && e.message === 'nosha' ? '這個瀏覽器不能上傳檔案（缺少檢查功能），請改用手機瀏覽器或電腦' : '讀不到這個檔案，請重選一次', session: null, final: true };
    }
    sess.kind = pre.kind === 'video' ? 'video' : kind === 'doc' ? 'doc' : 'photo'; sess.size = sess.bytes.length; sess.name = name;
    sess.parts = Math.max(1, Math.ceil(sess.size / PART_BYTES));
    sess.sent = {};
  }
  const put = (body) => postRetry('eng-file-put', body, sess.kind === 'video' ? VIDEO_PUT_PER_MIN : PARTS_PER_MIN);   // 影片放慢到每分鐘 40 段，照片與 PDF 照舊 80
  const restart = () => { sess.id = ''; sess.sent = {}; };      // 丟掉 mini 端的舊階段：下次按上傳從 begin 開始（檔案內容還在 sess.bytes）
  const prog = () => { if (typeof o.onProgress === 'function') o.onProgress({ sent: Object.keys(sess.sent).length, total: sess.parts }); };
  const slice = (n) => sess.bytes.subarray(n * PART_BYTES, Math.min(sess.size, (n + 1) * PART_BYTES));
  const finishOk = (d) => { sess.done = { id: d.id, bytes: d.bytes }; return { ok: true, id: d.id, name, bytes: d.bytes != null ? d.bytes : sess.size }; };
  if (sess.done) return { ok: true, id: sess.done.id, name, bytes: sess.done.bytes };
  // 照片、小檔：一段送完
  if (sess.parts === 1) {
    prog();
    const r = await put({ op: 'one', kind: sess.kind, mime: sess.mime, name: sess.name, sha256: sess.sha, b64: b64Of(slice(0)) });
    if (!r.ok) return fail(r.error);
    sess.sent[0] = true; prog();
    return finishOk(r.data);
  }
  // 大檔：begin → part × N → end
  if (!sess.id) {
    const b = await put({ op: 'begin', kind: sess.kind, mime: sess.mime, size: sess.size, sha256: sess.sha, name: sess.name });
    if (!b.ok) return fail(b.error);
    sess.id = b.data.id; sess.parts = b.data.parts || sess.parts; sess.sent = {};
  }
  const sendParts = async (list) => {
    for (const n of list) {
      if (sess.sent[n]) continue;
      const r = await put({ op: 'part', id: sess.id, n, b64: b64Of(slice(n)) });
      if (!r.ok) {
        if (r.error === 'forbidden') { sess.id = ''; }   // 上傳階段不見了：下次從頭開始
        if (r.error === 'upload_expired') restart();
        return r;
      }
      sess.sent[n] = true; prog();
    }
    return { ok: true };
  };
  const all = []; for (let n = 0; n < sess.parts; n += 1) all.push(n);
  let r = await sendParts(all);
  if (!r.ok) return fail(r.error, { failedPart: all.find((n) => !sess.sent[n]) });
  let e = await put({ op: 'end', id: sess.id });
  if (!e.ok && e.error === 'parts_missing') {
    (e.missing || []).forEach((n) => { delete sess.sent[n]; });
    r = await sendParts(e.missing || []);
    if (!r.ok) return fail(r.error);
    e = await put({ op: 'end', id: sess.id });
  }
  if (!e.ok) { if (e.error === 'file_invalid' || e.error === 'upload_expired') restart(); return fail(e.error); }
  return finishOk(e.data);
}

/* ───────────────────────── 讀回 ───────────────────────── */
const blobs = new Map();     // id → Promise<{ok, blob, mime}>
const objUrls = [];
/**
 * 檔號 → { ok:true, blob, mime }｜{ ok:false, error }；同一個檔號只抓一次。
 * 大檔（影片、大圖面）第 6 段起每段之間隔 READ_GAP_MS（每分鐘最多約 60 段；前 5 段不等，5MB 以內跟以前一樣快）；遇 429 退避 2、4、8、16 秒最多重試 4 次，
 * 等的時候 onProgress 收到 {got,total,busy:true}（畫面顯示「系統忙碌，稍等再試…」）；用完仍失敗才回「讀不到」。
 * opts.signal（AbortSignal）：中止後不再發請求，回 {ok:false,aborted:true}，也不留在快取裡（播放器關掉時用）
 */
export function readFile(id, onProgress, opts) {
  if (blobs.has(id)) return blobs.get(id);
  const signal = opts && opts.signal;
  const aborted = () => !!(signal && signal.aborted);
  const tell = (x) => { if (typeof onProgress === 'function') { try { onProgress(x); } catch (_) { /* 進度只是顯示用 */ } } };
  const p = (async () => {
    const chunks = []; let mime = ''; let parts = 1;
    for (let n = 0; n < parts; n += 1) {
      if (n >= READ_FREE_PARTS) await sleep(READ_GAP_MS);
      const r = await retryRate(() => post('eng-file-get', { id, part: n }), READ_WAITS, { aborted, onWait: () => tell({ got: n, total: n > 0 ? parts : 0, busy: true }) });
      if (r.error === 'aborted') return { ok: false, aborted: true, error: '已取消讀取' };
      if (!r.ok) return { ok: false, error: r.error === 'forbidden' ? '你沒有權限看這個檔案，或它已經不在了' : r.error === 'unauthorized' ? '登入過期了，請重新登入' : '讀不到這個檔案，稍後再試' };
      mime = r.data.mime || mime; parts = r.data.parts || 1;
      chunks.push(bytesOfB64(r.data.b64 || ''));
      tell({ got: n + 1, total: parts });
    }
    return { ok: true, blob: new Blob(chunks, { type: mime || 'application/octet-stream' }), mime };
  })().then((x) => { if (!x.ok && blobs.get(id) === p) blobs.delete(id); return x; });
  blobs.set(id, p);
  return p;
}
/** 檔號 → 可放進 <img src> 或新分頁的 blob 網址；讀不到回 null。離開頁面要呼叫 revokeAll() */
export async function objectUrl(id) {
  const r = await readFile(id);
  if (!r.ok) return null;
  const u = URL.createObjectURL(r.blob);
  objUrls.push(u);
  return u;
}
/** 每次重畫前：把這一頁用過的 blob 網址收掉（檔案內容還留在記憶體，下次畫不必重抓） */
export function revokeUrls() {
  objUrls.splice(0).forEach((u) => { try { URL.revokeObjectURL(u); } catch (_) { /* 沒關係 */ } });
}
/** 這一個檔的內容從記憶體拿掉（影片看完就放掉，不讓 20MB 一直留著） */
export function dropFile(id) { blobs.delete(id); }
/** 離開模組：網址與記憶體裡的檔案內容都清掉 */
export function revokeAll() {
  revokeUrls();
  blobs.clear();
}
/** 畫面畫好之後呼叫：把 [data-fid] 的 <img> 換成讀回來的縮圖（照片）；讀不到顯示「讀不到」 */
export function hydrate(host) {
  host.querySelectorAll('img[data-fid]').forEach(async (img) => {
    const u = await objectUrl(img.getAttribute('data-fid'));
    if (!img.isConnected) return;
    if (u) img.src = u; else { img.removeAttribute('src'); img.alt = '讀不到這張照片'; img.classList.add('is-fail'); }
  });
}
