// node test/remit-unit-select.test.mjs —— 匯款清單「單位下拉選單」（2026-12-08 主管：每個單位的匯款清單不混在一起）
// 前半：lib.js 純函式；後半：用最小的假 DOM 真的掛載 views/list.js，看下拉選單、清單、合計。
'use strict';

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { unitsOf, pickUnit, rowsOfUnit, UNIT_KEY } from '../modules/remit/lib.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let passed = 0, failed = 0;
function ok(c, label, extra) { if (c) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); } }

const mk = (id, unit, unit_name, amount, state, extra) => Object.assign({ id, unit, unit_name, amount, state, rev: 1, date: '2026-12-10', date_label: '支出日', type_name: '單位請款', category: '其他', payee: '廠商' + id, desc: '款' + id,
  accountants: [], mine: false, self_pay: false, bank: { bank_code: '004', bank_name: '臺銀', branch: '', acct_name: 'x', acct_no: '012345' }, paid: state === 'paid' ? { date: '2026-12-05', by_name: '會計' } : undefined }, extra || {});
const A1 = mk('A1', 'ua', '新竹光復', 1000, 'pending'), A2 = mk('A2', 'ua', '新竹光復', 2500, 'pending'), A3 = mk('A3', 'ua', '新竹光復', 400, 'paid');
const B1 = mk('B1', 'ub', '央廚', 70000, 'pending'), B2 = mk('B2', 'ub', '央廚', 9000, 'paid');
const C1 = mk('C1', 'uc', '總部', 5, 'paid');

// ── 純函式 ──
const us = unitsOf([A1, B1, A2, A3, B2]);
ok(us.length === 2 && us.map((u) => u.unit_name).join() === '央廚,新竹光復' && us.find((u) => u.unit === 'ua').pending === 2 && us.find((u) => u.unit === 'ub').pending === 1, 'unitsOf：只列列裡有的單位、依名稱排序、各自的待出帳筆數', us);
ok(unitsOf([A1], [{ unit: 'ub', unit_name: '央廚' }]).map((u) => u.unit + ':' + u.pending).join() === 'ub:0,ua:1', 'unitsOf：先前讀過的單位換月份後仍在選單（待出帳 0）');
ok(unitsOf([]).length === 0 && unitsOf(null).length === 0, 'unitsOf：沒有列就沒有單位（不會憑空多出單位）');
ok(rowsOfUnit([A1, B1, A3], 'ua').map((r) => r.id).join() === 'A1,A3' && rowsOfUnit([A1, B1], '').length === 0, 'rowsOfUnit：只留該單位；單位空字串什麼都不列（沒有「全部」）');
ok(pickUnit(unitsOf([C1, B1, A3]), '') === 'ub', 'pickUnit：預設第一個有待出帳的單位（總部、新竹光復只有已匯款 → 選央廚）');
ok(pickUnit(unitsOf([C1, A3]), '') === unitsOf([C1, A3])[0].unit, 'pickUnit：沒有任何待出帳 → 選單第一個');
ok(pickUnit(unitsOf([A1, B1]), 'ub') === 'ub' && pickUnit(unitsOf([A1, B1]), 'zzz') === 'ub', 'pickUnit：記住的單位還在就用它；不在了（或沒權限看到）退回預設');
ok(pickUnit([], 'ua') === '', 'pickUnit：沒有單位回空字串');

// ── 假 DOM 掛載 views/list.js ──
const store = {};
globalThis.window = { localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } } };
const { mountList } = await import('../modules/remit/views/list.js');
const esc = (s) => String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const tick = () => new Promise((r) => setTimeout(r, 5));

const summaryOf = (rows) => ({ pending: rows.filter((r) => r.state === 'pending').length, paid: rows.filter((r) => r.state === 'paid').length });
async function mount(rows, params, extra) {
  const listeners = {};
  const calls = [];
  const el = { innerHTML: '', sum: '', addEventListener(t, f) { listeners[t] = f; }, removeEventListener() {}, querySelector(sel) { const self = this; return sel === '[data-role="sum"]' ? { set textContent(v) { self.sum = v; } } : null; } };
  const ctx = { params: params || {}, fmt: { esc, datetime: String }, ui: { toast() {}, loading() {}, dialog: async () => null },
    api: { call: async (mod, action, payload) => { calls.push([action, payload]); return { ok: true, data: Object.assign({ rows, summary: summaryOf(rows), can_add: true, today: '2026-12-08', month: '2026-12' }, extra || {}) }; } } };
  const unmount = mountList(el, ctx);
  await tick();
  const view = {
    el, calls, unmount,
    options: () => [...el.innerHTML.matchAll(/<select[^>]*data-role="unit"[^>]*>([\s\S]*?)<\/select>/g)].flatMap((m) => [...m[1].matchAll(/<option value="([^"]*)"( selected)?>([^<]*)<\/option>/g)].map((o) => ({ value: o[1], selected: !!o[2], text: o[3] }))),
    ids: () => [...el.innerHTML.matchAll(/data-role="remit-row" data-id="([^"]+)"/g)].map((m) => m[1]),
    selected: () => (view.options().find((o) => o.selected) || {}).value,
    chip: () => (/data-state="pending"[^>]*>([^<]*)</.exec(el.innerHTML) || [])[1],
    pickUnit: async (u) => { listeners.change({ target: { getAttribute: (k) => (k === 'data-role' ? 'unit' : null), value: u } }); await tick(); },
    pickState: async (s) => { listeners.click({ target: { closest: (q) => (q === '[data-state]' ? { classList: { contains: () => true }, getAttribute: () => s } : null) } }); await tick(); }
  };
  return view;
}

// 兩個單位各有款項（新竹光復：待出帳 1,000＋2,500、已匯款 400；央廚：待出帳 70,000、已匯款 9,000）
const ALL = [A1, A2, B1, A3, B2];
let v = await mount(ALL);
ok(v.options().length === 2 && v.options().map((o) => o.value).sort().join() === 'ua,ub', '掛載：下拉選單有兩個單位', v.options());
ok(v.calls[0][0] === 'apvRemitList', '掛載：讀的是 apvRemitList（沒有新增後端動作）');
ok(v.selected() === 'ub' && v.ids().join() === 'B1', '預設：第一個有待出帳的單位（依名稱排序，央廚在前）→ 只看到央廚的 B1', { sel: v.selected(), ids: v.ids() });
ok(/待出帳 1 筆，合計 70,000 元/.test(v.el.sum) && v.chip() === '待出帳 1', '央廚：待出帳按鈕 1 筆、合計 70,000（不含新竹光復的 3,500）', v.el.sum);
await v.pickUnit('ua');
ok(v.ids().join() === 'A1,A2' && /待出帳 2 筆，合計 3,500 元/.test(v.el.sum) && v.chip() === '待出帳 2', '切到新竹光復：只看到 A1、A2、合計 3,500，看不到央廚的款項', { ids: v.ids(), sum: v.el.sum });
ok(!/B1|B2|央廚款|廠商B/.test(v.el.innerHTML.replace(/<option[\s\S]*?<\/option>/g, '')), '新竹光復畫面裡沒有央廚的任何一筆（選單選項除外）');
await v.pickUnit('ub');
ok(v.ids().join() === 'B1' && /合計 70,000 元/.test(v.el.sum), '切回央廚：只看到 B1');
ok(store[UNIT_KEY] === 'ub', '選了單位就記住（localStorage）', store);
await v.pickState('paid');
ok(v.ids().join() === 'B2' && /已匯款 1 筆，合計 9,000 元/.test(v.el.sum) && !/待出帳 \d+ 筆/.test(v.el.sum), '已匯款分頁：央廚只算自己的已匯款 9,000', { ids: v.ids(), sum: v.el.sum });
await v.pickUnit('ua');
ok(v.ids().join() === 'A3' && /已匯款 1 筆，合計 400 元/.test(v.el.sum), '已匯款分頁切到新竹光復：只算 400', v.el.sum);
await v.pickState('all');
ok(v.ids().join() === 'A1,A2,A3' && /待出帳 2 筆，合計 3,500 元/.test(v.el.sum) && /已匯款 1 筆，合計 400 元/.test(v.el.sum), '「全部」分頁也只算選的單位（待出帳 3,500、已匯款 400）', { ids: v.ids(), sum: v.el.sum });
ok(v.options().length === 2 && v.options().every((o) => o.value !== '' && o.value !== 'all'), '選單沒有「全部單位」這一項');
v.unmount();

// 超過 500 筆：後端 summary 比拿到的列多 → 清單上方提示；按鈕筆數用 summary 的完整數字
delete store[UNIT_KEY];
v = await mount(ALL, {}, { summary: { pending: 420, paid: 130 } });
ok(/data-role="truncated"[^>]*>資料超過 500 筆，僅顯示前 500 筆</.test(v.el.innerHTML) && v.el.innerHTML.indexOf('data-role="truncated"') < v.el.innerHTML.indexOf('data-role="remit-table"'), '截斷：summary 待出帳＋已匯款 550 > 拿到 5 列 → 清單上方顯示「資料超過 500 筆，僅顯示前 500 筆」');
ok(v.chip() === '待出帳 1' && v.selected() === 'ub', '截斷時待出帳按鈕仍是目前單位拿到的列數（央廚 1），與清單、選單一致', v.chip());
ok(!/ACC_|truncated"[^>]*>[^<]*(summary|slice)/.test(v.el.innerHTML), '提示文字不含代碼');
v.unmount();
v = await mount(ALL);
ok(v.el.innerHTML.indexOf('data-role="truncated"') === -1, '沒截斷（summary 筆數＝拿到的列數）→ 不顯示提示');
v.unmount();
v = await mount(ALL, {}, { summary: { pending: 3, paid: 2 } });
ok(v.el.innerHTML.indexOf('data-role="truncated"') === -1, '剛好 5 筆全拿到 → 不顯示提示');
v.unmount();

// 記住上次選的：下次進來用它（就算它沒有待出帳）
store[UNIT_KEY] = 'ua';
v = await mount(ALL);
ok(v.selected() === 'ua' && v.ids().join() === 'A1,A2', '記住上次選的新竹光復：重新進來直接是它', { sel: v.selected() });
v.unmount();
// 記住的單位這個人看不到（權限變了、換人用同一台）→ 退回預設，不會露出別的單位
store[UNIT_KEY] = 'ub';
v = await mount([A1, A2, A3]);
ok(v.options().map((o) => o.value).join() === 'ua' && v.selected() === 'ua' && v.ids().join() === 'A1,A2', '記住的是央廚，但這位使用者只看得到新竹光復：選單只有新竹光復、不會出現央廚', { opts: v.options() });
v.unmount();

// 權限只有 A 的人：選單只有 A，行為不變（後端只回 A 的列）
delete store[UNIT_KEY];
v = await mount([A1, A2, A3]);
ok(v.options().length === 1 && v.options()[0].value === 'ua' && /新竹光復/.test(v.options()[0].text), '只看得到新竹光復的人：下拉選單只有新竹光復一項');
ok(v.ids().join() === 'A1,A2' && /待出帳 2 筆，合計 3,500 元/.test(v.el.sum), '只看得到一個單位：清單與合計照舊');
ok(!/央廚|總部/.test(v.el.innerHTML), '只看得到一個單位：畫面沒有別的單位名稱');
v.unmount();

// 預設：沒有任何待出帳 → 選單第一個；完全沒有款項 → 選單停用、顯示空訊息
v = await mount([C1, A3]);
ok(v.selected() === unitsOf([C1, A3])[0].unit && v.ids().length === 0 && /沒有待出帳/.test(v.el.innerHTML), '沒有任何待出帳：選單第一個單位、清單空、顯示沒有待出帳');
v.unmount();
v = await mount([]);
ok(/id="remit-unit"[^>]*disabled/.test(v.el.innerHTML) && v.ids().length === 0, '完全沒有款項：選單停用、清單空');
v.unmount();

// 首頁「待你出帳」連結（mine=1）：預設挑有我負責待出帳的單位，不用記住的
store[UNIT_KEY] = 'ua';
v = await mount([A1, A2, mk('B9', 'ub', '央廚', 1, 'pending', { mine: true, accountants: [{ emp: 'x', name: '我' }] }), Object.assign({}, A3)].map((r) => (r.unit === 'ua' ? Object.assign({}, r, { accountants: [{ emp: 'y', name: '別人' }] }) : r)), { mine: '1' });
ok(v.selected() === 'ub' && v.ids().join() === 'B9', '從「待你出帳」進來：直接是我負責的單位（央廚），不是記住的新竹光復', { sel: v.selected() });
v.unmount();

// 新增匯款：單位預設帶目前選的單位
const formSrc = fs.readFileSync(path.join(__dirname, '..', 'modules', 'remit', 'views', 'extra-form.js'), 'utf8');
ok(/openManualForm\(ctx, opts, row, defaultUnit\)/.test(formSrc) && /opts\.units\.some\(\(u\) => u\.unit === defaultUnit\)/.test(formSrc), '新增匯款表單：單位預設帶目前選的單位（只限自己能設的單位）');
const listSrc = fs.readFileSync(path.join(__dirname, '..', 'modules', 'remit', 'views', 'list.js'), 'utf8');
ok(/openManualForm\(ctx, opts, null, unit\)/.test(listSrc), '清單的「＋ 新增匯款」把目前單位帶進表單');

// 2026-12-30 驗收 13：首頁寫全部單位的件數、清單一次只列一個單位 → 別的單位還有待出帳時寫一行說明
{
  const { otherUnitsNote } = await import('../modules/remit/lib.js');
  const rows = [{ unit: 'a', state: 'pending', mine: true, accountants: [{}] }, { unit: 'b', state: 'pending', mine: false, accountants: [{}] }, { unit: 'b', state: 'pending', mine: false, accountants: [{}] }, { unit: 'c', state: 'paid' }];
  ok(otherUnitsNote(rows, false, 'a', '甲') === '全部待出帳 3 筆，分在 2 個單位；這裡只列「甲」，其他的用上面「單位」切換。', '別的單位還有待出帳 → 說明總數與單位數');
  ok(otherUnitsNote(rows, true, 'a', '甲') === '' && otherUnitsNote(rows.filter((r) => r.unit === 'a'), false, 'a', '甲') === '' && otherUnitsNote([], false, '', '') === '', '待出帳都在目前單位（含只看我負責的）→ 不寫');
  ok(/otherUnitsNote\(/.test(listSrc) && /data-role="other-units"/.test(listSrc) && /state === 'paid' \? ''/.test(listSrc), '清單有接上，已匯款分頁不寫');
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
