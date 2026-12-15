// node test/apv-adv-r3.mock.test.mjs —— 個人代墊新簽核外部審查第三輪的重現測試（docs/approvals/adv-matrix.md 1.3-4、3、最後一節）
//   1. 月底清單的候補要對同一張的每一筆都有資格  2. 送出後才到任的同職稱高層能接手（含已經在 exception 的舊單）
// 對改版前的程式跑（應該要紅）：APV_GS_DIR=<舊的 apps-script/platform> node test/apv-adv-r3.mock.test.mjs
// ⚠ 姓名、編號全是假資料；dzy 是 public repo。
'use strict';
import { freshApp, eq, counter, post, send, decide, rowsOf, formRow, peopleWith, tp, PEOPLE } from './fixtures/apv-adv-harness.mjs';

const { ok, done } = counter();
const make = (o) => freshApp(Object.assign({ on: '1', monthly: '1', dir: process.env.APV_GS_DIR }, o));
const at = (app, s) => { app.now = tp(s); };
const get = (app, who, id) => post(app, who, 'apvAdvMonthlyGet', { id });
const L = (app, id) => get(app, 'admin', id).data.list;
const act = (app, who, id, decision) => { const l = L(app, id); return post(app, who, 'apvAdvMonthlyDecide', { id, rev: l.rev, step: l.step === null ? l.steps.length - 1 : l.step, decision, note: '看過' }); };
const setStaff = (app, emp, o) => { const C = app.sb.STF_COL, r = app.sheets.staff._data.find((x) => x[C.emp_no] === emp); Object.keys(o).forEach((k) => { r[C[k]] = o[k]; }); };
const off = (app, ...e) => e.forEach((x) => setStaff(app, x, { status: 'left' }));
const join = (app, ...e) => e.forEach((x) => setStaff(app, x, { status: 'active' }));
const form = (app, id) => post(app, 'admin', 'apvGet', { id }).data.form;
const sees = (app, who, id) => [get(app, who, id).ok, post(app, who, 'apvAdvMonthlyList', {}).data.lists.some((l) => l.id === id), (post(app, who, 'apvTodo').data.monthly || []).some((l) => l.id === id)];
const trail = (l) => l.steps.map((s) => s.label + ':' + (s.status === 'skipped' ? '沒人' : s.by || (s.candidates || []).map((p) => p.emp).join('|'))).join(' > ');
/** emp 在 12 月送出 amounts、月底產生清單 */
const monthEnd = (app, emp, amounts) => { at(app, '2026-12-05 10:00'); const ids = amounts.map((n) => send(app, emp, n).data.id); at(app, '2026-12-31 23:30'); app.sb.apvAdvMonthlyRun_(); at(app, '2027-01-02 10:00'); return { id: 'ADM-202612-' + emp, ids }; };
// DZY904 總經理、DZY905 執行長、DZY906 董事長；另備同職稱的第二位（平時不在職）
const PEER = { gm: 'DZY931', ceo: 'DZY932', chair: 'DZY933' };
const withPeers = PEOPLE.concat(Object.keys(PEER).map((t, i) => [PEER[t], '測試備' + i, 'staff', 'dzy-hq', 'mgmt', t, { status: 'left' }]));

// ===== 1. 清單的候補 =====
{
  for (const amounts of [[800, 40000], [40000, 800]]) {
    const n = amounts.join('＋'), app = make(), { id, ids } = monthEnd(app, 'DZY904', amounts);
    ok(trail(L(app, id)) === '董事長:DZY906' && L(app, id).total === 40800, `${n}：董事長在職時由他簽`, trail(L(app, id)));
    off(app, 'DZY906');
    ok(L(app, id).status === 'exception', `★${n}：董事長離職 → 沒有人對每一筆都有資格，清單是 exception`, trail(L(app, id)));
    ok(eq(sees(app, 'DZY905', id), [false, false, false]), `★${n}：執行長看不到（單張、列表、待辦）`, sees(app, 'DZY905', id));
    const r = ['approve', 'reject'].map((d) => act(app, 'DZY905', id, d));
    ok(r.every((x) => x.error === 'not_found') && rowsOf(app, 'apv_adv_monthly')[0].status === 'signing', `★${n}：執行長核准、退回都不行，清單沒被動到`, r);
    ok(post(app, 'admin', 'apvTodo').data.monthly.some((l) => l.act === 'exception'), `${n}：管理者待辦看得到卡住的清單`);
    ok(form(app, ids[amounts.indexOf(40000)]).status === 'exception' && form(app, ids[amounts.indexOf(800)]).route.steps.slice(-1)[0].role === 'ceo', `${n}：原單各照自己的規則（大額 exception、小額改由執行長簽）`);
    join(app, 'DZY906');
    ok((act(app, 'DZY906', id, 'approve').data || {}).status === 'done', `${n}：董事長補上 → 自動接得下去`);
  }
}
{
  const app = make(), { id } = monthEnd(app, 'DZY904', [800, 20000]);
  off(app, 'DZY906');
  ok(trail(L(app, id)) === '董事長:沒人 > 執行長:DZY905' && act(app, 'DZY905', id, 'approve').data.status === 'done', '清單只含小額：往下的候補照舊可用', trail(L(app, id)));
}
{ // 執行長送件、另有一位執行長：小額可以給同職稱的另一位，20,000（總經理級）不行
  const app = make({ people: withPeers }); join(app, PEER.ceo);
  const { id } = monthEnd(app, 'DZY905', [800, 20000]);
  ok(trail(L(app, id)) === '總經理:DZY904', '執行長 800＋20,000：總經理簽');
  off(app, 'DZY904'); ok(trail(L(app, id)) === '總經理:沒人 > 董事長:DZY906', '　總經理離職 → 往上給董事長（對兩筆都有資格）', trail(L(app, id)));
  off(app, 'DZY906'); ok(L(app, id).status === 'exception' && !get(app, PEER.ceo, id).ok, '★　董事長也離職 → exception，另一位執行長看不到', trail(L(app, id)));
}
{ // 一關簽過以後才缺人
  const app = make({ people: withPeers }); join(app, PEER.ceo);
  const { id } = monthEnd(app, 'DZY905', [800, 40000]);
  ok(trail(L(app, id)) === '總經理:DZY904 > 董事長:DZY906' && act(app, 'DZY904', id, 'approve').data.status === 'signing', '執行長 800＋40,000：總經理、董事長各一關');
  off(app, 'DZY906'); ok(L(app, id).status === 'exception' && !get(app, PEER.ceo, id).ok && get(app, 'DZY904', id).ok, '★　總經理簽完後董事長離職 → exception；簽過的總經理仍看得到', trail(L(app, id)));
}
{ // 一般的單（不是只剩本人核准）：往上補的候補不變
  const app = make(), { id } = monthEnd(app, 'DZY902', [1500]);
  app.sheets.regions._data[1][4] = ''; app.sb.regionCtxReset_();
  ok(trail(L(app, id)) === '區經理:沒人 > 營運總監:DZY903', '店長 1,500、區經理缺人 → 營運總監', trail(L(app, id)));
  off(app, 'DZY903', 'DZY905', 'DZY904');
  ok(trail(L(app, id)) === '區經理:沒人 > 營運總監:沒人 > 執行長:沒人 > 總經理:沒人 > 董事長:DZY906', '　一路補到董事長', trail(L(app, id)));
  const b = make(), x = monthEnd(b, 'DZY919', [800, 8600, 20000, 40000]);
  ok(trail(L(b, x.id)) === '營運主管（品牌總監／廚藝總監）:DZY920 > 執行長:DZY905 > 總經理:DZY904 > 董事長:DZY906', '廠長四種金額：聯集、由低到高各一關', trail(L(b, x.id)));
  off(b, 'DZY906'); ['DZY920', 'DZY905', 'DZY904'].forEach((w) => act(b, w, x.id, 'approve'));
  ok(L(b, x.id).status === 'exception', '　董事長缺人：40,000 沒有人能補 → exception，不會因為前面簽過就算完', trail(L(b, x.id)));
}

// ===== 2. 送出後才到任的同職稱高層 =====
const HIGH = { gm: 'DZY904', ceo: 'DZY905', chair: 'DZY906' };
Object.keys(HIGH).forEach((t) => {
  const me = HIGH[t], peer = PEER[t], others = Object.values(HIGH).filter((e) => e !== me);
  const app = make({ people: withPeers }); off(app, ...others);
  const id = send(app, me, 800).data.id, f0 = form(app, id);
  ok(f0.status === 'exception' && !f0.route.steps.some((s) => s.role === t && !s.self) && !JSON.parse(formRow(app, id).route_json).matrix.chain.includes(t), `${t} 自己的單、其他高層都缺：exception，凍結的路線沒有同職稱`, f0.route);
  const re = (to) => post(app, 'DZY911', 'apvReassign', { id, rev: 1, step: form(app, id).step, to, reason: '到任' });
  ok(re(peer).error === 'bad_request' && re(me).error === 'bad_request' && re('DZY912').error === 'bad_request', '　人還沒到任、本人、不是高層的人：都不能改派');
  join(app, peer);
  const r = re(peer);
  ok(r.ok && post(app, peer, 'apvTodo').data.sign.some((x) => x.id === id), `★　另一位 ${t} 到任 → 人資可以改派給他，待辦出現`, r);
  ok(decide(app, me, id, 'approve').error === 'forbidden' && (decide(app, peer, id, 'approve').data || {}).status === 'handling', `★　本人仍不能簽；他簽完 → 待出帳`);
  // 同一張單的月底清單
  at(app, '2026-12-31 23:30'); app.sb.apvAdvMonthlyRun_(); const lid = 'ADM-202612-' + me;
  ok(L(app, lid).status === 'signing' && (act(app, peer, lid, 'approve').data || {}).status === 'done', `★　月底清單也由他接手`, trail(L(app, lid)));
});
{ // 還在簽的單：後來的人缺員時自動輪到新到任的同職稱那位
  const app = make({ people: withPeers }), id = send(app, 'DZY904', 800).data.id, l = make({ people: withPeers }), m = monthEnd(l, 'DZY904', [800]);
  const steps = () => trail(form(app, id).route);
  off(app, 'DZY906'); ok(steps() === '單位主管:DZY904 > 董事長:沒人 > 執行長:DZY905', '沒有同職稱的人時，不會多出一關', steps());
  join(app, PEER.gm); ok(steps() === '單位主管:DZY904 > 董事長:沒人 > 總經理:DZY931', '★董事長離職、另有一位總經理到任 → 先給同職稱的他，再來才是執行長', steps());
  off(app, PEER.gm); app.sb.apvReconcile_(); off(app, 'DZY905'); join(app, PEER.gm);
  ok(steps() === '單位主管:DZY904 > 董事長:沒人 > 執行長:沒人 > 總經理:DZY931', '★已寫回輪到執行長、執行長又離職 → 輪到新到任的同職稱那位', steps());
  ok((decide(app, PEER.gm, id, 'approve').data || {}).status === 'handling', '　他簽完 → 待出帳');
  off(l, 'DZY906'); ok(trail(L(l, m.id)) === '董事長:沒人 > 執行長:DZY905', '清單：沒有同職稱的人時，不會多出一關', trail(L(l, m.id)));
  join(l, PEER.gm); ok(trail(L(l, m.id)) === '董事長:沒人 > 總經理:DZY931', '★清單同一套：另有一位總經理到任 → 輪到他', trail(L(l, m.id)));
}
{ // 同職稱接手不放寬大額：40,000 仍只有董事長
  const app = make({ people: withPeers }); off(app, 'DZY906', 'DZY905'); join(app, PEER.gm);
  const id = send(app, 'DZY904', 40000).data.id, step = form(app, id).step;
  ok(form(app, id).status === 'exception' && post(app, 'DZY911', 'apvReassign', { id, rev: 1, step, to: PEER.gm, reason: 'x' }).error === 'bad_request', '總經理 40,000：另一位總經理不能接，仍要董事長');
  const b = make({ people: withPeers }), m = monthEnd(b, 'DZY904', [800, 40000]); off(b, 'DZY906', 'DZY905'); join(b, PEER.gm);
  ok(L(b, m.id).status === 'exception' && !get(b, PEER.gm, m.id).ok, '清單 800＋40,000：同職稱的另一位也不能接', trail(L(b, m.id)));
}
done();
