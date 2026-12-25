// node test/perm-audit-role-1225.mock.test.mjs —— 2026-12-25 稽核範圍「角色 × 規則 × 個別例外」交叉測試（Codex 審查 R2-1）
// 走登入實際用的路：me（authPermsAndScope_ → permSessionCompute_）與 proxyAuthorize_。帳密、通行碼、同仁都是假資料。
//
// 白話規則（由規格推導，預期值照這張表手寫，不拿程式輸出當預期）：
//   有效權限＝角色（roles 分頁 staff 那一列）∪ 規則表 ∪ 個別例外。
//   收範圍＝主要身分是區經理 store:am／區督導 office:osv／品牌總監 office:odir，有效權限有 audit.write（規則、例外、角色都算；
//          兼任身分的規則給的不算）、沒有 audit.read、沒有 *，有 audit.read.brand 或 audit.read.own。
//   收範圍時：範圍＝brand（本品牌有對照的店）優先，否則 own（自己單位對照的店），不補 audit.read，門市管理不行（scope 陣列）。
//   不收時照改動前（origin/main）：範圍＝角色有 * 或 audit.read 或 audit.write → 全部；否則看規則＋例外：有 audit.read 或 audit.write → 全部、
//          有 brand → 本品牌、有 own → 自己店、都沒有 → none；有 audit.write 又沒有 audit.read 就補 audit.read。
//   假對照（permInit_ 預設）：mala-gf→sxl-gf、ck→ck、mzt-gf→mzt-gf、mzt-js→mzt-js、mzt-lzl→mzt-lzl；品牌辦公室沒有對照。
//   手算：
//     區經理（mzt-gf）角色 own＋規則 write → 收，[mzt-gf]；角色 brand＋例外 write → 收，[mzt-gf,mzt-js,mzt-lzl]
//     區督導（mzt-hq）角色 own＋規則 write → 收，[]（辦公室沒對照）；角色 brand＋規則 write → 收，墨竹亭三家
//     品牌總監 角色 audit.read＋規則 write → 不收，全部；角色 write＋規則 brand → 收（角色 write 視同規則），墨竹亭三家
//     三種職稱 write 來自兼任身分的規則（兼任資訊部、資訊部規則給 write）＋角色 own → 不收，全部、補 audit.read
//     店長／廠長／廚藝總監／總部同仁 任何角色組合＋write → 不收，全部、補 audit.read（同改動前）；角色 own、沒有 write → none（同改動前）

'use strict';

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(__dirname, '..', 'apps-script', 'platform');
const SRC = ['Auth.gs', 'Users.gs', 'Staff.gs', 'Regions.gs', 'Perms.gs', 'PermActions.gs', 'StoreOps.gs', 'StaffClock.gs', 'Code.gs'].map((f) => [f, fs.readFileSync(path.join(DIR, f), 'utf8')]);

let passed = 0;
let failed = 0;
function ok(cond, label, extra) {
  if (cond) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); }
}

// ── GAS 假物件 ──────────────────────────────────────────────
function makeSheet(rows, opts) {
  const data = (rows || []).map((r) => r.slice());
  const calls = { deleteRows: [], deleteRow: 0 };
  const sheet = {
    getLastRow: () => data.length,
    getLastColumn: () => data.reduce((m, r) => Math.max(m, r.length), 0),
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
        setNumberFormat() { return range; }
      };
      return range;
    },
    appendRow(r) { data.push(r.slice()); },
    deleteRow(n) { calls.deleteRow++; data.splice(n - 1, 1); },
    _rows: () => data.map((r) => r.slice()),
    _calls: calls
  };
  // 真試算表有 deleteRows；minikit 假表沒有 → noDeleteRows 模擬後者
  if (!(opts && opts.noDeleteRows)) sheet.deleteRows = (start, n) => { calls.deleteRows.push([start, n]); data.splice(start - 1, n); };
  return sheet;
}

function bytes(v) {
  if (Buffer.isBuffer(v)) return v;
  if (typeof v === 'string') return Buffer.from(v, 'utf8');
  return Buffer.from(v.map((b) => (b < 0 ? b + 256 : b) & 0xff));
}
function signed(buf) { return Array.from(buf, (b) => (b > 127 ? b - 256 : b)); }

function load(seed, sheetOpts) {
  const sheets = {};
  Object.keys(seed).forEach((k) => { sheets[k] = makeSheet(seed[k], (sheetOpts || {})[k]); });
  const ss = {
    getSheetByName: (n) => sheets[n] || null,
    insertSheet: (n) => { sheets[n] = makeSheet([]); return sheets[n]; }
  };
  const cache = new Map();
  const props = { HMAC_SECRET: 'fake-hmac-for-proxy-tests' };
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
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] || null, setProperty: (k, v) => { props[k] = v; } }) },
    CacheService: { getScriptCache: () => ({
      get: (k) => { const e = cache.get(k); if (!e) return null; if (e.exp && Date.now() > e.exp) { cache.delete(k); return null; } return e.v; },
      put: (k, v, ttl) => cache.set(k, { v: String(v), exp: ttl ? Date.now() + ttl * 1000 : null }),
      remove: (k) => cache.delete(k)
    }) },
    ContentService: { MimeType: { JSON: 'JSON' }, createTextOutput: (t) => ({ setMimeType() { return this; }, getContent: () => t }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) }
  };
  vm.createContext(sandbox);
  SRC.forEach(([f, code]) => vm.runInContext(code, sandbox, { filename: f }));
  return { sb: sandbox, sheets, cache };
}

function post(sb, action, payload, token, extraE) {
  const e = Object.assign({ postData: { contents: JSON.stringify({ action, token: token || '', payload: payload || {} }) } }, extraE || {});
  return JSON.parse(sb.doPost(e).getContent());
}

const PW = { boss: 'fake-admin-pw-01', acc: 'fake-acc-pw-01', lead: 'fake-lead-pw-01', nonode: 'fake-nonode-pw-01',
  mgr: 'fake-mgr-pw-01', viewer: 'fake-viewer-pw-01', mix: 'fake-mix-pw-01' };
const HASHER = load({ users: [[]], roles: [[]], module_secrets: [[]], login_log: [[]] }).sb;
const H = (pw, salt) => HASHER.hashPassword_(pw, salt);
const SECRETS = { auditRead: 'FAKE-AUDIT-READ-77', auditWrite: 'FAKE-AUDIT-WRITE-88', dormWrite: 'FAKE-DORM-WRITE-99' };

function seed(extra) {
  return Object.assign({
    users: [
      ['id', 'username', 'name', 'role', 'node', 'salt', 'hash', 'active', 'created_at', 'last_login_at', 'token_after'],
      ['u001', 'BOSS', '系統管理者', 'admin', '', 's1', H(PW.boss, 's1'), 'TRUE', '', '', ''],
      ['u002', 'acc1', '假會計', 'accountant', '', 's2', H(PW.acc, 's2'), 'TRUE', '', '', ''],
      ['u003', 'lead1', '假店長', 'storelead', 'sxl-gf', 's3', H(PW.lead, 's3'), 'TRUE', '', '', ''],
      ['u004', 'nonode', '沒節點店長', 'storelead', '', 's4', H(PW.nonode, 's4'), 'TRUE', '', '', ''],
      ['u005', 'mgr1', '假主管', 'manager', '', 's5', H(PW.mgr, 's5'), 'TRUE', '', '', ''],
      ['u006', 'viewer1', '只看宿舍', 'dormviewer', '', 's6', H(PW.viewer, 's6'), 'TRUE', '', '', ''],
      ['u007', 'mix1', '寫入＋自己店', 'mixlead', 'mzt-gf', 's7', H(PW.mix, 's7'), 'TRUE', '', '', '']
    ],
    roles: [['role', 'name_zh', 'perms'], ['admin', '系統管理者', '*'], ['accountant', '會計', 'audit.read,audit.write'],
      ['storelead', '店長', 'audit.read.own'], ['manager', '部門主管', 'audit.read,dorm.read,dorm.write'],
      ['dormviewer', '宿舍唯讀', 'dorm.read'], ['mixlead', '寫入店長', 'audit.read.own,audit.write'], ['staff', '員工', '']],
    module_secrets: [['backend_id', 'level', 'secret'],
      ['audit', 'read', SECRETS.auditRead], ['audit', 'write', ' ' + SECRETS.auditWrite + ' '], ['dorm', 'write', SECRETS.dormWrite]],
    login_log: [['at', 'username', 'ip_hash', 'result']]
  }, extra || {});
}
function fresh(extra) {
  const app = load(seed(extra));
  app.sb.setupStaff();
  return app;
}
function tokenOf(sb, username, pw) {
  const r = post(sb, 'login', { username, password: pw });
  if (!r.ok) throw new Error('login 失敗 ' + username + ' ' + r.error);
  return r.data.token;
}
const hasAnySecret = (obj) => { const t = JSON.stringify(obj); return Object.values(SECRETS).some((s) => t.indexOf(s) !== -1); };
const snapshot = (sheets) => JSON.stringify(Object.keys(sheets).sort().map((k) => [k, sheets[k]._rows()]));

let phoneSeq = 0;
function mkStaff(sb, bossTok, name, org, pw) {
  post(sb, 'staffImport', { names: [name] }, bossTok);
  const lk = post(sb, 'claimLookup', { name });
  phoneSeq++;
  const prof = Object.assign({ dept: '', birthday: '1990-01-0' + (1 + (phoneSeq % 8)), phone: '09' + String(10000000 + phoneSeq), address: '新竹市測試路' + phoneSeq + '號' }, org);
  const sub = post(sb, 'claimSubmit', Object.assign({ name, emp_no: lk.data.emp_no, password: pw || 'fake-staff-pw-1' }, prof));
  if (!sub.ok) throw new Error('claimSubmit 失敗 ' + sub.error);
  const cf = post(sb, 'staffConfirm', { emp_no: lk.data.emp_no }, bossTok);
  if (!cf.ok) throw new Error('staffConfirm 失敗 ' + cf.error);
  const lg = post(sb, 'login', { username: lk.data.emp_no, password: pw || 'fake-staff-pw-1' });
  if (!lg.ok) throw new Error('同仁登入失敗 ' + lg.error);
  return { emp: lk.data.emp_no, token: lg.data.token, login: lg };
}
const turnOn = (sb) => sb.PropertiesService.getScriptProperties().setProperty('PERMS_ON', '1');

const MZT3 = ['mzt-gf', 'mzt-js', 'mzt-lzl'];
const { sb, sheets } = fresh();
const boss = tokenOf(sb, 'BOSS', PW.boss);
const P = {
  am: mkStaff(sb, boss, '區經理甲', { brand: 'mzt', unit: 'mzt-gf', title: 'am' }),
  osv: mkStaff(sb, boss, '區督導乙', { brand: 'mzt', unit: 'mzt-hq', title: 'osv' }),
  odir: mkStaff(sb, boss, '品牌總監丙', { brand: 'mzt', unit: 'mzt-hq', title: 'odir' }),
  sm: mkStaff(sb, boss, '店長丁', { brand: 'mzt', unit: 'mzt-gf', title: 'sm' }),
  fm: mkStaff(sb, boss, '廠長戊', { brand: 'ck', unit: 'ck', title: 'fm' }),
  rdd: mkStaff(sb, boss, '廚藝總監己', { brand: 'ck', unit: 'ck', title: 'rdd' }),
  ops: mkStaff(sb, boss, '營運同仁庚', { brand: 'dzy', unit: 'dzy-hq', dept: 'ops', title: 'hs' }),
  ith: mkStaff(sb, boss, '資訊總監辛', { brand: 'dzy', unit: 'dzy-hq', dept: 'it', title: 'hm' })
};
ok(sb.permInit_({ role: 'admin', id: 'u001' }).ok === true, '前置：permInit_ 建表（預設店別對照）');
turnOn(sb);
const TITLE = { am: ['store', 'am'], osv: ['office', 'osv'], odir: ['office', 'odir'], sm: ['store', 'sm'], fm: ['store', 'fm'], rdd: ['store', 'rdd'], ops: ['hq', 'hs', 'ops'], ith: ['hq', 'hm', 'it'] };
const MAP_HEAD = ['rule_id', 'ladder', 'dept', 'title', 'perm', 'active', 'updated_at', 'updated_by'];
const EX_HEAD = ['ex_id', 'emp_no', 'perm', 'mode', 'until', 'note', 'active', 'created_at', 'created_by', 'revoked_at', 'revoked_by'];
const setRows = (sh, rows) => { while (sh.getLastRow() > 0) sh.deleteRow(1); rows.forEach((r) => sh.appendRow(r)); };
const staffRow = (emp) => sheets.staff._rows().findIndex((r) => r[sb.STF_COL.emp_no] === emp);
const setExtra = (emp, val) => { const i = staffRow(emp); sheets.staff.getRange(i + 1, sb.STF_EXTRA_DEPTS_COL_NO, 1, 1).setValues([[val]]); };
const setRole = (perms) => { const i = sheets.roles._rows().findIndex((r) => r[0] === 'staff'); sheets.roles.getRange(i + 1, 3, 1, 1).setValues([[perms.join(',')]]); };
/**
 * 一格：who（假人代號）、role（staff 角色權限）、write（'rule'｜'ex'｜'extra'｜'none'）、rulePerms（主要身分規則另外給的碼）
 * 回 { perms, scope, store }：me 的 perms 與 audit_scope、proxyAuthorize_(addStore) 的 scope
 */
function cell(who, role, write, rulePerms) {
  const [ladder, title, dept] = TITLE[who];
  const emp = P[who].emp;
  const rules = [MAP_HEAD];
  let n = 1;
  const rule = (l, d, t, perm) => rules.push(['R9' + String(n++).padStart(2, '0'), l, d, t, perm, 'TRUE', '', 'u001']);
  (rulePerms || []).forEach((perm) => rule(ladder, dept || '', title, perm));
  if (write === 'rule') rule(ladder, dept || '', title, 'audit.write');
  if (write === 'extra') rule('hq', 'it', '*', 'audit.write');
  setRows(sheets.perm_map, rules);
  setRows(sheets.perm_ex, [EX_HEAD].concat(write === 'ex' ? [['XR1', emp, 'audit.write', 'add', '', '測試', 'TRUE', '', 'u001', '', '']] : []));
  Object.keys(P).forEach((k) => setExtra(P[k].emp, ''));
  if (write === 'extra') setExtra(emp, 'it:hs');
  setRole(role);
  sb.permActingReset_();
  const me = post(sb, 'me', {}, P[who].token);
  if (!me.ok) throw new Error('me 失敗 ' + who + ' ' + me.error);
  const pa = sb.proxyAuthorize_(P[who].token, 'audit', 'addStore');
  return { perms: me.data.perms, scope: me.data.audit_scope, store: pa.ok ? pa.scope : pa.code };
}
const has = (r, p) => r.perms.indexOf(p) !== -1;
const J = JSON.stringify;
const ROLES = { own: ['audit.read.own'], brand: ['audit.read.brand'], read: ['audit.read'], write: ['audit.write'], empty: [] };

// ── 1. 三種職稱 × 角色 × audit.write 來源（逐格手寫預期） ─────────────────
// 預期表：[職稱, 角色, write 來源, 規則另給, 預期範圍, 預期有 audit.read]
const OWN = { am: ['mzt-gf'], osv: [], odir: [] };
const EXPECT = [];
['am', 'osv', 'odir'].forEach((t) => {
  // 角色帶看自己店／自己品牌，write 來自規則或例外 → 收（own＝自己單位對照；brand＝墨竹亭三家）、不補 audit.read
  ['rule', 'ex'].forEach((w) => {
    EXPECT.push([t, 'own', w, [], OWN[t], false]);
    EXPECT.push([t, 'brand', w, [], MZT3, false]);
    EXPECT.push([t, 'read', w, [], 'all', true]);      // 角色帶看全部 → 不收（B2 已知設計）
    EXPECT.push([t, 'write', w, [], 'all', true]);     // 角色帶 write、沒有 brand／own → 不收（沒有可收的範圍）
    EXPECT.push([t, 'empty', w, [], 'all', true]);     // 規則只給 write、沒有 brand／own → 不收
    EXPECT.push([t, 'empty', w, ['audit.read.brand'], MZT3, false]);   // 規則給 brand → 收（原本就涵蓋的情況，對照）
  });
  // write 來自兼任身分的規則 → 不收（填寫權另有來源）
  ['own', 'brand', 'empty'].forEach((r) => EXPECT.push([t, r, 'extra', [], 'all', true]));
  EXPECT.push([t, 'read', 'extra', [], 'all', true]);
  // 角色帶 write ＝視同規則給的：規則給 brand／own → 收
  EXPECT.push([t, 'write', 'none', ['audit.read.brand'], MZT3, false]);
  EXPECT.push([t, 'write', 'none', ['audit.read.own'], OWN[t], false]);
  // 角色帶 * 不在這裡（系統管理者另有 admin 角色）；沒有 write → 不收、照改動前：角色 own／brand 不改範圍（none）
  EXPECT.push([t, 'own', 'none', [], 'none', false]);
});
EXPECT.forEach(([t, r, w, rp, wantScope, wantRead]) => {
  const got = cell(t, ROLES[r], w, rp);
  const label = `1 ${t} 角色=${r} write=${w}${rp.length ? ' 規則另給=' + rp.join('+') : ''}`;
  const scopedCase = Array.isArray(wantScope);
  const hasWrite = w !== 'none' || r === 'write';
  ok(J(got.scope) === J(wantScope) && has(got, 'audit.read') === wantRead && (!hasWrite || has(got, 'audit.write')),
    label + ` → 範圍 ${J(wantScope)}、${wantRead ? '有' : '沒有'} audit.read`, got);
  if (hasWrite) ok(scopedCase ? J(got.store) === J(wantScope) : got.store === '*', label + ` → 門市管理代轉 scope ${scopedCase ? '受限（mini 擋門市管理）' : "'*'"}`, got.store);
});

// ── 2. 其他職稱：同樣的角色組合＝改動前（origin/main）的規則 ───────────────
//    改動前：write（任何來源）存在 → 範圍全部、補 audit.read；角色 own／brand、沒有 write → 範圍照規則＋例外算（這裡沒規則＝none）
['sm', 'fm', 'rdd', 'ops', 'ith'].forEach((t) => {
  Object.keys(ROLES).forEach((r) => {
    ['rule', 'ex', 'extra'].forEach((w) => {
      if (w === 'extra' && (t === 'ith')) return;   // 資訊部本人兼任資訊部不成立
      const got = cell(t, ROLES[r], w, []);
      ok(got.scope === 'all' && has(got, 'audit.read') && has(got, 'audit.write') && got.store === '*', `2 ${t} 角色=${r} write=${w} → 同改動前：全部、有 audit.read、門市管理 '*'`, got);
    });
    const none = cell(t, ROLES[r], 'none', []);
    const wantNone = (r === 'read' || r === 'write') ? 'all' : 'none';
    ok(J(none.scope) === J(wantNone), `2 ${t} 角色=${r}、沒有 write → 同改動前：範圍 ${wantNone}`, none);
  });
});

setRole([]);
console.log(`\n通過 ${passed} / 失敗 ${failed}（共 ${passed + failed}）`);
if (failed) process.exit(1);
