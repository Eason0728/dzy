// node test/apv-reassign-recheck.mock.test.mjs —— 個人代墊、差旅餐費、人事異動：改派的人每次重驗資格、沒簽過的人不留看單權（2026-12-23；docs/approvals/spec.md 第 19 節）
//   A 被改派的人不再是這一關的合格人選（卸任、調走、停用）→ 改派失效，從這一關原本的規則重新找人，簽核關數跟沒改派過一樣；仍合格的改派照常有效。
//   B 曾被改派、但沒有真的簽過的人，不再看得到單與附件。
//   C 不在這次範圍的單種（請購、費用請款、開關關的單位請款）改派行為不變。
//   單位請款固定三關在 apv-unitpay-override.mock.test.mjs。
// ⚠ 姓名、編號全是假資料；dzy 是 public repo。
'use strict';
import { freshApp, peopleWith, J, eq, counter, post, send, decide, formRow, eventsOf, rowsOf, travelSend } from './fixtures/apv-adv-harness.mjs';

const T = counter();
const ok = T.ok;
const HR = 'DZY911';
const must = (r, what) => { if (!r.ok) ok(false, '準備步驟失敗：' + what, r); return r; };
const form = (app, id) => post(app, 'admin', 'apvGet', { id }).data.form;
const cands = (app, id) => { const g = form(app, id); return g.step === null || g.status !== 'signing' ? [] : g.route.steps[g.step].candidates.map((x) => x.emp).sort(); };
const reassign = (app, id, to) => { const g = form(app, id); return post(app, HR, 'apvReassign', { id, rev: g.rev, step: g.step, to, reason: '測試改派' }); };
const staffSet = (app, emp, key, val) => { const r = app.sheets.staff._data.find((x) => x[app.sb.STF_COL.emp_no] === emp); r[app.sb.STF_COL[key]] = val; };
const off = (app, emp) => staffSet(app, emp, 'status', 'disabled');
const on = (app, emp) => staffSet(app, emp, 'status', 'active');
/** 卸任：變成總部採購同仁，兼任也拿掉 */
const demote = (app, emp) => { staffSet(app, emp, 'unit', 'dzy-hq'); staffSet(app, emp, 'dept', 'purchase'); staffSet(app, emp, 'title', 'hs'); app.sheets.staff._data.find((x) => x[app.sb.STF_COL.emp_no] === emp)[26] = ''; };
const lostN = (app, id) => eventsOf(app, id).filter((e) => e.action === 'skip' && /改派的人目前不能簽/.test(e.note)).length;
const status = (app, id) => formRow(app, id).status;
const rowOf = (app, id) => { const d = app.sheets.apv_forms._data; return { row: d.find((r) => r[d[0].indexOf('id')] === id), col: d[0].indexOf('route_json') }; };
/** 明細、檔案資料、附件內容、待我辦（這張單沒有檔案時，檔案兩格照明細） */
function access(app, emp, id) {
  const see = post(app, emp, 'apvGet', { id }).ok, fs = rowsOf(app, 'apv_files').filter((x) => x.form_id === id).map((x) => x.id);
  return [see, fs.length ? fs.every((x) => post(app, emp, 'apvFileMeta', { id: x }).ok) : see, fs.length ? fs.every((x) => app.sb.apvFileCanRead_(app.tok[emp], x).ok) : see,
    post(app, emp, 'apvTodo', {}).data.sign.some((f) => f.id === id)].map((x) => (x ? 1 : 0)).join('');
}
const NONE = '0000', ALL = '1111', VIEW = '1110';
const allowed = (app, id) => { const f = app.sb.apvParseForm_(formRow(app, id)); return app.sb.apvReassignMembers_(f.route, f.step, f.status, app.sb.apvRCtx_(app.sb.apvEnter_Anon_(), f)).map((p) => p.emp); };

let cid = 0;
function signFile(app, emp) {
  const r = must(app.sb.apvFileRegister_(emp, { kind: 'sign', bytes: 1000, sha256: 'b'.repeat(64) }), '簽名檔');
  must(app.sb.apvFileCommit_(r.id), '簽名檔'); return r.id;
}
function personnel(app, sender, subject, kind) {
  const body = { kind, effective: '2026-12-31', from: { unit: 'mala-gf', title: 'ft', pay: 30000 }, to: kind === 'raise' ? { pay: 32000 } : kind === 'transfer' ? { unit: 'mala-hq', title: 'ofs' } : {}, reason: '測試原因' };
  if (kind === 'leave' && sender === subject) body.sign_file = signFile(app, sender);
  return post(app, sender, 'apvSubmit', { client_id: 'client-pn-' + (++cid), type: 'personnel', subject, body, files: [] });
}
// 每一種路線：開關、送單、停在第一個要主管簽的關之前要做的事、要改派給誰（不在後面的關、也不是原簽核人）
const KINDS = {
  '個人代墊第二版': { o: { on: '1', v2: '1' }, send: (a, n) => send(a, 'DZY901', n), to: 'DZY905' },
  '個人代墊第一版': { o: { on: '1' }, send: (a, n) => send(a, 'DZY902', n), to: 'DZY905' },
  '個人代墊舊路線': { o: {}, send: (a, n) => send(a, 'DZY901', n), to: 'DZY905' },
  '差旅第二版': { o: { v2: '1' }, send: (a, n) => travelSend(a, 'DZY901', n), to: 'DZY905' },
  '差旅舊路線': { o: {}, send: (a, n) => travelSend(a, 'DZY901', n), to: 'DZY905' },
  '離職（本人送）': { o: {}, send: (a) => personnel(a, 'DZY901', 'DZY901', 'leave'), to: 'DZY905', one: true },
  '離職（店長送，本人先簽名）': { o: {}, send: (a) => { const r = personnel(a, 'DZY902', 'DZY901', 'leave'); must(post(a, 'DZY901', 'apvSign', { id: r.data.id, rev: 1, step: 0, sign_file: signFile(a, 'DZY901') }), '簽名'); return r; }, to: 'DZY905', one: true, subject: 'DZY901' },
  '調職': { o: {}, send: (a) => personnel(a, 'DZY902', 'DZY901', 'transfer'), to: 'DZY905', one: true, subject: 'DZY901' },
  '調薪': { o: {}, send: (a) => personnel(a, 'DZY902', 'DZY901', 'raise'), to: 'DZY906', one: true, subject: 'DZY901' }
};
const mk = (K, chg) => freshApp(Object.assign({ people: peopleWith(chg || {}), travel: '1' }, K.o));

for (const [name, K] of Object.entries(KINDS)) {
  const JIA = K.to;
  const start = (chg) => { const app = mk(K, chg); return { app, id: must(K.send(app, 4000), '送單').data.id }; };
  const sender = (app, id) => formRow(app, id).sender;
  // ---- A 重現：改派給甲 → 甲卸任 ----
  {
    const { app, id } = start(), orig = cands(app, id), at = form(app, id).step;
    ok(orig.length > 0 && orig.indexOf(JIA) === -1 && access(app, JIA, id) === NONE, `${name}：改派前是原簽核人，甲看不到`, orig);
    must(reassign(app, id, JIA), '改派');
    ok(eq(cands(app, id), [JIA]) && access(app, JIA, id) === ALL && access(app, orig[0], id) === NONE, `${name}：改派後只有甲看得到、能簽`);
    demote(app, JIA);
    ok(access(app, JIA, id) === NONE && eq(cands(app, id), orig) && access(app, orig[0], id) === ALL, `${name} A 甲卸任：甲看不到單與附件，回到原簽核人`, [access(app, JIA, id), form(app, id).route.steps]);
    const g = form(app, id), d1 = post(app, JIA, 'apvDecide', { id, rev: g.rev, step: at, decision: 'approve' }), d2 = decide(app, JIA, id, 'approve'), d3 = decide(app, JIA, id, 'reject', '測試');
    ok(!d1.ok && d2.error === 'not_found' && d3.error === 'not_found' && !eventsOf(app, id).some((e) => e.actor === JIA), `${name} A 甲核准、退回都被拒，沒有留下簽核事件`, [d1, d2, d3]);
    ok(decide(app, orig[0], id, 'approve').ok && lostN(app, id) === 1 && status(app, id) === (K.one ? 'handling' : 'signing'), `${name} A 原簽核人簽得下去，失效事件只記一次`, eventsOf(app, id).map((e) => e.note));
    ok(!cands(app, id).some((e) => e === sender(app, id)), `${name} A 送件人不在簽核人裡`);
  }
  // ---- A 停用／恢復 ----
  {
    const { app, id } = start(), orig = cands(app, id);
    must(reassign(app, id, JIA), '改派'); off(app, JIA);
    ok(eq(cands(app, id), orig), `${name} A 甲停用：回到這一關原本的簽核人（不會少簽這一關）`, form(app, id).route.steps);
    on(app, JIA);
    ok(eq(cands(app, id), [JIA]) && access(app, JIA, id) === ALL && app.sb.apvReconcile_().skipped === 0, `${name} A 失效還沒寫回就恢復、仍合格：改派照舊有效`);
    off(app, JIA); app.sb.apvReconcile_(); on(app, JIA);
    ok(eq(cands(app, id), orig) && access(app, JIA, id) === NONE && lostN(app, id) === 1, `${name} A 失效已寫回才恢復：改派不會復活，甲看不到`, cands(app, id));
  }
  // ---- B 沒真的簽過 ----
  {
    const { app, id } = start(), orig = cands(app, id);
    must(reassign(app, id, JIA), '改派'); off(app, JIA);
    must(decide(app, orig[0], id, 'approve'), '接手'); on(app, JIA);
    ok(access(app, JIA, id) === NONE && access(app, orig[0], id) === VIEW, `${name} B 甲停用→別人簽完→恢復：甲看不到，真的簽的人看得到`, [access(app, JIA, id), access(app, orig[0], id)]);
    if (!K.one) { must(decide(app, cands(app, id)[0], id, 'reject', '測試退回'), '退回'); ok(access(app, JIA, id) === NONE, `${name} B 單子退回後甲仍看不到`); }
  }
  {
    const { app, id } = start();
    must(reassign(app, id, JIA), '改派');
    const g = form(app, id); must(post(app, HR, 'apvVoid', { id, rev: g.rev, step: g.step, reason: '測試作廢' }), '作廢');
    ok(access(app, JIA, id) === NONE, `${name} B 甲還沒簽就作廢：甲不再看得到`);
    const b = start(); must(reassign(b.app, b.id, JIA), '改派'); must(decide(b.app, JIA, b.id, 'approve'), '甲核准'); demote(b.app, JIA);
    const c = start(); must(reassign(c.app, c.id, JIA), '改派'); must(decide(c.app, JIA, c.id, 'reject', '測試'), '甲退回'); demote(c.app, JIA);
    ok(access(b.app, JIA, b.id) === VIEW && access(c.app, JIA, c.id) === VIEW, `${name} B 甲真的核准或退回過：卸任後仍看得到`);
  }
  // ---- 不能自簽：改派給送件人、當事人；資料被寫成那樣也不算數 ----
  {
    const { app, id } = start(), orig = cands(app, id), bad = [sender(app, id)].concat(K.subject || []);
    ok(bad.every((e) => reassign(app, id, e).error === 'bad_request'), `${name}：不能改派給送件人或當事人`);
    ok(bad.every((e) => {
      const { row, col } = rowOf(app, id), was = row[col], rt = JSON.parse(was);
      rt.steps[form(app, id).step].override = { to: e, by: HR, reason: '測試', rev: 1, at: 1 }; row[col] = J(rt);
      const good = eq(cands(app, id), orig) && !post(app, e, 'apvTodo', {}).data.sign.some((f) => f.id === id);
      row[col] = was; return good;
    }), `${name}：改派對象就是送件人或當事人時不算數`);
  }
  // ---- 掃過每一關 × 每一個合法人選：一成立不失效、簽得下去；失去資格後跟「沒改派過的同一張單」走法完全一樣 ----
  {
    let n = 0; const bad = [];
    for (const amount of K.one ? [4000] : [800, 4000, 9000, 40000]) for (let gate = 0; gate < 5; gate++) {
      const go = () => { const app = mk(K); const ids = [0, 1].map(() => must(K.send(app, amount), '送單').data.id); ids.forEach((id) => { for (let k = 0; k < gate && cands(app, id).length; k++) decide(app, cands(app, id)[0], id, 'approve'); }); return { app, id: ids[0], twin: ids[1] }; };
      const base = go();
      if (status(base.app, base.id) !== 'signing') break;
      for (const to of allowed(base.app, base.id)) for (const how of ['有效', '卸任', '停用']) {
        const { app, id, twin } = go(), step = form(app, id).step; n++;
        must(reassign(app, id, to), '改派');
        if (how === '有效') {
          const r = app.sb.apvReconcile_(), held = eq(cands(app, id), [to]) && form(app, id).step === step && r.skipped === 0 && lostN(app, id) === 0 && access(app, to, id) === ALL;
          if (!held || !decide(app, to, id, 'approve').ok || JSON.parse(formRow(app, id).route_json).steps[step].by !== to) bad.push([amount, gate, to, how]);
          continue;
        }
        (how === '停用' ? off : demote)(app, to);
        for (let k = 0; k < 8; k++) {
          const a = form(app, id), b = form(app, twin), x = cands(app, id);
          // 月底彙整清單（沒有改派功能）照這張單的路線算需要誰簽：改派失效過也要跟沒改派過的一樣
          if (/^個人代墊/.test(name) && !eq(app.sb.apvAdvmNeed_(a.route), app.sb.apvAdvmNeed_(b.route))) { bad.push([amount, gate, to, how, k, '月底清單需要的人不同']); break; }
          if (a.status !== b.status || !eq(x, cands(app, twin))) { bad.push([amount, gate, to, how, k, a.status, x, b.status, cands(app, twin)]); break; }
          if (a.status !== 'signing') break;
          app.now += 1000; [id, twin].forEach((i) => decide(app, x[0], i, 'approve'));
        }
      }
    }
    ok(n >= 6 && bad.length === 0, `${name}：每一關 × 每一位合法人選（${n} 種）——有效的簽得下去；卸任、停用後與沒改派過的單逐關相同`, bad.slice(0, 5));
  }
  // ---- exception 時改派：範圍較寬，一成立不能失效；之後不合格 → 重新找人，補得到就接、補不到回 exception ----
  {
    const TOP = ['DZY904', 'DZY905', 'DZY906'], BOSS = ['DZY902', 'DZY903', 'DZY916'].filter((e) => e !== (K.o.on && !K.o.v2 ? 'DZY902' : ''));
    const stuck = () => { const s = start(); BOSS.concat(TOP, ['DZY912', 'DZY924']).filter((e) => e !== sender(s.app, s.id)).forEach((e) => off(s.app, e)); s.app.sb.apvReconcile_(); return s; };
    const s0 = stuck(); ok(status(s0.app, s0.id) === 'exception', `${name}：整串沒人＝exception`, form(s0.app, s0.id).route.steps);
    for (const to of ['DZY904', 'DZY906']) {
      const { app, id } = stuck(); on(app, to);
      const r = reassign(app, id, to), step = form(app, id).step;
      ok(r.ok && app.sb.apvReconcile_().skipped === 0 && eq(cands(app, id), [to]) && form(app, id).step === step && decide(app, to, id, 'approve').ok, `${name}：exception 時改派給 ${to}：有效、簽得下去`, r);
      const s = stuck(); on(s.app, to); must(reassign(s.app, s.id, to), '改派'); demote(s.app, to);
      ok(form(s.app, s.id).status === 'exception' && access(s.app, to, s.id) === NONE && post(s.app, HR, 'apvTodo', {}).data.exception.some((f) => f.id === s.id), `${name}：exception 改派的 ${to} 又卸任、還是沒人 → 回到 exception，人資看得到`);
      const other = to === 'DZY904' ? 'DZY906' : 'DZY904', t = stuck(); on(t.app, to); must(reassign(t.app, t.id, to), '改派'); demote(t.app, to); on(t.app, other);
      ok(eq(cands(t.app, t.id), [other]) && decide(t.app, other, t.id, 'approve').ok, `${name}：exception 改派的 ${to} 卸任、${other} 到任 → 自動由他接，不卡住`, form(t.app, t.id).route.steps);
    }
  }
  // 往上補之後才改派、失效時原本的人已到任 → 回到原本那一級
  {
    const { app, id } = start(), orig = cands(app, id);
    orig.forEach((e) => off(app, e)); app.sb.apvReconcile_();
    const up = form(app, id), to = allowed(app, id).filter((e) => cands(app, id).indexOf(e) === -1).pop();
    if (to && K.one) { must(reassign(app, id, to), '改派'); demote(app, to); orig.forEach((e) => on(app, e)); ok(eq(cands(app, id), orig), `${name}：空缺往上→改派→失效，原簽核人已恢復：回到他`, [up.route.steps, form(app, id).route.steps]); }
  }
}

// ---- 個人代墊特有：總經理↔董事長互簽、本人核准多留一位、同一人合併 ----
{
  const V2 = { o: { on: '1', v2: '1' } }, V1 = { o: { on: '1' } };
  const PEER = (e, t) => [e, '測試牛', 'staff', 'dzy-hq', 'mgmt', t];
  const make = (o, add, chg) => freshApp(Object.assign({ people: peopleWith(chg || {}, add), travel: '1' }, o));
  for (const [ty, snd] of [['個人代墊', send], ['差旅', travelSend]]) {
    // 總經理送：董事長簽；兩位都空缺 → exception → 改派給代簽的執行長；失效後董事長到任 → 董事長
    let app = make(V2.o), id = must(snd(app, 'DZY904', 800), '送單').data.id;
    ok(eq(cands(app, id), ['DZY906']) && reassign(app, id, 'DZY905').error === 'bad_request', `互簽 ${ty}：總經理的單由董事長簽，簽核中不能改派給執行長`);
    ['DZY905', 'DZY906'].forEach((e) => off(app, e)); app.sb.apvReconcile_(); on(app, 'DZY905');
    must(reassign(app, id, 'DZY905'), '改派');
    ok(app.sb.apvReconcile_().skipped === 0 && eq(cands(app, id), ['DZY905']), `互簽 ${ty}：exception 時改派給執行長代簽：有效`);
    off(app, 'DZY905'); on(app, 'DZY906');
    ok(eq(cands(app, id), ['DZY906']) && decide(app, 'DZY906', id, 'approve').data.status === 'handling', `互簽 ${ty}：代簽的執行長停用、董事長回來 → 由董事長簽`, form(app, id).route.steps);
    // 表上的最高一級空缺往上補、改派、失效 → 從最高一級重新找
    app = make(V2.o); id = must(snd(app, 'DZY903', 800), '送單').data.id; off(app, 'DZY905'); app.sb.apvReconcile_();
    ok(eq(cands(app, id), ['DZY904']) && reassign(app, id, 'DZY906').ok, `往上補 ${ty}：執行長空缺→總經理→改派董事長`);
    demote(app, 'DZY906'); on(app, 'DZY905');
    ok(eq(cands(app, id), ['DZY905']), `往上補 ${ty}：董事長卸任、執行長回來 → 回到這筆金額所需的執行長`, form(app, id).route.steps);
  }
  // 第一版：只剩本人核准、多留一位（廠長 800：執行長→總經理→董事長）
  let app = make(V1.o), id = send(app, 'DZY919', 800).data.id;
  must(reassign(app, id, 'DZY906'), '改派'); demote(app, 'DZY906');
  ok(eq(cands(app, id), ['DZY905']) && form(app, id).route.steps.map((x) => x.role).join() === 'head,ceo,ceo', '本人核准多留一位：改派的董事長卸任 → 直接回到名單第一位執行長', form(app, id).route.steps);
  app = make(V1.o); id = send(app, 'DZY919', 800).data.id;
  ['DZY904', 'DZY905', 'DZY906'].forEach((e) => off(app, e)); app.sb.apvReconcile_(); on(app, 'DZY905'); must(reassign(app, id, 'DZY905'), '改派'); demote(app, 'DZY905'); on(app, 'DZY904');
  ok(eq(cands(app, id), ['DZY904']), '本人核准多留一位：整串都試過後改派失效，後來到任的總經理接得到（不會因為試過就漏掉）', form(app, id).route.steps);
  app = make(V1.o, [], { DZY905: null, DZY906: null }); id = send(app, 'DZY904', 800).data.id;
  ok(form(app, id).status === 'exception', '總經理的單、沒有其他高層＝exception');
  app = make(V1.o, [PEER('DZY941', 'gm')], { DZY905: null, DZY906: null }); id = send(app, 'DZY904', 800).data.id;
  ok(eq(cands(app, id), ['DZY941']), '同職稱另一位總經理接得到（照舊）', form(app, id).route.steps);
  // 改派失效後照原本規則：那一關現在的人前面已簽過 → 第一版規則是自動完成（跟沒改派過一樣，同一人只簽一次）
  app = make(V1.o); id = send(app, 'DZY902', 4000).data.id; decide(app, 'DZY916', id, 'approve'); must(reassign(app, id, 'DZY905'), '改派');
  demote(app, 'DZY905'); demote(app, 'DZY903'); staffSet(app, 'DZY916', 'title', 'odir');
  ok(form(app, id).status === 'handling' && form(app, id).route.steps.slice(-1)[0].dup === true, '第一版：改派失效時，前面簽過的區經理已升總監 → 照原規則自動完成', form(app, id).route.steps);
  // 第二版同一人合併：區經理＝督導 DZY916；部門總監指定成總經理 → 合併到總經理那關
  app = make({ on: '1', v2: '1', heads: 'purchase:DZY904' }); id = send(app, 'DZY907', 40000).data.id;
  ok(eq(cands(app, id), ['DZY905']) && form(app, id).route.steps[0].merged === 'gm', '合併：部門總監＝總經理，合併到後面那關');
  must(reassign(app, id, 'DZY906'), '改派'); demote(app, 'DZY906');
  ok(eq(cands(app, id), ['DZY905']) && decide(app, 'DZY905', id, 'approve').ok && eq(cands(app, id), ['DZY904']) && decide(app, 'DZY904', id, 'approve').data.status === 'handling', '合併：改派失效後，執行長、總經理照樣各簽一次');
  // 調動：照送出當時的單位重驗（核決表路線）
  app = make(V2.o); id = send(app, 'DZY901', 4000).data.id; must(reassign(app, id, 'DZY903'), '改派');
  staffSet(app, 'DZY901', 'unit', 'mzt-gf');
  ok(eq(cands(app, id), ['DZY903']), '送件人調到別的品牌：改派給原品牌總監照樣有效');
  staffSet(app, 'DZY903', 'unit', 'mzt-hq');
  ok(eq(cands(app, id), ['DZY916']), '改派的總監調到別的品牌：回到原單位的區經理');
  // 事件文字、override 欄位
  ok((form(app, id), app.sb.apvReconcile_(), eventsOf(app, id).some((e) => e.note === '區經理 改派的人目前不能簽（離職、停用或已不是這一關的合格簽核人），改回由這一關原本的簽核人簽')), '失效事件寫得出是哪一關', eventsOf(app, id).map((e) => e.note));
  app = make({ on: '1', v2: '1' }); id = send(app, 'DZY907', 800).data.id; must(reassign(app, id, 'DZY905'), '改派'); demote(app, 'DZY905'); app.sb.apvReconcile_();
  ok(eventsOf(app, id).some((e) => /^(?!部門總監).+總監 改派的人目前不能簽/.test(e.note)), '失效事件：部門總監寫部門名稱', eventsOf(app, id).map((e) => e.note));
  app = make(V2.o); id = send(app, 'DZY901', 800).data.id; must(reassign(app, id, 'DZY905'), '改派');
  ok(eq(Object.keys(JSON.parse(formRow(app, id).route_json).steps[0].override), ['to', 'by', 'reason', 'rev', 'at']), '簽核中的改派：override 欄位跟原本一樣');
}

// ---- 人事異動特有：人資承辦、離職登記不受影響 ----
{
  const K = KINDS['離職（本人送）'], app = mk(K), id = K.send(app).data.id;
  must(reassign(app, id, 'DZY905'), '改派'); demote(app, 'DZY905');
  must(decide(app, cands(app, id)[0], id, 'approve'), '核准');
  const g = post(app, HR, 'apvGet', { id }).data;
  ok(g.form.status === 'handling' && g.form.can.handle === true && post(app, HR, 'apvTodo', {}).data.handle.some((f) => f.id === id), '離職：改派失效後照樣進人資承辦，人資看得到、可處理');
  const h = post(app, HR, 'apvHandle', { id, rev: 1, step: null, result: 'done', note: '測試結案' });
  ok(h.ok && status(app, id) === 'done' && access(app, 'DZY905', id) === NONE, '離職：人資結案照舊，被改派過的人看不到', h);
}

// ---- C 不在範圍的單種：現況不變（不是新規則） ----
{
  const app = freshApp({ people: peopleWith({}), on: '1', v2: '1' });
  const up = { pay_date: '2026-12-25', category: 'repair', amount: 800, desc: '測試維修', vendor_name: '範例冷凍行' };
  ['unitpay', 'expense', 'purchase'].forEach((type) => {
    const id = must(send(app, 'DZY901', 800, { type: 'unitpay', body: up }), '送單').data.id;
    // 請購、費用請款已停送，把舊路線的單改成那個單種來測
    const d = app.sheets.apv_forms._data; rowOf(app, id).row[d[0].indexOf('type')] = type;
    must(reassign(app, id, 'DZY905'), '改派'); staffSet(app, 'DZY905', 'title', 'hs');
    const still = eq(cands(app, id), ['DZY905']) && access(app, 'DZY905', id) === ALL;
    off(app, 'DZY905'); const next = cands(app, id); app.sb.apvReconcile_(); on(app, 'DZY905');
    ok(still && eq(next, ['DZY903']) && access(app, 'DZY905', id) === VIEW && lostN(app, id) === 0, `C ${type}（舊路線）：改派、停用後往上、看單都照原本`, [still, next, access(app, 'DZY905', id)]);
    staffSet(app, 'DZY905', 'title', 'ceo');
  });
}
T.done();
