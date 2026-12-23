// test/dd/fx1223_eval_compare.mjs —— 績效評核 fx1223 修正「前後對照」：同一個種子、同一套隨機資料，
// 分別載修正前（預設 origin/main 的 apps-script/platform）與修正後（本 worktree）的 .gs 各跑一次，逐人比分數。
// 規則：分數有差只准出現在這次修的情境，每一筆差異都要對得上一個理由，對不上 → exit 1。
//   x5        正職 ×1.2 的 .x5 浮點少進 0.1（修正後多 0.1）
//   clamp0    主管減分把總分扣成負數 → 修正後封在 0
//   promoted  互評時是計時、之後升正職 → 修正後照受評當時（計時）算
//   postpub   公布後店長再改分 → 修正後被擋（分數維持公布時的值）
//   anonSM    扣掉店長後評分同事少於 2 位 → 修正後店長看不到由星等算出的分數（人資看的不變）
//   anonSplit 評我的同事只有 1 位 → 修正後本人只拿實際分數／等第／時薪，不拆態度／表現（實際分數不變）
// 另外印「動作結果」差異：公布後改分、舊季打分、公布後補打沒評完的 KPI、填寫期間定稿、離職後重新定稿、調店者定稿列數。
// 跑法：node test/dd/fx1223_eval_compare.mjs [種子數，預設 30]（EV_BASE_REF 改對照版本；E2E_SEED 起始種子）
// 全部假名、vm 假後端，不碰任何正式資料。
'use strict';

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SELF = fileURLToPath(import.meta.url);
const ROOT = path.join(path.dirname(SELF), '..', '..');

if (process.argv[2] === '--worker') {
  await worker(Number(process.argv[3]));
} else {
  await parent();
}

// ─────────────────────────────────────────────────────────────
async function worker(seed) {
  const { freshApp, activate, loginAs, post, makeRng, makeNamer } = await import('./hr_lib.mjs');
  const rng = makeRng(seed);
  const app = freshApp(); const sb = app.sb;
  let today = '2026-12-20'; sb.evToday_ = () => today;
  const name = makeNamer(rng);
  const people = [];
  const add = (o) => { const p = Object.assign({ dept: '', name: name() }, o); p.emp = activate(app, p.name, { brand: p.brand, unit: p.unit, dept: p.dept, title: p.title }); people.push(p); return p; };
  const U = [['mzt-gf', 'mzt'], ['mzt-js', 'mzt'], ['mala-gf', 'mala']];
  const unitP = {};
  U.forEach(([u, b]) => {
    unitP[u] = [add({ brand: b, unit: u, title: 'sm' })];
    for (let i = 0, n = rng.int(0, 2); i < n; i++) unitP[u].push(add({ brand: b, unit: u, title: 'ft' }));
    for (let i = 0, n = rng.int(1, 5); i < n; i++) unitP[u].push(add({ brand: b, unit: u, title: 'pt' }));
  });
  const osv = add({ brand: 'mzt', unit: 'mzt-hq', title: 'osv' });
  const hm = add({ brand: 'dzy', unit: 'dzy-hq', dept: 'hr', title: 'hm' });
  const hs = add({ brand: 'dzy', unit: 'dzy-hq', dept: 'hr', title: 'hs' });
  post(sb, 'permInit', {}, app.admin); app.props.PERMS_ON = '1';
  post(sb, 'evSetup', {}, app.admin);
  const toks = {}; const tok = (p) => toks[p.emp] || (toks[p.emp] = loginAs(app, p.emp));
  const call = (p, a, pl) => post(sb, a, pl || {}, tok(p));
  const LV = ['五', '四', '三', '二', '一'];
  const bankN = {}, tplLocal = {};
  ['mzt', 'mala'].forEach((b) => {
    tplLocal[b] = {};
    bankN[b] = { pt_att: rng.int(3, 7), pt_perf: rng.int(4, 12), ft_att: rng.int(3, 6) };
    Object.keys(bankN[b]).forEach((set) => call(hm, 'evBankSave', { brand: b, set, items: Array.from({ length: bankN[b][set] }, (_, i) => ({ key: 'k' + i, label: set + i, levels: LV })) }));
    ['ft', 'sm'].forEach((t) => {
      const w = rng.pick([[1, 69], [3, 7, 13, 17, 30], [5, 10, 20, 35], [9, 11, 12, 8, 30], [70]]);
      tplLocal[b][t] = w.map((x, i) => ({ key: 'q' + i, type: i % 2 ? '執行力' : '技能', label: 'K' + i, weight: x }));
      call(hm, 'evTplSave', { brand: b, title: t, items: tplLocal[b][t] });
    });
  });
  const kindOf = (p) => (p.title === 'pt' ? 'pt' : 'ft');
  const nAtt = (p) => (kindOf(p) === 'pt' ? bankN[p.brand].pt_att : bankN[p.brand].ft_att);
  const st = (n) => Array.from({ length: n }, () => rng.int(1, 5));
  const raters = {};   // ratee emp → [rater emp]
  // 1/3 填寫：每人評同店隨機一部分同事、隨機自評
  today = '2027-01-03';
  const evalP = people.filter((p) => unitP[p.unit]);
  evalP.forEach((p) => {
    const mates = unitP[p.unit].filter((x) => x !== p);
    if (mates.length && rng.chance(0.85)) {
      let tg = mates.filter(() => rng.chance(0.75)); if (!tg.length) tg = [rng.pick(mates)];
      const r = call(p, 'evPeerSubmit', { ratings: tg.map((t) => ({ ratee: t.emp, att: st(nAtt(t)), perf: kindOf(t) === 'pt' ? st(bankN[t.brand].pt_perf) : [] })) });
      if (r.ok) tg.forEach((t) => { (raters[t.emp] = raters[t.emp] || []).push(p.emp); });
    }
    if (rng.chance(0.8)) call(p, 'evSelfSubmit', { att: st(nAtt(p)), perf: kindOf(p) === 'pt' ? st(bankN[p.brand].pt_perf) : [] });
  });
  // 1/6：隨機一位計時升正職（互評時是計時）
  const tags = {}; const tag = (p, t) => { (tags[p.emp] = tags[p.emp] || []).push(t); };
  const pts = evalP.filter((p) => p.title === 'pt' && (raters[p.emp] || []).length);
  if (pts.length && rng.chance(0.6)) {
    const x = rng.pick(pts);
    app.sheets.staff._data.find((r) => r[sb.STF_COL.emp_no] === x.emp)[sb.STF_COL.title] = 'ft';
    x.title = 'ft'; tag(x, 'promoted');
  }
  // 1/8（公布前）：主管打 KPI、加減分（含 0.1 單位、偶爾大負數）
  today = '2027-01-08';
  const bossOf = (p) => (p.title === 'sm' ? (p.brand === 'mzt' ? osv : null) : unitP[p.unit][0]);
  evalP.forEach((p) => {
    const boss = bossOf(p); if (!boss) return;
    const pl = { emp: p.emp, quarter: '2026-Q4' };
    if (p.title !== 'pt') {
      // 亂數只看本地資料（不看後端回應），兩個版本抽到的才會一樣
      if (rng.chance(0.85)) { pl.kpi = {}; tplLocal[p.brand][p.title === 'sm' ? 'sm' : 'ft'].forEach((it) => { pl.kpi[it.key] = { sel: it.type === '執行力' ? rng.pick(['完成', '未完成']) : rng.pick(['A', 'B', 'C', 'D']) }; }); }
    }
    if (rng.chance(0.6)) { pl.adj_att = rng.pick([0, 1, -1, 0.5, -0.5, 0.2, -0.2, 0.3, 2, -3, -60, -100, 40]); pl.adj_perf = rng.pick([0, 0, 1, -0.1, 0.5, -2, -60, 5]); }
    if (Object.keys(pl).length > 2) call(boss, 'evSupSave', pl);
  });
  // 1/12 公布：人資（全看）、店長、本人
  today = '2027-01-12';
  const pick = (r) => (r ? { kind: r.kind, total: r.total, grade: r.grade, wageIdx: r.wageIdx, attitude: r.attitude, performance: r.performance, scoresHidden: !!r.scoresHidden, splitHidden: !!r.splitHidden } : null);
  const snap = () => {
    const o = {};
    U.forEach(([u]) => { const res = call(hs, 'evUnitResults', { unit: u, quarter: '2026-Q4' }); (res.data ? res.data.rows : []).forEach((x) => { o[x.emp] = Object.assign(pick(x.result) || {}, { kindRow: x.kind }); }); });
    return o;
  };
  const hr1 = snap();
  const smView = {}, mine = {};
  U.forEach(([u]) => {
    const sm = unitP[u][0];
    unitP[u].filter((x) => x !== sm).forEach((t) => { const d = call(sm, 'evPersonDetail', { emp: t.emp, quarter: '2026-Q4' }); smView[t.emp] = d.ok ? pick(d.data.result) : null; });
  });
  evalP.forEach((p) => { const r = call(p, 'evMyScores'); mine[p.emp] = r.ok ? pick(r.data.quarters.find((q) => q.quarter === '2026-Q4')) : null; });
  // 1/20 公布後：店長再改隨機幾位的加減分
  today = '2027-01-20';
  const acts = [];
  evalP.filter((p) => p.title === 'pt' && rng.chance(0.35)).forEach((p) => {
    const r = call(unitP[p.unit][0], 'evSupSave', { emp: p.emp, quarter: '2026-Q4', adj_att: -5 });
    acts.push(['公布後改分', p.emp, r.ok ? 'ok' : r.error]); if (r.ok) tag(p, 'postpub-ok'); else tag(p, 'postpub');
  });
  { const p = evalP.find((x) => x.title === 'pt'); if (p) { const r = call(unitP[p.unit][0], 'evSupSave', { emp: p.emp, quarter: '2025-Q1', adj_att: 3 }); acts.push(['沒評分的舊季打分', p.emp, r.ok ? 'ok' : r.error]); } }
  const hr2 = snap();
  // 公布後補打 KPI：正職 KPI 沒評完（定稿會略過）的人，公布後仍可補打（驗收 #6：修正前後都要 ok）
  evalP.filter((p) => p.title === 'ft' && hr1[p.emp] && hr1[p.emp].performance === null && hr1[p.emp].kindRow === 'ft').forEach((p) => {
    const kpi = {}; tplLocal[p.brand].ft.forEach((it) => { kpi[it.key] = { sel: it.type === '執行力' ? '完成' : 'B' }; });
    const r = call(unitP[p.unit][0], 'evSupSave', { emp: p.emp, quarter: '2026-Q4', kpi });
    acts.push(['公布後補打沒評完的 KPI', p.emp, r.ok ? 'ok' : r.error]);
  });
  // 離職後重新定稿（第一店）
  const [u0] = U[0];
  const f1 = call(hm, 'evFinalize', { unit: u0, quarter: '2026-Q4' });
  const leaver = unitP[u0].find((p) => p.title !== 'sm' && hr1[p.emp] && hr1[p.emp].total !== undefined && hr1[p.emp].total !== null && !(p.title !== 'pt' && hr1[p.emp].performance === null));
  let leaverRows = null;
  if (leaver && f1.ok) {
    post(sb, 'staffSetActive', { emp_no: leaver.emp, active: false }, app.admin);
    call(hm, 'evFinalize', { unit: u0, quarter: '2026-Q4' });
    leaverRows = app.sheets.ev_final._data.filter((r) => r[2] === leaver.emp).length;
    acts.push(['離職後重新定稿：他的定稿列', leaver.emp, String(leaverRows)]);
  }
  // 調店：第一店有定稿列的人調到第二店 → 第一店重新定稿、第二店定稿 → 同季他有幾列（驗收 #2）
  const mover = unitP[u0].find((p) => p !== leaver && p.title !== 'sm' && app.sheets.ev_final._data.some((r) => r[2] === p.emp && r[0] === '2026-Q4'));
  if (mover) {
    app.sheets.staff._data.find((r) => r[sb.STF_COL.emp_no] === mover.emp)[sb.STF_COL.unit] = U[1][0];
    call(hm, 'evFinalize', { unit: u0, quarter: '2026-Q4' });
    call(hm, 'evFinalize', { unit: U[1][0], quarter: '2026-Q4' });
    const mv = app.sheets.ev_final._data.filter((r) => r[2] === mover.emp && r[0] === '2026-Q4').map((r) => (r[1] === u0 ? '原店' : '新店'));
    acts.push(['調店後兩店都定稿：他的定稿列', mover.emp, mv.length + ' 列（' + (mv.join('、') || '無') + '）']);
  }
  // 填寫期間定稿（另一店，1/4）
  today = '2027-01-04';
  const fw = call(hm, 'evFinalize', { unit: U[2][0], quarter: '2026-Q4' });
  acts.push(['填寫期間定稿', U[2][0], fw.ok ? 'ok' : fw.error]);
  const rat = {}; Object.keys(raters).forEach((k) => { rat[k] = raters[k]; });
  const smOf = {}; evalP.forEach((p) => { smOf[p.emp] = unitP[p.unit][0].emp; });
  process.stdout.write('\n@@JSON ' + JSON.stringify({ hr1, hr2, smView, mine, acts, tags, raters: rat, smOf, kinds: Object.fromEntries(evalP.map((p) => [p.emp, p.title])) }) + '\n');
}

// ─────────────────────────────────────────────────────────────
async function parent() {
  const N = Number(process.argv[2] || 30);
  const start = Number(process.env.E2E_SEED || 20261223);
  const ref = process.env.EV_BASE_REF || 'origin/main';
  const tmp = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'fx1223-base-'));
  const files = execFileSync('git', ['-C', ROOT, 'ls-tree', '--name-only', ref, 'apps-script/platform/'], { encoding: 'utf8' }).trim().split('\n');
  files.filter((f) => f.endsWith('.gs')).forEach((f) => fs.writeFileSync(path.join(tmp, path.basename(f)), execFileSync('git', ['-C', ROOT, 'show', ref + ':' + f])));
  const run = (dir, seed) => {
    const out = execFileSync(process.execPath, [SELF, '--worker', String(seed)], { encoding: 'utf8', env: Object.assign({}, process.env, dir ? { HR_GS_DIR: dir } : { HR_GS_DIR: '' }), maxBuffer: 64 << 20 });
    const line = out.split('\n').find((l) => l.startsWith('@@JSON '));
    if (!line) throw new Error('worker 沒有輸出 ' + seed);
    return JSON.parse(line.slice(7));
  };
  const near = (a, b) => (a === null || a === undefined || b === null || b === undefined) ? (a ?? null) === (b ?? null) : Math.abs(a - b) < 1e-9;
  const count = {}; const lines = []; const bad = []; const actDiff = {};
  let persons = 0;
  for (let i = 0; i < N; i++) {
    const seed = start + i;
    const A = run(tmp, seed), B = run('', seed);
    const reason = (r, emp, detail) => { count[r] = (count[r] || 0) + 1; if (lines.length < 60) lines.push(`seed ${seed} ${emp} ${r}：${detail}`); };
    Object.keys(B.hr1).forEach((emp) => {
      persons++;
      const a = A.hr1[emp] || {}, b = B.hr1[emp] || {};
      const tg = B.tags[emp] || [];
      const totDiff = !near(a.total, b.total), kindDiff = a.kindRow !== b.kindRow;
      if (totDiff || kindDiff || a.grade !== b.grade || a.wageIdx !== b.wageIdx || !near(a.attitude, b.attitude) || !near(a.performance, b.performance)) {
        if (tg.includes('promoted')) reason('promoted', emp, `kind ${a.kindRow}→${b.kindRow} 總分 ${a.total}→${b.total}`);
        else if (totDiff && a.total < 0 && b.total === 0) reason('clamp0', emp, `總分 ${a.total}→0`);
        else if (totDiff && B.kinds[emp] !== 'pt' && Math.abs(b.total - a.total - 0.1) < 1e-9 && near(a.attitude, b.attitude)) reason('x5', emp, `總分 ${a.total}→${b.total}${a.grade !== b.grade ? `（等第 ${a.grade}→${b.grade}）` : ''}${a.wageIdx !== b.wageIdx ? `（時薪格 ${a.wageIdx}→${b.wageIdx}）` : ''}`);
        else bad.push(`seed ${seed} ${emp} 人資看到的分數有差但對不上理由：${JSON.stringify(a)} → ${JSON.stringify(b)}`);
      }
      // 公布後（1/20）
      const a2 = A.hr2[emp] || {}, b2 = B.hr2[emp] || {};
      if (!near(a2.total, b2.total)) {
        if (totDiff && near(a.total, a2.total) && near(b.total, b2.total)) { /* 同 1/12 的差異，上面已記 */ }
        else if (tg.includes('postpub') && near(b.total, b2.total)) reason('postpub', emp, `修正前 ${a.total}→${a2.total}（公布後被改）；修正後維持 ${b2.total}`);
        else bad.push(`seed ${seed} ${emp} 公布後分數有差但對不上理由：${a2.total} → ${b2.total} tags=${tg}`);
      }
      // 店長看
      if (emp in B.smView) {
        const sa = A.smView[emp], sbv = B.smView[emp];
        if (sa && sbv && (!!sa.scoresHidden !== !!sbv.scoresHidden || !near(sa.total, sbv.total))) {
          const r = B.raters[emp] || []; const rated = r.includes(B.smOf[emp]);
          if (sbv.scoresHidden && r.length - (rated ? 1 : 0) < 2) reason('anonSM', emp, `店長看總分 ${sa.total}→不顯示（扣掉店長 ${r.length - (rated ? 1 : 0)} 位；人資看 ${b.total}）`);
          else if (near(sa.total, a.total) && near(sbv.total, b.total)) { /* 跟人資看的一樣的差異（x5 等） */ }
          else bad.push(`seed ${seed} ${emp} 店長看到的有差但對不上理由：${JSON.stringify(sa)} → ${JSON.stringify(sbv)}`);
        }
      }
      // 本人看
      const ma = A.mine[emp], mb = B.mine[emp];
      const selfHid = !!(mb && mb.scoresHidden);
      if (ma && mb && (!!mb.splitHidden !== !!ma.splitHidden || !!mb.scoresHidden !== !!ma.scoresHidden || !near(ma.attitude, mb.attitude) || !near(ma.total, mb.total))) {
        if (!selfHid && mb.splitHidden && (B.raters[emp] || []).length === 1 && near(mb.total, b.total) && near(ma.total, a.total)) reason('anonSplit', emp, `本人看態度 ${ma.attitude}→不拆，實際分數 ${ma.total}→${mb.total}（人資看 ${b.total}）`);
        else if (near(ma.total, a.total) && near(mb.total, b.total) && !!ma.scoresHidden === !!mb.scoresHidden) { /* 跟人資看的差異一樣（clamp0、x5 等），上面已記 */ }
        else if (tg.includes('promoted')) { /* 已記 */ }
        else bad.push(`seed ${seed} ${emp} 本人看到的有差但對不上理由：${JSON.stringify(ma)} → ${JSON.stringify(mb)}`);
      }
      if (ma && mb && !selfHid && !near(ma.total, mb.total) && !totDiff && !tg.includes('promoted')) bad.push(`seed ${seed} ${emp} 本人實際分數有差但人資看的沒差：${ma.total} → ${mb.total}`);
    });
    const ka = A.acts.map((x) => x.join('|')), kb = B.acts.map((x) => x.join('|'));
    // 用「動作＋人」對齊（兩版資料可能讓某個動作只在一邊發生，例如升職者修正前算正職、修正後算計時）
    const aBy = {}; A.acts.forEach((y) => { aBy[y[0] + '|' + y[1]] = y; });
    B.acts.forEach((x) => { const y = aBy[x[0] + '|' + x[1]]; const k = x[0] + '：' + (y ? y[2] : '（修正前沒有這個動作）') + ' → ' + x[2]; actDiff[k] = (actDiff[k] || 0) + 1; });
    void ka; void kb;
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`修正前（${ref}）vs 修正後（工作目錄），種子 ${start}～${start + N - 1}，共比對 ${persons} 人次\n`);
  console.log('分數差異（依理由）：' + (Object.keys(count).length ? Object.entries(count).map(([k, v]) => k + ' ' + v).join('、') : '無'));
  lines.forEach((l) => console.log('  ' + l));
  console.log('\n動作結果（修正前 → 修正後：次數）：');
  Object.entries(actDiff).sort().forEach(([k, v]) => console.log('  ' + k + '：' + v));
  if (bad.length) { console.log('\n對不上理由的差異 ' + bad.length + ' 筆：'); bad.slice(0, 20).forEach((l) => console.log('  ' + l)); process.exit(1); }
  console.log('\n全部差異都對得上這次修的情境。');
}
