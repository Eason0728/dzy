// node test/storeops-brand.mock.test.mjs —— 營運工具只開放小辛辣、墨竹亭（2026-12-24 主管定案；StoreOps.gs storeOpsScope_、契約 rules.ops_units）
// R1 門市照舊｜R2 品牌辦公室（不分職稱）只看自己品牌｜R3 其他單位看不到、也拿不到營運工具的入場券｜R4 管理員、hm／ceo／gm／chair、兼任店長、att.extra
// R6 考勤管理、排班管理的選單完全不變｜R8 品牌看 org 單位的 parent，讀不到＝看不到
// 對照改之前：STOREOPS_OLD_DIR=<舊版 apps-script/platform> node test/storeops-brand.mock.test.mjs（多比「ident 其他欄位逐字相同」與 OLD 欄是不是真的舊結果）
// 證明新測試在舊程式會失敗：STOREOPS_SRC_DIR=<舊版 apps-script/platform> node test/storeops-brand.mock.test.mjs
// ⚠ 所有姓名、編號、金鑰都是假資料。
'use strict';

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FILES = ['Auth.gs', 'Users.gs', 'Staff.gs', 'Regions.gs', 'StaffClock.gs', 'Perms.gs', 'PermActions.gs', 'StoreOps.gs', 'Code.gs'];
const readSrc = (dir) => FILES.map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')]);
const DIR = process.env.STOREOPS_SRC_DIR || path.join(__dirname, '..', 'apps-script', 'platform');
let SRC = readSrc(DIR);
const FIX = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'dzy-store-contract-v2.json'), 'utf8'));

let passed = 0, failed = 0;
function ok(cond, label, extra) {
  if (cond) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); }
}
const J = (v) => JSON.stringify(v);
const eq = (a, b) => J(a) === J(b);
const has = (arr, x) => Array.isArray(arr) && arr.indexOf(x) !== -1;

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
const HASH = HASHER.hashPassword_(PW, SALT);
const SVC = 'fake-store-svc-key-0001';
const USERS_HEAD = ['id', 'username', 'name', 'role', 'node', 'salt', 'hash', 'active', 'created_at', 'last_login_at', 'token_after'];
const CLK = { 'mzt-lzl': 'mztlzl', 'mzt-wx': 'mztwx', 'mzt-rg': 'mztrg', 'mzt-gf': 'mztgf', 'mzt-js': 'mztjs', 'mala-gf': 'gf', ck: 'cf' };   // 其他單位（品牌辦公室、總部、一悟）打卡在 hq
// 試點：兩個品牌的門市（mzt-js 故意不放）＋一悟、央廚、總部、品牌辦公室都放進來 → 證明不是靠試點清單擋的
const PILOT = 'ck,dzy-hq,mala-gf,mala-hq,mzt-gf,mzt-hq,mzt-rg,mzt-wx,yiwu-hq,yiwu-js,yiwu-wx';
const MALA = ['mala-gf'], MZT = ['mzt-gf', 'mzt-js', 'mzt-lzl', 'mzt-rg', 'mzt-wx'], ALL = MALA.concat(MZT);
const MZTP = ['mzt-gf', 'mzt-rg', 'mzt-wx'], ALLP = MALA.concat(MZTP);   // 其中在試點內的

// [emp, 姓名, unit, dept, title, status, 改之前看得到, 改之後看得到, ops_units, ops_view_units, 個別例外, 規則]
const T = true, F = false;
const CAST = [
  ['DZY101', '辣店長甲', 'mala-gf', '', 'sm', 'active', T, T, ALL, [], '', 'R1 小辛辣店長'],
  ['DZY102', '辣正職乙', 'mala-gf', '', 'ft', 'active', T, T, ALL, [], '', 'R1 小辛辣正職'],
  ['DZY103', '辣計時丙', 'mala-gf', '', 'pt', 'active', T, T, ALL, [], '', 'R1 小辛辣計時'],
  ['DZY104', '墨店長丁', 'mzt-gf', '', 'sm', 'active', T, T, ALL, [], '', 'R1 墨竹亭店長'],
  ['DZY105', '墨區經戊', 'mzt-gf', '', 'am', 'active', T, T, ALL, [], '', 'R1 墨竹亭區經理'],
  ['DZY106', '瑞光正職', 'mzt-rg', '', 'ft', 'active', T, T, ALL, [], '', 'R1／R8 瑞光'],
  ['DZY107', '文心計時', 'mzt-wx', '', 'pt', 'active', T, T, ALL, [], '', 'R1／R8 文心'],
  ['DZY108', '金山正職', 'mzt-js', '', 'ft', 'active', F, F, [], [], '', 'R1 試點外門市（照舊看不到）'],
  ['DZY111', '辣總監己', 'mala-hq', '', 'odir', 'active', T, T, MALA, MALA, '', 'R2 小辛辣辦公室總監'],
  ['DZY112', '辣督導庚', 'mala-hq', '', 'osv', 'active', F, T, MALA, MALA, '', 'R2 小辛辣辦公室區督導'],
  ['DZY113', '辣行政辛', 'mala-hq', '', 'ofs', 'active', F, T, MALA, MALA, '', 'R2 小辛辣辦公室行政'],
  ['DZY114', '墨總監壬', 'mzt-hq', '', 'odir', 'active', T, T, MZT, MZTP, '', 'R2 墨竹亭辦公室總監'],
  ['DZY115', '墨督導癸', 'mzt-hq', '', 'osv', 'active', F, T, MZT, MZTP, '', 'R2 墨竹亭辦公室區督導'],
  ['DZY116', '墨行政子', 'mzt-hq', '', 'ofs', 'active', F, T, MZT, MZTP, '', 'R2 墨竹亭辦公室行政'],
  ['DZY117', '墨舊職丑', 'mzt-hq', '', 'oam', 'active', F, T, MZT, MZTP, '', 'R2 墨竹亭辦公室（職稱已停用，不分職稱）'],
  ['DZY121', '悟總監寅', 'yiwu-hq', '', 'odir', 'active', T, F, [], [], '', 'R3 一悟辦公室總監'],
  ['DZY122', '悟督導卯', 'yiwu-hq', '', 'osv', 'active', F, F, [], [], '', 'R3 一悟辦公室區督導'],
  ['DZY123', '悟行政辰', 'yiwu-hq', '', 'ofs', 'active', F, F, [], [], '', 'R3 一悟辦公室行政'],
  ['DZY124', '悟店長巳', 'yiwu-js', '', 'sm', 'active', T, F, [], [], '', 'R3 一悟店長'],
  ['DZY125', '悟計時午', 'yiwu-js', '', 'pt', 'active', T, F, [], [], '', 'R3 一悟計時'],
  ['DZY131', '廚廠長未', 'ck', '', 'fm', 'active', T, F, [], [], '', 'R3 央廚廠長'],
  ['DZY132', '廚計時申', 'ck', '', 'pt', 'active', T, F, [], [], '', 'R3 央廚計時'],
  ['DZY133', '廚研發酉', 'ck', '', 'rdd', 'active', T, F, [], [], '', 'R3 央廚廚藝總監'],
  ['DZY141', '財務同仁', 'dzy-hq', 'fin', 'hs', 'active', F, F, [], [], '', 'R3 總部財務同仁'],
  ['DZY142', '人資同仁', 'dzy-hq', 'hr', 'hs', 'active', F, F, [], [], '', 'R3 總部人資同仁'],
  ['DZY151', '財務主管', 'dzy-hq', 'fin', 'hm', 'active', T, T, ALL, ALLP, '', 'R4 總部總監 hm'],
  ['DZY152', '人資主管', 'dzy-hq', 'hr', 'hm', 'active', T, T, ALL, ALLP, '', 'R4 人資主管 hm'],
  ['DZY153', '執行長戌', 'dzy-hq', 'mgmt', 'ceo', 'active', T, T, ALL, ALLP, '', 'R4 執行長'],
  ['DZY154', '總經理亥', 'dzy-hq', 'mgmt', 'gm', 'active', T, T, ALL, ALLP, '', 'R4 總經理'],
  ['DZY155', '董事長天', 'dzy-hq', 'mgmt', 'chair', 'active', T, T, ALL, ALLP, '', 'R4 董事長'],
  ['DZY191', '辦高191', 'mala-hq', '', 'hm', 'active', T, T, ALL, ALLP, '', 'R4 單位在小辛辣辦公室、職稱 hm（以職稱為準，兩個品牌都可進）'],
  ['DZY192', '辦高192', 'mala-hq', '', 'ceo', 'active', T, T, ALL, ALLP, '', 'R4 單位在小辛辣辦公室、職稱 ceo（以職稱為準，兩個品牌都可進）'],
  ['DZY193', '辦高193', 'mala-hq', '', 'gm', 'active', T, T, ALL, ALLP, '', 'R4 單位在小辛辣辦公室、職稱 gm（以職稱為準，兩個品牌都可進）'],
  ['DZY194', '辦高194', 'mala-hq', '', 'chair', 'active', T, T, ALL, ALLP, '', 'R4 單位在小辛辣辦公室、職稱 chair（以職稱為準，兩個品牌都可進）'],
  ['DZY195', '辦高195', 'mzt-hq', '', 'hm', 'active', T, T, ALL, ALLP, '', 'R4 單位在墨竹亭辦公室、職稱 hm（以職稱為準，兩個品牌都可進）'],
  ['DZY196', '辦高196', 'mzt-hq', '', 'ceo', 'active', T, T, ALL, ALLP, '', 'R4 單位在墨竹亭辦公室、職稱 ceo（以職稱為準，兩個品牌都可進）'],
  ['DZY197', '辦高197', 'mzt-hq', '', 'gm', 'active', T, T, ALL, ALLP, '', 'R4 單位在墨竹亭辦公室、職稱 gm（以職稱為準，兩個品牌都可進）'],
  ['DZY198', '辦高198', 'mzt-hq', '', 'chair', 'active', T, T, ALL, ALLP, '', 'R4 單位在墨竹亭辦公室、職稱 chair（以職稱為準，兩個品牌都可進）'],
  ['DZY161', '悟兼辣店', 'yiwu-wx', '', 'sm', 'active', T, T, MALA, [], 'store.sm@mala-gf', 'R4 一悟店長兼任小辛辣店長'],
  ['DZY162', '總兼悟店', 'dzy-hq', 'ops', 'hs', 'active', T, F, [], [], 'store.sm@yiwu-js', 'R4 總部同仁兼任一悟店長'],
  ['DZY163', '辣行兼墨', 'mala-hq', '', 'ofs', 'active', T, T, ['mala-gf', 'mzt-gf'], MALA, 'store.sm@mzt-gf', 'R4 小辛辣行政兼任墨竹亭店長（多那一家）'],
  ['DZY164', '金山加開', 'mzt-js', '', 'ft', 'active', T, T, ['mzt-js'], [], 'att.extra', 'R4 att.extra：對象店墨竹亭（試點外）'],
  ['DZY165', '悟正加開', 'yiwu-js', '', 'ft', 'active', T, F, [], [], 'att.extra', 'R4 att.extra：對象店一悟'],
  ['DZY166', '總部加開', 'dzy-hq', 'fin', 'hs', 'active', T, F, [], [], 'att.extra', 'R4 att.extra：總部'],
  ['DZY171', '辣離職地', 'mala-hq', '', 'ofs', 'disabled', F, F, [], [], '', '離職（小辛辣辦公室）'],
  ['DZY172', '墨待審玄', 'mzt-gf', '', 'pt', 'pending', F, F, [], [], '', '認領待審'],
  ['DZY181', '無品牌黃', 'nob-gf', '', 'ft', 'active', T, F, [], [], '', 'R8 單位沒填品牌'],
  ['DZY182', '停用辦宇', 'mzt-h2', '', 'ofs', 'active', F, F, [], [], '', 'R8 停用的品牌辦公室']
];

function staffRow(p, idx) {
  const row = new Array(27).fill('');
  row[0] = p[0]; row[1] = p[5] === 'pending' ? '' : 'u' + p[0].slice(3); row[2] = p[1]; row[3] = p[5];
  row[4] = p[2] === 'ck' ? 'ck' : p[2] === 'dzy-hq' ? 'dzy' : p[2].split('-')[0];
  row[5] = p[2]; row[6] = p[3]; row[7] = p[4];
  row[19] = '2026-02-0' + ((idx % 8) + 1) + ' 10:00:00';   // confirmed_at
  row[24] = '2026-01-05';
  return row;
}
function userRow(p) {
  return ['u' + p[0].slice(3), p[0], p[1], 'staff', '', SALT, HASH, p[5] === 'disabled' ? 'FALSE' : 'TRUE', '', '', ''];
}


function world(src) {
  SRC = src;
  const users = [USERS_HEAD, ['a001', 'BOSS', '系統管理者', 'admin', '', SALT, HASH, 'TRUE', '', '', '']].concat(CAST.filter((p) => p[5] !== 'pending').map(userRow));
  users.push(['u900', 'HRUSER', '人資帳號', 'hr', '', SALT, HASH, 'TRUE', '', '', '']);
  const app = load({ users, roles: [['role', 'name_zh', 'perms'], ['admin', '系統管理者', '*'], ['staff', '員工', ''], ['hr', '人資', 'platform.staff,platform.self']],
    module_secrets: [['backend_id', 'level', 'secret']], login_log: [['at', 'username', 'ip_hash', 'result']] });
  app.sb.setupStaff();
  for (const r of app.sheets.org._data) if (r[0] === 'unit' && (r[1] === 'mzt-wx' || r[1] === 'mzt-rg')) r[7] = 'TRUE';
  app.sheets.org._data.push(['unit', 'nob-gf', '沒填品牌的店', '', 'store', '', 9, 'TRUE'], ['unit', 'mzt-h2', '停用的辦公室', 'mzt', 'office', '', 9, 'FALSE']);
  CAST.forEach((p, i) => {
    app.sheets.staff._data.push(staffRow(p, i));
    const c = CLK[p[2]] || 'hq';
    app.sheets.staff_clock._data.push([p[0], c, c.toUpperCase() + p[0].slice(3), 'staff', 'confirmed', 'created', 'TRUE', '', 'tester', '', '']);
  });
  app.props.STORE_SVC_KEY = SVC;
  app.props.STORE_SSO_UNITS = PILOT + ',nob-gf';
  app.props.REGIONS_ON = '1';
  app.token = (u) => { const r = post(app.sb, 'login', { username: u, password: PW }); return r.ok ? r.data.token : ''; };
  app.perms = (u) => { const r = post(app.sb, 'login', { username: u, password: PW }); return r.ok ? r.data.perms : null; };
  app.adminTok = app.token('BOSS');
  post(app.sb, 'permInit', {}, app.adminTok);
  CAST.filter((p) => p[10]).forEach((p) => {
    const r = post(app.sb, 'permExSave', { emp_no: p[0], perm: p[10], mode: 'add', until: '', note: '測試' }, app.adminTok);
    if (!r.ok) throw new Error('例外沒設成：' + p[0] + ' ' + J(r));
  });
  app.sb.permActingReset_();
  app.who = (sub) => { const r = post(app.sb, 'svcStoreWho', { svc_key: SVC, sub }); return r.ok ? r.data : r; };
  app.ticket = (tok, payload) => post(app.sb, 'ssoTicket', payload, tok);
  app.redeem = (t) => { const r = post(app.sb, 'svcStoreRedeem', { svc_key: SVC, ticket: t, aud: 'store' }); return r.ok ? r.data : r; };
  return app;
}
const menuOf = (perms) => ({ ops: has(perms, 'platform.storeops'), att: has(perms, 'platform.att'), sched: has(perms, 'platform.sched') });

const app = world(readSrc(DIR));
const old = process.env.STOREOPS_OLD_DIR ? world(readSrc(process.env.STOREOPS_OLD_DIR)) : null;

// ============================================================
// 1. 每個身分：選單、入場券、ident 三處一致
// ============================================================
console.log('\n編號｜身分｜改之前｜改之後｜可用的店｜只看的店');
for (const p of CAST) {
  const [emp, , , , , status, was, now, units, view, , rule] = p;
  console.log(`${emp}｜${rule}｜${was ? '看得到' : '看不到'}｜${now ? '看得到' : '看不到'}｜${units.join(' ') || '—'}｜${view.join(' ') || '—'}`);
  const perms = app.perms(emp);
  ok(menuOf(perms).ops === now, `1 ${rule}：營運工具選單 ${now ? '看得到' : '看不到'}`);
  const tok = app.token(emp);
  if (status !== 'active') { ok(!tok && eq(app.who(emp), { sub: emp, active: false }), `1 ${rule}：登入不了、ident 是 inactive`); continue; }
  const t = app.ticket(tok, { aud: 'store', use: 'ops' });
  ok(now ? t.ok === true && /^[0-9a-f]{64}$/.test(t.data.ticket) : t.ok === false && t.code === 'no_perm' && !t.data, `1 ${rule}：直接呼叫後端要營運工具入場券 → ${now ? '拿得到' : 'no_perm'}`, t);
  const id = app.who(emp);
  ok(eq(id.ops_units, units) && eq(id.ops_view_units, view), `1 ${rule}：ident.ops_units／ops_view_units`, [id.ops_units, id.ops_view_units]);
  // 沒帶 use（舊畫面）或考勤、排班：照舊發券，但換到的身分帶同一份 ops_units（營運系統據此拿掉營運功能）
  for (const pl of [{ aud: 'store' }, { aud: 'store', use: 'duty' }, { aud: 'store', use: 'schedule' }]) {
    const x = app.ticket(tok, pl);
    ok(x.ok === true && eq(app.redeem(x.data.ticket).ops_units, units), `1 ${rule}：${pl.use || '沒帶 use'} 的入場券照舊發，換到的 ops_units 一樣`);
  }
}
ok(CAST.every((p) => p[8].every((u) => ALL.includes(u)) && p[9].every((u) => p[8].includes(u))), '1 ops_view_units 一定在 ops_units 裡；兩份都只有小辛辣、墨竹亭的門市');

// 管理員、系統帳號
{
  ok(has(app.perms('BOSS'), '*') && app.ticket(app.adminTok, { aud: 'store', use: 'ops' }).ok === true, '2 R4 系統管理員：照舊（*），拿得到營運工具入場券');
  const a = app.who('U:a001');
  ok(eq(a.ops_units, ALL) && eq(a.ops_view_units, []) && has(a.units_managed, 'ck') && has(a.units_managed, 'yiwu-js'), '2 R5／R6 管理員：ops_units 沒有央廚與一悟，units_managed（排班、考勤用）照舊含央廚與一悟', [a.ops_units, a.units_managed]);
  ok(app.ticket(app.token('HRUSER'), { aud: 'store', use: 'ops' }).code === 'no_emp', '2 非同仁的系統帳號：照舊 no_emp');
  for (const bad of ['x', '', null, 1, ['ops'], {}]) { const r = app.ticket(app.token('DZY124'), { aud: 'store', use: bad }); ok(bad === '' ? r.ok === true : r.code === 'bad_input', '2 use 填錯不會當成考勤放行（空字串＝沒帶）：' + J(bad), r); }
}

// 總開關、辦公室所屬品牌沒有試點店
{
  const keep = app.props.STORE_SSO_UNITS;
  app.props.STORE_SSO_UNITS = '';
  ok(CAST.every((p) => !menuOf(app.perms(p[0])).ops), '3 總開關空：全部看不到');
  ok(eq(app.who('U:a001').ops_units, []) && eq(app.who('DZY113').ops_units, []), '3 總開關空：ops_units 也是空的');
  app.props.STORE_SSO_UNITS = 'ck,mzt-gf,yiwu-js';
  ok(menuOf(app.perms('DZY116')).ops && !menuOf(app.perms('DZY113')).ops && !menuOf(app.perms('DZY111')).ops, '3 小辛辣沒有試點店：小辛辣辦公室先不顯示（進去沒有店可選），墨竹亭辦公室不受影響');
  app.props.STORE_SSO_UNITS = keep;
}

// R8 品牌只看 parent
if (typeof app.sb.storeOpsBrand_ !== 'function') ok(false, '4 R8 沒有 storeOpsBrand_（舊程式）');
else {
  const sb = app.sb, org = sb.stfReadOrg_();
  ok(eq(['mala-gf', 'mala-hq', 'mzt-rg', 'mzt-wx', 'mzt-hq'].map((u) => sb.storeOpsBrand_(u, org)), ['mala', 'mala', 'mzt', 'mzt', 'mzt']), '4 R8 storeOpsBrand_：門市與品牌辦公室回 parent');
  ok(['yiwu-js', 'yiwu-hq', 'ck', 'dzy-hq', 'nob-gf', 'mzt-h2', 'mala-xx', '', null, undefined].every((u) => sb.storeOpsBrand_(u, org) === ''), '4 R8 一悟、央廚、總部、沒填品牌、停用、查不到 → 空字串');
  ok(sb.storeOpsBrand_('mala-gf', null) === '' && sb.storeOpsBrand_('mala-gf', { unit: {} }) === '', '4 R8 org 讀不到 → 空字串');
  app.sheets.org._data.push(['unit', 'mala-n1', '新開的店', 'mala', 'store', '', 9, 'TRUE']);
  ok(has(app.who('DZY113').ops_units, 'mala-n1') && !has(app.who('DZY116').ops_units, 'mala-n1'), '4 R8 新開的小辛辣門市自動涵蓋（不用改程式）');
  app.sheets.org._data.pop();
  ok(!/'mala-hq'|'mzt-hq'|'mala-gf'|'mzt-gf'/.test(String(sb.storeOpsScope_) + String(sb.storeOpsBrand_) + String(sb.storeOpsStores_)), '4 R8 判斷裡沒有寫死單位代碼');
}

// R6：改調動即時反映、考勤／排班選單不變（舊值寫死在這裡，由 STOREOPS_OLD_DIR 對照過）
{
  const M = {};
  CAST.forEach((p) => { const m = menuOf(app.perms(p[0])); M[p[0]] = (m.att ? 'A' : '-') + (m.sched ? 'S' : '-'); });
  const WANT = {
    DZY101: 'AS', DZY102: '--', DZY103: '--', DZY104: 'AS', DZY105: 'AS', DZY106: '--', DZY107: '--', DZY108: '--',
    DZY111: 'AS', DZY112: 'AS', DZY113: '-S', DZY114: 'AS', DZY115: 'AS', DZY116: '-S', DZY117: '-S', DZY121: 'AS',
    DZY122: 'AS', DZY123: '-S', DZY124: 'AS', DZY125: '--', DZY131: 'AS', DZY132: '--', DZY133: 'A-', DZY141: '-S',
    DZY142: '-S', DZY151: 'AS', DZY152: 'AS', DZY153: 'AS', DZY154: 'AS', DZY155: 'AS',
    DZY191: 'AS', DZY192: 'AS', DZY193: 'AS', DZY194: 'AS', DZY195: 'AS', DZY196: 'AS', DZY197: 'AS', DZY198: 'AS',
    DZY161: 'AS', DZY162: 'AS',
    DZY163: 'AS', DZY164: 'A-', DZY165: 'A-', DZY166: 'AS', DZY171: '--', DZY172: '--', DZY181: '--', DZY182: '--'
  };
  ok(eq(M, WANT), '5 R6 每個人的考勤管理（A）、排班管理（S）選單跟改之前一樣', M);
}

// 對照改之前（只在給了 STOREOPS_OLD_DIR 時跑）
if (old) {
  for (const p of CAST) {
    const a = menuOf(app.perms(p[0])), b = menuOf(old.perms(p[0]));
    ok(b.ops === p[6] && a.att === b.att && a.sched === b.sched, `7 對照舊版 ${p[11]}：改之前欄位屬實、考勤與排班選單沒變`, [b, a]);
    const x = app.who(p[0]), y = old.who(p[0]);
    delete x.ops_units; delete x.ops_view_units;
    ok(eq(x, y), `7 對照舊版 ${p[11]}：ident 其他欄位逐字相同（考勤名單、排班範圍、作廢、管理單位）`);
  }
  const x = app.who('U:a001'), y = old.who('U:a001');
  delete x.ops_units; delete x.ops_view_units;
  ok(eq(x, y), '7 對照舊版 管理員：ident 其他欄位逐字相同');
}

// 契約範例
{
  const rows = app.sheets.staff._data;
  const fx = FIX.responses.ident_ops_office && FIX.responses.ident_ops_office.data;
  rows.push(staffRow(['DZY064', '許行政', 'mala-hq', '', 'ofs', 'active'], 0));
  rows[rows.length - 1][24] = '2026-01-01';
  app.sheets.users._data.push(userRow(['DZY064', '許行政', 'mala-hq', '', 'ofs', 'active']));
  app.sheets.staff_clock._data.push(['DZY064', 'hq', 'HQ04', 'staff', 'confirmed', 'created', 'TRUE', '', '', '', '']);
  app.props.STORE_SSO_UNITS = 'ck,mala-gf,mala-hq,mzt-gf';
  const got = app.who('DZY064');
  ok(eq(got, fx), '6 契約 ident_ops_office：整份逐欄相同（含欄位順序，ops_units、ops_view_units 在最後）', { got, want: fx });
  ok(typeof FIX.rules.ops_units === 'string' && FIX.rules.ops_units.length > 100 && eq(FIX.requests.ssoTicket_ops.payload, { aud: 'store', use: 'ops' }), '6 契約 rules.ops_units、requests.ssoTicket_ops 有寫');
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
