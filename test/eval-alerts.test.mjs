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
