// node test/remit-salary.mock.test.mjs —— 匯款清單「薪資」分頁（2026-12-09，主管定案做法 C；docs/remit-salary/progress.md）
// 驗：
//   A 代轉授權：payroll_net_list／payroll_bank_reveal 要 platform.remit「而且」薪資門市權限；只有一個＝FORBIDDEN；scope 強制帶負責門市
//   B 平台標記（RemitSalary.gs）：權限、只能碰自己的門市、金額要正整數、匯款日不能未來、整批全有或全無、重複標記擋、取消要原因、紀錄表
//   C 前端合併（salary-lib.js）：沒鎖定不列人、兩店兩筆、負數不能標、金額已變動、解鎖重算後不在名單、匯出只有遮中段帳號
//   D 原始碼：本功能任何路徑都不寫 apv_pnl、不推損益、不動 Approvals.gs
// ⚠ 姓名、編號、帳號全是假資料；dzy 是 public repo。

'use strict';

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { READ_ACTIONS, WRITE_ACTIONS } from '../platform/dryrun.js';
import { prevMonth, mergeSalary, markable, markItems, salaryCsv, stateText, bankLine } from '../modules/remit/salary-lib.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const DIR = path.join(ROOT, 'apps-script', 'platform');
const FILES = ['Auth.gs', 'Users.gs', 'Staff.gs', 'Regions.gs', 'Perms.gs', 'PermActions.gs', 'ApprovalRoute.gs', 'Approvals.gs', 'RemitSalary.gs', 'Code.gs'];
const SRC = FILES.map((f) => [f, fs.readFileSync(path.join(DIR, f), 'utf8')]);

let passed = 0;
let failed = 0;
function ok(cond, label, extra) {
  if (cond) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); }
}
const J = (x) => JSON.stringify(x);

// ── GAS 假物件（同 test/apv-remit.mock.test.mjs）────────────────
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
  const props = { HMAC_SECRET: 'fake-hmac-for-remit-salary-tests' };
  const fetched = [];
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
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    UrlFetchApp: { fetch: (u) => { fetched.push(u); throw new Error('測試不准對外連線'); } }
  };
  vm.createContext(sandbox);
  SRC.forEach(([f, code]) => vm.runInContext(code, sandbox, { filename: f }));
  return { sb: sandbox, sheets, fetched };
}

// ── 假人員與角色（全部虛構）──
// [編號, 姓名, 角色]
const ROLES = [
  ['admin', '系統管理者', '*'],
  ['staff', '員工', 'platform.self'],
  ['remitonly', '只有匯款清單', 'platform.self,platform.remit'],
  ['payonly', '只有薪資（光復）', 'platform.self,payroll.write,payroll.store@SSLGF'],
  ['remitgf', '匯款＋光復薪資', 'platform.self,platform.remit,payroll.store@SSLGF'],
  ['remitcf', '匯款＋央廚薪資', 'platform.self,platform.remit,payroll.store@CF'],
  ['remitfin', '匯款＋財務部（全部門市）', 'platform.self,platform.remit,payroll.admin'],
  ['remit2', '匯款＋光復＋央廚', 'platform.self,platform.remit,payroll.store@SSLGF,payroll.store@CF']
];
const PEOPLE = [
  ['DZY931', '測試一', 'remitonly'], ['DZY932', '測試二', 'payonly'], ['DZY933', '測試三', 'remitgf'],
  ['DZY934', '測試四', 'remitcf'], ['DZY935', '測試五', 'remitfin'], ['DZY936', '測試六', 'remit2'], ['DZY937', '測試七', 'staff']
];
const MZ = (emp) => 'u' + emp.slice(3);
const PAY = 'FAKE-PAYROLL-KEY-77';

function freshApp(opts) {
  opts = opts || {};
  const hasher = load({ users: [[]], roles: [[]], module_secrets: [[]], login_log: [[]] }).sb;
  const salt = 'salt-x';
  const hash = hasher.hashPassword_('fake-pw-1', salt);
  const users = [['id', 'username', 'name', 'role', 'node', 'salt', 'hash', 'active', 'created_at', 'last_login_at'],
    ['u001', 'BOSS', '系統管理者', 'admin', '', salt, hash, 'TRUE', '', '']];
  PEOPLE.forEach((p) => users.push([MZ(p[0]), p[0], p[1], p[2], '', salt, hash, 'TRUE', '', '']));
  const secrets = [['backend_id', 'level', 'secret']];
  secrets.push(['payroll', 'write', opts.noSecret ? '' : PAY]);   // noSecret：有這個系統、但金鑰欄空白
  const app = load({ users, roles: [['role', 'name_zh', 'perms']].concat(ROLES), module_secrets: secrets, login_log: [['at', 'username', 'ip_hash', 'result']] });
  const sb = app.sb;
  sb.setupStaff();
  const st = app.sheets.staff;
  PEOPLE.forEach((p) => {
    const row = new Array(sb.STF_COL_COUNT).fill('');
    row[sb.STF_COL.emp_no] = p[0]; row[sb.STF_COL.user_id] = MZ(p[0]); row[sb.STF_COL.name] = p[1]; row[sb.STF_COL.status] = 'active';
    row[sb.STF_COL.unit] = 'dzy-hq'; row[sb.STF_COL.dept] = 'fin'; row[sb.STF_COL.title] = 'hs';
    st._data.push(row);
  });
  sb.setupApprovals();
  app.tok = { admin: sb.issueToken_({ id: 'u001', role: 'admin', node: '' }) };
  PEOPLE.forEach((p) => { app.tok[p[0]] = sb.issueToken_({ id: MZ(p[0]), role: p[2], node: '' }); });
  return app;
}
function post(app, who, action, payload) {
  const token = app.tok[who] || who;
  return JSON.parse(app.sb.doPost({ postData: { contents: JSON.stringify({ action, token, payload: payload || {} }) } }).getContent());
}
const HDR = ['ym', 'store', 'emp_id', 'name', 'amount', 'paid_date', 'by', 'at', 'state', 'note', 'updated_at'];
const marksOf = (app) => (app.sheets.apv_salary_paid ? app.sheets.apv_salary_paid._data.slice(1) : []).map((r) => { const o = {}; HDR.forEach((h, i) => { o[h] = r[i]; }); return o; });
const logOf = (app) => (app.sheets.apv_salary_paid_log ? app.sheets.apv_salary_paid_log._data.slice(1) : []);

// ============================================================
// A. 代轉授權（Auth.gs proxyAuthorize_）
// ============================================================
{
  const app = freshApp();
  const sb = app.sb;
  const pa = (who, act) => sb.proxyAuthorize_(app.tok[who], 'payroll', act);
  ok(READ_ACTIONS.payroll.includes('payroll_net_list') && READ_ACTIONS.payroll.includes('payroll_bank_reveal') && READ_ACTIONS.payroll.includes('payroll_bank_get'), 'A0 dryrun READ_ACTIONS 有 net_list／bank_reveal／bank_get');
  ok(J(sb.PROXY_READ_ACTIONS.payroll) === J(READ_ACTIONS.payroll) && J(sb.PROXY_WRITE_ACTIONS.payroll) === J(WRITE_ACTIONS.payroll), 'A0 讀寫清單 Auth.gs＝dryrun.js');
  ok(WRITE_ACTIONS.payroll.includes('payroll_bank_set') && !READ_ACTIONS.payroll.includes('payroll_bank_set'), 'A0 bank_set 只在寫入清單');
  for (const act of ['payroll_net_list', 'payroll_bank_reveal']) {
    const r1 = pa('DZY931', act);
    ok(r1.ok === false && r1.code === 'FORBIDDEN' && J(r1).indexOf(PAY) === -1, `A1 只有 platform.remit（沒有薪資門市）→ ${act} FORBIDDEN、不含金鑰`, r1);
    const r2 = pa('DZY932', act);
    ok(r2.ok === false && r2.code === 'FORBIDDEN', `A2 只有薪資（有 payroll.write＋光復，沒有 platform.remit）→ ${act} FORBIDDEN`, r2);
    const r3 = pa('DZY933', act);
    ok(r3.ok === true && r3.secret === PAY && r3.isWrite === false && r3.filterNode === null && J(r3.scope) === J(['SSLGF']) && /測試三/.test(r3.operator), `A3 匯款＋光復 → ${act} 放行、scope 只有光復、操作人＝本人`, r3);
    const r4 = pa('DZY935', act);
    ok(r4.ok === true && r4.scope === '*', `A4 匯款＋財務部（payroll.admin）→ ${act} scope＝全部`, r4);
    const r5 = sb.proxyAuthorize_(app.tok.admin, 'payroll', act);
    ok(r5.ok === true && r5.scope === '*', `A5 系統管理者 → ${act} scope＝全部`, r5);
    const r6 = pa('DZY937', act);
    ok(r6.ok === false && r6.code === 'FORBIDDEN', `A6 一般同仁 → ${act} FORBIDDEN`, r6);
  }
  ok(J(pa('DZY936', 'payroll_net_list').scope) === J(['CF', 'SSLGF']), 'A7 兩家薪資門市 → scope 兩家（排序）');
  // 這條特別通道只開這兩支：同一個人打其他薪資 action 仍照原規則（要 payroll.write）
  for (const act of ['payroll_month', 'payroll_get', 'payroll_master_get', 'payroll_bank_get', 'payroll_bank_set', 'payroll_finalize']) {
    const r = pa('DZY933', act);
    ok(r.ok === false && r.code === 'FORBIDDEN', `A8 匯款＋光復（沒有 payroll.write）打 ${act} → FORBIDDEN（特別通道不外溢）`, r);
  }
  const g = pa('DZY932', 'payroll_bank_get');
  ok(g.ok === true && g.isWrite === false && J(g.scope) === J(['SSLGF']), 'A9 薪資頁員工設定讀帳戶 bank_get：有 payroll.write 照一般讀取放行', g);
  const s = pa('DZY932', 'payroll_bank_set');
  ok(s.ok === true && s.isWrite === true && J(s.scope) === J(['SSLGF']), 'A10 改帳戶 bank_set：有 payroll.write 算寫入、scope 照帶', s);
  const n = freshApp({ noSecret: true });
  ok(n.sb.proxyAuthorize_(n.tok.DZY933, 'payroll', 'payroll_net_list').code === 'NO_SECRET', 'A11 薪資金鑰沒設定 → NO_SECRET');
  ok(sb.proxyAuthorize_('bad.token', 'payroll', 'payroll_net_list').code === 'BAD_TOKEN', 'A12 token 壞 → BAD_TOKEN');
}

// ============================================================
// B. 平台標記（RemitSalary.gs）
// ============================================================
{
  const app = freshApp();
  const today = app.sb.apvTodayYmd_(Date.now());
  const it = (store, emp, amount, name) => ({ store, emp_id: emp, name: name || ('同仁' + emp), amount });

  ok(post(app, 'DZY931', 'apvSalaryPaidList', { ym: '2026-11' }).error === 'forbidden', 'B1 只有 platform.remit → 讀標記 forbidden');
  ok(post(app, 'DZY932', 'apvSalaryPaidList', { ym: '2026-11' }).error === 'forbidden', 'B1 只有薪資門市 → 讀標記 forbidden');
  ok(post(app, 'DZY931', 'apvSalaryPaidMark', { ym: '2026-11', paid_date: today, items: [it('SSLGF', 'GF01', 100)] }).error === 'forbidden', 'B1 只有 platform.remit → 標記 forbidden');
  const l0 = post(app, 'DZY933', 'apvSalaryPaidList', { ym: '2026-11' });
  ok(l0.ok && l0.data.rows.length === 0 && J(l0.data.scope) === J(['SSLGF']), 'B2 兩個權限都有 → 讀得到（還沒有標記）', l0);
  ok(post(app, 'DZY933', 'apvSalaryPaidList', { ym: '2026-13' }).error === 'bad_request', 'B2 月份格式錯 → bad_request');

  // 驗證：任何一筆不行就整批不寫
  const bad = [
    [{ ym: '2026-11', paid_date: today, items: [it('SSLGF', 'GF01', 100), it('SSLGF', 'GF02', 0)] }, 'bad_request', '金額 0'],
    [{ ym: '2026-11', paid_date: today, items: [it('SSLGF', 'GF01', 100), it('SSLGF', 'GF02', -500)] }, 'bad_request', '金額負數（定案 6：負數不能標記）'],
    [{ ym: '2026-11', paid_date: today, items: [it('SSLGF', 'GF01', 100.5)] }, 'bad_request', '金額有小數'],
    [{ ym: '2026-11', paid_date: today, items: [it('SSLGF', 'GF01', '100')] }, 'bad_request', '金額是字串'],
    [{ ym: '2026-11', paid_date: '2999-01-01', items: [it('SSLGF', 'GF01', 100)] }, 'bad_request', '匯款日在未來'],
    [{ ym: '2026-11', paid_date: app.sb.apvTodayYmd_(Date.now() + 86400000), items: [it('SSLGF', 'GF01', 100)] }, 'bad_request', '匯款日是明天（薪資仍不能選未來，匯款清單的 90 天不適用）'],
    [{ ym: '2026-11', paid_date: '', items: [it('SSLGF', 'GF01', 100)] }, 'bad_request', '沒有匯款日'],
    [{ ym: '2026-11', paid_date: today, items: [] }, 'bad_request', '沒有勾人'],
    [{ ym: '2026-11', paid_date: today, items: [it('SSLGF', 'GF01', 100), it('SSLGF', 'GF01', 100)] }, 'bad_request', '同一人兩次'],
    [{ ym: '2026-11', paid_date: today, items: [it('SSLGF', 'GF01', 100), it('CF', 'CF01', 100)] }, 'forbidden', '混了別家門市（央廚）'],
    [{ ym: '2026-11', paid_date: today, items: [it('sslgf', 'GF01', 100)] }, 'bad_request', '店碼小寫（後端只回大寫）']
  ];
  bad.forEach(([pl, code, why]) => {
    const r = post(app, 'DZY933', 'apvSalaryPaidMark', pl);
    ok(r.ok === false && r.error === code && marksOf(app).length === 0, `B3 ${why} → ${code}、一筆都沒寫`, r);
  });

  const m1 = post(app, 'DZY933', 'apvSalaryPaidMark', { ym: '2026-11', paid_date: today, note: '十一月薪資', items: [it('SSLGF', 'GF01', 32150, '甲君'), it('SSLGF', 'GF02', 18000, '乙君')] });
  ok(m1.ok && m1.data.count === 2, 'B4 標記兩位成功', m1);
  const rows1 = marksOf(app);
  ok(rows1.length === 2 && rows1[0].amount === 32150 && rows1[0].state === 'paid' && rows1[0].paid_date === today && rows1[0].by === 'DZY933' && rows1[0].note === '十一月薪資', 'B4 存下標記當下的金額、匯款日、誰標的', rows1);
  ok(Object.values(app.sheets.apv_salary_paid._fmt).every((f) => f === '@'), 'B4 標記表整列純文字（不會被當公式）');
  ok(logOf(app).length === 2 && logOf(app).every((r) => r[2] === 'paid'), 'B4 紀錄表兩筆 paid');
  const again = post(app, 'DZY933', 'apvSalaryPaidMark', { ym: '2026-11', paid_date: today, items: [it('SSLGF', 'GF03', 100), it('SSLGF', 'GF01', 32150)] });
  ok(again.ok === false && again.error === 'conflict' && marksOf(app).length === 2, 'B5 已標記的人再標 → conflict、整批不寫（GF03 也沒寫）', again);
  ok(post(app, 'DZY933', 'apvSalaryPaidMark', { ym: '2026-10', paid_date: today, items: [it('SSLGF', 'GF01', 30000)] }).ok, 'B5 不同月份同一人可以各自標記');

  // 兩店有薪＝兩筆（定案 7）：同一個工號在光復、央廚各一筆
  ok(post(app, 'DZY936', 'apvSalaryPaidMark', { ym: '2026-11', paid_date: today, items: [it('CF', 'GF01', 5000, '甲君')] }).ok, 'B6 同一人在央廚另一筆（兩店兩筆）');
  const lgf = post(app, 'DZY933', 'apvSalaryPaidList', { ym: '2026-11' });
  ok(lgf.ok && lgf.data.rows.length === 2 && lgf.data.rows.every((r) => r.store === 'SSLGF') && lgf.data.rows[0].by_name === '測試三', 'B7 只負責光復 → 只看到光復兩筆（看不到央廚那筆）', lgf.data.rows);
  const lcf = post(app, 'DZY934', 'apvSalaryPaidList', { ym: '2026-11' });
  ok(lcf.ok && lcf.data.rows.length === 1 && lcf.data.rows[0].store === 'CF' && lcf.data.rows[0].amount === 5000, 'B7 只負責央廚 → 只看到央廚一筆', lcf.data.rows);
  const lfin = post(app, 'DZY935', 'apvSalaryPaidList', { ym: '2026-11' });
  ok(lfin.ok && lfin.data.rows.length === 3 && lfin.data.scope === '*', 'B7 財務部（全部門市）→ 三筆都看得到', lfin.data);
  ok(post(app, 'DZY934', 'apvSalaryPaidUnmark', { ym: '2026-11', store: 'SSLGF', emp_id: 'GF01', reason: '試' }).error === 'forbidden', 'B8 央廚的人取消光復的標記 → forbidden');

  // 取消
  ok(post(app, 'DZY933', 'apvSalaryPaidUnmark', { ym: '2026-11', store: 'SSLGF', emp_id: 'GF01', reason: '' }).error === 'bad_request', 'B9 取消沒寫原因 → bad_request');
  const u1 = post(app, 'DZY933', 'apvSalaryPaidUnmark', { ym: '2026-11', store: 'SSLGF', emp_id: 'GF01', reason: '金額要改' });
  ok(u1.ok && marksOf(app).find((r) => r.ym === '2026-11' && r.store === 'SSLGF' && r.emp_id === 'GF01').state === 'unpaid', 'B9 取消後狀態 unpaid', u1);
  ok(post(app, 'DZY933', 'apvSalaryPaidUnmark', { ym: '2026-11', store: 'SSLGF', emp_id: 'GF01', reason: '再一次' }).error === 'conflict', 'B9 已取消的再取消 → conflict');
  const m2 = post(app, 'DZY933', 'apvSalaryPaidMark', { ym: '2026-11', paid_date: today, items: [it('SSLGF', 'GF01', 33000, '甲君')] });
  const back = marksOf(app).filter((r) => r.ym === '2026-11' && r.store === 'SSLGF' && r.emp_id === 'GF01');
  ok(m2.ok && back.length === 1 && back[0].amount === 33000 && back[0].state === 'paid', 'B10 取消後重新標記：同一列改成新金額（不重複）', back);
  ok(logOf(app).map((r) => r[2]).join() === 'paid,paid,paid,paid,unpaid,paid', 'B10 紀錄表照順序留著（標記、取消、再標記）', logOf(app).map((r) => r[2]));
  ok(app.fetched.length === 0, 'B11 整段沒有對外連線（不推損益）');
  ok(!app.sheets.apv_pnl || app.sheets.apv_pnl._data.length <= 1, 'B11 apv_pnl 沒有新增任何列');
  ok(!app.sheets.apv_remit_extra || app.sheets.apv_remit_extra._data.length <= 1, 'B11 apv_remit_extra 沒有新增任何列');
}

// ============================================================
// C. 前端合併（salary-lib.js）——手算對照
// ============================================================
{
  const bankA = { bank_code: '004', bank_name: '臺灣銀行', branch: '光復', acct_name: '甲君', acct_mask: '012•••••5678' };
  const net = {
    stores: [
      { store: 'SSLGF', name: '新竹光復', dzy_node: 'sxl-gf', status: 'final', people: 4, total: 55150 },
      { store: 'CF', name: '中央廚房', dzy_node: 'ck', status: 'final', people: 1, total: 5000 },
      { store: 'MZTJS', name: '新竹金山', dzy_node: 'mzt-js', status: 'draft' },
      { store: 'HQ', name: '總部', dzy_node: 'dzy-hq', status: 'mixed' }
    ],
    rows: [
      { store: 'SSLGF', emp_id: 'GF01', name: '甲君', is_full_time: true, net: 33000, bonus: 3000, bonus_items: [{ label: '業績獎金', amount: 3000 }], left: false, bank: bankA },
      { store: 'SSLGF', emp_id: 'GF02', name: '乙君', is_full_time: false, net: 18000, bonus: 0, bonus_items: [], left: true, bank: null },
      { store: 'SSLGF', emp_id: 'GF03', name: '丙君', is_full_time: false, net: -850, bonus: 0, bonus_items: [], left: true, bank: null },
      { store: 'SSLGF', emp_id: 'GF04', name: '丁君', is_full_time: true, net: 5000, bonus: 0, bonus_items: [], left: false, bank: bankA },
      { store: 'CF', emp_id: 'GF01', name: '甲君', is_full_time: true, net: 5000, bonus: 0, bonus_items: [], left: false, bank: bankA }
    ]
  };
  const marks = [
    { ym: '2026-11', store: 'SSLGF', emp_id: 'GF01', name: '甲君', amount: 32150, paid_date: '2026-12-05', state: 'paid', by_name: '測試三', note: '' },   // 標記後解鎖重算 → 33000
    { ym: '2026-11', store: 'SSLGF', emp_id: 'GF04', name: '丁君', amount: 5000, paid_date: '2026-12-05', state: 'paid', by_name: '測試三', note: '' },    // 金額相同
    { ym: '2026-11', store: 'SSLGF', emp_id: 'GF09', name: '戊君', amount: 1200, paid_date: '2026-12-05', state: 'paid', by_name: '測試三', note: '' },    // 重算後實付 0（不在名單）
    { ym: '2026-11', store: 'SSLGF', emp_id: 'GF02', name: '乙君', amount: 18000, paid_date: '', state: 'unpaid', by_name: '測試三', note: '取消' },     // 已取消＝待匯款
    { ym: '2026-11', store: 'MZTJS', emp_id: 'JS01', name: '己君', amount: 9000, paid_date: '2026-12-05', state: 'paid', by_name: '測試三', note: '' }     // 金山解鎖回草稿
  ];
  const gs = mergeSalary(net, marks);
  const by = (s) => gs.find((g) => g.store === s);
  const row = (s, e) => by(s).rows.find((r) => r.emp_id === e);
  ok(gs.map((g) => g.store).join() === 'SSLGF,CF,MZTJS,HQ', 'C1 門市順序照後端');
  ok(by('MZTJS').rows.length === 0 && by('HQ').rows.length === 0 && by('MZTJS').marked === 1, 'C2 沒鎖定（草稿、混合）的店不列人（定案 1）；已有標記數照報', by('MZTJS'));
  ok(row('SSLGF', 'GF01') && row('CF', 'GF01') && row('SSLGF', 'GF01').net === 33000 && row('CF', 'GF01').net === 5000, 'C3 同一人兩店各一筆（定案 7）');
  const h1 = row('SSLGF', 'GF01');
  ok(h1.state === 'paid' && h1.changed === true && h1.mark.amount === 32150, 'C4 標記 32,150、重算後 33,000 → 已匯款＋金額已變動（定案 8）', h1);
  ok(row('SSLGF', 'GF04').state === 'paid' && row('SSLGF', 'GF04').changed === false, 'C5 標記金額＝現在實付 → 不標變動');
  const gone = row('SSLGF', 'GF09');
  ok(gone && gone.gone === true && gone.changed === true && gone.state === 'paid', 'C6 標記過、重算後實付 0（不在名單）→ 仍列出、標金額已變動', gone);
  const neg = row('SSLGF', 'GF03');
  ok(neg.state === 'neg' && !markable(neg) && /負數/.test(stateText(neg)), 'C7 實付負數 → 列出、不能標記（定案 6）', neg);
  ok(row('SSLGF', 'GF02').state === 'pending' && markable(row('SSLGF', 'GF02')) && /還沒設定帳戶/.test(stateText(row('SSLGF', 'GF02'))), 'C8 已取消的＝待匯款；沒帳戶照樣可標記（定案 5）');
  ok(row('SSLGF', 'GF02').left === true, 'C9 本月離職照列（定案 6）');
  // 手算：光復 現在名單 33000+18000-850+5000＝55150（4 人，不含已不在名單的 GF09）；待匯款只有 GF02 18000
  ok(by('SSLGF').people === 4 && by('SSLGF').total === 55150 && by('SSLGF').pending === 1 && by('SSLGF').pending_total === 18000 && by('SSLGF').changed === 2, 'C10 光復手算：4 人 55,150；待匯款 1 人 18,000；變動 2 筆', by('SSLGF'));
  const items = markItems(by('SSLGF').rows);
  ok(J(items) === J([{ store: 'SSLGF', emp_id: 'GF02', name: '乙君', amount: 18000 }]), 'C11 送去標記的只有可標的（負數、已匯款、不在名單的都不送）', items);
  ok(markable({ state: 'pending', net: 0 }) === false && markable({ state: 'pending', net: 1.5 }) === false && markable({ state: 'bad', net: null }) === false, 'C12 0、小數、讀不到都不能標');
  const bad = mergeSalary({ stores: [{ store: 'X1', name: 'x', status: 'final' }], rows: [{ store: 'X1', emp_id: 'A', name: 'a', net: null, net_bad: true }] }, []);
  ok(bad[0].rows[0].state === 'bad' && bad[0].total === 0, 'C13 實付讀不到 → bad、不算進合計');
  ok(prevMonth('2026-01-05') === '2025-12' && prevMonth('2026-12-09') === '2026-11', 'C14 預設月份＝上個月（跨年）');
  ok(bankLine(bankA) === '004 臺灣銀行 光復 012•••••5678（戶名 甲君）', 'C15 帳戶一行字用遮好的帳號');

  // 匯出：只有遮中段帳號；就算畫面看過全碼也不進檔案（全碼不在 groups 裡）
  const FULL = '0123456785678';
  const csv = salaryCsv(gs.filter((g) => g.status === 'final'));
  const lines = csv.split('\r\n');
  ok(csv.charCodeAt(0) === 0xfeff && lines[0].indexOf('帳號（遮中段）') !== -1 && lines[0].indexOf('其中獎金') !== -1, 'C16 CSV 有 BOM、帳號欄寫明遮中段、有其中獎金欄');
  ok(lines.length === 1 + 6 && csv.indexOf('012•••••5678') !== -1 && csv.indexOf(FULL) === -1, 'C17 CSV 6 列（光復 5＋央廚 1）、只有遮過的帳號', lines.length);
  ok(/甲君,正職,33000,3000,/.test(csv) && /已匯款（金額已變動）,2026-12-05,32150/.test(csv), 'C18 CSV：實付、其中獎金、標記時金額都在', csv);
  ok(/丙君,計時・本月離職,-850,/.test(csv), 'C19 CSV：負數照列、本月離職標出');
}

// ============================================================
// D. 原始碼守門
// ============================================================
{
  const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"])\/\/.*$/gm, '$1');   // 拿掉註解再掃（註解裡會寫「不寫 apv_pnl」）
  const gsCode = strip(fs.readFileSync(path.join(DIR, 'RemitSalary.gs'), 'utf8'));
  ['apv_pnl', 'APV_SHEET_PNL', 'apvPnl', 'apv_remit_extra', 'APV_SHEET_EXTRA', 'apvExtra', 'UrlFetchApp', 'pnl'].forEach((w) => {
    ok(gsCode.indexOf(w) === -1, `D1 RemitSalary.gs 程式碼沒有「${w}」（不推損益、不碰例行款表、不對外連線）`);
  });
  const sheetsWritten = (gsCode.match(/apv(?:PutRow|AppendObj|RemitEnsure)_\(\s*([A-Z_]+)/g) || []).map((m) => m.replace(/.*\(\s*/, ''));
  ok(sheetsWritten.length > 0 && sheetsWritten.every((n) => n === 'APV_SHEET_SALARY_PAID' || n === 'APV_SHEET_SALARY_PAID_LOG'), 'D2 RemitSalary.gs 只寫 apv_salary_paid 與它的紀錄表', sheetsWritten);
  const front = ['modules/remit/views/salary.js', 'modules/remit/salary-lib.js'].map((f) => strip(fs.readFileSync(path.join(ROOT, f), 'utf8'))).join('\n');
  ok(!/pnl/i.test(front), 'D3 前端薪資分頁沒有任何損益呼叫');
  const calls = [...front.matchAll(/ctx\.api\.call\('(\w+)',\s*'(\w+)'/g)].map((m) => m[1] + '.' + m[2]);
  ok(J(calls.sort()) === J(['payroll.payroll_bank_reveal', 'payroll.payroll_net_list', 'remit.apvSalaryPaidList', 'remit.apvSalaryPaidMark', 'remit.apvSalaryPaidUnmark']), 'D4 前端只呼叫這五支（兩支薪資讀取、三支平台標記）', calls);
  ok(!/acct_no/.test(strip(fs.readFileSync(path.join(ROOT, 'modules/remit/salary-lib.js'), 'utf8'))), 'D5 匯出用的 salary-lib.js 完全不讀 acct_no（全碼進不了 CSV）');
  const code = fs.readFileSync(path.join(DIR, 'Code.gs'), 'utf8');
  ok(/'apvSalaryPaidList', 'apvSalaryPaidMark', 'apvSalaryPaidUnmark'/.test(code) && /apvSalaryPaidMark: 1, apvSalaryPaidUnmark: 1/.test(code) && !/apvSalaryPaidList: 1/.test(code), 'D6 Code.gs：三支都在白名單；寫入兩支上鎖、讀取不上鎖');
  // D7（2026-12-13 改寫）：原本斷言「Approvals.gs 相對 merge-base 一個字沒改」是薪資分頁那個分支當時的自我約束，之後任何合法修改 Approvals.gs（例如差旅餐費）都會誤報；
  // 保留它真正的意圖：薪資已匯款標記（RemitSalary.gs）與一般單據引擎（Approvals.gs）分開，單據引擎裡沒有薪資標記的程式。
  const apvCode = strip(fs.readFileSync(path.join(DIR, 'Approvals.gs'), 'utf8'));
  ok(!/apv_salary_paid|APV_SHEET_SALARY_PAID|apvSalaryPaid/.test(apvCode), 'D7 Approvals.gs 沒有薪資已匯款標記的程式（薪資標記只在 RemitSalary.gs）');
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
