// 工程部門 2D 包「報修可附影片」前端單元測試（2026-12-26）。純 node、不開瀏覽器、不跑 Playwright：node test/eng-files-video.test.mjs
// 涵蓋：modules/eng-shared/files.js 的 kindOfFile／videoInfo／precheck／uploadFile（影片不壓縮不轉檔、20MB 分 114 段、斷線只補缺的段、白話錯誤）、
// uploader.js 的上傳框（第 4 支影片先擋、只有影片不算有照片、其他上傳框不收影片）、ui.js uploadBox 其他種類的 HTML 一字不變、
// 報修建單表單（media 框、accept、提示文字）、「看影片」頁內播放器（modules/eng-repair/player.js：讀取中狀態、<video controls playsinline>、關閉時收 blob 網址、播不出來給下載）。
// ⚠ 全部假資料（程式產生的位元組，沒有真影片）；dzy 是公開 repo。
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import * as F from '../modules/eng-shared/files.js';
import * as U from '../modules/eng-shared/ui.js';
import * as Up from '../modules/eng-shared/uploader.js';
import * as S from '../modules/eng-repair/screens.js';
import * as Forms from '../modules/eng-repair/forms.js';
import * as Player from '../modules/eng-repair/player.js';
import { parse, installDocument, El } from './eng-minidom.mjs';

let passed = 0;
let failed = 0;
const failures = [];
async function t(name, fn) {
  try { await fn(); passed++; } catch (err) { failed++; failures.push({ name, err }); }
}
const MB = 1048576;
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const bytesFor = (n, seed) => { const u = new Uint8Array(n); for (let i = 0; i < n; i += 1) u[i] = (i * 31 + (seed || 7)) & 255; return u; };
const mkFile = (name, type, size, seed) => { const u = bytesFor(size, seed); return { name, type, size, arrayBuffer: async () => u.buffer, _u: u }; };

/* ── 假的 mini（eng-file-put／eng-file-get）：記下每次呼叫，part 收起來，end 時核對 sha256 ── */
let calls = [];
let store = {};
let nid = 0;
let clock = 1;
function server(hook) {
  return async (url, init) => {
    const body = JSON.parse(init.body);
    const name = url.split('/').pop();
    calls.push(Object.assign({ name }, body, { b64: undefined, b64len: body.b64 ? body.b64.length : 0 }));
    if (hook) { let h = hook(name, body); if (h && typeof h.then === 'function') h = await h; if (h) return h; }
    const ok = (data) => ({ status: 200, json: async () => ({ ok: true, data }) });
    const bad = (error) => ({ status: 200, json: async () => ({ ok: false, error }) });
    if (name === 'eng-file-put') {
      if (body.op === 'one') { const id = 'E' + String((nid += 1)).padStart(11, '0'); store[id] = { meta: body, bytes: Buffer.from(body.b64, 'base64') }; return ok({ id, bytes: store[id].bytes.length }); }
      if (body.op === 'begin') {
        const id = 'E' + String((nid += 1)).padStart(11, '0');
        store[id] = { meta: body, parts: {}, n: Math.ceil(body.size / F.PART_BYTES) };
        return ok({ id, parts: store[id].n, partBytes: F.PART_BYTES });
      }
      const s = store[body.id];
      if (body.op === 'part') { s.parts[body.n] = Buffer.from(body.b64, 'base64'); return ok({ id: body.id, n: body.n }); }
      if (body.op === 'end') {
        const missing = []; for (let n = 0; n < s.n; n += 1) if (!s.parts[n]) missing.push(n);
        if (missing.length) return { status: 200, json: async () => ({ ok: false, error: 'parts_missing', missing }) };
        s.bytes = Buffer.concat(Array.from({ length: s.n }, (_, n) => s.parts[n]));
        if (sha(s.bytes) !== s.meta.sha256) return bad('file_invalid');
        return ok({ id: body.id, bytes: s.bytes.length });
      }
    }
    if (name === 'eng-file-get') {
      const s = store[body.id];
      if (!s) return bad('forbidden');
      const all = s.bytes; const per = 1024 * 1024; const parts = Math.max(1, Math.ceil(all.length / per));
      return ok({ mime: s.mime || 'video/mp4', size: all.length, parts, part: body.part, b64: all.subarray(body.part * per, (body.part + 1) * per).toString('base64') });
    }
    return bad('bad_request');
  };
}
function setF(hook) {
  calls = []; clock = 1;
  F.__set({ fetch: server(hook), token: () => 'tok', url: 'http://x/platform/svc/{name}', sleep: async (ms) => { clock += ms; }, now: () => clock, dry: false, compress: async () => { throw new Error('影片不應該被壓縮'); } });
}

/* ═════════════ 1. 判斷與上傳前先擋 ═════════════ */
await t('kindOfFile／videoInfo：mp4、mov（含大寫副檔名、沒有副檔名只看 type）算影片；其他影片格式也歸影片但 videoInfo 不收；照片與 PDF 判斷不變', () => {
  assert.equal(F.kindOfFile({ name: 'a.mp4', type: 'video/mp4' }), 'video');
  assert.equal(F.kindOfFile({ name: 'IMG_0001.MOV', type: 'video/quicktime' }), 'video');
  assert.equal(F.kindOfFile({ name: 'x.mov', type: '' }), 'video');
  assert.equal(F.kindOfFile({ name: 'a.avi', type: '' }), 'video');
  assert.equal(F.kindOfFile({ name: 'a.jpg', type: 'image/jpeg' }), 'image');
  assert.equal(F.kindOfFile({ name: 'a.heic', type: '' }), 'image');
  assert.equal(F.kindOfFile({ name: 'a.pdf', type: 'application/pdf' }), 'pdf');
  assert.equal(F.kindOfFile({ name: 'a.exe', type: 'application/x-msdownload' }), '');
  assert.deepEqual(F.videoInfo({ name: 'IMG_0001.MOV', type: '' }), { ext: 'mov', mime: 'video/quicktime' });
  assert.deepEqual(F.videoInfo({ name: 'a.mp4', type: 'video/quicktime' }), { ext: 'mp4', mime: 'video/mp4' }, '以副檔名為準');
  assert.deepEqual(F.videoInfo({ name: 'clip', type: 'video/mp4' }), { ext: 'mp4', mime: 'video/mp4' });
  assert.equal(F.videoInfo({ name: 'a.avi', type: 'video/x-msvideo' }), null);
  assert.equal(F.videoInfo({ name: 'a.webm', type: 'video/webm' }), null);
  assert.equal(F.VIDEO_MAX, 20 * MB);
});
await t('precheck（media）：mp4／mov 過；剛好 20MB 過、多 1 個位元組被擋，白話「影片太大（上限 20MB），請剪短一點再傳」；空檔、avi／webm 被擋', () => {
  assert.deepEqual(F.precheck({ name: 'a.mp4', type: 'video/mp4', size: 5 * MB }, 'media', null), { ok: true, kind: 'video' });
  assert.deepEqual(F.precheck({ name: 'a.MOV', type: 'video/quicktime', size: 1000 }, 'media', null), { ok: true, kind: 'video' });
  assert.equal(F.precheck({ name: 'a.mp4', type: 'video/mp4', size: 20 * MB }, 'media', null).ok, true);
  const big = F.precheck({ name: 'a.mp4', type: 'video/mp4', size: 20 * MB + 1 }, 'media', null);
  assert.equal(big.ok, false); assert.ok(big.error.includes('影片太大（上限 20MB），請剪短一點再傳'), big.error);
  assert.ok(F.precheck({ name: 'a.mov', type: 'video/quicktime', size: 26 * MB }, 'media', null).error.includes('影片太大（上限 20MB）'));
  assert.equal(F.precheck({ name: 'a.mp4', type: 'video/mp4', size: 0 }, 'media', null).ok, false);
  assert.match(F.precheck({ name: 'a.avi', type: 'video/x-msvideo', size: 1000 }, 'media', null).error, /只收 mp4 或 mov/);
  assert.match(F.precheck({ name: 'a.webm', type: 'video/webm', size: 1000 }, 'media', null).error, /只收 mp4 或 mov/);
  assert.equal(F.precheck({ name: 'a.mp4', type: 'video/mp4', size: 25 * MB }, 'media', { videoMax: 30 * MB }).ok, true, '後端 limits.videoMax 有給就以它為準');
  assert.equal(F.precheck({ name: 'a.jpg', type: 'image/jpeg', size: 3 * MB }, 'media', null).ok, true, 'media 也收照片');
  assert.equal(F.precheck({ name: 'a.pdf', type: 'application/pdf', size: 1000 }, 'media', null).ok, false, 'media 不收 PDF');
  assert.match(F.precheck({ name: 'a.exe', type: '', size: 10 }, 'media', null).error, /不是照片，也不是影片/);
});
await t('其他上傳種類不收影片：photo、doc 遇到 mp4／mov 都擋、講白話；photo／doc 原本的規則不變', () => {
  const v = { name: 'a.mp4', type: 'video/mp4', size: 1000 };
  const a = F.precheck(v, 'photo', null); const b = F.precheck(v, 'doc', null);
  assert.equal(a.ok, false); assert.equal(b.ok, false);
  assert.match(a.error, /影片請到報修單/); assert.match(b.error, /影片請到報修單/);
  assert.equal(F.precheck({ name: 'big.pdf', type: 'application/pdf', size: 26 * MB }, 'doc', null).ok, false);
  assert.equal(F.precheck({ name: 'a.pdf', type: 'application/pdf', size: 10 }, 'photo', null).ok, false);
  assert.equal(F.precheck({ name: 'a.pdf', type: 'application/pdf', size: 10 }, 'doc', null).ok, true);
  assert.equal(F.precheck({ name: 'a.jpg', type: 'image/jpeg', size: 10 }, 'photo', null).ok, true);
  assert.equal(F.precheck({ name: 'a.exe', type: '', size: 10 }, 'doc', null).error, '這個檔不是照片，也不是 PDF，沒辦法上傳');
});

/* ═════════════ 2. 上傳（真的走 files.js 的分段協議，假 mini 收） ═════════════ */
await t('上傳 20MB 影片：原檔照傳（沒有壓縮）、begin 帶 kind=video／mime／大小／sha256／檔名、114 段、end；進度走到 114／114；mini 組回來與原檔逐位元組相同', async () => {
  setF(); store = {};
  const f = mkFile('示範異音.mp4', 'video/mp4', 20 * MB);
  const prog = [];
  const r = await F.uploadFile(f, { kind: 'media', onProgress: (p) => prog.push([p.sent, p.total]) });
  assert.equal(r.ok, true, JSON.stringify(r));
  const begin = calls.find((c) => c.op === 'begin');
  assert.equal(begin.kind, 'video'); assert.equal(begin.mime, 'video/mp4'); assert.equal(begin.size, 20 * MB); assert.equal(begin.name, '示範異音.mp4'); assert.match(begin.sha256, /^[0-9a-f]{64}$/);
  const parts = calls.filter((c) => c.op === 'part');
  assert.equal(parts.length, 114); assert.equal(parts[0].n, 0); assert.equal(parts[113].n, 113);
  assert.ok(parts.every((p) => p.b64len <= 245760), '每段 base64 ≤245,760 字');
  assert.deepEqual(prog[prog.length - 1], [114, 114]); assert.ok(prog.some((p) => p[0] === 37 && p[1] === 114), '進度「上傳中 37／114」這種長度有逐段更新');
  assert.deepEqual(calls.map((c) => c.op).filter((o, i, a) => i === 0 || o !== a[i - 1]), ['begin', 'part', 'end']);
  const s = store[r.id];
  assert.ok(s.bytes.equals(Buffer.from(f._u)), '送出去的位元組與原檔相同（不壓縮、不轉檔）');
});
await t('上傳 mov（大寫 .MOV）：mime＝video/quicktime；沒有副檔名的檔補上 .mp4；小影片（單段）走 op=one 但 kind 仍是 video', async () => {
  setF(); store = {};
  const r1 = await F.uploadFile(mkFile('IMG_0001.MOV', 'video/quicktime', 400000), { kind: 'media' });
  assert.equal(r1.ok, true, JSON.stringify(r1));
  const b = calls.find((c) => c.op === 'begin'); assert.equal(b.mime, 'video/quicktime'); assert.equal(b.name, 'IMG_0001.MOV');
  calls = [];
  const r2 = await F.uploadFile(mkFile('clip', 'video/mp4', 3000), { kind: 'media' });
  assert.equal(r2.ok, true, JSON.stringify(r2));
  assert.deepEqual(calls.map((c) => c.op), ['one']); assert.equal(calls[0].kind, 'video'); assert.equal(calls[0].mime, 'video/mp4'); assert.equal(calls[0].name, 'clip.mp4');
});
await t('照片走 media 框仍壓成 JPEG（kind=photo）；doc 框的 PDF 不受影響', async () => {
  setF(); store = {};
  let compressed = 0;
  F.__set({ compress: async () => { compressed += 1; return { arrayBuffer: async () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]).buffer, size: 9 }; } });
  const r = await F.uploadFile({ name: 'a.jpg', type: 'image/jpeg', size: 900000, arrayBuffer: async () => new ArrayBuffer(0) }, { kind: 'media' });
  assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(compressed, 1);
  assert.equal(calls[0].op, 'one'); assert.equal(calls[0].kind, 'photo'); assert.equal(calls[0].mime, 'image/jpeg');
  calls = [];
  const d = await F.uploadFile(mkFile('平面圖.pdf', 'application/pdf', 450000), { kind: 'doc' });
  assert.equal(d.ok, true); assert.equal(calls.find((c) => c.op === 'begin').kind, 'doc');
});
await t('影片超過 20MB：uploadFile 直接擋（precheck），不連線；doc／photo 框收到影片也擋', async () => {
  setF(); store = {};
  const r = await F.uploadFile(mkFile('a.mp4', 'video/mp4', 21 * MB), { kind: 'media' });
  assert.equal(r.ok, false); assert.equal(r.final, true); assert.ok(r.error.includes('影片太大（上限 20MB），請剪短一點再傳'));
  const r2 = await F.uploadFile(mkFile('a.mp4', 'video/mp4', 1000), { kind: 'doc' });
  assert.equal(r2.ok, false); assert.equal(r2.final, true);
  assert.equal(calls.length, 0, '一個請求都沒送');
});
await t('中途斷線：回 session、白話；重傳只補沒送到的段（不重新 begin）；全部補完 end 成功、內容相同', async () => {
  setF(); store = {};
  let cut = true;
  setF((name, body) => { if (cut && body.op === 'part' && body.n === 60) throw new Error('offline'); return null; });
  const f = mkFile('a.mp4', 'video/mp4', 12 * MB);
  const r1 = await F.uploadFile(f, { kind: 'media' });
  assert.equal(r1.ok, false); assert.ok(r1.session && /網路/.test(r1.error), r1.error); assert.equal(r1.failedPart, 60);
  cut = false; calls = [];
  const r2 = await F.uploadFile(f, { kind: 'media', session: r1.session });
  assert.equal(r2.ok, true, JSON.stringify(r2));
  const again = calls.filter((c) => c.op === 'part').map((c) => c.n);
  assert.equal(Math.min(...again), 60, '前 60 段不重送'); assert.ok(calls.every((c) => c.op !== 'begin'));
  assert.ok(store[r2.id].bytes.equals(Buffer.from(f._u)));
});
await t('節流：114 段會等好幾輪（假時鐘記到睡了 ≥ 一分鐘；影片的每分鐘 40 段另見「影片節流」那一則）', async () => {
  setF(); store = {};
  const slept = [];
  F.__set({ sleep: async (ms) => { slept.push(ms); clock += ms; } });
  const r = await F.uploadFile(mkFile('a.mp4', 'video/mp4', 20 * MB), { kind: 'media' });
  assert.equal(r.ok, true);
  assert.ok(slept.reduce((a, b) => a + b, 0) >= 55000, '傳 114 段至少要花一分鐘左右：' + slept.length);
});
await t('伺服器的錯誤對影片講白話：file_too_large／file_invalid／quota／disk_full；影片不套用照片的字', async () => {
  for (const [code, re] of [['file_too_large', /影片太大（上限 20MB），請剪短一點再傳/], ['file_invalid', /這支影片格式不對（只收 mp4、mov）/], ['quota', /今天上傳的檔案已達上限/], ['disk_full', /伺服器空間不足/]]) {
    setF((name, body) => (body.op === 'begin' ? { status: 200, json: async () => ({ ok: false, error: code }) } : null)); store = {};
    const r = await F.uploadFile(mkFile('a.mp4', 'video/mp4', 400000), { kind: 'media' });
    assert.equal(r.ok, false); assert.equal(r.code, code); assert.match(r.error, re, code);
  }
  setF((name, body) => (body.op === 'begin' ? { status: 200, json: async () => ({ ok: false, error: 'file_invalid' }) } : null)); store = {};
  const d = await F.uploadFile(mkFile('a.pdf', 'application/pdf', 400000), { kind: 'doc' });
  assert.equal(d.error, '這個檔案格式不對或已經損壞，換一個檔再試', 'PDF 的白話不變');
});
await t('試跑模式（?dryrun=1）：影片也只回假檔號、不送出', async () => {
  setF(); F.__set({ dry: true });
  const r = await F.uploadFile(mkFile('a.mp4', 'video/mp4', 400000), { kind: 'media' });
  assert.equal(r.ok, true); assert.match(r.id, /^E-DRYRUN/); assert.equal(calls.length, 0);
  F.__set({ dry: false });
});

const EXPIRED_TEXT = '這個檔案放太久沒傳完，已經取消。請按「重傳這張」，會從頭開始傳。';
const expired = () => ({ status: 200, json: async () => ({ ok: false, error: 'upload_expired' }) });
await t('mini 回 upload_expired（分段、end、補缺段三處）：白話、清掉舊階段；同一個 session 再按一次＝重新 begin、從第 0 段整支重傳（不用重選檔）', async () => {
  let n = 0;
  const cases = [
    ['分段', (name, body) => (body.op === 'part' && body.n === 3 ? expired() : null)],
    ['end', (name, body) => (body.op === 'end' ? expired() : null)],
    ['補缺段', (name, body) => {
      if (body.op === 'end') return { status: 200, json: async () => ({ ok: false, error: 'parts_missing', missing: [2] }) };
      return body.op === 'part' && body.n === 2 && (n += 1) > 1 ? expired() : null;
    }]
  ];
  for (const [label, hook] of cases) {
    setF(hook); store = {};
    const f = mkFile('a.mp4', 'video/mp4', 1 * MB);
    const r1 = await F.uploadFile(f, { kind: 'media' });
    assert.equal(r1.ok, false, label); assert.equal(r1.code, 'upload_expired', label); assert.equal(r1.error, EXPIRED_TEXT, label);
    assert.equal(r1.session.id, '', label + '：舊階段丟掉'); assert.deepEqual(r1.session.sent, {}, label + '：已送段的紀錄清掉');
    setF();
    const r2 = await F.uploadFile(f, { kind: 'media', session: r1.session });
    assert.equal(r2.ok, true, label + ' ' + JSON.stringify(r2));
    assert.equal(calls[0].op, 'begin', label);
    assert.deepEqual(calls.filter((c) => c.op === 'part').map((c) => c.n), [0, 1, 2, 3, 4, 5], label);
    assert.ok(store[r2.id].bytes.equals(Buffer.from(f._u)), label);
  }
});

/* ═════════════ 3. 上傳框：uploadBox 的 HTML、uploader 的規則 ═════════════ */
await t('uploadBox：其他種類（photo／doc／預設）的 HTML 與改動前一字不變；media 才多 data-kind="media" 與 data-max-video', () => {
  const before = fs.readFileSync(new URL('./fixtures/eng-uploadbox-before.txt', import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const cases = [
    ['拍照或選照片', '至少附一張，一次可以多張', 'photos', { kind: 'photo', camera: true }],
    ['拍照或選照片', '現場的狀況', 'photos', { accept: 'image/*', kind: 'photo' }],
    ['拍照或選檔案', 'x', 'files', { kind: 'doc' }],
    ['選圖面檔案或拍照', 'x', 'files', { multi: false, kind: 'doc' }],
    ['a', 'b', 'c'],
    ['a', undefined, undefined, undefined]
  ];
  cases.forEach((c, i) => assert.equal(U.uploadBox(...c), before[i], `第 ${i + 1} 組`));
  const m = U.uploadBox('x', 'y', 'photos', { kind: 'media', accept: 'image/*,video/mp4,video/quicktime', maxVideo: 3 });
  assert.ok(m.includes('data-kind="media"') && m.includes('data-max-video="3"') && m.includes('accept="image/*,video/mp4,video/quicktime"') && !m.includes('capture='));
  assert.ok(!U.uploadBox('x', 'y', 'photos', { kind: 'photo', maxVideo: 3 }).includes('data-max-video'), '非 media 的框就算傳 maxVideo 也不加');
});
await t('整個前端只有報修建單那一個上傳框收影片：掃所有模組的 uploadBox(...) 呼叫，kind media 恰一個、其餘都是 photo／doc 且 accept 不含 video', () => {
  const dir = new URL('../modules/', import.meta.url);
  const hits = [];
  for (const m of fs.readdirSync(dir)) {
    const md = new URL(`../modules/${m}/`, import.meta.url);
    if (!fs.statSync(md).isDirectory()) continue;
    for (const f of fs.readdirSync(md)) {
      if (!/\.js$/.test(f)) continue;
      const src = fs.readFileSync(new URL(`../modules/${m}/${f}`, import.meta.url), 'utf8');
      for (const x of src.match(/uploadBox\(('[^']*'|`[^`]*`|"[^"]*"|[^,()])+,[^\n]*\)\)?/g) || []) hits.push({ file: `${m}/${f}`, call: x });
    }
  }
  const media = hits.filter((h) => /kind: 'media'/.test(h.call));
  assert.equal(media.length, 1, JSON.stringify(media)); assert.equal(media[0].file, 'eng-repair/forms.js');
  const others = hits.filter((h) => !/kind: 'media'/.test(h.call) && !/export function uploadBox/.test(h.call));
  assert.ok(others.length >= 8, '其他上傳框都還在：' + others.length);
  for (const h of others) assert.ok(!/video/.test(h.call), `${h.file} 不該收影片：${h.call}`);
  const all = ['eng-shared/forms.js', 'eng-repair/forms.js'].map((f) => fs.readFileSync(new URL(`../modules/${f}`, import.meta.url), 'utf8')).join('\n');
  assert.equal((all.match(/video\/mp4/g) || []).length, 1, '整份表單程式裡 video/mp4 只出現在 REPAIR_ACCEPT 一處');
  assert.ok(/export const REPAIR_ACCEPT = 'image\/\*,video\/mp4,video\/quicktime'/.test(all));
});

/* 迷你 DOM 上跑真的 uploader：模擬選檔事件 */
installDocument();
El.prototype.addEventListener = function (type, fn) { (this._h || (this._h = {}))[type] = fn; };
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 20));
const until = async (fn) => { for (let i = 0; i < 400; i += 1) { if (fn()) return true; await tick(5); } return false; };
function mkBox(html) {
  const root = parse(html);
  const box = root.querySelector('.eng-up');
  const rejects = [];
  Up.mount(box, () => {}, (name, why) => rejects.push([name, why]));
  const pick = async (files) => { const input = box.querySelector('.eng-up-file'); input.files = files; input._h.change(); await tick(5); await until(() => Up.status(root).busy === 0); await tick(5); };
  return { box, root, rejects, pick };      // status 要吃「裡面有 .eng-up 的容器」（表單的 box），所以回 root 一起給
}
await t('上傳框（media，最多 3 支）：3 支影片＋1 張照片都進得去；第 4 支被擋並說「影片最多 3 支」；照片不受影片數量限制', async () => {
  setF(); store = {};
  F.__set({ compress: async () => ({ arrayBuffer: async () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]).buffer, size: 9 }) });
  const { box, root, rejects, pick } = mkBox(U.uploadBox('x', 'y', 'photos', { kind: 'media', accept: Forms.REPAIR_ACCEPT, maxVideo: 3 }));
  await pick([mkFile('1.mp4', 'video/mp4', 3000), mkFile('2.mov', 'video/quicktime', 3000), mkFile('3.mp4', 'video/mp4', 3000)]);
  assert.equal(rejects.length, 0); assert.equal(box._up.items.length, 3);
  await pick([mkFile('4.mp4', 'video/mp4', 3000)]);
  assert.equal(rejects.length, 1); assert.equal(rejects[0][0], '4.mp4'); assert.match(rejects[0][1], /影片最多 3 支/);
  assert.equal(box._up.items.length, 3, '第 4 支沒有佔一列');
  await pick([{ name: 'p.jpg', type: 'image/jpeg', size: 5000, arrayBuffer: async () => new ArrayBuffer(0) }]);
  assert.equal(rejects.length, 1); assert.equal(box._up.items.length, 4, '照片照加');
  const st = Up.status(root);
  assert.deepEqual([st.ok, st.photoOk, st.videoOk, st.fail, st.busy], [4, 1, 3, 0, 0]);
  assert.ok(calls.filter((c) => c.kind === 'video').length >= 3 && calls.filter((c) => c.kind === 'photo').length === 1);
});
await t('上傳框：影片超過 20MB 選檔當下就擋（白話、不佔一列、不送出）；只有影片時 photoOk＝0（建單仍缺照片）；影片的列顯示檔名與大小', async () => {
  setF(); store = {};
  const { box, root, rejects, pick } = mkBox(U.uploadBox('x', 'y', 'photos', { kind: 'media', accept: Forms.REPAIR_ACCEPT, maxVideo: 3 }));
  await pick([mkFile('大.mp4', 'video/mp4', 21 * MB, 3)]);
  assert.equal(rejects.length, 1); assert.match(rejects[0][1], /影片太大（上限 20MB），請剪短一點再傳/); assert.equal(box._up.items.length, 0); assert.equal(calls.length, 0);
  await pick([mkFile('小.mp4', 'video/mp4', 2.5 * MB | 0)]);
  const st = Up.status(root);
  assert.deepEqual([st.ok, st.photoOk, st.videoOk], [1, 0, 1]);
  const list = box.querySelector('.eng-up-list');
  assert.ok(String(list.innerHTML).includes('小.mp4') && String(list.innerHTML).includes('影片 · 2.5 MB') && String(list.innerHTML).includes('已上傳'), String(list.innerHTML));
});
await t('上傳中顯示「上傳中 37／114（32%）」；影片的列提醒傳完前留在這一頁；失敗的列可重傳並說明', async () => {
  const stuck = [{ state: 'up', name: 'a.mp4', type: 'video/mp4', size: 20 * MB, sent: 37, total: 114 }, { state: 'fail', name: 'b.mp4', type: 'video/mp4', size: 3 * MB, err: '網路不穩，沒傳上去。按「重傳這張」會接著傳，不用重來' }];
  const { box } = mkBox(U.uploadBox('x', 'y', 'photos', { kind: 'media', accept: Forms.REPAIR_ACCEPT, maxVideo: 3 }));
  box._up.items = stuck;
  // draw 是 uploader 內部函式：用 restore 的路徑重畫一次（restore 會把非 ok 的列改成「重新選檔」，所以這裡直接觸發 change 事件重畫）
  const input = box.querySelector('.eng-up-file'); input.files = []; input._h.change(); await tick();
  const html = String(box.querySelector('.eng-up-list').innerHTML);
  assert.ok(html.includes('上傳中 37／114（32%）') && html.includes('傳完前請留在這一頁') && html.includes('影片 · 20 MB'), html);
  assert.ok(html.includes('data-up-retry="1"') && html.includes('重傳這張') && html.includes('網路不穩'));
});
await t('上傳框遇到 upload_expired：那一列寫白話；按「重傳這張」直接從頭傳成功，不跳選檔', async () => {
  setF((name, body) => (body.op === 'end' ? expired() : null)); store = {};
  const { box, root, pick } = mkBox(U.uploadBox('x', 'y', 'photos', { kind: 'media', accept: Forms.REPAIR_ACCEPT, maxVideo: 3 }));
  await pick([mkFile('a.mp4', 'video/mp4', 1 * MB)]);
  assert.equal(box._up.items[0].state, 'fail'); assert.equal(box._up.items[0].err, EXPIRED_TEXT);
  setF();
  let picked = 0;
  box.querySelector('.eng-up-file').click = () => { picked += 1; };
  box._h.click({ target: { closest: (sel) => (sel === '[data-up-retry]' ? { getAttribute: () => '0' } : null) } });
  assert.ok(await until(() => Up.status(root).ok === 1), JSON.stringify(box._up.items[0]));
  assert.equal(picked, 0, '檔案還在記憶體，不用重選');
  assert.equal(calls[0].op, 'begin');
});
await t('其他上傳框（photo、doc）選到影片：被擋、講白話，不佔一列', async () => {
  setF(); store = {};
  for (const kind of ['photo', 'doc']) {
    const { box, rejects, pick } = mkBox(U.uploadBox('x', 'y', 'photos', { kind }));
    await pick([mkFile('a.mp4', 'video/mp4', 3000)]);
    assert.equal(rejects.length, 1, kind); assert.match(rejects[0][1], /影片請到報修單/); assert.equal(box._up.items.length, 0);
  }
  assert.equal(calls.length, 0);
});

/* ═════════════ 4. 報修建單表單 ═════════════ */
await t('報修建單的上傳框：照片或影片（media）、accept＝照片＋mp4＋mov、不加 capture（手機才能從相簿選影片）、提示「可附照片，或最多 3 支影片（每支 20MB 以內）」、最多 3 支', () => {
  const src = fs.readFileSync(new URL('../modules/eng-repair/forms.js', import.meta.url), 'utf8');
  assert.ok(src.includes("可附照片，或最多 3 支影片（每支 20MB 以內）"));
  assert.ok(!src.includes('影片這一輪先不收'));
  const m = /const reqFields = [^\n]*/.exec(src)[0];
  assert.ok(/kind: 'media'/.test(m) && /accept: REPAIR_ACCEPT/.test(m) && /maxVideo: 3/.test(m) && !/camera: true/.test(m), m);
  assert.equal(Forms.REPAIR_ACCEPT, 'image/*,video/mp4,video/quicktime');
});
await t('建單「還缺什麼」：只有影片沒有照片 → 還沒附照片；照片 1 張＋影片 → 齊了；舊的 up 物件（沒有 photoOk）照 ok 算', () => {
  const def = Forms.FORMS['rp-new'];
  const env = { v: { today: '2027-01-12' } };
  const v = { site: 'U:demo-zb', title: '冷藏櫃有異音', reported_on: '2027-01-10' };
  assert.equal(def.missing(v, {}, { ok: 1, photoOk: 0, videoOk: 1 }, null, env), '還沒附照片（至少 1 張）');
  assert.equal(def.missingAt(v, {}, { ok: 1, photoOk: 0, videoOk: 1 }, null, env), 'photos');
  assert.equal(def.missing(v, {}, { ok: 2, photoOk: 1, videoOk: 1 }, null, env), '');
  assert.equal(def.missing(v, {}, { ok: 1 }, null, env), '');
  assert.equal(def.missing(v, {}, { ok: 0 }, null, env), '還沒附照片（至少 1 張）');
});
await t('報修編輯、完工照、補充備註、報價單：上傳框都不收影片（accept 與行為不變）', () => {
  const src = fs.readFileSync(new URL('../modules/eng-repair/forms.js', import.meta.url), 'utf8');
  const boxes = src.match(/uploadBox\([^\n]*\)\)/g) || [];
  assert.ok(boxes.length >= 3);
  for (const b of boxes) if (!/kind: 'media'/.test(b)) assert.ok(!/video|media/.test(b), b);
  assert.ok(/noPhoto: true/.test(src), '修改報修單沒有照片格');
});

/* ═════════════ 5. 看影片 ═════════════ */
await t('畫面上的「看影片」按鈕：data-act 仍是 rp-openfile，多一個 data-video（走頁內播放器）；報價單檔案的按鈕沒有 data-video', () => {
  const src = fs.readFileSync(new URL('../modules/eng-repair/screens.js', import.meta.url), 'utf8');
  assert.ok(/const vidBtn = [^\n]*data-act="rp-openfile" data-video="1"/.test(src));
  assert.equal((src.match(/map\(vidBtn\)/g) || []).length, 2, '處理紀錄與詳情頁兩處都用它');
  const docBtn = /data-act="rp-openfile" data-id="\$\{E\(f\.id\)\}">\$\{U\.icon\.file\}/.test(src);
  assert.ok(docBtn, '文件的按鈕照舊（沒有 data-video）');
  const idx = fs.readFileSync(new URL('../modules/eng-repair/index.js', import.meta.url), 'utf8');
  assert.ok(/hasAttribute\('data-video'\)\) await Player\.openVideo\(ctx,/.test(idx) && /Player\.closePlayer\(\)/.test(idx), 'index.js 接上播放器、離開模組時關掉');
});
function fakeCtx() {
  const c = { dialogs: [], ui: { dialog(o) { let res; const p = new Promise((r) => { res = r; }); p.close = (v) => res(v === undefined ? null : v); c.dialogs.push({ o, p }); return p; } } };
  return c;
}
const urlSpy = () => {
  const real = { c: URL.createObjectURL, r: URL.revokeObjectURL }; const created = []; const revoked = [];
  URL.createObjectURL = (b) => { const u = real.c.call(URL, b); created.push(u); return u; };
  URL.revokeObjectURL = (u) => { revoked.push(u); return real.r.call(URL, u); };
  return { created, revoked, restore() { URL.createObjectURL = real.c; URL.revokeObjectURL = real.r; } };
};
await t('頁內播放器：先跳出對話框、顯示「讀取影片中… 2／3」；讀完換成 <video controls playsinline> 用 blob 網址；關閉時暫停、拆掉 src、收 blob 網址、放掉記憶體（下次重新讀）', async () => {
  setF(); store = {};
  const vid = Buffer.from(bytesFor(2.5 * MB | 0, 9));
  store.EVID00000001 = { meta: {}, bytes: vid, mime: 'video/quicktime' };
  const spy = urlSpy();
  try {
    const ctx = fakeCtx();
    const gate = {}; let release;
    gate.p = new Promise((r) => { release = r; });
    setF((name, body) => (name === 'eng-file-get' && body.part === 2 ? gate.p.then(() => null) : null));
    const done = Player.openVideo(ctx, 'EVID00000001');
    await until(() => ctx.dialogs.length === 1);
    const d = ctx.dialogs[0];
    assert.equal(d.o.title, '報修影片'); assert.deepEqual(d.o.actions.map((a) => a.label), ['關閉']);
    const msg = d.o.body.querySelector('[data-role="rp-video-msg"]');
    assert.ok(await until(() => /讀取影片中… 2／3/.test(msg.textContent)), '讀取中的狀態：' + msg.textContent);
    assert.equal(d.o.body.querySelector('video'), null, '還沒讀完不放播放器');
    release();
    assert.ok(await until(() => d.o.body.querySelector('video')), '讀完出現 video');
    const v = d.o.body.querySelector('video');
    assert.ok(v.hasAttribute('controls') && v.hasAttribute('playsinline') && v.hasAttribute('webkit-playsinline'));
    assert.equal(spy.created.length, 1); assert.equal(v.getAttribute('src'), spy.created[0]); assert.match(spy.created[0], /^blob:/);
    assert.equal(d.o.body.querySelector('[data-role="rp-video-msg"]'), null, '讀取中那句收掉了');
    const reads = calls.filter((c) => c.name === 'eng-file-get').length; assert.equal(reads, 3);
    v.pause = () => { v._paused = true; }; v.load = () => { v._loaded = true; };
    d.p.close('close');
    await done;
    assert.equal(v._paused, true); assert.equal(v.getAttribute('src'), null, 'src 拆掉'); assert.deepEqual(spy.revoked, spy.created, 'blob 網址收掉');
    setF(); calls = [];
    const again = Player.openVideo(fakeCtx(), 'EVID00000001');
    await tick(60);
    assert.equal(calls.filter((c) => c.name === 'eng-file-get').length >= 1, true, '關掉後記憶體放掉，再開是重新讀');
    Player.closePlayer(); await again;
  } finally { spy.restore(); }
});
await t('播放器：還在讀的時候關掉 → 讀完不產生 blob 網址、不放播放器；離開模組（closePlayer）也關得掉；讀不到顯示白話', async () => {
  setF(); store = {};
  store.EVID00000002 = { meta: {}, bytes: Buffer.from(bytesFor(1000, 1)), mime: 'video/mp4' };
  const spy = urlSpy();
  try {
    let release; const gate = new Promise((r) => { release = r; });
    setF((name) => (name === 'eng-file-get' ? gate.then(() => null) : null));
    const ctx = fakeCtx();
    const done = Player.openVideo(ctx, 'EVID00000002');
    await until(() => ctx.dialogs.length === 1);
    Player.closePlayer();                       // 離開模組
    release(); await done; await tick(30);
    assert.equal(spy.created.length, 0); assert.equal(ctx.dialogs[0].o.body.querySelector('video'), null);
    // 讀不到
    setF(); store = {};
    const ctx2 = fakeCtx();
    const d2 = Player.openVideo(ctx2, 'E' + 'Z'.repeat(11));
    await until(() => ctx2.dialogs.length === 1);
    const msg = ctx2.dialogs[0].o.body.querySelector('[data-role="rp-video-msg"]');
    assert.ok(await until(() => /沒有權限|讀不到/.test(msg.textContent)), msg.textContent);
    assert.equal(ctx2.dialogs[0].o.body.querySelector('video'), null);
    Player.closePlayer(); await d2;
  } finally { spy.restore(); }
});
await t('播放器：瀏覽器播不出來（video error）→ 白話說明＋「下載這支影片」連結（mov 副檔名 .mov）', async () => {
  setF(); store = {};
  store.EVID00000003 = { meta: {}, bytes: Buffer.from(bytesFor(5000, 2)), mime: 'video/quicktime' };
  const spy = urlSpy();
  try {
    const ctx = fakeCtx();
    const done = Player.openVideo(ctx, 'EVID00000003');
    await until(() => ctx.dialogs.length === 1);
    const body = ctx.dialogs[0].o.body;
    assert.ok(await until(() => body.querySelector('video')));
    body.querySelector('video')._h.error();
    const a = body.querySelector('[data-role="rp-video-dl"]');
    assert.ok(a && a.getAttribute('download') === '報修影片.mov' && a.getAttribute('href') === spy.created[0]);
    assert.match(body.querySelector('[data-role="rp-video-msg"]').textContent, /播不出來/);
    Player.closePlayer(); await done;
  } finally { spy.restore(); }
});

/* ═════════════ 3. 2026-12-26 審查後小修：影片上傳放慢、讀回加間隔與 429 重試、可中止 ═════════════ */
/** 跑一次上傳，回「每個請求送出時的（假）時間」 */
async function stampsOf(file, opts) {
  const times = [];
  setF(() => { times.push(clock); return null; }); store = {};
  F.__set({ sleep: async (ms) => { clock += ms; } });
  const r = await F.uploadFile(file, opts);
  assert.equal(r.ok, true, JSON.stringify(r));
  return times;
}
await t('影片節流：每分鐘最多 40 個請求（任一個請求與它前面第 40 個至少差 60 秒）；常數 VIDEO_PUT_PER_MIN＝40', async () => {
  assert.equal(F.VIDEO_PUT_PER_MIN, 40);
  const ts = await stampsOf(mkFile('a.mp4', 'video/mp4', 8 * MB), { kind: 'media' });
  assert.ok(ts.length >= 48, '8MB＝begin＋46 段＋end：' + ts.length);
  assert.ok(ts[39] - ts[0] < 60000, '前 40 個一起送，不會一開始就乾等');
  for (let i = 40; i < ts.length; i += 1) assert.ok(ts[i] - ts[i - 40] >= 60000, `第 ${i} 個請求離前面第 40 個不到 60 秒`);
  assert.ok(ts[40] - ts[0] >= 60000, '第 41 個要等一輪');
});
await t('照片與 PDF 的節流不變：仍是每分鐘 80（PARTS_PER_MIN＝80，第 41 個請求不用等、第 81 個才等）', async () => {
  assert.equal(F.PARTS_PER_MIN, 80);
  const ts = await stampsOf(mkFile('大圖面.pdf', 'application/pdf', 16 * MB), { kind: 'doc', limits: { docMax: 30 * MB } });
  assert.ok(ts.length >= 90, '16MB PDF＝begin＋88 段＋end：' + ts.length);
  assert.ok(ts[79] - ts[0] < 60000 && ts[40] - ts[0] < 60000, '前 80 個一起送');
  for (let i = 80; i < ts.length; i += 1) assert.ok(ts[i] - ts[i - 80] >= 60000, `第 ${i} 個請求離前面第 80 個不到 60 秒`);
  assert.ok(ts[80] - ts[0] >= 60000, '第 81 個要等一輪');
});
await t('影片單段小檔（op=one）也走 40 的額度；照片 op=one 走 80（單段先後送 41 個，影片第 41 個要等、照片不用）', async () => {
  const run = async (mk, kind) => {
    const times = []; setF(() => { times.push(clock); return null; }); store = {};
    F.__set({ sleep: async (ms) => { clock += ms; }, compress: async () => ({ arrayBuffer: async () => new Uint8Array([0xff, 0xd8, 1, 2, 3, 0xff, 0xd9]).buffer, size: 7 }) });
    for (let i = 0; i < 41; i += 1) { const r = await F.uploadFile(mk(i), { kind }); assert.equal(r.ok, true, JSON.stringify(r)); }
    return times;
  };
  const v = await run((i) => mkFile(`v${i}.mp4`, 'video/mp4', 3000, i), 'media');
  assert.ok(v[40] - v[0] >= 60000, '影片第 41 個要等');
  const p = await run((i) => ({ name: `p${i}.jpg`, type: 'image/jpeg', size: 900000, arrayBuffer: async () => new ArrayBuffer(0) }), 'media');
  assert.ok(p[40] - p[0] < 60000, '照片第 41 個不用等');
});
/* 讀回 */
const MULTI = (id, n) => { store[id] = { meta: {}, bytes: Buffer.from(bytesFor(n, 5)), mime: 'video/mp4' }; return id; };
const busy429 = () => ({ status: 429, json: async () => ({}) });
await t('讀回多段：前 5 段不隔、第 6 段起每段隔 1 秒（每分鐘 ≤60 段）；5MB 以內與單段小檔一秒都不等', async () => {
  F.revokeAll(); setF(); store = {};
  const slept = []; F.__set({ sleep: async (ms) => { slept.push(ms); clock += ms; } });
  const r = await F.readFile(MULTI('EMULTI000001', 7.5 * MB | 0));
  assert.equal(r.ok, true); assert.equal(calls.filter((c) => c.name === 'eng-file-get').length, 8);
  assert.deepEqual(slept, [F.READ_GAP_MS, F.READ_GAP_MS, F.READ_GAP_MS]); assert.equal(F.READ_GAP_MS, 1000); assert.equal(F.READ_FREE_PARTS, 5);
  F.revokeAll(); calls = []; slept.length = 0;
  const small = await F.readFile(MULTI('EMULTI000003', 2.5 * MB | 0));
  assert.equal(small.ok, true); assert.equal(calls.filter((c) => c.name === 'eng-file-get').length, 3);
  assert.deepEqual(slept, [], '3 段的檔（約 2.5MB）不該多等');
  F.revokeAll(); calls = []; slept.length = 0;
  const one = await F.readFile(MULTI('EMULTI000002', 4000));
  assert.equal(one.ok, true); assert.deepEqual(slept, [], '單段不等'); assert.equal(calls.length, 1);
});
await t('讀回遇 429：退避 2、4 秒後成功；等的時候進度回報 busy（播放器顯示「系統忙碌，稍等再試…」）；內容與原檔相同', async () => {
  F.revokeAll(); let n = 0;
  setF((name) => (name === 'eng-file-get' && (n += 1) <= 2 ? busy429() : null)); store = {};
  const slept = []; F.__set({ sleep: async (ms) => { slept.push(ms); clock += ms; } });
  const id = MULTI('EBUSY0000001', 2.5 * MB | 0); const prog = [];
  const r = await F.readFile(id, (p) => prog.push(p));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(slept.slice(0, 2), [2000, 4000]);
  assert.equal(prog.filter((p) => p.busy).length, 2); assert.deepEqual(prog[prog.length - 1], { got: 3, total: 3 });
  assert.equal(Buffer.from(await r.blob.arrayBuffer()).equals(store[id].bytes), true);
});
await t('讀回遇 429 一直不好：共試 5 次（等 2、4、8、16 秒）後才回原本的白話錯誤；失敗不留在快取（下次重新讀）', async () => {
  F.revokeAll(); setF((name) => (name === 'eng-file-get' ? busy429() : null)); store = {};
  const slept = []; F.__set({ sleep: async (ms) => { slept.push(ms); clock += ms; } });
  const r = await F.readFile(MULTI('EBUSY0000002', 4000));
  assert.equal(r.ok, false); assert.equal(r.error, '讀不到這個檔案，稍後再試');
  assert.equal(calls.filter((c) => c.name === 'eng-file-get').length, 5); assert.deepEqual(slept, [2000, 4000, 8000, 16000]);
  setF(); calls = [];
  const again = await F.readFile('EBUSY0000002');
  assert.equal(again.ok, true, '快取沒有留著失敗'); assert.equal(calls.length, 1);
});
await t('讀回中止：退避等待中被中止 → 睡醒後不再發請求、回 aborted、不留快取；一開始就中止則一個請求都不送', async () => {
  F.revokeAll(); setF((name) => (name === 'eng-file-get' ? busy429() : null)); store = {};
  const ac = new AbortController();
  F.__set({ sleep: async (ms) => { clock += ms; if (ms === 4000) ac.abort(); } });
  const r = await F.readFile(MULTI('EABORT000001', 4000), null, { signal: ac.signal });
  assert.equal(r.ok, false); assert.equal(r.aborted, true);
  assert.equal(calls.filter((c) => c.name === 'eng-file-get').length, 2, '中止後沒有第 3 次請求');
  setF(); calls = [];
  const ac2 = new AbortController(); ac2.abort();
  const r2 = await F.readFile('EABORT000002', null, { signal: ac2.signal });
  assert.equal(r2.aborted, true); assert.equal(calls.length, 0);
});
await t('播放器：關掉就中止讀回——429 退避中關閉，之後不再發請求，也不產生 blob 網址', async () => {
  F.revokeAll(); store = {}; MULTI('EPLAY0000001', 2.5 * MB | 0);
  setF((name) => (name === 'eng-file-get' ? busy429() : null));
  const waits = []; let wake;
  const hold = new Promise((r) => { wake = r; });
  F.__set({ sleep: async (ms) => { waits.push(ms); await hold; } });
  const spy = urlSpy();
  try {
    const ctx = fakeCtx();
    const done = Player.openVideo(ctx, 'EPLAY0000001');
    await until(() => ctx.dialogs.length === 1);
    const msg = ctx.dialogs[0].o.body.querySelector('[data-role="rp-video-msg"]');
    assert.ok(await until(() => /系統忙碌，稍等再試/.test(msg.textContent)), msg.textContent);
    const before = calls.filter((c) => c.name === 'eng-file-get').length;
    Player.closePlayer(); wake(); await done; await tick(40);
    assert.equal(calls.filter((c) => c.name === 'eng-file-get').length, before, '關掉後沒有新請求');
    assert.equal(spy.created.length, 0);
  } finally { spy.restore(); }
});
await t('forms.js 的「從廠商名單挑」：樣式檔有 .eng-vpick 間距，表單 HTML 本身不加 style（條件不成立時與主線一字不差）', () => {
  const css = fs.readFileSync(new URL('../modules/eng-shared/style.js', import.meta.url), 'utf8');
  assert.ok(/\.eng-vpick\{margin-top:8px\}/.test(css));
  assert.ok(!/eng-vpick[^`]*style=/.test(fs.readFileSync(new URL('../modules/eng-shared/forms.js', import.meta.url), 'utf8')));
});

console.log(`eng-files-video：通過 ${passed}、失敗 ${failed}`);
for (const f of failures) { console.error('FAIL ' + f.name + '\n  ' + (f.err && f.err.stack ? f.err.stack.split('\n').slice(0, 16).join('\n  ') : f.err)); }
process.exit(failed ? 1 : 0);
