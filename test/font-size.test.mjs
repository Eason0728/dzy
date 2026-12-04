// node test/font-size.test.mjs —— 字體大小設定（2026-12-04）：預設＝1、存取（本機快取／換人／dirty）、網址帶 fz=、postMessage 有送、非法值當 1、
// tokens.css 字級只多乘 --fz（標準段 px 一個都沒變）、列印固定 1。純邏輯與靜態檢查，不開瀏覽器（畫面量測在 test/e2e/fz_shots.py）。
'use strict';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
let passed = 0;
async function t(name, fn) { try { await fn(); passed++; console.log('PASS: ' + name); } catch (e) { failed++; console.error('FAIL: ' + name + '\n  ' + e.message); } }

// ---- 假的瀏覽器環境：documentElement 屬性、localStorage、iframe ----
const attrs = {};
const mem = new Map();
globalThis.document = {
  documentElement: { getAttribute: (k) => (k in attrs ? attrs[k] : null), setAttribute: (k, v) => { attrs[k] = String(v); } },
  createElement: (tag) => {
    const e = { tagName: tag, children: [], attrs: {}, listeners: {}, className: '', textContent: '', parentNode: null };
    e.setAttribute = (k, v) => { e.attrs[k] = v; };
    e.appendChild = (c) => { e.children.push(c); c.parentNode = e; return c; };
    e.insertBefore = (n) => { e.children.push(n); n.parentNode = e; return n; };
    e.removeChild = (c) => { e.children = e.children.filter((x) => x !== c); };
    e.addEventListener = (ty, f) => { (e.listeners[ty] = e.listeners[ty] || []).push(f); };
    e.removeEventListener = (ty, f) => { e.listeners[ty] = (e.listeners[ty] || []).filter((x) => x !== f); };
    e.all = (pred, out = []) => { if (pred(e)) out.push(e); e.children.forEach((c) => c.all(pred, out)); return out; };
    if (tag === 'iframe') e.contentWindow = { postMessage: (m, o) => sent.push({ m, o }) };
    return e;
  }
};
const sent = [];
const winListeners = {};
globalThis.window = {
  localStorage: { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) },
  addEventListener: (ty, f) => { winListeners[ty] = f; },
  removeEventListener: (ty) => { delete winListeners[ty]; },
  location: { replace() {}, hostname: 'dzy.mozhuting.com' }
};
globalThis.location = globalThis.window.location;
// 逾時提示用的長計時器不跑；卸載時等 150 毫秒讓登出訊息送達的短計時器要能走完
globalThis.setTimeout = (fn, ms) => { if (ms <= 500) setImmediate(fn); return 0; };
globalThis.clearTimeout = () => {};

// ---- 1. 純函式：非法值一律當 1 ----
mem.set('dzy.fz', '3');
const fz = await import('../platform/font-size.js');

await t('1a 合法值：1／2／3（數字或字串）原樣', () => {
  for (const [v, want] of [[1, 1], [2, 2], [3, 3], ['1', 1], ['2', 2], ['3', 3]]) assert.equal(fz.cleanFz(v), want);
});
await t('1b 非法值一律當 1（null／undefined／0／4／1.15／"big"／"2.5"／物件／陣列／NaN）', () => {
  for (const v of [null, undefined, 0, 4, -1, 1.15, 1.3, 'big', '2.5', '', ' 2', {}, [2], NaN, true]) assert.equal(fz.cleanFz(v), 1, String(v));
});
await t('1c 倍率對照：1→1、2→1.15、3→1.3；名稱標準／大／特大', () => {
  assert.deepEqual(fz.FZ_SCALE, { 1: 1, 2: 1.15, 3: 1.3 });
  assert.deepEqual(fz.FZ_NAMES, { 1: '標準', 2: '大', 3: '特大' });
});

// ---- 2. 預設與開頁先套快取 ----
await t('2a 沒有任何設定＝1（新模組實例，沒有 data-fz、沒有 dzy.fz）', async () => {
  delete attrs['data-fz']; mem.clear();
  const m = await import('../platform/font-size.js?case=default');
  assert.equal(m.getFz(), 1);
  assert.equal(m.fzParam(), '&fz=1');
});
await t('2b 開頁先套 <html data-fz>（index.html 開頭行內程式先設好的值）', async () => {
  attrs['data-fz'] = '2'; mem.clear();
  const m = await import('../platform/font-size.js?case=attr');
  assert.equal(m.getFz(), 2);
});
await t('2c 沒有 data-fz 屬性時讀本機 dzy.fz；壞值當 1', async () => {
  delete attrs['data-fz']; mem.set('dzy.fz', '3');
  assert.equal((await import('../platform/font-size.js?case=ls3')).getFz(), 3);
  delete attrs['data-fz']; mem.set('dzy.fz', 'huge');
  assert.equal((await import('../platform/font-size.js?case=lsbad')).getFz(), 1);
});
await t('2d index.html 開頭行內程式：只收 2／3、其餘標準，在載入樣式之後、畫面出來前執行', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const m = /localStorage\.getItem\('dzy\.fz'\); if \(v === '2' \|\| v === '3'\) fz = v;/.exec(html);
  assert.ok(m, '行內程式只收 2、3');
  assert.ok(html.indexOf("setAttribute('data-fz', fz)") > 0);
  assert.ok(html.indexOf("setAttribute('data-fz', fz)") < html.indexOf('modulepreload'), '在模組載入之前');
});

// ---- 3. 存取：換人各看各的、試跑不存、dirty ----
const m3 = await import('../platform/font-size.js?case=store');
await t('3a 使用者按「大」：立刻套到 <html>、記 dzy.fz 與該帳號快取', () => {
  m3.setFz(1); mem.clear();
  m3.loadFor('u1');
  assert.equal(m3.choose(2), true);
  assert.equal(attrs['data-fz'], '2');
  assert.equal(mem.get('dzy.fz'), '2');
  assert.equal(mem.get('dzy.u.u1.fz'), '2');
});
await t('3b 同一個值再按一次回 false（沒變）', () => assert.equal(m3.choose(2), false));
await t('3c 換人登入各看各的：乙沒有快取＝標準，不沿用甲的特大', () => {
  m3.choose(3);
  assert.equal(m3.loadFor('u2'), 1);
  assert.equal(attrs['data-fz'], '1');
  assert.equal(m3.loadFor('u1'), 3, '甲再登入回到自己的特大');
  assert.equal(attrs['data-fz'], '3');
});
await t('3d 登出後畫面與 dzy.fz 留著（登入頁用這台上次的值）', () => {
  m3.leave();
  assert.equal(m3.getFz(), 3);
  assert.equal(mem.get('dzy.fz'), '3');
});
await t('3e 後端的值為準（沒設過 null＝標準）；本機快取跟著改', () => {
  m3.loadFor('u1');
  assert.equal(m3.applyServer(2), 'changed');
  assert.equal(m3.getFz(), 2);
  assert.equal(mem.get('dzy.u.u1.fz'), '2');
  assert.equal(m3.applyServer(2), 'same');
  assert.equal(m3.applyServer(null), 'changed');
  assert.equal(m3.getFz(), 1);
});
await t('3f 後端傳壞值當 1', () => {
  m3.choose(3);
  assert.equal(m3.applyServer(99), 'changed');
  assert.equal(m3.getFz(), 1);
});
await t('3g dirty（上次沒存進帳號）：後端舊值不蓋掉本機，要求重存；存成功後解除', () => {
  m3.loadFor('u1'); m3.choose(3); m3.markDirty();
  assert.equal(m3.isDirty(), true);
  assert.equal(m3.applyServer(1), 'dirty');
  assert.equal(m3.getFz(), 3);
  m3.markSaved();
  assert.equal(m3.isDirty(), false);
  assert.equal(m3.applyServer(1), 'changed');
});
await t('3h 試跑模式：畫面照換、不寫任何本機快取', () => {
  m3.loadFor('u1'); m3.setDryRun(true);
  mem.clear();
  m3.choose(3);
  assert.equal(attrs['data-fz'], '3');
  assert.equal(mem.size, 0, 'localStorage 沒被寫');
  m3.setDryRun(false);
});
await t('3i localStorage 寫不進去（私密視窗）不會丟錯', () => {
  const real = globalThis.window.localStorage;
  globalThis.window.localStorage = { getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); }, removeItem() { throw new Error('x'); } };
  assert.doesNotThrow(() => { m3.loadFor('u9'); m3.choose(2); m3.markDirty(); m3.isDirty(); });
  globalThis.window.localStorage = real;
});

// ---- 4. 通知訂閱 ----
await t('4a onFzChange：值有變才通知；取消訂閱後不再通知；一個訂閱者丟錯不影響別人', () => {
  const m = m3;
  m.setFz(1);
  const got = [];
  const off = m.onFzChange((v) => got.push(v));
  m.onFzChange(() => { throw new Error('壞掉的訂閱者'); });
  m.onFzChange((v) => got.push('b' + v));
  m.setFz(2); m.setFz(2); m.setFz('bad');
  assert.deepEqual(got, [2, 'b2', 1, 'b1']);
  off();
  m.setFz(3);
  assert.deepEqual(got, [2, 'b2', 1, 'b1', 'b3']);
});
await t('4b fzMessage：{type:"dzy-fz", fz}；非法值當 1', () => {
  assert.deepEqual(m3.fzMessage(3), { type: 'dzy-fz', fz: 3 });
  assert.deepEqual(m3.fzMessage('x'), { type: 'dzy-fz', fz: 1 });
  assert.deepEqual(m3.fzMessage(), { type: 'dzy-fz', fz: m3.getFz() });
});

// ---- 5. 嵌入模組（用共用的 platform/font-size.js 實例）：網址帶 fz=、切換時 postMessage、卸載後不再送 ----
const ORIGIN = 'https://dzy-bulletin.github.io';
const tick = () => new Promise((r) => setImmediate(r));
const shared = await import('../platform/font-size.js');   // 嵌入模組 import 的就是這個實例
const mkCtx = () => ({ viewId: 'main', params: {}, api: { call: async () => ({ ok: false }) } });
const mods = {
  storeops: (await import('../modules/storeops/index.js')).default,
  attendance: (await import('../modules/attendance/index.js')).default,
  schedule: (await import('../modules/schedule/index.js')).default,
  purchase: (await import('../modules/purchase/index.js')).default,
  bulletin: (await import('../modules/bulletin/index.js')).default,
  'transfer-fin': (await import('../modules/transfer-fin/index.js')).default,
  payroll: (await import('../modules/payroll/index.js')).default
};
for (const [id, mod] of Object.entries(mods)) {
  await t(`5 ${id}：網址帶 fz=（跟 ui=new 同一處）、切換時 postMessage {type:'dzy-fz'}、卸載後不再送`, async () => {
    shared.setFz(2);
    const root = document.createElement('div');
    sent.length = 0;
    const unmount = mod.mount(root, mkCtx());
    await tick();
    const frame = root.all((n) => n.tagName === 'iframe')[0];
    assert.ok(frame, '有 iframe');
    assert.match(frame.src, /[?&]fz=2(&|$)/, frame.src);
    assert.ok(!/[?&]fz=2.*[?&]fz=/.test(frame.src), '只帶一次');
    sent.length = 0;
    shared.setFz(3);
    const fzMsgs = sent.filter((s) => s.m && s.m.type === 'dzy-fz');
    assert.equal(fzMsgs.length, 1, '收到一次通知');
    assert.deepEqual(fzMsgs[0].m, { type: 'dzy-fz', fz: 3 });
    assert.ok(/^https?:\/\/[^/*]+$/.test(fzMsgs[0].o), 'targetOrigin 是具體網域：' + fzMsgs[0].o);
    // 載入期間使用者又換了大小：載入完成時補送
    sent.length = 0;
    for (const f of frame.listeners.load || []) f();
    assert.equal(sent.filter((s) => s.m && s.m.type === 'dzy-fz').length, 1, '載入完成補送目前的值');
    await unmount();
    sent.length = 0;
    shared.setFz(1);
    assert.equal(sent.filter((s) => s.m && s.m.type === 'dzy-fz').length, 0, '卸載後不再送');
  });
}
await t('5z 三份營運系統嵌入檔仍逐字相同（改一邊要改三邊）', () => {
  const a = fs.readFileSync(path.join(ROOT, 'modules/storeops/embed.js'), 'utf8');
  assert.equal(fs.readFileSync(path.join(ROOT, 'modules/attendance/embed.js'), 'utf8'), a);
  assert.equal(fs.readFileSync(path.join(ROOT, 'modules/schedule/embed.js'), 'utf8'), a);
});
await t('5y 嵌入頁網址：標準也帶 fz=1（讓嵌入頁不必猜）', async () => {
  shared.setFz(1);
  const root = document.createElement('div');
  const un = mods.storeops.mount(root, mkCtx());
  await tick();
  assert.match(root.all((n) => n.tagName === 'iframe')[0].src, /&fz=1$/);
  await un();
});

// ---- 6. 靜態檢查：tokens.css ----
const tokens = fs.readFileSync(path.join(ROOT, 'platform/css/tokens.css'), 'utf8');
await t('6a 七級字級原本的 px 一個都沒變，只多乘 --fz', () => {
  const want = { xs: 12, sm: 13, base: 15, md: 16, lg: 18, xl: 22, '2xl': 28 };
  for (const [k, px] of Object.entries(want)) assert.ok(tokens.includes(`--fs-${k}: calc(${px}px * var(--fz));`), `--fs-${k}`);
  assert.ok(!/--fs-[a-z0-9]+:\s*\d+px/.test(tokens), '沒有漏掉沒乘的字級');
});
await t('6b 預設 --fz:1、大 1.15、特大 1.3；表格最多 1.15', () => {
  assert.match(tokens, /--fz: 1;\s*\n\s*--fz-tbl: 1;/);
  assert.match(tokens, /:root\[data-fz="2"\]\s*\{\s*--fz: 1\.15;\s*--fz-tbl: 1\.15;\s*\}/);
  assert.match(tokens, /:root\[data-fz="3"\]\s*\{\s*--fz: 1\.3;\s*--fz-tbl: 1\.15;\s*\}/);
});
await t('6c 列印固定標準：@media print 把 --fz、--fz-tbl 設回 1，且寫在 data-fz 規則之後', () => {
  const i = tokens.lastIndexOf('@media print');
  assert.ok(i > tokens.indexOf(':root[data-fz="3"]'));
  assert.match(tokens.slice(i), /--fz: 1;\s*--fz-tbl: 1;/);
});

// ---- 6d. 表格裡的表頭與狀態標籤跟表格倍率（最多「大」），不是全頁倍率 ----
const newCss = fs.readFileSync(path.join(ROOT, 'platform/css/ui-new.css'), 'utf8');
const compCss = fs.readFileSync(path.join(ROOT, 'platform/css/components.css'), 'utf8');
await t('6d 新外觀 .table th 字級＝calc(12px * var(--fz-tbl))（標準仍 12px），不用 --fs-xs', () => {
  const m = /:root\[data-ui="new"\] \.table th \{([^}]*)\}/.exec(newCss);
  assert.ok(m, '找得到 .table th 規則');
  assert.match(m[1], /font-size:\s*calc\(12px \* var\(--fz-tbl\)\)/);
  assert.ok(!/var\(--fs-/.test(m[1]));
});
await t('6e 表格裡的 .tag 用表格倍率；表格外的 .tag 仍跟 --fz', () => {
  assert.match(compCss, /\.table \.tag \{\s*font-size: calc\(12px \* var\(--fz-tbl\)\);\s*\}/);
  const base = /\n\.tag \{([^}]*)\}/.exec(compCss)[1];
  assert.match(base, /font-size: var\(--fs-xs\)/);
});
await t('6f 全部 [data-ui="new"] 規則裡，.table 底下沒有還在用 --fs-* 的字級', () => {
  const bad = newCss.split('\n').filter((l) => /\.table\b/.test(l) && /--fs-/.test(l));
  assert.deepEqual(bad, []);
  const block = /:root\[data-ui="new"\] \.table[^{]*\{[^}]*\}/g;
  for (const b of newCss.match(block) || []) assert.ok(!/font-size:\s*var\(--fs-/.test(b), b);
});

// ---- 7. 自動掃描腳本本身要能跑、現況要 0 ----
await t('7 掃描腳本 tools/fz-scan.mjs：寫死、不會跟著變的字級 0 處', async () => {
  const { scan } = await import('../tools/fz-scan.mjs');
  const r = scan(ROOT);
  assert.deepEqual(r.leftover, [], '剩下：\n' + r.leftover.map((x) => `  ${x.file}:${x.line} ${x.text}`).join('\n'));
  assert.ok(r.converted > 50, '轉換過的處數：' + r.converted);
});

console.log(`\n結果：${passed} 通過、${failed} 失敗`);
if (failed) process.exit(1);
