// node test/apv-unitpay-cost-unit.mock.test.mjs —— 單位請款比照個人代墊（2027-01-02 主管定案 1A 2B 3A 4A 5A；docs/approvals/unitpay-cost-unit.md）
//   1 沒選別單位＝與上一版逐欄相同　2 選別單位的矩陣（第 2 關、略過、改派、匯款、損益）　3 沒資格硬送　4 越權（誰看得到、誰簽得了）
//   5 一次送多張　6 卡關　7 重送比對　8 自訂類別　9 能力旗標　10 退回上一版再升回來　11 換會計、調動、退回再送
//   12 歸屬單位沒有有效的單位會計＝不可選（2027-01-02 收緊）
//   13 外部審查（2027-01-02）：開關途中切換、調職、舊畫面再送、沒有可選單位就不能一次多張、回應的實際歸屬
// 全部經 doPost（跟正式站同一條路）。1、2、10 拿真的上一版程式（git BASE）當對照：取不到＝測試失敗，不略過。
// 對照組（證明抓得到）：APV_GS_DIR=<上一版 .gs 資料夾> node test/apv-unitpay-cost-unit.mock.test.mjs 要紅。
// 只跑某幾節：node test/apv-unitpay-cost-unit.mock.test.mjs 2 4
// ⚠ 姓名、編號全是假資料；dzy 是 public repo。
'use strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { freshApp, peopleWith, J, eq, counter, post, send, decide, formRow, rowsOf, eventsOf, upload, tp, advBody } from './fixtures/apv-adv-harness.mjs';

const { ok, done } = counter();
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = 'c3f8acc3';   // 加這個功能之前（2027-01-01 的正式版；退版會退到這裡）
const OLD = fs.mkdtempSync(path.join(os.tmpdir(), 'apv-upcost-old-'));
execFileSync('git', ['-C', ROOT, 'ls-tree', '--name-only', BASE, 'apps-script/platform/'], { encoding: 'utf8' }).split('\n').filter((f) => /\.gs$/.test(f))
  .forEach((f) => fs.writeFileSync(path.join(OLD, path.basename(f)), execFileSync('git', ['-C', ROOT, 'show', `${BASE}:${f}`], { maxBuffer: 1 << 26 })));
process.on('exit', () => fs.rmSync(OLD, { recursive: true, force: true }));
const ONLY = process.argv.slice(2);
const section = (n, fn) => { if (!ONLY.length || ONLY.includes(String(n))) fn(); };

const ADD = [
  ['DZY928', '測試尾', 'remit', 'dzy-hq', 'fin', 'hs'], ['DZY929', '測試箕', 'remit', 'dzy-hq', 'fin', 'hs'],   // 單位會計
  ['DZY930', '測試斗', 'staff', 'mzt-hq', '', 'osv'],                            // 墨竹亭區督導：負責金山、六張犁
  ['DZY931', '測試牛', 'staff', 'mala-gf', '', 'sm', { acting: ['mzt-js'] }],    // 店長兼任別店店長（不是主管職）
  ['DZY937', '測試奎', 'staff', 'mzt-js', '', 'sm'],                             // 金山店長（歸屬單位的店長）
  ['DZY940', '測試婁', 'remit', 'dzy-hq', 'fin', 'hs']                           // 設成會計之後離職
];
const ALL = peopleWith({}, ADD).map((p) => p[0]);
// 單位會計設定，與「現在有效的人」手算對照：沒設＝六張犁、一悟；會計離職＝小辛辣光復；財務部主管兼會計＝央廚；兩位＝小辛辣品牌辦公室
const SET = { 'mzt-hq': ['DZY909'], 'mzt-js': ['DZY928'], 'mzt-gf': ['DZY929'], 'dzy-hq': ['DZY909'], ck: ['DZY912'], 'mala-hq': ['DZY928', 'DZY929'], 'mala-gf': ['DZY940'] };
const LIVE = { 'mzt-hq': ['DZY909'], 'mzt-js': ['DZY928'], 'mzt-gf': ['DZY929'], 'dzy-hq': ['DZY909'], ck: ['DZY912'], 'mala-hq': ['DZY928', 'DZY929'] };
const STORE = { 'mala-gf': 'S01', 'dzy-hq': 'S10', ck: 'S11', 'mzt-hq': 'S20', 'mzt-js': 'S21', 'mzt-gf': 'S22', 'mzt-lzl': 'S23', 'mala-hq': 'S30' };   // 一悟沒有損益表
const FIN_HEADS = ['DZY904', 'DZY912'];

const staffSet = (app, emp, key, val) => { app.sheets.staff._data.find((x) => x[app.sb.STF_COL.emp_no] === emp)[app.sb.STF_COL[key]] = val; };
function setAcct(app, unit, emps) {
  const cur = rowsOf(app, 'apv_accountants').find((r) => r.unit === unit);
  app.now += 1000;
  const r = post(app, 'admin', 'apvAcctSave', { unit, emps, expected_updated_at: cur ? Number(cur.updated_at) : 0 });
  if (!r.ok) throw new Error('設會計失敗 ' + J(r));
}
/** o：{dir, cost（歸屬單位開關，預設開）, v2（固定三關，預設開）, dup（APV_DUP_CHECK_TYPES）, accts, listed} */
function make(o = {}) {
  const app = freshApp({ v2: '1', monthly: '1', dir: o.dir || process.env.APV_GS_DIR, people: peopleWith({}, ADD), now: o.now });
  app.sheets.regions._data.push(['r-mzt-a', '墨竹亭一區', 'mzt', 'mzt-gf', 'DZY925', 'TRUE', '', ''], ['r-mzt-b', '墨竹亭二區', 'mzt', 'mzt-js,mzt-lzl', 'DZY930', 'TRUE', '', '']);
  if (o.cost !== null) app.props.APV_ADV_COST_UNIT_ON = o.cost === undefined ? '1' : o.cost;
  if (o.v2 !== null) app.props.APV_UNITPAY_V2_ON = o.v2 === undefined ? '1' : o.v2;
  if (o.dup) app.props.APV_DUP_CHECK_TYPES = o.dup;
  if (o.listed) app.props.APV_COST_ALL_UNIT_EMPS = o.listed;
  const accts = o.accts || SET;
  Object.keys(accts).forEach((u) => setAcct(app, u, accts[u]));
  staffSet(app, 'DZY940', 'status', 'left');
  app.sheets.users._data.find((r) => r[0] === 'u940')[7] = 'FALSE';   // 離職＝帳號也停用
  return app;
}
const PAY = '2026-12-25';
const upBody = (amount, x) => Object.assign({ pay_date: PAY, spend_date: '2026-11-20', category: 'repair', amount, desc: '測試維修', vendor_name: '範例冷凍行' }, x || {});
const sendUp = (app, emp, amount, cost, x) => send(app, emp, amount, { type: 'unitpay', body: upBody(amount, Object.assign(cost === undefined ? {} : { cost_unit: cost }, x || {})) });
const need = (r) => { if (!r.ok) throw new Error(J(r)); return r.data; };
const form = (app, id) => need(post(app, 'admin', 'apvGet', { id })).form;
const candsOf = (g) => (g.step === null ? [] : (g.route.steps[g.step].candidates || []).map((x) => x.emp));
/** 一路簽到底，每關由第一位候選人簽（固定排序，新舊版才會挑同一位）；回實際按核准的人 */
function signAll(app, id, stop) {
  const who = [];
  for (let n = 0; n < 8; n++) {
    const g = form(app, id);
    if (g.status !== 'signing' || (stop && g.route.steps[g.step].gate === stop) || (stop === 'fin' && g.route.steps[g.step].role === 'fin_head')) break;
    const c = candsOf(g).slice().sort()[0];
    app.now += 60000;
    need(decide(app, c, id, 'approve'));
    who.push(c);
  }
  return who;
}
const reject = (app, id) => { const g = form(app, id); need(decide(app, candsOf(g)[0], id, 'reject', '測試退回')); };
const resub = (app, emp, id, amount, x) => post(app, emp, 'apvResubmit', { id, rev: Number(formRow(app, id).rev), step: null, body: upBody(amount, x), files: [upload(app, emp)] });
const reassign = (app, id, to) => { const g = form(app, id); return post(app, 'DZY911', 'apvReassign', { id, rev: g.rev, step: g.step, to, reason: '測試改派' }); };
const mark = (app, id, who) => post(app, who || 'DZY912', 'apvRemitMark', { id, rev: Number(formRow(app, id).rev), paid_date: '2026-12-15' });
const remitRow = (app, who, id) => need(post(app, who, 'apvRemitList', { state: 'all' })).rows.find((r) => r.id === id);
const pnlRow = (app, id) => rowsOf(app, 'apv_pnl').find((r) => r.form_id === id);
const bodyOf = (app, id) => JSON.parse(formRow(app, id).body_json);
const seers = (app, id) => ALL.filter((e) => post(app, e, 'apvGet', { id }).ok);
const norm = (x) => J(x).replace(/F[0-9A-Z]{8,24}/g, 'F#').replace(/[0-9a-f]{64}/g, 'SHA').replace(/client-\d+-x/g, 'CID');

// ===== 1. 沒選別的單位：新舊後端逐欄相同（金額級距 × 送件人角色 × 單位 × 付款日 × 固定三關開關 × 選自己單位的兩種寫法）=====
section(1, () => {
  // 每個組織位置各一位：門市正職／店長／區經理、品牌辦公室總監／督導／行政、央廚同仁／廠長／總監、總部同仁／總監／會計／財務主管／執行長／總經理／董事長、沒設會計的品牌
  const SENDERS = ['DZY901', 'DZY902', 'DZY925', 'DZY937', 'DZY924', 'DZY930', 'DZY916', 'DZY923', 'DZY918', 'DZY919', 'DZY920', 'DZY907', 'DZY915', 'DZY909', 'DZY928', 'DZY912', 'DZY905', 'DZY904', 'DZY906', 'DZY926'];
  const COMBO = [[1, '2026-12-20'], [5000, '2026-12-14'], [5001, '2027-02-28'], [30001, '2026-12-15'], [999999, '2026-12-16']];
  // 卡關是這次改的規則，另在第 6 節驗；這裡拿掉「待出帳那段」的 stuck、remit_due，其餘逐字比
  const noDue = (r) => { const x = JSON.parse(J(r)); const f = x.data && x.data.form; if (f && f.status === 'handling') { delete f.stuck; delete f.remit_due; } return x; };
  /** 回應多的 charge_unit（實際歸屬，這裡一定是自己單位）先驗再拿掉，其餘逐字比 */
  const noCharge = (r, unit, old) => { const x = JSON.parse(J(r)), c = x.data.charge_unit; delete x.data.charge_unit; return (old ? c === undefined : !!c && c.unit === unit) ? x : { 實際歸屬不對: c }; };
  /** 付款日在未來月份（這裡只有 2027-02）、單位有損益表對照的已匯款列，2027-01-02「匯款日可選未來」起多寫「到那個月才記入損益」：先驗值再拿掉，其餘逐字比 */
  const noWait = (app, r, pay, old) => { if (pay.slice(0, 7) !== '2027-02' || !app.sb.APV_PNL_UNIT_STORE.hasOwnProperty(r.unit)) return r; const { pnl_state: st, pnl_text: tx, ...x } = r; return (old ? st === undefined && tx === undefined : st === 'wait' && tx === '到 2027 年 2 月才記入損益') ? x : { 損益字樣不對: r }; };
  const run = (o, emp, own) => {
    const app = make(o), out = [];
    COMBO.forEach(([amt, pay]) => {
      const x = Object.assign({ pay_date: pay }, own === undefined ? {} : { cost_unit: own });
      const pv = post(app, emp, 'apvRoutePreview', { type: 'unitpay', amount: amt });
      const r = sendUp(app, emp, amt, undefined, x), id = r.data.id;
      out.push(['預告', pv], ['送出', noCharge(r, formRow(app, id).unit, o.dir === OLD)], ['看得到（簽核中）', seers(app, id)], ['單', noDue(post(app, 'admin', 'apvGet', { id }))]);
      const who = signAll(app, id);
      out.push(['誰簽', who], ['看得到（待出帳）', seers(app, id)], ['單2', noDue(post(app, emp, 'apvGet', { id }))], ['匯款列', ['DZY909', 'DZY928', 'DZY912'].map((w) => remitRow(app, w, id))]);
      out.push(['標記', mark(app, id)], ['匯款列2', noWait(app, remitRow(app, 'DZY912', id), pay, o.dir === OLD)], ['事件', eventsOf(app, id)], ['列', formRow(app, id)], ['損益列', pnlRow(app, id) || null]);
    });
    out.push(['摘要', post(app, 'DZY909', 'apvRemitSummary')], ['推損益', app.sb.apvPnlClaim_(app.now + 90 * 86400000, 50)], ['匯出', post(app, 'DZY912', 'apvExport', { month: '2026-12' })],
      ['總表', post(app, 'DZY912', 'apvExport', { month: '2026-12', summary: true })], ['版次', rowsOf(app, 'apv_revisions').map((x) => [x.form_id, x.body_json, x.route_json])]);
    return out.map(([k, v]) => [k, norm(v)]);
  };
  [['固定三關開（正式站）', {}], ['固定三關關（舊路線）', { v2: '0' }]].forEach(([name, o]) => {
    const bad = [];
    let n = 0;
    SENDERS.forEach((emp) => {
      const was = run(Object.assign({}, o, { dir: OLD }), emp);
      const unit = peopleWith({}, ADD).find((p) => p[0] === emp)[3];
      [['沒帶欄位', undefined], ['帶自己單位', unit]].forEach(([how, own]) => {
        const now = run(o, emp, own);
        n += now.length;
        now.forEach((x, i) => { if (x[1] !== was[i][1]) bad.push([emp, how, x[0], x[1].slice(0, 300), was[i][1].slice(0, 300)]); });
      });
    });
    ok(n > 2000 && !bad.length, `1 ${name}：${SENDERS.length} 種送件人 × ${COMBO.length} 組金額與付款日，沒帶欄位與帶自己單位共 ${n} 項（預告、路線、看單權、匯款列、損益、事件、匯出）與上一版逐字相同`, bad.slice(0, 2));
  });
});

// ===== 2. 選別的單位：矩陣 =====
section(2, () => {
  const WHO = [
    // [送件人, 說明, 自己單位, 要試的歸屬單位, 第 1 關的人（跟自己單位時一樣）]
    ['DZY930', '區督導', 'mzt-hq', ['mzt-js', 'mzt-lzl'], 'DZY924'],
    ['DZY924', '品牌總監', 'mzt-hq', ['mzt-js', 'mzt-gf', 'mzt-lzl'], 'DZY905'],
    ['DZY915', '總部總監', 'dzy-hq', ['mzt-js', 'mala-gf', 'mala-hq', 'ck', 'yiwu-js'], 'DZY905'],
    ['DZY920', '廚藝總監', 'ck', ['mzt-gf', 'dzy-hq', 'mzt-lzl', 'mala-gf'], 'DZY905'],
    ['DZY905', '執行長', 'dzy-hq', ['mzt-js', 'ck', 'mzt-lzl', 'mala-gf', 'mala-hq'], 'DZY904'],
    ['DZY904', '總經理（兼財務部主管）', 'dzy-hq', ['mzt-js', 'ck', 'mzt-lzl'], 'DZY905'],
    ['DZY906', '董事長', 'dzy-hq', ['mzt-gf', 'yiwu-js', 'mala-gf'], 'DZY905'],
    ['DZY912', '財務部總監（自己是央廚的會計）', 'dzy-hq', ['ck', 'mzt-js', 'mzt-lzl'], 'DZY905'],
    ['DZY909', '總部會計（在指定名單）', 'dzy-hq', ['mzt-hq', 'mzt-js', 'mala-gf'], 'DZY905'],
    ['DZY928', '金山的會計（在指定名單）', 'dzy-hq', ['mzt-js', 'mala-hq', 'mzt-gf'], 'DZY905']
  ];
  const listed = 'DZY909,DZY928';
  const accts = Object.assign({}, SET, { 'yiwu-js': ['DZY929'] }), live2 = Object.assign({}, LIVE, { 'yiwu-js': ['DZY929'] });   // 一悟：有會計、沒有損益表
  let rows = 0, refused = 0;
  const bad = [];
  const note = (...a) => bad.push(a);
  // 把「歸屬單位的會計」搬到「自己單位」、用上一版程式送同一張自己單位的單＝標準答案（同一人合併、略過、送出即通過全都跟現行規則一樣，只是看的單位換了）
  const strip = (steps) => steps.map((s) => { const x = Object.assign({}, s); delete x.scope; return x; });
  WHO.forEach(([emp, , own, costs, head]) => costs.forEach((cost) => {
    const gold = make({ dir: OLD, listed, accts: Object.assign({}, { ck: SET.ck }, { [own]: accts[cost] || [] }) });
    const app = make({ listed, accts });
    [1, 5001, 30001].forEach((amt) => {
      if (!live2[cost]) {   // 沒有有效的單位會計：不可選，送出與預告都擋、不留單
        refused++;
        const p = post(app, emp, 'apvRoutePreview', { type: 'unitpay', amount: amt, cost_unit: cost }), s = sendUp(app, emp, amt, cost);
        if (![p, s].every((x) => x.error === 'bad_request' && x.reason === 'unit_no_acct' && x.unit === cost) || rowsOf(app, 'apv_forms').length) note(emp, cost, amt, '沒會計的單位應該拒絕', p, s);
        return;
      }
      rows++;
      const at = app.now; gold.now = at;
      const pv = post(app, emp, 'apvRoutePreview', { type: 'unitpay', amount: amt, cost_unit: cost });
      const r = sendUp(app, emp, amt, cost), g0 = sendUp(gold, emp, amt);
      if (!r.ok || !g0.ok || !pv.ok) { note(emp, cost, amt, '送不出去', r, g0, pv); return; }
      const id = r.data.id, f = form(app, id), g = form(gold, g0.data.id);
      const acct = f.route.steps.find((s) => s.gate === 'unit_acct');
      const live = live2[cost], self = live.includes(emp);
      // 手算對照
      if (r.data.cost_unit !== cost || f.cost_unit.unit !== cost || formRow(app, id).unit !== own || bodyOf(app, id).cost_unit !== cost) note(emp, cost, amt, '單上的兩個單位', r.data, f.cost_unit);
      if (f.route.unitpay.unit !== own || f.route.unitpay.cost_unit !== cost || acct.scope !== cost) note(emp, cost, amt, '路線快照', f.route.unitpay, acct);
      if (!eq(candsOf(f), [head])) note(emp, cost, amt, '第 1 關不是送件人的主管', candsOf(f));
      if (self ? !(acct.self && acct.by === emp && acct.status === 'done') : !eq((acct.candidates || []).map((x) => x.emp), live) || !!acct.vacant_skip !== !live.length) note(emp, cost, amt, '第 2 關的人', acct, live);
      // 預告＝送出
      if (!eq(strip(pv.data.steps).map((s) => Object.assign(s, { at: 0 })), strip(f.route.steps).map((s) => Object.assign(s, { at: 0 }))) || pv.data.unitpay.cost_unit.unit !== cost) note(emp, cost, amt, '預告跟送出不同');
      // 跟標準答案比：關卡、候選人、誰簽、略過、合併、事件
      const same = (a, b, k) => { if (!eq(a, b)) note(emp, cost, amt, k, a, b); };
      same([f.status, f.step, strip(f.route.steps)], [g.status, g.step, strip(g.route.steps)], '關卡與標準答案');
      const who = signAll(app, id), whoG = signAll(gold, g0.data.id);
      same(who, whoG, '實際簽的人');
      const f2 = form(app, id), g2 = form(gold, g0.data.id);
      same(strip(f2.route.steps), strip(g2.route.steps), '簽完的路線');
      const ev = (a, i) => eventsOf(a, i).map((e) => [e.actor, e.action, e.note.replace('費用歸屬單位', '這個單位')]);
      same(ev(app, id), ev(gold, g0.data.id), '事件紀錄');
      if (f2.status !== 'handling') note(emp, cost, amt, '沒進待出帳', f2.status);
      if (live.length && !self && !who.includes(live.slice().sort()[0])) note(emp, cost, amt, '歸屬單位會計沒簽到', who);
      // 匯款清單：列在歸屬單位、由歸屬單位的會計出帳
      const rr = remitRow(app, 'DZY912', id);
      if (rr.unit !== cost || rr.sender_unit.unit !== own || !eq(rr.accountants.map((x) => x.emp), live) || rr.amount !== amt || rr.payee !== '範例冷凍行' || rr.date !== PAY || (rr.pnl_state === 'no_store') !== !STORE[cost]) note(emp, cost, amt, '匯款列', rr);
      if (['DZY909', 'DZY928', 'DZY929', 'DZY912'].some((w) => remitRow(app, w, id).mine !== live.includes(w))) note(emp, cost, amt, '「待你出帳」算錯人');
      // 損益：店＝歸屬單位、月份＝希望付款日（不是費用日期）
      need(mark(app, id));
      const cl = app.sb.apvPnlClaim_(app.now, 50).filter((x) => x.form_id === id);
      if (STORE[cost] ? cl.length !== 1 || cl[0].store_id !== STORE[cost] || cl[0].spend_month !== '2026-12' || cl[0].acc_id !== 'A102' || cl[0].amount !== amt : cl.length !== 0) note(emp, cost, amt, '損益', cl);
      if (cl.length) app.sb.apvPnlMark_(id, { ok: true, month: '2026-12', row_id: 'r' }, app.now);
    });
  }));
  ok(rows === 69 && refused === 33 && !bad.length, `2 矩陣：有會計的 ${rows} 格（10 種送件人 × 同品牌／跨品牌／總部／央廚 × 3 種金額），沒設會計或會計離職的 ${refused} 格全部拒絕：第 2 關、送出即通過、同一人合併、匯款列、損益都對，且等於「上一版把會計換掉」的結果`, bad.slice(0, 3));

  // 個別情形講清楚
  const app = make({ listed });
  const acctOf = (r) => form(app, r.data.id).route.steps.find((s) => s.gate === 'unit_acct');
  const a = sendUp(app, 'DZY928', 500, 'mzt-js');
  ok(acctOf(a).self === true && eventsOf(app, a.data.id).some((e) => e.note === '本人核准（送件人就是費用歸屬單位的會計）'), '2 送件人就是歸屬單位的會計：第 2 關送出即通過（同現行「送件人就是單位會計」），事件講明是歸屬單位');
  const b = sendUp(app, 'DZY909', 500, 'mzt-js');
  ok(!acctOf(b).self && eq(acctOf(b).candidates.map((x) => x.emp), ['DZY928']), '2 送件人只是自己單位的會計：第 2 關不會自動通過，要歸屬單位的會計簽');
  const d = sendUp(app, 'DZY905', 500, 'mzt-gf');
  setAcct(app, 'mzt-gf', []);
  ok(acctOf(d).vacant_skip === true, '2 送出後歸屬單位的會計才拿掉：單子講明會略過');
  signAll(app, d.data.id);
  ok(eventsOf(app, d.data.id).some((e) => e.action === 'skip' && /費用歸屬單位目前沒有有效的會計/.test(e.note)), '2 略過的事件講明是歸屬單位沒有會計');
});

// ===== 2b. 改派資格 =====
section(2, () => {
  const app = make();
  const id = sendUp(app, 'DZY930', 800, 'mzt-js').data.id;
  signAll(app, id, 'unit_acct');
  ok(eq(candsOf(form(app, id)), ['DZY928']), '2b 停在第 2 關：歸屬單位（金山）的會計');
  const who = ALL.filter((e) => { const x = make(); const i = sendUp(x, 'DZY930', 800, 'mzt-js').data.id; signAll(x, i, 'unit_acct'); return reassign(x, i, e).ok; });
  ok(eq(who.slice().sort(), ['DZY904', 'DZY912', 'DZY928']), `2b 逐一試 ${ALL.length} 人：只能改派給歸屬單位的會計＋財務部主管，送件人單位的會計（DZY909）不行`, who);
  // 改派給財務部主管之後失效 → 回到歸屬單位的會計，不是送件人單位的會計
  need(reassign(app, id, 'DZY912'));
  ok(eq(candsOf(form(app, id)), ['DZY912']) && !post(app, 'DZY928', 'apvGet', { id }).ok, '2b 改派有效：只有他能簽，原會計看不到');
  staffSet(app, 'DZY912', 'status', 'left');
  ok(eq(candsOf(form(app, id)), ['DZY928']), '2b 改派的人離職：補一關，仍回到歸屬單位的會計', form(app, id).route.steps);
  need(decide(app, 'DZY928', id, 'approve'));
  ok(form(app, id).route.steps[form(app, id).step].role === 'fin_head', '2b 歸屬單位會計簽完，到財務部主管');
});

// ===== 3. 沒資格的人硬送、怪值 =====
section(3, () => {
  const app = make();
  const UNITS = ['mzt-js', 'mzt-gf', 'mzt-hq', 'mala-gf', 'mala-hq', 'dzy-hq', 'ck', 'yiwu-js'];
  const no = [['DZY901', 'mala-gf', '正職'], ['DZY902', 'mala-gf', '店長'], ['DZY931', 'mala-gf', '店長兼任別店店長'], ['DZY937', 'mzt-js', '金山店長'], ['DZY907', 'dzy-hq', '總部同仁'], ['DZY909', 'dzy-hq', '會計（不在名單）'], ['DZY919', 'ck', '廠長'], ['DZY923', 'mala-hq', '品牌行政']];
  const bad = [];
  let n = 0;
  no.forEach(([emp, own]) => UNITS.filter((u) => u !== own).forEach((u) => {
    n++;
    const r = sendUp(app, emp, 500, u), p = post(app, emp, 'apvRoutePreview', { type: 'unitpay', amount: 500, cost_unit: u });
    if (r.error !== 'bad_request' || p.error !== 'bad_request') bad.push([emp, u, r, p]);
  }));
  [['DZY930', 'mzt-gf', '別區'], ['DZY930', 'mala-gf', '別品牌'], ['DZY924', 'mala-gf', '別品牌'], ['DZY924', 'dzy-hq', '總部'], ['DZY905', 'mzt-wx', '停用的單位'], ['DZY905', 'no-such', '不存在'], ['DZY905', '__proto__', '怪代碼'], ['DZY905', 'constructor', '怪代碼']]
    .concat([123, ['mzt-js'], { unit: 'mzt-js' }, true].map((v) => ['DZY905', v, '型別不對']))
    .forEach(([emp, u]) => { n++; const r = sendUp(app, emp, 500, u); if (r.error !== 'bad_request') bad.push([emp, u, r]); });
  ok(!bad.length && rowsOf(app, 'apv_forms').length === 0 && rowsOf(app, 'apv_pnl').length === 0, `3 沒資格、範圍外、停用、不存在、型別不對共 ${n} 種硬送：全部拒絕（不是默默改成自己單位），沒留下任何單據或損益列`, bad.slice(0, 3));
  // 兩個開關
  [['歸屬單位開關關', { cost: '0' }], ['固定三關關', { v2: '0' }]].forEach(([name, o]) => {
    const x = make(o), r = sendUp(x, 'DZY905', 500, 'mzt-js');
    ok(r.error === 'bad_request' && sendUp(x, 'DZY905', 500).ok && sendUp(x, 'DZY905', 500, 'dzy-hq').ok, `3 ${name}：不能算別的單位，自己單位照常送`, r);
  });
  // 退回再送也擋
  const id = sendUp(app, 'DZY901', 500).data.id; reject(app, id);
  ok(resub(app, 'DZY901', id, 500, { cost_unit: 'mzt-js' }).error === 'bad_request' && formRow(app, id).status === 'rejected', '3 退回再送時硬塞別的單位：一樣拒絕、單子不動');
});

// ===== 4. 越權：誰看得到、誰簽得了 =====
section(4, () => {
  // 送件人 DZY930（墨竹亭品牌辦公室），歸金山。第 1 關 DZY924；歸屬單位會計 DZY928；原單位會計 DZY909；金山店長 DZY937
  const app = make();
  const files = (id) => ALL.filter((e) => post(app, e, 'apvFileMeta', { id: form(app, id).files[0].id }).ok);
  const todo = (id) => ALL.filter((e) => { const t = post(app, e, 'apvTodo'); return t.ok && t.data.sign.some((f) => f.id === id); });
  const HR = 'DZY911', REMIT = ['DZY904', 'DZY909', 'DZY911', 'DZY912', 'DZY924', 'DZY928', 'DZY929', 'DZY930'];   // 待出帳後：財務部與有匯款清單權限的人＋簽過的＋送件人＋人資（現行規則）
  const own = sendUp(app, 'DZY930', 800).data.id, js = sendUp(app, 'DZY930', 800, 'mzt-js').data.id;
  /** 不是這一關的人全部試按核准：都不能成功、單子不動 */
  const force = (id) => { const before = formRow(app, id).route_json, c = candsOf(form(app, id)); return ALL.filter((e) => !c.includes(e)).filter((e) => decide(app, e, id, 'approve').ok || formRow(app, id).route_json !== before); };
  const stage = (id, want, label) => { const s = seers(app, id).sort(); ok(eq(s, want.slice().sort()) && eq(files(id).sort(), s), `4 ${label}：看得到單與附件的人剛好是 ${want.length} 位`, s); };
  stage(js, ['DZY930', 'DZY924', HR], '第 1 關');
  ok(eq(todo(js), ['DZY924']) && !force(js).length, '4 第 1 關：只有送件人的主管待簽，其他人（含兩邊會計、金山店長、財務部主管）硬按都不成', force(js));
  signAll(app, js, 'unit_acct'); signAll(app, own, 'unit_acct');
  stage(js, ['DZY930', 'DZY924', HR, 'DZY928'], '第 2 關（歸金山）');
  stage(own, ['DZY930', 'DZY924', HR, 'DZY909'], '對照：沒選別單位的第 2 關');
  ok(eq(todo(js), ['DZY928']) && !force(js).length, '4 第 2 關：只有歸屬單位的會計簽得了；原單位會計、別單位會計、金山店長都不行', force(js));
  ok(['DZY909', 'DZY929', 'DZY937'].every((e) => post(app, e, 'apvGet', { id: js }).error === 'forbidden' && decide(app, e, js, 'approve').error === 'not_found'), '4 看不到的人硬查、硬簽：查＝forbidden、簽＝當作沒這張單（不洩漏）');
  need(decide(app, 'DZY928', js, 'approve')); need(decide(app, 'DZY909', own, 'approve'));
  stage(js, ['DZY930', 'DZY924', HR, 'DZY928'].concat(FIN_HEADS), '第 3 關');
  signAll(app, js); signAll(app, own);
  stage(js, REMIT, '待出帳（歸金山）'); stage(own, REMIT, '對照：沒選別單位的待出帳');
  ok(!post(app, 'DZY937', 'apvGet', { id: js }).ok && !post(app, 'DZY937', 'apvRemitList', {}).ok, '4 金山店長從頭到尾看不到（同個人代墊：歸屬單位的主管不會因此看到）');
  need(mark(app, js, 'DZY928')); need(mark(app, own, 'DZY909'));
  stage(js, REMIT, '已匯款');
  // 個人代墊同一組對照：待出帳後看得到的人是同一套規則
  const adv = send(app, 'DZY930', 800, { b: { cost_unit: 'mzt-js' } }).data.id;
  signAll(app, adv);
  ok(eq(seers(app, adv).sort(), REMIT.slice().sort()), '4 對照：同一位送件人、同歸金山的個人代墊，待出帳後看得到的人完全相同', seers(app, adv));
  // 沒有匯款權限的人不能標記
  const z = sendUp(app, 'DZY930', 300, 'mzt-js').data.id; signAll(app, z);
  ok(['DZY930', 'DZY924', 'DZY937', 'DZY901'].every((e) => !mark(app, z, e).ok) && formRow(app, z).status === 'handling', '4 沒有匯款清單權限的人不能標記已匯款');
  ok(need(mark(app, z)) && mark(app, z).error === 'conflict', '4 已標記的再標一次：擋下（不會匯兩次）');
});

// ===== 5. 一次送多張 =====
section(5, () => {
  const app = make();
  let n = 0;
  const one = (emp, i, total, o = {}) => post(app, emp, 'apvSubmit', Object.assign({ client_id: o.cid || `client-batch-${++n}-x`, type: 'unitpay', body: upBody(100 + i, o.body), files: [upload(app, emp)] }, total === undefined ? {} : { batch: { n: total, i } }, o.top || {}));
  const count = () => rowsOf(app, 'apv_forms').length;
  const ten = Array.from({ length: 10 }, (_, k) => one('DZY930', k + 1, 10, { body: k % 2 ? { cost_unit: 'mzt-js' } : {} }));
  ok(ten.every((r) => r.ok) && new Set(ten.map((r) => r.data.id)).size === 10 && count() === 10, '5 可以選別單位的主管：10 張都送得出去，各自一張單');
  ok(one('DZY930', 11, 10).error === 'bad_request' && one('DZY930', 11, 11).error === 'bad_request' && one('DZY930', 1, 11).error === 'bad_request' && count() === 10, '5 第 11 張：擋下、不留單（申報 11 張的，第 1 張就擋）');
  ok(['DZY901', 'DZY902', 'DZY909', 'DZY907'].every((e) => one(e, 1, 2).error === 'bad_request') && count() === 10, '5 不能選別單位的人：一次送 2 張以上就擋');
  ok(one('DZY901', 1, 1).ok && one('DZY901', 1).ok && count() === 12, '5 一般同仁單張照常（沒帶 batch，或申報 1 張）');
  ok([{ n: 2 }, { i: 1 }, { n: '2', i: 1 }, { n: 2, i: 0 }, { n: 2, i: 3 }, { n: 1.5, i: 1 }, [2, 1], 'x', 5, { n: -1, i: -1 }].every((b) => one('DZY930', 1, undefined, { top: { batch: b } }).error === 'bad_request') && count() === 12, '5 batch 格式不對：擋下');
  const off = make({ v2: '0' });
  ok(post(off, 'DZY930', 'apvSubmit', { client_id: 'client-batch-off-x', type: 'unitpay', body: upBody(100), files: [upload(off, 'DZY930')], batch: { n: 2, i: 1 } }).error === 'bad_request', '5 固定三關沒開：不能一次送多張');
  // 中途失敗再重送：第 1、2 張成功、第 3 張欄位錯、第 4 張成功但回應沒收到 → 整批用原本的 client_id 再送
  const c0 = count(), cid = [1, 2, 3, 4].map((k) => `client-retry-${k}-x`);
  const pays = cid.map((c, k) => ({ client_id: c, type: 'unitpay', body: upBody(700 + k, { cost_unit: 'mzt-js' }), files: [upload(app, 'DZY930')], batch: { n: 4, i: k + 1 } }));
  pays[2].body.amount = 0;
  const first = pays.map((p) => post(app, 'DZY930', 'apvSubmit', p));
  ok(first[0].ok && first[1].ok && first[2].error === 'bad_amount' && first[3].ok && count() === c0 + 3, '5 中間一張欄位錯：其他張不受影響', first);
  pays[2].body.amount = 702;
  ['', 'unitpay'].forEach((sw) => {
    app.props.APV_DUP_CHECK_TYPES = sw;
    const again = pays.map((p) => post(app, 'DZY930', 'apvSubmit', Object.assign({ retry: true }, p)));
    ok(again.every((r) => r.ok) && [0, 1, 3].every((k) => again[k].data.id === first[k].data.id && again[k].data.existing === true && again[k].data.cost_unit === 'mzt-js') && count() === c0 + 4, `5 整批重送（重送比對開關${sw ? '開' : '關'}）：已收下的回原單、只補沒成功的那張，不多一張`, again.map((r) => r.data || r));
  });
  // 收下之後失去資格：重送仍回原單（不會被資格檢查擋成「沒送出」而誘使他再開一張）
  app.sheets.regions._data.find((x) => x[0] === 'r-mzt-b')[4] = 'DZY924'; app.sb.regionCtxReset_();
  const late = post(app, 'DZY930', 'apvSubmit', pays[0]);
  ok(late.ok && late.data.id === first[0].data.id && count() === c0 + 4, '5 收下之後不再負責那一區：重送同一張仍回原單');
  const a = post(app, 'DZY901', 'apvSubmit', { client_id: 'client-adv-b-x', type: 'advance', body: advBody(100), files: [upload(app, 'DZY901')], batch: { n: 99, i: 1 } });
  ok(a.ok, '5 個人代墊不看 batch（行為不變）');
});

// ===== 6. 卡關 =====
section(6, () => {
  const H = 3600 * 1000;
  const setPay = (app, id, v) => { const d = app.sheets.apv_forms._data, r = d.find((x, i) => i > 0 && x[d[0].indexOf('id')] === id), k = d[0].indexOf('body_json'), b = JSON.parse(r[k]); if (v === undefined) delete b.pay_date; else b.pay_date = v; r[k] = JSON.stringify(b); };
  const mk = (pay, cost) => { const app = make({ now: tp('2026-12-22 10:00') }); const id = sendUp(app, 'DZY930', 800, cost, { pay_date: pay }).data.id; signAll(app, id); return { app, id, at: Number(formRow(app, id).step_at) }; };
  const look = ({ app, id }, ms) => { app.now = ms; const v = form(app, id), d = app.sb.apvDigest_(); return [v.stuck, d.count === 1 && d.text.includes(id), v.remit_due]; };
  ['mzt-js', undefined].forEach((cost) => {
    const x = mk('2026-12-31', cost), name = cost ? '歸別單位' : '自己單位';
    ok(eq(look(x, x.at + 100 * H), [false, false, '2026-12-31']), `6 ${name}：進清單超過 72 小時、還沒到希望付款日：不卡關，回 remit_due`);
    ok(eq(look(x, tp('2026-12-31 00:00')), [false, false, '2026-12-31']) && look(x, tp('2026-12-31 23:59'))[0] === false, `6 ${name}：付款日當天（台北 00:00～23:59）不卡關`);
    ok(eq(look(x, tp('2027-01-01 00:00')), [true, true, '2026-12-31']), `6 ${name}：隔天台北 00:00（UTC 還是前一天 16:00、還跨年）起卡關，每日彙整也列`);
    ok(look(x, Date.parse('2026-12-31T15:59:59.999Z'))[0] === false && look(x, Date.parse('2026-12-31T16:00:00.000Z'))[0] === true, `6 ${name}：UTC 15:59:59.999 不算、16:00 起算`);
    x.app.now = tp('2027-01-05 10:00'); need(post(x.app, 'DZY912', 'apvRemitMark', { id: x.id, rev: 1, paid_date: '2027-01-05' }));
    ok(eq(look(x, tp('2027-01-05 10:00')), [false, false, undefined]), `6 ${name}：標記已匯款後不卡關`, look(x, tp('2027-01-05 10:00')));
  });
  const p = mk('2026-12-20');
  ok(look(p, p.at)[0] === true, '6 簽完時付款日已經過了：一進清單就算卡關');
  [['空白', ''], ['沒有這個欄位', undefined], ['不是日期', '下週五'], ['不存在的日子', '2026-02-30'], ['格式不對', '2026/12/31'], ['null', null], ['數字', 20261231], ['物件', {}]].forEach(([name, v]) => {
    const x = mk('2026-12-31'); setPay(x.app, x.id, v);
    const a = look(x, x.at + 72 * H - 1), b = look(x, x.at + 72 * H);
    ok(eq(a, [false, false, undefined]) && eq(b, [true, true, undefined]), `6 付款日${name}：照舊 72 小時（差 1 毫秒不算、剛好滿就算），沒有 remit_due`, [a, b]);
  });
  const s = make({ now: tp('2026-12-22 10:00') }), id = sendUp(s, 'DZY930', 800, 'mzt-js', { pay_date: '2026-12-20' }).data.id, t0 = s.now;
  ok(look({ app: s, id }, t0 + 72 * H - 1)[0] === false && look({ app: s, id }, t0 + 72 * H)[0] === true && form(s, id).remit_due === undefined, '6 還在簽核中：不看付款日，照舊同一關 72 小時');
});

// ===== 7. 重送比對 =====
section(7, () => {
  const scen = (sw, first, second, o = {}) => {
    const app = make({ dup: sw, listed: 'DZY909' }), who = o.who || 'DZY930';
    const pay = { client_id: 'client-dup-case-x', type: 'unitpay', body: upBody(900, first), files: [upload(app, who)] };
    const a = need(post(app, who, 'apvSubmit', pay));
    if (o.between) o.between(app);
    const snap = J([rowsOf(app, 'apv_forms'), rowsOf(app, 'apv_events'), rowsOf(app, 'apv_pnl'), rowsOf(app, 'apv_revisions')]);
    const body = upBody(900, second);
    const b = post(app, who, 'apvSubmit', { client_id: pay.client_id, type: 'unitpay', body, files: pay.files, retry: true });
    return { a, b, same: J([rowsOf(app, 'apv_forms'), rowsOf(app, 'apv_events'), rowsOf(app, 'apv_pnl'), rowsOf(app, 'apv_revisions')]) === snap };
  };
  const js = { cost_unit: 'mzt-js' }, lzl = { cost_unit: 'mzt-lzl' }, none = {}, own = { cost_unit: 'mzt-hq' };
  const cat = (n) => ({ category: 'other', category_note: n }), other = { category: 'other' };
  // [名稱, 第一次, 第二次, 算不算不同]
  const T = [
    ['只改歸屬單位（金山→六張犁）', js, lzl, true], ['只改歸屬單位（自己→金山）', none, js, true], ['只改歸屬單位（金山→自己）', js, own, true], ['只改歸屬單位（金山→沒帶）', js, none, true],
    ['只改自訂類別名稱', cat('冷氣保養'), cat('水塔清洗'), true], ['拿掉自訂類別名稱', cat('冷氣保養'), other, true], ['加上自訂類別名稱', other, cat('冷氣保養'), true], ['自訂名稱改成不合規的', cat('冷氣保養'), cat('一'.repeat(21)), true],
    ['完全相同（歸金山）', js, js, false], ['沒帶＝自己單位', none, own, false], ['自訂名稱多了空白', cat('冷氣 保養'), cat('  冷氣   保養 '), false], ['自訂名稱同既有類別', { category: 'transport' }, cat('交通'), false], ['不是「其他」時名稱不算', js, Object.assign({ category_note: '外送費' }, js), false]
  ];
  T.forEach(([name, x, y, differs]) => {
    const on = scen('unitpay', x, y), off = scen('', x, y);
    if (differs) ok(on.b.error === 'duplicate_mismatch' && (on.b.id || (on.b.data || {}).id) === on.a.id && on.same, `7 開關開・${name}：擋下、帶原單號、什麼都不寫`, on.b);
    else ok(on.b.ok && on.b.data.id === on.a.id && on.b.data.existing === true && on.b.data.compared === true && on.same, `7 開關開・${name}：不算不同，回原單（compared）`, on.b);
    ok(off.b.ok && off.b.data.id === off.a.id && off.b.data.existing === true && off.b.data.compared === undefined && eq(off.b.data.cost_unit, off.a.cost_unit) && off.same, `7 開關關・${name}：回原單、不多開；有 existing 沒有 compared（畫面要當成改的沒生效），cost_unit 是原單的`, off.b);
  });
  // 送件後調職：同個人代墊
  const moved = scen('unitpay', none, { cost_unit: 'mzt-js' }, { between: (app) => staffSet(app, 'DZY930', 'unit', 'mzt-js') });
  ok(moved.b.ok && moved.b.data.compared === true, '7 送件後調職，畫面自動帶現在的自己單位：不算不同（同個人代墊）', moved.b);
  ok([123, [], {}].every((v) => scen('unitpay', none, { cost_unit: v }).b.error === 'bad_request'), '7 歸屬單位型別不對：跟首次送件一樣回格式錯誤');
  ok(scen('personnel,travel', js, lzl).b.ok && scen('UNITPAY', js, lzl).b.ok, '7 開關沒列到 unitpay（或寫錯大小寫）：視同關');
});

// ===== 8. 自訂類別 =====
section(8, () => {
  const app = make();
  const r = sendUp(app, 'DZY930', 800, 'mzt-js', { category: 'other', category_note: ' 冷氣　 保養 ' }), id = r.data.id;
  ok(bodyOf(app, id).category === 'other' && bodyOf(app, id).category_note === '冷氣 保養' && form(app, id).body.category_note === '冷氣 保養', '8 存法同個人代墊：category 仍是 other、名稱另存；明細與 PDF 用的 body 帶得到');
  const n = sendUp(app, 'DZY901', 300, undefined, { category: 'other', category_note: '水塔清洗' });
  ok(n.ok && bodyOf(app, n.data.id).category_note === '水塔清洗', '8 自訂類別所有人都能用，不限可選別單位的人');
  ok(bodyOf(app, sendUp(app, 'DZY901', 300, undefined, { category: 'other', category_note: '交通' }).data.id).category === 'transport', '8 名稱同既有類別：記成既有類別');
  const none = sendUp(app, 'DZY901', 300, undefined, { category: 'other', category_note: '' });
  ok(none.ok && !('category_note' in bodyOf(app, none.data.id)), '8 空白＝沒有自訂，照舊顯示「其他」');
  ok(['一'.repeat(21), 'a\u0007b', 'repair', 5].every((v) => sendUp(app, 'DZY901', 300, undefined, { category: 'other', category_note: v }).error === 'bad_request'), '8 超過 20 字、控制字元、內部代碼、不是字串：擋下');
  const keep = sendUp(app, 'DZY901', 300, undefined, { category: 'repair', category_note: '外送費' });
  ok(keep.ok && !('category_note' in bodyOf(app, keep.data.id)), '8 不是「其他」時忽略名稱、不存');
  signAll(app, id);
  ok(remitRow(app, 'DZY912', id).category === '冷氣 保養', '8 匯款清單列的類別＝自訂名稱');
  need(mark(app, id));
  const ex = need(post(app, 'DZY912', 'apvExport', { month: '2026-12' })).rows.find((x) => x.id === id);
  ok(ex.category === '冷氣 保養' && ex.unit_name === '墨竹亭品牌辦公室' && ex.cost_unit_name === '墨竹亭・新竹金山' && ex.vendor === '範例冷凍行', '8 匯出 CSV：類別＝自訂名稱、另列歸屬單位', ex);
  const sum = need(post(app, 'DZY912', 'apvExport', { month: '2026-12', summary: true })).units, hit = sum.find((u) => u.forms.some((f) => f.id === id));
  ok(hit.unit === 'mzt-js' && hit.forms.find((f) => f.id === id).category === '冷氣 保養' && hit.forms.find((f) => f.id === id).sender_unit_name === '墨竹亭・墨竹亭品牌辦公室', '8 單位當月總表：列在歸屬單位底下', hit);
  ok(eq(app.sb.apvPnlClaim_(app.now, 50).map((x) => [x.form_id, x.store_id, x.acc_id]), [[id, 'S21', 'A107']]), '8 損益科目＝跟個人代墊自訂類別相同（A107 其他）');
});

// ===== 9. 能力旗標 =====
section(9, () => {
  const flag = (o, emp) => need(post(make(o), emp, 'apvCostUnits')).unitpay;
  ok(eq(flag({}, 'DZY930'), { cost_unit: true, no_acct: ['mzt-lzl'], batch_max: 10, custom_category: true, dup_check: false }), '9 可選別單位的主管：旗標全開，重送比對沒設＝false');
  ok(eq(flag({ dup: 'unitpay' }, 'DZY930'), { cost_unit: true, no_acct: ['mzt-lzl'], batch_max: 10, custom_category: true, dup_check: true }), '9 APV_DUP_CHECK_TYPES 有列 unitpay：dup_check true');
  ok(eq(flag({ dup: 'personnel, unitpay' }, 'DZY901'), { cost_unit: false, no_acct: [], batch_max: 1, custom_category: true, dup_check: true }), '9 一般同仁：不能選別單位、不能一次多張，但查得到重送比對開關');
  ok(['personnel', 'Unitpay', 'unitpay；travel', ''].every((d) => flag({ dup: d }, 'DZY901').dup_check === false), '9 開關沒列到或寫錯：false（畫面維持鎖住）');
  ok(flag({ v2: '0' }, 'DZY905').cost_unit === false && flag({ cost: '0' }, 'DZY905').cost_unit === false && flag({ cost: '0' }, 'DZY905').batch_max === 1, '9 兩個開關任一沒開：不能選別單位');
  const v2off = need(post(make({ v2: '0' }), 'DZY905', 'apvCostUnits'));
  ok(v2off.on === true && v2off.units.length > 0, '9 固定三關沒開：個人代墊用的 on、units 不受影響');
  const was = need(post(make({ dir: OLD }), 'DZY905', 'apvCostUnits'));
  ok(was.unitpay === undefined && was.on === true, '9 舊後端沒有 unitpay 鍵：新畫面看不到旗標就不顯示選項');
  const old = make({ dir: OLD }), r = sendUp(old, 'DZY905', 500, 'mzt-js');
  ok(r.ok && r.data.cost_unit === undefined, '9 說明為什麼一定要看旗標：舊後端收到歸屬單位會默默忽略（回應沒有 cost_unit）');
});

// ===== 10. 退回上一版（同一份資料改用上一版程式），再升回來 =====
section(10, () => {
  const now = make({ accts: Object.assign({}, SET, { 'yiwu-js': ['DZY929'] }) });   // 一悟：有會計、沒有損益表
  const mk = (stage, x) => { const id = sendUp(now, 'DZY930', 5001, 'mzt-js', x).data.id; if (stage === 'acct') signAll(now, id, 'unit_acct'); if (stage === 'hand' || stage === 'paid') signAll(now, id); if (stage === 'paid') need(mark(now, id)); return id; };
  const s1 = mk('head'), s2 = mk('acct'), lapse = mk('acct'), hand = mk('hand', { category: 'other', category_note: '冷氣保養' }), paid = mk('paid'), retry = mk('paid'), pushed = mk('paid'), back = mk('acct');
  const nostore = sendUp(now, 'DZY905', 600, 'yiwu-js').data.id; signAll(now, nostore); need(mark(now, nostore));
  need(reassign(now, lapse, 'DZY912'));
  ok(eq([pnlRow(now, hand).state, pnlRow(now, hand).last_code, pnlRow(now, hand).store_id, pnlRow(now, hand).month], ['failed', 'UCU_HOLD', 'S21', '2026-12']), '10 送出就寫保留列（UCU_HOLD），月份＝希望付款日', pnlRow(now, hand));
  const m = now.sb.apvPnlMark_(retry, { code: 'TIMEOUT' }, now.now);
  ok(m.state === 'pending' && m.last_code === 'TIMEOUT' && pnlRow(now, retry).last_code === 'UCU_TIMEOUT', '10 推損益失敗要再試的：續存保留列，對外代碼不帶前綴', [m, pnlRow(now, retry)]);
  now.sb.apvPnlMark_(pushed, { ok: true, month: '2026-12', row_id: 'r9' }, now.now);
  const prev = make({ dir: OLD });
  Object.keys(now.sheets).forEach((k) => { prev.sheets[k] = now.sheets[k]; });
  prev.now = now.now;
  ok(typeof prev.sb.apvBatchCheck_ === 'undefined', '10 確認載到的是上一版程式');
  const fa = form(prev, s2);
  ok(eq(candsOf(fa), ['DZY928']) && fa.cost_unit === undefined, '10 上一版：停在第 2 關的仍由歸屬單位的會計簽（看第 2 關凍結的單位）；畫面不顯示歸屬單位');
  ok(eq(signAll(prev, s1), ['DZY924', 'DZY928', 'DZY904']) && formRow(prev, s1).status === 'handling', '10 上一版：還在第 1 關的也簽得完、第 2 關一樣是歸屬單位的會計');
  staffSet(prev, 'DZY912', 'status', 'left');
  ok(eq(candsOf(form(prev, lapse)), ['DZY909']), '10 上一版的例外：第 2 關改派失效，補的那一關會回到送件人單位的會計（文件有寫，退版前先查有沒有改派中的）', form(prev, lapse).route.steps);
  staffSet(prev, 'DZY912', 'status', 'active');
  const rr = remitRow(prev, 'DZY912', hand);
  ok(rr.unit === 'mzt-hq' && eq(rr.accountants.map((x) => x.emp), ['DZY909']) && rr.amount === 5001 && rr.payee === '範例冷凍行' && rr.category === '其他', '10 上一版：匯款清單列回送件人單位（收款廠商、金額不變；自訂類別顯示「其他」）', rr);
  need(mark(prev, s1)); need(mark(prev, hand));
  const late = prev.now + 40 * 86400000;
  ok(eq(prev.sb.apvPnlClaim_(late, 50), []), '10 上一版：不管停在哪個進度，一張都不會推去送件人單位的損益', prev.sb.apvPnlClaim_(late, 50));
  const pr = prev.sb.apvPnlStat_(prev.now).problems.map((p) => p.form_id);
  ok([s1, hand, paid, retry, nostore].every((id) => pr.includes(id)) && !pr.includes(pushed), '10 上一版：這些單列在損益問題清單等人處理，已推完的不列', pr);
  reject(prev, back); need(resub(prev, 'DZY930', back, 5001, { cost_unit: 'mzt-js' }));
  ok(!/cost_unit/.test(formRow(prev, back).body_json) && form(prev, back).route.steps.find((s) => s.gate === 'unit_acct').scope === 'mzt-hq', '10 上一版退回再送：歸屬單位不見，改由送件人單位的會計簽');
  signAll(prev, back); need(mark(prev, back));
  ok(eq(prev.sb.apvPnlClaim_(late, 50), []), '10 上一版退回再送的：也不會自動推');
  // 升回來
  const at = now.now = prev.now + 86400000;
  const cl = now.sb.apvPnlClaim_(at, 50), store = (id) => (cl.find((x) => x.form_id === id) || {}).store_id;
  ok([s1, hand, paid, retry].every((id) => store(id) === 'S21') && store(pushed) === undefined && store(nostore) === undefined && store(back) === 'S20', '10 升回新版：自動補推到對的店（S21），已推的不重推，上一版再送過的照單上內容推自己單位（S20）', cl);
  ok(cl.length === new Set(cl.map((x) => x.form_id)).size && remitRow(now, 'DZY912', hand).unit === 'mzt-js' && remitRow(now, 'DZY912', hand).category === '冷氣保養', '10 升回新版：匯款清單回到歸屬單位、類別名稱也回來');
  // 只關開關、不退程式
  const c = make(), x1 = sendUp(c, 'DZY930', 700, 'mzt-js').data.id;
  c.props.APV_ADV_COST_UNIT_ON = '0'; c.props.APV_UNITPAY_V2_ON = '0';
  ok(eq(signAll(c, x1), ['DZY924', 'DZY928', 'DZY904']) && remitRow(c, 'DZY912', x1).unit === 'mzt-js', '10 只關開關不退程式：已送出的照單上內容走完（歸屬單位會計簽、列在歸屬單位）');
  // 個人代墊的保留列沿用原本的前綴，退版行為不變
  const ad = send(c, 'DZY901', 500).data.id;
  c.props.APV_ADV_COST_UNIT_ON = '1';
  const ad2 = send(c, 'DZY930', 500, { b: { cost_unit: 'mzt-js' } }).data.id;
  ok(!pnlRow(c, ad) && pnlRow(c, ad2).last_code === 'CU_HOLD', '10 個人代墊的保留列代碼不變（CU_HOLD）');
});

// ===== 11. 換會計、調動、退回再送 =====
section(11, () => {
  const app = make();
  const id = sendUp(app, 'DZY930', 800, 'mzt-js').data.id;
  setAcct(app, 'mzt-hq', ['DZY929']);
  signAll(app, id, 'unit_acct');
  ok(eq(candsOf(form(app, id)), ['DZY928']), '11 送件人單位換會計：不影響這張');
  setAcct(app, 'mzt-js', ['DZY929']);
  ok(eq(candsOf(form(app, id)), ['DZY929']) && !post(app, 'DZY928', 'apvGet', { id }).ok, '11 歸屬單位換會計：跟著換成新會計，舊會計看不到');
  setAcct(app, 'mzt-js', []);
  app.sb.apvReconcile_();
  const f = form(app, id);
  ok(f.route.steps[f.step].role === 'fin_head' && f.route.steps.find((s) => s.gate === 'unit_acct').status === 'skipped', '11 歸屬單位的會計全拿掉：略過，到財務部主管（同現行規則）');
  // 送出後送件人調動：第 2 關仍看歸屬單位、第 1 關仍是送出當時單位的總監
  const b = make(), i2 = sendUp(b, 'DZY930', 800, 'mzt-js').data.id;
  staffSet(b, 'DZY930', 'unit', 'mala-hq');
  ok(eq(signAll(b, i2), ['DZY924', 'DZY928', 'DZY904']), '11 送出後送件人調到別品牌：三關的人不變');
  // 退回再送
  const c = make(), i3 = sendUp(c, 'DZY930', 800, 'mzt-js').data.id;
  const acct = () => form(c, i3).route.steps.find((s) => s.gate === 'unit_acct').scope;
  reject(c, i3);
  const old = resub(c, 'DZY930', i3, 900);
  ok(old.error === 'bad_request' && old.reason === 'cost_unit_not_sent' && /請重新整理畫面/.test(old.message) && formRow(c, i3).status === 'rejected' && pnlRow(c, i3).amount === 800, '11 再送沒帶欄位（舊畫面）：拒絕，不默默沿用也不默默改回自己', old);
  need(resub(c, 'DZY930', i3, 900, { cost_unit: 'mzt-js' }));
  ok(acct() === 'mzt-js' && bodyOf(c, i3).cost_unit === 'mzt-js' && pnlRow(c, i3).amount === 900, '11 再送明帶原本的歸屬單位：照收', bodyOf(c, i3));
  setAcct(c, 'mzt-lzl', ['DZY929']);
  reject(c, i3); need(resub(c, 'DZY930', i3, 900, { cost_unit: 'mzt-lzl' }));
  ok(acct() === 'mzt-lzl' && pnlRow(c, i3).store_id === 'S23', '11 再送改選另一家：第 2 關、保留列一起換');
  reject(c, i3); c.props.APV_ADV_COST_UNIT_ON = '0';
  ok(resub(c, 'DZY930', i3, 900, { cost_unit: 'mzt-js' }).error === 'bad_request' && resub(c, 'DZY930', i3, 900, { cost_unit: 'mzt-lzl' }).ok, '11 歸屬單位開關關掉後再送：不能換別家，可以沿用原本的（同個人代墊）');
  reject(c, i3); c.props.APV_UNITPAY_V2_ON = '0';
  const r0 = resub(c, 'DZY930', i3, 900, { cost_unit: 'mzt-lzl' });
  ok(r0.error === 'bad_request' && /自己的單位/.test(r0.message) && formRow(c, i3).status === 'rejected', '11 固定三關關掉後再送：沒有單位會計那一關，不收別的單位（講明要改成自己單位）', r0);
  need(resub(c, 'DZY930', i3, 900, { cost_unit: 'mzt-hq' }));
  ok(!('cost_unit' in bodyOf(c, i3)) && form(c, i3).route.unitpay === undefined && pnlRow(c, i3).state === 'pending' && pnlRow(c, i3).last_code === '', '11 改回自己單位：欄位拿掉、走舊路線、保留列還原成一般待推', pnlRow(c, i3));
  // 損益真的失敗、太舊的月份：照原本的碼
  const d = make(), o = sendUp(d, 'DZY930', 50, 'mzt-js', { pay_date: '2025-01-05' }).data.id; signAll(d, o); need(mark(d, o));
  ok(!d.sb.apvPnlClaim_(d.now, 50).length && pnlRow(d, o).last_code === 'BAD_MONTH', '11 付款日太舊：照舊 BAD_MONTH、不推');
  // 唯讀＝不寫：預告、選單不留任何東西
  const e = make(), before = crypto.createHash('sha256').update(J(Object.keys(e.sheets).map((k) => e.sheets[k]._data))).digest('hex');
  post(e, 'DZY930', 'apvRoutePreview', { type: 'unitpay', amount: 500, cost_unit: 'mzt-js' }); post(e, 'DZY930', 'apvCostUnits');
  ok(crypto.createHash('sha256').update(J(Object.keys(e.sheets).map((k) => e.sheets[k]._data))).digest('hex') === before, '11 預告與可選單位是純讀取，不寫任何分頁');
});

// ===== 12. 歸屬單位沒有有效的單位會計＝不可選 =====
section(12, () => {
  const MSG = (n) => n + '還沒設單位會計，不能把費用算在這個單位。請改選單位，或先到匯款清單的單位會計設定。';
  const isNo = (r, unit, name) => r.ok === false && r.error === 'bad_request' && r.reason === 'unit_no_acct' && r.unit === unit && r.message === MSG(name);
  const GOLD = '墨竹亭・新竹金山';
  const snap = (app) => J(['apv_forms', 'apv_events', 'apv_pnl', 'apv_revisions'].map((k) => rowsOf(app, k)));
  const tryAll = (app, unit) => [sendUp(app, 'DZY924', 500, unit), post(app, 'DZY924', 'apvRoutePreview', { type: 'unitpay', amount: 500, cost_unit: unit }), post(app, 'DZY924', 'apvRoutePreview', { type: 'unitpay', cost_unit: unit })];
  const noAcct = (app, emp) => need(post(app, emp, 'apvCostUnits')).unitpay.no_acct;
  // 會計失效的每一種情形，各從「有會計、送得出去」開始
  const LOSE = [
    ['從設定拿掉', (app) => setAcct(app, 'mzt-js', [])],
    ['離職', (app) => staffSet(app, 'DZY928', 'status', 'left')],
    ['帳號停用', (app) => { app.sheets.users._data.find((r) => r[0] === 'u928')[7] = 'FALSE'; }],
    ['調出財務部', (app) => staffSet(app, 'DZY928', 'dept', 'hr')]
  ];
  LOSE.forEach(([name, lose]) => {
    const app = make();
    const pay = { client_id: 'client-noacct-1-x', type: 'unitpay', body: upBody(900, { cost_unit: 'mzt-js' }), files: [upload(app, 'DZY924')] };
    const first = need(post(app, 'DZY924', 'apvSubmit', pay)), back = sendUp(app, 'DZY924', 800, 'mzt-js').data.id, going = sendUp(app, 'DZY930', 700, 'mzt-js').data.id;
    reject(app, back);
    ok(!noAcct(app, 'DZY924').includes('mzt-js') && post(app, 'DZY924', 'apvRoutePreview', { type: 'unitpay', amount: 500, cost_unit: 'mzt-js' }).ok, `12 ${name}之前：有會計，送單與預告照舊、不在 no_acct`);
    lose(app);
    const was = snap(app), r = tryAll(app, 'mzt-js');
    ok(r.every((x) => isNo(x, 'mzt-js', GOLD)) && snap(app) === was, `12 ${name}：送單、預告（有填金額、沒填金額）都拒絕，講明是哪個單位，什麼都沒寫`, r);
    ok(noAcct(app, 'DZY924').includes('mzt-js'), `12 ${name}：no_acct 列出這個單位`, noAcct(app, 'DZY924'));
    // 同一個 client_id 重送：回原單，不因為會計沒了變成錯誤（重送比對開關開、關都一樣）
    ['', 'unitpay'].forEach((sw) => {
      app.props.APV_DUP_CHECK_TYPES = sw;
      const again = post(app, 'DZY924', 'apvSubmit', Object.assign({ retry: true }, pay));
      ok(again.ok && again.data.id === first.id && again.data.existing === true && again.data.cost_unit === 'mzt-js' && snap(app) === was, `12 ${name}：同一個 client_id 重送仍回原單（重送比對開關${sw ? '開' : '關'}）`, again);
    });
    // 退回再送：沿用（不帶欄位）與明帶都拒絕；單子停在退回，可以改選別的單位或改回自己
    const r1 = resub(app, 'DZY924', back, 800), r2 = resub(app, 'DZY924', back, 800, { cost_unit: 'mzt-js' });
    ok(r1.reason === 'cost_unit_not_sent' && isNo(r2, 'mzt-js', GOLD) && snap(app) === was && formRow(app, back).status === 'rejected', `12 ${name}：退回再送，沿用原本的也拒絕、單子不動`, [r1, r2]);
    const alt = need(resub(app, 'DZY924', back, 800, { cost_unit: 'mzt-gf' }));
    ok(alt.cost_unit === 'mzt-gf' && form(app, back).route.steps.find((s) => s.gate === 'unit_acct').scope === 'mzt-gf', `12 ${name}：退回再送改選有會計的單位可以`);
    reject(app, back);
    ok(resub(app, 'DZY924', back, 800, { cost_unit: 'mzt-hq' }).ok && !('cost_unit' in bodyOf(app, back)), `12 ${name}：退回再送改回自己單位可以`);
    // 送出之後才失效：照現行規則略過
    signAll(app, going);
    const g = form(app, going);
    ok(g.status === 'handling' && g.route.steps.find((s) => s.gate === 'unit_acct').status === 'skipped' && bodyOf(app, going).cost_unit === 'mzt-js', `12 ${name}：之前已送出的照現行規則略過會計關、簽得完`);
  });
  // 兩位會計少一位：還有一位就能選
  const two = make({ accts: Object.assign({}, SET, { 'mzt-js': ['DZY940', 'DZY928'] }) });
  ok(sendUp(two, 'DZY924', 500, 'mzt-js').ok && !noAcct(two, 'DZY924').includes('mzt-js'), '12 兩位會計、一位離職：還有一位有效，照常可選');
  // 補設之後馬上可選
  const fix = make();
  ok(isNo(sendUp(fix, 'DZY924', 500, 'mzt-lzl'), 'mzt-lzl', '墨竹亭・台北六張犁'), '12 從沒設過會計的單位：拒絕', sendUp(fix, 'DZY924', 500, 'mzt-lzl'));
  setAcct(fix, 'mzt-lzl', ['DZY929']);
  ok(sendUp(fix, 'DZY924', 500, 'mzt-lzl').ok && noAcct(fix, 'DZY924').length === 0, '12 補設會計之後馬上可選');
  // 送件人自己是歸屬單位唯一的會計：有有效會計，照舊送出即通過
  const me = make({ listed: 'DZY928' }), mine = form(me, sendUp(me, 'DZY928', 500, 'mzt-js').data.id);
  ok(mine.route.steps.find((s) => s.gate === 'unit_acct').self === true && !noAcct(me, 'DZY928').includes('mzt-js'), '12 送件人自己就是歸屬單位唯一的會計：照舊送出即通過');
  // 自己單位沒會計：照現行略過，帶自己單位代碼也一樣
  const own = make();
  ok([undefined, 'mala-gf', ''].every((u) => { const r = sendUp(own, 'DZY901', 500, u); return r.ok && form(own, r.data.id).route.steps.find((s) => s.gate === 'unit_acct').vacant_skip === true; }) && post(own, 'DZY901', 'apvRoutePreview', { type: 'unitpay', amount: 500 }).ok, '12 自己單位沒有會計：照現行規則略過，不拒絕');
  // no_acct：只含他選得到的單位
  const na = make({ listed: 'DZY909' }), all = (e) => need(post(na, e, 'apvCostUnits'));
  const DEAD = ALL.map((e) => { const r = post(na, e, 'apvCostUnits'); return r.ok ? [e, r.data.units.map((u) => u.unit), r.data.unitpay] : null; }).filter(Boolean);
  ok(DEAD.every(([, us, up]) => eq(up.no_acct, us.filter((u) => !LIVE[u])) && up.no_acct.every((u) => us.includes(u))), '12 逐一查每位同仁：no_acct＝他選得到的單位裡沒有有效會計的，不含選不到的', DEAD);
  ok(eq(all('DZY930').unitpay.no_acct, ['mzt-lzl']) && eq(all('DZY925').unitpay.no_acct, []) && eq(all('DZY902').unitpay.no_acct, []) && ['mala-gf', 'mzt-lzl', 'yiwu-js'].every((u) => all('DZY905').unitpay.no_acct.includes(u)) && !all('DZY905').unitpay.no_acct.includes('mzt-js'), '12 no_acct 手算對照：區督導只有六張犁、別區經理與店長空的、執行長看到全部沒會計的', [all('DZY930').unitpay, all('DZY905').unitpay]);
  [{ v2: '0' }, { cost: '0' }].forEach((o) => ok(eq(need(post(make(o), 'DZY905', 'apvCostUnits')).unitpay.no_acct, []), `12 ${o.v2 ? '固定三關' : '歸屬單位開關'}沒開：no_acct 空陣列`));
  // 選不到的單位：講「不在你負責的範圍」，不透露那個單位有沒有會計
  const out = sendUp(make(), 'DZY930', 500, 'mala-gf');
  ok(out.error === 'bad_request' && out.reason === undefined && /不在你負責的範圍/.test(out.message), '12 選不到又沒會計的單位：照舊講不在範圍，沒有 reason', out);
  // 個人代墊不動
  const ad = make(), a = send(ad, 'DZY924', 500, { b: { cost_unit: 'mzt-lzl' } });
  ok(a.ok && a.data.cost_unit === 'mzt-lzl', '12 個人代墊：歸屬單位沒有會計照舊可以送');
  reject(ad, a.data.id);
  ok(post(ad, 'DZY924', 'apvResubmit', { id: a.data.id, rev: 1, step: null, body: advBody(600, { cost_unit: 'mzt-lzl' }), files: [upload(ad, 'DZY924')] }).ok, '12 個人代墊：退回再送也照舊');
  // 舊畫面再送不帶自訂類別名稱：兩種單一樣，變回「其他」（已知限制，寫在文件）
  const w = make(), up = sendUp(w, 'DZY930', 500, undefined, { category: 'other', category_note: '冷氣保養' }).data.id, av = send(w, 'DZY930', 500, { b: { category: 'other', category_note: '冷氣保養' } }).data.id;
  reject(w, up); reject(w, av);
  need(resub(w, 'DZY930', up, 500, { category: 'other' })); need(post(w, 'DZY930', 'apvResubmit', { id: av, rev: 1, step: null, body: advBody(500, { category: 'other' }), files: [upload(w, 'DZY930')] }));
  ok([up, av].every((id) => bodyOf(w, id).category === 'other' && !('category_note' in bodyOf(w, id))), '12 退回再送沒帶 category_note：單位請款與個人代墊一樣，名稱不保留');
});

// ===== 13. 外部審查（2027-01-02）的反例 =====
section(13, () => {
  const snap = (app) => J(['apv_forms', 'apv_events', 'apv_pnl', 'apv_revisions'].map((k) => rowsOf(app, k)));
  const charge = (r) => (r.data && r.data.charge_unit || {}).unit;
  /** 同一次請求裡，某個開關讀過一次之後就被關掉（＝驗證完、建路線前有人切開關） */
  const flip = (app, key, run) => {
    const real = app.sb.PropertiesService;
    let n = 0;
    app.sb.PropertiesService = { getScriptProperties: () => { const p = real.getScriptProperties(); return Object.assign(Object.create(p), { getProperty: (k) => (k === key && ++n > 1 ? '0' : p.getProperty(k)) }); } };
    try { return run(); } finally { app.sb.PropertiesService = real; }
  };
  const acctOf = (app, id) => JSON.parse(formRow(app, id).route_json).steps.find((s) => s.gate === 'unit_acct');
  // 1 開關途中切換
  ['APV_UNITPAY_V2_ON', 'APV_ADV_COST_UNIT_ON'].forEach((key) => {
    const app = make(), name = key === 'APV_UNITPAY_V2_ON' ? '固定三關' : '歸屬單位';
    const r = flip(app, key, () => sendUp(app, 'DZY930', 500, 'mzt-js'));
    ok(r.ok ? (acctOf(app, r.data.id) || {}).scope === 'mzt-js' : rowsOf(app, 'apv_forms').length === 0, `13 送單途中關掉${name}開關：要嘛有金山的會計關、要嘛不留單，不會漏簽`, r.ok ? JSON.parse(formRow(app, r.data.id).route_json) : r);
    const id = sendUp(app, 'DZY930', 500, 'mzt-js').data.id; reject(app, id);
    const s = flip(app, key, () => resub(app, 'DZY930', id, 600, { cost_unit: 'mzt-js' }));
    ok(s.ok ? (acctOf(app, id) || {}).scope === 'mzt-js' : formRow(app, id).status === 'rejected', `13 退回再送途中關掉${name}開關：一樣`, s);
    const p = flip(app, key, () => post(app, 'DZY930', 'apvRoutePreview', { type: 'unitpay', amount: 500, cost_unit: 'mzt-js' }));
    ok(!p.ok || p.data.steps.some((x) => x.gate === 'unit_acct' && x.scope === 'mzt-js'), `13 預告途中關掉${name}開關：一樣`, p);
  });
  // 不變式本身：就算路線算錯（拿掉會計關、換成別的單位、標成略過），也不留單
  [['少了會計關', (st) => st.filter((x) => x.gate !== 'unit_acct')], ['會計關是別的單位', (st) => st.map((x) => (x.gate === 'unit_acct' ? Object.assign(x, { scope: 'mzt-hq' }) : x))], ['會計關已略過', (st) => st.map((x) => (x.gate === 'unit_acct' ? Object.assign(x, { status: 'skipped' }) : x))]].forEach(([name, bend]) => {
    const app = make({ listed: 'DZY928' });
    const id = sendUp(app, 'DZY930', 500, 'mzt-js').data.id; reject(app, id);
    const real = app.sb.apvBuildRoute_;
    app.sb.apvBuildRoute_ = (x) => { const b = real(x); b.route.steps = bend(b.route.steps); return b; };
    const was = snap(app), a = sendUp(app, 'DZY930', 500, 'mzt-js'), b = resub(app, 'DZY930', id, 600, { cost_unit: 'mzt-js' });
    ok([a, b].every((r) => r.error === 'bad_request' && r.reason === 'cost_route_bad') && snap(app) === was, `13 路線${name}：送單與再送都拒絕、什麼都沒寫`, [a, b]);
    ok(sendUp(app, 'DZY930', 500).ok, `13 路線${name}：算自己單位的不受這道檢查影響`);
  });
  const self = make({ listed: 'DZY928' });
  ok(sendUp(self, 'DZY928', 500, 'mzt-js').ok, '13 送件人自己就是歸屬單位會計（那一關已自動通過）：不誤擋');
  // 2 畫面開著時調職：明帶的代碼照別單位驗
  {
    const app = make(), id = sendUp(app, 'DZY930', 500).data.id; reject(app, id);
    staffSet(app, 'DZY930', 'unit', 'mzt-js');
    const was = snap(app), r = resub(app, 'DZY930', id, 500, { cost_unit: 'mzt-hq' }), s = sendUp(app, 'DZY930', 500, 'mzt-hq');
    ok([r, s].every((x) => x.error === 'bad_request' && /不在你負責的範圍/.test(x.message) && /重新整理/.test(x.message)) && snap(app) === was, '13 調職後帶原本的自己單位、沒資格：再送與送單都拒絕並提醒重新整理，不會記到新單位', [r, s]);
    const k = resub(app, 'DZY930', id, 500);
    ok(k.ok && charge(k) === 'mzt-js' && !('cost_unit' in k.data), '13 原單算自己單位、舊畫面沒帶：維持現行（算現在的自己單位），回應講實際單位', k.data);
  }
  {
    const app = make({ listed: 'DZY930' }), id = sendUp(app, 'DZY930', 500).data.id; reject(app, id);
    staffSet(app, 'DZY930', 'unit', 'mala-hq');
    const r = need(resub(app, 'DZY930', id, 500, { cost_unit: 'mzt-hq' }));
    ok(r.cost_unit === 'mzt-hq' && r.charge_unit.unit === 'mzt-hq' && bodyOf(app, id).cost_unit === 'mzt-hq' && acctOf(app, id).scope === 'mzt-hq', '13 調職後帶原本的自己單位、有資格：照畫面所選存，會計也是那個單位的', r);
  }
  // 3 舊畫面再送（沒帶）
  {
    const app = make(), id = sendUp(app, 'DZY930', 500, 'mzt-js').data.id; reject(app, id);
    const was = snap(app);
    [undefined, null].forEach((v) => { const r = resub(app, 'DZY930', id, 500, v === null ? { cost_unit: null } : {}); ok(r.error === 'bad_request' && r.reason === 'cost_unit_not_sent' && r.message === '這張單的費用歸屬別的單位，請重新整理畫面後再送。' && snap(app) === was, `13 原單歸金山、再送${v === null ? '帶 null' : '沒帶'}：拒絕，單子停在退回`, r); });
    staffSet(app, 'DZY930', 'unit', 'mzt-js');
    ok(resub(app, 'DZY930', id, 500).reason === 'cost_unit_not_sent' && resub(app, 'DZY930', id, 500, { cost_unit: 'mzt-js' }).ok, '13 調職調進金山：沒帶照樣拒絕，明帶就可以');
    const ad = make(), a = send(ad, 'DZY930', 500, { b: { cost_unit: 'mzt-js' } }).data.id; reject(ad, a);
    const k = post(ad, 'DZY930', 'apvResubmit', { id: a, rev: 1, step: null, body: advBody(600), files: [upload(ad, 'DZY930')] });
    ok(k.ok && k.data.cost_unit === 'mzt-js' && !('charge_unit' in k.data), '13 個人代墊不動：沒帶照舊沿用原本的，回應沒有新欄位', k.data || k);
  }
  // 回應的實際歸屬；舊畫面看得到的 cost_unit 不變
  {
    const app = make(), pay = { client_id: 'client-charge-1-x', type: 'unitpay', body: upBody(500), files: [upload(app, 'DZY930')] };
    const own = post(app, 'DZY930', 'apvSubmit', pay), js = sendUp(app, 'DZY930', 500, 'mzt-js');
    ok(eq(own.data.charge_unit, { unit: 'mzt-hq', unit_name: '墨竹亭品牌辦公室', brand_name: '墨竹亭' }) && !('cost_unit' in own.data) && charge(js) === 'mzt-js' && js.data.cost_unit === 'mzt-js', '13 送單回應一律有 charge_unit；算自己單位時照舊沒有 cost_unit（舊畫面不會誤警告）', [own.data, js.data]);
    staffSet(app, 'DZY930', 'unit', 'mzt-js');
    const again = post(app, 'DZY930', 'apvSubmit', Object.assign({ retry: true }, pay));
    ok(again.ok && again.data.id === own.data.id && charge(again) === 'mzt-hq', '13 調職後用同一個 client_id 再問：回原單，實際歸屬是原單的', again.data);
  }
  // 4 別的單位都沒有會計
  {
    const app = make({ accts: { 'mzt-hq': ['DZY909'] } }), f = need(post(app, 'DZY930', 'apvCostUnits')).unitpay;
    ok(eq(f.no_acct.slice().sort(), ['mzt-js', 'mzt-lzl']) && f.batch_max === 1, '13 可選的別單位全都沒會計：batch_max＝1', f);
    const go = (n, i) => post(app, 'DZY930', 'apvSubmit', { client_id: `client-nopick-${n}-${i}-x`, type: 'unitpay', body: upBody(100 + i), files: [upload(app, 'DZY930')], batch: { n, i } });
    const r = [go(2, 1), go(2, 2)];
    ok(r.every((x) => x.error === 'bad_request') && rowsOf(app, 'apv_forms').length === 0 && go(1, 1).ok, '13 這時申報兩張：擋下、不留單；單張照常', r);
    setAcct(app, 'mzt-js', ['DZY928']);
    ok(need(post(app, 'DZY930', 'apvCostUnits')).unitpay.batch_max === 10 && go(3, 1).ok, '13 有一個別單位補設會計：馬上可以一次多張');
  }
});

done();
