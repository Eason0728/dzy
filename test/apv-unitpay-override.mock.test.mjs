// node test/apv-unitpay-override.mock.test.mjs —— 單位請款固定三關：改派的人每次重驗資格、沒簽過的人不留看單權（2026-12-23；docs/approvals/spec.md 18.1「改派」）
//   A 改派後，被改派的人不再是這一關的合格人選 → 改派失效，回這一關原本的規則找人；仍合格的改派照常有效（含 exception 時的改派）。
//   B 曾被改派、但沒有真的簽過的人，換人簽完後不再看得到單與附件。
//   C 其他路線（個人代墊、開關關的單位請款）的改派行為不變。
// ⚠ 姓名、編號全是假資料；dzy 是 public repo。
'use strict';
import { freshApp, peopleWith, J, eq, counter, post, send, decide, formRow, eventsOf, rowsOf } from './fixtures/apv-adv-harness.mjs';

const T = counter();
const ok = T.ok;
// 甲＝DZY929、乙＝DZY928：都是財務部同仁、沒有匯款清單權限，負責 mala-gf 的會計。DZY940＝同品牌第二位營運總監。DZY912＝第二位財務部主管（預設拿掉）
const JIA = 'DZY929', YI = 'DZY928', SENDER = 'DZY901', ODIR = 'DZY903', FIN = 'DZY904';
const ADD = [[JIA, '測試箕', 'staff', 'dzy-hq', 'fin', 'hs'], [YI, '測試尾', 'staff', 'dzy-hq', 'fin', 'hs'], ['DZY940', '測試斗', 'staff', 'mala-hq', '', 'odir']];

function setAcct(app, unit, emps) {
  const cur = rowsOf(app, 'apv_accountants').find((r) => r.unit === unit);
  app.now += 1000;
  const r = post(app, 'admin', 'apvAcctSave', { unit, emps, expected_updated_at: cur ? Number(cur.updated_at) : 0 });
  if (!r.ok) throw new Error('設會計失敗 ' + J(r));
}
function mk(chg, sw) {
  const app = freshApp({ people: peopleWith(Object.assign({ DZY912: null }, chg), ADD), v2: '1', on: '1' });
  app.props.APV_UNITPAY_V2_ON = sw === undefined ? '1' : sw;
  setAcct(app, 'mala-gf', [JIA, YI]);
  return app;
}
const must = (r, what) => { if (!r.ok) throw new Error(what + ' ' + J(r)); return r; };
const upBody = { pay_date: '2026-12-25', category: 'repair', amount: 8600, desc: '測試維修', vendor_name: '範例冷凍行' };
const st = (r) => (r.data ? r.data.status : r.error);
const form = (app, id) => post(app, 'admin', 'apvGet', { id }).data.form;
const cands = (app, id) => { const g = form(app, id); return g.step === null ? [] : g.route.steps[g.step].candidates.map((x) => x.emp); };
const reassign = (app, id, to) => { const g = form(app, id); return post(app, 'DZY911', 'apvReassign', { id, rev: g.rev, step: g.step, to, reason: '測試改派' }); };
const staffSet = (app, emp, key, val) => { const r = app.sheets.staff._data.find((x) => x[app.sb.STF_COL.emp_no] === emp); r[app.sb.STF_COL[key]] = val; };
const setTitle = (app, emp, title) => staffSet(app, emp, 'title', title);
const lostN = (app, id) => eventsOf(app, id).filter((e) => e.action === 'skip' && /改派的人目前不能簽/.test(e.note)).length;
/** 送一張、由 signers 依序核准，停在要測的那一關 */
function at(app, signers, sender) {
  const id = must(send(app, sender || SENDER, 8600, { type: 'unitpay', body: upBody }), '送單').data.id;
  (signers || []).forEach((e) => must(decide(app, e, id, 'approve'), e + ' 核准'));
  return id;
}
/** 這個人對這張單的四種權限：明細、檔案資料、附件內容、待我辦 */
function access(app, emp, id) {
  const fid = JSON.parse(rowsOf(app, 'apv_revisions').find((r) => r.form_id === id).files_json)[0];
  return [post(app, emp, 'apvGet', { id }).ok, post(app, emp, 'apvFileMeta', { id: fid }).ok, app.sb.apvFileCanRead_(app.tok[emp], fid).ok,
    post(app, emp, 'apvTodo', {}).data.sign.some((f) => f.id === id)].map((x) => (x ? 1 : 0)).join('');
}
const NONE = '0000', ALL = '1111', VIEW = '1110';
/** 改派後仍有效：名單只剩他、排程重算也不會動、沒有失效事件、簽得下去 */
function holds(app, id, to, label) {
  const g = form(app, id), step = g.step;
  const rec = app.sb.apvReconcile_();
  const good = eq(cands(app, id), [to]) && rec.skipped === 0 && form(app, id).step === step && lostN(app, id) === 0 && access(app, to, id) === ALL;
  const d = decide(app, to, id, 'approve');
  ok(good && d.ok && JSON.parse(formRow(app, id).route_json).steps[step].by === to, label, [g.route.steps[step], rec, d]);
}

// ---- A1 重現：會計關改派給甲 → 單位會計名單只剩乙 ----
{
  const app = mk();
  const id = at(app, [ODIR]);
  ok(reassign(app, id, JIA).ok && access(app, JIA, id) === ALL && access(app, YI, id) === NONE, 'A1 改派給甲：只有甲看得到、能簽');
  setAcct(app, 'mala-gf', [YI]);
  ok(access(app, JIA, id) === NONE, 'A1 名單拿掉甲：甲看不到單、讀不到附件、待我辦沒有', access(app, JIA, id));
  ok(access(app, YI, id) === ALL && eq(cands(app, id), [YI]), 'A1 乙看得到單與附件、待我辦有', cands(app, id));
  const g = form(app, id);
  const d = post(app, JIA, 'apvDecide', { id, rev: g.rev, step: 1, decision: 'approve' }), d2 = decide(app, JIA, id, 'approve'), d3 = decide(app, JIA, id, 'reject', '測試');
  ok(!d.ok && d2.error === 'not_found' && d3.error === 'not_found', 'A1 甲核准、退回都被拒', [d, d2, d3]);
  ok(decide(app, YI, id, 'approve').ok && eq(cands(app, id), [FIN]), 'A1 乙簽得下去，接著到財務部主管');
  ok(lostN(app, id) === 1 && eventsOf(app, id).some((e) => /單位會計 改派的人目前不能簽（離職、停用或已不是這一關的合格簽核人）/.test(e.note)), 'A1 改派失效有事件、只記一次', eventsOf(app, id).map((e) => e.note));
  ok(!eventsOf(app, id).some((e) => e.actor === JIA), 'A1 甲沒有留下任何簽核事件');
}
// ---- A2 合法的改派照常有效 ----
{
  let app = mk(), id = at(app, [ODIR]); reassign(app, id, JIA);
  holds(app, id, JIA, 'A2 會計關改派給名單內的會計：有效');
  app = mk(); id = at(app, [ODIR]); reassign(app, id, JIA); setAcct(app, 'mala-gf', [JIA]);
  holds(app, id, JIA, 'A2 名單換過、甲還在名單內：有效');
  app = mk(); id = at(app, [ODIR]); reassign(app, id, FIN); setAcct(app, 'mala-gf', []);
  holds(app, id, FIN, 'A2 會計關改派給財務部主管：會計名單怎麼換都有效');
  ok(form(app, id).status === 'handling', 'A2 財務部主管簽一次兩關都算（照舊）');
  ['DZY940', 'DZY905', FIN, 'DZY906'].forEach((to) => { app = mk(); id = at(app); must(reassign(app, id, to), '改派'); holds(app, id, to, 'A2 主管關改派給 ' + to + '（另一位總監／執行長／總經理／董事長）：有效'); });
  ['DZY912', 'DZY905', 'DZY906'].forEach((to) => {
    app = mk({ DZY912: ['dzy-hq', 'fin', 'hm'] }); id = at(app, [ODIR, YI]); must(reassign(app, id, to), '改派');
    holds(app, id, to, 'A2 財務關改派給 ' + to + '（另一位財務部主管／執行長／董事長）：有效');
  });
  app = mk(); id = at(app, [ODIR]); reassign(app, id, JIA); staffSet(app, SENDER, 'unit', 'mzt-gf'); staffSet(app, SENDER, 'brand', 'mzt');
  holds(app, id, JIA, 'A2 送件人調到別的單位：照送出時單位的會計，改派有效');
}
// ---- A3 改派的人停用後恢復 ----
{
  const app = mk();
  let id = at(app, [ODIR]); reassign(app, id, JIA);
  staffSet(app, JIA, 'status', 'disabled');
  ok(eq(cands(app, id), [YI]), 'A3 停用中：回到名單上有效的會計');
  staffSet(app, JIA, 'status', 'active');
  holds(app, id, JIA, 'A3 還沒有人動這張單就恢復、仍在名單內：改派照舊有效');
  id = at(app, [ODIR]); reassign(app, id, JIA);
  staffSet(app, JIA, 'status', 'disabled'); app.sb.apvReconcile_(); staffSet(app, JIA, 'status', 'active');
  ok(lostN(app, id) === 1 && eq(cands(app, id).sort(), [YI, JIA]), 'A3 失效已寫回才恢復：改派不會復活，甲跟乙一樣是名單內的會計', cands(app, id));
}
// ---- A4 全部會計移除 ＝ 略過，直接到財務部主管 ----
{
  const app = mk(), id = at(app, [ODIR]); reassign(app, id, JIA);
  setAcct(app, 'mala-gf', []);
  const g = form(app, id);
  ok(g.status === 'signing' && g.route.steps[g.step].role === 'fin_head' && eq(cands(app, id), [FIN]) && access(app, JIA, id) === NONE, 'A4 會計全部移除：直接到財務部主管，甲看不到', g.route.steps);
  ok(st(decide(app, FIN, id, 'approve')) === 'handling' && eventsOf(app, id).some((e) => /沒有有效的會計，這一關略過/.test(e.note)), 'A4 財務部主管簽完進待出帳，略過有事件');
}
// ---- A5 會計關改派給財務部主管，他後來不是財務部主管 ----
{
  const app = mk({ DZY912: ['dzy-hq', 'fin', 'hm'] }), id = at(app, [ODIR]); must(reassign(app, id, 'DZY912'), '改派');
  setTitle(app, 'DZY912', 'hs');
  ok(eq(cands(app, id).sort(), [YI, JIA]) && access(app, 'DZY912', id) === NONE, 'A5 不再是財務部主管：回到單位會計', cands(app, id));
}
// ---- A6 送件人不能自核 ----
{
  const app = mk(), id = at(app, [ODIR]);
  ok(reassign(app, id, SENDER).error === 'bad_request', 'A6 不能改派給送件人');
  // 送件人是總經理（兼財務部主管）：會計關改派名單不含他；就算資料被寫成改派給他也簽不到
  setAcct(app, 'dzy-hq', [YI]);
  const id2 = at(app, ['DZY905'], FIN);
  ok(reassign(app, id2, FIN).error === 'bad_request', 'A6 送件人是財務部主管：會計關也不能改派給他自己');
  const h = app.sheets.apv_forms._data[0], row = app.sheets.apv_forms._data.find((r) => r[h.indexOf('id')] === id2), col = h.indexOf('route_json');
  const rt = JSON.parse(row[col]); rt.steps[1].override = { to: FIN, by: 'DZY911', reason: '測試', rev: 1, at: 1 }; row[col] = J(rt);
  ok(eq(cands(app, id2), [YI]) && !decide(app, FIN, id2, 'approve').ok && decide(app, YI, id2, 'approve').ok, 'A6 改派對象就是送件人：不算數，不能自核，由會計簽');
}
// ---- A7 主管關：改派的總監調走、執行長換人 ----
{
  let app = mk(), id = at(app); must(reassign(app, id, 'DZY940'), '改派');
  staffSet(app, 'DZY940', 'unit', 'mzt-hq'); staffSet(app, 'DZY940', 'brand', 'mzt');
  ok(access(app, 'DZY940', id) === NONE && eq(cands(app, id), [ODIR]) && access(app, ODIR, id) === ALL, 'A7 改派的總監調到別的品牌：他看不到，回到這個品牌現任的總監', cands(app, id));
  ok(decide(app, 'DZY940', id, 'approve').error === 'not_found' && st(decide(app, ODIR, id, 'approve')) === 'signing' && lostN(app, id) === 1, 'A7 調走的總監核准被拒、現任總監簽得下去、有事件');
  app = mk({ DZY903: null }); id = at(app, [], SENDER); must(reassign(app, id, 'DZY905'), '改派');
  setTitle(app, 'DZY905', 'hs'); setTitle(app, 'DZY940', 'hs');
  ok(eq(cands(app, id), [FIN]) && access(app, 'DZY905', id) === NONE, 'A7 改派給執行長後他卸任、總監也空缺：依原規則往上到總經理', form(app, id).route.steps);
}
// 主管關、財務關空缺往上之後才改派：失效時從這一關最原本的人開始找，不是從往上後的那一級
{
  let app = mk({ DZY903: null }); staffSet(app, 'DZY940', 'status', 'disabled');
  let id = at(app); must(reassign(app, id, FIN), '改派');
  staffSet(app, 'DZY940', 'status', 'active'); setTitle(app, FIN, 'hs');
  ok(eq(cands(app, id), ['DZY940']), 'A7 總監空缺→執行長→改派總經理，之後總監到任、總經理卸任：回到總監', form(app, id).route.steps);
  app = mk(); staffSet(app, FIN, 'status', 'disabled');
  id = at(app, [ODIR, YI]); must(reassign(app, id, 'DZY906'), '改派');
  staffSet(app, FIN, 'status', 'active'); setTitle(app, 'DZY906', 'hs');
  ok(eq(cands(app, id), [FIN]) && form(app, id).route.steps.slice(-1)[0].role === 'fin_head', 'A8 財務部主管空缺→執行長→改派董事長，之後財務部主管到任、董事長卸任：回到財務部主管', form(app, id).route.steps);
}
// ---- A8 財務關：改派的人不再合格 → 回到財務部主管 ----
{
  const two = { DZY912: ['dzy-hq', 'fin', 'hm'] };
  let app = mk(two), id = at(app, [ODIR, YI]); must(reassign(app, id, 'DZY912'), '改派');
  setTitle(app, 'DZY912', 'hs');
  let g = form(app, id);
  ok(eq(cands(app, id), [FIN]) && g.route.steps[g.step].role === 'fin_head' && access(app, 'DZY912', id) === NONE, 'A8 改派的財務部主管卸任：回到現任財務部主管（不是往上找執行長）', g.route.steps);
  ok(!decide(app, 'DZY912', id, 'approve').ok && st(decide(app, FIN, id, 'approve')) === 'handling' && lostN(app, id) === 1, 'A8 卸任的人核准被拒、現任簽完進待出帳、有事件');
  app = mk(); id = at(app, [ODIR, YI]); must(reassign(app, id, 'DZY905'), '改派'); setTitle(app, 'DZY905', 'hs');
  ok(eq(cands(app, id), [FIN]) && access(app, 'DZY905', id) === NONE, 'A8 改派給執行長後他卸任：回到財務部主管');
  app = mk(two); id = at(app, [ODIR, YI]); must(reassign(app, id, 'DZY912'), '改派'); staffSet(app, 'DZY912', 'status', 'disabled');
  ok(eq(cands(app, id), [FIN]), 'A8 改派的財務部主管停用：同樣回到現任財務部主管');
}
// ---- A9 exception 時的改派範圍比較寬（整串），改派成立後不能馬上失效 ----
{
  const off = { status: 'unclaimed' };
  let app = mk({ DZY905: ['dzy-hq', 'mgmt', 'ceo', off], DZY904: null }), id = at(app, [], 'DZY906');
  setAcct(app, 'dzy-hq', [YI]);
  ok(form(app, id).status === 'exception', 'A9 主管關整串沒人：exception');
  staffSet(app, 'DZY905', 'status', 'active');
  must(reassign(app, id, 'DZY905'), '改派');
  ok(JSON.parse(formRow(app, id).route_json).steps[2].role === 'chair', 'A9 停在最高那一關（董事長），改派給較低的執行長');
  holds(app, id, 'DZY905', 'A9 主管關 exception 時改派給執行長：有效');
  // 財務關 exception
  app = mk(); id = at(app, [ODIR, YI]);
  [FIN, 'DZY905', 'DZY906'].forEach((e) => staffSet(app, e, 'status', 'disabled')); app.sb.apvReconcile_();
  ok(form(app, id).status === 'exception', 'A9 財務關整串沒人：exception');
  staffSet(app, FIN, 'status', 'active'); app.sheets.staff._data.find((x) => x[app.sb.STF_COL.emp_no] === FIN)[26] = '';   // 不再兼任財務部主管，只剩總經理
  must(reassign(app, id, FIN), '改派');
  holds(app, id, FIN, 'A9 財務關 exception 時改派給總經理：有效');
  // exception 改派的人之後不再合格 → 重新找人；仍沒人＝回 exception，人資看得到
  app = mk({ DZY905: ['dzy-hq', 'mgmt', 'ceo', off], DZY904: null }); id = at(app, [], 'DZY906'); staffSet(app, 'DZY905', 'status', 'active');
  must(reassign(app, id, 'DZY905'), '改派'); setTitle(app, 'DZY905', 'hs');
  ok(form(app, id).status === 'exception' && access(app, 'DZY905', id) === NONE && post(app, 'DZY911', 'apvTodo', {}).data.exception.some((f) => f.id === id), 'A9 改派的人卸任、整串又沒人：回到 exception，人資待辦看得到');
  // 一般改派不帶標記（資料形狀不變）
  app = mk(); id = at(app, [ODIR]); reassign(app, id, JIA);
  ok(eq(Object.keys(JSON.parse(formRow(app, id).route_json).steps[1].override), ['to', 'by', 'reason', 'rev', 'at']), 'A9 簽核中的改派：override 欄位跟原本一樣');
}

// ---- B 沒真的簽過，就不因為「曾被改派」看得到 ----
{
  const app = mk();
  let id = at(app, [ODIR]); reassign(app, id, JIA);
  staffSet(app, JIA, 'status', 'disabled');
  ok(decide(app, YI, id, 'approve').ok, 'B1 甲停用，乙接手簽完會計關');
  staffSet(app, JIA, 'status', 'active'); setAcct(app, 'mala-gf', [YI]);
  ok(access(app, JIA, id) === NONE && decide(app, JIA, id, 'approve').error === 'not_found', 'B1 恢復甲、名單只留乙：甲看不到單、讀不到附件', access(app, JIA, id));
  ok(access(app, YI, id) === VIEW, 'B1 乙實際簽過：輪到下一關後仍看得到單與附件');
  ok(decide(app, FIN, id, 'reject', '測試退回').ok && access(app, JIA, id) === NONE && access(app, YI, id) === VIEW, 'B1 財務部主管退回後：甲仍看不到、乙仍看得到（待出帳起是承辦部門財務部全員看得到，那是原本規則）');
  // 改派後還沒簽，送件人撤回／人資作廢
  id = at(app, [ODIR]); setAcct(app, 'mala-gf', [JIA, YI]); reassign(app, id, JIA);
  const g = form(app, id); must(post(app, 'DZY911', 'apvVoid', { id, rev: g.rev, step: g.step, reason: '測試作廢' }), '作廢');
  ok(access(app, JIA, id) === NONE, 'B2 甲還沒簽就作廢：甲不再看得到');
  ok(eq(form(app, id).route.steps[1].candidates.map((x) => x.emp), [JIA]), 'B2 作廢的單：那一關顯示改派的人');
  setAcct(app, 'mala-gf', [YI]);
  ok(eq(form(app, id).route.steps[1].candidates, []), 'B2 作廢後甲不在名單內：畫面不再把他列成能簽的人');
  setAcct(app, 'mala-gf', [JIA, YI]);
  // 改派再改派
  id = at(app, [ODIR]); reassign(app, id, JIA); reassign(app, id, YI);
  ok(access(app, JIA, id) === NONE && access(app, YI, id) === ALL, 'B2 改派給甲再改派給乙：只有乙看得到');
}
{
  const app = mk();
  let id = at(app, [ODIR]); reassign(app, id, JIA); must(decide(app, JIA, id, 'approve'), '甲核准');
  setAcct(app, 'mala-gf', [YI]);
  ok(access(app, JIA, id) === VIEW && access(app, YI, id) === NONE, 'B3 甲真的簽過：之後不在名單內仍看得到單與附件');
  setAcct(app, 'mala-gf', [JIA, YI]);
  id = at(app, [ODIR]); reassign(app, id, JIA); must(decide(app, JIA, id, 'reject', '測試退回'), '甲退回');
  setAcct(app, 'mala-gf', [YI]);
  ok(access(app, JIA, id) === VIEW, 'B3 甲退回過：仍看得到');
}

// ---- C 其他路線的改派行為不變（這次只改固定三關；以下是現況，不是新規則） ----
{
  const run = (type, sw) => {
    const app = mk({}, sw);
    const id = must(send(app, SENDER, 800, type === 'unitpay' ? { type, body: Object.assign({}, upBody, { amount: 800 }) } : { type }), '送單').data.id;
    must(reassign(app, id, 'DZY905'), '改派');
    setTitle(app, 'DZY905', 'hs');
    const still = eq(cands(app, id), ['DZY905']) && access(app, 'DZY905', id) === ALL;
    staffSet(app, 'DZY905', 'status', 'disabled'); app.sb.apvReconcile_(); staffSet(app, 'DZY905', 'status', 'active');
    return [still, access(app, 'DZY905', id), JSON.parse(formRow(app, id).route_json).unitpay === undefined];
  };
  ok(eq(run('advance'), [true, VIEW, true]), 'C 個人代墊（核決表）：改派與看單照原本', run('advance'));
  ok(eq(run('unitpay', '0'), [true, VIEW, true]), 'C 開關關的單位請款（舊路線）：改派與看單照原本', run('unitpay', '0'));
  const app = mk({}, '0'), id = must(send(app, SENDER, 800, { type: 'unitpay', body: Object.assign({}, upBody, { amount: 800 }) }), '送單').data.id;
  ['DZY902', ODIR, 'DZY940', 'DZY905', FIN, 'DZY906'].forEach((e) => staffSet(app, e, 'status', 'disabled')); app.sb.apvReconcile_();
  const was = form(app, id).status; staffSet(app, FIN, 'status', 'active'); must(reassign(app, id, FIN), '改派');
  const ov = JSON.parse(formRow(app, id).route_json).steps.find((x) => x.override).override;
  ok(was === 'exception' && eq(Object.keys(ov), ['to', 'by', 'reason', 'rev', 'at']), 'C 舊路線 exception 時改派：override 欄位跟原本一樣', ov);
}
T.done();
