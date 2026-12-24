// node test/nomaster-alert.mock.test.mjs —— 薪資主檔「有打卡沒主檔」新人：first_seen（同步）＋薪酬計算首頁提醒（單位會計）（2026-12-25）
// 做法同 staff.mock.test.mjs：把 Auth.gs／Users.gs／Staff.gs／StaffClock.gs／Code.gs 讀進同一個 vm sandbox，
// 對外 action 全程走 doPost；內部函式（結尾底線）直接呼叫（正式環境是同步員經 runGas 呼叫），並證明打 doPost 呼叫不到。
// ⚠ 所有姓名、手機、打卡編號、金鑰都是假資料（dzy 是 public repo，不得出現真實同仁資料）。

'use strict';

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(__dirname, '..', 'apps-script', 'platform');
const SRC = ['Auth.gs', 'Users.gs', 'Staff.gs', 'Regions.gs', 'StaffClock.gs', 'Perms.gs', 'PermActions.gs', 'ApprovalRoute.gs', 'Approvals.gs', 'Code.gs'].map((f) => [f, fs.readFileSync(path.join(DIR, f), 'utf8')]);

let passed = 0;
let failed = 0;
function ok(cond, label, extra) {
  if (cond) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); }
}

// ── GAS 假物件（同 staff.mock.test.mjs）──────────────────────
function makeSheet(rows) {
  const data = (rows || []).map((r) => r.slice());
  const fmt = {};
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
        setNumberFormat(f) { for (let r = 0; r < numRows; r++) fmt[row + r] = f; return range; }
      };
      return range;
    },
    appendRow(r) { data.push(r.slice()); },
    _rows: () => data.map((r) => r.slice()),
    _data: data,
    _fmt: fmt
  };
  return sheet;
}

function bytes(v) {
  if (Buffer.isBuffer(v)) return v;
  if (typeof v === 'string') return Buffer.from(v, 'utf8');
  return Buffer.from(v.map((b) => (b < 0 ? b + 256 : b) & 0xff));
}
function signed(buf) { return Array.from(buf, (b) => (b > 127 ? b - 256 : b)); }

function load(seed, srcList) {
  const sheets = {};
  Object.keys(seed).forEach((k) => { sheets[k] = makeSheet(seed[k]); });
  const ss = {
    getSheetByName: (n) => sheets[n] || null,
    insertSheet: (n) => { sheets[n] = makeSheet([]); return sheets[n]; }
  };
  const cache = new Map();
  const props = { HMAC_SECRET: 'fake-hmac-for-clock-tests' };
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
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = v; } }) },
    CacheService: { getScriptCache: () => ({
      get: (k) => { const e = cache.get(k); if (!e) return null; if (e.exp && Date.now() > e.exp) { cache.delete(k); return null; } return e.v; },
      put: (k, v, ttl) => cache.set(k, { v, exp: ttl ? Date.now() + ttl * 1000 : null }),
      remove: (k) => cache.delete(k)
    }) },
    ContentService: { MimeType: { JSON: 'JSON' }, createTextOutput: (t) => ({ setMimeType() { return this; }, getContent: () => t }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) }
  };
  vm.createContext(sandbox);
  (srcList || SRC).forEach(([f, code]) => vm.runInContext(code, sandbox, { filename: f }));
  return { sb: sandbox, sheets, cache, props };
}

function post(sb, action, payload, token) {
  return JSON.parse(sb.doPost({ postData: { contents: JSON.stringify({ action, token: token || '', payload: payload || {} }) } }).getContent());
}

const ADMIN_PW = 'fake-admin-pw-01';
function freshSeed(h) {
  const salt = 'salt-admin';
  return {
    users: [
      ['id', 'username', 'name', 'role', 'node', 'salt', 'hash', 'active', 'created_at', 'last_login_at'],
      ['u001', 'BOSS', '系統管理者', 'admin', '', salt, h.hashPassword_(ADMIN_PW, salt), 'TRUE', '', '']
    ],
    roles: [['role', 'name_zh', 'perms'], ['admin', '系統管理者', '*'], ['staff', '員工', ''], ['hr', '人資', 'platform.staff,platform.self']],
    module_secrets: [['backend_id', 'level', 'secret']],
    login_log: [['at', 'username', 'ip_hash', 'result']]
  };
}
const HASHER = load({ users: [[]], roles: [[]], module_secrets: [[]], login_log: [[]] }).sb;

function fresh(srcList) {
  const app = load(freshSeed(HASHER), srcList);
  app.sb.setupStaff();
  app.tok = post(app.sb, 'login', { username: 'BOSS', password: ADMIN_PW }).data.token;
  return app;
}

// ── 時間 ────────────────────────────────────────────────────
const pad = (n) => (n < 10 ? '0' : '') + n;
function taipei(offsetMs) {
  const t = new Date(Date.now() + (offsetMs || 0) + 8 * 3600 * 1000);
  return t.getUTCFullYear() + '-' + pad(t.getUTCMonth() + 1) + '-' + pad(t.getUTCDate()) + ' ' + pad(t.getUTCHours()) + ':' + pad(t.getUTCMinutes()) + ':' + pad(t.getUTCSeconds());
}
const MIN = 60000;
const nowT = (min) => taipei((min || 0) * MIN);
const dayT = (days) => taipei((days || 0) * 86400000).slice(0, 10);

// ── 資料 ────────────────────────────────────────────────────
const PROF = (over) => Object.assign({ brand: 'mzt', unit: 'mzt-gf', dept: '', title: 'pt', birthday: '1995-05-05', phone: '0911222333', address: '新竹市測試路一段1號' }, over || {});
function claimApprove(app, name, pw, over) {
  const { sb, tok } = app;
  post(sb, 'staffImport', { names: [name] }, tok);
  const lk = post(sb, 'claimLookup', { name });
  const sub = post(sb, 'claimSubmit', Object.assign({ name, emp_no: lk.data.emp_no, password: pw }, PROF(over)));
  if (!sub.ok) throw new Error('claimSubmit ' + sub.error);
  const cf = post(sb, 'staffConfirm', { emp_no: lk.data.emp_no }, tok);
  if (!cf.ok) throw new Error('staffConfirm ' + cf.error);
  const lg = post(sb, 'login', { username: lk.data.emp_no, password: pw });
  if (!lg.ok) throw new Error('login ' + lg.error);
  return { emp: lk.data.emp_no, token: lg.data.token, name };
}
const MZT_GF = (title) => ({ brand: 'mzt', unit: 'mzt-gf', title: title || 'sm' });
const MZT_JS = (title) => ({ brand: 'mzt', unit: 'mzt-js', title: title || 'sm' });

function rowsOf(app, name) {
  const rows = app.sheets[name]._rows();
  const head = rows[0];
  return rows.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] === undefined ? '' : r[i]])));
}
const maps = (app) => rowsOf(app, 'staff_clock');
const eq6 = (a, b) => (b === undefined ? JSON.stringify(a) === JSON.stringify(['cf', 'gf', 'hq', 'mztgf', 'mztjs', 'mztlzl', 'mztmc', 'mztrg', 'mztwx']) : JSON.stringify(a) === JSON.stringify(b));
const jobs = (app) => rowsOf(app, 'clock_outbox');
const staffOf = (app, emp) => rowsOf(app, 'staff').find((r) => r.emp_no === emp);
const mapOf = (app, emp, store) => maps(app).filter((m) => m.emp_no === emp && (!store || m.store_code === store));
const lastJob = (app, kind) => jobs(app).filter((j) => !kind || j.kind === kind).pop();
function allCellText(app) {
  return Object.keys(app.sheets).map((k) => app.sheets[k]._rows().map((r) => r.join('|')).join('\n')).join('\n') + '\n' + JSON.stringify(app.props);
}
function setCell(app, sheet, rowIdx0, header, value) {
  const head = app.sheets[sheet]._data[0];
  app.sheets[sheet]._data[rowIdx0][head.indexOf(header)] = value;
}
function setStaff(app, emp, header, value) {
  const idx = app.sheets.staff._data.findIndex((r) => r[0] === emp);
  setCell(app, 'staff', idx, header, value);
}
function setMap(app, store, eid, header, value) {
  const idx = app.sheets.staff_clock._data.findIndex((r, i) => i > 0 && r[1] === store && r[2] === eid);
  if (idx < 0) throw new Error('no map row ' + store + ':' + eid);
  setCell(app, 'staff_clock', idx, header, value);
}
// 直接給某人一筆 confirmed 對照（模擬已建好）
function giveMap(app, emp, store, eid, role, extra) {
  const e = Object.assign({ state: 'confirmed', source: 'created', roster_active: 'TRUE', last_punch: '' }, extra || {});
  app.sheets.staff_clock._data.push([emp, store, eid, role, e.state, e.source, e.roster_active, e.last_punch, 'tester', nowT(), nowT()]);
}
const rosterRow = (eid, name, over) => Object.assign({ emp_id: eid, name, active: true, created_at: '2026-01-01', removed_at: '', line_bound: true, last_punch: '2026-10-10', src_store: '', src_emp_id: '' }, over || {});
const clockNowIso = () => nowT(0);


const syncOf = (app, store) => JSON.parse(app.props['CLOCK_SYNC_' + store] || '{}');
const nomasterOf = (app, store) => (syncOf(app, store).payroll_diff || []).filter((x) => x.kind === 'nomaster');
const R = (eid, name, lp) => rosterRow(eid, name, { last_punch: lp === undefined ? dayT(-3) : lp, active: true });
const M = (store, eid, name) => ({ store, emp_id: eid, name });
const at = (days) => dayT(days) + ' 00:10:00';
const J = (x) => JSON.stringify(x);
const bridge = await import('../modules/payroll/bridge.js');

// ============================================================
// 第一部分：first_seen（StaffClock.gs clkStampNoMasterFirstSeen_）
// ============================================================
(() => {
  const app = fresh();
  const { sb } = app;
  const sCol = (h) => app.sheets.staff._data[0].indexOf(h);
  const mk = (name, unit) => { const e = claimApprove(app, name, 'pw-' + name + '-0001', MZT_GF('pt')).emp; app.sheets.staff._data.find((y) => y[sCol('emp_no')] === e)[sCol('unit')] = unit; return e; };
  const old = mk('舊同事', 'mzt-gf'), a = mk('新人甲', 'mzt-gf'), b = mk('新人乙', 'mzt-gf');
  giveMap(app, old, 'mztgf', 'N01', 'home'); giveMap(app, a, 'mztgf', 'N90', 'home'); giveMap(app, b, 'mztgf', 'N91', 'home');
  const pay = [M('MZTGF', 'N01', '舊同事')];

  // (a) 第一次偵測：first_seen＝今天
  let r = sb.clockRosterApply_('mztgf', [R('N01', '舊同事'), R('N90', '新人甲')], pay, at(0));
  let nm = nomasterOf(app, 'mztgf');
  ok(r.ok && nm.length === 1 && nm[0].emp_id === 'N90' && nm[0].first_seen === dayT(0), 'FS1 (a) 第一次偵測到 → first_seen＝今天（台北日期）', nm);
  ok(/^\d{4}-\d{2}-\d{2}$/.test(nm[0].first_seen) && Object.keys(nm[0]).sort().join() === ['emp_id', 'emp_no', 'first_seen', 'hint_emp_ids', 'kind', 'last_punch', 'master_active', 'pay_store', 'payroll_name', 'roster_active', 'roster_name'].join(), 'FS1 契約：欄位名 first_seen、格式 YYYY-MM-DD，其他欄位原樣沒有多沒有少', Object.keys(nm[0]));

  // (b) 第二天同步：沿用前一天的 first_seen；新加的人是今天
  r = sb.clockRosterApply_('mztgf', [R('N01', '舊同事'), R('N90', '新人甲'), R('N91', '新人乙')], pay, at(1));
  nm = nomasterOf(app, 'mztgf');
  const fa = nm.find((x) => x.emp_id === 'N90'), fb = nm.find((x) => x.emp_id === 'N91');
  ok(nm.length === 2 && fa.first_seen === dayT(0) && fb.first_seen === dayT(1), 'FS2 (b) 第二天同步：N90 沿用第一天、新出現的 N91 ＝第二天', nm);
  r = sb.clockRosterApply_('mztgf', [R('N01', '舊同事'), R('N90', '新人甲'), R('N91', '新人乙')], pay, at(2));
  nm = nomasterOf(app, 'mztgf');
  ok(nm.find((x) => x.emp_id === 'N90').first_seen === dayT(0) && nm.find((x) => x.emp_id === 'N91').first_seen === dayT(1), 'FS2 (b) 第三天仍沿用最初日期（不會每天重算）', nm);

  // 同步沒讀到薪資主檔：保留上次結果（first_seen 跟著保留）
  r = sb.clockRosterApply_('mztgf', [R('N01', '舊同事')], null, at(3));
  nm = nomasterOf(app, 'mztgf');
  ok(nm.length === 2 && nm.every((x) => x.first_seen) && syncOf(app, 'mztgf').pay_state === 'unavailable', 'FS3 這次沒讀到薪資主檔 → 保留上次結果與 first_seen', nm);

  // (c) 消失後又出現 → 重新起算：N90 先建了主檔（消失），N91 一直都在
  r = sb.clockRosterApply_('mztgf', [R('N01', '舊同事'), R('N90', '新人甲'), R('N91', '新人乙')], pay.concat([M('MZTGF', 'N90', '新人甲')]), at(4));
  nm = nomasterOf(app, 'mztgf');
  ok(nm.length === 1 && nm[0].emp_id === 'N91' && nm[0].first_seen === dayT(1), 'FS4 N90 建了主檔後消失、N91 仍沿用 first_seen', nm);
  r = sb.clockRosterApply_('mztgf', [R('N01', '舊同事'), R('N90', '新人甲'), R('N91', '新人乙')], pay, at(5));
  nm = nomasterOf(app, 'mztgf');
  ok(nm.length === 2 && nm.find((x) => x.emp_id === 'N90').first_seen === dayT(5) && nm.find((x) => x.emp_id === 'N91').first_seen === dayT(1), 'FS4 (c) N90 主檔被停掉又再出現 → 重新起算＝當天；N91 不受影響', nm);

  // 舊格式（上一份沒有 first_seen 的 nomaster）→ 今天；first_seen 壞掉的值不沿用
  const raw = syncOf(app, 'mztgf');
  raw.payroll_diff.forEach((x) => { if (x.kind === 'nomaster') delete x.first_seen; });
  raw.payroll_diff.find((x) => x.emp_id === 'N91').first_seen = '昨天';
  app.props.CLOCK_SYNC_mztgf = JSON.stringify(raw);
  r = sb.clockRosterApply_('mztgf', [R('N01', '舊同事'), R('N90', '新人甲'), R('N91', '新人乙')], pay, at(6));
  nm = nomasterOf(app, 'mztgf');
  ok(nm.length === 2 && nm.every((x) => x.first_seen === dayT(6)), 'FS5 上一份沒有／不是日期格式的 first_seen → 當天起算', nm);

  // 只有 nomaster 才加欄位；missing／name 不加
  r = sb.clockRosterApply_('mztgf', [R('N01', '舊同事'), R('N90', '新人甲'), R('N91', '新人乙')], pay.concat([M('MZTGF', 'N77', '不存在的人')]), at(7));
  const diff = syncOf(app, 'mztgf').payroll_diff;
  ok(diff.some((x) => x.kind === 'missing') && diff.filter((x) => x.kind !== 'nomaster').every((x) => !('first_seen' in x)), 'FS6 missing 等其他類別沒有 first_seen', diff);

  // clockAlerts（總部）有帶 first_seen（nomaster 才有）
  const al = post(sb, 'clockAlerts', {}, app.tok).data.payroll_diff;
  ok(al.filter((x) => x.kind === 'nomaster').every((x) => x.first_seen === dayT(7) || x.first_seen === dayT(6)) && al.filter((x) => x.kind !== 'nomaster').every((x) => !('first_seen' in x)), 'FS7 clockAlerts 的 payroll_diff：nomaster 帶 first_seen、其他類別不帶', al);
})();

// (d) 加 first_seen 的程式丟錯：同步照常完成、payroll_diff 筆數與判定不變，錯誤有記錄
(() => {
  const app = fresh();
  const { sb } = app;
  const sCol = (h) => app.sheets.staff._data[0].indexOf(h);
  const mk = (name) => claimApprove(app, name, 'pw-' + name + '-0001', MZT_GF('pt')).emp;
  const old = mk('舊同事'), a = mk('新人甲');
  giveMap(app, old, 'mztgf', 'N01', 'home'); giveMap(app, a, 'mztgf', 'N90', 'home');
  const pay = [M('MZTGF', 'N01', '舊同事')];
  const roster = [R('N01', '舊同事'), R('N90', '新人甲')];
  const base = sb.clockRosterApply_('mztgf', roster, pay, at(0));
  const baseN = nomasterOf(app, 'mztgf').length;
  // 讓「讀上一份結果」那行丟錯
  const origState = sb.clkSyncState_;
  sb.clkSyncState_ = (store) => { const o = origState(store); return new Proxy(o, { get: (t, k) => { if (k === 'payroll_diff') throw new Error('模擬：上一份同步結果壞掉'); return t[k]; } }); };
  const errs = [];
  const origErr = sb.console.error;
  sb.console = Object.assign({}, sb.console, { error: (...x) => errs.push(x.join(' ')) });
  let r, threw = '';
  try { r = sb.clockRosterApply_('mztgf', roster, pay, at(1)); } catch (e) { threw = e.message; }
  sb.clkSyncState_ = origState;
  const nm = nomasterOf(app, 'mztgf');
  ok(threw === '' && r && r.ok && r.data.payroll_diff === base.data.payroll_diff, 'FS8 (d) 加 first_seen 丟錯：同步照常完成（ok:true）、payroll_diff 筆數不變', { threw, r });
  ok(nm.length === baseN && nm[0].emp_id === 'N90' && !('first_seen' in nm[0]), 'FS8 (d) 該筆照舊寫入、只是沒有 first_seen', nm);
  ok(errs.some((e) => e.indexOf('clkStampNoMasterFirstSeen_') !== -1 && e.indexOf('模擬') !== -1), 'FS8 (d) 錯誤有寫進 console.error（不是空 catch）', errs);
})();

// ============================================================
// 第二部分：薪酬計算首頁提醒（Approvals.gs payrollNoMasterAlerts、modules/payroll/bridge.js noMasterAlertRows）
// ============================================================
(() => {
  const app = fresh();
  const { sb, sheets } = app;
  const sCol = (h) => sheets.staff._data[0].indexOf(h);
  const mkIn = (name, over) => claimApprove(app, name, 'pw-' + name + '-0001', over);
  const setUnit = (e, unit) => { sheets.staff._data.find((y) => y[sCol('emp_no')] === e)[sCol('unit')] = unit; };
  const FIN = (title) => ({ brand: 'dzy', unit: 'dzy-hq', dept: 'fin', title: title || 'hs' });

  // 門市同仁：金山（mzt-js）與光復（mzt-gf）各有主檔的舊人、沒主檔的新人
  const oldGF = mkIn('舊光復', MZT_GF('pt')), newGF1 = mkIn('新光復甲', MZT_GF('pt')), newGF2 = mkIn('新光復乙', MZT_GF('pt'));
  const oldJS = mkIn('舊金山', MZT_JS('pt')), newJS = mkIn('新金山', MZT_JS('pt'));
  giveMap(app, oldGF.emp, 'mztgf', 'N01', 'home'); giveMap(app, newGF1.emp, 'mztgf', 'N90', 'home'); giveMap(app, newGF2.emp, 'mztgf', 'N91', 'home');
  giveMap(app, oldJS.emp, 'mztjs', 'J01', 'home'); giveMap(app, newJS.emp, 'mztjs', 'J90', 'home');
  // 觀看的人
  const acctGF = mkIn('會計光復', FIN()), acctGF2 = mkIn('會計光復二', FIN()), acctJS = mkIn('會計金山', FIN());
  const acctOther = mkIn('會計別單位', FIN()), finHead = mkIn('財務主管', FIN('hm'));
  const hr = mkIn('人資同仁', { brand: 'dzy', unit: 'dzy-hq', dept: 'hr', title: 'hs' });
  const sm = mkIn('光復店長', MZT_GF('sm'));
  const leftAcct = mkIn('離職會計', FIN());
  // apv_accountants：光復＝兩位有效＋一位已調出財務部（不算有效）；金山＝沒有任何設定
  sheets.apv_accountants = makeSheet([['unit', 'emps', 'updated_at', 'updated_by'],
    ['mzt-gf', [acctGF.emp, acctGF2.emp, leftAcct.emp].join(','), 1, 'x'], ['mzt-lzl', acctOther.emp, 1, 'x']]);
  setStaff(app, leftAcct.emp, 'dept', 'it');   // 調出財務部＝不再算有效單位會計

  const al = (who) => post(sb, 'payrollNoMasterAlerts', {}, who.token || who);
  const sync = (n) => {
    sb.clockRosterApply_('mztgf', [R('N01', '舊光復'), R('N90', '新光復甲'), R('N91', '新光復乙')], [M('MZTGF', 'N01', '舊光復')], nowT(n));
    sb.clockRosterApply_('mztjs', [R('J01', '舊金山'), R('J90', '新金山')], [M('MZTJS', 'J01', '舊金山')], nowT(n + 1));
  };
  const hasDiff = (store) => nomasterOf(app, store).length;
  sync(1);
  ok(hasDiff('mztgf') === 2 && hasDiff('mztjs') === 1, 'AL0 前置：光復 2 位、金山 1 位 nomaster', [nomasterOf(app, 'mztgf'), nomasterOf(app, 'mztjs')]);

  // (e) 該單位的單位會計看得到；別單位會計、一般同仁（人資、店長）看不到
  let r = al(acctGF);
  ok(r.ok && r.data.items.length === 1 && r.data.items[0].unit === 'mzt-gf' && r.data.items[0].count === 2 && r.data.items[0].no_acct === false
    && r.data.items[0].names.join() === '新光復甲,新光復乙' && r.data.items[0].unit_name === '新竹光復', 'AL1 (e) 光復的單位會計：看到光復一則（2 位、姓名、單位名稱）', r);
  ok(al(acctGF2).data.items.length === 1 && al(acctGF2).data.items[0].unit === 'mzt-gf', 'AL1 (e) 光復的第二位單位會計也看得到');
  ok(al(acctOther).data.items.length === 0, 'AL2 (e) 別的單位（mzt-lzl）的會計看不到光復、金山', al(acctOther));
  ok(al(hr).data.items.length === 0 && al(sm).data.items.length === 0 && al(acctJS).data.items.length === 0, 'AL3 (e) 人資、店長、沒被設成任何單位會計的財務同仁都看不到（不放寬成所有人／所有會計）');
  ok(al(leftAcct).data.items.length === 0, 'AL4 (e) 已調出財務部的前單位會計看不到（apvAcctLive_ 過濾）');
  ok(al('bad-token').ok === false, 'AL5 沒登入／token 不對 → 失敗，不回資料');

  // (g) 沒設會計的單位（金山）：只有財務部主管（能改單位會計設定的人）看得到，且標 no_acct
  r = al(finHead);
  ok(r.ok && r.data.items.length === 1 && r.data.items[0].unit === 'mzt-js' && r.data.items[0].no_acct === true && r.data.items[0].names.join() === '新金山', 'AL6 (g) 金山沒設會計 → 財務部主管看到金山（no_acct）；光復有有效會計，主管不重複看到', r);
  ok(al(acctGF).data.items.every((x) => x.unit !== 'mzt-js') && al(acctJS).data.items.length === 0 && al(acctOther).data.items.length === 0 && al(hr).data.items.length === 0, 'AL6 (g) 金山這則：單位會計們（別單位）、財務同仁、人資都看不到');
  r = post(sb, 'payrollNoMasterAlerts', {}, app.tok);
  ok(r.ok && r.data.items.map((x) => x.unit).join() === 'mzt-js', 'AL7 (g) 系統管理者（也能設定單位會計）同樣只看到沒設會計的單位', r);
  // 光復的會計全部失效 → 退回財務部主管看光復
  sheets.apv_accountants._data[1][1] = leftAcct.emp;
  ok(al(finHead).data.items.map((x) => x.unit).sort().join() === 'mzt-gf,mzt-js' && al(finHead).data.items.every((x) => x.no_acct) && al(acctGF).data.items.length === 0, 'AL8 (g) 光復只剩失效的會計 ＝ 沒有有效會計 → 財務部主管看到光復，原會計看不到');
  sheets.apv_accountants._data[1][1] = [acctGF.emp, acctGF2.emp].join(',');
  // 金山新設了會計 → 主管不再看到金山
  sheets.apv_accountants._data.push(['mzt-js', acctJS.emp, 1, 'x']);
  ok(al(acctJS).data.items.map((x) => x.unit).join() === 'mzt-js' && al(finHead).data.items.length === 0, 'AL9 金山設了單位會計 → 他看得到、主管不再看到');

  // 個資（白名單）：每一個 item 的鍵集合必須剛好等於允許的這幾個；names 只能是字串；data 只有 items
  const ITEM_KEYS = ['count', 'names', 'no_acct', 'unit', 'unit_name', 'unknown_unit'];
  const all = [al(acctGF), al(finHead), al(app.tok), al(acctJS)];
  const shapeOk = all.every((x) => Object.keys(x.data).join() === 'items' && x.data.items.every((it) => Object.keys(it).sort().join() === ITEM_KEYS.join()
    && it.names.every((n) => typeof n === 'string') && typeof it.count === 'number' && typeof it.unit === 'string' && typeof it.unit_name === 'string' && typeof it.no_acct === 'boolean' && typeof it.unknown_unit === 'boolean'));
  ok(shapeOk && all.some((x) => x.data.items.length > 0), 'AL10 個資白名單：每個 item 的鍵剛好是 count／names／no_acct／unit／unit_name／unknown_unit，沒有任何多的欄位（電話、打卡帳號代碼、薪資、身分證都進不來）', all);

  // 一個人在單位 A 沒有會計、同單位全部同步後消失 → 提醒自動不見（(f)）
  sb.clockRosterApply_('mztgf', [R('N01', '舊光復'), R('N90', '新光復甲'), R('N91', '新光復乙')], [M('MZTGF', 'N01', '舊光復'), M('MZTGF', 'N90', '新光復甲')], nowT(10));
  ok(al(acctGF).data.items[0].count === 1 && al(acctGF).data.items[0].names.join() === '新光復乙', 'AL11 其中一位建了主檔、同步後 → 件數與名單自動減少');
  sb.clockRosterApply_('mztgf', [R('N01', '舊光復'), R('N90', '新光復甲'), R('N91', '新光復乙')], [M('MZTGF', 'N01', '舊光復'), M('MZTGF', 'N90', '新光復甲'), M('MZTGF', 'N91', '新光復乙')], nowT(11));
  r = al(acctGF);
  ok(r.ok && r.data.items.length === 0, 'AL12 (f) 光復全部建了主檔、同步後沒有 nomaster → 沒有提醒', r);
  ok(al(finHead).data.items.map((x) => x.unit).join() === '' , 'AL12 (f) 主管也沒有光復的提醒（金山已有會計）');
  // 同仁自己沒單位（空白）的 nomaster 不會被列出：不屬於任何單位的 → 不報（本來判定就要求計薪店有值，這裡只確認不崩）
  ok(al(app.tok).ok, 'AL13 沒有任何 nomaster 項目也不報錯');
})();


// ============================================================
// 第三部分：驗收員補的情境（2026-12-25）：多單位會計、偽造 payload、單位不明、換類別、UTC 換日、13 位
// ============================================================
(() => {
  const app = fresh();
  const { sb, sheets } = app;
  const sCol = (h) => sheets.staff._data[0].indexOf(h);
  const mkIn = (name, over) => claimApprove(app, name, 'pw-' + name + '-0001', over);
  const setUnit = (e, unit) => { sheets.staff._data.find((y) => y[sCol('emp_no')] === e)[sCol('unit')] = unit; };
  const FIN = (title) => ({ brand: 'dzy', unit: 'dzy-hq', dept: 'fin', title: title || 'hs' });
  const oldGF = mkIn('舊光復', MZT_GF('pt')), newGF = mkIn('新光復', MZT_GF('pt'));
  const oldJS = mkIn('舊金山', MZT_JS('pt')), newJS = mkIn('新金山', MZT_JS('pt'));
  const blank = mkIn('新空白', MZT_GF('pt')), gone = mkIn('新無此單位', MZT_GF('pt')), ghost = mkIn('新幽靈', MZT_GF('pt'));
  giveMap(app, oldGF.emp, 'mztgf', 'N01', 'home'); giveMap(app, newGF.emp, 'mztgf', 'N90', 'home');
  giveMap(app, blank.emp, 'mztgf', 'N91', 'home'); giveMap(app, gone.emp, 'mztgf', 'N92', 'home'); giveMap(app, ghost.emp, 'mztgf', 'N93', 'home');
  giveMap(app, oldJS.emp, 'mztjs', 'J01', 'home'); giveMap(app, newJS.emp, 'mztjs', 'J90', 'home');
  const multi = mkIn('會計兩單位', FIN()), onlyGF = mkIn('會計只光復', FIN()), finHead = mkIn('財務主管', FIN('hm'));
  const hr = mkIn('人資同仁', { brand: 'dzy', unit: 'dzy-hq', dept: 'hr', title: 'hs' }), sm = mkIn('光復店長', MZT_GF('sm'));
  sheets.apv_accountants = makeSheet([['unit', 'emps', 'updated_at', 'updated_by'], ['mzt-gf', [multi.emp, onlyGF.emp].join(','), 1, 'x'], ['mzt-js', multi.emp, 1, 'x']]);
  const al = (who, payload) => post(sb, 'payrollNoMasterAlerts', payload || {}, who.token || who);
  sb.clockRosterApply_('mztgf', [R('N01', '舊光復'), R('N90', '新光復'), R('N91', '新空白'), R('N92', '新無此單位'), R('N93', '新幽靈')], [M('MZTGF', 'N01', '舊光復')], at(0));
  sb.clockRosterApply_('mztjs', [R('J01', '舊金山'), R('J90', '新金山')], [M('MZTJS', 'J01', '舊金山')], at(0));
  ok(nomasterOf(app, 'mztgf').length === 4 && nomasterOf(app, 'mztjs').length === 1, 'U0 前置：光復 4 位（含之後要弄成單位不明的 3 位）、金山 1 位 nomaster');

  let r = al(multi);
  ok(r.data.items.map((x) => x.unit).sort().join() === 'mzt-gf,mzt-js' && r.data.items.every((x) => !x.unknown_unit), 'U1 同一人同時是兩個單位的會計 → 看到兩則（各單位一則）', r);
  ok(al(onlyGF).data.items.map((x) => x.unit).join() === 'mzt-gf', 'U2 只是光復的會計 → 只看到光復，看不到金山');

  const forge = { unit: 'mzt-js', emp_no: multi.emp, emp: multi.emp, as: multi.emp, actor: multi.emp, token: multi.token, user: { id: 'u001' }, role: 'admin' };
  ok(J(al(onlyGF, forge)) === J(al(onlyGF)) && J(al(hr, forge)) === J(al(hr)) && al(hr, forge).data.items.length === 0 && J(al(sm, forge)) === J(al(sm)), 'U3 偽造 payload（unit／emp_no／emp／as／token／role）無效：與不帶 payload 的結果一模一樣，人資與店長仍是空', al(onlyGF, forge));
  ok(J(al(finHead, forge)) === J(al(finHead)) && J(post(sb, 'payrollNoMasterAlerts', { token: app.tok, as: 'admin' }, onlyGF.token)) === J(al(onlyGF)), 'U3 夾別人（含系統管理者）的 token 欄位、冒充身分都沒用');

  // 同步在先、同仁名單之後才改，所以狀態是舊的：單位空白／單位不在組織／對不到同仁名單
  setUnit(blank.emp, '');
  setUnit(gone.emp, 'zz-no-such-unit');
  const st = JSON.parse(app.props.CLOCK_SYNC_mztgf);
  st.payroll_diff.find((x) => x.emp_id === 'N93').emp_no = 'DZY999';
  app.props.CLOCK_SYNC_mztgf = JSON.stringify(st);
  const unk = (who) => al(who).data.items.filter((x) => x.unknown_unit);
  const mine = unk(finHead);
  ok(mine.length === 1 && mine[0].unit === '' && mine[0].count === 3 && mine[0].no_acct === false && mine[0].names.slice().sort().join() === ['新幽靈', '新無此單位', '新空白'].sort().join(), 'U4 單位空白／不在組織／對不到同仁名單的新人 → 財務部主管看到一則「單位不明」（3 位）', mine);
  ok(unk(app.tok).length === 1 && unk(app.tok)[0].count === 3, 'U5 系統管理者（apvAcctCanEdit_）也看得到單位不明那則');
  ok(unk(multi).length === 0 && unk(onlyGF).length === 0 && unk(sm).length === 0 && unk(hr).length === 0, 'U6 單位會計（含兩單位的）、店長、人資都看不到單位不明那則');
  ok(al(multi).data.items.map((x) => x.unit).sort().join() === 'mzt-gf,mzt-js' && al(multi).data.items.find((x) => x.unit === 'mzt-gf').count === 1 && al(onlyGF).data.items.length === 1 && al(hr).data.items.length === 0 && al(sm).data.items.length === 0, 'U7 既有單位的可見範圍不變：會計仍只看到自己單位（光復現在只剩 1 位正常歸單位），人資、店長仍空');
  ok(al(finHead).data.items.length === 1 && al(finHead).data.items[0].unknown_unit === true, 'U8 財務部主管：兩個單位都有有效會計 → 看不到單位的提醒，只有單位不明一則');
  setUnit(blank.emp, 'mzt-gf');
  ok(unk(finHead)[0].count === 2 && al(multi).data.items.find((x) => x.unit === 'mzt-gf').count === 2, 'U9 補上單位後：從單位不明移到該單位（單位不明 2 位、光復會計看到 2 位）');
})();

(() => {
  const mkApp = () => {
    const app = fresh();
    const e = (name, store, eid) => { const x = claimApprove(app, name, 'pw-' + name + '-0001', MZT_GF('pt')).emp; giveMap(app, x, store, eid, 'home'); return x; };
    e('舊同事', 'mztgf', 'N01'); e('新人甲', 'mztgf', 'N90');
    return app;
  };
  const pay = [M('MZTGF', 'N01', '舊同事')];
  const ros = (lp) => [R('N01', '舊同事', lp), R('N90', '新人甲', lp)];

  const a = mkApp();
  a.props.CLOCK_SYNC_mztgf = JSON.stringify({ at: '', unmapped: [], name_diff: [], payroll_diff: [{ kind: 'name', emp_id: 'N90', first_seen: '2020-01-01', roster_name: '新人甲', payroll_name: '別名' }], pay_state: 'ok', pay_at: '' });
  a.sb.clockRosterApply_('mztgf', ros(dayT(-3)), pay, at(0));
  const nm = nomasterOf(a, 'mztgf');
  ok(nm.length === 1 && nm[0].first_seen === dayT(0), 'FS9 上一份同一帳號是 kind=name（帶著舊 first_seen）、這一份變 nomaster → first_seen＝今天，不沿用', nm);

  const at8 = (ms, expect, label, punch) => {
    const b = mkApp();
    b.sb.clockRosterApply_('mztgf', ros(punch), pay, ms);
    const x = nomasterOf(b, 'mztgf');
    ok(x.length === 1 && x[0].first_seen === expect, label, x);
  };
  at8(Date.UTC(2026, 11, 24, 16, 10), '2026-12-25', 'FS10 UTC 12/24 16:10 ＝ 台北 12/25 00:10 → first_seen 2026-12-25', '2026-12-20');
  at8(Date.UTC(2026, 11, 24, 15, 59), '2026-12-24', 'FS10 UTC 12/24 15:59 ＝ 台北 12/24 23:59 → first_seen 2026-12-24', '2026-12-20');
  at8(Date.UTC(2026, 11, 31, 16, 0), '2027-01-01', 'FS10 UTC 12/31 16:00 ＝ 台北隔年 01/01 00:00 → first_seen 2027-01-01（跨年）', '2026-12-28');
})();

(() => {
  const app = fresh();
  const { sb, sheets } = app;
  const acct = claimApprove(app, '會計十三', 'pw-acct13-0001', { brand: 'dzy', unit: 'dzy-hq', dept: 'fin', title: 'hs' });
  sheets.apv_accountants = makeSheet([['unit', 'emps', 'updated_at', 'updated_by'], ['mzt-gf', acct.emp, 1, 'x']]);
  const old = claimApprove(app, '舊同事', 'pw-old13-0001', MZT_GF('pt')).emp;
  giveMap(app, old, 'mztgf', 'N01', 'home');
  const roster = [R('N01', '舊同事')];
  for (let i = 0; i < 13; i++) {
    const nm = '新人' + String.fromCharCode(65 + i);
    const e = claimApprove(app, nm, 'pw-n' + i + '-0001', MZT_GF('pt')).emp;
    giveMap(app, e, 'mztgf', 'M' + (10 + i), 'home');
    roster.push(R('M' + (10 + i), nm));
  }
  sb.clockRosterApply_('mztgf', roster, [M('MZTGF', 'N01', '舊同事')], at(0));
  const it = post(sb, 'payrollNoMasterAlerts', {}, acct.token).data.items;
  ok(nomasterOf(app, 'mztgf').length === 13 && it.length === 1 && it[0].count === 13 && it[0].names.length === 10, 'T13 13 位新人：count＝13、names 只有 10 筆', it);
  const row = bridge.noMasterAlertRows({ ok: true, data: { items: it } });
  ok(row.length === 1 && row[0].text.indexOf('有 13 位新人') !== -1 && row[0].text.indexOf('…等') !== -1, 'T13 前端文字寫 13 位、並標「…等」', row);
})();


// ============================================================
// 第四部分：獨立審查第 1 輪 B1（寫入容量）、B2（names 不放員工編號）、first_seen 日期要合法
// ============================================================
(() => {
  // origin/main 的 StaffClock.gs（改動前的基準，用來對照「改動前寫得進去的、改動後一定也寫得進去」）
  const ORIGIN_SRC = SRC.map(([f, code]) => (f === 'StaffClock.gs' ? [f, fs.readFileSync(path.join(__dirname, 'fixtures', 'StaffClock.origin.gs.txt'), 'utf8')] : [f, code]));
  const build = (srcList, nBig) => {
    const app = fresh(srcList);
    const mk = (name, eid) => { const x = claimApprove(app, name, 'pw-' + name + '-0001', MZT_GF('pt')).emp; giveMap(app, x, 'mztgf', eid, 'home'); return x; };
    mk('舊同事', 'N01');
    const roster = [R('N01', '舊同事')];
    for (let i = 0; i < nBig; i++) { mk('新人' + String.fromCharCode(65 + i), 'M' + (10 + i)); roster.push(R('M' + (10 + i), '新人' + String.fromCharCode(65 + i))); }
    return { app, roster };
  };
  // 有容量上限的假 setProperty：CLOCK_SYNC_ 開頭的值超過 limit 個字元就丟例外（Apps Script 單值上限的縮影）
  const capLimit = (app, limit) => {
    const props = app.props;
    app.sb.PropertiesService = { getScriptProperties: () => ({ getProperty: (k) => (k in props ? props[k] : null), setProperty: (k, v) => {
      if (k.indexOf('CLOCK_SYNC_') === 0 && String(v).length > limit) throw new Error('Argument too large: value');
      props[k] = v;
    } }) };
  };
  const syncOnce = (b) => b.app.sb.clockRosterApply_('mztgf', b.roster, [M('MZTGF', 'N01', '舊同事')], at(0));
  const strip = (str) => { const o = JSON.parse(str); o.payroll_diff.forEach((x) => { delete x.first_seen; }); return JSON.stringify(o); };
  const quiet = (app) => { const errs = []; app.sb.console = Object.assign({}, app.sb.console, { error: (...x) => errs.push(x.join(' ')) }); return errs; };
  const N = 5;

  // 量尺寸：無上限跑一次
  const ref = build(SRC, N); syncOnce(ref);
  const withStr = ref.app.props.CLOCK_SYNC_mztgf, withoutStr = strip(withStr);
  ok(nomasterOf(ref.app, 'mztgf').length === N && withStr.length - withoutStr.length === N * ',"first_seen":"2026-12-25"'.length, 'CAP0 前置：5 位 nomaster，帶 first_seen 比不帶多 5×26 字元', [withStr.length, withoutStr.length]);
  const LIMIT = withoutStr.length;   // 剛好放得下「不帶 first_seen」的版本

  // (i) 不帶剛好寫得進去、帶了會超限：同步 ok、存下的內容與 origin/main 逐位元組相同（＝沒有 first_seen）、有錯誤記錄
  const orig = build(ORIGIN_SRC, N); capLimit(orig.app, LIMIT);
  const ro = syncOnce(orig);
  const mine = build(SRC, N); capLimit(mine.app, LIMIT); const errs = quiet(mine.app);
  const rm = syncOnce(mine);
  ok(ro.ok && rm.ok && rm.data.payroll_diff === ro.data.payroll_diff, 'CAP1 (i) 超限時同步仍成功（origin/main 在這個上限本來就寫得進去）', [ro, rm]);
  ok(mine.app.props.CLOCK_SYNC_mztgf === orig.app.props.CLOCK_SYNC_mztgf && mine.app.props.CLOCK_SYNC_mztgf === withoutStr && mine.app.props.CLOCK_SYNC_mztgf.indexOf('first_seen') === -1, 'CAP1 (i) 存下的 state 與 origin/main 寫出的逐位元組相同，沒有 first_seen', mine.app.props.CLOCK_SYNC_mztgf);
  ok(errs.some((e) => e.indexOf('clkSetSyncState_') !== -1 && e.indexOf('略過 first_seen') !== -1), 'CAP1 (i) 有錯誤記錄「略過 first_seen」', errs);

  // (ii) 不帶也超限：行為與 origin/main 相同（同樣丟同樣的錯、state 沒被改動）
  const orig2 = build(ORIGIN_SRC, N), mine2 = build(SRC, N);
  syncOnce(orig2); syncOnce(mine2);   // 先各寫一份舊 state（無上限）
  const before1 = orig2.app.props.CLOCK_SYNC_mztgf, before2 = mine2.app.props.CLOCK_SYNC_mztgf;
  capLimit(orig2.app, LIMIT - 1); capLimit(mine2.app, LIMIT - 1); quiet(mine2.app);
  const tryRun = (b) => { try { syncOnce(b); return ''; } catch (e) { return e.message; } };
  const e1 = tryRun(orig2), e2 = tryRun(mine2);
  ok(e1 !== '' && e1 === e2, 'CAP2 (ii) 不帶 first_seen 也超限：origin/main 與改動後都丟出同一個錯誤（不多吞）', [e1, e2]);
  ok(orig2.app.props.CLOCK_SYNC_mztgf === before1 && mine2.app.props.CLOCK_SYNC_mztgf === before2 && before2.indexOf('first_seen') !== -1, 'CAP2 (ii) 寫入失敗時 state 都維持寫入前的內容', 1);

  // (iii) 正常大小：帶 first_seen 寫入；上限剛好放得下帶的版本也是
  const ok3 = build(SRC, N); capLimit(ok3.app, withStr.length); const e3 = quiet(ok3.app);
  syncOnce(ok3);
  ok(ok3.app.props.CLOCK_SYNC_mztgf === withStr && e3.length === 0, 'CAP3 (iii) 上限剛好放得下帶 first_seen 的版本 → 帶 first_seen 寫入、沒有錯誤記錄');

  // 關卡本身（staffRename 讀改寫同一份 state 也走它）：帶 first_seen 超限 → 去掉再寫；本來就沒有 first_seen → 原錯誤照丟
  const g = fresh(); const ge = quiet(g);
  g.sb.PropertiesService = { getScriptProperties: () => ({ getProperty: () => null, setProperty: (k, v) => { if (String(v).length > 100) throw new Error('too big'); g.props[k] = v; } }) };
  g.sb.clkSetSyncState_('CLOCK_SYNC_x', { a: 1, payroll_diff: [{ kind: 'nomaster', emp_id: 'E1', first_seen: '2026-12-25' }, { kind: 'name', emp_id: 'E2' }] });
  ok(g.props.CLOCK_SYNC_x === '{"a":1,"payroll_diff":[{"kind":"nomaster","emp_id":"E1"},{"kind":"name","emp_id":"E2"}]}' && ge.length === 1, 'CAP4 關卡：帶 first_seen 超限 → 拿掉後內容與改動前一致、記錄一筆', [g.props.CLOCK_SYNC_x, ge]);
  let thrown = '';
  try { g.sb.clkSetSyncState_('CLOCK_SYNC_y', { pad: 'x'.repeat(100), payroll_diff: [{ kind: 'name', emp_id: 'E2' }] }); } catch (e) { thrown = e.message; }
  ok(thrown === 'too big' && !('CLOCK_SYNC_y' in g.props), 'CAP4 關卡：沒有 first_seen 可拿的內容超限 → 原錯誤照丟、不寫入');
})();

// B2：names 不放員工編號；first_seen 沿用要是真的日期
(() => {
  const app = fresh();
  const { sb, sheets } = app;
  const sCol = (h) => sheets.staff._data[0].indexOf(h);
  const FIN = { brand: 'dzy', unit: 'dzy-hq', dept: 'fin', title: 'hs' };
  const acct = claimApprove(app, '會計無名', 'pw-acct-noname-1', FIN);
  const finHead = claimApprove(app, '主管無名', 'pw-head-noname-1', Object.assign({}, FIN, { title: 'hm' }));
  sheets.apv_accountants = makeSheet([['unit', 'emps', 'updated_at', 'updated_by'], ['mzt-gf', acct.emp, 1, 'x']]);
  const old = claimApprove(app, '舊同事', 'pw-old-noname1', MZT_GF('pt')).emp;
  const noName = claimApprove(app, '將無名', 'pw-noname-0001', MZT_GF('pt')).emp;
  const ghost = claimApprove(app, '將消失', 'pw-ghost-0001', MZT_GF('pt')).emp;
  giveMap(app, old, 'mztgf', 'N01', 'home'); giveMap(app, noName, 'mztgf', 'N90', 'home'); giveMap(app, ghost, 'mztgf', 'N91', 'home');
  sb.clockRosterApply_('mztgf', [R('N01', '舊同事'), R('N90', ''), R('N91', '')], [M('MZTGF', 'N01', '舊同事')], at(0));
  // 同仁名單的姓名之後被清空（狀態是舊的）；另一位在同仁名單裡查無此人
  sheets.staff._data.find((y) => y[sCol('emp_no')] === noName)[sCol('name')] = '';
  const st = JSON.parse(app.props.CLOCK_SYNC_mztgf);
  st.payroll_diff.find((x) => x.emp_id === 'N91').emp_no = 'DZY999';
  app.props.CLOCK_SYNC_mztgf = JSON.stringify(st);
  const a1 = post(sb, 'payrollNoMasterAlerts', {}, acct.token).data.items, a2 = post(sb, 'payrollNoMasterAlerts', {}, finHead.token).data.items;
  const allNames = a1.concat(a2).reduce((acc, it) => acc.concat(it.names), []);
  ok(a1.length === 1 && a1[0].unit === 'mzt-gf' && a1[0].count === 1 && a1[0].names.join() === '姓名未填', 'NN1 B2 姓名全空：仍計入 count，names 放固定文字「姓名未填」（單位會計看到正常單位那一位）', a1);
  ok(a2.length === 1 && a2[0].unknown_unit === true && a2[0].count === 1 && a2[0].names.join() === '姓名未填', 'NN2 B2 對不到同仁名單且打卡名冊也沒姓名：單位不明那則也是「姓名未填」', a2);
  ok(allNames.length === 2 && allNames.every((n) => !/^DZY\d+$/i.test(n) && !/^[A-Z]{1,3}-?\d{2,}$/.test(n) && [noName, ghost, 'DZY999', 'N90', 'N91'].indexOf(n) === -1), 'NN3 白名單斷言：names 每個元素都不是員工編號或打卡帳號代碼的樣式', allNames);

  // first_seen 沿用要是合法日期
  const app2 = fresh();
  const e = claimApprove(app2, '新人甲', 'pw-newa-0000001', MZT_GF('pt')).emp, o = claimApprove(app2, '舊同事', 'pw-old2-0000001', MZT_GF('pt')).emp;
  giveMap(app2, o, 'mztgf', 'N01', 'home'); giveMap(app2, e, 'mztgf', 'N90', 'home');
  for (const bad of ['2026-99-99', '2026-02-30', '2026-13-01']) {
    app2.props.CLOCK_SYNC_mztgf = JSON.stringify({ at: '', unmapped: [], name_diff: [], payroll_diff: [{ kind: 'nomaster', emp_id: 'N90', first_seen: bad }], pay_state: 'ok', pay_at: '' });
    app2.sb.clockRosterApply_('mztgf', [R('N01', '舊同事'), R('N90', '新人甲')], [M('MZTGF', 'N01', '舊同事')], at(0));
    const x = nomasterOf(app2, 'mztgf');
    ok(x.length === 1 && x[0].first_seen === dayT(0), 'FS11 上一份 first_seen=' + bad + '（格式對但不是真的日期）→ 不沿用，改用今天', x);
  }
  app2.props.CLOCK_SYNC_mztgf = JSON.stringify({ at: '', unmapped: [], name_diff: [], payroll_diff: [{ kind: 'nomaster', emp_id: 'N90', first_seen: '2026-02-28' }], pay_state: 'ok', pay_at: '' });
  app2.sb.clockRosterApply_('mztgf', [R('N01', '舊同事'), R('N90', '新人甲')], [M('MZTGF', 'N01', '舊同事')], at(0));
  ok(nomasterOf(app2, 'mztgf')[0].first_seen === '2026-02-28', 'FS11 合法日期（2026-02-28）照常沿用');
})();

// 前端轉換：modules/payroll/bridge.js noMasterAlertRows
(() => {
  const f = bridge.noMasterAlertRows;
  const one = f({ ok: true, data: { items: [{ unit: 'mzt-mc', unit_name: '墨竹亭美村', count: 2, names: ['甲', '乙'], no_acct: false }] } });
  ok(Array.isArray(one) && one.length === 1 && one[0].level === 'warn' && one[0].view === 'emp'
    && one[0].text === '墨竹亭美村 有 2 位新人有打卡、還沒建薪資主檔：甲、乙。請到「薪酬管理 → 差異清單」的「① 新人」按「帶入」。', 'FE1 文字、級別（warn＝需要處理）與連結（員工設定）照交辦格式', one);
  const na = f({ ok: true, data: { items: [{ unit: 'u', unit_name: 'X店', count: 1, names: ['丙'], no_acct: true }] } });
  ok(na[0].text.endsWith('（此單位尚未設定單位會計）') && na[0].text.indexOf('X店 有 1 位新人') === 0, 'FE2 沒設會計的單位：文字加「（此單位尚未設定單位會計）」', na);
  const two = f({ ok: true, data: { items: [{ unit_name: 'A', count: 1, names: ['甲'] }, { unit_name: 'B', count: 3, names: ['乙', '丙', '丁'] }] } });
  ok(two.length === 2 && two[0].text.startsWith('A ') && two[1].text.startsWith('B '), 'FE3 一個單位一則');
  const many = f({ ok: true, data: { items: [{ unit_name: 'A', count: 12, names: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'] }] } });
  ok(many[0].text.indexOf('有 12 位') !== -1 && many[0].text.indexOf('10…等') !== -1, 'FE4 名單被截斷時標「…等」、件數仍是實際人數', many);
  const unk = f({ ok: true, data: { items: [{ unit: '', unit_name: '', count: 2, names: ['甲', '乙'], no_acct: false, unknown_unit: true }] } });
  ok(unk.length === 1 && unk[0].level === 'warn' && unk[0].view === 'emp' && unk[0].text === '有 2 位新人有打卡、還沒建薪資主檔，但同仁名單沒有填所屬單位，或填的單位對不上：甲、乙。請先補正單位，再到「薪酬管理 → 差異清單」的「① 新人」按「帶入」。', 'FE6 單位不明：文字照交辦格式', unk);
  ok(f({ ok: true, data: { items: [{ unit: '', unit_name: '', count: 0, names: [], unknown_unit: true }, { unit: 'x', unit_name: '', count: 1, names: ['甲'] }] } }) === undefined, 'FE7 單位不明但沒有人、或一般項目沒有單位名稱 → 不畫');
  ok(f({ ok: true, data: { items: [] } }) === undefined && f({ ok: false }) === undefined && f(null) === undefined && f({ ok: true, data: {} }) === undefined, 'FE5 沒有項目、讀不到、舊後端（不認得 action）→ undefined（殼照沒有 alerts() 畫，不顯示錯誤）');
})();

console.log(`\n通過 ${passed}／${passed + failed}`);
process.exit(failed ? 1 : 0);
