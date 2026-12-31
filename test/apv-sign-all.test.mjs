// node test/apv-sign-all.test.mjs —— 待我簽多一區「所有人待簽的單」（只給系統管理員、只能看）。掛真的待我簽畫面＋假 DOM，全部假資料。
'use strict';

import { mountSign } from '../modules/approvals/views/sign.js';
import { mountHandle } from '../modules/approvals/views/handle.js';
import approvals from '../modules/approvals/index.js';
import { buildAlerts } from '../modules/approvals/lib.js';

let passed = 0;
let failed = 0;
function ok(cond, label, extra) {
  if (cond) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + String(JSON.stringify(extra)).slice(0, 600) : '')); }
}
const J = (x) => JSON.stringify(x);
const eq = (a, b) => J(a) === J(b);
const esc = (s) => String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const tick = () => new Promise((r) => setTimeout(r, 0));
const DAY = 24 * 3600 * 1000;

const route = (who) => ({ steps: [{ role: 'head', label: '店長', status: 'pending', candidates: [{ emp: 'DZY902', name: who }] }] });
const form = (id, can, more = {}) => Object.assign({
  id, type: 'advance', status: 'signing', rev: 1, step: 0, amount: 100, sender: { emp: 'DZY901', name: '測試甲', unit_name: '測試一店' },
  can, route: route('測試店長'), created_at: Date.now() - 5 * DAY, updated_at: Date.now() - 5 * DAY
}, more);
/** 自己要簽的那張 */
const MINE = () => form('APV-MINE', { decide: true });
/** 別人的單：故意帶「可核准、可改派、可作廢」，證明不靠 can 也不會被算進去 */
const OTHER = () => form('APV-OTHER', { decide: true, sign: false, reassign: true, void: true, handle: true, resubmit: true, withdraw: true },
  { type: 'purchase', amount: 77000, sender: { emp: 'DZY903', name: '測試乙', unit_name: '測試二店' }, route: route('測試經理') });
const OTHER2 = () => form('APV-OTHER2', { sign: true }, { type: 'personnel', amount: null, subject: { name: '測試丙' }, updated_at: Date.now() - DAY - 1000, created_at: Date.now() - 9 * DAY });

const attr = (html, role) => Array.from(String(html).matchAll(new RegExp(`data-role="${role}" data-id="([^"]*)"`, 'g'))).map((m) => m[1]);

function node() {
  const kids = new Map();
  const n = { on: {}, hidden: true, disabled: false, textContent: '', innerHTML: '', value: '', attrs: {}, style: {},
    classList: { toggle() {}, remove() {} },
    addEventListener: (t, fn) => { n.on[t] = fn; }, removeEventListener() {},
    setAttribute: (k, v) => { n.attrs[k] = String(v); }, getAttribute: (k) => (k in n.attrs ? n.attrs[k] : ''), removeAttribute: (k) => { delete n.attrs[k]; },
    contains: () => false,
    querySelectorAll: () => [], querySelector: (sel) => { if (!kids.has(sel)) kids.set(sel, node()); return kids.get(sel); } };
  return n;
}
globalThis.window = { addEventListener() {}, removeEventListener() {} };
globalThis.document = {
  addEventListener() {}, removeEventListener() {}, querySelector: () => null,
  createElement: () => {
    const b = node();
    b.closest = () => node();
    b.querySelectorAll = (sel) => (sel === 'input:checked' ? [...b.innerHTML.matchAll(/type="checkbox" value="([^"]*)" checked/g)].map((m) => ({ value: m[1] })) : []);
    b.firstChild = node();
    return b;
  }
};

/**
 * 掛一個待我簽畫面。o：role（預設 admin）、user（整個換掉）、mine()／all() 回清單、todo()／list() 整個換掉回應（可回 Promise）、
 * get(id) 回 Promise＝那張的 apvGet 先扣住、mount（換成別的分頁）
 */
async function screen(o = {}) {
  const calls = [];
  const dialogs = [];
  const st = { mine: o.mine || (() => [MINE()]), all: o.all || (() => [MINE(), OTHER(), OTHER2()]) };
  const ctx = {
    user: 'user' in o ? o.user : { id: 'u1', name: '測試管理員', role: o.role || 'admin', node: 'hq' },
    can: () => true,   // 人資／管理部有 platform.staff：不可拿權限碼當管理員
    fmt: { esc, date: () => '2026-12-31', datetime: () => '2026-12-31 10:00' },
    nav() {},
    api: { call: async (_m, action, p) => {
      calls.push([action, p]);
      if (action === 'apvTodo') return o.todo ? o.todo() : { ok: true, data: { sign: st.mine(), handle: [], exception: [] } };
      if (action === 'apvList') return o.list ? o.list() : { ok: true, data: { forms: st.all() } };
      if (action === 'apvGet') {
        const held = o.get && o.get(p.id);
        if (held) await held;
        const f = st.all().concat(st.mine()).find((x) => x.id === p.id);
        return { ok: true, data: { form: Object.assign({}, f, { body: f.type === 'purchase' ? { purpose: `事由_${p.id}`, items: [] } : { desc: `事由_${p.id}`, kind: 'leave' } }), events: [] } };
      }
      return { ok: true, data: {} };
    } },
    ui: { toast() {}, loading() {}, dialog: (d) => { dialogs.push(d); const a = Promise.resolve(d.title === '一鍵核定' ? 'ok' : null); a.close = () => {}; return d.actions.length ? a : Object.assign(new Promise(() => {}), { close() {} }); } }
  };
  const el = node();
  const list = el.querySelector('[data-role="apv-list"]');
  const peek = el.querySelector('[data-role="apv-peek"]');
  const reasonNodes = new Map();
  // 讓清單的事由補讀跑起來（沒有 IntersectionObserver：畫面上的列都讀）
  el.querySelectorAll = (sel) => (sel === '[data-role="apv-card"]' ? attr(list.innerHTML, 'apv-card').concat(attr(peek.innerHTML, 'apv-card')).map((id) => {
    if (!reasonNodes.has(id)) reasonNodes.set(id, node());
    return { getAttribute: (k) => (k === 'data-id' ? id : ''), querySelector: () => reasonNodes.get(id) };
  }) : []);
  const unmount = (o.mount || mountSign)(el, ctx);
  for (let i = 0; i < 8; i++) await tick();
  const bar = el.querySelector('[data-role="apv-toolbar"]');
  const root = el.querySelector('.apl-root');
  const click = async (map) => {
    const target = { closest: (sel) => map[sel] || null };
    await root.on.click({ target });
    for (let i = 0; i < 4; i++) await tick();
  };
  return {
    el, ctx, calls, dialogs, st, list, peek, root, unmount, click,
    btn: bar.querySelector('[data-role="apv-oneclick"]'),
    panel: el.querySelector('[data-role="apv-panel"]'),
    summary: () => el.querySelector('[data-role="apv-summary"]').textContent,
    mineIds: () => attr(list.innerHTML, 'apv-card'),
    peekIds: () => attr(peek.innerHTML, 'apv-card'),
    count: (a) => calls.filter((c) => c[0] === a).length,
    search: async (v) => { el.querySelector('#apl-q').on.input({ target: { value: v } }); for (let i = 0; i < 6; i++) await tick(); },
    pick: async (sel, v) => { el.querySelector(sel).on.change({ target: { value: v } }); for (let i = 0; i < 6; i++) await tick(); },
    openRow: (id) => click({ '[data-role="apv-card"]': { getAttribute: () => id } })
  };
}
const ACTS = /data-act="(approve|reject|sign|reassign|void|done|return|resubmit|withdraw|menu)"/;

// ── 系統管理員：多一區、內容、不重複 ──
{
  const s = await screen();
  const lists = s.calls.filter((c) => c[0] === 'apvList');
  ok(lists.length === 1 && eq(lists[0][1], { status: 'signing' }), 'admin：讀一次 apvList {status:signing}', lists);
  ok(s.root.on.click && s.el.innerHTML.indexOf('data-role="apv-list"') < s.el.innerHTML.indexOf('data-role="apv-peek"') && s.el.innerHTML.indexOf('data-role="apv-extra"') < s.el.innerHTML.indexOf('data-role="apv-peek"'), '這一區排在自己的清單與月底代墊彙整之後');
  const h = s.peek.innerHTML;
  ok(h.includes('所有人待簽的單') && h.includes('只能看，不能代簽') && h.includes('>2 張<'), '標題、只能看、張數', h);
  ok(eq(s.peekIds(), ['APV-OTHER', 'APV-OTHER2']) && eq(s.mineIds(), ['APV-MINE']), '自己待簽區的單不重複列', { peek: s.peekIds(), mine: s.mineIds() });
  ok(h.includes('APV-OTHER・測試乙・測試二店') && h.includes('NT$ 77,000') && h.includes('請購') && h.includes('卡在：店長（測試經理）') && h.includes('已等 5 天'), '列上：單號、單種、送件人與單位、金額、現在在誰那裡、等幾天', h);
  ok(h.includes('已等 1 天'), '未滿兩天也寫等幾天', h);
  ok(s.calls.some((c) => c[0] === 'apvGet' && c[1].id === 'APV-OTHER') && s.el.querySelectorAll('[data-role="apv-card"]').some((n) => n.getAttribute('data-id') === 'APV-OTHER' && n.querySelector().textContent === '事由_APV-OTHER'), '事由用 apvGet 補上');
  ok(!ACTS.test(h) && !h.includes('<button'), '這一區沒有任何動作按鈕', h);

  // ★一鍵核定、張數、金額都不含別人的單（別人那張 can.decide=true）
  ok(s.summary() === '1 張等你簽・共 100 元', '★「N 張等你簽・共 M 元」不含這一區', s.summary());
  ok(s.btn.hidden === false, '自己有可核的單：按鈕在');

  // 點開別人的單：面板有明細與簽核進度，沒有任何動作
  await s.openRow('APV-OTHER');
  const p = s.panel.innerHTML;
  ok(p.includes('APV-OTHER') && p.includes('簽核進度') && p.includes('測試經理') && p.includes('data-role="detail-body"'), '點開：看得到明細與簽核進度', p);
  ok(!ACTS.test(p) && !p.includes('apv-foot'), '★面板（含手機整頁明細）沒有核准、退回、親簽、改派、作廢', p);
  ok(!p.includes('data-role="panel-nav"') || p.includes('/ 2'), '上一張／下一張只在這一區裡走', p);
  // 就算硬塞一顆核准鈕點下去，也不會送任何東西
  const dialogsBefore = s.dialogs.length;
  await s.click({ '[data-act]': { getAttribute: () => 'approve', disabled: false, closest: () => ({ getAttribute: () => 'APV-OTHER' }) } });
  ok(s.count('apvDecide') === 0 && s.dialogs.length === dialogsBefore, '★對這一區的單硬點核准也不送、不跳框', s.calls.map((c) => c[0]));

  // 自己的單面板照舊有按鈕
  await s.openRow('APV-MINE');
  ok(/data-act="approve"/.test(s.panel.innerHTML) && /data-act="reject"/.test(s.panel.innerHTML), '自己要簽的單面板照舊有核准、退回');

  // 一鍵核定：確認清單與送出內容
  const listBefore = s.count('apvList');
  await s.btn.on.click();
  for (let i = 0; i < 6; i++) await tick();
  const dlg = s.dialogs.find((d) => d.title === '一鍵核定');
  const body = dlg.body.innerHTML;
  ok(eq(attr(body, 'apv-oc-row'), ['APV-MINE']) && !body.includes('APV-OTHER') && body.includes('已選 1 張・金額合計 NT$ 100') && !body.includes('親自簽名') && !body.includes('apv-oc-scope'), '★確認清單只有自己的單（張數、合計、親簽另計都不含這一區）', body);
  ok(dlg.actions[1].label === '確認核定 1 張', '★按鈕張數', dlg.actions[1].label);
  ok(eq(s.calls.filter((c) => c[0] === 'apvDecide').map((c) => c[1]), [{ id: 'APV-MINE', rev: 1, step: 0, decision: 'approve' }]), '★送出內容只有自己的單', s.calls.filter((c) => c[0] === 'apvDecide'));
  ok(s.count('apvList') === listBefore + 1, '核准後清單重讀，這一區一起重讀');
  s.unmount();
}

// ★自己一張都沒有、別人有「可核准」的單：沒有按鈕、摘要空白、不是整頁空狀態
{
  const s = await screen({ mine: () => [], all: () => [OTHER()] });
  ok(s.btn.hidden === true && s.summary() === '', '★只有別人的單：一鍵核定不出現、沒有「N 張等你簽」', { hidden: s.btn.hidden, sum: s.summary() });
  await s.btn.on.click();
  ok(s.dialogs.length === 0 && s.count('apvDecide') === 0, '★就算點到按鈕也不開框、不送');
  ok(s.root.attrs['data-empty'] === '0' && s.list.innerHTML.includes('目前沒有等你簽的單') && eq(s.peekIds(), ['APV-OTHER']), '自己沒單：仍看得到這一區', s.root.attrs);
  s.unmount();
}

// ── 非 admin：沒有這一區、不多發 apvList ──
for (const [label, o] of [['role staff（人資／管理部，有 platform.staff）', { role: 'staff' }], ['role manager', { role: 'manager' }], ['沒有 ctx.user', { user: undefined }]]) {
  const s = await screen(o);
  ok(s.count('apvList') === 0 && !s.el.innerHTML.includes('data-role="apv-peek"') && !s.list.innerHTML.includes('所有人待簽') && eq(s.mineIds(), ['APV-MINE']), `非 admin（${label}）：畫面不變、不發 apvList`, s.calls.map((c) => c[0]));
  s.unmount();
}
{
  const s = await screen({ role: 'staff', mine: () => [] });
  ok(s.root.attrs['data-empty'] === '1', '非 admin 沒單：照舊整頁空狀態');
  s.unmount();
}

// ── 這一區讀取失敗：只壞這一區、可重試 ──
for (const [label, bad] of [['後端回錯', () => ({ ok: false, error: 'busy' })], ['連線丟例外', () => { throw new Error('boom'); }]]) {
  let broken = true;
  const s = await screen({ list: () => (broken ? bad() : { ok: true, data: { forms: [OTHER()] } }) });
  ok(s.peek.innerHTML.includes('讀不到所有人待簽的單') && s.peek.innerHTML.includes('data-role="apv-peek-retry"'), `${label}：這一區寫讀不到、有重試`, s.peek.innerHTML);
  ok(eq(s.mineIds(), ['APV-MINE']) && !s.list.innerHTML.includes('apv-error') && s.btn.hidden === false && s.summary() === '1 張等你簽・共 100 元', `${label}：自己的清單與一鍵核定不受影響`);
  broken = false;
  await s.click({ '[data-role="apv-peek-retry"]': {} });
  ok(eq(s.peekIds(), ['APV-OTHER']) && !s.peek.innerHTML.includes('讀不到'), `${label}：按重試後讀到`, s.peek.innerHTML);
  s.unmount();
}
{
  const s = await screen({ todo: () => ({ ok: false, error: 'busy' }) });
  ok(s.list.innerHTML.includes('apv-error') && eq(s.peekIds(), ['APV-MINE', 'APV-OTHER', 'APV-OTHER2']), '自己的清單讀不到：這一區照樣看得到', s.peek.innerHTML);
  ok(!ACTS.test(s.peek.innerHTML) && s.btn.hidden === true, '★此時這一區仍沒有動作、一鍵核定不出現');
  await s.openRow('APV-MINE');
  ok(!ACTS.test(s.panel.innerHTML), '★此時連本來自己可簽的單，從這一區點開也沒有動作', s.panel.innerHTML);
  s.unmount();
}

// ── 0 張、200 張、狀態 ──
{
  const s = await screen({ mine: () => [], all: () => [] });
  ok(s.peek.innerHTML.includes('目前沒有人有待簽的單') && s.peek.innerHTML.includes('>0 張<') && s.root.attrs['data-empty'] === '0', '0 張：「目前沒有人有待簽的單」', s.peek.innerHTML);
  s.unmount();
}
for (const [n, capped] of [[200, true], [199, false]]) {
  const many = Array.from({ length: n }, (_, i) => form(`APV-C${i}`, {}));
  const s = await screen({ all: () => many });
  ok(s.peek.innerHTML.includes('可能不完整') === capped, `回 ${n} 張：${capped ? '' : '不'}註明可能不完整`);
  s.unmount();
}
{
  const s = await screen({ all: () => [OTHER(), form('APV-DONE', {}, { status: 'handling' }), form('APV-EXC', {}, { status: 'exception' })] });
  ok(eq(s.peekIds(), ['APV-OTHER']), '只列還在簽核中的（已轉承辦、找不到簽核人的不列）', s.peekIds());
  s.unmount();
}

// ── 搜尋、種類、單位：兩區一起篩 ──
{
  const s = await screen();
  ok(s.el.querySelector('#apl-type').innerHTML.includes('value="purchase"') && s.el.querySelector('#apl-unit').innerHTML.includes('測試二店'), '下拉選項含這一區才有的種類與單位', s.el.querySelector('#apl-unit').innerHTML);
  await s.search('測試乙');
  ok(eq(s.peekIds(), ['APV-OTHER']) && eq(s.mineIds(), []) && s.btn.hidden === true, '★搜尋只符合別人的單：兩區一起篩、一鍵核定不出現', { p: s.peekIds(), m: s.mineIds(), h: s.btn.hidden });
  await s.search('事由_APV-OTHER');
  ok(eq(s.peekIds(), ['APV-OTHER']) && eq(s.mineIds(), []), '搜尋事由：這一區的事由會補讀後比對', s.peekIds());
  await s.search('');
  await s.pick('#apl-type', 'purchase');
  ok(eq(s.peekIds(), ['APV-OTHER']) && eq(s.mineIds(), []) && s.summary() === '', '種類篩選對兩區生效', { p: s.peekIds(), m: s.mineIds() });
  await s.pick('#apl-type', '');
  await s.pick('#apl-unit', '測試一店');
  ok(eq(s.peekIds(), ['APV-OTHER2']) && eq(s.mineIds(), ['APV-MINE']) && s.btn.hidden === false, '單位篩選對兩區生效', { p: s.peekIds(), m: s.mineIds() });
  await s.search('查無此字');
  ok(s.peek.innerHTML.includes('沒有符合的單') && !s.peek.innerHTML.includes('目前沒有人有待簽'), '篩到 0 張寫「沒有符合的單」');
  s.unmount();
}

// ── 重讀時不冒出舊資料、晚到的回應不畫 ──
{
  const waiting = [];
  let approved = false;
  const s = await screen({
    mine: () => (approved ? [] : [MINE()]),
    list: () => new Promise((res) => waiting.push((forms) => res({ ok: true, data: { forms } })))
  });
  ok(s.peek.innerHTML.includes('讀取中') && s.btn.hidden === false, '這一區還在讀：自己的清單與一鍵核定先能用');
  waiting.shift()([MINE(), OTHER()]);
  for (let i = 0; i < 6; i++) await tick();
  approved = true;
  await s.btn.on.click();
  for (let i = 0; i < 6; i++) await tick();
  await s.search('');
  ok(eq(s.mineIds(), []) && !s.peekIds().includes('APV-MINE') && s.btn.hidden === true, '★剛核掉的單不會用舊資料跑到這一區', { p: s.peekIds(), h: s.btn.hidden });
  const before = s.peek.innerHTML;
  s.unmount();
  waiting.shift()([form('APV-LATE', {})]);
  for (let i = 0; i < 6; i++) await tick();
  ok(s.peek.innerHTML === before, '離開畫面後晚到的回應不再畫', s.peek.innerHTML);
}
{
  // 這一區比自己的清單早回來：等自己的清單回來才畫，自己的單不會先閃進這一區
  let release = null;
  const s = await screen({ todo: () => new Promise((res) => { release = () => res({ ok: true, data: { sign: [MINE()], handle: [], exception: [] } }); }) });
  ok(s.peek.innerHTML.includes('讀取中') && eq(s.peekIds(), []), '自己的清單還沒回來：這一區先顯示讀取中', s.peek.innerHTML);
  release();
  for (let i = 0; i < 8; i++) await tick();
  ok(eq(s.peekIds(), ['APV-OTHER', 'APV-OTHER2']), '回來後才畫、不含自己的單', s.peekIds());
  s.unmount();
}

// ── A：回應 ok 但 forms 不是清單 ＝ 讀取失敗，不可說「沒有人有待簽的單」 ──
for (const [label, res] of [['data 是空物件', { ok: true, data: {} }], ['forms 是字串', { ok: true, data: { forms: 'abc' } }], ['forms 是物件', { ok: true, data: { forms: {} } }], ['沒有 data', { ok: true }], ['data 是 null', { ok: true, data: null }]]) {
  const s = await screen({ list: () => res });
  ok(s.peek.innerHTML.includes('data-role="apv-peek-error"') && s.peek.innerHTML.includes('data-role="apv-peek-retry"') && !s.peek.innerHTML.includes('目前沒有人有待簽的單') && eq(s.mineIds(), ['APV-MINE']), `A ${label}：顯示讀不到與重試`, s.peek.innerHTML);
  s.unmount();
}

// ── B：上一張／下一張 ──
const by = (id, name, more = {}) => form(id, { decide: true }, Object.assign({ sender: { emp: 'DZY901', name, unit_name: '測試一店' } }, more));
const OWN3 = () => [by('APV-M1', '留下來'), by('APV-M2', '會被篩掉'), by('APV-M3', '留下來')];
const PEER3 = () => [by('APV-P1', '留下來'), by('APV-P2', '會被篩掉'), by('APV-P3', '留下來')];
const next = (s) => s.click({ '[data-role="panel-next"]': {} });
const prev = (s) => s.click({ '[data-role="panel-prev"]': {} });
const at = (s) => s.panel.attrs['data-id'];
for (const [label, o] of [['非 admin 待我簽', { role: 'staff', mine: OWN3 }], ['待我辦', { role: 'staff', mount: mountHandle, todo: () => ({ ok: true, data: { sign: [], handle: OWN3(), exception: [] } }) }]]) {
  const s = await screen(o);
  await s.openRow('APV-M2');
  await s.search('留下來');
  await prev(s);
  ok(at(s) === 'APV-M2', `B ${label}：開著的單被篩掉後按上一張不動（同改版前）`, at(s));
  await next(s);
  ok(at(s) === 'APV-M1', `B ${label}：按下一張跳到目前清單第一張`, at(s));
  s.unmount();
}
{
  const s = await screen({ mine: OWN3, all: () => OWN3().concat(PEER3()) });
  await s.openRow('APV-P2');
  await s.search('留下來');
  await next(s);
  ok(at(s) === 'APV-P1' && !ACTS.test(s.panel.innerHTML), 'B 新區開著的單被篩掉：下一張到新區第一張、仍沒有動作', at(s));
  await prev(s);
  ok(at(s) === 'APV-P1', 'B 新區第一張按上一張不會跨到自己的單', at(s));
  await next(s);
  await next(s);
  ok(at(s) === 'APV-P3', 'B 新區最後一張按下一張不跨區', at(s));
  await s.openRow('APV-M2');   // 自己的、被篩掉的那張
  await next(s);
  ok(at(s) === 'APV-M1', 'B 自己的單被篩掉：下一張回自己清單第一張、不跨到新區', at(s));
  await next(s);
  await next(s);
  ok(at(s) === 'APV-M3', 'B 自己清單最後一張按下一張不跨區', at(s));
  s.unmount();
}
{
  // 面板開著自己的單，清單重讀後那張不見了：下一張仍只在自己的清單裡走
  let hold = false;
  let release = null;
  const s = await screen({
    todo: () => (hold ? new Promise((res) => { release = (sign) => res({ ok: true, data: { sign, handle: [], exception: [] } }); }) : { ok: true, data: { sign: [by('APV-M1', '甲'), by('APV-M2', '乙')], handle: [], exception: [] } }),
    all: () => [by('APV-P1', '丙')]
  });
  hold = true;
  await s.btn.on.click();   // 一鍵核定 → 清單重讀（扣住）
  await s.openRow('APV-M2');
  release([by('APV-M3', '丁')]);
  for (let i = 0; i < 8; i++) await tick();
  await next(s);
  ok(at(s) === 'APV-M3', 'B 開著的自己的單重讀後消失：下一張不會跑進新區', at(s));
  s.unmount();
}

// ── C：新區的事由另外排、進度只寫在新區 ──
function holder(isHeld) {
  const waiting = new Map();
  return {
    get: (id) => (isHeld(id) ? new Promise((res) => waiting.set(id, res)) : null),
    ids: () => Array.from(waiting.keys()),
    release: async (id) => { waiting.get(id)(); waiting.delete(id); for (let i = 0; i < 8; i++) await tick(); }
  };
}
const many = (p, n) => Array.from({ length: n }, (_, i) => by(`APV-${p}${i + 1}`, p === 'M' ? '自己' : '別人'));
{
  const h = holder((id) => id.startsWith('APV-P'));
  const s = await screen({ get: h.get, mine: () => many('M', 1), all: () => many('M', 1).concat(many('P', 5)) });
  await s.search('事由_APV-M1');
  ok(!s.list.innerHTML.includes('apv-q-note') && eq(s.mineIds(), ['APV-M1']) && s.btn.hidden === false, 'C 新區還在讀事由：自己清單上方沒有進度、一鍵核定可用', s.list.innerHTML.slice(0, 300));
  ok(s.peek.innerHTML.includes('data-role="apv-peek-q-note"') && /事由讀取中（\d+／5）/.test(s.peek.innerHTML), 'C 進度寫在新區', s.peek.innerHTML);
  s.unmount();
}
{
  // 新區的讀取都卡住時，自己清單新出現的單照樣馬上讀
  const h = holder((id) => id.startsWith('APV-P'));
  let round = 1;
  const s = await screen({ get: h.get, mine: () => [by(`APV-M${round}`, '自己')], all: () => many('P', 5) });
  ok(h.ids().length === 2, 'C 新區同時最多讀 2 張（自己的名額不被佔）', h.ids());
  round = 2;
  await s.btn.on.click();
  for (let i = 0; i < 8; i++) await tick();
  ok(s.calls.some((c) => c[0] === 'apvGet' && c[1].id === 'APV-M2'), 'C 自己的新單不用等新區', s.calls.filter((c) => c[0] === 'apvGet').map((c) => c[1].id));
  s.unmount();
}
{
  const h = holder(() => true);
  const s = await screen({ get: h.get, mine: () => many('M', 5), all: () => many('M', 5).concat(many('P', 3)) });
  const order = () => s.calls.filter((c) => c[0] === 'apvGet').map((c) => c[1].id);
  for (const id of ['APV-M1', 'APV-M2', 'APV-M3', 'APV-M4']) await h.release(id);
  ok(!order().some((id) => id.startsWith('APV-P')), 'C 自己的事由沒讀完前，不讀新區的', order());
  await h.release('APV-M5');
  ok(eq(order().slice(5), ['APV-P1', 'APV-P2']), 'C 自己的讀完才輪到新區', order());
  s.unmount();
}
{
  const s = await screen({ todo: () => ({ ok: false, error: 'busy' }), all: () => [OTHER(), OTHER2()] });
  await s.search('事由_APV-OTHER');
  ok(eq(s.peekIds(), ['APV-OTHER']) && !s.peek.innerHTML.includes('apv-peek-q-note'), 'C 自己清單讀不到時，新區搜尋事由照樣可用', s.peek.innerHTML);
  s.unmount();
}

// ── D：手機種類籤的數字只算自己的單 ──
const chips = (html) => { const m = /data-role="apv-type-chips">([\s\S]*?)<\/div>/.exec(html); return m ? Array.from(m[1].matchAll(/data-t="[^"]*">([^<]*)</g)).map((x) => x[1]) : []; };
const lots = () => Array.from({ length: 200 }, (_, i) => by(`APV-L${i}`, '別人', i % 2 ? { type: 'purchase' } : {}));
{
  const s = await screen({ all: () => [MINE()].concat(lots()) });
  const c = chips(s.list.innerHTML);
  ok(c.length === 3 && c[0] === '全部 1' && /^\D+ 1$/.test(c[1]) && c[2] === '請購', 'D 籤上數字只算自己的；只在新區的種類沒有數字', c);
  const opts = s.el.querySelector('#apl-type').innerHTML;
  ok(/value="advance">[^<]* 1</.test(opts) && opts.includes('value="purchase">請購<') && !/\d{2,}/.test(opts), 'D 下拉同樣只算自己的、只在新區的種類仍可選', opts);
  await s.click({ '[data-t]': { getAttribute: () => 'purchase' } });
  ok(eq(s.mineIds(), []) && s.peekIds().length === 100 && chips(s.list.innerHTML).length === 3 && s.list.innerHTML.includes('class="apl-chip is-on" data-t="purchase"'), 'D 選只在新區的種類：生效、籤還在可切回', chips(s.list.innerHTML));
  s.unmount();
}
{
  const s = await screen({ role: 'staff', mine: () => [MINE(), by('APV-M9', '甲', { type: 'purchase' })] });
  const c = chips(s.list.innerHTML);
  ok(c.length === 3 && c[0] === '全部 2' && /^\D+ 1$/.test(c[1]) && c[2] === '請購 1', 'D 非 admin 的種類籤不變', c);
  s.unmount();
}

// ── Codex 1231 三件 ──
const crashes = [];
process.on('unhandledRejection', (e) => crashes.push(String(e)));
/** 一段測試自己爆掉＝算一項失敗，後面的照跑 */
const attempt = async (label, fn) => { try { await fn(); } catch (e) { ok(false, `${label}：中途拋錯`, String(e)); } };
const settle = async () => { for (let i = 0; i < 8; i++) await tick(); };
const peekFailed = (s) => s.peek.innerHTML.includes('data-role="apv-peek-error"') && s.peek.innerHTML.includes('data-role="apv-peek-retry"') && !s.peek.innerHTML.includes('目前沒有人有待簽的單') && s.peekIds().length === 0;
const without = (k) => { const f = OTHER(); delete f[k]; return f; };

// E：陣列裡的單缺必要欄位或型別錯 ＝ 讀不到，不可篩掉後說「沒有人有待簽的單」
for (const [label, bad] of [
  ['只有 id（缺 status）', { id: 'APV-001' }], ['缺 status', without('status')], ['status 是數字', Object.assign(OTHER(), { status: 1 })], ['status 是空字串', Object.assign(OTHER(), { status: '' })],
  ['缺 id', without('id')], ['id 是數字', Object.assign(OTHER(), { id: 5 })], ['id 是空字串', Object.assign(OTHER(), { id: '' })], ['缺 type', without('type')],
  ['status 是空白', Object.assign(OTHER(), { status: ' ' })], ['status 是不認得的字', Object.assign(OTHER(), { status: 'signign' })], ['status 是物件內建名', Object.assign(OTHER(), { status: 'constructor' })],
  ['type 是空字串', Object.assign(OTHER(), { type: '' })], ['type 是空白', Object.assign(OTHER(), { type: ' ' })],
  ['關卡的 candidates 是 0', Object.assign(OTHER(), { route: { steps: [{ role: 'head', status: 'pending', candidates: 0 }] } })],
  ['元素是 null', null], ['元素是字串', 'APV-001']
]) {
  await attempt(`E ${label}`, async () => {
    let broken = true;
    const s = await screen({ list: () => ({ ok: true, data: { forms: broken ? [bad] : [OTHER()] } }) });
    ok(peekFailed(s), `E ${label}：顯示讀不到與重試`, s.peek.innerHTML);
    ok(eq(s.mineIds(), ['APV-MINE']) && s.btn.hidden === false && s.summary() === '1 張等你簽・共 100 元', `E ${label}：自己的清單與一鍵核定不受影響`);
    broken = false;
    await s.click({ '[data-role="apv-peek-retry"]': {} });
    ok(eq(s.peekIds(), ['APV-OTHER']), `E ${label}：重試讀到正常資料就顯示`, s.peek.innerHTML);
    s.unmount();
  });
}
await attempt('E 合法的其他狀態', async () => {
  // 後端清單的正常輸出：沒金額（null）、沒 step、沒 subject／files，狀態不是 signing 的照舊濾掉
  const legit = ['exception', 'handling', 'done', 'rejected', 'withdrawn', 'voided'].map((st, i) => form(`APV-S${i}`, {}, { status: st, amount: null, step: null }));
  const s = await screen({ all: () => legit.concat(form('APV-THIN', {}, { amount: null, files: [], handler_dept: '' })) });
  ok(eq(s.peekIds(), ['APV-THIN']) && !s.peek.innerHTML.includes('apv-peek-error'), 'E 其他合法狀態只濾掉、不算格式錯', s.peek.innerHTML);
  s.unmount();
  const t = await screen({ all: () => legit });
  ok(t.peek.innerHTML.includes('目前沒有人有待簽的單') && !t.peek.innerHTML.includes('apv-peek-error'), 'E 全是其他合法狀態：照舊寫沒有待簽的單', t.peek.innerHTML);
  t.unmount();
});

// F：新區某張單畫不出來 ＝ 只壞新區；自己的清單、事由補讀、摘要、一鍵核定照常
const badRoute = () => ({ steps: [{ role: 'head', label: '店長', status: 'pending', candidates: {} }] });
for (const [label, patch] of [['candidates 是物件', { route: badRoute() }], ['candidates 裡有 null', { route: { steps: [{ role: 'head', status: 'pending', candidates: [null] }] } }], ['送件人姓名轉不成字', { sender: { emp: 'DZY903', name: { toString: 'x' }, unit_name: '測試二店' } }], ['版次轉不成字', { rev: { toString: 1 } }]]) {
  await attempt(`F ${label}`, async () => {
    let broken = true;
    crashes.length = 0;
    const s = await screen({ all: () => [MINE(), OTHER2(), broken ? Object.assign(OTHER(), patch) : OTHER()] });
    ok(peekFailed(s), `F ${label}：新區顯示讀不到與重試`, s.peek.innerHTML);
    ok(crashes.length === 0, `F ${label}：沒有未接住的錯誤`, crashes);
    ok(eq(s.mineIds(), ['APV-MINE']) && s.summary() === '1 張等你簽・共 100 元' && s.btn.hidden === false, `F ${label}：自己的清單、摘要、一鍵核定按鈕照常`, { m: s.mineIds(), sum: s.summary(), h: s.btn.hidden });
    const own = s.el.querySelectorAll('[data-role="apv-card"]').find((n) => n.getAttribute('data-id') === 'APV-MINE');
    ok(s.calls.some((c) => c[0] === 'apvGet' && c[1].id === 'APV-MINE') && !!own && own.querySelector().textContent === '事由_APV-MINE', `F ${label}：自己的事由照樣補讀`, s.calls.map((c) => c[0]));
    ok(!s.el.querySelector('#apl-type').innerHTML.includes('value="purchase"') && !s.el.querySelector('#apl-unit').innerHTML.includes('測試二店'), `F ${label}：壞資料不進下拉選項`);
    await s.search('事由_APV-MINE');
    ok(eq(s.mineIds(), ['APV-MINE']) && peekFailed(s), `F ${label}：搜尋時自己的清單照常、新區仍顯示錯誤`, s.peek.innerHTML);
    await s.search('');
    await s.openRow('APV-MINE');
    ok(/data-act="approve"/.test(s.panel.innerHTML), `F ${label}：自己的面板照常`);
    await s.click({ '[data-role="panel-close"]': {} });
    await s.btn.on.click();
    await settle();
    ok(s.count('apvDecide') === 1 && s.dialogs.some((d) => d.title === '一鍵核定結果'), `F ${label}：一鍵核定照常送出、出摘要`, s.calls.map((c) => c[0]));
    broken = false;
    await s.click({ '[data-role="apv-peek-retry"]': {} });
    await settle();
    ok(eq(s.peekIds(), ['APV-OTHER2', 'APV-OTHER']) && !s.peek.innerHTML.includes('apv-peek-error'), `F ${label}：按重試讀到好資料就恢復`, s.peek.innerHTML);
    s.unmount();
  });
}
await attempt('F 面板開著時新區資料變壞', async () => {
  let broken = false;
  let approved = false;
  let release = null;
  crashes.length = 0;
  const s = await screen({
    mine: () => (approved ? [] : [MINE()]),
    list: () => (broken ? new Promise((res) => { release = () => res({ ok: true, data: { forms: [Object.assign(OTHER(), { route: badRoute() })] } }); }) : { ok: true, data: { forms: [OTHER()] } })
  });
  broken = true;
  approved = true;
  await s.btn.on.click();
  await settle();
  await s.openRow('APV-OTHER');   // 重讀途中點開新區那張（還是上一份好資料）
  release();
  await settle();
  ok(peekFailed(s) && s.panel.attrs['data-open'] === '0' && crashes.length === 0, 'F 重讀回壞資料：新區顯示錯誤、開著的那張面板關掉', { open: s.panel.attrs['data-open'], crashes, h: s.peek.innerHTML });
  s.unmount();
});

// G：重讀後面板那張換了區 ＝ 關掉，途中的 apvGet 不可再畫
const A = () => by('APV-A', '甲');
const B = () => by('APV-B', '乙');
const X = () => by('APV-X', '丙');
/** 一鍵核定後扣住清單重讀，回 {s, finish()}。before／after＝重讀前後的自己清單；holdList＝新區的回應也扣住、排在自己清單之後 */
async function moving({ before, after, all, holdGet, holdList, role }) {
  const h = holder((id) => id === holdGet);
  let reloading = false;
  let releaseTodo = null;
  let releaseList = null;
  const todoRes = (sign) => ({ ok: true, data: { sign, handle: [], exception: [] } });
  const s = await screen({
    role,
    get: h.get,
    todo: () => (reloading ? new Promise((res) => { releaseTodo = () => res(todoRes(after())); }) : todoRes(before())),
    all,
    list: holdList ? () => (reloading ? new Promise((res) => { releaseList = () => res({ ok: true, data: { forms: all() } }); }) : { ok: true, data: { forms: all() } }) : undefined
  });
  reloading = true;
  await s.btn.on.click();
  await settle();
  return { s, h, finish: async () => { releaseTodo(); await settle(); if (releaseList) { releaseList(); await settle(); } } };
}
const closed = (s) => s.panel.attrs['data-open'] === '0' && s.panel.innerHTML === '' && !s.panel.attrs['data-id'];
for (const holdList of [false, true]) {
  const order = holdList ? '自己清單先回' : '新區先回';
  for (const holdGet of [false, true]) {
    const when = holdGet ? 'apvGet 還沒回來' : 'apvGet 已回來';
    await attempt(`G 自己→新區（${order}、${when}）`, async () => {
      const { s, h, finish } = await moving({ before: () => [A(), B()], after: () => [B()], all: () => [A()], holdGet: holdGet ? 'APV-A' : null, holdList });
      await s.openRow('APV-A');
      ok(/data-act="approve"/.test(s.panel.innerHTML), `G（${order}、${when}）重讀途中點開自己的單：此時有核准鈕`, s.panel.innerHTML);
      await finish();
      ok(closed(s), `G 自己→新區（${order}、${when}）：面板關掉`, s.panel.innerHTML);
      if (holdGet) { await h.release('APV-A'); ok(closed(s), `G 自己→新區（${order}）：晚到的 apvGet 不再畫出動作按鈕`, s.panel.innerHTML); }
      s.unmount();
    });
  }
}
for (const holdGet of [false, true]) {
  await attempt(`G 新區→自己（${holdGet}）`, async () => {
    const { s, h, finish } = await moving({ before: () => [B()], after: () => [X()], all: () => [X()], holdGet: holdGet ? 'APV-X' : null });
    await s.openRow('APV-X');
    ok(s.panel.attrs['data-id'] === 'APV-X' && !ACTS.test(s.panel.innerHTML), 'G 重讀途中點開新區的單：唯讀', s.panel.innerHTML);
    await finish();
    ok(closed(s), `G 新區→自己（apvGet ${holdGet ? '還沒回來' : '已回來'}）：面板關掉`, s.panel.innerHTML);
    if (holdGet) { await h.release('APV-X'); ok(closed(s), 'G 新區→自己：晚到的 apvGet 不再畫', s.panel.innerHTML); }
    s.unmount();
  });
}
await attempt('G 沒換區', async () => {
  const own = await moving({ before: () => [A(), B()], after: () => [B()], all: () => [X()] });
  await own.s.openRow('APV-B');
  await own.finish();
  ok(own.s.panel.attrs['data-id'] === 'APV-B' && /data-act="approve"/.test(own.s.panel.innerHTML), 'G 沒換區（自己的）：面板照舊開著、按鈕照舊', own.s.panel.innerHTML);
  own.s.unmount();
  const peer = await moving({ before: () => [B()], after: () => [B()], all: () => [X()] });
  await peer.s.openRow('APV-X');
  await peer.finish();
  ok(peer.s.panel.attrs['data-id'] === 'APV-X' && peer.s.panel.innerHTML.includes('簽核進度') && !ACTS.test(peer.s.panel.innerHTML), 'G 沒換區（新區的）：面板照舊開著', peer.s.panel.innerHTML);
  peer.s.unmount();
});
await attempt('G 沒有 cfg.peek', async () => {
  const { s, finish } = await moving({ role: 'staff', before: () => [A(), B()], after: () => [B()], all: () => [] });
  await s.openRow('APV-A');
  await finish();
  ok(s.panel.attrs['data-id'] === 'APV-A' && s.panel.attrs['data-open'] === '1', 'G 沒有 cfg.peek：重讀後面板行為同改版前（不關）', s.panel.attrs);
  s.unmount();
});

// H. 側欄待簽數字與首頁提醒只算自己的，不受「所有人待簽」影響（docs/spec.md §4.7）
for (const [name, mine, want] of [['自己有 1 張', () => [MINE()], 1], ['自己沒有', () => [], null]]) {
  await attempt(`H ${name}`, async () => {
    let refreshed = 0;
    const s = await screen({ mine, all: () => mine().concat([OTHER(), OTHER2()]) });
    s.ctx.refreshBadges = () => { refreshed++; };
    ok(eq(s.peekIds().sort(), ['APV-OTHER', 'APV-OTHER2']), `H ${name}：新區有別人的 2 張`, s.peekIds());
    await s.openRow('APV-OTHER');
    ok(refreshed === 0, `H ${name}：看別人的單不會叫側欄重算`, refreshed);
    const lists = s.count('apvList');
    const n = await approvals.badge(s.ctx);
    const al = await approvals.alerts(s.ctx);
    ok(n === want, `H ${name}：側欄數字是 ${want}`, n);
    ok(eq(al, buildAlerts({ sign: mine(), handle: [], exception: [] })), `H ${name}：首頁提醒只看自己的待辦`, al);
    ok(!J(al).includes('APV-OTHER') && s.count('apvList') === lists, `H ${name}：算數字與提醒時不讀所有人的清單`, s.count('apvList'));
    s.unmount();
  });
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
