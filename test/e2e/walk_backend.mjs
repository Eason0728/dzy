// test/e2e/walk_backend.mjs —— mobile_walk.py 的本機後端（2026-12-23）：把「被測那棵樹」的 apps-script/platform/*.gs 全部載進 vm，
// 種假人員，用真的權限規則（permInit＋各功能的初始化、PERMS_ON=1、REGIONS_ON=1、STORE_SSO_UNITS 全單位）算每個身分看得到什麼。
// 做法同 test/storeops.mock.test.mjs／eval_backend.mjs。只聽 127.0.0.1，只接 POST /platform/api。全部假資料。
// 用法：TREE=<樹> PORT=93xx node test/e2e/walk_backend.mjs（印一行 READY {…帳號與權限} 之後開始服務）
// ⚠ 正式機的權限對照表可能被後台改過；這裡算的是「程式預設規則」。

'use strict';

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import http from 'node:http';

const TREE = path.resolve(process.env.TREE || '.');
const PORT = Number(process.env.PORT || 9390);
const DIR = path.join(TREE, 'apps-script', 'platform');
const FIRST = ['Auth.gs', 'Users.gs', 'Staff.gs', 'Regions.gs', 'StaffClock.gs', 'Perms.gs', 'PermActions.gs', 'StoreOps.gs'];
const all = fs.readdirSync(DIR).filter((f) => f.endsWith('.gs'));
const SRC = FIRST.filter((f) => all.includes(f))
  .concat(all.filter((f) => !FIRST.includes(f) && f !== 'Code.gs').sort(), ['Code.gs'])
  .map((f) => [f, fs.readFileSync(path.join(DIR, f), 'utf8')]);

// ── GAS 假物件 ───────────────────────────────────────────────
function makeSheet(rows) {
  const data = (rows || []).map((r) => r.slice());
  const lastCol = () => data.reduce((m, r) => Math.max(m, r.length), 0);
  const sheet = {
    getLastRow: () => data.length,
    getLastColumn: lastCol,
    getMaxColumns: () => Math.max(60, lastCol()),
    getMaxRows: () => Math.max(1000, data.length),
    getRange(row, col, numRows, numCols) {
      numRows = numRows || 1; numCols = numCols || 1;
      const range = {
        getValues() {
          const out = [];
          for (let r = 0; r < numRows; r++) {
            const src = data[row - 1 + r] || [];
            const o = [];
            for (let c = 0; c < numCols; c++) { const v = src[col - 1 + c]; o.push(v === undefined ? '' : v); }
            out.push(o);
          }
          return out;
        },
        getValue() { return range.getValues()[0][0]; },
        setValue(v) { range.setValues([[v]]); return range; },
        setValues(vals) {
          for (let r = 0; r < vals.length; r++) {
            const ri = row - 1 + r;
            while (data.length <= ri) data.push([]);
            for (let c = 0; c < vals[r].length; c++) {
              const ci = col - 1 + c;
              while (data[ri].length <= ci) data[ri].push('');
              data[ri][ci] = vals[r][c];
            }
          }
          return range;
        },
        clearContent() {
          for (let r = 0; r < numRows; r++) {
            const src = data[row - 1 + r];
            if (src) for (let c = 0; c < numCols; c++) if (col - 1 + c < src.length) src[col - 1 + c] = '';
          }
          while (data.length && data[data.length - 1].every((v) => v === '')) data.pop();
          return range;
        },
        setNumberFormat() { return range; },
        setFontWeight() { return range; }
      };
      return range;
    },
    getDataRange() { return sheet.getRange(1, 1, Math.max(1, data.length), Math.max(1, lastCol())); },
    appendRow(r) { data.push(r.slice()); },
    deleteRow(n) { data.splice(n - 1, 1); },
    deleteRows(n, k) { data.splice(n - 1, k || 1); },
    setFrozenRows() {},
    insertColumnsAfter() {},
    _data: data
  };
  return sheet;
}
function bytes(v) {
  if (Buffer.isBuffer(v)) return v;
  if (typeof v === 'string') return Buffer.from(v, 'utf8');
  return Buffer.from(v.map((b) => (b < 0 ? b + 256 : b) & 0xff));
}
function signed(buf) { return Array.from(buf, (b) => (b > 127 ? b - 256 : b)); }
function formatDate(d, _tz, fmt) {
  const t = new Date(d.getTime() + 8 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return String(fmt).replace('yyyy', t.getUTCFullYear()).replace('MM', p(t.getUTCMonth() + 1)).replace('dd', p(t.getUTCDate()))
    .replace('HH', p(t.getUTCHours())).replace('mm', p(t.getUTCMinutes())).replace('ss', p(t.getUTCSeconds()));
}

function load(seed) {
  const sheets = {};
  Object.keys(seed).forEach((k) => { sheets[k] = makeSheet(seed[k]); });
  const ss = {
    getSheetByName: (n) => sheets[n] || null,
    insertSheet: (n) => { sheets[n] = makeSheet([]); return sheets[n]; },
    getSheets: () => Object.values(sheets)
  };
  const cache = new Map();
  const props = { HMAC_SECRET: 'fake-hmac-for-mobile-walk' };
  let uuid = 0;
  const sandbox = {
    console,
    Logger: { log() {} },
    SpreadsheetApp: { getActive: () => ss, flush() {} },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      computeDigest: (_a, v) => signed(crypto.createHash('sha256').update(bytes(v)).digest()),
      computeHmacSha256Signature: (v, k) => signed(crypto.createHmac('sha256', bytes(k)).update(bytes(v)).digest()),
      base64Encode: (d) => bytes(d).toString('base64'),
      base64Decode: (s) => signed(Buffer.from(String(s), 'base64')),
      getUuid: () => 'fake-uuid-' + (++uuid) + '-' + crypto.randomBytes(4).toString('hex'),
      formatDate
    },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (k) => (k in props ? props[k] : null),
      setProperty: (k, v) => { props[k] = String(v); },
      deleteProperty: (k) => { delete props[k]; },
      getProperties: () => Object.assign({}, props)
    }) },
    CacheService: { getScriptCache: () => ({
      get: (k) => { const e = cache.get(k); return e && !(e.exp && Date.now() > e.exp) ? e.v : null; },
      put: (k, v, ttl) => cache.set(k, { v, exp: ttl ? Date.now() + ttl * 1000 : null }),
      remove: (k) => cache.delete(k)
    }) },
    ContentService: { MimeType: { JSON: 'JSON' }, createTextOutput: (t) => ({ setMimeType() { return this; }, getContent: () => t }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, waitLock() {}, releaseLock() {} }) }
  };
  vm.createContext(sandbox);
  SRC.forEach(([f, code]) => vm.runInContext(code, sandbox, { filename: f }));
  return { sb: sandbox, sheets, props };
}
const post = (sb, action, payload, token) =>
  JSON.parse(sb.doPost({ postData: { contents: JSON.stringify({ action, token: token || '', payload: payload || {} }) } }).getContent());

// ── 假資料 ───────────────────────────────────────────────────
const PW = 'fake-walk-pw-01';
const SALT = 'salt-walk';
const HASHER = load({ users: [[]], roles: [[]], module_secrets: [[]], login_log: [[]] }).sb;
const CLK = { 'mzt-gf': 'mztgf', 'mzt-js': 'mztjs', 'mala-gf': 'gf', 'mala-hq': 'hq', 'mzt-hq': 'hq', 'dzy-hq': 'hq', ck: 'cf' };
// [emp, 姓名, unit, dept, title, status, hire]
const CAST = [
  ['DZY001', '測試店長', 'mala-gf', '', 'sm', 'active', '2026-01-05'],     // ← manager（門市店長）
  ['DZY002', '測試正職', 'mala-gf', '', 'ft', 'active', '2026-02-01'],     // ← staff（一般正職）
  ['DZY003', '測試計時', 'mala-gf', '', 'pt', 'active', '2026-02-02'],
  ['DZY004', '測試二店長', 'mzt-gf', '', 'sm', 'active', '2026-01-06'],
  ['DZY005', '測試督導', 'mala-hq', '', 'osv', 'active', '2026-01-11'],
  ['DZY006', '測試人資主管', 'dzy-hq', 'hr', 'hm', 'active', '2026-01-15']
];
const users = [['id', 'username', 'name', 'role', 'node', 'salt', 'hash', 'active', 'created_at', 'last_login_at', 'token_after'],
  ['a001', 'BOSS', '測試管理員', 'admin', '', SALT, HASHER.hashPassword_(PW, SALT), 'TRUE', '', '', '']]
  .concat(CAST.map((p) => ['u' + p[0].slice(3), p[0], p[1], 'staff', '', SALT, HASHER.hashPassword_(PW, SALT), 'TRUE', '', '', '']));
const app = load({
  users,
  roles: [['role', 'name_zh', 'perms'], ['admin', '系統管理者', '*'], ['staff', '員工', '']],
  module_secrets: [['backend_id', 'level', 'secret']],
  login_log: [['at', 'username', 'ip_hash', 'result']]
});
const { sb, sheets, props } = app;
sb.setupStaff();
CAST.forEach((p, i) => {
  const row = new Array(27).fill('');
  row[0] = p[0]; row[1] = 'u' + p[0].slice(3); row[2] = p[1]; row[3] = p[5];
  row[4] = p[2].startsWith('mzt') ? 'mzt' : p[2].startsWith('mala') ? 'mala' : p[2] === 'ck' ? 'ck' : 'dzy';
  row[5] = p[2]; row[6] = p[3]; row[7] = p[4];
  row[19] = '2026-02-0' + ((i % 8) + 1) + ' 10:00:00';
  row[24] = p[6];
  sheets.staff._data.push(row);
});
if (sheets.staff_clock) {
  CAST.forEach((p) => sheets.staff_clock._data.push([p[0], CLK[p[2]], CLK[p[2]].toUpperCase() + p[0].slice(3), 'staff', 'confirmed', 'created', 'TRUE', '', 'tester', '', '']));
}
props.STORE_SVC_KEY = 'fake-store-svc-key-0001';
props.STORE_SSO_UNITS = 'ck,dzy-hq,mala-gf,mala-hq,mzt-gf,mzt-hq,mzt-js,mzt-lzl';

const login = (u) => { const r = post(sb, 'login', { username: u, password: PW }); if (!r.ok) throw new Error('登入失敗 ' + u + ' ' + r.error); return r.data; };
const setup = {};
const A = login('BOSS').token;
const run = (action, payload) => { const r = post(sb, action, payload, A); setup[action] = r.ok ? 'ok' : r.error; return r; };
run('permInit');
props.PERMS_ON = '1';
props.REGIONS_ON = '1';
for (const action of ['apvSetup', 'evSetup', 'inspSetup', 'mktplanSetup']) run(action);
// 一筆待審的帳號認領（店長的「待審核」提醒）
run('staffImport', { names: ['測試新人'] });
{
  const lk = post(sb, 'claimLookup', { name: '測試新人' });
  setup.claim = lk.ok
    ? (post(sb, 'claimSubmit', { name: '測試新人', emp_no: lk.data.emp_no, password: PW, birthday: '1999-01-01', phone: '0900000009',
      address: '測試市測試路 1 號', brand: 'mala', unit: 'mala-gf', title: 'pt', dept: '' }).ok ? 'ok' : 'submit failed')
    : lk.error;
}

const ACCOUNTS = {};
for (const [role, u] of [['admin', 'BOSS'], ['manager', 'DZY001'], ['staff', 'DZY002']]) {
  const d = login(u);
  ACCOUNTS[role] = { username: u, password: PW, perms: d.perms, name: d.user.name };
}

http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    if (req.method !== 'POST' || !req.url.startsWith('/platform/api')) { res.writeHead(404); return res.end(); }
    let out;
    try { out = sb.doPost({ postData: { contents: body } }).getContent(); } catch (e) { out = JSON.stringify({ ok: false, error: 'walk backend: ' + String(e && e.stack || e) }); }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(out);
  });
}).listen(PORT, '127.0.0.1', () => console.log('READY ' + JSON.stringify({ accounts: ACCOUNTS, setup })));
