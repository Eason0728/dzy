// test/audit-ops.test.mjs —— T2-5 驗收：modules/audit-ops/**（營運稽核表：搬遷，不是重寫）
// 跑法：node test/audit-ops.test.mjs
//
// 稽核系統是會計每個月實際在用的正式系統，這裡全程不打真實網路（ctx.api.call 全部造假）、
// 不依賴後端。DOM stub／事件系統／localStorage stub 的做法照抄
// test/audit-stock-fill.test.mjs（T2-3 已驗收的範本）——沒有 jsdom，自己刻一份最小 DOM。
//
// ⚠ modules/audit-shared/api.js 的快取（cache／inFlight）是 module-level 單例，跨測試段落
// 會殘留，所以每個測試段落開始前都呼叫 resetAll()（invalidate + 還原時鐘 + 清空 localStorage）。
//
// 這張表不能拿掉的兩條規則（任務指示明講：拿掉任何一條就是把這張表變成裝飾品）：
// ①未完成的項目必填說明 ②稽核人員必填。段落 D／E 各自獨立驗證這兩條，
// 對應的變異測試（拿掉「未完成必填說明」那段程式碼）另外在回報裡跑，不寫進本檔。

'use strict';

import assert from 'node:assert/strict';
import { esc, datetime, date, roc, money } from '../platform/fmt.js';
import { validateManifest } from '../platform/manifest-check.js';
import { getAll, invalidate, __setClock } from '../modules/audit-shared/api.js';
import { OpsChecklist } from '../modules/audit-shared/umd-bridge.js';
import * as FillSubmit from '../modules/audit-ops/views/fill-submit.js';

// ============================================================
// 0. 事件系統（含手刻的冒泡邏輯，照抄 test/audit-stock-fill.test.mjs）
// ============================================================

function withEvents(Base) {
  return class extends Base {
    constructor(...args) {
      super(...args);
      this._listeners = {};
    }
    addEventListener(type, fn) {
      (this._listeners[type] = this._listeners[type] || []).push(fn);
    }
    removeEventListener(type, fn) {
      const arr = this._listeners[type];
      if (!arr) return;
      const i = arr.indexOf(fn);
      if (i !== -1) arr.splice(i, 1);
    }
    dispatchEvent(event) {
      if (event.target === undefined || event.target === null) event.target = this;
      let node = this;
      while (node) {
        const list = (node._listeners && node._listeners[event.type]) || [];
        for (const fn of list.slice()) fn.call(node, event);
        if (!event.bubbles) break;
        node = node.parentNode || null;
      }
      return true;
    }
  };
}

function makeEvent(type, opts) {
  return Object.assign({ type, bubbles: false }, opts);
}

// ============================================================
// 1. 最小 DOM stub
// ============================================================

class FakeClassList {
  constructor() {
    this._set = new Set();
  }
  add(...names) {
    for (const n of names) if (n) this._set.add(n);
  }
  remove(...names) {
    for (const n of names) this._set.delete(n);
  }
  contains(name) {
    return this._set.has(name);
  }
  toString() {
    return [...this._set].join(' ');
  }
}

class FakeElement extends withEvents(Object) {
  constructor(tagName) {
    super();
    this.tagName = String(tagName || 'div').toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.classList = new FakeClassList();
    this.style = {};
    this._attrs = {};
    this._textContent = '';
    this._innerHTML = '';
    this.value = '';
    this.hidden = false;
    this.disabled = false;
  }

  get className() {
    return this.classList.toString();
  }
  set className(v) {
    this.classList = new FakeClassList();
    String(v).split(/\s+/).filter(Boolean).forEach((c) => this.classList.add(c));
  }

  setAttribute(name, value) {
    this._attrs[name] = String(value);
    if (name === 'value') this.value = String(value);
  }
  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this._attrs, name) ? this._attrs[name] : null;
  }
  hasAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this._attrs, name);
  }
  removeAttribute(name) {
    delete this._attrs[name];
  }

  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  removeChild(child) {
    const i = this.children.indexOf(child);
    if (i !== -1) this.children.splice(i, 1);
    child.parentNode = null;
    return child;
  }
  contains(node) {
    let n = node;
    while (n) {
      if (n === this) return true;
      n = n.parentNode;
    }
    return false;
  }

  // ⚠ 這支 stub 原本照抄 test/audit-stock-fill.test.mjs 沒有補 firstChild：那份範本裡每個
  // render 函式在同一段測試中最多只被觀察一次，沒有測試會在同一個容器上重繪兩次後
  // 再斷言內容，所以「`while (el.firstChild) el.removeChild(...)` 清空重繪」這個清單／
  // 篩選鈕大量使用的慣用法從沒被真正跑到過。本檔的測試會在同一個容器上重繪多次
  // （送出擋下後切篩選、點判定鈕後重畫清單……），沒有 firstChild 這個清空迴圈永遠不會
  // 執行（`undefined` 恆假），新內容會疊在舊內容後面而不是取代它——這裡補上，讓 stub
  // 更貼近真實 DOM，不影響任何應用程式碼。
  get firstChild() {
    return this.children.length ? this.children[0] : null;
  }

  get textContent() {
    return this._textContent;
  }
  set textContent(v) {
    this._textContent = String(v);
    this.children = [];
  }
  get innerHTML() {
    return this._innerHTML;
  }
  set innerHTML(v) {
    this._innerHTML = String(v);
    this.children = [];
  }
}

class FakeDocument extends withEvents(Object) {
  constructor() {
    super();
    this.body = new FakeElement('body');
  }
  createElement(tag) {
    return new FakeElement(tag);
  }
}

const fakeDocument = new FakeDocument();
globalThis.document = fakeDocument;

// ---- 最小 localStorage stub（草稿功能靠它）----
class FakeStorage {
  constructor() {
    this._data = new Map();
  }
  getItem(k) {
    return this._data.has(k) ? this._data.get(k) : null;
  }
  setItem(k, v) {
    this._data.set(String(k), String(v));
  }
  removeItem(k) {
    this._data.delete(k);
  }
  key(i) {
    const keys = [...this._data.keys()];
    return i >= 0 && i < keys.length ? keys[i] : null;
  }
  get length() {
    return this._data.size;
  }
  clear() {
    this._data.clear();
  }
}
globalThis.localStorage = new FakeStorage();

// ============================================================
// 2. 樹狀查找／事件觸發小工具（照抄 test/audit-stock-fill.test.mjs）
// ============================================================

function findDescendant(root, predicate) {
  if (!root || !root.children) return null;
  for (const child of root.children) {
    if (predicate(child)) return child;
    const found = findDescendant(child, predicate);
    if (found) return found;
  }
  return null;
}

function findAllDescendants(root, predicate, acc = []) {
  if (!root || !root.children) return acc;
  for (const child of root.children) {
    if (predicate(child)) acc.push(child);
    findAllDescendants(child, predicate, acc);
  }
  return acc;
}

function byId(root, id) {
  return findDescendant(root, (n) => n.getAttribute && n.getAttribute('id') === id);
}
function allByClass(root, cls) {
  return findAllDescendants(root, (n) => n.classList && n.classList.contains(cls));
}
function byDataAttr(root, name, value) {
  return findDescendant(root, (n) => n.getAttribute && n.getAttribute(name) === value);
}
function allByDataAttr(root, name, value) {
  return findAllDescendants(root, (n) => n.getAttribute && n.getAttribute(name) === value);
}
/** 總覽格子一格同時帶 data-store 與 data-month（同一店有 12 個月份格），要兩個一起比對才找得到正確那格。 */
function gridCell(root, store, month) {
  return findDescendant(root, (n) =>
    n.getAttribute && n.getAttribute('data-store') === store && n.getAttribute('data-month') === month);
}

function fireClick(node) {
  node.dispatchEvent(makeEvent('click', { bubbles: true, target: node }));
}
function fireInput(node, value) {
  node.value = value;
  node.dispatchEvent(makeEvent('input', { bubbles: true, target: node }));
}
function fireChange(node, value) {
  node.value = value;
  node.dispatchEvent(makeEvent('change', { bubbles: true, target: node }));
}

/** 等待 microtask/setImmediate 佇列跑過幾輪，讓 async 呼叫鏈落地（做法同 audit-stock 範本）。 */
function flush(rounds = 10) {
  return new Promise((resolve) => {
    let n = rounds;
    (function step() {
      if (n-- <= 0) return resolve();
      setImmediate(step);
    })();
  });
}

// ============================================================
// 3. 假 ctx／假資料
// ============================================================

function resetAll() {
  invalidate();
  __setClock(null);
  globalThis.localStorage.clear();
}

function makeConfig(overrides) {
  return Object.assign({
    stores: [
      { code: 'sxl-gf', name: '小辛辣光復', order: 1 },
      { code: 'ck', name: '央廚', order: 2 }
    ]
  }, overrides);
}

/** 造一個假 ctx；state 記錄所有呼叫，供斷言用。 */
function makeFakeCtx(overrides) {
  const state = {
    apiCalls: [],
    toasts: [],
    loadingCalls: [],
    navCalls: [],
    apiHandlers: {}
  };

  const ctx = {
    user: { id: 'u001', name: '王會計', role: 'accountant', node: '' },
    can: () => true,
    api: {
      call: async (backendId, action, payload) => {
        state.apiCalls.push({ backendId, action, payload });
        const handler = state.apiHandlers[action];
        if (typeof handler === 'function') return handler(payload);
        if (handler !== undefined) return handler;
        return { ok: true, data: {} };
      }
    },
    ui: {
      toast: (message, type) => { state.toasts.push({ message, type }); },
      loading: (on) => { state.loadingCalls.push(on); },
      confirm: async () => { throw new Error('不該呼叫 ctx.ui.confirm()：舊版 ops.js 沒有覆蓋確認流程，只有一段行內提示'); },
      dialog: () => { throw new Error('不該呼叫 ctx.ui.dialog()'); },
      signaturePad: () => { throw new Error('不該呼叫 ctx.ui.signaturePad()'); }
    },
    fmt: { esc, datetime, date, roc, money },
    nav: (viewId, params) => { state.navCalls.push({ viewId, params }); },
    viewId: 'fill',
    params: {}
  };

  Object.assign(ctx, overrides);
  return { ctx, state };
}

function okGetAll(data) {
  return { ok: true, data };
}

// ============================================================
// 4. 測試小工具
// ============================================================

let passed = 0;
let failed = 0;
const failures = [];

function t(name, fn) {
  try {
    fn();
    passed++;
  } catch (err) {
    failed++;
    failures.push({ name, err });
  }
}

async function at(name, fn) {
  try {
    await fn();
    passed++;
  } catch (err) {
    failed++;
    failures.push({ name, err });
  }
}

const { mountFill } = await import('../modules/audit-ops/views/fill.js');
const { mountOverview } = await import('../modules/audit-ops/views/overview.js');
const { mountReport } = await import('../modules/audit-ops/views/report.js');
const auditOpsIndex = (await import('../modules/audit-ops/index.js')).default;
const auditOpsManifest = (await import('../modules/audit-ops/manifest.js')).default;

// ============================================================
// A. manifest：19 項四大類完整、通過 manifest-check.js
// ============================================================

t('manifest：audit-ops 通過 platform/manifest-check.js，errors 為空陣列', () => {
  const r = validateManifest(auditOpsManifest);
  assert.deepEqual(r.errors, [], 'errors 應為空陣列，實際：' + JSON.stringify(r.errors));
  assert.equal(r.ok, true);
});

t('manifest：分頁依 spec §4.5 摘要表列 overview／fill／report／my 四個', () => {
  const ids = auditOpsManifest.views.map((v) => v.id);
  assert.deepEqual(ids, ['overview', 'fill', 'report', 'my']);
});

t('manifest：ns 與 backend 都是 audit，與 audit-stock 共用同一支後端', () => {
  assert.equal(auditOpsManifest.ns, 'audit');
  assert.equal(auditOpsManifest.backend, 'audit');
});

t('OpsChecklist：19 項，四大類（消防安全／營運／環境清潔／食安）分組數量完整（7/2/6/4）', () => {
  assert.equal(OpsChecklist.total, 19);
  assert.equal(OpsChecklist.flat.length, 19);
  const byGroup = {};
  OpsChecklist.flat.forEach((it) => { byGroup[it.group] = (byGroup[it.group] || 0) + 1; });
  assert.deepEqual(byGroup, { '消防安全': 7, '營運': 2, '環境清潔': 6, '食安': 4 });
});

// ============================================================
// B. 純函式（fill-submit.js）——這張表存在的理由：兩條規則各自獨立驗證
// ============================================================

t('規則①稽核人員必填：auditorError 對空字串／空白字串回錯誤訊息', () => {
  assert.equal(FillSubmit.auditorError(''), '請填稽核人員。');
  assert.equal(FillSubmit.auditorError('   '), '請填稽核人員。');
  assert.equal(FillSubmit.auditorError(undefined), '請填稽核人員。');
});

t('規則①稽核人員必填：auditorError 對有效字串回 null（對照組）', () => {
  assert.equal(FillSubmit.auditorError('王會計'), null);
});

t('規則②未完成必填說明：missingNoteError 對「未完成且沒填說明」回錯誤（單筆）', () => {
  const details = [{ item_id: 'c0g0i0', cat: '營運管理', group: '消防安全', text: '一家店至少兩支滅火器', verdict: '未完成', track: false, note: '' }];
  const err = FillSubmit.missingNoteError(details);
  assert.ok(err, '應該回傳錯誤物件');
  assert.equal(err.count, 1);
  assert.ok(err.message.includes('未完成'), '訊息要提到「未完成」：' + err.message);
  assert.ok(err.message.includes('沒填說明'), '訊息要提到「沒填說明」：' + err.message);
});

t('規則②未完成必填說明：missingNoteError 對「未完成但已填說明」回 null（對照組，證明真的是因為沒填說明）', () => {
  const details = [{ item_id: 'c0g0i0', cat: '營運管理', group: '消防安全', text: '一家店至少兩支滅火器', verdict: '未完成', track: false, note: '壓力錶指針在紅區' }];
  assert.equal(FillSubmit.missingNoteError(details), null);
});

t('規則②未完成必填說明：合格／未檢查的項目不需要說明', () => {
  const details = [
    { item_id: 'a', cat: 'c', group: 'g', text: 't1', verdict: '合格', track: false, note: '' },
    { item_id: 'b', cat: 'c', group: 'g', text: 't2', verdict: '未檢查', track: false, note: '' }
  ];
  assert.equal(FillSubmit.missingNoteError(details), null);
});

t('missingNoteError 訊息超過 3 項時只列前 3 項並加「等」（逐字元照抄 ops.js submit()）', () => {
  const details = ['甲', '乙', '丙', '丁'].map((text, i) => ({
    item_id: 'i' + i, cat: 'c', group: 'g', text, verdict: '未完成', track: false, note: ''
  }));
  const err = FillSubmit.missingNoteError(details);
  assert.equal(err.count, 4);
  assert.ok(err.message.includes('甲、乙、丙'), '應列出前 3 項：' + err.message);
  assert.ok(err.message.includes('等'), '超過 3 項要加「等」：' + err.message);
  assert.ok(!err.message.includes('丁'), '第 4 項不該出現在訊息裡：' + err.message);
});

t('validate()：稽核人員沒填時只回這一條，不疊加未完成說明的錯誤（同舊版短路順序）', () => {
  const details = [{ item_id: 'a', cat: 'c', group: 'g', text: 't', verdict: '未完成', track: false, note: '' }];
  const errors = FillSubmit.validate({ auditor: '', details });
  assert.deepEqual(errors, ['請填稽核人員。']);
});

t('counts()／buildRecord()：合格率計算正確（10 合格／2 未完成／7 未檢查，分母固定 19 項）', () => {
  const entries = FillSubmit.blankEntries();
  const ids = OpsChecklist.flat.map((it) => it.id);
  for (let i = 0; i < 10; i++) entries[ids[i]] = { verdict: '合格', track: false, note: '' };
  for (let i = 10; i < 12; i++) entries[ids[i]] = { verdict: '未完成', track: false, note: '理由' };
  // 其餘 7 項維持未檢查（emptyEntry() 預設）

  const c = FillSubmit.counts(entries);
  assert.equal(c.total, 19);
  assert.equal(c.pass, 10);
  assert.equal(c.fail, 2);
  assert.equal(c.pending, 7);
  assert.equal(c.pass_rate, 53, '10/19 四捨五入應為 53%（Math.round(10/19*100)）');

  const details = FillSubmit.detailList(entries);
  const record = FillSubmit.buildRecord({ store: 'sxl-gf', month: '2026-08', auditor: '王會計', details });
  assert.equal(record.record_key, 'sxl-gf_2026-08');
  assert.equal(record.total_count, 19);
  assert.equal(record.pass_count, 10);
  assert.equal(record.fail_count, 2);
  assert.equal(record.pending_count, 7);
  assert.equal(record.pass_rate, 53);
  assert.equal(record.auditor, '王會計');
});

// ============================================================
// C. 沒有 audit.write 權限：看不到送出控制項（fill／overview 各驗一次）
// ============================================================

await at('fill：沒有 audit.write 權限，整個填寫表單（含送出鈕）都不顯示，完全不呼叫後端', async () => {
  resetAll();
  const root = new FakeElement('div');
  const { ctx, state } = makeFakeCtx({ can: () => false });

  const unmount = mountFill(root, ctx);
  await flush();

  assert.equal(byId(root, 'ops-submit'), null, '沒有寫入權限，不該看到送出鈕');
  assert.equal(byId(root, 'ops-store'), null, '沒有寫入權限，整個填寫表單都不該畫出來');
  assert.equal(state.apiCalls.length, 0, '沒有寫入權限時完全不必呼叫後端');

  unmount();
});

await at('overview：沒有 audit.write 權限時看不到「開始稽核」鈕', async () => {
  resetAll();
  const root = new FakeElement('div');
  const { ctx, state } = makeFakeCtx({ can: () => false });
  state.apiHandlers.getAll = () => okGetAll({ config: makeConfig(), ops_records: [] });

  const unmount = mountOverview(root, ctx);
  await flush();

  assert.equal(byId(root, 'btn-start-ops'), null, '沒有寫入權限，不該看到開始稽核鈕');

  unmount();
});

// ============================================================
// D. 規則①（稽核人員必填）在真實 DOM 流程中會被擋下
// ============================================================

await at('送出：稽核人員沒填 → 被擋下，不呼叫後端 submitOpsAudit，訊息顯示「請填稽核人員。」', async () => {
  resetAll();
  const root = new FakeElement('div');
  const { ctx, state } = makeFakeCtx();
  state.apiHandlers.getAll = () => okGetAll({ config: makeConfig(), ops_records: [], ops_details: [] });
  state.apiHandlers.submitOpsAudit = () => ({ ok: true, record_key: 'sxl-gf_2026-08' });

  const unmount = mountFill(root, ctx);
  await flush();

  // 刻意不填 #ops-auditor，直接送出
  fireClick(byId(root, 'ops-submit'));
  await flush();

  const submitCalls = state.apiCalls.filter((c) => c.action === 'submitOpsAudit');
  assert.equal(submitCalls.length, 0, '稽核人員沒填應該擋下送出，後端 submitOpsAudit 完全不該被呼叫');

  const msgEl = byId(root, 'ops-message');
  assert.equal(msgEl.hidden, false, '應該顯示訊息');
  assert.equal(msgEl.textContent, '請填稽核人員。');

  unmount();
});

// ============================================================
// E. 規則②（未完成必填說明）在真實 DOM 流程中會被擋下
// ============================================================

await at('送出：填了稽核人員、但有一項判「未完成」沒填說明 → 被擋下，篩選自動切到「未完成」', async () => {
  resetAll();
  const root = new FakeElement('div');
  const { ctx, state } = makeFakeCtx();
  state.apiHandlers.getAll = () => okGetAll({ config: makeConfig(), ops_records: [], ops_details: [] });
  state.apiHandlers.submitOpsAudit = () => ({ ok: true, record_key: 'sxl-gf_2026-08' });

  const unmount = mountFill(root, ctx);
  await flush();

  fireInput(byId(root, 'ops-auditor'), '王會計');

  // 找第一個「未完成」鈕，點下去（不補說明）
  const firstFailBtn = allByDataAttr(root, 'data-verdict', '未完成')[0];
  assert.ok(firstFailBtn, '應該找得到至少一個「未完成」鈕（19 項都在畫面上）');
  fireClick(firstFailBtn);
  await flush();

  fireClick(byId(root, 'ops-submit'));
  await flush();

  const submitCalls = state.apiCalls.filter((c) => c.action === 'submitOpsAudit');
  assert.equal(submitCalls.length, 0, '未完成缺說明應該擋下送出，後端 submitOpsAudit 完全不該被呼叫');

  const msgEl = byId(root, 'ops-message');
  assert.equal(msgEl.hidden, false, '應該顯示訊息');
  assert.ok(msgEl.textContent.includes('未完成'), '訊息要提到未完成：' + msgEl.textContent);
  assert.ok(msgEl.textContent.includes('沒填說明'), '訊息要提到沒填說明：' + msgEl.textContent);

  const failFilterBtn = byDataAttr(root, 'data-filter', 'fail');
  assert.ok(failFilterBtn.classList.contains('sel'), '篩選應該自動切到「未完成」，方便直接補說明');

  unmount();
});

await at('送出：補上說明後同一項可以正常送出（對照組，證明上一條真的是因為沒填說明擋下）', async () => {
  resetAll();
  const root = new FakeElement('div');
  const { ctx, state } = makeFakeCtx();
  state.apiHandlers.getAll = () => okGetAll({ config: makeConfig(), ops_records: [], ops_details: [] });
  state.apiHandlers.submitOpsAudit = () => ({ ok: true, record_key: 'sxl-gf_2026-08' });

  const unmount = mountFill(root, ctx);
  await flush();

  fireInput(byId(root, 'ops-auditor'), '王會計');

  const firstFailBtn = allByDataAttr(root, 'data-verdict', '未完成')[0];
  fireClick(firstFailBtn);
  await flush();

  const noteEl = allByClass(root, 'ops-note')[0];
  fireInput(noteEl, '壓力錶指針在紅區，已聯絡廠商更換');
  await flush();

  fireClick(byId(root, 'ops-submit'));
  await flush();

  const submitCalls = state.apiCalls.filter((c) => c.action === 'submitOpsAudit');
  assert.equal(submitCalls.length, 1, '補上說明後應該可以成功送出');

  unmount();
});

// ============================================================
// F. 19 項四大類在畫面上完整呈現
// ============================================================

await at('畫面：19 項全部呈現，分成 4 個群組標題（消防安全／營運／環境清潔／食安）', async () => {
  resetAll();
  const root = new FakeElement('div');
  const { ctx, state } = makeFakeCtx();
  state.apiHandlers.getAll = () => okGetAll({ config: makeConfig(), ops_records: [], ops_details: [] });

  const unmount = mountFill(root, ctx);
  await flush();

  const items = allByClass(root, 'ops-item');
  assert.equal(items.length, 19, '預設篩選「全部」應顯示全部 19 項');

  const groups = findAllDescendants(root, (n) => n.tagName === 'H3' && n.classList.contains('ops-group'));
  const groupTexts = groups.map((g) => g.innerHTML);
  assert.equal(groups.length, 4, '應該有 4 個群組標題');
  ['消防安全', '營運', '環境清潔', '食安'].forEach((name) => {
    assert.ok(groupTexts.some((t2) => t2.includes(name)), '群組標題應包含「' + name + '」：' + JSON.stringify(groupTexts));
  });

  unmount();
});

// ============================================================
// G. 合格率計算正確（透過真實送出流程驗證，端到端）
// ============================================================

await at('送出：10 項合格／2 項未完成（已填說明）／7 項未檢查 → payload 的 pass_rate 為 53', async () => {
  resetAll();
  const root = new FakeElement('div');
  const { ctx, state } = makeFakeCtx();
  state.apiHandlers.getAll = () => okGetAll({ config: makeConfig(), ops_records: [], ops_details: [] });
  state.apiHandlers.submitOpsAudit = () => ({ ok: true, record_key: 'sxl-gf_2026-08' });

  const unmount = mountFill(root, ctx);
  await flush();

  fireInput(byId(root, 'ops-auditor'), '王會計');

  const items = allByClass(root, 'ops-item');
  assert.equal(items.length, 19);

  for (let i = 0; i < 10; i++) {
    const passBtn = findDescendant(items[i], (n) => n.getAttribute && n.getAttribute('data-verdict') === '合格');
    fireClick(passBtn);
  }
  for (let i = 10; i < 12; i++) {
    const failBtn = findDescendant(items[i], (n) => n.getAttribute && n.getAttribute('data-verdict') === '未完成');
    fireClick(failBtn);
    const noteEl = findDescendant(items[i], (n) => n.classList && n.classList.contains('ops-note'));
    fireInput(noteEl, '缺失說明 ' + i);
  }
  await flush();

  fireClick(byId(root, 'ops-submit'));
  await flush();

  const submitCalls = state.apiCalls.filter((c) => c.action === 'submitOpsAudit');
  assert.equal(submitCalls.length, 1, '應該成功送出一次');
  const record = submitCalls[0].payload.record;
  assert.equal(record.total_count, 19);
  assert.equal(record.pass_count, 10);
  assert.equal(record.fail_count, 2);
  assert.equal(record.pending_count, 7);
  assert.equal(record.pass_rate, 53, '10/19 應為 53%');
  assert.equal(record.auditor, '王會計');

  const payloadDetails = submitCalls[0].payload.details;
  assert.equal(payloadDetails.length, 19, '明細應該是全部 19 項（不只是有動過的項目）');

  unmount();
});

// ============================================================
// H. 送出成功後 invalidate() 有被呼叫
// ============================================================

await at('送出成功後：共用快取被 invalidate，下一次 getAll() 會重新打後端', async () => {
  resetAll();
  const root = new FakeElement('div');
  const { ctx, state } = makeFakeCtx();
  let getAllHits = 0;
  state.apiHandlers.getAll = () => {
    getAllHits++;
    return okGetAll({ config: makeConfig(), ops_records: [], ops_details: [] });
  };
  state.apiHandlers.submitOpsAudit = () => ({ ok: true, record_key: 'sxl-gf_2026-08' });

  const unmount = mountFill(root, ctx);
  await flush();
  assert.equal(getAllHits, 1, '掛載時打了一次 getAll（基準線）');

  fireInput(byId(root, 'ops-auditor'), '王會計');
  // 全部 19 項都標「合格」：最簡單能通過驗證、送出成功的組合
  allByDataAttr(root, 'data-verdict', '合格').forEach((btn) => fireClick(btn));
  await flush();

  fireClick(byId(root, 'ops-submit'));
  await flush();

  const submitCalls = state.apiCalls.filter((c) => c.action === 'submitOpsAudit');
  assert.equal(submitCalls.length, 1, '送出應該成功一次');
  assert.deepEqual(state.navCalls[state.navCalls.length - 1].viewId, 'report', '送出成功後應該導到報告頁');

  const beforeExtraGetAll = getAllHits;
  await getAll(ctx);
  assert.equal(getAllHits, beforeExtraGetAll + 1,
    '送出成功後快取應該已經被 invalidate()，下一次 getAll() 要重新打後端，而不是吃舊快取');

  unmount();
});

// ============================================================
// H2. 試跑模式（?dryrun=1）：submit() 回 {ok:true,data:{dryRun:true}} → 不能當成功（2026-10-29）
// ============================================================

await at('★試跑模式送出：toast 提示未寫入、草稿保留、不導頁、不呼叫後端 submitOpsAudit', async () => {
  resetAll();
  globalThis.window = { location: { search: '?dryrun=1' } };
  try {
    const root = new FakeElement('div');
    const { ctx, state } = makeFakeCtx();
    state.apiHandlers.getAll = () => okGetAll({ config: makeConfig(), ops_records: [], ops_details: [] });
    state.apiHandlers.submitOpsAudit = () => ({ ok: true, record_key: 'sxl-gf_2026-08' });
    const unmount = mountFill(root, ctx);
    await flush();
    fireInput(byId(root, 'ops-auditor'), '王會計');
    allByDataAttr(root, 'data-verdict', '合格').forEach((btn) => fireClick(btn));
    await flush();
    const store = byId(root, 'ops-store').value, month = byId(root, 'ops-month').value;
    const hasDraft = () => !!FillSubmit.loadDraft(ctx.user.id, store + "_" + month);
    assert.equal(hasDraft(), true, '送出前草稿存在');
    const navBefore = state.navCalls.length;

    fireClick(byId(root, 'ops-submit'));
    await flush();

    assert.equal(state.apiCalls.filter((c) => c.action === 'submitOpsAudit').length, 0, '試跑：後端不該被呼叫');
    assert.equal(state.navCalls.length, navBefore, '試跑：不該導頁');
    assert.equal(hasDraft(), true, '試跑：草稿不該被清掉');
    assert.ok(state.toasts.some((x) => x.type === 'ok' && x.message.includes('試跑') && x.message.includes('未')), '試跑：toast 要提示試跑／未寫入，實際：' + JSON.stringify(state.toasts));
    assert.ok(!state.toasts.some((x) => x.message === '營運稽核已送出'), '試跑：不能說「已送出」');
    unmount();
  } finally {
    delete globalThis.window;
  }
});

await at('★點「追蹤」後頁頂統計的「追蹤 N」立刻更新（onTrackClick 要 renderStats，2026-10-29）', async () => {
  resetAll();
  const root = new FakeElement('div');
  const { ctx, state } = makeFakeCtx();
  state.apiHandlers.getAll = () => okGetAll({ config: makeConfig(), ops_records: [], ops_details: [] });
  const unmount = mountFill(root, ctx);
  await flush();
  const statTrack = byId(root, 'ops-s-track');
  assert.ok(statTrack, '統計列要有 #ops-s-track');
  assert.equal(statTrack.textContent, '0');
  fireClick(allByDataAttr(root, 'data-track', '1')[0]);
  await flush();
  assert.equal(statTrack.textContent, '1', '點一次追蹤 → 統計 1');
  fireClick(allByDataAttr(root, 'data-track', '1')[0]);
  await flush();
  assert.equal(statTrack.textContent, '0', '再點一次取消 → 統計回 0');
  unmount();
});

// ============================================================
// I. 追蹤／再點一次取消（回未檢查）等互動細節
// ============================================================

await at('互動：判定按鈕再點一次會取消（回未檢查）；追蹤鈕會切換星號文字', async () => {
  resetAll();
  const root = new FakeElement('div');
  const { ctx, state } = makeFakeCtx();
  state.apiHandlers.getAll = () => okGetAll({ config: makeConfig(), ops_records: [], ops_details: [] });

  const unmount = mountFill(root, ctx);
  await flush();

  const firstItem = allByClass(root, 'ops-item')[0];
  const passBtn = findDescendant(firstItem, (n) => n.getAttribute && n.getAttribute('data-verdict') === '合格');
  fireClick(passBtn);
  await flush();
  let refreshedItem = allByClass(root, 'ops-item')[0];
  assert.ok(refreshedItem.classList.contains('is-pass'), '點合格後該列應加上 is-pass');

  const passBtnAgain = findDescendant(refreshedItem, (n) => n.getAttribute && n.getAttribute('data-verdict') === '合格');
  fireClick(passBtnAgain);
  await flush();
  refreshedItem = allByClass(root, 'ops-item')[0];
  assert.ok(!refreshedItem.classList.contains('is-pass'), '再點一次應該取消，回到未檢查');
  assert.ok(!refreshedItem.classList.contains('is-fail'));

  const trackBtn = findDescendant(refreshedItem, (n) => n.classList && n.classList.contains('ops-tbtn'));
  assert.equal(trackBtn.textContent, '☆');
  assert.equal(trackBtn.getAttribute('aria-label'), '加入追蹤');
  fireClick(trackBtn);
  await flush();
  refreshedItem = allByClass(root, 'ops-item')[0];
  const trackBtnAfter = findDescendant(refreshedItem, (n) => n.classList && n.classList.contains('ops-tbtn'));
  assert.equal(trackBtnAfter.textContent, '★');
  assert.equal(trackBtnAfter.getAttribute('aria-label'), '追蹤中，再點取消');

  unmount();
});

// ============================================================
// J. 篩選鈕真的會過濾清單
// ============================================================

await at('篩選：切到「未完成」只顯示判定為未完成的項目', async () => {
  resetAll();
  const root = new FakeElement('div');
  const { ctx, state } = makeFakeCtx();
  state.apiHandlers.getAll = () => okGetAll({ config: makeConfig(), ops_records: [], ops_details: [] });

  const unmount = mountFill(root, ctx);
  await flush();

  const failBtn = allByDataAttr(root, 'data-verdict', '未完成')[0];
  fireClick(failBtn);
  await flush();

  fireClick(byDataAttr(root, 'data-filter', 'fail'));
  await flush();

  const shown = allByClass(root, 'ops-item');
  assert.equal(shown.length, 1, '篩選「未完成」後應該只剩 1 項');
  assert.ok(shown[0].classList.contains('is-fail'));

  unmount();
});

// ============================================================
// K. overview.js：已稽核格子可點、導到報告頁並帶正確 store/month；輪休格子不可點
// ============================================================

// 總覽的年份下拉預設是「今年」（台北時間），下面兩條看的是 2026 年的格子 → 把「現在」固定在 2026 年。
// 固定在 12 月：要看的 2026-08／2026-01 不能是「本月」——手機版清單的本月那一列帶同樣的
// data-store／data-month、又排在表格前面，gridCell 會先抓到它。
const OPS_OVERVIEW_NOW = '2026-12-15T04:00:00Z';

await at('overview：已稽核的格子可點，點下去 ctx.nav 導到 report 並帶正確 store/month', () => withFakeNowOps(OPS_OVERVIEW_NOW, async () => {
  resetAll();
  const root = new FakeElement('div');
  const { ctx, state } = makeFakeCtx();
  state.apiHandlers.getAll = () => okGetAll({
    config: makeConfig(),
    ops_records: [{ record_key: 'sxl-gf_2026-08', store: 'sxl-gf', month: '2026-08', status: '已稽核', pass_rate: 90 }]
  });

  const unmount = mountOverview(root, ctx);
  await flush();

  const cell = byDataAttr(root, 'data-clickable', '1');
  assert.ok(cell, '已稽核的格子應該標記 data-clickable');
  assert.equal(cell.getAttribute('data-store'), 'sxl-gf');
  assert.equal(cell.getAttribute('data-month'), '2026-08');

  fireClick(cell);
  await flush();

  assert.deepEqual(state.navCalls[state.navCalls.length - 1], { viewId: 'report', params: { store: 'sxl-gf', month: '2026-08' } });

  unmount();
}));

await at('overview：輪休的格子顯示「本月不稽核」、不可點；沒有紀錄顯示「—」', () => withFakeNowOps(OPS_OVERVIEW_NOW, async () => {
  resetAll();
  const root = new FakeElement('div');
  const { ctx, state } = makeFakeCtx();
  state.apiHandlers.getAll = () => okGetAll({
    config: makeConfig(),
    ops_records: [{ record_key: 'sxl-gf_2026-08', store: 'sxl-gf', month: '2026-08', status: '輪休' }]
  });

  const unmount = mountOverview(root, ctx);
  await flush();

  const cell = gridCell(root, 'sxl-gf', '2026-08');
  assert.equal(cell.getAttribute('data-clickable'), null, '輪休格子不該可點');
  assert.equal(cell.textContent, '本月不稽核');

  const emptyCell = gridCell(root, 'sxl-gf', '2026-01');
  assert.equal(emptyCell.textContent, '—', '同一家店沒紀錄的其他月份應顯示 —');

  unmount();
}));

await at('overview：點「開始稽核」導到 fill 分頁', async () => {
  resetAll();
  const root = new FakeElement('div');
  const { ctx, state } = makeFakeCtx();
  state.apiHandlers.getAll = () => okGetAll({ config: makeConfig(), ops_records: [] });

  const unmount = mountOverview(root, ctx);
  await flush();

  fireClick(byId(root, 'btn-start-ops'));
  await flush();

  assert.deepEqual(state.navCalls[state.navCalls.length - 1], { viewId: 'fill', params: undefined });

  unmount();
});

// ============================================================
// L. report.js：無紀錄／有紀錄兩種情境
// ============================================================

await at('report：無稽核紀錄時顯示「無稽核紀錄」，不崩潰', async () => {
  resetAll();
  const root = new FakeElement('div');
  const { ctx, state } = makeFakeCtx({ params: { store: 'sxl-gf', month: '2026-08' } });
  state.apiHandlers.getAll = () => okGetAll({ config: makeConfig(), ops_records: [], ops_details: [] });

  const unmount = mountReport(root, ctx);
  await flush();

  const empty = findDescendant(root, (n) => n.classList && n.classList.contains('report-empty'));
  assert.ok(empty, '應該顯示無稽核紀錄的提示');
  assert.equal(empty.textContent, '無稽核紀錄');

  unmount();
});

await at('report：有紀錄時顯示合格率、未完成清單擺最前面', async () => {
  resetAll();
  const root = new FakeElement('div');
  const { ctx, state } = makeFakeCtx({ params: { store: 'sxl-gf', month: '2026-08' } });
  const record = {
    record_key: 'sxl-gf_2026-08', store: 'sxl-gf', month: '2026-08', status: '已稽核',
    audit_date: '2026-08-15', auditor: '王會計', total_count: 19, pass_count: 17,
    fail_count: 1, pending_count: 1, track_count: 0, pass_rate: 89
  };
  const details = [
    { record_key: 'sxl-gf_2026-08', store: 'sxl-gf', month: '2026-08', item_id: 'c0g0i0', cat: '營運管理', group: '消防安全', text: '一家店至少兩支滅火器', verdict: '未完成', track: false, note: '壓力不足' }
  ];
  state.apiHandlers.getAll = () => okGetAll({ config: makeConfig(), ops_records: [record], ops_details: details });

  const unmount = mountReport(root, ctx);
  await flush();

  const rateEl = findDescendant(root, (n) => n.classList && n.classList.contains('report-rate'));
  assert.ok(rateEl.innerHTML.includes('89'), '應該顯示合格率 89%：' + rateEl.innerHTML);

  const failTable = findDescendant(root, (n) => n.classList && n.classList.contains('report-ops-fail'));
  assert.ok(failTable, '應該有未完成項目表格');

  unmount();
});

// ============================================================
// L2. report.js 年份下拉（2026-12-24）
// ============================================================

/** 把「現在」固定在某個時間點跑 fn（view 內部用 new Date() 取台北今年，要跨年只能假時鐘）。 */
async function withFakeNowOps(iso, fn) {
  const RealDate = Date;
  const fixed = new RealDate(iso).getTime();
  class FakeNow extends RealDate {
    constructor(...a) { if (a.length) super(...a); else super(fixed); }
    static now() { return fixed; }
  }
  globalThis.Date = FakeNow;
  try { return await fn(); } finally { globalThis.Date = RealDate; }
}
const opsSelectIds = (root) => findAllDescendants(root, (n) => n.tagName === 'SELECT').map((n) => n.getAttribute('id'));
const opsOptionValues = (sel) => sel.children.map((o) => o.getAttribute('value'));
const opsRep = (month, rate) => ({
  record_key: 'sxl-gf_' + month, store: 'sxl-gf', month, status: '已稽核', audit_date: month + '-15', auditor: '甲',
  total_count: 19, pass_count: 17, fail_count: 1, pending_count: 1, track_count: 0, pass_rate: rate
});

await at('report 年份下拉：在店別與月份之間、有 aria-label「年份」；只有 2026 一年也照樣顯示（選項＝auditYears()）', async () => {
  resetAll();
  const { auditYears } = await import('../modules/audit-shared/years.js');
  const root = new FakeElement('div');
  const { ctx, state } = makeFakeCtx({ params: { store: 'sxl-gf', month: '2026-08' } });
  state.apiHandlers.getAll = () => okGetAll({ config: makeConfig(), ops_records: [opsRep('2026-08', 89)], ops_details: [] });
  const unmount = mountReport(root, ctx);
  await flush();
  assert.deepEqual(opsSelectIds(root), ['opsreport-store', 'opsreport-year', 'opsreport-month']);
  const ys = byId(root, 'opsreport-year');
  assert.equal(ys.getAttribute('aria-label'), '年份');
  assert.deepEqual(opsOptionValues(ys), auditYears());
  assert.equal(ys.value, '2026');
  unmount();
});

await at('report 換年份：月份下拉改列那一年、沿用同一個月、內容重畫、不發請求；切回來恢復', async () => {
  resetAll();
  await withFakeNowOps('2027-03-10T04:00:00Z', async () => {
    const root = new FakeElement('div');
    const { ctx, state } = makeFakeCtx({ params: { store: 'sxl-gf', month: '2026-08' } });
    state.apiHandlers.getAll = () => okGetAll({ config: makeConfig(), ops_records: [opsRep('2026-08', 89), opsRep('2027-08', 95)], ops_details: [] });
    const unmount = mountReport(root, ctx);
    await flush();
    assert.deepEqual(opsOptionValues(byId(root, 'opsreport-year')), ['2026', '2027']);
    assert.equal(byId(root, 'opsreport-year').value, '2026', '網址帶 2026-08 → 2026');
    assert.ok(findDescendant(root, (n) => n.classList && n.classList.contains('report-rate')).innerHTML.includes('89'));
    const calls = state.apiCalls.length;
    fireChange(byId(root, 'opsreport-year'), '2027');
    await flush();
    const ms = byId(root, 'opsreport-month');
    assert.ok(opsOptionValues(ms).length === 12 && opsOptionValues(ms).every((v) => v.startsWith('2027-')));
    assert.equal(ms.value, '2027-08', '沿用八月');
    assert.ok(findDescendant(root, (n) => n.classList && n.classList.contains('report-rate')).innerHTML.includes('95'), '換到 2027 內容重畫');
    fireChange(byId(root, 'opsreport-year'), '2026');
    await flush();
    assert.equal(byId(root, 'opsreport-month').value, '2026-08');
    assert.ok(findDescendant(root, (n) => n.classList && n.classList.contains('report-rate')).innerHTML.includes('89'), '切回來恢復');
    assert.equal(state.apiCalls.length, calls, '換年份不發任何請求');
    unmount();
  });
});

await at('report 年份預設：沒帶網址月份 → 今年（2026-12-25 改：資料只有舊年也不退回舊年）', async () => {
  resetAll();
  await withFakeNowOps('2027-03-10T04:00:00Z', async () => {
    const root = new FakeElement('div');
    const { ctx, state } = makeFakeCtx({ params: {} });
    state.apiHandlers.getAll = () => okGetAll({ config: makeConfig(), ops_records: [opsRep('2026-08', 89)], ops_details: [] });
    const unmount = mountReport(root, ctx);
    await flush();
    assert.equal(byId(root, 'opsreport-year').value, '2027', '資料只到 2026 → 仍是今年 2027');
    assert.equal(byId(root, 'opsreport-month').value, '2027-03');
    unmount();
    resetAll();
    const root2 = new FakeElement('div');
    const c2 = makeFakeCtx({ params: {} });
    c2.state.apiHandlers.getAll = () => okGetAll({ config: makeConfig(), ops_records: [], ops_details: [] });
    const unmount2 = mountReport(root2, c2.ctx);
    await flush();
    assert.equal(byId(root2, 'opsreport-year').value, '2027', '都沒有資料 → 今年');
    assert.equal(byId(root2, 'opsreport-month').value, '2027-03');
    unmount2();
  });
});

// ============================================================
// L3. 跨年回歸（2026-12-25）：沒帶網址月份時，預設一定是「今天所在的月」，不因為資料只有舊年就退回 2026-01
//     情境：(a) 只有 2026 年紀錄、(b) 2026 與 2027-01 都有、(c) 完全沒有紀錄；今天固定 2027-01-05 與 2026-12-25。
//     MATRIX=1 node test/audit-ops.test.mjs 會把每個情境觀察到的值印成一行，方便貼進回報。
// ============================================================

const SCEN_OPS_1225 = {
  a: () => [opsRep('2026-08', 89), opsRep('2026-11', 90)],
  b: () => [opsRep('2026-08', 89), opsRep('2027-01', 95)],
  c: () => []
};
async function observeOpsReport1225(iso, scen) {
  resetAll();
  let seen = null;
  await withFakeNowOps(iso, async () => {
    const root = new FakeElement('div');
    const { ctx, state } = makeFakeCtx({ params: {} });
    state.apiHandlers.getAll = () => okGetAll({ config: makeConfig(), ops_records: SCEN_OPS_1225[scen](), ops_details: [] });
    const unmount = mountReport(root, ctx);
    await flush();
    const ys = byId(root, 'opsreport-year');
    const ms = byId(root, 'opsreport-month');
    seen = { year: ys.value, month: ms.value, years: opsOptionValues(ys), months: opsOptionValues(ms), empty: !!findDescendant(root, (n) => n.classList && n.classList.contains('report-empty')) };
    unmount();
  });
  if (process.env.MATRIX) console.log('MATRIX ops ' + iso.slice(0, 10) + ' ' + scen + ' ' + JSON.stringify({ year: seen.year, month: seen.month, years: seen.years, monthsOf: seen.months[0] + '..' + seen.months[seen.months.length - 1] + '(' + seen.months.length + ')', empty: seen.empty }));
  return seen;
}

for (const scen of ['a', 'b', 'c']) {
  await at('report 跨年預設（今天 2027-01-05，情境 ' + scen + '）：預設＝2027-01、年份下拉有 2026 與 2027、2027 沒紀錄顯示「無稽核紀錄」', async () => {
    const r = await observeOpsReport1225('2027-01-05T04:00:00Z', scen);
    assert.equal(r.year, '2027');
    assert.equal(r.month, '2027-01', '預設月份＝當月，不是 2026-01');
    assert.deepEqual(r.years, ['2026', '2027']);
    assert.deepEqual(r.months, ['2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06', '2027-07', '2027-08', '2027-09', '2027-10', '2027-11', '2027-12']);
    assert.equal(r.empty, scen !== 'b', scen === 'b' ? '2027-01 有紀錄 → 不是空狀態' : '2027-01 沒紀錄 → 空狀態');
  });
  await at('report 2026 年內不變（今天 2026-12-25，情境 ' + scen + '）：預設＝2026-12、年份下拉只有 2026', async () => {
    const r = await observeOpsReport1225('2026-12-25T04:00:00Z', scen);
    assert.equal(r.year, '2026');
    assert.equal(r.month, '2026-12');
    assert.deepEqual(r.years, ['2026']);
    assert.equal(r.months.length, 12);
    assert.ok(r.empty, '2026-12 這個情境沒有紀錄 → 空狀態');
  });
}

// ============================================================
// M. index.js：ctx.viewId 分派到正確分頁，未實作的 'my' 顯示占位卡片而不是崩潰
// ============================================================

await at("index.js：ctx.viewId='overview' 掛出總覽（找得到年份下拉）", async () => {
  resetAll();
  const root = new FakeElement('div');
  const { ctx, state } = makeFakeCtx();
  state.apiHandlers.getAll = () => okGetAll({ config: makeConfig(), ops_records: [] });
  ctx.viewId = 'overview';

  const unmount = auditOpsIndex.mount(root, ctx);
  await flush();

  assert.ok(byId(root, 'ops-overview-year'), "viewId='overview' 應該掛出總覽畫面");

  unmount();
});

await at("index.js：ctx.viewId='fill' 掛出稽核填寫（不是「尚未完成」占位卡片）", async () => {
  resetAll();
  const root = new FakeElement('div');
  const { ctx, state } = makeFakeCtx();
  state.apiHandlers.getAll = () => okGetAll({ config: makeConfig(), ops_records: [], ops_details: [] });
  ctx.viewId = 'fill';

  const unmount = auditOpsIndex.mount(root, ctx);
  await flush();

  assert.ok(byId(root, 'ops-store'), "viewId='fill' 應該掛出稽核填寫畫面");
  const placeholder = findDescendant(root, (n) => n.textContent === '此分頁尚未完成');
  assert.equal(placeholder, null, '不該還是顯示尚未完成的佔位卡片');

  unmount();
});

await at("index.js：ctx.viewId='report' 掛出報告畫面", async () => {
  resetAll();
  const root = new FakeElement('div');
  const { ctx, state } = makeFakeCtx();
  state.apiHandlers.getAll = () => okGetAll({ config: makeConfig(), ops_records: [], ops_details: [] });
  ctx.viewId = 'report';

  const unmount = auditOpsIndex.mount(root, ctx);
  await flush();

  assert.ok(byId(root, 'opsreport-store'), "viewId='report' 應該掛出報告畫面");

  unmount();
});

// 2026-08-15 更新這條：原本斷言 viewId='my' 顯示「此分頁尚未完成」占位卡片——
// 那是 T2-5 當時 my 分頁還沒做的暫時狀態。T2-6 已經把它做出來（views/my.js），
// 所以斷言反轉成「真的畫出店長視角，而且完全沒有可寫入的控制項」。
await at("index.js：ctx.viewId='my' 掛載店長視角，且完全沒有可寫入的控制項", async () => {
  resetAll();
  const root = new FakeElement('div');
  const { ctx, state } = makeFakeCtx();
  ctx.viewId = 'my';
  state.apiHandlers.getAll = () => okGetAll({ config: makeConfig(), ops_records: [], ops_details: [] });

  const unmount = auditOpsIndex.mount(root, ctx);
  await flush();

  const placeholder = findDescendant(root, (n) => n.textContent === '此分頁尚未完成');
  assert.equal(placeholder, null, 'my 分頁已經實作，不該再是占位卡片');

  // 店長視角是唯讀的：不得出現任何送出／編輯／標記類的控制項
  const writable = findDescendant(root, (n) => {
    const tag = String(n.tagName || '').toUpperCase();
    return tag === 'BUTTON' || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
  });
  assert.equal(writable, null, '店長視角必須完全唯讀，不能有任何可寫入的控制項');

  unmount();
});

// ============================================================
// 我的門市・依職稱給權限的店長（node 空、auditScope 陣列）：不再顯示「未設定所屬節點」
// ============================================================

await at('我的門市・auditScope 單店：node 空也能顯示該店資料', async () => {
  resetAll();
  const root = new FakeElement('div');
  const { ctx, state } = makeFakeCtx();
  ctx.viewId = 'my';
  ctx.user = { id: 'u010', name: '店長', role: 'staff', node: '' };
  ctx.auditScope = ['sxl-gf'];
  state.apiHandlers.getAll = () => okGetAll({
    config: makeConfig(),
    ops_records: [{ record_key: 'sxl-gf_2026-07', store: 'sxl-gf', month: '2026-07', status: '已稽核', pass_rate: 95 }],
    ops_details: []
  });
  const unmount = auditOpsIndex.mount(root, ctx);
  await flush();
  const rows = findAllDescendants(root, (n) => n.getAttribute && n.getAttribute('data-role') === 'history-row');
  assert.equal(rows.length, 1);
  assert.equal(byId(root, 'my-store-label').textContent.includes('未設定'), false);
  assert.equal(byId(root, 'my-store-select'), null, '單店不出現店別下拉');
  unmount();
});

await at('我的門市・auditScope 多店：預設第一家，可用下拉切換', async () => {
  resetAll();
  const root = new FakeElement('div');
  const { ctx, state } = makeFakeCtx();
  ctx.viewId = 'my';
  ctx.user = { id: 'u010', name: '督導', role: 'staff', node: '' };
  ctx.auditScope = ['sxl-gf', 'ck'];
  state.apiHandlers.getAll = () => okGetAll({
    config: makeConfig(),
    ops_records: [
      { record_key: 'sxl-gf_2026-07', store: 'sxl-gf', month: '2026-07', status: '已稽核', pass_rate: 95 },
      { record_key: 'ck_2026-06', store: 'ck', month: '2026-06', status: '已稽核', pass_rate: 80 },
      { record_key: 'ck_2026-07', store: 'ck', month: '2026-07', status: '已稽核', pass_rate: 85 }
    ],
    ops_details: []
  });
  const unmount = auditOpsIndex.mount(root, ctx);
  await flush();
  const histRows = () => findAllDescendants(root, (n) => n.getAttribute && n.getAttribute('data-role') === 'history-row');
  assert.equal(histRows().length, 1, '預設第一家（光復）只有 1 筆');
  const sel = byId(root, 'my-store-select');
  assert.ok(sel, '多店要有店別下拉');
  fireChange(sel, 'ck');
  await flush();
  assert.equal(histRows().length, 2, '切到央廚後 2 筆');
  unmount();
});

// ============================================================
// 歷史紀錄（2026-08-17 新增，Eason 指示「盤點抽查和稽核表要有查詢歷史紀錄」）
//
// 店長原本只看得到「最新一筆」，過往月份完全查不到。歷史表刻意做成純表格、零控制項，
// 才不會破壞上面那條「店長視角完全唯讀」的斷言——下面第三條就是釘住這件事。
// ============================================================

await at('我的門市・歷史紀錄：列出該店所有月份，最新在最上面', async () => {
  resetAll();
  const root = new FakeElement('div');
  const { ctx, state } = makeFakeCtx();
  ctx.viewId = 'my';
  ctx.user = { id: 'u009', name: '光復店長', role: 'storelead', node: 'sxl-gf' };
  state.apiHandlers.getAll = () => okGetAll({
    config: makeConfig(),
    ops_records: [
      { record_key: 'sxl-gf_2026-05', store: 'sxl-gf', month: '2026-05', status: '已稽核', pass_rate: 90 },
      { record_key: 'sxl-gf_2026-07', store: 'sxl-gf', month: '2026-07', status: '已稽核', pass_rate: 95 },
      { record_key: 'sxl-gf_2026-06', store: 'sxl-gf', month: '2026-06', status: '輪休' }
    ],
    ops_details: [
      { record_key: 'sxl-gf_2026-07', store: 'sxl-gf', verdict: '未完成', text: '出口指示燈正常' },
      { record_key: 'sxl-gf_2026-05', store: 'sxl-gf', verdict: '合格', text: '滅火器在有效期限內' }
    ]
  });

  const unmount = auditOpsIndex.mount(root, ctx);
  await flush();

  const rows = findAllDescendants(root,
    (n) => n.getAttribute && n.getAttribute('data-role') === 'history-row');
  assert.equal(rows.length, 3, '三個月份都要列出來（含輪休月）');
  assert.deepEqual(rows.map((r) => r.getAttribute('data-month')), ['2026-07', '2026-06', '2026-05'],
    '排序：最新的月份在最上面');

  unmount();
});

await at('我的門市・歷史紀錄：輪休月不顯示合格率，全合格月要說「全部合格」而不是破折號', async () => {
  resetAll();
  const root = new FakeElement('div');
  const { ctx, state } = makeFakeCtx();
  ctx.viewId = 'my';
  ctx.user = { id: 'u009', name: '光復店長', role: 'storelead', node: 'sxl-gf' };
  state.apiHandlers.getAll = () => okGetAll({
    config: makeConfig(),
    ops_records: [
      { record_key: 'sxl-gf_2026-07', store: 'sxl-gf', month: '2026-07', status: '已稽核', pass_rate: 100 },
      { record_key: 'sxl-gf_2026-06', store: 'sxl-gf', month: '2026-06', status: '輪休' }
    ],
    ops_details: []
  });

  const unmount = auditOpsIndex.mount(root, ctx);
  await flush();

  const rows = findAllDescendants(root,
    (n) => n.getAttribute && n.getAttribute('data-role') === 'history-row');
  const textOf = (row) => {
    let out = '';
    const walk = (n) => {
      if (!n.children || !n.children.length) out += (n.textContent || '') + (n.innerHTML || '');
      else (n.children || []).forEach(walk);
    };
    walk(row);
    return out;
  };
  const done = textOf(rows[0]);
  const rest = textOf(rows[1]);
  assert.ok(done.includes('100%'), '已稽核月要顯示合格率，實際：' + done);
  assert.ok(done.includes('全部合格'), '零缺失要明講「全部合格」，實際：' + done);
  assert.ok(rest.includes('本月不稽核'), '不稽核的月份要明講（不是破折號），實際：' + rest);
  assert.ok(!rest.includes('輪休'), '畫面不出現「輪休」，實際：' + rest);

  unmount();
});

await at('我的門市・歷史紀錄：加了歷史表之後，店長視角仍然完全沒有控制項', async () => {
  resetAll();
  const root = new FakeElement('div');
  const { ctx, state } = makeFakeCtx();
  ctx.viewId = 'my';
  ctx.user = { id: 'u009', name: '光復店長', role: 'storelead', node: 'sxl-gf' };
  state.apiHandlers.getAll = () => okGetAll({
    config: makeConfig(),
    ops_records: [
      { record_key: 'sxl-gf_2026-07', store: 'sxl-gf', month: '2026-07', status: '已稽核', pass_rate: 95 }
    ],
    ops_details: []
  });

  const unmount = auditOpsIndex.mount(root, ctx);
  await flush();

  const writable = findDescendant(root, (n) => {
    const tag = String(n.tagName || '').toUpperCase();
    return tag === 'BUTTON' || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
  });
  assert.equal(writable, null, '歷史紀錄必須是純表格——加了它也不能讓店長視角出現任何控制項');

  unmount();
});

// ============================================================
// 本月不稽核（2026-12-24）：填寫頁、報告、我的門市
// ============================================================
const allText = (n) => (n.textContent || '') + (n.innerHTML && n.innerHTML !== n.textContent ? n.innerHTML : '') + (n.children || []).map(allText).join('');
const restRecord = (month) => ({ record_key: 'sxl-gf_' + month, store: 'sxl-gf', month, status: '輪休', pass_rate: '' });

await at('report：本月不稽核的月份顯示「本月不稽核」，沒有合格率、NaN、輪休', async () => {
  resetAll();
  const root = new FakeElement('div');
  const { ctx, state } = makeFakeCtx();
  ctx.viewId = 'report';
  ctx.params = { store: 'sxl-gf', month: '2026-06' };
  state.apiHandlers.getAll = () => okGetAll({ config: makeConfig(), ops_records: [restRecord('2026-06')], ops_details: [] });
  const unmount = auditOpsIndex.mount(root, ctx);
  await flush();
  const text = allText(root);
  assert.ok(text.includes('本月不稽核'), text);
  assert.ok(!/NaN|輪休|合格率 |%報告/.test(text), text);
  unmount();
});

await at('fill：標記本月不稽核的店照常可以送出正式稽核（有提示、送 submitOpsAudit 狀態＝已稽核）', async () => {
  resetAll();
  const root = new FakeElement('div');
  const { ctx, state } = makeFakeCtx();
  const month = FillSubmit.currentMonth();
  ctx.params = { store: 'sxl-gf', month };
  state.apiHandlers.getAll = () => okGetAll({ config: makeConfig(), ops_records: [restRecord(month)], ops_details: [] });
  state.apiHandlers.submitOpsAudit = () => ({ ok: true, data: {} });
  const unmount = auditOpsIndex.mount(root, ctx);
  await flush();
  const notice = findAllDescendants(root, (n) => n.getAttribute && n.getAttribute('data-role') === 'ops-overwrite')[0];
  assert.equal(notice.hidden, false);
  assert.ok(allText(notice).includes('標記為本月不稽核') && allText(notice).includes('改成已稽核'), allText(notice));
  assert.ok(!allText(notice).includes('已經送出過'));
  const auditor = findAllDescendants(root, (n) => n.getAttribute && n.getAttribute('id') === 'ops-auditor')[0];
  auditor.value = '測試稽核員';
  auditor.dispatchEvent(makeEvent('input'));
  findAllDescendants(root, (n) => n.getAttribute && n.getAttribute('id') === 'ops-submit')[0].dispatchEvent(makeEvent('click'));
  await flush();
  const sent = state.apiCalls.filter((c) => c.action === 'submitOpsAudit');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].payload.record.status, '已稽核');
  assert.equal(sent[0].payload.record.record_key, 'sxl-gf_' + month);
  unmount();
});

await at('我的門市：最新一筆是本月不稽核時，上一次留下的追蹤項目還看得到', async () => {
  resetAll();
  const root = new FakeElement('div');
  const { ctx, state } = makeFakeCtx();
  ctx.viewId = 'my';
  ctx.user = { id: 'u009', name: '測試店長', role: 'storelead', node: 'sxl-gf' };
  state.apiHandlers.getAll = () => okGetAll({
    config: makeConfig(),
    ops_records: [{ record_key: 'sxl-gf_2026-11', store: 'sxl-gf', month: '2026-11', status: '已稽核', pass_rate: 95 }, restRecord('2026-12')],
    ops_details: [{ record_key: 'sxl-gf_2026-11', store: 'sxl-gf', verdict: '未完成', track: true, text: '出口指示燈正常', note: '' }]
  });
  const unmount = auditOpsIndex.mount(root, ctx);
  await flush();
  const byId = (id) => findAllDescendants(root, (n) => n.getAttribute && n.getAttribute('id') === id)[0];
  assert.ok(allText(byId('my-rate')).includes('2026-12 本月不稽核'), allText(byId('my-rate')));
  assert.ok(allText(byId('my-issues-list')).includes('本月不稽核'));
  const track = allText(byId('my-track-list'));
  assert.ok(track.includes('2026-11 稽核留下的項目') && track.includes('出口指示燈正常'), track);
  assert.ok(!/NaN|輪休/.test(allText(root)), allText(root));
  unmount();
});

// ============================================================
// 報告頁統計標籤「未完成／追蹤」缺欄位不可顯示 undefined（2026-12-25）
// 規則：欄位有（含 0）照原樣；缺欄位 → 有逐題明細就用明細數出來的；數不出來顯示「—」，不拿 0 代替
// ============================================================
const statRecord = (extra) => Object.assign({
  record_key: 'sxl-gf_2026-08', store: 'sxl-gf', month: '2026-08', status: '已稽核',
  audit_date: '2026-08-15', auditor: '測試稽核員', total_count: 3, pass_count: 1, pending_count: 0, pass_rate: 33
}, extra);
const statDetails = [
  { record_key: 'sxl-gf_2026-08', cat: '營運管理', group: '消防安全', text: '題目甲', verdict: '未完成', track: true, note: '說明甲' },
  { record_key: 'sxl-gf_2026-08', cat: '營運管理', group: '消防安全', text: '題目乙', verdict: '未完成', track: false, note: '說明乙' },
  { record_key: 'sxl-gf_2026-08', cat: '營運管理', group: '消防安全', text: '題目丙', verdict: '合格', track: false, note: '' }
];
async function statChips(record, details) {
  resetAll();
  const root = new FakeElement('div');
  const { ctx, state } = makeFakeCtx({ params: { store: 'sxl-gf', month: '2026-08' } });
  state.apiHandlers.getAll = () => okGetAll({ config: makeConfig(), ops_records: [record], ops_details: details });
  const unmount = mountReport(root, ctx);
  await flush();
  const box = findDescendant(root, (n) => n.classList && n.classList.contains('ops-stats'));
  assert.ok(box, '應該有統計標籤列');
  const chips = {};
  box.children.forEach((c) => { chips[c.children[0].textContent.trim()] = c.children[1].innerHTML; });
  const whole = allText(root);
  unmount();
  return { chips, whole };
}

await at('report 統計標籤：兩個欄位都有（含 0）→ 照原樣顯示，0 不當成缺值', async () => {
  const a = await statChips(statRecord({ fail_count: 2, track_count: 1 }), statDetails);
  assert.equal(a.chips['未完成'], '2');
  assert.equal(a.chips['追蹤'], '1');
  const z = await statChips(statRecord({ fail_count: 0, track_count: 0 }), statDetails);
  assert.equal(z.chips['未完成'], '0', '欄位是 0 就顯示 0（不拿明細數出的 2 蓋掉）');
  assert.equal(z.chips['追蹤'], '0');
  const s = await statChips(statRecord({ fail_count: '0', track_count: '3' }), []);
  assert.equal(s.chips['未完成'], '0');
  assert.equal(s.chips['追蹤'], '3');
  assert.ok(!/undefined/.test(a.whole + z.whole + s.whole));
});

await at('report 統計標籤：只缺一個欄位 → 缺的那個用明細數、有的那個照原樣（各自判斷）', async () => {
  const a = await statChips(statRecord({ fail_count: 5 }), statDetails);
  assert.equal(a.chips['未完成'], '5', '有的欄位照原樣（不被明細覆蓋）');
  assert.equal(a.chips['追蹤'], '1', '缺的追蹤用明細數：1 筆打星');
  const b = await statChips(statRecord({ track_count: 0 }), statDetails);
  assert.equal(b.chips['未完成'], '2', '缺的未完成用明細數：2 筆');
  assert.equal(b.chips['追蹤'], '0');
  const c = await statChips(statRecord({ fail_count: 4 }), []);
  assert.equal(c.chips['未完成'], '4');
  assert.equal(c.chips['追蹤'], '—', '缺的、又沒明細 → 「—」');
  assert.ok(!/undefined/.test(a.whole + b.whole + c.whole));
});

await at('report 統計標籤：兩個都缺、有明細 → 用明細數出來的（0 也是數得出來的 0）', async () => {
  const a = await statChips(statRecord({}), statDetails);
  assert.equal(a.chips['未完成'], '2');
  assert.equal(a.chips['追蹤'], '1');
  const allPass = statDetails.map((d) => Object.assign({}, d, { verdict: '合格', track: false }));
  const z = await statChips(statRecord({ fail_count: null, track_count: '' }), allPass);
  assert.equal(z.chips['未完成'], '0', '明細全合格，數得出來沒有未完成 → 0');
  assert.equal(z.chips['追蹤'], '0');
  assert.ok(!/undefined|null/.test(a.whole + z.whole));
});

await at('report 統計標籤：兩個都缺、沒有明細 → 「—」，不是 0、不是 undefined', async () => {
  const a = await statChips(statRecord({}), []);
  assert.equal(a.chips['未完成'], '—');
  assert.equal(a.chips['追蹤'], '—');
  const b = await statChips(statRecord({ fail_count: null, track_count: undefined }), []);
  assert.equal(b.chips['未完成'], '—');
  assert.equal(b.chips['追蹤'], '—');
  assert.ok(!/undefined|null|NaN/.test(a.whole + b.whole));
});

await at('report 統計標籤「未檢查」：有值（含 0）照原樣；缺值有明細就數明細的「未檢查」；沒明細顯示「—」', async () => {
  const withPending = statDetails.concat([
    { record_key: 'sxl-gf_2026-08', cat: '營運管理', group: '消防安全', text: '題目丁', verdict: '未檢查', track: false, note: '' },
    { record_key: 'sxl-gf_2026-08', cat: '營運管理', group: '消防安全', text: '題目戊', verdict: '未檢查', track: false, note: '' }
  ]);
  const base = { fail_count: 2, track_count: 1 };
  const has = await statChips(statRecord(Object.assign({ pending_count: 7 }, base)), withPending);
  assert.equal(has.chips['未檢查'], '7', '有值照原樣（不被明細數覆蓋）');
  const zero = await statChips(statRecord(Object.assign({ pending_count: 0 }, base)), withPending);
  assert.equal(zero.chips['未檢查'], '0', '0 是合法值，不當成缺值');
  const rec = (extra) => { const r = statRecord(Object.assign({}, base, extra)); delete r.pending_count; return r; };
  const miss = await statChips(rec({}), withPending);
  assert.equal(miss.chips['未檢查'], '2', '缺值有明細：數出 2 項未檢查');
  const missNull = await statChips(rec({ pending_count: null }), withPending);
  assert.equal(missNull.chips['未檢查'], '2');
  const allDone = await statChips(rec({}), statDetails);
  assert.equal(allDone.chips['未檢查'], '0', '明細裡沒有未檢查項，數得出來是 0');
  const noDet = await statChips(rec({}), []);
  assert.equal(noDet.chips['未檢查'], '—', '缺值又沒明細：「—」，不是 0');
  assert.ok(!/undefined|null|NaN/.test(has.whole + zero.whole + miss.whole + missNull.whole + allDone.whole + noDet.whole));
});

await at('report 統計標籤「細項／合格」：有值（含 0）照原樣；缺值有明細就數（總項數／判定合格）；沒明細顯示「—」', async () => {
  const mixed = statDetails.concat([
    { record_key: 'sxl-gf_2026-08', cat: '營運管理', group: '消防安全', text: '題目丁', verdict: '合格', track: false, note: '' },
    { record_key: 'sxl-gf_2026-08', cat: '營運管理', group: '消防安全', text: '題目戊', verdict: '未檢查', track: false, note: '' }
  ]); // 5 項：2 未完成、2 合格、1 未檢查
  const rec = (extra, drop) => { const r = statRecord(Object.assign({ fail_count: 2, track_count: 1 }, extra)); (drop || []).forEach((k) => { delete r[k]; }); return r; };
  const has = await statChips(rec({ total_count: 19, pass_count: 8 }), mixed);
  assert.equal(has.chips['細項'], '19', '有值照原樣（不被明細數覆蓋）');
  assert.equal(has.chips['合格'], '8');
  const zero = await statChips(rec({ total_count: 0, pass_count: 0 }), mixed);
  assert.equal(zero.chips['細項'], '0', '0 是合法值，不當成缺值');
  assert.equal(zero.chips['合格'], '0');
  const onlyPass = await statChips(rec({ pass_count: 6 }, ['total_count']), mixed);
  assert.equal(onlyPass.chips['細項'], '5', '只缺細項：數明細總項數');
  assert.equal(onlyPass.chips['合格'], '6', '有的照原樣');
  const onlyTotal = await statChips(rec({ total_count: 19 }, ['pass_count']), mixed);
  assert.equal(onlyTotal.chips['細項'], '19');
  assert.equal(onlyTotal.chips['合格'], '2', '只缺合格：數判定合格的項數（未檢查不算）');
  const both = await statChips(rec({ pass_count: null, total_count: '' }), mixed);
  assert.equal(both.chips['細項'], '5');
  assert.equal(both.chips['合格'], '2');
  const none = await statChips(rec({}, ['total_count', 'pass_count']), []);
  assert.equal(none.chips['細項'], '—', '缺值又沒明細：「—」，不是 0');
  assert.equal(none.chips['合格'], '—');
  const all5 = await statChips(rec({}, ['total_count', 'pass_count', 'fail_count', 'track_count', 'pending_count']), []);
  assert.deepEqual(Object.values(all5.chips), ['—', '—', '—', '—', '—'], '五個標籤都缺且沒明細：全部「—」');
  assert.ok(!/undefined|null|NaN/.test(has.whole + zero.whole + onlyPass.whole + onlyTotal.whole + both.whole + none.whole + all5.whole));
});

// ============================================================
if (failed > 0) {
  console.error('\n失敗清單：');
  failures.forEach(({ name, err }) => {
    console.error('FAIL: ' + name);
    console.error('  ' + (err && err.stack ? err.stack : err));
  });
  console.error('\n' + failed + ' 項測試失敗（共 ' + (passed + failed) + ' 項）');
  process.exit(1);
} else {
  console.log('全部測試通過，共 ' + passed + ' 項');
}
