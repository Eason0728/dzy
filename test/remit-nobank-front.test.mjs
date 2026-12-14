// node test/remit-nobank-front.test.mjs —— 沒有帳號也能標記已匯款（2026-12-09 主管原話「沒有帳號也要能標記已匯款」）
// 用最小的假 DOM 掛載 views/list.js：沒帳號的列要有「標記已匯款」按鈕、「還沒設定帳戶」紅字照留；標記視窗、已匯款列、匯出 CSV 不可壞。
'use strict';

import { toCsv, flatRow, bankText } from '../modules/remit/lib.js';

let passed = 0, failed = 0;
function ok(c, label, extra) { if (c) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); } }

const store = {};
globalThis.window = { localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } } };
globalThis.document = { createElement: () => ({ innerHTML: '', querySelector: () => ({ value: '2026-12-09' }) }) };
const { mountList } = await import('../modules/remit/views/list.js');
const esc = (s) => String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const tick = () => new Promise((r) => setTimeout(r, 5));

const BANK = { bank_code: '004', bank_name: '臺銀', branch: '', acct_name: 'x', acct_no: '012345' };
const mk = (id, state, extra) => Object.assign({ id, unit: 'ua', unit_name: '新竹光復', amount: 1000, state, rev: 1, date: '2026-12-09', date_label: '支出日', type_name: '單位請款', category: '其他', payee: '廠商' + id, desc: 'd',
  accountants: [], mine: false, self_pay: false, bank: BANK, paid: state === 'paid' ? { date: '2026-12-09', by_name: '會計' } : undefined }, extra || {});
const rows = [
  mk('U-full', 'pending'),
  mk('U-nobank', 'pending', { bank: null }),
  mk('E-full', 'pending', { extra: true, kind: 'manual', type_name: '手動匯款', bank: BANK }),
  mk('E-nobank', 'pending', { extra: true, kind: 'manual', type_name: '手動匯款', bank: null, vendor_inactive: false }),
  mk('E-inactive', 'pending', { extra: true, kind: 'manual', type_name: '手動匯款', bank: null, vendor_inactive: true }),
  mk('E-need', 'pending', { extra: true, kind: 'manual', type_name: '手動匯款', bank: null, need_amount: true, amount: null, can_manage: true }),
  mk('P-nobank', 'paid', { bank: null }),
  mk('P-extra-nobank', 'paid', { extra: true, kind: 'manual', type_name: '手動匯款', bank: null })
];

const dialogs = [];
const calls = [];
const listeners = {};
const el = { innerHTML: '', addEventListener(t, f) { listeners[t] = f; }, removeEventListener() {}, querySelector(sel) { return sel === '[data-role="sum"]' ? { set textContent(v) {} } : null; } };
const ctx = { params: {}, fmt: { esc, datetime: String },
  ui: { toast() {}, loading() {}, dialog: async (o) => { dialogs.push(o); return 'ok'; } },
  api: { call: async (mod, action, payload) => { calls.push([action, payload]); return { ok: true, data: { rows, summary: { pending: 6, paid: 2 }, can_add: true, today: '2026-12-09', month: '2026-12' } }; } } };
const unmount = mountList(el, ctx);
await tick();

// 單位下拉預設選單位 ua；狀態分頁用「all」看全部
const rowHtml = (id) => { const m = new RegExp('<tr data-role="remit-row" data-id="' + id + '"[\\s\\S]*?</tr>').exec(el.innerHTML); return m ? m[0] : ''; };
const hasMark = (id) => /data-act="mark"/.test(rowHtml(id));
const hasSetBank = (id) => /data-act="set-bank"/.test(rowHtml(id));
const noAcct = (id) => /還沒設定帳戶|廠商帳戶已停用/.test(rowHtml(id));

ok(hasMark('U-full') && !hasSetBank('U-full'), '單位請款有完整帳戶：只有「標記已匯款」（同以前）');
ok(hasMark('U-nobank') && hasSetBank('U-nobank') && noAcct('U-nobank'), '單位請款沒帳號：「標記已匯款」「設定帳戶」都有，紅字「還沒設定帳戶」留著', rowHtml('U-nobank'));
ok(hasMark('E-full'), '例行款／手動款有完整帳戶：有「標記已匯款」');
ok(hasMark('E-nobank') && /還沒設定帳戶/.test(rowHtml('E-nobank')), '手動款廠商沒帳號：有「標記已匯款」、紅字「還沒設定帳戶」留著', rowHtml('E-nobank'));
ok(hasMark('E-inactive') && /廠商帳戶已停用/.test(rowHtml('E-inactive')), '手動款廠商停用：有「標記已匯款」、紅字「廠商帳戶已停用」留著');
ok(!hasMark('E-need') && /data-act="fill"/.test(rowHtml('E-need')), '待填金額的例行款：仍只有「填金額」（要先填金額，同以前）');

// 標記視窗：沒帳號不當掉、有提示字；送出的內容同以前（沒有新增欄位）
const click = (id, act) => listeners.click({ target: { closest: (q) => (q === '[data-state]' ? null : { getAttribute: (k) => (k === 'data-act' ? act : id) }) } });
click('U-nobank', 'mark'); await tick();
ok(dialogs.length === 1 && dialogs[0].title === '標記已匯款' && /還沒設定帳戶，也可以先標記已匯款/.test(dialogs[0].body.innerHTML), '單位請款沒帳號：標記視窗顯示「還沒設定帳戶，也可以先標記已匯款」', dialogs[0] && dialogs[0].body.innerHTML);
const mark = calls.find((c) => c[0] === 'apvRemitMark');
ok(mark && mark[1].id === 'U-nobank' && mark[1].paid_date === '2026-12-09' && Object.keys(mark[1]).sort().join() === 'id,note,paid_date,rev', '確定後送 apvRemitMark（欄位同以前）', mark);
click('E-full', 'mark'); await tick();
ok(dialogs.length === 2 && /remit-bank/.test(dialogs[1].body.innerHTML) && !/還沒設定帳戶/.test(dialogs[1].body.innerHTML), '有完整帳戶：標記視窗顯示帳戶（同以前）');

// 已匯款列：沒帳號照常顯示
listeners.click({ target: { closest: (q) => (q === '[data-state]' ? { classList: { contains: () => true }, getAttribute: () => 'paid' } : null) } }); await tick();
ok(/data-id="P-nobank"/.test(el.innerHTML) && /data-id="P-extra-nobank"/.test(el.innerHTML), '已匯款分頁：沒帳號就標記的兩列照常顯示（不當掉）');
ok(/data-act="unmark"/.test(rowHtml('P-nobank')) && /還沒設定帳戶/.test(rowHtml('P-nobank')), '已匯款列：仍可「取消已匯款」、帳戶欄顯示「還沒設定帳戶」');
unmount();

// 匯出 CSV：沒帳號 → 帳戶欄全空、其他欄正常；有帳號同以前
const f = flatRow(rows[6]);
ok(f.bank_code === '' && f.bank_name === '' && f.branch === '' && f.acct_name === '' && f.acct_no === '' && f.state === '已匯款' && f.paid_date === '2026-12-09', 'flatRow：沒帳號 → 帳戶欄空字串、狀態與匯款日照填', f);
const lines = toCsv([rows[6], rows[0]]).split('\r\n');
ok(lines.length === 3 && lines[1].split(',').slice(7, 12).every((x) => x === '') && /,已匯款,2026-12-09,P-nobank,,,,,$/.test(lines[1]), 'toCsv：沒帳號那列帳戶 5 欄空、不丟錯', lines[1]);
ok(/004,臺銀,,x,/.test(lines[2]) && /012345/.test(lines[2]), 'toCsv：有帳號那列帳戶欄同以前', lines[2]);
ok(bankText(rows[6]) === null, 'bankText：沒帳號回 null（視窗用它判斷）');

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
