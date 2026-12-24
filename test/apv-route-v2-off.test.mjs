// node test/apv-route-v2-off.test.mjs —— 證明：第二版開關 APV_ROUTE_V2_ON 不是恰好 '1' 時，所有單種（含個人代墊、差旅餐費）的路線、逐關簽核、
// 預覽人選、改派人選、送單到匯款的整段流程、核決權限頁資料，都與改版前（origin/main a9f461c）逐字相同；
// 開關＝'1' 時，個人代墊與差旅餐費以外的單種（請購、費用請款、單位請款、人事）也逐字相同。
// 個人代墊核決表開關 APV_ADV_MATRIX_ON 開（＝正式站現況）與關兩種都比。
// 對照檔 test/fixtures/apv-route-v2-golden.json 是拿改版前的 .gs 跑出來的：
//   mkdir -p /tmp/v2old && git archive a9f461c apps-script/platform | tar -x -C /tmp/v2old && node test/apv-route-v2-off.test.mjs --write /tmp/v2old/apps-script/platform
// ⚠ 姓名、編號全是假資料；dzy 是 public repo。
'use strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { freshApp, PEOPLE, J, counter, post, send, decide, rowsOf, advBody, travelSend } from './fixtures/apv-adv-harness.mjs';

const GOLD = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'apv-route-v2-golden.json');
// 兼任也要進對照：總經理兼財務總監（PEOPLE 內）、店員兼任別店店長、部門同仁兼資訊部總監
const PPL = PEOPLE.concat([
  ['DZY930', '測試尾', 'staff', 'mala-gf', '', 'ft', { acting: ['mzt-gf'] }],
  ['DZY931', '測試箕', 'staff', 'dzy-hq', 'hr', 'hs', { extra: 'it:hm' }],
  ['DZY932', '測試斗', 'staff', 'dzy-hq', 'it', 'hs']
]);
const AMOUNTS = [1, 2000, 2001, 3001, 5000, 5001, 8001, 9001, 10000, 10001, 30001];
const TYPES = ['purchase', 'expense', 'advance', 'unitpay', 'travel'];
const HEADS = 'training:DZY915,eng:DZY905,fin:DZY904';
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
    f.unit = (c.byEmp[f.sender] || {}).unit;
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
/** apvThresholdGet 回應拿掉 2026-12-24 新增的 data.log、data.log_total（其餘鍵與順序不動）；改版前的 .gs 沒有這兩欄＝原樣 */
const thrLogSeen = [];
function withoutThrLog(r) {
  const x = JSON.parse(J(r));
  if (x && x.data) { delete x.data.log; delete x.data.log_total; }
  return x;
}
/** 從送單走到匯款：只看寫進表裡的東西與回應（個人代墊、單位請款、差旅餐費） */
function flow(app) {
  const log = [];
  ['advance', 'unitpay', 'travel'].forEach((type) => ['DZY901', 'DZY902', 'DZY904', 'DZY906', 'DZY912', 'DZY907', 'DZY916'].forEach((emp) => [800, 8600, 42000].forEach((amt) => {
    const body = type === 'unitpay' ? { pay_date: '2026-12-25', category: 'repair', amount: amt, desc: '測試', vendor_name: '範例行' } : advBody(amt);
    const s = type === 'travel' ? travelSend(app, emp, amt) : send(app, emp, amt, { type, body });
    log.push(s.ok ? { status: s.data.status, route: s.data.route } : s.error);
    for (let n = 0; s.ok && n < 6; n++) {
      const g = post(app, 'admin', 'apvGet', { id: s.data.id }).data.form;
      if (g.status !== 'signing') break;
      log.push(decide(app, g.route.steps[g.step].candidates[0].emp, s.data.id, 'approve'));
    }
    if (type !== 'travel') log.push(post(app, emp, 'apvRoutePreview', { type, amount: amt }));
  })));
  log.push(post(app, 'DZY909', 'apvRemitList', {}).data.rows.map((r) => [r.id, r.state, r.amount]));
  // 管理者的核決權限資料：2026-12-24 起多了修改紀錄 log／log_total（改版前沒有）。拿掉這兩欄再與對照檔逐字比，兩欄的值另外記下、在下面逐字驗（這段流程沒存過核決權限＝[] 與 0）
  const staff = post(app, 'DZY901', 'apvThresholdGet', {});
  const adm = post(app, 'admin', 'apvThresholdGet', {});
  thrLogSeen.push(adm.ok ? [adm.data.log, adm.data.log_total] : null);
  log.push(staff, withoutThrLog(adm), Object.keys(post(app, 'DZY903', 'apvTodo', {}).data), Object.keys(app.sheets).sort());
  log.push(rowsOf(app, 'apv_events').map((e) => [e.form_id, e.actor, e.action, e.note]));
  return log;
}
const mk = (o, dir) => freshApp(Object.assign({ people: PPL, dir, travel: '1' }, o));

const wi = process.argv.indexOf('--write');
if (wi !== -1) {
  const dir = path.resolve(process.argv[wi + 1]);
  const g = {
    walkOn: walk(mk({ on: '1', heads: HEADS }, dir)), walkOff: walk(mk({}, dir)),
    flowOn: flow(mk({ on: '1', heads: HEADS }, dir)), flowOff: flow(mk({}, dir))
  };
  fs.writeFileSync(GOLD, JSON.stringify(g, null, 0).replace(/","/g, '",\n"') + '\n');
  console.log('寫好 ' + GOLD);
  process.exit(0);
}

const gold = JSON.parse(fs.readFileSync(GOLD, 'utf8'));
const T = counter();
const keys = Object.keys(gold.walkOn);
const diff = (base, now, pick) => keys.filter((k) => pick(k) && now[k] !== base[k]);
const VALS = [['沒設', undefined], ['0', '0'], ['空白', ''], ['true（不是恰好 1）', 'true'], ['1 加空白', ' 1'], ['01', '01']];
VALS.forEach(([name, v]) => {
  const on = walk(mk({ on: '1', heads: HEADS, v2: v }));
  const d1 = diff(gold.walkOn, on, () => true);
  T.ok(d1.length === 0 && Object.keys(on).length === keys.length, `第二版開關＝${name}、個人代墊核決表開（正式站現況）：${keys.length} 種組合（含個人代墊、差旅）與改版前逐字相同`, d1.slice(0, 5));
  const off = walk(mk({ v2: v }));
  const d2 = diff(gold.walkOff, off, () => true);
  T.ok(d2.length === 0 && Object.keys(off).length === keys.length, `第二版開關＝${name}、個人代墊核決表關：${keys.length} 種組合與改版前逐字相同`, d2.slice(0, 5));
});
['沒設', '0'].forEach((name) => {
  const v = name === '沒設' ? undefined : '0';
  T.ok(J(flow(mk({ on: '1', heads: HEADS, v2: v }))) === J(gold.flowOn), `第二版開關＝${name}（核決表開）：個人代墊＋單位請款＋差旅從送單、逐關簽、預覽、匯款清單、核決權限頁（含管理者）、事件紀錄都與改版前相同`);
  T.ok(J(flow(mk({ v2: v }))) === J(gold.flowOff), `第二版開關＝${name}（核決表關）：整段流程與改版前相同`);
});
T.ok(thrLogSeen.length === 4 && thrLogSeen.every((x) => J(x) === J([[], 0])), '核決權限頁（管理者）新增的修改紀錄兩欄：這段流程沒存過核決權限 → log＝[]、log_total＝0（逐字）', thrLogSeen);
const v2 = walk(mk({ on: '1', heads: HEADS, v2: '1' }));
const other = diff(gold.walkOn, v2, (k) => !k.startsWith('advance|') && !k.startsWith('travel|'));
T.ok(other.length === 0, '第二版開關＝1：個人代墊、差旅以外的單種（請購、費用請款、單位請款、人事）仍與改版前逐字相同', other.slice(0, 5));
const chA = diff(gold.walkOn, v2, (k) => k.startsWith('advance|')).length, chT = diff(gold.walkOn, v2, (k) => k.startsWith('travel|')).length;
T.ok(chT === PPL.filter((p) => !(p[6] && p[6].status)).length * AMOUNTS.length + AMOUNTS.length && chA > 0,
  `對照組：第二版開關＝1 時差旅每一種都變了（${chT}），個人代墊也有變（${chA}）——證明這個比對抓得到差異`, [chA, chT]);
const v2off = walk(mk({ heads: HEADS, v2: '1' }));
T.ok(diff(gold.walkOff, v2off, (k) => !k.startsWith('advance|') && !k.startsWith('travel|')).length === 0 && keys.every((k) => !(k.startsWith('advance|') || k.startsWith('travel|')) || v2off[k] === v2[k]),
  '第二版開關＝1 時不看 APV_ADV_MATRIX_ON：核決表關也一樣走第二版（個人代墊、差旅逐字同上）');
T.done();
