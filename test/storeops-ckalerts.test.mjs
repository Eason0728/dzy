// node test/storeops-ckalerts.test.mjs —— 營運工具首頁提醒：開收班巡檢（2026-12-10，營運系統 mala-store-ops PR 500）
// 純函式（形狀、文字、分段、排序）＋真的走 platform/api.js 代轉轉接（假 fetch 回營運系統 att-alerts 的信封）＋安靜原則（舊伺服器、失敗、沒權限）。
'use strict';
import assert from 'node:assert/strict';

class MemoryStorage { constructor() { this._m = new Map(); } getItem(k) { return this._m.has(k) ? this._m.get(k) : null; } setItem(k, v) { this._m.set(k, String(v)); } removeItem(k) { this._m.delete(k); } clear() { this._m.clear(); } }
globalThis.localStorage = new MemoryStorage();

const idx = await import('../modules/storeops/index.js');
const mod = idx.default;
const { unwrapCk, toCkAlerts, toCkBadge, CK_VIEW, __resetCkShare } = idx;
const manifest = (await import('../modules/storeops/manifest.js')).default;
const { alertViewId } = await import('../platform/tabs.js');
const { groupOf } = await import('../platform/todo.js');
const { READ_ACTIONS, isReadAction } = await import('../platform/dryrun.js');
const { call } = await import('../platform/api.js');

let n = 0;
function t(name, fn) { return Promise.resolve().then(fn).then(() => { n++; }, (e) => { console.error('FAIL', name, e.message); process.exitCode = 1; }); }

// 營運系統 server/checklist.js alertsFor 實際組出的句子（照 todoFor 的樣板）
const GF = { code: 'GF', name: '小辛辣光復' };
const items = [
  { ...GF, kind: 'todo', level: 'todo', text: '開班巡檢：內場還有 1 項沒完成' },
  { ...GF, kind: 'check', level: 'todo', text: '吧台開班已全部完成，等你檢查' },
  { ...GF, kind: 'missed', level: 'warn', text: '昨天收尾：廁所未完成' }
];

await t('三種提醒：照上游句子、view＝checklist、昨天沒做完排最前面＝已逾期，其餘＝今天', () => assert.deepEqual(toCkAlerts({ items, asOf: 'x' }), [
  { level: 'warn', text: '昨天收尾：廁所未完成', view: 'checklist', when: 'overdue' },
  { level: 'warn', text: '開班巡檢：內場還有 1 項沒完成', view: 'checklist', when: 'today' },
  { level: 'warn', text: '吧台開班已全部完成，等你檢查', view: 'checklist', when: 'today' }]));
await t('一個人兩個單位：每列前面加店名', () => {
  const r = toCkAlerts({ items: [items[0], { code: 'JS', name: '墨竹亭金山', kind: 'todo', text: '收尾巡檢：外場還有 2 項沒完成' }] });
  assert.deepEqual(r.map((x) => x.text), ['小辛辣光復｜開班巡檢：內場還有 1 項沒完成', '墨竹亭金山｜收尾巡檢：外場還有 2 項沒完成']);
});
await t('單一單位不加店名', () => assert.equal(toCkAlerts({ items: [items[0]] })[0].text, '開班巡檢：內場還有 1 項沒完成'));
await t('沒有提醒、讀不到、形狀不對 → 空陣列（安靜）', () => {
  assert.deepEqual(toCkAlerts({ items: [] }), []);
  assert.deepEqual(toCkAlerts(null), []);
  assert.deepEqual(toCkAlerts({}), []);
  assert.deepEqual(toCkAlerts({ items: 'x' }), []);
});
await t('不認得的 kind、空字串、非字串 text、非物件 → 丟掉', () => {
  const r = toCkAlerts({ items: [null, 'x', { kind: 'other', text: 'a' }, { kind: 'todo', text: '  ' }, { kind: 'todo', text: 3 }, { kind: 'constructor', text: 'b' }, items[0]] });
  assert.equal(r.length, 1); assert.equal(r[0].text, '開班巡檢：內場還有 1 項沒完成');
});
await t('文字過長截到 120 字', () => assert.equal(toCkAlerts({ items: [{ kind: 'todo', text: '字'.repeat(300) }] })[0].text.length, 120));
await t('件數：讀到回件數（含 0）、讀不到回 null', () => {
  assert.equal(toCkBadge({ items }), 3);
  assert.equal(toCkBadge({ items: [] }), 0);
  assert.equal(toCkBadge(null), null);
  assert.equal(toCkBadge({ items: [{ kind: 'nope', text: 'x' }] }), 0);
});
await t('unwrap：代轉包一層（r.data.data.items）與直接給都認得；ok:false 回 null', () => {
  assert.deepEqual(unwrapCk({ ok: true, data: { ok: true, data: { items: [1] } } }), { items: [1] });
  assert.deepEqual(unwrapCk({ ok: true, data: { items: [2] } }), { items: [2] });
  assert.equal(unwrapCk({ ok: false, error: '不認得的動作' }), null);
  assert.equal(unwrapCk({ ok: true, data: { ok: false, error: 'x' } }), null);
  assert.equal(unwrapCk(null), null);
});
await t('點了導到 #/storeops/checklist（dynamicTabs 直接收 view）；手機待處理分段＝今天／已逾期', () => {
  assert.equal(CK_VIEW, 'checklist');
  assert.equal(alertViewId(manifest, { view: CK_VIEW }, () => true), 'checklist');
  const [a, b] = toCkAlerts({ items: [items[2], items[0]] });
  assert.equal(groupOf(a, '2026-12-11'), 'overdue');
  assert.equal(groupOf(b, '2026-12-11'), 'today');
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
const upstream = { ok: true, data: { items, asOf: '2026-12-10T01:00:00Z' } };

await t('api.js 轉接後：送 ns attendance／action ckAlerts、不帶 sub（由平台決定）；alerts 三列、badge 3', async () => {
  __resetCkShare(); sentList = [];
  fakeFetch(upstream);
  const a = await mod.alerts(ctx);
  assert.equal(a.length, 3); assert.equal(a[0].when, 'overdue'); assert.equal(a[1].view, 'checklist');
  assert.equal(await mod.badge(ctx), 3);
  assert.equal(sentList.length, 1, '同一輪 badge 與 alerts 共用一次請求');
  assert.equal(sentList[0].ns, 'attendance'); assert.equal(sentList[0].action, 'ckAlerts');
  assert.ok(!('sub' in (sentList[0].payload || {})) && !('sub' in sentList[0]), '前端不送 sub');
});
await t('換帳號不共用上一個人的結果', async () => {
  sentList = [];
  fakeFetch({ ok: true, data: { items: [] } });
  assert.deepEqual(await mod.alerts({ user: { id: 'u2' }, api: { call } }), []);
  assert.equal(sentList.length, 1);
});
const NOT_READ = /開收班巡檢提醒這一輪沒讀到/;
await t('營運系統還沒部署 PR 500（舊伺服器不認 ckAlerts → 代轉回 502）：alerts 空陣列、badge 丟錯（沒有舊數字＝不顯示）', async () => {
  __resetCkShare();
  fakeFetch({ ok: false, error: 'UPSTREAM_HTTP_400' }, 502);
  assert.deepEqual(await mod.alerts(ctx), []);
  __resetCkShare();
  await assert.rejects(() => mod.badge(ctx), NOT_READ);
});
await t('上游信封 ok:false（例：不認得的動作）→ alerts 空陣列、badge 丟錯', async () => {
  __resetCkShare();
  fakeFetch({ ok: false, error: '不認得的動作', code: 'BAD_INPUT' });
  assert.deepEqual(await mod.alerts(ctx), []);
  __resetCkShare();
  await assert.rejects(() => mod.badge(ctx), NOT_READ);
});
await t('代轉 403（例：系統帳號沒有同仁編號）／網路錯誤 → alerts 空陣列、badge 丟錯', async () => {
  __resetCkShare();
  fakeFetch({ ok: false, error: '沒有權限', code: 'FORBIDDEN' }, 403);
  assert.deepEqual(await mod.alerts(ctx), []);
  __resetCkShare();
  globalThis.fetch = async () => { throw new Error('boom'); };
  assert.deepEqual(await mod.alerts(ctx), []);
  __resetCkShare();
  await assert.rejects(() => mod.badge(ctx), NOT_READ);
});
await t('ctx.api.call 本身拋錯 → alerts 空陣列', async () => {
  __resetCkShare();
  assert.deepEqual(await mod.alerts({ user: { id: 'u1' }, api: { call: async () => { throw new Error('x'); } } }), []);
});
await t('功能沒開／沒有提醒（上游空清單）：alerts 空陣列、badge 0（不是丟錯）', async () => {
  __resetCkShare();
  fakeFetch({ ok: true, data: { items: [], asOf: 'x' } });
  assert.deepEqual(await mod.alerts(ctx), []);
  assert.equal(await mod.badge(ctx), 0);
});
await t('嵌入功能不變：default 仍有 mount／onRoute', () => {
  assert.equal(typeof mod.mount, 'function'); assert.equal(typeof mod.onRoute, 'function');
});

console.log(process.exitCode ? 'storeops-ckalerts 有失敗' : `storeops-ckalerts 全部通過（${n} 項）`);
