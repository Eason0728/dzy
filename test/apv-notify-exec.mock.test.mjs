// node test/apv-notify-exec.mock.test.mjs —— 表單簽核通知 v1.2「待辦總覽」（docs/approvals/line-notify-spec.md I 節）
//   測 apps-script/platform/ApprovalNotify.gs 的名單功能：opts.exec（名單上的人收「招呼語＋全部待辦」一則）。
//   最重要的一組：沒給名單、名單是空的、名單不含該人時，claim 回的 items 與改動前（v1.1，凍結在 test/fixtures/apv-notify-v1.1.gs.txt）逐字相同。
// ⚠ 姓名、編號全是假資料（DZY9xx）；dzy 是 public repo。
'use strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freshApp, PEOPLE, J, eq, counter, send, decide, rowsOf, tp, GS_DIR } from './fixtures/apv-adv-harness.mjs';

const { ok, done } = counter();
const HERE = path.dirname(fileURLToPath(import.meta.url));
const EXTRA = ['StaffClock.gs', 'ApprovalNotify.gs'];
const MIN = 60 * 1000;
const at = (app, s) => { app.now = tp(s); };
const claim = (app, opts, limit) => app.sb.apvNotifyClaim_(app.now, limit || 20, opts);
const mark = (app, results) => app.sb.apvNotifyMark_(results, app.now);
const NT = (app) => rowsOf(app, 'apv_notify').filter((r) => r.key !== '');
const row = (app, key) => NT(app).find((r) => r.key === key);
const URL_LINE = 'https://dzy.mozhuting.com/#/todo';

function seedMaps(app) {
  const H = app.sb.CLK_MAP_HEADERS;
  const rows = [H.slice()];
  PEOPLE.forEach((p) => { const r = H.map(() => ''); r[0] = p[0]; r[1] = 'hq'; r[2] = 'HQ-' + p[0].slice(3); r[3] = 'home'; r[4] = 'confirmed'; r[6] = 'TRUE'; rows.push(r); });
  const sh = app.sb.SpreadsheetApp.getActive().insertSheet('staff_clock');
  sh.getRange(1, 1, rows.length, H.length).setValues(rows);
}
const mk = (o) => { const app = freshApp(Object.assign({ on: '1', monthly: '1', extra: EXTRA }, o || {})); seedMaps(app); at(app, '2026-12-23 10:00'); return app; };

// 假的兩位「名單上的人」：DZY905＝執行長（org 職稱名「執行長」）、DZY906＝董事長
const E1 = 'DZY905', E2 = 'DZY906';
const REQ = (id, kind, date, store) => ({ store: store === undefined ? 'mztrg' : store, id, kind, date });
const A = (reqs, hours) => ({ ok: true, reqs, hours });
const EX = (o) => ({ exec: Object.assign({ emps: [E1, E2], att: {}, formInstant: true }, o || {}) });   // v1.3：這一檔測 v1.2 的行為（表單即時），所以預設 formInstant:true；v1.3 的新預設（表單也等時段）在 apv-notify-exec13.mock.test.mjs
const after = (r, emp) => r.items.find((i) => i.emp === emp);

// ===== 1. 逐字不變：沒給名單／名單是空的／名單不含該人 → items 與 v1.1 逐字相同 =====
{
  const legacy = fs.mkdtempSync(path.join(os.tmpdir(), 'apv-v11-'));
  try {
    fs.readdirSync(GS_DIR).filter((f) => f.endsWith('.gs')).forEach((f) => fs.copyFileSync(path.join(GS_DIR, f), path.join(legacy, f)));
    fs.copyFileSync(path.join(HERE, 'fixtures', 'apv-notify-v1.1.gs.txt'), path.join(legacy, 'ApprovalNotify.gs'));
    const run = (dir, opts) => {
      const app = freshApp({ on: '1', monthly: '1', extra: EXTRA, dir });
      seedMaps(app); at(app, '2026-12-23 10:00');
      const outs = [];
      const cl = () => { const r = app.sb.apvNotifyClaim_(app.now, 20, opts); outs.push(r); return r; };
      const id1 = send(app, 'DZY902', 4000).data.id;
      send(app, 'DZY903', 50000); send(app, 'DZY904', 9000); send(app, 'DZY904', 60000); send(app, 'DZY907', 3500);
      cl(); app.now += 61 * 1000;
      const r1 = cl();
      app.sb.apvNotifyMark_(r1.items.slice(0, 2).map((i) => ({ op: i.op, keys: i.keys, result: 'sent' })).concat(r1.items.slice(2).map((i) => ({ op: i.op, keys: i.keys, result: 'push_error' }))), app.now);
      decide(app, 'DZY916', id1, 'approve');
      app.now += 61 * 1000; cl(); app.now += 61 * 1000; cl();
      app.now += 6 * MIN; cl();
      const pv = app.sb.apvNotifyPreview_(app.now, opts && opts.exec ? opts : undefined);
      return { outs, rows: rowsOf(app, 'apv_notify').filter((r) => r.kind !== 'r'), pv: { people: pv.people, lines: pv.lines, keys: pv.keys, noMap: pv.noMap, errors: pv.errors } };
    };
    const base = run(legacy, undefined);
    ok(base.outs.some((o) => o.items.length >= 3), '準備：改動前（v1.1）的那輪有 3 個以上的人收到', base.outs.map((o) => o.items.length));
    const variants = [['沒給 opts', undefined], ['opts＝{}', {}], ['opts＝{backfill:true}', { backfill: true }], ['exec 沒有 emps', { exec: {} }], ['emps 是空陣列', { exec: { emps: [] } }],
      ['emps 全是不合格編號', { exec: { emps: ['x', 'DZY1', 'dzy', 7] } }], ['名單只有不在這些單裡的人（DZY907）', { exec: { emps: ['DZY907'] } }],
      ['名單 DZY907 且有出勤資料', { exec: { emps: ['DZY907'], att: { DZY907: A([REQ('R1', 'ot', '2026-12-22')]) } } }]];
    variants.forEach(([label, opts]) => {
      const now = run(undefined, opts);
      ok(eq(now.outs.map((o) => o.items), base.outs.map((o) => o.items)), `①${label}：每一輪 items（emp／op／keys／to／text 與欄位順序）與 v1.1 逐字相同`);
      ok(eq(now.outs.map((o) => o.ok), base.outs.map((o) => o.ok)) && eq(now.rows, base.rows) && eq(now.pv, base.pv), `①${label}：apv_notify 表單列、dry 預覽的人數／行數也相同`);
      ok(now.outs.every((o) => o.items.every((i) => i.fmt === undefined && i.emp !== 'DZY907')), `①${label}：沒有任何 fmt 欄位、DZY907 沒收到東西`);
    });
    const nm = run(undefined, { exec: { emps: ['DZY907'], att: { DZY907: A([REQ('R1', 'ot', '2026-12-22')]) } } });
    ok(eq(nm.outs.map((o) => o.items.filter((i) => i.emp !== 'DZY907')), base.outs.map((o) => o.items)), '①名單裡有別人時，名單外的人（DZY903／905／906／916）逐字不變');
  } finally { fs.rmSync(legacy, { recursive: true, force: true }); }
}

// ===== 2. 兩位各一則：三段齊全、（新）標記、格式（招呼語先放【表單簽核】後面）=====
const FULL_HOURS = { approve: 1, ym: '2026-12' };
{
  const app = mk();
  send(app, 'DZY903', 50000);                       // → DZY905（執行長）
  send(app, 'DZY904', 9000); send(app, 'DZY904', 60000);   // → DZY906（董事長）兩張
  const opts = EX({ att: {
    [E1]: A([REQ('R-2', 'trip', '2026-12-23', 'hq'), REQ('R-1', 'ot', '2026-12-22'), REQ('R-3', 'leave', '2026-12-24', 'mztmc')], FULL_HOURS),
    [E2]: A([REQ('R-9', 'ot', '2026-12-23')]) } });
  const c0 = claim(app, opts);
  ok(c0.ok && c0.items.length === 0 && c0.stat.due === 7, '②第一輪：只建列（新鍵先等）；due 含 3 張表單＋4 件出勤', c0.stat);
  app.now += 61 * 1000;
  const c1 = claim(app, opts);
  ok(c1.items.length === 2 && eq(c1.items.map((i) => i.emp), [E1, E2]) && c1.items.every((i) => i.fmt === 'exec'), '②兩位各一則、fmt＝exec', c1.items.map((i) => i.emp));
  const t1 = after(c1, E1).text;
  const ex1 = ['【表單簽核】執行長您好，目前有以下事項等您處理：', '待辦：表單簽核 1 張、出勤申請 3 件', '一、表單簽核（1 張，新 1）', '・個人代墊｜小辛辣品牌辦公室｜$50,000（新）',
    '二、出勤申請（3 件，新 3）', '・加班｜墨竹亭 內湖瑞光｜12/22（新）', '・出差｜' + 'hq' + '｜12/23（新）', '・請假｜墨竹亭 台中美村｜12/24（新）', '三、工時核定', '・12 月還有 1 天沒核定', '請到管理系統「待處理」查看、核准：', URL_LINE];
  const lines1 = t1.split('\n');
  ok(lines1.slice(0, 5).join('\n') === ex1.slice(0, 5).join('\n') && lines1.slice(5, 8).every((l) => l.endsWith('（新）')) && lines1.slice(-4).join('\n') === ex1.slice(-4).join('\n'), '②執行長全文：招呼語＋總覽＋三段（日期舊的在前）＋工時行＋結尾兩行', t1);
  ok(/^・出差｜.+｜12\/23（新）$/.test(lines1[6]) && lines1.length === 12, '②出勤每行＝種類｜打卡店名｜M/D（店名取 clock_stores；總部那行也是店名）', lines1[6]);
  const t2 = after(c1, E2).text;
  ok(t2.split('\n').slice(0, 2).join('\n') === '【表單簽核】董事長您好，目前有以下事項等您處理：\n待辦：表單簽核 2 張、出勤申請 1 件' && t2.includes('一、表單簽核（2 張，新 2）') && t2.includes('二、出勤申請（1 件，新 1）') && !t2.includes('工時核定') && t2.endsWith('\n' + URL_LINE), '②董事長全文：2 張表單、1 件出勤、沒有工時段', t2);
  ok(after(c1, E1).keys.length === 4 && after(c1, E1).keys.filter((k) => k.startsWith('r:')).length === 3 && after(c1, E1).keys.every((k) => k.length <= 80), '②keys：1 把表單鍵＋3 把 r: 鍵，每把 ≤80 字', after(c1, E1).keys);
  ok(NT(app).filter((r) => r.state === 'sending').length === 7 && NT(app).filter((r) => r.kind === 'r').every((r) => r.rev === 0 && r.step === 0 && /^[a-z0-9]+\|/.test(r.ref_id)), '②表單帶著出勤新鍵一起走（④）：7 列都是 sending；r 列 ref_id＝店|id');
  mark(app, c1.items.map((i) => ({ op: i.op, keys: i.keys, result: 'sent' })));
  ok(NT(app).every((r) => r.state === 'sent'), '②mark sent → 全部 sent（r 列也進終態）');
  // 同樣的出勤再讀回來：不重發
  app.now += 5 * MIN;
  const c2 = claim(app, opts);
  ok(c2.items.length === 0 && c2.stat.due === 7, '②同一批還在等：不重發', c2);
  // 新增一件 → 下一個時段才發；已發的只當背景（沒有「新」）
  const opts2 = EX({ att: { [E1]: A([REQ('R-2', 'trip', '2026-12-23', 'hq'), REQ('R-1', 'ot', '2026-12-22'), REQ('R-3', 'leave', '2026-12-24', 'mztmc'), REQ('R-4', 'miss', '2026-12-23')], FULL_HOURS), [E2]: A([REQ('R-9', 'ot', '2026-12-23')]) } });
  claim(app, opts2);
  at(app, '2026-12-23 23:00'); ok(claim(app, opts2).items.length === 0, '②新增 1 件：還沒到時段（隔天 07:00）不發');
  at(app, '2026-12-24 06:59'); ok(claim(app, opts2).items.length === 0, '②06:59 還不發');
  at(app, '2026-12-24 07:00');
  const c3 = claim(app, opts2);
  const t3 = after(c3, E1) && after(c3, E1).text;
  ok(c3.items.length === 1 && c3.items[0].emp === E1 && c3.items[0].keys.length === 1 && /二、出勤申請（4 件，新 1）/.test(t3) && /・忘打卡｜墨竹亭 內湖瑞光｜12\/23（新）/.test(t3) && (t3.match(/（新）/g) || []).length === 1 && t3.includes('一、表單簽核（1 張）'), '②07:00 發一則：全部 4 件列出、只有新的那件標（新）、表單段沒有「新」', t3);
}

// ===== 3. 只有表單／只有出勤／董事長版型；GREET_FIRST 0 與 1 =====
{
  const app = mk();
  send(app, 'DZY903', 50000);   // E1 表單
  const optsF = EX({ emps: [E1], att: { [E1]: A([]) } });
  claim(app, optsF); app.now += 61 * 1000;
  const f0 = claim(app, optsF);
  ok(eq(after(f0, E1).text.split('\n'), ['【表單簽核】執行長您好，目前有以下事項等您處理：', '待辦：表單簽核 1 張', '一、表單簽核（1 張，新 1）', '・個人代墊｜小辛辣品牌辦公室｜$50,000（新）', '請到管理系統「待處理」查看、核准：', URL_LINE]), '③只有表單段（GREET_FIRST＝0）', after(f0, E1).text);
  const app1 = mk();
  send(app1, 'DZY903', 50000);
  const optsF1 = EX({ emps: [E1], greetFirst: true, att: { [E1]: A([]) } });
  claim(app1, optsF1); app1.now += 61 * 1000;
  const f1 = claim(app1, optsF1);
  ok(eq(after(f1, E1).text.split('\n'), ['執行長您好，目前有以下事項等您處理：', '【待辦提醒】表單簽核 1 張', '一、表單簽核（1 張，新 1）', '・個人代墊｜小辛辣品牌辦公室｜$50,000（新）', '請到管理系統「待處理」查看、核准：', URL_LINE]), '③只有表單段（GREET_FIRST＝1）：第一行招呼語、第二行以【待辦提醒】開頭', after(f1, E1).text);
  // 只有出勤（董事長）
  [false, true].forEach((first) => {
    const a = mk();
    const o = EX({ emps: [E2], greetFirst: first, att: { [E2]: A([REQ('R-1', 'ot', '2026-12-23')]) } });
    claim(a, o);
    at(a, '2026-12-24 09:30');
    const r = claim(a, o);
    const want = first
      ? ['董事長您好，目前有以下事項等您處理：', '【待辦提醒】出勤申請 1 件', '一、出勤申請（1 件，新 1）', '・加班｜墨竹亭 內湖瑞光｜12/23（新）', '請到管理系統「待處理」查看、核准：', URL_LINE]
      : ['【表單簽核】董事長您好，目前有以下事項等您處理：', '待辦：出勤申請 1 件', '一、出勤申請（1 件，新 1）', '・加班｜墨竹亭 內湖瑞光｜12/23（新）', '請到管理系統「待處理」查看、核准：', URL_LINE];
    ok(r.items.length === 1 && eq(r.items[0].text.split('\n'), want), `③只有出勤段（董事長，GREET_FIRST＝${first ? 1 : 0}）`, r.items[0] && r.items[0].text);
  });
  // 三段齊全、GREET_FIRST＝1
  const a3 = mk();
  send(a3, 'DZY903', 50000);
  const o3 = EX({ emps: [E1], greetFirst: true, att: { [E1]: A([REQ('R-1', 'ot', '2026-12-22'), REQ('R-2', 'leave', '2026-12-24', 'mztmc')], { approve: 1, ym: '2026-12', wait: 2 }) } });
  claim(a3, o3); a3.now += 61 * 1000;
  const r3 = claim(a3, o3);
  ok(eq(after(r3, E1).text.split('\n'), ['執行長您好，目前有以下事項等您處理：', '【待辦提醒】表單簽核 1 張、出勤申請 2 件', '一、表單簽核（1 張，新 1）', '・個人代墊｜小辛辣品牌辦公室｜$50,000（新）', '二、出勤申請（2 件，新 2）', '・加班｜墨竹亭 內湖瑞光｜12/22（新）', '・請假｜墨竹亭 台中美村｜12/24（新）', '三、工時核定', '・12 月還有 1 天沒核定', '・結薪前還有 2 筆等補單', '請到管理系統「待處理」查看、核准：', URL_LINE]), '③三段齊全（GREET_FIRST＝1）', after(r3, E1).text);
  // 工時行：不觸發發送；APV_EXEC_HOURS_LINE=0（hoursLine:false）不列
  const a4 = mk();
  const o4 = EX({ emps: [E1], att: { [E1]: A([], { approve: 3, ym: '2026-12' }) } });
  claim(a4, o4); at(a4, '2026-12-24 09:30');
  ok(claim(a4, o4).items.length === 0 && NT(a4).length === 0, '③只有「工時未核定」：不觸發、不建列（⑤）');
  const a5 = mk();
  send(a5, 'DZY903', 50000);
  const o5 = EX({ emps: [E1], hoursLine: false, att: { [E1]: A([], { approve: 3, ym: '2026-12', prevApprove: 1, prevYm: '2026-11' }) } });
  claim(a5, o5); a5.now += 61 * 1000;
  ok(!after(claim(a5, o5), E1).text.includes('工時核定'), '③hoursLine＝false：不列工時段');
  const a6 = mk();
  send(a6, 'DZY903', 50000);
  const o6 = EX({ emps: [E1], att: { [E1]: A([], { approve: 3, ym: '2026-12', prevApprove: 1, prevYm: '2026-11' }) } });
  claim(a6, o6); a6.now += 61 * 1000;
  ok(after(claim(a6, o6), E1).text.includes('二、工時核定\n・11 月還有 1 天沒核定\n・12 月還有 3 天沒核定\n'), '③上個月沒核定的排前面');
}

// ===== 4. 觸發時段：預設 07:00（v1.3，原 09:30）；可設多個；時段前沒有表單 → 不發 =====
{
  const a = mk();
  const o = EX({ emps: [E1], att: { [E1]: A([REQ('R-1', 'ot', '2026-12-22')]) } });
  claim(a, o);
  ok(row(a, 'r:mztrg|R-1#' + E1).next_at === tp('2026-12-24 07:00'), '④預設時段：10:00 來的新出勤，next_at＝隔天 07:00', row(a, 'r:mztrg|R-1#' + E1));
  const b = mk();
  const ob = EX({ emps: [E1], slots: ['15:00', '09:30', '09:30', '25:00', '05:59', 'x'], att: { [E1]: A([REQ('R-1', 'ot', '2026-12-22')]) } });
  claim(b, ob);
  ok(row(b, 'r:mztrg|R-1#' + E1).next_at === tp('2026-12-23 15:00'), '④設兩個時段（亂填的丟掉）：10:00 來的 → 當天 15:00', row(b, 'r:mztrg|R-1#' + E1).next_at);
  at(b, '2026-12-23 14:59'); ok(claim(b, ob).items.length === 0, '④14:59 不發');
  at(b, '2026-12-23 15:00'); ok(claim(b, ob).items.length === 1, '④15:00 發');
  const c = mk();
  const oc = EX({ emps: [E1], slots: ['09:30', '15:00'], att: { [E1]: A([REQ('R-1', 'ot', '2026-12-22')]) } });
  at(c, '2026-12-23 16:00'); claim(c, oc);
  ok(row(c, 'r:mztrg|R-1#' + E1).next_at === tp('2026-12-24 09:30'), '④16:00 來的 → 隔天 09:30（今天最後一個過了）');
  const d = mk();
  const od = EX({ emps: [E1], slots: ['bad'], att: { [E1]: A([REQ('R-1', 'ot', '2026-12-22')]) } });
  claim(d, od);
  ok(row(d, 'r:mztrg|R-1#' + E1).next_at === tp('2026-12-24 07:00'), '④時段全不合格 → 退回預設 07:00');
  // 開啟當下已在等的（分頁已存在）算新事項；第一次且 backfill:false → seeded（不補發）
  const e = mk();
  send(e, 'DZY902', 4000); claim(e);   // 先照 v1.1 方式把分頁建好
  const oe = EX({ emps: [E1], att: { [E1]: A([REQ('R-1', 'ot', '2026-12-22')]) } });
  claim(e, oe);
  ok(row(e, 'r:mztrg|R-1#' + E1).state === 'pending', '④分頁已存在、開啟當下已在等的出勤 → 算新事項（pending、等下一個時段）');
  const f = mk();
  claim(f, Object.assign({ backfill: false }, oe));
  ok(row(f, 'r:mztrg|R-1#' + E1).state === 'seeded', '④第一次 claim 且 backfill:false → 出勤也記 seeded（不補發）');
}

// ===== 5. 讀不到：不新增、不判 gone、不選進這一輪；段落寫「暫時讀不到」 =====
{
  const a = mk();
  send(a, 'DZY903', 50000);
  const good = EX({ emps: [E1], att: { [E1]: A([REQ('R-1', 'ot', '2026-12-22'), REQ('R-2', 'leave', '2026-12-23')]) } });
  claim(a, good);
  const keyR = 'r:mztrg|R-1#' + E1;
  const bad = EX({ emps: [E1], att: { [E1]: { ok: false } } });
  a.now += 61 * 1000;
  const r = claim(a, bad);
  const t = after(r, E1).text;
  ok(row(a, keyR).state === 'pending' && row(a, 'r:mztrg|R-2#' + E1).state === 'pending', '⑤讀不到：r 列不判 gone、這輪也不選（仍 pending）', NT(a).map((x) => x.key + ':' + x.state));
  ok(eq(after(r, E1).keys.filter((k) => k.startsWith('r:')), []) && t.includes('二、出勤申請：暫時讀不到，請到管理系統查看') && t.includes('一、表單簽核（1 張，新 1）'), '⑤表單照發、出勤段寫「暫時讀不到」、keys 沒有 r:', t);
  const none = EX({ emps: [E1] });   // 完全沒帶 att
  ok(claim(a, none).items.length === 0 && row(a, keyR).state === 'pending', '⑤att 整個沒帶＝讀不到：同樣不動');
  // sending 中的 r 列遇到讀不到：不動（也不重送）
  const b = mk();
  claim(b, good); at(b, '2026-12-24 09:30');
  const rb = claim(b, good);
  ok(rb.items.length === 1 && row(b, keyR).state === 'sending', '⑤準備：r 列進 sending');
  b.now += 16 * MIN;
  const rb2 = claim(b, bad);
  ok(rb2.items.length === 0 && row(b, keyR).state === 'sending', '⑤sending 逾 15 分鐘但讀不到：不判 gone、不重送', rb2);
  const rb3 = claim(b, good);
  ok(rb3.items.length === 1 && rb3.items[0].op === rb.items[0].op && rb3.items[0].emp === E1, '⑤讀得到後：沿用原 op 重送（打卡端靠 op 去重）');
  // 出勤讀不到時不新增：partial／pending 一律由 mini 轉成 ok:false
  const c = mk();
  claim(c, bad);
  ok(NT(c).length === 0, '⑤讀不到又沒有任何東西 → 不建列');
}

// ===== 6. 移出名單／關掉功能 → 還沒發的 r 判 gone；已發的維持 =====
{
  const a = mk();
  const o = EX({ emps: [E1, E2], att: { [E1]: A([REQ('R-1', 'ot', '2026-12-22')]), [E2]: A([REQ('R-2', 'ot', '2026-12-22')]) } });
  claim(a, o);
  const k1 = 'r:mztrg|R-1#' + E1, k2 = 'r:mztrg|R-2#' + E2;
  claim(a, EX({ emps: [E2], att: { [E2]: A([REQ('R-2', 'ot', '2026-12-22')]) } }));
  ok(row(a, k1).state === 'gone' && row(a, k2).state === 'pending', '⑥E1 移出名單 → 他的 r 列判 gone；E2 的不動', NT(a).map((x) => x.key + ':' + x.state));
  claim(a);   // 沒設名單（mini 退回、或 .env 拿掉）
  ok(row(a, k2).state === 'gone', '⑥沒給名單 → 還沒發的 r 判 gone');
  // 已發的維持 sent
  const b = mk();
  claim(b, o); at(b, '2026-12-24 09:30');
  const rb = claim(b, o);
  mark(b, rb.items.map((i) => ({ op: i.op, keys: i.keys, result: 'sent' })));
  claim(b);
  ok(NT(b).every((r) => r.state === 'sent'), '⑥已 sent 的維持 sent（移出名單也不改）');
}

// ===== 7. 同一件消失再出現：發過不重發；沒發過的復活 =====
{
  const a = mk();
  const o = EX({ emps: [E1], att: { [E1]: A([REQ('R-1', 'ot', '2026-12-22')]) } });
  const gone = EX({ emps: [E1], att: { [E1]: A([]) } });
  const k = 'r:mztrg|R-1#' + E1;
  claim(a, o); claim(a, gone);
  ok(row(a, k).state === 'gone', '⑦核掉了（沒發過）→ gone');
  claim(a, o);
  ok(row(a, k).state === 'pending' && row(a, k).tries === 0 && NT(a).filter((x) => x.key === k).length === 1, '⑦又出現 → 復活成 pending（不多一列）', row(a, k));
  at(a, '2026-12-24 09:30');
  const r = claim(a, o);
  mark(a, r.items.map((i) => ({ op: i.op, keys: i.keys, result: 'sent' })));
  claim(a, gone); claim(a, o); at(a, '2026-12-25 09:30');
  const r2 = claim(a, o);
  ok(row(a, k).state === 'sent' && r2.items.length === 0 && NT(a).filter((x) => x.key === k).length === 1, '⑦已發過的：消失再出現不重發', r2);
  // 退回後同仁重送＝新 id＝新鍵＝再通知
  claim(a, EX({ emps: [E1], att: { [E1]: A([REQ('R-1b', 'ot', '2026-12-22')]) } }));
  ok(row(a, 'r:mztrg|R-1b#' + E1).state === 'pending', '⑦新 id＝新鍵＝會再通知');
  // sending 中被判 gone 的不復活（同表單規則）
  const b = mk();
  claim(b, o); at(b, '2026-12-24 09:30');
  claim(b, o); claim(b, gone);
  ok(row(b, k).state === 'gone' && row(b, k).last_code === 'gone_sending', '⑦sending 中被判 gone：記 gone_sending');
  claim(b, o);
  ok(row(b, k).state === 'gone', '⑦送出中被判 gone 的不復活（避免重複）');
}

// ===== 8. 冪等鍵：r:<店>|<id>#<DZY>；≤80；長 id／含 | 走雜湊；店與種類白名單 =====
{
  const a = mk();
  const longId = 'X'.repeat(60), pipeId = 'A|B|C', okId = 'req_2026-12.23:001';
  const o = EX({ emps: [E1], att: { [E1]: A([REQ(okId, 'ot', '2026-12-22'), REQ(longId, 'ot', '2026-12-22'), REQ(pipeId, 'leave', '2026-12-22'), REQ('G1', 'miss', '2026-12-22', ''), REQ('G1', 'miss', '2026-12-22', ''),
    REQ('B1', 'ot', '2026-12-22', 'nosuchstore'), REQ('B2', 'sick', '2026-12-22'), REQ('B3', 'ot', '2026/12/22'), REQ('B4', 'ot', ''), REQ('', 'ot', '2026-12-22'), null, 'x', REQ('B5', 'ot', '2026-12-22', 'MZTRG')]) } });
  claim(a, o);
  const keys = NT(a).map((r) => r.key).sort();
  const sha = (s) => app0.sb.apvSha256Hex_(s).slice(0, 24);
  const app0 = a;
  const want = ['r:gf|G1#' + E1, 'r:mztrg|' + okId + '#' + E1, 'r:mztrg|B5#' + E1, 'r:mztrg|~' + sha(longId) + '#' + E1, 'r:mztrg|~' + sha(pipeId) + '#' + E1].sort();
  ok(eq(keys, want), '⑧鍵格式：r:<店>|<id>#<DZY>；店代碼空字串→gf、大寫轉小寫；重複的合併；不認得的店／種類／日期／空 id 整筆丟', { keys, want });
  ok(keys.every((k) => k.length <= 80) && keys.every((k) => /^r:[a-z]+\|[A-Za-z0-9_.:~-]+#DZY905$/.test(k)), '⑧每把鍵 ≤80 字、只有安全字元（長 id 與含 | 的走 ~ 雜湊）');
  ok(NT(a).every((r) => r.kind === 'r' && r.rev === 0 && r.step === 0 && r.emp === E1), '⑧列：kind＝r、rev／step＝0');
}

// ===== 9. 隱私：假別、姓名、事由、時數都不出現 =====
{
  const a = mk();
  send(a, 'DZY903', 50000);
  const dirty = Object.assign(REQ('R-1', 'leave', '2026-12-22'), { name: '測試甲', reason: '感冒發燒看醫生', leave_type: '病假', label: '生理假', hours: 8, summary: '機密摘要', upper: true });
  const o = EX({ emps: [E1], att: { [E1]: { ok: true, reqs: [dirty, Object.assign(REQ('R-2', 'ot', '2026-12-22'), { name: '測試乙', reason: '結帳加班' })], hours: { approve: 1, ym: '2026-12', name: '測試丙', reason: 'zzz', evil: 'https://evil.example/x' } } } });
  claim(a, o); a.now += 61 * 1000;
  const r = claim(a, o);
  const all = J(r) + J(NT(a));
  ok(!/測試甲|測試乙|測試丙|感冒|病假|生理假|結帳|機密|evil|zzz/.test(all) && after(r, E1).text.includes('・請假｜墨竹亭 內湖瑞光｜12/22'), '⑨全文、鍵、列都搜不到假別／姓名／事由／網址；請假只寫「請假」', after(r, E1).text);
  ok(!/\$|小時|\d+\.?\d* ?h/.test(after(r, E1).text.split('二、')[1] || ''), '⑨出勤段沒有金額與時數');
}

// ===== 10. 超量：≤1000 字、最後一行一定是連結 =====
{
  const lines = (n, ch) => Array.from({ length: n }, (_, i) => ({ line: ch.repeat(80) + i, isNew: i % 2 === 0, date: '2026-12-' + String(10 + (i % 15)) }));
  const app = mk();
  const fnText = (p) => app.sb.apvNotifyExecText_(p);
  const cases = [
    ['表單 9 張＋出勤 14 件（每行 80 字）', { forms: lines(9, '單'), atts: lines(14, '勤'), hours: ['・12 月還有 1 天沒核定'] }],
    ['同上、加兩行工時', { forms: lines(9, '單'), atts: lines(14, '勤'), hours: ['・12 月還有 1 天沒核定', '・結薪前還有 2 筆等補單'] }],
    ['表單 40 張＋出勤 40 件', { forms: lines(40, '單'), atts: lines(40, '勤') }],
    ['連工時行都超量（保險切法）', { forms: lines(9, '單'), atts: lines(14, '勤'), hours: Array.from({ length: 20 }, () => '・' + '工'.repeat(80)) }]
  ];
  cases.forEach(([label, p]) => {
    [false, true].forEach((first) => {
      const t = fnText(Object.assign({ greet: '執行長您好，目前有以下事項等您處理：', greetFirst: first, forms: [], atts: [], attFail: false, hours: [] }, p));
      const ls = t.split('\n');
      ok(t.length <= 1000 && ls[ls.length - 1] === URL_LINE && ls[ls.length - 2] === '請到管理系統「待處理」查看、核准：', `⑩${label}／GREET_FIRST＝${first ? 1 : 0}：${t.length} 字 ≤1000、結尾兩行都在`);
      ok(first ? (ls[0] === '執行長您好，目前有以下事項等您處理：' && ls[1].startsWith('【待辦提醒】')) : (ls[0].startsWith('【表單簽核】') && ls[1].startsWith('待辦：')), `⑩${label}／GREET_FIRST＝${first ? 1 : 0}：前兩行格式正確`);
    });
  });
  const t1 = fnText({ greet: 'g', greetFirst: false, forms: lines(9, '單'), atts: lines(14, '勤'), hours: [] });
  ok(t1.includes('…另 3 張') || t1.includes('（9 張'), '⑩超量時有「…另 N 張」或縮成件數', t1.slice(0, 120));
  const t2 = fnText({ greet: 'g', greetFirst: false, forms: lines(9, 'a'), atts: lines(14, 'b'), hours: [] });
  ok(t2.length <= 1000 && /…另 \d+ 張/.test(t2) && /…另 \d+ 件/.test(t2), '⑩表單 6 行＋「…另 3 張」；出勤降級後仍有「…另 N 件」', t2.length);
  // 走 claim 的超量
  const a = mk();
  const reqs = Array.from({ length: 25 }, (_, i) => REQ('R' + i, 'ot', '2026-12-' + String(1 + i).padStart(2, '0')));
  const o = EX({ emps: [E1], att: { [E1]: A(reqs) } });
  claim(a, o); at(a, '2026-12-24 09:30');
  const r = claim(a, o);
  const t = r.items[0].text;
  ok(r.items.length === 1 && r.items[0].keys.length === 20 && t.length <= 1000 && t.endsWith('\n' + URL_LINE) && t.includes('…另 17 件') && t.includes('一、出勤申請（25 件，新 25）'), '⑩25 件出勤走 claim：列 8 行＋「…另 17 件」、keys 只回 20 把（其餘同一個 op）', t);
  ok(NT(a).filter((x) => x.op === r.items[0].op).length === 25, '⑩25 把鍵都歸同一個 op');
}

// ===== 11. 招呼語 =====
{
  const run = (extra) => {
    const a = mk();
    send(a, 'DZY903', 50000);
    const o = EX(Object.assign({ emps: [E1, E2], att: { [E1]: A([]), [E2]: A([]) } }, extra));
    claim(a, o); a.now += 61 * 1000;
    const r = claim(a, o);
    return { first: (after(r, E1) || { text: '' }).text.split('\n')[0], r };
  };
  ok(run().first === '【表單簽核】執行長您好，目前有以下事項等您處理：', '⑪預設：{職稱}取 org 職稱名（執行長）');
  const app = mk();
  const cfg = (extra) => app.sb.apvNotifyExecCfg_(app.sb.apvEnter_Anon_(), EX(Object.assign({ att: {} }, extra)));
  ok(cfg().greet[E1] === '執行長您好，目前有以下事項等您處理：' && cfg().greet[E2] === '董事長您好，目前有以下事項等您處理：', '⑪兩位各取自己的職稱名');
  ok(cfg({ greet: '{職稱}，早安' }).greet[E2] === '董事長，早安', '⑪全體模板可含 {職稱}');
  ok(cfg({ greet: '大家好', greetBy: { [E1]: '{職稱}辛苦了' } }).greet[E1] === '執行長辛苦了' && cfg({ greet: '大家好', greetBy: { [E1]: '{職稱}辛苦了' } }).greet[E2] === '大家好', '⑪個人覆寫優先、沒覆寫的用全體');
  const bads = ['', '   ', 'x'.repeat(41), '第一行\n第二行', '看這裡 https://evil.example', '連結 http://x', 'a://b', '【表單簽核】你好', '你好】', 123];
  bads.forEach((b) => {
    ok(cfg({ greet: b }).greet[E1] === '執行長您好，目前有以下事項等您處理：', `⑪不合格的招呼語退回預設：${J(b).slice(0, 24)}`);
  });
  ok(cfg({ greet: 'x'.repeat(40) }).greet[E1] === 'x'.repeat(40) && cfg({ greet: '{職稱}' + 'y'.repeat(37) }).greet[E1] === '執行長' + 'y'.repeat(37), '⑪剛好 40 字可以；套入職稱後超過 40 字 → 退預設的檢查看展開後的長度', cfg({ greet: '{職稱}' + 'y'.repeat(37) }).greet[E1]);
  ok(cfg({ greet: '{職稱}' + 'y'.repeat(38) }).greet[E1] === '執行長您好，目前有以下事項等您處理：', '⑪展開後 41 字 → 退預設');
  const g0 = run({ greetFirst: false }), g1 = run({ greetFirst: true });
  const t0 = after(g0.r, E1).text.split('\n'), t1 = after(g1.r, E1).text.split('\n');
  ok(t0[0] === '【表單簽核】執行長您好，目前有以下事項等您處理：' && t0[1].startsWith('待辦：') && t1[0] === '執行長您好，目前有以下事項等您處理：' && t1[1].startsWith('【待辦提醒】'), '⑪GREET_FIRST 0／1 兩種第一、二行');
  ok(t1[0].length >= 1 && t1[0].length <= 40 && !/http|:\/\/|[【】]/i.test(t1[0]) && t1[1].startsWith('【待辦提醒】'), '⑪GREET_FIRST＝1 的前兩行符合 v1.2 字頭規則（第一行 1–40 字、無網址與【】，第二行以【待辦提醒】開頭；與 minikit test/fixtures/apv-notify-greet-v1.json 同一條）');
  ok(!after(g1.r, E1).text.startsWith('【表單簽核】') && J(Object.keys(after(g1.r, E1)).sort()) === J(['emp', 'fmt', 'keys', 'op', 'text', 'to']), '⑪GREET_FIRST＝1：全文不以【表單簽核】開頭；item 欄位 emp／fmt／keys／op／text／to');
}

// ===== 12. mark、stale、seeded、停用中的人 =====
{
  const a = mk();
  const o = EX({ emps: [E1], att: { [E1]: A([REQ('R-1', 'ot', '2026-12-22')]) } });
  claim(a, o); at(a, '2026-12-24 09:30');
  const r = claim(a, o);
  mark(a, [{ op: r.items[0].op, keys: r.items[0].keys, result: 'push_error' }]);
  ok(row(a, 'r:mztrg|R-1#' + E1).state === 'pending' && row(a, 'r:mztrg|R-1#' + E1).tries === 1, '⑫出勤列發送失敗 → 退避重試（tries＋1）');
  a.now += 6 * MIN;
  const r2 = claim(a, o);
  ok(r2.items.length === 1 && r2.items[0].emp === E1, '⑫重試時間到 → 再發');
  mark(a, [{ op: r2.items[0].op, keys: r2.items[0].keys, result: 'no_line' }]);
  ok(row(a, 'r:mztrg|R-1#' + E1).state === 'no_line', '⑫沒綁 LINE → no_line、不補發');
}

// ===== 13. dry 預覽：execPeople／execLines；原本的 people／lines／keys 不變 =====
{
  const a = mk();
  send(a, 'DZY903', 50000); send(a, 'DZY904', 9000);
  const reqs = Array.from({ length: 10 }, (_, i) => REQ('R' + i, 'ot', '2026-12-' + String(1 + i).padStart(2, '0')));
  const o = EX({ att: { [E1]: A(reqs), [E2]: { ok: false } } });
  const p0 = a.sb.apvNotifyPreview_(a.now);
  const p1 = a.sb.apvNotifyPreview_(a.now, o);
  ok(p0.execPeople === undefined && p0.execLines === undefined, '⑬沒給名單：預覽沒有 exec 欄位');
  ok(p1.people === p0.people && p1.lines === p0.lines && p1.keys === p0.keys && p1.noMap === p0.noMap, '⑬給名單：原本的 people／lines／keys／noMap 不變', [p0, p1]);
  ok(p1.execPeople === 2 && p1.execLines === (1 + 8 + 1) + 1, '⑬execPeople＝2；execLines＝E1（1 表單＋8 出勤＋「另」行）＋E2（1 表單）', p1);
  ok(!app0(a), '⑬預覽不建 apv_notify 分頁');
  function app0(x) { return !!x.sheets.apv_notify; }
}

// ===== 14. 出勤金鑰函式：只回 {key}；沒設回空；不在對外入口 =====
{
  const a = mk();
  ok(eq(a.sb.apvNotifyAttSecret_(), { key: '' }), '⑭沒設 attendance/read → {key:""}');
  a.sheets.module_secrets._data.push(['attendance', 'read', ' fake-att-key-for-test ']);
  ok(eq(a.sb.apvNotifyAttSecret_(), { key: 'fake-att-key-for-test' }), '⑭有設 → 回去頭尾空白後的值（只在測試用假值）');
  a.sheets.module_secrets._data.push(['attendance', 'write', 'other']);
  ok(a.sb.apvNotifyAttSecret_().key === 'fake-att-key-for-test', '⑭只認 read 那一格');
  const call = (action) => JSON.parse(a.sb.doPost({ postData: { contents: J({ action, token: a.tok.admin, payload: {} }) } }).getContent());
  const base = call('noSuchAction_');
  ok(['apvNotifyAttSecret_', 'apvNotifyExecText_', 'apvNotifyExecCfg_'].every((n) => eq(call(n), base)), '⑭新函式也不在 doPost 分派表（與不存在的動作同一個回應）');
  const code = fs.readFileSync(path.join(GS_DIR, 'Code.gs'), 'utf8');
  ok(!/apvNotify/.test(code), '⑭Code.gs 沒有 apvNotify');
  const gs = fs.readFileSync(path.join(GS_DIR, 'ApprovalNotify.gs'), 'utf8');
  ok(!/getProperty|PropertiesService|UrlFetchApp|DZY00\d/.test(gs), '⑭平台 .gs 不讀 Script Property、不連外、沒有真實編號（public repo）');
}

// ===== 15. 效能：500 張簽核中的單＋2 人各 50 件出勤，claim 一輪 < 1 秒 =====
{
  const app = mk();
  send(app, 'DZY902', 4000);
  const fr = app.sheets.apv_forms._data;
  const base = fr[1].slice();
  const idc = fr[0].indexOf('id'), cc = fr[0].indexOf('client_id');
  for (let i = 0; i < 499; i++) { const r = base.slice(); r[idc] = 'APV-261223-9' + String(i).padStart(3, '0'); r[cc] = 'client-bulk-' + i; fr.push(r); }
  const mkReqs = (n, p) => Array.from({ length: n }, (_, i) => REQ(p + i, 'ot', '2026-12-' + String(1 + (i % 28)).padStart(2, '0')));
  const o = EX({ att: { [E1]: A(mkReqs(50, 'A')), [E2]: A(mkReqs(50, 'B')) } });
  const t0 = Date.now();
  const r = claim(app, o);
  const ms = Date.now() - t0;
  at(app, '2026-12-24 09:30');
  const t1 = Date.now();
  const r2 = claim(app, o);
  const ms2 = Date.now() - t1;
  ok(r.stat.due === 600 && r2.items.length === 3 && r2.items.filter((i) => i.fmt === 'exec').length === 2 && ms < 1000 && ms2 < 1000, `⑭500 張簽核＋100 件出勤：claim 一輪 < 1 秒（${ms}ms／${ms2}ms）`, { due: r.stat.due, ms, ms2, n: r2.items.length });
}

done();
