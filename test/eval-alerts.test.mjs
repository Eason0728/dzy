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
