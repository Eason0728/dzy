// node test/apv-sign-batch.test.mjs —— 待我簽「一鍵核定」的純邏輯（modules/approvals/views/sign.js）：列入範圍、只送勾選的、逐張結果分類。全部假資料。
'use strict';

import { approvable, needSign, pickItems, runApproveBatch, totalText, confirmHtml, summaryHtml, mountSign } from '../modules/approvals/views/sign.js';

let passed = 0;
let failed = 0;
function ok(cond, label, extra) {
  if (cond) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); }
}
const J = (x) => JSON.stringify(x);
const eq = (a, b) => J(a) === J(b);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const form = (id, can, more = {}) => Object.assign({ id, type: 'advance', rev: 1, step: 0, amount: 100, sender: { name: '測試甲', unit_name: '測試店' }, can }, more);
const F = [
  form('A1', { decide: true }, { rev: 2, step: 1, amount: 8600 }),
  form('A2', { decide: true }, { type: 'unitpay', amount: 2500 }),
  form('S1', { sign: true }, { type: 'personnel', amount: null, subject: { name: '測試乙' } }),
  form('X1', { decide: false, void: true }),
  form('A3', { decide: true }, { type: 'personnel', amount: null }),
  form('A4', { decide: true }, { step: 0, amount: 1 })
];
const ALL = new Set(F.map((f) => f.id));

/** 假 send：answers[id] 給回應（函式＝丟例外），沒給就成功；記下每次送出的 payload */
function fake(answers = {}) {
  const sent = [];
  return { sent, send: async (p) => {
    sent.push(p);
    const a = answers[p.id];
    if (typeof a === 'function') return a();
    return a || { ok: true, data: { status: 'handling', step: null } };
  } };
}

ok(eq(approvable(F).map((f) => f.id), ['A1', 'A2', 'A3', 'A4']), '列入範圍＝有「核准」按鈕的單；簽名單、不能核的單不列入', approvable(F).map((f) => f.id));
ok(eq(needSign(F).map((f) => f.id), ['S1']), '要親簽的單另外算張數');
ok(eq(pickItems(F, ALL).map((x) => x.id), ['A1', 'A2', 'A3', 'A4']), '就算簽名單的編號混進勾選清單也不送');
ok(eq(pickItems([F[0], F[0]], ALL), [{ id: 'A1', rev: 2, step: 1 }]), '同一張重複出現只送一次');

// 全選全部成功
let f = fake();
const prog = [];
let res = await runApproveBatch(pickItems(F, ALL), { send: f.send, onProgress: (i, n) => prog.push(`${i}/${n}`) });
ok(eq(f.sent, [
  { id: 'A1', rev: 2, step: 1, decision: 'approve' }, { id: 'A2', rev: 1, step: 0, decision: 'approve' },
  { id: 'A3', rev: 1, step: 0, decision: 'approve' }, { id: 'A4', rev: 1, step: 0, decision: 'approve' }
]), '逐張送 {id,rev,step,decision:approve}，次數＝張數', f.sent);
ok(eq(res, { ok: ['A1', 'A2', 'A3', 'A4'], failed: [], unknown: null, unsent: [], dryrun: false }), '全部成功', res);
ok(eq(prog, ['1/4', '2/4', '3/4', '4/4']), '進度 第幾張／共幾張', prog);

// 快照：挑完之後清單資料變了也照舊的 rev／step 送
const live = [form('A1', { decide: true })];
const snap = pickItems(live, ALL);
live[0].rev = 9; live[0].step = 3;
ok(eq(snap, [{ id: 'A1', rev: 1, step: 0 }]), '送的是按確認當下的快照');

// 取消勾選
f = fake();
await runApproveBatch(pickItems(F, new Set(['A2', 'A4'])), { send: f.send });
ok(eq(f.sent.map((p) => p.id), ['A2', 'A4']), '只送勾選的', f.sent);
f = fake();
await runApproveBatch(pickItems(F, new Set()), { send: f.send });
ok(f.sent.length === 0, '一張都沒勾就什麼都不送');

// 後端明確回錯：其餘照送
f = fake({ A2: { ok: false, error: 'conflict', data: { message: '這張單剛被別人處理過' } }, A3: { ok: false, error: 'forbidden', data: { message: '你不是這一關的簽核人' } }, A4: { ok: false, error: 'not_found' } });
res = await runApproveBatch(pickItems(F, ALL), { send: f.send });
ok(f.sent.length === 4 && eq(res.ok, ['A1']) && res.unknown === null && res.unsent.length === 0, '回錯的那張不影響其他張', res);
ok(eq(res.failed, [{ id: 'A2', msg: '這張單剛被別人處理過，請重新整理' }, { id: 'A3', msg: '你不是這一關的簽核人' }, { id: 'A4', msg: '找不到這張單' }]), '沒核成的逐張記原因', res.failed);
const sum = summaryHtml(res, esc);
ok(sum.includes('核定成功 1 張') && sum.includes('沒核成 3 張') && sum.includes('A2：這張單剛被別人處理過') && !sum.includes('apv-oc-unknown'), '摘要列出沒核成的單號與原因', sum);

// 不知道有沒有寫進去：立刻停
for (const [label, answer] of [
  ['逾時', { ok: false, error: '請求逾時，請稍後再試' }],
  ['斷線', { ok: false, error: 'Failed to fetch' }],
  ['後端例外', { ok: false, error: '系統忙碌中，請稍後再試' }],
  ['櫃台 502', { ok: false, error: '舊系統暫時無法連線', status: 502 }],
  ['回應看不懂', { ok: false, error: '伺服器回應格式錯誤' }],
  ['send 丟例外', () => { throw new Error('boom'); }]
]) {
  f = fake({ A2: answer });
  res = await runApproveBatch(pickItems(F, ALL), { send: f.send });
  ok(eq(f.sent.map((p) => p.id), ['A1', 'A2']) && eq(res.unknown, { no: 2, id: 'A2' }) && eq(res.unsent, ['A3', 'A4']) && eq(res.ok, ['A1']), `${label}：停在那一張、後面不送、也不重送`, { sent: f.sent, res });
}
ok(summaryHtml(res, esc).includes('第 2 張（A2）結果不明、後面 2 張未送出，請重新整理後確認'), '結果不明的摘要文字', summaryHtml(res, esc));

// 只有一張或最後一張結果不明：後面沒有未送出的，不寫「後面 0 張」
f = fake({ A1: { ok: false, error: 'Failed to fetch' } });
res = await runApproveBatch(pickItems(F, new Set(['A1'])), { send: f.send });
ok(summaryHtml(res, esc).includes('第 1 張（A1）結果不明，請重新整理後確認') && !summaryHtml(res, esc).includes('未送出'), '只有 1 張結果不明：不寫「後面 0 張未送出」', summaryHtml(res, esc));

// 登入過期：後面送了也一定失敗，停
f = fake({ A2: { ok: false, error: 'unauthorized' } });
res = await runApproveBatch(pickItems(F, ALL), { send: f.send });
ok(f.sent.length === 2 && res.failed.length === 1 && eq(res.unsent, ['A3', 'A4']) && res.unknown === null, '登入過期就停', res);
ok(summaryHtml(res, esc).includes('未送出 2 張'), '摘要寫未送出張數');

// 試跑模式（api.js 回 ok＋dryrun）：不算成功、不往下送
f = fake({ A1: { ok: true, dryrun: true, data: { dryRun: true } } });
res = await runApproveBatch(pickItems(F, ALL), { send: f.send });
ok(f.sent.length === 1 && res.dryrun && res.ok.length === 0 && res.unsent.length === 4, '試跑模式不算核定成功', res);

// 離開待我簽畫面：送完手上這張就不往下送
f = fake();
let alive = true;
res = await runApproveBatch(pickItems(F, ALL), { send: async (p) => { const r = await f.send(p); alive = false; return r; }, isAlive: () => alive });
ok(f.sent.length === 1 && eq(res.ok, ['A1']) && res.unsent.length === 3, '離開畫面就停', res);

// 確認清單
ok(totalText(approvable(F)) === '已選 4 張・金額合計 NT$ 11,101', '張數與金額合計（沒有金額的不計）', totalText(approvable(F)));
ok(totalText([F[4]]) === '已選 1 張' && totalText([]) === '已選 0 張', '都沒金額就不顯示合計');
const html = confirmHtml(approvable(F).concat(form('<x>', { decide: true })), 1, esc);
ok((html.match(/type="checkbox"[^>]* checked/g) || []).length === 5, '預設全勾');
ok(html.includes('另有 1 張需要親自簽名，請個別處理') && !confirmHtml([F[0]], 0, esc).includes('親自簽名'), '有簽名單才寫那一行');
ok(!html.includes('<x>') && html.includes('&lt;x&gt;'), '欄位有跳脫');

// 搜尋／篩選中：掛上真的待我簽畫面（假 DOM），打搜尋字 → 按一鍵核定 → 只列、只送看得到的單
const tick = () => new Promise((r) => setTimeout(r, 0));
function node() {
  const kids = new Map();
  const n = { on: {}, hidden: true, disabled: false, textContent: '', innerHTML: '', value: '',
    addEventListener: (t, fn) => { n.on[t] = fn; }, removeEventListener() {}, setAttribute() {}, getAttribute: () => '', removeAttribute() {},
    querySelectorAll: () => [], querySelector: (sel) => { if (!kids.has(sel)) kids.set(sel, node()); return kids.get(sel); } };
  return n;
}
function dialogBody() {   // domOf() 做出來的那層：勾選中的框＝HTML 裡的 checkbox
  const b = node();
  b.closest = () => node();
  b.querySelectorAll = (sel) => (sel === 'input:checked' ? [...b.innerHTML.matchAll(/type="checkbox" value="([^"]*)" checked/g)].map((m) => ({ value: m[1] })) : []);
  return b;
}
globalThis.window = { addEventListener() {}, removeEventListener() {} };
globalThis.document = { createElement: () => { const d = dialogBody(); d.firstChild = node(); return d; }, addEventListener() {}, removeEventListener() {} };

async function screen(search, hooks = {}) {
  const forms = [
    form('APV-1', { decide: true }, { sender: { name: '測試阿明', unit_name: '測試店' } }),
    form('APV-2', { decide: true }, { sender: { name: '測試小華', unit_name: '測試店' } }),
    form('APV-3', { sign: true }, { type: 'personnel', amount: null, sender: { name: '測試小華', unit_name: '測試店' } }),
    form('APV-4', { sign: true }, { type: 'personnel', amount: null, sender: { name: '測試阿明', unit_name: '測試店' } })
  ];
  const sent = [];
  const dialogs = [];
  const toasts = [];
  let closed = 0;
  const ctx = {
    fmt: { esc, date: () => '2026-12-30', datetime: () => '2026-12-30 10:00' },
    nav() {},
    api: { call: async (_m, action, payload) => {
      if (action === 'apvTodo') return { ok: true, data: { sign: forms, handle: [], exception: [] } };
      if (action === 'apvDecide') sent.push(payload.id);
      return { ok: true, data: {} };
    } },
    ui: { toast: (m) => toasts.push(m), dialog: (o) => {
      dialogs.push(o);
      const answer = o.title === '一鍵核定' && hooks.held ? new Promise((res2) => { hooks.press = res2; }) : Promise.resolve(o.title === '一鍵核定' ? 'ok' : null);
      answer.close = () => { closed++; };
      return o.actions.length ? answer : Object.assign(new Promise(() => {}), { close() {} });
    } }
  };
  const el = node();
  const unmount = mountSign(el, ctx);
  const btn = el.querySelector('[data-role="apv-toolbar"]').querySelector('[data-role="apv-oneclick"]');
  await tick();
  if (search) el.querySelector('#apl-q').on.input({ target: { value: search } });
  return { el, btn, sent, dialogs, toasts, closed: () => closed, unmount };
}

let s = await screen('');
ok(s.btn.hidden === false, '沒有篩選：按鈕顯示');
await s.btn.on.click();
ok(eq(s.sent, ['APV-1', 'APV-2']) && !s.dialogs[0].body.innerHTML.includes('apv-oc-scope') && s.dialogs[0].body.innerHTML.includes('另有 2 張'), '沒有篩選：全部可核的單、不寫篩選說明', s.sent);
s.unmount();

s = await screen('小華');
await s.btn.on.click();
const shownHtml = s.dialogs[0].body.innerHTML;
ok(shownHtml.includes('data-id="APV-2"') && !shownHtml.includes('APV-1'), '有搜尋字：確認清單只列符合的單', shownHtml);
ok(shownHtml.includes('只列目前篩選出的 1 張') && shownHtml.includes('另有 1 張需要親自簽名'), '有搜尋字：寫明範圍，親簽張數也只算篩出來的');
ok(eq(s.sent, ['APV-2']), '有搜尋字：只送符合的單', s.sent);
s.unmount();

// 確認框開著時離開待我簽
const hooks = { held: true };
s = await screen('', hooks);
const clicking = s.btn.on.click();
s.unmount();
ok(s.closed() === 1, '離開待我簽（unmount）→ 關掉確認框');
hooks.press('ok');   // 萬一還是按到確認
await clicking;
ok(s.sent.length === 0 && s.toasts.length === 1 && s.toasts[0].includes('沒有核定任何單'), '離開後按到確認：不送，而且有提示', s.toasts);

s = await screen('APV-3');
ok(s.btn.hidden === true, '篩出來的單沒有可核定的 → 按鈕不顯示');
s.el.querySelector('#apl-q').on.input({ target: { value: '' } });
ok(s.btn.hidden === false, '清掉搜尋 → 按鈕回來');
s.unmount();

// 核准與親簽同時為真（後端目前互斥，保險）：不送、算進親簽排除張數
const both = [form('B1', { decide: true, sign: true }), form('B2', { decide: true })];
ok(eq(approvable(both).map((x) => x.id), ['B2']) && eq(needSign(both).map((x) => x.id), ['B1']), '有親簽動作的單不列入一鍵核定、算親簽張數', { a: approvable(both).map((x) => x.id), n: needSign(both).map((x) => x.id) });
ok(eq(pickItems(both, new Set(['B1', 'B2'])).map((x) => x.id), ['B2']), '有親簽動作的單就算被勾到也不送');

// 同一單號重複出現：確認框的張數、金額、親簽張數與實際送出一致
{
  const dup = [form('D1', { decide: true }), form('D1', { decide: true }), form('D2', { sign: true }), form('D2', { sign: true })];
  const sent = [], dialogs = [];
  const el = node();
  const unmount = mountSign(el, { fmt: { esc, date: () => '2026-12-30', datetime: () => '2026-12-30 10:00' }, nav() {},
    api: { call: async (_m, action, p) => { if (action === 'apvTodo') return { ok: true, data: { sign: dup, handle: [], exception: [] } }; if (action === 'apvDecide') sent.push(p.id); return { ok: true, data: {} }; } },
    ui: { toast() {}, dialog: (o) => { dialogs.push(o); const a = Promise.resolve(o.title === '一鍵核定' ? 'ok' : null); a.close = () => {}; return o.actions.length ? a : Object.assign(new Promise(() => {}), { close() {} }); } } });
  await tick();
  await el.querySelector('[data-role="apv-toolbar"]').querySelector('[data-role="apv-oneclick"]').on.click();
  const html = dialogs[0].body.innerHTML;
  const total = (/data-role="apv-oc-total">([^<]*)/.exec(html) || [])[1];
  ok((html.match(/type="checkbox"/g) || []).length === 1 && total === '已選 1 張・金額合計 NT$ 100', '重複單號：確認清單只列一次、金額只算一次', total);
  ok(dialogs[0].actions[1].label === '確認核定 1 張' && html.includes('另有 1 張需要親自簽名') && eq(sent, ['D1']), '重複單號：按鈕張數、親簽張數、實際送出一致', { label: dialogs[0].actions[1].label, sent });
  unmount();
}

// 事由補讀中按一鍵核定：只列、只送按下當時畫面上的單；選好的種類不會因為暫時沒讀到而被清掉
{
  const sent = [], dialogs = [], asked = [], waiting = [];
  let press = null;
  const forms = [form('P1', { decide: true }), form('P2', { decide: true }), form('P3', { decide: true }, { type: 'unitpay' })];
  const el = node();
  const unmount = mountSign(el, { fmt: { esc, date: () => '2026-12-30', datetime: () => '2026-12-30 10:00' }, nav() {},
    api: { call: (_m, action, p) => {
      if (action === 'apvTodo') return Promise.resolve({ ok: true, data: { sign: forms, handle: [], exception: [] } });
      if (action === 'apvGet') { asked.push(p.id); return new Promise((res) => waiting.push(() => res({ ok: true, data: { form: { body: { desc: '測試紙杯' } }, events: [] } }))); }
      sent.push(p.id);
      return Promise.resolve({ ok: true, data: {} });
    } },
    ui: { toast() {}, dialog: (o) => { dialogs.push(o); const a = o.title === '一鍵核定' ? new Promise((res) => { press = res; }) : Promise.resolve(null); a.close = () => {}; return o.actions.length ? a : Object.assign(new Promise(() => {}), { close() {} }); } } });
  await tick();
  const btn = el.querySelector('[data-role="apv-toolbar"]').querySelector('[data-role="apv-oneclick"]');
  el.querySelector('#apl-type').on.change({ target: { value: 'advance' } });
  el.querySelector('#apl-q').on.input({ target: { value: '紙杯' } });
  ok(eq(asked, ['P1', 'P2']) && btn.hidden === true, '待我簽打搜尋字：只補讀篩選範圍內的單；還沒讀到＝沒有按鈕', { asked, hidden: btn.hidden });
  waiting.shift()(); await tick();
  ok(btn.hidden === false, '讀到第一張 → 按鈕出現');
  const clicking = btn.on.click();
  waiting.shift()(); await tick();   // 確認框開著時第二張讀到
  press('ok'); await clicking;
  const html = dialogs[0].body.innerHTML;
  ok(eq(sent, ['P1']) && html.includes('data-id="P1"') && !html.includes('data-id="P2"'), '補讀中按下：只送按下當時畫面上的單', sent);
  ok(el.querySelector('#apl-type').value === 'advance' && !asked.includes('P3'), '種類篩選還在，別的種類沒被放進來', { type: el.querySelector('#apl-type').value, asked });
  unmount();
}

// 確認框列出每張單的事由（清單不帶事由 → 開框時用清單那套 loadReasons 補讀）
{
  const h = confirmHtml([F[0]], 0, esc, false, () => '<script>alert(1)</script>');
  ok(h.includes('data-role="apv-oc-why"') && !h.includes('<script>') && h.includes('&lt;script&gt;'), '確認清單有事由、有跳脫', h);
}
{
  const sent = [], dialogs = [], waiting = new Map();
  let press = null, whys = null;
  const forms = ['W1', 'W2', 'W3'].map((id) => form(id, { decide: true }));
  const make = globalThis.document.createElement;
  globalThis.document.createElement = () => {
    const d = make();
    const plain = d.querySelectorAll;
    d.querySelectorAll = (sel) => {
      if (sel !== '[data-role="apv-oc-why"]') return plain(sel);
      if (!whys) whys = [...d.innerHTML.matchAll(/data-role="apv-oc-why" data-id="([^"]*)">([^<]*)</g)].map((m) => ({ id: m[1], textContent: m[2], getAttribute: () => m[1] }));
      return whys;
    };
    return d;
  };
  const el = node();
  const unmount = mountSign(el, { fmt: { esc, date: () => '2026-12-30', datetime: () => '2026-12-30 10:00' }, nav() {},
    api: { call: (_m, action, p) => {
      if (action === 'apvTodo') return Promise.resolve({ ok: true, data: { sign: forms, handle: [], exception: [] } });
      if (action === 'apvGet') return new Promise((res) => waiting.set(p.id, res));
      sent.push(p.id);
      return Promise.resolve({ ok: true, data: {} });
    } },
    ui: { toast() {}, dialog: (o) => { dialogs.push(o); const a = o.title === '一鍵核定' ? new Promise((res) => { press = res; }) : Promise.resolve(null); a.close = () => {}; return o.actions.length ? a : Object.assign(new Promise(() => {}), { close() {} }); } } });
  await tick();
  const clicking = el.querySelector('[data-role="apv-toolbar"]').querySelector('[data-role="apv-oneclick"]').on.click();
  const texts = () => (whys || []).map((x) => x.textContent);
  ok(dialogs.length === 1 && (dialogs[0].body.innerHTML.match(/讀取中…/g) || []).length === 3, '補讀中：確認框先出來、每張顯示「讀取中…」');
  ok(eq([...waiting.keys()], ['W1', 'W2', 'W3']), '開確認框時補讀清單裡還沒讀到的單', [...waiting.keys()]);
  waiting.get('W2')({ ok: false, error: 'Failed to fetch' }); await tick();
  ok(eq(texts(), ['讀取中…', '—', '讀取中…']), '讀不到的那張顯示「—」，其他還在讀', texts());
  waiting.get('W1')({ ok: true, data: { form: { body: { desc: '<script>x</script>測試紙杯' } }, events: [] } }); await tick();
  ok(texts()[0] === '<script>x</script>測試紙杯', '讀到就填上（用 textContent 填，不當 HTML）', texts());
  waiting.get('W3')({ ok: true, data: { form: { body: {} }, events: [] } }); await tick();
  ok(texts()[2] === '—', '單子沒寫事由：顯示「—」（不重複印單號）', texts());
  press('ok'); await clicking;
  ok(eq(sent, ['W1', 'W2', 'W3']), '事由晚到、讀不到，都不改變送出的單', sent);
  globalThis.document.createElement = make;
  unmount();
}

// 做完會改變待簽數字的動作 → 叫一次 ctx.refreshBadges（舊殼沒有這個方法也照常）
{
  async function once(decide, refresh, act) {
    const sent = [], titles = [];
    let calls = 0;
    const forms = ['R1', 'R2'].map((id) => form(id, { decide: true }));
    const ctx = { fmt: { esc, date: () => '2026-12-30', datetime: () => '2026-12-30 10:00' }, nav() {},
      api: { call: async (_m, action, p) => {
        if (action === 'apvTodo') return { ok: true, data: { sign: forms, handle: [], exception: [] } };
        if (action === 'apvDecide') { sent.push(p.id); return decide(p.id); }
        return { ok: false, error: 'x' };
      } },
      ui: { toast() {}, loading() {}, confirm: async () => true, dialog: (o) => { titles.push(o.title); const a = Promise.resolve(o.title === '一鍵核定' ? 'ok' : null); a.close = () => {}; return o.actions.length ? a : Object.assign(new Promise(() => {}), { close() {} }); } } };
    if (refresh !== 'none') ctx.refreshBadges = () => { calls++; if (refresh === 'throw') throw new Error('boom'); };
    if (act === 'reject') ctx.ui.dialog = () => Promise.resolve('ok');   // 退回原因框按「退回」
    const el = node();
    const unmount = mountSign(el, ctx);
    await tick();
    let error = null;
    try {
      if (act) {
        await el.querySelector('.apl-root').on.click({ target: { closest: (sel) => (sel === '[data-act]' ? { disabled: false, getAttribute: () => act, closest: () => ({ getAttribute: () => 'R1' }) } : null) } });
      } else await el.querySelector('[data-role="apv-toolbar"]').querySelector('[data-role="apv-oneclick"]').on.click();
    } catch (e) { error = String(e); }
    unmount();
    return { calls, sent, titles, error };
  }
  const good = () => ({ ok: true, data: {} });
  let r = await once(good);
  ok(r.calls === 1 && r.sent.length === 2, '一鍵核定全部成功：重算待簽數字一次', r);
  r = await once((id) => (id === 'R1' ? { ok: false, error: 'conflict' } : good()));
  ok(r.calls === 1 && r.sent.length === 2, '一鍵核定部分失敗：一次', r);
  r = await once(() => ({ ok: false, error: 'Failed to fetch' }));
  ok(r.calls === 1 && r.sent.length === 1, '一鍵核定中途停下：一次', r);
  r = await once(good, 'none');
  ok(!r.error && r.titles.includes('一鍵核定結果'), '舊殼沒有 refreshBadges：不出錯、摘要照出', r);
  r = await once(good, 'throw');
  ok(!r.error && r.titles.includes('一鍵核定結果'), 'refreshBadges 丟例外也不影響摘要', r);
  r = await once(good, 'ok', 'approve');
  ok(r.calls === 1 && eq(r.sent, ['R1']), '單張核准成功：一次', r);
  r = await once(() => ({ ok: false, error: 'forbidden' }), 'ok', 'approve');
  ok(r.calls === 0 && r.sent.length === 1, '單張核准沒成功（清單不重讀）：不叫', r);
  r = await once(good, 'none', 'approve');
  ok(!r.error && eq(r.sent, ['R1']), '舊殼單張核准：不出錯', r);
  r = await once(() => ({ ok: true, dryrun: true, data: { dryRun: true } }));
  ok(r.calls === 0 && r.sent.length === 1, '一鍵核定試跑模式（沒有真的送出）：不叫', r);
  const make = globalThis.document.createElement;
  globalThis.document.createElement = () => { const d = make(); d.querySelector('#apv-reason').value = '測試原因'; return d; };
  r = await once(good, 'ok', 'reject');
  ok(r.calls === 1 && eq(r.sent, ['R1']), '單張退回成功：一次', r);

  // refreshBadges 回 rejected promise：不可變成 unhandledRejection
  let unhandled = 0;
  const onUnhandled = () => { unhandled++; };
  process.on('unhandledRejection', onUnhandled);
  const { refreshBadges } = await import('../modules/approvals/lib.js');
  refreshBadges({ refreshBadges: () => Promise.reject(new Error('boom')) });
  await tick(); await tick();
  ok(unhandled === 0, 'refreshBadges 回 rejected promise：不產生 unhandledRejection', unhandled);
  process.off('unhandledRejection', onUnhandled);

  // 月底代墊彙整的核准、退回、重新送簽（待簽數字含月底彙整）
  const { mountMonthly } = await import('../modules/approvals/monthly.js');
  const list = { id: 'M1', month: '2026-12', count: 1, total: 100, rev: 1, step: 0, status: 'signing', can: { decide: true } };
  async function monthly(act, withHost, answer = { ok: true, data: {} }) {
    const order = [];
    let panel = null;
    const slot = node();
    const ctx = { fmt: { esc, date: () => '2026-12-31', datetime: () => '2026-12-31 10:00' }, nav() {}, refreshBadges: () => order.push('badge'),
      api: { call: async (_m, action) => { if (action !== 'apvAdvMonthlyGet') order.push(action); return answer; } },
      ui: { toast() {}, loading() {}, confirm: async () => true, dialog: async () => 'ok' } };
    const host = withHost ? { open: (_k, o) => { panel = o; }, close() {}, setExtra() {}, busy() {} } : null;
    const mon = mountMonthly(slot, ctx, { scope: 'sign', title: '月底代墊彙整', host, onChanged: async () => { order.push('reload'); } });
    mon.set([list], true);
    const card = { getAttribute: () => 'M1' };
    const btn = { disabled: false, getAttribute: () => act, closest: () => card };
    const target = { closest: (sel) => (sel === '[data-mact]' ? btn : sel === '[data-role="apv-monthly-card"]' ? card : null) };
    if (withHost) { await slot.on.click({ target }); await panel.onClick({ target }); } else await slot.on.click({ target });
    mon.unmount();
    return order;
  }
  for (const [act, action, name] of [['approve', 'apvAdvMonthlyDecide', '核准'], ['reject', 'apvAdvMonthlyDecide', '退回'], ['resend', 'apvAdvMonthlyResend', '重新送簽']]) {
    for (const withHost of [true, false]) {
      const o = await monthly(act, withHost);
      ok(eq(o, [action, 'reload', 'badge']), `月底彙整${name}（${withHost ? '面板' : '卡片'}）：清單重讀後重算待簽數字一次`, o);
    }
  }
  const o = await monthly('approve', true, { ok: false, error: 'forbidden' });
  ok(eq(o, ['apvAdvMonthlyDecide']), '月底彙整沒成功：不叫', o);
  globalThis.document.createElement = make;
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
