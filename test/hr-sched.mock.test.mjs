// node test/hr-sched.mock.test.mjs —— 人資部同仁排所有單位的班（2026-12-06 主管定案；契約 rules.hr_sched、responses.ident_hr_sched）
// 測試骨架照抄 sched-admin-ex.mock.test.mjs（vm 載 .gs、world()、走 doPost 的 action）。
// ⚠ 所有姓名、編號、金鑰都是假資料（dzy 是 public repo，不得出現真實同仁資料）。


'use strict';

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';


const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(__dirname, '..', 'apps-script', 'platform');
const SRC = ['Auth.gs', 'Users.gs', 'Staff.gs', 'Regions.gs', 'StaffClock.gs', 'Perms.gs', 'PermActions.gs', 'StoreOps.gs', 'ApprovalRoute.gs', 'Approvals.gs', 'EvalCalc.gs', 'Eval.gs', 'Code.gs']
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
const FIX = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'dzy-store-contract-v2.json'), 'utf8'));

// ── 這支的假人（全部假名、假編號） ──
const CAST = [
  ['DZY301', '人資主管', 'dzy-hq', 'hr', 'hm', 'active', '2026-01-01'],
  ['DZY302', '人資同仁甲', 'dzy-hq', 'hr', 'hs', 'active', '2026-01-02'],     // 有 hq 打卡對照
  ['DZY303', '人資同仁乙', 'dzy-hq', 'hr', 'hs', 'active', '2026-01-03'],     // 沒有任何打卡對照（原本沒有排班選單）
  ['DZY304', '財務同仁無對照', 'dzy-hq', 'fin', 'hs', 'active', '2026-01-04'],
  ['DZY305', '財務同仁', 'dzy-hq', 'fin', 'hs', 'active', '2026-01-05'],
  ['DZY306', '光復店長', 'mzt-gf', '', 'sm', 'active', '2026-01-06'],
  ['DZY307', '光復計時', 'mzt-gf', '', 'pt', 'active', '2026-01-07'],
  ['DZY308', '墨竹亭總監', 'mzt-hq', '', 'odir', 'active', '2026-01-08'],
  ['DZY309', '央廚廠長', 'ck', '', 'fm', 'active', '2026-01-09'],
  ['DZY310', '資訊同仁', 'dzy-hq', 'it', 'hs', 'active', '2026-01-10'],
  ['DZY311', '人資已離職', 'dzy-hq', 'hr', 'hs', 'disabled', '2026-01-11'],
  ['DZY312', '金山計時', 'mzt-js', '', 'pt', 'active', '2026-01-12'],
  ['DZY313', '財務主管', 'dzy-hq', 'fin', 'hm', 'active', '2026-01-13']
];
const PILOT = 'ck,dzy-hq,mala-gf,mala-hq,mzt-gf,mzt-hq,mzt-js';
const NO_CLOCK = ['DZY303', 'DZY304'];

function setup(opts) {
  const app = world(CAST, Object.assign({ pilot: PILOT }, opts || {}));
  const { sb, sheets } = app;
  app.props.PERMS_ON = '1';
  const scd = sheets.staff_clock._data;
  for (let i = scd.length - 1; i > 0; i--) if (NO_CLOCK.indexOf(scd[i][0]) !== -1) scd.splice(i, 1);
  sheets.module_secrets._data.push(['schedule', 'read', 'fake-sched-read-0001'], ['attendance', 'read', 'fake-att-read-0001']);
  app.perms = (emp) => { const r = post(sb, 'login', { username: emp, password: PW }); return r.ok ? r.data.perms : null; };
  app.sched = (emp) => { const p = app.perms(emp); return !!p && has(p, 'platform.sched'); };
  app.row = (emp) => sheets.staff._data.find((r) => r[0] === emp);
  app.ex = (tok, emp, perm) => { const r = post(sb, 'permExSave', { emp_no: emp, perm, mode: 'add', until: '', note: '測試' }, tok); sb.permActingReset_(); return r; };
  return app;
}
const ACTIVE = CAST.filter((p) => p[5] === 'active').map((p) => p[0]);
const HR_STAFF = ['DZY302', 'DZY303'];
const NOT_HR = ACTIVE.filter((e) => e !== 'DZY301' && HR_STAFF.indexOf(e) === -1);
const dropHr = (id) => { if (!id || typeof id !== 'object') return id; const { hr_sched: _x, ...rest } = id; return rest; };

// ============================================================
// 1. 純函式 stfIsHrStaff_／stfIsHrHead_（主要部門 hr、在職；兼任部門不算）
// ============================================================
(() => {
  const { sb } = setup();
  const P = (status, dept, title) => ({ status, dept, title });
  ok(sb.stfIsHrStaff_(P('active', 'hr', 'hs')) === true && sb.stfIsHrStaff_(P('active', 'hr', 'hm')) === true && sb.stfIsHrStaff_(P('active', 'hr', '')) === true, '1 ★人資部在職（同仁、主管、職稱空）＝人資部同仁');
  ok(sb.stfIsHrStaff_(P('disabled', 'hr', 'hs')) === false && sb.stfIsHrStaff_(P('pending', 'hr', 'hs')) === false, '1 ★停用、待審 → 不算');
  ok(sb.stfIsHrStaff_(P('active', 'fin', 'hs')) === false && sb.stfIsHrStaff_(P('active', '', 'sm')) === false && sb.stfIsHrStaff_(null) === false, '1 ★別部門、門市、空 → 不算');
  ok(sb.stfIsHrStaff_(P('active', ' hr ', 'hs')) === true, '1 前後空白照 stfStr_ 去掉（同 stfIsHrHead_ 舊行為）');
  // 人資主管真值表不變
  const cases = [[P('active', 'hr', 'hm'), true], [P('active', 'hr', 'hs'), false], [P('active', 'fin', 'hm'), false], [P('disabled', 'hr', 'hm'), false], [null, false], [P('active', 'hr', 'HM'), false]];
  ok(cases.every(([p, want]) => sb.stfIsHrHead_(p) === want), '1 ★stfIsHrHead_ 真值表不變（只有 在職＋hr＋hm）');
})();

// ============================================================
// 2. 衍生權限 platform.sched（storeSchedGate_）
// ============================================================
(() => {
  const app = setup();
  const { sb } = app;
  ok(app.sched('DZY303'), '2 ★人資同仁（沒有任何打卡對照）有 platform.sched', app.perms('DZY303'));
  ok(app.sched('DZY302') && app.sched('DZY301'), '2 人資同仁（有對照）、人資主管有');
  ok(!app.sched('DZY304'), '2 ★非人資的總部同仁沒有對照 → 照舊沒有（財務同仁）');
  ok(app.sched('DZY305') && app.sched('DZY310'), '2 非人資的總部同仁有 hq 對照 → 照舊有（總部自填）');
  ok(!app.sched('DZY307') && !app.sched('DZY312'), '2 ★門市計時照舊沒有');
  ok(app.sched('DZY306') && app.sched('DZY309') && app.sched('DZY308'), '2 店長、廠長、總監照舊有');
  ok(sb.storeSchedGate_(app.row('DZY311')) === false && app.perms('DZY311') === null, '2 ★離職的人資同仁：閘門 false、登入擋');
  // 兼任部門是人資不算（主要部門財務）
  const extra = sb.stfReadExtraMap_ ? 1 : 0;
  ok(extra === 1, '2 前置：stfReadExtraMap_ 存在');
  ok(sb.storeSchedGate_(app.row('DZY304')) === false, '2 主要部門不是 hr → false（閘門只看主要部門）');
  // 試點空 → 全部沒有
  app.props.STORE_SSO_UNITS = '';
  ok(!app.sched('DZY303') && !app.sched('DZY302') && !app.sched('DZY301'), '2 ★試點（STORE_SSO_UNITS）空：人資同仁、人資主管都沒有');
  app.props.STORE_SSO_UNITS = PILOT;
  // 代轉授權：schedule 的 schedAlerts 放行；attendance 的 attAlerts 仍擋（沒有 platform.att）
  const tok = app.login('DZY303');
  const s1 = sb.proxyAuthorize_(tok, 'schedule', 'schedAlerts');
  ok(s1.ok === true && s1.subject === 'DZY303', '2 ★代轉 schedule/schedAlerts 放行（subject＝本人）', s1);
  const a1 = sb.proxyAuthorize_(tok, 'attendance', 'attAlerts');
  ok(a1.ok === false && a1.code === 'FORBIDDEN', '2 ★代轉 attendance/attAlerts 擋（考勤管理沒開）', a1);
})();

// ============================================================
// 3. ident.hr_sched
// ============================================================
(() => {
  const app = setup();
  const id = (e) => app.ident(e);
  ok(HR_STAFF.every((e) => id(e).hr_sched === true && id(e).hr_head === false), '3 ★人資同仁：hr_sched=true、hr_head 仍 false');
  ok(id('DZY301').hr_sched === true && id('DZY301').hr_head === true, '3 人資主管：hr_sched=true、hr_head=true');
  ok(NOT_HR.every((e) => id(e).hr_sched === false), '3 ★非人資部（財務、資訊、門市、總監、廠長、財務主管）：hr_sched=false', NOT_HR.map((e) => [e, id(e).hr_sched]));
  ok(id('U:a001').hr_sched === false, '3 admin（沒有同仁編號）：hr_sched=false');
  ok(eq(id('DZY311'), { sub: 'DZY311', active: false }), '3 離職：整份 inactive（沒有 hr_sched）');
  ok(keysOf(id('DZY302')).slice(-4).join() === 'own_clocks,hr_sched,ops_units,ops_view_units', '3 hr_sched 接在 own_clocks 之後（後面只有 2026-12-24 的 ops_units／ops_view_units，同契約）');
  app.props.STORE_SSO_UNITS = '';
  ok(id('DZY302').hr_sched === true && eq(id('DZY302').pilot_units, []), '3 試點空：hr_sched 照算，但 pilot_units 空（營運系統一家都進不去）');
})();

// ============================================================
// 4. 除了 hr_sched 與 platform.sched，其他一律不變（同一個沙盒：把 stfIsHrStaff_ 換回「只有人資主管」當舊版對照）
// ============================================================
(() => {
  const app = setup();
  const { sb } = app;
  const realFn = sb.stfIsHrStaff_;
  const subs = ACTIVE.concat(['U:a001', 'DZY311', 'DZY999']);
  const snap = () => {
    const o = {};
    subs.forEach((e) => { o[e] = { ident: dropHr(app.ident(e)), perms: (app.perms(e) || []).filter((p) => p !== 'platform.sched').sort(), sched: app.sched(e) }; });
    return o;
  };
  const now = snap();
  sb.stfIsHrStaff_ = function (p) { return realFn(p) && String(p.title).trim() === 'hm'; };   // 舊版：只有人資主管
  sb.permActingReset_();
  const old = snap();
  sb.stfIsHrStaff_ = realFn;
  sb.permActingReset_();
  const diffIdent = subs.filter((e) => !eq(now[e].ident, old[e].ident));
  ok(diffIdent.length === 0, '4 ★全員 ident（拿掉 hr_sched 後）跟舊版逐欄相同：units_managed、void_units、att 五份名單、self、sched_units…', diffIdent.map((e) => [e, now[e].ident, old[e].ident]));
  const diffPerm = subs.filter((e) => !eq(now[e].perms, old[e].perms));
  ok(diffPerm.length === 0, '4 ★全員登入權限（不看 platform.sched）跟舊版相同：沒多 platform.permmap／platform.att／platform.eval-admin／att.void…', diffPerm.map((e) => [e, now[e].perms, old[e].perms]));
  const diffSched = subs.filter((e) => now[e].sched !== old[e].sched);
  ok(eq(diffSched, ['DZY303']), '4 ★platform.sched 只有「人資同仁、原本沒有對照」的 DZY303 從無到有，其他人不變', diffSched);
})();

// ============================================================
// 5. 反向：人資同仁仍沒有人資主管的其他能力
// ============================================================
(() => {
  const app = setup();
  const { sb } = app;
  const tok = app.login('DZY303');
  const p = app.perms('DZY303');
  ['platform.permmap', 'platform.att', 'platform.eval-admin', 'att.void', 'att.extra', 'store.void', 'platform.storeops', '*'].forEach((c) => ok(!has(p, c), '5 ★人資同仁登入權限沒有 ' + c));
  const id = app.ident('DZY303');
  ok(eq(id.units_managed, []) && eq(id.void_units, []), '5 ★ident 沒有管理門市、沒有作廢門市');
  ok(eq(id.att.people, []) && eq(id.att.req_people, []) && eq(id.att.void_hours, []) && eq(id.att.void_req, []) && eq(id.att.view_people, []), '5 ★ident 考勤五份名單全空（不能核定、不能作廢、不能看考勤）', id.att);
  ok(app.ident('DZY301').att.people.length > 0, '5 對照：人資主管的核定名單不是空的');
  ok(eq(id.sched_units, []) && id.sched_hq_shift === false, '5 sched_units／sched_hq_shift 不變（[]／false）');
  // 個別例外（可指派的例外 STORE_HR_GRANTABLE、兼任店長、排班管理（指定門市））一律不能設
  ['att.void', 'att.extra', 'store.void', 'platform.bulletin', 'store.sm@mzt-gf', 'sched.admin@mzt-gf', 'att.view@mzt-gf'].forEach((c) => {
    const r = app.ex(tok, 'DZY307', c);
    ok(r.ok === false && r.code === 'no_perm', '5 ★人資同仁不能設個別例外 ' + c, r);
  });
  const ml = post(sb, 'permExList', {}, tok);
  ok(ml.ok === false, '5 ★人資同仁不能讀個別例外清單（permExList）', ml);
  const mg = post(sb, 'permMapGet', {}, tok);
  ok(mg.ok === false, '5 ★人資同仁不能讀權限設定（permMapGet）', mg);
  const ms = post(sb, 'permMapSave', { rules: [] }, tok);
  ok(ms.ok === false, '5 ★人資同仁不能存權限設定（permMapSave）', ms);
  ok(sb.STORE_HR_GRANTABLE.join() === 'store.void,att.extra,att.void,platform.bulletin', '5 STORE_HR_GRANTABLE 不變');
})();

// ============================================================
// 6. 契約 fixture：responses.ident_hr_sched 整份逐欄相同、ident_director 多 hr_sched=false、rules.hr_sched 有說明
// ============================================================
(() => {
  const app0 = world([['DZY063', '吳人資', 'dzy-hq', 'hr', 'hs', 'active', '2026-01-01']], { pilot: 'ck,dzy-hq,mzt-gf,mzt-hq,mzt-js' });
  app0.sheets.staff_clock._data.length = 1;
  app0.sheets.staff_clock._data.push(['DZY063', 'hq', 'HQ03', 'staff', 'confirmed', 'created', 'TRUE', '', '', '', '']);
  const fx = FIX.responses.ident_hr_sched && FIX.responses.ident_hr_sched.data;
  const got = app0.ident('DZY063');
  if (process.env.PRINT_FX) console.log(JSON.stringify(got, null, 2));
  ok(eq(got, fx), '6 ★契約 ident_hr_sched：整份逐欄相同（含欄位順序）', { got, want: fx });
  ok(FIX.responses.ident_hr_sched && FIX.responses.ident_hr_sched.ok === true && typeof FIX.rules.hr_sched === 'string' && FIX.rules.hr_sched.length > 20, '6 契約信封 {ok:true,data}、rules.hr_sched 有說明');
  ok(FIX.responses.ident_director.data.hr_sched === false && keysOf(FIX.responses.ident_director.data).slice(-3)[0] === 'hr_sched', '6 契約 ident_director 有 hr_sched=false');
})();

// ============================================================
// 7. 2026-12-25 主管指示：「人資同仁跟總監跟管理部要人資六個功能全開」——人資部、管理部（全部職稱，主要或兼任）排所有單位的班（stfIsSchedAll_）
//    白話：hr_sched／排班選單＝在職，且主要部門或兼任部門是 hr 或 mgmt（任何職稱，含董事長／執行長／總經理）。
//    手算：管理同仁→true、管理總監→true、資訊同仁兼任管理部同仁→true、主要部門管理部的執行長／董事長／總經理→true、
//          執行長（管理部）兼任人資總監→true、資訊同仁兼任人資部同仁→true（兼任人資部改成也算）、
//          主要部門資訊部又沒兼任的執行長（假設組合）→false、財務同仁→false、門市→false、離職→false
// ============================================================
(() => {
  const CAST2 = [
    ['DZY401', '管理同仁', 'dzy-hq', 'mgmt', 'hs', 'active', '2026-01-01'],
    ['DZY402', '管理總監', 'dzy-hq', 'mgmt', 'hm', 'active', '2026-01-02'],       // 沒有打卡對照
    ['DZY403', '兼任管理同仁', 'dzy-hq', 'it', 'hs', 'active', '2026-01-03'],     // 沒有打卡對照；兼任 mgmt:hs
    ['DZY404', '管理部執行長', 'dzy-hq', 'mgmt', 'ceo', 'active', '2026-01-04'],  // 沒有打卡對照
    ['DZY405', '管理部董事長', 'dzy-hq', 'mgmt', 'chair', 'active', '2026-01-05'],
    ['DZY406', '兼任人資同仁', 'dzy-hq', 'it', 'hs', 'active', '2026-01-06'],     // 沒有打卡對照；兼任 hr:hs
    ['DZY407', '財務同仁二', 'dzy-hq', 'fin', 'hs', 'active', '2026-01-07'],      // 沒有打卡對照
    ['DZY408', '光復店長二', 'mzt-gf', '', 'sm', 'active', '2026-01-08'],
    ['DZY409', '光復計時二', 'mzt-gf', '', 'pt', 'active', '2026-01-09'],
    ['DZY410', '管理同仁離職', 'dzy-hq', 'mgmt', 'hs', 'disabled', '2026-01-10'],
    ['DZY411', '管理部總經理', 'dzy-hq', 'mgmt', 'gm', 'active', '2026-01-11'],
    ['DZY412', '執行長兼人資總監', 'dzy-hq', 'mgmt', 'ceo', 'active', '2026-01-12'],   // 兼任 hr:hm
    ['DZY413', '資訊部執行長假設', 'dzy-hq', 'it', 'ceo', 'active', '2026-01-13']      // 沒有打卡對照；沒兼任（假設組合）
  ];
  const app = world(CAST2, { pilot: PILOT });
  const { sb, sheets } = app;
  app.props.PERMS_ON = '1';
  const noClock = ['DZY402', 'DZY403', 'DZY404', 'DZY406', 'DZY407', 'DZY413'];
  const scd = sheets.staff_clock._data;
  for (let i = scd.length - 1; i > 0; i--) if (noClock.indexOf(scd[i][0]) !== -1) scd.splice(i, 1);
  const setExtra = (emp, list) => { const r = post(sb, 'staffEdit', { emp_no: emp, extra_depts: list }, app.adminTok); sb.permActingReset_(); return r; };
  ok(setExtra('DZY403', [{ dept: 'mgmt', title: 'hs' }]).ok && setExtra('DZY406', [{ dept: 'hr', title: 'hs' }]).ok && setExtra('DZY412', [{ dept: 'hr', title: 'hm' }]).ok, '7 前置：兼任欄（mgmt:hs、hr:hs、hr:hm）');
  const perms = (emp) => { const r = post(sb, 'login', { username: emp, password: PW }); return r.ok ? r.data.perms : null; };
  const sched = (emp) => { const p = perms(emp); return !!p && has(p, 'platform.sched'); };
  const YES = ['DZY401', 'DZY402', 'DZY403', 'DZY404', 'DZY405', 'DZY406', 'DZY411', 'DZY412'];
  const NO = ['DZY407', 'DZY408', 'DZY409', 'DZY413'];
  ok(YES.every((e) => app.ident(e).hr_sched === true), '7 ★管理同仁、管理總監、兼任管理部、管理部的執行長／董事長／總經理、兼任人資部（同仁、總監）：ident.hr_sched=true', YES.map((e) => [e, app.ident(e).hr_sched]));
  ok(NO.every((e) => app.ident(e).hr_sched === false), '7 ★財務、門市、主要部門資訊部又沒兼任的執行長（假設組合）：hr_sched=false', NO.map((e) => [e, app.ident(e).hr_sched]));
  ok(YES.every((e) => app.ident(e).hr_head === false), '7 ★兼任人資總監、管理部仍不是人資主管（hr_head=false；人資主管只認主要部門 hr 的總監）');
  ok(YES.every((e) => sched(e)), '7 ★YES 全員都有排班選單 platform.sched（含沒有打卡對照的管理總監、兼任管理同仁、執行長、兼任人資同仁）', YES.map((e) => [e, sched(e)]));
  ok(!sched('DZY407') && !sched('DZY413'), '7 ★財務同仁、資訊部執行長（假設組合；都沒有打卡對照）照舊沒有排班選單');
  ok(sb.storeSchedGate_(sheets.staff._data.find((r) => r[0] === 'DZY410')) === false && app.ident('DZY410').active === false, '7 離職的管理同仁：閘門 false、ident inactive');
  // 高層（ceo／gm／chair）本來就因職稱有管理門市、考勤名單等（跟這次無關，下面「跟舊版相同」逐欄驗）；這兩條只驗部門同仁／總監
  const STAFF_YES = ['DZY401', 'DZY402', 'DZY403', 'DZY406'];
  ok(STAFF_YES.every((e) => { const id = app.ident(e); return eq(id.units_managed, []) && eq(id.void_units, []) && eq(id.att.people, []) && eq(id.att.req_people, []); }), '7 ★只多排班：管理同仁／總監、兼任同仁沒有管理門市、作廢門市、考勤核定名單', STAFF_YES.map((e) => [e, app.ident(e).units_managed, app.ident(e).att.people.length]));
  ok(STAFF_YES.every((e) => ['att.void', 'platform.permmap', 'store.void'].every((c) => !has(perms(e) || [], c))) && ['DZY401', 'DZY403', 'DZY406'].every((e) => !has(perms(e) || [], 'platform.att')), '7 ★登入權限沒有因此多 att.void／permmap／store.void；管理同仁、兼任管理同仁、兼任人資同仁沒有考勤管理', STAFF_YES.map((e) => [e, perms(e)]));
  // 除了 hr_sched 與 platform.sched，其他一律跟舊版（只認主要部門人資部）相同
  const subs = CAST2.map((p) => p[0]);
  const snap = () => { const o = {}; subs.forEach((e) => { o[e] = { ident: dropHr(app.ident(e)), perms: (perms(e) || []).filter((p) => p !== 'platform.sched').sort(), sched: sched(e), hr: app.ident(e).hr_sched }; }); return o; };
  const now = snap();
  const realFn = sb.stfIsSchedAll_;
  sb.stfIsSchedAll_ = function (p) { return sb.stfIsHrStaff_(p); };   // 舊版：只有主要部門人資部
  sb.permActingReset_();
  const old = snap();
  sb.stfIsSchedAll_ = realFn;
  sb.permActingReset_();
  ok(subs.every((e) => eq(now[e].ident, old[e].ident) && eq(now[e].perms, old[e].perms)), '7 ★全員 ident（拿掉 hr_sched）與登入權限（不看 platform.sched）跟舊版相同', subs.filter((e) => !eq(now[e], old[e])));
  ok(eq(subs.filter((e) => now[e].hr !== old[e].hr), YES), '7 ★hr_sched 只有 YES 八位從 false 變 true', subs.map((e) => [e, old[e].hr, now[e].hr]));
  const gained = subs.filter((e) => now[e].sched !== old[e].sched);
  ok(gained.every((e) => noClock.indexOf(e) !== -1 && YES.indexOf(e) !== -1 && now[e].sched === true) && gained.indexOf('DZY403') !== -1 && gained.indexOf('DZY406') !== -1, '7 ★排班選單從無到有的只會是 YES 裡「沒有打卡對照」的人（兼任管理同仁、兼任人資同仁一定在內）', subs.map((e) => [e, old[e].sched, now[e].sched]));
  const P = (status, dept, title, extra) => ({ status, dept, title, extra });
  ok(['hs', 'hm', 'ceo', 'gm', 'chair'].every((t) => sb.stfIsSchedAll_(P('active', 'mgmt', t)) && sb.stfIsSchedAll_(P('active', 'hr', t))) && sb.stfIsSchedAll_(P('active', 'it', 'hm', ['mgmt:hm'])) && sb.stfIsSchedAll_(P('active', 'it', 'hs', ['mgmt'])) && sb.stfIsSchedAll_(P('active', 'it', 'hs', ['hr:hs'])) && sb.stfIsSchedAll_(P('active', 'mgmt', 'ceo', ['hr:hm'])) && sb.stfIsSchedAll_(P('active', '', 'ceo', ['hr'])), '7 stfIsSchedAll_：人資部／管理部任何職稱、兼任 hr 或 mgmt（含舊格式只寫代碼）→ true');
  ok(!sb.stfIsSchedAll_(P('active', 'it', 'ceo')) && !sb.stfIsSchedAll_(P('active', '', 'chair')) && !sb.stfIsSchedAll_(P('active', 'fin', 'hs', ['fin:hm'])) && !sb.stfIsSchedAll_(P('active', 'it', 'hs', ['ck'])) && !sb.stfIsSchedAll_(P('disabled', 'mgmt', 'hs')) && !sb.stfIsSchedAll_(P('disabled', 'it', 'hs', ['mgmt:hs'])) && !sb.stfIsSchedAll_(null), '7 stfIsSchedAll_：別部門又沒兼任 hr／mgmt、兼任中央工廠、停用、空 → false');
  // 兼任身分要有效（Codex B4；跟薪酬同一支 permExtraRoleOk_）：部門停用、職稱停用 → 不算
  const ORGX = (o) => ({ dept: Object.assign({ hr: { active: true, parent: 'dzy-hq' }, mgmt: { active: true, parent: 'dzy-hq' }, it: { active: true, parent: 'dzy-hq' } }, o.dept || {}),
    title: Object.assign({ hs: { active: true, parent: 'hq' }, hm: { active: true, parent: 'hq' }, ceo: { active: true, parent: 'hq' } }, o.title || {}) });
  ok(sb.stfIsSchedAll_(P('active', 'it', 'hs', ['mgmt:hs']), ORGX({})) && sb.stfIsSchedAll_(P('active', 'it', 'hs', ['hr:hm']), ORGX({})) && sb.stfIsSchedAll_(P('active', 'mgmt', 'ceo'), ORGX({})), '7 前置：組織全部啟用時兼任 mgmt:hs、hr:hm、主要部門管理部 → true');
  ok(!sb.stfIsSchedAll_(P('active', 'it', 'hs', ['mgmt:hs']), ORGX({ dept: { mgmt: { active: false } } })), '7 ★兼任到已停用的管理部 → false', null);
  ok(!sb.stfIsSchedAll_(P('active', 'it', 'hs', ['hr:hs']), ORGX({ dept: { hr: { active: false } } })), '7 ★兼任到已停用的人資部 → false');
  ok(!sb.stfIsSchedAll_(P('active', 'it', 'hs', ['hr:hm']), ORGX({ title: { hm: { active: false, parent: 'hq' } } })), '7 ★兼任職稱（總監）已停用 → false');
  ok(!sb.stfIsSchedAll_(P('active', 'it', 'hs', ['mgmt:hs']), ORGX({ title: { hs: { active: true, parent: 'store' } } })), '7 兼任職稱不屬總部階梯 → false');
  ok(!sb.stfIsSchedAll_(P('active', 'mgmt', 'ceo'), ORGX({ dept: { mgmt: { active: false } } })), '7 主要部門管理部已停用 → false（同 permCompute_ 的部門檢查）');
  ok(!sb.stfIsSchedAll_(P('active', 'it', 'hs', ['mgmt:hs']), { dept: {}, title: {} }), '7 組織查不到該部門 → false');
  // 端到端：組織表把管理部／人資部停用 → 兼任的人 ident.hr_sched 與排班選單跟著拿掉
  const orgRow = (code) => sheets.org._data.find((r) => r[0] === 'dept' && r[1] === code);
  ok(!!orgRow('mgmt') && !!orgRow('hr'), '7 前置：假組織表有管理部、人資部');
  const oldM = orgRow('mgmt')[7];
  orgRow('mgmt')[7] = 'FALSE'; sb.permActingReset_();
  ok(app.ident('DZY403').hr_sched === false && !sched('DZY403') && app.ident('DZY406').hr_sched === true, '7 ★管理部停用：兼任管理同仁（沒有打卡對照）hr_sched=false、沒有排班選單；兼任人資同仁不受影響', [app.ident('DZY403').hr_sched, sched('DZY403')]);
  orgRow('mgmt')[7] = oldM;
  const oldH = orgRow('hr')[7];
  orgRow('hr')[7] = 'FALSE'; sb.permActingReset_();
  ok(app.ident('DZY406').hr_sched === false && !sched('DZY406'), '7 ★人資部停用：兼任人資同仁（沒有打卡對照）hr_sched=false、沒有排班選單', [app.ident('DZY406').hr_sched, sched('DZY406')]);
  orgRow('hr')[7] = oldH; sb.permActingReset_();
  ok(app.ident('DZY403').hr_sched === true && app.ident('DZY406').hr_sched === true, '7 組織改回啟用：兩位恢復');
})();

// ============================================================
// 8. 人事異動牽動薪酬鎖碼（2026-12-25 大腦要求實測）：人資部、管理部現在會衍生 payroll.write（PERM_LOCKED 鎖碼），
//    所以人資主管（非 admin）把人調進／調出人資部、管理部（主要或兼任）＝改變對方有無鎖碼 → permStaffChangeCheck_ 擋 perm_admin_only；
//    名單換回只有財務部時原因不含薪酬計算；admin 照常能做。這是這包造成的新限制，記錄現況、不放寬鎖碼。
// ============================================================
(() => {
  const CAST3 = [
    ['DZY501', '人資主管三', 'dzy-hq', 'hr', 'hm', 'active', '2026-01-01'],
    ['DZY502', '資訊同仁三', 'dzy-hq', 'it', 'hs', 'active', '2026-01-02'],
    ['DZY503', '人資同仁三', 'dzy-hq', 'hr', 'hs', 'active', '2026-01-03'],
    ['DZY504', '資訊同仁四', 'dzy-hq', 'it', 'hs', 'active', '2026-01-04']
  ];
  const app = world(CAST3, { pilot: PILOT });
  const { sb, sheets } = app;
  app.props.PERMS_ON = '1';
  const hrTok = app.login('DZY501');
  ok(!!hrTok, '8 前置：人資主管登入');
  const dept = (emp) => sheets.staff._data.find((r) => r[0] === emp)[sb.STF_COL.dept];
  const edit = (emp, body, tok) => { const r = post(sb, 'staffEdit', Object.assign({ emp_no: emp }, body), tok); sb.permActingReset_(); return r; };
  const r1 = edit('DZY502', { dept: 'hr' }, hrTok);
  ok(r1.ok === false && r1.code === 'perm_admin_only' && /薪酬計算/.test(r1.error || '') && dept('DZY502') === 'it', '8 ★人資主管把資訊同仁調進人資部 → perm_admin_only（訊息提到薪酬計算）、沒寫入', r1);
  const r2 = edit('DZY502', { dept: 'mgmt' }, hrTok);
  ok(r2.ok === false && r2.code === 'perm_admin_only' && dept('DZY502') === 'it', '8 ★調進管理部 → perm_admin_only', r2);
  const r3 = edit('DZY502', { extra_depts: [{ dept: 'hr', title: 'hs' }] }, hrTok);
  ok(r3.ok === false && r3.code === 'perm_admin_only', '8 ★加兼任人資部 → perm_admin_only', r3);
  const r4 = edit('DZY503', { dept: 'it' }, hrTok);
  ok(r4.ok === false && r4.code === 'perm_admin_only' && dept('DZY503') === 'hr', '8 ★人資同仁調出人資部 → perm_admin_only', r4);
  ok([r1, r2, r4].every((r) => /薪酬計算/.test(r.error || '')), '8 ★擋下原因含薪酬計算', [r1.error, r2.error, r4.error]);
  // 對照舊名單（只有財務部）：這個假世界的預設規則裡人資部本來就有同仁名單、管理部本來就有稽核填單（都是鎖碼），所以舊版也擋，
  //   但原因不含薪酬計算 → 薪酬是這包多出來的鎖碼原因（正式規則表上是不是「新的擋」另見全組合比對的調動分析）
  const realDepts = sb.PERM_PAYROLL_ALL_DEPTS;
  sb.PERM_PAYROLL_ALL_DEPTS = { fin: '*' };
  sb.permActingReset_();
  const o1 = edit('DZY502', { dept: 'hr' }, hrTok);
  const o2 = edit('DZY502', { dept: 'mgmt' }, hrTok);
  const o4 = edit('DZY503', { dept: 'it' }, hrTok);
  ok([o1, o2, o4].every((r) => r.ok === false && r.code === 'perm_admin_only' && !/薪酬計算/.test(r.error || '')), '8 ★對照：名單換回只有財務部時，擋下原因不含薪酬計算', [o1.error, o2.error, o4.error]);
  sb.PERM_PAYROLL_ALL_DEPTS = realDepts;
  sb.permActingReset_();
  ok(dept('DZY502') === 'it' && dept('DZY503') === 'hr', '8 對照沒有寫入（部門照舊）');
  const r6 = edit('DZY504', { dept: 'ops' }, hrTok);
  ok(r6.ok === true && dept('DZY504') === 'ops', '8 對照：跟薪酬無關的調動（資訊部 → 營運部）照常', r6);
  const r7 = edit('DZY502', { dept: 'hr' }, app.adminTok);
  ok(r7.ok === true && dept('DZY502') === 'hr', '8 admin 調進人資部 → 可以', r7);
  ok(sb.PERM_LOCKED.indexOf('payroll.write') !== -1, '8 payroll.write 仍是鎖碼（沒有放寬）');
})();

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
