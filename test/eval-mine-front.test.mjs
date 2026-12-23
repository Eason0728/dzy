// node test/eval-mine-front.test.mjs —— 績效「我的成績」前端：後端因評分人數不足不回逐題（attItems／perfItems＝null）時，
// 畫面要顯示說明、不能壞掉或顯示一排「—」（2026-10-28 夜間審查 #1）。假 DOM、假資料。
'use strict';

import assert from 'node:assert/strict';
import { mountMine } from '../modules/eval/views/mine.js';

let n = 0;
async function t(name, fn) { await fn(); n++; console.log('PASS: ' + name); }

function fakeEl() {
  const box = { innerHTML: '' };
  const el = { innerHTML: '', querySelector: (s) => (s === '[data-role="detail"]' ? box : null) };
  return { el, box };
}
const esc = (s) => String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ctxWith = (data) => ({ fmt: { esc }, api: { call: async () => ({ ok: true, data }) } });
const flush = () => new Promise((r) => setTimeout(r, 0));
const base = (over) => Object.assign({ quarter: '2026-Q3', kind: 'pt', source: 'live', attitude: 18, performance: 42, adjAtt: 0, adjPerf: 0, subtotal: 60, total: 60,
  attLabels: ['準時', '禮貌'], perfLabels: ['出餐', '清潔'], attItems: [3.5, 2.5], perfItems: [4, 3], wageIdx: 2 }, over);

await t('人數不足（itemsHidden、逐題 null）→ 顯示說明、總分照常', async () => {
  const { el, box } = fakeEl();
  mountMine(el, ctxWith({ kind: 'pt', quarters: [base({ attItems: null, perfItems: null, peerAttItems: null, peerPerfItems: null, itemsHidden: true, selfAtt: [3, 3], selfPerf: [3, 3] })], messages: [], feedback: [], wageTiers: [], gradeTable: [] }));
  await flush();
  assert.match(box.innerHTML, /評分人數不足/, box.innerHTML.slice(0, 400));
  assert.ok(!/<td>準時<\/td>/.test(box.innerHTML), '不列逐題列');
  assert.ok(!/自評 vs 同事評/.test(box.innerHTML), '不出自評對照卡');
  assert.match(box.innerHTML, />60</, '總分照常');
});
await t('人數足夠 → 照常列逐題、沒有說明', async () => {
  const { el, box } = fakeEl();
  mountMine(el, ctxWith({ kind: 'pt', quarters: [base({})], messages: [], feedback: [], wageTiers: [], gradeTable: [] }));
  await flush();
  assert.match(box.innerHTML, /<td>準時<\/td>/);
  assert.ok(!/評分人數不足/.test(box.innerHTML));
});
await t('正職：人數不足 → 態度說明一行，KPI 照常', async () => {
  const { el, box } = fakeEl();
  mountMine(el, ctxWith({ kind: 'ft', quarters: [base({ kind: 'ft', attItems: null, perfItems: null, itemsHidden: true, grade: 'B', kpi: [{ label: '營業額', score: 40, weight: 70 }] })], messages: [], feedback: [], wageTiers: [], gradeTable: [] }));
  await flush();
  assert.match(box.innerHTML, /評分人數不足/);
  assert.match(box.innerHTML, /營業額/);
});
await t('fx1223 #1：評我的同事少於 2 位（scoresHidden）→ 不給態度、表現、實際分數、時薪落點；小計表是「—／不顯示」', async () => {
  const { el, box } = fakeEl();
  mountMine(el, ctxWith({ kind: 'pt', quarters: [base({ attitude: null, performance: null, subtotal: null, total: null, grade: null, wageIdx: -1, attItems: null, perfItems: null, itemsHidden: true, scoresHidden: true, adjAtt: 1, adjPerf: 0 })], messages: [], feedback: [], wageTiers: [['60 分以上', '200'], ['59 分以下', '190']], gradeTable: [] }));
  await flush();
  assert.match(box.innerHTML, /data-role="ev-scores-hidden"/);
  assert.match(box.innerHTML, /評你的同事少於 2 位/);
  assert.ok(!/態度小計/.test(box.innerHTML), '不出態度小計');
  assert.ok(!/落點/.test(box.innerHTML), '不出時薪落點');
  assert.match(box.innerHTML, /主管加減分/, '加減分照給（主管自己打的）');
  assert.match(el.innerHTML, /<td class="num">—<\/td><td class="num">—<\/td>/, '各季小計態度、表現兩格是 —');
  assert.match(el.innerHTML, /data-role="total-hidden">不顯示/, '各季小計實際分數不顯示');
});
await t('fx1223 #1：正職 scoresHidden → KPI 照給、態度與實際分數不給', async () => {
  const { el, box } = fakeEl();
  mountMine(el, ctxWith({ kind: 'ft', quarters: [base({ kind: 'ft', attitude: null, performance: 62, subtotal: null, total: null, grade: null, wageIdx: -1, attItems: null, itemsHidden: true, scoresHidden: true, kpi: [{ label: '營業額', score: 32, weight: 40 }] })], messages: [], feedback: [], wageTiers: [], gradeTable: [{ grade: 'C', min: 65, base: 0.5 }, { grade: 'D', min: 0, base: 0 }] }));
  await flush();
  assert.match(box.innerHTML, /營業額/);
  assert.match(box.innerHTML, />62</, 'KPI 表現小計照給');
  assert.ok(!/C 等/.test(box.innerHTML), '不給等第');
  assert.match(box.innerHTML, /實際分數<\/td><td class="num">不顯示/);
});
await t('fx1223 #2：解除公布中的季度（paused）→ 只顯示「正在修正」，不再接「還沒有成績…10 號以後會公布」', async () => {
  const { el } = fakeEl();
  mountMine(el, ctxWith({ kind: 'pt', quarters: [], paused: ['2026-Q4'], messages: [], feedback: [], wageTiers: [], gradeTable: [] }));
  await flush();
  assert.match(el.innerHTML, /data-role="ev-paused"/);
  assert.match(el.innerHTML, /正在修正/);
  assert.ok(!/目前還沒有可以查詢/.test(el.innerHTML), '不同時出現「還沒有成績」');
  const two = fakeEl();
  mountMine(two.el, ctxWith({ kind: 'pt', quarters: [], paused: [], messages: [], feedback: [], wageTiers: [], gradeTable: [] }));
  await flush();
  assert.match(two.el.innerHTML, /data-role="ev-none"/, '沒有修正中的季度時照舊顯示');
});
await t('fx1223 #8：顯示四捨五入 15.15 → 15.2（不再浮點少進一位）', async () => {
  const { r1 } = await import('../modules/eval/lib.js');
  assert.equal(r1(15.15), '15.2');
  assert.equal(r1(101 / 8 * 1.2), '15.2');
  assert.equal(r1(84.95), '85');
  assert.equal(r1(null), '—');
});
console.log(`\n通過 ${n}／${n}`);
