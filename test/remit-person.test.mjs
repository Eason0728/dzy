// node test/remit-person.test.mjs —— 匯款清單「同仁」下拉（2027-01-02）
// 用最小假 DOM 掛載 views/list.js：名單、比員編、三個分頁合計、依月份、換單位重設、換人清勾選、匯出、缺 sender。全部假名假資料。
'use strict';

let passed = 0, failed = 0;
function ok(c, label, extra) { if (c) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); } }

const store = {};
const downloads = [];
let lastBlob = null;
globalThis.window = { localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } } };
globalThis.document = {
  createElement: (tag) => (tag === 'a' ? { click() { downloads.push({ name: this.download, blob: lastBlob }); }, remove() {} } : { innerHTML: '', querySelector: () => ({ value: '', textContent: '' }) }),
  body: { appendChild() {} }
};
URL.createObjectURL = (b) => { lastBlob = b; return 'blob:x'; };
URL.revokeObjectURL = () => {};

const { mountList } = await import('../modules/remit/views/list.js');
const { peopleOf, rowsOfPerson, taipeiToday, monthsBack } = await import('../modules/remit/lib.js');
const esc = (s) => String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const tick = () => new Promise((r) => setTimeout(r, 5));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const THIS = taipeiToday().slice(0, 7);
const LAST = monthsBack(THIS, 2)[1];
const BANK = { bank_code: '000', bank_name: '範例銀行', branch: '', acct_name: '範例', acct_no: '0001000200030004' };
const who = (emp, name) => ({ emp, name });
const mine = (id, sender, amount, extra) => Object.assign({ id, unit: 'ua', unit_name: '示範甲店', type: 'advance', type_name: '個人代墊', amount, state: 'pending', rev: 1, date: '2026-12-25', date_label: '支出日',
  payee: `${sender.name}（${sender.emp}）`, sender, self_pay: true, bank: null, desc: 'd' + id, category: '其他', accountants: [], mine: false }, extra || {});
const paid = (month) => ({ state: 'paid', paid: { date: `${month}-01`, by_name: '示範會計' } });
const A = who('DZY001', '王小明'), A2 = who('DZY002', '王小明'), B = who('DZY003', '陳大文'), C = who('DZY004', '林只在乙店');
// 後端回的列：待出帳全列；已匯款只回所選月份
const ALL = [
  mine('P1', A, 100), mine('P2', A, 200, { type: 'travel', type_name: '差旅餐費', date_label: '出差日' }),
  mine('P3', A2, 5000), mine('P4', B, 70, { desc: '幫王小明（DZY001）買文具' }),
  mine('U1', A, 9000, { type: 'unitpay', type_name: '單位請款', self_pay: false, payee: '範例廠商', bank: BANK, date_label: '希望付款日', desc: '王小明經手' }),
  mine('RC1@2026-12', A, 300, { type: 'recur', kind: 'recur', extra: true, self_pay: false, sender: null, payee: '王小明房東', date_label: '付款日' }),
  { id: 'M1', unit: 'ua', unit_name: '示範甲店', type: 'manual', kind: 'manual', type_name: '手動匯款', extra: true, amount: 40, state: 'pending', rev: 1, date: '', date_label: '付款日', payee: '缺欄位', accountants: [], self_pay: false },   // 沒有 sender 這個欄位
  mine('X1', A, 11, Object.assign(paid(THIS))), mine('X2', A, 22, Object.assign(paid(THIS))), mine('X3', B, 33, paid(THIS)),
  mine('L1', A, 444, paid(LAST)),
  mine('Q1', C, 555, { unit: 'ub', unit_name: '示範乙店' }), mine('Q2', A, 666, { unit: 'ub', unit_name: '示範乙店' }),
  mine('Q3', B, 1, { unit: 'uc', unit_name: '示範丙店' })
];

async function mount({ rows = ALL } = {}) {
  store['dzy.remit.unit'] = 'ua';
  const toasts = [], listeners = {}, calls = [], dialogs = [];
  const el = { innerHTML: '', addEventListener(t, f) { listeners[t] = f; }, removeEventListener() {}, querySelector: () => null };
  const ctx = { params: {}, fmt: { esc, datetime: String },
    ui: { toast: (m) => toasts.push(m), loading() {}, dialog: (o) => { dialogs.push(o); const p = Promise.resolve(null); p.close = () => {}; return p; } },
    api: { call: async (mod, action, payload) => {
      calls.push([action, payload]);
      const got = rows.filter((r) => r.state === 'pending' || r.paid.date.slice(0, 7) === payload.month).map((r) => ({ ...r }));
      return { ok: true, data: { rows: got, summary: { pending: 1, paid: 0 }, can_add: false, today: taipeiToday(), month: payload.month } };
    } } };
  const unmount = mountList(el, ctx);
  await tick();
  const node = (attrs, extra) => Object.assign({ getAttribute: (k) => (k in attrs ? attrs[k] : null) }, extra || {});
  const change = (role, extra) => listeners.change({ target: node({ 'data-role': role }, extra) });
  const on = (sel, n) => ({ target: { closest: (k) => (k === sel ? n : null) } });
  const h = {
    el, toasts, calls, unmount,
    person: (emp) => change('person', { value: emp }),
    unit: (u) => change('unit', { value: u }),
    month: async (m) => { change('month', { value: m }); await tick(); },
    group: (g) => change('group', { value: g }),
    search: (v) => listeners.input({ target: node({ 'data-role': 'q' }, { value: v, selectionStart: v.length }) }),
    tab: async (s) => { listeners.click(on('[data-state]', { classList: { contains: () => true }, getAttribute: () => s })); await tick(); },
    pickAll: () => listeners.change({ target: node({ 'data-role': 'pick-all' }, { checked: true }) }),
    go: () => listeners.click(on('[data-batch]', {})),
    dialogs,
    options: () => { const m = /data-role="person"[^>]*>(.*?)<\/select>/.exec(el.innerHTML); return [...m[1].matchAll(/<option value="([^"]*)"( selected)?>([^<]*)</g)].map((x) => [x[1], x[3], !!x[2]]); },
    rows: () => [...el.innerHTML.matchAll(/data-role="remit-row" data-id="([^"]+)"/g)].map((m) => m[1]).sort(),
    checked: () => [...el.innerHTML.matchAll(/data-role="pick" data-id="([^"]+)" checked/g)].map((m) => m[1]),
    line: () => (/data-role="person-sum">([^<]*)</.exec(el.innerHTML) || ['', ''])[1],
    empty: () => (/data-role="empty">([^<]*)</.exec(el.innerHTML) || ['', ''])[1],
    kpi: () => /data-role="kpi-pending">.*?rmx-v[^"]*">([^<]*)</.exec(el.innerHTML)[1],
    exp: async () => { downloads.length = 0; listeners.click(on('[data-act]', node({ 'data-act': 'export' }))); const d = downloads[0]; return d ? { name: d.name, ids: (await d.blob.text()).split('\r\n').slice(1).filter(Boolean).map((l) => l.split(',')[15]).sort() } : null; }
  };
  return h;
}

// ── 名單與比對 ──
{
  const h = await mount();
  const opts = h.options();
  ok(same(opts.map((o) => o[0]).slice(1).sort(), ['DZY001', 'DZY002', 'DZY003']) && opts[0][1] === '全部同仁' && opts[0][2] === false && !opts.some((o) => o[2]), '選項：全部同仁（預設）＋目前單位有代墊、差旅的人；不列廠商、例行款、別單位的人', opts);
  ok(same(opts.slice(1).map((o) => o[1]), peopleOf(ALL.filter((r) => r.unit === 'ua')).map((p) => p.label)) && opts.some((o) => o[1] === '王小明（DZY001）') && opts.some((o) => o[1] === '王小明（DZY002）'), '顯示姓名（員編），同名兩個人分開列', opts);
  const before = h.kpi();
  h.person('DZY001');
  ok(same(h.rows(), ['P1', 'P2']), '比員編：同名另一位、說明寫他名字的、單位請款、例行款、缺 sender 的列都不出現', h.rows());
  ok(h.line() === '王小明（DZY001）：2 筆・共 300 元', '待出帳分頁：這位同仁的合計', h.line());
  ok(h.kpi() === before, '摘要四格仍是整個單位', [before, h.kpi()]);
  ok(/data-role="filter-toggle"[^>]*>篩選<span class="rml-fn">1</.test(h.el.innerHTML), '選了人算進「套用中的篩選」');
  h.search('DZY001'); ok(same(h.options().map((o) => o[0]), opts.map((o) => o[0])), '名單不隨搜尋變動');
  h.search(''); h.person('DZY002');
  ok(same(h.rows(), ['P3']) && h.line() === '王小明（DZY002）：1 筆・共 5,000 元', '同名另一位只看到自己的', [h.rows(), h.line()]);
  h.person('');
  ok(h.rows().length === 7 && h.line() === '', '回到全部同仁', h.rows());
  h.unmount();
}

// ── 三個分頁、依月份、匯出 ──
{
  const h = await mount();
  h.person('DZY001');
  await h.tab('paid');
  ok(same(h.rows(), ['X1', 'X2']) && h.line() === '王小明（DZY001）：2 筆・共 33 元', '已匯款分頁：本月合計', [h.rows(), h.line()]);
  ok(same(h.options().filter((o) => o[2]).map((o) => o[0]), ['DZY001']), '換分頁（重讀）後選的人還在', h.options());
  await h.tab('all');
  ok(same(h.rows(), ['P1', 'P2', 'X1', 'X2']) && h.line() === '王小明（DZY001）：待出帳 2 筆 300 元・已匯款 2 筆 33 元', '全部分頁：待出帳與已匯款分開寫', h.line());
  let f = await h.exp();
  ok(f && same(f.ids, ['P1', 'P2', 'X1', 'X2']) && f.name.includes('_王小明（DZY001）_') && h.toasts.includes('只匯出 王小明（DZY001） 目前列出的 4 筆') && /title="只匯出 王小明（DZY001） 目前列出的款項"/.test(h.el.innerHTML), '匯出只含這個人，檔名與提示寫出同仁', [f, h.toasts]);
  await h.tab('paid'); await h.month(LAST);
  ok(same(h.rows(), ['L1']) && h.line() === '王小明（DZY001）：1 筆・共 444 元', '換匯款月份：那個月的小計', [h.rows(), h.line()]);
  h.person('');
  f = await h.exp();
  ok(f && !f.name.includes('王小明'), '全部同仁時檔名照舊', f && f.name);
  h.unmount();
}

// ── 換單位才重設；換人清勾選；一鍵標記只含篩到的列 ──
{
  const h = await mount();
  h.person('DZY001');
  h.unit('ub');
  ok(same(h.rows(), ['Q2']) && h.line() === '王小明（DZY001）：1 筆・共 666 元', '換單位：新單位也有這個人就保留', [h.rows(), h.line()]);
  h.unit('uc');
  ok(same(h.rows(), ['Q3']) && h.line() === '' && h.options().every((o) => !o[2]), '換單位：沒有這個人就回到全部同仁', [h.rows(), h.options()]);
  h.unit('ua');
  ok(h.rows().length === 7, '換回來仍是全部同仁（不偷偷記著）');
  ok(Object.keys(store).join() === 'dzy.remit.unit', '不記進 localStorage', Object.keys(store));
  h.pickAll(); ok(h.checked().length > 2, '準備：全選', h.checked());
  h.person('DZY001');
  ok(h.checked().length === 0, '換人：勾選清掉', h.checked());
  h.pickAll();
  ok(same(h.checked().sort(), ['P1', 'P2']), '全選只含篩到的列', h.checked());
  h.go(); await tick();
  ok(/共 2 筆，合計 NT\$ 300/.test(h.dialogs[0].body.innerHTML), '一鍵標記只含篩到的列', h.dialogs[0].body.innerHTML);
  h.unmount();
}
{
  // 逐月看同一個人：那個月沒有他的款項也保留，不能跳回全部（否則所有人的總額會被看成他的）
  const h = await mount({ rows: [mine('L1', A, 444, paid(LAST)), mine('P4', B, 70), mine('X3', B, 33, paid(THIS)), mine('Q2', A, 666, { unit: 'ub', unit_name: '示範乙店' }), mine('Q3', B, 1, { unit: 'uc', unit_name: '示範丙店' })] });
  await h.tab('paid'); await h.month(LAST);
  h.person('DZY001');
  ok(same(h.rows(), ['L1']) && h.line() === '王小明（DZY001）：1 筆・共 444 元', '準備：只在上個月有紀錄', [h.rows(), h.line()]);
  await h.month(THIS);
  const sel = () => h.options().filter((o) => o[2]).map((o) => o[0]);
  ok(same(sel(), ['DZY001']) && h.options().some((o) => o[1] === '王小明（DZY001）'), '換到沒有他款項的月份：下拉仍選他', h.options());
  ok(h.rows().length === 0 && h.line() === '王小明（DZY001）：0 筆・共 0 元' && h.empty() === `示範甲店 王小明（DZY001） ${Number(THIS.slice(0, 4))} 年 ${Number(THIS.slice(5))} 月沒有已匯款的紀錄。`, '顯示 0 筆・0 元與空白說明，不列別人的款項', [h.rows(), h.line(), h.empty()]);
  ok((await h.exp()) === null && h.toasts.includes('沒有資料可以匯出'), '這時匯出不會匯出別人的', h.toasts);
  await h.tab('all');   // 同一單位重讀
  ok(same(sel(), ['DZY001']) && h.rows().length === 0, '同一單位重讀後也保留', [sel(), h.rows()]);
  h.search('x'); h.search(''); h.group('unit'); h.group('date');
  ok(same(sel(), ['DZY001']), '搜尋、換彙整後仍保留');
  await h.tab('paid'); await h.month(LAST);
  ok(same(h.rows(), ['L1']) && h.line() === '王小明（DZY001）：1 筆・共 444 元', '換回有款項的月份：看得到他那個月的', [h.rows(), h.line()]);
  h.unit('ub');
  ok(same(sel(), ['DZY001']), '換到有他的單位：保留', h.options());
  h.unit('uc');
  ok(sel().length === 0 && h.line() === '' && !h.options().some((o) => o[0] === 'DZY001'), '換到沒有他的單位：回到全部同仁', h.options());
  h.unmount();
}

// ── 空白文字、各單位小計 ──
{
  const h = await mount();
  h.person('DZY002'); await h.tab('paid');
  ok(h.empty() === `示範甲店 王小明（DZY002） ${Number(THIS.slice(0, 4))} 年 ${Number(THIS.slice(5))} 月沒有已匯款的紀錄。` && h.line() === '王小明（DZY002）：0 筆・共 0 元', '查無已匯款：寫出是誰、哪個月', [h.empty(), h.line()]);
  h.search('查無'); ok(h.empty() === '示範甲店 王小明（DZY002）沒有符合「查無」的款項。', '查無搜尋結果：寫出是誰', h.empty());
  h.search(''); await h.tab('pending');
  h.person('DZY001'); h.group('unit');
  const sums = [...h.el.innerHTML.matchAll(/data-usum="([^"]+)"[^>]*>([^<]*)</g)].map((m) => m[2]);
  ok(same([...sums].sort(), ['示範乙店・1 筆・共 666 元', '示範甲店・2 筆・共 300 元'].sort()), '各單位小計套同仁篩選（跟搜尋一樣）', sums);
  h.unmount();
}

// ── 純函式：缺 sender 不報錯 ──
ok(same(peopleOf([null, {}, { self_pay: true }, { self_pay: true, sender: null }, { self_pay: true, sender: {} }, { self_pay: false, sender: A }]), []) && same(peopleOf(undefined), []), 'peopleOf：缺欄位、非代墊的列都略過');
ok(same(peopleOf([{ self_pay: true, sender: { emp: 'DZY009' } }]), [{ emp: 'DZY009', name: 'DZY009', label: 'DZY009（DZY009）' }]), 'peopleOf：沒有姓名用員編');
ok(same(peopleOf([], { emp: 'DZY001', name: '王小明' }).map((p) => p.label), ['王小明（DZY001）']) && peopleOf([{ self_pay: true, sender: A }], { emp: 'DZY001', name: '王小明' }).length === 1 && peopleOf([], null).length === 0, 'peopleOf：目前選的人沒有列也補進名單、不重複');
ok(rowsOfPerson([null, {}, { self_pay: true, sender: null }], 'DZY001').length === 0 && rowsOfPerson([{}], '').length === 1 && rowsOfPerson(undefined, 'x').length === 0, 'rowsOfPerson：缺欄位不報錯、沒選人回全部');

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
