/**
 * 損益試算「本月損益」純函式（modules/pnl/views/month-lib.js）：排版分組、還缺哪些、庫存兩格、淨利拆法、輸入檢查
 */
import assert from 'node:assert/strict';
import { buildSheet, itemActions, listItemRemovable, netCard, missingIds, finalizeLists, parseAmount, sourceName, showName, stockName, monthShortText, nextMonth, entryNote, supersededText } from '../modules/pnl/views/month-lib.js';

let n = 0;
const t = (name, fn) => { fn(); n++; console.log('PASS ' + name); };
const A = (acc_id, block, name, mode, params, in_pnl) => ({ acc_id, block, name, mode, params: params || {}, active: true, in_pnl: in_pnl !== false, sort: Number(acc_id.slice(1)) });
const E = (acc_id, amount, source, extra) => Object.assign({ row_id: 'r' + acc_id, acc_id, amount, source: source || '手動', split_months: 1, void: false }, extra || {});
const rowsOf = (sheet) => Object.fromEntries(sheet.groups.flatMap((g) => g.sections.flatMap((s) => s.rows.map((r) => [r.id, r]))));
const M = '2026-11';

t('輸入：千分位、全形、NT$ 都收；負數與文字擋；空白＝清空', () => {
  assert.deepEqual(parseAmount('1,234.5'), { amount: 1234.5 });
  assert.deepEqual(parseAmount('ＮＴ＄１２０元'), { amount: 120 });
  assert.deepEqual(parseAmount('0'), { amount: 0 });
  assert.deepEqual(parseAmount('  '), { empty: true });
  // 小數照原樣存（跟引擎、舊輸入表單一樣不進位），畫面才取兩位；改到一半的千分位（1,0000）也收
  [['20395.0666', 20395.0666], ['20,395.0666', 20395.0666], ['1.234', 1.234], ['.5', 0.5], ['100.', 100], ['1,234', 1234], ['12,345.6', 12345.6], ['1,234,567', 1234567], ['1,234.', 1234], ['ＮＴ＄１，２３４', 1234], ['NT$ 12,345.678', 12345.678]].forEach(([x, v]) => assert.deepEqual(parseAmount(x), { amount: v }, x));
  [['-5', '負數'], ['(500)', '負數'], ['abc', '「a」'], ['1e5', '「e」'], ['120塊', '「塊」'], ['1.2.3', '小數點只能有一個'], ['1.234,5', '小數點後面'], ['.', '請輸入數字'], ['1,5', '每三位'], ['1,23', '每三位'], ['12,34', '每三位'], ['1,0000', '每三位'], ['1234,567', '每三位'], ['1,2345', '每三位'], ['0,123', '每三位'], [',5', '每三位'], ['1,,234', '每三位'], ['1,234,56', '每三位'], ['１，５', '每三位']].forEach(([x, m]) => assert.ok(parseAmount(x).error.includes(m), x));
});
t('名稱與來源用看得懂的字', () => {
  assert.equal(showName('請款-雜支'), '費用請款－雜支');
  assert.equal(showName('管理者改過的名字'), '管理者改過的名字');
  assert.equal(stockName('制服－上個月'), '制服');
  assert.equal(stockName('食材-本月庫存'), '食材庫存盤點');   // 2026-12-07 庫存→庫存盤點（只改顯示）
  assert.equal(stockName('包材-上月庫存'), '包材庫存盤點');
  assert.equal(stockName('影印費-本月庫存盤點'), '影印費庫存盤點');
  assert.deepEqual(['匯入:POS自動', '連接器:薪資計算', '系統帶入:薪資計算', '連接器:現金帳', '匯入:T02', '匯入:費用請款', '固定'].map(sourceName), ['POS', '薪酬計算', '薪酬計算', '現金帳', '匯入檔案', '費用請款', '每月固定']);
  assert.equal(monthShortText('2026-10', M), '10 月');
  assert.equal(monthShortText('2025-12', M), '2025 年 12 月');
  assert.equal(nextMonth('2026-12'), '2027-01');
});

t('匯款清單推進來的明細（2026-12-08 自動讓位）：來源名稱、備註去單號、被取代那筆的字', () => {
  assert.deepEqual(['匯入:費用請款:例行款', '匯入:費用請款:手動匯款', '匯入:費用請款'].map(sourceName), ['匯款（例行款）', '匯款（手動）', '費用請款']);
  assert.equal(entryNote({ source: '匯入:費用請款:例行款', note: '[APV-261208-001] 12 月店面租金，12/05 匯款' }), '12 月店面租金，12/05 匯款');
  assert.equal(entryNote({ source: '匯入:費用請款', note: '[APV-261101-003] 冷藏櫃' }), '[APV-261101-003] 冷藏櫃', '單位請款照舊留單號');
  const sx = supersededText({ source: '固定', amount: 85000, by: '已由 12/05 匯款取代' });
  assert.equal(sx.head + sx.tail, '每月固定 85,000，已由 12/05 匯款取代');
  const sh = supersededText({ source: '匯入:費用請款:例行款', amount: 1830, by: '已由自己填的金額取代' });
  assert.equal(sh.head + sh.tail, '匯款（例行款） 1,830，已由自己填的金額取代');
  assert.equal(supersededText({ source: '手動', amount: 1, note: '打錯 作廢：已由新單取代' }), null, '只看 by，不看備註字');
});

const SHARED = [A('A001', '營收', '內用外帶其他', '匯入'), A('A006', '營收', '營業額', '公式', {}, false), A('A007', '食材', '鮮味嘉', '手動'), A('A008', '食材', '沒用過', '手動'),
  A('A020', '食材', '食材-上月庫存', '手動', { carry_from: 'A021' }), A('A021', '食材', '食材-本月庫存', '手動', { sign: -1 }),
  A('A031', '人事', '薪資-正職', '連接器'), A('A084', '不可控', '租金', '固定'), A('A085', '不可控', '自己填的固定', '固定')];
const shop = (extra) => Object.assign({
  status: '草稿', manual_fixed: ['A085'], prefill: { A085: { month: '2026-10', amount: 900, split_months: 1 } }, prev: { accounts: { A007: 50, A031: 10 } },
  entries: [E('A001', 1000, '匯入:POS自動'), E('A007', 100), E('A084', 200, '固定')],
  result: { accounts: { A001: 1000, A006: 1000, A007: 100, A008: 0, A020: 0, A021: 0, A031: 0, A084: 200, A085: 0 }, blocks: { 營收: 1000, 食材: 100, 包材: 0, 人事: 0, 可控: 0, 不可控: 200, 營業稅: 50, 營業外收入: 10 }, net_profit: 660, pending: ['A008', 'A031', 'A020', 'A021', 'A085'] }
}, extra || {});

t('一般門市：自己填／自動分開，沒用過的收起來，還缺只算用過的', () => {
  const s = buildSheet({ data: shop(), accounts: SHARED, month: M, thisMonth: M });
  const r = rowsOf(s);
  assert.equal(r.A001.kind, 'auto'); assert.equal(r.A001.source, 'POS');
  assert.equal(r.A007.kind, 'input'); assert.equal(r.A007.amount, 100);
  assert.equal(r.A084.kind, 'calc');
  assert.equal(r.A085.kind, 'input'); assert.equal(r.A085.prefill.amount, 900); assert.equal(r.A085.miss, true);
  assert.ok(!r.A006 && !r.A008);
  assert.deepEqual(s.groups[1].sections[0].hidden.map((x) => x.id), ['A008']);
  assert.deepEqual(s.missing.map((x) => x.id), ['A085']);
  assert.deepEqual([s.income, s.expense, s.net], [1000, 300, 660]);
  assert.deepEqual(s.lines.map((l) => l[1]), [1000, -300, -50, 10, 660]);
});
t('系統還會帶入的：本月不算還缺，過了這個月還沒帶入才算', () => {
  assert.deepEqual(missingIds(shop(), SHARED, M, M), ['A085']);
  assert.deepEqual(missingIds(shop(), SHARED, M, '2026-12'), ['A031', 'A085']);
  const f = finalizeLists(shop(), SHARED);
  assert.deepEqual(f.ask, ['A031', 'A085']);
  assert.deepEqual(f.rest, ['A008', 'A020', 'A021']);
});
t('公式科目待補（requires，例：總公司-包材等總公司帳單）：不列還缺、定稿不另外問', () => {
  const accs = SHARED.concat([A('A023', '包材', '總公司帳單', '手動', { fee: 0 }, false), A('A024', '包材', '總公司-包材', '公式', { formula: 'A023 - A087 - A085', requires: ['A023'] })]);
  const d = shop({ prev: { accounts: { A007: 50, A031: 10, A023: 19430, A024: 11650 } } });
  d.result.pending = d.result.pending.concat(['A023', 'A024']);
  d.result.accounts.A023 = 0; d.result.accounts.A024 = 0;
  assert.deepEqual(missingIds(d, accs, M, M), ['A085', 'A023']);
  const f = finalizeLists(d, accs);
  assert.ok(f.ask.includes('A023') && !f.ask.includes('A024'));
  assert.ok(f.rest.includes('A024'));
  const r = rowsOf(buildSheet({ data: d, accounts: accs, month: M, thisMonth: M }));
  assert.equal(r.A023.miss, true);
  assert.ok(!r.A024, '總公司-包材照舊不顯示（計算用）');
});
t('總公司帳單手填 0（Eason 2026-12-09：算待補）：總公司帳單列還缺；定稿畫面問它、送給後端的是總公司-包材', () => {
  const accs = SHARED.concat([A('A023', '包材', '總公司帳單', '手動', { fee: 0 }, false), A('A024', '包材', '總公司-包材', '公式', { formula: 'A023 - A087 - A085', requires: ['A023'] })]);
  const d = shop({ prev: { accounts: { A007: 50, A031: 10, A023: 19430, A024: 11650 } } });
  d.entries = d.entries.concat([{ acc_id: 'A023', amount: 0, source: '手動', void: false, store_id: 'S01', month: M }]);
  d.result.pending = d.result.pending.concat(['A024']);   // 後端：A023 有明細不待補，待補的是 A024
  d.result.accounts.A023 = 0; d.result.accounts.A024 = 0;
  assert.deepEqual(missingIds(d, accs, M, M), ['A085', 'A023']);
  const r = rowsOf(buildSheet({ data: d, accounts: accs, month: M, thisMonth: M }));
  assert.equal(r.A023.miss, true);
  const f = finalizeLists(d, accs);
  assert.ok(f.ask.includes('A023'));
  assert.ok(f.rest.includes('A024') && !f.restShown.includes('A024'), '總公司-包材不算進「另外 N 項沒用過」');
  const sent = f.send(f.ask);
  assert.ok(sent.includes('A024') && !sent.includes('A023'), '只送後端待補清單裡的');
  assert.ok(sent.every((id) => d.result.pending.includes(id)));
});
t('總公司帳單有正數：不列還缺（不受影響）', () => {
  const accs = SHARED.concat([A('A023', '包材', '總公司帳單', '手動', { fee: 0 }, false), A('A024', '包材', '總公司-包材', '公式', { formula: 'A023 - A087 - A085', requires: ['A023'] })]);
  const d = shop({ prev: { accounts: { A023: 19430 } } });
  d.result.accounts.A023 = 19430;
  assert.ok(!missingIds(d, accs, M, M).includes('A023'));
});
t('從沒用過總公司帳單的單位：不列還缺，總公司-包材照樣隨定稿送出', () => {
  const accs = SHARED.concat([A('A023', '包材', '總公司帳單', '手動', { fee: 0 }, false), A('A024', '包材', '總公司-包材', '公式', { formula: 'A023 - A087 - A085', requires: ['A023'] })]);
  const d = shop();
  d.result.pending = d.result.pending.concat(['A023', 'A024']);
  assert.ok(!missingIds(d, accs, M, M).includes('A023'));
  const f = finalizeLists(d, accs);
  assert.ok(f.send([]).includes('A024') && f.send([]).includes('A023'));
});
t('第一次用的單位：手動科目全部列出來，不算還缺；填過的列不會突然消失', () => {
  const d = shop({ prefill: {}, prev: null, entries: [], result: { accounts: {}, blocks: {}, net_profit: 0, pending: ['A007', 'A008'] } });
  const r = rowsOf(buildSheet({ data: d, accounts: SHARED, month: M, thisMonth: M }));
  assert.ok(r.A007 && r.A008 && r.A021);
  assert.equal(missingIds(d, SHARED, M, M).length, 0);
  assert.ok(rowsOf(buildSheet({ data: shop(), accounts: SHARED, month: M, thisMonth: M, shown: new Set(['A008']) })).A008);
});

const OWN = [A('A201', '營收', '新竹光復店', '手動', { group: '營業收入' }), A('A211', '可控', '中鼎系統', '手動', { group: '雜項支出', fee: 1 }),
  A('A223', '人事', '底薪', '連接器', { group: '人事', sub: '薪資' }), A('A224', '人事', '減：支援收入', '手動', { group: '人事', optional: true, sign: -1 }),
  A('A231', '包材', '制服－上個月', '手動', { group: '庫存', carry_from: 'A232', pair: 'A232' }), A('A232', '包材', '制服－這個月', '手動', { group: '庫存', sign: -1, pair: 'A231' })];
t('自己清單的單位：淨利與實際耗用淨利分開，庫存兩格一列，中項照檔案', () => {
  const s = buildSheet({ data: {
    status: '草稿', own_accounts: true, accounts: OWN, entries: [E('A201', 5000), E('A211', 400), E('A231', 1000, '上月結轉'), E('A232', 900)], suggest: {}, prefill: {}, prev: null,
    subs: [{ sub: 'G001', group: '人事', name: '教育訓練' }],
    result: { accounts: { A201: 5000, A211: 401, A223: 0, A224: 0, A231: 1000, A232: -900 }, blocks: { 營收: 5000, 可控: 401, 包材: 100 }, net_profit: 4499, pending: ['A223'] }
  }, accounts: SHARED, month: M, thisMonth: M });
  assert.deepEqual(s.groups.map((g) => [g.title, g.sum]), [['營業收入', 5000], ['雜項支出', 401], ['人事', 0], ['庫存盤點', 100]]);
  assert.deepEqual([s.income, s.expense, s.net, s.real], [5000, 401, 4599, 4499]);
  assert.deepEqual(s.groups[2].sections.map((x) => x.name || '（沒分組）'), ['薪資', '教育訓練', '（沒分組）']);
  const r = rowsOf(s).A232;
  assert.equal(r.kind, 'stock'); assert.equal(r.name, '制服'); assert.equal(r.last.amount, 1000); assert.equal(r.amount, 900);
});
t('淨利卡片：有庫存資料→大字耗用淨利（算進庫存後）、小字「淨利 …」；負數大字紅；沒庫存資料→維持原本淨利', () => {
  const fmt = (n) => (n < 0 ? '−' : '') + Math.abs(n).toLocaleString('en-US');
  const own = (accounts, entries, res) => buildSheet({ data: { status: '草稿', own_accounts: true, accounts, entries, suggest: {}, prefill: {}, prev: null, subs: [], result: res }, accounts: SHARED, month: M, thisMonth: M });
  // 主管範例：淨利 −65,035、算進庫存後 −85,117
  const neg = own(OWN, [E('A201', 100000), E('A211', 165035), E('A231', 30000), E('A232', 9918)], { accounts: { A201: 100000, A211: 165035, A231: 30000, A232: -9918 }, blocks: { 營收: 100000, 可控: 165035, 包材: 20082 }, net_profit: -85117, pending: [] });
  assert.deepEqual([neg.net, neg.real], [-65035, -85117]);
  assert.deepEqual(netCard(neg, fmt), { title: '耗用淨利', big: '−85,117', small: '淨利 −65,035', neg: true });
  const pos = own(OWN, [E('A201', 5000), E('A211', 400), E('A231', 1000, '上月結轉'), E('A232', 900)], { accounts: { A201: 5000, A211: 401, A231: 1000, A232: -900 }, blocks: { 營收: 5000, 可控: 401, 包材: 100 }, net_profit: 4499, pending: [] });
  assert.deepEqual(netCard(pos, fmt), { title: '耗用淨利', big: '4,499', small: '淨利 4,599', neg: false });
  // 耗用淨利是負、淨利是正：顏色跟著大字（耗用淨利）
  assert.equal(netCard({ own: true, net: 500, real: -200, estimated: false }, fmt).neg, true);
  assert.equal(netCard({ own: true, net: -500, real: 200, estimated: false }, fmt).neg, false);
  assert.equal(netCard({ own: true, net: 500, real: 400, estimated: true }, fmt).small, '淨利 500，含估算');
  // 沒有庫存資料：維持淨利
  const noStock = own(OWN.filter((a) => !a.params.pair), [E('A201', 5000), E('A211', 400)], { accounts: { A201: 5000, A211: 401 }, blocks: { 營收: 5000, 可控: 401 }, net_profit: 4599, pending: [] });
  assert.equal(noStock.real, null);
  assert.deepEqual(netCard(noStock, fmt), { title: '淨利', big: '4,599', small: '', neg: false });
  assert.deepEqual(netCard({ own: false, net: -3, real: null, estimated: true }, fmt), { title: '淨利', big: '−3', small: '已扣營業稅、加其他收入，含估算', neg: true });
});
t('自己清單的單位：換清單前自己加的其他收入列在營業收入，收入合計也算進去', () => {
  const s = buildSheet({ data: {
    status: '草稿', own_accounts: true, accounts: OWN.concat(A('U001', '營業外收入', '利息', '手動', { group: '營業收入', custom: true })), entries: [E('A201', 5000), E('U001', 50)], suggest: {}, prefill: {}, prev: null, subs: [],
    result: { accounts: { A201: 5000, U001: 50 }, blocks: { 營收: 5000, 營業外收入: 50 }, net_profit: 5050, pending: [] }
  }, accounts: SHARED, month: M, thisMonth: M });
  assert.deepEqual([s.groups[0].sum, s.income, s.expense, s.net], [5050, 5050, 0, 5050]);
});
t('兩筆以上、分攤的要點開看；手動科目被系統寫入的不給直接改', () => {
  const d = shop({ entries: [E('A007', 100), E('A007', 50, '手動', { row_id: 'x' }), E('A085', 1200, '手動', { split_months: 12 }), E('A008', 30, '匯入:進貨系統')] });
  const r = rowsOf(buildSheet({ data: d, accounts: SHARED, month: M, thisMonth: M }));
  assert.equal(r.A007.kind, 'multi'); assert.equal(r.A085.kind, 'multi');
  assert.equal(r.A008.kind, 'auto'); assert.equal(r.A008.source, '貨單系統');
});
t('同仁自負額（代扣代繳）不計入費用：保險費用小計 5,935，人事與淨利都不含 1,228；項目照樣列出可填', () => {
  // 畫面這組數字：勞保 2,651、健保 1,466、退休金 1,818、負責人勞健保 0＋自己加的「同仁自負額（代扣代繳）」1,228（後端這個月起不計入損益 → in_pnl:false）
  const ins = (inPnl) => [A('A031', '人事', '底薪', '連接器', { group: '人事', sub: '薪資' }),
    A('A041', '人事', '勞保費', '連接器', { group: '人事', sub: '保險費用' }), A('A042', '人事', '健保費', '連接器', { group: '人事', sub: '保險費用' }),
    A('A043', '人事', '退休金', '連接器', { group: '人事', sub: '保險費用' }), A('A044', '人事', '負責人勞健保費', '連接器', { group: '人事', sub: '保險費用', optional: true, hide_empty: true }),
    A('U001', '人事', '同仁自負額（代扣代繳）', '手動', { group: '人事', sub: '保險費用', custom: true, not_in_pnl_from: M }, inPnl)];
  const entries = [E('A031', 36000, '系統帶入:薪資計算'), E('A041', 2651, '系統帶入:薪資計算'), E('A042', 1466, '系統帶入:薪資計算'), E('A043', 1818, '系統帶入:薪資計算'), E('U001', 1228)];
  const build = (inPnl, labor) => buildSheet({ data: { status: '草稿', own_accounts: true, accounts: ins(inPnl), entries, suggest: {}, prefill: {}, prev: null, subs: [],
    result: { accounts: { A031: 36000, A041: 2651, A042: 1466, A043: 1818, U001: 1228 }, blocks: { 人事: labor }, net_profit: -labor, pending: [] } }, accounts: SHARED, month: M, thisMonth: M });
  const sec = (sheet) => sheet.groups.find((g) => g.key === '人事').sections.find((x) => x.key === '保險費用');
  const before = build(true, 36000 + 7163), after = build(false, 36000 + 5935);
  assert.equal(sec(before).sum, 7163);                                    // 沒設定：照舊 7,163
  assert.equal(sec(after).sum, 5935);                                     // 設成不計入：2651＋1466＋1818＋0
  assert.equal(after.groups.find((g) => g.key === '人事').sum, 36000 + 5935);
  assert.equal(after.expense, 36000 + 5935); assert.equal(after.net, -(36000 + 5935));
  const row = rowsOf(after).U001;
  assert.equal(row.notInPnl, true); assert.equal(row.value, 1228); assert.equal(row.kind, 'input'); assert.equal(row.amount, 1228);   // 還看得到、還能改
  assert.equal(row.note, '不計入費用');
  assert.equal(rowsOf(before).U001.notInPnl, undefined); assert.equal(rowsOf(before).U001.note, '');
});
t('單位清單裡「換成總部的項目」帶進來的選填手動項目（例：S30 的 A224）：能停用、移除，不能改名；自己加的三個都有；其他類型沒有', () => {
  const list = [A('A031', '人事', '底薪', '連接器', { group: '人事', sub: '薪資', from_payroll: ['base_ft'] }),
    A('A224', '人事', 'AI 工具補助', '手動', { group: '人事', sub: '其他費用', optional: true, estimate: 'none' }),
    A('A211', '可控', '中鼎系統', '手動', { group: '雜項支出', fee: 1 }),
    A('A208', '營收', '央廚叫貨－新竹光復', '手動', { group: '營業收入', optional: true }, false),
    A('A207', '營收', '央廚退佣', '公式', { group: '營業收入', formula: '(A208 + A209) * 0.05' }),
    A('A231', '包材', '制服－上個月', '手動', { group: '庫存', carry_from: 'A232', pair: 'A232' }), A('A232', '包材', '制服－這個月', '手動', { group: '庫存', sign: -1, pair: 'A231' }),
    A('U004', '人事', 'AI工具補助gpt pro', '手動', { group: '人事', sub: '其他費用', custom: true })];
  const sheet = buildSheet({ data: { status: '草稿', own_accounts: true, accounts: list, entries: [E('A224', 3000), E('A211', 5), E('A208', 7), E('U004', 100)], suggest: {}, prefill: {}, prev: null, subs: [],
    result: { accounts: { A224: 3000, A211: 5, A208: 7, U004: 100 }, blocks: { 人事: 3100 }, net_profit: 0, pending: [] } }, accounts: SHARED, month: M, thisMonth: M });
  const r = rowsOf(sheet);
  assert.deepEqual(itemActions(r.A224), ['stop', 'remove']);           // 停用、移除，沒有改名
  assert.deepEqual(itemActions(r.U004), ['rename', 'stop', 'remove']);  // 自己加的：照舊三個
  assert.deepEqual(itemActions(r.A031), []);                            // 系統帶入
  assert.deepEqual(itemActions(r.A211), []);                            // 固定項目（不是選填）
  assert.deepEqual(itemActions(r.A208), []);                            // 被別的公式用到
  assert.equal(r.A224.removable, true); assert.equal(r.A224.custom, false);
  assert.deepEqual(itemActions(null), []);
  // 沒有自己清單的單位（共用科目）：一個都不給
  const sharedOnly = [A('A901', '可控', '雜支', '手動', { optional: true })];
  assert.equal(listItemRemovable(sharedOnly[0], sharedOnly, false), false);
  assert.equal(listItemRemovable(sharedOnly[0], sharedOnly, true), true);
  // 公式裡寫的 A2240 不算用到 A224（代碼整個比對）
  const f = A('A300', '營收', '算式', '公式', { formula: 'A2240 * 2' });
  assert.equal(listItemRemovable(list[1], list.concat(f), true), true);
});
console.log('\n' + n + ' passed');
