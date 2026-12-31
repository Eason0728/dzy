// node test/apv-mine-summary.test.mjs —— 我的單「月份彙整」（月份×單位）的加總與表格；算法沿用清單分段（monthGroups／tally）。全部假資料。
// 隨機那段每次重抽並印種子；E2E_SEED=<n> 重現。
'use strict';

const lib = await import('../modules/approvals/lib.js');
const { monthSummaryHtml } = await import('../modules/approvals/views/mine.js');
const { esc } = await import('../platform/fmt.js');
const { seeded } = await import('./dd/dd1230_lib.mjs');
const { money } = lib;

let passed = 0, failed = 0;
const ok = (c, l, extra) => { if (c) { passed++; console.log('PASS: ' + l); } else { failed++; console.error('FAIL: ' + l + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); } };
const eq = (a, b, l) => ok(JSON.stringify(a) === JSON.stringify(b), l, { got: a, want: b });
const text = (h) => String(h).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

const OWN = { emp: 'DZY901', name: '測試甲', unit_name: '測試辦公室' };
const COST = { unit: 'u-x', unit_name: '測試光復店', brand_name: '測試品牌甲' };
const COST_NAME = '測試品牌甲・測試光復店';
const f = (amount, at, extra) => ({ type: 'unitpay', status: 'done', sender: OWN, amount, created_at: at, ...extra });
const NOV = Date.UTC(2026, 10, 15, 4, 0);
const DEC = Date.UTC(2026, 11, 15, 4, 0);
const cell = (s, month, unit) => (s.months.find((m) => m.month === month) || { cells: [] }).cells[s.units.indexOf(unit)];
const t = (count, total, excluded = 0) => ({ count, total, excluded });

// ── 月份：送出時間的台北月份 ──
{
  const s = lib.monthSummary([
    f(100, Date.UTC(2026, 10, 30, 15, 59)),   // 台北 11/30 23:59
    f(200, Date.UTC(2026, 10, 30, 16, 0)),    // 台北 12/01 00:00（UTC 還在 11 月）
    f(400, Date.UTC(2026, 10, 30, 23, 59)),   // 台北 12/01 07:59
    f(800, Date.UTC(2026, 11, 31, 16, 30))    // 台北 2027/01/01 00:30
  ]);
  eq(s.months.map((m) => m.month), ['2027-01', '2026-12', '2026-11'], '月份新到舊、跨年');
  eq(s.months.map((m) => m.sum.total), [800, 600, 100], '★台北 1 號凌晨（UTC 還在上個月）算在新月份');
}

// ── 哪些單計入：作廢、退回、撤回不計（2026-12-30 Eason 指示，同清單分段小計） ──
{
  const s = lib.monthSummary([
    f(100, DEC), f(200, DEC, { status: 'voided' }), f(400, DEC, { status: 'withdrawn' }), f(800, DEC, { status: 'rejected' }),
    f(1600, DEC, { status: 'signing' }), f(3200, DEC, { status: 'handling' }), f(6400, DEC, { status: 'exception' }),
    f(5, NOV, { status: 'voided', sender: { ...OWN, unit_name: '測試只作廢的店' } })
  ]);
  eq(s.total, t(4, 11300, 4), '★作廢、退回、撤回不計張數與金額，另記不計入張數');
  eq(cell(s, '2026-12', '測試辦公室'), t(4, 11300, 3), '格子只算計入的單');
  eq(s.units, ['測試辦公室'], '★整欄都沒有計入的單：不列這個單位');
  eq(s.months.map((m) => [m.month, m.sum]), [['2026-12', t(4, 11300, 3)], ['2026-11', t(0, 0, 1)]], '★只有不計入的單的月份照樣列一列');
  const gone = lib.monthSummary([f(1, DEC, { status: 'voided' })]);
  eq([gone.units, gone.months.length, gone.total], [[], 1, t(0, 0, 1)], '全部作廢：沒有單位欄、列還在');
  eq(lib.monthSummary([]), { units: [], months: [], colSums: [], total: t(0, 0) }, '空陣列');
}

// ── 單位（同清單分段與單位下拉：有費用歸屬用「品牌・單位」） ──
{
  eq(lib.monthSummary([f(1, DEC, { type: 'advance', cost_unit: COST })]).units, [COST_NAME], '★有歸屬單位：用歸屬的「品牌・單位」');
  eq(lib.monthSummary([f(1, DEC, { type: 'advance' })]).units, ['測試辦公室'], '沒有歸屬單位：用送件人單位');
  eq(lib.monthSummary([{ type: 'unitpay' }]).units, ['未設單位'], '沒有送件人單位');
  const s = lib.monthSummary([
    f(300, DEC, { type: 'advance', cost_unit: COST }),
    f(500, DEC, { sender: { ...OWN, unit_name: COST.unit_name } }),
    f(700, DEC, { type: 'advance', cost_unit: { ...COST, brand_name: '測試品牌乙' } })
  ]);
  eq(s.units.length, 3, '★名稱寫法不同（含品牌、不含品牌、別的品牌）各自一欄，跟下面各單位小計一致');
}

// ── 時間壞掉、缺資料的單：不能讓整頁壞掉 ──
{
  const s = lib.monthSummary([f(1, 1e20), f(2, undefined), f(4, 'abc'), f(8, DEC), { created_at: null }]);
  eq(s.months.map((m) => [m.month, m.label, m.sum.total]), [['2026-12', '2026-12', 8], ['', '日期不明', 7]], '★離譜的數字（1e20）、缺漏、格式壞：都歸「日期不明」排最後，不丟錯');
}

// ── 金額 ──
{
  const s = lib.monthSummary([f(0.1, NOV), f(0.2, NOV), f(8600, DEC), f(null, DEC, { type: 'personnel', status: 'signing' })]);
  eq([money(cell(s, '2026-11', '測試辦公室').total), cell(s, '2026-11', '測試辦公室').count], ['0.3', 2], '小數顯示沒有浮點尾差');
  eq(cell(s, '2026-12', '測試辦公室'), t(2, 8600), '沒有金額的單（人事異動）只算張數');
}

// ── 隨機資料交叉核對：彙整表＝下面各月分段小計（monthGroups）＝tally ──
{
  const R = seeded();
  const { SEED, ri, pick, chance } = R;
  console.log('E2E_SEED=' + SEED);
  const OUT = ['voided', 'rejected', 'withdrawn'];
  const bad = [];
  const want = (c, l, extra) => { if (!c && bad.length < 5) bad.push({ l, extra }); };
  for (let round = 0; round < 60; round++) {
    const forms = Array.from({ length: ri(0, 80) }, () => {
      const x = f(chance(0.1) ? null : ri(1, 200000), chance(0.05) ? undefined : Date.UTC(pick([2026, 2027]), ri(0, 11), ri(1, 28), ri(0, 23)), {
        status: pick(['signing', 'handling', 'done', 'exception'].concat(OUT)),
        sender: { ...OWN, unit_name: pick(['測試辦公室', '測試光復店', '測試央廚', '']) }
      });
      if (chance(0.3)) x.cost_unit = pick([COST, { ...COST, brand_name: '測試品牌乙' }]);
      return x;
    });
    const s = lib.monthSummary(forms);
    const groups = lib.monthGroups(forms, forms);
    const only = (g) => ({ count: g.count, total: g.total, excluded: g.excluded });
    want(JSON.stringify(s.months.map((m) => [m.month, m.label, m.sum])) === JSON.stringify(groups.map((g) => [g.month, g.label, only(g)])), '每列合計＝同月分段的 count／total／excluded', { round });
    want(JSON.stringify(s.total) === JSON.stringify(lib.tally(forms)), '總合計＝tally(shown)', { round });
    const counted = forms.filter((x) => OUT.indexOf(x.status) === -1);
    want(s.total.count === counted.length && s.total.total === counted.reduce((a, x) => a + (x.amount || 0), 0) && s.total.excluded === forms.length - counted.length, '總合計＝逐張相加（本檔自己算）', { round });
    s.months.forEach((m, i) => {
      groups[i].units.forEach((u) => {
        const c = m.cells[s.units.indexOf(u.name)];
        want(c ? c.count === u.count && c.total === u.total : u.count === 0, '格子＝同月分段的各單位小計', { round, month: m.month, unit: u.name });
      });
      want(m.cells.reduce((a, c) => a + c.total, 0) === m.sum.total && m.cells.reduce((a, c) => a + c.count, 0) === m.sum.count, '該列各格相加＝列合計', { round, month: m.month });
    });
    s.units.forEach((u, j) => {
      want(s.colSums[j].count > 0 && s.months.reduce((a, m) => a + m.cells[j].total, 0) === s.colSums[j].total, '欄合計＝該欄各格相加，且至少一張計入', { round, unit: u });
    });
    want(JSON.stringify(s.units) === JSON.stringify(s.units.slice().sort((a, b) => a.localeCompare(b, 'zh-Hant'))), '單位欄排序同分段', { round });
  }
  ok(!bad.length, `60 輪隨機資料：彙整表與清單分段小計一致（E2E_SEED=${SEED}）`, bad);
}

// ── 表格 ──
{
  const forms = [
    f(12000, DEC), f(500, DEC, { status: 'rejected' }),
    f(300, NOV, { type: 'advance', cost_unit: { ...COST, unit_name: '<img src=x onerror=1>' } })
  ];
  const html = monthSummaryHtml(lib.monthSummary(forms), esc);
  ok(!html.includes('<img') && html.includes('&lt;img'), '★單位名稱有跳脫');
  const rows = html.split('<tr').slice(1).map((r) => text('<tr' + r));
  ok(/^月份 .*合計$/.test(rows[0]), '表頭：月份、各單位、合計', rows[0]);
  const note = '（另有作廢／退回／撤回 1 張不計入）';
  const dec = html.split('data-month="2026-12"')[1].split('</tr>')[0];
  ok(dec.includes('<td>1 張<br>12,000 元</td>') && dec.includes('<td>—</td>') && dec.includes(`<td>1 張<br>12,000 元<small>${note}</small></td>`) && dec.split(note).length === 2,
    '★12 月那一列：張數、金額（千分位）、沒單的格子是 —、不計入只在合計欄加註', dec);
  const total = html.split('data-role="apv-ms-total"')[1].split('</tr>')[0];
  ok(total.includes('2 張<br>12,300 元<small>' + note) && total.includes('<td>1 張<br>300 元</td>') && total.split(note).length === 2, '最下一列：各單位合計與總計', total);
  ok(!html.includes('其中退回') && !html.includes('200 張'), '沒有舊的「其中退回」寫法，也不重複放上限提示');
  const voided = monthSummaryHtml(lib.monthSummary([f(9, DEC, { status: 'voided' })]), esc);
  ok(text(voided).includes('2026-12 0 張 0 元 ' + note), '只有作廢單的月份：0 張 0 元＋加註', text(voided));
}

// ── 表格下方那一行（860px 以下看這行，格內加註藏起來） ──
{
  const line = (h) => (h.split('</table></div>')[1].match(/<p data-role="apv-ms-excluded">(.*?)<\/p>/) || [])[1];
  const html = monthSummaryHtml(lib.monthSummary([
    f(1, NOV, { status: 'withdrawn' }), f(2, DEC, { status: 'voided' }), f(4, DEC, { status: 'rejected' }), f(8, DEC),
    f(16, Date.UTC(2026, 9, 15, 4, 0))
  ]), esc);
  eq(line(html), '不計入：2026-12 有 2 張、2026-11 有 1 張（作廢、退回、撤回）', '★下方那行在捲動框外面：月份新到舊、各月張數，沒有不計入的月份不列');
  const none = monthSummaryHtml(lib.monthSummary([f(8, DEC), f(16, NOV)]), esc);
  ok(!none.includes('apv-ms-excluded') && !none.includes('不計入'), '★沒有任何不計入：不輸出那一行', none);
  const evil = { units: [], colSums: [], total: t(0, 0, 1), months: [{ month: '', label: '<img src=x>', cells: [], sum: t(0, 0, 1) }] };
  eq(line(monthSummaryHtml(evil, esc)), '不計入：&lt;img src=x&gt; 有 1 張（作廢、退回、撤回）', '★下方那行的文字有跳脫');
}

// ── 掛上真的「我的單」（假 DOM）：插槽有接上、跟各種篩選走、數字同下面分段、收合區塊只建一次、手機預設收起 ──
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
    const body = slot.querySelector('[data-role="apv-ms-body"]');
    let built = 0, shell = '';
    Object.defineProperty(slot, 'innerHTML', { get: () => shell, set: (v) => { shell = v; built++; slot.firstElementChild = {}; } });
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
    const pickSel = (id, value) => el.querySelector(id).on.change({ target: { value } });
    const list = () => el.querySelector('[data-role="apv-list"]').innerHTML;
    return { slot, body, built: () => built, shell: () => shell, table: () => text(body.innerHTML), list, chip, search, pickSel, state, un };
  };
  const forms = [
    f(8600, DEC, { id: 'A1' }),
    f(400, NOV, { id: 'A2', sender: { ...OWN, name: '測試乙' }, status: 'voided' }),
    f(300, NOV, { id: 'A3', type: 'advance', cost_unit: COST, sender: { ...OWN, name: '測試乙' } })
  ];
  let s = await screen(false, forms);
  ok(s.slot.hidden === false && s.shell().includes('<summary>月份彙整</summary>') && / open>/.test(s.shell()), '★電腦：清單上方有「月份彙整」、預設展開', s.shell());
  ok(s.table().includes('2 張 8,900 元') && s.list().includes('2026-12・1 張・小計 8,600 元') && s.list().includes('2026-11・1 張・小計 300 元'), '總計 2 張 8,900（作廢不算），跟下面分段小計同一批', s.table());
  s.pickSel('#apl-month', '2026-11');
  ok(!s.table().includes('8,600') && s.table().includes('1 張 300 元'), '★月份下拉：表跟著變', s.table());
  s.pickSel('#apl-month', '');
  s.pickSel('#apl-unit', COST_NAME);
  ok(!s.table().includes('8,600') && s.body.innerHTML.includes(`<th>${COST_NAME}</th>`) && !s.body.innerHTML.includes('<th>測試辦公室</th>'), '★單位下拉：表跟著變', s.table());
  s.pickSel('#apl-unit', '');
  s.pickSel('#apl-type', 'advance');
  ok(!s.table().includes('8,600') && s.table().includes('1 張 300 元'), '★種類下拉：表跟著變', s.table());
  s.pickSel('#apl-type', '');
  s.search('測試乙');
  ok(s.table().includes('1 張 300 元') && !s.body.innerHTML.includes('8,600') && s.built() === 1, '★搜尋後表跟著變；收合區塊沒有重建（使用者收合狀態保留）');
  s.search('沒有這種單');
  ok(s.slot.hidden === true, '★篩到一張都沒有：整張表不顯示');
  s.search('');
  await s.chip('voided');
  ok(s.slot.hidden === false && s.table().includes('2026-11 0 張 0 元 （另有作廢／退回／撤回 1 張不計入）'), '★狀態篩「作廢」：列還在、0 張 0 元＋加註', s.table());
  await s.chip('');
  ok(s.slot.hidden === false && s.built() === 1 && s.table().includes('2 張 8,900 元'), '回到全部：表回來');
  s.state.fail = true;
  await s.chip('done');
  ok(s.slot.hidden === true, '清單讀取失敗：不留上一批的數字');
  s.search('測試乙');
  const afterSearch = s.slot.hidden;
  s.search('');
  s.pickSel('#apl-month', '2026-11');
  const afterPick = s.slot.hidden;
  s.pickSel('#apl-month', '');
  eq([afterSearch, afterPick, s.slot.hidden], [true, true, true], '★讀取失敗後搜尋、換篩選：彙整表仍然藏著，不帶上一批數字出現');
  s.state.fail = false;
  forms.splice(0, forms.length, f(777, DEC, { id: 'A9' }));
  await s.chip('');
  s.search('A9');
  ok(s.slot.hidden === false && s.table().includes('1 張 777 元') && !s.table().includes('8,600') && !s.table().includes('300'), '★失敗後重試成功：只顯示新一批的數字', s.table());
  s.un();

  // 兩次重讀重疊：先發的那次成功、後發的那次失敗 → 畫面是錯誤訊息，之後搜尋也不能畫出先那批的彙整
  s = await screen(false, [f(8600, DEC, { id: 'C1', status: 'handling' })]);
  const first = s.chip('');          // 沒篩狀態只打一次請求：發出當下 fail＝false → 成功
  s.state.fail = true;
  const failedLater = s.chip('handling');
  await Promise.all([first, failedLater]);
  ok(s.list().includes('data-role="apv-error"'), '重讀重疊：後一次失敗，清單是錯誤訊息', s.list());
  s.search('C1');
  ok(s.slot.hidden === true, '★重讀重疊、後一次失敗：搜尋後彙整表仍藏著');
  s.un();

  s = await screen(true, Array.from({ length: lib.LIST_CAP }, (_, i) => f(1, DEC, { id: `B${i}` })));
  ok(s.shell().includes('<summary>') && !/ open>/.test(s.shell()), '★手機：預設收起');
  ok(s.list().split('data-role="apv-cap"').length === 2 && !s.body.innerHTML.includes('200 張・') && !s.body.innerHTML.includes('只'), '★載到 200 張：上限提示只有清單那一則');
  s.un();
  s = await screen(false, []);
  ok(s.slot.hidden === true && s.built() === 0, '一張單都沒有：不顯示');
  s.un();
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
