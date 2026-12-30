// test/e2e/mktplan_backend.mjs —— 年度計畫（行銷部門）的本機測試後端（2026-12-22）：把 apps-script/platform 的 .gs 載進 vm（做法同 inspect_backend.mjs），
// 種假人員，包成 http://127.0.0.1:<PORT>/platform/api。假試算表跟 Mac mini 的一樣：寫入時把「像數字的字串」變成數字（kit/gasshim/sheets.js coerce）。
// 全部假資料、只聽 127.0.0.1。⚠ dzy 是 public repo：姓名、計畫內容一律自編。
// 用法：node test/e2e/mktplan_backend.mjs（PORT 預設 8846；MKTPLAN_NO_SETUP=1 不先初始化）；test/mktplan.mock.test.mjs 直接 import buildWorld()。

'use strict';

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import http from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(__dirname, '..', 'apps-script', 'platform');
const SRC = ['Auth.gs', 'Users.gs', 'Staff.gs', 'Perms.gs', 'PermActions.gs', 'ApprovalRoute.gs', 'Approvals.gs', 'MktPlan.gs', 'Code.gs'].map((f) => [f, fs.readFileSync(path.join(DIR, f), 'utf8')]);

/** 同 Mac mini kit/gasshim/sheets.js：看起來像數字的字串存成數字 */
export function coerce(v) {
  if (typeof v !== 'string') return v;
  return /^-?\d+(\.\d+)?$/.test(v.trim()) && v.trim() !== '' ? Number(v) : v;
}

function makeSheet(rows, counters, name) {
  const data = (rows || []).map((r) => r.map(coerce));
  const sheet = {
    getLastRow: () => data.length,
    getLastColumn: () => data.reduce((m, r) => Math.max(m, r.length), 0),
    getMaxColumns: () => 26,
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
        setValue(v) { range.setValues([[v]]); },
        setValues(vals) {
          if (vals.length !== numRows || vals.some((r) => r.length !== numCols)) throw new Error('setValues 尺寸不符');
          if (counters) { counters.writes++; counters.bySheet[name] = (counters.bySheet[name] || 0) + 1; }
          if (counters && counters.failNextWrite) { counters.failNextWrite = false; throw new Error('模擬寫入失敗'); }
          for (let r = 0; r < vals.length; r++) {
            const ri = row - 1 + r;
            while (data.length <= ri) data.push([]);
            for (let c = 0; c < vals[r].length; c++) {
              const ci = col - 1 + c;
              while (data[ri].length <= ci) data[ri].push('');
              data[ri][ci] = coerce(vals[r][c]);
            }
          }
          return range;
        },
        setNumberFormat() { return range; }
      };
      return range;
    },
    appendRow(r) { data.push(r.map(coerce)); },
    _rows: () => data.map((r) => r.slice()),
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

function load(seed, extraGs) {
  const extra = (extraGs || []).map((f) => [f, fs.readFileSync(path.join(DIR, f), 'utf8')]);
  const counters = { locks: 0, writes: 0, bySheet: {}, failNextWrite: false };
  const sheets = {};
  Object.keys(seed).forEach((k) => { sheets[k] = makeSheet(seed[k], counters, k); });
  const ss = {
    getSheetByName: (n) => sheets[n] || null,
    insertSheet: (n) => { sheets[n] = makeSheet([], counters, n); return sheets[n]; }
  };
  const cache = new Map();
  const props = { HMAC_SECRET: 'fake-hmac-for-mktplan' };
  let uuid = 0;
  const sandbox = {
    console,
    SpreadsheetApp: { getActive: () => ss },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      computeDigest: (_a, v) => signed(crypto.createHash('sha256').update(bytes(v)).digest()),
      computeHmacSha256Signature: (v, k) => signed(crypto.createHmac('sha256', bytes(k)).update(bytes(v)).digest()),
      base64Encode: (d) => bytes(d).toString('base64'),
      base64Decode: (s) => signed(Buffer.from(String(s), 'base64')),
      getUuid: () => 'fake-uuid-' + (++uuid)
    },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (props[k] === undefined ? null : props[k]), setProperty: (k, v) => { props[k] = v; } }) },
    CacheService: { getScriptCache: () => ({
      get: (k) => { const e = cache.get(k); if (!e) return null; if (e.exp && Date.now() > e.exp) { cache.delete(k); return null; } return e.v; },
      put: (k, v, ttl) => cache.set(k, { v, exp: ttl ? Date.now() + ttl * 1000 : null }),
      remove: (k) => cache.delete(k)
    }) },
    ContentService: { MimeType: { JSON: 'JSON' }, createTextOutput: (t) => ({ setMimeType() { return this; }, getContent: () => t }) },
    LockService: { getScriptLock: () => ({ tryLock: () => { counters.locks++; return true; }, releaseLock() {} }) }
  };
  vm.createContext(sandbox);
  SRC.concat(extra).forEach(([f, code]) => vm.runInContext(code, sandbox, { filename: f }));
  return { sb: sandbox, sheets, cache, props, counters };
}
function post(sb, action, payload, token) {
  return JSON.parse(sb.doPost({ postData: { contents: JSON.stringify({ action, token: token || '', payload: payload || {} }) } }).getContent());
}

const ADMIN_PW = 'fake-admin-pw-01';
const HASHER = load({ users: [[]], roles: [[]], module_secrets: [[]], login_log: [[]] }).sb;
function freshSeed() {
  const salt = 'salt-admin';
  return {
    users: [
      ['id', 'username', 'name', 'role', 'node', 'salt', 'hash', 'active', 'created_at', 'last_login_at'],
      ['u001', 'BOSS', '系統管理者', 'admin', '', salt, HASHER.hashPassword_(ADMIN_PW, salt), 'TRUE', '', '']
    ],
    roles: [['role', 'name_zh', 'perms'], ['admin', '系統管理者', '*'], ['staff', '員工', '']],
    module_secrets: [['backend_id', 'level', 'secret']],
    login_log: [['at', 'username', 'ip_hash', 'result']]
  };
}
const adminTok = (sb) => post(sb, 'login', { username: 'BOSS', password: ADMIN_PW }).data.token;

let seq = 0;
function mk(sb, name, org, pw) {
  post(sb, 'staffImport', { names: [name] }, sb.__admin);
  const lk = post(sb, 'claimLookup', { name });
  seq++;
  const prof = Object.assign({ dept: '', birthday: '1990-02-0' + (1 + (seq % 8)), phone: '09' + String(30000000 + seq), address: '新竹市假資料路' + seq + '號' }, org);
  const sub = post(sb, 'claimSubmit', Object.assign({ name, emp_no: lk.data.emp_no, password: pw || 'fake-staff-pw-1' }, prof));
  if (!sub.ok) throw new Error('claimSubmit 失敗 ' + sub.error);
  const cf = post(sb, 'staffConfirm', { emp_no: lk.data.emp_no }, sb.__admin);
  if (!cf.ok) throw new Error('staffConfirm 失敗 ' + cf.error);
  const lg = post(sb, 'login', { username: lk.data.emp_no, password: pw || 'fake-staff-pw-1' });
  if (!lg.ok) throw new Error('登入失敗 ' + lg.error);
  return { emp: lk.data.emp_no, token: lg.data.token, name };
}
const HQ = (dept, title) => ({ brand: 'dzy', unit: 'dzy-hq', dept, title });

/**
 * 建一個世界：admin＋假同仁、權限開。年度計畫「還沒初始化」（測試自己按 mktplanSetup）。
 * mkt／mktHm：行銷部同仁／總監（預設規則就有）；viewer：營運部同仁＋個別例外只給查看；editorEx：人資同仁＋個別例外只給編輯；
 * none：人資同仁（沒有個別例外；初始化前沒有權限，初始化後只靠「全公司查看」規則能看）；gone：行銷部同仁（測試裡會被停用）
 * 2026-12-22 晚（全公司可看）：storeSm 門市店長、ckFt 央廚正職、storePt 門市計時、office 品牌辦公室行政，都沒有個別例外
 */
export function buildWorld(opts) {
  const app = load(freshSeed(), opts && opts.extraGs);   // extraGs：測試要走到別支 .gs 的 action 時多載（例 StaffClock.gs 的 staffCreateByUnit）
  const { sb } = app;
  sb.setupStaff();
  app.sheets.staff.getRange(1, sb.STF_EXTRA_DEPTS_COL_NO).setValue('extra_depts');
  sb.__admin = adminTok(sb);
  const people = {
    mkt: mk(sb, '假行銷甲', HQ('marketing', 'hs')),
    mktHm: mk(sb, '假行銷總監', HQ('marketing', 'hm')),
    viewer: mk(sb, '假營運乙', HQ('ops', 'hs')),
    editorEx: mk(sb, '假人資丙', HQ('hr', 'hs')),
    none: mk(sb, '假人資丁', HQ('hr', 'hs')),
    gone: mk(sb, '假行銷戊', HQ('marketing', 'hs')),
    storeSm: mk(sb, '假店長己', { brand: 'mzt', unit: 'mzt-js', title: 'sm' }),
    ckFt: mk(sb, '假央廚庚', { brand: 'ck', unit: 'ck', title: 'ft' }),
    storePt: mk(sb, '假計時辛', { brand: 'mzt', unit: 'mzt-gf', title: 'pt' }),
    office: mk(sb, '假辦公室壬', { brand: 'mzt', unit: 'mzt-hq', title: 'ofs' })
  };
  const pi = post(sb, 'permInit', {}, sb.__admin);
  if (!pi.ok) throw new Error('permInit 失敗 ' + JSON.stringify(pi));
  app.props.PERMS_ON = '1';
  const ex1 = post(sb, 'permExSave', { emp_no: people.viewer.emp, perm: 'platform.mktplan-view', mode: 'add', until: '', note: '測試只看' }, sb.__admin);
  const ex2 = post(sb, 'permExSave', { emp_no: people.editorEx.emp, perm: 'platform.mktplan-edit', mode: 'add', until: '', note: '測試只給編輯' }, sb.__admin);
  if (!ex1.ok || !ex2.ok) throw new Error('permExSave 失敗 ' + JSON.stringify([ex1, ex2]));
  return { app, sb, people, post: (action, payload, token) => post(sb, action, payload, token) };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const PORT = Number(process.env.PORT || 8846);
  const w = buildWorld();
  if (process.env.MKTPLAN_NO_SETUP !== '1') console.log('mktplanSetup', JSON.stringify(w.post('mktplanSetup', {}, w.sb.__admin)).slice(0, 160));
  console.log('ACCOUNTS ' + JSON.stringify(Object.fromEntries(Object.entries(w.people).map(([k, v]) => [k, v.emp]))));
  console.log('密碼一律 fake-staff-pw-1；admin＝BOSS / ' + ADMIN_PW);
  http.createServer((req, res) => {
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'POST,GET,OPTIONS' };
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      let out;
      // 測試專用（只在這支本機假後端）：把 perm_map 裡某個權限碼、某幾種階層的規則列整列刪掉，造出「正式環境少了幾條預設規則」的狀況
      // （權限設定畫面的「關掉」只是把 active 改成 FALSE，列還在；補預設權限認列不認 active，所以要真的刪列才補得回來）
      try {
        const req = JSON.parse(body || '{}');
        if (req.action === '__testDropPermRules') {
          const d = w.app.sheets.perm_map._data;
          const pl = req.payload || {};
          let n = 0;
          for (let i = d.length - 1; i >= 1; i--) {
            if (String(d[i][4]) === pl.perm && (pl.ladders || []).indexOf(String(d[i][1])) !== -1 && String(d[i][2]) === '' && String(d[i][3]) === '*') { d.splice(i, 1); n++; }
          }
          w.app.cache.clear();
          res.writeHead(200, Object.assign({ 'Content-Type': 'application/json' }, cors));
          return res.end(JSON.stringify({ ok: true, data: { dropped: n } }));
        }
      } catch (e) { /* 非 JSON 就走下面的正常流程 */ }
      try { out = w.sb.doPost({ postData: { contents: body } }).getContent(); } catch (e) { out = JSON.stringify({ ok: false, error: String(e) }); }
      res.writeHead(200, Object.assign({ 'Content-Type': 'application/json' }, cors));
      res.end(out);
    });
  }).listen(PORT, '127.0.0.1', () => console.log('年度計畫測試後端 http://127.0.0.1:' + PORT + '/platform/api'));
}
