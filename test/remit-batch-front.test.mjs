// node test/remit-batch-front.test.mjs —— 匯款清單「勾選多筆一次標記已匯款」（2027-01-01）
// 用最小假 DOM 掛載 views/list.js：勾選／全選／合計、換篩選清空、逐筆依序送、各種失敗、未來日期、連按。全部假名假資料。
'use strict';

let passed = 0, failed = 0;
function ok(c, label, extra) { if (c) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); } }

const store = {};
const form = { date: '2026-12-23', note: '' };   // 假確認框裡填的值
const progressLine = { textContent: '' };
globalThis.window = { localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } } };
globalThis.document = { createElement: () => ({ innerHTML: '', querySelector: (s) => (s === '#remit-batch-pd' ? { value: form.date } : s === '#remit-batch-note' ? { value: form.note } : progressLine) }) };

const { mountList } = await import('../modules/remit/views/list.js');
const { pickable, markOutcome, markBatch } = await import('../modules/remit/lib.js');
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
async function mount({ reply, confirm = 'ok' } = {}) {
  store['dzy.remit.unit'] = 'ua';   // 固定從甲店開始（記住的單位）
  const calls = [], toasts = [], dialogs = [], listeners = {};
  let live = 0, maxLive = 0;
  const el = { innerHTML: '', addEventListener(t, f) { listeners[t] = f; }, removeEventListener() {}, querySelector(sel) { return sel === '[data-role="sum"]' ? { set textContent(v) {} } : null; } };
  const ctx = { params: {}, fmt: { esc, datetime: String },
    ui: { toast: (m) => toasts.push(m), loading() {}, dialog: (o) => { dialogs.push(o); const pr = Promise.resolve(o.title === '一鍵標記已匯款' ? confirm : null); pr.close = () => { o.closed = true; }; return pr; } },
    api: { call: async (mod, action, payload) => {
      calls.push([action, payload]);
      if (action !== 'apvRemitMark') return { ok: true, data: { rows: ROWS, summary: { pending: 6, paid: 1 }, can_add: true, today: '2026-12-23', month: '2026-12' } };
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
    group: (g) => listeners.click(on('[data-group]', node({ 'data-group': g }))),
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
  ok(/is-none/.test(h.el.innerHTML) && /data-batch="go" disabled/.test(h.el.innerHTML), '沒勾任何一筆：批次鈕不可按');
  h.pick('APV-U'); h.pick('APV-M');
  ok(h.sum() === '已勾 2 筆・合計 500 元' && !/data-batch="go" disabled/.test(h.el.innerHTML), '勾兩筆：筆數與合計正確、按鈕可按', h.sum());
  h.pick('APV-U', false);
  ok(h.sum() === '已勾 1 筆・合計 400 元' && same(h.checked(), ['APV-M']), '取消勾選：合計跟著變');
  h.pickAll();
  ok(same(h.checked().sort(), [...IDS].sort()) && h.sum() === '已勾 4 筆・合計 1,000 元', '全選＝只含畫面上可勾的列，合計正確', [h.checked(), h.sum()]);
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
  ok(/共 4 筆，合計 NT\$ 1,000/.test(dlg) && /其中 1 筆沒有收款帳戶/.test(dlg) && /請先在網銀完成匯款；這裡只做記錄，系統不會轉帳/.test(dlg), '確認框：筆數、總金額、沒帳戶 1 筆（代墊不算）、不會轉帳', dlg);
  ok(/max="\d{4}-\d{2}-\d{2}" value="\d{4}-\d{2}-\d{2}"/.test(dlg), '確認框匯款日預設今天、不能選未來（同單筆框）');
  ok(/成功 4 筆，合計 NT\$ 1,000<\/p>/.test(h.result()) && !/data-kind/.test(h.result()), '結果：成功 4 筆', h.result());
  ok(h.calls.filter((c) => c[0] === 'apvRemitList').length === 2 && h.checked().length === 0, '送完重新讀清單、勾選清空');
  ok(h.dialogs.find((d) => d.title === '標記中…').closed === true, '進度框有關掉');
  form.date = '2026-12-23'; form.note = '';
  h.unmount();
}

// ── 中間一筆 conflict：其他照成功 ──
{
  const h = await mount({ reply: (id) => (id === 'APV-A' ? { ok: false, error: 'conflict', data: { message: '這張單剛被別人處理過，請重新整理' } } : { ok: true, data: {} }) });
  h.pickAll(); h.go(); await h.wait();
  ok(h.marks().length === 4, '一筆 conflict 不影響後面的', h.marks().map((p) => p.id));
  ok(/成功 3 筆，合計 NT\$ 800；失敗 1 筆/.test(h.result()) && /範例APV-A　NT\$ 200　失敗：這張單剛被別人處理過，請重新整理/.test(h.result()), '結果列出失敗哪一筆與原因', h.result());
  h.unmount();
}

// ── 逾時／斷線：結果不明、不重送、後面不送 ──
for (const error of ['請求逾時，請稍後再試', 'Failed to fetch', 'Load failed', '伺服器回應格式錯誤', '系統忙碌中，請稍後再試']) {
  const h = await mount({ reply: (id) => (id === 'APV-A' ? { ok: false, error } : { ok: true, data: {} }) });
  h.pickAll(); h.go(); await h.wait();
  ok(same(h.marks().map((p) => p.id), ['APV-U', 'APV-A']), `「${error}」：那筆只送一次、後面的不送`, h.marks().map((p) => p.id));
  ok(/成功 1 筆，合計 NT\$ 100；結果不明 1 筆、未送出 2 筆/.test(h.result()) && /範例APV-A　NT\$ 200　結果不明，請看重新載入後的狀態/.test(h.result()) && (h.result().match(/未送出<\/li>/g) || []).length === 2, `「${error}」：結果標「結果不明」與「未送出」`, h.result());
  h.unmount();
}

// ── 登入失效：停止 ──
{
  const h = await mount({ reply: (id) => (id === 'APV-A' ? { ok: false, error: 'unauthorized' } : { ok: true, data: {} }) });
  h.pickAll(); h.go(); await h.wait();
  ok(h.marks().length === 2, '登入失效後停止送', h.marks().map((p) => p.id));
  ok(/失敗 1 筆、未送出 2 筆/.test(h.result()) && /失敗：登入已過期，請重新登入/.test(h.result()), '結果：登入失效那筆失敗、後面未送出', h.result());
  h.unmount();
}

// ── 未來日期、沒填日期、按取消 ──
for (const [date, msg] of [['2999-01-01', '匯款日不能是未來的日子'], ['', '請選匯款日']]) {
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

// ── 純函式 ──
ok(pickable(ROWS[0]) && !pickable(ROWS[4]) && !pickable(ROWS[5]), 'pickable：待出帳可勾；待填金額、已匯款不可');
ok(['ok', 'dry', 'fail', 'auth', 'unknown', 'unknown'].join() === [{ ok: true }, { ok: true, dryrun: true }, { ok: false, error: 'need_amount' }, { ok: false, error: 'unauthorized' }, { ok: false, error: 'Failed to fetch' }, null].map(markOutcome).join(), 'markOutcome 分類');
{
  let n = 0;
  const out = await markBatch([1, 2, 3], async () => { n++; throw new Error('x'); });
  ok(n === 1 && out.map((x) => x.kind).join() === 'unknown,unsent,unsent', 'markBatch：送出丟例外＝結果不明、不重送、後面不送');
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
