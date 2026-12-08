// node test/apv-remit-recur.mock.test.mjs —— 匯款清單：例行款＋手動新增匯款（2026-12-08，docs/remit/progress.md「例行款＋手動新增匯款」）
// 沙盒、假人員照抄 test/apv-remit.mock.test.mjs，多兩位：DZY920 財務同仁（央廚會計）、DZY921 有 platform.remit 但不是會計（資訊部）。
// ⚠ 姓名、編號全是假資料；dzy 是 public repo。

'use strict';

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(__dirname, '..', 'apps-script', 'platform');
const FILES = ['Auth.gs', 'Users.gs', 'Staff.gs', 'Regions.gs', 'Perms.gs', 'PermActions.gs', 'ApprovalRoute.gs', 'Approvals.gs', 'Code.gs'];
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
  ['DZY909', '測試壬', 'remit', 'dzy-hq', 'fin', 'hs'],       // 財務同仁（承辦）
  ['DZY910', '測試癸', 'hr', 'dzy-hq', 'hr', 'hm'],           // 人資主管（platform.staff）
  ['DZY911', '測試子', 'hr', 'dzy-hq', 'hr', 'hs'],           // 人資同仁（platform.staff）
  ['DZY912', '測試丑', 'remit', 'dzy-hq', 'fin', 'hm'],       // 財務主管
  ['DZY913', '測試寅', 'staff', 'mzt-gf', '', 'sm'],          // 墨竹亭店長
  ['DZY914', '測試卯', 'staff', 'dzy-hq', 'it', 'hs'],        // 資訊部同仁（與簽核無關的人）
  ['DZY915', '測試辰', 'staff', 'mala-gf', '', 'pt'],         // 光復計時（另一位同店同仁）
  ['DZY916', '測試巳', 'staff', 'mala-hq', '', 'osv'],        // 小辛辣區督導（oam 2026-10-20 停用）
  ['DZY917', '測試午', 'staff', 'mala-gf', '', 'ft', 'unclaimed'],   // 還沒開通
  ['DZY918', '測試未', 'staff', 'ck', '', 'ft'],              // 央廚店員
  ['DZY919', '測試申', 'staff', 'ck', '', 'fm'],              // 央廚廠長（2026-10-20 起央廚不設店長）
  ['DZY920', '測試酉', 'remit', 'dzy-hq', 'fin', 'hs'],       // 財務同仁（央廚會計）
  ['DZY921', '測試戌', 'remit', 'dzy-hq', 'it', 'hs']         // 有匯款清單權限、但不是任何單位的會計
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
    users, roles: [['role', 'name_zh', 'perms'], ['admin', '系統管理者', '*'], ['staff', '員工', 'platform.self'], ['hr', '人資', 'platform.staff,platform.self'], ['remit', '財務（匯款清單）', 'platform.self,platform.remit']],
    module_secrets: [['backend_id', 'level', 'secret']], login_log: [['at', 'username', 'ip_hash', 'result']]
  });
  const sb = app.sb;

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

// ============================================================
// 例行款＋手動新增匯款（Approvals.gs 第 12 節）
// ============================================================
const advBody = (o) => Object.assign({ spend_date: '2026-11-15', category: 'supplies', amount: 800, desc: '文具' }, o || {});
const upBody = (o) => Object.assign({ pay_date: '2026-11-25', category: 'repair', amount: 8600, desc: '冷藏櫃壓縮機', vendor_name: '範例冷凍行' }, o || {});
function send(app, emp, type, body) {
  return post(app, emp, 'apvSubmit', { client_id: newCid(), type, body, files: [upload(app, emp)] });
}
const remitList = (app, who, p) => post(app, who, 'apvRemitList', p || {});
/** 把後端的「現在」固定在台北時間某一刻（YYYY-MM-DD，預設 10:00） */
function at(app, ymd, hh) {
  const [y, m, d] = ymd.split('-').map(Number);
  const ms = Date.UTC(y, m - 1, d, (hh === undefined ? 10 : hh) - 8, 0, 0);
  app.sb.apvNow_ = () => ms;
}
const EXTRA_H = ['id', 'kind', 'recur_id', 'month', 'unit', 'vendor_id', 'payee', 'category', 'amount', 'pay_date', 'desc', 'state',
  'paid_date', 'paid_by', 'paid_at', 'bank_json', 'note', 'created_at', 'created_by', 'updated_at', 'updated_by', 'rev'];
const EXTRAS = (app) => (app.sheets.apv_remit_extra ? rowsOf(app, 'apv_remit_extra', EXTRA_H) : []);
const XLOG = (app) => (app.sheets.apv_remit_extra_log ? rowsOf(app, 'apv_remit_extra_log', ['at', 'actor', 'target', 'action', 'before_json', 'after_json', 'note']) : []);
const extraRows = (app, who, p) => { const r = remitList(app, who, p); return r.ok ? r.data.rows.filter((x) => x.extra) : null; };

/** 共同起手：光復會計＝DZY909、央廚會計＝DZY920；兩家廠商帳戶 */
function setup(today) {
  const app = freshApp();
  at(app, today || '2026-12-01');
  ok(post(app, 'DZY912', 'apvAcctSave', { unit: 'mala-gf', emps: ['DZY909'], expected_updated_at: 0 }).ok, 'setup 光復會計＝DZY909');
  ok(post(app, 'DZY912', 'apvAcctSave', { unit: 'ck', emps: ['DZY920'], expected_updated_at: 0 }).ok, 'setup 央廚會計＝DZY920');
  const vs = (name, no) => post(app, 'DZY909', 'apvVendorSave', { name, bank_code: '004', bank_name: '臺灣銀行', branch: '', acct_name: name, acct_no: no, note: '' });
  app.V1 = vs('範例房東', '0123456789').data.id;
  app.V2 = vs('範例電力公司', '9876543210').data.id;
  return app;
}
const rule = (app, o) => Object.assign({ unit: 'mala-gf', vendor_id: app.V1, category: 'other', amount_mode: 'fixed', amount: 85000, pay_day: 5, start_month: '2026-12', end_month: '', desc: '店面租金' }, o || {});
const saveRule = (app, who, o) => post(app, who, 'apvRecurSave', rule(app, o));
const manual = (app, o) => Object.assign({ unit: 'mala-gf', vendor_id: app.V2, category: 'misc', amount: 3500, pay_date: '2026-12-12', desc: '臨時清運費' }, o || {});
const ruleOf = (app, id) => post(app, 'DZY909', 'apvRecurList', {}).data.rules.find((r) => r.id === id);

// ---- X1 權限：每個寫入動作後端都擋（不是只藏按鈕） ----
{
  const app = setup();
  // 新增例行款
  ok(saveRule(app, 'DZY914').error === 'forbidden', 'X1 沒有匯款清單權限 → 新增例行款 forbidden');
  ok(saveRule(app, 'DZY921').error === 'forbidden', 'X1 一般 platform.remit（不是會計）→ 新增例行款 forbidden');
  ok(saveRule(app, 'DZY920').error === 'forbidden', 'X1 央廚會計新增光復的例行款 → forbidden');
  ok(saveRule(app, 'DZY920', { unit: 'mzt-gf' }).error === 'forbidden', 'X1 央廚會計新增沒設會計單位（墨竹亭光復）的例行款 → forbidden');
  const r1 = saveRule(app, 'DZY909');
  ok(r1.ok && r1.data.id === 'RC0001', 'X1 光復會計新增光復的例行款 OK', r1);
  const r2 = saveRule(app, 'DZY920', { unit: 'ck', vendor_id: app.V2, amount_mode: 'monthly', amount: '', pay_day: 10, desc: '電費' });
  ok(r2.ok, 'X1 央廚會計新增央廚的例行款 OK', r2);
  ok(saveRule(app, 'DZY912', { unit: 'mzt-gf' }).ok, 'X1 財務部主管可設任何單位（含沒設會計的）');
  ok(saveRule(app, 'admin', { unit: 'ck' }).ok, 'X1 admin 可設任何單位');
  // 修改：別單位、改成別單位
  const rc2 = ruleOf(app, r2.data.id);
  ok(post(app, 'DZY909', 'apvRecurSave', rule(app, { id: rc2.id, rev: rc2.rev, unit: 'ck', vendor_id: app.V2, desc: '改' })).error === 'forbidden', 'X1 光復會計改央廚的例行款 → forbidden');
  ok(post(app, 'DZY921', 'apvRecurSave', rule(app, { id: 'RC0001', rev: 1 })).error === 'forbidden', 'X1 一般 platform.remit 改例行款 → forbidden');
  ok(post(app, 'DZY909', 'apvRecurSave', rule(app, { id: 'RC0001', rev: 1, unit: 'ck' })).error === 'forbidden', 'X1 單位會計不能把例行款的單位改成別的單位');
  ok(ruleOf(app, 'RC0001').unit === 'mala-gf', 'X1 被擋後單位沒變');
  // 停用
  ok(post(app, 'DZY921', 'apvRecurToggle', { id: 'RC0001', rev: 1, active: false }).error === 'forbidden', 'X1 一般 platform.remit 停用 → forbidden');
  ok(post(app, 'DZY920', 'apvRecurToggle', { id: 'RC0001', rev: 1, active: false }).error === 'forbidden', 'X1 他單位會計停用 → forbidden');
  // 手動新增
  ok(post(app, 'DZY914', 'apvRemitAdd', manual(app)).error === 'forbidden', 'X1 沒權限 → 手動新增 forbidden');
  ok(post(app, 'DZY921', 'apvRemitAdd', manual(app)).error === 'forbidden', 'X1 一般 platform.remit → 手動新增 forbidden');
  ok(post(app, 'DZY920', 'apvRemitAdd', manual(app)).error === 'forbidden', 'X1 他單位會計 → 手動新增光復 forbidden');
  const m1 = post(app, 'DZY909', 'apvRemitAdd', manual(app));
  ok(m1.ok && /^APV-\d{6}-\d{3}$/.test(m1.data.id), 'X1 本單位會計手動新增 OK，單號 APV- 格式', m1);
  ok(post(app, 'DZY912', 'apvRemitAdd', manual(app, { unit: 'mzt-gf' })).ok && post(app, 'admin', 'apvRemitAdd', manual(app, { unit: 'ck' })).ok, 'X1 財務部主管、admin 手動新增任何單位 OK');
  // 單筆：修改、跳過、刪除
  const vid = 'RC0001@2026-12';
  ok(post(app, 'DZY921', 'apvRemitItemEdit', { id: m1.data.id, rev: 1, amount: 1 }).error === 'forbidden', 'X1 一般 platform.remit 改單筆 → forbidden');
  ok(post(app, 'DZY920', 'apvRemitItemEdit', { id: m1.data.id, rev: 1, amount: 1 }).error === 'forbidden', 'X1 他單位會計改單筆 → forbidden');
  ok(post(app, 'DZY909', 'apvRemitItemEdit', { id: m1.data.id, rev: 1, unit: 'ck' }).error === 'forbidden', 'X1 本單位會計不能把單筆的單位改成別單位');
  ok(post(app, 'DZY921', 'apvRemitItemSkip', { id: vid, rev: 0, reason: 'x' }).error === 'forbidden', 'X1 一般 platform.remit 跳過 → forbidden');
  ok(post(app, 'DZY920', 'apvRemitItemSkip', { id: vid, rev: 0, reason: 'x' }).error === 'forbidden', 'X1 他單位會計跳過 → forbidden');
  ok(post(app, 'DZY921', 'apvRemitItemDelete', { id: m1.data.id, rev: 1, reason: 'x' }).error === 'forbidden', 'X1 一般 platform.remit 刪除 → forbidden');
  ok(post(app, 'DZY920', 'apvRemitItemDelete', { id: m1.data.id, rev: 1, reason: 'x' }).error === 'forbidden', 'X1 他單位會計刪除 → forbidden');
  ok(EXTRAS(app).find((x) => x.id === m1.data.id).state === 'pending', 'X1 被擋的刪除沒有改到資料');
  ok(post(app, 'DZY909', 'apvRemitItemEdit', { id: m1.data.id, rev: 1, amount: 3600 }).ok, 'X1 本單位會計改金額 OK');
  ok(post(app, 'DZY912', 'apvRemitItemSkip', { id: vid, rev: 0, reason: '房東說這月免' }).ok, 'X1 財務部主管跳過 OK');
  ok(post(app, 'admin', 'apvRemitItemDelete', { id: m1.data.id, rev: 2, reason: '重複輸入' }).ok, 'X1 admin 刪除 OK');
  // 讀取與標記：一般 platform.remit 可以；沒權限不行
  ok(post(app, 'DZY914', 'apvRecurList', {}).error === 'forbidden', 'X1 沒權限讀不到例行款');
  const l921 = post(app, 'DZY921', 'apvRecurList', {});
  ok(l921.ok && l921.data.can_add === false && l921.data.units.length === 0 && l921.data.rules.every((r) => r.can_manage === false), 'X1 一般 platform.remit 看得到例行款、不能設定', l921.data.units);
  const l920 = post(app, 'DZY920', 'apvRecurList', {});
  ok(l920.data.can_add === true && l920.data.units.map((u) => u.unit).join() === 'ck' && l920.data.rules.filter((r) => r.can_manage).every((r) => r.unit === 'ck'), 'X1 央廚會計只能設央廚', l920.data.units);
  ok(remitList(app, 'DZY921').data.can_add === false && remitList(app, 'DZY909').data.can_add === true, 'X1 匯款清單 can_add：會計 true、一般 false');
  const m2 = post(app, 'DZY909', 'apvRemitAdd', manual(app, { pay_date: '2026-12-01' }));
  ok(post(app, 'DZY914', 'apvRemitMark', { id: m2.data.id, rev: 1, paid_date: '2026-12-01' }).error === 'forbidden', 'X1 沒權限不能標記已匯款');
  ok(post(app, 'DZY921', 'apvRemitMark', { id: m2.data.id, rev: 1, paid_date: '2026-12-01' }).ok, 'X1 一般 platform.remit 可以標記已匯款（照舊）');
  // 會計調出財務部 → 失去設定權
  app.sheets.staff._data.forEach((r) => { if (r[app.sb.STF_COL.emp_no] === 'DZY909') r[app.sb.STF_COL.dept] = 'it'; });
  ok(saveRule(app, 'DZY909', { desc: '調出後' }).error === 'forbidden', 'X1 會計調出財務部 → 不能再設定例行款');
}

// ---- X2 同一例行款同一月份最多 1 筆（連觸發 3 次）；讀取不寫入 ----
{
  const app = setup();
  saveRule(app, 'DZY909');
  for (let i = 0; i < 3; i++) remitList(app, 'DZY909');
  ok(EXTRAS(app).length === 0, 'X2 讀匯款清單 3 次：不寫入任何列（虛擬列）');
  ok(extraRows(app, 'DZY909').filter((r) => r.recur_id === 'RC0001' && r.month === '2026-12').length === 1, 'X2 讀 3 次：當月只 1 筆');
  ok(post(app, 'DZY909', 'apvRemitSummary', {}).data.pending === 1, 'X2 首頁摘要算進例行款（1 筆）');
  // 三種寫入各觸發一次落地
  ok(post(app, 'DZY909', 'apvRemitItemEdit', { id: 'RC0001@2026-12', rev: 0, desc: '12 月店面租金（改）' }).ok, 'X2 觸發 1：改虛擬列 → 落地');
  ok(post(app, 'DZY909', 'apvRemitItemEdit', { id: 'RC0001@2026-12', rev: 0, desc: 'x' }).error === 'conflict', 'X2 觸發 2：拿舊的虛擬代號再改 → conflict（同一筆，不會多一筆）');
  for (let i = 0; i < 3; i++) app.sb.apvRecurMaterialize_({ now: app.sb.apvNow_() }, '');
  const r = ruleOf(app, 'RC0001');
  ok(post(app, 'DZY909', 'apvRecurSave', rule(app, { id: 'RC0001', rev: r.rev, amount: 90000 })).ok, 'X2 觸發 3：改例行款（先落地）');
  const xs = EXTRAS(app).filter((x) => x.recur_id === 'RC0001' && x.month === '2026-12');
  ok(xs.length === 1 && Number(xs[0].amount) === 85000 && /^APV-261201-\d{3}$/.test(xs[0].id), 'X2 落地後仍只 1 筆、金額是改之前的 85,000、單號 APV-261201-NNN', xs);
  const l = extraRows(app, 'DZY909');
  ok(l.length === 1 && l[0].id === xs[0].id && l[0].virtual === false && l[0].desc === '12 月店面租金（改）', 'X2 清單上就是那 1 筆實列', l);
}

// ---- X3 已結束、已停用、本月跳過的不出現；未開始的不出現 ----
{
  const app = setup();
  saveRule(app, 'DZY909', { desc: '結束了', start_month: '2026-06', end_month: '2026-11' });
  saveRule(app, 'DZY909', { desc: '下個月才開始', start_month: '2027-01' });
  saveRule(app, 'DZY909', { desc: '要跳過' });
  const st = saveRule(app, 'DZY909', { desc: '要停用', start_month: '2027-01' });
  ok(post(app, 'DZY909', 'apvRecurToggle', { id: st.data.id, rev: 1, active: false }).ok, 'X3 停用 OK');
  ok(post(app, 'DZY909', 'apvRemitItemSkip', { id: 'RC0003@2026-12', rev: 0, reason: '' }).error === 'bad_request', 'X3 跳過沒寫原因 → bad_request');
  ok(post(app, 'DZY909', 'apvRemitItemSkip', { id: 'RC0003@2026-12', rev: 0, reason: '這月已現金付' }).ok, 'X3 本月跳過 OK');
  ok(extraRows(app, 'DZY909').length === 0, 'X3 12 月：已結束、還沒開始、跳過的都不出現');
  for (let i = 0; i < 3; i++) app.sb.apvRecurMaterialize_({ now: app.sb.apvNow_() }, '');
  ok(extraRows(app, 'DZY909').length === 0 && EXTRAS(app).filter((x) => x.recur_id === 'RC0003').length === 1, 'X3 跳過的不會重排（落地 3 次仍只有那筆跳過紀錄）');
  at(app, '2027-01-01', 0);
  const jan = extraRows(app, 'DZY909');
  ok(jan.map((r) => r.desc).sort().join() === '1 月下個月才開始,1 月要跳過', 'X3 1 月：開始的出現、跳過只跳 12 月、停用的不出現', jan.map((r) => r.desc));
  ok(post(app, 'DZY909', 'apvRemitItemSkip', { id: 'RC0003@2027-01', rev: 0, reason: 'x' }).ok && post(app, 'DZY909', 'apvRemitItemSkip', { id: 'RC0003@2027-01', rev: 0, reason: 'x' }).error === 'not_found', 'X3 跳過後再跳 → not_found');
  ok(post(app, 'DZY909', 'apvRemitItemDelete', { id: 'RC0002@2027-01', rev: 0, reason: 'x' }).error === 'bad_request', 'X3 例行款那筆不能刪（請用跳過）');
}

// ---- X4 每月填金額：待填金額不能標已匯款；填了才能 ----
{
  const app = setup('2026-12-10');
  saveRule(app, 'DZY909', { vendor_id: app.V2, amount_mode: 'monthly', amount: '', pay_day: 10, desc: '電費' });
  ok(saveRule(app, 'DZY909', { amount_mode: 'fixed', amount: 0 }).error === 'bad_request' && saveRule(app, 'DZY909', { amount_mode: 'fixed', amount: 12.5 }).error === 'bad_request', 'X4 固定金額 0 或小數 → bad_request');
  ok(saveRule(app, 'DZY909', { amount_mode: '' }).error === 'bad_request' && saveRule(app, 'DZY909', { pay_day: 32 }).error === 'bad_request' && saveRule(app, 'DZY909', { end_month: '2026-11' }).error === 'bad_request', 'X4 沒選金額方式、32 號、結束早於開始 → bad_request');
  ok(saveRule(app, 'DZY909', { category: 'gas_cash' }).error === 'bad_request' && saveRule(app, 'DZY909', { vendor_id: 'V9999' }).error === 'bad_request', 'X4 科目不在清單、廠商不存在 → bad_request');
  const r = extraRows(app, 'DZY909')[0];
  ok(r.need_amount === true && r.amount === null && r.date === '2026-12-10' && r.desc === '12 月電費' && r.type_name === '例行款', 'X4 待填金額列：amount null、付款日 12/10、說明帶月份', r);
  ok(remitList(app, 'DZY909').data.summary.need_amount === 1 && remitList(app, 'DZY909').data.summary.pending_total === 0, 'X4 摘要：待填金額 1、合計不算 NaN');
  const mk = post(app, 'DZY909', 'apvRemitMark', { id: r.id, rev: r.rev, paid_date: '2026-12-10' });
  ok(mk.ok === false && mk.error === 'need_amount', 'X4 待填金額標記已匯款 → 被拒 need_amount', mk);
  ok(EXTRAS(app).every((x) => x.state === 'pending'), 'X4 被拒後仍待出帳');
  const x = EXTRAS(app)[0];
  ok(post(app, 'DZY909', 'apvRemitItemEdit', { id: x.id, rev: Number(x.rev), amount: 'abc' }).error === 'bad_request', 'X4 金額亂填 → bad_request');
  ok(post(app, 'DZY909', 'apvRemitItemEdit', { id: x.id, rev: Number(x.rev), amount: 4321 }).ok, 'X4 填金額 OK');
  ok(XLOG(app).some((l) => l.target === x.id && l.action === 'fill' && JSON.parse(l.after_json).amount === 4321 && l.actor === 'DZY909'), 'X4 填金額留紀錄（誰、填多少）');
  const r2 = extraRows(app, 'DZY909')[0];
  ok(r2.need_amount === false && r2.amount === 4321, 'X4 填好後列上有金額');
  ok(post(app, 'DZY909', 'apvRemitMark', { id: r2.id, rev: r2.rev, paid_date: '2026-12-10' }).ok, 'X4 填好金額後可以標記已匯款');
}

// ---- X5 跨月 12 月 → 1 月各一筆；沒人碰也會補；改金額只影響還沒排進來的月份 ----
{
  const app = setup('2026-12-01');
  saveRule(app, 'DZY909');
  ok(extraRows(app, 'DZY909').map((r) => r.month).join() === '2026-12', 'X5 12/1：12 月那筆出現');
  at(app, '2027-01-01', 0);
  const jan = extraRows(app, 'DZY909');
  ok(jan.map((r) => r.month).join() === '2026-12,2027-01' && jan.every((r) => r.amount === 85000), 'X5 1/1：12 月沒人碰也還在（沒付就不會不見）＋1 月一筆', jan.map((r) => r.month));
  ok(jan[1].date === '2027-01-05' && jan[0].date === '2026-12-05' && jan[0].overdue === true && jan[1].overdue === false, 'X5 依付款日排序；12/5 已過付款日標逾期');
  const r = ruleOf(app, 'RC0001');
  ok(post(app, 'DZY909', 'apvRecurSave', rule(app, { id: 'RC0001', rev: r.rev, amount: 88000 })).ok, 'X5 1 月改金額 88,000');
  at(app, '2027-02-01', 0);
  const feb = extraRows(app, 'DZY909');
  ok(feb.map((x) => x.month + ':' + x.amount).join() === '2026-12:85000,2027-01:85000,2027-02:88000', 'X5 已排進來的 12、1 月照舊 85,000；2 月起 88,000', feb.map((x) => x.month + ':' + x.amount));
  for (let i = 0; i < 3; i++) app.sb.apvRecurMaterialize_({ now: app.sb.apvNow_() }, '');
  const cnt = {};
  EXTRAS(app).forEach((x) => { cnt[x.month] = (cnt[x.month] || 0) + 1; });
  ok(J(cnt) === J({ '2026-12': 1, '2027-01': 1, '2027-02': 1 }), 'X5 三個月各 1 筆（連跑 3 次落地）', cnt);
  // 停用 → 重新啟用：停用期間不補
  const r2 = ruleOf(app, 'RC0001');
  ok(post(app, 'DZY909', 'apvRecurToggle', { id: 'RC0001', rev: r2.rev, active: false }).ok, 'X5 2 月停用');
  at(app, '2027-04-03');
  const r3 = ruleOf(app, 'RC0001');
  ok(post(app, 'DZY909', 'apvRecurToggle', { id: 'RC0001', rev: r3.rev, active: true }).ok, 'X5 4 月重新啟用');
  ok(extraRows(app, 'DZY909').map((x) => x.month).join() === '2026-12,2027-01,2027-02,2027-04', 'X5 停用期間（3 月）不補，4 月起排', extraRows(app, 'DZY909').map((x) => x.month));
}

// ---- X6 31 號遇小月排在月底 ----
{
  ok(['2027-02', '2028-02', '2027-04', '2027-12'].map((m) => app0().sb.apvRecurPayDate_(m, 31)).join() === '2027-02-28,2028-02-29,2027-04-30,2027-12-31', 'X6 apvRecurPayDate_：31 號 → 2/28、閏年 2/29、4/30、12/31');
  const app = setup('2027-02-01');
  saveRule(app, 'DZY909', { pay_day: 31, start_month: '2027-02' });
  ok(extraRows(app, 'DZY909')[0].date === '2027-02-28', 'X6 例行款每月 31 號：2 月排 2/28');
  at(app, '2027-03-01');
  ok(extraRows(app, 'DZY909').map((r) => r.date).join() === '2027-02-28,2027-03-31', 'X6 3 月排 3/31');
}
function app0() { if (!app0.v) app0.v = freshApp(); return app0.v; }

// ---- X7 標記已匯款推損益：與單位請款同格式；不重推；未來月份先不推 ----
{
  const app = setup('2026-12-08');
  const u = send(app, 'DZY901', 'unitpay', upBody({ vendor_name: '範例房東', pay_date: '2026-12-05' }));
  decide(app, 'DZY903', u.data.id, 'approve'); decide(app, 'DZY912', u.data.id, 'approve');
  ok(post(app, 'DZY909', 'apvRemitMark', { id: u.data.id, rev: 1, paid_date: '2026-12-08' }).ok, 'X7 單位請款標記已匯款');
  saveRule(app, 'DZY909', { category: 'other', amount: 85000 });
  const m = post(app, 'DZY909', 'apvRemitAdd', manual(app, { category: 'repair', amount: 3500, pay_date: '2026-12-12' }));
  const fut = post(app, 'DZY909', 'apvRemitAdd', manual(app, { pay_date: '2027-01-05', desc: '下月的' }));
  ok(post(app, 'DZY909', 'apvRemitMark', { id: 'RC0001@2026-12', rev: 0, paid_date: '2026-12-08', note: '網銀' }).ok, 'X7 例行款（虛擬列）直接標記已匯款 → 先落地再標');
  ok(post(app, 'DZY909', 'apvRemitMark', { id: m.data.id, rev: 1, paid_date: '2026-12-08' }).ok && post(app, 'DZY909', 'apvRemitMark', { id: fut.data.id, rev: 1, paid_date: '2026-12-08' }).ok, 'X7 手動款標記已匯款');
  const claim = app.sb.apvPnlClaim_(app.sb.apvNow_(), 20);
  const byId = {};
  claim.forEach((c) => { byId[c.form_id] = c; });
  const rc = EXTRAS(app).find((x) => x.recur_id === 'RC0001');
  const up = byId[u.data.id], ri = byId[rc.id], mi = byId[m.data.id];
  ok(claim.length === 3 && up && ri && mi && !byId[fut.data.id], 'X7 claim：單位請款＋例行款＋手動款 3 筆；付款日在 1 月的先不推', claim);
  const shape = (o) => Object.keys(o).sort().join() + '|' + Object.keys(o).sort().map((k) => typeof o[k]).join();
  ok(shape(ri) === shape(up) && shape(mi) === shape(up), 'X7 例行款、手動款推損益的欄位與型別和單位請款完全相同', [shape(up), shape(ri)]);
  ok(J(ri) === J({ form_id: rc.id, store_id: 'S01', spend_month: '2026-12', acc_id: 'A107', amount: 85000, desc: '12 月店面租金' }), 'X7 例行款內容：光復 S01、其他 A107、付款日月份、金額、說明', ri);
  ok(J(mi) === J({ form_id: m.data.id, store_id: 'S01', spend_month: '2026-12', acc_id: 'A102', amount: 3500, desc: '臨時清運費' }), 'X7 手動款內容：設備維修 A102', mi);
  ok(app.sb.apvPnlStat_(app.sb.apvNow_()).pending === 3, 'X7 stat：3 筆待推（未來月份不算）');
  const mk = app.sb.apvPnlMark_(rc.id, { ok: true, month: '2026-12', row_id: 'r-1' }, app.sb.apvNow_());
  ok(mk.ok && mk.state === 'done', 'X7 apvPnlMark_ 認得例行款的單號', mk);
  ok(!app.sb.apvPnlClaim_(app.sb.apvNow_(), 20).some((c) => c.form_id === rc.id), 'X7 推過的不再 claim');
  // 取消已匯款 → 再標，不重推；已推進損益的不能改金額
  const row = extraRows(app, 'DZY909', { state: 'paid', month: '2026-12' }).find((r) => r.id === rc.id);
  ok(row && row.paid.date === '2026-12-08' && row.paid.note === '網銀' && row.bank.acct_no === '0123456789', 'X7 已匯款列：匯款日、備註、帳戶快照', row);
  ok(post(app, 'DZY921', 'apvRemitUnmark', { id: rc.id, rev: row.rev, reason: '標錯' }).ok, 'X7 取消已匯款（一般 platform.remit 也可以，照舊）');
  const back = extraRows(app, 'DZY909').find((r) => r.id === rc.id);
  ok(back && back.state === 'pending', 'X7 回到待出帳');
  ok(post(app, 'DZY909', 'apvRemitItemEdit', { id: rc.id, rev: back.rev, amount: 1 }).error === 'conflict', 'X7 已推進損益的那筆不能再改金額');
  ok(post(app, 'DZY909', 'apvRemitMark', { id: rc.id, rev: back.rev, paid_date: '2026-12-08' }).ok && !app.sb.apvPnlClaim_(app.sb.apvNow_(), 20).some((c) => c.form_id === rc.id), 'X7 再標記不重推');
  at(app, '2027-01-02');
  ok(app.sb.apvPnlClaim_(app.sb.apvNow_(), 20).some((c) => c.form_id === fut.data.id && c.spend_month === '2027-01'), 'X7 到了 1 月，付款日在 1 月的那筆才推');
  // 不在損益對照表的單位（央廚 ck 有 S11；小辛辣美村沒有）照單位請款規則不推
  const app2 = setup('2026-12-08');
  ok(app2.sb.apvPnlExtraItemOf_({ id: 'APV-261208-001', state: 'paid', unit: 'mala-mc', category: 'misc', pay_date: '2026-12-08', amount: 10, desc: '' }) === null, 'X7 單位不在損益對照表 → 不推（同單位請款）');
}

// ---- X8 手動款刪除、紀錄、單號不撞 ----
{
  const app = setup('2026-12-08');
  const m = post(app, 'DZY909', 'apvRemitAdd', manual(app));
  ok(post(app, 'DZY909', 'apvRemitAdd', manual(app, { amount: 0 })).error === 'bad_request' && post(app, 'DZY909', 'apvRemitAdd', manual(app, { pay_date: '2026-13-01' })).error === 'bad_request' && post(app, 'DZY909', 'apvRemitAdd', manual(app, { desc: '' })).error === 'bad_request', 'X8 手動新增：金額 0、日期錯、沒說明 → bad_request');
  const u = send(app, 'DZY901', 'advance', advBody());
  ok(u.ok && u.data.id !== m.data.id && Number(u.data.id.slice(-3)) === Number(m.data.id.slice(-3)) + 1, 'X8 之後送的表單單號接在手動款後面，不撞號', [m.data.id, u.data.id]);
  const m2 = post(app, 'DZY909', 'apvRemitAdd', manual(app, { desc: '第二筆' }));
  ok(Number(m2.data.id.slice(-3)) === Number(u.data.id.slice(-3)) + 1, 'X8 手動款也會跳過表單用掉的號碼', m2.data.id);
  ok(post(app, 'DZY909', 'apvRemitItemDelete', { id: m.data.id, rev: 1, reason: '' }).error === 'bad_request', 'X8 刪除沒寫原因 → bad_request');
  ok(post(app, 'DZY909', 'apvRemitItemDelete', { id: m.data.id, rev: 1, reason: '重複輸入' }).ok, 'X8 刪除（還沒匯款）OK');
  ok(!extraRows(app, 'DZY909').some((r) => r.id === m.data.id) && EXTRAS(app).find((x) => x.id === m.data.id).state === 'deleted', 'X8 刪掉的不在清單、資料留著（state deleted）');
  ok(post(app, 'DZY909', 'apvRemitMark', { id: m2.data.id, rev: 1, paid_date: '2026-12-08' }).ok, 'X8 第二筆標記已匯款');
  ok(post(app, 'DZY909', 'apvRemitItemDelete', { id: m2.data.id, rev: 2, reason: 'x' }).error === 'conflict', 'X8 已匯款不能刪');
  const lg = XLOG(app);
  const del = lg.find((l) => l.target === m.data.id && l.action === 'delete');
  ok(del && del.actor === 'DZY909' && del.note === '重複輸入' && JSON.parse(del.before_json).state === 'pending' && JSON.parse(del.after_json).state === 'deleted' && Number(del.at) > 0, 'X8 刪除紀錄：誰、何時、原因、前後值', del);
  ok(['add', 'paid'].every((a) => lg.some((l) => l.target === m2.data.id && l.action === a)), 'X8 新增、標記已匯款都有紀錄');
  saveRule(app, 'DZY909');
  const r = ruleOf(app, 'RC0001');
  post(app, 'DZY909', 'apvRecurSave', rule(app, { id: 'RC0001', rev: r.rev, desc: '店面租金（新約）' }));
  post(app, 'DZY909', 'apvRecurToggle', { id: 'RC0001', rev: r.rev + 1, active: false });
  const rl = XLOG(app).filter((l) => l.target === 'RC0001').map((l) => l.action).join();
  ok(rl === 'recur_add,recur_edit,recur_disable', 'X8 例行款新增、修改、停用都有紀錄', rl);
  const ed = XLOG(app).find((l) => l.target === 'RC0001' && l.action === 'recur_edit');
  ok(JSON.parse(ed.before_json).desc === '店面租金' && JSON.parse(ed.after_json).desc === '店面租金（新約）', 'X8 修改紀錄有前後值');
  ok(ruleOf(app, 'RC0001').log.length === 3, 'X8 例行款分頁帶最近紀錄');
  ok(post(app, 'DZY909', 'apvRecurSave', rule(app, { id: 'RC0001', rev: 1 })).error === 'conflict', 'X8 改例行款帶舊 rev → conflict');
}

// ---- X9 既有單據的待出帳不受影響；已匯款依匯款日月份；「只看我負責」照舊 ----
{
  const app = setup('2026-12-08');
  const a = send(app, 'DZY901', 'advance', advBody());
  decide(app, 'DZY902', a.data.id, 'approve'); decide(app, 'DZY912', a.data.id, 'approve');
  const before = remitList(app, 'DZY909').data.rows.map((r) => r.id).join();
  saveRule(app, 'DZY909');
  saveRule(app, 'DZY920', { unit: 'ck', vendor_id: app.V2 });
  post(app, 'DZY909', 'apvRemitAdd', manual(app));
  const rows = remitList(app, 'DZY909').data.rows;
  ok(rows.filter((r) => !r.extra).map((r) => r.id).join() === before && rows.length === 4, 'X9 原本的待出帳那筆照舊，多 3 筆例行／手動', rows.map((r) => r.id));
  ok(rows.map((r) => r.date).join() === [...rows.map((r) => r.date)].sort().join(), 'X9 待出帳依日期排序');
  const ck = rows.find((r) => r.unit === 'ck');
  ok(ck.mine === false && ck.can_manage === false && rows.find((r) => r.recur_id === 'RC0001').mine === true && rows.find((r) => r.recur_id === 'RC0001').can_manage === true, 'X9 mine／can_manage 依單位會計');
  ok(remitList(app, 'DZY909', { state: 'bogus' }).error === 'bad_request', 'X9 state 檢查照舊');
}

// ---- X10 分派表、寫入鎖、試跑清單 ----
{
  const app = freshApp();
  const READS = ['apvRecurList'];
  const WRITES = ['apvRecurSave', 'apvRecurToggle', 'apvRemitAdd', 'apvRemitItemEdit', 'apvRemitItemSkip', 'apvRemitItemDelete'];
  const dry = fs.readFileSync(path.join(__dirname, '..', 'platform', 'dryrun.js'), 'utf8');
  ok(READS.every((a) => dry.indexOf(`'${a}'`) !== -1) && WRITES.every((a) => dry.indexOf(`'${a}'`) === -1), 'X10 讀取列進 dryrun READ_ACTIONS、寫入不列');
  const codeSrc = fs.readFileSync(path.join(DIR, 'Code.gs'), 'utf8');
  const mut = (/var MUTATING_ACTIONS = \{([\s\S]*?)\};/.exec(codeSrc) || [])[1] || '';
  ok(WRITES.every((a) => new RegExp('\\b' + a + ': 1').test(mut)) && READS.every((a) => !new RegExp('\\b' + a + ': 1').test(mut)), 'X10 寫入都在 MUTATING_ACTIONS、讀取不在');
  ok(READS.concat(WRITES).every((a) => post(app, 'DZY914', a, {}).error === 'forbidden'), 'X10 七支都接在分派表（沒權限一律 forbidden）');
  ok(app.sb.apvRecurMaterialize_({ now: Date.now() }, '').length === 0 && !app.sheets.apv_remit_extra, 'X10 沒有例行款時落地不建分頁');
}

// ---- X11 房租水電四類（2026-12-08 主管「甲＋A」）：例行／手動款可選、推損益既有科目；單位請款不加 ----
{
  const app = setup('2026-12-08');
  const cats = post(app, 'DZY909', 'apvRecurList', {}).data.categories;
  ok(J(cats.map((c) => c.id)) === J(['repair', 'food', 'misc', 'transport', 'supplies', 'other', 'rent', 'water', 'power', 'ngas'])
    && J(cats.slice(6).map((c) => c.name)) === J(['店舖租金', '水費', '電費', '天然氣(扣繳)']), 'X11 選單：六類＋店舖租金、水費、電費、天然氣(扣繳)（名稱同損益）', cats);
  ok(saveRule(app, 'DZY909', { category: 'rent', amount: 50000, pay_day: 1 }).ok, 'X11 例行款可選店舖租金');
  const ms = ['water', 'power', 'ngas'].map((k, i) => post(app, 'DZY909', 'apvRemitAdd', manual(app, { category: k, amount: 1000 + i, desc: k })));
  ok(ms.every((m) => m.ok), 'X11 手動款可選水費、電費、天然氣(扣繳)');
  ok(post(app, 'DZY909', 'apvRemitAdd', manual(app, { category: 'gas_cash' })).error === 'bad_request', 'X11 瓦斯(現金)不在選單 → bad_request');
  // 單位請款仍只收六類（送單畫面與簽核不動）
  ok(send(app, 'DZY901', 'unitpay', upBody({ category: 'rent' })).error === 'bad_request' && send(app, 'DZY901', 'expense', expenseBody({ category: 'water' })).error === 'bad_request', 'X11 單位請款／個人代墊選 rent／water → bad_request（不加這四類）');
  const rows = extraRows(app, 'DZY909');
  ok(rows.find((r) => r.recur_id === 'RC0001').category === '店舖租金' && rows.find((r) => r.id === ms[1].data.id).category === '電費', 'X11 清單顯示損益名稱');
  ok(post(app, 'DZY909', 'apvRemitMark', { id: 'RC0001@2026-12', rev: 0, paid_date: '2026-12-08' }).ok && ms.every((m) => post(app, 'DZY909', 'apvRemitMark', { id: m.data.id, rev: 1, paid_date: '2026-12-08' }).ok), 'X11 四筆標記已匯款');
  const claim = app.sb.apvPnlClaim_(app.sb.apvNow_(), 20);
  const rc = EXTRAS(app).find((x) => x.recur_id === 'RC0001');
  const accOf = (id) => (claim.find((c) => c.form_id === id) || {}).acc_id;
  ok(accOf(rc.id) === 'A084' && accOf(ms[0].data.id) === 'A065' && accOf(ms[1].data.id) === 'A066' && accOf(ms[2].data.id) === 'A068', 'X11 推損益科目：A084／A065／A066／A068', claim);
  ok(J(claim.find((c) => c.form_id === rc.id)) === J({ form_id: rc.id, store_id: 'S01', spend_month: '2026-12', acc_id: 'A084', amount: 50000, desc: '12 月店面租金' }), 'X11 格式同單位請款');
  // 損益回 ACC_CONFLICT：待推、tries+1、明天 06:00 再試；stat 立刻列問題（conflict:true）；清單已匯款列帶提醒；錢照常匯、不用重標
  const now = app.sb.apvNow_();
  const mk = app.sb.apvPnlMark_(ms[0].data.id, { code: 'ACC_CONFLICT' }, now);
  ok(mk.ok && mk.state === 'pending' && mk.tries === 1 && mk.last_code === 'ACC_CONFLICT', 'X11 ACC_CONFLICT → pending、tries 1', mk);
  ok(![60000, 2 * 3600000, 10 * 3600000].some((d) => app.sb.apvPnlClaim_(now + d, 20).some((c) => c.form_id === ms[0].data.id)), 'X11 當天不再 claim（不走 30 分鐘退避）');
  ok(app.sb.apvPnlClaim_(Date.UTC(2026, 11, 9, 6 - 8, 0, 1), 20).some((c) => c.form_id === ms[0].data.id), 'X11 隔天 06:00 後再 claim');
  const st = app.sb.apvPnlStat_(now);
  const pb = st.problems.find((x) => x.form_id === ms[0].data.id);
  ok(st.count === 1 && pb && pb.conflict === true && pb.state === 'pending' && pb.aged === false, 'X11 stat 立刻列問題（conflict:true），不等 7 天／6 次', st);
  const pr = extraRows(app, 'DZY909', { state: 'paid', month: '2026-12' });
  ok(pr.find((r) => r.id === ms[0].data.id).pnl_conflict === true && pr.filter((r) => r.pnl_conflict).length === 1, 'X11 已匯款列帶 pnl_conflict（只有那筆）');
  ok(app.sb.apvPnlMark_(ms[0].data.id, { ok: true, month: '2026-12', row_id: 'r9' }, now + 86400000).state === 'done' && !extraRows(app, 'DZY909', { state: 'paid', month: '2026-12' }).some((r) => r.pnl_conflict), 'X11 之後寫進去 → done、提醒消失');
}

// ---- X12 原六類與單位請款推損益逐位元組不變；既有錯誤碼處理不變 ----
{
  const app = setup('2026-12-08');
  const u = send(app, 'DZY901', 'unitpay', upBody({ vendor_name: '範例房東', pay_date: '2026-12-05' }));
  decide(app, 'DZY903', u.data.id, 'approve'); decide(app, 'DZY912', u.data.id, 'approve');
  post(app, 'DZY909', 'apvRemitMark', { id: u.data.id, rev: 1, paid_date: '2026-12-08' });
  const six = ['repair', 'food', 'misc', 'transport', 'supplies', 'other'].map((k) => post(app, 'DZY909', 'apvRemitAdd', manual(app, { category: k, desc: k })));
  six.forEach((m) => post(app, 'DZY909', 'apvRemitMark', { id: m.data.id, rev: 1, paid_date: '2026-12-08' }));
  const claim = app.sb.apvPnlClaim_(app.sb.apvNow_(), 20);
  ok(J(claim.find((c) => c.form_id === u.data.id)) === J({ form_id: u.data.id, store_id: 'S01', spend_month: '2026-12', acc_id: 'A102', amount: 8600, desc: '冷藏櫃壓縮機' }), 'X12 單位請款推的內容逐字相同');
  ok(J(six.map((m) => claim.find((c) => c.form_id === m.data.id).acc_id)) === J(['A102', 'A103', 'A104', 'A105', 'A106', 'A107']), 'X12 六類照舊對 A102～A107');
  ok(J(app.sb.APV_PNL_CATEGORY_ACC) === J({ repair: 'A102', food: 'A103', misc: 'A104', transport: 'A105', supplies: 'A106', other: 'A107' }) && J(app.sb.APV_CATEGORIES) === J(['repair', 'food', 'misc', 'transport', 'supplies', 'other']), 'X12 單位請款用的對照表與類別清單沒動');
  const n = app.sb.apvNow_();
  const r1 = app.sb.apvPnlMark_(six[0].data.id, { code: 'BAD_INPUT' }, n), r2 = app.sb.apvPnlMark_(six[1].data.id, { code: 'STORE_INACTIVE' }, n), r3 = app.sb.apvPnlMark_(six[2].data.id, { code: 'BUSY' }, n);
  ok(r1.state === 'failed' && r2.state === 'pending' && r2.tries === 0 && r3.state === 'pending' && r3.tries === 1, 'X12 BAD_INPUT／STORE_INACTIVE／BUSY 處理照舊', [r1, r2, r3]);
  ok(!app.sb.apvPnlStat_(n).problems.some((x) => 'conflict' in x), 'X12 沒有 ACC_CONFLICT 時 stat 問題列不多欄位');
}

// ---- X13 權限先於落地、無權者一律 forbidden（驗收 2026-12-08） ----
{
  const app = setup('2026-12-01');
  saveRule(app, 'DZY909', { desc: '光復租金' });
  saveRule(app, 'DZY920', { unit: 'ck', desc: '央廚租金' });
  const n0 = EXTRAS(app).length;
  ['apvRemitItemEdit', 'apvRemitItemSkip'].forEach((a) => {
    const r = post(app, 'DZY920', a, { id: 'RC0001@2026-12', rev: 0, amount: 1, reason: 'x' });
    ok(r.error === 'forbidden', 'X13 他單位會計對虛擬代號 ' + a + ' → forbidden', r);
  });
  ok(post(app, 'DZY921', 'apvRemitItemEdit', { id: 'RC0001@2026-12', rev: 0, amount: 1 }).error === 'forbidden', 'X13 一般 platform.remit 對虛擬代號 → forbidden');
  ok(EXTRAS(app).length === n0 && n0 === 0, 'X13 被擋後 apv_remit_extra 沒有多寫列', EXTRAS(app));
  ok(post(app, 'DZY920', 'apvRemitItemEdit', { id: 'RC0002@2026-12', rev: 0, amount: 1 }).ok && EXTRAS(app).length === 1, 'X13 本單位會計對自己的虛擬代號照常（落地一筆）');
  ok(post(app, 'DZY909', 'apvRemitItemEdit', { id: 'RC0009@2026-12', rev: 0, amount: 1 }).error === 'not_found' && post(app, 'DZY909', 'apvRemitItemEdit', { id: 'RC0001@2027-03', rev: 0, amount: 1 }).error === 'not_found' && EXTRAS(app).length === 1, 'X13 不存在的例行款／還沒到的月份 → not_found、不寫');
  // apvRecurSave／Toggle：無權者不論 id 存不存在都是 forbidden（不能探測）
  ['RC0001', 'RC0999', ''].forEach((id) => {
    ok(post(app, 'DZY921', 'apvRecurSave', rule(app, { id, rev: 1 })).error === 'forbidden', 'X13 無權者 apvRecurSave id=' + (id || '(新增)') + ' → forbidden');
    ok(post(app, 'DZY921', 'apvRecurToggle', { id, rev: 1, active: false }).error === 'forbidden', 'X13 無權者 apvRecurToggle id=' + (id || '(空)') + ' → forbidden');
  });
  ok(post(app, 'DZY914', 'apvRecurToggle', { id: 'RC0999', rev: 1, active: 'x' }).error === 'forbidden', 'X13 沒有匯款清單權限 → forbidden');
  ok(post(app, 'DZY909', 'apvRecurSave', rule(app, { id: 'RC0999', rev: 1 })).error === 'not_found', 'X13 有權者找不到 id → not_found');
}

// ---- X14 單筆狀態防線（拿掉任一條會轉紅） ----
{
  const app = setup('2026-12-08');
  saveRule(app, 'DZY909', { desc: '光復租金' });
  const m = post(app, 'DZY909', 'apvRemitAdd', manual(app));
  const m2 = post(app, 'DZY909', 'apvRemitAdd', manual(app, { desc: '第二筆' }));
  // 待出帳階段
  ok(post(app, 'DZY909', 'apvRemitUnmark', { id: m.data.id, rev: 1, reason: 'x' }).error === 'conflict', 'X14 未匯款不能取消已匯款');
  ok(post(app, 'DZY909', 'apvRemitItemSkip', { id: m.data.id, rev: 1, reason: 'x' }).error === 'bad_request', 'X14 手動款不能跳過（要用刪除）');
  ok(post(app, 'DZY909', 'apvRemitItemDelete', { id: 'RC0001@2026-12', rev: 0, reason: 'x' }).error === 'bad_request', 'X14 例行款不能刪（要用本月跳過）');
  ok(post(app, 'DZY909', 'apvRemitItemSkip', { id: 'RC0001@2026-12', rev: 0, reason: '' }).error === 'bad_request', 'X14 跳過要寫原因');
  ok(post(app, 'DZY909', 'apvRemitItemEdit', { id: m.data.id, rev: 1 }).error === 'bad_request', 'X14 沒有要改的欄位 → bad_request');
  ok(post(app, 'DZY909', 'apvRemitItemEdit', { id: m.data.id, rev: 7, amount: 5 }).error === 'conflict', 'X14 rev 不符 → conflict');
  ok(post(app, 'DZY909', 'apvRemitItemEdit', { id: m.data.id, rev: 1, pay_date: '2026-02-30' }).error === 'bad_request' && post(app, 'DZY909', 'apvRemitItemEdit', { id: m.data.id, rev: 1, desc: 'x'.repeat(61) }).error === 'bad_request', 'X14 改付款日亂填、說明超過 60 字 → bad_request');
  ok(post(app, 'DZY909', 'apvRemitMark', { id: m.data.id, rev: 1, paid_date: '2026-12-09' }).error === 'bad_request', 'X14 匯款日不能是未來');
  ok(post(app, 'DZY909', 'apvRemitMark', { id: m.data.id, rev: 1, paid_date: '2026-12-08', note: 'n'.repeat(201) }).error === 'bad_request', 'X14 備註超過 200 字 → bad_request');
  ok(post(app, 'DZY909', 'apvRemitMark', { id: m.data.id, rev: 1, paid_date: '' }).error === 'bad_request', 'X14 沒填匯款日 → bad_request');
  // 廠商帳戶停用 → 不能標
  const v2 = post(app, 'DZY909', 'apvVendorList', {}).data;
  const vrow = (v2.vendors || v2.rows || v2).find ? (v2.vendors || v2.rows || v2).find((v) => v.id === app.V2) : null;
  const tg = post(app, 'DZY909', 'apvVendorToggle', { id: app.V2, active: false, updated_at: vrow ? vrow.updated_at : 0, expected_updated_at: vrow ? vrow.updated_at : 0, rev: vrow ? vrow.rev : 1 });
  if (tg.ok) {
    ok(post(app, 'DZY909', 'apvRemitMark', { id: m2.data.id, rev: 1, paid_date: '2026-12-08' }).error === 'no_account', 'X14 廠商帳戶停用 → no_account');
    post(app, 'DZY909', 'apvVendorToggle', { id: app.V2, active: true, updated_at: tg.data && tg.data.updated_at, expected_updated_at: tg.data && tg.data.updated_at, rev: tg.data && tg.data.rev });
  } else ok(false, 'X14 廠商帳戶停用（測試準備失敗）', tg);
  // 已匯款階段
  ok(post(app, 'DZY909', 'apvRemitMark', { id: m.data.id, rev: 1, paid_date: '2026-12-08' }).ok, 'X14 標記已匯款');
  ok(post(app, 'DZY909', 'apvRemitMark', { id: m.data.id, rev: 2, paid_date: '2026-12-08' }).error === 'conflict', 'X14 已匯款不能再標');
  ok(post(app, 'DZY909', 'apvRemitItemEdit', { id: m.data.id, rev: 2, amount: 9 }).error === 'conflict', 'X14 已匯款不能改');
  ok(post(app, 'DZY909', 'apvRemitMark', { id: 'RC0001@2026-12', rev: 0, paid_date: '2026-12-08' }).ok, 'X14 例行款標記已匯款');
  const rc = EXTRAS(app).find((x) => x.recur_id === 'RC0001');
  ok(post(app, 'DZY909', 'apvRemitItemSkip', { id: rc.id, rev: rc.rev, reason: 'x' }).error === 'conflict', 'X14 已匯款不能跳過');
  ok(post(app, 'DZY909', 'apvRemitUnmark', { id: m.data.id, rev: 2, reason: '' }).error === 'bad_request', 'X14 取消已匯款要寫原因');
  // 已推損益：取消回待出帳後也不能跳過／刪
  const n = app.sb.apvNow_();
  app.sb.apvPnlMark_(m.data.id, { ok: true, month: '2026-12', row_id: 'r1' }, n);
  app.sb.apvPnlMark_(rc.id, { ok: true, month: '2026-12', row_id: 'r2' }, n);
  ok(post(app, 'DZY909', 'apvRemitUnmark', { id: m.data.id, rev: 2, reason: '標錯' }).ok && post(app, 'DZY909', 'apvRemitUnmark', { id: rc.id, rev: rc.rev, reason: '標錯' }).ok, 'X14 兩筆取消已匯款');
  ok(post(app, 'DZY909', 'apvRemitItemDelete', { id: m.data.id, rev: 3, reason: 'x' }).error === 'conflict', 'X14 已推損益的手動款不能刪');
  ok(post(app, 'DZY909', 'apvRemitItemSkip', { id: rc.id, rev: rc.rev + 1, reason: 'x' }).error === 'conflict', 'X14 已推損益的例行款不能跳過');
  // 停用時先落地：當月那筆留下
  const app3 = setup('2026-12-03');
  saveRule(app3, 'DZY909', { desc: '光復租金' });
  ok(post(app3, 'DZY909', 'apvRecurToggle', { id: 'RC0001', rev: 1, active: false }).ok, 'X14 停用');
  ok(EXTRAS(app3).filter((x) => x.recur_id === 'RC0001' && x.month === '2026-12').length === 1 && extraRows(app3, 'DZY909').some((r) => r.recur_id === 'RC0001' && r.month === '2026-12'), 'X14 停用時先落地：當月那筆留在清單');
  ok(post(app3, 'DZY909', 'apvRecurToggle', { id: 'RC0001', rev: 1, active: true }).error === 'conflict' && post(app3, 'DZY909', 'apvRecurToggle', { id: 'RC0001', rev: 2, active: 'x' }).error === 'bad_request', 'X14 toggle rev 不符 → conflict；active 非布林 → bad_request');
  at(app3, '2027-01-03');
  ok(!extraRows(app3, 'DZY909').some((r) => r.recur_id === 'RC0001' && r.month === '2027-01'), 'X14 停用後下個月不排');
}

// ---- X15 例行款分頁被人手改出重複 id：以最後一列為準，清單不重複、同月只落地一筆 ----
{
  const app = setup('2026-12-01');
  saveRule(app, 'DZY909', { desc: '光復租金' });
  const sh = app.sheets.apv_recur._data;
  const dup = sh[sh.length - 1].slice();
  dup[sh[0].indexOf('desc')] = '光復租金（手改）';
  sh.push(dup);
  const rules = post(app, 'DZY909', 'apvRecurList', {}).data.rules;
  ok(rules.length === 1 && rules[0].desc === '光復租金（手改）', 'X15 例行款清單只列一筆（最後一列）', rules.map((r) => r.desc));
  ok(extraRows(app, 'DZY909').filter((r) => r.recur_id === 'RC0001').length === 1, 'X15 匯款清單當月只一筆');
  ok(post(app, 'DZY909', 'apvRemitMark', { id: 'RC0001@2026-12', rev: 0, paid_date: '2026-12-01' }).ok && EXTRAS(app).filter((x) => x.recur_id === 'RC0001').length === 1, 'X15 落地只寫一筆');
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
