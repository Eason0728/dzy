// node test/apv-travel-matrix.test.mjs —— 差旅餐費（type=travel）改走個人代墊核決表（2026-12-15 主管選「選項一」：跟個人代墊同一張表、簽完直接進匯款清單、沒有財務部主管那一關）
// 開關：APV_TRAVEL_MATRIX_ON 恰好 '1'，而且 APV_ADV_MATRIX_ON 也恰好 '1' 才生效；已送出的單看路線快照、不看開關。契約：docs/approvals/adv-matrix.md 第 1.6 節。
// 期望值照規則手寫（不是從程式常數推出來的）。金額＝整張單的核定總額（這裡用一筆捷運實付，捷運不套上限，合計＝實付）。
// ⚠ 姓名、編號全是假資料；dzy 是 public repo。
'use strict';
import crypto from 'node:crypto';
import { freshApp, peopleWith, J, eq, counter, post, send, decide, formRow, eventsOf, rowsOf, tp } from './fixtures/apv-adv-harness.mjs';

const { ok, done } = counter();
const EXTRA = [
  ['DZY940', '測試甲一', 'staff', 'dzy-hq', 'it', 'hs'],
  ['DZY941', '測試甲二', 'staff', 'dzy-hq', 'it', 'hm'],
  ['DZY944', '測試甲五', 'staff', 'dzy-hq', 'mgmt', 'hs'],
  ['DZY950', '測試乙一', 'staff', 'yiwu-hq', '', 'osv']          // 一悟品牌辦公室的區督導（一悟沒有營運總監）
];
const PPL = (chg) => peopleWith(chg || {}, EXTRA);
const DAY = '2026-12-14';
const iso = (ms) => new Date(ms).toISOString();
let shaN = 0;
/** 差旅收據：每張內容雜湊都不同（差旅不收同一張收據兩次） */
function receipt(app, emp) {
  const r = app.sb.apvFileRegister_(emp, { kind: 'receipt', bytes: 1000, sha256: crypto.createHash('sha256').update('travel-matrix-' + (++shaN)).digest('hex') });
  if (!r.ok || !app.sb.apvFileCommit_(r.id).ok) throw new Error('upload 失敗 ' + J(r));
  return r.id;
}
/** 一張差旅單的內容：一筆捷運（實付＝amount，捷運不套上限，整張合計＝amount）；先寫好那天的出差單快照（沒有出差單＝不給餐費） */
function tbody(app, emp, amount) {
  const s = app.sb.apvTravelSnapPut_(emp, [{ date: DAY, state: 'none', fetched_at: iso(app.now - 60000), fresh_at: iso(app.now - 60000), rows: [] }]);
  if (!s.ok) throw new Error('snap 失敗 ' + J(s));
  return { v: 1, date_from: DAY, date_to: DAY, desc: '測試出差事由', items: [{ k: 'transit', date: DAY, mode: 'metro', paid: amount, file: receipt(app, emp), note: '測試捷運' }] };
}
let cid = 0;
const tsend = (app, emp, amount) => post(app, emp, 'apvSubmit', { client_id: 'client-tm-' + (++cid), type: 'travel', body: tbody(app, emp, amount) });
function mk(o) {
  o = o || {};
  const app = freshApp({ on: o.on === undefined ? '1' : o.on, travelMatrix: o.tm === undefined ? '1' : o.tm, people: o.people || PPL(), heads: o.heads, monthly: o.monthly });
  app.props.APV_TRAVEL_ON = '1';
  return app;
}
/** 送一張差旅、由每關第一位候選人簽到底。回 {t（關卡:誰）, who, status, route, id, s} */
function trun(app, emp, amount) {
  const s = tsend(app, emp, amount);
  if (!s.ok) return { error: s, t: 'ERR ' + J(s) };
  const who = [];
  for (let n = 0; n < 8; n++) {
    const g = post(app, 'admin', 'apvGet', { id: s.data.id }).data.form;
    if (g.status !== 'signing') break;
    const cs = g.route.steps[g.step].candidates;
    who.push(cs.map((c) => c.emp).join('/'));
    const d = decide(app, cs[0].emp, s.data.id, 'approve');
    if (!d.ok) throw new Error(J(d));
  }
  const f = post(app, 'admin', 'apvGet', { id: s.data.id }).data.form;
  const t = f.route.steps.map((x) => (x.label || x.role) + ':' + (x.status === 'done' ? x.by + (x.dup ? '*' : '') + (x.self ? '(本人)' : '') : x.status)).join(' > ');
  return { t, who, status: f.status, route: f.route, id: s.data.id, s };
}

// ===== 1. 開關開：各身分照核決表逐關簽，沒有財務部主管，簽完待出帳 =====
{
  const app = mk();
  // [說明, 送件人, 金額, 期望（關卡:簽的人，手寫）]
  const CASES = [
    ['店長 1,500', 'DZY902', 1500, '區經理:DZY916'],
    ['店長 2,000（上界）', 'DZY902', 2000, '區經理:DZY916'],
    ['店長 2,001', 'DZY902', 2001, '區經理:DZY916 > 營運總監:DZY903'],
    ['店長 10,001', 'DZY902', 10001, '區經理:DZY916 > 營運總監:DZY903 > 執行長:DZY905 > 總經理:DZY904'],
    ['區經理（墨竹亭）953', 'DZY925', 953, '營運總監:DZY924'],
    ['區經理 3,001', 'DZY925', 3001, '營運總監:DZY924 > 執行長:DZY905'],
    ['★品牌辦公室區督導 953', 'DZY916', 953, '營運總監:DZY903'],
    ['品牌辦公室區督導 8,001', 'DZY916', 8001, '營運總監:DZY903 > 執行長:DZY905 > 總經理:DZY904'],
    ['資訊部同仁 953', 'DZY940', 953, '資訊部總監:DZY941'],
    ['資訊部同仁 3,000', 'DZY940', 3000, '資訊部總監:DZY941'],
    ['資訊部同仁 3,001', 'DZY940', 3001, '資訊部總監:DZY941 > 執行長:DZY905'],
    ['財務部同仁 953', 'DZY909', 953, '財務部總監:DZY912'],
    ['採購部同仁 8,000', 'DZY907', 8000, '採購部總監:DZY908 > 執行長:DZY905'],
    ['訓練部同仁 953', 'DZY914', 953, '訓練部總監:DZY915'],
    ['管理部同仁 953（不設總監）', 'DZY944', 953, '管理部總監:skipped > 執行長:DZY905'],
    ['部門總監 953', 'DZY908', 953, '執行長:DZY905'],
    ['部門總監 9,001', 'DZY908', 9001, '執行長:DZY905 > 總經理:DZY904'],
    ['品牌總監 953', 'DZY903', 953, '執行長:DZY905'],
    ['廚藝總監 9,000', 'DZY920', 9000, '執行長:DZY905'],
    // 不在核決表上（計時、正職、行政、央廚同仁、廠長、高層）：現行級距那一關；只剩本人核准才多留一位非本人高層，絕不是財務部主管
    ['正職 800（不在表上）', 'DZY901', 800, '單位主管:DZY902'],
    ['計時 8,600（不在表上）', 'DZY922', 8600, '營運主管（品牌總監／廚藝總監）:DZY903'],
    ['行政 800（不在表上）', 'DZY923', 800, '單位主管:DZY916'],
    ['央廚同仁 800（不在表上）', 'DZY918', 800, '單位主管:DZY919'],
    ['廠長 800（只剩本人）', 'DZY919', 800, '單位主管:DZY919(本人) > 執行長:DZY905'],
    ['執行長 800（只剩本人）', 'DZY905', 800, '單位主管:DZY905(本人) > 總經理:DZY904'],
    ['總經理 800（只剩本人）', 'DZY904', 800, '單位主管:DZY904(本人) > 董事長:DZY906'],
    ['董事長 42,000（只剩本人）', 'DZY906', 42000, '董事長:DZY906(本人) > 總經理:DZY904']
  ];
  CASES.forEach(([n, emp, amt, want]) => {
    const r = trun(app, emp, amt);
    ok(r.t === want && r.status === 'handling' && !r.route.steps.some((s) => s.role === 'fin_head') && r.route.handler === 'fin' && !!r.route.matrix,
      `差旅 ${n} → ${want} → 待出帳，沒有財務部主管`, r.t);
  });
  // 主管提的那一張：品牌辦公室區督導送 953 元差旅
  const s = tsend(app, 'DZY916', 953), id = s.data.id;
  const st = s.data.route.steps;
  ok(s.ok && formRow(app, id).amount === 953 && st.length === 1 && st[0].role === 'adv_ops' && st[0].label === '營運總監' && !st[0].self && s.data.status === 'signing',
    '★區督導 953：第一關是同品牌辦公室的營運主管（不是本人核准、不是財務部主管）', s.data.route);
  ok(decide(app, 'DZY916', id, 'approve').ok === false && decide(app, 'DZY912', id, 'approve').ok === false, '　送件人自己、財務部主管都不能簽');
  ok(decide(app, 'DZY903', id, 'approve').data.status === 'handling', '　營運總監簽完 → 待出帳');
  ok(!eventsOf(app, id).some((e) => /本人核准|財務部主管/.test(e.note)), '　紀錄沒有「本人核准」也沒有財務部主管');
  const l = post(app, 'DZY909', 'apvRemitList', {});
  ok(l.ok && l.data.rows.some((x) => x.id === id && x.state === 'pending' && x.amount === 953), '　進匯款清單待出帳（承辦照舊財務）', l.data && l.data.rows.map((x) => [x.id, x.state]));
  ok(post(app, 'DZY909', 'apvRemitMark', { id, rev: 1, paid_date: '2026-12-15' }).data.status === 'done', '　會計標記已匯款 → 結案');
  // 該品牌沒有營運總監：略過往上給執行長
  const y = trun(app, 'DZY950', 953);
  ok(y.t === '營運總監:skipped > 執行長:DZY905' && y.status === 'handling', '★一悟區督導 953（一悟沒有營運總監）：略過 → 執行長', y.t);
  ok(eventsOf(app, y.id).some((e) => e.action === 'skip' && e.note === '營運總監 找不到合格的人，改找執行長'), '　略過有寫進紀錄');
}

// ===== 2. 開關：恰好 '1'，而且個人代墊開關也要開；關＝與原本相同（核決權限一關＋財務部主管） =====
{
  // 原本：區督導本人就是品牌辦公室的單位主管（5,000 以下）→ 本人核准 → 財務部主管（舊路線沒有 label，顯示代碼；財務部主管關第一位候選人是兼任財務部總監的總經理）
  const OLD = 'head:DZY916(本人) > fin_head:DZY904';
  [['差旅開關沒設', { tm: undefined }], ['差旅開關 0', { tm: '0' }], ['差旅開關 true', { tm: 'true' }], ['差旅開關「 1」', { tm: ' 1' }], ['差旅開、個人代墊開關關', { tm: '1', on: '0' }], ['兩個都關', { tm: '0', on: '0' }]].forEach(([n, o]) => {
    const app = mk(o);
    if (o.tm === undefined) delete app.props.APV_TRAVEL_MATRIX_ON;
    const r = trun(app, 'DZY916', 953);
    ok(r.t === OLD && !r.route.matrix && r.status === 'handling', `${n}：區督導 953 照原本（本人核准→財務部主管）`, r.t);
    const q = trun(app, 'DZY902', 1500);
    ok(q.t === 'head:DZY902(本人) > fin_head:DZY904' && !q.route.matrix, `${n}：店長 1,500 照原本（店長本人在 5,000 以內 → 本人核准 → 財務部主管）`, q.t);
  });
  // 逐字相同：所有人 × 金額，差旅的路線（含預覽人選、改派人選）跟兩個開關都關時一樣
  const ROUTE = (app) => {
    const c = Object.assign(app.sb.apvEnter_Anon_(), { now: app.now });
    const table = app.sb.apvReadTable_(), out = {};
    PPL().forEach((p) => [1, 953, 2000, 2001, 3000, 3001, 5000, 8001, 10001, 30001].forEach((a) => {
      const f = { type: 'travel', sender: p[0], subject: '' };
      const rt = app.sb.apvRouteFor_(c, f, '', a, null, table, false);
      out[p[0] + '|' + a] = rt.ok ? J([rt.eff, app.sb.apvAttachCandidates_(JSON.parse(J(rt.eff.route)), app.sb.apvRCtx_(c, f)),
        rt.eff.index >= 0 ? app.sb.apvReassignMembers_(rt.eff.route, rt.eff.index, rt.eff.status, app.sb.apvRCtx_(c, f)).map((x) => x.emp) : []]) : rt.error;
    }));
    return out;
  };
  const base = ROUTE(mk({ tm: '0', on: '0' }));
  const k = Object.keys(base);
  [['只開個人代墊', { tm: '0', on: '1' }], ['只開差旅', { tm: '1', on: '0' }]].forEach(([n, o]) => {
    const now = ROUTE(mk(o));
    const d = k.filter((x) => now[x] !== base[x]);
    ok(d.length === 0, `${n}：差旅 ${k.length} 種組合（人 × 金額）的路線、預覽人選、改派人選與兩個都關時逐字相同`, d.slice(0, 3));
  });
  const on = ROUTE(mk());
  ok(k.filter((x) => on[x] !== base[x]).length >= k.length * 0.9, '對照組：兩個都開時差旅路線確實變了（證明比對抓得到差異）');
  ok(Object.values(on).every((x) => !x.includes('"fin_head"')), '兩個都開：任何人、任何金額的差旅路線都沒有財務部主管');
}

// ===== 3. 已送出的單看路線快照、不看開關；退回再送照再送當下的開關 =====
{
  const app = mk({ tm: '0' });
  const o1 = tsend(app, 'DZY916', 953).data.id;                         // 舊路線（本人核准→財務部主管）
  app.props.APV_TRAVEL_MATRIX_ON = '1';
  const g = post(app, 'admin', 'apvGet', { id: o1 }).data.form;
  ok(eq(g.route.steps.map((s) => s.role + ':' + s.status), ['head:done', 'fin_head:pending']) && eq(g.route.steps[1].candidates.map((p) => p.emp), ['DZY904', 'DZY912']), '開關打開後：已送出的舊路線差旅單仍是財務部主管那一關', g.route.steps);
  ok(decide(app, 'DZY903', o1, 'approve').ok === false && decide(app, 'DZY912', o1, 'approve').data.status === 'handling', '　照舊由財務部主管簽完 → 待出帳（營運總監不能簽）');
  const n1 = tsend(app, 'DZY916', 953).data.id;                         // 新路線
  app.props.APV_TRAVEL_MATRIX_ON = '0';
  ok(decide(app, 'DZY912', n1, 'approve').ok === false && decide(app, 'DZY903', n1, 'approve').data.status === 'handling', '開關關掉後：開著時送出的差旅單照核決表簽完（不會變回財務部主管）');
  // 退回再送：新的一版照再送當下的開關
  app.props.APV_TRAVEL_MATRIX_ON = '1';
  const n2 = tsend(app, 'DZY916', 953).data.id;
  decide(app, 'DZY903', n2, 'reject', '補收據');
  app.props.APV_TRAVEL_MATRIX_ON = '0';
  const f2 = formRow(app, n2);
  const rs = post(app, 'DZY916', 'apvResubmit', { id: n2, rev: Number(f2.rev), step: null, body: tbody(app, 'DZY916', 953) });
  ok(rs.ok && rs.data.rev === 2 && eq(rs.data.route.steps.map((s) => s.role), ['head', 'fin_head']) && !rs.data.route.matrix, '退回再送時開關已關：新的一版走原本路線', rs);
  const n3 = tsend(app, 'DZY916', 953).data.id;
  decide(app, 'DZY912', n3, 'reject', '補收據');
  app.props.APV_TRAVEL_MATRIX_ON = '1';
  const rs3 = post(app, 'DZY916', 'apvResubmit', { id: n3, rev: 1, step: null, body: tbody(app, 'DZY916', 3001) });
  ok(rs3.ok && eq(rs3.data.route.steps.map((s) => s.label), ['營運總監', '執行長']) && rs3.data.route.matrix.table === 'area', '退回再送時開關已開：新的一版照核決表、依新金額 3,001 重算', rs3.data && rs3.data.route);
  ok(decide(app, 'DZY903', n3, 'approve').data.status === 'signing' && decide(app, 'DZY905', n3, 'approve').data.status === 'handling', '　營運總監 → 執行長 → 待出帳');
}

// ===== 4. 送出後調動：照送出時的單位找現任者（同個人代墊） =====
{
  const app = mk();
  const s = tsend(app, 'DZY916', 953), id = s.data.id;
  const row = app.sheets.staff._data.find((r) => r[app.sb.STF_COL.emp_no] === 'DZY916');
  row[app.sb.STF_COL.unit] = 'mzt-hq';                                  // 送出後調到墨竹亭品牌辦公室
  ok(eq(post(app, 'admin', 'apvGet', { id }).data.form.route.steps[0].candidates.map((p) => p.emp), ['DZY903']) && post(app, 'DZY924', 'apvGet', { id }).ok === false,
    '送出後調品牌：仍由送出時品牌的營運總監簽，新品牌的看不到');
  ok(decide(app, 'DZY903', id, 'approve').data.status === 'handling', '　簽完待出帳');
}

// ===== 5. 找不到人：往上補到底都沒人 → 例外，等人資改派 =====
{
  const app = mk({ people: PPL({ DZY905: null, DZY904: null, DZY906: null }) });
  const x = tsend(app, 'DZY908', 953);
  ok(x.data.status === 'exception', '部門總監送差旅、執行長以上都沒人 → 找不到簽核人（不會無人簽就通過）', x.data);
  ok(post(app, 'DZY911', 'apvTodo').data.exception.some((f) => f.id === x.data.id), '　人資待辦看得到');
}

// ===== 6. 差旅試算 apvTravelQuote 回的路線帶 matrix（跟 apvRoutePreview 同形） =====
{
  const app = mk();
  const q = post(app, 'DZY902', 'apvTravelQuote', { body: tbody(app, 'DZY902', 2500) });
  const r = q.data.route;
  ok(q.ok && q.data.amount === 2500 && eq(r.steps.map((s) => s.label), ['區經理', '營運總監']) && r.handler === 'fin', '試算：店長 2,500 → 區經理、營運總監', r);
  ok(eq(r.matrix, { table: 'store', name: '店長', ladder: [{ max: 2000, role: 'adv_area', label: '區經理' }, { max: 5000, role: 'adv_ops', label: '營運總監' }, { max: 10000, role: 'ceo', label: '執行長' }, { max: null, role: 'gm', label: '總經理' }], at: 1 }),
    '試算的 matrix：table、name、ladder（全部級距）、at（2,500 落在第 2 級）', r.matrix);
  ok(!/DZY\d|測試/.test(J(r.matrix)) && !r.steps.some((s) => s.role === 'ceo' || s.role === 'gm'), '　ladder 不含人名；沒走到的關（執行長、總經理）不回人選');
  const pv = post(app, 'DZY902', 'apvRoutePreview', { type: 'travel', amount: 2500 }).data;
  ok(eq(pv.matrix, r.matrix) && eq(pv.steps.map((s) => s.label), r.steps.map((s) => s.label)), '　跟 apvRoutePreview 同形、同內容');
  const it = post(app, 'DZY940', 'apvTravelQuote', { body: tbody(app, 'DZY940', 500) }).data.route;
  ok(it.matrix.table === 'dept' && it.matrix.ladder[0].label === '資訊部總監' && it.matrix.at === 0, '　部門同仁：階梯第一級寫自己部門的總監', it.matrix);
  const sp = post(app, 'DZY901', 'apvTravelQuote', { body: tbody(app, 'DZY901', 500) }).data.route;
  ok(eq(sp.matrix, { table: 'spend', name: '現行核決權限' }), '　不在表上（正職）：matrix 只有 table、name（spend 沒有階梯）', sp.matrix);
  const off = mk({ tm: '0' });
  const qo = post(off, 'DZY902', 'apvTravelQuote', { body: tbody(off, 'DZY902', 2500) }).data.route;
  ok(qo.matrix === undefined && eq(Object.keys(qo), ['steps', 'handler']) && eq(qo.steps.map((s) => s.role + ':' + s.status), ['head:done', 'fin_head:pending']), '開關關：試算路線只有 steps、handler（與原本相同）', qo);
}

// ===== 7. 月底彙整清單不收差旅 =====
{
  const app = mk({ monthly: '1' });
  app.now = tp('2026-12-15 10:00');
  const t1 = tsend(app, 'DZY902', 1500).data.id;                        // 店長：差旅＋個人代墊
  const a1 = send(app, 'DZY902', 1200).data.id;
  const t2 = tsend(app, 'DZY916', 953).data.id;                         // 區督導：只有差旅
  decide(app, 'DZY916', t1, 'approve');
  app.now = tp('2026-12-31 23:30');
  const r = app.sb.apvAdvMonthlyRun_();
  ok(r.ok && eq(r.created, ['ADM-202612-DZY902']), '月底：只有送過個人代墊的人有清單；只送差旅的區督導沒有', r);
  const items = rowsOf(app, 'apv_adv_monthly_items');
  ok(items.length === 1 && items[0].form_id === a1 && !items.some((i) => i.form_id === t1 || i.form_id === t2), '　清單明細只有個人代墊那一筆，差旅不收（即使差旅也走核決表）', items.map((i) => i.form_id));
  app.now = tp('2027-01-01 00:20');
  const r2 = app.sb.apvAdvMonthlyRun_('2026-12-31');
  ok(r2.ok && r2.created.length === 0 && rowsOf(app, 'apv_adv_monthly_items').length === 1, '　隔天補產也不會補進差旅');
}

// ===== 7b. 前端：差旅單帶 matrix 時，送出確認框與路線卡照常畫（真的後端回應餵進去） =====
{
  const { routeHtml } = await import('../modules/approvals/route-text.js');
  const { routeBodyHtml } = await import('../modules/approvals/route-card.js');
  const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const app = mk();
  const r = post(app, 'DZY916', 'apvTravelQuote', { body: tbody(app, 'DZY916', 3001) }).data.route;
  const box = routeHtml(r, 'travel', esc);
  ok(box.includes('依「區經理、督導」的核決表（與個人代墊同一張）') && !box.includes('個人代墊核決表') && box.includes('第 1 關：營運總監') && box.includes('第 2 關：執行長') && box.includes('匯款清單') && !box.includes('財務部主管'),
    '送出確認框：差旅不寫成「個人代墊核決表」、逐關列出、沒有財務部主管', box);
  const adv = routeHtml(post(app, 'DZY916', 'apvRoutePreview', { type: 'advance', amount: 3001 }).data, 'advance', esc);
  ok(adv.includes('依「區經理、督導」的個人代墊核決表'), '　個人代墊的文字不變');
  const card = routeBodyHtml('travel', { kind: 'ok', route: r }, esc);
  ok(card.includes('data-role="route-ladder"') && card.includes('營運總監') && card.includes('匯到你本人的帳戶') && !card.includes('undefined'), '路線卡：差旅也畫得出階梯與逐關（不會壞）', card);
  const off = mk({ tm: '0' });
  const ro = post(off, 'DZY916', 'apvTravelQuote', { body: tbody(off, 'DZY916', 3001) }).data.route;
  ok(!routeBodyHtml('travel', { kind: 'ok', route: ro }, esc).includes('route-ladder') && !routeHtml(ro, 'travel', esc).includes('核決表'), '　開關關：沒有階梯、確認框照舊');
}

// ===== 8. 核決權限頁、單位請款不受影響 =====
{
  const app = mk();
  ok(post(app, 'admin', 'apvThresholdGet').data.adv.travel_on === true && mk({ on: '0' }) && post(mk({ on: '0' }), 'admin', 'apvThresholdGet').data.adv.travel_on === false, '核決權限頁：差旅開關狀態（個人代墊開關關＝差旅也算沒開）');
  const u = send(app, 'DZY916', 953, { type: 'unitpay', body: { pay_date: '2026-12-25', category: 'repair', amount: 953, desc: 'x', vendor_name: '範例行' } });
  ok(u.ok && eq(u.data.route.steps.map((s) => s.role), ['head', 'fin_head']) && !u.data.route.matrix, '單位請款照舊：核決權限一關＋財務部主管', u.data && u.data.route);
}
done();
