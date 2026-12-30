/**
 * modules/bulletin/index.js — 公告專區：把電子佈告欄整頁嵌進內容區（iframe），並自動登入。
 *
 * 分頁（2026-10-17）：
 *   board  公告        → ?embed=dzy            （同仁本人登入，入場券 aud＝bulletin）
 *   hist   歷史區      → 同一頁，不重新載入，只 postMessage {type:'dzy-bulletin-nav',v:1,p} 叫佈告欄切換（2026-10-20，見 nav.js）
 *   manage 公告管理    → ?embed=dzy&view=posts （佈告欄管理憑證，入場券 aud＝bulletin-admin，要 platform.bulletin）
 *   new    新增公告    → ?embed=dzy&view=new   （同上）
 *
 * 自動登入（後端 StaffClock.gs SSO 節）：佈告欄頁載好 → postMessage {type:'dzyb-sso-ready'} 給這頁
 *   → 這頁依「目前分頁」決定 aud（不採信框內說要哪一種）向平台換一次性入場券（60 秒）→ postMessage {type:'dzy-sso', ticket} 回佈告欄。
 * 管理系統的登入 token 從不交給佈告欄；換不到券就送 ticket:null，佈告欄照舊選名字（管理分頁則顯示沒有權限）。
 * 兩邊都核對對方的 origin，且只理會這個 iframe 本身送來的訊息。
 */
'use strict';
import { fzParam, bindFrameFz } from '../../platform/font-size.js';


import { BACKENDS } from '../../platform/config.js';
import { isBoardTab, navMessage } from './nav.js';
import { computeFrameSize, sizeStyle, sameSize } from './frame-size.js';

/** 新外觀（管理系統 <html data-ui="new">，2026-11-16）＋字體大小（2026-12-04，&fz=1|2|3）：帶給嵌入頁，讓子系統跟著換 */
function uiParam() {
  let ui = '';
  try { ui = document.documentElement.getAttribute('data-ui') === 'new' ? '&ui=new' : ''; } catch (e) { ui = ''; }
  return ui + fzParam();
}

const BULLETIN_ORIGIN = BACKENDS.bulletin;
const LOAD_TIMEOUT_MS = 15000;

/** 試跑模式（網址 ?dryrun=1）只擋管理系統自己的 API；嵌入的子系統照常寫入，所以 iframe 上方要明顯提示（2026-10-28 審查 #8）。
 *  行為（照常發入場券）不變。模組不 import platform/，直接看網址。 */
export const DRYRUN_EMBED_WARN = '試跑模式只保護管理系統本身；這個嵌入的子系統按送出會真的寫入，請勿送出';
function isDryRunPage() {
  try {
    return typeof location !== 'undefined' && !!location && new URLSearchParams(location.search || '').get('dryrun') === '1';
  } catch (e) {
    return false;
  }
}
function dryRunWarn() {
  const n = document.createElement('div');
  n.className = 'card';
  n.setAttribute('data-role', 'dryrun-embed-warn');
  n.setAttribute('role', 'alert');
  n.setAttribute('style', 'border-left:4px solid var(--warn);background:var(--warn-light);font-weight:700');
  n.textContent = DRYRUN_EMBED_WARN;
  return n;
}
// 2026-12-22（管理部門改外觀第 3 批）：拿掉頁頂灰字說明列與「在新分頁開啟」，內頁直接從自己的工具列開始（同調撥管理 12-20 的做法）
const VIEWS = {
  board: { src: '/?embed=dzy', aud: 'bulletin' },
  hist: { src: '/?embed=dzy', aud: 'bulletin' },
  manage: { src: '/?embed=dzy&view=posts', aud: 'bulletin-admin' },
  new: { src: '/?embed=dzy&view=new', aud: 'bulletin-admin' }
};

let state = null;   // { el, ctx, frame, view, src, ready, busy, down, timer, look, size, raf, watch }

/** 框的外觀（inline）＋量到的高度（inline）合成一個 style 屬性；沒量到 size 是空的，照舊用共用樣式的高度 */
function applyFrameStyle() {
  if (!state) return;
  const sz = state.size ? sizeStyle(state.size) : '';
  state.frame.setAttribute('style', state.look + (state.look && sz ? ';' : '') + sz);
}

/** 量框的實際位置，算出高度（算法與最小高度見 frame-size.js）。框被藏起來（保留在背景，量到的位置是 0）就什麼都不改 */
function measureFrame() {
  if (!state) return;
  const f = state.frame;
  if (typeof f.getBoundingClientRect !== 'function' || typeof f.getClientRects !== 'function' || typeof window.innerHeight !== 'number') return;
  if (!f.getClientRects().length) return;
  const r = f.getBoundingClientRect();
  if (!r || (!r.width && !r.height)) return;
  let tabTop = null, padBottom = 0;
  try {
    const tabs = document.querySelector('.m-tabs');
    if (tabs && getComputedStyle(tabs).display !== 'none') {
      const tr = tabs.getBoundingClientRect();
      if (tr && tr.height > 0) tabTop = tr.top;
    }
    const page = f.closest ? f.closest('.page') : null;
    if (page) padBottom = parseFloat(getComputedStyle(page).paddingBottom) || 0;
  } catch (e) { tabTop = null; padBottom = 0; }
  const sz = computeFrameSize({ vh: window.innerHeight, top: r.top + (window.pageYOffset || 0), tabTop, padBottom });
  if (!sz || sameSize(sz, state.size)) return;
  state.size = sz;
  applyFrameStyle();
}

/** 下一個畫面更新時才量（連續事件合併成一次）；沒有 requestAnimationFrame 的環境（單元測試）直接量 */
function scheduleMeasure() {
  if (!state || !state.watch) return;   // 卸載中（監聽已拆）不再排
  if (typeof requestAnimationFrame !== 'function') { measureFrame(); return; }
  if (state.raf) return;
  state.raf = requestAnimationFrame(() => { if (state) { state.raf = 0; measureFrame(); } });
}

/** 視窗大小、手機轉向、上方殼列與底部四格的高度改變、框從背景回到畫面（框本身大小 0→有）都要重算 */
function watchFrameSize() {
  const w = { onResize: () => scheduleMeasure(), ro: null, vv: null };
  window.addEventListener('resize', w.onResize);
  window.addEventListener('orientationchange', w.onResize);
  try {
    if (window.visualViewport && window.visualViewport.addEventListener) { w.vv = window.visualViewport; w.vv.addEventListener('resize', w.onResize); }
    if (typeof ResizeObserver === 'function') {
      w.ro = new ResizeObserver(() => scheduleMeasure());
      w.ro.observe(state.frame);
      for (const sel of ['.topbar', '[data-role="view-nav"]', '.m-bar', '.m-tabs']) {
        const n = document.querySelector(sel);
        if (n) w.ro.observe(n);
      }
    }
  } catch (e) { /* 量不到就靠視窗與分頁事件 */ }
  state.watch = w;
}

function unwatchFrameSize() {
  if (!state) return;
  const w = state.watch;
  if (w) {
    window.removeEventListener('resize', w.onResize);
    window.removeEventListener('orientationchange', w.onResize);
    if (w.vv) w.vv.removeEventListener('resize', w.onResize);
    if (w.ro) w.ro.disconnect();
  }
  state.watch = null;
  if (state.raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(state.raf);
  state.raf = 0;
}

function clearDown() {
  if (!state) return;
  if (state.timer) { clearTimeout(state.timer); state.timer = null; }
  if (state.down && state.down.parentNode) state.down.parentNode.removeChild(state.down);
  state.down = null;
  scheduleMeasure();
}

function showDown() {
  if (!state || state.down) return;
  const n = document.createElement('div');
  n.className = 'card';
  n.setAttribute('data-role', 'bulletin-down');
  n.textContent = '佈告欄暫時連不上，可按「在新分頁開啟」。';
  // 頁頂的「在新分頁開啟」拿掉後，連不上時才在這張提示卡裡給出入口
  const open = document.createElement('a');
  open.href = BULLETIN_ORIGIN + '/';
  open.target = '_blank';
  open.rel = 'noopener';
  open.className = 'btn';
  open.textContent = '在新分頁開啟';
  n.appendChild(open);
  state.el.insertBefore(n, state.frame);
  state.down = n;
  scheduleMeasure();   // 提示卡把框往下推
}

/** 系統帳號（沒有同仁編號）換不到入場券，佈告欄會改跳「請選擇你是誰」→ 在框上方說明原因（框內文字在佈告欄那邊，這裡改不到） */
export const NO_EMP_NOTE = '這個帳號沒有對應的同仁身分，下面的公告頁不會自動登入；要看、簽公告請改用同仁帳號登入。';

function clearNoEmp() {
  if (!state || !state.noEmp) return;
  if (state.noEmp.parentNode) state.noEmp.parentNode.removeChild(state.noEmp);
  state.noEmp = null;
  scheduleMeasure();
}

function showNoEmp() {
  if (!state || state.noEmp) return;
  const n = document.createElement('div');
  n.className = 'card';
  n.setAttribute('data-role', 'bulletin-no-emp');
  const manage = !!(state.ctx.can && state.ctx.can('platform.bulletin'));
  n.textContent = NO_EMP_NOTE + (manage ? '上架與管理公告請用「公告管理」分頁。' : '');
  state.el.insertBefore(n, state.frame);
  state.noEmp = n;
  scheduleMeasure();
}

/** 叫佈告欄切到目前的公告／歷史區（只在公告、歷史區這兩個分頁；佈告欄舊版會忽略） */
function sendNav() {
  if (!state || !state.ready || !isBoardTab(state.view) || !state.frame.contentWindow) return;
  state.frame.contentWindow.postMessage(navMessage(state.view), BULLETIN_ORIGIN);
}

function render(viewId) {
  const v = VIEWS[viewId] || VIEWS.board;
  state.view = VIEWS[viewId] ? viewId : 'board';
  // 公告管理／新增公告（2026-12-22 新版面）：拿掉 iframe 的外框與圓角，內容直接貼在管理系統底色上（同 store-frame）；公告、歷史區照舊有框
  state.look = state.view === 'manage' || state.view === 'new' ? 'border:0;border-radius:0;background:var(--bg)' : '';
  applyFrameStyle();
  scheduleMeasure();   // 換分頁：上方殼列可能不同（手機分頁列有無），重算高度
  // 公告 ↔ 歷史區：同一頁，不重新載入（免得重新登入），送訊息切換就好
  if (state.src === v.src && state.ready) { sendNav(); return; }
  clearDown();
  clearNoEmp();
  state.src = v.src;
  state.ready = false;
  state.timer = setTimeout(showDown, LOAD_TIMEOUT_MS); // 佈告欄頁載好會送 dzyb-sso-ready；逾時沒收到就提示
  state.frame.src = BULLETIN_ORIGIN + v.src + uiParam();
}

async function onMessage(e) {
  if (!state || e.origin !== BULLETIN_ORIGIN || e.source !== state.frame.contentWindow) return;
  if (e.data && e.data.type === 'dzyb-sso-ready') { clearDown(); state.ready = true; sendNav(); } // 佈告欄有回應＝連得上；先告訴它要停在哪個分頁
  if (!e.data || e.data.type !== 'dzyb-sso-ready' || state.busy) return;
  const frame = state.frame, aud = VIEWS[state.view].aud;
  state.busy = true;
  let ticket = null;
  let noEmp = false;
  try {
    const r = await state.ctx.api.call('bulletin', 'ssoTicket', { aud });
    if (r && r.ok && r.data && typeof r.data.ticket === 'string') ticket = r.data.ticket;
    noEmp = aud === 'bulletin' && !!r && !r.ok && ((r.data && r.data.code) || r.code) === 'no_emp';
  } catch (err) { ticket = null; }
  if (state) state.busy = false;
  if (noEmp && state && state.frame === frame && VIEWS[state.view].aud === aud) showNoEmp();
  // 換券期間切了分頁（iframe 已換頁）就不送，免得把管理券送給一般頁或反過來
  if (state && state.frame === frame && VIEWS[state.view].aud === aud && frame.contentWindow) {
    frame.contentWindow.postMessage({ type: 'dzy-sso', ticket }, BULLETIN_ORIGIN);
  }
}

export default {
  mount(el, ctx) {
    const frame = document.createElement('iframe');
    frame.title = '電子佈告欄';
    frame.className = 'bulletin-frame';
    frame.setAttribute('data-role', 'bulletin-frame');
    frame.addEventListener('error', () => showDown());

    state = { el, ctx, frame, view: 'board', src: null, ready: false, busy: false, down: null, noEmp: null, timer: null, look: '', size: null, raf: 0, watch: null };
    state.offFz = bindFrameFz(frame, BULLETIN_ORIGIN);   // 字體大小（2026-12-04）：切換時送 {type:'dzy-fz', fz}
    window.addEventListener('message', onMessage);
    if (isDryRunPage()) el.appendChild(dryRunWarn());
    el.appendChild(frame);
    watchFrameSize();
    render(ctx.viewId);
    measureFrame();   // 掛上去馬上量一次，不等下一個畫面更新（免得先閃一下共用樣式的舊高度）
    return function unmount() {
      window.removeEventListener('message', onMessage);
      unwatchFrameSize();
      clearDown();
      if (state && state.offFz) state.offFz();
      state = null;
      while (el.firstChild) el.removeChild(el.firstChild);
    };
  },
  onRoute(ctx) {
    if (!state) return;
    state.ctx = ctx;
    state.busy = false;
    render(ctx.viewId);
  }
};
