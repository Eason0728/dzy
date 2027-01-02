// test/dorm-list.test.mjs —— T3-2 驗收：modules/dorm/views/list.js（合約清單）
//                                        與 modules/dorm/index.js（mount/onRoute/badge）
// 跑法：node test/dorm-list.test.mjs
//
// ⚠ 宿舍合約系統存的是同仁實際簽過的租約，是法律文件。這支測試全程用假資料、假
// ctx.api.call，一律不打真實網路——測試最開始就把 globalThis.fetch 換成「呼叫了就丟錯」
// 的哨兵函式（做法照抄 test/dorm-api.test.mjs），檔案最後對呼叫次數做總量斷言。
//
// 沒有 jsdom，DOM stub（FakeElement／FakeDocument／withEvents／flush／byId／allByClass／
// byDataAttr／findDescendant／findAllDescendants／fireClick）照抄
// test/audit-stock-fill.test.mjs 的做法。ctx.fmt 直接用 platform/fmt.js 的真正實作
// （純函式、沒有瀏覽器依賴，同該檔案的理由）。ctx.ui／ctx.api／ctx.can／ctx.nav 全部
// 造假、只記錄呼叫。

'use strict';

const realNetworkCalls = [];
globalThis.fetch = async (url) => {
  realNetworkCalls.push(String(url));
  throw new Error('GUARD: 這次呼叫沒有被 mock，攔截下來避免真的打網路。url=' + url);
};

import assert from 'node:assert/strict';
import { esc, datetime, date, roc, money } from '../platform/fmt.js';
import { validateManifest } from '../platform/manifest-check.js';

// ============================================================
// 0. 事件系統 + 最小 DOM stub（照抄 test/audit-stock-fill.test.mjs）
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

  get firstChild() {
    return this.children[0] || null;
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

// ============================================================
// 1. 樹狀查找／事件觸發小工具（照抄 test/audit-stock-fill.test.mjs）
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

function allByClass(root, cls) {
  return findAllDescendants(root, (n) => n.classList && n.classList.contains(cls));
}
function allByDataAttr(root, name, value) {
  return findAllDescendants(root, (n) => n.getAttribute && n.getAttribute(name) === value);
}
function textOf(root) {
  // FakeElement 的 textContent 只在「直接 set」時有值；escEl()/el(text) 混用 innerHTML
  // 與 children，所以找文字要遞迴撈 innerHTML 與 textContent 兩種寫法，同時涵蓋。
  const own = root._textContent || root._innerHTML || '';
  const childText = (root.children || []).map(textOf).join('');
  return own + childText;
}
function findByText(root, text) {
  return findDescendant(root, (n) => textOf(n).includes(text) && (n.children || []).every((c) => !textOf(c).includes(text)));
}

function fireClick(node) {
  node.dispatchEvent(makeEvent('click', { bubbles: true, target: node }));
}

/** 等待 microtask/setImmediate 佇列跑過幾輪，讓 async 呼叫鏈落地（同 audit-stock-fill 慣例）。 */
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
// 2. 假 ctx／假資料
// ============================================================

function makeContract(overrides) {
  return Object.assign({
    contract_id: 'C0001',
    name: '王小明',
    room: '二樓單人房',
    bed: '',
    room_bed_display: '二樓單人房',
    rent: 3500,
    term_start: '2026-01-01',
    term_end: '2026-06-30',
    term_no: '1',
    status: '在住',
    terminate_flag: '',
    signed_at: '2026-01-02 09:15:00'
  }, overrides);
}

function farFutureDateStr(days) {
  return date(new Date(Date.now() + days * 24 * 60 * 60 * 1000));
}

/** 造一個假 ctx；state 記錄所有呼叫，供斷言用。canWrite 控制 ctx.can('dorm.write')。 */
function makeFakeCtx({ canWrite = true, listHandler, terminateHandler, nextConfirm = true } = {}) {
  const state = {
    apiCalls: [],
    toasts: [],
    loadingCalls: [],
    confirmCalls: [],
    nextConfirm
  };

  const ctx = {
    user: { id: 'u001', name: '王會計', role: 'manager', node: '' },
    can: (perm) => (perm === 'dorm.write' ? canWrite : true),
    api: {
      call: async (backendId, action, payload) => {
        state.apiCalls.push({ backendId, action, payload });
        if (action === 'list') {
          if (typeof listHandler === 'function') return listHandler(payload);
          return { ok: true, data: { contracts: [] } };
        }
        if (action === 'terminate') {
          if (typeof terminateHandler === 'function') return terminateHandler(payload);
          return { ok: true, data: {} };
        }
        return { ok: false, error: '未知的 action：' + action };
      }
    },
    ui: {
      toast: (message, type) => { state.toasts.push({ message, type }); },
      loading: (on) => { state.loadingCalls.push(on); },
      confirm: async (message) => {
        state.confirmCalls.push(message);
        return typeof state.nextConfirm === 'function' ? state.nextConfirm() : state.nextConfirm;
      },
      dialog: () => { throw new Error('不該呼叫 ctx.ui.dialog()：list.js 只用 ctx.ui.confirm()'); },
      signaturePad: () => { throw new Error('不該呼叫 ctx.ui.signaturePad()：這個分頁用不到簽名板'); }
    },
    fmt: { esc, datetime, date, roc, money },
    nav: () => {},
    viewId: 'list',
    params: {}
  };

  return { ctx, state };
}

// ============================================================
// 3. 測試小工具
// ============================================================

let passed = 0;
let failed = 0;
const failures = [];

async function at(name, fn) {
  try {
    await fn();
    passed++;
  } catch (err) {
    failed++;
    failures.push({ name, err });
  }
}

const { mountList } = await import('../modules/dorm/views/list.js');
const dormIndex = (await import('../modules/dorm/index.js')).default;
const dormManifest = (await import('../modules/dorm/manifest.js')).default;

// ============================================================
// A. manifest 驗證：通過 platform/manifest-check.js（errors 為空）
// ============================================================

await at('manifest：驗證通過，errors 為空陣列', () => {
  const r = validateManifest(dormManifest);
  assert.equal(r.ok, true, 'manifest 應驗證通過：' + JSON.stringify(r.errors));
  assert.deepEqual(r.errors, []);
  assert.equal(dormManifest.backend, dormManifest.ns, 'backend 必須等於 ns（spec §4.1）');
  assert.deepEqual(dormManifest.views.map((v) => v.id), ['list', 'handover'], 'views 兩個分頁（合約、退宿點交），list 是第一個（預設分頁）；建立合約改成清單工具列按鈕');
  assert.equal(dormManifest.viewAliases.create, 'list?new=1', '舊網址 #/dorm/create 要轉到清單並打開建單表單');
});

// ============================================================
// B. 清單渲染正確
// ============================================================

await at('清單渲染：多筆合約都畫出來，欄位內容正確（編號／姓名／房間床位／租金／期別／簽署）', async () => {
  const root = new FakeElement('div');
  const contracts = [
    makeContract({ contract_id: 'C0001', name: '王小明', rent: 3500, term_no: '1', signed_at: '2026-01-02 09:15:00' }),
    makeContract({ contract_id: 'C0002', name: '陳小華', room: '三樓四人房', bed: 'A', room_bed_display: '', rent: 1500, term_no: '不定期', status: '在住', signed_at: '' })
  ];
  const { ctx, state } = makeFakeCtx({ listHandler: () => ({ ok: true, data: { contracts } }) });

  const unmount = mountList(root, ctx);
  await flush();

  const rows = allByDataAttr(root, 'data-role', 'contract-row');
  assert.equal(rows.length, 2, '兩筆合約應該各畫一列');

  assert.ok(findByText(rows[0], 'C0001'), '第一列要看得到編號 C0001');
  assert.ok(findByText(rows[0], '王小明'), '第一列要看得到姓名');
  assert.ok(findByText(rows[0], '3,500'), '租金要用千分位（ctx.fmt.money）');
  assert.ok(findByText(rows[0], '第 1 期'), '期別 1 要顯示「第 1 期」');
  assert.ok(findByText(rows[0], '2026-01-02'), '簽署日期要顯示（ctx.fmt.date 只取日期）');

  assert.ok(findByText(rows[1], '三樓四人房 A'), '沒有 room_bed_display 時要自己組房間+床位');
  assert.ok(findByText(rows[1], '不定期（月租）'), '期別「不定期...」開頭要顯示「不定期（月租）」');
  assert.ok(findByText(rows[1], '1,500'), '第二筆租金也要千分位');

  assert.equal(state.apiCalls.filter((c) => c.action === 'list').length, 1, '掛載時應該只打一次 list');
  assert.deepEqual(state.apiCalls.map((c) => c.action).sort(), ['dormRenewStatus', 'list', 'rooms'], '只多讀一次 rooms（算空床用）與同仁確認狀態，都是讀取類，沒有任何寫入');

  unmount();
});

// ============================================================
// C. 狀態顯示正確
// ============================================================

await at('狀態顯示：預設只列在住；「全部」才看得到待簽／已退宿；在住用「剩下」欄、待簽 tag-warn、已退宿中性 tag，終止旗標顯示在剩下欄', async () => {
  const root = new FakeElement('div');
  const contracts = [
    makeContract({ contract_id: 'C0001', status: '在住', term_end: farFutureDateStr(100), terminate_flag: '已通知終止 2026-08-10' }),
    makeContract({ contract_id: 'C0002', status: '待簽', terminate_flag: '' }),
    makeContract({ contract_id: 'C0003', status: '已退宿', terminate_flag: '' })
  ];
  const { ctx } = makeFakeCtx({ listHandler: () => ({ ok: true, data: { contracts } }) });

  const unmount = mountList(root, ctx);
  await flush();

  assert.equal(allByDataAttr(root, 'data-role', 'contract-row').length, 1, '預設「在住」只列在住的一份');
  fireClick(allByDataAttr(root, 'data-seg', 'all')[0]);
  const rows = allByDataAttr(root, 'data-role', 'contract-row');
  assert.equal(rows.length, 3, '「全部」三份都列');

  assert.ok(findByText(rows[0], '剩 100 天'), '在住用「剩 N 天」顯示');
  assert.equal(findDescendant(rows[0], (n) => n.classList && n.classList.contains('tag-ok')), null, '在住不再另外畫狀態標籤');
  assert.ok(findByText(rows[0], '已通知終止 2026-08-10'), '有終止旗標時要顯示旗標文字');

  const warnTag = findDescendant(rows[1], (n) => n.classList && n.classList.contains('tag-warn'));
  assert.ok(warnTag, '待簽狀態要用 tag-warn');

  const tagEls = allByClass(rows[2], 'tag');
  assert.equal(tagEls.length, 1, '已退宿狀態要有一個 tag');
  assert.ok(!tagEls[0].classList.contains('tag-ok') && !tagEls[0].classList.contains('tag-warn') && !tagEls[0].classList.contains('tag-danger'),
    '已退宿是中性樣式，不套用 tag-ok/tag-warn/tag-danger 任何顏色變體（不新增色碼）');
  assert.equal(allByDataAttr(rows[2], 'data-action', 'more').length, 0, '已退宿沒有可做的動作，不畫「⋯」');

  unmount();
});

await at('摘要與篩選：在住人數、30 天內到期、本月租金合計、已退宿份數；搜尋可用姓名、房間、合約編號；快到期標黃', async () => {
  const root = new FakeElement('div');
  const contracts = [
    makeContract({ contract_id: 'C0001', name: '甲', rent: 3000, term_end: farFutureDateStr(10) }),
    makeContract({ contract_id: 'C0002', name: '乙', rent: 2000, term_end: farFutureDateStr(90), room_bed_display: '三樓1號房 A' }),
    makeContract({ contract_id: 'C0003', name: '丙', status: '已退宿', rent: 999 })
  ];
  const { ctx } = makeFakeCtx({ listHandler: () => ({ ok: true, data: { contracts } }) });
  const unmount = mountList(root, ctx);
  await flush();

  const sum = textOf(allByDataAttr(root, 'data-role', 'dorm-summary')[0]);
  assert.ok(sum.includes('2<small>人</small>') && sum.includes('1<small>份</small>') && sum.includes('$5,000'), '摘要：' + sum);
  assert.ok(sum.includes('30 天內到期') && !sum.includes('空床'), 'rooms 讀不到就不顯示空床：' + sum);
  assert.ok(findDescendant(allByDataAttr(root, 'data-id', 'C0001')[0], (n) => n.classList && n.classList.contains('dorm-due-soon')), '10 天後到期要有黃色標籤');
  assert.ok(findByText(allByDataAttr(root, 'data-id', 'C0001')[0], '不退租就自動轉月租'));

  const input = findDescendant(root, (n) => n.tagName === 'INPUT');
  input.value = '3樓1號房'.replace('3樓', '三樓');
  input.dispatchEvent(makeEvent('input', {}));
  assert.equal(allByDataAttr(root, 'data-role', 'contract-row').length, 1, '用房間名搜尋');
  input.value = 'c0001';
  input.dispatchEvent(makeEvent('input', {}));
  assert.equal(allByDataAttr(root, 'data-role', 'contract-row').length, 1, '用合約編號搜尋（不分大小寫）');
  input.value = '沒這個人';
  input.dispatchEvent(makeEvent('input', {}));
  assert.equal(allByDataAttr(root, 'data-role', 'contract-row').length, 0);
  assert.ok(findByText(root, '沒有符合的合約'));

  unmount();
});

await at('空床：rooms 讀得到才顯示，床位被在住合約占用就不算', async () => {
  const root = new FakeElement('div');
  const contracts = [makeContract({ contract_id: 'C0001', room: '二樓四人房', bed: '1號床位', room_bed_display: '二樓四人房 1號床位' })];
  const { ctx } = makeFakeCtx({ listHandler: () => ({ ok: true, data: { contracts } }) });
  const baseCall = ctx.api.call;
  ctx.api.call = async (b, a, p) => (a === 'rooms'
    ? { ok: true, data: { rooms: [{ room: '二樓單人房', beds: [], type: '單人房' }, { room: '二樓四人房', beds: ['1號床位', '2號床位', '3號床位', '4號床位'], type: '四人房' }], equip: [] } }
    : baseCall(b, a, p));
  const unmount = mountList(root, ctx);
  await flush();
  const sum = textOf(allByDataAttr(root, 'data-role', 'dorm-summary')[0]);
  assert.ok(sum.includes('空床 4') && sum.includes('空床4'), '共 5 個床位、占用 1 個＝空 4：' + sum);
  unmount();
});

await at('「⋯」選單：預設收起；按「⋯」打開、再按收起；選單裡才有標記終止／取消終止', async () => {
  const root = new FakeElement('div');
  const contracts = [makeContract({ contract_id: 'C0001', status: '在住', terminate_flag: '已標記終止' })];
  const { ctx } = makeFakeCtx({ listHandler: () => ({ ok: true, data: { contracts } }) });
  const unmount = mountList(root, ctx);
  await flush();
  const menu = allByDataAttr(root, 'data-role', 'row-menu')[0];
  assert.ok(menu && menu.hidden === true, '選單預設收起');
  assert.ok(findByText(menu, '取消終止'), '已有終止標記的合約，選單裡是「取消終止」');
  const more = allByDataAttr(root, 'data-action', 'more')[0];
  fireClick(more);
  assert.equal(menu.hidden, false, '按「⋯」打開');
  fireClick(more);
  assert.equal(menu.hidden, true, '再按收起');
  unmount();
});

await at('建立合約：有寫入權限才有按鈕；按下去開建單表單，返回回到清單；舊網址 ?new=1 直接開', async () => {
  const mk = (canWrite, params) => {
    const root = new FakeElement('div');
    const { ctx } = makeFakeCtx({ canWrite, listHandler: () => ({ ok: true, data: { contracts: [] } }) });
    ctx.params = params || {};
    ctx.api.call = ((orig) => async (b, a, p) => (a === 'rooms' ? { ok: true, data: { rooms: [], equip: [] } } : orig(b, a, p)))(ctx.api.call);
    return { root, ctx };
  };
  const ro = mk(false);
  const u0 = mountList(ro.root, ro.ctx);
  await flush();
  assert.equal(allByDataAttr(ro.root, 'data-action', 'open-create').length, 0, '唯讀者沒有建立合約按鈕');
  u0();

  const rw = mk(true);
  const u1 = mountList(rw.root, rw.ctx);
  await flush();
  const btn = allByDataAttr(rw.root, 'data-action', 'open-create')[0];
  assert.ok(btn, '有 dorm.write 就有建立合約按鈕');
  fireClick(btn);
  await flush();
  assert.ok(findByText(rw.root, '建立合約單'), '按下去顯示原本的建單表單');
  fireClick(allByDataAttr(rw.root, 'data-action', 'close-create')[0]);
  await flush();
  assert.equal(findByText(rw.root, '建立合約單'), null, '返回後建單表單卸掉');
  u1();

  const nw = mk(true, { new: '1' });
  const u2 = mountList(nw.root, nw.ctx);
  await flush();
  assert.ok(findByText(nw.root, '建立合約單'), '?new=1 直接打開建單表單');
  u2();
});

// ============================================================
// D. 終止合約：二次確認，取消時不呼叫後端
// ============================================================

await at('終止合約：點擊後跳出確認；使用者取消 → 完全不呼叫後端 terminate', async () => {
  const root = new FakeElement('div');
  const contracts = [makeContract({ contract_id: 'C0001', status: '在住' })];
  const { ctx, state } = makeFakeCtx({
    canWrite: true,
    listHandler: () => ({ ok: true, data: { contracts } }),
    nextConfirm: false // 使用者按取消
  });

  const unmount = mountList(root, ctx);
  await flush();

  const btn = allByDataAttr(root, 'data-action', 'toggle-terminate')[0];
  assert.ok(btn, '在住合約且有寫入權限應該看得到終止按鈕');
  fireClick(btn);
  await flush();

  assert.equal(state.confirmCalls.length, 1, '應該呼叫一次 ctx.ui.confirm()');
  const terminateCalls = state.apiCalls.filter((c) => c.action === 'terminate');
  assert.equal(terminateCalls.length, 0, '使用者取消後，不該呼叫後端 terminate');

  unmount();
});

await at('終止合約：使用者確認 → 呼叫後端 terminate（帶正確 contract_id），成功後重新整理清單並 toast', async () => {
  const root = new FakeElement('div');
  let listHits = 0;
  const contracts = [makeContract({ contract_id: 'C0001', status: '在住', terminate_flag: '' })];
  const { ctx, state } = makeFakeCtx({
    canWrite: true,
    listHandler: () => { listHits++; return { ok: true, data: { contracts } }; },
    terminateHandler: (payload) => {
      assert.equal(payload.contract_id, 'C0001', '終止動作要帶正確的 contract_id');
      return { ok: true, data: { terminate_flag: '已通知終止 2026-08-16' } };
    },
    nextConfirm: true
  });

  const unmount = mountList(root, ctx);
  await flush();
  assert.equal(listHits, 1, '掛載時打一次 list（基準線）');

  const btn = allByDataAttr(root, 'data-action', 'toggle-terminate')[0];
  fireClick(btn);
  await flush();

  const terminateCalls = state.apiCalls.filter((c) => c.action === 'terminate');
  assert.equal(terminateCalls.length, 1, '確認後應該呼叫一次後端 terminate');
  assert.equal(listHits, 2, '終止成功後應該重新整理清單（再打一次 list）');
  const okToasts = state.toasts.filter((t) => t.type === 'ok');
  assert.ok(okToasts.length >= 1, '成功後應該有成功 toast');

  unmount();
});

// ============================================================
// E. 只有 dorm.read（沒有 dorm.write）時看不到終止按鈕
// ============================================================

await at('權限：只有 dorm.read（canWrite=false）時，在住合約也看不到終止按鈕，且完全不呼叫 terminate', async () => {
  const root = new FakeElement('div');
  const contracts = [makeContract({ contract_id: 'C0001', status: '在住' })];
  const { ctx, state } = makeFakeCtx({ canWrite: false, listHandler: () => ({ ok: true, data: { contracts } }) });

  const unmount = mountList(root, ctx);
  await flush();

  const btns = allByDataAttr(root, 'data-action', 'toggle-terminate');
  assert.equal(btns.length, 0, '唯讀者不該看到終止按鈕');
  assert.equal(state.confirmCalls.length, 0, '不該有任何確認彈窗');
  const terminateCalls = state.apiCalls.filter((c) => c.action === 'terminate');
  assert.equal(terminateCalls.length, 0, '唯讀者不可能觸發 terminate');

  unmount();
});

// ============================================================
// F. 後端回 {ok:false}：顯示 toast，不崩潰
// ============================================================

await at('載入清單：後端回 {ok:false} → 顯示 toast，不拋例外、畫面不崩潰', async () => {
  const root = new FakeElement('div');
  const { ctx, state } = makeFakeCtx({ listHandler: () => ({ ok: false, error: '通行碼錯誤' }) });

  let threw = false;
  let unmount;
  try {
    unmount = mountList(root, ctx);
    await flush();
  } catch {
    threw = true;
  }
  assert.equal(threw, false, 'mount 不該拋例外');
  const dangerToasts = state.toasts.filter((t) => t.type === 'danger');
  assert.ok(dangerToasts.length >= 1, '應該有一則錯誤 toast');
  assert.ok(dangerToasts.some((t) => t.message === '通行碼錯誤'), 'toast 應該帶後端的錯誤訊息');

  if (unmount) unmount();
});

await at('終止合約：後端回 {ok:false} → 顯示 toast，不拋例外、畫面不崩潰', async () => {
  const root = new FakeElement('div');
  const contracts = [makeContract({ contract_id: 'C0001', status: '在住' })];
  const { ctx, state } = makeFakeCtx({
    canWrite: true,
    listHandler: () => ({ ok: true, data: { contracts } }),
    terminateHandler: () => ({ ok: false, error: '只有在住合約可以標記終止' }),
    nextConfirm: true
  });

  const unmount = mountList(root, ctx);
  await flush();

  const btn = allByDataAttr(root, 'data-action', 'toggle-terminate')[0];
  let threw = false;
  try {
    fireClick(btn);
    await flush();
  } catch {
    threw = true;
  }
  assert.equal(threw, false, '終止失敗不該拋例外');
  const dangerToasts = state.toasts.filter((t) => t.type === 'danger');
  assert.ok(dangerToasts.some((t) => t.message === '只有在住合約可以標記終止'), '應該顯示後端的錯誤訊息');

  unmount();
});

// ============================================================
// G. 清單為空時有合理空狀態
// ============================================================

await at('空清單：後端回傳空陣列 → 顯示空狀態文字，表格隱藏，不是一片空白', async () => {
  const root = new FakeElement('div');
  const { ctx } = makeFakeCtx({ listHandler: () => ({ ok: true, data: { contracts: [] } }) });

  const unmount = mountList(root, ctx);
  await flush();

  const emptyEl = findDescendant(root, (n) => n.classList && n.classList.contains('dorm-list-empty'));
  assert.ok(emptyEl, '應該有空狀態元素');
  assert.equal(emptyEl.hidden, false, '空清單時空狀態要顯示');
  assert.ok(textOf(emptyEl).length > 0, '空狀態要有文字說明');

  const tableWrap = findDescendant(root, (n) => n.classList && n.classList.contains('table-wrap'));
  assert.equal(tableWrap.hidden, true, '空清單時表格要隱藏');

  const rows = allByDataAttr(root, 'data-role', 'contract-row');
  assert.equal(rows.length, 0, '不該有任何資料列');

  unmount();
});

// ============================================================
// H. badge()：30 天內到期的「在住」合約數
// ============================================================

await at('badge：只算「在住」且 30 天內到期的合約，待簽／已退宿／太久以後到期都不算', async () => {
  const dueSoonEnd = farFutureDateStr(10);   // 10 天後：算
  const notDueEnd = farFutureDateStr(200);   // 200 天後：不算
  const contracts = [
    makeContract({ contract_id: 'C0001', status: '在住', term_end: dueSoonEnd }),
    makeContract({ contract_id: 'C0002', status: '在住', term_end: notDueEnd }),
    makeContract({ contract_id: 'C0003', status: '待簽', term_end: dueSoonEnd }),
    makeContract({ contract_id: 'C0004', status: '已退宿', term_end: dueSoonEnd }),
    makeContract({ contract_id: 'C0005', status: '在住', term_end: dueSoonEnd })
  ];
  const ctx = {
    api: { call: async (backendId, action) => (action === 'list' ? { ok: true, data: { contracts } } : { ok: false, error: 'x' }) },
    fmt: { esc, datetime, date, roc, money }
  };

  const n = await dormIndex.badge(ctx);
  assert.equal(n, 2, 'C0001 與 C0005 是在住且 30 天內到期，應該算 2 筆：' + n);
});

await at('badge：後端回 {ok:false} → 回 null，不拋錯', async () => {
  const ctx = {
    api: { call: async () => ({ ok: false, error: '通行碼錯誤' }) },
    fmt: { esc, datetime, date, roc, money }
  };
  let threw = false;
  let n;
  try {
    n = await dormIndex.badge(ctx);
  } catch {
    threw = true;
  }
  assert.equal(threw, false, 'badge() 不該拋例外');
  assert.equal(n, null, '後端失敗應該回 null');
});

await at('badge：ctx.api.call 拋例外 → 回 null，不拋錯', async () => {
  const ctx = {
    api: { call: async () => { throw new Error('網路逾時'); } },
    fmt: { esc, datetime, date, roc, money }
  };
  let threw = false;
  let n;
  try {
    n = await dormIndex.badge(ctx);
  } catch {
    threw = true;
  }
  assert.equal(threw, false, 'badge() 不該讓例外往外拋');
  assert.equal(n, null);
});

await at('badge：contracts 不是陣列（回傳格式不符）→ 回 null，不拋錯', async () => {
  const ctx = {
    api: { call: async () => ({ ok: true, data: { contracts: 'not-an-array' } }) },
    fmt: { esc, datetime, date, roc, money }
  };
  const n = await dormIndex.badge(ctx);
  assert.equal(n, null);
});

// ============================================================
// I. index.js：viewId 分派——list 掛出清單，create／handover 是占位卡片
// ============================================================

await at('index.js：viewId=\'list\' 掛出合約清單（不是占位卡片）', async () => {
  const root = new FakeElement('div');
  const { ctx } = makeFakeCtx({ listHandler: () => ({ ok: true, data: { contracts: [] } }) });
  ctx.viewId = 'list';

  const unmount = dormIndex.mount(root, ctx);
  await flush();

  assert.ok(findDescendant(root, (n) => n.classList && n.classList.contains('dorm-list-table')), 'viewId=list 應該掛出合約清單表格');
  const placeholder = findByText(root, '此分頁尚未完成');
  assert.equal(placeholder, null, '不該顯示占位卡片');

  unmount();
});

// 2026-08-17 斷言升級：原本這兩條釘的是「create／handover 還沒實作時顯示占位卡片」的
// **鷹架狀態**（T3-2 時代）。T3-3／T3-4 把兩個畫面做完後 index.js 已接線，正確行為變成
// 「掛載真畫面」；占位行為改用一個真正不存在的 viewId 來守（安全性質不變：未知分頁
// 不崩潰、顯示占位）。這不是弱化測試——驗的行為從「未完成時不崩潰」升級成「完成後真的能用」。
await at('index.js：viewId=\'create\' 與 \'handover\' 掛載真畫面（不再是占位卡片），不崩潰', async () => {
  const MARKERS = { create: '建立合約單', handover: '退宿點交' };
  for (const viewId of ['create', 'handover']) {
    const root = new FakeElement('div');
    const { ctx } = makeFakeCtx({ listHandler: () => ({ ok: true, data: { contracts: [] } }) });
    ctx.viewId = viewId;

    let threw = false;
    let unmount;
    try {
      unmount = dormIndex.mount(root, ctx);
      await flush();
    } catch {
      threw = true;
    }
    assert.equal(threw, false, `viewId=${viewId} 掛載不該拋例外`);
    assert.equal(findByText(root, '此分頁尚未完成'), null, `viewId=${viewId} 不該再顯示占位卡片`);
    assert.ok(findByText(root, MARKERS[viewId]), `viewId=${viewId} 應該掛載真畫面（找得到「${MARKERS[viewId]}」）`);

    if (unmount) unmount();
  }
});

await at('index.js：真正未知的 viewId 仍顯示「此分頁尚未完成」占位，不崩潰', async () => {
  const root = new FakeElement('div');
  const { ctx } = makeFakeCtx({ listHandler: () => ({ ok: true, data: { contracts: [] } }) });
  ctx.viewId = 'no-such-view';

  let threw = false;
  let unmount;
  try {
    unmount = dormIndex.mount(root, ctx);
    await flush();
  } catch {
    threw = true;
  }
  assert.equal(threw, false, '未知 viewId 掛載不該拋例外');
  assert.ok(findByText(root, '此分頁尚未完成'), '未知 viewId 應該顯示占位卡片');

  if (unmount) unmount();
});

await at('index.js：onRoute 切分頁——同一次 mount 內從 list 切到 create 會換成建單畫面', async () => {
  const root = new FakeElement('div');
  const { ctx } = makeFakeCtx({ listHandler: () => ({ ok: true, data: { contracts: [] } }) });
  ctx.viewId = 'list';

  const unmount = dormIndex.mount(root, ctx);
  await flush();
  assert.ok(findDescendant(root, (n) => n.classList && n.classList.contains('dorm-list-table')), '一開始應該是清單畫面');

  ctx.viewId = 'create'; // 殼原地更新同一個 ctx 物件（spec §4.7），再呼叫 onRoute
  dormIndex.onRoute(ctx);
  await flush();

  assert.equal(findDescendant(root, (n) => n.classList && n.classList.contains('dorm-list-table')), null, '切到 create 後清單表格應該被換掉');
  assert.ok(findByText(root, '建立合約單'), '切到 create 後應該顯示建單畫面');

  unmount();
});

// ============================================================
// K. 到期提示：月租制（不定期）、已期滿、快到期，清單／alerts／badge／摘要同一套規則
// ============================================================

const FLAG = '已通知終止 2026-08-10';

function expiryContracts() {
  const mk = (id, name, days, extra) => makeContract(Object.assign(
    { contract_id: id, name, term_end: farFutureDateStr(days) }, extra));
  return [
    mk('M1', '月租', -40, { term_no: '不定期' }),
    mk('M2', '月租終止', -50, { term_no: '不定期', terminate_flag: FLAG }),
    mk('M3', '月租未來', 10, { term_no: '不定期（月租）' }),
    mk('E1', '期滿', -3),
    mk('E2', '過期終止', -5, { terminate_flag: FLAG }),
    mk('S0', '今天', 0),
    mk('S1', '快到', 12),
    mk('S2', '快到終止', 20, { terminate_flag: FLAG }),
    mk('F1', '還久', 100),
    mk('R1', '退宿', -10, { status: '已退宿', terminate_flag: FLAG })
  ];
}

async function mountExpiry() {
  const root = new FakeElement('div');
  const contracts = expiryContracts();
  const { ctx } = makeFakeCtx({ listHandler: () => ({ ok: true, data: { contracts } }) });
  const unmount = mountList(root, ctx);
  await flush();
  const row = (id) => allByDataAttr(root, 'data-id', id)[0];
  const left = (id) => allByClass(row(id), 'dl-c-left')[0];
  const parts = (id) => left(id).children.map((n) => [n.className, textOf(n)]);
  return { root, unmount, row, left, parts };
}

await at('清單「剩下」欄：月租制只顯示中性標籤，不出現已過期／續約；有終止旗標提醒開點交單並保留原文', async () => {
  const { unmount, parts, left } = await mountExpiry();
  assert.deepEqual(parts('M1'), [['tag', '月租制']]);
  assert.deepEqual(parts('M2'), [['tag', '月租制'], ['dl-sub', '搬走時開點交單'], ['dl-sub', FLAG]]);
  assert.deepEqual(parts('M3'), [['tag', '月租制']], 'term_end 落在未來的不定期也一樣');
  for (const id of ['M1', 'M2', 'M3']) assert.ok(!/已過期|續約|剩 /.test(textOf(left(id))), id + '：' + textOf(left(id)));
  unmount();
});

await at('清單「剩下」欄：非不定期的已期滿／已過期／快到期／還久', async () => {
  const { unmount, parts } = await mountExpiry();
  assert.deepEqual(parts('E1'), [['tag tag-warn', '已期滿'], ['dl-sub', '系統會自動轉月租']]);
  assert.deepEqual(parts('E2'), [['tag tag-danger', '已過期 5 天'], ['dl-sub', '請開點交單'], ['dl-sub', FLAG]]);
  assert.deepEqual(parts('S0'), [['tag tag-warn dorm-due-soon', '今天到期'], ['dl-sub', '不退租就自動轉月租']]);
  assert.deepEqual(parts('S1'), [['tag tag-warn dorm-due-soon', '剩 12 天'], ['dl-sub', '不退租就自動轉月租']]);
  assert.deepEqual(parts('S2'), [['tag tag-warn dorm-due-soon', '剩 20 天'], ['dl-sub', '到期請開點交單'], ['dl-sub', FLAG]]);
  assert.deepEqual(parts('F1'), [['', '剩 100 天']]);
  unmount();
});

await at('摘要與 badge：30 天內到期不算不定期的合約', async () => {
  const { root, unmount } = await mountExpiry();
  const sum = textOf(allByDataAttr(root, 'data-role', 'dorm-summary')[0]);
  assert.ok(sum.includes('30 天內到期3<small>份</small>'), 'S0／S1／S2 共 3 份：' + sum);
  unmount();
  const { ctx } = makeFakeCtx({ listHandler: () => ({ ok: true, data: { contracts: expiryContracts() } }) });
  assert.equal(await dormIndex.badge(ctx), 3);
});

await at('alerts：各分支的等級與文字；不定期沒終止的不列、不出現續約', async () => {
  const { ctx } = makeFakeCtx({ listHandler: () => ({ ok: true, data: { contracts: expiryContracts() } }) });
  const rows = await dormIndex.alerts(ctx);
  const md = (days) => { const d = farFutureDateStr(days); return Number(d.slice(5, 7)) + '/' + Number(d.slice(8, 10)); };
  const row = (level, name, msg) => ({ level, text: name + '（二樓單人房）：' + msg, view: 'list' });
  assert.deepEqual(rows, [
    row('warn', '月租終止', '已通知終止，搬走時開點交單'),
    row('error', '過期終止', '合約 ' + md(-5) + ' 已到期，請開點交單'),
    row('warn', '期滿', '合約 ' + md(-3) + ' 已期滿，系統會自動轉月租'),
    row('warn', '今天', '合約 ' + md(0) + ' 到期，不退租就自動轉月租'),
    row('warn', '快到', '合約 ' + md(12) + ' 到期，不退租就自動轉月租'),
    row('warn', '快到終止', '合約 ' + md(20) + ' 到期，到期請開點交單')
  ]);
  assert.ok(!rows.some((r) => /續約|還是在住/.test(r.text)));
});

// ============================================================
// L. 同仁確認續租狀態、標記終止的說明文字（2027-01-01）
// ============================================================

async function mountWithStatus(status) {
  const root = new FakeElement('div');
  const asked = [];
  const { ctx } = makeFakeCtx({ canWrite: true, nextConfirm: false, listHandler: () => ({ ok: true, data: { contracts: expiryContracts() } }) });
  const base = ctx.api.call;
  ctx.api.call = async (b, a, p) => (a === 'dormRenewStatus' ? status : base(b, a, p));
  ctx.ui.confirm = async (m) => { asked.push(m); return false; };
  const unmount = mountList(root, ctx);
  await flush();
  const notes = (id) => allByDataAttr(allByDataAttr(root, 'data-id', id)[0], 'data-role', 'renew-note').map(textOf);
  const ask = async (id) => { fireClick(allByDataAttr(root, 'data-action', 'toggle-terminate').find((b) => b.getAttribute('data-id') === id)); await flush(); return asked.pop(); };
  return { notes, ask, unmount };
}

await at('確認狀態：確認過寫日期；30 天內或月租制、沒終止的寫未確認；已標終止的不寫已確認（M2、S2）；對不到帳號另標', async () => {
  const { notes, ask, unmount } = await mountWithStatus({ ok: true, data: { enabled: true, confirmed: { M2: '2027-01-04 09:10:11', S2: '2027-01-04 09:10:11', M3: '2027-01-05 09:10:11', S0: '2027-01-06 08:00:00' }, checking: ['E1', 'E2'], unmatched: ['S1', 'F1'] } });
  const got = Object.fromEntries(['M1', 'M2', 'M3', 'E1', 'E2', 'S0', 'S1', 'S2', 'F1'].map((id) => [id, notes(id)]));
  assert.deepEqual(got, { M1: ['同仁未確認'], M2: [], M3: ['已確認續租 1/5'], E1: ['同仁已送出，核對中'], E2: [], S0: ['已確認續租 1/6'], S1: ['同仁未確認', '對不到同仁帳號'], S2: [], F1: ['對不到同仁帳號'] });
  assert.equal(await ask('S1'), '確定要標記終止「快到」的合約嗎？同仁登入管理系統會看到提醒，仍請自行告知。');
  unmount();
});

await at('確認狀態：連續重讀時，先送的晚回來不蓋掉新的', async () => {
  const root = new FakeElement('div');
  const { ctx } = makeFakeCtx({ canWrite: true, nextConfirm: true, listHandler: () => ({ ok: true, data: { contracts: expiryContracts() } }) });
  const base = ctx.api.call;
  const waits = [];
  ctx.api.call = (b, a, p) => (a === 'dormRenewStatus' ? new Promise((r) => waits.push(r)) : base(b, a, p));
  const unmount = mountList(root, ctx);
  await flush();
  fireClick(allByDataAttr(root, 'data-action', 'toggle-terminate').find((b) => b.getAttribute('data-id') === 'F1'));   // 寫入後會重讀
  await flush();
  assert.equal(waits.length, 2);
  const st = (confirmed) => ({ ok: true, data: { enabled: true, confirmed, unmatched: [] } });
  waits[1](st({})); await flush();
  waits[0](st({ S1: '2027-01-05 09:00:00' })); await flush();
  assert.deepEqual(allByDataAttr(allByDataAttr(root, 'data-id', 'S1')[0], 'data-role', 'renew-note').map(textOf), ['同仁未確認']);
  unmount();
});

await at('確認狀態：開關關、舊後端、讀取失敗 → 清單照舊不顯示，標記終止寫「系統不會通知同仁」', async () => {
  for (const st of [{ ok: true, data: { enabled: false } }, { ok: false, error: '不支援的操作' }, { ok: false, error: '請求逾時，請稍後再試' }, null]) {
    const { notes, ask, unmount } = await mountWithStatus(st);
    for (const id of ['M1', 'S0', 'S1', 'F1']) assert.deepEqual(notes(id), [], JSON.stringify(st));
    assert.equal(await ask('S1'), '確定要標記終止「快到」的合約嗎？系統不會通知同仁，請自行告知。');
    unmount();
  }
});

// ============================================================
// M. 執行長／總經理／董事長不收宿舍到期提醒、標記終止的說明文字（2027-01-02）
// ============================================================

await at('執行長／總經理／董事長：首頁提醒與紅字都沒有宿舍（有 dorm.write 也一樣）；其他職稱、讀不到職稱、舊殼照收；不自己發請求', async () => {
  const run = async (titleCode) => {
    const { ctx, state } = makeFakeCtx({ canWrite: true, listHandler: () => ({ ok: true, data: { contracts: expiryContracts() } }) });
    if (titleCode) ctx.titleCode = titleCode;
    const out = [await dormIndex.badge(ctx), (await dormIndex.alerts(ctx)).length];
    assert.deepEqual([...new Set(state.apiCalls.map((c) => c.action))].sort(), ['dormRenewStatus', 'list'], '職稱共用殼的那一次，模組不另外讀');
    return out;
  };
  for (const t of ['ceo', 'gm', 'chair']) assert.deepEqual(await run(async () => t), [0, 0], t);
  for (const t of ['hm', 'hs', 'odir', '']) assert.deepEqual(await run(async () => t), [3, 6], t || '讀不到');
  assert.deepEqual(await run(async () => { throw new Error('boom'); }), [3, 6]);
  assert.deepEqual(await run(null), [3, 6], '舊殼沒有 titleCode');
});

await at('清單慢＋職稱慢：兩邊同時等，提醒仍在首頁 5 秒期限內出來', async () => {
  const wait = (ms, v) => new Promise((r) => setTimeout(r, ms, v));
  const { ctx } = makeFakeCtx({ listHandler: () => wait(3000, { ok: true, data: { contracts: expiryContracts() } }) });
  ctx.titleCode = () => wait(8000, 'hm');
  const t0 = Date.now();
  const [n, rows] = await Promise.all([dormIndex.badge(ctx), dormIndex.alerts(ctx)]);
  assert.deepEqual([n, rows.length], [3, 6]);
  assert.ok(Date.now() - t0 < 4500, '花了 ' + (Date.now() - t0) + ' 毫秒');
});

await at('標記終止的說明：系統不會通知同仁', async () => {
  const root = new FakeElement('div');
  const { ctx, state } = makeFakeCtx({ nextConfirm: false, listHandler: () => ({ ok: true, data: { contracts: [makeContract({ contract_id: 'C0001', name: '王小明', status: '在住' })] } }) });
  const unmount = mountList(root, ctx);
  await flush();
  fireClick(allByDataAttr(root, 'data-action', 'toggle-terminate')[0]);
  await flush();
  assert.deepEqual(state.confirmCalls, ['確定要標記終止「王小明」的合約嗎？系統不會通知同仁，請自行告知。']);
  unmount();
});

// ============================================================
// N. 同仁確認續租的不算進紅字與首頁提醒（2027-01-02）
// ============================================================

const dueFive = () => [1, 2, 3, 4, 5].map((i) => makeContract({ contract_id: 'D' + i, name: '同仁' + i, status: '在住', term_end: farFutureDateStr(i * 5) }));
const renewOk = (confirmed, checking = []) => ({ ok: true, data: { enabled: true, confirmed, checking, unmatched: [] } });
const AT = '2027-01-02 12:00:00';

async function homeNumbers(contracts, status) {
  const { ctx } = makeFakeCtx({ listHandler: () => ({ ok: true, data: { contracts } }) });
  const base = ctx.api.call;
  ctx.api.call = async (b, a, p) => {
    if (a !== 'dormRenewStatus') return base(b, a, p);
    assert.equal(b, 'platform');
    return typeof status === 'function' ? status() : status;
  };
  const [n, rows] = await Promise.all([dormIndex.badge(ctx), dormIndex.alerts(ctx)]);
  return { n, names: rows.map((r) => r.text.split('（')[0]) };
}

await at('確認續租：5 份 30 天內到期、3 份已確認 → 紅字 2、提醒只剩 2 列；清單的「已確認續租」是同一批', async () => {
  const status = renewOk({ D1: AT, D2: AT, D3: AT });
  assert.deepEqual(await homeNumbers(dueFive(), status), { n: 2, names: ['同仁4', '同仁5'] });
  const root = new FakeElement('div');
  const { ctx } = makeFakeCtx({ listHandler: () => ({ ok: true, data: { contracts: dueFive() } }) });
  const base = ctx.api.call;
  ctx.api.call = async (b, a, p) => (a === 'dormRenewStatus' ? status : base(b, a, p));
  const unmount = mountList(root, ctx);
  await flush();
  const shown = ['D1', 'D2', 'D3', 'D4', 'D5'].filter((id) => allByDataAttr(allByDataAttr(root, 'data-id', id)[0], 'data-role', 'renew-note').some((x) => textOf(x).startsWith('已確認續租')));
  assert.deepEqual(shown, ['D1', 'D2', 'D3']);
  unmount();
});

await at('確認續租：確認後被標記終止的仍算；核對中的仍算', async () => {
  const contracts = dueFive();
  contracts[0].terminate_flag = '已通知終止';
  assert.deepEqual(await homeNumbers(contracts, renewOk({ D1: AT, D2: AT }, ['D3'])), { n: 4, names: ['同仁1', '同仁3', '同仁4', '同仁5'] });
});

await at('確認續租：讀取失敗、拋錯、沒權限、開關關、格式不符 → 5 份全算（不是 0、不是 null）', async () => {
  const all = { n: 5, names: ['同仁1', '同仁2', '同仁3', '同仁4', '同仁5'] };
  const cases = [{ ok: false, error: '請求逾時，請稍後再試' }, { ok: false, error: '沒有權限' }, { ok: true, data: { enabled: false } }, null, () => { throw new Error('boom'); }];
  for (const st of cases) assert.deepEqual(await homeNumbers(dueFive(), st), all, String(JSON.stringify(st)));
});

await at('確認續租：讀取一直沒回 → 首頁 5 秒期限內照 5 份算', async () => {
  const t0 = Date.now();
  const got = await homeNumbers(dueFive(), () => new Promise(() => {}));
  assert.equal(got.n, 5);
  assert.equal(got.names.length, 5);
  assert.ok(Date.now() - t0 < 4500, '花了 ' + (Date.now() - t0) + ' 毫秒');
});

await at('確認續租：不定期（月租制）照舊不計，不管有沒有確認過', async () => {
  const contracts = dueFive();
  contracts[3].term_no = '不定期';
  contracts[4].term_no = '不定期';
  assert.deepEqual(await homeNumbers(contracts, renewOk({ D1: AT, D4: AT })), { n: 2, names: ['同仁2', '同仁3'] });
});

// ============================================================
// J. 真實網路守衛總量斷言
// ============================================================
assert.equal(realNetworkCalls.length, 0, 'J: 全程真實網路呼叫次數為 0（未被 mock 的 fetch 從未被呼叫）');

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
