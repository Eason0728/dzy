// test/e2e/eng_backend.mjs —— 工程部門（新店工程／文件圖面）e2e 用的本機測試後端（2026-12-25）。
// 跑的是「真的」Eng.gs＋EngCalc.gs＋EngFiles.gs（載進 node vm，做法同 test/eng-world.mjs）；Mac mini 上的 svc 路由 eng-file-put／eng-file-get
// 這裡用記憶體版本重做（分段、sha256、parts_missing、授權都走真的 engFileAuthorize_／engFileRegister_／engFileCommit_／engFileCanRead_）。
// 只聽 127.0.0.1；全部假資料。用法：node test/e2e/eng_backend.mjs（PORT 預設 8846；ENG_NO_SETUP=1 不先初始化）。
// 單元測試可 import（world、put、get）；只有直接執行才開 HTTP。另有測試專用入口：POST /__test/today {date}（調假時鐘）、POST /__test/rate {n}（接下來 n 次 part 回 429）。

'use strict';

import http from 'node:http';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { buildWorld } from '../eng-world.mjs';

const PORT = Number(process.env.PORT || 8846);
const w = buildWorld();
const { sb } = w;
if (!process.env.ENG_NO_SETUP) {
  const r = w.post('engSetup', {}, w.admin);
  if (!r.ok) throw new Error('engSetup 失敗 ' + JSON.stringify(r));
}

const store = new Map();          // 檔號 → { buf, mime }
const putting = new Map();        // 檔號 → { parts: Map(n→Buffer), size, sha, owner, meta }
const state = { rate: 0, today: '' };
const PART = 184320;
const ok = (data) => ({ ok: true, data });
const bad = (error, extra) => Object.assign({ ok: false, error }, extra || {});
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

function put(b) {
  const a = sb.engFileAuthorize_(b.token);
  if (!a.ok) return bad(a.error);
  const owner = a.owner;
  if (b.op === 'one') {
    const buf = Buffer.from(String(b.b64 || ''), 'base64');
    if (buf.length > PART) return bad('file_too_large');
    if (sha(buf) !== b.sha256) return bad('file_invalid');
    const r = sb.engFileRegister_(owner, { kind: b.kind, mime: b.mime, bytes: buf.length, sha256: b.sha256, name: b.name });
    if (!r.ok) return bad(r.error);
    const c = sb.engFileCommit_(r.id, { bytes: buf.length, sha256: b.sha256 });
    if (!c.ok) return bad(c.error);
    store.set(r.id, { buf, mime: b.mime });
    return ok({ id: r.id, bytes: buf.length });
  }
  if (b.op === 'begin') {
    const r = sb.engFileRegister_(owner, { kind: b.kind, mime: b.mime, bytes: Number(b.size), sha256: b.sha256, name: b.name });
    if (!r.ok) return bad(r.error);
    putting.set(r.id, { parts: new Map(), size: Number(b.size), sha: b.sha256, owner, mime: b.mime });
    return ok({ id: r.id, parts: Math.max(1, Math.ceil(Number(b.size) / PART)), partBytes: PART });
  }
  const p = putting.get(b.id);
  if (!p || p.owner !== owner) return bad('forbidden');
  if (b.op === 'part') {
    if (state.rate > 0) { state.rate -= 1; return { status: 429 }; }
    p.parts.set(Number(b.n), Buffer.from(String(b.b64 || ''), 'base64'));
    return ok({ n: Number(b.n) });
  }
  if (b.op === 'end') {
    const total = Math.max(1, Math.ceil(p.size / PART));
    const missing = [];
    for (let n = 0; n < total; n += 1) if (!p.parts.has(n)) missing.push(n);
    if (missing.length) return bad('parts_missing', { missing });
    const buf = Buffer.concat(Array.from({ length: total }, (_, n) => p.parts.get(n)));
    if (buf.length !== p.size || sha(buf) !== p.sha) return bad('file_invalid');
    const c = sb.engFileCommit_(b.id, { bytes: buf.length, sha256: p.sha });
    if (!c.ok) return bad(c.error);
    store.set(b.id, { buf, mime: p.mime });
    putting.delete(b.id);
    return ok({ id: b.id, bytes: buf.length });
  }
  return bad('bad_request');
}
function get(b) {
  const a = sb.engFileCanRead_(b.token, b.id);
  if (!a.ok) return bad(a.error);
  const f = store.get(b.id);
  if (!f) return bad('forbidden');
  const MB = 1048576;
  const parts = Math.max(1, Math.ceil(f.buf.length / MB));
  const n = Number(b.part || 0);
  if (n < 0 || n >= parts) return bad('forbidden');
  return ok({ mime: f.mime, size: f.buf.length, sha256: sha(f.buf), parts, part: n, b64: f.buf.subarray(n * MB, (n + 1) * MB).toString('base64') });
}

export { w as world, put, get, state, store };
const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks).toString('utf8');
    const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(obj)); };
    let j = {};
    try { j = body ? JSON.parse(body) : {}; } catch (_) { j = {}; }
    const u = req.url.split('?')[0];
    if (req.method === 'OPTIONS') return send(204, {});
    if (u === '/platform/api') { res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }); return res.end(sb.doPost({ postData: { contents: body } }).getContent()); }
    if (u === '/platform/svc/eng-file-put') { const r = put(j); return r.status ? send(r.status, { ok: false, error: 'rate' }) : send(200, r); }
    if (u === '/platform/svc/eng-file-get') return send(200, get(j));
    if (u === '/platform/proxy') return send(200, { ok: false, error: 'not_available', message: '測試後端不代轉其他系統' });
    if (u === '/__test/today') { w.setToday(j.date); state.today = j.date; return send(200, { ok: true }); }
    if (u === '/__test/rate') { state.rate = Number(j.n) || 0; return send(200, { ok: true }); }
    if (u === '/__test/files') return send(200, { ok: true, n: store.size });
    return send(404, { ok: false, error: 'not_found' });
  });
});
if (isMain) server.listen(PORT, '127.0.0.1', () => {
  console.log('ACCOUNTS ' + JSON.stringify(Object.fromEntries(Object.entries(w.people).map(([k, v]) => [k, v.emp]))));
  console.log('測試後端 http://127.0.0.1:' + PORT + '/platform/api');
});
