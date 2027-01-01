// node test/staff-clock.mock.test.mjs —— 員工名單統一 平台後端驗收（docs/personnel/master-data/task.md 階段 2：B1–B10、B7b、B8b）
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
const SRC = ['Auth.gs', 'Users.gs', 'Staff.gs', 'Regions.gs', 'StaffClock.gs', 'Perms.gs', 'PermActions.gs', 'StoreOps.gs', 'Code.gs'].map((f) => [f, fs.readFileSync(path.join(DIR, f), 'utf8')]);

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

function load(seed) {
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
  SRC.forEach(([f, code]) => vm.runInContext(code, sandbox, { filename: f }));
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

function fresh() {
  const app = load(freshSeed(HASHER));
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

// 驗證用 key 開頭
const FAKE_LINK_KEY = 'FAKELINKKEY-0000-ZZZ';

// ============================================================
// B1 分頁建立
// ============================================================
(() => {
  const app = fresh();
  const { sb, sheets } = app;
  sb.setupStaff(); sb.setupStaff();
  ok(sheets.clock_stores._rows()[0].join() === 'store_code,store_name,unit_code,enabled,payroll_store', 'B1 clock_stores 表頭逐字（含 payroll_store）');
  ok(sheets.staff_clock._rows()[0].join() === 'emp_no,store_code,emp_id,role,state,source,roster_active,last_punch,confirmed_by,confirmed_at,updated_at,line_h,line_kid,line_bound_at,line_ok_at,duty_mgr', 'B1 staff_clock 表頭逐字（spec §2.3＋LINE 認身分四欄＋duty_mgr）');
  ok(sheets.clock_outbox._rows()[0].join() === 'job_id,kind,emp_no,store_code,emp_id,name,op_id,expect_json,state,tries,next_at,lease_until,last_error,created_at,updated_at,done_at', 'B1 clock_outbox 表頭逐字（spec §2.4 v2）');
  const stores = sheets.clock_stores._rows().slice(1);
  ok(stores.length === 9 && stores.map((r) => r[0]).join() === 'gf,mztjs,mztgf,mztlzl,mztmc,mztrg,mztwx,hq,cf', 'B1 預設九列（2026-10-29 加 mztmc、2026-11-01 加 mztrg、2026-11-04 加 mztwx）、store_code 照契約', stores);
  ok(stores.map((r) => r[2]).join('|') === 'mala-gf|mzt-js|mzt-gf|mzt-lzl|mzt-mc|mzt-rg|mzt-wx|dzy-hq,mzt-hq,mala-hq,yiwu-hq|ck', 'B1 unit_code 依 org 預設單位對上（hq 一列放四個總部與品牌辦公室單位）', stores.map((r) => r[2]));
  ok(stores.every((r) => String(r[3]) === 'TRUE'), 'B1 預設全部啟用');
  const head = sheets.staff._rows()[0];
  ok(head.length === 28 && head[24] === 'hire_date' && head[25] === 'last_day' && head[26] === 'extra_depts' && head[27] === 'line_revoked_at', 'B1 staff 右側補 hire_date、last_day、extra_depts、line_revoked_at');
  ok(head.slice(0, 24).join() === sb.STF_HEADERS.join(), 'B1 staff 原 24 欄不變');
  // 只補不覆蓋
  sheets.clock_stores._data[1][3] = 'FALSE';
  sheets.clock_stores._data[1][1] = '自訂店名';
  sb.setupStaff();
  ok(sheets.clock_stores._data[1][3] === 'FALSE' && sheets.clock_stores._data[1][1] === '自訂店名' && sheets.clock_stores._rows().length === 10, 'B1 重跑只補不覆蓋：總部改過的 clock_stores 列不動、不重複');
  // 既有試算表（staff 只有 24 欄、沒有三個新分頁）→ 補上
  const old = load(freshSeed(HASHER));
  old.sb.setupStaff();
  old.sheets.staff._data[0].length = 24;          // 模擬舊版 24 欄表頭
  ['clock_stores', 'staff_clock', 'clock_outbox'].forEach((n) => delete old.sheets[n]);
  old.sb.setupStaff();
  ok(old.sheets.staff._rows()[0].length === 28 && old.sheets.clock_outbox && old.sheets.clock_stores._rows().length === 10, 'B1 舊試算表（24 欄、無新分頁）跑 setupStaff 後補齊');
  // unit_code 查不到 → 留空（org 預設少了央廚單位時）
  const noCk = load(freshSeed(HASHER));
  noCk.sb.STF_DEFAULT_ORG = noCk.sb.STF_DEFAULT_ORG.filter((r) => !(r[0] === 'unit' && r[1] === 'ck'));
  const blank = noCk.sb.clkDefaultStoreRows_();
  ok(blank.length === 9 && blank.find((r) => r[0] === 'cf')[2] === '' && blank.find((r) => r[0] === 'gf')[2] === 'mala-gf', 'B1 org 查不到對應單位 → unit_code 留空，其他照填');
  // 表頭不一致 → 停下回錯
  const bad = fresh();
  bad.sheets.clock_outbox._data[0][3] = 'store_codeX';
  let threw = '';
  try { bad.sb.setupStaff(); } catch (e) { threw = e.message; }
  ok(threw.indexOf('clock_outbox') !== -1 && threw.indexOf('表頭') !== -1, 'B1 表頭不一致 → setupStaff 停下回錯', threw);
  const bad2 = fresh();
  bad2.sheets.staff._data[0][25] = 'lastday';
  threw = '';
  try { bad2.sb.setupStaff(); } catch (e) { threw = e.message; }
  ok(threw.indexOf('staff') !== -1, 'B1 staff 右側表頭被改過 → 停下回錯', threw);
  const mgr = claimApprove(bad, '壞頭店長', 'mgr-bad-pw-01', MZT_GF('sm'));
  const before = bad.sheets.staff._rows().length;
  const r = post(bad.sb, 'staffCreateByUnit', { name: '新人壞頭', title: 'pt', hire_date: dayT(0), phone: '0922000111' }, mgr.token);
  ok(r.ok === false && r.code === 'setup_failed' && bad.sheets.staff._rows().length === before, 'B1 action 遇到表頭不一致回 setup_failed、不寫任何資料', r);
})();

// ============================================================
// B2 staffCreateByUnit
// ============================================================
(() => {
  const app = fresh();
  const { sb, sheets, tok } = app;
  const mgrGF = claimApprove(app, '店長甲', 'mgr-a-pw-01', MZT_GF('sm'));
  const mgrJS = claimApprove(app, '店長乙', 'mgr-b-pw-01', MZT_JS('sm'));
  const crew = claimApprove(app, '計時丙', 'crew-c-pw-01', MZT_GF('pt'));
  const head = claimApprove(app, '部主丁', 'head-d-pw-01', { brand: 'dzy', unit: 'dzy-hq', dept: 'it', title: 'hm' });
  const ceo = claimApprove(app, '主管戊', 'ceo-e-pw-01', { brand: 'dzy', unit: 'dzy-hq', dept: 'it', title: 'ceo' });
  const body = (o) => Object.assign({ name: '新人一', title: 'pt', hire_date: dayT(-3), phone: '0922000111' }, o || {});

  const r1 = post(sb, 'staffCreateByUnit', body({ unit: 'mzt-js' }), mgrGF.token);   // 夾帶別的單位 → 忽略
  ok(r1.ok && /^DZY\d{3}$/.test(r1.data.emp_no) && r1.data.job_id && r1.data.store_code === 'mztgf', 'B2 店長新增：回 emp_no 與 job_id', r1);
  const s1 = staffOf(app, r1.data.emp_no);
  ok(s1.unit === 'mzt-gf' && s1.brand === 'mzt' && s1.status === 'unclaimed' && s1.title === 'pt' && s1.hire_date === dayT(-3) && s1.last_day === '', 'B2 ★payload 夾 unit 被忽略：建在店長自己的單位；status unclaimed、hire_date 寫進右側欄', s1);
  const j1 = jobs(app).find((j) => j.job_id === r1.data.job_id);
  ok(j1 && j1.kind === 'add' && j1.emp_no === r1.data.emp_no && j1.store_code === 'mztgf' && j1.state === 'pending' && j1.name === '新人一', 'B2 ★staff 與 add 單在同一支呼叫內都寫好', j1);
  ok(/^J\d{14}-[0-9a-f]{4}$/.test(j1.job_id) && j1.op_id === 'dzy:' + j1.job_id, 'B2/B4 job_id、op_id 照共用契約格式', j1);
  const u1 = sheets.users._rows().find((r) => r[1] === r1.data.emp_no);
  ok(u1 && u1[3] === 'staff' && u1[7] === 'TRUE', 'B2 同時建 users 帳號（和 staffAdd 一樣）');

  const r2 = post(sb, 'staffCreateByUnit', body({ name: '新人二', phone: '0922000112' }), mgrGF.token);
  ok(r2.ok && r2.data.emp_no !== r1.data.emp_no && r2.data.job_id !== r1.data.job_id, 'B2 ★連續兩次新增號碼不同、待辦單不同', [r1.data, r2.data]);
  const empNums = sheets.staff._rows().slice(1).map((r) => r[0]);
  ok(new Set(empNums).size === empNums.length, 'B2 staff 的 emp_no 全表唯一');
  const maxBefore = Math.max(...empNums.map((e) => +e.slice(3)));
  ok(+r2.data.emp_no.slice(3) === maxBefore, 'B2 DZY 接最大號（連號）');

  // emp_no 唯一檢查：users 有人佔了號碼（沒有 staff 列）→ 接號跳過去；若接號函式出錯回到已存在的號碼 → 擋
  sheets.users._data.push(['u900', 'DZY050', '佔號者', 'staff', '', '', '', 'TRUE', '', '']);
  const r3 = post(sb, 'staffCreateByUnit', body({ name: '新人三', phone: '0922000113' }), mgrGF.token);
  ok(r3.ok && +r3.data.emp_no.slice(3) === 51, 'B2 users 那邊佔了的號碼也算（接 DZY051）', r3);
  const orig = sb.stfMaxEmpNum_;
  sb.stfMaxEmpNum_ = () => +r1.data.emp_no.slice(3) - 1;   // 模擬取號錯誤：會撞到已存在的 emp_no
  const staffRowsBefore = sheets.staff._rows().length, jobsBefore = jobs(app).length;
  const r4 = post(sb, 'staffCreateByUnit', body({ name: '新人四', phone: '0922000114' }), mgrGF.token);
  sb.stfMaxEmpNum_ = orig;
  ok(r4.ok === false && r4.code === 'emp_conflict' && sheets.staff._rows().length === staffRowsBefore && jobs(app).length === jobsBefore, 'B2 ★emp_no 唯一檢查：撞號時整筆拒絕，什麼都沒寫', r4);

  // 擋同名
  const dup = post(sb, 'staffCreateByUnit', body({ name: '新人一', phone: '0922000115' }), mgrGF.token);
  ok(dup.ok === false && dup.code === 'duplicate_name' && dup.error.indexOf('加註') !== -1, 'B2 ★同單位在職同名擋（訊息教他加註）', dup);
  const dup2 = post(sb, 'staffCreateByUnit', body({ name: '新人 一', phone: '0922000115' }), mgrGF.token);
  ok(dup2.ok === false && dup2.code === 'duplicate_name', 'B2 同名比對忽略空白');
  const okNote = post(sb, 'staffCreateByUnit', body({ name: '新人一-B', phone: '0922000115' }), mgrGF.token);
  ok(okNote.ok, 'B2 加註後可以新增');
  // 他店的店長不能因為同名被擋（不同單位）？—— 未認領的同名全名單都擋（避免認領時查到兩個）
  const cross = post(sb, 'staffCreateByUnit', body({ name: '新人一' }), mgrJS.token);
  ok(cross.ok === false && cross.code === 'duplicate_name', 'B2 他單位也有同名「未認領」的人 → 擋（認領時會查到兩個）');
  // 擋的規則不變，只換提示文字：教他「第一次使用→待審核」，不是叫他加註（加註會讓同一個人有兩個編號）
  ok(cross.error.indexOf('第一次使用') !== -1 && cross.error.indexOf('人資') !== -1 && cross.error.indexOf('待審核') !== -1,
    'B2 ★同名還沒開通：訊息教「第一次使用」「待審核」並提到人資', cross);
  ok(cross.error.indexOf('姓名-B') !== -1 && /^名單上已經有同名、還沒開通的同仁/.test(cross.error), 'B2 同名還沒開通：仍保留「另一位同名才加註」的範例，用語是「還沒開通」', cross);
  ok(cross.error !== dup.error && dup.error.indexOf('第一次使用') === -1 && dup.error === '這個單位已經有同名的在職同仁，請在姓名後加註（例如「姓名-B」）區分',
    'B2 ★同單位在職同名那句不變', dup);
  ok(Object.keys(cross).sort().join() === 'code,error,ok', 'B2 回傳形狀不變（ok／error／code）', cross);

  // 權限
  ok(post(sb, 'staffCreateByUnit', body({ name: '新人五' }), crew.token).code === 'no_perm', 'B2 計時同仁不能新增');
  ok(post(sb, 'staffCreateByUnit', body({ name: '新人五', unit: 'dzy-hq', dept: 'it' }), head.token).code === 'no_perm', 'B2 ★總部部門主管（hq rank≥2）不能走店長路徑');
  ok(post(sb, 'staffCreateByUnit', body({ name: '新人五', unit: 'dzy-hq', dept: 'it' }), ceo.token).code === 'no_perm', 'B2 ★總部 rank≥3 的主管也被拒');
  ok(post(sb, 'staffCreateByUnit', body({ name: '新人五' }), '').ok === false, 'B2 沒登入被拒');
  ok(post(sb, 'staffCreateByUnit', body({ name: '新人五', title: 'sv' }), mgrGF.token).code === 'bad_input', 'B2 店長新增停用的督導職稱 → 擋');
  ok(post(sb, 'staffCreateByUnit', body({ name: '新人五', title: 'am' }), mgrGF.token).code === 'no_perm', 'B2 店長新增區經理（2026-10-20 起門市職稱、職級比自己高）→ 擋');
  ok(post(sb, 'staffCreateByUnit', body({ name: '新人五', title: 'fm' }), mgrGF.token).code === 'bad_input', 'B2 門市新增中央工廠專用的廠長 → 擋（單位限定職稱）');
  ok(post(sb, 'staffCreateByUnit', body({ name: '新人五', title: 'hs' }), mgrGF.token).ok === false, 'B2 門市單位選總部職稱 → 擋');

  // 總部：可指定單位；單位沒有打卡 → job_id=null
  const hqNoClock = post(sb, 'staffCreateByUnit', body({ name: '新人六', unit: 'yiwu-wx' }), tok);
  ok(hqNoClock.ok && hqNoClock.data.job_id === null && hqNoClock.data.store_code === null && staffOf(app, hqNoClock.data.emp_no).unit === 'yiwu-wx', 'B2 ★總部可指定單位；單位（一悟竹北）沒有對應打卡 → job_id=null、不寫待辦單', hqNoClock);
  const hqJS = post(sb, 'staffCreateByUnit', body({ name: '新人七', unit: 'mzt-js' }), tok);
  ok(hqJS.ok && jobs(app).find((j) => j.job_id === hqJS.data.job_id).store_code === 'mztjs', 'B2 總部指定金山 → add 單的店是 mztjs');
  const hqNeedDept = post(sb, 'staffCreateByUnit', body({ name: '新人八', unit: 'dzy-hq', title: 'hs' }), tok);
  ok(hqNeedDept.ok === false, 'B2 總部單位有部門清單 → 部門必填');
  const hqHq = post(sb, 'staffCreateByUnit', body({ name: '新人八', unit: 'dzy-hq', dept: 'it', title: 'hs' }), tok);
  ok(hqHq.ok && hqHq.data.store_code === 'hq', 'B2 總部單位 → 打卡店 hq');

  // 輸入驗證
  ok(post(sb, 'staffCreateByUnit', body({ name: '' }), mgrGF.token).ok === false, 'B2 姓名必填');
  ok(post(sb, 'staffCreateByUnit', body({ name: '長'.repeat(31) }), mgrGF.token).ok === false, 'B2 姓名最多 30 字');
  ok(post(sb, 'staffCreateByUnit', body({ name: '新人九', phone: '123' }), mgrGF.token).ok === false, 'B2 手機格式');
  ok(post(sb, 'staffCreateByUnit', body({ name: '新人九', hire_date: '2026-02-30' }), mgrGF.token).ok === false, 'B2 到職日必須是有效日期');
  ok(post(sb, 'staffCreateByUnit', body({ name: '新人九', hire_date: '' }), mgrGF.token).ok === false, 'B2 到職日必填');

  // staff_log 不含個資
  const log = sheets.staff_log._rows().filter((r) => r[2] === 'add_by_unit').map((r) => r.join('|')).join('\n');
  ok(log.length > 0 && log.indexOf('0922000111') === -1 && log.indexOf('新人一') === -1 && log.indexOf(dayT(-3)) === -1, 'B2 staff_log 不含姓名、手機、到職日', log);

  // 其他功能不受影響：新人可照第一期認領
  const lk = post(sb, 'claimLookup', { name: '新人二' });
  ok(lk.ok && lk.data.emp_no === r2.data.emp_no, 'B2 建好的新人可以照第一期流程認領（claimLookup 找得到）');
})();

// ============================================================
// B3 staffLeave／staffLeaveCancel
// ============================================================
// B3b 2026-10-25 審查 A-02：店長不能對職級跟自己一樣或更高的同店同仁登記／撤銷離職
(() => {
  const app = fresh();
  const { sb, tok } = app;
  const sm = claimApprove(app, '職店長甲', 'rk-sm-pw-001', MZT_GF('sm'));
  const sm2 = claimApprove(app, '職店長乙', 'rk-sm-pw-002', MZT_GF('sm'));
  const am = claimApprove(app, '職區經理', 'rk-am-pw-001', MZT_GF('am'));
  const pt = claimApprove(app, '職同仁一', 'rk-pt-pw-001', MZT_GF('pt'));
  const up = post(sb, 'staffLeave', { emp_no: am.emp, last_day: dayT(1) }, sm.token);
  ok(up.ok === false && up.code === 'no_perm' && staffOf(app, am.emp).last_day === '', 'B3b ★店長不能登記同店區經理離職', up);
  ok(post(sb, 'staffLeave', { emp_no: sm2.emp, last_day: dayT(1) }, sm.token).code === 'no_perm', 'B3b ★同級（另一位店長）也擋');
  ok(post(sb, 'staffLeave', { emp_no: pt.emp, last_day: dayT(1) }, sm.token).ok, 'B3b 店長登記同店店員 OK');
  ok(post(sb, 'staffLeave', { emp_no: am.emp, last_day: dayT(1) }, tok).ok, 'B3b 總部登記區經理 OK');
  ok(post(sb, 'staffLeaveCancel', { emp_no: am.emp }, sm.token).code === 'no_perm' && staffOf(app, am.emp).last_day === dayT(1), 'B3b ★店長不能撤銷總部替區經理登記的離職');
})();

(() => {
  const app = fresh();
  const { sb, sheets, tok } = app;
  const mgrGF = claimApprove(app, '離店長甲', 'mgr-a-pw-01', MZT_GF('sm'));
  const mgrJS = claimApprove(app, '離店長乙', 'mgr-b-pw-01', MZT_JS('sm'));
  const a = claimApprove(app, '離同仁一', 'crew-1-pw-01', MZT_GF('pt'));
  const b = claimApprove(app, '離同仁二', 'crew-2-pw-01', MZT_JS('pt'));
  const hrp = claimApprove(app, '離人資', 'hr-hr-pw-001', { brand: 'dzy', unit: 'dzy-hq', dept: 'hr', title: 'hs' });
  sheets.users._data.find((r) => r[1] === hrp.emp)[3] = 'hr';
  const hrTok = post(sb, 'login', { username: hrp.emp, password: 'hr-hr-pw-001' }).data.token;

  const r = post(sb, 'staffLeave', { emp_no: a.emp, last_day: dayT(5) }, mgrGF.token);
  ok(r.ok && r.data.last_day === dayT(5) && r.data.can_cancel === true, 'B3 店長登記自己單位同仁離職（未來日期）', r);
  ok(staffOf(app, a.emp).last_day === dayT(5), 'B3 last_day 寫進 staff 右側欄');
  ok(post(sb, 'staffLeave', { emp_no: a.emp, last_day: dayT(0) }, mgrGF.token).ok, 'B3 可以改日期（今天）');
  ok(post(sb, 'staffLeave', { emp_no: a.emp, last_day: dayT(-7) }, mgrGF.token).ok, 'B3 店長往回補 7 天內可以（含第 7 天）');
  const past = post(sb, 'staffLeave', { emp_no: a.emp, last_day: dayT(-8) }, mgrGF.token);
  ok(past.ok === false && past.code === 'last_day_past', 'B3 ★店長：早於今天超過 7 天被擋', past);
  ok(post(sb, 'staffLeave', { emp_no: a.emp, last_day: dayT(-30) }, tok).ok, 'B3 ★總部不擋往回');
  ok(post(sb, 'staffLeave', { emp_no: a.emp, last_day: '2026-13-01' }, tok).ok === false, 'B3 日期格式要對');
  ok(post(sb, 'staffLeave', { emp_no: a.emp, last_day: dayT(900) }, tok).ok === false, 'B3 太遠的未來不收');
  ok(post(sb, 'staffLeave', { emp_no: b.emp, last_day: dayT(3) }, mgrGF.token).code === 'no_perm', 'B3 ★店長不能動別單位的人');
  ok(post(sb, 'staffLeave', { emp_no: a.emp, last_day: dayT(3) }, b.token).code === 'no_perm', 'B3 一般同仁不能登記（用 b 試：a 上面已登記過去的離職日，2026-10-30 起 token 當場失效）');
  ok(post(sb, 'staffLeave', { emp_no: b.emp, last_day: dayT(3) }, mgrJS.token).ok, 'B3 他店店長動自己店的人 OK');
  ok(post(sb, 'staffLeave', { emp_no: 'DZY999', last_day: dayT(3) }, tok).code === 'not_found', 'B3 找不到同仁');
  // 不能對自己登記離職
  const self = post(sb, 'staffLeave', { emp_no: mgrGF.emp, last_day: dayT(3) }, mgrGF.token);
  ok(self.ok === false && self.code === 'self_leave', 'B3 ★店長不能對自己登記離職', self);
  const selfHr = post(sb, 'staffLeave', { emp_no: hrp.emp, last_day: dayT(3) }, hrTok);
  ok(selfHr.ok === false && selfHr.code === 'self_leave', 'B3 ★總部（人資）也不能對自己登記離職', selfHr);
  ok(post(sb, 'staffLeave', { emp_no: mgrGF.emp, last_day: dayT(3) }, hrTok).ok, 'B3 總部可以替店長登記');
  ok(post(sb, 'staffLeaveCancel', { emp_no: mgrGF.emp }, mgrGF.token).code === 'self_leave', 'B3 店長不能自己撤銷（避免推翻總部的決定）');

  // 撤銷
  ok(post(sb, 'staffLeave', { emp_no: a.emp, last_day: dayT(2) }, mgrGF.token).ok, 'B3 （重設 a 的最後上班日為未來）');
  const c1 = post(sb, 'staffLeaveCancel', { emp_no: a.emp }, mgrGF.token);
  ok(c1.ok && staffOf(app, a.emp).last_day === '', 'B3 撤銷：last_day 清空', c1);
  ok(post(sb, 'staffLeaveCancel', { emp_no: a.emp }, mgrGF.token).code === 'no_leave', 'B3 沒登記不能撤銷');
  post(sb, 'staffLeave', { emp_no: a.emp, last_day: dayT(0) }, mgrGF.token);
  ok(post(sb, 'staffLeaveCancel', { emp_no: a.emp }, mgrGF.token).ok, 'B3 ★last_day 當天結束前仍可撤銷');
  post(sb, 'staffLeave', { emp_no: a.emp, last_day: dayT(-2) }, mgrGF.token);
  const late = post(sb, 'staffLeaveCancel', { emp_no: a.emp }, mgrGF.token);
  ok(late.ok === false && late.code === 'leave_passed', 'B3 ★last_day 已過 → 不能撤銷', late);
  ok(post(sb, 'staffLeaveCancel', { emp_no: a.emp }, tok).code === 'leave_passed', 'B3 總部也一樣（過了就走復職）');
  // 已停用
  post(sb, 'staffSetActive', { emp_no: b.emp, active: false }, tok);
  ok(post(sb, 'staffLeave', { emp_no: b.emp, last_day: dayT(1) }, mgrJS.token).code === 'already_disabled', 'B3 ★已停用的人不能登記離職');
  const lg = sheets.staff_log._rows().filter((x) => x[2] === 'leave_set' || x[2] === 'leave_cancel').map((x) => x.join('|')).join('\n');
  ok(lg.length > 0 && lg.indexOf(dayT(5)) === -1 && lg.indexOf('離同仁') === -1, 'B3 staff_log 只記事件，不記日期與姓名');
})();

// ============================================================
// B4 clock_outbox 狀態機：claim／done／retry／jobStatus
// ============================================================
(() => {
  const app = fresh();
  const { sb, sheets, tok } = app;
  const mgr = claimApprove(app, '單店長', 'mgr-a-pw-01', MZT_GF('sm'));
  const c1 = post(sb, 'staffCreateByUnit', { name: '單新人一', title: 'pt', hire_date: dayT(0), phone: '0933000111' }, mgr.token);
  const jobId = c1.data.job_id, emp = c1.data.emp_no;

  // claim：只給 pending 且 next_at≤now；撿到轉 running，lease=now+5 分
  ok(sb.clockOutboxClaim_(nowT(1), 10, ['link', 'build']).data.jobs.length === 0 && jobs(app)[0].state === 'pending', 'B4 claim 可用 kinds 篩選（CLOCK_WRITE=0 時 add 單不被撿、仍是 pending）');
  const early = sb.clockOutboxClaim_(nowT(-10));
  ok(early.ok && early.data.jobs.length === 0, 'B4 ★next_at 還沒到的單不會被撿', early);
  const t0 = nowT(1);
  const cl = sb.clockOutboxClaim_(t0);
  ok(cl.ok && cl.data.jobs.length === 1 && cl.data.jobs[0].job_id === jobId && cl.data.jobs[0].kind === 'add' && cl.data.jobs[0].name === '單新人一' && cl.data.jobs[0].op_id === 'dzy:' + jobId, 'B4 撿到 pending 單（含 name、op_id）', cl);
  const jr = () => jobs(app).find((j) => j.job_id === jobId);
  ok(jr().state === 'running' && jr().lease_until > t0 && jr().lease_until <= nowT(7), 'B4 撿到即轉 running，lease_until ≈ now+5 分鐘', jr());
  ok(sb.clockOutboxClaim_(t0).data.jobs.length === 0, 'B4 ★同一張單不會被撿第二次（鎖內讀改寫）');
  ok(sb.clockOutboxClaim_(nowT(3)).data.jobs.length === 0, 'B4 running 還沒過期（lease 內）不重撿');
  const reclaim = sb.clockOutboxClaim_(nowT(8));
  ok(reclaim.data.jobs.length === 1 && reclaim.data.jobs[0].job_id === jobId, 'B4 ★running 超過 5 分鐘視為可再撿');
  ok(jr().tries === 1 && jr().last_error === 'lease_expired', 'FIX6 ★lease 過期被重撿：tries+1、last_error=lease_expired', jr());
  setCell(app, 'clock_outbox', 1, 'tries', 0); setCell(app, 'clock_outbox', 1, 'last_error', '');   // 歸零，接著測失敗排程
  // 鎖
  const realLock = sb.LockService;
  sb.LockService = { getScriptLock: () => ({ tryLock: () => false, releaseLock() {} }) };
  ok(sb.clockOutboxClaim_(nowT(30)).code === 'busy', 'B4 內部函式自己拿鎖，拿不到回 busy');
  sb.LockService = realLock;

  // 失敗重試排程：1、5、30 分鐘、之後每 6 小時
  const fail = (code) => sb.clockOutboxDone_(jobId, { ok: false, error: code, message: '假的錯誤' }, nowT(10));
  const t10 = nowT(10);
  const minutesFromNow = () => Math.round((Date.parse(jr().next_at.replace(' ', 'T') + '+08:00') - Date.parse(t10.replace(' ', 'T') + '+08:00')) / MIN);
  let f = fail('network');
  ok(f.ok && jr().state === 'pending' && jr().tries === 1 && minutesFromNow() === 1, 'B4 ★第 1 次失敗：1 分鐘後重試', jr());
  fail('busy'); ok(jr().tries === 2 && minutesFromNow() === 5, 'B4 第 2 次失敗：5 分鐘');
  fail('timeout'); ok(jr().tries === 3 && minutesFromNow() === 30 && jr().state === 'pending', 'B4 第 3 次失敗：30 分鐘');
  fail('network'); ok(jr().tries === 4 && minutesFromNow() === 360, 'B4 之後每 6 小時');
  ok(jr().last_error.indexOf('network') !== -1 && jr().lease_until === '', 'B4 last_error 有記、lease 清掉');
  // alerts：tries≥3 才進
  const al = post(sb, 'clockAlerts', {}, tok);
  ok(al.ok && al.data.outbox_failed.some((x) => x.job_id === jobId && x.tries === 4), 'B4 ★tries≥3 的單進 alerts（紅色待辦）', al);
  // 手動重試：只有總部
  ok(post(sb, 'clockOutboxRetry', { job_id: jobId }, mgr.token).code === 'no_perm', 'B4 店長不能重試');
  const rt = post(sb, 'clockOutboxRetry', { job_id: jobId }, tok);
  ok(rt.ok && jr().state === 'pending' && jr().tries === 0 && jr().next_at <= nowT(0), 'B4 總部按「重試」：回 pending、立刻可撿、tries 歸零', jr());
  ok(post(sb, 'clockOutboxRetry', { job_id: jobId }, tok).code === 'not_retryable', 'B4 沒卡住的單不能重試');
  // 永久性錯誤：直接 failed
  sb.clockOutboxClaim_(nowT(1));
  const perm = sb.clockOutboxDone_(jobId, { ok: false, error: 'duplicate_name', message: '本店已有在職同仁同名' }, nowT(2));
  ok(perm.ok && jr().state === 'failed' && jr().tries === 1 && jr().next_at === '', 'B4 duplicate_name → failed（不自動重試）', jr());
  ok(sb.clockOutboxClaim_(nowT(60 * 24)).data.jobs.length === 0, 'B4 failed 的單不會被撿');
  ok(post(sb, 'clockAlerts', {}, tok).data.outbox_failed.some((x) => x.job_id === jobId && x.state === 'failed'), 'B4 failed 的單進 alerts');
  ok(post(sb, 'clockOutboxRetry', { job_id: jobId }, tok).ok, 'B4 failed 可手動重試');

  // 成功：add → staff_clock home / created / confirmed
  sb.clockOutboxClaim_(nowT(1));
  const done = sb.clockOutboxDone_(jobId, { ok: true, emp_id: 'T7' }, nowT(2));
  ok(done.ok && done.data.state === 'done' && done.data.emp_id === 'T7', 'B4 add 成功回填', done);
  const m = mapOf(app, emp);
  ok(m.length === 1 && m[0].store_code === 'mztgf' && m[0].emp_id === 'T7' && m[0].role === 'home' && m[0].state === 'confirmed' && m[0].source === 'created' && m[0].roster_active === 'TRUE' && m[0].confirmed_by !== '', 'B4 ★add 成功：staff_clock 寫 home／created／confirmed', m);
  ok(jr().state === 'done' && jr().done_at !== '' && jr().emp_id === 'T7', 'B4 單轉 done、done_at、emp_id');
  const again = sb.clockOutboxDone_(jobId, { ok: true, emp_id: 'T8' }, nowT(3));
  ok(again.ok && again.data.already === true && mapOf(app, emp).length === 1 && jr().emp_id === 'T7', 'B4 ★已完成的單重複回填不改任何東西（冪等）');
  // 狀態查詢（輪詢）
  const st = post(sb, 'clockJobStatus', { job_id: jobId }, mgr.token);
  ok(st.ok && st.data.state === 'done' && st.data.emp_id === 'T7' && st.data.kind === 'add', 'B4 clockJobStatus：店長查得到自己單位的單', st);
  const other = claimApprove(app, '他店長', 'mgr-j-pw-01', MZT_JS('sm'));
  ok(post(sb, 'clockJobStatus', { job_id: jobId }, other.token).code === 'no_job', 'B4 他單位店長查不到');
  ok(post(sb, 'clockJobStatus', { job_id: 'J00000000000000-0000' }, tok).code === 'no_job', 'B4 不存在的單');

  // 唯一鍵：同一個打卡編號不能對給兩個人；同人同店不能有兩個 confirmed
  const c2 = post(sb, 'staffCreateByUnit', { name: '單新人二', title: 'pt', hire_date: dayT(0), phone: '0933000112' }, mgr.token);
  sb.clockOutboxClaim_(nowT(1));
  const dupId = sb.clockOutboxDone_(c2.data.job_id, { ok: true, emp_id: 'T7' }, nowT(2));
  ok(dupId.data.state === 'failed' && mapOf(app, c2.data.emp_no).length === 0 && maps(app).filter((x) => x.store_code === 'mztgf' && x.emp_id === 'T7').length === 1, 'B4 ★唯一鍵 store_code+emp_id：同一打卡編號不會對給兩個人', dupId);
  // 驗證打卡端回的編號
  const c3 = post(sb, 'staffCreateByUnit', { name: '單新人三', title: 'pt', hire_date: dayT(0), phone: '0933000113' }, mgr.token);
  sb.clockOutboxClaim_(nowT(1));
  sb.clockOutboxDone_(c3.data.job_id, { ok: true, emp_id: '含空 白' }, nowT(2));
  ok(jobs(app).find((j) => j.job_id === c3.data.job_id).state === 'failed' && mapOf(app, c3.data.emp_no).length === 0, 'B4 打卡端回的編號格式不對 → failed，不寫對照');
})();

// ============================================================
// 值班主管本人的申請改由上層審（2026-10-28，docs/req-upper）：duty_mgr 欄與 clockUpperEmps_
// ============================================================
(() => {
  const app = fresh();
  const { sb, sheets } = app;
  const p = (n) => claimApprove(app, n, 'pw-' + n + '-0001', MZT_GF('pt')).emp;
  const eA = p('值班甲'), eB = p('一般乙'), eC = p('離職丙');
  giveMap(app, eA, 'mztgf', 'G1', 'home');
  giveMap(app, eA, 'mztjs', 'J1', 'support', { source: 'name_match' });
  giveMap(app, eA, 'hq', 'H1', 'support', { source: 'name_match' });
  giveMap(app, eB, 'mztgf', 'G2', 'home');
  giveMap(app, eC, 'mztgf', 'G3', 'home');
  const dutyOf = (store, eid) => maps(app).find((x) => x.store_code === store && x.emp_id === eid).duty_mgr;
  // 沒套用過名冊：舊列沒有 duty_mgr → 空 → 名單空
  const u0 = sb.clockUpperEmps_();
  ok(u0.ok === true && eq6(Object.keys(u0.stores).sort()) && Object.keys(u0.stores).every((k) => Array.isArray(u0.stores[k]) && u0.stores[k].length === 0), 'DM 還沒同步 duty_mgr：六店代碼都有 key、全是空陣列', u0);
  sb.clockRosterApply_('mztgf', [rosterRow('G1', '值班甲', { duty_mgr: true }), rosterRow('G2', '一般乙'), rosterRow('G3', '離職丙', { duty_mgr: 'TRUE' })], undefined, nowT(0));
  ok(dutyOf('mztgf', 'G1') === 'TRUE' && dutyOf('mztgf', 'G2') !== 'TRUE' && dutyOf('mztgf', 'G3') === 'TRUE', 'DM clockRosterApply_ 依 svc_roster 列的 duty_mgr 寫入（true／"TRUE"→TRUE；欄位不存在→非 TRUE）', maps(app).map((x) => x.emp_id + ':' + x.duty_mgr));
  const u1 = sb.clockUpperEmps_();
  ok(eq6(u1.stores.mztgf, ['G1', 'G3']) && eq6(u1.stores.mztjs, ['J1']) && eq6(u1.stores.hq, ['H1']) && u1.stores.gf.length === 0 && u1.stores.cf.length === 0 && u1.stores.mztlzl.length === 0,
    'DM ★clockUpperEmps_：值班主管在每一店所有 confirmed 對照的 emp_id（含不是值班那幾店）；一般人不在', u1.stores);
  // 名冊上停用 → roster_active FALSE：不再算（G3 這筆停用，他在別店也沒有對照 → 消失）
  sb.clockRosterApply_('mztgf', [rosterRow('G1', '值班甲', { duty_mgr: true }), rosterRow('G2', '一般乙'), rosterRow('G3', '離職丙', { active: false, duty_mgr: true })], undefined, nowT(1));
  ok(eq6(sb.clockUpperEmps_().stores.mztgf, ['G1']), 'DM roster_active=FALSE 的值班對照不算', sb.clockUpperEmps_().stores.mztgf);
  // 取消值班 → 名單剔除（連同他在別店的對照）
  sb.clockRosterApply_('mztgf', [rosterRow('G1', '值班甲'), rosterRow('G2', '一般乙')], undefined, nowT(2));
  ok(dutyOf('mztgf', 'G1') === 'FALSE', 'DM 下次同步 duty_mgr=FALSE → 改回 FALSE');
  const u2 = sb.clockUpperEmps_();
  ok(Object.keys(u2.stores).every((k) => u2.stores[k].length === 0), 'DM 取消值班後名單清空', u2.stores);
  // 另一店也標值班：該人所有 confirmed 對照都進名單；pending 的不進
  giveMap(app, eB, 'mztjs', 'J2', 'support', { state: 'suggested' });
  sb.clockRosterApply_('mztjs', [rosterRow('J1', '值班甲'), rosterRow('J2', '一般乙', { duty_mgr: true })], undefined, nowT(3));
  const u3 = sb.clockUpperEmps_();
  ok(u3.stores.mztjs.indexOf('J2') === -1, 'DM suggested 對照不進名單（沒生效）', u3.stores);
  // 值班主管沒有 confirmed 對照：duty_mgr=TRUE 的非 confirmed 列、以及同步記下的「打卡上有沒對照」且 duty 的帳號 → clockUpperEmps_.unmapped 計數
  {
    const a5 = fresh();
    const eX = claimApprove(a5, '未對照甲', 'pw-un-0001', MZT_GF('pt')).emp;
    giveMap(a5, eX, 'mztgf', 'U1', 'home', { state: 'suggested' });
    giveMap(a5, eX, 'mztjs', 'U2', 'home', { state: 'suggested', roster_active: 'FALSE' });
    const r5 = a5.sb.clockRosterApply_('mztgf', [rosterRow('U1', '未對照甲', { duty_mgr: true }), rosterRow('U9', '沒對照乙', { duty_mgr: true }), rosterRow('U8', '沒對照丙')], undefined, nowT(0));
    ok(r5.ok, 'DM unmapped 套用成功', r5);
    const up = a5.sb.clockUpperEmps_();
    ok(up.unmapped === 2 && eq6(up.stores.mztgf, []), 'DM ★clockUpperEmps_.unmapped＝suggested 的值班列(1)＋同步記下沒對照的值班帳號(1)；roster_active=FALSE 與非值班不算', up);
    const un = a5.sb.clkDutyUnmapped_(a5.sb.clkMaps_()).map((x) => x.store_code + ':' + x.emp_id + ':' + x.reason).sort();
    ok(eq6(un, ['mztgf:U1:unmapped', 'mztgf:U9:unmapped']), 'DM clkDutyUnmapped_ 項目形狀（無姓名）', un);
    const al = post(a5.sb, 'clockAlerts', {}, a5.tok);
    ok(al.data.unmapped.some((u) => u.emp_id === 'U9') && al.data.unmapped.some((u) => u.emp_id === 'U8'), 'DM 原有 alerts.unmapped 不受影響（duty 欄不外洩影響）');
    ok(a5.sb.clockUpperEmps_().unmapped === 2 && u0.unmapped === 0, 'DM 沒有時 unmapped=0');
  }
  // 不進分派表
  ok(post(sb, 'clockUpperEmps_', {}, app.tok).ok === false && post(sb, 'clockUpperEmps', {}, app.tok).ok === false, 'DM clockUpperEmps_ 不進 Code.gs 分派表');
  // 舊 15 欄表直接跑 clockRosterApply_（沒先跑 setupStaff）→ 自動補成 16 欄、duty_mgr 正確、其他欄不動
  {
    const a3 = fresh();
    a3.sb.setupStaff();
    const sd = a3.sheets.staff_clock._data;
    sd[0] = sd[0].slice(0, 15);
    const e3 = claimApprove(a3, '舊表甲', 'pw-old-0001', MZT_GF('pt')).emp;
    sd.push([e3, 'mztgf', 'G1', 'home', 'confirmed', 'created', 'TRUE', '', 'tester', 'c0', 'u0', 'h', 'k', 'b', 'o']);
    const r3 = a3.sb.clockRosterApply_('mztgf', [rosterRow('G1', '舊表甲', { duty_mgr: true, last_punch: '' })], undefined, nowT(0));
    const row = sd[sd.length - 1];
    ok(r3.ok && sd[0].length === 16 && sd[0][15] === 'duty_mgr' && row[15] === 'TRUE', 'DM ★舊 15 欄表直接 clockRosterApply_：補成 16 欄、duty_mgr=TRUE', [r3, sd[0], row]);
    ok(row.slice(0, 15).join('|') === [e3, 'mztgf', 'G1', 'home', 'confirmed', 'created', 'TRUE', '', 'tester', 'c0', 'u0', 'h', 'k', 'b', 'o'].join('|') || row[10] !== 'u0', 'DM 其他欄不動（updated_at 可更新）');
    ok(row[0] === e3 && row[1] === 'mztgf' && row[2] === 'G1' && row[3] === 'home' && row[8] === 'tester' && row[9] === 'c0', 'DM 識別欄與確認欄不動');
    // 表頭亂掉 → 不寫
    const a4 = fresh();
    a4.sb.setupStaff();
    a4.sheets.staff_clock._data[0][3] = 'zzz';
    const r4 = a4.sb.clockRosterApply_('mztgf', [rosterRow('G1', 'x')], undefined, nowT(0));
    ok(r4.ok === false, 'DM 表頭不一致 → 拒絕寫入', r4);
  }
  // 舊表（沒有 duty_mgr 表頭）→ clkSetup_ 補表頭、不動既有資料
  const app2 = fresh();
  app2.sb.setupStaff();
  const head = app2.sheets.staff_clock._data[0];
  const old = head.slice(0, 15);
  app2.sheets.staff_clock._data[0] = old.slice();
  app2.sheets.staff_clock._data.push(['DZY001', 'gf', 'E1', 'home', 'confirmed', 'created', 'TRUE', '', '', '', '', '', '', '', '']);
  app2.sb.clkSetup_(app2.sheets.staff_clock ? { getSheetByName: (n) => app2.sheets[n] || null } : null);
  ok(app2.sheets.staff_clock._data[0].join() === head.join() && app2.sheets.staff_clock._data[1][0] === 'DZY001', 'DM 舊表（缺 duty_mgr）自動補表頭、資料列不動', app2.sheets.staff_clock._data[0]);
})();

// ============================================================
// B5 clockRosterApply_
// ============================================================
(() => {
  const app = fresh();
  const { sb, sheets, tok } = app;
  const p = (n) => claimApprove(app, n, 'pw-' + n + '-0001', MZT_GF('pt')).emp;
  const eA = p('名冊甲'), eB = p('名冊乙'), eC = p('名冊丙'), eD = p('名冊丁');
  giveMap(app, eA, 'mztgf', 'G1', 'home');
  giveMap(app, eB, 'mztgf', 'G2', 'home');
  giveMap(app, eC, 'mztjs', 'J1', 'support', { source: 'name_match' });    // 他在金山的名冊
  giveMap(app, eD, 'mztgf', 'G9', 'home');                                  // 名冊上將消失
  const rows = [
    rosterRow('G1', '名冊甲', { last_punch: '2026-10-12' }),
    rosterRow('G2', '名冊乙', { active: false, last_punch: '2026-09-01' }),
    rosterRow('G3', '無來源新人'),                                          // 沒 src、沒對照 → 打卡上有沒對照
    rosterRow('G4', '支援來的人', { src_store: 'mztjs', src_emp_id: 'J1' }), // 有 src → 自動對照
    rosterRow('G5', '已離新人', { active: false })
  ];
  const r = sb.clockRosterApply_('mztgf', rows, undefined, nowT(0));
  ok(r.ok && r.data.created === 1 && r.data.unmapped === 1, 'B5 套用結果：1 筆自動對照、1 筆打卡上有沒對照', r);
  const g1 = maps(app).find((x) => x.store_code === 'mztgf' && x.emp_id === 'G1');
  ok(g1.roster_active === 'TRUE' && g1.last_punch === '2026-10-12', 'B5 roster_active、last_punch 更新');
  ok(maps(app).find((x) => x.emp_id === 'G2').roster_active === 'FALSE', 'B5 名冊上停用 → roster_active FALSE');
  ok(maps(app).find((x) => x.emp_id === 'G9').roster_active === 'FALSE', 'B5 名冊上完全沒有的編號 → 視為不在職');
  const g4 = maps(app).find((x) => x.store_code === 'mztgf' && x.emp_id === 'G4');
  ok(g4 && g4.emp_no === eC && g4.role === 'support' && g4.source === 'auto_support' && g4.state === 'confirmed', 'B5 ★有 src_* 的新列直接 support／auto_support／confirmed（指到來源對照的那個人）', g4);
  ok(!maps(app).some((x) => x.emp_id === 'G3') && !maps(app).some((x) => x.emp_id === 'G5'), 'B5 沒 src 的不建對照；停用的新列不理');
  const al = post(sb, 'clockAlerts', {}, tok);
  ok(al.data.unmapped.length === 1 && al.data.unmapped[0].emp_id === 'G3' && al.data.unmapped[0].store_code === 'mztgf', 'B5 「打卡上有、沒對照」進 alerts', al.data.unmapped);
  // 再跑一次：唯一鍵不重複
  const before = maps(app).length;
  sb.clockRosterApply_('mztgf', rows, undefined, nowT(1));
  ok(maps(app).length === before && maps(app).filter((x) => x.store_code === 'mztgf' && x.emp_id === 'G4').length === 1, 'B5 ★跑兩次：唯一鍵 store_code+emp_id 不重複、列數不變');
  // src 指不到 confirmed 對照 → 不自動建
  sb.clockRosterApply_('mztgf', [rosterRow('G6', '亂指的人', { src_store: 'mztjs', src_emp_id: 'NOPE' })], undefined, nowT(1));
  ok(!maps(app).some((x) => x.emp_id === 'G6') && post(sb, 'clockAlerts', {}, tok).data.unmapped.some((u) => u.emp_id === 'G6'), 'B5 src 指不到生效對照 → 列為沒對照，不亂配');
  // 同人同店已經有 confirmed 時，不再自動加第二個
  const dupRows = [rosterRow('G1', '名冊甲'), rosterRow('G7', '名冊甲重複', { src_store: 'mztgf', src_emp_id: 'G1' })];
  sb.clockRosterApply_('mztgf', dupRows, undefined, nowT(2));
  ok(!maps(app).some((x) => x.emp_id === 'G7'), 'B5 ★同人同店只一個 confirmed：不再自動加第二個編號');
  // 7A 自動建的人被 B 店移除 → rejected（DZY 仍在職）
  sb.clockRosterApply_('mztgf', [rosterRow('G1', '名冊甲'), rosterRow('G4', '支援來的人', { active: false, src_store: 'mztjs', src_emp_id: 'J1' })], undefined, nowT(3));
  ok(maps(app).find((x) => x.emp_id === 'G4').state === 'rejected', 'B5 ★首次支援被 B 店移除 → 對照標 rejected');
  sb.clockRosterApply_('mztgf', [rosterRow('G1', '名冊甲'), rosterRow('G4', '支援來的人', { src_store: 'mztjs', src_emp_id: 'J1' })], undefined, nowT(4));
  ok(maps(app).find((x) => x.emp_id === 'G4').state === 'rejected', 'B5 rejected 之後不會被自動加回');
  ok(sb.clockRosterApply_('nope', [], undefined).code === 'bad_input', 'B5 不認得的店');

  // B8b 姓名一致檢查：打卡名冊姓名≠薪資主檔姓名
  const r2 = sb.clockRosterApply_('mztgf', [rosterRow('G1', '名冊甲'), rosterRow('G2', '名冊乙')], [
    { store: 'mztgf', emp_id: 'G1', name: '名冊甲' },
    { store: 'mztgf', emp_id: 'G2', name: '名冊 乙X' },
    { store: 'gf', emp_id: 'G1', name: '別店的不看' }
  ], nowT(5));
  ok(r2.data.payroll_diff === 1, 'B8b 薪資主檔姓名和打卡名冊不同 → 1 筆（同店同 emp_id 才比）', r2);
  const al2 = post(sb, 'clockAlerts', {}, tok);
  ok(al2.data.payroll_diff.length === 1 && al2.data.payroll_diff[0].emp_id === 'G2' && al2.data.counts.payroll_diff === 1, 'B8b 進 alerts（請會計把薪資主檔姓名改成和打卡一樣）', al2.data.payroll_diff);
  sb.clockRosterApply_('mztgf', [rosterRow('G1', '名冊甲'), rosterRow('G2', '名冊乙')], [{ store: 'mztgf', emp_id: 'G2', name: '名冊乙' }], nowT(6));
  ok(post(sb, 'clockAlerts', {}, tok).data.payroll_diff.length === 0, 'B8b 會計改成一致後，下次同步異常消失');
  // 管理系統姓名 ≠ 打卡名冊姓名
  const r3 = sb.clockRosterApply_('mztgf', [rosterRow('G1', '名冊甲'), rosterRow('G2', '名冊乙已改')], undefined, nowT(7));
  ok(r3.data.name_diff === 1 && r3.data.payroll_diff === 0, 'B5 管理系統姓名≠打卡名冊姓名 → name_diff', r3);
})();

// ============================================================
// B6 建對照：clockMapBuild／clockMapBuildApply_／clockMapList／clockMapDecide
// ============================================================
(() => {
  const app = fresh();
  const { sb, sheets, tok } = app;
  // 前置檢查
  const pre0 = post(sb, 'clockMapBuild', {}, tok);
  ok(pre0.ok === false && pre0.code === 'precheck_baseline', 'B6 ★前置檢查：staff 不到 DZY001～DZY113 → 拒絕', pre0);
  // 113 人基準：特別的幾位排在前面
  const special = ['建甲', '建乙', '建丙', '建丁', '建同名', '建同名', '跨店人', '店長建'];
  const fillers = []; for (let i = special.length; i < 113; i++) fillers.push('基準人' + i);
  ok(post(sb, 'staffImport', { names: ['建甲', '建乙', '建丙', '建丁', '建同名', '建同名X', '跨店人', '店長建'].concat(fillers) }, tok).ok, 'B6 （匯入 113 人基準名單）');
  const E = (n) => sheets.staff._rows().find((r) => r[2] === n)[0];
  // 重名組
  const eX = E('建同名X');
  setStaff(app, eX, 'name', '建同名');
  const preDup = post(sb, 'clockMapBuild', {}, tok);
  ok(preDup.code === 'precheck_dup_name', 'B6 ★前置檢查：同仁名單有重複姓名 → 拒絕', preDup);
  setStaff(app, eX, 'name', '建同名X');
  const setOrg = (n, unit, title) => post(sb, 'staffEdit', { emp_no: E(n), brand: unit.split('-')[0] === 'mzt' ? 'mzt' : (unit === 'mala-gf' ? 'mala' : 'dzy'), unit, dept: unit === 'dzy-hq' ? 'it' : '', title: title || 'pt' }, tok);
  ok(setOrg('建甲', 'mzt-gf').ok && setOrg('建乙', 'mzt-js').ok && setOrg('跨店人', 'dzy-hq', 'hs').ok && setOrg('店長建', 'mzt-gf', 'sm').ok, 'B6 （設單位）');
  // 未完成待辦單 → 拒絕
  const st0 = sb.clockOutboxClaim_ ? null : null;
  giveMap(app, 'DZY001', 'mztgf', 'XX', 'home', { state: 'rejected' });
  sheets.clock_outbox._data.push(['J20260101000000-aaaa', 'add', E('建甲'), 'mztgf', '', '建甲', 'dzy:J20260101000000-aaaa', '{}', 'pending', 0, nowT(0), '', '', nowT(0), nowT(0), '']);
  const preOut = post(sb, 'clockMapBuild', {}, tok);
  ok(preOut.code === 'precheck_outbox', 'B6 ★前置檢查：clock_outbox 有未完成單 → 拒絕', preOut);
  sheets.clock_outbox._data[1][8] = 'done';
  sheets.staff_clock._data.length = 1;     // 清掉上面塞的列
  ok(post(sb, 'clockMapBuild', {}, mgrless()).ok === false, 'B6 沒登入不能建');
  function mgrless() { return ''; }
  const lead = claimApprove(app, '建店長', 'mgr-lead-pw-1', MZT_GF('sm'));
  ok(post(sb, 'clockMapBuild', {}, lead.token).code === 'no_perm', 'B6 店長不能「建立打卡對照」（只有總部）');
  const b = post(sb, 'clockMapBuild', {}, tok);
  ok(b.ok && /^J\d{14}-[0-9a-f]{4}$/.test(b.data.job_id), 'B6 前置檢查通過 → 寫一張待辦單（kind=build）', b);
  const bj = jobs(app).find((j) => j.job_id === b.data.job_id);
  ok(bj.kind === 'build' && bj.state === 'pending', 'B6 build 單進 outbox', bj);
  ok(sb.clockOutboxClaim_(nowT(1)).data.jobs.some((j) => j.job_id === b.data.job_id && j.kind === 'build'), 'B6 build 單可被同步員撿走');
  sb.clockOutboxDone_(b.data.job_id, { ok: true }, nowT(2));

  // 套用：六店名冊
  const staffBefore = sheets.staff._rows().length;
  setStaff(app, eX, 'name', '建同名');   // 套用時兩位在職的同名 DZY → 「建同名」變成同名多人
  const rosters = {
    gf: [rosterRow('GF1', '跨店人'), rosterRow('GF9', '閒人甲'), rosterRow('GF8', '建丙')],
    mztjs: [rosterRow('JS1', '建乙'), rosterRow('JS2', '跨店 人'), rosterRow('JS3', '閒人甲'), rosterRow('JS4', '建同名'), rosterRow('JS5', '建丁'), rosterRow('JS6', '建丁')],
    mztgf: [rosterRow('GFX1', '建甲'), rosterRow('GFX2', '建乙', { active: false })],
    hq: [rosterRow('HQ1', '跨店人')],
    mztlzl: [], cf: []
  };
  const ap = sb.clockMapBuildApply_(rosters, nowT(0));
  ok(ap.ok, 'B6 clockMapBuildApply_ 成功', ap);
  ok(sheets.staff._rows().length === staffBefore, 'B6 ★DZY 找不到的人只進候選清單，不建 staff');
  const sg = maps(app);
  ok(sg.every((m) => m.state === 'suggested' && m.source === 'name_match'), 'B6 對得上的一律先是 suggested（不生效）', sg);
  const mine = (n) => sg.filter((m) => m.emp_no === E(n)).map((m) => m.store_code + ':' + m.emp_id + ':' + m.role).sort().join();
  ok(mine('建甲') === 'mztgf:GFX1:home', 'B6 唯一同名 → suggested，home＝DZY 單位對應那家', mine('建甲'));
  ok(mine('建乙') === 'mztjs:JS1:home', 'B6 停用的名冊列不納入（建乙在光復名冊已停用）', mine('建乙'));
  ok(mine('跨店人') === 'gf:GF1:support,hq:HQ1:home,mztjs:JS2:support', 'B6 ★跨店聚成一個人（空白不同也算同名），比全部 DZY（不限單位）：home＝總部、其他 support', mine('跨店人'));
  const ms = post(sb, 'clockMapList', {}, tok);
  ok(ms.ok && ms.data.candidates.length === 1 && ms.data.candidates[0].name === '閒人甲', 'B6 候選新人：只有 DZY 找不到的「閒人甲」（建丁對得上 DZY 但一人兩號，不算候選）', ms.data.candidates.map((c) => c.name));
  const cJ = ms.data.candidates[0];
  ok(cJ && cJ.entries.length === 2, 'B6 ★候選新人跨店聚成一筆（光復＋金山，不是兩筆）', cJ);
  const need = ms.data.needs_hq;
  ok(need.some((n) => n.kind === 'dup_in_store' && n.name === '建丁'), 'B6 ★一人在同一家有兩個打卡編號 → 需總部處理', need);
  const amb = need.find((n) => n.kind === 'ambiguous' && n.name === '建同名');
  ok(amb && amb.options.length === 2 && amb.entries[0].emp_id === 'JS4', 'B6 ★同名多人（兩位在職）→ 需總部處理，列出候選的 DZY', need);
  ok(!maps(app).some((m) => m.emp_id === 'JS4' || m.emp_id === 'JS5' || m.emp_id === 'JS6'), 'B6 需總部處理的不建任何 suggested 列');
  ok(mine('建丙') === 'gf:GF8:home', 'B6 DZY 沒設單位的人、只在一家名冊在職 → 用打卡資料推斷主店（那一家）', mine('建丙'));

  // 重跑冪等：不重複列、不重設已決定的
  const nBefore = maps(app).length;
  sb.clockMapBuildApply_(rosters, nowT(1));
  ok(maps(app).length === nBefore, 'B6 重跑建對照不重複建列');
})();

// ============================================================
// B6b 決定對照（店長／總部）
// ============================================================
(() => {
  const app = fresh();
  const { sb, sheets, tok } = app;
  const mgrGF = claimApprove(app, '決店長甲', 'mgr-a-pw-01', MZT_GF('sm'));
  const mgrJS = claimApprove(app, '決店長乙', 'mgr-b-pw-01', MZT_JS('sm'));
  const x = claimApprove(app, '決同仁甲', 'crew-x-pw-01', MZT_GF('pt'));
  const y = claimApprove(app, '決同仁乙', 'crew-y-pw-01', MZT_JS('pt'));
  const z = claimApprove(app, '決同仁丙', 'crew-z-pw-01', MZT_GF('pt'));
  const sug = (emp, store, eid, role) => giveMap(app, emp, store, eid, role, { state: 'suggested', source: 'name_match', roster_active: 'TRUE' });
  sug(x.emp, 'mztgf', 'GA1', 'home'); sug(x.emp, 'mztjs', 'JA1', 'support'); sug(y.emp, 'mztjs', 'JB1', 'home'); sug(z.emp, 'mztgf', 'GC1', 'home'); sug(z.emp, 'mztgf', 'GC2', 'support');
  const lA = post(sb, 'clockMapList', {}, mgrGF.token);
  ok(lA.ok && lA.data.suggested.map((m) => m.emp_id).sort().join() === 'GA1,GC1,GC2', 'B6 ★店長只看到「自己店那家打卡帳號」的 suggested（別店的 JA1 不在）', lA.data.suggested.map((m) => m.emp_id));
  ok(lA.data.needs_hq.length === 0 && lA.data.candidates.length === 0, 'B6 店長看不到總部專屬清單');
  ok(post(sb, 'clockMapList', {}, tok).data.suggested.length === 5, 'B6 總部看全部');
  ok(post(sb, 'clockMapList', {}, x.token).code === 'no_perm', 'B6 一般同仁不能看對照');

  ok(post(sb, 'clockMapDecide', { store_code: 'mztjs', emp_id: 'JB1', decision: 'confirm' }, mgrGF.token).code === 'no_perm', 'B6 ★店長不能決定別單位的人');
  ok(post(sb, 'clockMapDecide', { store_code: 'mztgf', emp_id: 'GA1', decision: 'confirm', emp_no: y.emp }, mgrGF.token).code === 'no_perm', 'B6 ★店長不能改指給別人（只有總部可以指定）');
  const c1 = post(sb, 'clockMapDecide', { store_code: 'mztgf', emp_id: 'GA1', decision: 'confirm' }, mgrGF.token);
  const row = () => maps(app).find((m) => m.store_code === 'mztgf' && m.emp_id === 'GA1');
  ok(c1.ok && row().state === 'confirmed' && row().confirmed_by === mgrGF.emp && row().confirmed_at !== '', 'B6 店長按「對」→ confirmed（記誰、何時）', row());
  ok(post(sb, 'clockMapDecide', { store_code: 'mztgf', emp_id: 'GA1', decision: 'confirm' }, mgrGF.token).code === 'dead_state', 'B6 已經不是 suggested 的店長不能再動');
  // 同人同店只能一個 confirmed
  ok(post(sb, 'clockMapDecide', { store_code: 'mztgf', emp_id: 'GC1', decision: 'confirm' }, mgrGF.token).ok, 'B6 丙的第一個編號確認');
  const dc = post(sb, 'clockMapDecide', { store_code: 'mztgf', emp_id: 'GC2', decision: 'confirm' }, mgrGF.token);
  ok(dc.ok === false && dc.code === 'dup_confirmed' && maps(app).find((m) => m.emp_id === 'GC2').state === 'suggested', 'B6 ★同一個 DZY 在同一家只能有一個 confirmed 打卡編號', dc);
  // 店長按「不對」→ 轉總部
  const rj = post(sb, 'clockMapDecide', { store_code: 'mztgf', emp_id: 'GC2', decision: 'reject' }, mgrGF.token);
  ok(rj.ok && rj.data.escalated === true && maps(app).find((m) => m.emp_id === 'GC2').state === 'rejected', 'B6 店長按「不對」→ rejected 並轉總部', rj);
  const need = post(sb, 'clockMapList', {}, tok).data.needs_hq;
  ok(need.some((n) => n.kind === 'escalated' && n.entries[0].emp_id === 'GC2'), 'B6 總部的「需處理」清單看得到轉來的', need);
  // 總部直接指定
  const asg = post(sb, 'clockMapDecide', { store_code: 'mztgf', emp_id: 'GC2', decision: 'confirm', emp_no: y.emp, role: 'support' }, tok);
  ok(asg.ok && maps(app).find((m) => m.emp_id === 'GC2').emp_no === y.emp && maps(app).find((m) => m.emp_id === 'GC2').state === 'confirmed', 'B6 ★總部可直接指定（把轉來的指給正確的人）', asg);
  ok(post(sb, 'clockMapDecide', { store_code: 'mztgf', emp_id: 'GC2', decision: 'confirm', emp_no: 'DZY998' }, tok).code === 'not_found', 'B6 指定不存在的人');
  // 同一個人只有一個主店
  const homeTwo = post(sb, 'clockMapDecide', { store_code: 'mztjs', emp_id: 'JA1', decision: 'confirm', role: 'home' }, tok);
  ok(homeTwo.code === 'home_exists', 'B6 一個人只能有一個主店', homeTwo);
  ok(post(sb, 'clockMapDecide', { store_code: 'mztjs', emp_id: 'JA1', decision: 'confirm' }, mgrGF.token).code === 'no_perm', 'B6 ★別店那家打卡帳號的對照，光復店長不能決定');
  ok(post(sb, 'clockMapDecide', { store_code: 'mztjs', emp_id: 'JA1', decision: 'confirm' }, mgrJS.token).ok, 'B6 金山店長可以確認自己店那家的對照');
  // staff_log
  const lg = sheets.staff_log._rows().filter((r) => r[2].indexOf('map_') === 0).map((r) => r.join('|')).join('\n');
  ok(lg.indexOf('map_confirm') !== -1 && lg.indexOf('map_reject') !== -1, 'B6 決定寫 staff_log（誰、何時、哪列）');
  ok(sheets.staff_log._rows().filter((r) => r[2] === 'map_confirm').every((r) => r[3] && r[4].indexOf('決') === -1), 'B6 staff_log 不含姓名');
  // 候選新人：建立與排除
  const ms = { candidates: [{ key: 'gf:CA1', name: '候選甲', entries: [{ store_code: 'gf', emp_id: 'CA1' }, { store_code: 'mztgf', emp_id: 'CA2' }] }, { key: 'mztjs:CB1', name: 'TEST測試', entries: [{ store_code: 'mztjs', emp_id: 'CB1' }] }], needs_hq: [], excluded: [], built_at: '' };
  app.props.CLOCK_MAP_STATE = JSON.stringify(ms);
  ok(post(sb, 'clockCandidateCreate', { candidate_key: 'gf:CA1', unit: 'mala-gf', title: 'pt' }, mgrGF.token).code === 'no_perm', 'B6 店長不能建立候選新人');
  const staffN = sheets.staff._rows().length;
  const cc = post(sb, 'clockCandidateCreate', { candidate_key: 'gf:CA1', unit: 'mala-gf', title: 'pt', hire_date: dayT(-30) }, tok);
  ok(cc.ok && sheets.staff._rows().length === staffN + 1 && staffOf(app, cc.data.emp_no).name === '候選甲' && staffOf(app, cc.data.emp_no).unit === 'mala-gf', 'B6 ★總部確認是真人後按「建立」才補 DZY', cc);
  ok(mapOf(app, cc.data.emp_no).map((m) => m.store_code + ':' + m.role + ':' + m.state).sort().join() === 'gf:home:confirmed,mztgf:support:confirmed', 'B6 候選建立後各店對照 confirmed、home＝單位對應店', mapOf(app, cc.data.emp_no));
  ok(jobs(app).filter((j) => j.emp_no === cc.data.emp_no).length === 0, 'B6 候選建立不寫 add 單（打卡上已經有人）');
  const dm = post(sb, 'clockCandidateDismiss', { candidate_key: 'mztjs:CB1' }, tok);
  ok(dm.ok && JSON.parse(app.props.CLOCK_MAP_STATE).excluded.indexOf('mztjs:CB1') !== -1, 'B6 排除候選（TEST、錯字）');
  sb.clockMapBuildApply_({ mztjs: [rosterRow('CB1', 'TEST測試')] }, nowT(0));
  ok(JSON.parse(app.props.CLOCK_MAP_STATE).candidates.length === 0, 'B6 重建後被排除的不再出現');
  // 2026-11-13：總部移除「已確認」的對照（例：小辛辣同仁在墨竹亭的舊帳號，名冊已停用、對照還是 confirmed → 薪資一直提醒）
  giveMap(app, y.emp, 'mztgf', 'GD1', 'support', { state: 'confirmed', source: 'name_match', roster_active: 'FALSE' });
  const rowD = () => maps(app).find((m) => m.store_code === 'mztgf' && m.emp_id === 'GD1');
  ok(post(sb, 'clockMapDecide', { store_code: 'mztgf', emp_id: 'GD1', decision: 'reject' }, mgrGF.token).code === 'dead_state', '移除對照：★店長不能退回已確認的對照');
  const dr = post(sb, 'clockMapDecide', { store_code: 'mztgf', emp_id: 'GD1', decision: 'reject' }, tok);
  ok(dr.ok && rowD().state === 'rejected' && rowD().confirmed_by !== '', '移除對照：總部可以把已確認的對照退回（記誰、何時）', rowD());
  // 退回後不出現在給薪資的 xmap：test/payroll-xmap.test.mjs 1c 已驗（rejected 不出）
})();

// ============================================================
// B7 clockDailyApply_ ＋ B7b 送前重驗
// ============================================================
(() => {
  const app = fresh();
  const { sb, sheets, tok } = app;
  const mgr = claimApprove(app, '日店長', 'mgr-a-pw-01', MZT_GF('sm'));
  const lv = claimApprove(app, '日離職者', 'crew-l-pw-01', MZT_GF('pt'));
  const stay = claimApprove(app, '日留任者', 'crew-s-pw-01', MZT_GF('pt'));
  giveMap(app, lv.emp, 'mztgf', 'L1', 'home'); giveMap(app, lv.emp, 'mztjs', 'L2', 'support');
  giveMap(app, lv.emp, 'gf', 'L3', 'support', { state: 'suggested', source: 'name_match' });
  giveMap(app, stay.emp, 'mztgf', 'S1', 'home');
  const today = dayT(0), tomorrow = dayT(1);
  post(sb, 'staffLeave', { emp_no: lv.emp, last_day: dayT(-1) }, tok);
  post(sb, 'staffLeave', { emp_no: stay.emp, last_day: today }, tok);

  const lvOldTok = lv.token;
  const d1 = sb.clockDailyApply_(today);
  ok(d1.ok && d1.data.disabled.join() === lv.emp, 'B7 ★last_day＜今天且在職 → 停用（last_day＝今天的還在）', d1);
  ok(staffOf(app, lv.emp).status === 'disabled' && sheets.users._rows().find((u) => u[1] === lv.emp)[7] === 'FALSE', 'B7 staff 停用、帳號停用（沿用第一期 disable）');
  ok(post(sb, 'me', {}, lvOldTok).ok === false, 'B7 寫了 token_after：舊 token 失效（登出）');
  const dj = jobs(app).filter((j) => j.kind === 'deactivate');
  ok(dj.length === 2 && dj.map((j) => j.store_code + ':' + j.emp_id).sort().join() === 'mztgf:L1,mztjs:L2' && dj.every((j) => j.state === 'pending' && j.emp_no === lv.emp), 'B7 ★同一支呼叫：每個 confirmed 對照各一張 deactivate 單（suggested 不發）', dj);
  ok(JSON.parse(dj[0].expect_json).map === dj[0].store_code + ':' + dj[0].emp_id && JSON.parse(dj[0].expect_json).state === 'confirmed', 'B7 expect_json 記了對照快照', dj[0].expect_json);
  ok(staffOf(app, stay.emp).status === 'active', 'B7 last_day＝今天的人當天不停用');
  // 跑兩次不重複
  const d2 = sb.clockDailyApply_(today);
  ok(jobs(app).filter((j) => j.kind === 'deactivate').length === 2 && d2.data.disabled.length === 0 && d2.data.reconcile_jobs.length === 0, 'B7 ★跑兩次不重複發單', d2);
  // 明天 → 留任者（其實今天最後一天）也停用
  const d3 = sb.clockDailyApply_(tomorrow);
  ok(d3.data.disabled.join() === stay.emp && jobs(app).filter((j) => j.emp_no === stay.emp && j.kind === 'deactivate').length === 1, 'B7 隔天跑：last_day 過了才停用');

  // 對帳：DZY 已停用但對照店仍在職 → 自動補單
  const app2 = fresh();
  const mgr2 = claimApprove(app2, '帳店長', 'mgr-a-pw-01', MZT_GF('sm'));
  const w = claimApprove(app2, '帳同仁', 'crew-w-pw-01', MZT_GF('pt'));
  giveMap(app2, w.emp, 'mztgf', 'W1', 'home'); giveMap(app2, w.emp, 'mztjs', 'W2', 'support', { roster_active: 'FALSE' });
  setStaff(app2, w.emp, 'status', 'disabled');      // 模擬舊流程停用過、當時沒發單（G8 後按鈕會自己發單，這裡驗每日對帳的補單）
  const e1 = app2.sb.clockDailyApply_(today);
  const rj = jobs(app2).filter((j) => j.kind === 'deactivate');
  ok(e1.data.reconcile_jobs.length === 1 && rj.length === 1 && rj[0].store_code === 'mztgf', 'B7 ★DZY 已停用但對照店名冊仍在職 → 自動補 deactivate 單（名冊已停用的店不補）', e1);
  ok(app2.sb.clockDailyApply_(today).data.reconcile_jobs.length === 0 && jobs(app2).filter((j) => j.kind === 'deactivate').length === 1, 'B7 對帳跑兩次不重複');
  ok(post(app2.sb, 'clockAlerts', {}, app2.tok).data.left_but_active.some((x) => x.emp_no === w.emp && x.store_code === 'mztgf'), 'B7 alerts：DZY 已離職但某家打卡仍在職');
  // 單做完 → roster_active FALSE；名冊又顯示在職 → 隔天再補，但同一天不補
  app2.sb.clockOutboxClaim_(nowT(1));
  app2.sb.clockOutboxDone_(rj[0].job_id, { ok: true }, nowT(2));
  ok(maps(app2).find((m) => m.emp_id === 'W1').roster_active === 'FALSE', 'B7 deactivate 成功 → roster_active 立刻 FALSE');
  app2.sb.clockRosterApply_('mztgf', [rosterRow('W1', '帳同仁')], undefined, nowT(3));
  const doneDay = nowT(5).slice(0, 10);
  // 「隔天」要以停用完成那天為準：23:58 之後跑時 nowT(2) 已跨到明天，用 dayT(1) 會跟完成日同一天（測試在午夜邊界會紅）
  const nextDay = new Date(Date.parse(doneDay + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
  ok(app2.sb.clockDailyApply_(doneDay).data.reconcile_jobs.length === 0, 'B7 今天剛停用完成、名冊還沒反應 → 同一天不重複補');
  ok(app2.sb.clockDailyApply_(nextDay).data.reconcile_jobs.length === 1, 'B7 隔天名冊仍在職 → 再補一張');

  // 異常：打卡單位在職者沒有 home 對照、也沒有有效待辦
  const app3 = fresh();
  const m3 = claimApprove(app3, '異店長', 'mgr-a-pw-01', MZT_GF('sm'));
  const n1 = claimApprove(app3, '異同仁甲', 'crew-a-pw-01', MZT_GF('pt'));
  const n2 = claimApprove(app3, '異同仁乙', 'crew-b-pw-01', MZT_GF('pt'));
  const n3 = claimApprove(app3, '異美村同仁', 'crew-c-pw-01', { brand: 'yiwu', unit: 'yiwu-wx', title: 'pt' });
  giveMap(app3, n1.emp, 'mztgf', 'N1', 'home');
  const c = post(app3.sb, 'staffCreateByUnit', { name: '異新人', title: 'pt', hire_date: dayT(0), phone: '0944000111' }, m3.token);
  const e3 = app3.sb.clockDailyApply_(today);
  ok(e3.data.no_home_map.join() === [m3.emp, n2.emp].join(), 'B7 ★在職者沒有 home 對照也沒有有效待辦 → 異常（有 add 單的新人、美村無打卡的不算）', e3.data.no_home_map);
  const al = post(app3.sb, 'clockAlerts', {}, app3.tok);
  ok(al.data.counts.no_home_map === 2, 'B7 alerts 也有這一類');
  // 店長 alerts 只含自己單位
  ok(post(app3.sb, 'clockAlerts', {}, m3.token).ok, 'B7 店長看得到自己單位的 alerts');
})();

// ============================================================
// B7b 送出前重驗（expect_json）＋ cancelled
// ============================================================
(() => {
  const app = fresh();
  const { sb, sheets, tok } = app;
  const mgr = claimApprove(app, '驗店長', 'mgr-a-pw-01', MZT_GF('sm'));
  const w = claimApprove(app, '驗同仁甲', 'crew-w-pw-01', MZT_GF('pt'));
  const v = claimApprove(app, '驗同仁乙', 'crew-v-pw-01', MZT_GF('pt'));
  giveMap(app, w.emp, 'mztgf', 'W1', 'home'); giveMap(app, v.emp, 'mztgf', 'V1', 'home');
  post(sb, 'staffLeave', { emp_no: w.emp, last_day: dayT(-1) }, tok);
  post(sb, 'staffLeave', { emp_no: v.emp, last_day: dayT(-1) }, tok);
  sb.clockDailyApply_(dayT(0));
  const jw = jobs(app).find((j) => j.kind === 'deactivate' && j.emp_no === w.emp);
  const jv = jobs(app).find((j) => j.kind === 'deactivate' && j.emp_no === v.emp);
  // w：對照被總部改成別人（更正）；v：總部把人復職
  const fix = post(sb, 'clockMapDecide', { store_code: 'mztgf', emp_id: 'W1', decision: 'confirm', emp_no: mgr.emp }, tok);
  ok(fix.ok, 'B7b （總部更正對照：W1 其實是別人）', fix);
  const cl = sb.clockOutboxClaim_(nowT(1));
  ok(cl.data.cancelled.indexOf(jw.job_id) !== -1 && !cl.data.jobs.some((j) => j.job_id === jw.job_id), 'B7b ★對照被改正後，舊 deactivate 單送前被取消、不打打卡', cl);
  ok(jobs(app).find((j) => j.job_id === jw.job_id).state === 'cancelled' && jobs(app).find((j) => j.job_id === jw.job_id).last_error !== '', 'B7b 單轉 cancelled、寫原因');
  ok(cl.data.jobs.some((j) => j.job_id === jv.job_id), 'B7b 對照沒變的單照送');
  // v 的單已 running；另開情境：復職後舊單
  const app2 = fresh();
  const w2 = claimApprove(app2, '驗復甲', 'crew-w-pw-01', MZT_GF('pt'));
  giveMap(app2, w2.emp, 'mztgf', 'R1', 'home');
  post(app2.sb, 'staffLeave', { emp_no: w2.emp, last_day: dayT(-1) }, app2.tok);
  app2.sb.clockDailyApply_(dayT(0));
  const rr = post(app2.sb, 'staffReinstate', { emp_no: w2.emp, stores: [] }, app2.tok);
  ok(rr.ok, 'B7b （總部復職，不勾任何店）', rr);
  const cl2 = app2.sb.clockOutboxClaim_(nowT(1));
  ok(cl2.data.jobs.length === 0 && cl2.data.cancelled.length === 1, 'B7b ★人已復職 → 還沒送的 deactivate 單取消', cl2);
  // add 單：人在排隊期間被停用 → 取消；改名 → 用新名字建
  const app3 = fresh();
  const m3 = claimApprove(app3, '驗新店長', 'mgr-a-pw-01', MZT_GF('sm'));
  const c1 = post(app3.sb, 'staffCreateByUnit', { name: '驗新人一', title: 'pt', hire_date: dayT(0), phone: '0955000111' }, m3.token);
  const c2 = post(app3.sb, 'staffCreateByUnit', { name: '驗新人二', title: 'pt', hire_date: dayT(0), phone: '0955000112' }, m3.token);
  post(app3.sb, 'staffSetActive', { emp_no: c1.data.emp_no, active: false }, app3.tok);
  post(app3.sb, 'staffRename', { emp_no: c2.data.emp_no, name: '驗新人二改' }, app3.tok);
  const cl3 = app3.sb.clockOutboxClaim_(nowT(1));
  ok(cl3.data.cancelled.indexOf(c1.data.job_id) !== -1, 'B7b 新增後被停用的人，add 單送前取消', cl3);
  ok(cl3.data.jobs.length === 1 && cl3.data.jobs[0].job_id === c2.data.job_id && cl3.data.jobs[0].name === '驗新人二改', 'B7b 排隊期間改名 → 用新姓名建', cl3);
  // 已經有主店對照 → add 單取消
  const app4 = fresh();
  const m4 = claimApprove(app4, '驗店長四', 'mgr-a-pw-01', MZT_GF('sm'));
  const c4 = post(app4.sb, 'staffCreateByUnit', { name: '驗新人四', title: 'pt', hire_date: dayT(0), phone: '0955000114' }, m4.token);
  giveMap(app4, c4.data.emp_no, 'mztgf', 'Q1', 'home');
  ok(app4.sb.clockOutboxClaim_(nowT(1)).data.cancelled.indexOf(c4.data.job_id) !== -1, 'B7b 已經有生效主店對照 → add 單取消（不重複建）');
})();

// ============================================================
// B8 clockLink＋svcDirectory＋clockAlerts
// ============================================================
(() => {
  const app = fresh();
  const { sb, sheets, cache, props, tok } = app;
  const mgrGF = claimApprove(app, '連店長甲', 'mgr-a-pw-01', MZT_GF('sm'));
  const mgrJS = claimApprove(app, '連店長乙', 'mgr-b-pw-01', MZT_JS('sm'));
  const x = claimApprove(app, '連同仁甲', 'crew-x-pw-01', MZT_GF('pt'));
  const nm = claimApprove(app, '連無對照', 'crew-n-pw-01', MZT_GF('pt'));
  giveMap(app, x.emp, 'mztgf', 'LX1', 'home');
  giveMap(app, x.emp, 'mztjs', 'LX2', 'support');
  giveMap(app, mgrGF.emp, 'mztgf', 'LM1', 'home');
  giveMap(app, nm.emp, 'mztgf', 'LS1', 'home', { state: 'suggested', source: 'name_match' });
  giveMap(app, nm.emp, 'gf', 'LS2', 'support', { state: 'rejected', source: 'name_match' });

  ok(post(sb, 'clockLink', { emp_no: x.emp }, mgrJS.token).code === 'no_perm', 'B8 他單位店長不能要打卡連結');
  ok(post(sb, 'clockLink', { emp_no: x.emp }, x.token).code === 'no_perm', 'B8 一般同仁不能');
  ok(post(sb, 'clockLink', { emp_no: nm.emp }, mgrGF.token).code === 'no_map', 'B8 沒有 confirmed 對照（suggested／rejected 不算）→ 不能要');
  const lk = post(sb, 'clockLink', { emp_no: x.emp }, mgrGF.token);
  ok(lk.ok && /^J\d{14}-[0-9a-f]{4}$/.test(lk.data.job_id), 'B8 店長要連結 → 寫一張 kind=link 單', lk);
  const lj = jobs(app).find((j) => j.job_id === lk.data.job_id);
  ok(lj.kind === 'link' && lj.store_code === 'mztgf' && lj.emp_id === 'LX1' && lj.state === 'pending', 'B8 link 單預設主店、帶 emp_id', lj);
  const st0 = post(sb, 'clockJobStatus', { job_id: lk.data.job_id }, mgrGF.token);
  ok(st0.ok && st0.data.state === 'pending' && !('link_key' in st0.data), 'B8 還沒做完：沒有金鑰');
  sb.clockOutboxClaim_(nowT(1));
  const dn = sb.clockOutboxDone_(lk.data.job_id, { ok: true, link_key: FAKE_LINK_KEY }, nowT(2));
  ok(dn.ok && dn.data.state === 'done', 'B8 同步員回填 link 成功', dn);
  ok(allCellText(app).indexOf(FAKE_LINK_KEY) === -1, 'B8 ★金鑰在任何分頁（含 clock_outbox、staff_log、Script Properties）都找不到');
  const entry = cache.get('clk_link_' + lk.data.job_id);
  ok(entry && entry.v === FAKE_LINK_KEY && entry.exp - Date.now() <= 120000 && entry.exp - Date.now() > 100000, 'B8 ★金鑰只在 CacheService、TTL 120 秒', entry && entry.exp - Date.now());
  const hqPeek = post(sb, 'clockJobStatus', { job_id: lk.data.job_id }, tok);
  ok(hqPeek.ok && !('link_key' in hqPeek.data) && cache.get('clk_link_' + lk.data.job_id), 'B8 ★只有當初要連結的人拿得到金鑰；別人（含總部）查狀態不會把它取走');
  const got = post(sb, 'clockJobStatus', { job_id: lk.data.job_id }, mgrGF.token);
  ok(got.ok && got.data.link_key === FAKE_LINK_KEY, 'B8 ★要連結的人取到金鑰', got);
  ok(!cache.get('clk_link_' + lk.data.job_id), 'B8 ★取一次即刪');
  const again = post(sb, 'clockJobStatus', { job_id: lk.data.job_id }, mgrGF.token);
  ok(again.ok && !('link_key' in again.data) && again.data.link_expired === true, 'B8 第二次取不到（link_expired）');
  ok(allCellText(app).indexOf(FAKE_LINK_KEY) === -1, 'B8 取完後任何分頁仍找不到金鑰');
  // 指定支援店
  const lk2 = post(sb, 'clockLink', { emp_no: x.emp, store_code: 'mztjs' }, tok);
  ok(lk2.ok && jobs(app).find((j) => j.job_id === lk2.data.job_id).emp_id === 'LX2', 'B8 總部可指定要哪一家的連結');
  // link 失敗不寫金鑰
  sb.clockOutboxClaim_(nowT(1));
  sb.clockOutboxDone_(lk2.data.job_id, { ok: false, error: 'network' }, nowT(2));
  ok(jobs(app).find((j) => j.job_id === lk2.data.job_id).state === 'pending', 'B8 link 失敗照一般重試');
  // 沒給金鑰的成功 → failed
  sb.clockOutboxClaim_(nowT(10));
  sb.clockOutboxDone_(lk2.data.job_id, { ok: true }, nowT(11));
  ok(jobs(app).find((j) => j.job_id === lk2.data.job_id).state === 'failed', 'B8 link 成功卻沒金鑰 → failed');

  // svcDirectory
  const dirReq = (p) => post(sb, 'svcDirectory', p);
  ok(dirReq({}).code === 'unauthorized', 'B8 ★svcDirectory：Script Property 沒設 BULLETIN_SVC_KEY → 全拒');
  props.BULLETIN_SVC_KEY = 'fake-bulletin-key-0001';
  ok(dirReq({ svc_key: 'wrong' }).code === 'unauthorized' && dirReq({}).code === 'unauthorized' && dirReq({ svc_key: '' }).code === 'unauthorized', 'B8 錯金鑰、沒金鑰 → unauthorized');
  ok(post(sb, 'svcDirectory', { svc_key: 'fake-bulletin-key-0001' }, tok).ok && dirReq({ svc_key: 'fake-bulletin-key-0001' }).ok, 'B8 不靠登入 token：有金鑰就行');
  const dir = dirReq({ svc_key: 'fake-bulletin-key-0001' });
  const px = dir.data.find((p) => p.emp_no === x.emp);
  ok(Array.isArray(dir.data) && px.name === '連同仁甲' && px.unit === 'mzt-gf' && px.active === true && px.clocks.map((c) => c.store_code + ':' + c.emp_id + ':' + c.role).sort().join() === 'mztgf:LX1:home,mztjs:LX2:support', 'B8 ★回 [{emp_no,name,unit,active,clocks:[{store_code,emp_id,role}]}]', px);
  ok(dir.data.find((p) => p.emp_no === nm.emp).clocks.length === 0, 'B8 ★只含 confirmed 對照（suggested／rejected 不給）');
  ok(px.title === 'pt' && dir.data.find((p) => p.emp_no === mgrGF.emp).title === 'sm', 'B8 ★回職稱代碼 title（佈告欄依職稱決定看得到哪些品牌，2026-10-25）', px);
  const dirText = JSON.stringify(dir);
  ok(dirText.indexOf('0911222333') === -1 && dirText.indexOf('1995-05-05') === -1 && dirText.indexOf('測試路') === -1 && !/phone|birthday|address|password|hash|salt/.test(dirText), 'B8 ★svcDirectory 無手機、生日、地址（欄位與值都沒有）');
  const dirAct = () => dirReq({ svc_key: 'fake-bulletin-key-0001' }).data.find((p) => p.emp_no === x.emp).active;
  [[1, true], [0, false], [-3, false]].forEach(([n, want]) => {
    const lv = post(sb, 'staffLeave', { emp_no: x.emp, last_day: dayT(n) }, tok);
    ok(lv.ok && dirAct() === want, 'B8 ★登記離職日（今天 ' + n + ' 天）、每晚停用還沒跑 → svcDirectory active＝' + want, lv);
  });
  post(sb, 'staffSetActive', { emp_no: x.emp, active: false }, tok);
  ok(dirReq({ svc_key: 'fake-bulletin-key-0001' }).data.find((p) => p.emp_no === x.emp).active === false, 'B8 停用的人 active＝false');
  ok(post(sb, 'svcDirectory', { svc_key: ['fake-bulletin-key-0001'] }).code === 'unauthorized', 'B8 金鑰型別不對也拒');

  // alerts 四類（總部）
  const app2 = fresh();
  const m2 = claimApprove(app2, '警店長', 'mgr-a-pw-01', MZT_GF('sm'));
  const p1 = claimApprove(app2, '警同仁一', 'crew-1-pw-01', MZT_GF('pt'));
  giveMap(app2, p1.emp, 'mztgf', 'AL1', 'home');
  giveMap(app2, p1.emp, 'mztjs', 'AL2', 'support', { state: 'suggested', source: 'name_match', roster_active: '' });
  const cr = post(app2.sb, 'staffCreateByUnit', { name: '警新人', title: 'pt', hire_date: dayT(0), phone: '0966000111' }, m2.token);
  app2.sb.clockOutboxClaim_(nowT(1));
  app2.sb.clockOutboxDone_(cr.data.job_id, { ok: false, error: 'bad_input', message: 'x' }, nowT(2));    // failed → 打卡未建
  app2.sb.clockRosterApply_('mztgf', [rosterRow('AL1', '警同仁一'), rosterRow('ZZ9', '不明人')], undefined, nowT(3));   // 打卡上有、沒對照
  post(app2.sb, 'staffSetActive', { emp_no: p1.emp, active: false }, app2.tok);                           // 已離職但打卡仍在職
  const al = post(app2.sb, 'clockAlerts', {}, app2.tok);
  ok(al.ok && al.data.outbox_failed.length === 1 && al.data.unmapped.length === 1 && al.data.left_but_active.length === 1 && al.data.pending_confirm.count === 1, 'B8 ★alerts 四類：打卡未建、打卡上有沒對照、DZY 已離職打卡仍在職、待確認對照數', al.data.counts);
  ok(al.data.last_sync.mztgf, 'B8 alerts 帶每店最後同步時間');
  const alM = post(app2.sb, 'clockAlerts', {}, m2.token);
  ok(alM.ok && alM.data.unmapped.length === 0 && alM.data.outbox_failed.length === 1, 'B8 店長只看自己單位的（沒有「打卡上有沒對照」那類）', alM.data.counts);
  ok(post(app2.sb, 'clockAlerts', {}, p1.token).ok === false, 'B8 一般同仁看不到 alerts');
})();

// 2026-12-30 主管定案：「沒有對照到同仁」的件數與清單都扣掉按過「排除」的帳號；首頁件數＝分頁筆數
await (async () => {
  const L = await import('../modules/staff-shared/clock-lib.js');
  const app = fresh();
  const mgr = claimApprove(app, '排店長', 'mgr-x-pw-01', MZT_GF('sm'));
  const crew = claimApprove(app, '排同仁', 'crew-x-pw-01', MZT_GF('pt'));
  giveMap(app, crew.emp, 'mztjs', 'RJ1', 'support', { state: 'rejected', roster_active: 'TRUE' });   // 另一個來源：對照被退回
  app.sb.clockRosterApply_('mztgf', [rosterRow('X1', '不明甲'), rosterRow('X2', '不明乙')], undefined, nowT(1));
  const see = (token) => post(app.sb, 'clockAlerts', {}, token || app.tok).data;
  const exclude = (keys) => { app.props.CLOCK_MAP_STATE = JSON.stringify({ candidates: [], needs_hq: [], excluded: keys }); };
  const homeCount = (d) => { const r = L.alertRows(d, { isHq: true }).find((x) => x.key === 'unmapped'); return r ? r.count : 0; };
  const same = (d, n, hidden) => d.unmapped.length === n && d.counts.unmapped === n && homeCount(d) === n && L.unmappedView(d).rows.length === n && d.unmapped_excluded === hidden;
  let d = see();
  ok(same(d, 3, 0) && L.unmappedView(d).note === '', '排除·沒有排除：件數＝清單＝3，沒有小字', d.unmapped);
  exclude(['mztgf:X1', 'gf:X2', 'mztjs:NOPE']);
  d = see();
  ok(same(d, 2, 1) && d.unmapped.every((u) => u.emp_id !== 'X1') && d.unmapped.some((u) => u.emp_id === 'X2'), '排除·部分：只扣「同一家店＋同一編號」的（別店同號、不在清單的不算）', d.unmapped);
  ok(L.unmappedView(d).note === '另有 1 個已排除的帳號沒列在這裡', '排除·部分：小字寫 1 個');
  exclude(['mztgf:X1', 'mztgf:X2', 'mztjs:RJ1']);
  d = see();
  ok(same(d, 0, 3) && L.unmappedView(d).emptyText === '沒有要處理的帳號' && L.unmappedView(d).note === '另有 3 個已排除的帳號沒列在這裡', '排除·全部（含退回那一類）：首頁不列、分頁 0 筆、小字寫 3 個', d.unmapped);
  const m = see(mgr.token);
  ok(m.unmapped.length === 0 && !m.unmapped_excluded, '排除·店長看不到清單，也拿不到排除的個數', m.unmapped_excluded);
  // 屬性壞掉（excluded 不是陣列）：首頁提醒照常回，當成沒有排除。連字串裡剛好寫著帳號也不扣
  [['字串', 'mztgf:X1'], ['物件', { 'mztgf:X1': true }], ['數字', 5], ['true', true], ['null', null]].forEach(([label, bad]) => {
    exclude(bad);
    let r; try { r = post(app.sb, 'clockAlerts', {}, app.tok); } catch (e) { r = { ok: false, thrown: String(e) }; }
    ok(r.ok && same(r.data, 3, 0), '排除·excluded 是' + label + '：照常回、件數＝清單＝3、扣掉 0 個', r.ok ? r.data.unmapped_excluded : r);
  });
})();

// ============================================================
// B10 改名、調店、復職（spec §4.8）
// ============================================================
(() => {
  const app = fresh();
  const { sb, sheets, tok } = app;
  const mgr = claimApprove(app, '改店長', 'mgr-a-pw-01', MZT_GF('sm'));
  const x = claimApprove(app, '改名者', 'crew-x-pw-01', MZT_GF('pt'));
  const other = claimApprove(app, '改名衝突', 'crew-y-pw-01', MZT_GF('pt'));
  giveMap(app, x.emp, 'mztgf', 'R1', 'home'); giveMap(app, x.emp, 'mztjs', 'R2', 'support');
  // 改名
  ok(post(sb, 'staffRename', { emp_no: x.emp, name: '改名後' }, mgr.token).code === 'no_perm', 'B10 ★已有對照的人，店長不能改姓名（只有總部）');
  ok(post(sb, 'staffRename', { emp_no: x.emp, name: '改名衝突' }, tok).code === 'duplicate_name', 'B10 改名不能和同單位在職的人重名');
  ok(post(sb, 'staffRename', { emp_no: x.emp, name: '改名者' }, tok).code === 'no_change', 'B10 沒變不處理');
  const rn = post(sb, 'staffRename', { emp_no: x.emp, name: '改名後' }, tok);
  ok(rn.ok && rn.data.clock_stores_to_fix.sort().join() === 'mztgf,mztjs' && staffOf(app, x.emp).name === '改名後' && sheets.users._rows().find((u) => u[1] === x.emp)[2] === '改名後', 'B10 總部改名：staff 與 users 都改、回要在打卡端改的店', rn);
  const al = post(sb, 'clockAlerts', {}, tok);
  ok(al.data.name_diff.length === 2 && al.data.counts.name_diff === 2, 'B10 ★改完首頁出現「打卡名冊姓名不同（N 家）」', al.data.name_diff);
  sb.clockRosterApply_('mztgf', [rosterRow('R1', '改名後')], undefined, nowT(1));
  ok(post(sb, 'clockAlerts', {}, tok).data.name_diff.length === 1, 'B10 打卡端改成一致後，下次同步該店異常消失（另一家還在）');
  sb.clockRosterApply_('mztjs', [rosterRow('R2', '改名後')], undefined, nowT(1));
  ok(post(sb, 'clockAlerts', {}, tok).data.name_diff.length === 0, 'B10 兩家都一致 → 清空');

  // 調店：第一期「改單位 → 待確認」→ 確認時新單位有打卡 → 開新店 add（home）、舊 home 改 support 並問總部
  const t = claimApprove(app, '調店者', 'crew-t-pw-01', MZT_GF('pt'));
  giveMap(app, t.emp, 'mztgf', 'T1', 'home');
  const ti = sheets.staff._data.findIndex((r) => r[0] === t.emp);
  const head = sheets.staff._data[0];
  const setP = (idx, h, v) => { sheets.staff._data[idx][head.indexOf(h)] = v; };
  setP(ti, 'p_brand', 'mzt'); setP(ti, 'p_unit', 'mzt-js'); setP(ti, 'p_dept', ''); setP(ti, 'p_title', 'pt');
  const cf = post(sb, 'staffConfirm', { emp_no: t.emp }, tok);
  ok(cf.ok && staffOf(app, t.emp).unit === 'mzt-js', 'B10 （第一期確認改單位）', cf);
  const aj = jobs(app).filter((j) => j.kind === 'add' && j.emp_no === t.emp);
  ok(aj.length === 1 && aj[0].store_code === 'mztjs' && aj[0].state === 'pending' && JSON.parse(aj[0].expect_json).demote_old === true, 'B10 ★調店確認 → 新單位開一張 add 單（home）', aj);
  sb.clockOutboxClaim_(nowT(1));
  sb.clockOutboxDone_(aj[0].job_id, { ok: true, emp_id: 'T9' }, nowT(2));
  const tm = mapOf(app, t.emp).map((m) => m.store_code + ':' + m.emp_id + ':' + m.role).sort().join();
  ok(tm === 'mztgf:T1:support,mztjs:T9:home', 'B10 ★add 成功：新店 home、舊 home 改 support', tm);
  const al2 = post(sb, 'clockAlerts', {}, tok);
  ok(al2.data.transfer_ask.length === 1 && al2.data.transfer_ask[0].store_code === 'mztgf', 'B10 ★問總部要不要停用舊店（alerts transfer_ask）', al2.data.transfer_ask);
  ok(post(sb, 'clockOldHomeDecide', { emp_no: t.emp, store_code: 'mztgf', deactivate: true }, mgr.token).code === 'no_perm', 'B10 店長不能決定');
  const dec = post(sb, 'clockOldHomeDecide', { emp_no: t.emp, store_code: 'mztgf', deactivate: true }, tok);
  ok(dec.ok && dec.data.job_id, 'B10 總部決定停用舊店 → 發 deactivate 單', dec);
  const cl = sb.clockOutboxClaim_(nowT(3));
  ok(cl.data.jobs.some((j) => j.job_id === dec.data.job_id), 'B10 舊店停用單的人沒離職也能送（expect 標了 staff＝active）', cl);
  sb.clockOutboxDone_(dec.data.job_id, { ok: true }, nowT(4));
  const old = maps(app).find((m) => m.emp_id === 'T1');
  ok(old.roster_active === 'FALSE' && old.state === 'rejected', 'B10 舊店停用完成 → roster_active FALSE、對照標 rejected（佈告欄不再列）');
  ok(post(sb, 'clockAlerts', {}, tok).data.transfer_ask.length === 0, 'B10 決定後從待決定清單移除');
  // 新單位已有 confirmed 支援對照 → 直接升主店
  const t2 = claimApprove(app, '調店二', 'crew-t2-pw-01', MZT_GF('pt'));
  giveMap(app, t2.emp, 'mztgf', 'U1', 'home'); giveMap(app, t2.emp, 'mztjs', 'U2', 'support');
  const ti2 = sheets.staff._data.findIndex((r) => r[0] === t2.emp);
  setP(ti2, 'p_brand', 'mzt'); setP(ti2, 'p_unit', 'mzt-js'); setP(ti2, 'p_title', 'pt');
  post(sb, 'staffConfirm', { emp_no: t2.emp }, tok);
  ok(mapOf(app, t2.emp).map((m) => m.emp_id + ':' + m.role).sort().join() === 'U1:support,U2:home' && jobs(app).filter((j) => j.emp_no === t2.emp).length === 0, 'B10 新單位本來就有支援對照 → 直接升主店、舊主店降支援，不開新單');
  // 第一次認領把單位從空填成某單位 ≠ 調店
  const jobsBefore = jobs(app).length;
  claimApprove(app, '首次認領', 'crew-f-pw-01', MZT_GF('pt'));
  ok(jobs(app).length === jobsBefore, 'B10 ★首次認領填單位不算調店，不開 add 單（避免重複建人）');

  // 復職
  const r = claimApprove(app, '復職者', 'crew-r-pw-01', MZT_GF('pt'));
  giveMap(app, r.emp, 'mztgf', 'V1', 'home'); giveMap(app, r.emp, 'mztjs', 'V2', 'support'); giveMap(app, r.emp, 'gf', 'V3', 'support', { state: 'rejected' });
  post(sb, 'staffLeave', { emp_no: r.emp, last_day: dayT(-1) }, tok);
  ok(post(sb, 'staffReinstate', { emp_no: r.emp, preview: true }, tok).code === 'not_disabled', 'B10 沒停用的人不用復職');
  sb.clockDailyApply_(dayT(0));
  ok(staffOf(app, r.emp).status === 'disabled', 'B10 （已離職停用）');
  ok(post(sb, 'staffReinstate', { emp_no: r.emp, preview: true }, mgr.token).code === 'no_perm', 'B10 復職只有總部');
  const pv = post(sb, 'staffReinstate', { emp_no: r.emp, preview: true }, tok);
  ok(pv.ok && pv.data.maps.map((m) => m.store_code).sort().join() === 'mztgf,mztjs' && staffOf(app, r.emp).status === 'disabled', 'B10 ★復職預覽：列出他過去 confirmed 的對照（不含 rejected），不改任何東西', pv);
  ok(post(sb, 'staffReinstate', { emp_no: r.emp, stores: ['gf'] }, tok).code === 'no_map', 'B10 勾了沒有的店 → 拒絕');
  const ri = post(sb, 'staffReinstate', { emp_no: r.emp, stores: ['mztgf'] }, tok);
  ok(ri.ok && ri.data.job_ids.length === 1, 'B10 ★勾哪幾家就發幾張 reactivate 單', ri);
  ok(staffOf(app, r.emp).status !== 'disabled' && staffOf(app, r.emp).last_day === '' && sheets.users._rows().find((u) => u[1] === r.emp)[7] === 'TRUE', 'B10 staff 恢復、清 last_day、帳號啟用');
  const rj = jobs(app).find((j) => j.job_id === ri.data.job_ids[0]);
  ok(rj.kind === 'reactivate' && rj.store_code === 'mztgf' && rj.emp_id === 'V1', 'B10 reactivate 單內容');
  // 之前離職連動發的 deactivate 單（V2 那家）還沒送 → 復職後被取消
  const cl2 = sb.clockOutboxClaim_(nowT(5));
  ok(cl2.data.jobs.some((j) => j.kind === 'reactivate') && cl2.data.cancelled.length >= 1, 'B10 復職後，離職時發的 deactivate 單送前被取消；reactivate 單照送', cl2);
  sb.clockOutboxDone_(rj.job_id, { ok: true }, nowT(6));
  ok(maps(app).find((m) => m.emp_id === 'V1').roster_active === 'TRUE', 'B10 reactivate 成功 → roster_active TRUE');
})();

// ============================================================
// 7A：clockAutoSupportCheck_／clockAutoSupportRecord_
// ============================================================
(() => {
  const app = fresh();
  const { sb, sheets, tok } = app;
  const a = claimApprove(app, '支援甲', 'crew-a-pw-01', MZT_GF('pt'));
  giveMap(app, a.emp, 'mztgf', 'SA1', 'home');
  const chk = (o) => sb.clockAutoSupportCheck_(Object.assign({ store_code: 'mztjs', src_store: 'mztgf', src_emp_id: 'SA1' }, o || {}));
  const base = chk();
  ok(base.ok && base.data.allowed === true && base.data.emp_no === a.emp && base.data.name === '支援甲', '7A 條件成立 → allowed（回 emp_no、name）', base);
  ok(chk({ src_emp_id: 'NOPE' }).data.reason === 'source_not_confirmed', '7A 來源對照不存在 → 拒');
  setMap(app, 'mztgf', 'SA1', 'state', 'suggested');
  ok(chk().data.reason === 'source_not_confirmed' && chk().data.allowed === false, '7A ★來源對照不是 confirmed → 拒');
  setMap(app, 'mztgf', 'SA1', 'state', 'confirmed');
  ok(chk({ store_code: 'mztgf' }).data.reason === 'same_store', '7A 自己那家不算支援');
  ok(chk({ store_code: 'nope' }).data.reason === 'store_disabled', '7A 不認得的店 → 拒');
  ok(sb.clockAutoSupportCheck_({}).data.reason === 'bad_input', '7A 缺參數 → 拒');
  post(sb, 'staffLeave', { emp_no: a.emp, last_day: dayT(10) }, tok);
  ok(chk().data.reason === 'leave_registered', '7A ★DZY 已登記離職（即使還沒到期）→ 拒');
  post(sb, 'staffLeaveCancel', { emp_no: a.emp }, tok);
  ok(chk().data.allowed === true, '7A 撤銷離職後又可以');
  post(sb, 'staffSetActive', { emp_no: a.emp, active: false }, tok);
  ok(chk().data.reason === 'staff_left', '7A ★DZY 已停用 → 拒');
  post(sb, 'staffSetActive', { emp_no: a.emp, active: true }, tok);
  // B 店有 rejected／停用對照 → 拒
  giveMap(app, a.emp, 'mztjs', 'SB1', 'support', { state: 'rejected', source: 'auto_support' });
  ok(chk().data.reason === 'removed_before', '7A ★B 店有指向他的 rejected 對照 → 不自動加回');
  setMap(app, 'mztjs', 'SB1', 'state', 'confirmed'); setMap(app, 'mztjs', 'SB1', 'roster_active', 'FALSE');
  ok(chk().data.reason === 'removed_before', '7A ★B 店有指向他的停用對照 → 不自動加回');
  setMap(app, 'mztjs', 'SB1', 'roster_active', 'TRUE');
  ok(chk().data.reason === 'already_mapped', '7A B 店已經有生效對照 → 不重複建');
  setMap(app, 'mztjs', 'SB1', 'state', 'suggested');
  ok(chk().data.reason === 'suggested_exists', '7A B 店有待確認對照 → 交給人處理');
  sheets.staff_clock._data.pop();   // 清掉 SB1

  // Record
  const rec = sb.clockAutoSupportRecord_({ store_code: 'mztjs', src_store: 'mztgf', src_emp_id: 'SA1', emp_id: 'SB2' }, nowT(0));
  const mm = maps(app).find((m) => m.store_code === 'mztjs' && m.emp_id === 'SB2');
  ok(rec.ok && mm && mm.emp_no === a.emp && mm.role === 'support' && mm.source === 'auto_support' && mm.state === 'confirmed' && mm.roster_active === 'TRUE' && mm.confirmed_by === 'LINE 自動（首次支援）', '7A ★寫 support／auto_support／confirmed', mm);
  const again = sb.clockAutoSupportRecord_({ store_code: 'mztjs', src_store: 'mztgf', src_emp_id: 'SA1', emp_id: 'SB2' }, nowT(1));
  ok(again.ok && again.data.already === true && maps(app).filter((m) => m.emp_id === 'SB2').length === 1, '7A ★同一組重送冪等，不重複寫');
  const second = sb.clockAutoSupportRecord_({ store_code: 'mztjs', src_store: 'mztgf', src_emp_id: 'SA1', emp_id: 'SB3' }, nowT(1));
  ok(second.ok === false && second.code === 'not_allowed', '7A 已經對照過的人，另一個編號被拒');
  const bad = sb.clockAutoSupportRecord_({ store_code: 'mztjs', src_store: 'mztgf', src_emp_id: 'SA1', emp_id: '壞 編號' }, nowT(1));
  ok(bad.ok === false, '7A 編號格式不對被拒');
  // 寫入前再把關：中間狀態變了
  const app2 = fresh();
  const b = claimApprove(app2, '支援乙', 'crew-b-pw-01', MZT_GF('pt'));
  giveMap(app2, b.emp, 'mztgf', 'TA1', 'home');
  post(app2.sb, 'staffSetActive', { emp_no: b.emp, active: false }, app2.tok);
  ok(app2.sb.clockAutoSupportRecord_({ store_code: 'mztjs', src_store: 'mztgf', src_emp_id: 'TA1', emp_id: 'TB1' }, nowT(0)).code === 'not_allowed' && !maps(app2).some((m) => m.emp_id === 'TB1'), '7A ★檢查到寫入之間 DZY 被停用 → 不寫對照');
  // 7A 寫的對照：首次支援被移除 → rejected → 不再自動加
  sb.clockRosterApply_('mztjs', [rosterRow('SB2', '支援甲', { active: false })], undefined, nowT(2));
  ok(maps(app).find((m) => m.emp_id === 'SB2').state === 'rejected' && chk().data.reason === 'removed_before', '7A 移除後每日同步標 rejected，之後 check 擋掉');
})();

// ============================================================
// 總部同仁不到場加入任何店（2026-12-12）：clockHqJoinCheck_（每一關都是白名單）
// ============================================================
(() => {
  const app = fresh();
  const { sb } = app;
  const h = claimApprove(app, '總部甲', 'hq-a-pw-0001', { brand: 'dzy', unit: 'dzy-hq', dept: 'it', title: 'hs' });
  giveMap(app, h.emp, 'hq', 'HQ1', 'home');
  const chk = (o) => sb.clockHqJoinCheck_(Object.assign({ src_emp_id: 'HQ1' }, o || {}));
  ok(chk().ok && chk().data.allowed === true && chk().data.emp_no === h.emp && chk().data.name === '總部甲', 'HQJ 總部同仁、不帶店 → allowed（只查是不是總部的人）', chk());
  ok(chk({ src_emp_id: '' }).data.reason === 'bad_input' && chk({ src_emp_id: 'NOPE' }).data.reason === 'source_not_confirmed', 'HQJ 缺編號／查無對照 → 拒');
  const bad = (st) => { setStaff(app, h.emp, 'status', st); return chk(); };
  ['rejected', 'pending', '', 'weird', 'ACTIVE', 'left'].forEach((st) => {
    const r = bad(st);
    ok(r.data.allowed === false && r.data.reason === 'not_hq' && chk({ store_code: 'mztjs' }).data.allowed === false, 'HQJ ★DZY 狀態 ' + JSON.stringify(st) + ' → 不是總部的人（白名單：只認 active／unclaimed）', r);
  });
  ok(bad('disabled').data.reason === 'staff_left', 'HQJ DZY 已停用 → staff_left');
  ['active', 'unclaimed'].forEach((st) => ok(bad(st).data.allowed === true, 'HQJ DZY 狀態 ' + st + ' → 可'));
  setStaff(app, h.emp, 'status', 'active');
  ['weird', 'Confirmed', 'rejected', ''].forEach((st) => { setMap(app, 'hq', 'HQ1', 'state', st); ok(chk().data.allowed === false && chk().data.reason === 'source_not_confirmed', 'HQJ ★對照 state ' + JSON.stringify(st) + ' → 拒（只認 confirmed）'); });
  setMap(app, 'hq', 'HQ1', 'state', 'confirmed');
  ['', 'maybe', 'FALSE'].forEach((v) => { setMap(app, 'hq', 'HQ1', 'roster_active', v); ok(chk().data.allowed === false && chk().data.reason === 'source_stopped', 'HQJ ★總部對照 roster_active ' + JSON.stringify(v) + ' → 拒（只認 TRUE）'); });
  setMap(app, 'hq', 'HQ1', 'roster_active', 'TRUE');
  post(sb, 'staffLeave', { emp_no: h.emp, last_day: dayT(10) }, app.tok);
  ok(chk().data.reason === 'leave_registered', 'HQJ 已登記離職（即使還沒到期）→ 拒');
  post(sb, 'staffLeaveCancel', { emp_no: h.emp }, app.tok);
  // 非總部：門市同仁（含他在總部的支援對照）、品牌辦公室、單位空白
  const m = claimApprove(app, '門市乙', 'hq-b-pw-0001', MZT_GF('pt'));
  giveMap(app, m.emp, 'hq', 'HQSUP', 'support', { source: 'auto_support' });
  ok(chk({ src_emp_id: 'HQSUP' }).data.reason === 'not_hq', 'HQJ ★門市同仁的總部支援列 → 不是總部的人');
  const o = claimApprove(app, '辦公室丙', 'hq-c-pw-0001', { brand: 'mzt', unit: 'mzt-hq', title: 'ofs' });
  giveMap(app, o.emp, 'hq', 'HQOFF', 'home');
  ok(chk({ src_emp_id: 'HQOFF' }).data.reason === 'not_hq', 'HQJ ★品牌辦公室（ladder office）→ 不是總部的人');
  const e = claimApprove(app, '空白丁', 'hq-d-pw-0001', { brand: 'dzy', unit: 'dzy-hq', dept: 'it', title: 'hs' });
  giveMap(app, e.emp, 'hq', 'HQEMP', 'home'); setStaff(app, e.emp, 'unit', '');
  ok(chk({ src_emp_id: 'HQEMP' }).data.reason === 'not_hq', 'HQJ ★主要單位空白 → 不是總部的人');
  // 主要單位停用
  const orgIdx = app.sheets.org._data.findIndex((r) => r[0] === 'unit' && r[1] === 'dzy-hq');
  setCell(app, 'org', orgIdx, 'active', 'FALSE');
  ok(chk().data.reason === 'not_hq', 'HQJ ★主要單位停用 → 不是總部的人');
  setCell(app, 'org', orgIdx, 'active', 'TRUE');
  // 帶店：接 7A 全部把關；already_mapped 帶現行那一列
  ok(chk({ store_code: 'mztjs' }).data.allowed === true && chk({ store_code: 'mztjs' }).data.store_code === 'mztjs', 'HQJ 帶店且 7A 條件成立 → allowed');
  ok(chk({ store_code: 'hq' }).data.reason === 'same_store' && chk({ store_code: 'nope' }).data.reason === 'store_disabled', 'HQJ 帶店：同店、停用店照 7A 擋');
  giveMap(app, h.emp, 'mztjs', 'JS1', 'support', { source: 'auto_support' });
  let am = chk({ store_code: 'mztjs' }).data;
  ok(am.reason === 'already_mapped' && am.existing_emp_id === 'JS1' && am.existing_source === 'auto_support', 'HQJ 已有生效對照 → already_mapped 並帶現行工號與 source', am);
  setMap(app, 'mztjs', 'JS1', 'roster_active', '');
  am = chk({ store_code: 'mztjs' }).data;
  ok(am.reason === 'already_mapped' && am.existing_emp_id === '' && am.existing_source === '', 'HQJ roster_active 空白 → 不帶現行工號（只認 TRUE）', am);
  setMap(app, 'mztjs', 'JS1', 'roster_active', 'FALSE');
  ok(chk({ store_code: 'mztjs' }).data.reason === 'removed_before', 'HQJ 對照名冊停用 → removed_before');
  setMap(app, 'mztjs', 'JS1', 'roster_active', 'TRUE'); setMap(app, 'mztjs', 'JS1', 'state', 'rejected');
  ok(chk({ store_code: 'mztjs' }).data.reason === 'removed_before' && chk({ store_code: 'mztjs' }).data.existing_emp_id === undefined, 'HQJ 對照被退回 → removed_before，不帶工號');
  setMap(app, 'mztjs', 'JS1', 'state', 'confirmed');
  giveMap(app, h.emp, 'mztjs', 'JS2', 'support', { source: 'created' });
  am = chk({ store_code: 'mztjs' }).data;
  ok(am.reason === 'already_mapped' && am.existing_emp_id === '', 'HQJ 那家店有兩列 → 不帶工號');
  const n = app.sheets.staff_clock._data.length;
  chk({ store_code: 'mztjs' });
  ok(app.sheets.staff_clock._data.length === n, 'HQJ 唯讀：不寫任何對照');
  // 建列：hq:true → 寫「總部遠端加入」標記；沒帶 hq（到場 7A）→ 舊標籤；hq:true 但來源不是 hq → 拒
  const ap = claimApprove(app, '總部己', 'hq-e-pw-0001', { brand: 'dzy', unit: 'dzy-hq', dept: 'it', title: 'hs' });
  giveMap(app, ap.emp, 'hq', 'HQ9', 'home');
  const rec = sb.clockAutoSupportRecord_({ store_code: 'mztlzl', src_store: 'hq', src_emp_id: 'HQ9', emp_id: 'LZ1', hq: true }, nowT(0));
  const rm = maps(app).find((x) => x.store_code === 'mztlzl' && x.emp_id === 'LZ1');
  ok(rec.ok && rm && rm.source === 'auto_support' && rm.state === 'confirmed' && rm.confirmed_by === 'LINE 自動（總部遠端加入）', 'HQJ ★hq:true 建列 → source auto_support、confirmed_by 是「總部遠端加入」標記', rm);
  const plain = claimApprove(app, '總部庚', 'hq-f-pw-0001', { brand: 'dzy', unit: 'dzy-hq', dept: 'it', title: 'hs' });
  giveMap(app, plain.emp, 'hq', 'HQ10', 'home');
  sb.clockAutoSupportRecord_({ store_code: 'mztlzl', src_store: 'hq', src_emp_id: 'HQ10', emp_id: 'LZ2' }, nowT(0));
  ok(maps(app).find((x) => x.emp_id === 'LZ2').confirmed_by === 'LINE 自動（首次支援）', 'HQJ ★沒帶 hq（到場 7A）→ 仍是舊標籤，不會有標記');
  ok(sb.clockAutoSupportRecord_({ store_code: 'mztlzl', src_store: 'mztgf', src_emp_id: 'SA1', emp_id: 'LZ3', hq: true }, nowT(0)).code === 'not_allowed', 'HQJ hq:true 但來源不是 hq → 拒');
  setStaff(app, ap.emp, 'status', 'rejected');
  const am2 = sb.clockHqJoinCheck_({ src_emp_id: 'HQ9', store_code: 'mztlzl' }).data;
  ok(am2.allowed === false && am2.reason === 'not_hq', 'HQJ 標記列的主人狀態不是有效在職 → 不是總部的人');
  setStaff(app, ap.emp, 'status', 'active');
  const am3 = sb.clockHqJoinCheck_({ src_emp_id: 'HQ9', store_code: 'mztlzl' }).data;
  ok(am3.reason === 'already_mapped' && am3.existing_emp_id === 'LZ1' && am3.existing_source === 'auto_support' && am3.existing_by === 'LINE 自動（總部遠端加入）', 'HQJ already_mapped 帶 existing_by 標記', am3);
})();

// ============================================================
// B9 Code.gs 分派＋內部函式不進分派表
// ============================================================
(() => {
  const app = fresh();
  const { sb, tok } = app;
  const internals = ['clockOutboxClaim_', 'clockOutboxDone_', 'clockRosterApply_', 'clockDailyApply_', 'clockMapBuildApply_', 'clockAutoSupportCheck_', 'clockAutoSupportRecord_', 'clockHqJoinCheck_', 'clkAfterConfirm_', 'clkSetup_', 'clockUpperEmps_'];
  const UNKNOWN = '不支援的操作';
  internals.forEach((fn) => {
    const r1 = post(sb, fn, {}, tok);
    const r2 = post(sb, fn.replace(/_$/, ''), {}, tok);
    ok(r1.ok === false && r1.error === UNKNOWN && r2.ok === false && r2.error === UNKNOWN, 'B9 ★內部函式 ' + fn + ' 打 doPost → unknown action（不進分派表）', [r1, r2]);
  });
  ok(typeof sb.clockOutboxClaim_ === 'function' && typeof sb.clockDailyApply_ === 'function', 'B9 內部函式本身可直接呼叫（給 runGas）');
  const src = SRC.find(([f]) => f === 'Code.gs')[1];
  const allowed = /CODE_ALLOWED_ACTIONS = \[([\s\S]*?)\];/.exec(src)[1];
  ok(!/_'/.test(allowed), 'B9 白名單裡沒有任何結尾底線的名字');
  const actions = ['staffCreateByUnit', 'staffLeave', 'staffLeaveCancel', 'staffRename', 'staffReinstate', 'staffUnitList', 'clockMapBuild', 'clockMapList', 'clockMapDecide', 'clockCandidateCreate', 'clockCandidateDismiss', 'clockOutboxRetry', 'clockOldHomeDecide', 'clockLink', 'clockJobStatus', 'clockAlerts', 'svcDirectory'];
  ok(actions.every((a) => allowed.indexOf("'" + a + "'") !== -1), 'B9 ★新 action 都在白名單');
  actions.forEach((a) => {
    const r = post(sb, a, {}, '');
    ok(r.error !== UNKNOWN, 'B9 ' + a + ' 可分派（沒登入不是 unknown action）', r);
  });
  const mut = /MUTATING_ACTIONS = \{([\s\S]*?)\};/.exec(src)[1];
  const writes = ['staffCreateByUnit', 'staffLeave', 'staffLeaveCancel', 'staffRename', 'staffReinstate', 'clockMapBuild', 'clockMapDecide', 'clockCandidateCreate', 'clockCandidateDismiss', 'clockOutboxRetry', 'clockOldHomeDecide', 'clockLink'];
  const reads = ['staffUnitList', 'clockMapList', 'clockJobStatus', 'clockAlerts', 'svcDirectory'];
  ok(writes.every((a) => mut.indexOf(a + ': 1') !== -1) && reads.every((a) => mut.indexOf(a) === -1), 'B9 ★寫入的 action 上全域寫入鎖，唯讀的不上');
  // 既有 action 沒被擠掉
  ok(['login', 'staffList', 'staffImport', 'unitApprove'].every((a) => allowed.indexOf("'" + a + "'") !== -1), 'B9 既有 action 全都還在');

  // staffList 多帶欄位、staffUnitList
  const mgr = claimApprove(app, '單店長甲', 'mgr-a-pw-01', MZT_GF('sm'));
  const p = claimApprove(app, '單同仁', 'crew-a-pw-01', MZT_GF('pt'));
  const q = claimApprove(app, '單他店同仁', 'crew-b-pw-01', MZT_JS('pt'));
  giveMap(app, p.emp, 'mztgf', 'UL1', 'home', { roster_active: 'FALSE' });
  post(sb, 'staffLeave', { emp_no: p.emp, last_day: dayT(4) }, tok);
  const sl = post(sb, 'staffList', {}, tok);
  const sp = sl.data.staff.find((x) => x.emp_no === p.emp);
  ok(sl.ok && sp.last_day === dayT(4) && 'hire_date' in sp && sp.clocks.length === 1 && sp.clock_total === 1 && sp.clock_stopped === 1, 'B9 staffList 多帶 hire_date／last_day／clocks／clock_total／clock_stopped（打卡已停 n/m）', sp);
  const ul = post(sb, 'staffUnitList', {}, mgr.token);
  ok(ul.ok && ul.data.people.every((x) => x.unit === 'mzt-gf') && ul.data.people.some((x) => x.emp_no === p.emp && x.can_cancel_leave === true && x.last_day === dayT(4)) && !ul.data.people.some((x) => x.emp_no === q.emp), 'B9 staffUnitList：店長只看到自己單位', ul.data.people.map((x) => x.emp_no));
  const ulText = JSON.stringify(ul);
  ok(!/phone|birthday|address/.test(ulText), 'B9 staffUnitList 不含手機生日地址');
  ok(post(sb, 'staffUnitList', {}, p.token).code === 'no_perm', 'B9 一般同仁不能看');
  const ulHq = post(sb, 'staffUnitList', { unit: 'mzt-js' }, tok);
  ok(ulHq.ok && ulHq.data.people.length === 1 && ulHq.data.people[0].emp_no === q.emp, 'B9 總部可帶 unit 篩選');
})();

// ============================================================
// 退回認領保留組織四欄（clkKeepOrgOnClear_）
// ============================================================
(() => {
  const app = fresh();
  const { sb, sheets, tok } = app;
  const mgr = claimApprove(app, '退店長', 'mgr-a-pw-01', MZT_GF('sm'));
  const c = post(sb, 'staffCreateByUnit', { name: '退新人', title: 'ft', hire_date: dayT(0), phone: '0922000111' }, mgr.token);
  const lkNew = post(sb, 'claimLookup', { name: '退新人' });
  const sub = post(sb, 'claimSubmit', Object.assign({ name: '退新人', emp_no: c.data.emp_no, password: 'new-pw-0001' }, PROF({ title: 'pt' })));
  ok(lkNew.ok && lkNew.data.emp_no === c.data.emp_no && sub.ok, 'KEEP (a) 店長新增的新人走第一期認領送出');
  const rj = post(sb, 'unitReject', { emp_no: c.data.emp_no, reason: '資料不對' }, mgr.token);
  const s = staffOf(app, c.data.emp_no);
  ok(rj.ok && s.status === 'unclaimed' && s.unit === 'mzt-gf' && s.brand === 'mzt' && s.title === 'ft' && s.p_unit === '' && s.p_title === '' && s.phone === '', 'KEEP (a) 店長新增者被退回：unit/brand/title 保留、status unclaimed、p_* 與個資已清', s);
  // (b) 一般同仁（無到職日、無對照）
  post(sb, 'staffImport', { names: ['退一般'] }, tok);
  const emp = post(sb, 'claimLookup', { name: '退一般' }).data.emp_no;
  post(sb, 'claimSubmit', Object.assign({ name: '退一般', emp_no: emp, password: 'new-pw-0002' }, PROF()));
  const rj2 = post(sb, 'unitReject', { emp_no: emp, reason: '資料不對' }, mgr.token);
  const g = staffOf(app, emp);
  ok(rj2.ok && g.status === 'unclaimed' && g.unit === '' && g.brand === '' && g.title === '' && g.dept === '', 'KEEP (b) 一般同仁（無到職日、無對照）被退回：組織四欄照舊清空（第一期行為不變）', g);
})();

// ============================================================
// Fable 第 1 輪審查修正（issue #1：1、2、3、4、5、6、7、10、11、14）
// ============================================================
(() => {
  // ── 1 薪資門市代碼 ──
  const app = fresh();
  const { sb, sheets, tok } = app;
  const gfRows = sheets.clock_stores._rows();
  { const m = {}; gfRows.slice(1).forEach((r) => { m[r[0]] = r[4]; });
    ok(gfRows[0][4] === 'payroll_store' && JSON.stringify(m) === JSON.stringify({ gf: 'SSLGF', mztjs: 'MZTJS', mztgf: 'MZTGF', mztlzl: 'MZTLZL', mztmc: 'MZTMC', mztrg: 'MZTRG', mztwx: 'MZTWX', hq: 'HQ', cf: 'CF' }), 'FIX1 clock_stores.payroll_store 預設列：gf=SSLGF／mztjs=MZTJS／mztlzl=MZTLZL／hq=HQ／cf=CF，mztgf=MZTGF（2026-10-28 薪酬門市表已建）', m); }
  const p = claimApprove(app, '薪光復甲', 'pw-fix1-pw-01', { brand: 'mala', unit: 'mala-gf', title: 'pt' });
  giveMap(app, p.emp, 'gf', 'E5', 'home');
  const real = sb.clockRosterApply_('gf', [rosterRow('E5', '薪光復甲')], [{ store: 'SSLGF', emp_id: 'E5', name: '薪光復甲打錯' }], nowT(0));
  ok(real.data.payroll_diff === 1 && post(sb, 'clockAlerts', {}, tok).data.payroll_diff[0].payroll_name === '薪光復甲打錯', 'FIX1 ★用真實薪資代碼 SSLGF 餵：姓名不同被抓到', real);
  const fake = sb.clockRosterApply_('gf', [rosterRow('E5', '薪光復甲')], [{ store: 'gf', emp_id: 'E5', name: '薪光復甲打錯' }], nowT(1));
  ok(fake.data.payroll_diff === 0, 'FIX1 用契約 store_code（gf）餵不再算數（薪資代碼才對）');
  // 舊試算表（clock_stores 只有 4 欄）→ setupStaff 補第 5 欄並把光復補 SSLGF
  const old = load(freshSeed(HASHER));
  old.sb.setupStaff();
  old.sheets.clock_stores._data.forEach((r) => { r.length = 4; });
  old.sb.setupStaff();
  ok(old.sheets.clock_stores._rows()[0][4] === 'payroll_store' && old.sheets.clock_stores._rows().find((r) => r[0] === 'gf')[4] === 'SSLGF' && old.sheets.clock_stores._rows().length === 10, 'FIX1 舊 4 欄 clock_stores 補欄不重複列');

  // ── 2 姓名上限 20 ──
  const mgr = claimApprove(app, '修店長', 'mgr-fix-pw-01', MZT_GF('sm'));
  const body = (o) => Object.assign({ name: '修新人', title: 'pt', hire_date: dayT(0), phone: '0911000222' }, o || {});
  const n20 = '二'.repeat(20), n21 = '二'.repeat(21);
  ok(post(sb, 'staffCreateByUnit', body({ name: n20 }), mgr.token).ok, 'FIX2 20 字可以');
  const r21 = post(sb, 'staffCreateByUnit', body({ name: n21, phone: '0911000223' }), mgr.token);
  ok(r21.ok === false && r21.code === 'bad_input' && r21.error.indexOf('20') !== -1, 'FIX2 ★新增 21 字姓名 → bad_input（不會建出打卡永遠建不出來的人）', r21);
  const crew = post(sb, 'staffCreateByUnit', body({ name: '修改名', phone: '0911000224' }), mgr.token);
  ok(post(sb, 'staffRename', { emp_no: crew.data.emp_no, name: n21 }, tok).code === 'bad_input', 'FIX2 ★改名 21 字被擋');
  ok(post(sb, 'staffRename', { emp_no: crew.data.emp_no, name: '三'.repeat(20) }, tok).ok, 'FIX2 改成 20 字 OK');
  app.props.CLOCK_MAP_STATE = JSON.stringify({ candidates: [{ key: 'gf:LONG1', name: n21, entries: [{ store_code: 'gf', emp_id: 'LONG1' }] }], needs_hq: [], excluded: [] });
  ok(post(sb, 'clockCandidateCreate', { candidate_key: 'gf:LONG1', unit: 'mala-gf', title: 'pt' }, tok).code === 'bad_input', 'FIX2 候選新人姓名超過 20 字不建');

  // ── 3 結案 ──
  const c = post(sb, 'staffCreateByUnit', body({ name: '修結案', phone: '0911000225' }), mgr.token);
  sb.clockOutboxClaim_(nowT(1));
  sb.clockOutboxDone_(c.data.job_id, { ok: false, error: 'duplicate_name', message: '同名' }, nowT(2));
  ok(jobs(app).find((j) => j.job_id === c.data.job_id).state === 'failed', 'FIX3 （一張永久失敗的單）');
  ok(post(sb, 'clockOutboxCancel', { job_id: c.data.job_id }, mgr.token).code === 'no_perm', 'FIX3 店長不能結案');
  ok(post(sb, 'clockOutboxCancel', { job_id: jobs(app)[0].job_id }, tok).code === 'not_retryable', 'FIX3 沒卡住的單不能取消');
  const cc = post(sb, 'clockOutboxCancel', { job_id: c.data.job_id, reason: '打卡端已有同名' }, tok);
  const cj = jobs(app).find((j) => j.job_id === c.data.job_id);
  ok(cc.ok && cj.state === 'cancelled' && cj.last_error.indexOf('打卡端已有同名') !== -1 && cj.done_at !== '', 'FIX3 ★總部取消 failed 單：轉 cancelled、記原因', cj);
  ok(!post(sb, 'clockAlerts', {}, tok).data.outbox_failed.some((x) => x.job_id === c.data.job_id), 'FIX3 取消後從首頁紅燈消失');
  ok(sheets.staff_log._rows().some((r) => r[2] === 'outbox_cancel'), 'FIX3 寫 staff_log');
  ok(post(sb, 'clockOutboxCancel', { job_id: c.data.job_id }, tok).code === 'not_retryable', 'FIX3 取消過的不能再取消');
})();

(() => {
  // ── 4 舊「啟用」按鈕 ──
  const app = fresh();
  const { sb, tok } = app;
  const w = claimApprove(app, '修復職', 'pw-fix4-pw-01', MZT_GF('pt'));
  giveMap(app, w.emp, 'mztgf', 'F4', 'home');
  post(sb, 'staffLeave', { emp_no: w.emp, last_day: dayT(-1) }, tok);
  sb.clockDailyApply_(dayT(0));
  ok(staffOf(app, w.emp).status === 'disabled', 'FIX4 （離職連動已停用）');
  const old = post(sb, 'staffSetActive', { emp_no: w.emp, active: true }, tok);
  ok(old.ok === false && old.code === 'use_reinstate' && old.error.indexOf('復職') !== -1 && staffOf(app, w.emp).status === 'disabled', 'FIX4 ★有 last_day 的人用舊「啟用」被擋並導向復職', old);
  ok(sb.clockDailyApply_(dayT(1)).data.disabled.length === 0, 'FIX4 沒被啟用，也沒有重複停用');
  ok(post(sb, 'staffReinstate', { emp_no: w.emp, stores: ['mztgf'] }, tok).ok && staffOf(app, w.emp).last_day === '', 'FIX4 走復職：清 last_day');
  ok(sb.clockDailyApply_(dayT(2)).data.disabled.length === 0 && staffOf(app, w.emp).status !== 'disabled', 'FIX4 ★復職後隔天不再停用');
  // 沒有 last_day 的（人資手動停用）舊按鈕照常可啟用
  const z = claimApprove(app, '修手動', 'pw-fix4-pw-02', MZT_GF('pt'));
  post(sb, 'staffSetActive', { emp_no: z.emp, active: false }, tok);
  ok(post(sb, 'staffSetActive', { emp_no: z.emp, active: true }, tok).ok, 'FIX4 沒登記離職日的舊啟用照常');
})();

(() => {
  // ── 5 停用失敗進 alerts ──
  const app = fresh();
  const { sb, tok } = app;
  const w = claimApprove(app, '修停失敗', 'pw-fix5-pw-01', MZT_GF('pt'));
  giveMap(app, w.emp, 'mztgf', 'F5', 'home');
  post(sb, 'staffLeave', { emp_no: w.emp, last_day: dayT(-1) }, tok);
  setStaff(app, w.emp, 'user_id', 'u9999');   // users 列遺失
  const d = sb.clockDailyApply_(dayT(0));
  ok(d.data.disable_errors.length === 1 && d.data.disable_errors[0].code === 'user_missing', 'FIX5 （帳號列遺失：回報 disable_errors）', d);
  const al = post(sb, 'clockAlerts', {}, tok);
  ok(al.data.leave_overdue.join() === w.emp && al.data.counts.leave_overdue === 1, 'FIX5 ★停用失敗的人進 alerts.leave_overdue', al.data);
  ok(sheets_has(app, 'disable_failed'), 'FIX5 ★寫 staff_log（disable_failed）');
  ok(post(sb, 'clockAlerts', {}, claimApprove(app, '修店長五', 'mgr-fix5-pw-1', MZT_GF('sm')).token).data.leave_overdue.join() === w.emp, 'FIX5 店長看得到自己單位的');
  function sheets_has(a, ev) { return a.sheets.staff_log._rows().some((r) => r[2] === ev); }
})();

(() => {
  // ── 6 lease 過期連續三次進紅燈 ──
  const app = fresh();
  const { sb, tok } = app;
  const mgr = claimApprove(app, '修店長六', 'mgr-fix6-pw-1', MZT_GF('sm'));
  const c = post(sb, 'staffCreateByUnit', { name: '修掛單', title: 'pt', hire_date: dayT(0), phone: '0911000226' }, mgr.token);
  const jr = () => jobs(app).find((j) => j.job_id === c.data.job_id);
  sb.clockOutboxClaim_(nowT(1));
  for (let i = 1; i <= 3; i++) sb.clockOutboxClaim_(nowT(1 + i * 6));
  ok(jr().tries === 3 && jr().state === 'running' && jr().last_error === 'lease_expired', 'FIX6 連續三次 lease 過期：tries=3', jr());
  ok(post(sb, 'clockAlerts', {}, tok).data.outbox_failed.some((x) => x.job_id === c.data.job_id), 'FIX6 ★進 alerts（running 且 tries≥3）');
  ok(post(sb, 'clockOutboxRetry', { job_id: c.data.job_id }, tok).ok && jr().state === 'pending' && jr().tries === 0, 'FIX6 卡住的單可手動重試');
})();

(() => {
  // ── 7 DZY 在職但主店打卡已停 ──
  const app = fresh();
  const { sb, tok } = app;
  const w = claimApprove(app, '修主店停', 'pw-fix7-pw-01', MZT_GF('pt'));
  const v = claimApprove(app, '修支援停', 'pw-fix7-pw-02', MZT_GF('pt'));
  giveMap(app, w.emp, 'mztgf', 'F7', 'home'); giveMap(app, v.emp, 'mztgf', 'F8', 'home'); giveMap(app, v.emp, 'mztjs', 'F9', 'support');
  sb.clockRosterApply_('mztgf', [rosterRow('F7', '修主店停', { active: false }), rosterRow('F8', '修支援停')], undefined, nowT(0));
  sb.clockRosterApply_('mztjs', [rosterRow('F9', '修支援停', { active: false })], undefined, nowT(0));
  const al = post(sb, 'clockAlerts', {}, tok);
  ok(al.data.home_stopped.length === 1 && al.data.home_stopped[0].emp_no === w.emp && al.data.counts.home_stopped === 1, 'FIX7 ★在職者主店打卡被停 → alerts.home_stopped（支援店停不算）', al.data.home_stopped);
  post(sb, 'staffLeave', { emp_no: w.emp, last_day: dayT(3) }, tok);
  ok(post(sb, 'clockAlerts', {}, tok).data.home_stopped.length === 0, 'FIX7 已登記離職的人不算異常');
})();

(() => {
  // ── 10 打卡編號大小寫以名冊為準 ──
  const app = fresh();
  const { sb, tok } = app;
  const mgr = claimApprove(app, '修店長十', 'mgr-fix10-pw-1', MZT_GF('sm'));
  const c = post(sb, 'staffCreateByUnit', { name: '修小寫', title: 'pt', hire_date: dayT(0), phone: '0911000227' }, mgr.token);
  sb.clockOutboxClaim_(nowT(1));
  sb.clockOutboxDone_(c.data.job_id, { ok: true, emp_id: 'e12x' }, nowT(2));
  ok(mapOf(app, c.data.emp_no)[0].emp_id === 'e12x', 'FIX10 ★平台不改打卡編號大小寫');
  post(sb, 'staffLeave', { emp_no: c.data.emp_no, last_day: dayT(-1) }, tok);
  sb.clockDailyApply_(dayT(0));
  const cl = sb.clockOutboxClaim_(nowT(3));
  ok(cl.data.jobs.length === 1 && cl.data.jobs[0].emp_id === 'e12x', 'FIX10 deactivate 單送給同步員的編號與名冊原字串一致', cl);
  const up = giveMap, other = claimApprove(app, '修大寫', 'pw-fix10-pw-02', MZT_GF('pt'));
  up(app, other.emp, 'mztgf', 'E12X', 'home');
  ok(maps(app).filter((m) => m.emp_id.toLowerCase() === 'e12x').length === 2, 'FIX10 大小寫不同視為不同編號（與打卡端比對一致）');
})();

(() => {
  // ── 11 調店開單例外要留痕 ──
  const app = fresh();
  const { sb, tok } = app;
  const t = claimApprove(app, '修調店', 'pw-fix11-pw-01', MZT_GF('pt'));
  giveMap(app, t.emp, 'mztgf', 'T11', 'home');
  const ti = app.sheets.staff._data.findIndex((r) => r[0] === t.emp);
  const head = app.sheets.staff._data[0];
  ['p_brand', 'p_unit', 'p_title'].forEach((h, i) => { app.sheets.staff._data[ti][head.indexOf(h)] = ['mzt', 'mzt-js', 'pt'][i]; });
  const orig = sb.clkEnqueue_;
  sb.clkEnqueue_ = () => { throw new Error('模擬寫單失敗'); };
  const cf = post(sb, 'staffConfirm', { emp_no: t.emp }, tok);
  sb.clkEnqueue_ = orig;
  ok(cf.ok && staffOf(app, t.emp).unit === 'mzt-js', 'FIX11 確認照常成功');
  ok(app.sheets.staff_log._rows().some((r) => r[1] === t.emp && r[2] === 'transfer_add_failed'), 'FIX11 ★開單失敗寫 staff_log（transfer_add_failed）');
  const al = post(sb, 'clockAlerts', {}, tok);
  ok(al.data.transfer_failed.join() === t.emp && al.data.counts.transfer_failed === 1, 'FIX11 ★alerts.transfer_failed 看得到', al.data);
})();

(() => {
  // ── 14 送給打卡端的姓名不帶前導單引號（舊資料：姓名以符號開頭、待辦單格子有 authSafeCell_ 的單引號）──
  const app = fresh();
  const { sb } = app;
  const mgr = claimApprove(app, '修店長十四', 'mgr-fix14-pw-1', MZT_GF('sm'));
  const c = post(sb, 'staffCreateByUnit', { name: '修加註', title: 'pt', hire_date: dayT(0), phone: '0911000228' }, mgr.token);
  setStaff(app, c.data.emp_no, 'name', '-B修加註');                         // 舊資料（F2 之前建的）
  const idx = app.sheets.clock_outbox._data.findIndex((r) => r[0] === c.data.job_id);
  setCell(app, 'clock_outbox', idx, 'name', "'-B修加註");
  const cl = sb.clockOutboxClaim_(nowT(1));
  ok(cl.data.jobs[0].name === '-B修加註', 'FIX14 ★claim 給同步員的姓名是原字串，不帶單引號', cl.data.jobs[0]);
})();

// ============================================================
// 上線前關（Fable＋GPT 互盲）平台端修正：F2 F4 F1 G2 G4 G5 G6 G7 G8 G12 F3 F5 F6 F10
// ============================================================
(() => {
  // ── F2＝G14 姓名開頭 = + - @ ──
  const app = fresh();
  const { sb, tok } = app;
  const mgr = claimApprove(app, '前店長二', 'mgr-pre2-pw-01', MZT_GF('sm'));
  const body = (n) => ({ name: n, title: 'pt', hire_date: dayT(0), phone: '0911000300' });
  ['=SUM(1)', '+886', '-B前加註', '@home'].forEach((n) => {
    const r = post(sb, 'staffCreateByUnit', body(n), mgr.token);
    ok(r.ok === false && r.code === 'bad_input' && r.error.indexOf('= + - @') !== -1, 'F2 ★新增姓名開頭「' + n[0] + '」被擋', r);
  });
  ok(post(sb, 'staffCreateByUnit', body('前加註-B'), mgr.token).ok, 'F2 符號放在後面可以');
  const x = claimApprove(app, '前改名', 'pw-pre2-pw-02', MZT_GF('pt'));
  ok(post(sb, 'staffRename', { emp_no: x.emp, name: '=改名' }, tok).code === 'bad_input', 'F2 ★改名開頭符號被擋');
  app.props.CLOCK_MAP_STATE = JSON.stringify({ candidates: [{ key: 'gf:BAD1', name: '@候選', entries: [{ store_code: 'gf', emp_id: 'BAD1' }] }], needs_hq: [], excluded: [] });
  ok(post(sb, 'clockCandidateCreate', { candidate_key: 'gf:BAD1', unit: 'mala-gf', title: 'pt' }, tok).code === 'bad_input', 'F2 ★候選新人姓名開頭符號被擋');
})();

(() => {
  // ── F4＝G11 每日同步的 src 新列要過 7A 同一套把關，不過 → 異常＋補償停用單 ──
  const app = fresh();
  const { sb, tok } = app;
  const mk = (n) => { const p = claimApprove(app, n, 'pw-' + n + '-0001', MZT_GF('pt')); giveMap(app, p.emp, 'mztgf', 'H' + n.length + p.emp, 'home'); return { emp: p.emp, src: 'H' + n.length + p.emp }; };
  const ok1 = mk('前通過'), leave = mk('前離職日'), gone = mk('前已停用'), stopped = mk('前來源停'), removed = mk('前被移除過');
  post(sb, 'staffLeave', { emp_no: leave.emp, last_day: dayT(5) }, tok);
  setStaff(app, gone.emp, 'status', 'disabled');
  setMap(app, 'mztgf', stopped.src, 'roster_active', 'FALSE');
  giveMap(app, removed.emp, 'mztjs', 'OLDR', 'support', { state: 'rejected', source: 'auto_support' });
  const row = (eid, who) => rosterRow(eid, '店端' + eid, { src_store: 'mztgf', src_emp_id: who.src });
  const r = sb.clockRosterApply_('mztjs', [row('N1', ok1), row('N2', leave), row('N3', gone), row('N4', stopped), row('N5', removed)], undefined, nowT(0));
  ok(r.ok && r.data.created === 1 && r.data.compensated === 4 && r.data.unmapped === 4, 'F4 ★1 條通過、4 條不過（離職日／已停用／來源停用／被移除過）', r);
  ok(maps(app).filter((m) => m.store_code === 'mztjs' && m.state === 'confirmed' && m.source === 'auto_support').map((m) => m.emp_id).join() === 'N1', 'F4 只有通過把關的建 auto_support／confirmed');
  const comp = jobs(app).filter((j) => JSON.parse(j.expect_json).comp);
  ok(comp.length === 4 && comp.every((j) => j.kind === 'deactivate' && j.store_code === 'mztjs' && j.state === 'pending') && comp.map((j) => j.emp_id).sort().join() === 'N2,N3,N4,N5', 'F4 ★不過的 4 條各發一張補償停用單', comp);
  ok(post(sb, 'clockAlerts', {}, tok).data.outbox_failed.filter((x) => x.comp).length === 4, 'F4 補償單進首頁紅燈（alerts.outbox_failed，comp:true）');
  const again = sb.clockRosterApply_('mztjs', [row('N1', ok1), row('N2', leave), row('N3', gone), row('N4', stopped), row('N5', removed)], undefined, nowT(1));
  ok(again.data.compensated === 0 && jobs(app).filter((j) => JSON.parse(j.expect_json).comp).length === 4, 'F4 跑兩次不重複發補償單');
  const cl = sb.clockOutboxClaim_(nowT(2));
  ok(cl.data.jobs.length === 4 && cl.data.jobs.every((j) => j.comp === true && j.kind === 'deactivate'), 'F4 補償單照送（不因同仁已離職／停用而被取消）', cl);
  sb.clockOutboxDone_(comp[0].job_id, { ok: true }, nowT(3));
  ok(post(sb, 'clockAlerts', {}, tok).data.outbox_failed.filter((x) => x.comp).length === 3, 'F4 做完後紅燈減一');
  // 補償單送前：這個打卡編號被人合法對照 → 取消
  const app2 = fresh();
  const a2 = claimApprove(app2, '前補償甲', 'pw-comp-pw-0001', MZT_GF('pt'));
  const cp = app2.sb.clockCompensate_('mztjs', 'Z9', 'record_failed', a2.emp, nowT(0));
  ok(cp.ok && cp.data.job_id && cp.data.existing === false, 'F1 ★clockCompensate_ 開補償停用單', cp);
  ok(app2.sb.clockCompensate_('mztjs', 'Z9', 'record_failed', a2.emp, nowT(0)).data.existing === true && jobs(app2).length === 1, 'F1 同一個編號不重複開單');
  ok(post(app2.sb, 'clockAlerts', {}, app2.tok).data.outbox_failed.find((x) => x.comp).reason === 'record_failed', 'F1 ★補償單進紅燈（含原因）');
  ok(app2.sb.clockCompensate_('nope', 'Z9', 'x').code === 'bad_input' && app2.sb.clockCompensate_('mztjs', '壞 編號', 'x').code === 'bad_input', 'F1 店代碼、編號格式不對被拒');
  giveMap(app2, a2.emp, 'mztjs', 'Z9', 'support');
  const cl2 = app2.sb.clockOutboxClaim_(nowT(1));
  ok(cl2.data.cancelled.length === 1 && cl2.data.jobs.length === 0, 'F1 補償單送前該編號已有生效對照 → 取消（不誤停合法帳號）');
  ok(app2.sb.clockCompensate_('mztjs', 'Z9', 'x').code === 'conflict', 'F1 該編號已有生效對照時不開補償單');
})();

(() => {
  // ── F1＝G3 已試著送過的 add 單不取消 ──
  const app = fresh();
  const { sb, tok } = app;
  const mgr = claimApprove(app, '前店長一', 'mgr-pre1-pw-01', MZT_GF('sm'));
  const c = post(sb, 'staffCreateByUnit', { name: '前送過', title: 'pt', hire_date: dayT(0), phone: '0911000301' }, mgr.token);
  sb.clockOutboxClaim_(nowT(1));
  sb.clockOutboxDone_(c.data.job_id, { ok: false, error: 'timeout' }, nowT(2));     // 送過一次（逾時：打卡端可能已建）
  post(sb, 'staffSetActive', { emp_no: c.data.emp_no, active: false }, tok);          // 排隊期間被停用
  const cl = sb.clockOutboxClaim_(nowT(10));
  ok(cl.data.jobs.length === 1 && cl.data.jobs[0].job_id === c.data.job_id && cl.data.cancelled.length === 0, 'F1 ★tries>0 的 add 單不取消，照送（origin_op 冪等）', cl);
  sb.clockOutboxDone_(c.data.job_id, { ok: true, emp_id: 'PS1' }, nowT(11));
  ok(mapOf(app, c.data.emp_no)[0].emp_id === 'PS1', 'F1 送成功後照常寫對照（之後由停用單／對帳處理）');
  ok(jobs(app).some((j) => j.kind === 'deactivate' && j.emp_no === c.data.emp_no), 'F1 且該人已停用 → 有對應的停用單（G8），不會留下沒人管的在職帳號');
  // running 過期（可能已送達）也不取消
  const c2 = post(sb, 'staffCreateByUnit', { name: '前掛住', title: 'pt', hire_date: dayT(0), phone: '0911000302' }, mgr.token);
  sb.clockOutboxClaim_(nowT(20));
  setStaff(app, c2.data.emp_no, 'status', 'disabled');
  const cl2 = sb.clockOutboxClaim_(nowT(30));
  ok(cl2.data.jobs.some((j) => j.job_id === c2.data.job_id) && !cl2.data.cancelled.includes(c2.data.job_id), 'F1 running 過期重撿的 add 單同樣不取消');
})();

(() => {
  // ── G2 送出中改綁 ──
  const app = fresh();
  const { sb, tok } = app;
  const a = claimApprove(app, '前綁甲', 'pw-g2-pw-0001', MZT_GF('pt'));
  const b = claimApprove(app, '前綁乙', 'pw-g2-pw-0002', MZT_GF('pt'));
  giveMap(app, a.emp, 'mztgf', 'G2A', 'home');
  post(sb, 'staffLeave', { emp_no: a.emp, last_day: dayT(-1) }, tok);
  sb.clockDailyApply_(dayT(0));
  sb.clockOutboxClaim_(nowT(1));            // 停用單送出中（running）
  const rb = post(sb, 'clockMapDecide', { store_code: 'mztgf', emp_id: 'G2A', decision: 'confirm', emp_no: b.emp }, tok);
  ok(rb.ok === false && rb.code === 'job_open' && maps(app).find((m) => m.emp_id === 'G2A').emp_no === a.emp, 'G2 ★有送出中的單時禁止改綁給別人', rb);
  ok(post(sb, 'clockMapDecide', { store_code: 'mztgf', emp_id: 'G2A', decision: 'reject' }, tok).code === 'job_open', 'G2 送出中也不能退回');
  // 回填時比對：對照已被改（直接改表模擬別條路徑）→ 不蓋新對照
  setMap(app, 'mztgf', 'G2A', 'emp_no', b.emp);
  const dj = jobs(app).find((j) => j.kind === 'deactivate' && j.emp_no === a.emp);
  sb.clockOutboxDone_(dj.job_id, { ok: true }, nowT(2));
  ok(maps(app).find((m) => m.emp_id === 'G2A').roster_active === 'TRUE' && app.sheets.staff_log._rows().some((r) => r[2] === 'outbox_done_stale'), 'G2 ★Done 前比對 expect：對照已改給別人 → 不標停用、記 outbox_done_stale', maps(app).find((m) => m.emp_id === 'G2A'));
  ok(post(sb, 'clockMapDecide', { store_code: 'mztgf', emp_id: 'G2A', decision: 'confirm', emp_no: a.emp }, tok).ok, 'G2 單結束後可以改綁');
})();

(() => {
  // ── G4 查證：每日對帳／名冊同步不會依姓名自動 confirmed ──
  const app = fresh();
  const { sb, tok } = app;
  const a = claimApprove(app, '前同名人', 'pw-g4-pw-0001', MZT_GF('pt'));
  giveMap(app, a.emp, 'mztgf', 'G4A', 'home');
  sb.clockRosterApply_('mztjs', [rosterRow('G4B', '前同名人'), rosterRow('G4C', '前同名人', { src_store: '', src_emp_id: '' })], undefined, nowT(0));
  sb.clockRosterApply_('gf', [rosterRow('G4D', '前同名人')], undefined, nowT(0));
  sb.clockDailyApply_(dayT(0));
  ok(maps(app).length === 1 && maps(app)[0].emp_id === 'G4A', 'G4 ★同名但沒有 src_* 的新列：每日同步與對帳都不建任何對照（只列「打卡上有、沒對照」）');
  ok(post(sb, 'clockAlerts', {}, tok).data.unmapped.length === 3, 'G4 三筆同名新列都進異常清單');
})();

(() => {
  // ── G5 名字比對排除已停用／已過離職日 ──
  const app = fresh();
  const { sb, tok } = app;
  const live = claimApprove(app, '前在職人', 'pw-g5-pw-0001', MZT_GF('pt'));
  const old = claimApprove(app, '前在職人X', 'pw-g5-pw-0002', MZT_GF('pt'));
  setStaff(app, old.emp, 'name', '前在職人'); setStaff(app, old.emp, 'status', 'disabled');
  const solo = claimApprove(app, '前只剩舊人', 'pw-g5-pw-0003', MZT_GF('pt'));
  setStaff(app, solo.emp, 'status', 'disabled');
  const lastPast = claimApprove(app, '前過日人', 'pw-g5-pw-0004', MZT_GF('pt'));
  post(sb, 'staffLeave', { emp_no: lastPast.emp, last_day: dayT(-2) }, tok);
  const r = sb.clockMapBuildApply_({ mztgf: [rosterRow('B1', '前在職人'), rosterRow('B2', '前只剩舊人'), rosterRow('B3', '前過日人')] }, nowT(0));
  ok(mapOf(app, live.emp).length === 1 && mapOf(app, old.emp).length === 0, 'G5 ★同名時只對到在職的那位，已停用的舊人不當候選', maps(app));
  const st = JSON.parse(app.props.CLOCK_MAP_STATE);
  ok(st.needs_hq.filter((n) => n.kind === 'disabled_match').map((n) => n.name).sort().join() === '前只剩舊人,前過日人' && st.candidates.length === 0 && maps(app).length === 1, 'G5 ★只對得到已離職的人 → 交總部（disabled_match），不建 suggested、也不當新人建 DZY', st);
})();

(() => {
  // ── G6 帳號列遺失不擋店端停用單 ──
  const app = fresh();
  const { sb, tok } = app;
  const w = claimApprove(app, '前帳遺失', 'pw-g6-pw-0001', MZT_GF('pt'));
  giveMap(app, w.emp, 'mztgf', 'G6A', 'home'); giveMap(app, w.emp, 'mztjs', 'G6B', 'support');
  post(sb, 'staffLeave', { emp_no: w.emp, last_day: dayT(-1) }, tok);
  setStaff(app, w.emp, 'user_id', 'u9999');
  const d = sb.clockDailyApply_(dayT(0));
  ok(d.data.jobs.length === 2 && staffOf(app, w.emp).status === 'disabled', 'G6 ★帳號列遺失：staff 仍標停用、每個對照各一張店端停用單照發', d);
  ok(sb.clockOutboxClaim_(nowT(1)).data.jobs.length === 2, 'G6 停用單通過送前重驗、可被撿走');
  ok(post(sb, 'clockAlerts', {}, tok).data.leave_overdue.join() === w.emp, 'G6 同時進首頁異常（帳號沒停乾淨）');
})();

(() => {
  // ── G7 舊 staffEdit 改單位 ／ G8 舊 staffSetActive(false) ──
  const app = fresh();
  const { sb, tok } = app;
  const a = claimApprove(app, '前改單位', 'pw-g7-pw-0001', MZT_GF('pt'));
  giveMap(app, a.emp, 'mztgf', 'G7A', 'home');
  const r = post(sb, 'staffEdit', { emp_no: a.emp, brand: 'mzt', unit: 'mzt-js', dept: '', title: 'pt' }, tok);
  const aj = jobs(app).filter((j) => j.kind === 'add' && j.emp_no === a.emp);
  ok(r.ok && aj.length === 1 && aj[0].store_code === 'mztjs' && JSON.parse(aj[0].expect_json).demote_old === true, 'G7 ★有對照的人用舊 staffEdit 改單位 → 同樣走調店流程（開新店 add 單、舊主店之後降支援）', aj);
  const n = claimApprove(app, '前無對照', 'pw-g7-pw-0002', MZT_GF('pt'));
  const before = jobs(app).length;
  post(sb, 'staffEdit', { emp_no: n.emp, brand: 'mzt', unit: 'mzt-js', dept: '', title: 'pt' }, tok);
  ok(jobs(app).length === before, 'G7 沒對照的人改單位不開單');
  // G8
  const b = claimApprove(app, '前舊停用', 'pw-g8-pw-0001', MZT_GF('pt'));
  giveMap(app, b.emp, 'mztgf', 'G8A', 'home'); giveMap(app, b.emp, 'mztjs', 'G8B', 'support'); giveMap(app, b.emp, 'gf', 'G8C', 'support', { state: 'suggested' });
  ok(post(sb, 'staffSetActive', { emp_no: b.emp, active: false }, tok).ok, 'G8 （舊停用按鈕）');
  const dj = jobs(app).filter((j) => j.kind === 'deactivate' && j.emp_no === b.emp);
  ok(dj.length === 2 && dj.map((j) => j.store_code).sort().join() === 'mztgf,mztjs', 'G8 ★同時對每個 confirmed 對照發停用單（suggested 不發），不必等隔日對帳', dj);
  ok(sb.clockDailyApply_(dayT(0)).data.reconcile_jobs.length === 0 && jobs(app).filter((j) => j.emp_no === b.emp && j.kind === 'deactivate').length === 2, 'G8 隔日對帳不重複發單');
  ok(sb.clockOutboxClaim_(nowT(1)).data.jobs.filter((j) => j.emp_no === b.emp).length === 2, 'G8 停用單通過送前重驗');
})();

(() => {
  // ── G12 異常 ──
  const app = fresh();
  const { sb, tok } = app;
  const a = claimApprove(app, '前被拒在職', 'pw-g12-pw-0001', MZT_GF('pt'));
  const b = claimApprove(app, '前被拒手動', 'pw-g12-pw-0002', MZT_GF('pt'));
  const c = claimApprove(app, '前離職只建議', 'pw-g12-pw-0003', MZT_GF('pt'));
  giveMap(app, a.emp, 'mztjs', 'RA1', 'support', { state: 'rejected', source: 'auto_support', roster_active: 'TRUE' });
  giveMap(app, b.emp, 'mztjs', 'RB1', 'support', { state: 'rejected', source: 'name_match', roster_active: 'TRUE' });
  giveMap(app, c.emp, 'mztgf', 'RC1', 'home', { state: 'suggested', source: 'name_match', roster_active: 'TRUE' });
  setStaff(app, c.emp, 'status', 'disabled');
  const d = sb.clockDailyApply_(dayT(0));
  const jj = jobs(app).filter((j) => j.kind === 'deactivate');
  ok(d.data.rejected_jobs.length === 1 && jj.length === 1 && jj[0].emp_no === a.emp && jj[0].emp_id === 'RA1', 'G12 ★rejected 的首次支援對照、打卡帳號又在職、人也在職 → 發停用單（店長按「不對」轉總部的 rejected 不自動停）', jj);
  const al = post(sb, 'clockAlerts', {}, tok).data;
  ok(al.unmapped.filter((x) => x.reason === 'rejected').map((x) => x.emp_id).sort().join() === 'RA1,RB1' && al.counts.rejected_active === 2, 'G12 ★rejected 但打卡在職 → 進異常（併入 unmapped，reason=rejected）', al.unmapped);
  ok(al.left_but_active.filter((x) => x.suggested).length === 1 && al.left_but_active[0].emp_id === 'RC1' && al.counts.left_suggested === 1, 'G12 ★離職者只有 suggested 對照、打卡仍在職 → 進異常（併入 left_but_active，suggested=true）', al.left_but_active);
  ok(sb.clockDailyApply_(dayT(0)).data.rejected_jobs.length === 0, 'G12 跑兩次不重複發單');
  const cl = sb.clockOutboxClaim_(nowT(1));
  ok(cl.data.jobs.some((j) => j.emp_id === 'RA1') && cl.data.cancelled.length === 0, 'G12 停用單通過送前重驗（expect.state=rejected）');
  sb.clockOutboxDone_(jj[0].job_id, { ok: true }, nowT(2));
  ok(maps(app).find((m) => m.emp_id === 'RA1').roster_active === 'FALSE' && maps(app).find((m) => m.emp_id === 'RA1').state === 'rejected', 'G12 做完 roster_active FALSE、仍是 rejected');
})();

(() => {
  // ── F3 來源店名冊已停用 ──
  const app = fresh();
  const { sb } = app;
  const a = claimApprove(app, '前來源停', 'pw-f3-pw-0001', MZT_GF('pt'));
  giveMap(app, a.emp, 'mztgf', 'F3A', 'home');
  const chk = () => sb.clockAutoSupportCheck_({ store_code: 'mztjs', src_store: 'mztgf', src_emp_id: 'F3A' });
  ok(chk().data.allowed === true, 'F3 對照組：來源在職可以');
  setMap(app, 'mztgf', 'F3A', 'roster_active', 'FALSE');
  const r = chk();
  ok(r.data.allowed === false && r.data.reason === 'source_stopped', 'F3 ★來源店名冊已停用 → 拒（source_stopped）', r);
})();

(() => {
  // ── F5 空名冊 ──
  const app = fresh();
  const { sb } = app;
  const a = claimApprove(app, '前空名冊', 'pw-f5-pw-0001', MZT_GF('pt'));
  giveMap(app, a.emp, 'mztgf', 'F5A', 'home');
  const r = sb.clockRosterApply_('mztgf', [], undefined, nowT(0));
  ok(r.ok === false && r.code === 'empty_roster' && maps(app)[0].roster_active === 'TRUE', 'F5 ★已有 confirmed 對照的店收到空名冊 → 失敗、不套用（對照不會被全標停用）', r);
  ok(sb.clockRosterApply_('mztjs', [], undefined, nowT(0)).ok === true, 'F5 沒有對照的店空名冊照常');
  ok(sb.clockRosterApply_('mztgf', [rosterRow('F5A', '前空名冊')], undefined, nowT(1)).ok, 'F5 有資料就正常套用');
})();

(() => {
  // ── F6 svc_add 回 active:false ──
  const app = fresh();
  const { sb, tok } = app;
  const mgr = claimApprove(app, '前店長六', 'mgr-f6-pw-001', MZT_GF('sm'));
  const c = post(sb, 'staffCreateByUnit', { name: '前冪等停用', title: 'pt', hire_date: dayT(0), phone: '0911000303' }, mgr.token);
  sb.clockOutboxClaim_(nowT(1));
  sb.clockOutboxDone_(c.data.job_id, { ok: true, emp_id: 'F6A', active: false }, nowT(2));
  ok(mapOf(app, c.data.emp_no)[0].roster_active === 'FALSE', 'F6 ★回應帶 active:false → 照實寫 roster_active=FALSE');
  ok(post(sb, 'clockAlerts', {}, tok).data.home_stopped.some((x) => x.emp_id === 'F6A'), 'F6 且進異常（在職者主店打卡已停）');
  const c3 = post(sb, 'staffCreateByUnit', { name: '前既有列', title: 'pt', hire_date: dayT(0), phone: '0911000305' }, mgr.token);
  giveMap(app, c3.data.emp_no, 'mztgf', 'F6C', 'home', { state: 'suggested', source: 'name_match' });
  sb.clockOutboxClaim_(nowT(1));
  sb.clockOutboxDone_(c3.data.job_id, { ok: true, emp_id: 'F6C', active: false }, nowT(2));
  ok(mapOf(app, c3.data.emp_no).find((m) => m.emp_id === 'F6C').roster_active === 'FALSE', 'F6 同鍵已有 suggested 列時也照實寫');
  const c2 = post(sb, 'staffCreateByUnit', { name: '前正常建', title: 'pt', hire_date: dayT(0), phone: '0911000304' }, mgr.token);
  sb.clockOutboxClaim_(nowT(1));
  sb.clockOutboxDone_(c2.data.job_id, { ok: true, emp_id: 'F6B' }, nowT(2));
  ok(mapOf(app, c2.data.emp_no)[0].roster_active === 'TRUE', 'F6 沒帶 active 照舊 TRUE');
})();

(() => {
  // ── F10 支援店連結只給總部 ──
  const app = fresh();
  const { sb, tok } = app;
  const mgr = claimApprove(app, '前店長十', 'mgr-f10-pw-01', MZT_GF('sm'));
  const x = claimApprove(app, '前支援人', 'pw-f10-pw-0001', MZT_GF('pt'));
  giveMap(app, x.emp, 'mztgf', 'F10A', 'home'); giveMap(app, x.emp, 'mztjs', 'F10B', 'support');
  const r = post(sb, 'clockLink', { emp_no: x.emp, store_code: 'mztjs' }, mgr.token);
  ok(r.ok === false && r.code === 'no_perm', 'F10 ★店長不能取同仁「支援店」的連結', r);
  ok(post(sb, 'clockLink', { emp_no: x.emp }, mgr.token).ok && post(sb, 'clockLink', { emp_no: x.emp, store_code: 'mztgf' }, mgr.token).ok, 'F10 主店連結店長照常');
  ok(post(sb, 'clockLink', { emp_no: x.emp, store_code: 'mztjs' }, tok).ok, 'F10 總部可以取支援店連結');
})();

(() => {
  // ── Fable 驗證補強：lease 過期不擋、補償單（無對照列）也擋、staffImport／staffEdit 姓名 ──
  const app = fresh();
  const { sb, tok } = app;
  const a = claimApprove(app, '驗綁甲', 'pw-v1-pw-0001', MZT_GF('pt'));
  const b = claimApprove(app, '驗綁乙', 'pw-v1-pw-0002', MZT_GF('pt'));
  giveMap(app, a.emp, 'mztgf', 'V1A', 'home');
  post(sb, 'staffLeave', { emp_no: a.emp, last_day: dayT(-1) }, tok);
  sb.clockDailyApply_(dayT(0));
  const dj0 = jobs(app).findIndex((j) => j.kind === 'deactivate' && j.emp_no === a.emp);
  setCell(app, 'clock_outbox', dj0 + 1, 'state', 'running'); setCell(app, 'clock_outbox', dj0 + 1, 'lease_until', nowT(-15));   // 同步員撿走後當掉：lease 早就過期，單永遠停在 running
  const dj = jobs(app).find((j) => j.kind === 'deactivate' && j.emp_no === a.emp);
  ok(dj.state === 'running', 'V1 （單卡在 running，lease 已過期）');
  const rb = post(sb, 'clockMapDecide', { store_code: 'mztgf', emp_id: 'V1A', decision: 'confirm', emp_no: b.emp }, tok);
  ok(rb.ok === true, 'V1 ★lease 過期的 running 單不擋改綁（視同 pending，送前重驗會處理）', rb);
  const dj2 = jobs(app).find((j) => j.job_id === dj.job_id);
  ok(post(sb, 'clockOutboxCancel', { job_id: dj.job_id }, tok).ok && jobs(app).find((j) => j.job_id === dj.job_id).state === 'cancelled', 'V1 ★lease 過期的 running 單總部可以取消', dj2);
  // 補償單（沒有對照列）running 中：confirm／建立候選都擋
  sb.clockCompensate_('mztjs', 'V4Z', 'record_failed', '', nowT(0));
  sb.clockOutboxClaim_(nowT(1));
  const c1 = post(sb, 'clockMapDecide', { store_code: 'mztjs', emp_id: 'V4Z', decision: 'confirm', emp_no: b.emp }, tok);
  ok(c1.ok === false && c1.code === 'job_open' && !maps(app).some((m) => m.emp_id === 'V4Z'), 'V4 ★沒有對照列、有送出中的補償單：總部 confirm 被擋', c1);
  app.props.CLOCK_MAP_STATE = JSON.stringify({ candidates: [{ key: 'mztjs:V4Z', name: '驗候選', entries: [{ store_code: 'mztjs', emp_id: 'V4Z' }] }], needs_hq: [], excluded: [] });
  ok(post(sb, 'clockCandidateCreate', { candidate_key: 'mztjs:V4Z', unit: 'mzt-js', title: 'pt' }, tok).code === 'job_open', 'V4 ★補償單送出中，建立候選新人（新建 confirmed）被擋');
  // 姓名（第一期入口）
  ['=cmd', '+1', '-B', '@x'].forEach((n) => {
    ok(post(sb, 'staffImport', { names: [n] }, tok).ok === false, 'V5 ★staffImport 擋開頭「' + n[0] + '」');
  });
  ok(post(sb, 'staffAdd', { name: '-加註' }, tok).ok === false, 'V5 ★staffAdd 擋開頭符號');
  ok(post(sb, 'staffImport', { names: ['驗加註-B', '長'.repeat(25)] }, tok).ok, 'V5 符號放後面、21～30 字的第一期匯入照舊可以');
  ok(post(sb, 'staffEdit', { emp_no: b.emp, name: '@改' }, tok).ok === false, 'V5 ★staffEdit 改名擋開頭符號');
  const long = '改'.repeat(21);
  const e1 = post(sb, 'staffEdit', { emp_no: b.emp, name: long }, tok);
  ok(e1.ok === false && e1.error.indexOf('20') !== -1, 'V5 ★會進打卡（單位有打卡／有對照）的人 staffEdit 改名限 20 字', e1);
  const imp = sheetsNameEmp(app, '長'.repeat(25));
  ok(post(sb, 'staffEdit', { emp_no: imp, name: long }, tok).ok, 'V5 沒單位、沒對照的人（第一期匯入）改名仍可到 30 字');
  function sheetsNameEmp(ap, n) { return ap.sheets.staff._rows().find((r) => r[2] === n)[0]; }
})();

(() => {
  // ── G9 actual_active ／ G6 svcDirectory 完整性 ──
  const app = fresh();
  const { sb, tok, props } = app;
  const a = claimApprove(app, '二關甲', 'pw-r2-pw-0001', MZT_GF('pt'));
  const b = claimApprove(app, '二關乙', 'pw-r2-pw-0002', MZT_GF('pt'));
  giveMap(app, a.emp, 'mztgf', 'R2A', 'home');
  setStaff(app, a.emp, 'status', 'disabled');
  sb.clockDailyApply_(dayT(0));
  sb.clockOutboxClaim_(nowT(1));
  const j = jobs(app).find((x) => x.kind === 'deactivate' && x.emp_no === a.emp);
  const r = sb.clockOutboxDone_(j.job_id, { ok: true, actual_active: true }, nowT(2));
  const jj = jobs(app).find((x) => x.job_id === j.job_id);
  ok(r.data.state === 'failed' && jj.state === 'failed' && jj.last_error.indexOf('conflict') === 0, 'G9 ★停用單回報店端實際仍在職（actual_active:true）→ failed（conflict），不算成功', jj);
  ok(maps(app).find((m) => m.emp_id === 'R2A').roster_active === 'TRUE', 'G9 對照 roster_active 照實寫（TRUE），沒被標成已停用');
  ok(post(sb, 'clockAlerts', {}, tok).data.outbox_failed.some((x) => x.job_id === j.job_id && x.state === 'failed'), 'G9 進 alerts');
  // 一致的 actual_active 照常成功；reactivate 反向同理
  ok(post(sb, 'clockOutboxRetry', { job_id: j.job_id }, tok).ok, 'G9 （重試）');
  sb.clockOutboxClaim_(nowT(1));
  const okR = sb.clockOutboxDone_(j.job_id, { ok: true, actual_active: false }, nowT(2));
  ok(okR.data.state === 'done' && maps(app).find((m) => m.emp_id === 'R2A').roster_active === 'FALSE', 'G9 actual_active 與目標一致 → 成功');
  giveMap(app, b.emp, 'mztgf', 'R2B', 'home', { roster_active: 'FALSE' });
  post(sb, 'staffLeave', { emp_no: b.emp, last_day: dayT(-1) }, tok); sb.clockDailyApply_(dayT(0)); post(sb, 'staffReinstate', { emp_no: b.emp, stores: ['mztgf'] }, tok);
  sb.clockOutboxClaim_(nowT(1));
  const rj = jobs(app).find((x) => x.kind === 'reactivate' && x.emp_no === b.emp);
  sb.clockOutboxDone_(rj.job_id, { ok: false, error: 'conflict', actual_active: false }, nowT(2));
  ok(jobs(app).find((x) => x.job_id === rj.job_id).state === 'failed' && maps(app).find((m) => m.emp_id === 'R2B').roster_active === 'FALSE', 'G9 reactivate 回 error=conflict＋actual_active:false → failed、照實寫');
  // G6 svcDirectory
  props.BULLETIN_SVC_KEY = 'fake-bulletin-key-0002';
  const dir = post(sb, 'svcDirectory', { svc_key: 'fake-bulletin-key-0002' });
  const n = app.sheets.staff._rows().length - 1;
  ok(dir.ok && dir.total === n && dir.data.length === n && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(dir.generated_at), 'G6 ★svcDirectory 帶 total（＝全部 staff 筆數）與 generated_at', [dir.total, n]);
  ok(dir.data.some((p) => p.emp_no === a.emp && p.active === false) && dir.data.find((p) => p.emp_no === b.emp).clocks.length >= 0 && dir.data.every((p) => Array.isArray(p.clocks)), 'G6 ★停用者、沒有 confirmed 對照的人也都回（帶 active）；clocks 只放 confirmed');
  const c = claimApprove(app, '二關丙', 'pw-r2-pw-0003', MZT_GF('pt'));
  const dir2 = post(sb, 'svcDirectory', { svc_key: 'fake-bulletin-key-0002' });
  ok(dir2.total === n + 1 && dir2.data.find((p) => p.emp_no === c.emp).clocks.length === 0, 'G6 無對照的新人也在名單內、total 隨之增加');
})();

(() => {
  // ── 總部三單位共用 hq 打卡（Eason 2026-10-14）──
  const app = fresh();
  const { sb, sheets, tok } = app;
  const body = (o) => Object.assign({ title: 'hs', hire_date: dayT(0), phone: '0911000400' }, o);
  const r1 = post(sb, 'staffCreateByUnit', body({ name: '總部墨', unit: 'mzt-hq', title: 'ofs' }), tok);
  const r2 = post(sb, 'staffCreateByUnit', body({ name: '總部辛', unit: 'mala-hq', title: 'ofs', phone: '0911000401' }), tok);
  ok(r1.ok && r1.data.store_code === 'hq' && r1.data.job_id && r2.ok && r2.data.store_code === 'hq' && r2.data.job_id, 'HQ ★墨竹亭總部、小辛辣總部的新人都會開 hq 的 add 單', [r1, r2]);
  ok(jobs(app).filter((j) => j.store_code === 'hq' && j.kind === 'add').length === 2, 'HQ add 單的店都是 hq');
  const r3 = post(sb, 'staffCreateByUnit', body({ name: '總部鼎', unit: 'dzy-hq', dept: 'it', phone: '0911000402' }), tok);
  ok(r3.ok && r3.data.store_code === 'hq', 'HQ 鼎兆元總部照舊');
  // 建對照：三單位的人主店＝hq
  const e1 = r1.data.emp_no, e2 = r2.data.emp_no;
  const b = sb.clockMapBuildApply_({ hq: [rosterRow('H1', '總部墨'), rosterRow('H2', '總部辛')] }, nowT(0));
  ok(maps(app).find((m) => m.emp_no === e1).role === 'home' && maps(app).find((m) => m.emp_no === e2).role === 'home' && b.ok, 'HQ ★建對照：mzt-hq、mala-hq 的人主店＝hq', maps(app));
  // 候選新人：hq 對到多個單位 → 沒指定單位被擋
  app.props.CLOCK_MAP_STATE = JSON.stringify({ candidates: [{ key: 'hq:H9', name: '總部候選', entries: [{ store_code: 'hq', emp_id: 'H9' }] }, { key: 'mztjs:J9', name: '金山候選', entries: [{ store_code: 'mztjs', emp_id: 'J9' }] }], needs_hq: [], excluded: [] });
  const noUnit = post(sb, 'clockCandidateCreate', { candidate_key: 'hq:H9', title: 'hs' }, tok);
  ok(noUnit.ok === false && noUnit.code === 'bad_input' && noUnit.error.indexOf('指定單位') !== -1, 'HQ ★hq 候選新人沒指定單位被擋', noUnit);
  const withUnit = post(sb, 'clockCandidateCreate', { candidate_key: 'hq:H9', unit: 'mzt-hq', title: 'ofs' }, tok);
  ok(withUnit.ok && staffOf(app, withUnit.data.emp_no).unit === 'mzt-hq' && mapOf(app, withUnit.data.emp_no)[0].role === 'home', 'HQ 指定單位後可建立，主店＝hq', withUnit);
  const js = post(sb, 'clockCandidateCreate', { candidate_key: 'mztjs:J9', title: 'pt' }, tok);
  ok(js.ok && staffOf(app, js.data.emp_no).unit === 'mzt-js', 'HQ 只對一個單位的店仍自動帶單位');
  // 舊分頁升級：hq 列只有 dzy-hq → 補三個；自訂值不動
  const old = fresh();
  old.sheets.clock_stores._data.find((r) => r[0] === 'hq')[2] = 'dzy-hq';
  old.sb.setupStaff();
  ok(old.sheets.clock_stores._rows().find((r) => r[0] === 'hq')[2] === 'dzy-hq,mzt-hq,mala-hq,yiwu-hq', 'HQ ★舊分頁 hq 列等於舊預設 dzy-hq → 升級成四個單位');
  old.sb.setupStaff();
  ok(old.sheets.clock_stores._rows().find((r) => r[0] === 'hq')[2] === 'dzy-hq,mzt-hq,mala-hq,yiwu-hq', 'HQ 升級可重跑');
  const custom = fresh();
  custom.sheets.clock_stores._data.find((r) => r[0] === 'hq')[2] = 'dzy-hq,mzt-hq';
  custom.sb.setupStaff();
  ok(custom.sheets.clock_stores._rows().find((r) => r[0] === 'hq')[2] === 'dzy-hq,mzt-hq', 'HQ 總部自訂過的值不動');
  const blank = fresh();
  blank.sheets.clock_stores._data.find((r) => r[0] === 'hq')[2] = '';
  blank.sb.setupStaff();
  ok(blank.sheets.clock_stores._rows().find((r) => r[0] === 'hq')[2] === '', 'HQ 清空的值不動');
  // 同一單位不得在兩家店
  const dup = fresh();
  dup.sheets.clock_stores._data.find((r) => r[0] === 'cf')[2] = 'ck,mala-hq';
  let msg = '';
  try { dup.sb.setupStaff(); } catch (e) { msg = e.message; }
  ok(msg.indexOf('mala-hq') !== -1 && msg.indexOf('hq') !== -1 && msg.indexOf('cf') !== -1, 'HQ ★同一單位出現在兩家店 → setup 報錯', msg);
  const mgr = claimApprove(dup, '衝突店長', 'mgr-dup-pw-001', MZT_GF('sm'));
  const rr = post(dup.sb, 'staffCreateByUnit', { name: '衝突新人', title: 'pt', hire_date: dayT(0), phone: '0911000403' }, mgr.token);
  ok(rr.ok === false && rr.code === 'setup_failed' && rr.error.indexOf('mala-hq') !== -1, 'HQ 衝突時 action 也回 setup_failed、不寫資料', rr);
  // 單位→店只比對「包含」，不是前綴
  ok(sb.clkStoreOfUnit_('dzy-hq').store_code === 'hq' && sb.clkStoreOfUnit_('hq') === null && sb.clkStoreOfUnit_('mala') === null, 'HQ 單位→店用完整單位代碼比對');
})();

(() => {
  // ── 主店判斷：未認領者（單位空）依打卡資料推斷；DZY 單位優先 ──
  const app = fresh();
  const { sb, sheets, tok } = app;
  post(sb, 'staffImport', { names: ['主單店', '主多店', '主同分', '主單位優先', '主不動甲'] }, tok);
  const E = (n) => sheets.staff._rows().find((r) => r[2] === n)[0];
  post(sb, 'staffEdit', { emp_no: E('主單位優先'), brand: 'mzt', unit: 'mzt-gf', dept: '', title: 'pt' }, tok);
  const R = (eid, n, punch) => rosterRow(eid, n, { last_punch: punch });
  sb.clockMapBuildApply_({
    mztgf: [R('A1', '主單店', '2026-10-01'), R('A2', '主多店', '2026-10-01'), R('A3', '主同分', '2026-10-05'), R('A4', '主單位優先', '2026-09-01')],
    mztjs: [R('B2', '主多店', '2026-10-10'), R('B3', '主同分', '2026-10-05'), R('B4', '主單位優先', '2026-10-12')]
  }, nowT(0));
  const roleOf = (n) => mapOf(app, E(n)).map((m) => m.store_code + ':' + m.role).sort().join();
  ok(roleOf('主單店') === 'mztgf:home', 'ROLE ★未認領、只在一家名冊在職 → 主店＝那家', roleOf('主單店'));
  ok(roleOf('主多店') === 'mztgf:support,mztjs:home', 'ROLE ★未認領、多家 → 最近打卡者為主店（金山 10/10 比光復 10/01 近）', roleOf('主多店'));
  ok(roleOf('主同分') === 'mztgf:home,mztjs:support', 'ROLE 同日打卡 → store_code 字母序最前（mztgf）', roleOf('主同分'));
  ok(roleOf('主單位優先') === 'mztgf:home,mztjs:support', 'ROLE ★DZY 單位有值 → 以單位為準，不被較近的打卡資料覆蓋', roleOf('主單位優先'));
  ok(mapOf(app, E('主多店')).every((m) => m.state === 'suggested'), 'ROLE 推斷只動 role，state 仍是 suggested');

  // 每日重算：打卡資料變了 → 單位空的人 role 跟著變（suggested／confirmed 都可），不改 state、不發單
  setMap(app, 'mztgf', 'A2', 'state', 'confirmed');
  sb.clockRosterApply_('mztgf', [R('A1', '主單店', '2026-10-01'), R('A2', '主多店', '2026-10-14'), R('A3', '主同分', '2026-10-05'), R('A4', '主單位優先', '2026-09-01')], undefined, nowT(0));
  const jobsBefore = jobs(app).length;
  const stateBefore = maps(app).map((m) => m.state).join();
  const dd = sb.clockDailyApply_(dayT(0));
  ok(roleOf('主多店') === 'mztgf:home,mztjs:support' && dd.data.role_changes.indexOf(E('主多店')) !== -1, 'ROLE ★每日同步重算：光復打卡變最近 → home 換到光復（confirmed 那筆也可改 role）', roleOf('主多店'));
  ok(maps(app).map((m) => m.state).join() === stateBefore && jobs(app).length === jobsBefore, 'ROLE ★每日重算不改任何 state、不發任何打卡單');
  ok(app.sheets.staff_log._rows().some((r) => r[1] === E('主多店') && r[2] === 'role_recalc'), 'ROLE 重算寫 staff_log（role_recalc）');
  // DZY 單位有值且已有 confirmed home：不被打卡資料覆蓋
  setMap(app, 'mztgf', 'A4', 'state', 'confirmed');
  sb.clockRosterApply_('mztjs', [R('B2', '主多店', '2026-10-10'), R('B3', '主同分', '2026-10-05'), R('B4', '主單位優先', '2026-10-20')], undefined, nowT(0));
  sb.clockDailyApply_(dayT(0));
  ok(roleOf('主單位優先') === 'mztgf:home,mztjs:support', 'ROLE ★單位有值的人每日重算也不動（home 以單位為準）');
  // 重跑 build 對既有列也更新 role
  setMap(app, 'mztjs', 'B3', 'role', 'home'); setMap(app, 'mztgf', 'A3', 'role', 'support'); setMap(app, 'mztgf', 'A3', 'last_punch', '2026-10-08');
  const rb = sb.clockMapBuildApply_({ mztgf: [R('A3', '主同分', '2026-10-05')], mztjs: [R('B3', '主同分', '2026-10-05')] }, nowT(1));
  ok(roleOf('主同分') === 'mztgf:home,mztjs:support' && rb.data.role_changes >= 1, 'ROLE ★重跑「建立打卡對照」：已存在的列也用新規則更新 role', roleOf('主同分'));

  // 單位有值、已有 confirmed home（例如總部手動指定在別家）：每日重算不覆蓋
  const app4 = fresh();
  const p4 = claimApprove(app4, '主手動指定', 'pw-role-pw-0001', MZT_GF('pt'));
  giveMap(app4, p4.emp, 'mztjs', 'M1', 'home'); giveMap(app4, p4.emp, 'mztgf', 'M2', 'support');
  app4.sb.clockDailyApply_(dayT(0));
  ok(mapOf(app4, p4.emp).map((m) => m.store_code + ':' + m.role).sort().join() === 'mztgf:support,mztjs:home', 'ROLE ★單位有值且已有 confirmed home：每日重算不覆蓋既有主店');
  // decide 預設 role：未認領者用推斷
  const app2 = fresh();
  post(app2.sb, 'staffImport', { names: ['決定未認領'] }, app2.tok);
  const e2 = app2.sheets.staff._rows().find((r) => r[2] === '決定未認領')[0];
  giveMap(app2, e2, 'mztgf', 'D1', 'support', { state: 'suggested', source: 'name_match', last_punch: '2026-10-01' });
  giveMap(app2, e2, 'mztjs', 'D2', 'support', { state: 'suggested', source: 'name_match', last_punch: '2026-10-09' });
  setMap(app2, 'mztgf', 'D1', 'role', ''); 
  post(app2.sb, 'clockMapDecide', { store_code: 'mztjs', emp_id: 'D2', decision: 'confirm' }, app2.tok);
  const d1 = post(app2.sb, 'clockMapDecide', { store_code: 'mztgf', emp_id: 'D1', decision: 'confirm' }, app2.tok);
  ok(d1.ok && d1.data.role === 'support', 'ROLE decide 預設 role：已有生效主店時不搶（support），不報 home_exists', d1);
  // 單位空的人沒有任何 confirmed home 時：預設推斷
  const app3 = fresh();
  post(app3.sb, 'staffImport', { names: ['決定單家'] }, app3.tok);
  const e3 = app3.sheets.staff._rows().find((r) => r[2] === '決定單家')[0];
  giveMap(app3, e3, 'mztjs', 'S1', 'support', { state: 'suggested', source: 'name_match' });
  setMap(app3, 'mztjs', 'S1', 'role', '');
  ok(post(app3.sb, 'clockMapDecide', { store_code: 'mztjs', emp_id: 'S1', decision: 'confirm' }, app3.tok).data.role === 'home', 'ROLE decide 預設 role：未認領、只在一家 → home');
})();

(() => {
  // ── 認領後單位從空變有值 ──
  const app = fresh();
  const { sb, sheets, tok } = app;
  post(sb, 'staffImport', { names: ['認領換主甲', '認領無對照乙'] }, tok);
  const E = (n) => sheets.staff._rows().find((r) => r[2] === n)[0];
  const a = E('認領換主甲'), b = E('認領無對照乙');
  giveMap(app, a, 'mztgf', 'C1', 'home'); giveMap(app, a, 'mztjs', 'C2', 'support');
  giveMap(app, b, 'mztgf', 'C3', 'home');
  const head = sheets.staff._data[0];
  const setP = (emp, unit) => { const i = sheets.staff._data.findIndex((r) => r[0] === emp); [['p_brand', 'mzt'], ['p_unit', unit], ['p_title', 'pt']].forEach(([h, v]) => { sheets.staff._data[i][head.indexOf(h)] = v; }); sheets.staff._data[i][head.indexOf('status')] = 'pending'; };
  const jobsBefore = jobs(app).length;
  setP(a, 'mzt-js');
  ok(post(sb, 'staffConfirm', { emp_no: a }, tok).ok, 'CLAIM （認領確認，單位空→金山）');
  ok(mapOf(app, a).map((m) => m.store_code + ':' + m.role).sort().join() === 'mztgf:support,mztjs:home', 'CLAIM ★新單位的店已有對照 → 那筆改 home、原 home 改 support', mapOf(app, a));
  ok(jobs(app).length === jobsBefore && mapOf(app, a).every((m) => m.state === 'confirmed') && post(sb, 'clockAlerts', {}, tok).data.transfer_ask.length === 0, 'CLAIM ★不發單、不改 state、不算調店（沒有 transfer_ask）');
  setP(b, 'mzt-js');
  post(sb, 'staffConfirm', { emp_no: b }, tok);
  ok(jobs(app).length === jobsBefore && mapOf(app, b)[0].role === 'home', 'CLAIM 新單位的店沒有對照 → 不開 add 單、不動既有對照');
  ok(post(sb, 'clockAlerts', {}, tok).data.no_home_map.indexOf(b) !== -1, 'CLAIM 沒對照的人列入 no_home_map 讓總部處理');
})();

(() => {
  // ── 店長可見範圍：看「對照列的店」，單位空的未認領者也看得到 ──
  const app = fresh();
  const { sb, sheets, tok } = app;
  const mgrGF = claimApprove(app, '見店長光', 'mgr-vis-pw-001', MZT_GF('sm'));
  const mgrJS = claimApprove(app, '見店長金', 'mgr-vis-pw-002', MZT_JS('sm'));
  post(sb, 'staffImport', { names: ['見未認領'] }, tok);
  const u = sheets.staff._rows().find((r) => r[2] === '見未認領')[0];
  giveMap(app, u, 'mztgf', 'V1', 'home', { state: 'suggested', source: 'name_match' });
  giveMap(app, u, 'mztjs', 'V2', 'support', { state: 'suggested', source: 'name_match' });
  const ids = (t) => post(sb, 'clockMapList', {}, t).data.suggested.map((m) => m.emp_id).sort().join();
  ok(ids(mgrGF.token) === 'V1' && ids(mgrJS.token) === 'V2', 'VIS ★單位空的未認領者：各店店長只看到自己店那家的對照', [ids(mgrGF.token), ids(mgrJS.token)]);
  ok(post(sb, 'clockMapList', {}, mgrGF.token).data.suggested[0].unit === '', 'VIS 單位欄位為空（前端顯示未認領）');
  ok(post(sb, 'clockMapDecide', { store_code: 'mztjs', emp_id: 'V2', decision: 'confirm' }, mgrGF.token).code === 'no_perm', 'VIS ★別店店長不能決定這家的對照');
  ok(post(sb, 'clockMapDecide', { store_code: 'mztjs', emp_id: 'V2', decision: 'reject' }, mgrGF.token).code === 'no_perm', 'VIS 別店店長也不能退回');
  ok(post(sb, 'clockAlerts', {}, mgrGF.token).data.pending_confirm.count === 1 && post(sb, 'clockAlerts', {}, mgrJS.token).data.pending_confirm.items[0].emp_id === 'V2', 'VIS 待確認數 alerts 同樣以店為準');
  const ul = post(sb, 'staffUnitList', {}, mgrJS.token).data.people;
  const row = ul.find((p) => p.emp_no === u);
  ok(row && row.unit_empty === true && row.unit === '', 'VIS ★staffUnitList：單位空、在本店有對照的未認領者看得到（unit_empty）');
  const ulGF = post(sb, 'staffUnitList', {}, mgrGF.token).data.people;
  ok(ulGF.some((p) => p.emp_no === u), 'VIS 光復店長也看得到（他在光復也有對照）');
  const other = claimApprove(app, '見他店店長', 'mgr-vis-pw-003', { brand: 'mzt', unit: 'mzt-lzl', title: 'sm' });
  ok(!post(sb, 'staffUnitList', {}, other.token).data.people.some((p) => p.emp_no === u) && ids(other.token) === '', 'VIS ★第三家店的店長看不到');
  ok(post(sb, 'clockMapDecide', { store_code: 'mztjs', emp_id: 'V2', decision: 'confirm' }, mgrJS.token).ok, 'VIS 金山店長可以確認自己店的');
})();

(() => {
  // ── 總部指定主店（釘選）clockSetHome ──
  const app = fresh();
  const { sb, sheets, tok, props } = app;
  const mgr = claimApprove(app, '釘店長', 'mgr-pin-pw-001', MZT_GF('sm'));
  post(sb, 'staffImport', { names: ['釘人甲', '釘人乙', '釘單位人'] }, tok);
  const E = (n) => sheets.staff._rows().find((r) => r[2] === n)[0];
  const a = E('釘人甲'), b = E('釘人乙'), u = E('釘單位人');
  giveMap(app, a, 'mztgf', 'P1', 'home', { last_punch: '2026-10-10' });
  giveMap(app, a, 'hq', 'P2', 'support', { last_punch: '2026-09-01' });
  giveMap(app, a, 'mztjs', 'P3', 'support', { last_punch: '2026-10-01' });
  giveMap(app, a, 'cf', 'P4', 'support', { state: 'suggested', source: 'name_match' });
  const roles = (emp) => mapOf(app, emp).map((m) => m.store_code + ':' + m.role + ':' + m.state).sort().join();
  ok(post(sb, 'clockSetHome', { emp_no: a, store_code: 'hq' }, mgr.token).code === 'no_perm', 'PIN ★非總部（店長）被拒');
  ok(post(sb, 'clockSetHome', { emp_no: a, store_code: 'cf' }, tok).code === 'bad_input', 'PIN ★該店只有 suggested、沒有 confirmed 對照 → bad_input');
  ok(post(sb, 'clockSetHome', { emp_no: a, store_code: 'mztlzl' }, tok).code === 'bad_input' && post(sb, 'clockSetHome', { emp_no: a, store_code: 'nope' }, tok).code === 'bad_input', 'PIN 完全沒對照的店、不認得的店 → bad_input');
  ok(post(sb, 'clockSetHome', { emp_no: 'DZY999', store_code: 'hq' }, tok).code === 'not_found', 'PIN 找不到同仁');
  const jobsBefore = jobs(app).length;
  const r = post(sb, 'clockSetHome', { emp_no: a, store_code: 'hq' }, tok);
  ok(r.ok && r.data.pinned === true && JSON.parse(props.CLOCK_HOME_PIN)[a] === 'hq', 'PIN 釘選寫進 Script Property CLOCK_HOME_PIN', r);
  ok(roles(a) === 'cf:support:suggested,hq:home:confirmed,mztgf:support:confirmed,mztjs:support:confirmed', 'PIN ★立刻對調：hq 對照 home、其他 confirmed 改 support，suggested 不動、state 不變', roles(a));
  ok(jobs(app).length === jobsBefore, 'PIN ★不發任何打卡單');
  ok(sheets.staff_log._rows().some((x) => x[1] === a && x[2] === 'home_pin' && x[4] === 'hq'), 'PIN 寫 staff_log（home_pin）');
  // 每日重算不覆蓋（mztjs 打卡變成最近）
  setMap(app, 'mztjs', 'P3', 'last_punch', '2026-10-13');
  sb.clockDailyApply_(dayT(0));
  ok(roles(a).indexOf('hq:home:confirmed') !== -1 && roles(a).indexOf('mztjs:support') !== -1, 'PIN ★每日重算不被較近的打卡資料覆蓋', roles(a));
  // 對照：沒釘選的人會跟著打卡走
  giveMap(app, b, 'mztgf', 'Q1', 'home', { last_punch: '2026-10-01' }); giveMap(app, b, 'mztjs', 'Q2', 'support', { last_punch: '2026-10-13' });
  sb.clockDailyApply_(dayT(0));
  ok(mapOf(app, b).find((m) => m.store_code === 'mztjs').role === 'home', 'PIN 對照組：沒釘選的人每日重算跟著最近打卡');
  // clockMapList 帶 pinned
  const lst = post(sb, 'clockMapList', {}, tok).data.confirmed;
  ok(lst.find((x) => x.emp_id === 'P2').pinned === true && lst.find((x) => x.emp_id === 'P1').pinned === false, 'PIN ★clockMapList 每列帶 pinned 布林');
  // 釘選的對照被停用 → 失效
  setMap(app, 'hq', 'P2', 'roster_active', 'FALSE');
  sb.clockDailyApply_(dayT(0));
  ok(mapOf(app, a).find((m) => m.store_code === 'mztjs').role === 'home' && mapOf(app, a).find((m) => m.store_code === 'hq').role === 'support', 'PIN ★釘選的對照被停用 → 釘選失效，回到打卡推斷', roles(a));
  setMap(app, 'hq', 'P2', 'roster_active', 'TRUE');
  // 清除釘選
  const c = post(sb, 'clockSetHome', { emp_no: a, store_code: 'hq' }, tok);
  ok(c.ok && roles(a).indexOf('hq:home') !== -1, 'PIN （重新釘選）');
  const clr = post(sb, 'clockSetHome', { emp_no: a, store_code: '' }, tok);
  ok(clr.ok && clr.data.pinned === false && !('' + app.props.CLOCK_HOME_PIN).includes(a) && mapOf(app, a).find((m) => m.store_code === 'mztjs').role === 'home', 'PIN ★清除釘選後回到打卡推斷（mztjs 最近打卡）', roles(a));
  ok(post(sb, 'clockSetHome', { emp_no: a, store_code: '' }, mgr.token).code === 'no_perm', 'PIN 清除也只限總部');
  // DZY 單位有值時單位優先
  post(sb, 'staffEdit', { emp_no: u, brand: 'mzt', unit: 'mzt-gf', dept: '', title: 'pt' }, tok);
  giveMap(app, u, 'mztgf', 'U1', 'support', { state: 'suggested', source: 'name_match', last_punch: '2026-09-01' });
  giveMap(app, u, 'hq', 'U2', 'support', { state: 'confirmed', last_punch: '2026-10-13' });
  app.props.CLOCK_HOME_PIN = JSON.stringify(Object.assign(JSON.parse(app.props.CLOCK_HOME_PIN || '{}'), { [u]: 'hq' }));
  const h = sb.clkHomeStoreFor_(sb.clkStaffByEmp_(u), sb.clkMaps_());
  ok(h.store === 'mztgf' && h.by === 'unit', 'PIN ★DZY 單位有值 → 單位優先，釘選不生效', h);
  const h2 = sb.clkHomeStoreFor_(sb.clkStaffByEmp_(a), sb.clkMaps_());
  ok(h2.by === 'infer', 'PIN 優先順序：沒釘選也沒單位 → 推斷', h2);
  // Code.gs：寫入類 action 上鎖
  const mut = /MUTATING_ACTIONS = \{([\s\S]*?)\};/.exec(SRC.find(([f]) => f === 'Code.gs')[1])[1];
  ok(mut.indexOf('clockSetHome: 1') !== -1, 'PIN clockSetHome 上全域寫入鎖');
})();

(() => {
  // ── 第 4 段：總部在主店補建打卡帳號 clockAddHome（no_home_map 異常列）──
  const app = fresh();
  const { sb, sheets, tok } = app;
  const mgr = claimApprove(app, '補建店長', 'mgr-addh-pw-01', MZT_GF('sm'));
  post(sb, 'staffImport', { names: ['補建總部甲', '補建有對照乙', '補建無單位丙', '補建停用丁', '補建離職戊', '補建美村己'] }, tok);
  const E = (n) => sheets.staff._rows().find((r) => r[2] === n)[0];
  const a = E('補建總部甲'), b = E('補建有對照乙'), c = E('補建無單位丙'), dd = E('補建停用丁'), ee = E('補建離職戊'), ff = E('補建美村己');
  const setUnit = (emp, o) => { const r = post(sb, 'staffEdit', Object.assign({ emp_no: emp, dept: '' }, o), tok); if (!r.ok) throw new Error('staffEdit ' + r.error); };
  setUnit(a, { brand: 'mzt', unit: 'mzt-hq', title: 'ofs' });
  setUnit(b, { brand: 'mzt', unit: 'mzt-gf', title: 'pt' });
  setUnit(dd, { brand: 'mzt', unit: 'mzt-gf', title: 'pt' });
  setUnit(ee, { brand: 'mzt', unit: 'mzt-gf', title: 'pt' });
  setUnit(ff, { brand: 'yiwu', unit: 'yiwu-wx', title: 'pt' });
  ok(staffOf(app, a).unit === 'mzt-hq', 'ADDH （前置：甲單位＝墨竹亭總部）', staffOf(app, a));
  giveMap(app, a, 'mztgf', 'H1', 'home', { last_punch: '' });     // 只在別店有一個沒打過卡的帳號
  giveMap(app, b, 'mztgf', 'H2', 'support');                       // 主店已有 confirmed（只是 role 不對）
  post(sb, 'staffSetActive', { emp_no: dd, active: false }, tok);
  setStaff(app, ee, 'last_day', dayT(-2));
  const nh = post(sb, 'clockAlerts', {}, tok).data.no_home_map;
  ok(nh.indexOf(a) !== -1, 'ADDH 甲在 no_home_map（總部打卡沒帳號、只有別店對照）', nh);
  const row = (emp, t) => post(sb, 'staffList', {}, t || tok).data.staff.find((p) => p.emp_no === emp);
  ok(row(a).no_home === true && row(c).no_home === false && row(dd).no_home === false, 'ADDH ★staffList 每列帶 no_home，與 no_home_map 同一套判斷', [row(a).no_home, row(c).no_home]);
  ok(post(sb, 'staffUnitList', { unit: 'mzt-hq' }, tok).data.people.find((p) => p.emp_no === a).no_home === true, 'ADDH staffUnitList 也帶 no_home');

  // 2026-11-04 免打卡：總監以上（hm/odir/rdd/ceo/gm/chair）不列；個人例外打卡店（STORE_NOT_SUPPORT_EX）的 confirmed 對照算主店
  post(sb, 'staffImport', { names: ['免打卡總監庚', '免打卡執行長辛', '例外央廚壬', '例外沒對照癸'] }, tok);
  const g = E('免打卡總監庚'), h = E('免打卡執行長辛'), x = E('例外央廚壬'), y = E('例外沒對照癸');
  setUnit(g, { brand: 'mzt', unit: 'mzt-hq', title: 'odir' });
  setUnit(h, { brand: 'dzy', unit: 'dzy-hq', dept: 'mgmt', title: 'ceo' });
  setUnit(x, { brand: 'dzy', unit: 'dzy-hq', dept: 'fin', title: 'hs' });
  setUnit(y, { brand: 'dzy', unit: 'dzy-hq', dept: 'fin', title: 'hs' });
  giveMap(app, x, 'cf', 'X1', 'support');
  giveMap(app, y, 'cf', 'Y1', 'support');
  sb.STORE_NOT_SUPPORT_EX = { [x]: ['cf'] };
  const nh2 = post(sb, 'clockAlerts', {}, tok).data.no_home_map;
  ok(nh2.indexOf(g) === -1 && nh2.indexOf(h) === -1, 'NOCLK ★總監、執行長沒有打卡對照也不列', nh2);
  ok(nh2.indexOf(a) !== -1, 'NOCLK 一般辦公室同仁照列', nh2);
  ok(nh2.indexOf(x) === -1, 'NOCLK ★個人例外：央廚已有 confirmed 對照＝算主店', nh2);
  ok(nh2.indexOf(y) !== -1, 'NOCLK 沒有例外的同樣情況照列（例外只對指定的人）', nh2);
  ok(row(g).no_home === false && row(x).no_home === false && row(y).no_home === true, 'NOCLK staffList no_home 同一套', [row(g).no_home, row(x).no_home, row(y).no_home]);
  delete sb.STORE_NOT_SUPPORT_EX;

  const jobsBefore = jobs(app).length;
  // 店長被擋
  const byMgr = post(sb, 'clockAddHome', { emp_no: b }, mgr.token);
  ok(byMgr.ok === false && byMgr.code === 'no_perm' && jobs(app).length === jobsBefore, 'ADDH ★店長（即使是同單位）被擋 no_perm、不開單', byMgr);
  ok(post(sb, 'clockAddHome', { emp_no: a }, '').ok === false && jobs(app).length === jobsBefore, 'ADDH 沒登入被擋');
  // 各種不符合
  const r404 = post(sb, 'clockAddHome', { emp_no: 'DZY999' }, tok);
  ok(r404.code === 'not_found', 'ADDH 找不到同仁 → not_found', r404);
  const rB = post(sb, 'clockAddHome', { emp_no: b }, tok);
  ok(rB.ok === false && rB.code === 'dup_confirmed' && rB.error.indexOf('mztgf:H2') !== -1, 'ADDH ★主店已有 confirmed 對照 → dup_confirmed（訊息帶店與編號）', rB);
  const rC = post(sb, 'clockAddHome', { emp_no: c }, tok);
  ok(rC.ok === false && rC.code === 'no_unit' && /單位/.test(rC.error), 'ADDH ★沒有單位 → no_unit', rC);
  const rD = post(sb, 'clockAddHome', { emp_no: dd }, tok);
  ok(rD.ok === false && rD.code === 'already_disabled', 'ADDH ★已停用 → already_disabled', rD);
  const rE = post(sb, 'clockAddHome', { emp_no: ee }, tok);
  ok(rE.ok === false && rE.code === 'already_left' && /離職/.test(rE.error), 'ADDH ★離職日已過 → already_left', rE);
  const rF = post(sb, 'clockAddHome', { emp_no: ff }, tok);
  ok(rF.ok === false && rF.code === 'no_clock_store', 'ADDH 單位沒有對應打卡店（美村）→ no_clock_store', rF);
  ok(jobs(app).length === jobsBefore, 'ADDH 以上全部沒有寫任何待辦單');

  // 總部成功
  const r = post(sb, 'clockAddHome', { emp_no: a }, tok);
  ok(r.ok && r.data.emp_no === a && r.data.store_code === 'hq' && r.data.state === 'pending' && /^J\d{14}-[0-9a-f]{4}$/.test(r.data.job_id), 'ADDH ★總部成功：回 job_id、store hq、pending', r);
  const j = jobs(app).find((x) => x.job_id === r.data.job_id);
  const ex = JSON.parse(j.expect_json);
  ok(j.kind === 'add' && j.emp_no === a && j.store_code === 'hq' && j.name === '補建總部甲' && j.op_id === 'dzy:' + j.job_id && j.emp_id === '', 'ADDH ★add 單欄位照 staffCreateByUnit 寫法（kind add、主店、姓名、op_id）', j);
  ok(ex.emp_no === a && ex.store_code === 'hq' && ex.name === '補建總部甲' && ex.uid === 'u001' && ex.demote_old === true && ex.by !== '', 'ADDH expect 帶 emp_no／store／name／by／uid＋demote_old', ex);
  ok(sheets.staff_log._rows().some((x) => x[1] === a && x[2] === 'add_home' && String(x[4]).indexOf(j.job_id) !== -1), 'ADDH 寫 staff_log（add_home，含待辦單號）');
  ok(mapOf(app, a).length === 1 && mapOf(app, a)[0].role === 'home', 'ADDH 開單當下不動既有對照');
  ok(row(a).no_home === false && row(a).clock_job && row(a).clock_job.job_id === j.job_id, 'ADDH 開單後 no_home 轉 false、名單顯示建檔中（clock_job）');
  ok(post(sb, 'clockAlerts', {}, tok).data.no_home_map.indexOf(a) === -1, 'ADDH 開單後從 no_home_map 消失');
  // 已有未完成的 add 單 → 擋
  const again = post(sb, 'clockAddHome', { emp_no: a }, tok);
  ok(again.ok === false && again.code === 'job_open' && again.error.indexOf(j.job_id) !== -1 && jobs(app).length === jobsBefore + 1, 'ADDH ★同店已有未完成 add 單 → job_open、不重複開', again);
  // 同步員做完 → hq home confirmed；原 home（mztgf）改 support 並問總部
  sb.clockOutboxClaim_(nowT(1));
  const done = sb.clockOutboxDone_(j.job_id, { ok: true, emp_id: 'HQ77' }, nowT(2));
  ok(done.ok && done.data.state === 'done', 'ADDH 同步員回填成功', done);
  const ms = mapOf(app, a).map((m) => m.store_code + ':' + m.emp_id + ':' + m.role + ':' + m.state).sort().join();
  ok(ms === 'hq:HQ77:home:confirmed,mztgf:H1:support:confirmed', 'ADDH ★建好後 hq 為 home、舊主店改 support', ms);
  ok(post(sb, 'clockAlerts', {}, tok).data.transfer_ask.some((x) => x.emp_no === a && x.store_code === 'mztgf'), 'ADDH 舊主店進 transfer_ask 讓總部決定要不要停');
  const after = post(sb, 'clockAddHome', { emp_no: a }, tok);
  ok(after.code === 'dup_confirmed', 'ADDH 建好後再按 → dup_confirmed', after);
  // 註冊、上鎖
  ok(sb.CODE_ALLOWED_ACTIONS.indexOf('clockAddHome') !== -1, 'ADDH 分派白名單有 clockAddHome');
  const mut = /MUTATING_ACTIONS = \{([\s\S]*?)\};/.exec(SRC.find(([f]) => f === 'Code.gs')[1])[1];
  ok(mut.indexOf('clockAddHome: 1') !== -1, 'ADDH clockAddHome 上全域寫入鎖');
})();

// ── SSO：公告專區自動登入佈告欄（2026-10-16）───────────────────
(() => {
  const app = fresh();
  const { sb, tok, props, cache } = app;
  const st = claimApprove(app, '單登同仁甲', 'sso-pw-0001');
  const tk = (t, p) => post(sb, 'ssoTicket', p === undefined ? { aud: 'bulletin' } : p, t);
  const rd = (p) => post(sb, 'svcSsoRedeem', p);
  // 發券
  ok(tk('').ok === false, 'SSO 沒登入 → 不發券');
  ok(tk(st.token, { aud: 'evil' }).code === 'bad_aud' && tk(st.token, {}).code === 'bad_aud' && tk(st.token, { aud: 'hasOwnProperty' }).code === 'bad_aud', 'SSO ★aud 不是 bulletin → bad_aud（含原型鍵）');
  ok(tk(tok).code === 'no_emp', 'SSO ★系統帳號（admin）沒有同仁編號 → no_emp');
  const t1 = tk(st.token);
  ok(t1.ok && /^[0-9a-f]{64}$/.test(t1.data.ticket) && t1.data.expires_in === 60, 'SSO 同仁拿到 64 位十六進位券、60 秒', t1);
  ok(JSON.stringify(t1).indexOf(st.emp) === -1, 'SSO 發券回應不含同仁編號');
  ok(tk(st.token).data.ticket !== t1.data.ticket, 'SSO 每次的券都不同');
  // 兌換
  ok(rd({ ticket: t1.data.ticket, aud: 'bulletin' }).code === 'unauthorized', 'SSO ★沒設 BULLETIN_SVC_KEY → 兌換全拒');
  props.BULLETIN_SVC_KEY = 'fake-bulletin-key-0001';
  ok(rd({ svc_key: 'wrong', ticket: t1.data.ticket, aud: 'bulletin' }).code === 'unauthorized', 'SSO ★錯金鑰 → unauthorized');
  ok(cache.has('sso_tkt:' + t1.data.ticket), 'SSO 錯金鑰不會把券用掉');
  ok(rd({ svc_key: 'fake-bulletin-key-0001', ticket: t1.data.ticket, aud: 'other' }).code === 'ticket_invalid', 'SSO ★aud 不符 → ticket_invalid');
  ok(rd({ svc_key: 'fake-bulletin-key-0001', ticket: t1.data.ticket, aud: 'bulletin' }).code === 'ticket_invalid', 'SSO ★aud 不符那次已把券作廢');
  const t2 = tk(st.token).data.ticket;
  const r2 = rd({ svc_key: 'fake-bulletin-key-0001', ticket: t2, aud: 'bulletin' });
  ok(r2.ok && r2.data.emp_no === st.emp && Object.keys(r2.data).join() === 'emp_no', 'SSO ★兌換成功只回 emp_no', r2);
  ok(rd({ svc_key: 'fake-bulletin-key-0001', ticket: t2, aud: 'bulletin' }).code === 'ticket_invalid', 'SSO ★同一張券只能換一次');
  // 兌換要上鎖（2026-10-28 #5，比照 PurchaseSso）：拿不到鎖 → busy、券不動；拿得到鎖才取出並作廢
  {
    const t5 = tk(st.token).data.ticket;
    const realLock = sb.LockService;
    let tries = 0, releases = 0;
    sb.LockService = { getScriptLock: () => ({ tryLock: () => { tries++; return false; }, releaseLock() { releases++; } }) };
    const busy = rd({ svc_key: 'fake-bulletin-key-0001', ticket: t5, aud: 'bulletin' });
    ok(busy.code === 'busy' && tries === 1 && cache.has('sso_tkt:' + t5), 'SSO ★兌換拿不到鎖 → busy、券沒被用掉', busy);
    sb.LockService = { getScriptLock: () => ({ tryLock: () => { tries++; return true; }, releaseLock() { releases++; } }) };
    const got = rd({ svc_key: 'fake-bulletin-key-0001', ticket: t5, aud: 'bulletin' });
    ok(got.ok && tries === 2 && releases === 1 && !cache.has('sso_tkt:' + t5), 'SSO ★兌換在鎖內取出並作廢、用完放鎖', { got, tries, releases });
    sb.LockService = realLock;
  }
  ok(rd({ svc_key: 'fake-bulletin-key-0001', ticket: 'abc', aud: 'bulletin' }).code === 'ticket_invalid' && rd({ svc_key: 'fake-bulletin-key-0001', ticket: ['x'], aud: 'bulletin' }).code === 'ticket_invalid', 'SSO 券格式不對 → ticket_invalid');
  // 過期
  const t3 = tk(st.token).data.ticket;
  cache.get('sso_tkt:' + t3).exp = Date.now() - 1;
  ok(rd({ svc_key: 'fake-bulletin-key-0001', ticket: t3, aud: 'bulletin' }).code === 'ticket_invalid', 'SSO ★過期 → ticket_invalid');
  // 停用的人拿不到新券
  post(sb, 'staffSetActive', { emp_no: st.emp, active: false }, tok);
  ok(tk(st.token).ok === false, 'SSO ★停用後舊登入換不到券');
  ok(sb.CODE_ALLOWED_ACTIONS.indexOf('ssoTicket') !== -1 && sb.CODE_ALLOWED_ACTIONS.indexOf('svcSsoRedeem') !== -1, 'SSO 分派白名單有兩支');
})();

// ── 公告管理權限＋bulletin-admin 入場券（2026-10-17；2026-10-26 權限搬進「權限設定」，同仁名單不再勾選）────────────────
(() => {
  const app = fresh();
  const { sb, tok, props } = app;
  props.BULLETIN_SVC_KEY = 'fake-bulletin-key-0001';
  const st = claimApprove(app, '公告同仁乙', 'bul-pw-0001');
  const other = claimApprove(app, '公告同仁丙', 'bul-pw-0002');
  // 總監級（hm，不分部門）：預設規則 R028 給 platform.bulletin
  const dir = claimApprove(app, '公告總監庚', 'bul-pw-0006', { brand: 'dzy', unit: 'dzy-hq', dept: 'it', title: 'hm' });
  post(sb, 'permInit', {}, tok);
  props.PERMS_ON = '1';
  const tkA = (t) => post(sb, 'ssoTicket', { aud: 'bulletin-admin' }, t);
  const rd = (ticket, aud) => post(sb, 'svcSsoRedeem', { svc_key: 'fake-bulletin-key-0001', ticket, aud });
  const perms = (t) => post(sb, 'me', {}, t).data.perms;
  const listed = (emp) => post(sb, 'staffList', {}, tok).data.staff.find((p) => p.emp_no === emp);
  const MOVED = '公告管理已改到「權限設定」設定，請重新整理頁面';
  ok(sb.STF_MSG.BULLETIN_MOVED === MOVED, 'BUL 搬家提示文案固定');
  // (c) 沒有規則、沒有例外 → 沒有 platform.bulletin、換不到管理券
  ok(tkA(st.token).code === 'no_perm' && perms(st.token).indexOf('platform.bulletin') === -1, 'BUL 沒規則也沒例外 → 沒有 platform.bulletin、換不到管理券');
  // (b) 同仁名單不再有 bulletin_admin 欄位
  ok(!('bulletin_admin' in listed(st.emp)) && post(sb, 'staffList', {}, tok).data.staff.every((p) => !('bulletin_admin' in p)), 'BUL ★同仁名單物件沒有 bulletin_admin 鍵');
  // (a) 任何人帶 bulletin_admin（true／false／'yes'）→ 一律回搬家提示、什麼都不動
  const hr = claimApprove(app, '公告人資丁', 'bul-pw-0003');
  const ui = app.sheets.users._data.findIndex((r) => String(r[1]).toUpperCase() === hr.emp);
  setCell(app, 'users', ui, 'role', 'hr');
  const snap = () => JSON.stringify([rowsOf(app, 'staff'), rowsOf(app, 'staff_log'), rowsOf(app, 'perm_ex'), rowsOf(app, 'perm_audit'), props.BULLETIN_ADMINS || '']);
  const before = snap();
  [[true, tok, 'admin'], [false, tok, 'admin'], ['yes', tok, 'admin'], [true, hr.token, '人資'], [false, hr.token, '人資'], ['yes', hr.token, '人資'], [true, other.token, '一般同仁'], [true, st.token, '本人（自己）'], [false, st.token, '本人（自己）']].forEach(([v, t, who]) => {
    const r = post(sb, 'staffEdit', { emp_no: st.emp, bulletin_admin: v }, t);
    ok(r.ok === false && r.error === MOVED, 'BUL ★' + who + ' 帶 bulletin_admin=' + JSON.stringify(v) + ' → 搬家提示', r);
  });
  ok(post(sb, 'staffEdit', { emp_no: st.emp, bulletin_admin: true, phone: '0922333444' }, tok).error === MOVED && listed(st.emp).phone !== '0922333444', 'BUL ★跟其他欄位一起帶也整筆拒絕（電話沒被改）');
  ok(post(sb, 'staffEdit', { emp_no: 'DZY999', bulletin_admin: true }, tok).error === MOVED, 'BUL 不存在的編號也先回搬家提示（先於其他檢查）');
  ok(snap() === before, 'BUL ★被拒的請求不改名單、不寫紀錄、不動 perm_ex／BULLETIN_ADMINS');
  ok(tkA(st.token).code === 'no_perm', 'BUL 被拒後仍沒有管理權');
  // 一般欄位照常可改
  ok(post(sb, 'staffEdit', { emp_no: st.emp, phone: '0922333444' }, tok).ok, 'BUL 其他欄位（電話）照常可改');
  // (f) 舊的 Script Property BULLETIN_ADMINS 完全不再認
  props.BULLETIN_ADMINS = [st.emp, hr.emp, other.emp].join(',');
  ok(perms(st.token).indexOf('platform.bulletin') === -1 && tkA(st.token).code === 'no_perm', 'BUL ★BULLETIN_ADMINS 寫了工號也不給（舊制作廢，staff）');
  ok(perms(hr.token).indexOf('platform.bulletin') === -1 && tkA(hr.token).code === 'no_perm', 'BUL ★BULLETIN_ADMINS 寫了工號也不給（舊制作廢，人資角色）');
  ok(typeof sb.stfBulletinGate_ === 'undefined', 'BUL 舊的 stfBulletinGate_（讀 BULLETIN_ADMINS）已移除');
  ok(props.BULLETIN_ADMINS === [st.emp, hr.emp, other.emp].join(','), 'BUL 系統不再改寫 BULLETIN_ADMINS');
  delete props.BULLETIN_ADMINS;
  // (e) 總監級職稱：預設規則 R028 → 有 platform.bulletin、換得到管理券
  ok(perms(dir.token).indexOf('platform.bulletin') !== -1, 'BUL ★總監 hm（不分部門）靠預設規則有 platform.bulletin');
  ok(tkA(dir.token).ok, 'BUL 總監換得到管理券');
  // 降成一般職稱 → 立刻失去
  setStaff(app, dir.emp, 'title', 'hs');
  ok(perms(dir.token).indexOf('platform.bulletin') === -1 && tkA(dir.token).code === 'no_perm', 'BUL 總監改成同仁 → 立刻沒有 platform.bulletin');
  setStaff(app, dir.emp, 'title', 'hm');
  ok(perms(dir.token).indexOf('platform.bulletin') !== -1, 'BUL 改回總監又有');
  // (d) 個別例外：admin 給 st platform.bulletin → 同一個登入就有（每次請求重算）、換得到管理券
  const ex = post(sb, 'permExSave', { emp_no: st.emp, perm: 'platform.bulletin', mode: 'add', until: '', note: '公告管理' }, tok);
  ok(ex.ok && /^X\d+/.test(ex.data.ex_id), 'BUL admin 給個別例外 platform.bulletin', ex);
  ok(perms(st.token).indexOf('platform.bulletin') !== -1, 'BUL ★例外生效後同一個登入就有 platform.bulletin（每次請求重算）');
  ok(perms(other.token).indexOf('platform.bulletin') === -1, 'BUL 別人不受影響');
  const t1 = tkA(st.token);
  ok(t1.ok && /^[0-9a-f]{64}$/.test(t1.data.ticket), 'BUL 有權限 → 拿到管理券');
  ok(rd(t1.data.ticket, 'bulletin').code === 'ticket_invalid', 'BUL ★管理券不能當一般登入券用（aud 不符，且作廢）');
  const t2 = tkA(st.token).data.ticket, r2 = rd(t2, 'bulletin-admin');
  ok(r2.ok && r2.data.admin === true && r2.data.emp_no === st.emp && r2.data.name === '公告同仁乙', 'BUL ★兌換回 admin＋編號＋名字', r2);
  ok(rd(t2, 'bulletin-admin').code === 'ticket_invalid', 'BUL 管理券同樣只能換一次');
  const tb = post(sb, 'ssoTicket', { aud: 'bulletin' }, st.token).data.ticket;
  ok(rd(tb, 'bulletin-admin').code === 'ticket_invalid', 'BUL ★一般登入券不能拿去換管理權');
  // admin（'*'）沒有 DZY 編號也能管理
  const ta = tkA(tok).data.ticket, ra = rd(ta, 'bulletin-admin');
  ok(ra.ok && ra.data.emp_no === '' && ra.data.uid === 'u001' && ra.data.name === '系統管理者', 'BUL ★admin 換得到管理券（編號空、帶帳號 id 與名字）', ra);
  // 撤銷例外、停用都收回
  ok(post(sb, 'permExRevoke', { ex_id: ex.data.ex_id }, tok).ok && perms(st.token).indexOf('platform.bulletin') === -1 && tkA(st.token).code === 'no_perm', 'BUL ★撤銷例外 → 立刻換不到管理券');
  post(sb, 'permExSave', { emp_no: other.emp, perm: 'platform.bulletin', mode: 'add', until: '', note: '公告管理' }, tok);
  ok(tkA(other.token).ok, 'BUL 前提：丙有例外就換得到');
  post(sb, 'staffSetActive', { emp_no: other.emp, active: false }, tok);
  ok(tkA(other.token).ok === false, 'BUL ★停用後換不到管理券');
  // 例外 remove 模式：總監被拿掉 platform.bulletin
  post(sb, 'permExSave', { emp_no: dir.emp, perm: 'platform.bulletin', mode: 'remove', until: '', note: '暫停公告' }, tok);
  ok(perms(dir.token).indexOf('platform.bulletin') === -1 && tkA(dir.token).code === 'no_perm', 'BUL 總監被個別例外 remove → 沒有 platform.bulletin');
  // 開關關閉（PERMS_ON 不是 1）→ staff 帳號沒有 platform.bulletin（規則與例外都不算）
  props.PERMS_ON = '0';
  ok(perms(dir.token).indexOf('platform.bulletin') === -1 && tkA(dir.token).code === 'no_perm', 'BUL ★權限開關關閉 → 總監也沒有 platform.bulletin（fail closed）');
  props.PERMS_ON = '1';
  // 未認領列：沒有登入、不影響
  post(sb, 'staffImport', { names: ['公告未認領戊'] }, tok);
  const un = rowsOf(app, 'staff').find((r) => r.name === '公告未認領戊');
  ok(un && un.status === 'unclaimed' && post(sb, 'staffEdit', { emp_no: un.emp_no, bulletin_admin: true }, tok).error === MOVED, 'BUL 未認領列帶 bulletin_admin 一樣是搬家提示');
})();

// ============================================================
// P2-N1 非 admin 人資建出「會拿到鎖碼」的列（新增→認領→確認）要被擋
// ============================================================
(() => {
  const app = fresh();
  const { sb, tok } = app;
  const hr = claimApprove(app, '人資同仁甲', 'hr-a-pw-0001', { brand: 'dzy', unit: 'dzy-hq', dept: 'hr', title: 'hs' });
  post(sb, 'permInit', {}, tok);
  app.props.PERMS_ON = '1';
  const body = { name: '新主管甲', dept: 'hr', unit: 'dzy-hq', title: 'hm', hire_date: dayT(-1), phone: '0922000777' };
  const before = app.sheets.staff._rows().length;
  const r = post(sb, 'staffCreateByUnit', body, hr.token);
  ok(r.ok === false && r.code === 'perm_admin_only' && app.sheets.staff._rows().length === before, 'N1a 非 admin 人資新增會拿到鎖碼的同仁列 → perm_admin_only、不寫列', r);
  const okRow = post(sb, 'staffCreateByUnit', Object.assign({}, body, { name: '新同仁乙', dept: 'ops', title: 'hs' }), hr.token);
  ok(okRow.ok, 'N1a 一般同仁照放', okRow);
  const adm = post(sb, 'staffCreateByUnit', Object.assign({}, body, { name: '新主管丙' }), tok);
  ok(adm.ok, 'N1a admin 新增同一種列 → 成功', adm);
  // 縱深：未認領列（組織欄已填好）被認領後，非 admin 確認要擋；admin 確認放行
  post(sb, 'staffImport', { names: ['直寫列丁'] }, tok);
  const lk = post(sb, 'claimLookup', { name: '直寫列丁' });
  setStaff(app, lk.data.emp_no, 'brand', 'dzy'); setStaff(app, lk.data.emp_no, 'unit', 'dzy-hq');
  setStaff(app, lk.data.emp_no, 'dept', 'hr'); setStaff(app, lk.data.emp_no, 'title', 'hm');
  const sub = post(sb, 'claimSubmit', { name: '直寫列丁', emp_no: lk.data.emp_no, password: 'fake-d-pw-0001', brand: 'dzy', unit: 'dzy-hq', dept: 'hr', title: 'hm', birthday: '1990-01-02', phone: '0922000778', address: '新竹市測試路9號' });
  ok(sub.ok, 'N1b 前置：認領成功', sub);
  const cf = post(sb, 'staffConfirm', { emp_no: lk.data.emp_no }, hr.token);
  ok(cf.ok === false && cf.code === 'perm_admin_only', 'N1b 未認領列已填鎖碼組織欄 → 非 admin 確認被擋', cf);
  ok(post(sb, 'staffConfirm', { emp_no: lk.data.emp_no }, tok).ok, 'N1b admin 確認 → 成功');
})();

// P2-N3 復職（staffReinstate）後對方若有權限 → 寫 perm_audit（added）
(() => {
  const app = fresh();
  const { sb, tok, sheets } = app;
  const sm = claimApprove(app, '店長復職甲', 'mgr-r-pw-0001', MZT_GF('sm'));
  post(sb, 'permInit', {}, tok);
  app.props.PERMS_ON = '1';
  ok(post(sb, 'staffSetActive', { emp_no: sm.emp, active: false }, tok).ok, 'N3c 前置：停用');
  const n0 = sheets.perm_audit._rows().length;
  const re = post(sb, 'staffReinstate', { emp_no: sm.emp, stores: [] }, tok);
  const rows = sheets.perm_audit._rows();
  const last = rows[rows.length - 1];
  ok(re.ok && rows.length === n0 + 1 && last[2] === sm.emp && String(last[3]).length > 0 && last[5] === 'staff_edit', 'N3c 復職後寫一列 perm_audit（added）', { re, last });
})();

// AS：clockMapBuildApply_ 自動確認（已確認身分的同仁，到非主店名冊多一個編號 → confirmed／support／auto_support_map）
(() => {
  const app = fresh();
  const { sb } = app;
  const mk = (n, over) => claimApprove(app, n, 'pw-' + n + '-0001', over || MZT_GF('pt'));
  const okp = mk('自動甲'), unc = (() => { post(sb, 'staffImport', { names: ['自動未認領'] }, app.tok); return post(sb, 'claimLookup', { name: '自動未認領' }).data; })();
  const noconf = mk('自動乙'), gone = mk('自動丙'), homeP = mk('自動丁', MZT_JS('pt')), rej = mk('自動戊');
  const dupA = mk('自動己'), dupB = mk('自動己');
  giveMap(app, okp.emp, 'mztgf', 'AH1', 'home');
  giveMap(app, unc.emp_no, 'mztgf', 'AH2', 'home', { last_punch: '2026-10-18' });
  giveMap(app, gone.emp, 'mztgf', 'AH3', 'home');
  giveMap(app, homeP.emp, 'mztgf', 'AH4', 'support');          // 丁主店在金山（單位 mzt-js），已有 confirmed 對照
  giveMap(app, rej.emp, 'mztgf', 'AH5', 'home');
  giveMap(app, rej.emp, 'mztjs', 'AR5', 'support', { state: 'rejected', source: 'name_match' });
  giveMap(app, dupA.emp, 'mztgf', 'AH6', 'home');
  setStaff(app, gone.emp, 'status', 'disabled');
  setStaff(app, dupB.emp, 'status', 'disabled');                 // 同名的另一位是停用者 → 不算「只有他一位」
  const ap = sb.clockMapBuildApply_({
    mztgf: [rosterRow('AH1', '自動甲'), rosterRow('AH2', '自動未認領'), rosterRow('AH3', '自動丙'), rosterRow('AH4', '自動丁'), rosterRow('AH5', '自動戊'), rosterRow('AH6', '自動己'), rosterRow('AN1', '自動乙')],
    mztjs: [rosterRow('AJ1', '自動甲'), rosterRow('AJ2', '自動未認領'), rosterRow('AJ3', '自動乙'), rosterRow('AJ4', '自動丙'), rosterRow('AJ5', '自動丁'), rosterRow('AR5', '自動戊'), rosterRow('AJ6', '自動己')]
  }, nowT(0));
  ok(ap.ok, 'AS 套用成功', ap);
  const one = (emp, store) => mapOf(app, emp, store).filter((m) => m.state !== 'rejected' || m.emp_id === 'AR5')[0];
  const a = mapOf(app, okp.emp, 'mztjs')[0];
  ok(a && a.state === 'confirmed' && a.role === 'support' && a.source === 'auto_support_map' && a.emp_id === 'AJ1' && a.confirmed_by !== '', 'AS ★符合全部條件 → confirmed／support／auto_support_map', a);
  ok(mapOf(app, okp.emp, 'mztgf')[0].role === 'home' && mapOf(app, okp.emp, 'mztgf')[0].emp_id === 'AH1', 'AS 主店那筆原樣（home）');
  const u = mapOf(app, unc.emp_no, 'mztjs')[0];
  ok(u && u.state === 'confirmed' && u.role === 'support' && u.source === 'auto_support_map', 'AS 單位未填的未認領者（已有 confirmed）也自動確認', u);
  const n = mapOf(app, noconf.emp, 'mztjs')[0];
  ok(n && n.state === 'suggested' && n.source === 'name_match', 'AS 沒有任何已確認對照 → 照舊 suggested', n);
  ok(mapOf(app, gone.emp, 'mztjs').length === 0, 'AS 停用同仁不自動、也不建對照（交總部）');
  ok(ap.data.needs_hq === 2 && jobs(app).length === 0, 'AS 不發任何打卡單', ap);
  const h = mapOf(app, homeP.emp, 'mztjs')[0];
  ok(h && h.state === 'suggested' && h.source === 'name_match' && h.role === 'home', 'AS ★這家是他的主店 → 照原流程 suggested', h);
  const r = mapOf(app, rej.emp, 'mztjs')[0];
  ok(r && r.state === 'rejected' && r.emp_id === 'AR5' && r.source === 'name_match', 'AS rejected 不被改', r);
  const d = mapOf(app, dupA.emp, 'mztjs')[0];
  ok(d && d.state === 'suggested' && d.source === 'name_match', 'AS 同名還有停用者 → 不算唯一，照舊 suggested', d);
  // 同名兩位在職 → ambiguous，不建任何列
  const x1 = mk('自動庚'), x2 = mk('自動庚');
  giveMap(app, x1.emp, 'mztgf', 'AH7', 'home');
  const ap2 = sb.clockMapBuildApply_({ mztgf: [rosterRow('AH7', '自動庚')], mztjs: [rosterRow('AJ7', '自動庚')] }, nowT(1));
  ok(ap2.ok && !maps(app).some((m) => m.emp_id === 'AJ7'), 'AS 同名兩位在職 → 不建對照（需總部處理）', ap2);
  const lg = rowsOf(app, 'staff_log').filter((l) => l.event === 'auto_support_map');
  ok(lg.length === 2 && lg.every((l) => l.detail.indexOf('自動') === -1 && /^mztjs:AJ[12]$/.test(l.detail)), 'AS staff_log 有記、不含姓名', lg);
  const ml = post(sb, 'clockMapList', {}, app.tok);
  ok(ml.data.confirmed.some((m) => m.emp_no === okp.emp && m.source === 'auto_support_map'), 'AS clockMapList 的 confirmed 帶出 source', ml.data.confirmed.map((m) => m.source));
  // 重跑冪等；總部可按「不對」
  const nb = maps(app).length;
  sb.clockMapBuildApply_({ mztgf: [rosterRow('AH1', '自動甲')], mztjs: [rosterRow('AJ1', '自動甲')] }, nowT(2));
  ok(maps(app).length === nb && mapOf(app, okp.emp, 'mztjs')[0].state === 'confirmed', 'AS 重跑不重複、不改');
  const no = post(sb, 'clockMapDecide', { emp_no: okp.emp, store_code: 'mztjs', emp_id: 'AJ1', decision: 'reject' }, app.tok);
  ok(no.ok && mapOf(app, okp.emp, 'mztjs')[0].state === 'rejected', 'AS 總部發現錯了仍可按「不對」', no);
})();

// LINE 打卡提醒開通管理系統（2026-11-06）：clockLineRemind_
(() => {
  const app = fresh();
  const { sb, tok } = app;
  const H = (n) => String(n).repeat(64).slice(0, 64);
  const withH = (emp, store, eid, h, extra) => { giveMap(app, emp, store, eid, 'home', extra); const r = app.sheets.staff_clock._data[app.sheets.staff_clock._data.length - 1]; r[11] = h; };
  const imp = (name) => { post(sb, 'staffImport', { names: [name] }, tok); return post(sb, 'claimLookup', { name }).data.emp_no; };
  const eOpen = imp('提醒未開');
  withH(eOpen, 'mztgf', 'R1', H('a'));
  withH(eOpen, 'mztjs', 'R1J', H('a'));                       // 同一人兩店同一個 LINE → 只列一次
  const eWait = imp('提醒等審');
  post(sb, 'claimSubmit', Object.assign({ name: '提醒等審', emp_no: eWait, password: 'pw-wait-0001' }, PROF(MZT_GF('pt'))));
  withH(eWait, 'mztgf', 'R2', H('b'));
  const eRej = imp('提醒退回');
  post(sb, 'claimSubmit', Object.assign({ name: '提醒退回', emp_no: eRej, password: 'pw-rej-00001' }, PROF(MZT_GF('pt'))));
  const rj = post(sb, 'staffReject', { emp_no: eRej, reason: '資料不對' }, tok);
  withH(eRej, 'mztgf', 'R3', H('c'));
  const eDone = claimApprove(app, '提醒已開', 'pw-done-0001', MZT_GF('pt')).emp;
  withH(eDone, 'mztgf', 'R4', H('d'));
  const eNoH = imp('提醒沒綁');
  withH(eNoH, 'mztgf', 'R5', '');                             // 沒綁 LINE → 不列
  const eSug = imp('提醒沒對');
  withH(eSug, 'mztgf', 'R6', H('e'), { state: 'suggested' }); // 對照沒生效＝對不上 → 不列
  const eOff = imp('提醒停帳');
  withH(eOff, 'mztgf', 'R7', H('f'), { roster_active: 'FALSE' });
  const eDup1 = imp('提醒同一'), eDup2 = imp('提醒同二');
  withH(eDup1, 'mztgf', 'R8', H('1')); withH(eDup2, 'mztjs', 'R9', H('1'));   // 同一個 LINE 對到兩人 → 都不列
  const r = sb.clockLineRemind_();
  const by = Object.fromEntries(r.items.map((x) => [x.emp, x]));
  ok(r.ok === true && rj.ok, 'LR clockLineRemind_ 回 ok（退回成功）', rj);
  ok(by[eOpen] && by[eOpen].st === 'open' && by[eOpen].h === H('a') && r.items.filter((x) => x.emp === eOpen).length === 1, 'LR ★還沒開通 → open，同一個 LINE 兩店只列一次', r.items);
  ok(by[eWait] && by[eWait].st === 'wait', 'LR ★已送出等審核 → wait', by[eWait]);
  ok(by[eRej] && by[eRej].st === 'open', 'LR ★被退回 → open（要重新送）', by[eRej]);
  ok(!by[eDone] && !by[eNoH] && !by[eSug] && !by[eOff] && !by[eDup1] && !by[eDup2], 'LR 已開通、沒綁 LINE、對照沒生效、名冊停用、同一 LINE 兩人 → 都不列', r.items);
  ok(r.items.every((x) => /^[0-9a-f]{64}$/.test(x.h) && /^DZY\d{3,}$/.test(x.emp) && !('name' in x)), 'LR 只回雜湊、編號、狀態（沒有姓名）', r.items);
  // 登記離職日已到 → 不列
  const lv = post(sb, 'staffLeave', { emp_no: eOpen, last_day: '2020-01-01' }, tok);
  ok(lv.ok, 'LR （登記離職日 2020-01-01）', lv);
  ok(!sb.clockLineRemind_().items.some((x) => x.emp === eOpen), 'LR 離職日已到 → 不列', sb.clockLineRemind_().items);
  ok(!/clockLineRemind_/.test(fs.readFileSync(path.join(__dirname, '../apps-script/platform/Code.gs'), 'utf8')), 'LR clockLineRemind_ 不在 Code.gs 分派表');
})();

// ============================================================
// XB 禁止跨品牌開打卡帳號（2026-11-06 Eason：小辛辣↔墨竹亭不行；央廚、總部兩邊都可以）
// ============================================================
(() => {
  const app = fresh();
  const { sb, tok } = app;
  // 墨竹亭光復同仁：7A 到小辛辣光復被擋，到墨竹亭金山、央廚、總部照舊
  const m = claimApprove(app, '跨牌甲', 'xb-a-pw-0001', MZT_GF('pt'));
  giveMap(app, m.emp, 'mztgf', 'XA1', 'home');
  const chk = (store, src, eid) => sb.clockAutoSupportCheck_({ store_code: store, src_store: src, src_emp_id: eid }).data;
  ok(chk('gf', 'mztgf', 'XA1').allowed === false && chk('gf', 'mztgf', 'XA1').reason === 'cross_brand', 'XB ★墨竹亭同仁 7A 到小辛辣光復 → cross_brand', chk('gf', 'mztgf', 'XA1'));
  ok(chk('mztjs', 'mztgf', 'XA1').allowed === true, 'XB 同品牌別家照舊可以');
  ok(chk('cf', 'mztgf', 'XA1').allowed === true && chk('hq', 'mztgf', 'XA1').allowed === true, 'XB ★到央廚、總部打卡店不擋');
  const rec = sb.clockAutoSupportRecord_({ store_code: 'gf', src_store: 'mztgf', src_emp_id: 'XA1', emp_id: 'XG1' }, nowT(0));
  ok(rec.ok === false && rec.code === 'not_allowed' && !maps(app).some((x) => x.emp_id === 'XG1'), 'XB ★寫對照前再把關也擋（不寫 staff_clock）', rec);
  // 小辛辣光復同仁：反過來也擋
  const x = claimApprove(app, '跨牌乙', 'xb-b-pw-0001', { brand: 'mala', unit: 'mala-gf', title: 'pt' });
  giveMap(app, x.emp, 'gf', 'XB1', 'home');
  ok(chk('mztjs', 'gf', 'XB1').reason === 'cross_brand' && chk('cf', 'gf', 'XB1').allowed === true, 'XB ★小辛辣同仁到墨竹亭 → 擋；到央廚 → 可以');
  // 央廚同仁：兩個品牌都可以
  const c = claimApprove(app, '央廚丙', 'xb-c-pw-0001', { brand: 'ck', unit: 'ck', title: 'pt' });
  giveMap(app, c.emp, 'cf', 'XC1', 'home');
  ok(chk('gf', 'cf', 'XC1').allowed === true && chk('mztjs', 'cf', 'XC1').allowed === true, 'XB ★央廚同仁到兩個品牌門市都可以', [chk('gf', 'cf', 'XC1'), chk('mztjs', 'cf', 'XC1')]);
  // 總部同仁：兩個品牌都可以
  const h = claimApprove(app, '總部丁', 'xb-d-pw-0001', { brand: 'dzy', unit: 'dzy-hq', dept: 'it', title: 'hs' });
  giveMap(app, h.emp, 'hq', 'XD1', 'home');
  ok(chk('gf', 'hq', 'XD1').allowed === true && chk('mztjs', 'hq', 'XD1').allowed === true, 'XB ★總部同仁到兩個品牌門市都可以', [chk('gf', 'hq', 'XD1'), chk('mztjs', 'hq', 'XD1')]);
  // 品牌看主要單位，不看已綁那家：墨竹亭同仁先在央廚有帳號，用央廚帳號 7A 到小辛辣 → 仍擋
  giveMap(app, m.emp, 'cf', 'XA2', 'support');
  ok(chk('gf', 'cf', 'XA2').reason === 'cross_brand', 'XB ★品牌看同仁主要單位（從央廚帳號出發也擋）');
  // 每日同步撿到跨品牌的 LINE 自動帳號（打卡端還沒擋的舊版）→ 列異常＋補償停用，不寫對照
  sb.clockRosterApply_('gf', [rosterRow('XG2', '跨牌甲', { src_store: 'mztgf', src_emp_id: 'XA1' })], undefined, nowT(1));
  ok(!maps(app).some((y) => y.emp_id === 'XG2' && y.state === 'confirmed'), 'XB 每日同步遇到跨品牌的自動帳號 → 不寫生效對照', maps(app).filter((y) => y.emp_id === 'XG2'));

  // 復職：跨品牌的舊對照預覽標 cross_brand、勾了就拒
  const r = claimApprove(app, '跨牌復', 'xb-r-pw-0001', MZT_GF('pt'));
  giveMap(app, r.emp, 'mztgf', 'XR1', 'home'); giveMap(app, r.emp, 'gf', 'XR2', 'support');
  post(sb, 'staffLeave', { emp_no: r.emp, last_day: dayT(-1) }, tok);
  sb.clockDailyApply_(dayT(0));
  const pv = post(sb, 'staffReinstate', { emp_no: r.emp, preview: true }, tok);
  const by = Object.fromEntries((pv.data && pv.data.maps || []).map((y) => [y.store_code, y]));
  ok(pv.ok && by.gf && by.gf.cross_brand === true && by.mztgf && by.mztgf.cross_brand === false, 'XB ★復職預覽：跨品牌那家標 cross_brand', pv);
  const bad = post(sb, 'staffReinstate', { emp_no: r.emp, stores: ['mztgf', 'gf'] }, tok);
  ok(bad.ok === false && bad.code === 'cross_brand' && /不能在/.test(bad.error) && staffOf(app, r.emp).status === 'disabled', 'XB ★復職勾跨品牌那家 → 整筆拒、不先復職', bad);
  const good = post(sb, 'staffReinstate', { emp_no: r.emp, stores: ['mztgf'] }, tok);
  ok(good.ok && good.data.job_ids.length === 1, 'XB 只勾同品牌那家 → 照常復職', good);

  // 手動確認／指定打卡對照（2026-11-09）
  const stateOf = (store, eid) => { const y = maps(app).find((z) => z.store_code === store && z.emp_id === eid); return y && y.state; };
  giveMap(app, m.emp, 'gf', 'XM1', 'support', { state: 'suggested' });
  const md1 = post(sb, 'clockMapDecide', { store_code: 'gf', emp_id: 'XM1', decision: 'confirm' }, tok);
  ok(md1.ok === false && md1.code === 'cross_brand' && stateOf('gf', 'XM1') === 'suggested', 'XB ★手動確認跨品牌的建議對照 → 擋，維持待確認', md1);
  ok(post(sb, 'clockMapDecide', { store_code: 'gf', emp_id: 'XM1', decision: 'reject' }, tok).ok && stateOf('gf', 'XM1') === 'rejected', 'XB 跨品牌的建議對照可以退回');
  const md2 = post(sb, 'clockMapDecide', { store_code: 'gf', emp_id: 'XM2', decision: 'confirm', emp_no: m.emp, role: 'support' }, tok);
  ok(md2.ok === false && md2.code === 'cross_brand' && stateOf('gf', 'XM2') === undefined, 'XB ★總部手動指定跨品牌 → 擋、不寫對照', md2);
  ok(post(sb, 'clockMapDecide', { store_code: 'mztjs', emp_id: 'XM3', decision: 'confirm', emp_no: m.emp, role: 'support' }, tok).ok, 'XB 同品牌別家手動指定照舊可以');
  giveMap(app, c.emp, 'mztjs', 'XC2', 'support', { state: 'suggested' });
  ok(post(sb, 'clockMapDecide', { store_code: 'mztjs', emp_id: 'XC2', decision: 'confirm' }, tok).ok, 'XB ★央廚同仁手動確認到墨竹亭可以');
  giveMap(app, h.emp, 'mztgf', 'XH2', 'support', { state: 'suggested' });
  ok(post(sb, 'clockMapDecide', { store_code: 'mztgf', emp_id: 'XH2', decision: 'confirm' }, tok).ok, 'XB 總部同仁手動確認到墨竹亭可以');
  giveMap(app, x.emp, 'mztgf', 'XB9', 'support');
  ok(post(sb, 'clockMapDecide', { store_code: 'mztgf', emp_id: 'XB9', decision: 'confirm', role: 'support' }, tok).ok, 'XB ★已生效的舊跨品牌對照改角色不擋（舊資料改得動）');
  // 單位空白（還沒認領）：看他已綁的店
  const blank = claimApprove(app, '跨牌空', 'xb-e-pw-0001', MZT_GF('pt'));
  giveMap(app, blank.emp, 'mztgf', 'XE1', 'home');
  giveMap(app, blank.emp, 'gf', 'XE2', 'support', { state: 'suggested' });
  const unitCol = app.sheets.staff._data[0].indexOf('unit');
  const empCol = app.sheets.staff._data[0].indexOf('emp_no');
  const blankRow = app.sheets.staff._data.find((y) => y[empCol] === blank.emp);
  if (unitCol >= 0 && blankRow) blankRow[unitCol] = '';
  ok(unitCol >= 0 && post(sb, 'clockMapDecide', { store_code: 'gf', emp_id: 'XE2', decision: 'confirm' }, tok).code === 'cross_brand', 'XB ★單位空白時看已綁的店（墨竹亭帳號確認到小辛辣 → 擋）');

  // 新增同仁／主店建帳號只會開在本人單位那家（不會跨品牌），照舊
  const nc = post(sb, 'staffCreateByUnit', { name: '跨牌新', unit: 'mala-gf', title: 'pt', phone: '0911000111', hire_date: dayT(0) }, tok);
  ok(nc.ok && nc.data.store_code === 'gf', 'XB 新增同仁開在本人單位那家', nc);
})();

// ============================================================
// 薪資主檔對打卡名冊：全店擴充（2026-11-30）——全部假資料
// ============================================================
(() => {
  const J = (x) => JSON.parse(JSON.stringify(x));
  const app = fresh();
  const { sb, tok } = app;
  const R = (eid, name, active) => rosterRow(eid, name, active === undefined ? {} : { active });
  const M = (store, eid, name, active) => (active === undefined ? { store, emp_id: eid, name } : { store, emp_id: eid, name, active });
  const chk = (roster, pay, codes) => J(sb.clkPayrollCheck_(roster, pay, codes));
  const kinds = (c) => c.items.map((x) => x.kind + ':' + x.emp_id).sort().join(',');

  // ── 各店對應的薪酬店代碼（共用一張打卡表的合併）──
  const codesOf = (code) => J(sb.clkPayCodesOf_(sb.clkStoreByCode_(code))).join(',');
  ok(codesOf('gf') === 'SSLGF' && codesOf('mztjs') === 'MZTJS' && codesOf('mztgf') === 'MZTGF' && codesOf('mztlzl') === 'MZTLZL' && codesOf('cf') === 'CF', 'NC0 各門市／央廚只對自己的薪酬店代碼');
  ok(codesOf('hq') === 'HQ,MZTHQ,SSLHQ', 'NC0 ★總部打卡表合併看：HQ、MZTHQ、SSLHQ 三個計薪代號共用', codesOf('hq'));
  ok(codesOf('mztmc') === 'MZTMC' && codesOf('mztrg') === 'MZTRG' && codesOf('mztwx') === 'MZTWX', 'NC0 美村、瑞光、文心有自己的代號（目前薪資主檔沒有列也不報錯）');

  // ── a：主檔工號在打卡名冊不存在 ──
  let c = chk([R('T01', '甲甲'), R('T02', '乙乙')], [M('MZTGF', 'T01', '甲甲'), M('MZTGF', 'T09', '丙丙')], ['MZTGF']);
  ok(kinds(c) === 'missing:T09' && c.items[0].hint_emp_ids.length === 0 && c.master_n === 2, 'NC1 a：主檔工號在打卡名冊不存在 → missing（沒有同名帳號就沒有提示）', c);
  // ── a＋c：打卡上有同名在職帳號、代號不同 ──
  c = chk([R('T01', '甲甲'), R('T12', '丙 丙')], [M('MZTGF', 'T01', '甲甲'), M('MZTGF', 'T19', '丙丙')], ['MZTGF']);
  ok(kinds(c) === 'missing:T19' && c.items[0].hint_emp_ids.join() === 'T12', 'NC2 a＋c：主檔 T19 不存在，同名在職帳號 T12（比對去空白）→ 提示改成 T12', c);
  // ── b：同代號、姓名不同（打卡帳號在職／停用都算）──
  c = chk([R('T01', '甲甲'), R('T02', '乙乙', false)], [M('MZTGF', 'T01', '丁丁'), M('MZTGF', 'T02', '戊戊')], ['MZTGF']);
  ok(kinds(c) === 'name:T01,name:T02', 'NC3 b：同代號姓名不同；打卡帳號停用中也算', c);
  ok(c.items.find((x) => x.emp_id === 'T02').roster_active === false && c.items.find((x) => x.emp_id === 'T01').roster_active === true, 'NC3 帶出打卡帳號是否在職');
  // ── b＋c ──
  c = chk([R('T01', '甲甲'), R('T05', '丁丁')], [M('MZTGF', 'T01', '丁丁')], ['MZTGF']);
  ok(kinds(c) === 'name:T01' && c.items[0].hint_emp_ids.join() === 'T05', 'NC4 b＋c：同代號是別人，同名在職帳號是 T05 → 提示', c);
  // ── 已正確對上的帳號不當提示 ──
  c = chk([R('T20', '丙丙'), R('T12', '丙丙')], [M('MZTGF', 'T20', '丙丙'), M('MZTGF', 'T19', '丙丙')], ['MZTGF']);
  ok(kinds(c) === 'missing:T19' && c.items[0].hint_emp_ids.join() === 'T12', 'NC5 同名兩個帳號時，已被別筆主檔正確對上的 T20 不列進提示', c);
  c = chk([R('T20', '丙丙')], [M('MZTGF', 'T20', '丙丙'), M('MZTGF', 'T19', '丙丙')], ['MZTGF']);
  ok(kinds(c) === 'missing:T19' && c.items[0].hint_emp_ids.length === 0, 'NC5 同名者已有一筆正確的 → 另一筆孤兒主檔只報不給提示（不亂建議）', c);
  // ── 同名多人：提示列出全部候選（最多 3 個）──
  c = chk([R('T31', '己己'), R('T32', '己己'), R('T33', '己己'), R('T34', '己己')], [M('MZTGF', 'T39', '己己')], ['MZTGF']);
  ok(kinds(c) === 'missing:T39' && c.items[0].hint_emp_ids.join() === 'T31,T32,T33', 'NC6 同名多人：提示列出候選、最多 3 個', c);
  // ── 打卡帳號停用的同名者不當提示 ──
  c = chk([R('T41', '庚庚', false)], [M('MZTGF', 'T49', '庚庚')], ['MZTGF']);
  ok(c.items[0].hint_emp_ids.length === 0, 'NC7 同名但打卡已停用的帳號不當提示', c);
  // ── 停用的主檔：不列 ──
  c = chk([R('T01', '甲甲')], [M('MZTGF', 'T08', '辛辛', false), M('MZTGF', 'T07', '壬壬', 'FALSE'), M('MZTGF', 'T06', '癸癸', 'false')], ['MZTGF']);
  ok(c.items.length === 0 && c.skipped === 3 && c.master_n === 3, 'NC8 主檔已停用（false／FALSE／false 字串）→ 不列，只計入略過', c);
  c = chk([R('T01', '甲甲', false)], [M('MZTGF', 'T01', '別人', false)], ['MZTGF']);
  ok(c.items.length === 0, 'NC8 兩邊都停用、姓名不同 → 不列');
  // ── 沒給 active（舊資料）：照樣檢查，標在職未知 ──
  c = chk([R('T01', '甲甲')], [M('MZTGF', 'T09', '丙丙'), M('MZTGF', 'T08', '辛辛', true)], ['MZTGF']);
  ok(c.items.find((x) => x.emp_id === 'T09').master_active === null && c.items.find((x) => x.emp_id === 'T08').master_active === true, 'NC9 主檔沒帶 active → master_active＝null（畫面提示「在職狀態沒讀到」）；明確在職＝true', c);
  // ── 只取自己店的代號 ──
  c = chk([R('T01', '甲甲')], [M('CF', 'T09', '丙丙'), M('MZTJS', 'T01', '別人')], ['MZTGF']);
  ok(c.items.length === 0 && c.master_n === 0, 'NC10 別家店的主檔列不比', c);
  // ── 總部：三個計薪代號共用一張表，同一個帳號只能對到一筆在職主檔 ──
  c = chk([R('H05', '甲甲'), R('H06', '乙乙')], [M('HQ', 'H05', '甲甲'), M('MZTHQ', 'H05', '甲甲'), M('SSLHQ', 'H06', '乙乙')], ['HQ', 'MZTHQ', 'SSLHQ']);
  ok(kinds(c) === 'dup:H05' && c.items[0].pay_stores.join() === 'HQ,MZTHQ', 'NC11 ★總部兩個代號都填了同一個打卡帳號 → dup', c);
  c = chk([R('H05', '甲甲')], [M('HQ', 'H05', '甲甲'), M('MZTHQ', 'H05', '甲甲', false)], ['HQ', 'MZTHQ', 'SSLHQ']);
  ok(c.items.length === 0, 'NC11 其中一筆已停用 → 不算搶帳號');
  c = chk([R('H13', '甲甲'), R('H15', '乙乙', false)], [M('MZTHQ', 'H13', '丙丙', true), M('MZTHQ', 'H14', '丁丁', false), M('MZTHQ', 'H15', '戊戊', true)], ['HQ', 'MZTHQ', 'SSLHQ']);
  ok(kinds(c) === 'name:H13,name:H15', 'NC12 總部：同代號不同人（含打卡帳號已停用）要抓；主檔停用的 H14 不列', c);

  // ── 進 clockRosterApply_ ＋ clockAlerts：全店、保留、讀不到 ──
  const hqRoster = [R('H05', '甲甲'), R('H13', '乙乙')];
  const rA = sb.clockRosterApply_('hq', hqRoster, [M('MZTHQ', 'H13', '丙丙', true), M('HQ', 'H99', '丁丁', true), M('MZTGF', 'T01', '別店不看', true)], nowT(0));
  ok(rA.ok && rA.data.payroll_diff === 2, 'NC13 全店：總部打卡店吃到整份主檔，只取自己三個代號 → 2 筆', rA);
  let al = post(sb, 'clockAlerts', {}, tok).data;
  const dHq = al.payroll_diff.filter((x) => x.store_code === 'hq');
  ok(dHq.length === 2 && dHq.some((x) => x.kind === 'name' && x.emp_id === 'H13' && x.pay_store === 'MZTHQ') && dHq.some((x) => x.kind === 'missing' && x.emp_id === 'H99'), 'NC13 alerts 帶 kind／pay_store／emp_id', dHq);
  ok(al.counts.payroll_diff === 2 && al.payroll_check_missing.length === 0 && al.counts.payroll_check_missing === 0, 'NC13 counts.payroll_diff＝2、沒有「沒檢查到」');
  // 另一家店：沒有任何主檔列 → 沒東西可比，不是「沒檢查到」
  sb.clockRosterApply_('mztmc', [R('MC1', '美甲')], [M('MZTHQ', 'H13', '丙丙', true)], nowT(1));
  al = post(sb, 'clockAlerts', {}, tok).data;
  ok(al.payroll_diff.filter((x) => x.store_code === 'mztmc').length === 0 && !al.payroll_check_missing.some((x) => x.store_code === 'mztmc'), 'NC14 這家店在主檔沒有任何一筆（美村、瑞光、文心的現況）→ 不報錯、不算沒檢查到');
  // 讀不到：沒給、null、空陣列 → 保留上次的結果＋標「沒檢查到」，不可當沒問題
  for (const [label, v] of [['undefined', undefined], ['null', null], ['空陣列', []]]) {
    sb.clockRosterApply_('hq', hqRoster, v, nowT(2));
    al = post(sb, 'clockAlerts', {}, tok).data;
    ok(al.payroll_diff.filter((x) => x.store_code === 'hq').length === 2 && al.payroll_check_missing.some((x) => x.store_code === 'hq') && al.counts.payroll_check_missing >= 1,
      'NC15 ★資料讀不到（' + label + '）：保留上次 2 筆、並列入 payroll_check_missing', al.payroll_check_missing);
  }
  ok(al.payroll_check_missing.find((x) => x.store_code === 'hq').store_name === '鼎兆元 總部' && al.payroll_check_missing.find((x) => x.store_code === 'hq').at !== '', 'NC15 帶店名與上次檢查時間');
  // 讀回來、會計改好 → 消失
  sb.clockRosterApply_('hq', hqRoster, [M('MZTHQ', 'H13', '乙乙', true), M('MZTHQ', 'H05', '甲甲', true)], nowT(3));
  al = post(sb, 'clockAlerts', {}, tok).data;
  ok(al.payroll_diff.filter((x) => x.store_code === 'hq').length === 0 && !al.payroll_check_missing.some((x) => x.store_code === 'hq'), 'NC16 讀回來、主檔改成一致 → 異常與「沒檢查到」都消失');
  // 舊格式的同步結果（沒有 pay_state、payroll_diff 只有 emp_id／姓名）也讀得出來
  const oldState = { at: '2026-11-29 00:10:00', unmapped: [], name_diff: [], payroll_diff: [{ emp_id: 'OLD1', roster_name: '舊甲', payroll_name: '舊乙' }] };
  app.sb.PropertiesService.getScriptProperties().setProperty('CLOCK_SYNC_cf', JSON.stringify(oldState));
  al = post(sb, 'clockAlerts', {}, tok).data;
  const oldItem = al.payroll_diff.find((x) => x.store_code === 'cf');
  ok(oldItem && oldItem.kind === 'name' && oldItem.emp_id === 'OLD1' && Array.isArray(oldItem.hint_emp_ids) && !al.payroll_check_missing.some((x) => x.store_code === 'cf'), 'NC17 舊格式同步結果相容（kind 補 name、沒有 pay_state 不算沒檢查到）', oldItem);
  // 完整一輪：用 MZTGF19／MZTGF12 同形狀的假資料
  const rg = sb.clockRosterApply_('mztgf', [R('G01', '甲甲'), R('G12', '丙丙')], [M('MZTGF', 'G01', '甲甲', true), M('MZTGF', 'G19', '丙丙', true)], nowT(4));
  al = post(sb, 'clockAlerts', {}, tok).data;
  const g19 = al.payroll_diff.find((x) => x.store_code === 'mztgf');
  ok(rg.data.payroll_diff === 1 && g19.kind === 'missing' && g19.emp_id === 'G19' && g19.hint_emp_ids.join() === 'G12', 'NC18 ★今天的真實形狀（工號不存在、同名帳號換了號）→ missing＋提示改成 G12', g19);
})();

// ============================================================
// 薪資主檔：有在職打卡帳號、近期有打卡，卻沒有任何主檔會算到他（kind 'nomaster'，2026-12-01）——全部假資料
// ============================================================
(() => {
  const app = fresh();
  const { sb, tok } = app;
  const sCol = (h) => app.sheets.staff._data[0].indexOf(h);
  const setStaff = (emp, h, v) => { app.sheets.staff._data.find((y) => y[sCol('emp_no')] === emp)[sCol(h)] = v; };
  const mk = (name, unit) => { const e = claimApprove(app, name, 'pw-' + name + '-0001', MZT_GF('pt')).emp; setStaff(e, 'unit', unit); return e; };
  const R = (eid, name, lp, active) => rosterRow(eid, name, { last_punch: lp === undefined ? dayT(-3) : lp, active: active === undefined ? true : active });
  const M = (store, eid, name, active) => (active === undefined ? { store, emp_id: eid, name } : { store, emp_id: eid, name, active });
  let t = 0;
  const run = (store, roster, pay) => sb.clockRosterApply_(store, roster, pay, nowT(++t));
  const nm = () => post(sb, 'clockAlerts', {}, tok).data.payroll_diff.filter((x) => x.kind === 'nomaster');
  const ids = () => nm().map((x) => x.store_code + ':' + x.emp_id).sort().join(',');

  // ── 正例：新人有主店打卡帳號、近 35 天有打卡、計薪店有別人的主檔但沒有他 → 報 ──
  const other = mk('舊同事', 'mzt-gf'), fresh1 = mk('新同事', 'mzt-gf');
  giveMap(app, other, 'mztgf', 'N01', 'home'); giveMap(app, fresh1, 'mztgf', 'N90', 'home');
  const pay1 = [M('MZTGF', 'N01', '舊同事', true)];
  const ros1 = [R('N01', '舊同事'), R('N90', '新同事', dayT(-3))];
  const r1 = run('mztgf', ros1, pay1);
  const x1 = nm()[0];
  ok(r1.data.payroll_diff === 1 && x1 && x1.emp_id === 'N90' && x1.store_code === 'mztgf' && x1.pay_store === 'MZTGF' && x1.emp_no === fresh1 && x1.last_punch === dayT(-3) && x1.roster_name === '新同事' && x1.store_name !== '', 'NM1 ★正例：新人有主店打卡帳號、3 天前有打卡、計薪店有別人的主檔但沒有他 → 報 nomaster', nm());
  // 同一人建了主檔（工號就是他的打卡帳號）→ 不報
  run('mztgf', ros1, pay1.concat([M('MZTGF', 'N90', '新同事', true)]));
  ok(nm().length === 0, 'NM2 ★同一人建了主檔後 → 不報');
  // 主檔工號填錯但姓名對得上 → 有人算得到（工號錯另由 a／b 類報），這裡不重複
  run('mztgf', ros1, pay1.concat([M('MZTGF', 'N99', '新同事', true)]));
  ok(nm().length === 0 && post(sb, 'clockAlerts', {}, tok).data.payroll_diff.some((x) => x.kind === 'missing' && x.emp_id === 'N99'), 'NM3 姓名對得上的主檔（工號填錯）→ 不重複報，由 missing 報');
  // 主檔存在但已停用 → 沒人算得到 → 仍報
  run('mztgf', ros1, pay1.concat([M('MZTGF', 'N98', '新同事', false)]));
  ok(ids() === 'mztgf:N90', 'NM4 他的主檔已停用（沒有在職的）→ 仍報');
  // 主檔沒帶 active（在職未知）算在職
  run('mztgf', ros1, pay1.concat([M('MZTGF', 'N98', '新同事')]));
  ok(nm().length === 0, 'NM4 主檔沒帶 active（在職未知）→ 算有人算得到');

  // ── 邊界與讀不到 ──
  const edge = (lp) => { run('mztgf', [R('N01', '舊同事'), R('N90', '新同事', lp)], pay1); return nm().length; };
  ok(edge(dayT(-35)) === 1, 'NM5 剛好 35 天前有打卡 → 報');
  ok(edge(dayT(-36)) === 0, 'NM5 36 天前才打卡 → 不報');
  ok(edge('') === 0, 'NM5 last_punch 空白 → 不報（寧可不報）');
  ok(edge('不是日期') === 0 && edge(dayT(1)) === 0 && edge(dayT(0)) === 1, 'NM5 last_punch 不是日期、或是未來 → 不報；今天有打卡 → 報');
  run('mztgf', [R('N01', '舊同事'), R('N90', '新同事', dayT(-1), false)], pay1);
  ok(nm().length === 0, 'NM6 打卡帳號已停用 → 不報');
  // 資料讀不到：保留上次、不重算新類別
  run('mztgf', ros1, pay1);
  run('mztgf', [R('N01', '舊同事')], null);
  ok(nm().length === 1 && post(sb, 'clockAlerts', {}, tok).data.payroll_check_missing.some((x) => x.store_code === 'mztgf'), 'NM7 薪資主檔讀不到 → 保留上次結果並標沒檢查到');

  // ── 反例 ①：支援帳號（本人主檔在別店、時數靠跨店支援帶入）──
  const js = mk('金山人', 'mzt-js');
  giveMap(app, js, 'mztjs', 'J05', 'home'); giveMap(app, js, 'mztgf', 'N13', 'support');
  const payJ = [M('MZTJS', 'J05', '金山人', true), M('MZTGF', 'N01', '舊同事', true)];
  run('mztjs', [R('J05', '金山人')], payJ);
  run('mztgf', [R('N01', '舊同事'), R('N13', '金山人')], payJ);
  ok(nm().length === 0, 'NM8 ①支援帳號：本人主檔在別店（計薪店有他的主檔）→ 不報');
  // 本人主檔停用、只剩支援帳號在打卡 → 沒人算得到，報
  const payJoff = [M('MZTJS', 'J05', '金山人', false), M('MZTJS', 'J77', '別人', true), M('MZTGF', 'N01', '舊同事', true)];
  run('mztgf', [R('N01', '舊同事'), R('N13', '金山人')], payJoff);
  ok(nm().length === 0, 'NM8 對照組：本人主檔已停用（計薪店只剩別人的）、只剩支援帳號在打卡 → 仍不報（支援帳號一律不報，只報主店帳號）');
  // ── 反例 ②：計薪單位不在這家（計薪店是別家）──
  const hqp = mk('總部人', 'mzt-hq');
  giveMap(app, hqp, 'mztgf', 'N03', 'home');
  const payH = [M('MZTHQ', 'HQ-15', '總部人', true), M('MZTGF', 'N01', '舊同事', true)];
  run('mztgf', [R('N01', '舊同事'), R('N03', '總部人', dayT(-2))], payH);
  ok(nm().length === 0, 'NM9 ②計薪店是別家（總部），那邊有他的主檔（工號填成別的，姓名對得上）→ 不報');
  run('mztgf', [R('N01', '舊同事'), R('N03', '總部人', '')], [M('MZTHQ', 'HQ-15', '別人', true), M('MZTGF', 'N01', '舊同事', true)]);
  ok(nm().length === 0, 'NM9 ②沒打卡紀錄 → 不報');
  // ── 反例 ③：計薪店在薪資主檔完全沒有任何一筆 ──
  const mc = mk('美村人', 'mzt-mc');
  giveMap(app, mc, 'mztmc', 'MC1', 'home');
  run('mztmc', [R('MC1', '美村人', dayT(-1))], payJ);
  ok(nm().length === 0, 'NM10 ③計薪店（美村）在主檔沒有任何一筆 → 不報');
  // ── 反例：單位空白（未認領）、對不到人、離職、已有直接主檔 ──
  const nou = mk('無單位', '');
  giveMap(app, nou, 'mztgf', 'N12', 'home');
  run('mztgf', [R('N01', '舊同事'), R('N12', '無單位')], pay1);
  ok(nm().length === 0, 'NM11 單位空白的未認領同仁 → 不報（不加額外提示）');
  run('mztgf', [R('N01', '舊同事'), R('Z99', '沒對照的人')], pay1);
  ok(nm().length === 0, 'NM11 沒有對照的打卡帳號 → 不報（另有「打卡上有、沒對照」）');
  const gone = mk('已離職', 'mzt-gf'); giveMap(app, gone, 'mztgf', 'N77', 'home'); setStaff(gone, 'status', 'disabled');
  run('mztgf', [R('N01', '舊同事'), R('N77', '已離職')], pay1);
  ok(nm().length === 0, 'NM11 同仁已停用 → 不報（另有「離職卻還在職」）');
  run('mztgf', [R('N01', '舊同事'), R('N90', '新同事')], pay1.concat([M('MZTGF', 'N90', '別名', false)]));
  ok(nm().length === 0, 'NM11 他有直接的主檔列（工號相同，即使已停用）→ 不報這一類（停用屬另一類，不在這次範圍）');
  // 帳號已是 a／b 類「改成這個工號」的提示對象 → 不重複報
  const hintee = mk('提示人', 'mzt-gf'); setStaff(hintee, 'name', '提示人甲');
  giveMap(app, hintee, 'mztgf', 'N55', 'home');
  run('mztgf', [R('N01', '舊同事'), R('N55', '提示人')], pay1.concat([M('MZTGF', 'N56', '提示人', true)]));
  ok(nm().length === 0, 'NM12 已被 missing 的「改成 N55」提示涵蓋 → 不重複報', post(sb, 'clockAlerts', {}, tok).data.payroll_diff);

  // ── 只報主店帳號、同一人最多一筆 ──
  const both = mk('主店加支援', 'mzt-gf'), onlySup = mk('只有支援', 'mzt-gf');
  giveMap(app, both, 'mztgf', 'N60', 'home'); giveMap(app, both, 'mztjs', 'J60', 'support');
  giveMap(app, onlySup, 'mztgf', 'N61', 'support');
  const payB = pay1.concat([M('MZTJS', 'J01', '金山某人', true)]);
  run('mztgf', [R('N01', '舊同事'), R('N60', '主店加支援', dayT(-1)), R('N61', '只有支援', dayT(-1))], payB);
  run('mztjs', [R('J01', '金山某人'), R('J60', '主店加支援', dayT(-1))], payB);
  ok(ids() === 'mztgf:N60', 'NM14 ★同一人主店＋支援帳號都有近期打卡、計薪店有別人的主檔但沒有他 → 只報主店一筆（支援帳號不報）', nm());
  ok(nm().filter((x) => x.emp_no === both).length === 1 && !nm().some((x) => x.emp_no === onlySup), 'NM14 同一人最多一筆；只有支援帳號有對照的人 → 不報');
})();

// 上線第一天（2026-11-30 真資料的 8＋4 筆「有在職打卡帳號、沒有直接主檔」的形狀，去識別化）：這一類必須是 0 筆
(() => {
  const app = fresh();
  const { sb, tok } = app;
  const sCol = (h) => app.sheets.staff._data[0].indexOf(h);
  const setUnit = (emp, unit) => { app.sheets.staff._data.find((y) => y[sCol('emp_no')] === emp)[sCol('unit')] = unit; };
  const mk = (name, unit) => { const e = claimApprove(app, name, 'pw-' + name + '-0001', MZT_GF('pt')).emp; setUnit(e, unit); return e; };
  const R = (eid, name, lp) => rosterRow(eid, name, { last_punch: lp === undefined ? dayT(-2) : lp });
  const M = (store, eid, name) => ({ store, emp_id: eid, name, active: true });
  const a = mk('甲總部', 'mzt-hq'), b = mk('乙總部', 'dzy-hq'), c = mk('丙總部', 'dzy-hq'), d = mk('丁未認領', ''), e5 = mk('戊金山', 'mzt-js'), e6 = mk('己金山', 'mzt-js'), e10 = mk('庚金山', 'mzt-js');
  const f = mk('辛央廚', 'dzy-hq'), g = mk('壬美村', 'mzt-mc'), h = mk('癸總部', 'mzt-hq');
  giveMap(app, a, 'hq', 'HQ-03', 'home'); giveMap(app, a, 'mztgf', 'GF01', 'support'); giveMap(app, a, 'mztjs', 'JS14', 'support');
  giveMap(app, b, 'hq', 'HQ-04', 'home'); giveMap(app, b, 'mztgf', 'GF02', 'support'); giveMap(app, b, 'mztmc', 'MC03', 'support'); giveMap(app, b, 'mztrg', 'RG-E01', 'support');
  giveMap(app, c, 'mztgf', 'GF03', 'home');
  giveMap(app, d, 'mztgf', 'GF12', 'home');
  giveMap(app, e5, 'mztjs', 'JS05', 'home'); giveMap(app, e5, 'mztgf', 'GF13', 'support');
  giveMap(app, e6, 'mztjs', 'JS06', 'home'); giveMap(app, e6, 'mztgf', 'GF14', 'support');
  giveMap(app, e10, 'mztjs', 'JS10', 'home'); giveMap(app, e10, 'mztgf', 'GF15', 'support');
  giveMap(app, f, 'cf', 'HQ-01', 'home');
  giveMap(app, g, 'mztmc', 'MC01', 'home');
  giveMap(app, h, 'hq', 'HQ-05', 'home'); giveMap(app, h, 'mztmc', 'MC02', 'support');
  const pay = [M('MZTHQ', 'HQ-03', '甲總部'), M('MZTHQ', 'HQ-04', '乙總部'), M('MZTHQ', 'HQ-15', '丙總部'), M('MZTGF', 'GF19', '丁未認領'),
    M('MZTJS', 'JS05', '戊金山'), M('MZTJS', 'JS06', '己金山'), M('MZTJS', 'JS10', '庚金山'), M('MZTHQ', 'HQ-01', '辛央廚'), M('MZTHQ', 'HQ-05', '癸總部')];
  const go = (store, rows) => sb.clockRosterApply_(store, rows, pay, nowT(1));
  const rs = [
    go('mztgf', [R('GF01', '甲總部'), R('GF02', '乙總部', dayT(-19)), R('GF03', '丙總部', ''), R('GF12', '丁未認領', dayT(0)), R('GF13', '戊金山'), R('GF14', '己金山', ''), R('GF15', '庚金山', '')]),
    go('mztjs', [R('JS05', '戊金山'), R('JS06', '己金山'), R('JS10', '庚金山'), R('JS14', '甲總部', '')]),
    go('mztmc', [R('MC01', '壬美村', dayT(-2)), R('MC02', '癸總部', dayT(-17)), R('MC03', '乙總部', dayT(-6))]),
    go('mztrg', [R('RG-E01', '乙總部', dayT(0))]),
    go('cf', [R('HQ-01', '辛央廚', dayT(0))]),
    go('hq', [R('HQ-03', '甲總部'), R('HQ-04', '乙總部'), R('HQ-05', '癸總部')])
  ];
  ok(rs.every((r) => r.ok), 'NM13 第一天：六家店同步都成功', rs);
  const al = post(sb, 'clockAlerts', {}, tok).data;
  ok(al.payroll_diff.filter((x) => x.kind === 'nomaster').length === 0, 'NM13 ★上線第一天：8＋4 筆各種「沒有直接主檔」的形狀（支援帳號、計薪店在別家、本人主檔工號對不上、未認領單位空白、央廚帳號、美村沒主檔）全不報 → nomaster ＝ 0 筆', al.payroll_diff);
})();

// ============================================================
// AP add 單撞 duplicate_name → 接上店裡已有的同名帳號（2026-12-30）
// ============================================================
(() => {
  const DUP = (roster) => Object.assign({ ok: false, error: 'duplicate_name', message: '本店已有在職同仁同名' }, roster ? { roster } : {});
  const setup = (name) => {
    const app = fresh();
    app.mgr = claimApprove(app, '接店長', 'mgr-ap-pw-01', MZT_GF('sm'));
    giveMap(app, app.mgr.emp, 'mztgf', 'E01', 'home');
    const c = post(app.sb, 'staffCreateByUnit', { name, title: 'pt', hire_date: dayT(0), phone: '0933000111' }, app.mgr.token);
    app.emp = c.data.emp_no; app.jobId = c.data.job_id;
    app.job = () => jobs(app).find((j) => j.job_id === app.jobId);
    app.run = (roster) => { app.sb.clockOutboxClaim_(nowT(1)); return app.sb.clockOutboxDone_(app.jobId, DUP(roster), nowT(2)); };
    return app;
  };
  const R = (eid, name, over) => rosterRow(eid, name, over);
  // 正面：同仁名單新增
  const a = setup('接上甲');
  const r = a.run([R('E09', '接上 甲'), R('E05', '接上甲', { active: false }), R('E02', '別人')]);
  const m = mapOf(a, a.emp, 'mztgf');
  ok(r.ok && r.data.state === 'done' && r.data.emp_id === 'E09' && a.job().state === 'done' && a.job().last_error === '', 'AP ★恰好一個在職同名帳號、沒對到人 → 單子完成，不算失敗', r);
  ok(m.length === 1 && m[0].emp_id === 'E09' && m[0].role === 'home' && m[0].state === 'confirmed' && m[0].source === 'name_match' && m[0].roster_active === 'TRUE' && m[0].confirmed_by === a.sb.CLK_AUTO_PAIR_BY, 'AP ★對照：主店 confirmed、來源 name_match、確認人標系統自動', m);
  ok(post(a.sb, 'clockAlerts', {}, a.tok).data.outbox_failed.length === 0, 'AP 首頁沒有失敗單');
  const again = a.run([R('E09', '接上甲')]);
  ok(again.ok && again.data.already === true && mapOf(a, a.emp).length === 1, 'AP ★同一張單重送：不重複建立', again);
  // 正面：在主店建打卡帳號
  const h = setup('接上乙'); h.run();
  ok(h.job().state === 'failed' && mapOf(h, h.emp).length === 0, 'AP 舊版同步員沒帶名冊 → 照舊 failed（新舊混用不壞）', h.job());
  const ah = post(h.sb, 'clockAddHome', { emp_no: h.emp }, h.tok);
  h.jobId = ah.data.job_id;
  ok(ah.ok && h.run([R('E09', '接上乙')]).data.state === 'done' && mapOf(h, h.emp, 'mztgf')[0].state === 'confirmed', 'AP ★總部「在主店建打卡帳號」遇同名 → 接上');
  // 本來就對好（排班頁那條先對上，單子才送出）→ 完成、不多一列、不改原本的來源
  const q = setup('接上丙'); q.sb.clockOutboxClaim_(nowT(1)); giveMap(q, q.emp, 'mztgf', 'E09', 'home');
  const qr = q.sb.clockOutboxDone_(q.jobId, DUP([R('E09', '接上丙')]), nowT(2));
  ok(qr.data.state === 'done' && mapOf(q, q.emp).length === 1 && mapOf(q, q.emp)[0].source === 'created', 'AP ★帳號已對到本人 → 完成、不重複建立', mapOf(q, q.emp));
  // 待確認的對照正好就是本人 → 生效
  const sg = setup('接上丁'); giveMap(sg, sg.emp, 'mztgf', 'E09', 'support', { state: 'suggested', source: 'name_match' });
  ok(sg.run([R('E09', '接上丁')]).data.state === 'done' && mapOf(sg, sg.emp).length === 1 && mapOf(sg, sg.emp)[0].state === 'confirmed' && mapOf(sg, sg.emp)[0].role === 'home', 'AP 待確認的對照就是本人 → 同一列改生效');

  // 負面：一律照舊 failed、對照表不動
  const neg = (label, why, roster, prep) => {
    const x = setup('接上戊');
    if (prep) prep(x);
    const before = JSON.stringify(maps(x));
    const res = x.run(typeof roster === 'function' ? roster(x) : roster);
    ok(res.ok && x.job().state === 'failed' && x.job().last_error.indexOf('duplicate_name：') === 0 && x.job().last_error.indexOf(why) !== -1 && JSON.stringify(maps(x)) === before, 'AP ★' + label + ' → 不接、維持失敗由總部處理', x.job());
  };
  const one = [R('E09', '接上戊')];
  const addStaff = (x, unit, brand) => post(x.sb, 'staffCreateByUnit', { name: '接上戊-B', title: 'pt', hire_date: dayT(0), phone: '0933000222', unit, brand }, x.tok).data.emp_no;
  neg('名冊有兩個同名在職帳號', '同名兩位以上', [R('E09', '接上戊'), R('E10', '接上 戊')]);
  neg('同仁名單有兩位同名（別單位也算）', '同名兩位以上', one, (x) => setStaff(x, addStaff(x, 'mzt-js', 'mzt'), 'name', '接上戊'));
  neg('單位不符（排隊時改去別單位）', '不在這家店的單位', one, (x) => setStaff(x, x.emp, 'unit', 'mzt-js'));
  neg('跨品牌（人在小辛辣、單子是墨竹亭）', '不在這家店的單位', one, (x) => { setStaff(x, x.emp, 'brand', 'mala'); setStaff(x, x.emp, 'unit', 'mala-gf'); });
  neg('帳號已對到別人', '已經對給別人', one, (x) => giveMap(x, x.mgr.emp, 'mztgf', 'E09', 'support'));
  neg('帳號有別人的待確認對照', '已經對給別人', one, (x) => giveMap(x, x.mgr.emp, 'mztgf', 'E09', 'support', { state: 'suggested' }));
  neg('這個對照被退回過', '被退回過', one, (x) => giveMap(x, x.emp, 'mztgf', 'E09', 'home', { state: 'rejected' }));
  neg('本人在這家店已有別的對照', '別的打卡對照', one, (x) => giveMap(x, x.emp, 'mztgf', 'E03', 'support'));
  neg('本人已有別家主店（不是調店單）', '別家主店', one, (x) => giveMap(x, x.emp, 'mztjs', 'J03', 'home'));
  neg('那是別家店來支援的帳號', '別家店來支援', [R('E09', '接上戊', { src_store: 'mztjs', src_emp_id: 'J09' })]);
  neg('名冊重讀沒有同名在職帳號', '離職或改名', [R('E09', '接上戊', { active: false })]);
  neg('帳號有還沒完成的停用單', '停用單', one, (x) => x.sb.clockCompensate_('mztgf', 'E09', 'test', '', nowT(0)));
  // 單子送出後同仁被停用／離職日到了 → 不接
  [['disabled', (x) => setStaff(x, x.emp, 'status', 'disabled')], ['last_day', (x) => setStaff(x, x.emp, 'last_day', dayT(0))]].forEach(([k, f]) => {
    const x = setup('接上己'); x.sb.clockOutboxClaim_(nowT(1)); f(x);
    x.sb.clockOutboxDone_(x.jobId, DUP([R('E09', '接上己')]), nowT(2));
    ok(x.job().state === 'failed' && mapOf(x, x.emp).length === 0, 'AP ★離職／停用（' + k + '）→ 不接', x.job());
  });
  // 調店單撞同名：跟改版前完全一樣（帶不帶名冊都 failed、對照不動、不多問調店題），也不叫同步員去重讀名冊
  const moved = (prep) => {
    const t = setup('接上庚'); t.sb.clockOutboxClaim_(nowT(1)); t.sb.clockOutboxDone_(t.jobId, { ok: true, emp_id: 'E09' }, nowT(2));
    setStaff(t, t.emp, 'unit', 'mzt-js'); t.sb.clkAfterConfirm_(t.emp, 'mzt-gf', 'mzt-js', 'tester');
    t.jobId = lastJob(t, 'add').job_id;
    if (prep) prep(t);
    return t;
  };
  [['帶名冊', [R('J09', '接上庚')], null], ['沒帶名冊', undefined, null], ['新店本來就有本人的支援對照', [R('J09', '接上庚')], (t) => giveMap(t, t.emp, 'mztjs', 'J09', 'support')]].forEach(([label, roster, prep]) => {
    const t = moved(prep);
    const cl = t.sb.clockOutboxClaim_(nowT(1)).data.jobs.find((j) => j.job_id === t.jobId);
    const before = JSON.stringify([maps(t), t.props.CLOCK_TRANSFER_ASK || '']);
    const res = t.sb.clockOutboxDone_(t.jobId, DUP(roster), nowT(2));
    ok(cl && !('adopt' in cl), 'AP ★調店單（' + label + '）撿單不帶 adopt', cl);
    ok(res.ok && res.data.state === 'failed' && t.job().last_error === 'duplicate_name：本店已有在職同仁同名' && JSON.stringify([maps(t), t.props.CLOCK_TRANSFER_ASK || '']) === before, 'AP ★調店單（' + label + '）撞同名 → 照改版前 failed、不動對照、不問調店題', t.job());
    const al = post(t.sb, 'clockAlerts', {}, t.tok).data.outbox_failed.find((x) => x.job_id === t.jobId);
    ok(al && al.transfer === true, 'AP 失敗清單標出調店單（前端沿用原本的說明）', al);
  });
  // 非調店單才帶 adopt（同仁名單新增、總部在主店建打卡帳號）
  const n1 = setup('接上寅'); const c1 = n1.sb.clockOutboxClaim_(nowT(1)).data.jobs.find((j) => j.job_id === n1.jobId);
  n1.sb.clockOutboxDone_(n1.jobId, DUP(), nowT(2));
  const a1 = post(n1.sb, 'clockAlerts', {}, n1.tok).data.outbox_failed.find((x) => x.job_id === n1.jobId);
  n1.jobId = post(n1.sb, 'clockAddHome', { emp_no: n1.emp }, n1.tok).data.job_id;
  const c2 = n1.sb.clockOutboxClaim_(nowT(3)).data.jobs.find((j) => j.job_id === n1.jobId);
  ok(c1 && c1.adopt === true && c2 && c2.adopt === true && a1 && !('transfer' in a1), 'AP ★非調店的 add 單撿單帶 adopt、不標調店', { c1, c2, a1 });
  // 總部在主店建打卡帳號、但本人別家還有主店 → 不接、不降別家主店、不問調店題
  const n2 = setup('接上卯'); n2.run(); giveMap(n2, n2.emp, 'mztjs', 'J03', 'home');
  n2.jobId = post(n2.sb, 'clockAddHome', { emp_no: n2.emp }, n2.tok).data.job_id;
  const n2b = JSON.stringify([maps(n2), n2.props.CLOCK_TRANSFER_ASK || '']);
  n2.run([R('E09', '接上卯')]);
  ok(n2.job().state === 'failed' && n2.job().last_error.indexOf('別家主店') !== -1 && JSON.stringify([maps(n2), n2.props.CLOCK_TRANSFER_ASK || '']) === n2b, 'AP ★建主店帳號但別家已有主店 → 不接、不改主店', n2.job());
  // 總部用「排除候選」排掉的打卡帳號：這個帳號整個不自動接
  const dismiss = (x, store, eid) => {
    x.props.CLOCK_MAP_STATE = JSON.stringify({ candidates: [{ key: store + ':' + eid, name: '接上戊', entries: [{ store_code: store, emp_id: eid }] }], needs_hq: [], excluded: [] });
    ok(post(x.sb, 'clockCandidateDismiss', { candidate_key: store + ':' + eid }, x.tok).ok, 'AP 前置：排除候選 ' + store + ':' + eid);
  };
  neg('帳號被總部排除過', '總部排除過', one, (x) => dismiss(x, 'mztgf', 'E09'));
  const ex2 = setup('接上戊'); dismiss(ex2, 'mztjs', 'E09');
  ok(ex2.run(one).data.state === 'done', 'AP 排除的是別家店的同編號 → 不影響');
  // 排除清單讀壞 → 一律不自動接（fail closed），不丟例外
  const BAD = [['少右括號', '{"excluded":["mztgf:E09"]'], ['陣列', '["mztgf:E09"]'], ['空陣列', '[]'], ['數字', '5'], ['字串', '"mztgf:E09"'], ['null', 'null'], ['空白', '  '],
    ['excluded 是物件', '{"excluded":{"mztgf:E09":true}}'], ['excluded 是數字', '{"excluded":5}'], ['excluded 是字串', '{"excluded":"mztgf:E09"}'], ['excluded 是 false', '{"excluded":false}']];
  BAD.forEach(([label, raw]) => neg('排除清單讀壞（' + label + '）', '排除清單讀不出來', one, (x) => { x.props.CLOCK_MAP_STATE = raw; }));
  [['空字串', ''], ['沒有 excluded 欄', '{"candidates":[]}'], ['excluded 是 null', '{"excluded":null}'], ['excluded 空陣列', '{"excluded":[]}']].forEach(([label, raw]) => {
    const x = setup('接上戊'); x.props.CLOCK_MAP_STATE = raw;
    ok(x.run(one).data.state === 'done', 'AP 排除清單（' + label + '）＝沒有排除 → 照常接上', x.job());
  });
  // ---- 兩個主店的順序矩陣（本店 B＝mztjs，別家 A＝mztgf）----
  const homes = (x) => mapOf(x, x.emp).filter((m) => m.state === 'confirmed' && m.role === 'home').map((m) => m.store_code);
  const KINDS = { '一般新增單': { uid: 'u1' }, '在主店建帳號單': { uid: 'u1', demote_old: true }, '調店單': { demote_old: true } };
  const moveToB = (x) => { setStaff(x, x.emp, 'unit', 'mzt-js'); };
  const enqueue = (x, kind, store, eid, expect) => x.sb.clkEnqueue_({ kind, emp_no: x.emp, store_code: store, emp_id: eid || '', name: '接上戊',
    expect: Object.assign({ emp_no: x.emp, store_code: store }, expect) }, new Date(), {}).job_id;
  const cancel = (x, id) => { x.sb.clockOutboxDone_(id, { ok: false, error: 'not_found' }, nowT(1)); return post(x.sb, 'clockOutboxCancel', { job_id: id }, x.tok).ok; };
  const toState = (x, id, state, okResult) => {
    if (state === 'running') x.sb.clockOutboxClaim_(nowT(1));
    if (state === 'failed') x.sb.clockOutboxDone_(id, { ok: false, error: 'not_found' }, nowT(1));
    if (state === 'done') x.sb.clockOutboxDone_(id, okResult, nowT(1));
    if (state === 'cancelled') cancel(x, id);
  };
  const jobById = (x, id) => jobs(x).find((j) => j.job_id === id);
  // 本店走排班（A 路）或本店 add 單撞名（B 路）
  const tryB = (x, path) => {
    if (path === '排班') { const r = x.sb.clkHireLink_({ store: 'mztjs', emp_id: 'J09', name: '接上戊', by: '' }, new Date()); return { state: r.data.state, reason: r.data.reason || '' }; }
    const ah = post(x.sb, 'clockAddHome', { emp_no: x.emp }, x.tok);
    x.sb.clockOutboxDone_(ah.data.job_id, DUP([R('J09', '接上戊')]), nowT(2));
    const j = jobById(x, ah.data.job_id);
    return { state: j.state === 'done' ? 'linked' : j.state, reason: j.last_error };
  };
  const want = (path, got, exp) => exp === 'linked' ? got.state === 'linked'
    : got.state === (path === '排班' ? 'review' : 'failed') && got.reason.indexOf(path === '排班' ? exp : { other_add: '別家還有沒完成的建打卡單', has_home: '別家主店' }[exp]) !== -1;
  const fresh2 = () => { const x = setup('接上戊'); cancel(x, x.jobId); return x; };
  ['排班', 'add 單'].forEach((path) => {
    Object.keys(KINDS).forEach((kind) => {
      [['pending', 'other_add'], ['running', 'other_add'], ['failed', 'other_add'], ['done', 'has_home'], ['cancelled', 'linked']].forEach(([state, exp]) => {
        const x = fresh2();
        const id = enqueue(x, 'add', 'mztgf', '', KINDS[kind]);
        toState(x, id, state, { ok: true, emp_id: 'E09' });
        moveToB(x);
        const got = tryB(x, path);
        ok(jobById(x, id).state === state && want(path, got, exp) && homes(x).length <= 1, 'AP ★矩陣 別家' + kind + '×' + state + '×本店' + path + ' → ' + exp, { got, homes: homes(x), a: jobById(x, id) });
        // 之後別家那張單才成功（failed 按重試、pending／running 直接回填）：任何順序都只有一個主店，帳號有對照、不默默遺失
        if (state === 'failed') post(x.sb, 'clockOutboxRetry', { job_id: id }, x.tok);
        const lateRes = x.sb.clockOutboxDone_(id, { ok: true, emp_id: 'E09' }, nowT(9));
        // 已結束的單（done／cancelled）晚到的回填：回 already、單子狀態不變；主店是哪一家也要對（結案過的留本店，其他都是別家）
        const ended = state === 'cancelled' || state === 'done';
        ok(homes(x).join() === (state === 'cancelled' ? 'mztjs' : 'mztgf') && jobById(x, id).state === (ended ? state : 'done') && (lateRes.data.already === true) === ended,
          'AP ★矩陣 別家' + kind + '×' + state + '×本店' + path + ' 之後舊單成功 → 主店仍是' + (state === 'cancelled' ? '本店' : '別家') + (ended ? '、回 already' : ''), { homes: homes(x), lateRes, maps: mapOf(x, x.emp) });
      });
    });
    [['home', 'has_home'], ['support', 'linked']].forEach(([role, exp]) => {
      ['pending', 'running', 'failed', 'done', 'cancelled'].forEach((state) => {
        const x = fresh2(); giveMap(x, x.emp, 'mztgf', 'E09', role);
        const id = enqueue(x, 'deactivate', 'mztgf', 'E09', { map: 'mztgf:E09', state: 'confirmed', staff: 'active' });
        toState(x, id, state, { ok: true });
        moveToB(x);
        const got = tryB(x, path);
        ok(jobById(x, id).state === state && want(path, got, exp) && homes(x).length === 1, 'AP ★矩陣 別家停用單（' + role + '）×' + state + '×本店' + path + ' → ' + exp, { got, homes: homes(x), a: jobById(x, id) });
      });
    });
  });
  // 審查情境原樣：A 店新增單未完成 → 改到 B 店 → 排班頁新增 → A 店單才回填
  const rv = setup('接上戊'); setStaff(rv, rv.emp, 'unit', 'mzt-js'); rv.sb.clkAfterConfirm_(rv.emp, 'mzt-gf', 'mzt-js', 'tester');
  rv.sb.clockOutboxClaim_(nowT(1));
  const rvLink = rv.sb.clkHireLink_({ store: 'mztjs', emp_id: 'J09', name: '接上戊', by: '' }, new Date());
  rv.sb.clockOutboxDone_(rv.jobId, { ok: true, emp_id: 'E09' }, nowT(2));
  ok(rvLink.data.reason === 'other_add' && homes(rv).join() === 'mztgf', 'AP ★A 店舊單晚回填 → 只有一個主店', { rvLink, maps: mapOf(rv, rv.emp) });
  // 本店支援對照＋該帳號有沒完成的停用單 → 不升主店
  ['pending', 'running'].forEach((state) => {
    const x = setup('接上戊'); giveMap(x, x.emp, 'mztgf', 'E09', 'support');
    const id = enqueue(x, 'deactivate', 'mztgf', 'E09', { map: 'mztgf:E09', state: 'confirmed', staff: 'active' });
    if (state === 'running') setCell(x, 'clock_outbox', jobs(x).findIndex((j) => j.job_id === id), 'state', 'running');
    const before = JSON.stringify(maps(x));
    const link = x.sb.clkHireLink_({ store: 'mztgf', emp_id: 'E09', name: '接上戊', by: '' }, new Date());
    x.sb.clockOutboxDone_(x.jobId, DUP(one), nowT(2));
    ok(link.data.reason === 'job_open' && x.job().state === 'failed' && x.job().last_error.indexOf('停用單') !== -1 && JSON.stringify(maps(x)) === before, 'AP ★支援對照＋停用單 ' + state + ' → 不升主店', { link, job: x.job(), maps: mapOf(x, x.emp) });
  });
  // 上游訊息很長：自動接失敗的原因要留得住
  const lg = setup('接上戊'); lg.sb.clockOutboxClaim_(nowT(1));
  lg.sb.clockOutboxDone_(lg.jobId, { ok: false, error: 'duplicate_name', message: '上'.repeat(300), roster: [R('E09', '接上戊'), R('E10', '接上戊')] }, nowT(2));
  ok(lg.job().last_error.length === 200 && lg.job().last_error.indexOf('duplicate_name：上') === 0 && lg.job().last_error.endsWith('（沒有自動接上：同名兩位以上）'), 'AP ★長訊息先截上游、保留原因', lg.job().last_error);
  // 讀不到名冊的暫時性錯誤：會自動重試，不是永久失敗
  const w = setup('接上辛'); w.sb.clockOutboxClaim_(nowT(1));
  w.sb.clockOutboxDone_(w.jobId, { ok: false, error: 'dup_roster_unread', message: '打卡名冊已有同名帳號，但名冊這次讀不到' }, nowT(2));
  ok(w.job().state === 'pending' && w.job().tries === 1 && w.job().next_at !== '', 'AP 名冊讀不到 → 排自動重試');
  // 權限沒放寬：計時同仁不能新增、店長不能用「在主店建打卡帳號」
  const pt = claimApprove(a, '接計時', 'pt-ap-pw-01', MZT_GF('pt'));
  ok(post(a.sb, 'staffCreateByUnit', { name: '亂加', title: 'pt', hire_date: dayT(0), phone: '0933000333' }, pt.token).code === 'no_perm' && post(a.sb, 'clockAddHome', { emp_no: a.emp }, a.mgr.token).code === 'no_perm', 'AP ★權限不變：計時不能新增同仁、店長不能替人建主店帳號');
  ok(post(a.sb, 'clkAdoptDup_', {}, a.tok).ok === false && post(a.sb, 'clkHireLink_', {}, a.tok).ok === false && a.sb.CODE_ALLOWED_ACTIONS.every((x) => x.indexOf('clk') !== 0), 'AP 內部函式對外打不到');
})();

// ============================================================
// OH 一個人只有一個生效主店（2026-12-31）：一般 add 單晚成功、本人已有別家主店 → 留成待總部確認
// A 店＝mztgf（帳號 E09）、B 店＝mztjs（帳號 J09）
// ============================================================
(() => {
  const A = 'mztgf', B = 'mztjs';
  const setup = (name) => {
    const x = fresh();
    x.mgr = claimApprove(x, '獨店長', 'mgr-oh-pw-01', MZT_GF('sm'));
    giveMap(x, x.mgr.emp, A, 'E01', 'home');
    const c = post(x.sb, 'staffCreateByUnit', { name: name || '獨主甲', title: 'pt', hire_date: dayT(0), phone: '0933000111' }, x.mgr.token);
    x.emp = c.data.emp_no; x.a = c.data.job_id;
    return x;
  };
  const jobById = (x, id) => jobs(x).find((j) => j.job_id === id);
  const homes = (x) => mapOf(x, x.emp).filter((m) => m.state === 'confirmed' && m.role === 'home').map((m) => m.store_code).join();
  const at = (x, store) => mapOf(x, x.emp, store).map((m) => [m.emp_id, m.role, m.state].join(' ')).join('、');
  const ask = (x) => JSON.parse(x.props.CLOCK_TRANSFER_ASK || '{"items":[]}').items.map((i) => i.store_code).join();
  const claim = (x) => x.sb.clockOutboxClaim_(nowT(1));
  const done = (x, id, eid, over) => x.sb.clockOutboxDone_(id, Object.assign({ ok: true, emp_id: eid }, over), nowT(2));
  const fail = (x, id) => x.sb.clockOutboxDone_(id, { ok: false, error: 'not_found' }, nowT(2));
  const retry = (x, id) => post(x.sb, 'clockOutboxRetry', { job_id: id }, x.tok);
  const decide = (x, store, eid, over, tok) => post(x.sb, 'clockMapDecide', Object.assign({ store_code: store, emp_id: eid, decision: 'confirm' }, over), tok || x.tok);
  // 店長登入營運系統拿到的考勤名單（真的 storeIdent_）裡，有哪些是這個人的打卡帳號
  const reviewed = (x) => {
    x.props.STORE_SSO_UNITS = 'mzt-gf,mzt-js';
    const t = x.sb.storeIdent_(x.mgr.emp).att;
    return ['people', 'req_people', 'view_people'].map((k) => k + ':' + (t[k] || []).filter((p) => p.sub === x.emp).map((p) => p.clock + ':' + p.emp_id).join()).join(' ');
  };
  const hqHomeB = (x) => decide(x, B, 'J09', { emp_no: x.emp, role: 'home' });
  const plainB = (x) => x.sb.clkEnqueue_({ kind: 'add', emp_no: x.emp, store_code: B, name: '獨主甲', expect: { emp_no: x.emp, store_code: B, uid: 'u1' } }, new Date(), {}).job_id;
  const addHomeB = (x) => { setStaff(x, x.emp, 'unit', 'mzt-js'); return post(x.sb, 'clockAddHome', { emp_no: x.emp }, x.tok).data.job_id; };
  // 待確認的那一筆：總部首頁件數、打卡對照清單都看得到，而且還不是生效對照（考勤核定名單只看生效）
  const seen = (x, store, eid) => {
    const l = post(x.sb, 'clockMapList', {}, x.tok).data, al = post(x.sb, 'clockAlerts', {}, x.tok).data;
    return l.suggested.some((m) => m.emp_no === x.emp && m.store_code === store && m.emp_id === eid && m.role === 'support') &&
      al.pending_confirm.items.some((m) => m.emp_no === x.emp && m.store_code === store && m.emp_id === eid) &&
      !l.confirmed.some((m) => m.emp_no === x.emp && m.store_code === store);
  };
  const PEND_A = 'E09 support suggested';
  const held = (x, label, home, store, eid) => ok(homes(x) === home && at(x, store) === eid + ' support suggested' && seen(x, store, eid),
    'OH ★' + label + ' → 主店仍是 ' + home + '、' + store + ' 帳號留待總部確認', { homes: homes(x), maps: mapOf(x, x.emp) });

  // 順序 1：A 單未完成 → 總部手動確認 B 主店 → A 單才成功
  [['pending', () => {}], ['running', claim], ['failed 按重試', (x) => { claim(x); fail(x, x.a); }]].forEach(([label, prep]) => {
    const x = setup(); prep(x);
    ok(hqHomeB(x).ok && homes(x) === B, 'OH 前置：總部手動確認 B 主店（A 單 ' + label + '）');
    if (jobById(x, x.a).state === 'failed') retry(x, x.a);
    const r = done(x, x.a, 'E09');
    held(x, '順序1 A 單 ' + label + ' → 手動確認 B → A 成功', B, A, 'E09');
    ok(r.ok && r.data.state === 'done' && r.data.emp_id === 'E09' && jobById(x, x.a).emp_id === 'E09' && ask(x) === '', 'OH ★打卡端的單照樣算完成、記下打卡編號、不問調店題', r);
    // 回填重送兩次：不重複建、不改任何東西；同步員也撿不到這張單
    const before = JSON.stringify(maps(x));
    const again = [done(x, x.a, 'E09'), done(x, x.a, 'E09')];
    ok(again.every((g) => g.ok && g.data.already === true && g.data.state === 'done') && JSON.stringify(maps(x)) === before && !x.sb.clockOutboxClaim_(nowT(999)).data.jobs.some((j) => j.job_id === x.a), 'OH ★回填重送兩次 → already、對照不變、不再重送', again);
  });
  // 順序 2：A 單 failed → 在 B 店建主店帳號成功 → A 單重試成功
  (() => {
    const x = setup(); claim(x); fail(x, x.a);
    const b = addHomeB(x);
    ok(done(x, b, 'J09').data.state === 'done' && homes(x) === B, 'OH 前置：在 B 店建主店帳號成功');
    ok(retry(x, x.a).ok, 'OH 前置：A 單按重試');
    ok(done(x, x.a, 'E09').data.state === 'done', 'OH ★順序2 A 單算完成');
    held(x, '順序2 A 失敗 → 建 B 主店帳號 → A 重試成功', B, A, 'E09');
  })();
  // 兩張一般 add 單都未完成、先後成功：先成功的是主店
  (() => {
    const x = setup(), b = plainB(x);
    done(x, x.a, 'E09'); done(x, b, 'J09');
    held(x, '兩張一般單 A 先 B 後', A, B, 'J09');
    const y = setup(), b2 = plainB(y);
    done(y, b2, 'J09'); done(y, y.a, 'E09');
    held(y, '兩張一般單 B 先 A 後', B, A, 'E09');
  })();
  // A 成功後才手動確認 B：指名主店 → 照舊提示先處理；不指名 → 支援。A 都還是主店
  (() => {
    const x = setup(); done(x, x.a, 'E09');
    ok(hqHomeB(x).code === 'home_exists' && homes(x) === A && at(x, B) === '', 'OH ★A 成功後手動確認 B 為主店 → home_exists、什麼都沒寫');
    setStaff(x, x.emp, 'unit', 'mzt-js');   // 單位已改 B：預設推算是主店，也不搶
    ok((decide(x, B, 'J09', { emp_no: x.emp }).data || {}).role === 'support' && homes(x) === A, 'OH ★A 成功後手動確認 B（不指名）→ 支援、主店仍是 A');
  })();
  // B 主店只是待確認（不是 confirmed）→ A 照常成為主店；B 之後不能變第二個
  (() => {
    const x = setup(); giveMap(x, x.emp, B, 'J09', 'home', { state: 'suggested', source: 'name_match' });
    done(x, x.a, 'E09');
    ok(homes(x) === A && at(x, A) === 'E09 home confirmed', 'OH ★B 主店是待確認 → A 照常建主店', mapOf(x, x.emp));
    ok(hqHomeB(x).code === 'home_exists' && homes(x) === A, 'OH ★再確認 B 為主店 → home_exists、主店仍是 A');
  })();
  // 本人已停用：主店不動、A 帳號留待確認、立刻補停用單，而且那張停用單真的送得出去
  (() => {
    const x = setup(); claim(x); hqHomeB(x); setStaff(x, x.emp, 'status', 'disabled');
    done(x, x.a, 'E09');
    held(x, '本人已停用', B, A, 'E09');
    const off = jobs(x).filter((j) => j.kind === 'deactivate' && j.store_code === A && j.emp_id === 'E09');
    const c = x.sb.clockOutboxClaim_(nowT(5)).data;
    ok(off.length === 1 && c.jobs.some((j) => j.job_id === off[0].job_id), 'OH ★已停用的人：A 店帳號補一張停用單、送前重驗不會被取消', { off, c });
    x.sb.clockOutboxDone_(off[0].job_id, { ok: true }, nowT(3));
    ok(mapOf(x, x.emp, A)[0].roster_active === 'FALSE' && homes(x) === B, 'OH 停用單完成 → A 店帳號標停用', mapOf(x, x.emp, A));
  })();
  // 總部主動的動作不變：調店單、在主店建帳號 → 新店成主店、舊店降支援並問調店題
  (() => {
    const x = setup(); done(x, x.a, 'E09');
    setStaff(x, x.emp, 'unit', 'mzt-js'); x.sb.clkAfterConfirm_(x.emp, 'mzt-gf', 'mzt-js', 'tester');
    done(x, lastJob(x, 'add').job_id, 'J09');
    ok(homes(x) === B && at(x, A) === 'E09 support confirmed' && ask(x) === A, 'OH ★調店單成功 → 主店改 B、A 降支援、問調店題（不變）', mapOf(x, x.emp));
    const y = setup(); done(y, y.a, 'E09'); done(y, addHomeB(y), 'J09');
    ok(homes(y) === B && at(y, A) === 'E09 support confirmed' && ask(y) === A, 'OH ★在主店建帳號成功 → 主店改 B、A 降支援、問調店題（不變）', mapOf(y, y.emp));
    const z = setup(); done(z, z.a, 'E09');
    ok(homes(z) === A && at(z, A) === 'E09 home confirmed' && mapOf(z, z.emp, A)[0].source === 'created', 'OH ★沒有別家主店 → 照常建主店（不變）');
  })();
  // A 店那一列已經存在：生效支援不動、待確認維持待確認、被退回的不復活（首頁列「對照被退回」）
  [['confirmed', 'support confirmed'], ['suggested', 'support suggested'], ['rejected', 'support rejected']].forEach(([state, exp]) => {
    const x = setup(); hqHomeB(x); giveMap(x, x.emp, A, 'E09', 'support', { state, source: 'name_match', roster_active: '' });
    const r = done(x, x.a, 'E09');
    ok(r.data.state === 'done' && homes(x) === B && at(x, A) === 'E09 ' + exp && mapOf(x, x.emp, A)[0].roster_active === 'TRUE', 'OH ★A 店已有 ' + state + ' 列 → 狀態不變、主店仍是 B', mapOf(x, x.emp));
    if (state === 'rejected') ok(post(x.sb, 'clockAlerts', {}, x.tok).data.unmapped.some((u) => u.emp_id === 'E09' && u.reason === 'rejected'), 'OH ★被退回的帳號：總部首頁仍看得到');
  });
  // 那一列原本是系統猜的主店（待確認）→ 改成待確認支援，按「對」才不會被擋
  (() => {
    const x = setup(); giveMap(x, x.emp, A, 'E09', 'home', { state: 'suggested', source: 'name_match' }); hqHomeB(x); done(x, x.a, 'E09');
    held(x, 'A 店原本是待確認主店', B, A, 'E09');
    ok((decide(x, A, 'E09').data || {}).role === 'support' && homes(x) === B, 'OH ★之後總部按「對」→ 支援，不會被 home_exists 擋');
  })();
  // 打卡端回的帳號已停用：照實寫
  (() => {
    const x = setup(); hqHomeB(x); done(x, x.a, 'E09', { active: false });
    ok(at(x, A) === PEND_A && mapOf(x, x.emp, A)[0].roster_active === 'FALSE' && homes(x) === B, 'OH 打卡端帳號已停用 → 照實寫停用、仍待確認');
  })();
  // 總部用現有按鈕處理那筆待確認：對／改成主店／不對／直接指名主店
  const pend = () => { const x = setup(); hqHomeB(x); done(x, x.a, 'E09'); return x; };
  (() => {
    const x = pend();
    ok((decide(x, A, 'E09').data || {}).role === 'support' && homes(x) === B && at(x, A) === 'E09 support confirmed', 'OH ★總部按「對」→ 支援、主店仍是 B');
    ok(post(x.sb, 'clockSetHome', { emp_no: x.emp, store_code: A }, x.tok).ok && homes(x) === A && at(x, B) === 'J09 support confirmed', 'OH ★再按「設為主店」→ 主店改 A、B 降支援，不會兩個');
    const y = pend();
    ok(decide(y, A, 'E09', { decision: 'reject' }).ok && homes(y) === B && at(y, A) === 'E09 support rejected', 'OH ★總部按「不對」→ 退回、主店仍是 B');
    const z = pend();
    ok(decide(z, A, 'E09', { emp_no: z.emp, role: 'home' }).code === 'home_exists' && homes(z) === B && at(z, A) === PEND_A, 'OH ★直接指名主店 → 提示先處理原主店、什麼都沒改');
  })();
  // 這種待確認只給總部（主管 2026-12-31 決定）；姓名猜的那種店長照舊能決定，但只能確認成支援，不能變主店、不能指定主店
  (() => {
    const x = pend();
    const l = post(x.sb, 'clockMapList', {}, x.mgr.token).data;
    ok(l.confirmed.length === 0 && l.suggested.length === 0, 'OH ★A 店長：看不到只給總部的這筆待確認', l);
    ok(decide(x, A, 'E09', { role: 'home' }, x.mgr.token).code === 'no_perm' && homes(x) === B && at(x, A) === PEND_A, 'OH ★A 店長帶主店去確認 → no_perm、對照不變', mapOf(x, x.emp));
    const z = setup(); hqHomeB(z); giveMap(z, z.emp, A, 'E09', 'support', { state: 'suggested', source: 'name_match' });
    ok((decide(z, A, 'E09', { role: 'home' }, z.mgr.token).data || {}).role === 'support' && homes(z) === B, 'OH ★姓名猜的：A 店長帶主店去確認 → 只會是支援、主店仍是 B', mapOf(z, z.emp));
    const y = pend();
    ok(post(y.sb, 'clockSetHome', { emp_no: y.emp, store_code: A }, y.mgr.token).code === 'no_perm' && homes(y) === B, 'OH ★A 店長不能指定主店');
  })();
  // 每日同步／重算主店：待確認那筆不搶主店
  (() => {
    const x = pend();
    x.sb.clockRosterApply_(A, [rosterRow('E09', '獨主甲', { last_punch: dayT(0) }), rosterRow('E01', '獨店長')], null, nowT(3)); x.sb.clockDailyApply_(dayT(0));
    held(x, '隔日同步＋重算', B, A, 'E09');
  })();
  // 單位沒有打卡店的人，主店靠最近打卡推斷：待確認那筆就算打卡較新，也不能把生效主店擠掉（變成沒有主店）；確認後才照推斷換
  (() => {
    const x = pend(); setStaff(x, x.emp, 'unit', '');
    const sync = () => { x.sb.clockRosterApply_(A, [rosterRow('E09', '獨主甲', { last_punch: dayT(0) }), rosterRow('E01', '獨店長')], null, nowT(3)); return x.sb.clockDailyApply_(dayT(0)); };
    sync();
    held(x, '單位空白、A 店打卡較新，隔日重算', B, A, 'E09');
    decide(x, A, 'E09'); sync();
    ok(homes(x) === A && at(x, B) === 'J09 support confirmed', 'OH 確認之後 → 照推斷換主店，仍只有一個', mapOf(x, x.emp));
  })();
  // ---- 待確認但確實是本人 add 單建出來的帳號：離職／停用要跟生效對照一樣自動停；別種待確認、被退回的不停 ----
  const offJobs = (x, eid) => jobs(x).filter((j) => j.kind === 'deactivate' && j.store_code === A && j.emp_id === (eid || 'E09'));
  const active = (x) => post(x.sb, 'staffSetActive', { emp_no: x.emp, active: false }, x.tok);
  const leave = (x) => { setStaff(x, x.emp, 'last_day', dayT(-1)); return x.sb.clockDailyApply_(dayT(0)); };
  const finish = (x, id) => { const c = x.sb.clockOutboxClaim_(nowT(5)).data.jobs.some((j) => j.job_id === id); x.sb.clockOutboxDone_(id, { ok: true }, nowT(6)); return c; };
  [['停用', active], ['離職日過了的每日連動', leave]].forEach(([label, stop]) => {
    const x = pend(); ok(stop(x).ok, 'OH 前置：' + label);
    const off = offJobs(x);
    ok(off.length === 1 && jobs(x).some((j) => j.kind === 'deactivate' && j.store_code === B), 'OH ★' + label + ' → 待確認的本人帳號也開停用單（B 主店照舊也開）', jobs(x));
    ok(off.length === 1 && finish(x, off[0].job_id) && mapOf(x, x.emp, A)[0].roster_active === 'FALSE' && at(x, A) === PEND_A && homes(x) === B, 'OH ★' + label + '：停用單送得出去、做完標停用、仍是待確認、主店仍是 B', mapOf(x, x.emp));
    x.sb.clockDailyApply_(dayT(0));
    ok(offJobs(x).length === 1, 'OH ' + label + '：隔天對帳不重複開單');
    // 恢復在職：總部復職時列得出來、勾了就恢復
    const pv = post(x.sb, 'staffReinstate', { emp_no: x.emp, preview: true, accounts: [] }, x.tok);
    const re = post(x.sb, 'staffReinstate', { emp_no: x.emp, accounts: [{ store_code: A, emp_id: 'E09' }] }, x.tok);
    const on = jobs(x).find((j) => j.kind === 'reactivate' && j.store_code === A);
    ok(pv.data.maps.some((m) => m.store_code === A && m.emp_id === 'E09') && re.ok && on && finish(x, on.job_id) && mapOf(x, x.emp, A)[0].roster_active === 'TRUE' && at(x, A) === PEND_A && homes(x) === B, 'OH ★' + label + '後復職 → 列得出 A 店、勾了恢復打卡；仍待確認、主店仍是 B', { pv, re, maps: mapOf(x, x.emp) });
  });
  // 停用單漏開（例：停用時沒開成）→ 每日對帳補
  (() => {
    const x = pend(); setStaff(x, x.emp, 'status', 'disabled'); x.sb.clockDailyApply_(dayT(0));
    ok(offJobs(x).length === 1, 'OH ★每日對帳會補開待確認本人帳號的停用單');
  })();
  // 開單後、送出前總部按了「對」→ 停用單／恢復單照送，不因待確認變生效而取消
  (() => {
    const x = pend(); active(x); decide(x, A, 'E09');
    ok(finish(x, offJobs(x)[0] && offJobs(x)[0].job_id) && mapOf(x, x.emp, A)[0].roster_active === 'FALSE', 'OH ★停用單送出前按「對」→ 照送、標停用', mapOf(x, x.emp));
  })();
  // 不可以停到別人的：系統用姓名猜的待確認、同店同名另一人的猜測列、被按過「不對」的、別人的 add 單
  [['姓名猜的', 'name_match', false], ['來源寫 created 但沒有對應完成的 add 單', 'created', false], ['add 單是別的打卡編號', 'created', true]].forEach(([label, source, run]) => {
    [['停用', active], ['離職', leave]].forEach(([sl, stop]) => {
      const x = setup(); hqHomeB(x); if (run) done(x, x.a, 'E09');
      giveMap(x, x.emp, A, 'E10', 'support', { state: 'suggested', source, roster_active: 'TRUE' });
      stop(x); x.sb.clockDailyApply_(dayT(0));
      ok(offJobs(x, 'E10').length === 0 && offJobs(x).length === (run ? 1 : 0), 'OH ★' + label + '待確認 × ' + sl + ' → 不自動停', jobs(x));
    });
  });
  (() => {
    const x = pend(), other = post(x.sb, 'staffCreateByUnit', { name: '獨主乙', title: 'pt', hire_date: dayT(0), phone: '0933000222' }, x.mgr.token).data.emp_no;
    setStaff(x, other, 'name', '獨主甲'); giveMap(x, other, A, 'E11', 'home', { state: 'suggested', source: 'name_match', roster_active: 'TRUE' });
    active(x); x.sb.clockDailyApply_(dayT(0));
    ok(offJobs(x).length === 1 && offJobs(x, 'E11').length === 0 && mapOf(x, other, A)[0].state === 'suggested', 'OH ★同店同名另一人的猜測列不受影響');
    setStaff(x, other, 'status', 'disabled'); x.sb.clockDailyApply_(dayT(0));
    ok(offJobs(x, 'E11').length === 0, 'OH ★另一人自己停用 → 他的猜測列照舊不自動停');
    const r = pend(); decide(r, A, 'E09', { decision: 'reject' }); active(r); r.sb.clockDailyApply_(dayT(0));
    ok(offJobs(r).length === 0 && at(r, A) === 'E09 support rejected', 'OH ★按過「不對」的 → 維持現狀，不自動停');
  })();

  // ---- 待確認期間，主店決定改到 A 店：直接接上這筆本人的帳號（改動前這列已生效，一步就完成）----
  const moveA = (x) => { setStaff(x, x.emp, 'unit', 'mzt-gf'); return x.sb.clkAfterConfirm_(x.emp, 'mzt-js', 'mzt-gf', 'tester'); };
  const addA = (x) => { setStaff(x, x.emp, 'unit', 'mzt-gf'); return post(x.sb, 'clockAddHome', { emp_no: x.emp }, x.tok); };
  [['調到 A 店', moveA], ['按「在主店建打卡帳號」', addA]].forEach(([label, go]) => {
    const x = pend(), n0 = jobs(x).filter((j) => j.kind === 'add').length;
    const r = go(x), al = post(x.sb, 'clockAlerts', {}, x.tok).data;
    ok(r && !r.error && homes(x) === A && at(x, A) === 'E09 home confirmed' && at(x, B) === 'J09 support confirmed' && ask(x) === B, 'OH ★待確認期間' + label + ' → 直接接上、主店改 A、B 降支援並問調店題', { r, maps: mapOf(x, x.emp) });
    ok(jobs(x).filter((j) => j.kind === 'add').length === n0 && al.outbox_failed.length === 0 && al.no_home_map.indexOf(x.emp) === -1 && al.pending_confirm.items.every((m) => m.emp_no !== x.emp), 'OH ★' + label + '：不多開單、沒有失敗單、首頁沒有殘留', al);
    // 姓名猜的待確認列不直接接上：照舊開單
    const y = setup(); hqHomeB(y); y.sb.clockOutboxDone_(y.a, { ok: false, error: 'not_found' }, nowT(1)); post(y.sb, 'clockOutboxCancel', { job_id: y.a }, y.tok);
    giveMap(y, y.emp, A, 'E09', 'support', { state: 'suggested', source: 'name_match', roster_active: 'TRUE' });
    go(y);
    const j = lastJob(y, 'add');
    ok(j.state === 'pending' && at(y, A) === PEND_A && homes(y) === B, 'OH ★姓名猜的待確認 × ' + label + ' → 照舊開單、不直接生效', { j, maps: mapOf(y, y.emp) });
    // 打卡端回同名：單子失敗、原主店不變；之後按「對」→「設為主店」走得完
    y.sb.clockOutboxDone_(j.job_id, { ok: false, error: 'duplicate_name', message: '本店已有在職同仁同名', roster: [rosterRow('E09', '獨主甲')] }, nowT(2));
    ok(jobById(y, j.job_id).state === 'failed' && jobById(y, j.job_id).last_error.indexOf('duplicate_name') === 0 && homes(y) === B, 'OH ★' + label + '遇同名 → 單子失敗有訊息、原主店不變', jobById(y, j.job_id));
    ok(decide(y, A, 'E09').ok && post(y.sb, 'clockSetHome', { emp_no: y.emp, store_code: A }, y.tok).ok && homes(y) === A && post(y.sb, 'clockOutboxCancel', { job_id: j.job_id }, y.tok).ok, 'OH ★' + label + '失敗後按「對」→「設為主店」→ 結案，走得完');
  });
  (() => {
    const x = pend(); setStaff(x, x.emp, 'unit', 'mzt-gf');
    ok(post(x.sb, 'clockAddHome', { emp_no: x.emp }, x.mgr.token).code === 'no_perm' && at(x, A) === PEND_A, 'OH ★A 店長不能用「在主店建打卡帳號」把待確認變主店');
  })();
  // ---- 驗收第一輪補的（2026-12-31）----
  // 按過「不對」在 add 單回填之前：回填後仍是退回、不開停用單、單子完成；總部首頁看得到（本人已停用也看得到）
  const rejectFirst = (x) => { giveMap(x, x.emp, A, 'E09', 'support', { state: 'suggested', source: 'name_match', roster_active: 'TRUE' }); return decide(x, A, 'E09', { decision: 'reject' }); };
  const rejSeen = (x) => post(x.sb, 'clockAlerts', {}, x.tok).data.unmapped.some((u) => u.emp_id === 'E09' && u.reason === 'rejected');
  [['有別家主店', hqHomeB, B], ['沒有別家主店', () => {}, '']].forEach(([hl, home, exp]) => {
    [['在職', () => {}], ['已停用', active], ['離職日已過', leave]].forEach(([sl, stop]) => {
      const x = setup(); claim(x); x.sb.clockOutboxDone_(x.a, { ok: false, error: 'timeout' }, nowT(2));
      home(x); ok(rejectFirst(x).ok, 'OH 前置：回填前按「不對」'); stop(x);
      const r = done(x, x.a, 'E09'); x.sb.clockDailyApply_(dayT(0));
      ok(r.ok && r.data.state === 'done' && at(x, A) === 'E09 support rejected' && offJobs(x).length === 0 && homes(x) === exp && rejSeen(x), 'OH ★回填前按過「不對」×' + hl + '×' + sl + ' → 仍退回、不開停用單、單子完成、首頁有提醒', { r, maps: mapOf(x, x.emp), off: offJobs(x) });
    });
  });
  // 總部換主店的單（demote_old）也一樣：新店那列被退回過 → 不復活、也不把原主店降掉
  (() => {
    const x = setup(); done(x, x.a, 'E09'); const id = addHomeB(x);
    giveMap(x, x.emp, B, 'J09', 'support', { state: 'rejected', source: 'name_match', roster_active: 'TRUE' });
    done(x, id, 'J09');
    ok(homes(x) === A && at(x, B) === 'J09 support rejected' && ask(x) === '' && jobById(x, id).state === 'done', 'OH ★在主店建帳號回填前按過「不對」→ 不復活、原主店不降', mapOf(x, x.emp));
  })();
  // 認領（單位從空變有值）：目標店只有待確認 → 原生效主店不動；有生效對照 → 照舊改
  const claimA = (x) => { setStaff(x, x.emp, 'unit', 'mzt-gf'); return x.sb.clkAfterConfirm_(x.emp, '', 'mzt-gf', 'tester'); };
  ['home', 'support'].forEach((role) => {
    const x = setup(); hqHomeB(x); setStaff(x, x.emp, 'unit', '');
    giveMap(x, x.emp, A, 'E09', role, { state: 'suggested', source: 'name_match' });
    claimA(x); x.sb.clockDailyApply_(dayT(0));
    ok(homes(x) === B && mapOf(x, x.emp, A)[0].state === 'suggested', 'OH ★認領 A、A 只有待確認（' + role + '）→ 主店仍是 B、A 仍待確認', mapOf(x, x.emp));
    ok((decide(x, A, 'E09').data || {}).role === 'support' && homes(x) === B && post(x.sb, 'clockSetHome', { emp_no: x.emp, store_code: A }, x.tok).ok && homes(x) === A, 'OH ★之後總部按「對」→「設為主店」走得完', mapOf(x, x.emp));
    const y = setup(); hqHomeB(y); setStaff(y, y.emp, 'unit', ''); giveMap(y, y.emp, A, 'E09', role === 'home' ? 'support' : role, {});
    claimA(y);
    ok(homes(y) === A && at(y, B) === 'J09 support confirmed', 'OH 認領 A、A 已有生效對照 → 照舊改主店 A、B 降支援');
    const z = setup(); setStaff(z, z.emp, 'unit', ''); giveMap(z, z.emp, B, 'J09', 'home', { state: 'suggested', source: 'name_match' }); giveMap(z, z.emp, A, 'E09', 'support', { state: 'suggested', source: 'name_match' });
    claimA(z);
    ok(at(z, A) === 'E09 home suggested' && at(z, B) === 'J09 support suggested', 'OH 認領 A、都還待確認（沒有生效主店）→ 照舊改 role');
  });
  (() => {
    const x = pend(); setStaff(x, x.emp, 'unit', ''); claimA(x); x.sb.clockDailyApply_(dayT(0));
    ok(homes(x) === B && at(x, A) === PEND_A && ask(x) === '', 'OH ★認領 A、A 是確定本人的待確認帳號 → 主店仍是 B、A 仍待確認（由總部決定）', mapOf(x, x.emp));
  })();
  // 待確認列原本就猜成主店、本人別家已有生效主店：店長按「對」照舊被擋（不能自己變成看得到、核得到的人）；總部沒指名 → 支援；總部指名主店 → 擋
  (() => {
    const guessHome = () => { const x = setup(); hqHomeB(x); giveMap(x, x.emp, A, 'E09', 'home', { state: 'suggested', source: 'name_match' }); return x; };
    const x = guessHome(), before = JSON.stringify(mapOf(x, x.emp)), r = decide(x, A, 'E09', {}, x.mgr.token);
    ok(r.code === 'home_exists' && JSON.stringify(mapOf(x, x.emp)) === before && !reviewed(x).includes('E09'), 'OH ★猜成主店、別家已有主店 × 店長按「對」→ home_exists、對照不變、A 店核定名單不含此人', { r, maps: mapOf(x, x.emp), s: reviewed(x) });
    ok(decide(x, A, 'E09', { emp_no: x.emp, role: 'support' }, x.mgr.token).ok === false && JSON.stringify(mapOf(x, x.emp)) === before, 'OH ★同上 × 店長自己帶 role=support → 一樣不行、對照不變');
    ok(decide(x, A, 'E09', { role: 'home' }).code === 'home_exists' && JSON.stringify(mapOf(x, x.emp)) === before, 'OH 同上 × 總部指名主店 → home_exists');
    ok((decide(x, A, 'E09').data || {}).role === 'support' && at(x, A) === 'E09 support confirmed' && homes(x) === B && reviewed(x).includes('people:mztgf:E09'), 'OH ★同上 × 總部沒指名 → 支援、主店不變；這時才進 A 店核定名單', reviewed(x));
    const y = setup(); hqHomeB(y); giveMap(y, y.emp, A, 'E09', 'support', { state: 'suggested', source: 'name_match' });
    ok((decide(y, A, 'E09', {}, y.mgr.token).data || {}).role === 'support', 'OH 本來就猜成支援 × 店長按「對」→ 支援（同改動前）');
  })();
  // 被退回、本人又已停用：總部首頁多這一筆提醒，店長那邊的件數跟改動前一樣（不列）
  (() => {
    const x = setup(); hqHomeB(x); rejectFirst(x); active(x);
    const m = post(x.sb, 'clockAlerts', {}, x.mgr.token).data, h = post(x.sb, 'clockAlerts', {}, x.tok).data;
    ok(h.counts.rejected_active === 1 && rejSeen(x) && m.counts.rejected_active === 0 && !m.unmapped.length, 'OH ★被退回＋本人已停用 → 只有總部首頁多提醒，店長件數不變', { h: h.counts, m: m.counts });
  })();
  // failed 單因調店重排後、還沒送出本人就停用：不送（不替停用的人建帳號），退回 failed，首頁提醒不消失（同改動前）
  (() => {
    const x = setup(); claim(x); fail(x, x.a); hqHomeB(x); setStaff(x, x.emp, 'unit', 'mzt-js'); moveA(x); active(x);
    const c = x.sb.clockOutboxClaim_(nowT(3)).data;
    ok(!c.jobs.some((j) => j.job_id === x.a) && jobById(x, x.a).state === 'failed' && post(x.sb, 'clockAlerts', {}, x.tok).data.outbox_failed.some((j) => j.job_id === x.a), 'OH ★failed 單調店重排 → 本人停用 → 不送、退回 failed、首頁提醒還在', { c, j: jobById(x, x.a) });
  })();
  // 撞同名：店長核准改單位而重排的單不自動接（同改動前的調店單）；總部自己按重試才照一般單接
  (() => {
    const dup = (x) => x.sb.clockOutboxDone_(x.a, Object.assign({ ok: false, error: 'duplicate_name', message: '同名' }, { roster: [rosterRow('E77', '獨主甲')] }), nowT(9));
    const x = setup(); claim(x); fail(x, x.a); giveMap(x, x.emp, B, 'J09', 'support', {}); setStaff(x, x.emp, 'unit', 'mzt-js'); moveA(x);
    const it = x.sb.clockOutboxClaim_(nowT(3)).data.jobs.find((j) => j.job_id === x.a); dup(x);
    ok(it && !it.adopt && jobById(x, x.a).state === 'failed' && at(x, A) === '' && !reviewed(x).includes('E77'), 'OH ★調店重排的單撞同名 → 不自動接、A 店核定名單不含此人', { it, maps: mapOf(x, x.emp) });
    retry(x, x.a); const it2 = x.sb.clockOutboxClaim_(nowT(8)).data.jobs.find((j) => j.job_id === x.a); dup(x);
    ok(it2 && it2.adopt === true && at(x, A) === 'E77 home confirmed', 'OH 總部按重試 → 照一般單自動接上（同改動前）', { it2, maps: mapOf(x, x.emp) });
  })();
  // 主管 2026-12-31 決定：總部已把主店定在別家、這家的建帳號單晚到而留成待確認的帳號，只給總部看與處理
  const mgrSees = (x, st) => {   // 店長每一個看得到打卡對照的出口
    const t = x.mgr.token, l = post(x.sb, 'clockMapList', {}, t).data, al = post(x.sb, 'clockAlerts', {}, t).data, u = post(x.sb, 'staffUnitList', {}, t).data.people;
    return [l.suggested.some((m) => m.emp_no === x.emp) && '清單', al.pending_confirm.items.some((m) => m.emp_no === x.emp) && '待確認', al.pending_confirm.count > 0 && '件數', al.counts.pending_confirm > 0 && '首頁件數',
      al.left_but_active.some((m) => m.emp_no === x.emp && m.store_code === (st || A)) && '離職提醒', al.counts.left_suggested > 0 && '離職件數', staffOf(x, x.emp).unit !== 'mzt-gf' && u.some((p) => p.emp_no === x.emp) && '單位名單', reviewed(x).includes('E09') && '核定名單'].filter(Boolean).join('、');
  };
  const mgrTry = (x) => [['對', decide(x, A, 'E09', {}, x.mgr.token)], ['對（帶編號）', decide(x, A, 'E09', { emp_no: x.emp }, x.mgr.token)], ['不對', decide(x, A, 'E09', { decision: 'reject' }, x.mgr.token)], ['設為主店', post(x.sb, 'clockSetHome', { emp_no: x.emp, store_code: A }, x.mgr.token)]].filter((r) => r[1].code !== 'no_perm').map((r) => r[0] + '=' + (r[1].code || 'ok')).join();
  const unitB = (x) => { const old = staffOf(x, x.emp).unit; setStaff(x, x.emp, 'unit', 'mzt-js'); x.sb.clkAfterConfirm_(x.emp, old, 'mzt-js', 'tester'); };
  // 單位改到沒有打卡店的單位：同品牌（六張犁，打卡店停用）、別的品牌（一悟，本來就沒有打卡店）
  const toUnitX = (u) => (x) => {
    setCell(x, 'clock_stores', x.sheets.clock_stores._data.findIndex((q) => q[0] === 'mztlzl'), 'enabled', 'FALSE');
    setStaff(x, x.emp, 'unit', u); x.sb.clkAfterConfirm_(x.emp, 'mzt-gf', u, 'tester'); x.sb.clockDailyApply_(dayT(0));
  };
  const reuse = () => { const x = setup(); claim(x); fail(x, x.a); hqHomeB(x); setStaff(x, x.emp, 'unit', 'mzt-js'); moveA(x); setStaff(x, x.emp, 'unit', 'mzt-js'); x.sb.clkAfterConfirm_(x.emp, 'mzt-gf', 'mzt-js', 'tester'); x.sb.clockOutboxClaim_(nowT(3)); done(x, x.a, 'E09'); return x; };
  [['剛回填', pend, () => {}, ''], ['R1 改到沒有打卡店的單位', pend, toUnitX('mzt-lzl'), ''], ['R1 改到別品牌、沒有打卡店', pend, toUnitX('yiwu-js'), '跨品牌'], ['R3 停用後調 B', pend, (x) => { active(x); unitB(x); }, '停用'], ['單位空白', pend, (x) => setStaff(x, x.emp, 'unit', ''), ''],
    ['離職日已過', pend, leave, '停用'], ['沿用失敗原單、又調回 B', reuse, () => {}, '']].forEach(([label, mk, go, off]) => {
    const x = mk(); go(x);
    ok(at(x, A) === PEND_A && mgrSees(x) === '', 'OH ★只給總部 × ' + label + ' → A 店長哪裡都看不到、件數 0', { sees: mgrSees(x), maps: mapOf(x, x.emp) });
    const before = JSON.stringify(mapOf(x, x.emp)); let e = mgrTry(x);
    ok(e === '' && JSON.stringify(mapOf(x, x.emp)) === before, 'OH ★只給總部 × ' + label + ' → A 店長直接呼叫「對」「不對」「設為主店」都是 no_perm、對照不變', e);
    ok(seen(x, A, 'E09') && (off !== '停用' || post(x.sb, 'clockAlerts', {}, x.tok).data.left_but_active.some((m) => m.emp_id === 'E09' && m.suggested)), 'OH 只給總部 × ' + label + ' → 總部清單與首頁都看得到');
    if (off === '跨品牌') ok(decide(x, A, 'E09').code === 'cross_brand', 'OH 只給總部 × ' + label + ' → 總部按「對」照主線的跨品牌規則擋下');
    if (off) return;
    ok((decide(x, A, 'E09').data || {}).role === 'support' && homes(x) === B && reviewed(x).includes('E09'), 'OH ★只給總部 × ' + label + ' → 總部按「對」後，A 店長才看得到、核得到', reviewed(x));
    const y = mk(); go(y);
    ok(decide(y, A, 'E09', { decision: 'reject' }).ok && at(y, A) === 'E09 support rejected' && mgrSees(y) === '', 'OH 只給總部 × ' + label + ' → 總部按「不對」照舊、店長仍看不到');
  });
  // 旁路：held 帳號停用、同店出現同名新帳號 X9 → 「建立打卡對照」不替他在這家另建一般待確認列（同改動前：這家已有對照 → 需總部處理 conflict）
  [['單位在 A', () => {}], ['單位改到沒有打卡店的單位', toUnitX('mzt-lzl')], ['單位空白', (x) => setStaff(x, x.emp, 'unit', '')]].forEach(([label, go]) => {
    const x = pend(); go(x); setMap(x, A, 'E09', 'roster_active', 'FALSE');
    const rs = { [A]: [rosterRow('E01', '獨店長'), rosterRow('E09', '獨主甲', { active: false }), rosterRow('X9', '獨主甲')], [B]: [rosterRow('J09', '獨主甲')] };
    const before = JSON.stringify(mapOf(x, x.emp)), b = x.sb.clockMapBuildApply_(rs, nowT(4));
    [A, B].forEach((st) => x.sb.clockRosterApply_(st, rs[st], null, nowT(5))); x.sb.clockDailyApply_(dayT(0));
    ok(b.ok && b.data.suggested === 0 && b.data.auto_confirmed === 0 && mapOf(x, x.emp).length === JSON.parse(before).length && mgrSees(x) === '', 'OH ★旁路 × ' + label + ' → 建立打卡對照不新增列、A 店長看不到、件數 0', { b, sees: mgrSees(x), maps: mapOf(x, x.emp) });
    ok(decide(x, A, 'X9', {}, x.mgr.token).ok === false && decide(x, A, 'X9', { emp_no: x.emp }, x.mgr.token).ok === false && mgrTry(x) === '' && !reviewed(x).includes('X9'), 'OH ★旁路 × ' + label + ' → A 店長直接呼叫 X9、E09 都被擋');
    const l = post(x.sb, 'clockMapList', {}, x.tok).data;
    ok(l.needs_hq.some((n) => n.kind === 'conflict' && n.entries[0].emp_id === 'X9' && n.options.some((o) => o.emp_no === x.emp)), 'OH 旁路 × ' + label + ' → 總部「需總部處理」列出 X9、可指定給本人', l.needs_hq);
    // 總部接上 X9：先把舊的 E09 按「不對」，再把 X9 指定給本人（支援）
    ok(decide(x, A, 'E09', { decision: 'reject' }).ok && (decide(x, A, 'X9', { emp_no: x.emp, role: 'support' }).data || {}).state === 'confirmed' && homes(x) === B && reviewed(x).includes('X9'), 'OH 旁路 × ' + label + ' → 總部：E09 按「不對」、X9 指定給本人 → 支援，店長這時才看得到', mapOf(x, x.emp));
  });
  // 同一個旁路反過來：X9 的姓名猜測列先在，held 後到 → 店長照改動前被「同店已有帳號」擋下
  (() => {
    const x = setup(); hqHomeB(x); giveMap(x, x.emp, A, 'X9', 'support', { state: 'suggested', source: 'name_match', roster_active: 'FALSE' }); done(x, x.a, 'E09');
    ok(at(x, A) === 'X9 support suggested、' + PEND_A && decide(x, A, 'X9', {}, x.mgr.token).code === 'dup_confirmed' && at(x, A) === 'X9 support suggested、' + PEND_A && !reviewed(x).includes('X9'), 'OH ★X9 猜測列先在、held 後到 → 店長按「對」dup_confirmed（同改動前）、對照不變', mapOf(x, x.emp));
    ok((decide(x, A, 'X9').data || {}).role === 'support', 'OH 同上 → 總部按 X9「對」照樣可以');
  })();
  // 首次支援帳號當了主店、被店端停用：仍是唯一主店就保留；主店一改到別家，當下就轉退回（同改動前），原店店長立刻看不到。四個會換主店的地方都測
  const MOVES = {
    '調店': (x) => { setStaff(x, x.emp, 'unit', 'mzt-js'); x.sb.clkAfterConfirm_(x.emp, 'mzt-gf', 'mzt-js', 'tester'); },
    '總部指定主店': (x) => post(x.sb, 'clockSetHome', { emp_no: x.emp, store_code: B }, x.tok),
    '認領': (x) => { setStaff(x, x.emp, 'unit', 'mzt-js'); x.sb.clkAfterConfirm_(x.emp, '', 'mzt-js', 'tester'); },
    '每日重算': (x) => { setStaff(x, x.emp, 'unit', ''); x.sb.clockDailyApply_(dayT(0)); }
  };
  const autoHome = (source, on) => {
    const x = setup(); giveMap(x, x.emp, A, 'E10', 'home', { source, roster_active: 'TRUE' }); giveMap(x, x.emp, B, 'J10', 'support', { source: 'auto_support', roster_active: 'TRUE' });
    x.sb.clockRosterApply_(A, [rosterRow('E01', '獨店長'), rosterRow('E10', '獨主甲', { active: on })], null, nowT(1));
    return x;
  };
  const rowA = (x) => { const m = mapOf(x, x.emp).find((q) => q.store_code === A); return m.role + ' ' + m.state; };
  const asksA = (x) => JSON.stringify(x.props.CLOCK_TRANSFER_ASK || '').includes(A);
  Object.keys(MOVES).forEach((k) => {
    const x = autoHome('auto_support', false);
    ok(rowA(x) === 'home confirmed' && homes(x) === A, 'OH 首次支援帳號是唯一主店、被店端停用 → 保留（' + k + '前）', mapOf(x, x.emp));
    MOVES[k](x);
    ok(homes(x) === B && rowA(x) === 'support rejected' && !reviewed(x).includes('E10') && mgrSees(x) === '' && !asksA(x), 'OH ★' + k + '改到別家 → 停用的首次支援帳號當下轉退回、A 店長核定名單與件數都沒有他、不問調店題', { maps: mapOf(x, x.emp), sees: mgrSees(x), rev: reviewed(x) });
    const before = JSON.stringify(mapOf(x, x.emp));
    ok(['confirm', 'reject'].every((q) => decide(x, A, 'E10', { decision: q, emp_no: x.emp }, x.mgr.token).ok === false) && JSON.stringify(mapOf(x, x.emp)) === before, 'OH ★' + k + ' → A 店長直接呼叫被擋、對照不變', mapOf(x, x.emp));
    [['帳號仍啟用', 'auto_support', true], ['不是首次支援', 'name_match', false]].forEach(([label, src, on]) => {
      const y = autoHome(src, on); MOVES[k](y);
      const stay = k === '每日重算' && on;   // 帳號還啟用：依打卡推斷主店仍是 A，每日重算不換
      ok(homes(y) === (stay ? A : B) && rowA(y) === (stay ? 'home confirmed' : 'support confirmed'), 'OH 對照組 × ' + k + ' × ' + label + (stay ? ' → 主店不動' : ' → 照舊轉支援'), mapOf(y, y.emp));
    });
  });
  // 已填離職日的人：名冊同步本來就不標退回（復職要用），換主店也一樣
  (() => { const x = autoHome('auto_support', false); setStaff(x, x.emp, 'last_day', dayT(3)); MOVES['總部指定主店'](x); ok(homes(x) === B && rowA(x) === 'support confirmed', 'OH 對照組 × 已填離職日 → 照舊轉支援', mapOf(x, x.emp)); })();
  // 同一家有生效 X9＋待確認 E09：重算或認領之後，照提示把舊的按「不對」、再把新的按「對」→ 要是主店（不可卡在支援、變成沒有主店）
  const RECALC = { '每日重算': (x) => { setStaff(x, x.emp, 'unit', ''); x.sb.clockDailyApply_(dayT(0)); }, '認領': (x) => { setStaff(x, x.emp, 'unit', 'mzt-gf'); x.sb.clkAfterConfirm_(x.emp, '', 'mzt-gf', 'tester'); } };
  Object.keys(RECALC).forEach((k) => ['', '每日重算', '認領'].forEach((again) => {
    const x = setup(); giveMap(x, x.emp, A, 'E09', 'support', { state: 'suggested', source: 'name_match', roster_active: 'TRUE' }); giveMap(x, x.emp, A, 'X9', 'support', { roster_active: 'TRUE' });
    RECALC[k](x); const before = homes(x); decide(x, A, 'X9', { decision: 'reject' }); if (again) RECALC[again](x);
    const r = decide(x, A, 'E09');
    ok(before === A && r.ok && r.data.role === 'home' && homes(x) === A, 'OH ★' + k + ' → 舊的按「不對」' + (again ? ' → ' + again : '') + ' → 新的按「對」＝主店', { r, maps: mapOf(x, x.emp) });
  }));
  // 總部定 B 主店、單位沒有打卡店 → A 店出現同名帳號，重算推斷主店在 A：生效主店不動；猜的那筆標主店（同改動前），店長按「對」回 home_exists、交總部
  const nameAtA = () => { const x = setup(); hqHomeB(x); toUnitX('mzt-lzl')(x); x.sb.clockMapBuildApply_({ [A]: [rosterRow('E11', '獨主甲', { last_punch: dayT(0) })], [B]: [] }, nowT(1)); return x; };
  [['', []], ['每日重算', [(x) => x.sb.clockDailyApply_(dayT(0))]]].forEach(([label, more]) => {
    const x = nameAtA(); more.forEach((f) => f(x));
    const moved = homes(x) === B; setStaff(x, x.emp, 'unit', 'mzt-js'); x.sb.clkAfterConfirm_(x.emp, 'mzt-lzl', 'mzt-js', 'tester');
    const n = JSON.stringify(mapOf(x, x.emp)), r = decide(x, A, 'E11', {}, x.mgr.token);
    ok(moved && r.code === 'home_exists' && JSON.stringify(mapOf(x, x.emp)) === n && !reviewed(x).includes('E11'), 'OH ★推斷主店在 A、別家已有主店' + (label ? '（' + label + '）' : '') + ' → A 店長按「對」home_exists、對照不變、核定名單沒有這筆', { r, maps: mapOf(x, x.emp) });
    ok((decide(x, A, 'E11').data || {}).role === 'support' && homes(x) === B, 'OH 同上 → 總部按「對」＝支援、主店仍是 B', mapOf(x, x.emp));
  });
  // 認領那條路一樣：認領 A（只有猜的待確認）→ 又調回 B → A 店長按「對」home_exists
  (() => {
    const x = setup(); hqHomeB(x); setStaff(x, x.emp, 'unit', ''); giveMap(x, x.emp, A, 'E11', 'support', { state: 'suggested', source: 'name_match', roster_active: 'TRUE' });
    setStaff(x, x.emp, 'unit', 'mzt-gf'); x.sb.clkAfterConfirm_(x.emp, '', 'mzt-gf', 'tester'); const kept = homes(x) === B;
    setStaff(x, x.emp, 'unit', 'mzt-js'); x.sb.clkAfterConfirm_(x.emp, 'mzt-gf', 'mzt-js', 'tester'); const r = decide(x, A, 'E11', {}, x.mgr.token);
    ok(kept && r.code === 'home_exists' && homes(x) === B && !reviewed(x).includes('E11'), 'OH ★認領 A（只有猜的）→ 調回 B → A 店長按「對」home_exists、主店仍是 B', { r, maps: mapOf(x, x.emp) });
    ok((decide(x, A, 'E11').data || {}).role === 'support' && homes(x) === B, 'OH 同上 → 總部按「對」＝支援', mapOf(x, x.emp));
  })();
  (() => { const x = setup(); hqHomeB(x); setStaff(x, x.emp, 'unit', 'mzt-js'); giveMap(x, x.emp, A, 'E11', 'support', { state: 'suggested', source: 'name_match', roster_active: 'TRUE', last_punch: dayT(0) }); x.sb.clockDailyApply_(dayT(0)); const r = decide(x, A, 'E11', {}, x.mgr.token); ok(r.ok && r.data.role === 'support' && homes(x) === B, 'OH 對照組 × 單位就在 B 店（正常支援）→ A 店長按「對」照樣成為支援', { r, maps: mapOf(x, x.emp) }); })();
  // 姓名猜的待確認：店長照舊
  (() => {
    const x = setup(); hqHomeB(x); giveMap(x, x.emp, A, 'E09', 'support', { state: 'suggested', source: 'name_match' }); setStaff(x, x.emp, 'unit', '');
    ok(mgrSees(x) === '清單、待確認、件數、首頁件數、單位名單' && decide(x, A, 'E09', { decision: 'reject' }, x.mgr.token).ok, 'OH 姓名猜的待確認 → 店長照舊看得到、按得了', mgrSees(x));
  })();
  const snap = (x) => ({ sh: Object.keys(x.sheets).map((k) => [k, x.sheets[k]._rows()]), props: Object.assign({}, x.props) });
  const restore = (x, q) => {
    q.sh.forEach(([k, rows]) => { const d = x.sheets[k]._data; d.length = 0; rows.forEach((r) => d.push(r.slice())); });
    Object.keys(x.props).forEach((k) => { delete x.props[k]; }); Object.assign(x.props, q.props); x.cache.forEach((v, k) => { if (String(k).indexOf('clk') === 0) x.cache.delete(k); });
  };
  // 復職沒勾 A（A 的打卡帳號停用中）→ 不能直接接成主店，走建新帳號
  [['按「在主店建打卡帳號」', addA], ['調到 A 店', moveA]].forEach(([label, go]) => {
    const x = pend(); active(x); finish(x, (offJobs(x)[0] || {}).job_id);
    ok(post(x.sb, 'staffReinstate', { emp_no: x.emp, stores: [] }, x.tok).ok && mapOf(x, x.emp, A)[0].roster_active === 'FALSE', 'OH 前置：復職沒勾 A，A 店帳號停用中');
    go(x);
    const j = lastJob(x, 'add');
    ok(homes(x) === B && at(x, A) === PEND_A && j.state === 'pending' && j.job_id !== x.a, 'OH ★復職沒勾 A × ' + label + ' → 主店不指到停用帳號、開單建新帳號', mapOf(x, x.emp));
    done(x, j.job_id, 'E20');
    ok(homes(x) === A && mapOf(x, x.emp, A).find((m) => m.role === 'home').emp_id === 'E20' && at(x, B) === 'J09 support confirmed' && ask(x) === B, 'OH ★' + label + '：新帳號建好 → 主店 A（在職帳號）、B 降支援並問調店題', mapOf(x, x.emp));
    // 再停用、再復職：A 店有新舊兩個帳號，勾哪個才恢復哪個（外部審查 12/31 擋項 1）
    active(x); jobs(x).filter((q) => q.kind === 'deactivate' && q.state !== 'done').forEach((q) => done(x, q.job_id));
    const E09 = { store_code: A, emp_id: 'E09' }, E20 = { store_code: A, emp_id: 'E20' }, J09 = { store_code: B, emp_id: 'J09' }, frozen = snap(x);
    const re = (payload) => {   // 從同一個停用狀態各試一次；回：開了哪些恢復單｜做完後哪些帳號在職
      restore(x, frozen); const n = jobs(x).length, r = post(x.sb, 'staffReinstate', Object.assign({ emp_no: x.emp }, payload), x.tok);
      const mk = jobs(x).slice(n); mk.forEach((q) => done(x, q.job_id));
      return r.ok ? mk.map((q) => q.kind + ' ' + q.emp_id).join() + '｜' + mapOf(x, x.emp).filter((m) => m.roster_active === 'TRUE').map((m) => m.emp_id).join() : r.code;
    };
    const pv = (payload) => (restore(x, frozen), post)(x.sb, 'staffReinstate', Object.assign({ emp_no: x.emp, preview: true }, payload), x.tok).data.maps.map((m) => m.emp_id + ' ' + m.state).sort().join();
    const sort = (t) => t.split('｜').map((q) => q.split(',').sort().join()).join('｜');
    ok(mapOf(x, x.emp).every((m) => m.roster_active === 'FALSE') && pv({ accounts: [] }) === 'E09 suggested,E20 confirmed,J09 confirmed', 'OH ★' + label + ' → 再停用 → 復職預覽：A 店兩個帳號分開列、帶狀態', [pv({ accounts: [] }), mapOf(x, x.emp).map((m) => m.emp_id + m.roster_active), jobs(x).map((q) => [q.kind, q.emp_id, q.state].join())]);
    [['只勾新帳號', [E20], 'reactivate E20｜E20'], ['只勾舊帳號', [E09], 'reactivate E09｜E09'], ['全勾', [E09, E20, J09], 'reactivate E09,reactivate E20,reactivate J09｜E09,E20,J09'], ['全不勾', [], '｜'], ['帶了不是他的編號（整筆不做）', [E20, { store_code: A, emp_id: 'E01' }], 'no_map'], ['同編號但店不對（整筆不做）', [{ store_code: B, emp_id: 'E20' }], 'no_map'], ['內容壞掉（整筆不做）', [null], 'no_map']].forEach(([k, accounts, want]) => {
      const got = sort(re({ accounts, stores: accounts.filter(Boolean).map((c) => c.store_code) })); ok(got === want, 'OH ★' + label + ' → 再停用 → 復職' + k, got);
    });
    ok(re({ accounts: [{ store_code: A, emp_id: 'E01' }] }) === 'no_map' && staffOf(x, x.emp).status === 'disabled', 'OH ' + label + ' → 復職編號不對：人維持停用');
    // 舊畫面只送店代碼：照改動前，只列、只恢復生效的那筆
    ok(pv({}) === 'E20 confirmed,J09 confirmed' && re({ stores: [A] }) === 'reactivate E20｜E20' && re({ stores: [] }) === '｜', 'OH ★' + label + ' → 舊畫面只送店代碼：只恢復生效的 E20，等確認的 E09 不列也不恢復', [pv({}), re({ stores: [A] })]);
  });
  // 舊畫面、那家只有等確認的帳號 → 照改動前：不列、硬送回 no_map
  (() => { const x = pend(); active(x); const p = post(x.sb, 'staffReinstate', { emp_no: x.emp, preview: true }, x.tok).data.maps.map((m) => m.emp_id).join(); const r = post(x.sb, 'staffReinstate', { emp_no: x.emp, stores: [A] }, x.tok); ok(p === 'J09' && r.code === 'no_map', 'OH 舊畫面、A 店只有等確認的帳號 → 不列、不恢復', { p, r }); })();
  // 店長對只給總部的帳號按「對」「不對」：不管那個帳號有沒有單、單在什麼狀態，都是 no_perm
  (() => {
    const x = pend(), hit = (k) => { const c = ['confirm', 'reject'].map((decision) => decide(x, A, 'E09', { decision }, x.mgr.token).code).join(); ok(c === 'no_perm,no_perm' && at(x, A) === PEND_A, 'OH ★店長按只給總部的帳號 × ' + k + ' → no_perm', c); };
    hit('沒有單'); active(x); hit('停用單排隊中'); x.sb.clockOutboxClaim_(nowT(5)); hit('停用單送出中');
    ok(decide(x, A, 'E09', { decision: 'reject' }).code === 'job_open', 'OH 同上，總部 → 照舊 job_open（要等單做完）');
  })();
  // 調店題按「停用舊主店」，單子還沒送完又調回來：不能把現在的主店退回（直接接上待確認帳號會讓人更快走到這裡）
  [['還沒送出', false], ['送出途中', true]].forEach(([label, sent]) => {
    const x = pend(); moveA(x); ok(homes(x) === A && ask(x) === B, 'OH 前置：直接接上 A、問 B 要不要停用');
    post(x.sb, 'clockOldHomeDecide', { emp_no: x.emp, store_code: B, deactivate: true }, x.tok); const j = lastJob(x, 'deactivate') || {};
    if (sent) x.sb.clockOutboxClaim_(nowT(5));
    setStaff(x, x.emp, 'unit', 'mzt-js'); x.sb.clkAfterConfirm_(x.emp, 'mzt-gf', 'mzt-js', 'tester');
    const got = sent || x.sb.clockOutboxClaim_(nowT(5)).data.jobs.some((q) => q.job_id === j.job_id); if (sent) x.sb.clockOutboxDone_(j.job_id, { ok: true, actual_active: false }, nowT(6));
    const m = mapOf(x, x.emp, B)[0];
    ok(homes(x) === B && m.state === 'confirmed' && (sent ? m.roster_active === 'FALSE' && post(x.sb, 'clockAlerts', {}, x.tok).data.home_stopped.some((q) => q.emp_id === 'J09') : !got && (jobById(x, j.job_id) || {}).state === 'cancelled'), 'OH ★停用舊主店' + label + '又調回來 → 主店仍在' + (sent ? '、首頁列「主店打卡被停」' : '、停用單取消'), { maps: mapOf(x, x.emp), j: jobById(x, j.job_id) });
  });
  (() => { const x = pend(); moveA(x); post(x.sb, 'clockOldHomeDecide', { emp_no: x.emp, store_code: B, deactivate: true }, x.tok); const j = lastJob(x, 'deactivate') || {}; x.sb.clockOutboxClaim_(nowT(5)); done(x, j.job_id); ok(at(x, B) === 'J09 support rejected' && homes(x) === A, 'OH 對照組：沒調回來 → 舊主店照舊停用並退回', mapOf(x, x.emp)); })();
  // A 單還沒完成就調到 A：原單成功就完成調店（failed 的自動重排）
  [['pending', () => {}], ['running', claim], ['failed', (x) => { claim(x); fail(x, x.a); }]].forEach(([label, prep]) => {
    const x = setup(); prep(x); hqHomeB(x); setStaff(x, x.emp, 'unit', 'mzt-js'); moveA(x);
    const n = jobs(x).filter((j) => j.kind === 'add').length;
    ok(n === 1 && jobById(x, x.a).state === (label === 'running' ? 'running' : 'pending') && homes(x) === B, 'OH ★A 單 ' + label + ' 時調到 A → 沿用原單、不另開；完成前主店仍是 B', jobs(x));
    done(x, x.a, 'E09');
    ok(homes(x) === A && at(x, B) === 'J09 support confirmed' && ask(x) === B, 'OH ★A 單 ' + label + ' 時調到 A → 原單成功後主店 A、B 降支援並問調店題', mapOf(x, x.emp));
  });
  // 帳號先前已建好、又被店端停用，換主店的單才成功（打卡端回同一編號、active:false）→ 原主店留著，這筆留給總部
  [['沿用 failed 原單', (x) => { claim(x); fail(x, x.a); hqHomeB(x); setStaff(x, x.emp, 'unit', 'mzt-js'); moveA(x); return x.a; }],
    ['沿用逾時的原單', (x) => { claim(x); x.sb.clockOutboxDone_(x.a, { ok: false, error: 'timeout' }, nowT(1)); hqHomeB(x); setStaff(x, x.emp, 'unit', 'mzt-js'); moveA(x); return x.a; }],
    ['新開的調店單', (x) => { claim(x); fail(x, x.a); post(x.sb, 'clockOutboxCancel', { job_id: x.a }, x.tok); hqHomeB(x); setStaff(x, x.emp, 'unit', 'mzt-js'); moveA(x); return lastJob(x, 'add').job_id; }]].forEach(([label, go]) => {
    const x = setup(), id = go(x); done(x, id, 'E09', { active: false });
    const m = mapOf(x, x.emp, A)[0] || {}, al = post(x.sb, 'clockAlerts', {}, x.tok).data;
    ok(homes(x) === B && at(x, A) === PEND_A && m.roster_active === 'FALSE' && !ask(x) && jobById(x, id).state === 'done' && al.pending_confirm.items.concat(al.no_home_map).some((q) => (q.emp_no || q) === x.emp), 'OH ★' + label + '：打卡端回已停用的帳號 → 主店仍是 B、A 留給總部確認', { maps: mapOf(x, x.emp), pend: al.pending_confirm, no: al.no_home_map });
    addA(x); const j = lastJob(x, 'add'); done(x, j.job_id, 'E20');
    ok(j.job_id !== id && homes(x) === A && mapOf(x, x.emp, A).find((q) => q.role === 'home').emp_id === 'E20', 'OH ' + label + '：總部再按「在主店建打卡帳號」 → 新帳號成為主店', mapOf(x, x.emp));
  });
  // ---- 改動前會是生效對照、現在不生效的帳號：店長不能因此在同店認別的編號、或在別店按成主店（外部審查第二輪 P1 與同類）----
  const sug = (x, st, id, role) => giveMap(x, x.emp, st, id, role || 'support', { state: 'suggested', source: 'name_match', roster_active: 'TRUE' });
  const build = (x, a, b) => x.sb.clockMapBuildApply_({ [A]: (a || []).map(([id, on]) => rosterRow(id, '獨主甲', { active: on })), [B]: (b || []).map(([id, on]) => rosterRow(id, '獨主甲', { active: on })) }, nowT(1));
  const kept = (over) => { const x = setup(); claim(x); hqHomeB(x); sug(x, A, 'E09'); decide(x, A, 'E09', { decision: 'reject' }); setStaff(x, x.emp, 'unit', 'mzt-gf'); if (over) over(x); done(x, x.a, 'E09', { active: false }); return x; };
  (() => {   // P1 原順序：逾時 → 定 B → 建對照 → 不對 → 停 E09 另建 E20 → 再建對照 → 單位改 B → 原單回 E09 → A 店長按 E20
    const x = setup(); claim(x); x.sb.clockOutboxDone_(x.a, { ok: false, error: 'timeout' }, nowT(1)); hqHomeB(x); setStaff(x, x.emp, 'unit', 'mzt-gf'); build(x, [['E09', true]], [['J09', true]]);
    const g1 = at(x, A); decide(x, A, 'E09', { decision: 'reject' }, x.mgr.token); build(x, [['E09', false], ['E20', true]], [['J09', true]]);
    const e20 = () => { const m = mapOf(x, x.emp, A).find((q) => q.emp_id === 'E20'); return m ? m.role + ' ' + m.state : '沒有'; }, g2 = e20();
    setStaff(x, x.emp, 'unit', 'mzt-js'); x.sb.clkAfterConfirm_(x.emp, 'mzt-gf', 'mzt-js', 'tester'); done(x, x.a, 'E09', { active: false });
    const r = decide(x, A, 'E20', {}, x.mgr.token);
    ok(g1 === 'E09 support suggested' && g2 === 'support suggested' && r.code === 'dup_confirmed' && e20() === 'support suggested' && !reviewed(x).includes('E20'), 'OH ★退回的舊帳號晚回填 → 店長按同店另一筆「對」：dup_confirmed、核定名單沒有', { g1, g2, r, maps: mapOf(x, x.emp) });
    ok(decide(x, A, 'E20', { decision: 'reject' }, x.mgr.token).ok, 'OH 同上 → 店長按「不對」照舊可以');
    ok((decide(x, A, 'E20', { emp_no: x.emp }).data || {}).role === 'support' && homes(x) === B && reviewed(x).includes('E20'), 'OH 同上 → 總部照樣按得成（支援），之後店長核得到', mapOf(x, x.emp));
  })();
  (() => {   // 先回填、之後才出現新帳號
    const x = kept(); build(x, [['E09', false], ['E20', true]], [['J09', true]]);
    const list = post(x.sb, 'clockMapList', {}, x.tok).data.needs_hq;
    ok(mapOf(x, x.emp, A).length === 1 && list.some((n) => n.kind === 'conflict' && n.entries[0].emp_id === 'E20'), 'OH ★退回的舊帳號回填後，建立打卡對照看到新帳號 → 不替他建、列「需總部處理」', { maps: mapOf(x, x.emp), list });
    setStaff(x, x.emp, 'unit', 'mzt-js'); build(x, [['E09', false], ['E20', true]], [['J09', true]]);
    ok(mapOf(x, x.emp, A).length === 1 && !reviewed(x).includes('E20'), 'OH ★同上、單位在 B → 也不自動確認成 A 店支援', mapOf(x, x.emp));
    ok((decide(x, A, 'E20', { emp_no: x.emp, role: 'support' }).data || {}).role === 'support', 'OH 同上 → 總部指定得了');
  })();
  (() => {   // 有人在回填之後又決定過 → 不再擋
    const x = kept((q) => sug(q, A, 'E20'));   // 按「不對」的時間早於或等於回填都一樣：看有沒有再決定過，不比時間（外部審查第三輪 S2）
    ok(decide(x, A, 'E20', {}, x.mgr.token).code === 'dup_confirmed', 'OH 前置：回填維持退回 → 擋');
    decide(x, A, 'E09', { decision: 'reject' });
    ok(decide(x, A, 'E20', {}, x.mgr.token).ok, 'OH ★回填之後總部又按過「不對」 → 店長照舊可以按另一筆', mapOf(x, x.emp));
  })();
  [['猜的、按過不對（沒有建帳號單）', () => { const x = setup(); fail(x, x.a); hqHomeB(x); sug(x, A, 'E09'); decide(x, A, 'E09', { decision: 'reject' }); return x; }], ['只給總部的帳號、回填之後才按不對', () => { const x = pend(); decide(x, A, 'E09', { decision: 'reject' }); return x; }]].forEach(([label, go]) => {
    const x = go(); sug(x, A, 'E20'); const r = decide(x, A, 'E20', {}, x.mgr.token);
    ok(r.ok && r.data.role === 'support' && homes(x) === B, 'OH ★對照組：' + label + ' → 店長照舊按得成另一筆', { r, maps: mapOf(x, x.emp) });
  });
  // 別店那種：B 主店被按「不對」之後，A 還有不生效的帳號（改動前那是生效主店）→ B 店長不能把另一筆按成主店
  [['只給總部的待確認', pend], ['回填時維持退回', kept]].forEach(([label, go]) => {
    const x = go(), mb = claimApprove(x, '獨副店', 'mgr-ohb-pw-01', MZT_JS('sm')); giveMap(x, mb.emp, B, 'J01', 'home');
    sug(x, B, 'J20', 'home'); sug(x, B, 'J21', 'support'); decide(x, B, 'J09', { decision: 'reject' });
    setStaff(x, x.emp, 'unit', 'mzt-gf'); x.sb.clkRecomputeRoles_(x.emp, new Date(), 'test');   // 每日重算：不可把「猜成主店」改標支援，不然 B 店長就按得成
    const r = decide(x, B, 'J20', {}, mb.token); ok(r.code === 'home_exists' && homes(x) === '', 'OH ★A 有' + label + '的帳號 → B 店長不能把猜成主店的按成主店', { r, maps: mapOf(x, x.emp) });
    const r2 = decide(x, B, 'J21', {}, mb.token); ok(r2.ok && r2.data.role === 'support', 'OH 同上 → 猜成支援的照舊按得成', r2);
    decide(x, B, 'J21', { decision: 'reject' }); ok((decide(x, B, 'J20').data || {}).role === 'home' && homes(x) === B, 'OH 同上 → 總部按得成主店', mapOf(x, x.emp));
  });
  // 「降支援當下退回」只認名冊同步看到的店端停用（kept_home）。其他原因的 FALSE → 照舊等下次同步；那之前店長按同店另一筆照舊被擋，同步後照舊可以
  const offA = (x) => x.sheets.staff_clock._data.forEach((r, i, all) => { if (r[2] === 'E30') r[all[0].indexOf('roster_active')] = 'FALSE'; });
  const auto2 = () => { const x = setup(); fail(x, x.a); hqHomeB(x); giveMap(x, x.emp, A, 'E30', 'support', { source: 'auto_support', roster_active: 'TRUE' }); setHomeTo(x, A); return x; };
  const setHomeTo = (x, st) => post(x.sb, 'clockSetHome', { emp_no: x.emp, store_code: st }, x.tok);
  const syncA = (x, on, n) => x.sb.clockRosterApply_(A, [rosterRow('E30', '獨主甲', { active: on }), rosterRow('E31', '獨主甲'), rosterRow('E01', '獨店長')], null, nowT(n || 3));
  const kh = (x) => JSON.parse(x.props['CLOCK_SYNC_' + A] || '{}').kept_home;
  (() => {
    const x = auto2(); offA(x); sug(x, A, 'E31'); setHomeTo(x, B);
    const was = at(x, A), r = decide(x, A, 'E31', {}, x.mgr.token); syncA(x, false); const r2 = decide(x, A, 'E31', {}, x.mgr.token);
    ok(was.includes('E30 support confirmed') && r.code === 'dup_confirmed' && at(x, A).includes('E30 support rejected') && r2.ok, 'OH ★不是同步看到的停用 → 換主店當下不退回；下次同步才退回，前後店長按另一筆跟以前一樣', { was, r, r2 });
    const y = auto2(); syncA(y, false); const k1 = kh(y); syncA(y, true, 4);
    ok(Array.isArray(k1) && k1.length === 1 && k1[0].indexOf('E30|' + y.emp + '|') === 0 && kh(y) === undefined, 'OH 同步結果記下「是主店才留著的」；店端恢復後下次同步就沒有這個鍵', { k1, after: kh(y) });
    // 總部親自按「不對」（外部審查第三輪 S1）：不等下次同步，店長就能按另一筆
    const z = auto2(); syncA(z, false, -3); sug(z, A, 'E31'); decide(z, A, 'E30', { decision: 'reject' });
    ok(decide(z, A, 'E31', {}, z.mgr.token).ok, 'OH ★總部親自退回首次支援帳號 → 店長不必等同步就能按另一筆', mapOf(z, z.emp));
  })();
  // 復職恢復單還沒做完，總部就改主店（外部審查第三輪擋項）：恢復後不可被退回、隔日對帳不可再開停用單
  const MOVE3 = { '總部指定主店': (x) => setHomeTo(x, B), '調店': (x) => { setStaff(x, x.emp, 'unit', 'mzt-js'); x.sb.clkAfterConfirm_(x.emp, 'mzt-gf', 'mzt-js', 'tester'); },
    '每日重算': (x) => { setStaff(x, x.emp, 'unit', ''); x.sheets.staff_clock._data.forEach((r, i, all) => { if (r[2] === 'J09') r[all[0].indexOf('last_punch')] = dayT(0); }); x.sb.clkRecomputeRoles_(x.emp, new Date(), 'daily'); }, '沒改主店': () => {} };
  const HOME3 = (k) => (k === '總部指定主店' || k === '調店' ? B : A);   // 每日重算：A 停用時先換到 B，恢復後釘選（指定主店 A）又生效，隔天換回 A
  Object.keys(MOVE3).forEach((k) => ['pending', 'running', '恢復失敗'].forEach((st) => [false, true].forEach((mid) => {
    const x = auto2(); active(x); claim(x); jobs(x).filter((j) => j.kind === 'deactivate').forEach((j) => finish(x, j.job_id));
    post(x.sb, 'staffReinstate', { emp_no: x.emp, accounts: [{ store_code: A, emp_id: 'E30' }, { store_code: B, emp_id: 'J09' }] }, x.tok);
    const back = jobs(x).filter((j) => j.kind === 'reactivate'), ja = (back.find((j) => j.store_code === A) || {}).job_id, jb = (back.find((j) => j.store_code === B) || {}).job_id;
    const sent = st === 'pending' ? [] : claim(x).data.jobs.map((j) => j.job_id); if (sent.length) finish(x, jb);
    if (st === '恢復失敗') fail(x, ja);
    MOVE3[k](x); if (mid) syncA(x, false, 3);
    const label = 'OH ★復職 A、B × 恢復單 ' + st + ' × ' + k + (mid ? ' × 中途名冊同步' : '');
    const offs = () => jobs(x).filter((j) => j.kind === 'deactivate' && j.emp_id === 'E30' && j.state !== 'done').length;
    if (st === '恢復失敗') {   // 不卡著：下次同步照實際狀態處理（主店留著提醒，不是主店就退回），也不會再開停用單
      syncA(x, false, 4); x.sb.clockDailyApply_(dayT(1));
      ok(at(x, A).includes(k === '沒改主店' ? 'E30 home confirmed' : 'E30 support rejected') && !offs(), label + ' → 之後同步照店端實際狀態處理、不開停用單', mapOf(x, x.emp)); return;
    }
    const still = at(x, A); if (st === 'pending') x.sb.clockOutboxClaim_(nowT(5)); finish(x, ja);
    syncA(x, true, 6); const d1 = x.sb.clockDailyApply_(dayT(1)); const sentOff = x.sb.clockOutboxClaim_(nowT(3000)).data.jobs.filter((j) => j.kind === 'deactivate'); x.sb.clockDailyApply_(dayT(2));
    const m = mapOf(x, x.emp, A).find((q) => q.emp_id === 'E30');
    ok(back.length === 2 && (jobById(x, ja) || {}).state === 'done' && still.includes('confirmed') && m.state === 'confirmed' && m.roster_active === 'TRUE' && !d1.data.rejected_jobs.length && !sentOff.length && !offs() && homes(x) === HOME3(k), label + ' → 仍生效、在職，隔日對帳不開停用單', { home: homes(x),  still, maps: mapOf(x, x.emp), d1: d1.data });
  })));
  (() => {   // 恢復單取消 → 不永遠卡著
    const x = auto2(); active(x); claim(x); jobs(x).filter((j) => j.kind === 'deactivate').forEach((j) => finish(x, j.job_id)); post(x.sb, 'staffReinstate', { emp_no: x.emp, accounts: [{ store_code: A, emp_id: 'E30' }] }, x.tok);
    const ja = (lastJob(x, 'reactivate') || {}).job_id; claim(x); fail(x, ja); setHomeTo(x, B); post(x.sb, 'clockOutboxCancel', { job_id: ja }, x.tok); syncA(x, false, 4);
    ok((jobById(x, ja) || {}).state === 'cancelled' && at(x, A).includes('E30 support rejected'), 'OH 恢復單失敗後總部取消 → 下次同步照舊退回', mapOf(x, x.emp));
  })();
  // 同步看到店端停用、因為是主店才留著的記號：之後那一列被人動過就過期（外部審查第四輪 B1）。店端又啟用、還沒同步時，總部確認過的帳號不可被退回、隔日停掉
  const boss = (x, over) => decide(x, A, 'E30', Object.assign({ emp_no: x.emp }, over));
  const toUnit = (x, u) => { const from = x.sb.clkStaffUnit_(x.sb.clkStaffByEmp_(x.emp)); setStaff(x, x.emp, 'unit', u); x.sb.clkAfterConfirm_(x.emp, from, u, 'tester'); };
  const TOUCH = {
    '設 B → 重新指定 A 支援 → 設 A → 設 B': (x) => { setHomeTo(x, B); boss(x, { role: 'support' }); setHomeTo(x, A); setHomeTo(x, B); },
    '設 B → 不對 → 對 → 設 A → 設 B': (x) => { setHomeTo(x, B); boss(x, { decision: 'reject' }); boss(x, { role: 'support' }); setHomeTo(x, A); setHomeTo(x, B); },
    '還是主店時再按「對」 → 設 B': (x) => { boss(x, { role: 'home' }); setHomeTo(x, B); },
    '還是主店時再按「設為主店」 → 設 B': (x) => { setHomeTo(x, A); setHomeTo(x, B); },
    '調到 B → 重新指定 A 支援 → 調回 A → 又調到 B': (x) => { toUnit(x, 'mzt-js'); boss(x, { role: 'support' }); toUnit(x, 'mzt-gf'); toUnit(x, 'mzt-js'); },
    '主店沒變又調回 A → 調到 B': (x) => { toUnit(x, 'mzt-gf'); toUnit(x, 'mzt-js'); }
  };
  Object.keys(TOUCH).forEach((k) => {
    const x = auto2(); if (k.indexOf('主店沒變') === 0) setStaff(x, x.emp, 'unit', 'mzt-lzl'); syncA(x, false, -3);
    const kept = !!kh(x); TOUCH[k](x); const n = jobs(x).length, was = at(x, A);
    syncA(x, true, 4); const d1 = x.sb.clockDailyApply_(dayT(1));
    ok(kept && was.includes('E30 support confirmed') && at(x, A).includes('E30 support confirmed') && homes(x) === B && !d1.data.rejected_jobs.length && !jobs(x).slice(n).some((j) => j.kind === 'deactivate'), 'OH ★同步看到停用 → 店端又啟用 → ' + k + ' → A 仍生效、隔日對帳不開停用單', { was, maps: mapOf(x, x.emp) });
  });
  (() => {   // 沒有人動過 → 記號有效，當下退回
    const x = auto2(); syncA(x, false, -3); setHomeTo(x, B); ok(at(x, A).includes('E30 support rejected'), 'OH 對照組：同步之後那一列沒人動過 → 換主店當下照舊退回', mapOf(x, x.emp));
  })();
  (() => {   // 同一個編號改指定給另一人：不沿用前一人的記號
    const x = auto2(), o = claimApprove(x, '獨另人', 'crew-oh4-pw-01', MZT_JS('pt')); giveMap(x, o.emp, B, 'J44', 'support'); syncA(x, false, -3); setHomeTo(x, B);
    const r = decide(x, A, 'E30', { emp_no: o.emp, role: 'support' }); [A, B].forEach((st) => post(x.sb, 'clockSetHome', { emp_no: o.emp, store_code: st }, x.tok));
    syncA(x, true, 4); const d1 = x.sb.clockDailyApply_(dayT(1)), m = mapOf(x, o.emp, A)[0] || {};
    ok(r.ok && m.emp_id === 'E30' && m.state === 'confirmed' && m.role === 'support' && !d1.data.rejected_jobs.length, 'OH ★同編號改指定給另一人 → 設主店又換走，不沿用前一人的記號、隔日不停', { r, m });
  })();
  (() => {   // 復職勾選過的，恢復失敗也等下次同步，不當下退回（總部還按得了重試）
    const x = auto2(); syncA(x, false, -3); active(x); claim(x); jobs(x).filter((j) => j.kind === 'deactivate').forEach((j) => finish(x, j.job_id));
    post(x.sb, 'staffReinstate', { emp_no: x.emp, accounts: [{ store_code: A, emp_id: 'E30' }, { store_code: B, emp_id: 'J09' }] }, x.tok); const ja = (jobs(x).find((j) => j.kind === 'reactivate' && j.store_code === A) || {}).job_id;
    claim(x); fail(x, ja); setHomeTo(x, B); retry(x, ja); finish(x, ja);
    ok((jobById(x, ja) || {}).state === 'done' && at(x, A).includes('E30 support confirmed'), 'OH ★復職勾選 → 恢復失敗 → 換主店 → 按重試照樣恢復', mapOf(x, x.emp));
  })();
  (() => {   // 同步結果寫不進去（屬性容量）：先丟掉 kept_home，其餘跟以前一樣；丟掉後換主店就等下次同步
    const put = (x, max) => { const real = x.sb.PropertiesService, p = real.getScriptProperties(); x.sb.console = Object.assign({}, console, { error: () => {} });
      x.sb.PropertiesService = { getScriptProperties: () => Object.assign({}, p, { getProperty: (q) => p.getProperty(q), setProperty: (q, v) => { if (q === 'CLOCK_SYNC_' + A && String(v).length > max) throw new Error('too big'); return p.setProperty(q, v); } }) }; };
    const x = auto2(); syncA(x, false, -3); const full = x.props['CLOCK_SYNC_' + A], bare = JSON.stringify(Object.assign(JSON.parse(full), { kept_home: undefined }));
    put(x, bare.length); let r = {}; try { r = syncA(x, false, -3); } catch (e) { r = { ok: false, e: e.message }; } const got = x.props['CLOCK_SYNC_' + A]; setHomeTo(x, B); const was = at(x, A); syncA(x, false, 4);
    ok(r.ok && full.length > bare.length && got === bare && was.includes('E30 support confirmed') && at(x, A).includes('E30 support rejected'), 'OH ★同步結果超過容量 → 丟掉 kept_home 照樣寫入，換主店改成下次同步才退回', { got, bare, was });
  })();
  // 排班頁新增（店裡的人按的）：退回過的帳號晚回填 → 不自動接成主店；一般退回照舊接
  (() => {
    const link = (x) => x.sb.clkHireLink_({ store: A, emp_id: 'E20', name: '獨主甲', by: '' }, new Date()).data;
    const x = kept(); decide(x, B, 'J09', { decision: 'reject' }); const r = link(x);
    ok(r.state === 'review' && r.reason === 'has_account' && homes(x) === '', 'OH ★排班頁新增 × 退回的舊帳號晚回填 → 不自動接、交總部', { r, maps: mapOf(x, x.emp) });
    const y = setup(); fail(y, y.a); setStaff(y, y.emp, 'unit', 'mzt-gf'); sug(y, A, 'E09'); decide(y, A, 'E09', { decision: 'reject' }); const r2 = link(y);
    ok(r2.state === 'linked' && homes(y) === A, 'OH 對照組：一般退回 × 排班頁新增 → 照舊接上', { r2, maps: mapOf(y, y.emp) });
  })();
  // 同店兩筆只給總部的帳號（外部審查第二輪 S1）：停用的不算；兩筆都可用 → 不自動選
  [['舊的停用中', false], ['兩筆都可用', true]].forEach(([label, both]) => {
    const x = pend(); active(x); finish(x, (offJobs(x)[0] || {}).job_id); post(x.sb, 'staffReinstate', { emp_no: x.emp, accounts: [] }, x.tok);
    moveA(x); const j = lastJob(x, 'add'); setStaff(x, x.emp, 'unit', 'mzt-js'); x.sb.clkAfterConfirm_(x.emp, 'mzt-gf', 'mzt-js', 'tester'); done(x, j.job_id, 'E20');
    if (both) x.sheets.staff_clock._data.forEach((r, i, all) => { if (r[2] === 'E09') r[all[0].indexOf('roster_active')] = 'TRUE'; });
    const pre = mapOf(x, x.emp, A).map((m) => m.emp_id + ' ' + m.state).join(), n = jobs(x).filter((q) => q.kind === 'add').length; moveA(x);
    ok(pre === 'E09 suggested,E20 suggested' && (both ? homes(x) === B && jobs(x).filter((q) => q.kind === 'add').length === n + 1 : homes(x) === A && mapOf(x, x.emp, A).find((m) => m.role === 'home').emp_id === 'E20'), 'OH ★同店兩筆只給總部的帳號 × ' + label + ' → ' + (both ? '不自動選、主店仍是 B' : '接上可用的那筆'), { pre, maps: mapOf(x, x.emp) });
  });
  // 首次支援的帳號被設成主店之後，名冊移除：不能變成沒有主店
  (() => {
    const x = setup(); hqHomeB(x); giveMap(x, x.emp, A, 'E09', 'support', { source: 'auto_support' });
    post(x.sb, 'clockSetHome', { emp_no: x.emp, store_code: A }, x.tok);
    x.sb.clockRosterApply_(A, [rosterRow('E09', '獨主甲', { active: false }), rosterRow('E01', '獨店長')], null, nowT(3));
    ok(homes(x) === A && mapOf(x, x.emp, A)[0].roster_active === 'FALSE' && post(x.sb, 'clockAlerts', {}, x.tok).data.home_stopped.some((m) => m.emp_id === 'E09'), 'OH ★主店是首次支援帳號、名冊移除 → 仍是主店、首頁列「主店打卡被停」', mapOf(x, x.emp));
    const y = setup(); hqHomeB(y); giveMap(y, y.emp, A, 'E09', 'support', { source: 'auto_support' });
    y.sb.clockRosterApply_(A, [rosterRow('E09', '獨主甲', { active: false }), rosterRow('E01', '獨店長')], null, nowT(3));
    ok(at(y, A) === 'E09 support rejected' && homes(y) === B, 'OH 首次支援（不是主店）名冊移除 → 照舊退回');
  })();

  // ---- 任何順序：配一個假打卡端（同一張單重送回同一個帳號、同名在職擋下），隨機排動作，每一步都查 ----
  const base = setup(), snap0 = snap(base);
  const NAME = '獨主甲';
  const svcAdd = (w, store, op, createThenFail) => {
    const l = w[store] = w[store] || [];
    let r = l.find((q) => q.op === op);
    if (!r) {
      if (l.some((q) => q.on)) return { ok: false, error: 'duplicate_name', message: '同名', roster: l.map((q) => rosterRow(q.id, NAME, { active: q.on })) };
      r = { id: (store === A ? 'E' : 'J') + (10 + l.length), op, on: true }; l.push(r);
    }
    return createThenFail ? { ok: false, error: 'timeout' } : { ok: true, emp_id: r.id, active: r.on };
  };
  // 同步員跑一輪。how：''＝正常、'timeout'＝打卡端建好了但沒回來、'refuse'＝永久失敗
  const sync = (x, w, how) => {
    w.t += 400;
    x.sb.clockOutboxClaim_(nowT(w.t)).data.jobs.forEach((j) => {
      let r = { ok: true };
      if (j.kind === 'add') {
        r = how === 'refuse' ? { ok: false, error: 'not_found' } : svcAdd(w, j.store_code, j.op_id, how === 'timeout');
        if (!j.adopt) delete r.roster;
      } else { const q = (w[j.store_code] || []).find((v) => v.id === j.emp_id); if (q) q.on = j.kind === 'reactivate'; }
      x.sb.clockOutboxDone_(j.job_id, r, nowT(w.t));
    });
  };
  const roster = (x, w) => [A, B].forEach((st) => x.sb.clockRosterApply_(st, [rosterRow(st === A ? 'E01' : 'J01', '別人')].concat((w[st] || []).map((q) => rosterRow(q.id, NAME, { active: q.on }))), null, nowT(w.t)));
  // 姓名比對：名冊上有、還沒對照的在職帳號 → 待確認（同「建立打卡對照」寫的列）
  const guess = (x, w) => [A, B].forEach((st) => (w[st] || []).forEach((q) => { if (q.on && !maps(x).some((m) => m.store_code === st && m.emp_id === q.id)) giveMap(x, x.emp, st, q.id, 'support', { state: 'suggested', source: 'name_match' }); }));
  const unitTo = (x, u) => { const old = staffOf(x, x.emp).unit; setStaff(x, x.emp, 'unit', u); x.sb.clkAfterConfirm_(x.emp, old, u, 'tester'); };
  const eachRow = (x, st, state, f) => mapOf(x, x.emp, st).filter((m) => m.state === state).forEach(f);
  let rs = Number(process.env.OH_SEED) || 20261231; const rnd = (n) => { rs = (rs * 1103515245 + 12345) % 2147483648; return Math.floor(rs / 2147483648 * n); };
  const reBack = (x, want) => {   // 新畫面復職：逐個帳號勾；開出來的恢復單要剛好是勾的那幾個（已有未完成恢復單的不重開）
    const p = post(x.sb, 'staffReinstate', { emp_no: x.emp, preview: true, accounts: [] }, x.tok); if (!p.ok) return;
    const key = (m) => m.store_code + ':' + m.emp_id, open = jobs(x).filter((j) => j.kind === 'reactivate' && ['pending', 'running'].includes(j.state)).map(key);
    const c = p.data.maps.filter(want), n = jobs(x).length, r = post(x.sb, 'staffReinstate', { emp_no: x.emp, accounts: c.map((m) => ({ store_code: m.store_code, emp_id: m.emp_id })) }, x.tok);
    if (!r.ok || jobs(x).slice(n).filter((j) => j.kind === 'reactivate').map(key).sort().join() !== c.map(key).filter((k) => !open.includes(k)).sort().join()) x.wrongBack = true;
  };
  const WORLD = {
    ok: (x, w) => sync(x, w, ''), timeout: (x, w) => sync(x, w, 'timeout'), refuse: (x, w) => sync(x, w, 'refuse'),
    retry: (x) => jobs(x).filter((j) => j.state === 'failed').forEach((j) => retry(x, j.job_id)),
    hqB: (x, w) => { const r = svcAdd(w, B, 'manual'); if (r.ok) decide(x, B, r.emp_id, { emp_no: x.emp, role: 'home' }); },
    toA: (x) => unitTo(x, 'mzt-gf'), toB: (x) => unitTo(x, 'mzt-js'), unclaim: (x) => setStaff(x, x.emp, 'unit', ''),
    addHome: (x) => post(x.sb, 'clockAddHome', { emp_no: x.emp }, x.tok),
    link: (x, w) => { const r = svcAdd(w, B, 'sched'); if (r.ok) x.sb.clkHireLink_({ store: B, emp_id: r.emp_id, name: NAME, by: '' }, new Date()); },
    guess, roster,
    build: (x, w) => x.sb.clockMapBuildApply_(Object.fromEntries([A, B].map((st) => [st, (w[st] || []).map((q) => rosterRow(q.id, NAME, { active: q.on }))])), nowT(w.t)),
    swapA: (x, w) => { (w[A] || []).forEach((q) => { q.on = false; }); svcAdd(w, A, 'swap' + (w[A] || []).length); roster(x, w); },
    yes: (x) => [A, B].forEach((st) => eachRow(x, st, 'suggested', (m) => decide(x, st, m.emp_id))),
    mgrYes: (x) => [A, B].forEach((st) => eachRow(x, st, 'suggested', (m) => decide(x, st, m.emp_id, {}, x.mgr.token))),
    mgrNo: (x) => [A, B].forEach((st) => eachRow(x, st, 'suggested', (m) => decide(x, st, m.emp_id, { decision: 'reject' }, x.mgr.token))),
    no: (x) => [A, B].forEach((st) => eachRow(x, st, 'suggested', (m) => decide(x, st, m.emp_id, { decision: 'reject' }))),
    setA: (x) => post(x.sb, 'clockSetHome', { emp_no: x.emp, store_code: A }, x.tok), setB: (x) => post(x.sb, 'clockSetHome', { emp_no: x.emp, store_code: B }, x.tok),
    stopOld: (x) => [A, B].forEach((st) => post(x.sb, 'clockOldHomeDecide', { emp_no: x.emp, store_code: st, deactivate: true }, x.tok)),
    off: active, leave: (x) => { setStaff(x, x.emp, 'last_day', dayT(-1)); }, daily: (x) => x.sb.clockDailyApply_(dayT(0)),
    back: (x) => post(x.sb, 'staffReinstate', { emp_no: x.emp, stores: [] }, x.tok),
    backAll: (x) => reBack(x, () => true), backSome: (x) => reBack(x, () => rnd(2) === 0),
    backOld: (x) => { const p = post(x.sb, 'staffReinstate', { emp_no: x.emp, preview: true }, x.tok); if (p.ok) { const n = jobs(x).length; post(x.sb, 'staffReinstate', { emp_no: x.emp, stores: p.data.maps.map((m) => m.store_code) }, x.tok); if (jobs(x).slice(n).some((j) => j.kind === 'reactivate' && !mapOf(x, x.emp).some((m) => m.store_code === j.store_code && m.emp_id === j.emp_id && m.state === 'confirmed'))) x.wrongBack = true; } }
  };
  const heldNow = (x) => { const js = jobs(x); return mapOf(x, x.emp).filter((m) => m.state === 'suggested' && m.source === 'created' && js.some((j) => j.kind === 'add' && j.state === 'done' && j.emp_id === m.emp_id && j.store_code === m.store_code)).map((m) => m.emp_id); };
  const check = (x, prev, k) => {
    const all = mapOf(x, x.emp), h = homes(x), out = [];
    if (h.split(',').length > 1) out.push('兩個主店');
    if (x.wrongBack) { x.wrongBack = false; out.push('復職恢復錯帳號'); }
    if (prev.home && !h) out.push('主店不見了');
    const pj = prev.jobs; jobs(x).slice(pj).forEach((j) => { if (j.kind === 'deactivate' && all.some((m) => m.store_code === j.store_code && m.emp_id === j.emp_id && m.state === 'rejected')) out.push('停到按過不對的'); });
    const hm = all.find((m) => m.state === 'confirmed' && m.role === 'home'), was = hm && prev.maps.find((m) => m.store_code === hm.store_code && m.emp_id === hm.emp_id);
    if ((k === 'toA' || k === 'toB' || k === 'addHome') && hm && was && was.state !== 'confirmed' && hm.roster_active === 'FALSE') out.push('主店指到停用帳號');
    // 只給總部的待確認帳號：店長哪裡都看不到，也動不了
    const heldRows = prev.maps.filter((m) => prev.held.includes(m.emp_id));
    if ((k === 'mgrYes' || k === 'mgrNo') && heldRows.some((m) => !all.some((q) => q.emp_id === m.emp_id && q.state === 'suggested'))) out.push('店長動了只給總部的');
    if (k.indexOf('mgr') !== 0 && heldNow(x).some((id) => post(x.sb, 'clockMapList', {}, x.mgr.token).data.suggested.concat(post(x.sb, 'clockAlerts', {}, x.mgr.token).data.pending_confirm.items).some((m) => m.emp_id === id))) out.push('店長看到只給總部的');
    if (k === 'build' && all.some((m) => m.state !== 'rejected' && !prev.maps.some((q) => q.store_code === m.store_code && q.emp_id === m.emp_id) && heldRows.some((q) => q.store_code === m.store_code))) out.push('替已有只給總部帳號的人又建一列');
    const pf = staffOf(x, x.emp);
    if (hm && pf.status !== 'disabled' && !pf.last_day && all.some((m) => m.state === 'confirmed' && m.source === 'auto_support' && m.role === 'support' && m.roster_active === 'FALSE' && (JSON.parse(x.props['CLOCK_SYNC_' + m.store_code] || '{}').kept_home || []).includes(m.emp_id) && prev.maps.some((q) => q.emp_id === m.emp_id && q.store_code === m.store_code && q.role === 'home'))) out.push('停用的首次支援帳號降支援沒轉退回');
    // 帳號不遺失：做完的 add 單，帳號一定有對照列
    jobs(x).forEach((j) => { if (j.kind === 'add' && j.state === 'done' && !all.some((m) => m.store_code === j.store_code && m.emp_id === j.emp_id)) out.push('帳號遺失'); });
    return out;
  };
  const world = (seq) => {
    restore(base, snap0); const w = { t: 0 }, x = base;
    for (let i = 0; i < seq.length; i++) {
      const prev = { home: homes(x), jobs: jobs(x).length, maps: mapOf(x, x.emp), held: heldNow(x) };
      WORLD[seq[i]](x, w);
      const e = check(x, prev, seq[i]);
      if (e.length) return e[0] + '：' + seq.slice(0, i + 1).join('>');
    }
    // 收尾：人在職、單位是哪家店 → 主店就是那家，不然總部首頁一定有東西可以處理
    const p = staffOf(x, x.emp);
    const st = { 'mzt-gf': A, 'mzt-js': B }[p.unit];
    if (st && p.status !== 'disabled' && !p.last_day && homes(x) !== st) {
      const al = post(x.sb, 'clockAlerts', {}, x.tok).data;
      if (!al.no_home_map.includes(x.emp) && !al.outbox_failed.some((j) => j.emp_no === x.emp) && !jobs(x).some((j) => j.kind === 'add' && j.store_code === st && (j.state === 'pending' || j.state === 'running')) && !al.pending_confirm.items.some((m) => m.emp_no === x.emp && m.store_code === st) && !al.unmapped.some((m) => m.emp_no === x.emp && m.store_code === st)) return '主店不在單位那家又沒人知道：' + seq.join('>');
    }
    return '';
  };
  // 驗收員給的順序原樣
  [['擋項1', ['timeout', 'hqB', 'guess', 'no', 'off', 'retry', 'ok', 'daily']], ['擋項2', ['unclaim', 'hqB', 'timeout', 'guess', 'toA', 'daily']],
    ['建議3', ['hqB', 'ok', 'off', 'ok', 'back', 'addHome', 'ok']], ['建議3 調店', ['hqB', 'toB', 'ok', 'off', 'ok', 'back', 'toA', 'ok']], ['建議4', ['refuse', 'hqB', 'toB', 'toA', 'retry', 'ok']]].forEach(([label, seq]) => {
    const e = world(seq); ok(e === '', 'OH ★假打卡端重現：' + label + '（' + seq.join('>') + '）', e);
  });
  ok(homes(base) === A, 'OH ★A 單 failed 就調到 A → 原單重試成功後主店是 A', mapOf(base, base.emp));
  // 調到 A 之後又調回 B，A 單才成功：過期的調店不能再搶主店（沿用原單、在主店建帳號、調店單三種來源都一樣）
  [['沿用原單', ['hqB', 'toB', 'toA', 'toB', 'ok']], ['沿用 failed 原單', ['refuse', 'hqB', 'toB', 'toA', 'toB', 'ok']], ['在主店建打卡帳號', ['ok', 'link', 'toB', 'addHome', 'toA', 'ok']], ['調店單', ['ok', 'toB', 'toA', 'ok']]].forEach(([label, seq]) => {
    const e = world(seq), want = seq.lastIndexOf('toB') > seq.lastIndexOf('toA') ? B : A;
    ok(e === '' && homes(base) === want, 'OH ★調店又調回 × ' + label + ' → 主店跟著最後的單位（' + want + '）', { e, maps: mapOf(base, base.emp).map((m) => [m.store_code, m.emp_id, m.role, m.state].join(' ')) });
  });
  // 固定亂數種子（結果可重現）
  const ks = Object.keys(WORLD), bad = {}; const N = Number(process.env.OH_N) || 1500;
  for (let i = 0; i < N; i++) {
    const e = world(Array.from({ length: 9 }, () => ks[rnd(ks.length)]));
    if (e) { const t = e.split('：')[0]; (bad[t] = bad[t] || []).push(e); }
  }
  ok(Object.keys(bad).length === 0, 'OH ★隨機 ' + N + ' 種順序、每種 9 個動作：至多一個主店、有主店不會不見、不停按過不對的、不指到停用帳號、帳號不遺失、復職不恢復錯帳號', Object.keys(bad).map((t) => [t, bad[t].length, bad[t].sort((p, q) => p.length - q.length).slice(0, 3)]));
})();

console.log(`\n通過 ${passed}／${passed + failed}`);
process.exit(failed ? 1 : 0);
