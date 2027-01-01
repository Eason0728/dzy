// node test/remit-actions-front.test.mjs —— 匯款清單改外觀後「每一列有哪些動作、誰看得到」對照（2026-12-23，只改畫面）
// 改版前每顆按鈕出現的條件（list.js rowHtml）：待出帳＋例行／手動款：待填金額→「填金額」（只給 can_manage）否則「標記已匯款」；can_manage 另有「修改」，例行款「本月跳過」、手動款「刪除」；
//   待出帳＋表單來的：沒帳戶（非代墊）多「設定帳戶」，「標記已匯款」一律有；已匯款：「取消已匯款」；每列都有「明細」。
// 改版後：每列主按鈕最多一顆（標記已匯款／填金額／設定帳戶），其餘進「⋯」；同一組動作、同一組條件。用最小假 DOM 掛載 views/list.js 驗。
'use strict';

let passed = 0, failed = 0;
function ok(c, label, extra) { if (c) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); } }

const store = {};
globalThis.window = { localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } } };
const { mountList } = await import('../modules/remit/views/list.js');
const esc = (s) => String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const tick = () => new Promise((r) => setTimeout(r, 5));

const BANK = { bank_code: '000', bank_name: '範例銀行', branch: '', acct_name: '範例', acct_no: '0001000200030004' };
const mk = (id, state, extra) => Object.assign({ id, unit: 'ua', unit_name: '示範店', amount: 1000, state, rev: 1, date: '2026-12-25', date_label: '希望付款日', type: 'unitpay', type_name: '單位請款', category: '其他', payee: '範例' + id, desc: 'd',
  accountants: [], mine: false, self_pay: false, bank: BANK, paid: state === 'paid' ? { date: '2026-12-09', by_name: '示範會計' } : undefined }, extra || {});
const X = { extra: true, type_name: '手動匯款', date_label: '付款日' };
const rows = [
  mk('F-full', 'pending'),
  mk('F-nobank', 'pending', { bank: null }),
  mk('F-advance', 'pending', { type: 'advance', type_name: '個人代墊', self_pay: true, bank: null }),
  mk('F-paid', 'pending', {}),
  mk('R-manage', 'pending', Object.assign({ kind: 'recur', type: 'recur', can_manage: true }, X)),
  mk('R-view', 'pending', Object.assign({ kind: 'recur', type: 'recur', can_manage: false }, X)),
  mk('M-manage', 'pending', Object.assign({ kind: 'manual', type: 'manual', can_manage: true }, X)),
  mk('M-view', 'pending', Object.assign({ kind: 'manual', type: 'manual', can_manage: false }, X)),
  mk('N-manage', 'pending', Object.assign({ kind: 'recur', type: 'recur', can_manage: true, need_amount: true, amount: null }, X)),
  mk('N-view', 'pending', Object.assign({ kind: 'recur', type: 'recur', can_manage: false, need_amount: true, amount: null }, X)),
  mk('X-nobank', 'pending', Object.assign({ kind: 'manual', type: 'manual', can_manage: true, bank: null }, X)),
  mk('P-form', 'paid'),
  mk('P-extra', 'paid', Object.assign({ kind: 'manual', type: 'manual', can_manage: true }, X))
].filter((r) => r.id !== 'F-paid');

const listeners = {};
const el = { innerHTML: '', addEventListener(t, f) { listeners[t] = f; }, removeEventListener() {}, querySelector(sel) { return sel === '[data-role="sum"]' ? { set textContent(v) {} } : null; } };
const ctx = { params: {}, fmt: { esc, datetime: String }, ui: { toast() {}, loading() {}, dialog: async () => null },
  api: { call: async () => ({ ok: true, data: { rows, summary: { pending: 11, paid: 2 }, can_add: true, today: '2026-12-23', month: '2026-12' } }) } };
const unmount = mountList(el, ctx);
await tick();
listeners.click({ target: { closest: (q) => (q === '[data-state]' ? { classList: { contains: () => true }, getAttribute: () => 'all' } : null) } });
await tick();

const rowHtml = (id) => { const m = new RegExp('<tr data-role="remit-row" data-id="' + id + '"[\\s\\S]*?</tr>').exec(el.innerHTML); return m ? m[0] : ''; };
const mainOf = (id) => { const m = /<button[^>]*class="rml-act rmx-main(?: is-warn)?" data-act="([a-z-]+)"/.exec(rowHtml(id)); return m ? m[1] : ''; };
const menuOf = (id) => { const m = /<div class="rmx-menu"[\s\S]*?<\/div>/.exec(rowHtml(id)); return m ? [...m[0].matchAll(/data-act="([a-z-]+)"/g)].map((x) => x[1]).join() : ''; };
const nBtn = (id) => (rowHtml(id).match(/rmx-main/g) || []).length;

// 表單來的
ok(mainOf('F-full') === 'mark' && menuOf('F-full') === 'detail', '單位請款有完整帳戶：主按鈕「標記已匯款」，「⋯」＝明細（改版前：標記已匯款、明細）');
ok(mainOf('F-nobank') === 'set-bank' && menuOf('F-nobank') === 'mark,detail', '單位請款沒帳戶：主按鈕「設定帳戶」，「⋯」＝標記已匯款、明細（沒帳號也能標記，2026-12-09 主管）', menuOf('F-nobank'));
ok(mainOf('F-advance') === 'mark' && menuOf('F-advance') === 'detail', '個人代墊（同仁代墊、沒有廠商帳戶）：只有「標記已匯款」＋明細，不出現設定帳戶（同以前）');
// 例行款／手動款
ok(mainOf('R-manage') === 'mark' && menuOf('R-manage') === 'detail,edit,skip', '例行款（能管理）：主按鈕「標記已匯款」，「⋯」＝明細、修改、本月跳過', menuOf('R-manage'));
ok(mainOf('R-view') === 'mark' && menuOf('R-view') === 'detail', '例行款（只能標記）：主按鈕「標記已匯款」，「⋯」只有明細（沒有修改、跳過）');
ok(mainOf('M-manage') === 'mark' && menuOf('M-manage') === 'detail,edit,delete', '手動款（能管理）：主按鈕「標記已匯款」，「⋯」＝明細、修改、刪除', menuOf('M-manage'));
ok(mainOf('M-view') === 'mark' && menuOf('M-view') === 'detail', '手動款（只能標記）：主按鈕「標記已匯款」，「⋯」只有明細');
ok(mainOf('N-manage') === 'fill' && menuOf('N-manage') === 'detail,edit,skip' && !/data-act="mark"/.test(rowHtml('N-manage')), '待填金額（能管理）：主按鈕只有「填金額」、沒有標記已匯款（要先填金額）', menuOf('N-manage'));
ok(mainOf('N-view') === '' && menuOf('N-view') === 'detail' && !/data-act="(mark|fill)"/.test(rowHtml('N-view')), '待填金額（只能標記的人）：沒有主按鈕、也不能標（同以前：沒按鈕）；「⋯」只有明細');
ok(mainOf('X-nobank') === 'mark' && !/data-act="set-bank"/.test(rowHtml('X-nobank')) && /還沒設定帳戶/.test(rowHtml('X-nobank')), '手動款廠商沒帳戶：仍是「標記已匯款」（改版前例行款、手動款沒有設定帳戶鈕），紅字「還沒設定帳戶」留著');
// 已匯款
ok(mainOf('P-form') === '' && menuOf('P-form') === 'detail,unmark', '已匯款（表單來的）：沒有主按鈕，「⋯」＝明細、取消已匯款', menuOf('P-form'));
ok(mainOf('P-extra') === '' && menuOf('P-extra') === 'detail,unmark' && !/data-act="(edit|skip|delete)"/.test(rowHtml('P-extra')), '已匯款（手動款）：沒有修改、刪除（同以前），「⋯」＝明細、取消已匯款');
ok(rows.every((r) => nBtn(r.id) <= 1), '每一列主按鈕最多一顆', rows.map((r) => [r.id, nBtn(r.id)]));
// 每個動作代號都還在（沒有憑空多出、也沒有少）
const all = new Set([...el.innerHTML.matchAll(/data-act="([a-z-]+)"/g)].map((x) => x[1]));
ok([...all].sort().join() === 'add,delete,detail,edit,export,fill,mark,set-bank,skip,unmark', '畫面上出現過的 data-act 與改版前同一組', [...all].sort());
unmount();

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
