// test/eng-world.mjs —— 工程部門（新店工程）後端的測試世界（2026-12-25）：把 apps-script/platform 的 .gs 載進 vm，種假人員與假檔案庫。
// 做法同 e2e/mktplan_backend.mjs：假試算表跟 Mac mini 一樣，寫入時把「像數字的字串」變成數字；另外數每張分頁被讀幾次（證明營、財的讀取路徑根本不讀某些表）。
// EngFiles.gs（B 包）是真的載進來（檔案「上傳」用它的 engFileRegister_／engFileCommit_ 假造）。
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
// 第二～四批的 6 個檔（EngCalc2、EngExt、EngVendor、EngRepair、EngFee、EngEquip）：檔案在才載（各包先後進來，第三、四批不用再改這裡）
const EXT_FILES = ['EngCalc2.gs', 'EngExt.gs', 'EngVendor.gs', 'EngRepair.gs', 'EngFee.gs', 'EngEquip.gs'].filter((f) => fs.existsSync(path.join(DIR, f)));
const SRC = ['Auth.gs', 'Users.gs', 'Staff.gs', 'Perms.gs', 'PermActions.gs', 'ApprovalRoute.gs', 'Approvals.gs', 'EngCalc.gs', 'EngFiles.gs', 'Eng.gs'].concat(EXT_FILES, ['Code.gs'])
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

function load(seed, engOrder) {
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
  // engOrder：Eng／EngCalc／EngFiles 三個檔的載入順序（測「不靠載入順序」用）；其他檔照原順序
  const ENG3 = ['EngCalc.gs', 'EngFiles.gs', 'Eng.gs'];
  const list = [];
  let placed = false;
  SRC.forEach(([f, code]) => {
    if (ENG3.indexOf(f) === -1) { list.push([f, code]); return; }
    if (placed) return;
    placed = true;
    (engOrder || ENG3).forEach((n) => list.push(SRC.find((x) => x[0] === n)));
  });
  list.forEach(([f, code]) => vm.runInContext(code, sandbox, { filename: f }));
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
export function buildWorld(opts) {
  const app = load(freshSeed(), opts && opts.engOrder);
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

  // ---- 檔案庫：用真的 EngFiles.gs（B 包）。假「上傳」＝engFileRegister_＋engFileCommit_（跟 svc 路由落地後做的事一樣）----
  let fileSeq = 0;
  const ownerOf = (who) => (people[who] ? people[who].emp : who === 'admin' ? 'U:' + sb.__adminId : who);
  /** 假上傳：owner＝上傳者（員工編號）；kind photo＝JPEG、doc＝PDF；回檔號 */
  const upload = (who, kind = 'photo') => {
    fileSeq++;
    const hex = crypto.createHash('sha256').update('f' + fileSeq).digest('hex');
    const r = sb.engFileRegister_(ownerOf(who), { kind, mime: kind === 'photo' ? 'image/jpeg' : 'application/pdf', bytes: 1000 + fileSeq, sha256: hex, name: 'x' });
    if (!r.ok) throw new Error('engFileRegister_ 失敗 ' + JSON.stringify(r));
    const c = sb.engFileCommit_(r.id, { bytes: 1000 + fileSeq, sha256: hex });
    if (!c.ok) throw new Error('engFileCommit_ 失敗 ' + JSON.stringify(c));
    return r.id;
  };
  const fileRow = (id) => sb.engFilesGet_(id);
  /** 直接改某檔的狀態（測「簽回檔不見了」） */
  const setFileState = (id, state) => {
    const hit = sb.engFilesReadAll_().find((r) => r.o.id === id);
    hit.o.state = state;
    sb.engFilesSave_(hit);
  };

  const w = { app, sb, people, post: (action, payload, token) => post(sb, action, payload, token), admin: sb.__admin, clock, setToday, upload, fileRow, setFileState, T: (k) => people[k].token };
  return w;
}

/** 示範資料：回一個建好的專案（八站日期同規格 F1 的竹北店；不含待辦）。eng＝誰建 */
export const DEMO_PLANS = ['2026-11-03', '2026-11-17', '2026-11-24', '2026-12-21', '2027-01-12', '2027-01-19', '2027-01-26', '2027-01-29'];
export function rid(prefix, n) { return prefix + '-MJ3K' + String(n).padStart(2, '0') + '-' + String(n).padStart(4, '0'); }
