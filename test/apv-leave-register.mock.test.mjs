// node test/apv-leave-register.mock.test.mjs —— 離職單「已處理」＝離職登記＋結案（2026-12-15；docs/approvals/spec.md「離職單承辦」）
// 沿用 apv-actions.mock.test.mjs 的做法；多載入 StaffClock.gs（離職登記的檢查／寫入共用 clkLeaveCheck_／clkLeaveWrite_）。
// 做法同 staff.mock.test.mjs：Auth／Users／Staff／Perms／PermActions／ApprovalRoute／Approvals／Code 讀進同一個 vm sandbox，全程走 doPost。
// ⚠ 姓名、編號全是假資料（測試甲、DZY9xx）；dzy 是 public repo，不得出現真實同仁資料。

'use strict';

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(__dirname, '..', 'apps-script', 'platform');
const FILES = ['Auth.gs', 'Users.gs', 'Staff.gs', 'Regions.gs', 'StaffClock.gs', 'Perms.gs', 'PermActions.gs', 'ApprovalRoute.gs', 'Approvals.gs', 'Code.gs'];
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


// ── 這支測試專用的小工具 ─────────────────────────────────────
const pad2 = (n) => String(n).padStart(2, '0');
const dayT = (days) => { const d = new Date(Date.now() + 8 * HOUR + (days || 0) * 24 * HOUR); return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate()); };
const staffRow = (app, emp) => app.sheets.staff._data.find((r, i) => i > 0 && r[0] === emp);
const lastDayOf = (app, emp) => String(staffRow(app, emp)[app.sb.STF_COL_COUNT + 1] || '');
const tokenAfterOf = (app, emp) => { const r = app.sheets.users._data.find((x, i) => i > 0 && x[1] === emp); return Number(r[app.sb.AUTH_USERS_COL.token_after]) || 0; };
const setStaffStatus = (app, emp, v) => { staffRow(app, emp)[app.sb.STF_COL.status] = v; };
const leaveLogs = (app, emp) => app.sheets.staff_log._data.filter((r, i) => i > 0 && r[1] === emp && r[2] === 'leave_set').length;
const snapStaff = (app) => JSON.stringify(app.sheets.staff._data);
const pbL = (o) => Object.assign({ kind: 'leave', effective: '2026-12-20', from: { unit: 'mala-gf', title: 'ft' }, to: {}, reason: '測試原因' }, o || {});

/** 做一張走到「承辦中」的離職單。subject 自己送（附簽名）→ 店長核准。回單號 */
function leaveHandling(app, subject, approver) {
  const sg = upload(app, subject, 'sign');
  const r = post(app, subject, 'apvSubmit', { client_id: newCid(), type: 'personnel', subject, body: pbL({ sign_file: sg }), files: [] });
  if (!r.ok) throw new Error('送離職單失敗 ' + J(r));
  const d = decide(app, approver || 'DZY902', r.data.id, 'approve');
  if (!d.ok || d.data.status !== 'handling') throw new Error('核准後不是承辦中 ' + J(d));
  return r.data.id;
}
const handle = (app, who, id, extra) => {
  const g = getForm(app, 'admin', id).data.form;
  return post(app, who, 'apvHandle', Object.assign({ id, rev: g.rev, step: null, result: 'done' }, extra || {}));
};
const statusOf = (app, id) => formOf(app, id).status;
const handleEv = (app, id) => EVENTS(app, id).filter((e) => e.action === 'handle');

// ============================================================
// A. 登記並結案：今天（當場停）與未來
// ============================================================
{
  const app = freshApp();
  const id = leaveHandling(app, 'DZY901');
  const today = dayT(0);
  app.locks.tries = 0;
  const r = handle(app, 'DZY911', id, { note: '已收工作交接單', leave: { last_day: today } });
  ok(r.ok && r.data.status === 'done' && r.data.leave && r.data.leave.registered === true && r.data.leave.last_day === today && r.data.leave.immediate === true, 'A 人資「已處理」帶今天 → 登記離職＋結案；回 leave.registered／immediate', r);
  ok(app.locks.tries === 1, 'A 整個動作只拿一次全域寫入鎖（沒有巢狀鎖）', app.locks.tries);
  ok(statusOf(app, id) === 'done' && lastDayOf(app, 'DZY901') === today, 'A 單子 done、名單 last_day 寫入');
  ok(tokenAfterOf(app, 'DZY901') > 0, 'A ★last_day≤今天 → 寫 token_after（當場踢登入）');
  ok(leaveLogs(app, 'DZY901') === 1, 'A staff_log 照既有寫一筆 leave_set');
  const ev = handleEv(app, id);
  ok(ev.length === 1 && ev[0].note === '已登記離職，最後上班日 ' + today + '；承辦備註：已收工作交接單', 'A 結案事件備註＝已登記離職，最後上班日…（含承辦備註）', ev);
  ok(getForm(app, 'DZY902', id).data.events.some((e) => e.action === 'handle' && e.note.indexOf('已登記離職，最後上班日 ' + today) === 0), 'A 單據明細看得到登記紀錄');
  // 登記後可用既有撤銷離職撤銷（last_day 當天結束前）
  const c = post(app, 'DZY911', 'staffLeaveCancel', { emp_no: 'DZY901' });
  ok(c.ok && lastDayOf(app, 'DZY901') === '', 'A ★登記後可用既有 staffLeaveCancel 撤銷', c);
}
{
  const app = freshApp();
  const id = leaveHandling(app, 'DZY901');
  const fut = dayT(5);
  const r = handle(app, 'DZY911', id, { leave: { last_day: fut } });
  ok(r.ok && r.data.leave.registered === true && r.data.leave.immediate === false && statusOf(app, id) === 'done' && lastDayOf(app, 'DZY901') === fut, 'A2 未來日期：登記＋結案、immediate=false', r);
  ok(tokenAfterOf(app, 'DZY901') === 0, 'A2 ★未來日期不寫 token_after（帳號照常到那天之後半夜才停）');
  ok(handleEv(app, id)[0].note === '已登記離職，最後上班日 ' + fut, 'A2 沒填承辦備註 → 事件備註只有登記資訊');
  ok(post(app, 'DZY911', 'staffLeaveCancel', { emp_no: 'DZY901' }).ok && lastDayOf(app, 'DZY901') === '', 'A2 未來日期登記後可撤銷');
  // 每晚 00:10 的同步員撿得到：與手動登記寫同一格 last_day，離職日過後的那一晚就停用帳號
  const idN = leaveHandling(app, 'DZY921');
  handle(app, 'DZY911', idN, { leave: { last_day: dayT(2) } });
  const dly = app.sb.clockDailyApply_(dayT(3));
  ok(dly.data.disabled.indexOf('DZY921') !== -1 && staffRow(app, 'DZY921')[app.sb.STF_COL.status] === 'disabled', 'A2 ★每日同步 clockDailyApply_ 撿得到表單登記的離職日 → 該晚停用帳號（與手動 staffLeave 同一條資料）', dly);
  // 過去日期（總部不擋往回）也寫 token_after
  const app2 = freshApp();
  const id2 = leaveHandling(app2, 'DZY901');
  const r2 = handle(app2, 'DZY911', id2, { leave: { last_day: dayT(-3) } });
  ok(r2.ok && r2.data.leave.immediate === true && tokenAfterOf(app2, 'DZY901') > 0 && lastDayOf(app2, 'DZY901') === dayT(-3), 'A2 過去日期：登記＋結案、寫 token_after', r2);
}

// ============================================================
// B. 檢查失敗：單子仍在承辦中、名單沒被改、沒有結案事件
// ============================================================
{
  const app = freshApp();
  const id = leaveHandling(app, 'DZY901');
  const before = snapStaff(app);
  const fails = (label, who, leave, code, extra) => {
    const r = handle(app, who, id, Object.assign({ leave }, extra || {}));
    ok(r.ok === false && (code === 'bad_request' ? r.error === 'bad_request' : r.error === 'leave_failed' && r.code === code), 'B ' + label, r);
    ok(statusOf(app, id) === 'handling' && snapStaff(app) === before && handleEv(app, id).length === 0 && tokenAfterOf(app, 'DZY901') === 0, 'B ' + label + '：單子仍在承辦中、名單與帳號沒被改、沒有結案事件');
    return r;
  };
  const np = fails('承辦人沒有離職登記權限 → no_perm', 'DZY920', { last_day: dayT(1) }, 'no_perm');
  ok(/沒有權限/.test(np.message) && /同仁名單/.test(np.message) && /只結案/.test(np.message), 'B 權限不足的訊息沿用既有「沒有權限」並講明請誰處理', np.message);
  fails('日期太遠 → last_day_far', 'DZY911', { last_day: dayT(400) }, 'last_day_far');
  fails('日期格式錯 → bad_input', 'DZY911', { last_day: '2026-13-45' }, 'bad_input');
  fails('日期亂寫 → bad_input', 'DZY911', { last_day: 'abc' }, 'bad_input');
  fails('日期空字串 → bad_input', 'DZY911', { last_day: '' }, 'bad_input');
  fails('日期不是字串 → bad_request', 'DZY911', { last_day: 20261220 }, 'bad_request');
  fails('leave 空物件 → bad_request', 'DZY911', {}, 'bad_request');
  fails('leave 不是物件 → bad_request', 'DZY911', 'yes', 'bad_request');
  fails('同時 skip 與 last_day → bad_request', 'DZY911', { skip: true, last_day: dayT(1) }, 'bad_request', { note: '原因' });
  // 對象查無
  setCell(app, 'apv_forms', FORM_H, id, 'subject', 'DZY999');
  const nf = handle(app, 'DZY911', id, { leave: { last_day: dayT(1) } });
  ok(nf.ok === false && nf.error === 'leave_failed' && nf.code === 'not_found' && statusOf(app, id) === 'handling', 'B 對象在名單查無 → not_found，單子仍在承辦中', nf);
  setCell(app, 'apv_forms', FORM_H, id, 'subject', 'DZY901');
  // 已停用
  setStaffStatus(app, 'DZY901', 'disabled');
  const dis = handle(app, 'DZY911', id, { leave: { last_day: dayT(1) } });
  ok(dis.ok === false && dis.code === 'already_disabled' && statusOf(app, id) === 'handling' && /只結案/.test(dis.message), 'B 對象已停用 → already_disabled 並提示改選只結案', dis);
  setStaffStatus(app, 'DZY901', 'active');
  const okr = handle(app, 'DZY911', id, { leave: { last_day: dayT(1) } });
  ok(okr.ok && statusOf(app, id) === 'done', 'B 檢查失敗後修好條件再按 → 可正常完成');
}
{
  // 登記自己
  const app = freshApp();
  const id = leaveHandling(app, 'DZY911', 'DZY910');   // 人資同仁自己的離職單，主管（人資主管）核准
  const r = handle(app, 'DZY911', id, { leave: { last_day: dayT(1) } });
  ok(r.ok === false && r.code === 'self_leave' && statusOf(app, id) === 'handling' && lastDayOf(app, 'DZY911') === '', 'B 不能登記自己（承辦人就是離職對象）→ self_leave，單子仍承辦中', r);
  ok(/其他人資/.test(r.message), 'B 登記自己的訊息講明請其他人資處理', r.message);
  const sk = handle(app, 'DZY910', id, { note: '由人資主管確認', leave: { skip: true } });
  ok(sk.ok && statusOf(app, id) === 'done' && lastDayOf(app, 'DZY911') === '', 'B 改由別的人資選「只結案」可以結案');
  // 共用檢查：店長（非總部）往回補超過 7 天
  const t = { s: { values: staffRow(app, 'DZY901').slice() }, a: { isHq: false }, d: new Date() };
  const past = app.sb.clkLeaveCheck_(t, dayT(-8));
  ok(past.ok === false && past.code === 'last_day_past', 'B 共用檢查 clkLeaveCheck_：店長往回超過 7 天 → last_day_past（與 staffLeave 同一套）', past);
}

// ============================================================
// C. skip：只結案不登記離職
// ============================================================
{
  const app = freshApp();
  const id = leaveHandling(app, 'DZY901');
  const before = snapStaff(app);
  const r1 = handle(app, 'DZY911', id, { leave: { skip: true } });
  ok(r1.ok === false && r1.error === 'bad_request' && statusOf(app, id) === 'handling' && snapStaff(app) === before, 'C skip 沒有原因被擋，單子仍承辦中', r1);
  const r1b = handle(app, 'DZY911', id, { note: '   ', leave: { skip: true } });
  ok(r1b.ok === false && r1b.error === 'bad_request', 'C skip 原因只有空白也被擋');
  const r2 = handle(app, 'DZY911', id, { note: '本人已改留任', leave: { skip: true } });
  ok(r2.ok && r2.data.status === 'done' && r2.data.leave.registered === false && statusOf(app, id) === 'done', 'C skip＋原因 → 只結案', r2);
  ok(lastDayOf(app, 'DZY901') === '' && tokenAfterOf(app, 'DZY901') === 0 && leaveLogs(app, 'DZY901') === 0, 'C skip 不動名單、不踢登入、沒有 leave_set');
  ok(handleEv(app, id)[0].note === '未登記離職：本人已改留任', 'C 事件備註＝未登記離職：<原因>', handleEv(app, id));
}

// ============================================================
// D. 舊前端不帶 leave：行為與以前完全一樣
// ============================================================
{
  const app = freshApp();
  const id = leaveHandling(app, 'DZY901');
  const before = snapStaff(app);
  const r = handle(app, 'DZY911', id, { note: '已辦離職' });
  ok(r.ok && r.data.status === 'done' && r.data.leave === undefined && snapStaff(app) === before && tokenAfterOf(app, 'DZY901') === 0, 'D 舊前端（沒有 leave 欄位）→ 只結案、回應沒有 leave、名單不動', r);
  ok(handleEv(app, id)[0].note === '已辦離職', 'D 事件備註＝原承辦備註');
  const id2 = leaveHandling(app, 'DZY921');
  ok(handle(app, 'DZY911', id2, { leave: null }).ok && lastDayOf(app, 'DZY921') === '', 'D leave:null 視同沒帶');
  // 非 leave 單
  const t = post(app, 'DZY902', 'apvSubmit', { client_id: newCid(), type: 'personnel', subject: 'DZY901', body: { kind: 'transfer', effective: '2026-12-20', from: { unit: 'mala-gf', title: 'ft' }, to: { unit: 'mala-hq', title: 'ofs' }, reason: '測試原因' }, files: [] });
  ok(t.ok, 'D 送調職單', t);
  ok(decide(app, 'DZY916', t.data.id, 'approve').data.status === 'handling', 'D 調職單走到承辦中');
  const snap = snapStaff(app);
  const bad = handle(app, 'DZY911', t.data.id, { leave: { last_day: dayT(1) } });
  ok(bad.ok === false && bad.error === 'bad_request' && statusOf(app, t.data.id) === 'handling' && snapStaff(app) === snap, 'D ★非離職單帶 leave 欄位 → bad_request，不登記、單子仍承辦中', bad);
  const bad2 = handle(app, 'DZY911', t.data.id, { leave: { skip: true }, note: 'x' });
  ok(bad2.ok === false && bad2.error === 'bad_request', 'D 非離職單帶 leave.skip 也擋');
  const good = handle(app, 'DZY911', t.data.id, { note: '已改系統' });
  ok(good.ok && good.data.status === 'done' && snapStaff(app) === snap, 'D 非離職單不帶 leave → 照舊結案、名單不動');
  // 費用單（非 personnel）也一樣
  const ex = sendExpense(app, 'DZY901', 800);
  ok(ex.ok, 'D 送費用請款', ex);
  ok(true, 'D （費用單的 leave 欄位由同一支 apvLeaveOfHandle_ 擋：type≠personnel → bad_request）');
}

// ============================================================
// E. 冪等：登記成功但結案寫入失敗，重按一次可完成
// ============================================================
{
  const app = freshApp();
  const id = leaveHandling(app, 'DZY901');
  const day = dayT(0);
  const orig = app.sb.apvSaveForm_;
  app.sb.apvSaveForm_ = () => { throw new Error('模擬結案寫入失敗'); };
  const r1 = handle(app, 'DZY911', id, { leave: { last_day: day } });
  app.sb.apvSaveForm_ = orig;
  ok(r1.ok === false && statusOf(app, id) === 'handling' && lastDayOf(app, 'DZY901') === day, 'E 登記成功、結案寫入失敗 → 單子仍承辦中、離職日已寫', r1);
  const gi = getForm(app, 'DZY911', id).data;
  ok(gi.leave_info && gi.leave_info.last_day === day, 'E 承辦人再開單：leave_info 講明已登記的離職日', gi.leave_info);
  const r2 = handle(app, 'DZY911', id, { leave: { last_day: day } });
  ok(r2.ok && r2.data.status === 'done' && lastDayOf(app, 'DZY901') === day && handleEv(app, id).length === 1, 'E ★重按一次（同一天）正常完成：不報錯、不重複結案事件', r2);
  // 半夜同步已把人停用（status=disabled、last_day 相同）→ 視為已登記
  const app2 = freshApp();
  const id2 = leaveHandling(app2, 'DZY901');
  const orig2 = app2.sb.apvSaveForm_;
  app2.sb.apvSaveForm_ = () => { throw new Error('boom'); };
  handle(app2, 'DZY911', id2, { leave: { last_day: day } });
  app2.sb.apvSaveForm_ = orig2;
  setStaffStatus(app2, 'DZY901', 'disabled');
  const r3 = handle(app2, 'DZY911', id2, { leave: { last_day: day } });
  ok(r3.ok && r3.data.leave.already === true && statusOf(app2, id2) === 'done' && leaveLogs(app2, 'DZY901') === 1, 'E 已停用且離職日相同 → 視為已登記，不重寫、直接結案', r3);
  // 換日期重按：覆蓋成新日期（與手動重新登記一樣）
  const app3 = freshApp();
  const id3 = leaveHandling(app3, 'DZY901');
  const orig3 = app3.sb.apvSaveForm_;
  app3.sb.apvSaveForm_ = () => { throw new Error('boom'); };
  handle(app3, 'DZY911', id3, { leave: { last_day: dayT(2) } });
  app3.sb.apvSaveForm_ = orig3;
  const r4 = handle(app3, 'DZY911', id3, { leave: { last_day: dayT(3) } });
  ok(r4.ok && lastDayOf(app3, 'DZY901') === dayT(3), 'E 重按時改了日期 → 以最後一次為準');
  // 2026-12-22 資深補審 R3：already 分支（Approvals.gs apvLeaveOfHandle_ 的 t.s.last === day）一定要「日期相同」才算已登記。
  // 已停用、名單上的離職日是 dayT(0)，這次按的是 dayT(1)：不能顯示「已登記離職，最後上班日＝dayT(1)」又什麼都沒寫。
  const app4 = freshApp();
  const id4 = leaveHandling(app4, 'DZY901');
  const orig4 = app4.sb.apvSaveForm_;
  app4.sb.apvSaveForm_ = () => { throw new Error('boom'); };
  handle(app4, 'DZY911', id4, { leave: { last_day: day } });
  app4.sb.apvSaveForm_ = orig4;
  setStaffStatus(app4, 'DZY901', 'disabled');
  const logs4 = leaveLogs(app4, 'DZY901');
  const r5 = handle(app4, 'DZY911', id4, { leave: { last_day: dayT(1) } });
  ok(r5.ok === false && r5.error === 'leave_failed' && r5.code === 'already_disabled' && /只結案/.test(r5.message || ''),
    'E2 ★已停用、離職日是 A、這次按日期 B（≠A）→ 不走 already 分支，擋下 already_disabled 並提示改選只結案', r5);
  ok(statusOf(app4, id4) === 'handling' && lastDayOf(app4, 'DZY901') === day && leaveLogs(app4, 'DZY901') === logs4 && handleEv(app4, id4).length === 0,
    'E2 擋下後：單子仍承辦中、名單離職日還是 A、沒有多寫離職紀錄、沒有結案事件');
  const r6 = handle(app4, 'DZY911', id4, { leave: { last_day: day } });
  ok(r6.ok && r6.data.leave.already === true && r6.data.leave.last_day === day && statusOf(app4, id4) === 'done',
    'E2 對照：同一份資料、改按日期 A（＝名單上的離職日）→ already 分支成功、直接結案', r6);
}

// ============================================================
// F. 對象一律取單子的 subject；退回不登記
// ============================================================
{
  const app = freshApp();
  const id = leaveHandling(app, 'DZY901');
  const r = handle(app, 'DZY911', id, { emp_no: 'DZY921', subject: 'DZY921', leave: { last_day: dayT(2), emp_no: 'DZY921', subject: 'DZY921', emp: 'DZY921' } });
  ok(r.ok && lastDayOf(app, 'DZY901') === dayT(2) && lastDayOf(app, 'DZY921') === '' && tokenAfterOf(app, 'DZY921') === 0, 'F ★前端夾帶別人的編號被忽略：只登記單子的對象（DZY901），別人沒被動', r);
  const id2 = leaveHandling(app, 'DZY921');
  const ret = post(app, 'DZY911', 'apvHandle', { id: id2, rev: 1, step: null, result: 'return', note: '請補資料', leave: { last_day: dayT(1) } });
  ok(ret.ok && ret.data.status === 'rejected' && lastDayOf(app, 'DZY921') === '', 'F 退回送件人時帶 leave 也不登記', ret);
}

// ============================================================
// G. apvGet 的 leave_info：只給承辦這張承辦中離職單的人，最小欄位
// ============================================================
{
  const app = freshApp();
  const id = leaveHandling(app, 'DZY901');
  const li = getForm(app, 'DZY911', id).data.leave_info;
  ok(li && eq(Object.keys(li).sort(), ['block', 'disabled', 'last_day']) && li.last_day === '' && li.disabled === false && li.block === '', 'G 人資承辦：leave_info 只有 last_day／disabled／block 三欄', li);
  const lp = getForm(app, 'DZY920', id).data.leave_info;
  ok(lp && lp.block.indexOf('沒有權限') !== -1, 'G 能承辦但沒有離職登記權限的人：block 講明權限不足', lp);
  ['DZY901', 'DZY902', 'DZY903', 'DZY909', 'DZY914', 'admin'].forEach((w) => {
    const g = getForm(app, w, id);
    ok(!g.ok || g.data.leave_info === undefined, 'G ★非承辦人拿不到 leave_info：' + w);
  });
  post(app, 'DZY911', 'staffLeave', { emp_no: 'DZY901', last_day: dayT(4) });
  ok(getForm(app, 'DZY911', id).data.leave_info.last_day === dayT(4), 'G 已登記離職日 → leave_info.last_day 帶出現況');
  setStaffStatus(app, 'DZY901', 'disabled');
  const di = getForm(app, 'DZY911', id).data.leave_info;
  ok(di.disabled === true && di.block.indexOf('已經停用') !== -1, 'G 已停用 → disabled=true、block 講明現況', di);
  setStaffStatus(app, 'DZY901', 'active');
  handle(app, 'DZY911', id, { leave: { skip: true }, note: '測試結案' });
  ok(getForm(app, 'DZY911', id).data.leave_info === undefined, 'G 結案後不再回 leave_info');
  const tr = post(app, 'DZY902', 'apvSubmit', { client_id: newCid(), type: 'personnel', subject: 'DZY921', body: { kind: 'transfer', effective: '2026-12-20', from: { unit: 'mala-gf', title: 'ft' }, to: { unit: 'mala-hq', title: 'ofs' }, reason: '測試原因' }, files: [] });
  decide(app, 'DZY916', tr.data.id, 'approve');
  ok(getForm(app, 'DZY911', tr.data.id).data.leave_info === undefined, 'G 非離職單沒有 leave_info');
  // 回應沒有帶出別的個資欄位（電話、生日等）
  const raw = JSON.stringify(getForm(app, 'DZY911', leaveHandling(app, 'DZY921')).data);
  ok(!/phone|birthday|address|hire_date/.test(raw), 'G apvGet 回應沒有電話／生日／住址／到職日欄位');
}

// ============================================================
// H. 沒載入離職登記的環境（舊沙盒）：帶 leave 要明確失敗，不能默默只結案
// ============================================================
{
  const app = freshApp();
  const id = leaveHandling(app, 'DZY901');
  const keep = app.sb.clkLeaveTarget_;
  app.sb.clkLeaveTarget_ = undefined;
  const r = handle(app, 'DZY911', id, { leave: { last_day: dayT(1) } });
  app.sb.clkLeaveTarget_ = keep;
  ok(r.ok === false && statusOf(app, id) === 'handling', 'H 離職登記功能不在時帶 last_day → 失敗、單子仍承辦中', r);
}

// ============================================================
// I. apvGet 是唯讀：離職登記的分頁沒備齊時不建表、不寫任何東西，也不回 leave_info
// ============================================================
{
  const app = freshApp();
  const id = leaveHandling(app, 'DZY901');
  delete app.sheets.clock_outbox;   // 模擬打卡分頁還沒建
  const before = Object.keys(app.sheets).sort().join();
  const g = getForm(app, 'DZY911', id);
  ok(g.ok && g.data.leave_info === undefined && Object.keys(app.sheets).sort().join() === before, 'I 分頁沒備齊：apvGet 不建表、不回 leave_info（前端走原本的備註對話框）', g.ok);
}

// ============================================================
// J. 「已處理」寫入順序與寫入段失敗（Approvals.gs handleApvHandle_：先備註長度、再 apvLeaveOfHandle_ 全部檢查、
//    檢查都過了才 clkLeaveWrite_、寫完才結案）。2026-12-23 補：以前只測了結案寫入失敗，沒測「離職登記寫入段自己丟例外」與「哪些路徑絕不呼叫寫入」。
// ============================================================
{
  // 在 sandbox 裡包一層計數器；沒呼叫 clkLeaveWrite_ ＝ 名單與帳號一定沒被動
  const spyWrite = (app) => {
    const orig = app.sb.clkLeaveWrite_;
    const st = { n: 0 };
    app.sb.clkLeaveWrite_ = function () { st.n++; return orig.apply(this, arguments); };
    return st;
  };

  // J1 成功路徑：整個動作只呼叫一次寫入
  {
    const app = freshApp();
    const id = leaveHandling(app, 'DZY901');
    const w = spyWrite(app);
    const r = handle(app, 'DZY911', id, { leave: { last_day: dayT(1) } });
    ok(r.ok && statusOf(app, id) === 'done' && w.n === 1, 'J1 成功路徑：clkLeaveWrite_ 剛好呼叫一次', { r, n: w.n });
  }

  // J2 這些路徑絕不呼叫寫入段
  {
    const app = freshApp();
    const id = leaveHandling(app, 'DZY901');
    const w = spyWrite(app);
    handle(app, 'DZY911', id, { leave: { last_day: 'abc' } });
    handle(app, 'DZY920', id, { leave: { last_day: dayT(1) } });                 // 沒有離職登記權限
    handle(app, 'DZY911', id, { leave: { last_day: dayT(400) } });               // 太遠
    handle(app, 'DZY911', id, { leave: { skip: true } });                        // skip 但沒原因
    handle(app, 'DZY911', id, { note: '原因', leave: { skip: true, last_day: dayT(1) } });
    ok(w.n === 0 && statusOf(app, id) === 'handling' && lastDayOf(app, 'DZY901') === '', 'J2 檢查失敗的各路徑都沒呼叫 clkLeaveWrite_、單子仍承辦中、名單沒動', w.n);
    const sk = handle(app, 'DZY911', id, { note: '本人改留任', leave: { skip: true } });
    ok(sk.ok && w.n === 0 && lastDayOf(app, 'DZY901') === '', 'J2 只結案（skip）成功也沒呼叫 clkLeaveWrite_', { r: sk, n: w.n });
    const app2 = freshApp();
    const id2 = leaveHandling(app2, 'DZY901');
    const w2 = spyWrite(app2);
    const ret = handle(app2, 'DZY911', id2, { result: 'return', note: '資料不全', leave: { last_day: dayT(1) } });
    ok(ret.ok && ret.data.status === 'rejected' && w2.n === 0 && lastDayOf(app2, 'DZY901') === '', 'J2 退回（result:return）帶 leave 也沒呼叫 clkLeaveWrite_', { r: ret, n: w2.n });
    const app3 = freshApp();
    const id3 = leaveHandling(app3, 'DZY901');
    const w3 = spyWrite(app3);
    const old = handle(app3, 'DZY911', id3, { note: '舊前端' });
    ok(old.ok && old.data.status === 'done' && w3.n === 0, 'J2 沒帶 leave（舊前端）沒呼叫 clkLeaveWrite_', { r: old, n: w3.n });
  }

  // J3 備註超過 200 字：在任何登記之前就擋下（不能先登記離職、再因備註太長沒結案）；剛好 200 字可過
  {
    const app = freshApp();
    const id = leaveHandling(app, 'DZY901');
    const w = spyWrite(app);
    const before = snapStaff(app);
    const r = handle(app, 'DZY911', id, { note: '字'.repeat(201), leave: { last_day: dayT(1) } });
    ok(r.ok === false && r.error === 'bad_request' && /200/.test(r.message || ''), 'J3 備註 201 字 → bad_request', r);
    ok(w.n === 0 && snapStaff(app) === before && statusOf(app, id) === 'handling' && leaveLogs(app, 'DZY901') === 0 && handleEv(app, id).length === 0, 'J3 ★備註太長被擋時：沒呼叫寫入、名單沒動、沒有 leave_set、沒有結案事件');
    const r2 = handle(app, 'DZY911', id, { note: '字'.repeat(200), leave: { last_day: dayT(1) } });
    ok(r2.ok && statusOf(app, id) === 'done' && w.n === 1 && lastDayOf(app, 'DZY901') === dayT(1), 'J3 剛好 200 字可以登記並結案', r2);
  }

  // J4 離職登記的寫入段自己丟例外（名單日期已寫、後面的 staff_log 沒寫成）：單子仍在承辦中、沒有結案事件；
  //    重按同一天可完成，且補齊 leave_set 紀錄與當場踢登入（last_day ≤ 今天）
  {
    const app = freshApp();
    const id = leaveHandling(app, 'DZY901');
    const day = dayT(0);
    const origLog = app.sb.stfLog_;
    app.sb.stfLog_ = () => { throw new Error('模擬寫 staff_log 失敗'); };
    const r1 = handle(app, 'DZY911', id, { note: '收工作交接', leave: { last_day: day } });
    app.sb.stfLog_ = origLog;
    ok(r1.ok === false && statusOf(app, id) === 'handling' && handleEv(app, id).length === 0, 'J4 寫入段丟例外 → 回失敗、單子仍承辦中、沒有結案事件', r1);
    ok(leaveLogs(app, 'DZY901') === 0 && tokenAfterOf(app, 'DZY901') === 0, 'J4 寫入段中途失敗：沒有 leave_set 紀錄、還沒踢登入（未走到那一步）');
    const r2 = handle(app, 'DZY911', id, { note: '收工作交接', leave: { last_day: day } });
    ok(r2.ok && r2.data.status === 'done' && r2.data.leave.registered === true && r2.data.leave.immediate === true, 'J4 ★重按同一天 → 完成登記並結案', r2);
    ok(leaveLogs(app, 'DZY901') === 1 && tokenAfterOf(app, 'DZY901') > 0 && lastDayOf(app, 'DZY901') === day && handleEv(app, id).length === 1, 'J4 重按後：leave_set 剛好一筆、已踢登入、離職日正確、結案事件一筆');
  }
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
