// node test/apv-adv-matrix.test.mjs —— 個人代墊核決表（docs/approvals/adv-matrix.md；開關 APV_ADV_MATRIX_ON）
// 期望值照主管的表手寫（不是從程式常數推出來的）。⚠ 姓名、編號全是假資料；dzy 是 public repo。
'use strict';
import { freshApp, peopleWith, J, eq, counter, post, send, resubmit, decide, formRow, eventsOf } from './fixtures/apv-adv-harness.mjs';

const { ok, done } = counter();
const steps = (r) => r.steps.map((s) => s.label);
/** 送一張，逐關由候選人簽到底。回 {labels（送出時的關卡）, who（實際簽的人）, status, id} */
function run(app, emp, amount) {
  const s = send(app, emp, amount);
  if (!s.ok) return { error: s.error, s };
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
  return { labels: steps(s.data.route), who, status: f.status, route: f.route, id: s.data.id, s };
}
const trail = (r) => r.route.steps.map((s) => s.label + ':' + (s.status === 'done' ? s.by + (s.dup ? '*' : '') + (s.self ? '(本人)' : '') : s.status)).join(' > ');

// ===== 1. 主管原圖：六種送件人 × 每個級距上下邊界 =====
{
  // 2026-12-15 規則變動：總部部門同仁一律給自己部門的總監（顯示「<部門>總監」）。原本的專案經理表（其他部門同仁→財務主管）改成各自部門
  const A = '區經理', O = '營運總監', C = '執行長', G = '總經理', T = '訓練部總監', E = '工程部總監', F = '財務部總監', P = '採購部總監';
  const CHART = [
    ['店長', 'DZY902', [[0, [A]], [1, [A]], [2000, [A]], [2001, [A, O]], [5000, [A, O]], [5001, [A, O, C]], [10000, [A, O, C]], [10001, [A, O, C, G]], [10000000, [A, O, C, G]]]],
    ['督導', 'DZY916', [[0, [O]], [3000, [O]], [3001, [O, C]], [8000, [O, C]], [8001, [O, C, G]]]],
    ['區經理', 'DZY925', [[0, [O]], [3000, [O]], [3001, [O, C]], [8000, [O, C]], [8001, [O, C, G]]]],
    ['訓練專員', 'DZY914', [[0, [T]], [3000, [T]], [3001, [T, C]], [8000, [T, C]], [8001, [T, C, G]]]],
    ['工程主任', 'DZY917', [[0, [E]], [3000, [E]], [3001, [E, C]], [8000, [E, C]], [8001, [E, C, G]]]],
    ['採購部同仁', 'DZY907', [[0, [P]], [3000, [P]], [3001, [P, C]], [8000, [P, C]], [8001, [P, C, G]]]],
    ['財務部同仁', 'DZY909', [[0, [F]], [3000, [F]], [3001, [F, C]], [8000, [F, C]], [8001, [F, C, G]]]],
    ['總監（部門）', 'DZY908', [[0, [C]], [9000, [C]], [9001, [C, G]], [10001, [C, G]]]],
    ['總監（品牌辦公室）', 'DZY903', [[0, [C]], [9000, [C]], [9001, [C, G]]]],
    ['總監（廚藝）', 'DZY920', [[0, [C]], [9000, [C]], [9001, [C, G]]]]
  ];
  const app = freshApp({ on: '1' });
  const sb = app.sb;
  const c = sb.apvEnter_Anon_();
  CHART.forEach(([name, emp, cases]) => cases.forEach(([amt, want]) => {
    const r = sb.apvRouteFor_(c, { type: 'advance', sender: emp, subject: '' }, '', amt, null, null, false);
    ok(r.ok && eq(steps(r.eff.route), want) && r.eff.status === 'signing' && r.eff.route.steps.every((s) => s.status === 'pending'), `原圖 ${name} ${amt} → ${want.join('、')}`, r.eff && steps(r.eff.route));
  }));
  // 實際由誰簽（由低到高、都要簽、簽完直接待出帳，沒有自動附加的財務部主管）
  const WHO = { [A]: 'DZY916', [O]: 'DZY903', [C]: 'DZY905', [G]: 'DZY904', [T]: 'DZY915', [E]: 'DZY921', [F]: 'DZY912', [P]: 'DZY908' };
  [['店長', 'DZY902', 10001, [A, O, C, G]], ['督導', 'DZY916', 8001, [O, C, G]], ['訓練專員', 'DZY914', 8001, [T, C, G]], ['工程主任', 'DZY917', 8001, [E, C, G]], ['採購部同仁', 'DZY907', 8001, [P, C, G]], ['財務部同仁', 'DZY909', 8001, [F, C, G]], ['總監', 'DZY908', 9001, [C, G]]].forEach(([n, emp, amt, w]) => {
    const r = run(app, emp, amt);
    ok(eq(r.who, w.map((x) => WHO[x])) && r.status === 'handling' && !r.route.steps.some((s) => s.role === 'fin_head'), `${n} ${amt} 逐關簽完 → 待出帳，沒有另外附加財務部主管`, r);
  });
  const am = run(app, 'DZY925', 8001);
  ok(eq(am.who, ['DZY924', 'DZY905', 'DZY904']), '區經理的營運總監＝自己品牌辦公室的總監（墨竹亭）', am);
}

// ===== 2. 簽核行為 =====
{
  const app = freshApp({ on: '1' });
  const s = send(app, 'DZY902', 10001);
  const id = s.data.id;
  ok(decide(app, 'DZY904', id, 'approve').ok === false && decide(app, 'DZY903', id, 'approve').ok === false, '高的關不能搶先簽');
  ok(decide(app, 'DZY902', id, 'approve').ok === false, '送件人不能簽自己的單');
  ok(decide(app, 'DZY912', id, 'approve').ok === false, '財務部主管不在這張單的關卡內，不能簽');
  ok(decide(app, 'DZY916', id, 'approve').data.step === 1, '區經理簽完到營運總監');
  ok(post(app, 'DZY902', 'apvWithdraw', { id, rev: 1, step: 1 }).error === 'conflict', '有人簽過就不能撤回（照舊）');
  ok(post(app, 'DZY903', 'apvTodo').data.sign.some((f) => f.id === id) && !post(app, 'DZY905', 'apvTodo').data.sign.some((f) => f.id === id), '只有輪到的人待辦看得到');
  ok(decide(app, 'DZY903', id, 'reject', '金額不對').data.status === 'rejected', '第二關可以退回');
  const r = resubmit(app, 'DZY902', id, 1500);
  ok(r.ok && r.data.rev === 2 && eq(steps(r.data.route), ['區經理']) && r.data.status === 'signing', '改金額再送：依新金額重算、從頭重簽', r);
  ok(decide(app, 'DZY916', id, 'approve').data.status === 'handling', '1,500 只要區經理');
  const pv = post(app, 'DZY902', 'apvRoutePreview', { type: 'advance', amount: 5000 });
  ok(pv.ok && pv.data.matrix.table === 'store' && eq(pv.data.steps.map((x) => x.candidates.map((p) => p.emp)), [['DZY916'], ['DZY903']]), '送單前預覽看得到每一關與人選', pv);
  // 匯款清單、損益推送不依賴「最後一關是財務部主管」
  const l = post(app, 'DZY909', 'apvRemitList', {});
  ok(l.ok && l.data.rows.some((x) => x.id === id && x.state === 'pending'), '簽完就在匯款清單待出帳', l);
  ok(post(app, 'DZY909', 'apvRemitMark', { id, rev: 2, paid_date: '2026-12-15' }).data.status === 'done', '會計可以標記已匯款');
  ok(app.sb.apvPnlClaim_(app.now, 20).some((x) => x.form_id === id && x.amount === 1500 && x.store_id === 'S01'), '結案後照舊推損益（金額用最新版）');
  ok(post(app, 'DZY909', 'apvExport', { month: '2026-12' }).data.rows.some((x) => x.id === id && x.approved_at), '匯出有核准時間');
}

// ===== 3. 缺人 =====
{
  const app = freshApp({ on: '1' });
  const a = run(app, 'DZY913', 1500);
  ok(trail(a) === '區經理:skipped > 營運總監:DZY924' && a.status === 'handling', '這家店沒劃區（沒有區經理也沒有督導）：略過 → 營運總監', trail(a));
  ok(eventsOf(app, a.id).some((e) => e.action === 'skip' && e.note === '區經理 找不到合格的人，改找營運總監'), '略過有寫進紀錄', eventsOf(app, a.id));
  const b = run(app, 'DZY913', 10001);
  ok(eq(b.who, ['DZY924', 'DZY905', 'DZY904']), '沒有區經理、10,001：其餘三關照簽', trail(b));
  const y = run(app, 'DZY926', 1500);
  ok(trail(y) === '區經理:skipped > 營運總監:skipped > 執行長:DZY905', '沒有區經理也沒有營運總監：再往表上 → 執行長', trail(y));

  const noOps = freshApp({ on: '1', people: peopleWith({ DZY903: null }) });
  const o = run(noOps, 'DZY902', 5000);
  ok(trail(o) === '區經理:DZY916 > 營運總監:skipped > 執行長:DZY905', '最高一級（營運總監）缺人：區經理簽完，由表上更高一級執行長補，不會只有 2,000 元權限的人簽過就放行', trail(o));
  noOps.sb.APV_ADV_MATRIX.topVacantUp = false;
  ok(trail(run(noOps, 'DZY902', 5000)) === '區經理:DZY916 > 營運總監:skipped', 'topVacantUp 改 false：低的關有人簽過就算（換規則只改這一個值）');
  ok(trail(run(noOps, 'DZY926', 5000)) === '區經理:skipped > 營運總監:skipped > 執行長:DZY905', 'topVacantUp=false 時全部沒人仍要往上，不會無人簽就通過');

  const noEng = freshApp({ on: '1', people: peopleWith({ DZY921: null }) });
  ok(trail(run(noEng, 'DZY917', 3000)) === '工程部總監:skipped > 執行長:DZY905', '工程部未指定且沒有主要總監、3,000 → 執行長簽');
  const noFin = freshApp({ on: '1', people: peopleWith({ DZY912: null }) });
  const nf = run(noFin, 'DZY909', 3000);
  ok(trail(nf) === '財務部總監:skipped > 執行長:DZY905', '財務部未指定且沒有主要總監、3,000 → 執行長簽（總經理兼任財務總監不算）', trail(nf));
  const noTop = freshApp({ on: '1', people: peopleWith({ DZY921: null, DZY905: null }) });
  ok(trail(run(noTop, 'DZY917', 3000)) === '工程部總監:skipped > 執行長:skipped > 總經理:DZY904', '工程部總監、執行長都沒人 → 總經理');

  const none = freshApp({ on: '1', people: peopleWith({ DZY905: null, DZY904: null, DZY906: null }) });
  const x = send(none, 'DZY908', 500);
  ok(x.data.status === 'exception', '往上到董事長都沒人 → 找不到簽核人（不會無人簽就通過）', x);
  ok(post(none, 'DZY911', 'apvTodo').data.exception.some((f) => f.id === x.data.id), '人資待辦看得到');
}

// ===== 4. 兼任不算、一律只看主要 =====
{
  const app = freshApp({ on: '1', people: peopleWith({ DZY905: ['dzy-hq', 'mgmt', 'ceo', { extra: 'training:hm,eng:hm' }], DZY915: null, DZY921: null }, [
    ['DZY930', '測試尾', 'staff', 'mala-gf', '', 'ft', { acting: ['mala-gf', 'mzt-gf'] }],
    ['DZY931', '測試箕', 'staff', 'dzy-hq', 'hr', 'hs', { extra: 'fin:hm,training' }]
  ]) });
  const t = run(app, 'DZY914', 3000);
  ok(trail(t) === '訓練部總監:skipped > 執行長:DZY905', '執行長兼任訓練部總監不算訓練部總監；略過後由執行長以執行長身分簽', trail(t));
  const h = run(app, 'DZY931', 3000);
  ok(h.labels[0] === '人資部總監' && trail(h) === '人資部總監:skipped > 執行長:DZY905', '送件人兼任財務部總監、訓練部：仍照主要部門（人資部）套部門同仁表，兼任不影響誰簽；人資部沒有總監 → 執行長', trail(h));
  const ac = run(app, 'DZY930', 800);
  ok(ac.s.data.route.matrix.table === 'spend' && ac.s.data.route.steps.length === 1 && !ac.s.data.route.steps[0].self && eq(ac.who, ['DZY902']), '店員兼任店長：不套店長表、也不算自己核准，照級距給本店店長', trail(ac));
  const st = run(app, 'DZY901', 800);
  ok(eq(st.who, ['DZY902']), '兼任店長不算店長：店員 800 只有店長本人能簽', st.who);
  const g = run(app, 'DZY909', 8001);
  ok(eq(g.who, ['DZY912', 'DZY905', 'DZY904']) && !g.route.steps.some((s) => s.dup), '總經理兼任財務總監：財務部同仁的財務部總監關仍是主要總監', trail(g));
  const u = send(app, 'DZY901', 800, { type: 'unitpay', body: { pay_date: '2026-12-25', category: 'repair', amount: 800, desc: 'x', vendor_name: '範例行' } });
  ok(u.data.route.steps.map((s) => s.role).join() === 'head,fin_head' && !u.data.route.matrix, '單位請款照舊有財務部主管關');
  const pv = post(app, 'DZY901', 'apvGet', { id: u.data.id }).data.form.route.steps;
  ok(eq(pv[0].candidates.map((p) => p.emp).sort(), ['DZY902', 'DZY930']) && eq(pv[1].candidates.map((p) => p.emp).sort(), ['DZY904', 'DZY912', 'DZY931']), '單位請款的兼任行為不變（兼任店長、兼任財務總監都能簽）', pv);
}

// ===== 5. 兩位以上符合：任一位可簽＋警示 =====
{
  const app = freshApp({ on: '1', people: peopleWith({}, [['DZY934', '測試女', 'staff', 'dzy-hq', 'fin', 'hm'], ['DZY935', '測試虛', 'staff', 'mala-hq', '', 'odir']]) });
  const pv = post(app, 'DZY909', 'apvRoutePreview', { type: 'advance', amount: 3000 }).data.steps[0];
  ok(pv.warn === 'multi' && eq(pv.candidates.map((p) => p.emp), ['DZY912', 'DZY934']), '財務部有兩位主要總監：兩位都列、帶警示 multi', pv);
  const s = send(app, 'DZY909', 3000);
  ok(decide(app, 'DZY934', s.data.id, 'approve').data.status === 'handling', '任一位簽就過');
  const w = post(app, 'admin', 'apvThresholdGet').data.adv;
  ok(w.warnings.some((x) => x.code === 'multi' && x.role === 'adv_dept' && x.label === '財務部總監' && x.names.length === 2) && w.warnings.some((x) => x.code === 'multi' && x.role === 'adv_ops'), '核決權限頁資料有警示', w.warnings);
  ok(w.heads.find((x) => x.dept === 'fin').emp_no === '' && w.heads.find((x) => x.dept === 'fin').people.length === 2, '兩位時不自行挑一位');
}

// ===== 6. 指定三關簽核人 APV_ADV_HEADS =====
{
  const H = 'training:DZY915,eng:DZY905,fin:DZY904';
  const app = freshApp({ on: '1', heads: H, people: peopleWith({ DZY921: null, DZY912: null }) });
  const a = run(app, 'DZY909', 3000), b = run(app, 'DZY909', 8000), c = run(app, 'DZY909', 8001);
  ok(trail(a) === '財務部總監:DZY904' && a.status === 'handling', '財務指定人＝總經理：財務部同仁 3,000 → 他簽一次就待出帳', trail(a));
  ok(trail(b) === '財務部總監:DZY904 > 執行長:DZY905' && b.status === 'handling', '3,001–8,000：財務部總監（總經理本人）→ 執行長', trail(b));
  ok(trail(c) === '財務部總監:DZY904 > 執行長:DZY905 > 總經理:DZY904*' && eq(c.who, ['DZY904', 'DZY905']) && c.status === 'handling', '8,001 以上：先簽財務部總監關，輪到總經理關自動完成', trail(c));
  ok(eventsOf(app, c.id).some((e) => e.actor === 'DZY904' && e.action === 'approve' && e.note === '前面的關已簽過，總經理這一關自動完成'), '自動完成有寫進紀錄，看得出來');
  ok(eventsOf(app, c.id).filter((e) => e.action === 'approve').length === 3, '核准紀錄三筆，不重複');
  const e = run(app, 'DZY917', 8001);
  ok(trail(e) === '工程部總監:DZY905 > 執行長:DZY905* > 總經理:DZY904', '工程指定人＝執行長：執行長關自動完成，再給總經理', trail(e));
  ok(eq(run(app, 'DZY914', 3000).who, ['DZY915']), '訓練指定人照簽');

  const w = post(app, 'admin', 'apvThresholdGet').data.adv;
  // 2026-12-15 起核決權限頁每個啟用中的總部部門都列一列（指定或主要總監），這裡比對有指定的三個部門＋其餘部門都不是「指定」
  ok(eq(w.heads.filter((x) => ['training', 'eng', 'fin'].includes(x.dept)).map((x) => [x.dept, x.emp_no, x.name, x.ok, x.source]).sort(), [['eng', 'DZY905', '測試戊', true, 'assigned'], ['fin', 'DZY904', '測試丁', true, 'assigned'], ['training', 'DZY915', '測試辰', true, 'assigned']])
    && w.heads.filter((x) => x.source === 'assigned').length === 3, '核決權限頁：三位指定簽核人', w.heads);
  ok(post(app, 'DZY901', 'apvThresholdGet').data.adv === undefined && w.on === true, '開關開：也只有管理者看得到，其他人的回應不含 adv');
  const off = freshApp({ heads: H });
  ok(post(off, 'DZY901', 'apvThresholdGet').data.adv === undefined && post(off, 'admin', 'apvThresholdGet').data.adv.on === false, '開關關：一般人的回應與現行相同，只有管理者看得到（上線前核對用）');

  // 指定人有問題：視為沒人、帶警示、往上，不默默換人也不讓送單失敗
  [['查無此人', 'fin:DZY999', 'head_not_found'], ['不在職', 'fin:DZY912', 'head_inactive', { DZY912: ['dzy-hq', 'fin', 'hm', { status: 'left' }] }], ['編號格式錯', 'fin:904', 'head_bad_format'], ['沒填編號', 'fin:', 'head_bad_format'],
    ['同部門寫兩次', 'fin:DZY904,fin:DZY912', 'head_bad_format'], ['整串格式錯', 'fin=DZY904', 'head_bad_format'], ['部門代碼打錯', 'finance:DZY904', 'head_bad_format']].forEach(([n, heads, code, chg]) => {
    const ap = freshApp({ on: '1', heads, people: peopleWith(chg || {}) });
    const r = run(ap, 'DZY909', 3000);
    ok(!r.error && trail(r) === '財務部總監:skipped > 執行長:DZY905' && r.route.steps[0].warn === code, `指定人${n}（${heads}）：這一關視為沒人 → 執行長，帶警示 ${code}，不會改找財務部主要總監`, r.error || trail(r));
    const t = post(ap, 'admin', 'apvThresholdGet').data.adv;
    ok(t.heads.find((x) => x.dept === 'fin').ok === false && t.warnings.some((x) => x.code === code && x.role === 'adv_dept' && x.scope === 'fin'), `　核決權限頁 fin ok=false、有警示`, t.heads);
  });
  const part = freshApp({ on: '1', heads: 'eng:DZY905' });
  ok(eq(run(part, 'DZY909', 3000).who, ['DZY912']) && eq(run(part, 'DZY917', 3000).who, ['DZY905']), '只指定工程：財務照主要部門總監');
  // 指定人本人送單
  const self = freshApp({ on: '1', heads: 'eng:DZY917,fin:DZY909' });
  const se = run(self, 'DZY917', 3000);
  ok(trail(se) === '工程部總監:skipped > 執行長:DZY905' && se.route.steps[0].self_skip === true, '指定人本人送單：自己那關略過，往上由非本人簽', trail(se));
  ok(eventsOf(self, se.id).some((x) => x.note === '工程部總監 就是送件人本人，不能簽自己的單，改找執行長'), '　紀錄寫明是本人');
  ok(trail(run(self, 'DZY909', 8001)) === '財務部總監:skipped > 執行長:DZY905 > 總經理:DZY904', '　8,001：自己那關略過，其餘照簽');
  // 指定後換人：還沒輪到的關用新的人
  const chg = freshApp({ on: '1', heads: 'fin:DZY904' });
  const cs = send(chg, 'DZY909', 3000);
  chg.props.APV_ADV_HEADS = 'fin:DZY912';
  ok(decide(chg, 'DZY904', cs.data.id, 'approve').ok === false && decide(chg, 'DZY912', cs.data.id, 'approve').ok, '簽核人換指定：還沒簽的關由新指定的人簽（關卡凍結、人不凍結，同現行）');
}

// ===== 7. 圖上沒有的送件人：現行級距、不附加財務部主管；只剩本人核准才多留一位非本人（細項在 apv-adv-r2） =====
{
  const app = freshApp({ on: '1' });
  const cases = [
    ['正職 800', 'DZY901', 800, '單位主管:DZY902'], ['計時 8,600', 'DZY922', 8600, '營運主管（品牌總監／廚藝總監）:DZY903'], ['正職 42,000', 'DZY901', 42000, '董事長:DZY906'],
    ['行政 800', 'DZY923', 800, '單位主管:DZY916'], ['央廚同仁 800', 'DZY918', 800, '單位主管:DZY919'], ['央廚同仁 8,600', 'DZY918', 8600, '營運主管（品牌總監／廚藝總監）:DZY920'],
    ['廠長 8,600', 'DZY919', 8600, '營運主管（品牌總監／廚藝總監）:DZY920'], ['執行長 20,000', 'DZY905', 20000, '總經理:DZY904'], ['總經理 42,000', 'DZY904', 42000, '董事長:DZY906'],
    ['廠長 800（只剩本人）', 'DZY919', 800, '單位主管:DZY919(本人) > 執行長:DZY905'], ['執行長 800（只剩本人）', 'DZY905', 800, '單位主管:DZY905(本人) > 總經理:DZY904'],
    ['總經理 800（只剩本人）', 'DZY904', 800, '單位主管:DZY904(本人) > 董事長:DZY906'], ['董事長 42,000（只剩本人）', 'DZY906', 42000, '董事長:DZY906(本人) > 總經理:DZY904']
  ];
  cases.forEach(([n, emp, amt, want]) => { const r = run(app, emp, amt); ok(trail(r) === want && r.status === 'handling', `${n} → ${want}`, trail(r)); });
  // 財務部沒有主要總監（現況：總經理兼任）：結果一樣，這一關跟財務部主管無關
  const nf = freshApp({ on: '1', people: peopleWith({ DZY912: null }) });
  ok(trail(run(nf, 'DZY904', 800)) === '單位主管:DZY904(本人) > 董事長:DZY906', '總經理 800、財務部沒有主要總監 → 董事長');
  ok(trail(run(nf, 'DZY905', 800)) === '單位主管:DZY905(本人) > 總經理:DZY904', '執行長 800 → 總經理');
  ok(trail(run(nf, 'DZY906', 800)) === '單位主管:DZY906(本人) > 總經理:DZY904', '董事長 800 → 總經理（非本人的最高一位）');
  ok(trail(run(nf, 'DZY919', 800)) === '單位主管:DZY919(本人) > 執行長:DZY905', '廠長 800 → 執行長');
  const only = freshApp({ on: '1', people: peopleWith({ DZY912: null, DZY905: null, DZY904: null }) });
  ok(send(only, 'DZY906', 800).data.status === 'exception', '除了董事長沒有別人 → 找不到簽核人，不會只有本人核准就過');
}

// ===== 8. 開關：路線凍結在送出那一刻 =====
{
  const app = freshApp({ on: '1' });
  const n = send(app, 'DZY902', 10001), id = n.data.id;
  decide(app, 'DZY916', id, 'approve');
  app.props.APV_ADV_MATRIX_ON = '0';
  ok(['DZY903', 'DZY905', 'DZY904'].map((w) => decide(app, w, id, 'approve').data.status).join() === 'signing,signing,handling', '簽到一半關掉開關：照原路線簽完 → 待出帳');
  const o = send(app, 'DZY902', 800);
  ok(o.data.route.steps.map((s) => s.role).join() === 'head,fin_head' && !o.data.route.matrix, '關掉後新送的單走現行規則');
  const r1 = send(app, 'DZY902', 8600);
  app.props.APV_ADV_MATRIX_ON = '1';
  ok(post(app, 'admin', 'apvGet', { id: r1.data.id }).data.form.route.steps.map((s) => s.role).join() === 'brand_dir,fin_head', '開關打開不影響已送出的舊規則單');
  ok(decide(app, 'DZY903', r1.data.id, 'approve').data.status === 'signing' && decide(app, 'DZY912', r1.data.id, 'approve').data.status === 'handling', '舊規則單照舊簽財務部主管');
  const m = send(app, 'DZY902', 1500);
  decide(app, 'DZY916', m.data.id, 'reject', '補說明');
  app.props.APV_ADV_MATRIX_ON = '0';
  ok(resubmit(app, 'DZY902', m.data.id, 1500).data.route.steps.map((s) => s.role).join() === 'head,fin_head', '退回再送＝新的一版，照再送當下的開關');
}

// ===== 9. 改派、簽核人離職、對帳 =====
{
  const app = freshApp({ on: '1' });
  const s = send(app, 'DZY902', 5000), id = s.data.id;
  const g = () => post(app, 'admin', 'apvGet', { id }).data.form;
  ok(post(app, 'DZY911', 'apvReassign', { id, rev: 1, step: 0, to: 'DZY902', reason: 'x' }).error === 'bad_request', '不能改派給送件人');
  ok(post(app, 'DZY911', 'apvReassign', { id, rev: 1, step: 0, to: 'DZY912', reason: 'x' }).error === 'bad_request', '不能改派給表上沒有的人（財務部主管）');
  ok(post(app, 'DZY911', 'apvReassign', { id, rev: 1, step: 0, to: 'DZY903', reason: '區督導請假' }).ok, '可以改派給表上更高一級（營運總監）');
  const d = decide(app, 'DZY903', id, 'approve');
  ok(d.data.status === 'handling' && g().route.steps[1].dup === true, '他簽了區經理關，營運總監關自動完成', g().route.steps);

  const ex = freshApp({ on: '1', people: peopleWith({ DZY905: null, DZY904: ['dzy-hq', 'mgmt', 'gm', { status: 'left' }], DZY906: null }) });
  const x = send(ex, 'DZY902', 10001), xid = x.data.id;
  decide(ex, 'DZY916', xid, 'approve'); decide(ex, 'DZY903', xid, 'approve');
  const xf = post(ex, 'admin', 'apvGet', { id: xid }).data.form;
  ok(xf.status === 'exception', '執行長以上都沒人 → 找不到簽核人');
  ok(post(ex, 'DZY911', 'apvReassign', { id: xid, rev: 1, step: xf.step, to: 'DZY903', reason: 'x' }).error === 'bad_request', '找不到人時也只能改派給更高一級的人，不能降級');
  ex.sheets.staff._data.find((r) => r[ex.sb.STF_COL.emp_no] === 'DZY904')[ex.sb.STF_COL.status] = 'active';
  ok(post(ex, 'DZY911', 'apvReassign', { id: xid, rev: 1, step: xf.step, to: 'DZY904', reason: '總經理到職' }).ok, '補到人（總經理）後可改派給他');
  ok(decide(ex, 'DZY904', xid, 'approve').data.status === 'handling', '改派的人簽完 → 待出帳（後面沒有別的關）');

  const lv = freshApp({ on: '1' });
  const z = send(lv, 'DZY902', 5000), zid = z.data.id;
  lv.sheets.regions._data[1][4] = '';        // 區督導卸任、沒人接
  ok(post(lv, 'DZY903', 'apvTodo').data.sign.some((f) => f.id === zid), '輪到的人沒了：待辦直接出現在下一關的人');
  ok(lv.sb.apvReconcile_().skipped === 1 && JSON.parse(formRow(lv, zid).route_json).steps[0].status === 'skipped', '每日對帳寫回略過');
  ok(decide(lv, 'DZY903', zid, 'approve').data.status === 'handling', '下一關簽完就過');
  ok(lv.sb.apvDigest_().count === 0 || typeof lv.sb.apvDigest_().text === 'string', '每日卡關彙整可跑');
}
// ===== 10. 卡關彙整用中文職稱 =====
{
  const app = freshApp({ on: '1' });
  send(app, 'DZY902', 800);
  app.now += 80 * 3600 * 1000;
  ok(/個人代墊｜區經理（測試巳）｜3天/.test(app.sb.apvDigest_().text), '卡關彙整顯示「區經理」，不是代碼', app.sb.apvDigest_());
}
done();
