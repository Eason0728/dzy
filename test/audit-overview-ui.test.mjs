// test/audit-overview-ui.test.mjs —— 管理部門改外觀第 1 批：盤點抽查總覽、營運稽核總覽（只改畫面）
// 跑法：node test/audit-overview-ui.test.mjs
// 驗：摘要數字、黃色區塊、格子分級與「未做」、手機清單；以及送出的請求跟改版前一樣
// （markRest 的 action＋payload、開始稽核／點格子的導頁參數、已稽核月份前端擋）。
// 全程不打網路（ctx.api.call 造假）；沒有 jsdom，自己刻最小 DOM（同 test/audit-ops.test.mjs）。
// 「現在」固定在 2026-12-22（台北），所以「本月」＝12 月。
'use strict';

import assert from 'node:assert/strict';
import { invalidate, __setClock } from '../modules/audit-shared/api.js';
import { Format } from '../modules/audit-shared/umd-bridge.js';

// ---- 固定「現在」 ----
const RealDate = Date;
const PINNED = new RealDate('2026-12-22T10:00:00+08:00').getTime();
globalThis.Date = class extends RealDate {
  constructor(...a) { if (a.length === 0) super(PINNED); else super(...a); }
  static now() { return PINNED; }
};

// ---- 最小 DOM ----
class FakeClassList {
  constructor() { this._set = new Set(); }
  add(...n) { for (const x of n) if (x) this._set.add(x); }
  remove(...n) { for (const x of n) this._set.delete(x); }
  contains(n) { return this._set.has(n); }
  toString() { return [...this._set].join(' '); }
}
class FakeElement {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.children = []; this.parentNode = null; this.classList = new FakeClassList();
    this.style = {}; this._attrs = {}; this._text = ''; this.value = ''; this.hidden = false; this.disabled = false;
    this._l = {};
  }
  get className() { return this.classList.toString(); }
  set className(v) { this.classList = new FakeClassList(); String(v).split(/\s+/).filter(Boolean).forEach((c) => this.classList.add(c)); }
  setAttribute(k, v) { this._attrs[k] = String(v); }
  getAttribute(k) { return Object.prototype.hasOwnProperty.call(this._attrs, k) ? this._attrs[k] : null; }
  removeAttribute(k) { delete this._attrs[k]; }
  appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
  removeChild(c) { const i = this.children.indexOf(c); if (i !== -1) this.children.splice(i, 1); c.parentNode = null; return c; }
  get firstChild() { return this.children.length ? this.children[0] : null; }
  get textContent() { return this._text; }
  set textContent(v) { this._text = String(v); this.children = []; }
  get innerHTML() { return this._text; }
  set innerHTML(v) { this._text = String(v); this.children = []; }
  addEventListener(t, f) { (this._l[t] = this._l[t] || []).push(f); }
  removeEventListener(t, f) { const a = this._l[t]; if (a) { const i = a.indexOf(f); if (i !== -1) a.splice(i, 1); } }
  click() { for (const f of (this._l.click || []).slice()) f.call(this, { type: 'click', target: this }); }
  change(v) { this.value = v; for (const f of (this._l.change || []).slice()) f.call(this, { type: 'change', target: this }); }
}
globalThis.document = { createElement: (t) => new FakeElement(t) };
class FakeStorage {
  constructor() { this._d = new Map(); }
  getItem(k) { return this._d.has(k) ? this._d.get(k) : null; }
  setItem(k, v) { this._d.set(String(k), String(v)); }
  removeItem(k) { this._d.delete(k); }
  key(i) { return [...this._d.keys()][i] ?? null; }
  get length() { return this._d.size; }
  clear() { this._d.clear(); }
}
globalThis.localStorage = new FakeStorage();

// ---- 查找小工具（FakeElement.textContent 只含自己，另寫整棵樹的文字）----
function textOf(n) { return (n._text || '') + (n.children || []).map(textOf).join(''); }
function find(root, pred) {
  for (const c of root.children || []) { if (pred(c)) return c; const f = find(c, pred); if (f) return f; }
  return null;
}
function findAll(root, pred, acc = []) {
  for (const c of root.children || []) { if (pred(c)) acc.push(c); findAll(c, pred, acc); }
  return acc;
}
const byId = (r, id) => find(r, (n) => n.getAttribute('id') === id);
const byAttr = (r, k, v) => find(r, (n) => n.getAttribute(k) === v);
const allAttr = (r, k, v) => findAll(r, (n) => n.getAttribute(k) === v);
const cell = (r, store, month) => find(r, (n) => n.getAttribute('data-store') === store && n.getAttribute('data-month') === month && n.tagName === 'TD');
const hasCls = (n, c) => n.classList.contains(c);

function flush() { return new Promise((res) => { let n = 10; (function s() { if (n-- <= 0) return res(); setImmediate(s); })(); }); }

function makeCtx(handlers, can = () => true) {
  const st = { calls: [], navs: [], toasts: [] };
  const ctx = {
    user: { id: 'u001', name: '測試會計', role: 'accountant', node: '' },
    can,
    api: { call: async (b, action, payload) => { st.calls.push({ b, action, payload }); const h = handlers[action]; return typeof h === 'function' ? h(payload) : h; } },
    ui: { toast: (m, t) => st.toasts.push({ m, t }), loading() {} },
    fmt: { esc: (s) => String(s) },
    nav: (viewId, params) => st.navs.push({ viewId, params }),
    viewId: 'overview', params: {}
  };
  return { ctx, st };
}
function reset() { invalidate(); __setClock(null); localStorage.clear(); }

const stores = [
  { code: 'a', name: '測試一店', order: 1 }, { code: 'b', name: '測試二店', order: 2 }, { code: 'c', name: '測試三店', order: 3 },
  { code: 'd', name: '測試四店', order: 4 }, { code: 'e', name: '測試五店', order: 5 }
];
const rec = (store, month, rate, extra) => Object.assign({ record_key: store + '_' + month, store, month, status: '已稽核', correct_rate: rate, pass_rate: rate }, extra);
const rest = (store, month) => ({ record_key: store + '_' + month, store, month, status: '輪休' });

let passed = 0;
const failures = [];
async function at(name, fn) { try { await fn(); passed++; } catch (e) { failures.push({ name, e }); } }

// ============================================================
// 純函式
// ============================================================
await at('scoreTier：95／90／80 邊界與非數字', () => {
  const g = Format.scoreTier;
  assert.deepEqual([100, 95, 94, 90, 89, 80, 79, 0].map(g), ['a', 'a', 'b', 'b', 'c', 'c', 'd', 'd']);
  assert.deepEqual(['', null, undefined, 'x'].map(g), ['', '', '', '']);
});
await at('prevMonth：跨年', () => {
  assert.equal(Format.prevMonth('2026-01'), '2025-12');
  assert.equal(Format.prevMonth('2026-12'), '2026-11');
});
await at('overviewSummary：進度／平均／比上月／低於 90／還沒做（輪休算做完、不算應做）', () => {
  const records = [
    rec('a', '2026-12', 96), rec('b', '2026-12', 85), rec('c', '2026-12', 72), rest('d', '2026-12'),
    rec('a', '2026-11', 90), rec('b', '2026-11', 90), rec('c', '2026-11', 90), rec('e', '2026-11', 88)
  ];
  const s = Format.overviewSummary({ stores, records, month: '2026-12', rateKey: 'correct_rate' });
  assert.equal(s.total, 5); assert.equal(s.done, 3); assert.equal(s.rest, 1); assert.equal(s.due, 4);
  assert.deepEqual(s.pending.map((p) => p.code), ['e']);
  assert.deepEqual(s.pending[0].last, { month: '2026-11', rate: 88, record_key: 'e_2026-11' });
  assert.equal(s.avg, 84); assert.equal(s.prevAvg, 90);
  assert.deepEqual(s.low.map((x) => [x.code, x.rate]), [['c', 72], ['b', 85]]);
});

// ============================================================
// 盤點抽查總覽
// ============================================================
const { mountOverview: mountStock } = await import('../modules/audit-stock/views/overview.js');
const stockData = () => ({
  config: { stores },
  records: [
    rec('a', '2026-12', 96), rec('b', '2026-12', 85), rest('d', '2026-12'),
    rec('a', '2026-11', 95), rec('b', '2026-11', 94), rec('c', '2026-11', 90), rec('e', '2026-11', 79),
    rec('a', '2026-10', 100), rec('c', '2026-10', 80), rec('e', '2026-10', 89)
  ]
});

await at('盤點：摘要四格、黃色區塊、格子顏色與文字', async () => {
  reset();
  const root = new FakeElement('div');
  const { ctx, st } = makeCtx({ getAll: { ok: true, data: stockData() } });
  const un = mountStock(root, ctx);
  await flush();
  const kpis = findAll(byAttr(root, 'data-role', 'au-kpis'), (n) => hasCls(n, 'au-kpi')).map(textOf);
  assert.equal(kpis.length, 4);
  assert.match(kpis[0], /12 月進度2\/ 4 家另有 1 家本月不抽查/);
  assert.match(kpis[1], /平均分數91比上月 \+1/); // 本月 (96+85)/2=90.5→91、上月 (95+94+90+79)/4=89.5→90
  assert.match(kpis[2], /還沒做2家月底前要完成/);
  assert.match(kpis[3], /低於 90 分1家測試二店 85/);
  assert.ok(hasCls(find(byAttr(root, 'data-role', 'au-kpis'), (n) => hasCls(n, 'is-bad')), 'au-v'), '還沒做 > 0 要紅字');
  const pend = byAttr(root, 'data-role', 'au-pending');
  assert.match(textOf(pend), /12 月還沒抽查 2 家/);
  const rows = allAttr(pend, 'data-store', 'c').concat(allAttr(pend, 'data-store', 'e')).filter((n) => hasCls(n, 'au-pi'));
  assert.equal(rows.length, 2);
  assert.match(textOf(rows[0]), /測試三店上次 11 月 · 90 分/);
  assert.match(textOf(rows[1]), /測試五店上次 11 月 · 79 分/);
  // 格子
  assert.equal(textOf(cell(root, 'a', '2026-12')), '96%');
  assert.ok(hasCls(cell(root, 'a', '2026-12').children[0], 't-a'));
  assert.ok(hasCls(cell(root, 'a', '2026-10').children[0], 't-a'));
  assert.ok(hasCls(cell(root, 'b', '2026-11').children[0], 't-b'));   // 94
  assert.ok(hasCls(cell(root, 'b', '2026-12').children[0], 't-c'));   // 85
  assert.ok(hasCls(cell(root, 'c', '2026-10').children[0], 't-c'));   // 80
  assert.ok(hasCls(cell(root, 'e', '2026-11').children[0], 't-d'));   // 79
  assert.equal(textOf(cell(root, 'c', '2026-12')), '未做'); assert.ok(hasCls(cell(root, 'c', '2026-12').children[0], 'is-miss'));
  assert.equal(cell(root, 'd', '2026-12').textContent, '不抽查');
  assert.equal(cell(root, 'a', '2026-02').textContent, '—');
  assert.equal(cell(root, 'c', '2026-12').getAttribute('data-clickable'), null, '未做的格子照舊不可點');
  assert.equal(st.calls.filter((c) => c.action !== 'getAll').length, 0, '畫面本身不送任何寫入');
  un();
});

await at('盤點：全部做完時黃色區塊整塊不顯示、還沒做不紅字', async () => {
  reset();
  const root = new FakeElement('div');
  const d = stockData();
  d.records.push(rec('c', '2026-12', 91), rec('e', '2026-12', 100));
  const { ctx } = makeCtx({ getAll: { ok: true, data: d } });
  const un = mountStock(root, ctx);
  await flush();
  assert.equal(byAttr(root, 'data-role', 'au-pending'), null);
  assert.equal(findAll(byAttr(root, 'data-role', 'au-kpis'), (n) => hasCls(n, 'is-bad')).length, 0);
  assert.match(textOf(byAttr(root, 'data-role', 'au-kpis')), /還沒做0家都做完了/);
  un();
});

await at('盤點：草稿提示（只算自己的、本月的）', async () => {
  reset();
  localStorage.setItem('dzy.u.u001.draft_c_2026-12', JSON.stringify({ store: 'c', month: '2026-12', items: [{ name: 'x' }], vault: {} }));
  localStorage.setItem('dzy.u.u001.draft_e_2026-11', JSON.stringify({ store: 'e', month: '2026-11', items: [{ name: 'x' }], vault: {} }));
  localStorage.setItem('dzy.u.other.draft_e_2026-12', JSON.stringify({ store: 'e', month: '2026-12', items: [{ name: 'x' }], vault: {} }));
  const root = new FakeElement('div');
  const { ctx } = makeCtx({ getAll: { ok: true, data: stockData() } });
  const un = mountStock(root, ctx);
  await flush();
  const pend = byAttr(root, 'data-role', 'au-pending');
  assert.match(textOf(findAll(pend, (n) => hasCls(n, 'au-pi') && n.getAttribute('data-store') === 'c')[0]), /有 1 份沒送出的草稿/);
  assert.doesNotMatch(textOf(findAll(pend, (n) => hasCls(n, 'au-pi') && n.getAttribute('data-store') === 'e')[0]), /草稿/);
  un();
});

await at('盤點：超過 5 家還沒做時收合，「看全部」展開', async () => {
  reset();
  const many = [];
  for (let i = 1; i <= 8; i++) many.push({ code: 's' + i, name: '測試' + i + '店', order: i });
  const { ctx } = makeCtx({ getAll: { ok: true, data: { config: { stores: many }, records: [] } } });
  const root = new FakeElement('div');
  const un = mountStock(root, ctx);
  await flush();
  assert.equal(findAll(root, (n) => hasCls(n, 'au-pi')).length, 5);
  byAttr(root, 'data-act', 'pending-more').click();
  assert.equal(findAll(root, (n) => hasCls(n, 'au-pi')).length, 8);
  un();
});

await at('盤點：送出的請求與導頁跟改版前一樣', async () => {
  reset();
  const root = new FakeElement('div');
  const { ctx, st } = makeCtx({ getAll: { ok: true, data: stockData() }, markRest: { ok: true } });
  const un = mountStock(root, ctx);
  await flush();
  // 工具列「開始稽核」：nav('fill') 不帶參數（同改版前）
  byId(root, 'btn-start-audit').click();
  assert.deepEqual(st.navs.pop(), { viewId: 'fill', params: undefined });
  // 點已稽核格子：nav('report', {store, month})
  cell(root, 'a', '2026-11').click();
  assert.deepEqual(st.navs.pop(), { viewId: 'report', params: { store: 'a', month: '2026-11' } });
  // 黃色區塊「開始稽核」：帶店與月份（同首頁待辦點進來）
  byAttr(root, 'data-act', 'start-store').click();
  assert.deepEqual(st.navs.pop(), { viewId: 'fill', params: { store: 'c', month: '2026-12' } });
  // 黃色區塊「本月不抽查」：開同一張確認表單、預選店與本月；確認後送 markRest {store, month}
  const dlg = byId(root, 'rest-dialog');
  assert.equal(dlg.hidden, true);
  allAttr(root, 'data-act', 'rest-store')[1].click(); // 第二列＝測試五店
  assert.equal(dlg.hidden, false);
  assert.equal(byId(root, 'rest-store').value, 'e');
  assert.equal(byId(root, 'rest-month').value, '12');
  const before = st.calls.length;
  byId(root, 'rest-confirm').click();
  await flush();
  const w = st.calls.slice(before).filter((c) => c.action === 'markRest');
  assert.deepEqual(w, [{ b: 'audit', action: 'markRest', payload: { store: 'e', month: '2026-12' } }]);
  // 表格下方的小連結（舊「本月不抽查」鈕的位置換了、id 沒變）：不預選，可選任何店任何月
  byId(root, 'rest-cancel').click();
  assert.equal(dlg.hidden, true);
  byId(root, 'btn-mark-rest').click();
  assert.equal(dlg.hidden, false);
  un();
});

await at('盤點：已稽核的月份標不抽查被前端擋下、不送請求', async () => {
  reset();
  const root = new FakeElement('div');
  const { ctx, st } = makeCtx({ getAll: { ok: true, data: stockData() }, markRest: { ok: true } });
  const un = mountStock(root, ctx);
  await flush();
  byId(root, 'btn-mark-rest').click();
  byId(root, 'rest-store').value = 'a';
  byId(root, 'rest-month').value = '11';
  byId(root, 'rest-confirm').click();
  await flush();
  assert.equal(st.calls.filter((c) => c.action === 'markRest').length, 0);
  assert.equal(byId(root, 'rest-error').hidden, false);
  assert.match(byId(root, 'rest-error').textContent, /已經稽核過/);
  un();
});

await at('盤點：沒有寫入權限時沒有任何按鈕（開始稽核、不抽查、小連結）', async () => {
  reset();
  const root = new FakeElement('div');
  const { ctx } = makeCtx({ getAll: { ok: true, data: stockData() } }, () => false);
  const un = mountStock(root, ctx);
  await flush();
  assert.equal(byId(root, 'btn-start-audit'), null);
  assert.equal(byId(root, 'btn-mark-rest'), null);
  assert.equal(findAll(root, (n) => n.tagName === 'BUTTON' && ['start-store', 'rest-store'].includes(n.getAttribute('data-act'))).length, 0);
  assert.ok(byAttr(root, 'data-role', 'au-pending'), '唯讀的人還是看得到還沒做的清單');
  un();
});

// ============================================================
// 營運稽核總覽
// ============================================================
const { mountOverview: mountOps } = await import('../modules/audit-ops/views/overview.js');
const opsData = () => ({
  config: { stores },
  ops_records: [
    rec('a', '2026-12', 95), rec('b', '2026-12', 84), rec('a', '2026-11', 90), rec('b', '2026-11', 89), rec('c', '2026-11', 69), rec('e', '2026-11', 84)
  ],
  ops_details: [
    { record_key: 'c_2026-11', store: 'c', month: '2026-11', verdict: '未完成', track: true },
    { record_key: 'c_2026-11', store: 'c', month: '2026-11', verdict: '未完成', track: true },
    { record_key: 'e_2026-11', store: 'e', month: '2026-11', verdict: '未完成', track: true },
    { record_key: 'a_2026-11', store: 'a', month: '2026-11', verdict: '未完成', track: false } // 舊紀錄：不是 a 最新一筆，也沒追蹤
  ]
});

await at('營運：摘要四格（追蹤中）、黃色區塊沒有「本月不抽查」', async () => {
  reset();
  const root = new FakeElement('div');
  const { ctx, st } = makeCtx({ getAll: { ok: true, data: opsData() } });
  const un = mountOps(root, ctx);
  await flush();
  const kpis = findAll(byAttr(root, 'data-role', 'au-kpis'), (n) => hasCls(n, 'au-kpi')).map(textOf);
  assert.match(kpis[0], /12 月進度2\/ 5 家19 個檢查項目/);
  assert.match(kpis[1], /平均合格率90%/);
  assert.match(kpis[2], /還沒做3家/);
  assert.match(kpis[3], /追蹤中3項分布在 2 家/);
  const pend = byAttr(root, 'data-role', 'au-pending');
  assert.match(textOf(pend), /12 月還沒稽核 3 家/);
  assert.match(textOf(findAll(pend, (n) => hasCls(n, 'au-pi') && n.getAttribute('data-store') === 'c')[0]), /上次 11 月 · 69 分 · 2 項追蹤中/);
  assert.equal(allAttr(root, 'data-act', 'rest-store').length, 0, '營運稽核沒有本月不抽查');
  assert.equal(byId(root, 'btn-mark-rest'), null);
  // 動作
  byId(root, 'btn-start-ops').click();
  assert.deepEqual(st.navs.pop(), { viewId: 'fill', params: undefined });
  byAttr(root, 'data-act', 'start-store').click();
  assert.deepEqual(st.navs.pop(), { viewId: 'fill', params: { store: 'c', month: '2026-12' } });
  cell(root, 'a', '2026-12').click();
  assert.deepEqual(st.navs.pop(), { viewId: 'report', params: { store: 'a', month: '2026-12' } });
  assert.equal(textOf(cell(root, 'c', '2026-12')), '未做');
  assert.ok(hasCls(cell(root, 'b', '2026-11').children[0], 't-c'));
  assert.equal(st.calls.filter((c) => c.action !== 'getAll').length, 0);
  // 說明文字（e2e 找 .field-hint 的第一個）
  assert.match(textOf(find(root, (n) => hasCls(n, 'field-hint'))), /÷ 19 項/);
  un();
});

await at('營運：草稿提示、全部做完不顯示黃色區塊', async () => {
  reset();
  localStorage.setItem('dzy.u.u001.ops_draft_c_2026-12', JSON.stringify({ store: 'c', month: '2026-12', auditor: 'x', entries: {} }));
  const root = new FakeElement('div');
  const { ctx } = makeCtx({ getAll: { ok: true, data: opsData() } });
  const un = mountOps(root, ctx);
  await flush();
  assert.match(textOf(findAll(byAttr(root, 'data-role', 'au-pending'), (n) => hasCls(n, 'au-pi') && n.getAttribute('data-store') === 'c')[0]), /有 1 份沒送出的草稿/);
  un();
  const root2 = new FakeElement('div');
  const d = opsData();
  d.ops_records.push(rec('c', '2026-12', 100), rec('d', '2026-12', 90), rec('e', '2026-12', 95));
  const { ctx: ctx2 } = makeCtx({ getAll: { ok: true, data: d } });
  invalidate();
  const un2 = mountOps(root2, ctx2);
  await flush();
  assert.equal(byAttr(root2, 'data-role', 'au-pending'), null);
  un2();
});

await at('年份下拉：資料有 2027 → 2027、2026（新的在前、預設今年）；沒有資料只有今年；選項不重複（2026-12-23）', async () => {
  const opts = (root, id) => findAll(byId(root, id), (n) => n.tagName === 'OPTION').map((n) => n.getAttribute('value'));
  // 盤點：今年固定 2026，資料另有 2027 → 兩年、新的在前，預設選最新
  reset();
  const r1 = new FakeElement('div');
  const d1 = stockData(); d1.records.push(rec('a', '2027-01', 90));
  const { ctx: c1 } = makeCtx({ getAll: { ok: true, data: d1 } });
  const u1 = mountStock(r1, c1);
  await flush();
  assert.deepEqual(opts(r1, 'overview-year'), ['2027', '2026']);
  assert.equal(byId(r1, 'overview-year').value, '2026', '預設選今年（資料裡的未來年份不搶預設）');
  u1();
  // 營運：同上
  reset();
  const r2 = new FakeElement('div');
  const d2 = opsData(); d2.ops_records.push(rec('a', '2027-02', 90));
  const { ctx: c2 } = makeCtx({ getAll: { ok: true, data: d2 } });
  const u2 = mountOps(r2, c2);
  await flush();
  assert.deepEqual(opts(r2, 'ops-overview-year'), ['2027', '2026']);
  u2();
  // 沒有資料 → 只有今年（行為同改之前）
  reset();
  const r3 = new FakeElement('div');
  const { ctx: c3 } = makeCtx({ getAll: { ok: true, data: { config: { stores }, ops_records: [], ops_details: [] } } });
  const u3 = mountOps(r3, c3);
  await flush();
  assert.deepEqual(opts(r3, 'ops-overview-year'), ['2026']);
  u3();
});

if (failures.length) {
  for (const { name, e } of failures) console.error('x ' + name + '\n  ' + (e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n  ') : e));
}
console.log(`通過 ${passed}/${passed + failures.length}`);
process.exit(failures.length ? 1 : 0);
