// node test/apv-adv-front-real.test.mjs —— 個人代墊核決表＋月底彙整清單：「真後端＋真前端」串接測試
// 不是手寫假資料：把真的 apps-script/platform/*.gs 載進 vm（harness＋假試算表），用後端真的回應餵給前端 modules/approvals 的畫面函式，
// 前端要送出的動作（核准、退回、重新送簽）也經由真後端處理，證明兩邊的欄位名稱、狀態字串、payload 對得上。
// 涵蓋：送單預告、逐關簽、清單核准／退回／重送、同月分兩張、superseded（已改列／已重新送出）、voided。
// ⚠ 姓名、編號全是假資料（harness 內）；dzy 是 public repo。
'use strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freshApp, counter, post, send, resubmit, decide, tp } from './fixtures/apv-adv-harness.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const lib = await import('../modules/approvals/lib.js');
const cards = await import('../modules/approvals/cards.js');
const monthly = await import('../modules/approvals/monthly.js');
const { routeHtml } = await import('../modules/approvals/route-text.js');
const { esc, datetime } = await import('../platform/fmt.js');
const fmt = { datetime, esc };
const { ok, done } = counter();

const make = (o) => freshApp(Object.assign({ on: '1', monthly: '1' }, o));
const at = (app, s) => { app.now = tp(s); };
const run = (app, when) => app.sb.apvAdvMonthlyRun_(when);
const noCode = (html, l) => ok(!/adv_/.test(html), l, (html.match(/.{0,30}adv_.{0,30}/) || [])[0]);
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

// ── 前端用的假環境：api.call 直接打真後端（以 who 的身分），並記下送出的 payload ──
globalThis.document = { createElement: () => ({ set innerHTML(v) {}, querySelector: () => ({ get value() { return globalThis.__note || ''; } }) }) };
function fakeSlot() {
  const listeners = {};
  const detail = { innerHTML: '' };
  return {
    _html: '',
    get innerHTML() { return this._html; },
    set innerHTML(v) { this._html = v; detail.innerHTML = ''; },
    addEventListener(t, fn) { listeners[t] = fn; },
    removeEventListener(t) { delete listeners[t]; },
    click(act, id) {
      const btn = { getAttribute: (k) => (k === 'data-mact' ? act : null), disabled: false, closest: (sel) => (sel === '[data-role="apv-monthly-card"]' ? card : null) };
      const card = { getAttribute: (k) => (k === 'data-id' ? id : null), querySelector: () => detail };
      return listeners.click({ target: { closest: (sel) => (sel === '[data-mact]' ? btn : null) } });
    },
    detail
  };
}
function ctxFor(app, who, log) {
  return { fmt, nav() {}, api: { call: async (m, a, p) => { const r = post(app, who, a, p); log.push({ a, p, r }); return r; } },
    ui: { loading() {}, toast: (t, k) => log.push({ toast: t, kind: k }), confirm: async () => true, dialog: async () => 'ok' } };
}

// 真後端回過的清單／明細列：收起來，最後拿前端讀的欄位名稱去對
const seenLists = [], seenItems = [];
function realList(app, who, id) {
  const r = post(app, who, 'apvAdvMonthlyGet', { id });
  if (r.ok) { seenLists.push(r.data.list); seenItems.push(...r.data.list.items); }
  return r;
}
function realLists(app, who) {
  const r = post(app, who, 'apvAdvMonthlyList', {});
  if (r.ok) seenLists.push(...r.data.lists);
  return r;
}

// ===== 1. 送單預告、送單確認框（真的 apvRoutePreview）=====
{
  const app = make();
  at(app, '2026-12-05 10:00');
  const pv = post(app, 'DZY902', 'apvRoutePreview', { type: 'advance', amount: 4800 });
  ok(pv.ok && lib.isMatrixRoute(pv.data), '真後端：apvRoutePreview 回 matrix（前端 isMatrixRoute 認得）', Object.keys(pv.data || {}));
  const hint = lib.advHintText(pv.data), box = routeHtml(pv.data, 'advance', esc);
  ok(hint === '區經理 → 營運總監', '送單預告：4,800 的店長＝區經理 → 營運總監（兩位都有人，沒有「略過」）', hint);
  ok(box.includes('第 1 關：區經理：由 測試巳 簽') && box.includes('第 2 關：營運總監：由 測試丙 簽') && box.includes('「店長」') && box.includes('2 關'), '確認框逐關：中文職稱、真的候選人姓名', text(box));
  noCode(hint + box, '預告與確認框不含 adv_');
  const pv2 = post(app, 'DZY926', 'apvRoutePreview', { type: 'advance', amount: 4800 });   // 沒劃區、品牌也沒有營運總監
  const h2 = lib.advHintText(pv2.data), b2 = routeHtml(pv2.data, 'advance', esc);
  ok(h2.includes('區經理（目前沒有人，略過）') && h2.includes('營運總監（目前沒有人，略過）') && (b2.match(/目前沒有人，略過/g) || []).length >= 2, '沒人的關：預告與確認框都寫「目前沒有人，略過」', [h2, text(b2)]);
  ok(h2.split('略過').length - 1 === 2, '預告每一關的「略過」只出現一次（兩關兩個，沒有重複）', h2);
  const off = make({ on: '0' });
  const pvOff = post(off, 'DZY902', 'apvRoutePreview', { type: 'advance', amount: 4800 });
  ok(pvOff.ok && !lib.isMatrixRoute(pvOff.data) && lib.advHintText(pvOff.data) === '', '開關關：後端沒有 matrix → 前端不預告（畫面不變）');
}

// ===== 2. 逐關簽核（真的單、真的 apvGet、apvTodo）=====
{
  const app = make();
  at(app, '2026-12-05 10:00');
  const id = send(app, 'DZY902', 4800).data.id;
  const get = () => post(app, 'DZY902', 'apvGet', { id }).data;
  let g = get();
  let html = cards.detailHtml(g, esc, fmt);
  ok(html.includes('區經理：等 測試巳 簽') && html.includes('營運總監：由 測試丙 簽') && lib.whereText(g.form) === '卡在：區經理（測試巳）', '送出後：第一關等區經理，卡在誰是中文職稱', text(html));
  noCode(html + cards.cardHtml(g.form, 'mine', esc, fmt), '送出後的單不含 adv_');
  const tdo = post(app, 'DZY916', 'apvTodo');
  ok(tdo.ok && tdo.data.sign.length === 1 && lib.buildAlerts(tdo.data).some((a) => a.text === '待我簽 1 張'), '區經理的待辦（真 apvTodo）→ 首頁提醒「待我簽 1 張」', tdo.data.sign.length);
  ok(decide(app, 'DZY916', id, 'approve').ok, '區經理核准（真 apvDecide）');
  g = get(); html = cards.detailHtml(g, esc, fmt);
  ok(html.includes('區經理：已簽') && html.includes('營運總監：等 測試丙 簽') && lib.whereText(g.form) === '卡在：營運總監（測試丙）', '逐關：區經理已簽、換營運總監', text(html));
  ok(decide(app, 'DZY903', id, 'approve').ok && get().form.status === 'handling', '營運總監核准 → 進匯款清單（待承辦），不再自動加財務部總監');
  // 略過、本人略過：沒人的關
  const id2 = send(app, 'DZY926', 4800).data.id;
  const h2 = cards.detailHtml(post(app, 'DZY926', 'apvGet', { id: id2 }).data, esc, fmt);
  ok(h2.includes('目前沒有人，略過') && (h2.match(/略過/g) || []).length === (h2.match(/目前沒有人，略過/g) || []).length, '真單的略過關：圖示不再多寫一次「略過」', text(h2));
  // 12,000：執行長＝總經理同一人 → 前面已簽過
  const fz = post(app, 'DZY902', 'apvGet', { id: send(app, 'DZY902', 12000).data.id }).data;
  ok(cards.detailHtml(fz, esc, fmt).includes('總經理'), '12,000 的單逐關含總經理');
}

// ===== 3. 月底清單：核准／退回／重送（前端 mountMonthly → 真後端）=====
{
  const app = make();
  at(app, '2026-12-05 10:00');
  const a = send(app, 'DZY902', 1500).data.id, b = send(app, 'DZY902', 4500).data.id;
  at(app, '2026-12-31 23:30'); const run1 = run(app);
  const id = 'ADM-202612-DZY902';
  ok(run1.ok && run1.created[0] === id, '真後端產生月底清單', run1);

  // 區經理：待我簽（真 apvTodo.monthly）→ 前端畫卡片 → 展開明細（真 apvAdvMonthlyGet）→ 核准
  const log = [], slot = fakeSlot();
  const todo = post(app, 'DZY916', 'apvTodo');
  seenLists.push(...(todo.data.monthly || []));
  ok(todo.ok && todo.data.monthly.length === 1 && todo.data.monthly[0].act === 'sign', '真 apvTodo.monthly：區經理有 1 張要簽（act=sign）');
  let changed = 0;
  const mon = monthly.mountMonthly(slot, ctxFor(app, 'DZY916', log), { scope: 'sign', title: '月底代墊彙整', onChanged: async () => { changed++; } });
  mon.set(todo.data.monthly.filter((m) => m.act !== 'resend'), false);
  ok(slot.innerHTML.includes('data-id="ADM-202612-DZY902"') && slot.innerHTML.includes('data-mact="approve"') && slot.innerHTML.includes('data-mact="reject"') && slot.innerHTML.includes('共 2 筆') && slot.innerHTML.includes('NT$ 6,000'), '卡片：核准／退回鈕（後端 can.decide）、共 2 筆、合計 6,000（後端 count、total）', text(slot.innerHTML));
  ok(/測試品牌|麻的小辛辣/.test(slot.innerHTML) && slot.innerHTML.includes('光復'), '標題帶真的品牌與單位名稱（sender.brand_name、unit_name）', (slot.innerHTML.match(/monthly-title">([^<]*)</) || [])[1]);
  noCode(slot.innerHTML, '清單卡片不含 adv_');
  await slot.click('view', id);
  ok(slot.detail.innerHTML.includes(a) && slot.detail.innerHTML.includes(b) && slot.detail.innerHTML.includes('1,500') && slot.detail.innerHTML.includes('4,500') && slot.detail.innerHTML.includes('2026-12-10') && slot.detail.innerHTML.includes('測試文具'), '展開明細（真 apvAdvMonthlyGet）：單號、日期、事由、金額都對得上', text(slot.detail.innerHTML));
  ok(slot.detail.innerHTML.includes('這筆需要：區經理') && slot.detail.innerHTML.includes('區經理：等 測試巳 簽') && slot.detail.innerHTML.includes('營運總監：由 測試丙 簽'), '每筆需要的簽核人、清單簽核路線（steps／candidates／need.label）');
  noCode(slot.detail.innerHTML, '清單明細不含 adv_');
  log.length = 0;
  await slot.click('approve', id);
  const dec = log.find((x) => x.a === 'apvAdvMonthlyDecide');
  ok(dec && dec.p.id === id && dec.p.rev === 1 && dec.p.step === 0 && dec.p.decision === 'approve' && dec.r.ok && dec.r.data.status === 'signing' && dec.r.data.step === 1 && changed === 1, '核准：前端 payload（id／rev／step／decision）被真後端接受，換到下一關', dec);

  // 營運總監：退回（必填原因）
  const log2 = [], slot2 = fakeSlot();
  const todo2 = post(app, 'DZY903', 'apvTodo');
  ok(todo2.data.monthly.length === 1 && todo2.data.monthly[0].step === 1, '營運總監輪到了（真 apvTodo）');
  const mon2 = monthly.mountMonthly(slot2, ctxFor(app, 'DZY903', log2), { scope: 'sign', title: '月底代墊彙整', onChanged: async () => {} });
  mon2.set(todo2.data.monthly, false);
  globalThis.__note = '';
  await slot2.click('reject', id);
  ok(!log2.some((x) => x.a === 'apvAdvMonthlyDecide'), '退回沒寫原因：前端擋下，沒打後端');
  globalThis.__note = '4,500 那筆請先確認';
  await slot2.click('reject', id);
  const rj = log2.find((x) => x.a === 'apvAdvMonthlyDecide');
  ok(rj && rj.p.decision === 'reject' && rj.p.note === '4,500 那筆請先確認' && rj.r.ok && rj.r.data.status === 'rejected', '退回：payload 帶原因，真後端回 rejected', rj && rj.r);

  // 送件人：我的單（真 apvAdvMonthlyList）→ 看到退回原因 → 補說明重新送簽（真 apvAdvMonthlyResend）
  realLists(app, 'DZY902');   // 被退回的那張（含 reject_note）也收進欄位對照
  const log3 = [], slot3 = fakeSlot();
  const mon3 = monthly.mountMonthly(slot3, ctxFor(app, 'DZY902', log3), { scope: 'mine', title: '月底代墊彙整清單', showEmptyOn: true, onChanged: async () => {} });
  await mon3.fetch();
  ok(slot3.innerHTML.includes('已退回') && slot3.innerHTML.includes('退回原因：4,500 那筆請先確認（測試丙）') && slot3.innerHTML.includes('data-mact="resend"') && !slot3.innerHTML.includes('data-mact="approve"'), '我的單：真 apvAdvMonthlyList 的 reject_note、can.resend 都讀得到；送件人沒有核准鈕', text(slot3.innerHTML));
  noCode(slot3.innerHTML, '被退回的清單不含 adv_');
  globalThis.__note = '已確認金額沒錯';
  await slot3.click('resend', id);
  const rs = log3.find((x) => x.a === 'apvAdvMonthlyResend');
  ok(rs && rs.p.id === id && rs.p.rev === 1 && rs.p.note === '已確認金額沒錯' && rs.r.ok && rs.r.data.status === 'signing' && rs.r.data.rev === 2 && rs.r.data.count === 2 && rs.r.data.total === 6000, '重新送簽：payload（id／rev／note）被真後端接受，版次 +1、count／total 回來', rs && rs.r);
  const after = realList(app, 'DZY902', id).data.list;
  ok(after.rev === 2 && after.status === 'signing' && after.step === 0, '重送後清單回到第一關');
  realLists(app, 'DZY902');
}

// ===== 4. 同月分兩張（調動）=====
{
  const app = make();
  at(app, '2026-12-05 10:00'); send(app, 'DZY902', 4000);
  at(app, '2026-12-20 10:00');
  const C = app.sb.STF_COL, r = app.sheets.staff._data.find((x) => x[C.emp_no] === 'DZY902');
  r[C.unit] = 'mzt-gf';
  app.sheets.regions._data.push(['r-mzt-a', '墨竹亭一區', 'mzt', 'mzt-gf', 'DZY925', 'TRUE', '', '']); app.sb.regionCtxReset_();
  at(app, '2026-12-21 10:00'); send(app, 'DZY902', 4500);
  at(app, '2026-12-31 23:30'); run(app);
  const mine = realLists(app, 'DZY902');
  ok(mine.ok && mine.data.lists.length === 2, '真後端：同一人同月兩張（依送出時單位分張）', mine.data.lists.map((l) => l.id));
  const [x, y] = mine.data.lists;
  ok(x.sender.unit_name === y.sender.unit_name && x.sender.brand_name && y.sender.brand_name && x.sender.brand_name !== y.sender.brand_name, '兩張單位名稱相同、品牌名稱不同（後端 sender.brand_name 有值）', [x.sender, y.sender]);
  const slot = fakeSlot();
  const mon = monthly.mountMonthly(slot, ctxFor(app, 'DZY902', []), { scope: 'mine', title: '月底代墊彙整清單', onChanged: async () => {} });
  mon.set(mine.data.lists, true);
  const titles = [...slot.innerHTML.matchAll(/data-role="monthly-title">([^<]*)</g)].map((m) => m[1]);
  ok(titles.length === 2 && titles[0] !== titles[1] && titles.every((t) => t.includes(x.sender.unit_name)) && titles.some((t) => t.includes(x.sender.brand_name)) && titles.some((t) => t.includes(y.sender.brand_name)), '兩張標題分得出品牌', titles);
  const notes = [...slot.innerHTML.matchAll(/data-role="monthly-split">([^<]*)</g)].map((m) => m[1]);
  ok(notes.length === 2 && notes.every((n) => n.includes('這個月換過單位，所以分成兩張') && n.includes(x.sender.brand_name) && n.includes(y.sender.brand_name)), '兩張都有白話說明「這個月換過單位，所以分成兩張」', notes);
  // 只有一張的人：沒有說明
  const only = make();
  at(only, '2026-12-05 10:00'); send(only, 'DZY902', 1000); at(only, '2026-12-31 23:30'); run(only);
  const s1 = fakeSlot(); const m1 = monthly.mountMonthly(s1, ctxFor(only, 'DZY902', []), { scope: 'mine', title: 't', onChanged: async () => {} });
  m1.set(realLists(only, 'DZY902').data.lists, true);
  ok(!s1.innerHTML.includes('monthly-split') && !s1.innerHTML.includes('換過單位'), '只有一張：沒有分兩張的說明');
  // 兩邊的主管各自只看到自己那張
  ok(post(app, 'DZY925', 'apvAdvMonthlyList', {}).data.lists.length === 1 && post(app, 'DZY916', 'apvAdvMonthlyList', {}).data.lists.length === 1, '各品牌的區負責人只看到自己那一張');
}

// ===== 5. superseded（已改列／已重新送出）與 voided =====
{
  const app = make();
  at(app, '2026-12-05 10:00'); const a = send(app, 'DZY902', 1000).data.id, b = send(app, 'DZY902', 1200).data.id;
  at(app, '2026-12-31 23:30'); run(app);
  const id = 'ADM-202612-DZY902';
  // b 被退回後改金額重送（12 月清單產生之後）→ 12 月那一列已重新送出、還沒進任何清單
  at(app, '2027-01-03 10:00');
  decide(app, 'DZY916', b, 'reject', '金額錯'); resubmit(app, 'DZY902', b, 1900);
  let l = realList(app, 'DZY902', id).data.list;
  let html = monthly.monthlyDetailHtml({ list: l }, esc, fmt);
  const rowB = l.items.find((i) => i.form_id === b);
  ok(rowB.superseded === true && rowB.valid === false && rowB.moved_to === '', '真後端：改成新版、新版還沒進清單 → superseded:true、moved_to 空', rowB);
  ok(html.includes('已重新送出') && !html.includes('已改列到') && html.includes('data-state="superseded"') && /monthly-item-amount" style="[^"]*line-through/.test(html), '前端：寫「已重新送出」，金額劃掉', text(html));
  ok(html.includes(`共 ${l.count} 筆，合計 NT$ ${lib.money(l.total)}`) && l.count === 2, '筆數、合計用後端的 count、total（清單產生時 2 筆）', text(html).match(/共[^）]*/));
  // 1 月產生 → b 的新版進 1 月清單 → 12 月那一列 moved_to 指到 1 月
  at(app, '2027-01-31 23:30'); run(app);
  l = realList(app, 'DZY902', id).data.list;
  const j = 'ADM-202701-DZY902';
  const rowB2 = l.items.find((i) => i.form_id === b);
  html = monthly.monthlyDetailHtml({ list: l }, esc, fmt);
  ok(rowB2.superseded === true && rowB2.moved_to === j && html.includes(`已改列到 ${j}`) && !html.includes('已重新送出'), 'moved_to 有值：寫「已改列到 <清單編號>」', [rowB2.moved_to, text(html).match(/已改列[^。，]*/)]);
  const jl = realList(app, 'DZY902', j).data.list;
  const jh = monthly.monthlyDetailHtml({ list: jl }, esc, fmt);
  ok(jl.items.length === 1 && jh.includes('退回後再送，之前列在 ' + id) && jh.includes('1,900'), '1 月清單：新版那一筆、之前列在 12 月（prev_list）', text(jh));
  noCode(html + jh, 'superseded 畫面不含 adv_');
  // 12 月清單被退回、重送 → 改列的那筆留著看、不計入（moved）
  const log = [];
  post(app, 'DZY916', 'apvAdvMonthlyDecide', { id, rev: l.rev, step: l.step, decision: 'reject', note: '再看一次' });
  const sl = fakeSlot();
  const m2 = monthly.mountMonthly(sl, ctxFor(app, 'DZY902', log), { scope: 'mine', title: 't', onChanged: async () => {} });
  await m2.fetch();
  globalThis.__note = '已處理';
  await sl.click('resend', id);
  const rs = log.find((x) => x.a === 'apvAdvMonthlyResend');
  ok(rs && rs.r.ok && rs.r.data.status === 'signing' && rs.r.data.count === 1 && rs.r.data.total === 1000, '重送：只剩原本仍有效的一筆（count 1、total 1,000）', rs && rs.r);
  l = realList(app, 'DZY902', id).data.list;
  html = monthly.monthlyDetailHtml({ list: l }, esc, fmt);
  ok(l.items.length === 2 && l.count === 1 && html.includes('共 1 筆，合計 NT$ 1,000') && html.includes('另有 1 筆已改列或不算數') && html.includes(`已改列到 ${j}`), '重送後：改列的列仍看得到、不計入；共 1 筆、合計 1,000 是後端的數字', text(html).match(/共[^）]*）?/));

  // voided：一筆有效的都不剩
  const app2 = make();
  at(app2, '2026-12-05 10:00'); const c = send(app2, 'DZY902', 1200).data.id;
  at(app2, '2026-12-31 23:30'); run(app2);
  const vid = 'ADM-202612-DZY902';
  at(app2, '2027-01-03 10:00');
  post(app2, 'DZY916', 'apvAdvMonthlyDecide', { id: vid, rev: 1, step: 0, decision: 'reject', note: '金額錯' });
  decide(app2, 'DZY916', c, 'reject', '金額錯'); resubmit(app2, 'DZY902', c, 1900);
  const vlog = [], vs = fakeSlot();
  const vm = monthly.mountMonthly(vs, ctxFor(app2, 'DZY902', vlog), { scope: 'mine', title: 't', onChanged: async () => {} });
  await vm.fetch();
  globalThis.__note = '已改金額重送';
  await vs.click('resend', vid);
  const vr = vlog.find((x) => x.a === 'apvAdvMonthlyResend');
  ok(vr && vr.r.ok && vr.r.data.status === 'voided' && vr.r.data.count === 0 && vr.r.data.total === 0, '真後端：一筆有效的都不剩 → voided', vr && vr.r);
  const vl = realLists(app2, 'DZY902').data.lists.find((x) => x.id === vid);
  const vc = monthly.monthlyCardHtml(vl, 'mine', esc, [vl]);
  ok(vl.status === 'voided' && vc.includes('已作廢') && vc.includes('不用再簽') && !vc.includes('data-mact="approve"') && !vc.includes('data-mact="reject"') && !vc.includes('data-mact="resend"'), 'voided：狀態文字「已作廢」「不用再簽」，沒有核准、退回、重送鈕', text(vc));
  const vd = monthly.monthlyDetailHtml({ list: realList(app2, 'DZY902', vid).data.list }, esc, fmt);
  ok(vd.includes('data-state="superseded"') && vd.includes('共 0 筆，合計 NT$ 0') && vd.includes('已重新送出'), 'voided 明細：改列的那筆仍看得到（新版還沒進 1 月清單：已重新送出）', text(vd));
  ok((post(app2, 'DZY916', 'apvTodo').data.monthly || []).length === 0, '主管待辦清掉（不用再簽）');
  noCode(vc + vd, 'voided 畫面不含 adv_');
}

// ===== 5b. 替別的單位代墊（開關開）：清單的 by_unit、明細列的 cost_unit 由真後端給、真前端畫 =====
{
  const app = make();
  app.props.APV_ADV_COST_UNIT_ON = '1';
  at(app, '2026-12-05 10:00');
  const sent = send(app, 'DZY915', 800, { b: { cost_unit: 'mala-gf' } });   // 總部總監替門市代墊
  at(app, '2026-12-31 23:30'); run(app);
  const d = realList(app, 'DZY915', 'ADM-202612-DZY915');
  const h = d.ok ? monthly.monthlyDetailHtml({ list: d.data.list }, esc, fmt) : '';
  ok(sent.ok && d.ok && d.data.list.items[0].cost_unit.unit === 'mala-gf' && h.includes('代墊') && h.includes('data-role="monthly-by-unit"'),
    '替別單位代墊：月底清單明細標示歸屬單位、有依單位小計', [sent, d.ok ? text(h) : d]);
}

// ===== 6. 欄位名稱對照：前端讀的每個欄位，真後端都有給 =====
{
  const src = fs.readFileSync(path.join(ROOT, 'modules/approvals/monthly.js'), 'utf8');
  const reads = (re) => [...new Set([...src.matchAll(re)].map((m) => m[1]))];
  const listKeys = new Set(seenLists.flatMap((l) => Object.keys(l)));
  const itemKeys = new Set(seenItems.flatMap((i) => Object.keys(i)));
  const senderKeys = new Set(seenLists.flatMap((l) => Object.keys(l.sender || {})));
  const stepKeys = new Set(seenLists.flatMap((l) => (l.steps || []).flatMap((s) => Object.keys(s))));
  const miss = (want, have) => want.filter((k) => !have.has(k));
  const listWant = reads(/\bl\.([a-z_]+)/g).filter((k) => !['innerHTML', 'length'].includes(k));
  ok(miss(listWant, listKeys).length === 0, '前端讀的清單欄位（l.*）後端都有給', { want: listWant, missing: miss(listWant, listKeys) });
  const itemWant = reads(/\bit\.([a-z_]+)/g);
  ok(miss(itemWant, itemKeys).length === 0 && itemKeys.has('superseded') && itemKeys.has('moved_to'), '前端讀的明細欄位（it.*）後端都有給，含 superseded、moved_to', { want: itemWant, missing: miss(itemWant, itemKeys) });
  const senderWant = reads(/\bs\.([a-z_]+)/g).filter((k) => ['emp', 'name', 'unit_name', 'brand_name', 'dept_name'].includes(k));
  ok(miss(['emp', 'name', 'unit_name', 'brand_name', 'dept_name'], senderKeys).length === 0 && senderWant.length >= 3, '送件人欄位 emp／name／unit_name／brand_name／dept_name 後端都有給', [...senderKeys]);
  ok(miss(['role', 'label', 'status', 'candidates'], stepKeys).length === 0, '關卡欄位 role／label／status／candidates 後端都有給', [...stepKeys]);
  ok(seenLists.some((l) => l.reject_note && l.reject_note.note && l.reject_note.by), '真的被退回過的清單：reject_note 有 note、by');
  ok(seenLists.every((l) => typeof l.count === 'number' && typeof l.total === 'number'), '每張清單 count、total 都是數字');
}
done();
