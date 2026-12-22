// node test/unit-unclaimed.mock.test.mjs —— 我的單位顯示「管理系統帳號狀態」＋未開通統計（只改前端；後端 staffUnitList 原本就帶 status）
// 驗：店長看自己單位有 status、未開通計數正確；看不到別單位；回應沒有新個資；staff.add@ 持有者也看得到；前端標籤字樣＝同仁名單。
// 測試骨架照抄 staff-add-ex.mock.test.mjs。⚠ 全部假資料（public repo）。
'use strict';

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(__dirname, '..', 'apps-script', 'platform');
const SRC = ['Auth.gs', 'Users.gs', 'Staff.gs', 'Regions.gs', 'StaffClock.gs', 'Perms.gs', 'PermActions.gs', 'StoreOps.gs', 'ApprovalRoute.gs', 'Approvals.gs', 'Code.gs']
  .map((f) => [f, fs.readFileSync(path.join(DIR, f), 'utf8')]);

let passed = 0;
let failed = 0;
function ok(cond, label, extra) {
  if (cond) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); }
}
const J = (v) => JSON.stringify(v);
const eq = (a, b) => J(a) === J(b);
const keysOf = (o) => Object.keys(o);

// ── GAS 假物件 ───────────────────────────────────────────────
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
  const ss = { getSheetByName: (n) => sheets[n] || null, insertSheet: (n) => { sheets[n] = makeSheet([]); return sheets[n]; } };
  const cache = new Map();
  const props = { HMAC_SECRET: 'fake-hmac-for-storeops-tests' };
  const hooks = { onGet: null, lockCalls: 0 };
  const lockState = { held: false };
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
      getUuid: () => 'fake-uuid-' + (++uuid) + '-' + crypto.randomBytes(4).toString('hex')
    },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = v; } }) },
    CacheService: { getScriptCache: () => ({
      get: (k) => {
        const e = cache.get(k);
        let v = null;
        if (e && !(e.exp && Date.now() > e.exp)) v = e.v;
        if (hooks.onGet) { const h = hooks.onGet; hooks.onGet = null; h(k); }   // 模擬「另一個請求在這個請求 get 與 remove 之間插進來」
        return v;
      },
      put: (k, v, ttl) => cache.set(k, { v, exp: ttl ? Date.now() + ttl * 1000 : null }),
      remove: (k) => cache.delete(k)
    }) },
    ContentService: { MimeType: { JSON: 'JSON' }, createTextOutput: (t) => ({ setMimeType() { return this; }, getContent: () => t }) },
    // 全域鎖假物件：已被持有時 tryLock 回 false（等同等不到鎖）
    LockService: { getScriptLock: () => ({
      tryLock: () => { hooks.lockCalls++; if (lockState.held) return false; lockState.held = true; return true; },
      releaseLock() { lockState.held = false; }
    }) }
  };
  vm.createContext(sandbox);
  SRC.forEach(([f, code]) => vm.runInContext(code, sandbox, { filename: f }));
  return { sb: sandbox, sheets, cache, props, hooks, lockState };
}
function post(sb, action, payload, token) {
  return JSON.parse(sb.doPost({ postData: { contents: JSON.stringify({ action, token: token || '', payload: payload || {} }) } }).getContent());
}

// ── 假資料 ───────────────────────────────────────────────────
const PW = 'fake-storeops-pw-01';
const HASHER = load({ users: [[]], roles: [[]], module_secrets: [[]], login_log: [[]] }).sb;
const SALT = 'salt-storeops';
const SVC = 'fake-store-svc-key-0001';
const USERS_HEAD = ['id', 'username', 'name', 'role', 'node', 'salt', 'hash', 'active', 'created_at', 'last_login_at', 'token_after'];

// 人：[emp, 姓名, unit, dept, title, status, hire, 打卡店, 打卡編號]
const CLK = { 'mzt-lzl': 'mztlzl', '': 'gf', 'mzt-wx': 'gf', 'mzt-gf': 'mztgf', 'mzt-js': 'mztjs', 'mala-gf': 'gf', ck: 'cf', 'mzt-hq': 'hq', 'mala-hq': 'hq', 'dzy-hq': 'hq' };
const BIG = [
  ['DZY001', '店長一', 'mzt-gf', '', 'sm', 'active', '2026-01-05'],
  ['DZY002', '陳小明', 'mzt-gf', '', 'ft', 'active', '2026-02-01'],
  ['DZY003', '李計時', 'mzt-gf', '', 'pt', 'active', '2026-02-02'],
  ['DZY004', '店長二', 'mzt-js', '', 'sm', 'active', '2026-01-06'],
  ['DZY005', '別店計時', 'mzt-js', '', 'pt', 'active', '2026-02-03'],
  ['DZY006', '央廚廠長', 'ck', '', 'fm', 'active', '2026-01-07'],   // 2026-10-20 起央廚不設店長，廠長＝店長同等
  ['DZY007', '央廚計時', 'ck', '', 'pt', 'active', '2026-02-04'],
  ['DZY008', '同店另一店長', 'mzt-gf', '', 'sm', 'active', '2026-01-08'],
  ['DZY010', '墨竹亭總監', 'mzt-hq', '', 'odir', 'active', '2026-01-09'],
  ['DZY011', '墨竹亭區經理', 'mzt-hq', '', 'oam', 'active', '2026-01-10'],   // 品牌辦公室區經理 oam 2026-10-20 停用（舊資料）
  ['DZY012', '墨竹亭督導', 'mzt-hq', '', 'osv', 'active', '2026-01-11'],
  ['DZY013', '墨竹亭行政', 'mzt-hq', '', 'ofs', 'active', '2026-01-12'],
  ['DZY014', '小辛辣總監', 'mala-hq', '', 'odir', 'active', '2026-01-13'],
  ['DZY015', '小辛辣行政', 'mala-hq', '', 'ofs', 'active', '2026-01-14'],
  ['DZY020', '人資主管', 'dzy-hq', 'hr', 'hm', 'active', '2026-01-15'],
  ['DZY021', '人資同仁', 'dzy-hq', 'hr', 'hs', 'active', '2026-01-16'],
  ['DZY022', '財務主管', 'dzy-hq', 'fin', 'hm', 'active', '2026-01-17'],
  ['DZY023', '財務同仁', 'dzy-hq', 'fin', 'hs', 'active', '2026-01-18'],
  ['DZY024', '管理部同仁', 'dzy-hq', 'mgmt', 'hs', 'active', '2026-01-19'],
  ['DZY025', '執行長', 'dzy-hq', 'mgmt', 'ceo', 'active', '2026-01-20'],
  ['DZY026', '總經理', 'dzy-hq', 'mgmt', 'gm', 'active', '2026-01-21'],
  ['DZY027', '董事長', 'dzy-hq', 'mgmt', 'chair', 'active', '2026-01-22'],
  ['DZY030', '已離職店長', 'mzt-gf', '', 'sm', 'disabled', '2026-01-23'],
  ['DZY031', '待審計時', 'mzt-gf', '', 'pt', 'pending', ''],
  ['DZY040', '額外核定人', 'mala-gf', '', 'ft', 'active', '2026-03-01'],
  ['DZY041', '小辛辣計時', 'mala-gf', '', 'pt', 'active', '2026-03-02'],
  ['DZY042', '小辛辣店長', 'mala-gf', '', 'sm', 'active', '2026-03-03']
];
const PERMS_ALL_PILOT = 'ck,dzy-hq,mala-gf,mala-hq,mzt-gf,mzt-hq,mzt-js';

function staffRow(p, idx) {
  const row = new Array(27).fill('');
  row[0] = p[0]; row[1] = p[5] === 'pending' ? '' : 'u' + p[0].slice(3); row[2] = p[1]; row[3] = p[5];
  row[4] = p[2].startsWith('mzt') ? 'mzt' : p[2].startsWith('mala') ? 'mala' : p[2] === 'ck' ? 'ck' : 'dzy';
  row[5] = p[2]; row[6] = p[3]; row[7] = p[4];
  row[19] = '2026-02-0' + ((idx % 8) + 1) + ' 10:00:00';   // confirmed_at
  row[24] = p[6];                                            // hire_date
  return row;
}
function userRow(p) {
  return ['u' + p[0].slice(3), p[0], p[1], 'staff', '', SALT, HASHER.hashPassword_(PW, SALT), p[5] === 'disabled' ? 'FALSE' : 'TRUE', '', '', ''];
}

/** cast：人的清單；opts.admins：[[id, 帳號, 姓名]]；回已建好表、已登入 admin 的 app */
function world(cast, opts) {
  opts = opts || {};
  const admins = opts.admins || [['a001', 'BOSS', '系統管理者']];
  const users = [USERS_HEAD].concat(admins.map((a) => [a[0], a[1], a[2], 'admin', '', SALT, HASHER.hashPassword_(PW, SALT), 'TRUE', '', '', '']))
    .concat(cast.filter((p) => p[5] !== 'pending').map(userRow));
  users.push(['u900', 'HRUSER', '人資帳號', 'hr', '', SALT, HASHER.hashPassword_(PW, SALT), 'TRUE', '', '', '']);
  const app = load({
    users,
    roles: [['role', 'name_zh', 'perms'], ['admin', '系統管理者', '*'], ['staff', '員工', ''], ['hr', '人資', 'platform.staff,platform.self']],
    module_secrets: [['backend_id', 'level', 'secret']],
    login_log: [['at', 'username', 'ip_hash', 'result']]
  });
  app.sb.setupStaff();
  cast.forEach((p, i) => app.sheets.staff._data.push(staffRow(p, i)));
  // 打卡對照：每人一筆 confirmed（打卡編號＝店碼大寫＋流水）
  cast.forEach((p, i) => {
    const eid = CLK[p[2]].toUpperCase() + p[0].slice(3);
    app.sheets.staff_clock._data.push([p[0], CLK[p[2]], eid, 'staff', 'confirmed', 'created', 'TRUE', '', 'tester', '', '']);
  });
  app.props.STORE_SVC_KEY = SVC;
  app.props.STORE_SSO_UNITS = opts.pilot === undefined ? PERMS_ALL_PILOT : opts.pilot;
  app.login = (u) => { const r = post(app.sb, 'login', { username: u, password: PW }); return r.ok ? r.data.token : ''; };
  app.adminTok = app.login(admins[0][1]);
  if (opts.init !== false) post(app.sb, 'permInit', {}, app.adminTok);
  app.who = (sub) => post(app.sb, 'svcStoreWho', { svc_key: SVC, sub });
  app.ident = (sub) => { const r = app.who(sub); return r.ok ? r.data : r; };
  app.people = (sub) => app.ident(sub).att.people;
  app.subs = (sub) => app.people(sub).map((x) => x.sub);
  return app;
}
const has = (arr, x) => arr.indexOf(x) !== -1;

// ── 這支的假人（全部假名）；狀態各一：未開通 unclaimed／待確認 pending／已退回 rejected／已開通 active／已停用 disabled ──
const CAST = [
  ['DZY401', '光復店長', 'mzt-gf', '', 'sm', 'active', '2026-01-03'],
  ['DZY402', '光復正職（有例外）', 'mzt-gf', '', 'ft', 'active', '2026-01-01'],
  ['DZY403', '光復已開通計時', 'mzt-gf', '', 'pt', 'active', '2026-01-02'],
  ['DZY404', '光復未開通甲', 'mzt-gf', '', 'pt', 'unclaimed', '2026-02-01'],
  ['DZY405', '光復待確認乙', 'mzt-gf', '', 'pt', 'pending', '2026-02-02'],
  ['DZY406', '光復已退回丙', 'mzt-gf', '', 'pt', 'rejected', '2026-02-03'],
  ['DZY407', '光復已停用丁', 'mzt-gf', '', 'pt', 'disabled', '2025-12-01'],
  ['DZY408', '金山店長', 'mzt-js', '', 'sm', 'active', '2026-01-04'],
  ['DZY409', '金山未開通戊', 'mzt-js', '', 'pt', 'unclaimed', '2026-02-04'],
  ['DZY410', '光復正職（沒例外）', 'mzt-gf', '', 'ft', 'active', '2026-01-05'],
  ['DZY420', '人資主管', 'dzy-hq', 'hr', 'hm', 'active', '2026-01-20']
];
const PILOT = 'ck,dzy-hq,mala-gf,mala-hq,mzt-gf,mzt-hq,mzt-js';
const WORDS = { unclaimed: '未開通', pending: '待確認', rejected: '已退回', active: '已開通', disabled: '已停用' };

(async () => {
  const app = world(CAST, { pilot: PILOT });
  const { sb } = app;
  app.props.PERMS_ON = '1';
  const tok = {};
  ['DZY401', 'DZY402', 'DZY408', 'DZY410', 'DZY420'].forEach((e) => { tok[e] = app.login(e); });
  const NEW_PII = /phone|birthday|address|passcode|claim|reject_reason|claimed_at|confirmed_at|salt|hash|token/i;
  const piiKeys = (d) => (d.people || []).reduce((a, x) => a.concat(keysOf(x).filter((k) => NEW_PII.test(k))), []);  // 只看欄位名（status 值本身含 unclaimed 字樣不算）

  // ── 1 店長：自己單位、每人都有 status ──
  const m = post(sb, 'staffUnitList', {}, tok.DZY401);
  ok(m.ok && m.data.unit === 'mzt-gf', '1 店長讀得到名單、單位＝光復', m);
  const people = m.data.people;
  const st = (e) => (people.find((x) => x.emp_no === e) || {}).status;
  ok(people.every((x) => typeof x.status === 'string' && x.status !== ''), '1 ★每位都帶 status 欄位');
  ok(st('DZY404') === 'unclaimed' && st('DZY405') === 'pending' && st('DZY406') === 'rejected' && st('DZY403') === 'active' && st('DZY407') === 'disabled', '1 ★五種狀態都正確帶出', people.map((x) => [x.emp_no, x.status]));
  const unopened = people.filter((x) => ['unclaimed', 'pending', 'rejected'].indexOf(x.status) !== -1).map((x) => x.emp_no).sort();
  ok(eq(unopened, ['DZY404', 'DZY405', 'DZY406']), '1 ★未開通計數（未開通＋待確認＋已退回）＝3，已開通與已停用不算', unopened);

  // ── 2 範圍沒放寬：看不到別單位 ──
  ok(!people.some((x) => x.emp_no === 'DZY409' || x.emp_no === 'DZY408' || x.unit !== 'mzt-gf'), '2 ★看不到金山的人（含金山未開通）');
  const js = post(sb, 'staffUnitList', {}, tok.DZY408);
  ok(js.ok && js.data.people.some((x) => x.emp_no === 'DZY409' && x.status === 'unclaimed') && !js.data.people.some((x) => x.unit !== 'mzt-js'), '2 金山店長只看到金山（含自己單位的未開通）');
  ok(post(sb, 'staffUnitList', { unit: 'mzt-js' }, tok.DZY401).data.unit === 'mzt-gf', '2 ★店長硬帶別店 unit 仍忽略、回本店');
  ok(post(sb, 'staffUnitList', {}, tok.DZY410).code === 'no_perm', '2 沒例外的一般正職照舊 no_perm');

  // ── 3 沒有新個資：欄位名單固定、回應文字不含個資字眼 ──
  const KEYS = ['emp_no', 'name', 'status', 'unit', 'unit_name', 'title', 'title_name', 'hire_date', 'last_day', 'can_cancel_leave', 'clocks', 'clock_total', 'clock_stopped', 'clock_job', 'is_self', 'name_diff', 'unit_empty', 'no_home'].sort();
  ok(people.every((x) => eq(keysOf(x).sort(), KEYS)), '3 ★每列欄位＝原有 18 欄（沒多、沒少；status 本來就在）', keysOf(people[0]).sort());
  ok(piiKeys(m.data).length === 0 && !NEW_PII.test(J(keysOf(m.data))), '3 ★回應沒有手機／生日／地址／通行碼／認領內容欄位', piiKeys(m.data));
  ok(!/0912|09\d{8}/.test(J(m.data)), '3 回應沒有手機號碼樣式');

  // ── 4 staff.add@ 持有者（沒有店長身分）也看得到，且不給待審核 ──
  const r0 = post(sb, 'permExSave', { emp_no: 'DZY402', perm: 'staff.add@mzt-gf', mode: 'add', until: '', note: '測試' }, tok.DZY420);
  ok(r0.ok, '4 前置：人資主管給 DZY402 可新增同仁', r0);
  const t2 = app.login('DZY402');
  const ex = post(sb, 'staffUnitList', {}, t2);
  ok(ex.ok && ex.data.unit === 'mzt-gf' && ex.data.people.every((x) => x.unit === 'mzt-gf' && typeof x.status === 'string'), '4 ★staff.add@ 持有者讀得到本店名單、每人有 status', ex);
  ok(eq(ex.data.people.filter((x) => ['unclaimed', 'pending', 'rejected'].indexOf(x.status) !== -1).map((x) => x.emp_no).sort(), ['DZY404', 'DZY405', 'DZY406']), '4 ★持有者看到的未開通同為 3 位');
  ok(!ex.data.people.some((x) => x.emp_no === 'DZY409') && piiKeys(ex.data).length === 0, '4 持有者看不到別店、也沒有新個資');
  const pend = post(sb, 'unitPending', {}, t2);
  ok(!pend.ok || !(pend.data.people || []).length, '4 ★持有者仍不能看待審核名單（不給審核權限）', pend);
  ok(post(sb, 'unitApprove', { emp_no: 'DZY405' }, t2).ok !== true, '4 ★持有者仍不能審核開通');

  // ── 5 前端：標籤字樣＝同仁名單、統計、只看未開通 ──
  const { mountTeam, isUnopened } = await import('../modules/staff-shared/clock-ui.js');
  const listSrc = fs.readFileSync(path.join(__dirname, '..', 'modules', 'staff', 'views', 'list.js'), 'utf8');
  // 2026-12-22 同仁名單改版：只標異常——未開通＝「還沒開通」、待確認、已退回、停用＝「停用・M/D 離職」；已開通不再畫標籤，篩選標籤寫「已開通／還沒開通／已停用」
  const WORDS_NEW = { unclaimed: '還沒開通', pending: '待確認', rejected: '已退回' };
  for (const k of keysOf(WORDS_NEW)) ok(listSrc.includes('>' + WORDS_NEW[k] + '</span>'), `5 同仁名單字樣：${k}＝${WORDS_NEW[k]}（前端沿用此字樣）`);
  ok(/\['active', '已開通'\]/.test(listSrc) && /\['disabled', '已停用'\]/.test(listSrc) && /\['notopen', '還沒開通'\]/.test(listSrc), '5 同仁名單篩選標籤：已開通／還沒開通／已停用');
  const mkEl = () => ({ innerHTML: '', _l: {}, addEventListener(t, f) { this._l[t] = f; }, removeEventListener() {} });
  const mkCtx = (ppl, extra) => ({ params: {}, ui: {}, fmt: {}, api: { call: async (mod, a) => {
    if (a === 'staffUnitList') return { ok: true, data: Object.assign({ people: ppl, unit: 'u-gf', unit_name: '新竹光復' }, extra || {}) };
    if (a === 'orgOptions') return { ok: true, data: { brands: [], units: [{ code: 'u-gf', name: '新竹光復' }, { code: 'u-hq', name: '總部' }], depts: [], titles: [] } };
    return { ok: true, data: { outbox_failed: [] } };
  } } });
  const P = (e, name, status, unit) => ({ emp_no: e, name, status, unit: unit || 'u-gf', unit_name: '新竹光復', title_name: '計時', clocks: [], clock_total: 0, clock_stopped: 0 });
  const wait = () => new Promise((r) => setTimeout(r, 20));
  const click = (el, act, extra) => el._l.click({ target: { closest: () => ({ getAttribute: (k) => (k === 'data-act' ? act : (extra && extra[k] !== undefined ? extra[k] : null)) }) } });
  const nRows = (h) => (h.match(/data-role="team-row"/g) || []).length;
  const tagOf = (h, e) => { const row = h.split('data-role="team-row"').find((x) => x.includes(`data-emp="${e}"`)) || ''; const mm = row.match(/data-role="acct-tag" data-status="(\w+)">([^<]+)</); return mm ? mm[1] + ':' + mm[2] : ''; };
  // 2026-12-22 我的單位改一人一列：上面是帶數字的標籤（在職／還沒開通／已離職，可點），狀態只標不正常的（已開通、在職不寫），
  //   「還沒開通」人數的算法不變（未開通＋待確認＋已退回，已停用不算）；原本的統計列改成點「還沒開通」標籤後出現的一行說明（字樣不變）
  const plist = [P('A1', '甲', 'active'), P('A2', '乙', 'unclaimed'), P('A3', '丙', 'pending'), P('A4', '丁', 'rejected'), P('A5', '戊', 'disabled'), P('A6', '己', 'unclaimed')];
  {
    const el = mkEl();
    const stop = mountTeam(el, { ctx: mkCtx(plist), mod: 'me', viewer: { isHq: false, isLead: true } });
    await wait();
    const h = el.innerHTML;
    ok(/在職 5</.test(h) && /還沒開通 4</.test(h) && /已離職 1</.test(h), '5 ★上方標籤帶數字：在職 5、還沒開通 4（2 未開通＋1 待確認＋1 已退回）、已離職 1', h.slice(0, 600));
    ok(tagOf(h, 'A1') === '' && tagOf(h, 'A2') === 'unclaimed:還沒開通' && tagOf(h, 'A3') === 'pending:待確認' && tagOf(h, 'A4') === 'rejected:已退回', '5 ★只標不正常的：已開通不寫標籤，其餘字樣同同仁名單', [tagOf(h, 'A1'), tagOf(h, 'A2'), tagOf(h, 'A3'), tagOf(h, 'A4')]);
    ok(!/>已開通</.test(h) && !/>在職</.test(h.split('<tbody')[1] || ''), '5 ★列上不再寫「已開通」「在職」');
    ok(nRows(h) === 5 && !/data-emp="A5"/.test(h) && !/本單位 \d+ 位未開通/.test(h), '5 預設「在職」列 5 人（已離職的不列）、統計說明列先不出現');
    click(el, 'seg', { 'data-seg': 'unopened' }); await wait();
    const h2 = el.innerHTML;
    ok(/本單位 4 位未開通/.test(h2) && /未開通 2・待確認 1・已退回 1/.test(h2), '5 ★點「還沒開通」：說明「本單位 4 位未開通（… 未開通 2・待確認 1・已退回 1）」，算法同改版前');
    ok(nRows(h2) === 4 && !/data-emp="A1"/.test(h2) && !/data-emp="A5"/.test(h2), '5 ★只剩 4 位（已開通、已停用藏起來）');
    ok(/還沒開通 4</.test(h2), '5 切換標籤時人數不變（以單位為準）');
    click(el, 'seg', { 'data-seg': 'left' }); await wait();
    const h3 = el.innerHTML;
    ok(nRows(h3) === 1 && /data-emp="A5"/.test(h3) && tagOf(h3, 'A5') === 'disabled:停用', '5 ★「已離職」只列 A5，標「停用」');
    click(el, 'seg', { 'data-seg': 'work' }); await wait();
    ok(nRows(el.innerHTML) === 5, '5 再按「在職」回 5 人');
    if (typeof stop === 'function') stop();
  }
  {
    const el = mkEl();
    const stop = mountTeam(el, { ctx: mkCtx([P('B1', '甲', 'active'), P('B2', '乙', 'disabled')]), mod: 'me', viewer: { isHq: false, isLead: true } });
    await wait();
    ok(!/unopened-bar|位未開通|還沒開通/.test(el.innerHTML) && nRows(el.innerHTML) === 1 && tagOf(el.innerHTML, 'B1') === '', '5 ★N=0 不顯示「還沒開通」標籤與說明列，已開通的人不標狀態');
    if (typeof stop === 'function') stop();
  }
  {
    const el = mkEl();
    const stop = mountTeam(el, { ctx: mkCtx([P('C1', '甲', 'unclaimed')]), mod: 'me', viewer: { isHq: false, isLead: true } });
    await wait();
    ok(/還沒開通 1</.test(el.innerHTML), '5 1 位也算');
    if (typeof stop === 'function') stop();
  }
  {  // 總部全部單位：統計跟著單位篩選
    const el = mkEl();
    const ppl = [P('D1', '甲', 'unclaimed', 'u-gf'), P('D2', '乙', 'unclaimed', 'u-hq'), P('D3', '丙', 'pending', 'u-hq')];
    const ctx = mkCtx(ppl, { unit: '', unit_name: '' });
    const stop = mountTeam(el, { ctx, mod: 'me', viewer: { isHq: true, isLead: false } });
    await wait();
    click(el, 'seg', { 'data-seg': 'unopened' });
    ok(/目前列出的 3 位未開通/.test(el.innerHTML), '5 總部全部單位：「目前列出的 3 位未開通」');
    el._l.change({ target: { getAttribute: (k) => (k === 'data-role' ? 'unit-filter' : null), value: 'u-hq' } });
    ok(/目前列出的 2 位未開通/.test(el.innerHTML), '5 選單位後統計跟著變（2 位）');
    if (typeof stop === 'function') stop();
  }
  ok(isUnopened({ status: 'unclaimed' }) && isUnopened({ status: 'pending' }) && isUnopened({ status: 'rejected' }) && !isUnopened({ status: 'active' }) && !isUnopened({ status: 'disabled' }) && !isUnopened({}), '5 isUnopened：三種算、已開通／已停用／沒帶 status 不算');
  {  // 前端不寫新個資：clock-ui 的名單畫面不讀 phone／birthday／address
    const src = fs.readFileSync(path.join(__dirname, '..', 'modules', 'staff-shared', 'clock-ui.js'), 'utf8');
    const team = src.slice(src.indexOf('export function mountTeam'));
    ok(!/\.phone|\.birthday|\.address|passcode|claimed_at/.test(team), '5 我的單位畫面程式沒用到手機／生日／地址／認領欄位');
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
