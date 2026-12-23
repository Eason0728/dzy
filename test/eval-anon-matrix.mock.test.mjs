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

console.log(`\n${pass} passed, ${fail} failed（匿名列舉 ${combos} 組）`);
process.exit(fail ? 1 : 0);
