// node test/storeops-ckalerts.test.mjs —— 營運工具首頁提醒：開收班巡檢（2026-12-10，營運系統 mala-store-ops PR 500）
// 2026-12-10 主管「A 逐條顯示」：有提醒 alerts() 逐條（店名｜原句，直達巡檢分頁 checklist）、badge() 同條數；
// 沒有可列的（空清單、失敗、舊伺服器、沒權限）alerts() 回 undefined（殼照沒實作 alerts() 畫）、badge() 回 null。
// 純函式＋真的走 platform/api.js 代轉轉接（假 fetch 回營運系統 att-alerts 的信封）＋badge／alerts 共用同一次讀取。
// 首頁那組的實際畫面比對在 test/shell.test.mjs「營運工具（真模組本體）」那條。
'use strict';
import assert from 'node:assert/strict';

class MemoryStorage { constructor() { this._m = new Map(); } getItem(k) { return this._m.has(k) ? this._m.get(k) : null; } setItem(k, v) { this._m.set(k, String(v)); } removeItem(k) { this._m.delete(k); } clear() { this._m.clear(); } }
globalThis.localStorage = new MemoryStorage();

const idx = await import('../modules/storeops/index.js');
const mod = idx.default;
const { unwrapCk, toCkBadge, toCkAlerts, CK_VIEW } = idx;
const { READ_ACTIONS, isReadAction } = await import('../platform/dryrun.js');
const { call } = await import('../platform/api.js');

let n = 0;
function t(name, fn) { return Promise.resolve().then(fn).then(() => { n++; }, (e) => { console.error('FAIL', name, e.message); process.exitCode = 1; }); }

// 營運系統 server/checklist.js alertsFor 實際組出的形狀（照 todoFor 的樣板）
const GF = { code: 'GF', name: '小辛辣光復' };
const items = [
  { ...GF, kind: 'todo', level: 'todo', text: '開班巡檢：內場還有 1 項沒完成' },
  { ...GF, kind: 'check', level: 'todo', text: '吧台開班已全部完成，等你檢查' },
  { ...GF, kind: 'missed', level: 'warn', text: '昨天收尾：廁所未完成' }
];

await t('badge() 與 alerts() 都有；嵌入功能照舊；直達分頁 id＝營運系統巡檢模組 checklist', () => {
  assert.equal(typeof mod.alerts, 'function');
  assert.equal(typeof mod.badge, 'function');
  assert.equal(CK_VIEW, 'checklist');
  assert.equal(typeof mod.mount, 'function'); assert.equal(typeof mod.onRoute, 'function');
});
await t('件數：三種提醒都算；不認得的 kind、空字串、非字串 text、非物件、繼承名稱不算', () => {
  assert.equal(toCkBadge({ items }), 3);
  assert.equal(toCkBadge({ items: [null, 'x', { kind: 'other', text: 'a' }, { kind: 'todo', text: '  ' }, { kind: 'todo', text: 3 }, { kind: 'constructor', text: 'b' }, items[0]] }), 1);
  assert.equal(toCkBadge({ items: [] }), 0);
  assert.equal(toCkBadge(null), null);
  assert.equal(toCkBadge({ items: 'x' }), null);
});
await t('unwrap：代轉包一層（r.data.data.items）與直接給都認得；ok:false 回 null', () => {
  assert.deepEqual(unwrapCk({ ok: true, data: { ok: true, data: { items: [1] } } }), { items: [1] });
  assert.deepEqual(unwrapCk({ ok: true, data: { items: [2] } }), { items: [2] });
  assert.equal(unwrapCk({ ok: false, error: '不認得的動作' }), null);
  assert.equal(unwrapCk({ ok: true, data: { ok: false, error: 'x' } }), null);
  assert.equal(unwrapCk(null), null);
});
await t('alerts 純函式：逐條「店名｜原句」、level todo→warn、kind→when、條數與件數相同、順序照上游', () => {
  const a = toCkAlerts({ items });
  assert.deepEqual(a, [
    { level: 'warn', text: '小辛辣光復｜開班巡檢：內場還有 1 項沒完成', view: 'checklist', when: 'today' },
    { level: 'warn', text: '小辛辣光復｜吧台開班已全部完成，等你檢查', view: 'checklist', when: 'today' },
    { level: 'warn', text: '小辛辣光復｜昨天收尾：廁所未完成', view: 'checklist', when: 'overdue' }
  ]);
  assert.equal(a.length, toCkBadge({ items }));
  const mixed = { items: [null, { kind: 'other', name: 'X', text: 'a' }, { kind: 'todo', name: 'X', text: ' ' },
    { code: 'B', name: '  ', kind: 'todo', level: 'error', text: ' 沒有店名 ' }, { code: 'C', name: '甲店', kind: 'check', level: 'zzz', text: '等檢查' }] };
  assert.deepEqual(toCkAlerts(mixed), [
    { level: 'error', text: '沒有店名', view: 'checklist', when: 'today' },
    { level: 'warn', text: '甲店｜等檢查', view: 'checklist', when: 'today' }
  ], '不合格的丟掉；沒有店名只放原句；不認得的 level 算 warn');
  assert.equal(toCkAlerts(mixed).length, toCkBadge(mixed));
  assert.equal(toCkAlerts({ items: [] }), undefined, '空清單 → undefined（不是 []：[] 會讓首頁那組變「沒有待辦」）');
  assert.equal(toCkAlerts(null), undefined, '讀不到 → undefined（不是 null：null 會變「暫時讀不到」）');
  assert.equal(toCkAlerts({ items: [{ kind: 'x', text: 'y' }] }), undefined, '全部不合格 → undefined');
});
await t('試跑模式：ckAlerts 是讀取（照常讀）', () => {
  assert.ok(READ_ACTIONS.attendance.includes('ckAlerts'));
  assert.equal(isReadAction('attendance', 'ckAlerts'), true);
});

// ---- 真的走 api.js：假 fetch ----
let sentList = [];
function fakeFetch(body, status = 200) {
  globalThis.fetch = async (url, opts) => { sentList.push(JSON.parse(opts.body)); return { status, json: async () => body }; };
}
const ctx = { user: { id: 'u1' }, api: { call } };

await t('有提醒：送 ns attendance／action ckAlerts、不帶 sub（由平台決定）；badge 回件數 3', async () => {
  sentList = [];
  fakeFetch({ ok: true, data: { items, asOf: '2026-12-10T01:00:00Z' } });
  assert.equal(await mod.badge(ctx), 3);
  assert.equal(sentList.length, 1);
  assert.equal(sentList[0].ns, 'attendance'); assert.equal(sentList[0].action, 'ckAlerts');
  assert.ok(!('sub' in (sentList[0].payload || {})) && !('sub' in sentList[0]), '前端不送 sub');
});
await t('功能沒開／沒有提醒（上游空清單）→ null（不是 0：0 會讓首頁那組變「沒有待辦」）', async () => {
  fakeFetch({ ok: true, data: { items: [], asOf: 'x' } });
  assert.equal(await mod.badge(ctx), null);
});
await t('營運系統還沒部署 PR 500（舊伺服器不認 ckAlerts → 代轉 502）→ null', async () => {
  fakeFetch({ ok: false, error: 'UPSTREAM_HTTP_400' }, 502);
  assert.equal(await mod.badge(ctx), null);
});
await t('上游信封 ok:false（例：不認得的動作）→ null', async () => {
  fakeFetch({ ok: false, error: '不認得的動作', code: 'BAD_INPUT' });
  assert.equal(await mod.badge(ctx), null);
});
await t('代轉 403（例：系統帳號沒有同仁編號）／網路錯誤／ctx.api.call 拋錯 → null（不丟錯）', async () => {
  fakeFetch({ ok: false, error: '沒有權限', code: 'FORBIDDEN' }, 403);
  assert.equal(await mod.badge(ctx), null);
  globalThis.fetch = async () => { throw new Error('boom'); };
  assert.equal(await mod.badge(ctx), null);
  assert.equal(await mod.badge({ user: { id: 'u1' }, api: { call: async () => { throw new Error('x'); } } }), null);
});

await t('alerts() 走 api：有提醒逐條；空清單／502／ok:false／403／網路錯誤／call 拋錯 → undefined（不丟錯）', async () => {
  fakeFetch({ ok: true, data: { items, asOf: 'x' } });
  const got = await mod.alerts(ctx);
  assert.equal(got.length, 3);
  assert.equal(got[0].text, '小辛辣光復｜開班巡檢：內場還有 1 項沒完成');
  for (const [body, status] of [[{ ok: true, data: { items: [], asOf: 'x' } }, 200], [{ ok: false, error: 'UPSTREAM_HTTP_400' }, 502],
    [{ ok: false, error: '不認得的動作', code: 'BAD_INPUT' }, 200], [{ ok: false, error: '沒有權限', code: 'FORBIDDEN' }, 403]]) {
    fakeFetch(body, status);
    assert.equal(await mod.alerts(ctx), undefined, JSON.stringify(body));
  }
  globalThis.fetch = async () => { throw new Error('boom'); };
  assert.equal(await mod.alerts(ctx), undefined);
  assert.equal(await mod.alerts({ user: { id: 'u1' }, api: { call: async () => { throw new Error('x'); } } }), undefined);
});
await t('殼同時呼叫 badge() 與 alerts()：只打一次後端、件數＝條數；讀完放掉，下一輪重新讀', async () => {
  let calls = 0;
  const c = { user: { id: 'u7' }, api: { call: async (ns, action) => { calls++; assert.equal(ns + '/' + action, 'attendance/ckAlerts'); return { ok: true, data: { ok: true, data: { items, asOf: 'x' } } }; } } };
  const [b, a] = await Promise.all([mod.badge(c), mod.alerts(c)]);
  assert.equal(calls, 1, '同一輪只讀一次');
  assert.equal(b, 3); assert.equal(a.length, b);
  await Promise.all([mod.badge(c), mod.alerts(c)]);
  assert.equal(calls, 2, '下一輪（回首頁）重新讀，不留快取');
});
await t('換帳號不共用讀取中的那一次', async () => {
  const seen = [];
  const mk = (id) => ({ user: { id }, api: { call: async () => { seen.push(id); return { ok: true, data: { items: id === 'ua' ? items : [] } }; } } });
  const [ba, bb] = await Promise.all([mod.badge(mk('ua')), mod.badge(mk('ub'))]);
  assert.deepEqual(seen.sort(), ['ua', 'ub']);
  assert.equal(ba, 3); assert.equal(bb, null);
});

console.log(process.exitCode ? 'storeops-ckalerts 有失敗' : `storeops-ckalerts 全部通過（${n} 項）`);
