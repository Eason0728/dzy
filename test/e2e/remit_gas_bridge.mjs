// e2e 用：把真的平台後端（apps-script/platform/*.gs）放進 vm 當匯款清單的假後端（全部假人假資料、記憶體裡，不碰任何真資料）。
// 一行一個 JSON：{who, action, payload} → 回 {後端原樣回覆}。who＝e2e 帳號名（remitacct＝光復會計 DZY909、remitview＝一般 platform.remit DZY921、admin）。
// 給 test/e2e/e2e_remit_recur.py 用（2026-12-08 例行款＋手動新增匯款）。
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'apps-script', 'platform');
const FILES = ['Auth.gs', 'Users.gs', 'Staff.gs', 'Regions.gs', 'Perms.gs', 'PermActions.gs', 'ApprovalRoute.gs', 'Approvals.gs', 'Code.gs'];
function makeSheet(rows) {
  const data = (rows || []).map((r) => r.slice());
  return {
    getLastRow: () => data.length,
    getLastColumn: () => data.reduce((m, r) => Math.max(m, r.length), 0),
    getRange(row, col, numRows, numCols) {
      numRows = numRows || 1; numCols = numCols || 1;
      const range = {
        getValues() { const out = []; for (let r = 0; r < numRows; r++) { const src = data[row - 1 + r] || []; const o = []; for (let c = 0; c < numCols; c++) { const v = src[col - 1 + c]; o.push(v === undefined ? '' : v); } out.push(o); } return out; },
        setValue(v) { range.setValues([[v]]); },
        setValues(vals) { for (let r = 0; r < vals.length; r++) { const ri = row - 1 + r; while (data.length <= ri) data.push([]); for (let c = 0; c < vals[r].length; c++) { const ci = col - 1 + c; while (data[ri].length <= ci) data[ri].push(''); data[ri][ci] = vals[r][c]; } } return range; },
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
const sheets = {};
const ss = { getSheetByName: (n) => sheets[n] || null, insertSheet: (n) => { sheets[n] = makeSheet([]); return sheets[n]; } };
const props = { HMAC_SECRET: 'e2e-fake-hmac' };
const cache = new Map();
const sb = {
  console: { log() {}, error: (...a) => process.stderr.write(a.join(' ') + '\n'), warn() {} },
  SpreadsheetApp: { getActive: () => ss },
  Utilities: { DigestAlgorithm: { SHA_256: 'SHA_256' }, computeDigest: (_a, v) => signed(crypto.createHash('sha256').update(bytes(v)).digest()),
    computeHmacSha256Signature: (v, k) => signed(crypto.createHmac('sha256', bytes(k)).update(bytes(v)).digest()),
    base64Encode: (d) => bytes(d).toString('base64'), base64Decode: (s) => signed(Buffer.from(String(s), 'base64')), getUuid: () => crypto.randomUUID() },
  PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] || null, setProperty: (k, v) => { props[k] = v; } }) },
  CacheService: { getScriptCache: () => ({ get: (k) => (cache.has(k) ? cache.get(k) : null), put: (k, v) => cache.set(k, v), remove: (k) => cache.delete(k) }) },
  ContentService: { MimeType: { JSON: 'JSON' }, createTextOutput: (t) => ({ setMimeType() { return this; }, getContent: () => t }) },
  LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) }
};
// 先只載 Auth 算假密碼雜湊，再建表
Object.assign(sheets, { users: makeSheet([[]]), roles: makeSheet([[]]), module_secrets: makeSheet([['backend_id', 'level', 'secret']]), login_log: makeSheet([['at', 'username', 'ip_hash', 'result']]) });
vm.createContext(sb);
FILES.forEach((f) => vm.runInContext(fs.readFileSync(path.join(DIR, f), 'utf8'), sb, { filename: f }));
const PEOPLE = [
  ['DZY901', '測試甲', 'staff', 'mala-gf', '', 'ft'], ['DZY903', '測試丙', 'staff', 'mala-hq', '', 'odir'], ['DZY902', '測試乙', 'staff', 'mala-gf', '', 'sm'],
  ['DZY909', '王會計', 'remit', 'dzy-hq', 'fin', 'hs'], ['DZY912', '測試丑', 'remit', 'dzy-hq', 'fin', 'hm'], ['DZY921', '測試戌', 'remit', 'dzy-hq', 'it', 'hs']
];
const salt = 's';
const users = [['id', 'username', 'name', 'role', 'node', 'salt', 'hash', 'active', 'created_at', 'last_login_at'], ['u001', 'BOSS', '系統管理者', 'admin', '', salt, 'x', 'TRUE', '', '']];
PEOPLE.forEach((p) => users.push(['u' + p[0].slice(3), p[0], p[1], p[2], '', salt, 'x', 'TRUE', '', '']));
sheets.users = makeSheet(users);
sheets.roles = makeSheet([['role', 'name_zh', 'perms'], ['admin', '系統管理者', '*'], ['staff', '員工', 'platform.self'], ['remit', '財務', 'platform.self,platform.remit']]);
sb.setupStaff();
PEOPLE.forEach((p) => { const row = new Array(sb.STF_COL_COUNT).fill(''); const put = (k, v) => { row[sb.STF_COL[k]] = v; }; put('emp_no', p[0]); put('user_id', 'u' + p[0].slice(3)); put('name', p[1]); put('status', 'active'); put('unit', p[3]); put('dept', p[4]); put('title', p[5]); sheets.staff._data.push(row); });
sb.setupApprovals();
const tok = { admin: sb.issueToken_({ id: 'u001', role: 'admin', node: '' }), DZY901: sb.issueToken_({ id: 'u901', role: 'staff', node: '' }), DZY902: sb.issueToken_({ id: 'u902', role: 'staff', node: '' }),
  DZY903: sb.issueToken_({ id: 'u903', role: 'staff', node: '' }), DZY909: sb.issueToken_({ id: 'u909', role: 'remit', node: '' }), DZY912: sb.issueToken_({ id: 'u912', role: 'remit', node: '' }), DZY921: sb.issueToken_({ id: 'u921', role: 'remit', node: '' }) };
const WHO = { admin: 'admin', remitacct: 'DZY909', remitview: 'DZY921', upsender: 'DZY901', upboss: 'DZY903', upfin: 'DZY912' };
const post = (emp, action, payload) => JSON.parse(sb.doPost({ postData: { contents: JSON.stringify({ action, token: tok[emp], payload: payload || {} }) } }).getContent());
// 種子：光復會計＝王會計；兩家廠商；例行款（固定、每月填）；手動一筆；單位請款一張待出帳
const m = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 7);
post('DZY912', 'apvAcctSave', { unit: 'mala-gf', emps: ['DZY909'], expected_updated_at: 0 });
const v1 = post('DZY909', 'apvVendorSave', { name: '王○○（房東）', bank_code: '004', bank_name: '臺灣銀行', branch: '新竹分行', acct_name: '王○○', acct_no: '012345678901', note: '' }).data.id;
const v2 = post('DZY909', 'apvVendorSave', { name: '範例電力公司', bank_code: '822', bank_name: '中國信託', branch: '', acct_name: '範例電力公司', acct_no: '987654321098', note: '' }).data.id;
post('DZY909', 'apvVendorSave', { name: '範例冷凍行', bank_code: '700', bank_name: '中華郵政', branch: '', acct_name: '範例冷凍行', acct_no: '00012345678901', note: '' });
post('DZY909', 'apvRecurSave', { unit: 'mala-gf', vendor_id: v1, category: 'other', amount_mode: 'fixed', amount: 85000, pay_day: 5, start_month: m, end_month: '', desc: '店面租金' });
post('DZY912', 'apvRecurSave', { unit: 'ck', vendor_id: v2, category: 'misc', amount_mode: 'monthly', pay_day: 10, start_month: m, end_month: '', desc: '電費' });
post('DZY909', 'apvRemitAdd', { unit: 'mala-gf', vendor_id: v2, category: 'misc', amount: 3500, pay_date: m + '-12', desc: '臨時清運費' });
const up = post('DZY901', 'apvSubmit', { client_id: 'e2e-' + crypto.randomUUID(), type: 'unitpay', body: { pay_date: m + '-15', category: 'food', amount: 8600, desc: '11 月貨款', vendor_name: '範例冷凍行' },
  files: [(() => { const r = sb.apvFileRegister_('DZY901', { kind: 'receipt', bytes: 1000, sha256: 'a'.repeat(64) }); sb.apvFileCommit_(r.id); return r.id; })()] });
const g = post('admin', 'apvGet', { id: up.data.id }).data.form;
post('DZY903', 'apvDecide', { id: up.data.id, rev: g.rev, step: g.step, decision: 'approve' });
const g2 = post('admin', 'apvGet', { id: up.data.id }).data.form;
post('DZY912', 'apvDecide', { id: up.data.id, rev: g2.rev, step: g2.step, decision: 'approve' });

// ④ 自動讓位（2026-12-08）：房租、水費例行款＋電費、天然氣手動款標記已匯款，假裝損益回了各種結果（取代每月固定、沿用自己填、已定稿、還沒送）
function seedPnl() {
  const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  const pm = (() => { const y = Number(m.slice(0, 4)), mo = Number(m.slice(5, 7)); return mo === 1 ? (y - 1) + '-12' : y + '-' + String(mo - 1).padStart(2, '0'); })();
  const r1 = post('DZY909', 'apvRecurSave', { unit: 'mala-gf', vendor_id: v1, category: 'rent', amount_mode: 'fixed', amount: 85000, pay_day: 1, start_month: m, end_month: '', desc: '光復店租' }).data.id;
  const r2 = post('DZY909', 'apvRecurSave', { unit: 'mala-gf', vendor_id: v2, category: 'water', amount_mode: 'fixed', amount: 1830, pay_day: 1, start_month: m, end_month: '', desc: '自來水' }).data.id;
  const pw = post('DZY909', 'apvRemitAdd', { unit: 'mala-gf', vendor_id: v2, category: 'power', amount: 6420, pay_date: m + '-01', desc: '本月電費' }).data.id;
  const old = post('DZY909', 'apvRemitAdd', { unit: 'mala-gf', vendor_id: v2, category: 'power', amount: 3100, pay_date: pm + '-20', desc: '上月電費' }).data.id;
  const ng = post('DZY909', 'apvRemitAdd', { unit: 'mala-gf', vendor_id: v2, category: 'ngas', amount: 2345, pay_date: m + '-01', desc: '天然氣' }).data.id;
  [r1 + '@' + m, r2 + '@' + m].forEach((id) => post('DZY909', 'apvRemitMark', { id, rev: 0, paid_date: today }));
  [pw, old, ng].forEach((id) => post('DZY909', 'apvRemitMark', { id, rev: 1, paid_date: today }));
  const ext = sb.apvReadExtra_();
  const idOf = (rid) => ext.find((x) => x.o.recur_id === rid && x.o.month === m).o.id;
  const now = sb.apvNow_();
  sb.apvPnlMark_(idOf(r1), { ok: true, month: m, row_id: 'e2e-1', replaced: [{ source: '固定', amount: 85000 }] }, now);
  sb.apvPnlMark_(idOf(r2), { ok: true, month: m, row_id: '', skipped: 'HUMAN', human_amount: 1900 }, now);
  sb.apvPnlMark_(pw, { ok: true, month: m, row_id: 'e2e-2' }, now);
  sb.apvPnlMark_(old, { code: 'MONTH_FINALIZED' }, now);
  return { ok: true, month: m, prev: pm };
}

const rl = readline.createInterface({ input: process.stdin });
process.stdout.write(JSON.stringify({ ready: true }) + '\n');
rl.on('line', (line) => {
  let out;
  try {
    const q = JSON.parse(line);
    // upload：照片路由在正式環境不走 Apps Script，這裡直接登記一個假檔給送單用
    out = q.bridge === 'upload' ? (() => { const r = sb.apvFileRegister_(WHO[q.who], { kind: 'receipt', bytes: 1000, sha256: crypto.randomBytes(32).toString('hex') }); sb.apvFileCommit_(r.id); return { ok: true, data: { id: r.id, bytes: 1 } }; })() :
      q.bridge === 'seedPnl' ? seedPnl() : WHO[q.who] ? post(WHO[q.who], q.action, q.payload) : { ok: false, error: 'unauthorized' };
  } catch (e) { out = { ok: false, error: 'bridge: ' + e.message }; }
  process.stdout.write(JSON.stringify(out) + '\n');
});
