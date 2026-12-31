// test/shell.test.mjs —— T1-8 驗收：platform/shell.js（殼：路由、導覽、掛載／卸載模組）
//
// shell.js 唯一認識的東西是 registry.js 給的清單（見 platform/registry.js 的 MODULES
// 陣列），所以這裡「注入假模組」的做法是：從 registry.js import 出 MODULES（它是
// export const，但陣列本身可變），在 import shell.js 之前把假 manifest push 進去——
// 完全不改 registry.js 這個檔案的原始碼，只是在測試當下讓它多幾筆假資料。
//
// shell.js 是「自啟動」模組（index.html 只有 <script type="module" src="platform/shell.js">，
// 沒有任何 inline JS 呼叫它），所以它在被 import 的當下就會自己找 <div id="app"> 開機。
// 這代表每個測試情境要先把 document/window/localStorage/MODULES 佈置好，
// 再用「帶查詢字串」的動態 import（例如 '../platform/shell.js?case=xxx'）取得一個
// 全新的模組實例（繞過 Node 的模組快取），讓每個情境都拿到一次全新的自啟動流程，
// 同時 auth.js／ui.js／api.js／registry.js 這些依賴仍然是同一份單例（本來就該共用）。
//
// platform/views/login.js 是「已完成、不准修改」的檔案，它用 innerHTML 建表單、
// 再用 querySelector 找欄位——所以這裡的 DOM stub 比 test/ui.test.mjs 那份更進一步，
// 多實作了一個很單純的 HTML 解析器＋querySelector（只需要撐住 login.js 那組簡單、
// 良好格式的樣板），讓 showLogin() 真的能呼叫到未修改的 login.js 而不會炸掉。
//
// 測試全程不打真實網路：預設 fetch 是一個「呼叫了就記一筆並丟錯」的哨兵函式，
// 只有需要驗證 ctx.api.call 轉接的那個測試會暫時換成假 fetch，用完立刻換回哨兵。

'use strict';

import assert from 'node:assert/strict';

// ============================================================
// 0. 事件系統（addEventListener／dispatchEvent，含手刻的冒泡邏輯）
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
// 1. 最小 DOM stub：FakeElement／FakeDocument／FakeWindow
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

// login.js 的樣板是良好格式的簡單巢狀 HTML（見 platform/views/login.js），
// 這個解析器只求撐住那種寫法：標籤／屬性（雙引號、單引號、無引號、布林屬性都支援）／
// 文字節點／void 元素（input 等自動不需要對應的關閉標籤）。
const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);

function parseAttrString(s) {
  const attrs = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(s))) {
    const name = m[1];
    const value = m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4] !== undefined ? m[4] : '';
    attrs[name] = value;
  }
  return attrs;
}

function parseHtmlToNodes(doc, html) {
  const rootHolder = doc.createElement('x-root');
  const stack = [rootHolder];
  const tokenRe =
    /<!--[\s\S]*?-->|<\/\s*([a-zA-Z][a-zA-Z0-9-]*)\s*>|<\s*([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[a-zA-Z_:][-a-zA-Z0-9_:.]*(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)\s*>|([^<]+)/g;
  let m;
  while ((m = tokenRe.exec(html)) !== null) {
    if (m[1]) {
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i].tagName.toLowerCase() === m[1].toLowerCase()) {
          stack.length = i;
          break;
        }
      }
    } else if (m[2]) {
      const tagName = m[2];
      const attrs = parseAttrString(m[3] || '');
      const node = doc.createElement(tagName);
      for (const k of Object.keys(attrs)) node.setAttribute(k, attrs[k]);
      if (attrs.class) node.className = attrs.class;
      stack[stack.length - 1].appendChild(node);
      const selfClosing = m[4] === '/' || VOID_TAGS.has(tagName.toLowerCase());
      if (!selfClosing) stack.push(node);
    } else if (m[5] !== undefined) {
      const text = m[5];
      if (text.trim()) {
        const parent = stack[stack.length - 1];
        parent._textContent = (parent._textContent || '') + text;
      }
    }
  }
  return rootHolder.children;
}

function elementMatchesSelector(node, selector) {
  const s = selector.trim();
  if (s.startsWith('#')) return node.getAttribute('id') === s.slice(1);
  const attr = /^([a-z0-9]*)\[([a-zA-Z0-9_:-]+)(?:="?([^"\]]*)"?)?\]$/.exec(s);
  if (attr || s.startsWith('[')) {
    if (!attr) return false;
    const [, tag, name, val] = attr;
    if (tag && String(node.tagName).toLowerCase() !== tag) return false;
    if (val === undefined) return node.hasAttribute(name);
    return node.getAttribute(name) === val;
  }
  if (s.startsWith('.')) return node.classList && node.classList.contains(s.slice(1));
  return typeof node.tagName === 'string' && node.tagName.toLowerCase() === s.toLowerCase();
}

let fakeDocument; // 前置宣告，FakeElement 的方法透過 closure 在「呼叫當下」才用到，晚宣告沒關係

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
  }
  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this._attrs, name) ? this._attrs[name] : null;
  }
  hasAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this._attrs, name);
  }
  insertBefore(node, ref) {
    const i = ref ? this.children.indexOf(ref) : -1;
    this.appendChild(node);
    if (i >= 0) { this.children.splice(this.children.indexOf(node), 1); this.children.splice(i, 0, node); }
    return node;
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
  // 同真實 DOM：節點已經掛在別處會先搬走（新外觀首頁把功能卡在左欄／右欄之間搬）
  insertBefore(child, ref) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    const i = ref ? this.children.indexOf(ref) : -1;
    if (i === -1) this.children.push(child); else this.children.splice(i, 0, child);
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
    if (!this._innerHTML) return;
    const nodes = parseHtmlToNodes(fakeDocument, this._innerHTML);
    for (const n of nodes) {
      n.parentNode = this;
      this.children.push(n);
    }
  }

  querySelector(selector) {
    return findDescendant(this, (n) => elementMatchesSelector(n, selector));
  }
  querySelectorAll(selector) {
    return findAllDescendants(this, (n) => elementMatchesSelector(n, selector));
  }
  get firstElementChild() { return this.children[0] || null; }
  get checked() { return this._checked === undefined ? this.hasAttribute('checked') : this._checked; }
  set checked(v) { this._checked = !!v; }

  focus() {}
  blur() {}
}

class FakeDocument extends withEvents(Object) {
  constructor() {
    super();
    this.documentElement = new FakeElement('html');
    this.body = new FakeElement('body');
    this.activeElement = this.body;
  }
  createElement(tag) {
    return new FakeElement(tag);
  }
  getElementById(id) {
    if (this.body.getAttribute('id') === id) return this.body;
    return findDescendant(this.body, (n) => n.getAttribute && n.getAttribute('id') === id);
  }
}

// location.hash 用 getter/setter 模擬真實瀏覽器的行為：設成「不同的值」才會觸發
// hashchange；設成「目前這個值」不會（這正是 shell.js 的 navigateTo() 修正①要依賴的
// 前提——見 platform/shell.js 檔頭「導覽只跑一次路由」那段說明，以及 T1-8 缺陷①的修法）。
// 真實瀏覽器的 hashchange 是非同步（下一個 task）才觸發，這裡簡化成同步觸發：shell.js
// 的 navigateTo() 本身不假設「同步或非同步」，只看「hash 到底有沒有變」，所以同步觸發
// 不影響它的正確性，卻讓測試不必引入假的巨集任務排程就能斷言呼叫次數。
class FakeWindow extends withEvents(Object) {
  constructor() {
    super();
    let hashValue = '';
    const self = this;
    this.location = {
      get hash() {
        return hashValue;
      },
      set hash(v) {
        const next = String(v === undefined || v === null ? '' : v);
        if (next === hashValue) return; // 同真實瀏覽器：設成同一個值不觸發 hashchange
        hashValue = next;
        self.dispatchEvent(makeEvent('hashchange', { bubbles: false }));
      }
    };
    this.devicePixelRatio = 1;
  }
}

// ============================================================
// 2. 樹狀查找小工具（給測試自己用；shell.js 內部有它自己的一份，不共用）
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

function dispatchClick(node) {
  node.dispatchEvent(makeEvent('click', { bubbles: true }));
}

// ============================================================
// 3. localStorage polyfill（同 test/perm.test.mjs 的做法）
// ============================================================

class MemoryStorage {
  constructor() {
    this._map = new Map();
  }
  getItem(key) {
    return this._map.has(key) ? this._map.get(key) : null;
  }
  setItem(key, value) {
    this._map.set(key, String(value));
  }
  removeItem(key) {
    this._map.delete(key);
  }
  clear() {
    this._map.clear();
  }
}

// ============================================================
// 4. 全域裝配
// ============================================================

let fakeWindow;

globalThis.localStorage = new MemoryStorage();
globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' });

const realNetworkCalls = [];
function armFetchGuard() {
  globalThis.fetch = async (url, opts) => {
    let action = '';
    try { action = JSON.parse(String(opts && opts.body || '{}')).action || ''; } catch (e) { /* 不是 JSON */ }
    realNetworkCalls.push(action ? String(url) + '#' + action : String(url));
    throw new Error('GUARD: 這次呼叫沒有被 mock，攔截下來避免真的打網路。url=' + url);
  };
}
armFetchGuard();

// ============================================================
// 5. 依賴 import（auth／registry／config 是單例；shell.js 每個情境各自動態 import）
// ============================================================

import { __setTransport, logout as authLogout, restore as authRestore } from '../platform/auth.js';
import { MODULES } from '../platform/registry.js';
import { BACKENDS } from '../platform/config.js';
import { mountSettings } from '../modules/me/views/settings.js';
import { __setHomeFast } from '../platform/api.js';
import { loading as uiLoading } from '../platform/ui.js';

// ============================================================
// 6. 測試小工具（沿用 test/ui.test.mjs 的 t()/at() 風格）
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

/** 等待微任務／setImmediate 佇列跑過幾輪，讓 async 函式鏈（例如 badge 的 await）有機會落地。 */
function flush(rounds = 8) {
  return new Promise((resolve) => {
    let n = rounds;
    (function step() {
      if (n-- <= 0) return resolve();
      setImmediate(step);
    })();
  });
}

const TOKEN_KEY = 'dzy.token';

/** 直接種一份「已登入」狀態：localStorage 放 token，auth transport 的 me 回這份身分。
 *  這樣 shell.js 自啟動時 auth.restore() 就會成功，不必真的跑一次 login.js 的表單流程。 */
function seedSession(user, perms) {
  localStorage.setItem(TOKEN_KEY, 'tok-' + user.id);
  __setTransport(async (req) => {
    if (req.action === 'me') return { ok: true, data: { user, perms } };
    return { ok: false, error: '(mock) 未預期的 action：' + req.action };
  });
}

// 有嵌入頁的情境，殼會開一個 500ms 的 setInterval（歷史輪詢）。測試換情境只是換一份假 window，舊實例的輪詢還活著，
// 會往新情境的假歷史裡塞紀錄（手機返回那幾案偶發失敗的原因；真瀏覽器只有一個實例）。換情境時一併清掉。
const realSetInterval = globalThis.setInterval;
const caseIntervals = new Set();
globalThis.setInterval = (...args) => {
  const handle = realSetInterval(...args);
  caseIntervals.add(handle);
  return handle;
};

/**
 * 每個測試情境開始前呼叫：清乾淨 MODULES／localStorage／auth 狀態，並且換一份全新的
 * fakeDocument／fakeWindow——shell.js 每個情境都用帶查詢字串的動態 import 拿一份全新
 * 模組實例，它會在自己的 window 上再掛一次 hashchange 監聽器；如果每個情境共用同一個
 * window，舊情境（例如「未登入」那個從沒建過殼 DOM 的實例）的監聽器會一直留著，
 * 之後任何情境 dispatch hashchange 都會連帶觸發它、用它那份永遠是 null 的
 * navMobileEl 炸掉。換一份全新的 window／document 就讓舊監聽器綁在一個沒人再送事件
 * 進去的物件上，自然不會再被觸發。
 */
async function resetGlobalState() {
  for (const handle of caseIntervals) clearInterval(handle);
  caseIntervals.clear();
  MODULES.length = 0;
  localStorage.clear();
  // 2026-10-12：auth.logout() 會先呼叫後端 logout 再清本機（回 Promise），要等它清完才能種下一段的 session，
  // 不然延後的清除會把新 session 蓋掉；用只回 ok 的假 transport，不落到真 fetch
  __setTransport(async () => ({ ok: true, data: {} }));
  await authLogout();
  __setTransport(null);
  armFetchGuard();

  fakeDocument = new FakeDocument();
  fakeWindow = new FakeWindow();
  globalThis.document = fakeDocument;
  globalThis.window = fakeWindow;

  const appDiv = fakeDocument.createElement('div');
  appDiv.setAttribute('id', 'app');
  fakeDocument.body.appendChild(appDiv);
}

function getAppEl() {
  return fakeDocument.getElementById('app');
}

let caseCounter = 0;
/** 帶查詢字串動態 import shell.js，繞過模組快取，每個情境拿到全新的自啟動實例。 */
async function freshShellImport() {
  caseCounter += 1;
  return import(`../platform/shell.js?case=${caseCounter}`);
}

function makeManifest({ id, ns, name, desc, requires, views, body, dynamicTabs }) {
  return {
    ...(dynamicTabs ? { dynamicTabs: true } : {}),
    id,
    ns,
    backend: ns,
    name: name || '示範模組',
    desc: desc || '示範描述',
    icon: id,
    requires,
    views,
    entry: () => Promise.resolve({ default: body })
  };
}

function findToastStack() {
  return findDescendant(fakeDocument.body, (n) => n.className === 'toast-stack');
}

function assertLatestToast(expectedText, expectedType) {
  const stack = findToastStack();
  assert.ok(stack, '應該已經有 toast-stack 容器');
  const last = stack.children[stack.children.length - 1];
  assert.ok(last, '應該至少有一則 toast');
  assert.equal(last.className, `toast toast-${expectedType}`, `toast 的 class 應該是 toast toast-${expectedType}`);
  assert.equal(last.innerHTML, expectedText, `toast 內容應該是「${expectedText}」`);
}

// ============================================================
// 測試 1：未登入時把 hash 改成 #/anything/x 仍停在登入畫面（任務指示第 8 點）
// ============================================================

await at('未登入時：boot 顯示登入頁；手動改 hash 仍停在登入畫面', async () => {
  resetGlobalState(); // 沒有呼叫 seedSession() → localStorage 沒有 token，restore() 會失敗

  await freshShellImport();
  await flush();

  const appEl = getAppEl();
  assert.ok(appEl.querySelector('#login-username'), '開機後應該顯示登入表單（帳號欄位存在）');
  assert.equal(appEl.querySelector('[data-role="nav-mobile"]'), null, '未登入時不該出現殼的導覽列');

  // 模擬「手動改網址列的 hash」：真實瀏覽器會在 hash 真的變動時自動觸發 hashchange，
  // FakeWindow.location 的 setter（見上方定義）已經模擬了這個行為，不必再手動 dispatch。
  fakeWindow.location.hash = '#/anything/x';
  await flush();

  assert.ok(appEl.querySelector('#login-username'), '手動改 hash 之後仍然是登入表單');
  assert.equal(appEl.querySelector('[data-role="nav-mobile"]'), null, '手動改 hash 之後仍然沒有殼的導覽列（沒有離開登入畫面）');
});

// ============================================================
// 測試 2：沒有權限的模組不出現在首頁；沒有權限的分頁不出現在導覽
// ============================================================

await at('沒有權限的模組不出現在首頁；沒有權限的分頁不出現在導覽', async () => {
  await resetGlobalState();

  const manifestA = makeManifest({
    id: 'demo-a',
    ns: 'demoa',
    name: '示範Ａ',
    desc: 'Ａ模組說明',
    requires: ['demoa.read'],
    views: [
      { id: 'overview', name: '總覽', requires: [] },
      { id: 'edit', name: '編輯', requires: ['demoa.write'] }
    ],
    body: { mount: async () => undefined }
  });
  const manifestB = makeManifest({
    id: 'demo-b',
    ns: 'demob',
    name: '示範Ｂ',
    desc: 'Ｂ模組說明',
    requires: ['demob.read'],
    views: [{ id: 'overview', name: '總覽', requires: [] }],
    body: { mount: async () => undefined }
  });
  MODULES.push({ load: () => Promise.resolve({ default: manifestA }) }, { load: () => Promise.resolve({ default: manifestB }) });

  // 只有 demoa.read，沒有 demob.read，也沒有 demoa.write
  seedSession({ id: 'u100', name: '測試員', role: 'storelead', node: '' }, ['demoa.read']);

  await freshShellImport();
  await flush();

  const appEl = getAppEl();
  const cards = findAllDescendants(appEl, (n) => n.getAttribute && n.getAttribute('data-role') === 'module-card');
  assert.equal(cards.length, 1, '首頁應該只有一張卡片（沒有權限的 demo-b 不出現）');
  assert.equal(cards[0].getAttribute('data-module'), 'demo-a', '唯一那張卡片應該是有權限的 demo-a');

  const cardTitle = findDescendant(cards[0], (n) => n.className === 'card-title');
  assert.equal(cardTitle && cardTitle.textContent, '示範Ａ', '卡片標題應該顯示 manifest.name');

  // 點卡片，應該進 demo-a 第一個「使用者有權限」的分頁（overview，因為沒有 demoa.write 所以不是 edit）
  dispatchClick(cards[0]);
  await flush();

  assert.equal(fakeWindow.location.hash, '#/demo-a/overview', '點卡片應該導到第一個有權限的分頁');

  const viewNav = appEl.querySelector('[data-role="view-nav"]');
  const viewButtons = findAllDescendants(viewNav, (n) => n.getAttribute && n.getAttribute('data-view'));
  assert.equal(viewButtons.length, 1, '第二層導覽只該出現 1 個分頁按鈕（edit 沒有權限，不該出現）');
  assert.equal(viewButtons[0].getAttribute('data-view'), 'overview', '唯一出現的分頁是使用者有權限的 overview');
});

// ============================================================
// 測試 3：badge 拋錯時該卡片無數字、其他卡片正常、首頁沒壞
// ============================================================

await at('2026-10-12 登出後整頁重載（location.replace），模組記憶體歸零；query 保留、hash 去掉', async () => {
  seedSession({ id: 'u100', name: '測試員', role: 'storelead', node: '' }, ['demoa.read']);
  let replaced = null;
  fakeWindow.location.pathname = '/dzy/';
  fakeWindow.location.search = '?dryrun=1';
  fakeWindow.location.replace = (u) => { replaced = u; };
  await freshShellImport();
  await flush();
  const appEl = getAppEl();
  const logoutBtn = findDescendant(appEl, (n) => n.getAttribute && n.getAttribute('data-nav') === '__logout__');
  assert.ok(logoutBtn, '要有登出鈕');
  dispatchClick(logoutBtn);
  await flush();
  assert.equal(replaced, '/dzy/?dryrun=1');
});

await at('badge 拋錯時該卡片無數字、其他卡片正常、首頁沒壞', async () => {
  await resetGlobalState();

  const manifestErr = makeManifest({
    id: 'demo-err',
    ns: 'demoerr',
    requires: ['demoerr.read'],
    views: [{ id: 'overview', name: '總覽', requires: [] }],
    body: {
      mount: async () => undefined,
      badge: () => {
        throw new Error('boom');
      }
    }
  });
  const manifestOk = makeManifest({
    id: 'demo-ok',
    ns: 'demook',
    requires: ['demook.read'],
    views: [{ id: 'overview', name: '總覽', requires: [] }],
    body: {
      mount: async () => undefined,
      badge: async () => 7
    }
  });
  MODULES.push({ load: () => Promise.resolve({ default: manifestErr }) }, { load: () => Promise.resolve({ default: manifestOk }) });
  seedSession({ id: 'u101', name: '測試員', role: 'manager', node: '' }, ['demoerr.read', 'demook.read']);

  await freshShellImport();
  await flush();

  const appEl = getAppEl();
  const cards = findAllDescendants(appEl, (n) => n.getAttribute && n.getAttribute('data-role') === 'module-card');
  assert.equal(cards.length, 2, '首頁沒壞：兩張卡片都還在');

  const errBadge = findDescendant(appEl, (n) => n.getAttribute && n.getAttribute('data-role') === 'badge' && n.getAttribute('data-module') === 'demo-err');
  const okBadge = findDescendant(appEl, (n) => n.getAttribute && n.getAttribute('data-role') === 'badge' && n.getAttribute('data-module') === 'demo-ok');

  assert.equal(errBadge.textContent, '', 'badge 拋錯的卡片不顯示任何數字');
  assert.equal(okBadge.textContent, '7', '另一張卡片的 badge 正常顯示數字');
});

// ============================================================
// 測試 4：badge 逾時（模擬 6 秒不回）→ 5 秒後放棄，首頁正常
// ============================================================

await at('badge 逾時（模擬 6 秒不回）→ 5 秒後放棄，首頁正常', async () => {
  await resetGlobalState();

  const manifestTimeout = makeManifest({
    id: 'demo-timeout',
    ns: 'demotimeout',
    requires: ['demotimeout.read'],
    views: [{ id: 'overview', name: '總覽', requires: [] }],
    body: {
      mount: async () => undefined,
      badge: () => new Promise(() => {}) // 永遠不 resolve，模擬 6 秒都不回應
    }
  });
  MODULES.push({ load: () => Promise.resolve({ default: manifestTimeout }) });
  seedSession({ id: 'u102', name: '測試員', role: 'manager', node: '' }, ['demotimeout.read']);

  const capturedTimers = [];
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  globalThis.setTimeout = (fn, ms) => {
    const id = { fn, ms };
    capturedTimers.push(id);
    return id;
  };
  globalThis.clearTimeout = () => {};

  try {
    await freshShellImport();
    await flush();

    const timer = capturedTimers.find((c) => c.ms === 5000);
    assert.ok(timer, 'badge 逾時應該註冊一個 5 秒的計時器');
    timer.fn(); // 手動觸發逾時，不真的等 5 秒
    await flush();
  } finally {
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
  }

  const appEl = getAppEl();
  const cards = findAllDescendants(appEl, (n) => n.getAttribute && n.getAttribute('data-role') === 'module-card');
  assert.equal(cards.length, 1, '首頁正常：卡片還在，沒有因為逾時而壞掉');

  const badgeEl = findDescendant(appEl, (n) => n.getAttribute && n.getAttribute('data-role') === 'badge' && n.getAttribute('data-module') === 'demo-timeout');
  assert.equal(badgeEl.textContent, '', '逾時放棄後不顯示數字');
});

// ============================================================
// 測試 5：非法路由（模組不存在／分頁不存在／權限不足）→ 導回 home 並出現 toast
// ============================================================

await at('非法路由：模組不存在／分頁不存在／權限不足 → 導回 #/home 並 toast(沒有權限,warn)', async () => {
  await resetGlobalState();

  const manifestX = makeManifest({
    id: 'demo-x',
    ns: 'demox',
    requires: ['demox.read'],
    views: [
      { id: 'pub', name: '公開', requires: [] },
      { id: 'priv', name: '私有', requires: ['demox.write'] }
    ],
    body: { mount: async () => undefined }
  });
  MODULES.push({ load: () => Promise.resolve({ default: manifestX }) });
  seedSession({ id: 'u103', name: '測試員', role: 'storelead', node: '' }, ['demox.read']); // 沒有 demox.write

  await freshShellImport();
  await flush();

  // 案例一：模組不存在（直接改 hash 模擬手動改網址列；FakeWindow.location 的 setter
  // 在 hash 真的變動時會自動觸發 hashchange，不必再手動 dispatch）
  fakeWindow.location.hash = '#/no-such-module/overview';
  await flush();
  assert.equal(fakeWindow.location.hash, '#/home', '模組不存在應導回 #/home');
  assertLatestToast('沒有權限', 'warn');

  // 案例二：分頁不存在
  fakeWindow.location.hash = '#/demo-x/no-such-view';
  await flush();
  assert.equal(fakeWindow.location.hash, '#/home', '分頁不存在應導回 #/home');
  assertLatestToast('沒有權限', 'warn');

  // 案例三：權限不足（有 demo-x 模組權限，但沒有 priv 分頁需要的 demox.write）
  fakeWindow.location.hash = '#/demo-x/priv';
  await flush();
  assert.equal(fakeWindow.location.hash, '#/home', '權限不足應導回 #/home');
  assertLatestToast('沒有權限', 'warn');
});

// 登入導回（manifest.openReturn，2026-12-24）：沒有模組選單的人帶 ?return= 進來 → 只跑 returnOnly，不掛模組；沒宣告的模組照舊擋
await at('openReturn：沒有權限的人帶 return → 只跑 returnOnly、不 mount；回 false 或字串 → 導回首頁；沒帶 return、沒宣告的模組照舊「沒有權限」', async () => {
  await resetGlobalState();
  const seen = [];
  let answer = true, mounts = 0;
  const mk = (id, open) => ({ ...makeManifest({ id, ns: id.replace('-', ''), requires: [id.replace('-', '') + '.read'], views: [{ id: 'main', name: '主頁', requires: [id.replace('-', '') + '.read'] }],
    body: { mount: async () => { mounts++; }, returnOnly: async (ctx) => { seen.push([id, ctx.params.return]); if (answer instanceof Error) throw answer; return answer; } } }), ...(open ? { openReturn: true } : {}) });
  const mA = mk('demo-a', true), mB = mk('demo-b', false);
  MODULES.push({ load: () => Promise.resolve({ default: mA }) }, { load: () => Promise.resolve({ default: mB }) });
  seedSession({ id: 'u104', name: '測試員', role: 'storelead', node: '' }, []);
  await freshShellImport();
  await flush();
  const goTo = async (h) => { fakeWindow.location.hash = h; await flush(20); };
  await goTo('#/demo-a?return=abc');
  assert.deepEqual(seen, [['demo-a', 'abc']]);
  assert.equal(fakeWindow.location.hash, '#/demo-a?return=abc', '導回由模組做，殼不動網址');
  answer = false; await goTo('#/demo-a?return=x2');
  assert.equal(fakeWindow.location.hash, '#/home'); assertLatestToast('沒有權限', 'warn');
  answer = '取不到'; await goTo('#/demo-a?return=x3');
  assert.equal(fakeWindow.location.hash, '#/home'); assertLatestToast('取不到', 'warn');
  answer = new Error('boom'); await goTo('#/demo-a?return=x4');
  assert.equal(fakeWindow.location.hash, '#/home'); assertLatestToast('暫時沒辦法帶你回去，請回原本的頁面再登入一次', 'warn');
  const n = seen.length;
  await goTo('#/demo-a'); assert.equal(fakeWindow.location.hash, '#/home');
  await goTo('#/demo-b?return=abc'); assert.equal(fakeWindow.location.hash, '#/home'); assertLatestToast('沒有權限', 'warn');
  assert.equal(seen.length, n, '沒帶 return、沒宣告 openReturn 都不跑'); assert.equal(mounts, 0, '從頭到尾沒有掛模組');
});

// ============================================================
// 測試 6：切換模組時前一個模組的 unmount 有被呼叫；mount 回傳的函式也視同 unmount
// ============================================================

await at('切換模組時前一個模組的 unmount 有被呼叫；mount 回傳的函式也視同 unmount 呼叫', async () => {
  await resetGlobalState();

  const callLog = { aUnmountCalls: 0, aReturnedUnmountCalls: 0, bMountCalls: 0 };

  const manifestA = makeManifest({
    id: 'demo-a',
    ns: 'demoa',
    requires: ['demoa.read'],
    views: [{ id: 'overview', name: '總覽', requires: [] }],
    body: {
      mount: async () => {
        return () => {
          callLog.aReturnedUnmountCalls += 1;
        };
      },
      unmount: () => {
        callLog.aUnmountCalls += 1;
      }
    }
  });
  const manifestB = makeManifest({
    id: 'demo-b',
    ns: 'demob',
    requires: ['demob.read'],
    views: [{ id: 'overview', name: '總覽', requires: [] }],
    body: {
      mount: async () => {
        callLog.bMountCalls += 1;
      }
    }
  });
  MODULES.push({ load: () => Promise.resolve({ default: manifestA }) }, { load: () => Promise.resolve({ default: manifestB }) });
  seedSession({ id: 'u104', name: '測試員', role: 'manager', node: '' }, ['demoa.read', 'demob.read']);

  await freshShellImport();
  await flush();

  const appEl = getAppEl();

  // 進 demo-a
  const cardA = findDescendant(appEl, (n) => n.getAttribute && n.getAttribute('data-module') === 'demo-a' && n.getAttribute('data-role') === 'module-card');
  dispatchClick(cardA);
  await flush();
  assert.equal(callLog.aUnmountCalls, 0, 'A 剛掛載，unmount 不該被呼叫');
  assert.equal(callLog.aReturnedUnmountCalls, 0, 'A 剛掛載，mount 回傳的函式也不該被呼叫');

  // 切到 demo-b（用第一層導覽點擊）
  const navBtnB = findDescendant(appEl, (n) => n.getAttribute && n.getAttribute('data-nav') === 'demo-b');
  assert.ok(navBtnB, '第一層導覽應該有 demo-b 的按鈕');
  dispatchClick(navBtnB);
  await flush();

  assert.equal(callLog.aUnmountCalls, 1, '切走 A 時，A 本體的 unmount() 應該被呼叫一次');
  assert.equal(callLog.aReturnedUnmountCalls, 1, 'A 的 mount() 回傳的函式也應該被當成 unmount 呼叫一次');
  assert.equal(callLog.bMountCalls, 1, 'B 的 mount() 被呼叫了一次');
  assert.equal(fakeWindow.location.hash, '#/demo-b/overview', '路由確實切到 demo-b');
});

// ============================================================
// 測試 7：ctx.api.call('假模組id', ...) 會轉成用該 manifest 的 backend 呼叫
// ============================================================

await at("ctx.api.call('假模組id', ...) 會轉成用該 manifest 的 backend 呼叫", async () => {
  await resetGlobalState();

  let capturedCall = null;

  const manifestCaller = makeManifest({
    id: 'demo-caller',
    ns: 'audit', // 刻意借用 config.js 真的有設定 URL 的 backend 名稱，方便驗證打對網址
    requires: ['audit.read'],
    views: [{ id: 'overview', name: '總覽', requires: [] }],
    body: {
      mount: async (mountEl, ctx) => {
        // 呼叫「別的模組」demo-target 的後端，驗證殼是拿 moduleId 去查 manifest，不是用自己的 backend
        ctx.api.call('demo-target', 'ping', { x: 1 });
      }
    }
  });
  const manifestTarget = makeManifest({
    id: 'demo-target',
    ns: 'dorm',
    requires: ['dorm.read'],
    views: [{ id: 'overview', name: '總覽', requires: [] }],
    body: { mount: async () => undefined }
  });
  MODULES.push({ load: () => Promise.resolve({ default: manifestCaller }) }, { load: () => Promise.resolve({ default: manifestTarget }) });
  seedSession({ id: 'u105', name: '測試員', role: 'manager', node: '' }, ['audit.read', 'dorm.read']);

  await freshShellImport();
  await flush();

  globalThis.fetch = async (url, opts) => {
    capturedCall = { url: String(url), body: JSON.parse((opts && opts.body) || '{}') };
    return { json: async () => ({ ok: true }) };
  };

  const appEl = getAppEl();
  const cardCaller = findDescendant(
    appEl,
    (n) => n.getAttribute && n.getAttribute('data-module') === 'demo-caller' && n.getAttribute('data-role') === 'module-card'
  );
  dispatchClick(cardCaller);
  await flush();

  armFetchGuard();

  assert.ok(capturedCall, 'ctx.api.call 應該真的送出了一次請求');
  // 2026-10-12：dorm／audit 都走 Mac mini 代轉（同一個網址），靠 body.ns 分辨後端
  assert.equal(capturedCall.url, BACKENDS.platform.replace(/\/api$/, '/proxy'), 'dorm 走代轉網址');
  assert.equal(capturedCall.body.ns, 'dorm', 'ctx.api.call("demo-target",...) 應該查到 demo-target 的 manifest.backend=dorm（不是呼叫端自己的 backend audit）');
  assert.equal(capturedCall.body.action, 'ping', '送出的 action 正確帶到');
});

// ============================================================
// 測試 7b：ctx.api.call('backend名', ...) 也要通（2026-08-17 修的缺陷）
//
// spec §6.4 規定 audit-stock／audit-ops 共用 modules/audit-shared/api.js，那支共用層
// 不隸屬任何單一模組、傳的是 backend 名 'audit'。修法前殼只按 moduleId 查 manifest，
// 兩個稽核模組的每一次後端呼叫（含首頁 badge）都拿到「殼找不到這個模組」——
// dorm 因為 id 恰好等於 backend 才沒中。這條釘住 fallback：按 id 查不到就按 backend 查。
// ============================================================

await at("ctx.api.call('backend名', ...)（共用資料層的呼叫方式）也解析得到後端", async () => {
  await resetGlobalState();

  let capturedCall = null;

  const manifestNsCaller = makeManifest({
    id: 'demo-ns-caller',
    ns: 'audit', // backend===ns（spec §4.1），模組 id 與 backend 名不同——正是稽核兩模組的形狀
    requires: ['audit.read'],
    views: [{ id: 'overview', name: '總覽', requires: [] }],
    body: {
      mount: async (mountEl, ctx) => {
        // 模仿 modules/audit-shared/api.js：用 backend 名呼叫，不是用自己的 moduleId
        ctx.api.call('audit', 'getAll', {});
      }
    }
  });
  MODULES.push({ load: () => Promise.resolve({ default: manifestNsCaller }) });
  seedSession({ id: 'u106', name: '測試員', role: 'accountant', node: '' }, ['audit.read']);

  await freshShellImport();
  await flush();

  globalThis.fetch = async (url, opts) => {
    capturedCall = { url: String(url), body: JSON.parse((opts && opts.body) || '{}') };
    return { json: async () => ({ ok: true }) };
  };

  const appEl = getAppEl();
  const cardNs = findDescendant(
    appEl,
    (n) => n.getAttribute && n.getAttribute('data-module') === 'demo-ns-caller' && n.getAttribute('data-role') === 'module-card'
  );
  dispatchClick(cardNs);
  await flush();

  armFetchGuard();

  assert.ok(capturedCall, "ctx.api.call('audit',...) 應該真的送出了一次請求（修法前這裡拿到「殼找不到這個模組」）");
  assert.equal(capturedCall.url, BACKENDS.platform.replace(/\/api$/, '/proxy'), "backend 名 'audit' 應該 fallback 解析到 audit 後端（走代轉網址）");
  assert.equal(capturedCall.body.ns, 'audit', 'body.ns＝audit');
  assert.equal(capturedCall.body.action, 'getAll', '送出的 action 正確帶到');
});

// ============================================================
// 測試 7c（2026-10-12 代轉）：代轉回 401 → 走登入過期：清本機 token、整頁重載回登入頁，
// 而且**不打後端 logout**（token 已失效；也不能因此把這個人其他裝置一起登出）
// ============================================================

await at('代轉回 401 → 登入過期：清本機、重載回登入頁、不呼叫後端 logout', async () => {
  await resetGlobalState();
  const manifest = makeManifest({
    id: 'demo-expire',
    ns: 'audit',
    requires: ['audit.read'],
    views: [{ id: 'overview', name: '總覽', requires: [] }],
    body: { mount: async (mountEl, ctx) => { await ctx.api.call('audit', 'getAll', {}); } }
  });
  MODULES.push({ load: () => Promise.resolve({ default: manifest }) });
  localStorage.setItem(TOKEN_KEY, 'tok-u107');
  const platformCalls = [];
  __setTransport(async (req) => {
    platformCalls.push(req.action);
    if (req.action === 'me') return { ok: true, data: { user: { id: 'u107', name: '測試員', role: 'accountant', node: '' }, perms: ['audit.read'] } };
    return { ok: true, data: {} };
  });
  let replaced = null;
  fakeWindow.location.pathname = '/dzy/';
  fakeWindow.location.search = '';
  fakeWindow.location.replace = (u) => { replaced = u; };

  await freshShellImport();
  await flush();
  const proxyCalls = [];
  globalThis.fetch = async (url, opts) => {
    proxyCalls.push(String(url));
    return { status: 401, json: async () => ({ ok: false, error: '登入已失效，請重新登入', code: 'BAD_TOKEN' }) };
  };
  const appEl = getAppEl();
  const card = findDescendant(appEl, (n) => n.getAttribute && n.getAttribute('data-module') === 'demo-expire' && n.getAttribute('data-role') === 'module-card');
  dispatchClick(card);
  await flush();
  await flush();
  armFetchGuard();

  assert.equal(proxyCalls.length, 1, '模組真的打了一次代轉');
  assert.equal(localStorage.getItem(TOKEN_KEY), null, '401 後本機 token 被清掉');
  assert.equal(replaced, '/dzy/', '401 後整頁重載回登入頁');
  assert.ok(platformCalls.indexOf('logout') === -1, '登入過期不呼叫後端 logout（不把其他裝置一起登出）');
});

// 工程表單草稿（sessionStorage）：按登出就清；登入過期留給本人，換人進來才清
await at('工程表單草稿：按登出清掉；過期後本人重登保留、換人登入清掉', async () => {
  const ss = new MemoryStorage();
  Object.defineProperty(ss, 'length', { get() { return this._map.size; } });
  ss.key = (i) => Array.from(ss._map.keys())[i];
  fakeWindow.sessionStorage = ss;
  const enter = async (id) => {
    await resetGlobalState();
    fakeWindow.sessionStorage = ss;
    fakeWindow.location.replace = () => {};
    seedSession({ id, name: '測試員', role: 'storelead', node: '' }, []);
    await freshShellImport();
    await flush();
  };
  const seed = () => { ss.setItem('eng.draft:k', '{}'); ss.setItem('eng.meta:k', '{}'); ss.setItem('other', '1'); };
  const left = () => Array.from(ss._map.keys()).filter((k) => /^eng\.(draft|meta):/.test(k)).length;

  await enter('u201');
  seed();
  dispatchClick(findDescendant(getAppEl(), (n) => n.getAttribute && n.getAttribute('data-nav') === '__logout__'));
  await flush();
  assert.equal(left(), 0, '按登出後清掉');
  assert.equal(ss.getItem('other'), '1', '其他鍵不動');

  seed();   // 之後不經登出（過期、token 被清），直接再進來
  await enter('u201');
  assert.equal(left(), 2, '同一人重登保留');
  await enter('u202');
  assert.equal(left(), 0, '換人登入清掉');
});

// ============================================================
// 測試 8：缺陷①——一次導覽只會讓模組 mount 一次
//
// 修法前：navigateTo() 先 window.location.hash = hash 再立刻呼叫 route()，但檔案最後也
// 註冊了 hashchange 監聽器會再呼叫一次 route()。hash 真的改變時，兩邊都會跑，模組被
// mount 兩次。FakeWindow.location 的 setter（見上方定義）在 hash 真的變動時會自動觸發
// hashchange，如同真實瀏覽器，所以這裡不必手動 dispatch 就能驗證這件事。
// ============================================================

await at('缺陷①：一次導覽（點卡片進模組）只會讓模組 mount 一次', async () => {
  await resetGlobalState();

  let mountCalls = 0;
  const manifestOnce = makeManifest({
    id: 'demo-once',
    ns: 'demoonce',
    requires: ['demoonce.read'],
    views: [{ id: 'overview', name: '總覽', requires: [] }],
    body: {
      mount: async () => {
        mountCalls += 1;
      }
    }
  });
  MODULES.push({ load: () => Promise.resolve({ default: manifestOnce }) });
  seedSession({ id: 'u200', name: '測試員', role: 'manager', node: '' }, ['demoonce.read']);

  await freshShellImport();
  await flush();

  const appEl = getAppEl();
  const card = findDescendant(
    appEl,
    (n) => n.getAttribute && n.getAttribute('data-module') === 'demo-once' && n.getAttribute('data-role') === 'module-card'
  );
  dispatchClick(card); // 這一次點擊＝一次導覽：hash 從 '' 變成 '#/demo-once/overview'
  await flush();

  assert.equal(fakeWindow.location.hash, '#/demo-once/overview', '確實導到目標路由');
  assert.equal(
    mountCalls,
    1,
    '一次導覽只應該讓模組 mount 一次（不是被 hashchange 監聽器與 navigateTo 內部各觸發一次、掛載兩次）'
  );
});

// ============================================================
// 測試 9：缺陷①——hash 沒有變化時（點目前已經在的那一頁）仍然會正確重跑一次路由
// ============================================================

await at('缺陷①：hash 沒有變化（點目前已經在的那一頁）仍然會正確重跑一次路由', async () => {
  await resetGlobalState();

  let mountCalls = 0;
  const onRouteLog = [];
  const manifestSame = makeManifest({
    id: 'demo-same',
    ns: 'demosame',
    requires: ['demosame.read'],
    views: [{ id: 'overview', name: '總覽', requires: [] }],
    body: {
      mount: async () => {
        mountCalls += 1;
      },
      onRoute: (ctx) => {
        onRouteLog.push(ctx.viewId);
      }
    }
  });
  MODULES.push({ load: () => Promise.resolve({ default: manifestSame }) });
  seedSession({ id: 'u201', name: '測試員', role: 'manager', node: '' }, ['demosame.read']);

  await freshShellImport();
  await flush();

  const appEl = getAppEl();
  const card = findDescendant(
    appEl,
    (n) => n.getAttribute && n.getAttribute('data-module') === 'demo-same' && n.getAttribute('data-role') === 'module-card'
  );
  dispatchClick(card);
  await flush();

  assert.equal(mountCalls, 1, '第一次進模組，mount 一次');
  assert.equal(onRouteLog.length, 0, '第一次掛載本身不該額外觸發 onRoute()（spec §4.6）');

  // 點目前已經在的那個分頁按鈕：hash 會被設成跟目前一模一樣的值，瀏覽器不會觸發
  // hashchange，必須由 navigateTo() 自己補呼叫一次 route()，否則畫面卡死、不會重跑路由。
  const viewNav = appEl.querySelector('[data-role="view-nav"]');
  const overviewBtn = findDescendant(viewNav, (n) => n.getAttribute && n.getAttribute('data-view') === 'overview');
  assert.ok(overviewBtn, '應該有 overview 分頁按鈕');
  dispatchClick(overviewBtn);
  await flush();

  assert.equal(fakeWindow.location.hash, '#/demo-same/overview', 'hash 沒有改變');
  assert.equal(mountCalls, 1, '同一個分頁再點一次，不該重新 mount（模組已經掛著）');
  assert.equal(onRouteLog.length, 1, '路由確實有重跑一次：模組的 onRoute() 應該被呼叫了一次');
  assert.equal(onRouteLog[0], 'overview', 'onRoute() 拿到的 viewId 正確');
});

// ============================================================
// 測試 10：缺陷②——同模組從 A 分頁切到 B 分頁 → 模組手上那個 ctx 的 viewId 變成 B、
// params 同步更新（原地更新同一個物件，不是換一個新物件——模組可能已經把 ctx 存起來）
// ============================================================

await at('缺陷②：同模組換分頁 → 模組手上那個 ctx 物件的 viewId／params 原地更新', async () => {
  await resetGlobalState();

  let capturedCtx = null;
  const manifestTabs = makeManifest({
    id: 'demo-tabs',
    ns: 'demotabs',
    requires: ['demotabs.read'],
    views: [
      { id: 'tab-a', name: 'Ａ分頁', requires: [] },
      { id: 'tab-b', name: 'Ｂ分頁', requires: [] }
    ],
    body: {
      mount: async (mountEl, ctx) => {
        capturedCtx = ctx; // 模組把 ctx 存起來，之後不該再拿到一個新的
      }
    }
  });
  MODULES.push({ load: () => Promise.resolve({ default: manifestTabs }) });
  seedSession({ id: 'u202', name: '測試員', role: 'manager', node: '' }, ['demotabs.read']);

  await freshShellImport();
  await flush();

  const appEl = getAppEl();
  const card = findDescendant(
    appEl,
    (n) => n.getAttribute && n.getAttribute('data-module') === 'demo-tabs' && n.getAttribute('data-role') === 'module-card'
  );
  dispatchClick(card);
  await flush();

  assert.ok(capturedCtx, '模組應該已經拿到 ctx');
  assert.equal(capturedCtx.viewId, 'tab-a', 'mount 當下 ctx.viewId 是掛載的那一頁');
  assert.deepEqual(capturedCtx.params, {}, '掛載當下沒有 query，params 是空物件');
  const ctxRefBeforeSwitch = capturedCtx;

  // 換分頁＋帶 query（模擬使用者手動改網址列，或模組呼叫 ctx.nav 之後瀏覽器觸發 hashchange）
  fakeWindow.location.hash = '#/demo-tabs/tab-b?month=8';
  await flush();

  assert.equal(capturedCtx, ctxRefBeforeSwitch, '模組手上那個 ctx 應該還是同一個物件（沒有被換掉）');
  assert.equal(capturedCtx.viewId, 'tab-b', '同一個物件的 viewId 應該被原地更新成 B');
  assert.deepEqual(capturedCtx.params, { month: '8' }, '同一個物件的 params 應該同步更新');
});

// ============================================================
// 測試 11：缺陷②——模組有實作 onRoute → 切分頁時被呼叫且拿到新的 viewId
// ============================================================

await at('缺陷②：模組有實作 onRoute(ctx) → 換分頁時被呼叫一次，拿到新的 viewId', async () => {
  await resetGlobalState();

  const onRouteCalls = [];
  const manifestTabs = makeManifest({
    id: 'demo-onroute',
    ns: 'demoonroute',
    requires: ['demoonroute.read'],
    views: [
      { id: 'tab-a', name: 'Ａ分頁', requires: [] },
      { id: 'tab-b', name: 'Ｂ分頁', requires: [] }
    ],
    body: {
      mount: async () => undefined,
      onRoute: (ctx) => {
        onRouteCalls.push({ viewId: ctx.viewId, params: { ...ctx.params } });
      }
    }
  });
  MODULES.push({ load: () => Promise.resolve({ default: manifestTabs }) });
  seedSession({ id: 'u203', name: '測試員', role: 'manager', node: '' }, ['demoonroute.read']);

  await freshShellImport();
  await flush();

  const appEl = getAppEl();
  const card = findDescendant(
    appEl,
    (n) => n.getAttribute && n.getAttribute('data-module') === 'demo-onroute' && n.getAttribute('data-role') === 'module-card'
  );
  dispatchClick(card);
  await flush();

  assert.equal(onRouteCalls.length, 0, '第一次掛載不該觸發 onRoute()');

  fakeWindow.location.hash = '#/demo-onroute/tab-b?x=1';
  await flush();

  assert.equal(onRouteCalls.length, 1, '換分頁應該讓 onRoute() 被呼叫一次');
  assert.equal(onRouteCalls[0].viewId, 'tab-b', 'onRoute() 拿到的 ctx.viewId 是新的分頁');
  assert.deepEqual(onRouteCalls[0].params, { x: '1' }, 'onRoute() 拿到的 ctx.params 是新的 query');
});

// ============================================================
// ctx.refreshBadges（2026-12-31）：模組做完會改變待辦數字的動作後呼叫 → 殼重讀數字；較舊的一輪晚到不可以蓋掉新的
// ============================================================

await at('ctx.refreshBadges：模組頁上呼叫 → 側邊欄數字重算；前一輪晚到不蓋掉新的', async () => {
  await resetGlobalState();

  let capturedCtx = null;
  let answer = () => 3;
  let badgeCalls = 0;
  const manifest = makeManifest({
    id: 'demo-rb',
    ns: 'demorb',
    requires: ['demorb.read'],
    views: [{ id: 'main', name: '主頁', requires: [] }],
    body: {
      mount: async (mountEl, ctx) => { capturedCtx = ctx; },
      badge: async () => { badgeCalls++; return answer(); }
    }
  });
  MODULES.push({ load: () => Promise.resolve({ default: manifest }) });
  seedSession({ id: 'u204', name: '測試員', role: 'manager', node: '' }, ['demorb.read']);

  await freshShellImport();
  await flush();

  const appEl = getAppEl();
  const navNum = () => {
    const item = findDescendant(appEl, (n) => n.getAttribute && n.getAttribute('data-nav') === 'demo-rb');
    const b = item && findDescendant(item, (n) => n.className === 'badge');
    return b ? b.textContent : '';
  };
  dispatchClick(findDescendant(appEl, (n) => n.getAttribute && n.getAttribute('data-module') === 'demo-rb' && n.getAttribute('data-role') === 'module-card'));
  await flush();
  assert.equal(navNum(), '3');
  assert.equal(typeof capturedCtx.refreshBadges, 'function', 'ctx 有 refreshBadges');

  const before = badgeCalls;
  answer = () => 2;
  capturedCtx.refreshBadges();
  await flush();
  assert.equal(badgeCalls, before + 1, '呼叫一次＝重算一次');
  assert.equal(navNum(), '2', '人還在模組頁，側邊欄數字就換了');

  // 連叫兩次，第一次的回應比第二次晚到
  let releaseOld;
  answer = () => new Promise((res) => { releaseOld = res; });
  capturedCtx.refreshBadges();
  await flush();
  answer = () => 1;
  capturedCtx.refreshBadges();
  await flush();
  assert.equal(navNum(), '1');
  releaseOld(9);
  await flush();
  assert.equal(navNum(), '1', '舊的一輪晚到：數字不倒退');
});

for (const how of ['拋錯', '逾時']) {
  await at(`ctx.refreshBadges：較新一輪先${how}、較舊一輪後成功 → 顯示較舊那輪的成功值`, async () => {
    await resetGlobalState();
    let ctx = null;
    let answer = () => 4;
    MODULES.push({ load: () => Promise.resolve({ default: makeManifest({
      id: 'demo-rf', ns: 'demorf', requires: ['demorf.read'], views: [{ id: 'main', name: '主頁', requires: [] }],
      body: { mount: async () => undefined, badge: async (c) => { ctx = c; return answer(); } }
    }) }) });
    seedSession({ id: 'u205', name: '測試員', role: 'manager', node: '' }, ['demorf.read']);
    await freshShellImport();
    await flush();
    const navNum = () => {
      const item = findDescendant(getAppEl(), (n) => n.getAttribute && n.getAttribute('data-nav') === 'demo-rf');
      const b = item && findDescendant(item, (n) => n.className === 'badge');
      return b ? b.textContent : '';
    };
    assert.equal(navNum(), '4');
    const realSet = globalThis.setTimeout;
    const held = [];   // 殼的 5 秒讀取時限：扣住，要它到才到
    globalThis.setTimeout = (fn, ms, ...rest) => (ms === 5000 ? (held.push(fn), 0) : realSet(fn, ms, ...rest));
    try {
      let releaseOld;
      answer = () => new Promise((res) => { releaseOld = res; });
      ctx.refreshBadges();
      await flush();
      const mine = held.length;
      answer = how === '拋錯' ? () => { throw new Error('讀不到（測試）'); } : () => new Promise(() => {});
      ctx.refreshBadges();
      await flush();
      if (how === '逾時') { for (const fn of held.slice(mine)) fn(); await flush(); }
      assert.equal(navNum(), '4', '失敗的一輪不清掉原本的數字');
      releaseOld(6);
      await flush();
      assert.equal(navNum(), '6', '較舊一輪的成功值要寫上去');
    } finally { globalThis.setTimeout = realSet; }
  });
}

await at('ctx.refreshBadges：全部簽完（badge 回 null、alerts 讀到了）→ 側邊欄數字清掉；讀不到則留著', async () => {
  await resetGlobalState();
  let ctx = null;
  let data = ['甲事', '乙事'];
  MODULES.push({ load: () => Promise.resolve({ default: makeManifest({
    id: 'demo-rz', ns: 'demorz', requires: ['demorz.read'], views: [{ id: 'main', name: '主頁', requires: [] }],
    body: {
      mount: async () => undefined,
      badge: async (c) => { ctx = c; return data && data.length ? data.length : null; },
      alerts: async () => data && data.map((text) => ({ level: 'warn', text }))
    }
  }) }) });
  seedSession({ id: 'u208', name: '測試員', role: 'manager', node: '' }, ['demorz.read']);
  await freshShellImport();
  await flush(30);
  const navNum = () => {
    const item = findDescendant(getAppEl(), (n) => n.getAttribute && n.getAttribute('data-nav') === 'demo-rz');
    const b = item && findDescendant(item, (n) => n.className === 'badge');
    return b ? b.textContent : '';
  };
  assert.equal(navNum(), '2');
  data = null;
  ctx.refreshBadges();
  await flush();
  assert.equal(navNum(), '2', '讀不到：原本的數字留著');
  data = [];
  ctx.refreshBadges();
  await flush();
  assert.equal(navNum(), '', '剩 0 張：數字要清掉');
});

await at('ctx.refreshBadges：只有 badge() 的功能回 null（分不出是零還是讀不到）→ 側邊欄原數字留著', async () => {
  await resetGlobalState();
  let ctx = null;
  let n = 2;
  MODULES.push({ load: () => Promise.resolve({ default: makeManifest({
    id: 'demo-rn', ns: 'demorn', requires: ['demorn.read'], views: [{ id: 'main', name: '主頁', requires: [] }],
    body: { mount: async () => undefined, badge: async (c) => { ctx = c; return n; } }
  }) }) });
  seedSession({ id: 'u209', name: '測試員', role: 'manager', node: '' }, ['demorn.read']);
  await freshShellImport();
  await flush(30);
  const navNum = () => {
    const item = findDescendant(getAppEl(), (x) => x.getAttribute && x.getAttribute('data-nav') === 'demo-rn');
    const b = item && findDescendant(item, (x) => x.className === 'badge');
    return b ? b.textContent : '';
  };
  assert.equal(navNum(), '2');
  n = null;
  ctx.refreshBadges();
  await flush();
  assert.equal(navNum(), '2');
});

/** 手機底部「待處理」的數字（藏起來＝''） */
const rbTabNum = () => {
  const b = findDescendant(getAppEl(), (n) => n.getAttribute && n.getAttribute('data-role') === 'm-todo-badge');
  return !b || b.hasAttribute('hidden') ? '' : b.textContent;
};
const rbItems = (...names) => names.map((text) => ({ level: 'warn', text, keep: true }));

await at('ctx.refreshBadges（手機）：較新一輪讀不到（表單簽核那種回 null）→ 底部數字不清空；較舊一輪成功照寫', async () => {
  await resetGlobalState();
  let ctx = null;
  let answer = () => rbItems('甲事', '乙事');
  MODULES.push({ load: () => Promise.resolve({ default: makeManifest({
    id: 'demo-rm', ns: 'demorm', requires: ['demorm.read'], views: [{ id: 'main', name: '主頁', requires: [] }],
    body: {
      mount: async () => undefined,
      badge: async (c) => { ctx = c; const d = await answer(); return d ? d.length : null; },
      alerts: async () => answer()
    }
  }) }) });
  seedSession({ id: 'u206', name: '測試員', role: 'manager', node: '' }, ['demorm.read']);
  makePhone('');
  await freshShellImport();
  await flush(30);
  assert.equal(rbTabNum(), '2');
  let releaseOld;
  const old = new Promise((res) => { releaseOld = res; });
  answer = () => old;
  ctx.refreshBadges();
  await flush();
  answer = () => null;
  ctx.refreshBadges();
  await flush();
  assert.equal(rbTabNum(), '2', '讀不到的一輪不把底部數字清掉');
  releaseOld(rbItems('甲事', '乙事', '丙事'));
  await flush();
  assert.equal(rbTabNum(), '3', '較舊一輪的成功值要寫上去');
});

await at('ctx.refreshBadges：提醒關掉的功能，較舊的靜音輪晚到不寫、也不把序號往回改', async () => {
  await resetGlobalState();
  let ctx = null;
  let answer = () => [];
  MODULES.push({ load: () => Promise.resolve({ default: { ...makeManifest({
    id: 'demo-mu', ns: 'demomu', requires: ['demomu.read'], views: [{ id: 'main', name: '主頁', requires: [] }],
    body: { mount: async () => undefined, alerts: async (c) => { ctx = c; return answer(); } }
  }), alertsKeep: true } }) });
  seedSession({ id: 'u207', name: '測試員', role: 'manager', node: '' }, ['demomu.read']);
  localStorage.setItem('dzy.u.u207.alert_off', JSON.stringify(['demo-mu']));
  makePhone('');
  fakeWindow.localStorage = localStorage;   // 殼從 window.localStorage 讀提醒開關
  await freshShellImport();
  await flush(30);
  const pend = () => {
    let release;
    const p = new Promise((res) => { release = res; });
    answer = () => p;
    ctx.refreshBadges();
    return release;
  };
  const first = pend(); await flush();
  const second = pend(); await flush();
  answer = () => rbItems('甲事', '乙事', '丙事');
  ctx.refreshBadges();
  await flush();
  assert.equal(rbTabNum(), '3');
  first(rbItems('甲事'));
  await flush();
  second(rbItems('甲事', '乙事'));
  await flush();
  assert.equal(rbTabNum(), '3', '兩個舊輪晚到都不可蓋掉最新那輪');
});

/** 一個功能（badge／alerts 的答案隨時可換）開好機；o.fast＝首頁加速的上次件數 */
async function rbBoot(o) {
  await resetGlobalState();
  const t = { badge: () => 3, alerts: () => rbItems('甲事', '乙事', '丙事'), other: () => 5, ctx: null, otherCalls: 0 };
  const add = (id, ns, body) => MODULES.push({ load: () => Promise.resolve({ default: makeManifest({ id, ns, requires: [`${ns}.read`], views: [{ id: 'main', name: '主頁', requires: [] }], body: { mount: async (e, c) => { t.ctx = c; }, ...body } }) }) });
  add('demo-rx', 'demorx', { badge: async (c) => { t.ctx = c; return t.badge(); }, alerts: async () => t.alerts() });
  add('demo-ry', 'demory', { badge: async () => { t.otherCalls++; return t.other(); }, alerts: async () => { t.otherCalls++; return []; } });
  seedSession({ id: 'u210', name: '測試員', role: 'manager', node: '' }, ['demorx.read', 'demory.read']);
  if (o && o.fast) localStorage.setItem('dzy.u.u210.home_badges', JSON.stringify({ v: 1, at: Date.now(), n: { 'demo-rx': o.fast } }));
  makePhone((o && o.start) || '');
  fakeWindow.localStorage = localStorage;
  if (o && o.first) Object.assign(t, o.first);
  await freshShellImport();
  await flush(30);
  t.nav = (id) => {
    const item = findDescendant(getAppEl(), (n) => n.getAttribute && n.getAttribute('data-nav') === (id || 'demo-rx'));
    const b = item && findDescendant(item, (n) => n.className === 'badge' || n.className === 'badge stale');
    return b ? b.textContent + (b.className === 'badge stale' ? '灰' : '') : '';
  };
  t.again = async (badge, alerts) => { if (badge) t.badge = badge; if (alerts) t.alerts = alerts; t.ctx.refreshBadges(); await flush(30); };
  return t;
}
const rbBoom = () => { throw new Error('讀不到（測試）'); };

await at('ctx.refreshBadges：badge 回 null 但提醒還有項目（有的模組讀不到就回 null）→ 側邊欄原數字留著、底部照新的提醒算', async () => {
  const t = await rbBoot();
  assert.equal(t.nav(), '3');
  await t.again(() => null, () => rbItems('甲事', '乙事'));
  assert.equal(t.nav(), '3');
  assert.equal(rbTabNum(), '2');
});

await at('ctx.refreshBadges：只有叫重算的模組自己「回 null＋提醒空」才算做完；別的模組同樣回法不清它的數字', async () => {
  const t = await rbBoot();
  assert.equal(t.nav('demo-ry'), '5');
  t.other = () => null;
  await t.again(() => null, () => []);
  assert.equal(t.nav(), '', '叫重算的：清掉');
  assert.equal(t.nav('demo-ry'), '5', '別的模組：留著');
});

await at('ctx.refreshBadges（首頁加速）：灰色 8 → 讀到 2（提醒壞）→ 之後全壞，不退回灰色 8', async () => {
  const t = await rbBoot({ fast: 8, first: { badge: rbBoom, alerts: rbBoom } });
  assert.equal(t.nav(), '8灰');
  await t.again(rbBoom, () => rbItems('甲事', '乙事'));
  assert.equal(t.nav(), '8灰');
  await t.again(() => 2, rbBoom);
  assert.equal(t.nav(), '2');
  assert.equal(JSON.parse(localStorage.getItem('dzy.u.u210.home_badges')).n['demo-rx'], 2, '記下來的上次件數也要換');
  await t.again(rbBoom, rbBoom);
  assert.equal(t.nav(), '2');
  assert.equal(rbTabNum(), '2');
});

await at('ctx.refreshBadges：件數、提醒各自比先後——較新一輪只讀到提醒，較舊一輪晚到的件數照寫、提醒不蓋', async () => {
  const t = await rbBoot();
  let relB, relA;
  await t.again(() => new Promise((r) => { relB = r; }), () => new Promise((r) => { relA = r; }));
  await t.again(rbBoom, () => rbItems('甲事'));
  assert.equal(t.nav() + '／' + rbTabNum(), '3／1');
  relB(6); relA(rbItems('甲', '乙', '丙', '丁', '戊', '己'));
  await flush(30);
  assert.equal(t.nav() + '／' + rbTabNum(), '6／1');
});

await at('首頁讀取還沒回來就被重算：重算成功後，首頁那一輪才失敗 → 新數字留著；沒有人叫重算時照舊寫「讀不到」', async () => {
  for (const asked of [true, false]) {
    const t = await rbBoot();
    let failB, failA;
    t.badge = () => new Promise((r, j) => { failB = j; });
    t.alerts = () => new Promise((r, j) => { failA = j; });
    const loc = fakeWindow.location;
    loc.hash = '#/demo-rx/main'; await flush(30);
    loc.hash = '#/home'; await flush(30);
    if (asked) await t.again(() => 1, () => rbItems('甲事'));
    failB(new Error('x')); failA(new Error('x'));
    await flush(30);
    assert.equal(t.nav() + '／' + rbTabNum(), asked ? '1／1' : '3／');
  }
});

await at('ctx.refreshBadges：只重讀叫的那個模組，別的模組 badge()／alerts() 一次都不叫、數字不動', async () => {
  const t = await rbBoot();
  const before = t.otherCalls;
  assert.ok(before >= 2, '開機那輪有讀過別的模組');
  t.other = () => 0;   // 有的模組讀不到就回 0：不可以因為這裡重算被清掉
  await t.again(() => 1, () => rbItems('甲事'));
  assert.equal(t.otherCalls, before);
  assert.equal(t.nav() + '／' + t.nav('demo-ry') + '／' + rbTabNum(), '1／5／1');
});

await at('一開就在模組頁、背景補算（2.5 秒後）之前先重算自己 → 補算照跑，別的模組照樣有數字', async () => {
  const realSet = globalThis.setTimeout;
  let later = null;
  globalThis.setTimeout = (fn, ms, ...rest) => (ms === 2500 ? (later = fn, 0) : realSet(fn, ms, ...rest));
  try {
    const t = await rbBoot({ start: '#/demo-rx/main' });
    assert.equal(t.otherCalls, 0);
    await t.again(() => 2, () => rbItems('甲事', '乙事'));
    assert.equal(t.nav() + '／' + t.nav('demo-ry'), '2／');
    later();
    await flush(30);
    assert.equal(t.nav() + '／' + t.nav('demo-ry'), '2／5');
  } finally { globalThis.setTimeout = realSet; }
});

await at('首頁讀取→重算（還沒回）→又回首頁讀到「做完了」（null＋提醒空）→ 最舊那輪才回：數字、清單、記下來的件數都是做完了', async () => {
  const t = await rbBoot();
  let relB, relA;
  const loc = fakeWindow.location;
  t.badge = () => new Promise((r) => { relB = r; });
  t.alerts = () => new Promise((r) => { relA = r; });
  loc.hash = '#/demo-rx/main'; await flush(30);
  loc.hash = '#/home'; await flush(30);
  const old = [relB, relA];
  loc.hash = '#/demo-rx/main'; await flush(30);
  await t.again();
  t.badge = () => null; t.alerts = () => [];
  loc.hash = '#/home'; await flush(30);
  old[0](7); old[1](rbItems('甲事'));
  await flush(30);
  assert.equal(t.nav() + '／' + rbTabNum(), '／');
  assert.equal(JSON.parse(localStorage.getItem('dzy.u.u210.home_badges')).n['demo-rx'], 0);
});

// ============================================================
// 測試 12：缺陷②——模組沒有實作 onRoute → 切分頁不會拋錯（向後相容）
// ============================================================

await at('缺陷②：模組沒有實作 onRoute → 切分頁不會拋錯，行為不變（向後相容）', async () => {
  await resetGlobalState();

  let mountCalls = 0;
  const manifestNoOnRoute = makeManifest({
    id: 'demo-no-onroute',
    ns: 'demonoonroute',
    requires: ['demonoonroute.read'],
    views: [
      { id: 'tab-a', name: 'Ａ分頁', requires: [] },
      { id: 'tab-b', name: 'Ｂ分頁', requires: [] }
    ],
    body: {
      // 刻意不實作 onRoute，模擬既有模組（例如目前的 modules/users）
      mount: async () => {
        mountCalls += 1;
      }
    }
  });
  MODULES.push({ load: () => Promise.resolve({ default: manifestNoOnRoute }) });
  seedSession({ id: 'u204', name: '測試員', role: 'manager', node: '' }, ['demonoonroute.read']);

  await freshShellImport();
  await flush();

  const appEl = getAppEl();
  const card = findDescendant(
    appEl,
    (n) => n.getAttribute && n.getAttribute('data-module') === 'demo-no-onroute' && n.getAttribute('data-role') === 'module-card'
  );
  dispatchClick(card);
  await flush();

  // 換分頁：模組沒有 onRoute，殼只是「有實作才呼叫」，不該拋錯、也不該把畫面弄壞
  fakeWindow.location.hash = '#/demo-no-onroute/tab-b';
  await flush();

  assert.equal(fakeWindow.location.hash, '#/demo-no-onroute/tab-b', '路由確實切到 tabB');
  assert.equal(mountCalls, 1, '同模組換分頁不會重新 mount');

  const viewNav = appEl.querySelector('[data-role="view-nav"]');
  const activeBtn = findDescendant(viewNav, (n) => n.classList && n.classList.contains('is-active'));
  assert.equal(activeBtn && activeBtn.getAttribute('data-view'), 'tab-b', '第二層導覽的 active 狀態正確切到 tabB');
});

// ============================================================
// 測試 15：alerts()（2026-10-11 首頁改「待辦與異常」）
//   - 正常回陣列 → 每項一列，帶 data-target（含 params）；不認得的 level 收成 info
//   - 分頁不存在 → 連結退回第一個有權限的分頁
//   - alerts() 拋錯 → 該組顯示「暫時讀不到」，其他組照常
//   - 回空陣列 → 「沒有待辦」
// ============================================================

await at('alerts() 畫成首頁提醒列；拋錯只壞自己那組', async () => {
  await resetGlobalState();

  const mA = makeManifest({
    id: 'demo-al',
    ns: 'demoal',
    requires: ['demoal.read'],
    views: [{ id: 'overview', name: '總覽', requires: [] }, { id: 'fill', name: '填寫', requires: [] }],
    body: {
      mount: async () => undefined,
      badge: async () => 2,
      alerts: async () => [
        { level: 'warn', text: '甲店還沒盤點', view: 'fill', params: { store: 'a', month: '2026-10' } },
        { level: 'weird', text: '乙店', view: 'no-such-view' },
        { level: 'error' } // 沒有 text → 丟掉
      ]
    }
  });
  const mB = makeManifest({
    id: 'demo-al-err',
    ns: 'demoalerr',
    requires: ['demoalerr.read'],
    views: [{ id: 'overview', name: '總覽', requires: [] }],
    body: { mount: async () => undefined, alerts: () => { throw new Error('boom'); } }
  });
  const mC = makeManifest({
    id: 'demo-al-empty',
    ns: 'demoalempty',
    requires: ['demoalempty.read'],
    views: [{ id: 'overview', name: '總覽', requires: [] }],
    body: { mount: async () => undefined, alerts: async () => [] }
  });
  MODULES.push(
    { load: () => Promise.resolve({ default: mA }) },
    { load: () => Promise.resolve({ default: mB }) },
    { load: () => Promise.resolve({ default: mC }) }
  );
  seedSession({ id: 'u115', name: '測試員', role: 'manager', node: '' }, ['demoal.read', 'demoalerr.read', 'demoalempty.read']);

  await freshShellImport();
  await flush();

  const appEl = getAppEl();
  const listOf = (id) => findDescendant(appEl, (n) => n.getAttribute && n.getAttribute('data-role') === 'alert-list' && n.getAttribute('data-module') === id);
  const rowsA = findAllDescendants(listOf('demo-al'), (n) => n.getAttribute && n.getAttribute('data-role') === 'alert-row');
  assert.equal(rowsA.length, 2, '兩項有 text 的提醒各一列，沒 text 的丟掉');
  assert.equal(rowsA[0].getAttribute('data-target'), '#/demo-al/fill?store=a&month=2026-10', '第一列連到指定分頁＋params');
  assert.ok(rowsA[0].classList.contains('lv-warn'), 'level warn 照用');
  assert.equal(rowsA[1].getAttribute('data-target'), '#/demo-al/overview', '分頁不存在 → 退回第一個分頁');
  assert.ok(rowsA[1].classList.contains('lv-info'), '不認得的 level 收成 info');

  const textOf = (node) => findAllDescendants(node, () => true).map((n) => n.textContent || '').join('|');
  assert.ok(textOf(listOf('demo-al-err')).includes('暫時讀不到'), 'alerts() 拋錯 → 該組顯示暫時讀不到');
  assert.ok(textOf(listOf('demo-al-empty')).includes('沒有待辦'), '空陣列 → 沒有待辦');

  const badgeA = findDescendant(appEl, (n) => n.getAttribute && n.getAttribute('data-role') === 'badge' && n.getAttribute('data-module') === 'demo-al');
  assert.equal(badgeA.textContent, '2', 'badge 與 alerts 並存時數字照常');

  // 點提醒列 → 導到它的 data-target
  rowsA[0].dispatchEvent({ type: 'click', target: rowsA[0], bubbles: true });
  await flush();
  assert.equal(fakeWindow.location.hash, '#/demo-al/fill?store=a&month=2026-10', '點提醒列導到該列的路由');
});

await at('動態分頁模組的提醒可導到動態分頁；view 格式不合退回 views[0]；非動態模組行為不變（spec §17.10）', async () => {
  await resetGlobalState();
  const alerts = async () => [
    { level: 'warn', text: '新手機', view: 'device' },
    { level: 'warn', text: '壞格式', view: 'Bad!' },
    { level: 'warn', text: '路徑', view: 'a/b' }
  ];
  const mD = makeManifest({
    id: 'demo-dyn', ns: 'demodyn', requires: ['demodyn.read'], dynamicTabs: true,
    views: [{ id: 'main', name: '主頁', requires: [] }],
    body: { mount: async () => undefined, alerts }
  });
  const mS = makeManifest({
    id: 'demo-static', ns: 'demostatic', requires: ['demostatic.read'],
    views: [{ id: 'main', name: '主頁', requires: [] }],
    body: { mount: async () => undefined, alerts }
  });
  MODULES.push({ load: () => Promise.resolve({ default: mD }) }, { load: () => Promise.resolve({ default: mS }) });
  seedSession({ id: 'u116', name: '測試員', role: 'manager', node: '' }, ['demodyn.read', 'demostatic.read']);
  await freshShellImport();
  await flush();
  const appEl = getAppEl();
  const rowsOf = (id) => findAllDescendants(
    findDescendant(appEl, (n) => n.getAttribute && n.getAttribute('data-role') === 'alert-list' && n.getAttribute('data-module') === id),
    (n) => n.getAttribute && n.getAttribute('data-role') === 'alert-row').map((r) => r.getAttribute('data-target'));
  assert.deepEqual(rowsOf('demo-dyn'), ['#/demo-dyn/device', '#/demo-dyn/main', '#/demo-dyn/main'], '動態：合格導 device，壞格式退回 views[0]');
  assert.deepEqual(rowsOf('demo-static'), ['#/demo-static/main', '#/demo-static/main', '#/demo-static/main'], '非動態：照舊退回 views[0]');
});

// ============================================================
// alerts() 回 undefined（2026-12-10 殼層改動，spec §4.6）：這一次當作模組沒實作 alerts()。
//   其他模組回 []（沒有待辦）、null（暫時讀不到）、拋錯的意思逐字不變。
// ============================================================

await at('alerts() 正常回 undefined＝照沒實作 alerts() 畫（有 badge 出「N 件待處理」、沒有出模組說明）；[]／null 的意思不變', async () => {
  await resetGlobalState();
  const mk = (id, body) => makeManifest({ id, ns: id.replace(/-/g, ''), desc: id + ' 的說明', requires: [id.replace(/-/g, '') + '.read'], views: [{ id: 'main', name: '主頁', requires: [] }], body: { mount: async () => undefined, ...body } });
  const mods = [
    mk('demo-un', { alerts: async () => undefined }),                          // 回 undefined、沒有 badge → 模組說明
    mk('demo-un-b', { badge: async () => 4, alerts: async () => undefined }),  // 回 undefined、badge 4 → 「4 件待處理」
    mk('demo-un-sync', { alerts: () => undefined }),                           // 同步回 undefined 也一樣
    mk('demo-nobody', {}),                                                     // 對照組：沒實作 alerts()
    mk('demo-nobody-b', { badge: async () => 4 }),                             // 對照組：沒實作 alerts()、badge 4
    mk('demo-empty', { alerts: async () => [] }),                              // 空陣列 → 沒有待辦（不變）
    mk('demo-null', { alerts: async () => null }),                             // null → 暫時讀不到（不變）
    mk('demo-throw', { alerts: async () => { throw new Error('x'); } })        // 拋錯 → 暫時讀不到（不變）
  ];
  for (const m of mods) MODULES.push({ load: () => Promise.resolve({ default: m }) });
  seedSession({ id: 'u131', name: '測試員', role: 'manager', node: '' }, mods.map((m) => m.ns + '.read'));
  await freshShellImport();
  await flush(30);
  const appEl = getAppEl();
  const rows = (id) => findAllDescendants(
    findDescendant(appEl, (n) => n.getAttribute && n.getAttribute('data-role') === 'alert-list' && n.getAttribute('data-module') === id),
    (n) => n.getAttribute && (n.getAttribute('data-role') === 'alert-row' || /todo-empty/.test(n.className || ''))
  ).map((n) => [n.className, (n.textContent || '') + findAllDescendants(n, () => true).map((c) => c.textContent || '').join(''), n.getAttribute('data-target')].join('|'));
  const swap = (list, from, to) => list.map((r) => r.split(from).join(to));
  assert.deepEqual(rows('demo-un'), swap(rows('demo-nobody'), 'demo-nobody', 'demo-un'), 'undefined ＝ 沒實作 alerts()：模組說明連結');
  assert.deepEqual(rows('demo-un'), ['todo-row lv-note|demo-un 的說明›|#/demo-un/main']);
  assert.deepEqual(rows('demo-un-b'), swap(rows('demo-nobody-b'), 'demo-nobody-b', 'demo-un-b'), 'undefined＋badge ＝ 沒實作 alerts()＋badge');
  assert.deepEqual(rows('demo-un-b'), ['todo-row lv-warn|4 件待處理›|#/demo-un-b/main']);
  assert.deepEqual(rows('demo-un-sync'), ['todo-row lv-note|demo-un-sync 的說明›|#/demo-un-sync/main']);
  assert.deepEqual(rows('demo-empty'), ['todo-empty|沒有待辦|'], '空陣列照舊「沒有待辦」');
  assert.deepEqual(rows('demo-null'), ['todo-row lv-note|暫時讀不到|'], 'null 照舊「暫時讀不到」');
  assert.deepEqual(rows('demo-throw'), ['todo-row lv-note|暫時讀不到|'], '拋錯照舊「暫時讀不到」');
});

// ============================================================
// 營運工具（真模組本體 modules/storeops/index.js，2026-12-10 開收班巡檢；主管「A 逐條顯示」）：
//   沒有巡檢提醒（沒開功能、空清單、失敗、舊營運系統不認 ckAlerts）時，首頁那組要跟 origin/main（營運工具沒有 badge／alerts）逐字相同；
//   有提醒時逐條列出（店名：原句），點了直達動態分頁 checklist；卡片數字＝條數；只打一次後端；提醒關掉時不打後端。
// ============================================================

await at('營運工具：沒有巡檢提醒時首頁那組與 origin/main 相同；有提醒逐條列出並直達巡檢分頁；關掉提醒不打後端', async () => {
  const soReal = (await import('../modules/storeops/index.js')).default;
  const OLD_BODY = { mount: async () => undefined };                                             // origin/main：營運工具沒有 badge／alerts
  const NEW_BODY = { mount: async () => undefined, badge: soReal.badge, alerts: soReal.alerts };   // 本分支：badge＋alerts
  const dump = (node) => findAllDescendants(node, () => true).map((n) => [n.tagName, n.className, n.textContent || '', n.getAttribute ? n.getAttribute('data-target') : null, n.getAttribute ? n.getAttribute('data-role') : null].join('|'));
  async function render(body, upstream, opts = {}) {
    await resetGlobalState();
    fakeWindow.localStorage = localStorage;   // 假 window 預設沒有 localStorage：這條要驗首頁少等的上次件數與提醒開關，接上同一份
    if (opts.muted) localStorage.setItem('dzy.u.u130.alert_off', JSON.stringify(['demo-so']));
    const guard = globalThis.fetch;
    let ckCalls = 0;
    globalThis.fetch = async (url, o) => {
      let b = {};
      try { b = JSON.parse(String(o && o.body || '{}')); } catch (e) { /* 不是 JSON */ }
      if (b.ns === 'attendance' && b.action === 'ckAlerts') {
        ckCalls++;
        if (upstream === 'throw') throw new TypeError('Failed to fetch');
        return { status: upstream.status || 200, json: async () => upstream.body };
      }
      // 網路錯誤那條：api.js 會先 ping 櫃台確認是不是櫃台壞了（route.js confirmGatewayDown）；回正常＝不改道
      if (upstream === 'throw' && /\/__gw\/ping$/.test(String(url))) return { ok: true, status: 200, json: async () => ({ ok: true }), text: async () => 'ok' };
      return guard(url, o);
    };
    // id 用 demo-so（真的 storeops 會觸發 platform/preload.js 預載，假 document 沒有 head）；本體是真的營運工具 badge()／alerts()
    const so = makeManifest({
      id: 'demo-so', ns: 'platform', name: '營運工具', desc: '貨單、現金收支、調撥、排班', dynamicTabs: true,
      requires: ['platform.storeops'], views: [{ id: 'main', name: '營運工具', requires: ['platform.storeops'] }], body
    });
    // 代轉 ns attendance 靠 allManifests 找 backend（這位同仁沒有考勤管理權限，那組不會畫）
    const att = makeManifest({ id: 'attendance', ns: 'attendance', requires: ['platform.att'], views: [{ id: 'approve', name: '核定', requires: ['platform.att'] }], body: { mount: async () => undefined } });
    MODULES.push({ load: () => Promise.resolve({ default: so }) }, { load: () => Promise.resolve({ default: att }) });
    seedSession({ id: 'u130', name: '測試員', role: 'manager', node: '' }, ['platform.storeops']);
    await freshShellImport();
    await flush(30);
    const appEl = getAppEl();
    const list = findDescendant(appEl, (n) => n.getAttribute && n.getAttribute('data-role') === 'alert-list' && n.getAttribute('data-module') === 'demo-so');
    const badge = findDescendant(appEl, (n) => n.getAttribute && n.getAttribute('data-role') === 'badge' && n.getAttribute('data-module') === 'demo-so');
    const navBadge = findDescendant(appEl, (n) => n.getAttribute && n.getAttribute('data-role') === 'nav-badge' && n.getAttribute('data-module') === 'demo-so');
    globalThis.fetch = guard;
    assert.ok(list, '首頁有營運工具那組');
    let cached = null;
    try { cached = JSON.parse(localStorage.getItem('dzy.u.u130.home_badges') || 'null'); } catch (e) { cached = 'bad'; }
    return { rows: dump(list), badge: badge ? badge.textContent + '|' + badge.className : null, nav: navBadge ? navBadge.textContent : null, ckCalls, cached: cached && cached.n ? (cached.n['demo-so'] ?? null) : null, list };
  }
  const old = await render(OLD_BODY, null);
  assert.equal(old.ckCalls, 0);
  assert.deepEqual(old.rows, ['DIV|todo-row lv-note||#/demo-so/main|alert-row', 'SPAN|tx|貨單、現金收支、調撥、排班||', 'SPAN|go|›||'], 'origin/main：一列功能說明連結');
  const quiet = [
    ['空清單（功能沒開／沒有提醒）', { body: { ok: true, data: { items: [], asOf: 'x' } } }],
    ['舊營運系統不認 ckAlerts（代轉 502）', { status: 502, body: { ok: false, error: 'UPSTREAM_HTTP_400' } }],
    ['上游 ok:false', { body: { ok: false, error: '不認得的動作', code: 'BAD_INPUT' } }],
    ['代轉 403', { status: 403, body: { ok: false, error: '沒有權限', code: 'FORBIDDEN' } }],
    ['網路錯誤', 'throw']
  ];
  for (const [label, up] of quiet) {
    const got = await render(NEW_BODY, up);
    assert.ok(got.ckCalls >= 1, label + '：有打 ckAlerts（網路錯誤時 api.js 會改道重送一次）');
    if (up !== 'throw') assert.equal(got.ckCalls, 1, label + '：badge 與 alerts 共用一次讀取');
    assert.deepEqual(got.rows, old.rows, label + '：首頁那組與 origin/main 逐字相同（不出現「沒有待辦」「暫時讀不到」）');
    assert.equal(got.badge, old.badge, label + '：卡片數字與 origin/main 相同（不顯示）');
    assert.equal(got.cached, null, label + '：首頁少等的上次件數不留這個模組');
  }
  const two = await render(NEW_BODY, { body: { ok: true, data: { items: [
    { code: 'GF', name: '光復', kind: 'todo', level: 'todo', text: '開班巡檢：內場還有 1 項沒完成' },
    { code: 'JS', name: '金山', kind: 'missed', level: 'warn', text: '昨天收尾：廁所未完成' }], asOf: 'x' } } });
  assert.equal(two.ckCalls, 1, '有提醒：badge 與 alerts 共用一次讀取');
  assert.deepEqual(two.rows, [
    'DIV|todo-row lv-warn||#/demo-so/checklist|alert-row', 'SPAN|tx|光復：開班巡檢：內場還有 1 項沒完成||', 'SPAN|go|›||',
    'DIV|todo-row lv-warn||#/demo-so/checklist|alert-row', 'SPAN|tx|金山：昨天收尾：廁所未完成||', 'SPAN|go|›||'
  ], '有提醒：逐條列出、店名：原句、直達動態分頁 checklist');
  assert.ok(!two.rows.some((r) => r.includes('沒有待辦') || r.includes('暫時讀不到') || r.includes('件待處理')), '不會出現「沒有待辦」「暫時讀不到」或「N 件待處理」');
  assert.equal(two.badge.split('|')[0], '2', '卡片數字＝條數 2');
  assert.equal(two.cached, 2, '首頁少等的上次件數記 2');
  // 點第一條 → 導到營運工具的巡檢分頁
  const first = findDescendant(two.list, (n) => n.getAttribute && n.getAttribute('data-role') === 'alert-row');
  first.dispatchEvent({ type: 'click', target: first, bubbles: true });
  await flush();
  assert.equal(fakeWindow.location.hash, '#/demo-so/checklist', '點提醒列直達 #/<營運工具>/checklist');

  // 提醒關掉（我的資料 → 設定）：不跑 badge／alerts、不打後端，那組顯示「提醒已關閉」
  const muted = await render(NEW_BODY, { body: { ok: true, data: { items: [{ code: 'GF', name: '光復', kind: 'todo', level: 'todo', text: 'x' }] } } }, { muted: true });
  assert.equal(muted.ckCalls, 0, '關掉提醒：不打 ckAlerts');
  assert.ok(muted.rows.some((r) => r.includes('提醒已關閉')), '那組顯示提醒已關閉');
  assert.equal(muted.badge.split('|')[0], '', '卡片沒有數字');
});

// ============================================================
// 營運工具：ckAlerts 慢回應（超過殼的 5 秒逾時）。獨立審查擋項（2026-12-12）：
//   模組正常結束回 undefined，但殼的 5 秒計時器先到 → 首頁顯示「暫時讀不到」，與 origin/main（營運工具沒有 alerts）的功能說明不同。
//   用假計時器（只攔 ≥1 秒的，不真的等）：先按時間從小到大放行計時器，再讓慢回應「晚到」，晚到的不得再改畫面。
// ============================================================

/** 攔下 ≥1 秒的計時器（記下來、不真的跑）；短的（api.js 批次視窗等）照真的跑 */
function installFakeLongTimers() {
  const realSet = globalThis.setTimeout;
  const realClear = globalThis.clearTimeout;
  const captured = [];
  globalThis.setTimeout = (fn, ms, ...rest) => {
    if (typeof ms === 'number' && ms >= 1000) { const h = { fn, ms, done: false, fake: true }; captured.push(h); return h; }
    return realSet(fn, ms, ...rest);
  };
  globalThis.clearTimeout = (h) => { if (h && h.fake) h.done = true; else realClear(h); };
  return {
    captured,
    /** 依時間從小到大放行 ≤ upTo 的計時器（每個之間讓微任務跑完），模擬「時間走到 upTo 毫秒」 */
    async advance(upTo) {
      for (const h of captured.filter((c) => !c.done && c.ms <= upTo).sort((a, b) => a.ms - b.ms)) {
        if (h.done) continue;
        h.done = true;
        h.fn();
        await flush(10);
      }
    },
    restore() { globalThis.setTimeout = realSet; globalThis.clearTimeout = realClear; }
  };
}

await at('營運工具：ckAlerts 慢回應（過了殼的 5 秒）時首頁那組與 origin/main 相同；晚到的回應不再改畫面；回應在 3.9／4.0／4.5／4.9／5.1 秒才到時件數與逐條提醒同進同退', async () => {
  const soReal = (await import('../modules/storeops/index.js')).default;
  const dump = (node) => findAllDescendants(node, () => true).map((n) => [n.tagName, n.className, n.textContent || '', n.getAttribute ? n.getAttribute('data-target') : null, n.getAttribute ? n.getAttribute('data-role') : null].join('|'));
  const LATE_ITEMS = { status: 200, body: { ok: true, data: { items: [{ code: 'GF', name: '光復', kind: 'todo', level: 'todo', text: '開班巡檢：晚到的' }], asOf: 'x' } } };
  const BASE_ROWS = ['DIV|todo-row lv-note||#/demo-so/main|alert-row', 'SPAN|tx|貨單、現金收支、調撥、排班||', 'SPAN|go|›||'];
  async function slow(upstreamLate, at = null) {
    await resetGlobalState();
    const guard = globalThis.fetch;
    let release = null;
    let ckCalls = 0;
    globalThis.fetch = async (url, o) => {
      let b = {};
      try { b = JSON.parse(String(o && o.body || '{}')); } catch (e) { /* 不是 JSON */ }
      if (b.ns === 'attendance' && b.action === 'ckAlerts') {
        ckCalls++;
        return new Promise((resolve, reject) => {
          release = () => (upstreamLate === 'throw' ? reject(new TypeError('Failed to fetch')) : resolve({ status: upstreamLate.status || 200, json: async () => upstreamLate.body }));
        });
      }
      if (/\/__gw\/ping$/.test(String(url))) return { ok: true, status: 200, json: async () => ({ ok: true }), text: async () => 'ok' };
      return guard(url, o);
    };
    const so = makeManifest({
      id: 'demo-so', ns: 'platform', name: '營運工具', desc: '貨單、現金收支、調撥、排班', dynamicTabs: true,
      requires: ['platform.storeops'], views: [{ id: 'main', name: '營運工具', requires: ['platform.storeops'] }],
      body: { mount: async () => undefined, badge: soReal.badge, alerts: soReal.alerts }
    });
    const att = makeManifest({ id: 'attendance', ns: 'attendance', requires: ['platform.att'], views: [{ id: 'approve', name: '核定', requires: ['platform.att'] }], body: { mount: async () => undefined } });
    MODULES.push({ load: () => Promise.resolve({ default: so }) }, { load: () => Promise.resolve({ default: att }) });
    seedSession({ id: 'u131', name: '測試員', role: 'manager', node: '' }, ['platform.storeops']);
    const timers = installFakeLongTimers();
    try {
      await freshShellImport();
      await flush(30);
      assert.ok(release, '殼已經打出 ckAlerts（回應還沒到）：' + JSON.stringify(upstreamLate).slice(0, 40));
      const view = () => {
        const appEl = getAppEl();
        const list = findDescendant(appEl, (n) => n.getAttribute && n.getAttribute('data-role') === 'alert-list' && n.getAttribute('data-module') === 'demo-so');
        const badge = findDescendant(appEl, (n) => n.getAttribute && n.getAttribute('data-role') === 'badge' && n.getAttribute('data-module') === 'demo-so');
        assert.ok(list, '首頁有營運工具那組');
        return { rows: dump(list), badge: badge ? badge.textContent : null };
      };
      assert.ok(timers.captured.some((c) => c.ms === 5000), '殼有掛 5 秒逾時計時器（沒掛就是測不到東西）');
      if (at !== null) {                           // 指定「第幾毫秒回應才到」：先走到那個時間點、放行回應，再走完所有計時器
        await timers.advance(at);
        release();
        await flush(30);
        await timers.advance(60000);
        const final = view();
        release(); await flush(30);
        return { final, ckCalls };
      }
      await timers.advance(5000);                  // 時間走到 5 秒：殼的逾時（與模組自己的計時器，若有）都該已經觸發
      const atTimeout = view();
      release();                                   // 慢回應這時才到
      await flush(30);
      await timers.advance(60000);
      const afterLate = view();
      release(); await flush(30);                  // 網路錯誤那條 api.js 會改道重送一次，把重送的也放掉，不留未完成的讀取給下一條
      return { atTimeout, afterLate };
    } finally {
      timers.restore();
      globalThis.fetch = guard;
    }
  }
  const cases = [
    ['空清單', { body: { ok: true, data: { items: [], asOf: 'x' } } }],
    ['舊營運系統（代轉 502）', { status: 502, body: { ok: false, error: 'UPSTREAM_HTTP_400' } }],
    ['代轉 403', { status: 403, body: { ok: false, error: '沒有權限', code: 'FORBIDDEN' } }],
    ['網路錯誤', 'throw'],
    ['晚到時才有提醒', LATE_ITEMS]
  ];
  for (const [label, up] of cases) {
    const got = await slow(up);
    assert.deepEqual(got.atTimeout.rows, BASE_ROWS, label + '：過了 5 秒，首頁那組與 origin/main 相同（功能說明，不是「暫時讀不到」「沒有待辦」）');
    assert.equal(got.atTimeout.badge, '', label + '：卡片沒有數字');
    assert.deepEqual(got.afterLate.rows, BASE_ROWS, label + '：回應晚到後畫面不變');
    assert.equal(got.afterLate.badge, '', label + '：回應晚到後卡片數字不變');
  }
  // B-N2（第二輪審查）：回應在放棄時間點前後才到——件數標記與逐條提醒同進同退（4 秒前都有、4 秒起都沒有＝功能說明），同一輪只讀一次
  const items = { status: 200, body: { ok: true, data: { items: [{ code: 'GF', name: '光復', kind: 'todo', level: 'todo', text: '開班巡檢：內場還有 1 項沒完成' }], asOf: 'x' } } };
  const WITH_ALERT = ['DIV|todo-row lv-warn||#/demo-so/checklist|alert-row', 'SPAN|tx|光復：開班巡檢：內場還有 1 項沒完成||', 'SPAN|go|›||'];
  for (const [ms, expectShown] of [[3900, true], [4000, false], [4500, false], [4900, false], [5100, false]]) {
    const got = await slow(items, ms);
    const hasBadge = got.final.badge === '1';
    const hasRow = JSON.stringify(got.final.rows) === JSON.stringify(WITH_ALERT);
    assert.equal(hasBadge, hasRow, ms + ' ms：件數標記與逐條提醒必須一致（badge=' + got.final.badge + '，rows=' + JSON.stringify(got.final.rows) + '）');
    if (expectShown) {
      assert.equal(hasBadge, true, ms + ' ms：4 秒前到：件數 1＋逐條提醒');
    } else {
      assert.equal(got.final.badge, '', ms + ' ms：4 秒起放棄：沒有件數');
      assert.deepEqual(got.final.rows, ['DIV|todo-row lv-note||#/demo-so/main|alert-row', 'SPAN|tx|貨單、現金收支、調撥、排班||', 'SPAN|go|›||'], ms + ' ms：功能說明（與 origin/main 相同）');
    }
    assert.equal(got.ckCalls, 1, ms + ' ms：同一輪 badge 與 alerts 共用一次讀取，沒有各自重打');
  }
});

await at('已有 alerts() 的模組逾時：照舊顯示「暫時讀不到」，晚到的回應不再改畫面', async () => {
  await resetGlobalState();
  let late = null;
  const old = makeManifest({
    id: 'demo-slow-alerts', ns: 'demoslowalerts', requires: ['demoslowalerts.read'], desc: '舊模組的功能說明',
    views: [{ id: 'overview', name: '總覽', requires: [] }],
    body: { mount: async () => undefined, alerts: () => new Promise((res) => { late = res; }) }
  });
  MODULES.push({ load: () => Promise.resolve({ default: old }) });
  seedSession({ id: 'u132', name: '測試員', role: 'manager', node: '' }, ['demoslowalerts.read']);
  const timers = installFakeLongTimers();
  try {
    await freshShellImport();
    await flush(30);
    const rowsOf = () => findAllDescendants(
      findDescendant(getAppEl(), (n) => n.getAttribute && n.getAttribute('data-role') === 'alert-list' && n.getAttribute('data-module') === 'demo-slow-alerts'),
      (n) => n.getAttribute && n.getAttribute('data-role') === 'alert-row'
    ).map((n) => findAllDescendants(n, () => true).map((c) => c.textContent || '').join('') + (n.textContent || ''));
    await timers.advance(5000);
    assert.deepEqual(rowsOf(), ['暫時讀不到'], '逾時：照舊「暫時讀不到」（與 origin/main 相同，殼對有 alerts() 的模組逾時行為沒變）');
    assert.ok(late, 'alerts() 有被呼叫');
    late([{ level: 'warn', text: '晚到的提醒' }]);
    await flush(30);
    await timers.advance(60000);
    assert.deepEqual(rowsOf(), ['暫時讀不到'], '晚到的回應不再改畫面');
  } finally {
    timers.restore();
  }
});

// ============================================================
// 分頁列與手機圖示頁（2026-12-19 分頁列；2026-12-23 手機版 A 版取代「一排四個＋⋯」）
//   電腦：全部分頁都在分頁列、manifest.tabLink 在最右邊；沒有圖示頁
//   手機（假 matchMedia＝窄、假 history）：三項以上先出現圖示頁、兩項保留上方切換、一項直接進；
//     返回順序 某一項 → 圖示頁 → 原本的殼頁面，左上角返回與瀏覽器返回到同一個地方
// ============================================================

const vtNames = ['一', '二', '三', '四', '五', '六', '七', '八'];
const vtViews = (n) => vtNames.slice(0, n).map((x, i) => ({ id: 'v' + (i + 1), name: '分頁' + x, requires: [] }));
const vtNav = (appEl) => appEl.querySelector('[data-role="view-nav"]');
const vtTabs = (appEl) => findAllDescendants(vtNav(appEl), (n) => n.classList && n.classList.contains('nav-item'));
const vtLink = (appEl) => findDescendant(vtNav(appEl), (n) => n.classList && n.classList.contains('vt-link'));
const icMenu = (appEl) => findDescendant(appEl, (n) => n.getAttribute && n.getAttribute('data-role') === 'icon-menu');
const icItems = (appEl) => (icMenu(appEl) ? findAllDescendants(icMenu(appEl), (n) => n.getAttribute && n.getAttribute('data-role') === 'icon-tile') : []);
const mTitle = (appEl) => findDescendant(appEl, (n) => n.className === 'm-title');
const mBack = (appEl) => findDescendant(appEl, (n) => n.getAttribute && n.getAttribute('data-m-act') === 'back');
const mTab = (appEl, id) => findDescendant(appEl, (n) => n.getAttribute && n.getAttribute('data-m-tab') === id);
const vtOpenModule = async (m, hash, before) => {
  MODULES.push({ load: () => Promise.resolve({ default: m }) });
  seedSession({ id: 'u190', name: '測試員', role: 'manager', node: '' }, [m.ns + '.read']);
  if (before) before();
  await freshShellImport();
  await flush();
  const appEl = getAppEl();
  if (hash) fakeWindow.location.hash = hash;
  await flush();
  return appEl;
};

for (const n of [1, 2, 4, 5, 8]) {
  await at(`分頁列（電腦）：${n} 個分頁全部直接顯示，沒有圖示頁、沒有「⋯」`, async () => {
    await resetGlobalState();
    const m = makeManifest({ id: 'demo-vt' + n, ns: 'demovt' + n, requires: ['demovt' + n + '.read'], views: vtViews(n), body: { mount: async () => undefined } });
    const appEl = await vtOpenModule(m, `#/demo-vt${n}`);
    assert.deepEqual(vtTabs(appEl).map((b) => b.getAttribute('data-view')), vtViews(n).map((v) => v.id));
    assert.equal(icMenu(appEl), null, '電腦版 #/<功能> 照舊＝第一個分頁');
    assert.ok(vtTabs(appEl)[0].classList.contains('is-active'));
    assert.equal(findDescendant(vtNav(appEl), (x) => x.classList && x.classList.contains('vt-more')), null);
    assert.equal(vtLink(appEl), null, '沒設 tabLink 就沒有連結');
    dispatchClick(vtTabs(appEl)[n - 1]);
    await flush();
    assert.equal(fakeWindow.location.hash, `#/demo-vt${n}/v${n}`);
    assert.deepEqual(vtTabs(appEl).filter((b) => b.classList.contains('is-active')).map((b) => b.getAttribute('data-view')), ['v' + n]);
  });
}

const LINK = { text: '在新分頁開啟', href: 'https://dzy-bulletin.github.io/dzy-store/' };

await at('分頁列（電腦）：manifest.tabLink 緊接在分頁後面，開新分頁；動態分頁還沒來就先有', async () => {
  await resetGlobalState();
  let cap = null;
  const m = { ...makeManifest({ id: 'demo-vtd', ns: 'demovtd', requires: ['demovtd.read'], dynamicTabs: true, views: [{ id: 'main', name: '主頁', requires: [] }], body: { mount: async (el, ctx) => { cap = ctx; } } }), tabLink: LINK };
  const appEl = await vtOpenModule(m, '#/demo-vtd/main');
  assert.ok(vtLink(appEl), '分頁還沒來就先有連結（連不上時的備案）');
  assert.equal(cap.tabs([{ id: 'home', name: '首頁' }, { id: 'ck', name: '開收班巡檢', badge: 10, err: true }, { id: 'perm', name: '本店同仁權限' }]), true);
  const kids = vtNav(appEl).children;
  assert.equal(vtTabs(appEl).length, 3);
  assert.equal(findDescendant(vtTabs(appEl)[1], (x) => x.classList && x.classList.contains('badge')).textContent, '10');
  const a = kids[3];
  assert.equal(a.tagName.toLowerCase(), 'a');
  assert.equal(a.getAttribute('href'), LINK.href);
  assert.equal(a.getAttribute('target'), '_blank');
  assert.match(a.getAttribute('rel'), /noopener/);
  assert.equal(a.textContent, LINK.text);
});

/** 把假 window 變成手機：matchMedia 一律符合；history 照瀏覽器的規矩（push 砍掉前面的、go 非同步、換 hash＝疊一筆沒有 state 的） */
function makePhone(startHash) {
  const st = { list: [{ state: null, hash: startHash || '' }], i: 0, phone: true, watchers: [] };
  const loc = fakeWindow.location;
  const fire = (type) => fakeWindow.dispatchEvent(makeEvent(type, { bubbles: false }));
  const fakeLoc = {
    get hash() { return st.list[st.i].hash; },
    set hash(v) {
      const h = String(v).startsWith('#') ? String(v) : '#' + v;
      if (h === st.list[st.i].hash) return;
      st.list.length = st.i + 1;
      st.list.push({ state: null, hash: h }); st.i++;
      fire('popstate'); fire('hashchange');
    },
    get pathname() { return loc.pathname; }, get search() { return loc.search; }, get href() { return 'http://t/' + this.hash; },
    replace(u) { st.list[st.i] = { state: null, hash: String(u).slice(String(u).indexOf('#')) }; fire('hashchange'); }, reload() {}
  };
  Object.defineProperty(fakeWindow, 'location', { value: fakeLoc, configurable: true });
  fakeWindow.history = {
    get length() { return st.fixedLen || st.list.length; },   // fixedLen：模擬到了瀏覽器上限、長度不再變
    get state() { return st.list[st.i].state; },
    pushState(state, _t, h) { st.list.length = st.i + 1; st.list.push({ state, hash: h }); st.i++; },
    replaceState(state, _t, h) { st.list[st.i] = { state, hash: h === undefined ? st.list[st.i].hash : h }; },
    go(d) { setImmediate(() => { const k = st.i + d; if (k < 0 || k >= st.list.length || !d) return; const same = st.list[k].state === st.list[st.i].state; st.i = k; if (!same) fire('popstate'); }); },   // 只有嵌入頁換了、上層沒換 → 上層收不到 popstate
    back() { this.go(-1); }
  };
  fakeWindow.scrollTo = () => {};
  fakeWindow.matchMedia = () => ({ get matches() { return st.phone; }, addEventListener: (_e, f) => st.watchers.push(f), addListener: (f) => st.watchers.push(f) });
  /** 嵌入頁自己換網址：多一筆，殼收不到事件；標籤沿用同一份（瀏覽器共用上層那一筆的 state） */
  st.framePush = () => { const c = st.list[st.i]; st.list.length = st.i + 1; st.list.push({ state: c.state, hash: c.hash }); st.i++; };
  st.rotate = (phone) => { st.phone = phone; for (const f of st.watchers) f({ matches: phone }); };
  return st;
}
const phoneCase = async (m, startHash) => {
  await resetGlobalState();
  let st;
  const appEl = await vtOpenModule(m, '', () => { st = makePhone(startHash); });
  return { appEl, st, hash: () => st.list[st.i].hash };
};

for (const n of [1, 2]) {
  await at(`手機：只有 ${n} 項 → 直接進第一項，沒有圖示頁；標題是功能名稱${n === 2 ? '；上方保留切換' : ''}；返回回到原本的殼頁面`, async () => {
    const m = makeManifest({ id: 'demo-p' + n, ns: 'demop' + n, name: '示範功能', requires: [`demop${n}.read`], views: vtViews(n), body: { mount: async () => undefined } });
    const { appEl, st, hash } = await phoneCase(m, '');
    dispatchClick(mTab(appEl, 'apps')); await flush();
    dispatchClick(findDescendant(appEl, (x) => x.getAttribute && x.getAttribute('data-role') === 'm-tile' && x.getAttribute('data-module') === m.id)); await flush();
    assert.equal(hash(), `#/${m.id}/v1`);
    assert.equal(icMenu(appEl), null);
    assert.equal(vtTabs(appEl).length, n === 2 ? 2 : 0);
    assert.equal(mTitle(appEl).textContent, '示範功能');
    if (n === 2) {
      const len = st.list.length;
      dispatchClick(vtTabs(appEl)[1]); await flush();
      assert.equal(hash(), `#/${m.id}/v2`);
      assert.equal(st.list.length, len, '切換不疊歷史');
    }
    dispatchClick(mBack(appEl)); await flush();
    assert.equal(hash(), '#/apps');
  });
}

for (const how of ['左上角返回', '手機返回手勢']) {
  await at(`手機：三項以上先圖示頁 → 某一項（標題換成那一項、沒有分頁列）→ 返回圖示頁 → 功能；來回三次堆疊不變長（${how}）`, async () => {
    let mounts = 0;
    const m = makeManifest({ id: 'demo-p5', ns: 'demop5', name: '示範功能', requires: ['demop5.read'], views: vtViews(5), body: { mount: async () => { mounts++; }, onRoute() {} } });
    const { appEl, st, hash } = await phoneCase(m, '');
    const back = async () => { if (how === '左上角返回') dispatchClick(mBack(appEl)); else fakeWindow.history.back(); await flush(); };
    dispatchClick(mTab(appEl, 'apps')); await flush();
    const tile = () => findDescendant(appEl, (x) => x.getAttribute && x.getAttribute('data-role') === 'm-tile' && x.getAttribute('data-module') === m.id);
    const seen = [];
    for (let k = 0; k < 3; k++) {
      dispatchClick(tile()); await flush();
      assert.equal(hash(), '#/demo-p5');
      assert.equal(icItems(appEl).length, 5);
      assert.equal(mTitle(appEl).textContent, '示範功能');
      assert.equal(mounts, k, '圖示頁還不用載入模組');
      dispatchClick(icItems(appEl)[3]); await flush();
      assert.equal(hash(), '#/demo-p5/v4');
      assert.equal(icMenu(appEl), null);
      assert.equal(vtNav(appEl).children.length, 0, '上方沒有分頁列');
      assert.equal(mTitle(appEl).textContent, '分頁四');
      seen.push(st.list.length);
      await back(); assert.equal(hash(), '#/demo-p5'); assert.ok(icMenu(appEl));
      await back(); assert.equal(hash(), '#/apps'); assert.equal(icMenu(appEl), null);
    }
    assert.deepEqual(new Set(seen).size, 1, '每一輪堆疊一樣長：' + seen);
  });

  await at(`手機：從網址直接打開某一項 → 不先經過圖示頁；返回 → 圖示頁 → 首頁（${how}）`, async () => {
    const m = makeManifest({ id: 'demo-pd', ns: 'demopd', requires: ['demopd.read'], views: vtViews(4), body: { mount: async () => undefined } });
    const { appEl, hash } = await phoneCase(m, '#/demo-pd/v3?q=1');
    const back = async () => { if (how === '左上角返回') dispatchClick(mBack(appEl)); else fakeWindow.history.back(); await flush(); };
    assert.equal(hash(), '#/demo-pd/v3?q=1');
    assert.equal(icMenu(appEl), null);
    assert.equal(mTitle(appEl).textContent, '分頁三');
    await back(); assert.equal(hash(), '#/demo-pd'); assert.equal(icItems(appEl).length, 4);
    await back(); assert.equal(hash(), '#/home');
  });
}

await at('手機：圖示頁只列有權限的；權限少到剩兩項就沒有圖示頁', async () => {
  const views = vtViews(4).map((v, i) => (i < 2 ? v : { ...v, requires: ['demopr.admin'] }));
  const m = makeManifest({ id: 'demo-pr', ns: 'demopr', requires: ['demopr.read'], views, body: { mount: async () => undefined } });
  const { appEl, hash } = await phoneCase(m, '#/demo-pr');
  assert.equal(hash(), '#/demo-pr/v1');
  assert.equal(icMenu(appEl), null);
  assert.equal(vtTabs(appEl).length, 2);
});

await at('手機：沒權限的項目 → 說「沒有權限」回首頁', async () => {
  const views = vtViews(4).map((v, i) => (i < 3 ? v : { ...v, requires: ['demopn.admin'] }));
  const m = makeManifest({ id: 'demo-pn', ns: 'demopn', requires: ['demopn.read'], views, body: { mount: async () => undefined } });
  const { hash } = await phoneCase(m, '#/demo-pn/v4');
  assert.equal(hash(), '#/home');
  assertLatestToast('沒有權限', 'warn');
});

await at('手機：從某一項回圖示頁再點同一項，畫面還在（不重新掛載、不重畫）；點另一項才通知模組', async () => {
  let mounts = 0; const routed = [];
  const m = makeManifest({ id: 'demo-pk', ns: 'demopk', requires: ['demopk.read'], views: vtViews(4), body: { mount: async (el) => { mounts++; el.appendChild(fakeDocument.createElement('form')); }, onRoute: (c) => routed.push(c.viewId) } });
  const { appEl } = await phoneCase(m, '#/demo-pk/v1');
  const form = findDescendant(appEl, (x) => x.tagName && x.tagName.toLowerCase() === 'form');
  dispatchClick(mBack(appEl)); await flush();
  dispatchClick(icItems(appEl)[0]); await flush();
  assert.equal(findDescendant(appEl, (x) => x.tagName && x.tagName.toLowerCase() === 'form'), form);
  assert.deepEqual([mounts, routed], [1, []]);
  dispatchClick(mBack(appEl)); await flush();
  dispatchClick(icItems(appEl)[1]); await flush();
  assert.deepEqual([mounts, routed], [1, ['v2']]);
});

const dynCase = async (startHash, extra) => {
  const cap = { mounts: 0, routed: [] };
  const m = { ...makeManifest({ id: 'demo-dy', ns: 'demody', name: '動態功能', requires: ['demody.read'], dynamicTabs: true, views: [{ id: 'main', name: '主頁', requires: [] }], body: { mount: async (el, ctx) => { cap.mounts++; cap.ctx = ctx; cap.el = el; }, onRoute: (c) => cap.routed.push(c.viewId) } }), ...(extra || {}) };
  return { cap, m, ...(await phoneCase(m, startHash)) };
};
const tabsOf = (n) => vtNames.slice(0, n).map((x, i) => ({ id: 'd' + (i + 1), name: '項目' + x, badge: i === 1 ? 7 : 0 }));
const hostBehind = (cap) => cap.el.classList.contains('m-behind');

await at('手機（嵌入頁）：先顯示載入中、看得到嵌入頁；項目來了變圖示頁（帶數字、連結在下方）；嵌入頁自己回報分頁不會把人拉走', async () => {
  const { cap, appEl, hash, st } = await dynCase('#/demo-dy', { tabLink: LINK });
  assert.equal(cap.mounts, 1, '要先載入才知道有哪些項目');
  assert.ok(findDescendant(appEl, (x) => x.getAttribute && x.getAttribute('data-role') === 'menu-wait'), '顯示載入中');
  assert.ok(!hostBehind(cap), '等的時候不蓋住嵌入頁：選門市、登入失敗馬上看得到'); assert.equal(icMenu(appEl), null);
  cap.ctx.tabs(tabsOf(4)); await flush();
  assert.ok(hostBehind(cap), '有項目了 → 嵌入頁退到背景');
  assert.deepEqual(icItems(appEl).map((x) => x.getAttribute('data-view')), ['d1', 'd2', 'd3', 'd4']);
  assert.equal(findDescendant(icItems(appEl)[1], (x) => x.classList && x.classList.contains('badge')).textContent, '7');
  const link = findDescendant(icMenu(appEl), (x) => x.getAttribute && x.getAttribute('href') === LINK.href);
  assert.ok(link, '連結在圖示頁下方'); assert.equal(link.getAttribute('target'), '_blank');
  assert.equal(vtNav(appEl).children.length, 0);
  const len = st.list.length;
  cap.ctx.nav('d1'); await flush();
  assert.equal(hash(), '#/demo-dy', '停在圖示頁'); assert.equal(st.list.length, len);
  dispatchClick(icItems(appEl)[2]); await flush();
  assert.equal(hash(), '#/demo-dy/d3'); assert.ok(!hostBehind(cap)); assert.deepEqual(cap.routed, ['d3']);
  assert.equal(mTitle(appEl).textContent, '項目三');
  cap.ctx.nav('d1'); await flush();
  assert.equal(hash(), '#/demo-dy/d3', '晚到的「我在 d1」不跟著跑'); assert.deepEqual(cap.routed, ['d3', 'd3'], '再請它去一次');
  cap.ctx.nav('d3'); cap.ctx.nav('d2'); await flush();
  assert.equal(hash(), '#/demo-dy/d2', '人在嵌入頁裡自己換分頁就跟上'); assert.equal(st.list.length, len + 1, '不疊歷史');
  dispatchClick(mBack(appEl)); await flush();
  assert.equal(hash(), '#/demo-dy'); assert.ok(hostBehind(cap)); assert.equal(cap.mounts, 1, '嵌入頁沒有重新載入');
});

await at('手機（嵌入頁）：只有兩項 → 直接顯示、上方切換＋連結；返回直接回殼頁面', async () => {
  const { cap, appEl, hash } = await dynCase('#/demo-dy', { tabLink: LINK });
  cap.ctx.tabs(tabsOf(2)); cap.ctx.nav('d1'); await flush();
  assert.equal(icMenu(appEl), null); assert.ok(!hostBehind(cap));
  assert.equal(hash(), '#/demo-dy/d1');
  assert.equal(vtTabs(appEl).length, 2); assert.ok(vtLink(appEl));
  assert.equal(mTitle(appEl).textContent, '動態功能');
  dispatchClick(mBack(appEl)); await flush();
  assert.equal(hash(), '#/home');
});

await at('手機（嵌入頁）：換店後項目變少 → 圖示頁跟著更新；剩兩項就不再有圖示頁；變回三項以上又補回來', async () => {
  const { cap, appEl, hash } = await dynCase('#/demo-dy');
  cap.ctx.tabs(tabsOf(5)); await flush();
  assert.equal(icItems(appEl).length, 5);
  cap.ctx.tabs(tabsOf(3)); await flush();
  assert.equal(icItems(appEl).length, 3);
  dispatchClick(icItems(appEl)[0]); await flush();
  cap.ctx.tabs(tabsOf(2)); await flush();
  assert.equal(vtTabs(appEl).length, 2);
  cap.ctx.tabs(tabsOf(4)); await flush();
  dispatchClick(mBack(appEl)); await flush();
  assert.equal(hash(), '#/demo-dy'); assert.equal(icItems(appEl).length, 4);
  dispatchClick(mBack(appEl)); await flush();
  assert.equal(hash(), '#/home');
});

await at('手機（嵌入頁）：嵌入頁自己疊了歷史，左上角返回與返回手勢都還是 某一項 → 圖示頁 → 首頁', async () => {
  for (const how of ['左上角', '手勢']) {
    const { cap, appEl, st, hash } = await dynCase('#/demo-dy');
    const back = async () => { if (how === '左上角') dispatchClick(mBack(appEl)); else fakeWindow.history.back(); await flush(20); };
    cap.ctx.tabs(tabsOf(4)); await flush();
    dispatchClick(icItems(appEl)[1]); await flush();
    st.framePush(); st.framePush();
    cap.ctx.tabs(tabsOf(4)); await flush();   // 嵌入頁換頁會送訊息
    await back(); assert.equal(hash(), '#/demo-dy', how); assert.equal(icItems(appEl).length, 4, how);
    await back(); assert.equal(hash(), '#/home', how);
  }
});

await at('手機（嵌入頁）：往回退的途中嵌入頁回報換了分頁，不會打斷返回', async () => {
  const { cap, appEl, st, hash } = await dynCase('#/demo-dy');
  cap.ctx.tabs(tabsOf(4)); await flush();
  dispatchClick(icItems(appEl)[1]); await flush();
  st.fixedLen = st.list.length;
  st.framePush(); st.framePush();   // 殼看不出來多了兩筆 → 返回要分幾次
  dispatchClick(mBack(appEl)); await flush();
  cap.ctx.nav('d1');
  await new Promise((r) => setTimeout(r, 1600)); await flush();
  assert.equal(hash(), '#/demo-dy'); assert.equal(icItems(appEl).length, 4);
});

await at('手機（嵌入頁）：等不到項目 → 8 秒後收起「載入中」，只剩嵌入頁原本的畫面；之後項目來了換回圖示頁', async () => {
  const timers = installFakeLongTimers();
  try {
    const { cap, appEl } = await dynCase('#/demo-dy', { tabLink: LINK });
    const wait = findDescendant(appEl, (x) => x.getAttribute && x.getAttribute('data-role') === 'menu-wait');
    assert.ok(!hostBehind(cap)); assert.ok(!wait.hidden);
    await timers.advance(8100);
    assert.ok(!hostBehind(cap), '嵌入頁還在前面'); assert.equal(wait.hidden, true);
    assert.ok(vtLink(appEl), '連結改放上方，看得到');
    cap.ctx.tabs(tabsOf(4)); await flush();
    assert.ok(hostBehind(cap)); assert.equal(icItems(appEl).length, 4);
  } finally { timers.restore(); }
});

await at('手機（嵌入頁）：送來空清單（要選門市、登入失敗）→ 嵌入頁一直看得到，「載入中」很快收起來', async () => {
  const timers = installFakeLongTimers();
  try {
    const { cap, appEl } = await dynCase('#/demo-dy');
    cap.ctx.tabs([]); await flush();
    await timers.advance(1600);
    const wait = findDescendant(appEl, (x) => x.getAttribute && x.getAttribute('data-role') === 'menu-wait');
    assert.ok(!hostBehind(cap)); assert.ok(!wait.hidden, '第一次空的多半是正在連線，再等一下');
    cap.ctx.tabs([]); await flush();
    await timers.advance(1600);
    assert.ok(!hostBehind(cap)); assert.equal(wait.hidden, true);
  } finally { timers.restore(); }
});

await at('手機：圖示頁轉成電腦寬度 → 那個功能的畫面（分頁列回來）；轉回手機 → 還是圖示頁，歷史不多一筆，返回到原本的殼頁面', async () => {
  const m = makeManifest({ id: 'demo-rt', ns: 'demort', requires: ['demort.read'], views: vtViews(4), body: { mount: async () => undefined } });
  const { appEl, st, hash } = await phoneCase(m, '#/demo-rt');
  assert.equal(icItems(appEl).length, 4);
  const len = st.list.length;
  for (let round = 0; round < 2; round++) {
    st.rotate(false); await flush();
    assert.equal(icMenu(appEl), null); assert.equal(vtTabs(appEl).length, 4);
    st.rotate(true); await flush();
    assert.equal(icItems(appEl).length, 4, '轉回手機停在圖示頁'); assert.equal(vtTabs(appEl).length, 0);
    assert.equal(hash(), '#/demo-rt');
    assert.equal(st.list.length, len, '歷史沒有變多');
  }
  dispatchClick(mBack(appEl)); await flush();
  assert.equal(hash(), '#/home');
});

await at('手機：停在某一項時轉成電腦寬度再轉回 → 仍在那一項，歷史不多一筆；返回依序到圖示頁、殼頁面', async () => {
  const m = makeManifest({ id: 'demo-ri', ns: 'demori', requires: ['demori.read'], views: vtViews(4), body: { mount: async () => undefined } });
  const { appEl, st, hash } = await phoneCase(m, '#/demo-ri');
  dispatchClick(icItems(appEl)[2]); await flush();
  const at2 = hash(); const len = st.list.length;
  assert.notEqual(at2, '#/demo-ri');
  st.rotate(false); await flush();
  st.rotate(true); await flush();
  assert.equal(hash(), at2); assert.equal(icMenu(appEl), null);
  assert.equal(st.list.length, len);
  dispatchClick(mBack(appEl)); await flush();
  assert.equal(hash(), '#/demo-ri'); assert.equal(icItems(appEl).length, 4);
  dispatchClick(mBack(appEl)); await flush();
  assert.equal(hash(), '#/home');
});

await at('手機：從「待處理」切到「我」，標題不會黏成「待處理＋姓名」（2026-12-23）', async () => {
  const m = makeManifest({ id: 'demo-ti', ns: 'demoti', requires: ['demoti.read'], views: vtViews(1), body: { mount: async () => undefined } });
  const { appEl } = await phoneCase(m, '');
  dispatchClick(mTab(appEl, 'todo')); await flush();
  assert.equal(mTitle(appEl).textContent, '待處理');
  dispatchClick(mTab(appEl, 'account')); await flush();
  assert.equal(mTitle(appEl).textContent, '', '用 textContent 寫的字已清掉');
  assert.equal(mTitle(appEl).children[0].textContent, '測試員');
});

// ============================================================
// 2026-12-24 有功能讀不到時，不可以再寫綠色的「目前沒有你要處理的事」（新外觀首頁＋「待處理」頁）
// ============================================================

const FT_OK = '目前沒有你要處理的事';
const FT_FAIL = '有功能暫時讀不到，其他沒有你要處理的事';
const FT_SEG = '這一段沒有要處理的事';
const FT_SEG_FAIL = '有功能暫時讀不到，這一段其他沒有要處理的事';

/** 開一個情境：bodies＝{ 模組代號: 模組本體 }；muted＝這個帳號關掉提醒的模組代號 */
async function ftOpen(bodies, { hash, muted, oldUi, mobile, before, noPerm = [] } = {}) {
  await resetGlobalState();
  if (!oldUi) fakeDocument.documentElement.setAttribute('data-ui', 'new');   // 舊外觀（?ui=old）＝沒有 data-ui
  if (mobile) fakeWindow.matchMedia = () => ({ matches: true, addEventListener() {} });
  const perms = [];
  for (const [id, body] of Object.entries(bodies)) {
    const ns = id.replace(/-/g, '');
    const { __entry, __open, __keep, __views, __dyn, __manifest, ...hooks } = body;   // __entry＝換掉 manifest.entry（模擬本體載入失敗、沒有本體、一直載不完）
    const manifest = makeManifest({ id, ns, requires: [`${ns}.read`], views: __views || [{ id: 'overview', name: '總覽', requires: [] }], dynamicTabs: __dyn, body: { mount: async () => undefined, ...hooks } });
    if (__entry) manifest.entry = __entry;
    if (__open) manifest.openHooks = __open;
    if (__keep) manifest.keepAlive = __keep;
    Object.assign(manifest, __manifest);
    MODULES.push({ load: () => Promise.resolve({ default: manifest }) });
    if (!noPerm.includes(id)) perms.push(...manifest.requires);
  }
  const uid = `uft${caseCounter + 1}`;
  if (muted) {
    fakeWindow.localStorage = localStorage;   // 殼從 window.localStorage 讀提醒開關
    localStorage.setItem(`dzy.u.${uid}.alert_off`, JSON.stringify(muted));
  }
  seedSession({ id: uid, name: '虛構同仁', role: 'manager', node: '' }, perms);
  if (before) before();   // 手機情境：開機前把假 window 換成手機
  if (hash) fakeWindow.location.hash = hash;
  await freshShellImport();
  await flush(20);
  return getAppEl();
}

/** 清單區（首頁左欄／待處理清單）裡的那句空清單文字與樣式、其他說明行 */
function ftList(appEl) {
  const box = findDescendant(appEl, (n) => n.getAttribute && n.getAttribute('data-role') === 'm-todo');
  assert.ok(box, '找得到清單區');
  const pick = (cls) => findAllDescendants(box, (n) => n.classList && n.classList.contains(cls));
  const hero = (role) => findDescendant(appEl, (n) => n.getAttribute && n.getAttribute('data-role') === role);
  if (hero('home-title')) {
    // 手機版 A 版首頁沒有清單裡那一行：同一句寫在深藍第一句，讀取中／讀不到的件數寫在下面小字。
    // 這個版面沒有綠色樣式，第二欄只代表「這句是不是寫沒有事」。
    const title = hero('home-title').textContent;
    const notes = (hero('home-sub').textContent.match(/還有 \d+ 個功能讀取中|\d+ 個功能暫時讀不到/g) || []).map((x) => (x.startsWith('還有') ? `${x}…` : x));
    return { empty: pick('m-row').length ? [] : [[title, title === FT_OK]], notes };
  }
  return { empty: pick('m-empty').map((n) => [n.textContent, n.classList.contains('ok')]), notes: pick('m-note').map((n) => n.textContent) };
}

async function ftClick(appEl, pred) {
  const b = findDescendant(appEl, (n) => n.getAttribute && pred(n));
  assert.ok(b, '找得到要點的按鈕');
  b.dispatchEvent({ type: 'click', target: b, bubbles: true });
  await flush(20);
}
const ftSeg = (appEl, id) => ftClick(appEl, (n) => n.getAttribute('data-hn-seg') === id);
const ftRetry = (appEl, id) => ftClick(appEl, (n) => n.getAttribute('data-hn-retry') === id);
const ftBoom = () => { throw new Error('讀不到（測試）'); };
const ftNever = () => new Promise(() => {});

await at('首頁：沒有待辦且全部讀得到 → 綠色原文；關掉提醒、alerts() 回 undefined 都不算讀不到', async () => {
  const appEl = await ftOpen({
    'ft-empty': { alerts: async () => [] },
    'ft-none': { alerts: async () => undefined },
    'ft-muted': { alerts: ftBoom, badge: ftBoom }
  }, { muted: ['ft-muted'] });
  assert.ok(findDescendant(appEl, (n) => n.getAttribute && n.getAttribute('data-role') === 'muted-hint'), '關掉提醒有生效');
  assert.deepEqual(ftList(appEl).empty, [[FT_OK, true]]);
});

await at('首頁：沒有待辦但有功能讀不到（alerts 拋錯）→ 中性樣式新文字', async () => {
  const appEl = await ftOpen({ 'ft-empty': { alerts: async () => [] }, 'ft-bad': { alerts: ftBoom } });
  assert.deepEqual(ftList(appEl).empty, [[FT_FAIL, false]]);
});

await at('首頁：只靠 badge 的功能 badge 拋錯（失敗卡）→ 中性樣式新文字', async () => {
  const appEl = await ftOpen({ 'ft-badge': { badge: ftBoom } });
  assert.deepEqual(ftList(appEl).empty, [[FT_FAIL, false]]);
});

await at('首頁：有功能讀不到但還有功能讀取中 → 照舊「讀取中…」', async () => {
  const appEl = await ftOpen({ 'ft-bad': { alerts: ftBoom }, 'ft-slow': { alerts: ftNever } });
  assert.deepEqual(ftList(appEl).empty, [['讀取中…', false]]);
});

await at('首頁：有待辦列時有功能讀不到 → 全部篩選不出現那句；切到沒東西的段用「這一段」的讀不到版本', async () => {
  const appEl = await ftOpen({ 'ft-row': { alerts: async () => [{ level: 'warn', text: '虛構待辦' }] }, 'ft-bad': { alerts: ftBoom } });
  assert.deepEqual(ftList(appEl).empty, []);
  await ftSeg(appEl, 'overdue');
  assert.deepEqual(ftList(appEl).empty, [[FT_SEG_FAIL, false]]);
  await ftSeg(appEl, 'week');
  assert.deepEqual(ftList(appEl).empty, []);
});

await at('首頁：有待辦列、全部讀得到 → 沒東西的段照舊原文', async () => {
  const appEl = await ftOpen({ 'ft-row': { alerts: async () => [{ level: 'warn', text: '虛構待辦' }] } });
  await ftSeg(appEl, 'today');
  assert.deepEqual(ftList(appEl).empty, [[FT_SEG, false]]);
});

await at('首頁：沒有任何待辦列時按篩選鈕，讀不到仍是讀不到版本', async () => {
  const appEl = await ftOpen({ 'ft-bad': { alerts: ftBoom } });
  await ftSeg(appEl, 'today');
  assert.deepEqual(ftList(appEl).empty, [[FT_FAIL, false]]);
});

await at('首頁「再讀一次」：讀取中 → 恢復就回綠色原文；又失敗維持中性文字', async () => {
  let release;
  let calls = 0;
  const appEl = await ftOpen({ 'ft-flaky': { alerts: () => {
    calls += 1;
    if (calls === 1) return ftBoom();
    return new Promise((res, rej) => { release = { res, rej }; });
  } } });
  assert.deepEqual(ftList(appEl).empty, [[FT_FAIL, false]]);
  await ftRetry(appEl, 'ft-flaky');
  assert.deepEqual(ftList(appEl).empty, [['讀取中…', false]]);
  release.rej(new Error('又失敗'));
  await flush(20);
  assert.deepEqual(ftList(appEl).empty, [[FT_FAIL, false]]);
  await ftRetry(appEl, 'ft-flaky');
  release.res([]);
  await flush(20);
  assert.deepEqual(ftList(appEl).empty, [[FT_OK, true]]);
});

await at('待處理頁：沒有待辦但讀不到 → 中性新文字，不再另外重複一行「N 個功能暫時讀不到」', async () => {
  const appEl = await ftOpen({ 'ft-empty': { alerts: async () => [] }, 'ft-bad': { alerts: ftBoom } }, { hash: '#/todo' });
  assert.deepEqual(ftList(appEl), { empty: [[FT_FAIL, false]], notes: [] });
});

await at('待處理頁：只靠 badge 的功能讀不到（首頁有失敗卡）→ 同樣是中性新文字', async () => {
  const appEl = await ftOpen({ 'ft-badge': { badge: ftBoom } }, { hash: '#/todo' });
  assert.deepEqual(ftList(appEl), { empty: [[FT_FAIL, false]], notes: [] });
});

await at('待處理頁：全部讀得到＝綠色原文；有功能讀取中＝「讀取中…」＋原本的讀不到行', async () => {
  let appEl = await ftOpen({ 'ft-empty': { alerts: async () => [] } }, { hash: '#/todo' });
  assert.deepEqual(ftList(appEl), { empty: [[FT_OK, true]], notes: [] });
  appEl = await ftOpen({ 'ft-bad': { alerts: ftBoom }, 'ft-slow': { alerts: ftNever } }, { hash: '#/todo' });
  assert.deepEqual(ftList(appEl), { empty: [['讀取中…', false]], notes: ['1 個功能暫時讀不到'] });
});

await at('待處理頁：有待辦列時讀不到 → 畫面照舊（沒有空清單那句，保留「N 個功能暫時讀不到」）', async () => {
  const appEl = await ftOpen({ 'ft-row': { alerts: async () => [{ level: 'warn', text: '虛構待辦' }] }, 'ft-bad': { alerts: ftBoom } }, { hash: '#/todo' });
  assert.deepEqual(ftList(appEl), { empty: [], notes: ['1 個功能暫時讀不到'] });
});

// ---- 手機版 A 版：深藍那一句與「待處理」頁的三種狀態（2026-12-24，跟上面電腦版同一份 emptyState） ----

const ftPhone = async (bodies, hash) => {
  let st;
  const appEl = await ftOpen(bodies, { before: () => { st = makePhone(hash || ''); } });
  const byRole = (r) => findDescendant(appEl, (n) => n.getAttribute && n.getAttribute('data-role') === r);
  return { appEl, st, title: () => byRole('home-title').textContent, sub: () => byRole('home-sub').textContent };
};
const ftCount = (appEl, re) => findAllDescendants(appEl, (n) => n.children.length === 0 && re.test(String(n.textContent))).length;

await at('手機首頁第一句：沒有待辦且全部讀得到 → 「目前沒有你要處理的事」', async () => {
  const p = await ftPhone({ 'ft-empty': { alerts: async () => [] } });
  assert.equal(p.title(), FT_OK);
});

await at('手機首頁第一句：沒有待辦但有功能讀不到 → 不寫「沒有事」，寫讀不到版本，小字不重複', async () => {
  for (const bad of [{ alerts: ftBoom }, { badge: ftBoom }]) {
    const p = await ftPhone({ 'ft-empty': { alerts: async () => [] }, 'ft-bad': bad });
    assert.equal(p.title(), FT_FAIL);
    assert.doesNotMatch(p.sub(), /讀不到/);
    assert.equal(ftCount(p.appEl, /^目前沒有你要處理的事$/), 0, '畫面上任何地方都沒有「沒有事」');
  }
});

await at('手機首頁第一句：讀取中（就算已經有功能讀不到）→ 「讀取中…」', async () => {
  const p = await ftPhone({ 'ft-bad': { alerts: ftBoom }, 'ft-slow': { alerts: ftNever } });
  assert.equal(p.title(), '讀取中…');
  assert.equal(ftCount(p.appEl, /^(目前|有功能暫時讀不到，其他)沒有你要處理的事$/), 0, '讀取中不能寫出任何一句「沒有事」');
});

await at('手機首頁：有待辦時照舊「還有 N 件」，讀不到的提示在小字裡一次', async () => {
  const p = await ftPhone({ 'ft-row': { alerts: async () => [{ level: 'warn', text: '虛構待辦' }] }, 'ft-bad': { alerts: ftBoom } });
  assert.equal(p.title(), '還有 1 件事要處理');
  assert.equal(p.sub().split('1 個功能暫時讀不到').length, 2);
});

await at('手機「待處理」頁：沒有待辦但讀不到（含只靠 badge 的功能）→ 中性讀不到版本，不再多一行', async () => {
  for (const bad of [{ alerts: ftBoom }, { badge: ftBoom }]) {
    const p = await ftPhone({ 'ft-bad': bad }, '#/todo');
    assert.deepEqual(ftList(p.appEl), { empty: [[FT_FAIL, false]], notes: [] });
  }
});

await at('首頁：篩到空的段、有功能讀不到但還有功能讀取中 → 照舊「這一段沒有要處理的事」，讀完才換讀不到版本', async () => {
  let release;
  const appEl = await ftOpen({
    'ft-row': { alerts: async () => [{ level: 'warn', text: '虛構待辦' }] },
    'ft-bad': { alerts: ftBoom },
    'ft-slow': { alerts: () => new Promise((res) => { release = res; }) }
  });
  await ftSeg(appEl, 'overdue');
  assert.deepEqual(ftList(appEl).empty, [[FT_SEG, false]]);
  release([]);
  await flush(20);
  assert.deepEqual(ftList(appEl).empty, [[FT_SEG_FAIL, false]]);
});

// 舊外觀（?ui=old）：只靠 badge() 的功能讀不到，也不能寫綠色的「沒有事」
for (const [where, opts] of [['待處理頁', { hash: '#/todo' }], ['手機首頁', { mobile: true }]]) {
  await at(`舊外觀${where}：只靠 badge 的功能讀不到、沒有待辦 → 中性新文字，不加「N 個功能暫時讀不到」`, async () => {
    const appEl = await ftOpen({ 'ft-empty': { alerts: async () => [] }, 'ft-badge': { badge: ftBoom } }, { ...opts, oldUi: true });
    assert.equal(fakeDocument.documentElement.getAttribute('data-ui'), null);
    assert.deepEqual(ftList(appEl), { empty: [[FT_FAIL, false]], notes: [] });
  });

  await at(`舊外觀${where}：全部讀得到 → 綠色原文`, async () => {
    const appEl = await ftOpen({ 'ft-empty': { alerts: async () => [] }, 'ft-badge': { badge: async () => 0 } }, { ...opts, oldUi: true });
    assert.deepEqual(ftList(appEl), { empty: [[FT_OK, true]], notes: [] });
  });

  await at(`舊外觀${where}：有待辦列時只靠 badge 的功能讀不到 → 畫面照舊（沒有空清單那句、不加說明行）`, async () => {
    const appEl = await ftOpen({ 'ft-row': { alerts: async () => [{ level: 'warn', text: '虛構待辦' }] }, 'ft-badge': { badge: ftBoom } }, { ...opts, oldUi: true });
    // A 版手機首頁例外（主線是「不加說明行」）：讀不到的功能要看得到提示，寫在深藍底小字一次
    assert.deepEqual(ftList(appEl), { empty: [], notes: opts.mobile ? ['1 個功能暫時讀不到'] : [] });
  });
}

// ============================================================
// 2026-12-24 模組本體載入失敗／沒有本體：舊外觀也要留下紀錄，不能一直「讀取中…」
// ============================================================

/** 本體載入失敗；sw.broken 改成 false 後再載就成功（模擬重新載入恢復） */
function ftBroken(hooks = { alerts: async () => [] }) {
  const sw = { broken: true };
  return { sw, body: { __entry: () => (sw.broken
    ? Promise.reject(new Error('本體載入失敗（測試）'))
    : Promise.resolve({ default: { mount: async () => undefined, ...hooks } })) } };
}
const ftNoBody = { __entry: () => Promise.resolve({}) };
const ftHanging = { __entry: ftNever };
const ftRowBody = { alerts: async () => [{ level: 'warn', text: '虛構待辦' }] };
async function ftGo(hash) {
  fakeWindow.location.hash = hash;
  await flush(20);
}

for (const [where, opts, back] of [
  ['舊外觀手機首頁', { mobile: true, oldUi: true }, '#/home'],
  ['舊外觀待處理頁', { hash: '#/todo', oldUi: true }, '#/todo'],
  ['新外觀待處理頁', { hash: '#/todo' }, '#/todo']
]) {
  await at(`${where}：本體載入失敗、沒有其他待辦 → 讀不到，不是讀取中`, async () => {
    const appEl = await ftOpen({ 'ft-empty': { alerts: async () => [] }, 'ft-load': ftBroken().body }, opts);
    assert.deepEqual(ftList(appEl), { empty: [[FT_FAIL, false]], notes: [] });
  });

  await at(`${where}：本體載入失敗、有其他待辦 → 「1 個功能暫時讀不到」`, async () => {
    const appEl = await ftOpen({ 'ft-row': ftRowBody, 'ft-load': ftBroken().body }, opts);
    assert.deepEqual(ftList(appEl), { empty: [], notes: ['1 個功能暫時讀不到'] });
  });

  await at(`${where}：沒有本體 → 不算失敗、也不卡讀取中`, async () => {
    let appEl = await ftOpen({ 'ft-empty': { alerts: async () => [] }, 'ft-nobody': ftNoBody }, opts);
    assert.deepEqual(ftList(appEl), { empty: [[FT_OK, true]], notes: [] });
    appEl = await ftOpen({ 'ft-row': ftRowBody, 'ft-nobody': ftNoBody }, opts);
    assert.deepEqual(ftList(appEl), { empty: [], notes: [] });
  });

  await at(`${where}：本體還在載入 → 照舊讀取中`, async () => {
    let appEl = await ftOpen({ 'ft-empty': { alerts: async () => [] }, 'ft-hang': ftHanging }, opts);
    assert.deepEqual(ftList(appEl), { empty: [['讀取中…', false]], notes: [] });
    appEl = await ftOpen({ 'ft-row': ftRowBody, 'ft-hang': ftHanging }, opts);
    assert.deepEqual(ftList(appEl), { empty: [], notes: ['還有 1 個功能讀取中…'] });
  });

  await at(`${where}：載入失敗後重新載入成功 → 恢復正常`, async () => {
    const broken = ftBroken();
    const appEl = await ftOpen({ 'ft-load': broken.body }, opts);
    assert.deepEqual(ftList(appEl), { empty: [[FT_FAIL, false]], notes: [] });
    broken.sw.broken = false;
    await ftGo('#/account');
    await ftGo(back);
    assert.deepEqual(ftList(appEl), { empty: [[FT_OK, true]], notes: [] });
  });
}

/** 電腦版首頁某個功能卡裡的字 */
function ftCard(appEl, id) {
  const list = findDescendant(appEl, (n) => n.getAttribute && n.getAttribute('data-role') === 'alert-list' && n.getAttribute('data-module') === id);
  assert.ok(list, '找得到功能卡');
  return findAllDescendants(list, (n) => n.classList && (n.classList.contains('tx') || n.classList.contains('todo-empty'))).map((n) => n.textContent);
}

await at('舊外觀電腦版首頁卡片：載入失敗＝暫時讀不到、沒有本體＝模組說明（不停在讀取中）、還在載＝讀取中', async () => {
  const appEl = await ftOpen({ 'ft-load': ftBroken().body, 'ft-nobody': ftNoBody, 'ft-hang': ftHanging }, { oldUi: true });
  assert.deepEqual(ftCard(appEl, 'ft-load'), ['暫時讀不到']);
  assert.deepEqual(ftCard(appEl, 'ft-nobody'), ['示範描述']);
  assert.deepEqual(ftCard(appEl, 'ft-hang'), ['讀取中…']);
});

for (const [kind, settle] of [
  ['載入失敗', (p) => p.rej(new Error('本體載入失敗（測試）'))],
  ['沒有本體', (p) => p.res({})]
]) {
  await at(`登出後本體才回來（${kind}）→ 不寫入紀錄`, async () => {
    let first = null;
    const entry = () => (first ? ftNever() : new Promise((res, rej) => { first = { res, rej }; }));
    const appEl = await ftOpen({ 'ft-late': { __entry: entry } }, { oldUi: true });
    assert.ok(first, '本體正在載入');
    __setTransport(async () => ({ ok: true, data: {} }));
    await authLogout();   // 只清登入身分、不走殼的 doLogout（它最後會整份清掉，看不出中間有沒有寫）
    settle(first);
    await flush(20);
    seedSession({ id: 'uft-again', name: '虛構同仁', role: 'manager', node: '' }, ['ftlate.read']);
    await authRestore();
    await ftGo('#/todo');
    assert.deepEqual(ftList(appEl), { empty: [['讀取中…', false]], notes: [] });
  });
}

// ============================================================
// 手機：開著對話框時按返回手勢（2026-12-24；docs/mobile-v2/spec.md「對話框」）
// ============================================================

const dlgUi = await import('../platform/ui.js');
const dlgCount = () => findAllDescendants(fakeDocument.body, (n) => n.classList && n.classList.contains('dialog-overlay')).length;
const dlgOpen = () => dlgUi.dialog({ body: '確定嗎', actions: [{ label: '確定', value: true }] });
const backGesture = async () => { fakeWindow.history.back(); await flush(20); };
const dlgModule = (extra) => makeManifest({ id: 'demo-dg', ns: 'demodg', requires: ['demodg.read'], views: vtViews(4), body: { mount: async () => undefined, onRoute() {} }, ...extra });

await at('手機：某一項上開對話框，返回手勢只關對話框（回 null）、人留在原頁；再返回才是圖示頁 → 首頁', async () => {
  const { appEl, hash } = await phoneCase(dlgModule(), '#/demo-dg/v2');
  let got = 'open';
  dlgOpen().then((v) => { got = v; });
  await backGesture();
  assert.equal(got, null);
  assert.equal(dlgCount(), 0);
  assert.equal(hash(), '#/demo-dg/v2');
  assert.equal(mTitle(appEl).textContent, '分頁二');
  await backGesture(); assert.equal(hash(), '#/demo-dg'); assert.equal(icItems(appEl).length, 4);
  await backGesture(); assert.equal(hash(), '#/home');
});

await at('手機：疊兩個對話框，一次返回只關最上面那個', async () => {
  const { hash } = await phoneCase(dlgModule(), '#/demo-dg/v2');
  dlgOpen(); dlgOpen();
  await backGesture(); assert.equal(dlgCount(), 1); assert.equal(hash(), '#/demo-dg/v2');
  await backGesture(); assert.equal(dlgCount(), 0); assert.equal(hash(), '#/demo-dg/v2');
  await backGesture(); assert.equal(hash(), '#/demo-dg');
});

await at('手機：最前面那一頁的對話框，返回也只關對話框；之後底部四格照常、按鈕關掉的不留多一次返回', async () => {
  const { appEl, st, hash } = await phoneCase(dlgModule(), '#/home');
  dlgOpen();
  assert.equal(st.i, 1, '底下墊了一筆');
  await backGesture();
  assert.equal(dlgCount(), 0); assert.equal(hash(), '#/home'); assert.equal(st.i, 1);
  const p = dlgOpen(); p.close(null);
  assert.equal(st.list.length, 2, '不重複墊');
  await backGesture();
  assert.equal(st.i, 0, '墊的那一筆退回時直接再往外退（前面沒有紀錄就停在首頁）');
  dispatchClick(mTab(appEl, 'apps')); await flush();
  assert.equal(hash(), '#/apps');
});

await at('手機：關對話框後接著換頁（模組等到 null 才 ctx.nav 之類），歷史先回原位再換', async () => {
  const { appEl, hash } = await phoneCase(dlgModule(), '#/demo-dg/v2');
  dlgOpen().then(() => { fakeWindow.location.hash = '#/demo-dg/v3'; });
  await backGesture();
  assert.equal(hash(), '#/demo-dg/v3');
  assert.equal(mTitle(appEl).textContent, '分頁三');
  await backGesture(); assert.equal(hash(), '#/demo-dg');
});

await at('手機：開著對話框連續快按兩次返回不會卡住，之後底部四格能導頁', async () => {
  const { appEl, hash } = await phoneCase(dlgModule(), '#/demo-dg/v2');
  dlgOpen();
  fakeWindow.history.back(); fakeWindow.history.back();
  await new Promise((r) => setTimeout(r, 1500)); await flush(20);
  assert.equal(dlgCount(), 0);
  assert.equal(hash(), '#/demo-dg/v2');
  dispatchClick(mTab(appEl, 'todo')); await flush();
  assert.equal(hash(), '#/todo');
});

await at('手機：歷史走不回原本那一筆（試滿次數）也會放手，之後照常導頁', async () => {
  const { appEl, hash } = await phoneCase(dlgModule(), '#/demo-dg/v2');
  dlgOpen();
  const go = fakeWindow.history.go.bind(fakeWindow.history);
  fakeWindow.history.go = (d) => { if (d < 0) go(d); };   // 往前一律沒反應
  fakeWindow.history.back();
  await new Promise((r) => setTimeout(r, 450 * 9)); await flush(20);
  assert.equal(dlgCount(), 0);
  assert.equal(hash(), '#/demo-dg');
  dispatchClick(mTab(appEl, 'todo')); await flush();
  assert.equal(hash(), '#/todo');
});

// 2026-12-25 返回提早放棄（goSeek）：只在「確定退不回去」才提早換成上層，重試同一步不可重複計入
/** 慢手機：history.go 過了 delay 毫秒才落地；前一次還沒落地時再呼叫 go 一律沒反應（模擬瀏覽器還在處理上一次的跳轉）。落地方式與 makePhone 的 go 相同 */
function slowGo(st, delay, log) {
  const h = fakeWindow.history;
  const origReplace = h.replaceState.bind(h);
  h.replaceState = (...a) => { log.replaces.push(st.i); return origReplace(...a); };
  h.go = (d) => {
    log.goCalls.push(d);
    if (log.pending || !d) return;
    log.pending = true;
    setTimeout(() => {
      log.pending = false;
      const k = st.i + d;
      if (k < 0 || k >= st.list.length) return;
      const same = st.list[k].state === st.list[st.i].state;
      st.i = k;
      if (!same) fakeWindow.dispatchEvent(makeEvent('popstate', { bubbles: false }));
    }, delay);
  };
}
for (const delay of [600, 1100]) {
  await at(`手機：歷史很短、history.go 落地慢（${delay}ms，重試 ${delay > 900 ? 2 : 1} 次）→ 不提早換成上層，停在圖示頁、沒有多退`, async () => {
    const { appEl, st, hash } = await phoneCase(dlgModule(), '#/demo-dg/v2');
    assert.ok(st.list.length <= 3, `歷史很短（${st.list.length}）`);
    const log = { goCalls: [], replaces: [], pending: false };
    slowGo(st, delay, log);
    const before = st.i;
    dispatchClick(mBack(appEl));
    await new Promise((r) => setTimeout(r, delay + 700)); await flush(20);
    assert.deepEqual(log.replaces, [], '沒有提早 replace（backByReplace）');
    assert.equal(hash(), '#/demo-dg');
    assert.equal(st.i, before - 1, '只退了一層（沒有多退）');
    assert.equal(icItems(appEl).length, 4);
  });
}

/** 歷史滿 50 筆：嵌入頁一直疊歷史、殼補 guard，位置一路加上去；歷史照瀏覽器上限只留最後 50 筆（圖示頁與底下的殼頁面被擠掉） */
async function fullHistoryCase() {
  const c = await dynCase('#/demo-dy');
  const { cap, appEl, st } = c;
  cap.ctx.tabs(tabsOf(4)); await flush();
  dispatchClick(icItems(appEl)[1]); await flush();
  for (let k = 0; k < 40; k++) {
    st.framePush(); cap.ctx.tabs(tabsOf(4)); await flush();
    if (st.list.length > 50) { const n = st.list.length - 50; st.list.splice(0, n); st.i -= n; }
  }
  assert.equal(st.list.length, 50, '歷史滿 50 筆');
  const goCalls = []; const orig = fakeWindow.history.go.bind(fakeWindow.history);
  fakeWindow.history.go = (d) => { goCalls.push(d); orig(d); };
  return { ...c, goCalls };
}

await at('手機：歷史滿 50 筆、要退的步數超過歷史筆數 → 立即換成上層（不呼叫 history.go、不空等重試）', async () => {
  const { appEl, st, hash, goCalls } = await fullHistoryCase();
  st.list.splice(0, 3); st.i -= 3;   // 瀏覽器又多擠掉 3 筆（殼不知道）：要退的 49 筆比歷史 47 筆還多
  const t0 = Date.now();
  dispatchClick(mBack(appEl)); await flush(20);
  assert.ok(Date.now() - t0 < 300, '立即換，不等 450ms 的重試');
  assert.deepEqual(goCalls, [], '要退的步數比歷史還多，不呼叫 history.go');
  assert.equal(hash(), '#/demo-dy');
  assert.equal(icItems(appEl).length, 4, '換成圖示頁');
});

await at('手機：歷史滿 50 筆、退到最舊那一筆還沒到上層 → 落地後下一次重試就換成上層（不再空等 8 次）', async () => {
  const { appEl, hash, goCalls } = await fullHistoryCase();
  const t0 = Date.now();
  dispatchClick(mBack(appEl));
  await new Promise((r) => setTimeout(r, 700)); await flush(20);
  assert.deepEqual(goCalls, [-49], '只退了一次（49 筆退到最舊那一筆），之後直接換');
  assert.ok(Date.now() - t0 < 1200);
  assert.equal(hash(), '#/demo-dy');
  assert.equal(icItems(appEl).length, 4, '換成圖示頁');
});

await at('電腦寬度：開對話框不動歷史', async () => {
  const { st } = await phoneCase(dlgModule(), '#/demo-dg/v2');
  st.rotate(false); await flush();
  const n = st.list.length, i = st.i;
  const p = dlgOpen();
  assert.deepEqual([st.list.length, st.i], [n, i]);
  p.close(null);
});

// ============================================================
// 2026-12-24 模組本體一直不回（也不失敗）：超過時限先記「讀不到」，之後回來照常蓋掉
// ============================================================

const ENTRY_MS = 10000;
const ftUnhandled = [];
process.on('unhandledRejection', (err) => { ftUnhandled.push(err); });

/** 假計時器：只攔本體時限（ENTRY_MS）那一種，其他照走真的 */
function ftTimers() {
  const realSet = globalThis.setTimeout;
  const realClear = globalThis.clearTimeout;
  const pending = new Map();
  globalThis.setTimeout = (fn, ms, ...args) => {
    if (ms !== ENTRY_MS) return realSet(fn, ms, ...args);
    const h = { fakeTimer: true };
    pending.set(h, fn);
    return h;
  };
  globalThis.clearTimeout = (h) => {
    if (h && h.fakeTimer) pending.delete(h);
    else realClear(h);
  };
  const run = async (list) => {
    for (const [h, fn] of list) { pending.delete(h); fn(); }
    await flush(20);
  };
  return {
    count: () => pending.size,
    fire: () => run([...pending]),
    fireOldest: (n = 1) => run([...pending].slice(0, n)),
    restore() { globalThis.setTimeout = realSet; globalThis.clearTimeout = realClear; }
  };
}

function ftDeferred() {
  const d = {};
  d.promise = new Promise((res, rej) => { d.res = res; d.rej = rej; });
  return d;
}

/** 本體由測試決定何時回來；shared＝每次 entry() 回同一個未完成的請求（同一網址的 import），否則各自一個 */
function ftLate({ shared = true, hooks } = {}) {
  const s = { entries: [], alertsCalls: 0 };
  const one = shared ? ftDeferred() : null;
  s.hooks = hooks || { alerts: async () => { s.alertsCalls += 1; return [{ level: 'warn', text: '虛構待辦' }]; } };
  s.body = { __entry: () => { const d = one || ftDeferred(); s.entries.push(d); return d.promise; } };
  s.arrive = async (i = 0, h = s.hooks) => { s.entries[i].res({ default: { mount: async () => undefined, ...h } }); await flush(20); };
  s.fail = async (i = 0) => { s.entries[i].rej(new Error('本體載入失敗（測試）')); await flush(20); };
  return s;
}

/** 清單區裡各列的字（舊外觀手機首頁另外畫了藏起來的電腦版卡片，所以限定在清單區） */
const ftRowTexts = (appEl) => findAllDescendants(findDescendant(appEl, (n) => n.getAttribute && n.getAttribute('data-role') === 'm-todo'),
  (n) => n.classList && (n.classList.contains('tx') || n.classList.contains('m-t'))).map((n) => n.textContent);
const ftRowsOf = (text) => ({ rows: [text], empty: [] });
const FT_LIST_STATE = {
  loading: { rows: [], empty: [['讀取中…', false]] },
  failed: { rows: [], empty: [[FT_FAIL, false]] },
  ok: ftRowsOf('虛構待辦')
};
const FT_CARD_STATE = { loading: ['讀取中…'], failed: ['暫時讀不到'], ok: ['虛構待辦'] };
const ftListState = (appEl) => ({ rows: ftRowTexts(appEl), empty: ftList(appEl).empty });
const ftCardState = (appEl) => ftCard(appEl, 'ft-late');

const FT_VIEWS = [
  ['新外觀電腦版首頁', {}, ftListState, FT_LIST_STATE, '#/home'],
  ['新外觀手機首頁', { mobile: true }, ftListState, FT_LIST_STATE, '#/home'],
  ['舊外觀電腦版首頁卡片', { oldUi: true }, ftCardState, FT_CARD_STATE, '#/home'],
  ['舊外觀手機首頁', { mobile: true, oldUi: true }, ftListState, FT_LIST_STATE, '#/home'],
  ['新外觀待處理頁', { hash: '#/todo' }, ftListState, FT_LIST_STATE, '#/todo'],
  ['舊外觀待處理頁', { hash: '#/todo', oldUi: true }, ftListState, FT_LIST_STATE, '#/todo']
];

async function atT(name, fn) {
  await at(name, async () => {
    const timers = ftTimers();
    ftUnhandled.length = 0;
    try {
      await fn(timers);
      await flush(20);
      assert.deepEqual(ftUnhandled, [], '不可有 unhandledrejection');
    } finally { timers.restore(); }
  });
}

for (const [where, opts, read, want, hash] of FT_VIEWS) {
  const per = hash === '#/todo' ? 2 : 1;   // 一輪的本體時限數：待處理頁除了清單，還有快速核准那一個
  await atT(`${where}：本體一直不回 → 時限後讀不到`, async (timers) => {
    const late = ftLate();
    const appEl = await ftOpen({ 'ft-late': late.body }, opts);
    assert.deepEqual(read(appEl), want.loading);
    assert.equal(timers.count(), per);
    await timers.fire();
    assert.deepEqual(read(appEl), want.failed);
  });

  await atT(`${where}：時限後本體才回來 → 換成正確結果`, async (timers) => {
    const late = ftLate();
    const appEl = await ftOpen({ 'ft-late': late.body }, opts);
    await timers.fire();
    await late.arrive();
    assert.deepEqual(read(appEl), want.ok);
    assert.equal(late.alertsCalls, 1);
  });

  await atT(`${where}：時限後才載入失敗 → 維持讀不到`, async (timers) => {
    const late = ftLate();
    const appEl = await ftOpen({ 'ft-late': late.body }, opts);
    await timers.fire();
    await late.fail();
    assert.deepEqual(read(appEl), want.failed);
  });

  await atT(`${where}：時限前回來 → 照舊、計時器清掉`, async (timers) => {
    const late = ftLate();
    const appEl = await ftOpen({ 'ft-late': late.body }, opts);
    await late.arrive();
    assert.equal(timers.count(), 0);
    assert.deepEqual(read(appEl), want.ok);
  });

  await atT(`${where}：時限前載入失敗 → 讀不到、計時器清掉`, async (timers) => {
    const late = ftLate();
    const appEl = await ftOpen({ 'ft-late': late.body }, opts);
    await late.fail();
    assert.equal(timers.count(), 0);
    assert.deepEqual(read(appEl), want.failed);
  });

  await atT(`${where}：時限到之前換了一輪（切走再回來）→ 舊的到時限不動畫面，新的照自己的時限`, async (timers) => {
    const late = ftLate();
    const appEl = await ftOpen({ 'ft-late': late.body }, opts);
    await ftGo('#/account');
    await ftGo(hash);
    assert.equal(timers.count(), 2 * per);
    await timers.fireOldest(per);
    assert.deepEqual(read(appEl), want.loading);
    await timers.fire();
    assert.deepEqual(read(appEl), want.failed);
    await late.arrive();
    assert.deepEqual(read(appEl), want.ok);
    assert.equal(late.alertsCalls, 1, '被取代的舊一輪不再讀 alerts()');
  });

  await atT(`${where}：超過時限的舊一輪 alerts() 比新的晚回來 → 不蓋掉新的`, async (timers) => {
    const old = ftDeferred();
    let calls = 0;
    const late = ftLate({ hooks: { alerts: () => { calls += 1; return calls === 1 ? old.promise : Promise.resolve([{ level: 'warn', text: '虛構待辦' }]); } } });
    const appEl = await ftOpen({ 'ft-late': late.body }, opts);
    await timers.fire();
    await late.arrive();
    assert.equal(calls, 1);
    await ftGo('#/account');
    await ftGo(hash);
    assert.equal(calls, 2);
    old.res([{ level: 'warn', text: '虛構舊資料' }]);
    await flush(20);
    assert.deepEqual(read(appEl), want.ok);
  });
}

await atT('時限後本體回來但沒有本體 → 不算失敗', async (timers) => {
  const late = ftLate();
  const appEl = await ftOpen({ 'ft-late': late.body });
  await timers.fire();
  late.entries[0].res({});
  await flush(20);
  assert.deepEqual(ftList(appEl).empty, [[FT_OK, true]]);
});

await atT('時限後本體回來、alerts() 拋錯 → 仍是讀不到', async (timers) => {
  const late = ftLate({ hooks: { alerts: ftBoom } });
  const appEl = await ftOpen({ 'ft-late': late.body });
  await timers.fire();
  await late.arrive();
  assert.deepEqual(ftList(appEl).empty, [[FT_FAIL, false]]);
});

await atT('時限後本體回來、只靠 badge() → 側邊欄與首頁拿到件數', async (timers) => {
  const late = ftLate({ hooks: { badge: async () => 3 } });
  const appEl = await ftOpen({ 'ft-late': late.body });
  await timers.fire();
  await late.arrive();
  assert.deepEqual(ftRowTexts(appEl), ['3 件待處理']);
});

await atT('提醒已關閉的功能：時限後本體回來 → 換回「提醒已關閉」，不算讀不到', async (timers) => {
  const late = ftLate();
  const appEl = await ftOpen({ 'ft-late': late.body }, { muted: ['ft-late'] });
  await timers.fire();
  assert.deepEqual(ftList(appEl).empty, [[FT_FAIL, false]]);
  await late.arrive();
  assert.deepEqual(ftList(appEl).empty, [[FT_OK, true]]);
  assert.equal(late.alertsCalls, 0);
});

const ftCards = (appEl) => findAllDescendants(appEl, (n) => n.getAttribute && n.getAttribute('data-role') === 'module-card' && n.getAttribute('data-module') === 'ft-late').length;

for (const [kind, settle] of [
  ['回舊資料', (late) => late.arrive(0, { alerts: async () => [{ level: 'warn', text: '虛構舊資料' }] })],
  ['載入失敗', (late) => late.fail(0)],
  ['沒有本體', async (late) => { late.entries[0].res({}); await flush(20); }]
]) {
  await atT(`新一輪成功後，舊的那輪才${kind} → 不蓋掉新的`, async (timers) => {
    const late = ftLate({ shared: false });
    const appEl = await ftOpen({ 'ft-late': late.body });
    await timers.fire();
    await ftGo('#/account');
    await ftGo('#/home');
    await late.arrive(1);
    await settle(late);
    assert.deepEqual(ftRowTexts(appEl), ['虛構待辦']);
    assert.deepEqual(ftList(appEl).empty, []);
  });
}

for (const [kind, fireFirst] of [['時限到了之後才登出', true], ['時限到之前就登出', false]]) {
  await atT(`登出後本體才回來（${kind}）→ 不寫入紀錄、不讀 alerts()`, async (timers) => {
    const late = ftLate({ shared: false });
    const appEl = await ftOpen({ 'ft-late': late.body }, { oldUi: true });
    if (fireFirst) await timers.fire();
    __setTransport(async () => ({ ok: true, data: {} }));
    await authLogout();   // 同上面的登出案例：只清登入身分，才看得出中間有沒有寫
    await timers.fire();
    const card = ftCard(appEl, 'ft-late');
    assert.deepEqual(card, fireFirst ? ['暫時讀不到'] : ['讀取中…']);
    await late.arrive(0);
    assert.equal(late.alertsCalls, 0);
    assert.deepEqual(ftCard(appEl, 'ft-late'), card);
  });
}

// ============================================================
// 2026-12-24 待處理頁「我送出的」「已處理」與快速核准（runModuleHook）：本體不回也有時限
// ============================================================

const ftByRole = (appEl, role) => findDescendant(appEl, (n) => n.getAttribute && n.getAttribute('data-role') === role);

/** 「我送出的」「已處理」那一格：空清單那句、說明行、各列的字 */
function ftSegBox(appEl, role) {
  const box = ftByRole(appEl, role);
  assert.ok(box, `找得到 ${role}`);
  const texts = (cls) => findAllDescendants(box, (n) => n.classList && n.classList.contains(cls)).map((n) => n.textContent);
  return { empty: texts('m-empty'), notes: texts('m-note'), rows: texts('m-t') };
}

const ftQuickCards = (appEl) => findAllDescendants(ftByRole(appEl, 'm-quick'), (n) => n.getAttribute && n.getAttribute('data-role') === 'quick-card').map((n) => n.getAttribute('data-module'));
const ftQuickHead = (appEl) => findAllDescendants(ftByRole(appEl, 'm-quick'), (n) => n.classList && (n.classList.contains('m-grp') || n.classList.contains('m-note') || n.classList.contains('m-empty'))).map((n) => n.textContent);
const ftTab = (appEl, id) => ftClick(appEl, (n) => n.getAttribute('data-m-seg') === id);

const FT_SEG_TABS = [
  ['sent', '我送出的', 'mine', 'm-sent', '最近沒有送出的單', '有功能暫時讀不到，其他功能最近沒有送出的單'],
  ['done', '已處理', 'decided', 'm-done', '最近 30 天沒有你核過的單', '有功能暫時讀不到，其他功能最近 30 天沒有你核過的單']
];
const ftItems = (text) => async () => [{ id: 'x1', text }];
const FT_NOTE1 = ['1 個功能暫時讀不到'];

for (const [look, oldUi] of [['新外觀', false], ['舊外觀', true]]) {
  for (const [tab, label, hook, role, emptyText, unreadText] of FT_SEG_TABS) {
    const open = async (bodies, extra) => {
      const appEl = await ftOpen(bodies, { hash: '#/todo', oldUi, ...extra });
      await ftTab(appEl, tab);
      return appEl;
    };
    const where = `${look}「${label}」`;

    for (const [rowsKind, okItems, rows, empty, notes] of [
      ['沒有列', async () => [], [], [unreadText], []],
      ['有列', ftItems('虛構單據'), ['虛構單據'], [], FT_NOTE1]
    ]) {
      await atT(`${where}${rowsKind}：本體一直不回 → 時限前讀取中，到時限算讀不到`, async (timers) => {
        const late = ftLate({ hooks: { [hook]: ftItems('虛構遲到單') } });
        const appEl = await open({ 'ft-ok': { [hook]: okItems }, 'ft-late': late.body });
        assert.deepEqual(ftSegBox(appEl, role), { empty: ['讀取中…'], notes: [], rows: [] });
        await timers.fire();
        assert.deepEqual(ftSegBox(appEl, role), { empty, notes, rows });
      });

      await atT(`${where}${rowsKind}：本體載入失敗 → 算讀不到`, async () => {
        const appEl = await open({ 'ft-ok': { [hook]: okItems }, 'ft-load': ftBroken().body });
        assert.deepEqual(ftSegBox(appEl, role), { empty, notes, rows });
      });
    }

    await atT(`${where}：全部讀得到、沒實作掛鉤、沒有本體 → 原句、沒有說明行、計時器清掉`, async (timers) => {
      let calls = 0;
      const late = ftLate({ hooks: { [hook]: async () => { calls += 1; return []; } } });
      const appEl = await open({ 'ft-late': late.body, 'ft-nohook': {}, 'ft-nobody': ftNoBody });
      await late.arrive();
      assert.equal(timers.count(), 0);
      assert.equal(calls, 1);
      assert.deepEqual(ftSegBox(appEl, role), { empty: [emptyText], notes: [], rows: [] });
    });

    await atT(`${where}：掛鉤自己拋錯、沒有列 → 中性句、不重複列「N 個」`, async () => {
      const appEl = await open({ 'ft-bad': { [hook]: ftBoom } });
      assert.deepEqual(ftSegBox(appEl, role), { empty: [unreadText], notes: [], rows: [] });
    });

    await atT(`${where}：時限後本體才回來 → 自動換成正確內容，別的功能不重讀`, async (timers) => {
      let calls = 0;
      let okCalls = 0;
      const late = ftLate({ hooks: { [hook]: async () => { calls += 1; return [{ id: 'l', text: '虛構遲到單' }]; } } });
      const appEl = await open({ 'ft-ok': { [hook]: async () => { okCalls += 1; return [{ id: 'o', text: '虛構單據' }]; } }, 'ft-late': late.body });
      await timers.fire();
      assert.deepEqual(ftSegBox(appEl, role), { empty: [], notes: FT_NOTE1, rows: ['虛構單據'] });
      await late.arrive();
      assert.deepEqual(ftSegBox(appEl, role), { empty: [], notes: [], rows: ['虛構單據', '虛構遲到單'] });
      assert.equal(calls, 1);
      assert.equal(okCalls, 1);
    });

    for (const [how, hooks, want] of [
      ['沒有單', { [hook]: async () => [] }, { empty: [emptyText], notes: [], rows: [] }],
      ['沒實作掛鉤', {}, { empty: [emptyText], notes: [], rows: [] }],
      ['掛鉤拋錯', { [hook]: ftBoom }, { empty: [unreadText], notes: [], rows: [] }]
    ]) {
      await atT(`${where}：時限後本體回來、${how}`, async (timers) => {
        const late = ftLate({ hooks });
        const appEl = await open({ 'ft-late': late.body });
        await timers.fire();
        await late.arrive();
        assert.deepEqual(ftSegBox(appEl, role), want);
      });
    }

    await atT(`${where}：時限後本體才失敗 → 維持讀不到`, async (timers) => {
      const late = ftLate({ hooks: {} });
      const appEl = await open({ 'ft-late': late.body });
      await timers.fire();
      await late.fail();
      assert.deepEqual(ftSegBox(appEl, role), { empty: [unreadText], notes: [], rows: [] });
    });

    await atT(`${where}：兩個功能先後遲到 → 各補一次`, async (timers) => {
      const calls = { a: 0, b: 0 };
      const make = (k, text) => ftLate({ hooks: { [hook]: async () => { calls[k] += 1; return [{ id: k, text }]; } } });
      const a = make('a', '虛構甲單');
      const b = make('b', '虛構乙單');
      const appEl = await open({ 'ft-late': a.body, 'ft-later': b.body });
      await timers.fire();
      await b.arrive();
      assert.deepEqual(ftSegBox(appEl, role), { empty: [], notes: FT_NOTE1, rows: ['虛構乙單'] });
      await a.arrive();
      assert.deepEqual(ftSegBox(appEl, role), { empty: [], notes: [], rows: ['虛構甲單', '虛構乙單'] });
      assert.deepEqual(calls, { a: 1, b: 1 });
    });

    for (const [how, leave] of [
      ['離開待處理頁', async () => { await ftGo('#/account'); }],
      ['登出', async () => { __setTransport(async () => ({ ok: true, data: {} })); await authLogout(); }]
    ]) {
      await atT(`${where}：時限後、${how}才回來 → 不呼叫掛鉤`, async (timers) => {
        let calls = 0;
        const late = ftLate({ hooks: { [hook]: async () => { calls += 1; return []; } } });
        await open({ 'ft-late': late.body });
        await timers.fire();
        await leave();
        await late.arrive();
        assert.equal(calls, 0);
      });
    }
  }

  await atT(`${look}切到另一個分頁後，前一個分頁的讀取才到時限 → 不蓋掉新的`, async (timers) => {
    let mineCalls = 0;
    const late = ftLate({ hooks: { mine: async () => { mineCalls += 1; return [{ id: 'm', text: '虛構舊分頁單' }]; }, decided: ftItems('虛構新分頁單') } });
    const appEl = await ftOpen({ 'ft-late': late.body }, { hash: '#/todo', oldUi });
    await ftTab(appEl, 'sent');
    await ftTab(appEl, 'done');
    await timers.fire();
    assert.deepEqual(ftSegBox(appEl, 'm-done'), { empty: [FT_SEG_TABS[1][5]], notes: [], rows: [] });
    assert.equal(ftByRole(appEl, 'm-sent'), null);
    await late.arrive();
    assert.deepEqual(ftSegBox(appEl, 'm-done').rows, ['虛構新分頁單']);
    assert.equal(mineCalls, 0);
  });

  const quickBody = (text, hook) => ({ quick: hook || ftItems(text), decide: async () => ({ ok: true }) });

  await atT(`${look}快速核准：不回的功能到時限略過，其他功能的卡照常出現、不加提示`, async (timers) => {
    let lateCalls = 0;
    const late = ftLate({ hooks: quickBody('', async () => { lateCalls += 1; return [{ id: 'l', text: '虛構遲到單' }]; }) });
    const appEl = await ftOpen({ 'ft-ok': quickBody('虛構待核單'), 'ft-late': late.body }, { hash: '#/todo', oldUi });
    assert.deepEqual(ftQuickCards(appEl), []);
    await timers.fire();
    assert.deepEqual(ftQuickCards(appEl), ['ft-ok']);
    assert.deepEqual(ftQuickHead(appEl), ['可以直接核准（1）']);
    await late.arrive();
    assert.deepEqual(ftQuickCards(appEl), ['ft-ok']);
    assert.equal(lateCalls, 0);
  });

  await atT(`${look}快速核准：有功能載入失敗 → 其他卡照常、不加提示`, async () => {
    const appEl = await ftOpen({ 'ft-ok': quickBody('虛構待核單'), 'ft-load': ftBroken().body }, { hash: '#/todo', oldUi });
    assert.deepEqual(ftQuickCards(appEl), ['ft-ok']);
    assert.deepEqual(ftQuickHead(appEl), ['可以直接核准（1）']);
  });

  await atT(`${look}快速核准：時限內回來 → 照舊、計時器清掉`, async (timers) => {
    const late = ftLate({ hooks: quickBody('虛構慢一點的單') });
    const appEl = await ftOpen({ 'ft-ok': quickBody('虛構待核單'), 'ft-late': late.body }, { hash: '#/todo', oldUi });
    assert.deepEqual(ftQuickCards(appEl), []);
    await late.arrive();
    assert.equal(timers.count(), 0);
    assert.deepEqual(ftQuickCards(appEl), ['ft-ok', 'ft-late']);
  });

  await atT(`${look}快速核准：切走再回來，舊那次才到時限 → 卡片不重複`, async (timers) => {
    const late = ftLate({ hooks: quickBody('虛構遲到單') });
    const appEl = await ftOpen({ 'ft-ok': quickBody('虛構待核單'), 'ft-late': late.body }, { hash: '#/todo', oldUi });
    await ftTab(appEl, 'sent');
    await ftTab(appEl, 'mine');
    await timers.fire();
    assert.deepEqual(ftQuickCards(appEl), ['ft-ok']);
    assert.deepEqual(ftQuickHead(appEl), ['可以直接核准（1）']);
  });
}

await atT('「我送出的」：沒有權限又沒有 openHooks 的功能不在名單、不多算；有 openHooks 的不回才算', async (timers) => {
  let appEl = await ftOpen({ 'ft-ok': { mine: async () => [] }, 'ft-noperm': { __entry: ftNever } }, { hash: '#/todo', noPerm: ['ft-noperm'] });
  await ftTab(appEl, 'sent');
  await timers.fire();
  assert.deepEqual(ftSegBox(appEl, 'm-sent'), { empty: ['最近沒有送出的單'], notes: [], rows: [] });
  appEl = await ftOpen({ 'ft-ok': { mine: async () => [] }, 'ft-open': { __entry: ftNever, __open: ['mine'] } }, { hash: '#/todo', noPerm: ['ft-open'] });
  await ftTab(appEl, 'sent');
  await timers.fire();
  assert.deepEqual(ftSegBox(appEl, 'm-sent'), { empty: ['有功能暫時讀不到，其他功能最近沒有送出的單'], notes: [], rows: [] });
});

// ============================================================
// 2026-12-24 手機版 A 版（真的手機環境）× 本體時限：時限內／滿 10 秒／遲到成功／載入失敗
// ============================================================

/** 底部「待處理」的紅數字；藏起來回 '' */
function ftBadge(appEl) {
  const b = ftByRole(appEl, 'm-todo-badge');
  assert.ok(b, '找得到底部數字');
  return b.hasAttribute('hidden') ? '' : b.textContent;
}

/** 手機首頁看得到的幾處字 */
function ftPhoneHome(p) {
  const cls = (name) => findDescendant(p.appEl, (n) => n.classList && n.classList.contains(name));
  const loadline = cls('hn2-loadline');
  const donebar = cls('hn2-donebar');
  return {
    title: p.title(),
    sub: p.sub(),
    loadline: loadline ? loadline.textContent : '',
    donebar: donebar ? donebar.children[0].textContent : '',
    failCards: findAllDescendants(cls('hn2-failbox'), (n) => n.getAttribute && n.getAttribute('data-role') === 'module-card').map((n) => n.getAttribute('data-module')),
    rows: ftRowTexts(p.appEl),
    badge: ftBadge(p.appEl)
  };
}

const ftNoClaim = (appEl) => assert.equal(ftCount(appEl, /^(目前沒有你要處理的事|沒有待辦|都處理好了.*|最近沒有送出的單|最近 30 天沒有你核過的單)$/), 0, '畫面上不可有「沒有事」這類話');

const FTP_LOADING = { title: '讀取中…', sub: '正在看有沒有你要處理的事', loadline: '1 個功能讀取中…', donebar: '', failCards: [], rows: [], badge: '' };
const FTP_UNREAD = { title: FT_FAIL, sub: '1 個功能沒列進來，下面可以再讀一次', loadline: '', donebar: '', failCards: ['ft-late'], rows: [], badge: '' };
const FTP_ROW = { title: '還有 1 件事要處理', sub: '沒有逾期，這週內完成就好', loadline: '', donebar: '', failCards: [], rows: ['虛構待辦'], badge: '1' };

await atT('手機版首頁：本體不回 → 時限內讀取中、滿 10 秒讀不到、遲到後全部換上', async (timers) => {
  const late = ftLate();
  const p = await ftPhone({ 'ft-late': late.body });
  assert.deepEqual(ftPhoneHome(p), FTP_LOADING);
  assert.deepEqual(ftCard(p.appEl, 'ft-late'), ['讀取中…']);
  ftNoClaim(p.appEl);
  await timers.fire();
  assert.deepEqual(ftPhoneHome(p), FTP_UNREAD);
  assert.deepEqual(ftCard(p.appEl, 'ft-late'), ['暫時讀不到']);
  ftNoClaim(p.appEl);
  await late.arrive();
  assert.deepEqual(ftPhoneHome(p), FTP_ROW);
});

await atT('手機版首頁：本體載入失敗 → 讀不到（不等時限）', async (timers) => {
  const p = await ftPhone({ 'ft-late': ftBroken().body });
  assert.equal(timers.count(), 0);
  assert.deepEqual(ftPhoneHome(p), FTP_UNREAD);
  assert.deepEqual(ftCard(p.appEl, 'ft-late'), ['暫時讀不到']);
  ftNoClaim(p.appEl);
});

await atT('手機版首頁：遲到回來沒有待辦 → 「目前沒有你要處理的事」', async (timers) => {
  const late = ftLate({ hooks: { alerts: async () => [] } });
  const p = await ftPhone({ 'ft-late': late.body });
  await timers.fire();
  await late.arrive();
  assert.deepEqual(ftPhoneHome(p), { title: FT_OK, sub: '有新的事會列在這裡', loadline: '', donebar: '都處理好了 1 個功能', failCards: [], rows: [], badge: '' });
});

await atT('手機版首頁：另有待辦時本體不回 → 小字照實寫，遲到後件數與底部數字一起更新', async (timers) => {
  const late = ftLate({ hooks: { alerts: async () => [{ level: 'warn', text: '虛構乙待辦' }] } });
  const p = await ftPhone({ 'ft-row': { alerts: async () => [{ level: 'warn', text: '虛構甲待辦' }] }, 'ft-late': late.body });
  const base = { title: '還有 1 件事要處理', loadline: '1 個功能讀取中…', donebar: '', failCards: [], rows: ['虛構甲待辦'], badge: '1' };
  assert.deepEqual(ftPhoneHome(p), { ...base, sub: '沒有逾期，這週內完成就好；還有 1 個功能讀取中' });
  await timers.fire();
  assert.deepEqual(ftPhoneHome(p), { ...base, sub: '沒有逾期，這週內完成就好；1 個功能暫時讀不到', loadline: '', failCards: ['ft-late'] });
  await late.arrive();
  assert.deepEqual(ftPhoneHome(p), { ...base, title: '還有 2 件事要處理', sub: '沒有逾期，這週內完成就好', loadline: '', rows: ['虛構甲待辦', '虛構乙待辦'], badge: '2' });
});

const ftPhoneTodo = (p) => ({ ...ftList(p.appEl), rows: ftRowTexts(p.appEl), badge: ftBadge(p.appEl) });

await atT('手機版待處理清單：本體不回 → 讀取中、讀不到、遲到後換上', async (timers) => {
  const late = ftLate();
  const p = await ftPhone({ 'ft-late': late.body }, '#/todo');
  assert.deepEqual(ftPhoneTodo(p), { empty: [['讀取中…', false]], notes: [], rows: [], badge: '' });
  ftNoClaim(p.appEl);
  await timers.fire();
  assert.deepEqual(ftPhoneTodo(p), { empty: [[FT_FAIL, false]], notes: [], rows: [], badge: '' });
  ftNoClaim(p.appEl);
  await late.arrive();
  assert.deepEqual(ftPhoneTodo(p), { empty: [], notes: [], rows: ['虛構待辦'], badge: '1' });
});

await atT('手機版待處理清單：另有待辦時本體不回 → 說明行照實寫、遲到後拿掉', async (timers) => {
  const late = ftLate({ hooks: { alerts: async () => [{ level: 'warn', text: '虛構乙待辦' }] } });
  const p = await ftPhone({ 'ft-row': { alerts: async () => [{ level: 'warn', text: '虛構甲待辦' }] }, 'ft-late': late.body }, '#/todo');
  assert.deepEqual(ftPhoneTodo(p), { empty: [], notes: ['還有 1 個功能讀取中…'], rows: ['虛構甲待辦'], badge: '1' });
  await timers.fire();
  assert.deepEqual(ftPhoneTodo(p), { empty: [], notes: ['1 個功能暫時讀不到'], rows: ['虛構甲待辦'], badge: '1' });
  await late.arrive();
  assert.deepEqual(ftPhoneTodo(p), { empty: [], notes: [], rows: ['虛構甲待辦', '虛構乙待辦'], badge: '2' });
});

await atT('手機版待處理清單：本體載入失敗 → 讀不到', async () => {
  const p = await ftPhone({ 'ft-late': ftBroken().body }, '#/todo');
  assert.deepEqual(ftPhoneTodo(p), { empty: [[FT_FAIL, false]], notes: [], rows: [], badge: '' });
  ftNoClaim(p.appEl);
});

for (const [tab, label, hook, role, , unreadText] of FT_SEG_TABS) {
  await atT(`手機版「${label}」：本體不回 → 讀取中、讀不到、遲到後換上`, async (timers) => {
    const late = ftLate({ hooks: { [hook]: ftItems('虛構單據') } });
    const p = await ftPhone({ 'ft-late': late.body }, '#/todo');
    await ftTab(p.appEl, tab);
    assert.deepEqual(ftSegBox(p.appEl, role), { empty: ['讀取中…'], notes: [], rows: [] });
    ftNoClaim(p.appEl);
    await timers.fire();
    assert.deepEqual(ftSegBox(p.appEl, role), { empty: [unreadText], notes: [], rows: [] });
    ftNoClaim(p.appEl);
    await late.arrive();
    assert.deepEqual(ftSegBox(p.appEl, role), { empty: [], notes: [], rows: ['虛構單據'] });
  });

  await atT(`手機版「${label}」：本體載入失敗 → 讀不到`, async () => {
    const p = await ftPhone({ 'ft-late': ftBroken().body }, '#/todo');
    await ftTab(p.appEl, tab);
    assert.deepEqual(ftSegBox(p.appEl, role), { empty: [unreadText], notes: [], rows: [] });
    ftNoClaim(p.appEl);
  });
}

// ============================================================
// 2026-12-24 本體沒載入（載入失敗／超過時限）按「再讀一次」：同一份頁面再 import 不會重新下載 → 確認抓得到才重新整理
// ============================================================

const PROBE_MS = 8000;
const REFRESH_MS = 3000;

/** 假的網路與重新整理：開好畫面之後才裝（開機那幾個請求照舊）。mode：'ok'｜'offline'｜'hang'｜'manual' */
function ftNet(mode = 'ok') {
  // calls＝確認用的 HEAD；gets＝之後刷新用的 GET（getMode：'ok'｜'fail'｜'hang'｜'503'｜'cut'＝內容傳到一半斷）
  const net = { mode, status: {}, down: [], calls: [], gets: [], getMode: 'ok', read: 0, reloads: 0, waiting: [], timers: new Map(), getTimers: new Map() };
  const guard = globalThis.fetch;
  const realSet = globalThis.setTimeout;
  const realClear = globalThis.clearTimeout;
  if (!(Object.getOwnPropertyDescriptor(fakeWindow.location, 'pathname') || {}).get) Object.assign(fakeWindow.location, { pathname: '/', search: '' });   // 假手機的 pathname 只能讀，由情境自己先設好
  fakeWindow.location.reload = () => { net.reloads += 1; };
  globalThis.setTimeout = (fn, ms, ...args) => {
    if (ms !== PROBE_MS && ms !== REFRESH_MS) return realSet(fn, ms, ...args);
    const h = { probeTimer: true };
    (ms === PROBE_MS ? net.timers : net.getTimers).set(h, fn);
    return h;
  };
  globalThis.clearTimeout = (h) => { if (h && h.probeTimer) { net.timers.delete(h); net.getTimers.delete(h); } else realClear(h); };
  globalThis.fetch = (url, opts) => {
    const u = String(url);
    const name = u.startsWith('file:') ? u.slice(u.indexOf('/modules/') + 1) : u;
    if (!(name === '/' || name.startsWith('modules/'))) return guard(url, opts);
    if (opts.method !== 'HEAD') {
      net.gets.push({ name, method: opts.method, cache: opts.cache });
      const res = (status) => ({ ok: status < 300, status, arrayBuffer: async () => { if (net.getMode === 'cut') throw new TypeError('斷線（測試）'); net.read += 1; return new ArrayBuffer(0); } });
      if (net.getMode === 'fail') return Promise.reject(new TypeError('Failed to fetch（測試）'));
      if (net.getMode !== 'hang') return Promise.resolve(res(net.getMode === '503' ? 503 : 200));
      return new Promise((done, rej) => { opts.signal.addEventListener('abort', () => rej(new Error('abort（測試）'))); });
    }
    net.calls.push({ name, method: opts.method, cache: opts.cache });
    const answer = () => {
      if (net.mode === 'offline' || net.down.includes(name)) return Promise.reject(new TypeError('Failed to fetch（測試）'));
      const status = net.status[name] || 200;
      return Promise.resolve({ ok: status < 300, status });   // HEAD：沒有內容可讀
    };
    if (net.mode !== 'hang' && net.mode !== 'manual') return answer();
    // 不回的請求：跟真的 fetch 一樣，時限到（abort）才失敗
    return new Promise((res, rej) => {
      opts.signal.addEventListener('abort', () => rej(new Error('abort（測試）')));
      if (net.mode === 'manual') net.waiting.push(() => answer().then(res, rej));
    });
  };
  net.release = async () => { net.mode = net.after || 'ok'; net.waiting.splice(0).forEach((go) => go()); await flush(20); };
  const fire = async (map) => { for (const [h, fn] of [...map]) { map.delete(h); fn(); } await flush(20); };
  net.timeout = () => fire(net.timers);
  net.getTimeout = () => fire(net.getTimers);
  net.names = () => net.calls.map((c) => c.name).sort();
  // 每個確認請求都要是 HEAD＋no-store：GET 會被 sw.js 接走，排在卡住的那一筆後面；刷新用的 GET 一律 cache:'reload'、不含首頁
  net.restore = () => {
    globalThis.fetch = guard; globalThis.setTimeout = realSet; globalThis.clearTimeout = realClear;
    for (const c of net.calls) assert.deepEqual([c.method, c.cache], ['HEAD', 'no-store'], c.name);
    for (const c of net.gets) assert.deepEqual([c.method, c.cache, c.name === '/'], [undefined, 'reload', false], c.name);
  };
  return net;
}

/** 本體時限＋假網路一起開；最後一定不可有 unhandledrejection、假計時器要清乾淨 */
async function atR(name, fn) {
  await atT(name, async (timers) => {
    const nets = [];
    try {
      await fn(timers, (mode) => { const n = ftNet(mode); nets.push(n); return n; });
    } finally { nets.reverse().forEach((n) => n.restore()); }
  });
}

const ftHasRetry = (appEl, id) => !!findDescendant(appEl, (n) => n.getAttribute && n.getAttribute('data-hn-retry') === id);
const ftIsFailed = (appEl, id = 'ft-late') => { assert.deepEqual(ftCard(appEl, id), ['暫時讀不到']); assert.ok(ftHasRetry(appEl, id), '有「再讀一次」'); };
const ftIsLoading = (appEl, id = 'ft-late') => { assert.deepEqual(ftCard(appEl, id), ['讀取中…']); assert.ok(!ftHasRetry(appEl, id)); };
const FT_PROBE = ['/', 'modules/ft-late/index.js'];

for (const [where, opts] of [['新外觀電腦版', {}], ['新外觀手機', { mobile: true }], ['舊外觀手機（?ui=old）', { mobile: true, oldUi: true }]]) {
  await atR(`${where}：本體載入失敗、檔案恢復 → 按一下確認後只重新整理一次`, async (timers, useNet) => {
    const late = ftLate();
    const appEl = await ftOpen({ 'ft-late': late.body }, opts);
    const net = useNet('manual');
    await late.fail();
    ftIsFailed(appEl);
    assert.deepEqual([net.calls.length, net.reloads], [0, 0], '沒按不做任何事');
    await ftRetry(appEl, 'ft-late');
    ftIsLoading(appEl);
    assert.deepEqual(net.names(), FT_PROBE);
    assert.deepEqual(net.calls.map((c) => [c.method, c.cache]), [['HEAD', 'no-store'], ['HEAD', 'no-store']]);
    await net.release();
    assert.equal(net.reloads, 1);
    assert.equal(late.entries.length, 1, '不再 import 一次');
    assert.equal(net.timers.size, 0, '時限計時器清掉');
  });

  await atR(`${where}：本體超過時限一直不回 → 按下同樣是確認後重新整理`, async (timers, useNet) => {
    const late = ftLate();
    const appEl = await ftOpen({ 'ft-late': late.body }, opts);
    await timers.fire();
    const net = useNet();
    await ftRetry(appEl, 'ft-late');
    assert.equal(net.reloads, 1);
    assert.deepEqual(net.names(), FT_PROBE);
    assert.equal(late.entries.length, 1);
  });

  await atR(`${where}：仍斷線 → 不重新整理、回到可再按；連上後再按才重新整理`, async (timers, useNet) => {
    const appEl = await ftOpen({ 'ft-late': ftBroken().body }, opts);
    const net = useNet('offline');
    await ftRetry(appEl, 'ft-late');
    assert.equal(net.reloads, 0);
    ftIsFailed(appEl);
    net.mode = 'ok';
    assert.equal(net.reloads, 0, '連上了也不自動重新整理');
    await ftRetry(appEl, 'ft-late');
    assert.equal(net.reloads, 1);
  });
}

await atR('舊外觀電腦版首頁卡片沒有「再讀一次」', async () => {
  const appEl = await ftOpen({ 'ft-late': ftBroken().body }, { oldUi: true });
  assert.deepEqual(ftCard(appEl, 'ft-late'), ['暫時讀不到']);
  assert.ok(!ftHasRetry(appEl, 'ft-late'));
});

for (const [kind, set, reloads] of [
  ['程式檔抓不到、首頁拿得到', (n) => { n.down = ['modules/ft-late/index.js']; }, 0],
  ['程式檔拿得到（裝置快取）、首頁抓不到', (n) => { n.down = ['/']; }, 0],
  ['程式檔伺服器錯 500', (n) => { n.status['modules/ft-late/index.js'] = 500; }, 0],
  ['首頁 503', (n) => { n.status['/'] = 503; }, 0],
  ['首頁 404', (n) => { n.status['/'] = 404; }, 0],
  ['程式檔 404（改版拿掉了）', (n) => { n.status['modules/ft-late/index.js'] = 404; }, 1]
]) {
  await atR(`「再讀一次」${kind} → ${reloads ? '重新整理' : '不重新整理'}`, async (timers, useNet) => {
    const appEl = await ftOpen({ 'ft-late': ftBroken().body });
    const net = useNet();
    set(net);
    await ftRetry(appEl, 'ft-late');
    assert.equal(net.reloads, reloads);
    if (!reloads) ftIsFailed(appEl);
  });
}

await atR('「再讀一次」確認清單裡的每個檔；清單列了不存在的檔不擋，有一個抓不到就不重新整理', async (timers, useNet) => {
  // users 在預載清單裡，殼會往 <head> 加 modulepreload：假畫面要有 head
  const appEl = await ftOpen({ users: ftBroken().body }, { before: () => { fakeDocument.head = fakeDocument.createElement('head'); } });
  const net = useNet('ok');
  net.down = ['modules/users/views/list.js'];
  await ftRetry(appEl, 'users');
  assert.deepEqual(net.names(), ['/', 'modules/staff-shared/unit-order.js', 'modules/users/index.js', 'modules/users/views/list.js']);
  assert.equal(net.reloads, 0);
  net.down = [];
  net.status['modules/users/views/list.js'] = 404;
  await ftRetry(appEl, 'users');
  assert.equal(net.reloads, 1);
});

await atR('「再讀一次」確認逾時 → 不重新整理、回到可再按', async (timers, useNet) => {
  const appEl = await ftOpen({ 'ft-late': ftBroken().body });
  const net = useNet('hang');
  await ftRetry(appEl, 'ft-late');
  ftIsLoading(appEl);
  assert.equal(net.timers.size, 1);
  await net.timeout();
  assert.equal(net.reloads, 0);
  ftIsFailed(appEl);
});

await atR('連按同一顆鈕 → 只確認一次、只重新整理一次', async (timers, useNet) => {
  const appEl = await ftOpen({ 'ft-late': ftBroken().body });
  const net = useNet('manual');
  const b = findDescendant(appEl, (n) => n.getAttribute && n.getAttribute('data-hn-retry') === 'ft-late');
  for (let i = 0; i < 3; i++) b.dispatchEvent({ type: 'click', target: b, bubbles: true });
  await flush(20);
  assert.equal(net.calls.length, 2);
  await net.release();
  assert.equal(net.reloads, 1);
});

await atR('確認期間遲到的本體自己載入完成 → 不重新整理，照常顯示', async (timers, useNet) => {
  const late = ftLate();
  const appEl = await ftOpen({ 'ft-late': late.body });
  await timers.fire();
  const net = useNet('manual');
  await ftRetry(appEl, 'ft-late');
  await late.arrive();
  await net.release();
  assert.equal(net.reloads, 0);
  assert.deepEqual(ftCard(appEl, 'ft-late'), ['虛構待辦']);
});

await atR('確認期間本體回來了、alerts() 還在讀 → 不重新整理、維持讀取中', async (timers, useNet) => {
  const alerts = ftDeferred();
  const late = ftLate({ hooks: { alerts: () => alerts.promise } });
  const appEl = await ftOpen({ 'ft-late': late.body });
  await timers.fire();
  const net = useNet('manual');
  await ftRetry(appEl, 'ft-late');
  await late.arrive();
  await net.release();
  assert.equal(net.reloads, 0);
  ftIsLoading(appEl);
  alerts.res([{ level: 'warn', text: '虛構待辦' }]);
  await flush(20);
  assert.deepEqual(ftCard(appEl, 'ft-late'), ['虛構待辦']);
});

for (const [kind, after, reloads] of [['抓得到', 'ok', 1], ['抓不到', 'offline', 0]]) {
  await atR(`確認期間那個還沒回的請求失敗了（${kind}）→ 卡片停在讀取中，由確認結果決定`, async (timers, useNet) => {
    const late = ftLate();
    const appEl = await ftOpen({ 'ft-late': late.body });
    await timers.fire();
    const net = useNet('manual');
    net.after = after;
    await ftRetry(appEl, 'ft-late');
    await late.fail();
    ftIsLoading(appEl);
    await net.release();
    assert.equal(net.reloads, reloads);
    if (!reloads) ftIsFailed(appEl);
  });
}

for (const [kind, leave] of [['去「我」頁', ['#/account']], ['點進功能', ['#/ft-other/overview']], ['離開又回到首頁', ['#/account', '#/home']]]) {
  await atR(`確認期間${kind} → 不重新整理`, async (timers, useNet) => {
    const broken = ftBroken();
    const appEl = await ftOpen({ 'ft-late': broken.body, 'ft-other': { alerts: async () => [] } });
    const net = useNet('manual');
    await ftRetry(appEl, 'ft-late');
    for (const hash of leave) await ftGo(hash);
    await net.release();
    assert.equal(net.reloads, 0);
    await ftGo('#/home');
    ftIsFailed(appEl);
    await ftRetry(appEl, 'ft-late');
    assert.equal(net.reloads, 1, '回首頁後再按照常可用');
  });
}

await atR('確認期間登出 → 不重新整理', async (timers, useNet) => {
  const appEl = await ftOpen({ 'ft-late': ftBroken().body });
  const net = useNet('manual');
  await ftRetry(appEl, 'ft-late');
  __setTransport(async () => ({ ok: true, data: {} }));
  await authLogout();
  await net.release();
  assert.equal(net.reloads, 0);
});

await atR('本體有載入、只是 alerts() 讀不到 → 「再讀一次」照舊只重讀，不抓檔、不重新整理', async (timers, useNet) => {
  let calls = 0;
  const appEl = await ftOpen({ 'ft-late': { alerts: async () => { calls += 1; if (calls < 3) throw new Error('讀不到（測試）'); return []; } } });
  const net = useNet();
  await ftRetry(appEl, 'ft-late');
  ftIsFailed(appEl);
  await ftRetry(appEl, 'ft-late');
  assert.deepEqual(ftList(appEl).empty, [[FT_OK, true]]);
  assert.deepEqual([calls, net.calls.length, net.reloads], [3, 0, 0]);
});

/** 在畫面上放一個假的東西（小幫手的輸入框、查詢中泡泡、開著的對話框） */
function ftPut(attrs, value) {
  const node = fakeDocument.createElement('div');
  for (const [k, v] of Object.entries(attrs)) { if (k === 'class') node.className = v; else node.setAttribute(k, v); }
  node.value = value;
  fakeDocument.body.appendChild(node);
  return node;
}

for (const [kind, attrs, value] of [
  ['小幫手打到一半', { 'data-role': 'aih-input' }, '虛構的問題'],
  ['小幫手還在查', { 'data-role': 'aih-pending' }, ''],
  ['有對話框開著', { class: 'dialog-overlay' }, '']
]) {
  await atR(`${kind} → 不重新整理、提示；處理完再按才重新整理`, async (timers, useNet) => {
    const appEl = await ftOpen({ 'ft-late': ftBroken().body });
    const net = useNet();
    const node = ftPut(attrs, value);
    await ftRetry(appEl, 'ft-late');
    assert.equal(net.reloads, 0);
    ftIsFailed(appEl);
    assertLatestToast('還有沒送出的內容，處理完再按一次「再讀一次」', 'warn');
    fakeDocument.body.removeChild(node);
    ftPut({ 'data-role': 'aih-input' }, '  ');
    await ftRetry(appEl, 'ft-late');
    assert.equal(net.reloads, 1);
  });
}

await atR('有保留中的功能 → 先問；先不要＝不重新整理，按重新整理才做', async (timers, useNet) => {
  const appEl = await ftOpen({ 'ft-late': ftBroken().body, 'ft-other': { __keep: 60000, alerts: async () => [] } });
  await ftGo('#/ft-other/overview');
  await ftGo('#/home');
  const net = useNet();
  const answer = async (label) => {
    const dlg = fakeDocument.body.querySelector('.dialog-overlay');
    assert.ok(dlg, '有跳詢問框');
    const btn = findDescendant(dlg, (n) => n.tagName === 'BUTTON' && n.innerHTML === label);
    dispatchClick(btn);
    await flush(20);
  };
  await ftRetry(appEl, 'ft-late');
  assert.equal(net.reloads, 0);
  await answer('先不要');
  assert.equal(net.reloads, 0);
  ftIsFailed(appEl);
  await ftRetry(appEl, 'ft-late');
  await answer('重新整理');
  assert.equal(net.reloads, 1);
});

// ============================================================
// 2026-12-24 直接點進功能、本體沒回／載入失敗：內容區不可以一直空白，也不可以跳回首頁說「沒有權限」
// ============================================================

const ML_DELAY_MS = 400;
const ML_PROBLEM = ['這個功能暫時載入不了', '可能是網路不穩，其他功能不受影響。', '再試一次', '回首頁'];
const ML_HASH = '#/ft-late/overview';
const ML_KEEP_MS = 60000;

/** 假計時器：載入中延遲、本體時限、圖示頁等待、保留時間；開機後背景補算（2500）直接丟掉 */
function mlTimers() {
  const realSet = globalThis.setTimeout;
  const realClear = globalThis.clearTimeout;
  const held = [ML_DELAY_MS, ENTRY_MS, PROBE_MS, ML_KEEP_MS, 2500];
  const pending = new Map();
  globalThis.setTimeout = (fn, ms, ...args) => {
    if (!held.includes(ms)) return realSet(fn, ms, ...args);
    const h = { mlTimer: true };
    if (ms !== 2500) pending.set(h, { fn, ms });
    return h;
  };
  globalThis.clearTimeout = (h) => { if (h && h.mlTimer) pending.delete(h); else realClear(h); };
  return {
    count: (ms) => [...pending.values()].filter((x) => x.ms === ms).length,
    async fire(ms) {
      for (const [h, x] of [...pending]) if (x.ms === ms && pending.has(h)) { pending.delete(h); x.fn(); }
      await flush(20);
    },
    restore() { globalThis.setTimeout = realSet; globalThis.clearTimeout = realClear; }
  };
}

async function atM(name, fn) {
  await at(name, async () => {
    const timers = mlTimers();
    const nets = [];
    ftUnhandled.length = 0;
    try {
      await fn(timers, (mode) => { const n = ftNet(mode); nets.push(n); return n; });
      await flush(20);
      assert.deepEqual(ftUnhandled, [], '不可有 unhandledrejection');
    } finally { nets.reverse().forEach((n) => n.restore()); timers.restore(); }
  });
}

/** 本體由測試決定何時回來；記下 mount 幾次、每次拿到的容器長什麼樣 */
function mlModule(extra = {}, hooks = {}) {
  const late = ftLate();
  const s = { late, mounts: [], body: { ...late.body, ...extra } };
  const mount = async (host, ctx) => {
    s.mounts.push({ children: host.children.length, attrs: { ...host._attrs }, cls: host.className, hidden: !!host.hidden, view: ctx.viewId });
    s.ctx = ctx;
    host.appendChild(fakeDocument.createElement('form'));
    if (hooks.onMount) hooks.onMount(ctx);
  };
  s.arrive = () => late.arrive(0, { mount });
  s.fail = () => late.fail(0);
  s.noMount = async () => { late.entries[0].res({ default: {} }); await flush(20); };
  return s;
}

const mlFind = (appEl, attr, val) => findDescendant(appEl, (n) => n.getAttribute && n.getAttribute(attr) === val);
const mlHost = (appEl) => mlFind(appEl, 'data-host', 'ft-late') || mlFind(appEl, 'data-keep', 'ft-late');
const mlTexts = (node) => findAllDescendants(node, (n) => !n.children.length && String(n.textContent).trim()).map((n) => n.textContent);
/** 功能的容器裡現在是什麼 */
function mlShown(appEl) {
  const host = mlHost(appEl);
  if (!host) return 'no-host';
  if (!host.children.length) return 'blank';
  const texts = mlTexts(host);
  if (texts.length === 1 && texts[0] === '載入中…') return 'loading';
  if (texts.join('|') === ML_PROBLEM.join('|')) return 'problem';
  if (!texts.length) return 'mounted';
  return texts.join('|');
}
const mlBtn = (appEl, label) => findDescendant(mlHost(appEl), (n) => n.tagName === 'BUTTON' && n.textContent === label);
const mlRetryBtn = (appEl) => mlFind(mlHost(appEl), 'data-role', 'module-retry');
const mlClick = async (node) => { assert.ok(node, '找得到按鈕'); dispatchClick(node); await flush(20); };
const mlNoWarn = () => {
  const stack = findToastStack();
  assert.ok(!stack || !stack.children.some((x) => x.innerHTML === '沒有權限'), '不可以說「沒有權限」');
};

/** 開到功能頁。look：desktop／desktop-old／mobile／mobile-old */
async function mlOpen(s, look = 'desktop', { hash = ML_HASH, others = {} } = {}) {
  const mobile = look.startsWith('mobile');
  let st = null;
  const appEl = await ftOpen({ 'ft-late': s.body, ...others }, {
    oldUi: look.endsWith('-old'),
    hash: mobile ? undefined : hash,
    before: mobile ? () => { Object.assign(fakeWindow.location, { pathname: '/', search: '' }); st = makePhone(hash); } : undefined
  });
  if (!mobile) Object.assign(fakeWindow.location, { pathname: '/', search: '' });
  const win = fakeWindow;
  return { appEl, st, hash: () => (st ? st.list[st.i].hash : win.location.hash) };
}
async function mlGo(o, hash) {
  if (o.st) return mlClick(mlFind(o.appEl, 'data-m-tab', hash.replace('#/', '')));   // 手機用下排切頁
  return ftGo(hash);
}

const ML_LOOKS = [['desktop', '桌面'], ['desktop-old', '桌面 ?ui=old'], ['mobile', '手機'], ['mobile-old', '手機 ?ui=old']];
const mlBare = () => ({ children: 0, attrs: { 'data-host': 'ft-late' }, cls: '', hidden: false, view: 'overview' });
const mlCounts = (timers) => [timers.count(ML_DELAY_MS), timers.count(ENTRY_MS)];

for (const [look, name] of ML_LOOKS) {
  await atM(`${name}：本體不回 → 400 毫秒後「載入中…」、10 秒後提示（留在功能頁）→ 之後回來自動清掉並只 mount 一次`, async (timers) => {
    const s = mlModule();
    const o = await mlOpen(s, look);
    assert.equal(mlShown(o.appEl), 'blank', '剛進來不閃');
    assert.deepEqual(mlCounts(timers), [1, 1]);
    await timers.fire(ML_DELAY_MS);
    assert.equal(mlShown(o.appEl), 'loading');
    await timers.fire(ENTRY_MS);
    assert.equal(mlShown(o.appEl), 'problem');
    assert.equal(o.hash(), ML_HASH, '留在該功能頁');
    mlNoWarn();
    for (const label of ['再試一次', '回首頁']) {
      const b = mlBtn(o.appEl, label);
      assert.equal(b.getAttribute('type'), 'button');
      assert.ok(b.classList.contains('btn'), '用既有按鈕樣式（高度 44px 以上、鍵盤可按）');
    }
    await s.arrive();
    assert.equal(mlShown(o.appEl), 'mounted');
    assert.deepEqual(s.mounts, [mlBare()], 'mount 拿到的是空容器、屬性與 class 不變');
    assert.equal(mlHost(o.appEl).children.length, 1);
    assert.deepEqual(mlCounts(timers), [0, 0]);
  });

  for (const [kind, settle] of [['載入失敗', (s) => s.fail()], ['格式不符（缺 mount）', (s) => s.noMount()], ['沒有本體', async (s) => { s.late.entries[0].res({}); await flush(20); }]]) {
    await atM(`${name}：本體${kind} → 馬上提示、留在功能頁、不說沒有權限`, async (timers) => {
      const s = mlModule();
      const o = await mlOpen(s, look);
      await settle(s);
      assert.equal(mlShown(o.appEl), 'problem');
      assert.equal(o.hash(), ML_HASH);
      mlNoWarn();
      assert.deepEqual(mlCounts(timers), [0, 0]);
    });
  }

  await atM(`${name}：正常很快載入 → 沒出現過「載入中…」、計時器清掉、mount 拿到空容器`, async (timers) => {
    const s = mlModule();
    const o = await mlOpen(s, look);
    assert.equal(mlShown(o.appEl), 'blank');
    await s.arrive();
    assert.deepEqual(s.mounts, [mlBare()]);
    assert.deepEqual(mlCounts(timers), [0, 0]);
    assert.equal(mlShown(o.appEl), 'mounted');
  });

  await atM(`${name}：載入中那幾秒回來 → 「載入中…」先清掉才 mount`, async (timers) => {
    const s = mlModule();
    const o = await mlOpen(s, look);
    await timers.fire(ML_DELAY_MS);
    assert.equal(mlShown(o.appEl), 'loading');
    await s.arrive();
    assert.deepEqual(s.mounts, [mlBare()]);
  });

  await atM(`${name}：「再試一次」檔抓得到 → 只重新整理一次、網址不變、不再 import`, async (timers, useNet) => {
    const s = mlModule();
    const o = await mlOpen(s, look);
    await s.fail();
    const net = useNet('manual');
    assert.deepEqual([net.calls.length, net.reloads], [0, 0], '沒按不做事');
    const b = mlRetryBtn(o.appEl);
    for (let i = 0; i < 3; i++) dispatchClick(b);
    await flush(20);
    assert.deepEqual(net.names(), FT_PROBE, '連按只確認一次');
    assert.equal(mlRetryBtn(o.appEl).textContent, '確認中…');
    await net.release();
    assert.equal(net.reloads, 1);
    assert.equal(o.hash(), ML_HASH);
    assert.equal(s.late.entries.length, 1);
    assert.equal(net.timers.size, 0);
  });

  await atM(`${name}：「再試一次」仍抓不到 → 回到同一個提示、連上後再按才重新整理`, async (timers, useNet) => {
    const s = mlModule();
    const o = await mlOpen(s, look);
    await timers.fire(ENTRY_MS);
    const net = useNet('offline');
    await mlClick(mlRetryBtn(o.appEl));
    assert.equal(net.reloads, 0);
    assert.equal(mlShown(o.appEl), 'problem');
    assert.equal(o.hash(), ML_HASH);
    net.mode = 'ok';
    await mlClick(mlRetryBtn(o.appEl));
    assert.equal(net.reloads, 1);
  });

  await atM(`${name}：「回首頁」→ 回首頁`, async () => {
    const s = mlModule();
    const o = await mlOpen(s, look);
    await s.fail();
    await mlClick(mlBtn(o.appEl, '回首頁'));
    assert.equal(o.hash(), '#/home');
    assert.equal(mlHost(o.appEl), null);
    mlNoWarn();
  });
}

await atM('「再試一次」確認逾時 → 回到同一個提示', async (timers, useNet) => {
  const s = mlModule();
  const o = await mlOpen(s);
  await s.fail();
  const net = useNet('hang');
  await mlClick(mlRetryBtn(o.appEl));
  await net.timeout();
  assert.equal(net.reloads, 0);
  assert.equal(mlShown(o.appEl), 'problem');
});

for (const [kind, after] of [['抓得到', 'ok'], ['抓不到', 'offline']]) {
  await atM(`「再試一次」確認期間本體自己回來（檔${kind}）→ 不重新整理、只 mount 一次`, async (timers, useNet) => {
    const s = mlModule();
    const o = await mlOpen(s);
    await timers.fire(ENTRY_MS);
    const net = useNet('manual');
    net.after = after;
    await mlClick(mlRetryBtn(o.appEl));
    await s.arrive();
    await net.release();
    assert.equal(net.reloads, 0);
    assert.equal(s.mounts.length, 1);
    assert.equal(mlShown(o.appEl), 'mounted');
  });

  await atM(`「再試一次」確認期間那個請求失敗了（檔${kind}）→ 仍是提示，由確認結果決定`, async (timers, useNet) => {
    const s = mlModule();
    const o = await mlOpen(s);
    await timers.fire(ENTRY_MS);
    const net = useNet('manual');
    net.after = after;
    await mlClick(mlRetryBtn(o.appEl));
    await s.fail();
    assert.equal(mlShown(o.appEl), ML_PROBLEM.join('|').replace('再試一次', '確認中…'), '提示不重畫，鈕維持確認中');
    await net.release();
    assert.equal(net.reloads, after === 'ok' ? 1 : 0);
  });
}

const ML_VIEWS = [{ id: 'overview', name: '總覽', requires: [] }, { id: 'detail', name: '明細', requires: [] }];
for (const [kind, keep, leave] of [
  ['去「我」頁', 0, async () => ftGo('#/account')],
  ['回首頁', 0, async () => ftGo('#/home')],
  ['換別的功能', 0, async () => ftGo('#/ft-other/overview')],
  ['同功能換分頁', 0, async () => ftGo('#/ft-late/detail')],
  ['離開又回來（保留型）', ML_KEEP_MS, async () => { await ftGo('#/account'); await ftGo(ML_HASH); }],
  ['登出', 0, async () => { __setTransport(async () => ({ ok: true, data: {} })); await mlClick(mlFind(getAppEl(), 'data-nav', '__logout__')); }]
]) {
  await atM(`「再試一次」確認期間${kind} → 不重新整理`, async (timers, useNet) => {
    const s = mlModule({ __views: ML_VIEWS, ...(keep ? { __keep: keep } : {}) });
    const o = await mlOpen(s, 'desktop', { others: { 'ft-other': {} } });
    await timers.fire(ENTRY_MS);
    const net = useNet('manual');
    await mlClick(mlRetryBtn(o.appEl));
    await leave();
    const before = net.reloads;   // 登出本身會整頁重載
    await net.release();
    assert.equal(net.reloads, before);
    if (keep || kind === '同功能換分頁') {
      assert.equal(mlShown(o.appEl), 'problem');
      assert.equal(mlRetryBtn(o.appEl).textContent, '再試一次', '回到可再按');
      await mlClick(mlRetryBtn(o.appEl));
      assert.equal(net.reloads, before + 1);
    }
  });
}

for (const [kind, attrs, value] of [
  ['小幫手打到一半', { 'data-role': 'aih-input' }, '虛構的問題'],
  ['有對話框開著', { class: 'dialog-overlay' }, '']
]) {
  await atM(`功能頁「再試一次」${kind} → 不重新整理、提示按「再試一次」`, async (timers, useNet) => {
    const s = mlModule();
    const o = await mlOpen(s);
    await s.fail();
    const net = useNet();
    ftPut(attrs, value);
    await mlClick(mlRetryBtn(o.appEl));
    assert.equal(net.reloads, 0);
    assert.equal(mlShown(o.appEl), 'problem');
    assertLatestToast('還有沒送出的內容，處理完再按一次「再試一次」', 'warn');
  });
}

await atM('功能頁「再試一次」有保留中的功能 → 先問', async (timers, useNet) => {
  const s = mlModule();
  const o = await mlOpen(s, 'desktop', { hash: '#/ft-other/overview', others: { 'ft-other': { __keep: ML_KEEP_MS } } });
  await ftGo(ML_HASH);
  await s.fail();
  const net = useNet();
  const answer = async (label) => {
    const dlg = fakeDocument.body.querySelector('.dialog-overlay');
    assert.ok(dlg, '有跳詢問框');
    await mlClick(findDescendant(dlg, (n) => n.tagName === 'BUTTON' && n.innerHTML === label));
  };
  await mlClick(mlRetryBtn(o.appEl));
  await answer('先不要');
  assert.equal(net.reloads, 0);
  await mlClick(mlRetryBtn(o.appEl));
  await answer('重新整理');
  assert.equal(net.reloads, 1);
});

for (const [kind, settle] of [['回來了', (s) => s.arrive()], ['失敗', (s) => s.fail()]]) {
  for (const [to, hash] of [['「我」頁', '#/account'], ['別的功能', '#/ft-other/overview']]) {
    await atM(`載入中就去${to}，之後本體${kind} → 不蓋掉新畫面、計時器清掉`, async (timers) => {
      const s = mlModule();
      const o = await mlOpen(s, 'desktop', { others: { 'ft-other': {} } });
      await ftGo(hash);
      assert.deepEqual(mlCounts(timers), [0, 0]);
      await settle(s);
      assert.equal(s.mounts.length, 0);
      assert.equal(mlHost(o.appEl), null);
      assert.equal(mlFind(o.appEl, 'data-role', 'module-load-error'), null);
      assert.equal(mlFind(o.appEl, 'data-role', 'module-loading'), null);
      assert.equal(o.hash(), hash);
      mlNoWarn();
    });
  }
}

await atM('載入中就登出 → 計時器清掉、遲到的本體不 mount', async (timers) => {
  const s = mlModule();
  const o = await mlOpen(s);
  assert.deepEqual(mlCounts(timers), [1, 1]);
  __setTransport(async () => ({ ok: true, data: {} }));
  await mlClick(mlFind(o.appEl, 'data-nav', '__logout__'));
  assert.deepEqual(mlCounts(timers), [0, 0]);
  await s.arrive();
  assert.equal(s.mounts.length, 0);
});

await atM('非保留型：離開後再點回來 → 照舊重新載入（新的一輪計時）', async (timers) => {
  const s = mlModule();
  const o = await mlOpen(s);
  await timers.fire(ENTRY_MS);
  await ftGo('#/account');
  await ftGo(ML_HASH);
  assert.equal(s.late.entries.length, 2);
  assert.equal(mlShown(o.appEl), 'blank');
  assert.deepEqual(mlCounts(timers), [1, 1]);
});

for (const [kind, settle] of [['逾時', (s, timers) => timers.fire(ENTRY_MS)], ['失敗', (s) => s.fail()]]) {
  for (const [look, name] of [['desktop', '桌面'], ['mobile', '手機']]) {
    await atM(`保留型（${name}）：離開後才${kind} → 再點回來看到提示，不是空白`, async (timers) => {
      const s = mlModule({ __keep: ML_KEEP_MS });
      const o = await mlOpen(s, look);
      await mlGo(o, '#/account');
      await settle(s, timers);
      assert.equal(mlHost(o.appEl).hidden, true, '藏著的容器，不蓋掉現在的畫面');
      assert.equal(o.hash(), '#/account');
      if (o.st) await mlGo(o, '#/apps');
      await ftGo(ML_HASH);
      assert.equal(mlShown(o.appEl), 'problem');
      assert.equal(!!mlHost(o.appEl).hidden, false);
      mlNoWarn();
      if (kind === '逾時') {
        await s.arrive();
        assert.equal(mlShown(o.appEl), 'mounted');
        assert.equal(s.mounts.length, 1);
      }
    });
  }
}

await atM('保留型：藏著的時候本體回來 → mount 一次、回來看到功能不是提示', async (timers) => {
  const s = mlModule({ __keep: ML_KEEP_MS });
  const o = await mlOpen(s);
  await timers.fire(ENTRY_MS);
  await ftGo('#/account');
  await s.arrive();
  await ftGo(ML_HASH);
  assert.equal(mlShown(o.appEl), 'mounted');
  assert.equal(s.mounts.length, 1);
  assert.equal(s.mounts[0].children, 0);
});

await atM('保留型：載入中離開、保留時間到被卸掉 → 本體計時器一起清掉', async (timers) => {
  const s = mlModule({ __keep: ML_KEEP_MS });
  const o = await mlOpen(s);
  await ftGo('#/account');
  assert.equal(timers.count(ENTRY_MS), 1, '藏著時照常計時');
  await timers.fire(ML_KEEP_MS);
  assert.equal(mlHost(o.appEl), null);
  assert.deepEqual(mlCounts(timers), [0, 0]);
  await s.arrive();
  assert.equal(s.mounts.length, 0);
});

await atM('同功能換分頁時還在載 → 提示留著，回來後用最新的分頁 mount 一次', async (timers) => {
  const s = mlModule({ __views: ML_VIEWS });
  const o = await mlOpen(s);
  await timers.fire(ENTRY_MS);
  await ftGo('#/ft-late/detail');
  assert.equal(mlShown(o.appEl), 'problem');
  assert.equal(s.late.entries.length, 1);
  await s.arrive();
  assert.deepEqual(s.mounts.map((m) => m.view), ['detail']);
});

// ---- 手機圖示頁 ----

const mlWaitShown = (appEl) => { const w = mlFind(appEl, 'data-role', 'menu-wait'); return !!w && !w.hidden; };
const mlLoadingCount = (appEl) => findAllDescendants(appEl, (n) => !n.children.length && n.textContent === '載入中…').length;
const mlTabs = () => [1, 2, 3, 4].map((i) => ({ id: 'd' + i, name: '虛構項目' + i }));

await atM('手機嵌入頁圖示頁：本體不回 → 全程只有一個「載入中…」，圖示頁等待收掉後接著顯示、10 秒後提示；回來後變圖示頁', async (timers) => {
  const s = mlModule({ __dyn: true }, { onMount: (ctx) => ctx.tabs(mlTabs()) });
  const o = await mlOpen(s, 'mobile', { hash: '#/ft-late' });
  assert.ok(mlWaitShown(o.appEl));
  await timers.fire(ML_DELAY_MS);
  assert.equal(mlLoadingCount(o.appEl), 1, '不重複兩個「載入中…」');
  assert.equal(mlShown(o.appEl), 'blank');
  await timers.fire(PROBE_MS);   // 圖示頁等嵌入頁的 8 秒：收掉後不可以露出空白
  assert.ok(!mlWaitShown(o.appEl));
  assert.equal(mlShown(o.appEl), 'loading');
  await timers.fire(ENTRY_MS);
  assert.equal(mlShown(o.appEl), 'problem');
  assert.equal(o.hash(), '#/ft-late');
  mlNoWarn();
  await s.arrive();
  assert.equal(s.mounts.length, 1);
  assert.equal(s.mounts[0].children, 0);
  assert.ok(icMenu(o.appEl) && !icMenu(o.appEl).hidden, '項目來了自己換回圖示頁');
  assert.equal(icItems(o.appEl).length, 4);
});

await atM('手機嵌入頁圖示頁：本體馬上失敗 → 收掉「載入中…」顯示提示；再試一次回到同一個網址', async (timers, useNet) => {
  const s = mlModule({ __dyn: true });
  const o = await mlOpen(s, 'mobile', { hash: '#/ft-late' });
  await s.fail();
  assert.ok(!mlWaitShown(o.appEl));
  assert.equal(mlLoadingCount(o.appEl), 0);
  assert.equal(mlShown(o.appEl), 'problem');
  assert.equal(mlHost(o.appEl).classList.contains('m-behind'), false);
  const net = useNet();
  await mlClick(mlRetryBtn(o.appEl));
  assert.equal(net.reloads, 1);
  assert.equal(o.hash(), '#/ft-late');
});

await atM('手機嵌入頁圖示頁：已經知道項目時提示藏在圖示頁後面；點進項目看得到', async (timers) => {
  let calls = 0;
  const first = { default: { mount: async (el, ctx) => { ctx.tabs(mlTabs()); } } };
  const hang = ftDeferred();
  const s = { body: { __dyn: true, __entry: () => (++calls === 1 ? Promise.resolve(first) : hang.promise) } };
  const o = await mlOpen(s, 'mobile', { hash: '#/ft-late' });
  assert.equal(icItems(o.appEl).length, 4);
  await mlGo(o, '#/account');
  await ftGo('#/ft-late');
  assert.equal(icItems(o.appEl).length, 4);
  await timers.fire(ML_DELAY_MS);
  await timers.fire(ENTRY_MS);
  assert.ok(icMenu(o.appEl) && !icMenu(o.appEl).hidden, '圖示頁還在');
  assert.ok(mlHost(o.appEl).classList.contains('m-behind'), '提示不蓋住圖示頁');
  assert.equal(mlShown(o.appEl), 'problem');
  await mlClick(icItems(o.appEl)[1]);
  assert.equal(mlHost(o.appEl).classList.contains('m-behind'), false);
  assert.equal(mlShown(o.appEl), 'problem');
  assert.equal(o.hash(), '#/ft-late/d2');
});

for (const [kind, settle] of [['逾時', (s, timers) => timers.fire(ENTRY_MS)], ['失敗', (s) => s.fail()]]) {
  await atM(`手機嵌入頁圖示頁（保留型）：離開後才${kind} → 再點回來看到提示，不是「載入中…」也不是空白`, async (timers) => {
    const s = mlModule({ __dyn: true, __keep: ML_KEEP_MS });
    const o = await mlOpen(s, 'mobile', { hash: '#/ft-late' });
    await mlGo(o, '#/account');
    await settle(s, timers);
    await ftGo('#/ft-late');
    assert.ok(!mlWaitShown(o.appEl));
    assert.equal(mlLoadingCount(o.appEl), 0);
    assert.equal(mlShown(o.appEl), 'problem');
    assert.equal(mlHost(o.appEl).classList.contains('m-behind'), false);
  });
}

for (const [look, name] of [['mobile', '手機'], ['mobile-old', '手機 ?ui=old']]) {
  await atM(`${name}圖示頁（一般功能）：點進項目看到提示；返回圖示頁不被蓋住、再點進去還在`, async (timers) => {
    const views = [1, 2, 3, 4].map((i) => ({ id: 'v' + i, name: '虛構分頁' + i, requires: [] }));
    const s = mlModule({ __views: views });
    const o = await mlOpen(s, look, { hash: '#/ft-late' });
    assert.equal(icItems(o.appEl).length, 4);
    assert.equal(s.late.entries.length, 0, '圖示頁不靠本體');
    await mlClick(icItems(o.appEl)[0]);
    await timers.fire(ML_DELAY_MS);
    assert.equal(mlShown(o.appEl), 'loading');
    await timers.fire(ENTRY_MS);
    assert.equal(mlShown(o.appEl), 'problem');
    await mlClick(mBack(o.appEl));
    assert.ok(icMenu(o.appEl), '回到圖示頁');
    assert.equal(mlHost(o.appEl).hidden, true);
    await mlClick(icItems(o.appEl)[1]);
    assert.equal(mlShown(o.appEl), 'problem');
    assert.equal(mlHost(o.appEl).hidden, false);
  });
}

// ---- mount() 自己拋錯（2026-12-24）：留在功能頁放提示卡，不說「沒有權限」 ----

const MF_PROBLEM = ['這個功能出了問題，暫時打不開', '其他功能不受影響。再試一次還是不行的話，請截圖回報。', '再試一次', '回首頁'];
const mfShown = MF_PROBLEM.join('|');
const mfError = () => new Error('掛載失敗（測試）');
const mfThrow = () => { throw mfError(); };              // 同步拋錯
const mfReject = async () => { throw mfError(); };       // 非同步 reject
const mfHalf = async (host) => { host.appendChild(fakeDocument.createElement('form')); await null; throw mfError(); };
const mfCards = (appEl) => findAllDescendants(appEl, (n) => n.getAttribute && n.getAttribute('data-role') === 'module-load-error').length;
const mfForms = (appEl) => findAllDescendants(appEl, (n) => n.tagName === 'FORM').length;
/** 期間的 console.error 收起來：斷言殼有記下來 */
async function mfQuiet(fn) {
  const real = console.error;
  const logs = [];
  console.error = (...args) => { logs.push(args.map(String).join(' ')); };
  try { await fn(); } finally { console.error = real; }
  return logs;
}

for (const [look, name] of ML_LOOKS) {
  for (const [kind, mount] of [['同步拋錯', mfThrow], ['非同步 reject', mfReject], ['畫到一半才拋錯', mfHalf]]) {
    await atM(`${name}：mount ${kind} → 留在功能頁、提示卡、不說沒有權限`, async (timers) => {
      const s = mlModule();
      const o = await mlOpen(s, look);
      const logs = await mfQuiet(() => s.late.arrive(0, { mount }));
      assert.equal(mlShown(o.appEl), mfShown, '只有提示卡：畫到一半的清掉、沒有錯誤原文');
      assert.equal(mlHost(o.appEl).children.length, 1);
      assert.equal(mfForms(o.appEl), 0);
      assert.equal(!!mlHost(o.appEl).hidden, false);
      assert.equal(o.hash(), ML_HASH);
      mlNoWarn();
      assert.ok(logs.some((x) => x.includes('模組掛載失敗') && x.includes('掛載失敗（測試）')), 'console.error 照舊');
      for (const label of ['再試一次', '回首頁']) assert.ok(mlBtn(o.appEl, label).classList.contains('btn'));
      assert.deepEqual(mlCounts(timers), [0, 0]);
      await mlClick(mlBtn(o.appEl, '回首頁'));
      assert.equal(o.hash(), '#/home');
      assert.equal(mlHost(o.appEl), null);
      assert.equal(mfCards(o.appEl), 0);
    });
  }
}

await atM('mount 拋錯後模組遲到的程式寫舊容器 → 提示卡不受影響', async () => {
  const s = mlModule();
  const o = await mlOpen(s);
  let old = null;
  await mfQuiet(() => s.late.arrive(0, { mount: async (host) => { old = host; throw mfError(); } }));
  old.innerHTML = '';
  old.appendChild(fakeDocument.createElement('form'));
  assert.equal(mlShown(o.appEl), mfShown);
  assert.equal(mfForms(o.appEl), 0);
});

for (const [kind, unmount] of [
  ['正常', (host) => {}],
  ['會清掉容器', (host) => { host.innerHTML = ''; }],
  ['自己也拋錯', () => { throw new Error('卸載也失敗（測試）'); }],
  ['非同步、之後才清容器', async (host) => { await flush(2); host.innerHTML = ''; }],
  ['非同步 reject', async () => { throw new Error('卸載也失敗（測試）'); }],
  ['永遠不回', () => new Promise(() => {})]
]) {
  await atM(`mount 拋錯 → 叫一次 unmount（${kind}）、提示卡還在；離開不再叫`, async () => {
    const s = mlModule();
    const o = await mlOpen(s);
    let held = null;
    let calls = 0;
    await mfQuiet(async () => {
      await s.late.arrive(0, { mount: async (host) => { held = host; throw mfError(); }, unmount: () => { calls += 1; return unmount(held); } });
      await flush(20);
    });
    assert.equal(calls, 1);
    assert.equal(mlShown(o.appEl), mfShown);
    await ftGo('#/account');
    await ftGo('#/home');
    assert.equal(calls, 1, '離開不重複卸載');
    assert.equal(mfCards(o.appEl), 0);
  });
}

await atM('mount 拋錯的提示卡：同功能換分頁 → 不拋錯、卡留著、不叫 onRoute', async () => {
  const s = mlModule({ __views: ML_VIEWS });
  const o = await mlOpen(s);
  let routed = 0;
  await mfQuiet(() => s.late.arrive(0, { mount: mfReject, onRoute: () => { routed += 1; } }));
  await ftGo('#/ft-late/detail');
  assert.equal(mlShown(o.appEl), mfShown);
  assert.equal(o.hash(), '#/ft-late/detail');
  assert.equal(routed, 0);
});

await atM('mount 拋錯後沒有權限／不存在的網址仍是「沒有權限」回首頁', async () => {
  const s = mlModule();
  const o = await mlOpen(s);
  await mfQuiet(() => s.late.arrive(0, { mount: mfReject }));
  await ftGo('#/ft-late/no-such');
  assert.equal(o.hash(), '#/home');
  assertLatestToast('沒有權限', 'warn');
});

for (const [to, hash] of [['「我」頁', '#/account'], ['別的功能', '#/ft-other/overview'], ['首頁', '#/home']]) {
  await atM(`mount 還沒完就去${to}，之後才拋錯（一般型）→ 不蓋新畫面、照樣卸載一次`, async () => {
    const s = mlModule();
    const o = await mlOpen(s, 'desktop', { others: { 'ft-other': {} } });
    const d = ftDeferred();
    let calls = 0;
    await s.late.arrive(0, { mount: () => d.promise, unmount: () => { calls += 1; } });
    await ftGo(hash);
    await mfQuiet(async () => { d.rej(mfError()); await flush(20); });
    assert.equal(o.hash(), hash);
    assert.equal(mlHost(o.appEl), null);
    assert.equal(mfCards(o.appEl), 0);
    assert.equal(calls, 1);
    mlNoWarn();
  });
}

for (const [look, name] of [['desktop', '桌面'], ['mobile', '手機']]) {
  await atM(`保留型（${name}）：離開後 mount 才拋錯 → 再點回來看到提示卡，不是空白`, async (timers) => {
    const s = mlModule({ __keep: ML_KEEP_MS });
    const o = await mlOpen(s, look);
    const d = ftDeferred();
    let calls = 0;
    await s.late.arrive(0, { mount: (host) => { host.appendChild(fakeDocument.createElement('form')); return d.promise; }, unmount: () => { calls += 1; } });
    await mlGo(o, '#/account');
    await mfQuiet(async () => { d.rej(mfError()); await flush(20); });
    assert.equal(mlHost(o.appEl).hidden, true, '藏著的容器，不蓋掉現在的畫面');
    assert.equal(o.hash(), '#/account');
    if (o.st) await mlGo(o, '#/apps');
    await ftGo(ML_HASH);
    assert.equal(mlShown(o.appEl), mfShown);
    assert.equal(!!mlHost(o.appEl).hidden, false);
    assert.equal(mfForms(o.appEl), 0);
    mlNoWarn();
    await timers.fire(ML_KEEP_MS);
    await ftGo('#/account');
    await timers.fire(ML_KEEP_MS);
    assert.equal(mlHost(o.appEl), null, '保留時間到照常拿掉');
    assert.equal(calls, 1, '不重複卸載');
  });
}

await atM('舊的那次 mount 遲到失敗、同一功能已經重新掛好 → 不卸載到新的那份', async () => {
  const s = mlModule();
  const o = await mlOpen(s);
  const d = ftDeferred();
  let mounts = 0;
  let calls = 0;
  await s.late.arrive(0, { mount: (host) => { mounts += 1; if (mounts === 1) return d.promise; host.appendChild(fakeDocument.createElement('form')); return undefined; }, unmount: () => { calls += 1; } });
  await ftGo('#/account');
  await ftGo(ML_HASH);
  assert.equal(mounts, 2);
  await mfQuiet(async () => { d.rej(mfError()); await flush(20); });
  assert.equal(calls, 0);
  assert.equal(mlShown(o.appEl), 'mounted');
});

await atM('mount 還沒完就登出，之後才拋錯 → 不寫任何東西', async () => {
  const s = mlModule({ __keep: ML_KEEP_MS });
  const o = await mlOpen(s);
  const d = ftDeferred();
  await s.late.arrive(0, { mount: () => d.promise });
  __setTransport(async () => ({ ok: true, data: {} }));
  await mlClick(mlFind(o.appEl, 'data-nav', '__logout__'));
  await mfQuiet(async () => { d.rej(mfError()); await flush(20); });
  assert.equal(mfCards(getAppEl()), 0);
  mlNoWarn();
});

for (const [look, name] of [['desktop', '桌面'], ['mobile', '手機']]) {
  await atM(`${name}：mount 拋錯後「再試一次」檔抓得到 → 重新整理一次、網址不變`, async (timers, useNet) => {
    const s = mlModule();
    const o = await mlOpen(s, look);
    await mfQuiet(() => s.late.arrive(0, { mount: mfReject }));
    const net = useNet('offline');
    await mlClick(mlRetryBtn(o.appEl));
    assert.equal(net.reloads, 0);
    assert.equal(mlShown(o.appEl), mfShown);
    net.mode = 'ok';
    await mlClick(mlRetryBtn(o.appEl));
    assert.equal(net.reloads, 1);
    assert.equal(o.hash(), ML_HASH);
  });
}

await atM('mount 拋錯後「再試一次」確認中離開 → 不重新整理', async (timers, useNet) => {
  const s = mlModule();
  const o = await mlOpen(s);
  await mfQuiet(() => s.late.arrive(0, { mount: mfReject }));
  const net = useNet('manual');
  await mlClick(mlRetryBtn(o.appEl));
  await ftGo('#/account');
  await net.release();
  assert.equal(net.reloads, 0);
});

await atM('手機嵌入頁圖示頁：還在等項目時 mount 拋錯 → 收掉「載入中…」、看得到提示卡', async (timers) => {
  const s = mlModule({ __dyn: true });
  const o = await mlOpen(s, 'mobile', { hash: '#/ft-late' });
  assert.ok(mlWaitShown(o.appEl));
  await mfQuiet(() => s.late.arrive(0, { mount: mfHalf }));
  assert.ok(!mlWaitShown(o.appEl));
  assert.equal(mlLoadingCount(o.appEl), 0);
  assert.equal(mlShown(o.appEl), mfShown);
  assert.equal(mlHost(o.appEl).classList.contains('m-behind'), false);
  assert.equal(o.hash(), '#/ft-late');
});

await atM('手機嵌入頁圖示頁：交出項目後才拋錯 → 圖示頁照舊（同 load.fail），點進項目看得到提示卡、卡留著', async () => {
  const s = mlModule({ __dyn: true });
  const o = await mlOpen(s, 'mobile', { hash: '#/ft-late' });
  await mfQuiet(() => s.late.arrive(0, { mount: async (host, ctx) => { ctx.tabs(mlTabs()); throw mfError(); } }));
  assert.ok(icMenu(o.appEl) && !icMenu(o.appEl).hidden);
  assert.ok(mlHost(o.appEl).classList.contains('m-behind'));
  assert.equal(mlShown(o.appEl), mfShown);
  await mlClick(icItems(o.appEl)[1]);
  assert.equal(mlHost(o.appEl).classList.contains('m-behind'), false);
  assert.equal(mlShown(o.appEl), mfShown);
  assert.equal(o.hash(), '#/ft-late/d2');
});

await atM('手機圖示頁（一般功能）：回到圖示頁後 mount 才拋錯 → 圖示頁不動，點進項目看得到提示卡', async () => {
  const views = [1, 2, 3, 4].map((i) => ({ id: 'v' + i, name: '虛構分頁' + i, requires: [] }));
  const s = mlModule({ __views: views });
  const o = await mlOpen(s, 'mobile', { hash: '#/ft-late' });
  await mlClick(icItems(o.appEl)[0]);
  const d = ftDeferred();
  await s.late.arrive(0, { mount: () => d.promise });
  await mlClick(mBack(o.appEl));
  await mfQuiet(async () => { d.rej(mfError()); await flush(20); });
  assert.ok(icMenu(o.appEl), '圖示頁還在');
  assert.equal(mlHost(o.appEl).hidden, true);
  await mlClick(icItems(o.appEl)[1]);
  assert.equal(mlHost(o.appEl).hidden, false);
  assert.equal(mlShown(o.appEl), mfShown);
});

// ============================================================
// 2026-12-24 manifest 下載失敗／驗證不過的功能：開它的網址不可以寫「沒有權限」
// ============================================================

const MB_MSG = '這個功能暫時載入不了，請關掉這個頁面，重新打開再試';
const mbToasts = () => { const stack = findToastStack(); return stack ? stack.children.map((x) => x.innerHTML) : []; };
const MB_KINDS = [
  ['下載失敗', () => Promise.reject(new TypeError('Failed to fetch dynamically imported module（測試）'))],
  ['驗證不過', () => Promise.resolve({ default: { id: 'mb-bad' } })],
  ['沒有 export default', () => Promise.resolve({})]
];
const mbOk = () => makeManifest({ id: 'mb-ok', ns: 'mbok', requires: ['mbok.read'], views: [{ id: 'overview', name: '總覽', requires: [] }, { id: 'priv', name: '私有', requires: ['mbok.write'] }], body: { mount: async (host) => { host.appendChild(fakeDocument.createElement('form')); } } });
const mbBad = () => makeManifest({ id: 'mb-bad', ns: 'mbbad', requires: ['mbbad.read'], views: [{ id: 'overview', name: '總覽', requires: [] }], body: { mount: async () => undefined } });
const mbPerms = ['mbok.read', 'mbbad.read'];

/** state：直接放進第一筆歷史的標籤（手機重整後，殼的標籤還在） */
async function mbOpen(load, { mobile, hash = '#/home', state } = {}) {
  await resetGlobalState();
  MODULES.push({ id: 'mb-ok', load: () => Promise.resolve({ default: mbOk() }) }, { id: 'mb-bad', load });
  seedSession({ id: 'u-mb', name: '虛構同仁', role: 'manager', node: '' }, mbPerms);
  let st = null;
  if (mobile) { st = makePhone(hash); if (state) st.list[0].state = state; } else fakeWindow.location.hash = hash;
  const win = fakeWindow;
  await mfQuiet(async () => { await freshShellImport(); await flush(20); });
  return { appEl: getAppEl(), st, hash: () => (st ? st.list[st.i].hash : win.location.hash) };
}
const mbGo = async (hash) => { fakeWindow.location.hash = hash; await flush(20); };
const mbMounted = (appEl) => !!findDescendant(appEl, (n) => n.getAttribute && (n.getAttribute('data-host') === 'mb-ok' || n.getAttribute('data-keep') === 'mb-ok'));

for (const [kind, load] of MB_KINDS) {
  for (const [name, mobile] of [['電腦', false], ['手機', true]]) {
    await atM(`${name}：manifest ${kind} → 直接開它的網址：新提示、回首頁`, async () => {
      for (const hash of ['#/mb-bad', '#/mb-bad/overview', '#/mb-bad/whatever?x=1']) {
        const o = await mbOpen(load, { mobile, hash });
        assert.equal(o.hash(), '#/home', hash);
        assert.deepEqual(mbToasts(), [MB_MSG], hash);
      }
    });

    await atM(`${name}：manifest ${kind} → 開著系統時換到它的網址：新提示、回首頁；其他功能照常`, async () => {
      const o = await mbOpen(load, { mobile });
      assert.deepEqual(mbToasts(), [], '首頁不多加提示');
      await mbGo('#/mb-bad/overview');
      assert.equal(o.hash(), '#/home');
      assert.deepEqual(mbToasts(), [MB_MSG]);
      await mbGo('#/mb-ok/overview');
      assert.equal(o.hash(), '#/mb-ok/overview');
      assert.ok(mbMounted(o.appEl), '其他功能照常掛載');
      assert.deepEqual(mbToasts(), [MB_MSG], '沒有多的提示');
    });

    await atM(`${name}：manifest ${kind} 時，沒權限的分頁、不存在的分頁、亂打的網址仍是「沒有權限」`, async () => {
      for (const hash of ['#/mb-ok/priv', '#/mb-ok/no-such', '#/no-such-module', '#/no-such-module/overview']) {
        const o = await mbOpen(load, { mobile });
        await mbGo(hash);
        assert.equal(o.hash(), '#/home', hash);
        assert.deepEqual(mbToasts(), ['沒有權限'], hash);
      }
    });
  }

  for (const [lvl, label, hash] of [
    ['項目頁', { ma: 1, pos: 1, lvl: 'item', mod: 'mb-bad', page: 'home', base: 0, up: 0 }, '#/mb-bad/overview'],
    ['圖示頁', { ma: 1, pos: 1, lvl: 'menu', mod: 'mb-bad', page: 'home', base: 0, up: 0 }, '#/mb-bad']
  ]) {
    await atM(`手機：停在${lvl}重新整理、這次 manifest ${kind} → 新提示、回首頁`, async () => {
      const o = await mbOpen(load, { mobile: true, hash, state: label });
      assert.equal(o.hash(), '#/home');
      assert.deepEqual(mbToasts(), [MB_MSG]);
    });
  }
}

await atM('手機：停在項目頁重新整理、權限剛被拿掉 → 仍是「沒有權限」回首頁', async () => {
  const label = { ma: 1, pos: 1, lvl: 'item', mod: 'mb-ok', page: 'home', base: 0, up: 0 };
  const o = await mbOpen(() => Promise.resolve({ default: mbBad() }), { mobile: true, hash: '#/mb-ok/priv', state: label });
  assert.equal(o.hash(), '#/home');
  assert.deepEqual(mbToasts(), ['沒有權限']);
});

await atM('manifest 正常但整個功能沒權限 → 仍是「沒有權限」', async () => {
  await resetGlobalState();
  MODULES.push({ id: 'mb-ok', load: () => Promise.resolve({ default: mbOk() }) }, { id: 'mb-bad', load: () => Promise.resolve({ default: mbBad() }) });
  seedSession({ id: 'u-mb', name: '虛構同仁', role: 'manager', node: '' }, ['mbok.read']);
  await freshShellImport();
  await flush(20);
  await mbGo('#/mb-bad/overview');
  assert.equal(fakeWindow.location.hash, '#/home');
  assert.deepEqual(mbToasts(), ['沒有權限']);
});

for (const [kind, secondOk] of [['這次載得到', true], ['這次還是失敗', false]]) {
  await atM(`登出再登入（${kind}）→ 以新的清單為準`, async () => {
    let fail = true;
    const o = await mbOpen(() => (fail ? Promise.reject(new TypeError('Failed to fetch（測試）')) : Promise.resolve({ default: mbBad() })));
    __setTransport(async (req) => (req.action === 'login'
      ? { ok: true, data: { token: 'tok-mb2', user: { id: 'u-mb2', name: '虛構二號', role: 'manager', node: '' }, perms: ['mbok.read'] } }
      : { ok: true, data: {} }));
    await mlClick(mlFind(o.appEl, 'data-nav', '__logout__'));
    fail = !secondOk;
    o.appEl.querySelector('#login-username').value = 'u-mb2';
    o.appEl.querySelector('#login-password').value = 'password-for-test';
    await mfQuiet(async () => {
      o.appEl.querySelector('[data-role="form"]').dispatchEvent(makeEvent('submit', { preventDefault() {} }));
      await flush(30);
    });
    assert.equal(o.appEl.querySelector('#login-username'), null, '登入成功');
    await mbGo('#/mb-bad/overview');
    assert.equal(o.hash(), '#/home');
    assert.equal(mbToasts().at(-1), secondOk ? '沒有權限' : MB_MSG);
  });
}

await atM('registry：每列的 id 與那份 manifest 的 id 相同、不重複', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../platform/registry.js', import.meta.url), 'utf8');
  const rows = [...src.matchAll(/\{ id: '([^']+)', load: \(\) => import\('(\.\.\/modules\/[^']+\/manifest\.js)'\) \}/g)];
  assert.equal(rows.length, (src.match(/import\('\.\.\/modules\//g) || []).length, '每一列都有 id');
  for (const [, id, path] of rows) {
    const mod = await import(new URL(path, new URL('../platform/registry.js', import.meta.url)).href);
    assert.equal(mod.default.id, id, path);
  }
  assert.equal(new Set(rows.map((r) => r[1])).size, rows.length);
});

// ============================================================
// 2026-12-24 我的資料 → 設定：清單不可卡在「讀取中…」，讀不到的功能原本關掉的提醒不可以被存檔打開
// ============================================================

const AP_NOTE = (n) => `${n} 個功能暫時讀不到，它們的提醒設定維持原樣。`;
const AP_ALL_FAIL = '功能清單暫時讀不到，請稍後再試。';
const AP_NONE = '你目前用得到的功能都不會跳提醒，沒有要設定的。';
const AP_ON = { alerts: async () => [] };
const apDept = (dept) => ({ __manifest: { dept } });
/** ctx.api 要打得到平台後端的假模組（ns＝backend＝platform，同真的「我的資料」） */
const AP_PLATFORM = { ns: 'platform', backend: 'platform', requires: ['platform.read'] };

/** 開「我的資料 → 設定」（真的 settings.js ＋殼的 ctx.alertPrefs）。saves＝送出的 alerts_off；manual＝存檔回應由測試放行 */
async function apOpen(bodies, { muted = [], manual = false, look = 'desktop' } = {}) {
  const s = { saves: [], release: [] };
  const me = {
    __manifest: { ...AP_PLATFORM, alertSettings: true },
    mount: async (el, ctx) => { s.stop = mountSettings(el, ctx); },
    unmount: () => { if (s.stop) s.stop(); }
  };
  const mobile = look === 'mobile';
  const appEl = await ftOpen({ me, ...bodies }, {
    muted, hash: '#/me/overview', oldUi: look.endsWith('-old'),
    before: () => {
      fakeWindow.localStorage = localStorage;
      fakeDocument.head = fakeDocument.createElement('head');   // 存檔後重算提醒會預載程式檔
      const guard = globalThis.fetch;
      globalThis.fetch = (url, opts) => {
        let req = null;
        try { req = JSON.parse(opts.body); } catch (e) { req = null; }
        if (!req || req.action !== 'myPrefsSave') return guard(url, opts);
        s.saves.push([...req.payload.alerts_off].sort());
        const res = () => ({ status: 200, json: async () => ({ ok: true, data: { alerts_off: req.payload.alerts_off, updated_at: '2026-12-24 10:00:00' } }) });
        if (!manual) return Promise.resolve(res());
        return new Promise((done) => s.release.push(async (ok = true) => { done(ok ? res() : { status: 200, json: async () => ({ ok: false, error: '系統忙碌（測試）' }) }); await flush(20); }));
      };
      if (mobile) fakeWindow.matchMedia = () => ({ matches: true, addEventListener() {} });
    }
  });
  s.appEl = appEl;
  return s;
}

const apRows = (s) => findAllDescendants(s.appEl, (n) => n.getAttribute && n.getAttribute('data-role') === 'alert-pref').map((n) => n.getAttribute('data-module'));
const apBox = (s, id) => findDescendant(s.appEl, (n) => n.tagName === 'INPUT' && n.getAttribute('data-mod') === id);
const apLine = (s, text) => findDescendant(s.appEl, (n) => n.tagName === 'P' && n.textContent === text);
const apNotes = (s) => findAllDescendants(s.appEl, (n) => n.tagName === 'P' && /讀不到|讀取中|都不會跳提醒/.test(n.textContent)).map((n) => n.textContent);
const apGroups = (s) => findAllDescendants(s.appEl, (n) => n.classList && n.classList.contains('ap-grp'))
  .map((g) => [findDescendant(g, (n) => n.tagName === 'H3').textContent, ...findAllDescendants(g, (n) => n.getAttribute('data-role') === 'alert-pref').map((n) => n.getAttribute('data-module'))]);
async function apToggle(s, id) {
  const box = apBox(s, id);
  assert.ok(box, `找得到開關 ${id}`);
  box.checked = !box.checked;
  box.dispatchEvent({ type: 'change', target: box, bubbles: true });
  await flush(20);
}

for (const [look, name] of [['desktop', '桌面'], ['desktop-old', '桌面 ?ui=old'], ['mobile', '手機']]) {
  await atM(`設定（${name}）：一個功能一直不回 → 時限到先列讀得到的，下方寫 1 個讀不到`, async (timers) => {
    const s = await apOpen({ 'ft-on': AP_ON, 'ft-hang': ftLate().body }, { look });
    assert.deepEqual(apNotes(s), ['讀取中…']);
    await timers.fire(ENTRY_MS);
    assert.deepEqual(apRows(s), ['ft-on']);
    assert.deepEqual(apNotes(s), [AP_NOTE(1)]);
    assert.equal(timers.count(ENTRY_MS), 0);
  });
}

await atM('設定：載入失敗的功能寫讀不到、不顯示開關（不用等時限）', async (timers) => {
  const s = await apOpen({ 'ft-on': AP_ON, 'ft-bad': ftBroken().body, 'ft-bad2': ftBroken().body });
  assert.deepEqual(apRows(s), ['ft-on']);
  assert.deepEqual(apNotes(s), [AP_NOTE(2)]);
  assert.equal(timers.count(ENTRY_MS), 0);
});

for (const [kind, make] of [['載入失敗', () => ftBroken().body], ['超過時限', () => ftLate().body]]) {
  await atM(`設定：${kind}的功能原本是關的，切換別的開關 → 送出的 alerts_off 仍含它；沒權限的功能也保留`, async (timers) => {
    const s = await apOpen({ 'ft-on': AP_ON, 'ft-two': AP_ON, 'ft-hide': make() }, { muted: ['ft-hide', 'ft-gone', 'ft-two'] });
    await timers.fire(ENTRY_MS);
    await apToggle(s, 'ft-on');
    assert.deepEqual(s.saves, [['ft-gone', 'ft-hide', 'ft-on', 'ft-two']]);
    await apToggle(s, 'ft-two');
    assert.deepEqual(s.saves[1], ['ft-gone', 'ft-hide', 'ft-on'], '畫面上打開的那個要拿掉');
  });
}

await atM('設定：全部讀得到時，沒權限功能原本關掉的也保留', async () => {
  const s = await apOpen({ 'ft-on': AP_ON }, { muted: ['ft-gone'] });
  await apToggle(s, 'ft-on');
  assert.deepEqual(s.saves, [['ft-gone', 'ft-on']]);
});

await atM('設定：連續切兩個開關（第一個還在存）→ 第二次送出兩個都在，藏著的也在', async (timers) => {
  const s = await apOpen({ 'ft-on': AP_ON, 'ft-two': AP_ON, 'ft-hide': ftBroken().body }, { muted: ['ft-hide'], manual: true });
  await apToggle(s, 'ft-on');
  await apToggle(s, 'ft-two');
  assert.equal(s.saves.length, 1);
  await s.release[0]();
  await s.release[1]();
  assert.deepEqual(s.saves, [['ft-hide', 'ft-on'], ['ft-hide', 'ft-on', 'ft-two']]);
});

await atM('設定：存檔失敗照舊退回原狀', async () => {
  const s = await apOpen({ 'ft-on': AP_ON, 'ft-hide': ftBroken().body }, { muted: ['ft-hide'], manual: true });
  await apToggle(s, 'ft-on');
  await s.release[0](false);
  assert.equal(apBox(s, 'ft-on').checked, true);
  assert.equal(apBox(s, 'ft-on').disabled, false);
});

await atM('設定：遲到載入完成 → 補上那一列（順序照原規則），原有開關不重畫、存檔中的狀態不動', async (timers) => {
  const lateA = ftLate();
  const lateB = ftLate();
  const lateQuiet = ftLate({ hooks: {} });
  const s = await apOpen({
    'ft-a': { ...AP_ON, ...apDept('hr') },
    'ft-b': { ...lateB.body, ...apDept('hr') },
    'ft-c': { ...AP_ON, ...apDept('hr') },
    'ft-d': { ...lateA.body, ...apDept('ops') },
    'ft-q': lateQuiet.body,
    'ft-z': { ...AP_ON, ...apDept('it') }
  }, { muted: ['ft-b'], manual: true });
  await timers.fire(ENTRY_MS);
  assert.deepEqual(apGroups(s), [['人資部門', 'ft-a', 'ft-c'], ['資訊部門', 'ft-z']]);
  assert.deepEqual(apNotes(s), [AP_NOTE(3)]);
  const before = apBox(s, 'ft-a');
  await apToggle(s, 'ft-a');
  assert.equal(before.disabled, true, '存檔中');
  await lateB.arrive();
  assert.deepEqual(apGroups(s), [['人資部門', 'ft-a', 'ft-b', 'ft-c'], ['資訊部門', 'ft-z']]);
  assert.equal(apBox(s, 'ft-b').checked, false, '原本關掉的補上來仍是關的');
  assert.equal(apBox(s, 'ft-a'), before, '原有開關是同一個節點');
  assert.deepEqual([before.disabled, before.checked], [true, false]);
  assert.deepEqual(apNotes(s), [AP_NOTE(2)]);
  await lateA.arrive();
  assert.deepEqual(apGroups(s), [['營運部門', 'ft-d'], ['人資部門', 'ft-a', 'ft-b', 'ft-c'], ['資訊部門', 'ft-z']]);
  await lateQuiet.arrive();
  assert.deepEqual(apNotes(s), [], '不會跳提醒的功能回來：只扣件數');
  assert.equal(apRows(s).length, 5);
  await s.release[0]();
  assert.equal(before.disabled, false);
  await apToggle(s, 'ft-b');
  await s.release[1]();
  assert.deepEqual(s.saves[1], ['ft-a'], '補上來的開關能存');
});

await atM('設定：遲到的才載入失敗 → 維持讀不到', async (timers) => {
  const late = ftLate();
  const s = await apOpen({ 'ft-on': AP_ON, 'ft-hang': late.body });
  await timers.fire(ENTRY_MS);
  await late.fail();
  assert.deepEqual(apNotes(s), [AP_NOTE(1)]);
  assert.deepEqual(apRows(s), ['ft-on']);
});

await atM('設定：全部讀不到 → 不寫「都不會跳提醒」；遲到回來補出完整清單', async (timers) => {
  const one = ftLate();
  const two = ftLate();
  const s = await apOpen({ 'ft-a': one.body, 'ft-b': two.body });
  await timers.fire(ENTRY_MS);
  assert.deepEqual(apNotes(s), [AP_ALL_FAIL]);
  await two.arrive();
  assert.deepEqual(apRows(s), ['ft-b']);
  assert.deepEqual(apNotes(s), [AP_NOTE(1)]);
  await one.arrive();
  assert.deepEqual(apRows(s), ['ft-a', 'ft-b']);
  assert.deepEqual(apNotes(s), []);
  await apToggle(s, 'ft-a');
  assert.deepEqual(s.saves, [['ft-a']]);
});

await atM('設定：讀不到的回來後都不會跳提醒 → 才寫「都不會跳提醒」', async (timers) => {
  const one = ftLate({ hooks: {} });
  const s = await apOpen({ 'ft-a': one.body });
  await timers.fire(ENTRY_MS);
  assert.deepEqual(apNotes(s), [AP_ALL_FAIL]);
  await one.arrive();
  assert.deepEqual(apNotes(s), [AP_NONE]);
});

await atM('設定：全部正常 → 跟原本一樣（沒有多的行、沒有等時限）', async (timers) => {
  const s = await apOpen({ 'ft-a': AP_ON, 'ft-b': AP_ON, 'ft-quiet': {} });
  assert.deepEqual(apRows(s), ['ft-a', 'ft-b']);
  assert.deepEqual(apNotes(s), []);
  const wrap = findDescendant(s.appEl, (n) => n.classList && n.classList.contains('ap-wrap'));
  assert.deepEqual(wrap.children.map((n) => n.className), ['card', 'card ap-grp']);
  assert.equal(timers.count(ENTRY_MS), 0);
  const none = await apOpen({ 'ft-quiet': {} });
  assert.deepEqual(apNotes(none), [AP_NONE]);
});

for (const [kind, leave] of [
  ['離開設定頁', async () => ftGo('#/account')],
  ['登出', async (s) => { __setTransport(async () => ({ ok: true, data: {} })); await mlClick(mlFind(s.appEl, 'data-nav', '__logout__')); }]
]) {
  await atM(`設定：${kind}後遲到的結果不寫入`, async (timers) => {
    const late = ftLate();
    const s = await apOpen({ 'ft-on': AP_ON, 'ft-hang': late.body });
    await timers.fire(ENTRY_MS);
    const box = apBox(s, 'ft-on');
    let host = box;
    while (host && !(host.getAttribute && host.getAttribute('data-host') === 'me')) host = host.parentNode;
    await leave(s);
    await late.arrive();
    assert.equal(findDescendant(host, (n) => n.tagName === 'INPUT' && n.getAttribute('data-mod') === 'ft-hang'), null);
    assert.equal(timers.count(ENTRY_MS), 0);
  });
}

// ============================================================
// 2026-12-24 外部審查（#278＋#280）：重試中換頁、整頁一把鎖、登出中不重新整理、首頁併請求要收掉
// ============================================================

for (const [when, order] of [['確認還沒完新的一輪就失敗', 'fail-first'], ['確認先結束、新的一輪才失敗', 'probe-first'], ['確認一直沒回、新的一輪先失敗', 'no-probe']]) {
  for (const [look, opts] of [['桌面', {}], ['手機 ?ui=old', { mobile: true, oldUi: true }]]) {
    await atM(`審查1（${look}）：首頁「再讀一次」確認中切到待處理，${when} → 有結果，不停在讀取中`, async (timers, useNet) => {
      const late = ftLate({ shared: false });
      const appEl = await ftOpen({ 'ft-late': late.body }, opts);
      await late.fail(0);
      const net = useNet('manual');
      await ftRetry(appEl, 'ft-late');
      await ftGo('#/todo');
      assert.ok(late.entries.length > 1, '待處理頁重新載入本體');
      const failNew = async () => { for (let i = 1; i < late.entries.length; i++) await late.fail(i); };
      if (order === 'probe-first') { await net.release(); await failNew(); } else await failNew();
      if (order === 'fail-first') await net.release();
      assert.deepEqual(ftList(appEl).empty, [[FT_FAIL, false]]);
      assert.equal(net.reloads, 0);
    });
  }
}

await atM('審查1：確認中切到待處理、新的一輪一直不回 → 時限到讀不到', async (timers, useNet) => {
  const late = ftLate({ shared: false });
  const appEl = await ftOpen({ 'ft-late': late.body });
  await late.fail(0);
  const net = useNet('manual');
  await ftRetry(appEl, 'ft-late');
  await ftGo('#/todo');
  await net.release();
  await timers.fire(ENTRY_MS);
  assert.deepEqual(ftList(appEl).empty, [[FT_FAIL, false]]);
});

const probed = (net) => [...new Set(net.calls.map((c) => c.name).filter((n) => n !== '/').map((n) => n.split('/')[1]))].sort();

for (const [kind, mode, reloads] of [['抓得到', 'ok', 1], ['抓不到', 'offline', 0]]) {
  await atM(`審查2：首頁兩張卡連按（檔${kind}）→ 只確認一組，另一張維持「再讀一次」`, async (timers, useNet) => {
    const appEl = await ftOpen({ 'ft-a': ftBroken().body, 'ft-b': ftBroken().body });
    const net = useNet('manual');
    net.after = mode;
    await ftRetry(appEl, 'ft-a');
    await ftRetry(appEl, 'ft-b');
    assert.deepEqual(probed(net), ['ft-a']);
    assert.deepEqual(ftCard(appEl, 'ft-b'), ['暫時讀不到']);
    assert.ok(ftHasRetry(appEl, 'ft-b'));
    await net.release();
    assert.equal(net.reloads, reloads);
    if (!reloads) {   // 鎖放掉了：另一張可以按
      net.mode = 'ok';
      await ftRetry(appEl, 'ft-b');
      assert.equal(net.reloads, 1);
    }
  });
}

await atM('審查2：首頁確認中點進壞掉的功能按「再試一次」→ 不發第二組、鈕維持可按', async (timers, useNet) => {
  const appEl = await ftOpen({ 'ft-late': ftBroken().body, 'ft-b': ftBroken().body });
  const net = useNet('manual');
  await ftRetry(appEl, 'ft-b');
  await ftGo('#/ft-late/overview');
  await mlClick(mlRetryBtn(appEl));
  assert.deepEqual(probed(net), ['ft-b']);
  assert.equal(mlRetryBtn(appEl).textContent, '再試一次');
  await net.release();
  assert.equal(net.reloads, 0);
  await mlClick(mlRetryBtn(appEl));
  assert.equal(net.reloads, 1);
});

await atM('審查2：功能頁確認中回首頁按「再讀一次」→ 不發第二組、卡片不停在讀取中', async (timers, useNet) => {
  const appEl = await ftOpen({ 'ft-late': ftBroken().body, 'ft-b': ftBroken().body }, { hash: '#/ft-late/overview' });
  Object.assign(fakeWindow.location, { pathname: '/', search: '' });
  const net = useNet('manual');
  await mlClick(mlRetryBtn(appEl));
  await ftGo('#/home');
  await ftRetry(appEl, 'ft-b');
  assert.deepEqual(probed(net), ['ft-late']);
  assert.deepEqual(ftCard(appEl, 'ft-b'), ['暫時讀不到']);
  await net.release();
  assert.equal(net.reloads, 0);
});

const slowLogout = () => {
  const d = ftDeferred();
  __setTransport(async (req) => (req.action === 'logout' ? d.promise : { ok: true, data: {} }));
  return async () => { d.res({ ok: true, data: {} }); await flush(20); };
};

for (const where of ['首頁', '功能頁']) {
  await atM(`審查3：${where}確認中按登出，後端還沒回時確認成功 → 不重新整理`, async (timers, useNet) => {
    const appEl = await ftOpen({ 'ft-late': ftBroken().body }, where === '首頁' ? {} : { hash: '#/ft-late/overview' });
    const net = useNet('manual');
    if (where === '首頁') await ftRetry(appEl, 'ft-late'); else await mlClick(mlRetryBtn(appEl));
    const finish = slowLogout();
    await mlClick(mlFind(appEl, 'data-nav', '__logout__'));
    await net.release();
    assert.equal(net.reloads, 0, '重新整理會砍掉還在路上的登出請求');
    const before = net.calls.length;
    await finish();
    assert.equal(net.calls.length, before);
  });
}

await atM('審查3：登出進行中再按「再讀一次」→ 不確認、不重新整理', async (timers, useNet) => {
  const appEl = await ftOpen({ 'ft-late': ftBroken().body });
  const net = useNet('ok');
  const finish = slowLogout();
  await mlClick(mlFind(appEl, 'data-nav', '__logout__'));
  const b = mlFind(appEl, 'data-hn-retry', 'ft-late');
  if (b) await mlClick(b);
  assert.deepEqual([net.calls.length, net.reloads], [0, 0]);
  await finish();
});

await at('審查3：登出中途失敗 → 之後「再讀一次」照常可用', async () => {
  const appEl = await ftOpen({ 'ft-late': ftBroken().body });
  const net = ftNet('ok');
  const body = fakeDocument.body;
  const append = body.appendChild;
  body.appendChild = () => { throw new Error('登出中斷（測試）'); };   // ui.loading(true) 在呼叫後端前就丟錯
  ftUnhandled.length = 0;
  try {
    dispatchClick(mlFind(appEl, 'data-nav', '__logout__'));
    await flush(20);
    body.appendChild = append;
    uiLoading(false);
    assert.equal(ftUnhandled.length, 1, '登出確實中途丟錯');
    await ftRetry(appEl, 'ft-late');
    assert.equal(net.reloads, 1);
  } finally { body.appendChild = append; net.restore(); ftUnhandled.length = 0; }
});

/** 同時讀兩個可併的：回傳實際送出的 action */
async function hbSend(ctx) {
  const sent = [];
  const guard = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    const req = JSON.parse(opts.body);
    sent.push(req.action);
    return { status: 200, json: async () => (req.action === 'batchRead' ? { ok: true, data: { results: req.payload.items.map(() => ({ ok: true, data: {} })) } } : { ok: true, data: {} }) };
  };
  try {
    ctx.api.call('ft-probe', 'staffList');
    ctx.api.call('ft-probe', 'regionList');
    await new Promise((res) => setTimeout(res, 150));
  } finally { globalThis.fetch = guard; }
  return sent.sort();
}

await atM('審查4：一個功能本體永不回 → 滿時限這一批就算結束；時限前、其他功能還在讀時照舊併', async (timers) => {
  let ctx;
  const slow = ftDeferred();
  const probe = { __manifest: AP_PLATFORM, alerts: async (c) => { ctx = c; return []; } };
  __setHomeFast(true);
  try {
    await ftOpen({ 'ft-probe': probe, 'ft-slow': { alerts: () => slow.promise }, 'ft-hang': ftLate().body });
    assert.deepEqual(await hbSend(ctx), ['batchRead'], '時限前照舊併');
    await timers.fire(ENTRY_MS);
    assert.deepEqual(await hbSend(ctx), ['batchRead'], '還有功能的提醒在讀：不提早結束');
    slow.res([]);
    await flush(20);
    assert.deepEqual(await hbSend(ctx), ['regionList', 'staffList'], '這一批結束');
  } finally { __setHomeFast(null); }
});

// ============================================================
// 2026-12-24 重新整理前用 GET cache:'reload' 刷新程式檔（WebKit 記著失敗結果）：盡力而為、最多 3 秒
// ============================================================

for (const where of ['首頁', '功能頁']) {
  const open = async (body, others = {}) => {
    const appEl = await ftOpen({ 'ft-late': body, ...others }, where === '首頁' ? {} : { hash: '#/ft-late/overview' });
    const press = () => (where === '首頁' ? ftRetry(appEl, 'ft-late') : mlClick(mlRetryBtn(appEl)));
    return { appEl, press };
  };

  await atM(`${where}：HEAD 全過後才發 GET reload（不含首頁）、內容收完才重新整理`, async (timers, useNet) => {
    const o = await open(ftBroken().body);
    const net = useNet('manual');
    await o.press();
    assert.equal(net.gets.length, 0, 'HEAD 還沒回不發 GET');
    await net.release();
    assert.deepEqual(net.gets.map((c) => c.name), ['modules/ft-late/index.js']);
    assert.deepEqual([net.read, net.reloads, net.getTimers.size], [1, 1, 0]);
  });

  await atM(`${where}：GET 永不回 → 3 秒後仍重新整理一次`, async (timers, useNet) => {
    const o = await open(ftBroken().body);
    const net = useNet();
    net.getMode = 'hang';
    await o.press();
    assert.deepEqual([net.gets.length, net.reloads, net.getTimers.size], [1, 0, 1]);
    if (where === '功能頁') await o.press();   // 首頁刷新中卡片是「讀取中…」，沒有鈕可按
    assert.equal(net.gets.length, 1, '刷新中再按不發第二組');
    await net.getTimeout();
    assert.deepEqual([net.reloads, net.getTimers.size], [1, 0]);
  });

  for (const [kind, mode] of [['連不上', 'fail'], ['回 503', '503'], ['內容傳到一半斷', 'cut']]) {
    await atM(`${where}：GET ${kind} → 照樣重新整理`, async (timers, useNet) => {
      const o = await open(ftBroken().body);
      const net = useNet();
      net.getMode = mode;
      await o.press();
      assert.deepEqual([net.gets.length, net.reloads, net.getTimers.size], [1, 1, 0]);
    });
  }

  await atM(`${where}：HEAD 失敗 → 不發 GET、不重新整理`, async (timers, useNet) => {
    const o = await open(ftBroken().body);
    const net = useNet('offline');
    await o.press();
    assert.deepEqual([net.gets.length, net.reloads], [0, 0]);
  });

  for (const [kind, act] of [
    ['離開', async () => ftGo('#/account')],
    ['登出', async (o) => { slowLogout(); await mlClick(mlFind(o.appEl, 'data-nav', '__logout__')); }],
    ['本體自己回來', async (o, late) => late.arrive()]
  ]) {
    await atM(`${where}：GET 刷新期間${kind} → 不重新整理、也不跳詢問框`, async (timers, useNet) => {
      const late = ftLate();
      const o = await open(late.body, { 'ft-other': { __keep: ML_KEEP_MS } });
      await ftGo('#/ft-other/overview');
      await ftGo(where === '首頁' ? '#/home' : '#/ft-late/overview');
      await timers.fire(ENTRY_MS);
      const net = useNet();
      net.getMode = 'hang';
      await o.press();
      assert.equal(net.gets.length, 1);
      await act(o, late);
      await net.getTimeout();
      assert.equal(net.reloads, 0);
      assert.equal(fakeDocument.body.querySelector('.dialog-overlay'), null);
    });
  }
}

// ============================================================
// 營運工具只開放小辛辣、墨竹亭（2026-12-24）× 手機版 A 版：用真的 manifest 與 embed.js
//   品牌不符的人後端不給 platform.storeops（test/storeops-brand.mock.test.mjs）；這裡驗手機的殼拿到這種權限時的行為
// ============================================================

const OPS_BASE = 'https://dzy-bulletin.github.io/dzy-store/';
const DUTY_URL = OPS_BASE + '?only=duty';
const SCHED_URL = OPS_BASE + '?only=schedule';
const TICKET = 'a'.repeat(64);

/** 手機開真的三個嵌入模組；回傳 uses＝要過哪幾種入場券、left＝被導去哪裡 */
async function opsPhone(perms, startHash, before) {
  await resetGlobalState();
  fakeDocument.head = fakeDocument.createElement('head');   // 真模組 id 在 preload-map 裡，殼會往 head 插 modulepreload
  const uses = [], left = [];
  globalThis.fetch = async (url, o) => {
    const b = JSON.parse((o && o.body) || '{}');
    if (b.action === 'ssoTicket') { uses.push(b.payload.use); return { json: async () => ({ ok: true, data: { ticket: TICKET } }) }; }
    return { json: async () => ({ ok: false, error: '(mock)' }) };
  };
  for (const id of ['storeops', 'attendance', 'schedule']) MODULES.push({ load: () => import(`../modules/${id}/manifest.js`) });
  seedSession({ id: 'u191', name: '測試員', role: 'staff', node: '' }, perms);
  const st = makePhone(startHash);
  const replace = fakeWindow.location.replace;
  fakeWindow.location.replace = (u) => { if (String(u).startsWith('http')) left.push(String(u)); else replace(u); };
  if (before) before(st);
  await freshShellImport();
  await flush(30);
  // 收尾不裝回哨兵：一開就在模組頁時殼 2.5 秒後才補算側邊欄（NAV_BADGE_DEFER_MS），晚到的呼叫仍要落在假 fetch。這一段放在整支最後
  const done = () => { globalThis.fetch = async () => ({ json: async () => ({ ok: false, error: '(mock)' }) }); };
  return { st, uses, left, appEl: getAppEl(), hash: () => st.list[st.i].hash, done };
}
const opsFrames = (appEl) => findAllDescendants(appEl, (x) => x.getAttribute && x.getAttribute('data-role') === 'store-frame');
const mTile = (appEl, id) => findDescendant(appEl, (x) => x.getAttribute && x.getAttribute('data-role') === 'm-tile' && x.getAttribute('data-module') === id);

await at('手機×品牌限制：沒有 platform.storeops 的人，功能頁沒有營運工具；直接開網址都回首頁＋「沒有權限」，沒有圖示頁、沒有嵌入頁', async () => {
  for (const perms of [['platform.att', 'platform.sched'], ['platform.sched'], []]) {
    for (const h of ['#/storeops', '#/storeops/main', '#/storeops/checklist', '#/storeops/purchase?x=1', '#/storeops?tab=checklist', '#/storeops?return=' + encodeURIComponent(OPS_BASE)]) {
      const c = await opsPhone(perms, h);
      try {
        assert.equal(c.hash(), '#/home', h);
        assertLatestToast('沒有權限', 'warn');
        assert.equal(icMenu(c.appEl), null, h);
        assert.equal(opsFrames(c.appEl).length, 0, h);
        assert.deepEqual([c.uses, c.left], [[], []], h + '：不要入場券、不導走');
      } finally { c.done(); }
    }
    const c = await opsPhone(perms, '');
    try {
      dispatchClick(mTab(c.appEl, 'apps')); await flush();
      assert.equal(mTile(c.appEl, 'storeops'), null, '功能頁沒有營運工具');
      fakeWindow.location.hash = '#/storeops'; await flush(20);
      assert.equal(c.hash(), '#/home'); assertLatestToast('沒有權限', 'warn');
    } finally { c.done(); }
  }
});

await at('手機×品牌限制：歷史紀錄還留著營運工具的圖示頁／某一項（重新整理、同一台換人）→ 回首頁，不會停在圖示頁', async () => {
  for (const [lvl, h] of [['menu', '#/storeops'], ['item', '#/storeops/checklist']]) {
    const c = await opsPhone(['platform.sched'], h, (st) => { st.list[0] = { state: { ma: 1, pos: 2, lvl, mod: 'storeops', page: 'home', base: 0, up: lvl === 'menu' ? 0 : 1 }, hash: h }; });
    try {
      assert.equal(c.hash(), '#/home', lvl);
      assert.equal(icMenu(c.appEl), null, lvl);
      assert.equal(opsFrames(c.appEl).length, 0, lvl);
    } finally { c.done(); }
  }
});

await at('手機×登入導回：沒有該模組選單的人帶 ?return=（考勤／排班網址）→ 取券導回營運系統，不掛模組', async () => {
  for (const [h, url, use] of [
    ['#/attendance?return=' + encodeURIComponent(DUTY_URL), DUTY_URL, 'duty'],
    ['#/schedule?return=' + encodeURIComponent(SCHED_URL), SCHED_URL, 'schedule'],
    ['#/storeops?return=' + encodeURIComponent(DUTY_URL), DUTY_URL, 'duty']
  ]) {
    for (const how of ['一開就是這個網址', '已在系統裡改網址']) {
      const c = await opsPhone([], how === '一開就是這個網址' ? h : '');
      try {
        if (how === '已在系統裡改網址') { fakeWindow.location.hash = h; await flush(30); }
        assert.deepEqual(c.uses, [use], h + how);
        assert.deepEqual(c.left, [url + '#sso=' + TICKET], h + how);
        assert.equal(opsFrames(c.appEl).length, 0, h + how);
      } finally { c.done(); }
    }
  }
});

await at('手機×品牌限制：有 platform.storeops 的人照常：功能頁點進去 → 載入中 → 圖示頁 → 某一項；直接開某一項也進得去', async () => {
  const c = await opsPhone(['platform.storeops'], '');
  try {
    dispatchClick(mTab(c.appEl, 'apps')); await flush();
    dispatchClick(mTile(c.appEl, 'storeops')); await flush(30);
    assert.equal(c.hash(), '#/storeops');
    const [frame] = opsFrames(c.appEl);
    assert.ok(frame, '嵌入頁已掛');
    const sent = [];
    frame.contentWindow = { postMessage: (m) => sent.push(m) };
    const nav = (cur) => fakeWindow.dispatchEvent(makeEvent('message', { origin: 'https://dzy-bulletin.github.io', source: frame.contentWindow,
      data: { type: 'dzy-store-nav', v: 1, items: ['home', 'purchase', 'checklist'].map((id) => ({ id, label: id })), cur } }));
    nav('home'); await flush();
    assert.deepEqual(icItems(c.appEl).map((x) => x.getAttribute('data-view')), ['home', 'purchase', 'checklist']);
    assert.equal(c.hash(), '#/storeops');
    dispatchClick(icItems(c.appEl)[1]); await flush();
    assert.equal(c.hash(), '#/storeops/purchase');
    assert.ok(sent.some((m) => m.type === 'dzy-store-go' && m.id === 'purchase'));
  } finally { c.done(); }
  const d = await opsPhone(['platform.storeops'], '#/storeops/checklist');
  try {
    assert.equal(d.hash(), '#/storeops/checklist');
    assert.equal(opsFrames(d.appEl).length, 1);
  } finally { d.done(); }
});

await at('手機×登入導回：有該模組選單的人帶 ?return= → 掛載時照樣取券導回（手機先走圖示頁那條路）', async () => {
  for (const [perm, mod, url, use] of [['platform.att', 'attendance', DUTY_URL, 'duty'], ['platform.sched', 'schedule', SCHED_URL, 'schedule'], ['platform.storeops', 'storeops', OPS_BASE, 'ops']]) {
    const c = await opsPhone([perm], `#/${mod}?return=` + encodeURIComponent(url));
    try {
      assert.deepEqual([c.uses, c.left], [[use], [url + '#sso=' + TICKET]], mod);
    } finally { c.done(); }
  }
});

// ============================================================
// 收尾
// ============================================================

t('全程沒有任何一次呼叫落到未被 mock 的真實 fetch', () => {
  // AI 小幫手（2026-11-02）：登入後殼會掛 platform/helper，開頁打一次 /svc/ai-help 的 status；這裡的哨兵會讓它失敗＝按鈕不出現，是預期行為，不算流出
  // 提醒開關（2026-11-17）：進系統時背景打一次 myPrefsGet，失敗就照本機快取（全部開著），一樣是預期行為
  const leaked = realNetworkCalls.filter((u) => !/\/platform\/svc\/ai-help$/.test(String(u)) && !/#myPrefsGet$/.test(String(u)));
  assert.equal(leaked.length, 0, JSON.stringify(leaked));
});

if (failed > 0) {
  console.error('\n失敗清單：');
  for (const { name, err } of failures) {
    console.error(`  x ${name}`);
    console.error(`    ${err && err.stack ? err.stack : err}`);
  }
}
console.log(`\n通過 ${passed}/${passed + failed}`);
process.exit(failed > 0 ? 1 : 0);
