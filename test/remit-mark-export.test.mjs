// node test/remit-mark-export.test.mjs —— 匯款清單「標記之後、重讀確認之前」不能重複付款（2027-01-02）
// 確定成功的列立刻移出待出帳與匯出；結果不明的列鎖住、不給匯出；較早發出的重讀不能把狀態蓋回去。全部假名假資料。
'use strict';

let passed = 0, failed = 0;
function ok(c, label, extra) { if (c) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); } }
process.on('unhandledRejection', (e) => ok(false, '有沒接住的例外：' + (e && e.message)));

const { taipeiToday, monthsBack, money } = await import('../modules/remit/lib.js');
const TODAY = taipeiToday();
const MONTH = TODAY.slice(0, 7);
const LAST_MONTH_DAY = monthsBack(MONTH, 2)[1] + '-15';

const store = {};
const form = { date: TODAY };
const progressLine = { textContent: '' };
const csvs = [];   // 每次匯出的檔案內容
globalThis.window = { localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } } };
globalThis.Blob = class { constructor(parts) { this.text = parts.join(''); } };
URL.createObjectURL = (b) => { csvs.push(b.text); return 'blob:test'; };
URL.revokeObjectURL = () => {};
globalThis.document = {
  body: { appendChild() {} },
  createElement: () => ({ innerHTML: '', click() {}, remove() {}, querySelector: (s) => (s === '#remit-batch-pd' || s === '#remit-pd' ? { value: form.date } : s === '#remit-batch-note' || s === '#remit-note' ? { value: '' } : progressLine) })
};

const { mountList } = await import('../modules/remit/views/list.js');
const esc = (s) => String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const tick = () => new Promise((r) => setTimeout(r, 5));
const wait = () => new Promise((r) => setTimeout(r, 60));

const BANK = { bank_code: '000', bank_name: '範例銀行', branch: '', acct_name: '範例', acct_no: '0001000200030004' };
const mk = (id, extra) => Object.assign({ id, unit: 'ua', unit_name: '示範甲店', amount: 1000, state: 'pending', rev: 1, date: '2099-12-25', date_label: '希望付款日', type: 'unitpay', type_name: '單位請款', category: '其他', payee: '範例' + id, desc: 'd',
  accountants: [], mine: false, self_pay: false, bank: BANK }, extra || {});
const ROWS = [
  mk('APV-1', { amount: 111 }), mk('APV-2', { amount: 222 }), mk('APV-3', { amount: 444 }),
  mk('APV-OLD', { amount: 900, state: 'paid', paid: { date: TODAY, by_name: '示範會計' } }),
  mk('APV-B', { amount: 5000, unit: 'ub', unit_name: '示範乙店' })
];
/** 一個可以晚點再放行的回應 */
const deferred = () => { let go; const p = new Promise((r) => { go = r; }); return { p, go }; };
const held = () => new Promise(() => {});
const broken = () => Promise.resolve({ ok: false, error: '請求逾時，請稍後再試' });
const DONE = { ok: true, data: { status: 'done' } };

/** 掛一個清單。reply(id)＝apvRemitMark 的回應；list(第幾次讀, fresh)＝自訂那一次的重讀（回 null＝照常） */
async function mount({ reply, list, mobile = false } = {}) {
  store['dzy.remit.unit'] = 'ua';
  csvs.length = 0;
  window.matchMedia = () => ({ matches: mobile });
  const calls = [], toasts = [], dialogs = [], listeners = {};
  const panel = { value: null };
  let lists = 0;
  const el = { innerHTML: '', addEventListener(t, f) { listeners[t] = f; }, removeEventListener() {}, querySelector() { return null; } };
  const fresh = (rows) => ({ ok: true, data: { rows: (rows || ROWS).map((r) => ({ ...r })), summary: { pending: 4, paid: 1 }, can_add: true, today: TODAY, month: MONTH } });
  const ctx = { params: {}, fmt: { esc, datetime: String },
    ui: { toast: (m) => toasts.push(m), loading() {}, dialog: (o) => {
      dialogs.push(o);
      const v = o.title === '一鍵標記已匯款' || o.title === '標記已匯款' ? 'ok' : /^範例/.test(o.title) ? panel.value : null;
      const pr = Promise.resolve(v); pr.close = () => {}; return pr;
    } },
    api: { call: async (mod, action, payload) => {
      calls.push([action, payload]);
      if (action !== 'apvRemitMark') return (list && list(++lists, fresh)) || fresh();
      await tick();
      return reply ? reply(payload.id) : DONE;
    } } };
  mountList(el, ctx);
  await tick();
  const node = (attrs, extra) => Object.assign({ getAttribute: (k) => (k in attrs ? attrs[k] : null) }, extra || {});
  const change = (attrs, extra) => listeners.change({ target: node(attrs, extra) });
  const on = (sel, n) => ({ target: { closest: (q) => (q === sel ? n : null) } });
  const h = {
    el, calls, toasts, dialogs, panel,
    pick: (id) => change({ 'data-role': 'pick', 'data-id': id }, { checked: true }),
    pickAll: () => change({ 'data-role': 'pick-all' }, { checked: true }),
    unit: (u) => change({ 'data-role': 'unit' }, { value: u }),
    search: (v) => listeners.input({ target: node({ 'data-role': 'q' }, { value: v, selectionStart: v.length }) }),
    tab: (s) => listeners.click(on('[data-state]', { classList: { contains: () => true }, getAttribute: () => s })),
    group: (g) => change({ 'data-role': 'group' }, { value: g }),
    line: () => (/data-role="sum">([^<]*)</.exec(el.innerHTML) || [])[1] || '',
    go: () => listeners.click(on('[data-batch]', {})),
    act: (a, id) => listeners.click(on('[data-act]', node({ 'data-act': a, 'data-id': id }))),
    /** 按「匯出」：有產生檔案回檔案內容，被擋回 null */
    exp: () => { const n = csvs.length; listeners.click(on('[data-act]', node({ 'data-act': 'export' }))); return csvs.length > n ? csvs[csvs.length - 1] : null; },
    reload: () => listeners.click(on('[data-act]', node({ 'data-act': 'reload' }))),
    tapRow: (id) => listeners.click(on('[data-role="remit-row"]', node({ 'data-id': id }))),
    rows: () => [...el.innerHTML.matchAll(/data-role="remit-row" data-id="([^"]+)" data-state="([^"]+)"/g)].map((m) => `${m[1]}:${m[2]}`),
    boxes: () => [...el.innerHTML.matchAll(/data-role="pick" data-id="([^"]+)"/g)].map((m) => m[1]),
    has: (a, id) => el.innerHTML.indexOf(`data-act="${a}" data-id="${id}"`) !== -1,
    kpi: (role) => { const m = new RegExp(`data-role="${role}">.*?rmx-v[^"]*">([^<]*)</div><div class="rmx-s">(?:<span class="rml-cnt">)?(\\d+) 筆`).exec(el.innerHTML); return m ? `${m[2]}/${m[1]}` : ''; },
    tabN: () => { const m = />待出帳 <span class="rml-tabn">(\d+)</.exec(el.innerHTML); return m ? Number(m[1]) : -1; },
    unitOpt: () => { const m = /示範甲店｜待出帳 (\d+) 筆/.exec(el.innerHTML); return m ? Number(m[1]) : -1; },
    usum: () => { const m = /data-usum="ua"[^>]*>([^<]*)</.exec(el.innerHTML); return m ? m[1] : ''; },
    marks: () => calls.filter((c) => c[0] === 'apvRemitMark').map((c) => c[1].id)
  };
  return h;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const idsIn = (csv) => (csv ? ['APV-1', 'APV-2', 'APV-3', 'APV-OLD', 'APV-B'].filter((id) => csv.indexOf(id) !== -1) : []);

// ── 確定成功：不等重讀就移出；重讀未完成、重讀失敗都一樣 ──
for (const [name, later] of [['重讀未完成', held], ['重讀失敗', broken]]) {
  for (const path of ['整批', '單筆']) {
    const tag = `${name}・${path}`;
    const h = await mount({ list: (n) => (n > 1 ? later() : null) });
    ok(same(idsIn(h.exp()), ['APV-1', 'APV-2', 'APV-3']) && h.kpi('kpi-pending') === '3/777', `${tag}：標記前匯出三筆`, h.kpi('kpi-pending'));
    if (path === '整批') { h.pick('APV-1'); h.pick('APV-2'); h.go(); } else { h.act('mark', 'APV-1'); await wait(); h.act('mark', 'APV-2'); }
    await wait();
    h.search('範例');
    const searched = h.line();   // 搜尋中才有「目前列出…」那一行，也要扣掉已標記的
    h.search('');   // 用手上的資料重畫（重讀失敗時畫面是錯誤卡）
    ok(same(h.rows(), ['APV-3:pending']), `${tag}：待出帳清單只剩沒標的`, h.rows());
    ok(h.kpi('kpi-pending') === '1/444' && searched === '目前列出 1 筆，合計 444 元' && h.line() === '', `${tag}：摘要與合計同步`, [h.kpi('kpi-pending'), searched]);
    ok(h.tabN() === 1 && h.unitOpt() === 1, `${tag}：分頁籤與單位選單的筆數同步`, [h.tabN(), h.unitOpt()]);
    ok(same(idsIn(h.exp()), ['APV-3']), `${tag}：匯出不含已標記成功的`, idsIn(csvs[csvs.length - 1]));
    h.group('unit');
    ok(h.usum().indexOf('1 筆・共 444 元') !== -1, `${tag}：各單位小計同步`, h.usum());
    for (const g of ['payee', 'month', 'date']) { h.group(g); ok(same(h.rows(), ['APV-3:pending']) && same(idsIn(h.exp()), ['APV-3']), `${tag}：彙整方式 ${g} 一樣`, h.rows()); }
    h.unit('ub'); h.unit('ua');
    ok(same(h.rows(), ['APV-3:pending']) && same(idsIn(h.exp()), ['APV-3']), `${tag}：換單位再換回來一樣`, h.rows());
  }
}

// ── 分頁籤自洽：標記成功的列在「已匯款／全部」顯示已匯款，沒有可以再付、用舊版本號取消的按鈕 ──
{
  const h = await mount({ list: (n) => (n > 1 ? held() : null) });
  h.act('mark', 'APV-1'); await wait();
  h.tab('paid');
  ok(same(h.rows().sort(), ['APV-1:paid', 'APV-OLD:paid']) && h.kpi('kpi-paid') === '2/1,011', '已匯款分頁：看得到剛標記的那筆', [h.rows(), h.kpi('kpi-paid')]);
  ok(!h.has('mark', 'APV-1') && !h.has('unmark', 'APV-1') && h.has('detail', 'APV-1') && h.has('unmark', 'APV-OLD'), '剛標記的列只有明細；重讀前不給取消（手上的版本號是舊的）');
  const paidCsv = h.exp();
  ok(/已匯款,[^,]*,APV-1/.test(paidCsv || ''), '匯出「已匯款」：那筆寫已匯款', paidCsv);
  h.tab('all');
  ok(same(h.rows().sort(), ['APV-1:paid', 'APV-2:pending', 'APV-3:pending', 'APV-OLD:paid']) && h.tabN() === 2, '全部分頁：同一筆只出現一次、標已匯款', h.rows());
  const allCsv = h.exp() || '';
  ok(/已匯款,[^,]*,APV-1/.test(allCsv) && !/待出帳,[^,]*,APV-1/.test(allCsv), '匯出「全部」：那筆不是待出帳', allCsv);
}
{
  // 匯款日在別的月份：目前月份的「已匯款／全部」不列（跟重讀回來一樣），待出帳也沒有
  const h = await mount({ list: (n) => (n > 1 ? held() : null) });
  form.date = LAST_MONTH_DAY;
  h.act('mark', 'APV-1'); await wait();
  form.date = TODAY;
  for (const s of ['pending', 'paid', 'all']) { h.tab(s); ok(!h.rows().some((x) => x.indexOf('APV-1:') === 0), `匯款日在上個月：${s} 分頁（本月）都不列`, h.rows()); }
}

// ── 整批送到一半：已經有結果的立刻移出；送完之前不給匯出 ──
{
  const second = deferred();
  const h = await mount({ reply: (id) => (id === 'APV-2' ? second.p : DONE), list: (n) => (n > 1 ? held() : null) });
  h.pick('APV-1'); h.pick('APV-2'); h.go(); await wait();
  ok(same(h.rows(), ['APV-2:pending', 'APV-3:pending']), '第 1 筆一成功就移出（整批還沒送完）', h.rows());
  ok(h.exp() === null && h.toasts.includes('正在標記中，等結果出來再匯出'), '送出中不給匯出', h.toasts);
  second.go(DONE); await wait();
  ok(same(idsIn(h.exp()), ['APV-3']), '送完後可以匯出，兩筆都不在裡面', h.rows());
}

// ── 先發後到的舊重讀：在結果確定之前發出、之後才回來，不能把狀態蓋回待出帳 ──
{
  const first = deferred(), second = deferred(), early = deferred();
  const h = await mount({
    reply: (id) => (id === 'APV-1' ? first.p : id === 'APV-2' ? second.p : DONE),
    list: (n, fresh) => (n === 2 ? early.p.then(() => fresh()) : n > 2 ? held() : null)
  });
  h.pick('APV-1'); h.pick('APV-2'); h.go(); await tick(); await tick();
  h.tab('pending');                    // 第 1 筆還沒回應時發出的重讀
  first.go(DONE); await wait();        // 第 1 筆確定成功；第 2 筆還在送
  early.go(); await wait();            // 舊重讀這時回來（內容仍是待出帳），而且是目前最新發出的那一次
  ok(same(h.rows(), ['APV-2:pending', 'APV-3:pending']), '舊回應比結果晚到：第 1 筆不回來', h.rows());
  second.go(DONE); await wait();
  ok(same(h.rows(), ['APV-3:pending']) && same(idsIn(h.exp()), ['APV-3']), '整批送完後兩筆都不在清單與匯出', h.rows());
}
{
  // 較早發出的重讀在「之後那次」之後才回來：整個丟掉
  const early = deferred(), second = deferred();
  const h = await mount({
    reply: (id) => (id === 'APV-2' ? second.p : DONE),
    list: (n, fresh) => (n === 2 ? early.p.then(() => fresh()) : n > 2 ? held() : null)
  });
  h.pick('APV-1'); h.pick('APV-2'); h.go(); await wait();
  h.tab('pending'); await tick();
  second.go(DONE); await wait();       // 整批送完又發一次重讀（一直沒回來）
  early.go(); await wait();
  ok(same(h.rows(), ['APV-3:pending']) && same(idsIn(h.exp()), ['APV-3']), '先發後到的舊重讀（後面還有一次在路上）：不蓋回待出帳', h.rows());
}

// ── 結果不明：鎖住、擋匯出，直到重讀成功 ──
const UNSURE = [
  ['逾時', () => ({ ok: false, error: '請求逾時，請稍後再試' })], ['斷線', () => ({ ok: false, error: 'Failed to fetch' })],
  ['BUSY', () => ({ ok: false, error: 'BUSY' })], ['RATE_LIMIT', () => ({ ok: false, error: 'RATE_LIMIT' })],
  ['ok 但沒有 status', () => ({ ok: true, data: {} })], ['丟例外', () => Promise.reject(new Error('x'))]
];
const BLOCKED = '有款項不確定有沒有標記成功，先不能匯出。請先按「重新載入清單」';
for (const [name, bad] of UNSURE) {
  for (const path of ['整批', '單筆']) {
    const tag = `${name}・${path}`;
    let recover = false;
    const h = await mount({ reply: (id) => (id === 'APV-1' ? bad() : DONE), list: (n) => (n > 1 && !recover ? broken() : null) });
    if (path === '整批') { h.pick('APV-1'); h.go(); } else h.act('mark', 'APV-1');
    await wait();
    ok(/data-act="reload"/.test(h.el.innerHTML), `${tag}：重讀失敗的畫面有「重新載入清單」`, h.el.innerHTML.slice(0, 300));
    ok(!h.toasts.includes('已標記匯款，這張單結案了'), `${tag}：不說成功`, h.toasts);
    h.search('範例'); h.search('');
    ok(h.rows().includes('APV-1:pending') && !h.boxes().includes('APV-1') && !h.has('mark', 'APV-1') && /data-role="unsure"/.test(h.el.innerHTML) && /data-role="unsure-bar"/.test(h.el.innerHTML),
      `${tag}：那列還在、標結果不明、不能勾不能標`, [h.rows(), h.boxes()]);
    h.act('mark', 'APV-1'); await tick(); h.pickAll(); h.go(); await wait();
    ok(h.marks().filter((x) => x === 'APV-1').length === 1, `${tag}：不會再送第二次`, h.marks());
    const blocked = () => { h.toasts.length = 0; return h.exp() === null && h.toasts.includes(BLOCKED); };
    ok(blocked(), `${tag}：匯出擋下並提示重新載入`, h.toasts);
    h.tab('all'); await wait(); ok(blocked(), `${tag}：換分頁（重讀又失敗）仍擋`);
    h.unit('ub'); ok(blocked(), `${tag}：換到別的單位仍擋`); h.unit('ua');
    h.group('unit'); ok(blocked(), `${tag}：換彙整方式仍擋`); h.group('date');
    recover = true;
    h.reload(); await wait();
    h.tab('pending'); await wait();
    ok(h.boxes().includes('APV-1') && !/data-role="unsure/.test(h.el.innerHTML) && idsIn(h.exp()).includes('APV-1'), `${tag}：重讀成功後以後端為準、解除`, h.rows());
  }
}
{
  // 結果不明之前發出、之後才回來的重讀不能解除
  const first = deferred(), early = deferred();
  const h = await mount({ reply: () => first.p, list: (n, fresh) => (n === 2 ? early.p.then(() => fresh()) : n > 2 ? held() : null) });
  h.pick('APV-1'); h.go(); await tick(); await tick();
  h.tab('pending');
  first.go({ ok: false, error: 'BUSY' }); await wait();
  early.go(); await wait();
  h.toasts.length = 0;
  ok(h.exp() === null && !h.boxes().includes('APV-1'), '舊重讀不解除結果不明', h.boxes());
}
{
  // 手機：結果不明之前打開的面板按「標記已匯款」也擋
  const later = deferred();
  const h = await mount({ mobile: true, reply: () => ({ ok: false, error: 'BUSY' }), list: (n) => (n > 1 ? held() : null) });
  h.panel.value = later.p;
  h.tapRow('APV-1'); await tick();
  h.act('mark', 'APV-1'); await wait();
  later.go('mark'); await wait();
  ok(h.marks().length === 1 && h.toasts.includes('這筆不確定有沒有標記成功，請先重新載入清單'), '舊面板按標記：擋下', [h.marks(), h.toasts]);
}

// ── 明確拒絕（沒寫入）：照舊留在待出帳、匯出照常 ──
for (const path of ['整批', '單筆']) {
  const h = await mount({ reply: () => ({ ok: false, error: 'forbidden' }), list: (n) => (n > 1 ? held() : null) });
  if (path === '整批') { h.pick('APV-1'); h.go(); } else h.act('mark', 'APV-1');
  await wait();
  ok(h.boxes().includes('APV-1') && idsIn(h.exp()).includes('APV-1') && !/data-role="unsure/.test(h.el.innerHTML), `明確拒絕・${path}：不鎖、不擋匯出`, h.toasts);
}

// ── 重讀成功：以後端為準 ──
{
  const h = await mount({ list: (n, fresh) => (n > 1 ? fresh(ROWS.map((r) => (r.id === 'APV-1' ? { ...r, state: 'paid', rev: 2, paid: { date: TODAY, by_name: '示範會計' } } : r))) : null) });
  h.act('mark', 'APV-1'); await wait();
  h.tab('paid'); await wait();
  ok(h.has('unmark', 'APV-1') && h.kpi('kpi-paid') === `2/${money(1011)}`, '重讀到已匯款：照後端的列（可以取消）', h.rows());
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
