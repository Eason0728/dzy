// node test/clock-search-ime.test.mjs —— 「我的單位」搜尋框：注音組字中不重畫（重畫會換掉輸入框、打斷組字）。假名假資料。
'use strict';

let passed = 0, failed = 0;
function ok(c, label, extra) { if (c) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); } }
process.on('unhandledRejection', (e) => ok(false, '有沒接住的例外：' + (e && e.message)));

// 記下還沒跑、也沒取消的計時器
const live = new Set();
const realSet = globalThis.setTimeout, realClear = globalThis.clearTimeout;
globalThis.setTimeout = (f, ms) => { const id = realSet(() => { live.delete(id); f(); }, ms); live.add(id); return id; };
globalThis.clearTimeout = (id) => { live.delete(id); realClear(id); };

/** 監聽表：同一型別可掛多個；n() 數目前掛著幾個 */
function hub() {
  const on = {};
  return {
    add(t, f) { (on[t] = on[t] || new Set()).add(f); },
    del(t, f) { if (on[t]) on[t].delete(f); },
    emit(type, target, extra) { Array.from(on[type] || []).forEach((f) => f(Object.assign({ type, target }, extra))); },
    n: () => Object.values(on).reduce((n, s) => n + s.size, 0)
  };
}
const docHub = hub(), winHub = hub();
globalThis.window = { innerHeight: 800, addEventListener: winHub.add, removeEventListener: winHub.del };
globalThis.document = { activeElement: null, addEventListener: docHub.add, removeEventListener: docHub.del, querySelector: () => null,
  createElement: () => ({ innerHTML: '', querySelector: () => null, querySelectorAll: () => [] }) };

const { mountTeam } = await import('../modules/staff-shared/clock-ui.js');
const tick = () => new Promise((r) => setTimeout(r, 10));

const node = (tag, attrs) => ({ tagName: tag.toUpperCase(), getAttribute: (k) => (k in attrs ? attrs[k] : null), hasAttribute: (k) => k in attrs,
  focus() { document.activeElement = this; }, closest(s) { return s === tag ? this : null; } });

/** 假容器：每次寫 innerHTML 就產生一個新的搜尋框物件（跟瀏覽器一樣）；事件只有發在「還掛著的」元素上才收得到 */
function fakeEl() {
  const h = hub();
  let html = '', inp = null;
  const made = new Set();
  return {
    get innerHTML() { return html; },
    set innerHTML(v) {
      html = v;
      const m = /<input class="me-search"[^>]* value="([^"]*)"/.exec(v);
      inp = m ? Object.assign(node('input', { 'data-role': 'team-search' }), { value: m[1], selectionStart: m[1].length, setSelectionRange(a) { this.selectionStart = a; } }) : null;
      made.clear();
    },
    addEventListener: h.add, removeEventListener: h.del, emit: h.emit, listeners: h.n,
    contains: (a) => a === inp || made.has(a),
    querySelector(s) {
      if (s === '[data-role="team-search"]') return inp;
      const m = /^button\[([\w-]+)="([^"]*)"\]$/.exec(s);
      if (!m || !html.includes(`${m[1]}="${m[2]}"`)) return null;
      const b = node('button', { [m[1]]: m[2] }); made.add(b); return b;
    },
    button(k, v) { return this.querySelector(`button[${k}="${v}"]`); },
    box: () => inp
  };
}

const person = (i, name, extra) => Object.assign({ emp_no: 'DZY90' + i, name, status: 'active', unit: 'ua', unit_name: '示範甲店', title_name: '正職', clocks: [], clock_total: 1 }, extra);
const BASE = [person(1, '呂家豪'), person(2, '王小明', { last_day: '2099-12-31', can_cancel_leave: true })];
let people = BASE, hold = null;
const ctx = {
  params: {},
  ui: { toast() {}, loading() {}, confirm: async () => true, dialog: async () => null },
  api: { call: async (mod, action) => {
    if (action === 'staffUnitList') { if (hold) await hold.promise; return { ok: true, data: { people, unit: 'ua', unit_name: '示範甲店', units: [{ code: 'ua', name: '示範甲店' }, { code: 'ub', name: '示範乙店' }] } }; }
    return { ok: true, data: action === 'orgOptions' ? { brands: [], units: [], depts: [], titles: [] } : {} };
  } }
};

const el = fakeEl();
const stop = mountTeam(el, { ctx, mod: 'me', viewer: { isHq: false, isLead: true } });
await tick();

const rows = () => (el.innerHTML.match(/data-role="team-row"/g) || []).length;
const shown = (n) => el.innerHTML.includes(`>${n}<`);
const type = (box, value, isComposing) => { box.value = value; box.selectionStart = value.length; if (box === el.box()) el.emit('input', box, { isComposing }); };
const end = (box) => { if (box === el.box()) el.emit('compositionend', box); };
const compose = () => { const box = el.box(); box.focus(); el.emit('compositionstart', box); ['ㄌ', 'ㄌㄩˇ', 'ㄌㄩˇㄐㄧㄚ', 'ㄌㄩˇㄐㄧㄚ ㄏㄠˊ'].forEach((s) => type(box, s, true)); return box; };
const clear = () => type(el.box(), '', false);
const click = (attrs) => el.emit('click', { closest: (q) => (q === '[data-act]' ? node('button', attrs) : null) });
const done = (label) => {
  ok(rows() === 1 && shown('呂家豪') && !shown('王小明'), label + '：過濾到呂家豪', rows());
  ok(el.box().value === '呂家豪' && document.activeElement === el.box() && el.box().selectionStart === 3, label + '：字沒掉、焦點與游標在', [el.box().value, el.box().selectionStart, document.activeElement === el.box()]);
};

ok(rows() === 2, '一開始兩列', rows());
// 順序一（Chrome）：最後一個 input 在 compositionend 之前
let box = compose();
ok(el.box() === box && rows() === 2, '組字中輸入框沒被換掉、不過濾');
type(box, '呂家豪', true); end(box); await tick();
done('input 後 compositionend');
clear();
ok(rows() === 2, '清除立刻恢復', rows());
// 順序二（Safari／Firefox）：compositionend 在最後一個 input 之前
box = compose();
box.value = '呂家豪'; box.selectionStart = 3; end(box); type(box, '呂家豪', false); await tick();
done('compositionend 後 input');
const after = el.box(); await tick();
ok(el.box() === after, '只補畫一次');
clear();
// 最後一個 input 在 compositionend 之前、而且 isComposing 已是 false
box = compose();
type(box, '呂家豪', false);
ok(el.box() === box && rows() === 2, '組字還沒結束，isComposing=false 的 input 也不重畫');
end(box); await tick();
done('input(isComposing=false) 後 compositionend');
clear();
// 一般打字、員編、貼上、刪字：立刻過濾
for (const [v, n, label] of [['王', 1, '中文貼上'], ['dzy901', 1, '員編'], ['DZY90', 2, '刪一個字'], ['zz', 0, '沒有符合']]) {
  el.box().focus(); type(el.box(), v, false);
  ok(rows() === n && el.box().value === v && document.activeElement === el.box(), `一般輸入立刻過濾（${label}）`, rows());
}
{ // 在字中間改：游標留在原位，不跳到最後
  const b = el.box(); b.focus(); b.value = 'DZY901'; b.selectionStart = 2; el.emit('input', b, { isComposing: false });
  ok(el.box() !== b && el.box().selectionStart === 2, '重畫後游標留在原位', el.box().selectionStart);
}
clear();

// ── 組字途中別的事情要重畫 ──
// 背景讀取：撤銷離職後重讀名單，讀回來時正在打字
hold = {}; hold.promise = new Promise((r) => { hold.go = r; });
click({ 'data-act': 'leave-cancel', 'data-emp': 'DZY902' });
await tick();
people = BASE.concat(person(3, '呂家豪二號'));
box = compose();
hold.go(); await tick();
ok(el.box() === box && box.value === 'ㄌㄩˇㄐㄧㄚ ㄏㄠˊ', '組字中讀回資料：輸入框沒被換掉');
type(box, '呂家豪', true); end(box); await tick();
ok(rows() === 2 && shown('呂家豪二號') && el.box().value === '呂家豪' && document.activeElement === el.box(), '選完字後補畫新資料', rows());
hold = null; people = BASE; clear();
// 名單換回兩位（重新讀一次）
el.emit('change', Object.assign(node('select', { 'data-role': 'unit-switch' }), { value: 'ua' })); await tick();
ok(rows() === 2, '重讀回兩位', rows());
// 「⋯」選單開著時按 Esc
click({ 'data-act': 'row-menu', 'data-emp': 'DZY901' });
box = compose(); docHub.emit('keydown', box, { key: 'Escape' });
ok(el.box() === box, '組字中按 Esc：不重畫');
type(box, '呂家豪', true); end(box); await tick();
ok(!/data-role="team-menu"/.test(el.innerHTML) && rows() === 1, '選完字後選單收起、清單過濾');

// ── 點別的控制項讓組字結束：重畫不能趕在那一下 click 之前 ──
const other = { closest: () => null };
const select = { closest: (s) => (s === 'select' ? select : null) };
const commit = (b) => { type(b, '呂家豪', true); end(b); };
for (const [label, order] of [['mousedown 後 compositionend', 0], ['compositionend 後 mousedown', 1]]) {
  clear(); box = compose();
  if (order === 0) { docHub.emit('mousedown', other); commit(box); } else { commit(box); docHub.emit('mousedown', other); }
  await tick();
  ok(el.box() === box && rows() === 2, label + '：按著的時候不重畫');
  docHub.emit('pointerup', other); docHub.emit('mouseup', other);
  ok(el.box() === box, label + '：放開當下 click 還沒處理，仍不重畫');
  click({ 'data-act': 'row-menu', 'data-emp': 'DZY901' });
  ok(/data-role="team-menu" data-emp="DZY901"/.test(el.innerHTML) && rows() === 1, label + '：第一下點「⋯」就打開', rows());
  const drawn = el.box(); await tick();
  ok(el.box() === drawn, label + '：click 已經畫過，不再多畫一次');
  click({ 'data-act': 'row-menu', 'data-emp': 'DZY901' });
}
for (const release of ['mouseup', 'dragend', 'pointercancel', 'contextmenu', 'keydown']) {
  clear(); box = compose(); docHub.emit('mousedown', other); commit(box); await tick();
  docHub.emit(release, other); await tick();
  ok(el.box() !== box && rows() === 1, `沒有 click（${release}）也會補畫`, rows());
}
for (const release of ['change', 'focusout']) {
  clear(); box = compose(); docHub.emit('mousedown', select); commit(box); docHub.emit('mouseup', select); await tick();
  ok(el.box() === box && rows() === 2, `下拉按開中不重畫（之後 ${release}）`, rows());
  docHub.emit(release, select); await tick();
  ok(el.box() !== box && rows() === 1, `下拉 ${release} 後補畫`, rows());
}
// Tab 移到別的按鈕結束組字：焦點留在那顆
clear(); box = compose(); commit(box); el.button('data-seg', 'left').focus(); await tick();
ok(rows() === 1 && document.activeElement.getAttribute('data-seg') === 'left' && el.contains(document.activeElement), '焦點移到別的按鈕：重畫後留在那顆，不搶回搜尋框');

// 重畫還排著就離開頁面
clear(); await tick(); box = compose(); commit(box);
stop();
ok(live.size === 0, '離開頁面沒有殘留計時器', live.size);
await tick();
ok(el.box() === box, '離開頁面後不再補畫');
ok(el.listeners() === 0 && docHub.n() === 0 && winHub.n() === 0, '離開頁面監聽都移除', [el.listeners(), docHub.n(), winHub.n()]);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
