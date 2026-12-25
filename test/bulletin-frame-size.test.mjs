// node test/bulletin-frame-size.test.mjs —— 公告專區 iframe 高度（2026-12-24）：純函式算法＋模組裡「量位置、重算、藏起來不亂改、unmount 拆監聽」
'use strict';
import assert from 'node:assert/strict';
import { computeFrameSize, sizeStyle, sameSize, MIN_HEIGHT_DESKTOP, MIN_HEIGHT_MOBILE, MOBILE_GAP } from '../modules/bulletin/frame-size.js';

let failed = 0;
function t(name, fn) { try { fn(); console.log('PASS: ' + name); } catch (e) { failed++; console.error('FAIL: ' + name + '\n  ' + e.message); } }

// ---------- 純函式 ----------
t('電腦 1384×900：框頂在 140px、留白 70px → 框底貼視窗底、負 margin 抵掉留白', () => {
  const r = computeFrameSize({ vh: 900, top: 140, tabTop: null, padBottom: 70 });
  assert.deepEqual(r, { height: 760, minHeight: 520, marginBottom: -70 });
  assert.equal(140 + r.height, 900, '框底＝視窗底');
  assert.equal(140 + r.height + r.marginBottom + 70, 900, '整頁高度＝視窗高度（沒有多餘直向捲軸）');
});
t('電腦 1280×720', () => {
  const r = computeFrameSize({ vh: 720, top: 140, tabTop: null, padBottom: 70 });
  assert.equal(r.height, 580);
  assert.equal(140 + r.height + r.marginBottom + 70, 720);
});
t('電腦：框頂是小數、留白是小數 → 向下取整，整頁高度不超過視窗＋1', () => {
  const r = computeFrameSize({ vh: 900, top: 139.6, tabTop: null, padBottom: 70.4 });
  const doc = 139.6 + r.height + r.marginBottom + 70.4;
  assert.ok(doc >= 900 - 1 && doc < 900 + 1, String(doc));
  assert.ok(139.6 + r.height <= 900);
});
t('手機 390×844：底部四格上緣 781（高 63）→ 框底停在四格上面 8px，空白不超過 16px', () => {
  const r = computeFrameSize({ vh: 844, top: 100, tabTop: 781, padBottom: 84 });
  assert.equal(r.minHeight, MIN_HEIGHT_MOBILE);
  const bottom = 100 + r.height;
  assert.ok(bottom <= 781, '不被四格蓋住');
  assert.ok(781 - bottom <= 16 && 781 - bottom >= 0, '與四格之間 ' + (781 - bottom));
  assert.equal(781 - bottom <= MOBILE_GAP + 1, true);
  assert.equal(r.marginBottom, -(84 - 63 - MOBILE_GAP), '只抵掉留白超出四格＋間隙的那一段，四格那一段保留');
});
t('手機 320×568（有 iPhone 安全區 34px、四格高 97）：矮螢幕框底仍在四格上面（共用樣式的 440px 最小高度在這會蓋住）', () => {
  const r = computeFrameSize({ vh: 568, top: 110, tabTop: 568 - 97, padBottom: 84 + 34 });
  assert.ok(110 + r.height <= 568 - 97, '框底 ' + (110 + r.height));
  assert.ok(r.height < 440, '高度小於共用樣式的 440px 最小高度');
});
t('最小高度：視窗太矮時保持最小高度（電腦 520、手機 240），不縮到看不見', () => {
  assert.equal(computeFrameSize({ vh: 500, top: 140, tabTop: null, padBottom: 70 }).height, MIN_HEIGHT_DESKTOP);
  assert.equal(computeFrameSize({ vh: 390, top: 100, tabTop: 330, padBottom: 84 }).height, MIN_HEIGHT_MOBILE);
});
t('留白比四格＋間隙還小：margin-bottom 不會變成正的', () => {
  assert.equal(computeFrameSize({ vh: 800, top: 100, tabTop: 700, padBottom: 20 }).marginBottom, 0);
  assert.equal(sizeStyle(computeFrameSize({ vh: 800, top: 100, tabTop: 700, padBottom: 20 })).includes('margin-bottom:0px'), true);
});
t('量不出來（輸入不是有限數字、視窗高 0、框頂為負）→ null', () => {
  for (const bad of [null, undefined, {}, { vh: 0, top: 10 }, { vh: NaN, top: 10 }, { vh: 800, top: NaN }, { vh: 800, top: -5 }, { vh: 800, top: Infinity }])
    assert.equal(computeFrameSize(bad), null, JSON.stringify(bad));
});
t('tabTop 無效（0、NaN、比視窗高）當電腦處理', () => {
  for (const tt of [0, NaN, undefined, 5000]) assert.equal(computeFrameSize({ vh: 800, top: 100, tabTop: tt, padBottom: 70 }).minHeight, MIN_HEIGHT_DESKTOP);
});
t('sizeStyle／sameSize', () => {
  const a = computeFrameSize({ vh: 900, top: 140, tabTop: null, padBottom: 70 });
  assert.equal(sizeStyle(a), 'height:760px;min-height:520px;margin-bottom:-70px');
  assert.equal(sizeStyle(null), '');
  assert.equal(sameSize(a, { ...a }), true);
  assert.equal(sameSize(a, { ...a, height: 761 }), false);
  assert.equal(sameSize(a, null), false);
});

// ---------- 模組：假 DOM ----------
class El {
  constructor(tag) { this.tagName = tag; this.children = []; this.attrs = {}; this.className = ''; this.textContent = ''; this.listeners = {}; this.layout = { top: 140, w: 1000, h: 700, shown: true }; }
  setAttribute(k, v) { this.attrs[k] = v; }
  appendChild(c) { this.children.push(c); c.parentNode = this; return c; }
  insertBefore(n, ref) { const i = this.children.indexOf(ref); n.parentNode = this; this.children.splice(i < 0 ? this.children.length : i, 0, n); return n; }
  removeChild(c) { this.children = this.children.filter((x) => x !== c); }
  get firstChild() { return this.children[0] || null; }
  addEventListener(tp, f) { (this.listeners[tp] = this.listeners[tp] || []).push(f); }
  getClientRects() { return this.layout.shown ? [{}] : []; }
  getBoundingClientRect() { const l = this.layout; return l.shown ? { top: l.top, width: l.w, height: l.h } : { top: 0, width: 0, height: 0 }; }
  closest(sel) { return sel === '.page' ? pageEl : null; }
}
const pageEl = new El('div');
const tabsEl = new El('div');
tabsEl.layout = { top: 0, w: 390, h: 0, shown: false };
const env = { padBottom: '70px', tabsDisplay: 'none' };
const winL = {};
const rafQ = [];
let roInstances = [];
globalThis.ResizeObserver = class { constructor(cb) { this.cb = cb; this.targets = []; this.dead = false; roInstances.push(this); } observe(n) { this.targets.push(n); } disconnect() { this.dead = true; } };
globalThis.requestAnimationFrame = (fn) => { rafQ.push({ fn, live: true }); return rafQ.length; };
globalThis.cancelAnimationFrame = (id) => { if (rafQ[id - 1]) rafQ[id - 1].live = false; };
const flush = () => { const q = rafQ.splice(0); q.forEach((x) => x.live && x.fn()); };
globalThis.getComputedStyle = (n) => (n === tabsEl ? { display: env.tabsDisplay } : n === pageEl ? { paddingBottom: env.padBottom } : { display: 'block' });
globalThis.document = { createElement: (tg) => new El(tg), querySelector: (s) => (s === '.m-tabs' ? tabsEl : null) };
globalThis.window = {
  innerHeight: 900, pageYOffset: 0,
  addEventListener: (tp, f) => { (winL[tp] = winL[tp] || []).push(f); },
  removeEventListener: (tp, f) => { winL[tp] = (winL[tp] || []).filter((x) => x !== f); }
};
globalThis.setTimeout = () => 1;
globalThis.clearTimeout = () => {};

const bulletin = (await import('../modules/bulletin/index.js')).default;
const { BACKENDS } = await import('../platform/config.js');
const root = new El('div');
const unmount = bulletin.mount(root, { viewId: 'board', api: { call: async () => ({ ok: false }) } });
const frame = root.children.find((n) => n.tagName === 'iframe');

t('掛上去馬上量：電腦高度＝視窗 900 − 框頂 140、min-height 520、margin-bottom −70（沒等下一個畫面更新）', () => {
  assert.equal(frame.attrs.style, 'height:760px;min-height:520px;margin-bottom:-70px');
});
t('只有框本身的 inline style 被改（不碰 class，共用樣式與其他模組不受影響）', () => {
  assert.equal(frame.className, 'bulletin-frame');
  assert.equal(frame.attrs['data-role'], 'bulletin-frame');
});
t('監聽：resize、orientationchange 各一個；ResizeObserver 盯著框', () => {
  assert.equal((winL.resize || []).length, 1);
  assert.equal((winL.orientationchange || []).length, 1);
  assert.ok(roInstances.length === 1 && roInstances[0].targets.includes(frame));
});
t('視窗變矮（resize 事件）→ 下個畫面更新重算', () => {
  window.innerHeight = 720;
  winL.resize[0]();
  assert.equal(frame.attrs.style, 'height:760px;min-height:520px;margin-bottom:-70px', '還沒到下個畫面更新，不動');
  flush();
  assert.equal(frame.attrs.style, 'height:580px;min-height:520px;margin-bottom:-70px');
});
t('連續多次 resize 合併成一次量測', () => {
  window.innerHeight = 800;
  winL.resize[0](); winL.resize[0](); winL.resize[0]();
  assert.equal(rafQ.filter((x) => x.live).length, 1);
  flush();
  assert.equal(frame.attrs.style, 'height:660px;min-height:520px;margin-bottom:-70px');
});
t('框被藏起來（保留在背景，量到的位置是 0）：不改高度；回到畫面（ResizeObserver 通知）才重算', () => {
  const before = frame.attrs.style;
  frame.layout.shown = false;
  window.innerHeight = 1000;
  roInstances[0].cb(); flush();
  assert.equal(frame.attrs.style, before, '藏著時不能寫成錯的值');
  frame.layout.shown = true;
  roInstances[0].cb(); flush();
  assert.equal(frame.attrs.style, 'height:860px;min-height:520px;margin-bottom:-70px');
});
t('框頂被提示卡／上方殼列推到別處 → 通知後重算', () => {
  frame.layout.top = 200;
  roInstances[0].cb(); flush();
  assert.equal(frame.attrs.style, 'height:800px;min-height:520px;margin-bottom:-70px');
  frame.layout.top = 140;
});
t('已捲動的頁面：用「框頂＋捲動量」算，不會因為捲了就變矮', () => {
  window.pageYOffset = 50; frame.layout.top = 90;
  roInstances[0].cb(); flush();
  assert.equal(frame.attrs.style, 'height:860px;min-height:520px;margin-bottom:-70px');
  window.pageYOffset = 0; frame.layout.top = 140;
});
t('換分頁（onRoute）：管理頁無外框＋高度一起帶；回公告外框拿掉、高度仍在', () => {
  window.innerHeight = 900;
  bulletin.onRoute({ viewId: 'manage', api: { call: async () => ({ ok: false }) } });
  flush();
  assert.equal(frame.attrs.style, 'border:0;border-radius:0;background:var(--bg);height:760px;min-height:520px;margin-bottom:-70px');
  bulletin.onRoute({ viewId: 'board', api: { call: async () => ({ ok: false }) } });
  assert.equal(frame.attrs.style, 'height:760px;min-height:520px;margin-bottom:-70px');
});
t('手機：有底部四格（上緣 781、高 63）→ 框底停在四格上面 8px、min-height 240', () => {
  window.innerHeight = 844; frame.layout.top = 100;
  env.tabsDisplay = 'flex'; env.padBottom = '84px';
  tabsEl.layout = { top: 781, w: 390, h: 63, shown: true };
  winL.resize[0](); flush();
  assert.equal(frame.attrs.style, 'height:673px;min-height:240px;margin-bottom:-13px');
  assert.equal(100 + 673, 781 - MOBILE_GAP);
});
t('回到電腦寬度（四格 display:none）→ 改回電腦算法', () => {
  env.tabsDisplay = 'none'; env.padBottom = '70px'; window.innerHeight = 900; frame.layout.top = 140;
  winL.resize[0](); flush();
  assert.equal(frame.attrs.style, 'height:760px;min-height:520px;margin-bottom:-70px');
});
t('iframe 網址與 src 不受影響（只有 style 變）', () => {
  assert.ok(frame.src.startsWith(BACKENDS.bulletin + '/?embed=dzy'), frame.src);
});
t('unmount：resize／orientationchange 監聽拆掉、ResizeObserver 斷線、排好的更新取消', () => {
  window.innerHeight = 500;
  winL.resize[0]();                       // 排了一個
  assert.equal(rafQ.filter((x) => x.live).length, 1);
  unmount();
  assert.equal((winL.resize || []).length, 0);
  assert.equal((winL.orientationchange || []).length, 0);
  assert.ok(roInstances[0].dead);
  assert.equal(rafQ.filter((x) => x.live).length, 0);
});
t('unmount 後再收到通知也不報錯、不再改框', () => {
  const s = frame.attrs.style;
  roInstances[0].cb(); flush();
  assert.equal(frame.attrs.style, s);
});
process.exit(failed ? 1 : 0);
