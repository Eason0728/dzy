// node test/apv-notify-execonly.mock.test.mjs —— 表單簽核通知 v1.4「名單專屬模式」的平台端（docs/approvals/line-notify-spec.md K 節）
//   ①claim 在 execOnly 時只清名單上的人的 120 天前終態列（名單外的列不動）；
//   ②apvNotifySeed_：模式關掉後、第一次正常 claim 前把名單外「已在等」的單記 seeded，關模式不補發；
//   ③preview 帶 execOnly 只算名單上的人。
// ⚠ 姓名、編號全是假資料（DZY9xx）；dzy 是 public repo。
'use strict';
import { freshApp, PEOPLE, J, counter, send, rowsOf, tp } from './fixtures/apv-adv-harness.mjs';

const { ok, done } = counter();
const EXTRA = ['StaffClock.gs', 'ApprovalNotify.gs'];
const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;
const at = (app, s) => { app.now = tp(s); };
const claim = (app, opts, limit) => app.sb.apvNotifyClaim_(app.now, limit || 20, opts);
const seed = (app, opts) => (opts === undefined ? app.sb.apvNotifySeed_(app.now) : app.sb.apvNotifySeed_(app.now, opts));
const NT = (app) => rowsOf(app, 'apv_notify').filter((r) => r.key !== '');
const stateOf = (app, emp) => NT(app).filter((r) => r.emp === emp).map((r) => r.state);
const E1 = 'DZY905', E2 = 'DZY906', OUT = 'DZY916';
const EX = { exec: { emps: [E1, E2], att: {} } };
const ONLY = Object.assign({ execOnly: true }, EX);

function seedMaps(app) {
  const H = app.sb.CLK_MAP_HEADERS;
  const rows = [H.slice()];
  PEOPLE.forEach((p) => { const r = H.map(() => ''); r[0] = p[0]; r[1] = 'hq'; r[2] = 'HQ-' + p[0].slice(3); r[3] = 'home'; r[4] = 'confirmed'; r[6] = 'TRUE'; rows.push(r); });
  const sh = app.sb.SpreadsheetApp.getActive().insertSheet('staff_clock');
  sh.getRange(1, 1, rows.length, H.length).setValues(rows);
}
const mk = (when) => { const app = freshApp({ on: '1', monthly: '1', extra: EXTRA }); seedMaps(app); at(app, when || '2026-12-24 05:00'); return app; };
const addRow = (app, o) => {
  const sh = app.sheets.apv_notify, hdr = sh._data[0];
  const base = { kind: 'f', ref_id: 'APV-250101-001', rev: 1, step: 0, state: 'sent', op: 'a'.repeat(32), tries: 0, next_at: 0, last_code: '', created_at: 1, claim_at: 1, done_at: 1 };
  const r = Object.assign(base, o);
  sh._data.push(hdr.map((h) => (r[h] === undefined ? '' : r[h])));
};

// ===== (a) execOnly 的舊列清理：名單上的人的 121 天前終態列清掉；名單外的不動；正常 claim 行為不變 =====
{
  const app = mk();
  claim(app);                                              // 建分頁
  addRow(app, { key: 'f:APV-250101-001#1#0#' + E1, emp: E1, done_at: app.now - 121 * DAY });
  addRow(app, { key: 'f:APV-250101-002#1#0#' + E1, emp: E1, done_at: app.now - 119 * DAY });
  addRow(app, { key: 'f:APV-250101-003#1#0#' + OUT, emp: OUT, done_at: app.now - 121 * DAY });
  claim(app, ONLY);
  const keys = NT(app).map((r) => r.key);
  ok(!keys.includes('f:APV-250101-001#1#0#' + E1), '(a)名單上的人 121 天前的終態列被清掉（execOnly 也清）');
  ok(keys.includes('f:APV-250101-002#1#0#' + E1), '(a)119 天的還留著');
  ok(keys.includes('f:APV-250101-003#1#0#' + OUT), '(a)名單外的人 121 天前的列 execOnly 不動');
  claim(app, EX);
  ok(!NT(app).some((r) => r.emp === OUT && r.key.endsWith('003#1#0#' + OUT)), '(a)正常 claim 照舊會清名單外的（原行為）');
}

// ===== (b) 沒有 seed 就直接恢復正常 claim：名單外已在等的單 1 分鐘後全部補發（風險對照）；先 seed 就不補發 =====
function backlog() {
  const app = mk('2026-12-24 05:00');
  claim(app);                                              // 分頁先建好（正式機的分頁早就存在）
  send(app, 'DZY902', 4000);                               // → OUT（名單外）
  send(app, 'DZY902', 4100);
  send(app, 'DZY903', 50000);                              // → E1（名單上）
  at(app, '2026-12-24 06:50');
  claim(app, ONLY);                                        // 名單專屬模式：只替名單上的人建列
  return app;
}
{
  const app = backlog();
  ok(stateOf(app, OUT).length === 0 && stateOf(app, E1).join() === 'pending', '(b)名單專屬模式：名單外 0 列、名單上有列');
  at(app, '2026-12-24 10:00');
  claim(app, EX); app.now += 61 * 1000;
  const burst = claim(app, EX);
  ok(burst.items.some((i) => i.emp === OUT), '(b)對照：沒 seed 直接恢復正常 claim → 名單外一次補發（這就是 seed 要擋的）', burst.items.map((i) => i.emp));
}
{
  const app = backlog();
  at(app, '2026-12-24 10:00');
  const s = seed(app, { exec: { emps: [E1, E2] } });
  ok(s.ok && s.seeded === 2, '(b)seed：名單外兩張記 seeded', s);
  ok(stateOf(app, OUT).join() === 'seeded,seeded', '(b)名單外兩列 seeded');
  const row = NT(app).find((r) => r.emp === OUT);
  ok(row.next_at === 0 && row.done_at === app.now && row.op === '' && row.tries === 0, '(b)seeded 列：next_at 0、done_at＝現在、沒有 op', row);
  ok(stateOf(app, E1).join() === 'pending', '(b)名單上的人的列沒被碰');
  claim(app, EX); app.now += 61 * 1000; app.now += 60 * 60 * 1000;
  const after = claim(app, EX);
  ok(!after.items.some((i) => i.emp === OUT), '(b)seed 後恢復正常 claim：名單外 0 則補發', after.items.map((i) => i.emp));
  ok(after.items.some((i) => i.emp === E1), '(b)名單上的人照常（時段已過 → 補發一次）', after.items.map((i) => i.emp));
  // 之後新來的單照一般規則發
  const id = send(app, 'DZY902', 4200).data.id;
  claim(app, EX); app.now += 61 * 1000;
  const fresh = claim(app, EX);
  ok(fresh.items.length === 1 && fresh.items[0].emp === OUT && fresh.items[0].keys[0].includes(id), '(b)seed 之後新送的單：名單外 1 分鐘後照一般規則發 1 則（只有新的那張）', fresh.items);
  const again = seed(app, { exec: { emps: [E1, E2] } });
  ok(again.ok && again.seeded === 0, '(b)再 seed 一次：已經是終態／已有列 → 0（冪等）', again);
}

// ===== (c) seed 的邊界 =====
{
  // 分頁還沒建：什麼都不做、不建分頁
  const app = mk('2026-12-24 05:00');
  send(app, 'DZY902', 4000);
  const r = seed(app, { exec: { emps: [E1] } });
  ok(r.ok && r.seeded === 0 && !app.sheets.apv_notify, '(c)分頁還沒建：seeded 0、不建分頁（第一次 claim 照 backfill 規則）', r);
}
{
  // 名單外既有的 pending／gone（可復活）→ seeded；sending、sent 不碰；沒名單＝全部人都算（名單也一併拿掉的情況）
  const app = mk('2026-12-24 05:00');
  claim(app);
  const id1 = send(app, 'DZY902', 4000).data.id;           // OUT：due
  claim(app);                                              // 建 pending 列（next_at 1 分鐘後）
  const kOut = 'f:' + id1 + '#1#0#' + OUT;
  ok(stateOf(app, OUT).join() === 'pending', '(c)準備：OUT 一列 pending');
  addRow(app, { key: 'f:APV-250101-009#1#0#DZY907', emp: 'DZY907', state: 'sending', op: 'b'.repeat(32), claim_at: app.now });
  addRow(app, { key: 'f:APV-250101-010#1#0#DZY908', emp: 'DZY908', state: 'sent' });
  const before = J(NT(app).filter((r) => r.state !== 'pending'));
  const r = seed(app, { exec: { emps: [E1] } });
  ok(r.ok && r.seeded === 1 && NT(app).find((x) => x.key === kOut).state === 'seeded', '(c)名單外的 pending → seeded', r);
  ok(J(NT(app).filter((x) => x.state !== 'seeded')) === before, '(c)sending／sent 的列一個字沒動');
  // 沒給名單：全部人都算名單外
  const app2 = mk('2026-12-24 05:00');
  claim(app2); send(app2, 'DZY903', 50000); claim(app2);
  ok(seed(app2).seeded === 1 && stateOf(app2, E1).join() === 'seeded', '(c)沒給名單：連原本名單上的人也記 seeded（名單一併拿掉的情況）');
  // 整合：gone（不是 gone_sending）且現在又在等 → seeded
  const app3 = mk('2026-12-24 05:00');
  claim(app3);
  const id3 = send(app3, 'DZY902', 4000).data.id;
  addRow(app3, { key: 'f:' + id3 + '#1#0#' + OUT, ref_id: id3, emp: OUT, state: 'gone', last_code: '', done_at: app3.now - MIN });
  ok(seed(app3, { exec: { emps: [E1] } }).seeded === 1 && stateOf(app3, OUT).join() === 'seeded', '(c)可復活的 gone（現在又在等）→ seeded，不會被復活補發');
  // gone_sending 不碰
  const app4 = mk('2026-12-24 05:00');
  claim(app4);
  const id4 = send(app4, 'DZY902', 4000).data.id;
  addRow(app4, { key: 'f:' + id4 + '#1#0#' + OUT, ref_id: id4, emp: OUT, state: 'gone', last_code: 'gone_sending', done_at: app4.now - MIN });
  ok(seed(app4, { exec: { emps: [E1] } }).seeded === 0 && stateOf(app4, OUT).join() === 'gone', '(c)送出中被判 gone（gone_sending）不碰');
}

// ===== (d) preview 的 execOnly：只算名單上的人 =====
{
  const app = backlog();
  const all = app.sb.apvNotifyPreview_(app.now, EX);
  const only = app.sb.apvNotifyPreview_(app.now, ONLY);
  ok(all.people >= 2 && only.people === 1 && only.execPeople === 1, '(d)preview 帶 execOnly：people 只算名單上的人', { all: all.people, only: only.people });
  ok(app.sb.apvNotifyPreview_(app.now, EX).people === all.people, '(d)沒帶 execOnly：與原本相同');
}

done();
