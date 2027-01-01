/**
 * platform/shell.js — 殼：開機、路由、導覽、掛載／卸載模組 (T1-8)
 *
 * 正本規格：docs/spec.md §4.5（manifest 格式）、§4.6（模組本體 mount/unmount/badge）、
 * §4.7（ctx 形狀）、§4.9（路由字串）、§6.1（開機流程）、§6.2（導覽兩層）。
 *
 * ⚠ 分層鐵律（本檔存在的理由）：這一支完全不認識任何一個具體模組。
 * 它只認得 registry.js 給的清單（每個項目是驗證過的 manifest 物件），
 * 一路只透過 manifest.id／manifest.ns／manifest.backend／manifest.views／manifest.entry
 * 這些「資料」在動作，不對任何特定字串值做 if 判斷。加一個新模組只要 registry.js
 * 多一行，這支程式碼一個字都不必改——這是這個任務唯一的失敗判準。
 *
 * 生命週期規則（任務指示第 6 點）：
 *   - 切「模組」前，先呼叫前一個模組本體的 unmount()（如果有），再呼叫新模組的
 *     mount(el, ctx)；mount() 若回傳函式，那個函式也視同 unmount，一併記錄、
 *     切走時一併呼叫。
 *   - 同一個模組內部切分頁，不重新 mount/unmount 整個模組——第二層分頁列（依
 *     manifest.views 動態產生）只是路由跳轉的觸發器。殼會「原地」更新模組已經拿到
 *     的那個 ctx 物件的 viewId／params（不是換一個新物件，模組可能已經把 ctx 存起來），
 *     並在模組有實作選填的 onRoute(ctx) 時呼叫它一次；沒實作的模組行為不變
 *     （spec §4.6／§4.7，2026-08-15 對抗審查後補的契約，修正原本 ctx 沒有分頁狀態的缺陷）。
 *
 * 導覽只跑一次路由（2026-08-15 對抗審查後修正）：navigateTo(hash) 只改 window.location.hash，
 * 真的改變時完全依賴瀏覽器隨後觸發的 hashchange 事件去跑 route()，不在這裡再直接呼叫一次
 * ——原本「改 hash 又立刻呼叫 route()」在 hash 真的變動時會讓 hashchange 事件重複觸發一次
 * route()，模組因此被掛載兩次。只有「設成目前這個值」這種瀏覽器不會觸發 hashchange 的情況
 * （例如點目前已經在的那一頁），才由 navigateTo 自己補呼叫一次 route()，維持「點下去一定會
 * 重新走一次路由」的行為。
 *
 * 開機（spec §6.1）：restore() 成功 → 進首頁；失敗 → 顯示登入頁（platform/views/login.js，
 * 已完成、不改）。登入成功時 login.js 會呼叫 app.onSuccess()，這裡接手往下走。
 *
 * 未登入的第二道保險（任務指示第 8 點）：即使有人手動改網址列的 hash，
 * 全域的 hashchange 監聽器一開頭就檢查 auth.getUser()，沒有身分一律不處理。
 */

'use strict';

import * as auth from './auth.js';
import { call as backendCall, setSessionExpiredHandler, beginHomeBatch } from './api.js';
import { setDryRunNotifier, isDryRun } from './dryrun.js';
import * as ui from './ui.js';
import * as fmt from './fmt.js';
import { loadManifests } from './registry.js';
import { DEPARTMENTS, WORK_GROUPS, homeFastAllowed } from './config.js';
import { readHomeBadges, writeHomeBadges, clearHomeBadges } from './home-cache.js';
import { reportManifest, OPEN_HOOKS } from './manifest-check.js';
import { render as renderLogin } from './views/login.js';
import { sanitizeTabs, pickDynamicView, alertViewId, tabLinkOf, TAB_ID_RE } from './tabs.js';
import { TODO_GROUPS, groupOf, cleanWhen, taipeiToday, mergeTodos } from './todo.js';
import { HOME_SEGS, cacheEntry, doneBarText, cardState, emptyState, segCounts, rowShown, homeSections, homeWhoText, nameRoleText, cleanSubTags, homeDateLong, homeHeadline } from './home-today.js';
import * as alertPrefs from './alert-prefs.js';
import * as fontSize from './font-size.js';
import { preloadModules, registerDeviceCache } from './preload.js';
import { PRELOAD } from './preload-map.js';
import * as mnav from './mobile-nav.js';
import { svgOf, moduleIcon, viewIcon } from './line-icons.js';

/** spec §4.6：badge() 逾時上限 5 秒，逾時視同 null（不得讓首頁壞掉）。 */
const BADGE_TIMEOUT_MS = 5000;
const BADGE_FAILED = Symbol('badge-failed');
/**
 * 首頁與「待處理」頁讀模組本體（entry()，動態 import）的時限（2026-12-24）：檔案請求一直不回、也不失敗時，
 * 先當「讀不到」，不讓畫面停在「讀取中…」。時限到不放棄：之後本體真的載入完成，首頁與待處理清單（loadHomeGroup）
 * 照常讀 alerts()／badge()、「我送出的」「已處理」補跑那個功能的掛鉤（fillSegList），蓋掉「讀不到」。
 * 只有快速核准遲到的不補卡片（切分頁或重進會重讀），免得正在按的卡片被重畫。
 * 取 10 秒、不用 alerts() 的 5 秒：首頁一次同時載入全部功能的程式檔（preload.js 只加 modulepreload，沒有排隊、
 * 不限同時數，所以呼叫 entry() 當下就開始載，時限從那裡起算），程式檔合計壓縮後約 800KB，慢速手機網路第一次要好幾秒。
 */
const HOME_ENTRY_TIMEOUT_MS = 10000;
/** 首頁「再讀一次」、功能頁「再試一次」重新整理前，確認程式檔抓不抓得到最多等多久 */
const HOME_PROBE_TIMEOUT_MS = 8000;
/** 確認抓得到之後，用 GET 刷新程式檔最多等多久（整組） */
const RELOAD_REFRESH_TIMEOUT_MS = 3000;
/** 進功能時本體過這麼久還沒到才顯示「載入中…」（正常很快就到，不閃一下）；時限同 HOME_ENTRY_TIMEOUT_MS */
const MOUNT_LOADING_DELAY_MS = 400;
/** alerts() 正常回 undefined：這次當作模組沒實作 alerts()（有 badge 數字顯示「N 件待處理」，否則模組說明），不顯示「沒有待辦」 */
const ALERTS_NONE = Symbol('alerts-none');

// ============================================================
// 模組層級狀態
// ============================================================

let rootEl = null;

let navDesktopEl = null;
let sideNavEl = null;
let sideUserEl = null;
let pageTitleEl = null;
let pageSubEl = null;
let viewNavEl = null;
let viewContentEl = null;
/** 保留中的嵌入模組（manifest.keepAlive 毫秒，2026-10-20 Eason：切走保留 30 分鐘、登出管理系統一起登出）：
 *  每個這種模組掛在自己的容器（keepRootEl 底下），切走時只藏起來、不 unmount，iframe 不會重新載入。 */
let keepRootEl = null;
let currentHost = null;
const parked = new Map();   // moduleId → { host, body, unmount, ctx, timer }
/** 本體還沒到（或到不了）的功能容器 → 那一次載入的狀態（watchModuleLoad） */
const moduleLoads = new Map();
/** 本體 → 最近一次交給它 mount() 的 ctx：舊的那次掛載遲到失敗時，不可卸載到新的那一份 */
const lastMount = new WeakMap();
/** 每離開一次目前畫面就 +1：功能頁「再試一次」確認到一半離開就作廢 */
let leaveSeq = 0;

/** registry 載入、驗證過的全部 manifest（不論這個使用者有沒有權限） */
let allManifests = [];
/** 依 can() 過濾出「這個使用者有權限」的 manifest 清單——首頁卡片與第一層導覽只認這份 */
let permittedModules = [];
/** 這次登入沒載到（下載失敗、驗證不過）的功能 id：開它的網址不能說「沒有權限」 */
let failedModuleIds = [];

/** 目前掛載的模組（manifest）與分頁 id；home 畫面時兩者皆為 null */
let currentModule = null;
let currentView = null;
/** 目前掛載的模組本體（index.js 的 default export），供切走時呼叫它的 unmount() */
let currentModuleBody = null;
/** 目前掛載呼叫 mount() 時回傳的函式（若有），視同額外一個 unmount，切走時也要呼叫 */
let currentMountUnmount = null;
/** 目前掛載模組拿到的那個 ctx 物件（spec §4.7）——同模組內換分頁／params 改變時，
 *  要原地更新這個物件本身的 viewId／params，不能換一個新物件（模組可能已經存起來）。 */
let currentCtx = null;
/** 動態分頁（platform/tabs.js）：模組 id → 該模組最近一次交來的分頁 */
const dynTabs = {};

/** 手機版（≤860px，2026-11-06）：上方一行頁名、底部四格。電腦版由 CSS 藏起來。 */
let mBarEl = null;
let mTitleEl = null;
let mBackEl = null;
let mTabsEl = null;
/** 目前在哪個殼頁面（home／apps／todo／account）；模組畫面時為 null */
let currentShellPage = null;
/** 最近一次的殼頁面：模組頁的「‹」回這裡 */
let lastShellPage = 'home';
/** 各模組 badge()／alerts() 的最近一次結果：moduleId → {items, badge, failed}（首頁與「待處理」共用） */
const alertCache = {};
/** 每個模組最新一輪的首頁讀取：moduleId → 那一輪的物件。超過時限的舊一輪遲到時，靠它知道自己被取代了 */
const homeEntryLoads = {};
/** 已寫上畫面的是第幾輪：`n/<moduleId>` 件數、`a/<moduleId>` 提醒。模組叫的重算（ctx.refreshBadges）會跟別輪重疊，舊的晚到不可以蓋掉新的 */
const homeApplied = {};
let homeSeq = 0;
/** 叫過重算的模組：moduleId → 最近一次重算是第幾輪 */
const homeAsked = {};
/** 首頁「再讀一次」正在確認能不能重新整理的功能：moduleId → 當時那一輪讀取（homeEntryLoads） */
const homeReloads = {};

// ------------------------------------------------------------
// 首頁少等（2026-11-10，開關 config.js HOME_FAST／?homefast=1）：先顯示「上次件數」（灰色、更新中），最新資料到了就換掉。
// 只存 badge 數字（platform/home-cache.js），絕不存提醒文字。開關關閉時下面每一處都不執行（不讀不寫 localStorage）。
// ------------------------------------------------------------
function homeFastOn() {
  try { return homeFastAllowed(); } catch (e) { return false; }
}
/** 這次登入已經拿到最新 badge 的模組（這些不再用上次件數蓋） */
const freshBadge = new Set();
/** 目前畫面上還在用「上次件數」顯示的模組：moduleId → 件數 */
const staleBadge = {};
/** 本次登入累積的最新件數（寫回 localStorage 用） */
const latestCounts = {};
const STALE_TITLE = '上次的件數，更新中';
const STALE_OFF_TITLE = '上次的件數，這次沒有更新到';
let latestBaseLoaded = false;

function homeStorage() {
  try { return window.localStorage; } catch (e) { return null; }
}

// ============================================================
// 小工具：DOM 建構（不用 innerHTML 塞結構——需要能被查、能被點的節點一律用
// createElement／appendChild 組，innerHTML 只用來清空)
// ============================================================

function el(tag, attrs, children) {
  const node = document.createElement(tag);
  if (attrs) {
    for (const key of Object.keys(attrs)) {
      const value = attrs[key];
      if (value === undefined || value === null) continue;
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else node.setAttribute(key, value);
    }
  }
  if (children) {
    for (const child of children) if (child) node.appendChild(child);
  }
  return node;
}

function clearChildren(node) {
  if (!node || !node.children) return;
  while (node.children.length) node.removeChild(node.children[0]);
  // 直接用 textContent 寫進去的文字不在 children 裡，也要清（2026-12-23：從「待處理」切到「我」標題黏成「待處理＋姓名」）
  if (node.textContent) node.textContent = '';
}

/** 由 startEl 往上找第一個帶有 attrName（可指定 attrValue）的祖先節點，找不到回 null。 */
function findAncestorWithAttr(startEl, attrName, attrValue) {
  let node = startEl;
  while (node && typeof node.getAttribute === 'function') {
    const v = node.getAttribute(attrName);
    if (v !== null && v !== undefined && (attrValue === undefined || v === attrValue)) return node;
    node = node.parentNode;
  }
  return null;
}

/** 在 root 底下深度優先找第一個符合 predicate 的子孫節點。 */
function findDescendant(root, predicate) {
  if (!root || !root.children) return null;
  for (const child of root.children) {
    if (predicate(child)) return child;
    const found = findDescendant(child, predicate);
    if (found) return found;
  }
  return null;
}

// ============================================================
// 路由字串解析／組裝（spec §4.9）
// ============================================================

/** '#/<moduleId>/<viewId>?<k>=<v>&...' → { moduleId, viewId, params } */
function parseHash(hash) {
  let h = String(hash || '');
  if (h.startsWith('#')) h = h.slice(1);
  if (h.startsWith('/')) h = h.slice(1);

  const qIndex = h.indexOf('?');
  const pathPart = qIndex === -1 ? h : h.slice(0, qIndex);
  const queryPart = qIndex === -1 ? '' : h.slice(qIndex + 1);

  const segments = pathPart.split('/').filter(Boolean);
  const moduleId = segments[0] || null;
  const viewId = segments[1] || null;

  const params = {};
  if (queryPart) {
    const usp = new URLSearchParams(queryPart);
    for (const [k, v] of usp.entries()) params[k] = v;
  }

  return { moduleId, viewId, params };
}

function buildQueryString(params) {
  if (!params || typeof params !== 'object') return '';
  const usp = new URLSearchParams();
  let has = false;
  for (const k of Object.keys(params)) {
    const v = params[k];
    if (v === undefined || v === null) continue;
    usp.set(k, String(v));
    has = true;
  }
  return has ? `?${usp.toString()}` : '';
}

/**
 * 內部一律走這支：改 window.location.hash。
 * hash 真的變了 → 只依賴瀏覽器隨後觸發的 hashchange 事件去跑 route()，這裡不再直接呼叫，
 * 避免 route() 在同一次導覽裡跑兩次（模組被掛載兩次／unmount-mount 與 manifest.entry()
 * 的非同步載入互相競態，見檔頭說明）。
 * hash 沒有變（設成目前這個值，瀏覽器不會觸發 hashchange）→ 自己補呼叫一次 route()，
 * 讓「點目前已經在的那一頁」仍然正確重跑一次路由。
 */
function navigateTo(hash) {
  if (mobileNavOn()) { mobileGo(hash); return; }   // 手機：殼自己管歷史紀錄（返回順序固定，platform/mobile-nav.js）
  const previousHash = window.location.hash;
  window.location.hash = hash;
  if (window.location.hash === previousHash) {
    route();
  }
}

// ============================================================
// 權限判斷（任一個 requires 符合即可，spec §4.5／任務指示第 2、4 點）
// ============================================================

function isModulePermitted(manifest) {
  const req = Array.isArray(manifest && manifest.requires) ? manifest.requires : [];
  return req.some((p) => auth.can(p));
}

function isViewPermitted(view) {
  const req = Array.isArray(view && view.requires) ? view.requires : [];
  if (req.length === 0) return true;
  return req.some((p) => auth.can(p));
}

// ============================================================
// ctx（spec §4.7，逐字元只准這 8 個欄位——2026-08-15 對抗審查後多了 viewId）
// ============================================================

function callModuleBackend(moduleId, action, payload) {
  // 先按 moduleId 查（spec §4.7 的字面契約）；查不到再按 backend／ns fallback
  // （2026-08-17 修）。原因：spec §6.4 規定 audit-stock／audit-ops 共用一支資料層
  // modules/audit-shared/api.js，那支「共用層」不隸屬任何單一模組，沒有合法的
  // moduleId 可傳，實際傳的是 backend 名 'audit'——只認 moduleId 會讓兩個稽核模組
  // 的每一次後端呼叫都拿到「殼找不到這個模組」（dorm 是 id 恰好等於 backend 才沒事）。
  // §4.1 已約束 backend 必須等於 ns，同 backend 的多個 manifest 解析出的也是同一支
  // 後端，這個 fallback 是純放寬、不改任何既有行為（shell.test.mjs 測試 7 照舊全綠）。
  const manifest = allManifests.find((m) => m.id === moduleId)
    || allManifests.find((m) => m.backend === moduleId);
  if (!manifest) {
    return Promise.resolve({ ok: false, error: `殼找不到這個模組：${moduleId}` });
  }
  return backendCall(manifest.backend, action, payload);
}

const sharedApi = { call: callModuleBackend };
setDryRunNotifier((msg) => ui.toast(msg, 'warn'));

/**
 * @param {object} manifest
 * @param {string|null} viewId 目前分頁 id；badge() 不對應任何已掛載的分頁，固定傳 null（spec §4.7）
 * @param {object} params
 */
function buildCtx(manifest, viewId, params) {
  return {
    user: auth.getUser(),
    auditScope: auth.getAuditScope(), // 後端 audit_scope：'all'｜'none'｜店別代碼陣列｜null（舊後端）
    can: auth.can,
    api: sharedApi,
    ui,
    fmt,
    // 只有這個模組正在畫面上時才換網址（保留中的模組在背景收到訊息，不可以把使用者拉回去）
    nav: (targetViewId, navParams) => {
      if (!currentModule || currentModule.id !== manifest.id) return;
      if (mobileNavOn() && !mobileModuleNav(manifest, targetViewId)) return;   // 停在圖示頁時，模組自己換頁不可以把人拉進某一項
      navigateTo(`#/${manifest.id}/${targetViewId}${buildQueryString(navParams)}`);
    },
    viewId,
    params: params || {},
    // 登入者主要職稱代碼（例 'ceo'）；共用側邊欄那一次 myProfile，不另外發請求。系統帳號、還沒讀、讀不到＝空字串（docs/spec.md §4.7）
    titleCode: () => { const u = auth.getUser(); return (u && navTitle.uid === u.id && navTitle.code) || Promise.resolve(''); },
    refreshBadges: () => runHomeLoads(() => true, manifest.id),   // 做完會改變待辦數字的動作後呼叫，只重讀自己（docs/spec.md §4.7）
    // 動態分頁（2026-10-20）：只有 manifest.dynamicTabs 的模組才有，回傳 true＝已更新
    ...(manifest.dynamicTabs ? { tabs: (list) => setModuleTabs(manifest.id, list) } : {}),
    // 提醒開關（2026-11-17，docs/alert-prefs/spec.md）：只有 manifest.alertSettings 的模組（我的資料 → 設定）拿得到
    ...(manifest.alertSettings ? { alertPrefs: alertPrefsCtx(manifest) } : {}),
    // 字體大小（2026-12-04）：同一個旗標（我的資料 → 設定）；設定頁最上面那張卡用
    ...(manifest.alertSettings ? { fontSize: fontSizeCtx() } : {})
  };
}

// ============================================================
// 提醒開關（2026-11-17 Eason：「我的資料 → 設定」每人自己關掉某些功能的提醒；docs/alert-prefs/spec.md）
// 關掉＝殼不跑那個模組的 badge()／alerts()／quick()；模組照常點得進去。判斷「什麼算提醒」照舊由模組自己算。
// ============================================================

function prefStorage() { try { return window.localStorage; } catch (e) { return null; } }

/** 進系統時：先用本機快取，背景問後端；不同就以後端為準並重算提醒 */
function initAlertPrefs() {
  const user = auth.getUser();
  if (!user || !user.id) return;
  alertPrefs.loadFor(prefStorage(), user.id);
  fontSize.setDryRun(isDryRun());
  fontSize.loadFor(user.id);   // 字體大小：換成這個帳號自己的本機快取（沒有＝標準，不沿用上一個人的）
  backendCall('platform', 'myPrefsGet', {}).then((res) => {
    const now = auth.getUser();
    if (!res || !res.ok || !res.data || !now || now.id !== user.id) return;
    if (alertPrefs.apply(prefStorage(), res.data.alerts_off)) afterAlertPrefsChanged();
    // 字體大小：後端有這個欄位（沒設過是 null）才以後端為準；舊後端沒有這個鍵＝不動本機。
    // 上次沒存成功（dirty）的以本機為準，補存一次
    if (Object.prototype.hasOwnProperty.call(res.data, 'font_size')) {
      if (fontSize.applyServer(res.data.font_size) === 'dirty') saveFontSize();
    }
  }).catch(() => { /* 讀不到就照本機快取 */ });
}

// ============================================================
// 字體大小（2026-12-04 Eason「字體大小設定」；platform/font-size.js 管資料與 <html data-fz>）
// 三個放的地方：我的資料 → 設定最上面（modules/me/views/settings.js，走 ctx.fontSize）、電腦左下帳號區「字體」小視窗、手機「我」分頁一列。
// 點了立刻換（先換畫面、再背景存帳號）；存不進去不退回，標記 dirty，下次進來補存。新增的元件都標 data-fz-ui（改前改後截圖比對時整個拿掉）。
// ============================================================

let fzSaving = Promise.resolve();

/** 背景存到帳號：連續按只會依序存，最後一次的值為準；試跑模式不存 */
function saveFontSize() {
  if (isDryRun()) return Promise.resolve({ ok: true, dryrun: true });
  const who = auth.getUser() && auth.getUser().id;
  fzSaving = fzSaving.then(async () => {
    const want = fontSize.getFz();
    const nowUser = auth.getUser();
    if (!nowUser || nowUser.id !== who) return { ok: false, error: '已換人登入' };   // 排隊期間換了帳號：不替別人存
    let res = null;
    try { res = await backendCall('platform', 'myPrefsSave', { font_size: want }); } catch (e) { res = null; }
    if (res && res.dryrun) return { ok: true, dryrun: true };
    if (res && res.ok) {
      if (fontSize.getFz() === want) fontSize.markSaved();
      return { ok: true };
    }
    fontSize.markDirty();
    return { ok: false, error: (res && res.error) || '連不上伺服器' };
  });
  return fzSaving;
}

/** 使用者選了一個大小：立刻生效，背景存；回 Promise<{ok, dryrun?, error?}> */
async function chooseFontSize(code) {
  const next = fontSize.cleanFz(code);
  fontSize.choose(next);
  const r = await saveFontSize();
  if (r.dryrun) ui.toast('試跑模式：字體大小只在這次畫面生效，不會存到帳號', 'warn');
  else if (!r.ok) ui.toast('字體已換，但還沒存到帳號（' + r.error + '），換裝置不會帶過去；之後打開會再試', 'warn');
  return r;
}

function fontSizeCtx() {
  return {
    get: () => fontSize.getFz(),
    names: fontSize.FZ_NAMES,
    set: chooseFontSize,
    onChange: (cb) => fontSize.onFzChange(cb)
  };
}

const fzBtnLists = { desk: [], mobile: [] };

/** 三顆「標準／大／特大」；kind 決定登記到哪一組（換字體時一起更新按下狀態） */
function fzSegment(kind, actAttr) {
  const list = fzBtnLists[kind] = [];
  return el('div', { class: 'fz-seg', role: 'group', 'aria-label': '字體大小' }, fontSize.FZ_CODES.map((c) => {
    const b = el('button', Object.assign({
      type: 'button', class: `fz-a fz-a${c}`, 'data-fz-set': String(c),
      'aria-pressed': fontSize.getFz() === c ? 'true' : 'false', text: fontSize.FZ_NAMES[c]
    }, actAttr ? { 'data-m-act': `fz-${c}` } : {}));
    list.push(b);
    return b;
  }));
}

function syncFzButtons() {
  for (const list of Object.values(fzBtnLists)) {
    for (const b of list) b.setAttribute('aria-pressed', String(fontSize.getFz() === Number(b.getAttribute('data-fz-set'))));
  }
}
fontSize.onFzChange(syncFzButtons);

let fzPopEl = null;
let fzOutsideWatched = false;
function closeFzPop() {
  if (fzPopEl && fzPopEl.parentNode) fzPopEl.parentNode.removeChild(fzPopEl);
  fzPopEl = null;
  fzBtnLists.desk = [];
}

/** 電腦版左下「字體」小視窗：再按一次「字體」收起 */
function toggleFzPop() {
  if (fzPopEl) { closeFzPop(); return; }
  fzPopEl = el('div', { class: 'fz-pop', role: 'dialog', 'aria-label': '字體大小', 'data-fz-ui': '', 'data-role': 'fz-pop' }, [
    el('div', { class: 'fz-pop-t', text: '字體大小' }),
    fzSegment('desk'),
    el('small', { text: '點了立刻換，手機登入也會一樣。' })
  ]);
  sideUserEl.appendChild(fzPopEl);
}

/** 開關變了：清掉舊結果、重算全部提醒（側邊欄數字立刻跟著變）；在首頁就整頁重畫 */
function afterAlertPrefsChanged() {
  for (const k of Object.keys(alertCache)) delete alertCache[k];
  for (const m of permittedModules) if (alertPrefs.isMuted(m.id)) setNavBadge(m.id, 0);
  if (!currentModule && currentShellPage === 'home') { renderHomeCards(); return; }
  refreshAlerts();
}

/** 部門名稱（側邊欄同一套）；沒填 dept 的模組排在首頁下 */
function deptNameOf(m) {
  const d = m.dept && DEPARTMENTS.find((x) => x.id === m.dept);
  return d ? d.name : '首頁';
}

function alertPrefsCtx(manifest) {
  return {
    /**
     * 這個人看得到、而且會跳提醒的功能：[{id, name, desc, group, keep, off, rank}]，照側邊欄部門順序（rank 由小到大）。
     * 各功能各自計時（HOME_ENTRY_TIMEOUT_MS）：超過時限、載入失敗的不列，件數放在陣列的 unread。
     * 陣列的 later＝那些讀不到的：之後載入完成才回值（那一列；不會跳提醒＝null），失敗或已登出回 undefined。
     */
    async list() {
      const order = ['首頁'].concat(DEPARTMENTS.map((d) => d.name));
      const later = [];
      const rows = await Promise.all(permittedModules.map(async (m, i) => {
        const rowOf = (body) => {
          if (!body || !['badge', 'alerts', 'quick'].some((f) => typeof body[f] === 'function')) return null;
          const group = deptNameOf(m);
          return { id: m.id, name: m.name, desc: m.desc || '', group, keep: !!m.alertsKeep, off: alertPrefs.isMuted(m.id), rank: order.indexOf(group) * 1000 + i };
        };
        const loading = (async () => ({ body: (await m.entry()).default }))();
        const loaded = await withTimeout(loading, HOME_ENTRY_TIMEOUT_MS);
        if (loaded) return rowOf(loaded.body);
        later.push({ loading, rowOf });
        return null;
      }));
      const list = rows.filter(Boolean).sort((a, b) => a.rank - b.rank);
      list.unread = later.length;
      list.later = later.map(({ loading, rowOf }) => loading.then((x) => (auth.getUser() ? rowOf(x.body) : undefined), () => undefined));
      return list;
    },
    off: () => alertPrefs.offList(),
    /** 存檔：成功才換本機狀態並重算；試跑模式不存 */
    async save(list) {
      const clean = alertPrefs.cleanOff(list);
      let res;
      try { res = await sharedApi.call(manifest.id, 'myPrefsSave', { alerts_off: clean }); } catch (e) { res = null; }
      if (res && res.dryrun) return { ok: false, error: '試跑模式不會存檔' };
      if (!res || !res.ok) return { ok: false, error: (res && res.error) || '存檔失敗，請稍後再試' };
      const saved = res.data && Array.isArray(res.data.alerts_off) ? res.data.alerts_off : clean;
      if (alertPrefs.apply(prefStorage(), saved)) afterAlertPrefsChanged();
      return { ok: true, data: { alerts_off: alertPrefs.offList(), updated_at: (res.data && res.data.updated_at) || '' } };
    }
  };
}

/** 首頁／待處理那一行「你關了 N 項提醒」；沒關任何一項回 null */
function mutedHint() {
  const muted = permittedModules.filter((m) => alertPrefs.isMuted(m.id));
  if (!muted.length) return null;
  const names = muted.slice(0, 3).map((m) => m.name).join('、') + (muted.length > 3 ? ' 等' : '');
  return el('button', { type: 'button', class: 'm-more m-muted', 'data-m-act': 'alert-settings', 'data-role': 'muted-hint',
    text: `你關了 ${muted.length} 項提醒（${names}）→ 到設定調整` });
}

function setModuleTabs(moduleId, list) {
  const clean = sanitizeTabs(list);
  if (!clean) return false;
  dynTabs[moduleId] = clean;
  const here = !!currentModule && currentModule.id === moduleId;
  if (here) renderViewNav(currentModule);
  onMenuTabs(moduleId, clean, here);
  return true;
}

// ============================================================
// badge()：非同步、5 秒逾時、拋錯或逾時一律視同沒有數字（spec §4.6）
// ============================================================

function withTimeout(promiseOrValue, ms) {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(null);
    }, ms);

    Promise.resolve(promiseOrValue)
      .then((v) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(v === undefined ? null : v);
      })
      .catch(() => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(null);
      });
  });
}

/** 首頁一組最多顯示幾列提醒；超過的收成一列「還有 N 項」。 */
const ALERTS_MAX_ROWS = 8;
const ALERT_LEVELS = ['error', 'warn', 'info'];

function findGroupBody(moduleId) {
  return findDescendant(
    viewContentEl,
    (n) => n.getAttribute && n.getAttribute('data-role') === 'alert-list' && n.getAttribute('data-module') === moduleId
  );
}

function alertRow(level, text, target) {
  return el('div', {
    class: `todo-row lv-${level}`,
    'data-role': 'alert-row',
    'data-target': target || null,
    role: target ? 'link' : null,
    tabindex: target ? '0' : null
  }, [el('span', { class: 'tx', text }), target ? el('span', { class: 'go', 'aria-hidden': 'true', text: '›' }) : null]);
}

/** 把模組 alerts() 的一項轉成路由字串（規則在 platform/tabs.js alertViewId）。沒有 view 的提醒列 → null＝只顯示、不給連結（2026-10-29）。 */
function alertTarget(manifest, item) {
  const viewId = alertViewId(manifest, item, isViewPermitted);
  if (!viewId) return null;
  const params = item.params && typeof item.params === 'object' ? item.params : null;
  return `#/${manifest.id}/${viewId}${buildQueryString(params)}`;
}

/** 殼自己加的列（件數、模組說明、「還有 N 項」）→ 模組第一個有權限的分頁 */
function moduleHomeTarget(manifest) {
  if (isMobileWidth()) return `#/${manifest.id}`;   // 手機：進功能＝先看圖示頁（一、兩項的由 mobileTarget 直接帶進去）
  const view = manifest.views.find(isViewPermitted);
  return view ? `#/${manifest.id}/${view.id}` : null;
}

function fillGroup(manifest, items, badgeValue, failed, muted) {
  if (homeTodayOn()) return;   // 新外觀首頁（今天要處理的事）從 alertCache 整頁排版，不在這裡一組一組填（layoutHome）
  const body = findGroupBody(manifest.id);
  if (!body) return;
  clearChildren(body);
  if (muted) {
    (items || []).slice(0, ALERTS_MAX_ROWS).forEach((it) => body.appendChild(alertRow(it.level, it.text, alertTarget(manifest, it))));
    body.appendChild(el('div', { class: 'todo-empty', 'data-role': 'muted-note', text: '提醒已關閉（我的資料 → 設定）' }));
    return;
  }
  if (failed) {
    body.appendChild(alertRow('note', '暫時讀不到'));
    return;
  }
  if (items === null) {
    // 模組沒實作 alerts()：有 badge 數字就顯示件數，沒有就放模組說明
    if (typeof badgeValue === 'number' && badgeValue > 0) {
      body.appendChild(alertRow('warn', `${badgeValue} 件待處理`, moduleHomeTarget(manifest)));
    } else if (badgeValue === 0) {
      body.appendChild(el('div', { class: 'todo-empty', text: '沒有待辦' }));
    } else {
      body.appendChild(alertRow('note', manifest.desc, moduleHomeTarget(manifest)));
    }
    return;
  }
  if (!items.length) {
    body.appendChild(el('div', { class: 'todo-empty', text: '沒有待辦' }));
    return;
  }
  items.slice(0, ALERTS_MAX_ROWS).forEach((it) => body.appendChild(alertRow(it.level, it.text, alertTarget(manifest, it))));
  if (items.length > ALERTS_MAX_ROWS) {
    body.appendChild(alertRow('note', `還有 ${items.length - ALERTS_MAX_ROWS} 項`, moduleHomeTarget(manifest)));
  }
}

/** alerts() 回傳值清洗：只收 {level,text} 形狀正確的項目；整個不是陣列＝算不出來。 */
function cleanAlerts(raw) {
  if (!Array.isArray(raw)) return undefined;
  return raw
    .filter((it) => it && typeof it.text === 'string' && it.text)
    .map((it) => ({
      level: ALERT_LEVELS.includes(it.level) ? it.level : 'info',
      text: it.text,
      view: typeof it.view === 'string' ? it.view : null,
      params: it.params,
      ...cleanWhen(it),
      ...cleanSubTags(it)   // 選填 sub（副標）、tags（小標籤）：沒給＝跟以前一樣（2026-12-15 首頁改版）
    }));
}

/** 最新件數到了：記下來（寫回 localStorage）、取消「上次件數」的灰色狀態（卡片由呼叫端換字，側邊欄在這裡換） */
function settleFastBadge(moduleId, value) {
  // 只有拿到數字才更新：算不出來（null）時舊數字原樣保留（畫面與 localStorage 都是），由 markStaleOff 標成「未更新」
  if (!(typeof value === 'number' && Number.isFinite(value))) return;
  const user = auth.getUser();
  if (!latestBaseLoaded) {   // 以上次內容為底，不會因為這輪還有模組沒回來就把它們的舊數字寫掉
    latestBaseLoaded = true;
    const base = readHomeBadges(homeStorage(), user && user.id);
    for (const k of Object.keys(base)) if (!(k in latestCounts)) latestCounts[k] = base[k];
  }
  freshBadge.add(moduleId);
  latestCounts[moduleId] = value;
  writeHomeBadges(homeStorage(), user && user.id, latestCounts);
  if (Object.prototype.hasOwnProperty.call(staleBadge, moduleId)) {
    delete staleBadge[moduleId];
    setNavBadge(moduleId, value > 0 ? value : 0);
  }
}

/**
 * 模組卡片上的 badge 節點。新外觀首頁的卡片節點記在 homeUi.cards（不論現在有沒有掛在畫面上：
 * 讀取中先按了篩選，回來的功能卡被篩掉、不在畫面上，數字也要寫進卡片，切回「全部」才不會空白或留著舊灰字）；
 * 舊外觀、手機舊版照舊從目前的內容區找。
 */
function findCardBadge(moduleId) {
  const isBadge = (n) => n.getAttribute && n.getAttribute('data-role') === 'badge' && n.getAttribute('data-module') === moduleId;
  if (homeTodayOn() && homeUi) {
    const ref = homeUi.cards.get(moduleId);
    if (ref) return findDescendant(ref.card, isBadge);
  }
  return viewContentEl ? findDescendant(viewContentEl, isBadge) : null;
}

/** 模組正常回 null＝沒有待辦：畫面與 localStorage 的舊數字都拿掉，不留誤導的「未更新」 */
function clearFastBadge(moduleId) {
  const user = auth.getUser();
  if (!latestBaseLoaded) {
    latestBaseLoaded = true;
    const base = readHomeBadges(homeStorage(), user && user.id);
    for (const k of Object.keys(base)) if (!(k in latestCounts)) latestCounts[k] = base[k];
  }
  delete latestCounts[moduleId];
  freshBadge.add(moduleId);
  writeHomeBadges(homeStorage(), user && user.id, latestCounts);
  if (!Object.prototype.hasOwnProperty.call(staleBadge, moduleId)) return;
  delete staleBadge[moduleId];
  const b = findCardBadge(moduleId);
  if (b) { b.textContent = ''; b.className = 'module-badge'; b.removeAttribute('title'); }
  setNavBadge(moduleId, 0);
}

/** 這一輪沒拿到這個模組的數字（逾時、拋錯、模組載入失敗）：舊數字留著，灰色改標「未更新」，不再顯示「更新中」 */
function markStaleOff(moduleId) {
  if (!Object.prototype.hasOwnProperty.call(staleBadge, moduleId)) return;
  const b = findCardBadge(moduleId);
  if (b) { b.className = 'module-badge stale off'; b.setAttribute('title', STALE_OFF_TITLE); }
}

/** 開首頁（或直接進「功能」「待處理」）時，先把上次件數放上去：還沒拿到最新結果的模組才放，有數字才放 */
function applyLastBadges() {
  if (!homeFastOn()) return;
  const user = auth.getUser();
  const last = readHomeBadges(homeStorage(), user && user.id);
  for (const m of permittedModules) {
    const n = last[m.id];
    if (freshBadge.has(m.id) || !(n > 0) || alertPrefs.isMuted(m.id)) continue;
    staleBadge[m.id] = n;
    setNavBadge(m.id, n, true);
  }
}

/** 首頁讀取：開始到全部結束之間才併請求（api.beginHomeBatch）；開關關閉時 api 端不併。本體滿時限還沒到的不再等它 */
function runHomeLoads(isStale, only) {
  const end = beginHomeBatch();
  Promise.all(permittedModules.filter((m) => !only || m.id === only).map((m) => new Promise((done) => {
    loadHomeGroup(m, isStale, done, !!only).catch(() => {}).then(done);
  }))).then(end, end);
}

/** 本體讀不到（載入失敗，或超過時限還沒回來）：紀錄與卡片用同一種寫法 */
function showHomeUnread(manifest, isStale) {
  // 正在確認能不能重新整理的那一輪：卡片停在讀取中，結果由那一邊決定。之後另起的新一輪（例：切到待處理）照常寫結果
  if (homeReloads[manifest.id] && homeReloads[manifest.id] === homeEntryLoads[manifest.id]) return;
  if (homeFastOn()) markStaleOff(manifest.id);
  // 新舊外觀都要記下「讀不到」：沒有紀錄的功能 collectTodos 會一直算成讀取中（2026-12-24）。登出後不寫
  if (auth.getUser()) { alertCache[manifest.id] = { items: null, badge: null, failed: true, noBody: true }; onAlertsChanged(); }   // noBody：本體沒載入，「再讀一次」要重新整理才救得回來
  if (!isStale()) fillGroup(manifest, null, null, true);   // 舊外觀電腦版卡片（新外觀 fillGroup 不做事）
}

/**
 * 首頁每一組：載模組本體 → 並行跑 badge() 與（選填的）alerts()，各自 5 秒逾時、拋錯視同算不出來
 * （spec §4.6）。badge 數字寫進卡片與側邊欄；alerts 畫成提醒列。
 * asked：模組自己用 ctx.refreshBadges 叫的背景重算（沒有＝一般讀取）。重算只寫讀到的，讀不到的畫面原樣留著。
 */
async function loadHomeGroup(manifest, isStale, onSlow, asked) {
  const load = { late: false };
  homeEntryLoads[manifest.id] = load;
  const seq = ++homeSeq;
  if (asked) homeAsked[manifest.id] = seq;
  /**
   * 這一輪可不可以寫這一半（n 件數／a 提醒）：較新的一輪寫過就不寫；讀到東西（got）才佔號；重算沒讀到、原本有東西（keep）就不寫。
   * 一般讀取只有在它開始之後叫過重算才比先後：沒叫過重算的模組一律可以寫，跟沒有這段一樣
   */
  const mayPut = (part, got, keep) => {
    const k = `${part}/${manifest.id}`;
    if (homeApplied[k] > seq && homeAsked[manifest.id] >= seq) return false;
    if (got) homeApplied[k] = seq;
    return got || !asked || !keep;
  };
  const hasGood = (muted) => { const c = alertCache[manifest.id]; return !!c && !c.failed && !c.badgeFailed && !!c.muted === muted; };
  const replaced = () => homeEntryLoads[manifest.id] !== load;
  // 超過時限的這一輪，若已經有較新的一輪或已登出：遲到的結果整個丟掉（時限內回來的照舊處理）
  const dropped = () => load.late && (replaced() || !auth.getUser());
  const slow = setTimeout(() => {
    load.late = true;
    if (onSlow) onSlow();
    if (replaced() || !auth.getUser()) return;   // 畫面交給較新的那一輪（它有自己的時限）
    console.warn(`[shell] 模組本體超過時限還沒載入，先記成讀不到：${manifest.id}`);
    showHomeUnread(manifest, isStale);
  }, HOME_ENTRY_TIMEOUT_MS);
  let body;
  try {
    const modBody = await manifest.entry();
    body = modBody && modBody.default;
    load.arrived = true;
  } catch (err) {
    console.error(`[shell] 模組本體載入失敗，首頁這組略過：${manifest.id}`, err);
    if (!dropped()) showHomeUnread(manifest, isStale);
    return;
  } finally {
    clearTimeout(slow);
  }
  if (dropped()) return;
  if (!body) {
    // 沒有本體＝沒有提醒可讀：不算失敗，也要記下來才不會一直算成讀取中
    if (homeFastOn()) markStaleOff(manifest.id);
    if (auth.getUser()) { alertCache[manifest.id] = { items: null, badge: null, failed: false }; onAlertsChanged(); }
    if (!isStale()) fillGroup(manifest, null, null, false);
    return;
  }

  const run = (fnName) => {
    if (typeof body[fnName] !== 'function') return Promise.resolve(undefined);
    let raw;
    try {
      raw = body[fnName](buildCtx(manifest, null, {}));
    } catch (err) {
      console.error(`[shell] ${fnName}() 拋錯：${manifest.id}`, err);
      return Promise.resolve(fnName === 'badge' ? BADGE_FAILED : null);
    }
    // alerts() 正常回 undefined＝這次沒有可列的，照沒實作 alerts() 畫（spec §4.6，2026-12-10）；逾時、拋錯仍是 null＝暫時讀不到
    if (fnName === 'alerts') return withTimeout(Promise.resolve(raw).then((v) => (v === undefined ? ALERTS_NONE : v)), BADGE_TIMEOUT_MS);
    if (fnName !== 'badge') return withTimeout(raw, BADGE_TIMEOUT_MS);
    // 逾時、拋錯才算「這輪沒讀到」（舊數字留著標未更新）；模組正常回 null＝沒有待辦，舊數字要拿掉
    let timedOut = false;
    const timer = new Promise((res) => setTimeout(() => { timedOut = true; res(BADGE_FAILED); }, BADGE_TIMEOUT_MS));
    return Promise.race([Promise.resolve(raw).catch((err) => { console.error(`[shell] badge() 失敗：${manifest.id}`, err); return BADGE_FAILED; }), timer]).then((v) => (timedOut ? BADGE_FAILED : v));
  };

  // 提醒關掉了：不跑 badge()；alertsKeep 的模組照跑 alerts() 但只留固定開啟的項目（docs/alert-prefs/spec.md）
  if (alertPrefs.isMuted(manifest.id)) {
    const keepRaw = manifest.alertsKeep && typeof body.alerts === 'function' ? await run('alerts') : [];
    const kept = cleanAlerts(alertPrefs.keepOnly(keepRaw)) || [];
    if (dropped() || !auth.getUser() || !alertPrefs.isMuted(manifest.id)) return;
    if (mayPut('a', Array.isArray(keepRaw), hasGood(true))) alertCache[manifest.id] = { items: kept, badge: null, failed: false, muted: true };
    if (mayPut('n', true)) {
      if (homeFastOn()) clearFastBadge(manifest.id);
      setNavBadge(manifest.id, 0);
    }
    onAlertsChanged();
    if (isStale()) return;
    fillGroup(manifest, kept, null, false, true);
    return;
  }

  const [badgeRaw, alertsRaw] = await Promise.all([run('badge'), run('alerts')]);
  if (dropped()) return;
  const hasAlerts = typeof body.alerts === 'function' && alertsRaw !== ALERTS_NONE;

  const badgeFailed = badgeRaw === BADGE_FAILED;
  let value = typeof badgeRaw === 'number' && Number.isFinite(badgeRaw) ? badgeRaw : null;
  // 手機首頁與「待處理」讀這份（不論使用者是否已切走，結果都留著）
  const cleaned = hasAlerts ? cleanAlerts(alertsRaw) : null;
  // badge() 回 null 分不出「沒有」還是「讀不到」；叫過重算的模組（spec §4.7 的約定）提醒讀到了而且是空的，就是做完了（0），舊數字才清得掉
  if (value === null && !badgeFailed && homeAsked[manifest.id] && cleaned && !cleaned.length) value = 0;
  const entry = cacheEntry({ hasAlerts, cleaned, badgeFailed, value });
  const putNum = mayPut('n', value !== null, true);
  if (auth.getUser()) {
    if (mayPut('a', !entry.failed && !entry.badgeFailed, hasGood(false))) alertCache[manifest.id] = entry;   // badgeFailed：只靠 badge() 的功能讀不到＝新外觀首頁放「暫時讀不到」；新舊外觀的空清單那句都不寫「沒有事」（collectTodos）
    if (homeFastOn() && putNum) { if (value === null && !badgeFailed && typeof body.badge === 'function') clearFastBadge(manifest.id); else settleFastBadge(manifest.id, value); }
    onAlertsChanged();
  }
  // 側邊欄數字不管使用者還在不在首頁都要更新（2026-11-16 Eason：側邊欄沒數字——算好前已點去別的功能，數字被丟掉）
  if (value !== null && putNum && auth.getUser()) setNavBadge(manifest.id, value);
  if (isStale()) return;
  if (homeFastOn() && value === null && badgeFailed) markStaleOff(manifest.id);
  if (value !== null) {
    const badgeEl = findCardBadge(manifest.id);
    // 0 不顯示（照營運系統：沒有待辦就不掛數字）
    if (badgeEl) {
      badgeEl.textContent = value > 0 ? String(value) : '';
      if (badgeEl.className !== 'module-badge') { badgeEl.className = 'module-badge'; badgeEl.removeAttribute('title'); }
    }
  }

  if (hasAlerts) {
    fillGroup(manifest, cleaned === undefined ? null : cleaned, value, cleaned === undefined);
  } else {
    fillGroup(manifest, null, value, false);
  }
}

// ============================================================
// 生命週期：unmount 前一個模組
// ============================================================

async function teardownCurrent(opts) {
  const destroy = !!(opts && opts.destroy);
  leaveSeq++;
  if (!destroy && currentModule && currentModule.keepAlive > 0 && currentHost) {
    // 保留：藏起來、計時，時間到才真的卸載
    const id = currentModule.id;
    const entry = { host: currentHost, body: currentModuleBody, unmount: currentMountUnmount, ctx: currentCtx, timer: null };
    entry.host.classList.remove('m-behind');
    entry.host.hidden = true;
    entry.timer = setTimeout(() => { destroyParked(id); }, currentModule.keepAlive);
    parked.set(id, entry);
    currentHost = null;
    currentModuleBody = null;
    currentMountUnmount = null;
    currentModule = null;
    currentView = null;
    currentCtx = null;
    return;
  }
  if (currentModuleBody && typeof currentModuleBody.unmount === 'function') {
    try {
      await currentModuleBody.unmount();
    } catch (err) {
      console.error('[shell] 模組 unmount() 失敗', err);
    }
  }
  if (typeof currentMountUnmount === 'function') {
    try {
      await currentMountUnmount();
    } catch (err) {
      console.error('[shell] mount() 回傳的 unmount 函式失敗', err);
    }
  }
  currentModuleBody = null;
  currentMountUnmount = null;
  currentModule = null;
  currentView = null;
  currentCtx = null;
  if (currentHost) { endModuleLoad(currentHost); if (currentHost.parentNode) currentHost.parentNode.removeChild(currentHost); currentHost = null; }
}

/** 清內容區，但保留中的模組（keepRootEl）不動 */
function clearView() {
  for (const c of [...viewContentEl.children]) if (c !== keepRootEl) viewContentEl.removeChild(c);
}

/** 真的卸載一個保留中的模組（時間到、或登出）：照一般流程呼叫 unmount，再移掉它的容器 */
async function destroyParked(id) {
  const e = parked.get(id);
  if (!e) return;
  parked.delete(id);
  clearTimeout(e.timer);
  endModuleLoad(e.host);
  if (e.body && typeof e.body.unmount === 'function') {
    try { await e.body.unmount(); } catch (err) { console.error('[shell] 模組 unmount() 失敗', err); }
  }
  if (typeof e.unmount === 'function') {
    try { await e.unmount(); } catch (err) { console.error('[shell] mount() 回傳的 unmount 函式失敗', err); }
  }
  if (e.host.parentNode) e.host.parentNode.removeChild(e.host);
}

async function destroyAllParked() {
  for (const id of [...parked.keys()]) await destroyParked(id);
}

// ============================================================
// 導覽渲染（spec §6.2：兩層，事件委派各綁一次）
// ============================================================

/** 角色代號 → 中文（spec §4.3 平台層的角色表；查不到就顯示原代號，不讓畫面壞掉）。 */
/** 各模組最近一次 badge() 的數字：側邊欄每次切頁都會重畫，要靠這份補回件數。 */
const navBadgeCache = {};
const navBadgeStale = {};
/** 側邊欄部門的展開狀態：使用者點過的才記（true／false）；沒點過＝有功能就展開、空的收合 */
const deptOpenState = new Map();

const ROLE_ZH = { admin: '系統管理者', manager: '總監', accountant: '會計', storelead: '店長', staff: '員工' };

/**
 * 名字下方的身分文字（2026-10-26 Eason：顯示職稱）：同仁帳號（role staff）顯示「品牌（總部人員＝部門）＋職稱」，
 * 由 myProfile 的 brand_name／dept_name／title_name 取得（每次載入頁面只問一次，回來再補畫）；系統帳號、還沒拿到、沒有職稱 → 照舊顯示角色。
 */
const navTitle = { uid: null, text: '', code: null };   // code＝職稱代碼的 Promise（讀不到＝空字串），給 ctx.titleCode 共用同一次讀取
function roleLabel(user) {
  if (user.role === 'staff' && navTitle.uid === user.id && navTitle.text) return navTitle.text;
  return ROLE_ZH[user.role] || user.role || '';
}
function loadNavTitle(user) {
  if (user.role !== 'staff' || !user.id || navTitle.uid === user.id) return;
  navTitle.uid = user.id;
  navTitle.text = '';
  // 取不到（斷網、忙碌）就把 uid 清掉，下一次重畫側邊欄（切頁）再試一次
  const retryLater = () => { if (navTitle.uid === user.id && !navTitle.text) navTitle.uid = null; };
  const req = backendCall('platform', 'myProfile', {});
  navTitle.code = req.then((res) => String((res && res.ok && res.data && res.data.title) || ''), () => '');
  req.then((res) => {
    const d = (res && res.ok && res.data) || {};
    const now = auth.getUser() || {};
    if (!res || !res.ok) { retryLater(); return; }
    if (!d.title_name || navTitle.uid !== user.id || now.id !== user.id) return;
    // 2026-10-26 Eason：職稱前加品牌名稱；總部人員（有部門）改加部門名稱。例：墨竹亭 店長、資訊部 總監
    navTitle.text = [d.dept_name || d.brand_name, d.title_name].filter(Boolean).map(String).join(' ');
    const rl = findDescendant(sideUserEl, (n) => n.className === 'rl');
    if (rl) rl.textContent = navTitle.text;
    pageSubEl.textContent = !currentModule && currentShellPage === 'home' && uiNewOn() ? homeWhoText(now.name, navTitle.text) : nameRoleText(now.name, navTitle.text);
    renderMobileBar();   // 「我」頁標題列的職稱跟著換
  }).catch(retryLater);
}

/**
 * 左側深色側邊欄（外觀照門市營運系統 ~/mala-store-ops/web/js/shell.js sidebarHtml，2026-10-11）：
 * 品牌 → 首頁 → 我的資料 →「部門」標籤 → 十一個部門（可展開，功能依 manifest.dept 掛上）→ 底部使用者區（改密碼／登出）。
 * 手機（≤860px）由 CSS 改成「上排品牌＋使用者、下排圖示選單」，同一份 DOM，不另做第二份導覽。
 */
function renderTopNav() {
  const activeId = currentModule ? currentModule.id : '__home__';

  const navItem = (id, label, iconNode) => el('button', {
    type: 'button',
    class: `nav-item${id === activeId ? ' is-active' : ''}`,
    'data-nav': id,
    'aria-current': id === activeId ? 'page' : null
  }, [el('span', { class: 'ic', 'aria-hidden': 'true' }, [iconNode]), el('span', { class: 'lb', text: label })]);

  // 圖示＝manifest.icon（資料），殼不對值做 if 判斷
  const moduleItem = (m) => navItem(m.id, m.name, el('img', { src: `assets/icons/${m.icon}.png`, alt: '' }));

  clearChildren(sideNavEl);
  sideNavEl.appendChild(navItem('__home__', '首頁', el('img', { src: 'assets/icons/home.png', alt: '' })));
  // 沒掛部門的模組（我的資料）排在首頁下面
  for (const m of permittedModules) if (!m.dept) sideNavEl.appendChild(moduleItem(m));

  // 部門分組（2026-10-16）：有功能的預設展開，點標題切換。手機版由 CSS 隱藏部門標題、把功能攤平成下排圖示（同一份 DOM）。
  // 2026-10-26 Eason：登入者沒有任何功能的部門整個不顯示；一個部門都沒有就連「部門」標籤也不畫。
  if (currentModule && currentModule.dept) deptOpenState.set(currentModule.dept, true);
  const visibleDepts = DEPARTMENTS
    .map((d) => ({ d, mods: permittedModules.filter((m) => m.dept === d.id) }))
    .filter((x) => x.mods.length > 0);
  if (visibleDepts.length) sideNavEl.appendChild(el('div', { class: 'nav-label', text: '部門' }));
  for (const { d, mods } of visibleDepts) {
    const open = deptOpenState.has(d.id) ? deptOpenState.get(d.id) : true;
    const head = el('button', {
      type: 'button',
      class: 'nav-dept-head',
      'data-nav-dept': d.id,
      'aria-expanded': open ? 'true' : 'false'
    }, [
      el('span', { class: 'arrow', 'aria-hidden': 'true', text: open ? '▾' : '▸' }),
      el('span', { class: 'lb', text: d.name }),
      el('span', { class: 'cnt', text: String(mods.length) })
    ]);
    const items = el('div', { class: 'nav-dept-items' }, mods.map(moduleItem));
    sideNavEl.appendChild(el('div', { class: `nav-dept${open ? ' is-open' : ''}`, 'data-dept': d.id }, [head, items]));
  }
  for (const m of permittedModules) if (navBadgeCache[m.id]) setNavBadge(m.id, navBadgeCache[m.id], navBadgeStale[m.id]);

  const user = auth.getUser() || {};
  clearChildren(sideUserEl);
  sideUserEl.appendChild(el('div', { class: 'av', 'aria-hidden': 'true', text: '🙂' }));
  sideUserEl.appendChild(el('div', { class: 'su-main' }, [
    el('div', { class: 'nm', text: user.name || '' }),
    el('div', { class: 'rl', text: roleLabel(user) })
  ]));
  // 修改密碼是平台層自己的功能（不是模組），所有登入者都看得到，不需要任何權限碼。
  closeFzPop();   // 側邊欄重畫會一起清掉小視窗
  sideUserEl.appendChild(el('div', { class: 'su-act' }, [
    el('button', { type: 'button', class: 'fz-open', 'data-nav': '__font__', 'data-fz-ui': '', 'aria-haspopup': 'dialog', text: '字體' }),
    el('button', { type: 'button', 'data-nav': '__password__', text: '改密碼' }),
    el('button', { type: 'button', 'data-nav': '__logout__', text: '登出' })
  ]));

  // 內容區頂端頁名：首頁顯示「首頁」、模組顯示模組名；副標＝登入者
  const homeToday = !currentModule && currentShellPage === 'home' && uiNewOn();   // 新外觀首頁：頁首＝「今天要處理的事」＋姓名・職稱　日期
  pageTitleEl.textContent = currentModule ? currentModule.name : (homeToday ? '今天要處理的事' : '待辦與異常');
  pageSubEl.textContent = homeToday ? homeWhoText(user.name, roleLabel(user)) : nameRoleText(user.name, roleLabel(user));
  loadNavTitle(user);
  renderMobileBar();
}

/** 側邊欄模組名稱右側的待辦件數（與首頁卡片同一個 badge() 結果；0／沒數字不顯示）。 */
function setNavBadge(moduleId, value, stale) {
  navBadgeCache[moduleId] = value;
  navBadgeStale[moduleId] = !!stale;
  const item = findDescendant(sideNavEl, (n) => n.getAttribute && n.getAttribute('data-nav') === moduleId);
  if (!item) return;
  const old = findDescendant(item, (n) => n.className === 'badge' || n.className === 'badge stale');
  if (old) item.removeChild(old);
  if (!value) return;
  item.appendChild(stale
    ? el('i', { class: 'badge stale', text: String(value), title: STALE_TITLE, 'aria-label': `上次 ${value} 件待處理，更新中` })
    : el('i', { class: 'badge', text: String(value), 'aria-label': `${value} 件待處理` }));
}

/** 目前這個模組的分頁（動態分頁＝模組給的；其他＝有權限的 views）→ [{id, name, badge, err}] */
function viewNavItems(manifest) {
  if (manifest.dynamicTabs) return dynTabs[manifest.id] || [];
  return manifest.views.filter(isViewPermitted).map((v) => ({ id: v.id, name: v.name, badge: 0, err: false }));
}

/**
 * 分頁列（所有模組共用）。按鈕＝.nav-item[data-view]（點擊由 onViewNavClick 統一處理）；manifest.tabLink（營運工具的「在新分頁開啟」）畫在最右邊 .vt-link。
 * 電腦版：全部分頁都在這一列。
 * 手機（2026-12-23 手機版 A 版，取代「一排四個＋⋯」）：三項以上改成圖示頁，這一列不出現；只有兩項時保留當上方切換；
 *   沒有圖示頁可放連結的（一、兩項，或圖示頁暫時讓開給嵌入頁）連結留在這一列。
 */
function renderViewNav(manifest) {
  clearChildren(viewNavEl);
  if (!manifest) return;
  let items = viewNavItems(manifest);
  let link = tabLinkOf(manifest);
  if (isMobileWidth()) {
    if (menuState && !menuState.revealed) return;
    const n = menuItems(manifest).length;
    if (!mnav.needsSwitch(n)) items = [];
    if (n === 0 ? !menuState : mnav.needsMenu(n)) link = null;   // 有圖示頁＝連結在圖示頁下方；還不知道有幾項時先不畫，免得閃一下
  }
  for (const t of items) {
    const kids = [el('span', { text: t.name })];
    if (t.badge) kids.push(el('i', { class: `badge${t.err ? ' err' : ''}`, text: String(t.badge), 'aria-label': `${t.badge} 件待處理` }));
    viewNavEl.appendChild(el('button', {
      type: 'button',
      class: `nav-item${t.id === currentView ? ' is-active' : ''}`,
      'data-view': t.id
    }, kids));
  }
  if (link) viewNavEl.appendChild(el('a', { class: 'vt-link', 'data-vt-link': '', href: link.href, target: '_blank', rel: 'noopener', text: link.text }));
}

/** 每次重畫首頁 +1；非同步回來的結果若不是這一輪的就丟掉（使用者已經切走）。 */
let homeToken = 0;

/**
 * 首頁＝「待辦與異常」（外觀照門市營運系統首頁，2026-10-11）：每個有權限的模組一組，
 * 組頭是模組名＋件數，組內是模組 alerts() 回來的提醒列（點了直接進對應分頁）。
 * 先畫骨架（讀取中…），各組再非同步填。整組卡片點了也能進模組（data-role="module-card"）。
 */
function renderHomeCards() {
  clearView();
  const tok = ++homeToken;
  const isStale = () => tok !== homeToken || currentModule !== null;
  if (homeFastOn()) applyLastBadges();   // 首頁卡片（手機的「功能」頁常用磚也吃這份）第一次畫就要有上次件數
  if (homeTodayOn()) {
    // 新外觀（2026-12-15）：電腦＋手機同一份清單「今天要處理的事」；舊外觀（沒有 data-ui="new"）走下面照舊的畫法
    renderHomeToday();
    preloadModules(permittedModules.map((m) => m.id));
    runHomeLoads(isStale);
    return;
  }
  const wrap = el('div', { class: 'todo-groups', 'aria-live': 'polite' });
  const hint = mutedHint();
  if (hint) viewContentEl.appendChild(el('div', { class: 'muted-hint-row' }, [hint]));
  viewContentEl.appendChild(wrap);
  for (const m of permittedModules) {
    const firstView = m.views.find(isViewPermitted);
    const target = firstView ? `#/${m.id}/${firstView.id}` : '#/home';
    const head = el('div', { class: 'todo-head' }, [
      // 圖示檔名＝manifest.icon（manifest-check 已驗過是合法 id），殼只拿它當資料組路徑。
      el('img', { class: 'module-icon', src: `assets/icons/${m.icon}.png`, alt: '' }),
      el('div', { class: 'card-title', text: m.name }),
      el('div', { class: 'module-badge', 'data-role': 'badge', 'data-module': m.id })
    ]);
    const list = el('div', { class: 'todo-body', 'data-role': 'alert-list', 'data-module': m.id }, [
      el('div', { class: 'todo-empty', text: '讀取中…' })
    ]);
    wrap.appendChild(el('section', {
      class: 'card todo-group module-card',
      'data-role': 'module-card',
      'data-module': m.id,
      'data-target': target
    }, [head, list]));
  }
  if (homeFastOn()) {
    for (const m of permittedModules) {
      if (!Object.prototype.hasOwnProperty.call(staleBadge, m.id)) continue;
      const b = wrap.querySelector(`[data-role="badge"][data-module="${m.id}"]`);
      if (b) { b.textContent = String(staleBadge[m.id]); b.className = 'module-badge stale'; b.setAttribute('title', STALE_TITLE); }
    }
  }
  preloadModules(permittedModules.map((m) => m.id));
  runHomeLoads(isStale);
}

// ============================================================
// 事件委派（各綁一次，重畫內容不重綁——任務指示第 5 點）
// ============================================================

function onTopNavClick(e) {
  const fzBtn = findAncestorWithAttr(e.target, 'data-fz-set');
  if (fzBtn) { chooseFontSize(fzBtn.getAttribute('data-fz-set')); return; }
  const deptBtn = findAncestorWithAttr(e.target, 'data-nav-dept');
  if (deptBtn) {
    const d = deptBtn.getAttribute('data-nav-dept');
    deptOpenState.set(d, deptBtn.getAttribute('aria-expanded') !== 'true');
    renderTopNav();
    return;
  }
  const btn = findAncestorWithAttr(e.target, 'data-nav');
  if (!btn) return;
  const id = btn.getAttribute('data-nav');

  if (id === '__logout__') {
    doLogout();
    return;
  }
  if (id === '__password__') {
    openChangePassword();
    return;
  }
  if (id === '__font__') {
    toggleFzPop();
    return;
  }
  if (id === '__home__') {
    navigateTo('#/home');
    return;
  }
  const manifest = permittedModules.find((m) => m.id === id);
  if (!manifest) return;
  const firstView = manifest.views.find(isViewPermitted);
  if (!firstView) {
    ui.toast('沒有權限', 'warn');
    return;
  }
  navigateTo(`#/${manifest.id}/${firstView.id}`);
}

function onViewNavClick(e) {
  if (findAncestorWithAttr(e.target, 'data-vt-link')) return;   // 連結自己會開新分頁
  const btn = findAncestorWithAttr(e.target, 'data-view');
  if (!btn || !currentModule) return;
  const viewId = btn.getAttribute('data-view');
  navigateTo(`#/${currentModule.id}/${viewId}`);
}

function onViewContentClick(e) {
  const act = findAncestorWithAttr(e.target, 'data-m-act');
  if (act) {
    onMobileAct(act.getAttribute('data-m-act'));
    return;
  }
  const seg = findAncestorWithAttr(e.target, 'data-hn-seg');
  if (seg) { setHomeFilter(seg.getAttribute('data-hn-seg')); return; }
  const retry = findAncestorWithAttr(e.target, 'data-hn-retry');
  if (retry) { retryHomeModule(retry.getAttribute('data-hn-retry')); return; }
  const item = findAncestorWithAttr(e.target, 'data-role', 'icon-tile');
  if (item) {
    if (currentModule) navigateTo(`#/${currentModule.id}/${item.getAttribute('data-view')}`);
    return;
  }
  const tile = findAncestorWithAttr(e.target, 'data-role', 'm-tile');
  if (tile) {
    const t = tile.getAttribute('data-target');
    if (t) navigateTo(t);
    return;
  }
  const row = findAncestorWithAttr(e.target, 'data-role', 'alert-row');
  if (row) {
    const t = row.getAttribute('data-target');
    if (t) navigateTo(t);
    return;
  }
  const card = findAncestorWithAttr(e.target, 'data-role', 'module-card');
  if (!card) return;
  const target = card.getAttribute('data-target');
  if (target) navigateTo(target);
}

// ============================================================
// 手機版（≤860px，2026-11-06 Eason：底部四格「首頁／功能／待處理／我」、首頁只列要處理的事、
// 功能照工作分類、每頁右上角「?」問小幫手）。電腦版側邊欄與首頁卡片不動：
// 上方列與底部四格由 CSS 只在手機寬度顯示（.m-bar、.m-tabs）；首頁手機區塊只在手機寬度畫（isMobileWidth）。
// ============================================================

const SHELL_PAGES = { home: '首頁', apps: '功能', todo: '待處理', account: '我' };
const MOBILE_MQ = '(max-width: 860px)';

function isMobileWidth() {
  try { return !!(window.matchMedia && window.matchMedia(MOBILE_MQ).matches); } catch (e) { return false; }
}
/** 跨過 860px（轉橫、拉視窗）：殼頁面重畫成另一種；停在圖示頁→電腦版直接打開那個功能；已經在某一項→只換外框，內容不重畫（表單寫到一半不能不見） */
function watchMobileWidth() {
  try {
    const mq = window.matchMedia && window.matchMedia(MOBILE_MQ);
    if (!mq) return;
    const onChange = () => { if (auth.getUser()) onWidthChange(); };
    if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onChange);
    else if (typeof mq.addListener === 'function') mq.addListener(onChange);
  } catch (e) { /* 沒有 matchMedia（測試環境）＝當電腦版 */ }
}
const RECENT_MAX = 6;
/** 底部四格圖示（platform/line-icons.js） */
const TAB_ICONS = { home: 'home', apps: 'grid', todo: 'check', account: 'person' };

/** 模組的圖示：手機＝單色線條（2026-12-23），電腦版照舊彩色圖檔。cls 沿用原本的 class（m-ic、module-icon），大小由 CSS 管 */
function modIcon(m, cls) {
  if (!isMobileWidth()) return el('img', { class: cls || null, src: `assets/icons/${m.icon}.png`, alt: '' });
  return lineIcon(moduleIcon(m.id), cls);
}
function lineIcon(name, cls) {
  const span = el('span', { class: cls ? `ln-ic ${cls}` : 'ln-ic', 'aria-hidden': 'true' });
  span.innerHTML = svgOf(name);
  return span;
}
/** 列最右邊的箭頭 */
function goMark() {
  if (!isMobileWidth()) return el('span', { class: 'go', 'aria-hidden': 'true', text: '›' });
  return lineIcon('go', 'go');
}

/** 全部模組的提醒攤平成一條清單（照 permittedModules 順序）；沒實作 alerts() 但 badge>0 的算一筆「N 件待處理」 */
function collectTodos() {
  const items = [];
  let loading = 0;
  let failed = 0;
  let unread = false;   // 有任何功能讀不到（含只靠 badge() 的 badgeFailed，新舊外觀都算）→ 空清單那句不能寫「沒有事」
  const today = taipeiToday();
  for (const m of permittedModules) {
    const c = alertCache[m.id];
    if (!c) { loading++; continue; }
    if (c.failed || (c.badgeFailed && isMobileWidth())) { failed++; unread = true; continue; }
    if (c.badgeFailed) unread = true;   // 不加進 failed：「N 個功能暫時讀不到」那行照舊
    if (c.items) {
      for (const it of c.items) items.push({ m, key: m.id, level: it.level, group: groupOf(it, today), text: it.text, sub: it.sub, tags: it.tags, target: alertTarget(m, it) || moduleHomeTarget(m) });
    } else if (typeof c.badge === 'number' && c.badge > 0) {
      items.push({ m, key: m.id, level: 'warn', group: 'week', text: `${c.badge} 件待處理`, target: moduleHomeTarget(m) });
    }
  }
  // 手機：同一種事只差店名的合成一行（platform/todo.js mergeTodos）；底部數字、首頁第一句的件數都用合併後的行數
  return { items: isMobileWidth() ? mergeTodos(items) : items, loading, failed, unread };
}

/** 模組磚右上角的數字：要緊＋待處理的件數（提醒不算） */
function tileCount(m) {
  const c = alertCache[m.id];
  if (!c || c.failed) return 0;
  if (c.items) return c.items.filter((it) => it.level !== 'info').length;
  return typeof c.badge === 'number' && c.badge > 0 ? c.badge : 0;
}

function todoRow(t) {
  return el('div', {
    class: `m-row lv-${t.level}`,
    'data-role': 'alert-row',
    'data-g': t.group,
    'data-target': t.target || null,
    role: t.target ? 'link' : null,
    tabindex: t.target ? '0' : null
  }, [
    modIcon(t.m, 'm-ic'),
    el('span', { class: 'm-tx' }, [el('span', { class: 'm-t', text: t.text }), el('small', { text: isMobileWidth() ? todoSub(t) : t.m.name })]),
    t.target ? goMark() : null
  ]);
}

/** 手機每一列下面的小字：合併的列店名、有小標籤（例：巡檢區域）列標籤、有副標用副標，都沒有就寫功能名稱 */
function todoSub(t) {
  if (t.tags && t.tags.length) return `${t.m.name}：${t.tags.join('、')}`;
  return t.sub || t.m.name;
}

/** 依 box 上的 data-max（0＝不限）、data-groups（已逾期／今天／這週／提醒）畫清單；首頁與「待處理」共用 */
function fillTodoBox(box) {
  const max = Number(box.getAttribute('data-max')) || 0;
  const groups = String(box.getAttribute('data-groups') || '').split(',');
  const { items, loading, failed, unread } = collectTodos();
  const list = items.filter((t) => groups.includes(t.group));
  // 不在這個清單的段（首頁的「提醒」不算）也數進「還有 N 件」
  const rest = items.filter((t) => !groups.includes(t.group) && t.group !== 'info').length;
  clearChildren(box);
  let saidUnread = false;   // 空清單那句已經講了讀不到，下面不再重複一行
  if (!list.length) {
    const empty = emptyState({ loading, failed: unread, scope: rest ? 'today' : 'all' });
    saidUnread = !loading && unread;
    box.appendChild(el('div', { class: empty.ok ? 'm-empty ok' : 'm-empty', text: empty.text }));
    if (rest) box.appendChild(el('button', { type: 'button', class: 'm-more', 'data-m-act': 'tab-todo', text: `這週還有 ${rest} 件 → 看全部` }));
  } else {
    let shown = 0;
    for (const g of TODO_GROUPS) {
      const rows = list.filter((t) => t.group === g.id);
      const take = max ? rows.slice(0, Math.max(0, max - shown)) : rows;
      if (!take.length) continue;
      shown += take.length;
      box.appendChild(el('div', { class: `m-grp g-${g.id}`, text: g.name }));
      box.appendChild(el('div', { class: 'm-list' }, take.map(todoRow)));
    }
    const more = list.length - shown + rest;
    if (more > 0) {
      box.appendChild(el('button', { type: 'button', class: 'm-more', 'data-m-act': 'tab-todo', text: `還有 ${more} 件 → 看全部` }));
    }
    if (loading) box.appendChild(el('div', { class: 'm-note', text: `還有 ${loading} 個功能讀取中…` }));
  }
  if (failed && !saidUnread) box.appendChild(el('div', { class: 'm-note', text: `${failed} 個功能暫時讀不到` }));
  const hint = mutedHint();
  if (hint) box.appendChild(hint);
}

function moduleTile(m) {
  let n = tileCount(m);
  // 首頁少等：最新結果還沒回來時，先用上次件數（灰色）；staleBadge 在開關關閉時永遠是空的
  const stale = !alertCache[m.id] && staleBadge[m.id] > 0;
  if (stale) n = staleBadge[m.id];
  return el('button', {
    type: 'button',
    class: 'm-tile',
    'data-role': 'm-tile',
    'data-module': m.id,
    'data-target': moduleHomeTarget(m) || '#/home'
  }, [
    n ? el('i', { class: stale ? 'badge stale' : 'badge', text: String(n), title: stale ? STALE_TITLE : null, 'aria-label': stale ? `上次 ${n} 件待處理，更新中` : `${n} 件待處理` }) : null,
    modIcon(m),
    el('span', { class: isMobileWidth() ? 'nm' : null, text: m.name })
  ]);
}

/** 「常用」＝最近開過的功能（本機、依帳號分開），不足六個用權限清單前面的補 */
function recentKey() {
  const u = auth.getUser();
  return u && u.id ? `dzy.u.${u.id}.m_recent` : null;
}
function readRecent() {
  try {
    const k = recentKey();
    const v = k ? JSON.parse(window.localStorage.getItem(k) || '[]') : [];
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
  } catch (e) { return []; }
}
function pushRecent(id) {
  try {
    const k = recentKey();
    if (k) window.localStorage.setItem(k, JSON.stringify([id].concat(readRecent().filter((x) => x !== id)).slice(0, 12)));
  } catch (e) { /* 私密瀏覽／被鎖：常用就用預設順序 */ }
}
/** 自己排過的常用（2026-11-06 Eason 選 A：存在這支手機、依帳號分開）；沒排過回 null */
function favKey() {
  const u = auth.getUser();
  return u && u.id ? `dzy.u.${u.id}.m_fav` : null;
}
function readFav() {
  try {
    const k = favKey();
    const raw = k ? window.localStorage.getItem(k) : null;
    if (raw === null || raw === undefined) return null;
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : null;
  } catch (e) { return null; }
}
function writeFav(ids) {
  try {
    const k = favKey();
    if (!k) return;
    if (ids === null) window.localStorage.removeItem(k);
    else window.localStorage.setItem(k, JSON.stringify(ids.slice(0, RECENT_MAX)));
  } catch (e) { ui.toast('這支手機不能存設定（可能是私密瀏覽）', 'warn'); }
}

function recentModules() {
  // 排過就照自己排的（權限被拿掉的功能自動略過）；沒排過照舊：最近開過的＋權限清單前面的補滿
  const fav = readFav();
  if (fav) return fav.map((id) => permittedModules.find((m) => m.id === id)).filter(Boolean).slice(0, RECENT_MAX);
  const list = readRecent().map((id) => permittedModules.find((m) => m.id === id)).filter(Boolean);
  for (const m of permittedModules) {
    if (list.length >= RECENT_MAX) break;
    if (!list.includes(m)) list.push(m);
  }
  return list.slice(0, RECENT_MAX);
}

let appsQuery = '';
function fillGrid(box) {
  clearChildren(box);
  const q = appsQuery.trim();
  // 「功能」頁最上面的常用（2026-12-28；手機首頁不再另外放一份，「編輯」鈕在這裡）：recentModules()；正在搜尋時整段收掉
  if (box.getAttribute('data-kind') === 'fav') {
    if (q || !permittedModules.length) { box.setAttribute('hidden', ''); return; }
    box.removeAttribute('hidden');
    const favs = recentModules();
    if (!favs.length) {
      // 一個都沒有（自己全部取消，或勾的功能都沒權限了）：留一列入口，不然沒有地方重新設定
      box.appendChild(el('button', { type: 'button', class: 'm-more m-fav-setup', 'data-m-act': 'fav-edit', text: '設定常用' }));
      return;
    }
    box.appendChild(el('div', { class: 'm-grp m-h-row' }, [
      el('span', { text: '常用' }),
      el('button', { type: 'button', class: 'm-edit', 'data-m-act': 'fav-edit', text: '編輯' })
    ]));
    box.appendChild(el('div', { class: 'm-grid m-duo' }, favs.map(moduleTile)));
    return;
  }
  const mods = permittedModules.filter((m) => !q || m.name.includes(q) || String(m.desc || '').includes(q));
  const groups = WORK_GROUPS.map((g) => ({ name: g.name, mods: mods.filter((m) => m.work === g.id) }));
  const other = mods.filter((m) => !WORK_GROUPS.some((g) => g.id === m.work));
  if (other.length) groups.push({ name: '其他', mods: other });
  for (const g of groups) {
    if (!g.mods.length) continue;
    const mobile = isMobileWidth();
    const n = mobile ? 0 : g.mods.filter((m) => tileCount(m) > 0).length;   // 手機：件數寫在功能名稱旁邊，分類標題不再另外寫
    box.appendChild(el('div', { class: 'm-grp' }, [
      el('span', { text: mobile ? g.name.split('：')[0] : g.name }),
      n ? el('i', { class: 'badge', text: `${n} 件` }) : null
    ]));
    box.appendChild(el('div', { class: mobile ? 'm-grid m-duo' : 'm-grid' }, g.mods.map(moduleTile)));
  }
  if (!mods.length) box.appendChild(el('div', { class: 'm-note', text: `找不到「${q}」，試試「考勤」「排班」「盤點」` }));
}

/** 某個模組的提醒回來了：更新底部「待處理」數字、畫面上的清單與功能磚 */
function onAlertsChanged() {
  if (mTabsEl) {
    const n = collectTodos().items.filter((t) => t.group !== 'info').length;
    const b = findDescendant(mTabsEl, (x) => x.getAttribute && x.getAttribute('data-role') === 'm-todo-badge');
    if (b) {
      b.textContent = n ? String(n) : '';
      if (n) b.removeAttribute('hidden'); else b.setAttribute('hidden', '');
    }
  }
  if (!viewContentEl) return;
  const today = findDescendant(viewContentEl, (x) => x.getAttribute && x.getAttribute('data-role') === 'hn-home');
  if (today) layoutHome(today);   // 新外觀首頁：整頁從 alertCache 重排
  else {
    const box = findDescendant(viewContentEl, (x) => x.getAttribute && x.getAttribute('data-role') === 'm-todo');
    if (box) fillTodoBox(box);
  }
  for (const kind of ['fav', 'apps']) {   // 「功能」頁有兩格（常用＋全部），都要換數字
    const grid = findDescendant(viewContentEl, (x) => x.getAttribute && x.getAttribute('data-role') === 'm-grid' && x.getAttribute('data-kind') === kind);
    if (grid) fillGrid(grid);
  }
}

/** 「功能」「待處理」頁直接進來時（沒先經過首頁）也要有數字：重讀全部模組的提醒 */
function refreshAlerts() {
  applyLastBadges();
  preloadModules(permittedModules.map((m) => m.id));
  runHomeLoads(() => true);
}

/** 編輯常用：打勾放進常用（最多 6 個）、▲▼ 調順序；「恢復自動」＝回到最近用過的 */
async function editFav() {
  let picked = recentModules().map((m) => m.id);
  const listEl = el('div', { class: 'm-fav-list', 'data-role': 'fav-list' });
  const note = el('div', { class: 'm-note' });
  const draw = () => {
    clearChildren(listEl);
    note.textContent = `已選 ${picked.length} 個，最多 ${RECENT_MAX} 個`;
    const order = picked.map((id) => permittedModules.find((m) => m.id === id)).filter(Boolean)
      .concat(permittedModules.filter((m) => !picked.includes(m.id)));
    order.forEach((m) => {
      const on = picked.includes(m.id);
      const i = picked.indexOf(m.id);
      const box = el('input', { type: 'checkbox', id: `fav-${m.id}`, 'data-fav': m.id });
      box.checked = on;
      if (!on && picked.length >= RECENT_MAX) box.disabled = true;
      box.addEventListener('change', () => {
        if (box.checked) { if (picked.length < RECENT_MAX) picked.push(m.id); }
        else picked = picked.filter((x) => x !== m.id);
        draw();
      });
      const mv = (d) => {
        const j = i + d;
        if (i < 0 || j < 0 || j >= picked.length) return;
        [picked[i], picked[j]] = [picked[j], picked[i]];
        draw();
      };
      const up = el('button', { type: 'button', class: 'm-mv', 'data-fav-up': m.id, 'aria-label': `${m.name} 往前`, text: '▲' });
      const dn = el('button', { type: 'button', class: 'm-mv', 'data-fav-down': m.id, 'aria-label': `${m.name} 往後`, text: '▼' });
      if (!on || i === 0) up.disabled = true;
      if (!on || i === picked.length - 1) dn.disabled = true;
      up.addEventListener('click', () => mv(-1));
      dn.addEventListener('click', () => mv(1));
      listEl.appendChild(el('div', { class: on ? 'm-fav-row on' : 'm-fav-row' }, [
        box,
        el('label', { for: `fav-${m.id}` }, [modIcon(m, 'm-ic'), el('span', { text: m.name })]),
        up, dn
      ]));
    });
  };
  draw();
  const v = await ui.dialog({
    title: '編輯常用',
    body: el('div', null, [note, listEl]),
    actions: [{ label: '恢復自動', value: 'reset' }, { label: '取消', value: null }, { label: '完成', value: 'save', variant: 'primary' }]
  });
  if (v === 'save') { writeFav(picked); ui.toast('常用已更新', 'ok'); }
  else if (v === 'reset') { writeFav(null); ui.toast('常用改回自動（最近用過的）', 'ok'); }
  else return;
  const grid = viewContentEl && findDescendant(viewContentEl, (x) => x.getAttribute && x.getAttribute('data-role') === 'm-grid' && x.getAttribute('data-kind') === 'fav');
  if (grid) fillGrid(grid);
}

/** 首頁用「今天要處理的事」那一套嗎：新外觀，或手機（手機只有一種首頁） */
function homeTodayOn() { return uiNewOn() || isMobileWidth(); }

/** 新外觀（<html data-ui="new">，2026-11-16）開著嗎；開關在 index.html 開頭 */
function uiNewOn() {
  try { return document.documentElement.getAttribute('data-ui') === 'new'; } catch (e) { return false; }
}

// ------------------------------------------------------------
// 新外觀首頁「今天要處理的事」（2026-12-15 Eason 看過原型「照這張改」；電腦＋手機同一份清單）
//   標題＋篩選（全部／已逾期／今天／這週，件數＝清單上的行數）→ 只列有提醒的功能，依側邊欄部門順序分段，
//   每個功能一張白卡（圖示＋名稱＋「打開 ›」，卡內一行一個提醒，左邊狀態標籤）；
//   電腦版右欄「都處理好了」（沒有待辦的功能一個名字一行）、讀取中、讀不到（再讀一次）；手機「都處理好了 N 個功能」收成一行、點了展開。
//   每個功能只有一個卡片節點（data-role="module-card"，內含 badge、alert-list），隨狀態搬到左欄／右欄；
//   內容全部由 alertCache 排（layoutHome）：各功能 alerts()／badge() 的讀取流程（loadHomeGroup）完全沒動。
//   資料函式在 platform/home-today.js，樣式在 platform/css/ui-new.css（.hn2-*）。
// ------------------------------------------------------------
/** 讓 parent 的子節點剛好是 wanted（依序）：位置已經對的不動（圖片不會因為重排重新載入），多的移掉 */
function syncChildren(parent, wanted) {
  wanted.forEach((node, i) => {
    if (parent.children[i] !== node) parent.insertBefore(node, parent.children[i] || null);
  });
  while (parent.children.length > wanted.length) parent.removeChild(parent.children[parent.children.length - 1]);
}

const HOME_FOOT_NOTE = '同一家店、同一種提醒合成一行；點一行直接進到那一頁。';
let homeFilterKeep = 'all';   // 篩選與手機「都處理好了」展開：整頁重畫（例如剛登入時帳號設定回來）時帶著走；從別頁回首頁（renderHome）才歸零
let homeDoneOpenKeep = false;
let homeUi = null;   // 目前畫著的新外觀首頁：{ root, mobile, cards:Map(id→{card,list}), segEl, listEl, loadBox, doneBox, failBox, titleEl, subEl, filter, doneOpen }

function homeCard(m) {
  const firstView = m.views.find(isViewPermitted);
  const list = el('div', { class: 'todo-body', 'data-role': 'alert-list', 'data-module': m.id }, [el('div', { class: 'todo-empty', text: '讀取中…' })]);
  const card = el('section', {
    class: 'card todo-group module-card hn2-card hn2-as-load',
    'data-role': 'module-card',
    'data-module': m.id,
    'data-target': isMobileWidth() ? moduleHomeTarget(m) : (firstView ? `#/${m.id}/${firstView.id}` : '#/home')
  }, [
    el('div', { class: 'todo-head' }, [
      modIcon(m, 'module-icon'),
      el('div', { class: 'card-title', text: m.name }),
      el('div', { class: 'module-badge', 'data-role': 'badge', 'data-module': m.id }),
      el('span', { class: 'hn2-open', 'aria-hidden': 'true', text: '打開 ›' })
    ]),
    list
  ]);
  return { card, list };
}

function renderHomeToday() {
  const mobile = isMobileWidth();
  const cards = new Map();
  for (const m of permittedModules) cards.set(m.id, homeCard(m));
  // 首頁少等：最新結果還沒回來的功能，卡片數字先用上次件數（灰色，同舊版）
  if (homeFastOn()) {
    for (const m of permittedModules) {
      if (!Object.prototype.hasOwnProperty.call(staleBadge, m.id)) continue;
      const b = findDescendant(cards.get(m.id).card, (n) => n.getAttribute && n.getAttribute('data-role') === 'badge');
      if (b) { b.textContent = String(staleBadge[m.id]); b.className = 'module-badge stale'; b.setAttribute('title', STALE_TITLE); }
    }
  }
  const segEl = el('div', { class: 'hn2-seg', 'data-role': 'hn-seg', role: 'group', 'aria-label': '只看哪一段' });
  const listEl = el('div', { class: 'm-todo hn2-list', 'data-role': 'm-todo', 'aria-live': 'polite' });
  const loadBox = el('div', { class: 'hn2-blk hn2-loadbox' });
  const doneBox = el('div', { class: 'hn2-blk hn2-donebox' });
  const failBox = el('div', { class: 'hn2-failbox' });
  // 手機（2026-12-23 A 版）：深藍底第一句「還有 N 件事要處理」，下面照 已逾期／今天／這週／提醒 分段（已經分好段，不再有篩選鈕）
  let titleEl = null;
  let subEl = null;
  if (mobile) {
    titleEl = el('h2', { class: 'ma-title', 'data-role': 'home-title' });
    subEl = el('p', { class: 'ma-sub', 'data-role': 'home-sub' });
  }
  const colKids = [el('div', { class: 'hn2-main' }, mobile ? [listEl] : [listEl, el('p', { class: 'hn2-note', text: HOME_FOOT_NOTE })])];
  colKids.push(el('aside', { class: 'hn2-side' }, [loadBox, doneBox, failBox]));
  const root = el('div', { class: mobile ? 'hn2 ma-home' : 'hn2', 'data-role': 'hn-home' }, [
    mobile ? el('div', { class: 'ma-hero' }, [titleEl, subEl]) : el('div', { class: 'hn2-head' }, [segEl]),
    el('div', { class: mobile ? 'hn2-cols ma-sheet' : 'hn2-cols' }, colKids)
  ]);
  homeUi = { root, mobile, cards, secs: new Map(), segEl, listEl, loadBox, doneBox, failBox, titleEl, subEl, filter: mobile ? 'all' : homeFilterKeep, doneOpen: homeDoneOpenKeep };
  viewContentEl.appendChild(root);
  layoutHome(root);
}

/** 一行提醒：狀態標籤由 CSS（[data-g]）畫在左邊、不佔 DOM 文字，所以列的文字跟以前一樣只有提醒本身（e2e 與讀螢幕軟體都不會多念一次）；副標、區域小標籤選填 */
function homeRow(m, r, filter) {
  const target = r.item ? alertTarget(m, r.item) : moduleHomeTarget(m);
  const tx = (r.sub || r.tags.length)
    ? el('span', { class: 'tx' }, [
      el('span', { class: 'hn2-t', text: r.text }),
      r.sub ? el('small', { class: 'hn2-sub', text: r.sub }) : null,
      r.tags.length ? el('span', { class: 'hn2-tags' }, r.tags.map((t) => el('i', { text: t }))) : null
    ])
    : el('span', { class: 'tx', text: r.text });
  const row = el('div', {
    class: `todo-row hn2-row lv-${r.level}`,
    'data-role': 'alert-row',
    'data-g': r.group,
    'data-target': target || null,
    role: target ? 'link' : null,
    tabindex: target ? '0' : null
  }, [tx, target ? el('span', { class: 'go', 'aria-hidden': 'true', text: '›' }) : null]);
  if (!rowShown(r.group, filter)) row.setAttribute('hidden', '');
  return row;
}

function fillHomeCard(ref, m, st, filter) {
  const body = ref.list;
  clearChildren(body);
  const mutedNote = () => el('div', { class: 'todo-empty', 'data-role': 'muted-note', text: '提醒已關閉（我的資料 → 設定）' });
  if (st.state === 'loading') {
    body.appendChild(el('div', { class: 'todo-empty', text: '讀取中…' }));
  } else if (st.state === 'failed') {
    body.appendChild(alertRow('note', '暫時讀不到'));
    body.appendChild(el('div', { class: 'hn2-failhint', text: '其他功能不受影響。' }));
    body.appendChild(el('button', { type: 'button', class: 'hn2-retry', 'data-hn-retry': m.id, text: '再讀一次' }));
  } else if (st.state === 'rows') {
    for (const r of st.rows) body.appendChild(homeRow(m, r, filter));
    if (st.muted) body.appendChild(mutedNote());
  } else {
    body.appendChild(st.muted ? mutedNote() : el('div', { class: 'todo-empty', text: '沒有待辦' }));
  }
}

/** 整頁重排：件數、篩選鈕、左欄（依部門分段的功能卡）、右欄（讀取中／都處理好了／讀不到）。每次有功能的結果回來、切篩選、展開收合都跑一次 */
function layoutHome(root) {
  const ui = homeUi;
  if (!ui || ui.root !== root) return;
  const today = taipeiToday();
  const states = permittedModules.map((m) => ({ m, ...cardState(alertCache[m.id], (it) => groupOf(it, today)) }));
  const byState = (k) => states.filter((x) => x.state === k);
  const allRows = [].concat(...byState('rows').map((x) => x.rows));
  const counts = segCounts(allRows);
  const loading = byState('loading').length;
  const filter = ui.filter;

  // 篩選鈕
  clearChildren(ui.segEl);
  for (const g of HOME_SEGS) {
    const n = counts[g.id];
    const on = g.id === filter;
    const shown = (!n && loading) ? '–' : String(n);
    ui.segEl.appendChild(el('button', {
      type: 'button',
      class: `hn2-segbtn${on ? ' on' : ''}${g.hot && n > 0 ? ' hot' : ''}`,
      'data-hn-seg': g.id,
      'aria-pressed': on ? 'true' : 'false',
      'aria-label': `${g.name} ${shown}`
    }, [el('span', { text: g.name }), el('b', { text: shown })]));
  }

  // 每張卡的內容與樣式
  for (const st of states) {
    const ref = ui.cards.get(st.m.id);
    fillHomeCard(ref, st.m, st, filter);
    const kind = st.state === 'rows' ? 'rows' : st.state === 'loading' ? 'load' : st.state === 'failed' ? 'fail' : 'done';
    ref.card.className = `card todo-group module-card hn2-card hn2-as-${kind}`;
  }

  // 左欄：有待辦的功能，依部門順序分段（篩選後沒有符合的行的功能不出現）。區段節點留著重用、位置對的不動
  if (ui.mobile) layoutMobileTodos(ui);
  else {
    const secEls = [];
    let shownCards = 0;
    for (const sec of homeSections(permittedModules, DEPARTMENTS, '共用功能')) {
      const here = sec.mods.map((m) => states.find((x) => x.m.id === m.id)).filter((x) => x.state === 'rows' && x.rows.some((r) => rowShown(r.group, filter)));
      if (!here.length) continue;
      shownCards += here.length;
      let ref = ui.secs.get(sec.id);
      if (!ref) {
        ref = { el: el('section', { class: 'hn2-dept', 'data-dept': sec.id }, [el('h3', { class: 'hn2-dep', text: sec.name })]) };
        ui.secs.set(sec.id, ref);
      }
      syncChildren(ref.el, [ref.el.children[0], ...here.map((x) => ui.cards.get(x.m.id).card)]);
      secEls.push(ref.el);
    }
    if (!shownCards) {
      const waiting = loading && !allRows.length;
      const filtered = allRows.length && filter !== 'all';
      // 篩到空的段、其他段有待辦、還有功能在讀取：全部讀完才說「有功能暫時讀不到」
      const empty = emptyState({ loading: waiting, failed: !loading && byState('failed').length > 0, scope: filtered ? 'segment' : 'all' });
      secEls.push(el('div', { class: empty.ok ? 'm-empty ok' : 'm-empty', text: empty.text }));
    }
    const hint = mutedHint();
    if (hint) secEls.push(hint);
    syncChildren(ui.listEl, secEls);
  }

  // 右欄
  const fillBlock = (box, kind, title, list, barText) => {
    if (!list.length) { clearChildren(box); box.setAttribute('hidden', ''); box._card = null; return; }
    box.removeAttribute('hidden');
    // 標題列／「都處理好了」列每次重畫（很輕），裡面那一欄卡片留著、只同步順序
    let card = box._card;
    if (!card) { card = box._card = el('div', { class: 'card hn2-sidecard' }); }
    card.className = `card hn2-sidecard${ui.doneOpen ? ' is-open' : ''}`;
    if (!box._head) {
      box._head = !ui.mobile ? el('h3', { class: 'hn2-sideh', text: title })
        : kind === 'load' ? el('div', { class: 'hn2-loadline' })
          : el('button', { type: 'button', class: 'hn2-donebar', 'data-m-act': 'done-toggle' }, [el('span'), el('i')]);
    }
    const head = box._head;
    if (ui.mobile && kind === 'load') head.textContent = `${list.length} 個功能讀取中…`;
    else if (ui.mobile) {
      head.children[0].textContent = barText;
      head.children[1].textContent = ui.doneOpen ? '收合 ›' : '展開 ›';
      head.setAttribute('aria-expanded', ui.doneOpen ? 'true' : 'false');
    }
    syncChildren(box, [head, card]);
    syncChildren(card, list.map((x) => ui.cards.get(x.m.id).card));
  };
  fillBlock(ui.loadBox, 'load', '讀取中', byState('loading'));
  fillBlock(ui.doneBox, 'done', '都處理好了', byState('done'), doneBarText(byState('done')));
  syncChildren(ui.failBox, byState('failed').map((x) => ui.cards.get(x.m.id).card));
}

/** 手機首頁：第一句件數＋分段清單（同「待處理」的列，一列一件事） */
function layoutMobileTodos(ui) {
  const { items, loading, failed } = collectTodos();
  const n = (g) => items.filter((t) => t.group === g).length;
  const h = homeHeadline({ total: items.filter((t) => t.group !== 'info').length, overdue: n('overdue'), today: n('today'), loading, failed });
  ui.titleEl.textContent = h.title;
  ui.subEl.textContent = h.sub;
  clearChildren(ui.listEl);
  for (const g of TODO_GROUPS) {
    const rows = items.filter((t) => t.group === g.id);
    if (!rows.length) continue;
    ui.listEl.appendChild(el('h3', { class: `m-grp g-${g.id}`, text: g.name }));
    ui.listEl.appendChild(el('div', { class: 'm-list' }, rows.map(todoRow)));
  }
  const hint = mutedHint();
  if (hint) ui.listEl.appendChild(hint);
}

function setHomeFilter(id) {
  if (!homeUi || !HOME_SEGS.some((g) => g.id === id) || homeUi.filter === id) return;
  homeUi.filter = homeFilterKeep = id;
  layoutHome(homeUi.root);
}

function toggleHomeDone() {
  if (!homeUi) return;
  homeUi.doneOpen = homeDoneOpenKeep = !homeUi.doneOpen;
  layoutHome(homeUi.root);
}

/**
 * 右欄「再讀一次」：只重讀這個功能（其他功能不動）。
 * 本體沒載入（noBody）例外：同一份頁面裡瀏覽器記得那次 import 失敗／還沒回的請求，再 import 不會重新下載，
 * 只能整頁重新整理（reloadForHomeModule）。
 */
function retryHomeModule(id) {
  const m = permittedModules.find((x) => x.id === id);
  if (!m || !homeUi) return;
  const noBody = !!(alertCache[id] && alertCache[id].noBody);
  if (noBody && reloadBlocked()) return;   // 別的正在確認、或登出中：這張維持「暫時讀不到」可再按
  delete alertCache[id];
  layoutHome(homeUi.root);
  if (noBody) { reloadForHomeModule(m); return; }
  const tok = homeToken;
  loadHomeGroup(m, () => tok !== homeToken || currentModule !== null).catch(() => {});
}

/** 程式檔抓得到才重新整理（斷線時重新整理，整頁會變成瀏覽器的錯誤畫面）；不重新整理就回到「暫時讀不到」 */
async function reloadForHomeModule(m) {
  const tok = homeToken;
  const load = homeEntryLoads[m.id];
  homeReloads[m.id] = load;
  // 還要不要做：同一份首頁、還登入著、本體沒有在這段時間自己回來
  const wanted = () => tok === homeToken && currentShellPage === 'home' && !currentModule && !!auth.getUser() && !load.arrived;
  const go = await readyToReload(m.id, wanted, '再讀一次');
  if (homeReloads[m.id] === load) delete homeReloads[m.id];
  if (go) { window.location.reload(); return; }
  // 本體回來了（loadHomeGroup 自己寫結果）、有新一輪接手、已登出：都不補寫
  if (!alertCache[m.id] && homeEntryLoads[m.id] === load && !load.arrived && auth.getUser()) {
    showHomeUnread(m, () => tok !== homeToken || currentModule !== null);
  }
}

/** 整頁一次只確認一組（首頁與功能頁共用） */
let reloadChecking = false;
/** 進行中的登出數、開始過幾次：登出要等後端，這段時間重新整理會砍掉登出請求 */
let loggingOut = 0;
let logoutSeq = 0;
function reloadBlocked() { return reloadChecking || loggingOut > 0; }

/**
 * 本體沒載入、要靠重新整理救回來之前（首頁「再讀一次」、功能頁「再試一次」共用）：
 * 檔案抓得到、重新整理不會弄丟東西、而且還要做（wanted、期間沒按過登出）才回 true。呼叫前先看 reloadBlocked()。
 * 順序 HEAD 確認 → GET 刷新 → 詢問：刷新最多 3 秒，放在詢問前，按下「重新整理」就馬上重整，沒送出內容的檢查也緊貼著重整。
 */
async function readyToReload(id, wanted, retryLabel) {
  const seq = logoutSeq;
  const still = () => seq === logoutSeq && wanted();
  reloadChecking = true;
  try {
    let go = await moduleFilesReachable(id);
    if (go && still()) await refreshModuleFiles(id);
    if (go && still()) go = await confirmReload(retryLabel);
    return go && still();
  } finally {
    reloadChecking = false;
  }
}

/** 這個功能要用的程式檔網址 */
function moduleFileUrls(id) {
  return [...new Set([`modules/${id}/index.js`, ...(PRELOAD[id] || [])])].map((path) => new URL('../' + path, import.meta.url).href);
}

/**
 * 重新整理前把這個功能的程式檔用 GET cache:'reload' 再抓一次。跟上面的 HEAD 兩種都要：
 * - Chromium＋sw.js：GET 會排在同網址卡住的那一筆後面，只有 HEAD 判得出伺服器好了沒。
 * - WebKit：記著 503／斷線的失敗結果，只有 GET cache:'reload' 會換掉；沒做的話重新整理後一個模組檔都不發，仍讀不到。
 * 盡力而為：整組最多 3 秒，逾時、失敗、非 200 都照樣重新整理。
 */
async function refreshModuleFiles(id) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), RELOAD_REFRESH_TIMEOUT_MS);
  await Promise.all(moduleFileUrls(id).map(async (url) => {
    try {
      const res = await fetch(url, { cache: 'reload', signal: ctrl.signal });
      await res.arrayBuffer();   // 收完才會換掉瀏覽器記著的那一份
    } catch (err) {
      console.warn(`[shell] 程式檔沒刷新到，照樣重新整理：${url}`, err);
    }
  }));
  clearTimeout(timer);
}

/**
 * 首頁本身與這個功能要用的程式檔現在抓不抓得到。
 * 一律 HEAD＋no-store，每一支都真的連網：sw.js 只攔 GET（GET 會被它改成 no-cache 重發、排在同網址卡住的那一筆後面，
 * 伺服器好了也收不到），no-store 不用 HTTP 快取、不排隊。所以斷線、伺服器沒回都判得出來。
 * HEAD 不讀內容：傳到一半卡住的檔會判成抓得到；重新整理後如果還是卡住，畫面再顯示讀不到。
 * 程式檔回 404 不擋：清單（preload-map.js）可能是舊版的，檔案改名／拿掉了等再久也不會出現，重新整理才拿得到新的。
 */
async function moduleFilesReachable(id) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), HOME_PROBE_TIMEOUT_MS);
  const get = async (url, missingOk) => {
    const res = await fetch(url, { method: 'HEAD', cache: 'no-store', signal: ctrl.signal });
    if (!res.ok && !(missingOk && res.status === 404)) throw new Error(`HTTP ${res.status}：${url}`);
  };
  try {
    await Promise.all([
      get(window.location.pathname + window.location.search, false),
      ...moduleFileUrls(id).map((url) => get(url, true))
    ]);
    return true;
  } catch (err) {
    ctrl.abort();
    console.warn(`[shell] 程式檔還抓不到，先不重新整理：${id}`, err);
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 重新整理會弄丟的東西：開著的對話框、小幫手打到一半或還在查的問題 → 這次不重新整理；
 * 保留中的功能（keepAlive）看不到裡面打了什麼（多半是嵌入頁）→ 先問。
 */
async function confirmReload(retryLabel) {
  const ask = document.body.querySelector('[data-role="aih-input"]');
  if (document.body.querySelector('.dialog-overlay') || document.body.querySelector('[data-role="aih-pending"]') || (ask && String(ask.value || '').trim())) {
    ui.toast(`還有沒送出的內容，處理完再按一次「${retryLabel}」`, 'warn');
    return false;
  }
  if (!parked.size) return true;
  const names = [...parked.keys()].map((id) => (permittedModules.find((x) => x.id === id) || { name: id }).name).join('、');
  const v = await ui.dialog({
    title: '要重新整理嗎',
    body: `重新整理後，剛剛開過的「${names}」裡還沒送出的內容會不見。`,
    actions: [{ label: '先不要', value: null }, { label: '重新整理', value: 'go', variant: 'primary' }]
  });
  return v === 'go';
}

function renderAppsPage() {
  const input = el('input', { type: 'search', class: 'input m-search', id: 'm-apps-q', placeholder: isMobileWidth() ? '找功能' : '搜尋功能，例如「排班」', 'aria-label': '搜尋功能', autocomplete: 'off' });
  input.value = appsQuery;
  const grid = el('div', { 'data-role': 'm-grid', 'data-kind': 'apps' });
  const fav = isMobileWidth() ? el('div', { 'data-role': 'm-grid', 'data-kind': 'fav' }) : null;   // 電腦版不放
  input.addEventListener('input', () => { appsQuery = input.value; if (fav) fillGrid(fav); fillGrid(grid); });
  if (fav) fillGrid(fav);
  fillGrid(grid);
  viewContentEl.appendChild(el('div', { class: 'm-page' }, [isMobileWidth() ? el('div', { class: 'ma-search' }, [lineIcon('search'), input]) : input, fav, grid]));
  refreshAlerts();
}

// ------------------------------------------------------------
// 「待處理」三段（2026-11-06）：待我處理／我送出的／已處理。
// 模組選填（docs/mobile-v2/spec.md，同 alerts() 的精神：判斷在模組裡，殼只畫）：
//   mine(ctx)    → 我送出的 [{text, sub?, state:'wait'|'ok'|'no'|'off', stateText?, view?, params?}]
//   decided(ctx) → 我處理過的（同形狀）
//   quick(ctx)   → 可以在清單直接核准的 [{id, text, sub?, detail?}]；搭配 decide(ctx, id, 'approve'|'reject', reason) → {ok, error?}
// ------------------------------------------------------------
const TODO_SEGS = [['mine', '待我處理'], ['sent', '我送出的'], ['done', '已處理']];
const ITEM_STATES = { wait: '處理中', ok: '已核准', no: '已退回', off: '已作廢' };
let todoSeg = 'mine';
let segToken = 0;

/** 模組在 manifest 宣告「沒有模組權限的人也照跑」的掛鉤（openHooks，目前只准 mine；manifest-check 會擋其他名字） */
function hasOpenHook(manifest, fnName) {
  return OPEN_HOOKS.includes(fnName) && Array.isArray(manifest && manifest.openHooks) && manifest.openHooks.includes(fnName);
}

/**
 * 每個有權限、實作了 fnName 的模組各跑一次（8 秒逾時、拋錯當沒有）；回 [{m, body, items, open}]。
 * 模組宣告了 openHooks 的那一支，沒有模組權限的人也跑（open＝true：列出來的項目不給連結，他進不去那個模組）。
 * items 為 null＝讀不到（掛鉤逾時或拋錯；本體超過時限或載入失敗，這時 body 也是 null，不知道它有沒有實作，
 * 另帶 loading＝那個本體請求，之後真的回來可以補跑）。
 */
async function runModuleHook(fnName) {
  const mods = allManifests.filter((m) => isModulePermitted(m) || hasOpenHook(m, fnName));
  const out = await Promise.all(mods.map(async (m) => {
    // 各模組各自計時：不回的那一個最多讓大家等到時限。null＝超過時限或載入失敗
    const loading = (async () => ({ body: (await m.entry()).default }))();
    const loaded = await withTimeout(loading, HOME_ENTRY_TIMEOUT_MS);
    if (!loaded) return { m, body: null, items: null, open: !isModulePermitted(m), loading };
    return runLoadedHook(m, loaded.body, fnName);
  }));
  return out.filter(Boolean);
}

/** 本體已載入 → 跑這個掛鉤；回 null＝這個模組不列（沒實作，或快速核准而提醒已關） */
async function runLoadedHook(m, body, fnName) {
  if (!body || typeof body[fnName] !== 'function') return null;
  if (fnName === 'quick' && alertPrefs.isMuted(m.id)) return null;   // 提醒關掉的功能不出現在「待我處理」的快速核准
  let raw;
  try { raw = await withTimeout(body[fnName](buildCtx(m, null, {})), 8000); } catch (e) { raw = null; }
  return { m, body, items: Array.isArray(raw) ? raw : null, open: !isModulePermitted(m) };
}

function cleanSegItem(m, it, open) {
  if (!it || typeof it.text !== 'string' || !it.text) return null;
  const state = Object.prototype.hasOwnProperty.call(ITEM_STATES, it.state) ? it.state : '';
  const view = typeof it.view === 'string' ? it.view : null;
  return {
    m,
    id: it.id === undefined || it.id === null ? '' : String(it.id),
    text: it.text,
    sub: typeof it.sub === 'string' ? it.sub : '',
    detail: typeof it.detail === 'string' ? it.detail : '',
    ...(typeof it.ot === 'string' && it.ot ? { ot: it.ot } : {}),      // 審單出勤試算那一行（營運系統 ot-review-hint）；沒有＝跟以前一樣
    state,
    stateText: typeof it.stateText === 'string' && it.stateText ? it.stateText : (ITEM_STATES[state] || ''),
    target: view && !open ? alertTarget(m, { view, params: it.params }) : null,
    group: typeof it.group === 'string' ? it.group : '',      // 一次填兩段：同一次送出的兩張待核單同一個 group（只有「可以直接核准」用）
    src: it
  };
}

function segRow(t) {
  return el('div', {
    class: 'm-row',
    'data-role': 'alert-row',
    'data-target': t.target || null,
    role: t.target ? 'link' : null,
    tabindex: t.target ? '0' : null
  }, [
    modIcon(t.m, 'm-ic'),
    el('span', { class: 'm-tx' }, [
      el('span', { class: 'm-t', text: t.text }),
      el('small', { text: [t.m.name, t.sub].filter(Boolean).join('・') }),
      t.stateText ? el('span', { class: `m-st st-${t.state || 'wait'}`, text: t.stateText }) : null
    ]),
    t.target ? goMark() : null
  ]);
}

async function fillSegList(box, fnName, emptyText) {
  const tok = ++segToken;
  clearChildren(box);
  box.appendChild(el('div', { class: 'm-empty', text: '讀取中…' }));
  const res = await runModuleHook(fnName);
  if (tok !== segToken || !box.parentNode) return;
  paintSegList(box, res, emptyText);
  // 超過時限的本體之後真的回來：只補跑那一個功能的掛鉤。已切分頁、離開待處理頁或登出就不做
  const current = () => tok === segToken && !!auth.getUser() && !!findDescendant(viewContentEl, (x) => x === box);
  res.forEach((r, i) => {
    if (!r.loading) return;
    r.loading.then(async ({ body }) => {
      if (!current()) return;
      const done = await runLoadedHook(r.m, body, fnName);
      if (!current()) return;
      res[i] = done;
      paintSegList(box, res, emptyText);
    }, () => { /* 載入失敗：維持讀不到 */ });
  });
}

/** 「我送出的」「已處理」的清單；res 裡的 null＝補跑後發現這個功能不用列 */
function paintSegList(box, res, emptyText) {
  clearChildren(box);
  const rows = [];
  let failed = 0;
  for (const r of res) {
    if (!r) continue;
    if (!r.items) { failed++; continue; }
    for (const it of r.items) { const c = cleanSegItem(r.m, it, r.open); if (c) rows.push(c); }
  }
  if (rows.length) {
    box.appendChild(el('div', { class: 'm-list' }, rows.map(segRow)));
    if (failed) box.appendChild(el('div', { class: 'm-note', text: `${failed} 個功能暫時讀不到` }));
  } else {
    // 有功能讀不到就不能照樣寫「沒有」；這句講過了，下面不再重複列「N 個」
    box.appendChild(el('div', { class: 'm-empty', text: failed ? `有功能暫時讀不到，其他功能${emptyText}` : emptyText }));
  }
}

/**
 * 把同一個模組的待核項目分組：同 group（模組給的鍵，空＝沒有）且有 2 張以上，而且模組提供 groupCard／decideGroup → 一組；其餘單張。
 * 回 [{ items:[c], view:null } | { items:[c,c], view:{text,sub,detail,segs} }]，順序照原清單（組放在它第一張的位置）。
 * 模組沒提供 groupCard／decideGroup 或 groupCard 出錯 → 一律單張（同以前）。
 */
function splitQuickGroups(cs, body) {
  const can = typeof body.groupCard === 'function' && typeof body.decideGroup === 'function';
  const byKey = new Map();
  if (can) for (const c of cs) if (c.group) { if (!byKey.has(c.group)) byKey.set(c.group, []); byKey.get(c.group).push(c); }
  const out = [], done = new Set();
  for (const c of cs) {
    const mem = can && c.group ? byKey.get(c.group) : null;
    if (!mem || mem.length < 2) { out.push({ items: [c], view: null }); continue; }
    if (done.has(c.group)) continue;
    done.add(c.group);
    let view = null;
    try { view = body.groupCard(mem.map((x) => x.src)); } catch (e) { view = null; }
    if (view && Array.isArray(view.segs) && view.segs.length === mem.length && typeof view.text === 'string') {
      // segs 的順序是模組排好的（第幾段）；c 也照這個順序排，下面用 id 對
      const order = new Map(view.segs.map((sg, i) => [sg.id, i]));
      mem.sort((a, b) => order.get(a.id) - order.get(b.id));
      out.push({ items: mem, view });
    } else for (const x of mem) out.push({ items: [x], view: null });
  }
  return out;
}

/** 「可以直接核准」卡片：核准一按就送；退回要填原因 */
async function fillQuick(box) {
  const tok = ++segToken;
  const res = await runModuleHook('quick');
  if (tok !== segToken || !box.parentNode) return;
  clearChildren(box);
  const cards = [];
  let count = 0;
  for (const r of res) {
    if (!r.items || typeof r.body.decide !== 'function') continue;
    const cs = [];
    for (const it of r.items) {
      const c = cleanSegItem(r.m, it);
      if (!c || !c.id) continue;
      cs.push(c);
    }
    for (const part of splitQuickGroups(cs, r.body)) {
      count += part.items.length;
      cards.push(part.view ? quickGroupCard(part.items, part.view, r.body, box) : quickCard(part.items[0], r.body, box));
    }
  }
  if (!cards.length) return;
  box.appendChild(el('div', { class: 'm-grp g-today', text: `可以直接核准（${count}）` }));
  // 手機：全部卡片放在同一塊白底裡、用分隔線隔開；處理掉一張就少一段
  const into = isMobileWidth() ? box.appendChild(el('div', { class: 'ma-quick' })) : box;
  for (const card of cards) into.appendChild(card);
}

/** 退回要先問原因：回原因字串；取消、沒寫都回 null（沒寫會提醒） */
async function askRejectReason() {
  const ta = el('textarea', { class: 'input', id: 'm-quick-reason', rows: '3', placeholder: '請寫退回原因（申請人會看到）' });
  const v = await ui.dialog({ title: '退回原因', body: el('div', null, [ta]), actions: [{ label: '取消', value: null }, { label: '確定退回', value: 'go', variant: 'danger' }] });
  if (v !== 'go') return null;
  const reason = String(ta.value || '').trim();
  if (!reason) { ui.toast('請寫退回原因', 'warn'); return null; }
  return reason;
}

/** 組卡標頭的件數：目前畫面上還沒處理的單（單張卡片＋組卡裡的每一段）。只有組卡動到時才更新 */
function syncQuickCount(box) {
  const n = box.querySelectorAll('[data-role="quick-card"], [data-role="quick-seg"]').length;
  const head = box.querySelector('.m-grp.g-today');
  if (!head) return;
  if (n > 0) head.textContent = `可以直接核准（${n}）`;
  else head.parentNode.removeChild(head);
}

/**
 * 同一次送出的兩段併成一張卡（2026-11-18）：兩段各一列、各自核准／退回（跟單張卡片的按鈕同一套），底下「兩筆一起核准」。
 * 一起核准＝依序送兩次既有的核准動作（decideGroup）；任何一次失敗就停，照實顯示哪段成功、哪段沒成功，沒成功的那段留著可以再按。
 * 各自處理掉一段後，只剩一段 → 變回一般卡片（跟以前單張的畫面一樣）。
 */
function quickGroupCard(items, view, body, box) {
  const segView = new Map(view.segs.map((sg) => [sg.id, sg]));
  const live = items.slice();                                // 還沒處理掉的段（照段序）
  const rows = new Map();                                    // id → { row, ok, no }
  const m = items[0].m;
  const all = el('button', { type: 'button', class: 'btn btn-ok', 'data-role': 'quick-group-ok', text: `${items.length === 2 ? '兩筆' : items.length + ' 筆'}一起核准` });
  const notes = el('div', { 'data-role': 'quick-group-notes' });
  const segBox = el('div', { 'data-role': 'quick-segs' });
  const actions = el('div', { class: 'm-card-a' }, [all]);
  const card = el('div', { class: 'm-card', 'data-role': 'quick-group', 'data-module': m.id, 'data-group': items[0].group }, [
    el('div', { class: 'm-card-h' }, [isMobileWidth() ? null : modIcon(m, 'm-ic'), el('b', { text: view.text })]),
    view.sub ? el('small', { text: view.sub }) : null,
    view.detail ? el('div', { class: 'm-card-d', text: view.detail }) : null,
    view.ot ? el('div', { class: 'm-card-ot', 'data-role': 'quick-ot', text: view.ot }) : null,
    notes, segBox, actions
  ]);
  for (const c of items) {
    const sg = segView.get(c.id);
    const ok = el('button', { type: 'button', class: 'btn', text: '核准' });
    const no = el('button', { type: 'button', class: 'btn', text: '退回' });
    const row = el('div', { class: 'g-seg', 'data-role': 'quick-seg', 'data-id': c.id }, [
      el('span', {}, [el('span', { class: 'g-tag', text: sg.tag }), el('span', { text: ' ' + sg.text })]),
      el('span', { class: 'a' }, isMobileWidth() ? [no, ok] : [ok, no])
    ]);
    rows.set(c.id, { row, ok, no });
    segBox.appendChild(row);
    ok.addEventListener('click', () => runOne(c, 'approve'));
    no.addEventListener('click', () => runOne(c, 'reject'));
  }
  const busy = (b) => { all.disabled = b; for (const x of rows.values()) { x.ok.disabled = b; x.no.disabled = b; } };
  const note = (kind, text) => notes.appendChild(el('div', { class: 'm-card-d g-note ' + kind, 'data-role': 'quick-group-note', text }));
  const drop = (id) => { const x = rows.get(id); if (x && x.row.parentNode) x.row.parentNode.removeChild(x.row); const i = live.findIndex((c) => c.id === id); if (i >= 0) live.splice(i, 1); };
  const warnDialog = (msgs) => {
    const uniq = msgs.filter((t, i) => t && msgs.indexOf(t) === i);
    if (uniq.length) ui.dialog({ title: '已核准，還要重新核定', body: el('p', { id: 'm-quick-warn', text: uniq.join('　') }), actions: [{ label: '知道了', value: 'ok' }] });      // 2026-11-13 a2：那天已核定過
  };
  const settle = () => {                                     // 處理完一輪後整理畫面
    if (!live.length) { if (card.parentNode) card.parentNode.removeChild(card); }
    else if (live.length === 1 && !notes.firstChild) card.replaceWith(quickCard(live[0], body, box));      // 另一段處理掉了、沒有留下結果訊息 → 變回一般卡片
    else if (live.length < 2 && all.parentNode) actions.removeChild(all);
    syncQuickCount(box);
    refreshAlerts();
  };

  async function runOne(c, decision) {
    let reason = '';
    if (decision === 'reject') { reason = await askRejectReason(); if (reason === null) return; }
    busy(true);
    let r;
    try { r = await body.decide(buildCtx(c.m, null, {}), c.id, decision, reason); } catch (e) { r = { ok: false, error: '送出失敗，請稍後再試' }; }
    if (r && r.ok) {
      if (r.warn) warnDialog([r.message]);
      else ui.toast(decision === 'approve' ? '已核准' : '已退回', 'ok');
      drop(c.id);
      settle();
    } else {
      ui.toast((r && r.error) || '送出失敗，請稍後再試', 'warn');
      busy(false);
    }
  }

  all.addEventListener('click', async () => {
    const ids = live.map((c) => c.id);
    busy(true);
    while (notes.firstChild) notes.removeChild(notes.firstChild);
    let out;
    try { out = await body.decideGroup(buildCtx(m, null, {}), ids); } catch (e) { out = null; }
    const results = out && Array.isArray(out.results) ? out.results : [{ id: ids[0], ok: false, error: '送出失敗，請稍後再試' }];
    const sent = new Map(results.map((r) => [r.id, r]));
    const okIds = results.filter((r) => r && r.ok).map((r) => r.id);
    const bad = results.find((r) => r && !r.ok);
    if (!bad && okIds.length === ids.length) {
      warnDialogOrToast(results);
      for (const id of ids) drop(id);
      settle();
      return;
    }
    // 有失敗：成功的段照實寫「已核准」，失敗的寫原因，沒送出的寫「沒有送出」；沒成功的段留著可以再按
    for (const id of ids) {
      const sg = segView.get(id), r = sent.get(id);
      if (r && r.ok) { note('ok', `✓ ${sg.tag} ${sg.text.split('　')[0]} 已核准`); drop(id); }
      else if (r) note('bad', `✕ ${sg.tag}沒有成功：${r.error || '送出失敗，請稍後再試'}`);
      else note('idle', `${sg.tag}沒有送出`);
    }
    warnDialog(results.filter((r) => r && r.ok && r.warn).map((r) => r.message));
    busy(false);
    if (live.length < 2 && all.parentNode) actions.removeChild(all);
    syncQuickCount(box);
    if (okIds.length) refreshAlerts();
  });
  function warnDialogOrToast(results) {
    const w = results.filter((r) => r && r.ok && r.warn).map((r) => r.message);
    if (w.length) warnDialog(w);
    else ui.toast(`已核准${results.length === 2 ? '兩' : results.length}筆`, 'ok');
  }
  return card;
}

function quickCard(c, body, box) {
  const ok = el('button', { type: 'button', class: 'btn btn-ok', text: '核准' });
  const no = el('button', { type: 'button', class: 'btn', text: '退回' });
  const card = el('div', { class: 'm-card', 'data-role': 'quick-card', 'data-module': c.m.id, 'data-id': c.id }, [
    el('div', { class: 'm-card-h' }, [isMobileWidth() ? null : modIcon(c.m, 'm-ic'), el('b', { text: c.text })]),
    c.sub ? el('small', { text: c.sub }) : null,
    c.detail ? el('div', { class: 'm-card-d', text: c.detail }) : null,
    c.ot ? el('div', { class: 'm-card-ot', 'data-role': 'quick-ot', text: c.ot }) : null,
    el('div', { class: 'm-card-a' }, isMobileWidth() ? [no, ok] : [ok, no])   // 手機：退回在左、核准在右（主管看過的圖）
  ]);
  const run = async (decision) => {
    let reason = '';
    if (decision === 'reject') { reason = await askRejectReason(); if (reason === null) return; }
    ok.disabled = true; no.disabled = true;
    let r;
    try { r = await body.decide(buildCtx(c.m, null, {}), c.id, decision, reason); } catch (e) { r = { ok: false, error: '送出失敗，請稍後再試' }; }
    if (r && r.ok) {
      if (r.warn) ui.dialog({ title: '已核准，還要重新核定', body: el('p', { id: 'm-quick-warn', text: r.message }), actions: [{ label: '知道了', value: 'ok' }] });      // 2026-11-13 a2：那天已核定過
      else ui.toast(decision === 'approve' ? '已核准' : '已退回', 'ok');
      if (card.parentNode) card.parentNode.removeChild(card);
      refreshAlerts();
    } else {
      ui.toast((r && r.error) || '送出失敗，請稍後再試', 'warn');
      ok.disabled = false; no.disabled = false;
    }
  };
  ok.addEventListener('click', () => run('approve'));
  no.addEventListener('click', () => run('reject'));
  return card;
}

function renderTodoPage() {
  const seg = el('div', { class: 'm-seg', role: 'tablist' }, TODO_SEGS.map(([id, name]) => el('button', {
    type: 'button', role: 'tab', class: id === todoSeg ? 'on' : '', 'data-m-seg': id, 'aria-selected': id === todoSeg ? 'true' : 'false', text: name
  })));
  const body = el('div', { class: 'm-segbody' });
  seg.addEventListener('click', (e) => {
    const b = findAncestorWithAttr(e.target, 'data-m-seg');
    if (!b) return;
    todoSeg = b.getAttribute('data-m-seg');
    for (const x of seg.children) { const on = x.getAttribute('data-m-seg') === todoSeg; x.className = on ? 'on' : ''; x.setAttribute('aria-selected', on ? 'true' : 'false'); }
    fillTodoSeg(body);
  });
  viewContentEl.appendChild(el('div', { class: 'm-page' }, [seg, body]));
  fillTodoSeg(body);
}

function fillTodoSeg(body) {
  clearChildren(body);
  if (todoSeg === 'sent') {
    const box = el('div', { 'data-role': 'm-sent' });
    body.appendChild(box);
    fillSegList(box, 'mine', '最近沒有送出的單');
    return;
  }
  if (todoSeg === 'done') {
    const box = el('div', { 'data-role': 'm-done' });
    body.appendChild(box);
    fillSegList(box, 'decided', '最近 30 天沒有你核過的單');
    return;
  }
  const quick = el('div', { 'data-role': 'm-quick' });
  const box = el('div', { class: 'm-todo', 'data-role': 'm-todo', 'data-max': '0', 'data-groups': 'overdue,today,week,info' });
  body.appendChild(quick);
  body.appendChild(box);
  fillTodoBox(box);
  fillQuick(quick);
  refreshAlerts();
}

function accountRow(label, attrs, danger) {
  return el('button', Object.assign({ type: 'button', class: danger ? 'm-row danger' : 'm-row' }, attrs), [
    el('span', { class: 'm-tx' }, [el('span', { class: 'm-t', text: label })]),
    danger ? null : goMark()
  ]);
}

function renderAccountPage() {
  const user = auth.getUser() || {};
  const parts = [el('div', { class: 'm-me' }, [
    el('div', { class: 'av', 'aria-hidden': 'true', text: String(user.name || '').slice(0, 1) }),
    el('div', { class: 'm-tx' }, [el('b', { text: user.name || '' }), el('small', { text: roleLabel(user) })])
  ])];
  // manifest.accountMenu 的模組（我的資料）：有權限的分頁逐列放進來
  for (const m of permittedModules.filter((x) => x.accountMenu)) {
    const rows = m.views.filter(isViewPermitted).map((v) => accountRow(v.name, { 'data-role': 'm-tile', 'data-target': `#/${m.id}/${v.id}` }));
    if (!rows.length) continue;
    parts.push(el('div', { class: 'm-grp', text: m.name }));
    parts.push(el('div', { class: 'm-list' }, rows));
  }
  parts.push(el('div', { class: 'm-grp', text: '帳號' }));
  parts.push(el('div', { class: 'm-list' }, [
    // 字體大小（2026-12-04）：帳號區最上面一列；點了立刻換
    el('div', { class: 'm-fs', 'data-fz-ui': '', 'data-role': 'm-fs' }, [
      el('div', { class: 'm-fs-t' }, [el('span', { text: '字體大小' }), el('small', { text: '手機電腦同步' })]),
      fzSegment('mobile', true)
    ]),
    accountRow('修改密碼', { 'data-m-act': 'password' }),
    accountRow('問小幫手', { 'data-m-act': 'help' }),
    accountRow('畫面怪怪的？重新整理', { 'data-m-act': 'reload' }),
    accountRow('登出', { 'data-m-act': 'logout' }, true)
  ]));
  viewContentEl.appendChild(el('div', { class: 'm-page' }, parts));
}

/** 殼頁面（功能／待處理／我）；首頁另走 renderHome（要同時畫電腦版卡片） */
async function renderShellPage(id) {
  await teardownCurrent();
  currentShellPage = id;
  lastShellPage = id;
  dropMenu();
  renderTopNav();
  clearChildren(viewNavEl);
  clearView();
  if (id === 'apps') renderAppsPage();
  else if (id === 'todo') renderTodoPage();
  else renderAccountPage();
}

function renderMobileBar() {
  if (!mBarEl) return;
  const inModule = !!currentModule;
  clearChildren(mTitleEl);
  if (!inModule && currentShellPage === 'account') {
    // 2026-11-06 Eason：「我」頁的標題列改成姓名＋職稱（小字）
    const user = auth.getUser() || {};
    mTitleEl.appendChild(el('span', { class: 'm-nm', text: user.name || SHELL_PAGES.account }));
    const rl = roleLabel(user);
    if (rl) mTitleEl.appendChild(el('small', { class: 'm-rl', text: rl }));
  } else {
    mTitleEl.textContent = inModule ? mobileTitle() : (currentShellPage && currentShellPage !== 'home' ? SHELL_PAGES[currentShellPage] : homeDateLong());
  }
  if (inModule) mBackEl.removeAttribute('hidden'); else mBackEl.setAttribute('hidden', '');
  mBarEl.setAttribute('data-page', inModule ? 'module' : (currentShellPage || 'home'));
  const active = inModule ? lastShellPage : currentShellPage;
  for (const b of mTabsEl.children) {
    const on = b.getAttribute('data-m-tab') === active;
    b.className = on ? 'is-active' : '';
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  }
}

function openHelper() {
  const fab = typeof document.querySelector === 'function' ? document.querySelector('[data-role="aih-fab"]') : null;
  if (fab) fab.click();
  else ui.toast('小幫手目前沒有開放', 'warn');
}

function onMobileAct(a) {
  if (a === 'back') mobileBack();
  else if (a === 'help') openHelper();
  else if (a === 'password') openChangePassword();
  else if (a === 'logout') doLogout();
  else if (a === 'reload') { try { window.location.reload(); } catch (e) { /* ignore */ } }
  else if (a === 'fav-edit') editFav();
  else if (a === 'done-toggle') toggleHomeDone();
  else if (a === 'alert-settings') navigateTo('#/me/settings');
  else if (/^fz-[123]$/.test(a)) chooseFontSize(a.slice(3));
  else if (a.startsWith('tab-')) navigateTo(`#/${a.slice(4)}`);
}

function onMobileChromeClick(e) {
  const b = findAncestorWithAttr(e.target, 'data-m-act');
  if (b) onMobileAct(b.getAttribute('data-m-act'));
}

/** 手機版 A 版外觀（platform/css/mobile-a.css）只在登入後套用，登入前的畫面不受影響 */
function setMobileSkin(on) {
  try { if (on) document.documentElement.setAttribute('data-ma', ''); else document.documentElement.removeAttribute('data-ma'); } catch (e) { /* 測試環境 */ }
}

function buildMobileChrome() {
  mBackEl = el('button', { type: 'button', class: 'm-back', 'data-m-act': 'back', 'aria-label': '返回', hidden: '' }, [lineIcon('back')]);
  mTitleEl = el('div', { class: 'm-title' });
  mBarEl = el('header', { class: 'm-bar', 'data-role': 'm-bar' }, [
    mBackEl,
    el('span', { class: 'brand-logo m-logo', 'aria-hidden': 'true', text: '鼎兆元' }),
    mTitleEl,
    el('button', { type: 'button', class: 'm-help', 'data-m-act': 'help', 'aria-label': '問小幫手', title: '問小幫手', text: '?' })
  ]);
  mTabsEl = el('nav', { class: 'm-tabs', 'data-role': 'm-tabs', 'aria-label': '主選單' }, Object.keys(SHELL_PAGES).map((id) => {
    const ic = el('span', { class: 'ic', 'aria-hidden': 'true' });
    ic.innerHTML = svgOf(TAB_ICONS[id]);
    return el('button', { type: 'button', 'data-m-act': `tab-${id}`, 'data-m-tab': id }, [
      ic,
      el('span', { class: 'lb', text: SHELL_PAGES[id] }),
      id === 'todo' ? el('i', { class: 'badge', 'data-role': 'm-todo-badge', hidden: '' }) : null
    ]);
  }));
  mBarEl.addEventListener('click', onMobileChromeClick);
  mTabsEl.addEventListener('click', onMobileChromeClick);
  if (!mobileWatched) { mobileWatched = true; watchMobileWidth(); }
}
let mobileWatched = false;

// 手機（≤860px）頂列與分頁列都黏在上面（2026-12-23）：高度會跟字體倍率、iPhone 安全區、換行變，不寫死——
// 量實際高度寫到根節點 --m-bar-h／--m-nav-h，CSS 讓分頁列接在頂列下面。電腦版頂列是 display:none（量到 0＝不寫）。
let stickyObserver = null;
function watchStickyHeights() {
  if (stickyObserver) stickyObserver.disconnect();
  stickyObserver = null;
  const style = document.documentElement && document.documentElement.style;
  if (typeof ResizeObserver !== 'function' || !style || typeof style.setProperty !== 'function') return;
  const put = (name, node) => {
    const h = node.getBoundingClientRect().height;
    if (h) style.setProperty(name, `${Math.round(h * 100) / 100}px`);
    else style.removeProperty(name);
  };
  stickyObserver = new ResizeObserver(() => {
    put('--m-bar-h', mBarEl);
    // 電腦版不寫任何變數
    if (mBarEl.getBoundingClientRect().height) put('--m-nav-h', viewNavEl);
    else style.removeProperty('--m-nav-h');
  });
  stickyObserver.observe(mBarEl, { box: 'border-box' });
  stickyObserver.observe(viewNavEl, { box: 'border-box' });
}

// ============================================================
// 手機導頁（2026-12-23 手機版 A 版；規則與歷史標籤見 platform/mobile-nav.js、docs/mobile-v2/spec.md）
//   #/<功能>＝圖示頁、#/<功能>/<項目>＝那一項；電腦版的 #/<功能> 照舊是第一個分頁。
//   手機一律用 history.pushState／replaceState（帶標籤）＋popstate；電腦版照舊改 location.hash＋hashchange，這一整段都不執行。
// ============================================================

function mobileNavOn() {
  return isMobileWidth() && !!window.history && typeof window.history.pushState === 'function';
}

let navCur = null;        // 目前這一筆歷史紀錄的標籤
let navLen = 0;           // 殼最後一次動歷史後的 history.length：比它多＝嵌入頁自己疊了紀錄
let seek = null;          // 正在往回找上層：{ want, tries, timer }
let dialogBack = null;    // 返回手勢關對話框，正在走回原本那一筆：{ close, pos, tries, timer, go }
let menuState = null;     // 圖示頁開著：{ manifest, el, empties, timer, revealed }（revealed＝讓開，顯示嵌入頁原本的畫面）
/** 忘掉圖示頁。等待計時器一定要一起停：留著的話，時間到會把別的功能的圖示頁收掉、變成空白（2026-12-24） */
function dropMenu() { if (menuState) clearTimeout(menuState.timer); menuState = null; }
/** 動態分頁模組最近一次「有項目」的清單（嵌入頁重新連線時會先送空的，圖示頁不能跟著清空） */
const menuTabs = {};
/** 停在圖示頁時，嵌入頁在背景其實停在哪一個分頁 */
const menuAt = {};
let itemExpect = null;    // 剛從圖示頁點進動態分頁的某一項：{ mod, view, stale, until }
let frameTimer = null;

const MENU_WAIT_MS = 8000;       // 等嵌入頁交出分頁最多等多久，過了就讓人看嵌入頁原本的畫面
const MENU_EMPTY_FIRST_MS = 6000;  // 收到第一次「沒有分頁」（多半是正在連線）再等多久
const MENU_EMPTY_AGAIN_MS = 1500;  // 又收到一次「沒有分頁」（選門市、登入失敗、只有一頁）再等多久
const SEEK_WAIT_MS = 450;        // 往回後等不到 popstate（退掉的是嵌入頁的紀錄）多久再退一次
const BACK_QUIET_MS = 60;        // 走回原本那一筆途中又來了 popstate（連按返回）：停這麼久沒新的才走下一步
const FRAME_POLL_MS = 500;
const GO_SETTLE_MS = 600;        // 請嵌入頁換分頁後多久算換好了
const HISTORY_MAX = 50;          // 瀏覽器一個分頁最多留幾筆歷史（Chrome、Safari 都是 50）

/** 這個人在這個功能底下看得到的項目（圖示頁、要不要圖示頁都看這份） */
function menuItems(manifest) {
  if (manifest.dynamicTabs) return menuTabs[manifest.id] || [];
  return viewNavItems(manifest);
}

/** 網址 → 手機要去的那一層（mobile-nav.js planSteps 的 target）；沒有權限、不存在回 null */
function mobileTarget(hash) {
  const { moduleId, viewId, params } = parseHash(hash);
  const h = String(hash || '');
  const query = h.includes('?') ? h.slice(h.indexOf('?')) : '';
  if (!moduleId || moduleId === 'home' || ['claim', 'forgot', 'apply', 'apply-status'].includes(moduleId)) return { lvl: 'shell', page: 'home', hash: '#/home' };
  if (moduleId === 'apps' || moduleId === 'todo' || moduleId === 'account') return { lvl: 'shell', page: moduleId, hash: `#/${moduleId}` };
  const manifest = permittedModules.find((m) => m.id === moduleId);
  if (!manifest) return null;
  const mod = manifest.id;
  const menuHash = `#/${mod}`;
  const first = manifest.views.find(isViewPermitted);
  if (!first) return null;
  const n = menuItems(manifest).length;
  // 一、兩項直接進：保留中的停在上次離開的那一項，其他進第一項
  const direct = () => {
    const items = menuItems(manifest);
    const kept = parked.get(mod);
    const last = kept && kept.ctx && items.find((t) => t.id === kept.ctx.viewId);
    return (last || items[0]).id;
  };
  if (manifest.dynamicTabs) {
    let v = viewId && TAB_ID_RE.test(viewId) ? viewId : '';
    if (v === first.id && !menuItems(manifest).some((t) => t.id === v)) v = '';   // manifest 裡那個只管權限的分頁，不是真的某一項
    if (!v && typeof params.tab === 'string' && TAB_ID_RE.test(params.tab)) return { lvl: 'item', mod, menu: n === 0 || mnav.needsMenu(n), menuHash, hash: `${menuHash}/${params.tab}` };
    if (v) return { lvl: 'item', mod, menu: n === 0 || mnav.needsMenu(n), menuHash, hash: `${menuHash}/${v}${query}` };
    if (n && !mnav.needsMenu(n)) return { lvl: 'item', mod, menu: false, menuHash, hash: `${menuHash}/${direct()}${query}` };
    return { lvl: 'menu', mod, hash: menuHash + query };
  }
  if (!viewId) return mnav.needsMenu(n) ? { lvl: 'menu', mod, hash: menuHash + query } : { lvl: 'item', mod, menu: false, menuHash, hash: `${menuHash}/${direct()}${query}` };
  const moved = manifest.viewAliases && !manifest.views.some((v) => v.id === viewId) ? manifest.viewAliases[viewId] : '';
  if (moved) return mobileTarget(`${menuHash}/${moved}${query ? (moved.includes('?') ? '&' : '?') + query.slice(1) : ''}`);
  const view = manifest.views.find((v) => v.id === viewId);
  if (!view || !isViewPermitted(view)) return null;
  return { lvl: 'item', mod, menu: mnav.needsMenu(n), menuHash, hash: `${menuHash}/${view.id}${query}` };
}

function applySteps(steps) {
  for (const st of steps) window.history[st.op === 'push' ? 'pushState' : 'replaceState'](st.label, '', st.hash);
  navCur = steps[steps.length - 1].label;
  navLen = window.history.length;
}

/** 沒有權限／不存在 → 說一聲，回首頁 */
function mobileTargetOrHome(hash) {
  const t = mobileTarget(hash);
  if (t) return t;
  warnCannotOpen(hash);
  return { lvl: 'shell', page: 'home', hash: '#/home' };
}

function mobileGo(hash) {
  if (dialogBack) { dialogBack.go = hash; return; }   // 走回原本那一筆之後才換頁
  endSeek();
  if (!navCur) applySteps(mnav.adoptSteps(null, { lvl: 'shell', page: lastShellPage, hash: `#/${lastShellPage}` }));
  syncFrameHistory();
  const steps = mnav.planSteps(navCur, mobileTargetOrHome(hash));
  if (!steps) { mobileBack(); return; }
  applySteps(steps);
  route();
  if (steps[steps.length - 1].op === 'push') scrollTop();
}

/** 不是殼疊上去的一筆（剛打開的網址、程式直接改 location.hash）→ 補標籤，需要時底下補圖示頁與殼頁面 */
function mobileAdopt() {
  const t = mobileTargetOrHome(window.location.hash);
  if (navCur) syncFrameHistoryLabelOnly();
  applySteps(mnav.adoptSteps(navCur, t, lastShellPage));
}

function scrollTop() { try { window.scrollTo(0, 0); } catch (e) { /* 測試環境 */ } }

/** 左上角返回；手機的返回手勢走 popstate（onPopState），兩邊到的地方一樣 */
function mobileBack() {
  if (!mobileNavOn() || !navCur) { navigateTo(`#/${lastShellPage}`); return; }
  if (seek || dialogBack) return;   // 連按：上一次還在路上
  const extra = Math.max(0, window.history.length - navLen);
  const delta = mnav.backDelta(navCur, extra);
  if (!delta) { backByReplace(); return; }
  goSeek(navCur.up, delta);
}

function goSeek(want, delta) {
  if (!seek) seek = { want, tries: 0, timer: null, moved: 0, lastPos: null, lastDelta: 0 };
  clearTimeout(seek.timer);
  seek.tries++;
  // 目前這一筆底下最多只有 history.length - 1 筆。從一開始到上層要退的總筆數不比歷史總筆數少，上層一定被擠出歷史了（滿 50 筆時）：
  // 再 history.go 也不會動，不用空等 8 × 450ms（約 3.6 秒），直接換成上層（2026-12-25）。
  // 已退的筆數只算「確定落地」的步（停的那一筆標籤的位置變了）；手機慢、上一步還在路上時重試，不重複計入，
  // 免得歷史很短時誤判成退不回去、提早換頁之後在路上的步又落地而多退（只會少算、不會多算）。
  const here = mnav.readLabel(window.history.state);
  const herePos = here ? here.pos : null;
  if (seek.lastPos !== null && herePos !== null && herePos !== seek.lastPos) seek.moved += seek.lastDelta;
  seek.lastPos = herePos;
  seek.lastDelta = Math.abs(delta);
  if (seek.tries > mnav.SEEK_MAX || seek.moved + Math.abs(delta) >= window.history.length) { backByReplace(); return; }
  seek.timer = setTimeout(() => {
    const land = mnav.readLabel(window.history.state);
    if (land && land.pos <= want) { onLand(land); return; }
    goSeek(want, Math.min(-1, want - (land ? land.pos : want + 1)));
  }, SEEK_WAIT_MS);
  window.history.go(delta);
}
function endSeek() { if (seek) clearTimeout(seek.timer); seek = null; }

/**
 * 開著對話框時按返回手勢（docs/mobile-v2/spec.md「對話框」）：瀏覽器已經退了一步，先一步一步走回原本那一筆，到了才關最上面那個對話框
 * （晚一點關，等結果的程式接著換頁時，歷史已經回到原位）。一次只走一步：嵌入頁的紀錄與 guard 共用標籤，位置差不等於步數。
 */
function startDialogBack() {
  const close = ui.topDialog();
  if (!close) return false;
  dialogBack = { close, pos: navCur.pos, tries: 0, timer: null, go: '' };
  dialogBackStep();
  return true;
}
function dialogBackStep() {
  const d = dialogBack;
  clearTimeout(d.timer);
  const here = mnav.readLabel(window.history.state);
  if (here && here.pos === d.pos) { endDialogBack(); return; }
  if (++d.tries > mnav.SEEK_MAX) { endDialogBack(true); return; }   // 走不回去：停在現在這一筆，不可以一直卡著
  d.timer = setTimeout(dialogBackStep, SEEK_WAIT_MS);
  window.history.go(here && here.pos > d.pos ? -1 : 1);
}
function onDialogBackPop() {
  const d = dialogBack;
  const here = mnav.readLabel(window.history.state);
  if (here && here.pos === d.pos) { endDialogBack(); return; }
  clearTimeout(d.timer);
  d.timer = setTimeout(dialogBackStep, BACK_QUIET_MS);
}
function endDialogBack(lost) {
  const d = dialogBack;
  if (!d) return;
  clearTimeout(d.timer);
  dialogBack = null;
  d.close();
  if (lost) { navCur = mnav.readLabel(window.history.state); navLen = window.history.length; route(); }
  if (d.go) navigateTo(d.go);
}

/** 最前面那一頁（pos 0）底下沒有殼的紀錄，返回會直接離開、對話框收不到：開對話框時在上面墊一筆一樣的（floor） */
ui.onDialogOpen(() => {
  if (!auth.getUser() || !mobileNavOn() || !navCur || seek || dialogBack) return;
  if (navCur.pos === 0) applySteps([{ op: 'push', label: { ...navCur, pos: 1, base: 1, floor: 1 }, hash: window.location.hash }]);
  else syncFrameHistory();   // 嵌入頁剛疊的紀錄先補 guard，返回手勢才會先碰到殼的紀錄
});
/** 從墊的那一筆退回 pos 0＝同一個畫面，使用者要的是再往外退：幫他再退一次 */
function leavingFloor(land) { return navCur.floor === 1 && navCur.pos === 1 && land.pos === 0 && land.page === navCur.page; }

/** 堆疊裡找不到上層（極少見）：直接把這一筆換成上層，不讓人卡住 */
function backByReplace() {
  endSeek();
  const cur = navCur;
  const page = (cur && cur.page) || lastShellPage;
  const toMenu = cur && cur.lvl === 'item' && cur.up !== cur.base;
  const label = toMenu ? { ...cur, lvl: 'menu', up: cur.base } : mnav.shellLabel(cur ? cur.pos : 0, page);
  applySteps([{ op: 'replace', label, hash: toMenu ? `#/${cur.mod}` : `#/${page}` }]);
  route();
  scrollTop();
}

/** 瀏覽器上一頁／下一頁（手機返回手勢）停在 land 這一筆 */
function onLand(land) {
  const r = seek
    ? (land.pos <= seek.want ? { act: 'show' } : { act: 'go', delta: seek.want - land.pos })
    : mnav.landing(navCur, land);
  if (r.act === 'go') { goSeek(seek ? seek.want : navCur.up, r.delta); return; }
  endSeek();
  navCur = land;
  navLen = window.history.length;
  route();
}

/** 嵌入頁自己疊了幾筆歷史：在最上面補一筆一樣的，返回一定先碰到殼的紀錄（platform/mobile-nav.js 檔頭） */
function syncFrameHistory() {
  if (!mobileNavOn() || !navCur || navCur.lvl === 'shell' || seek || dialogBack) return;
  const extra = window.history.length - navLen;
  navLen = window.history.length;
  if (extra <= 0) return;
  applySteps([{ op: 'push', label: mnav.guardLabel(navCur, extra), hash: window.location.hash }]);
}
/** 新的一筆已經疊在嵌入頁那些紀錄上面了：只把位置算對，不再補 */
function syncFrameHistoryLabelOnly() {
  const extra = window.history.length - navLen - 1;
  if (navCur.lvl !== 'shell' && extra > 0) navCur = { ...navCur, pos: navCur.pos + extra };
}
/** 有些嵌入頁換頁不會通知殼，隔一下看一次；離開功能就停 */
function watchFrameHistory(on) {
  if (!on) { clearInterval(frameTimer); frameTimer = null; return; }
  if (!frameTimer) frameTimer = setInterval(syncFrameHistory, FRAME_POLL_MS);
}

/** 模組自己要換頁（ctx.nav）→ 回 true 才真的換。圖示頁開著時一律不換（只記下嵌入頁停在哪） */
function mobileModuleNav(manifest, viewId) {
  if (seek) { menuAt[manifest.id] = viewId; return false; }   // 正在往回退：嵌入頁跟著退才回報的，不是人點的，不可以打斷返回
  if (menuState) {
    if (menuAt[manifest.id] !== viewId) guardAtLimit(manifest);
    menuAt[manifest.id] = viewId;
    return false;
  }
  const x = itemExpect;
  itemExpect = null;
  // 剛點進某一項，嵌入頁卻回報它回到圖示頁時停的那一項（按返回時嵌入頁跟著退，訊息晚到）→ 再請它去一次，不跟著它跑
  if (x && x.mod === manifest.id && Date.now() < x.until && viewId === x.stale && viewId !== x.view && menuItems(manifest).some((t) => t.id === x.view) && currentCtx && currentModuleBody && typeof currentModuleBody.onRoute === 'function') {
    currentCtx.viewId = x.view;
    callOnRoute(manifest);
    return false;
  }
  if (currentView !== viewId) guardAtLimit(manifest);
  return true;
}

/**
 * 歷史筆數到瀏覽器上限後長度不再變，看不出嵌入頁有沒有疊紀錄 → 它剛換過分頁時一律在最上面補一筆，返回才會先碰到殼的紀錄。
 * 底下實際多了幾筆不知道，就當 0：算少了只是往回分兩三次（goSeek 會補），算多了會退過頭。
 */
function guardAtLimit(manifest) {
  if (!manifest.dynamicTabs || !mobileNavOn() || window.history.length < HISTORY_MAX || seek || dialogBack || !navCur || navCur.mod !== manifest.id) return;
  applySteps([{ op: 'push', label: mnav.guardLabel(navCur, 0), hash: window.location.hash }]);
}

function callOnRoute(manifest) {
  if (!currentModuleBody || typeof currentModuleBody.onRoute !== 'function') return;
  try { currentModuleBody.onRoute(currentCtx); } catch (err) { console.error(`[shell] 模組 onRoute() 拋錯：${manifest.id}`, err); }
}

/**
 * 模組的容器退到背景（圖示頁開著）或回到前面。
 * 有嵌入頁的不能用 display:none：載入中量尺寸會是 0，改成高度 0＋看不見（.m-behind），iframe 本身寬高不變、不重新載入。
 */
function setBehind(host, on) {
  if (!host) return;
  const frame = typeof host.querySelector === 'function' && host.querySelector('iframe');
  const dyn = currentModule && currentModule.dynamicTabs;
  if (on && (frame || dyn)) { host.classList.add('m-behind'); host.setAttribute('aria-hidden', 'true'); return; }
  host.classList.remove('m-behind');
  host.removeAttribute('aria-hidden');
  host.hidden = !!on;
}

function closeMenu() {
  if (!menuState) return;
  if (menuState.el.parentNode) menuState.el.parentNode.removeChild(menuState.el);
  dropMenu();
  paintModuleLoad(currentHost);
}

/** 圖示格已經畫出來＝嵌入頁退到背景。還在等嵌入頁交出項目時不蓋住它：選門市、登入失敗馬上看得到、按得到 */
function menuCovers() { return !!menuState && !menuState.revealed && menuItems(menuState.manifest).length > 0; }

/** 開圖示頁（模組容器由呼叫端照 menuCovers() 決定退不退到背景） */
function openMenu(manifest) {
  closeMenu();
  const box = el('div', { class: 'ma-menu', 'data-module': manifest.id });
  menuState = { manifest, el: box, empties: 0, timer: null, revealed: false };
  viewContentEl.insertBefore(box, viewContentEl.children[0] || null);
  if (manifest.dynamicTabs && !menuItems(manifest).length) menuState.timer = setTimeout(revealFrame, MENU_WAIT_MS);
  fillMenu();
  paintModuleLoad(currentHost);
}

/** 等不到項目、或嵌入頁需要人操作（選門市、登入失敗）→「載入中」那條收起來，只剩嵌入頁原本的畫面；之後項目來了會自己換回圖示頁 */
function revealFrame() {
  if (!menuState || menuState.revealed) return;
  menuState.revealed = true;
  setBehind(currentHost, false);
  fillMenu();
  paintModuleLoad(currentHost);
}

function fillMenu() {
  const st = menuState;
  const m = st.manifest;
  const items = menuItems(m);
  clearChildren(st.el);
  st.el.hidden = st.revealed;
  renderViewNav(m);
  if (st.revealed) return;
  st.el.setAttribute('data-role', items.length ? 'icon-menu' : 'menu-wait');
  if (!items.length) {
    st.el.appendChild(el('div', { class: 'ma-wait', role: 'status' }, [el('i', { class: 'ma-spin', 'aria-hidden': 'true' }), el('span', { text: '載入中…' })]));
    return;
  }
  st.el.appendChild(el('div', { class: 'ma-icons' }, items.map((t) => el('button', {
      type: 'button', class: 'ma-icon', 'data-role': 'icon-tile', 'data-view': t.id
    }, [
      t.badge ? el('i', { class: 'badge', text: String(t.badge), 'aria-label': `${t.badge} 件待處理` }) : null,
      lineIcon(viewIcon(m.id, t.id)),
      el('span', { class: 'nm', text: t.name })
    ]))));
  const link = tabLinkOf(m);
  if (link) st.el.appendChild(el('a', { class: 'ma-link', 'data-vt-link': '', href: link.href, target: '_blank', rel: 'noopener' }, [lineIcon('link'), el('span', { text: link.text })]));
}

/** 嵌入頁交來新的分頁清單（here＝這個模組正在畫面上） */
function onMenuTabs(moduleId, list, here) {
  if (list.length) menuTabs[moduleId] = list;
  if (!here || !mobileNavOn()) return;
  syncFrameHistory();
  const manifest = currentModule;
  const n = list.length;
  if (menuState) {
    if (!n) {
      // 沒有項目：第一次多半是正在連線，再來一次就是要人操作（或這家店只有一頁，不需要圖示頁）
      menuState.empties++;
      clearTimeout(menuState.timer);
      menuState.timer = setTimeout(() => { delete menuTabs[moduleId]; revealFrame(); }, menuState.empties > 1 ? MENU_EMPTY_AGAIN_MS : MENU_EMPTY_FIRST_MS);
      return;
    }
    clearTimeout(menuState.timer);
    menuState.empties = 0;
    if (mnav.needsMenu(n)) {
      menuState.revealed = false;
      setBehind(currentHost, true);
      fillMenu();
      return;
    }
    // 只有一、兩項：不要圖示頁，直接就是那一項；嵌入頁接著會回報它停在哪一項（ctx.nav）
    closeMenu();
    setBehind(currentHost, false);
    relabel(mnav.withoutMenu(navCur));
    currentView = currentCtx ? currentCtx.viewId : null;
  } else if (n && navCur && navCur.lvl === 'item') {
    if (!mnav.needsMenu(n)) { if (navCur.up !== navCur.base) relabel(mnav.withoutMenu(navCur)); }
    else if (navCur.up === navCur.base) applySteps(mnav.insertMenuSteps(navCur, `#/${moduleId}`, window.location.hash));   // 換店後變成三項以上：底下補圖示頁
  }
  renderViewNav(manifest);
  renderMobileBar();
}
function relabel(label) { applySteps([{ op: 'replace', label, hash: window.location.hash }]); }

/** 手機上方那一行的標題：有圖示頁的功能，進到某一項後就是那一項的名稱；圖示頁本身、只有一兩項的功能是功能名稱 */
function mobileTitle() {
  if (menuState || !currentView) return currentModule.name;
  const items = menuItems(currentModule);
  if (!mnav.needsMenu(items.length)) return currentModule.name;
  const t = items.find((x) => x.id === currentView);
  return t ? t.name : currentModule.name;
}

/** 手機版的路由：照目前這一筆標籤與網址畫。網址都已經過 mobileTarget，沒權限的不會走到這裡 */
function mobileRoute() {
  const label = mnav.readLabel(window.history.state);
  if (!label) mobileAdopt();
  else if (!navCur) {   // 重新整理：標籤還在，照著用
    navCur = label;
    navLen = window.history.length;
    if (!mobileTarget(window.location.hash)) { navigateTo(window.location.hash); return; }   // 權限剛被拿掉、或這次清單沒載到：帶原網址去，提示才分得出來
  }
  lastShellPage = navCur.page;
  const { moduleId, viewId, params } = parseHash(window.location.hash);
  if (navCur.lvl === 'shell') {
    watchFrameHistory(false);
    if (moduleId && moduleId !== 'home' && SHELL_PAGES[moduleId]) renderShellPage(moduleId); else renderHome();
    return;
  }
  const manifest = permittedModules.find((m) => m.id === moduleId);
  if (!manifest) { goHomeWithWarning(); return; }
  watchFrameHistory(true);
  if (viewId && navCur.lvl === 'item') showItem(manifest, viewId, params);
  else showMenu(manifest, params);
}

function showMenu(manifest, params) {
  itemExpect = null;
  if (currentModule && currentModule.id === manifest.id) {
    if (menuState) { fillMenu(); return; }
    currentView = null;
    openMenu(manifest);
    setBehind(currentHost, !manifest.dynamicTabs || menuCovers());
    renderTopNav();
    scrollTop();
    return;
  }
  if (manifest.dynamicTabs) {
    mountModuleView(manifest, { id: manifest.views.find(isViewPermitted).id }, params, { menu: true });   // 嵌入頁在背景載入，才知道有哪些項目
    return;
  }
  // 其他模組的項目由權限決定，不用先載入；點了哪一項才掛載
  const seq = ++menuSeq;
  teardownCurrent().then(() => {
    if (seq !== menuSeq || !navCur || navCur.mod !== manifest.id || currentModule) return;
    currentShellPage = null;
    pushRecent(manifest.id);
    currentModule = manifest;
    currentView = null;
    clearView();
    openMenu(manifest);
    renderTopNav();
    preloadModules([manifest.id]);
  });
}
let menuSeq = 0;

function showItem(manifest, viewId, params) {
  menuSeq++;
  const fromMenu = !!menuState;
  if (!currentModule || currentModule.id !== manifest.id || !currentHost) {
    mountModuleView(manifest, { id: viewId }, params);
    return;
  }
  closeMenu();
  setBehind(currentHost, false);
  currentView = viewId;
  itemExpect = fromMenu && manifest.dynamicTabs ? { mod: manifest.id, view: viewId, stale: menuAt[manifest.id] || '', until: Date.now() + 2500 } : null;
  renderTopNav();
  renderViewNav(manifest);
  if (!currentCtx) return;
  // 從圖示頁回到同一項：畫面還留著就不通知模組重畫（表單寫到一半不會不見）；嵌入頁一律通知，它自己會比對
  const same = fromMenu && !manifest.dynamicTabs && currentCtx.viewId === viewId && JSON.stringify(currentCtx.params || {}) === JSON.stringify(params || {});
  currentCtx.viewId = viewId;
  currentCtx.params = params || {};
  if (!same) callOnRoute(manifest);
  if (manifest.dynamicTabs) { const at = navCur; setTimeout(() => { if (navCur === at) guardAtLimit(manifest); }, GO_SETTLE_MS); }   // 嵌入頁收到「去某一項」會自己換網址
}

/** 只換網址、標籤留著（給電腦寬度用：電腦版不看標籤；轉回手機寬度靠它認得原本停在圖示頁，不多疊歷史） */
function replaceHashKeepLabel(hash) { try { window.history.replaceState(window.history.state, '', hash); } catch (e) { /* 測試環境沒有 history */ } }

/** 跨過 860px */
function onWidthChange() {
  endDialogBack();
  if (!currentModule) {
    if (mobileNavOn()) { navCur = mnav.readLabel(window.history.state); if (!navCur) mobileAdopt(); } else navCur = null;
    if (currentShellPage === 'home') { renderHomeCards(); renderMobileBar(); } else if (currentShellPage) renderShellPage(currentShellPage);
    return;
  }
  const manifest = currentModule;
  if (mobileNavOn()) {
    navCur = mnav.readLabel(window.history.state);
    if (!navCur) mobileAdopt();
    watchFrameHistory(true);
    if (manifest.dynamicTabs && (dynTabs[manifest.id] || []).length) menuTabs[manifest.id] = dynTabs[manifest.id];
    if (navCur.lvl === 'menu') {
      if (currentView) menuAt[manifest.id] = currentView;   // 電腦寬度時畫面停在哪一項
      if (window.location.hash !== `#/${navCur.mod}`) applySteps([{ op: 'replace', label: navCur, hash: `#/${navCur.mod}` }]);   // 電腦寬度時網址換成過分頁，換回圖示頁
      showMenu(manifest, {});
      return;
    }
    renderTopNav();
    renderViewNav(manifest);
    return;
  }
  navCur = null;
  watchFrameHistory(false);
  if (menuState) {
    closeMenu();
    if (!currentHost) {   // 還沒掛載：電腦版照舊開第一個分頁
      const items = viewNavItems(manifest);
      currentModule = null;
      if (items.length) replaceHashKeepLabel(`#/${manifest.id}/${items[0].id}`);
      route();
      return;
    }
    setBehind(currentHost, false);
    currentView = manifest.dynamicTabs && menuAt[manifest.id] ? menuAt[manifest.id] : currentCtx && currentCtx.viewId;
    if (currentCtx) currentCtx.viewId = currentView;
    replaceHashKeepLabel(`#/${manifest.id}/${currentView}`);
  }
  renderTopNav();
  renderViewNav(manifest);
}

window.addEventListener('popstate', () => {
  if (!auth.getUser() || !mobileNavOn()) return;
  if (dialogBack) { onDialogBackPop(); return; }
  const land = mnav.readLabel(window.history.state);
  if (!land || !navCur) return;   // 沒有標籤的交給 hashchange（mobileAdopt）
  if (!seek && land.pos < navCur.pos && startDialogBack()) return;
  if (!seek && leavingFloor(land)) { navCur = land; navLen = window.history.length; window.history.back(); return; }
  onLand(land);
});

// ============================================================
// AI 小幫手（右下角按鈕，docs/ai-helper/spec.md §2）：殼只負責「登入後掛上、登出卸下」，其餘全在 platform/helper/
// ============================================================

/** 目前網址對應的 {m:模組 id, v:分頁 id}；首頁是 {m:'',v:''} */
function getRoute() {
  return { m: currentModule ? currentModule.id : '', v: currentModule && currentView ? currentView : '' };
}

/** 「帶我去」能不能去：模組有權限 ∧ 分頁存在且有權限（同 isModulePermitted ∧ isViewPermitted） */
function canGoTo(m, v) {
  const manifest = allManifests.find((x) => x.id === m);
  if (!manifest || !isModulePermitted(manifest)) return false;
  const view = manifest.views.find((x) => x.id === v);
  return !!view && isViewPermitted(view);
}

let helperMod = null;
/** 動態載入：小幫手壞了、載不到都不能影響殼 */
function mountHelperSafe(shellEl) {
  import('./helper/widget.js').then((mod) => {
    if (!auth.getUser()) return;   // 載入期間已登出
    helperMod = mod;
    return mod.mountHelper(shellEl, { getRoute, canGo: canGoTo });
  }).catch(() => { /* 小幫手是附加功能，失敗就沒有按鈕 */ });
}
function unmountHelperSafe() {
  if (helperMod) { try { helperMod.unmountHelper(); } catch (e) { /* ignore */ } }
}

// ============================================================
// 畫面骨架（登入後才建立一次；委派監聽器綁在這幾個穩定容器上）
// ============================================================

function ensureShellDom() {
  clearChildren(rootEl);
  setMobileSkin(true);

  // 側邊欄（外觀正本：門市營運系統 ~/mala-store-ops/web/css/app.css .sidebar）
  const brandEl = el('div', { class: 'brand' }, [
    el('span', { class: 'brand-logo', text: '鼎兆元' }),
    el('div', null, [
      el('div', { class: 'bt', text: '鼎兆元管理系統' }),
      el('div', { class: 'bs', text: 'DING ZHAO YUAN' })
    ])
  ]);
  sideNavEl = el('nav', { class: 'side-nav', 'aria-label': '系統選單' });
  sideUserEl = el('div', { class: 'side-user' });
  navDesktopEl = el('aside', { class: 'sidebar', 'data-role': 'nav-desktop' }, [brandEl, sideNavEl, sideUserEl]);

  pageTitleEl = el('h1', { class: 'page-title' });
  pageSubEl = el('div', { class: 'sub' });
  const topbarEl = el('div', { class: 'topbar' }, [pageTitleEl, pageSubEl]);
  viewNavEl = el('div', { class: 'view-tabs', 'data-role': 'view-nav' });
  viewContentEl = el('div', { 'data-role': 'view-content' });

  // 保留中的模組放在內容區裡（測試與其他程式都以內容區為準）；clearView() 清內容區時跳過它
  keepRootEl = el('div', { 'data-role': 'keep-root' });
  viewContentEl.appendChild(keepRootEl);
  const pageEl = el('div', { class: 'page' }, [viewContentEl]);
  buildMobileChrome();
  const mainEl = el('div', { class: 'app-main' }, [mBarEl, topbarEl, viewNavEl, pageEl]);
  const shellEl = el('div', { class: 'app-shell' }, [navDesktopEl, mainEl, mTabsEl]);

  rootEl.appendChild(shellEl);
  watchStickyHeights();
  mountHelperSafe(shellEl);

  navDesktopEl.addEventListener('click', onTopNavClick);
  if (!fzOutsideWatched && typeof document.addEventListener === 'function') {
    fzOutsideWatched = true;
    // 字體小視窗：點別處或按 Esc 收起（小視窗與「字體」鈕都標 data-fz-ui，點它們自己不算「別處」）
    document.addEventListener('click', (e) => { if (fzPopEl && !findAncestorWithAttr(e.target, 'data-fz-ui')) closeFzPop(); });
    document.addEventListener('keydown', (e) => { if (fzPopEl && e.key === 'Escape') closeFzPop(); });
  }
  viewNavEl.addEventListener('click', onViewNavClick);
  viewContentEl.addEventListener('click', onViewContentClick);
  viewContentEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && findAncestorWithAttr(e.target, 'data-role', 'alert-row')) onViewContentClick(e);
  });
}

// ============================================================
// 首頁 / 模組掛載
// ============================================================

async function renderHome() {
  await teardownCurrent();
  currentShellPage = 'home';
  lastShellPage = 'home';
  homeFilterKeep = 'all';
  homeDoneOpenKeep = false;
  dropMenu();
  renderTopNav();
  clearChildren(viewNavEl);
  renderHomeCards();
}

/** opts.menu（手機）：掛載後先留在背景，前面是圖示頁 */
async function mountModuleView(manifest, view, params, opts) {
  const asMenu = !!(opts && opts.menu);
  await teardownCurrent();
  currentShellPage = null;
  pushRecent(manifest.id);
  currentModule = manifest;
  currentView = asMenu ? null : view.id;
  dropMenu();
  itemExpect = null;
  clearView();
  if (asMenu) openMenu(manifest);
  renderTopNav();
  renderViewNav(manifest);

  // 保留中的模組：直接拿回來顯示，不重新 mount（iframe 不重載、不重新登入）
  const kept = parked.get(manifest.id);
  if (kept) {
    parked.delete(manifest.id);
    clearTimeout(kept.timer);
    kept.host.hidden = false;
    currentHost = kept.host;
    currentModuleBody = kept.body;
    currentMountUnmount = kept.unmount;
    currentCtx = kept.ctx;
    setBehind(currentHost, asMenu && menuCovers());
    paintModuleLoad(currentHost);   // 藏著的時候本體還沒到：接上「載入中…」或提示
    if (asMenu) return;
    // 從左側選單點回來（網址是模組的第一個分頁）→ 停在上次離開的那一頁，網址也改成那一頁
    let vid = view.id;
    const first = manifest.views.find(isViewPermitted);
    if (!mobileNavOn() && currentCtx && currentCtx.viewId && first && vid === first.id && currentCtx.viewId !== vid) {   // 手機的網址寫哪一項就是哪一項
      vid = currentCtx.viewId;
      try { window.history.replaceState(null, '', `#/${manifest.id}/${vid}`); } catch (e) { /* 測試環境沒有 history */ }
      currentView = vid;
      renderViewNav(manifest);
    }
    // 分頁與參數都跟離開時一樣 → 不通知模組（多數模組收到 onRoute 會整頁重畫重讀，保留就白做了）
    const same = currentCtx && currentCtx.viewId === vid && JSON.stringify(currentCtx.params || {}) === JSON.stringify(params || {});
    if (currentCtx) { currentCtx.viewId = vid; currentCtx.params = params || {}; }
    if ((!same || (mobileNavOn() && manifest.dynamicTabs)) && currentModuleBody && typeof currentModuleBody.onRoute === 'function') {
      try { currentModuleBody.onRoute(currentCtx); } catch (err) { console.error(`[shell] 模組 onRoute() 拋錯：${manifest.id}`, err); }
    }
    return;
  }
  // 每個模組掛在自己的容器：保留型放 keepRootEl 底下，一般的放內容區（模組卸載時清自己的容器，不會清到別人）
  if (manifest.keepAlive > 0) {
    currentHost = el('div', { 'data-keep': manifest.id });
    keepRootEl.appendChild(currentHost);
  } else {
    currentHost = el('div', { 'data-host': manifest.id });
    viewContentEl.appendChild(currentHost);
  }
  const mountEl = currentHost;
  if (asMenu && menuCovers()) setBehind(mountEl, true);

  const ctx = buildCtx(manifest, view.id, params);
  // 先記住：載入期間就換了分頁（手機在圖示頁點得快），ctx 才跟得上
  currentCtx = ctx;
  // 載入期間人已經離開：保留型的還在 parked 裡（回來要接得上），一般的容器已經拿掉
  const here = () => currentHost === mountEl;
  const leftIn = () => [...parked.values()].find((e) => e.host === mountEl) || null;

  const load = watchModuleLoad(manifest.id, mountEl);
  let body;
  try {
    const modBody = await manifest.entry();
    body = modBody && modBody.default;
  } catch (err) {
    console.error(`[shell] 模組本體載入失敗：${manifest.id}`, err);
    load.fail();
    return;
  }
  if (!body || typeof body.mount !== 'function') {
    console.error(`[shell] 模組本體格式不符（缺 mount）：${manifest.id}`);
    load.fail();
    return;
  }
  endModuleLoad(mountEl);   // mount 拿到的要是空容器

  if (!here() && !leftIn()) return;

  const startView = ctx.viewId;
  lastMount.set(body, ctx);
  let maybeUnmount;
  try {
    maybeUnmount = await body.mount(mountEl, ctx);
  } catch (err) {
    console.error(`[shell] 模組掛載失敗：${manifest.id}`, err);
    // 不等它做完：同步的 unmount 這一行就跑完；非同步的之後只清得到舊容器，提示卡在新的那個
    if (lastMount.get(body) === ctx) unmountFailedMount(body);
    showMountProblem(manifest, mountEl);
    return;
  }

  const unmount = typeof maybeUnmount === 'function' ? maybeUnmount : null;
  if (!here()) {
    const e = leftIn();
    if (e) { e.body = body; e.unmount = unmount; e.ctx = ctx; return; }
    // 掛載完才發現容器已經拿掉：照一般流程卸載，不留在背景
    try { if (typeof body.unmount === 'function') await body.unmount(); if (unmount) await unmount(); } catch (err) { console.error('[shell] 模組卸載失敗', err); }
    return;
  }
  currentModuleBody = body;
  currentMountUnmount = unmount;
  // currentCtx 就是這個 ctx 物件本身：同模組內換分頁時要原地更新它，不能換一個新物件（spec §4.7）。
  if (ctx.viewId !== startView) callOnRoute(manifest);
}

/** mount() 拋錯後收掉它可能已經開的計時器：只叫 body.unmount（mount 沒跑完，拿不到回傳的函式） */
async function unmountFailedMount(body) {
  if (typeof body.unmount !== 'function') return;
  try { await body.unmount(); } catch (err) { console.error('[shell] 模組卸載失敗', err); }
}

/**
 * mount() 拋錯：人留在功能頁放提示卡。整個容器換新的（畫到一半的內容、掛在容器上的事件一起丟掉，
 * 模組之後的非同步程式寫進舊容器也蓋不到提示卡）。人已經離開：保留型換藏著的那個，一般型什麼都不做。
 */
function showMountProblem(manifest, host) {
  const kept = [...parked.values()].find((e) => e.host === host) || null;
  if (!kept && currentHost !== host) return;
  const fresh = el('div', { [manifest.keepAlive > 0 ? 'data-keep' : 'data-host']: manifest.id });
  host.parentNode.insertBefore(fresh, host);
  host.parentNode.removeChild(host);
  if (kept) {
    kept.host = fresh;
    fresh.hidden = true;
  } else {
    currentHost = fresh;
    setBehind(fresh, menuCovers());
  }
  moduleLoads.set(fresh, { id: manifest.id, host: fresh, state: 'problem', shown: '', node: null, delay: null, limit: null, copy: MOUNT_PROBLEM_COPY });
  paintModuleLoad(fresh);
}

// ------------------------------------------------------------
// 進功能時本體還沒到（2026-12-24）：容器裡先放「載入中…」；超過時限、載入失敗、格式不符放提示與「再試一次」，
// 人留在功能頁。本體一到整個清掉。寫在容器裡面：保留型藏起來、圖示頁蓋住時跟著藏。
// mount() 拋錯也用同一張提示卡（showMountProblem），只有文字不同。
// ------------------------------------------------------------
const LOAD_PROBLEM_COPY = { title: '這個功能暫時載入不了', body: '可能是網路不穩，其他功能不受影響。' };
const MOUNT_PROBLEM_COPY = { title: '這個功能出了問題，暫時打不開', body: '其他功能不受影響。再試一次還是不行的話，請截圖回報。' };

function watchModuleLoad(id, host) {
  const load = { id, host, state: '', shown: '', node: null, delay: null, limit: null };
  const stop = () => { clearTimeout(load.delay); clearTimeout(load.limit); };
  load.fail = () => {
    if (moduleLoads.get(host) !== load) return;   // 人已經離開、容器拿掉了
    stop();
    load.state = 'problem';
    paintModuleLoad(host);
  };
  load.delay = setTimeout(() => { load.state = 'loading'; paintModuleLoad(host); }, MOUNT_LOADING_DELAY_MS);
  // 時限到不放棄：本體之後真的到了照常清掉提示、mount
  load.limit = setTimeout(() => { console.warn(`[shell] 模組本體超過時限還沒載入：${id}`); load.fail(); }, HOME_ENTRY_TIMEOUT_MS);
  moduleLoads.set(host, load);
  return load;
}

function endModuleLoad(host) {
  const load = moduleLoads.get(host);
  if (!load) return;
  moduleLoads.delete(host);
  clearTimeout(load.delay);
  clearTimeout(load.limit);
  if (load.node) host.removeChild(load.node);
}

function paintModuleLoad(host) {
  const load = moduleLoads.get(host);
  if (!load) return;
  // 手機圖示頁還在等嵌入頁交出項目：它自己有一行「載入中…」，容器露在下面
  const waiting = host === currentHost && !!menuState && !menuState.revealed && !menuCovers();
  if (waiting && load.state === 'problem') { revealFrame(); return; }   // 收掉那一行，revealFrame 會再畫一次
  const show = waiting ? '' : load.state;
  if (show === load.shown) return;
  if (load.node) host.removeChild(load.node);
  load.shown = show;
  load.node = show === 'problem' ? moduleProblemNode(load)
    : show ? el('p', { class: 'm-empty', role: 'status', 'data-role': 'module-loading', text: '載入中…' }) : null;
  if (load.node) host.appendChild(load.node);
}

function moduleProblemNode(load) {
  const retry = el('button', { type: 'button', class: 'btn btn-primary', 'data-role': 'module-retry', text: '再試一次' });
  const home = el('button', { type: 'button', class: 'btn btn-secondary', text: '回首頁' });
  retry.addEventListener('click', () => retryModuleLoad(load, retry));
  home.addEventListener('click', () => navigateTo('#/home'));
  const copy = load.copy || LOAD_PROBLEM_COPY;
  return el('div', { class: 'card', role: 'alert', 'data-role': 'module-load-error' }, [
    el('h2', { class: 'card-title', text: copy.title }),
    el('p', { class: 'text-muted', text: copy.body }),
    el('div', { class: 'btn-row' }, [retry, home])
  ]);
}

/** 同一份頁面裡再 import 不會重新下載（同首頁「再讀一次」）→ 確認抓得到才整頁重新整理，網址不動＝回到同一個功能與分頁 */
async function retryModuleLoad(load, btn) {
  if (reloadBlocked()) return;
  btn.setAttribute('aria-disabled', 'true');   // 不用 disabled：鍵盤焦點留在鈕上
  btn.textContent = '確認中…';
  const seq = leaveSeq;
  const hash = window.location.hash;
  // 沒離開過、沒換分頁、還登入著、本體沒有在這段時間自己到
  const wanted = () => seq === leaveSeq && window.location.hash === hash && !!auth.getUser() && moduleLoads.get(load.host) === load;
  if (await readyToReload(load.id, wanted, '再試一次')) { window.location.reload(); return; }
  btn.removeAttribute('aria-disabled');
  btn.textContent = '再試一次';
}

/** 網址進不去時要說的話（回首頁由呼叫端做）：清單這次沒載到的不知道有沒有權限，其他才是沒有權限 */
function warnCannotOpen(hash) {
  const failed = failedModuleIds.includes(parseHash(hash).moduleId);
  ui.toast(failed ? '這個功能暫時載入不了，請關掉這個頁面，重新打開再試' : '沒有權限', 'warn');
}

function goHomeWithWarning(text) {
  if (typeof text === 'string' && text) ui.toast(text, 'warn');
  else warnCannotOpen(window.location.hash);
  navigateTo('#/home');
}

/**
 * 登入導回（manifest.openReturn，2026-12-24）：營運系統獨立網址（?only=duty／schedule）的「用管理系統帳號登入」帶 ?return= 過來，
 * 這個人沒有這個模組的選單、但營運系統裡可能有考勤或排班可用 → 只跑模組的 returnOnly（取券、導回），不掛模組、不顯示任何內容。
 * returnOnly 回 false（不是考勤／排班的網址）＝照舊「沒有權限」。
 */
async function runOpenReturn(manifest, params) {
  const from = window.location.hash;
  let r = false;
  ui.loading(true);
  try {
    const body = (await manifest.entry()).default;
    if (body && typeof body.returnOnly === 'function') r = await body.returnOnly(buildCtx(manifest, null, params));
  } catch (err) {
    console.error(`[shell] 登入導回失敗：${manifest.id}`, err);
    r = '暫時沒辦法帶你回去，請回原本的頁面再登入一次';   // 出錯不等於沒有權限
  } finally { ui.loading(false); }
  if (r === true || window.location.hash !== from) return;
  goHomeWithWarning(r);
}

// ============================================================
// 修改密碼（平台層功能，2026-08-17）
//
// 用共用的 ui.dialog（它吃 DOM body），不自己刻彈窗——這正是共用元件存在的理由。
// 驗證分兩層：這裡先擋明顯錯誤（沒填、太短、兩次不一致），真正的舊密碼比對在後端，
// 前端永遠不碰任何 hash（spec §5.6）。
// ============================================================

function buildPasswordField(labelText, inputId) {
  const input = el('input', {
    class: 'input',
    id: inputId,
    type: 'password',
    autocomplete: inputId === 'pw-old' ? 'current-password' : 'new-password'
  });
  const field = el('div', { class: 'field' }, [
    el('label', { class: 'field-label', for: inputId, text: labelText }),
    input
  ]);
  return { field, input };
}

async function openChangePassword() {
  const oldF = buildPasswordField('目前密碼', 'pw-old');
  const newF = buildPasswordField('新密碼（至少 8 個字元）', 'pw-new');
  const confirmF = buildPasswordField('再輸入一次新密碼', 'pw-new2');
  const errorEl = el('p', { class: 'field-hint', 'data-role': 'pw-error' });

  const body = el('div', { class: 'stack' }, [oldF.field, newF.field, confirmF.field, errorEl]);

  const choice = await ui.dialog({
    title: '修改密碼',
    body,
    actions: [
      { label: '取消', value: null, variant: 'secondary' },
      { label: '確定修改', value: 'ok', variant: 'primary' }
    ]
  });
  if (choice !== 'ok') return;

  const oldPw = oldF.input.value;
  const newPw = newF.input.value;
  const newPw2 = confirmF.input.value;

  if (!oldPw || !newPw) {
    ui.toast('請填寫目前密碼與新密碼', 'warn');
    return openChangePassword();
  }
  if (newPw.length < 8) {
    ui.toast('新密碼至少需要 8 個字元', 'warn');
    return openChangePassword();
  }
  if (newPw !== newPw2) {
    ui.toast('兩次輸入的新密碼不一致', 'warn');
    return openChangePassword();
  }

  ui.loading(true);
  let res;
  try {
    res = await auth.changePassword(oldPw, newPw);
  } finally {
    ui.loading(false);
  }

  if (!res || !res.ok) {
    ui.toast((res && res.error) || '修改失敗', 'danger');
    return;
  }
  ui.toast('密碼已更新，下次登入請用新密碼', 'ok');
}

// ============================================================
// 路由（spec §4.9）
// ============================================================

function route() {
  if (!auth.getUser()) return; // 第二道保險：沒登入絕不處理路由
  const { moduleId, viewId, params } = parseHash(window.location.hash);
  // 登入導回要在分手機／電腦之前判斷：手機的 mobileRoute 會把沒選單的網址換成首頁，?return= 就丟了
  if (params.return && !permittedModules.some((m) => m.id === moduleId)) {
    const back = allManifests.find((m) => m.id === moduleId && m.openReturn === true);
    if (back) { runOpenReturn(back, params); return; }
  }
  if (mobileNavOn()) { mobileRoute(); return; }

  // claim／forgot／apply／apply-status 是登入前畫面的路由（login.js 管）；已登入還停在這些網址就當首頁，並把網址清掉
  if (moduleId === 'claim' || moduleId === 'forgot' || moduleId === 'apply' || moduleId === 'apply-status') {
    try { window.history.replaceState(null, '', window.location.pathname + window.location.search); } catch (e) { /* 測試環境沒有 history */ }
    renderHome();
    return;
  }
  if (!moduleId || moduleId === 'home') {
    renderHome();
    return;
  }
  // 手機版底部四格的殼頁面（電腦版網址打得到也能用）
  if (moduleId === 'apps' || moduleId === 'todo' || moduleId === 'account') {
    renderShellPage(moduleId);
    return;
  }

  const manifest = permittedModules.find((m) => m.id === moduleId);
  if (!manifest) {
    goHomeWithWarning();
    return;
  }

  // 模組改過分頁：舊的分頁網址轉到新的（manifest.viewAliases，選填）
  const moved = viewId && manifest.viewAliases && !manifest.views.some((v) => v.id === viewId) ? manifest.viewAliases[viewId] : '';
  if (moved) {
    const query = window.location.hash.split('?')[1];
    window.location.replace(`#/${manifest.id}/${moved}${query ? (moved.includes('?') ? '&' : '?') + query : ''}`);
    return;
  }

  let view = viewId ? manifest.views.find((v) => v.id === viewId) : manifest.views.find(isViewPermitted);
  if (manifest.dynamicTabs) {
    // 動態分頁：進得了模組（第一個有權限的 view）就收網址上的分頁 id，內容由模組自己決定
    const gate = manifest.views.find(isViewPermitted);
    view = gate ? { id: pickDynamicView(viewId, dynTabs[manifest.id], gate.id) } : null;
  }
  if (!view || (!manifest.dynamicTabs && !isViewPermitted(view))) {
    goHomeWithWarning();
    return;
  }

  if (currentModule && currentModule.id === manifest.id) {
    // 同一模組內切分頁／query 改變：模組本體已經掛著，殼只更新導覽狀態，不重新 mount/unmount。
    // 但模組要能知道「現在在哪個分頁」，所以原地更新模組手上那個 ctx 物件的 viewId／params
    // （不是換一個新物件——模組可能已經把 ctx 存起來），並在模組有實作選填的 onRoute(ctx)
    // 時呼叫它一次；沒實作的模組行為不變（spec §4.6／§4.7）。
    currentView = view.id;
    renderTopNav();
    renderViewNav(manifest);

    if (currentCtx) {
      currentCtx.viewId = view.id;
      currentCtx.params = params || {};
    }
    if (currentModuleBody && typeof currentModuleBody.onRoute === 'function') {
      try {
        currentModuleBody.onRoute(currentCtx);
      } catch (err) {
        console.error(`[shell] 模組 onRoute() 拋錯：${manifest.id}`, err);
      }
    }
    return;
  }

  mountModuleView(manifest, view, params);
}

// ============================================================
// 開機 / 登入 / 登出（spec §6.1）
// ============================================================

async function enterApp() {
  // 工程表單草稿：換了人就把前一人留在分頁裡的清掉，要在模組掛載前（按登出那條另外直接清）
  try { auth.purgeEngDrafts(window.sessionStorage, auth.getUser().id); } catch (e) { /* storage 被鎖也不擋登入 */ }
  ensureShellDom();
  const loaded = await loadManifests(reportManifest);
  allManifests = loaded;
  failedModuleIds = loaded.failed || [];   // 上線交接時可能配到還沒帶 failed 的舊 registry.js
  permittedModules = loaded.filter(isModulePermitted);
  initAlertPrefs();   // 提醒開關：本機快取先套，後端背景讀（要在 route() 前，首頁第一次跑就知道哪些不用算）
  route();
  // 一開就在模組頁（重新整理、LINE 連結、書籤）：首頁沒跑過，側邊欄沒有待辦數字 → 等模組頁先開好，再在背景算一次（2026-11-16）；只有模組自己重算過的不算「跑過」
  const first = parseHash(window.location.hash).moduleId;
  if (first && !['home', 'apps', 'todo', 'claim', 'forgot', 'apply', 'apply-status'].includes(first)) {
    setTimeout(() => { if (auth.getUser() && [...freshBadge, ...Object.keys(alertCache)].every((id) => homeAsked[id])) refreshAlerts(); }, NAV_BADGE_DEFER_MS);
  }
}
/** 一開就在模組頁時，背景補算側邊欄數字前先等多久（讓模組頁的讀取先走） */
const NAV_BADGE_DEFER_MS = 2500;

function showLogin() {
  clearChildren(rootEl);
  setMobileSkin(false);
  const loginRoot = el('div', { 'data-role': 'login-root' });
  rootEl.appendChild(loginRoot);
  renderLogin(loginRoot, { onSuccess: () => { enterApp(); } });
}

/**
 * @param {{expired?:boolean}} [opts] expired＝登入過期（代轉回 401，2026-10-12）：
 *   只清本機、不打後端 logout（token 已失效；也不該因此把其他裝置一起登出）。
 */
async function doLogout(opts) {
  loggingOut++;
  logoutSeq++;   // 確認到一半的重新整理一律作廢
  try { await runLogout(opts); } finally { loggingOut--; }
}

async function runLogout(opts) {
  const expired = !!(opts && opts.expired);
  const leavingUser = auth.getUser();   // 先記下是誰（teardown／logout 之後就拿不到了）
  unmountHelperSafe();
  closeFzPop();
  fontSize.leave();   // 畫面與 dzy.fz 留著（登入頁用這台上次的大小）；下一個人登入時換成他自己的
  await teardownCurrent({ destroy: true });
  await destroyAllParked();   // 保留中的嵌入頁一起卸載（營運系統等會收到登出）
  // 主動登出與被踢登出（代轉 401）都先清本人的表單簽核草稿（spec approvals §14.7「登出時清掉」；稽核草稿刻意保留，見 auth.purgeLogoutDrafts；2026-10-29 對抗驗證 A）
  try { auth.purgeLogoutDrafts(window.localStorage, leavingUser && leavingUser.id); } catch (e) { /* 共用電腦 storage 被鎖也不擋登出 */ }
  // 首頁少等的「上次件數」也在登出時清掉（只有開關開著才碰 localStorage）
  clearHomeBadges(homeStorage(), leavingUser && leavingUser.id);   // 不管開關：登出／登入過期都移除本人的上次件數
  if (expired) {
    auth.expireLocal();   // 工程表單草稿先留著給本人重登接著打；換人登入時 enterApp 會清
  } else {
    try { auth.purgeEngDrafts(window.sessionStorage); } catch (e) { /* storage 被鎖也不擋登出 */ }
    ui.loading(true); // 等後端登出最多 5 秒，期間顯示載入中
    // 2026-10-12：登出＝全部裝置一起登出。auth.logout() 先等後端（最多 5 秒）再清本機，
    // 一定要 await，否則下面的整頁重載會把還在路上的登出請求砍掉
    try { await auth.logout(); } finally { ui.loading(false); }
  }
  endSeek();
  if (dialogBack) { clearTimeout(dialogBack.timer); dialogBack = null; }
  watchFrameHistory(false);
  dropMenu();
  navCur = null;
  for (const o of [menuTabs, menuAt]) for (const k of Object.keys(o)) delete o[k];
  allManifests = [];
  failedModuleIds = [];
  permittedModules = [];
  for (const k of Object.keys(navBadgeCache)) delete navBadgeCache[k];
  for (const k of Object.keys(alertCache)) delete alertCache[k];
  for (const k of Object.keys(homeEntryLoads)) delete homeEntryLoads[k];   // 登出前還沒回來的讀取一律算被取代
  for (const k of Object.keys(navBadgeStale)) delete navBadgeStale[k];
  for (const k of Object.keys(staleBadge)) delete staleBadge[k];
  for (const k of Object.keys(latestCounts)) delete latestCounts[k];
  freshBadge.clear();
  latestBaseLoaded = false;
  appsQuery = '';
  todoSeg = 'mine';
  deptOpenState.clear();
  window.location.hash = '';
  showLogin();
  // 2026-10-12 安全修補：共用電腦登出後整頁重載，讓所有模組的記憶體（稽核快取、in-flight、
  // 各模組閉包裡的資料）一次歸零，下一個登入的帳號不可能看到上一個人的資料。
  // 保留 query（?dryrun=1 這類開關），去掉 hash。
  try {
    const loc = window.location;
    if (typeof loc.replace === 'function') loc.replace(loc.pathname + loc.search);
    else if (typeof loc.reload === 'function') loc.reload();
  } catch { /* 非瀏覽器環境（node 測試）沒有 location 可重載，略過 */ }
}

// 代轉回 401（token 失效／帳號被停用）→ 走登入過期流程。同時多支請求都 401 只處理一次。
let expiring = false;
setSessionExpiredHandler(() => {
  if (expiring || !auth.getUser()) return;
  expiring = true;
  try { ui.toast('登入已失效，請重新登入', 'warn'); } catch { /* ignore */ }
  doLogout({ expired: true }).finally(() => { expiring = false; });
});

export async function boot(mountEl) {
  rootEl = mountEl;
  registerDeviceCache();
  const ok = await auth.restore();
  if (ok) {
    await enterApp();
  } else {
    showLogin();
  }
}

// 第二道保險：不管什麼原因（手動改網址列、上一頁/下一頁……）觸發 hashchange，
// 沒有登入身分一律不處理，畫面就停在登入頁不動。
window.addEventListener('hashchange', () => {
  if (!auth.getUser()) return;
  if (mobileNavOn()) {
    if (dialogBack) return;   // 返回手勢關對話框途中不重畫
    // 殼自己疊的紀錄由 popstate 處理；這裡只接「程式直接改 location.hash」的（沒有標籤）
    if (mnav.readLabel(window.history.state)) return;
    endSeek();
  }
  route();
});

// index.html 只有 <div id="app"> 與這支 script，殼自己找到掛載點並開機。
const __mountEl = document.getElementById('app');
if (__mountEl) {
  await boot(__mountEl);
}
