// node test/apv-notify-exec13.mock.test.mjs —— 表單簽核通知 v1.3「每天彙整」（docs/approvals/line-notify-spec.md J 節）
//   名單上的人：表單簽核新事項也不即時發，跟出勤一樣只在「名單時段」（預設 07:00）發；有新事項才發、內容是當下全部待辦；
//   opts.execOnly＝只處理名單上的人（mini 在 08:00 前呼叫），名單外的人的列一個字都不動。
// ⚠ 姓名、編號全是假資料（DZY9xx）；dzy 是 public repo。
'use strict';
import { freshApp, PEOPLE, J, eq, counter, send, rowsOf, tp } from './fixtures/apv-adv-harness.mjs';

const { ok, done } = counter();
const EXTRA = ['StaffClock.gs', 'ApprovalNotify.gs'];
const MIN = 60 * 1000;
const at = (app, s) => { app.now = tp(s); };
const claim = (app, opts, limit) => app.sb.apvNotifyClaim_(app.now, limit || 20, opts);
const mark = (app, r) => app.sb.apvNotifyMark_(r.items.map((i) => ({ op: i.op, keys: i.keys, result: 'sent' })), app.now);
const NT = (app) => rowsOf(app, 'apv_notify').filter((r) => r.key !== '');
const rowsOfEmp = (app, emp) => J(NT(app).filter((r) => r.emp === emp));
const stateOf = (app, emp) => NT(app).filter((r) => r.emp === emp).map((r) => r.state);

function seedMaps(app) {
  const H = app.sb.CLK_MAP_HEADERS;
  const rows = [H.slice()];
  PEOPLE.forEach((p) => { const r = H.map(() => ''); r[0] = p[0]; r[1] = 'hq'; r[2] = 'HQ-' + p[0].slice(3); r[3] = 'home'; r[4] = 'confirmed'; r[6] = 'TRUE'; rows.push(r); });
  const sh = app.sb.SpreadsheetApp.getActive().insertSheet('staff_clock');
  sh.getRange(1, 1, rows.length, H.length).setValues(rows);
}
const mk = (when) => { const app = freshApp({ on: '1', monthly: '1', extra: EXTRA }); seedMaps(app); at(app, when || '2026-12-23 10:00'); return app; };
// mkS：另外先跑一輪正常 claim 把 apv_notify 分頁建好（正式機的分頁早就存在；execOnly 在分頁還沒建時什麼都不做）
const mkS = (when) => { const app = mk(when); claim(app); return app; };
const E1 = 'DZY905', E2 = 'DZY906';
const REQ = (id, kind, date, store) => ({ store: store === undefined ? 'mztrg' : store, id, kind, date });
const A = (reqs, hours) => ({ ok: true, reqs, hours });
// v1.3 的預設：不帶 formInstant（表單也等時段）；slots 不帶＝預設 07:00
const EX = (o, top) => Object.assign({ exec: Object.assign({ emps: [E1, E2], att: {} }, o || {}) }, top || {});
const ONLY = (o) => EX(o, { execOnly: true });
const after = (r, emp) => r.items.find((i) => i.emp === emp);
const ATT1 = { [E1]: A([REQ('R-1', 'ot', '2026-12-22')]), [E2]: A([]) };

// ===== (a) 06:59 名單上的人有新代墊單 → 不發；07:00 → 發一則，含表單段與出勤段 =====
{
  const app = mkS('2026-12-24 06:50');
  send(app, 'DZY903', 50000);                         // → E1（執行長）
  const o = { att: ATT1 };
  const c0 = claim(app, ONLY(o));
  ok(c0.ok && c0.items.length === 0, '(a)06:50 來一張新代墊單（名單時段 claim）：只建列、不發', c0);
  const fr = NT(app).find((r) => r.kind === 'f' && r.emp === E1);
  ok(fr && fr.state === 'pending' && fr.next_at === tp('2026-12-24 07:00'), '(a)表單列 next_at＝今天 07:00（不是 1 分鐘後）', fr);
  at(app, '2026-12-24 06:59'); ok(claim(app, ONLY(o)).items.length === 0, '(a)06:59 不發');
  at(app, '2026-12-24 07:00');
  const c1 = claim(app, ONLY(o));
  const t = c1.items[0] && c1.items[0].text;
  ok(c1.items.length === 1 && c1.items[0].emp === E1 && c1.items[0].fmt === 'exec' && /一、表單簽核（1 張，新 1）/.test(t) && /二、出勤申請（1 件，新 1）/.test(t) && t.endsWith('\nhttps://dzy.mozhuting.com/#/todo'), '(a)07:00 發一則：含表單段與出勤段', t);
  ok(c1.items[0].keys.some((k) => k.startsWith('f:')) && c1.items[0].keys.some((k) => k.startsWith('r:')), '(a)keys 有表單鍵也有出勤鍵');
  mark(app, c1);
  ok(NT(app).every((r) => r.state === 'sent'), '(a)mark sent');
}

// ===== (b) 07:00 那一輪名單外的人排隊中的表單新事項 → 不發、列不動；08:00 才發 =====
{
  const app = mk('2026-12-24 05:00');
  send(app, 'DZY902', 4000);                          // → DZY916（名單外）
  claim(app, EX({ att: ATT1 }));                      // 正常一輪（建列；等價於前一天晚上 21:59 之前建好、還沒發的列）
  const before916 = rowsOfEmp(app, 'DZY916');
  ok(stateOf(app, 'DZY916').join() === 'pending' && JSON.parse(before916)[0].next_at === tp('2026-12-24 05:01'), '(b)準備：DZY916 的列 pending、next_at 早就到了（排隊中）', before916);
  send(app, 'DZY902', 4100);                          // 07:00 前又來一張名單外的新單（還沒有列）
  send(app, 'DZY903', 50000);                         // 名單上的人的新單
  at(app, '2026-12-24 06:50');
  const cEarly = claim(app, ONLY({ att: ATT1 }));
  at(app, '2026-12-24 07:00');
  const c7 = claim(app, ONLY({ att: ATT1 }));
  ok(c7.items.length === 1 && c7.items[0].emp === E1, '(b)07:00 名單時段 claim：只回名單上的人（不含 DZY916 排隊中的那張）', c7.items.map((i) => i.emp));
  ok(rowsOfEmp(app, 'DZY916') === before916, '(b)DZY916 的列一個字都沒變（沒有新列、state／next_at／op／tries 不變；新來的那張也沒建列）', rowsOfEmp(app, 'DZY916'));
  ok(cEarly.items.length === 0, '(b)06:50 那輪也沒有東西');
  // 同時有「停了一陣的 sending」：名單外的 stale sending 也不碰
  const app2 = mk('2026-12-24 05:00');
  send(app2, 'DZY902', 4000);
  claim(app2); app2.now += 61 * 1000;
  const sent1 = claim(app2);
  ok(sent1.items.length === 1 && sent1.items[0].emp === 'DZY916', '(b)準備：另一個情境，DZY916 已 sending');
  at(app2, '2026-12-24 07:00');
  const s916 = rowsOfEmp(app2, 'DZY916');
  ok(claim(app2, ONLY({ att: { [E1]: A([]), [E2]: A([]) } })).items.length === 0 && rowsOfEmp(app2, 'DZY916') === s916, '(b)名單時段 claim 不碰名單外 sending（逾 15 分鐘也不重送）');
  // 08:00 正常一輪才發名單外的
  at(app, '2026-12-24 08:00');
  const c8 = claim(app, EX({ att: ATT1 }));
  ok(c8.items.some((i) => i.emp === 'DZY916' && i.fmt === undefined && i.text.startsWith('【表單簽核】有 2 張單輪到你簽')), '(b)08:00 正常一輪：DZY916 收到原格式（合併 2 張，無 fmt）', c8.items.map((i) => [i.emp, i.text.slice(0, 20)]));
  // 名單外的人的文字／鍵與名單沒設時逐字相同（同一份資料、同一時間）
  const ref = mk('2026-12-24 05:00');
  send(ref, 'DZY902', 4000); claim(ref); send(ref, 'DZY902', 4100); send(ref, 'DZY903', 50000);
  at(ref, '2026-12-24 08:00');
  const rr = claim(ref);
  ok(eq(rr.items.find((i) => i.emp === 'DZY916'), c8.items.find((i) => i.emp === 'DZY916')), '(b)08:00 DZY916 那則與「名單沒設」的結果逐字相同');
}

// ===== (b2) execOnly 的邊界：沒名單＝什麼都不做；分頁還沒建不建；不刪舊列 =====
{
  const app = mk('2026-12-24 07:00');
  send(app, 'DZY902', 4000);
  const r0 = claim(app, { execOnly: true });
  ok(r0.ok && r0.items.length === 0 && !app.sheets.apv_notify, '(b2)execOnly 沒給名單：不建分頁、不回東西', r0);
  const r1 = claim(app, ONLY({ att: ATT1 }));
  ok(r1.ok && r1.items.length === 0 && !app.sheets.apv_notify, '(b2)分頁還沒建：execOnly 不建（第一次 claim 的 backfill 規則留給正常那一輪）', r1);
  claim(app, EX({ att: ATT1 }));   // 正常一輪建分頁
  const sh = app.sheets.apv_notify, hdr = sh._data[0];
  const o = { key: 'f:APV-250101-001#1#0#DZY901', kind: 'f', ref_id: 'APV-250101-001', rev: 1, step: 0, emp: 'DZY901', state: 'sent', op: 'a'.repeat(32), tries: 0, next_at: 0, last_code: '', created_at: 1, claim_at: 1, done_at: app.now - 121 * 24 * 60 * MIN };
  sh._data.push(hdr.map((h) => (o[h] === undefined ? '' : o[h])));
  claim(app, ONLY({ att: ATT1 }));
  ok(NT(app).some((r) => r.key === o.key), '(b2)execOnly 不順手刪名單外的舊終態列');
  claim(app, EX({ att: ATT1 }));
  ok(!NT(app).some((r) => r.key === o.key), '(b2)正常一輪才刪（原行為）');
}

// ===== (c) 10:00 來一張新代墊單 → 當天不發；隔天 07:00 發；(d) 隔天 07:00 沒有新事項、仍有舊的 → 不發 =====
{
  const app = mk('2026-12-23 10:00');
  send(app, 'DZY903', 50000);
  const o = { att: { [E1]: A([]), [E2]: A([]) } };
  ['10:00', '10:05', '12:00', '15:00', '21:55'].forEach((h) => { at(app, '2026-12-23 ' + h); ok(claim(app, EX(o)).items.length === 0, `(c)${h}：不發`); });
  const row = NT(app).find((r) => r.emp === E1);
  ok(row.next_at === tp('2026-12-24 07:00'), '(c)next_at＝隔天 07:00', row);
  at(app, '2026-12-24 07:00');
  const c1 = claim(app, ONLY(o));
  ok(c1.items.length === 1 && after(c1, E1).text.includes('一、表單簽核（1 張，新 1）') && !after(c1, E1).text.includes('出勤申請'), '(c)隔天 07:00 發一則（只有表單段）', c1.items);
  mark(app, c1);
  // (d) 隔天 07:00 沒有新事項、單還在簽（舊的）
  at(app, '2026-12-25 07:00');
  const c2 = claim(app, ONLY(o));
  ok(c2.items.length === 0 && c2.stat.due === 1, '(d)再隔天 07:00：沒有新事項、仍有舊的待簽 → 不發', c2);
  at(app, '2026-12-25 07:30'); ok(claim(app, EX(o)).items.length === 0, '(d)之後一整天都不發');
  // 工時行不觸發
  const o2 = { att: { [E1]: A([], { approve: 3, ym: '2026-12' }), [E2]: A([]) } };
  at(app, '2026-12-26 07:00'); ok(claim(app, ONLY(o2)).items.length === 0, '(d)只有「工時未核定」→ 不觸發');
  // 一天最多一則：07:00 發完後 07:03 又來新單 → 隔天
  const app3 = mkS('2026-12-24 06:30');
  send(app3, 'DZY903', 50000); claim(app3, ONLY(o)); at(app3, '2026-12-24 07:00');
  const s1 = claim(app3, ONLY(o)); mark(app3, s1);
  ok(s1.items.length === 1, '(d)準備：07:00 發了一則');
  at(app3, '2026-12-24 07:03'); send(app3, 'DZY904', 9000); send(app3, 'DZY904', 60000);   // → E2
  claim(app3, ONLY(o));
  at(app3, '2026-12-24 07:30'); ok(claim(app3, ONLY(o)).items.length === 0, '(d)07:03 才來的新單：當天不再發第二則（每人每天最多一則）');
  at(app3, '2026-12-24 20:00'); ok(claim(app3, EX(o)).items.length === 0, '(d)一整天都沒有');
  at(app3, '2026-12-25 07:00');
  const nx = claim(app3, ONLY(o));
  ok(nx.items.length === 1 && nx.items[0].emp === E2 && /一、表單簽核（2 張，新 2）/.test(nx.items[0].text), '(d)隔天 07:00 才發（E2 兩張新單）', nx.items);
}

// ===== (e) formInstant＝true → 名單上的人的表單恢復即時（出勤仍等時段）；名單外一律即時 =====
{
  const app = mk('2026-12-23 10:00');
  send(app, 'DZY903', 50000);
  const o = { formInstant: true, att: { [E1]: A([REQ('R-1', 'ot', '2026-12-22')]), [E2]: A([]) } };
  claim(app, EX(o));
  const f = NT(app).find((r) => r.kind === 'f' && r.emp === E1), r = NT(app).find((x) => x.kind === 'r');
  ok(f.next_at === app.now + 60 * 1000 && r.next_at === tp('2026-12-24 07:00'), '(e)表單 next_at＝1 分鐘後、出勤 next_at＝隔天 07:00', [f.next_at - app.now, r.next_at]);
  app.now += 61 * 1000;
  const c = claim(app, EX(o));
  ok(c.items.length === 1 && c.items[0].emp === E1 && c.items[0].keys.some((k) => k.startsWith('r:')), '(e)61 秒後發出，順帶帶走出勤新鍵', c.items);
  // 預設（不帶 formInstant）時，名單外的人同一輪仍然是 1 分鐘
  const app2 = mk('2026-12-23 10:00');
  send(app2, 'DZY902', 4000); send(app2, 'DZY903', 50000);
  claim(app2, EX({ att: ATT1 }));
  const rows = NT(app2);
  ok(rows.find((x) => x.emp === 'DZY916').next_at === app2.now + 60 * 1000 && rows.find((x) => x.emp === E1).next_at === tp('2026-12-24 07:00'), '(e)預設：名單外 1 分鐘、名單上的人等隔天 07:00');
  const sh = mk('2026-12-23 10:00');
  const bad = [true, 1, 'true', '1', null].map((v) => { const a = mk('2026-12-23 10:00'); send(a, 'DZY903', 50000); claim(a, EX({ formInstant: v, att: ATT1 })); return NT(a).find((x) => x.kind === 'f').next_at > tp('2026-12-24 06:00'); });
  ok(eq(bad, [false, true, true, true, true]), '(e)formInstant 只認布林 true（其他值＝不即時）', bad);
  void sh;
}

// ===== (f) 07:00 時 mini 重啟中、07:20 才起來 → 補發一次 =====
{
  const app = mkS('2026-12-24 06:50');
  send(app, 'DZY903', 50000);
  const o = { att: ATT1 };
  claim(app, ONLY(o));            // 06:50 建列
  at(app, '2026-12-24 07:20');    // 07:00 那幾輪沒跑
  const c = claim(app, ONLY(o));
  ok(c.items.length === 1 && c.items[0].emp === E1, '(f)07:20 才跑：補發一次', c.items);
  mark(app, c);
  at(app, '2026-12-24 07:25');
  ok(claim(app, ONLY(o)).items.length === 0, '(f)補發後不再發');
  // 更晚（mini 到 08:00 以後才起來）走正常一輪也補發
  const b = mkS('2026-12-24 06:50');
  send(b, 'DZY903', 50000); claim(b, ONLY(o)); at(b, '2026-12-24 08:05');
  ok(claim(b, EX(o)).items.length === 1, '(f)08:05 正常一輪也補發');
  // 失敗重試：照舊退避
  const d = mkS('2026-12-24 06:50');
  send(d, 'DZY903', 50000); claim(d, ONLY(o)); at(d, '2026-12-24 07:00');
  const r1 = claim(d, ONLY(o));
  d.sb.apvNotifyMark_(r1.items.map((i) => ({ op: i.op, keys: i.keys, result: 'push_error' })), d.now);
  at(d, '2026-12-24 07:04'); ok(claim(d, ONLY(o)).items.length === 0, '(f)失敗後 5 分鐘內不重試');
  at(d, '2026-12-24 07:06'); ok(claim(d, ONLY(o)).items.length === 1, '(f)5 分鐘後重試（07:06）');
}

// ===== (h) 時段設定：06:00–21:30 可收；其餘（05:59、25:00、21:31…）忽略並退回預設 07:00 =====
{
  const slotsOf = (slots) => { const a = mk(); return a.sb.apvNotifyExecCfg_(a.sb.apvEnter_Anon_(), EX({ slots })).slots; };
  const mins = (...hm) => hm.map((s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; });
  ok(eq(slotsOf(undefined), mins('07:00')), '(h)沒設 → 預設 07:00');
  ok(eq(slotsOf(['05:59', '25:00']), mins('07:00')), '(h)05:59、25:00 都不合格 → 退回預設 07:00');
  ok(eq(slotsOf(['05:59', '06:00', '21:30', '21:31', 'x', '', '7', '07:60']), mins('06:00', '21:30')), '(h)06:00 與 21:30 合格（含邊界）、其餘丟掉');
  ok(eq(slotsOf(['15:00', '07:00', '07:00', '12:00', '09:00', '18:00']), mins('07:00', '09:00', '12:00', '15:00')), '(h)最多 4 個、去重、排序');
  const app = mk('2026-12-23 10:00');
  send(app, 'DZY903', 50000);
  claim(app, EX({ slots: ['05:59', '25:00'], att: ATT1 }));
  ok(NT(app).find((r) => r.kind === 'f').next_at === tp('2026-12-24 07:00'), '(h)用在實際 next_at：不合格的時段 → 隔天 07:00');
  const b = mk('2026-12-23 10:00');
  send(b, 'DZY903', 50000);
  claim(b, EX({ slots: ['06:00'], att: ATT1 }));
  ok(NT(b).find((r) => r.kind === 'f').next_at === tp('2026-12-24 06:00'), '(h)06:00 可用');
}

// ===== 多時段：表單與出勤都跟著時段；兩個時段各最多一則 =====
{
  const app = mk('2026-12-24 07:10');
  send(app, 'DZY903', 50000);
  const o = { slots: ['07:00', '15:00'], att: ATT1 };
  claim(app, EX(o));
  ok(NT(app).filter((r) => r.emp === E1).every((r) => r.next_at === tp('2026-12-24 15:00')), '多時段：07:10 來的 → 下一個 15:00');
  at(app, '2026-12-24 15:00');
  ok(claim(app, EX(o)).items.length === 1, '多時段：15:00 發');
}

// ===== 平台 claim 沒給 execOnly／給別的值：行為與 v1.2 相同（名單外的人照發） =====
{
  const app = mkS('2026-12-24 05:00');
  send(app, 'DZY902', 4000);
  claim(app, EX({ att: ATT1 }));
  at(app, '2026-12-24 07:00');
  ok(claim(app, Object.assign(EX({ att: ATT1 }), { execOnly: 'yes' })).items.some((i) => i.emp === 'DZY916'), 'execOnly 只認布林 true（其他值＝正常一輪）');
  const app2 = mkS('2026-12-24 05:00');
  send(app2, 'DZY902', 4000); claim(app2); at(app2, '2026-12-24 07:00');
  ok(claim(app2, { execOnly: true, backfill: true }).items.length === 0 && stateOf(app2, 'DZY916').join() === 'pending', '沒名單的 execOnly：不發任何人');
}

done();
