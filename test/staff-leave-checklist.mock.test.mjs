// node test/staff-leave-checklist.mock.test.mjs —— 離職提醒的後端讀取 staffLeaveChecklist（docs/personnel/spec.md「離職提醒」）
// 假 GAS 框架照抄 apv-leave-register.mock.test.mjs；全程走 doPost。
// ⚠ 姓名、編號全是假資料（測試甲、DZY9xx）；dzy 是 public repo，不得出現真實同仁資料。

'use strict';

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(__dirname, '..', 'apps-script', 'platform');
const FILES = ['Auth.gs', 'Users.gs', 'Staff.gs', 'Regions.gs', 'StaffClock.gs', 'Perms.gs', 'PermActions.gs', 'ApprovalRoute.gs', 'Approvals.gs', 'ApprovalAdvMonthly.gs', 'Code.gs'];
const SRC = FILES.map((f) => [f, fs.readFileSync(path.join(DIR, f), 'utf8')]);

let passed = 0;
let failed = 0;
function ok(cond, label, extra) {
  if (cond) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); }
}
const J = (x) => JSON.stringify(x);
const eq = (a, b) => J(a) === J(b);

// ── GAS 假物件 ──────────────────────────────────────────────
function makeSheet(rows) {
  const data = (rows || []).map((r) => r.slice());
  const fmt = {};
  return {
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
    _data: data,
    _fmt: fmt
  };
}
const bytes = (v) => (Buffer.isBuffer(v) ? v : typeof v === 'string' ? Buffer.from(v, 'utf8') : Buffer.from(v.map((b) => (b < 0 ? b + 256 : b) & 0xff)));
const signed = (buf) => Array.from(buf, (b) => (b > 127 ? b - 256 : b));

function load(seed) {
  const sheets = {};
  Object.keys(seed).forEach((k) => { sheets[k] = makeSheet(seed[k]); });
  const ss = { getSheetByName: (n) => sheets[n] || null, insertSheet: (n) => { sheets[n] = makeSheet([]); return sheets[n]; } };
  const cache = new Map();
  const props = { HMAC_SECRET: 'fake-hmac-for-approval-tests' };
  const locks = { tries: 0, busy: false };
  const sandbox = {
    console,
    SpreadsheetApp: { getActive: () => ss },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      computeDigest: (_a, v) => signed(crypto.createHash('sha256').update(bytes(v)).digest()),
      computeHmacSha256Signature: (v, k) => signed(crypto.createHmac('sha256', bytes(k)).update(bytes(v)).digest()),
      base64Encode: (d) => bytes(d).toString('base64'),
      base64Decode: (s) => signed(Buffer.from(String(s), 'base64')),
      getUuid: () => crypto.randomUUID()
    },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] || null, setProperty: (k, v) => { props[k] = v; } }) },
    CacheService: { getScriptCache: () => ({
      get: (k) => { const e = cache.get(k); if (!e) return null; if (e.exp && Date.now() > e.exp) { cache.delete(k); return null; } return e.v; },
      put: (k, v, ttl) => cache.set(k, { v, exp: ttl ? Date.now() + ttl * 1000 : null }),
      remove: (k) => cache.delete(k)
    }) },
    ContentService: { MimeType: { JSON: 'JSON' }, createTextOutput: (t) => ({ setMimeType() { return this; }, getContent: () => t }) },
    LockService: { getScriptLock: () => ({ tryLock: () => { locks.tries++; return !locks.busy; }, releaseLock() {} }) }
  };
  vm.createContext(sandbox);
  SRC.forEach(([f, code]) => vm.runInContext(code, sandbox, { filename: f }));
  return { sb: sandbox, sheets, cache, props, locks };
}

// ── 假人員（全部虛構）──
// [編號, 姓名, 帳號角色, 單位, 部門, 職稱, 狀態]
const PEOPLE = [
  ['DZY901', '測試甲', 'staff', 'mala-gf', '', 'ft'],         // 光復店員（送件人）
  ['DZY902', '測試乙', 'staff', 'mala-gf', '', 'sm'],         // 光復店長
  ['DZY903', '測試丙', 'staff', 'mala-hq', '', 'odir'],       // 小辛辣總監
  ['DZY904', '測試丁', 'staff', 'dzy-hq', 'mgmt', 'gm'],      // 總經理
  ['DZY905', '測試戊', 'staff', 'dzy-hq', 'mgmt', 'ceo'],     // 執行長
  ['DZY906', '測試己', 'staff', 'dzy-hq', 'mgmt', 'chair'],   // 董事長
  ['DZY907', '測試庚', 'staff', 'dzy-hq', 'purchase', 'hs'],  // 採購同仁（承辦）
  ['DZY908', '測試辛', 'staff', 'dzy-hq', 'purchase', 'hm'],  // 採購主管
  ['DZY909', '測試壬', 'staff', 'dzy-hq', 'fin', 'hs'],       // 財務同仁（承辦）
  ['DZY910', '測試癸', 'hr', 'dzy-hq', 'hr', 'hm'],           // 人資主管（platform.staff）
  ['DZY911', '測試子', 'hr', 'dzy-hq', 'hr', 'hs'],           // 人資同仁（platform.staff）
  ['DZY912', '測試丑', 'staff', 'dzy-hq', 'fin', 'hm'],       // 財務主管
  ['DZY913', '測試寅', 'staff', 'mzt-gf', '', 'sm'],          // 墨竹亭店長
  ['DZY914', '測試卯', 'staff', 'dzy-hq', 'it', 'hs'],        // 資訊部同仁（與簽核無關的人）
  ['DZY915', '測試辰', 'staff', 'mala-gf', '', 'pt'],         // 光復計時（另一位同店同仁）
  ['DZY916', '測試巳', 'staff', 'mala-hq', '', 'osv'],        // 小辛辣區督導（oam 2026-10-20 停用）
  ['DZY917', '測試午', 'staff', 'mala-gf', '', 'ft', 'unclaimed'],   // 還沒開通
  ['DZY918', '測試未', 'staff', 'ck', '', 'ft'],              // 央廚店員
  ['DZY919', '測試申', 'staff', 'ck', '', 'fm'],              // 央廚廠長（2026-10-20 起央廚不設店長）
  ['DZY920', '測試酉', 'staff', 'dzy-hq', 'hr', 'hs'],        // 人資部同仁但帳號沒有「同仁名單」權限（能承辦、不能登記離職）
  ['DZY921', '測試戌', 'staff', 'mala-gf', '', 'ft']          // 光復店員（第二位離職對象）
];
const ADMIN_PW = 'fake-admin-pw-01';
const MZ = (emp) => 'u' + emp.slice(3);

function freshApp(opts) {
  opts = opts || {};
  const hasher = load({ users: [[]], roles: [[]], module_secrets: [[]], login_log: [[]] }).sb;
  const salt = 'salt-x';
  const hash = hasher.hashPassword_('fake-staff-pw-1', salt);
  const users = [['id', 'username', 'name', 'role', 'node', 'salt', 'hash', 'active', 'created_at', 'last_login_at'],
    ['u001', 'BOSS', '系統管理者', 'admin', '', salt, hasher.hashPassword_(ADMIN_PW, salt), 'TRUE', '', '']];
  PEOPLE.forEach((p) => users.push([MZ(p[0]), p[0], p[1], p[2], '', salt, hash, 'TRUE', '', '']));
  const app = load({
    users, roles: [['role', 'name_zh', 'perms'], ['admin', '系統管理者', '*'], ['staff', '員工', 'platform.self'], ['hr', '人資', 'platform.staff,platform.self']],
    module_secrets: [['backend_id', 'level', 'secret']], login_log: [['at', 'username', 'ip_hash', 'result']]
  });
  const sb = app.sb;
  // 2026-11-18 起新單只能送個人代墊／單位請款（測在 test/apv-remit.mock.test.mjs）。本檔測的是共用簽核引擎，用舊「費用請款」一關制最好讀：
  // 這裡把 expense 放回「可新送」，等於模擬 11/18 以前（舊單退回再送仍走這套引擎）
  if (!opts.noLegacyExpense) sb.APV_SUBMIT_TYPES.push('expense');
  sb.setupStaff();
  const st = app.sheets.staff;
  PEOPLE.forEach((p) => {
    const row = new Array(sb.STF_COL_COUNT).fill('');
    const put = (k, v) => { row[sb.STF_COL[k]] = v; };
    put('emp_no', p[0]); put('user_id', MZ(p[0])); put('name', p[1]); put('status', p[6] || 'active');
    put('unit', p[3]); put('dept', p[4]); put('title', p[5]);
    st._data.push(row);
  });
  if (!opts.noSetup) sb.setupApprovals();
  app.tok = {};
  app.tok.admin = sb.issueToken_({ id: 'u001', role: 'admin', node: '' });
  PEOPLE.forEach((p) => { app.tok[p[0]] = sb.issueToken_({ id: MZ(p[0]), role: p[2], node: '' }); });
  return app;
}

function post(app, who, action, payload) {
  const token = who === null ? 'bad.token' : (app.tok[who] || who);
  return JSON.parse(app.sb.doPost({ postData: { contents: JSON.stringify({ action, token, payload: payload || {} }) } }).getContent());
}
const col = (headers) => { const m = {}; headers.forEach((h, i) => { m[h] = i; }); return m; };
function rowsOf(app, sheet, headers) {
  const c = col(headers);
  return (app.sheets[sheet]._data.slice(1)).map((r) => { const o = {}; Object.keys(c).forEach((h) => { o[h] = r[c[h]]; }); return o; });
}
const FORMS = (app) => rowsOf(app, 'apv_forms', ['id', 'type', 'status', 'sender', 'unit', 'subject', 'amount', 'body_json', 'route_json', 'step', 'step_at', 'handler_dept', 'created_at', 'updated_at', 'rev', 'client_id']);
const EVENTS = (app, id) => rowsOf(app, 'apv_events', ['at', 'form_id', 'rev', 'actor', 'action', 'note', 'sha256']).filter((e) => !id || e.form_id === id);
const FILEROWS = (app) => rowsOf(app, 'apv_files', ['id', 'owner', 'form_id', 'path', 'bytes', 'sha256', 'created_at', 'kind', 'state', 'seq', 'rev', 'deleting_at']);
const formOf = (app, id) => FORMS(app).find((f) => f.id === id);
function setCell(app, sheet, headers, id, key, val, idKey) {
  const c = col(headers);
  const row = app.sheets[sheet]._data.find((r, i) => i > 0 && r[c[idKey || 'id']] === id);
  row[c[key]] = val;
}
const FORM_H = ['id', 'type', 'status', 'sender', 'unit', 'subject', 'amount', 'body_json', 'route_json', 'step', 'step_at', 'handler_dept', 'created_at', 'updated_at', 'rev', 'client_id'];
const FILE_H = ['id', 'owner', 'form_id', 'path', 'bytes', 'sha256', 'created_at', 'kind', 'state', 'seq', 'rev', 'deleting_at'];
const ageStep = (app, id, ms) => setCell(app, 'apv_forms', FORM_H, id, 'step_at', Date.now() - ms);
const HOUR = 3600 * 1000;
const SHA = 'a'.repeat(64);

let cid = 0;
const newCid = () => 'client-' + (++cid) + '-' + crypto.randomBytes(4).toString('hex');
function upload(app, emp, kind) {
  const r = app.sb.apvFileRegister_(emp, { kind: kind || 'receipt', bytes: 1000, sha256: SHA });
  if (!r.ok) throw new Error('upload 失敗 ' + J(r));
  if (!app.sb.apvFileCommit_(r.id).ok) throw new Error('commit 失敗');   // jobs 在 rename 成功後呼叫
  return r.id;
}
const expenseBody = (o) => Object.assign({ spend_date: '2026-10-17', category: 'repair', amount: 800, desc: '測試維修', payee: 'self' }, o || {});
function sendExpense(app, emp, amount, extra) {
  const f = upload(app, emp);
  const r = post(app, emp, 'apvSubmit', Object.assign({ client_id: newCid(), type: 'expense', body: expenseBody({ amount }), files: [f] }, extra || {}));
  r.file = f;
  return r;
}
const purchaseBody = (o) => Object.assign({ items: [{ name: '測試品', qty: 2, unit: '個', price: 100 }], purpose: '測試用途', need_date: '2026-10-30' }, o || {});
const getForm = (app, who, id) => post(app, who, 'apvGet', { id });
const decide = (app, who, id, decision, o) => {
  const g = getForm(app, 'admin', id).data.form;
  return post(app, who, 'apvDecide', Object.assign({ id, rev: g.rev, step: g.step, decision }, o || {}));
};
const idRe = (() => { const d = new Date(Date.now() + 8 * HOUR); const p = (n) => String(n).padStart(2, '0'); return String(d.getUTCFullYear() % 100) + p(d.getUTCMonth() + 1) + p(d.getUTCDate()); })();


const pad2 = (n) => String(n).padStart(2, '0');
const dayT = (days) => { const d = new Date(Date.now() + 8 * HOUR + (days || 0) * 24 * HOUR); return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate()); };

const ask = (app, who, emp) => post(app, who, 'staffLeaveChecklist', { emp_no: emp });
const dump = (app) => JSON.stringify(Object.keys(app.sheets).sort().map((k) => [k, app.sheets[k]._data]));
const todoIds = (app, who) => post(app, who, 'apvTodo').data.sign.map((f) => f.id);

// ── A. 件數與店長身分 ─────────────────────────────────────
{
  const app = freshApp();
  let r = ask(app, 'DZY910', 'DZY902');
  ok(r.ok && r.data.pending_sign === 0 && r.data.store_lead === true, 'A 沒有待簽單 → 0；店長 → store_lead', r);
  const a = sendExpense(app, 'DZY901', 800);
  const b = sendExpense(app, 'DZY915', 900);
  ok(a.ok && b.ok, 'A 前置：兩張單送出', [a, b]);
  const before = dump(app);
  app.locks.tries = 0;
  r = ask(app, 'DZY910', 'DZY902');
  ok(r.ok && r.data.pending_sign === 2, 'A 兩張輪到店長簽 → 2', r);
  ok(r.data.pending_sign === todoIds(app, 'DZY902').length, 'A 件數與他自己的「待我簽」一致');
  ok(eq(Object.keys(r.data).sort(), ['emp_no', 'pending_self_sign', 'pending_sign', 'store_lead']) && r.data.pending_self_sign === 0, 'A ★只回件數與是否，不回任何單據欄位', r.data);
  const txt = J(r);
  ok(txt.indexOf(a.data.id) === -1 && txt.indexOf('測試維修') === -1 && txt.indexOf('800') === -1, 'A ★回應裡沒有單號、內容、金額', txt);
  ok(app.locks.tries === 0 && dump(app) === before, 'A ★純讀取：不上鎖、任何分頁都沒被改', app.locks.tries);
  r = ask(app, 'DZY910', 'DZY901');
  ok(r.ok && r.data.pending_sign === 0 && r.data.store_lead === false, 'A 店員：0 件、不是店長', r);
  r = ask(app, 'DZY910', 'DZY919');
  ok(r.ok && r.data.store_lead === true, 'A 廠長也算', r);
  r = ask(app, 'DZY910', 'DZY903');
  ok(r.ok && r.data.store_lead === false, 'A 品牌總監不算', r);
}

// ── B. 權限（沿用登記離職那一套）────────────────────────────
{
  const app = freshApp();
  sendExpense(app, 'DZY901', 800);
  const deny = (who, emp, code, label) => {
    const r = ask(app, who, emp);
    ok(r.ok === false && (!code || r.code === code) && !r.data && J(r).indexOf('pending_') === -1, label, r);
  };
  deny('DZY901', 'DZY902', 'no_perm', 'B 一般店員查店長 → 擋');
  deny('DZY914', 'DZY902', 'no_perm', 'B 資訊部同仁 → 擋');
  deny('DZY920', 'DZY902', 'no_perm', 'B 人資部但沒有同仁名單權限 → 擋');
  deny('DZY913', 'DZY901', 'no_perm', 'B 別品牌店長 → 擋');
  deny('DZY902', 'DZY902', 'self_leave', 'B 店長查自己 → 擋');
  deny(null, 'DZY902', null, 'B 壞 token → 擋');
  deny('DZY902', 'DZY999', 'not_found', 'B 查無此人');
  const r = ask(app, 'DZY902', 'DZY901');
  ok(r.ok && r.data.pending_sign === 0 && r.data.store_lead === false, 'B 店長查自己店的店員 → 可（本來就能替他登記離職）', r);
  // 同級：同店第二位店長
  app.sheets.staff._data.find((x) => x[0] === 'DZY915')[app.sb.STF_COL.title] = 'sm';
  const p = post(app, 'DZY902', 'staffLeave', { emp_no: 'DZY915', last_day: dayT(1) });
  const q = ask(app, 'DZY902', 'DZY915');
  ok(p.ok === false && q.ok === false && p.code === q.code, 'B ★同級：不能登記離職的人，也讀不到件數（同一個錯誤碼）', [p, q]);
}

// ── C. 停用之後：單子自動往上走（提示文字的依據）─────────────
{
  const app = freshApp();
  const a = sendExpense(app, 'DZY901', 800);
  ok(eq(todoIds(app, 'DZY903'), []), 'C 停用前：總監沒有待簽');
  const d = post(app, 'DZY910', 'staffSetActive', { emp_no: 'DZY902', active: false });
  ok(d.ok, 'C 停用店長', d);
  ok(eq(todoIds(app, 'DZY903'), [a.data.id]), 'C ★不用改派，單子自動輪到上一級', todoIds(app, 'DZY903'));
  let r = ask(app, 'DZY910', 'DZY902');
  ok(r.ok && r.data.pending_sign === 0 && r.data.store_lead === true, 'C 停用後本人 0 件、仍看得出是店長', r);
  r = ask(app, 'DZY910', 'DZY903');
  ok(r.ok && r.data.pending_sign === 1, 'C 上一級多 1 件', r);
}

// ── D. 值班主管、兼任店長、月底彙整清單、還沒建表 ───────────────
{
  const app = freshApp();
  const sb = app.sb;
  const addMap = (emp, duty, state) => {
    const row = sb.CLK_MAP_HEADERS.map(() => '');
    const put = (k, v) => { row[sb.CLK_MAP_HEADERS.indexOf(k)] = v; };
    put('emp_no', emp); put('store_code', 'SSLGF'); put('emp_id', 'E' + emp.slice(3)); put('role', 'home'); put('state', state); put('duty_mgr', duty);
    app.sheets.staff_clock._data.push(row);
  };
  addMap('DZY901', 'TRUE', 'confirmed');
  addMap('DZY915', 'TRUE', 'pending');
  addMap('DZY921', 'FALSE', 'confirmed');
  ok(ask(app, 'DZY910', 'DZY901').data.store_lead === true, 'D 打卡端的值班主管（已確認對照）→ 算');
  ok(ask(app, 'DZY910', 'DZY915').data.store_lead === false, 'D 對照還沒確認 → 不算');
  ok(ask(app, 'DZY910', 'DZY921').data.store_lead === false, 'D 有對照但不是值班主管 → 不算');
  const real = sb.permActingUnitsOf_;
  sb.permActingUnitsOf_ = (emp) => (emp === 'DZY921' ? ['mala-gf'] : real(emp));
  ok(ask(app, 'DZY910', 'DZY921').data.store_lead === true, 'D 兼任店長 → 算');
  sb.permActingUnitsOf_ = real;

  // 個人代墊月底彙整清單：輪到他簽的也要算
  const H = sb.APV_ADVM_HEADERS;
  if (!app.sheets.apv_adv_monthly) app.sheets.apv_adv_monthly = app.sb.SpreadsheetApp.getActive().insertSheet('apv_adv_monthly');
  if (!app.sheets.apv_adv_monthly._data.length) app.sheets.apv_adv_monthly._data.push(H.slice());
  const o = { id: 'ADM-202612-DZY901', month: '2026-12', emp: 'DZY901', unit: 'mala-gf', dept: '', status: 'signing', count: 1, total: 100,
    route_json: J({ v: 1, matrix: { v: 1, table: 'monthly' }, steps: [{ role: 'ceo', status: 'pending', of: 'DZY901', mx: true }] }), step: 0, rev: 1, sha256: SHA, created_at: 1, updated_at: 1 };
  app.sheets.apv_adv_monthly._data.push(H.map((h) => o[h]));
  const r = ask(app, 'DZY910', 'DZY905');
  ok(r.ok && r.data.pending_sign === 1, 'D 月底彙整清單輪到他簽 → 算 1 件', r);
}
{
  const app = freshApp({ noSetup: true });
  const r = ask(app, 'DZY910', 'DZY902');
  ok(r.ok && r.data.pending_sign === null && r.data.pending_self_sign === null && r.data.store_lead === true, 'D 表單簽核沒建表 → pending_sign=null，其他照回', r);
}
// 名單的紀錄分頁、組織分頁缺了：回錯誤，不可順手建表
for (const name of ['STF_SHEET_LOG', 'STF_SHEET_ORG']) {
  const app = freshApp();
  delete app.sheets[app.sb[name]];
  const before = dump(app);
  const r = ask(app, 'DZY910', 'DZY902');
  ok(r.ok === false && r.code === 'setup_failed' && !r.data && dump(app) === before, 'D ★缺分頁（' + name + '）→ 回錯誤，分頁集合與內容都沒變', [r, Object.keys(app.sheets)]);
}

// ── E. 本人簽名關與一般待簽分開數 ─────────────────────────────
const leaveForm = (app, sender, subject) => {
  const r = post(app, sender, 'apvSubmit', { client_id: newCid(), type: 'personnel', subject,
    body: { kind: 'leave', effective: '2026-12-31', from: { unit: 'mala-gf', title: 'ft' }, to: {}, reason: '測試原因' }, files: [] });
  if (!r.ok) throw new Error('送離職單失敗 ' + J(r));
  return r.data.id;
};
const counts = (app, emp) => { const d = ask(app, 'DZY910', emp).data; return [d.pending_self_sign, d.pending_sign]; };
{
  const app = freshApp();
  ok(eq(counts(app, 'DZY901'), [0, 0]), 'E 兩種都 0', counts(app, 'DZY901'));
  const id = leaveForm(app, 'DZY902', 'DZY901');
  ok(eq(todoIds(app, 'DZY901'), [id]), 'E 前置：他自己的離職單等他本人簽名');
  ok(eq(counts(app, 'DZY901'), [1, 0]), 'E ★只有本人簽名單 → 本人 1、一般 0', counts(app, 'DZY901'));
  sendExpense(app, 'DZY915', 800);
  ok(eq(counts(app, 'DZY902'), [0, 1]), 'E ★只有一般待簽 → 本人 0、一般 1', counts(app, 'DZY902'));
  // 兩者都有：讓 DZY901 也有一張一般待簽（把他升成同店店長）
  app.sheets.staff._data.find((x) => x[0] === 'DZY901')[app.sb.STF_COL.title] = 'sm';
  ok(eq(counts(app, 'DZY901'), [1, 1]), 'E ★兩者都有 → 各 1', counts(app, 'DZY901'));
  for (const who of ['DZY914', 'DZY915', 'DZY913', null]) {
    const r = ask(app, who, 'DZY901');
    ok(r.ok === false && !r.data && J(r).indexOf('pending_') === -1, 'E 無權限（' + who + '）兩個件數都拿不到', r);
  }
  // 提示文字的依據：本人簽名單在停用後停住、不能改派；最後上班日當天起不能登入
  const l = post(app, 'DZY910', 'staffLeave', { emp_no: 'DZY901', last_day: dayT(0) });
  ok(l.ok && post(app, 'DZY901', 'apvTodo').ok === false, 'E ★最後上班日當天起本人就不能登入簽名', l);
  ok(eq(counts(app, 'DZY901'), [1, 1]), 'E 帳號還沒停用前件數照算', counts(app, 'DZY901'));
  post(app, 'DZY910', 'staffSetActive', { emp_no: 'DZY901', active: false });
  const g = getForm(app, 'admin', id).data.form;
  ok(g.status === 'exception', 'E ★停用後本人簽名單停住（exception）', g.status);
  const re = post(app, 'DZY910', 'apvReassign', { id, rev: g.rev, step: g.step, to: 'DZY902', reason: '測試' });
  ok(re.ok === false, 'E ★本人簽名關不能改派', re);
  ok(eq(counts(app, 'DZY901'), [0, 0]), 'E 停用後兩個都 0', counts(app, 'DZY901'));
}

// ── F. 表單簽核 apvGet 的離職登記現況：名單分頁沒備齊不可順手建表 ─────
for (const name of ['STF_SHEET_LOG', 'STF_SHEET_ORG']) {
  const app = freshApp();
  const id = leaveForm(app, 'DZY902', 'DZY901');
  setCell(app, 'apv_forms', FORM_H, id, 'status', 'handling');
  let r = getForm(app, 'DZY910', id);
  ok(r.ok && !!r.data.leave_info, 'F 前置：人資開承辦中的離職單拿得到離職登記現況', r);
  delete app.sheets[app.sb[name]];
  const before = dump(app);
  r = getForm(app, 'DZY910', id);
  ok(!(r.ok && r.data.leave_info) && dump(app) === before, 'F ★缺分頁（' + name + '）→ 不回現況、分頁集合與內容都沒變', [r.ok, r.error, Object.keys(app.sheets)]);
}

// ── G. 改派給他的費用請款：停用後直接往上一級（提示文字的依據）─────
{
  const app = freshApp();
  const a = sendExpense(app, 'DZY915', 800);
  let g = getForm(app, 'admin', a.data.id).data.form;
  const re = post(app, 'DZY910', 'apvReassign', { id: a.data.id, rev: g.rev, step: g.step, to: 'DZY904', reason: '測試' });
  ok(re.ok && eq(todoIds(app, 'DZY904'), [a.data.id]), 'G 前置：店長那一關改派給總經理', re);
  post(app, 'DZY910', 'staffSetActive', { emp_no: 'DZY904', active: false });
  ok(eq(todoIds(app, 'DZY902'), []) && eq(todoIds(app, 'DZY903'), [a.data.id]), 'G ★停用後不回原本那一關的店長，直接到上一級', [todoIds(app, 'DZY902'), todoIds(app, 'DZY903')]);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
