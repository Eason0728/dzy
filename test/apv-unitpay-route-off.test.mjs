// node test/apv-unitpay-route-off.test.mjs —— 證明：開關 APV_UNITPAY_V2_ON 不是恰好 '1' 時，所有單種的路線、逐關簽核、預覽人選、改派人選、
// 送單到匯款的整段流程都與改版前（origin/main 901ce41）逐字相同；開關＝'1' 時，單位請款以外的單種（請購、費用請款、個人代墊、差旅、人事）也逐字相同。
// 三種現有開關組合都比：正式站現況（核決表開＋第二版開）、只開核決表、都關。
// 對照檔 test/fixtures/apv-unitpay-golden.json 是拿改版前的 .gs 跑出來的（<暫存夾> 用自己新建的資料夾）：
//   git archive 901ce41 apps-script/platform | tar -x -C <暫存夾> && node test/apv-unitpay-route-off.test.mjs --write <暫存夾>/apps-script/platform
// ⚠ 姓名、編號全是假資料；dzy 是 public repo。
'use strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { freshApp, PEOPLE, J, counter, post, send, decide, rowsOf, advBody, travelSend } from './fixtures/apv-adv-harness.mjs';

const GOLD = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'apv-unitpay-golden.json');
const PPL = PEOPLE.concat([
  ['DZY930', '測試尾', 'staff', 'mala-gf', '', 'ft', { acting: ['mzt-gf'] }],
  ['DZY931', '測試箕', 'staff', 'dzy-hq', 'hr', 'hs', { extra: 'it:hm' }],
  ['DZY932', '測試斗', 'staff', 'dzy-hq', 'it', 'hs']
]);
const AMOUNTS = [1, 2000, 2001, 3001, 5000, 5001, 8001, 9001, 10000, 10001, 30000, 30001];
const TYPES = ['purchase', 'expense', 'advance', 'unitpay', 'travel'];
const HEADS = 'training:DZY915,eng:DZY905,fin:DZY904';
const SETS = { prod: { on: '1', heads: HEADS, v2: '1' }, matrix: { on: '1', heads: HEADS }, none: {} };
const sha = (x) => crypto.createHash('sha256').update(J(x)).digest('hex').slice(0, 12);
/** apvThresholdGet 回應拿掉 2026-12-24 新增的 data.log、data.log_total（其餘鍵與順序不動）；改版前的 .gs 沒有這兩欄＝原樣。兩欄的值在比對處另外逐字驗 */
function withoutThrLog(r) {
  const x = JSON.parse(J(r));
  if (x && x.data) { delete x.data.log; delete x.data.log_total; }
  return x;
}
const ACCTS = { 'mala-gf': 'DZY909', 'dzy-hq': 'DZY909,DZY904', ck: 'DZY912', 'mzt-gf': 'DZY909' };   // 有設單位會計（正式站現況），舊路線不能因此變

function mk(set, sw, dir) {
  const app = freshApp(Object.assign({ people: PPL, dir, travel: '1' }, SETS[set]));
  if (sw !== undefined) app.props.APV_UNITPAY_V2_ON = sw;
  Object.keys(ACCTS).forEach((unit) => { if (!post(app, 'admin', 'apvAcctSave', { unit, emps: ACCTS[unit].split(','), expected_updated_at: 0 }).ok) throw new Error('設會計失敗'); });
  return app;
}
/** 每一種組合：路線＋預覽人選＋改派人選，再由第一位候選人一路簽到底，全部算成雜湊 */
function walk(app) {
  const sb = app.sb, out = {};
  sb.regionCtxReset_();
  const c = Object.assign(sb.apvEnter_Anon_(), { now: app.now });
  const table = sb.apvReadTable_();
  const one = (key, f, kind, amount, subject, signed) => {
    const rt = sb.apvRouteFor_(c, f, kind, amount, subject, f.type === 'personnel' ? null : table, signed);
    const log = [rt];
    let eff = rt.ok ? rt.eff : null;
    f.status = eff ? eff.status : '';
    f.unit = (c.byEmp[f.sender] || {}).unit;
    for (let n = 0; eff && n < 12; n++) {
      const rc = sb.apvRCtx_(c, f);
      log.push(sb.apvAttachCandidates_(JSON.parse(J(eff.route)), rc));
      if (eff.index >= 0) log.push(sb.apvReassignMembers_(eff.route, eff.index, eff.status, rc).map((p) => p.emp));
      if (eff.status !== 'signing') break;
      f.route = eff.route;
      eff = sb.apvStepDone_(c, f, eff.index, { by: eff.candidates[0].emp, at: app.now + n });
      log.push(eff);
    }
    out[key] = sha(log);
  };
  PPL.forEach((p) => {
    TYPES.forEach((type) => AMOUNTS.forEach((a) => one([type, p[0], a].join('|'), { type, sender: p[0], subject: '' }, '', a, null, false)));
    ['leave', 'transfer', 'raise'].forEach((kind) => PPL.forEach((s) =>
      one(['personnel', p[0], kind, s[0]].join('|'), { type: 'personnel', sender: p[0], subject: s[0] }, kind, null, c.byEmp[s[0]], p[0] === s[0])));
  });
  return out;
}
/** 從送單走到匯款：寫進表裡的東西與每個回應。pick＝要跑的單種 */
function flow(app, pick) {
  const log = [];
  pick.forEach((type) => ['DZY901', 'DZY902', 'DZY904', 'DZY906', 'DZY909', 'DZY912', 'DZY907', 'DZY916'].forEach((emp) => [800, 8600, 42000].forEach((amt) => {
    const body = type === 'unitpay' ? { pay_date: '2026-12-25', category: 'repair', amount: amt, desc: '測試', vendor_name: '範例行' } : advBody(amt);
    const s = type === 'travel' ? travelSend(app, emp, amt) : send(app, emp, amt, { type, body });
    // 單位請款的回應 2027-01-02 起多 charge_unit（實際歸屬單位；unitpay-cost-unit.md 第 4.2 節）：先驗是送件人單位再拿掉，其餘照舊逐字比
    if (s.ok && type === 'unitpay' && s.data.charge_unit) { if (s.data.charge_unit.unit !== PPL.find((p) => p[0] === emp)[3]) throw new Error('charge_unit 不對 ' + J(s)); delete s.data.charge_unit; }
    log.push(s.ok ? s.data : s.error, s.ok ? post(app, emp, 'apvGet', { id: s.data.id }).data.form.can : null);
    for (let n = 0; s.ok && n < 6; n++) {
      const g = post(app, 'admin', 'apvGet', { id: s.data.id }).data.form;
      if (g.status !== 'signing') break;
      log.push(decide(app, g.route.steps[g.step].candidates[0].emp, s.data.id, 'approve'));
    }
    if (type !== 'travel') log.push(post(app, emp, 'apvRoutePreview', { type, amount: amt }), post(app, emp, 'apvRoutePreview', { type }));
  })));
  log.push(post(app, 'DZY909', 'apvRemitList', {}).data.rows.map((r) => [r.id, r.state, r.amount]), Object.keys(app.sheets).sort());
  log.push(rowsOf(app, 'apv_events').map((e) => [e.form_id, e.actor, e.action, e.note]));
  return sha(log);
}
const FLOWS = { all: ['advance', 'unitpay', 'travel'], other: ['advance', 'travel'] };
/** 每個 單種|送件人 一個雜湊（對照檔才不會太大）；比對時筆數照單筆組合算 */
const pack = (w) => { const g = {}; Object.keys(w).forEach((k) => { const a = k.split('|').slice(0, 2).join('|'); (g[a] = g[a] || []).push(k + '=' + w[k]); }); Object.keys(g).forEach((k) => { g[k] = { n: g[k].length, h: sha(g[k]) }; }); return g; };

const wi = process.argv.indexOf('--write');
if (wi !== -1) {
  const dir = path.resolve(process.argv[wi + 1]);
  const g = {};
  Object.keys(SETS).forEach((s) => { g[s] = { walk: pack(walk(mk(s, undefined, dir))), flowAll: flow(mk(s, undefined, dir), FLOWS.all), flowOther: flow(mk(s, undefined, dir), FLOWS.other), thr: sha(withoutThrLog(post(mk(s, undefined, dir), 'admin', 'apvThresholdGet', {}))) }; });
  fs.writeFileSync(GOLD, JSON.stringify(g).replace(/\},"/g, '},\n"') + '\n');
  console.log('寫好 ' + GOLD);
  process.exit(0);
}

const gold = JSON.parse(fs.readFileSync(GOLD, 'utf8'));
const T = counter();
const count = (w, pick) => Object.keys(w).filter(pick).reduce((t, k) => t + w[k].n, 0);
const NAME = { prod: '正式站現況（核決表＋第二版開）', matrix: '只開核決表', none: '都關' };
let total = 0;
Object.keys(SETS).forEach((s) => {
  const base = gold[s].walk;
  const diff = (now, pick) => Object.keys(base).filter((k) => pick(k) && J(now[k]) !== J(base[k]));
  [['沒設', undefined], ['0', '0'], ['空白', ''], ['true', 'true'], ['1 前面有空白', ' 1']].forEach(([name, v]) => {
    const w = pack(walk(mk(s, v)));
    const d = diff(w, () => true), n = count(base, () => true);
    total += n;
    T.ok(d.length === 0 && Object.keys(w).length === Object.keys(base).length, `${NAME[s]}、開關＝${name}：${n} 筆（單種×身分×金額）與改版前逐筆相同`, d.slice(0, 5));
  });
  T.ok(flow(mk(s), FLOWS.all) === gold[s].flowAll && flow(mk(s, '0'), FLOWS.all) === gold[s].flowAll, `${NAME[s]}、開關關：送單、按鈕、逐關簽、預覽（含沒填金額）、匯款清單、事件紀錄與改版前相同`);
  const thr = post(mk(s, '0'), 'admin', 'apvThresholdGet', {});
  T.ok(sha(withoutThrLog(thr)) === gold[s].thr, `${NAME[s]}、開關關：核決權限頁資料與改版前相同（2026-12-24 新增的修改紀錄兩欄另驗）`);
  T.ok(thr.ok && J(thr.data.log) === '[]' && thr.data.log_total === 0, `${NAME[s]}：新增的修改紀錄兩欄（沒存過核決權限）＝log []、log_total 0`, thr.data && [thr.data.log, thr.data.log_total]);
  const on = pack(walk(mk(s, '1')));
  const notUp = (k) => !k.startsWith('unitpay|');
  const d1 = diff(on, notUp), n1 = count(base, notUp);
  total += n1;
  T.ok(d1.length === 0, `${NAME[s]}、開關＝1：單位請款以外 ${n1} 筆與改版前逐筆相同`, d1.slice(0, 5));
  T.ok(flow(mk(s, '1'), FLOWS.other) === gold[s].flowOther, `${NAME[s]}、開關＝1：個人代墊、差旅整段流程與改版前相同`);
  const ch = diff(on, (k) => !notUp(k)).length;
  T.ok(ch === PPL.length, `對照組：${NAME[s]}、開關＝1 時每一位的單位請款都變了（${ch}／${PPL.length} 位）——證明比對抓得到差異`);
});
console.log(`共比對 ${total} 筆`);
T.done();
