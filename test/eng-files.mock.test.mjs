// node test/eng-files.mock.test.mjs —— 工程檔案庫（apps-script/platform/EngFiles.gs）：登記／落地／讀回權限／綁定／備份清單／清除
// 規格 docs/eng/spec.md H、J 節＋規格修正單 1 第 4、7、12 條。做法同 apv-actions.mock.test.mjs：讀進同一個 vm sandbox、全程假資料。
// Eng.gs（A 包）還沒合併：這裡自己注入假的 engFileReadable_(c, fileRow)，照規格 C 表最後一列寫（財＝只有 change_signed 且變更單未作廢；專案被清＝一律 false）。
// ⚠ 姓名、編號全是假資料；dzy 是 public repo。
'use strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(__dirname, '..', 'apps-script', 'platform');
const FILES = ['Auth.gs', 'Users.gs', 'Staff.gs', 'Regions.gs', 'Perms.gs', 'PermActions.gs', 'ApprovalRoute.gs', 'Approvals.gs', 'EngFiles.gs', 'Code.gs'];
const SRC = FILES.map((f) => [f, fs.readFileSync(path.join(DIR, f), 'utf8')]);

let passed = 0, failed = 0;
function ok(cond, label, extra) {
  if (cond) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); }
}
const J = (x) => JSON.stringify(x);
const eq = (a, b) => J(a) === J(b);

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
          for (let r = 0; r < numRows; r++) { const src = data[row - 1 + r] || []; const o = []; for (let c = 0; c < numCols; c++) { const v = src[col - 1 + c]; o.push(v === undefined ? '' : v); } out.push(o); }
          return out;
        },
        setValue(v) { range.setValues([[v]]); },
        setValues(vals) {
          for (let r = 0; r < vals.length; r++) {
            const ri = row - 1 + r; while (data.length <= ri) data.push([]);
            for (let c = 0; c < vals[r].length; c++) { const ci = col - 1 + c; while (data[ri].length <= ci) data[ri].push(''); data[ri][ci] = vals[r][c]; }
          }
          return range;
        },
        setNumberFormat(f) { for (let r = 0; r < numRows; r++) fmt[row + r] = f; return range; }
      };
      return range;
    },
    appendRow(r) { data.push(r.slice()); },
    _data: data
  };
}
const bytes = (v) => (Buffer.isBuffer(v) ? v : typeof v === 'string' ? Buffer.from(v, 'utf8') : Buffer.from(v.map((b) => (b < 0 ? b + 256 : b) & 0xff)));
const signed = (buf) => Array.from(buf, (b) => (b > 127 ? b - 256 : b));

function load(seed) {
  const sheets = {};
  Object.keys(seed).forEach((k) => { sheets[k] = makeSheet(seed[k]); });
  const ss = { getSheetByName: (n) => sheets[n] || null, insertSheet: (n) => { sheets[n] = makeSheet([]); return sheets[n]; } };
  const cache = new Map();
  const props = { HMAC_SECRET: 'fake-hmac-for-eng-files-tests' };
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
    CacheService: { getScriptCache: () => ({ get: (k) => { const e = cache.get(k); return e ? e.v : null; }, put: (k, v) => cache.set(k, { v }), remove: (k) => cache.delete(k) }) },
    ContentService: { MimeType: { JSON: 'JSON' }, createTextOutput: (t) => ({ setMimeType() { return this; }, getContent: () => t }) },
    LockService: { getScriptLock: () => ({ tryLock: () => { locks.tries++; return !locks.busy; }, releaseLock() {} }) }
  };
  vm.createContext(sandbox);
  SRC.forEach(([f, code]) => vm.runInContext(code, sandbox, { filename: f }));
  return { sb: sandbox, sheets, locks };
}

// 假人員：admin、兩位工程部（一位有同仁列＝以員工編號當 owner、一位沒有＝以 U:帳號id）、營運部、財務部、什麼權限都沒有
const ADMIN_PW = 'fake-admin-pw-01';
function freshApp() {
  const hasher = load({ users: [[]], roles: [[]], module_secrets: [[]], login_log: [[]] }).sb;
  const salt = 'salt-x', hash = hasher.hashPassword_('fake-pw-1', salt);
  const mk = (id, name, role) => [id, id, name, role, '', salt, hash, 'TRUE', '', ''];
  const users = [['id', 'username', 'name', 'role', 'node', 'salt', 'hash', 'active', 'created_at', 'last_login_at'],
    mk('u001', '系統管理者', 'admin'), mk('ue1', '示範工程師甲', 'eng-ed'), mk('ue2', '示範工程師乙', 'eng-ed'), mk('uo1', '示範營運甲', 'eng-ops'),
    mk('uf1', '示範財務甲', 'eng-fin'), mk('un1', '示範路人甲', 'plain')];
  const roles = [['role', 'name_zh', 'perms'], ['admin', '系統管理者', '*'], ['eng-ed', '工程', 'platform.eng-edit,platform.self'], ['eng-ops', '營', 'platform.eng-ops,platform.self'],
    ['eng-fin', '財', 'platform.eng-fin,platform.self'], ['plain', '一般', 'platform.self']];
  const app = load({ users, roles, module_secrets: [['backend_id', 'level', 'secret']], login_log: [['at', 'username', 'ip_hash', 'result']] });
  const sb = app.sb;
  sb.setupStaff();
  // 工程師甲有同仁列（員工編號 DZY901）→ owner 用員工編號；乙沒有 → owner 用 U:ue2
  const row = new Array(sb.STF_COL_COUNT).fill('');
  const put = (k, v) => { row[sb.STF_COL[k]] = v; };
  put('emp_no', 'DZY901'); put('user_id', 'ue1'); put('name', '示範工程師甲'); put('status', 'active'); put('unit', 'dzy-hq'); put('dept', 'eng'); put('title', 'hs');
  app.sheets.staff._data.push(row);
  app.sheets.eng_files = makeSheet([sb.ENG_FILES_H.slice()]);
  app.tok = {};
  [['admin', 'u001', 'admin'], ['ed1', 'ue1', 'eng-ed'], ['ed2', 'ue2', 'eng-ed'], ['ops', 'uo1', 'eng-ops'], ['fin', 'uf1', 'eng-fin'], ['plain', 'un1', 'plain']]
    .forEach(([k, id, role]) => { app.tok[k] = sb.issueToken_({ id, role, node: '' }); });
  // 假的 engFileReadable_（Eng.gs 的規則，C 表最後一列＋修正單 4）：changes＝變更單 id → state；purgedProjects＝被清測試資料的專案
  app.fake = { changes: {}, purgedProjects: new Set(), calls: 0 };
  sb.engFileReadable_ = (c, f) => {
    app.fake.calls++;
    if (app.fake.purgedProjects.has(f.project_id)) return false;
    const roles2 = { edit: c.isAdmin || c.perms.indexOf('platform.eng-edit') !== -1, fin: c.perms.indexOf('platform.eng-fin') !== -1 };
    if (roles2.edit) return f.state === 'bound';
    if (roles2.fin) return f.state === 'bound' && f.bound_type === 'change_signed' && app.fake.changes[f.bound_id] !== undefined && app.fake.changes[f.bound_id] !== 'void';
    return false;
  };
  return app;
}
const SHA = 'a'.repeat(64);
const ROWS = (app) => app.sb.engFilesRows_();
const cell = (app, id, key) => {
  const idx = app.sb.ENG_FILES_H.indexOf(key);
  const r = app.sheets.eng_files._data.find((x, i) => i > 0 && JSON.parse(x[0]) === id);
  return r[idx];
};
function setCell(app, id, key, val) {
  const idx = app.sb.ENG_FILES_H.indexOf(key);
  const r = app.sheets.eng_files._data.find((x, i) => i > 0 && JSON.parse(x[0]) === id);
  r[idx] = val;
}
const reg = (app, owner, o) => app.sb.engFileRegister_(owner, Object.assign({ kind: 'doc', mime: 'application/pdf', bytes: 1000, sha256: SHA, name: '示範平面圖.pdf' }, o || {}));
const upl = (app, owner, o) => { const r = reg(app, owner, o); if (!r.ok) throw new Error('register ' + J(r)); const c = app.sb.engFileCommit_(r.id, { bytes: 1000, sha256: SHA }); if (!c.ok) throw new Error('commit ' + J(c)); return r.id; };
function bound(app, owner, boundType, boundId, project, o) {
  const id = upl(app, owner, o);
  const ck = app.sb.engFilesCheck_([id], owner, []);
  if (!ck.ok) throw new Error('check ' + J(ck));
  if (!app.sb.engFilesBind_(ck.items, boundType, boundId, project, 'P:' + project).ok) throw new Error('bind');
  return id;
}
const ED1 = 'DZY901', ED2 = 'U:ue2';

// ============================================================
// 1. engFileAuthorize_
// ============================================================
{
  const app = freshApp(); const sb = app.sb;
  ok(eq(sb.engFileAuthorize_(app.tok.ed1), { ok: true, owner: 'DZY901' }), 'authorize：工程部有同仁列 → owner＝員工編號');
  ok(eq(sb.engFileAuthorize_(app.tok.ed2), { ok: true, owner: 'U:ue2' }), 'authorize：工程部沒有同仁列 → owner＝U:帳號id');
  ok(eq(sb.engFileAuthorize_(app.tok.admin), { ok: true, owner: 'U:u001' }), 'authorize：管理者可以上傳（不像照片庫被擋），owner＝U:帳號id');
  ok(sb.engFileAuthorize_('bad.token').error === 'unauthorized' && sb.engFileAuthorize_(undefined).error === 'unauthorized', 'authorize：壞 token → unauthorized');
  ok(sb.engFileAuthorize_(app.tok.ops).error === 'forbidden' && sb.engFileAuthorize_(app.tok.fin).error === 'forbidden' && sb.engFileAuthorize_(app.tok.plain).error === 'forbidden', 'authorize：營運部、財務部、一般同仁不能上傳 → forbidden');
}

// ============================================================
// 2. register／commit／abort
// ============================================================
{
  const app = freshApp(); const sb = app.sb;
  const r = reg(app, ED1);
  ok(r.ok && /^E[0-9A-Z]{10,24}$/.test(r.id) && new RegExp('^\\d{4}/\\d{2}/' + r.id + '\\.pdf$').test(r.path), 'register：檔號 E＋時間戳＋6 碼（與照片庫 F… 不撞）；路徑 YYYY/MM/<檔號>.pdf', r);
  const raw = app.sheets.eng_files._data[1];
  ok(raw[0].startsWith('"') && raw[8] === '"putting"' && raw[9] === '"DZY901"' && typeof raw[1] === 'number' && raw[1] === 1, 'register：文字欄 JSON.stringify 存、seq 存整數、狀態 putting', raw);
  ok(ROWS(app)[0].owner === 'DZY901' && ROWS(app)[0].name === '示範平面圖.pdf' && ROWS(app)[0].state === 'putting', 'register：讀回解碼正確');
  ok(reg(app, ED1).ok && ROWS(app)[1].seq === 2, 'register：seq 遞增');
  // 格式與大小
  const E = (o) => reg(app, ED1, o).error;
  ok(E({ kind: 'video' }) === 'file_invalid' && E({ kind: 'photo', mime: 'application/pdf' }) === 'file_invalid' && E({ kind: 'doc', mime: 'image/heic' }) === 'file_invalid' && E({ mime: 'application/msword' }) === 'file_invalid', 'register：不收 HEIC、Office、photo 只收 JPEG');
  ok(E({ sha256: 'xyz' }) === 'file_invalid' && E({ bytes: 0 }) === 'file_invalid' && E({ bytes: 1.5 }) === 'file_invalid' && E({ bytes: '10' }) === 'file_invalid', 'register：sha256／bytes 格式檢查');
  ok(reg(app, ED1, { kind: 'photo', mime: 'image/jpeg', bytes: 180 * 1024 }).ok && E({ kind: 'photo', mime: 'image/jpeg', bytes: 180 * 1024 + 1 }) === 'file_too_large', 'register：照片 180KB 過、+1 不過');
  ok(reg(app, ED1, { bytes: 20 * 1024 * 1024 }).ok && E({ bytes: 20 * 1024 * 1024 + 1 }) === 'file_too_large', 'register：PDF 20MB 過、+1 不過');
  ok(reg(app, ED1, { mime: 'image/png', bytes: 8 * 1024 * 1024 }).ok && E({ mime: 'image/png', bytes: 8 * 1024 * 1024 + 1 }) === 'file_too_large' && E({ mime: 'image/jpeg', bytes: 8 * 1024 * 1024 + 1 }) === 'file_too_large', 'register：doc 的 JPEG／PNG 8MB 過、+1 不過');
  ok(sb.engFileRegister_('../x', { kind: 'doc', mime: 'application/pdf', bytes: 1, sha256: SHA }).error === 'bad_request', 'register：owner 格式錯誤被擋');
  const nm = reg(app, ED1, { name: 'a/b\\c\u0001' + 'x'.repeat(200) });
  ok(ROWS(app).find((x) => x.id === nm.id).name.length === 80 && !/[\/\\\u0001]/.test(ROWS(app).find((x) => x.id === nm.id).name), 'register：原檔名去掉路徑符號與控制字元、≤80 字');
  // commit
  const c1 = sb.engFileCommit_(r.id, { bytes: 900, sha256: 'b'.repeat(64) });
  const row1 = ROWS(app).find((x) => x.id === r.id);
  ok(c1.ok && row1.state === 'uploaded' && row1.bytes === 900 && row1.sha256 === 'b'.repeat(64), 'commit：putting → uploaded，並更新成清過 EXIF 後的大小與雜湊');
  ok(sb.engFileCommit_(r.id).ok && sb.engFileCommit_(r.id, { bytes: 1, sha256: SHA }).ok && ROWS(app).find((x) => x.id === r.id).bytes === 900, 'commit：重送無害（已 uploaded 不再改）');
  const r2 = reg(app, ED1);
  ok(sb.engFileCommit_(r2.id, { bytes: 0, sha256: SHA }).error === 'file_invalid' && ROWS(app).find((x) => x.id === r2.id).state === 'putting', 'commit：fin 不合法 → 不改狀態');
  ok(sb.engFileCommit_('EZZZZZZZZZZZ').error === 'not_found' && sb.engFileCommit_('bad').error === 'file_invalid', 'commit：找不到／格式錯');
  // abort：只動 putting
  ok(sb.engFileAbort_(r2.id).ok && ROWS(app).find((x) => x.id === r2.id).state === 'deleted' && sb.engFileAbort_(r2.id).ok, 'abort：putting → deleted，重送 ok');
  ok(sb.engFileCommit_(r2.id).error === 'conflict', 'commit：已作廢的不能再 commit');
  ok(sb.engFileAbort_(r.id).error === 'conflict' && ROWS(app).find((x) => x.id === r.id).state === 'uploaded', 'abort：uploaded 的不能被 abort');
  const b = bound(app, ED1, 'doc', 'EV-1', 'EP-1');
  ok(sb.engFileAbort_(b).error === 'conflict' && ROWS(app).find((x) => x.id === b).state === 'bound', 'abort：bound 的永遠動不到');
}

// ============================================================
// 3. engFileCanRead_：每次（每一段）都重驗；修正單 12：除了 token 壞，一律 forbidden
// ============================================================
{
  const app = freshApp(); const sb = app.sb;
  const up1 = upl(app, ED1);
  const doc = bound(app, ED1, 'doc', 'EV-1', 'EP-1');
  const sign = bound(app, ED1, 'change_signed', 'EC-1', 'EP-1', { name: '簽回.pdf' });
  const signVoid = bound(app, ED1, 'change_signed', 'EC-2', 'EP-1');
  const quote = bound(app, ED1, 'change_quote', 'EC-1', 'EP-1');
  const diary = bound(app, ED1, 'diary', 'ED-1', 'EP-1', { kind: 'photo', mime: 'image/jpeg' });
  app.fake.changes = { 'EC-1': 'signed', 'EC-2': 'void' };
  const can = (who, id) => sb.engFileCanRead_(app.tok[who] || who, id);
  const rd = can('ed1', doc);
  ok(rd.ok && rd.path === ROWS(app).find((x) => x.id === doc).path && rd.mime === 'application/pdf' && rd.sha256 === SHA && rd.bytes === 1000, '工程部：讀得到已綁定的檔（回 path／mime／bytes／sha256）', rd);
  ok(can('ed1', diary).mime === 'image/jpeg', '工程部：照片 mime 是 image/jpeg');
  const clipMp4 = bound(app, ED1, 'repair', 'ER-1', 'EP-1', { kind: 'video', mime: 'video/mp4', name: '示範.mp4' });
  const clipMov = bound(app, ED1, 'repair', 'ER-1', 'EP-1', { kind: 'video', mime: 'video/quicktime', name: '示範.mov' });
  ok(can('ed1', clipMp4).mime === 'video/mp4' && can('ed1', clipMp4).ext === 'mp4', '影片 mp4：讀回授權的 mime 是 video/mp4', can('ed1', clipMp4));
  ok(can('ed1', clipMov).mime === 'video/quicktime' && can('ed1', clipMov).ext === 'mov', '影片 mov：讀回授權的 mime 是 video/quicktime', can('ed1', clipMov));
  ok(['jpg', 'png', 'pdf'].map((x) => sb.engFilesMimeOfExt_(x)).join() === 'image/jpeg,image/png,application/pdf', 'jpg／png／pdf 的 mime 不變');
  ok(can('ed2', doc).ok && can('ed2', sign).ok && can('ed2', quote).ok, '工程部：別的工程師綁定的檔也讀得到（所有 bound）');
  ok(can('admin', doc).ok, '管理者：讀得到 bound');
  ok(can('ed1', up1).ok && can('ed2', up1).error === 'forbidden' && can('admin', up1).error === 'forbidden', 'uploaded：只有上傳者本人讀得到（別的工程師、管理者都不行）');
  ok(can('ops', doc).error === 'forbidden' && can('ops', sign).error === 'forbidden' && can('ops', quote).error === 'forbidden' && can('ops', diary).error === 'forbidden' && can('ops', up1).error === 'forbidden', '營運部：一個檔都拿不到（forbidden）');
  ok(can('plain', doc).error === 'forbidden' && can('plain', sign).error === 'forbidden', '沒有任何工程權限的人：forbidden');
  ok(can('fin', sign).ok && can('fin', sign).mime === 'application/pdf', '財務部：拿得到綁在未作廢變更單上的簽回報價單');
  ok(can('fin', signVoid).error === 'forbidden', '財務部：變更單作廢後的簽回報價單 → forbidden');
  ok(can('fin', doc).error === 'forbidden' && can('fin', quote).error === 'forbidden' && can('fin', diary).error === 'forbidden' && can('fin', up1).error === 'forbidden', '財務部：只有 change_signed（圖面、廠商報價、日誌、未綁定的都不行）');
  ok(can('bad.token', doc).error === 'unauthorized' && sb.engFileCanRead_(undefined, doc).error === 'unauthorized' && sb.engFileCanRead_('', doc).error === 'unauthorized', 'token 壞 → unauthorized（只有這種情況）');
  // 探測：不存在的檔號、格式亂的檔號，與「存在但沒權限」回一模一樣
  const ghost = 'E0000000000AAAAAA';
  ok(eq(can('ops', doc), can('ops', ghost)) && can('ed1', ghost).error === 'forbidden' && can('fin', ghost).error === 'forbidden' && can('ed1', 'not-an-id').error === 'forbidden' && can('ed1', undefined).error === 'forbidden', '檔不存在／檔號亂打 → 一律 forbidden，與沒權限同一個回應（不讓人探測）', [can('ops', doc), can('ops', ghost)]);
  const bareDenied = can('ed2', up1);
  ok(eq(bareDenied, can('ed2', ghost)), '別人的 uploaded 與不存在的檔回應相同');
  // 專案被清測試資料（修正單 4）：由 engFileReadable_ 擋，工、財都讀不到
  app.fake.purgedProjects.add('EP-1');
  ok(can('ed1', doc).error === 'forbidden' && can('admin', doc).error === 'forbidden' && can('fin', sign).error === 'forbidden', '專案被清測試資料（purged）後：綁在它底下的檔工、財、管都讀不到');
  app.fake.purgedProjects.clear();
  ok(can('ed1', doc).ok, '（還原 purged 後又讀得到）');
  // purged 欄、狀態不對
  setCell(app, doc, 'purged', JSON.stringify('PB-1'));
  ok(can('ed1', doc).error === 'forbidden', '列的 purged 欄有值 → forbidden');
  setCell(app, doc, 'purged', JSON.stringify(''));
  setCell(app, doc, 'state', JSON.stringify('deleted'));
  ok(can('ed1', doc).error === 'forbidden', 'state 不是 uploaded／bound（deleted）→ forbidden');
  setCell(app, doc, 'state', JSON.stringify('bound'));
  // 每次都重驗：權限中途被收回
  ok(can('ed1', sign).ok, '（重驗）第一段通過');
  app.sheets.users._data.find((r) => r[0] === 'ue1')[3] = 'plain';
  ok(sb.engFileCanRead_(app.tok.ed1, sign).error === 'forbidden', '（重驗）角色被改掉後下一段立刻 forbidden（沒有快取）');
  app.sheets.users._data.find((r) => r[0] === 'ue1')[3] = 'eng-ed';
  app.sheets.users._data.find((r) => r[0] === 'ue1')[7] = 'FALSE';
  ok(sb.engFileCanRead_(app.tok.ed1, sign).error === 'unauthorized', '（重驗）帳號被停用後下一段 → unauthorized');
  app.sheets.users._data.find((r) => r[0] === 'ue1')[7] = 'TRUE';
  // A 包函式不在：不放行
  const saved = sb.engFileReadable_; sb.engFileReadable_ = undefined;
  ok(can('ed1', doc).error === 'forbidden' && can('fin', sign).error === 'forbidden', 'engFileReadable_ 不存在 → 一律不放行');
  sb.engFileReadable_ = () => { throw new Error('boom'); };
  ok(can('ed1', doc).error === 'forbidden', 'engFileReadable_ 丟例外 → 不放行');
  sb.engFileReadable_ = () => 'true';
  ok(can('ed1', doc).error === 'forbidden', 'engFileReadable_ 只認嚴格的 true');
  sb.engFileReadable_ = saved;
}

// ============================================================
// 4. engFilesCheck_／engFilesBind_：owner＝呼叫者（修正單 7）
// ============================================================
{
  const app = freshApp(); const sb = app.sb;
  const a = upl(app, ED1), b = upl(app, ED1, { kind: 'photo', mime: 'image/jpeg' }), other = upl(app, ED2);
  const ck = sb.engFilesCheck_([a, b], ED1, ['photo', 'doc']);
  ok(ck.ok && ck.items.length === 2, 'check：本人的 uploaded 檔通過');
  ok(sb.engFilesCheck_([other], ED1, []).error === 'file_invalid', 'check：別的工程師上傳的檔不能綁（原規格「工上傳都能綁」作廢）');
  ok(sb.engFilesCheck_([a, other], ED1, []).error === 'file_invalid' && sb.engFilesCheck_([other], ED2, []).ok, 'check：混到別人的整批擋；他本人可以綁自己的');
  ok(sb.engFilesCheck_([a], 'U:u001', []).error === 'file_invalid', 'check：管理者也不能綁別人的檔');
  ok(sb.engFilesCheck_([a], '', []).error === 'file_invalid' && sb.engFilesCheck_([a], undefined, []).error === 'file_invalid', 'check：沒帶上傳者 → 拒絕');
  ok(sb.engFilesCheck_([b], ED1, ['doc']).error === 'file_invalid' && sb.engFilesCheck_([a], ED1, ['photo']).error === 'file_invalid', 'check：kind 不符');
  ok(sb.engFilesCheck_([], ED1, []).error === 'file_invalid' && sb.engFilesCheck_('x', ED1, []).error === 'file_invalid' && sb.engFilesCheck_([a, a], ED1, []).error === 'file_invalid', 'check：空陣列／不是陣列／重複 → file_invalid');
  ok(sb.engFilesCheck_(['bad'], ED1, []).error === 'file_invalid' && sb.engFilesCheck_(['E0000000000AAAAAA'], ED1, []).error === 'file_invalid', 'check：格式錯／找不到 → file_invalid');
  ok(sb.engFilesCheck_(new Array(61).fill(0).map((_, i) => 'E' + String(i).padStart(12, '0')), ED1, []).error === 'file_invalid', 'check：一次最多 60 個');
  const putting = reg(app, ED1).id;
  ok(sb.engFilesCheck_([putting], ED1, []).error === 'file_invalid', 'check：putting 還沒落地的不能綁');
  app.locks.tries = 0;
  sb.engFilesCheck_([a], ED1, []);
  ok(app.locks.tries === 0, 'check：不拿鎖（Eng.gs 在自己的鎖內呼叫）');
  // bind
  const rb = sb.engFilesBind_(ck.items, 'change_signed', 'EC-9', 'EP-9', 'P:EP-9');
  const rows = ROWS(app);
  ok(rb.ok && eq(rb.ids, [a, b]) && [a, b].every((id) => { const x = rows.find((r) => r.id === id); return x.state === 'bound' && x.bound_type === 'change_signed' && x.bound_id === 'EC-9' && x.project_id === 'EP-9' && /^\d{4}-\d\d-\d\dT/.test(x.bound_at); }), 'bind：state→bound、記 bound_type／bound_id／project_id／bound_at', rows);
  ok(rows.find((r) => r.id === a).bound_at === rows.find((r) => r.id === b).bound_at, 'bind：同一次綁的檔共用同一個時間');
  app.locks.tries = 0;
  ok(sb.engFilesBind_(ck.items, 'doc', 'EV-1', 'EP-9').error === 'file_invalid' && ROWS(app).find((r) => r.id === a).bound_type === 'change_signed', 'bind：已綁定的檔不能再綁到別處（不覆蓋）');
  ok(app.locks.tries === 0, 'bind：不拿鎖');
  ok(sb.engFilesCheck_([a], ED1, []).error === 'file_invalid', '綁定後 check 不再通過（一個檔只能綁一處）');
  // 參數
  const c2 = sb.engFilesCheck_([other], ED2, []);
  ok(sb.engFilesBind_(c2.items, 'nonsense', 'x', 'p').error === 'bad_request' && sb.engFilesBind_(c2.items, 'doc', '', 'p').error === 'bad_request' && sb.engFilesBind_(c2.items, 'doc', 'x', 'p', 'zzz').error === 'bad_request' && sb.engFilesBind_([], 'doc', 'x', 'p').error === 'file_invalid', 'bind：參數檢查');
  ok(ROWS(app).find((r) => r.id === other).state === 'uploaded', 'bind：參數錯誤時什麼都沒寫');
  ok(sb.engFilesBind_(c2.items, 'doc', 'EV-2', 'EP-9', 'U:store-x').ok && ROWS(app).find((r) => r.id === other).bound_type === 'doc', 'bind：doc 綁到門市資料夾（U:）');
  // 綁定前 sweep 剛把它標成 deleting → 不能綁（防資料被清掉）
  const late = upl(app, ED1);
  const c3 = sb.engFilesCheck_([late], ED1, []);
  setCell(app, late, 'state', JSON.stringify('deleting'));
  ok(sb.engFilesBind_(c3.items, 'doc', 'EV-3', 'EP-9').error === 'file_invalid' && ROWS(app).find((r) => r.id === late).state === 'deleting', 'bind：檢查之後、寫入之前被 sweep 標 deleting → 整批不綁');
  // 整批原子：其中一個失效，另一個也不綁
  const x1 = upl(app, ED1), x2 = upl(app, ED1);
  const c4 = sb.engFilesCheck_([x1, x2], ED1, []);
  setCell(app, x2, 'state', JSON.stringify('deleting'));
  ok(!sb.engFilesBind_(c4.items, 'doc', 'EV-4', 'EP-9').ok && ROWS(app).find((r) => r.id === x1).state === 'uploaded', 'bind：有一個失效 → 整批不寫（x1 仍 uploaded）');
}

// ============================================================
// 5. 備份清單（水位用 bound_at；登記早、綁得晚的檔不會漏）
// ============================================================
{
  const app = freshApp(); const sb = app.sb;
  const early = upl(app, ED1);                                   // seq 1，之後才綁
  const b1 = bound(app, ED1, 'doc', 'EV-1', 'EP-1');             // seq 2
  const notBound = upl(app, ED1);
  let list = sb.engFileBackupList_('', []);
  ok(eq(list.map((x) => x.id), [b1]) && !list.some((x) => x.id === notBound), '備份清單：只列 bound，uploaded 不列');
  ok(Object.keys(list[0]).sort().join() === 'bound_at,bound_id,bound_type,bytes,ext,id,kind,mime,path,project_id,seq,sha256', '備份清單：欄位');
  const water = list[0].bound_at;
  const ck = sb.engFilesCheck_([early], ED1, []);
  sb.engFilesBind_(ck.items, 'diary', 'ED-1', 'EP-1');
  setCell(app, early, 'bound_at', new Date(Date.parse(water) + 5000).toISOString());   // 讓時間確定比水位晚
  list = sb.engFileBackupList_(water, []);
  ok(list.some((x) => x.id === early) && list.some((x) => x.id === b1) && list[0].id === b1, '備份清單：水位含等於（≥），seq 較小但較晚才綁的檔不會漏；依 bound_at 排序', list.map((x) => [x.id, x.bound_at]));
  list = sb.engFileBackupList_(new Date(Date.parse(water) + 1000).toISOString(), []);
  ok(eq(list.map((x) => x.id), [early]), '備份清單：水位之後只列較晚綁的');
  list = sb.engFileBackupList_(new Date(Date.parse(water) + 60000).toISOString(), [b1]);
  ok(eq(list.map((x) => x.id), [b1]), '備份清單：pendingIds 指定的檔重列（即使在水位之前）');
  ok(eq(sb.engFileBackupList_(new Date(Date.parse(water) + 60000).toISOString(), [notBound]), []), '備份清單：pending 裡不是 bound 的不列');
  const f = new freshApp(); f.sheets.eng_files = null;
  delete f.sheets.eng_files;
  const nb = f.sb.engFileBackupList_('', []);
  ok(nb && nb.ok === false && nb.error === 'not_inited' && !Array.isArray(nb), '備份清單：表還沒建 → not_inited（不是空陣列；2026-12-25 審查 NOTE 4：mini 端不會把它當成「已在用」而提早亮 eng_offsite_off）');
}

// ============================================================
// 6. 清除（sweep）：uploaded >24h、putting >1h；bound 永不清
// ============================================================
{
  const app = freshApp(); const sb = app.sb;
  const H = 3600 * 1000, ago = (ms) => new Date(Date.now() - ms).toISOString();
  const oldUp = upl(app, ED1), newUp = upl(app, ED1), oldPut = reg(app, ED1).id, newPut = reg(app, ED1).id, oldBound = bound(app, ED1, 'doc', 'EV-1', 'EP-1');
  setCell(app, oldUp, 'created_at', ago(25 * H)); setCell(app, newUp, 'created_at', ago(23 * H));
  setCell(app, oldPut, 'created_at', ago(2 * H)); setCell(app, newPut, 'created_at', ago(0.5 * H));
  setCell(app, oldBound, 'created_at', ago(900 * 24 * H));
  const list = sb.engFileSweepList_();
  ok(eq(list.map((x) => x.id).sort(), [oldUp, oldPut].sort()), 'sweepList：只列 uploaded 超過 24 小時與 putting 超過 1 小時（bound 再老也不列）', list);
  ok(list.every((x) => /^\d{4}\/\d{2}\/E[0-9A-Z]+\.pdf$/.test(x.path)), 'sweepList：回 id＋相對路徑');
  const st = (id) => ROWS(app).find((x) => x.id === id).state;
  ok(st(oldUp) === 'deleting' && st(oldPut) === 'deleting' && st(newUp) === 'uploaded' && st(newPut) === 'putting' && st(oldBound) === 'bound', 'sweepList：在鎖內標 deleting，其他不動');
  ok(sb.engFilesCheck_([oldUp], ED1, []).error === 'file_invalid', 'sweepList 之後：被標 deleting 的檔不能再被綁');
  ok(eq(sb.engFileSweepList_(), []), 'sweepList：重跑不重複列剛標 deleting 的');
  setCell(app, oldPut, 'bound_at', ago(2 * H));                    // deleting 超過 1 小時沒回報 → 重列
  ok(eq(sb.engFileSweepList_().map((x) => x.id), [oldPut]), 'sweepList：deleting 超過 1 小時沒回報會重列（刪檔重做無害）');
  const done = sb.engFileSweepDone_([oldUp, newUp, oldBound, 'bogus']);
  ok(done.ok && done.done === 1 && st(oldUp) === 'deleted' && st(newUp) === 'uploaded' && st(oldBound) === 'bound', 'sweepDone：只把 deleting 的改 deleted');
  ok(sb.engFileSweepDone_('x').done === 0, 'sweepDone：非陣列 → 0');
  // 清掉的檔不能讀
  ok(sb.engFileCanRead_(app.tok.ed1, oldUp).error === 'forbidden', '清除後的檔：讀不到');
  // 鎖逾時：寫入類函式不寫
  app.locks.busy = true;
  ok(sb.engFileRegister_(ED1, { kind: 'doc', mime: 'application/pdf', bytes: 1, sha256: SHA }).error === 'busy' && sb.engFileCommit_(newPut).error === 'busy' && sb.engFileAbort_(newPut).error === 'busy', '鎖逾時：register／commit／abort 回 busy');
  ok(eq(sb.engFileSweepList_(), []) && sb.engFileSweepDone_([oldPut]).error === 'busy', '鎖逾時：sweepList 回空、sweepDone 回 busy（不寫）');
  ok(st(newPut) === 'putting' && st(oldPut) === 'deleting', '鎖逾時：什麼都沒被改');
  app.locks.busy = false;
}

// ============================================================
// 7. 接線：jobs 專用函式不在分派表、也不能經 doPost 呼叫
// ============================================================
{
  const app = freshApp();
  ['engFileAuthorize_', 'engFileRegister_', 'engFileCommit_', 'engFileAbort_', 'engFileCanRead_', 'engFileBackupList_', 'engFileSweepList_', 'engFileSweepDone_', 'engFilesCheck_', 'engFilesBind_'].forEach((a) => {
    const r = JSON.parse(app.sb.doPost({ postData: { contents: JSON.stringify({ action: a, token: app.tok.admin, payload: { id: 'x' } }) } }).getContent());
    ok(app.sb.CODE_ALLOWED_ACTIONS.indexOf(a) === -1 && r.ok === false && typeof app.sb[a] === 'function', `不在分派表、doPost 打不到：${a}`);
  });
  ok(app.sb.ENG_FILES_H.length === 17 && app.sb.ENG_FILES_H.slice(0, 16).join() === 'id,seq,kind,mime,ext,bytes,sha256,path,state,owner,name,created_at,bound_type,bound_id,project_id,bound_at', 'ENG_FILES_H：規格 A 節十六欄＋purged（修正單 4）');
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
