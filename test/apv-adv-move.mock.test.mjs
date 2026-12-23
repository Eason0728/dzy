// node test/apv-adv-move.mock.test.mjs —— 個人代墊核決表：送件人送出後調動，未簽的關仍由「送出當時單位／部門」的現任簽核人簽；核決權限頁 adv 只給管理者（docs/approvals/adv-matrix.md 1.4、第 4 節）
// 對改版前的程式跑（應該要紅）：APV_GS_DIR=<舊的 apps-script/platform> node test/apv-adv-move.mock.test.mjs
// ⚠ 姓名、編號全是假資料；dzy 是 public repo。
'use strict';
import * as H from './fixtures/apv-adv-harness.mjs';
import { freshApp, peopleWith, J, eq, counter, post, send, formRow, eventsOf } from './fixtures/apv-adv-harness.mjs';

const { ok, done } = counter();
/** 失敗的回應也給空 data：對舊程式跑時才會整份跑完、逐項顯示紅字 */
const soft = (fn) => (...a) => Object.assign({ data: {} }, fn(...a));
const decide = soft(H.decide), resubmit = soft(H.resubmit);
/** 墨竹亭兩家店各劃一區：mzt-gf→DZY925（原名單的區經理）、mzt-js→DZY936（多加的）；DZY937＝總部裡圖上沒有的職稱（走現行級距，單位主管看部門） */
const ADD = [['DZY936', '測試奎', 'staff', 'mzt-hq', '', 'osv'], ['DZY937', '測試婁', 'staff', 'dzy-hq', 'training', 'ft']];
function make(o) {
  const x = Object.assign({ on: '1', dir: process.env.APV_GS_DIR }, o);
  x.people = x.people || peopleWith({}, ADD);
  const app = freshApp(x);
  app.ppl = x.people;
  if (x.mztRegions !== false) app.sheets.regions._data.push(['r-mzt-a', '墨竹亭一區', 'mzt', 'mzt-gf', 'DZY925', 'TRUE', '', ''], ['r-mzt-b', '墨竹亭二區', 'mzt', 'mzt-js', 'DZY936', 'TRUE', '', '']);
  return app;
}
const staffRow = (app, emp) => app.sheets.staff._data.find((x) => x[app.sb.STF_COL.emp_no] === emp);
/** 調動：改人員表 */
function move(app, emp, unit, dept, title) { const C = app.sb.STF_COL, r = staffRow(app, emp); r[C.unit] = unit; r[C.dept] = dept; r[C.title] = title; }
const setStatus = (app, emp, s) => { staffRow(app, emp)[app.sb.STF_COL.status] = s; };
const form = (app, id) => post(app, 'admin', 'apvGet', { id }).data.form;
const cands = (app, id) => form(app, id).route.steps.map((s) => (s.status === 'pending' ? (s.candidates || []).map((p) => p.emp).join('|') : s.status)).join(' > ');
const inTodo = (app, who, id) => (post(app, who, 'apvTodo').data.sign || []).some((f) => f.id === id);
/** 用 apvGet 看得到的人（人資一向看得到全部，不列） */
const seers = (app, id) => app.ppl.map((p) => p[0]).filter((e) => e !== 'DZY911' && post(app, e, 'apvGet', { id }).ok).sort();
const reassign = (app, id, to) => { const f = form(app, id); return post(app, 'DZY911', 'apvReassign', { id, rev: f.rev, step: f.step, to, reason: '測試改派' }); };

// ===== 1. 調動矩陣：送出 → 調動 → 每日對帳 → 誰看得到、誰能簽、簽得完 =====
// [名稱, 送件人, 金額, 調去 [單位,部門,職稱], 每一關該由誰簽（送出時單位的人）, 新單位會冒出來的人（都不能看、不能簽）]
const MATRIX = [
  ['A→B 品牌（小辛辣店長 → 墨竹亭店長）', 'DZY902', 5000, ['mzt-gf', '', 'sm'], ['DZY916', 'DZY903'], ['DZY925', 'DZY924']],
  ['B→A 品牌（墨竹亭店長 → 小辛辣店長）', 'DZY913', 5000, ['mala-gf', '', 'sm'], ['DZY925', 'DZY924'], ['DZY916', 'DZY903']],
  ['同品牌換店（兩店不同區）', 'DZY913', 2000, ['mzt-js', '', 'sm'], ['DZY925'], ['DZY936']],
  ['訓練部 → 工程部', 'DZY914', 3000, ['dzy-hq', 'eng', 'hs'], ['DZY915'], ['DZY921']],
  ['工程部 → 訓練部', 'DZY917', 3000, ['dzy-hq', 'training', 'hs'], ['DZY921'], ['DZY915']],
  ['總部走現行級距的同仁換部門（看 matrix.dept）', 'DZY937', 800, ['dzy-hq', 'eng', 'ft'], ['DZY915'], ['DZY921']],
  ['店長 → 總部', 'DZY902', 5000, ['dzy-hq', 'eng', 'hs'], ['DZY916', 'DZY903'], ['DZY921']],
  ['店長 → 區經理（別品牌）', 'DZY902', 5000, ['mzt-gf', '', 'am'], ['DZY916', 'DZY903'], ['DZY925', 'DZY924']],
  ['店長 → 區督導（同品牌辦公室）：關卡維持送出時的店長表', 'DZY902', 2000, ['mala-hq', '', 'osv'], ['DZY916'], ['DZY903']],
  ['督導換品牌辦公室', 'DZY916', 3000, ['mzt-hq', '', 'osv'], ['DZY903'], ['DZY924']],
  ['走現行級距的正職換品牌', 'DZY901', 800, ['mzt-gf', '', 'ft'], ['DZY902'], ['DZY913', 'DZY925']]
];
MATRIX.forEach(([name, emp, amt, to, olds, news]) => {
  const app = make();
  const s = send(app, emp, amt), id = s.data.id;
  const before = s.data.route.steps.map((x) => x.role + '/' + x.scope), row = J(s.data.route.row);
  ok(cands(app, id) === olds.join(' > '), `${name}：調動前 ${olds.join(' > ')}`, cands(app, id));
  move(app, emp, ...to);
  ok(cands(app, id) === olds.join(' > '), '　調動後每一關仍是送出時單位的人', cands(app, id));
  ok(eq(seers(app, id), [emp, olds[0]].sort()), '　看得到的人＝送件人＋輪到的那位', seers(app, id));
  ok(news.every((w) => !inTodo(app, w, id) && decide(app, w, id, 'approve').error === 'not_found' && decide(app, w, id, 'reject', 'x').error === 'not_found'), '　新單位主管：待辦沒有、不能核准也不能退回', news.map((w) => [w, inTodo(app, w, id)]));
  ok(decide(app, emp, id, 'approve').error === 'forbidden' && !inTodo(app, emp, id), '　送件人自己不能簽');
  ok(app.sb.apvReconcile_().skipped === 0 && formRow(app, id).status === 'signing', '　每日對帳不會因為調動寫入略過', formRow(app, id).route_json);
  const who = [];
  olds.forEach((w) => { if (inTodo(app, w, id) && decide(app, w, id, 'approve').ok) who.push(w); });
  const f = form(app, id);
  ok(eq(who, olds) && f.status === 'handling', '　舊單位主管待辦看得到、逐關簽完 → 待出帳', [who, f.status]);
  ok(eq(f.route.steps.map((x) => x.role + '/' + x.scope), before) && J(f.route.row) === row && !eventsOf(app, id).some((e) => e.action === 'skip'), '　關卡與級距維持送出時凍結', f.route.steps);
});

// ===== 2. 調走又調回（中間有對帳、有人打開過） =====
{
  const app = make({ mztRegions: false });      // 新單位沒劃區：舊程式會把區經理關永久寫成略過
  const id = send(app, 'DZY902', 2000).data.id;
  move(app, 'DZY902', 'mzt-gf', '', 'sm');
  app.sb.apvReconcile_();
  post(app, 'DZY902', 'apvWithdraw', { id, rev: 1, step: 99 });        // 寫入類 action 的開頭也會把重算結果寫回
  move(app, 'DZY902', 'mala-gf', '', 'sm');
  ok(cands(app, id) === 'DZY916' && JSON.parse(formRow(app, id).route_json).steps.length === 1, '調走又調回：仍是原本那一關，沒有被寫入略過或多出關卡', cands(app, id));
  ok(decide(app, 'DZY916', id, 'approve').data.status === 'handling', '　區經理簽完 → 待出帳');
}

// ===== 3. 簽到一半才調動；單位不變但「現任」換人 =====
{
  const app = make();
  const id = send(app, 'DZY902', 10001).data.id;
  decide(app, 'DZY916', id, 'approve');
  move(app, 'DZY902', 'mzt-gf', '', 'sm');
  ok(cands(app, id) === 'done > DZY903 > DZY905 > DZY904', '第一關簽完後調動：剩下的關仍是送出時品牌的營運總監、執行長、總經理', cands(app, id));
  ok(post(app, 'DZY916', 'apvGet', { id }).ok && !post(app, 'DZY924', 'apvGet', { id }).ok, '　簽過的人仍看得到，新品牌營運總監看不到');
  setStatus(app, 'DZY903', 'disabled'); move(app, 'DZY923', 'mala-hq', '', 'odir');        // 舊品牌營運總監換人
  ok(cands(app, id) === 'done > DZY923 > DZY905 > DZY904' && decide(app, 'DZY923', id, 'approve').ok, '　舊品牌營運總監換人：由現任者簽（關卡凍結、人不凍結）', cands(app, id));
}

// ===== 4. 送件人自己變成舊單位那一關的主管：不可自簽 =====
{
  const app = make();
  const id = send(app, 'DZY902', 5000).data.id;
  move(app, 'DZY902', 'mala-hq', '', 'osv');
  app.sheets.regions._data.find((r) => r[0] === 'r-mala-a')[4] = 'DZY902';             // 升區督導、接手原本那一區
  ok(!inTodo(app, 'DZY902', id) && ['forbidden', 'conflict'].includes(decide(app, 'DZY902', id, 'approve').error), '送件人升為舊單位的區負責人：待辦沒有、不能簽自己的單');
  ok(cands(app, id) === 'skipped > DZY903' && form(app, id).route.steps[0].self_skip === true, '　那一關標「送件人本人」略過，由營運總監簽', form(app, id).route.steps);
  ok(reassign(app, id, 'DZY902').error === 'bad_request', '　也不能改派給他');
  ok(decide(app, 'DZY903', id, 'approve').data.status === 'handling', '　營運總監簽完 → 待出帳');

  const b = make(), bid = send(b, 'DZY902', 5000).data.id;
  decide(b, 'DZY916', bid, 'approve');
  setStatus(b, 'DZY903', 'disabled'); move(b, 'DZY902', 'mala-hq', '', 'odir');            // 升自己品牌的營運總監＝最高一級
  ok(cands(b, bid) === 'done > skipped > DZY905' && !inTodo(b, 'DZY902', bid), '送件人升為最高一級（營運總監）：往上由執行長簽，不會只有低的關簽過就放行', cands(b, bid));
  ok(decide(b, 'DZY905', bid, 'approve').data.status === 'handling', '　執行長簽完 → 待出帳');
}

// ===== 5. 調動後改派；exception 改派與恢復 =====
{
  const app = make();
  const id = send(app, 'DZY902', 2000).data.id;
  move(app, 'DZY902', 'mzt-gf', '', 'sm');
  ok(reassign(app, id, 'DZY924').error === 'bad_request' && reassign(app, id, 'DZY925').error === 'bad_request', '調動後改派：不能派給新單位的區經理、營運總監');
  ok(reassign(app, id, 'DZY903').ok && cands(app, id) === 'DZY903', '　可以派給送出時品牌的營運總監');
  ok(!inTodo(app, 'DZY924', id) && decide(app, 'DZY924', id, 'approve').error === 'not_found' && decide(app, 'DZY903', id, 'approve').data.status === 'handling', '　他簽完 → 待出帳');

  const ex = make({ people: peopleWith({ DZY903: null, DZY904: null, DZY905: null, DZY906: null }, ADD) });
  const xid = send(ex, 'DZY902', 5000).data.id;
  decide(ex, 'DZY916', xid, 'approve');
  ok(form(ex, xid).status === 'exception', '送出時品牌沒有營運總監、上面也沒人 → 找不到簽核人');
  move(ex, 'DZY902', 'mzt-gf', '', 'sm');
  ok(form(ex, xid).status === 'exception' && !post(ex, 'DZY924', 'apvGet', { id: xid }).ok && reassign(ex, xid, 'DZY924').error === 'bad_request', '　調去有營運總監的品牌：新營運總監看不到，也不能改派給他');
  move(ex, 'DZY923', 'mala-hq', '', 'odir');
  ok(reassign(ex, xid, 'DZY923').ok && inTodo(ex, 'DZY923', xid), '　舊品牌補到營運總監 → 可改派、待辦出現');
  setStatus(ex, 'DZY923', 'disabled');   // 新營運總監在對帳之後才到任；同時到任＝改派失效後直接由他接（2026-12-23，apv-reassign-recheck）
  ok(ex.sb.apvReconcile_().skipped >= 1 && form(ex, xid).status === 'exception', '　改派的人離職 → 回到找不到簽核人，不會跑到新品牌', cands(ex, xid));
  move(ex, 'DZY916', 'mala-hq', '', 'odir');
  ok(reassign(ex, xid, 'DZY924').error === 'bad_request' && reassign(ex, xid, 'DZY916').ok && decide(ex, 'DZY916', xid, 'approve').data.status === 'handling', '　再改派給舊品牌的新營運總監 → 簽完待出帳');
}

// ===== 6. 調動後退回再送＝新的一版，照當下新單位重建 =====
{
  const app = make();
  const id = send(app, 'DZY902', 5000).data.id;
  move(app, 'DZY902', 'mzt-gf', '', 'sm');
  ok(decide(app, 'DZY916', id, 'reject', '補說明').data.status === 'rejected', '舊單位區經理可以退回');
  ok(!post(app, 'DZY925', 'apvGet', { id }).ok && !post(app, 'DZY924', 'apvGet', { id }).ok, '　退回未再送：新單位主管仍看不到');
  const pv = post(app, 'DZY902', 'apvRoutePreview', { type: 'advance', amount: 5000 }).data.steps.map((x) => x.candidates.map((p) => p.emp).join('|'));
  ok(eq(pv, ['DZY925', 'DZY924']), '　送單預告照現在的新單位', pv);
  const r = resubmit(app, 'DZY902', id, 5000);
  ok(r.ok && r.data.rev === 2 && cands(app, id) === 'DZY925 > DZY924' && formRow(app, id).unit === 'mzt-gf', '　再送：新單位的區經理、營運總監', cands(app, id));
  ok(((r.data.route || {}).steps || []).map((x) => x.scope).join() === 'mzt-gf,mzt-hq', '　關卡範圍也是新單位', r.data.route);
  ok(!inTodo(app, 'DZY916', id) && !inTodo(app, 'DZY903', id) && decide(app, 'DZY903', id, 'approve').error === 'not_found' && decide(app, 'DZY916', id, 'approve').error === 'forbidden', '　舊單位主管不能簽第二版（退回過的人仍看得到）');
  move(app, 'DZY902', 'mala-gf', '', 'sm');
  ok(cands(app, id) === 'DZY925 > DZY924' && decide(app, 'DZY925', id, 'approve').ok && decide(app, 'DZY924', id, 'approve').data.status === 'handling', '　再送後又調回：第二版仍由第二版送出時的單位簽完');

  const t = make(), tid = send(t, 'DZY914', 3000).data.id;
  move(t, 'DZY914', 'dzy-hq', 'eng', 'hs'); decide(t, 'DZY915', tid, 'reject', 'x');
  const tr = resubmit(t, 'DZY914', tid, 3000);
  ok(tr.ok && tr.data.route.matrix.table === 'engineer' && tr.data.route.matrix.dept === 'eng' && cands(t, tid) === 'DZY921', '總部換部門退回再送：改套工程主任表、工程部總監簽', tr.data.route);

  const o = make(), oid = send(o, 'DZY902', 800).data.id;
  move(o, 'DZY902', 'mzt-gf', '', 'sm'); decide(o, 'DZY916', oid, 'reject', 'x');
  o.props.APV_ADV_MATRIX_ON = '0';
  const or = resubmit(o, 'DZY902', oid, 8600);
  ok(or.ok && or.data.route.steps.map((x) => x.role).join() === 'brand_dir,fin_head' && cands(o, oid).startsWith('DZY924'), '開關關掉後再送：走舊路線、照新單位', cands(o, oid));
}

// ===== 7. 附件可見性跟著單走 =====
{
  const app = make();
  const id = send(app, 'DZY902', 5000).data.id;
  const fid = form(app, id).files[0].id;
  move(app, 'DZY902', 'mzt-gf', '', 'sm');
  ok(post(app, 'DZY916', 'apvFileMeta', { id: fid }).ok && !post(app, 'DZY925', 'apvFileMeta', { id: fid }).ok && !post(app, 'DZY924', 'apvFileMeta', { id: fid }).ok, '收據照片：舊單位簽核人看得到、新單位主管看不到');
}

// ===== 8. 送件人離職／停用：照現行，單子繼續由原單位的人簽 =====
['disabled', 'unclaimed'].forEach((st) => {
  const app = make();
  const id = send(app, 'DZY902', 5000).data.id;
  setStatus(app, 'DZY902', st);
  ok(cands(app, id) === 'DZY916 > DZY903' && decide(app, 'DZY916', id, 'approve').ok && decide(app, 'DZY903', id, 'approve').data.status === 'handling', `送件人狀態變成 ${st}：關卡不變、照簽完 → 待出帳`, cands(app, id));
});

// ===== 9. 沒有 matrix 的單：行為不變（舊程式跑也要綠） =====
{
  const app = make({ on: '0' });
  const a = send(app, 'DZY901', 800).data.id;
  const u = send(app, 'DZY901', 800, { type: 'unitpay', body: { pay_date: '2026-12-25', category: 'repair', amount: 800, desc: 'x', vendor_name: '範例行' } }).data.id;
  app.props.APV_ADV_MATRIX_ON = '1';
  ok(cands(app, a) === 'DZY902 > DZY904|DZY912' && cands(app, u) === 'DZY902 > DZY904|DZY912', '舊路線的個人代墊、單位請款：調動前由本店店長簽', [cands(app, a), cands(app, u)]);
  move(app, 'DZY901', 'mzt-gf', '', 'ft');
  ok(cands(app, a) === 'DZY913 > DZY904|DZY912' && cands(app, u) === 'DZY913 > DZY904|DZY912', '　調動後照現行改由新店店長簽（不在這次修正範圍）', [cands(app, a), cands(app, u)]);
}

// ===== 10. 核決權限頁 adv：不論開關只給系統管理者 =====
['1', '0'].forEach((on) => {
  const app = make({ on, heads: 'training:DZY915,eng:DZY905,fin:DZY904' });
  const leak = app.ppl.map((p) => p[0]).filter((e) => { const r = post(app, e, 'apvThresholdGet'); return r.ok && (r.data.adv !== undefined || !eq(Object.keys(r.data), ['ver', 'rows'])); });
  const n = app.ppl.filter((p) => post(app, p[0], 'apvThresholdGet').ok).length;
  ok(n > 20 && leak.length === 0, `開關 ${on}：${n} 位非管理者（含人資、財務、總經理）讀得到級距，回應只有 ver、rows`, leak);
  const a = post(app, 'admin', 'apvThresholdGet').data.adv;
  ok(!!a && a.on === (on === '1') && a.heads.length === 3 && a.tables.length === 6, `　開關 ${on}：管理者看得到`);
});
{
  const app = make();
  const pv = post(app, 'DZY902', 'apvRoutePreview', { type: 'advance', amount: 5000 });
  ok(pv.ok && pv.data.matrix.table === 'store' && pv.data.steps.length === 2, '送單預告走 apvRoutePreview，一般同仁照常看得到關卡', pv);
}
done();
