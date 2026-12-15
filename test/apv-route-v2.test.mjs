// node test/apv-route-v2.test.mjs —— 個人代墊＋差旅餐費簽核路線第二版（2026-12-15 主管看圖確認；開關 APV_ROUTE_V2_ON 恰好 '1'）。
// 契約：docs/approvals/adv-matrix.md 第 10 節。期望值照主管規則逐格手寫（不是從程式常數推出來的）。
// 加 --table 只印「路線表每一格的實際計算結果」（只有職位，不印姓名）。
// 舊快照對照檔 test/fixtures/apv-adv-legacy-routes.json：commit 391bab6 用改版前（origin/main 7092103）的 .gs 送單、逐關簽出來的第一版路線（標籤是當時的舊名）。
// ⚠ 姓名、編號全是假資料；dzy 是 public repo。
'use strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freshApp, peopleWith, J, eq, counter, post, send, resubmit, decide, formRow, eventsOf, rowsOf, tp, travelSend, travelBody } from './fixtures/apv-adv-harness.mjs';

const LEGACY = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'apv-adv-legacy-routes.json');
const { ok, done } = counter();
// 假名冊的身分（fixtures/apv-adv-harness.mjs PEOPLE）：
//   小辛辣光復店：DZY922 計時、DZY901 正職、DZY902 店長；光復所屬區域負責人＝DZY916（小辛辣品牌辦公室區督導）；小辛辣營運總監 DZY903
//   墨竹亭光復店：DZY925 區經理（沒劃區）；墨竹亭營運總監 DZY924。品牌辦公室同仁 DZY923（小辛辣）
//   總部：DZY907 採購部同仁／DZY908 採購部總監；DZY914 訓練部同仁／DZY915 訓練部總監；DZY917 工程部同仁／DZY921 工程部總監；
//         DZY909 財務部同仁／DZY912 財務部總監；DZY911 人資部同仁（人資部沒有總監）
//   央廚：DZY918 正職、DZY919 廠長、DZY920 廚藝總監。高層：DZY905 執行長、DZY904 總經理（兼任財務部總監，兼任不算）、DZY906 董事長
const POS = {
  DZY922: '門市計時', DZY901: '門市正職', DZY902: '店長', DZY925: '區經理', DZY916: '督導（區督導）', DZY923: '品牌辦公室同仁',
  DZY907: '採購部同仁', DZY914: '訓練部同仁', DZY917: '工程部同仁', DZY909: '財務部同仁', DZY918: '央廚正職', DZY919: '央廚廠長',
  DZY908: '採購部總監', DZY903: '營運總監（小辛辣）', DZY924: '營運總監（墨竹亭）', DZY920: '廚藝總監', DZY912: '財務部總監', DZY915: '訓練部總監', DZY921: '工程部總監',
  DZY905: '執行長', DZY904: '總經理', DZY906: '董事長', DZY913: '店長（店沒劃區）', DZY926: '店長（沒劃區、品牌沒有營運總監）', DZY911: '人資部同仁（部門沒有總監）'
};
const A = '區經理', O = '營運總監', C = '執行長', G = '總經理', H = '董事長', K = '廚藝總監';
const AMTS = [1, 2000, 2001, 5000, 5001, 10000, 10001, 30001];
const band = (a) => (a <= 2000 ? 0 : a <= 5000 ? 1 : a <= 10000 ? 2 : 3);
// 主管的路線表（每一列＝一種送件人；四格＝2,000 以內｜2,001–5,000｜5,001–10,000｜超過 10,000），[關卡名, 由誰簽]
const SH = { [A]: 'DZY916', [O]: 'DZY903', [C]: 'DZY905', [G]: 'DZY904', [H]: 'DZY906', [K]: 'DZY920' };
const storeRow = [[A], [A, O], [A, O, C], [A, O, C, G]];
const CHART = [
  ['DZY922', storeRow, SH], ['DZY901', storeRow, SH], ['DZY902', storeRow, SH],
  ['DZY925', [[O], [O], [O, C], [O, C, G]], Object.assign({}, SH, { [O]: 'DZY924' })],
  ['DZY916', [[O], [O], [O, C], [O, C, G]], SH],
  ['DZY923', [[O], [O], [O, C], [O, C, G]], SH],
  ['DZY907', [['採購部總監'], ['採購部總監'], ['採購部總監', C], ['採購部總監', C, G]], Object.assign({ 採購部總監: 'DZY908' }, SH)],
  ['DZY914', [['訓練部總監'], ['訓練部總監'], ['訓練部總監', C], ['訓練部總監', C, G]], Object.assign({ 訓練部總監: 'DZY915' }, SH)],
  ['DZY917', [['工程部總監'], ['工程部總監'], ['工程部總監', C], ['工程部總監', C, G]], Object.assign({ 工程部總監: 'DZY921' }, SH)],
  ['DZY909', [['財務部總監'], ['財務部總監'], ['財務部總監', C], ['財務部總監', C, G]], Object.assign({ 財務部總監: 'DZY912' }, SH)],
  ['DZY918', [[K], [K], [K, C], [K, C, G]], SH], ['DZY919', [[K], [K], [K, C], [K, C, G]], SH],
  ['DZY908', [[C], [C], [C], [C, G]], SH], ['DZY903', [[C], [C], [C], [C, G]], SH], ['DZY924', [[C], [C], [C], [C, G]], SH],
  ['DZY920', [[C], [C], [C], [C, G]], SH], ['DZY912', [[C], [C], [C], [C, G]], SH],
  ['DZY905', [[G], [G], [G], [G]], SH],
  ['DZY904', [[H], [H], [H], [H]], SH],
  ['DZY906', [[G], [G], [G], [G]], SH]
];

const mk = (o) => freshApp(Object.assign({ on: '1', v2: '1', travel: '1' }, o || {}));
/** 送一張（type＝advance／travel），每關由第一位候選人簽到底。回 {t：關卡:誰 > …, labels, who, status, route, id, s} */
function run(app, emp, amount, type) {
  const s = type === 'travel' ? travelSend(app, emp, amount) : send(app, emp, amount);
  if (!s.ok) return { error: s.error, t: 'ERR ' + J(s) };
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
  return { t, labels: s.data.route.steps.map((x) => x.label), who, status: f.status, route: f.route, id: s.data.id, s };
}

// ===== --table：只印路線表（職位） =====
if (process.argv.includes('--table')) {
  const app = mk();
  const head = ['送件人', '2,000 以內', '2,001–5,000', '5,001–10,000', '超過 10,000'];
  console.log('| ' + head.join(' | ') + ' |\n|' + head.map(() => '---').join('|') + '|');
  const pos = (e) => (POS[e] || e).replace(/（.*）/, '');
  [...CHART.map((c) => c[0]), 'DZY913', 'DZY926', 'DZY911'].forEach((emp) => {
    const cells = [2000, 5000, 10000, 10001].map((a) => {
      const r = run(app, emp, a, 'advance'), q = run(app, emp, a, 'travel');
      const show = (x) => x.route.steps.map((st) => (st.label || st.role) + (st.status === 'skipped' ? '(略過)' : '') + (st.status === 'done' ? '=' + pos(st.by) : '')).join('→') + (x.status === 'handling' ? '' : '［' + x.status + '］');
      const a1 = show(r), t1 = show(q);
      return a1 === t1 ? a1 : `代墊 ${a1}／差旅 ${t1}`;
    });
    console.log('| ' + POS[emp] + ' | ' + cells.join(' | ') + ' |');
  });
  process.exit(0);
}

// ===== 1. 路線表每一格（個人代墊與差旅各一遍）× 邊界 2,000／2,001／5,000／5,001／10,000／10,001 =====
['advance', 'travel'].forEach((type) => {
  const app = mk();
  CHART.forEach(([emp, rows, who]) => AMTS.forEach((amt) => {
    const want = rows[band(amt)];
    const r = run(app, emp, amt, type);
    const ws = want.map((l) => who[l]);
    ok(!r.error && eq(r.labels, want) && eq(r.who, ws) && r.status === 'handling' && !r.route.steps.some((s) => s.role === 'fin_head' || s.self) && r.route.matrix.v === 2 && r.route.handler === 'fin',
      `${type === 'travel' ? '差旅' : '代墊'} ${POS[emp]} ${amt} → ${want.join('→')}（${ws.join('→')}）→ 待出帳，沒有財務部主管`, r.error || [r.labels, r.who, r.status]);
  }));
});

// ===== 2. 某一關沒有人：自動略過，由再上一級簽 =====
{
  const app = mk();
  const c = [
    ['DZY913', 1500, '區經理:skipped > 營運總監:DZY924', '店沒劃區：區經理略過 → 營運總監'],
    ['DZY913', 3000, '區經理:skipped > 營運總監:DZY924', '店沒劃區 3,000：區經理略過、營運總監照簽'],
    ['DZY926', 1500, '區經理:skipped > 營運總監:skipped > 執行長:DZY905', '店沒劃區、品牌沒有營運總監：兩關略過 → 執行長'],
    ['DZY911', 5000, '人資部總監:skipped > 執行長:DZY905', '部門沒有總監（總經理兼任財務、別人兼任都不算）：略過 → 執行長'],
    ['DZY911', 10001, '人資部總監:skipped > 執行長:DZY905 > 總經理:DZY904', '部門沒有總監 10,001：略過，執行長、總經理照簽']
  ];
  c.forEach(([emp, amt, want, n]) => { const r = run(app, emp, amt); ok(r.t === want && r.status === 'handling', n, r.t); });
  ok(eventsOf(app, run(app, 'DZY913', 1500).id).some((e) => e.action === 'skip' && e.note === '區經理 找不到合格的人，改找營運總監'), '略過寫進紀錄');
  const noCk = mk({ people: peopleWith({ DZY920: null }) });
  ok(run(noCk, 'DZY918', 800).t === '廚藝總監:skipped > 執行長:DZY905', '央廚沒有廚藝總監：略過 → 執行長');
  const noCeo = mk({ people: peopleWith({ DZY905: null }) });
  ok(run(noCeo, 'DZY908', 800).t === '執行長:skipped > 總經理:DZY904', '執行長空缺：總監送單 → 總經理');
  ok(run(noCeo, 'DZY902', 6000).t === '區經理:DZY916 > 營運總監:DZY903 > 執行長:skipped > 總經理:DZY904', '執行長空缺：店長 6,000 → 執行長略過、由總經理補');
  const noGm = mk({ people: peopleWith({ DZY904: null }) });
  ok(run(noGm, 'DZY905', 800).t === '總經理:skipped > 董事長:DZY906', '總經理空缺：執行長送單 → 董事長');
  ok(run(noGm, 'DZY902', 10001).t === '區經理:DZY916 > 營運總監:DZY903 > 執行長:DZY905 > 總經理:skipped > 董事長:DZY906', '總經理空缺：店長 10,001 → 由董事長補最後一關');
  // 2026-12-15 主管：總經理送單董事長空缺、董事長送單總經理空缺 → 由執行長代簽；執行長也空缺才停在例外
  const noChair = mk({ people: peopleWith({ DZY906: null }) });
  [['advance', 800], ['advance', 3000000], ['travel', 800]].forEach(([type, amt]) => {
    const gx = run(noChair, 'DZY904', amt, type);
    ok(gx.t === '董事長:skipped > 執行長:DZY905' && gx.status === 'handling', `${type === 'travel' ? '差旅' : '代墊'} ${amt}：董事長空缺、總經理送單 → 執行長代簽`, gx.t);
  });
  ok(eventsOf(noChair, run(noChair, 'DZY904', 800).id).some((e) => e.action === 'skip' && e.note === '董事長 找不到合格的人，改找執行長'), '　略過與代簽寫進紀錄');
  const noGm2 = mk({ people: peopleWith({ DZY904: null }) });
  [['advance', 800], ['advance', 3000000], ['travel', 800]].forEach(([type, amt]) => {
    const cx = run(noGm2, 'DZY906', amt, type);
    ok(cx.t === '總經理:skipped > 執行長:DZY905' && cx.status === 'handling', `${type === 'travel' ? '差旅' : '代墊'} ${amt}：總經理空缺、董事長送單 → 執行長代簽`, cx.t);
  });
  const none1 = mk({ people: peopleWith({ DZY906: null, DZY905: null }) });
  const e1 = run(none1, 'DZY904', 800);
  ok(e1.t === '董事長:skipped > 執行長:skipped' && e1.status === 'exception', '董事長、執行長都空缺：總經理送單 → 例外（不會自己簽、不會沒人簽就過）', e1.t);
  const none2 = mk({ people: peopleWith({ DZY904: null, DZY905: null }) });
  const e2 = run(none2, 'DZY906', 800, 'travel');
  ok(e2.t === '總經理:skipped > 執行長:skipped' && e2.status === 'exception', '總經理、執行長都空缺：董事長送差旅 → 例外', e2.t);
  // 不影響其他列：董事長空缺時，執行長送單照樣給總經理；總監、店長大額照常到總經理
  ok(run(noChair, 'DZY905', 800).t === '總經理:DZY904' && run(noChair, 'DZY908', 10001).t === '執行長:DZY905 > 總經理:DZY904' && run(noChair, 'DZY902', 10001).t === '區經理:DZY916 > 營運總監:DZY903 > 執行長:DZY905 > 總經理:DZY904',
    '董事長空缺不影響其他身分的路線');
  // 改派：董事長在時，總經理送的單只能改派給董事長那一關或更高（不能降給執行長）
  const full = mk();
  const gs = send(full, 'DZY904', 800);
  ok(post(full, 'DZY911', 'apvReassign', { id: gs.data.id, rev: 1, step: 0, to: 'DZY905', reason: 'x' }).ok === false, '　簽核中（董事長在）：不能改派給執行長');
}

// ===== 3. 不能自己簽自己；送件人已在那一級 → 上一級簽 =====
{
  // 區域負責人只能是品牌辦公室區督導（Regions.gs regSupervisorOk_），所以「區經理那關是本人」只會發生在督導自己送單——督導套的表本來就從營運總監開始。
  const app = mk({ heads: 'fin:DZY909' });                      // 財務部同仁被指定為財務部的簽核人
  const r = run(app, 'DZY909', 1500);
  ok(r.t === '財務部總監:skipped > 執行長:DZY905' && r.route.steps[0].self_skip === true, '指定簽核人本人送單：財務部總監那關是自己 → 略過，由執行長簽', r.t);
  ok(eventsOf(app, r.id).some((e) => e.note === '財務部總監 就是送件人本人，不能簽自己的單，改找執行長'), '　紀錄寫明是本人');
  const h = mk({ heads: 'purchase:DZY907' });                  // 採購部同仁被指定為採購部的簽核人
  ok(run(h, 'DZY907', 3000).t === '採購部總監:skipped > 執行長:DZY905', '部門指定簽核人本人送單：自己那關略過 → 執行長');
  const app2 = mk();
  ['DZY902', 'DZY916', 'DZY908', 'DZY905', 'DZY904', 'DZY906'].forEach((emp) => {
    const s = send(app2, emp, 800);
    ok(decide(app2, emp, s.data.id, 'approve').ok === false, `${POS[emp]}不能簽自己的單`);
  });
  // 總監、執行長、總經理、董事長不會被「本人核准」：舊規則（第一版）只剩本人核准的情形在第二版都改成上一級簽
  ['DZY908', 'DZY905', 'DZY904', 'DZY906', 'DZY919'].forEach((emp) => {
    const s = send(app2, emp, 800);
    ok(s.data.route.steps.every((x) => !x.self) && s.data.status === 'signing' && !eventsOf(app2, s.data.id).some((e) => /本人核准/.test(e.note)), `${POS[emp]}送單：沒有本人核准，一定有別人簽`);
  });
}

// ===== 4. 總經理↔董事長互簽（代墊、差旅都適用，不分金額） =====
{
  const app = mk();
  [['advance', 1], ['advance', 3000000], ['travel', 1], ['travel', 42000]].forEach(([type, amt]) => {
    const g = run(app, 'DZY904', amt, type), c = run(app, 'DZY906', amt, type);
    ok(g.t === '董事長:DZY906' && c.t === '總經理:DZY904' && g.status === 'handling' && c.status === 'handling', `${type === 'travel' ? '差旅' : '代墊'} ${amt}：總經理→董事長簽、董事長→總經理簽`, [g.t, c.t]);
  });
}

// ===== 5. 差旅：總經理送單不再無人簽（現行的洞），簽完進匯款清單、沒有財務部主管 =====
{
  const old = mk({ v2: '0' });
  const o = run(old, 'DZY904', 800, 'travel');
  ok(o.t === 'head:DZY904(本人) > fin_head:DZY904(本人)' && o.status === 'handling' && o.who.length === 0, '對照（開關關＝現行）：總經理送差旅＝本人核准＋本人是財務部主管 → 送出就待出帳、沒有任何人簽', o.t);
  const app = mk();
  const s = travelSend(app, 'DZY904', 800);
  ok(s.data.status === 'signing' && s.data.route.steps.length === 1 && s.data.route.steps[0].role === 'chair', '開關開：總經理送差旅 → 停在董事長，要董事長簽');
  ok(post(app, 'DZY909', 'apvRemitList', {}).data.rows.every((x) => x.id !== s.data.id), '　董事長還沒簽：匯款清單看不到');
  ok(decide(app, 'DZY904', s.data.id, 'approve').ok === false && decide(app, 'DZY912', s.data.id, 'approve').ok === false, '　總經理本人、財務部總監都不能簽');
  ok(decide(app, 'DZY906', s.data.id, 'approve').data.status === 'handling', '　董事長簽完 → 待出帳');
  const l = post(app, 'DZY909', 'apvRemitList', {}).data.rows.find((x) => x.id === s.data.id);
  ok(!!l && l.state === 'pending' && l.amount === 800, '　直接進財務部匯款清單（不經財務部主管）', l);
  ok(post(app, 'DZY909', 'apvRemitMark', { id: s.data.id, rev: 1, paid_date: '2026-12-15' }).data.status === 'done', '　會計標記已匯款 → 結案');
  const a = run(app, 'DZY916', 953, 'travel');
  ok(a.t === '營運總監:DZY903' && !eventsOf(app, a.id).some((e) => /本人核准|財務部主管/.test(e.note)), '區督導送 953 差旅：營運總監簽，沒有本人核准、沒有財務部主管', a.t);
}

// ===== 6. 單位請款路線不變（開關開） =====
{
  const app = mk();
  const u = send(app, 'DZY901', 800, { type: 'unitpay', body: { pay_date: '2026-12-25', category: 'repair', amount: 800, desc: 'x', vendor_name: '範例行' } });
  ok(u.data.route.steps.map((s) => s.role).join() === 'head,fin_head' && !u.data.route.matrix, '單位請款照舊：單位主管 → 財務部主管、沒有 matrix');
  const g = send(app, 'DZY904', 8600, { type: 'unitpay', body: { pay_date: '2026-12-25', category: 'repair', amount: 8600, desc: 'x', vendor_name: '範例行' } });
  ok(g.data.route.steps.map((s) => s.role + (s.self ? '(本人)' : '')).join() === 'head(本人),fin_head(本人)', '單位請款：總經理送仍照現行（本人核准＋財務部主管），不受第二版影響', g.data.route.steps);
}

// ===== 7. 舊單相容：開關打開前送出的單照原路線快照走完；開關關掉後第二版的單也照快照走完 =====
{
  const gold = JSON.parse(fs.readFileSync(LEGACY, 'utf8'));
  const put = (app, id, rj) => {
    const d = app.sheets.apv_forms._data, rc = d[0].indexOf('route_json'); d.find((r) => r[0] === id)[rc] = rj;
    const rv = app.sheets.apv_revisions._data, rh = rv[0]; rv.find((r) => r[rh.indexOf('form_id')] === id)[rh.indexOf('route_json')] = rj;
  };
  const walkIt = (app, id) => { const cands = [], who = [];
    for (let n = 0; n < 8; n++) { const g = post(app, 'admin', 'apvGet', { id }).data.form; if (g.status !== 'signing') break;
      const cs = g.route.steps[g.step].candidates.map((c) => c.emp); cands.push(cs); who.push(cs[0]); decide(app, cs[0], id, 'approve'); }
    return { cands, who, status: post(app, 'admin', 'apvGet', { id }).data.form.status }; };
  const CASES = [['L1 訓練專員 3,000', 'DZY914', 3000, ''], ['L2 工程主任 8,001', 'DZY917', 8001, ''], ['L3 採購部同仁（舊：專案經理表→財務主管）3,000', 'DZY907', 3000, ''],
    ['L4 財務部同仁 8,001、財務指定總經理', 'DZY909', 8001, 'fin:DZY904'], ['L5 人資部同仁 3,000、三關都指定', 'DZY911', 3000, 'training:DZY915,eng:DZY905,fin:DZY904'], ['L6 採購部同仁 5,000', 'DZY907', 5000, '']];
  CASES.forEach(([k, emp, amt, heads]) => {
    const app = mk({ heads: heads || undefined });
    const s = send(app, emp, amt);
    put(app, s.data.id, gold[k].route_json);
    const w = walkIt(app, s.data.id);
    ok(eq(w.cands, gold[k].cands) && eq(w.who, gold[k].who) && w.status === 'handling', `舊快照（第一版）${k}：開關開後照原路線逐關找到同樣的人（${gold[k].who.join('→')}）`, w);
  });
  // 開關關時送出的差旅（單位主管→財務部主管），開關打開後照舊路線走完
  const a = mk({ v2: '0' });
  const t = travelSend(a, 'DZY901', 800);
  a.props.APV_ROUTE_V2_ON = '1';
  const wt = walkIt(a, t.data.id);
  ok(eq(wt.who, ['DZY902', 'DZY904']) && wt.status === 'handling', '開關關時送出的差旅（正職 800）：開關打開後仍是 店長 → 財務部主管', wt);
  const b = mk({ v2: '0' });
  const v = send(b, 'DZY902', 3000);
  b.props.APV_ROUTE_V2_ON = '1';
  ok(eq(walkIt(b, v.data.id).who, ['DZY916', 'DZY903']) && JSON.parse(formRow(b, v.data.id).route_json).matrix.v === 1, '開關關時送出的代墊（第一版店長表 3,000）：開關打開後仍照第一版');
  // 第二版送出的單，開關關掉（退回上一版設定）後照第二版快照走完
  const c = mk();
  const g = travelSend(c, 'DZY904', 800), d = send(c, 'DZY916', 6000);
  c.props.APV_ROUTE_V2_ON = '0';
  ok(eq(walkIt(c, g.data.id).who, ['DZY906']), '第二版送出的總經理差旅：開關關掉後仍要董事長簽（不會掉回無人簽）');
  ok(eq(walkIt(c, d.data.id).who, ['DZY903', 'DZY905']), '第二版送出的督導代墊 6,000：開關關掉後仍照第二版（營運總監→執行長）');
  // 退回再送：照再送當下的開關與規則重算
  const e = mk({ v2: '0' });
  const x = send(e, 'DZY916', 4000);
  e.props.APV_ROUTE_V2_ON = '1';
  decide(e, 'DZY903', x.data.id, 'reject', '補說明');
  const rs = resubmit(e, 'DZY916', x.data.id, 4000);
  ok(rs.ok && rs.data.route.matrix.v === 2 && eq(rs.data.route.steps.map((s) => s.label), ['營運總監']), '退回再送時開關已開：新的一版照第二版（督導 4,000 → 營運總監一關）', rs.data && rs.data.route);
}

// ===== 8. 預覽、試算、核決權限頁 =====
{
  const app = mk();
  const pv = post(app, 'DZY907', 'apvRoutePreview', { type: 'advance', amount: 6000 }).data;
  ok(pv.matrix.table === 'dept' && pv.matrix.name === '總部部門同仁' && pv.matrix.at === 1 && eq(pv.matrix.ladder.map((x) => [x.max, x.label]), [[5000, '採購部總監'], [10000, '執行長'], [null, '總經理']]),
    '送單預覽：部門同仁的階梯寫自己部門的總監、6,000 落在第 2 級', pv.matrix);
  const sp = post(app, 'DZY902', 'apvRoutePreview', { type: 'advance', amount: 2001 }).data;
  ok(eq(sp.steps.map((s) => s.candidates.map((p) => p.emp)), [['DZY916'], ['DZY903']]) && sp.matrix.table === 'store' && sp.matrix.ladder.length === 4, '送單預覽：店長 2,001 看得到兩關與人選');
  const a = post(app, 'admin', 'apvThresholdGet').data.adv;
  ok(a.v2_on === true && eq(a.tables.map((t) => t.key), ['store', 'area', 'dept', 'ck', 'director', 'ceo', 'gm', 'chair']) && a.heads.every((h) => h.role === 'adv_dept'), '核決權限頁（管理者）：開關開時給第二版的八張表與各部門總監', a.tables.map((t) => t.key));
  ok(a.warnings.some((w) => w.code === 'vacant' && w.label === '人資部總監') && !a.warnings.some((w) => w.label === '廚藝總監'), '　警示：人資部有同仁但沒有總監；廚藝總監只有一位不提醒', a.warnings);
  ok(post(app, 'DZY901', 'apvThresholdGet').data.adv === undefined, '　一般同仁的回應不含 adv');
  const { advSectionHtml, advIntroText } = await import('../modules/approvals/thr-adv.js');
  const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const html = advSectionHtml(a, esc);
  ok(html.includes('12/15 新版') && html.includes('總部部門同仁送出的個人代墊、差旅餐費') && html.includes('董事長') && html.includes('不經財務部主管') && advIntroText(a).includes('差旅餐費'), '　核決權限頁畫面：第二版的標題、八張表（含差旅）、不經財務部主管');
  const offAdv = post(mk({ v2: '0' }), 'admin', 'apvThresholdGet').data.adv;
  ok(offAdv.v2_on === undefined && !advSectionHtml(offAdv, esc).includes('12/15 新版') && advSectionHtml(offAdv, esc).includes('指定簽核人（訓練部總監、工程部總監、財務部總監）'), '　開關關：畫面照舊（沒有 v2_on 欄位）');
}

// ===== 9. 月底彙整清單：第二版的代墊照常彙整（各單所需角色的聯集） =====
{
  const app = mk({ monthly: '1' });
  app.now = tp('2026-12-15 10:00');
  send(app, 'DZY902', 1500); send(app, 'DZY902', 6000); send(app, 'DZY904', 500);
  app.now = tp('2026-12-31 23:30');
  const r = app.sb.apvAdvMonthlyRun_();
  const L = (emp) => post(app, 'admin', 'apvAdvMonthlyGet', { id: 'ADM-202612-' + emp }).data.list;
  ok(r.ok && eq(L('DZY902').steps.map((s) => s.label), [A, O, C]), '店長兩張（1,500、6,000）→ 清單：區經理、營運總監、執行長', L('DZY902').steps.map((s) => s.label));
  ok(eq(L('DZY904').steps.map((s) => [s.label, s.candidates.map((c) => c.emp)]), [[H, ['DZY906']]]), '總經理的清單 → 董事長');
}

// ===== 10. 開關只認恰好 '1' =====
{
  [['沒設', undefined], ['0', '0'], ['true', 'true'], ['「 1」', ' 1']].forEach(([n, v]) => {
    const app = mk({ v2: v });
    if (v === undefined) delete app.props.APV_ROUTE_V2_ON;
    const r = run(app, 'DZY916', 4000), t = run(app, 'DZY904', 800, 'travel');
    ok(r.route.matrix.v === 1 && r.route.matrix.table === 'area' && t.t === 'head:DZY904(本人) > fin_head:DZY904(本人)', `開關＝${n}：照現行（代墊第一版、差旅單位主管＋財務部主管）`, [r.route.matrix, t.t]);
  });
}
// ===== 11. 差旅試算與前端：送出確認框、路線卡（真的後端回應餵進去）；月底清單不收差旅 =====
{
  const { routeHtml } = await import('../modules/approvals/route-text.js');
  const { routeBodyHtml } = await import('../modules/approvals/route-card.js');
  const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const app = mk({ monthly: '1' });
  const q = post(app, 'DZY902', 'apvTravelQuote', { body: travelBody(app, 'DZY902', 2500) }).data;
  ok(q.amount === 2500 && eq(q.route.steps.map((s) => s.label), [A, O]) && q.route.matrix.table === 'store' && q.route.matrix.at === 1 && !/DZY\d|測試/.test(J(q.route.matrix)), '差旅試算：店長 2,500 → 區經理、營運總監；階梯不含人名', q.route);
  const r = post(app, 'DZY916', 'apvTravelQuote', { body: travelBody(app, 'DZY916', 6000) }).data.route;
  const box = routeHtml(r, 'travel', esc);
  ok(box.includes('（與個人代墊同一張）') && box.includes('營運總監') && box.includes('執行長') && !box.includes('財務部主管'), '送出確認框：差旅逐關列出、沒有財務部主管', box);
  const card = routeBodyHtml('travel', { kind: 'ok', route: r }, esc);
  ok(card.includes('data-role="route-ladder"') && card.includes('營運總監') && !card.includes('undefined'), '路線卡：差旅也畫得出階梯與逐關', card);
  const g = post(app, 'DZY904', 'apvTravelQuote', { body: travelBody(app, 'DZY904', 800) }).data.route;
  ok(eq(g.steps.map((s) => s.label), [H]) && routeHtml(g, 'travel', esc).includes('董事長'), '差旅試算：總經理 → 董事長');
  const off = mk({ v2: '0' });
  const ro = post(off, 'DZY916', 'apvTravelQuote', { body: travelBody(off, 'DZY916', 6000) }).data.route;
  ok(ro.matrix === undefined && eq(Object.keys(ro), ['steps', 'handler']) && !routeBodyHtml('travel', { kind: 'ok', route: ro }, esc).includes('route-ladder'), '開關關：試算路線只有 steps、handler，沒有階梯（與原本相同）', ro);
  app.now = tp('2026-12-15 10:00');
  const t1 = travelSend(app, 'DZY902', 1500).data.id, a1 = send(app, 'DZY902', 1200).data.id;
  travelSend(app, 'DZY916', 953);
  app.now = tp('2026-12-31 23:30');
  const mr = app.sb.apvAdvMonthlyRun_();
  const items = rowsOf(app, 'apv_adv_monthly_items');
  ok(mr.ok && mr.created.includes('ADM-202612-DZY902') && !mr.created.includes('ADM-202612-DZY916') && items.some((i) => i.form_id === a1) && !items.some((i) => i.form_id === t1), '月底彙整清單只收個人代墊、不收差旅', [mr, items.map((i) => i.form_id)]);
}
// ===== 12. 同一位簽核人出現在兩關以上：只簽一次，保留較高的那一關（2026-12-15 主管） =====
{
  const app = mk({ heads: 'fin:DZY904' });                     // 財務部總監指定為總經理
  [['advance', 10001], ['advance', 3000000], ['travel', 10001], ['travel', 30001]].forEach(([type, amt]) => {
    const r = run(app, 'DZY909', amt, type);
    ok(r.t === '財務部總監:skipped > 執行長:DZY905 > 總經理:DZY904' && eq(r.who, ['DZY905', 'DZY904']) && r.route.steps[0].merged === 'gm' && r.status === 'handling',
      `${type === 'travel' ? '差旅' : '代墊'} 財務部同仁 ${amt}、財務部總監＝總經理：合併成 執行長→總經理，總經理只簽一次、在最後`, r.t);
  });
  const m = run(app, 'DZY909', 10001);
  ok(eventsOf(app, m.id).some((e) => e.action === 'skip' && e.note === '財務部總監 與後面的總經理是同一人，只在總經理那一關簽一次'), '　合併寫進紀錄');
  ok(!eventsOf(app, m.id).some((e) => /自動完成/.test(e.note)), '　不是「前面簽過、後面自動完成」');
  const s = send(app, 'DZY909', 10001);
  ok(s.data.route.steps[0].status === 'skipped' && decide(app, 'DZY904', s.data.id, 'approve').ok === false && decide(app, 'DZY905', s.data.id, 'approve').ok, '　送出後第一個要簽的是執行長；總經理不能先簽');
  const pv = post(app, 'DZY909', 'apvRoutePreview', { type: 'advance', amount: 10001 }).data;
  ok(pv.steps[0].merged === 'gm' && pv.steps[0].status === 'skipped' && eq(pv.steps.slice(1).map((x) => x.candidates.map((c) => c.emp)), [['DZY905'], ['DZY904']]), '　送單預覽就看得到合併', pv.steps);
  const { advStepLine } = await import('../modules/approvals/lib.js');
  const { stepView } = await import('../modules/approvals/route-card.js');
  ok(advStepLine(pv.steps[0]).text === '財務部總監：與後面的總經理同一人，合併到那一關簽' && stepView(pv.steps[0]).note === '同一人，合併到後面那一關簽', '　畫面文字寫明合併', [advStepLine(pv.steps[0]), stepView(pv.steps[0])]);
  // 不同人就不合併
  ok(run(app, 'DZY909', 3000).t === '財務部總監:DZY904', '3,000：只有一關，總經理以財務部總監身分簽');
  ok(run(app, 'DZY909', 5001).t === '財務部總監:DZY904 > 執行長:DZY905', '5,001：財務部總監（總經理）→ 執行長，兩關不同人照簽');
  // 工程部總監由董事長擔任（現行設定照舊）：三關三個不同人，不合併
  const eng = mk({ heads: 'eng:DZY906' });
  ok(run(eng, 'DZY917', 10001).t === '工程部總監:DZY906 > 執行長:DZY905 > 總經理:DZY904', '工程部總監＝董事長、10,001：董事長→執行長→總經理，不合併');
  // 開關關：第一版照舊（總經理先簽財務部總監關，總經理關自動完成）
  const off = mk({ v2: '0', heads: 'fin:DZY904' });
  ok(run(off, 'DZY909', 8001).t === '財務部總監:DZY904 > 執行長:DZY905 > 總經理:DZY904*', '開關關：第一版行為不變（前面簽過、後面自動完成）');
  // 月底清單：合併的那一關不算進需要的人
  const mo = mk({ heads: 'fin:DZY904', monthly: '1' });
  mo.now = tp('2026-12-15 10:00');
  send(mo, 'DZY909', 10001);
  mo.now = tp('2026-12-31 23:30');
  mo.sb.apvAdvMonthlyRun_();
  ok(eq(post(mo, 'admin', 'apvAdvMonthlyGet', { id: 'ADM-202612-DZY909' }).data.list.steps.map((x) => x.label), [C, G]), '　月底清單：執行長、總經理（沒有合併掉的財務部總監）');
}
done();
