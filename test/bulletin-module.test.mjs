// node test/bulletin-module.test.mjs —— 公告專區 iframe：網址來源讀 BACKENDS.bulletin；載入逾時顯示提示
'use strict';
import assert from 'node:assert/strict';
import { BACKENDS } from '../platform/config.js';

class El {
  constructor(tag) { this.tagName = tag; this.children = []; this.attrs = {}; this.className = ''; this.textContent = ''; this.hidden = false; this.listeners = {}; }
  setAttribute(k, v) { this.attrs[k] = v; }
  appendChild(c) { this.children.push(c); c.parentNode = this; return c; }
  insertBefore(n, ref) { const i = this.children.indexOf(ref); n.parentNode = this; this.children.splice(i < 0 ? this.children.length : i, 0, n); return n; }
  removeChild(c) { this.children = this.children.filter((x) => x !== c); }
  get firstChild() { return this.children[0] || null; }
  addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); }
  all(pred, out = []) { if (pred(this)) out.push(this); this.children.forEach((c) => c.all(pred, out)); return out; }
}
const timers = [];
globalThis.document = { createElement: (t) => new El(t) };
const winListeners = {};
globalThis.window = {
  addEventListener: (t, f) => { winListeners[t] = f; },
  removeEventListener: (t) => { delete winListeners[t]; }
};
globalThis.setTimeout = (fn, ms) => { timers.push({ fn, ms, live: true }); return timers.length; };
globalThis.clearTimeout = (id) => { if (timers[id - 1]) timers[id - 1].live = false; };

const bulletin = (await import('../modules/bulletin/index.js')).default;
const ctx = { viewId: 'board', api: { call: async () => ({ ok: false }) } };
let failed = 0;
function t(name, fn) { try { fn(); console.log('PASS: ' + name); } catch (e) { failed++; console.error('FAIL: ' + name + '\n  ' + e.message); } }

const root = new El('div');
const unmount = bulletin.mount(root, ctx);
const frame = root.all((n) => n.tagName === 'iframe')[0];
t('config.js 有 BACKENDS.bulletin', () => assert.equal(BACKENDS.bulletin, 'https://dzy-bulletin.github.io'));
t('iframe 網址來自 BACKENDS.bulletin', () => assert.ok(frame.src.startsWith(BACKENDS.bulletin + '/'), frame.src));
t('排了逾時計時器（15 秒）', () => assert.ok(timers.some((x) => x.live && x.ms === 15000)));
t('逾時前不顯示提示', () => assert.equal(root.all((n) => n.attrs['data-role'] === 'bulletin-down').length, 0));
timers.filter((x) => x.live).forEach((x) => x.fn());
t('逾時後顯示「暫時連不上」並提到新分頁開啟', () => {
  const n = root.all((x) => x.attrs['data-role'] === 'bulletin-down')[0];
  assert.ok(n && /暫時連不上/.test(n.textContent) && /在新分頁開啟/.test(n.textContent));
});
t('2026-12-22 改外觀：頁頂沒有灰字說明列（.bulletin-bar）；連不上時提示卡裡有「在新分頁開啟」連結（新分頁、noopener、連佈告欄首頁）', () => {
  assert.equal(root.all((n) => n.className === 'bulletin-bar').length, 0);
  assert.equal(root.all((n) => n.tagName === 'a' && n.textContent === '在新分頁開啟' && n.className === 'btn').length, 1);
  const a = root.all((n) => n.tagName === 'a')[0];
  assert.equal(a.href, BACKENDS.bulletin + '/');
  assert.equal(a.target, '_blank');
  assert.equal(a.rel, 'noopener');
  assert.deepEqual(root.children.map((n) => n.tagName), ['div', 'iframe'], '內容區只有 iframe（連不上才多一張提示卡）');
});
unmount();

// 2026-10-20：公告／歷史區搬到管理系統分頁列
const { BOARD_TABS, navMessage } = await import('../modules/bulletin/nav.js');
const manifest = (await import('../modules/bulletin/manifest.js')).default;
const { validateManifest } = await import('../platform/manifest-check.js');
t('manifest：前兩個分頁＝BOARD_TABS（公告、歷史區，人人可看）；公告管理／新增公告仍要 platform.bulletin', () => {
  assert.deepEqual(manifest.views.slice(0, 2).map((v) => [v.id, v.name]), BOARD_TABS);
  for (const v of manifest.views.slice(0, 2)) assert.deepEqual(v.requires, ['platform.login']);
  assert.deepEqual(manifest.views.slice(2).map((v) => [v.id, v.requires]), [['manage', ['platform.bulletin']], ['new', ['platform.bulletin']]]);
  const r = validateManifest(manifest);
  assert.ok(r.ok !== false && !(r.errors && r.errors.length), JSON.stringify(r));
});
t('切換訊息：公告／歷史區照送，其他一律回公告', () => {
  assert.deepEqual(navMessage('hist'), { type: 'dzy-bulletin-nav', v: 1, p: 'hist' });
  for (const bad of [null, undefined, 'manage', 'new', '', '__proto__']) assert.equal(navMessage(bad).p, 'board');
});

const posted = [];
const fakeWin = { postMessage: (m, o) => posted.push([m, o]) };
const root2 = new El('div');
const ctx2 = { viewId: 'hist', api: { call: async () => ({ ok: true, data: { ticket: 'x'.repeat(64) } }) } };
const un2 = bulletin.mount(root2, ctx2);
const fr2 = root2.all((n) => n.tagName === 'iframe')[0];
fr2.contentWindow = fakeWin;
const src0 = fr2.src;
t('重新整理停在歷史區：iframe 載的是一般佈告欄頁', () => assert.equal(src0, BACKENDS.bulletin + '/?embed=dzy&fz=1'));
t('佈告欄還沒回應前不送切換訊息', () => { bulletin.onRoute({ ...ctx2, viewId: 'hist' }); assert.equal(posted.length, 0); });
const fire = (data, origin = BACKENDS.bulletin, source = fakeWin) => winListeners.message({ data, origin, source });
await fire({ type: 'dzyb-sso-ready' }, 'https://evil.example');
await fire({ type: 'dzyb-sso-ready' }, BACKENDS.bulletin, {});
t('別的來源／別的視窗說 ready 一律不理', () => assert.equal(posted.length, 0));
await fire({ type: 'dzyb-sso-ready' });
t('佈告欄 ready → 先送「切到歷史區」再送入場券，targetOrigin 寫死', () => {
  assert.deepEqual(posted[0], [{ type: 'dzy-bulletin-nav', v: 1, p: 'hist' }, BACKENDS.bulletin]);
  assert.equal(posted[1][0].type, 'dzy-sso');
  assert.equal(posted[1][1], BACKENDS.bulletin);
});
posted.length = 0;
bulletin.onRoute({ ...ctx2, viewId: 'board' });
t('歷史區 → 公告：不重新載入 iframe，只送切換訊息', () => {
  assert.equal(fr2.src, src0);
  assert.deepEqual(posted, [[{ type: 'dzy-bulletin-nav', v: 1, p: 'board' }, BACKENDS.bulletin]]);
});
posted.length = 0;
bulletin.onRoute({ ...ctx2, viewId: 'manage' });
t('公告 → 公告管理：換成管理頁、不送切換訊息', () => {
  assert.equal(fr2.src, BACKENDS.bulletin + '/?embed=dzy&view=posts&fz=1');
  assert.equal(posted.length, 0);
});
t('2026-12-22：公告管理／新增公告的 iframe 無外框無圓角；公告、歷史區照舊有框', () => {
  assert.match(fr2.attrs.style, /border:0;border-radius:0/);
  bulletin.onRoute({ ...ctx2, viewId: 'new' });
  assert.match(fr2.attrs.style, /border:0;border-radius:0/);
  bulletin.onRoute({ ...ctx2, viewId: 'hist' });
  assert.equal(fr2.attrs.style, '');
  bulletin.onRoute({ ...ctx2, viewId: 'manage' });
});
bulletin.onRoute({ ...ctx2, viewId: 'hist' });
t('公告管理 → 歷史區：重新載入一般頁（等 ready 才送切換）', () => {
  assert.equal(fr2.src, src0);
  assert.equal(posted.length, 0);
});
un2();

// 2026-12-30 驗收 C2：系統帳號換不到入場券（no_emp）→ 框上方說明原因；其他失敗不顯示；管理分頁不顯示
for (const [label, code, viewId, canManage, want] of [
  ['系統帳號（no_emp）看公告、有公告管理權限', 'no_emp', 'board', true, '公告管理'],
  ['系統帳號（no_emp）、沒有公告管理權限', 'no_emp', 'board', false, ''],
  ['其他失敗（沒登入等）', 'unauthorized', 'board', true, null],
  ['管理分頁（另一種券）', 'no_emp', 'manage', true, null]
]) {
  const r4 = new El('div');
  const un4 = bulletin.mount(r4, { viewId, can: () => canManage, api: { call: async () => ({ ok: false, error: '這個帳號沒有同仁編號', data: { code } }) } });
  const fr4 = r4.all((n) => n.tagName === 'iframe')[0];
  fr4.contentWindow = fakeWin;
  posted.length = 0;
  await fire({ type: 'dzyb-sso-ready' });
  const notes = r4.all((n) => n.attrs['data-role'] === 'bulletin-no-emp');
  t(`no_emp 說明：${label}`, () => {
    assert.deepEqual(posted[posted.length - 1][0], { type: 'dzy-sso', ticket: null }, '照舊回 ticket:null');
    if (want === null) { assert.equal(notes.length, 0); return; }
    assert.equal(notes.length, 1);
    assert.ok(notes[0].textContent.includes('沒有對應的同仁身分') && r4.children.indexOf(notes[0]) < r4.children.indexOf(fr4));
    assert.equal(notes[0].textContent.includes('公告管理'), want === '公告管理');
    bulletin.onRoute({ viewId: 'manage', can: () => canManage, api: { call: async () => ({ ok: false }) } });
    assert.equal(r4.all((n) => n.attrs['data-role'] === 'bulletin-no-emp').length, 0, '換到管理分頁要收掉');
  });
  un4();
}

// 試跑模式（?dryrun=1）只擋管理系統自己的 API；嵌入的佈告欄照常寫入（簽名、上架）→ iframe 上方要有明顯提示（2026-10-28 #8）
for (const dry of [true, false]) {
  globalThis.location = { hostname: 'dzy.mozhuting.com', search: dry ? '?dryrun=1' : '' };
  const r3 = new El('div');
  const un3 = bulletin.mount(r3, { viewId: 'board', api: { call: async () => ({ ok: false }) } });
  const warn = r3.all((n) => n.attrs['data-role'] === 'dryrun-embed-warn');
  const fr3 = r3.all((n) => n.tagName === 'iframe')[0];
  t(dry ? '★?dryrun=1 → iframe 上方顯示「嵌入的子系統會真的寫入」提示' : '沒有 ?dryrun=1 → 不顯示試跑提示', () => {
    if (dry) {
      assert.equal(warn.length, 1);
      assert.equal(warn[0].textContent, '試跑模式只保護管理系統本身；這個嵌入的子系統按送出會真的寫入，請勿送出');
      assert.ok(r3.children.indexOf(warn[0]) < r3.children.indexOf(fr3), '提示在 iframe 上方');
      assert.ok(fr3.src.startsWith(BACKENDS.bulletin + '/?embed=dzy'), '照常載入佈告欄');
    } else {
      assert.equal(warn.length, 0);
    }
  });
  un3();
  delete globalThis.location;
}
process.exit(failed ? 1 : 0);
