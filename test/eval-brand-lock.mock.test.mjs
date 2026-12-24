// node test/eval-brand-lock.mock.test.mjs —— 績效評核「題目設定」鎖品牌（2026-12-25 Eason：題目由各單位主管設定、只能看自己品牌；人資部、管理部全開）
// 全部品牌管理者＝系統管理者、董事長／執行長／總經理、總部人資部與管理部全員（含兼任）→ 四品牌讀寫全開；
// 其他帶 platform.eval-admin 的人只有自己品牌的題目與 KPI 範本可改，時薪級距、等第表只能看；定稿、匯入只給全部品牌管理者。
// 測試骨架（假試算表、認領流程）照抄 eval-actions.mock.test.mjs。⚠ 全部假資料（dzy 是 public repo）。

'use strict';

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(__dirname, '..', 'apps-script', 'platform');
const SRC = ['Auth.gs', 'Users.gs', 'Staff.gs', 'Perms.gs', 'PermActions.gs', 'ApprovalRoute.gs', 'Approvals.gs', 'EvalCalc.gs', 'Eval.gs', 'Code.gs'].map((f) => [f, fs.readFileSync(path.join(DIR, f), 'utf8')]);

let passed = 0;
let failed = 0;
function ok(cond, label, extra) {
  if (cond) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); }
}

// ── GAS 假物件 ──────────────────────────────────────────────
function makeSheet(rows) {
  const data = (rows || []).map((r) => r.slice());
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

function load(seed) {
  const sheets = {};
  Object.keys(seed).forEach((k) => { sheets[k] = makeSheet(seed[k]); });
  const ss = {
    getSheetByName: (n) => sheets[n] || null,
    insertSheet: (n) => { sheets[n] = makeSheet([]); return sheets[n]; }
  };
  const cache = new Map();
  const props = { HMAC_SECRET: 'fake-hmac-for-eval-actions' };
  const counters = { locks: 0 };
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
      ['u001', 'BOSS', '系統管理者', 'admin', '', salt, HASHER.hashPassword_(ADMIN_PW, salt), 'TRUE', '', ''],
      ['u002', 'acc1', '假會計', 'accountant', '', salt, HASHER.hashPassword_('fake-acc-pw-01', salt), 'TRUE', '', ''],
      ['u003', 'hr1', '系統人資', 'hrsys', '', salt, HASHER.hashPassword_('fake-hr-pw-01', salt), 'TRUE', '', '']
    ],
    roles: [['role', 'name_zh', 'perms'], ['admin', '系統管理者', '*'], ['accountant', '會計', 'audit.read,audit.write'], ['hrsys', '系統人資', 'platform.staff'], ['staff', '員工', '']],
    module_secrets: [['backend_id', 'level', 'secret']],
    login_log: [['at', 'username', 'ip_hash', 'result']]
  };
}
function fresh() {
  const app = load(freshSeed());
  app.sb.setupStaff();
  // 沒載入 StaffClock.gs：兼任欄表頭手動補
  app.sheets.staff.getRange(1, app.sb.STF_EXTRA_DEPTS_COL_NO).setValue('extra_depts');
  return app;
}
const adminTok = (sb) => post(sb, 'login', { username: 'BOSS', password: ADMIN_PW }).data.token;

let seq = 0;
function claim(sb, name, org, pw) {
  post(sb, 'staffImport', { names: [name] }, sb.__admin);
  const lk = post(sb, 'claimLookup', { name });
  seq++;
  const prof = Object.assign({ dept: '', birthday: '1990-01-0' + (1 + (seq % 8)), phone: '09' + String(20000000 + seq), address: '新竹市測試路' + seq + '號' }, org);
  const sub = post(sb, 'claimSubmit', Object.assign({ name, emp_no: lk.data.emp_no, password: pw || 'fake-staff-pw-1' }, prof));
  if (!sub.ok) throw new Error('claimSubmit 失敗 ' + sub.error);
  return lk.data.emp_no;
}
function mk(sb, name, org, pw) {
  const emp = claim(sb, name, org, pw);
  const cf = post(sb, 'staffConfirm', { emp_no: emp }, sb.__admin);
  if (!cf.ok) throw new Error('staffConfirm 失敗 ' + cf.error);
  const lg = post(sb, 'login', { username: emp, password: pw || 'fake-staff-pw-1' });
  if (!lg.ok) throw new Error('登入失敗 ' + lg.error);
  return { emp, token: lg.data.token };
}
const HQ = (dept, title) => ({ brand: 'dzy', unit: 'dzy-hq', dept, title });

// ============================================================
// 場景：每種身分各一位，都用 perm_map 規則拿到 platform.eval-admin（正式環境的設定方式）
// ============================================================
const J = (x) => JSON.stringify(x);
const BRANDS = ['mzt', 'mala', 'yiwu', 'ck'];
const app = load(freshSeed());
const { sb, sheets } = app;
sb.setupStaff();
sheets.staff.getRange(1, sb.STF_EXTRA_DEPTS_COL_NO).setValue('extra_depts');
sb.__admin = adminTok(sb);
const P = {
  mztSm: mk(sb, '墨竹亭店長', { brand: 'mzt', unit: 'mzt-gf', title: 'sm' }),
  ckFm: mk(sb, '央廚廠長', { brand: 'ck', unit: 'ck', title: 'fm' }),
  malaOdir: mk(sb, '小辛辣品牌總監', { brand: 'mala', unit: 'mala-hq', title: 'odir' }),
  yiwuOsv: mk(sb, '一悟區督導', { brand: 'yiwu', unit: 'yiwu-hq', title: 'osv' }),
  hrHm: mk(sb, '人資總監', HQ('hr', 'hm')),
  hrHs: mk(sb, '人資同仁', HQ('hr', 'hs')),
  mgmtHs: mk(sb, '管理部同仁', HQ('mgmt', 'hs')),
  mgmtHm: mk(sb, '管理總監', HQ('mgmt', 'hm')),
  finHmHr: mk(sb, '財務總監兼人資', HQ('fin', 'hm')),
  itHm: mk(sb, '資訊總監', HQ('it', 'hm')),
  ceo: mk(sb, '執行長', HQ('mgmt', 'ceo')),
  gm: mk(sb, '總經理', HQ('mgmt', 'gm')),
  chair: mk(sb, '董事長', HQ('mgmt', 'chair')),
  noAdm: mk(sb, '墨竹亭金山店長', { brand: 'mzt', unit: 'mzt-js', title: 'sm' })
};
// 兼任人資部總監（staff 第 27 欄，格式「部門:職稱」）
{
  const rows = sheets.staff._data;
  const i = rows.findIndex((r) => String(r[0]).toUpperCase() === P.finHmHr.emp);
  if (i < 1) throw new Error('找不到兼任測試人');
  sheets.staff.getRange(i + 1, sb.STF_EXTRA_DEPTS_COL_NO).setValue('hr:hm');
}
post(sb, 'permInit', {}, sb.__admin);
app.props.PERMS_ON = '1';
const ev = (who, action, payload) => post(sb, action, payload || {}, who === 'admin' ? sb.__admin : P[who].token);
ok(ev('admin', 'evSetup').ok, '前置：admin 初始化績效評核');
// 正式環境的做法：在權限設定加規則給各級主管 eval-admin（金山店長 noAdm 不給：店長規則用單位限定不了，所以改用個別例外給光復店長）
{
  const sh = sheets.perm_map;
  const add = (ladder, dept, title) => sh.appendRow(['RT' + sh._data.length, ladder, dept, title, 'platform.eval-admin', 'TRUE', '', 'test']);
  add('store', '', 'fm');
  add('office', '', 'odir');
  add('office', '', 'osv');
  add('hq', '', 'ceo'); add('hq', '', 'gm'); add('hq', '', 'chair');
  add('hq', 'hr', 'hs');
  add('hq', 'mgmt', '*');
  add('hq', 'it', 'hm');
  const ex = sheets.perm_ex;
  if (!ex) throw new Error('perm_ex 分頁不存在');
  ex.appendRow(['EX' + ex._data.length, P.mztSm.emp, 'platform.eval-admin', 'add', '', '測試：光復店長', 'TRUE', '', 'test']);
  app.cache.clear();
}
// 前提檢查：每個人的權限是否真的照預期（eval-admin 有／沒有）
{
  const want = { mztSm: true, ckFm: true, malaOdir: true, yiwuOsv: true, hrHm: true, hrHs: true, mgmtHs: true, mgmtHm: true, finHmHr: true, itHm: true, ceo: true, gm: true, chair: true, noAdm: false };
  Object.keys(want).forEach((k) => {
    const m = post(sb, 'myPerms', {}, P[k].token);
    const has = !!(m.ok && (m.data.items || []).some((x) => x.perm === 'platform.eval-admin'));
    ok(has === want[k], '前提：' + k + (want[k] ? ' 有' : ' 沒有') + ' platform.eval-admin', m.ok ? (m.data.items || []).map((x) => x.perm) : m);
  });
}

sb.evToday_ = () => '2026-12-20';   // 填寫窗外（每季第一個月 1～5 號不能改題目）
const LV = ['五', '四', '三', '二', '一'];
const BANK = (brand) => ({ brand, set: 'pt_att', items: [{ key: 'a1', label: '準時', levels: LV }, { key: 'a2', label: '整潔', levels: LV }] });
const TPL = (brand) => ({ brand, title: 'ft', items: [{ key: 'k1', type: '技能', label: '營業額', weight: 40 }, { key: 'k2', type: '執行力', label: '交辦', weight: 30 }] });
const WAGE = (brand) => ({ brand, rows: [['90 分以上', '300'], ['89 分以下', '法定時薪']] });
const GRADE = (brand) => ({ brand, rows: [{ grade: 'A', min: 90, base: 1.2 }, { grade: 'B', min: 0, base: 1 }] });
const WRITES = [['evBankSave', BANK], ['evTplSave', TPL], ['evWageSave', WAGE], ['evGradeSave', GRADE]];
const isForbidden = (r) => r && r.ok === false && r.error === 'forbidden' && typeof r.message === 'string' && r.message.length > 0;

function expectAll(who, label) {
  BRANDS.forEach((b) => {
    const g = ev(who, 'evBankGet', { brand: b });
    ok(g.ok && g.data.brand === b && g.data.access && g.data.access.all === true && J(g.data.access.brands) === J(BRANDS), label + '：讀 ' + b + ' 成功、可用四品牌', g.ok ? g.data.access : g);
    WRITES.forEach(([a, mkp]) => { const r = ev(who, a, mkp(b)); ok(r.ok, label + '：' + a + ' ' + b + ' 成功', r); });
  });
}
function expectOwn(who, own, label) {
  const g = ev(who, 'evBankGet', { brand: own });
  ok(g.ok && g.data.brand === own && J(g.data.access.brands) === J([own]) && g.data.access.bank && g.data.access.tpl && !g.data.access.wage && !g.data.access.grade && !g.data.access.manage,
    label + '：讀自己品牌 ' + own + ' 成功，只能改題目與範本', g.ok ? g.data.access : g);
  ok(g.ok && Array.isArray(g.data.wage) && g.data.wage.length > 0 && Array.isArray(g.data.grade) && g.data.grade.length > 0, label + '：自己品牌的時薪級距、等第表看得到', g.ok ? { w: g.data.wage.length, g: g.data.grade.length } : g);
  ok(ev(who, 'evBankSave', BANK(own)).ok, label + '：存自己品牌題目成功');
  ok(ev(who, 'evTplSave', TPL(own)).ok, label + '：存自己品牌 KPI 範本成功');
  const w = ev(who, 'evWageSave', WAGE(own));
  ok(isForbidden(w) && /時薪級距/.test(w.message), label + '：存自己品牌時薪級距被擋', w);
  const gr = ev(who, 'evGradeSave', GRADE(own));
  ok(isForbidden(gr) && /等第/.test(gr.message), label + '：存自己品牌等第表被擋', gr);
  BRANDS.filter((b) => b !== own).forEach((b) => {
    const r = ev(who, 'evBankGet', { brand: b });
    ok(isForbidden(r) && /自己品牌/.test(r.message), label + '：讀 ' + b + ' 被擋', r);
    WRITES.forEach(([a, mkp]) => ok(isForbidden(ev(who, a, mkp(b))), label + '：' + a + ' ' + b + ' 被擋'));
  });
  // 新版設定頁帶 auto：要別的品牌 → 改回自己品牌（不是別品牌資料）
  const au = ev(who, 'evBankGet', { brand: BRANDS.find((b) => b !== own), auto: true });
  ok(au.ok && au.data.brand === own, label + '：auto 讀別品牌 → 改回自己品牌 ' + own, au.ok ? au.data.brand : au);
}
function expectNone(who, label) {
  const g = ev(who, 'evBankGet', { brand: 'mzt' });
  ok(isForbidden(g) && g.reason === 'no_brand' && /沒有可設定的題目/.test(g.message), label + '：讀設定回「沒有可設定的題目」', g);
  const au = ev(who, 'evBankGet', { brand: 'mala', auto: true });
  ok(isForbidden(au) && au.reason === 'no_brand', label + '：auto 也一樣回沒有可設定的題目', au);
  BRANDS.forEach((b) => {
    ok(isForbidden(ev(who, 'evBankGet', { brand: b })), label + '：讀 ' + b + ' 被擋');
    WRITES.forEach(([a, mkp]) => ok(isForbidden(ev(who, a, mkp(b))), label + '：' + a + ' ' + b + ' 被擋'));
  });
}
function expectManage(who, allowed, label) {
  const f = ev(who, 'evFinalize', { unit: 'mzt-gf', quarter: '2026-Q3' });
  const u = ev(who, 'evUnfinalize', { unit: 'mzt-gf', quarter: '2026-Q3' });
  const pv = ev(who, 'evImportPreview', { unit: '', names: ['沒這個人'] });
  const cm = ev(who, 'evImportCommit', { rows: [{ quarter: '2026-Q2', emp: P.noAdm.emp, kind: 'pt', result: { attitude: 30, performance: 50, total: 80 } }] });
  if (allowed) ok(f.ok && u.ok && pv.ok && cm.ok, label + '：定稿、解除定稿、匯入比對、匯入都可以', [f, u, pv, cm].map((x) => x.ok || x.error));
  else ok([f, u, pv, cm].every((x) => isForbidden(x)), label + '：定稿、解除定稿、匯入比對、匯入都被擋', [f, u, pv, cm].map((x) => x.error));
  const res = ev(who, 'evUnitResults', { unit: 'mzt-gf', quarter: '2026-Q3' });
  if (res.ok) ok(res.data.canFinalize === allowed, label + '：單位結果的定稿按鈕' + (allowed ? '有' : '沒有'), res.data.canFinalize);
}

// ── 全部品牌管理者 ──
expectAll('admin', '系統管理者');
expectAll('hrHm', '人資總監');
expectAll('hrHs', '人資部同仁');
expectAll('mgmtHs', '管理部同仁');
expectAll('mgmtHm', '管理總監');
expectAll('finHmHr', '兼任人資部的財務總監');
expectAll('ceo', '執行長');
expectAll('gm', '總經理');
expectAll('chair', '董事長');
// ── 自己品牌 ──
expectOwn('mztSm', 'mzt', '墨竹亭店長');
expectOwn('ckFm', 'ck', '央廚廠長');
expectOwn('malaOdir', 'mala', '小辛辣品牌總監');
expectOwn('yiwuOsv', 'yiwu', '一悟區督導');
// ── 沒有題庫品牌 ──
expectNone('itHm', '資訊總監（總部 dzy）');
// ── 定稿、匯入 ──
['admin', 'hrHm', 'hrHs', 'mgmtHs', 'finHmHr', 'ceo'].forEach((k) => expectManage(k, true, k));
['mztSm', 'ckFm', 'malaOdir', 'itHm'].forEach((k) => expectManage(k, false, k));
// ── 沒有 eval-admin：跟以前一樣全部擋 ──
{
  const msg = '沒有 eval-admin 的店長';
  ok(isForbidden(ev('noAdm', 'evBankGet', { brand: 'mzt' })), msg + '：讀被擋');
  WRITES.forEach(([a, mkp]) => ok(isForbidden(ev('noAdm', a, mkp('mzt'))), msg + '：' + a + ' 被擋'));
  ok(isForbidden(ev('noAdm', 'evFinalize', { unit: 'mzt-js', quarter: '2026-Q3' })), msg + '：定稿被擋');
}
// ── 兼任身分拿掉 → 變回財務總監（dzy）沒有可設定的題目 ──
{
  const rows = sheets.staff._data;
  const i = rows.findIndex((r) => String(r[0]).toUpperCase() === P.finHmHr.emp);
  sheets.staff.getRange(i + 1, sb.STF_EXTRA_DEPTS_COL_NO).setValue('');
  sheets.perm_map.appendRow(['RTfin', 'hq', 'fin', 'hm', 'platform.eval-admin', 'TRUE', '', 'test']);
  app.cache.clear();
  const g = ev('finHmHr', 'evBankGet', { brand: 'mzt' });
  ok(isForbidden(g) && g.reason === 'no_brand', '拿掉兼任人資部後：財務總監回沒有可設定的題目', g);
  ok(isForbidden(ev('finHmHr', 'evWageSave', WAGE('mzt'))), '拿掉兼任人資部後：改時薪被擋');
}
// ── 填寫期間限制照舊（自己品牌也一樣擋） ──
{
  sb.evToday_ = () => '2027-01-03';
  const r = ev('mztSm', 'evBankSave', BANK('mzt'));
  ok(r.ok === false && r.error === 'window_closed', '填寫期間：店長改自己品牌題目仍被填寫窗擋', r);
  const r2 = ev('hrHm', 'evBankSave', BANK('mala'));
  ok(r2.ok === false && r2.error === 'window_closed', '填寫期間：人資總監改題目仍被填寫窗擋', r2);
  sb.evToday_ = () => '2026-12-20';
}
// ── 寫入真的只動到該品牌（店長存 mzt 不會碰到 mala 的題庫） ──
{
  ok(ev('hrHm', 'evBankSave', { brand: 'mala', set: 'pt_att', items: [{ key: 'm1', label: '小辛辣題', levels: LV }] }).ok, '前置：人資總監把 mala 計時態度改成 1 題');
  ok(ev('mztSm', 'evBankSave', BANK('mzt')).ok, '店長再存一次 mzt');
  const m = ev('hrHm', 'evBankGet', { brand: 'mala' });
  ok(m.ok && m.data.bank.pt_att.length === 1 && m.data.bank.pt_att[0].key === 'm1', 'mala 題庫沒被店長動到', m.ok ? m.data.bank.pt_att : m);
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
