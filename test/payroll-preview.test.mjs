// node test/payroll-preview.test.mjs —— 薪酬「先顯示 mini 先算的結果」轉接（薪資快速通道 C1-3，2026-12-17；取代 A2 讀取暫存的版本）
// 全程假 fetch、假 DOM（最小可用），一次真實網路都不打；token 是本檔自造的假值。
// 重點：舊薪酬頁（沒帶 preview）行為不變；偷看的 payload 跟真的讀一樣；預覽只在正式結果之前送；預覽期間寫入與匯出被擋。
'use strict';

class MemoryStorage {
  constructor() { this._m = new Map(); }
  getItem(k) { return this._m.has(k) ? this._m.get(k) : null; }
  setItem(k, v) { this._m.set(k, String(v)); }
  removeItem(k) { this._m.delete(k); }
  clear() { this._m.clear(); }
}
globalThis.localStorage = new MemoryStorage();
globalThis.sessionStorage = new MemoryStorage();

// ── 最小假 DOM（只夠 modules/payroll/index.js mount 用）──
const winListeners = {};
globalThis.window = {
  addEventListener(t, f) { (winListeners[t] = winListeners[t] || []).push(f); },
  removeEventListener(t, f) { winListeners[t] = (winListeners[t] || []).filter((x) => x !== f); },
  localStorage: globalThis.localStorage
};
globalThis.location = { hostname: 'platform.example.test', search: '', pathname: '/', href: 'https://platform.example.test/' };
function fakeEl(tag) {
  const el = { tag, children: [], attrs: {}, className: '', textContent: '', parentNode: null,
    setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k] || null; }, removeAttribute(k) { delete this.attrs[k]; },
    addEventListener() {}, removeEventListener() {},
    appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
    insertBefore(c) { c.parentNode = this; this.children.unshift(c); return c; },
    removeChild(c) { this.children = this.children.filter((x) => x !== c); c.parentNode = null; return c; },
    get firstChild() { return this.children[0] || null; } };
  if (tag === 'iframe') { el.posted = []; el.contentWindow = { postMessage: (m, o) => el.posted.push({ m: JSON.parse(JSON.stringify(m)), o }) }; }
  return el;
}
globalThis.document = { createElement: fakeEl, documentElement: { getAttribute: () => null, setAttribute() {} } };

const { login, logout, __setTransport, getToken } = await import('../platform/auth.js');
const { call: apiCall } = await import('../platform/api.js');
const bridge = await import('../modules/payroll/bridge.js');
const { default: payrollModule } = await import('../modules/payroll/index.js');
const { isReadAction, __setDryRun } = await import('../platform/dryrun.js');

let passed = 0, failed = 0;
const ok = (cond, label) => { if (cond) { passed++; console.log('PASS ' + label); } else { failed++; console.log('FAIL ' + label); } };
const eq = (a, b, label) => ok(JSON.stringify(a) === JSON.stringify(b), label + (JSON.stringify(a) === JSON.stringify(b) ? '' : '\n   實際 ' + JSON.stringify(a) + '\n   預期 ' + JSON.stringify(b)));
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

__setTransport(async (req) => (req.action === 'login' ? { ok: true, data: { token: 'tok-pay-1', user: { id: 'u9', name: '會計', role: 'accountant', node: '' }, perms: ['payroll.write'] } } : { ok: false, error: 'x' }));
await login('u', 'pw');
__setTransport(null);
ok(getToken() === 'tok-pay-1', '0: 假登入成功');

// ───────────── 純函式 ─────────────
eq(bridge.PREVIEW_ACTIONS, ['payroll_calc'],
  '1a: PREVIEW_ACTIONS＝mini proxy-hook.js PAYROLL_FAST_ACTIONS（兩邊測試都寫死同一份；payroll_month 等 w5 再加）');
for (const a of bridge.PREVIEW_ACTIONS) ok(!isReadAction('payroll', a), '1b: ' + a + ' 是寫入（預覽期間 blockedWhileHolding 會擋它自己的重算）');
const base = { type: 'dzy-payroll-call', v: 1, id: 'c1_x', action: 'payroll_calc', body: { store: 'CF', ym: '2026-11' } };
eq(bridge.parseCall(base), { id: 'c1_x', action: 'payroll_calc', payload: { store: 'CF', ym: '2026-11' } }, '1c: 沒帶 preview＝回傳跟改版前一模一樣');
eq(bridge.parseCall({ ...base, preview: 1 }).preview, true, '1d: preview:1 才帶旗標');
for (const v of [true, '1', 2, 0, null]) ok(bridge.parseCall({ ...base, preview: v }).preview === undefined, '1e: preview=' + JSON.stringify(v) + ' 不算');
ok(bridge.wantsPreview(bridge.parseCall({ ...base, preview: 1 })), '1f: 清單內＋preview → 偷看');
ok(!bridge.wantsPreview(bridge.parseCall(base)), '1g: 沒帶 preview 不偷看');
for (const a of ['payroll_status', 'payroll_month', 'payroll_master_get', 'payroll_finalize', 'payroll_input_set', 'payroll_attendance_export', 'payroll_xmap_get', 'payroll_dzy_staff', 'payroll_bank_get']) ok(!bridge.wantsPreview(bridge.parseCall({ ...base, action: a, preview: 1 })), '1h: ' + a + ' 不偷看');
__setDryRun(true);
ok(!bridge.wantsPreview(bridge.parseCall({ ...base, preview: 1 })), '1h2: 試跑模式（?dryrun=1）：寫入根本不會送出，不偷看、不顯示預覽');
__setDryRun(false);
ok(bridge.wantsPreview(bridge.parseCall({ ...base, preview: 1 })), '1h3: 不是試跑模式才偷看');
__setDryRun(null);
eq(bridge.peekUrlOf('https://x.example/platform/proxy'), 'https://x.example/platform/proxy-peek', '1i: 偷看網址');
eq(bridge.peekUrlOf('https://x.example/platform/api'), '', '1j: 推不出來＝空');
const DAT = '2026-12-17T01:02:03.000Z';
eq(bridge.parsePeek({ ok: true, hit: true, age_ms: 1200, data_at: DAT, res: { ok: true, master: [1], store: 'CF' } }), { result: { master: [1], store: 'CF', ok: true }, ageMs: 1200, dataAt: DAT }, '1k: 命中→薪酬頁扁平形狀（帶資料時間）');
for (const bad of [null, { ok: true, hit: false }, { ok: true, hit: true, age_ms: -1, data_at: DAT, res: { ok: true } }, { ok: true, hit: true, age_ms: 'x', data_at: DAT, res: { ok: true } },
  { ok: true, hit: true, age_ms: 1, data_at: DAT, res: { ok: false, error: 'x' } }, { ok: true, hit: true, age_ms: 1, data_at: DAT, res: [1] }, { ok: false, error: 'NO_TOKEN' },
  { ok: false, hit: true, age_ms: 1, data_at: DAT, res: { ok: true } }, { ok: true, hit: false, age_ms: 1, data_at: DAT, res: { ok: true } }, { hit: true, age_ms: 1, data_at: DAT, res: { ok: true } },
  { ok: true, hit: true, age_ms: 1, res: { ok: true } }, { ok: true, hit: true, age_ms: 1, data_at: 'yesterday', res: { ok: true } }, { ok: true, hit: true, age_ms: 1, data_at: 123, res: { ok: true } }]) eq(bridge.parsePeek(bad), null, '1l: 不算命中（畫面一定要標資料時間，沒有就不顯示） ' + JSON.stringify(bad));
for (const a of ['payroll_calc', 'payroll_finalize', 'payroll_master_set', 'payroll_input_set', 'payroll_bonus_set', 'payroll_holiday_sync', 'payroll_attendance_export', 'payroll_unknown_thing']) ok(bridge.blockedWhileHolding(a), '1m: 預覽中擋 ' + a);
for (const a of ['payroll_month', 'payroll_status', 'payroll_master_get', 'payroll_dzy_staff', 'payroll_dzy_xmap']) ok(!bridge.blockedWhileHolding(a), '1n: 預覽中不擋讀取 ' + a);
const tr = bridge.createPreviewTracker();
tr.start('a', 'K1'); ok(tr.canPreview('a') && !tr.holding(), '1o: 開始後可預覽、還沒擋');
tr.markShown('a'); ok(!tr.canPreview('a') && tr.holding(), '1p: 送過預覽＝擋、不再送第二次');
tr.finish('a', 'K1', true); ok(!tr.canPreview('a') && !tr.holding(), '1q: 正式結果成功＝解除、之後到的預覽丟');
tr.markShown('zz'); ok(!tr.holding(), '1r: 沒 start 的 id 不會進入擋');
tr.start('b', 'K2'); tr.markShown('b'); tr.finish('b', 'K2', false);
ok(tr.holding() && tr.staleCount() === 1, '1r2: 正式失敗＝預覽留著、繼續擋（不變式 C）');
tr.finish('x', 'K9', true); ok(tr.holding(), '1r3: 別份請求成功不解除');
tr.finish('y', 'K2', false); ok(tr.holding(), '1r4: 同一份重讀又失敗仍擋');
tr.finish('z', 'K2', true); ok(!tr.holding(), '1r5: 同一份請求之後讀成功（不論有沒有帶 preview）＝解除');
tr.start('c', 'K3'); tr.markShown('c'); tr.finish('c', 'K3', false); tr.drop('c'); ok(!tr.holding(), '1r6: 薪酬頁說丟掉預覽＝解除');
tr.start('d', 'K4'); tr.markShown('d'); tr.finish('d', 'K4', false); tr.reset(); ok(!tr.holding(), '1r7: 頁面重新載入＝解除');
tr.start('e', 'K5'); tr.finish('e', 'K5', false); ok(!tr.holding(), '1r8: 沒送過預覽的失敗不會擋');
{ // 1r9. 先算作廢與 10 秒計時（假時鐘）
  let t = 1000; const t2 = bridge.createPreviewTracker(() => t);
  ok(!t2.anyInflight() && !t2.voidOverdue(), '1r9a: 一開始沒有在途、沒有逾時');
  const tk = t2.start('a', 'K'); ok(t2.anyInflight(), '1r9b: 登記後有在途');
  t2.markShown('a', tk);
  eq(t2.finish('a', 'K', false, tk), true, '1r9c: 預覽已送、正式失敗＝要送作廢（回 true）');
  ok(!t2.anyInflight() && t2.holding(), '1r9d: 在途沒了、預覽留著');
  t += bridge.PREVIEW_VOID_WAIT_MS - 1; ok(!t2.voidOverdue(), '1r9e: 9.999 秒還沒逾時');
  t += 1; ok(t2.voidOverdue(), '1r9f: 滿 10 秒逾時');
  t2.drop('a'); ok(!t2.voidOverdue() && !t2.holding(), '1r9g: drop 後不再逾時、不再擋');
  const t3 = t2.start('b', 'K'); t2.markShown('b', t3); eq(t2.finish('b', 'K', true, t3), false, '1r9h: 成功不送作廢');
  const t4 = t2.start('c', 'K'); eq(t2.finish('c', 'K', false, t4), false, '1r9i: 沒送過預覽的失敗不送作廢');
  const t5 = t2.start('d', 'K'); t2.markShown('d', t5); t2.finish('d', 'K', false, t5); t += 20000; t2.reset(); ok(!t2.voidOverdue(), '1r9j: reset 清掉計時');
  const t6 = t2.start('e', 'K'); t2.markShown('e', t6); t2.finish('e', 'K', false, t6); t += 20000; t2.release('K'); ok(!t2.voidOverdue() && !t2.holding(), '1r9k: 同一份請求讀回成功也清掉計時');
  eq(bridge.previewVoidMessage('x1'), { type: 'dzy-payroll-preview', v: 1, id: 'x1', result: null, cached_at: null, data_at: null, preview_void: true }, '1r9l: 作廢訊息形狀');
  eq(bridge.parsePeek({ ok: true, hit: true, age_ms: 1, data_at: DAT, res: null }), null, '1r9m: result 是 null 的訊息本來就不會被當成預覽顯示（舊薪酬頁會忽略作廢訊息）');
}
eq(bridge.callKey({ action: 'payroll_month', payload: { ym: '2026-11', store: 'CF' } }), bridge.callKey({ action: 'payroll_month', payload: { store: 'CF', ym: '2026-11' } }), '1r9: 同一份請求的識別不看鍵順序');
ok(bridge.callKey({ action: 'payroll_month', payload: { store: 'CF' } }) !== bridge.callKey({ action: 'payroll_month', payload: { store: 'MS' } }), '1r10: 不同店不同識別');
eq(bridge.parsePreviewDrop({ type: 'dzy-payroll-preview-drop', v: 1, id: 'c1_x' }), 'c1_x', '1r11: 丟掉預覽訊息');
for (const bad of [null, { type: 'dzy-payroll-preview-drop', v: 2, id: 'a' }, { type: 'dzy-payroll-preview-drop', v: 1, id: '<x>' }, { type: 'x', v: 1, id: 'a' }]) eq(bridge.parsePreviewDrop(bad), null, '1r12: 不合格忽略 ' + JSON.stringify(bad));
eq(bridge.previewMessage('c1', { ok: true }, 1500, 10000, DAT), { type: 'dzy-payroll-preview', v: 1, id: 'c1', result: { ok: true }, cached_at: 8500, data_at: DAT }, '1s: 預覽訊息（帶資料時間）');

// ───────────── 偷看 payload ＝ 真的讀送出的 payload ─────────────
{
  const sent = [];
  globalThis.fetch = async (url, opt) => { sent.push({ url: String(url), body: JSON.parse(opt.body) }); return { status: 200, ok: true, json: async () => ({ ok: true }) }; };
  const pageBody = { store: 'CF', ym: '2026-11', inputs: {}, att_fmt: 2, admin_key: 'X', token: 'T', operator: '冒充', scope: '*', level: 'admin', account: 'a', key: 'k', code: 'c', pass: 'p', adminKey: 'K', pin_master: 'P', nested: { scope: 'keep' } };
  const c = bridge.parseCall({ type: 'dzy-payroll-call', v: 1, id: 'p1', action: 'payroll_calc', body: pageBody, preview: 1 });
  await apiCall('payroll', c.action, c.payload);
  const real = sent[0].body;
  const pk = bridge.buildPeekBody(getToken(), c);
  eq(pk.payload, real.payload, '2a: 偷看的 payload 跟 api.js 真的送出的完全一樣（同一把鍵）');
  eq([pk.token, pk.ns, pk.action], [real.token, real.ns, real.action], '2b: token／ns／action 一樣');
  ok(/\/platform\/proxy$/.test(sent[0].url), '2c: 真的送打 /platform/proxy');
}

// ───────────── 轉接整合（假 DOM＋假 ctx.api.call＋假 fetch）─────────────
function deferred() { let resolve; const p = new Promise((r) => { resolve = r; }); return { p, resolve }; }
function mountWith() {
  const calls = [];
  const pending = [];
  const ctx = { viewId: 'dash', api: { call: (ns, action, payload) => { const d = deferred(); calls.push({ ns, action, payload }); pending.push(d); return d.p; } } };
  const el = fakeEl('div');
  const unmount = payrollModule.mount(el, ctx);
  const frame = el.children.find((x) => x.tag === 'iframe');
  const send = async (data) => { for (const f of (winListeners.message || [])) f({ origin: bridge.PAYROLL_ORIGIN, source: frame.contentWindow, data }); await tick(); };
  return { calls, pending, frame, send, unmount };
}
const peekFetch = (responder) => {
  const log = [];
  globalThis.fetch = async (url, opt) => {
    log.push(String(url));
    if (!/\/proxy-peek$/.test(String(url))) throw new Error('GUARD：不該打 ' + url);
    return responder(JSON.parse(opt.body));
  };
  return log;
};
const msg = (id, action, body, extra) => Object.assign({ type: 'dzy-payroll-call', v: 1, id, action, body: body || { store: 'CF', ym: '2026-11' } }, extra || {});
const types = (fr) => fr.posted.map((x) => x.m.type + ':' + x.m.id);

{ // 3. 舊薪酬頁（沒帶 preview）：不偷看、不送預覽、結果照舊
  const fetched = peekFetch(async () => { throw new Error('不該偷看'); });
  const m = mountWith();
  await m.send(msg('o1', 'payroll_month'));
  eq(fetched.length, 0, '3a: 沒有偷看請求');
  eq(m.calls, [{ ns: 'payroll', action: 'payroll_month', payload: { store: 'CF', ym: '2026-11' } }], '3b: 真的讀照舊一次');
  m.pending[0].resolve({ ok: true, data: { master: [1] } });
  await tick();
  eq(m.frame.posted.map((x) => x.m), [{ type: 'dzy-payroll-result', v: 1, id: 'o1', result: { master: [1], ok: true } }], '3c: 只送正式結果，內容同改版前');
  await m.send(msg('o2', 'payroll_master_set', { store: 'CF', master: [] }));
  eq(m.calls.length, 2, '3d: 舊頁的寫入照送（永遠不進預覽擋）');
  m.unmount();
}

{ // 4. preview:1，偷看先回 → 先送預覽，再送正式；之後的寫入在預覽期間被擋
  const peekD = deferred();
  const fetched = peekFetch(async (body) => { await peekD.p; return { status: 200, json: async () => ({ ok: true, hit: true, age_ms: 60000, data_at: new Date(Date.now() - 60000).toISOString(), res: { ok: true, v: 'old', store: body.payload.store } }) }; });
  const m = mountWith();
  await m.send(msg('p1', 'payroll_calc', null, { preview: 1 }));
  eq(fetched.length, 1, '4a: 送了一個偷看');
  eq(m.calls.length, 1, '4b: 真的讀照樣送（對 Google 次數不變）');
  eq(m.calls[0], { ns: 'payroll', action: 'payroll_calc', payload: { store: 'CF', ym: '2026-11' } }, '4c: 真的送的內容跟沒帶 preview 時一樣');
  peekD.resolve(); await tick(5);
  const pv = m.frame.posted[0] && m.frame.posted[0].m;
  ok(pv && pv.type === 'dzy-payroll-preview' && pv.id === 'p1' && pv.result.v === 'old' && pv.result.ok === true, '4d: 預覽送出（上次的資料）');
  ok(pv && Math.abs(Date.now() - 60000 - pv.cached_at) < 2000, '4e: cached_at＝資料時間');
ok(pv && typeof pv.data_at === 'string' && isFinite(Date.parse(pv.data_at)), '4e2: 預覽帶資料時間（畫面橫條要標）');
  await m.send(msg('w1', 'payroll_input_set', { store: 'CF', ym: '2026-11', inputs: {} }));
  eq(m.calls.length, 1, '4f: 預覽期間寫入沒送出');
  eq(m.frame.posted[1].m, { type: 'dzy-payroll-result', v: 1, id: 'w1', result: { ok: false, error: 'preview_pending', message: bridge.PREVIEW_BLOCK_MSG } }, '4g: 寫入直接回失敗＋提示');
  await m.send(msg('x1', 'payroll_attendance_export', { store: 'CF', ym: '2026-11' }));
  eq(m.calls.length, 1, '4h: 預覽期間匯出也擋');
  await m.send(msg('r1', 'payroll_status', { store: 'CF', ym: '2026-11' }));
  eq(m.calls.length, 2, '4i: 預覽期間讀取照送');
  await m.send(msg('w1b', 'payroll_calc', { store: 'CF', ym: '2026-11', inputs: {} }));
  eq(m.calls.length, 2, '4i2: 預覽期間「重新計算」也擋（設計稿 §1.5：確認前不能重新計算）');
  m.pending[0].resolve({ ok: true, data: { v: 'new' } }); await tick();
  eq(m.frame.posted[4].m, { type: 'dzy-payroll-result', v: 1, id: 'p1', result: { v: 'new', ok: true } }, '4j: 正式結果照送');
  await m.send(msg('w2', 'payroll_input_set', { store: 'CF', ym: '2026-11', inputs: {} }));
  eq(m.calls.length, 3, '4k: 正式結果回來後寫入照送');
  m.unmount();
}

{ // 5. 正式結果比偷看先回 → 預覽丟掉；正式失敗也解除擋
  const peekD = deferred();
  peekFetch(async () => { await peekD.p; return { status: 200, json: async () => ({ ok: true, hit: true, age_ms: 10, data_at: DAT, res: { ok: true, v: 'old' } }) }; });
  const m = mountWith();
  await m.send(msg('p2', 'payroll_calc', null, { preview: 1 }));
  m.pending[0].resolve({ ok: true, data: { v: 'new' } }); await tick();
  peekD.resolve(); await tick(5);
  eq(types(m.frame), ['dzy-payroll-result:p2'], '5a: 晚到的預覽不送');
  await m.send(msg('w3', 'payroll_bonus_set', { store: 'CF', ym: '2026-11', bonuses: [] }));
  eq(m.calls.length, 2, '5b: 沒有進入擋');
  m.unmount();
}
{
  peekFetch(async () => ({ status: 200, json: async () => ({ ok: true, hit: true, age_ms: 10, data_at: DAT, res: { ok: true, v: 'old' } }) }));
  const m = mountWith();
  await m.send(msg('p3', 'payroll_calc', null, { preview: 1 })); await tick(5);
  eq(types(m.frame), ['dzy-payroll-preview:p3'], '5c: 預覽先送');
  m.pending[0].resolve({ ok: false, error: '舊系統回應逾時，請稍後再試', status: 504 }); await tick();
  eq(types(m.frame), ['dzy-payroll-preview:p3', 'dzy-payroll-preview:p3', 'dzy-payroll-result:p3'], '5d0: 正式失敗＝先送「先算作廢」（同一個 id），再送失敗的正式結果');
  eq(m.frame.posted[1].m, { type: 'dzy-payroll-preview', v: 1, id: 'p3', result: null, cached_at: null, data_at: null, preview_void: true }, '5d1: 作廢訊息沿用預覽訊息的形狀、多 preview_void:true');
  eq(m.frame.posted[2].m.result.ok, false, '5d: 正式失敗照送失敗（薪酬頁顯示字串 2）');
  // 不變式 C（驗收第 1 輪缺口）：Google 沒有成功回來就不算回來 → 預覽還在畫面上，寫入與匯出照擋
  await m.send(msg('w4', 'payroll_input_set', { store: 'CF', ym: '2026-11', inputs: {} }));
  await m.send(msg('x4', 'payroll_attendance_export', { store: 'CF', ym: '2026-11' }));
  eq(m.calls.length, 1, '5e: 正式失敗後寫入與匯出都沒送出');
  eq(m.frame.posted.slice(3).map((x) => x.m.result.error), ['preview_pending', 'preview_pending'], '5f: 直接回 preview_pending');
  eq(m.frame.posted.slice(3).map((x) => x.m.result.message), [bridge.PREVIEW_BLOCK_MSG, bridge.PREVIEW_BLOCK_MSG], '5f2: 作廢後 10 秒內擋下的提示還是「稍候再按一次」');
  // 出路一：別份請求成功不解除；同一份請求重讀成功＝解除
  await m.send(msg('r5', 'payroll_month', { store: 'MS', ym: '2026-11' }));
  m.pending[1].resolve({ ok: true, data: { v: 'ms' } }); await tick();
  await m.send(msg('w5', 'payroll_input_set', { store: 'CF', ym: '2026-11', inputs: {} }));
  eq(m.calls.length, 2, '5g: 別的讀取成功不解除');
  await m.send(msg('r6', 'payroll_month', { ym: '2026-11', store: 'CF' }));
  m.pending[2].resolve({ ok: true, data: { v: 'new' } }); await tick();
  await m.send(msg('w6', 'payroll_input_set', { store: 'CF', ym: '2026-11', inputs: {} }));
  eq(m.calls.length, 3, '5h: 同一店同月份的月份讀取成功也不解除（鍵含動作；留著的是 payroll_calc 的預覽）');
  // 重試：Google 那趟失敗後沒有官方請求在途，payroll_calc 一律放行（不再被自己上一趟的失敗永遠卡住）；存檔類仍擋到薪酬頁 drop 或同一份讀回成功
  await m.send(msg('w6b', 'payroll_calc'));   // 跟 p3 同一份資料（鍵相同）
  eq(m.calls.length, 4, '5h2: 官方那趟失敗後、沒有官方請求在途：重算放行（可重試）');
  await m.send(msg('w6d', 'payroll_input_set', { store: 'CF', ym: '2026-11', inputs: {} }));
  eq(m.calls.length, 4, '5h2b: 重算還在途、預覽留著：存檔仍擋');
  m.pending[3].resolve({ ok: true, data: { v: 'retry' } }); await tick();
  await m.send(msg('w6e', 'payroll_input_set', { store: 'CF', ym: '2026-11', inputs: {} }));
  eq(m.calls.length, 5, '5h3: 重算成功（同一份資料讀回）＝解除，存檔放行');
  m.unmount();
}
{ // 5h4. 重試也失敗、之後走 drop 這條出路；官方請求在途時重算仍擋（不同時兩個重算）
  peekFetch(async () => ({ status: 200, json: async () => ({ ok: true, hit: true, age_ms: 10, data_at: DAT, res: { ok: true, v: 'old' } }) }));
  const m = mountWith();
  await m.send(msg('q1', 'payroll_calc', null, { preview: 1 })); await tick(5);
  await m.send(msg('q1b', 'payroll_calc', null, { preview: 1 }));
  eq(m.calls.length, 1, '5h4a: 預覽已顯示、官方還在途：第二個重算擋');
  m.pending[0].resolve({ ok: false, error: '逾時', status: 504 }); await tick();
  ok(m.frame.posted.some((x) => x.m.preview_void === true && x.m.id === 'q1'), '5h4b: 逾時（失敗）也送作廢');
  await m.send(msg('q2', 'payroll_calc', null, { preview: 1 })); await tick(5);
  eq(m.calls.length, 2, '5h4c: 重試放行');
  await m.send(msg('q2b', 'payroll_bonus_set', { store: 'CF', ym: '2026-11', bonuses: [] }));
  eq(m.calls.length, 2, '5h4c2: 重試還在途（預覽也顯示了）：存檔擋');
  m.pending[1].resolve({ ok: false, error: '逾時', status: 504 }); await tick();
  await m.send({ type: 'dzy-payroll-preview-drop', v: 1, id: 'q1' });
  await m.send(msg('q3b', 'payroll_bonus_set', { store: 'CF', ym: '2026-11', bonuses: [] }));
  eq(m.calls.length, 2, '5h4c3: 只丟掉第一筆、第二筆（重試也失敗）的預覽還在：仍擋');
  await m.send({ type: 'dzy-payroll-preview-drop', v: 1, id: 'q2' });
  await m.send(msg('q3', 'payroll_bonus_set', { store: 'CF', ym: '2026-11', bonuses: [] }));
  eq(m.calls.length, 3, '5h4d: 薪酬頁 drop＝存檔放行');
  m.unmount();
}
{ // 5h5. 沒有預覽、從沒失敗：作廢訊息一個都不會出現（舊薪酬頁、沒命中、正式先回來）
  peekFetch(async () => ({ status: 200, json: async () => ({ ok: true, hit: false }) }));
  const m = mountWith();
  await m.send(msg('n1', 'payroll_calc', null, { preview: 1 })); await tick(5);
  m.pending[0].resolve({ ok: false, error: 'x', status: 504 }); await tick();
  await m.send(msg('n2', 'payroll_month')); m.pending[1].resolve({ ok: false, error: 'x', status: 504 }); await tick();
  eq(types(m.frame), ['dzy-payroll-result:n1', 'dzy-payroll-result:n2'], '5h5: 沒顯示過預覽＝不送作廢，也不擋');
  m.unmount();
}
{ // 5h6. 作廢後薪酬頁 10 秒內沒回 drop：擋下的提示改叫人重新整理（用假時鐘，不真的等）
  peekFetch(async () => ({ status: 200, json: async () => ({ ok: true, hit: true, age_ms: 10, data_at: DAT, res: { ok: true, v: 'old' } }) }));
  const realNow = Date.now; let clock = realNow.call(Date);
  Date.now = () => clock;
  try {
    eq(bridge.PREVIEW_VOID_WAIT_MS, 10000, '5h6-: 等薪酬頁回 drop 的上限寫死 10 秒（交辦定的）');
    const m = mountWith();
    await m.send(msg('t1', 'payroll_calc', null, { preview: 1 })); await tick(5);
    m.pending[0].resolve({ ok: false, error: '逾時', status: 504 }); await tick();
    clock += bridge.PREVIEW_VOID_WAIT_MS - 1;
    await m.send(msg('t2', 'payroll_input_set', { store: 'CF', ym: '2026-11', inputs: {} }));
    eq(m.frame.posted[m.frame.posted.length - 1].m.result.message, bridge.PREVIEW_BLOCK_MSG, '5h6a: 差 1 毫秒滿 10 秒：還是「稍候再按一次」');
    clock += 1;
    await m.send(msg('t3', 'payroll_input_set', { store: 'CF', ym: '2026-11', inputs: {} }));
    eq(m.frame.posted[m.frame.posted.length - 1].m.result, { ok: false, error: 'preview_pending', message: bridge.PREVIEW_RELOAD_MSG }, '5h6b: 滿 10 秒薪酬頁還沒回 drop：提示改叫人重新整理頁面');
    ok(/重新整理/.test(bridge.PREVIEW_RELOAD_MSG) && !/[A-Za-z_]{4,}/.test(bridge.PREVIEW_RELOAD_MSG), '5h6c: 新字串是白話、沒有英文代碼');
    ok(bridge.PREVIEW_RELOAD_MSG !== bridge.PREVIEW_BLOCK_MSG, '5h6d: 兩個提示不同');
    eq(m.calls.length, 1, '5h6e: 兩次存檔都沒送出');
    await m.send(msg('t4', 'payroll_calc', null)); eq(m.calls.length, 2, '5h6f: 重新整理之前重算也照樣放行');
    await m.send({ type: 'dzy-payroll-preview-drop', v: 1, id: 't1' });
    await m.send(msg('t5', 'payroll_input_set', { store: 'CF', ym: '2026-11', inputs: {} }));
    eq(m.calls.length, 3, '5h6g: drop 一到就放行');
    m.unmount();
  } finally { Date.now = realNow; }
}
{ // 5i. 出路二、三：薪酬頁說丟掉預覽、頁面重新載入
  peekFetch(async () => ({ status: 200, json: async () => ({ ok: true, hit: true, age_ms: 10, data_at: DAT, res: { ok: true, v: 'old' } }) }));
  const m = mountWith();
  await m.send(msg('p7', 'payroll_calc', null, { preview: 1 })); await tick(5);
  m.pending[0].resolve({ ok: false, error: '舊系統暫時無法連線', status: 502 }); await tick();
  await m.send(msg('w7', 'payroll_bonus_set', { store: 'CF', ym: '2026-11', bonuses: [] }));
  eq(m.calls.length, 1, '5i: 失敗後擋');
  await m.send({ type: 'dzy-payroll-preview-drop', v: 1, id: 'p7' });
  await m.send(msg('w8', 'payroll_bonus_set', { store: 'CF', ym: '2026-11', bonuses: [] }));
  eq(m.calls.length, 2, '5j: 薪酬頁丟掉預覽＝解除');
  await m.send(msg('p8', 'payroll_calc', null, { preview: 1 })); await tick(5);
  m.pending[2].resolve({ ok: false, error: 'x', status: 504 }); await tick();
  await m.send(msg('w9', 'payroll_bonus_set', { store: 'CF', ym: '2026-11', bonuses: [] }));
  eq(m.calls.length, 3, '5k: 又失敗又擋');
  await m.send({ type: 'dzy-payroll-ready', v: 1 });
  await m.send(msg('w10', 'payroll_bonus_set', { store: 'CF', ym: '2026-11', bonuses: [] }));
  eq(m.calls.length, 4, '5l: 頁面重新載入＝解除');
  m.unmount();
}

{ // 6. 偷看失敗的各種樣子：一律當沒有、不登出
  for (const [name, responder] of [
    ['404（開關關）', async () => ({ status: 404, json: async () => ({ ok: false, error: 'NOT_FOUND' }) })],
    ['401', async () => ({ status: 401, json: async () => ({ ok: false, code: 'BAD_TOKEN' }) })],
    ['沒命中', async () => ({ status: 200, json: async () => ({ ok: true, hit: false }) })],
    ['壞 JSON', async () => ({ status: 200, json: async () => { throw new Error('bad'); } })],
    ['網路錯誤', async () => { throw new TypeError('Failed to fetch'); }]]) {
    peekFetch(responder);
    const m = mountWith();
    await m.send(msg('f1', 'payroll_calc', null, { preview: 1 })); await tick(5);
    m.pending[0].resolve({ ok: true, data: { v: 'new' } }); await tick();
    eq(types(m.frame), ['dzy-payroll-result:f1'], '6: ' + name + '＝只有正式結果');
    ok(getToken() === 'tok-pay-1', '6: ' + name + '＝沒有被登出');
    m.unmount();
  }
}

{ // 7. 清單外的動作帶 preview:1：不偷看
  const fetched = peekFetch(async () => { throw new Error('不該偷看'); });
  const m = mountWith();
  await m.send(msg('s1', 'payroll_status', null, { preview: 1 }));
  await m.send(msg('s2', 'payroll_month', null, { preview: 1 }));
  eq(fetched.length, 0, '7a: payroll_status／payroll_month 不偷看（month 等 w5 才加）');
  eq(m.calls.length, 2, '7b: 照常送出');
  m.unmount();
}

{ // 8. 偷看卡住（mini 忙、網路不通）：等 PEEK_TIMEOUT_MS 就放棄（signal 被中止）、不送預覽、不登出；正式讀取照常、不被偷看拖住
  ok(bridge.PEEK_TIMEOUT_MS > 0 && bridge.PEEK_TIMEOUT_MS <= 5000, '8a: 偷看逾時在 5 秒內：' + bridge.PEEK_TIMEOUT_MS);
  let sig = null;
  // 看起來像卡住：不回，只等被中止
  globalThis.fetch = async (url, opt) => { sig = opt.signal; return new Promise((_, rej) => { opt.signal.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))); }); };
  const m = mountWith();
  await m.send(msg('h1', 'payroll_calc', null, { preview: 1 }));
  ok(sig && sig.aborted === false, '8b: 偷看送出時還沒被中止');
  m.pending[0].resolve({ ok: true, data: { v: 'new' } }); await tick(5);
  eq(types(m.frame), ['dzy-payroll-result:h1'], '8c: 正式結果不必等偷看，先到先送');
  await tick(Math.min(bridge.PEEK_TIMEOUT_MS, 6000) + 300);   // 8a 已限制上限；這裡再封頂，變異（逾時被拉長）時測試也會紅而不是掛住
  ok(sig.aborted === true, '8d: 過了偷看逾時，請求被中止（不會一直掛著）');
  eq(types(m.frame), ['dzy-payroll-result:h1'], '8e: 逾時後沒有任何預覽被送出');
  ok(getToken() === 'tok-pay-1', '8f: 沒有被登出');
  m.unmount();
}

{ // 9. 外部審查 BLOCKER 1：沒有 preview:1 的呼叫不得跑任何新增程式——參數序列化會丟例外（BigInt、循環參照、Symbol、超大）時行為與主線相同
  const fetched = peekFetch(async () => { throw new Error('不該偷看'); });
  const circ = { store: 'CF', ym: '2026-11' }; circ.self = circ;
  const huge = { store: 'CF', ym: '2026-11', rows: Array.from({ length: 20000 }, (_, i) => ({ i, t: 'x'.repeat(50) })) };
  const cases = [['BigInt（頂層，api 會剝掉的 key）', { store: 'CF', ym: '2026-11', key: 10n }], ['BigInt（巢狀）', { store: 'CF', ym: '2026-11', n: { v: 10n } }],
    ['循環參照', circ], ['Symbol', { store: 'CF', ym: '2026-11', s: Symbol('x') }], ['超大物件', huge]];
  for (const [name, body] of cases) {
    const m = mountWith();
    await m.send({ type: 'dzy-payroll-call', v: 1, id: 'z1', action: 'payroll_month', body });
    eq(m.calls.length, 1, '9: ' + name + '：正式讀取照送（主線行為）');
    eq(fetched.length, 0, '9: ' + name + '：沒有偷看');
    m.pending[0].resolve({ ok: true, data: { v: 'new' } }); await tick();
    eq(m.frame.posted.map((x) => x.m.type + ':' + x.m.id), ['dzy-payroll-result:z1'], '9: ' + name + '：結果照回');
    m.unmount();
  }
  // 帶 preview:1 但參數算不出鍵：當作不預覽、照主線走（不偷看、不登記、不擋）
  for (const [name, body] of cases.slice(1, 3)) {
    const m = mountWith();
    await m.send({ type: 'dzy-payroll-call', v: 1, id: 'z2', action: 'payroll_calc', preview: 1, body });
    eq(m.calls.length, 1, '9: preview＋' + name + '：正式讀取照送');
    eq(fetched.length, 0, '9: preview＋' + name + '：不偷看');
    await m.send(msg('z3', 'payroll_input_set', { store: 'CF', ym: '2026-11', inputs: {} }));
    eq(m.calls.length, 2, '9: preview＋' + name + '：沒有進入擋，寫入照送');
    m.unmount();
  }
}

{ // 9b. 結構：onMessage 裡只有「preview:1」與「預覽留著（stale）」兩個分支會算鍵／登記；其餘（普通呼叫）看不到任何新增呼叫
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../modules/payroll/index.js', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('async function onMessage'), src.indexOf('export default'));
  const start = body.indexOf('if (wantsPreview(call)) {'), end = body.indexOf("try { r = await ctx.api.call");
  ok(start > 0 && end > start, '9b: 找得到預覽分支與正式呼叫');
  const outside = body.slice(0, start) + body.slice(end, body.indexOf('frame.contentWindow.postMessage({ type: \'dzy-payroll-result\', v: 1, id: call.id, result: toPageResult(r) }'));
  ok(!/callKey\(|pv\.start\(|peekOnce\(/.test(outside.replace(/pv\.finish\([^)]*\)|pv\.release\([^)]*\)/g, '')), '9b: 預覽分支之外沒有算鍵、登記、偷看');
  ok(/if \(registered\) voided = pv\.finish/.test(outside) && /else if \(ok && pv\.staleCount\(\) > 0\) pv\.release/.test(outside), '9b: 收尾只在登記過、或「預覽留著且這次成功」時才碰狀態機');
  ok(/try \{\s*const ok = isOkResult\(r\);/.test(outside), '9b: 收尾的狀態機操作包在 try 裡（出錯＝維持原狀，不影響結果）');
  ok(/try \{\s*key = callKey\(call\);/.test(body.slice(start, end)), '9b: 預覽分支的鍵計算包在 try 裡（算不出＝不預覽）');
}

{ // 10. 外部審查 NOTE 4：相同訊息 ID 重用不得清掉前一筆預覽的保護
  // 10-1：A 店重算（preview:1）預覽顯示中、正式在途；同一個 ID 再來一筆讀取（B 店）先成功 → 不得解除 A 店的擋
  peekFetch(async () => ({ status: 200, json: async () => ({ ok: true, hit: true, age_ms: 10, data_at: DAT, res: { ok: true, v: 'old' } }) }));
  for (const second of [{}, { preview: 1 }]) {
    const m = mountWith();
    await m.send(msg('r', 'payroll_calc', { store: 'CF', ym: '2026-11' }, { preview: 1 })); await tick(5);   // A 店預覽顯示中、正式在途
    eq(types(m.frame), ['dzy-payroll-preview:r'], '10a: A 店預覽先出現');
    await m.send(msg('r', 'payroll_month', { store: 'MS', ym: '2026-11' }, second));   // 同一個 ID、B 店的讀取（month 不在預覽清單，帶 preview 也一樣不預覽）
    m.pending[1].resolve({ ok: true, data: { v: 'ms' } }); await tick();              // B 店先成功
    for (const [id, action] of [['f1', 'payroll_finalize'], ['x1', 'payroll_attendance_export'], ['s1', 'payroll_input_set']]) await m.send(msg(id, action, { store: 'CF', ym: '2026-11' }));
    eq(m.calls.length, 2, '10b: B 店成功後，鎖定／匯出／存檔仍被擋（沒有送出）' + (second.preview ? '（第二個也帶 preview）' : ''));
    m.pending[0].resolve({ ok: true, data: { v: 'cf' } }); await tick();              // A 店正式結果成功＝解除
    await m.send(msg('s2', 'payroll_input_set', { store: 'CF', ym: '2026-11' }));
    eq(m.calls.length, 3, '10c: A 店自己的正式結果成功後才解除');
    m.unmount();
  }
  // 10-2：同一個 ID 的第一筆重算還在等偷看（預覽未送），第二筆（另一家店、也帶 preview）進來：第二筆不登記、不偷看；之後第一筆的預覽照樣受保護
  {
    const peekD = deferred();
    const fetched = peekFetch(async () => { await peekD.p; return { status: 200, json: async () => ({ ok: true, hit: true, age_ms: 10, data_at: DAT, res: { ok: true, v: 'old' } }) }; });
    const m = mountWith();
    await m.send(msg('r', 'payroll_calc', { store: 'CF', ym: '2026-11' }, { preview: 1 }));
    await m.send(msg('r', 'payroll_calc', { store: 'MS', ym: '2026-11' }, { preview: 1 }));
    eq(fetched.length, 1, '10d: 同 ID 的第二筆不再偷看');
    eq(m.calls.length, 2, '10e: 兩筆正式送出都照送');
    m.pending[1].resolve({ ok: true, data: { v: 'ms' } }); await tick();   // 第二筆先成功：不能清掉第一筆的登記
    peekD.resolve(); await tick(5);
    ok(types(m.frame).indexOf('dzy-payroll-preview:r') !== -1, '10f: 第一筆的預覽照樣送出（登記沒被第二筆清掉）');
    await m.send(msg('f9', 'payroll_finalize', { store: 'CF', ym: '2026-11' }));
    eq(m.calls.length, 2, '10g: 預覽期間鎖定被擋');
    m.unmount();
  }
}

{ // 11. 外部審查第 2 輪 NOTE 1：預覽在途時另一個 ID 的普通讀取；預覽那筆逾時、讀取成功 → 這次留著的是 payroll_calc 的預覽，別的請求（含同店同月份的月份讀取）成功都不可解除
  for (const [name, otherBody] of [['同一店同月份', { store: 'CF', ym: '2026-11' }], ['別家店', { store: 'MS', ym: '2026-11' }]]) {
    peekFetch(async () => ({ status: 200, json: async () => ({ ok: true, hit: true, age_ms: 10, data_at: DAT, res: { ok: true, v: 'old' } }) }));
    const m = mountWith();
    await m.send(msg('p', 'payroll_calc', { store: 'CF', ym: '2026-11' }, { preview: 1 })); await tick(5);   // p：預覽已顯示、正式在途
    await m.send(msg('r', 'payroll_month', otherBody));                                                      // r：普通讀取
    m.pending[0].resolve({ ok: false, error: 'x', status: 504 }); await tick();                              // p 逾時＝預覽留著
    m.pending[1].resolve({ ok: true, data: { v: 'new' } }); await tick();                                    // r 成功
    await m.send(msg('f', 'payroll_finalize', { store: 'CF', ym: '2026-11' }));
    await m.send(msg('x', 'payroll_attendance_export', { store: 'CF', ym: '2026-11' }));
    eq(m.calls.length, 2, '11: ' + name + '：月份讀取成功後鎖定與匯出仍被擋（預覽是 payroll_calc 的，只有丟掉預覽、重新載入才解除）');
    await m.send({ type: 'dzy-payroll-preview-drop', v: 1, id: 'p' });
    await m.send(msg('f2', 'payroll_finalize', { store: 'CF', ym: '2026-11' }));
    eq(m.calls.length, 3, '11b: 丟掉預覽後放行');
    m.unmount();
  }
}

{ // 12. 外部審查第 2 輪 NOTE 2：重用「已完成」的訊息 ID，晚到的偷看不得被當成新那筆請求的預覽
  const cfPeek = deferred();
  peekFetch(async (body) => {
    if (body.payload.store === 'CF') { await cfPeek.p; return { status: 200, json: async () => ({ ok: true, hit: true, age_ms: 10, data_at: DAT, res: { ok: true, v: 'CF舊資料', store: 'CF' } }) }; }
    return { status: 200, json: async () => ({ ok: true, hit: false }) };
  });
  const m = mountWith();
  await m.send(msg('r', 'payroll_calc', { store: 'CF', ym: '2026-11' }, { preview: 1 }));   // 第一筆：CF，peek 延後
  m.pending[0].resolve({ ok: true, data: { v: 'cf' } }); await tick();                         // 正式結果先成功（這筆已完成）
  await m.send(msg('r', 'payroll_calc', { store: 'MS', ym: '2026-11' }, { preview: 1 }));   // 同一個 ID 再來一筆：MS，正式在途
  cfPeek.resolve(); await tick(10);                                                            // 放行 CF 的 peek
  eq(types(m.frame), ['dzy-payroll-result:r'], '12a: CF 的舊預覽沒有被當成 MS 請求的預覽送出（只有第一筆的正式結果）');
  m.pending[1].resolve({ ok: false, error: 'x', status: 504 }); await tick();                  // MS 正式讀取失敗
  await m.send(msg('f2', 'payroll_finalize', { store: 'MS', ym: '2026-11' }));
  eq(m.calls.length, 3, '12b: tracker 沒有把 CF 的預覽記成 MS 留下的預覽 → 失敗後沒有被擋');
  m.unmount();
}

{ // 13. 偷看失敗的各種樣子都當沒有；沒登入不偷看；偷看回來時畫面已換掉不送
  const hitJson = { ok: true, hit: true, age_ms: 10, data_at: DAT, res: { ok: true, v: 'old' } };
  for (const st of [500, 404, 201, 204, 302]) {
    peekFetch(async () => ({ status: st, json: async () => hitJson }));
    const m = mountWith();
    await m.send(msg('s1', 'payroll_calc', null, { preview: 1 })); await tick(5);
    m.pending[0].resolve({ ok: true, data: { v: 'new' } }); await tick();
    eq(types(m.frame), ['dzy-payroll-result:s1'], '13a: HTTP ' + st + ' 就算本文長得像命中也不顯示（只認 200）');
    m.unmount();
  }
  {
    __setTransport(async () => ({ ok: true, data: {} }));
    await logout();   // 登出本身打的是假傳輸層，不經 fetch
    __setTransport(null);
    ok(getToken() !== 'tok-pay-1', '13b0: 已登出');
    const fetched = peekFetch(async () => ({ status: 200, json: async () => hitJson }));
    const m = mountWith();
    await m.send(msg('n1', 'payroll_calc', null, { preview: 1 })); await tick(5);
    eq(fetched.length, 0, '13b: 沒登入（沒有 token）不偷看');
    m.pending[0].resolve({ ok: true, data: { v: 'new' } }); await tick();
    eq(types(m.frame), ['dzy-payroll-result:n1'], '13b2: 正式結果照回');
    m.unmount();
    __setTransport(async (req) => (req.action === 'login' ? { ok: true, data: { token: 'tok-pay-1', user: { id: 'u9', name: '會計', role: 'accountant', node: '' }, perms: ['payroll.write'] } } : { ok: false, error: 'x' }));
    await login('u', 'pw'); __setTransport(null);
    ok(getToken() === 'tok-pay-1', '13b3: 重新登入');
  }
  {
    const peekD = deferred();
    peekFetch(async () => { await peekD.p; return { status: 200, json: async () => hitJson }; });
    const m1 = mountWith();
    await m1.send(msg('q1', 'payroll_calc', null, { preview: 1 }));
    m1.unmount();
    const m2 = mountWith();   // 使用者換到別的畫面又回來：新的 iframe、新的狀態
    peekD.resolve(); await tick(10);
    eq(types(m1.frame), [], '13c: 舊 iframe 不收晚到的預覽');
    eq(types(m2.frame), [], '13c2: 新 iframe 也不收（不是它的請求）');
    m2.unmount();
  }
  eq(bridge.buildPeekBody(12345, { action: 'payroll_calc', payload: {} }).token, '', '13d: token 不是字串＝空字串（不把數字、物件送出去）');
}

__setTransport(async () => ({ ok: true, data: {} }));
await logout();
console.log(`\n通過 ${passed}、失敗 ${failed}`);
if (failed) process.exit(1);
