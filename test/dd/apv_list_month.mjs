// node test/dd/apv_list_month.mjs —— 資料帶入測試：我的單／全部單據的月份分段、小計、篩選、匯出 CSV、列印版面
//
// 每次全部重抽（跨年跨月、月底 UTC 邊界、各單種、各狀態、費用歸屬單位、沒金額、超過 200 張），印種子；E2E_SEED=<n> 重現。
// 預期值由本檔照規則自己算：月份用 Intl 的 Asia/Taipei（受測程式是固定 +8 位移）、小計用自己的迴圈、
// 「作廢、退回、撤回不計入張數與金額」（2026-12-30 Eason 指示）寫在本檔的 OUT；不呼叫受測函式算預期值。
// 全是假資料，不打任何網路。

'use strict';

import { seeded, checker } from './dd1230_lib.mjs';

const lib = await import('../../modules/approvals/lib.js');
const { passPick } = await import('../../modules/approvals/list-view.js');
const { minePrintHtml } = await import('../../modules/approvals/views/mine.js');
const { esc } = await import('../../platform/fmt.js');

const R = seeded();
const { SEED, ri, pick, chance } = R;
const C = checker(SEED, 'test/dd/apv_list_month.mjs');
console.log('E2E_SEED=' + SEED);

const OUT = ['voided', 'rejected', 'withdrawn'];
const STATUSES = ['signing', 'handling', 'done', 'exception'].concat(OUT);
const TYPES = ['advance', 'unitpay', 'travel', 'purchase', 'expense', 'personnel'];
const UNITS = ['測試光復店', '測試金山店', '測試央廚', ''];
const COSTS = [{ unit: 'a', unit_name: '測試金山店', brand_name: '測試品牌甲' }, { unit: 'b', unit_name: '測試金山店', brand_name: '測試品牌乙' }, { unit: 'c', unit_name: '測試辦公室', brand_name: '測試品牌甲' }];

const taipei = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' });
const dayOf = (ms) => taipei.format(new Date(ms));
const monthOf = (ms) => dayOf(ms).slice(0, 7);
const unitOf = (f) => (f.cost_unit ? `${f.cost_unit.brand_name}・${f.cost_unit.unit_name}` : f.sender.unit_name);
const comma = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const note = (n) => (n ? `（另有作廢／退回／撤回 ${n} 張不計入）` : '');
function sum(list) {
  let count = 0, total = 0, excluded = 0;
  for (const f of list) {
    if (OUT.indexOf(f.status) !== -1) { excluded += 1; continue; }
    count += 1;
    if (f.amount !== null && f.amount !== undefined) total += f.amount;
  }
  return { count, total, excluded };
}
const newestFirst = (a, b) => (a < b ? 1 : a > b ? -1 : 0);
const monthsOf = (list) => [...new Set(list.map((f) => monthOf(f.created_at)))].sort(newestFirst);
const csvRows = (s) => { const out = [[]]; let c = '', q = false; for (let i = 0; i < s.length; i++) { const ch = s[i]; if (q) { if (ch === '"' && s[i + 1] === '"') { c += '"'; i++; } else if (ch === '"') q = false; else c += ch; } else if (ch === '"') q = true; else if (ch === ',') { out[out.length - 1].push(c); c = ''; } else if (ch === '\r' && s[i + 1] === '\n') { out[out.length - 1].push(c); c = ''; out.push([]); i++; } else c += ch; } out[out.length - 1].push(c); return out; };
const strip = (h) => String(h).replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

function makeTime() {
  const y = pick([2025, 2026, 2026, 2027]), m = ri(1, 12);
  if (chance(0.3)) return Date.UTC(y, m, 0, 16) + pick([-60000, -1, 0, 1, 60000]);   // 台北換月那一刻的前後
  return Date.UTC(y, m - 1, ri(1, 28), ri(0, 23), ri(0, 59));
}

for (let round = 0; round < 40; round++) {
  const n = chance(0.15) ? ri(200, 215) : ri(0, 60);
  const months = Array.from({ length: ri(1, 6) }, makeTime);
  const forms = Array.from({ length: n }, (_, i) => {
    const type = pick(TYPES);
    const f = {
      id: `APV-${round}-${i}`, type, status: pick(STATUSES), created_at: chance(0.5) ? pick(months) : makeTime(),
      amount: type === 'personnel' || (type === 'unitpay' && chance(0.2)) ? null : ri(1, 200000),
      sender: { emp: 'DZY901', name: pick(['測試甲', '測試,乙', '測試"丙"']), unit_name: pick(UNITS) }
    };
    if (type === 'advance' && chance(0.4)) f.cost_unit = pick(COSTS);
    return f;
  }).sort((a, b) => b.created_at - a.created_at);   // 後端 apvMine 回的是新到舊
  const cut = n >= 200;
  const oldest = cut ? monthsOf(forms).slice(-1)[0] : '';

  // 篩選：月份、單位、種類、狀態各自有時選、有時不選
  const sel = {
    month: chance(0.3) && n ? monthOf(pick(forms).created_at) : '',
    unit: chance(0.3) && n ? unitOf(pick(forms)) : '',
    type: chance(0.2) ? pick(TYPES) : '',
    status: chance(0.3) ? pick(STATUSES) : ''
  };
  const want = forms.filter((f) => (!sel.month || monthOf(f.created_at) === sel.month) && (!sel.unit || unitOf(f) === sel.unit) && (!sel.type || f.type === sel.type) && (!sel.status || f.status === sel.status));
  const shown = forms.filter((f) => passPick(f, sel, lib.formUnit, lib.formMonth) && (!sel.status || f.status === sel.status));
  C.eq(shown.map((f) => f.id), want.map((f) => f.id), '篩選結果', sel);

  const groups = lib.monthGroups(shown, forms);
  C.eq(groups.map((g) => g.month), monthsOf(want), '月份順序');
  let sumTotal = 0, sumCount = 0;
  for (const g of groups) {
    const mine = want.filter((f) => monthOf(f.created_at) === g.month);
    const w = sum(mine);
    sumTotal += g.total; sumCount += g.count;
    C.eq([g.count, g.total, g.excluded, g.forms.length], [w.count, w.total, w.excluded, mine.length], `${g.month} 小計`);
    C.eq(g.partial, cut && g.month === oldest, `${g.month} 可能不完整`);
    C.eq(lib.groupTitle(g), `${g.month}・${w.count} 張・小計 ${comma(w.total)} 元${note(w.excluded)}`, `${g.month} 標題`);
    const units = [...new Set(mine.map((f) => unitOf(f) || '未設單位'))];
    const wu = units.length > 1 ? units.map((u) => { const s = sum(mine.filter((f) => (unitOf(f) || '未設單位') === u)); return [u, s.count, s.total]; }).sort() : [];
    C.eq(g.units.map((u) => [u.name, u.count, u.total]).sort(), wu, `${g.month} 各單位`);
  }
  const all = sum(want);
  C.eq([sumCount, sumTotal], [all.count, all.total], '月小計相加＝總計');
  C.eq(lib.tallyText(shown), `${all.count} 張・共 ${comma(all.total)} 元${note(all.excluded)}`, '上方總計');

  // CSV：照欄位讀回來逐列比
  const csv = lib.mineCsv(shown, forms, '提示');
  C.ok(csv.charCodeAt(0) === 0xFEFF, 'CSV BOM');
  const rows = csvRows(csv.slice(1));
  if (cut) C.eq(rows.shift(), ['提示'], 'CSV 200 張提示');
  rows.shift();   // 表頭
  const wantRows = [];
  for (const m of monthsOf(want)) {
    const mine = want.filter((f) => monthOf(f.created_at) === m);
    const zh = `${m.split('-')[0]}年${m.split('-')[1]}月`;
    for (const f of mine) wantRows.push([zh, f.id, f.amount === null ? '' : String(f.amount), OUT.indexOf(f.status) === -1 ? '是' : '否', dayOf(f.created_at), unitOf(f), f.sender.name]);
    const w = sum(mine);
    wantRows.push([`${zh} 小計`, String(w.total), String(w.excluded)]);
  }
  wantRows.push(['合計', String(all.total), String(all.excluded)]);
  C.eq(rows.map((r) => (/小計$|^合計$/.test(r[0]) ? [r[0], r[5], r[9]] : [r[0], r[2], r[5], r[6], r[7], r[1], r[8]])), wantRows, 'CSV 內容');
  C.eq(rows.filter((r) => r[6] === '是').reduce((a, r) => a + Number(r[5] || 0), 0), all.total, 'CSV：「計入小計＝是」的金額加總＝合計');

  // 列印版面：小計列與合計
  const html = minePrintHtml(shown, forms, { month: sel.month, unit: sel.unit, type: sel.type, status: sel.status, q: '', name: '測試甲', now: Date.UTC(2026, 11, 30) }, esc);
  C.eq([...html.matchAll(/<tr data-role="print-subtotal">([\s\S]*?)<\/tr>/g)].map((m) => strip(m[1])),
    monthsOf(want).map((m) => { const w = sum(want.filter((f) => monthOf(f.created_at) === m)); return `${m} 小計${note(w.excluded)} ${comma(w.total)}`; }), '列印：每月小計');
  C.eq(strip((/data-role="print-total">([^<]*)/.exec(html) || [])[1]), `合計 ${all.count} 張・共 ${comma(all.total)} 元${note(all.excluded)}`, '列印：合計');
  C.eq((html.match(/data-role="print-item"/g) || []).length, want.length, '列印：列數');
}

C.done();
