// node test/perm-brand-rule-1225.mock.test.mjs —— 2026-12-25 主管指示：權限規則可以限定品牌（調撥管理只給墨竹亭、小辛辣的品牌總監）
// 做法同 perms-actions.mock.test.mjs：Auth／Users／Staff／Regions／Perms／PermActions／Code 讀進同一個 vm sandbox，全程走 doPost。
// ⚠ 全部假資料（dzy 是 public repo，不得出現真實同仁資料）。
//
// 白話規則（Perms.gs PERM_RULE_BRAND_*、permRuleBrandHit_）：
//   規則的「部門」欄寫 brand:<品牌代碼> ＝ 只對「主要單位屬於這個品牌」的人生效；只准門市、品牌辦公室兩種階梯；空白＝不分品牌（照舊）。
//   品牌要在 org 裡存在、啟用、底下有啟用中的品牌辦公室（所以央廚 ck、總部 dzy 不能選）；兼任部門身分（一律總部）不適用；兼任店長例外不帶品牌。
//   寫入只走 permMapSave，鎖碼規矩照舊（含鎖碼的規則只有系統管理者能新增或停用）。
// 手算對照（規則：品牌辦公室・總監・調撥管理，限 mzt 一條、限 mala 一條；不分品牌那條停用）：
//   ① 墨竹亭品牌辦公室・總監 → 有調撥管理（來源 title、brand mzt）
//   ② 小辛辣品牌辦公室・總監 → 有（brand mala）
//   ③ 一悟品牌辦公室・總監 → 沒有
//   ④ 墨竹亭品牌辦公室・區督導 → 沒有（職稱不符）
//   ⑤ 墨竹亭門市・店長 → 沒有（階梯不符）
//   ⑥ 總部資訊部總監、兼任人資總監 → 沒有（總部；兼任也是總部）
//   ⑦ 央廚廠長（規則 store|brand:ck|fm 直接寫進表）→ 沒有（ck 沒有品牌辦公室，不算品牌）
//   ⑧ 一悟總監、另有兼任墨竹亭金山店長的例外 → 仍沒有（兼任店長不帶品牌）
//   ⑨ 墨竹亭品牌停用 → 墨竹亭總監失去；墨竹亭品牌辦公室單位停用 → 墨竹亭門市限品牌規則也不生效
//   ⑩ 怪值：brand:MZT、brand:、brand:mzt,mala、brand:zzz、總部＋brand:mzt → 存檔擋、直接寫進表也不生效；前後空白會被去掉

'use strict';

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(__dirname, '..', 'apps-script', 'platform');
const SRC = ['Auth.gs', 'Users.gs', 'Staff.gs', 'Regions.gs', 'Perms.gs', 'PermActions.gs', 'Code.gs'].map((f) => [f, fs.readFileSync(path.join(DIR, f), 'utf8')]);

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
  const props = { HMAC_SECRET: 'fake-hmac-for-perm-actions' };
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
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const OFF = (brand, unit, title) => ({ brand, unit, title });
const permsOf = (sb, tok) => post(sb, 'myPerms', {}, tok).data.items.map((x) => x.perm);
const has = (sb, tok, p) => permsOf(sb, tok).indexOf(p) !== -1;
const ruleRow = (sheets, id) => sheets.perm_map._rows().find((r) => r[0] === id);
function setOrgActive(sheets, kind, code, v) {
  const rows = sheets.org._rows();
  const i = rows.findIndex((r) => r[0] === kind && r[1] === code);
  if (i === -1) throw new Error('org 沒有 ' + kind + ' ' + code);
  sheets.org.getRange(i + 1, 8).setValue(v);
}
function appendRule(sheets, id, ladder, dept, title, perm) {
  const sh = sheets.perm_map;
  sh.getRange(sh.getLastRow() + 1, 1, 1, 8).setValues([[id, ladder, dept, title, perm, 'TRUE', '2026-12-25 00:00:00', 'test']]);
}

function world() {
  const app = fresh();
  const { sb } = app;
  sb.__admin = adminTok(sb);
  post(sb, 'permInit', {}, sb.__admin);
  app.props.PERMS_ON = '1';
  const P = {
    hrHm: mk(sb, '假人資主管', HQ('hr', 'hm')),
    odM: mk(sb, '假墨總監', OFF('mzt', 'mzt-hq', 'odir')),
    odS: mk(sb, '假辣總監', OFF('mala', 'mala-hq', 'odir')),
    odY: mk(sb, '假悟總監', OFF('yiwu', 'yiwu-hq', 'odir')),
    osvM: mk(sb, '假墨督導', OFF('mzt', 'mzt-hq', 'osv')),
    smM: mk(sb, '假墨店長', OFF('mzt', 'mzt-js', 'sm')),
    itHm: mk(sb, '假資訊總監', HQ('it', 'hm')),
    fm: mk(sb, '假廠長', OFF('ck', 'ck', 'fm'))
  };
  return Object.assign(app, { P });
}
const A = (app) => app.sb.__admin;
const save = (app, payload, tok) => post(app.sb, 'permMapSave', payload, tok || A(app));

// ============================================================
// 1. 計算：手算對照 ①–⑥
// ============================================================
{
  const app = world();
  const { sb, P } = app;
  // 先開不分品牌的那條（模擬正式環境現況 R151），再換成兩條品牌規則
  const g0 = save(app, { add: [{ ladder: 'office', dept: '', title: 'odir', perm: 'transfer.write' }] });
  ok(g0.ok, '1 前置：不分品牌的總監調撥規則', g0);
  ok(['odM', 'odS', 'odY'].every((k) => has(sb, P[k].token, 'transfer.write')), '1 前置：三個品牌總監都有調撥管理（現況）');
  const pv = save(app, { preview: true, add: [{ ladder: 'office', dept: 'brand:mzt', title: 'odir', perm: 'transfer.write' }, { ladder: 'office', dept: 'brand:mala', title: 'odir', perm: 'transfer.write' }], remove: g0.data.added });
  ok(pv.ok && pv.data.preview === true && pv.data.affected === 1 && pv.data.people[0].emp_no === P.odY.emp && eq(pv.data.people[0].removed, ['transfer.write']) && !pv.data.people[0].added.length,
    '1: 預覽名單只有一悟總監少了調撥管理（墨竹亭、小辛辣不變）', pv);
  ok(ruleRow(app.sheets, g0.data.added[0])[5] === 'TRUE', '1: 預覽不寫入');
  const r = save(app, { add: [{ ladder: 'office', dept: 'brand:mzt', title: 'odir', perm: 'transfer.write' }, { ladder: 'office', dept: 'brand:mala', title: 'odir', perm: 'transfer.write' }], remove: g0.data.added });
  ok(r.ok && r.data.affected === 1 && r.data.added.length === 2, '1: 儲存成功、影響 1 人', r);
  const [idM, idS] = r.data.added;
  ok(ruleRow(app.sheets, idM)[2] === 'brand:mzt' && ruleRow(app.sheets, idS)[2] === 'brand:mala', '1: 品牌寫在部門欄 brand:<代碼>');
  ok(has(sb, P.odM.token, 'transfer.write'), '① 墨竹亭總監有調撥管理');
  ok(has(sb, P.odS.token, 'transfer.write'), '② 小辛辣總監有調撥管理');
  ok(!has(sb, P.odY.token, 'transfer.write'), '③ 一悟總監沒有調撥管理');
  ok(!has(sb, P.osvM.token, 'transfer.write'), '④ 墨竹亭區督導沒有（職稱不符）');
  ok(!has(sb, P.smM.token, 'transfer.write'), '⑤ 墨竹亭店長沒有（階梯不符）');
  ok(!has(sb, P.itHm.token, 'transfer.write'), '⑥ 總部資訊部總監沒有');
  const ex = post(sb, 'staffEdit', { emp_no: P.itHm.emp, extra_depts: ['hr'] }, A(app));
  ok(ex.ok && has(sb, P.itHm.token, 'platform.permmap') && !has(sb, P.itHm.token, 'transfer.write'), '⑥ 兼任人資總監生效（有權限設定）之後仍沒有調撥管理（兼任身分是總部，不適用品牌規則）', ex);
  // 我的權限：來源帶品牌與品牌名稱
  const mine = post(sb, 'myPerms', {}, P.odM.token).data.items.filter((x) => x.perm === 'transfer.write');
  ok(mine.length === 1 && mine[0].source === 'title' && mine[0].rule_id === idM && mine[0].brand === 'mzt' && mine[0].brand_name === '墨竹亭', '1: 我的權限顯示「限墨竹亭」的來源', mine);
  const other = post(sb, 'myPerms', {}, P.odM.token).data.items.filter((x) => x.perm !== 'transfer.write');
  ok(other.every((x) => x.brand === undefined && x.brand_name === undefined), '1: 不分品牌的來源不帶品牌欄（逐欄照舊）', other);
  // 查同仁
  const who = post(sb, 'permWho', { q: P.odS.emp }, A(app));
  const ws = who.data.items[0].sources.filter((x) => x.perm === 'transfer.write');
  ok(ws.length === 1 && ws[0].brand === 'mala' && ws[0].brand_name === '麻的小辛辣', '1: 查同仁的來源帶品牌名稱', ws);
  // 對照表：品牌清單與人數
  const mg = post(sb, 'permMapGet', {}, A(app)).data;
  ok(eq(mg.brands.map((b) => b.code), ['mzt', 'mala', 'yiwu']), '1: 可限定的品牌只有三個有品牌辦公室的品牌（央廚、總部不在內）', mg.brands);
  ok(mg.counts['office|brand:mzt|odir'] === 1 && mg.counts['office|brand:mala|odir'] === 1 && mg.counts['office|brand:yiwu|odir'] === 1 && mg.counts['office||odir'] === 3,
    '1: 人數（＝這個身分有幾人，不是有幾人有某功能）：限墨竹亭總監 1、限小辛辣 1、限一悟 1、不分品牌 3', ['office|brand:mzt|odir', 'office|brand:mala|odir', 'office|brand:yiwu|odir', 'office||odir'].map((k) => mg.counts[k]));
  ok(mg.counts['store|brand:mzt|sm'] === 1 && mg.counts['store|brand:mala|fm'] === 0, '1: 門市的品牌人數（墨竹亭店長 1；央廚廠長不算任何品牌）');
  ok(mg.rules.some((x) => x.rule_id === idM && x.dept === 'brand:mzt' && x.ladder === 'office'), '1: permMapGet 回規則時部門欄原樣');
  // 重複與並存
  const dup = save(app, { add: [{ ladder: 'office', dept: 'brand:mzt', title: 'odir', perm: 'transfer.write' }] });
  ok(dup.ok === false && dup.code === 'dup_rule', '1: 同一條品牌規則不能重複', dup);
  const both = save(app, { add: [{ ladder: 'office', dept: '', title: 'odir', perm: 'transfer.write' }] });
  ok(both.ok && has(sb, P.odY.token, 'transfer.write'), '1: 不分品牌與限品牌的規則可以並存（重新開通用規則＝一悟總監又有）', both);
  const back = save(app, { remove: both.data.added });
  ok(back.ok && !has(sb, P.odY.token, 'transfer.write'), '1: 再停用通用規則＝一悟總監又沒有');
}

// ============================================================
// 2. 央廚、兼任店長、停用品牌、停用品牌辦公室（⑦⑧⑨）
// ============================================================
{
  const app = world();
  const { sb, P, sheets } = app;
  appendRule(sheets, 'R901', 'store', 'brand:ck', 'fm', 'transfer.write');
  appendRule(sheets, 'R902', 'store', 'brand:dzy', '*', 'transfer.write');
  ok(!has(sb, P.fm.token, 'transfer.write'), '⑦ 央廚廠長遇到 brand:ck 的規則（直接寫進表）不生效');
  ok(!has(sb, P.itHm.token, 'transfer.write'), '⑦ 總部遇到 brand:dzy 的規則不生效');
  const ck = save(app, { add: [{ ladder: 'store', dept: 'brand:ck', title: 'fm', perm: 'dorm.read' }] });
  ok(ck.ok === false && ck.code === 'bad_target', '⑦ 存檔擋 brand:ck（沒有品牌辦公室）', ck);
  const r = save(app, { add: [{ ladder: 'office', dept: 'brand:mzt', title: 'odir', perm: 'transfer.write' }, { ladder: 'store', dept: 'brand:mzt', title: 'sm', perm: 'dorm.read' }] });
  ok(r.ok, '2 前置：限墨竹亭的兩條規則', r);
  // ⑧ 兼任店長（store.sm@）不帶品牌：一悟總監兼任墨竹亭金山店長
  const xs = post(sb, 'permExSave', { emp_no: P.odY.emp, perm: 'store.sm@mzt-js', mode: 'add', note: '測試兼任' }, A(app));
  ok(xs.ok, '⑧ 前置：兼任店長例外', xs);
  ok(!has(sb, P.odY.token, 'transfer.write') && !has(sb, P.odY.token, 'dorm.read'), '⑧ 一悟總監兼任墨竹亭店長，限墨竹亭的規則仍不生效');
  // ⑨ 停用品牌
  ok(has(sb, P.odM.token, 'transfer.write') && has(sb, P.smM.token, 'dorm.read'), '⑨ 前置：墨竹亭總監、店長都有');
  setOrgActive(sheets, 'brand', 'mzt', 'FALSE');
  ok(!has(sb, P.odM.token, 'transfer.write') && !has(sb, P.smM.token, 'dorm.read'), '⑨ 墨竹亭品牌停用 → 限墨竹亭的規則不生效');
  const bad = save(app, { add: [{ ladder: 'office', dept: 'brand:mzt', title: 'osv', perm: 'transfer.write' }] });
  ok(bad.ok === false && bad.code === 'bad_target', '⑨ 停用的品牌不能存', bad);
  ok(eq(post(sb, 'permMapGet', {}, A(app)).data.brands.map((b) => b.code), ['mala', 'yiwu']), '⑨ 品牌清單不列停用的品牌');
  setOrgActive(sheets, 'brand', 'mzt', 'TRUE');
  ok(has(sb, P.smM.token, 'dorm.read'), '⑨ 品牌恢復 → 規則又生效');
  setOrgActive(sheets, 'unit', 'mzt-hq', 'FALSE');
  ok(!has(sb, P.smM.token, 'dorm.read'), '⑨ 墨竹亭品牌辦公室單位停用 → 門市的限墨竹亭規則也不生效（沒有品牌辦公室＝不算品牌）');
  setOrgActive(sheets, 'unit', 'mzt-hq', 'TRUE');
}

// ============================================================
// 3. 怪值（⑩）：存檔一律擋；直接寫進表也不生效
// ============================================================
{
  const app = world();
  const { sb, P, sheets } = app;
  const cases = [
    ['brand:MZT', 'office', '大寫'], ['brand:', 'office', '空白品牌'], ['brand:mzt,mala', 'office', '多值'], ['brand:mzt mala', 'office', '空格多值'],
    ['brand:zzz', 'office', '不存在'], ['BRAND:mzt', 'office', '前綴大寫'], ['brand:mzt', 'hq', '總部'], ['brand:yiwu-hq', 'office', '單位代碼不是品牌代碼']
  ];
  cases.forEach(([dept, ladder, label], i) => {
    const title = ladder === 'hq' ? 'hm' : 'odir';
    const s = save(app, { add: [{ ladder, dept, title, perm: 'transfer.write' }] });
    ok(s.ok === false && s.code === 'bad_target', '⑩ 存檔擋：' + label + '（' + dept + '）', s);
    appendRule(sheets, 'R9' + (10 + i), ladder, dept, title, 'transfer.write');
  });
  ok(['odM', 'odS', 'odY', 'itHm'].every((k) => !has(sb, P[k].token, 'transfer.write')), '⑩ 怪值直接寫進表：沒有任何人因此拿到調撥管理');
  const sp = save(app, { add: [{ ladder: 'office', dept: ' brand:mala ', title: 'odir', perm: 'cashbook.write' }] });
  ok(sp.ok && ruleRow(sheets, sp.data.added[0])[2] === 'brand:mala' && has(sb, P.odS.token, 'cashbook.write') && !has(sb, P.odM.token, 'cashbook.write'), '⑩ 前後空白去掉後照常存', sp);
  const star = save(app, { add: [{ ladder: 'office', dept: 'brand:mzt', title: '*', perm: 'dorm.read' }] });
  ok(star.ok && has(sb, P.odM.token, 'dorm.read') && has(sb, P.osvM.token, 'dorm.read') && !has(sb, P.odS.token, 'dorm.read') && !has(sb, P.smM.token, 'dorm.read'), '3: 限品牌＋全部職稱＝該品牌辦公室所有人（不含門市、別品牌）', star);
}

// ============================================================
// 4. 鎖碼規矩不變；人資調人遇到限品牌的鎖碼規則照樣擋
// ============================================================
{
  const app = world();
  const { sb, P } = app;
  const hr = P.hrHm.token;
  const lk = save(app, { add: [{ ladder: 'office', dept: 'brand:mzt', title: 'odir', perm: 'platform.staff' }] }, hr);
  ok(lk.ok === false && lk.code === 'perm_locked', '4: 非系統管理者不能新增含鎖碼的品牌規則', lk);
  const nl = save(app, { add: [{ ladder: 'office', dept: 'brand:mzt', title: 'odir', perm: 'transfer.write' }] }, hr);
  ok(nl.ok, '4: 有權限設定的人資主管可以新增不鎖碼的品牌規則（照既有規矩）', nl);
  const adm = save(app, { add: [{ ladder: 'office', dept: 'brand:mzt', title: 'odir', perm: 'platform.staff' }] });
  ok(adm.ok && has(sb, P.odM.token, 'platform.staff') && !has(sb, P.odS.token, 'platform.staff'), '4: 系統管理者可以新增含鎖碼的品牌規則', adm);
  const rm = save(app, { remove: adm.data.added }, hr);
  ok(rm.ok === false && rm.code === 'perm_locked', '4: 非系統管理者不能停用含鎖碼的品牌規則', rm);
  // 人資把一悟總監調到墨竹亭品牌辦公室 → 會拿到鎖碼 platform.staff → 擋
  const mv = post(sb, 'staffEdit', { emp_no: P.odY.emp, brand: 'mzt', unit: 'mzt-hq', title: 'odir' }, hr);
  ok(mv.ok === false && mv.code === 'perm_admin_only', '4: 人資調人使對方因品牌規則拿到鎖碼 → 擋（要系統管理者）', mv);
  const mv2 = post(sb, 'staffEdit', { emp_no: P.odY.emp, brand: 'mala', unit: 'mala-hq', title: 'odir' }, hr);
  ok(mv2.ok, '4: 調到別的品牌（不碰鎖碼）照常可以', mv2);
  const mvA = post(sb, 'staffEdit', { emp_no: P.odY.emp, brand: 'mzt', unit: 'mzt-hq', title: 'odir' }, A(app));
  ok(mvA.ok && has(sb, P.odY.token, 'platform.staff'), '4: 系統管理者調過去 → 對方拿到', mvA);
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
