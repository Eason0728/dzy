// node test/apv-adv-r2.mock.test.mjs —— 個人代墊新簽核外部審查第二輪的重現測試（docs/approvals/adv-matrix.md 1.3-4、3、4、7）
//   1. 清單明細只給「那一列凍結的版次」，不帶出原單新版  2. 新規則的個人代墊不再出現自動附加的財務部主管（fin_head）  3. 退回後逐關文字
// 對改版前的程式跑（應該要紅）：APV_GS_DIR=<舊的 apps-script/platform> APV_FRONT_DIR=<舊的 modules/approvals> node test/apv-adv-r2.mock.test.mjs
// ⚠ 姓名、編號全是假資料；dzy 是 public repo。
'use strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { freshApp, J, eq, counter, post, send, resubmit, decide, rowsOf, formRow, peopleWith, tp, PEOPLE } from './fixtures/apv-adv-harness.mjs';

const { ok, done } = counter();
const FRONT = process.env.APV_FRONT_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'modules', 'approvals');
const front = (f) => import(pathToFileURL(path.join(FRONT, f)).href);
const lib = await front('lib.js'), cards = await front('cards.js'), monthly = await front('monthly.js');
const { esc, datetime } = await import('../platform/fmt.js');
const fmt = { esc, datetime };
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

const make = (o) => freshApp(Object.assign({ on: '1', monthly: '1', dir: process.env.APV_GS_DIR }, o));
const at = (app, s) => { app.now = tp(s); };
const run = (app, when) => app.sb.apvAdvMonthlyRun_(when);
const get = (app, who, id) => post(app, who, 'apvAdvMonthlyGet', { id });
const L = (app, id, who) => (get(app, who || 'admin', id).data || {}).list;
const act = (app, who, id, decision, note) => { const l = L(app, id); return post(app, who, 'apvAdvMonthlyDecide', { id, rev: l.rev, step: l.step, decision, note }); };
const listsOf = (app, emp) => rowsOf(app, 'apv_adv_monthly').filter((l) => l.emp === emp);
const setStaff = (app, emp, o) => { const C = app.sb.STF_COL, r = app.sheets.staff._data.find((x) => x[C.emp_no] === emp); Object.keys(o).forEach((k) => { r[C[k]] = o[k]; }); };

// ===== 1. 清單明細不帶出原單的新版 =====
{ // 審查的重現：A 品牌營運總監簽完清單 → 換人 → 接任者退回原單 → 送件人調到 B 品牌改金額、改事由再送
  const app = make({ people: PEOPLE.concat([['DZY928', '測試尾', 'staff', 'mala-hq', '', 'ofs']]) });
  at(app, '2026-12-05 10:00'); const a = send(app, 'DZY916', 3000, { b: { desc: 'A 時期事由' } }).data.id;
  at(app, '2026-12-31 23:30'); run(app);
  const id = listsOf(app, 'DZY916')[0].id;
  ok(act(app, 'DZY903', id, 'approve').data.status === 'done', '前提：A 品牌營運總監簽完清單');
  at(app, '2027-01-03 10:00'); setStaff(app, 'DZY903', { unit: 'dzy-hq', dept: 'purchase', title: 'hs' }); setStaff(app, 'DZY928', { title: 'odir' });
  ok(decide(app, 'DZY928', a, 'reject', '金額錯').ok, '前提：接任的營運總監退回原單');
  // 只退回、還沒再送：現行版＝凍結版，狀態可以給
  const r1 = L(app, id, 'DZY903').items[0];
  ok(eq(r1.now, { status: 'rejected', rev: 1, amount: 3000 }) && r1.valid === false && r1.superseded === false, '原單還是同一版：照給目前狀態（已退回）', r1);
  setStaff(app, 'DZY916', { unit: 'mzt-hq' }); at(app, '2027-01-04 10:00');
  ok(resubmit(app, 'DZY916', a, 2900, { desc: 'B 時期的新事由', spend_date: '2027-01-02', category: 'repair' }).ok && Number(formRow(app, a).rev) === 2, '前提：調到 B 品牌後改成 2,900 再送');
  ok(post(app, 'DZY903', 'apvGet', { id: a }).ok === false, '前提：原 A 品牌主管本來就打不開這張原單');
  const g = get(app, 'DZY903', id), it = g.data.list.items[0];
  ok(it.superseded === true && it.valid === false && !it.now, '★原單已有新版：只標 superseded，不給新版的狀態、版次、金額', it);
  ok(it.form_rev === 1 && it.amount === 3000 && it.desc === 'A 時期事由' && it.date === '2026-12-10', '凍結那一版的金額、事由、日期照給', it);
  const leak = (x) => ['2900', '2,900', 'B 時期', '2027-01-02', 'repair', '維修', 'mzt', '墨竹亭'].filter((k) => J(x).includes(k));
  ok(leak(g.data).length === 0, '★整包回應找不到新版的任何內容（金額、事由、日期、類別、單位）', leak(g.data));
  // 新版進 B 品牌的清單：A 的人看不到那張 → moved_to 留空；送件人、管理者看得到 → 給編號
  at(app, '2027-01-31 23:30'); run(app);
  const jid = listsOf(app, 'DZY916').find((l) => l.id !== id).id;
  ok(!get(app, 'DZY903', jid).ok && L(app, id, 'DZY903').items[0].moved_to === '', '★看不到 B 品牌那張清單的人：moved_to 留空', L(app, id, 'DZY903').items[0]);
  ok(L(app, id, 'DZY916').items[0].moved_to === jid && L(app, id).items[0].moved_to === jid && !L(app, id, 'DZY916').items[0].now, '送件人與管理者看得到那張清單：moved_to 給編號（一樣不給新版內容）');
  ok(get(app, 'DZY924', jid).ok && !get(app, 'DZY924', id).ok && L(app, jid, 'DZY924').items[0].prev_list === '' && L(app, jid, 'DZY916').items[0].prev_list === id, '★反方向：B 品牌主管看不到 A 那張 → prev_list 留空；送件人看得到', L(app, jid, 'DZY924').items[0]);
  const ls = ['apvAdvMonthlyList', 'apvTodo'].map((x) => post(app, 'DZY903', x).data).map((d) => d.lists || d.monthly || []);
  ok(ls[0].length === 1 && leak(ls).length === 0 && ls.every((x) => x.every((l) => !('items' in l) && !('total_valid' in l))), '清單列表、待辦：只有凍結的筆數與合計，沒有新版內容', ls);
  const h = text(monthly.monthlyDetailHtml(g.data, esc, fmt));
  ok(h.includes('已重新送出，這一筆不計入') && h.includes('3,000') && !h.includes('undefined') && !h.includes('null'), '前端：沒有 now 時照樣顯示「已重新送出」', h);
}
{ // 簽核、重新送簽的回應只有狀態與清單自己的合計
  const app = make();
  at(app, '2026-12-05 10:00'); send(app, 'DZY902', 1000); const b = send(app, 'DZY902', 1200).data.id;
  at(app, '2026-12-31 23:30'); run(app); const id = 'ADM-202612-DZY902';
  at(app, '2027-01-03 10:00'); decide(app, 'DZY916', b, 'reject', '金額錯'); resubmit(app, 'DZY902', b, 1777);
  const r = act(app, 'DZY916', id, 'reject', '看一下');
  ok(eq(Object.keys(r.data), ['status', 'step']), '簽核回應只有 status、step', r.data);
  const s = post(app, 'DZY902', 'apvAdvMonthlyResend', { id, rev: 1, note: '已處理' });
  ok(eq(s.data, { status: 'signing', rev: 2, count: 1, total: 1000 }), '重新送簽回應：只有清單自己的版次、筆數、合計（不含跨月新版）', s.data);
  const d = get(app, 'DZY916', id).data;
  ok(!J(d).includes('1777') && eq(L(app, id).events.map((e) => e.action), ['submit', 'reject', 'submit']), '紀錄文字也沒有新版金額', d.list.events);
}

// ===== 2. 新規則的個人代墊任何情況都沒有 fin_head =====
const WHO = (s) => `${s.label}:${s.status === 'skipped' ? (s.self_skip ? '本人略過' : '沒人') : (s.by || (s.candidates || []).map((p) => p.emp).join('|')) + (s.self ? '(本人)' : '')}`;
const path2 = (app, emp, amt) => { const r = send(app, emp, amt); const f = post(app, 'admin', 'apvGet', { id: r.data.id }).data.form; return { id: r.data.id, status: f.status, t: f.route.steps.map(WHO).join(' > '), f }; };
{
  const A = { 全員在: {}, 沒董事長: { DZY906: null }, 沒總經理: { DZY904: null }, 沒執行長: { DZY905: null }, 只有總經理: { DZY905: null, DZY906: null }, 只有董事長: { DZY905: null, DZY904: null }, 只有執行長: { DZY904: null, DZY906: null }, 高層全空: { DZY904: null, DZY905: null, DZY906: null } };
  const X = [   // [名單, 送件人, 金額, 路線, 狀態]
    ['全員在', 'DZY919', 5000, '單位主管:DZY919(本人) > 執行長:DZY905', 'signing'],
    ['沒執行長', 'DZY919', 5000, '單位主管:DZY919(本人) > 執行長:沒人 > 總經理:DZY904', 'signing'],
    ['只有董事長', 'DZY919', 5000, '單位主管:DZY919(本人) > 執行長:沒人 > 總經理:沒人 > 董事長:DZY906', 'signing'],
    ['高層全空', 'DZY919', 5000, '單位主管:DZY919(本人) > 執行長:沒人 > 總經理:沒人 > 董事長:沒人', 'exception'],
    ['全員在', 'DZY905', 800, '單位主管:DZY905(本人) > 總經理:DZY904', 'signing'],
    ['沒總經理', 'DZY905', 10000, null, 'signing'],
    ['只有執行長', 'DZY905', 800, '單位主管:DZY905(本人) > 總經理:沒人 > 董事長:沒人', 'exception'],
    ['全員在', 'DZY904', 800, '單位主管:DZY904(本人) > 董事長:DZY906', 'signing'],
    ['沒董事長', 'DZY904', 800, '單位主管:DZY904(本人) > 董事長:沒人 > 執行長:DZY905', 'signing'],
    ['只有總經理', 'DZY904', 800, '單位主管:DZY904(本人) > 董事長:沒人 > 執行長:沒人', 'exception'],
    ['全員在', 'DZY906', 42000, '董事長:DZY906(本人) > 總經理:DZY904', 'signing'],
    ['沒總經理', 'DZY906', 800, '單位主管:DZY906(本人) > 總經理:沒人 > 執行長:DZY905', 'signing'],
    ['只有董事長', 'DZY906', 800, '單位主管:DZY906(本人) > 總經理:沒人 > 執行長:沒人', 'exception']
  ];
  X.forEach(([k, emp, amt, want, st]) => {
    const app = make({ people: peopleWith(A[k]) }), r = path2(app, emp, amt);
    ok((want === null ? r.t.endsWith('> 總經理:沒人 > 董事長:DZY906') : r.t === want) && r.status === st && !r.f.route.steps.some((s) => s.role === 'fin_head') && r.f.route.matrix.chain.indexOf('fin_head') === -1, `★${k}｜${emp} ${amt} → ${want || '總經理沒人 → 董事長'}（${st}）`, [r.t, r.status]);
  });
  // 同職稱另有一位：也算非本人
  const two = make({ people: peopleWith({ DZY904: null, DZY905: null }, [['DZY928', '測試尾', 'staff', 'dzy-hq', 'mgmt', 'chair']]) });
  ok(path2(two, 'DZY906', 800).t === '單位主管:DZY906(本人) > 董事長:DZY928', '同職稱有另一位：非本人的最高一位就是他');
  // 兼任不算；開關 APV_ADV_HEADS 的 fin 也不影響
  const h = make({ heads: 'fin:DZY912' });
  ok(path2(h, 'DZY919', 800).t === '單位主管:DZY919(本人) > 執行長:DZY905', '指定財務部總監不影響這一關');
  ok(path2(h, 'DZY909', 500).t === '財務部總監:DZY912', '財務部同仁第一關「財務部總監」（指定人）保留');
  // 全名單 × 金額：沒有任何一張出現 fin_head
  const all = make(); const bad = [];
  PEOPLE.filter((p) => !(p[6] && p[6].status)).forEach((p) => [1, 2000, 5000, 5001, 10001, 40000].forEach((m) => { const r = path2(all, p[0], m); if (J(r.f.route).includes('fin_head') || r.f.route.steps.every((s) => s.self)) bad.push([p[0], m, r.t]); }));
  ok(bad.length === 0, '★所有身分 × 6 種金額：路線沒有 fin_head，也沒有只剩本人核准的單', bad);
  at(all, '2026-12-31 23:30'); run(all);
  const rt = rowsOf(all, 'apv_adv_monthly').filter((l) => l.route_json.includes('fin_head')).map((l) => l.emp);
  ok(rt.length === 0 && rowsOf(all, 'apv_adv_monthly').length > 15, '★月底清單的路線也都沒有 fin_head', rt);
}
{ // 改派：簽核中不能派給比較低的；找不到人時整串都可以
  const app = make(); const a = path2(app, 'DZY904', 800);
  const rs = (id, step, to) => post(app, 'DZY911', 'apvReassign', { id, rev: 1, step, to, reason: '代理' });
  ok(!rs(a.id, 1, 'DZY905').ok && !rs(a.id, 1, 'DZY912').ok, '總經理的單在董事長那關：不能降給執行長、也不能給財務部主管');
  const lo = make({ people: peopleWith({ DZY906: null, DZY905: null }) }); const x = path2(lo, 'DZY904', 800);
  ok(x.status === 'exception', '沒有別的高層 → 找不到簽核人');
  lo.sheets.staff._data.push(app.sheets.staff._data.find((r) => r[app.sb.STF_COL.emp_no] === 'DZY905').slice());
  lo.sheets.users._data.push(app.sheets.users._data.find((r) => r[1] === 'DZY905').slice());
  const y = post(lo, 'DZY911', 'apvReassign', { id: x.id, rev: 1, step: x.f.step, to: 'DZY905', reason: '新到任' });
  ok(y.ok && decide(lo, 'DZY911', x.id, 'approve').ok === false, '補到執行長後可以改派給他', y);
}
{ // 月底清單：整張都是本人核准的單（新規則、舊規則）→ 同一套
  const C = (o, p) => { const app = make(Object.assign({ people: p }, o)); at(app, '2026-12-05 10:00'); return app; };
  const steps = (app, emp) => { at(app, '2026-12-31 23:30'); run(app); const l = L(app, listsOf(app, emp)[0].id); return l.steps.map(WHO).join(' > ') + '｜' + l.status; };
  [['1', '新規則'], ['0', '舊規則']].forEach(([on, n]) => {
    [['DZY919', '執行長:DZY905｜signing'], ['DZY905', '總經理:DZY904｜signing'], ['DZY904', '董事長:DZY906｜signing'], ['DZY906', '總經理:DZY904｜signing']].forEach(([e, want]) => {
      const app = C({ on }); send(app, e, 800); const t = steps(app, e); ok(t === want, `★${n}｜${e} 整張都是本人核准 → ${want}`, t);
    });
  });
  const app = C({ on: '1' }); send(app, 'DZY904', 800); steps(app, 'DZY904'); const id = listsOf(app, 'DZY904')[0].id;
  setStaff(app, 'DZY906', { status: 'left' });
  ok(L(app, id).steps.map(WHO).join(' > ') === '董事長:沒人 > 執行長:DZY905' && act(app, 'DZY905', id, 'approve').data.status === 'done', '清單產生後董事長離職：往下一位非本人（執行長）簽，不會卡住', L(app, id).steps);
  const m = C({ on: '1' }); send(m, 'DZY919', 800); send(m, 'DZY919', 8600);
  ok(steps(m, 'DZY919') === '營運主管（品牌總監／廚藝總監）:DZY920 > 執行長:DZY905｜signing', '本人核准與一般的單混在一起：兩邊需要的人都簽');
}

// ===== 3. 退回後的逐關文字 =====
{
  const app = make();
  at(app, '2026-12-05 10:00'); const a = send(app, 'DZY902', 9000).data.id;                        // 區經理 → 營運總監 → 執行長
  at(app, '2026-12-31 23:30'); run(app); const id = 'ADM-202612-DZY902';
  act(app, 'DZY916', id, 'approve'); act(app, 'DZY903', id, 'reject', '重複了');
  const t = text(monthly.monthlyDetailHtml(get(app, 'DZY902', id).data, esc, fmt));
  ok(t.includes('區經理：已簽') && t.includes('營運總監：已退回（測試丙）') && t.includes('執行長：尚未輪到') && !t.includes('輪到時會略過'), '★清單退回：退回的那關寫「已退回（姓名）」、後面寫「尚未輪到」', t.slice(t.indexOf('簽核路線')));
  decide(app, 'DZY916', a, 'reject', '金額錯');
  const f = text(cards.detailHtml(post(app, 'DZY902', 'apvGet', { id: a }).data, esc, fmt));
  ok(f.includes('區經理：已退回（測試巳）') && f.includes('營運總監：尚未輪到') && f.includes('執行長：尚未輪到') && !f.includes('輪到時會略過') && !f.includes('由 測試丙 簽'), '★原單退回：同樣寫法', f);
  const one = make(); at(one, '2026-12-05 10:00'); send(one, 'DZY902', 1000); at(one, '2026-12-31 23:30'); run(one);
  act(one, 'DZY916', id, 'reject', '重複了');
  const s = text(monthly.monthlyDetailHtml(get(one, 'DZY902', id).data, esc, fmt));
  ok(s.includes('區經理：已退回（測試巳）') && !s.includes('目前沒有人'), '★單關清單退回（審查的重現）', s.slice(s.indexOf('簽核路線')));
  post(one, 'DZY902', 'apvAdvMonthlyResend', { id, rev: 1, note: '已處理' });
  ok(text(monthly.monthlyDetailHtml(get(one, 'DZY902', id).data, esc, fmt)).includes('區經理：等 測試巳 簽'), '重新送簽後回到「等某某簽」');
  const w = make(); const wid = send(w, 'DZY902', 9000).data.id; post(w, 'DZY902', 'apvWithdraw', { id: wid, rev: 1, step: 0 });
  const wt = text(cards.detailHtml(post(w, 'DZY902', 'apvGet', { id: wid }).data, esc, fmt));
  ok((wt.match(/：未簽/g) || []).length === 3 && !wt.includes('由 '), '撤回的單：沒簽到的關寫「未簽」，不寫由誰簽', wt);
  ok(lib.advStepLine({ role: 'adv_ops', label: '營運總監', status: 'pending' }, false).text === '營運總監：目前沒有人，輪到時會略過', '簽核中還沒輪到、現在沒人的關：照舊');
}
done();
