// node test/apv-adv-off.test.mjs —— 證明：開關 APV_ADV_MATRIX_ON 關閉時，個人代墊與所有其他單種的路線、逐關簽核、改派人選與改版前（origin/main 15aab11）逐字相同；
// 開關開啟時，除了個人代墊以外的單種也一樣逐字相同。
// 對照檔 test/fixtures/apv-adv-golden.json 是拿改版前的 .gs 跑出來的：
//   mkdir /tmp/old && git archive 15aab11 apps-script/platform | tar -x -C /tmp/old && node test/apv-adv-off.test.mjs --write /tmp/old/apps-script/platform
// ⚠ 姓名、編號全是假資料；dzy 是 public repo。
'use strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { freshApp, PEOPLE, J, counter, post, send, decide, rowsOf, advBody } from './fixtures/apv-adv-harness.mjs';

const GOLD = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'apv-adv-golden.json');
// 兼任也要進對照：總經理兼財務總監（PEOPLE 內）、店員兼任別店店長、部門同仁兼資訊部總監
const PPL = PEOPLE.concat([
  ['DZY930', '測試尾', 'staff', 'mala-gf', '', 'ft', { acting: ['mzt-gf'] }],
  ['DZY931', '測試箕', 'staff', 'dzy-hq', 'hr', 'hs', { extra: 'it:hm' }],
  ['DZY932', '測試斗', 'staff', 'dzy-hq', 'it', 'hs']
]);
const AMOUNTS = [1, 2000, 2001, 3001, 5000, 5001, 8001, 9001, 10001, 30001];
const TYPES = ['purchase', 'expense', 'advance', 'unitpay', 'travel'];
const sha = (x) => crypto.createHash('sha256').update(J(x)).digest('hex').slice(0, 16);

/** 每一種組合：路線＋預覽人選＋改派人選，再由第一位候選人一路簽到底，全部記下來 */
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
    for (let n = 0; eff && n < 10; n++) {
      const rc = sb.apvRCtx_(c, f);
      log.push(sb.apvAttachCandidates_(JSON.parse(J(eff.route)), rc));
      if (eff.index >= 0) log.push(sb.apvReassignMembers_(eff.route, eff.index, eff.status, rc).map((p) => p.emp));
      if (eff.status !== 'signing') break;
      f.route = eff.route;
      eff = sb.apvStepDone_(c, f, eff.index, { by: eff.candidates[0].emp, at: app.now + n });
    }
    const last = eff ? eff.route.steps.map((s) => s.role + ':' + (s.by || s.status) + (s.dup ? '*' : '')).join('>') + '=' + eff.status : rt.error;
    out[key] = last + ' ' + sha(log);
  };
  PPL.forEach((p) => {
    TYPES.forEach((type) => AMOUNTS.forEach((a) => one([type, p[0], a].join('|'), { type, sender: p[0], subject: '' }, '', a, null, false)));
    ['leave', 'transfer', 'raise'].forEach((kind) => ['DZY901', 'DZY907', 'DZY919', 'DZY927'].forEach((s) =>
      one(['personnel', kind, p[0], s].join('|'), { type: 'personnel', sender: p[0], subject: s }, kind, null, c.byEmp[s], p[0] === s)));
  });
  return out;
}
/** 從送單走到匯款：只看寫進表裡的東西與回應 */
function flow(app, types) {
  const log = [];
  types.forEach((type) => ['DZY901', 'DZY902', 'DZY904', 'DZY912', 'DZY907'].forEach((emp) => [800, 8600, 42000].forEach((amt) => {
    const body = type === 'unitpay' ? { pay_date: '2026-12-25', category: 'repair', amount: amt, desc: '測試', vendor_name: '範例行' } : advBody(amt);
    const s = send(app, emp, amt, { type, body });
    log.push(s.ok ? { status: s.data.status, route: s.data.route } : s.error);
    for (let n = 0; s.ok && n < 5; n++) {
      const g = post(app, 'admin', 'apvGet', { id: s.data.id }).data.form;
      if (g.status !== 'signing') break;
      log.push(decide(app, g.route.steps[g.step].candidates[0].emp, s.data.id, 'approve'));
    }
    log.push(post(app, emp, 'apvRoutePreview', { type, amount: amt }));
  })));
  log.push(post(app, 'DZY901', 'apvThresholdGet', {}), Object.keys(post(app, 'DZY903', 'apvTodo', {}).data), Object.keys(app.sheets).sort());
  log.push(rowsOf(app, 'apv_events').map((e) => [e.form_id, e.actor, e.action, e.note]));
  return log;
}

const wi = process.argv.indexOf('--write');
if (wi !== -1) {
  const dir = path.resolve(process.argv[wi + 1]);
  fs.writeFileSync(GOLD, JSON.stringify({ walk: walk(freshApp({ people: PPL, dir })), flow: flow(freshApp({ people: PPL, dir }), ['advance', 'unitpay']), flowUp: flow(freshApp({ people: PPL, dir }), ['unitpay']) }, null, 0).replace(/","/g, '",\n"') + '\n');
  console.log('寫好 ' + GOLD);
  process.exit(0);
}

const gold = JSON.parse(fs.readFileSync(GOLD, 'utf8'));
const T = counter();
const keys = Object.keys(gold.walk);
const diff = (now, pick) => keys.filter((k) => pick(k) && now[k] !== gold.walk[k]);
[['沒設', {}], ['0', { on: '0' }], ['空白', { on: '' }], ['true（不是恰好 1）', { on: 'true' }], ['1 加空白', { on: ' 1' }], ['0 但指定簽核人有設', { on: '0', heads: 'training:DZY915,eng:DZY905,fin:DZY904' }]].forEach(([name, o]) => {
  const now = walk(freshApp(Object.assign({ people: PPL }, o)));
  const d = diff(now, () => true);
  T.ok(d.length === 0 && Object.keys(now).length === keys.length, `開關＝${name}：${keys.length} 種組合（含個人代墊）與改版前逐字相同`, d.slice(0, 5));
});
const now = walk(freshApp({ people: PPL, on: '1', heads: 'fin:DZY904' }));
const other = diff(now, (k) => !k.startsWith('advance|'));
T.ok(other.length === 0, '開關＝1：個人代墊以外的單種（請購、費用請款、單位請款、差旅、人事）仍與改版前逐字相同', other.slice(0, 5));
T.ok(diff(now, (k) => k.startsWith('advance|')).length === PPL.filter((p) => !(p[6] && p[6].status)).length * AMOUNTS.length + AMOUNTS.length, '對照組：開關＝1 時個人代墊每一種都真的變了（證明這個比對抓得到差異）');
// 2026-12-15 差旅走核決表的開關 APV_TRAVEL_MATRIX_ON：個人代墊開關關著時，差旅開關打開也不生效（全部單種仍與改版前逐字相同）
[['差旅開關＝1、個人代墊開關沒設', { travelMatrix: '1' }], ['差旅開關＝1、個人代墊開關＝0', { travelMatrix: '1', on: '0' }]].forEach(([name, o]) => {
  const now2 = walk(freshApp(Object.assign({ people: PPL }, o)));
  const d = diff(now2, () => true);
  T.ok(d.length === 0 && Object.keys(now2).length === keys.length, `${name}：${keys.length} 種組合（含差旅）與改版前逐字相同`, d.slice(0, 5));
});
const both = walk(freshApp({ people: PPL, on: '1', travelMatrix: '1', heads: 'fin:DZY904' }));
const other2 = diff(both, (k) => !k.startsWith('advance|') && !k.startsWith('travel|'));
T.ok(other2.length === 0, '兩個開關都開：個人代墊、差旅以外的單種（請購、費用請款、單位請款、人事）仍與改版前逐字相同', other2.slice(0, 5));
T.ok(diff(both, (k) => k.startsWith('travel|')).length === diff(now, (k) => k.startsWith('advance|')).length, '對照組：兩個開關都開時差旅每一種都真的變了（跟個人代墊一樣多）');
T.ok(J(flow(freshApp({ people: PPL, on: '0' }), ['advance', 'unitpay'])) === J(gold.flow), '開關關：個人代墊＋單位請款從送單、逐關簽、預覽到事件紀錄、回應欄位、分頁清單都與改版前相同');
T.ok(J(flow(freshApp({ people: PPL, on: '1', heads: 'fin:DZY904' }), ['unitpay']).filter((x) => !(x && x.data && x.data.rows))) === J(gold.flowUp.filter((x) => !(x && x.data && x.data.rows))), '開關開：單位請款整段流程與改版前相同');
T.done();
