// test/audit-ops-fill-ui.test.mjs —— 營運稽核「稽核填寫」「報告」改外觀（2026-12-22）的單元測試
// 跑法：node test/audit-ops-fill-ui.test.mjs
// 只改畫面：這支測試釘住「送出的請求不變」（同一組作答，payload 逐欄與改版前相同——GOLDEN 是用改版前
// c504ed7 的程式碼跑同一個情境得到的）、說明框收合不丟字、篩選標籤的題數、已送過的醒目提示、
// 報告全部合格收合、沒有紀錄時列印變灰。DOM stub 照抄 test/audit-ops.test.mjs。

'use strict';

import assert from 'node:assert/strict';
import { esc, datetime, date, roc, money } from '../platform/fmt.js';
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
const { mountReport } = await import('../modules/audit-ops/views/report.js');

function ready(extra) {
  resetAll();
  const root = new FakeElement('div');
  const made = makeFakeCtx(extra && extra.ctx);
  made.state.apiHandlers.getAll = () => okGetAll(Object.assign({ config: makeConfig(), ops_records: [], ops_details: [] }, (extra && extra.data) || {}));
  made.state.apiHandlers.submitOpsAudit = () => ({ ok: true, record_key: 'x' });
  return { root, ...made };
}
const item = (root, id) => findDescendant(root, (n) => n.classList && n.classList.contains('ops-item') && n.getAttribute('data-item') === id);
const inItem = (root, id, pred) => findDescendant(item(root, id), pred);
const verdictBtn = (root, id, v) => inItem(root, id, (n) => n.getAttribute && n.getAttribute('data-verdict') === v);
const noteOf = (root, id) => inItem(root, id, (n) => n.classList && n.classList.contains('ops-note'));
const trackOf = (root, id) => inItem(root, id, (n) => n.classList && n.classList.contains('ops-tbtn'));
const noteWrapOf = (root, id) => inItem(root, id, (n) => n.classList && n.classList.contains('auo-notewrap'));
const peekOf = (root, id) => inItem(root, id, (n) => n.classList && n.classList.contains('auo-peek'));

// ---- 1. 送出的請求不變：同一組作答，payload 與改版前逐欄相同 ----
// GOLDEN＝在 c504ed7（改版前）跑同一段情境得到的 record（去掉隨時間變動的 audit_date、submitted_at）與 details。
const GOLDEN = {
  "record": {
    "record_key": "sxl-gf_2026-08",
    "store": "sxl-gf",
    "month": "2026-08",
    "status": "已稽核",
    "auditor": "王會計",
    "total_count": 19,
    "pass_count": 4,
    "fail_count": 2,
    "pending_count": 13,
    "track_count": 2,
    "pass_rate": 21,
    "summary": "1.消防安全－廚區〈爐火旁〉一支、客席區一支是否設置滅火器:缺失一\n2.消防安全－瓦斯桶是否固定（不傾斜）:缺失四",
    "note": ""
  },
  "details": [
    {
      "record_key": "sxl-gf_2026-08",
      "store": "sxl-gf",
      "month": "2026-08",
      "item_id": "c0g0i0",
      "cat": "營運管理",
      "group": "消防安全",
      "text": "一家店至少兩支滅火器",
      "verdict": "合格",
      "track": false,
      "note": ""
    },
    {
      "record_key": "sxl-gf_2026-08",
      "store": "sxl-gf",
      "month": "2026-08",
      "item_id": "c0g0i1",
      "cat": "營運管理",
      "group": "消防安全",
      "text": "廚區〈爐火旁〉一支、客席區一支是否設置滅火器",
      "verdict": "未完成",
      "track": false,
      "note": "缺失一"
    },
    {
      "record_key": "sxl-gf_2026-08",
      "store": "sxl-gf",
      "month": "2026-08",
      "item_id": "c0g0i2",
      "cat": "營運管理",
      "group": "消防安全",
      "text": "滅火器壓力、有效期限是否正常",
      "verdict": "合格",
      "track": false,
      "note": "缺失二"
    },
    {
      "record_key": "sxl-gf_2026-08",
      "store": "sxl-gf",
      "month": "2026-08",
      "item_id": "c0g0i3",
      "cat": "營運管理",
      "group": "消防安全",
      "text": "有後門之門市，出入是否暢通",
      "verdict": "合格",
      "track": true,
      "note": ""
    },
    {
      "record_key": "sxl-gf_2026-08",
      "store": "sxl-gf",
      "month": "2026-08",
      "item_id": "c0g0i4",
      "cat": "營運管理",
      "group": "消防安全",
      "text": "瓦斯桶是否固定（不傾斜）",
      "verdict": "未完成",
      "track": true,
      "note": "缺失四"
    },
    {
      "record_key": "sxl-gf_2026-08",
      "store": "sxl-gf",
      "month": "2026-08",
      "item_id": "c0g0i5",
      "cat": "營運管理",
      "group": "消防安全",
      "text": "瓦斯桶是否張貼警語",
      "verdict": "合格",
      "track": false,
      "note": "合格但備註"
    },
    {
      "record_key": "sxl-gf_2026-08",
      "store": "sxl-gf",
      "month": "2026-08",
      "item_id": "c0g0i6",
      "cat": "營運管理",
      "group": "消防安全",
      "text": "新進同仁是否進行新進同仁教育訓練、一般安全教育訓練，簽名留檔",
      "verdict": "未檢查",
      "track": false,
      "note": ""
    },
    {
      "record_key": "sxl-gf_2026-08",
      "store": "sxl-gf",
      "month": "2026-08",
      "item_id": "c0g1i0",
      "cat": "營運管理",
      "group": "營運",
      "text": "營運表單填寫是否正確〈日報表〉",
      "verdict": "未檢查",
      "track": false,
      "note": ""
    },
    {
      "record_key": "sxl-gf_2026-08",
      "store": "sxl-gf",
      "month": "2026-08",
      "item_id": "c0g1i1",
      "cat": "營運管理",
      "group": "營運",
      "text": "文宣露出是否依規範執行",
      "verdict": "未檢查",
      "track": false,
      "note": ""
    },
    {
      "record_key": "sxl-gf_2026-08",
      "store": "sxl-gf",
      "month": "2026-08",
      "item_id": "c1g0i0",
      "cat": "品牌形象",
      "group": "環境清潔",
      "text": "是否保持各項對外文宣張貼應乾淨無髒污",
      "verdict": "未檢查",
      "track": false,
      "note": ""
    },
    {
      "record_key": "sxl-gf_2026-08",
      "store": "sxl-gf",
      "month": "2026-08",
      "item_id": "c1g0i1",
      "cat": "品牌形象",
      "group": "環境清潔",
      "text": "無張貼自製文宣品",
      "verdict": "未檢查",
      "track": false,
      "note": ""
    },
    {
      "record_key": "sxl-gf_2026-08",
      "store": "sxl-gf",
      "month": "2026-08",
      "item_id": "c1g0i2",
      "cat": "品牌形象",
      "group": "環境清潔",
      "text": "保持餐廳外圍環境清潔〈招牌、LOGO、DM 架〉，清潔包含天、地、壁",
      "verdict": "未檢查",
      "track": false,
      "note": ""
    },
    {
      "record_key": "sxl-gf_2026-08",
      "store": "sxl-gf",
      "month": "2026-08",
      "item_id": "c1g0i3",
      "cat": "品牌形象",
      "group": "環境清潔",
      "text": "保持餐廳內「客席區」環境清潔，包含天、地、壁",
      "verdict": "未檢查",
      "track": false,
      "note": ""
    },
    {
      "record_key": "sxl-gf_2026-08",
      "store": "sxl-gf",
      "month": "2026-08",
      "item_id": "c1g0i4",
      "cat": "品牌形象",
      "group": "環境清潔",
      "text": "保持餐廳內「化妝室」環境清潔，包含天、地、壁",
      "verdict": "未檢查",
      "track": false,
      "note": ""
    },
    {
      "record_key": "sxl-gf_2026-08",
      "store": "sxl-gf",
      "month": "2026-08",
      "item_id": "c1g0i5",
      "cat": "品牌形象",
      "group": "環境清潔",
      "text": "保持餐廳內「廚區」環境清潔，包含天、地、壁",
      "verdict": "未檢查",
      "track": false,
      "note": ""
    },
    {
      "record_key": "sxl-gf_2026-08",
      "store": "sxl-gf",
      "month": "2026-08",
      "item_id": "c1g1i0",
      "cat": "品牌形象",
      "group": "食安",
      "text": "任一商品保存是否在有效日期內（架上或庫存）※退貨商品已明確標示且區隔者不受此限",
      "verdict": "未檢查",
      "track": false,
      "note": ""
    },
    {
      "record_key": "sxl-gf_2026-08",
      "store": "sxl-gf",
      "month": "2026-08",
      "item_id": "c1g1i1",
      "cat": "品牌形象",
      "group": "食安",
      "text": "洗滌區清潔用品標示是否明確，放置區域依規範執行",
      "verdict": "未檢查",
      "track": false,
      "note": ""
    },
    {
      "record_key": "sxl-gf_2026-08",
      "store": "sxl-gf",
      "month": "2026-08",
      "item_id": "c1g1i2",
      "cat": "品牌形象",
      "group": "食安",
      "text": "洗手區域是否設置酒精瓶、酒精、擦手紙、洗手步驟",
      "verdict": "未檢查",
      "track": false,
      "note": ""
    },
    {
      "record_key": "sxl-gf_2026-08",
      "store": "sxl-gf",
      "month": "2026-08",
      "item_id": "c1g1i3",
      "cat": "品牌形象",
      "group": "食安",
      "text": "濾心日期是否定期更換",
      "verdict": "未檢查",
      "track": false,
      "note": ""
    }
  ]
};

await at('送出的 payload 與改版前相同（含「判合格但留著說明」會照舊帶出）', async () => {
  const { root, ctx, state } = ready({ ctx: { params: { store: 'sxl-gf', month: '2026-08' } } });
  const unmount = mountFill(root, ctx);
  await flush();
  fireInput(byId(root, 'ops-auditor'), '王會計');
  fireClick(verdictBtn(root, 'c0g0i0', '合格'));
  fireClick(verdictBtn(root, 'c0g0i1', '未完成')); fireInput(noteOf(root, 'c0g0i1'), '缺失一');
  fireClick(verdictBtn(root, 'c0g0i2', '未完成')); fireInput(noteOf(root, 'c0g0i2'), '缺失二');
  fireClick(verdictBtn(root, 'c0g0i2', '合格'));                       // 切到合格：說明留著
  fireClick(trackOf(root, 'c0g0i3')); fireClick(verdictBtn(root, 'c0g0i3', '合格'));
  fireClick(verdictBtn(root, 'c0g0i4', '未完成')); fireInput(noteOf(root, 'c0g0i4'), '缺失四'); fireClick(trackOf(root, 'c0g0i4'));
  fireClick(verdictBtn(root, 'c0g0i5', '合格')); fireInput(noteOf(root, 'c0g0i5'), '合格但備註');
  await flush();
  fireClick(byId(root, 'ops-submit'));
  await flush();
  const calls = state.apiCalls.filter((c) => c.action === 'submitOpsAudit');
  assert.equal(calls.length, 1);
  const rec = Object.assign({}, calls[0].payload.record);
  assert.match(rec.audit_date, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(rec.submitted_at);
  delete rec.audit_date; delete rec.submitted_at;
  const got = JSON.parse(JSON.stringify({ record: rec, details: calls[0].payload.details }));
  assert.deepEqual(got, GOLDEN);
  unmount();
});

// ---- 2. 說明框：只有未完成或打星才展開；切回合格收起但值還在；再切回未完成還在 ----
await at('說明框：寫說明→切合格（收起、值保留、有「有說明」連結）→切回未完成（展開、說明還在）', async () => {
  const { root, ctx, state } = ready();
  const unmount = mountFill(root, ctx);
  await flush();
  assert.equal(noteWrapOf(root, 'c0g0i0').hidden, true, '一開始沒選，說明框收起');
  fireClick(verdictBtn(root, 'c0g0i0', '未完成'));
  assert.equal(noteWrapOf(root, 'c0g0i0').hidden, false, '選未完成才展開');
  fireInput(noteOf(root, 'c0g0i0'), '滅火器過期');
  fireClick(verdictBtn(root, 'c0g0i0', '合格'));
  assert.equal(noteWrapOf(root, 'c0g0i0').hidden, true, '切到合格：收起');
  assert.equal(noteOf(root, 'c0g0i0').value, '滅火器過期', '收起但值還在');
  assert.ok(peekOf(root, 'c0g0i0'), '收起又有說明：留「有說明」連結');
  assert.ok(peekOf(root, 'c0g0i0').textContent.includes('滅火器過期'));
  fireClick(peekOf(root, 'c0g0i0'));
  assert.equal(noteWrapOf(root, 'c0g0i0').hidden, false, '點「有說明」可以再打開');
  fireClick(verdictBtn(root, 'c0g0i0', '未完成'));
  assert.equal(noteWrapOf(root, 'c0g0i0').hidden, false);
  assert.equal(noteOf(root, 'c0g0i0').value, '滅火器過期', '再切回未完成：說明還在');
  // 打星也展開
  assert.equal(noteWrapOf(root, 'c0g0i1').hidden, true);
  fireClick(trackOf(root, 'c0g0i1'));
  assert.equal(noteWrapOf(root, 'c0g0i1').hidden, false, '打星展開說明框');
  // 草稿格式沒變：entries 還是 {verdict, track, note}
  const draft = FillSubmit.loadDraft(ctx.user.id, byId(root, 'ops-store').value + '_' + byId(root, 'ops-month').value);
  assert.deepEqual(draft.entries.c0g0i0, { verdict: '未完成', track: false, note: '滅火器過期' });
  assert.deepEqual(Object.keys(draft).sort(), ['auditor', 'entries', 'month', 'store']);
  unmount();
});

// ---- 3. 篩選標籤帶數字，順序固定 ----
await at('篩選標籤：全部、還沒檢查、未完成、合格、追蹤，各帶題數，點了清單題數相同', async () => {
  const { root, ctx } = ready();
  const unmount = mountFill(root, ctx);
  await flush();
  const tags = () => allByClass(root, 'ops-filter');
  const num = (f) => Number(byDataAttr(root, 'data-filter', f).children[1].textContent);
  assert.deepEqual(tags().map((n) => n.getAttribute('data-filter')), ['all', 'pending', 'fail', 'pass', 'track']);
  assert.deepEqual(tags().map((n) => n.children[0].textContent), ['全部', '還沒檢查', '未完成', '合格', '追蹤']);
  assert.equal(num('all'), 19);
  assert.equal(num('pending'), 19);
  fireClick(verdictBtn(root, 'c0g0i0', '合格'));
  fireClick(verdictBtn(root, 'c0g0i1', '合格'));
  fireClick(verdictBtn(root, 'c0g0i2', '未完成'));
  fireClick(trackOf(root, 'c0g0i3'));
  assert.deepEqual(['all', 'pending', 'fail', 'pass', 'track'].map(num), [19, 16, 1, 2, 2]);
  for (const f of ['all', 'pending', 'fail', 'pass', 'track']) {
    fireClick(byDataAttr(root, 'data-filter', f));
    assert.equal(allByClass(root, 'ops-item').length, num(f), '點「' + f + '」清單題數＝標籤上的數字');
    assert.ok(byDataAttr(root, 'data-filter', f).classList.contains('sel'));
  }
  unmount();
});

// ---- 4. 右邊面板：已檢查、合格率（算法不變，分母＝全部 19 題）、還差幾題 ----
await at('面板：已檢查 N / 19、合格率＝合格÷19、還差幾題', async () => {
  const { root, ctx } = ready();
  const unmount = mountFill(root, ctx);
  await flush();
  for (let i = 0; i < 5; i++) fireClick(verdictBtn(root, 'c0g0i' + i, '合格'));
  fireClick(verdictBtn(root, 'c0g1i0', '未完成'));
  assert.equal(byId(root, 'ops-s-checked').textContent, '6');
  assert.equal(byId(root, 'ops-s-total').textContent, '19');
  assert.equal(byId(root, 'ops-s-rate').textContent, '26%', '5/19＝26%（分母固定 19，不是已檢查的 6）');
  assert.equal(byId(root, 'ops-s-pending').textContent, '13');
  const left = findDescendant(root, (n) => n.classList && n.classList.contains('auo-left'));
  assert.equal(left.textContent, '還有 13 項沒檢查');
  unmount();
});

// ---- 5. 這家店這個月已送過：右邊面板醒目提示；沒送過不顯示 ----
await at('已送過：面板醒目提示「再送出會整筆蓋掉」；沒送過時不顯示', async () => {
  const rec = { record_key: 'sxl-gf_2026-08', store: 'sxl-gf', month: '2026-08', status: '已稽核', auditor: '王會計', pass_rate: 100 };
  const det = [{ record_key: 'sxl-gf_2026-08', item_id: 'c0g0i0', verdict: '合格', track: false, note: '' }];
  const a = ready({ ctx: { params: { store: 'sxl-gf', month: '2026-08' } }, data: { ops_records: [rec], ops_details: det } });
  let unmount = mountFill(a.root, a.ctx);
  await flush();
  const notice = findDescendant(a.root, (n) => n.classList && n.classList.contains('auo-notice'));
  assert.equal(notice.hidden, false);
  const text = notice.children.map((c) => c.textContent || c.innerHTML).join('');
  assert.ok(text.includes('已經送出過') && text.includes('修改模式') && text.includes('整筆蓋掉'), text);
  unmount();
  const b = ready({ ctx: { params: { store: 'sxl-gf', month: '2026-09' } }, data: { ops_records: [rec], ops_details: det } });
  unmount = mountFill(b.root, b.ctx);
  await flush();
  assert.equal(findDescendant(b.root, (n) => n.classList && n.classList.contains('auo-notice')).hidden, true);
  unmount();
});

// ---- 6. 舊草稿在新畫面載得回來（localStorage 鍵與格式不變） ----
await at('舊草稿載得回：鍵 dzy.u.<id>.ops_draft_<店>_<月>，內容照舊格式', async () => {
  const { root, ctx } = ready({ ctx: { params: { store: 'sxl-gf', month: '2026-08' } } });
  localStorage.setItem('dzy.u.u001.ops_draft_sxl-gf_2026-08', JSON.stringify({
    store: 'sxl-gf', month: '2026-08', auditor: '草稿人',
    entries: { c0g0i0: { verdict: '合格', track: true, note: '' }, c0g0i1: { verdict: '未完成', track: false, note: '舊說明' } }
  }));
  const unmount = mountFill(root, ctx);
  await flush();
  assert.equal(byId(root, 'ops-auditor').value, '草稿人');
  assert.equal(byId(root, 'ops-s-pass').textContent, '1');
  assert.equal(byId(root, 'ops-s-fail').textContent, '1');
  assert.equal(noteOf(root, 'c0g0i1').value, '舊說明');
  assert.equal(noteWrapOf(root, 'c0g0i1').hidden, false);
  assert.ok(trackOf(root, 'c0g0i0').classList.contains('sel'));
  unmount();
});

// ---- 7. 報告：全部合格收合成一句；有未完成照舊；沒有紀錄列印變灰 ----
const mkRec = (extra) => Object.assign({ record_key: 'sxl-gf_2026-08', store: 'sxl-gf', month: '2026-08', status: '已稽核', audit_date: '2026-08-15', auditor: '王會計', total_count: 19, pass_count: 19, fail_count: 0, pending_count: 0, track_count: 0, pass_rate: 100 }, extra);
const mkDet = (verdicts) => OpsChecklist.flat.map((it, i) => ({ record_key: 'sxl-gf_2026-08', store: 'sxl-gf', month: '2026-08', item_id: it.id, cat: it.cat, group: it.group, text: it.text, verdict: verdicts[i] || '合格', track: false, note: '' }));

await at('報告：全部合格只寫「19 項全部合格」、可展開（整張表仍在）；列印可按', async () => {
  const { root, ctx } = ready({ ctx: { params: { store: 'sxl-gf', month: '2026-08' } }, data: { ops_records: [mkRec()], ops_details: mkDet({}) } });
  const unmount = mountReport(root, ctx);
  await flush();
  const det = findDescendant(root, (n) => n.tagName === 'DETAILS');
  assert.ok(det, '全部合格用可展開的區塊');
  const sum = findDescendant(det, (n) => n.tagName === 'SUMMARY');
  assert.equal(sum.textContent, '19 項全部合格');
  assert.ok(findDescendant(det, (n) => n.classList && n.classList.contains('report-ops-all')), '展開後才看的整張表還在 DOM 裡');
  assert.equal(findDescendant(root, (n) => n.classList && n.classList.contains('report-ops-fail')), null, '沒有未完成就沒有未完成表');
  assert.equal(byId(root, 'opsreport-print').disabled, false);
  unmount();
});

await at('報告：有未完成時照舊（未完成表＋全部檢查項目表，不收合）', async () => {
  const { root, ctx } = ready({ ctx: { params: { store: 'sxl-gf', month: '2026-08' } }, data: { ops_records: [mkRec({ pass_count: 18, fail_count: 1, pass_rate: 95 })], ops_details: mkDet({ 3: '未完成' }) } });
  const unmount = mountReport(root, ctx);
  await flush();
  assert.equal(findDescendant(root, (n) => n.tagName === 'DETAILS'), null);
  assert.ok(findDescendant(root, (n) => n.classList && n.classList.contains('report-ops-fail')));
  assert.ok(findDescendant(root, (n) => n.classList && n.classList.contains('report-ops-all')));
  unmount();
});

await at('報告：沒有紀錄時「列印」變灰；換到有紀錄的月份又可按', async () => {
  const { root, ctx } = ready({ ctx: { params: { store: 'sxl-gf', month: '2026-09' } }, data: { ops_records: [mkRec()], ops_details: mkDet({}) } });
  const unmount = mountReport(root, ctx);
  await flush();
  assert.equal(byId(root, 'opsreport-print').disabled, true, '無紀錄：列印 disabled');
  fireChange(byId(root, 'opsreport-month'), '2026-08');
  assert.equal(byId(root, 'opsreport-print').disabled, false, '有紀錄：列印可按');
  unmount();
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
