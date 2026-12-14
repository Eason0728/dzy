// node test/att-hr-acting.mock.test.mjs —— 財務部改人資主管核＋兼任店長（docs/att-hr-acting/spec.md）驗收
// 測試骨架照抄 storeops.mock.test.mjs（vm 載 .gs、world()）；多載 ApprovalRoute.gs／Approvals.gs 驗請購第一關。
// 規格：mala-store-ops-approver docs/approver/spec.md §10、§12、§13；task B7–B9。
// 契約唯一正本：test/fixtures/dzy-store-contract-v2.json（本檔逐欄比對）。
// 做法同 staff-clock.mock.test.mjs：把後端 .gs 讀進同一個 vm sandbox，對外 action 全程走 doPost；純函式直接呼叫。
// ⚠ 所有姓名、編號、金鑰都是假資料（dzy 是 public repo，不得出現真實同仁資料）。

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

// ── 這支的假人（全部假名） ──
const CAST = [
  ['DZY201', '兼任甲', 'mzt-hq', '', 'osv', 'active', '2026-01-01'],      // 主要身分：墨竹亭辦公室督導；兼任六張犁店長
  ['DZY202', '六張犁正職', 'mzt-lzl', '', 'ft', 'active', '2026-01-02'],
  ['DZY203', '六張犁計時', 'mzt-lzl', '', 'pt', 'active', '2026-01-03'],
  ['DZY204', '六張犁值班正職', 'mzt-lzl', '', 'ft', 'active', '2026-01-04'],
  ['DZY205', '六張犁新人', 'mzt-lzl', '', 'pt', 'pending', ''],
  ['DZY206', '六張犁區經理', 'mzt-lzl', '', 'am', 'active', '2026-01-06'],
  ['DZY210', '墨竹亭總監', 'mzt-hq', '', 'odir', 'active', '2026-01-10'],
  ['DZY220', '人資主管', 'dzy-hq', 'hr', 'hm', 'active', '2026-01-20'],
  ['DZY221', '財務總監', 'dzy-hq', 'fin', 'hm', 'active', '2026-01-21'],
  ['DZY222', '財務同仁', 'dzy-hq', 'fin', 'hs', 'active', '2026-01-22'],
  ['DZY223', '資訊總監', 'dzy-hq', 'it', 'hm', 'active', '2026-01-23'],
  ['DZY224', '資訊同仁', 'dzy-hq', 'it', 'hs', 'active', '2026-01-24'],
  ['DZY230', '光復計時', 'mzt-gf', '', 'pt', 'active', '2026-01-30'],
  ['DZY231', '光復店長', 'mzt-gf', '', 'sm', 'active', '2026-01-31'],
  ['DZY232', '金山店長', 'mzt-js', '', 'sm', 'active', '2026-02-01']
];
const PILOT = 'ck,dzy-hq,mala-gf,mala-hq,mzt-gf,mzt-hq,mzt-js,mzt-lzl';

function setup() {
  const app = world(CAST, { pilot: PILOT });
  const { sb, sheets } = app;
  app.props.PERMS_ON = '1';   // 第二期已開（稽核範圍、績效評核權限走 permSessionCompute_）
  // 兼任甲在六張犁另有一個打卡帳號（主要是總部 hq）；光復計時到六張犁支援
  sheets.staff_clock._data.push(['DZY201', 'mztlzl', 'MZTLZL201', 'staff', 'confirmed', 'created', 'TRUE', '', 'tester', '', '']);
  sheets.staff_clock._data.push(['DZY230', 'mztlzl', 'MZTLZL230', 'staff', 'confirmed', 'created', 'TRUE', '', 'tester', '', '']);
  // 新人送認領：p_* 填六張犁計時
  const row = sheets.staff._data.find((r) => r[0] === 'DZY205');
  row[sb.STF_COL.p_brand] = 'mzt'; row[sb.STF_COL.p_unit] = 'mzt-lzl'; row[sb.STF_COL.p_title] = 'pt';
  row[sb.STF_COL.unit] = ''; row[sb.STF_COL.title] = ''; row[sb.STF_COL.brand] = '';
  app.tok = {};
  ['DZY201', 'DZY220', 'DZY221', 'DZY223', 'DZY224', 'DZY231'].forEach((e) => { app.tok[e] = app.login(e); });
  app.setDuty = (emp, store, v) => {
    const r = sheets.staff_clock._data.find((x) => x[0] === emp && x[1] === store);
    while (r.length < 16) r.push('');
    r[15] = v;
  };
  app.ex = (tok, emp, perm, extra) => {
    const r = post(sb, 'permExSave', Object.assign({ emp_no: emp, perm, mode: 'add', until: '', note: '測試兼任' }, extra || {}), tok);
    sb.permActingReset_();
    return r;
  };
  app.H = (sub) => app.ident(sub).att.people.map((x) => x.clock + ':' + x.sub);
  app.R = (sub) => app.ident(sub).att.req_people.map((x) => x.clock + ':' + x.sub);
  app.V = (sub) => app.ident(sub).att.view_people.map((x) => x.clock + ':' + x.sub);
  app.perms = (emp) => { const r = post(sb, 'login', { username: emp, password: PW }); return r.ok ? r.data.perms : []; };
  app.me = (emp) => post(sb, 'me', {}, app.login(emp)).data;
  return app;
}

// ============================================================
// 1. 財務部同仁：同部門總監核（2026-11-02 Eason 改回）＋人資主管照舊；hr_only 機制本身仍在（清單放部門就生效）
// ============================================================
(() => {
  const app = setup();
  const { sb } = app;
  const org = sb.stfReadOrg_();
  // 1a 預設（STORE_ATT_HR_ONLY_DEPTS 空）：財務總監核財務同仁
  ok(eq(sb.STORE_ATT_HR_ONLY_DEPTS, []), '1a 前置：人資核部門清單是空的');
  ok(eq(app.H('DZY221'), ['hq:DZY222']) && eq(app.R('DZY221'), ['hq:DZY222']), '1a ★財務總監核財務同仁（工時＋申請）');
  ok(has(app.H('DZY220'), 'hq:DZY222') && has(app.R('DZY220'), 'hq:DZY222'), '1a 人資主管照舊核財務同仁（工時＋申請）');
  ok(has(app.H('U:a001'), 'hq:DZY222'), '1a admin 照舊可核');
  ok(eq(app.H('DZY223'), ['hq:DZY224']) && eq(app.R('DZY223'), ['hq:DZY224']), '1a 其他部門照舊：資訊總監核資訊同仁、不含財務');
  ok(sb.attNeedOf_({ unit: 'dzy-hq', dept: 'fin', title: 'hs' }, org, 'req').kind === 'dept', '1a attNeedOf_ 財務部 → dept');
  ok(sb.attApproverOf_({ emp: 'DZY221', status: 'active', unit: 'dzy-hq', dept: 'fin', title: 'hm' }, { emp: 'DZY222', status: 'active', unit: 'dzy-hq', dept: 'fin', title: 'hs' }, org, 'hours') === true, '1a attApproverOf_ 財務總監 → true');
  ok(sb.attApproverOf_({ emp: 'DZY223', status: 'active', unit: 'dzy-hq', dept: 'it', title: 'hm' }, { emp: 'DZY222', status: 'active', unit: 'dzy-hq', dept: 'fin', title: 'hs' }, org, 'hours') === false, '1a 資訊總監不核財務同仁');
  ok(has(app.perms('DZY221'), 'platform.att'), '1a ★財務總監有考勤管理選單');
  ok(has(app.perms('DZY223'), 'platform.att') && has(app.perms('DZY220'), 'platform.att'), '1a 資訊總監、人資主管照舊有');
  // 1b 機制保留：清單放回 fin → 回到 10-29 行為（財務總監不核、沒選單；人資主管、att.extra 照舊）
  sb.STORE_ATT_HR_ONLY_DEPTS.push('fin');
  ok(eq(app.H('DZY221'), []) && eq(app.R('DZY221'), []), '1b 清單含 fin：財務總監核定工時、申請名單都空');
  ok(has(app.H('DZY220'), 'hq:DZY222') && has(app.R('DZY220'), 'hq:DZY222'), '1b 清單含 fin：人資主管核財務同仁');
  ok(sb.attNeedOf_({ unit: 'dzy-hq', dept: 'fin', title: 'hs' }, org, 'req').kind === 'hr_only', '1b attNeedOf_ 財務部 → hr_only');
  ok(!has(app.perms('DZY221'), 'platform.att'), '1b 清單含 fin：財務總監沒有考勤管理選單');
  ok(app.ex(app.adminTok, 'DZY224', 'att.extra').ok, '1b 前置：資訊同仁設 att.extra');
  ok(has(app.H('DZY224'), 'hq:DZY222'), '1b att.extra 例外仍可核財務同仁');
  const before = app.perms('DZY221').filter((p) => p !== 'platform.att');
  ok(app.ex(app.adminTok, 'DZY221', 'att.extra').ok && has(app.perms('DZY221'), 'platform.att'), '1b 財務總監有 att.extra 時照舊有選單（其他來源不受影響）');
  ok(before.every((p) => has(app.perms('DZY221'), p)), '1b 財務總監其他權限沒被拿掉');
  sb.STORE_ATT_HR_ONLY_DEPTS.length = 0;
})();

// ============================================================
// 2. 兼任店長：設定
// ============================================================
(() => {
  const app = setup();
  const { sb } = app;
  ok(!app.H('DZY201').some((x) => x.indexOf('mztlzl:') === 0) && !app.R('DZY201').some((x) => /mztlzl:DZY20[234]/.test(x)), '2 前置：沒設兼任時督導不核六張犁計時正職');
  ok(app.ex(app.tok.DZY231, 'DZY201', 'store.sm@mzt-lzl').code === 'no_perm', '2 ★店長不能設兼任店長');
  ok(app.ex(app.tok.DZY220, 'DZY220', 'store.sm@mzt-lzl').code === 'perm_self', '2 ★人資主管不能設給自己');
  ok(app.ex(app.tok.DZY220, 'DZY201', 'store.sm@ck').code === 'bad_target', '2 ★央廚不適用');
  ok(app.ex(app.tok.DZY220, 'DZY201', 'store.sm@mzt-hq').code === 'bad_target', '2 品牌辦公室不適用');
  ok(app.ex(app.tok.DZY220, 'DZY201', 'store.sm@mzt-lzl', { mode: 'remove' }).code === 'bad_mode', '2 只能多給');
  ok(app.ex(app.tok.DZY220, 'DZY205', 'store.sm@mzt-lzl').code === 'bad_target', '2 ★沒開通（pending）的人不能設');
  ok(sb.permIsGrantable_('store.sm@mzt-lzl') === false, '2 不在 PERM_GRANTABLE（對照表不收）');
  const list = post(sb, 'permExList', {}, app.tok.DZY220);
  ok(list.ok && list.data.acting_units.some((u) => u.code === 'mzt-lzl') && !list.data.acting_units.some((u) => u.code === 'ck') && list.data.att_view_units === undefined, '2 人資主管拿得到兼任門市清單（不含央廚）、拿不到只看考勤清單', list.data);
  const s = app.ex(app.tok.DZY220, 'DZY201', 'store.sm@mzt-lzl');
  ok(s.ok, '2 ★人資主管能設兼任店長', s);
  const list2 = post(sb, 'permExList', {}, app.tok.DZY220);
  ok(list2.data.items.some((x) => x.perm === 'store.sm@mzt-lzl' && x.emp_no === 'DZY201'), '2 人資主管看得到這筆例外');
  ok(sb.permName_('store.sm@mzt-lzl').indexOf('兼任店長') === 0, '2 顯示名稱「兼任店長（…）」', sb.permName_('store.sm@mzt-lzl'));
  ok(eq(sb.permActingUnitsOf_('DZY201'), ['mzt-lzl']), '2 permActingUnitsOf_');
  // 撤銷（人資主管可撤）
  const rv = post(sb, 'permExRevoke', { ex_id: s.data.ex_id }, app.tok.DZY220);
  sb.permActingReset_();
  ok(rv.ok && eq(sb.permActingUnitsOf_('DZY201'), []), '2 人資主管能撤銷，撤銷後立刻沒有', rv);
})();

// ============================================================
// 3. 兼任店長：考勤（工時、申請、值班主管、支援、營運系統）
// ============================================================
(() => {
  const app = setup();
  const { sb } = app;
  app.ex(app.tok.DZY220, 'DZY201', 'store.sm@mzt-lzl');
  const H = app.H('DZY201'), R = app.R('DZY201');
  ok(['mztlzl:DZY202', 'mztlzl:DZY203', 'mztlzl:DZY204', 'mztlzl:DZY206'].every((x) => has(H, x)), '3 ★核定工時：六張犁全店（含區經理工時，同店長）', H);
  ok(['mztlzl:DZY202', 'mztlzl:DZY203', 'mztlzl:DZY204'].every((x) => has(R, x)), '3 ★申請：六張犁計時正職', R);
  ok(!has(R, 'mztlzl:DZY206') && has(R, 'mztgf:DZY231'), '3 各店店長的申請本來就由督導（主要身分）核、區經理只給總監（2026-11-03），不受兼任影響', R);
  // 2026-11-03 Eason：辦公室同仁兼任店長，也可核自己在兼任店的工時（比照 10-30）；自己原本的帳號與所有申請照舊不核
  ok(has(H, 'mztlzl:DZY201') && !has(H, 'hq:DZY201'), '3 ★可核自己在兼任店（六張犁）的工時，不核自己原本的帳號', H);
  ok(!R.some((x) => x.indexOf(':DZY201') !== -1), '3 ★自己的申請照舊不能核（含六張犁帳號）', R);
  ok(!H.some((x) => /DZY23[012]/.test(x) && x.indexOf('mztlzl:') !== 0), '3 不核別店');
  // 他自己照原身分：辦公室總監核他的工時（兩個帳號）
  ok(has(app.H('DZY210'), 'hq:DZY201') && !has(app.H('DZY210'), 'mztlzl:DZY201'), '3 ★兼任者本人：總部帳號工時照原身分由辦公室總監核；六張犁帳號的工時跟打卡店（兼任者自己，2026-11-04）');
  // 值班主管：兼任者與 DZY204 都是六張犁值班主管
  app.setDuty('DZY201', 'mztlzl', 'TRUE');
  app.setDuty('DZY204', 'mztlzl', 'TRUE');
  const R2 = app.R('DZY201');
  ok(has(R2, 'mztlzl:DZY202') && has(R2, 'mztlzl:DZY203'), '3 ★兼任者是值班主管也照核一般同仁的申請（不被值班規則擋）', R2);
  ok(!has(R2, 'mztlzl:DZY204'), '3 ★值班正職的申請往上送，兼任者（同店值班主管）不核', R2);
  ok(has(app.R('DZY206'), 'mztlzl:DZY204'), '3 值班正職的申請給區經理');
  ok(has(app.H('DZY201'), 'mztlzl:DZY204'), '3 值班正職的工時兼任者照核（hours 不受值班規則影響）');
  // 兼任者本人的申請：照原身分（辦公室總監），值班規則不改變
  ok(has(app.R('DZY210'), 'mztlzl:DZY201') || has(app.R('DZY210'), 'hq:DZY201'), '3 兼任者本人的申請由辦公室總監核');
  // 支援：光復計時到六張犁打卡 → 兼任者核；光復店長只看
  ok(has(app.H('DZY201'), 'mztlzl:DZY230') && !has(app.R('DZY201'), 'mztlzl:DZY230') && has(app.R('DZY231'), 'mztlzl:DZY230'), '3 ★支援到六張犁的帳號：工時由兼任者核，申請回光復店長（2026-11-04）');
  ok(!has(app.H('DZY231'), 'mztlzl:DZY230') && has(app.V('DZY231'), 'mztlzl:DZY230'), '3 原單位店長對支援帳號只看');
  ok(has(app.H('DZY231'), 'mztgf:DZY230'), '3 光復本店帳號照舊光復店長核');
  // 營運系統：units_managed、選單
  const id = app.ident('DZY201');
  ok(has(id.units_managed, 'mzt-lzl'), '3 ★ident units_managed 含六張犁（營運系統＝店長：整店功能、排班）', id.units_managed);
  ok(!has(id.void_units, 'mzt-lzl'), '3 收支作廢不給');
  const p = app.perms('DZY201');
  ok(['platform.att', 'platform.sched', 'platform.storeops', 'platform.review'].every((x) => has(p, x)), '3 ★選單：考勤、排班、門市營運、待審核', p);
  // attUpperGaps：設兼任前後一樣
  const gaps = post(sb, 'attUpperGaps', {}, app.adminTok).data.items.map((x) => x.emp);
  ok(!has(gaps, 'DZY201') && eq(gaps, []), '3 attUpperGaps 不受影響（沒有誤報）', gaps);
})();

// ============================================================
// 4. 兼任店長：認領審核、請購第一關、人事異動直屬主管、績效評核、稽核
// ============================================================
(() => {
  const app = setup();
  const { sb } = app;
  const org = sb.stfReadOrg_();
  const valuesOf = (e) => app.sheets.staff._data.find((r) => r[0] === e);
  const pend0 = post(sb, 'unitPending', {}, app.tok.DZY201);
  ok(!pend0.ok || !pend0.data.people.some((x) => x.emp_no === 'DZY205'), '4 前置：沒兼任前看不到六張犁新人的認領');
  app.ex(app.tok.DZY220, 'DZY201', 'store.sm@mzt-lzl');
  const pend = post(sb, 'unitPending', {}, app.login('DZY201'));
  ok(pend.ok && pend.data.people.some((x) => x.emp_no === 'DZY205'), '4 ★認領審核：看得到六張犁新人', pend);
  ok(!pend.data.people.some((x) => x.emp_no !== 'DZY205'), '4 只有六張犁的認領');
  const sc = sb.stfReviewScope_(valuesOf('DZY201'), org);
  const need = (u, t) => sb.stfReviewNeed_(org, u, '', t);
  ok(sb.stfScopeMeets_(sc, need('mzt-lzl', 'pt'), null) && sb.stfScopeMeets_(sc, need('mzt-lzl', 'ft'), null), '4 人事異動直屬主管／績效：六張犁計時正職');
  ok(!sb.stfScopeMeets_(sc, need('mzt-gf', 'pt'), null), '4 別店計時不歸兼任者');
  // 職級比照店長：用沒有主要審核資格的人（資訊同仁）兼任來驗
  app.ex(app.tok.DZY220, 'DZY224', 'store.sm@mzt-lzl');
  const sc2 = sb.stfReviewScope_(valuesOf('DZY224'), org);
  ok(!!sc2 && eq(sc2.kinds, []) && sb.stfScopeMeets_(sc2, need('mzt-lzl', 'pt'), null), '4 一般同仁兼任：只靠兼任就有審核範圍');
  ok(!sb.stfScopeMeets_(sc2, need('mzt-lzl', 'sm'), null) && !sb.stfScopeMeets_(sc2, need('mzt-lzl', 'am'), null), '4 ★店長、區經理不歸兼任者（職級比照店長）');
  ok(!sb.stfScopeMeets_(sc2, need('mzt-gf', 'pt'), null) && !sb.stfScopeMeets_(sc2, sb.stfReviewNeed_(org, 'dzy-hq', 'it', 'hs'), null), '4 兼任不外溢到別店、總部');
  const exId224 = post(sb, 'permExList', {}, app.adminTok).data.items.find((x) => x.emp_no === 'DZY224').ex_id;
  post(sb, 'permExRevoke', { ex_id: exId224 }, app.adminTok); sb.permActingReset_();
  // 請購／請款第一關 head
  const dir = sb.apvDirectory_();
  const heads = (e) => sb.apvRoleMembers_('head', dir.byEmp[e], dir, null).map((p) => p.emp);
  ok(has(heads('DZY202'), 'DZY201'), '4 ★請購第一關：六張犁正職送的單兼任者可簽', heads('DZY202'));
  ok(!has(heads('DZY206'), 'DZY201'), '4 區經理送的單兼任者不能簽（職級）');
  ok(!has(heads('DZY230'), 'DZY201'), '4 別店的單不能簽');
  ok(eq(sb.apvDirectMembers_(dir.byEmp.DZY202, dir).map((p) => p.emp).filter((e) => e === 'DZY201'), ['DZY201']), '4 人事異動直屬主管含兼任者');
  // 績效評核、稽核（login 的權限與範圍）
  post(sb, 'permStoreSave', { unit: 'mzt-lzl', audit_store: 'mzt-lzl-a' }, app.adminTok);
  const me = app.me('DZY201');
  ok(has(me.perms, 'platform.eval-manage'), '4 ★績效評核：有替所屬同仁打分');
  ok(me.audit_scope === 'all' || (Array.isArray(me.audit_scope) && has(me.audit_scope, 'mzt-lzl-a')), '4 ★稽核範圍含六張犁', me.audit_scope);
  // 一般人（沒有任何稽核權限）兼任 → 補看自己店
  app.ex(app.tok.DZY220, 'DZY224', 'store.sm@mzt-lzl');
  const me2 = app.me('DZY224');
  ok(has(me2.perms, 'audit.read.own') && eq(me2.audit_scope, ['mzt-lzl-a']), '4 ★沒有稽核權限的人兼任 → 只看兼任店', me2);
  ok(has(me2.perms, 'platform.eval-manage') && has(me2.perms, 'platform.review'), '4 也有績效評核與待審核');
  // 撤銷 → 立即收回（下一次請求）
  const exId = post(sb, 'permExList', {}, app.adminTok).data.items.find((x) => x.emp_no === 'DZY224' && x.status === 'active').ex_id;
  post(sb, 'permExRevoke', { ex_id: exId }, app.adminTok);
  sb.permActingReset_();
  const me3 = app.me('DZY224');
  ok(!has(me3.perms, 'audit.read.own') && !has(me3.perms, 'platform.eval-manage') && me3.audit_scope !== 'all' && (!Array.isArray(me3.audit_scope) || me3.audit_scope.length === 0), '4 ★撤銷後稽核、績效立刻收回', me3);
  ok(!has(app.perms('DZY224'), 'platform.storeops') && !has(app.ident('DZY224').units_managed, 'mzt-lzl'), '4 ★撤銷後門市營運、營運系統店長收回（排班管理他本來就有總部自填）');
})();

// ============================================================
// 5. 兼任店長：到期、停用、單位停用
// ============================================================
(() => {
  const app = setup();
  const { sb, sheets } = app;
  const s = app.ex(app.tok.DZY220, 'DZY201', 'store.sm@mzt-lzl', { until: '2099-12-31' });
  ok(s.ok && has(app.H('DZY201'), 'mztlzl:DZY202'), '5 前置：設到期日 2099 有效');
  const exRow = sheets.perm_ex._data.find((r) => r[0] === s.data.ex_id);
  exRow[4] = '2020-01-01'; sb.permActingReset_();
  ok(!has(app.H('DZY201'), 'mztlzl:DZY202') && !has(app.ident('DZY201').units_managed, 'mzt-lzl'), '5 ★過期 → 失效');
  exRow[4] = sb.permTodayTaipei_(); sb.permActingReset_();
  ok(has(app.H('DZY201'), 'mztlzl:DZY202'), '5 到期日當天仍有效');
  exRow[4] = 'bad-date'; sb.permActingReset_();
  ok(!has(app.H('DZY201'), 'mztlzl:DZY202'), '5 壞日期 → 不給（fail closed）');
  exRow[4] = ''; sb.permActingReset_();
  // 單位停用
  const orgRow = sheets.org._data.find((r) => r[0] === 'unit' && r[1] === 'mzt-lzl');
  orgRow[7] = 'FALSE'; sb.permActingReset_();
  ok(eq(sb.permActingUnitsOf_('DZY201'), []), '5 ★六張犁停用 → 兼任失效');
  orgRow[7] = 'TRUE'; sb.permActingReset_();
  // 兼任者停用
  const st = sheets.staff._data.find((r) => r[0] === 'DZY201');
  st[sb.STF_COL.status] = 'disabled'; sb.permActingReset_();
  ok(!sb.storePeople_().find((p) => p.emp === 'DZY201').acting_units.length, '5 ★兼任者停用 → 不再當核定人');
  ok(!has(app.H('DZY210'), 'mztlzl:DZY202'), '5 對照組：總監本來就不核六張犁同仁工時');
})();

// ============================================================
// 7. 審查修正（2026-10-29 夜間 Codex／Fable）
// ============================================================
(() => {
  const app = setup();
  const { sb, sheets } = app;
  // 7-1 本人主要單位＝兼任店（2026-10-30 Eason 選 A 起可以設＝代理店長）；本來就是這家店店長的人才擋
  { const r71 = app.ex(app.tok.DZY220, 'DZY232', 'store.sm@mzt-js'); ok(r71.code === 'bad_target' && /本來就是這家店的店長/.test(r71.message || r71.error_message || JSON.stringify(r71)), '7-1 ★本來就是這家店的店長 → 不用設', r71); }
  sheets.perm_ex._data.push(['X900', 'DZY202', 'store.sm@mzt-lzl', 'add', '', '硬寫', 'TRUE', '', 'tester', '', '']);
  sb.permActingReset_();
  ok(eq(sb.permActingUnitsOf_('DZY202'), ['mzt-lzl']), '7-1 ★本人主要單位的兼任列會生效');
  sheets.perm_ex._data.pop(); sb.permActingReset_();
  // 7-3 重複：第二筆擋；舊資料重複時撤銷一筆＝全部撤
  const a1 = app.ex(app.tok.DZY220, 'DZY201', 'store.sm@mzt-lzl');
  ok(a1.ok && app.ex(app.tok.DZY220, 'DZY201', 'store.sm@mzt-lzl').code === 'dup', '7-3 ★同人同店第二筆 → dup');
  sheets.perm_ex._data.push(['X901', 'DZY201', 'store.sm@mzt-lzl', 'add', '', '舊資料重複', 'TRUE', '', 'tester', '', '']);
  const auditN = () => sheets.perm_audit._data.length;
  const n0 = auditN();
  const rv = post(sb, 'permExRevoke', { ex_id: a1.data.ex_id }, app.tok.DZY220); sb.permActingReset_();
  ok(rv.ok && eq(sb.permActingUnitsOf_('DZY201'), []) && !has(app.H('DZY201'), 'mztlzl:DZY202'), '7-3 ★撤銷一筆 → 同人同店的重複列一起撤、權限收回');
  ok(auditN() === n0 + 1 && sheets.perm_audit._data[n0][4] === 'store.sm@mzt-lzl', '7-6 ★撤銷寫 perm_audit（removed＝兼任碼）', sheets.perm_audit._data[n0]);
  const n1 = auditN();
  ok(app.ex(app.tok.DZY220, 'DZY201', 'store.sm@mzt-lzl').ok && auditN() === n1 + 1 && sheets.perm_audit._data[n1][3] === 'store.sm@mzt-lzl', '7-6 ★新增寫 perm_audit（added＝兼任碼）', sheets.perm_audit._data[n1]);
  // 7-4 改派（noRank）也不能讓兼任者簽店長以上的單
  const dir = sb.apvDirectory_();
  ok(!sb.apvRoleMembers_('head', dir.byEmp.DZY206, dir, { noRank: true }).some((p) => p.emp === 'DZY201'), '7-4 ★改派候選人：區經理的單不含兼任者');
  ok(sb.apvRoleMembers_('head', dir.byEmp.DZY202, dir, { noRank: true }).some((p) => p.emp === 'DZY201'), '7-4 改派候選人：正職的單仍含兼任者');
  // 7-5 不在試點 → 全部功能都沒有
  app.props.STORE_SSO_UNITS = 'ck,dzy-hq,mala-gf,mala-hq,mzt-gf,mzt-hq,mzt-js'; sb.permActingReset_();
  const sc = sb.stfReviewScope_(sheets.staff._data.find((r) => r[0] === 'DZY201'), sb.stfReadOrg_());
  const d2 = sb.apvDirectory_();
  ok(eq(sb.permActingUnitsOf_('DZY201'), []) && !(sc.acting || []).length && !sb.apvRoleMembers_('head', d2.byEmp.DZY202, d2, null).some((p) => p.emp === 'DZY201'), '7-5 ★兼任店不在試點 → 認領、請購、績效、稽核都沒有');
  app.props.STORE_SSO_UNITS = PILOT; sb.permActingReset_();
  // 7-9 主要單位停用 → 請購也收回
  const orgRow = sheets.org._data.find((r) => r[0] === 'unit' && r[1] === 'mzt-hq');
  orgRow[7] = 'FALSE'; sb.permActingReset_();
  const d3 = sb.apvDirectory_();
  ok(!sb.apvRoleMembers_('head', d3.byEmp.DZY202, d3, null).some((p) => p.emp === 'DZY201') && eq(sb.permActingUnitsOf_('DZY201'), []), '7-9 ★兼任者主要單位停用 → 請購第一關也收回');
  orgRow[7] = 'TRUE'; sb.permActingReset_();
  // 7-2 財務同仁到門市打卡＝支援（2026-10-29 Eason 改）：工時店長核，申請照原身分（財務總監＋人資主管）
  sheets.staff_clock._data.push(['DZY222', 'mztgf', 'MZTGF222', 'staff', 'confirmed', 'created', 'TRUE', '', 'tester', '', '']);
  ok(has(app.H('DZY231'), 'mztgf:DZY222') && !has(app.R('DZY231'), 'mztgf:DZY222'), '7-2 ★財務同仁在門市打卡：店長核工時、不簽申請');
  ok(has(app.H('DZY220'), 'mztgf:DZY222') && has(app.R('DZY220'), 'mztgf:DZY222'), '7-2 人資主管核財務同仁的門市帳號（工時與申請）');
  ok(has(app.R('DZY221'), 'mztgf:DZY222') && !has(app.H('DZY221'), 'mztgf:DZY222'), '7-2 財務總監核財務同仁門市帳號的申請、工時歸店長（2026-11-02）');
  // 7-2b 個人例外（STORE_NOT_SUPPORT_EX，2026-10-29 Eason）：在指定打卡店不算支援 → 店長不核不看，人資主管核工時與申請
  // 7-2c 打卡端保護名單（clockUpperEmps_ 的 dept／home，2026-10-29）：財務同仁在門市＝dept
  { const u = sb.clockUpperEmps_(); ok(u.dept && u.dept.mztgf.indexOf('MZTGF222') !== -1 && u.home.mztgf.indexOf('MZTGF222') === -1 && Array.isArray(u.dept.cf) && Array.isArray(u.home.hq), '7-2c ★總部同仁門市帳號進 dept 名單、每店都有 key'); }
  sb.STORE_NOT_SUPPORT_EX.DZY222 = ['mztgf'];
  { const u = sb.clockUpperEmps_(); ok(u.home.mztgf.indexOf('MZTGF222') !== -1 && u.dept.mztgf.indexOf('MZTGF222') === -1, '7-2c ★個人例外改進 home 名單、不在 dept'); }
  ok(!has(app.H('DZY231'), 'mztgf:DZY222') && !has(app.R('DZY231'), 'mztgf:DZY222') && !has(app.V('DZY231'), 'mztgf:DZY222'), '7-2b ★例外：店長不核也不看');
  ok(has(app.H('DZY220'), 'mztgf:DZY222') && has(app.R('DZY220'), 'mztgf:DZY222'), '7-2b 例外：人資主管核工時與申請');
  ok(has(app.H('DZY221'), 'mztgf:DZY222') && has(app.R('DZY221'), 'mztgf:DZY222'), '7-2b ★例外（某位財務同仁這種）：財務總監也核工時與申請（2026-11-02）');
  // 7-2g 例外帳號帶歸屬標示（2026-11-01 Eason 選 A）：home_tag「總部」、home_clock hq；其他帳號形狀不變
  { const rows = ['people', 'req_people'].map((k) => app.ident('DZY220').att[k].filter((x) => x.clock === 'mztgf' && x.sub === 'DZY222')[0]);
    ok(rows.every((r) => r && r.home_tag === '總部' && r.home_clock === 'hq' && r.support === undefined), '7-2g ★例外帳號帶 home_tag 總部＋home_clock hq', rows);
    const others = app.ident('DZY220').att.people.filter((x) => x.sub !== 'DZY222');
    ok(others.length > 0 && others.every((x) => x.home_tag === undefined && x.home_clock === undefined), '7-2g 其他帳號沒有 home_tag／home_clock'); }
  // 7-2h 例外帳號列進本人 ident.self、帶 home_clock hq（2026-11-03 Eason：某位財務同仁改總部自填排班）；沒例外的人 self 只有 hq
  { const self = app.ident('DZY222').self || [];
    ok(self.some((x) => x.clock === 'mztgf' && x.emp_id === 'MZTGF222' && x.home_clock === 'hq'), '7-2h ★例外帳號進 self、帶 home_clock hq', self);
    ok(self.every((x) => x.clock === 'hq' ? x.home_clock === undefined : x.home_clock === 'hq'), '7-2h hq 帳號沒有 home_clock', self);
    ok((app.ident('DZY231').self || []).every((x) => x.clock === 'hq' && x.home_clock === undefined), '7-2h 沒例外的人 self 只有 hq'); }
  // 7-2i 選單跟 self 同一套（2026-11-03）：例外帳號只有門市對照、沒有 hq 對照 → 仍有排班管理；拿掉例外就沒有
  { const d = sheets.staff_clock._data, keep = d.slice();   // 原地改（mock 的 getRange 綁著同一個陣列）
    d.splice(0, d.length, ...keep.filter((r) => !(r[0] === 'DZY222' && r[1] === 'hq')));
    ok(!d.some((r) => r[0] === 'DZY222' && r[1] === 'hq') && d.some((r) => r[0] === 'DZY222' && r[1] === 'mztgf'), '7-2i 前提：只剩門市對照');
    const row222 = sheets.staff._data.find((r) => r[0] === 'DZY222');
    ok(sb.storeSchedGate_(row222) === true, '7-2i ★例外帳號只有門市對照：仍有排班管理');
    const ex = sb.STORE_NOT_SUPPORT_EX.DZY222; delete sb.STORE_NOT_SUPPORT_EX.DZY222;
    ok(sb.storeSchedGate_(row222) === false, '7-2i 沒有例外、也沒有 hq 對照 → 沒有排班管理');
    sb.STORE_NOT_SUPPORT_EX.DZY222 = ex; d.splice(0, d.length, ...keep); }
  // 7-2e 試點沒含總部時：例外帳號的打卡店在試點，人資主管仍核得到（2026-10-29 審查低 3）
  app.props.STORE_SSO_UNITS = PILOT.split(',').filter((u) => u !== 'dzy-hq').join(','); sb.permActingReset_();
  ok(has(app.H('DZY220'), 'mztgf:DZY222') && has(app.R('DZY220'), 'mztgf:DZY222') && !has(app.H('DZY231'), 'mztgf:DZY222'), '7-2e ★試點沒含總部：例外帳號人資主管仍核得到、店長仍沒有');
  app.props.STORE_SSO_UNITS = PILOT; sb.permActingReset_();
  // 7-2f 總部同仁門市支援帳號、部門主管停用 → attUpperGaps 提醒（2026-10-29 審查低 2）
  { sheets.staff_clock._data.push(['DZY224', 'mztgf', 'MZTGF224', 'staff', 'confirmed', 'created', 'TRUE', '', 'tester', '', '']);
    const org = sb.stfReadOrg_(), maps = sb.clkMaps_(), su = sb.storeClockUnits_();
    const ppl = sb.storePeople_();
    const g0 = sb.storeUpperGaps_(ppl, org, null, maps, su).map((x) => x.emp);
    const g1 = sb.storeUpperGaps_(ppl.map((p) => (p.emp === 'DZY223' ? Object.assign({}, p, { status: 'disabled' }) : p)), org, null, maps, su).map((x) => x.emp);
    ok(!has(g0, 'DZY224') && has(g1, 'DZY224') && !has(g1, 'DZY222'), '7-2f ★資訊總監停用 → 資訊同仁（有門市支援帳號）進提醒；財務（人資核）不進', { g0, g1 });
    sheets.staff_clock._data.pop(); }
  sb.STORE_NOT_SUPPORT_EX.DZY222 = ['gf'];
  ok(has(app.H('DZY231'), 'mztgf:DZY222') && !has(app.R('DZY231'), 'mztgf:DZY222'), '7-2b 例外只限指定的店：別家照支援');
  // 7-2d 欄位不完整時不推算成例外那家的人（2026-10-29 Codex 審查、Fable 驗證）
  { const org = sb.stfReadOrg_(); const su = Object.keys(org.unit).filter((c) => org.unit[c].active && (org.unit[c].ladder || 'store') === 'store');
    const home = () => ({ store: 'mztgf', units: [su[0]] });
    sb.STORE_NOT_SUPPORT_EX.DZY222 = ['mztgf'];
    ok(sb.storeInferFromHome_({ emp: 'DZY222' }, org, home) === null, '7-2d ★例外者主店是例外那家 → 不推算（走 orphan）');
    sb.STORE_NOT_SUPPORT_EX.DZY222 = ['gf'];
    ok(sb.storeInferFromHome_({ emp: 'DZY222' }, org, home) !== null, '7-2d 例外不是這家 → 照常推算'); }
  delete sb.STORE_NOT_SUPPORT_EX.DZY222;
})();

// 8. Fable 只有一邊找到的兩條（先寫測試重現再修）
(() => {
  const app = setup();
  const { sb, sheets } = app;
  // 8-1 金山店長兼任六張犁、又到六張犁支援打卡；六張犁沒有別的店長 → 應往第 2 層（六張犁區經理）
  sheets.staff_clock._data.push(['DZY232', 'mztlzl', 'MZTLZL232', 'staff', 'confirmed', 'created', 'TRUE', '', 'tester', '', '']);
  app.ex(app.tok.DZY220, 'DZY232', 'store.sm@mzt-lzl');
  ok(has(app.H('DZY232'), 'mztlzl:DZY232') && !has(app.R('DZY232'), 'mztlzl:DZY232'), '8-1 ★兼任者自己的支援帳號：工時可以自己核、申請不行（2026-10-30 Eason 選 A）');
  ok(!has(app.H('DZY206'), 'mztlzl:DZY232') && !has(app.R('DZY206'), 'mztlzl:DZY232'), '8-1 ★2026-11-04：區經理不補核；兼任者自己核工時，申請照本人原單位（金山）上層', app.H('DZY206'));
  // 8-2 財務同仁是值班主管 → 不該出現在「找不到上層」提醒（人資主管本來就核）
  const clk = sheets.staff_clock._data.find((r) => r[0] === 'DZY222' && r[1] === 'hq');
  while (clk.length < 16) clk.push(''); clk[15] = 'TRUE';
  const gaps = post(sb, 'attUpperGaps', {}, app.adminTok).data.items.map((x) => x.emp);
  ok(!has(gaps, 'DZY222'), '8-2 ★財務部值班主管不進 attUpperGaps', gaps);
})();

// ============================================================
// 6. 前端純函式
// ============================================================
(async () => {
  const L = await import('../modules/perms/lib.js');
  ok(L.actingCode('mzt-lzl') === 'store.sm@mzt-lzl' && L.actingCode('a b') === '' && L.actingUnitOf('store.sm@mzt-lzl') === 'mzt-lzl', '6 actingCode／actingUnitOf');
  ok(L.featureName('store.sm@mzt-lzl', [{ code: 'mzt-lzl', name: '墨竹亭 台北六張犁' }]) === '兼任店長（墨竹亭 台北六張犁）', '6 featureName 兼任店長');
  const B = await import('../modules/me/perm-block.js');
  const txt = fs.readFileSync(path.join(__dirname, '..', 'modules', 'me', 'perm-block.js'), 'utf8');
  ok(/case 'acting'/.test(txt) && /case 'acting'/.test(fs.readFileSync(path.join(__dirname, '..', 'modules', 'perms', 'lib.js'), 'utf8')), '6 權限來源「因為兼任店長」兩處都有');
  void B;
  console.log('\n' + (failed ? '失敗' : '通過') + ' ' + passed + '／' + (passed + failed));
  if (failed) process.exit(1);
})();

// 9. 本店兼任店長（代理店長）可核自己的工時（2026-10-30 Eason 選 A）
(() => {
  const app = setup();
  const { sb } = app;
  const before = app.H('DZY202');
  ok(!has(before, 'mztlzl:DZY202'), '9 前置：正職沒設兼任時不能核自己', before);
  const r = app.ex(app.tok.DZY220, 'DZY202', 'store.sm@mzt-lzl');
  ok(r.ok, '9 ★人資主管可以把本店正職設成本店兼任店長', r);
  const H = app.H('DZY202'), R = app.R('DZY202');
  ok(has(H, 'mztlzl:DZY202'), '9 ★本店兼任店長可核自己的工時', H);
  ok(!has(R, 'mztlzl:DZY202'), '9 ★自己的申請照舊不能核', R);
  ok(has(H, 'mztlzl:DZY203') && has(R, 'mztlzl:DZY203'), '9 ★也能核同店計時同仁的工時與申請（店長等級）', { H, R });
  ok(has(app.ident('DZY202').units_managed, 'mzt-lzl'), '9 營運系統管理單位含本店');
  // 請購：自己送的單不會落到自己身上；人事異動直屬主管不含對象本人；認領／績效本來就擋本人
  const dir = sb.apvDirectory_();
  const ctxSelf = Object.assign({}, dir, { exclude: ['DZY202'] });
  ok(!sb.apvRoleMembers_('head', dir.byEmp.DZY202, ctxSelf, null).some((x) => x.emp === 'DZY202'), '9 ★自己送的請購第一關不會是自己');
  ok(sb.apvRoleMembers_('head', dir.byEmp.DZY203, dir, null).some((x) => x.emp === 'DZY202'), '9 同店計時送的請購第一關可以是他');
  ok(!sb.apvDirectMembers_(dir.byEmp.DZY202, dir).some((x) => x.emp === 'DZY202'), '9 ★人事異動直屬主管不含對象本人');
})();


// 9b. 品牌辦公室同仁兼任門市店長：可核自己在兼任店的工時（2026-11-03 Eason 選「改程式」）
(() => {
  const app = setup();
  const { sb } = app;
  ok(!has(app.H('DZY201'), 'mztlzl:DZY201'), '9b 前置：沒設兼任時督導不能核自己的六張犁工時');
  const s = app.ex(app.tok.DZY220, 'DZY201', 'store.sm@mzt-lzl');
  ok(s.ok && has(app.H('DZY201'), 'mztlzl:DZY201'), '9b ★設了六張犁兼任店長 → 核定工時名單有自己的六張犁帳號', app.H('DZY201'));
  ok(!has(app.R('DZY201'), 'mztlzl:DZY201'), '9b ★申請照舊不能自己核');
  ok(!has(app.H('DZY201'), 'hq:DZY201'), '9b 不含自己原本（總部）的帳號');
  const v = (app.ident('DZY201').att || {}).view_people || [];
  ok(!v.some((x) => x.sub === 'DZY201'), '9b 自己不會跑進只看名單', v);
  post(sb, 'permExRevoke', { ex_id: s.data.ex_id }, app.tok.DZY220);
  sb.permActingReset_();
  ok(!has(app.H('DZY201'), 'mztlzl:DZY201'), '9b ★撤銷兼任後立刻收回');
})();

// 10. 兼任部門可選總監／部門同仁；兼任的部門權限等同主要部門（2026-11-02 Eason：舊資料照主要職稱、被核的人只看主要部門）
(() => {
  const app = setup();
  const { sb, sheets } = app;
  const setExtra = (emp, list) => { const r = post(sb, 'staffEdit', { emp_no: emp, extra_depts: list }, app.adminTok); sb.permActingReset_(); return r; };
  const cell = (emp) => sheets.staff._data.find((x) => x[0] === emp)[26];
  // 10-1 存檔格式與驗證
  ok(setExtra('DZY224', [{ dept: 'fin', title: 'hm' }]).ok && cell('DZY224') === 'fin:hm', '10-1 ★資訊同仁兼任財務總監：存成 fin:hm');
  ok(!setExtra('DZY224', [{ dept: 'fin', title: 'ceo' }]).ok, '10-1 職稱只能選總監或部門同仁');
  ok(!setExtra('DZY224', [{ dept: 'mgmt', title: 'hm' }]).ok, '10-1 管理部不能兼任總監');
  ok(setExtra('DZY223', ['fin']).ok && cell('DZY223') === 'fin:hm', '10-1 舊格式（只有代碼）＝照主要職稱：資訊總監 → fin:hm');
  ok(setExtra('DZY223', []).ok && cell('DZY223') === '', '10-1 清空');
  const list = post(sb, 'staffList', {}, app.adminTok).data.staff.find((x) => x.emp_no === 'DZY224');
  ok(eq(list.extra_depts, ['fin']) && eq(list.extra_titles, ['hm']), '10-1 名單回 extra_depts＋extra_titles', list);
  // 舊資料直接寫在格子裡（沒有職稱）：照主要職稱
  ok(eq(sb.stfExtraRoles_('fin,ck', 'hm'), [{ dept: 'fin', title: 'hm' }, { dept: 'ck', title: '' }]) && eq(sb.stfExtraRoles_('fin', 'hs'), [{ dept: 'fin', title: 'hs' }]) && eq(sb.stfExtraRoles_('fin:xx', 'hm'), [{ dept: 'fin', title: 'hs' }]), '10-1 stfExtraRoles_：舊資料照主要職稱、認不得的職稱當同仁');

  // 10-2 考勤：兼任財務總監＝跟財務總監一樣核財務同仁
  ok(has(app.perms('DZY224'), 'platform.att'), '10-2 ★兼任總監有考勤管理選單');
  ok(has(app.H('DZY224'), 'hq:DZY222') && has(app.R('DZY224'), 'hq:DZY222'), '10-2 ★兼任財務總監核財務同仁的工時與申請', { H: app.H('DZY224'), R: app.R('DZY224') });
  ok(!has(app.H('DZY224'), 'hq:DZY221'), '10-2 不核財務總監本人（總監由執行長以上核）');
  ok(!has(app.H('DZY221'), 'hq:DZY224') && has(app.H('DZY223'), 'hq:DZY224'), '10-2 ★被核只看主要部門：他自己仍由資訊總監核，財務總監看不到他');
  // 兼任部門同仁：不多核任何人
  ok(setExtra('DZY224', [{ dept: 'fin', title: 'hs' }]).ok && cell('DZY224') === 'fin:hs', '10-2 改成兼任財務部同仁');
  ok(!has(app.H('DZY224'), 'hq:DZY222') && !has(app.perms('DZY224'), 'platform.att'), '10-2 ★兼任同仁不核人、沒有考勤管理');

  // 10-3 認領審核／人事異動直屬主管／請購第一關：兼任總監等同該部門總監
  ok(setExtra('DZY224', [{ dept: 'fin', title: 'hm' }]).ok, '10-3 前置：兼任財務總監');
  const org = sb.stfReadOrg_();
  const rowOf = (e) => sheets.staff._data.find((x) => x[0] === e);
  const scope = sb.stfReviewScope_(rowOf('DZY224'), org);
  ok(scope && eq(scope.extraHeads, ['fin']), '10-3 審核範圍帶兼任總監部門', scope);
  ok(sb.stfScopeMeets_(scope, sb.stfReviewNeed_(org, 'dzy-hq', 'fin', 'hs')), '10-3 ★可審財務同仁的認領');
  ok(!sb.stfScopeMeets_(scope, sb.stfReviewNeed_(org, 'dzy-hq', 'fin', 'hm')), '10-3 不能審財務總監（同職級）');
  ok(!sb.stfScopeMeets_(scope, sb.stfReviewNeed_(org, 'dzy-hq', 'hr', 'hs')), '10-3 不能審別的部門');
  const dir = sb.apvDirectory_();
  ok(sb.apvRoleMembers_('head', dir.byEmp.DZY222, dir, null).some((p) => p.emp === 'DZY224'), '10-3 ★財務同仁送請購，第一關有兼任財務總監');
  ok(!sb.apvRoleMembers_('head', dir.byEmp.DZY221, dir, null).some((p) => p.emp === 'DZY224'), '10-3 財務總監送的請購不給兼任總監簽（職級比照總監）');
  ok(sb.apvDirectMembers_(dir.byEmp.DZY222, dir).some((p) => p.emp === 'DZY224'), '10-3 ★財務同仁人事異動直屬主管含兼任財務總監');
  ok(!sb.apvDirectMembers_(dir.byEmp.DZY224, dir).some((p) => p.emp === 'DZY221'), '10-3 ★被核只看主要部門：他的人事異動直屬主管不含財務總監');

  // 10-4 功能權限（權限設定的部門規則）：兼任＝總部階梯、該部門、選的職稱
  const permOrg = sb.permOrgIndex_();
  const run = (staff, rules) => sb.permCompute_({ staff: Object.assign({ status: 'active' }, staff), org: permOrg, rules, exs: [], storeMap: {}, today: '2026-11-02' });
  const R = [{ rule_id: 'T1', ladder: 'hq', dept: 'fin', title: 'hm', perm: 'platform.purchase' }, { rule_id: 'T2', ladder: 'hq', dept: 'fin', title: '*', perm: 'cashbook.write' }];
  const asHead = run({ unit: 'dzy-hq', dept: 'it', title: 'hs', extra_depts: ['fin:hm'] }, R);
  ok(has(asHead.perms, 'platform.purchase') && has(asHead.perms, 'cashbook.write') && asHead.sources.every((s) => s.via === 'extra'), '10-4 ★兼任財務總監：拿到「財務部・總監」與「財務部・全部職稱」的規則（來源標兼任）', asHead);
  const asStaff = run({ unit: 'dzy-hq', dept: 'it', title: 'hs', extra_depts: ['fin:hs'] }, R);
  ok(!has(asStaff.perms, 'platform.purchase') && has(asStaff.perms, 'cashbook.write'), '10-4 兼任財務部同仁：只有「全部職稱」那條', asStaff.perms);
  const store = run({ unit: 'mzt-gf', title: 'sm', extra_depts: ['fin:hs'] }, R);
  ok(has(store.perms, 'cashbook.write'), '10-4 ★門市店長兼任財務部同仁也拿到財務部的權限（等同主要部門）', store.perms);
  const legacyHead = run({ unit: 'dzy-hq', dept: 'it', title: 'hm', extra_depts: ['fin'] }, R);
  ok(has(legacyHead.perms, 'platform.purchase'), '10-4 舊資料（只有代碼）總監照主要職稱＝總監', legacyHead.perms);
})();
