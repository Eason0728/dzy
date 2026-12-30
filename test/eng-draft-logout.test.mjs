// node test/eng-draft-logout.test.mjs —— 工程表單草稿不能跨帳號（共用電腦同一個分頁換人登入）
// 寫入端用真的 eng-shared/draft.js，清除端用 platform/auth.js 的 purgeEngDrafts：兩邊的鍵對不上這支就紅。
// 殼有沒有在對的時機呼叫它，見 test/shell.test.mjs。
'use strict';
import assert from 'node:assert/strict';
import { purgeEngDrafts } from '../platform/auth.js';

const m = new Map();
const ss = {
  get length() { return m.size; },
  key(i) { return Array.from(m.keys())[i]; },
  getItem(k) { return m.has(k) ? m.get(k) : null; },
  setItem(k, v) { m.set(k, String(v)); },
  removeItem(k) { m.delete(k); }
};
globalThis.window = { sessionStorage: ss };
const Draft = await import('../modules/eng-shared/draft.js');

const engKeys = () => Array.from(m.keys()).filter((k) => k.startsWith('eng.draft:') || k.startsWith('eng.meta:'));
const OTHERS = { 'dzy.homefast': '1', 'eng.launch': 'x', 'mktplan.stash': 'y' };
function fill() {
  for (const key of ['fee-new:u', 'equip-edit:EQ1']) { Draft.save(key, { values: { amount: '1200' } }); Draft.saveMeta(key, { reqId: 'R1' }); }
}
for (const [k, v] of Object.entries(OTHERS)) ss.setItem(k, v);
const othersIntact = () => { for (const [k, v] of Object.entries(OTHERS)) assert.equal(ss.getItem(k), v, `${k} 不可以被動到`); };

// 1. 按登出：eng.draft:／eng.meta: 全清，其他鍵不動
purgeEngDrafts(ss, 'u1');
fill();
assert.equal(engKeys().length, 4);
purgeEngDrafts(ss);
assert.deepEqual(engKeys(), []);
othersIntact();

// 2. 同一個人重新登入（逾時後）：草稿還在
fill();
purgeEngDrafts(ss, 'u1');
assert.equal(engKeys().length, 4);

// 3. 換帳號登入：清空
purgeEngDrafts(ss, 'u2');
assert.deepEqual(engKeys(), []);
othersIntact();

// 4. 沒記過是誰的分頁（改版前留下的草稿）：當成別人的，清掉
ss.removeItem('eng.owner');
fill();
purgeEngDrafts(ss, 'u2');
assert.deepEqual(engKeys(), []);

// 5. 沒有 sessionStorage／一碰就丟例外：不丟錯
purgeEngDrafts(undefined, 'u1');
purgeEngDrafts({ getItem() { throw new Error('locked'); } }, 'u1');
purgeEngDrafts({ get length() { throw new Error('locked'); } });

console.log('eng-draft-logout 全部通過（5 組）');
