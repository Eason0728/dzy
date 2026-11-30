// node test/pay-unit.test.mjs —— 計薪單位與所屬單位分開（2026-11-30 主管定案）
// 驗：①所屬單位 × 個別指定（override）× 種子表 的每種組合 ②門市、央廚的計薪單位跟改版前一字不差
//     ③對照表（payXmapBuild_）與差異清單（payStaffRosterBuild_）都走同一支 payStoreOfStaff_
// ⚠ 全部假資料（public repo）；種子表的員工編號是正式定案值，不含姓名。

'use strict';

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(__dirname, '..', 'apps-script', 'platform');
let passed = 0, failed = 0;
function ok(c, label, extra) {
  if (c) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); }
}
const sb = { console };
vm.createContext(sb);
['Auth.gs', 'Users.gs', 'Staff.gs', 'Perms.gs', 'StoreOps.gs', 'StaffClock.gs', 'Code.gs'].forEach((f) => vm.runInContext(fs.readFileSync(path.join(DIR, f), 'utf8'), sb, { filename: f }));

const stores = [
  { store_code: 'gf', store_name: '小辛辣 新竹光復', unit_code: 'mala-gf', enabled: true, payroll_store: 'SSLGF' },
  { store_code: 'mztjs', store_name: '墨竹亭 新竹金山', unit_code: 'mzt-js', enabled: true, payroll_store: 'MZTJS' },
  { store_code: 'mztgf', store_name: '墨竹亭 新竹光復', unit_code: 'mzt-gf', enabled: true, payroll_store: '' },
  { store_code: 'mztlzl', store_name: '墨竹亭 台北六張犁', unit_code: 'mzt-lzl', enabled: true, payroll_store: 'MZTLZL' },
  { store_code: 'hq', store_name: '鼎兆元 總部', unit_code: 'dzy-hq,mzt-hq,mala-hq,yiwu-hq', enabled: true, payroll_store: 'HQ' },
  { store_code: 'cf', store_name: '中央廚房', unit_code: 'ck', enabled: true, payroll_store: 'CF' },
  { store_code: 'mztrg', store_name: '墨竹亭 內湖瑞光', unit_code: 'mzt-rg', enabled: false, payroll_store: 'MZTRG' }
];
const F = sb.payStoreOfStaffCore_;

// ── 1. 種子表就是主管定案的五筆 ─────────────────────────────
const seed = sb.PAY_EMP_STORE_SEED;
ok(Object.keys(seed).sort().join() === 'DZY001,DZY002,DZY007,DZY009,DZY027' && Object.values(seed).every((v) => v === 'HQ'), '1a: 種子表＝五位個別指定 HQ', seed);
ok(sb.PAY_STORE_CHOICES.join() === 'HQ,MZTHQ,SSLHQ', '1b: 個別指定只能選三個總部薪酬門市');
ok(sb.PAY_UNIT_STORE['dzy-hq'] === 'MZTHQ' && sb.PAY_UNIT_STORE['mzt-hq'] === 'MZTHQ' && sb.PAY_UNIT_STORE['mala-hq'] === 'SSLHQ', '1c: 依規則：鼎兆元總部、墨竹亭品牌辦公室 → MZTHQ；小辛辣品牌辦公室 → SSLHQ');

// ── 2. 所屬單位 × 個別指定 × 種子表 全組合 ───────────────────
// 期望值：總部三單位＝override 合法 ? override : (種子 ? 種子 : 依規則)；一悟／空白＝''；門市央廚＝照 payStoreOfUnit_（override、種子都不看）
const units = ['dzy-hq', 'mzt-hq', 'mala-hq', 'yiwu-hq', '', 'mzt-js', 'mzt-gf', 'mala-gf', 'mzt-lzl', 'ck', 'mzt-rg', 'nope'];
const overrides = ['', 'HQ', 'MZTHQ', 'SSLHQ', 'hq', ' MZTHQ ', 'CF', 'MZTJS', 'bogus'];
const emps = ['DZY009', 'DZY900', '', 'dzy027'];
const RULE = { 'dzy-hq': 'MZTHQ', 'mzt-hq': 'MZTHQ', 'mala-hq': 'SSLHQ' };
const OLD_STORE = { 'mzt-js': 'MZTJS', 'mzt-gf': 'MZTGF', 'mala-gf': 'SSLGF', 'mzt-lzl': 'MZTLZL', 'ck': 'CF', 'mzt-rg': '', 'nope': '' };
let combos = 0, bad = [];
units.forEach((u) => overrides.forEach((o) => emps.forEach((e) => {
  combos++;
  let want;
  if (!u || u === 'yiwu-hq') want = '';
  else if (RULE[u]) {
    const oo = o.trim().toUpperCase();
    if (['HQ', 'MZTHQ', 'SSLHQ'].includes(oo)) want = oo;
    else if (['DZY009', 'DZY027'].includes(e.toUpperCase())) want = 'HQ';
    else want = RULE[u];
  } else want = OLD_STORE[u];
  const got = F(e, u, o, stores);
  if (got !== want) bad.push({ u, o, e, got, want });
})));
ok(bad.length === 0, '2a: ' + combos + ' 種組合全部符合規則（個別指定 → 種子表 → 依規則；門市央廚不看個別指定與種子）', bad.slice(0, 5));
ok(F('DZY009', 'dzy-hq', '', stores) === 'HQ' && F('DZY019', 'dzy-hq', '', stores) === 'MZTHQ' && F('DZY014', 'mala-hq', '', stores) === 'SSLHQ', '2b: 例：種子表的人 HQ、一般鼎兆元總部同仁 MZTHQ、小辛辣品牌辦公室 SSLHQ');
ok(F('DZY009', 'dzy-hq', 'MZTHQ', stores) === 'MZTHQ', '2c: 個別指定（第二階段欄位）優先於種子表');
ok(F('DZY009', 'mzt-js', 'HQ', stores) === 'MZTJS', '2d: 調到門市 → 照門市算，種子表與個別指定都不留住');
ok(F('DZY009', 'yiwu-hq', 'HQ', stores) === '', '2e: 一悟品牌辦公室照舊不歸任何一家（個別指定也不例外）');

// ── 3. 門市、央廚跟改版前一字不差：舊規則（改版前 payStoreOfUnit_ 的寫法）逐單位比 ──────
const OLD_UNIT_STORE = { 'dzy-hq': 'HQ', 'mala-hq': 'SSLHQ', 'mzt-hq': 'MZTHQ' };
function oldPayStoreOfUnit(unit) {   // 改版前 StaffClock.gs payStoreOfUnit_ 原文（只換掉 PAY_UNIT_STORE 的引用）
  const u = String(unit || '').trim();
  if (!u || ['yiwu-hq'].indexOf(u) !== -1) return '';
  if (OLD_UNIT_STORE[u]) return OLD_UNIT_STORE[u];
  for (let i = 0; i < stores.length; i++) {
    if (stores[i].enabled && sb.clkUnitsOf_(stores[i]).indexOf(u) !== -1) return sb.clkPayStoreOf_(stores[i]);
  }
  return '';
}
const nonHq = ['mzt-js', 'mzt-gf', 'mala-gf', 'mzt-lzl', 'ck', 'mzt-rg', 'nope', ''];
const diff3 = [];
nonHq.forEach((u) => ['DZY001', 'DZY009', 'DZY500'].forEach((e) => ['', 'HQ'].forEach((o) => { if (F(e, u, o, stores) !== oldPayStoreOfUnit(u)) diff3.push({ u, e, o }); })));
ok(diff3.length === 0, '3a: 門市、央廚、停用店、不認得的單位：新舊計薪單位 0 差異', diff3);

// ── 4. 對照表與差異清單都用同一支 ────────────────────────────
const org = sb.stfBuildOrg_([
  ['unit', 'mzt-js', '新竹金山', 'mzt', 'store', 0, 1, 'TRUE'], ['unit', 'dzy-hq', '鼎兆元總部', 'dzy', 'hq', 0, 2, 'TRUE'],
  ['unit', 'mala-hq', '小辛辣品牌辦公室', 'mala', 'office', 0, 3, 'TRUE'], ['unit', 'mzt-hq', '墨竹亭品牌辦公室', 'mzt', 'office', 0, 4, 'TRUE'],
  ['unit', 'mzt-lzl', '台北六張犁', 'mzt', 'store', 0, 5, 'TRUE'],
  ['title', 'ft', '正職', '', 'store', 2, 1, 'TRUE'], ['title', 'hs', '部門同仁', '', 'hq', 1, 2, 'TRUE'], ['title', 'ofs', '行政同仁', '', 'office', 1, 3, 'TRUE']
]);
const C = sb.STF_COL;
function person(emp, unit, title) {
  const v = new Array(sb.STF_COL_COUNT).fill('');
  v[C.emp_no] = emp; v[C.name] = '假' + emp; v[C.status] = 'active'; v[C.unit] = unit; v[C.title] = title;
  return { emp, values: v, hire: '', last: '' };
}
const staffAll = [person('DZY009', 'dzy-hq', 'hs'), person('DZY901', 'dzy-hq', 'hs'), person('DZY902', 'mzt-hq', 'ofs'),
  person('DZY903', 'mala-hq', 'ofs'), person('DZY904', 'mzt-js', 'ft')];
const maps = [['DZY009', 'hq', 'HQ-02'], ['DZY009', 'mztjs', 'MZTJS16'], ['DZY901', 'hq', 'HQ-04'], ['DZY901', 'mztlzl', 'MZTLZL12'],
  ['DZY902', 'hq', 'HQ-03'], ['DZY903', 'hq', 'HQ-09'], ['DZY904', 'mztjs', 'MZTJS01']]
  .map(([emp_no, store_code, emp_id]) => ({ emp_no, store_code, emp_id, role: 'home', state: 'confirmed' }));
const rows = sb.payXmapBuild_(staffAll, maps, stores, org, '2026-11-30', null);
const pay = Object.fromEntries(rows.map((r) => [r.emp_id, r.pay_store]));
ok(pay['HQ-02'] === 'HQ' && pay.MZTJS16 === 'HQ', '4a: 種子表的人：總部帳號與門市支援帳號都歸 HQ', pay);
ok(pay['HQ-04'] === 'MZTHQ' && pay.MZTLZL12 === 'MZTHQ', '4b: 一般鼎兆元總部同仁：兩個帳號都歸 MZTHQ（之前是 HQ）', pay);
ok(pay['HQ-03'] === 'MZTHQ' && pay['HQ-09'] === 'SSLHQ' && pay.MZTJS01 === 'MZTJS', '4c: 墨竹亭品牌辦公室 MZTHQ、小辛辣品牌辦公室 SSLHQ、門市照舊', pay);
ok(rows.every((r) => r.acct_store === (r.emp_id.startsWith('HQ-') ? 'HQ' : r.acct_store)), '4d: 打卡帳號所在（acct_store）不受影響，總部帳號仍是 HQ');
const roster = (p) => sb.payStaffRosterBuild_(p, staffAll, maps, stores, org, '2026-11-30').staff.map((s) => s.emp_no).join();
ok(roster('HQ') === 'DZY009' && roster('MZTHQ') === 'DZY901,DZY902' && roster('SSLHQ') === 'DZY903' && roster('MZTJS') === 'DZY904', '4e: 差異清單名單與對照表同口徑', [roster('HQ'), roster('MZTHQ'), roster('SSLHQ'), roster('MZTJS')]);
const ids = sb.payStaffRosterBuild_('MZTHQ', staffAll, maps, stores, org, '2026-11-30').ids;
ok(ids['HQ-02'].pay_store === 'HQ' && ids['HQ-04'].pay_store === 'MZTHQ', '4f: 差異清單 ids 的 pay_store 也走同一支', [ids['HQ-02'], ids['HQ-04']]);
// 呼叫點只剩同一支（防第二套）：原始碼裡 payStoreOfUnit_ 只在 payStoreOfStaffCore_ 內被呼叫
const src = fs.readFileSync(path.join(DIR, 'StaffClock.gs'), 'utf8');
const calls = (src.match(/payStoreOfUnit_\(/g) || []).length;
ok(calls === 2, '4g: payStoreOfUnit_ 只剩定義＋計薪單位函式內各一次（對照表、差異清單都改走 payStoreOfStaff_）', calls);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
