// node test/remit-batch-front.test.mjs —— 匯款清單「勾選多筆一次標記已匯款」（2027-01-01）
// 用最小假 DOM 掛載 views/list.js：勾選／全選／合計、換篩選清空、逐筆依序送、各種失敗、未來日期、連按。全部假名假資料。
'use strict';

let passed = 0, failed = 0;
function ok(c, label, extra) { if (c) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); } }

const store = {};
const form = { date: '2026-12-23', note: '' };   // 假確認框裡填的值
const progressLine = { textContent: '' };
globalThis.window = { localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } } };
globalThis.document = { createElement: () => ({ innerHTML: '', querySelector: (s) => (s === '#remit-batch-pd' || s === '#remit-pd' ? { value: form.date } : s === '#remit-batch-note' || s === '#remit-note' ? { value: form.note } : progressLine) }) };

const { mountList } = await import('../modules/remit/views/list.js');
const { pickable, markOutcome, markBatch, taipeiToday, maxPaidDate, monthLabel } = await import('../modules/remit/lib.js');
const { __setDryRun, isReadAction } = await import('../platform/dryrun.js');
const esc = (s) => String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const tick = () => new Promise((r) => setTimeout(r, 5));

const BANK = { bank_code: '000', bank_name: '範例銀行', branch: '', acct_name: '範例', acct_no: '0001000200030004' };
const mk = (id, extra) => Object.assign({ id, unit: 'ua', unit_name: '示範甲店', amount: 1000, state: 'pending', rev: 1, date: '2026-12-25', date_label: '希望付款日', type: 'unitpay', type_name: '單位請款', category: '其他', payee: '範例' + id, desc: 'd',
  accountants: [], mine: false, self_pay: false, bank: BANK }, extra || {});
const X = { extra: true, date_label: '付款日' };
const ROWS = [
  mk('APV-U', { amount: 100, rev: 3 }),                                                           // 單位請款
  mk('APV-A', { amount: 200, rev: 2, type: 'advance', type_name: '個人代墊', self_pay: true, bank: null }),   // 代墊
  mk('RC0001@2026-12', Object.assign({ amount: 300, rev: 0, type: 'recur', kind: 'recur', virtual: true }, X)),   // 例行款（虛擬代號）
  mk('APV-M', Object.assign({ amount: 400, rev: 5, type: 'manual', kind: 'manual', bank: null }, X)),       // 手動款（沒帳戶）
  mk('APV-N', Object.assign({ amount: null, need_amount: true, type: 'recur', kind: 'recur', can_manage: true }, X)),   // 待填金額
  mk('APV-P', { amount: 900, state: 'paid', paid: { date: '2026-12-09', by_name: '示範會計' } }),
  mk('APV-B', { amount: 5000, unit: 'ub', unit_name: '示範乙店' })
];
const IDS = ['APV-U', 'APV-A', 'RC0001@2026-12', 'APV-M'];

/** 掛一個清單。reply(id, payload)＝apvRemitMark 的回應；confirm＝確認框回什麼 */
async function mount({ reply, confirm = 'ok', list, single } = {}) {
  store['dzy.remit.unit'] = 'ua';   // 固定從甲店開始（記住的單位）
  const calls = [], toasts = [], dialogs = [], listeners = {};
  let live = 0, maxLive = 0;
  let lists = 0;
  const el = { innerHTML: '', addEventListener(t, f) { listeners[t] = f; }, removeEventListener() {}, querySelector(sel) { return sel === '[data-role="sum"]' ? { set textContent(v) {} } : null; } };
  const ctx = { params: {}, fmt: { esc, datetime: String },
    ui: { toast: (m) => toasts.push(m), loading() {}, dialog: (o) => { dialogs.push(o); const pr = Promise.resolve(o.title === '一鍵標記已匯款' ? confirm : o.title === '標記已匯款' && single ? 'ok' : null); pr.close = () => { o.closed = true; }; return pr; } },
    api: { call: async (mod, action, payload) => {
      calls.push([action, payload]);
      // 每次回一份新的列（真的後端也是新的 JSON）；list(第幾次)＝自訂那一次的重讀（延遲、失敗）
      const fresh = { ok: true, data: { rows: ROWS.map((r) => ({ ...r })), summary: { pending: 6, paid: 1 }, can_add: true, today: '2026-12-23', month: '2026-12' } };
      if (action !== 'apvRemitMark') return (list && list(++lists, fresh)) || fresh;
      live++; maxLive = Math.max(maxLive, live);
      await tick();
      live--;
      return reply ? reply(payload.id, payload) : { ok: true, data: { status: 'done' } };
    } } };
  const unmount = mountList(el, ctx);
  await tick();
  const node = (attrs, extra) => Object.assign({ getAttribute: (k) => (k in attrs ? attrs[k] : null) }, extra || {});
  const change = (attrs, extra) => listeners.change({ target: node(attrs, extra) });
  const on = (sel, n) => ({ target: { closest: (q) => (q === sel ? n : null) } });
  const h = {
    el, calls, toasts, dialogs, unmount, maxLive: () => maxLive,
    pick: (id, checked = true) => change({ 'data-role': 'pick', 'data-id': id }, { checked }),
    pickAll: (checked = true) => change({ 'data-role': 'pick-all' }, { checked }),
    unit: (u) => change({ 'data-role': 'unit' }, { value: u }),
    month: (m) => change({ 'data-role': 'month' }, { value: m }),
    mine: (v) => change({ 'data-role': 'mine' }, { checked: v }),
    search: (v) => listeners.input({ target: node({ 'data-role': 'q' }, { value: v, selectionStart: v.length }) }),
    tab: (s) => listeners.click(on('[data-state]', { classList: { contains: () => true }, getAttribute: () => s })),
    group: (g) => change({ 'data-role': 'group' }, { value: g }),
    clear: () => listeners.click(on('[data-pick]', {})),
    headAll: () => (/data-role="pick-all"[^>]*>/.exec(el.innerHTML) || [''])[0],
    go: () => listeners.click(on('[data-batch]', {})),
    act: (a, id) => listeners.click(on('[data-act]', node({ 'data-act': a, 'data-id': id }))),
    boxes: () => [...el.innerHTML.matchAll(/data-role="pick" data-id="([^"]+)"/g)].map((m) => m[1]),
    checked: () => [...el.innerHTML.matchAll(/data-role="pick" data-id="([^"]+)" checked/g)].map((m) => m[1]),
    sum: () => { const m = /data-role="pick-sum">([^<]*)</.exec(el.innerHTML); return m ? m[1] : ''; },
    marks: () => calls.filter((c) => c[0] === 'apvRemitMark').map((c) => c[1]),
    result: () => { const d = dialogs.find((x) => x.title === '標記結果'); return d ? d.body.innerHTML : ''; },
    wait: () => new Promise((r) => setTimeout(r, 80))
  };
  return h;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ── 勾選框、全選、合計 ──
{
  const h = await mount();
  ok(same(h.boxes().sort(), [...IDS].sort()), '勾選框只出現在可勾的列（待填金額沒有、別單位不在畫面上）', h.boxes());
  ok(!/data-batch|pick-bar|is-sel/.test(h.el.innerHTML) && /aria-label="全選 4 筆"/.test(h.headAll()) && !/ checked/.test(h.headAll()), '沒勾任何一筆：沒有批次鈕與橫條，表頭第一格是全選（4 筆）', h.headAll());
  h.pick('APV-U'); h.pick('APV-M');
  ok(h.sum() === '已勾 2 筆・500 元' && /data-batch="go">一鍵標記已匯款</.test(h.el.innerHTML) && !/ checked/.test(h.headAll()), '勾兩筆：表頭換成橫條，筆數與合計正確、按鈕可按', h.sum());
  h.pick('APV-U', false);
  ok(h.sum() === '已勾 1 筆・400 元' && same(h.checked(), ['APV-M']), '取消勾選：合計跟著變');
  h.pickAll();
  ok(same(h.checked().sort(), [...IDS].sort()) && h.sum() === '已勾 4 筆・1,000 元' && / checked/.test(h.headAll()), '全選＝只含畫面上可勾的列，合計正確', [h.checked(), h.sum()]);
  h.clear();
  ok(h.checked().length === 0 && !/pick-bar|data-batch/.test(h.el.innerHTML), '按「取消勾選」：全部清掉、橫條收起', h.checked());
  h.pickAll();
  h.group('unit'); h.group('payee'); h.group('month');
  ok(h.checked().length === 4, '換彙整方式（同一批列）：勾選留著，勾選框都在', h.checked());
  h.pickAll(false);
  ok(h.checked().length === 0, '取消全選');
  h.tab('all'); await tick();
  ok(same(h.boxes().sort(), [...IDS].sort()), '「全部」分頁：已匯款那列沒有勾選框', h.boxes());
  h.tab('paid'); await tick();
  ok(h.boxes().length === 0 && !/pick-bar|c-pick/.test(h.el.innerHTML), '已匯款分頁：沒有勾選欄與勾選列');
  h.unmount();
}

// ── 換篩選、重新載入後清空 ──
for (const [name, change] of [
  ['換單位', (h) => { h.unit('ub'); h.unit('ua'); }],
  ['搜尋', (h) => { h.search('範例'); h.search(''); }],
  ['只看我負責的單位', (h) => { h.mine(true); h.mine(false); }],
  ['換匯款月份', async (h) => { h.month('2026-11'); await tick(); }],
  ['換分頁籤', async (h) => { h.tab('all'); await tick(); h.tab('pending'); await tick(); }],
  ['重新載入（再按一次同一個分頁籤）', async (h) => { h.tab('pending'); await tick(); }]
]) {
  const h = await mount();
  h.pickAll();
  await change(h);
  h.go(); await h.wait();
  ok(h.checked().length === 0 && h.marks().length === 0, `${name}後勾選清空，按批次鈕不會送出任何一筆`, [h.checked(), h.marks()]);
  h.unmount();
}

// ── 全部成功：依序、各帶自己的 rev、四種都送 apvRemitMark ──
{
  const h = await mount();
  form.date = '2026-12-22'; form.note = '  年底批次 ';
  h.pickAll(); h.go(); await h.wait();
  const m = h.marks();
  ok(same(m.map((p) => [p.id, p.rev]), [['APV-U', 3], ['APV-A', 2], ['RC0001@2026-12', 0], ['APV-M', 5]]), '單位請款、代墊、例行款、手動款：依序送 apvRemitMark，id 與 rev 是各列自己的', m);
  ok(m.every((p) => p.paid_date === '2026-12-22' && p.note === '年底批次' && same(Object.keys(p).sort(), ['id', 'note', 'paid_date', 'rev'])), '匯款日與備註套用到每一筆，欄位同單筆', m);
  ok(h.maxLive() === 1, '一次只送一筆（不平行）', h.maxLive());
  ok(h.calls.filter((c) => c[0] !== 'apvRemitList').every((c) => c[0] === 'apvRemitMark'), '沒有用到其他寫入 action');
  const dlg = h.dialogs[0].body.innerHTML;
  ok(/共 4 筆，合計 NT\$ 1,000/.test(dlg) && /其中 1 筆沒有收款帳戶/.test(dlg) && /請先在網銀完成匯款或預約匯款；這裡只做記錄，系統不會轉帳/.test(dlg), '確認框：筆數、總金額、沒帳戶 1 筆（代墊不算）、不會轉帳', dlg);
  ok(dlg.includes(`max="${maxPaidDate(taipeiToday())}" value="${taipeiToday()}"`), '確認框匯款日預設今天、最晚第 90 天（同單筆框）', dlg);
  ok(/成功 4 筆，合計 NT\$ 1,000<\/p>/.test(h.result()) && !/data-kind/.test(h.result()), '結果：成功 4 筆', h.result());
  ok(h.calls.filter((c) => c[0] === 'apvRemitList').length === 2 && h.checked().length === 0, '送完重新讀清單、勾選清空');
  ok(h.dialogs.find((d) => d.title === '標記中…').closed === true, '進度框有關掉');
  form.date = '2026-12-23'; form.note = '';
  h.unmount();
}

// ── 中間一筆 conflict：其他照成功 ──
{
  const h = await mount({ reply: (id) => (id === 'APV-A' ? { ok: false, error: 'conflict', data: { message: '這張單剛被別人處理過，請重新整理' } } : { ok: true, data: { status: 'done' } }) });
  h.pickAll(); h.go(); await h.wait();
  ok(h.marks().length === 4, '一筆 conflict 不影響後面的', h.marks().map((p) => p.id));
  ok(/成功 3 筆，合計 NT\$ 800；失敗 1 筆/.test(h.result()) && /範例APV-A　NT\$ 200　失敗：這張單剛被別人處理過，請重新整理/.test(h.result()), '結果列出失敗哪一筆與原因', h.result());
  h.unmount();
}

// ── 逾時／斷線：結果不明、不重送、後面不送 ──
for (const error of ['請求逾時，請稍後再試', 'Failed to fetch', 'Load failed', '伺服器回應格式錯誤', '系統忙碌中，請稍後再試']) {
  const h = await mount({ reply: (id) => (id === 'APV-A' ? { ok: false, error } : { ok: true, data: { status: 'done' } }) });
  h.pickAll(); h.go(); await h.wait();
  ok(same(h.marks().map((p) => p.id), ['APV-U', 'APV-A']), `「${error}」：那筆只送一次、後面的不送`, h.marks().map((p) => p.id));
  ok(/成功 1 筆，合計 NT\$ 100；結果不明 1 筆、未送出 2 筆/.test(h.result()) && /範例APV-A　NT\$ 200　結果不明，請看重新載入後的狀態/.test(h.result()) && (h.result().match(/未送出<\/li>/g) || []).length === 2, `「${error}」：結果標「結果不明」與「未送出」`, h.result());
  h.unmount();
}

// ── 登入失效：停止 ──
{
  const h = await mount({ reply: (id) => (id === 'APV-A' ? { ok: false, error: 'unauthorized' } : { ok: true, data: { status: 'done' } }) });
  h.pickAll(); h.go(); await h.wait();
  ok(h.marks().length === 2, '登入失效後停止送', h.marks().map((p) => p.id));
  ok(/失敗 1 筆、未送出 2 筆/.test(h.result()) && /失敗：登入已過期，請重新登入/.test(h.result()), '結果：登入失效那筆失敗、後面未送出', h.result());
  h.unmount();
}

// ── 未來日期、沒填日期、按取消 ──
const plus = (n) => new Date(Date.parse(`${taipeiToday()}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
for (const [date, msg] of [['2999-01-01', '匯款日最多只能選 90 天內'], [plus(91), '匯款日最多只能選 90 天內'], ['', '請選匯款日']]) {
  const h = await mount();
  form.date = date;
  h.pickAll(); h.go(); await h.wait();
  ok(h.marks().length === 0 && h.toasts.includes(msg) && h.checked().length === 4, `匯款日「${date}」被擋：一筆都沒送、勾選留著`, h.toasts);
  form.date = '2026-12-23';
  h.unmount();
}
{
  const h = await mount({ confirm: null });
  h.pickAll(); h.go(); await h.wait();
  ok(h.marks().length === 0, '確認框按取消：不送');
  h.go(); await h.wait();
  ok(h.dialogs.length === 2, '取消後可以再按一次');
  h.unmount();
}

// ── 連按、送出中按單筆 ──
{
  const h = await mount();
  h.pickAll(); h.go(); h.go(); h.go();
  await tick();
  ok(h.dialogs.filter((d) => d.title === '一鍵標記已匯款').length === 1 && /data-batch="go" disabled>送出中 /.test(h.el.innerHTML), '送出中：按鈕鎖住並顯示進度', h.dialogs.map((d) => d.title));
  h.go(); h.act('mark', 'APV-U');
  await h.wait();
  ok(h.marks().length === 4, '連按、送出中再按（含單筆標記）都不會重複送', h.marks().map((p) => p.id));
  ok(h.toasts.includes('正在批次標記，請等結果出來'), '送出中按單筆標記有提示');
  h.unmount();
}

// ── 送到一半離開這一頁：後面不送 ──
{
  const h = await mount();
  h.pickAll(); h.go(); await tick(); h.unmount(); await h.wait();
  ok(h.marks().length < 4 && /未送出/.test(h.result()), '離開匯款清單後不在背景繼續送', h.marks().map((p) => p.id));
}

// ── 試跑模式：不可顯示成成功 ──
{
  const h = await mount({ reply: () => ({ ok: true, dryrun: true, data: { dryRun: true } }) });
  h.pickAll(); h.go(); await h.wait();
  ok(h.marks().length === 1 && h.result() === '' && h.toasts.includes('試跑模式，未真的寫入'), '試跑：只提示未寫入，沒有「成功」結果框', [h.toasts, h.result()]);
  __setDryRun(true);
  ok(!isReadAction('platform', 'apvRemitMark', {}), 'apvRemitMark 在平台試跑模式是會被攔的寫入');
  __setDryRun(null);
  h.unmount();
}

// ── 匯款日選未來（2027-01-02）：今天、明天、第 90 天可以送；月份選單有未來月份；不在目前看的月份要提示 ──
{
  const TODAY = taipeiToday();
  const hintOf = (d) => `可在「已匯款」分頁選 ${monthLabel(d.slice(0, 7))}看到`;
  const other = (d) => d.slice(0, 7) !== TODAY.slice(0, 7);
  for (const [name, date] of [['今天', TODAY], ['明天', plus(1)], ['第 90 天', plus(90)]]) {
    form.date = date;
    const b = await mount();
    b.pickAll(); b.go(); await b.wait();
    ok(b.marks().length === 4 && b.marks().every((p) => p.paid_date === date), `整批匯款日選${name}：照送`, b.marks());
    ok(b.result().includes('data-role="month-hint"') === other(date) && (!other(date) || b.result().includes(hintOf(date))), `整批匯款日選${name}：結果框${other(date) ? '提示選哪個月份' : '不提示'}`, b.result());
    b.unmount();
    const s = await mount({ single: true });
    s.act('mark', 'APV-U'); await s.wait();
    const dlg = s.dialogs[0].body.innerHTML;
    ok(dlg.includes(`max="${maxPaidDate(TODAY)}" value="${TODAY}"`), '單筆確認框：預設今天、最晚第 90 天', dlg);
    const toast = '已標記匯款，這張單結案了' + (other(date) ? `。${hintOf(date)}` : '');
    ok(s.marks().length === 1 && s.marks()[0].paid_date === date && s.toasts.includes(toast), `單筆匯款日選${name}：照送、提示字正確`, [s.marks(), s.toasts]);
    s.unmount();
  }
  for (const date of [plus(91), '']) {
    form.date = date;
    const s = await mount({ single: true });
    s.act('mark', 'APV-U'); await s.wait();
    ok(s.marks().length === 0 && s.toasts.includes(date ? '匯款日最多只能選 90 天內' : '請選匯款日'), `單筆匯款日「${date}」被擋`, s.toasts);
    s.unmount();
  }
  // 全部失敗：不提示月份
  form.date = plus(90);
  const f = await mount({ reply: () => ({ ok: false, error: 'conflict' }) });
  f.pickAll(); f.go(); await f.wait();
  ok(f.result() !== '' && !f.result().includes('month-hint'), '一筆都沒成功：不提示月份', f.result());
  f.unmount();
  form.date = '2026-12-23';
  // 月份選單：含未來月份、預設本月
  const m = await mount();
  m.tab('paid'); await tick();
  const sel = /data-role="month"[^>]*>(.*?)<\/select>/.exec(m.el.innerHTML)[1];
  const opts = [...sel.matchAll(/value="(\d{4}-\d{2})"/g)].map((x) => x[1]);
  ok(opts[0] === maxPaidDate(TODAY).slice(0, 7) && opts.includes(TODAY.slice(0, 7)) && new RegExp(`value="${TODAY.slice(0, 7)}" selected`).test(sel), '匯款月份選單：最上面是第 90 天那個月、預設本月', opts);
  m.month(opts[0]); await tick();
  ok(m.calls.filter((c) => c[0] === 'apvRemitList').pop()[1].month === opts[0], '選未來月份：照那個月重讀清單', opts[0]);
  m.unmount();
}

// ── 純函式 ──
ok(pickable(ROWS[0]) && !pickable(ROWS[4]) && !pickable(ROWS[5]), 'pickable：待出帳可勾；待填金額、已匯款不可');
ok(['ok', 'dry', 'fail', 'auth', 'unknown', 'unknown'].join() === [{ ok: true, data: { status: 'done' } }, { ok: true, dryrun: true }, { ok: false, error: 'need_amount' }, { ok: false, error: 'unauthorized' }, { ok: false, error: 'Failed to fetch' }, null].map(markOutcome).join(), 'markOutcome 分類');
{
  let n = 0;
  const out = await markBatch([1, 2, 3], async () => { n++; throw new Error('x'); });
  ok(n === 1 && out.map((x) => x.kind).join() === 'unknown,unsent,unsent', 'markBatch：送出丟例外＝結果不明、不重送、後面不送');
}

// ── 拒絕代碼白名單、成功要 status＝done ──
for (const error of ['conflict', 'forbidden', 'not_found', 'bad_request', 'need_amount', 'not_inited']) ok(markOutcome({ ok: false, error }) === 'fail', `markOutcome：${error}＝失敗（照送後面的）`);
for (const res of [{ ok: false, error: 'busy' }, { ok: false, error: 'server_error' }, { ok: false, error: 'no_account' }, { ok: false, error: 'GATEWAY' }, { ok: true }, { ok: true, data: {} }, { ok: true, data: { status: 'handling' } }, { ok: 'true', data: { status: 'done' } }])
  ok(markOutcome(res) === 'unknown', `markOutcome：${JSON.stringify(res)}＝結果不明`);
for (const [name, bad] of [['白名單外的代碼', { ok: false, error: 'busy' }], ['ok 但 status 不是 done', { ok: true, data: { status: 'handling' } }]]) {
  const h = await mount({ reply: (id) => (id === 'APV-A' ? bad : { ok: true, data: { status: 'done' } }) });
  h.pickAll(); h.go(); await h.wait();
  ok(same(h.marks().map((p) => p.id), ['APV-U', 'APV-A']) && /結果不明 1 筆、未送出 2 筆/.test(h.result()), `${name}：停下來、後面不送`, [h.marks().map((p) => p.id), h.result()]);
  h.unmount();
}

// ── 標記成功、清單重讀還沒回來（或失敗）：成功的列不能再勾、再標 ──
const held = () => new Promise(() => {});   // 重讀一直沒回來
const broken = () => Promise.resolve({ ok: false, error: '請求逾時，請稍後再試' });
for (const [name, later] of [['重讀延遲', held], ['重讀失敗', broken]]) {
  // 批次：A 那筆 conflict，其他三筆成功
  const h = await mount({ single: true, list: (n) => (n > 1 ? later() : null), reply: (id) => (id === 'APV-A' ? { ok: false, error: 'conflict' } : { ok: true, data: { status: 'done' } }) });
  h.pickAll(); h.go(); await h.wait();
  if (later === held) ok(same(h.boxes(), ['APV-A']) && same([...h.el.innerHTML.matchAll(/data-act="mark" data-id="([^"]+)"/g)].map((m) => m[1]).filter((v, i, a) => a.indexOf(v) === i), ['APV-A']), `${name}（批次）：只有沒成功的那筆還有勾選框與「標記已匯款」`, h.boxes());
  h.act('mark', 'APV-U'); h.act('mark', 'RC0001@2026-12'); await h.wait();
  h.search('範例'); h.search('');   // 用手上的舊資料重畫
  h.pickAll(); h.go(); await h.wait();
  ok(same(h.marks().map((p) => p.id), [...IDS, 'APV-A']), `${name}（批次）：成功的不會再送，沒成功的那筆仍可再標`, h.marks().map((p) => p.id));
  h.unmount();
  // 單筆
  const s1 = await mount({ single: true, list: (n) => (n > 1 ? later() : null) });
  s1.act('mark', 'APV-U'); await s1.wait();
  s1.act('mark', 'APV-U'); await s1.wait();
  s1.search('範例'); s1.search('');
  const kpi = /data-role="kpi-pending">.*?rmx-v[^"]*">([^<]*)<\/div><div class="rmx-s">(\d+) 筆/.exec(s1.el.innerHTML);
  ok(s1.marks().length === 1 && !s1.boxes().includes('APV-U') && !/data-id="APV-U"/.test(s1.el.innerHTML), `${name}（單筆）：同一筆整列移出，不能再勾、再標`, [s1.marks(), s1.boxes()]);
  ok(!!kpi && kpi[1] === '900' && kpi[2] === '4', `${name}（單筆）：也不在待出帳合計裡`, kpi && kpi.slice(1));
  s1.pickAll(); s1.go(); await s1.wait();
  ok(s1.marks().filter((p) => p.id === 'APV-U').length === 1, `${name}（單筆）：一鍵標記也不會帶到它`, s1.marks().map((p) => p.id));
  s1.unmount();
}
{
  const h = await mount({ single: true });
  h.act('mark', 'APV-U'); await h.wait();
  ok(h.boxes().includes('APV-U'), '重讀成功後以後端資料為準（這個假後端仍回待出帳，就能再勾）');
  h.unmount();
}

// ── 結果清單帶單號；還沒有單號的例行款寫款項說明 ──
{
  const h = await mount({ reply: () => ({ ok: false, error: 'conflict' }) });
  h.pickAll(); h.go(); await h.wait();
  const li = [...h.result().matchAll(/<li[^>]*>([^<]*)</g)].map((m) => m[1].split('　')[0]);
  ok(same(li, ['APV-U', 'APV-A', 'd', 'APV-M']), '結果每筆開頭是單號，虛擬例行款寫款項說明', li);
  h.unmount();
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
