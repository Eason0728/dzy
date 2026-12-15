// node test/apv-adv-monthly.mock.test.mjs —— 個人代墊月底彙整清單（docs/approvals/adv-matrix.md；開關 APV_ADV_MONTHLY_ON）
// ⚠ 姓名、編號全是假資料；dzy 是 public repo。
'use strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshApp, peopleWith, J, eq, counter, post, send, resubmit, decide, rowsOf, eventsOf, tp, GS_DIR } from './fixtures/apv-adv-harness.mjs';
import { READ_ACTIONS } from '../platform/dryrun.js';

const { ok, done } = counter();
const at = (app, s) => { app.now = tp(s); };
const run = (app, when) => app.sb.apvAdvMonthlyRun_(when);
const LISTS = (app) => rowsOf(app, 'apv_adv_monthly');
const ITEMS = (app, id) => rowsOf(app, 'apv_adv_monthly_items').filter((i) => i.list_id === id);
const get = (app, who, id) => post(app, who, 'apvAdvMonthlyGet', { id });
const act = (app, who, id, decision, note) => { const l = get(app, 'admin', id).data.list; return post(app, who, 'apvAdvMonthlyDecide', { id, rev: l.rev, step: l.step, decision, note }); };
const todo = (app, who) => (post(app, who, 'apvTodo').data.monthly || []);
const labels = (l) => l.steps.map((s) => s.label);

// ===== 1. 月底判斷（台北時間）=====
{
  const { sb } = freshApp({});
  const T = (s) => sb.apvAdvmTargets_(tp(s)).map((x) => x.month);
  [['2026-12-31 23:30', ['2026-12']], ['2026-12-31 00:00', ['2026-12']], ['2026-12-30 23:59', []], ['2026-02-28 23:30', ['2026-02']], ['2027-02-27 23:30', []], ['2028-02-28 23:30', []], ['2028-02-29 23:30', ['2028-02']],
    ['2100-02-28 23:30', ['2100-02']], ['2026-04-30 12:00', ['2026-04']], ['2026-05-30 12:00', []], ['2026-05-31 12:00', ['2026-05']],
    ['2027-01-01 00:20', ['2026-12']], ['2027-01-07 23:59', ['2026-12']], ['2027-01-08 00:00', []], ['2028-03-01 09:00', ['2028-02']], ['2026-03-01 09:00', ['2026-02']], ['2026-12-15 12:00', []]].forEach(([s, w]) =>
    ok(eq(T(s), w), `月底判斷 ${s} → ${w.join() || '不產生'}`, T(s)));
  // 台北的 12/31 早上 7 點，UTC 還是 12/30；台北 1/1 早上 7 點，UTC 還是 12/31
  ok(eq(sb.apvAdvmTargets_(Date.UTC(2026, 11, 30, 23, 0)).map((x) => x.month), ['2026-12']) && sb.apvAdvmTargets_(Date.UTC(2026, 11, 31, 23, 0))[0].cutoff === Date.UTC(2026, 11, 31, 16, 0) - 1, '判斷用台北日期，不是 UTC；補產收到台北 12/31 最後一刻');
}

// ===== 2. 產生：範圍、內容、聯集、重跑 =====
{
  const app = freshApp({ on: '1', monthly: '1' });
  at(app, '2026-11-30 22:00'); const nov = send(app, 'DZY902', 700).data.id;
  at(app, '2026-12-03 10:00');
  const a = send(app, 'DZY902', 1500).data.id;                       // 區經理
  const b = send(app, 'DZY902', 1800).data.id;                       // 區經理（合計超過 2,000 也不升級）
  const rej = send(app, 'DZY902', 9000).data.id; decide(app, 'DZY916', rej, 'reject', '重拍收據');
  const vd = send(app, 'DZY902', 20000).data.id; post(app, 'DZY911', 'apvVoid', { id: vd, rev: 1, step: 0, reason: '重複' });
  const wd = send(app, 'DZY902', 20000).data.id; post(app, 'DZY902', 'apvWithdraw', { id: wd, rev: 1, step: 0 });
  const d = send(app, 'DZY907', 8001).data.id;
  send(app, 'DZY902', 800, { type: 'unitpay', body: { pay_date: '2026-12-25', category: 'repair', amount: 800, desc: 'x', vendor_name: '範例行' } });
  decide(app, 'DZY916', a, 'approve');
  at(app, '2026-12-30 23:50');
  ok(eq(run(app), { ok: true, months: [], created: [], existed: 0 }) && !app.sheets.apv_adv_monthly, '不是月底：不產生，也不建分頁');
  at(app, '2026-12-31 23:30');
  const r = run(app);
  ok(r.ok && eq(r.created, ['ADM-202612-DZY902', 'ADM-202612-DZY907']), '12/31：有送單的兩個人各一張', r);
  const id = r.created[0];
  const L = get(app, 'DZY902', id).data.list;
  ok(eq(L.items.map((i) => [i.form_id, i.amount, i.status, i.carry]), [[nov, 700, 'signing', true], [a, 1500, 'handling', false], [b, 1800, 'signing', false]]) && L.total === 4000 && L.count === 3 && L.total_valid === 4000,
    '明細＝當月送出的個人代墊（不含退回未再送、作廢、撤回、單位請款），含單號、金額、狀態與合計；之前沒進過清單的也帶入', L);
  ok(L.items[1].date === '2026-12-10' && L.items[1].desc === '測試文具' && L.items[1].category === '文具耗材', '有日期、事由、類別');
  ok(eq(labels(L), ['區經理']), '合計 4,000 仍只看單筆：只要區經理（不拿月合計套級距）', labels(L));
  ok(eq(labels(get(app, 'admin', r.created[1]).data.list), ['採購部總監', '執行長', '總經理']), '8,001 的單（採購部同仁）：三位都要');
  const before = J([LISTS(app), rowsOf(app, 'apv_adv_monthly_items')]);
  const again = run(app), third = run(app, '2026-12-31');
  ok(again.created.length === 0 && again.existed === 2 && third.created.length === 0 && J([LISTS(app), rowsOf(app, 'apv_adv_monthly_items')]) === before, '重跑不重複、內容不動');
  ok(!L.items.some((i) => [rej, vd, wd].includes(i.form_id)) && ITEMS(app, r.created[1]).length === 1 && ITEMS(app, r.created[1])[0].form_id === d, '各人的單不混');
}

// ===== 3. 聯集、由低到高各簽一次、同一人自動完成 =====
{
  const app = freshApp({ on: '1', monthly: '1', heads: 'fin:DZY904' });
  at(app, '2026-12-05 10:00');
  const f1 = send(app, 'DZY902', 1000).data.id; send(app, 'DZY902', 7000); send(app, 'DZY902', 4000);
  send(app, 'DZY909', 9000); send(app, 'DZY909', 100);   // 財務部同仁（2026-12-15 起部門同仁給自己部門總監；財務部＝指定的總經理）
  at(app, '2026-12-31 23:30');
  run(app);
  const id = 'ADM-202612-DZY902', L = () => get(app, 'admin', id).data.list;
  ok(eq(labels(L()), ['區經理', '營運總監', '執行長']), '1,000＋7,000＋4,000 → 聯集三位，由低到高各一次', labels(L()));
  ok(todo(app, 'DZY916').length === 1 && todo(app, 'DZY916')[0].act === 'sign' && todo(app, 'DZY916')[0].id === id && todo(app, 'DZY903').length === 0, '待辦：只出現在輪到的人');
  ok(act(app, 'DZY903', id, 'approve').error === 'forbidden', '營運總監不能搶先');
  ok(act(app, 'DZY902', id, 'approve').error === 'forbidden', '送件人不能簽自己的清單');
  const formsBefore = J(rowsOf(app, 'apv_forms'));
  ok(act(app, 'DZY916', id, 'approve').data.status === 'signing' && act(app, 'DZY903', id, 'approve').ok && act(app, 'DZY905', id, 'approve').data.status === 'done', '三位依序簽完 → done');
  ok(J(rowsOf(app, 'apv_forms')) === formsBefore && !app.sheets.apv_remit, '清單簽核不動原單、不進匯款清單');
  ok(app.sb.apvPnlClaim_(app.now, 20).length === 0 && !post(app, 'DZY909', 'apvRemitList', {}).data.rows.some((x) => x.id.startsWith('ADM')), '清單不推損益、匯款清單看不到');
  ok(act(app, 'DZY905', id, 'approve').error === 'conflict', '簽完再按 → conflict');
  const p = 'ADM-202612-DZY909';
  act(app, 'DZY904', p, 'approve');
  ok(act(app, 'DZY905', p, 'approve').data.status === 'done', '財務指定人＝總經理：簽一次，後面總經理關自動完成');
  const pl = get(app, 'admin', p).data.list;
  ok(pl.steps[2].by === 'DZY904' && pl.steps[2].dup === true && pl.events.some((e) => e.note.includes('總經理這一關自動完成')), '看得出來是自動完成', pl.steps);
  ok(eventsOf(app, id).filter((e) => e.action === 'approve').every((e) => e.sha256 === LISTS(app)[0].sha256 && /^[0-9a-f]{64}$/.test(e.sha256)), '每筆核准都記下當時那一版內容的雜湊');
  void f1;
}

// ===== 4. 產生後到午夜前才送的單、補產、退回再送：不漏算、不重算 =====
{
  const app = freshApp({ on: '1', monthly: '1' });
  at(app, '2026-12-05 10:00'); const a = send(app, 'DZY902', 1000).data.id;
  const ch = send(app, 'DZY902', 1200).data.id;
  at(app, '2026-12-31 23:30'); run(app);
  at(app, '2026-12-31 23:50'); const late = send(app, 'DZY902', 900).data.id; const lateP = send(app, 'DZY907', 500).data.id;
  at(app, '2027-01-01 00:10'); const jan = send(app, 'DZY907', 600).data.id;
  at(app, '2027-01-01 00:20');
  const r = run(app, '2026-12-31');
  ok(eq(r.created, ['ADM-202612-DZY907']) && r.existed === 1, '隔天補產：已有清單的人不重做；原本沒有清單的人（月底最後一刻才送第一張）補一張 12 月的', r);
  ok(eq(ITEMS(app, 'ADM-202612-DZY907').map((i) => i.form_id), [lateP]), '補產只收到 12/31 23:59:59，1/1 送的不算進去');
  ok(eq(ITEMS(app, 'ADM-202612-DZY902').map((i) => i.form_id), [a, ch]), '已有清單的人：最後一刻那張不塞進已凍結的清單');
  at(app, '2027-01-05 10:00');
  decide(app, 'DZY916', ch, 'reject', '金額錯'); resubmit(app, 'DZY902', ch, 4000);       // 進過 12 月清單的單，1 月退回改金額再送
  ok(run(app).created.length === 0, '1/5 再跑：12 月都齊了，不再產生');
  at(app, '2027-01-31 23:30');
  const j = run(app);
  ok(eq(j.created, ['ADM-202701-DZY902', 'ADM-202701-DZY907']), '1 月照樣產生', j);
  const J2 = get(app, 'admin', 'ADM-202701-DZY902').data.list, D = get(app, 'admin', 'ADM-202612-DZY902').data.list;
  ok(eq(J2.items.map((i) => [i.form_id, i.form_rev, i.amount, i.carry, i.prev_list]), [[late, 1, 900, true, ''], [ch, 2, 4000, false, 'ADM-202612-DZY902']]), '最後一刻那張進 1 月清單並標 carry；退回再送的是新的一次送出，註明之前列在哪張', J2.items);
  ok(eq(labels(J2), ['區經理', '營運總監']), '改成 4,000 → 1 月清單要營運總監也看過');
  const moved = D.items.find((i) => i.form_id === ch);
  ok(moved.amount === 1200 && moved.valid === false && moved.moved_to === 'ADM-202701-DZY902' && moved.superseded === true && moved.now === null && D.total === 2200 && D.total_valid === 1000, '12 月清單內容凍結不變，標明已改列 1 月、有效合計扣掉它', moved);
  ok(D.total_valid + J2.total_valid === 1000 + 900 + 4000, '各清單有效合計相加＝實際金額，不重複也不漏');
  const all = rowsOf(app, 'apv_adv_monthly_items').map((i) => i.form_id + '#' + i.form_rev);
  ok(new Set(all).size === all.length && all.includes(jan + '#1'), '同一次送出（單號＋版次）只出現在一張清單');
  // 停機超過 7 天：不補產，下一張帶入
  at(app, '2027-02-10 10:00'); send(app, 'DZY914', 300);
  at(app, '2027-03-09 10:00'); ok(run(app).created.length === 0, '3/9 才恢復：過了 7 天不補 2 月');
  ok(run(app, '2027-02-28').created.length === 1, '指定日期可以手動補產 2 月');
  ok(run(app, '2027-03-31').error === 'bad_request' && run(app, '2027-02-30').error === 'bad_request' && run(app, tp('2030-01-31 23:00')).error === 'bad_request', '未來的日期、不存在的日期拒絕');
}

// ===== 5. 退回 → 重新送簽 =====
{
  const app = freshApp({ on: '1', monthly: '1' });
  at(app, '2026-12-05 10:00');
  const a = send(app, 'DZY902', 1000).data.id, b = send(app, 'DZY902', 6000).data.id, v = send(app, 'DZY902', 500).data.id;
  at(app, '2026-12-31 23:30'); run(app);
  const id = 'ADM-202612-DZY902';
  act(app, 'DZY916', id, 'approve');
  ok(act(app, 'DZY903', id, 'reject', ' ').error === 'bad_request', '退回要寫原因');
  ok(act(app, 'DZY903', id, 'reject', '500 那張重複了').data.status === 'rejected', '第二位退回');
  const L = get(app, 'DZY902', id).data.list;
  ok(L.status === 'rejected' && L.can.resend && L.reject_note.note === '500 那張重複了' && L.reject_note.by === '測試丙', '送件人看得到原因、可重新送簽', L.reject_note);
  ok(todo(app, 'DZY902')[0].act === 'resend' && todo(app, 'DZY902')[0].reject_note.note === '500 那張重複了', '送件人待辦出現「被退回」');
  ok(post(app, 'DZY916', 'apvAdvMonthlyResend', { id, rev: 1, note: 'x' }).error === 'forbidden' && post(app, 'admin', 'apvAdvMonthlyResend', { id, rev: 1, note: 'x' }).error === 'forbidden', '只有送件人能重新送簽');
  post(app, 'DZY911', 'apvVoid', { id: v, rev: 1, step: 0, reason: '重複' });
  at(app, '2027-01-02 10:00'); const c = send(app, 'DZY902', 700).data.id;
  ok(post(app, 'DZY902', 'apvAdvMonthlyResend', { id, rev: 1, note: '' }).error === 'bad_request', '重新送簽要寫說明');
  const rs = post(app, 'DZY902', 'apvAdvMonthlyResend', { id, rev: 1, note: '重複的已請人資作廢' });
  ok(rs.ok && rs.data.rev === 2 && rs.data.count === 2 && rs.data.total === 7000, '重新凍結：作廢的拿掉、不加進 1 月的新單', rs);
  const L2 = get(app, 'DZY916', id).data.list;
  ok(eq(L2.items.map((i) => i.form_id), [a, b]) && L2.steps.every((s) => s.status === 'pending') && L2.step === 0, '每一關從頭重簽');
  ok(L2.events.map((e) => e.action).join() === 'submit,approve,reject,submit' && L2.events[3].note === '重複的已請人資作廢', '兩版的紀錄都在');
  ok(rowsOf(app, 'apv_adv_monthly_items').filter((i) => i.list_id === id && String(i.list_rev) === '1').length === 3, '第一版明細保留不刪');
  ok(post(app, 'DZY916', 'apvAdvMonthlyDecide', { id, rev: 1, step: 0, decision: 'approve' }).error === 'conflict', '拿舊版次來簽 → conflict');
  ['DZY916', 'DZY903', 'DZY905'].forEach((w) => act(app, w, id, 'approve'));
  ok(get(app, 'admin', id).data.list.status === 'done', '重簽完成');
  at(app, '2027-01-31 23:30'); run(app);
  ok(eq(ITEMS(app, 'ADM-202701-DZY902').map((i) => i.form_id), [c]), '1 月清單只有 1 月的單');
  // 全部的單都作廢
  at(app, '2027-02-05 10:00'); const z = send(app, 'DZY914', 100).data.id; at(app, '2027-02-28 23:30'); run(app);
  act(app, 'DZY915', 'ADM-202702-DZY914', 'reject', '不該報'); post(app, 'DZY911', 'apvVoid', { id: z, rev: 1, step: 0, reason: 'x' });
  ok(post(app, 'DZY914', 'apvAdvMonthlyResend', { id: 'ADM-202702-DZY914', rev: 1, note: '都作廢了' }).data.status === 'voided' && todo(app, 'DZY914').length === 0, '一筆都不剩 → 清單作廢，不用再簽');
}

// ===== 6. 誰看得到 =====
{
  const app = freshApp({ on: '1', monthly: '1' });
  at(app, '2026-12-05 10:00'); send(app, 'DZY902', 4000); send(app, 'DZY907', 100);
  at(app, '2026-12-31 23:30'); run(app);
  const id = 'ADM-202612-DZY902';
  const see = (w) => [get(app, w, id).ok, post(app, w, 'apvAdvMonthlyList', {}).data.lists.some((l) => l.id === id)];
  [['送件人', 'DZY902', true], ['區經理關簽核人', 'DZY916', true], ['營運總監關簽核人（還沒輪到）', 'DZY903', true], ['系統管理者', 'admin', true], ['財務部主管', 'DZY912', true], ['兼任財務部總監（現行財務部主管範圍）', 'DZY904', true],
    ['執行長（這張不需要他）', 'DZY905', false], ['董事長', 'DZY906', false], ['人資 platform.staff', 'DZY911', false], ['會計 platform.remit', 'DZY909', false], ['別部門同仁', 'DZY907', false], ['同店同仁', 'DZY901', false], ['別品牌總監', 'DZY924', false]].forEach(([n, w, want]) =>
    ok(eq(see(w), [want, want]), `${n}：${want ? '看得到' : '看不到'}`, see(w)));
  ok(get(app, 'DZY911', id).error === 'not_found' && get(app, 'DZY911', 'ADM-999999-X').error === 'not_found', '看不到與不存在回一樣的錯（不洩漏）');
  ok(act(app, 'DZY911', id, 'approve').error === 'not_found', '看不到的人也不能簽');
  ok(post(app, 'x', 'apvAdvMonthlyList', {}).error === 'unauthorized', '沒登入不能看');
  ok(post(app, 'DZY902', 'apvAdvMonthlyList', { month: '2026-11' }).data.lists.length === 0 && post(app, 'DZY902', 'apvAdvMonthlyList', { month: '2026-13' }).error === 'bad_request', '可用月份篩選');
  act(app, 'DZY916', id, 'approve'); act(app, 'DZY903', id, 'approve');
  app.sheets.regions._data[1][4] = 'DZY925';
  ok(see('DZY916')[0] === true, '簽過的人之後仍看得到');
}

// ===== 7. 缺人、只剩本人、舊規則的單 =====
{
  const app = freshApp({ on: '1', monthly: '1' });
  at(app, '2026-12-05 10:00'); send(app, 'DZY913', 1500); send(app, 'DZY904', 800); send(app, 'DZY919', 800); send(app, 'DZY901', 8600);
  app.props.APV_ADV_MATRIX_ON = '0'; send(app, 'DZY902', 3000); send(app, 'DZY902', 8600); send(app, 'DZY903', 3000);
  at(app, '2026-12-31 23:30'); run(app);
  const L = (e) => get(app, 'admin', 'ADM-202612-' + e).data.list;
  ok(eq(labels(L('DZY913')), ['營運總監']), '區經理缺人已略過的單：清單要實際需要的營運總監');
  ok(eq(L('DZY904').steps.map((s) => [s.label, s.candidates.map((p) => p.emp)]), [['董事長', ['DZY906']]]), '總經理（只剩本人核准）：清單由原單多留的那一位（董事長）看');
  ok(eq(labels(L('DZY901')), ['營運主管（品牌總監／廚藝總監）']), '圖上沒有的送件人：照級距那一關，不含財務部主管');
  ok(eq(L('DZY902').steps.map((s) => s.role), ['brand_dir']), '舊規則的單：自動附加的財務部主管不算、本人核准的不算，只剩 8,600 的營運總監', L('DZY902').steps);
  ok(eq(L('DZY903').steps.map((s) => s.role), ['ceo']), '舊規則、整張清單都是本人核准：仍至少請一位非本人看過（執行長起，不是財務部主管）');

  const ex = freshApp({ on: '1', monthly: '1', people: peopleWith({ DZY904: null, DZY906: null, DZY905: ['dzy-hq', 'mgmt', 'ceo', { status: 'left' }], DZY921: null }) });
  at(ex, '2026-12-05 10:00'); send(ex, 'DZY917', 500); at(ex, '2026-12-31 23:30'); run(ex);
  const xid = 'ADM-202612-DZY917';
  ok(get(ex, 'admin', xid).data.list.status === 'exception' && todo(ex, 'admin')[0].act === 'exception' && todo(ex, 'DZY911').length === 0, '都沒人可簽：管理者待辦看得到（不會自動通過）', get(ex, 'admin', xid).data.list);
  ex.sheets.staff._data.find((r) => r[ex.sb.STF_COL.emp_no] === 'DZY905')[ex.sb.STF_COL.status] = 'active';
  ok(todo(ex, 'DZY905').length === 1 && act(ex, 'DZY905', xid, 'approve').data.status === 'done', '補到人就自己接上，不用重做');
}

{
  const app = freshApp({ on: '1', monthly: '1' });
  at(app, '2026-12-05 10:00'); send(app, 'DZY917', 500); at(app, '2026-12-31 23:30'); run(app);
  app.props.APV_ADV_HEADS = 'eng:DZY917';        // 產生後才把送件人自己指定成工程部總監
  const l = get(app, 'DZY917', 'ADM-202612-DZY917').data.list;
  ok(l.can.decide === false && l.steps[0].status === 'skipped' && l.steps[0].self_skip && eq(l.steps[1].candidates.map((p) => p.emp), ['DZY905']), '送件人後來成為該關的人：不能簽自己的清單，往上給執行長', l.steps);
}

// ===== 8. 開關、待辦欄位、分派表 =====
{
  const app = freshApp({ on: '1' });
  at(app, '2026-12-05 10:00'); send(app, 'DZY902', 1000); at(app, '2026-12-31 23:30');
  [undefined, '0', 'true', ''].forEach((v) => { if (v === undefined) delete app.props.APV_ADV_MONTHLY_ON; else app.props.APV_ADV_MONTHLY_ON = v; ok(run(app).off === true && !app.sheets.apv_adv_monthly, `開關＝${v === undefined ? '沒設' : J(v)}：不產生、不建分頁`); });
  ok(!('monthly' in post(app, 'DZY916', 'apvTodo').data) && post(app, 'DZY902', 'apvAdvMonthlyList', {}).data.lists.length === 0, '開關關：待辦回應跟以前一樣、清單是空的');
  app.props.APV_ADV_MONTHLY_ON = '1';
  ok(eq(post(app, 'DZY901', 'apvTodo').data.monthly, []), '開關開、沒有待辦：monthly 是空陣列');
  run(app);
  app.props.APV_ADV_MONTHLY_ON = '0';
  ok(todo(app, 'DZY916').length === 1 && act(app, 'DZY916', 'ADM-202612-DZY902', 'approve').data.status === 'done', '關掉開關：已產生的清單照樣簽得完');
  const code = fs.readFileSync(path.join(GS_DIR, 'Code.gs'), 'utf8').replace(/\/\/.*$/gm, '');
  ok(!code.includes('apvAdvMonthlyRun_') && post(app, 'admin', 'apvAdvMonthlyRun_', {}).ok === false, '產生入口只給 jobs，不在對外分派表');
  ok(/apvAdvMonthlyDecide: 1, apvAdvMonthlyResend: 1/.test(code) && ['apvAdvMonthlyList', 'apvAdvMonthlyGet'].every((a) => READ_ACTIONS.platform.includes(a)) && !['apvAdvMonthlyDecide', 'apvAdvMonthlyResend'].some((a) => READ_ACTIONS.platform.includes(a)), '寫入的上鎖、試跑模式只放行讀取');
  app.sb.LockService = { getScriptLock: () => ({ tryLock: () => false, releaseLock() {} }) };
  app.props.APV_ADV_MONTHLY_ON = '1';
  ok(run(app).error === 'busy', '鎖忙 → busy，mini 之後重試');
}
done();
