// node test/apv-adv-monthly-r1.mock.test.mjs —— 月底彙整清單外部審查第一輪的重現測試（docs/approvals/adv-matrix.md 第 3 節）
//   1. 調動：清單依「送出當時的單位／部門」分張，只給那條線的人簽與看  2. 重送舊清單不收跨月的新版  3. 寫入中斷後重跑不重複
// 對改版前的程式跑（應該要紅）：APV_GS_DIR=<舊的 apps-script/platform> node test/apv-adv-monthly-r1.mock.test.mjs
// ⚠ 姓名、編號全是假資料；dzy 是 public repo。
'use strict';
import { freshApp, J, eq, counter, post, send, resubmit, decide, rowsOf, formRow, tp, PEOPLE } from './fixtures/apv-adv-harness.mjs';

const { ok, done } = counter();
const make = (o) => freshApp(Object.assign({ on: '1', monthly: '1', dir: process.env.APV_GS_DIR }, o));
const at = (app, s) => { app.now = tp(s); };
const run = (app, when) => app.sb.apvAdvMonthlyRun_(when);
const listsOf = (app, emp, month) => rowsOf(app, 'apv_adv_monthly').filter((l) => l.emp === emp && (!month || l.month === month));
const rawItems = (app, id, rev) => rowsOf(app, 'apv_adv_monthly_items').filter((i) => i.list_id === id && String(i.list_rev) === String(rev));
const get = (app, who, id) => post(app, who, 'apvAdvMonthlyGet', { id });
const L = (app, id) => (get(app, 'admin', id).data || { list: { items: [], steps: [], events: [], sender: {} } }).list;
const act = (app, who, id, decision, note) => { const l = L(app, id); return post(app, who, 'apvAdvMonthlyDecide', { id, rev: l.rev, step: l.step, decision, note }); };
const resend = (app, emp, id) => post(app, emp, 'apvAdvMonthlyResend', { id, rev: L(app, id).rev, note: '已處理' });
const cands = (l) => l.steps.map((s) => (s.candidates || []).map((p) => p.emp).join('|'));
const holding = (app, emp, formId) => listsOf(app, emp).filter((l) => rawItems(app, l.id, l.rev).some((i) => i.form_id === formId && !i.moved));
/** 調動：改人員表的單位、部門、職稱 */
function move(app, emp, unit, dept, title) {
  const C = app.sb.STF_COL, r = app.sheets.staff._data.find((x) => x[C.emp_no] === emp);
  r[C.unit] = unit; r[C.dept] = dept; r[C.title] = title;
}
const seers = (app, id) => PEOPLE.map((p) => p[0]).filter((e) => get(app, e, id).ok);
const FIN = ['DZY904', 'DZY912'];      // 財務部主管（現行規則看得到所有清單）

// ===== 1. 跨品牌調動（BLOCKER 1）=====
{
  const app = make();
  at(app, '2026-12-05 10:00');
  const a = send(app, 'DZY916', 3000).data.id;                    // 小辛辣區督導 → 小辛辣營運主管 DZY903
  decide(app, 'DZY903', a, 'approve');
  at(app, '2026-12-20 10:00'); move(app, 'DZY916', 'mzt-hq', '', 'osv');
  at(app, '2026-12-31 23:30'); run(app);
  const ls = listsOf(app, 'DZY916');
  ok(ls.length === 1 && ls[0].id === 'ADM-202612-DZY916' && ls[0].unit === 'mala-hq', '月中調到別品牌、調動後沒送單：仍是一張，單位是送出時的單位', ls);
  ok(eq(cands(L(app, ls[0].id)), ['DZY903']), '清單由送出時品牌的營運主管簽，不是新品牌的', cands(L(app, ls[0].id)));
  ok(eq(seers(app, ls[0].id).sort(), ['DZY903', 'DZY916'].concat(FIN).sort()), '新品牌營運主管看不到', seers(app, ls[0].id));
  ok(act(app, 'DZY924', ls[0].id, 'approve').error === 'not_found' && act(app, 'DZY903', ls[0].id, 'approve').data.status === 'done', '新品牌主管簽不了、舊品牌主管簽得完');
}
{
  const app = make({ people: PEOPLE.concat([['DZY928', '測試尾', 'staff', 'mala-hq', '', 'osv']]) });
  at(app, '2026-12-05 10:00'); const a = send(app, 'DZY902', 4000).data.id, a2 = send(app, 'DZY902', 1000).data.id;   // 光復店長：區 DZY916 → 營運 DZY903
  at(app, '2026-12-20 10:00'); move(app, 'DZY902', 'mzt-gf', '', 'sm');
  app.sheets.regions._data.push(['r-mzt-a', '墨竹亭一區', 'mzt', 'mzt-gf', 'DZY925', 'TRUE', '', '']); app.sb.regionCtxReset_();
  at(app, '2026-12-21 10:00'); const b = send(app, 'DZY902', 4500).data.id;
  at(app, '2026-12-31 23:30'); const r = run(app);
  ok(r.ok && eq(r.created, ['ADM-202612-DZY902', 'ADM-202612-DZY902-2']), '兩個品牌都有送單：依送出時單位分成兩張', r);
  const x = holding(app, 'DZY902', a)[0], y = holding(app, 'DZY902', b)[0];
  const X = x && L(app, x.id), Y = y && L(app, y.id);
  ok(!!X && !!Y && X.id !== Y.id && eq(X.items.map((i) => i.form_id), [a, a2]) && eq(Y.items.map((i) => i.form_id), [b]) && X.sender.unit_name === Y.sender.unit_name && X.sender.brand_name === '麻的小辛辣' && !!Y.sender.brand_name && Y.sender.brand_name !== X.sender.brand_name, '各張只列自己那個單位的單；兩店同名，靠品牌名稱分得出來', [X && X.sender, Y && Y.sender]);
  ok(!!Y && eq(cands(X), ['DZY916', 'DZY903']) && eq(cands(Y), ['DZY925', 'DZY924']), '兩邊各由自己的區負責人、營運主管簽（層級低的先）', [X && cands(X), Y && cands(Y)]);
  ok(!!Y && X.id !== Y.id && eq(seers(app, X.id).sort(), ['DZY902', 'DZY903', 'DZY916'].concat(FIN).sort()) && eq(seers(app, Y.id).sort(), ['DZY902', 'DZY924', 'DZY925'].concat(FIN).sort()), '舊、新品牌主管互相看不到對方的單', [seers(app, X.id), Y && seers(app, Y.id)]);
  ok(run(app).created.length === 0 && run(app).existed === 2, '重跑不重做');
  app.sheets.regions._data[1][4] = 'DZY928'; app.sb.regionCtxReset_();
  ok(!!X && cands(L(app, X.id))[0] === 'DZY928' && !get(app, 'DZY916', X.id).ok, '區負責人後來換人：還沒簽的關找現任者', cands(L(app, X.id)));
}
{ // 還在簽的單：調動後原單被懶式重解略過（新單位沒有區負責人、品牌沒有營運主管），清單仍要照送出時的人
  const app = make();
  at(app, '2026-12-05 10:00'); send(app, 'DZY902', 1500);
  at(app, '2026-12-20 10:00'); move(app, 'DZY902', 'yiwu-js', '', 'sm'); app.sb.apvReconcile_();
  at(app, '2026-12-31 23:30'); run(app);
  const l = L(app, listsOf(app, 'DZY902')[0].id);
  ok(eq(cands(l), ['DZY916']), '1,500 的單：送出時只需要該店的區負責人，調動後仍是他', l.steps.map((s) => [s.label, s.candidates]));
}
{ // 總部內換部門：各部門總監只看到自己部門時期的單
  const app = make();
  at(app, '2026-12-05 10:00'); const a = send(app, 'DZY914', 500).data.id;
  at(app, '2026-12-20 10:00'); move(app, 'DZY914', 'dzy-hq', 'eng', 'hs'); const b = send(app, 'DZY914', 600).data.id, b2 = send(app, 'DZY914', 9000).data.id;
  at(app, '2026-12-31 23:30'); run(app);
  const x = holding(app, 'DZY914', a)[0], y = holding(app, 'DZY914', b)[0];
  ok(x.id !== y.id && eq(cands(L(app, x.id)), ['DZY915']) && cands(L(app, y.id))[0] === 'DZY921' && holding(app, 'DZY914', b2)[0].id === y.id && !get(app, 'DZY921', x.id).ok && !get(app, 'DZY915', y.id).ok, '訓練部調到工程部：兩位總監各看各的', [cands(L(app, x.id)), cands(L(app, y.id))]);
}
{ // 產生後到午夜前調動又送單 → 補產補那個單位的 12 月清單
  const app = make();
  at(app, '2026-12-05 10:00'); send(app, 'DZY902', 1000); at(app, '2026-12-31 23:30'); run(app);
  at(app, '2026-12-31 23:40'); move(app, 'DZY902', 'mzt-gf', '', 'sm'); const b = send(app, 'DZY902', 1100).data.id;
  at(app, '2027-01-01 00:20'); const r = run(app, '2026-12-31');
  ok(r.created.length === 1 && holding(app, 'DZY902', b).length === 1 && holding(app, 'DZY902', b)[0].month === '2026-12' && holding(app, 'DZY902', b)[0].unit === 'mzt-gf', '新單位還沒有 12 月清單：補產補一張', r);
}

// ===== 2. 重送舊清單不收跨月的新版（BLOCKER 3）=====
{
  const app = make();
  at(app, '2026-12-05 10:00'); const a = send(app, 'DZY902', 1000).data.id, b = send(app, 'DZY902', 1200).data.id;
  at(app, '2026-12-31 23:30'); run(app);
  const id = 'ADM-202612-DZY902';
  at(app, '2027-01-03 10:00'); act(app, 'DZY916', id, 'reject', 'b 金額錯'); decide(app, 'DZY916', b, 'reject', '金額錯'); resubmit(app, 'DZY902', b, 1900);
  const rs = resend(app, 'DZY902', id), l = L(app, id);
  ok(rs.ok && rs.data.status === 'signing' && rs.data.count === 1 && rs.data.total === 1000, '1 月重送 12 月清單：合計只算原本那一版仍有效的', rs);
  const row = l.items.find((i) => i.form_id === b);
  ok(!!row && row.form_rev === 1 && row.amount === 1200 && row.valid === false && row.superseded === true && row.moved_to === '' && l.total_valid === 1000, '改成新版的那一列保留顯示、標成已重新送出，不計入合計', row);
  at(app, '2027-01-31 23:30'); run(app);
  const j = listsOf(app, 'DZY902', '2027-01')[0];
  ok(!!j && eq(L(app, j.id).items.map((i) => [i.form_id, i.form_rev, i.amount, i.prev_list]), [[b, 2, 1900, id]]), '新版進 1 月清單，註明之前列在 12 月', j);
  ok(L(app, id).items.some((i) => i.form_id === b && i.moved_to === 'ADM-202701-DZY902'), '12 月清單看得到改列到哪張');
  // 再退回再重送一次：改列的那一列仍在
  act(app, 'DZY916', id, 'reject', '再看一次'); const r3 = resend(app, 'DZY902', id);
  ok(r3.data.count === 1 && r3.data.total === 1000 && L(app, id).items.length === 2 && L(app, id).items.filter((i) => i.valid).length === 1 && L(app, id).items[0].form_id === a, '第二次重送：改列的列仍保留、仍不計', r3);
}
{
  const app = make();
  at(app, '2026-12-05 10:00'); const b = send(app, 'DZY902', 1200).data.id;
  at(app, '2026-12-31 23:30'); run(app);
  const id = 'ADM-202612-DZY902';
  at(app, '2027-01-03 10:00'); act(app, 'DZY916', id, 'reject', '金額錯'); decide(app, 'DZY916', b, 'reject', '金額錯'); resubmit(app, 'DZY902', b, 1900);
  const rs = resend(app, 'DZY902', id);
  ok(rs.ok && rs.data.status === 'voided' && rs.data.count === 0 && rs.data.total === 0, '一筆有效的都不剩：清單結束（voided）', rs);
  ok((post(app, 'DZY902', 'apvTodo').data.monthly || []).length === 0 && (post(app, 'DZY916', 'apvTodo').data.monthly || []).length === 0, '送件人與主管的待辦都清掉，不卡住');
  ok(L(app, id).items.length === 1 && L(app, id).items[0].valid === false && L(app, id).total_valid === 0, '結束的清單仍看得到改列的那一列', L(app, id).items);
  at(app, '2027-01-31 23:30'); run(app);
  const j = L(app, 'ADM-202701-DZY902');
  ok(eq(j.items.map((i) => [i.form_rev, i.prev_list]), [[2, id]]) && L(app, id).items[0].moved_to === j.id, '新版進 1 月，兩邊互相指得到', j.items);
}
{ // 同一個月送出的新版：沿用原設計，收進同一張
  const app = make();
  at(app, '2026-12-31 09:00'); const b = send(app, 'DZY902', 1200).data.id;
  at(app, '2026-12-31 10:00'); run(app);
  const id = 'ADM-202612-DZY902';
  at(app, '2026-12-31 11:00'); act(app, 'DZY916', id, 'reject', '金額錯'); decide(app, 'DZY916', b, 'reject', '金額錯'); resubmit(app, 'DZY902', b, 1900);
  const rs = resend(app, 'DZY902', id);
  ok(rs.data.status === 'signing' && rs.data.total === 1900 && eq(L(app, id).items.map((i) => [i.form_id, i.form_rev]), [[b, 2]]), '新舊版同一個月送出：新版取代舊版，留在同一張', rs);
  at(app, '2027-01-31 23:30'); run(app);
  ok(holding(app, 'DZY902', b).length === 1 && listsOf(app, 'DZY902', '2027-01').length === 0, '只進一張，1 月不再出現');
}
{ // 同一個月送出、但新版是在新單位送的：不收回舊單位的清單
  const app = make();
  at(app, '2026-12-31 09:00'); const b = send(app, 'DZY902', 1200).data.id; at(app, '2026-12-31 10:00'); run(app);
  const id = 'ADM-202612-DZY902';
  at(app, '2026-12-31 11:00'); act(app, 'DZY916', id, 'reject', '金額錯'); decide(app, 'DZY916', b, 'reject', '金額錯');
  move(app, 'DZY902', 'mzt-gf', '', 'sm'); resubmit(app, 'DZY902', b, 1900);
  const rs = resend(app, 'DZY902', id);
  at(app, '2027-01-01 00:20'); run(app, '2026-12-31');
  const h = holding(app, 'DZY902', b);
  ok(rs.data.status === 'voided' && h.length === 1 && h[0].unit === 'mzt-gf' && h[0].month === '2026-12' && !get(app, 'DZY916', h[0].id).ok, '新版在新單位送：進新單位的清單，舊單位的人看不到', [rs, h]);
}

// ===== 3. 寫入中斷後重跑（RARE）：在第 k 次寫入時故障，中間還可能有單被作廢 =====
/** 第 k 次寫試算表時丟錯（前 k-1 次有寫進去） */
function breakAt(app, k) {
  const sb = app.sb, orig = sb.stfWriteRow_; let n = 0;
  sb.stfWriteRow_ = function () { if (++n === k) throw new Error('測試：寫入中斷'); return orig.apply(null, arguments); };
  return () => { sb.stfWriteRow_ = orig; return n >= k; };
}
const tries = (fn) => { try { return fn(); } catch (e) { return { ok: false, error: String(e.message) }; } };
function checkOnce(app, id, rev, forms) {
  const raw = rawItems(app, id, rev), l = L(app, id);
  const sum = forms.reduce((t, f) => t + Number(formRow(app, f).amount), 0);
  const ev = rowsOf(app, 'apv_events').filter((e) => e.form_id === id && String(e.rev) === String(rev) && e.action === 'submit');
  return { raw: eq(raw.map((i) => i.form_id).sort(), forms.slice().sort()), view: eq(l.items.map((i) => i.form_id).sort(), forms.slice().sort()), total: l.total === sum && l.total_valid === sum && l.count === forms.length,
    main: rowsOf(app, 'apv_adv_monthly').filter((x) => x.id === id).length === 1, ev: ev.length === 1 && ev[0].sha256 === rowsOf(app, 'apv_adv_monthly').find((x) => x.id === id).sha256 };
}
const good = (r) => Object.values(r).every(Boolean);
for (const mode of ['產生', '重送']) for (const between of ['', '，重跑前有一張被作廢']) {
  const bad = []; let hits = 0;
  for (let k = 1; k <= 6; k++) {
    const app = make(), id = 'ADM-202612-DZY902';
    at(app, '2026-12-05 10:00'); const f = [1000, 1200, 1300].map((n) => send(app, 'DZY902', n).data.id);
    at(app, '2026-12-31 23:30');
    if (mode === '重送') { run(app); act(app, 'DZY916', id, 'reject', '再看一次'); }
    const go = () => (mode === '產生' ? run(app) : resend(app, 'DZY902', id));
    const fix = breakAt(app, k); const first = tries(go); const hit = fix();
    if (!hit) continue;
    hits++;
    let want = f;
    if (between) { post(app, 'DZY911', 'apvVoid', { id: f[0], rev: 1, step: 0, reason: '重複' }); want = f.slice(1); }
    const again = tries(go), rev = mode === '產生' ? 1 : 2;
    const r = again.ok && !first.ok ? checkOnce(app, id, rev, want) : { again: false };
    if (!good(r)) bad.push([k, r, again]);
  }
  ok(hits >= 5 && bad.length === 0, `${mode}：在每一個寫入點中斷${between}，再做一次都不重複、合計正確`, { hits, bad });
}
{ // 重送到一半中斷：還沒完成的那一版不影響畫面
  const app = make(), id = 'ADM-202612-DZY902';
  at(app, '2026-12-05 10:00'); send(app, 'DZY902', 1000); send(app, 'DZY902', 1200); at(app, '2026-12-31 23:30'); run(app); act(app, 'DZY916', id, 'reject', '再看一次');
  const fix = breakAt(app, 4); tries(() => resend(app, 'DZY902', id)); fix();
  const l = L(app, id);
  ok(l.status === 'rejected' && l.rev === 1 && l.items.length === 2 && l.total_valid === 2200 && l.events.every((e) => e.rev === 1), '中斷當下：清單仍是退回的第 1 版，看不到寫到一半的東西', l.events);
}
{ // 表裡萬一已有重複列：讀取與合計也只算一次
  const app = make(), id = 'ADM-202612-DZY902';
  at(app, '2026-12-05 10:00'); send(app, 'DZY902', 1000); at(app, '2026-12-31 23:30'); run(app);
  app.sheets.apv_adv_monthly_items.appendRow(app.sheets.apv_adv_monthly_items._data[1]);
  const l = L(app, id);
  ok(l.items.length === 1 && l.total_valid === 1000, '重複列只顯示、只算一次', [l.items.length, l.total_valid]);
}
void J;
done();
