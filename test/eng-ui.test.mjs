// 工程部門前端 store／檔案上傳 單元測試：store 對「真的 Eng.gs」（test/eng-world.mjs 載進 vm 的後端）說話，
// 驗每支 action 的呼叫參數、錯誤處理、conflict 保留輸入、重送同 req_id、上傳分段與重傳、試跑模式、上線準備。純 node：node test/eng-ui.test.mjs
// 全部假資料（示範竹北店、示範工程師甲…）。

import assert from 'node:assert/strict';
import { world as W, put, get, state } from './e2e/eng_backend.mjs';
import * as S from '../modules/eng-shared/store.js';
import * as F from '../modules/eng-shared/files.js';
import * as C from '../modules/eng-shared/calc.js';
import * as LAUNCH from '../modules/eng-shared/launch.js';
import HANDOVER from '../modules/eng-shared/sec-handover.js';
import { HV_LOCK_MSG } from '../modules/eng-shared/consts.js';

let passed = 0;
let failed = 0;
const failures = [];
async function t(name, fn) {
  try { await fn(); passed++; } catch (err) { failed++; failures.push({ name, err }); }
}

// ── 假的 ctx：跟平台 api.call 一樣的整理（ok:false 時 error＝代碼，其餘欄位放 data）──
let calls = [];
let dry = false;
let netDown = false;
const READS = ['engMe', 'engProjectList', 'engProjectGet', 'engTodoList', 'engTplGet', 'engDocFolders', 'engDocList', 'engAlerts', 'engHistory'];
function ctxOf(who) {
  const tok = who === 'admin' ? W.admin : W.T(who);
  return {
    user: { role: who === 'admin' ? 'admin' : 'staff' },
    api: {
      call: async (be, action, payload) => {
        calls.push({ action, payload });
        if (netDown) return { ok: false, error: '連線逾時，請檢查網路' };
        if (dry && READS.indexOf(action) < 0) return { ok: true, dryrun: true, data: { dryRun: true, action } };
        const r = W.post(action, payload, tok);
        if (r.ok === true) return { ok: true, data: r.data };
        const rest = Object.assign({}, r); delete rest.ok; delete rest.error;
        return { ok: false, error: r.error || r.message || '請求失敗', data: rest };
      }
    }
  };
}
const last = (action) => calls.filter((c) => c.action === action).pop();
const as = async (who) => { netDown = false; dry = false; S.forgetMe(); calls = []; return S.boot(ctxOf(who), true); };
const PLANS = ['2026-12-28', '2027-01-04', '2027-01-11', '2027-01-25', '2027-02-08', '2027-02-15', '2027-02-22', '2027-02-26'];
let n = 0;
const nid = (p) => S.newId(p);

// ── 上線準備（admin）前，後端 setup 已做過；先看 boot ──
await t('boot：工程部拿到 roles、today、depts；v.edit 為真', async () => {
  const b = await as('eng1');
  assert.equal(b.ok, true);
  assert.equal(b.v.edit, true);
  assert.equal(b.v.live, false);
  assert.ok(b.v.today && /^\d{4}-\d\d-\d\d$/.test(b.v.today));
  assert.ok(S.deptList().length >= 3);
  assert.ok(S.tradeList().length > 0);
});
await t('boot：沒有任何 eng 權限 → forbidden（不畫空殼）', async () => {
  const b = await as('plain');
  assert.equal(b.ok, false);
  assert.equal(b.state, 'forbidden');
});
await t('boot：營運部 v.edit 為假、財務部也是', async () => {
  assert.equal((await as('ops')).v.edit, false);
  const f = await as('fin');
  assert.equal(f.v.edit, false);
  assert.equal(f.v.fin, true);
});
await t('boot：沒初始化時 非管理者 → not_inited；管理者會自動 engSetup 一次', async () => {
  const w2 = (await import('./eng-world.mjs')).buildWorld();
  const mk = (who) => ({ user: { role: who === 'admin' ? 'admin' : 'staff' }, api: { call: async (b, a, p) => { calls.push({ action: a }); const r = w2.post(a, p, who === 'admin' ? w2.admin : w2.T(who)); return r.ok === true ? { ok: true, data: r.data } : { ok: false, error: r.error, data: r }; } } });
  S.forgetMe(); calls = [];
  let b = await S.boot(mk('eng1'), true);
  assert.equal(b.state, 'not_inited');
  assert.equal(calls.filter((c) => c.action === 'engSetup').length, 0);
  S.forgetMe(); S.boot.triedSetup = false;
  b = await S.boot(mk('admin'), true);
  assert.equal(b.ok, true);
  assert.equal(calls.filter((c) => c.action === 'engSetup').length, 1);
  S.forgetMe();
});

// ── 空狀態 ──
await t('沒有專案：listProjects 回空陣列（畫面顯示「還沒有新店專案」）', async () => {
  await as('eng1');
  const l = await S.listProjects();
  assert.deepEqual([l.live.length, l.done.length], [0, 0]);
});

// ── 新增專案：呼叫參數 ──
let PID;
await t('createProject：帶前端編號、八站日期、預算整數、加盟主；後端回 project', async () => {
  await as('eng1');
  PID = nid('EP');
  const r = await S.createProject({ id: PID, store: '示範竹北店', brand: 'mala', kind: '加盟店', budget: '2800000', ownerName: '示範加盟主甲', ownerPhone: '0900-000-001', plans: PLANS });
  assert.equal(r.ok, true, JSON.stringify(r));
  const c = last('engProjectCreate').payload;
  assert.equal(c.id, PID);
  assert.equal(c.budget, 2800000);
  assert.equal(c.plans.length, 8);
  assert.equal(c.owner.name, '示範加盟主甲');
  assert.equal(c.use_tpl, true);
  assert.equal(r.project.store, '示範竹北店');
  assert.equal(r.project.can.edit, true);
});
await t('createProject 重送同一個編號＝同一筆（dup），不會變兩個專案', async () => {
  await as('eng1');
  const r = await S.createProject({ id: PID, store: '示範竹北店', brand: 'mala', kind: '加盟店', budget: '2800000', plans: PLANS });
  assert.equal(r.ok, true);
  assert.equal(r.dup, true);
  const l = await S.listProjects();
  assert.equal(l.live.length, 1);
});
await t('專案資料全部來自後端：金額、延後、狀態不在前端算（sum／late／todoSum 直接取用）', async () => {
  await as('eng1');
  const p = await S.getProject(PID);
  assert.equal(p.budget, 2800000);
  assert.equal(typeof p.sum.est, 'number');
  assert.equal(p.sum.est, 2800000);               // 沒有變更單：後端算出來等於預算
  assert.equal(p.late, 0);
  assert.equal(p.todoSum.total > 0, true);
  assert.equal(C.budgetLine(p).text, p.sum.line.text);
});

// ── 改預計日：沒寫原因被擋、寫了成功、後面跟著推 ──
await t('planStation：往後延沒寫原因 → 後端擋（need_reason 白話），帶 ver 與 req_id', async () => {
  await as('eng1');
  const p = await S.getProject(PID);
  const r = await S.planStation(PID, 3, { date: '2027-01-18', reason: '', ver: p.ver, reqId: S.newReq() });
  assert.equal(r.ok, false);
  assert.ok(r.error && r.error.length > 3);
  const pl = last('engStationPlan').payload;
  assert.equal(pl.project_id, PID); assert.equal(pl.idx, 3); assert.equal(pl.ver, p.ver); assert.ok(pl.req_id);
});
let REQ;
await t('planStation：寫了原因成功；後面的站跟著往後推；重送同 req_id 當成功', async () => {
  await as('eng1');
  const p = await S.getProject(PID);
  const before4 = p.stations.find((s) => s.idx === 4).plan;
  REQ = S.newReq();
  const r = await S.planStation(PID, 3, { date: '2027-01-18', reason: '材料延遲到貨', ver: p.ver, reqId: REQ });
  assert.equal(r.ok, true, JSON.stringify(r));
  const q = r.project;
  assert.equal(q.stations.find((s) => s.idx === 3).plan, '2027-01-18');
  assert.ok(q.stations.find((s) => s.idx === 4).plan > before4, '後面的站要跟著推');
  assert.ok(q.late > 0);
  const again = await S.planStation(PID, 3, { date: '2027-01-18', reason: '材料延遲到貨', ver: p.ver, reqId: REQ });
  assert.equal(again.ok, true, '同 req_id 重送要成功：' + JSON.stringify(again));
});
await t('conflict：用舊 ver 改 → 回最新 project，錯誤是白話；呼叫端的輸入不被動到', async () => {
  await as('eng1');
  const input = { store: '示範竹北二店', brand: 'mala', kind: '加盟店', budget: '2900000', budgetReason: '追加設備', ownerName: '示範加盟主甲', ownerPhone: '0900-000-001' };
  const keep = JSON.stringify(input);
  const r = await S.updateProject(PID, Object.assign({ ver: 1, reqId: S.newReq() }, input));
  assert.equal(r.ok, false);
  assert.equal(r.conflict, true);
  assert.equal(r.error, '剛被別人改過，已更新成最新的');
  assert.ok(r.project && r.project.id === PID && r.project.ver > 1);
  assert.equal(JSON.stringify(input), keep);
  const ok = await S.updateProject(PID, Object.assign({ ver: r.project.ver, reqId: S.newReq() }, input));
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.equal(last('engProjectSave').payload.reason, '追加設備');
});
await t('updateProject：改預算沒寫原因 → 後端擋，錯誤是後端的白話', async () => {
  await as('eng1');
  const p = await S.getProject(PID);
  const r = await S.updateProject(PID, { ver: p.ver, reqId: S.newReq(), store: p.store, brand: 'mala', kind: '加盟店', budget: '3000000' });
  assert.equal(r.ok, false);
  assert.ok(r.error && !/^[a-z_]+$/.test(r.error));
});

// ── 網路斷線 ──
await t('網路斷線：回 network:true、白話；重送用同一個 req_id 仍能成功', async () => {
  const today = (await as('eng1')).v.today;
  const p = await S.getProject(PID);
  const req = S.newReq();
  netDown = true;
  const r = await S.doneStation(PID, 1, { date: today, ver: p.ver, reqId: req });
  netDown = false;
  assert.equal(r.ok, false); assert.equal(r.network, true);
  assert.ok(/網路/.test(r.error));
  const r2 = await S.doneStation(PID, 1, { date: today, reason: '提早完成', ver: p.ver, reqId: req });
  assert.equal(r2.ok, true, JSON.stringify(r2));
  assert.equal(last('engStationDone').payload.req_id, req);
});

// ── 變更單、請款 ──
let CID;
await t('createChange：金額帶正負號整數、前端編號；重送同編號不變兩張', async () => {
  await as('eng1');
  CID = nid('EC');
  const a = await S.createChange(PID, { id: CID, title: '加一組插座', dir: 'minus', amt: '14000', vendor: '示範水電行', days: 0 });
  assert.equal(a.ok, true, JSON.stringify(a));
  assert.equal(last('engChangeCreate').payload.amount, -14000);
  const b = await S.createChange(PID, { id: CID, title: '加一組插座', dir: 'minus', amt: '14000', vendor: '示範水電行', days: 0 });
  assert.equal(b.ok, true);
  const p = await S.getProject(PID);
  assert.equal(p.changes.length, 1);
});
await t('通知廠商：還沒簽回 → 後端回 need_signed_file／not_signed 的白話', async () => {
  await as('eng1');
  const p = await S.getProject(PID);
  const c = p.changes[0];
  const r = await S.notifyVendor(c, { ver: c.ver, reqId: S.newReq() });
  assert.equal(r.ok, false);
  assert.ok(r.error.length > 4);
});
await t('登記請款：帶前端編號、日期、整數金額', async () => {
  await as('eng1');
  const v = await S.boot(ctxOf('eng1'), true);
  const r = await S.addBill(PID, { id: nid('EB'), date: v.v.today, amt: '500000', note: '第一期' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(last('engBillAdd').payload.amount, 500000);
  assert.equal(r.project.billed, 500000);
});

// ── 洩漏：營運部看得到的字不能放金額／電話 ──
await t('ops_text_leak：待辦名稱寫電話 → 後端擋，code 與 message 都在', async () => {
  await as('eng1');
  const r = await S.saveTodo(PID, { id: nid('ET'), text: '打給示範加盟主甲 0900-000-001', dept: 'ops', due: '2027-01-05', reqId: S.newReq() });
  assert.equal(r.ok, false);
  assert.ok(r.code === 'ops_text_leak' || r.code === 'fin_text_leak' || r.code === 'bad_request', r.code);
  assert.ok(r.error.length > 4);
});

// ── 營運／財務看到什麼：後端沒給的鍵前端沒有 ──
await t('營運部：拿不到加盟主、廠商、金額相關的鍵', async () => {
  await as('ops');
  const p = await S.getProject(PID);
  const raw = JSON.stringify(p);
  assert.ok(!/示範加盟主甲|0900-000-001|示範水電行/.test(raw));
  assert.equal(p.changes, undefined);
  assert.equal(p.can.edit, false);
  const l = await S.listProjects();
  assert.ok(!/budget/.test(JSON.stringify(l.live)) || l.live[0].budget === undefined);
});
await t('財務部：拿不到待辦、日誌、點交、圖面', async () => {
  await as('fin');
  const p = await S.getProject(PID);
  for (const k of ['todos', 'diary', 'handover', 'docs']) assert.equal(p[k], undefined, k);
  assert.ok(Array.isArray(p.changes));
});

// ── 上傳 ──
const fakeFile = (name, type, size) => { const u = new Uint8Array(size); for (let i = 0; i < size; i += 1) u[i] = (i * 7 + 3) & 255; return { name, type, size, arrayBuffer: async () => u.buffer }; };
let puts = [];
const tokOf = () => W.T('eng1');
const mkFetch = (hook) => async (url, init) => {
  const body = JSON.parse(init.body);
  const name = url.split('/').pop();
  puts.push(Object.assign({ name }, body, { b64: undefined }));
  if (hook) { const h = hook(name, body); if (h) return h; }
  if (name === 'eng-file-put') { const r = put(body); return r.status ? { status: 429, json: async () => ({ ok: false, error: 'rate' }) } : { status: 200, json: async () => r }; }
  return { status: 200, json: async () => get(body) };
};
const setF = (hook) => F.__set({ fetch: mkFetch(hook), token: tokOf, url: 'http://x/platform/svc/{name}', sleep: async () => {}, dry: false });
await t('上傳前擋：26MB 的 PDF → 「這個檔 26 MB，最大只能 20 MB」；不是照片也不是 PDF 也擋；PDF 不能放進照片欄', async () => {
  const a = F.precheck({ name: 'big.pdf', type: 'application/pdf', size: 26 * 1048576 }, 'doc', null);
  assert.equal(a.ok, false);
  assert.ok(a.error.includes('26 MB') && a.error.includes('最大只能 20 MB'), a.error);
  assert.equal(F.precheck({ name: 'a.exe', type: 'application/x-msdownload', size: 10 }, 'doc', null).ok, false);
  assert.equal(F.precheck({ name: 'a.pdf', type: 'application/pdf', size: 10 }, 'photo', null).ok, false);
  assert.equal(F.precheck({ name: 'a.pdf', type: 'application/pdf', size: 10 }, 'doc', null).ok, true);
});
let BIG;
await t('分段上傳：PDF 450KB → begin、part 從 n=0、end；回檔號；之後讀回內容一致', async () => {
  puts = []; setF();
  const prog = [];
  const f = fakeFile('平面圖.pdf', 'application/pdf', 450000);
  const r = await F.uploadFile(f, { kind: 'doc', onProgress: (p) => prog.push(p.sent) });
  assert.equal(r.ok, true, JSON.stringify(r));
  BIG = r.id;
  const ops = puts.map((x) => x.op + (x.n !== undefined ? x.n : ''));
  assert.deepEqual(ops, ['begin', 'part0', 'part1', 'part2', 'end']);
  assert.ok(prog.length >= 3 && prog[prog.length - 1] === 3);
  assert.equal(puts[0].size, 450000);
  assert.match(puts[0].sha256, /^[0-9a-f]{64}$/);
});
await t('429 退避：第一段被限流 → 睡一下重送「那一段」，總共成功', async () => {
  puts = []; setF(); state.rate = 1;
  const slept = [];
  F.__set({ sleep: async (ms) => { slept.push(ms); } });
  const r = await F.uploadFile(fakeFile('b.pdf', 'application/pdf', 400000), { kind: 'doc' });
  state.rate = 0;
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(slept.length >= 1, true);
  const p0 = puts.filter((x) => x.op === 'part' && x.n === 0).length;
  assert.equal(p0, 2, '第 0 段被擋後重送一次');
});
await t('parts_missing：伺服器漏收一段 → 只補缺的那一段再 end', async () => {
  puts = [];
  let dropped = false;
  setF((name, body) => { if (body.op === 'part' && body.n === 1 && !dropped) { dropped = true; return { status: 200, json: async () => ({ ok: true, data: { n: 1 } }) }; } return null; });
  const r = await F.uploadFile(fakeFile('c.pdf', 'application/pdf', 400000), { kind: 'doc' });
  assert.equal(r.ok, true, JSON.stringify(r));
  const ops = puts.map((x) => x.op + (x.n !== undefined ? x.n : ''));
  assert.deepEqual(ops, ['begin', 'part0', 'part1', 'part2', 'end', 'part1', 'end']);
});
await t('失敗只重傳那一個檔：中途斷線 → 回 session；再傳只送沒送到的段', async () => {
  puts = [];
  let cut = true;
  setF((name, body) => { if (cut && body.op === 'part' && body.n === 2) throw new Error('offline'); return null; });
  const file = fakeFile('d.pdf', 'application/pdf', 500000);
  const r1 = await F.uploadFile(file, { kind: 'doc' });
  assert.equal(r1.ok, false);
  assert.ok(r1.session && /網路/.test(r1.error), r1.error);
  const sentOps = puts.filter((x) => x.op === 'part').map((x) => x.n);
  cut = false; puts = [];
  const r2 = await F.uploadFile(file, { kind: 'doc', session: r1.session });
  assert.equal(r2.ok, true, JSON.stringify(r2));
  const again = puts.filter((x) => x.op === 'part').map((x) => x.n);
  assert.ok(!again.includes(0) && !again.includes(1), '已送到的段不重送：' + again + ' / 之前 ' + sentOps);
  assert.ok(puts.every((x) => x.op !== 'begin'), '不重新 begin');
});
await t('讀回：分段組成 Blob，內容與長度一致；沒權限的人（營運部）讀不到', async () => {
  setF();
  const r = await F.readFile(BIG);
  assert.equal(r.ok, true);
  assert.equal(r.blob.size, 450000);
  F.__set({ token: () => W.T('ops') });
  const o = await F.readFile('E' + 'X'.repeat(11));
  assert.equal(o.ok, false);
  assert.ok(/權限|不在/.test(o.error));
});
await t('試跑模式：上傳不送出、回假檔號；store 寫入由平台攔下（回 dryrun，不重畫）', async () => {
  puts = []; F.__set({ dry: true });
  const r = await F.uploadFile(fakeFile('e.pdf', 'application/pdf', 1000), { kind: 'doc' });
  assert.equal(r.ok, true); assert.ok(/^E-DRYRUN/.test(r.id)); assert.equal(puts.length, 0);
  F.__set({ dry: false });
  await as('eng1'); dry = true;
  const w = await S.addBill(PID, { id: nid('EB'), date: '2026-12-24', amt: '100', note: '' });
  dry = false;
  assert.equal(w.ok, false); assert.equal(w.dryrun, true);
  const p = await S.getProject(PID);
  assert.equal(p.bills.length, 1, '試跑沒有真的寫入');
});

// ── 日誌帶照片、點交（需要真的上傳過的檔）──
await t('日誌帶照片：上傳 JPEG（一段 one）→ saveDiary 帶檔號', async () => {
  await as('eng1'); setF(); puts = [];
  F.__set({ compress: async () => ({ arrayBuffer: async () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]).buffer, size: 9 }) });
  // 沒有瀏覽器可以壓圖：直接用一個小 JPEG 位元組當「已壓好」；precheck 走 image 路徑
  const jpg = { name: 'a.jpg', type: 'image/jpeg', size: 9, arrayBuffer: async () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]).buffer };
  const up = await F.uploadFile(jpg, { kind: 'photo' });
  assert.equal(up.ok, true, JSON.stringify(up));
  assert.equal(puts[0].op, 'one');
  const v = (await S.boot(ctxOf('eng1'), true)).v;
  const p0 = await S.getProject(PID);
  const r = await S.saveDiary(PID, { id: nid('ED'), date: v.today, trades: [S.tradeList()[0]], text: '天花板骨架完成七成', issue: '', photos: [up.id], reqId: S.newReq() });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(last('engDiarySave').payload.photos, [up.id]);
  assert.equal(r.project.diary.length, 1);
  assert.ok(p0.diary.length === 0);
});

// ── 檢核表範本 ──
await t('範本：加一項→改→匯入（後端先檢查、接在後面）→刪；整份取代帶 expected_ver，過期回 conflict 並帶最新', async () => {
  await as('eng1');
  const t0 = await S.getTemplate();
  const n0 = t0.items.length;
  const a = await S.tplUpsert(t0, '', S.tplItem({ text: '招牌安裝', dept: '工程部', st: '點交', dir: '前', days: '7' }, ''));
  assert.equal(a.ok, true, JSON.stringify(a));
  assert.equal(last('engTplSave').payload.expected_ver, t0.ver);
  const stale = await S.tplUpsert(t0, '', S.tplItem({ text: '另一項', dept: '工程部', st: '點交', dir: '後', days: '1' }, ''));
  assert.equal(stale.ok, false); assert.equal(stale.conflict, true);
  assert.ok(stale.template && stale.template.items.length === n0 + 1, '衝突時帶回最新範本');
  const t1 = await S.getTemplate();
  const imp = await S.tplImport(t1, '發票機申請,財務部,試營運,前,30');
  assert.equal(imp.ok, true, JSON.stringify(imp));
  assert.equal(imp.n, 1);
  assert.equal(last('engTplImport').payload.mode, 'preview');
  const bad = await S.tplImport(await S.getTemplate(), '亂寫一行');
  assert.equal(bad.ok, false);
  assert.ok(bad.error.length > 3);
  const t2 = await S.getTemplate();
  assert.equal(t2.items.length, n0 + 2);
  const del = await S.tplRemove(t2, t2.items[t2.items.length - 1].id);
  assert.equal(del.ok, true, JSON.stringify(del));
  assert.equal((await S.getTemplate()).items.length, n0 + 1);
});

// ── 上線準備（admin）──
await t('上線準備：確認字樣不對 → 後端擋；清除→復原→再清除；還有測試資料不能開始；清乾淨後開始；開始後不能再清', async () => {
  await as('admin');
  assert.equal((await S.boot(ctxOf('admin'), true)).v.isAdmin, true);
  const bad = await S.purgeTest('隨便');
  assert.equal(bad.ok, false);
  const left = await S.goLive('開始正式使用');
  assert.equal(left.ok, false);
  assert.equal(left.code, 'test_rows_left');
  assert.ok(/還有 \d+ 筆測試資料/.test(left.error), left.error);
  const a = await S.purgeTest('清除測試資料');
  assert.equal(a.ok, true, JSON.stringify(a));
  assert.ok(a.data.batch && a.data.purged);
  assert.equal(Object.keys(a.data.purged).length > 0, true);
  const u = await S.undoPurge(a.data.batch);
  assert.equal(u.ok, true, JSON.stringify(u));
  const l1 = await S.listProjects();
  assert.equal(l1.live.length, 1, '復原後專案回來');
  const b = await S.purgeTest('清除測試資料');
  assert.equal(b.ok, true);
  assert.equal((await S.listProjects()).live.length, 0);
  const g = await S.goLive('開始正式使用');
  assert.equal(g.ok, true, JSON.stringify(g));
  const bt = await S.boot(ctxOf('admin'), true);
  assert.equal(bt.v.live, true);
  assert.equal(bt.v.liveAt, bt.v.today, '開始正式使用的日期＝今天');
  const md = Number(bt.v.today.slice(5, 7)) + '/' + Number(bt.v.today.slice(8, 10));
  assert.ok(LAUNCH.panel(bt.v, {}).includes('已於 ' + md + ' 開始正式使用'), '上線準備區顯示「已於 M/D 開始正式使用」');
  assert.ok(LAUNCH.panel(Object.assign({}, bt.v, { liveAt: '' }), {}).includes('已正式使用中'), '舊資料沒有日期：維持「已正式使用中」');
  const c = await S.purgeTest('清除測試資料');
  assert.equal(c.ok, false);
  assert.equal(c.code, 'already_live');
});

// ── 2026-12-25 補強：負責工程師名單、防漏指出哪一格、點交完成後的畫面、正式使用日期 ──
await t('負責工程師：工程部有 staff 名單（點選用），營運部、財務部沒有；建專案帶 pm_emp、改專案可清空', async () => {
  await as('eng1');
  const names = S.staffList().map((x) => x.name).sort();
  assert.deepEqual(names, ['示範工程己', '示範工程師乙', '示範工程師甲']);
  assert.ok(S.staffList().every((x) => typeof x.emp === 'string' && x.emp));
  await as('ops'); assert.deepEqual(S.staffList(), []);
  await as('fin'); assert.deepEqual(S.staffList(), []);
  await as('eng1');
  const pm = S.staffList().find((x) => x.name === '示範工程師乙');
  const id = nid('EP');
  const r = await S.createProject({ id, store: '示範新竹店', brand: 'mala', kind: '直營店', pm: pm.emp, budget: '1000', plans: PLANS });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(last('engProjectCreate').payload.pm_emp, pm.emp);
  assert.equal(r.project.pm, '示範工程師乙');
  assert.equal(r.project.pmEmp, pm.emp);
  const none = await S.createProject({ id: nid('EP'), store: '示範苗栗店', brand: 'mala', kind: '直營店', pm: '', budget: '1000', plans: PLANS });
  assert.equal(none.ok, true);
  assert.equal('pm_emp' in last('engProjectCreate').payload, false, '先不選＝不送 pm_emp');
  const up = await S.updateProject(id, { ver: r.project.ver, reqId: S.newReq(), store: '示範新竹店', brand: 'mala', kind: '直營店', pm: '', budget: '1000' });
  assert.equal(up.ok, true, JSON.stringify(up));
  assert.equal(last('engProjectSave').payload.pm_emp, '');
  assert.equal(up.project.pm, '');
  assert.equal(up.project.pmEmp, '');
});
await t('防漏：錯誤帶 field（哪一格）與白話 message；前端 store 原樣給表單', async () => {
  await as('eng1');
  const mp = await S.createProject({ id: nid('EP'), store: '示範竹南店', brand: 'mala', kind: '加盟店', budget: '1000', plans: PLANS });
  assert.equal(mp.ok, true, JSON.stringify(mp));
  const PID = mp.id;
  const r = await S.saveTodo(PID, { id: nid('ET'), text: '打給 0900-000-001', dept: 'ops', due: '2027-01-05', reqId: S.newReq() });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'ops_text_leak');
  assert.equal(r.field, 'todo.text');
  assert.ok(/待辦名稱/.test(r.error) && !/0900/.test(r.error), r.error);
  const p = await S.getProject(PID);
  const u = await S.updateProject(PID, { ver: p.ver, reqId: S.newReq(), store: '示範竹北店 NT$38,000', brand: 'mala', kind: '加盟店', budget: '1000' });
  assert.equal(u.ok, false);
  assert.equal(u.field, 'store_name');
});
await t('點交畫面：第 5 站已完成 → 不顯示「有問題」，改一行說明；沒完成才有「有問題」', async () => {
  const items = [{ id: 'EH-1', area: '吧台', name: '檯面', ok: false, bad: false, ver: 1 }];
  const mk = (done) => ({ id: 'EP-1', ver: 1, handover: { state: 'doing', date: '2027-01-12', items, defects: [] }, c: { stations: { list: [0, 1, 2, 3, 4].map((i) => ({ idx: i + 1, done: i === 4 ? done : '2026-12-01' })) } } });
  const v = { edit: true };
  const open = HANDOVER.page(mk(''), v, {});
  assert.ok(open.includes('ho-bad') && !open.includes(HV_LOCK_MSG));
  const shut = HANDOVER.page(mk('2026-12-24'), v, {});
  assert.ok(!shut.includes('ho-bad') && shut.includes(HV_LOCK_MSG) && shut.includes('ho-ok'), '只剩拍照確認');
  const done = HANDOVER.page(Object.assign(mk('2026-12-24'), { handover: { state: 'done', date: '2027-01-12', items, defects: [] } }), v, {});
  assert.ok(done.includes(HV_LOCK_MSG));
});

// ── 第三輪修正（2026-12-25 最終驗收）：日誌照片選填、開單報價單與說明、等簽回說明、點交清單、清單頁、日誌訊息、最後一站擋 ──
const FORMS_MOD = await import('../modules/eng-shared/forms.js');
const CHANGES = (await import('../modules/eng-shared/sec-changes.js')).default;
const DIARY = (await import('../modules/eng-shared/sec-diary.js')).default;
const DOCS = (await import('../modules/eng-shared/sec-docs.js')).default;
const PROGRESS = (await import('../modules/eng-shared/sec-progress.js')).default;
const SHELL = await import('../modules/eng-shared/shell.js');
const count = (s, re) => (s.match(re) || []).length;

await t('日誌：照片選填（0 張照片可以存）；工種還是必填；超過 12 張擋；標題寫明可不拍', async () => {
  const d = FORMS_MOD.FORMS['diary-new'];
  assert.equal(d.missing({ trades: ['水電'], issue: 'no' }, null, { ok: 0 }), '', '0 張照片可以存');
  assert.equal(d.missing({ trades: ['水電'], issue: 'no' }, null, { ok: 2 }), '');
  assert.match(d.missing({ trades: [], issue: 'no' }, null, { ok: 3 }), /工種/, '工種仍必填');
  assert.match(d.missing({ trades: ['水電'], issue: 'no' }, null, { ok: 13 }), /最多 12 張/);
  assert.match(d.missing({ trades: ['水電'], issue: 'yes', issueText: '' }, null, { ok: 0 }), /狀況/, '選有狀況仍要寫是什麼');
  await as('eng1');
  assert.match(d.html({ v: { today: '2026-12-24' } }, { store: '示範竹北店' }), /現場照片[^<]*<span class="eng-muted">可不拍/);
});
await t('日誌：0 張照片送後端 → 後端接受（photos 空陣列）', async () => {
  await as('eng1');
  const v = (await S.boot(ctxOf('eng1'), true)).v;
  const p = await S.createProject({ id: nid('EP'), store: '示範無照片店', brand: 'mala', kind: '加盟店', budget: 1000000, plans: PLANS });
  assert.equal(p.ok, true, JSON.stringify(p));
  const r = await S.saveDiary(p.id, { id: nid('ED'), date: v.today, trades: ['水電'], text: '', issue: '', photos: [], reqId: S.newReq() });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.project.diary.length, 1);
  assert.equal(r.project.diary[0].photos.length, 0);
});
await t('開變更單：有「廠商報價單」上傳（選填）與「存檔後會是等加盟主簽回…」說明；金額欄是數字鍵盤；改單沒有報價單', async () => {
  const f = FORMS_MOD.FORMS;
  const h = f['chg-new'].html();
  assert.ok(h.includes('data-name="quote"') && h.includes('廠商報價單') && /可不傳/.test(h), '有報價單上傳框');
  assert.ok(h.includes('存檔後會是「等加盟主簽回」。上傳簽回的報價單之後，才能通知廠商，金額也才會算進預估總額。'), '有說明');
  assert.match(h, /name="amt"[^>]*inputmode="numeric"|inputmode="numeric"[^>]*name="amt"/, '金額欄 inputmode numeric');
  assert.ok(h.includes('data-v="minus"'), '減項用「減錢」切換，不用打負號');
  assert.equal(f['chg-new'].missing({ title: 'a', amt: '100', vendor: 'b' }, null, { ok: 0 }), '', '報價單不傳也能存');
  assert.ok(!f['chg-edit'].html().includes('data-name="quote"') && !f['chg-edit'].html().includes('存檔後會是'), '改單沒有報價單與開單說明');
});
await t('變更單表單沒有廠商名單可挑時（d 沒帶、或空名單）：HTML 與改「從廠商名單挑」之前一字不差（挑選區只在報修已正式使用、有使用中廠商時才出現；詳見 eng-change-vendor-pick.test.mjs）', async () => {
  const before = JSON.parse((await import('node:fs')).readFileSync(new URL('./fixtures/eng-chgform-before.json', import.meta.url), 'utf8'));
  const norm = (h) => String(h).replace(/(eng-f-[A-Za-z]+)-\d+/g, '$1-N');
  const f = FORMS_MOD.FORMS;
  assert.equal(norm(f['chg-new'].html()), norm(before.new));
  assert.equal(norm(f['chg-edit'].html()), norm(before.edit));
  assert.equal(norm(f['chg-new'].html({}, {})), norm(before.new));
  assert.ok(!f['chg-new'].html().includes('從廠商名單挑') && !f['chg-edit'].html().includes('從廠商名單挑'));
});
await t('開變更單：帶報價單 → quote_files 送後端、後端綁定；專案回 quoteFiles 一張；沒帶＝payload 沒有 quote_files', async () => {
  await as('eng1'); setF(); puts = [];
  const QP = await S.createProject({ id: nid('EP'), store: '示範報價單店', brand: 'mala', kind: '加盟店', budget: 1000000, plans: PLANS });
  assert.equal(QP.ok, true, JSON.stringify(QP));
  F.__set({ compress: async () => ({ arrayBuffer: async () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]).buffer, size: 9 }) });
  const jpg = { name: 'q.jpg', type: 'image/jpeg', size: 9, arrayBuffer: async () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]).buffer };
  const up = await F.uploadFile(jpg, { kind: 'doc' });
  assert.equal(up.ok, true, JSON.stringify(up));
  const r = await S.createChange(QP.id, { id: nid('EC'), title: '加報價單的單', dir: 'plus', amt: '5000', vendor: '示範水電行', days: 1, quoteFiles: [up.id] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(last('engChangeCreate').payload.quote_files, [up.id]);
  const c = r.project.changes.find((x) => x.title === '加報價單的單');
  assert.equal(c.quoteFiles.length, 1);
  const r2 = await S.createChange(QP.id, { id: nid('EC'), title: '沒報價單的單', dir: 'plus', amt: '5000', vendor: '示範水電行', days: 0, quoteFiles: [] });
  assert.equal(r2.ok, true);
  assert.ok(!('quote_files' in last('engChangeCreate').payload));
});
await t('等簽回的變更單卡片固定有「簽回後才能通知廠商」；已簽回、完工的卡片沒有；工程部與財務部都看得到', async () => {
  const mk = (state) => ({ id: 'EP-1', budget: 100, billed: 0, sum: { delta: 0, est: 100, countedN: 0, waitN: 1, waitAmt: 100, line: { text: '', kind: '' } }, bills: [], changes: [{ id: 'EC-1', no: '01', title: '加插座', amt: 100, days: 0, vendor: '示範水電行', state, opened: '2026-12-20', waitDays: 4, signedFiles: [], ver: 1 }] });
  for (const v of [{ edit: true }, { edit: false }]) {
    assert.ok(CHANGES.page(mk('wait'), v).includes('簽回後才能通知廠商'), JSON.stringify(v));
    assert.ok(!CHANGES.page(mk('signed'), v).includes('簽回後才能通知廠商'));
    assert.ok(!CHANGES.page(mk('work'), v).includes('簽回後才能通知廠商'));
  }
  assert.ok(CHANGES.page(mk('wait'), { edit: true }).includes('「簽回」＝加盟主簽好報價單'), '第一次出現「簽回」的畫面有白話小字');
});
await t('點交還沒開始：工程部有「先看點交清單」，其他身分沒有；點進去列出後端給的預設項目', async () => {
  await as('eng1');
  const p = { id: 'EP-1', handover: { state: 'todo', date: '2027-03-20', items: [], defects: [] }, c: { stations: { list: [] } } };
  const e = HANDOVER.page(p, { edit: true }, {});
  assert.ok(e.includes('先看點交清單') && e.includes('data-act="ho-list"') && e.includes('開始點交'), '工程部有兩顆');
  const o = HANDOVER.page(p, { edit: false }, {});
  assert.ok(!o.includes('先看點交清單') && !o.includes('ho-list') && !o.includes('開始點交'), '非工程部沒有');
  assert.equal(S.hvList().length, 12);
  const sub = HANDOVER.sub(p, { edit: true }, { hvlist: '1' });
  assert.ok(sub && sub.crumb.title === '點交清單' && sub.html.includes('招牌與外牆') && sub.html.includes('12 項'), '列出預設項目');
  assert.equal(HANDOVER.sub(p, { edit: true }, {}), null, '沒帶 hvlist 就不是下一層');
  assert.equal(HANDOVER.sub(p, { edit: false }, { hvlist: '1' }), null, '非工程部直接打網址也看不到');
  assert.equal(HANDOVER.sub(Object.assign({}, p, { handover: { state: 'doing', items: [], defects: [] } }), { edit: true }, { hvlist: '1' }), null, '已開始點交就不是這一頁');
  await as('ops');
  assert.equal(S.hvList().length, 0, '營運部的 engMe 沒有 hvList');
  await as('fin');
  assert.equal(S.hvList().length, 0, '財務部的 engMe 沒有 hvList');
  await as('eng1');
});
await t('點交缺失區上面有「複查」白話小字（第一次出現「複查通過／還沒修好／等複查」的畫面）', async () => {
  const items = [{ id: 'EH-1', area: '吧台', name: '檯面', ok: false, bad: true, ver: 1 }];
  const defects = [{ id: 'EX-1', text: '右側刮痕', vendor: '', state: 'fixed', fixed: '2026-12-23', due: '', ver: 1 }];
  const p = { id: 'EP-1', ver: 1, handover: { state: 'doing', date: '2027-01-12', items, defects }, c: { stations: { list: [] } } };
  const h = HANDOVER.page(p, { edit: true }, {});
  assert.ok(h.includes('「複查」＝廠商說修好了') && h.includes('複查通過') && h.includes('還沒修好') && h.includes('等複查'));
  assert.ok(!HANDOVER.page(Object.assign({}, p, { handover: { state: 'doing', date: '2027-01-12', items, defects: [] } }), { edit: true }, {}).includes('「複查」＝'), '沒有缺失就不放');
});
await t('日誌頁：「今天還沒寫」只講一次（有底部列就不在頁內重複）；日期有星期、日期不補零', async () => {
  assert.equal(C.dw('2026-12-24'), '12/24（四）');
  assert.equal(C.dw('2027-01-03'), '1/3（日）');
  assert.equal(C.dw('2026-12-23'), '12/23（三）');
  assert.equal(C.dw('不是日期'), '不是日期');
  const e = { id: 'ED-1', date: '2026-12-23', by: '示範工程師甲', trades: ['水電'], text: '做了', issue: '', photos: [], ver: 1 };
  const p = { id: 'EP-1', live: true, diary: [e] };
  const v = { edit: true, today: '2026-12-24' };
  const page = DIARY.page(p, v), foot = DIARY.footer(p, v);
  assert.equal(count(page + foot.note, /還沒寫/g), 1, '頁內＋底部列合起來只有一處');
  assert.ok(foot.note.includes('今天 12/24（四）還沒寫日誌') && !page.includes('還沒寫'));
  assert.ok(page.includes('12/23（三）'), '每篇日期有星期');
  const vro = { edit: false, today: '2026-12-24' };
  assert.equal(DIARY.footer(p, vro), null);
  assert.ok(DIARY.page(p, vro).includes('今天 12/24（四）還沒寫'), '沒有底部列的身分，頁內仍講一次');
  const wrote = Object.assign({}, p, { diary: [Object.assign({}, e, { date: '2026-12-24' })] });
  assert.equal(DIARY.footer(wrote, v), null);
  assert.ok(DIARY.page(wrote, v).includes('今天寫過了') && count(DIARY.page(wrote, v), /還沒寫/g) === 0);
});
await t('同一天第二篇日誌：後端回 conflict → 前端改成「今天的日誌已經寫過了，已打開讓你接著改」，並把剛打的字合進那一篇', async () => {
  const dup = FORMS_MOD.FORMS['diary-new'].dupTo;
  const p = { diary: [{ id: 'ED-OLD', date: '2026-12-24', trades: ['水電'], text: '早上做的', issue: '', ver: 3 }] };
  const env = { v: { today: '2026-12-24' } };
  const h = { id: () => 'ED-NEW' };
  const r = dup(p, env, { trades: ['木作', '水電'], text: '下午補的', issue: 'yes', issueText: '管線衝突' }, { ok: 0 }, h);
  assert.equal(r.did, 'ED-OLD');
  assert.equal(r.say, '今天的日誌已經寫過了，已打開讓你接著改');
  assert.deepEqual(r.carry, { trades: ['水電', '木作'], text: '早上做的\n下午補的', issue: 'yes', issueText: '管線衝突' });
  assert.ok(dup(p, env, { trades: [], text: '', issue: 'no' }, { ok: 2 }, h).say.includes('這次拍的 2 張照片已經放在照片區，確認後按存檔才會加進去'), '有拍照時：照片會一起帶過去，要確認後按存檔');
  assert.ok(!dup(p, env, { trades: [], text: '', issue: 'no' }, { ok: 2 }, h).say.includes('沒有存進去'), '不再說照片沒存進去');
  assert.equal(dup(p, env, { trades: [], text: '', issue: 'no' }, { ok: 2 }, h).keepPhotos, true, '有拍照 → 要把上傳列帶去改字表單');
  assert.equal(r.keepPhotos, false, '沒拍照 → 不帶');
  assert.equal(dup(p, env, { trades: [], text: '' }, { ok: 0 }, { id: () => 'ED-OLD' }), null, '那一篇就是自己（編號相同）→ 不當重複');
  assert.equal(dup({ diary: [{ id: 'ED-X', date: '2026-12-23' }] }, env, {}, { ok: 0 }, h), null, '只有別天的日誌 → 不是重複');
  // 真的打後端：同一天另一個編號、沒帶 ver → conflict，且最新的專案裡有今天那一篇
  await as('eng1');
  const v = (await S.boot(ctxOf('eng1'), true)).v;
  const pr = await S.createProject({ id: nid('EP'), store: '示範兩篇店', brand: 'mala', kind: '加盟店', budget: 1000000, plans: PLANS });
  const a = await S.saveDiary(pr.id, { id: nid('ED'), date: v.today, trades: ['水電'], text: '第一篇', issue: '', photos: [], reqId: S.newReq() });
  assert.equal(a.ok, true);
  const b = await S.saveDiary(pr.id, { id: nid('ED'), date: v.today, trades: ['木作'], text: '第二篇', issue: '', photos: [], reqId: S.newReq() });
  assert.equal(b.ok, false);
  assert.equal(b.conflict, true);
  const fresh = await S.getProject(pr.id);
  assert.equal(fresh.diary.length, 1, '資料行為沒變：還是只有一篇');
  assert.equal(dup(fresh, { v }, { trades: ['木作'], text: '第二篇', issue: 'no' }, { ok: 0 }, { id: () => 'ED-NEW0' }).did, fresh.diary[0].id);
});
await t('同日第二篇日誌：這次的照片帶進改字表單，存檔後原本照片＋新照片都在；合計超過 12 張擋下（第四輪 NOTE 4）', async () => {
  await as('eng1'); setF(); puts = [];
  const jpgBytes = () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]).buffer;
  F.__set({ compress: async () => ({ arrayBuffer: async () => jpgBytes(), size: 9 }) });
  const mkJpg = (name) => ({ name, type: 'image/jpeg', size: 9, arrayBuffer: async () => jpgBytes() });
  const v = (await S.boot(ctxOf('eng1'), true)).v;
  const pr = await S.createProject({ id: nid('EP'), store: '示範日誌照片店', brand: 'mala', kind: '加盟店', budget: 1000000, plans: PLANS });
  const old1 = await F.uploadFile(mkJpg('old1.jpg'), { kind: 'photo' });
  const first = await S.saveDiary(pr.id, { id: nid('ED'), date: v.today, trades: ['水電'], text: '第一篇', issue: '', photos: [old1.id], reqId: S.newReq() });
  assert.equal(first.ok, true, JSON.stringify(first));
  const now1 = await S.getProject(pr.id);
  const e = now1.diary[0];
  assert.deepEqual(e.photos, [old1.id]);
  // 第二篇（新編號）被後端當成要改那一篇；這次已上傳的照片還沒綁
  const fresh1 = await F.uploadFile(mkJpg('fresh1.jpg'), { kind: 'photo' });
  assert.equal(fresh1.ok, true);
  const conf = await S.saveDiary(pr.id, { id: nid('ED'), date: v.today, trades: ['木作'], text: '第二篇', issue: '', photos: [fresh1.id], reqId: S.newReq() });
  assert.equal(conf.conflict, true, '後端回 conflict，不會自己把照片綁上去');
  assert.equal((await S.getProject(pr.id)).diary[0].photos.length, 1, '按存檔前，既有那一篇一張照片都沒多');
  // 改字表單：畫面有照片區；missing 把原本的張數也算進 12 張；submit 把原本的接上新的
  const D = FORMS_MOD.FORMS['diary-edit'];
  const d = { p: now1, e };
  const html = D.html({ v: { today: v.today } }, d);
  assert.ok(html.includes('data-name="photos"') && html.includes('原本的照片會留著'), '改字表單有照片區，說明原本的會留著');
  assert.equal(D.missing({ trades: ['水電'], issue: 'no' }, d, { ok: 1 }), '', '1 原本＋1 新＝2 張，可以存');
  assert.match(D.missing({ trades: ['水電'], issue: 'no' }, d, { ok: 12 }), /最多 12 張.*原本已有 1 張.*再加 11 張/, '1 原本＋12 新＝13 張 → 擋、白話講還能加幾張');
  assert.equal(D.missing({ trades: ['水電'], issue: 'no' }, d, { ok: 11 }), '', '1 原本＋11 新＝剛好 12 張');
  const r = await D.submit({ trades: ['水電', '木作'], text: '第一篇\n第二篇', issue: 'no' }, { params: { id: pr.id } }, d, { ids: [fresh1.id] }, { reqId: S.newReq() });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(last('engDiarySave').payload.photos, [old1.id, fresh1.id], '送出的是原本的＋這次的，原本的在前');
  const after = (await S.getProject(pr.id)).diary;
  assert.equal(after.length, 1);
  assert.deepEqual(after[0].photos, [old1.id, fresh1.id], '存檔後原本照片＋新照片都在');
  // 沒加新照片：原本的原樣送回（改字不會清掉照片）
  const r2 = await D.submit({ trades: ['水電'], text: '只改字', issue: 'no' }, { params: { id: pr.id } }, { p: await S.getProject(pr.id), e: after[0] }, { ids: [] }, { reqId: S.newReq() });
  assert.equal(r2.ok, true, JSON.stringify(r2));
  assert.deepEqual((await S.getProject(pr.id)).diary[0].photos, [old1.id, fresh1.id], '只改字：照片不少');
});
await t('開幕後取消前面的站：前端 store 回白話（opened_locked）；表單把前面站的取消完成入口收起', async () => {
  await as('eng1');
  // 後端真的擋（全表快照不變）由 eng.mock 驗；這裡驗 store 對 opened_locked 的白話與表單的取消入口
  assert.equal(S.normalize({ ok: false, error: 'opened_locked' }).error, '已經標開幕了，要先取消開幕才能改前面的站');
  const F2 = FORMS_MOD.FORMS['prog-edit'];
  const mk = (s8done) => ({ id: 'EP-1', ver: 1, c: { stations: { list: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => ({ idx: i, name: '站' + i, plan: '2026-12-01', done: (i <= 7 || s8done) ? '2026-12-01' : '' })) } } });
  assert.equal(F2.remove.when({ station: '3' }, mk(true)), false, '開幕已完成：第 3 站的取消完成入口收起');
  assert.equal(F2.remove.when({ station: '8' }, mk(true)), true, '開幕已完成：第 8 站（開幕）自己可以取消');
  assert.equal(F2.remove.when({ station: '3' }, mk(false)), true, '開幕沒完成：第 3 站照舊可以取消');
});

await t('清單頁：工程部有等簽回張數與每列待辦；財務部有已請款合計、沒有待辦；營運部有「只能查看」、沒有任何金額', async () => {
  const live = (o) => Object.assign({ id: 'EP-1', store: '示範竹北店', brand: '小辛辣', open: '2027-01-29', late: 0, opened: false, progress: { nextName: '設備進場', nextPlan: '2026-12-21' } }, o);
  const todoSum = { doneN: 3, total: 13, overdueN: 1, soonN: 2 };
  const st = { list: { filter: 'live' } };
  const eng = SHELL.listView({ edit: true, eng: true }, st, { live: [live({ todoSum, budget: 1, billed: 1, sum: { est: 1, over: 0, line: { text: '', kind: '' } } })], done: [], kpis: { late: [], waitN: 2, waitAmt: 38000, billedTotal: 5, overBudgetN: 0 } });
  assert.ok(eng.includes('等簽回的變更單 2 張 +38,000') && eng.includes('待辦完成 3/13') && eng.includes('逾期 1') && eng.includes('7 天內 2'), '工程部');
  assert.ok(!eng.includes('已請款合計') && !eng.includes('只能查看'));
  const fin = SHELL.listView({ edit: false, fin: true }, st, { live: [live({ budget: 100, billed: 40, sum: { est: 120, over: 20, line: { text: '超出原預算 20', kind: 'bad' } } })], done: [], kpis: { waitN: 1, waitAmt: 8000, billedTotal: 40, overBudgetN: 1 } });
  assert.ok(fin.includes('已請款合計 40') && fin.includes('等簽回的變更單 1 張 +8,000') && fin.includes('只能查看，要改請找工程部') && !fin.includes('待辦完成'), '財務部');
  const ops = SHELL.listView({ edit: false, ops: true }, st, { live: [live({ todoSum })], done: [], kpis: { late: [] } });
  assert.ok(ops.includes('只能查看') && ops.includes('待辦完成 3/13') && !ops.includes('等簽回') && !ops.includes('已請款') && !/\d,\d{3}/.test(ops.replace(/2027/g, '')), '營運部：沒有任何金額、沒有等簽回');
  assert.ok(!SHELL.listView({ edit: false, ops: true }, st, { live: [live({ todoSum: { doneN: 13, total: 13, overdueN: 0, soonN: 0 } })], done: [], kpis: {} }).includes('逾期'), '全做完寫「都完成了」');
  assert.ok(SHELL.listView({ edit: false, ops: true }, st, { live: [live({ todoSum: { doneN: 13, total: 13, overdueN: 0, soonN: 0 } })], done: [], kpis: {} }).includes('都完成了'));
  assert.ok(SHELL.listView({ edit: false, ops: true }, st, { live: [live({ todoSum: { doneN: 3, total: 13, overdueN: 0, soonN: 0 } })], done: [], kpis: {} }).includes('沒有快到期的'));
});
await t('專案內圖面頁有「這裡跟文件圖面是同一個資料夾」；進度頁有等簽回時才放「簽回」小字', async () => {
  const ds = { files: [], info: { n: 0 }, store: '示範竹北店' };
  const h = DOCS.page({ id: 'EP-1', docs: { folder: 'P:EP-1' } }, { edit: true }, {}, {}, { files: [{ id: 'EF-1', group: 'G1', name: '平面配置圖', cat: '平面圖', ver: 1, date: '2026-12-24', by: '示範工程師甲', why: '', versions: [] }], info: { n: 1, latest: null }, store: '示範竹北店' });
  assert.ok(h.includes('這裡跟「文件圖面」是同一個資料夾') && ds, '有檔案的圖面頁');
  const st = (i, o) => Object.assign({ idx: i + 1, i, name: ['簽約', '圖面定稿', '進場施工', '設備進場', '點交', '教育訓練', '試營運', '開幕'][i], orig: '2026-12-01', plan: '2026-12-01', done: '', late: 0, why: '' }, o);
  const list = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => st(i, {}));
  const mk = (waitN) => ({ id: 'EP-1', open: '2026-12-01', c: { stations: { list, next: list[0] } }, todoSum: { doneN: 0, total: 1, overdueN: 0, soonN: 0 }, todos: [], changes: [], sum: { waitN, est: 0, line: { text: '', kind: '' } }, budget: 0, billed: 0 });
  assert.ok(PROGRESS.page(mk(1), { edit: true, today: '2026-12-24' }).includes('「簽回」＝加盟主簽好報價單'));
  assert.ok(!PROGRESS.page(mk(0), { edit: true, today: '2026-12-24' }).includes('「簽回」＝'));
});
await t('最後一站：前面還有站沒完成 → 後端擋（earlier_open），前端 store 回白話；全部完成後可以', async () => {
  await as('eng1');
  const v = (await S.boot(ctxOf('eng1'), true)).v;
  const pr = await S.createProject({ id: nid('EP'), store: '示範開幕擋店', brand: 'mala', kind: '加盟店', budget: 1000000, plans: PLANS });
  let p = await S.getProject(pr.id);
  const r = await S.doneStation(p.id, 8, { date: v.today, ver: p.ver, reqId: S.newReq() });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'earlier_open');
  assert.match(r.error, /前面還有站沒完成，不能標開幕/);
  p = await S.getProject(pr.id);
  assert.equal(p.opened, false);
  assert.equal(p.c.stations.list[7].done, '', '沒有被標完成');
});

// ── 負責工程師名單：主管自己加人、移除（管理名單入口、膠囊跟著變、表單已填內容保留）──
const DRAFT = await import('../modules/eng-shared/draft.js');
await t('管理名單：新增專案與改基本資料的負責工程師欄位都有「管理名單」入口；名單空時的說明會引導去那裡', async () => {
  await as('eng1');
  const hn = FORMS_MOD.FORMS['proj-new'].html({ v: { today: '2026-12-24' } });
  const he = FORMS_MOD.FORMS['proj-edit'].html({ v: { today: '2026-12-24' } }, { pmEmp: '', pm: '' });
  for (const h of [hn, he]) {
    assert.match(h, /data-act="pm-manage"[^>]*>管理名單</, '有管理名單入口');
    assert.ok(h.includes('data-name="pm"') && h.includes('先不選'), '膠囊選人還在');
  }
  S.me().staff = [];
  const empty = FORMS_MOD.FORMS['proj-new'].html({ v: { today: '2026-12-24' } });
  assert.match(empty, /名單是空的[^<]*「管理名單」/);
  assert.ok(!empty.includes('工程部還沒有同仁'), '舊說法拿掉');
  assert.ok(empty.includes('data-act="pm-manage"'), '名單空的時候入口一樣在');
});
await t('管理名單：營運、財務拿不到管理資料（pmAdminLoad 回 null、沒有 candidates）', async () => {
  for (const who of ['ops', 'fin']) {
    await as(who);
    assert.equal(await S.pmAdminLoad(), null);
    assert.deepEqual(S.staffList(), []);
  }
});
await t('管理名單：加人後膠囊多一顆、移除後少一顆；舊專案與已填的草稿不動', async () => {
  await as('eng1');
  const info = await S.pmAdminLoad();
  assert.deepEqual(last('engMe').payload, { pmAdmin: 1 });
  assert.ok(info && info.candidates.length >= 6);
  const chipsOf = () => { const h = FORMS_MOD.FORMS['proj-new'].html({ v: { today: '2026-12-24' } }); const g = /data-name="pm"[^>]*>(.*?)<\/div>/.exec(h); return count(g ? g[1] : '', /class="eng-chip[ "]/g); };
  const base = S.staffList().length;
  assert.equal(chipsOf(), base + 1, '先不選＋每位同仁一顆');
  const other = info.candidates.find((c) => !c.inEng);
  const eng = info.candidates.find((c) => c.inEng);
  // 填到一半的專案表單（草稿）
  const key = 'proj-new:test';
  DRAFT.save(key, { values: { store: '示範填一半店', brand: 'mala', kind: '加盟店', budget: '2800000', pm: eng.emp }, uploads: {} });
  const a = await S.pmSave('add', other.emp);
  assert.equal(a.ok, true, JSON.stringify(a));
  assert.deepEqual(last('engPmSave').payload, { op: 'add', emp: other.emp });
  assert.equal(S.staffList().length, base + 1);
  assert.equal(chipsOf(), base + 2, '加人後多一顆');
  assert.ok(FORMS_MOD.FORMS['proj-new'].html({ v: { today: '2026-12-24' } }).includes(`data-v="${other.emp}"`));
  const rm = await S.pmSave('remove', eng.emp);
  assert.equal(rm.ok, true, JSON.stringify(rm));
  assert.equal(S.staffList().length, base);
  assert.equal(chipsOf(), base + 1, '移除後少一顆');
  assert.ok(!FORMS_MOD.FORMS['proj-new'].html({ v: { today: '2026-12-24' } }).includes(`data-v="${eng.emp}"`));
  const d = DRAFT.load(key);
  assert.equal(d.values.store, '示範填一半店', '填到一半的表單內容還在');
  assert.equal(d.values.budget, '2800000');
  assert.equal(d.values.pm, eng.emp);
  assert.equal(DRAFT.hasContent(d), true);
  DRAFT.clear(key);
  // 被移除的人在「加人」那一段出現、可以加回；手動加入的人從「加人」段消失、出現在目前名單
  const fresh2 = await S.pmAdminLoad();
  const staff = S.staffList();
  const cand = FORMS_MOD.pmCandidatesHtml(fresh2, staff, '');
  assert.ok(cand.includes(`data-emp="${eng.emp}"`) && cand.includes('工程部（之前被移除）'), '被移除的工程部同仁可以加回');
  assert.ok(!cand.includes(`data-emp="${other.emp}"`));
  const cur = FORMS_MOD.pmCurrentHtml(fresh2, staff);
  assert.ok(cur.includes(`data-emp="${other.emp}"`) && !cur.includes(`data-emp="${eng.emp}"`));
  assert.equal(count(cur, /data-act="pm-remove"/g), staff.length, '每人一列、每列一個移除');
  // 還原，免得影響後面的測試
  assert.equal((await S.pmSave('add', eng.emp)).ok, true);
  assert.equal((await S.pmSave('remove', other.emp)).ok, true);
  assert.ok(S.staffList().some((x) => x.emp === eng.emp) && !S.staffList().some((x) => x.emp === other.emp));
});
await t('管理名單：搜尋姓名或員工編號即時過濾；名字有特殊字元不會破版；名單空時有白話說明', async () => {
  await as('eng1');
  const info = await S.pmAdminLoad();
  const staff = S.staffList();
  const all = FORMS_MOD.pmCandidatesHtml(info, staff, '');
  const out = info.candidates.filter((c) => !staff.some((x) => x.emp === c.emp));
  assert.equal(count(all, /data-act="pm-add"/g), out.length);
  const one = out[0];
  const byName = FORMS_MOD.pmCandidatesHtml(info, staff, one.name.slice(0, 3));
  assert.ok(byName.includes(`data-emp="${one.emp}"`));
  const byEmp = FORMS_MOD.pmCandidatesHtml(info, staff, one.emp.toLowerCase());
  assert.ok(byEmp.includes(`data-emp="${one.emp}"`) && count(byEmp, /data-act="pm-add"/g) <= out.length);
  assert.match(FORMS_MOD.pmCandidatesHtml(info, staff, '查無此人zzz'), /沒有符合的同仁/);
  const evil = { candidates: [{ emp: 'T001', name: '<img src=x onerror=alert(1)>', dept: '測試部', inEng: false }], extra: [], hidden: [] };
  const h = FORMS_MOD.pmCandidatesHtml(evil, [], '');
  assert.ok(!h.includes('<img') && h.includes('&lt;img'), '人名先跳脫');
  assert.match(FORMS_MOD.pmCurrentHtml(evil, []), /名單是空的/);
  const tiny = '<div>' + all + FORMS_MOD.pmCurrentHtml(info, staff) + '</div>';
  assert.ok(!/style="[^"]*font-size:\s*(?:[0-9]|1[0-2])px/.test(tiny));
});
await t('管理名單頁：上半目前名單（每人一個移除）、下半搜尋加人；返回回到原本那張表單；不是工程部看不到', async () => {
  const b = await as('eng1');
  const out = await FORMS_MOD.page({ params: { form: 'pm-manage', from: 'proj-edit', id: 'EP-X1' }, v: b.v });
  assert.match(out.html, /目前的名單/);
  assert.match(out.html, /data-act="pm-search"/);
  assert.match(out.html, /data-act="pm-done"/);
  assert.equal(count(out.html, /data-act="pm-remove"/g), S.staffList().length);
  assert.ok(out.html.includes('&quot;form&quot;:&quot;proj-edit&quot;') && out.html.includes('EP-X1'), '返回＝回到改基本資料那一張');
  const nw = await FORMS_MOD.page({ params: { form: 'pm-manage', from: 'proj-new' }, v: b.v });
  assert.ok(nw.html.includes('&quot;form&quot;:&quot;proj-new&quot;'));
  const o = await as('ops');
  const no = await FORMS_MOD.page({ params: { form: 'pm-manage', from: 'proj-new' }, v: o.v });
  assert.match(no.html, /只有工程部可以管理名單/);
  assert.ok(!no.html.includes('data-act="pm-add"'));
});
await t('管理名單：試跑模式（?dryrun=1）按加入不會真的寫入；後端驗證擋下不在職的人', async () => {
  await as('eng1');
  const info = await S.pmAdminLoad();
  const other = info.candidates.find((c) => !c.inEng);
  const before = S.staffList().length;
  dry = true;
  const r = await S.pmSave('add', other.emp);
  assert.equal(r.ok, false);
  assert.equal(r.dryrun, true);
  assert.equal(S.staffList().length, before, '名單沒變');
  dry = false;
  const check = await S.pmAdminLoad();
  assert.ok(!check.extra.includes(other.emp), '後端也沒寫');
  const bad = await S.pmSave('add', 'ZZ9999');
  assert.equal(bad.ok, false);
  assert.equal(bad.code, 'bad_request');
  assert.equal(bad.field, 'emp');
});

// ── 管理名單：沒改任何欄位就不存草稿（名單功能審查留下的問題）──
await t('管理名單：點「管理名單」時，欄位沒改（只有預填內容）→ 不存草稿；改了字或有上傳檔案 → 才存', async () => {
  const init = { brand: 'mzt', kind: '加盟店', signDate: '2026-12-24', pm: '', store: '示範竹北店' };
  const baseline = JSON.stringify(init);
  assert.equal(FORMS_MOD.draftChanged(baseline, Object.assign({}, init), {}), false, '預填內容原封不動 → 沒改');
  assert.equal(FORMS_MOD.draftChanged(baseline, Object.assign({}, init), { photos: [] }), false, '上傳框空的 → 沒改');
  assert.equal(FORMS_MOD.draftChanged(baseline, Object.assign({}, init, { store: '示範竹北店二號' }), {}), true, '改了字 → 要存');
  assert.equal(FORMS_MOD.draftChanged(baseline, Object.assign({}, init, { pm: 'E0001' }), {}), true, '選了人 → 要存');
  assert.equal(FORMS_MOD.draftChanged(baseline, Object.assign({}, init), { photos: [{ name: 'a.jpg', state: 'ok', id: 'EX1' }] }), true, '有上傳檔案 → 要存');
  // 接線：pm-manage 那一支只在 draftChanged 為真時才呼叫 Draft.save（沒有畫面環境可跑，直接驗原始碼的接法）
  const src = (await import('node:fs')).readFileSync(new URL('../modules/eng-shared/forms.js', import.meta.url), 'utf8');
  const blk = src.slice(src.indexOf("act === 'pm-manage'"), src.indexOf("act === 'form-discard'"));
  assert.match(blk, /if \(draftChanged\(baseline, vals\(\), Up\.snapshot\(box\)\)\) Draft\.save\(/, 'pm-manage 的草稿要先過 draftChanged');
  assert.equal((blk.match(/Draft\.save\(/g) || []).length, 1, 'pm-manage 只有這一處存草稿');
  assert.match(src, /const baseline = JSON\.stringify\(vals\(\)\);/, '剛畫好時記下 baseline');
  // 草稿沒被存 → 下次開同一張單載到的還是後端最新的預填（不是舊草稿）
  const key = 'proj-edit:EP-NODRAFT';
  DRAFT.clear(key);
  if (FORMS_MOD.draftChanged(baseline, Object.assign({}, init), {})) DRAFT.save(key, { values: init, uploads: {} });
  assert.equal(DRAFT.load(key), null, '沒改 → 沒有草稿');
  assert.equal(DRAFT.hasContent(DRAFT.load(key)), false);
});

// ── 首頁提醒 ──
await t('alerts：後端 engAlerts 的 items 與 badge 原樣給首頁（badge 是數字）', async () => {
  await as('eng1');
  const a = await S.alerts();
  assert.equal(typeof a.badge, 'number');
  assert.ok(Array.isArray(a.items));
  assert.equal(last('engAlerts') !== undefined, true);
});

console.log(`eng-ui: ${passed} passed, ${failed} failed`);
failures.forEach((f) => console.log('FAIL:', f.name, '\n  ', String(f.err && f.err.stack || f.err).split('\n').slice(0, 4).join('\n   ')));
process.exit(failed ? 1 : 0);
