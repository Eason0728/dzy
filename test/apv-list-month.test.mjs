// node test/apv-list-month.test.mjs —— 我的單、全部單據的月份分段、小計（作廢／退回／撤回不計入）、匯出 CSV／PDF、篩到 0 張的畫面（2026-12-30）。全部假資料。
'use strict';

const lib = await import('../modules/approvals/lib.js');
const { passPick } = await import('../modules/approvals/list-view.js');
const { mountMine, minePrintHtml } = await import('../modules/approvals/views/mine.js');
const { mountAll, allPrintHtml } = await import('../modules/approvals/views/all.js');
const { esc, datetime, date } = await import('../platform/fmt.js');
const fmt = { datetime, date, esc };

let passed = 0, failed = 0;
const ok = (c, l, extra) => { if (c) { passed++; console.log('PASS: ' + l); } else { failed++; console.error('FAIL: ' + l + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); } };
const eq = (a, b, l) => ok(JSON.stringify(a) === JSON.stringify(b), l, { got: a, want: b });
const text = (h) => String(h).replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
const at = (y, m, d, h = 4, mi = 0) => Date.UTC(y, m - 1, d, h, mi);
const CU = { unit: 'mzt-js', unit_name: '測試金山店', brand_name: '測試品牌甲' };
let seq = 0;
const form = (created_at, amount, status = 'done', extra = {}) => ({
  id: `APV-000000-${String(++seq).padStart(3, '0')}`, type: 'advance', status, rev: 1, step: null, sender: { emp: 'DZY901', name: '測試店員甲', unit_name: '測試光復店' }, amount, created_at, updated_at: created_at, ...extra
});

// ── 月份：台北時間（UTC+8 固定位移） ──
eq(lib.formMonth({ created_at: at(2026, 12, 31, 16, 30) }), '2027-01', 'UTC 12/31 16:30＝台北 1/1 → 2027-01');
eq(lib.formMonth({ created_at: at(2026, 12, 31, 15, 59) }), '2026-12', 'UTC 12/31 15:59＝台北 12/31 23:59 → 2026-12');
eq(lib.formMonth({ created_at: at(2026, 10, 31, 16, 0) }), '2026-11', '月底 UTC 16:00 整＝台北次月 1 日 00:00');
eq(lib.formMonth({ created_at: at(2026, 11, 1, 0, 0) }), '2026-11', 'UTC 月初 00:00＝台北當日 08:00');
eq([lib.formMonth({}), lib.formMonth({ created_at: null }), lib.formMonth({ created_at: 'x' })], ['', '', ''], '沒有送件時間：不丟例外、回空字串');
eq(lib.taipeiDate(at(2026, 12, 31, 16, 30)), '2027-01-01', '送單日期也是台北時間');

// ── 單位 ──
eq(lib.formUnit(form(at(2026, 12, 1), 1)), '測試光復店', '沒有費用歸屬單位 → 送件人單位');
eq(lib.formUnit(form(at(2026, 12, 1), 1, 'done', { cost_unit: CU })), '測試品牌甲・測試金山店', '有費用歸屬單位 → 品牌・單位');
eq(lib.formUnit({ sender: {} }), '', '兩個都沒有 → 空字串');

// ── 小計 ──
const DEC = [
  form(at(2026, 12, 20), 1000), form(at(2026, 12, 19), 200, 'signing', { cost_unit: CU }), form(at(2026, 12, 18), 30, 'handling'), form(at(2026, 12, 17), 4, 'exception'),
  form(at(2026, 12, 16), null, 'signing', { type: 'personnel' }),
  form(at(2026, 12, 15), 5000, 'voided'), form(at(2026, 12, 14), 600, 'rejected', { cost_unit: CU }), form(at(2026, 12, 13), 70, 'withdrawn')
];
const NOV = [form(at(2026, 11, 30), 9, 'voided'), form(at(2026, 11, 29), 8, 'rejected')];
const OCT = [form(at(2026, 10, 5), 111)];
const ALL = DEC.concat(NOV, OCT);
const g = lib.monthGroups(ALL, ALL);
eq(g.map((x) => [x.month, x.count, x.total, x.excluded]), [['2026-12', 5, 1234, 3], ['2026-11', 0, 0, 2], ['2026-10', 1, 111, 0]], '月份新到舊；作廢、退回、撤回不計入張數與金額；沒金額的單算張數不加錢');
eq(lib.groupTitle(g[0]), '2026-12・5 張・小計 1,234 元（另有作廢／退回／撤回 3 張不計入）', '標題：有排除的單加註張數（不寫金額）');
eq(lib.groupTitle(g[1]), '2026-11・0 張・小計 0 元（另有作廢／退回／撤回 2 張不計入）', '整月都是排除狀態：0 張 0 元＋加註');
eq(lib.groupTitle(g[2]), '2026-10・1 張・小計 111 元', '沒有排除的單：不加註');
ok(g[1].forms.length === 2, '被排除的單仍留在清單裡');
eq(g[0].units.map((u) => [u.name, u.count, u.total]).sort(), [['測試光復店', 4, 1034], ['測試品牌甲・測試金山店', 1, 200]].sort(), '各單位小計（也只算計入的）');
eq(g[2].units, [], '只有一個單位：不另列');
eq(g.reduce((a, x) => a + x.total, 0), lib.tally(ALL).total, '所有月小計相加＝總計');
eq(g.reduce((a, x) => a + x.count, 0), lib.tally(ALL).count, '所有月張數相加＝總張數');
eq(lib.tallyText(ALL), '6 張・共 1,345 元（另有作廢／退回／撤回 5 張不計入）', '上方總計同一條規則');
eq(lib.tallyText(OCT), '1 張・共 111 元', '上方總計：沒有排除的單不加註');
ok(!lib.tallyText(DEC).includes('NaN') && lib.tally([form(at(2026, 12, 1), undefined), form(at(2026, 12, 1), null)]).total === 0, '金額 null／缺欄不會讓小計變 NaN');

// ── 篩選後分段 ──
const pickBy = (sel) => ALL.filter((f) => passPick(f, sel, lib.formUnit, lib.formMonth));
eq(lib.monthGroups(pickBy({ month: '2026-12' }), ALL).map((x) => [x.month, x.total]), [['2026-12', 1234]], '篩月份');
eq(lib.monthGroups(pickBy({ unit: '測試品牌甲・測試金山店' }), ALL).map((x) => [x.month, x.count, x.total, x.excluded]), [['2026-12', 1, 200, 1]], '篩單位（用費用歸屬單位）');
eq(lib.monthGroups(ALL.filter((f) => f.status === 'voided'), ALL).map((x) => [x.month, x.count, x.total, x.excluded]), [['2026-12', 0, 0, 1], ['2026-11', 0, 0, 1]], '篩狀態「作廢」：小計 0');
eq(passPick(form(1, 1), { type: '', unit: '測試光復店' }), true, '其他分頁沒給 unitOf：照舊比送件人單位');
eq(passPick(form(1, 1, 'done', { cost_unit: CU }), { type: '', unit: '測試光復店' }), true, '其他分頁的單位下拉不看費用歸屬單位');

// ── 200 張上限 ──
const many = Array.from({ length: lib.LIST_CAP }, (_, i) => form(at(2026, i < 150 ? 12 : 11, 10), 1));
eq(lib.monthGroups(many, many).map((x) => x.partial), [false, true], '滿 200 張：最舊的月份標可能不完整');
eq(lib.monthGroups(many.slice(1), many.slice(1)).map((x) => x.partial), [false, false], '199 張：不標');
eq(lib.monthGroups(many.slice(0, 150), many).map((x) => x.partial), [false], '篩掉最舊月份後，其他月份不被誤標');

// ── CSV ──
const csvRows = (s) => { const out = [[]]; let c = '', q = false; for (let i = 0; i < s.length; i++) { const ch = s[i]; if (q) { if (ch === '"' && s[i + 1] === '"') { c += '"'; i++; } else if (ch === '"') q = false; else c += ch; } else if (ch === '"') q = true; else if (ch === ',') { out[out.length - 1].push(c); c = ''; } else if (ch === '\r' && s[i + 1] === '\n') { out[out.length - 1].push(c); c = ''; out.push([]); i++; } else c += ch; } out[out.length - 1].push(c); return out; };
{
  const odd = [form(at(2026, 12, 2), 50, 'done', { sender: { emp: 'DZY901', name: '=甲,"乙"\n丙', unit_name: '-單位' } }), form(at(2026, 12, 1), 60, 'voided'), form(at(2026, 11, 1), null, 'done', { type: 'personnel' })];
  const csv = lib.mineCsv(odd, odd, '提示');
  ok(csv.charCodeAt(0) === 0xFEFF && csv.charCodeAt(1) !== 0xFEFF, 'CSV：開頭一個 UTF-8 BOM');
  const r = csvRows(csv.slice(1));
  eq(r[0], ['月份', '單位', '單號', '種類', '狀態', '金額', '計入小計', '送單日期', '送件人', '不計入張數'], 'CSV 欄位');
  eq(r[1], ['2026年12月', "'-單位", odd[0].id, '個人代墊', '已完成', '50', '是', '2026-12-02', "'=甲,\"乙\"\n丙", ''], 'CSV：逗號、引號、換行、公式開頭的儲存格；月份寫成 2026年12月');
  eq(r[2].slice(4, 7), ['已作廢', '60', '否'], 'CSV：作廢列金額保留、計入小計＝否');
  eq(r[3], ['2026年12月 小計', '', '', '', '', '50', '', '', '', '1'], 'CSV 小計列（作廢不加、不計入 1 張）');
  eq(r[4][5], '', 'CSV：沒有金額的單金額欄留空');
  eq(r[5], ['2026年11月 小計', '', '', '', '', '0', '', '', '', '0'], 'CSV 第二個月小計');
  eq(r[6], ['合計', '', '', '', '', '50', '', '', '', '1'], 'CSV 最後一列合計');
  eq(r.length, 7, 'CSV 沒有多餘的列');
  const det = csvRows(lib.mineCsv(ALL, ALL, '').slice(1)).slice(1).filter((x) => x[2]);
  eq(det.filter((x) => x[6] === '否').map((x) => x[4]).sort(), ['已作廢', '已作廢', '已退回', '已退回', '已撤回'].sort(), 'CSV：填「否」的正是作廢、退回、撤回');
  eq(det.filter((x) => x[6] === '是').reduce((a, x) => a + Number(x[5] || 0), 0), lib.tally(ALL).total, 'CSV：篩「是」加總金額＝合計');
  eq(csvRows(lib.mineCsv(many, many, '只載入最近 200 張').slice(1))[0], ['只載入最近 200 張'], 'CSV：滿 200 張第一列帶提示');
}

// ── 列印版面 ──
{
  const info = { month: '', unit: '', type: '', status: '', q: '', name: '<測試>', now: at(2026, 12, 30, 17, 5) };
  const h = minePrintHtml(ALL, ALL, info, esc);
  ok(h.includes('<h1>我的單</h1>') && h.includes('姓名：&lt;測試&gt;') && h.includes('列印時間：2026-12-31 01:05') && h.includes('月份：全部月份｜單位：全部單位｜狀態：全部｜種類：全部種類'), '我的單 PDF：標題、姓名（轉義）、台北列印時間、篩選條件');
  eq([...h.matchAll(/<tr data-role="print-subtotal">([\s\S]*?)<\/tr>/g)].map((m) => text(m[1])), ['2026-12 小計（另有作廢／退回／撤回 3 張不計入） 1,234', '2026-11 小計（另有作廢／退回／撤回 2 張不計入） 0', '2026-10 小計 111'], '我的單 PDF：每月小計');
  ok(text(h).includes('合計 6 張・共 1,345 元（另有作廢／退回／撤回 5 張不計入）') && !h.includes('<tfoot') && (h.match(/data-role="print-item"/g) || []).length === ALL.length, '我的單 PDF：合計、每張單一列（含被排除的）、小計不用 tfoot（會每頁重複）');
}
{
  const secret = form(at(2026, 12, 2), 77, 'voided', { sender: { emp: 'DZY999', name: '測試乙', unit_name: '測試店' }, body: { desc: '不該出現的內容', payee: '不該出現的收款人' }, handle_note: '不該出現的備註', vendor: '不該出現的廠商' });
  const h = allPrintHtml([secret], [secret], { month: '2026-12', type: 'advance', status: 'voided', q: '測', name: '測試管理員', now: at(2026, 12, 30) }, () => '畫面上的事由', esc);
  ok(h.includes('<h1>全部單據</h1>') && h.includes('依送件月份') && h.includes('列印人：測試管理員') && h.includes('月份：2026-12｜種類：個人代墊｜狀態：作廢｜搜尋：測'), '全部單據 PDF：標題、依送件月份、列印人、篩選條件');
  eq([...h.matchAll(/<tr>(<th[^<]*>[^<]*<\/th>(?:<th[^>]*>[^<]*<\/th>)+)<\/tr>/g)].map((m) => text(m[1]))[0], '單號 種類 事由 送件人 金額 現在在誰那裡 送件日期', '全部單據 PDF：欄位＝畫面表格＋送件日期');
  ok(!/不該出現|DZY999/.test(h) && h.includes('畫面上的事由'), '全部單據 PDF：不含畫面沒有的欄位（工號、內容、備註、廠商）');
  const blank = allPrintHtml([secret], [secret], { month: '', type: '', status: '', q: '', name: '', now: 1 }, () => '', esc);
  ok(blank.includes('<td>—</td>') && blank.includes('有 1 張的事由讀不到'), '全部單據 PDF：事由讀不到的印「—」並註明');
}

// ── 掛起畫面：假 DOM（任何選擇器都回同一顆節點） ──
function mountWith(mount, forms, extra) {
  const nodes = new Map(), calls = [], toasts = [];
  const node = () => ({ innerHTML: '', textContent: '', value: '', hidden: false, style: {}, on: {}, attrs: {}, classList: { toggle() {} },
    addEventListener(e, f) { this.on[e] = f; }, removeEventListener() {}, setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k] || null; }, removeAttribute() {},
    querySelector: (s) => pick(s), querySelectorAll: () => [] });
  const pick = (s) => { if (!nodes.has(s)) nodes.set(s, node()); return nodes.get(s); };
  const api = { call: async (_m, action, p) => { calls.push([action, p]); if (action === 'apvMine' || action === 'apvList') return { ok: true, data: { forms: forms.filter((f) => (!p.status || f.status === p.status) && (!p.month || lib.formMonth(f) === p.month)) } }; return { ok: false, error: 'x' }; } };
  const unmount = mount(node(), { fmt, api, user: { name: '測試店員甲' }, ui: { toast: (m) => toasts.push(m), loading() {} }, nav() {}, ...extra });
  const tick = () => new Promise((r) => setTimeout(r, 0));
  return { pick, calls, toasts, tick, unmount, list: () => pick('[data-role="apv-list"]').innerHTML, root: () => pick('.apl-root'),
    chip: async (s) => { pick('.apl-root').on.click({ target: { closest: (sel) => (sel === '[data-s]' ? { getAttribute: () => s } : null) } }); await tick(); await tick(); },
    search: (v) => pick('#apl-q').on.input({ target: { value: v } }),
    heads: () => [...pick('[data-role="apv-list"]').innerHTML.matchAll(/data-role="apv-month-sec"[^>]*>([^<]*)/g)].map((m) => m[1]),
    total: () => (/data-role="apv-month-total">([^<]*)/.exec(pick('[data-role="apv-list"]').innerHTML) || [])[1] || '' };
}

{
  const m = mountWith(mountMine, ALL);
  await m.tick();
  const sum = () => m.pick('[data-role="apv-summary"]').textContent;
  eq(sum(), '6 張・共 1,345 元（另有作廢／退回／撤回 5 張不計入）', '我的單：上方摘要');
  eq(m.heads().length, 3, '我的單：三個月份各一段');
  ok(!m.total(), '我的單：清單裡不另放合計列（上方已有）');
  await m.chip('voided');
  eq(sum(), '0 張・共 0 元（另有作廢／退回／撤回 2 張不計入）', '點「作廢」標籤：小計 0＋加註');
  eq(m.heads(), ['2026-12・0 張・小計 0 元（另有作廢／退回／撤回 1 張不計入）', '2026-11・0 張・小計 0 元（另有作廢／退回／撤回 1 張不計入）'], '點「作廢」標籤：各月 0');
  await m.chip('handling');
  await m.chip('done');
  ok(m.root().attrs['data-empty'] === '0', '切標籤：工具列還在');
  m.search('沒有這種單'); await m.tick();
  ok(m.list().includes('沒有符合的單') && m.list().includes('data-role="apv-status-tags"') && m.root().attrs['data-empty'] === '0', '搜尋到 0 張：標籤與工具列留著');
  m.unmount();
}
{
  const m = mountWith(mountMine, OCT);   // 只有已完成的單
  await m.tick();
  await m.chip('handling');
  ok(m.root().attrs['data-empty'] === '0' && m.list().includes('這個條件下沒有單') && m.list().includes('data-role="apv-status-tags"') && !m.list().includes('你還沒有送過單'), '狀態標籤篩到 0 張：不是整頁「你還沒有送過單」，標籤留著');
  m.unmount();
  const none = mountWith(mountMine, []);
  await none.tick();
  ok(none.root().attrs['data-empty'] === '1' && none.root().attrs['data-has'] === '0', '完全沒有任何單：維持整頁空狀態、不放月份下拉與匯出');
  none.unmount();
}
{
  const now = Date.now();
  const cur = [form(now, 500), form(now - 1000, 40, 'voided', { sender: { emp: 'DZY902', name: '測試丙', unit_name: '測試店' } })];
  const old = [form(at(2025, 3, 3), 7, 'signing')];
  const m = mountWith(mountAll, cur.concat(old));
  await m.tick();
  const month = async (v) => { m.pick('#apv-all-month').value = v; m.pick('#apv-all-month').on.change(); await m.tick(); };
  const mm = lib.formMonth(cur[0]);
  await month(mm);
  eq(m.heads(), [`${mm}・1 張・小計 500 元（另有作廢／退回／撤回 1 張不計入）`], '全部單據：選一個月，清單上方一行小計');
  ok(!m.total(), '全部單據：選了月份不放合計列');
  await month('');
  eq(m.heads(), [`${mm}・1 張・小計 500 元（另有作廢／退回／撤回 1 張不計入）`, '2025-03・1 張・小計 7 元'], '全部單據：清空月份 → 依月份分段');
  eq(m.total(), '合計 2 張・共 507 元（另有作廢／退回／撤回 1 張不計入）', '全部單據：清空月份 → 最後合計');
  m.search('測試丙'); await m.tick();
  eq([m.heads(), m.total()], [[`${mm}・0 張・小計 0 元（另有作廢／退回／撤回 1 張不計入）`], '合計 0 張・共 0 元（另有作廢／退回／撤回 1 張不計入）'], '全部單據：搜尋後數字跟著變');
  m.search(''); await m.tick();
  await m.chip('signing');
  eq(m.total(), '合計 1 張・共 7 元', '全部單據：狀態標籤篩選後');

  // 匯出 PDF：只用畫面資料，不打任何 action
  const added = [];
  globalThis.window = { print: () => { added.push('print'); }, addEventListener() {}, removeEventListener() {} };
  globalThis.document = { createElement: () => ({ remove() {} }), getElementById: () => null, body: { appendChild: (n) => added.push(n.innerHTML), classList: { add() {}, remove() {} } } };
  const before = m.calls.length;
  await m.pick('[data-role="apv-all-pdf"]').on.click();
  ok(added.length === 2 && added[1] === 'print' && added[0].includes('全部單據'), '全部單據匯出 PDF：叫出列印', { n: added.length });
  eq([...new Set(m.calls.slice(before).map((c) => c[0]))], ['apvGet'], '全部單據匯出 PDF：只用 apvGet 補事由，沒有 apvExport 或其他請求');
  m.search('沒有這種單'); await m.tick();
  await m.pick('[data-role="apv-all-pdf"]').on.click();
  ok(added.length === 2 && m.toasts.includes('沒有可匯出的單'), '篩到 0 張：不印，提示沒有可匯出的單');
  delete globalThis.window; delete globalThis.document;
}

// ── 全部單據匯出 PDF 前補事由：進度、鎖鈕、同時最多 3 個 apvGet、讀不到印「—」、下次重試 ──
{
  const forms = Array.from({ length: 8 }, (_, i) => form(Date.now() - i * 1000, 10));
  const bad = forms[5].id;
  const waiting = [], asked = [];
  let running = 0, peak = 0, failOne = true;
  const get = (id) => new Promise((res) => {
    asked.push(id); running++; peak = Math.max(peak, running);
    waiting.push(() => { running--; res(failOne && id === bad ? { ok: false, error: 'busy' } : { ok: true, data: { form: { body: { desc: '事由' + id } }, events: [] } }); });
  });
  const printed = [];
  globalThis.window = { print() {}, addEventListener() {}, removeEventListener() {} };
  globalThis.document = { createElement: () => ({ remove() {} }), getElementById: () => null, body: { appendChild: (n) => printed.push(n.innerHTML), classList: { add() {}, remove() {} } } };
  const nodes = new Map();
  const node = () => ({ innerHTML: '', textContent: '', value: '', style: {}, on: {}, classList: { toggle() {} }, addEventListener(e, f) { this.on[e] = f; }, removeEventListener() {}, setAttribute() {}, getAttribute: () => null, removeAttribute() {}, querySelector: (s) => pick(s), querySelectorAll: () => [] });
  const pick = (s) => { if (!nodes.has(s)) nodes.set(s, node()); return nodes.get(s); };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const api = { call: async (_m, action, p) => (action === 'apvList' ? { ok: true, data: { forms } } : action === 'apvGet' ? get(p.id) : { ok: false }) };
  mountAll(node(), { fmt, api, user: { name: '測' }, ui: { toast() {}, loading() {} }, nav() {} });
  await tick();
  const btn = pick('[data-role="apv-all-pdf"]');
  const labels = [];
  const drain = async () => { while (waiting.length) { waiting.shift()(); await tick(); labels.push(btn.textContent); } };
  const run = btn.on.click();
  await tick();
  ok(btn.disabled === true && btn.textContent === '讀取事由 0／8' && !printed.length, '補讀中：鎖住按鈕、顯示進度、還沒列印', { d: btn.disabled, t: btn.textContent });
  const askedSoFar = asked.length;
  await btn.on.click();
  ok(asked.length === askedSoFar && askedSoFar === 3, '補讀中重複按：沒有多送請求（一開始 3 個）', asked.length);
  await drain();
  await run;
  ok(peak === 3 && asked.length === 8 && new Set(asked).size === 8, '同時最多 3 個 apvGet、每張讀一次', { peak, n: asked.length });
  ok(labels.includes('讀取事由 4／8') && btn.textContent === '匯出 PDF' && btn.disabled === false, '進度有跳、讀完恢復按鈕', labels);
  ok(printed.length === 1 && (printed[0].match(/<td>—<\/td>/g) || []).length === 1 && forms.filter((f) => f.id !== bad).every((f) => printed[0].includes('事由' + f.id)) && printed[0].includes('有 1 張的事由讀不到'), '讀得到的都有事由；讀失敗的那張印「—」並註明');
  failOne = false;
  const again = btn.on.click();
  await tick();
  await drain();
  await again;
  ok(asked.length === 9 && asked[8] === bad && printed.length === 2 && !printed[1].includes('<td>—</td>') && !printed[1].includes('讀不到'), '再按一次：只重讀失敗那張，PDF 沒有「—」', asked.length);
  // 補讀中清單換了：不印
  const changing = forms.concat([form(Date.now() - 99999, 1)]);
  api.call = async (_m, action, p) => (action === 'apvList' ? { ok: true, data: { forms: p.type ? [] : changing } } : get(p.id));
  pick('#apv-all-month').on.change();
  await tick();
  const stale = btn.on.click();
  await tick();
  pick('#apv-all-type').value = 'travel'; pick('#apv-all-type').on.change();
  await tick();
  await drain();
  await stale;
  ok(printed.length === 2 && btn.disabled === false, '補讀中換了篩選：不列印、按鈕解鎖');
  delete globalThis.window; delete globalThis.document;
}
{
  const big = Array.from({ length: lib.LIST_CAP }, (_, i) => form(at(2026, 12, 1) - i * 1000, 2));
  const a = mountWith(mountAll, big);
  await a.tick();
  a.pick('#apv-all-month').value = ''; a.pick('#apv-all-month').on.change(); await a.tick();
  ok(a.list().includes('只載入最近 200 張，小計可能不完整') && a.list().includes('可能不完整</span>'), '全部單據：滿 200 張的提示');
  const b = mountWith(mountMine, big);
  await b.tick();
  ok(b.list().includes('只載入最近 200 張，較早月份可能不完整'), '我的單：滿 200 張的提示');
}


// ── 列印版面欄寬固定；沒收到 afterprint 時，換篩選或重讀清單要清掉舊的列印節點 ──
{
  const byId = new Map();
  globalThis.window = { print() {}, addEventListener() {}, removeEventListener() {} };   // 永遠不發 afterprint
  globalThis.document = { createElement: () => { const n = { remove() { byId.delete(n.id); } }; return n; }, getElementById: (id) => byId.get(id) || null, body: { appendChild: (n) => byId.set(n.id, n), classList: { add() {}, remove() {} } } };
  const printed = () => (byId.get('apv-list-print') || {}).innerHTML || '';
  const colsOk = (html, who) => {
    const groups = html.match(/<colgroup>.*?<\/colgroup>/g) || [];
    const widths = [...(groups[0] || '').matchAll(/width:(\d+)%/g)].map((x) => Number(x[1]));
    ok(groups.length === (html.match(/<table>/g) || []).length && groups.length > 1 && new Set(groups).size === 1 && widths.reduce((a, b) => a + b, 0) === 100, `${who}：各月表格欄寬相同、合計 100%`, { n: groups.length, widths });
  };
  for (const [who, mount, btn] of [['我的單', mountMine, 'apv-mine-pdf'], ['全部單據', mountAll, 'apv-all-pdf']]) {
    const m = mountWith(mount, ALL);
    await m.tick();
    if (mount === mountAll) { m.pick('#apv-all-month').value = ''; m.pick('#apv-all-month').on.change(); await m.tick(); }
    const press = async () => { await m.pick(`[data-role="${btn}"]`).on.click(); ok(!!printed(), `${who}：匯出後列印節點在`); };
    await press();
    colsOk(printed(), who);
    m.search('APV'); await m.tick();
    ok(!printed(), `${who}：改搜尋字後舊的列印節點清掉`);
    await press();
    await m.chip('done');
    ok(!printed(), `${who}：點狀態標籤（重讀）後清掉`);
    m.unmount();
  }
  delete globalThis.window; delete globalThis.document;
}

// ── 事由搜尋：清單資料帶事由、還沒進快取也要搜得到；小計、CSV、列印頁同一批 ──
{
  const word = (created_at, amount, status, purpose = '測試文具') => form(created_at, amount, status, { type: 'purchase', body: { purpose } });
  const hit = [word(at(2026, 12, 9), 100, 'done'), word(at(2026, 12, 8), 900, 'signing'), word(at(2026, 12, 7), 5000, 'voided'), word(at(2026, 12, 6), 600, 'rejected'), word(at(2026, 12, 5), 70, 'withdrawn')];
  const forms = hit.concat([word(at(2026, 12, 4), 33, 'done', '別的東西')]);
  const blobs = [], printed = [];
  const realUrl = [URL.createObjectURL, URL.revokeObjectURL];
  URL.createObjectURL = (b) => { blobs.push(b); return 'blob:x'; };
  URL.revokeObjectURL = () => {};
  globalThis.window = { print() {}, addEventListener() {}, removeEventListener() {} };
  globalThis.document = { createElement: () => ({ click() {}, remove() {} }), getElementById: () => null, body: { appendChild: (n) => { if (n.id === 'apv-list-print') printed.push(n.innerHTML); }, removeChild() {}, classList: { add() {}, remove() {} } } };
  const m = mountWith(mountMine, forms);
  await m.tick();
  m.search('測試文具'); await m.tick();
  const want = '2026-12・2 張・小計 1,000 元（另有作廢／退回／撤回 3 張不計入）';
  eq(m.heads(), [want], '事由搜尋（清單帶事由、未進快取）：小計找得到，作廢／退回／撤回不計入');
  eq(m.pick('[data-role="apv-summary"]').textContent, '2 張・共 1,000 元（另有作廢／退回／撤回 3 張不計入）', '事由搜尋：上方摘要同一批');
  ok(!m.list().includes('data-role="apv-q-note"'), '清單帶事由：不補讀、不提示');
  m.pick('[data-role="apv-mine-csv"]').on.click();
  const rows = blobs.length ? csvRows((await blobs[0].text()).replace(/^\uFEFF/, '')) : [];
  eq(rows.filter((r) => r[2]).slice(1).map((r) => r[2]), hit.map((f) => f.id), '事由搜尋後 CSV：單號就是符合的那些');
  eq((rows.find((r) => r[0] === '合計') || []).filter((_, i) => i === 5 || i === 9), ['1000', '3'], '事由搜尋後 CSV：合計金額與不計入張數');
  m.pick('[data-role="apv-mine-pdf"]').on.click();
  const h = printed[0] || '';
  eq([(h.match(/data-role="print-item"/g) || []).length, text((/data-role="print-total">([^<]*)/.exec(h) || [])[1] || '')], [5, '合計 2 張・共 1,000 元（另有作廢／退回／撤回 3 張不計入）'], '事由搜尋後列印頁：張數與合計一致');
  m.unmount();
  URL.createObjectURL = realUrl[0]; URL.revokeObjectURL = realUrl[1];
  delete globalThis.window; delete globalThis.document;
}

// ── 搜尋時補讀事由：清單不帶 body（照真後端），apvGet 由測試決定何時回、哪幾張讀不到 ──
function lazy(forms, desc, bad = new Set()) {
  const asked = [], waiting = [];
  let running = 0, peak = 0, list = forms;
  const api = { call: (_m, action, p) => {
    if (action === 'apvMine' || action === 'apvList') return Promise.resolve({ ok: true, data: { forms: list.filter((f) => (!p.status || f.status === p.status) && (!p.month || lib.formMonth(f) === p.month)) } });
    if (action !== 'apvGet') return Promise.resolve({ ok: false });
    asked.push(p.id); peak = Math.max(peak, ++running);
    return new Promise((res) => waiting.push(() => { running--; res(bad.has(p.id) ? { ok: false, error: 'busy' } : { ok: true, data: { form: { body: { desc: desc(p.id) } }, events: [] } }); }));
  } };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const drain = async (n = Infinity) => { while (waiting.length && n-- > 0) { waiting.shift()(); await tick(); } };
  return { api, asked, drain, tick, peak: () => peak, replace: (v) => { list = v; } };
}
/** 匯出用的假 window／document／URL：記下下載的檔與列印的版面 */
function stubFiles() {
  const blobs = [], printed = [];
  const realUrl = [URL.createObjectURL, URL.revokeObjectURL];
  URL.createObjectURL = (b) => { blobs.push(b); return 'blob:x'; };
  URL.revokeObjectURL = () => {};
  globalThis.window = { print() {}, addEventListener() {}, removeEventListener() {} };
  globalThis.document = { createElement: () => ({ click() {}, remove() {} }), getElementById: () => null, body: { appendChild: (n) => { if (n.id === 'apv-list-print') printed.push(n.innerHTML); }, removeChild() {}, classList: { add() {}, remove() {} } } };
  const csv = async (i = 0) => (blobs[i] ? csvRows((await blobs[i].text()).replace(/^\uFEFF/, '')) : []);
  return { blobs, printed, csv, restore: () => { URL.createObjectURL = realUrl[0]; URL.revokeObjectURL = realUrl[1]; delete globalThis.window; delete globalThis.document; } };
}
const noteOf = (m) => (/data-role="apv-q-note">([^<]*)/.exec(m.list()) || [])[1] || '';
const loading = (a, b) => `事由讀取中（${a}／${b}），搜尋結果與小計稍後更新`;
const missing = (n) => `部分單據的事由還沒讀到（${n} 張），搜尋結果與小計可能不完整`;
const pickMonth = (m, v) => { m.pick('#apl-month').value = v; m.pick('#apl-month').on.change({ target: m.pick('#apl-month') }); };
const paper = () => [form(at(2026, 12, 9), 100), form(at(2026, 12, 8), 900, 'signing'), form(at(2026, 12, 7), 5000, 'voided'), form(at(2026, 12, 6), 600, 'rejected', { reject_note: { note: '測試' } }), form(at(2026, 12, 5), 70, 'withdrawn'), form(at(2026, 12, 4), 33), form(at(2026, 11, 3), 7)];
const paperDesc = (forms) => (id) => (id === forms[5].id ? '別的東西' : '測試紙杯');
{
  const forms = paper();
  const l = lazy(forms, paperDesc(forms));
  const m = mountWith(mountMine, forms, { api: l.api });
  await m.tick();
  pickMonth(m, '2026-12');
  ok(!l.asked.length && !noteOf(m), '沒打搜尋字：不補讀、不提示');
  m.search('測試紙');
  eq([l.asked.length, noteOf(m)], [3, loading(0, 6)], '打搜尋字：開始補讀（同時 3 個）、顯示進度');
  m.search('測試紙杯');
  eq(l.asked.length, 3, '多打一個字：不另外排一輪');
  await l.drain(2);
  eq(noteOf(m), loading(2, 6), '進度跟著跳');
  await l.drain();
  eq([l.asked.length, new Set(l.asked).size, l.peak(), l.asked.includes(forms[6].id)], [6, 6, 3, false], '每張通過其他篩選的單各讀一次，別的月份不讀');
  eq(noteOf(m), '', '全部讀到：提示消失');
  const want = '2 張・共 1,000 元（另有作廢／退回／撤回 3 張不計入）';
  eq(m.heads(), ['2026-12・2 張・小計 1,000 元（另有作廢／退回／撤回 3 張不計入）'], '補讀後小計完整，作廢／退回／撤回不計入');
  eq(m.pick('[data-role="apv-summary"]').textContent, want, '補讀後上方摘要');
  const top = m.pick('[data-role="apv-ms-body"]').innerHTML;
  ok(text((/data-role="apv-ms-total">([\s\S]*?)<\/tr>/.exec(top) || [])[1] || '').includes('2 張 1,000 元'), '補讀後月份×單位彙整表一起重算', text(top));
  const s = stubFiles();
  m.pick('[data-role="apv-mine-csv"]').on.click();
  eq(s.blobs.length, 1, '事由已讀齊：按匯出馬上出檔（不必等）');
  const rows = await s.csv();
  eq([rows.filter((r) => r[2]).length - 1, rows.find((r) => r[0] === '合計')[5], rows.some((r) => r[0].includes('讀不到'))], [5, '1000', false], '補讀後 CSV：張數、合計一致、沒有「讀不到」那行');
  m.pick('[data-role="apv-mine-pdf"]').on.click();
  eq(text((/data-role="print-total">([^<]*)/.exec(s.printed[0] || '') || [])[1] || ''), '合計 ' + want, '補讀後列印頁合計一致');
  s.restore();
  m.search('別的'); await m.tick();
  eq([l.asked.length, m.heads()[0]], [6, '2026-12・1 張・小計 33 元'], '換一個字：已讀到的不重抓');
  pickMonth(m, '');
  eq([l.asked.length, l.asked[6]], [7, forms[6].id], '放寬月份：只補讀新進來的那張');
  await l.drain();
  m.unmount();
}
{
  const forms = paper();
  const bad = new Set([forms[1].id]);
  const l = lazy(forms, paperDesc(forms), bad);
  const m = mountWith(mountMine, forms, { api: l.api });
  await m.tick();
  m.search('測試紙杯');
  await l.drain();
  eq([l.asked.length, noteOf(m)], [7, missing(1)], '有讀不到的：顯示帶張數的那句');
  m.search(''); m.search('測試紙杯'); await m.tick();
  eq(l.asked.length, 7, '讀不到的：再搜一次也不重抓');
  const s = stubFiles();
  const press = m.pick('[data-role="apv-mine-csv"]').on.click();
  eq([s.blobs.length, l.asked.length], [0, 8], '匯出時讀不到的再試一次，試完才出檔');
  await l.drain(); await press;
  const rows = await s.csv();
  ok(rows.some((r) => r[0] === '有 1 張事由讀不到，搜尋結果可能不完整'), 'CSV 註明有幾張讀不到', rows);
  const press2 = m.pick('[data-role="apv-mine-pdf"]').on.click();
  await l.drain(); await press2;
  ok((s.printed[0] || '').includes('<p>有 1 張事由讀不到，搜尋結果可能不完整</p>'), '列印頁註明有幾張讀不到');
  s.restore();
  m.unmount();
}
{
  const forms = paper();
  const l = lazy(forms, paperDesc(forms));
  const m = mountWith(mountMine, forms, { api: l.api });
  await m.tick();
  m.search('測試紙杯');
  m.search('');
  await l.drain();
  eq([l.asked.length, noteOf(m)], [3, ''], '清掉搜尋字：排隊中的不再補讀');
  const s = stubFiles();
  m.pick('[data-role="apv-mine-csv"]').on.click();
  eq([s.blobs.length, l.asked.length], [1, 3], '沒有搜尋字：匯出照舊、不補讀');
  m.search('測試紙杯');
  const csvBtn = m.pick('[data-role="apv-mine-csv"]');
  const a = csvBtn.on.click();
  const b = m.pick('[data-role="apv-mine-pdf"]').on.click();
  eq([s.blobs.length, s.printed.length, csvBtn.disabled, /^讀取事由 \d+／\d+$/.test(csvBtn.textContent)], [1, 0, true, true], '補讀完成前：不出檔、按鈕鎖住顯示進度');
  await l.drain(); await a; await b;
  eq([l.asked.length, s.blobs.length, s.printed.length, csvBtn.disabled, csvBtn.textContent], [7, 2, 1, false, '匯出 CSV'], 'CSV、PDF 一起在等：兩個都出、按鈕恢復');
  eq((await s.csv(1)).find((r) => r[0] === '合計')[5], '1007', '等完才產生的 CSV 數字完整');
  s.restore();
  m.unmount();
}
{
  const forms = paper();
  const l = lazy(forms, paperDesc(forms));
  const m = mountWith(mountMine, forms, { api: l.api });
  await m.tick();
  const s = stubFiles();
  m.search('測試紙杯');
  const press = m.pick('[data-role="apv-mine-csv"]').on.click();
  pickMonth(m, '2026-12');
  await l.drain(); await press;
  ok(s.blobs.length === 0 && m.toasts.includes('清單剛剛有變動，請再按一次匯出 CSV'), '等的時候換了篩選：不出檔、請再按一次', m.toasts);
  s.restore();
  m.unmount();
}
{
  // 補讀途中重讀清單、單子換了版次：新版次要重新讀，不可卡在「讀取中」
  const forms = paper().slice(0, 2);
  const l = lazy(forms, () => '測試紙杯');
  const m = mountWith(mountMine, forms, { api: l.api });
  await m.tick();
  m.search('測試紙杯');
  l.replace(forms.map((f) => ({ ...f, rev: 2 })));
  await m.chip('done');
  await l.drain();
  eq([noteOf(m), m.heads()], ['', ['2026-12・1 張・小計 100 元']], '重讀清單後版次變了：重新補讀到完');
  m.unmount();
}
{
  // 全部單據：匯出 PDF 要等讀齊（畫面上一張都還沒有時也不能說「沒有可匯出的單」）
  const forms = [form(Date.now(), 100), form(Date.now() - 1000, 900)];
  const bad = new Set([forms[1].id]);
  const l = lazy(forms, () => '測試紙杯', bad);
  const m = mountWith(mountAll, forms, { api: l.api });
  await m.tick();
  const s = stubFiles();
  m.search('測試紙杯');
  const press = m.pick('[data-role="apv-all-pdf"]').on.click();
  eq([s.printed.length, m.toasts.length], [0, 0], '全部單據匯出 PDF：補讀完成前不印、不誤報沒有單');
  await l.drain(1);
  await l.drain(); await press;
  const h = s.printed[0] || '';
  eq([(h.match(/data-role="print-item"/g) || []).length, h.includes('<p>有 1 張事由讀不到，搜尋結果可能不完整</p>')], [1, true], '全部單據 PDF：讀齊後印、註明讀不到幾張');
  s.restore();
  m.unmount();
}

// ── 匯出在等事由時清單重讀、單號不變但版次加一：要等新版次讀完，三條匯出路都一樣 ──
const eight = () => Array.from({ length: 8 }, (_, i) => form(Date.now() - i * 1000, 100));
const bump = (forms) => forms.map((f) => ({ ...f, rev: f.rev + 1 }));
/** 匯出結果 → [產生幾份, 幾張, 合計金額, 有沒有「讀不到」註記] */
async function result(s, btn) {
  if (btn === 'apv-mine-csv') {
    const rows = await s.csv();
    return [s.blobs.length, rows.filter((r) => r[2]).length - (rows.length ? 1 : 0), (rows.find((r) => r[0] === '合計') || [])[5], rows.some((r) => r[0].includes('讀不到'))];
  }
  const h = s.printed[0] || '';
  return [s.printed.length, (h.match(/data-role="print-item"/g) || []).length, (/合計 \d+ 張・共 ([\d,]+) 元/.exec(h) || [])[1], h.includes('讀不到')];
}
for (const [who, mount, btn] of [['我的單 CSV', mountMine, 'apv-mine-csv'], ['我的單 PDF', mountMine, 'apv-mine-pdf'], ['全部單據 PDF', mountAll, 'apv-all-pdf']]) {
  for (const [when, readFirst] of [['讀到一部分', 5], ['全部都還在讀', 0]]) {
    const forms = eight();
    const l = lazy(forms, () => '測試紙杯');
    const m = mountWith(mount, forms, { api: l.api });
    await m.tick();
    const s = stubFiles();
    m.search('測試紙杯');
    await l.drain(readFirst);
    const press = m.pick(`[data-role="${btn}"]`).on.click();
    l.replace(bump(forms));
    await m.chip('');   // 再點同一個狀態標籤＝重讀清單
    await l.drain(); await press;
    eq(await result(s, btn), [1, 8, '800', false], `${who}：${when}時清單重讀、版次加一 → 等新版次讀完才出檔`);
    eq([m.pick(`[data-role="${btn}"]`).disabled, m.heads()[0].includes('8 張・小計 800 元')], [false, true], `${who}：${when}：跟畫面一致、按鈕恢復`);
    s.restore();
    m.unmount();
  }
}
{
  // 重讀清單本身比舊版次的事由慢回來：舊事由到齊了也不能先出檔
  const forms = eight();
  const l = lazy(forms, () => '測試紙杯');
  let held = null, hold = false;
  const api = { call: (mod, action, p) => (action === 'apvMine' && hold ? new Promise((res) => { held = () => res(l.api.call(mod, action, p)); }) : l.api.call(mod, action, p)) };
  const m = mountWith(mountMine, forms, { api });
  await m.tick();
  const s = stubFiles();
  m.search('測試紙杯');
  const press = m.pick('[data-role="apv-mine-csv"]').on.click();
  l.replace(bump(forms)); hold = true;
  await m.chip('');
  await l.drain();
  eq(s.blobs.length, 0, '清單還在重讀：舊版次事由讀完也不出檔');
  held(); await l.tick(); await l.drain(); await press;
  eq(await result(s, 'apv-mine-csv'), [1, 8, '800', false], '清單讀回來後接著讀新版次，再出檔');
  s.restore();
  m.unmount();
}
{
  // 等待中離開：元件卸載、或切到別的功能（畫面只是收起來），都要結束、不出檔
  const forms = eight();
  const l = lazy(forms, () => '測試紙杯');
  const m = mountWith(mountMine, forms, { api: l.api });
  await m.tick();
  const s = stubFiles();
  m.search('測試紙杯');
  const press = m.pick('[data-role="apv-mine-csv"]').on.click();
  m.unmount();
  const ended = await Promise.race([Promise.resolve(press).then(() => true), l.tick().then(() => false)]);
  eq([ended, s.blobs.length], [true, 0], '等待中元件卸載：等待結束、不出檔');
  s.restore();
  const l2 = lazy(forms, () => '測試紙杯');
  const m2 = mountWith(mountMine, forms, { api: l2.api });
  await m2.tick();
  const s2 = stubFiles();
  globalThis.location = { hash: '#/approvals/mine' };
  m2.search('測試紙杯');
  const press2 = m2.pick('[data-role="apv-mine-pdf"]').on.click();
  globalThis.location.hash = '#/home';
  await l2.drain(); await press2;
  eq(s2.printed.length, 0, '等待中切到別的功能：不叫列印');
  delete globalThis.location;
  s2.restore();
  m2.unmount();
}
{
  // 讀事由的程式自己出錯（回應格式怪）：當讀不到、註明張數，不可一直重讀
  const forms = [form(Date.now(), 100, 'rejected')];
  let n = 0;
  const api = { call: async (_m, action) => {
    if (action === 'apvList') return { ok: true, data: { forms } };
    n++;
    return { ok: true, data: { form: { body: { desc: '測試紙杯' } }, events: n < 20 ? 'x' : [] } };   // 前 19 次都丟例外（第 20 次放行，免得舊寫法讓測試跑不完）
  } };
  const m = mountWith(mountAll, forms, { api });
  await m.tick();
  const s = stubFiles();
  m.search('APV-');
  await m.tick();
  await m.pick('[data-role="apv-all-pdf"]').on.click();
  ok(n <= 3 && s.printed.length === 1 && s.printed[0].includes('有 1 張事由讀不到，搜尋結果可能不完整') && noteOf(m) === missing(1), '讀事由出錯：算讀不到、照樣出檔並註明、不一直重讀', { n, note: noteOf(m) });
  s.restore();
  m.unmount();
}

// ── 費用歸屬單位算出來是空的 → 退回送件人單位（清單、CSV、列印、月份彙整同一支） ──
{
  const f = form(at(2026, 12, 3), 100, 'done', { cost_unit: {} });
  eq(lib.formUnit(f), '測試光復店', '歸屬單位是空物件 → 送件人單位');
  eq(lib.monthSummary([f]).units, ['測試光復店'], '空物件：月份彙整的欄');
  eq(csvRows(lib.mineCsv([f], [f], '').slice(1))[1][1], '測試光復店', '空物件：CSV 單位欄');
  ok(minePrintHtml([f], [f], { month: '', unit: '', type: '', status: '', q: '', name: '', now: 1 }, esc).includes('<td class="k">測試光復店</td>'), '空物件：列印頁單位欄');
  eq(passPick(f, { type: '', unit: '測試光復店' }, lib.formUnit), true, '空物件：用送件人單位篩得到');
}

// ── 清單重讀失敗後：背景補讀回來只進快取，不可蓋掉錯誤畫面（2026-12-31 外部審查） ──
/** lazy() 再包一層：down.on＝清單讀取失敗（apvGet 照舊由測試決定何時回） */
function flaky(forms) {
  const l = lazy(forms, paperDesc(forms));
  const down = { on: false };
  const api = { call: (...a) => (down.on && a[1] === 'apvMine' ? Promise.resolve({ ok: false, error: 'server' }) : l.api.call(...a)) };
  const m = mountWith(mountMine, forms, { api });
  const screen = () => [m.list().includes('data-role="apv-error"'), m.heads(), m.pick('[data-role="apv-top"]').hidden];
  return { l, m, down, screen };
}
const back = ['2026-12・2 張・小計 1,000 元（另有作廢／退回／撤回 3 張不計入）', '2026-11・1 張・小計 7 元'];
const msTotal = (m) => text((/data-role="apv-ms-total">([\s\S]*?)<\/tr>/.exec(m.pick('[data-role="apv-ms-body"]').innerHTML) || [])[1] || '');
{
  const { l, m, down, screen } = flaky(paper());
  await m.tick();
  m.search('測試紙杯');
  down.on = true;
  await m.chip('');
  eq(screen(), [true, [], true], '搜尋中清單重讀失敗：錯誤訊息、沒有小計與彙整表');
  await l.drain();
  eq(screen(), [true, [], true], '★重讀失敗後事由回應全部回來：錯誤訊息仍在、沒有分段小計、沒有彙整表');
  down.on = false;
  await m.chip('');
  await l.drain();
  eq([screen(), noteOf(m)], [[false, back, false], ''], '之後重讀成功：清單、小計、彙整表恢復');
  ok(msTotal(m).includes('3 張 1,007 元'), '之後重讀成功：彙整表數字正確', msTotal(m));
  m.unmount();
}
{
  const { l, m, down } = flaky(paper());
  await m.tick();
  down.on = true;
  await m.chip('');
  m.search('測試紙杯');
  eq([l.asked.length, noteOf(m)], [0, missing(7)], '★重讀失敗後打字：不發新的 apvGet，提示不出現「讀取中」的怪數字');
  down.on = false;
  await m.chip('');
  eq([l.asked.length, noteOf(m)], [3, loading(0, 7)], '之後重讀成功：補讀照常開始');
  await l.drain();
  eq([l.asked.length, noteOf(m), m.heads()], [7, '', back], '補讀完成：小計正確');
  ok(msTotal(m).includes('3 張 1,007 元'), '補讀完成：彙整表數字正確', msTotal(m));
  m.unmount();
}

// ── CSV：滿 200 張又有事由讀不到 → 讀不到的註記在第一行 ──
{
  const full = Array.from({ length: lib.LIST_CAP }, () => form(at(2026, 12, 10), 1));
  eq(csvRows(lib.mineCsv(full, full, '只載入最近 200 張', '有 1 張事由讀不到').slice(1)).slice(0, 2), [['有 1 張事由讀不到'], ['只載入最近 200 張']], 'CSV：事由讀不到在第一行、上限提示在第二行');
}

console.log(`\n通過 ${passed}／${passed + failed}`);
process.exit(failed ? 1 : 0);
