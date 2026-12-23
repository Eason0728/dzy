// node test/apv-notify.mock.test.mjs —— 表單簽核「輪到你簽」LINE 私訊通知，平台端（docs/approvals/line-notify-spec.md 第 A.1、B 節）
//   測 apps-script/platform/ApprovalNotify.gs 的 jobs 專用函式：apvNotifyClaim_／apvNotifyMark_／apvNotifyPreview_。
// ⚠ 姓名、編號全是假資料；dzy 是 public repo。
'use strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshApp, peopleWith, PEOPLE, J, eq, counter, post, send, resubmit, decide, rowsOf, tp, GS_DIR } from './fixtures/apv-adv-harness.mjs';
import { READ_ACTIONS } from '../platform/dryrun.js';

const { ok, done } = counter();
const EXTRA = ['StaffClock.gs', 'ApprovalNotify.gs'];
const MIN = 60 * 1000;
const at = (app, s) => { app.now = tp(s); };
const claim = (app, opts, limit) => app.sb.apvNotifyClaim_(app.now, limit || 20, opts);
const mark = (app, results) => app.sb.apvNotifyMark_(results, app.now);
const NT = (app) => rowsOf(app, 'apv_notify').filter((r) => r.key !== '');   // 被刪掉的列會留空列（同一次寫回蓋掉），不算
const row = (app, key) => NT(app).find((r) => r.key === key);
const states = (app) => NT(app).map((r) => r.emp + ':' + r.state);
const emps = (r) => r.items.map((i) => i.emp);

/** 假打卡對照：每個人一筆主店 hq 的 confirmed（emp_id＝HQ-<編號後三碼>）；skip＝不給對照的人；extraRows＝多加的列 */
function seedMaps(app, o) {
  o = o || {};
  const H = app.sb.CLK_MAP_HEADERS;
  const rows = [H.slice()];
  const put = (emp, store, eid, role, state) => { const r = H.map(() => ''); r[0] = emp; r[1] = store; r[2] = eid; r[3] = role; r[4] = state; r[6] = 'TRUE'; rows.push(r); };
  PEOPLE.forEach((p) => { if (!(o.skip || []).includes(p[0])) put(p[0], 'hq', 'HQ-' + p[0].slice(3), 'home', 'confirmed'); });
  (o.extraRows || []).forEach((x) => put(...x));
  const sh = app.sb.SpreadsheetApp.getActive().insertSheet('staff_clock');
  sh.getRange(1, 1, rows.length, H.length).setValues(rows);
}
const mk = (o) => { const app = freshApp(Object.assign({ on: '1', monthly: '1', extra: EXTRA }, o || {})); seedMaps(app, o && o.maps); at(app, '2026-12-23 10:00'); return app; };
/** 送出、等過 1 分鐘、claim 一次拿到那一則（回該次結果） */
function sendAndClaim(app, emp, amount) {
  const id = send(app, emp, amount).data.id;
  claim(app); app.now += 61 * 1000;
  return { id, r: claim(app) };
}
const stepOf = (app, id) => post(app, 'admin', 'apvGet', { id }).data.form;
const KEY_RE = /^f:APV-\d{6}-\d{3}#\d+#\d+#DZY\d{3}$/;

// ===== 1. 送出後第一關：鍵格式、等 1 分鐘、同一輪再 claim 為空 =====
{
  const app = mk();
  ok(!app.sheets.apv_notify, '還沒 claim：沒有 apv_notify 分頁');
  const id = send(app, 'DZY902', 4000).data.id;
  const r0 = claim(app);
  ok(r0.ok && r0.items.length === 0 && r0.stat.due === 1 && r0.stat.pending === 1 && !!app.sheets.apv_notify, '第一次 claim 才建分頁；新鍵先等 1 分鐘（不回）', r0);
  app.now += 59 * 1000;
  ok(claim(app).items.length === 0, '59 秒還不發');
  app.now += 2 * 1000;
  const r1 = claim(app);
  const it = r1.items[0];
  ok(r1.ok && r1.items.length === 1 && it.emp === 'DZY916' && eq(it.keys, [`f:${id}#1#0#DZY916`]) && KEY_RE.test(it.keys[0]), '①第 61 秒：第一關候選人一則，鍵＝f:<單號>#<rev>#<關卡序號>#<DZY>', r1);
  ok(/^[0-9a-f]{32}$/.test(it.op) && eq(it.to, [{ store: 'hq', emp_id: 'HQ-916' }]), 'op 32 字十六進位；to＝打卡對照（店代碼＋打卡工號）', it);
  ok(it.text.startsWith('【表單簽核】有 1 張單輪到你簽\n・個人代墊｜') && it.text.includes('｜$4,000\n') && it.text.endsWith('\nhttps://dzy.mozhuting.com/#/approvals/sign'), '全文格式：標題、單種｜單位｜金額、網址', it.text);
  ok(!it.text.includes('目前共') && !it.text.includes(id), '只有 1 張：省略「目前共」；不寫單號');
  const r2 = claim(app);
  ok(r2.ok && r2.items.length === 0, '②同一輪再 claim → 空（已是 sending）', r2);
  app.now += 14 * MIN;
  ok(claim(app).items.length === 0, '14 分鐘內仍是 sending、不重送');
  ok(row(app, it.keys[0]).state === 'sending' && row(app, it.keys[0]).op === it.op, 'apv_notify 那列：sending、記 op');
  ok(eq(Object.keys(it).sort(), ['emp', 'keys', 'op', 'text', 'to']), 'items 欄位只有 emp／op／keys／to／text');
}

// ===== 2. 核准後下一關：只回第二關的人；mark sent =====
{
  const app = mk();
  const { id, r } = sendAndClaim(app, 'DZY902', 4000);
  ok(mark(app, [{ op: r.items[0].op, keys: r.items[0].keys, result: 'sent' }]).marked === 1 && row(app, r.items[0].keys[0]).state === 'sent' && row(app, r.items[0].keys[0]).done_at > 0, 'mark sent → 終態 sent');
  ok(decide(app, 'DZY916', id, 'approve').ok, '第一關核准');
  const c1 = claim(app);
  ok(c1.items.length === 0 && c1.stat.due === 1, '核准後同一刻 claim：新鍵先等 1 分鐘');
  app.now += 61 * 1000;
  const c2 = claim(app);
  ok(c2.items.length === 1 && c2.items[0].emp === 'DZY903' && eq(c2.items[0].keys, [`f:${id}#1#1#DZY903`]), '③核准第一關 → 只回第二關的人（營運總監），關卡序號 1', c2);
  ok(row(app, `f:${id}#1#0#DZY916`).state === 'sent', '第一關那把鍵仍是 sent，不變');
  mark(app, [{ op: c2.items[0].op, keys: c2.items[0].keys, result: 'dup' }]);
  ok(row(app, `f:${id}#1#1#DZY903`).state === 'sent', 'dup 也記 sent');
  ok(decide(app, 'DZY903', id, 'approve').ok, '往上簽完（4,000 的單只要區經理、營運總監兩關）');
  app.now += 5 * MIN;
  const c3 = claim(app);
  ok(c3.items.length === 0 && c3.stat.due === 0, '簽完（承辦中 handling）：不再發', c3);
}

// ===== 3. 本人自核那關不發、直接回下一關 =====
{
  const app = mk();
  const { id, r } = sendAndClaim(app, 'DZY904', 9000);   // 總經理送：總經理那關本人自核 → 下一關是董事長
  ok(r.items.length === 1 && r.items[0].emp === 'DZY906' && eq(r.items[0].keys, [`f:${id}#1#1#DZY906`]), '④送件人自核的關不發、直接回下一關（鍵的關卡序號是 1）', r);
  ok(!NT(app).some((x) => x.emp === 'DZY904'), '送件人本人沒有任何一列');
}

// ===== 4. 改派（新人一則）與改派回原人不重發 =====
{
  const app = mk();
  const { id, r } = sendAndClaim(app, 'DZY902', 4000);
  mark(app, [{ op: r.items[0].op, keys: r.items[0].keys, result: 'sent' }]);
  const re = (to) => post(app, 'DZY911', 'apvReassign', { id, rev: 1, step: 0, to, reason: '測試改派' });
  ok(re('DZY903').ok, '人資把第一關改派給營運總監');
  claim(app); app.now += 61 * 1000;
  const c = claim(app);
  ok(c.items.length === 1 && c.items[0].emp === 'DZY903' && eq(c.items[0].keys, [`f:${id}#1#0#DZY903`]), '⑤改派 → 新人一則（新 DZY → 新鍵）', c);
  mark(app, [{ op: c.items[0].op, keys: c.items[0].keys, result: 'sent' }]);
  ok(re('DZY916').ok, '再改派回原來那人');
  claim(app); app.now += 61 * 1000;
  const c2 = claim(app);
  ok(c2.items.length === 0 && NT(app).filter((x) => x.key === `f:${id}#1#0#DZY916`).length === 1 && row(app, `f:${id}#1#0#DZY916`).state === 'sent', '⑤改派回原人 → 舊鍵（已 sent）→ 不重發、不多一列', c2);
  ok(row(app, `f:${id}#1#0#DZY903`).state === 'gone' || row(app, `f:${id}#1#0#DZY903`).state === 'sent', '被改派走的人那把鍵：已送過的維持 sent');
}

// ===== 4b. 改派走又回：失敗等重試的 gone 鍵要復活；曾 sent、或 sending 中（可能已送出）的不重發 =====
{
  const away = (app, id, to) => post(app, 'DZY911', 'apvReassign', { id, rev: 1, step: 0, to, reason: '測試改派' });
  const settle = (app) => { claim(app); app.now += 61 * 1000; return claim(app); };
  // ① 第一次發送失敗（push_error、tries=1、等重試）→ 改派走 → 改派回 → 發 1 則
  const a = mk();
  const { id, r } = sendAndClaim(a, 'DZY902', 4000);
  const key = r.items[0].keys[0];
  mark(a, [{ op: r.items[0].op, keys: r.items[0].keys, result: 'push_error' }]);
  ok(row(a, key).state === 'pending' && row(a, key).tries === 1, '準備：第一次發送失敗，等重試（tries=1）');
  ok(away(a, id, 'DZY903').ok, '改派走');
  claim(a);
  ok(row(a, key).state === 'gone', '那一列記 gone', row(a, key));
  ok(away(a, id, 'DZY916').ok, '改派回同一人');
  const c = settle(a);
  ok(c.items.length === 1 && c.items[0].emp === 'DZY916' && c.items[0].keys.includes(key), '①失敗後改派走又回 → 復活，發 1 則', c);
  ok(row(a, key).tries === 0 && row(a, key).state === 'sending', '重試次數歸零（不會因此直接 failed）', row(a, key));
  // ② 已 sent 後改派走又回 → 不重發
  const b = mk();
  const s2 = sendAndClaim(b, 'DZY902', 4000);
  mark(b, [{ op: s2.r.items[0].op, keys: s2.r.items[0].keys, result: 'sent' }]);
  away(b, s2.id, 'DZY903'); claim(b); away(b, s2.id, 'DZY916');
  const c2 = settle(b);
  ok(!c2.items.some((i) => i.keys.includes(s2.r.items[0].keys[0])) && row(b, s2.r.items[0].keys[0]).state === 'sent', '②成功 sent 後改派走又回 → 不重發（原本的行為不變）', c2);
  // ③ sending 中（已送光復、mark 沒回來）改派走又回 → 不重發
  const d = mk();
  const s3 = sendAndClaim(d, 'DZY902', 4000);
  const k3 = s3.r.items[0].keys[0];
  away(d, s3.id, 'DZY903'); claim(d);
  ok(row(d, k3).state === 'gone', '準備：sending 中被改派走 → gone');
  away(d, s3.id, 'DZY916');
  const c3 = settle(d);
  ok(!c3.items.some((i) => i.keys.includes(k3)) && row(d, k3).state === 'gone', '③sending 中改派走又回 → 不重發（避免重複）', c3);
  ok(mark(d, [{ op: s3.r.items[0].op, keys: [k3], result: 'sent' }]).marked === 0, '晚到的 mark 仍不改 gone 的列');
}

// ===== 5. 退回再送：rev+1 再發 =====
{
  const app = mk();
  const { id, r } = sendAndClaim(app, 'DZY902', 4000);
  mark(app, [{ op: r.items[0].op, keys: r.items[0].keys, result: 'sent' }]);
  ok(decide(app, 'DZY916', id, 'reject', '重拍收據').ok, '退回');
  claim(app); app.now += 61 * 1000;
  ok(claim(app).items.length === 0, '退回後沒有人輪到簽 → 不發');
  ok(resubmit(app, 'DZY902', id, 4100).ok, '同仁修改再送出（rev 2）');
  claim(app); app.now += 61 * 1000;
  const c = claim(app);
  ok(c.items.length === 1 && eq(c.items[0].keys, [`f:${id}#2#0#DZY916`]) && c.items[0].text.includes('$4,100'), '⑥退回再送 → rev+1 新鍵再發（金額是新的）', c);
}

// ===== 6. 還沒發就撤回／作廢 → gone；已在 sending 時被核准完 → gone，晚到的 mark 不算 =====
{
  const app = mk();
  const id = send(app, 'DZY902', 4000).data.id;
  claim(app);
  ok(post(app, 'DZY902', 'apvWithdraw', { id, rev: 1, step: 0 }).ok, '送出後 1 分鐘內撤回');
  app.now += 61 * 1000;
  const c = claim(app);
  ok(c.items.length === 0 && row(app, `f:${id}#1#0#DZY916`).state === 'gone', '⑦還沒發就撤回 → gone、不回', c);
  const v = send(app, 'DZY902', 5000).data.id; claim(app);
  ok(post(app, 'DZY911', 'apvVoid', { id: v, rev: 1, step: 0, reason: '重複' }).ok, '作廢');
  app.now += 61 * 1000;
  ok(claim(app).items.length === 0 && row(app, `f:${v}#1#0#DZY916`).state === 'gone', '⑦還沒發就作廢 → gone、不回');
  const { id: id2, r } = sendAndClaim(app, 'DZY902', 1500);
  ok(decide(app, 'DZY916', id2, 'approve').ok, '已送出（sending）後主管在系統裡核准了');
  ok(claim(app).items.length === 0 && row(app, r.items[0].keys[0]).state === 'gone', '已不在現況 → gone');
  ok(mark(app, [{ op: r.items[0].op, keys: r.items[0].keys, result: 'sent' }]).marked === 0 && row(app, r.items[0].keys[0]).state === 'gone', '晚到的 mark 不改 gone 的列');
}

// ===== 7. 月底彙整清單 =====
{
  const app = mk();
  at(app, '2026-12-05 10:00');
  send(app, 'DZY902', 1500); send(app, 'DZY902', 1800);
  at(app, '2026-12-31 23:30');
  const g = app.sb.apvAdvMonthlyRun_(app.now);
  ok(g.ok && eq(g.created, ['ADM-202612-DZY902']), '月底產生一張清單', g);
  const before = claim(app); app.now += 61 * 1000;
  const c = claim(app);
  const mk1 = c.items.find((i) => i.keys.some((k) => k.startsWith('m:')));
  ok(mk1 && mk1.emp === 'DZY916' && mk1.keys.includes('m:ADM-202612-DZY902#1#0#DZY916') && mk1.keys.length === 3, '⑧月底清單 → 該關候選人一則（與同一人還在等的兩張單合併），鍵 m:<清單 id>#<rev>#<關卡序號>#<DZY>', c);
  ok(mk1.text.includes('月底代墊彙整 2026-12｜') && mk1.text.includes('｜共 2 筆 $3,300'), '月底行：月份｜單位｜共 N 筆 $合計', mk1.text);
  ok(before.stat.due >= 1, 'stat.due 含清單');
  const lst = rowsOf(app, 'apv_adv_monthly')[0];
  const gl = post(app, 'admin', 'apvAdvMonthlyGet', { id: lst.id }).data.list;
  ok(post(app, 'DZY916', 'apvAdvMonthlyDecide', { id: lst.id, rev: gl.rev, step: gl.step, decision: 'approve' }).ok, '區經理簽清單');
  mark(app, [{ op: mk1.op, keys: mk1.keys, result: 'sent' }]);
  ok(claim(app).items.length === 0, '簽完後（清單 done）不發');
}

// ===== 8. 本人簽名關、exception、handling 不發 =====
{
  const app = mk();
  const l = post(app, 'DZY902', 'apvSubmit', { client_id: 'c-leave-1', type: 'personnel', subject: 'DZY901', body: { kind: 'leave', effective: '2026-12-30', from: { unit: 'mala-gf', title: 'ft' }, to: {}, reason: '測試原因' }, files: [] });
  ok(l.ok && stepOf(app, l.data.id).route.steps[0].role === 'self_sign', '主管送離職單：第一關是本人簽名');
  claim(app); app.now += 61 * 1000;
  const c = claim(app);
  ok(c.items.length === 0 && c.stat.due === 0 && NT(app).length === 0, '⑨本人簽名關不發（也不留列）', c);
  const app2 = freshApp({ on: '1', monthly: '1', extra: EXTRA, people: peopleWith({ DZY916: null, DZY903: null, DZY905: null, DZY904: null, DZY906: null }) });
  seedMaps(app2); at(app2, '2026-12-23 10:00');
  const e = send(app2, 'DZY902', 1500);
  ok(e.ok && stepOf(app2, e.data.id).status === 'exception', '上面都沒人 → exception');
  claim(app2); app2.now += 61 * 1000;
  ok(claim(app2).items.length === 0 && NT(app2).length === 0, '⑨exception 不發');
  const app3 = mk();
  const { id } = sendAndClaim(app3, 'DZY902', 1500);
  decide(app3, 'DZY916', id, 'approve');
  const f = stepOf(app3, id);
  ok(f.status === 'handling', '1,500 的單簽完 → handling（待出帳）');
  claim(app3); app3.now += 61 * 1000;
  ok(claim(app3).items.length === 0 && claim(app3).stat.due === 0, '⑨handling 不發');
}

// ===== 9. 同一人兩張在 60 秒內 → 一則兩行、「目前共」對；超過 6 行；超過 20 把鍵 =====
{
  const app = mk();
  const a = send(app, 'DZY902', 1100).data.id;
  const r0 = claim(app);
  app.now += 30 * 1000;
  const b = send(app, 'DZY902', 1200).data.id;
  claim(app);
  app.now += 31 * 1000;
  const r1 = claim(app);
  ok(r1.items.length === 1 && r1.items[0].emp === 'DZY916' && r1.items[0].keys.length === 2 && r1.items[0].text.includes('有 2 張單輪到你簽\n') && !r1.items[0].text.includes('目前共') && r1.items[0].text.split('・').length === 3, '⑩同一人兩張在 60 秒內 → 一則兩行（連第二張還沒到 60 秒也併進來）', r1);
  ok(eq(r0.items, []) && NT(app).every((x) => x.state === 'sending' && x.op === r1.items[0].op), '兩列同一個 op');
  mark(app, [{ op: r1.items[0].op, keys: r1.items[0].keys, result: 'sent' }]);
  const c = send(app, 'DZY902', 1300).data.id, d = send(app, 'DZY902', 1400).data.id;
  claim(app); app.now += 61 * 1000;
  const r2 = claim(app);
  ok(r2.items.length === 1 && r2.items[0].keys.length === 2 && r2.items[0].text.includes('有 2 張單輪到你簽（目前共 4 張待簽）'), '⑩「目前共」＝此刻所有輪到他的關數（含已通知過的 2 張）', r2.items[0] && r2.items[0].text);
  mark(app, [{ op: r2.items[0].op, keys: r2.items[0].keys, result: 'sent' }]);
  void a; void b; void c; void d;
  // 超過 6 行
  for (let i = 0; i < 8; i++) send(app, 'DZY902', 1000 + i);
  claim(app); app.now += 61 * 1000;
  const r3 = claim(app);
  const t = r3.items[0].text;
  ok(r3.items.length === 1 && r3.items[0].keys.length === 8 && (t.match(/・/g) || []).length === 6 && t.includes('…另 2 張') && t.includes('（目前共 12 張待簽）'), '⑭超過 6 行 → 只列 6 行，「…另 2 張」，「目前共」數字對', t);
  ok(t.length <= 1000, '⑭全文 ≤ 1000 字');
  mark(app, [{ op: r3.items[0].op, keys: r3.items[0].keys, result: 'sent' }]);
  // 超過 20 把鍵：keys 只回 20 把（打卡端上限），其餘同 op，mark 靠 op 一起記
  for (let i = 0; i < 25; i++) send(app, 'DZY902', 1000 + i);
  claim(app); app.now += 61 * 1000;
  const r4 = claim(app);
  ok(r4.items.length === 1 && r4.items[0].keys.length === 20 && r4.items[0].text.includes('有 25 張單輪到你簽') && r4.items[0].text.includes('…另 19 張'), '一則 25 張：keys 只給 20 把、全文講 25 張', r4.items[0] && r4.items[0].text);
  const m = mark(app, [{ op: r4.items[0].op, keys: r4.items[0].keys, result: 'sent' }]);
  ok(m.marked === 25 && NT(app).filter((x) => x.state === 'sending').length === 0, 'mark 以 op 對列：25 列全記 sent', m);
}

// ===== 10. 沒有任何打卡對照的簽核人：照樣排進去、照樣送（to 空陣列、帶 DZY 編號），由打卡端用行政群綁定表查；to 的排序與過濾 =====
{
  const app = mk({ maps: { skip: ['DZY916'] } });
  const id = send(app, 'DZY902', 1500).data.id;
  const r0 = claim(app);
  const rw = row(app, `f:${id}#1#0#DZY916`);
  ok(r0.items.length === 0 && rw && rw.state === 'pending', '⑪沒有 confirmed 對照：照樣排進 pending（不先判 no_line、不記 no_map）', rw);
  app.now += 61 * 1000;
  const r1 = claim(app);
  ok(r1.items.length === 1 && r1.items[0].emp === 'DZY916' && eq(r1.items[0].to, []) && eq(r1.items[0].keys, [`f:${id}#1#0#DZY916`]), '⑪第 61 秒：仍送出，emp 是 DZY 編號、to 是空陣列', r1);
  mark(app, [{ op: r1.items[0].op, keys: r1.items[0].keys, result: 'sent' }]);
  ok(row(app, `f:${id}#1#0#DZY916`).state === 'sent', '⑪光復（行政群綁定表）回 sent → 記已發');
  // 光復回 no_line：記 no_line；同一把鍵不補發；之後「新輪到」的單才發
  const s2 = sendAndClaim(app, 'DZY902', 1600);
  mark(app, [{ op: s2.r.items[0].op, keys: s2.r.items[0].keys, result: 'no_line' }]);
  ok(row(app, s2.r.items[0].keys[0]).state === 'no_line', '光復回 no_line 才記 no_line');
  app.now += 60 * MIN;
  ok(claim(app).items.length === 0, '記了 no_line 的同一把鍵不補發（規格 D.4）');
  const s3 = sendAndClaim(app, 'DZY902', 1700);
  ok(s3.r.items.length === 1 && eq(s3.r.items[0].keys, [`f:${s3.id}#1#0#DZY916`]), '之後新輪到的單照發（人綁好了就收得到）', s3.r);
  const p = app.sb.apvNotifyPreview_(app.now);
  ok(p.ok && p.people >= 1 && p.noMap >= 1, 'preview：沒有打卡對照的人也算進人數，另回報其中有幾人沒有對照', p);
  const app2 = mk({ maps: { skip: ['DZY916'], extraRows: [
    ['DZY916', 'gf', 'S-05', 'support', 'confirmed'], ['DZY916', 'hq', 'HQ-16', 'home', 'confirmed'], ['DZY916', 'mztjs', 'M-02', 'support', 'candidate'],
    ['DZY916', 'xx', 'X-01', 'support', 'confirmed'], ['DZY916', 'cf', 'C-03', 'support', 'confirmed'], ['DZY916', 'mztmc', 'M-09', 'support', 'confirmed'] ] } });
  const s = sendAndClaim(app2, 'DZY902', 1500);
  ok(eq(s.r.items[0].to, [{ store: 'hq', emp_id: 'HQ-16' }, { store: 'cf', emp_id: 'C-03' }, { store: 'gf', emp_id: 'S-05' }, { store: 'mztmc', emp_id: 'M-09' }]), 'to：只放 confirmed 且打卡端認得的店；主店在前', s.r.items[0].to);
}

// ===== 11. mark：結果碼、重試間隔、第 6 次 failed、整批錯不加 tries =====
{
  const cases = [['sent', 'sent'], ['dup', 'sent'], ['no_line', 'no_line'], ['push_rejected', 'rejected'], ['cap', 'capped']];
  cases.forEach(([res, st]) => {
    const app = mk();
    const { r } = sendAndClaim(app, 'DZY902', 1500);
    mark(app, [{ op: r.items[0].op, keys: r.items[0].keys, result: res }]);
    const x = NT(app)[0];
    ok(x.state === st && x.tries === 0 && x.done_at > 0, `⑫mark ${res} → ${st}（終態、不加 tries）`, x);
  });
  const app = mk();
  const { r } = sendAndClaim(app, 'DZY902', 1500);
  const key = r.items[0].keys[0], op = r.items[0].op;
  const delays = [5, 15, 45, 120, 360];
  let okAll = true;
  for (let i = 0; i < 5; i++) {
    const t0 = app.now;
    mark(app, [{ op, keys: [key], result: i % 2 ? 'quota' : 'push_error' }]);
    const x = row(app, key);
    if (!(x.state === 'pending' && x.tries === i + 1 && x.next_at === t0 + delays[i] * MIN)) { okAll = false; ok(false, `第 ${i + 1} 次失敗的退避不對`, x); }
    app.now = t0 + delays[i] * MIN - 1000;
    if (claim(app).items.length !== 0) { okAll = false; ok(false, '還沒到時間就發了'); }
    app.now = t0 + delays[i] * MIN;
    const c = claim(app);
    if (c.items.length !== 1 || c.items[0].op !== op) { okAll = false; ok(false, '到時間沒有用同一個 op 重發', c); }
  }
  ok(okAll, '⑫失敗後依序等 5、15、45 分鐘、2、6 小時再發（同一把鍵、同一個 op）');
  mark(app, [{ op, keys: [key], result: 'push_error' }]);
  const fx = row(app, key);
  ok(fx.state === 'failed' && fx.tries === 6 && fx.done_at > 0, '⑫第 6 次失敗 → failed（終態）', fx);
  app.now += 24 * 60 * MIN;
  const cf = claim(app);
  ok(cf.items.length === 0 && cf.stat.failed7d === 1, 'failed 後不再發；stat.failed7d＝1', cf.stat);
  // 整批錯：不加 tries，30 分鐘後再試
  const app2 = mk();
  const s2 = sendAndClaim(app2, 'DZY902', 1500);
  ['hub_off', 'hub_unauthorized', 'hub_bad_version', 'hub_unknown_action', 'hub_not_configured'].forEach((code) => {
    const t0 = app2.now;
    const it = (claim(app2).items[0]) || s2.r.items[0];
    mark(app2, [{ op: it.op, keys: it.keys, result: code }]);
    const x = NT(app2)[0];
    ok(x.state === 'pending' && x.tries === 0 && x.next_at === t0 + 30 * MIN && x.last_code === code, `⑫${code} → 不加 tries、30 分鐘後再試`, x);
    app2.now = t0 + 30 * MIN;
  });
  const t1 = app2.now;
  const itx = claim(app2).items[0];
  mark(app2, [{ op: itx.op, keys: itx.keys, result: 'hub_timeout' }]);
  ok(NT(app2)[0].tries === 1 && NT(app2)[0].next_at === t1 + 5 * MIN, '⑫hub_timeout 照一般重試（tries+1、5 分鐘）');
  ok(mark(app2, [{ op: 'f'.repeat(32), keys: [], result: 'sent' }, null, { keys: [], result: 'sent' }]).marked === 0 && mark(app2, 'x').error === 'bad_request', 'mark：不認得的 op、壞輸入不影響別列；results 不是陣列 → bad_request');
}

// ===== 12. sending 逾 15 分鐘 → 沿用原 op、自成一組 =====
{
  const app = mk();
  const { id, r } = sendAndClaim(app, 'DZY902', 1500);
  const op = r.items[0].op;
  app.now += 14 * MIN + 59 * 1000;
  ok(claim(app).items.length === 0, '未滿 15 分鐘：不重送');
  const id2 = send(app, 'DZY902', 1600).data.id;
  claim(app); app.now += 61 * 1000;   // 離上次 claim 已超過 15 分鐘
  const c = claim(app);
  const old = c.items.find((i) => i.op === op), fresh = c.items.find((i) => i.op !== op);
  ok(c.items.length === 2 && old && eq(old.keys, [`f:${id}#1#0#DZY916`]) && fresh && eq(fresh.keys, [`f:${id2}#1#0#DZY916`]), '⑫sending 逾 15 分鐘：沿用原 op、自成一組；新來的另成一組', c);
  ok(row(app, `f:${id}#1#0#DZY916`).claim_at === app.now, '重送後 claim_at 更新');
}

// ===== 13. 人事異動：不帶金額、不帶異動類別；全文不含姓名 =====
{
  const app = mk();
  const rz = post(app, 'DZY902', 'apvSubmit', { client_id: 'c-raise-1', type: 'personnel', subject: 'DZY901', body: { kind: 'raise', effective: '2026-12-30', from: { unit: 'mala-gf', title: 'ft', pay: 30000 }, to: { pay: 32000 }, reason: '測試原因' }, files: [] });
  ok(rz.ok, '送調薪單');
  claim(app); app.now += 61 * 1000;
  const c = claim(app);
  const t = c.items[0].text;
  ok(c.items.length === 1 && c.items[0].emp === 'DZY904' && t.includes('・人事異動｜') && !/\$|30,?000|32,?000|調薪|加薪|薪|raise|transfer|leave|離職|調動/.test(t), '⑬人事異動那行沒有金額、沒有類別', t);
  const app2 = mk();
  send(app2, 'DZY902', 4000); send(app2, 'DZY907', 3500);
  claim(app2); app2.now += 61 * 1000;
  const c2 = claim(app2);
  const names = PEOPLE.map((p) => p[1]);
  ok(c2.items.length >= 1 && c2.items.every((i) => !names.some((n) => i.text.includes(n)) && !/DZY\d/.test(i.text) && i.text.length <= 1000), '⑭全文不含任何人名、不含編號、≤ 1000 字');
}

// ===== 14. 開關關＝不建分頁（.gs 只在 claim 才建；其餘函式都不建）=====
{
  const app = mk();
  const id = send(app, 'DZY902', 4000).data.id;
  decide(app, 'DZY916', id, 'approve');
  const x = send(app, 'DZY902', 1500).data.id;
  post(app, 'DZY902', 'apvWithdraw', { id: x, rev: 1, step: 0 });
  const y = send(app, 'DZY902', 2500).data.id; decide(app, 'DZY903', y, 'reject', '重拍'); resubmit(app, 'DZY902', y, 2600);
  post(app, 'DZY911', 'apvReassign', { id: y, rev: 2, step: 0, to: 'DZY903', reason: '測試' });
  at(app, '2026-12-31 23:30'); app.sb.apvAdvMonthlyRun_(app.now);
  ok(!app.sheets.apv_notify, '⑮開關關（mini 不呼叫）：送單、核准、退回再送、改派、撤回、月底產生，全程不會建 apv_notify 分頁');
  const p = app.sb.apvNotifyPreview_(app.now);
  ok(p.ok && p.people >= 1 && !app.sheets.apv_notify, 'preview（dry 模式）是唯讀：算得出人數、行數，不建分頁', p);
  const before = J(app.sheets.apv_forms._data);
  claim(app);
  ok(J(app.sheets.apv_forms._data) === before, 'claim 不寫回單子（apv_forms 逐格不變）');
  const app2 = freshApp({ on: '1', monthly: '1' });
  ok(typeof app2.sb.apvNotifyClaim_ === 'undefined', '沒載入 ApprovalNotify.gs 時（預設 harness）完全沒有這些函式');
}

// ===== 15. 補發（開關第一次打開時已經在等的單）：每人合併一則；可設不補發 =====
{
  const app = mk();
  const ids = [send(app, 'DZY902', 1100).data.id, send(app, 'DZY902', 1200).data.id, send(app, 'DZY902', 4000).data.id];
  send(app, 'DZY907', 3500);   // 另一位簽核人的單
  at(app, '2026-12-23 18:00');   // 單早就在等了
  const c0 = claim(app);
  ok(c0.items.length === 0 && NT(app).length >= 4, '第一次 claim：新鍵都先等 1 分鐘');
  app.now += 61 * 1000;
  const c = claim(app);
  const m916 = c.items.find((i) => i.emp === 'DZY916');
  ok(m916 && m916.keys.length === 3 && m916.text.includes('有 3 張單輪到你簽') && c.items.filter((i) => i.emp === 'DZY916').length === 1, '補發：同一人在等的 3 張合併成一則', c);
  ok(c.items.every((i, k, a) => a.findIndex((x) => x.emp === i.emp) === k), '每人最多一則');
  // 不補發設定：第一次 claim 把當下在等的單全記 seeded；之後新來的照常發
  const app2 = mk();
  const old1 = send(app2, 'DZY902', 1100).data.id;
  const c1 = claim(app2, { backfill: false });
  ok(c1.items.length === 0 && NT(app2).every((x) => x.state === 'seeded'), '設定不補發：第一次 claim 把當下在等的單記成 seeded', states(app2));
  app2.now += 61 * 1000;
  ok(claim(app2).items.length === 0, 'seeded 不會發');
  const nw = send(app2, 'DZY902', 1300).data.id;
  claim(app2, { backfill: false }); app2.now += 61 * 1000;
  const c2 = claim(app2, { backfill: false });
  ok(c2.items.length === 1 && eq(c2.items[0].keys, [`f:${nw}#1#0#DZY916`]) && c2.items[0].text.includes('有 1 張單輪到你簽（目前共 2 張待簽）'), '第一次之後新來的單照常發（opts 只在分頁剛建時有用）', c2);
  void old1;
}

// ===== 16. 保留：終態超過 120 天的列順手刪（一次最多 200）；stat =====
{
  const app = mk();
  const { r } = sendAndClaim(app, 'DZY902', 1500);
  mark(app, [{ op: r.items[0].op, keys: r.items[0].keys, result: 'no_line' }]);
  const sh = app.sheets.apv_notify;
  // 塞 250 列很舊的終態
  const hdr = sh._data[0];
  for (let i = 0; i < 250; i++) {
    const o = { key: 'f:APV-250101-' + String(i).padStart(3, '0') + '#1#0#DZY901', kind: 'f', ref_id: 'APV-250101-' + i, rev: 1, step: 0, emp: 'DZY901', state: 'sent', op: 'a'.repeat(32), tries: 0, next_at: 0, last_code: '', created_at: 1, claim_at: 1, done_at: app.now - (121 * 24 * 60 * MIN) - i };
    sh._data.push(hdr.map((h) => (o[h] === undefined ? '' : o[h])));
  }
  const c1 = claim(app);
  ok(NT(app).filter((x) => x.key.startsWith('f:APV-250101')).length === 50 && NT(app).some((x) => x.state === 'no_line') && c1.stat.noLine7d === 1, '第一輪最多刪 200 列舊的；新的 no_line 留著；stat.noLine7d＝1', c1.stat);
  claim(app);
  ok(NT(app).length === 1, '下一輪刪完（只剩 1 列）');
  ok(app.sheets.apv_notify._data.length >= 2, '分頁還在');
}

// ===== 17. 500 張簽核中的單，claim 一輪 < 1 秒 =====
{
  const app = mk();
  send(app, 'DZY902', 4000);
  const fr = app.sheets.apv_forms._data;
  const base = fr[1].slice();
  const idc = fr[0].indexOf('id'), cc = fr[0].indexOf('client_id');
  for (let i = 0; i < 499; i++) { const r = base.slice(); r[idc] = 'APV-261223-9' + String(i).padStart(3, '0'); r[cc] = 'client-bulk-' + i; fr.push(r); }
  const t0 = Date.now();
  const r = claim(app);
  const ms = Date.now() - t0;
  app.now += 61 * 1000;
  const t1 = Date.now();
  const r2 = claim(app);
  const ms2 = Date.now() - t1;
  ok(r.stat.due === 500 && r2.items.length === 1 && r2.items[0].keys.length === 20 && r2.items[0].text.includes('有 500 張單輪到你簽') && ms < 1000 && ms2 < 1000, `⑯500 張簽核中的單：claim 一輪 < 1 秒（${ms}ms／${ms2}ms）`, { ms, ms2, due: r.stat.due });
}

// ===== 18. 契約：函式不進 Code.gs 分派表、readActions、dryrun；沒讀新的 Script Property =====
{
  const code = fs.readFileSync(path.join(GS_DIR, 'Code.gs'), 'utf8');
  ok(!/apvNotify/.test(code), '⑮Code.gs 沒有 apvNotify');
  ok(!/apvNotify/i.test(JSON.stringify(READ_ACTIONS)) && !/apvNotify/i.test(fs.readFileSync(path.join(GS_DIR, '..', '..', 'platform', 'dryrun.js'), 'utf8')), '⑮dryrun.js（含 READ_ACTIONS）沒有 apvNotify');
  const gs = fs.readFileSync(path.join(GS_DIR, 'ApprovalNotify.gs'), 'utf8');
  ok(!/getProperty|PropertiesService/.test(gs), '平台 .gs 不讀任何 Script Property（開關全在 mini .env）');
  ok(!/UrlFetchApp|setTrigger|ScriptApp/.test(gs), '平台 .gs 不對外連線、不設觸發器');
  const app = mk();
  const call = (action) => JSON.parse(app.sb.doPost({ postData: { contents: J({ action, token: app.tok.admin, payload: {} }) } }).getContent());
  const base = call('noSuchAction_');
  ok(base.ok === false && ['apvNotifyClaim_', 'apvNotifyMark_', 'apvNotifyPreview_'].every((a) => eq(call(a), base)) && !app.sheets.apv_notify, '打 doPost 呼叫三支 apvNotify*_ → 與不存在的動作同一個回應（不支援）、不建分頁', base);
}

done();
