// node test/remit-redesign.test.mjs —— 匯款清單重新設計（2027-01-02）：只改版面。全部假名假資料。
// 單筆送出中擋匯出、表頭全選／取消、彙整下拉、跨年日期、來源併到請款名稱、「目前列出」那一行、篩選鈕、CSV 與改版前逐字相同。
'use strict';

let passed = 0, failed = 0;
function ok(c, label, extra) { if (c) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); } }
process.on('unhandledRejection', (e) => ok(false, '有沒接住的例外：' + (e && e.message)));

const csvs = [], form = { date: '2026-12-23' };
globalThis.window = { localStorage: { getItem: () => null, setItem() {} } };
globalThis.Blob = class { constructor(parts) { this.text = parts.join(''); } };
URL.createObjectURL = (b) => { csvs.push(b.text); return 'blob:x'; };
URL.revokeObjectURL = () => {};
globalThis.document = { body: { appendChild() {} }, createElement: () => ({ innerHTML: '', click() {}, remove() {}, querySelector: (s) => (s === '#remit-pd' ? { value: form.date } : { value: '' }) }) };

const { mountList } = await import('../modules/remit/views/list.js');
const esc = (s) => String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const tick = () => new Promise((r) => setTimeout(r, 10));
const TODAY = '2026-12-23';

const bank = { bank_code: '999', bank_name: '範例銀行', branch: '很長很長名稱的分行', acct_name: '範例戶名', acct_no: '0001000200030004' };
const mk = (id, x) => Object.assign({ id, unit: 'ua', unit_name: '示範甲店', rev: 1, state: 'pending', amount: 1000, date: '2099-12-25', date_label: '希望付款日', type: 'unitpay', type_name: '單位請款', category: '其他', payee: '範例' + id, desc: '說明' + id,
  accountants: [{ emp: 'e', name: '示範會計' }], mine: true, self_pay: false, bank }, x || {});
const ROWS = [
  mk('A', { payee: '示範超長名稱食品原料股份有限公司新竹分公司', amount: 1234567, spend_date: '2025-11-30', sender_unit: '示範乙店', desc: '逗號,引號"換行\n都有' }),
  mk('B', { type: 'advance', type_name: '個人代墊', date: '2000-01-02', date_label: '支出日', self_pay: true, bank: null, desc: '=公式開頭' }),
  mk('C', { type: 'recur', kind: 'recur', extra: true, type_name: '例行款', need_amount: true, amount: 0, bank: null }),
  mk('D', { type: 'manual', kind: 'manual', extra: true, type_name: '手動匯款', date: '', category: '' }),
  mk('E', { state: 'paid', paid: { date: '2099-01-03', by_name: '示範會計', note: '備註' }, pnl: { ok: true, ym: '2099-01' } })
];

async function mount(rows = ROWS, reply) {
  const listeners = {}, toasts = [], calls = [];
  const el = { innerHTML: '', addEventListener(t, f) { listeners[t] = f; }, removeEventListener() {}, querySelector: () => null };
  mountList(el, { params: {}, fmt: { esc, datetime: String }, ui: { toast: (m) => toasts.push(m), loading() {}, dialog: (o) => { const p = Promise.resolve(o.title === '標記已匯款' ? 'ok' : null); p.close = () => {}; return p; } },
    api: { call: async (mod, action, payload) => {
      calls.push(action);
      if (action === 'apvRemitMark') {
        const res = await reply(payload.id);
        if (res.ok) rows = rows.map((r) => (r.id === payload.id ? { ...r, state: 'paid', paid: { date: form.date, by_name: '示範會計' } } : r));   // 重讀拿到的就是已匯款
        return res;
      }
      return { ok: true, data: { rows: rows.map((r) => ({ ...r })), summary: { pending: rows.filter((r) => r.state === 'pending').length, paid: rows.filter((r) => r.state === 'paid').length }, can_add: true, today: TODAY, month: '2026-12' } };
    } } });
  await tick();
  const node = (attrs, extra) => Object.assign({ getAttribute: (k) => (k in attrs ? attrs[k] : null) }, extra || {});
  const on = (sel, n) => ({ target: { closest: (q) => (q === sel ? n : null) } });
  const change = (attrs, extra) => listeners.change({ target: node(attrs, extra) });
  return {
    el, toasts, calls,
    act: (a, id) => listeners.click(on('[data-act]', node({ 'data-act': a, 'data-id': id }))),
    tab: async (s) => { listeners.click(on('[data-state]', { classList: { contains: () => true }, getAttribute: () => s })); await tick(); },
    search: (v) => listeners.input({ target: node({ 'data-role': 'q' }, { value: v, selectionStart: v.length }) }),
    mine: (v) => change({ 'data-role': 'mine' }, { checked: v }),
    group: (v) => change({ 'data-role': 'group' }, { value: v }),
    pick: (id) => change({ 'data-role': 'pick', 'data-id': id }, { checked: true }),
    pickAll: () => change({ 'data-role': 'pick-all' }, { checked: true }),
    clearPick: () => listeners.click(on('[data-pick]', {})),
    filter: () => listeners.click(on('[data-role="filter-toggle"]', {})),
    exp() { const n = csvs.length; this.act('export'); return csvs.length > n ? csvs[csvs.length - 1] : null; },
    row: (id) => (new RegExp(`<tr data-role="remit-row" data-id="${id}"[\\s\\S]*?</tr>`).exec(el.innerHTML) || [''])[0],
    cell(id, cls) { return (new RegExp(`<td class="[^"]*${cls}[^"]*"[^>]*>([\\s\\S]*?)</td>`).exec(this.row(id)) || ['', ''])[1]; },
    line: () => (/data-role="sum">([^<]*)</.exec(el.innerHTML) || [])[1] || '',
    segs: () => [...el.innerHTML.matchAll(/data-role="seg-label">([^<]*)</g)].map((m) => m[1])
  };
}

// ── CSV：下面的字串是用改版前（commit 1923ab48）的 views/list.js、同一份假資料按「匯出」產生的 ──
const HEAD = '日期,費用日期,種類,單位,對象,請款名稱,類別,金額,銀行代碼,銀行,分行,戶名,帳號,狀態,匯款日,單號,開車騎車,大眾運輸,停車,餐費,住宿';
const TAIL = '999,範例銀行,很長很長名稱的分行,範例戶名,\u200B0001000200030004';
const L = {
  A: '2099-12-25,2025-11-30,單位請款,示範甲店,示範超長名稱食品原料股份有限公司新竹分公司,"逗號,引號""換行\n都有",其他,1234567,' + TAIL + ',待出帳,,A,,,,,,',
  B: "2000-01-02,2000-01-02,個人代墊,示範甲店,範例B,'=公式開頭,其他,1000,,同仁代墊,,,,待出帳,,B,,,,,,",
  C: '2099-12-25,,例行款,示範甲店,範例C,說明C,其他,待填金額,,,,,,待出帳,,C,,,,,,',
  D: ',,手動匯款,示範甲店,範例D,說明D,,1000,' + TAIL + ',待出帳,,D,,,,,,',
  E: '2099-12-25,,單位請款,示範甲店,範例E,說明E,其他,1000,' + TAIL + ',已匯款,2099-01-03,E,,,,,'
};
const csv = (head, lines) => '\uFEFF' + [head].concat(lines).join('\r\n');
{
  const h = await mount();
  ok(h.exp() === csv(HEAD + ',送件人單位', [L.A, L.B, L.C, L.D].map((x) => x)), 'CSV 待出帳：與改版前逐字相同', csvs[csvs.length - 1]);
  h.search('超長');
  ok(h.exp() === csv(HEAD + ',送件人單位', [L.A]), 'CSV 搜尋後：與改版前逐字相同');
  h.search('');
  await h.tab('paid');
  ok(h.exp() === csv(HEAD, [L.E]), 'CSV 已匯款：與改版前逐字相同', csvs[csvs.length - 1]);
  await h.tab('all');
  ok(h.exp() === csv(HEAD + ',送件人單位', [L.A, L.B, L.C, L.D, L.E + ',']), 'CSV 全部：與改版前逐字相同', csvs[csvs.length - 1]);
}

// ── 日期、來源 ──
{
  const h = await mount([mk('Y', { date: '2026-12-25', spend_date: '2025-11-30' }), mk('Z', { date: '2027-01-05', type: 'manual', kind: 'manual', extra: true, type_name: '手動匯款', category: '' })]);
  ok(/<div class="rml-date" title="2026-12-25">12\/25<\/div>/.test(h.cell('Y', 'c-pay')), '今年的日期只寫 MM/DD，完整日期在 title', h.cell('Y', 'c-pay'));
  ok(/title="2025-11-30"><span class="rml-yr">2025\/<\/span>11\/30</.test(h.cell('Y', 'c-exp')) && /<span class="rml-yr">2027\/<\/span>01\/05/.test(h.cell('Z', 'c-pay')), '跨年（去年、明年）看得到年份', [h.cell('Y', 'c-exp'), h.cell('Z', 'c-pay')]);
  ok(h.cell('Z', 'c-exp').indexOf('—') !== -1, '沒資料寫「—」');
  ok(/data-role="source">其他・單位請款<\/div>/.test(h.cell('Y', 'c-desc')), '來源併到請款名稱下面：「類別・來源」', h.cell('Y', 'c-desc'));
  ok(/data-role="source"><span data-role="kind"[^>]*>手動新增<\/span><\/div>/.test(h.cell('Z', 'c-desc')), '沒有類別就只寫來源', h.cell('Z', 'c-desc'));
  ok(!/c-src|tag-info|rmx-pill/.test(h.row('Y') + h.row('Z')), '沒有來源欄，來源文字沒有各自的樣式');
  ok(/<span>999 範例銀行 很長很長名稱的分行・範例戶名<\/span> <b class="remit-no">0001000200030004<\/b>/.test(h.row('Y')), '帳戶一行：代碼 銀行 分行・戶名＋帳號，全部照寫不截', h.cell('Y', 'c-main'));
}

// ── 彙整下拉、目前列出那一行、篩選鈕 ──
{
  const h = await mount();
  ok([...h.el.innerHTML.matchAll(/<option value="(date|unit|payee|month)"[^>]*>([^<]+)</g)].map((m) => m[2]).join() === '依付款日,依單位,依對象,依月份' && /<select class="rmx-sel" id="remit-group" data-role="group" aria-label="彙整方式">/.test(h.el.innerHTML), '彙整方式是下拉、四種', h.segs());
  ok(h.line() === '', '待出帳、沒搜尋：不重複寫合計行', h.line());
  h.group('payee');
  ok(/<option value="payee" selected>/.test(h.el.innerHTML) && h.segs().length === 4, '下拉換成依對象：分段跟著換', h.segs());
  h.group('unit');
  ok(/data-role="unit-summary"/.test(h.el.innerHTML), '依單位：各單位小計區還在');
  h.group('date');
  h.search('超長');
  ok(h.line() === '目前列出 1 筆，合計 1,234,567 元', '搜尋中：寫目前列出幾筆、合計', h.line());
  h.search('');
  h.mine(true);
  ok(h.line() === '目前列出 4 筆，合計 1,236,567 元（含 1 筆待填金額）', '只看我負責：寫目前列出幾筆、合計（含待填註記）', h.line());
  ok(/class="rml-fbtn is-on"[^>]*>篩選<span class="rml-fn">1<\/span>/.test(h.el.innerHTML), '有套用非預設條件：「篩選」看得出來');
  h.mine(false);
  ok(/class="rml-fbtn" data-role="filter-toggle" aria-expanded="false"/.test(h.el.innerHTML) && !/rml-filters is-open/.test(h.el.innerHTML), '條件都是預設：「篩選」沒有記號、收合');
  h.filter();
  ok(/rml-filters is-open/.test(h.el.innerHTML) && /aria-expanded="true"/.test(h.el.innerHTML), '按「篩選」展開');
}

// ── 表頭全選／取消 ──
{
  const h = await mount();
  ok(/aria-label="全選 3 筆"/.test(h.el.innerHTML) && !/data-role="pick-bar"/.test(h.el.innerHTML), '表頭第一格是全選（待填金額不算），沒勾沒有橫條');
  h.pickAll();
  ok(/<thead class="is-sel"><tr class="rml-hd" data-role="pick-bar">/.test(h.el.innerHTML) && /data-role="pick-sum">已勾 3 筆・1,236,567 元</.test(h.el.innerHTML) && /data-role="pick-all"[^>]* checked/.test(h.el.innerHTML), '全選：表頭換成橫條，筆數與金額正確', (/data-role="pick-sum"[^<]*<\/span>/.exec(h.el.innerHTML) || [''])[0]);
  h.clearPick();
  ok(!/data-role="pick-bar"|is-sel|data-batch/.test(h.el.innerHTML) && !/data-role="pick"[^>]* checked/.test(h.el.innerHTML), '取消勾選：回到一般表頭');
}

// ── 單筆「標記已匯款」送出中也要擋匯出 ──
{
  let release;
  const h = await mount(ROWS, () => new Promise((r) => { release = () => r({ ok: true, data: { status: 'done' } }); }));
  h.act('mark', 'A');
  await tick();
  ok(h.calls.includes('apvRemitMark') && typeof release === 'function', '單筆已送出、還沒回來');
  const before = csvs.length;
  ok(h.exp() === null && csvs.length === before && h.toasts.includes('正在標記中，等結果出來再匯出'), '單筆送出中：不給匯出並提示', h.toasts);
  release();
  await tick(); await tick();
  const after = h.exp();
  ok(after !== null && after.indexOf(',A,,') === -1 && after.indexOf(',B,,') !== -1, '結果回來後可以匯出，且不含剛標記的那筆', after);
}
{
  const h = await mount(ROWS, () => Promise.resolve({ ok: false, error: 'conflict', data: { message: '剛被別人處理過' } }));
  h.act('mark', 'A');
  await tick(); await tick();
  ok(h.exp() !== null, '單筆失敗後匯出恢復可用（不會一直卡住）', h.toasts);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
