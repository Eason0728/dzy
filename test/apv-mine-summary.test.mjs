// node test/apv-mine-summary.test.mjs —— 我的單「月份彙整」（月份×單位）的加總與表格。全部假資料。
'use strict';

const lib = await import('../modules/approvals/lib.js');
const { monthSummaryHtml } = await import('../modules/approvals/views/mine.js');
const { esc } = await import('../platform/fmt.js');

let passed = 0, failed = 0;
const ok = (c, l, extra) => { if (c) { passed++; console.log('PASS: ' + l); } else { failed++; console.error('FAIL: ' + l + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); } };
const eq = (a, b, l) => ok(JSON.stringify(a) === JSON.stringify(b), l, { got: a, want: b });
const text = (h) => String(h).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

const OWN = { emp: 'DZY901', name: '測試甲', unit_name: '測試辦公室' };
const COST = { unit: 'u-x', unit_name: '測試光復店', brand_name: '測試品牌甲' };
const f = (amount, at, extra) => ({ type: 'unitpay', status: 'done', sender: OWN, amount, created_at: at, ...extra });
const NOV = Date.UTC(2026, 10, 15, 4, 0);
const DEC = Date.UTC(2026, 11, 15, 4, 0);
const cell = (s, month, unit) => (s.months.find((m) => m.month === month) || { cells: new Map() }).cells.get(unit);
const t = (count, amount, rejected = 0) => ({ count, amount, rejected });

// ── 月份：送出時間的台北月份 ──
{
  const s = lib.monthSummary([
    f(100, Date.UTC(2026, 10, 30, 15, 59)),   // 台北 11/30 23:59
    f(200, Date.UTC(2026, 10, 30, 16, 0)),    // 台北 12/01 00:00（UTC 還在 11 月）
    f(400, Date.UTC(2026, 10, 30, 23, 59)),   // 台北 12/01 07:59
    f(800, Date.UTC(2026, 11, 31, 16, 30))    // 台北 2027/01/01 00:30
  ]);
  eq(s.months.map((m) => m.month), ['2027-01', '2026-12', '2026-11'], '月份新到舊、跨年');
  eq(s.months.map((m) => m.sum.amount), [800, 600, 100], '★台北 1 號凌晨（UTC 還在上個月）算在新月份');
}

// ── 哪些單算、退回另記 ──
{
  const s = lib.monthSummary([
    f(100, DEC), f(200, DEC, { status: 'voided' }), f(400, DEC, { status: 'withdrawn' }), f(800, DEC, { status: 'rejected' }),
    f(1600, DEC, { status: 'signing' }), f(3200, DEC, { status: 'handling' }), f(6400, DEC, { status: 'exception' })
  ]);
  eq(s.total, t(5, 12100, 1), '★作廢、撤回不算；退回照算且有退回張數');
  eq(cell(s, '2026-12', '測試辦公室'), t(5, 12100, 1), '格子也帶退回張數');
  eq(lib.monthSummary([f(1, DEC, { status: 'voided' })]), { months: [], units: [], total: t(0, 0) }, '全部作廢＝空的');
  eq(lib.monthSummary([]), { months: [], units: [], total: t(0, 0) }, '空陣列');
}

// ── 單位 ──
{
  eq(lib.unitOfForm(f(1, DEC, { type: 'advance', cost_unit: COST })), '測試光復店', '★個人代墊有歸屬單位：用歸屬單位的單位名稱（不帶品牌）');
  eq(lib.unitOfForm(f(1, DEC, { type: 'advance' })), '測試辦公室', '個人代墊沒有歸屬單位：用送件人單位');
  // 後端只有個人代墊會回 cost_unit；就算別的單種帶了也照後端 apvCostUnitOf_ 的規則用送件人單位
  for (const type of ['unitpay', 'travel', 'expense', 'purchase', 'personnel']) eq(lib.unitOfForm(f(1, DEC, { type, cost_unit: COST })), '測試辦公室', `${type}：用送件人單位`);
  eq(lib.unitOfForm({ type: 'unitpay' }), '未設單位', '沒有送件人單位');
}

{
  const s = lib.monthSummary([
    f(300, DEC, { type: 'advance', cost_unit: COST }),                        // 走歸屬單位
    f(500, DEC, { sender: { ...OWN, unit_name: COST.unit_name } })            // 走送件人單位（調到該單位之後自己送）
  ]);
  eq(s.units.map((u) => u.unit), ['測試光復店'], '★同一單位一張走歸屬、一張走送件人：只有一欄');
  eq(cell(s, '2026-12', '測試光復店'), t(2, 800), '★張數與金額相加');
}

// ── 時間壞掉的單：不能讓整頁壞掉 ──
{
  const s = lib.monthSummary([f(1, 1e20), f(2, undefined), f(4, 'abc'), f(8, DEC)]);
  eq(s.months.map((m) => [m.month, m.sum.amount]), [['2026-12', 8], ['', 7]], '★離譜的數字（1e20）、缺漏、格式壞：都歸「—」，不丟錯');
}

// ── 合計：列＝欄＝總計＝逐張相加 ──
{
  const forms = [
    f(0.1, NOV), f(0.2, NOV), f(8600, DEC), f(300, DEC, { type: 'advance', cost_unit: COST }), f(1200, NOV, { type: 'advance', cost_unit: COST }),
    f(null, DEC, { type: 'personnel', status: 'signing' }), f(999, DEC, { status: 'voided' })
  ];
  const s = lib.monthSummary(forms);
  const sum = (arr, k) => arr.reduce((a, x) => a + Math.round(x[k] * 100), 0) / 100;
  const alive = forms.filter((x) => x.status !== 'voided');
  const byHand = { count: alive.length, amount: alive.reduce((a, x) => a + Math.round((x.amount || 0) * 100), 0) / 100 };
  eq([s.total.count, s.total.amount], [byHand.count, byHand.amount], '★總計＝逐張相加（作廢除外）');
  eq([sum(s.months.map((m) => m.sum), 'count'), sum(s.months.map((m) => m.sum), 'amount')], [byHand.count, byHand.amount], '★各月合計相加＝總計');
  eq([sum(s.units.map((u) => u.sum), 'count'), sum(s.units.map((u) => u.sum), 'amount')], [byHand.count, byHand.amount], '★各單位合計相加＝總計');
  for (const m of s.months) eq(sum(Array.from(m.cells.values()), 'amount'), m.sum.amount, `${m.month}：該列各格相加＝月合計`);
  for (const u of s.units) eq(sum(s.months.map((m) => m.cells.get(u.unit)).filter(Boolean), 'amount'), u.sum.amount, `${u.unit}：該欄各格相加＝單位合計`);
  eq(cell(s, '2026-11', '測試辦公室'), t(2, 0.3), '小數用整數分累加，沒有浮點尾差');
  eq(cell(s, '2026-12', '測試辦公室'), t(2, 8600), '沒有金額的單（人事異動）只算張數');
  eq(s.units.map((u) => u.unit), ['測試辦公室', '測試光復店'].sort((a, b) => a.localeCompare(b, 'zh-Hant')), '單位欄照單位下拉的排序法');
}

// ── 表格 ──
{
  const s = lib.monthSummary([
    f(12000, DEC), f(500, DEC, { status: 'rejected' }),
    f(300, NOV, { type: 'advance', cost_unit: { ...COST, unit_name: '<img src=x onerror=1>' } })
  ]);
  const html = monthSummaryHtml(s, false, esc);
  ok(!html.includes('<img') && html.includes('&lt;img'), '★單位名稱有跳脫');
  const rows = html.split('<tr').slice(1).map((r) => text('<tr' + r));
  ok(/^月份 .*合計$/.test(rows[0]), '表頭：月份、各單位、合計', rows[0]);
  const dec = html.split('data-month="2026-12"')[1].split('</tr>')[0];
  ok(dec.includes('2 張<br>12,500 元<br><small>其中退回 1 張</small>') && dec.includes('<td>—</td>'), '12 月那一列：張數、金額（千分位）、退回張數、沒單的格子是 —', dec);
  const total = html.split('data-role="apv-ms-total"')[1].split('</tr>')[0];
  ok(total.includes('3 張<br>12,800 元') && total.includes('1 張<br>300 元'), '最下一列：各單位合計與總計', total);
  ok(!html.includes('只統計'), '沒截斷不顯示那行字');
  ok(monthSummaryHtml(s, true, esc).includes(`只統計最近 ${lib.LIST_MAX} 張`) && lib.LIST_MAX === 200, '截斷時顯示「只統計最近 200 張」');
}

// ── 掛上真的「我的單」（假 DOM，寫法同 apv-sign-batch）：插槽有接上、跟篩選走、收合區塊只建一次、手機預設收起 ──
{
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const node = () => {
    const kids = new Map();
    const n = { on: {}, hidden: true, innerHTML: '', textContent: '', value: '',
      addEventListener: (k, fn) => { n.on[k] = fn; }, removeEventListener() {}, setAttribute() {}, getAttribute: () => '', removeAttribute() {},
      querySelectorAll: () => [], querySelector: (sel) => { if (!kids.has(sel)) kids.set(sel, node()); return kids.get(sel); } };
    return n;
  };
  const screen = async (phone, forms) => {
    globalThis.window = { addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: phone }) };
    const el = node();
    const slot = el.querySelector('[data-role="apv-top"]');
    const body = node();
    let built = 0, shell = '';
    Object.defineProperty(slot, 'innerHTML', { get: () => shell, set: (v) => { shell = v; built++; slot.firstElementChild = { lastElementChild: body }; } });
    const state = { fail: false };
    const { mountMine } = await import('../modules/approvals/views/mine.js');
    const un = mountMine(el, { fmt: { esc, date: () => '2026-12-31', datetime: () => '2026-12-31 10:00' }, nav() {}, ui: { toast() {} },
      api: { call: async (_m, action, p) => {
        if (action !== 'apvMine') return { ok: true, data: {} };
        return state.fail ? { ok: false, error: 'server' } : { ok: true, data: { forms: forms.filter((x) => !p.status || x.status === p.status) } };
      } } });
    await tick(); await tick();
    const chip = async (status) => { el.querySelector('.apl-root').on.click({ target: { closest: (sel) => (sel === '[data-s]' ? { getAttribute: () => status } : null) } }); await tick(); await tick(); };
    const search = (value) => el.querySelector('#apl-q').on.input({ target: { value } });
    return { slot, body, built: () => built, shell: () => shell, chip, search, state, un };
  };
  const forms = [
    f(8600, DEC, { id: 'A1', sender: { ...OWN, name: '測試甲' } }),
    f(400, NOV, { id: 'A2', sender: { ...OWN, name: '測試乙' }, status: 'voided' }),
    f(300, NOV, { id: 'A3', sender: { ...OWN, name: '測試乙' } })
  ];
  let s = await screen(false, forms);
  ok(s.slot.hidden === false && s.shell().includes('<summary>月份彙整</summary>') && / open>/.test(s.shell()), '★電腦：清單上方有「月份彙整」、預設展開', s.shell());
  ok(text(s.body.innerHTML).includes('2 張 8,900 元'), '總計 2 張 8,900（作廢不算）', text(s.body.innerHTML));
  s.search('測試乙');
  ok(text(s.body.innerHTML).includes('1 張 300 元') && !s.body.innerHTML.includes('8,600') && s.built() === 1, '★搜尋後表跟著變；收合區塊沒有重建（使用者收合狀態保留）');
  s.search('');
  await s.chip('voided');
  ok(s.slot.hidden === true, '★篩到只剩作廢：整張表不顯示');
  await s.chip('');
  ok(s.slot.hidden === false && s.built() === 1, '回到全部：表回來');
  s.state.fail = true;
  await s.chip('done');
  ok(s.slot.hidden === true, '清單讀取失敗：不留上一批的數字');
  s.un();

  s = await screen(true, Array.from({ length: 200 }, (_, i) => f(1, DEC, { id: `B${i}` })));
  ok(s.shell().includes('<summary>') && !/ open>/.test(s.shell()), '★手機：預設收起');
  ok(s.body.innerHTML.includes('只統計最近 200 張'), '★載到 200 張：註明只統計最近 200 張');
  s.un();
  s = await screen(false, []);
  ok(s.slot.hidden === true && s.built() === 0, '一張單都沒有：不顯示');
  s.un();
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
