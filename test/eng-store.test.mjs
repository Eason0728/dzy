// 工程部門（新店工程＋文件圖面）store.js 單元測試：金額、流程、延後、權限裁切、上傳失敗。
// 純 node 執行，無第三方套件：node test/eng-store.test.mjs
// store 現階段是假資料；這些測試是「之後換成後端」的驗收標準（同樣的呼叫、同樣的結果）。

import assert from 'node:assert/strict';
import * as S from '../modules/eng-shared/store.js';

let passed = 0;
let failed = 0;
const failures = [];
async function t(name, fn) {
  S.reset();
  try { await fn(); passed++; } catch (err) { failed++; failures.push({ name, err }); }
}
const ctxOf = (...codes) => ({ can: (c) => codes.includes(c) });
const ENG = ctxOf('platform.eng-edit');
const OPS = ctxOf('platform.eng-ops');
const FIN = ctxOf('platform.eng-fin');
const as = (c) => S.setViewer(c);
const json = (x) => JSON.stringify(x);

// ── 金額 ──
await t('預估總額＝原預算＋已簽回的變更；等簽回的不計入；減項算對', async () => {
  as(ENG);
  const p = await S.getProject('P1');
  assert.equal(p.budget, 2800000);
  assert.equal(p.c.changes.delta, 86000);          // 52,000 − 14,000 + 48,000（04 號 38,000 還在等簽回，不算）
  assert.equal(p.c.changes.est, 2886000);
  assert.equal(p.c.changes.over, 86000);
  assert.equal(p.c.changes.waitSum, 38000);
});
await t('比原預算少、剛好持平的句子', async () => {
  as(ENG);
  const p4 = await S.getProject('P4');
  assert.equal(p4.c.changes.over, -30000);
  assert.equal(p4.c.changes.est, 2370000);
});
await t('簽回之後才計入預估總額', async () => {
  as(ENG);
  const up = await S.uploadFile({ name: 'q.jpg', size: 10, type: 'image/jpeg' });
  assert.ok(up.ok);
  assert.ok((await S.signChange('P1', '04', { fileIds: [up.id], date: '2026-12-24' })).ok);
  assert.equal((await S.getProject('P1')).c.changes.est, 2924000);
});

// ── 流程 ──
await t('沒有簽回檔案不能通知廠商（直接打 store 也擋）', async () => {
  as(ENG);
  const r = await S.notifyVendor('P1', '04');
  assert.equal(r.ok, false);
  assert.match(r.error, /簽回/);
  assert.equal((await S.getProject('P1')).changes.find((c) => c.no === '04').state, 'wait');
});
await t('簽回要有檔案；有檔案才能通知廠商，再來才能完工', async () => {
  as(ENG);
  assert.equal((await S.signChange('P1', '04', { fileIds: [], date: '2026-12-24' })).ok, false);
  const up = await S.uploadFile({ name: 'q.pdf', size: 10, type: 'application/pdf' });
  await S.signChange('P1', '04', { fileIds: [up.id], date: '2026-12-24' });
  assert.equal((await S.finishChange('P1', '04')).ok, false);   // 還沒通知廠商
  assert.ok((await S.notifyVendor('P1', '04')).ok);
  assert.ok((await S.finishChange('P1', '04')).ok);
});
await t('開變更單：缺欄位被擋、減項存成負數、簽回後不能改', async () => {
  as(ENG);
  assert.equal((await S.saveChange('P1', null, { title: '', amt: 1, vendor: '示範水電行' })).ok, false);
  const r = await S.saveChange('P1', null, { title: '減一個櫃', dir: 'minus', amt: 5000, vendor: '示範木作行', days: 0 });
  assert.ok(r.ok); assert.equal(r.no, '05');
  assert.equal((await S.getProject('P1')).changes[0].amt, -5000);
  assert.equal((await S.saveChange('P1', '03', { title: 'x', amt: 1, vendor: '示範水電行' })).ok, false);
});

// ── 延後 ──
await t('延後一站：沒寫原因存不進去；寫了之後後面的站與未完成待辦的期限跟著推', async () => {
  as(ENG);
  const before = await S.getProject('P1');
  const iNext = before.c.stations.next.i;                       // 設備進場，預計 12/29
  assert.equal((await S.moveStation('P1', iNext, { date: '2027-01-02', reason: '' })).ok, false);
  const r = await S.moveStation('P1', iNext, { date: '2027-01-02', reason: '材料沒到' });
  assert.ok(r.ok); assert.equal(r.moved, 4);
  const after = await S.getProject('P1');
  assert.equal(after.stations[iNext].plan, '01/02');
  assert.equal(after.stations[iNext + 1].plan, '01/21');        // 點交 1/17 + 4
  assert.equal(after.stations[7].plan, '02/10');                // 開幕 2/6 + 4
  assert.equal(after.late, 12);                                 // 原訂 1/29
  const gas = after.todos.find((x) => x.text === '瓦斯管線檢查');
  assert.equal(gas.due, '01/09');                               // 1/5 + 4
  const done = after.todos.find((x) => x.text === '水電圖送審');
  assert.equal(done.due, '11/15');                              // 做完的不動
});
await t('提早或不動不需要原因；站要照順序完成', async () => {
  as(ENG);
  assert.ok((await S.moveStation('P1', 3, { date: '2026-12-28', reason: '' })).ok);
  assert.equal((await S.finishStation('P1', 5)).ok, false);
  assert.ok((await S.finishStation('P1', 3)).ok);
});

// ── 點交 ──
await t('點交：缺失修好→複查通過才結案；項目有問題時不能完成點交', async () => {
  as(ENG);
  assert.equal((await S.finishHandover('P3')).ok, false);
  const p = await S.getProject('P3');
  const iOpen = p.handover.defects.findIndex((x) => x.state === 'open');
  assert.equal((await S.defectPass('P3', iOpen)).ok, false);    // 還沒修好不能複查
  assert.ok((await S.defectFixed('P3', iOpen)).ok);
  assert.ok((await S.defectPass('P3', iOpen)).ok);
  const after = await S.getProject('P3');
  assert.equal(after.handover.items.find((x) => x.name === '吧台檯面').ok, true);
});
await t('拍照確認沒有照片不給過', async () => {
  as(ENG);
  assert.equal((await S.confirmItem('P3', '洗碗機', { fileIds: [] })).ok, false);
});

// ── 權限裁切（正式版由後端裁；這裡檢查原型的裁法與規格一致） ──
await t('營運部：沒有任何金額、廠商、加盟主、日誌、點交、圖面', async () => {
  as(OPS);
  const all = json(await S.listProjects());
  for (const k of ['budget', 'billed', '"amt"', 'vendor', 'owner', 'phone', '0900', '示範加盟主', 'diary', 'handover', '示範水電行', '"changes"']) assert.ok(!all.includes(k), `營運部的回應不該含 ${k}`);
  assert.ok(all.includes('"todos"'));
  assert.deepEqual(await S.listDocStores(), []);
  assert.equal(await S.getDocStore('P1'), null);
  assert.equal((await S.toggleTodo('P1', 1)).ok, false);        // 不能打勾
});
await t('財務部：沒有加盟主、待辦、時間線、日誌、點交、圖面；有預算與變更單', async () => {
  as(FIN);
  const all = json(await S.listProjects());
  for (const k of ['owner', 'phone', '0900', '示範加盟主', 'todos', 'diary', 'handover', 'stations', '"pm"']) assert.ok(!all.includes(k), `財務部的回應不該含 ${k}`);
  const p = await S.getProject('P1');
  assert.equal(p.budget, 2800000); assert.equal(p.c.changes.est, 2886000);
  assert.deepEqual(await S.getTemplate(), []);
  const g = await S.listTodos('');
  assert.equal(g.overdue.length + g.soon.length + g.later.length, 0);
  assert.equal((await S.registerBill('P1', { amt: 1000 })).ok, false);
});
await t('同時有營運部與財務部＝兩者相加（R-6）', async () => {
  as(ctxOf('platform.eng-ops', 'platform.eng-fin'));
  const p = await S.getProject('P1');
  assert.ok(p.stations && p.todos && p.changes && p.budget);
  assert.equal(p.owner, undefined); assert.equal(p.diary, undefined);
});
await t('沒有任何權限：什麼都拿不到', async () => {
  as(ctxOf());
  assert.deepEqual(await S.listProjects(), []);
  assert.equal(await S.getProject('P1'), null);
});

// ── 專案、待辦、範本 ──
await t('新增專案：八站依開幕日排好、範本待辦帶進來、文件資料夾同時建好', async () => {
  as(ENG);
  assert.equal((await S.createProject({ store: '', budget: 1, brand: '小辛辣', kind: '加盟店', pm: '示範工程師甲', openDate: '2027-04-01' })).ok, false);
  const r = await S.createProject({ store: '示範新店', brand: '墨竹亭', kind: '加盟店', pm: '示範工程師乙', budget: 3000000, signDate: '2026-12-24', openDate: '2027-04-01' });
  assert.ok(r.ok);
  const p = await S.getProject(r.id);
  assert.equal(p.stations.length, 8); assert.equal(p.stations[7].plan, '04/01'); assert.equal(p.stations[0].plan, '12/24');
  assert.equal(p.todos.length, 14);
  assert.ok(p.live);
  assert.equal((await S.getDocStore(r.id)).files.length, 0);
});
await t('待辦：改期限與部門、刪除', async () => {
  as(ENG);
  assert.ok((await S.saveTodo('P1', 1, { text: '消防安檢申請', dept: '營運部', due: '2026-12-30' })).ok);
  const p = await S.getProject('P1');
  assert.equal(p.todos[1].dept, '營運部'); assert.equal(p.todos[1].due, '12/30');
  assert.ok((await S.removeTodo('P1', 1)).ok);
});
await t('範本匯入：有一行不對整批不收並講第幾行', async () => {
  as(ENG);
  const n = (await S.getTemplate()).length;
  const bad = await S.importTemplate('招牌安裝,工程部,點交,前,7\n亂寫,沒這個部門,點交,前,7');
  assert.equal(bad.ok, false); assert.match(bad.error, /第 2 行/);
  assert.equal((await S.getTemplate()).length, n);
  const good = await S.importTemplate('招牌安裝二,工程部,點交,前,7');
  assert.ok(good.ok); assert.equal((await S.getTemplate()).length, n + 1);
});

// ── 圖面與上傳 ──
await t('圖面：同名同分類再上傳＝新版、舊版保留、新版一定要寫改了什麼', async () => {
  as(ENG);
  const up = await S.uploadFile({ name: 'new.pdf', size: 10, type: 'application/pdf' });
  assert.equal((await S.uploadDoc('P1', { cat: '平面圖', name: '平面配置圖', why: '', fileIds: [up.id] })).ok, false);
  const r = await S.uploadDoc('P1', { cat: '平面圖', name: '平面配置圖', why: '加一面牆', fileIds: [up.id] });
  assert.ok(r.ok); assert.equal(r.ver, 4);
  const f = (await S.getDocStore('P1')).files.find((x) => x.name === '平面配置圖');
  assert.equal(f.versions.length, 4); assert.equal(f.versions[3].ver, 1);
});
await t('上傳失敗：檔名含 fail 第一次失敗，重傳（帶 retryOf）才成功；太大、不收的格式會講原因', async () => {
  as(ENG);
  const a = await S.uploadFile({ name: 'fail-1.jpg', size: 10, type: 'image/jpeg' });
  assert.equal(a.ok, false); assert.ok(a.retryOf);
  const b = await S.uploadFile({ name: 'fail-1.jpg', size: 10, type: 'image/jpeg', retryOf: a.retryOf });
  assert.ok(b.ok);
  assert.match((await S.uploadFile({ name: 'big.pdf', size: 99 * 1048576, type: 'application/pdf' })).error, /太大/);
  assert.match((await S.uploadFile({ name: 'x.exe', size: 1, type: 'application/x-msdownload' })).error, /只收/);
});
await t('非工程部不能改任何東西', async () => {
  as(OPS);
  assert.equal((await S.createProject({ store: 'x', budget: 1 })).ok, false);
  assert.equal((await S.saveChange('P1', null, { title: 'x', amt: 1, vendor: 'v' })).ok, false);
  assert.equal((await S.moveStation('P1', 3, { date: '2027-01-02', reason: 'x' })).ok, false);
});

console.log(`通過 ${passed}/${passed + failed}`);
if (failed) {
  failures.forEach((f) => console.error(`FAIL: ${f.name}\n  ${f.err && f.err.message}`));
  process.exit(1);
}
