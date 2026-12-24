// node test/apv-unitpay-lapse-dup.mock.test.mjs —— 單位請款固定三關：改派失效補出來的那一關，不因「前一關簽的人剛好也在名單」自動完成（2026-12-25；spec.md 18.1、19）
//   缺口（修之前）：第 2、3 關改派給 X、等 X 簽的時候，名單換成「前一關簽過的人 H」、X 不再合格 → 改派失效、補一關 → 因為 H 在名單裡自動完成，H 一次都沒按。
//   同一張單沒改派過時，停在那一關等人簽、後來名單才加 H，不會自動通過（spec 18.1「已經停在某一關等人簽時…」），H 要自己按。修完兩者一樣。
//   沒碰到缺口的情形（剛走到這一關的相鄰同一人、補的那一關沒人略過後的下一關、改派給財務部主管簽一次兩關）照舊。
// ⚠ 姓名、編號全是假資料；dzy 是 public repo。
'use strict';
import { freshApp, peopleWith, J, eq, counter, post, send, decide, formRow, eventsOf, rowsOf } from './fixtures/apv-adv-harness.mjs';

const T = counter();
const ok = T.ok;
// 甲 DZY929、乙 DZY928：財務部會計。總經理 DZY904＝FIN（兼任財務部主管）。執行長 DZY905 送總部的單 → 第 1 關總經理、第 3 關也是總經理（spec 18.1「不相鄰不合併」的例子）
const JIA = 'DZY929', YI = 'DZY928', SENDER = 'DZY901', ODIR = 'DZY903', FIN = 'DZY904', CEO = 'DZY905';
const ADD = [[JIA, '測試箕', 'staff', 'dzy-hq', 'fin', 'hs'], [YI, '測試尾', 'staff', 'dzy-hq', 'fin', 'hs']];
function setAcct(app, unit, emps) {
  const cur = rowsOf(app, 'apv_accountants').find((r) => r.unit === unit);
  app.now += 1000;
  const r = post(app, 'admin', 'apvAcctSave', { unit, emps, expected_updated_at: cur ? Number(cur.updated_at) : 0 });
  if (!r.ok) throw new Error('設會計失敗 ' + J(r));
}
const must = (r, what) => { if (!r.ok) throw new Error(what + ' ' + J(r)); return r; };
const mk = (chg) => { const app = freshApp({ people: peopleWith(Object.assign({ DZY912: null }, chg || {}), ADD), v2: '1', on: '1' }); app.props.APV_UNITPAY_V2_ON = '1'; return app; };
const upBody = { pay_date: '2026-12-25', category: 'repair', amount: 8600, desc: '測試維修', vendor_name: '範例冷凍行' };
const form = (app, id) => post(app, 'admin', 'apvGet', { id }).data.form;
const cands = (app, id) => { const g = form(app, id); return g.step === null ? [] : g.route.steps[g.step].candidates.map((x) => x.emp).sort(); };
const reassign = (app, id, to) => { const g = form(app, id); return post(app, 'DZY911', 'apvReassign', { id, rev: g.rev, step: g.step, to, reason: '測試改派' }); };
const setTitle = (app, emp, title) => { app.sheets.staff._data.find((x) => x[app.sb.STF_COL.emp_no] === emp)[app.sb.STF_COL.title] = title; };
const sendUp = (app, who) => must(send(app, who, 8600, { type: 'unitpay', body: upBody }), '送單').data.id;
const steps = (app, id) => JSON.parse(formRow(app, id).route_json).steps;
const dupN = (app, id) => steps(app, id).filter((s) => s.dup).length;
const approvers = (app, id) => eventsOf(app, id).filter((e) => e.action === 'approve').map((e) => e.actor);
/** 狀態摘要（先跑一次每日對帳，把重算結果寫回單子）：單子狀態、目前那關的 gate／role、能簽的人、自動完成幾關、誰按過核准 */
const sum = (app, id) => { app.sb.apvReconcile_(); const g = form(app, id), s = g.step === null ? {} : g.route.steps[g.step]; return [g.status, s.gate || '', s.role || '', cands(app, id), dupN(app, id), approvers(app, id)]; };

// ---- D1 第 2 關（單位會計）：改派給甲，名單換成只剩第 1 關簽過的總經理 ----
const d1 = (withOv) => {
  const app = mk(); setAcct(app, 'dzy-hq', [YI, JIA]);
  const id = sendUp(app, CEO); must(decide(app, FIN, id, 'approve'), '總經理簽第 1 關');
  if (withOv) must(reassign(app, id, JIA), '改派給甲');
  setAcct(app, 'dzy-hq', [FIN]);
  return { app, id };
};
{
  const a = d1(true), b = d1(false);
  const sa = sum(a.app, a.id), sb = sum(b.app, b.id);
  ok(sa[0] === 'signing' && sa[1] === 'unit_acct' && eq(sa[3], [FIN]) && sa[4] === 0, 'D1 改派失效補的會計關：停下來等總經理自己按，不自動完成', [sa, steps(a.app, a.id)]);
  ok(eq(sa, sb), 'D1 與沒改派過的同一張單一樣（停在會計關等總經理）', [sa, sb]);
  ok(eq(sum(a.app, a.id), sa), 'D1 每日對帳再跑一次也不會讓它自動通過', sum(a.app, a.id));
  ok(eventsOf(a.app, a.id).filter((e) => e.action === 'skip' && /改派的人目前不能簽/.test(e.note)).length === 1, 'D1 改派失效有事件、只記一次', eventsOf(a.app, a.id).map((e) => e.note));
  ok(decide(a.app, JIA, a.id, 'approve').error === 'not_found', 'D1 失效的甲仍簽不到');
  const da = decide(a.app, FIN, a.id, 'approve'), db = decide(b.app, FIN, b.id, 'approve');
  ok(da.ok && db.ok, 'D1 總經理按得下會計關', [da, db]);
  const fa = sum(a.app, a.id), fb = sum(b.app, b.id);
  ok(fa[0] === 'handling' && eq(fa[5], [FIN, FIN, FIN]) && fa[4] === 1 && eq(fa, fb), 'D1 總經理按了會計關後，第 3 關照原規則相鄰同一人自動完成；兩張一樣', [fa, fb]);
}
// ---- D2 第 3 關（財務部主管）：改派給另一位財務部主管，他卸任、第 2 關簽過的乙升任財務部主管 ----
const d2 = (withOv) => {
  const app = mk({ DZY912: ['dzy-hq', 'fin', 'hm'] }); setAcct(app, 'mala-gf', [YI, JIA]);
  const id = sendUp(app, SENDER); must(decide(app, ODIR, id, 'approve'), '總監簽'); must(decide(app, YI, id, 'approve'), '乙簽會計關');
  if (withOv) must(reassign(app, id, 'DZY912'), '改派');
  setTitle(app, 'DZY912', 'hs'); setTitle(app, YI, 'hm');
  return { app, id };
};
{
  const a = d2(true), b = d2(false);
  const sa = sum(a.app, a.id), sb = sum(b.app, b.id);
  ok(sa[0] === 'signing' && sa[2] === 'fin_head' && sa[3].indexOf(YI) !== -1 && sa[4] === 0, 'D2 改派失效補的財務部主管關：乙也在名單，但不自動完成', [sa, steps(a.app, a.id)]);
  ok(eq(sa, sb), 'D2 與沒改派過的同一張單一樣', [sa, sb]);
}
// ---- 沒碰到缺口的情形照舊 ----
{
  // E1 剛走到第 2 關、前一關簽的人就在會計名單：照舊自動完成（相鄰同一人簽一次）
  let app = mk(); setAcct(app, 'dzy-hq', [FIN]);
  let id = sendUp(app, CEO); must(decide(app, FIN, id, 'approve'), '總經理簽');
  ok(form(app, id).status === 'handling' && dupN(app, id) === 2 && eq(approvers(app, id), [FIN, FIN, FIN]), 'E1 總經理本來就是會計：簽一次三關完成（照舊）', sum(app, id));
  // E2 改派失效、補的會計關沒人（名單清空）→ 略過，第 1、3 關相鄰同一人：照舊自動完成，與沒改派過一樣
  const e2 = (withOv) => { const a = mk(); setAcct(a, 'dzy-hq', [YI, JIA]); const i = sendUp(a, CEO); must(decide(a, FIN, i, 'approve'), '總經理簽'); if (withOv) must(reassign(a, i, JIA), '改派'); setAcct(a, 'dzy-hq', []); return sum(a, i); };
  const x = e2(true), y = e2(false);
  ok(x[0] === 'handling' && x[4] === 1 && eq(x, y), 'E2 補的會計關沒人略過：財務部主管關照舊自動完成，與沒改派過一樣', [x, y]);
  // E3 會計關改派給財務部主管：他簽一次兩關都算（照舊）
  app = mk(); setAcct(app, 'mala-gf', [YI]); id = sendUp(app, SENDER); must(decide(app, ODIR, id, 'approve'), '總監簽');
  must(reassign(app, id, FIN), '改派'); must(decide(app, FIN, id, 'approve'), '財務部主管簽');
  ok(form(app, id).status === 'handling' && dupN(app, id) === 1, 'E3 會計關改派給財務部主管：簽一次兩關都算（照舊）', sum(app, id));
  // E4 改派仍有效：不受影響，改派的人簽完照常往下
  app = mk(); setAcct(app, 'dzy-hq', [YI, JIA]); id = sendUp(app, CEO); must(decide(app, FIN, id, 'approve'), '總經理簽'); must(reassign(app, id, JIA), '改派');
  ok(eq(cands(app, id), [JIA]) && decide(app, JIA, id, 'approve').ok && eq(cands(app, id), [FIN]) && form(app, id).status === 'signing', 'E4 改派有效：甲簽完到財務部主管（不相鄰不合併，照舊）', sum(app, id));
}
T.done();
