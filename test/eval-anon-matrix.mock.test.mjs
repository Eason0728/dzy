// test/eval-anon-matrix.mock.test.mjs —— 績效評核匿名守門全列舉＋fx1223 驗收補修（2026-12-24）。
// 規則（Eval.gs evScoresHiddenFor_）：實際算進分數的同事人數（扣掉正在看的人）少於 2 位 → 店長、督導拿不到
//   由星等算出的分數（態度、計時表現、小計、總分、等第、時薪落點）與逐題、自評星等；正職 KPI 與加減分照給；看全集團／評核管理者照看。
//   本人（evHideSplit_）：只有 1 位同事評 → 照給實際分數、等第、時薪落點，不拆態度／表現、不給逐題；0 位（只有自評）照原本（只遮逐題）。
//   店長的單位結果照列「誰送了互評」（peerDone，催填用，同原本）。
// 列舉：店長、本人、同事 × 2～5 人店 × 店長評／不評 × 有無自評 × 其他同事評了幾位（0～店內人數）× 受評者計時／正職。
// 另測：調店者同季只有一列定稿（驗收 #2）、reopen 只收布林（#3）、解除公布未重新定稿提示（#4）、KPI 公布後補打（#6）。
// 真 apps-script/platform .gs 載進 vm、全部假名。跑法：node test/eval-anon-matrix.mock.test.mjs
'use strict';

import { freshApp, activate, loginAs, post } from './dd/hr_lib.mjs';

let pass = 0, fail = 0;
const ok = (c, label, extra) => { if (c) { pass++; return true; } fail++; console.log('FAIL: ' + label); if (extra !== undefined) console.log('  ' + JSON.stringify(extra).slice(0, 600)); return false; };
const LV = ['五', '四', '三', '二', '一'];
const NA = 3, NP = 4, NF = 3;   // 計時態度 3 題、計時表現 4 題、正職態度 3 題

function world(units) {
  const app = freshApp(); const sb = app.sb;
  let today = '2026-12-20'; sb.evToday_ = () => today;
  let n = 0;
  const nm = () => '測' + '甲乙丙丁戊己庚辛壬癸'[n % 10] + '號' + (n++);
  const add = (o) => { const p = Object.assign({ dept: '', name: nm() }, o); p.emp = activate(app, p.name, { brand: p.brand, unit: p.unit, dept: p.dept, title: p.title }); return p; };
  const byU = {};
  Object.keys(units).forEach((u) => { byU[u] = units[u].map((t) => add({ brand: 'mzt', unit: u, title: t })); });
  const osv = add({ brand: 'mzt', unit: 'mzt-hq', title: 'osv' });
  const hm = add({ brand: 'dzy', unit: 'dzy-hq', dept: 'hr', title: 'hm' });
  const hs = add({ brand: 'dzy', unit: 'dzy-hq', dept: 'hr', title: 'hs' });
  post(sb, 'permInit', {}, app.admin); app.props.PERMS_ON = '1';
  post(sb, 'evSetup', {}, app.admin);
  const toks = {}; const tok = (p) => toks[p.emp] || (toks[p.emp] = loginAs(app, p.emp));
  const call = (p, a, pl) => post(sb, a, pl || {}, tok(p));
  [['pt_att', NA], ['pt_perf', NP], ['ft_att', NF]].forEach(([set, k]) => call(hm, 'evBankSave', { brand: 'mzt', set, items: Array.from({ length: k }, (_, i) => ({ key: 'k' + i, label: set + i, levels: LV })) }));
  ['ft', 'sm'].forEach((t) => call(hm, 'evTplSave', { brand: 'mzt', title: t, items: [{ key: 'q0', type: '技能', label: 'K0', weight: 40 }, { key: 'q1', type: '執行力', label: 'K1', weight: 30 }] }));
  const setUnit = (p, u) => { app.sheets.staff._data.find((r) => r[sb.STF_COL.emp_no] === p.emp)[sb.STF_COL.unit] = u; p.unit = u; };
  return { app, sb, byU, osv, hm, hs, call, setToday: (d) => { today = d; }, setUnit };
}
const stars = (n, v) => Array.from({ length: n }, (_, i) => ((v + i) % 5) + 1);
const scoreFields = (r) => [r.attitude, r.subtotal, r.total, r.grade];

// ═══ 1. 匿名全列舉 ═══
let combos = 0, hiddenSeen = 0, shownSeen = 0;
for (const size of [2, 3, 4, 5]) {
  for (const kind of ['pt', 'ft']) {
    for (const smRates of [false, true]) {
      for (const selfRated of [false, true]) {
        for (let k = 0; k <= size - 2; k++) {   // 除了店長、受評者以外，有 k 位同事評了受評者
          combos++;
          const titles = ['sm', kind].concat(Array.from({ length: size - 2 }, () => 'pt'));
          const w = world({ 'mzt-gf': titles });
          const [sm, a, ...rest] = w.byU['mzt-gf'];
          const tag = `${size} 人店／受評${kind}／店長${smRates ? '有' : '沒'}評／${selfRated ? '有' : '沒'}自評／其他 ${k} 位評`;
          w.setToday('2027-01-03');
          const att = (v) => stars(kind === 'pt' ? NA : NF, v), perf = (v) => (kind === 'pt' ? stars(NP, v) : []);
          if (smRates) ok(w.call(sm, 'evPeerSubmit', { ratings: [{ ratee: a.emp, att: att(1), perf: perf(2) }] }).ok, tag + ' 店長送互評');
          rest.slice(0, k).forEach((b, i) => ok(w.call(b, 'evPeerSubmit', { ratings: [{ ratee: a.emp, att: att(i + 3), perf: perf(i) }] }).ok, tag + ' 同事送互評'));
          if (selfRated) ok(w.call(a, 'evSelfSubmit', { att: att(4), perf: perf(1) }).ok, tag + ' 自評');
          w.setToday('2027-01-08');
          if (kind === 'ft') ok(w.call(sm, 'evSupSave', { emp: a.emp, quarter: '2026-Q4', kpi: { q0: { sel: 'B' }, q1: { sel: '完成' } } }).ok, tag + ' 店長打 KPI');
          w.setToday('2027-01-12');
          const peerTotal = k + (smRates ? 1 : 0);
          const any = peerTotal > 0 || selfRated || kind === 'ft';
          // 人資（評核管理者）照看
          const hd = w.call(w.hm, 'evPersonDetail', { emp: a.emp, quarter: '2026-Q4' }).data.result;
          if (!any) { ok(hd === null, tag + ' 沒資料 → 人資看沒有結果', hd); continue; }
          if (peerTotal > 0 || selfRated) ok(hd && !hd.scoresHidden && typeof hd.total === 'number', tag + ' 人資看得到總分', hd);
          else ok(hd && !hd.scoresHidden && hd.performance === 62 && hd.total === null, tag + ' 只有 KPI、沒有星等 → 人資看得到 KPI、沒有總分', hd);
          // 店長：扣掉自己的同事人數＝k（店長評了就扣掉自己）
          const smHide = k < 2;
          const sd = w.call(sm, 'evPersonDetail', { emp: a.emp, quarter: '2026-Q4' }).data.result;
          const ur = w.call(sm, 'evUnitResults', { unit: 'mzt-gf', quarter: '2026-Q4' }).data;
          const row = ur.rows.find((x) => x.emp === a.emp).result;
          if (smHide) {
            hiddenSeen++;
            ok(sd.scoresHidden === true && row.scoresHidden === true && scoreFields(sd).concat(scoreFields(row)).every((v) => v === null) && sd.wageIdx === -1 && row.wageIdx === -1, tag + ' 店長：分數不給', { sd, row });
            ok(kind === 'ft' ? sd.performance === 62 && row.performance === 62 : sd.performance === null && row.performance === null, tag + ' 店長：正職 KPI 照給、計時表現不給', [sd.performance, row.performance]);
            ok(sd.attItems === null && sd.peerAttItems === null && sd.selfAtt === null && sd.perfItems === null && sd.peerPerfItems === null && sd.selfPerf === null && sd.bonusBase === null, tag + ' 店長：逐題與自評星等不給', sd);
            // 回應 JSON 不夾帶被隱藏的值：任何數字欄位都不等於人資看到的態度／小計／總分
            const leak = [hd.attitude, hd.subtotal, hd.total, kind === 'pt' ? hd.performance : null].filter((v) => typeof v === 'number' && v !== 0);
            const blob = JSON.stringify([sd, row]);
            ok(leak.every((v) => !new RegExp('[:\\[,]' + String(v).replace('.', '\\.') + '[,}\\]]').test(blob)), tag + ' 店長：回應裡找不到被隱藏的分數', { leak, blob: blob.slice(0, 300) });
          } else {
            shownSeen++;
            ok(!sd.scoresHidden && sd.total === hd.total && row.total === hd.total, tag + ' 店長：同事 ≥2 位照看總分', [sd.total, row.total, hd.total]);
          }
          ok(ur.rows.every((x) => typeof x.peerDone === 'boolean') && ur.rows.filter((x) => x.peerDone).length === peerTotal, tag + ' 店長：照列誰送了互評（催填用）', ur.rows.map((x) => x.peerDone));
          // 督導（品牌範圍，不是看全集團）：同一條規則，沒評過 → 扣掉 0 位
          const od = w.call(w.osv, 'evPersonDetail', { emp: a.emp, quarter: '2026-Q4' });
          if (od.ok) ok(!!od.data.result.scoresHidden === (peerTotal < 2), tag + ' 督導：同事少於 2 位不給', od.data.result.scoresHidden);
          // 本人：評我的同事＝peerTotal；實際分數、等第、時薪落點一定給
          const mq = w.call(a, 'evMyScores').data.quarters.find((x) => x.quarter === '2026-Q4');
          ok(mq && !mq.scoresHidden && mq.total === hd.total && mq.grade === hd.grade && mq.wageIdx === hd.wageIdx, tag + ' 本人：實際分數／等第／時薪落點照給', [mq && mq.total, hd.total]);
          if (peerTotal === 1) {
            ok(mq.splitHidden === true && mq.attitude === null && mq.subtotal === null && (kind === 'ft' ? mq.performance === 62 : mq.performance === null) && mq.attItems === null && mq.perfItems === null && mq.selfAtt === null, tag + ' 本人：1 位同事 → 不拆態度／表現、不給逐題（KPI 照給）', mq);
            const blobM = JSON.stringify(mq);
            const leakM = [hd.attitude, hd.subtotal, kind === 'pt' ? hd.performance : null].filter((v) => typeof v === 'number' && v !== 0 && v !== hd.total);
            ok(leakM.every((v) => !new RegExp('[:\\[,]' + String(v).replace('.', '\\.') + '[,}\\]]').test(blobM)), tag + ' 本人：回應裡找不到被拆掉的態度／表現', { leakM });
          } else if (peerTotal === 0) ok(!mq.splitHidden && mq.attItems === null && mq.itemsHidden === true && (selfRated ? mq.attitude === hd.attitude : true), tag + ' 本人：0 位同事 → 照原本（只遮逐題）', mq);
          else ok(!mq.splitHidden && mq.attitude === hd.attitude && Array.isArray(mq.attItems), tag + ' 本人：≥2 位照常拆分與逐題', mq);
          ok(!JSON.stringify(w.call(a, 'evMyScores')).includes('"rater"') && !JSON.stringify(ur).includes('"rater"'), tag + ' 回應沒有評分者身分');
          // 同事：看不到別人的明細與單位結果
          if (rest.length) {
            const b = rest[0];
            ok(w.call(b, 'evPersonDetail', { emp: a.emp, quarter: '2026-Q4' }).error === 'forbidden' && w.call(b, 'evUnitResults', { unit: 'mzt-gf', quarter: '2026-Q4' }).error === 'no_scope', tag + ' 同事：看不到別人的分數');
            const bq = w.call(b, 'evMyScores').data.quarters;
            ok(!JSON.stringify(bq).includes(a.emp), tag + ' 同事：我的成績不含別人');
          }
        }
      }
    }
  }
}
ok(hiddenSeen > 0 && shownSeen > 0, `匿名列舉 ${combos} 組：不給 ${hiddenSeen}、照看 ${shownSeen} 都有出現`);

// ═══ 2. 調店者同季只有一列定稿（保留原店那一列） ═══
{
  const w = world({ 'mzt-gf': ['sm', 'pt', 'pt', 'pt'], 'mzt-js': ['sm', 'pt', 'pt'] });
  const [smA, x, y, z] = w.byU['mzt-gf'];
  w.setToday('2027-01-03');
  [y, z, smA].forEach((r, i) => w.call(r, 'evPeerSubmit', { ratings: [{ ratee: x.emp, att: stars(NA, i), perf: stars(NP, i) }] }));
  w.setToday('2027-01-12');
  ok(w.call(w.hm, 'evFinalize', { unit: 'mzt-gf', quarter: '2026-Q4' }).ok, '#2 A 店定稿');
  w.setUnit(x, 'mzt-js');
  const f2 = w.call(w.hm, 'evFinalize', { unit: 'mzt-gf', quarter: '2026-Q4' });
  ok(f2.ok && f2.data.kept >= 1, '#2 A 店重新定稿：調走的人沿用原定稿', f2.data);
  const f3 = w.call(w.hm, 'evFinalize', { unit: 'mzt-js', quarter: '2026-Q4' });
  ok(f3.ok && f3.data.elsewhere.length === 1 && f3.data.elsewhere[0].emp === x.emp && f3.data.elsewhere[0].unit === 'mzt-gf', '#2 B 店定稿：已在原店定稿的人略過並註明', f3.data);
  const rowsX = w.app.sheets.ev_final._data.filter((r) => r[2] === x.emp && r[0] === '2026-Q4');
  ok(rowsX.length === 1 && rowsX[0][1] === 'mzt-gf', '#2 同季同人只有一列、留原店', rowsX.map((r) => r[1]));
  ok(w.call(w.hm, 'evFinalize', { unit: 'mzt-js', quarter: '2026-Q4' }).data.elsewhere.length === 1, '#2 B 店再按一次仍略過');
  // 要改用新店算：先解除原店定稿 → 新店定稿就會含他
  ok(w.call(w.hm, 'evUnfinalize', { unit: 'mzt-gf', quarter: '2026-Q4' }).ok, '#2 解除原店定稿');
  const f4 = w.call(w.hm, 'evFinalize', { unit: 'mzt-js', quarter: '2026-Q4' });
  const rowsX2 = w.app.sheets.ev_final._data.filter((r) => r[2] === x.emp && r[0] === '2026-Q4');
  ok(f4.data.elsewhere.length === 0 && rowsX2.length === 1 && rowsX2[0][1] === 'mzt-js', '#2 原店解除後新店定稿＝改用新店那一列（仍只有一列）', rowsX2.map((r) => r[1]));
}

// ═══ 3. reopen 只收布林 ═══
{
  const w = world({ 'mzt-gf': ['sm', 'pt', 'pt', 'pt'] });
  const [sm, a, b, c] = w.byU['mzt-gf'];
  w.setToday('2027-01-03');
  [b, c].forEach((r, i) => w.call(r, 'evPeerSubmit', { ratings: [{ ratee: a.emp, att: stars(NA, i), perf: stars(NP, i) }] }));
  w.setToday('2027-01-12');
  w.call(w.hm, 'evFinalize', { unit: 'mzt-gf', quarter: '2026-Q4' });
  const finN = () => w.app.sheets.ev_final._data.length;
  const n0 = finN();
  ['true', 1, 'yes', null, 0, {}].forEach((v) => {
    const r = w.call(w.hm, 'evUnfinalize', { unit: 'mzt-gf', quarter: '2026-Q4', reopen: v });
    ok(r.ok === false && r.error === 'bad_request' && finN() === n0, `#3 reopen=${JSON.stringify(v)} → bad_request、定稿列不動`, [r, finN(), n0]);
  });
  ok(w.call(w.hm, 'evUnfinalize', { unit: 'mzt-gf', quarter: '2026-Q4', reopen: true }).ok && finN() === n0 + 1, '#3 reopen=true → 只加記號');
  ok(w.call(w.hm, 'evUnfinalize', { unit: 'mzt-gf', quarter: '2026-Q4', reopen: false }).ok && w.app.sheets.ev_final._data.filter((r) => r[0] === '2026-Q4' && r[2]).length === 0 && w.app.sheets.ev_final._data.filter((r) => r[3] === 'reopen').length === 1, '#3 reopen=false → 一般解除定稿（定稿列拿掉、解除公布記號留著）', w.app.sheets.ev_final._data.map((r) => r[3]));

  // ═══ 4. 解除公布後還沒重新定稿：有定稿權限的人看到提示，別人沒有 ═══
  const hr = w.call(w.hm, 'evUnitResults', { unit: 'mzt-gf', quarter: '2026-Q4' }).data;
  ok(hr.reopenPending.length === 1 && hr.reopenPending[0].unit === 'mzt-gf' && hr.reopenPending[0].quarter === '2026-Q4' && hr.reopenPending[0].unitName, '#4 人資看到「已解除公布、尚未重新定稿」清單', hr.reopenPending);
  w.setToday('2027-04-15');
  const hr2 = w.call(w.hm, 'evUnitResults', { unit: 'mzt-gf', quarter: '2027-Q1' }).data;
  ok(hr2.reopenPending.some((x) => x.quarter === '2026-Q4'), '#4 看別季時清單照樣列出（三個月後也提醒）', hr2.reopenPending);
  ok(w.call(sm, 'evUnitResults', { unit: 'mzt-gf', quarter: '2026-Q4' }).data.reopenPending.length === 0, '#4 店長沒有定稿權限 → 不給清單');
  ok(w.call(a, 'evMyScores').data.paused.includes('2026-Q4'), '#4 同仁那季仍暫停（只加提示、沒有自動動作）');
  ok(w.call(w.hm, 'evFinalize', { unit: 'mzt-gf', quarter: '2026-Q4' }).ok && w.call(w.hm, 'evUnitResults', { unit: 'mzt-gf', quarter: '2026-Q4' }).data.reopenPending.length === 0, '#4 重新定稿後提示消失');
}

// ═══ 6. KPI：公布前隨時可打；公布後已有分數的人要解除公布；KPI 沒評完被略過的人公布後仍可補打 ═══
{
  const w = world({ 'mzt-gf': ['sm', 'ft', 'ft', 'pt', 'pt'] });
  const [sm, f1, f2, p1, p2] = w.byU['mzt-gf'];
  w.setToday('2027-01-03');
  [f2, p1, p2].forEach((r, i) => w.call(r, 'evPeerSubmit', { ratings: [{ ratee: f1.emp, att: stars(NF, i) }] }));
  [f1, p1, p2].forEach((r, i) => w.call(r, 'evPeerSubmit', { ratings: [{ ratee: f2.emp, att: stars(NF, i + 1) }].concat(r === p1 ? [] : [{ ratee: p1.emp, att: stars(NA, i), perf: stars(NP, i) }]) }));
  w.call(f2, 'evPeerSubmit', { ratings: [{ ratee: p1.emp, att: stars(NA, 2), perf: stars(NP, 2) }] });
  w.setToday('2027-01-02');
  ok(w.call(sm, 'evSupSave', { emp: f1.emp, quarter: '2026-Q4', kpi: { q0: { sel: 'A' } } }).ok, '#6 1/2 公布前打 KPI');
  w.setToday('2027-01-09');
  ok(w.call(sm, 'evSupSave', { emp: f2.emp, quarter: '2026-Q4', kpi: { q0: { sel: 'B' }, q1: { sel: '完成' } } }).ok, '#6 1/9 公布前打完 KPI');
  w.setToday('2027-01-12');
  // f1 KPI 沒評完（只打一題）→ 定稿略過、公布後仍可補打
  const fin = w.call(w.hm, 'evFinalize', { unit: 'mzt-gf', quarter: '2026-Q4' });
  ok(fin.ok && fin.data.skipped.includes(f1.name), '#6 定稿略過 KPI 沒評完的正職', fin.data);
  ok(w.call(sm, 'evPersonDetail', { emp: f1.emp, quarter: '2026-Q4' }).data.supLock === '', '#6 略過的人 supLock 空白（可補打）');
  ok(w.call(sm, 'evSupSave', { emp: f1.emp, quarter: '2026-Q4', kpi: { q0: { sel: 'A' }, q1: { sel: '完成' } } }).ok, '#6 公布後補打 KPI → 收');
  const mq = w.call(f1, 'evMyScores').data.quarters.find((x) => x.quarter === '2026-Q4');
  ok(mq && mq.performance === 70, '#6 補打後本人馬上看到 KPI 表現（即時值）', mq && mq.performance);
  ok(w.call(sm, 'evSupSave', { emp: f1.emp, quarter: '2026-Q4', kpi: { q0: { sel: 'C' }, q1: { sel: '完成' } } }).error === 'published', '#6 補完之後再改 → published（要解除公布）');
  const fin2 = w.call(w.hm, 'evFinalize', { unit: 'mzt-gf', quarter: '2026-Q4' });
  ok(fin2.ok && !fin2.data.skipped.includes(f1.name) && w.call(sm, 'evPersonDetail', { emp: f1.emp, quarter: '2026-Q4' }).data.supLock === 'final', '#6 人資再按定稿 → 補上他並鎖住', fin2.data);
  // 沒被定稿的計時（例如這次加入定稿前已公布）：已有分數 → 公布後改加減分要解除公布
  w.call(w.hm, 'evUnfinalize', { unit: 'mzt-gf', quarter: '2026-Q4' });
  ok(w.call(sm, 'evSupSave', { emp: p1.emp, quarter: '2026-Q4', adj_att: 2 }).error === 'published', '#6 已有分數的計時公布後改加減分 → published');
  ok(w.call(sm, 'evSupSave', { emp: p1.emp, quarter: '2026-Q4', feedback: '辛苦了' }).ok, '#6 回饋照收');
}

// ═══════════════════ 第 4 輪（2026-12-24 審查 B1～B5＋填寫期間不給分數） ═══════════════════
const finRowsOf = (w, emp, q) => w.app.sheets.ev_final._data.filter((r) => r[2] === emp && r[0] === q);
const finRes = (w, emp, q) => { const r = finRowsOf(w, emp, q)[0]; return r ? JSON.parse(r[4]) : null; };
const setFinRes = (w, emp, q, fn) => { const r = finRowsOf(w, emp, q)[0]; const o = JSON.parse(r[4]); fn(o); r[4] = JSON.stringify(o); };
const SCORE_KEYS = ['attitude', 'performance', 'subtotal', 'total', 'grade', 'bonusBase', 'attItems', 'perfItems', 'peerAttItems', 'peerPerfItems', 'selfAtt', 'selfPerf', 'attCount', 'perfCount', 'peerCount', 'kpi'];
const noScores = (res) => !!res && res.windowHidden === true && SCORE_KEYS.every((k) => res[k] === null || res[k] === undefined) && res.wageIdx === -1;

// ═══ B4：算不出實際分數的人定稿時略過（不寫 total:null、不計 count、不蓋掉舊的有效定稿）；合法 0 分照定稿 ═══
{
  const w = world({ 'mzt-gf': ['sm', 'pt', 'pt', 'pt', 'pt', 'pt'] });
  const [sm, x, y, a, b, c] = w.byU['mzt-gf'];
  w.setToday('2027-01-03');
  [b, c].forEach((r, i) => ok(w.call(r, 'evPeerSubmit', { ratings: [{ ratee: x.emp, att: stars(NA, i + 2), perf: stars(NP, i + 2) }, { ratee: y.emp, att: [1, 1, 1], perf: [1, 1, 1, 1] }] }).ok, 'B4 前置：互評'));
  w.setToday('2027-01-08');
  ok(w.call(sm, 'evSupSave', { emp: y.emp, quarter: '2026-Q4', adj_att: -100 }).ok, 'B4 前置：乙被扣到 0 分（合法 0）');
  ok(w.call(sm, 'evSupSave', { emp: x.emp, quarter: '2026-Q4', feedback: '甲的回饋' }).ok, 'B4 前置：甲也有主管回饋');
  ok(w.call(sm, 'evSupSave', { emp: a.emp, quarter: '2026-Q4', adj_att: 3, feedback: '只有主管資料' }).ok, 'B4 前置：丙沒有任何互評與自評，只有主管加減分＋回饋');
  w.setToday('2027-01-12');
  const f1 = w.call(w.hm, 'evFinalize', { unit: 'mzt-gf', quarter: '2026-Q4' });
  ok(f1.ok && f1.data.count === 2 && f1.data.noScore.length === 1 && f1.data.noScore[0].emp === a.emp && f1.data.noScore[0].kept === false, 'B4 定稿：只有主管資料的人略過、不計入 count、回應列出他', f1.data);
  ok(finRowsOf(w, a.emp, '2026-Q4').length === 0, 'B4 沒寫空成績的定稿列');
  ok(finRes(w, y.emp, '2026-Q4') && finRes(w, y.emp, '2026-Q4').total === 0, 'B4 合法 0 分照定稿（不被當成沒分數）', finRes(w, y.emp, '2026-Q4'));
  ok(w.call(w.hm, 'evPersonDetail', { emp: a.emp, quarter: '2026-Q4' }).data.supLock !== 'final' && !w.call(w.hm, 'evUnitResults', { unit: 'mzt-gf', quarter: '2026-Q4' }).data.rows.find((r) => r.emp === a.emp).locked, 'B4 略過的人沒被當成已定稿（locked false）');
  // 舊的空成績定稿列（修正前寫的）→ 這次也算不出分數 → 拿掉
  w.app.sheets.ev_final._data.push(['2026-Q4', 'mzt-gf', a.emp, 'pt', JSON.stringify({ attitude: null, performance: null, adjAtt: 3, adjPerf: 0, subtotal: null, total: null, grade: null, wageIdx: -1, attCount: 0, perfCount: 0, peerCount: 0 }), 'x', 'x']);
  const f2 = w.call(w.hm, 'evFinalize', { unit: 'mzt-gf', quarter: '2026-Q4' });
  ok(f2.ok && finRowsOf(w, a.emp, '2026-Q4').length === 0 && f2.data.noScore[0].kept === false && f2.data.kept === 0, 'B4 修正前留下的 total:null 定稿列不算有效定稿、重新定稿時拿掉', f2.data);
  // 既有有效定稿、底層評分不見了（例如資料被清）→ 重新定稿不可覆蓋
  const before = JSON.stringify(finRes(w, x.emp, '2026-Q4'));
  const pd = w.app.sheets.ev_peer._data;
  for (let i = pd.length - 1; i > 0; i--) if (pd[i][3] === x.emp) pd.splice(i, 1);
  ok(w.call(sm, 'evPersonDetail', { emp: x.emp, quarter: '2026-Q4' }).data.supLock === 'final', 'B4 前置：甲仍是定稿');
  const f3 = w.call(w.hm, 'evFinalize', { unit: 'mzt-gf', quarter: '2026-Q4' });
  ok(f3.ok && JSON.stringify(finRes(w, x.emp, '2026-Q4')) === before && f3.data.kept === 1 && f3.data.noScore.some((n) => n.emp === x.emp && n.kept === true) && f3.data.count === 1, 'B4 甲的有效定稿保留（kept），count 不含他', f3.data);
}

// ═══ B5：匯入成績與主管加減分共用調整值驗證（單項 ±100、有限數字），再驗總分 ═══
{
  const w = world({ 'mzt-gf': ['sm', 'pt', 'pt'] });
  const [sm, a] = w.byU['mzt-gf'];
  w.setToday('2027-01-12');
  const imp = (res) => w.call(w.hm, 'evImportCommit', { rows: [{ quarter: '2026-Q3', emp: a.emp, kind: 'pt', result: res }] });
  const n0 = () => w.app.sheets.ev_hist._data.length;
  const base = n0();
  [
    [{ attitude: 20, performance: 50, adjAtt: -101, adjPerf: 0, total: 0 }, '審查重現：態度調整 −101、總分 0'],
    [{ attitude: 20, performance: 50, adjAtt: 0, adjPerf: 101, total: 100 }, '表現調整 +101'],
    [{ attitude: 20, performance: 50, adjAtt: 'abc', adjPerf: 0, total: 70 }, '調整不是數字'],
    [{ attitude: 20, performance: 50, adjAtt: true, adjPerf: 0, total: 71 }, '調整是布林'],
    [{ attitude: 20, performance: 50, adjAtt: [1], adjPerf: 0, total: 71 }, '調整是陣列'],
    [{ attitude: 20, performance: 50, adjAtt: '1e400', adjPerf: 0, total: 100 }, '調整無限大'],
    [{ attitude: 'x', performance: 50, total: 70 }, '態度不是數字'],
    [{ attitude: 20, performance: 'NaN', total: 20 }, '表現不是數字'],
    [{ attitude: 20, performance: 50, total: Infinity }, '總分無限大'],
    [{ attitude: 20, performance: 50, total: '' }, '總分空白'],
    [{ attitude: 20, performance: 50, total: 101 }, '總分超過 100'],
    [{ attitude: 20, performance: 50, adjAtt: 5, total: 70 }, '加總對不上']
  ].forEach(([res, label]) => { const r = imp(res); ok(r.error === 'bad_request' && n0() === base, 'B5 匯入 ' + label + ' → bad_request、不寫入', r); });
  const okR = imp({ attitude: 20, performance: 50, adjAtt: -100, adjPerf: '0', total: 0 });
  ok(okR.ok && n0() === base + 1, 'B5 匯入 調整 −100（邊界）、總分封 0 → 收', okR);
  const okR2 = imp({ attitude: 20, performance: 50, adjAtt: '100', total: 100 });
  const h = JSON.parse(w.app.sheets.ev_hist._data[w.app.sheets.ev_hist._data.length - 1][3]);
  ok(okR2.ok && h.adjAtt === 100 && h.adjPerf === 0 && h.total === 100, 'B5 匯入 調整 +100 數字字串 → 收、存成數字', h);
  // 主管加減分用同一套
  w.setToday('2026-12-20');
  [[101, '101'], [-100.5, '−100.5'], ['1e400', '無限大'], [true, '布林'], [[2], '陣列'], ['', '空白'], ['x', '文字']].forEach(([v, label]) => ok(w.call(sm, 'evSupSave', { emp: a.emp, quarter: '2026-Q3', adj_att: v }).error === 'bad_request', 'B5 evSupSave 調整 ' + label + ' → bad_request'));
}

// ═══ B2：解除公布依店別——調店者在新店的分數鎖不因原店解除公布而解開 ═══
{
  const w = world({ 'mzt-gf': ['sm', 'pt', 'pt', 'pt'], 'mzt-js': ['sm', 'pt'] });
  const [smA, x, b, c] = w.byU['mzt-gf'];
  const [smB] = w.byU['mzt-js'];
  w.setToday('2027-01-02');
  [b, c].forEach((r, i) => w.call(r, 'evPeerSubmit', { ratings: [{ ratee: x.emp, att: stars(NA, i), perf: stars(NP, i) }] }));
  w.setToday('2027-01-07');
  w.setUnit(x, 'mzt-js');   // 1/7 調到乙店，還沒定稿
  w.setToday('2027-01-12');
  ok(w.call(smB, 'evPersonDetail', { emp: x.emp, quarter: '2026-Q4' }).data.supLock === 'published', 'B2 前置：公布後乙店店長看到 published');
  ok(w.call(w.hm, 'evUnfinalize', { unit: 'mzt-gf', quarter: '2026-Q4', reopen: true }).ok, 'B2 人資只解除甲店公布');
  ok(w.call(smB, 'evUnitResults', { unit: 'mzt-js', quarter: '2026-Q4' }).data.reopened === false, 'B2 乙店 reopened:false');
  ok(w.call(smB, 'evPersonDetail', { emp: x.emp, quarter: '2026-Q4' }).data.supLock === 'published', 'B2 乙店店長看他仍是 published（審查重現：修正前是空白）');
  ok(w.call(smB, 'evSupSave', { emp: x.emp, quarter: '2026-Q4', adj_att: 5 }).error === 'published', 'B2 乙店店長改加減分 → published');
  ok(!w.call(x, 'evMyScores').data.paused.includes('2026-Q4') && w.call(x, 'evMyScores').data.quarters.some((q) => q.quarter === '2026-Q4'), 'B2 本人照看得到這季（不因原店解除公布而暫停）');
  ok(w.call(smA, 'evSupSave', { emp: x.emp, quarter: '2026-Q4', adj_att: 5 }).error === 'forbidden', 'B2 甲店店長已不管他（同原本）');
  // 解除乙店公布 → 四處一致：乙店 reopened、supLock 空白、可改、本人暫停；乙店定稿＝重新公布
  ok(w.call(w.hm, 'evUnfinalize', { unit: 'mzt-js', quarter: '2026-Q4', reopen: true }).ok, 'B2 解除乙店公布');
  ok(w.call(smB, 'evUnitResults', { unit: 'mzt-js', quarter: '2026-Q4' }).data.reopened === true && w.call(smB, 'evPersonDetail', { emp: x.emp, quarter: '2026-Q4' }).data.supLock === '', 'B2 乙店 reopened:true、supLock 空白');
  ok(w.call(smB, 'evSupSave', { emp: x.emp, quarter: '2026-Q4', adj_att: 5 }).ok && w.call(x, 'evMyScores').data.paused.includes('2026-Q4'), 'B2 乙店店長可改、本人暫停');
  const f = w.call(w.hm, 'evFinalize', { unit: 'mzt-js', quarter: '2026-Q4' });
  ok(f.ok && finRowsOf(w, x.emp, '2026-Q4').length === 1 && finRowsOf(w, x.emp, '2026-Q4')[0][1] === 'mzt-js' && !w.call(x, 'evMyScores').data.paused.includes('2026-Q4'), 'B2 乙店定稿＝重新公布：定稿列在乙店、本人不再暫停', f.data);
  ok(w.call(w.hm, 'evUnitResults', { unit: 'mzt-gf', quarter: '2026-Q4' }).data.reopened === true, 'B2 甲店記號仍在（各店各自）');
}

// ═══ B1：公布後 KPI 結構化比較、只收範本題目代碼、只更新允許的文字欄位 ═══
{
  const w = world({ 'mzt-gf': ['sm', 'ft', 'pt', 'pt'] });
  const [sm, f, b, c] = w.byU['mzt-gf'];
  w.setToday('2027-01-03');
  [b, c].forEach((r, i) => w.call(r, 'evPeerSubmit', { ratings: [{ ratee: f.emp, att: stars(NF, i) }] }));
  w.setToday('2027-01-08');
  const save = (pl) => w.call(sm, 'evSupSave', Object.assign({ emp: f.emp, quarter: '2026-Q4' }, pl));
  ok(save({ kpi: { q0: { sel: 'A' }, q1: { sel: '完成' }, zz: { sel: 'A' } } }).error === 'bad_request', 'B1 公布前：範本沒有的代碼 → bad_request');
  ok(save({ kpi: { ' q0': { sel: 'A' } } }).error === 'bad_request', 'B1 代碼前後有空白（修正前會被修剪成 q0）→ bad_request');
  ok(save({ kpi: { q0: { sel: 'B', actual: '月營收 95%' }, q1: { sel: '完成' } }, tpl_title: 'ft' }).ok, 'B1 公布前打完 KPI');
  const supRow = () => w.app.sheets.ev_sup._data.find((r) => r[1] === f.emp);
  w.setToday('2027-01-12');
  const tot0 = w.call(w.hm, 'evPersonDetail', { emp: f.emp, quarter: '2026-Q4' }).data.result.total;
  ok(w.call(sm, 'evPersonDetail', { emp: f.emp, quarter: '2026-Q4' }).data.supLock === 'published', 'B1 前置：公布後 published');
  // 審查重現：kpiN 串起來相同、結構不同（修正前 changed=false、回 saved）
  const r1x = save({ kpi: { 'q0=B|q1': { sel: '完成' } } });
  ok(r1x.error === 'bad_request', 'B1 審查重現：鍵名串接後相同的 KPI → bad_request（不再當成沒改）', r1x);
  ok(save({ kpi: { q0: { sel: 'A' }, q1: { sel: '完成' } } }).error === 'published', 'B1 改評等 → published');
  ok(save({ kpi: { q0: { sel: 'B' } } }).error === 'published', 'B1 拿掉一題的評等 → published');
  ok(save({ tpl_title: 'sm' }).error === 'published', 'B1 換範本 → published');
  ok(save({ adj_perf: 1 }).error === 'published', 'B1 改加減分 → published');
  const okT = save({ kpi: { q0: { sel: 'B', actual: '月營收 97%（補正）' }, q1: { sel: '完成', actual: '已完成' } }, tpl_title: 'ft', adj_att: 0, adj_reason: '補原因', feedback: '補回饋', bogus: 'x' });
  ok(okT.ok, 'B1 評等不變、只改實際值與文字 → 收', okT);
  const k = JSON.parse(supRow()[2]);
  ok(k.q0.sel === 'B' && k.q1.sel === '完成' && k.q0.actual === '月營收 97%（補正）' && k.q1.actual === '已完成' && supRow()[6] === '補原因' && supRow()[7] === '補回饋' && supRow()[3] === 'ft', 'B1 存下：評等沿用原值、實際值與文字更新', supRow());
  ok(w.call(w.hm, 'evPersonDetail', { emp: f.emp, quarter: '2026-Q4' }).data.result.total === tot0, 'B1 總分不變');
}

// ═══ B3：舊定稿（修正前格式）態度與表現各自依有效評分人數守門 ═══
{
  const w = world({ 'mzt-gf': ['sm', 'pt', 'pt', 'pt', 'pt'] });
  const [sm, a, b, c, d] = w.byU['mzt-gf'];
  w.setToday('2026-10-03');
  [b, c, d].forEach((r, i) => w.call(r, 'evPeerSubmit', { ratings: [{ ratee: a.emp, att: stars(NA, i), perf: stars(NP, i) }] }));
  w.setToday('2026-10-12');
  ok(w.call(w.hm, 'evFinalize', { unit: 'mzt-gf', quarter: '2026-Q3' }).ok, 'B3 前置：定稿');
  // 改成修正前的格式：審查情境 peerCount 3、attCount 3、perfCount 1（表現只有 D 一位）
  setFinRes(w, a.emp, '2026-Q3', (o) => { delete o.kindOther; o.peerCount = 3; o.attCount = 3; o.perfCount = 1; o.performance = 55; o.perfItems = [5, 4, 5, 4]; o.subtotal = o.attitude + 55; o.total = o.subtotal; });
  w.setToday('2027-01-10');
  const sd = w.call(sm, 'evPersonDetail', { emp: a.emp, quarter: '2026-Q3' }).data.result;
  ok(sd.scoresHidden === true && sd.performance === null && sd.perfItems === null && sd.total === null && sd.subtotal === null && sd.grade === null && sd.wageIdx === -1, 'B3 店長：表現只有 1 位 → 表現、表現逐題與可反推的小計／總分／等第／時薪落點都不給', sd);
  ok(typeof sd.attitude === 'number' && Array.isArray(sd.attItems), 'B3 店長：態度有 3 位 → 態度照給', sd);
  ok(!JSON.stringify(sd).includes('55'), 'B3 店長：回應裡找不到那一位的表現分數');
  const row = w.call(sm, 'evUnitResults', { unit: 'mzt-gf', quarter: '2026-Q3' }).data.rows.find((r) => r.emp === a.emp).result;
  ok(row.scoresHidden && row.performance === null && row.total === null && row.wageIdx === -1, 'B3 單位結果同樣不給', row);
  const mq = w.call(a, 'evMyScores').data.quarters.find((q) => q.quarter === '2026-Q3');
  ok(mq && typeof mq.total === 'number' && mq.grade && mq.wageIdx >= 0 && mq.splitHidden === true && mq.performance === null && mq.perfItems === null && mq.attitude === null, 'B3 本人：實際分數／等第／時薪落點照給，不拆、表現逐題不給', mq);
  const hd = w.call(w.hm, 'evPersonDetail', { emp: a.emp, quarter: '2026-Q3' }).data.result;
  ok(!hd.scoresHidden && hd.performance === 55 && typeof hd.total === 'number' && hd.perfItems === null, 'B3 人資：分數照看，表現逐題（1 位）照遮', hd);
  // 修正前格式＋有自評：態度 attCount 3＝2 同事＋自評；表現 perfCount 2＝1 同事＋自評 → 表現只有 1 位同事
  w.app.sheets.ev_self._data.push(['2026-Q3', 'mzt-gf', a.emp, JSON.stringify(stars(NA, 1)), JSON.stringify(stars(NP, 1)), '{}', '2026-10-03T01:00:00.000Z']);
  setFinRes(w, a.emp, '2026-Q3', (o) => { o.peerCount = 2; o.attCount = 3; o.perfCount = 2; });
  const sd2 = w.call(sm, 'evPersonDetail', { emp: a.emp, quarter: '2026-Q3' }).data.result;
  ok(sd2.scoresHidden && sd2.performance === null && typeof sd2.attitude === 'number' && sd2.selfPerf === null, 'B3 有自評：表現扣掉自評只剩 1 位 → 表現不給、態度 2 位照給', sd2);
  // 沒存 peerCount（更舊）→ 人數不明：店長整筆不給，本人不拆但實際分數照給
  setFinRes(w, a.emp, '2026-Q3', (o) => { delete o.peerCount; o.attCount = 4; o.perfCount = 4; });
  const sd3 = w.call(sm, 'evPersonDetail', { emp: a.emp, quarter: '2026-Q3' }).data.result;
  ok(sd3.scoresHidden && sd3.attitude === null && sd3.performance === null && sd3.total === null, 'B3 人數不明 → 店長態度、表現、總分都不給', sd3);
  const mq3 = w.call(a, 'evMyScores').data.quarters.find((q) => q.quarter === '2026-Q3');
  ok(typeof mq3.total === 'number' && mq3.splitHidden === true && mq3.itemsHidden === true, 'B3 人數不明 → 本人實際分數照給、不拆、不給逐題', mq3);
  // 本版格式（有 kindOther）照第 3 輪：兩組都＝peerCount
  setFinRes(w, a.emp, '2026-Q3', (o) => { o.kindOther = 0; o.peerCount = 3; o.attCount = 4; o.perfCount = 4; });
  ok(!w.call(sm, 'evPersonDetail', { emp: a.emp, quarter: '2026-Q3' }).data.result.scoresHidden, 'B3 本版格式 peerCount 3 → 照看');
}

// ═══ #6：填寫期間（每季第一個月 1～5 號）店長、督導只看誰送了／還沒送，看不到任何分數；6 號起照看 ═══
{
  const w = world({ 'mzt-gf': ['sm', 'pt', 'pt', 'pt', 'pt', 'ft'] });
  const [sm, a, b, c, d, f] = w.byU['mzt-gf'];
  // 上一季（2026-Q3）有完整成績：填寫期間看舊季照一般規則
  w.setToday('2026-10-02');
  [b, c, d].forEach((r, i) => w.call(r, 'evPeerSubmit', { ratings: [{ ratee: a.emp, att: stars(NA, i), perf: stars(NP, i) }] }));
  w.setToday('2027-01-01');
  // 驗收 p1f 重現：b、c 先送 → 店長看一次 → d 再送 → 店長再看一次
  const r = (x, v) => ok(w.call(x, 'evPeerSubmit', { ratings: [{ ratee: a.emp, att: [v, v, v], perf: [v, v, v, v] }, { ratee: f.emp, att: [v, v, v] }] }).ok, '#6 前置：互評');
  const viewSM = () => { const x = w.call(sm, 'evPersonDetail', { emp: a.emp, quarter: '2026-Q4' }); const u = w.call(sm, 'evUnitResults', { unit: 'mzt-gf', quarter: '2026-Q4' }); return { d: x.data, u: u.data }; };
  r(b, 2); r(c, 4);
  ok(w.call(sm, 'evSupSave', { emp: f.emp, quarter: '2026-Q4', kpi: { q0: { sel: 'A' }, q1: { sel: '完成' } }, adj_att: 2 }).ok, '#6 填寫期間店長仍可打 KPI、加減分');
  const s1 = viewSM();
  r(d, 5);
  w.call(a, 'evSelfSubmit', { att: [3, 3, 3], perf: [3, 3, 3, 3] });
  const s2 = viewSM();
  ok(noScores(s1.d.result) && noScores(s2.d.result) && s1.d.windowHidden === true && s1.d.source === null, '#6 p1f：兩次查看都沒有任何分數／份數', [s1.d.result, s2.d.result]);
  ok(JSON.stringify(s1.d.result) === JSON.stringify(s2.d.result), '#6 p1f：d 送出前後明細完全相同 → 推不出 d 給的分數');
  const strip = (u) => u.rows.filter((x) => x.canView).map((x) => x.result);
  ok(JSON.stringify(strip(s1.u)) === JSON.stringify(strip(s2.u)) && strip(s2.u).every((x) => noScores(x)), '#6 p1f：單位結果每列前後相同、都沒有分數', strip(s2.u));
  ok(s2.u.windowHidden === true && s2.u.rows.filter((x) => x.peerDone).map((x) => x.emp).sort().join() === [b, c, d].map((x) => x.emp).sort().join() && s2.u.rows.find((x) => x.emp === a.emp).selfDone === true, '#6 照列誰送了互評、自評', s2.u.rows.map((x) => [x.peerDone, x.selfDone]));
  const fd = w.call(sm, 'evPersonDetail', { emp: f.emp, quarter: '2026-Q4' }).data;
  ok(noScores(fd.result) && fd.result.performance === null && fd.sup.kpi.q0.sel === 'A' && fd.sup.adjAtt === 2, '#6 正職：KPI 表現也不給，店長自己打的評等與加減分在 sup 照回', fd);
  const hrTot = w.call(w.hm, 'evPersonDetail', { emp: a.emp, quarter: '2026-Q4' }).data.result.total;
  // 1 號、5 號：店長、督導都不給；人資（評核管理者、看全集團）照看；本人不受影響
  for (const day of ['2027-01-01', '2027-01-05']) {
    w.setToday(day);
    const sdx = w.call(sm, 'evPersonDetail', { emp: a.emp, quarter: '2026-Q4' }).data;
    const odx = w.call(w.osv, 'evPersonDetail', { emp: a.emp, quarter: '2026-Q4' }).data;
    const ou = w.call(w.osv, 'evUnitResults', { unit: 'mzt-gf', quarter: '2026-Q4' }).data;
    ok(noScores(sdx.result) && noScores(odx.result) && ou.windowHidden === true && ou.rows.every((x) => x.result === null || noScores(x.result)), `#6 ${day} 店長、督導都不給分數`, { sdx: sdx.result, odx: odx.result });
    const blob = JSON.stringify([sdx.result, odx.result, ou.rows, w.call(sm, 'evUnitResults', { unit: 'mzt-gf', quarter: '2026-Q4' }).data.rows]);
    ok(!/"(total|attitude|performance|subtotal)":\d/.test(blob) && !/"grade":"/.test(blob) && !/"wageIdx":\d/.test(blob), `#6 ${day} 店長、督導回應 JSON 裡沒有任何分數欄位的值`, blob.slice(0, 300));
    const hm = w.call(w.hm, 'evPersonDetail', { emp: a.emp, quarter: '2026-Q4' }).data;
    const hs = w.call(w.hs, 'evUnitResults', { unit: 'mzt-gf', quarter: '2026-Q4' }).data;
    ok(!hm.windowHidden && hm.result.total === hrTot && typeof hm.result.total === 'number' && hs.windowHidden === false && typeof hs.rows.find((x) => x.emp === a.emp).result.total === 'number', `#6 ${day} 評核管理者、看全集團照看`, [hm.result.total, hrTot]);
    const me = w.call(a, 'evMyScores').data;
    ok(me.quarters.some((q) => q.quarter === '2026-Q3' && typeof q.total === 'number') && !me.quarters.some((q) => q.quarter === '2026-Q4'), `#6 ${day} 本人照原本（上一季看得到、本季 10 號才公布）`);
    // 舊季（不在填寫中）照一般規則
    const old = w.call(sm, 'evPersonDetail', { emp: a.emp, quarter: '2026-Q3' }).data;
    ok(!old.windowHidden && typeof old.result.total === 'number', `#6 ${day} 舊季 2026-Q3 照一般規則（3 位同事 → 給分數）`, old.result);
    ok(w.call(b, 'evPersonDetail', { emp: a.emp, quarter: '2026-Q4' }).error === 'forbidden', `#6 ${day} 同事照樣看不到別人`);
  }
  w.setToday('2027-01-06');
  const s3 = viewSM();
  ok(!s3.d.windowHidden && !s3.u.windowHidden && typeof s3.d.result.total === 'number' && s3.d.result.total === hrTot, '#6 6 號起店長照看（同事 ≥2 位）', s3.d.result);
  ok(w.call(w.osv, 'evPersonDetail', { emp: a.emp, quarter: '2026-Q4' }).data.result.total === hrTot, '#6 6 號起督導照看');
  // 12/31（還沒到填寫期）、4/5（下一季填寫期）、4/6
  w.setToday('2026-12-31');
  ok(!w.call(sm, 'evUnitResults', { unit: 'mzt-gf', quarter: '2026-Q3' }).data.windowHidden, '#6 12/31 不是填寫期');
  w.setToday('2027-04-05');
  ok(w.call(sm, 'evUnitResults', { unit: 'mzt-gf', quarter: '2027-Q1' }).data.windowHidden === true && !w.call(sm, 'evUnitResults', { unit: 'mzt-gf', quarter: '2026-Q4' }).data.windowHidden, '#6 4/5：填寫中的 2027-Q1 不給、2026-Q4 照一般規則');
  w.setToday('2027-04-06');
  ok(!w.call(sm, 'evUnitResults', { unit: 'mzt-gf', quarter: '2027-Q1' }).data.windowHidden, '#6 4/6 起照一般規則');
}

console.log(`\n${pass} passed, ${fail} failed（匿名列舉 ${combos} 組）`);
process.exit(fail ? 1 : 0);
