// 工程部門前端「不計算、照後端數字顯示」單元測試（2026-12-25 改寫；原本測前端算金額的項目已拿掉）。
// 純 node、不連後端：node test/eng-store.test.mjs。對真後端的測試在 eng-ui.test.mjs。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as C from '../modules/eng-shared/calc.js';
import * as S from '../modules/eng-shared/store.js';
import { defaultPlans } from '../modules/eng-shared/sched.js';

let passed = 0;
let failed = 0;
const failures = [];
const t = (name, fn) => { try { fn(); passed++; } catch (err) { failed++; failures.push({ name, err }); } };
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = (f) => fs.readFileSync(path.join(HERE, '..', 'modules', 'eng-shared', f), 'utf8');

t('日期不補零：2026-12-09 → 12/9', () => { assert.equal(C.d('2026-12-09'), '12/9'); assert.equal(C.d(''), ''); });
t('預算那句直接用後端的 sum.line，不自己算', () => {
  const p = { budget: 100, sum: { est: 999999, line: { text: '後端說的句子', kind: 'bad' } } };
  assert.deepEqual(C.budgetLine(p), { text: '後端說的句子', kind: 'bad' });
  assert.deepEqual(C.budgetLine({ budget: 100 }), { text: '', kind: '' });
});
t('開幕現況照後端的 lateLine；前端不比日期', () => {
  const o = C.openLine({ open: '2027-02-26', opened: false, late: 99, lateLine: { text: '後端的晚幾天', kind: 'bad' } });
  assert.equal(o.tail, '後端的晚幾天'); assert.equal(o.bad, true);
  assert.equal(C.openLine({ open: '2027-02-26', opened: true }).main, '2/26 已開幕');
});
t('待辦分段只看後端給的 left，數量不另算', () => {
  const g = C.groupTodos([{ id: 'a', left: -3 }, { id: 'b', left: 2 }, { id: 'c', left: 30 }, { id: 'd', left: null }, { id: 'e', done: '2026-12-01', left: 0 }]);
  assert.deepEqual(g.overdue.map((x) => x.id), ['a']);
  assert.deepEqual(g.soon.map((x) => x.id), ['b']);
  assert.deepEqual(g.later.map((x) => x.id), ['c', 'd']);
  assert.deepEqual(g.doneList.map((x) => x.id), ['e']);
});
t('待辦右邊那句：逾期／今天／還有幾天都讀 left', () => {
  assert.equal(C.todoDue({ left: -4 }).text, '逾期 4 天');
  assert.equal(C.todoDue({ left: 0 }).text, '今天到期');
  assert.equal(C.todoDue({ left: 5 }).text, '還有 5 天');
  assert.equal(C.todoDue({ done: '2026-12-12' }).text, '12/12 做完');
});
t('變更單一句話：waitDays 是後端給的', () => {
  assert.equal(C.changeLine({ state: 'wait', waitDays: 6 }), '等加盟主簽回 · 第 6 天');
  assert.ok(C.changeLine({ state: 'work', vendor: '示範水電行', days: 2 }).includes('工期多 2 天'));
});
t('檔案大小白話', () => { assert.equal(C.sizeText(26 * 1048576), '26 MB'); assert.equal(C.sizeText(120000), '117 KB'); });
t('calc.js、sec-*.js 沒有前端算金額／延後的痕跡', () => {
  for (const f of ['calc.js', ...fs.readdirSync(path.join(HERE, '..', 'modules', 'eng-shared')).filter((x) => /^sec-.*\.js$/.test(x))]) {
    const s = SRC(f);
    assert.ok(!/budget *\+|est *=|\.reduce\(/.test(s), f + ' 有算金額的痕跡');
  }
});
t('資料夾裡沒有假資料檔（改放 test/fixtures）', () => {
  assert.equal(fs.existsSync(path.join(HERE, '..', 'modules', 'eng-shared', 'data.js')), false);
  assert.equal(fs.existsSync(path.join(HERE, 'fixtures', 'eng-data.js')), true);
});
t('預設八站日期：昇冪、頭尾就是簽約日與開幕日；日期不對回 null', () => {
  const a = defaultPlans('2026-12-24', '2027-04-30');
  assert.equal(a.length, 8); assert.equal(a[0], '2026-12-24'); assert.equal(a[7], '2027-04-30');
  for (let i = 1; i < 8; i += 1) assert.ok(a[i] >= a[i - 1]);
  assert.equal(defaultPlans('2027-04-30', '2026-12-24'), null);
});
t('平台回應整理：後端錯誤代碼＋白話；網路錯誤只有中文字', () => {
  const e = S.normalize({ ok: false, error: 'conflict', data: { message: 'x', current: { id: 'EP-1' } } });
  assert.equal(e.code, 'conflict'); assert.equal(e.conflict, true);
  const n = S.normalize({ ok: false, error: '連線逾時' });
  assert.equal(n.network, true);
  const d = S.normalize({ ok: true, dryrun: true, data: { dryRun: true } });
  assert.equal(d.dryrun, true); assert.equal(d.ok, false);
  assert.equal(S.normalize(null).network, true);
});
t('新增類編號格式符合後端規則', () => {
  for (const p of ['EP', 'ET', 'EC', 'EB', 'ED', 'EV']) assert.match(S.newId(p), new RegExp('^' + p + '-[0-9A-Z]{6,12}-[0-9A-Z]{4}$'));
});
t('adaptProject：只加畫面用的欄位（live、stations.list），不改後端的數字', () => {
  const raw = { id: 'EP-1', store: 'x', open: '2027-02-26', opened: false, late: 3, sum: { est: 5 }, stations: [{ idx: 1, name: '簽約', plan: '2026-12-24', done: '' }], progress: {}, ver: 4 };
  const p = S.adaptProject(raw);
  assert.equal(p.late, 3); assert.equal(p.sum.est, 5); assert.equal(p.live, true);
  assert.equal(p.c.stations.list[0].idx, 1);
  const q = S.adaptProject({ id: 'EP-2', store: 'y' });       // 後端沒回的區塊（營運／財務）：不補假的
  assert.equal(q.c.stations, undefined);
  assert.equal(q.changes, undefined);
});

console.log(`eng-store: ${passed} passed, ${failed} failed`);
failures.forEach((f) => console.log('FAIL:', f.name, '\n  ', String(f.err && f.err.stack || f.err).split('\n').slice(0, 4).join('\n   ')));
process.exit(failed ? 1 : 0);
