// node test/storeops-ckalerts.test.mjs —— 營運工具首頁提醒：開收班巡檢（2026-12-10，營運系統 mala-store-ops PR 500）
// 2026-12-10 主管「A 逐條顯示」：有提醒 alerts() 逐條（店名：原句，直達巡檢分頁 checklist）、badge() 同條數；
// 沒有可列的（空清單、舊伺服器、沒權限）alerts() 回 undefined（殼照沒實作 alerts() 畫）、badge() 回 null；
// 2026-12-16：真的讀失敗（逾時、網路錯、4 秒放棄、504／503／429）badge() 丟錯（殼走 badge 拋錯＝暫時讀不到），alerts() 仍回 undefined。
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
await t('alerts 純函式：逐條「店名：原句」、level todo→warn、kind→when、條數與件數相同、順序照上游', () => {
  const a = toCkAlerts({ items });
  assert.deepEqual(a, [
    { level: 'warn', text: '小辛辣光復：開班巡檢：內場還有 1 項沒完成', view: 'checklist', when: 'today' },
    { level: 'warn', text: '小辛辣光復：吧台開班已全部完成，等你檢查', view: 'checklist', when: 'today' },
    { level: 'warn', text: '小辛辣光復：昨天收尾：廁所未完成', view: 'checklist', when: 'overdue' }
  ]);
  assert.equal(a.length, toCkBadge({ items }));
  const mixed = { items: [null, { kind: 'other', name: 'X', text: 'a' }, { kind: 'todo', name: 'X', text: ' ' },
    { code: 'B', name: '  ', kind: 'todo', level: 'error', text: ' 沒有店名 ' }, { code: 'C', name: '甲店', kind: 'check', level: 'zzz', text: '等檢查' }] };
  assert.deepEqual(toCkAlerts(mixed), [
    { level: 'error', text: '沒有店名', view: 'checklist', when: 'today' },
    { level: 'warn', text: '甲店：等檢查', view: 'checklist', when: 'today' }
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
await t('代轉 403（例：系統帳號沒有同仁編號）／401／501 → null（沒權限、不是讀失敗，不丟錯）', async () => {
  for (const st of [403, 401, 501]) {
    fakeFetch({ ok: false, error: '沒有權限', code: 'FORBIDDEN' }, st);
    assert.equal(await mod.badge(ctx), null, String(st));
  }
});
await t('營運系統斷線（代轉 502：連不上、上游 5xx、忙碌、不是 JSON、櫃台故障）→ badge() 丟錯，首頁才會寫讀不到（2026-12-24）', async () => {
  for (const error of ['UPSTREAM_UNREACHABLE', 'UPSTREAM_HTTP_500', 'UPSTREAM_HTTP_503', 'UPSTREAM_HTTP_429', 'UPSTREAM_BAD_RESPONSE', 'GATEWAY']) {
    fakeFetch({ ok: false, error }, 502);
    await assert.rejects(() => mod.badge(ctx), /讀取失敗/, error);
    fakeFetch({ ok: false, error }, 502);
    assert.equal(await mod.alerts(ctx), undefined, error);
  }
  globalThis.fetch = async () => ({ status: 502, json: async () => { throw new Error('html'); } });
  await assert.rejects(() => mod.badge(ctx), /讀取失敗/);
});
await t('營運系統自己回 400／401（舊版不認得這個動作、不收這個請求）→ 仍是 null，不會一直顯示讀不到', async () => {
  for (const st of [400, 401]) {
    fakeFetch({ ok: false, error: 'UPSTREAM_HTTP_' + st }, 502);
    assert.equal(await mod.badge(ctx), null, String(st));
  }
});
// 2026-12-25：代轉層自己出錯（500 INTERNAL）與營運系統的 403（金鑰不符）／404（代轉網址打錯）＝設定壞了，每個人都讀不到，要寫「暫時讀不到」。
// 營運系統這一支對「沒權限、沒開功能、非試點店、停用或離職」一律回 200 空清單（server/index.js ckAlerts），所以它回 403／404 不會是這些人。
await t('代轉層自己回 500（INTERNAL）／其他 5xx → badge() 丟錯；501（代轉未啟用）仍是 null', async () => {
  for (const st of [500, 520, 522, 530]) {
    fakeFetch({ ok: false, error: 'INTERNAL' }, st);
    await assert.rejects(() => mod.badge(ctx), /讀取失敗/, String(st));
    fakeFetch({ ok: false, error: 'INTERNAL' }, st);
    assert.equal(await mod.alerts(ctx), undefined, String(st));
  }
  fakeFetch({ ok: false, error: 'PROXY_NOT_READY' }, 501);
  assert.equal(await mod.badge(ctx), null);
});
await t('營運系統回 403（金鑰不符）／404（代轉網址打錯）→ 代轉 502 UPSTREAM_HTTP_403／404 → badge() 丟錯', async () => {
  for (const st of [403, 404]) {
    fakeFetch({ ok: false, error: 'UPSTREAM_HTTP_' + st }, 502);
    await assert.rejects(() => mod.badge(ctx), /讀取失敗/, String(st));
  }
});
await t('平台自己回的 403／401／400／413（沒權限、系統帳號、登入過期、請求格式）仍是 null（跟上游 403 長得不同，不可被一起改成讀不到）', async () => {
  for (const [st, body] of [[403, { ok: false, error: '沒有權限', code: 'FORBIDDEN' }], [403, { ok: false, error: 'NO_SECRET', code: 'NO_SECRET' }],
    [401, { ok: false, error: 'BAD_TOKEN' }], [400, { ok: false, error: 'BAD_REQUEST' }], [413, { ok: false, error: 'TOO_LARGE' }]]) {
    fakeFetch(body, st);
    assert.equal(await mod.badge(ctx), null, st + ' ' + JSON.stringify(body));
  }
});
await t('平常的人（沒開功能、非試點店、停用或離職、系統帳號、舊版不認得動作）一律不是讀失敗', () => {
  const normal = [
    { ok: true, data: { ok: true, data: { items: [], asOf: 'x' } } },            // 沒開功能、非試點店、停用或離職、沒有提醒：營運系統回 200 空清單
    { ok: false, error: '沒有權限', status: 403 },                                // 系統帳號沒有同仁編號（平台 FORBIDDEN）
    { ok: false, error: '舊系統暫時無法連線', status: 502, upstream: 'UPSTREAM_HTTP_400' },   // 舊版營運系統不認得 ckAlerts
    { ok: false, error: '不認得的動作', data: { code: 'BAD_INPUT' } },
    { ok: false, error: '代轉尚未啟用', status: 501 }
  ];
  for (const r of normal) assert.equal(idx.ckReadFailed(r), false, JSON.stringify(r));
});

// ---- 2026-12-16 真的讀失敗：badge() 丟錯（殼走「badge 拋錯」＝首頁暫時讀不到），alerts() 仍回 undefined ----
await t('網路錯誤（fetch 拋錯）→ badge() 丟錯；alerts() 回 undefined', async () => {
  globalThis.fetch = async () => { throw new TypeError('boom'); };
  await assert.rejects(() => mod.badge(ctx), /讀取失敗/);
  globalThis.fetch = async () => { throw new TypeError('boom'); };
  assert.equal(await mod.alerts(ctx), undefined);
});
await t('請求逾時（api.js 的 AbortError → 「請求逾時」）→ badge() 丟錯', async () => {
  globalThis.fetch = async () => { const e = new Error('aborted'); e.name = 'AbortError'; throw e; };
  await assert.rejects(() => mod.badge(ctx), /讀取失敗/);
});
await t('代轉 504（舊系統回應逾時）／503／429（系統忙碌）→ badge() 丟錯', async () => {
  for (const st of [504, 503, 429]) {
    fakeFetch({ ok: false }, st);
    await assert.rejects(() => mod.badge(ctx), /讀取失敗/, String(st));
  }
});
await t('回應不是 JSON（伺服器回應格式錯誤）／ctx.api.call 拋錯 → badge() 丟錯', async () => {
  globalThis.fetch = async () => ({ status: 200, json: async () => { throw new Error('x'); } });
  await assert.rejects(() => mod.badge(ctx), /讀取失敗/);
  await assert.rejects(() => mod.badge({ user: { id: 'u1' }, api: { call: async () => { throw new Error('x'); } } }), /讀取失敗/);
});
await t('功能沒開（上游空清單）／舊伺服器不認得動作（上游信封 ok:false 帶 code）→ badge() 仍回 null、不丟錯', async () => {
  fakeFetch({ ok: true, data: { items: [], asOf: 'x' } });
  assert.equal(await mod.badge(ctx), null);
  fakeFetch({ ok: false, error: '不認得的動作', code: 'BAD_INPUT' });
  assert.equal(await mod.badge(ctx), null);
});
await t('4 秒放棄（讀太久）→ badge() 丟錯、alerts() 回 undefined，兩邊同進同退、只打一次；晚到的回應丟掉', async () => {
  let calls = 0; let release;
  const slow = { user: { id: 'u-slow' }, api: { call: () => { calls++; return new Promise((res) => { release = () => res({ ok: true, data: { items, asOf: 'x' } }); }); } } };
  const realSet = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...a) => realSet(fn, ms === idx.CK_ALERTS_GIVEUP_MS ? 5 : ms, ...a);   // 4 秒縮成 5 毫秒
  try {
    const [b, a] = await Promise.allSettled([mod.badge(slow), mod.alerts(slow)]);
    assert.equal(b.status, 'rejected'); assert.match(String(b.reason), /讀取失敗/);
    assert.equal(a.status, 'fulfilled'); assert.equal(a.value, undefined);
    assert.equal(calls, 1);
  } finally { globalThis.setTimeout = realSet; }
  release();   // 晚到的回應不影響下一輪
  const ok = { user: { id: 'u-slow' }, api: { call: async () => ({ ok: true, data: { items, asOf: 'x' } }) } };
  assert.equal(await mod.badge(ok), 3);
});
await t('ckReadFailed：只有真的失敗才 true', () => {
  assert.equal(idx.ckReadFailed({ ok: false, error: '請求逾時，請稍後再試' }), true);
  assert.equal(idx.ckReadFailed({ ok: false, error: 'x', status: 504 }), true);
  assert.equal(idx.ckReadFailed({ ok: false, error: 'x', status: 502 }), true);
  assert.equal(idx.ckReadFailed({ ok: false, error: 'x', status: 502, upstream: 'UPSTREAM_HTTP_400' }), false);
  assert.equal(idx.ckReadFailed({ ok: false, error: 'x', status: 403 }), false);
  assert.equal(idx.ckReadFailed({ ok: false, error: '不認得的動作', data: { code: 'BAD_INPUT' } }), false);
  assert.equal(idx.ckReadFailed({ ok: true, data: { items: [] } }), false);
  assert.equal(idx.ckReadFailed(null), false);
});

await t('alerts() 走 api：有提醒逐條；空清單／502／ok:false／403／網路錯誤／call 拋錯 → undefined（不丟錯）', async () => {
  fakeFetch({ ok: true, data: { items, asOf: 'x' } });
  const got = await mod.alerts(ctx);
  assert.equal(got.length, 3);
  assert.equal(got[0].text, '小辛辣光復：開班巡檢：內場還有 1 項沒完成');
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

// ---- 2026-12-15 合併：同店同時段同種提醒合成一行（營運系統多帶 shift／area／abn／when／day） ----
const HC = { code: 'HC', name: '新竹光復' };
const F = (o) => ({ ...HC, level: 'todo', day: '2026-12-15', when: 'today', abn: false, ...o });
const merged = [
  F({ kind: 'missed', level: 'warn', shift: 'open', area: '外場', day: '2026-12-14', when: 'yesterday', text: '昨天開班：外場未完成' }),
  F({ kind: 'missed', level: 'warn', shift: 'open', area: '內場', day: '2026-12-14', when: 'yesterday', text: '昨天開班：內場未完成' }),
  F({ kind: 'missed', level: 'warn', shift: 'open', area: '吧台', day: '2026-12-14', when: 'yesterday', text: '昨天開班：吧台未完成' }),
  F({ kind: 'missed', level: 'warn', shift: 'open', area: '廁所', day: '2026-12-14', when: 'yesterday', text: '昨天開班：廁所未完成' }),
  F({ kind: 'missed', level: 'warn', shift: 'open', area: '收銀', day: '2026-12-14', when: 'yesterday', text: '昨天開班：收銀未完成' }),
  F({ kind: 'todo', shift: 'open', area: '外場', text: '開班巡檢：外場還有 3 項沒完成' }),
  F({ kind: 'todo', shift: 'open', area: '內場', text: '開班巡檢：內場還有 1 項沒完成' }),
  F({ kind: 'todo', shift: 'close', area: '外場', text: '收尾巡檢：外場還有 2 項沒完成' }),
  F({ kind: 'check', shift: 'open', area: '吧台', text: '吧台開班已全部完成，等你檢查' }),
  F({ kind: 'check', shift: 'open', area: '廁所', text: '廁所開班已全部完成，等你檢查' }),
  F({ kind: 'todo', level: 'warn', abn: true, shift: 'open', area: '外場', text: '開班 外場有 2 項異常：油炸機漏油、冷凍庫結霜' }),
  F({ kind: 'todo', level: 'warn', abn: true, shift: 'open', area: '內場', text: '開班 內場有 1 項異常：砧板破裂' })
];
await t('合併：同店同時段同種合成一行，區域當標籤；異常一條一條；件數＝合併後行數', () => {
  const a = toCkAlerts({ items: merged });
  assert.deepEqual(a.map((r) => r.text), [
    '新竹光復：昨天開班 5 區沒做完',
    '新竹光復：今天開班 2 區還沒做完',
    '新竹光復：今天收尾 1 區還沒做完',
    '新竹光復：今天開班 2 區已完成，等你檢查',
    '新竹光復：開班 外場有 2 項異常：油炸機漏油、冷凍庫結霜',
    '新竹光復：開班 內場有 1 項異常：砧板破裂'
  ]);
  assert.deepEqual(a[0], { level: 'warn', text: '新竹光復：昨天開班 5 區沒做完', sub: '點進去看是哪幾項', tags: ['外場', '內場', '吧台', '廁所', '收銀'], view: 'checklist', when: 'overdue' });
  assert.deepEqual(a[1].tags, ['外場', '內場']); assert.equal(a[1].when, 'today');
  assert.deepEqual(a[3].tags, ['吧台', '廁所']);
  assert.ok(!('tags' in a[4]) && !('sub' in a[4]), '異常行不帶標籤');
  assert.equal(a.length, 6);
  assert.equal(toCkBadge({ items: merged }), 6, '件數＝合併後行數（原本 12 筆）');
});
await t('合併：不同店、不同時段、不同天、不同種不會合在一起；level 取最嚴重的', () => {
  const x = [
    F({ kind: 'todo', shift: 'open', area: '外場', text: 'a' }),
    F({ code: 'ZZ', name: '文心', kind: 'todo', shift: 'open', area: '外場', text: 'b' }),
    F({ kind: 'todo', shift: 'close', area: '外場', text: 'c' }),
    F({ kind: 'todo', shift: 'open', area: '內場', day: '2026-12-14', text: 'd' }),
    F({ kind: 'check', shift: 'open', area: '外場', text: 'e' }),
    F({ kind: 'todo', level: 'error', shift: 'open', area: '吧台', text: 'f' })
  ];
  const a = toCkAlerts({ items: x });
  assert.equal(a.length, 5);
  assert.equal(a[0].level, 'error', 'a 與 f 同店同時段同種 → 合成一行，有 error 就是 error');
  assert.deepEqual(a[0].tags, ['外場', '吧台']);
  assert.equal(a[1].text, '文心：今天開班 1 區還沒做完');
  assert.equal(a[4].text, '新竹光復：今天開班 1 區已完成，等檢查', '原句不是「等你」就寫中性的等檢查');
});
await t('合併：同一區重複只算一區；check 混了別人的檢查就不寫「等你」', () => {
  const x = [F({ kind: 'check', shift: 'open', area: '外場', text: '外場開班已全部完成，等你檢查' }), F({ kind: 'check', shift: 'open', area: '外場', text: '外場開班已全部完成，等你檢查' }),
    F({ kind: 'check', shift: 'open', area: '內場', text: '內場開班已全部完成，等 示範同仁 檢查' })];
  const a = toCkAlerts({ items: x });
  assert.equal(a.length, 1); assert.deepEqual(a[0].tags, ['外場', '內場']); assert.equal(a[0].text, '新竹光復：今天開班 2 區已完成，等檢查');
});
await t('舊營運系統（沒有 shift／area）：一筆一行、文字照舊「店名：原句」、不帶副標與標籤、不靠解析 text 硬合', () => {
  const a = toCkAlerts({ items: [
    { ...HC, kind: 'todo', level: 'todo', text: '開班巡檢：外場還有 3 項沒完成' },
    { ...HC, kind: 'todo', level: 'todo', text: '開班巡檢：內場還有 1 項沒完成' },
    { ...HC, kind: 'missed', level: 'warn', text: '昨天開班：外場未完成' },
    { ...HC, kind: 'missed', level: 'warn', text: '昨天開班：內場未完成' }
  ] });
  assert.equal(a.length, 4);
  assert.deepEqual(a[0], { level: 'warn', text: '新竹光復：開班巡檢：外場還有 3 項沒完成', view: 'checklist', when: 'today' });
  assert.ok(a.every((r) => !('sub' in r) && !('tags' in r)));
  assert.equal(toCkBadge({ items: [{ ...HC, kind: 'todo', text: 'x' }, { ...HC, kind: 'todo', text: 'y' }] }), 2);
});
await t('合併：只有部分筆有欄位（混合）→ 有的合、沒有的各自一行；shift 不認得或 area 空白不算有欄位', () => {
  const a = toCkAlerts({ items: [
    F({ kind: 'todo', shift: 'open', area: '外場', text: 'a' }), F({ kind: 'todo', shift: 'open', area: '內場', text: 'b' }),
    { ...HC, kind: 'todo', level: 'todo', text: '沒欄位的一筆' },
    F({ kind: 'todo', shift: 'night', area: '外場', text: 'c' }), F({ kind: 'todo', shift: 'open', area: '  ', text: 'd' })
  ] });
  assert.deepEqual(a.map((r) => r.text), ['新竹光復：今天開班 2 區還沒做完', '新竹光復：沒欄位的一筆', '新竹光復：c', '新竹光復：d']);
});
await t('合併後 badge()／alerts() 走 api：條數相同（12 筆 → 6 行）', async () => {
  fakeFetch({ ok: true, data: { items: merged, asOf: 'x' } });
  assert.equal(await mod.badge(ctx), 6);
  fakeFetch({ ok: true, data: { items: merged, asOf: 'x' } });
  assert.equal((await mod.alerts(ctx)).length, 6);
});

console.log(process.exitCode ? 'storeops-ckalerts 有失敗' : `storeops-ckalerts 全部通過（${n} 項）`);
