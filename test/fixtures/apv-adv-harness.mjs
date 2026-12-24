// 個人代墊核決表／月底彙整的測試沙盒（apv-adv-matrix、apv-adv-monthly、apv-adv-golden 共用）：.gs 載進 vm＋假試算表。
// ⚠ 姓名、編號全是假資料；dzy 是 public repo。
'use strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const GS_DIR = path.join(HERE, '..', '..', 'apps-script', 'platform');
const FILES = ['Auth.gs', 'Users.gs', 'Staff.gs', 'Regions.gs', 'Perms.gs', 'PermActions.gs', 'ApprovalRoute.gs', 'ApprovalTravelFare.gs', 'ApprovalTravel.gs', 'Approvals.gs', 'ApprovalAdvMonthly.gs', 'Code.gs'];

export const J = (x) => JSON.stringify(x);
export const eq = (a, b) => J(a) === J(b);
export function counter() {
  const c = { passed: 0, failed: 0 };
  c.ok = (cond, label, extra) => {
    if (cond) { c.passed++; console.log('PASS: ' + label); } else { c.failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + J(extra) : '')); }
  };
  c.done = () => { console.log(`\n${c.passed} 項通過，${c.failed} 項失敗`); if (c.failed) process.exit(1); };
  return c;
}

function makeSheet(rows) {
  const data = (rows || []).map((r) => r.slice());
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
        setNumberFormat() { return range; }
      };
      return range;
    },
    appendRow(r) { data.push(r.slice()); },
    _data: data
  };
}
const bytes = (v) => (Buffer.isBuffer(v) ? v : typeof v === 'string' ? Buffer.from(v, 'utf8') : Buffer.from(v.map((b) => (b < 0 ? b + 256 : b) & 0xff)));
const signed = (buf) => Array.from(buf, (b) => (b > 127 ? b - 256 : b));

function load(seed, dir, extra) {
  const sheets = {};
  Object.keys(seed).forEach((k) => { sheets[k] = makeSheet(seed[k]); });
  const ss = { getSheetByName: (n) => sheets[n] || null, insertSheet: (n) => { sheets[n] = makeSheet([]); return sheets[n]; } };
  const cache = new Map();
  const props = { HMAC_SECRET: 'fake-hmac-for-approval-tests' };
  const sb = {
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
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (props[k] === undefined ? null : props[k]), setProperty: (k, v) => { props[k] = v; } }) },
    CacheService: { getScriptCache: () => ({ get: (k) => (cache.has(k) ? cache.get(k) : null), put: (k, v) => cache.set(k, v), remove: (k) => cache.delete(k) }) },
    ContentService: { MimeType: { JSON: 'JSON' }, createTextOutput: (t) => ({ setMimeType() { return this; }, getContent: () => t }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) }
  };
  vm.createContext(sb);
  FILES.concat(extra || []).forEach((f) => {
    const p = path.join(dir || GS_DIR, f);
    if (fs.existsSync(p)) vm.runInContext(fs.readFileSync(p, 'utf8'), sb, { filename: f });
  });
  return { sb, sheets, props };
}

// ── 假人員（全部虛構）── [編號, 姓名, 帳號角色, 單位, 部門, 職稱, {status, extra（兼任部門欄）, acting（兼任店長的店）}]
export const PEOPLE = [
  ['DZY901', '測試甲', 'staff', 'mala-gf', '', 'ft'],
  ['DZY902', '測試乙', 'staff', 'mala-gf', '', 'sm'],            // 光復店長
  ['DZY903', '測試丙', 'staff', 'mala-hq', '', 'odir'],          // 小辛辣營運總監
  ['DZY904', '測試丁', 'remit', 'dzy-hq', 'mgmt', 'gm', { extra: 'fin:hm' }],   // 總經理，兼任財務部總監
  ['DZY905', '測試戊', 'staff', 'dzy-hq', 'mgmt', 'ceo'],
  ['DZY906', '測試己', 'staff', 'dzy-hq', 'mgmt', 'chair'],
  ['DZY907', '測試庚', 'staff', 'dzy-hq', 'purchase', 'hs'],     // 專案經理表
  ['DZY908', '測試辛', 'staff', 'dzy-hq', 'purchase', 'hm'],     // 總監表
  ['DZY909', '測試壬', 'remit', 'dzy-hq', 'fin', 'hs'],          // 會計
  ['DZY911', '測試子', 'hr', 'dzy-hq', 'hr', 'hs'],              // 人資
  ['DZY912', '測試丑', 'remit', 'dzy-hq', 'fin', 'hm'],          // 財務部主要總監
  ['DZY913', '測試寅', 'staff', 'mzt-gf', '', 'sm'],             // 沒有劃區的店的店長
  ['DZY914', '測試卯', 'staff', 'dzy-hq', 'training', 'hs'],     // 訓練專員
  ['DZY915', '測試辰', 'staff', 'dzy-hq', 'training', 'hm'],     // 訓練部總監
  ['DZY916', '測試巳', 'staff', 'mala-hq', '', 'osv'],           // 區督導＝光復所屬區的負責人
  ['DZY917', '測試午', 'staff', 'dzy-hq', 'eng', 'hs'],          // 工程主任
  ['DZY918', '測試未', 'staff', 'ck', '', 'ft'],
  ['DZY919', '測試申', 'staff', 'ck', '', 'fm'],
  ['DZY920', '測試酉', 'staff', 'ck', '', 'rdd'],                // 廚藝總監
  ['DZY921', '測試戌', 'staff', 'dzy-hq', 'eng', 'hm'],          // 工程部總監
  ['DZY922', '測試亥', 'staff', 'mala-gf', '', 'pt'],
  ['DZY923', '測試角', 'staff', 'mala-hq', '', 'ofs'],
  ['DZY924', '測試亢', 'staff', 'mzt-hq', '', 'odir'],           // 墨竹亭營運總監
  ['DZY925', '測試氐', 'staff', 'mzt-gf', '', 'am'],             // 區經理
  ['DZY926', '測試房', 'staff', 'yiwu-js', '', 'sm'],            // 沒劃區、品牌也沒有營運總監
  ['DZY927', '測試心', 'staff', 'mala-gf', '', 'ft', { status: 'unclaimed' }]
];
const MZ = (emp) => 'u' + emp.slice(3);
export const HOUR = 3600 * 1000;
/** 台北時間字串 'YYYY-MM-DD HH:mm' → 毫秒 */
export const tp = (s) => Date.parse(s.replace(' ', 'T') + ':00+08:00');

/** opts：{people（改好的名單）, dir（.gs 資料夾）, extra（多載入的 .gs 檔名，例 ['StaffClock.gs','ApprovalNotify.gs']；不給＝與改版前相同）, on, heads, monthly, v2（APV_ROUTE_V2_ON，2026-12-15）, travel（APV_TRAVEL_ON）, now} */
export function freshApp(opts) {
  opts = opts || {};
  const people = opts.people || PEOPLE;
  const users = [['id', 'username', 'name', 'role', 'node', 'salt', 'hash', 'active', 'created_at', 'last_login_at'], ['u001', 'BOSS', '系統管理者', 'admin', '', 's', 'h', 'TRUE', '', '']];
  people.forEach((p) => users.push([MZ(p[0]), p[0], p[1], p[2], '', 's', 'h', 'TRUE', '', '']));
  const app = load({
    users, roles: [['role', 'name_zh', 'perms'], ['admin', '系統管理者', '*'], ['staff', '員工', 'platform.self'], ['hr', '人資', 'platform.staff,platform.self'], ['remit', '財務', 'platform.self,platform.remit']],
    module_secrets: [['backend_id', 'level', 'secret']], login_log: [['at', 'username', 'ip_hash', 'result']]
  }, opts.dir, opts.extra);
  const sb = app.sb;
  sb.setupStaff();
  const st = app.sheets.staff;
  st._data[0][26] = 'extra_depts';
  const acting = {};
  people.forEach((p) => {
    const x = p[6] || {};
    const row = new Array(Math.max(sb.STF_COL_COUNT, 27)).fill('');
    const put = (k, v) => { row[sb.STF_COL[k]] = v; };
    put('emp_no', p[0]); put('user_id', MZ(p[0])); put('name', p[1]); put('status', x.status || 'active');
    put('unit', p[3]); put('dept', p[4]); put('title', p[5]);
    row[26] = x.extra || '';
    if (x.acting) acting[p[0]] = x.acting;
    st._data.push(row);
  });
  sb.permActingUnitsOf_ = (emp) => acting[emp] || [];
  // 區域：光復→區督導 DZY916；墨竹亭光復沒劃區
  app.sheets.regions._data.push(['r-mala-a', '小辛辣一區', 'mala', 'mala-gf', opts.supervisor === undefined ? 'DZY916' : opts.supervisor, 'TRUE', '', '']);
  sb.setupApprovals();
  app.now = opts.now || tp('2026-12-15 10:00');
  sb.apvNow_ = () => app.now;
  if (opts.on !== undefined) app.props.APV_ADV_MATRIX_ON = opts.on;
  if (opts.heads !== undefined) app.props.APV_ADV_HEADS = opts.heads;
  if (opts.monthly !== undefined) app.props.APV_ADV_MONTHLY_ON = opts.monthly;
  if (opts.v2 !== undefined) app.props.APV_ROUTE_V2_ON = opts.v2;
  if (opts.travel !== undefined) app.props.APV_TRAVEL_ON = opts.travel;
  app.tok = { admin: sb.issueToken_({ id: 'u001', role: 'admin', node: '' }) };
  people.forEach((p) => { app.tok[p[0]] = sb.issueToken_({ id: MZ(p[0]), role: p[2], node: '' }); });
  return app;
}
/** 改名單：chg＝{編號: null（拿掉）或 [單位,部門,職稱,選項]}；add＝多加的人 */
export function peopleWith(chg, add) {
  return PEOPLE.filter((p) => chg[p[0]] !== null).map((p) => (chg[p[0]] ? [p[0], p[1], p[2]].concat(chg[p[0]]) : p)).concat(add || []);
}
export function post(app, who, action, payload) {
  return JSON.parse(app.sb.doPost({ postData: { contents: J({ action, token: app.tok[who] || 'bad.token', payload: payload || {} }) } }).getContent());
}
export function rowsOf(app, sheet) {
  const d = app.sheets[sheet] ? app.sheets[sheet]._data : [[]];
  return d.slice(1).map((r) => { const o = {}; d[0].forEach((h, i) => { o[h] = r[i]; }); return o; });
}
export const formRow = (app, id) => rowsOf(app, 'apv_forms').find((f) => f.id === id);
export const eventsOf = (app, id) => rowsOf(app, 'apv_events').filter((e) => e.form_id === id);

let cid = 0, upN = 0;
/** 上傳一張收據：每次內容雜湊都不同（真實照片不會重複；2026-12-24 起後端會把「同人、同種類、同雜湊」的附件去重）。要測同一份照片重傳→傳 sha（64 碼小寫十六進位）。 */
export function upload(app, emp, sha) {
  const r = app.sb.apvFileRegister_(emp, { kind: 'receipt', bytes: 1000, sha256: sha || crypto.createHash('sha256').update('harness-upload-' + (++upN)).digest('hex') });
  if (!r.ok || !app.sb.apvFileCommit_(r.id).ok) throw new Error('upload 失敗 ' + J(r));
  return r.id;
}
export const advBody = (amount, o) => Object.assign({ spend_date: '2026-12-10', category: 'supplies', amount, desc: '測試文具' }, o || {});
export function send(app, emp, amount, o) {
  return post(app, emp, 'apvSubmit', { client_id: 'client-' + (++cid) + '-x', type: (o && o.type) || 'advance', body: (o && o.body) || advBody(amount, o && o.b), files: [upload(app, emp)] });
}
export function resubmit(app, emp, id, amount, b) {
  const f = formRow(app, id);
  return post(app, emp, 'apvResubmit', { id, rev: Number(f.rev), step: null, body: advBody(amount, b), files: [upload(app, emp)] });
}
export function decide(app, who, id, decision, note) {
  const g = post(app, 'admin', 'apvGet', { id }).data.form;
  return post(app, who, 'apvDecide', { id, rev: g.rev, step: g.step, decision, note });
}

// ── 差旅餐費送單（2026-12-15 第二版測試用）：一筆捷運實付＝amount（捷運不套上限，整張合計＝amount）；收據每張內容雜湊都不同；先寫那天的出差單快照（沒有出差單） ──
let tshaN = 0, tcid = 0;
export const TRAVEL_DAY = '2026-12-14';
export function travelBody(app, emp, amount) {
  const iso = (ms) => new Date(ms).toISOString();
  const sn = app.sb.apvTravelSnapPut_(emp, [{ date: TRAVEL_DAY, state: 'none', fetched_at: iso(app.now - 60000), fresh_at: iso(app.now - 60000), rows: [] }]);
  if (!sn.ok) throw new Error('snap 失敗 ' + J(sn));
  const r = app.sb.apvFileRegister_(emp, { kind: 'receipt', bytes: 1000, sha256: crypto.createHash('sha256').update('travel-v2-' + (++tshaN)).digest('hex') });
  if (!r.ok || !app.sb.apvFileCommit_(r.id).ok) throw new Error('upload 失敗 ' + J(r));
  return { v: 1, date_from: TRAVEL_DAY, date_to: TRAVEL_DAY, desc: '測試出差事由', items: [{ k: 'transit', date: TRAVEL_DAY, mode: 'metro', paid: amount, file: r.id, note: '測試捷運' }] };
}
export function travelSend(app, emp, amount) {
  return post(app, emp, 'apvSubmit', { client_id: 'client-tv-' + (++tcid), type: 'travel', body: travelBody(app, emp, amount) });
}
