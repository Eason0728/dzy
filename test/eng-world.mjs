// test/eng-world.mjs —— 工程部門（新店工程）後端的測試世界（2026-12-25）：把 apps-script/platform 的 .gs 載進 vm，種假人員與假檔案庫。
// 做法同 e2e/mktplan_backend.mjs：假試算表跟 Mac mini 一樣，寫入時把「像數字的字串」變成數字；另外數每張分頁被讀幾次（證明營、財的讀取路徑根本不讀某些表）。
// EngFiles.gs（B 包）不在這裡載：用 fakeFiles 注入假的 engFilesCheck_／engFilesBind_（與規格 J 節 A↔B 介面同簽名）。
// ⚠ dzy 是公開 repo：姓名、店名、電話一律假資料。

'use strict';

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(HERE, '..', 'apps-script', 'platform');
const CALC = process.env.ENG_CALC_PATH || path.join(DIR, 'EngCalc.gs');
const SRC = ['Auth.gs', 'Users.gs', 'Staff.gs', 'Perms.gs', 'PermActions.gs', 'ApprovalRoute.gs', 'Approvals.gs', 'EngCalc.gs', 'Eng.gs', 'Code.gs']
  .map((f) => [f, fs.readFileSync(f === 'EngCalc.gs' ? CALC : path.join(DIR, f), 'utf8')]);

export function coerce(v) {
  if (typeof v !== 'string') return v;
  return /^-?\d+(\.\d+)?$/.test(v.trim()) && v.trim() !== '' ? Number(v) : v;
}

function makeSheet(rows, counters, name) {
  const data = (rows || []).map((r) => r.map(coerce));
  const sheet = {
    getLastRow: () => data.length,
    getLastColumn: () => data.reduce((m, r) => Math.max(m, r.length), 0),
    getMaxColumns: () => 40,
    getRange(row, col, numRows, numCols) {
      numRows = numRows || 1; numCols = numCols || 1;
      const range = {
        getValues() {
          counters.reads[name] = (counters.reads[name] || 0) + 1;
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
          counters.writes++; counters.bySheet[name] = (counters.bySheet[name] || 0) + 1;
          if (counters.failNextWrite) { counters.failNextWrite = false; throw new Error('模擬寫入失敗'); }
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
const bytes = (v) => (Buffer.isBuffer(v) ? v : typeof v === 'string' ? Buffer.from(v, 'utf8') : Buffer.from(v.map((b) => (b < 0 ? b + 256 : b) & 0xff)));
const signed = (buf) => Array.from(buf, (b) => (b > 127 ? b - 256 : b));

function load(seed) {
  const counters = { locks: 0, writes: 0, bySheet: {}, reads: {}, failNextWrite: false, lockBusy: false };
  const sheets = {};
  Object.keys(seed).forEach((k) => { sheets[k] = makeSheet(seed[k], counters, k); });
  const ss = {
    getSheetByName: (n) => sheets[n] || null,
    insertSheet: (n) => { sheets[n] = makeSheet([], counters, n); return sheets[n]; }
  };
  const cache = new Map();
  const props = { HMAC_SECRET: 'fake-hmac-for-eng' };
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
    LockService: { getScriptLock: () => ({ tryLock: () => { counters.locks++; return !counters.lockBusy; }, releaseLock() {} }) }
  };
  vm.createContext(sandbox);
  SRC.forEach(([f, code]) => vm.runInContext(code, sandbox, { filename: f }));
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
function mk(sb, name, org) {
  post(sb, 'staffImport', { names: [name] }, sb.__admin);
  const lk = post(sb, 'claimLookup', { name });
  seq++;
  const prof = Object.assign({ dept: '', birthday: '1990-02-0' + (1 + (seq % 8)), phone: '09' + String(30000000 + seq), address: '新竹市假資料路' + seq + '號' }, org);
  const sub = post(sb, 'claimSubmit', Object.assign({ name, emp_no: lk.data.emp_no, password: 'fake-staff-pw-1' }, prof));
  if (!sub.ok) throw new Error('claimSubmit 失敗 ' + sub.error);
  const cf = post(sb, 'staffConfirm', { emp_no: lk.data.emp_no }, sb.__admin);
  if (!cf.ok) throw new Error('staffConfirm 失敗 ' + cf.error);
  const lg = post(sb, 'login', { username: lk.data.emp_no, password: 'fake-staff-pw-1' });
  if (!lg.ok) throw new Error('登入失敗 ' + lg.error);
  return { emp: lk.data.emp_no, token: lg.data.token, name };
}
const HQ = (dept, title) => ({ brand: 'dzy', unit: 'dzy-hq', dept, title });

const ENC = (v) => (v === '' || v === undefined || v === null ? '' : JSON.stringify(String(v)));
const TEXTCOLS = ['id', 'kind', 'mime', 'ext', 'sha256', 'path', 'state', 'owner', 'name', 'bound_type', 'bound_id', 'project_id', 'purged'];

/**
 * 建一個世界：admin＋假同仁。engSetup 由測試自己按（world.post('engSetup', {}, admin)）。
 * eng1／eng2：工程部同仁（各有 platform.eng-edit）；ops：營運部（eng-ops）；fin：財務部（eng-fin）；both：營＋財；
 * plain：有同仁帳號但沒有任何 eng 碼（工程部同仁，沒被開權限）；fileFake：把 engFilesCheck_／engFilesBind_ 假函式裝進 vm
 */
export function buildWorld() {
  const app = load(freshSeed());
  const { sb } = app;
  sb.setupStaff();
  app.sheets.staff.getRange(1, sb.STF_EXTRA_DEPTS_COL_NO).setValue('extra_depts');
  sb.__admin = adminTok(sb);
  const people = {
    eng1: mk(sb, '示範工程師甲', HQ('eng', 'hs')),
    eng2: mk(sb, '示範工程師乙', HQ('eng', 'hs')),
    ops: mk(sb, '示範營運丙', HQ('ops', 'hs')),
    fin: mk(sb, '示範財務丁', HQ('fin', 'hs')),
    both: mk(sb, '示範營財戊', HQ('ops', 'hs')),
    plain: mk(sb, '示範工程己', HQ('eng', 'hs')),
    other: mk(sb, '示範行銷庚', HQ('marketing', 'hs'))
  };
  const pi = post(sb, 'permInit', {}, sb.__admin);
  if (!pi.ok) throw new Error('permInit 失敗 ' + JSON.stringify(pi));
  app.props.PERMS_ON = '1';
  const give = (who, perm) => {
    const r = post(sb, 'permExSave', { emp_no: people[who].emp, perm, mode: 'add', until: '', note: '測試' }, sb.__admin);
    if (!r.ok) throw new Error('permExSave 失敗 ' + JSON.stringify(r));
  };
  give('eng1', 'platform.eng-edit'); give('eng2', 'platform.eng-edit');
  give('ops', 'platform.eng-ops'); give('fin', 'platform.eng-fin');
  give('both', 'platform.eng-ops'); give('both', 'platform.eng-fin');

  // ---- 假時鐘：預設 2026-12-24 12:00（台北）----
  const clock = { ms: Date.parse('2026-12-24T04:00:00Z') };
  sb.apvNow_ = () => clock.ms;
  const setToday = (ymd) => { clock.ms = Date.parse(ymd + 'T04:00:00Z'); };

  // ---- 假檔案庫（B 包介面）----
  let fileSeq = 0;
  const files = {};   // 檔號 → 列物件
  const filesSheetRow = (o) => sb.ENG_H.eng_files.map((h) => (TEXTCOLS.indexOf(h) !== -1 ? ENC(o[h]) : (o[h] === undefined ? '' : o[h])));
  const writeFile = (o) => {
    const sh = app.sheets.eng_files;
    if (o._row) sh.getRange(o._row, 1, 1, sb.ENG_H.eng_files.length).setValues([filesSheetRow(o)]);
    else { o._row = sh.getLastRow() + 1; sh.getRange(o._row, 1, 1, sb.ENG_H.eng_files.length).setValues([filesSheetRow(o)]); }
  };
  /** 假上傳：owner＝上傳者（員工編號）；回檔號 */
  const upload = (who, kind = 'photo', extra = {}) => {
    fileSeq++;
    const id = 'E' + ('MJ3K' + String(fileSeq).padStart(8, '0')).toUpperCase();
    const o = Object.assign({ id, seq: fileSeq, kind, mime: kind === 'photo' ? 'image/jpeg' : 'application/pdf', ext: kind === 'photo' ? 'jpg' : 'pdf', bytes: 1000 + fileSeq, sha256: 'a'.repeat(64),
      path: '', state: 'uploaded', owner: people[who] ? people[who].emp : who, name: 'x', created_at: '2026-12-24T04:00:00.000Z', bound_type: '', bound_id: '', project_id: '', bound_at: '', purged: '' }, extra);
    writeFile(o);
    files[id] = o;
    return id;
  };
  const fileRow = (id) => {
    const sh = app.sheets.eng_files;
    const rows = sh._rows();
    for (let i = 1; i < rows.length; i++) {
      if (JSON.parse(String(rows[i][0]).charAt(0) === '"' ? rows[i][0] : JSON.stringify(rows[i][0])) === id) {
        const o = {};
        sb.ENG_H.eng_files.forEach((h, j) => { const v = rows[i][j]; o[h] = TEXTCOLS.indexOf(h) !== -1 && typeof v === 'string' && v.charAt(0) === '"' ? JSON.parse(v) : v; });
        return o;
      }
    }
    return null;
  };
  const decodeRows = () => app.sheets.eng_files._rows().slice(1).map((r) => {
    const o = {};
    sb.ENG_H.eng_files.forEach((h, j) => { const v = r[j]; o[h] = TEXTCOLS.indexOf(h) !== -1 && typeof v === 'string' && v.charAt(0) === '"' ? JSON.parse(v) : v; });
    return o;
  });
  sb.engFilesCheck_ = (ids, actor, kinds) => {
    const all = decodeRows();
    const items = [];
    for (const id of ids) {
      const hit = all.find((o) => o.id === id);
      if (!hit) return { ok: false, error: 'file_invalid', message: '找不到檔案' };
      if (hit.owner !== actor) return { ok: false, error: 'file_invalid', message: '檔案不是你上傳的' };
      if (hit.purged) return { ok: false, error: 'file_invalid', message: '檔案已失效' };
      if (kinds && kinds.length && kinds.indexOf(hit.kind) === -1) return { ok: false, error: 'file_invalid', message: '檔案種類不符' };
      if (hit.state !== 'uploaded') return { ok: false, error: 'file_invalid', message: '檔案已使用或已失效' };
      items.push({ row: all.indexOf(hit) + 2, o: hit });
    }
    return { ok: true, items };
  };
  sb.engFilesBind_ = (items, boundType, boundId, projectId) => {
    items.forEach((it) => { Object.assign(it.o, { state: 'bound', bound_type: boundType, bound_id: boundId, project_id: projectId || '', bound_at: new Date(clock.ms).toISOString() }); it.o._row = it.row; writeFile(it.o); });
    return { ok: true, ids: items.map((it) => it.o.id) };
  };
  /** 直接改某檔的狀態（測「簽回檔不見了」） */
  const setFileState = (id, state) => { const o = fileRow(id); o.state = state; const sh = app.sheets.eng_files; const rows = sh._rows(); const i = rows.findIndex((r, k) => k > 0 && JSON.parse(r[0]) === id); o._row = i + 1; writeFile(o); };

  const w = { app, sb, people, post: (action, payload, token) => post(sb, action, payload, token), admin: sb.__admin, clock, setToday, upload, fileRow, setFileState, T: (k) => people[k].token };
  return w;
}

/** 示範資料：回一個建好的專案（八站日期同規格 F1 的竹北店；不含待辦）。eng＝誰建 */
export const DEMO_PLANS = ['2026-11-03', '2026-11-17', '2026-11-24', '2026-12-21', '2027-01-12', '2027-01-19', '2027-01-26', '2027-01-29'];
export function rid(prefix, n) { return prefix + '-MJ3K' + String(n).padStart(2, '0') + '-' + String(n).padStart(4, '0'); }
