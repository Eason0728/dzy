/**
 * modules/approvals/photo.js — 照片壓縮、上傳、讀取（spec §8、§14.9；api.md「照片路由」）
 *
 * - 長邊壓到 1600px、JPEG；超過 180 KB 逐步降畫質（再不行就縮尺寸），一次傳一張（請求本體上限 256 KB）。
 * - HEIC／HEIF（iPhone 預設格式）：一律用 heic-worker.js 解成影像再走同一條壓縮（不靠瀏覽器原生解碼）。影片在解碼前就擋掉。
 * - PDF：在瀏覽器用 pdf.js 把每一頁畫成一張照片（一頁一張），後端照樣只收 JPEG。
 * - 上傳／讀取不走 ctx.api（那是 JSON action 通道），走 <平台主機>/platform/svc/apv-file-put|get。
 *   主機從 platform/config.js 的 BACKENDS.platform 推：把結尾 /api 換成 /svc/…，推法同 platform/api.js proxyUrl()
 *  （模組不能 import platform/api.js 內部，所以複製一份小函式；bulletin 模組 import config.js 有先例）。
 * - token：POST body 需要 token，ctx 沒有給。platform/auth.js 把 token 存在 localStorage 'dzy.token'（該檔「儲存規則」），
 *   這裡只讀不寫；讀不到就當未登入。
 * - 試跑模式 ?dryrun=1：上傳是寫入，一律不送（回假檔號），跟 platform/dryrun.js 的規矩一致。
 */
'use strict';

import { BACKENDS } from '../../platform/config.js';
import { routeUrl } from '../../platform/route.js';
import { getToken } from '../../platform/auth.js';

export const MAX_EDGE = 1600;
export const MAX_BYTES = 180 * 1024;
export const MAX_PHOTOS = 5;
export const MAX_PAPER_PHOTOS = 2;   // 離職紙本簽名照
export const QUALITY_STEPS = [0.85, 0.72, 0.6, 0.5, 0.4];
const SHRINK = 0.8;
const MAX_ROUNDS = 4;
const HEIC_BRANDS = ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs'];
const GENERIC_BRANDS = ['mif1', 'msf1', 'miaf', 'heif'];   // HEIC、AVIF 都會用的通用圖片品牌，要看相容品牌
const AVIF_BRANDS = ['avif', 'avis'];
const VIDEO_BRAND = /^(iso.|mp4.|avc1|M4..|qt  |3g..|dash|msdh|mmp4|f4v |MSNV|XAVC)$/;   // 影片的主品牌
const HEAD_BYTES = 4096;   // ftyp 的品牌清單最多讀這麼多
const HEIC_TIMEOUT_MS = 60000;   // 含第一次下載轉檔元件（約 0.7 MB 傳輸量）

/** 長邊不超過 max 的等比縮放尺寸 */
export function fitSize(w, h, max = MAX_EDGE) {
  const long = Math.max(w, h);
  if (!(long > 0)) return { w: 0, h: 0 };
  if (long <= max) return { w: Math.round(w), h: Math.round(h) };
  const s = max / long;
  return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) };
}

/**
 * 逐步降畫質直到 ≤ maxBytes。render(w, h, quality) → Promise<Blob-like {size}>。
 * 回傳 {ok, blob, w, h, quality, tries}；縮到底仍太大 → ok:false。
 */
export async function compressToLimit(srcW, srcH, render, opts = {}) {
  const maxBytes = opts.maxBytes || MAX_BYTES;
  let { w, h } = fitSize(srcW, srcH, opts.maxEdge || MAX_EDGE);
  if (!w || !h) return { ok: false, error: 'bad_size' };
  let tries = 0;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    // 第一輪從最高畫質開始；縮過尺寸的輪次不必再試最高畫質
    const steps = round === 0 ? QUALITY_STEPS : QUALITY_STEPS.slice(1);
    for (const q of steps) {
      tries++;
      const blob = await render(w, h, q);
      if (blob && blob.size <= maxBytes) return { ok: true, blob, w, h, quality: q, tries };
    }
    w = Math.max(1, Math.round(w * SHRINK));
    h = Math.max(1, Math.round(h * SHRINK));
  }
  return { ok: false, error: 'too_large', tries };
}

/** 用 canvas 當 render：createCanvas(w,h) 回 {getContext, toBlob}（測試可換假的） */
export function canvasRenderer(createCanvas, source) {
  return (w, h, q) => new Promise((resolve) => {
    const c = createCanvas(w, h);
    const g = c.getContext('2d');
    g.drawImage(source, 0, 0, w, h);
    c.toBlob((b) => resolve(b), 'image/jpeg', q);
  });
}

function realCreateCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

// apvError＝給畫面查訊息表的代碼（lib.errText）；沒帶的一律當「照片格式不對」
const apvError = (code, data) => Object.assign(new Error(code), { apvError: code, apvData: data });

// ── 檔頭判斷（副檔名與 file.type 不可靠：Windows 常是空字串、也能亂改）──
// 影片：Safari 會把影片當圖片讀、收下一格畫面。只列影片容器（黑名單），瀏覽器原本收得下的圖片格式一律不受影響
const VIDEO_HEAD = new RegExp('^(?:\\x1a\\x45\\xdf\\xa3|RIFF.{4}AVI |OggS|FLV\\x01|\\x30\\x26\\xb2\\x75|\\x00\\x00\\x01[\\xb3\\xba])', 's');   // WebM／MKV、AVI、Ogg、FLV、WMV、MPEG
const QT_HEAD = /^.{4}(?:moov|mdat|wide|free|skip|pnot)/s;   // 沒有 ftyp 的舊式 QuickTime

/** 'heic'｜'video'｜'bad'（檔頭讀不到或 ftyp 長度不對）｜''（其他，交給瀏覽器） */
async function sniff(file) {
  let b;
  try { b = new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer()); } catch (e) { return 'bad'; }   // 不可退回原生解碼：分不出是不是影片或壞掉的 HEIC
  const s = String.fromCharCode(...b);
  const u32 = (i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
  if (s.slice(4, 8) !== 'ftyp') {
    // 舊式 QuickTime 開頭是 box 長度：不合理的就不是（例：<!--free …--> 開頭的 SVG）
    return VIDEO_HEAD.test(s) || (QT_HEAD.test(s) && (b[0] === 0 || u32(0) <= file.size)) ? 'video' : '';
  }
  // ftyp 開頭的有 HEIC、AVIF、MP4／MOV：看品牌（主品牌、版本號、相容品牌…）。長度 1＝真正長度是後面的 64 位元
  const long = u32(0) === 1;
  const at = long ? 16 : 8;
  const size = long ? u32(8) * 2 ** 32 + u32(12) : u32(0);
  if (size < at + 8 || size > file.size) return 'bad';   // 含 0（一路到檔尾＝後面沒有影像）
  const major = s.slice(at, at + 4);
  if (VIDEO_BRAND.test(major)) return 'video';
  if (HEIC_BRANDS.includes(major)) return 'heic';
  const brands = [major];
  for (let i = at + 8; i + 4 <= Math.min(size, s.length); i += 4) brands.push(s.slice(i, i + 4));
  if (brands.some((x) => AVIF_BRANDS.includes(x))) return '';   // AVIF 的相容品牌也有 mif1，要先認出來
  return brands.some((x) => HEIC_BRANDS.includes(x) || GENERIC_BRANDS.includes(x)) ? 'heic' : 'video';
}
export const isHeic = async (file) => (await sniff(file)) === 'heic';
export const isVideo = async (file) => (await sniff(file)) === 'video';

/** 轉檔元件約 2 MB，只有走到這裡才下載 */
function decodeHeic(file) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./heic-worker.js', import.meta.url), { type: 'module' });
    let timer = null;
    const end = (fn, value) => { clearTimeout(timer); worker.terminate(); fn(value); };
    // 元件載不到或逾時是連線問題，不要跟同仁說照片格式不對
    const netFail = () => end(reject, apvError('network'));
    timer = setTimeout(netFail, HEIC_TIMEOUT_MS);
    worker.onerror = netFail;
    worker.onmessage = ({ data }) => (data.bmp ? end(resolve, data.bmp) : end(reject, new Error(data.error)));
    try { worker.postMessage({ file, maxEdge: MAX_EDGE }); } catch (e) { end(reject, e); }
  });
}

export async function isPdf(file) {
  try { return (await file.slice(0, 5).text()) === '%PDF-'; } catch (e) { return false; }   // 讀不到檔頭就當照片，由照片流程報錯
}

/** pdf.js 與它的 worker、字型對照表都是本站檔案，只有選到 PDF 才下載。回 pdf.js 的 loadingTask */
async function openPdf(file) {
  let lib;
  try { lib = await import('./vendor/pdfjs/pdf.min.mjs'); } catch (e) { throw apvError('network'); }
  const at = (p) => new URL('./vendor/pdfjs/' + p, import.meta.url).href;
  lib.GlobalWorkerOptions.workerSrc = at('pdf.worker.min.mjs');
  return lib.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    cMapUrl: at('cmaps/'), cMapPacked: true, standardFontDataUrl: at('standard_fonts/'), wasmUrl: at('wasm/')
  });
}

/** PDF → 每頁一張壓好的 JPEG。頁數超過 room 就整份不收（不默默只取前幾頁）；一頁一頁畫、畫完就放掉 */
export async function pdfToJpegs(file, room, createCanvas = realCreateCanvas, open = openPdf) {
  const task = await open(file);
  try {
    const doc = await task.promise;
    if (doc.numPages > room) throw apvError('pdf_pages', { pages: doc.numPages, room });
    const out = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: MAX_EDGE / Math.max(base.width, base.height) });
      const canvas = createCanvas(Math.round(viewport.width), Math.round(viewport.height));
      await page.render({ canvas, viewport, background: '#ffffff' }).promise;   // 透明底轉 JPEG 會變黑
      const c = await compressToLimit(canvas.width, canvas.height, canvasRenderer(createCanvas, canvas));
      page.cleanup();
      canvas.width = canvas.height = 0;
      if (!c.ok) throw apvError('file_too_large');
      out.push(c.blob);
    }
    return out;
  } catch (e) {
    throw e.apvError ? e : apvError('pdf_invalid');   // 有密碼、壞檔、這個瀏覽器畫不出來
  } finally { await task.destroy(); }
}

async function loadNative(file) {
  if (typeof createImageBitmap === 'function') {
    try { const bmp = await createImageBitmap(file); return { src: bmp, w: bmp.width, h: bmp.height }; } catch (e) { /* 退回 Image */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error('讀不到圖片'));
      im.src = url;
    });
    return { src: img, w: img.naturalWidth, h: img.naturalHeight };
  } finally { URL.revokeObjectURL(url); }
}

/** 影片擋掉；HEIC 一律自己轉（Safari 原生解碼遇到壞檔不報錯、給一張全黑的圖）；其餘交給瀏覽器 */
async function loadSource(file, onConvert) {
  const kind = await sniff(file);
  if (kind === 'video' || kind === 'bad') throw apvError('file_invalid');
  if (kind !== 'heic') return loadNative(file);
  if (onConvert) onConvert();
  const bmp = await decodeHeic(file);
  return { src: bmp, w: bmp.width, h: bmp.height };
}

/** File（手機拍的照片）→ 壓好的 JPEG Blob。onConvert：要轉 HEIC 時叫一次（給畫面顯示提示） */
export async function compressFile(file, createCanvas = realCreateCanvas, onConvert) {
  const { src, w, h } = await loadSource(file, onConvert);
  try { return await compressToLimit(w, h, canvasRenderer(createCanvas, src)); }
  finally { if (src.close) src.close(); }   // ImageBitmap 用完就放掉，連選多張時手機記憶體才不會一直疊
}

export function blobToB64(blob) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => { const s = String(fr.result || ''); resolve(s.slice(s.indexOf(',') + 1)); };
    fr.onerror = () => reject(new Error('讀不到圖片'));
    fr.readAsDataURL(blob);
  });
}

// ── 位址／token ────────────────────────────────────────
export function svcUrl(name) {
  const u = routeUrl(BACKENDS.platform || '');
  return /\/api$/.test(u) ? u.replace(/\/api$/, '/svc/' + name) : '';
}
export function putUrl() { return svcUrl('apv-file-put'); }
export function getUrl() { return svcUrl('apv-file-get'); }
// token 一律跟平台拿（記憶體優先、再讀 localStorage），不自己讀 localStorage 的 key（2026-10-25 審查 A-10）：
// 登出中途、token 已換新（改密碼）時，模組自己讀會拿到舊的
function readToken() {
  try { return getToken() || ''; } catch (e) { return ''; }
}
function dryRun() {
  try { return typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('dryrun') === '1'; } catch (e) { return false; }
}
function mapErr(code) {
  return ['file_invalid', 'file_too_large', 'quota', 'forbidden', 'unauthorized'].indexOf(code) !== -1 ? code : (code || 'network');
}

/**
 * 上傳一張。kind: 'receipt'（JPEG）｜'sign'（PNG）。b64 不含 data: 前綴。
 * 回 {ok:true, id, bytes} 或 {ok:false, error:<api.md 錯誤碼>}（error 可餵給 lib.errText）。
 */
export async function uploadB64(kind, mime, b64, fetchFn) {
  if (dryRun()) return { ok: true, id: 'F-DRYRUN', bytes: 0, dryRun: true };
  const url = putUrl();
  if (!url) return { ok: false, error: 'network' };
  const f = fetchFn || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
  if (!f) return { ok: false, error: 'network' };
  try {
    const res = await f(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ token: readToken(), kind, mime, b64 })
    });
    const json = await res.json();
    if (json && json.ok === true && json.data && json.data.id) return { ok: true, id: json.data.id, bytes: json.data.bytes };
    return { ok: false, error: mapErr(json && json.error) };
  } catch (e) { return { ok: false, error: 'network' }; }
}

/** 一個檔 → 要上傳的 JPEG：照片一張；PDF 一頁一張 */
async function toJpegs(file, deps) {
  // PDF 要先分出來：Safari 把 PDF 當圖片也讀得進去，但只拿得到第一頁。
  // 檔名／類型說是 PDF 的也走這裡（檔頭前面有雜訊的 PDF 一樣開得了；不是 PDF 的會得到「PDF 打不開」）
  if (await isPdf(file) || /\.pdf$/i.test(file.name || '') || file.type === 'application/pdf') {
    if (deps.onConvert) deps.onConvert();
    return pdfToJpegs(file, deps.room, deps.createCanvas, deps.openPdf);
  }
  const c = await compressFile(file, deps.createCanvas, deps.onConvert);
  if (!c.ok) throw apvError('file_too_large');
  return [c.blob];
}

// ── 附件識別 ───────────────────────────────────────────
// 送出結果不明後重送，要認得「照片有沒有換」：檔號每次上傳都不同，所以記原始檔案位元組（壓縮、轉檔前）的 SHA-256＋第幾頁。
// PDF 一個檔多頁，只用雜湊會認不出刪的是哪一頁。這裡只放記憶體。
const originals = new Map();   // 檔號 → `雜湊#頁`
async function originalSha(file) {
  try {
    const d = await globalThis.crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    return Array.from(new Uint8Array(d), (x) => x.toString(16).padStart(2, '0')).join('');
  } catch (e) { return ''; }
}
/** 這次開頁上傳的照片的識別；不是（或算不出雜湊）＝'' */
export const attachKey = (id) => originals.get(id) || '';
export function __clearOriginals() { originals.clear(); }   // 測試模擬重開頁面用

/**
 * File → 壓縮 → 上傳。deps.room＝這裡最多還能加幾張（PDF 用）。
 * 回 {ok:true, items:[{id, bytes, previewUrl}]}；任一頁沒傳成功就整份算失敗（少一頁的收據不能默默收下）。
 * 轉檔失敗丟例外（帶 apvError／apvData）。
 */
export async function pickAndUpload(file, deps = {}) {
  const items = [];
  const sha = await originalSha(file);
  // 整份（PDF 每一頁）都轉完壓好才開始傳：轉檔出錯時一張都還沒上傳、不吃每日額度
  // shortcut: 傳到一半失敗時，已傳的頁收不回（後端沒有刪除路由），當天照算額度、24 小時後由後端清檔；常發生才需要加刪除路由
  for (const blob of await toJpegs(file, deps)) {
    const b64 = await blobToB64(blob);
    const r = await uploadB64('receipt', 'image/jpeg', b64, deps.fetchFn);
    if (!r.ok) return r;
    if (sha) originals.set(r.id, `${sha}#${items.length + 1}`);
    items.push({ id: r.id, bytes: r.bytes, previewUrl: 'data:image/jpeg;base64,' + b64 });
  }
  return { ok: true, items };
}

/** 簽名板 dataURL（PNG）→ 上傳 kind=sign（≤100 KB；太大就縮小重畫一次） */
export async function uploadSignature(dataUrl, fetchFn) {
  let url = dataUrl;
  const LIMIT = 100 * 1024;
  const bytesOf = (u) => Math.floor((u.length - u.indexOf(',') - 1) * 3 / 4);
  if (bytesOf(url) > LIMIT && typeof document !== 'undefined') {
    url = await shrinkPng(url, LIMIT);
  }
  return uploadB64('sign', 'image/png', url.slice(url.indexOf(',') + 1), fetchFn);
}
async function shrinkPng(dataUrl, limit) {
  const img = await new Promise((resolve, reject) => { const im = new Image(); im.onload = () => resolve(im); im.onerror = reject; im.src = dataUrl; });
  let scale = 0.7;
  let out = dataUrl;
  for (let i = 0; i < 4; i++) {
    const c = realCreateCanvas(Math.max(1, Math.round(img.naturalWidth * scale)), Math.max(1, Math.round(img.naturalHeight * scale)));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    out = c.toDataURL('image/png');
    if (Math.floor((out.length - out.indexOf(',') - 1) * 3 / 4) <= limit) break;
    scale *= 0.7;
  }
  return out;
}

// ── 讀圖 ───────────────────────────────────────────────
const cache = new Map();
/** 檔號 → data URL；沒權限／失敗回 null。同一個檔號只抓一次 */
export async function fetchPhoto(id, fetchFn) {
  if (cache.has(id)) return cache.get(id);
  const url = getUrl();
  const f = fetchFn || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
  if (!url || !f) return null;
  try {
    const res = await f(url, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ token: readToken(), id }) });
    const json = await res.json();
    if (json && json.ok === true && json.data && json.data.b64) {
      const d = `data:${json.data.mime || 'image/jpeg'};base64,${json.data.b64}`;
      cache.set(id, d);
      return d;
    }
  } catch (e) { /* 讀不到就不顯示 */ }
  return null;
}
export function __clearPhotoCache() { cache.clear(); }
