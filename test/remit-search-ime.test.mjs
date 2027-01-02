// node test/remit-search-ime.test.mjs —— 匯款清單三個分頁的搜尋框：注音組字中不重畫（重畫會換掉輸入框、打斷組字）。假名假資料。
'use strict';

let passed = 0, failed = 0;
function ok(c, label, extra) { if (c) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); } }
process.on('unhandledRejection', (e) => ok(false, '有沒接住的例外：' + (e && e.message)));

globalThis.window = { localStorage: { getItem: () => null, setItem() {} } };
const csvs = [], onDoc = {};
globalThis.Blob = class { constructor(parts) { this.text = parts.join(''); } };
URL.createObjectURL = (b) => { csvs.push(b.text); return 'blob:x'; };
URL.revokeObjectURL = () => {};
globalThis.document = { activeElement: null, body: { appendChild() {} }, createElement: () => ({ innerHTML: '', click() {}, remove() {}, querySelector: () => null }),
  addEventListener(t, f) { (onDoc[t] = onDoc[t] || new Set()).add(f); }, removeEventListener(t, f) { if (onDoc[t]) onDoc[t].delete(f); } };
const docEmit = (type, target) => (onDoc[type] || []).forEach((f) => f({ type, target }));
const DOC = ['mousedown', 'mouseup', 'pointerup', 'pointercancel', 'dragend', 'contextmenu', 'keydown', 'change', 'focusout'];
const docCount = () => DOC.reduce((n, t) => n + (onDoc[t] ? onDoc[t].size : 0), 0);

const { mountList } = await import('../modules/remit/views/list.js');
const { mountRecur } = await import('../modules/remit/views/recur.js');
const { mountVendors } = await import('../modules/remit/views/vendors.js');
const esc = (s) => String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const tick = () => new Promise((r) => setTimeout(r, 10));

/** 假容器：每次寫 innerHTML 就產生一個新的搜尋框物件（跟瀏覽器一樣）；事件只有發在「還掛著的」元素上才收得到 */
function fakeEl() {
  let html = '', inp = null;
  const on = {};
  return {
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
    querySelectorAll: () => [],
    emit(type, target, extra) { (on[type] || []).forEach((f) => f(Object.assign({ type, target }, extra))); },
    box: () => inp,
    count: (types) => types.reduce((n, t) => n + (on[t] ? on[t].size : 0), 0)
  };
}

const NAMES = ['呂家豪', '王小明'];
const VIEWS = [
  { name: '匯款清單', mount: mountList, rowRole: 'remit-row', listAction: 'apvRemitList',
    data: (names) => ({ rows: names.map((n, i) => ({ id: 'R' + i, unit: 'ua', unit_name: '示範甲店', rev: 1, state: 'pending', amount: 100, date: '2099-12-25', type: 'unitpay', type_name: '單位請款', payee: n, desc: '說明', accountants: [], self_pay: true })), summary: { pending: names.length, paid: 0 } }),
    reload: (el) => el.emit('change', { getAttribute: (k) => (k === 'data-role' ? 'month' : null), value: '2026-12' }) },
  { name: '例行款', mount: mountRecur, rowRole: 'recur-row', listAction: 'apvRecurList',
    data: (names) => ({ month: '2027-01', can_add: true, rules: names.map((n, i) => ({ id: 'R' + i, payee: n, desc: '房租', unit_name: '示範甲店', category_name: '租金', pay_day: 5, amount: 100, amount_mode: 'fixed', active: true, can_manage: true, this_month: { state: 'pending' } })) }),
    reload: (el) => clickToggle(el, 'R0') },
  { name: '廠商帳戶', mount: mountVendors, rowRole: 'vendor-row', listAction: 'apvVendorList',
    data: (names) => ({ vendors: names.map((n, i) => ({ id: 'R' + i, name: n, active: true, log: [] })) }),
    reload: (el) => clickToggle(el, 'R0') }
];
function clickToggle(el, id) {
  const b = { getAttribute: (k) => ({ 'data-act': 'toggle', 'data-id': id }[k] || null) };
  el.emit('click', { closest: (q) => (q === '[data-act]' ? b : null) });
}

for (const v of VIEWS) {
  const el = fakeEl();
  let names = NAMES, hold = null;
  const dialogs = [];
  const unmount = v.mount(el, { params: {}, fmt: { esc, datetime: String }, ui: { toast() {}, loading() {}, dialog: async (o) => { dialogs.push(o.title); return o.title === '標記已匯款' ? null : 'ok'; } },
    api: { call: async (mod, action) => {
      if (action !== v.listAction) return { ok: true };
      if (hold) await hold.promise;
      return { ok: true, data: v.data(names) };
    } } });
  await tick();
  const T = (label) => `${v.name}：${label}`;
  const shown = (n) => el.innerHTML.includes(`>${n}<`);
  const rows = () => (el.innerHTML.match(new RegExp(`data-role="${v.rowRole}"`, 'g')) || []).length;
  const type = (box, value, isComposing) => { box.value = value; box.selectionStart = value.length; if (box === el.box()) el.emit('input', box, { isComposing }); };
  const start = (box) => el.emit('compositionstart', box);
  const end = (box) => { if (box === el.box()) el.emit('compositionend', box); };
  const compose = () => { const box = el.box(); box.focus(); start(box); ['ㄌ', 'ㄌㄩˇ', 'ㄌㄩˇㄐㄧㄚ', 'ㄌㄩˇㄐㄧㄚ ㄏㄠˊ'].forEach((s) => type(box, s, true)); return box; };
  const done = (label) => {
    ok(rows() === 1 && shown('呂家豪') && !shown('王小明'), T(label + '：過濾到呂家豪'), rows());
    ok(el.box() && el.box().value === '呂家豪' && document.activeElement === el.box() && el.box().selectionStart === 3, T(label + '：字沒掉、焦點與游標在'), el.box() && [el.box().value, el.box().selectionStart, document.activeElement === el.box()]);
  };
  const clear = () => { type(el.box(), '', false); };

  ok(rows() === 2, T('一開始兩列'), rows());
  // 順序一（Chrome、Safari）：最後一個 input 在 compositionend 之前
  let box = compose();
  ok(el.box() === box && rows() === 2, T('組字中輸入框沒被換掉、不過濾'));
  type(box, '呂家豪', true); end(box); await tick();
  done('input 後 compositionend');
  clear();
  ok(rows() === 2, T('清除立刻恢復'), rows());
  // 順序二（Firefox、部分 Safari）：compositionend 在最後一個 input 之前
  box = compose();
  box.value = '呂家豪'; box.selectionStart = 3; end(box); type(box, '呂家豪', false); await tick();
  done('compositionend 後 input');
  clear();
  // 最後一個 input 在 compositionend 之前、而且 isComposing 已是 false
  box = compose();
  type(box, '', false);
  ok(el.box() === box, T('組字還沒結束，isComposing=false 的 input 也不換掉輸入框'));
  type(box, '呂家豪', false); end(box); await tick();
  done('input(isComposing=false) 後 compositionend');
  clear();
  // 一般打字、貼上、刪除：立刻過濾
  type(el.box(), '王', false);
  ok(rows() === 1 && shown('王小明') && document.activeElement === el.box(), T('一般輸入立刻過濾'), rows());
  clear();
  // 組字途中清單剛好讀回來：先不畫，選完字再補畫
  hold = {}; hold.promise = new Promise((r) => { hold.go = r; });
  names = NAMES.concat('呂家豪二號');
  v.reload(el);
  await tick();
  box = compose();
  hold.go(); await tick();
  ok(el.box() === box && box.value === 'ㄌㄩˇㄐㄧㄚ ㄏㄠˊ', T('組字中讀回資料：輸入框沒被換掉'));
  type(box, '呂家豪', true); end(box); await tick();
  ok(rows() === 2 && shown('呂家豪二號') && el.box().value === '呂家豪' && document.activeElement === el.box(), T('選完字後補畫新資料'), rows());
  hold = null;
  names = NAMES; v.reload(el); await tick(); clear();

  // ── 點別的控制項讓組字結束：重畫不能趕在那一下 click 之前 ──
  const other = { closest: () => null };                          // 被按的按鈕
  const select = { closest: (q) => (q === 'select' ? select : null) };
  const commit = (b) => { type(b, '呂家豪', true); end(b); };
  const click = (attrs, sel = '[data-act]') => { const n = { getAttribute: (k) => (k in attrs ? attrs[k] : null) }; el.emit('click', { closest: (q) => (q === sel ? n : null) }); };
  for (const [label, order] of [['mousedown 後 compositionend', 0], ['compositionend 後 mousedown', 1]]) {
    clear(); box = compose();
    if (order === 0) { docEmit('mousedown', other); commit(box); } else { commit(box); docEmit('mousedown', other); }
    document.activeElement = other;
    await tick();
    ok(el.box() === box && rows() === 2, T(label + '：按著的時候不重畫'));
    docEmit('pointerup', other); docEmit('mouseup', other);
    ok(el.box() === box, T(label + '：放開當下 click 還沒處理，仍不重畫'));
    await tick();
    ok(el.box() !== box && rows() === 1 && shown('呂家豪') && document.activeElement === other, T(label + '：之後補畫，焦點不搶回搜尋框'), rows());
  }
  for (const release of ['dragend', 'pointercancel', 'contextmenu', 'keydown']) {
    clear(); box = compose(); docEmit('mousedown', other); commit(box); await tick();
    docEmit(release, other); await tick();
    ok(el.box() !== box && rows() === 1, T(`沒有 click（${release}）也會補畫`), rows());
  }
  // 下拉：按開期間不重畫（會把它關掉）；選了或離開下拉才畫
  for (const release of ['change', 'focusout']) {
    clear(); box = compose(); docEmit('mousedown', select); commit(box); docEmit('mouseup', select); await tick();
    ok(el.box() === box && rows() === 2, T(`下拉按開中不重畫（之後 ${release}）`), rows());
    docEmit(release, select); await tick();
    ok(el.box() !== box && rows() === 1, T(`下拉 ${release} 後補畫`), rows());
  }
  // 重畫延後期間點到被濾掉的列：不生效；看得到的列照常
  const hidden = 'R1', seen = 'R0';
  const act = v.mount === mountList ? 'mark' : 'toggle';
  clear(); box = compose(); docEmit('mousedown', other); commit(box);
  let before = dialogs.length;
  click({ 'data-act': act, 'data-id': hidden });
  ok(dialogs.length === before, T('被濾掉的列按動作不生效'), dialogs.slice(before));
  if (v.mount === mountList) {
    const pick = (id) => el.emit('change', { checked: true, getAttribute: (k) => ({ 'data-role': 'pick', 'data-id': id }[k] || null) });
    const n = csvs.length; click({ 'data-act': 'export' });
    ok(csvs.length === n + 1 && csvs[n].includes('呂家豪') && !csvs[n].includes('王小明'), T('這時匯出＝過濾後的列'), csvs[n]);
    pick(hidden); ok(!/data-batch="go"/.test(el.innerHTML), T('被濾掉的列勾不到'));
    clear(); box = compose(); docEmit('mousedown', other); commit(box);
    pick(seen); ok(/data-batch="go"/.test(el.innerHTML) && rows() === 1, T('看得到的列照常勾得到、清單已過濾'), rows());
  }
  clear(); box = compose(); docEmit('mousedown', other); commit(box);
  before = dialogs.length;
  click({ 'data-act': act, 'data-id': seen });
  ok(dialogs.length === before + 1, T('看得到的列第一下就生效'), dialogs.slice(before));
  docEmit('mouseup', other); await tick();
  // 重畫還排著就離開頁面
  clear(); await tick(); box = compose(); commit(box);
  unmount();
  await tick();
  ok(el.box() === box, T('離開頁面後不再補畫'));
  ok(el.count(['input', 'compositionstart', 'compositionend']) === 0 && docCount() === 0, T('離開頁面監聽都移除'), [el.count(['input', 'compositionstart', 'compositionend']), docCount()]);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
