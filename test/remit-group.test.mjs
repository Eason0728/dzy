// node test/remit-group.test.mjs —— 匯款清單「彙整方式」（付款日／單位／對象／月份；2026-12-31，docs/remit/progress.md）。全部假名。
// 重點：每一列剛好落在一段（筆數、金額加總＝輸入合計）；待出帳與已匯款分開計；沒填的排最後；「付款日」跟 segmentRows 完全相同。
'use strict';

import { groupRows, groupSumText, unitSummary, segmentRows, totalOf, unitsOf, visibleRows, matchRow, GROUP_BY } from '../modules/remit/lib.js';

let passed = 0, failed = 0;
function ok(c, label, extra) { if (c) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); } }

const TODAY = '2026-12-23';
const r = (id, unit, unit_name, payee, date, amount, extra) => Object.assign({ id, type: 'unitpay', unit, unit_name, payee, date, amount, state: 'pending' }, extra || {});
const ROWS = [
  r('A1', 'u-b', '乙店', '甲水電行', '2026-12-20', 100),
  r('A2', 'u-a', '甲店', '王小明（T001）', '2026-12-25', '200'),                        // 金額是字串數字
  r('A3', 'u-b', '乙店', '甲水電行', '2026-11-05', null, { need_amount: true }),          // 待填金額
  r('A4', 'u-a2', '甲店', '甲水電行 ', '2027-01-03', 'abc'),                             // 同名不同代號；對象多一個空白＝另一家；金額非數字
  r('A5', '', '', '', '', 40),                                                          // 單位、對象、日期都空
  r('A6', 'u-a', '甲店', '   ', '2026/12/01', ''),                                       // 對象全空白、日期格式不對
  r('P1', 'u-b', '乙店', '甲水電行', '2026-12-01', 1000, { state: 'paid' }),
  r('P2', 'u-a', '甲店', '王小明（T001）', '2026-10-31', 2000, { state: 'paid' })
];
const TOTAL = totalOf(ROWS);
ok(TOTAL === 100 + 200 + 40 + 1000 + 2000, '假資料合計（字串數字照算、空值與非數字算 0）', TOTAL);
ok(GROUP_BY.map((g) => g.join(':')).join() === 'date:付款日,unit:單位,payee:對象,month:月份', '四個選項，付款日在第一個（預設）');

const shape = (gs) => gs.map((g) => g.label + '=' + g.rows.map((x) => x.id).join('+')).join('|');
for (const by of ['unit', 'payee', 'month']) {
  const gs = groupRows(ROWS, by, { today: TODAY });
  const n = gs.reduce((t, g) => t + g.pending.count + g.paid.count, 0);
  const sum = gs.reduce((t, g) => t + g.pending.total + g.paid.total, 0);
  ok(n === ROWS.length && gs.reduce((t, g) => t + g.rows.length, 0) === ROWS.length && new Set(gs.flatMap((g) => g.rows.map((x) => x.id))).size === ROWS.length && sum === TOTAL, by + '：守恆（每列剛好一段，筆數與金額加總＝輸入）', { n, sum });
  ok(gs.every((g) => Number.isFinite(g.pending.total) && Number.isFinite(g.paid.total)), by + '：金額沒有 NaN');
  ok(gs.reduce((t, g) => t + g.paid.count, 0) === 2 && gs.reduce((t, g) => t + g.paid.total, 0) === 3000 && gs.reduce((t, g) => t + g.pending.total, 0) === 340, by + '：待出帳與已匯款分開計');
  ok(groupRows([], by).length === 0 && groupRows(null, by).length === 0, by + '：沒有列就沒有段');
}

// 單位
let gs = groupRows(ROWS, 'unit');
ok(gs.map((g) => g.key).join() === unitsOf(ROWS).map((u) => u.unit).join() && gs.map((g) => g.key).join() === 'u-b,,u-a,u-a2', '單位：順序同下拉（名稱筆畫→代號；沒有單位那項照下拉的位置）', gs.map((g) => g.key));
ok(shape(gs) === '乙店=A1+A3+P1|未指定單位=A5|甲店=A2+A6+P2|甲店=A4', '單位：同名不同代號不併段；段內照傳進來的順序', shape(gs));
ok(gs[0].nAmt === 1 && gs[1].nAmt === 0, '單位：待填金額筆數帶在段上');

// 對象
gs = groupRows(ROWS, 'payee');
ok(gs.length === 4 && gs[gs.length - 1].label === '未填對象' && gs[gs.length - 1].rows.map((x) => x.id).join() === 'A5,A6', '對象：空的、全空白歸「未填對象」排最後', shape(gs));
ok(gs.find((g) => g.key === '甲水電行').rows.map((x) => x.id).join() === 'A1,A3,P1' && gs.find((g) => g.key === '甲水電行 ').rows.length === 1, '對象：字串完全相同才併（多一個空白是另一段）', shape(gs));
const names = gs.slice(0, -1).map((g) => g.key);
ok(names.join('|') === names.slice().sort((a, b) => a.localeCompare(b, 'zh-Hant-TW')).join('|'), '對象：依名稱排序（zh-Hant-TW）', names);
ok(shape(groupRows(ROWS.slice().reverse(), 'payee')).split('|').map((s) => s.split('=')[0]).join() === gs.map((g) => g.label).join(), '對象：輸入順序倒過來，段的順序不變');

// 月份
gs = groupRows(ROWS, 'month');
ok(gs.map((g) => g.label).join() === '2027 年 1 月,2026 年 12 月,2026 年 11 月,2026 年 10 月,日期不明', '月份：新的在上、日期不明排最後', gs.map((g) => g.label));
ok(gs[4].rows.map((x) => x.id).join() === 'A5,A6', '月份：空日期、格式不對（2026/12/01）歸日期不明');
ok(gs[1].rows.map((x) => x.id).join() === 'A1,A2,P1', '月份：依列上的日期分（不看狀態）');

// 付款日＝原本的分段
ok(JSON.stringify(groupRows(ROWS, 'date', { today: TODAY })) === JSON.stringify(segmentRows(ROWS, TODAY)), '付款日：輸出與 segmentRows 完全相同');
ok(JSON.stringify(groupRows(ROWS, undefined, { today: TODAY })) === JSON.stringify(segmentRows(ROWS, TODAY)) && JSON.stringify(groupRows(ROWS, 'constructor', { today: TODAY })) === JSON.stringify(segmentRows(ROWS, TODAY)), '沒給或不認得的方式＝付款日');

// 小計字
ok(groupSumText({ pending: { count: 2, total: 1500 }, paid: { count: 0, total: 0 } }) === '2 筆・共 1,500 元', '小計：只有待出帳寫一個數字');
ok(groupSumText({ pending: { count: 0, total: 0 }, paid: { count: 1, total: 900 } }) === '1 筆・共 900 元', '小計：只有已匯款寫一個數字');
ok(groupSumText({ pending: { count: 2, total: 1500 }, paid: { count: 1, total: 900 } }) === '待出帳 2 筆 1,500 元・已匯款 1 筆 900 元', '小計：兩種都有就分開寫');

// 各單位小計（不套單位下拉、套其他條件）
const UNITS = unitsOf(ROWS);
const line = (l) => l.map((g) => g.key + ':' + groupSumText(g)).join('|');
let sm = unitSummary(ROWS, UNITS, 'u-a');
ok(line(sm) === 'u-b:待出帳 2 筆 100 元・已匯款 1 筆 1,000 元|:1 筆・共 40 元|u-a:待出帳 2 筆 200 元・已匯款 1 筆 2,000 元|u-a2:1 筆・共 0 元', '各單位：順序同下拉、同名不同代號不併', line(sm));
ok(sm.map((g) => g.label).join() === UNITS.filter((u) => sm.some((g) => g.key === u.unit)).map((u) => u.unit_name).join(), '各單位：名稱＝下拉清單的名稱');
ok(unitSummary(ROWS, UNITS.slice().reverse().map((u) => ({ unit: u.unit, unit_name: '改' + u.unit_name })), 'u-a').map((g) => g.key + '=' + g.label).join('|') === 'u-a2=改甲店|u-a=改甲店|=改未指定單位|u-b=改乙店', '各單位：下拉清單換順序、換名稱，小計跟著換');
ok(sm.reduce((t, g) => t + g.pending.count + g.paid.count, 0) === ROWS.length && sm.reduce((t, g) => t + g.pending.total + g.paid.total, 0) === TOTAL, '各單位：守恆（加總＝該批全部列）');
const pendOnly = visibleRows(ROWS.filter((x) => x.state === 'pending'), false).filter((x) => matchRow(x, '王小明'));
sm = unitSummary(pendOnly, UNITS, 'u-b');
ok(line(sm) === 'u-b:0 筆・共 0 元|u-a:1 筆・共 200 元', '各單位：套分頁＋搜尋後只剩有列的單位；選到的單位 0 筆仍在', line(sm));
ok(sm[0].label === '乙店' && sm[0].rows.length === 0, '各單位：0 筆那列的名稱照下拉');
ok(line(unitSummary([], UNITS, '')) === ':0 筆・共 0 元' && unitSummary([], UNITS, '')[0].label === '未指定單位', '各單位：選到「沒有單位」那項且 0 筆');
ok(unitSummary([], [], '').length === 0 && unitSummary(ROWS, null, 'u-a').length === 0, '各單位：下拉沒有單位就不列（不會多出看不到的單位）');

const odd = groupRows([r('M1', 'u', 'n', 'p', '2026-13-40', 1), r('M2', 'u', 'n', 'p', '2026-00-10', 2), r('M3', 'u', 'n', 'p', '2026-12-01', 3)], 'month');
ok(shape(odd) === '2026 年 12 月=M3|日期不明=M1+M2', '月份：月份不是 01～12 的歸日期不明', shape(odd));

// ── 假 DOM 掛載：切換只重畫不重讀、段名有跳脫、合計文字與匯出不受影響 ──
globalThis.window = { localStorage: { getItem: () => null, setItem() {} } };
const { mountList } = await import('../modules/remit/views/list.js');
const esc = (s) => String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const tick = () => new Promise((res) => setTimeout(res, 5));
const listeners = {};
const calls = [];
const el = { innerHTML: '', addEventListener(t, f) { listeners[t] = f; }, removeEventListener() {}, querySelector() { return null; } };
// 2027-01-02 重新設計：待出帳分頁（沒搜尋、沒只看我負責）的合計＝上面的大字；彙整方式改成下拉（data-role="group"）
const hero = () => { const m = /data-role="kpi-pending">.*?rmx-v[^"]*">([^<]*)<\/div><div class="rmx-s">(\d+) 筆/.exec(el.innerHTML); return m ? `${m[2]}/${m[1]}` : ''; };
const sumLine = () => (/data-role="sum">([^<]*)</.exec(el.innerHTML) || [])[1] || '';
const pickGroup = (value) => listeners.change({ target: { value, getAttribute: (k) => (k === 'data-role' ? 'group' : null) } });
const view = [
  r('X1', 'u-a', '甲店', '<img src=x onerror=1>"行', '2026-12-20', 100),
  r('X2', 'u-a', '甲店', 'overdue', '2026-11-20', 250),
  r('X3', 'u-a', '甲店', 'nodate', '2026-12-28', 50)
];
const unmount = mountList(el, { params: {}, fmt: { esc, datetime: String }, ui: { toast() {}, loading() {}, dialog: async () => null },
  api: { call: async (mod, action) => { calls.push(action); return { ok: true, data: { rows: view, summary: { pending: 3, paid: 0 }, can_add: false, today: TODAY } }; } } });
await tick();
const before = el.innerHTML, sumBefore = hero();
const segs = () => [...el.innerHTML.matchAll(/<tr class="rmx-sg([^"]*)"[^>]*>([\s\S]*?)<\/tr>/g)].map((m) => ({ cls: m[1].trim(), text: m[2].replace(/<[^>]+>/g, '') }));
ok(/<option value="date" selected>依付款日<\/option>/.test(before), '掛載：預設付款日');
pickGroup('payee');
ok(calls.join() === 'apvRemitList', '切換彙整方式不重新讀資料', calls);
ok(hero() === sumBefore && hero() === '3/400' && sumLine() === '', '合計不變', [hero(), sumLine()]);
ok(el.innerHTML.indexOf('<img src=x') === -1 && el.innerHTML.indexOf('data-seg="&lt;img src=x onerror=1&gt;&quot;行"') !== -1, '對象名在段名與屬性裡都有跳脫');
ok(segs().length === 3 && segs().every((s) => s.cls === '' && s.text.indexOf('固定排在這裡') === -1), '對象名剛好叫 overdue／nodate 不會套到付款日分段的紅字與說明', segs());
ok(segs().some((s) => s.text === 'overdue1 筆250'), '段頭：段名＋N 筆＋小計', segs());
pickGroup('month');
ok(segs().map((s) => s.text).join('|') === '2026 年 12 月2 筆150|2026 年 11 月1 筆250', '月份段頭', segs());
pickGroup('date');
ok(el.innerHTML === before, '切回付款日：畫面跟一開始完全相同');
unmount();

// ── 掛載：單位彙整 ──
const saved = {};
globalThis.window.localStorage = { getItem: (k) => saved[k] || null, setItem: (k, v) => { saved[k] = v; } };
const two = [r('Y1', 'u-a', '甲店', '王小明', '2026-12-20', 100), r('Y2', 'u-a', '甲店', '甲水電行', '2026-12-28', 200), r('Y3', 'u-b', '<b>乙', '乙廠', '2026-12-21', 900)];
const off = mountList(el, { params: {}, fmt: { esc, datetime: String }, ui: { toast() {}, loading() {}, dialog: async () => null },
  api: { call: async () => ({ ok: true, data: { rows: two, summary: { pending: 3, paid: 0 }, can_add: false, today: TODAY } }) } });
await tick();
const onDom = (sel, value) => listeners.click({ target: { closest: (q) => (q === sel ? { getAttribute: () => value } : null) } });
const sums = () => [...el.innerHTML.matchAll(/<button type="button" class="rmx-usum-row"[^>]*aria-pressed="(true|false)">([^<]*)<\/button>/g)].map((m) => (m[1] === 'true' ? '*' : '') + m[2]);
const ids = () => [...el.innerHTML.matchAll(/data-role="remit-row" data-id="([^"]+)"/g)].map((m) => m[1]).join();
ok(sums().length === 0, '付款日：沒有「各單位」區');
const kpiOf = () => (/data-role="kpis">[\s\S]*?<div class="rml-bar"/.exec(el.innerHTML) || [''])[0];
listeners.change({ target: { getAttribute: (k) => (k === 'data-role' ? 'unit' : null), value: 'u-a' } });
const kpiA = kpiOf(), segA = segs(), idsA = ids(), sumA = hero();
pickGroup('unit');
ok(sums().slice().sort().join('|') === ['&lt;b&gt;乙・1 筆・共 900 元', '*甲店・2 筆・共 300 元'].sort().join('|'), '單位：各單位都列、選到的有標示、單位名有跳脫', sums());
const optNames = () => [...el.innerHTML.matchAll(/<option value="u-[ab]"(?: selected)?>([^<｜]*)｜/g)].map((m) => m[1]);
ok(sums().map((s) => s.replace(/^\*/, '').split('・')[0]).join() === optNames().join() && optNames().length === 2, '單位：小計列的順序與名稱＝下拉選項', { sums: sums(), opts: optNames() });
ok(ids() === idsA && JSON.stringify(segs()) === JSON.stringify(segA) && hero() === sumA && kpiA !== '' && kpiOf() === kpiA, '單位：下面清單、付款日分段、合計、四格都只算選到的單位（跟付款日相同）', { ids: ids(), sum: hero() });
onDom('[data-usum]', 'u-b');
ok(ids() === 'Y3' && hero() === '1/900' && saved['dzy.remit.unit'] === 'u-b' && /<option value="u-b" selected>/.test(el.innerHTML), '點另一個單位：下拉、清單、合計跟著換，且記住', { ids: ids(), sum: hero(), saved });
listeners.input({ target: { getAttribute: (k) => (k === 'data-role' ? 'q' : null), value: '王小明', selectionStart: 3 } });
ok(sums().join('|') === '*&lt;b&gt;乙・0 筆・共 0 元|甲店・1 筆・共 100 元', '搜尋後小計跟著變；選到的單位 0 筆仍列（順序同下拉）', sums());
off();

// ── 掛載：只看我負責的＋超過 500 筆截斷 ──
const boss = { accountants: [{ name: '王會計' }] };
const own = [r('Z1', 'u-a', '甲店', '王小明', '2026-12-20', 100, Object.assign({ mine: true }, boss)), r('Z2', 'u-a', '甲店', '甲水電行', '2026-12-21', 200, Object.assign({ mine: false }, boss)),
  r('Z3', 'u-b', '乙店', '乙廠', '2026-12-21', 900, Object.assign({ mine: false }, boss))];
const off2 = mountList(el, { params: { mine: '1' }, fmt: { esc, datetime: String }, ui: { toast() {}, loading() {}, dialog: async () => null },
  api: { call: async () => ({ ok: true, data: { rows: own, summary: { pending: 600, paid: 0 }, can_add: false, today: TODAY } }) } });
await tick();
pickGroup('unit');
ok(sums().join('|') === '*甲店・1 筆・共 100 元','只看我負責的：小計只算我負責的列，別人負責的單位不出現', sums());
ok(el.innerHTML.indexOf('<div class="rmx-usum-h">各單位（僅前 500 筆）</div>') !== -1, '超過 500 筆被截斷：「各單位」標「僅前 500 筆」');
off2();

// ── 掛載：兩家光復帶品牌、單位照固定順序（下拉與「各單位」小計同一份）──
const gf = [r('G1', 'mala-gf', '新竹光復', '甲', '2026-12-20', 300), r('G2', 'mzt-gf', '新竹光復', '甲', '2026-12-20', 200), r('G3', 'mzt-js', '新竹金山', '甲', '2026-12-20', 100), r('G4', 'ck', '中央工廠（央廚）', '甲', '2026-12-20', 50)];
const off3 = mountList(el, { params: {}, fmt: { esc, datetime: String }, ui: { toast() {}, loading() {}, dialog: async () => null },
  api: { call: async () => ({ ok: true, data: { rows: gf, summary: { pending: 4, paid: 0 }, can_add: false, today: TODAY } }) } });
await tick();
pickGroup('unit');
ok(sums().map((x) => x.replace('*', '')).join('|') ==='中央工廠（央廚）・1 筆・共 50 元|墨竹亭・新竹光復・1 筆・共 200 元|新竹金山・1 筆・共 100 元|小辛辣・新竹光復・1 筆・共 300 元', '「各單位」小計：固定順序、兩家光復帶品牌、金額各自對', sums());
const gfNames = [...el.innerHTML.matchAll(/<option value="(ck|mzt-gf|mzt-js|mala-gf)"[^>]*>([^<]*)｜/g)].map((m) => m[2]);
ok(gfNames.join('|') === sums().map((x) => x.replace('*', '').replace(/・1 筆.*$/, '')).join('|'), '下拉與小計的順序、名稱一致', gfNames);
off3();

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
