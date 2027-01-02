// node test/remit-person-ime.test.mjs —— 匯款清單「同仁」下拉與搜尋框（注音組字）一起用（2027-01-02 兩包合併）。假名假資料。
'use strict';

let passed = 0, failed = 0;
function ok(c, label, extra) { if (c) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); } }
process.on('unhandledRejection', (e) => ok(false, '有沒接住的例外：' + (e && e.message)));

const { taipeiToday } = await import('../modules/remit/lib.js');
const TODAY = taipeiToday();
const csvs = [], onDoc = {};
globalThis.window = { localStorage: { getItem: () => 'ua', setItem() {} } };
globalThis.Blob = class { constructor(parts) { this.text = parts.join(''); } };
URL.createObjectURL = (b) => { csvs.push(b.text); return 'blob:x'; };
URL.revokeObjectURL = () => {};
globalThis.document = { activeElement: null, body: { appendChild() {} },
  createElement: () => ({ innerHTML: '', click() {}, remove() {}, querySelector: (s) => ({ value: /-pd$/.test(s) ? TODAY : '', textContent: '' }) }),
  addEventListener(t, f) { (onDoc[t] = onDoc[t] || new Set()).add(f); }, removeEventListener(t, f) { if (onDoc[t]) onDoc[t].delete(f); } };
const docEmit = (type, target) => (onDoc[type] || []).forEach((f) => f({ type, target }));

const { mountList } = await import('../modules/remit/views/list.js');
const esc = (s) => String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const tick = () => new Promise((r) => setTimeout(r, 10));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const A = { emp: 'DZY001', name: '王小明' }, B = { emp: 'DZY003', name: '陳大文' };
const row = (id, sender, amount, desc) => ({ id, unit: 'ua', unit_name: '示範甲店', type: 'advance', type_name: '個人代墊', amount, state: 'pending', rev: 1, date: '2026-12-25', date_label: '支出日',
  payee: `${sender.name}（${sender.emp}）`, sender, self_pay: true, bank: null, desc, category: '其他', accountants: [], mine: false });
const ROWS = [row('P1', A, 100, '呂家豪的紙箱'), row('P2', A, 200, '文具'), row('P3', B, 5000, '呂家豪的紙箱'), row('P4', B, 70, '文具')];

/** 每次寫 innerHTML 就換一個新的搜尋框（跟瀏覽器一樣） */
async function mount() {
  let html = '', inp = null;
  const on = {}, dialogs = [], marks = [], toasts = [];
  const el = {
    get innerHTML() { return html; },
    set innerHTML(v) {
      html = v;
      const m = /<input class="rmx-search" id="([^"]+)"[^>]* value="([^"]*)"/.exec(v);
      inp = m ? { id: m[1], value: m[2], selectionStart: m[2].length, getAttribute: (k) => (k === 'data-role' ? 'q' : null),
        focus() { document.activeElement = this; }, setSelectionRange(a) { this.selectionStart = a; } } : null;
    },
    addEventListener(t, f) { (on[t] = on[t] || new Set()).add(f); },
    removeEventListener(t, f) { if (on[t]) on[t].delete(f); },
    querySelector: (s) => (inp && s === '#' + inp.id ? inp : null),
    querySelectorAll: () => []
  };
  const emit = (type, target, extra) => (on[type] || []).forEach((f) => f(Object.assign({ type, target }, extra)));
  const unmount = mountList(el, { params: {}, fmt: { esc, datetime: String },
    ui: { toast: (m) => toasts.push(m), loading() {}, dialog: (o) => { dialogs.push(o); const p = Promise.resolve(o.title === '一鍵標記已匯款' ? 'ok' : null); p.close = () => {}; return p; } },
    api: { call: async (mod, action, payload) => {
      if (action === 'apvRemitMark') { marks.push(payload.id); return { ok: true, data: { status: 'done' } }; }
      return { ok: true, data: { rows: ROWS.map((r) => ({ ...r })), summary: { pending: ROWS.length, paid: 0 }, today: TODAY, month: TODAY.slice(0, 7) } };
    } } });
  await tick();
  const node = (attrs, extra) => Object.assign({ getAttribute: (k) => (k in attrs ? attrs[k] : null) }, extra || {});
  const hit = (sel, n) => ({ closest: (k) => (k === sel ? n : null) });
  const select = { closest: (q) => (q === 'select' ? select : null), getAttribute: (k) => (k === 'data-role' ? 'person' : null), value: '' };
  const h = {
    el, dialogs, marks, toasts, unmount,
    box: () => inp,
    type: (value) => { inp.value = value; inp.selectionStart = value.length; emit('input', inp, { isComposing: false }); },
    compose: (value) => { inp.focus(); emit('compositionstart', inp); inp.value = value; inp.selectionStart = value.length; emit('input', inp, { isComposing: true }); return inp; },
    end: (box) => emit('compositionend', box),
    person: (emp) => { select.value = emp; emit('change', select); },
    /** 瀏覽器的順序：按下下拉 → 組字結束 → 放開 → 選了（document 先收到 change，才到畫面） */
    pickWhileComposing: async (box, emp) => {
      docEmit('mousedown', select); emit('compositionend', box); docEmit('mouseup', select); await tick();
      const held = inp === box;   // 下拉按開中沒有重畫
      select.value = emp; docEmit('change', select); emit('change', select); await tick();
      return held;
    },
    pickAll: () => emit('change', node({ 'data-role': 'pick-all' }, { checked: true })),
    go: async () => { emit('click', hit('[data-batch]', {})); await tick(); },
    exp: () => { const n = csvs.length; emit('click', hit('[data-act]', node({ 'data-act': 'export' }))); return csvs.length > n ? csvs[csvs.length - 1].split('\r\n').slice(1).filter(Boolean).map((l) => l.split(',')[15]).sort() : null; },
    rows: () => [...html.matchAll(/data-role="remit-row" data-id="([^"]+)"/g)].map((m) => m[1]).sort(),
    checked: () => [...html.matchAll(/data-role="pick" data-id="([^"]+)" checked/g)].map((m) => m[1]).sort(),
    sum: () => (/data-role="person-sum">([^<]*)</.exec(html) || ['', ''])[1],
    who: () => (/<option value="([^"]*)" selected>/.exec((/data-role="person"[^>]*>(.*?)<\/select>/.exec(html) || ['', ''])[1]) || ['', ''])[1]
  };
  return h;
}

// ── 組字中點同仁下拉 ──
{
  const h = await mount();
  const box = h.compose('呂');
  const held = await h.pickWhileComposing(box, 'DZY001');
  ok(held, '組字中按開同仁下拉：按開期間不重畫（不會把下拉關掉）');
  ok(h.who() === 'DZY001' && h.box().value === '呂' && same(h.rows(), ['P1']), '選了人：下拉、組好的字都在，清單兩個條件都符合', [h.who(), h.box().value, h.rows()]);
  h.unmount();
}

// ── 選了同仁再打注音：合計、勾選、匯出、一鍵標記都只含兩個條件都符合的列 ──
{
  const h = await mount();
  h.person('DZY001');
  h.pickAll();
  ok(same(h.checked(), ['P1', 'P2']), '準備：選了同仁後全選', h.checked());
  const box = h.compose('ㄌㄩˇ');
  ok(h.box() === box && same(h.rows(), ['P1', 'P2']), '組字中不重畫');
  box.value = '呂'; h.end(box); await tick();
  ok(h.who() === 'DZY001' && same(h.rows(), ['P1']) && h.sum() === '王小明（DZY001）：1 筆・共 100 元', '選完字：清單與合計只含兩個條件都符合的列', [h.rows(), h.sum()]);
  ok(h.checked().length === 0, '搜尋條件變了，勾選清掉', h.checked());
  ok(same(h.exp(), ['P1']), '匯出只含兩個條件都符合的列');
  h.pickAll();
  ok(same(h.checked(), ['P1']), '全選只含兩個條件都符合的列', h.checked());
  await h.go();
  ok(same(h.marks, ['P1']), '一鍵標記只送兩個條件都符合的列', h.marks);
  h.unmount();
}

// ── 組字中換同仁（畫面還沒重畫）：不會標到看不見的單 ──
{
  const h = await mount();
  h.person('DZY001');
  h.pickAll();
  h.compose('呂');
  h.person('DZY003');   // 沒有 compositionend：重畫被延後，畫面還是王小明那兩列
  ok(same(h.checked(), ['P1', 'P2']), '準備：畫面還停在換人前', h.checked());
  await h.go();
  ok(h.marks.length === 0 && h.toasts.includes('請先勾選要標記的款項') && !h.dialogs.some((d) => d.title === '一鍵標記已匯款'), '換人前勾的單不會被標到', [h.marks, h.toasts]);
  ok(same(h.exp(), ['P3', 'P4']), '這時匯出只照目前選的人', csvs[csvs.length - 1]);
  h.end(h.box()); await tick();
  ok(h.who() === 'DZY003' && same(h.rows(), ['P3']) && h.checked().length === 0, '選完字後補畫：新的人＋搜尋字，沒有殘留勾選', [h.who(), h.rows(), h.checked()]);
  h.unmount();
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
