// node test/remit-expense-date.test.mjs —— 匯款清單總單的「費用日期」「請款名稱」兩欄（2027-01-01）
// 五種來源（個人代墊、差旅、單位請款、例行款、手動款）：純函式、CSV、清單列表、手機面板。全部假名假資料。
'use strict';

let passed = 0, failed = 0;
function ok(c, label, extra) { if (c) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); } }

let mobile = false;
globalThis.window = { localStorage: { getItem: () => null, setItem() {} }, matchMedia: () => ({ matches: mobile }) };
globalThis.document = { createElement: () => ({ innerHTML: '', addEventListener() {}, querySelector: () => null }) };

const { expenseDate, payDate, toCsv, CSV_COLUMNS } = await import('../modules/remit/lib.js');
const { mountList } = await import('../modules/remit/views/list.js');
const esc = (s) => String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const tick = () => new Promise((r) => setTimeout(r, 5));

const mk = (id, extra) => Object.assign({ id, unit: 'ua', unit_name: '示範甲店', amount: 1000, state: 'pending', rev: 1, payee: '範例' + id, desc: '名稱' + id, category: '雜支',
  accountants: [], mine: false, self_pay: false, bank: null }, extra);
const ROWS = [
  mk('ADV', { type: 'advance', type_name: '個人代墊', date: '2026-12-01', date_label: '支出日', self_pay: true, own: true }),
  mk('TRV', { type: 'travel', type_name: '差旅', date: '2026-12-02', date_label: '出差日', self_pay: true }),
  mk('UNI', { type: 'unitpay', type_name: '單位請款', date: '2026-12-25', date_label: '希望付款日' }),
  mk('REC', { type: 'recur', kind: 'recur', type_name: '例行款', date: '2026-12-26', date_label: '付款日', extra: true }),
  mk('MAN', { type: 'manual', kind: 'manual', type_name: '手動匯款', date: '2026-12-27', date_label: '付款日', extra: true })
];
const EXP = { ADV: '2026-12-01', TRV: '2026-12-02', UNI: '', REC: '', MAN: '' };

// ── 純函式 ──
for (const r of ROWS) ok(expenseDate(r) === EXP[r.id], `expenseDate ${r.type_name}＝「${EXP[r.id]}」`, expenseDate(r));
ok(ROWS.map(payDate).join() === ',,2026-12-25,2026-12-26,2026-12-27', 'payDate：代墊、差旅沒有付款日；其他三種照原本的日期', ROWS.map(payDate));
ok(expenseDate(mk('X', { date: '', date_label: '支出日' })) === '' && expenseDate(null) === '', '沒有日期、空列回空字串');

// ── CSV ──
{
  const lines = toCsv(ROWS).slice(1).split('\r\n');
  const head = lines[0].split(',');
  ok(head.slice(0, 7).join() === '日期,費用日期,種類,單位,對象,請款名稱,類別', 'CSV：費用日期插在日期後面、說明改叫請款名稱且位置不變', head);
  ok(!head.includes('說明') && head.length === CSV_COLUMNS.length, 'CSV：沒有「說明」欄，欄數＝CSV_COLUMNS');
  ROWS.forEach((r, i) => {
    const c = lines[i + 1].split(',');
    ok(c[0] === r.date && c[1] === EXP[r.id] && c[5] === r.desc, `CSV ${r.type_name}：日期不變、費用日期「${EXP[r.id]}」、請款名稱`, c.slice(0, 6));
  });
}

// ── 清單兩欄與手機面板 ──
{
  const listeners = {}, dialogs = [];
  const el = { innerHTML: '', addEventListener(t, f) { listeners[t] = f; }, removeEventListener() {}, querySelector: (s) => (s === '[data-role="sum"]' ? { set textContent(v) {} } : null) };
  const ctx = { params: {}, fmt: { esc, datetime: String }, ui: { toast() {}, loading() {}, dialog: (o) => { dialogs.push(o); return Promise.resolve(null); } },
    api: { call: async () => ({ ok: true, data: { rows: ROWS, summary: { pending: 5, paid: 0 }, today: '2026-12-23', month: '2026-12' } }) } };
  mountList(el, ctx);
  await tick();
  const html = el.innerHTML;
  const heads = [...html.matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map((m) => m[1]);
  // 2027-01-02 重新設計：第一格是全選框；付款日在前；來源併到請款名稱下面；待出帳分頁沒有狀態欄
  ok(/<tr class="rml-hd"><th class="c-pick"><label class="rml-pk"><input type="checkbox" data-role="pick-all" aria-label="全選 5 筆"/.test(html), '表頭第一格是全選框');
  ok(heads.join('|') === '付款日|費用日期|收款對象與帳戶|請款名稱|金額|', '表頭順序（全選框之後）', heads);
  const rowOf = (id) => new RegExp(`<tr data-role="remit-row" data-id="${id}"[\\s\\S]*?</tr>`).exec(html)[0];
  const cell = (id, cls) => new RegExp(`<td class="[^"]*${cls}[^"]*"[^>]*>([\\s\\S]*?)</td>`).exec(rowOf(id))[1].replace(/<[^>]+>/g, '|').split('|').filter(Boolean);
  const md = (s) => s.slice(5).replace('-', '/');
  const SRC = { REC: '例行款', MAN: '手動新增' };
  for (const r of ROWS) {
    ok(cell(r.id, 'c-exp').join() === (EXP[r.id] ? md(EXP[r.id]) : '—'), `清單 ${r.type_name}：費用日期欄`, cell(r.id, 'c-exp'));
    const want = !EXP[r.id] ? (r.id === 'UNI' ? [md(r.date), '希望付款日'] : [md(r.date)]) : ['—'];
    ok(cell(r.id, 'c-pay').join() === want.join(), `清單 ${r.type_name}：付款日欄`, cell(r.id, 'c-pay'));
    const d = cell(r.id, 'c-desc');
    ok(d[0] === r.desc && d.slice(1).join('') === `${r.category}・${SRC[r.id] || r.type_name}` && cell(r.id, 'c-main').join().indexOf(r.desc) === -1, `清單 ${r.type_name}：請款名稱下面是「類別・來源」，收款對象欄不重複`, [d, cell(r.id, 'c-main')]);
    const msub = cell(r.id, 'c-msub').join();
    ok(msub.indexOf(EXP[r.id] ? `費用 ${EXP[r.id].slice(5).replace('-', '/')}` : `付款 ${r.date.slice(5).replace('-', '/')}`) === 0, `手機一列 ${r.type_name}：寫明是費用或付款日期`, msub);
  }
  ok(cell('ADV', 'c-main').join().indexOf('本人的單') !== -1 && rowOf('ADV').split('本人的單').length === 2, '「本人的單」移到收款對象欄、只出現一次');
  const spans = html.match(/colspan="\d+"/g) || [];
  ok((html.match(/<th[ >]/g) || []).length === 7 && spans.length > 0 && spans.every((x, i) => x === (i % 2 ? 'colspan="1"' : 'colspan="5"')), '段頭：段名占前 5 欄、小計在金額欄、後面 1 欄（共 7 欄）', spans);

  mobile = true;
  for (const r of ROWS) {
    const tr = { getAttribute: () => r.id };
    listeners.click({ target: { closest: (q) => (q === '[data-role="remit-row"]' ? tr : null) } });
    await tick();
    const p = dialogs[dialogs.length - 1].body.innerHTML;
    const kv = (k) => { const m = new RegExp(`<span>${k}</span><span>([^<]*)</span>`).exec(p); return m ? m[1] : null; };
    ok(kv('請款名稱') === r.desc && kv('費用日期') === (EXP[r.id] || '—') && kv(r.id === 'UNI' ? '希望付款日' : '付款日') === (EXP[r.id] ? '—' : r.date),
      `手機面板 ${r.type_name}：請款名稱、費用日期、付款日`, p);
  }
}

// ── 單位請款有費用日期（後端多回 spend_date；2027-01-01）──
{
  const uni = Object.assign(mk('UNI2', { type: 'unitpay', type_name: '單位請款', date: '2026-12-25', date_label: '希望付款日' }), { spend_date: '2026-11-30' });
  ok(expenseDate(uni) === '2026-11-30' && payDate(uni) === '2026-12-25', '單位請款：費用日期＝spend_date，付款日仍是希望付款日', [expenseDate(uni), payDate(uni)]);
  const c = toCsv([uni]).slice(1).split('\r\n')[1].split(',');
  ok(c[0] === '2026-12-25' && c[1] === '2026-11-30', 'CSV：日期不變、費用日期有值', c.slice(0, 2));
  mobile = false;
  const el = { innerHTML: '', addEventListener() {}, removeEventListener() {}, querySelector: (s) => (s === '[data-role="sum"]' ? { set textContent(v) {} } : null) };
  mountList(el, { params: {}, fmt: { esc, datetime: String }, ui: { toast() {}, loading() {} }, api: { call: async () => ({ ok: true, data: { rows: [uni], summary: { pending: 1, paid: 0 }, today: '2026-12-23', month: '2026-12' } }) } });
  await tick();
  const txt = (cls) => new RegExp(`<td class="[^"]*${cls}[^"]*"[^>]*>([\\s\\S]*?)</td>`).exec(el.innerHTML)[1].replace(/<[^>]+>/g, '');
  ok(txt('c-exp') === '11/30' && txt('c-pay') === '12/25希望付款日' && /title="2026-11-30"/.test(el.innerHTML) && /title="2026-12-25"/.test(el.innerHTML), '清單：兩欄各自的日期（畫面 MM/DD、完整日期在 title）', [txt('c-exp'), txt('c-pay')]);
  ok(txt('c-msub').indexOf('費用 11/30・付款 12/25・') === 0, '手機一列：費用與付款日期都看得到', txt('c-msub'));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
