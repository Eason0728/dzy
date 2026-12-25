// node test/eval-unit-bank-s1.mock.test.mjs —— 績效評核「各單位一套題目」第一階段：讀取改成先找單位、再找品牌（只開讀取，不開寫入）
// 1. 改動前後對照：同一批人、同一批請求，分別丟給改動前的 Eval.gs（test/fixtures/Eval.before-unit-bank.gs.txt＝origin/main 3a12190 原檔）
//    與新版 Eval.gs，題庫只有品牌列時所有回應與 ev_ 分頁內容逐欄相同（新版只多了新人清單每筆的 bankKey）。
// 2. 回退：單位那一套直接種進分頁（這階段沒有寫入口）→ 三個題組各自回退、KPI 範本每個職稱各自回退、別單位別品牌不受影響。
// 3. 歸屬字串邊界、設定頁寫入仍擋含 @ 的歸屬、退回演練（資料表有單位列時換回改動前的程式）。
// 測試骨架（假試算表、認領流程）照抄 eval-brand-lock.mock.test.mjs。⚠ 全部假資料（dzy 是 public repo）。

'use strict';

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(__dirname, '..', 'apps-script', 'platform');
const GS = ['Auth.gs', 'Users.gs', 'Staff.gs', 'Perms.gs', 'PermActions.gs', 'ApprovalRoute.gs', 'Approvals.gs', 'EvalCalc.gs', 'Eval.gs', 'Code.gs'];
const NEW_EVAL = fs.readFileSync(path.join(DIR, 'Eval.gs'), 'utf8');
const OLD_EVAL = fs.readFileSync(path.join(__dirname, 'fixtures', 'Eval.before-unit-bank.gs.txt'), 'utf8');
const OTHER = Object.fromEntries(GS.filter((f) => f !== 'Eval.gs').map((f) => [f, fs.readFileSync(path.join(DIR, f), 'utf8')]));
const srcList = (evalSrc) => GS.map((f) => [f, f === 'Eval.gs' ? evalSrc : OTHER[f]]);

let passed = 0;
let failed = 0;
function ok(cond, label, extra) {
  if (cond) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); }
}
const J = (x) => JSON.stringify(x);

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

function load(seed, evalSrc) {
  const sheets = {};
  Object.keys(seed).forEach((k) => { sheets[k] = makeSheet(seed[k]); });
  const ss = {
    getSheetByName: (n) => sheets[n] || null,
    insertSheet: (n) => { sheets[n] = makeSheet([]); return sheets[n]; }
  };
  const cache = new Map();
  const props = { HMAC_SECRET: 'fake-hmac-for-eval-unit-bank' };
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
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) }
  };
  vm.createContext(sandbox);
  srcList(evalSrc).forEach(([f, code]) => vm.runInContext(code, sandbox, { filename: f }));
  // 兩邊都用固定的「現在」，存進分頁的時間才能逐欄比
  sandbox.evNowText_ = () => '2027-01-01T00:00:00.000Z';
  return { sb: sandbox, sheets, cache, props };
}
function post(sb, action, payload, token) {
  return JSON.parse(sb.doPost({ postData: { contents: JSON.stringify({ action, token: token || '', payload: payload || {} }) } }).getContent());
}

const ADMIN_PW = 'fake-admin-pw-01';
const STAFF_PW = 'fake-staff-pw-1';
const HASHER = load({ users: [[]], roles: [[]], module_secrets: [[]], login_log: [[]] }, NEW_EVAL).sb;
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
const HQ = (dept, title) => ({ brand: 'dzy', unit: 'dzy-hq', dept, title });
const U = (brand, unit, title) => ({ brand, unit, title });

// ── 場景：每個人的單位／職稱（兩個版本用同一份，順序固定 → 工號、使用者代碼兩邊一致）──
const PEOPLE = [
  ['hrHm', '人資主管', HQ('hr', 'hm')],
  ['ceo', '執行長', HQ('mgmt', 'ceo')],
  ['sm', '光復店長', U('mala', 'mala-gf', 'sm')],
  ['pt1', '計時甲', U('mala', 'mala-gf', 'pt')],
  ['pt2', '計時乙', U('mala', 'mala-gf', 'pt')],
  ['pt3', '計時丙', U('mala', 'mala-gf', 'pt')],
  ['ft1', '正職丁', U('mala', 'mala-gf', 'ft')],
  ['osv', '小辛辣督導', U('mala', 'mala-hq', 'osv')],
  ['msm', '墨竹亭光復店長', U('mzt', 'mzt-gf', 'sm')],
  ['mpt', '墨竹亭光復計時', U('mzt', 'mzt-gf', 'pt')],
  ['mft', '墨竹亭光復正職', U('mzt', 'mzt-gf', 'ft')],
  ['jsm', '墨竹亭金山店長', U('mzt', 'mzt-js', 'sm')],
  ['jpt', '墨竹亭金山計時', U('mzt', 'mzt-js', 'pt')],
  ['jft', '墨竹亭金山正職', U('mzt', 'mzt-js', 'ft')],
  ['ypt', '一悟金山計時', U('yiwu', 'yiwu-js', 'pt')],
  ['wpt', '一悟文興計時', U('yiwu', 'yiwu-wx', 'pt')],
  ['cpt', '央廚計時', U('ck', 'ck', 'pt')],
  ['cft', '央廚正職', U('ck', 'ck', 'ft')],
  ['it', '資訊同仁', HQ('it', 'hs')]
];
let seq = 0;
function mk(sb, name, org) {
  post(sb, 'staffImport', { names: [name] }, sb.__admin);
  const lk = post(sb, 'claimLookup', { name });
  seq++;
  const prof = Object.assign({ dept: '', birthday: '1990-01-0' + (1 + (seq % 8)), phone: '09' + String(20000000 + seq), address: '新竹市測試路' + seq + '號' }, org);
  const sub = post(sb, 'claimSubmit', Object.assign({ name, emp_no: lk.data.emp_no, password: STAFF_PW }, prof));
  if (!sub.ok) throw new Error('claimSubmit 失敗 ' + sub.error);
  const emp = lk.data.emp_no;
  const cf = post(sb, 'staffConfirm', { emp_no: emp }, sb.__admin);
  if (!cf.ok) throw new Error('staffConfirm 失敗 ' + cf.error);
  return emp;
}
function loginAll(app, emps) {
  app.P = {};
  PEOPLE.forEach(([k]) => {
    const lg = post(app.sb, 'login', { username: emps[k], password: STAFF_PW });
    if (!lg.ok) throw new Error('登入失敗 ' + k + ' ' + lg.error);
    app.P[k] = { emp: emps[k], token: lg.data.token };
  });
}
/** 全新一份假資料；evalSrc 決定載入哪一版 Eval.gs。回 {sb, sheets, P, emps} */
function build(evalSrc) {
  const app = load(freshSeed(), evalSrc);
  const { sb } = app;
  sb.setupStaff();
  app.sheets.staff.getRange(1, sb.STF_EXTRA_DEPTS_COL_NO).setValue('extra_depts');
  sb.__admin = post(sb, 'login', { username: 'BOSS', password: ADMIN_PW }).data.token;
  const emps = {};
  PEOPLE.forEach(([k, name, org]) => { emps[k] = mk(sb, name, org); });
  post(sb, 'permInit', {}, sb.__admin);
  app.props.PERMS_ON = '1';
  if (!post(sb, 'evSetup', {}, sb.__admin).ok) throw new Error('evSetup 失敗');
  app.cache.clear();
  loginAll(app, emps);
  app.emps = emps;
  return app;
}
/** 把整份資料表原樣搬進另一版程式（＝試算表不動、換部署程式），重新登入 */
function reload(app, evalSrc) {
  const seed = {};
  Object.keys(app.sheets).forEach((k) => { seed[k] = app.sheets[k]._rows(); });
  const next = load(seed, evalSrc);
  next.props.PERMS_ON = '1';
  next.sb.__admin = post(next.sb, 'login', { username: 'BOSS', password: ADMIN_PW }).data.token;
  loginAll(next, app.emps);
  next.emps = app.emps;
  return next;
}
const ev = (app, who, action, payload) => post(app.sb, action, payload || {}, who === 'admin' ? app.sb.__admin : app.P[who].token);
const setToday = (app, d) => { app.sb.evToday_ = () => d; };
const LV = ['五', '四', '三', '二', '一'];
const mkItems = (prefix, n) => Array.from({ length: n }, (_, i) => ({ key: prefix + (i + 1), label: prefix + '題' + (i + 1), levels: LV }));
const stars = (n, v) => Array.from({ length: n }, () => v === undefined ? 4 : v);
const kpiItems = (n, w, prefix) => Array.from({ length: n }, (_, i) => ({ key: (prefix || 'k') + (i + 1), type: i % 2 ? '執行力' : '技能', label: (prefix || 'k') + '項' + (i + 1), target: '目標' + (i + 1), a: 'A', b: 'B', c: 'C', d: 'D', weight: w }));
const dump = (app, names) => Object.fromEntries(names.map((n) => [n, app.sheets[n]._rows()]));
const EV_SHEETS = ['ev_bank', 'ev_kpi_tpl', 'ev_kpi_assign', 'ev_wage', 'ev_grade', 'ev_peer', 'ev_self', 'ev_msg', 'ev_sup', 'ev_newbie', 'ev_final', 'ev_hist'];

/** 品牌那一套（跟正式 mala 同形：計時態度 6、計時表現 14、正職態度 5；KPI ft／sm 各 10 項合計 70）＋墨竹亭全套小題庫＋一悟、央廚完全沒題目 */
function seedBrandData(app) {
  const out = [];
  const push = (label, r) => out.push([label, r]);
  setToday(app, '2026-12-20');
  push('seed mala pt_att', ev(app, 'hrHm', 'evBankSave', { brand: 'mala', set: 'pt_att', items: mkItems('a', 6) }));
  push('seed mala pt_perf', ev(app, 'hrHm', 'evBankSave', { brand: 'mala', set: 'pt_perf', items: mkItems('p', 14) }));
  push('seed mala ft_att', ev(app, 'hrHm', 'evBankSave', { brand: 'mala', set: 'ft_att', items: mkItems('f', 5) }));
  push('seed mala tpl ft', ev(app, 'hrHm', 'evTplSave', { brand: 'mala', title: 'ft', items: kpiItems(10, 7, 'k') }));
  push('seed mala tpl sm', ev(app, 'hrHm', 'evTplSave', { brand: 'mala', title: 'sm', items: kpiItems(10, 7, 's') }));
  push('seed mzt pt_att', ev(app, 'hrHm', 'evBankSave', { brand: 'mzt', set: 'pt_att', items: mkItems('ma', 3) }));
  push('seed mzt pt_perf', ev(app, 'hrHm', 'evBankSave', { brand: 'mzt', set: 'pt_perf', items: mkItems('mp', 3) }));
  push('seed mzt ft_att', ev(app, 'hrHm', 'evBankSave', { brand: 'mzt', set: 'ft_att', items: mkItems('mf', 3) }));
  push('seed mzt tpl ft', ev(app, 'hrHm', 'evTplSave', { brand: 'mzt', title: 'ft', items: [{ key: 'z1', type: '技能', label: '營業額', weight: 40 }, { key: 'z2', type: '執行力', label: '交辦', weight: 30 }] }));
  // 個別對應：光復正職丁改用 sm 範本（ev_kpi_assign）
  app.sheets.ev_kpi_assign.appendRow([app.emps.ft1, 'mala', 'sm', '', 'test']);
  return out;
}

// ============================================================
// 1. 改動前後對照（回歸，最重要）
// ============================================================
/** 一長串固定順序的請求；兩個版本各跑一次，逐筆回傳 [標籤, 回應]。不可調整順序。 */
function script(app) {
  const out = seedBrandData(app);
  const push = (label, r) => out.push([label, r]);
  const E = app.emps;
  const keys = PEOPLE.map((x) => x[0]);
  const hireCol = app.sb.STF_COL_COUNT;
  const setHire = (emp, d) => { const row = app.sheets.staff._data.find((r) => r[app.sb.STF_COL.emp_no] === emp); while (row.length <= hireCol) row.push(''); row[hireCol] = d; };

  // 設定頁讀取（四個品牌，含 auto）
  setToday(app, '2026-12-21');
  ['mzt', 'mala', 'yiwu', 'ck'].forEach((b) => push('evBankGet ' + b, ev(app, 'hrHm', 'evBankGet', { brand: b })));
  push('evBankGet auto', ev(app, 'hrHm', 'evBankGet', { brand: 'zzz', auto: true }));
  push('evBankGet sm', ev(app, 'sm', 'evBankGet', { brand: 'mala' }));

  // 填寫期：評核頁題目
  setToday(app, '2027-01-03');
  keys.forEach((k) => push('evMe ' + k, ev(app, k, 'evMe')));

  // 互評：壞的、對的
  push('peer 題數不符', ev(app, 'pt1', 'evPeerSubmit', { ratings: [{ ratee: E.pt2, att: stars(5), perf: stars(14) }] }));
  push('peer 計時乙沒評完表現', ev(app, 'pt1', 'evPeerSubmit', { ratings: [{ ratee: E.pt2, att: stars(6), perf: stars(13) }] }));
  push('peer 別店', ev(app, 'pt1', 'evPeerSubmit', { ratings: [{ ratee: E.mpt, att: stars(6), perf: stars(14) }] }));
  push('peer pt1', ev(app, 'pt1', 'evPeerSubmit', { ratings: [{ ratee: E.pt2, att: stars(6, 5), perf: stars(14, 3) }, { ratee: E.ft1, att: stars(5, 4) }, { ratee: E.sm, att: stars(5, 5) }] }));
  push('peer pt1 重複', ev(app, 'pt1', 'evPeerSubmit', { ratings: [{ ratee: E.pt2, att: stars(6), perf: stars(14) }] }));
  push('peer sm', ev(app, 'sm', 'evPeerSubmit', { ratings: [{ ratee: E.pt1, att: stars(6, 3), perf: stars(14, 4) }, { ratee: E.pt2, att: stars(6, 2), perf: stars(14, 5) }, { ratee: E.ft1, att: stars(5, 3) }] }));
  push('peer pt2', ev(app, 'pt2', 'evPeerSubmit', { ratings: [{ ratee: E.pt1, att: stars(6, 4), perf: stars(14, 4) }, { ratee: E.ft1, att: stars(5, 5) }] }));
  push('peer ft1', ev(app, 'ft1', 'evPeerSubmit', { ratings: [{ ratee: E.pt1, att: stars(6, 5), perf: stars(14, 5) }, { ratee: E.pt2, att: stars(6, 4), perf: stars(14, 2) }] }));
  push('peer mpt', ev(app, 'mpt', 'evPeerSubmit', { ratings: [{ ratee: E.msm, att: stars(3, 5), perf: stars(3, 4) }, { ratee: E.mft, att: stars(3, 3) }] }));
  push('peer msm', ev(app, 'msm', 'evPeerSubmit', { ratings: [{ ratee: E.mpt, att: stars(3, 4), perf: stars(3, 4) }, { ratee: E.mft, att: stars(3, 4) }] }));
  push('peer jpt', ev(app, 'jpt', 'evPeerSubmit', { ratings: [{ ratee: E.jft, att: stars(3, 5) }] }));
  push('peer ypt（一悟沒題目）', ev(app, 'ypt', 'evPeerSubmit', { ratings: [{ ratee: E.wpt, att: stars(2), perf: stars(2) }] }));
  push('peer cpt（央廚沒題目）', ev(app, 'cpt', 'evPeerSubmit', { ratings: [{ ratee: E.cft, att: stars(2) }] }));
  // 自評
  push('self pt2 題數不符', ev(app, 'pt2', 'evSelfSubmit', { att: stars(6), perf: stars(3) }));
  push('self pt2', ev(app, 'pt2', 'evSelfSubmit', { att: stars(6, 3), perf: stars(14, 2), note: '下季更快', company: '多一台冰箱', peers: [{ to: E.pt1, msg: '謝謝', anon: true }] }));
  push('self ft1', ev(app, 'ft1', 'evSelfSubmit', { att: stars(5, 4) }));
  push('self mpt', ev(app, 'mpt', 'evSelfSubmit', { att: stars(3, 3), perf: stars(3, 3) }));
  push('self ypt（一悟沒題目）', ev(app, 'ypt', 'evSelfSubmit', { att: [], perf: [] }));
  push('self cft（央廚沒題目）', ev(app, 'cft', 'evSelfSubmit', { att: [] }));

  // 新人考核（admin 看得到四品牌，banks 多個鍵）
  setHire(E.pt1, '2026-12-01'); setHire(E.pt3, '2026-12-02'); setHire(E.mpt, '2026-12-03');
  setHire(E.ypt, '2026-12-04'); setHire(E.cpt, '2026-12-05'); setHire(E.jpt, '2026-12-20'); setHire(E.ft1, '2025-01-01');
  setToday(app, '2027-01-05');
  push('newbie list admin', ev(app, 'admin', 'evNewbieList'));
  push('newbie list sm', ev(app, 'sm', 'evNewbieList'));
  push('newbie list osv', ev(app, 'osv', 'evNewbieList'));
  push('newbie list msm', ev(app, 'msm', 'evNewbieList'));
  push('newbie list pt1（沒權限）', ev(app, 'pt1', 'evNewbieList'));
  push('newbie submit 題數不符', ev(app, 'sm', 'evNewbieSubmit', { emp: E.pt1, att: stars(5), perf: stars(14) }));
  push('newbie submit pt1', ev(app, 'sm', 'evNewbieSubmit', { emp: E.pt1, att: stars(6, 5), perf: stars(14, 3) }));
  push('newbie submit pt1 重複', ev(app, 'sm', 'evNewbieSubmit', { emp: E.pt1, att: stars(6), perf: stars(14) }));
  push('newbie submit mpt', ev(app, 'admin', 'evNewbieSubmit', { emp: E.mpt, att: stars(3, 4), perf: stars(3, 4) }));
  push('newbie submit ypt', ev(app, 'admin', 'evNewbieSubmit', { emp: E.ypt, att: [], perf: [] }));
  push('newbie list admin 之後', ev(app, 'admin', 'evNewbieList'));

  // 主管打分：KPI（含個別指定範本）、加減分、回饋；pt3 只有主管回饋（沒有互評自評 → 題目文字取目前題庫）
  setToday(app, '2027-01-06');
  push('sup ft1 kpi（assign sm）', ev(app, 'sm', 'evSupSave', { emp: E.ft1, quarter: '2026-Q4', kpi: { s1: { sel: 'B', actual: '120' }, s2: { sel: 'A' }, s3: { sel: 'C' }, k1: { sel: 'D' } }, adj_att: 2, adj_reason: '支援', feedback: '好' }));
  push('sup ft1 指定 ft 範本', ev(app, 'sm', 'evSupSave', { emp: E.ft1, quarter: '2026-Q4', tpl_title: 'ft', kpi: { k1: { sel: 'A' }, k2: { sel: 'B' } } }));
  push('sup sm（店長由督導打）', ev(app, 'osv', 'evSupSave', { emp: E.sm, quarter: '2026-Q4', kpi: { s1: { sel: 'A' }, s2: { sel: 'A' } }, feedback: '辛苦' }));
  push('sup pt3 只有回饋', ev(app, 'sm', 'evSupSave', { emp: E.pt3, quarter: '2026-Q4', feedback: '只有回饋', adj_perf: 3 }));
  push('sup mft', ev(app, 'msm', 'evSupSave', { emp: E.mft, quarter: '2026-Q4', kpi: { z1: { sel: 'B' }, z2: { sel: '完成' } } }));
  push('sup jft（金山）', ev(app, 'jsm', 'evSupSave', { emp: E.jft, quarter: '2026-Q4', kpi: { z1: { sel: 'A' } } }));
  push('sup cft（央廚沒範本）', ev(app, 'admin', 'evSupSave', { emp: E.cft, quarter: '2026-Q4', feedback: '央廚' }));

  // 公布後：我的成績、單位結果、個人明細
  setToday(app, '2027-01-12');
  keys.forEach((k) => push('evMyScores ' + k, ev(app, k, 'evMyScores')));
  ['mala-gf', 'mzt-gf', 'mzt-js', 'yiwu-js', 'yiwu-wx', 'ck'].forEach((u) => {
    ['2026-Q4', '2026-Q3'].forEach((q) => push('evUnitResults hrHm ' + u + ' ' + q, ev(app, 'hrHm', 'evUnitResults', { unit: u, quarter: q })));
  });
  push('evUnitResults 預設', ev(app, 'hrHm', 'evUnitResults'));
  push('evUnitResults sm', ev(app, 'sm', 'evUnitResults', { quarter: '2026-Q4' }));
  push('evUnitResults osv', ev(app, 'osv', 'evUnitResults', { unit: 'mala-gf', quarter: '2026-Q4' }));
  push('evUnitResults ceo', ev(app, 'ceo', 'evUnitResults', { unit: 'mzt-gf' }));
  keys.forEach((k) => {
    ['hrHm', 'admin'].forEach((viewer) => push('evPersonDetail ' + viewer + ' → ' + k, ev(app, viewer, 'evPersonDetail', { emp: E[k], quarter: '2026-Q4' })));
  });
  push('evPersonDetail sm → ft1 Q3', ev(app, 'sm', 'evPersonDetail', { emp: E.ft1, quarter: '2026-Q3' }));
  push('evPersonDetail msm → ft1（別品牌）', ev(app, 'msm', 'evPersonDetail', { emp: E.ft1 }));

  // 定稿（凍結結果）、再看一次、解除
  push('finalize mala-gf', ev(app, 'hrHm', 'evFinalize', { unit: 'mala-gf', quarter: '2026-Q4' }));
  push('finalize mzt-gf', ev(app, 'hrHm', 'evFinalize', { unit: 'mzt-gf', quarter: '2026-Q4' }));
  push('evUnitResults 定稿後', ev(app, 'hrHm', 'evUnitResults', { unit: 'mala-gf', quarter: '2026-Q4' }));
  ['pt1', 'pt2', 'ft1', 'mpt', 'mft'].forEach((k) => push('evMyScores 定稿後 ' + k, ev(app, k, 'evMyScores')));
  push('unfinalize mala-gf', ev(app, 'hrHm', 'evUnfinalize', { unit: 'mala-gf', quarter: '2026-Q4' }));
  push('evPersonDetail 解除後 ft1', ev(app, 'hrHm', 'evPersonDetail', { emp: E.ft1, quarter: '2026-Q4' }));
  // 匯入舊成績
  push('import commit', ev(app, 'hrHm', 'evImportCommit', { rows: [{ quarter: '2026-Q3', emp: E.pt1, kind: 'pt', result: { attitude: 25, performance: 60, total: 85 } }] }));
  push('evMyScores 匯入後 pt1', ev(app, 'pt1', 'evMyScores'));
  // 設定頁讀取（資料都有了之後再讀一次）
  ['mzt', 'mala', 'yiwu', 'ck'].forEach((b) => push('evBankGet 之後 ' + b, ev(app, 'hrHm', 'evBankGet', { brand: b })));
  return out;
}

console.log('── 1. 改動前後對照 ──');
const oldApp = build(OLD_EVAL);
const newApp = build(NEW_EVAL);
ok(J(oldApp.emps) === J(newApp.emps), '前置：兩個版本的假人員工號一致', [oldApp.emps, newApp.emps]);
const outOld = script(oldApp);
const outNew = script(newApp);
ok(outOld.length === outNew.length && outOld.length > 150, '請求筆數一致且夠多：' + outOld.length + ' 筆', [outOld.length, outNew.length]);
{
  let same = 0; const diff = [];
  let bankKeyOk = 0, listItems = 0;
  outOld.forEach(([label, a], i) => {
    const [label2, rawB] = outNew[i];
    if (label !== label2) { diff.push(['順序不同', label, label2]); return; }
    // 新版唯一允許的差異：新人清單每筆多一個 bankKey（沒有單位列時＝品牌代碼）
    const b = JSON.parse(J(rawB));
    if (b && b.ok && b.data && Array.isArray(b.data.list) && b.data.banks) {
      b.data.list.forEach((x) => { listItems++; if (x.bankKey === x.brand) bankKeyOk++; delete x.bankKey; });
    }
    if (J(a) === J(b)) same++; else diff.push([label, J(a).slice(0, 200), J(b).slice(0, 200)]);
  });
  ok(diff.length === 0, '回應逐欄相同：' + same + '／' + outOld.length + ' 筆相同、' + diff.length + ' 筆不同', diff.slice(0, 3));
  ok(listItems > 0 && bankKeyOk === listItems, '沒有單位列時新人清單的 bankKey 全部＝品牌代碼（' + bankKeyOk + '／' + listItems + '）');
  console.log('INFO: 對照 ' + outOld.length + ' 筆請求、' + same + ' 筆相同、' + diff.length + ' 筆不同（含新人清單 bankKey 剝除後比）');
  const dOld = dump(oldApp, EV_SHEETS), dNew = dump(newApp, EV_SHEETS);
  EV_SHEETS.forEach((n) => ok(J(dOld[n]) === J(dNew[n]), 'ev 分頁逐格相同：' + n + '（' + dOld[n].length + ' 列）', n));
  // 對照要有「實質內容」：確認請求不是都在回錯誤
  const okCount = outNew.filter(([, r]) => r && r.ok).length;
  ok(okCount > 100, '對照的請求大多是成功回應（' + okCount + ' 筆 ok），不是全在比錯誤訊息');
  const peerRows = newApp.sheets.ev_peer._rows().length - 1, selfRows = newApp.sheets.ev_self._rows().length - 1, nbRows = newApp.sheets.ev_newbie._rows().length - 1;
  ok(peerRows >= 10 && selfRows >= 3 && nbRows >= 2, '送出時存的題目快照有比到：互評 ' + peerRows + ' 列、自評 ' + selfRows + ' 列、新人考核 ' + nbRows + ' 列');
  ok(/a題1/.test(newApp.sheets.ev_peer._rows()[1][6]) && /a題1/.test(newApp.sheets.ev_self._rows()[1][5]) && /a題1/.test(newApp.sheets.ev_newbie._rows()[1][6]), '互評、自評、新人考核的快照內都有題目文字（a題1）');
}

// ============================================================
// 2. 回退：單位那一套（直接種進分頁，這階段沒有寫入口）
// ============================================================
console.log('── 2. 回退 ──');
const bankRow = (owner, set, i, label, active) => [owner, set, i + 1, set.replace('_', '') + (i + 1), label, J(LV), active === undefined ? 'TRUE' : active, '', 'test'];
const addBank = (app, owner, set, labels, active) => labels.forEach((l, i) => app.sheets.ev_bank.appendRow(bankRow(owner, set, i, l, active)));
const tplRow = (owner, title, i, key, w) => [owner, title, i + 1, key, '技能', owner + '/' + title + '/' + key, '', 'A', 'B', 'C', 'D', w];
const addTpl = (app, owner, title, keys, w) => keys.forEach((k, i) => app.sheets.ev_kpi_tpl.appendRow(tplRow(owner, title, i, k, w)));
const delRows = (app, sheet, pred) => { const d = app.sheets[sheet]._data; for (let i = d.length - 1; i >= 1; i--) if (pred(d[i])) d.splice(i, 1); };
const me = (app, who) => ev(app, who, 'evMe').data;
const labelsOf = (arr) => arr.map((x) => x.label);

{
  const app = build(NEW_EVAL);
  const E = app.emps;
  seedBrandData(app);
  setToday(app, '2027-01-03');
  const brandAtt = mkItems('a', 6).map((x) => x.label), brandPerf = mkItems('p', 14).map((x) => x.label), brandFt = mkItems('f', 5).map((x) => x.label);
  const unitAtt = ['單位態度一', '單位態度二', '單位態度三', '單位態度四'];

  // A：沒有單位列＝品牌那一套（現況）
  let m = me(app, 'pt1');
  ok(labelsOf(m.bank.pt_att).length === 6 && labelsOf(m.bank.pt_perf).length === 14 && labelsOf(m.bank.ft_att).length === 5 && m.bankReady, 'A：沒有單位列 → 光復用品牌 6／14／5');

  // B：單位只有 pt_att（4 題）→ pt_att 用單位、其餘用品牌
  addBank(app, 'mala@u:mala-gf', 'pt_att', unitAtt);
  m = me(app, 'pt1');
  ok(J(labelsOf(m.bank.pt_att)) === J(unitAtt) && J(labelsOf(m.bank.pt_perf)) === J(brandPerf) && J(labelsOf(m.bank.ft_att)) === J(brandFt) && m.bankReady,
    'B：單位只設 pt_att → 計時態度用單位的 4 題、計時表現 14 題與正職態度 5 題仍用品牌', m.bank.pt_att.length);
  ok(!('source' in m.bank) && J(Object.keys(m.bank)) === J(['pt_att', 'pt_perf', 'ft_att']), 'evMe 的 bank 欄位形狀不變（不洩漏 source）', Object.keys(m.bank));
  ok(J(labelsOf(me(app, 'ft1').bank.pt_att)) === J(unitAtt), 'B：同單位的正職同仁看到同一套');
  // 別品牌／同品牌別單位不受影響
  ok(J(labelsOf(me(app, 'mpt').bank.pt_att)) === J(mkItems('ma', 3).map((x) => x.label)), 'B：別品牌（墨竹亭光復）不受影響');
  ok(me(app, 'osv').evaluable === false, 'B：辦公室督導仍不在評核名單');

  // 互評送出：題數要照單位的 4 題、快照存單位題目
  let r = ev(app, 'pt1', 'evPeerSubmit', { ratings: [{ ratee: E.pt2, att: stars(6), perf: stars(14) }] });
  ok(r.ok === false && r.error === 'bad_request', 'B：互評用品牌的 6 題送出 → 擋（要 4 題）', r);
  r = ev(app, 'pt1', 'evPeerSubmit', { ratings: [{ ratee: E.pt2, att: stars(4, 5), perf: stars(14, 3) }, { ratee: E.ft1, att: stars(5, 4) }] });
  ok(r.ok, 'B：互評 4＋14 題送出成功', r);
  const prow = app.sheets.ev_peer._rows()[1];
  ok(J(JSON.parse(prow[6]).att) === J(unitAtt) && JSON.parse(prow[6]).perf.length === 14, 'B：互評快照存的是單位的態度題文字、品牌的表現題文字', prow[6]);
  r = ev(app, 'ft1', 'evPeerSubmit', { ratings: [{ ratee: E.pt1, att: stars(4), perf: stars(14) }] });
  ok(r.ok, 'B：正職丁（同單位）互評計時甲 4＋14 題成功', r);
  // 自評
  r = ev(app, 'pt2', 'evSelfSubmit', { att: stars(6), perf: stars(14) });
  ok(r.ok === false && r.error === 'bad_request', 'B：自評 6 題 → 擋', r);
  r = ev(app, 'pt2', 'evSelfSubmit', { att: stars(4, 2), perf: stars(14, 2) });
  ok(r.ok, 'B：自評 4＋14 題成功', r);
  ok(J(JSON.parse(app.sheets.ev_self._rows()[1][5]).att) === J(unitAtt), 'B：自評快照存單位題目');
  // 新人考核：banks 以歸屬為鍵，舊前端用 brand 查會查到品牌那一套（前端已改查 bankKey）
  const setHire = (emp, d) => { const row = app.sheets.staff._data.find((x) => x[app.sb.STF_COL.emp_no] === emp); while (row.length <= app.sb.STF_COL_COUNT) row.push(''); row[app.sb.STF_COL_COUNT] = d; };
  setHire(E.pt1, '2026-12-01'); setHire(E.mpt, '2026-12-01'); setHire(E.ypt, '2026-12-01');
  setToday(app, '2027-01-05');
  const nl = ev(app, 'admin', 'evNewbieList');
  const byEmp = Object.fromEntries(nl.data.list.map((x) => [x.emp, x]));
  ok(byEmp[E.pt1].bankKey === 'mala@u:mala-gf' && byEmp[E.mpt].bankKey === 'mzt' && byEmp[E.ypt].bankKey === 'yiwu', 'B：新人清單的 bankKey＝單位歸屬／品牌', nl.data.list.map((x) => x.bankKey));
  ok(nl.data.banks['mala@u:mala-gf'].pt_att.length === 4 && nl.data.banks['mala@u:mala-gf'].pt_perf.length === 14 && nl.data.banks.mzt.pt_att.length === 3 && !('mala' in nl.data.banks), 'B：新人 banks 以歸屬為鍵（單位 4＋14、墨竹亭 3）', Object.keys(nl.data.banks));
  r = ev(app, 'sm', 'evNewbieSubmit', { emp: E.pt1, att: stars(6), perf: stars(14) });
  ok(r.ok === false && r.error === 'bad_request', 'B：新人考核 6 題 → 擋', r);
  r = ev(app, 'sm', 'evNewbieSubmit', { emp: E.pt1, att: stars(4, 5), perf: stars(14, 3) });
  ok(r.ok, 'B：新人考核 4＋14 題成功', r);
  ok(J(JSON.parse(app.sheets.ev_newbie._rows()[1][6]).att) === J(unitAtt), 'B：新人考核快照存單位題目');
  // 沒有互評自評、只有主管回饋的人：題目文字取「目前題庫」→ 單位的
  setToday(app, '2027-01-06');
  ok(ev(app, 'sm', 'evSupSave', { emp: E.pt3, quarter: '2026-Q4', feedback: '只有回饋' }).ok, 'B 前置：主管只對計時丙寫回饋');
  setToday(app, '2027-01-12');
  let d = ev(app, 'hrHm', 'evPersonDetail', { emp: E.pt3, quarter: '2026-Q4' }).data;
  ok(d.result && J(d.result.attLabels) === J(unitAtt) && J(d.result.perfLabels) === J(brandPerf), 'B：沒有快照時題目文字用單位的態度題、品牌的表現題', d.result && [d.result.attLabels, d.result.perfLabels.length]);
  // 單位結果、設定頁讀取仍只看品牌那一套
  const g = ev(app, 'hrHm', 'evBankGet', { brand: 'mala' }).data;
  ok(J(labelsOf(g.bank.pt_att)) === J(brandAtt), '設定頁讀取（evBankGet mala）仍只回品牌那一套，不混入單位列', labelsOf(g.bank.pt_att));

  // C：品牌全空、單位三組都填好 → 可送出
  setToday(app, '2027-01-03');
  ok(me(app, 'ypt').bankReady === false && me(app, 'wpt').bankReady === false, 'C 前置：一悟品牌沒題目、兩家店都 bankReady＝false');
  addBank(app, 'yiwu@u:yiwu-js', 'pt_att', ['一悟甲態度一', '一悟甲態度二']);
  addBank(app, 'yiwu@u:yiwu-js', 'pt_perf', ['一悟甲表現一']);
  addBank(app, 'yiwu@u:yiwu-js', 'ft_att', ['一悟甲正職一']);
  m = me(app, 'ypt');
  ok(m.bankReady === true && m.bank.pt_att.length === 2 && m.bank.pt_perf.length === 1 && m.bank.ft_att.length === 1, 'C：品牌 0 題、單位三組都填好 → 一悟金山可用單位的');
  ok(me(app, 'wpt').bankReady === false && me(app, 'wpt').bank.pt_att.length === 0, 'C：同品牌別單位（一悟文興）不受影響、仍是品牌的空題庫');
  // 一悟金山只有一人（ypt）→ 不用互評；用自評驗證可送出
  r = ev(app, 'ypt', 'evSelfSubmit', { att: stars(2), perf: stars(1) });
  ok(r.ok, 'C：一悟金山自評照單位題目（2＋1）送出成功', r);
  r = ev(app, 'wpt', 'evSelfSubmit', { att: stars(2), perf: stars(1) });
  ok(r.ok === false && r.error === 'bad_request', 'C：一悟文興仍送不出（題目還沒設定好）', r);

  // D：品牌全空、單位只有 ft_att → 計時兩組空（跟現在一樣送不出）
  addBank(app, 'ck@u:ck', 'ft_att', ['央廚正職態度一', '央廚正職態度二']);
  m = me(app, 'cpt');
  ok(m.bankReady === false && m.bank.pt_att.length === 0 && m.bank.ft_att.length === 2, 'D：央廚單位只設 ft_att → 計時兩組仍空、bankReady＝false、正職態度用單位的');
  ok(ev(app, 'cpt', 'evSelfSubmit', { att: [], perf: [] }).error === 'bad_request', 'D：央廚計時同仁仍「題目還沒設定好」');

  // G：單位的題目全部停用 → 視同沒有、用品牌的
  addBank(app, 'mala@u:mala-gf', 'pt_perf', ['單位表現一', '單位表現二'], 'FALSE');
  m = me(app, 'pt1');
  ok(m.bank.pt_perf.length === 14 && J(labelsOf(m.bank.pt_perf)) === J(brandPerf), 'G：單位 pt_perf 全部 active=FALSE → 用品牌的 14 題');
  addBank(app, 'mala@u:mala-gf', 'ft_att', ['單位正職一', '單位正職二']);
  app.sheets.ev_bank._data.push(bankRow('mala@u:mala-gf', 'ft_att', 5, '單位正職停用題', 'FALSE'));
  m = me(app, 'pt1');
  ok(J(labelsOf(m.bank.ft_att)) === J(['單位正職一', '單位正職二']), 'G：單位只留啟用的題目、停用題不出現');

  // E：KPI 範本——單位只建 sm 範本
  setToday(app, '2027-01-12');
  addTpl(app, 'mala@u:mala-gf', 'sm', ['us1', 'us2', 'us3'], 20);
  d = ev(app, 'hrHm', 'evPersonDetail', { emp: E.sm, quarter: '2026-Q4' }).data;
  ok(d.tpl.title === 'sm' && J(d.tpl.items.map((x) => x.key)) === J(['us1', 'us2', 'us3']) && d.tpl.items.every((x) => x.weight === 20), 'E：店長（職稱 sm）用單位的 sm 範本', d.tpl);
  d = ev(app, 'hrHm', 'evPersonDetail', { emp: E.pt3, quarter: '2026-Q4' }).data;
  ok(d.tpl.title === '' && d.tpl.items.length === 0, 'E：計時同仁沒有 KPI 範本（行為不變）');
  // 正職丁：個別對應（ev_kpi_assign）選 sm → 用單位的 sm；清掉對應後，職稱 ft → 品牌 ft（10 項）
  d = ev(app, 'hrHm', 'evPersonDetail', { emp: E.ft1, quarter: '2026-Q4' }).data;
  ok(d.tpl.title === 'sm' && d.tpl.items.length === 3, 'E：個別對應 sm 的正職丁用單位的 sm 範本（3 項）', d.tpl.title);
  delRows(app, 'ev_kpi_assign', () => true);
  d = ev(app, 'hrHm', 'evPersonDetail', { emp: E.ft1, quarter: '2026-Q4' }).data;
  ok(d.tpl.title === 'ft' && d.tpl.items.length === 10 && d.tpl.items[0].key === 'k1', 'E：沒有對應時正職丁（職稱 ft）用品牌的 ft 範本（10 項）', d.tpl);
  ok(J(d.tplTitles) === J(['ft', 'sm']), 'E：範本選單＝品牌的 ft、sm（單位的 sm 同名不重複）', d.tplTitles);
  // 單位獨有的職稱：選單多出來、主管可指定
  addTpl(app, 'mala@u:mala-gf', 'special', ['sp1', 'sp2'], 35);
  d = ev(app, 'hrHm', 'evPersonDetail', { emp: E.ft1, quarter: '2026-Q4' }).data;
  ok(J(d.tplTitles) === J(['ft', 'sm', 'special']), 'E：單位獨有的職稱出現在選單（單位 ∪ 品牌）', d.tplTitles);
  ok(ev(app, 'sm', 'evSupSave', { emp: E.ft1, quarter: '2026-Q4', tpl_title: 'special', kpi: { sp1: { sel: 'A' }, sp2: { sel: 'B' } } }).ok, 'E 前置：店長替正職丁指定單位獨有的 special 範本');
  d = ev(app, 'hrHm', 'evPersonDetail', { emp: E.ft1, quarter: '2026-Q4' }).data;
  ok(d.tpl.title === 'special' && d.result && d.result.kpiTitle === 'special' && d.result.kpi.length === 2 && d.result.kpi[0].weight === 35, 'E：個別指定的單位範本生效，分數用單位的比重算', d.result && d.result.kpi);
  // 別單位／別品牌看不到 special：墨竹亭沒有，且 mala-gf 以外沒有 mala 的店
  d = ev(app, 'hrHm', 'evPersonDetail', { emp: E.mft, quarter: '2026-Q4' }).data;
  ok(J(d.tplTitles) === J(['ft']) && d.tpl.title === 'ft' && d.tpl.items.length === 2, 'E：墨竹亭光復不受 mala 單位範本影響', d.tplTitles);
  // 墨竹亭金山自己有 ft 範本、光復沒有 → 只有金山用單位的
  addTpl(app, 'mzt@u:mzt-js', 'ft', ['jz1', 'jz2', 'jz3'], 10);
  ok(ev(app, 'hrHm', 'evPersonDetail', { emp: E.jft, quarter: '2026-Q4' }).data.tpl.items.length === 3, 'E：墨竹亭金山正職用單位的 ft（3 項）');
  ok(ev(app, 'hrHm', 'evPersonDetail', { emp: E.mft, quarter: '2026-Q4' }).data.tpl.items.length === 2, 'E：同品牌別單位（墨竹亭光復）仍用品牌的 ft（2 項）');
  // F：單位 sm 範本拿掉（＝改回沿用品牌）→ 店長回到品牌 sm
  delRows(app, 'ev_kpi_tpl', (row) => row[0] === 'mala@u:mala-gf' && row[1] === 'sm');
  d = ev(app, 'hrHm', 'evPersonDetail', { emp: E.sm, quarter: '2026-Q4' }).data;
  ok(d.tpl.title === 'sm' && d.tpl.items.length === 10 && d.tpl.items[0].key === 's1', 'F：單位的 sm 範本拿掉後店長回到品牌的 sm（10 項）', d.tpl);
  // 結果頁：定稿凍結的是單位範本算出的結果
  ok(ev(app, 'hrHm', 'evFinalize', { unit: 'mala-gf', quarter: '2026-Q4' }).ok, 'E：定稿成功（用單位範本算 ft1）');
  d = ev(app, 'hrHm', 'evPersonDetail', { emp: E.ft1, quarter: '2026-Q4' }).data;
  ok(d.source === 'final' && d.result.kpiTitle === 'special', 'E：定稿後凍結的 KPI 範本名＝special', d.result && d.result.kpiTitle);
}

// ============================================================
// 3. 歸屬字串邊界
// ============================================================
console.log('── 3. 歸屬字串邊界 ──');
{
  const { sb } = build(NEW_EVAL);
  const row = (brand, set, label, active) => ({ brand, set: set || 'pt_att', ord: 1, key: 'k', label, levels: '[]', active: active || 'TRUE' });
  const labelsFor = (rows, owner) => J(sb.evBankSets_(rows, owner).pt_att.map((x) => x.label));
  const rows = [
    row('mala', 'pt_att', 'B-品牌'),
    row('mala@u:mala-gf', 'pt_att', 'U-光復'),
    row('mala@u:mala-gf-2', 'pt_att', 'U-光復二'),
    row('mala@u:mala', 'pt_att', 'U-mala'),
    row('MALA@u:mala-gf', 'pt_att', 'X-品牌大寫'),
    row('mala@U:mala-gf', 'pt_att', 'X-u大寫'),
    row('mala@u:MALA-GF', 'pt_att', 'X-單位大寫'),
    row('mala@@u:mala-gf', 'pt_att', 'X-雙@'),
    row('mala@u:mala-gf@u:mala-gf', 'pt_att', 'X-多個@'),
    row('mala@u:mala-gf@mala', 'pt_att', 'X-尾@'),
    row('mala @u:mala-gf', 'pt_att', 'X-@前空白'),
    row('mala@u: mala-gf', 'pt_att', 'X-冒號後空白'),
    row('mala@u:mala-gf ', 'pt_att', 'U-尾空白（跟品牌一樣先去頭尾空白）'),
    row('@u:mala-gf', 'pt_att', 'X-沒品牌'),
    row('mzt@u:mala-gf', 'pt_att', 'X-別品牌單位'),
    row('dzy@d:mala-gf', 'pt_att', 'X-部門歸屬'),
    row('mala', 'pt_att', 'B-品牌停用', 'false')
  ];
  ok(labelsFor(rows, 'mala') === J(['B-品牌']), '品牌 mala 的讀取只撈到純品牌列（不含任何 @ 列、停用列）', labelsFor(rows, 'mala'));
  ok(labelsFor(rows, 'mala@u:mala-gf') === J(['U-光復', 'U-尾空白（跟品牌一樣先去頭尾空白）']), '單位 mala-gf 的讀取：只撈到完全相等的歸屬（前綴相近、大小寫、多個 @、空白、別品牌、部門歸屬都不誤配）', labelsFor(rows, 'mala@u:mala-gf'));
  ok(labelsFor(rows, 'mala@u:mala-gf-2') === J(['U-光復二']) && labelsFor(rows, 'mala@u:mala') === J(['U-mala']), 'mala-gf 與 mala-gf-2、mala 互不撈到');
  ok(labelsFor(rows, 'mzt@u:mala-gf') === J(['X-別品牌單位']), '別品牌的同代碼單位只撈到自己（不是從 mala 那邊來）');
  ok(labelsFor(rows, 'mala@u:') === J([]) && labelsFor(rows, '') === J([]), '空歸屬、空單位撈不到東西');
  // 單位鍵：怪值不當單位
  const org = { unit: { 'mala-gf': { parent: 'mala', ladder: 'store' }, 'bad@x': { parent: 'mala', ladder: 'store' }, 'UP': { parent: 'mala', ladder: 'store' }, 'mala-hq': { parent: 'mala', ladder: 'office' }, 'dzy-hq': { parent: 'dzy', ladder: 'hq' } } };
  const key = (p) => sb.evUnitKeyOf_(p, org);
  ok(key({ brand: 'mala', unit: 'mala-gf', ladder: 'store' }) === 'u:mala-gf', '門市＝u:單位');
  ok(key({ brand: 'mala', unit: 'mala-hq', ladder: 'office' }) === 'u:mala-hq', '辦公室＝u:單位');
  ok(key({ brand: 'dzy', unit: 'dzy-hq', ladder: 'hq', dept: 'fin' }) === 'd:fin', '總部＝d:部門');
  ok(key({ brand: 'mala', unit: 'bad@x', ladder: 'store' }) === '' && key({ brand: 'mala', unit: 'UP', ladder: 'store' }) === '', '單位代碼含 @ 或大寫 → 不查單位（只用品牌）');
  ok(key({ brand: 'dzy', unit: 'dzy-hq', ladder: 'hq', dept: 'a@b' }) === '' && key({ brand: 'dzy', unit: 'dzy-hq', ladder: 'hq', dept: '' }) === '', '部門代碼含 @ 或空白 → 不查部門');
  ok(key({ brand: 'mala', unit: 'nope', ladder: 'store' }) === '' && key({ brand: '', unit: 'mala-gf', ladder: 'store' }) === '' && key(null) === '', '單位不存在、沒有品牌、沒有人 → 不查單位');
  ok(sb.evOwnerKey_('mala', 'u:mala-gf') === 'mala@u:mala-gf' && sb.evOwnerKey_('mala', '') === 'mala', 'evOwnerKey_ 組字串');
  // 端到端：怪值列放在分頁裡，不會被光復同仁讀到
  const app = build(NEW_EVAL);
  seedBrandData(app);
  setToday(app, '2027-01-03');
  ['MALA@u:mala-gf', 'mala@@u:mala-gf', 'mala@u:mala-gf@u:mala-gf', 'mala @u:mala-gf', 'mzt@u:mala-gf', 'mala@u:mala-hq', 'mala@u:mala'].forEach((o, i) => addBank(app, o, 'pt_att', ['怪' + i + 'a', '怪' + i + 'b']));
  const m = me(app, 'pt1');
  ok(m.bank.pt_att.length === 6 && m.bank.pt_att[0].label === 'a題1', '分頁裡有怪值歸屬的列時，光復同仁仍看到品牌那 6 題', labelsOf(m.bank.pt_att));
  ok(me(app, 'mpt').bank.pt_att.length === 3, '墨竹亭光復同仁也沒被撈到（別品牌的 mala@u:mala-gf 列）');
}

// ============================================================
// 4. 設定頁寫入在這一階段仍然擋含 @ 的歸屬
// ============================================================
console.log('── 4. 設定頁寫入仍擋含 @ 的歸屬 ──');
{
  const app = build(NEW_EVAL);
  seedBrandData(app);
  setToday(app, '2026-12-20');
  const { sb } = app;
  ['mala@u:mala-gf', 'mala@', 'mala@u:', 'dzy@d:fin', 'dzy', 'MALA', ' mala@u:mala-gf', 'mala@u:mala-gf@x'].forEach((b) => ok(sb.evBrandOk_(b) === false, 'evBrandOk_ 不放行：' + J(b)));
  ['mzt', 'mala', 'yiwu', 'ck'].forEach((b) => ok(sb.evBrandOk_(b) === true, 'evBrandOk_ 仍放行品牌：' + b));
  const before = dump(app, ['ev_bank', 'ev_kpi_tpl', 'ev_wage', 'ev_grade']);
  const LVX = LV;
  ['hrHm', 'admin'].forEach((who) => {
    ['mala@u:mala-gf', 'dzy@d:fin'].forEach((b) => {
      const a = ev(app, who, 'evBankSave', { brand: b, set: 'pt_att', items: [{ key: 'a1', label: '題', levels: LVX }] });
      ok(a.ok === false && a.error === 'bad_request', who + ' 存題庫 brand=' + b + ' → bad_request', a);
      const t = ev(app, who, 'evTplSave', { brand: b, title: 'ft', items: [{ key: 'k1', type: '技能', label: 'x', weight: 10 }] });
      ok(t.ok === false && t.error === 'bad_request', who + ' 存範本 brand=' + b + ' → bad_request', t);
      const w = ev(app, who, 'evWageSave', { brand: b, rows: [['90 分以上', '300']] });
      ok(w.ok === false && w.error === 'bad_request', who + ' 存時薪 brand=' + b + ' → bad_request', w);
      const g = ev(app, who, 'evGradeSave', { brand: b, rows: [{ grade: 'A', min: 0, base: 1 }] });
      ok(g.ok === false && g.error === 'bad_request', who + ' 存等第 brand=' + b + ' → bad_request', g);
      const r = ev(app, who, 'evBankGet', { brand: b });
      ok(r.ok === false && r.error === 'bad_request', who + ' 讀設定 brand=' + b + ' → bad_request', r);
    });
  });
  // 店長（只有自己品牌）也一樣：先給他 eval-admin
  app.sheets.perm_ex.appendRow(['EXT1', app.emps.sm, 'platform.eval-admin', 'add', '', '測試', 'TRUE', '', 'test']);
  app.cache.clear();
  const s = ev(app, 'sm', 'evBankSave', { brand: 'mala@u:mala-gf', set: 'pt_att', items: [{ key: 'a1', label: '題', levels: LV }] });
  ok(s.ok === false && s.error === 'bad_request', '有 eval-admin 的店長存 brand=mala@u:mala-gf → bad_request（這階段不開單位寫入）', s);
  const s2 = ev(app, 'sm', 'evTplSave', { brand: 'mala@u:mala-gf', title: 'ft', items: [] });
  ok(s2.ok === false && s2.error === 'bad_request', '有 eval-admin 的店長存範本 brand=mala@u:mala-gf → bad_request', s2);
  const after = dump(app, ['ev_bank', 'ev_kpi_tpl', 'ev_wage', 'ev_grade']);
  ok(J(before) === J(after), '被擋的寫入沒有動到任何一張表（ev_bank、ev_kpi_tpl、ev_wage、ev_grade 前後逐格相同）');
  // 品牌層級的寫入照舊可用，且不碰單位列
  addBank(app, 'mala@u:mala-gf', 'pt_att', ['單位甲', '單位乙']);
  const unitBefore = app.sheets.ev_bank._rows().filter((r) => r[0] === 'mala@u:mala-gf');
  ok(ev(app, 'hrHm', 'evBankSave', { brand: 'mala', set: 'pt_att', items: mkItems('n', 3) }).ok, '品牌層級存題庫（mala pt_att）照舊成功');
  const unitAfter = app.sheets.ev_bank._rows().filter((r) => r[0] === 'mala@u:mala-gf');
  ok(unitBefore.length === 2 && J(unitBefore) === J(unitAfter), '品牌層級整組取代不會動到 mala@u:mala-gf 的單位列');
  ok(ev(app, 'hrHm', 'evTplSave', { brand: 'mala', title: 'ft', items: [] }).ok, '品牌層級刪範本照舊成功');
}

// ============================================================
// 5. 退回演練：資料表已有單位列、換回改動前的程式
// ============================================================
console.log('── 5. 退回演練 ──');
{
  const base = build(NEW_EVAL);
  seedBrandData(base);
  setToday(base, '2027-01-03');
  // 單位列：光復有自己的計時態度與 sm 範本、墨竹亭金山有自己的 ft 範本、一悟金山三組題目
  addBank(base, 'mala@u:mala-gf', 'pt_att', ['單位態度一', '單位態度二', '單位態度三', '單位態度四']);
  addTpl(base, 'mala@u:mala-gf', 'sm', ['us1', 'us2'], 35);
  addTpl(base, 'mzt@u:mzt-js', 'ft', ['jz1', 'jz2', 'jz3'], 10);
  addBank(base, 'yiwu@u:yiwu-js', 'pt_att', ['一悟甲態度一']);
  const queries = (app) => {
    const E = app.emps, o = [];
    setToday(app, '2027-01-03');
    ['pt1', 'ft1', 'sm', 'mpt', 'jft', 'ypt', 'cpt'].forEach((k) => o.push(['evMe ' + k, ev(app, k, 'evMe')]));
    ['mzt', 'mala', 'yiwu', 'ck'].forEach((b) => o.push(['evBankGet ' + b, ev(app, 'hrHm', 'evBankGet', { brand: b })]));
    setToday(app, '2027-01-12');
    ['sm', 'ft1', 'jft', 'mft', 'pt3'].forEach((k) => o.push(['evPersonDetail ' + k, ev(app, 'hrHm', 'evPersonDetail', { emp: E[k], quarter: '2026-Q4' })]));
    o.push(['evUnitResults mala-gf', ev(app, 'hrHm', 'evUnitResults', { unit: 'mala-gf', quarter: '2026-Q4' })]);
    return o;
  };
  const dumpOf = (app) => dump(app, ['ev_bank', 'ev_kpi_tpl']);
  const unitRows = (d) => d.ev_bank.concat(d.ev_kpi_tpl).filter((r) => String(r[0]).indexOf('@') !== -1);

  // 新版看得到單位那一套（演練前提）
  const nowNew = queries(base);
  ok(nowNew[0][1].data.bank.pt_att.length === 4, '前提：新版下光復計時甲的計時態度＝單位的 4 題');
  const unitBefore = unitRows(dumpOf(base));
  ok(unitBefore.length === 4 + 2 + 3 + 1, '前提：資料表裡有 10 列含 @ 的單位列', unitBefore.length);

  // 換回改動前的程式（資料表原封不動搬過去）
  const back = reload(base, OLD_EVAL);
  const outBack = queries(back);
  ok(back.sb.EV_SETS && typeof back.sb.evBankFor_ === 'undefined', '前提：載入的是改動前的程式（沒有 evBankFor_）');
  // 對照組：同一份資料拿掉單位列（＝從來沒有單位列），用改動前的程式讀
  const seedNoUnit = {};
  Object.keys(base.sheets).forEach((k) => { seedNoUnit[k] = base.sheets[k]._rows(); });
  seedNoUnit.ev_bank = seedNoUnit.ev_bank.filter((r, i) => i === 0 || String(r[0]).indexOf('@') === -1);
  seedNoUnit.ev_kpi_tpl = seedNoUnit.ev_kpi_tpl.filter((r, i) => i === 0 || String(r[0]).indexOf('@') === -1);
  const ref = load(seedNoUnit, OLD_EVAL); ref.props.PERMS_ON = '1';
  ref.sb.__admin = post(ref.sb, 'login', { username: 'BOSS', password: ADMIN_PW }).data.token;
  loginAll(ref, base.emps); ref.emps = base.emps;
  const outRef = queries(ref);
  let same = 0;
  outBack.forEach(([l, r], i) => { if (J(r) === J(outRef[i][1]) && l === outRef[i][0]) same++; });
  ok(same === outBack.length, '換回舊程式：有單位列的資料表讀出的結果＝沒有單位列時的結果（' + same + '／' + outBack.length + ' 筆相同）');
  ok(back && outBack[0][1].data.bank.pt_att.length === 6, '換回舊程式：光復計時甲看到品牌的 6 題計時態度（各店變回品牌那一套）');
  ok(J(unitRows(dumpOf(back))) === J(unitBefore), '換回舊程式讀完：單位列原封不動');
  // 舊程式做品牌層級寫入（整組取代）也不會刪單位列
  setToday(back, '2026-12-20');
  ok(ev(back, 'hrHm', 'evBankSave', { brand: 'mala', set: 'pt_att', items: mkItems('n', 3) }).ok && ev(back, 'hrHm', 'evTplSave', { brand: 'mala', title: 'sm', items: kpiItems(2, 7, 'q') }).ok, '舊程式存品牌層級題庫與範本成功');
  ok(J(unitRows(dumpOf(back))) === J(unitBefore), '舊程式品牌層級整組取代之後：單位列仍原封不動（一列沒少、沒變）');
  // 再換回新版：單位那一套原樣回來
  const again = reload(back, NEW_EVAL);
  setToday(again, '2027-01-03');
  const m = ev(again, 'pt1', 'evMe').data;
  ok(m.bank.pt_att.length === 4 && labelsOf(m.bank.pt_att)[0] === '單位態度一', '再換回新版：單位那一套原樣回來（光復計時態度仍是單位的 4 題）');
}

// ============================================================
// 6. 前端只改一行：新人考核頁用 bankKey
// ============================================================
console.log('── 6. 前端 newbie.js ──');
{
  const src = fs.readFileSync(path.join(__dirname, '..', 'modules', 'eval', 'views', 'newbie.js'), 'utf8');
  ok(/const bank = r\.data\.banks\[x\.bankKey \|\| x\.brand\];/.test(src), 'newbie.js：用 banks[x.bankKey || x.brand] 找題目（舊後端沒有 bankKey 就用品牌，照常）');
  ok(!/banks\[x\.brand\]/.test(src), 'newbie.js：沒有殘留只用 x.brand 查 banks 的寫法');
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
