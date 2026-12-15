// node test/apv-adv-ladder.test.mjs —— 個人代墊「送單預覽」新增的唯讀欄位 matrix.ladder／matrix.at（2026-12-15 路線卡階梯）
// 只多回欄位、不改任何簽核結果：steps／handler／matrix.table／matrix.name 與加欄位前相同；開關關、正職（現行核決權限）都不回。
// 期望值照主管的表手寫（不是從程式常數推出來的）。⚠ 姓名、編號全是假資料；dzy 是 public repo。
'use strict';
import { freshApp, J, eq, counter, post } from './fixtures/apv-adv-harness.mjs';

const { ok, done } = counter();
const pick = (m) => ({ max: m[0], label: m[1] });
const A = '區經理', O = '營運總監', C = '執行長', G = '總經理', T = '訓練部總監';   // 2026-12-15 部門同仁表：第一關＝送件人自己部門的總監
// [送件人, 表名, 級距（上限, 角色名）, [[金額, 應落在第幾級], …]]
const CHART = [
  ['DZY902', 'store', [[2000, A], [5000, O], [10000, C], [null, G]], [[1500, 0], [2000, 0], [2001, 1], [4200, 1], [5000, 1], [5001, 2], [12000, 3]]],
  ['DZY916', 'area', [[3000, O], [8000, C], [null, G]], [[2500, 0], [3000, 0], [3001, 1], [8000, 1], [8001, 2], [20000, 2]]],
  ['DZY925', 'area', [[3000, O], [8000, C], [null, G]], [[1000, 0], [5000, 1], [9000, 2]]],
  ['DZY914', 'dept', [[3000, T], [8000, C], [null, G]], [[3000, 0], [6000, 1], [8001, 2]]],
  ['DZY907', 'dept', [[3000, '採購部總監'], [8000, C], [null, G]], [[3000, 0], [3001, 1]]],
  ['DZY908', 'director', [[9000, C], [null, G]], [[5000, 0], [9000, 0], [9001, 1], [30000, 1]]]
];
{
  const app = freshApp({ on: '1' });
  CHART.forEach(([emp, table, rows, cases]) => {
    cases.forEach(([amt, at]) => {
      const pv = post(app, emp, 'apvRoutePreview', { type: 'advance', amount: amt });
      const m = pv.ok && pv.data.matrix;
      ok(m && m.table === table && eq(m.ladder.map((g) => [g.max, g.label]), rows), `${emp}（${table}）${amt}：ladder 的上限與角色名照主管的表`, pv);
      ok(m && m.at === at, `${emp}（${table}）${amt}：落在第 ${at} 級`, m);
      ok(m && m.ladder.every((g) => typeof g.role === 'string') && eq(Object.keys(m).sort(), ['at', 'ladder', 'name', 'table']), `${emp} ${amt}：matrix 只多 ladder／at`, m && Object.keys(m));
      ok(m && eq(pv.data.steps.map((s) => s.label), m.ladder.slice(0, at + 1).map((g) => g.label)), `${emp} ${amt}：steps 正是 ladder 第 0～at 級（簽核結果沒被動到）`);
      ok(m && !/DZY\d|測試/.test(J(m.ladder)), `${emp} ${amt}：ladder 不含任何人名或編號`);
    });
  });
  // 程式裡的核決表與預覽一致（再對一次，抓以後改表忘了改預覽）
  const T0 = app.sb.APV_ADV_MATRIX.tables;
  const store = post(app, 'DZY902', 'apvRoutePreview', { type: 'advance', amount: 1 }).data.matrix.ladder;
  ok(eq(store.map((g) => g.max), T0.store.rows.map((r) => r[0])), 'ladder 的上限序列與 APV_ADV_MATRIX.store 一致');
}
// 金額無效：不回 at（後端本來就會擋，這裡只確認不會多回東西）
{
  const app = freshApp({ on: '1' });
  const pv = post(app, 'DZY902', 'apvRoutePreview', { type: 'advance', amount: 0 });
  ok(!pv.ok && pv.error === 'bad_amount', '金額 0 照舊回 bad_amount', pv);
  const pv2 = post(app, 'DZY902', 'apvRoutePreview', { type: 'advance' });
  ok(!pv2.ok, '沒填金額照舊被擋', pv2);
}
// 正職、現行核決權限（spend）、其他單種：不回
{
  const app = freshApp({ on: '1' });
  const pv = post(app, 'DZY901', 'apvRoutePreview', { type: 'advance', amount: 4200 });
  ok(pv.ok && pv.data.matrix.table === 'spend' && !('ladder' in pv.data.matrix) && !('at' in pv.data.matrix), '現行核決權限（spend）不回 ladder／at', pv);
  ['unitpay', 'expense'].forEach((type) => {
    const r = post(app, 'DZY902', 'apvRoutePreview', { type, amount: 4200 });
    ok(r.ok && !(r.data.matrix && 'ladder' in r.data.matrix), `${type} 不回 ladder`, r);
  });
}
// 開關關：回傳與加欄位前逐字相同（不含 matrix）；開關開時其餘欄位與關閉前的邏輯一致
{
  ['0', '', undefined].forEach((on) => {
    const app = freshApp(on === undefined ? {} : { on });
    const pv = post(app, 'DZY902', 'apvRoutePreview', { type: 'advance', amount: 4200 });
    ok(pv.ok && !('matrix' in pv.data) && eq(Object.keys(pv.data).sort(), ['handler', 'steps']), `開關 ${J(on)}：不回 matrix、不回 ladder`, pv);
  });
}
// 加欄位前後：steps／handler／table／name 完全相同（拿 origin/main 的 Approvals.gs 對照在 apv-adv-off.test.mjs；這裡直接比較同一份預覽把 ladder／at 拿掉後的樣子）
{
  const app = freshApp({ on: '1' });
  const pv = post(app, 'DZY902', 'apvRoutePreview', { type: 'advance', amount: 4200 }).data;
  const bare = { steps: pv.steps, handler: pv.handler, matrix: { table: pv.matrix.table, name: pv.matrix.name } };
  ok(pv.matrix.name === '店長' && bare.steps.length === 2 && bare.handler === 'fin', '店長 4,200：兩關（區經理、營運總監）、承辦財務部', bare);
}
done();
