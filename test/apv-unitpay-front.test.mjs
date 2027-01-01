// node test/apv-unitpay-front.test.mjs —— 單位請款固定三關的前端顯示（docs/approvals/spec.md 第 18 節）
//   路線資料用真的後端（.gs 載進 vm＋假試算表）回的 apvRoutePreview／apvGet；送單頁用極簡假 DOM 跑 mountSubmit。
// ⚠ 姓名、編號全是假資料；dzy 是 public repo。
'use strict';
import { freshApp, peopleWith, J, counter, post, send, decide, rowsOf } from './fixtures/apv-adv-harness.mjs';

const lib = await import('../modules/approvals/lib.js');
const cards = await import('../modules/approvals/cards.js');
const { routeHtml } = await import('../modules/approvals/route-text.js');
const { routeBodyHtml } = await import('../modules/approvals/route-card.js');
const thrAdv = await import('../modules/approvals/thr-adv.js');
const { mountSubmit } = await import('../modules/approvals/views/submit.js');
const { mountThr } = await import('../modules/approvals/views/thr.js');
const { esc, date } = await import('../platform/fmt.js');

const T = counter();
const ok = T.ok;
const text = (h) => h.replace(/<[^>]+>/g, '');
const noCode = (h, l) => ok(!/unit_acct|unit_head|fin_head|adv_|brand_dir|self_sign/.test(text(h)), l, text(h));
const fmt = { datetime: (t) => String(t), esc, date };

const ACCTS = [['DZY928', '測試尾', 'remit', 'dzy-hq', 'fin', 'hs']];
const UNIT_ACCT = { 'mzt-gf': ['DZY909'], 'mzt-hq': ['DZY909'], 'dzy-hq': ['DZY909'], 'mala-gf': ['DZY928'], 'mala-hq': ['DZY928'], ck: ['DZY928'] };
function mk(o) {
  o = o || {};
  const app = freshApp({ people: peopleWith({ DZY912: null }, ACCTS), v2: '1', on: '1' });
  if (o.sw !== null) app.props.APV_UNITPAY_V2_ON = '1';
  const accts = o.accts || UNIT_ACCT;
  Object.keys(accts).forEach((u) => {
    const cur = rowsOf(app, 'apv_accountants').find((r) => r.unit === u);
    app.now += 1000;
    const r = post(app, 'admin', 'apvAcctSave', { unit: u, emps: accts[u], expected_updated_at: cur ? Number(cur.updated_at) : 0 });
    if (!r.ok) throw new Error('設會計失敗 ' + J(r));
  });
  return app;
}
const upBody = (amount) => ({ pay_date: '2026-12-25', category: 'repair', amount, desc: '測試維修', vendor_name: '範例冷凍行' });
const sendUp = (app, emp) => send(app, emp, 8600, { type: 'unitpay', body: upBody(8600) }).data.id;
const get = (app, id) => post(app, 'admin', 'apvGet', { id }).data;
const preview = (app, emp, amount) => post(app, emp, 'apvRoutePreview', Object.assign({ type: 'unitpay' }, amount === undefined ? {} : { amount }));
const card = (data) => routeBodyHtml('unitpay', { kind: 'ok', route: data }, esc);
const box = (data) => routeHtml(data, 'unitpay', esc);
const steps = (data, own) => cards.stepsHtml(data, esc, own);

// ---- 1 名稱 ----
ok(lib.ROLE_LABEL.unit_acct === '單位會計' && lib.stepLabel({ role: 'unit_acct' }) === '單位會計', '單位會計有中文名');
ok(lib.stepLabel({ role: 'adv_ops', label: '營運總監' }) === '營運總監', '有 label 的關優先顯示 label');

// ---- 2 送單預告：一般、本人是會計、沒設會計（都不帶金額）----
{
  const d = preview(mk(), 'DZY901').data;
  const c = card(d), b = box(d);
  ok(/營運總監（[^）]+）/.test(text(c)) && /單位會計（[^）]+）/.test(text(c)) && /財務部主管（[^）]+）/.test(text(c)) && (c.match(/<li /g) || []).length === 4, '一般送件人：三關各有人名＋匯款', text(c));
  ok(/第 1 關：營運總監（.+?第 2 關：單位會計（.+?第 3 關：財務部主管（/.test(text(b)), '確認框三關', text(b));
  noCode(c, '右欄不露代碼');
  noCode(b, '確認框不露代碼');
}
{
  const d = preview(mk(), 'DZY909').data;
  ok(text(card(d)).includes('單位會計（你就是單位會計，自動通過）') && text(box(d)).includes('單位會計（你就是單位會計，自動通過）'), '本人是會計：自動通過', [text(card(d)), text(box(d))]);
  ok(!/核決權限內/.test(text(box(d)).split('第 2 關')[1].split('第 3 關')[0]), '會計那關不寫「核決權限內」');
}
{
  const d = preview(mk({ accts: {} }), 'DZY901').data;
  ok(d.steps[1].vacant_skip === true, '後端帶 vacant_skip');
  for (const [n, h] of [['右欄', card(d)], ['確認框', box(d)]]) {
    ok(text(h).includes('單位會計（沒有設定單位會計，直接到財務部主管）') && !text(h).includes('自動往上'), `沒設會計（${n}）`, text(h));
  }
}

// ---- 3 明細的簽核進度 ----
{
  const app = mk();
  const id = sendUp(app, 'DZY909');
  ok(text(steps(get(app, id), true)).includes('單位會計（你就是單位會計，自動通過）'), '我的單：本人是會計');
  const n = text(steps(get(app, id)));
  ok(n.includes('單位會計（送件人本人就是單位會計，自動通過）') && !n.includes('你就是'), '看別人的單：中性說法', n);
  ok(text(cards.panelHtml(get(app, id).form, get(app, id), 'mine', esc, fmt, {})).includes('你就是單位會計') && !text(cards.panelHtml(get(app, id).form, get(app, id), 'all', esc, fmt, {})).includes('你就是'), '面板：只有「我的單」用「你就是」');
}
{
  const app = mk({ accts: {} });
  const id = sendUp(app, 'DZY901');
  const before = text(steps(get(app, id)));
  ok(before.includes('單位會計（沒有設定單位會計，直接到財務部主管）'), '簽核中、還沒輪到、沒會計', before);
  decide(app, 'DZY903', id, 'approve');
  const after = text(steps(get(app, id)));
  ok(after.includes('跳過單位會計（沒有設定單位會計，直接到財務部主管）') && !after.includes('自動往上'), '第 2 關已略過', after);
  noCode(steps(get(app, id)), '明細不露代碼');
}
{
  // 三關同一人（總經理兼財務部主管也是會計；執行長送單）：簽一次，後面兩關寫「同一人一併完成」
  const app = mk({ accts: { 'dzy-hq': ['DZY904'] } });
  const id = sendUp(app, 'DZY905');
  decide(app, 'DZY904', id, 'approve');
  const t = text(steps(get(app, id)));
  ok((t.match(/同一人一併完成/g) || []).length === 2 && t.includes('單位會計（同一人一併完成）') && t.includes('財務部主管（同一人一併完成）'), 'dup', t);
}
{
  const route = { unitpay: { v: 2 }, steps: [] };
  ok(lib.unitpayNote({ gate: 'unit_acct', status: 'skipped', self_skip: true }, route, false, false) === '送件人本人，略過', '送件人本人略過：不寫成沒有設定');
  ok(lib.unitpayNote({ gate: 'unit_acct', status: 'skipped', override: { to: 'DZY929' } }, route, false, false) === '', '改派的人不能簽而換掉的那一關：不寫成沒有設定');
  ok(lib.unitpayNote({ gate: 'unit_acct', status: 'pending', vacant_skip: true }, route, false, false) === '', '已退回／作廢的單不預告沒會計');
}

// ---- 4 開關關／舊後端：路線畫面與改版前逐字相同 ----
{
  const P = (name) => ({ emp: 'DZY9', name });
  const legacy = { v: 1, handler: 'fin', steps: [{ role: 'head', status: 'pending', candidates: [P('甲')] }, { role: 'brand_dir', status: 'skipped', candidates: [] }, { role: 'fin_head', status: 'pending', candidates: [], self: true }] };
  ok(box(legacy) === '<ol><li>第 1 關：單位主管（甲）</li><li>第 2 關：品牌總監／廚藝總監（目前沒人可簽，會自動往上）</li><li>第 3 關：財務部主管（你本人就是財務部主管，送出即核准）</li></ol><p>簽完進財務部匯款清單，由單位會計出帳。</p>', '舊路線確認框逐字相同', box(legacy));
  ok(card(legacy) === '<ol class="apv-steps" data-role="route"><li class="apv-st "><span class="apv-st-b"><span class="apv-st-t">單位主管</span><span class="apv-st-s">（甲）</span></span></li><li class="apv-st is-skip"><span class="apv-st-b"><span class="apv-st-t">品牌總監／廚藝總監</span><span class="apv-st-s">（目前沒有人，略過）</span></span></li><li class="apv-st is-self"><span class="apv-st-b"><span class="apv-st-t">財務部主管</span><span class="apv-st-s">（你本人，免簽）</span></span></li><li class="apv-st apv-st-end"><span class="apv-st-b"><span class="apv-st-t">財務部匯款</span><span class="apv-st-s">（匯給廠商）</span></span></li></ol>', '舊路線右欄逐字相同', card(legacy));
  const done = { form: { status: 'done', step: null, route: { steps: [{ role: 'head', status: 'done', self: true }, { role: 'fin_head', status: 'done', dup: true }] } }, events: [] };
  ok(steps(done, true) === '<div class="apl-grp"><div class="apl-gt">簽核進度</div><ol class="apl-steps"><li data-role="apv-step"><i>✓</i><span>單位主管（送件人本人核准）</span></li><li data-role="apv-step"><i>✓</i><span>財務部主管</span></li></ol></div>', '舊路線簽核進度逐字相同（dup、self 不加字）', steps(done, true));
  const off = preview(mk({ sw: null }), 'DZY901', 8600).data;
  ok(!off.unitpay && !/單位會計（/.test(text(card(off))) && preview(mk({ sw: null }), 'DZY901').error === 'bad_amount', '開關關：沒有 data.unitpay；沒金額回 bad_amount');
}

// ---- 5 送單頁（假 DOM）：沒填金額也問一次；舊後端／開關關維持原畫面 ----
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function page(answer) {
  const handlers = {};
  const fields = { amount: { value: '', getAttribute: (k) => (k === 'data-field' ? 'amount' : null) } };
  const routeBox = { innerHTML: '' };
  const formBox = { innerHTML: '', querySelector: () => null, querySelectorAll: (s) => { const m = /^\[data-field="(\w+)"\]$/.exec(s); return m && fields[m[1]] ? [fields[m[1]]] : []; } };
  const el = {
    innerHTML: '',
    querySelector: (s) => (s === '[data-role="form"]' ? formBox : s === '[data-role="route-body"]' ? routeBox : s === '[data-role="draft-note"]' ? { textContent: '' } : null),
    addEventListener: (t, f) => { handlers[t] = f; }, removeEventListener: () => {}
  };
  const calls = [];
  const toasts = [];
  const ctx = {
    fmt, user: { id: 'u-front' }, params: {}, ui: { toast: (m) => toasts.push(m), loading: () => {} }, nav: () => {},
    api: { call: async (_m, action, payload) => { if (action !== 'apvRoutePreview') return { ok: false, error: action === 'apvCostUnits' ? '不支援的操作' : 'x' }; calls.push(payload); return answer(payload, calls.length); } }
  };
  const stop = mountSubmit(el, ctx);
  return {
    calls, toasts, stop,
    pick: (type) => handlers.click({ target: { closest: (s) => (s === '[data-type]' ? { getAttribute: () => type } : null) } }),
    amount: (v) => { fields.amount.value = v; handlers.input({ target: fields.amount }); },
    text: () => text(routeBox.innerHTML)
  };
}
const WAIT = 650;
const IDLE = '填完金額後會顯示誰要簽。';
{
  // 新後端、開關開
  const app = mk();
  const p = page((payload) => preview(app, 'DZY901', payload.amount));
  await sleep(5);   // 能力旗標讀完才畫單位請款
  p.pick('unitpay');
  ok(p.text().includes(IDLE), '回應回來前維持原說明', p.text());
  await sleep(WAIT);
  ok(p.calls.length === 1 && J(p.calls[0]) === J({ type: 'unitpay' }), '沒填金額也呼叫、不帶 amount', p.calls);
  ok(p.text().includes('營運總監') && p.text().includes('單位會計') && p.text().includes('財務部主管'), '沒填金額就看得到三關', p.text());
  p.amount('8600');
  await sleep(WAIT);
  ok(p.calls.length === 2 && p.calls[1].amount === 8600 && p.text().includes('單位會計'), '填金額照舊帶 amount', p.calls);
  p.stop();
}
for (const [name, answer] of [
  ['開關關', (app) => (payload) => preview(app, 'DZY901', payload.amount)],
  ['舊後端（回 ok 但沒有 data.unitpay）', () => () => ({ ok: true, data: { steps: [{ role: 'head', status: 'pending', candidates: [{ emp: 'DZY9', name: '甲' }] }], handler: 'fin' } })]
]) {
  const p = page(answer(mk({ sw: null })));
  await sleep(5);   // 能力旗標讀完才畫單位請款
  p.pick('unitpay');
  await sleep(WAIT);
  ok(p.calls.length === 1 && p.text().includes(IDLE) && !p.text().includes('暫時查不到') && !p.toasts.length, `${name}：沒填金額維持原畫面、不報錯`, [p.text(), p.toasts]);
  p.amount('8600');
  await sleep(WAIT);
  ok(/單位主管|財務部主管/.test(p.text()) && !p.text().includes('單位會計') && !p.text().includes(IDLE), `${name}：填金額後照舊顯示`, p.text());
  p.amount('');
  await sleep(WAIT);
  ok(p.calls.length === 2 && p.text().includes(IDLE), `${name}：清掉金額回原說明、不再試問`, p.calls);
  p.stop();
}
{
  // 舊回應不覆蓋新回應：沒金額的試問很慢、金額查詢先回來
  const app = mk();
  const p = page(async (payload) => { if (payload.amount === undefined) { await sleep(900); return { ok: false, error: 'bad_amount' }; } return preview(app, 'DZY901', payload.amount); });
  await sleep(5);   // 能力旗標讀完才畫單位請款
  p.pick('unitpay');
  await sleep(500);
  p.amount('8600');
  await sleep(1100);
  ok(p.calls.length === 2 && p.text().includes('單位會計') && !p.text().includes(IDLE), '舊的試問回應被丟掉', p.text());
  p.stop();
}

// ---- 6 核決權限頁 ----
async function thrPage(data) {
  const el = { innerHTML: '', addEventListener: () => {}, removeEventListener: () => {}, querySelector: () => null, querySelectorAll: () => [] };
  const stop = mountThr(el, { fmt, api: { call: async () => ({ ok: true, data }) }, ui: { toast: () => {} } });
  await sleep(0);
  stop();
  return el.innerHTML;
}
{
  const rows = [{ max: 5000, store_role: 'head', hq_role: 'head' }, { max: null, store_role: 'gm', hq_role: 'gm' }];
  const off = await thrPage({ ver: 1, rows });
  const on = await thrPage({ ver: 1, rows, unitpay_v2_on: true });
  ok(!/thr-unitpay|單位請款/.test(off), '沒有 unitpay_v2_on：不提單位請款（文字不變）');
  const block = /<div class="apvs-desc apvs-desc-adv" data-role="thr-unitpay">[\s\S]*?<\/div>/.exec(on);
  ok(!!block && on.replace(/\n        <div class="apvs-desc apvs-desc-adv" data-role="thr-unitpay">[\s\S]*?<\/div>/, '') === off, '開著：只多一塊說明，其他相同');
  const t = block ? text(block[0]) : '';
  ok(t.includes('已不看這張級距表') && t.includes('單位主管') && t.includes('單位會計') && t.includes('財務部主管') && t.indexOf('單位主管') < t.indexOf('單位會計：') && t.indexOf('單位會計：') < t.indexOf('財務部主管：'), '寫出三關規則', t);
  for (const adv of [{ on: false }, { on: true }, { on: true, v2_on: true }]) {
    const up = Object.assign({ unitpay_v2_on: true }, adv);
    const a = thrAdv.advIntroText(adv), b = thrAdv.advIntroText(up);
    ok(a.includes('單位請款') && !b.includes('單位請款'), `個人代墊說明 ${J(adv)}：開著不再把單位請款算進這張表`, [a, b]);
    const s1 = thrAdv.advSectionHtml(up, esc);
    ok(!s1.includes('單位請款不變'), `唯讀區 ${J(adv)}：開著不寫「單位請款不變」`);
  }
}

T.done();
