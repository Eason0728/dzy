// node test/eval-alerts.test.mjs —— 績效評核首頁提醒：沒有待辦回 []（首頁「沒有待辦」）、讀不到才回 null（首頁「暫時讀不到」）
'use strict';

import assert from 'node:assert/strict';
import { test } from 'node:test';
import mod from '../modules/eval/index.js';

const me = (over = {}) => ({ ok: true, data: { evaluable: true, windowOpen: false, bankReady: true, peerDone: false, selfDone: false, perms: { manage: false }, ...over } });
const run = (res) => mod.alerts({ api: { call: async (_ns, action) => res[action] } });

test('非填寫期間、一般同仁：回空陣列，不是 null', async () => {
  assert.deepEqual(await run({ evMe: me() }), []);
});
test('主管、沒有待考核新人：回空陣列', async () => {
  assert.deepEqual(await run({ evMe: me({ perms: { manage: true } }), evNewbieList: { ok: true, data: { list: [{ state: 'waiting' }] } } }), []);
});
test('主管、有待考核新人：列一筆', async () => {
  const r = await run({ evMe: me({ perms: { manage: true } }), evNewbieList: { ok: true, data: { list: [{ state: 'due', late: true }] } } });
  assert.equal(r.length, 1);
  assert.equal(r[0].level, 'error');
  assert.equal(r[0].view, 'newbie');
});
test('填寫期間還沒填：互評、自評各一筆', async () => {
  assert.deepEqual((await run({ evMe: me({ windowOpen: true }) })).map((x) => x.view), ['fill', 'self']);
});
test('evMe 失敗：回 null', async () => {
  assert.equal(await run({ evMe: { ok: false, error: 'server_error' } }), null);
});
test('新人名單失敗：沒有別的提醒回 null；有別的提醒照列', async () => {
  const bad = { ok: false, error: 'server_error' };
  assert.equal(await run({ evMe: me({ perms: { manage: true } }), evNewbieList: bad }), null);
  assert.equal((await run({ evMe: me({ windowOpen: true, perms: { manage: true } }), evNewbieList: bad })).length, 2);
});

// ── 新人名單的少見情況：拋錯、格式不對一律視同讀不到，不能連其他提醒一起弄丟 ──
// 合法形狀只有 {ok:true, data:{list:[…], banks:{}}}（apps-script/platform/Eval.gs handleEvNewbieList_）
const boss = (over = {}) => me({ perms: { manage: true }, ...over });
const filling = () => boss({ windowOpen: true });
const runNewbie = (evMeRes, newbieCall) => mod.alerts({ api: { call: (_ns, action) => (action === 'evMe' ? Promise.resolve(evMeRes) : newbieCall()) } });
const unreadable = async (newbieCall) => {
  assert.deepEqual((await runNewbie(filling(), newbieCall)).map((x) => x.view), ['fill', 'self'], '有其他提醒：照列');
  assert.equal(await runNewbie(boss(), newbieCall), null, '沒有其他提醒：回 null');
};

test('新人名單 reject：其他提醒保留，沒有其他提醒回 null', async () => {
  await unreadable(() => Promise.reject(new Error('boom')));
});
test('新人名單同步拋錯：其他提醒保留，沒有其他提醒回 null', async () => {
  await unreadable(() => { throw new Error('boom'); });
});

const BAD_SHAPES = [
  ['缺少 data', { ok: true }],
  ['data 為 null', { ok: true, data: null }],
  ['data 為字串', { ok: true, data: '王小測' }],
  ['data 為陣列（沒包在 list）', { ok: true, data: [] }],
  ['data 為空物件（少了 list）', { ok: true, data: {} }],
  ['list 為 null', { ok: true, data: { list: null } }],
  ['list 為物件', { ok: true, data: { list: {} } }],
  ['list 為空字串', { ok: true, data: { list: '' } }],
  ['list 為字串', { ok: true, data: { list: '王小測' } }],
  ['list 含 null', { ok: true, data: { list: [null] } }],
  ['list 含非物件', { ok: true, data: { list: [{ state: 'waiting' }, '王小測'] } }]
];
for (const [label, res] of BAD_SHAPES) {
  test(`新人名單格式不對（${label}）：視同讀不到`, async () => {
    await unreadable(() => Promise.resolve(res));
  });
}

test('新人名單正常空陣列：沒有新人待考核，不是讀不到', async () => {
  const empty = () => Promise.resolve({ ok: true, data: { list: [], banks: {} } });
  assert.deepEqual(await runNewbie(boss(), empty), []);
  assert.deepEqual((await runNewbie(filling(), empty)).map((x) => x.view), ['fill', 'self']);
});
test('新人名單正常有人：照舊列出人數，和其他提醒並列', async () => {
  const two = () => Promise.resolve({ ok: true, data: { list: [{ name: '王小測', state: 'due', late: false }, { name: '林試試', state: 'due', late: false }, { name: '陳範例', state: 'waiting' }], banks: {} } });
  const r = await runNewbie(filling(), two);
  assert.deepEqual(r.map((x) => x.view), ['fill', 'self', 'newbie']);
  assert.deepEqual(r[2], { level: 'warn', text: '2 位新人到職滿一個月，待考核', view: 'newbie' });
});

// ── 新人名單太慢：首頁對整個 alerts() 只等 5 秒，模組要自己在 4 秒收手，已經列好的提醒才看得到 ──
// 假時鐘（setTimeout＋Date），不會真的等；flush 用沒被假掉的 setImmediate 讓 promise 跑完
const flush = () => new Promise((resolve) => setImmediate(resolve));
const fakeClock = (t) => t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.UTC(2027, 0, 3) });
const never = () => new Promise(() => {});
const later = (ms, v) => new Promise((resolve) => setTimeout(() => resolve(v), ms));
/** 開跑一次 alerts()，不 await（舊行為會永遠卡住），用 done／value 看進度 */
const start = (evMeCall, newbieCall) => {
  const s = { done: false, value: undefined, listCalls: 0 };
  mod.alerts({ api: { call: (_ns, action) => (action === 'evMe' ? evMeCall() : (s.listCalls++, newbieCall())) } })
    .then((v) => { s.done = true; s.value = v; });
  return s;
};
const tick = async (t, ms) => { await flush(); t.mock.timers.tick(ms); await flush(); };
const oneDue = () => ({ ok: true, data: { list: [{ name: '王小測', state: 'due', late: false }], banks: {} } });

test('新人名單永不回應＋有其他提醒：到 4 秒回那些提醒', async (t) => {
  fakeClock(t);
  const s = start(() => Promise.resolve(filling()), never);
  await tick(t, 3999);
  assert.equal(s.done, false, '時限前繼續等名單');
  await tick(t, 1);
  assert.equal(s.done, true, '4 秒就要回');
  assert.deepEqual(s.value.map((x) => x.view), ['fill', 'self']);
});
test('新人名單永不回應＋沒有其他提醒：到 4 秒回 null', async (t) => {
  fakeClock(t);
  const s = start(() => Promise.resolve(boss()), never);
  await tick(t, 4000);
  assert.equal(s.done, true, '4 秒就要回');
  assert.equal(s.value, null);
});
test('時限從 alerts() 開始算：evMe 花 3 秒，名單只剩 1 秒', async (t) => {
  fakeClock(t);
  const s = start(() => later(3000, filling()), never);
  await tick(t, 3000);
  await tick(t, 999);
  assert.equal(s.done, false);
  await tick(t, 1);
  assert.equal(s.done, true, '合計 4 秒就要回');
  assert.deepEqual(s.value.map((x) => x.view), ['fill', 'self']);
});
for (const ms of [4000, 4500]) {
  test(`evMe 花 ${ms}ms 用掉時限：不讀名單、立刻回`, async (t) => {
    fakeClock(t);
    const a = start(() => later(ms, filling()), never);
    const b = start(() => later(ms, boss()), never);
    await tick(t, ms);
    assert.equal(a.done, true, '有提醒：立刻回');
    assert.deepEqual(a.value.map((x) => x.view), ['fill', 'self']);
    assert.equal(b.done, true, '沒有提醒：立刻回');
    assert.equal(b.value, null);
    assert.equal(a.listCalls + b.listCalls, 0);
  });
}
test('名單在時限前一刻回來：照常列新人', async (t) => {
  fakeClock(t);
  const s = start(() => Promise.resolve(filling()), () => later(3999, oneDue()));
  await tick(t, 3999);
  assert.equal(s.done, true);
  assert.deepEqual(s.value.map((x) => x.view), ['fill', 'self', 'newbie']);
  assert.deepEqual(s.value[2], { level: 'warn', text: '1 位新人到職滿一個月，待考核', view: 'newbie' });
});
test('逾時後名單才失敗：不冒 unhandledRejection', async (t) => {
  fakeClock(t);
  const seen = [];
  const onUnhandled = (err) => seen.push(err);
  process.on('unhandledRejection', onUnhandled);
  t.after(() => process.off('unhandledRejection', onUnhandled));
  const s = start(() => Promise.resolve(boss()), () => new Promise((_res, reject) => setTimeout(() => reject(new Error('late')), 9000)));
  await tick(t, 4000);
  assert.equal(s.done, true, '4 秒就要回');
  assert.equal(s.value, null);
  await tick(t, 5000);
  await flush();
  assert.deepEqual(seen, []);
});
test('名單在時限內回來、失敗、同步拋錯：計時器都清掉', async (t) => {
  const realSet = globalThis.setTimeout;
  const realClear = globalThis.clearTimeout;
  const pending = new Set();
  const delays = [];
  globalThis.setTimeout = (fn, ms, ...args) => { const id = realSet(fn, ms, ...args); pending.add(id); delays.push(ms); return id; };
  globalThis.clearTimeout = (id) => { pending.delete(id); realClear(id); };
  t.after(() => { pending.forEach(realClear); globalThis.setTimeout = realSet; globalThis.clearTimeout = realClear; });
  await runNewbie(boss(), () => Promise.resolve(oneDue()));
  await runNewbie(boss(), () => Promise.reject(new Error('boom')));
  assert.equal(delays.length, 2, '每次讀名單各起一個時限計時器');
  assert.ok(delays.every((ms) => ms > 0 && ms <= 4000), `時限要在首頁 5 秒之內：${delays}`);
  await runNewbie(boss(), () => { throw new Error('boom'); });
  assert.equal(pending.size, 0, '沒有殘留計時器');
});
