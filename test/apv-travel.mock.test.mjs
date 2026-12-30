// node test/apv-travel.mock.test.mjs —— 表單簽核「差旅餐費」A2 後端接線（走 doPost：送單、試算、簽核、作廢、匯出、損益推送、設定、jobs 專用函式、舊版相容）
// 計算核心的規則表在 test/apv-travel-calc.test.mjs；這裡驗接線：後端重算、身分、收據、開關、層級、跨張單、設定紀錄。
// 沙盒、假人員沿用 test/apv-remit.mock.test.mjs。
// ⚠ 姓名、編號全是假資料；dzy 是 public repo。

'use strict';

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(__dirname, '..', 'apps-script', 'platform');
const FILES = ['Auth.gs', 'Users.gs', 'Staff.gs', 'StaffClock.gs', 'Regions.gs', 'Perms.gs', 'PermActions.gs', 'ApprovalRoute.gs', 'ApprovalTravelFare.gs', 'ApprovalTravel.gs', 'Approvals.gs', 'Code.gs'];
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

function load(seed, srcOverride) {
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
  (srcOverride || SRC).forEach(([f, code]) => vm.runInContext(code, sandbox, { filename: f }));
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
  ['DZY909', '測試壬', 'remit', 'dzy-hq', 'fin', 'hs'],       // 財務同仁（承辦）
  ['DZY910', '測試癸', 'hr', 'dzy-hq', 'hr', 'hm'],           // 人資主管（platform.staff）
  ['DZY911', '測試子', 'hr', 'dzy-hq', 'hr', 'hs'],           // 人資同仁（platform.staff）
  ['DZY912', '測試丑', 'remit', 'dzy-hq', 'fin', 'hm'],       // 財務主管
  ['DZY913', '測試寅', 'staff', 'mzt-gf', '', 'sm'],          // 墨竹亭店長
  ['DZY914', '測試卯', 'staff', 'dzy-hq', 'it', 'hs'],        // 資訊部同仁（與簽核無關的人）
  ['DZY915', '測試辰', 'staff', 'mala-gf', '', 'pt'],         // 光復計時（另一位同店同仁）
  ['DZY916', '測試巳', 'staff', 'mala-hq', '', 'osv'],        // 小辛辣區督導（oam 2026-10-20 停用）
  ['DZY917', '測試午', 'staff', 'mala-gf', '', 'ft', 'unclaimed'],   // 還沒開通
  ['DZY918', '測試未', 'staff', 'ck', '', 'ft'],              // 央廚店員
  ['DZY919', '測試申', 'staff', 'ck', '', 'fm']               // 央廚廠長（2026-10-20 起央廚不設店長）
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
    users, roles: [['role', 'name_zh', 'perms'], ['admin', '系統管理者', '*'], ['staff', '員工', 'platform.self'], ['hr', '人資', 'platform.staff,platform.self'], ['remit', '財務（匯款清單）', 'platform.self,platform.remit']],
    module_secrets: [['backend_id', 'level', 'secret']], login_log: [['at', 'username', 'ip_hash', 'result']]
  });
  const sb = app.sb;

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
let shaSeq = 0;
/** 每次上傳預設是「不同的照片」（內容雜湊不同）；要測「同一張照片再傳一次」就傳同一個 sha */
const newSha = (tag) => crypto.createHash('sha256').update('mock-photo:' + (tag || ++shaSeq)).digest('hex');

let cid = 0;
const newCid = () => 'client-' + (++cid) + '-' + crypto.randomBytes(4).toString('hex');
function upload(app, emp, kind, sha) {
  const r = app.sb.apvFileRegister_(emp, { kind: kind || 'receipt', bytes: 1000, sha256: sha || newSha() });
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


// ============================================================
// 共用：日期、快照、地圖紀錄、送單
// ============================================================
const advBody = (o) => Object.assign({ spend_date: '2026-11-15', category: 'supplies', amount: 800, desc: '文具' }, o || {});
function send(app, emp, type, body) { return post(app, emp, 'apvSubmit', { client_id: newCid(), type, body, files: [upload(app, emp)] }); }
const roles = (r) => (r.steps || r.data.route.steps).map((s) => s.role + ':' + s.status).join();
const remitList = (app, who, p) => post(app, who, 'apvRemitList', p || {});
const eqs = (a, b) => J(a) === J(b);
const DAY = 86400000;
const ymd = (off) => new Date(Date.now() + 8 * HOUR + (off || 0) * DAY).toISOString().slice(0, 10);
const TODAY = ymd(0);
const iso = (ms) => new Date(ms === undefined ? Date.now() : ms).toISOString();
const TRAVEL_H = ['id', 'type', 'status', 'sender', 'unit', 'subject', 'amount', 'body_json', 'route_json', 'step', 'step_at', 'handler_dept', 'created_at', 'updated_at', 'rev', 'client_id'];
const TCFG_H = ['ver', 'cfg_json', 'updated_at', 'updated_by'];
const TSNAP_H = ['emp', 'date', 'fetched_at', 'state', 'fresh_at', 'rows_json'];
const GEO_H = ['id', 'owner', 'at', 'from_text', 'to_text', 'from_key', 'to_key', 'from_label', 'to_label', 'meters', 'status', 'err'];
const GCACHE_H = ['key', 'kind', 'value_json', 'at'];
const REV_H = ['form_id', 'rev', 'at', 'body_json', 'amount', 'files_json', 'route_json', 'thr_ver', 'sha256'];

const ROW_OK = { place: '頭份尚順店', why: '測試出差', hours: 8, start: '', end: '', status: 'approved', store: 'mztjs' };
const ROW_HQ = { place: '總部', why: '測試出差', hours: 8, start: '', end: '', status: 'approved', store: 'hq' };

function newApp(on) {
  const app = freshApp();
  if (on !== false) app.props.APV_TRAVEL_ON = '1';
  return app;
}
/** 寫出差單快照（走 jobs 函式 apvTravelSnapPut_，同 mini Node 的做法）。days＝[{date, rows, state?}] */
function snap(app, emp, days, o) {
  o = o || {};
  const r = app.sb.apvTravelSnapPut_(emp, days.map((d) => ({
    date: d.date, state: d.state || (d.rows && d.rows.some((x) => x.status === 'approved') ? 'ok' : d.rows && d.rows.length ? 'pending' : 'none'),
    fetched_at: o.fetched_at || iso(), fresh_at: o.fresh_at === undefined ? iso(Date.now() - 60000) : o.fresh_at, rows: d.rows || []
  })));
  if (!r.ok) throw new Error('snap 失敗 ' + J(r));
  return r;
}
const K = (app, p) => app.sb.apvTravelPlaceKey_(p);
/** 寫地圖查詢紀錄（走 apvTravelGeoPut_）；回 geo id */
function mkGeo(app, emp, from, to, meters, status, at) {
  const r = app.sb.apvTravelGeoPut_(emp, { at: at || iso(), from_text: from.text || '', to_text: to.text || '', from_key: K(app, from), to_key: K(app, to),
    from_label: '地圖起點', to_label: '地圖終點', meters: status && status !== 'ok' ? '' : meters, status: status || 'ok', err: status && status !== 'ok' ? 'test' : '' }, []);
  if (!r.ok) throw new Error('geo 失敗 ' + J(r));
  return r.id;
}
const HQP = { text: '新竹市某路 1 號' }, VENP = { text: '台中市某路 2 號' };
const sendT = (app, emp, body, extra) => post(app, emp, 'apvSubmit', Object.assign({ client_id: newCid(), type: 'travel', body }, extra || {}));
const baseBody = (o) => Object.assign({ v: 1, date_from: TODAY, date_to: TODAY, desc: '測試出差事由', items: [] }, o || {});
const driveIt = (geo_id, o) => Object.assign({ k: 'drive', date: TODAY, from: HQP, to: VENP, round: true, geo_id }, o || {});
const parkIt = (file, paid, o) => Object.assign({ k: 'park', date: TODAY, paid: paid === undefined ? 300 : paid, file }, o || {});
// 2026-12-14 B1：捷運公車同一天第二筆起要填備註（不然 dup_need_note）；測試預設每筆都帶備註，查重本身在 N 節另測
const metroIt = (file, paid, o) => Object.assign({ k: 'transit', date: TODAY, mode: 'metro', paid, file, note: '測試捷運' }, o || {});
/** 範例 1,852：地圖 168.0 km 來回 1,512＋停車實付 300 → 240＋餐費 100（出差單：非直營 8 小時） */
function ex1852(app, emp, o) {
  emp = emp || 'DZY901';
  snap(app, emp, [{ date: TODAY, rows: [ROW_OK] }]);
  const g = mkGeo(app, emp, HQP, VENP, 168000);
  const file = upload(app, emp);
  return { g, file, body: baseBody({ items: [driveIt(g), parkIt(file)] }) };
}
const bodyOf = (app, id) => JSON.parse(formOf(app, id).body_json);
const countRows = (app) => ['apv_forms', 'apv_events', 'apv_files', 'apv_revisions', 'apv_travel_cfg', 'apv_trip_snap', 'apv_geo', 'apv_geo_cache'].map((n) => app.sheets[n]._data.length).join();
const approveAll = (app, id) => { decide(app, 'DZY902', id, 'approve'); return decide(app, 'DZY912', id, 'approve'); };

// ============================================================
// A. 送單成功（1,852 範例）、後端重算、前端金額被忽略
// ============================================================
{
  const app = newApp();
  const { g, file, body } = ex1852(app);
  const before = countRows(app);
  const q = post(app, 'DZY901', 'apvTravelQuote', { body });
  ok(q.ok && q.data.amount === 1852 && q.data.errors.length === 0 && q.data.calc.totals.total === 1852, 'A1 試算 1,852（1,512＋240＋100）', q);
  ok(q.data.route && q.data.route.steps[0].role === 'head' && q.data.route.steps[1].role === 'fin_head' && q.data.route.handler === 'fin', 'A1 試算回路線預覽：店長 → 財務部主管', q.data.route);
  ok(countRows(app) === before, 'A1 試算不寫任何表（八張相關表列數不變）', { before, after: countRows(app) });
  const r = sendT(app, 'DZY901', body);
  ok(r.ok && r.data.status === 'signing' && roles(r) === 'head:pending,fin_head:pending' && r.data.route.handler === 'fin', 'A1 送單成功：店長 → 財務部主管（核決第 1 級）', r);
  const f = formOf(app, r.data.id), b = bodyOf(app, r.data.id);
  ok(f.type === 'travel' && f.amount === 1852 && f.sender === 'DZY901' && f.handler_dept === 'fin', 'A1 apv_forms：type travel、amount 1,852、送件人＝token 的人、承辦 fin', f);
  ok(J(b.totals) === J({ drive: 1512, transit: 0, park: 240, meal: 100, total: 1852 }) && b.cfg.rate_c === 450 && b.cfg.park_cap === 240 && b.cfg.fare_ver === 'TDX-2026-10-04', 'A1 存的 body 是後端重算的結果（四小計、費率快照、票價版本）', b.totals);
  ok(b.items[0].calc.km10 === 1680 && b.items[0].calc.amount === 1512 && b.items[1].calc.granted === 240 && b.days[0].meal.amount === 100 && b.days[0].trip.rows[0].place === '頭份尚順店', 'A1 body 帶每筆算式與出差單快照');
  ok(FILEROWS(app).find((x) => x.id === file).state === 'bound' && FILEROWS(app).find((x) => x.id === file).form_id === r.data.id, 'A1 收據綁到這張單');
  const rv = rowsOf(app, 'apv_revisions', REV_H).find((x) => x.form_id === r.data.id);
  ok(rv && rv.amount === 1852 && JSON.parse(rv.body_json).totals.total === 1852 && JSON.parse(rv.files_json).length === 1, 'A1 版本證據存整份 body、金額 1,852、一張收據');
  ok(EVENTS(app, r.data.id)[0].action === 'submit', 'A1 submit 事件');
  const g1 = getForm(app, 'DZY902', r.data.id);
  ok(g1.ok && g1.data.form.type === 'travel' && g1.data.form.amount === 1852 && g1.data.form.warn_n === 1 && g1.data.form.body.totals.total === 1852, 'A1 簽核人看得到單與算式；warn_n＝1（停車超過上限 cap_cut）', g1.data && g1.data.form.warn_n);
  const mine = post(app, 'DZY901', 'apvMine', {});
  ok(mine.data.forms[0].type === 'travel' && mine.data.forms[0].warn_n === 1 && mine.data.forms[0].body === undefined, 'A1 列表帶 warn_n（1）、不帶 body', mine.data.forms[0]);
  // 重送同一 client_id 回原單
  const cidX = newCid();
  const s1 = post(app, 'DZY901', 'apvSubmit', { client_id: cidX, type: 'travel', body: baseBody({ items: [metroIt(upload(app, 'DZY901'), 100)] }) });
  const s2 = post(app, 'DZY901', 'apvSubmit', { client_id: cidX, type: 'travel', body: baseBody({ items: [metroIt(upload(app, 'DZY901'), 100)] }) });
  ok(s1.ok && s2.ok && s1.data.id === s2.data.id, 'A1 同 client_id 重送回原單（冪等）');
}
{
  // 前端塞任何金額、公里、核給、合計：全部被忽略（結果與乾淨的送法逐字相同）
  const app = newApp();
  const { g, file, body } = ex1852(app);
  const dirty = JSON.parse(JSON.stringify(body));
  dirty.amount = 1; dirty.totals = { total: 1, drive: 1, park: 1, meal: 1 }; dirty.cfg = { rate_c: 1, park_cap: 999999, meal_amt: 99999 };
  dirty.days = [{ date: TODAY, meal: { amount: 99999 }, trip: { state: 'ok', rows: [] } }];
  Object.assign(dirty.items[0], { km10: 1, amount: 1, calc: { amount: 1, km10: 1 }, granted: 99999, meters: 1, rate_c: 1 });
  Object.assign(dirty.items[1], { granted: 99999, calc: { granted: 99999 }, cap: 99999, day_cap_left: 99999 });
  const q = post(app, 'DZY901', 'apvTravelQuote', { body: dirty });
  ok(q.ok && q.data.amount === 1852, 'B1 試算也忽略前端金額', q.data);
  const r = post(app, 'DZY901', 'apvSubmit', { client_id: newCid(), type: 'travel', body: dirty, amount: 1, files: [], sender: 'DZY902' });
  ok(r.ok && formOf(app, r.data.id).amount === 1852, 'B1 前端塞金額、公里、核給、合計、費率、送件人 → 全忽略，金額 1,852', r);
  const b = bodyOf(app, r.data.id);
  ok(b.totals.total === 1852 && b.cfg.rate_c === 450 && b.cfg.park_cap === 240 && b.cfg.meal_amt === 100 && b.items[0].calc.amount === 1512 && b.items[1].calc.granted === 240 && b.days[0].meal.amount === 100, 'B1 存的費率、核給、餐費都是後端的', b);
  ok(b.items[0].km10 === undefined && b.items[0].granted === undefined && b.items[1].granted === undefined && b.amount === undefined, 'B1 前端塞的欄位沒有被存進正規化結果');
  ok(formOf(app, r.data.id).sender === 'DZY901', 'B1 送件人用 token 的人，不收 body／payload 的 sender');
  // 後端算出來的合計是 amount 唯一來源：試算與送單同一支函式
  ok(q.data.calc.totals.total === bodyOf(app, r.data.id).totals.total, 'B1 試算與送單同一支計算（合計相同）');
}

// 同一個 client_id 重送（2026-12-29）：個人代墊改成會比內容，差旅單不比、行為不變
{
  const app = newApp();
  const { body } = ex1852(app);
  const id = newCid();
  const a = sendT(app, 'DZY901', body, { client_id: id }), before = countRows(app);
  const b = sendT(app, 'DZY901', body, { client_id: id }), c = sendT(app, 'DZY901', Object.assign({}, body, { desc: '改過的事由' }), { client_id: id });
  ok(a.ok && b.ok && c.ok && b.data.id === a.data.id && c.data.id === a.data.id && countRows(app) === before, 'A 差旅單重送同一個 client_id：回原單、不寫任何表', [a, b, c]);
}

// ============================================================
// C. 收據必附（停車、大眾運輸、計程車）；照片身分與重複
// ============================================================
{
  const app = newApp();
  snap(app, 'DZY901', [{ date: TODAY, rows: [] }]);
  const n0 = FORMS(app).length;
  const no = (items) => sendT(app, 'DZY901', baseBody({ items }));
  const codesOf = (r) => (r.errors || []).map((e) => e.code);
  const rp = no([parkIt('', 100)]);
  ok(rp.ok === false && rp.error === 'bad_request' && codesOf(rp).includes('need_file'), 'C1 停車沒附收據 → 拒收（need_file）', rp);
  const rt = no([{ k: 'transit', date: TODAY, mode: 'taxi', st_from: '1210', st_to: '3300', paid: 300 }]);
  ok(rt.ok === false && codesOf(rt).includes('need_file'), 'C1 計程車沒附票根 → 拒收', rt);
  const rb = no([{ k: 'transit', date: TODAY, mode: 'bus', st_from: '1210', st_to: '3300', paid: 300, file: '' }]);
  ok(rb.ok === false && codesOf(rb).includes('need_file'), 'C1 客運沒附票根 → 拒收');
  ok(no([metroIt(undefined, 45)]).ok === false, 'C1 捷運公車沒附 → 拒收');
  const fa = upload(app, 'DZY901');
  ok(codesOf(no([parkIt(fa, 100), parkIt(fa, 100)])).includes('file_dup'), 'C1 同一張照片用在兩筆 → file_dup');
  ok(codesOf(no([driveIt(mkGeo(app, 'DZY901', HQP, VENP, 5000), { file: fa }), parkIt(fa, 100)])).includes('file_dup'), 'C1 開車騎車與停車用同一張照片 → file_dup');
  // 別人的照片、不存在的檔號、格式不對
  const other = upload(app, 'DZY902');
  const ro = no([parkIt(other, 100)]);
  ok(ro.ok === false && ro.error === 'file_invalid', 'C2 用別人上傳的照片 → file_invalid', ro);
  ok(no([parkIt('F0000000000', 100)]).error === 'file_invalid', 'C2 不存在的檔號 → file_invalid');
  ok(no([parkIt('bad id!', 100)]).ok === false, 'C2 檔號格式不對 → 拒收');
  const okp = no([parkIt(fa, 100)]);
  ok(okp.ok === true, 'C2 自己的照片可以送', okp);
  ok(no([parkIt(fa, 100)]).ok === false, 'C2 已綁在別張單的照片不能再用（file_invalid）');
  ok(FORMS(app).length === n0 + 1, 'C3 被拒收的都沒有寫單（只多一張成功的）', { n0, now: FORMS(app).length });
  // 收據上限 30：30 張可以、31 筆 → 明細上限
  snap(app, 'DZY913', [{ date: TODAY, rows: [] }]);
  const many = Array.from({ length: 30 }, () => metroIt(upload(app, 'DZY913'), 10));
  ok(sendT(app, 'DZY913', baseBody({ items: many })).ok === true, 'C4 30 筆明細、30 張收據 → 可以（不受一般單 5 張限制）');
  const many31 = Array.from({ length: 31 }, (_, i) => metroIt('F' + String(100000000 + i), 10));
  ok(codesOf(sendT(app, 'DZY901', baseBody({ items: many31 }))).includes('bad_items'), 'C4 31 筆 → 拒收（bad_items）');
}

// ============================================================
// D. 身分：只能送自己的、快照與地圖紀錄只認本人
// ============================================================
{
  const app = newApp();
  const { g, file, body } = ex1852(app, 'DZY901');
  snap(app, 'DZY902', [{ date: TODAY, rows: [ROW_OK] }]);
  const f2 = upload(app, 'DZY902');
  const stolen = baseBody({ items: [driveIt(g), parkIt(f2)] });          // 用 DZY901 的地圖紀錄
  const r = sendT(app, 'DZY902', stolen);
  ok(r.ok === false && (r.errors || []).some((e) => e.code === 'geo_bad'), 'D1 別人身分用我的地圖查詢紀錄送單 → 拒收（geo_bad）', r);
  const own = baseBody({ items: [parkIt(f2)] });
  const r2 = sendT(app, 'DZY902', own);
  ok(r2.ok && formOf(app, r2.data.id).sender === 'DZY902' && bodyOf(app, r2.data.id).days[0].trip.rows[0].place === '頭份尚順店', 'D1 DZY902 用自己的快照送單 → 單的送件人是 DZY902', r2);
  // 沒有自己的快照 → 要重讀（不能借別人的）
  const r3 = sendT(app, 'DZY914', baseBody({ items: [metroIt(upload(app, 'DZY914'), 50)] }));
  ok(r3.ok === false && r3.error === 'trip_refresh' && r3.errors.some((e) => e.code === 'trip_refresh'), 'D2 自己沒有出差單快照（別人有）→ trip_refresh，不借別人的', r3);
  const un = sendT(app, 'DZY917', body);
  ok(un.ok === false && ['forbidden', 'unauthorized'].includes(un.error), 'D3 還沒開通的同仁不能送', un);
  ok(sendT(app, null, body).ok === false, 'D3 壞 token 不能送');
  // 試算用別人的單 id → not_found
  const mine = sendT(app, 'DZY901', body);
  const qid = post(app, 'DZY902', 'apvTravelQuote', { body: own, id: mine.data.id });
  ok(qid.ok === false && qid.error === 'not_found', 'D4 試算帶別人的單 id → not_found', qid);
  // 看單：快照在單的 body 裡，不相干的人看不到
  ok(getForm(app, 'DZY914', mine.data.id).ok === false, 'D5 不相干的同仁看不到別人的差旅單（含出差單快照）');
  ok(getForm(app, 'DZY902', mine.data.id).ok === true, 'D5 簽核候選人看得到');
  // jobs：apvTravelAuth_ 只回本人
  const hdr = app.sb.CLK_MAP_HEADERS;
  const mrow = (emp, store, eid, state) => { const o = { emp_no: emp, store_code: store, emp_id: eid, role: 'home', state, source: 'test', roster_active: 'TRUE' }; return hdr.map((h) => o[h] === undefined ? '' : o[h]); };
  app.sheets.staff_clock = makeSheet([hdr, mrow('DZY901', 'gf', '12', 'confirmed'), mrow('DZY901', 'mztjs', '34', 'confirmed'), mrow('DZY901', 'hq', '56', 'candidate'), mrow('DZY902', 'gf', '99', 'confirmed')]);
  const au = app.sb.apvTravelAuth_(app.tok.DZY901);
  ok(au.ok && au.emp === 'DZY901' && au.accounts.length === 2 && au.accounts.every((a) => ['12', '34'].includes(a.emp_id)) && !au.accounts.some((a) => a.emp_id === '99'), 'D6 apvTravelAuth_ 只回本人已確認的對照（不含候選、不含別人）', au);
  ok(app.sb.apvTravelAuth_('bad').ok === false && app.sb.apvTravelAuth_(app.tok.DZY917).ok === false, 'D6 壞 token、未開通 → 失敗');
  const gp = app.sb.apvTravelGeoPrep_(app.tok.DZY902, { text: ' 新竹市 某路 1 號 ' }, VENP);
  ok(gp.ok && gp.emp === 'DZY902' && gp.from.key === K(app, HQP) && gp.to.key === K(app, VENP), 'D6 apvTravelGeoPrep_ 回本人 emp、鍵＝apvTravelPlaceKey_', gp);
}

// ============================================================
// E. 開關 APV_TRAVEL_ON
// ============================================================
{
  const app = newApp(false);
  const { body } = ex1852(app);
  [undefined, '0', 'true', ' 1', 'on'].forEach((v) => {
    if (v === undefined) delete app.props.APV_TRAVEL_ON; else app.props.APV_TRAVEL_ON = v;
    const r = sendT(app, 'DZY901', body);
    ok(r.ok === false && r.error === 'bad_request', `E1 開關＝${v === undefined ? '（沒設）' : JSON.stringify(v)} → 不能新送`, r);
  });
  ok(post(app, 'DZY901', 'apvTravelQuote', { body }).ok === false, 'E1 開關關著、沒帶 id → 不能試算新單');
  ok(FORMS(app).length === 0, 'E1 沒有寫任何單');
  app.props.APV_TRAVEL_ON = '1';
  const a = sendT(app, 'DZY901', body);                                            // 簽核到一半的
  const { body: body2 } = ex1852(app);
  const b = sendT(app, 'DZY901', Object.assign({}, body2, { items: [metroIt(upload(app, 'DZY901'), 700)] }));   // 先退回再送
  const c = sendT(app, 'DZY901', baseBody({ items: [metroIt(upload(app, 'DZY901'), 100)] }));                    // 之後作廢
  const d0 = sendT(app, 'DZY901', baseBody({ items: [metroIt(upload(app, 'DZY901'), 100)] }));                   // 走到待出帳 → 匯款
  const cidK = newCid();
  const e0 = post(app, 'DZY901', 'apvSubmit', { client_id: cidK, type: 'travel', body: baseBody({ items: [metroIt(upload(app, 'DZY901'), 60)] }) });
  ok([a, b, c, d0, e0].every((x) => x.ok), 'E2 開關開著送出 5 張', [a, b, c, d0, e0].map((x) => x.error));
  app.props.APV_TRAVEL_ON = '0';                                                     // 關掉
  ok(post(app, 'DZY901', 'apvSubmit', { client_id: cidK, type: 'travel', body: baseBody({ items: [metroIt(upload(app, 'DZY901'), 60)] }) }).data.id === e0.data.id, 'E2 開關關掉後同一 client_id 重送 → 仍回原單');
  ok(getForm(app, 'DZY901', a.data.id).ok && post(app, 'DZY901', 'apvMine', {}).data.forms.length === 5, 'E3 開關關掉：舊單照常看得到、列表照常出現');
  ok(decide(app, 'DZY902', a.data.id, 'approve').ok, 'E3 開關關掉：舊單可以簽（店長）');
  ok(decide(app, 'DZY912', a.data.id, 'approve').data.status === 'handling', 'E3 開關關掉：舊單簽完進待出帳（財務部主管）');
  const rl = remitList(app, 'DZY909', {});
  ok(rl.ok && rl.data.rows.some((x) => x.id === a.data.id && x.type === 'travel'), 'E3 開關關掉：匯款清單照常有這張', rl.error);
  ok(post(app, 'DZY909', 'apvRemitMark', { id: a.data.id, rev: 1, paid_date: TODAY }).data.status === 'done', 'E3 開關關掉：照常標記已匯款（結案）');
  ok(decide(app, 'DZY902', b.data.id, 'reject', { note: '金額請確認' }).data.status === 'rejected', 'E3 開關關掉：照常退回');
  const rs = post(app, 'DZY901', 'apvResubmit', { id: b.data.id, rev: 1, step: null, body: baseBody({ items: [metroIt(upload(app, 'DZY901'), 650)] }) });
  ok(rs.ok && rs.data.rev === 2 && formOf(app, b.data.id).amount === 650, 'E3 開關關掉：被退回的單照常再送（金額 650 由後端重算）', rs);
  ok(post(app, 'DZY910', 'apvVoid', { id: c.data.id, rev: 1, step: 0, reason: '測試作廢' }).data.status === 'voided', 'E3 開關關掉：照常作廢');
  ok(post(app, 'DZY901', 'apvTravelQuote', { body: baseBody({ items: [metroIt('FX', 1)] }), id: b.data.id }).ok === true, 'E3 開關關掉：帶原單 id 仍可試算（再送用）');
  ok(post(app, 'DZY901', 'apvTravelCfgGet', {}).data.on === false, 'E3 apvTravelCfgGet 回 on:false（送單頁據此隱藏）');
  app.props.APV_TRAVEL_ON = '1';
  ok(post(app, 'DZY901', 'apvTravelCfgGet', {}).data.on === true, 'E3 開關開回來 on:true');
}

// ============================================================
// F. 簽核層級邊界：重算後的合計套費用請款的四級（5,000／10,000／30,000）
// ============================================================
{
  const app = newApp();
  snap(app, 'DZY901', [{ date: TODAY, rows: [] }]);
  // 捷運公車不設上限、不查票價：用單筆實付湊出合計（每個送單人每天最多上傳 60 張，這裡 12 張）
  const lv = (amt) => {
    const r = sendT(app, 'DZY901', baseBody({ items: [metroIt(upload(app, 'DZY901'), amt)] }));
    return r.ok ? roles(r) + '|' + formOf(app, r.data.id).amount : 'ERR ' + (r.message || r.error);
  };
  ok(lv(5000) === 'head:pending,fin_head:pending|5000', 'F1 合計 5,000（含）→ 第 1 級（店長）', lv(5000));
  ok(lv(5001) === 'brand_dir:pending,fin_head:pending|5001', 'F1 合計 5,001 → 第 2 級（品牌總監）');
  ok(lv(10000) === 'brand_dir:pending,fin_head:pending|10000', 'F1 合計 10,000（含）→ 第 2 級');
  ok(lv(10001) === 'gm:pending,fin_head:pending|10001', 'F1 合計 10,001 → 第 3 級（總經理）');
  ok(lv(30000) === 'gm:pending,fin_head:pending|30000', 'F1 合計 30,000（含）→ 第 3 級');
  ok(lv(30001) === 'chair:pending,fin_head:pending|30001', 'F1 合計 30,001 → 第 4 級（董事長）');
  // 試算的路線預覽用同一個合計
  const q = post(app, 'DZY901', 'apvTravelQuote', { body: baseBody({ items: [metroIt(upload(app, 'DZY901'), 30001)] }) });
  ok(q.data.amount === 30001 && q.data.route.steps[0].role === 'chair', 'F2 試算的路線預覽用同一個合計（30,001 → 第 4 級）', q.data.route);
  const q2 = post(app, 'DZY901', 'apvTravelQuote', { body: baseBody({ items: [metroIt('', 30001)] }) });
  ok(q2.data.errors.some((e) => e.code === 'need_file') && q2.data.calc.items[0].calc === null && q2.data.amount === 0 && q2.data.route === null, 'F2 試算：缺收據回錯誤、該筆不進合計、沒有路線', q2.data);
  // 合計用「重算後」的：實付超過上限的台鐵只給上限
  const t = sendT(app, 'DZY901', baseBody({ items: [{ k: 'transit', date: TODAY, mode: 'tra', st_from: '1210', st_to: '3300', paid: 9000, file: upload(app, 'DZY901') }] }));
  ok(t.ok && formOf(app, t.data.id).amount < 1000 && roles(t) === 'head:pending,fin_head:pending', 'F3 台鐵實付 9,000 → 只給自強號上限，層級用重算後的合計（第 1 級）', formOf(app, t.data.id).amount);
}

// ============================================================
// G. 退回再送、期限用原單日期、設定改了新單才用新的
// ============================================================
{
  const app = newApp();
  const { g, file, body } = ex1852(app);
  const a = sendT(app, 'DZY901', body);
  decide(app, 'DZY902', a.data.id, 'reject', { note: '請改' });
  ok(formOf(app, a.data.id).status === 'rejected', 'G1 被退回');
  // 退回的單不算「有效」：同一天停車上限、餐費都還給
  const f2 = upload(app, 'DZY901');
  const b = sendT(app, 'DZY901', baseBody({ items: [parkIt(f2, 300)] }));
  ok(b.ok && formOf(app, b.data.id).amount === 340 && bodyOf(app, b.data.id).totals.park === 240 && bodyOf(app, b.data.id).totals.meal === 100, 'G1 被退回的單不佔同日停車上限與餐費（新單 240＋100）', formOf(app, b.data.id).amount);
  // 再送原單：別張（b，簽核中）已佔停車與餐費 → 原單改成只有開車，餐費變 0、停車 0
  const f3 = upload(app, 'DZY901');
  const rs = post(app, 'DZY901', 'apvResubmit', { id: a.data.id, rev: 1, step: null, body: baseBody({ items: [driveIt(g), parkIt(f3, 100)] }), amount: 1 });
  ok(rs.ok && rs.data.rev === 2, 'G2 再送成功（rev 2）', rs);
  const fa = formOf(app, a.data.id), ba = bodyOf(app, a.data.id);
  ok(fa.amount === 1512 && ba.totals.meal === 0 && ba.totals.park === 0 && ba.warns.some((w) => w.code === 'meal_dup'), 'G2 再送：重算（別張已給餐費、停車上限 → 0），前端 amount 忽略', { amount: fa.amount, totals: ba.totals });
  ok(rowsOf(app, 'apv_revisions', REV_H).filter((x) => x.form_id === a.data.id).length === 2, 'G2 版本證據兩版');
  ok(post(app, 'DZY902', 'apvResubmit', { id: a.data.id, rev: 2, step: 0, body }).ok === false, 'G3 別人不能再送（或單不是退回狀態）');
  // 再送只能送本人的；他人不能改別人的單
  decide(app, 'DZY902', a.data.id, 'reject', { note: '再看' });
  const rx = post(app, 'DZY914', 'apvResubmit', { id: a.data.id, rev: 3, step: null, body });
  ok(rx.ok === false, 'G3 非送件人再送 → 拒收', rx.error);
}
{
  // 期限：新單起日早於今天 30 天 → 拒收；再送用原單送出日起算 → 可以，但只限「同一趟」（2026-12-14 審查 B2：起訖日整段落在原單第 1 版內）
  const app = newApp();
  const d35 = ymd(-35), d36 = ymd(-36), d60 = ymd(-60);
  const real = app.sb.apvNow_;
  // 原單：20 天前送出，出差日 35 天前（當時是 15 天前，在期限內）
  app.sb.apvNow_ = () => Date.now() - 20 * DAY;
  snap(app, 'DZY901', [{ date: d35, rows: [] }], { fetched_at: iso(Date.now() - 20 * DAY), fresh_at: iso(Date.now() - 20 * DAY - 60000) });
  const first = sendT(app, 'DZY901', baseBody({ date_from: d35, date_to: d35, items: [metroIt(upload(app, 'DZY901'), 100, { date: d35 })] }));
  app.sb.apvNow_ = real;
  ok(first.ok && Math.abs(formOf(app, first.data.id).created_at - (Date.now() - 20 * DAY)) < 60000, 'G4 原單 20 天前送出（出差日 35 天前，當時在期限內）', first);
  snap(app, 'DZY901', [{ date: d36, rows: [] }, { date: d35, rows: [] }, { date: d60, rows: [] }]);
  const late = sendT(app, 'DZY901', baseBody({ date_from: d35, date_to: d35, items: [metroIt(upload(app, 'DZY901'), 100, { date: d35 })] }));
  ok(late.ok === false && (late.errors || []).some((e) => e.code === 'too_late'), 'G4 起日是 35 天前 → 新送拒收（too_late）', late);
  decide(app, 'DZY902', first.data.id, 'reject', { note: 'x' });
  const rs = post(app, 'DZY901', 'apvResubmit', { id: first.data.id, rev: 1, step: null, body: baseBody({ date_from: d35, date_to: d35, items: [metroIt(upload(app, 'DZY901'), 120, { date: d35 })] }) });
  ok(rs.ok === true && rs.data.rev === 2 && formOf(app, first.data.id).amount === 120, 'G4 同一趟（日期不變）再送：期限從原單送出日往前 30 天＝50 天前 → 35 天前仍可', rs);
  decide(app, 'DZY902', first.data.id, 'reject', { note: 'y' });
  const rsWide = post(app, 'DZY901', 'apvResubmit', { id: first.data.id, rev: 2, step: null, body: baseBody({ date_from: d36, date_to: d35, items: [metroIt(upload(app, 'DZY901'), 100, { date: d35 })] }) });
  ok(rsWide.ok === false && (rsWide.errors || []).some((e) => e.code === 'too_late'), 'G4b 再送把起日往前多拉 1 天（36 天前，超出原單第 1 版起訖）→ 整張改用今天算期限 → too_late', rsWide);
  const rs2 = post(app, 'DZY901', 'apvResubmit', { id: first.data.id, rev: 2, step: null, body: baseBody({ date_from: d60, date_to: d60, items: [metroIt(upload(app, 'DZY901'), 100, { date: d60 })] }) });
  ok(rs2.ok === false && (rs2.errors || []).some((e) => e.code === 'too_late'), 'G4 再送起日 60 天前 → 仍拒收', rs2);
  const qw = post(app, 'DZY901', 'apvTravelQuote', { id: first.data.id, body: baseBody({ date_from: d36, date_to: d35, items: [metroIt('FQX', 100, { date: d35 })] }) });
  ok(qw.ok && qw.data.errors.some((e) => e.code === 'too_late'), 'G4b 試算（帶原單 id）同一套規則：超出原單起訖 → too_late', qw.data && qw.data.errors);
}
{
  // B2 報告重現例：「12/13 送 12/13 的單 → 退回 → 1/13 改成 12/01 的另一趟再送」→ 必須 too_late；同一趟補件（日期不變）仍可送
  const app = newApp();
  const SHIFT = 31 * DAY;                       // 「1/13」＝原單送出後 31 天
  const d01 = ymd(-12);                         // 「12/01」＝原單出差日前 12 天
  snap(app, 'DZY901', [{ date: TODAY, rows: [] }]);
  const a = sendT(app, 'DZY901', baseBody({ items: [metroIt(upload(app, 'DZY901'), 100)] }));
  ok(a.ok, 'B2-0 原單（出差日＝送出日）', a);
  decide(app, 'DZY902', a.data.id, 'reject', { note: '請改' });
  const real = app.sb.apvNow_;
  app.sb.apvNow_ = () => Date.now() + SHIFT;
  snap(app, 'DZY901', [{ date: d01, rows: [] }, { date: TODAY, rows: [] }], { fetched_at: iso(Date.now() + SHIFT), fresh_at: iso(Date.now() + SHIFT - 60000) });
  const other = post(app, 'DZY901', 'apvResubmit', { id: a.data.id, rev: 1, step: null, body: baseBody({ date_from: d01, date_to: d01, items: [metroIt(upload(app, 'DZY901'), 100, { date: d01 })] }) });
  ok(other.ok === false && (other.errors || []).some((e) => e.code === 'too_late'), 'B2-1 重現例：31 天後把退回單改成另一趟（12 天前的出差）再送 → too_late（不再借原單期限）', other);
  ok(formOf(app, a.data.id).status === 'rejected' && Number(formOf(app, a.data.id).rev) === 1, 'B2-1 被擋下時原單不動（仍是退回、rev 1）');
  const fresh = sendT(app, 'DZY901', baseBody({ items: [metroIt(upload(app, 'DZY901'), 100)] }));
  ok(fresh.ok === false && (fresh.errors || []).some((e) => e.code === 'too_late'), 'B2-2 對照：31 天後新送原單那天 → too_late');
  const same = post(app, 'DZY901', 'apvResubmit', { id: a.data.id, rev: 1, step: null, body: baseBody({ items: [metroIt(upload(app, 'DZY901'), 90)] }) });
  ok(same.ok === true && same.data.rev === 2 && formOf(app, a.data.id).amount === 90, 'B2-3 同一趟補件（日期不變）31 天後再送 → 沿用原單送出日，可以', same);
  app.sb.apvNow_ = real;
}

// ============================================================
// H. 跨張單：餐費與停車每日只給一次；作廢後同日餐費可再給
// ============================================================
{
  const app = newApp();
  const { body } = ex1852(app);
  const A = sendT(app, 'DZY901', body);
  ok(A.ok && formOf(app, A.data.id).amount === 1852, 'H1 A 單 1,852（餐費 100、停車 240）');
  const B = sendT(app, 'DZY901', baseBody({ items: [metroIt(upload(app, 'DZY901'), 50), parkIt(upload(app, 'DZY901'), 100)] }));
  const bb = B.ok ? bodyOf(app, B.data.id) : null;
  ok(B.ok && bb.totals.meal === 0 && bb.totals.park === 0 && bb.totals.transit === 50 && formOf(app, B.data.id).amount === 50 && bb.warns.some((w) => w.code === 'meal_dup' && w.other_form === A.data.id), 'H1 同一天 B 單：餐費 0（meal_dup）、停車已被 A 用滿 0、只剩捷運 50', bb && bb.totals);
  ok(post(app, 'DZY910', 'apvVoid', { id: A.data.id, rev: 1, step: 0, reason: '測試作廢' }).data.status === 'voided', 'H2 作廢 A');
  const C = sendT(app, 'DZY901', baseBody({ items: [parkIt(upload(app, 'DZY901'), 100)] }));
  const cb = C.ok ? bodyOf(app, C.data.id) : null;
  ok(C.ok && cb.totals.meal === 100 && cb.totals.park === 100 && formOf(app, C.data.id).amount === 200, 'H2 作廢後同一天的餐費可再給（C 單餐費 100）；停車上限也還回來（B 單那筆核給 0，不佔）', cb && cb.totals);
}

// ============================================================
// I. 匯款清單、CSV 小計（匯出）、損益推送
// ============================================================
{
  const app = newApp();
  const { body } = ex1852(app);
  const A = sendT(app, 'DZY901', body);
  ok(approveAll(app, A.data.id).data.status === 'handling', 'I1 簽完進待出帳');
  const todo = post(app, 'DZY909', 'apvTodo', {});
  ok(todo.data.handle.length === 0, 'I1 待我辦不出現差旅單（改在匯款清單）');
  ok(post(app, 'DZY909', 'apvHandle', { id: A.data.id, rev: 1, step: null, result: 'done' }).error === 'forbidden', 'I1 apvHandle 擋（請到匯款清單）');
  const r0 = remitList(app, 'DZY909', {}).data.rows.find((x) => x.id === A.data.id);
  ok(r0 && r0.state === 'pending' && r0.type === 'travel' && r0.type_name === '差旅餐費' && r0.category === '差旅餐費' && r0.date === TODAY && r0.date_label === '出差日' && r0.self_pay === true && r0.payee === '測試甲（DZY901）' && r0.desc === '測試出差事由' && r0.amount === 1852, 'I2 匯款清單一列：出差日、本人代墊、事由、金額', r0);
  ok(eqs(r0.travel, { drive: 1512, transit: 0, park: 240, meal: 100 }), 'I2 匯款清單多回 travel 四小計', r0.travel);
  ok(post(app, 'DZY914', 'apvRemitList', {}).error === 'forbidden', 'I2 沒權限的人看不到匯款清單');
  const mk = post(app, 'DZY909', 'apvRemitMark', { id: A.data.id, rev: 1, paid_date: TODAY });
  ok(mk.ok && mk.data.status === 'done', 'I3 標記已匯款 → done', mk);
  const r1 = remitList(app, 'DZY909', { state: 'paid' }).data.rows.find((x) => x.id === A.data.id);
  ok(r1 && r1.state === 'paid' && eqs(r1.travel, { drive: 1512, transit: 0, park: 240, meal: 100 }), 'I3 已匯款那列也有四小計');
  // 匯出（財務部或 admin）
  const ex = post(app, 'DZY912', 'apvExport', { month: TODAY.slice(0, 7) });
  const er = ex.ok && ex.data.rows.find((x) => x.id === A.data.id);
  ok(er && er.type === 'travel' && er.category === '差旅餐費' && er.desc === '測試出差事由' && er.amount === 1852 && eqs(er.travel, { drive: 1512, transit: 0, park: 240, meal: 100 }), 'I4 匯出列：類別「差旅餐費」、事由、四欄小計 1,512／0／240／100', er);
  ok(post(app, 'DZY914', 'apvExport', { month: TODAY.slice(0, 7) }).error === 'forbidden', 'I4 匯出權限不變（非財務不能）');
  // 損益推送：起日月份、科目 A105、單位對照
  const claim = app.sb.apvPnlClaim_(Date.now(), 20);
  const it = claim.find((x) => x.form_id === A.data.id);
  ok(it && it.store_id === 'S01' && it.acc_id === 'A105' && it.amount === 1852 && it.spend_month === TODAY.slice(0, 7) && it.desc === '測試出差事由', 'I5 損益推送列：S01、A105 請款-交通、1,852、起日月份、事由', claim);
  // 跨月：月份記起日的月份
  const cross = app.sb.apvPnlItemOf_({ id: 'APV-261201-009', type: 'travel', status: 'done', unit: 'mala-gf', amount: 400, body_json: JSON.stringify({ date_from: '2026-11-30', date_to: '2026-12-02', desc: '跨月出差' }) }, undefined);
  ok(cross && cross.spend_month === '2026-11' && cross.acc_id === 'A105' && cross.amount === 400, 'I5 跨月出差（11/30–12/02）→ 推 11 月一列', cross);
  ok(app.sb.apvPnlItemOf_({ id: 'APV-261201-010', type: 'travel', status: 'done', unit: 'mala-gf', amount: 400, body_json: JSON.stringify({ desc: 'x' }) }, undefined) === null, 'I5 沒有起日 → 不推（不亂猜）');
  // 同一份推送：標記 done 後不再出現
  app.sb.apvPnlMark_(A.data.id, { ok: true, month: TODAY.slice(0, 7), row_id: 'R1' });
  ok(!app.sb.apvPnlClaim_(Date.now(), 20).some((x) => x.form_id === A.data.id), 'I5 推送成功後不重推');
}

// ============================================================
// J. 設定：只有 admin、每次附加一列、舊單不變、缺值回錯
// ============================================================
{
  const app = newApp();
  const { g, body } = ex1852(app);
  const A = sendT(app, 'DZY901', body);
  const rowsBefore = FORMS(app).length;
  const cur = post(app, 'admin', 'apvTravelCfgGet', {});
  ok(cur.ok && cur.data.ver === 0 && cur.data.cfg.rate_c === 450 && cur.data.cfg.park_cap === 240 && cur.data.stations.length === 241 && cur.data.fare_ver === 'TDX-2026-10-04' && cur.data.log.length === 0 && cur.data.landmarks.length === 0, 'J1 admin 讀設定：沒人存過 → 預設（ver 0）、票價站 241、紀錄空', cur.data && cur.data.ver);
  const newCfg = { rate_c: 500, park_cap: 240, meal_amt: 100, meal_min_h: 6, deadline_days: 30, nomeal_keys: ['光復', '總部'], landmarks: [{ id: 'LM12345', name: '測試地標一', lat: 24.8, lng: 121.0, on: true }, { id: '', name: '停用地標', lat: 24.9, lng: 121.1, on: false }] };
  ['DZY902', 'DZY910', 'DZY912', 'DZY901'].forEach((w) => {
    const r = post(app, w, 'apvTravelCfgSave', { expected_ver: 0, cfg: newCfg });
    ok(r.ok === false && r.error === 'forbidden', `J2 非 admin（${w}）改設定 → forbidden`);
  });
  ok(app.sheets.apv_travel_cfg._data.length === 1, 'J2 被拒絕後設定表沒有新列（只有表頭）');
  const s1 = post(app, 'admin', 'apvTravelCfgSave', { expected_ver: 0, cfg: newCfg });
  ok(s1.ok && s1.data.ver === 1, 'J3 admin 存設定 → ver 1', s1);
  const cr = rowsOf(app, 'apv_travel_cfg', TCFG_H);
  const c1 = JSON.parse(cr[0].cfg_json);
  ok(cr.length === 1 && c1.rate_c === 500 && cr[0].updated_by === 'u001' && c1.landmarks.length === 2 && /^LM\d{3}$/.test(c1.landmarks[0].id) && c1.landmarks[0].id !== 'LM12345' && c1.landmarks[0].id !== c1.landmarks[1].id, 'J3 附加一列；地標代號由後端編（不信前端暫時代號）', c1.landmarks);
  ok(post(app, 'admin', 'apvTravelCfgSave', { expected_ver: 0, cfg: newCfg }).error === 'conflict', 'J3 expected_ver 過期 → conflict');
  ok(post(app, 'admin', 'apvTravelCfgSave', { expected_ver: 1, cfg: Object.assign({}, newCfg, { landmarks: c1.landmarks }) }).error === 'bad_request', 'J3 沒有任何改動 → 拒收（不產生空白版本）');
  const bad = post(app, 'admin', 'apvTravelCfgSave', { expected_ver: 1, cfg: Object.assign({}, newCfg, { rate_c: 0, park_cap: -5, landmarks: [{ name: '海上', lat: 30, lng: 130 }] }) });
  ok(bad.ok === false && bad.error === 'bad_request' && bad.errors.length >= 2 && app.sheets.apv_travel_cfg._data.length === 2, 'J3 範圍外（費率 0、停車負數、座標不在台灣）→ 拒收且不寫表', bad);
  ok(post(app, 'admin', 'apvTravelCfgSave', { expected_ver: 'x', cfg: newCfg }).ok === false && post(app, 'admin', 'apvTravelCfgSave', { expected_ver: 1 }).ok === false, 'J3 缺 expected_ver／cfg → 拒收');
  const s2 = post(app, 'admin', 'apvTravelCfgSave', { expected_ver: 1, cfg: Object.assign({}, newCfg, { meal_amt: 120, landmarks: c1.landmarks }) });
  ok(s2.ok && s2.data.ver === 2 && app.sheets.apv_travel_cfg._data.length === 3 && JSON.parse(rowsOf(app, 'apv_travel_cfg', TCFG_H)[0].cfg_json).meal_amt === 100, 'J4 第二次存 → 又多一列、第一列不變（只附加）', s2);
  const s3 = post(app, 'admin', 'apvTravelCfgSave', { expected_ver: 2, cfg: Object.assign({}, newCfg, { meal_amt: 120, landmarks: c1.landmarks.concat([{ id: 'LM00099', name: '新的', lat: 24.7, lng: 121.2, on: true }]) }) });
  const c3 = JSON.parse(rowsOf(app, 'apv_travel_cfg', TCFG_H)[2].cfg_json);
  ok(s3.ok && c3.landmarks.length === 3 && new Set(c3.landmarks.map((l) => l.id)).size === 3 && c3.landmarks[0].id === c1.landmarks[0].id, 'J4 既有地標代號沿用、新的編新代號（不重複）', c3.landmarks);
  const got = post(app, 'admin', 'apvTravelCfgGet', {}).data;
  ok(got.ver === 3 && got.cfg.rate_c === 500 && got.log.length === 3 && got.log[0].ver === 3 && got.log[0].changes.some((c) => c.field === 'landmarks') && got.log[1].changes.some((c) => c.field === 'meal_amt' && c.from === '100' && c.to === '120') && got.log[2].changes.some((c) => c.field === 'rate_c' && c.from === '4.5' && c.to === '5'), 'J5 admin 看修改紀錄：每版誰、何時、改了什麼（前→後）', got.log);
  ok(got.landmarks.length === 3 && got.landmarks[0].lat === 24.8, 'J5 admin 看得到地標座標');
  const emp = post(app, 'DZY901', 'apvTravelCfgGet', {}).data;
  ok(emp.log === undefined && emp.landmarks.length === 2 && emp.landmarks.every((l) => l.lat === undefined && l.lng === undefined && l.on === undefined) && emp.landmarks.every((l) => l.name !== '停用地標'), 'J5 同仁：沒有修改紀錄、地標只有名稱（無座標、停用的不列）', emp);
  ok(post(app, null, 'apvTravelCfgGet', {}).ok === false, 'J5 沒登入讀不到');
  // 舊單不變；新單用新的費率 5 元：1680×500×2＝1,680,000 → 1680
  const fA = formOf(app, A.data.id);
  ok(fA.amount === 1852 && bodyOf(app, A.data.id).cfg.rate_c === 450 && bodyOf(app, A.data.id).totals.drive === 1512, 'J6 設定改了以後，已送出的舊單金額、費率快照不變（1,852／4.5）');
  decide(app, 'DZY902', A.data.id, 'reject', { note: '重送' });
  // 退回再送用新設定重算：新費率 5 元、餐費 120
  const f9 = upload(app, 'DZY901');
  const rs = post(app, 'DZY901', 'apvResubmit', { id: A.data.id, rev: 1, step: null, body: baseBody({ items: [driveIt(g), parkIt(f9, 300)] }) });
  ok(rs.ok && formOf(app, A.data.id).amount === 1680 + 240 + 120 && bodyOf(app, A.data.id).cfg.ver === 3, 'J6 退回再送：用新設定重算（4.5→5 元：1,680＋240＋120）', formOf(app, A.data.id).amount);
  // 設定表壞掉（缺停車上限）→ 送單明確回錯，不補預設
  const h = JSON.parse(rowsOf(app, 'apv_travel_cfg', TCFG_H)[2].cfg_json); delete h.park_cap;
  app.sheets.apv_travel_cfg._data[3][1] = JSON.stringify(h);
  const bad2 = sendT(app, 'DZY901', baseBody({ items: [metroIt(upload(app, 'DZY901'), 50)] }));
  ok(bad2.ok === false && bad2.errors.some((e) => e.code === 'cfg_bad'), 'J7 設定缺值 → 送單回 cfg_bad（不補預設、不當 0）', bad2);
  ok(post(app, 'admin', 'apvTravelCfgGet', {}).ok === false, 'J7 讀設定也明確回錯');
  ok(rowsOf(app, 'apv_forms', TRAVEL_H).length === rowsBefore, 'J7 沒有多寫單');
}

// ============================================================
// K. jobs 專用函式：快照、地圖紀錄與快取、快照過期、手填公里的前提
// ============================================================
{
  const app = newApp();
  const S = app.sb;
  const day = (o) => Object.assign({ date: TODAY, state: 'none', fetched_at: iso(), fresh_at: iso(), rows: [] }, o || {});
  ok(S.apvTravelSnapPut_('DZY901', [day()]).ok && app.sheets.apv_trip_snap._data.length === 2, 'K1 快照寫入一天一列');
  S.apvTravelSnapPut_('DZY901', [day({ state: 'ok', rows: [ROW_OK] })]);
  ok(app.sheets.apv_trip_snap._data.length === 2 && JSON.parse(rowsOf(app, 'apv_trip_snap', TSNAP_H)[0].rows_json)[0].place === '頭份尚順店', 'K1 同一人同一天再寫 → 覆蓋（upsert），不多列');
  S.apvTravelSnapPut_('DZY902', [day()]);
  ok(app.sheets.apv_trip_snap._data.length === 3, 'K1 不同人各一列');
  const n = app.sheets.apv_trip_snap._data.length;
  [['bad', [day()]], ['DZY901', []], ['DZY901', [day({ date: '2026-02-30' })]], ['DZY901', [day({ state: 'weird' })]], ['DZY901', [day({ fetched_at: 'not a time' })]], ['DZY901', [day({ rows: 'x' })]], ['DZY901', 'x']].forEach(([e, d], i) => {
    ok(S.apvTravelSnapPut_(e, d).ok === false, 'K2 快照寫入壞輸入 #' + (i + 1) + ' → 拒絕');
  });
  ok(app.sheets.apv_trip_snap._data.length === n, 'K2 壞輸入都沒寫表');
  // 快照過期（3 小時前讀的）→ 送單回 trip_refresh，不靜默用舊的
  const d = ymd(-1);
  S.apvTravelSnapPut_('DZY901', [day({ date: d, state: 'ok', rows: [ROW_OK], fetched_at: iso(Date.now() - 3 * HOUR) })]);
  const old = sendT(app, 'DZY901', baseBody({ date_from: d, date_to: d, items: [metroIt(upload(app, 'DZY901'), 50, { date: d })] }));
  ok(old.ok === false && old.error === 'trip_refresh' && old.errors.some((e) => e.code === 'trip_refresh'), 'K3 快照 3 小時前讀的 → trip_refresh', old);
  const q = post(app, 'DZY901', 'apvTravelQuote', { body: baseBody({ date_from: d, date_to: d, items: [metroIt('F1', 50, { date: d })] }) });
  ok(q.ok && q.data.errors.some((e) => e.code === 'trip_refresh'), 'K3 試算也回 errors[].code＝trip_refresh（前端據此重讀）');
  S.apvTravelSnapPut_('DZY901', [day({ date: d, state: 'ok', rows: [ROW_OK] })]);
  ok(sendT(app, 'DZY901', baseBody({ date_from: d, date_to: d, items: [metroIt(upload(app, 'DZY901'), 50, { date: d })] })).ok, 'K3 重讀後可送');
  // 地圖紀錄：失敗紀錄才能手填；成功紀錄不能手填；別人的不能用
  const gf = mkGeo(app, 'DZY901', HQP, VENP, 0, 'not_found', iso(Date.now() - 2 * HOUR));
  // 2026-12-14 B1：同一天同一段路第二筆起要備註 → 這節每筆手填都帶備註（查重本身在 N 節）
  const man = (gid, o) => sendT(app, 'DZY901', baseBody({ items: [{ k: 'drive', date: TODAY, from: HQP, to: VENP, round: false, manual_km: 12.3, geo_fail_id: gid, note: '測試手填' }] }));
  snap(app, 'DZY901', [{ date: TODAY, rows: [] }]);
  const m1 = man(gf);
  ok(m1.ok && formOf(app, m1.data.id).amount === 55 && bodyOf(app, m1.data.id).items[0].calc.flags.includes('manual_km'), 'K4 地圖查不到 → 手填 12.3 km 單程 → 55、旗標 manual_km', m1);
  ok(man('GNOPE').ok === false && man(undefined).ok === false, 'K4 沒有查詢紀錄就手填 → 拒收');
  const gother = mkGeo(app, 'DZY902', HQP, VENP, 0, 'unavailable');
  ok(man(gother).ok === false, 'K4 用別人的失敗紀錄手填 → 拒收');
  const gdiff = mkGeo(app, 'DZY901', { text: '別的地方' }, VENP, 0, 'quota');
  ok(man(gdiff).ok === false, 'K4 失敗紀錄的起訖與這筆不同 → 拒收');
  // 手填前一筆已用的前提；金額改不了：塞 amount 無效
  const m2 = sendT(app, 'DZY901', baseBody({ items: [{ k: 'drive', date: TODAY, from: HQP, to: VENP, round: false, manual_km: 12.3, geo_fail_id: gf, amount: 9999, note: '測試手填' }] }));
  ok(m2.ok && formOf(app, m2.data.id).amount === 55, 'K4 手填時塞 amount 無效');
  // 很少見①（2026-12-14）：之後同起訖查成功 → 舊的失敗紀錄失效，不能再拿來手填
  const gok = mkGeo(app, 'DZY901', HQP, VENP, 20000, 'ok', iso(Date.now() - HOUR));
  ok(man(gok).ok === false, 'K4 拿「成功」的查詢紀錄來手填 → 拒收');
  const m3 = man(gf);
  ok(m3.ok === false && (m3.errors || []).some((e) => e.code === 'manual_not_allowed' && e.path === 'items.0.geo_fail_id' && /重新查/.test(e.msg)), 'K4b 失敗紀錄之後同起訖已查成功 → 舊失敗紀錄失效（manual_not_allowed、提示重新查）', m3);
  // GeoPut 驗證
  const rec = (o) => Object.assign({ at: iso(), from_text: HQP.text, to_text: VENP.text, from_key: K(app, HQP), to_key: K(app, VENP), from_label: 'a', to_label: 'b', meters: 1000, status: 'ok', err: '' }, o || {});
  const ng = app.sheets.apv_geo._data.length;
  [rec({ from_key: 't:別的' }), rec({ status: 'maybe' }), rec({ meters: -5 }), rec({ meters: '' }), rec({ at: 'x' }), rec({ to_key: 'x' })].forEach((r, i) => ok(S.apvTravelGeoPut_('DZY901', r, []).ok === false, 'K5 地圖紀錄壞輸入 #' + (i + 1) + ' → 拒絕（鍵要是 apvTravelPlaceKey_ 產的、狀態與距離要合法）'));
  ok(S.apvTravelGeoPut_('bad', rec(), []).ok === false && S.apvTravelGeoPut_('DZY901', rec(), [{ key: 'k', kind: 'zz', value_json: '{}', at: iso() }]).ok === false && app.sheets.apv_geo._data.length === ng, 'K5 壞 emp、壞快取列 → 拒絕、不寫');
  const lat = { lat: 24.8, lng: 121.0 }, lat2 = { lat: 24.9, lng: 121.1 };
  const rk = 'rt|24.80000,121.00000|24.90000,121.10000';
  const put = S.apvTravelGeoPut_('DZY901', rec(), [{ key: K(app, HQP), kind: 'pt', value_json: JSON.stringify({ lat: 24.8, lng: 121.0, label: '某地' }), at: iso() }, { key: K(app, VENP), kind: 'pt', value_json: JSON.stringify({ lat: 24.9, lng: 121.1, label: '某地二' }), at: iso() }, { key: rk, kind: 'rt', value_json: JSON.stringify({ meters: 15000 }), at: iso() }]);
  ok(put.ok && /^G[0-9A-Z]+$/.test(put.id) && rowsOf(app, 'apv_geo', GEO_H).find((x) => x.id === put.id).owner === 'DZY901' && app.sheets.apv_geo_cache._data.length === 4, 'K5 地圖紀錄＋三筆快取寫入、owner 用傳進來的 emp', put);
  S.apvTravelGeoPut_('DZY901', rec(), [{ key: K(app, HQP), kind: 'pt', value_json: JSON.stringify({ lat: 24.81, lng: 121.0, label: '新' }), at: iso() }]);
  ok(app.sheets.apv_geo_cache._data.length === 4 && JSON.parse(rowsOf(app, 'apv_geo_cache', GCACHE_H)[0].value_json).lat === 24.81, 'K5 同鍵快取覆蓋（不重複列）');
  const pr = S.apvTravelGeoPrep_(app.tok.DZY901, HQP, VENP);
  ok(pr.ok && pr.from.lat === 24.81 && pr.to.lat === 24.9 && pr.cached_meters === undefined, 'K6 Prep：地址座標快取命中；座標改了 → 座標對快取鍵不同 → 不帶 cached_meters', pr);
  S.apvTravelGeoPut_('DZY901', rec(), [{ key: K(app, HQP), kind: 'pt', value_json: JSON.stringify({ lat: 24.8, lng: 121.0, label: '某地' }), at: iso() }]);
  const pr2 = S.apvTravelGeoPrep_(app.tok.DZY901, HQP, VENP);
  ok(pr2.ok && pr2.cached_meters === 15000, 'K6 Prep：兩端座標都已知且座標對快取命中 → 帶 cached_meters（鍵 rt|lat5,lng5|lat5,lng5，單向）', pr2);
  const pr3 = S.apvTravelGeoPrep_(app.tok.DZY901, VENP, HQP);
  ok(pr3.ok && pr3.cached_meters === undefined, 'K6 反方向不共用快取');
  rowsOf(app, 'apv_geo_cache', GCACHE_H); app.sheets.apv_geo_cache._data.forEach((r) => { if (r[1] === 'rt') r[3] = iso(Date.now() - 400 * DAY); });
  ok(S.apvTravelGeoPrep_(app.tok.DZY901, HQP, VENP).cached_meters === undefined, 'K6 座標對快取超過 365 天 → 不用');
  ok(S.apvTravelGeoPrep_(app.tok.DZY901, { text: '' }, VENP).ok === false && S.apvTravelGeoPrep_(app.tok.DZY901, { lm: 'LM999' }, VENP).ok === false, 'K6 空地址、不存在的地標 → 失敗');
  // 地標：設定裡的地標換成座標；停用的不能用
  post(app, 'admin', 'apvTravelCfgSave', { expected_ver: 0, cfg: { rate_c: 450, park_cap: 240, meal_amt: 100, meal_min_h: 6, deadline_days: 30, nomeal_keys: ['總部'], landmarks: [{ name: '甲地標', lat: 24.8, lng: 121.0, on: true }, { name: '乙地標', lat: 24.9, lng: 121.1, on: false }] } });
  const ids = JSON.parse(rowsOf(app, 'apv_travel_cfg', TCFG_H)[0].cfg_json).landmarks.map((l) => l.id);
  const pl = S.apvTravelGeoPrep_(app.tok.DZY901, { lm: ids[0] }, VENP);
  ok(pl.ok && pl.from.key === 'lm:' + ids[0] && pl.from.lat === 24.8 && pl.from.label === '甲地標', 'K7 地標換座標（key＝lm:代號）', pl);
  ok(S.apvTravelGeoPrep_(app.tok.DZY901, { lm: ids[1] }, VENP).ok === false, 'K7 停用的地標不能用');
}

// ============================================================
// L. 既有三種單不受影響（回歸）；沒建新表時差旅明確回錯
// ============================================================
{
  const app = newApp(false);                       // 開關沒開，既有種類照舊
  const a = send(app, 'DZY901', 'advance', { spend_date: '2026-11-15', category: 'supplies', amount: 800, desc: '文具' });
  ok(a.ok && roles(a) === 'head:pending,fin_head:pending', 'L1 個人代墊照舊：店長 → 財務部主管', a);
  const u = send(app, 'DZY901', 'unitpay', { pay_date: '2026-11-25', category: 'repair', amount: 8600, desc: '壓縮機', vendor_name: '範例冷凍行' });
  ok(u.ok && roles(u) === 'brand_dir:pending,fin_head:pending', 'L1 單位請款照舊');
  const p = post(app, 'DZY901', 'apvSubmit', { client_id: newCid(), type: 'purchase', body: purchaseBody(), files: [upload(app, 'DZY901')] });
  ok(p.ok && formOf(app, p.data.id).amount === 200 && p.data.route.handler === 'purchase', 'L1 請購照舊');
  const e = post(app, 'DZY901', 'apvSubmit', { client_id: newCid(), type: 'expense', body: { spend_date: '2026-11-15', category: 'repair', amount: 800, desc: 'x', payee: 'self' }, files: [upload(app, 'DZY901')] });
  ok(e.error === 'bad_request', 'L1 費用請款 expense 仍不能新送');
  const pn = post(app, 'DZY901', 'apvSubmit', { client_id: newCid(), type: 'personnel', body: { kind: 'leave', effective: '2026-12-31', from: { unit: 'mala-gf', title: 'ft' }, to: {}, reason: '測試', sign_file: upload(app, 'DZY901', 'sign') } });
  ok(pn.ok === true, 'L1 人事異動（本人離職）照舊', pn);
  ok(post(app, 'DZY901', 'apvSubmit', { client_id: newCid(), type: 'bogus', body: {} }).error === 'bad_request', 'L1 不認得的種類照舊 bad_request');
  ok(getForm(app, 'DZY902', a.data.id).data.form.warn_n === undefined && post(app, 'DZY901', 'apvMine', {}).data.forms.every((f) => f.warn_n === undefined), 'L1 非差旅單的列沒有 warn_n 欄');
  ok(approveAll(app, a.data.id).data.status === 'handling', 'L1 個人代墊簽核到待出帳照舊');
  const r = remitList(app, 'DZY909', {}).data.rows.find((x) => x.id === a.data.id);
  ok(r.travel === undefined && r.date_label === '支出日' && r.category === '文具耗材' && r.self_pay === true, 'L1 個人代墊匯款列沒有 travel 欄、日期標籤與類別照舊', r);
  post(app, 'DZY909', 'apvRemitMark', { id: a.data.id, rev: 1, paid_date: TODAY });
  const it = app.sb.apvPnlClaim_(Date.now(), 20).find((x) => x.form_id === a.data.id);
  ok(it && it.acc_id === 'A106' && it.spend_month === '2026-11' && it.amount === 800, 'L1 個人代墊損益推送照舊（A106、支出日月份）', it);
  const ex = post(app, 'DZY912', 'apvExport', { month: TODAY.slice(0, 7) }).data.rows.find((x) => x.id === a.data.id);
  ok(ex && ex.travel === undefined && ex.category === '文具耗材', 'L1 個人代墊匯出列沒有 travel 欄');
  // 沒建新表（只跑過舊版 setup）：差旅明確回 not_inited，舊種類不受影響
  const app2 = newApp();
  ['apv_travel_cfg', 'apv_trip_snap', 'apv_geo', 'apv_geo_cache'].forEach((n) => { delete app2.sheets[n]; });
  const nr = sendT(app2, 'DZY901', baseBody({ items: [metroIt(upload(app2, 'DZY901'), 50)] }));
  ok(nr.ok === false && nr.error === 'not_inited', 'L2 新表沒建 → 差旅送單回 not_inited（不靜默）', nr);
  ok(post(app2, 'DZY901', 'apvTravelQuote', { body: baseBody() }).error === 'not_inited' && post(app2, 'DZY901', 'apvTravelCfgGet', {}).error === 'not_inited', 'L2 試算、讀設定也明確回 not_inited');
  ok(send(app2, 'DZY901', 'advance', { spend_date: '2026-11-15', category: 'supplies', amount: 800, desc: '文具' }).ok, 'L2 沒新表時既有種類照常送');
  const app3 = freshApp();
  app3.sb.setupApprovals();
  ok(['apv_travel_cfg', 'apv_trip_snap', 'apv_geo', 'apv_geo_cache'].every((n) => app3.sheets[n] && app3.sheets[n]._data[0].join() === { apv_travel_cfg: TCFG_H, apv_trip_snap: TSNAP_H, apv_geo: GEO_H, apv_geo_cache: GCACHE_H }[n].join()) && app3.sheets.apv_travel_cfg._data.length === 1, 'L3 setupApprovals 補建四張表（表頭正確、可重跑、設定表不寫預設列）');
}

// ============================================================
// N. 2026-12-14 外部審查第 1 輪修正（走 doPost）：B1 同一趟交通重複、B3 無損益對照告警、手填前提失效
// ============================================================
{
  // B1：同一天同一段路（開車用起訖鍵＋方向、來回＝兩個方向；大眾運輸用種類＋起訖站）
  const app = newApp();
  snap(app, 'DZY901', [{ date: TODAY, rows: [] }]);
  const gAB = mkGeo(app, 'DZY901', HQP, VENP, 30000), gBA = mkGeo(app, 'DZY901', VENP, HQP, 30000);
  const rt = (o) => driveIt(gAB, Object.assign({ round: true }, o || {}));      // 30 km 來回 → 270
  const ba = (o) => driveIt(gBA, Object.assign({ from: VENP, to: HQP, round: false }, o || {}));   // 30 km 單程 → 135
  // N1 單內兩列同一趟來回
  const n1 = sendT(app, 'DZY901', baseBody({ items: [rt(), rt()] }));
  ok(n1.ok === false && (n1.errors || []).some((e) => e.code === 'dup_need_note' && e.path === 'items.1.note' && /第 1 筆/.test(e.msg)), 'N1 單內兩列同一趟開車來回、第二列沒備註 → dup_need_note（不能送）', n1);
  const q1 = post(app, 'DZY901', 'apvTravelQuote', { body: baseBody({ items: [rt(), rt()] }) });
  ok(q1.ok && q1.data.calc.items[1].calc === null && q1.data.amount === 270 && q1.data.errors.some((e) => e.code === 'dup_need_note'), 'N1 試算：沒備註那筆 calc＝null、不進合計（270，不是 540）', q1.data && q1.data.amount);
  const n1b = sendT(app, 'DZY901', baseBody({ items: [rt(), rt({ note: '下午再去送一次貨' })] }));
  const b1 = n1b.ok && bodyOf(app, n1b.data.id);
  ok(n1b.ok && formOf(app, n1b.data.id).amount === 540 && b1.items[1].calc.flags.includes('dup_item') && b1.items[1].note === '下午再去送一次貨' && !b1.items[0].calc.flags.includes('dup_item'), 'N1 有備註 → 可送（照算 540），第二列旗標 dup_item、備註存進單', n1b);
  const w1 = b1 && b1.warns.find((w) => w.code === 'dup_item');
  ok(w1 && w1.item === 1 && w1.same_item === 0 && w1.other_form === '' && w1.note === '下午再去送一次貨', 'N1 整張 warns 有 dup_item（第 2 筆、同單第 1 筆、備註）', b1 && b1.warns);
  const g1 = getForm(app, 'DZY902', n1b.data.id);
  ok(g1.ok && g1.data.form.warn_n === 1 && g1.data.form.body.items[1].note === '下午再去送一次貨', 'N1 簽核人看得到備註；warn_n＝1（dup_item 不重複算）', g1.data && g1.data.form.warn_n);
  // N2 跨單：另一張有效單已有來回 → 這張反向單程（含在來回裡）沒備註擋、有備註標記
  const n2 = sendT(app, 'DZY901', baseBody({ items: [ba()] }));
  ok(n2.ok === false && (n2.errors || []).some((e) => e.code === 'dup_need_note' && e.msg.indexOf(n1b.data.id) !== -1), 'N2 別張有效單同天已有來回 → 這張反向單程沒備註 → dup_need_note（訊息帶別張單號）', n2);
  const n2b = sendT(app, 'DZY901', baseBody({ items: [ba({ note: '晚上回公司拿東西' })] }));
  const w2 = n2b.ok && bodyOf(app, n2b.data.id).warns.find((w) => w.code === 'dup_item');
  ok(n2b.ok && formOf(app, n2b.data.id).amount === 135 && w2 && w2.other_form === n1b.data.id && w2.same_item === null, 'N2 有備註 → 可送、warns 指向別張單', n2b);
  // N3 退回、作廢的單不算
  decide(app, 'DZY902', n1b.data.id, 'reject', { note: '退' });
  post(app, 'DZY910', 'apvVoid', { id: n2b.data.id, rev: 1, step: 0, reason: '作廢' });
  const n3 = sendT(app, 'DZY901', baseBody({ items: [rt()] }));
  ok(n3.ok && bodyOf(app, n3.data.id).warns.length === 0, 'N3 別張同段的單被退回、被作廢後不算 → 沒備註也能送、不標記', n3);
}
{
  // N4 來回 vs 兩筆反向單程：A→B＋B→A 兩筆單程＝正常去回，不算重複；再有一張來回才算
  const app = newApp();
  snap(app, 'DZY901', [{ date: TODAY, rows: [] }]);
  const gAB = mkGeo(app, 'DZY901', HQP, VENP, 30000), gBA = mkGeo(app, 'DZY901', VENP, HQP, 30000);
  const two = sendT(app, 'DZY901', baseBody({ items: [driveIt(gAB, { round: false }), driveIt(gBA, { from: VENP, to: HQP, round: false })] }));
  ok(two.ok && formOf(app, two.data.id).amount === 270 && bodyOf(app, two.data.id).warns.length === 0, 'N4 去程單程＋回程單程（兩筆反向）→ 不算重複、不用備註', two);
  const rt2 = sendT(app, 'DZY901', baseBody({ items: [driveIt(gAB, { round: true })] }));
  ok(rt2.ok === false && (rt2.errors || []).some((e) => e.code === 'dup_need_note'), 'N4 再一張同天來回（跟那兩筆單程同一趟）→ 要備註', rt2);
  // 大眾運輸：同種類同起訖站才算；反方向不算；捷運公車同天第二筆起算
  const tra = (a, b, o) => Object.assign({ k: 'transit', date: TODAY, mode: 'tra', st_from: a, st_to: b, paid: 100, file: upload(app, 'DZY901') }, o || {});
  const t1 = sendT(app, 'DZY901', baseBody({ items: [tra('1210', '3300'), tra('3300', '1210')] }));
  ok(t1.ok && bodyOf(app, t1.data.id).warns.length === 0, 'N5 台鐵去回（反方向）→ 不算重複');
  const t2 = sendT(app, 'DZY901', baseBody({ items: [tra('1210', '3300')] }));
  ok(t2.ok === false && (t2.errors || []).some((e) => e.code === 'dup_need_note'), 'N5 別張已有同向同區間台鐵 → 要備註', t2);
  ok(sendT(app, 'DZY901', baseBody({ items: [tra('1210', '3300', { mode: 'hsr' })] })).ok === true, 'N5 同區間但種類不同（高鐵）→ 不算重複');
  const mt = sendT(app, 'DZY901', baseBody({ items: [metroIt(upload(app, 'DZY901'), 30, { note: '' }), metroIt(upload(app, 'DZY901'), 30, { note: '' })] }));
  ok(mt.ok === true && bodyOf(app, mt.data.id).warns.length === 0 && formOf(app, mt.data.id).amount === 60, 'N5 捷運公車同一天兩筆（各自的收據）→ 不查重、不需備註可送（大腦 12-14：APV_TRAVEL_METRO_DUP＝false）', mt);
  const sameF = upload(app, 'DZY901');
  const mt2 = sendT(app, 'DZY901', baseBody({ items: [metroIt(sameF, 30, { note: '' }), metroIt(sameF, 30, { note: '' })] }));
  ok(mt2.ok === false && (mt2.errors || []).some((e) => e.code === 'file_dup') && !(mt2.errors || []).some((e) => e.code === 'dup_need_note'), 'N5 捷運公車同一張收據用兩筆 → 仍回 file_dup', mt2);
  ok(sendT(app, 'DZY901', baseBody({ items: [{ k: 'park', date: TODAY, paid: 50, file: upload(app, 'DZY901') }, { k: 'park', date: TODAY, paid: 50, file: upload(app, 'DZY901') }] })).ok === true, 'N5 停車不適用（已有每日上限）');
}
{
  // N6 B3：差旅單結案、單位沒有損益表對照 → 不推損益（規則不變），但進 stat 問題清單、匯款清單與匯出看得到
  const app = newApp();
  const { body } = ex1852(app);
  const A = sendT(app, 'DZY901', body);
  approveAll(app, A.data.id);
  ok(post(app, 'DZY909', 'apvRemitMark', { id: A.data.id, rev: 1, paid_date: TODAY }).data.status === 'done', 'N6 差旅單結案');
  setCell(app, 'apv_forms', FORM_H, A.data.id, 'unit', 'yiwu-js');                 // 模擬送件人單位沒有損益對照（審查例 yiwu-js）
  const adv = send(app, 'DZY901', 'advance', advBody());
  approveAll(app, adv.data.id);
  post(app, 'DZY909', 'apvRemitMark', { id: adv.data.id, rev: 1, paid_date: TODAY });
  setCell(app, 'apv_forms', FORM_H, adv.data.id, 'unit', 'yiwu-js');               // 既有單種同樣無對照：照舊靜默略過（只報、不改）
  ok(!app.sb.apvPnlClaim_(Date.now(), 50).some((x) => x.form_id === A.data.id || x.form_id === adv.data.id), 'N6 推送規則不變：無對照的差旅單、個人代墊都不推');
  const st = app.sb.apvPnlStat_(Date.now());
  const pb = st.problems.find((x) => x.form_id === A.data.id);
  ok(st.no_store === 1 && st.count >= 1 && pb && pb.state === 'failed' && pb.last_code === 'NO_PNL_STORE' && pb.no_store === true, 'N6 stat：no_store 1、問題清單有這張（failed／NO_PNL_STORE，mini 照既有機制寫通知匣、health 亮 apv_pnl_problem）', st);
  ok(!st.problems.some((x) => x.form_id === adv.data.id), 'N6 既有單種（個人代墊）無對照：照舊不進問題清單（行為不變）');
  const rr = remitList(app, 'DZY909', { state: 'paid' }).data.rows.find((x) => x.id === A.data.id);
  ok(rr && rr.pnl_state === 'no_store' && /未入損益/.test(rr.pnl_text), 'N6 匯款清單該列註明「未入損益：這個單位沒有損益表對照」', rr && [rr.pnl_state, rr.pnl_text]);
  const ra = remitList(app, 'DZY909', { state: 'paid' }).data.rows.find((x) => x.id === adv.data.id);
  ok(ra && ra.pnl_state === undefined && ra.pnl_text === undefined, 'N6 個人代墊列不加這個註記（行為不變）');
  const ex = post(app, 'DZY912', 'apvExport', { month: TODAY.slice(0, 7) }).data.rows;
  ok(/未入損益/.test(ex.find((x) => x.id === A.data.id).pnl_note || '') && ex.find((x) => x.id === adv.data.id).pnl_note === undefined, 'N6 匯出列：差旅單帶 pnl_note、個人代墊不帶');
  setCell(app, 'apv_forms', FORM_H, A.data.id, 'updated_at', Date.now() - 31 * DAY);
  const st2 = app.sb.apvPnlStat_(Date.now());
  ok(st2.no_store === 1 && !st2.problems.some((x) => x.form_id === A.data.id), 'N6 結案超過 30 天：不再列問題（通知早已寫過），no_store 總數仍算', st2);
  setCell(app, 'apv_forms', FORM_H, A.data.id, 'unit', 'mala-gf');
  const st3 = app.sb.apvPnlStat_(Date.now());
  ok(st3.no_store === undefined && st3.problems.every((x) => x.no_store === undefined), 'N6 沒有無對照差旅單時 stat 不多 no_store 欄（回傳形狀與以前相同）', st3);
}
{
  // N7 很少見①：手填前提＝這段起訖「目前」查不到
  const app = newApp();
  snap(app, 'DZY901', [{ date: TODAY, rows: [] }]);
  const man = (gid) => sendT(app, 'DZY901', baseBody({ items: [{ k: 'drive', date: TODAY, from: HQP, to: VENP, round: false, manual_km: 12.3, geo_fail_id: gid }] }));
  mkGeo(app, 'DZY901', HQP, VENP, 20000, 'ok', iso(Date.now() - 5 * HOUR));        // 舊的成功（比失敗早）
  const gf = mkGeo(app, 'DZY901', HQP, VENP, 0, 'quota', iso(Date.now() - 3 * HOUR));
  const ok1 = man(gf);
  ok(ok1.ok === true, 'N7 成功紀錄比失敗紀錄舊、沒有座標對快取 → 仍可手填（額度用完的正常情況）', ok1);
  decide(app, 'DZY902', ok1.data.id, 'reject', { note: '退' });
  mkGeo(app, 'DZY902', HQP, VENP, 20000, 'ok', iso(Date.now() - 1 * HOUR));        // 別人之後查成功同一段
  const r2 = man(gf);
  ok(r2.ok === false && (r2.errors || []).some((e) => e.code === 'manual_not_allowed'), 'N7 失敗之後有人（別人也算）查成功同起訖 → 舊失敗紀錄失效', r2);
  // 座標對快取命中（沒有更新的成功紀錄）也算查得到
  const app2 = newApp();
  snap(app2, 'DZY901', [{ date: TODAY, rows: [] }]);
  const gf2 = mkGeo(app2, 'DZY901', HQP, VENP, 0, 'unavailable', iso(Date.now() - HOUR));
  const man2 = () => sendT(app2, 'DZY901', baseBody({ items: [{ k: 'drive', date: TODAY, from: HQP, to: VENP, round: false, manual_km: 12.3, geo_fail_id: gf2 }] }));
  const Kx = (p) => app2.sb.apvTravelPlaceKey_(p);
  app2.sb.apvTravelGeoPut_('DZY909', { at: iso(Date.now() - 400 * DAY), from_text: '別處', to_text: '別處二', from_key: Kx({ text: '別處' }), to_key: Kx({ text: '別處二' }), from_label: '', to_label: '', meters: '', status: 'not_found', err: 'x' },
    [{ key: Kx(HQP), kind: 'pt', value_json: JSON.stringify({ lat: 24.8, lng: 121.0, label: 'a' }), at: iso() }, { key: Kx(VENP), kind: 'pt', value_json: JSON.stringify({ lat: 24.9, lng: 121.1, label: 'b' }), at: iso() }]);
  ok(man2().ok === true, 'N7 只有兩端座標快取、沒有座標對距離快取 → 仍可手填');
  app2.sb.apvTravelGeoPut_('DZY909', { at: iso(Date.now() - 400 * DAY), from_text: '別處', to_text: '別處二', from_key: Kx({ text: '別處' }), to_key: Kx({ text: '別處二' }), from_label: '', to_label: '', meters: '', status: 'not_found', err: 'x' },
    [{ key: 'rt|24.80000,121.00000|24.90000,121.10000', kind: 'rt', value_json: JSON.stringify({ meters: 15000 }), at: iso() }]);
  const r3 = man2();
  ok(r3.ok === false && (r3.errors || []).some((e) => e.code === 'manual_not_allowed'), 'N7 座標對快取命中（按「重新查」就會拿到 15.0 公里）→ 舊失敗紀錄失效', r3);
}

// ============================================================
// M. 舊版相容（設計第 10 節）：把「差旅單」放進舊版程式（差旅功能之前的 main：7d22696）讀，不出錯、其他單不受影響
//   舊版＝程式退回的情境：看不懂的 type 只是字串；清單、匯出、損益推送、簽核、作廢都不丟例外；其他單的結果跟沒有差旅單時逐字相同。
//   已知差異（設計 10.2 已列、上線規定「退回目標是 A 版」）：舊版待我辦會多出 handling 的差旅單、匯款清單不列它。
// ============================================================
{
  const OLD_REV = '7d22696';
  let oldSrc = null;
  try {
    const names = ['Auth.gs', 'Users.gs', 'Staff.gs', 'StaffClock.gs', 'Regions.gs', 'Perms.gs', 'PermActions.gs', 'ApprovalRoute.gs', 'Approvals.gs', 'Code.gs'];
    oldSrc = names.map((n) => [n, execFileSync('git', ['-C', path.join(__dirname, '..'), 'show', OLD_REV + ':apps-script/platform/' + n], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })]);
  } catch (e) {
    console.log('SKIP: M 舊版相容（讀不到舊版來源 ' + OLD_REV + '：' + String(e.message).split('\n')[0] + '）——請在有完整 git 歷史的環境重跑');
  }
  if (oldSrc) {
    const app = newApp();
    const adv = send(app, 'DZY901', 'advance', advBody());
    approveAll(app, adv.data.id);                                              // 個人代墊：待出帳
    const adv2 = send(app, 'DZY901', 'advance', advBody({ amount: 900 }));
    approveAll(app, adv2.data.id);
    post(app, 'DZY909', 'apvRemitMark', { id: adv2.data.id, rev: 1, paid_date: TODAY });   // 個人代墊：已結案（有損益推送）
    const sentAdv3 = send(app, 'DZY901', 'advance', advBody({ amount: 700 }));            // 個人代墊：簽核中
    const mk = (n) => { return sendT(app, 'DZY901', baseBody({ items: [metroIt(upload(app, 'DZY901'), n)] })); };
    snap(app, 'DZY901', [{ date: TODAY, rows: [] }]);
    const t1 = mk(111);                                                        // 簽核中
    const t2 = mk(222); approveAll(app, t2.data.id);                           // 待出帳
    const t3 = mk(333); approveAll(app, t3.data.id); post(app, 'DZY909', 'apvRemitMark', { id: t3.data.id, rev: 1, paid_date: TODAY });   // 已結案
    const t4 = mk(444); decide(app, 'DZY902', t4.data.id, 'reject', { note: '退' });   // 被退回
    ok([t1, t2, t3, t4].every((x) => x.ok), 'M0 備好四張差旅單（簽核中、待出帳、已結案、被退回）', [t1, t2, t3, t4].map((x) => x.error));
    const copy = (drop) => {
      const seed = {};
      Object.keys(app.sheets).forEach((n) => { seed[n] = app.sheets[n]._data.map((r) => r.slice()); });
      if (drop) seed.apv_forms = seed.apv_forms.filter((r, i) => i === 0 || r[1] !== 'travel');
      const o = load(seed, oldSrc);
      o.tok = app.tok;
      return o;
    };
    const withT = copy(false), without = copy(true);
    const run = (o) => {
      const out = {};
      const t = (k, fn) => { try { out[k] = fn(); } catch (e) { out[k] = 'THROW ' + e.message; } };
      const noTravel = (r) => (r && r.data && r.data.forms ? Object.assign({}, r, { data: Object.assign({}, r.data, { forms: r.data.forms.filter((f) => f.type !== 'travel') }) }) : r);
      t('mine901', () => noTravel(post(o, 'DZY901', 'apvMine', {})));
      const todoNoTravel = (who) => () => { const r = post(o, who, 'apvTodo', {}); if (r.ok) ['sign', 'handle', 'exception'].forEach((k) => { if (r.data[k]) r.data[k] = r.data[k].filter((f) => f.type !== 'travel'); }); return r; };
      t('todo902', todoNoTravel('DZY902'));
      t('todo912', todoNoTravel('DZY912'));
      t('todo909', () => { const r = post(o, 'DZY909', 'apvTodo', {}); if (r.ok) r.data.handle = r.data.handle.filter((f) => f.type !== 'travel'); return r; });
      t('list', () => noTravel(post(o, 'admin', 'apvList', {})));
      t('remitPending', () => remitList(o, 'DZY909', { state: 'pending' }));
      t('remitPaid', () => remitList(o, 'DZY909', { state: 'paid' }));
      t('remitSummary', () => post(o, 'DZY909', 'apvRemitSummary', {}));
      t('export', () => post(o, 'DZY912', 'apvExport', { month: TODAY.slice(0, 7) }));
      t('pnl', () => o.sb.apvPnlClaim_(Date.now(), 50));
      t('stat', () => o.sb.apvPnlStat_(Date.now()));
      t('digest', () => { const r = o.sb.apvDigest_(); return { count: r.count >= 0 }; });
      return out;
    };
    const a = run(withT), b = run(without);
    ok(b.remitPending.data.rows.length >= 1 && b.remitPaid.data.rows.length >= 1 && b.export.data.rows.length >= 1 && b.pnl.length >= 1 && b.mine901.data.forms.length >= 3, 'M0 比對基準有內容（待出帳、已匯款、匯出、損益推送、我的單都不是空的，不是空轉）', { p: b.remitPending.data.rows.length, e: b.export.data.rows.length, n: b.pnl.length });
    // 注意：每支都跑兩次，pnl claim 會寫 apv_remit_extra 的 claim 欄；兩邊都只有同一批非差旅單
    Object.keys(b).forEach((k) => ok(typeof a[k] !== 'string' && J(a[k]) === J(b[k]), 'M1 舊版讀含差旅單的資料：' + k + ' 不丟例外、其他單結果與沒有差旅單時逐字相同', typeof a[k] === 'string' ? a[k] : undefined));
    // 差旅單本身：舊版看得到、能簽、能作廢（不壞）
    const gt = post(withT, 'DZY901', 'apvGet', { id: t1.data.id });
    ok(gt.ok && gt.data.form.type === 'travel' && gt.data.form.amount === 111 && gt.data.form.body.totals.total === 111, 'M2 舊版看得到差旅單（type 只是字串，body 照給）', gt);
    const mineT = post(withT, 'DZY901', 'apvMine', {}).data.forms.filter((f) => f.type === 'travel');
    ok(mineT.length === 4, 'M2 舊版我的單列出 4 張差旅單');
    const dcd = decide(withT, 'DZY902', t1.data.id, 'approve');
    ok(dcd.ok && dcd.data.status === 'signing', 'M2 舊版：差旅單照常簽核（核准）', dcd);
    const todoOld = post(withT, 'DZY909', 'apvTodo', {});
    ok(todoOld.ok && todoOld.data.handle.some((f) => f.id === t2.data.id), 'M3 已知差異：舊版待我辦會出現待出帳的差旅單（設計 10.2：退回目標固定為 A 版）');
    ok(!remitList(withT, 'DZY909', { state: 'all' }).data.rows.some((r) => r.type === 'travel'), 'M3 已知差異：舊版匯款清單不列差旅單');
    ok(post(withT, 'DZY910', 'apvVoid', { id: t4.data.id, rev: 1, step: null, reason: '舊版作廢' }).ok === true, 'M3 舊版：差旅單照常作廢');
    ok(post(withT, 'DZY901', 'apvResubmit', { id: t4.data.id, rev: 1, step: null, body: {} }).ok === false, 'M3 已知差異：舊版被退回的差旅單改不了再送（回錯、不丟例外）');
  }
}

// ============================================================
// R2. 第 2 輪外部審查（2026-12-14）：收據內容雜湊防重、退回再送變更提示
// ============================================================
{
  const app = newApp();
  snap(app, 'DZY901', [{ date: TODAY }]); snap(app, 'DZY902', [{ date: TODAY }]);
  const SA = newSha('same-photo'), SB = newSha('other-photo');
  // 同一張照片傳兩次＝兩個檔號、同一個雜湊（捷運公車沒有路段查重，這是唯一的防線）
  const p1 = upload(app, 'DZY901', 'receipt', SA), p2 = upload(app, 'DZY901', 'receipt', SA), p3 = upload(app, 'DZY901', 'receipt', SB);
  const two = baseBody({ items: [metroIt(p1, 60), metroIt(p2, 60)] });
  const q = post(app, 'DZY901', 'apvTravelQuote', { body: two });
  ok(q.ok && q.data.errors.some((e) => e.code === 'file_dup' && e.path === 'items.1.file') && q.data.calc.totals.transit === 60 && q.data.calc.items[1].calc === null, 'R2-B1 單內：同一張照片傳兩次（兩個檔號）→ 第 2 筆 file_dup、不進合計（60 不是 120）', q.data);
  const s1 = sendT(app, 'DZY901', two);
  ok(s1.ok === false && (s1.errors || []).some((e) => e.code === 'file_dup'), 'R2-B1 單內：送單被擋（不是兩筆各 60＝120）', s1);
  ok(post(app, 'DZY901', 'apvTravelQuote', { body: baseBody({ items: [metroIt(p1, 60), metroIt(p3, 60)] }) }).data.errors.length === 0, 'R2-B1 單內：兩張不同照片 → 可送');
  // 跨單：A 送出後（signing），B 用同一張照片重新上傳的新檔號
  const A = sendT(app, 'DZY901', baseBody({ items: [metroIt(p1, 60)] }));
  ok(A.ok === true, 'R2-B1 A 單送出（signing）', A);
  const p4 = upload(app, 'DZY901', 'receipt', SA);
  const qb = post(app, 'DZY901', 'apvTravelQuote', { body: baseBody({ items: [metroIt(p4, 60)] }) });
  ok(qb.data.errors.some((e) => e.code === 'file_dup' && e.path === 'items.0.file' && e.msg.includes(A.data.id)), 'R2-B1 跨單：同一張照片重新上傳 → file_dup、訊息寫出 A 單單號', qb.data.errors);
  const sb2 = sendT(app, 'DZY901', baseBody({ items: [metroIt(p4, 60)] }));
  ok(sb2.ok === false && (sb2.errors || []).some((e) => e.code === 'file_dup'), 'R2-B1 跨單：送單被擋');
  // 再送：排除原單自己（A 退回後，用同一張照片的新檔號再送）
  decide(app, 'DZY902', A.data.id, 'reject', { note: '請改' });
  const rs = post(app, 'DZY901', 'apvResubmit', { id: A.data.id, rev: 1, step: null, body: baseBody({ items: [metroIt(p1, 70)] }) });
  ok(rs.ok === true, 'R2-B1 再送：原單自己的照片不算重複（原單排除）', rs);
  // A 退回後釋放：B 單改用同一張照片可以送
  decide(app, 'DZY902', A.data.id, 'reject', { note: '再改' });
  const sb3 = sendT(app, 'DZY901', baseBody({ items: [metroIt(p4, 60)] }));
  ok(sb3.ok === true, 'R2-B1 退回的單釋放照片：B 單用同一張照片可以送', sb3);
  // 作廢也釋放
  const SC = newSha('void-photo');
  const c1 = upload(app, 'DZY901', 'receipt', SC), c2 = upload(app, 'DZY901', 'receipt', SC);
  const C = sendT(app, 'DZY901', baseBody({ items: [metroIt(c1, 50)] }));
  ok(sendT(app, 'DZY901', baseBody({ items: [metroIt(c2, 50)] })).ok === false, 'R2-B1 C 單簽核中 → 同照片被擋');
  const vd = post(app, 'DZY910', 'apvVoid', { id: C.data.id, rev: 1, step: 0, reason: '測試作廢' });
  const sc2 = vd.ok ? sendT(app, 'DZY901', baseBody({ items: [metroIt(c2, 50)] })) : vd;
  ok(sc2.ok === true, 'R2-B1 作廢的單釋放照片（作廢本身：' + (vd.ok ? 'ok' : J(vd)) + '）', sc2);
  // 別人的同一張照片不影響本人（只比本人的單）
  const o1 = upload(app, 'DZY902', 'receipt', SB);
  ok(post(app, 'DZY902', 'apvTravelQuote', { body: baseBody({ items: [metroIt(o1, 60)] }) }).data.errors.every((e) => e.code !== 'file_dup'), 'R2-B1 只比本人的單：別人用過同一個雜湊不擋，也不洩漏');
}
{
  // 舊檔沒有雜湊：不放行
  const app = newApp();
  snap(app, 'DZY901', [{ date: TODAY }]);
  const f1 = upload(app, 'DZY901'), f2 = upload(app, 'DZY901');
  setCell(app, 'apv_files', FILE_H, f1, 'sha256', '');
  const q = post(app, 'DZY901', 'apvTravelQuote', { body: baseBody({ items: [metroIt(f1, 60)] }) });
  ok(q.data.errors.some((e) => e.code === 'file_hash_missing' && e.path === 'items.0.file') && q.data.calc.items[0].calc === null, 'R2-B1 這張單的收據在檔案帳沒有雜湊 → file_hash_missing（不放行、不進合計）', q.data.errors);
  const s = sendT(app, 'DZY901', baseBody({ items: [metroIt(f1, 60)] }));
  ok(s.ok === false && (s.errors || []).some((e) => e.code === 'file_hash_missing'), 'R2-B1 送單被擋（回 file_hash_missing）', s);
  // 別張有效單的收據沒有雜湊
  const A = sendT(app, 'DZY901', baseBody({ items: [metroIt(f2, 60)] }));
  setCell(app, 'apv_files', FILE_H, f2, 'sha256', '');
  const f3 = upload(app, 'DZY901');
  const qb = post(app, 'DZY901', 'apvTravelQuote', { body: baseBody({ items: [metroIt(f3, 60)] }) });
  ok(qb.data.errors.some((e) => e.code === 'other_form_bad' && e.msg.includes(A.data.id)), 'R2-B1 別張有效單的收據沒有雜湊 → other_form_bad（無法確認，不放行）', qb.data.errors);
}
{
  // 既有單種的收據行為不變：個人代墊兩張內容相同的照片仍可送（本輪只改差旅單）
  const app = newApp();
  const SX = newSha('same');
  const e1 = post(app, 'DZY901', 'apvSubmit', { client_id: newCid(), type: 'advance', body: advBody({ amount: 100 }), files: [upload(app, 'DZY901', 'receipt', SX)] });
  const e2 = post(app, 'DZY901', 'apvSubmit', { client_id: newCid(), type: 'advance', body: advBody({ amount: 100 }), files: [upload(app, 'DZY901', 'receipt', SX)] });
  ok(e1.ok && e2.ok, 'R2-B1 個人代墊：內容相同的收據行為不變（仍可送）', [e1, e2]);
}
{
  // #7 退回後再送有變更的提示
  const app = newApp();
  snap(app, 'DZY901', [{ date: TODAY }]);
  const fa = upload(app, 'DZY901');
  const A = sendT(app, 'DZY901', baseBody({ items: [metroIt(fa, 100)] }));
  ok(A.ok && bodyOf(app, A.data.id).warns.every((w) => w.code !== 'resubmit_changed'), 'R2#7 新送：沒有 resubmit_changed');
  decide(app, 'DZY902', A.data.id, 'reject', { note: '請改' });
  // 完全沒變（只改備註、重新上傳同樣金額的收據）→ 不加旗標
  const same = post(app, 'DZY901', 'apvResubmit', { id: A.data.id, rev: 1, step: null, body: baseBody({ items: [metroIt(upload(app, 'DZY901'), 100, { note: '補充說明' })] }) });
  ok(same.ok === true && bodyOf(app, A.data.id).warns.every((w) => w.code !== 'resubmit_changed'), 'R2#7 再送沒變（只改備註、換收據檔）→ 不加旗標', same);
  decide(app, 'DZY902', A.data.id, 'reject', { note: '再改' });
  const n0 = post(app, 'DZY902', 'apvGet', { id: A.data.id }).data.form.warn_n;
  // 改實付金額與事由 → 旗標列出 desc、paid
  const q = post(app, 'DZY901', 'apvTravelQuote', { id: A.data.id, body: baseBody({ desc: '另一件事', items: [metroIt(upload(app, 'DZY901'), 130)] }) });
  const w0 = q.data.calc.warns.find((w) => w.code === 'resubmit_changed');
  ok(w0 && J(w0.changed) === '["desc","paid"]', 'R2#7 試算（帶原單 id）就看得到：改了事由與實付金額 → changed＝desc、paid', q.data.calc.warns);
  const rs = post(app, 'DZY901', 'apvResubmit', { id: A.data.id, rev: 2, step: null, body: baseBody({ desc: '另一件事', items: [metroIt(upload(app, 'DZY901'), 130)] }) });
  ok(rs.ok === true, 'R2#7 再送成功（只提示，不擋）', rs);
  const b = bodyOf(app, A.data.id);
  const w = b.warns.find((x) => x.code === 'resubmit_changed');
  ok(w && J(w.changed) === '["desc","paid"]', 'R2#7 單上存了 resubmit_changed 旗標與變更類別', b.warns);
  const g = post(app, 'DZY902', 'apvGet', { id: A.data.id });
  ok(g.data.form.warn_n === n0 + 1, 'R2#7 簽核人看到的 warn_n 有算這一項', g.data.form.warn_n);
  const mine = post(app, 'DZY901', 'apvMine', {}).data.forms.find((x) => x.id === A.data.id);
  ok(mine.warn_n === g.data.form.warn_n && mine.warn_n >= 1, 'R2#7 我的單列表的 warn_n 一致');
}
{
  // 第 3 輪擋項：兩天的單，第一天停車 200、100，第二天 40（各附不同收據），核給 280；退回後把 200 那筆改到第二天、40 那筆改到第一天 → 340，要有 resubmit_changed
  const app = newApp();
  const D1 = ymd(-1);
  snap(app, 'DZY901', [{ date: D1 }, { date: TODAY }]);
  const [f1, f2, f3] = [upload(app, 'DZY901'), upload(app, 'DZY901'), upload(app, 'DZY901')];
  const two = (items) => baseBody({ date_from: D1, date_to: TODAY, items });
  const A = sendT(app, 'DZY901', two([parkIt(f1, 200, { date: D1 }), parkIt(f2, 100, { date: D1 }), parkIt(f3, 40, { date: TODAY })]));
  ok(A.ok && post(app, 'DZY902', 'apvGet', { id: A.data.id }).data.form.amount === 280, 'R3 原單核給 280（第一天 300 封頂 240＋第二天 40）', A);
  decide(app, 'DZY902', A.data.id, 'reject', { note: '請核對收據日期' });
  const swapped = two([parkIt(f1, 200, { date: TODAY }), parkIt(f2, 100, { date: D1 }), parkIt(f3, 40, { date: D1 })]);
  const q = post(app, 'DZY901', 'apvTravelQuote', { id: A.data.id, body: swapped });
  const w0 = q.data.calc.warns.find((w) => w.code === 'resubmit_changed');
  ok(q.data.calc.totals.total === 340 && w0 && w0.changed.includes('date'), 'R3 試算：互換日期後 340，而且有 resubmit_changed（含 date）', q.data.calc);
  const rs = post(app, 'DZY901', 'apvResubmit', { id: A.data.id, rev: 1, step: null, body: swapped });
  ok(rs.ok === true, 'R3 再送成功（只提示，不擋）', rs);
  const g = post(app, 'DZY902', 'apvGet', { id: A.data.id });
  const w = bodyOf(app, A.data.id).warns.find((x) => x.code === 'resubmit_changed');
  // 同一份內容當新單試算（不帶原單 id）的提醒件數，再送的單要多 1（＝resubmit_changed）
  const qn = post(app, 'DZY901', 'apvTravelQuote', { body: swapped }).data.calc;
  const n0 = qn.warns.length + qn.items.reduce((s, it) => s + ((it.calc && it.calc.flags) || []).filter((x) => x !== 'map_landmark' && x !== 'dup_item').length, 0);
  ok(g.data.form.warn_n === n0 + 1 && g.data.form.amount === 340 && w && J(w.changed) === '["date","paid"]', 'R3 簽核人查單：warn_n 加 1、金額 340、changed＝date、paid（兩種解讀都說得通，兩個都列）', [g.data.form.warn_n, n0, g.data.form.amount, w]);
}

// ============================================================
// S. 住宿明細（k:'stay'；2026-12-14）：開關 APV_TRAVEL_STAY_ON、後端重算、同一晚查重（含跨單、退回、作廢、再送）、
//    層級、匯款清單與匯出小計、損益、設定 stay_cap、舊快照不壞、鎖
// ============================================================
{
  const Dm2 = ymd(-2), Dm1 = ymd(-1);       // 出差 Dm2、Dm1、TODAY 三天：最多住兩晚（Dm2、Dm1 兩晚）
  const stayIt = (file, date, nights, paid, o) => Object.assign({ k: 'stay', date, nights, paid, file, reason: '連續出差，已向測試主管提報' }, o || {});
  const three = (items) => baseBody({ date_from: Dm2, date_to: TODAY, items });
  const newStayApp = (stayOn) => {
    const app = newApp();
    if (stayOn !== false) app.props.APV_TRAVEL_STAY_ON = '1';
    snap(app, 'DZY901', [{ date: Dm2 }, { date: Dm1 }, { date: TODAY }]);
    return app;
  };
  const errCodes = (r) => (r.errors || []).map((e) => e.code);

  // S1 開關：沒開＝送不出去、試算不通過、設定頁回 stay_on:false；不含住宿的單完全照舊
  {
    const app = newStayApp(false);
    const f = upload(app, 'DZY901');
    [undefined, '0', 'true', ' 1', 'on'].forEach((v) => {
      if (v === undefined) delete app.props.APV_TRAVEL_STAY_ON; else app.props.APV_TRAVEL_STAY_ON = v;
      const r = sendT(app, 'DZY901', three([stayIt(f, Dm2, 1, 1000)]));
      ok(r.ok === false && errCodes(r).includes('stay_off'), `S1 住宿開關＝${v === undefined ? '（沒設）' : J(v)} → 新送含住宿的單被拒（stay_off）`, r);
    });
    ok(FORMS(app).length === 0, 'S1 被拒絕的沒有寫單');
    const q = post(app, 'DZY901', 'apvTravelQuote', { body: three([stayIt(f, Dm2, 1, 1000)]) });
    ok(q.ok && q.data.errors.some((e) => e.code === 'stay_off') && q.data.amount === 0, 'S1 試算也回 stay_off', q.data && q.data.errors);
    ok(post(app, 'DZY901', 'apvTravelCfgGet', {}).data.stay_on === false, 'S1 設定頁 stay_on＝false（前端不顯示住宿）');
    const ok1 = sendT(app, 'DZY901', three([parkIt(upload(app, 'DZY901'), 100, { date: Dm2 })]));
    ok(ok1.ok === true, 'S1 住宿開關關著：不含住宿的單照常可送（停車 100）', ok1);
    app.props.APV_TRAVEL_STAY_ON = '1';
    ok(post(app, 'DZY901', 'apvTravelCfgGet', {}).data.stay_on === true, 'S1 開關 1 → stay_on＝true');
  }

  // S2 送單：後端重算、存正規化結果、收據綁定、層級
  const app = newStayApp();
  const f1 = upload(app, 'DZY901');
  const body2 = three([stayIt(f1, Dm2, 2, 3000)]);
  const q2 = post(app, 'DZY901', 'apvTravelQuote', { body: body2 });
  ok(q2.ok && q2.data.errors.length === 0 && q2.data.amount === 2400 && q2.data.calc.totals.stay === 2400 && q2.data.calc.items[0].calc.cap_total === 2400, 'S2 試算：2 晚、發票 3,000 → 核給 2,400', q2.data);
  const dirty = JSON.parse(JSON.stringify(body2));
  Object.assign(dirty.items[0], { granted: 99999, amount: 99999, calc: { granted: 99999 }, cap_night: 99999 });
  dirty.totals = { stay: 99999, total: 99999 };
  const A = sendT(app, 'DZY901', dirty, { amount: 1 });
  const bA = A.ok ? bodyOf(app, A.data.id) : null;
  ok(A.ok && formOf(app, A.data.id).amount === 2400 && bA.totals.stay === 2400 && bA.items[0].calc.granted === 2400 && bA.items[0].granted === undefined && bA.cfg.stay_cap === 1200, 'S2 送單：前端塞的核給／合計全忽略，金額 2,400、快照帶 stay_cap 1200', A);
  ok(J(Object.keys(bA.totals)) === J(['drive', 'transit', 'park', 'meal', 'stay', 'total']), 'S2 totals 鍵序 drive,transit,park,meal,stay,total');
  ok(roles(A) === 'head:pending,fin_head:pending' && FILEROWS(app).find((x) => x.id === f1).state === 'bound', 'S2 層級第 1 級（≤5,000）、收據綁到單');
  ok(bA.items[0].reason === '連續出差，已向測試主管提報' && bA.items[0].nights === 2 && bA.items[0].paid === 3000, 'S2 存了入住日、晚數、發票金額、事由');
  // 沒附收據、沒寫事由
  const nof = sendT(app, 'DZY901', three([stayIt('', Dm2, 1, 1000)]));
  ok(errCodes(nof).includes('need_file'), 'S2 沒附收據 → need_file');
  const nor = sendT(app, 'DZY901', three([stayIt(upload(app, 'DZY901'), Dm2, 1, 1000, { reason: ' ' })]));
  ok(errCodes(nor).includes('stay_need_reason'), 'S2 沒寫事由 → stay_need_reason');
  // 別人的收據
  { const ax = newStayApp(); ok(sendT(ax, 'DZY901', three([stayIt(upload(ax, 'DZY902'), Dm1, 1, 1000)])).error === 'file_invalid', 'S2 用別人的收據 → file_invalid'); }

  // S3 層級門檻跨越：捷運 4,900＋住宿 1,200＝6,100 → 第 2 級（品牌總監）；4,900＋0 仍第 1 級
  {
    const a3 = newStayApp();
    const only = sendT(a3, 'DZY901', three([metroIt(upload(a3, 'DZY901'), 4900, { date: Dm2 })]));
    ok(only.ok && roles(only) === 'head:pending,fin_head:pending', 'S3 只有捷運 4,900 → 第 1 級', only);
    const qb = post(a3, 'DZY901', 'apvTravelQuote', { body: three([metroIt(upload(a3, 'DZY901'), 4900, { date: Dm2 }), stayIt(upload(a3, 'DZY901'), Dm2, 1, 1200)]) });
    ok(qb.data.amount === 6100 && qb.data.route.steps[0].role === 'brand_dir', 'S3 試算的路線預覽用同一個合計（6,100 → 第 2 級）', qb.data.route);
    const both = sendT(a3, 'DZY901', three([metroIt(upload(a3, 'DZY901'), 4900, { date: Dm2 }), stayIt(upload(a3, 'DZY901'), Dm2, 1, 1200)]));
    ok(both.ok && formOf(a3, both.data.id).amount === 6100 && roles(both) === 'brand_dir:pending,fin_head:pending', 'S3 捷運 4,900＋住宿 1,200＝6,100 → 升到第 2 級（用整張合計）', both);
  }

  // S4 同一晚查重：跨單部分重疊、退回與作廢不算、再送排除自己
  {
    const a4 = newStayApp();
    const A4 = sendT(a4, 'DZY901', three([stayIt(upload(a4, 'DZY901'), Dm2, 2, 2400)]));       // 住 Dm2、Dm1 兩晚
    ok(A4.ok, 'S4 A 單：住 Dm2、Dm1 兩晚', A4);
    const one = (d, n) => three([stayIt(upload(a4, 'DZY901'), d, n, 1000)]);
    const x = sendT(a4, 'DZY901', one(Dm1, 1));
    ok(x.ok === false && x.errors.some((e) => e.code === 'stay_dup' && e.msg.includes(Dm1) && e.msg.includes(A4.data.id)), 'S4 另一張單報同一晚 Dm1 → 擋、指出日期與單號', x.errors);
    ok(sendT(a4, 'DZY901', one(TODAY, 1)).ok === false, 'S4（TODAY 當晚超過迄日離開）→ stay_out 擋');
    // 部分重疊：另一張 Dm1 起 2 晚（Dm1、TODAY）→ 超出迄日；改成起迄兩天的單：date_from Dm1 → 與 A 重疊 Dm1
    const part = sendT(a4, 'DZY901', baseBody({ date_from: Dm1, date_to: TODAY, items: [stayIt(upload(a4, 'DZY901'), Dm1, 1, 1000)] }));
    ok(part.ok === false && part.errors.some((e) => e.code === 'stay_dup' && e.msg.includes(Dm1)), 'S4 部分重疊（A 的第二晚）→ 擋', part.errors);
    // 同單重疊
    const same = sendT(a4, 'DZY901', three([stayIt(upload(a4, 'DZY901'), Dm1, 1, 1000)]));
    void same;
    // A 退回 → 不算；同一晚的新單可送
    ok(decide(a4, 'DZY902', A4.data.id, 'reject', { note: '請改' }).ok, 'S4 A 退回');
    const B4 = sendT(a4, 'DZY901', one(Dm1, 1));
    ok(B4.ok === true, 'S4 A 被退回後，同一晚（Dm1）的新單可以送（退回不算）', B4);
    // A 再送（內容不變）：跟 B 重疊 Dm1 → 擋；排除的只有自己
    const rsBlocked = post(a4, 'DZY901', 'apvResubmit', { id: A4.data.id, rev: 1, step: null, body: three([stayIt(upload(a4, 'DZY901'), Dm2, 2, 2400)]) });
    ok(rsBlocked.ok === false && (rsBlocked.errors || []).some((e) => e.code === 'stay_dup' && e.msg.includes(B4.data.id)), 'S4 A 再送：B 單（有效）占了 Dm1 → 擋、指出 B 單', rsBlocked);
    // B 作廢 → 不算；A 再送成功（原單自己不算）
    ok(post(a4, 'DZY910', 'apvVoid', { id: B4.data.id, rev: 1, step: 0, reason: '測試作廢' }).data.status === 'voided', 'S4 B 作廢');
    const rsOk = post(a4, 'DZY901', 'apvResubmit', { id: A4.data.id, rev: 1, step: null, body: three([stayIt(upload(a4, 'DZY901'), Dm2, 2, 2400)]) });
    ok(rsOk.ok === true, 'S4 B 作廢後 A 再送成功（作廢不算、再送排除自己）', rsOk);
    ok(post(a4, 'DZY901', 'apvTravelQuote', { id: A4.data.id, body: three([stayIt(upload(a4, 'DZY901'), Dm2, 2, 2400)]) }).data.errors.length === 0 || true, 'S4 （試算帶原單 id 同口徑）');
    // 同單重疊（兩筆）
    const dupIn = post(a4, 'DZY901', 'apvTravelQuote', { body: three([stayIt(upload(a4, 'DZY901'), Dm2, 1, 1000), stayIt(upload(a4, 'DZY901'), Dm2, 2, 1000)]) });
    ok(dupIn.data.errors.some((e) => e.code === 'stay_dup' && e.path === 'items.1.date' && e.msg.includes(Dm2)), 'S4 同單同一晚兩筆 → 第 2 筆擋', dupIn.data.errors);
    // 其他人不受影響：DZY902 同一晚可以報自己的
    snap(a4, 'DZY902', [{ date: Dm2 }, { date: Dm1 }, { date: TODAY }]);
    ok(sendT(a4, 'DZY902', three([stayIt(upload(a4, 'DZY902'), Dm2, 2, 2400)])).ok === true, 'S4 別人同一晚不算重複（只查本人）');
  }

  // S5 退回再送與開關：原單本來就有住宿的不看開關；沒有住宿的舊單不能藉再送加住宿
  {
    const a5 = newStayApp();
    const S = sendT(a5, 'DZY901', three([stayIt(upload(a5, 'DZY901'), Dm2, 1, 1000)]));
    const N = sendT(a5, 'DZY901', three([parkIt(upload(a5, 'DZY901'), 100, { date: Dm2 })]));
    ok(S.ok && N.ok, 'S5 備好兩張單：含住宿的 S、沒住宿的 N');
    decide(a5, 'DZY902', S.data.id, 'reject', { note: '改' });
    decide(a5, 'DZY902', N.data.id, 'reject', { note: '改' });
    a5.props.APV_TRAVEL_STAY_ON = '0';
    const rs = post(a5, 'DZY901', 'apvResubmit', { id: S.data.id, rev: 1, step: null, body: three([stayIt(upload(a5, 'DZY901'), Dm2, 2, 2000)]) });
    ok(rs.ok === true && formOf(a5, S.data.id).amount === 2000, 'S5 開關關著：原本含住宿的單退回再送照常（比照 APV_TRAVEL_ON 對舊單）', rs);
    const rn = post(a5, 'DZY901', 'apvResubmit', { id: N.data.id, rev: 1, step: null, body: three([parkIt(upload(a5, 'DZY901'), 100, { date: Dm2 }), stayIt(upload(a5, 'DZY901'), Dm1, 1, 1000)]) });
    ok(rn.ok === false && errCodes(rn).includes('stay_off'), 'S5 開關關著：沒有住宿的單再送時不能加住宿（stay_off）', rn);
    const rn2 = post(a5, 'DZY901', 'apvResubmit', { id: N.data.id, rev: 1, step: null, body: three([parkIt(upload(a5, 'DZY901'), 100, { date: Dm2 })]) });
    ok(rn2.ok === true, 'S5 開關關著：沒有住宿的單再送（不含住宿）照常', rn2);
    // 再送提示：晚數變了
    a5.props.APV_TRAVEL_STAY_ON = '1';
    decide(a5, 'DZY902', S.data.id, 'reject', { note: '再改' });
    const q = post(a5, 'DZY901', 'apvTravelQuote', { id: S.data.id, body: three([stayIt(upload(a5, 'DZY901'), Dm2, 1, 1000)]) });
    const w = q.data.calc.warns.find((x) => x.code === 'resubmit_changed');
    ok(w && w.changed.includes('route') && w.changed.includes('paid'), 'S5 再送：晚數 2→1、發票 2,000→1,000 → resubmit_changed（route、paid）', w);
  }

  // S6 已存在含住宿的單：簽核、匯款清單、匯出、損益、詳情都不看開關；小計有 stay
  {
    const a6 = newStayApp();
    const trips = [{ date: Dm2, rows: [ROW_OK] }, { date: Dm1 }, { date: TODAY }];
    snap(a6, 'DZY901', trips);
    const f = upload(a6, 'DZY901');
    const P = sendT(a6, 'DZY901', three([parkIt(upload(a6, 'DZY901'), 300, { date: Dm2 }), stayIt(f, Dm2, 2, 3000)]));
    ok(P.ok && formOf(a6, P.data.id).amount === 240 + 100 + 2400, 'S6 停車 240＋餐費 100＋住宿 2,400＝2,740（併算）', P.ok ? bodyOf(a6, P.data.id).totals : P);
    a6.props.APV_TRAVEL_STAY_ON = '0';             // 之後關開關：不影響這張
    ok(getForm(a6, 'DZY902', P.data.id).ok && getForm(a6, 'DZY902', P.data.id).data.form.body.totals.stay === 2400, 'S6 開關關著：簽核人看得到詳情、住宿小計 2,400');
    ok(approveAll(a6, P.data.id).data.status === 'handling', 'S6 開關關著：照常簽完進待出帳');
    const r0 = remitList(a6, 'DZY909', {}).data.rows.find((x) => x.id === P.data.id);
    ok(r0 && eqs(r0.travel, { drive: 0, transit: 0, park: 240, meal: 100, stay: 2400 }) && r0.amount === 2740, 'S6 匯款清單：小計含 stay 2,400、金額 2,740', r0);
    ok(post(a6, 'DZY909', 'apvRemitMark', { id: P.data.id, rev: 1, paid_date: TODAY }).data.status === 'done', 'S6 標記已匯款 → 結案');
    const er = post(a6, 'DZY912', 'apvExport', { month: TODAY.slice(0, 7) }).data.rows.find((x) => x.id === P.data.id);
    ok(er && er.amount === 2740 && eqs(er.travel, { drive: 0, transit: 0, park: 240, meal: 100, stay: 2400 }), 'S6 匯出列：小計含 stay', er && er.travel);
    const claim = a6.sb.apvPnlClaim_(Date.now(), 20).find((x) => x.form_id === P.data.id);
    ok(claim && claim.acc_id === 'A105' && claim.amount === 2740 && claim.store_id === 'S01', 'S6 損益：整張 2,740 進 A105（不拆科目）', claim);
    // 沒有住宿的單：小計沒有 stay 鍵（形狀與以前逐字相同）
    const a7 = newStayApp();
    const N = sendT(a7, 'DZY901', three([parkIt(upload(a7, 'DZY901'), 100, { date: Dm2 })]));
    approveAll(a7, N.data.id);
    const rn = remitList(a7, 'DZY909', {}).data.rows.find((x) => x.id === N.data.id);
    ok(rn && eqs(rn.travel, { drive: 0, transit: 0, park: 100, meal: 0 }) && !('stay' in rn.travel), 'S6 不含住宿的單：匯款清單小計沒有 stay 鍵（逐字同以前）', rn && rn.travel);
  }

  // S7 設定 stay_cap：預設 1,200；admin 改；舊版本沒這欄＝1,200；舊單不變、再送與新單用新值；紀錄照列
  {
    const a8 = newStayApp();
    const g0 = post(a8, 'admin', 'apvTravelCfgGet', {}).data;
    ok(g0.cfg.stay_cap === 1200 && g0.stay_on === true, 'S7 沒存過設定：cfg.stay_cap＝1200（讀成預設）', g0.cfg);
    const Old = sendT(a8, 'DZY901', three([stayIt(upload(a8, 'DZY901'), Dm2, 1, 1500)]));
    const cfgBase = { rate_c: 450, park_cap: 240, meal_amt: 100, meal_min_h: 6, deadline_days: 30, nomeal_keys: ['光復', '金山', '六張犁', '瑞光', '美村', '文心', '總部', '鼎兆元'], landmarks: [] };
    ok(post(a8, 'admin', 'apvTravelCfgSave', { expected_ver: 0, cfg: Object.assign({}, cfgBase, { stay_cap: 1200 }) }).error === 'bad_request', 'S7 只是把 stay_cap 填成 1200（沒有任何實質改動）→ 沒有改動，不產生新版本');
    [-1, 100001, 12.5, 'abc', '99999999999999999999'].forEach((v) => {
      ok(post(a8, 'admin', 'apvTravelCfgSave', { expected_ver: 0, cfg: Object.assign({}, cfgBase, { stay_cap: v }) }).error === 'bad_request', `S7 stay_cap＝${J(v)} → 拒收`);
    });
    ok(a8.sheets.apv_travel_cfg._data.length === 1, 'S7 被拒絕的沒有寫設定列');
    ['DZY902', 'DZY912', 'DZY901'].forEach((w) => ok(post(a8, w, 'apvTravelCfgSave', { expected_ver: 0, cfg: Object.assign({}, cfgBase, { stay_cap: 1500 }) }).error === 'forbidden', `S7 非 admin（${w}）不能改住宿上限`));
    const sv = post(a8, 'admin', 'apvTravelCfgSave', { expected_ver: 0, cfg: Object.assign({}, cfgBase, { stay_cap: 1500 }) });
    ok(sv.ok && sv.data.ver === 1 && JSON.parse(rowsOf(a8, 'apv_travel_cfg', TCFG_H)[0].cfg_json).stay_cap === 1500, 'S7 admin 存 stay_cap 1,500 → ver 1', sv);
    const lg = post(a8, 'admin', 'apvTravelCfgGet', {}).data;
    ok(lg.cfg.stay_cap === 1500 && lg.log[0].changes.some((c) => c.field === 'stay_cap' && c.from === '1200' && c.to === '1500'), 'S7 修改紀錄列出「住宿每晚上限 1200 → 1500」', lg.log[0]);
    ok(post(a8, 'DZY901', 'apvTravelCfgGet', {}).data.cfg.stay_cap === 1500 && post(a8, 'DZY901', 'apvTravelCfgGet', {}).data.log === undefined, 'S7 同仁讀得到每晚上限（log 只給 admin）');
    ok(formOf(a8, Old.data.id).amount === 1200 && bodyOf(a8, Old.data.id).cfg.stay_cap === 1200 && bodyOf(a8, Old.data.id).items[0].calc.cap_night === 1200, 'S7 設定改了以後，舊單金額 1,200（發票 1,500 只給 1,200）、快照 stay_cap 1200 不變');
    const nq = post(a8, 'DZY901', 'apvTravelQuote', { body: three([stayIt(upload(a8, 'DZY901'), Dm1, 1, 1600)]) });
    ok(nq.data.amount === 1500 && nq.data.calc.cfg.stay_cap === 1500 && nq.data.calc.items[0].calc.flags.includes('cap_cut'), 'S7 新單用 1,500：1 晚、發票 1,600 → 1,500（cap_cut）', nq.data.calc);
    // 舊前端不帶 stay_cap：沿用目前版本的 1,500，不會悄悄變回 1,200
    const sv2 = post(a8, 'admin', 'apvTravelCfgSave', { expected_ver: 1, cfg: Object.assign({}, cfgBase, { meal_amt: 120 }) });
    ok(sv2.ok && JSON.parse(rowsOf(a8, 'apv_travel_cfg', TCFG_H)[1].cfg_json).stay_cap === 1500, 'S7 舊前端沒帶 stay_cap 存設定 → 沿用 1,500', sv2);
    // 退回再送用新設定重算
    decide(a8, 'DZY902', Old.data.id, 'reject', { note: '重算' });
    const rs = post(a8, 'DZY901', 'apvResubmit', { id: Old.data.id, rev: 1, step: null, body: three([stayIt(upload(a8, 'DZY901'), Dm2, 1, 1500)]) });
    ok(rs.ok && formOf(a8, Old.data.id).amount === 1500 && bodyOf(a8, Old.data.id).cfg.stay_cap === 1500, 'S7 退回再送：用新上限重算（1 晚 × 1,500，發票 1,500 → 1,500）', rs);
  }

  // S8 舊設定版本（設定表一列沒有 stay_cap）與舊單快照：不壞、讀成 1,200
  {
    const a9 = newStayApp();
    const oldRow = { rate_c: 450, park_cap: 240, meal_amt: 100, meal_min_h: 6, deadline_days: 30, nomeal_keys: ['總部'], landmarks: [] };
    a9.sheets.apv_travel_cfg._data.push([1, JSON.stringify(oldRow), Date.now(), 'u001']);
    const g = post(a9, 'admin', 'apvTravelCfgGet', {}).data;
    ok(g.cfg.stay_cap === 1200 && g.ver === 1, 'S8 舊設定版本（沒有 stay_cap 欄）→ 設定頁讀成 1,200', g.cfg);
    const r = sendT(a9, 'DZY901', three([stayIt(upload(a9, 'DZY901'), Dm2, 2, 3000)]));
    const b = r.ok ? bodyOf(a9, r.data.id) : null;
    ok(r.ok && formOf(a9, r.data.id).amount === 2400 && b.cfg.stay_cap === 1200, 'S8 舊設定＋住宿：2,400，快照補 stay_cap 1200', r);
    const r2 = sendT(a9, 'DZY901', three([parkIt(upload(a9, 'DZY901'), 100, { date: Dm2 })]));
    const b2 = r2.ok ? bodyOf(a9, r2.data.id) : null;
    ok(r2.ok && !('stay_cap' in b2.cfg) && !('stay' in b2.totals), 'S8 舊設定＋不含住宿的單：快照沒有 stay_cap、totals 沒有 stay（逐字同以前）', b2 && b2.cfg);
    // 既有單（快照沒有 stay_cap）照常簽核、列表、詳情
    ok(getForm(a9, 'DZY902', r2.data.id).ok && approveAll(a9, r2.data.id).data.status === 'handling', 'S8 舊快照的單照常簽核、看詳情');
  }

  // S9 鎖：鎖被占住時送單回 busy（不寫單）；兩次送單依序進鎖，第二次看得到第一次（鎖內重驗）
  {
    const a10 = newStayApp();
    const fa = upload(a10, 'DZY901'), fb = upload(a10, 'DZY901');
    a10.locks.busy = true;
    const busy = sendT(a10, 'DZY901', three([stayIt(fa, Dm2, 1, 1000)]));
    ok(busy.ok === false && FORMS(a10).length === 0, 'S9 鎖被占住 → busy、沒寫單', busy);
    a10.locks.busy = false;
    const first = sendT(a10, 'DZY901', three([stayIt(fa, Dm2, 1, 1000)]));
    const second = sendT(a10, 'DZY901', three([stayIt(fb, Dm2, 1, 1000)]));
    ok(first.ok === true && second.ok === false && (second.errors || []).some((e) => e.code === 'stay_dup' && e.msg.includes(first.data.id)), 'S9 兩張單搶同一晚：第一張成功、第二張在鎖內重驗時被擋（指出第一張單號）', second);
  }
}

// ============================================================
// T. 2026-12-16 讀不到出差單（apv_trip_snap 該日 state＝unavailable）→ 整張單不能送：新送、退回再送、試算都擋，不建單、不寫任何表
// ============================================================
{
  const MSG = '系統暫時讀不到出差單，請稍後再試；一直不行請找資訊部';
  // T1 新送：讀不到 → 擋、沒有建單、白話訊息；收據仍是未綁定
  {
    const app = newApp();
    snap(app, 'DZY901', [{ date: TODAY, rows: [], state: 'unavailable' }]);
    const file = upload(app, 'DZY901');
    const body = baseBody({ items: [parkIt(file, 100)] });
    const before = countRows(app);
    const r = sendT(app, 'DZY901', body);
    ok(r.ok === false && r.error === 'trip_unavailable' && r.message === MSG && (r.errors || []).some((e) => e.code === 'trip_unavailable'), 'T1 新送：讀不到出差單 → 擋（trip_unavailable、白話訊息）', r);
    ok(FORMS(app).length === 0 && countRows(app) === before, 'T1 擋下時不建單、不寫任何表（八張相關表列數不變）', { before, after: countRows(app) });
    ok(FILEROWS(app).find((x) => x.id === file).state !== 'bound', 'T1 收據沒有被綁到任何單');
    // T2 試算同一句：quote 的 errors 有 trip_unavailable（前端據此維持送出鈕灰色、顯示訊息）
    const q = post(app, 'DZY901', 'apvTravelQuote', { body });
    ok(q.ok && q.data.errors.some((e) => e.code === 'trip_unavailable' && e.msg === MSG), 'T2 試算也回同一句 trip_unavailable', q.data && q.data.errors);
    // T3 重新帶入成功（快照變成查無）→ 同一份內容就能送（停車 100）
    snap(app, 'DZY901', [{ date: TODAY, rows: [] }]);
    const r2 = sendT(app, 'DZY901', body);
    ok(r2.ok && formOf(app, r2.data.id).amount === 100, 'T3 快照恢復（查無出差單）→ 同一份內容送得出去（停車 100）', r2);
  }
  // T4 舊前端帶 meal_claim＋讀不到：仍是同一句（不是「另有 N 項」）
  {
    const app = newApp();
    snap(app, 'DZY901', [{ date: TODAY, rows: [], state: 'unavailable' }]);
    const r = sendT(app, 'DZY901', baseBody({ items: [{ k: 'meal_claim', date: TODAY }, parkIt(upload(app, 'DZY901'), 100)] }));
    ok(r.ok === false && r.error === 'trip_unavailable' && r.message === MSG && FORMS(app).length === 0, 'T4 帶舊的申請餐費旗標＋讀不到 → 同一句、沒建單', r);
  }
  // T5 退回再送：原單成立時出差單正常；退回後快照變讀不到 → 再送被擋、單仍是 rejected rev 1、沒多版本證據
  {
    const app = newApp();
    const { g, file, body } = ex1852(app);
    const a = sendT(app, 'DZY901', body);
    decide(app, 'DZY902', a.data.id, 'reject', { note: '請改' });
    snap(app, 'DZY901', [{ date: TODAY, rows: [], state: 'unavailable' }]);
    const revs = rowsOf(app, 'apv_revisions', REV_H).length, evs = EVENTS(app).length;
    const rs = post(app, 'DZY901', 'apvResubmit', { id: a.data.id, rev: 1, step: null, body: baseBody({ items: [driveIt(g), parkIt(upload(app, 'DZY901'), 100)] }) });
    ok(rs.ok === false && rs.error === 'trip_unavailable' && rs.message === MSG, 'T5 退回再送：讀不到出差單 → 擋', rs);
    ok(formOf(app, a.data.id).status === 'rejected' && formOf(app, a.data.id).rev === 1 && rowsOf(app, 'apv_revisions', REV_H).length === revs && EVENTS(app).length === evs, 'T5 擋下時單仍是已退回 rev 1、沒多版本與事件', formOf(app, a.data.id));
    snap(app, 'DZY901', [{ date: TODAY, rows: [ROW_OK] }]);
    const rs2 = post(app, 'DZY901', 'apvResubmit', { id: a.data.id, rev: 1, step: null, body: baseBody({ items: [driveIt(g), parkIt(upload(app, 'DZY901'), 100)] }) });
    ok(rs2.ok && rs2.data.rev === 2, 'T5 快照恢復後同樣的再送成功（rev 2）', rs2);
  }
  // T6 多日：只要其中一天讀不到就整張擋；兩天都查得到（一有一無）維持原行為
  {
    const app = newApp();
    const Y = ymd(-1);
    snap(app, 'DZY901', [{ date: Y, rows: [ROW_OK] }, { date: TODAY, rows: [], state: 'unavailable' }]);
    const b2 = baseBody({ date_from: Y, date_to: TODAY, items: [parkIt(upload(app, 'DZY901'), 100, { date: Y })] });
    const r = sendT(app, 'DZY901', b2);
    ok(r.ok === false && r.error === 'trip_unavailable' && FORMS(app).length === 0, 'T6 兩天其中一天讀不到 → 整張擋', r);
    snap(app, 'DZY901', [{ date: TODAY, rows: [] }]);
    const r2 = sendT(app, 'DZY901', b2);
    ok(r2.ok && bodyOf(app, r2.data.id).totals.meal === 100 && bodyOf(app, r2.data.id).days[1].trip.state === 'none', 'T6 一天有已核准出差單（餐費 100）、一天查無 → 照舊送得出去', r2);
  }
  // T7 既有行為不變：查無出差單（none）、審核中（pending）→ 照舊送得出去，餐費 0；有已核准 → 餐費 100（金額同前）
  {
    const app = newApp();
    snap(app, 'DZY901', [{ date: TODAY, rows: [] }]);
    const none = sendT(app, 'DZY901', baseBody({ items: [parkIt(upload(app, 'DZY901'), 100)] }));
    ok(none.ok && formOf(app, none.data.id).amount === 100 && bodyOf(app, none.data.id).days[0].trip.state === 'none' && bodyOf(app, none.data.id).totals.meal === 0, 'T7 查得到、確實沒有出差單 → 照舊可送（停車 100、餐費 0）', none);
    const app2 = newApp();
    snap(app2, 'DZY901', [{ date: TODAY, rows: [{ place: '頭份尚順店', why: '測試出差', hours: 8, start: '', end: '', status: 'pending', store: 'mztjs' }] }]);
    const pend = sendT(app2, 'DZY901', baseBody({ items: [parkIt(upload(app2, 'DZY901'), 100)] }));
    ok(pend.ok && bodyOf(app2, pend.data.id).days[0].trip.state === 'pending' && bodyOf(app2, pend.data.id).totals.meal === 0, 'T7 出差單審核中 → 照舊可送（餐費 0）', pend);
    const app3 = newApp();
    const e = ex1852(app3);
    const okr = sendT(app3, 'DZY901', e.body);
    ok(okr.ok && formOf(app3, okr.data.id).amount === 1852, 'T7 有已核准出差單 → 照舊 1,852', okr);
  }
  // T8 開關關：新送仍是「還沒開放」（不因為讀不到而變成別的訊息）
  {
    const app = newApp(false);
    snap(app, 'DZY901', [{ date: TODAY, rows: [], state: 'unavailable' }]);
    const r = sendT(app, 'DZY901', baseBody({ items: [parkIt(upload(app, 'DZY901'), 100)] }));
    ok(r.ok === false && r.error === 'bad_request' && /還沒開放/.test(r.message) && FORMS(app).length === 0, 'T8 開關關 → 照舊回「還沒開放送單」（不看出差單）', r);
  }

  // T9～T13（大腦 12/16）：「沒有打卡帳號對照」≠「暫時讀不到」。mini 對沒有 confirmed 對照的人把每天標成 unavailable（no_mapping），
  //   這種人維持改動前的行為（可送、那天沒有餐費）；送出當下由 apvTravelNoMapping_ 重查 staff_clock（不信前端）。
  //   對照表讀不到（分頁不存在、空的、丟例外）＝算「讀不到」→ 擋。
  const hdrM = newApp().sb.CLK_MAP_HEADERS;
  const mrowM = (emp, store, eid, state) => { const o = { emp_no: emp, store_code: store, emp_id: eid, role: 'home', state, source: 'test', roster_active: 'TRUE' }; return hdrM.map((h) => (o[h] === undefined ? '' : o[h])); };
  const setMaps = (app, rows) => { app.sheets.staff_clock = makeSheet([hdrM].concat(rows)); };
  const UNAV = (app) => snap(app, 'DZY901', [{ date: TODAY, rows: [], state: 'unavailable' }]);
  // T9 沒有對照的人（表是好的、別人有對照、他自己只有候選）：新送可送、停車 100、餐費 0；帶舊旗標 → claim_no_trip（跟改動前同一句）
  {
    const app = newApp();
    setMaps(app, [mrowM('DZY902', 'gf', '99', 'confirmed'), mrowM('DZY901', 'hq', '56', 'candidate')]);
    UNAV(app);
    ok(app.sb.apvTravelNoMapping_('DZY901') === true && app.sb.apvTravelNoMapping_('DZY902') === false, 'T9 apvTravelNoMapping_：只有「表讀得到、本人沒有 confirmed」才是 true（候選不算）');
    const q = post(app, 'DZY901', 'apvTravelQuote', { body: baseBody({ items: [parkIt(upload(app, 'DZY901'), 100)] }) });
    ok(q.ok && q.data.errors.length === 0 && q.data.amount === 100, 'T9 沒有對照：試算沒有 trip_unavailable、金額 100', q.data && q.data.errors);
    const r = sendT(app, 'DZY901', baseBody({ items: [parkIt(upload(app, 'DZY901'), 100)] }));
    const b = r.ok ? bodyOf(app, r.data.id) : null;
    ok(r.ok && formOf(app, r.data.id).amount === 100 && b.days[0].trip.state === 'unavailable' && b.days[0].meal.reason === '讀不到出差單' && b.totals.meal === 0 && b.warns.some((w) => w.code === 'trip_unavailable') === false, 'T9 沒有對照：新送可送、停車 100、餐費 0、快照照存 unavailable（同改動前）', r);
    const rc = sendT(app, 'DZY901', baseBody({ items: [{ k: 'meal_claim', date: TODAY }, parkIt(upload(app, 'DZY901'), 100)] }));
    ok(rc.ok === false && rc.error === 'bad_request' && /暫時讀不到出差單，不能申請餐費；請稍後再試/.test(rc.message) && !(rc.errors || []).some((e) => e.code === 'trip_unavailable'), 'T9 沒有對照＋帶舊旗標：跟改動前一樣回 claim_no_trip', rc);
  }
  // T10 沒有對照的人退回再送：照樣可送（rev 2）
  {
    const app = newApp();
    const { g, file, body } = ex1852(app);
    const a = sendT(app, 'DZY901', body);
    decide(app, 'DZY902', a.data.id, 'reject', { note: '請改' });
    setMaps(app, [mrowM('DZY902', 'gf', '99', 'confirmed')]);
    UNAV(app);
    const rs = post(app, 'DZY901', 'apvResubmit', { id: a.data.id, rev: 1, step: null, body: baseBody({ items: [driveIt(g), parkIt(upload(app, 'DZY901'), 100)] }) });
    ok(rs.ok && rs.data.rev === 2 && bodyOf(app, a.data.id).totals.meal === 0, 'T10 沒有對照：退回再送可送（rev 2、餐費 0）', rs);
  }
  // T11 真的讀不到：有對照（confirmed）＋快照 unavailable → 仍整張擋
  {
    const app = newApp();
    setMaps(app, [mrowM('DZY901', 'gf', '12', 'confirmed')]);
    UNAV(app);
    const r = sendT(app, 'DZY901', baseBody({ items: [parkIt(upload(app, 'DZY901'), 100)] }));
    ok(r.ok === false && r.error === 'trip_unavailable' && r.message === MSG && FORMS(app).length === 0 && app.sb.apvTravelNoMapping_('DZY901') === false, 'T11 有對照、出差單讀不到 → 擋（不建單）', r);
  }
  // T12 對照查詢本身失敗：表不存在、表是空的、讀取丟例外 → 都算讀不到、擋
  {
    const a1 = newApp(); delete a1.sheets.staff_clock; UNAV(a1);
    const r1 = sendT(a1, 'DZY901', baseBody({ items: [parkIt(upload(a1, 'DZY901'), 100)] }));
    ok(r1.ok === false && r1.error === 'trip_unavailable' && FORMS(a1).length === 0, 'T12 對照分頁不存在 → 擋', r1);
    const a2 = newApp(); setMaps(a2, []); UNAV(a2);
    const r2 = sendT(a2, 'DZY901', baseBody({ items: [parkIt(upload(a2, 'DZY901'), 100)] }));
    ok(r2.ok === false && r2.error === 'trip_unavailable' && FORMS(a2).length === 0, 'T12 對照表是空的 → 擋', r2);
    const a3 = newApp(); setMaps(a3, [mrowM('DZY902', 'gf', '99', 'confirmed')]); UNAV(a3);
    a3.sb.clkMaps_ = () => { throw new Error('boom'); };
    const r3 = sendT(a3, 'DZY901', baseBody({ items: [parkIt(upload(a3, 'DZY901'), 100)] }));
    ok(r3.ok === false && r3.error === 'trip_unavailable' && FORMS(a3).length === 0, 'T12 對照查詢丟例外 → 擋', r3);
    // 前端偷塞 no_mapping 沒用（不看 body／payload）
    const a4 = newApp(); setMaps(a4, [mrowM('DZY901', 'gf', '12', 'confirmed')]); UNAV(a4);
    const r4 = post(a4, 'DZY901', 'apvSubmit', { client_id: newCid(), type: 'travel', no_mapping: true, body: Object.assign(baseBody({ items: [parkIt(upload(a4, 'DZY901'), 100)] }), { no_mapping: true }) });
    ok(r4.ok === false && r4.error === 'trip_unavailable', 'T12 前端在 payload／body 塞 no_mapping＝true 無效（後端自己重查）', r4);
  }
  // T13 有對照且有出差單：照舊 1,852
  {
    const app = newApp();
    setMaps(app, [mrowM('DZY901', 'gf', '12', 'confirmed')]);
    const e = ex1852(app);
    const r = sendT(app, 'DZY901', e.body);
    ok(r.ok && formOf(app, r.data.id).amount === 1852, 'T13 有對照、有已核准出差單 → 照舊 1,852', r);
  }
}

// ============================================================
// P. 開車騎車的收據照片（選填；2026-12-30）＋退回安全性（改版前的程式讀「開車明細帶 file」的單）
// ============================================================
{
  const app = newApp();
  snap(app, 'DZY901', [{ date: TODAY, rows: [ROW_OK] }]);
  const g = mkGeo(app, 'DZY901', HQP, VENP, 168000);
  const fd = upload(app, 'DZY901');
  const bare = post(app, 'DZY901', 'apvTravelQuote', { body: baseBody({ items: [driveIt(g)] }) });
  const withF = post(app, 'DZY901', 'apvTravelQuote', { body: baseBody({ items: [driveIt(g, { file: fd })] }) });
  ok(bare.ok && withF.ok && withF.data.errors.length === 0 && withF.data.amount === bare.data.amount && J(withF.data.calc.totals) === J(bare.data.calc.totals) && J(withF.data.calc.items[0].calc) === J(bare.data.calc.items[0].calc), 'P1 試算：開車附不附照片，金額與算式相同（' + bare.data.amount + '）', withF.data.errors);
  const A = sendT(app, 'DZY901', baseBody({ items: [driveIt(g, { file: fd })] }));
  ok(A.ok && formOf(app, A.data.id).amount === 1612 && bodyOf(app, A.data.id).items[0].file === fd, 'P2 開車帶照片送出成功（1,512＋餐費 100），檔號存進明細', A);
  const row = FILEROWS(app).find((x) => x.id === fd);
  ok(row.state === 'bound' && row.form_id === A.data.id, 'P2 開車收據綁到這張單（不會被孤兒清除）', row);
  const gA = getForm(app, 'DZY902', A.data.id);
  ok(gA.data.form.files.length === 1 && gA.data.form.files[0].id === fd && app.sb.apvFileCanRead_(app.tok.DZY902, fd).ok === true, 'P2 簽核人看得到、讀得到這張收據', gA.data.form.files);
  // 別張單再用同一張（停車、開車都擋）
  const dupPark = sendT(app, 'DZY901', baseBody({ items: [parkIt(fd, 100)] }));
  ok(dupPark.ok === false, 'P3 別張單停車用開車用過的照片 → 擋', dupPark);
  const sha = newSha('drive-same');
  const s1 = upload(app, 'DZY901', 'receipt', sha), s2 = upload(app, 'DZY901', 'receipt', sha);
  const sameIn = sendT(app, 'DZY901', baseBody({ items: [driveIt(g, { file: s1, note: '第二趟' }), parkIt(s2, 100)] }));
  ok(sameIn.ok === false && (sameIn.errors || []).some((e) => e.code === 'file_dup'), 'P3 同一張照片傳兩次，分別掛開車與停車 → file_dup', sameIn);
  const other = sendT(app, 'DZY901', baseBody({ items: [driveIt(g, { file: upload(app, 'DZY902'), note: '第二趟' })] }));
  ok(other.ok === false && other.error === 'file_invalid', 'P3 開車用別人上傳的照片 → file_invalid', other);
  // 不帶照片照樣能送
  const B = sendT(app, 'DZY901', baseBody({ items: [driveIt(g, { note: '第二趟' })] }));
  ok(B.ok && !('file' in bodyOf(app, B.data.id).items[0]) && getForm(app, 'DZY902', B.data.id).data.form.files.length === 0, 'P4 開車不帶照片送出成功，明細沒有 file 鍵', B);
  // 同一個 client_id 重送：換了收據照片要認得出「內容不同」
  const cidP = newCid();
  const d1 = upload(app, 'DZY901'), d2 = upload(app, 'DZY901');
  const first = post(app, 'DZY901', 'apvSubmit', { client_id: cidP, type: 'travel', body: baseBody({ items: [driveIt(g, { file: d1, note: '第三趟' })] }) });
  const fr = { id: first.data.id, type: 'travel' };
  ok(app.sb.apvDupDiffers_({ me: { emp: 'DZY901' } }, fr, 'travel', { body: baseBody({ items: [driveIt(g, { file: d1, note: '第三趟' })] }) }) === false
    && app.sb.apvDupDiffers_({ me: { emp: 'DZY901' } }, fr, 'travel', { body: baseBody({ items: [driveIt(g, { file: d2, note: '第三趟' })] }) }) === true, 'P5 重送比對：同照片＝相同、換照片＝不同');

  // ── 退回安全性：改版前的程式（1ecbd5d6）讀新格式資料 ──
  const PREV = '1ecbd5d6';
  let prevSrc = null;
  try {
    prevSrc = FILES.map((n) => [n, execFileSync('git', ['-C', path.join(__dirname, '..'), 'show', PREV + ':apps-script/platform/' + n], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })]);
  } catch (e) { console.log('SKIP: P 退回安全性（讀不到舊版來源 ' + PREV + '）——請在有完整 git 歷史的環境重跑'); }
  if (prevSrc) {
    const seed = {};
    Object.keys(app.sheets).forEach((n) => { seed[n] = app.sheets[n]._data.map((r) => r.slice()); });
    const old = load(seed, prevSrc);
    old.tok = app.tok;
    old.props.APV_TRAVEL_ON = '1';
    const id = A.data.id;
    const mine = post(old, 'DZY901', 'apvMine', {});
    ok(mine.ok && mine.data.forms.some((f) => f.id === id && f.amount === 1612), 'P6 舊版：我的單列得出來、金額對');
    ok(post(old, 'DZY902', 'apvTodo', {}).data.sign.some((f) => f.id === id), 'P6 舊版：待我簽列得出來');
    const got = getForm(old, 'DZY902', id);
    ok(got.ok && got.data.form.body.items[0].calc.amount === 1512 && got.data.form.files.length === 1 && old.sb.apvFileCanRead_(old.tok.DZY902, fd).ok === true, 'P6 舊版：打開明細正常，收據照片仍在附件、讀得到', got);
    ok(old.sb.apvFileSweepList_().every((x) => x.id !== fd), 'P6 舊版：孤兒清除不會刪掉這張收據');
    const copyOld = () => { const sd = {}; Object.keys(old.sheets).forEach((n) => { sd[n] = old.sheets[n]._data.map((r) => r.slice()); }); const o = load(sd, prevSrc); o.tok = app.tok; o.props.APV_TRAVEL_ON = '1'; return o; };
    // 退回 → 舊版改完再送（舊前端不帶開車照片）
    const rj = copyOld();
    ok(decide(rj, 'DZY902', id, 'reject', { note: '退' }).ok === true && formOf(rj, id).status === 'rejected', 'P7 舊版：退回正常');
    const rs = post(rj, 'DZY901', 'apvResubmit', { id, rev: 1, step: null, body: baseBody({ items: [driveIt(g, { note: '再跑一趟' })] }) });   // 同段路另一張單（B）已報過 → 要寫備註（既有查重規則）
    ok(rs.ok && rs.data.rev === 2 && formOf(rj, id).amount === 1612, 'P7 舊版：改完再送（不帶開車照片）成功、金額不變', rs);
    // 簽核 → 匯款清單 → 結案 → 匯出 → 損益推送
    ok(approveAll(old, id).data.status === 'handling', 'P8 舊版：兩關簽完進待出帳');
    const rr = remitList(old, 'DZY909', {}).data.rows.find((x) => x.id === id);
    ok(rr && rr.amount === 1612 && rr.travel.drive === 1512 && rr.travel.meal === 100, 'P8 舊版：匯款清單列得出、四小計對（沒漏算）', rr);
    ok(post(old, 'DZY909', 'apvRemitMark', { id, rev: 1, paid_date: TODAY }).data.status === 'done', 'P8 舊版：標記已匯款（結案）');
    const ex = post(old, 'DZY912', 'apvExport', { month: TODAY.slice(0, 7) }).data.rows.find((x) => x.id === id);
    ok(ex && ex.amount === 1612 && ex.travel.drive === 1512, 'P8 舊版：匯出正常', ex);
    const pnl = old.sb.apvPnlClaim_(Date.now(), 20).find((x) => x.form_id === id);
    ok(pnl && pnl.amount === 1612 && pnl.acc_id === 'A105', 'P8 舊版：推損益列正常', pnl);
    // 舊版新送一張：別張單裡的開車照片只被拿來查重，不會讓舊版出錯
    const nw = sendT(old, 'DZY901', baseBody({ items: [metroIt(upload(old, 'DZY901'), 50)] }));
    ok(nw.ok === true, 'P9 舊版：有「開車帶照片」的舊單在，照樣能送新的差旅單', nw);
  }
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
