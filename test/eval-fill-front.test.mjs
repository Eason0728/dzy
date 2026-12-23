// node test/eval-fill-front.test.mjs —— 績效「填寫評鑑」前端（fx1223，2026-12-23）：同店兩位同名同仁，卡片名字後面帶員工編號，
// 不同名的不帶。假 DOM（只做 fill.js 用到的幾個方法）、假資料、假名。
'use strict';

import assert from 'node:assert/strict';

function mkEl(tag) {
  const e = {
    tag, innerHTML: '', textContent: '', className: '', attrs: {}, children: [], dataset: {}, value: '',
    classList: { add() {}, toggle() {}, remove() {} },
    setAttribute(k, v) { e.attrs[k] = v; },
    appendChild(c) { e.children.push(c); return c; },
    addEventListener() {},
    querySelectorAll() { return []; },
    querySelector(s) { const k = '_q' + s; if (!e[k]) e[k] = mkEl('q'); return e[k]; }
  };
  return e;
}
globalThis.document = { createElement: mkEl };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const { mountFill } = await import('../modules/eval/views/fill.js');

const esc = (s) => String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const bank = { pt_att: [{ key: 'a1', label: '準時', levels: [] }], pt_perf: [{ key: 'p1', label: '出餐', levels: [] }], ft_att: [{ key: 'f1', label: '主動', levels: [] }] };
const data = { evaluable: true, bankReady: true, windowOpen: true, peerDone: false, quarter: '2026-Q4', me: { unitName: '測試店', emp: 'DZY100' }, bank,
  peers: [{ emp: 'DZY101', name: '測同名', kind: 'pt' }, { emp: 'DZY102', name: '測同名', kind: 'ft' }, { emp: 'DZY103', name: '測不同', kind: 'pt' }] };
const el = mkEl('root');
mountFill(el, { fmt: { esc }, api: { call: async () => ({ ok: true, data }) }, ui: {}, user: { id: 'u' }, session: {} });
await new Promise((r) => setTimeout(r, 0));
const list = el.querySelector('[data-role="list"]');
const cards = list.children;
assert.equal(cards.length, 3, '三張卡');
const summ = cards.map((c) => c.innerHTML);
assert.match(summ[0], /測同名<small class="ev-note" data-role="dup-emp">（DZY101）<\/small>/, summ[0]);
assert.match(summ[1], /測同名<small class="ev-note" data-role="dup-emp">（DZY102）<\/small>/, summ[1]);
assert.ok(!/dup-emp/.test(summ[2]), '不同名的不加編號');
console.log('PASS: 同店同名卡片帶員工編號、不同名不帶\n\n通過 1／1');
