// test/dd/fv1223_eval_gaps.mjs —— 績效評核：補既有 hr_calc.mjs 沒蓋到的缺口（2026-12-23 全系統驗證）。
// 真的 apps-script/platform .gs 載進 vm（hr_lib.mjs），資料每次種子重抽；預期值本檔照規格用「整數有理數」自己算，
// 不呼叫系統計分函式、也不走系統同一條浮點路徑（hr_calc.mjs 的預期值用同一條 Math.round 浮點路徑，.x5 邊界驗不到）。
//   A 時間閘門：2026-12-25～2028-04-15 每一天的季度／填寫窗／公布（含閏年），以及邊界日實際送出被收或被擋
//   B 新人考核：兩年每一個到職日 × 多個「今天」的狀態與滿月日（含 1/29～1/31、閏年 2 月、保險絲前後一天）
//   C 整套互評帶入：有人沒送、有人只評一部分、自評＋留言（匿名／具名）、KPI（含非 5 倍數比重）、± 調整（含 0.5、負分、破百）
//     → 每人總分用精確四捨五入比對；連按兩次；誰看得到誰（店長／督導／人資／一般同仁 × 每一位同仁）
//   D 定稿：未評完正職被略過、定稿值＝定稿當下、定稿後主管改不動、解除定稿回到即時值
//   探針 1～10：2026-12-23 對抗性驗證找到的現象；fx1223 修正後改成斷言修正後的行為（8 號時薪空隙仍只印現況，規格疑問）。
// 跑法：node test/dd/fv1223_eval_gaps.mjs（E2E_SEED=123 重現）。全部假名、不碰任何正式後端。
'use strict';

import { freshApp, activate, loginAs, post, setHireDate, seedFromEnv, makeRng, makeNamer } from './hr_lib.mjs';

const seed = seedFromEnv();
console.log('SEED ' + seed + '（重現：E2E_SEED=' + seed + ' node test/dd/fv1223_eval_gaps.mjs）');
const rng = makeRng(seed);
let passed = 0, failed = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond && /^探針/.test(label)) console.log('PASS: ' + label);
  if (cond) { passed++; return true; }
  failed++; fails.push(label);
  console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra).slice(0, 500) : ''));
  return false;
}
const J = (x) => JSON.stringify(x);
const p2 = (n) => (n < 10 ? '0' : '') + n;

// ─────────────────────────────────────────────────────────────
// 規格（本檔自己寫的獨立版本）
// ─────────────────────────────────────────────────────────────
// 季度：1～3 月填去年 Q4、4～6→Q1、7～9→Q2、10～12→Q3；每季第一個月 1～5 號可填；本季 10 號起公布
function specGate(y, m, d) {
  const quarter = m <= 3 ? (y - 1) + '-Q4' : m <= 6 ? y + '-Q1' : m <= 9 ? y + '-Q2' : y + '-Q3';
  const first = m === 1 || m === 4 || m === 7 || m === 10;
  return { quarter, windowOpen: first && d <= 5, resultVisible: !(first && d < 10) };
}
const dim = (y, m) => [31, (y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
// 用「公元日序」自己算日期差（不用 Date）
function dayNo(y, m, d) { let n = d; for (let i = 1; i < m; i++) n += dim(y, i); const yy = y - 1; return n + yy * 365 + Math.floor(yy / 4) - Math.floor(yy / 100) + Math.floor(yy / 400); }
// 新人：到職滿一個月＝下個月同一日（沒有那一日取月底）；到職日早於保險絲日不觸發；到期後超過 7 天標逾期
function specNewbie(hy, hm, hd, ty, tm, td, done, since) {
  if (dayNo(hy, hm, hd) < dayNo(since[0], since[1], since[2])) return { state: 'none' };
  const dy = hm === 12 ? hy + 1 : hy, dm = hm === 12 ? 1 : hm + 1, dd = Math.min(hd, dim(dy, dm));
  const dueOn = dy + '-' + p2(dm) + '-' + p2(dd);
  if (done) return { state: 'done', dueOn };
  const diff = dayNo(ty, tm, td) - dayNo(dy, dm, dd);
  if (diff < 0) return { state: 'waiting', dueOn, daysLeft: -diff };
  return { state: 'due', dueOn, overdueDays: diff, late: diff > 7 };
}
// 精確四捨五入到小數一位（.5 一律進位，同規格「四捨五入」）：回「十分位整數」
const r1x = (num, den) => Math.floor((20 * num + den) / (2 * den));
const gradeOf = (total) => (total >= 85 ? 'A' : total >= 75 ? 'B' : total >= 65 ? 'C' : 'D');            // 預設等第表
const wageIdxOf = (t) => (t >= 96 ? 0 : t >= 91 ? 1 : t >= 86 ? 2 : t >= 81 ? 3 : t >= 76 ? 4 : t >= 71 ? 5 : t >= 66 ? 6 : 7);   // 預設時薪級距（下限門檻）
const sum = (a) => a.reduce((s, v) => s + v, 0);

// ─────────────────────────────────────────────────────────────
// 世界
// ─────────────────────────────────────────────────────────────
const app = freshApp();
const sb = app.sb;
const name = makeNamer(rng);
const people = [];
function add(o) {
  const p = Object.assign({ dept: '', name: name() }, o);
  p.emp = activate(app, p.name, { brand: p.brand, unit: p.unit, dept: p.dept, title: p.title });
  p.kind = p.title === 'pt' ? 'pt' : 'ft';
  people.push(p);
  return p;
}
let today = '2026-12-20';
sb.evToday_ = () => today;
const toks = {};
const tok = (p) => toks[p.emp] || (toks[p.emp] = loginAs(app, p.emp));
const call = (p, action, payload) => post(sb, action, payload || {}, p === 'admin' ? app.admin : tok(p));

// A 店（大）：店長＋正職 1～2＋計時 2～6；B 店（兩人店）：店長＋計時；C 店（小辛辣三人店）；D 店（一悟，探針用）
const U = {
  A: { unit: 'mzt-gf', brand: 'mzt' }, B: { unit: 'mzt-js', brand: 'mzt' }, C: { unit: 'mala-gf', brand: 'mala' }
};
const unitPeople = { A: [], B: [], C: [] };
const mk = (k, title) => { const p = add({ brand: U[k].brand, unit: U[k].unit, title }); p.u = k; unitPeople[k].push(p); return p; };
const smA = mk('A', 'sm'); for (let i = 0, n = rng.int(1, 2); i < n; i++) mk('A', 'ft'); for (let i = 0, n = rng.int(2, 6); i < n; i++) mk('A', 'pt');
const smB = mk('B', 'sm'); const ptB = mk('B', 'pt');
const smC = mk('C', 'sm'); const ptC1 = mk('C', 'pt'); const ptC2 = mk('C', 'pt');
const osv = add({ brand: 'mzt', unit: 'mzt-hq', title: 'osv' });
const hm = add({ brand: 'dzy', unit: 'dzy-hq', dept: 'hr', title: 'hm' });
const hs = add({ brand: 'dzy', unit: 'dzy-hq', dept: 'hr', title: 'hs' });
const itGuy = add({ brand: 'dzy', unit: 'dzy-hq', dept: 'it', title: 'hs' });
post(sb, 'permInit', {}, app.admin);
app.props.PERMS_ON = '1';
const must = (r, what) => { if (!r || !r.ok) throw new Error(what + ' 失敗：' + J(r).slice(0, 300)); return r; };
must(call('admin', 'evSetup'), 'evSetup');

// 題庫（題數隨機）、KPI 範本（比重含非 5 倍數，合計 70）
const LV = ['五', '四', '三', '二', '一'];
const bankN = {};
['mzt', 'mala', 'yiwu'].forEach((b) => {
  bankN[b] = { pt_att: rng.int(3, 8), pt_perf: rng.int(5, 14), ft_att: rng.int(3, 6) };
  Object.keys(bankN[b]).forEach((set) => must(call(hm, 'evBankSave', { brand: b, set, items: Array.from({ length: bankN[b][set] }, (_, i) => ({ key: set.replace('_', '') + (i + 1), label: `${b}-${set}-題${i + 1}`, levels: LV })) }), 'evBankSave'));
});
function mkTpl() {
  const w = rng.pick([[7, 13, 20, 5, 5, 5, 5, 5, 5], [3, 17, 10, 15, 5, 10, 10], [5, 10, 20, 5, 5, 5, 5, 5, 5, 5], [9, 11, 12, 8, 30]]);
  return w.map((x, i) => ({ key: 'k' + (i + 1), type: i < Math.ceil(w.length / 2) ? '技能' : '執行力', label: 'KPI' + (i + 1), target: '目標' + i, a: 'a', b: 'b', c: 'c', d: 'd', weight: x }));
}
const tpl = {};
['mzt', 'mala', 'yiwu'].forEach((b) => { tpl[b] = { ft: mkTpl(), sm: mkTpl() }; Object.keys(tpl[b]).forEach((t) => { const r = must(call(hm, 'evTplSave', { brand: b, title: t, items: tpl[b][t] }), 'evTplSave'); if (r.data.total !== 70) throw new Error('範本合計不是 70'); }); });

// ============================================================
// A. 時間閘門：每一天
// ============================================================
{
  let bad = [], days = 0, boundary = 0;
  const probe = ptC1;
  for (let dn = dayNo(2026, 12, 25); dn <= dayNo(2028, 4, 15); dn++) {
    // 日序 → 年月日
    let y = 2026, m = 12, d = 25 + (dn - dayNo(2026, 12, 25));
    while (d > dim(y, m)) { d -= dim(y, m); m++; if (m > 12) { m = 1; y++; } }
    today = y + '-' + p2(m) + '-' + p2(d);
    const g = specGate(y, m, d);
    const r = call(probe, 'evMe');
    days++;
    if (!(r.ok && r.data.quarter === g.quarter && r.data.windowOpen === g.windowOpen && r.data.resultVisible === g.resultVisible)) bad.push([today, g, r.data && { q: r.data.quarter, w: r.data.windowOpen, v: r.data.resultVisible }]);
    // 邊界日（每季第一個月 1、5、6 號與前一天）：實際送出是不是照窗收／擋。故意送「題數不對」的內容，窗開→bad_request、窗關→window_closed，兩者都不寫資料
    if ((m - 1) % 3 === 0 && (d === 1 || d === 5 || d === 6) || d === dim(y, m)) {
      boundary++;
      const e1 = call(probe, 'evSelfSubmit', { att: [], perf: [] }).error;
      const e2 = call(probe, 'evPeerSubmit', { ratings: [{ ratee: ptC2.emp, att: [], perf: [] }] }).error;
      const want = g.windowOpen ? 'bad_request' : 'window_closed';
      if (e1 !== want || e2 !== want) bad.push([today, 'submit', e1, e2, want]);
      const e3 = call(hm, 'evBankSave', { brand: 'yiwu', set: 'pt_att', items: [] }).error;   // 窗開時連格式都不看就擋
      if (e3 !== (g.windowOpen ? 'window_closed' : 'bad_request')) bad.push([today, 'bankSave', e3]);
    }
  }
  ok(bad.length === 0, `A ${days} 天（2026-12-25～2028-04-15）季度／填寫窗／公布逐日＝規格；${boundary} 個邊界日實際送出照窗收擋`, bad.slice(0, 5));
  ok(app.sheets.ev_peer._data.length === 1 && app.sheets.ev_self._data.length === 1, 'A 掃描過程沒有寫入任何評分列');
}

// ============================================================
// B. 新人考核：每一個到職日
// ============================================================
{
  const since = [2026, 11, 20];
  let n = 0; const bad = [];
  ok(sb.EV_NEWBIE_SINCE === '2026-11-20', 'B 保險絲日＝2026-11-20（規格：上線前一個月）', sb.EV_NEWBIE_SINCE);
  for (let dn = dayNo(2026, 10, 1); dn <= dayNo(2028, 3, 31); dn++) {
    let y = 2026, m = 10, d = 1 + (dn - dayNo(2026, 10, 1));
    while (d > dim(y, m)) { d -= dim(y, m); m++; if (m > 12) { m = 1; y++; } }
    const hire = y + '-' + p2(m) + '-' + p2(d);
    // 今天：滿月日前一天、當天、+7、+8、隨機一天
    const dy = m === 12 ? y + 1 : y, dm = m === 12 ? 1 : m + 1, dd = Math.min(d, dim(dy, dm));
    const base = dayNo(dy, dm, dd);
    [-1, 0, 7, 8, rng.int(-40, 60)].forEach((off) => {
      let ty = dy, tm = dm, td = dd + off;
      while (td < 1) { tm--; if (tm < 1) { tm = 12; ty--; } td += dim(ty, tm); }
      while (td > dim(ty, tm)) { td -= dim(ty, tm); tm++; if (tm > 12) { tm = 1; ty++; } }
      if (dayNo(ty, tm, td) !== base + off) throw new Error('測試自己的日期算錯');
      const t = ty + '-' + p2(tm) + '-' + p2(td);
      [false, true].forEach((done) => {
        const want = specNewbie(y, m, d, ty, tm, td, done, since);
        const got = sb.evNewbieStatus_(hire, t, done, sb.EV_NEWBIE_SINCE);
        n++;
        const same = got.state === want.state && (want.state === 'none' || got.dueOn === want.dueOn) &&
          (want.state !== 'waiting' || got.daysLeft === want.daysLeft) && (want.state !== 'due' || (got.overdueDays === want.overdueDays && got.late === want.late));
        if (!same) bad.push([hire, t, done, want, got]);
      });
    });
  }
  ok(bad.length === 0, `B 新人考核狀態 ${n} 組（到職日 2026-10-01～2028-03-31 每一天 × 5 個今天 × 已考核與否）＝規格`, bad.slice(0, 4));
  // 走 API：到職 1/31 的人，2/27 還沒到期、2/28 到期（非閏年）；店長清單看得到、別店店長看不到
  const nb = ptB;
  setHireDate(app, nb.emp, '2027-01-31');
  today = '2027-02-27';
  const l1 = call(smB, 'evNewbieList').data.list.find((x) => x.emp === nb.emp);
  today = '2027-02-28';
  const l2 = call(smB, 'evNewbieList').data.list.find((x) => x.emp === nb.emp);
  ok(l1 && l1.state === 'waiting' && l1.daysLeft === 1 && l2 && l2.state === 'due' && l2.dueOn === '2027-02-28' && l2.overdueDays === 0, 'B API：1/31 到職 → 2/27 還有 1 天、2/28 到期', [l1, l2]);
  ok(!call(smA, 'evNewbieList').data.list.some((x) => x.emp === nb.emp), 'B API：別店店長的新人清單沒有這個人');
  ok(call(smA, 'evNewbieSubmit', { emp: nb.emp, att: Array(bankN.mzt.pt_att).fill(4), perf: Array(bankN.mzt.pt_perf).fill(4) }).error === 'forbidden', 'B API：別店店長不能考核');
  const attN = Array.from({ length: bankN.mzt.pt_att }, () => rng.int(1, 5)), perfN = Array.from({ length: bankN.mzt.pt_perf }, () => rng.int(1, 5));
  const s1 = call(smB, 'evNewbieSubmit', { emp: nb.emp, att: attN, perf: perfN });
  ok(s1.ok && s1.data.attitude === sum(attN) && s1.data.performance === sum(perfN) && s1.data.total === Math.min(sum(attN) + sum(perfN), 100), 'B API：新人考核分數＝單人直接加總（上限 100）', s1);
  ok(call(smB, 'evNewbieSubmit', { emp: nb.emp, att: attN, perf: perfN }).error === 'duplicate' && app.sheets.ev_newbie._data.length === 2, 'B API：連按兩次只收一筆');
  setHireDate(app, nb.emp, '');
}

// ============================================================
// C. 整套互評帶入（2027-01-03 填 2026-Q4）
// ============================================================
today = '2027-01-03';
const Q = '2026-Q4';
const evalPeople = people.filter((p) => p.u);
const sets = (p) => ({ att: p.kind === 'pt' ? bankN[p.brand].pt_att : bankN[p.brand].ft_att, perf: p.kind === 'pt' ? bankN[p.brand].pt_perf : 0 });
const level = {}; evalPeople.forEach((p) => { level[p.emp] = rng.pick([2, 3, 4, 4, 5, 5]); });
const stars = (center, n) => Array.from({ length: n }, () => Math.max(1, Math.min(5, center + (rng.chance(0.4) ? (rng.chance(0.5) ? -1 : 1) : 0))));
const peerRec = {};   // ratee emp → [{rater, att, perf}]
const selfRec = {};   // emp → {att, perf}
const msgRec = [];    // {from, to, text, anon}
const companyRec = {}; // unit → [text]
const submittedPeer = {}, submittedSelf = {};
evalPeople.forEach((p) => {
  const mates = unitPeople[p.u].filter((x) => x !== p);
  // 互評：15% 整個沒送；送的人評隨機一部分同事（至少一位）
  if (!(rng.chance(0.15) && p.u === 'A')) {            // 小店（B、C）全員都送，探針要用
    let targets = mates.filter(() => rng.chance(0.8));
    if (p.u === 'C' || p.u === 'B') targets = mates;         // 小店全評（探針要用）
    if (!targets.length) targets = [rng.pick(mates)];
    const ratings = targets.map((t) => { const s = sets(t); return { ratee: t.emp, att: stars(level[t.emp], s.att), perf: s.perf ? stars(level[t.emp], s.perf) : undefined }; });
    const r = call(p, 'evPeerSubmit', { ratings });
    ok(r.ok && r.data.count === ratings.length, `C 互評送出 ${p.title}@${p.u}（${ratings.length} 位）`, r);
    // 連按兩次（同一份內容再送一次）
    const before = app.sheets.ev_peer._data.length;
    const r2 = call(p, 'evPeerSubmit', { ratings });
    ok(r2.error === 'duplicate' && app.sheets.ev_peer._data.length === before, `C 互評連按第二次 → duplicate、列數不變 ${p.emp}`, r2);
    ratings.forEach((x) => { (peerRec[x.ratee] = peerRec[x.ratee] || []).push({ rater: p.emp, att: x.att, perf: x.perf || [] }); });
    submittedPeer[p.emp] = true;
  }
  if (!(rng.chance(0.15) && p.u === 'A')) {
    const s = sets(p);
    const att = stars(level[p.emp], s.att), perf = s.perf ? stars(level[p.emp], s.perf) : undefined;
    const peers = mates.filter(() => rng.chance(0.35)).map((t) => ({ to: t.emp, msg: `留言${rng.int(100000, 999999)}給${t.emp}`, anon: rng.chance(0.5) ? true : (rng.chance(0.5) ? false : undefined) }));
    const company = rng.chance(0.5) ? `給公司${rng.int(100000, 999999)}` : '';
    const note = rng.chance(0.5) ? `給自己${rng.int(100000, 999999)}` : '';
    const r = call(p, 'evSelfSubmit', { att, perf, note, company, peers });
    ok(r.ok, `C 自評送出 ${p.title}@${p.u}`, r);
    const before = [app.sheets.ev_self._data.length, app.sheets.ev_msg._data.length];
    const r2 = call(p, 'evSelfSubmit', { att, perf, note, company, peers });
    ok(r2.error === 'duplicate' && J(before) === J([app.sheets.ev_self._data.length, app.sheets.ev_msg._data.length]), `C 自評連按第二次 → duplicate、自評與留言列數都不變 ${p.emp}`, r2);
    selfRec[p.emp] = { att, perf: perf || [] };
    peers.forEach((m) => msgRec.push({ from: p, to: m.to, text: m.msg, anon: m.anon !== false }));   // 規格：預設匿名，只有明確取消才具名
    if (company) (companyRec[p.u] = companyRec[p.u] || []).push(company);
    if (note) msgRec.push({ from: p, to: p.emp, text: note, self: true });
    submittedSelf[p.emp] = true;
  }
});

// 主管打分（1/8：填寫窗已關、10 號公布前；公布後不能改分，fx1223 #2）：正職 KPI（80% 評完）、± 調整（整數或 .5，偶爾大到破百或變負）
today = '2027-01-08';
const supRec = {};   // emp → {kpi, adjAtt, adjPerf}
const adjPick = () => rng.pick([0, 0, 0, 1, -1, 2, -3, 0.5, -0.5, 5, 40, -60]);
evalPeople.forEach((p) => {
  const boss = p.title === 'sm' ? osv : (p.u === 'A' ? smA : p.u === 'B' ? smB : smC);
  if (p.title === 'sm' && p.brand !== 'mzt') return;       // 小辛辣店長：這個世界沒有小辛辣督導 → 沒人打
  const payload = { emp: p.emp, quarter: Q };
  const rec = { kpi: null, adjAtt: 0, adjPerf: 0 };
  if (p.kind === 'ft' && rng.chance(0.8) && p !== unitPeople.A.find((x) => x.title === 'ft')) {
    const items = tpl[p.brand][p.title === 'sm' ? 'sm' : 'ft'];
    rec.kpi = {}; items.forEach((it) => { rec.kpi[it.key] = { sel: it.type === '技能' ? rng.pick(['A', 'A', 'B', 'B', 'C', 'D']) : rng.pick(['完成', '完成', '未完成']), actual: '實際' + rng.int(1, 99) }; });
    if (rng.chance(0.15)) rec.kpi[items[0].key] = { sel: '', actual: '' };   // 有一項沒評 → 表現未計
    payload.kpi = rec.kpi;
  }
  if (p === unitPeople.A.find((x) => x.title === 'ft')) {
    // 固定一位：KPI 有一項沒評（表現未計）＋兩個方向都有調整 → 規格：表現未計時表現方向的調整不算
    const items = tpl[p.brand].ft;
    rec.kpi = {}; items.forEach((it, i) => { rec.kpi[it.key] = i === 0 ? { sel: '', actual: '' } : { sel: it.type === '技能' ? 'A' : '完成', actual: '' }; });
    payload.kpi = rec.kpi; rec.adjAtt = 2; rec.adjPerf = 3; payload.adj_att = 2; payload.adj_perf = 3;
  } else
if (rng.chance(0.6)) { rec.adjAtt = adjPick(); rec.adjPerf = adjPick(); payload.adj_att = rec.adjAtt; payload.adj_perf = rec.adjPerf; payload.adj_reason = '原因' + rng.int(1, 999); }
  if (rng.chance(0.4)) payload.feedback = '回饋' + rng.int(1000, 9999);
  if (Object.keys(payload).length === 2) return;
  const r = call(boss, 'evSupSave', payload);
  ok(r.ok, `C 主管打分 ${boss.title}→${p.title}@${p.u}`, r);
  supRec[p.emp] = rec; rec.feedback = payload.feedback || '';
});
today = '2027-01-12';

// 預期：一人一季
function expectPerson(p) {
  const peers = peerRec[p.emp] || [], self = selfRec[p.emp], sup = supRec[p.emp];
  if (!peers.length && !self && !sup) return null;
  const attL = peers.map((x) => x.att).concat(self ? [self.att] : []);
  const nA = attL.length, SA = sum(attL.map(sum));
  const adjA2 = Math.round(((sup && sup.adjAtt) || 0) * 2), adjP2 = Math.round(((sup && sup.adjPerf) || 0) * 2);   // 以 0.5 為單位的整數
  const e = { attCount: nA, peerCount: peers.length, adjAtt: adjA2 / 2, adjPerf: adjP2 / 2 };
  if (p.kind === 'pt') {
    const perfL = peers.map((x) => x.perf).concat(self ? [self.perf] : []);
    const nP = perfL.length, SP = sum(perfL.map(sum));
    e.perfCount = nP;
    if (!nA) { e.attitude = null; e.total10 = null; e.performance = nP ? SP / nP : null; return e; }
    e.attitude = SA / nA; e.performance = nP ? SP / nP : null;
    // 總分＝SA/nA + SP/nP + 調整（表現未計時不算表現方向的調整）
    if (nP) { e.total10 = r1x(2 * SA * nP + 2 * SP * nA + (adjA2 + adjP2) * nA * nP, 2 * nA * nP); e.sub10 = r1x(SA * nP + SP * nA, nA * nP); }
    else { e.total10 = r1x(2 * SA + adjA2 * nA, 2 * nA); e.sub10 = r1x(SA, nA); }
  } else {
    // 正職：態度＝星等合計平均 ×1.2；表現＝KPI（技能 A100%／B80%／C60%／D40% × 比重，執行力完成拿比重；任一項沒評＝未計）
    let K10 = null;
    if (sup && sup.kpi) {
      const items = tpl[p.brand][p.title === 'sm' ? 'sm' : 'ft'];
      K10 = 0;
      for (const it of items) {
        const s = (sup.kpi[it.key] || {}).sel;
        if (it.type === '執行力') { if (s === '完成') K10 += it.weight * 10; else if (s !== '未完成') { K10 = null; break; } }
        else { const f = { A: 10, B: 8, C: 6, D: 4 }[s]; if (f === undefined) { K10 = null; break; } K10 += it.weight * f; }
      }
    }
    e.perfCount = K10 === null ? 0 : 1;
    e.performance = K10 === null ? null : K10 / 10;
    if (!nA) { e.attitude = null; e.total10 = null; return e; }
    e.attitude = (SA / nA) * 1.2;
    if (K10 !== null) { e.total10 = r1x(12 * SA + K10 * nA + 5 * (adjA2 + adjP2) * nA, 10 * nA); e.sub10 = r1x(12 * SA + K10 * nA, 10 * nA); }
    else { e.total10 = r1x(12 * SA + 5 * adjA2 * nA, 10 * nA); e.sub10 = r1x(12 * SA, 10 * nA); }
  }
  if (e.total10 !== null) e.total10 = Math.max(0, Math.min(e.total10, 1000));   // 實際分數 0～100（fx1223 #3 補下限）
  return e;
}
const near = (a, b) => (a === null || a === undefined) ? (b === null || b === undefined) : (b !== null && b !== undefined && Math.abs(a - b) < 1e-9);
function cmpResult(label, p, got, e, opt) {
  if (!e) return ok(got === null || got === undefined, label + ' 沒有任何評分 → 沒有結果', got);
  if (!ok(!!got, label + ' 有結果', e)) return false;
  // 本人看自己、只有 1 位同事評：只給實際分數／等第／時薪，不拆態度（與計時表現）（fx1223 #9）
  const split = !!(opt && opt.mine && e.peerCount === 1);
  const hid = !!(opt && opt.hidden);
  const wA = split || hid ? null : e.attitude, wP = (split || hid) && p.kind === 'pt' ? null : e.performance;
  ok(near(got.attitude, wA) && near(got.performance, wP) && !!got.splitHidden === split && !!got.scoresHidden === hid, label + ' 態度／表現' + (split ? '（1 位同事：不拆）' : ''), { got: [got.attitude, got.performance, got.splitHidden, got.scoresHidden], want: [wA, wP] });
  ok(got.adjAtt === e.adjAtt && got.adjPerf === e.adjPerf && got.attCount === e.attCount && got.perfCount === e.perfCount, label + ' 調整與份數', { got: [got.adjAtt, got.adjPerf, got.attCount, got.perfCount], want: [e.adjAtt, e.adjPerf, e.attCount, e.perfCount] });
  if (hid) return ok(got.total === null && got.grade === null && got.wageIdx === -1 && got.subtotal === null, label + ' 分數不給（總分、等第、時薪落點）', got);
  const g10 = got.total === null ? null : Math.round(got.total * 10);
  // fx1223 #8 修正後正職 ×1.2 也要跟精確四捨五入一樣（以前 .x5 會少進一位，這裡容許差 1；現在不容許）
  ok(g10 === e.total10, label + ' 總分＝精確四捨五入（含調整、0～100）', { got: got.total, want: e.total10 === null ? null : e.total10 / 10 });
  if (got.total !== null) {
    ok(got.grade === gradeOf(got.total), label + ' 等第對得上總分', { total: got.total, grade: got.grade });
    ok(got.wageIdx === wageIdxOf(got.total), label + ' 時薪級距落點對得上總分', { total: got.total, idx: got.wageIdx });
    ok(got.total <= 100 && got.total >= 0, label + ' 總分在 0～100');
  } else ok(got.grade === null && got.wageIdx === -1, label + ' 沒有總分 → 沒有等第與落點', got);
  return true;
}

// 人資（看全部）逐店逐人比對
Object.keys(U).forEach((k) => {
  const res = call(hs, 'evUnitResults', { unit: U[k].unit, quarter: Q });
  if (!ok(res.ok, `C 人資看 ${k} 店單位結果`, res)) return;
  ok(res.data.rows.length === unitPeople[k].length, `C ${k} 店列出全部 ${unitPeople[k].length} 人`, res.data.rows.length);
  unitPeople[k].forEach((p) => {
    const row = res.data.rows.find((x) => x.emp === p.emp);
    if (!ok(!!row, `C ${k} 店有 ${p.emp}`)) return;
    ok(row.peerDone === !!submittedPeer[p.emp] && row.selfDone === !!submittedSelf[p.emp], `C 填寫進度 ${p.emp}`, { got: [row.peerDone, row.selfDone], want: [!!submittedPeer[p.emp], !!submittedSelf[p.emp]] });
    cmpResult(`C 單位結果 ${p.title}@${k} ${p.emp}`, p, row.result, expectPerson(p));
  });
  const co = (res.data.company || []).slice().sort(), want = (companyRec[k] || []).slice().sort();
  ok(J(co) === J(want), `C ${k} 店「給公司的話」內容逐則相同`, { co, want });
  const blob = J(res.data);
  ok(!/"rater"/.test(blob) && evalPeople.every((p) => !(peerRec[p.emp] || []).some((x) => blob.indexOf(J(x.att)) !== -1 && x.att.length >= 5 && (peerRec[p.emp] || []).length > 1)), `C ${k} 店單位結果裡找不到任何一位評分者的原始星等陣列`);
});

// 每個人看自己的成績：10 號後看得到；留言匿名／具名
evalPeople.forEach((p) => {
  const r = call(p, 'evMyScores');
  if (!ok(r.ok, `C 我的成績 ${p.emp}`, r)) return;
  const e = expectPerson(p);
  const q = r.data.quarters.find((x) => x.quarter === Q);
  cmpResult(`C 我的成績 ${p.title}@${p.u} ${p.emp}`, p, q || null, e, { mine: true });
  if (q && e) {
    const few = e.peerCount < 2;
    ok(few ? (q.attItems === null && q.perfItems === null && q.itemsHidden === true) : Array.isArray(q.attItems), `C 我的成績 ${p.emp} 同事 ${e.peerCount} 位 → ${few ? '不回逐題' : '回逐題平均'}`, { attItems: q.attItems, hidden: q.itemsHidden });
    ok(q.feedback === ((supRec[p.emp] || {}).feedback || ''), `C 我的成績 ${p.emp} 主管回饋`, q.feedback);
    ok(!('adjReason' in q) && J(q).indexOf('原因') === -1, `C 我的成績 ${p.emp} 不含調整原因`);
  }
  const mine = msgRec.filter((m) => m.to === p.emp);
  const got = r.data.messages.map((m) => m.text + '|' + m.from).sort();
  const want = mine.map((m) => m.text + '|' + (m.self || m.anon ? '' : m.from.name)).sort();
  ok(J(got) === J(want), `C 留言 ${p.emp}：內容逐則相同、匿名不帶名字、具名才帶`, { got, want });
  const blob = J(r.data);
  const anonOnly = mine.filter((m) => !m.self && m.anon).map((m) => m.from).filter((f) => !mine.some((m) => !m.self && !m.anon && m.from === f) && f !== p);
  ok(anonOnly.every((f) => blob.indexOf(f.name) === -1 && blob.indexOf(f.emp) === -1), `C 留言 ${p.emp}：匿名發話者的姓名與編號不在整包回應裡`);
  ok(blob.indexOf('給公司') === -1, `C 我的成績 ${p.emp} 看不到給公司的話`);
});

// 誰看得到誰（規格 §2.2）：一般同仁全擋；店長只看自己店（不含自己）；督導看同品牌；人資看全部
{
  const viewers = [
    { who: ptC1, can: () => false, label: '計時同仁' },
    { who: smA, can: (t) => t.u === 'A' && t !== smA, label: 'A 店店長' },
    { who: smB, can: (t) => t.u === 'B' && t !== smB, label: 'B 店店長' },
    { who: smC, can: (t) => t.u === 'C' && t !== smC, label: 'C 店店長' },
    { who: osv, can: (t) => t.brand === 'mzt', label: '墨竹亭督導' },
    { who: hs, can: () => true, label: '人資同仁' },
    { who: itGuy, can: () => false, label: '總部資訊同仁' }
  ];
  let n = 0; const bad = [];
  viewers.forEach((v) => evalPeople.forEach((t) => {
    const r = call(v.who, 'evPersonDetail', { emp: t.emp, quarter: Q });
    n++;
    if (r.ok !== v.can(t)) bad.push([v.label, t.title + '@' + t.u, r.ok, r.error]);
    if (r.ok && /"rater"/.test(J(r.data))) bad.push([v.label, 'rater 欄外洩']);
  }));
  ok(bad.length === 0, `C 誰看得到誰：${n} 組（7 種身分 × 每位同仁）明細可看／被擋＝規格`, bad.slice(0, 6));
  // 店長不能改別店、不能改自己；一般同仁不能改任何人
  ok(call(smA, 'evSupSave', { emp: ptB.emp, quarter: Q, adj_att: 5 }).error === 'forbidden', 'C A 店店長替 B 店同仁加分 → forbidden');
  ok(call(smA, 'evSupSave', { emp: smA.emp, quarter: Q, adj_att: 5 }).error === 'forbidden', 'C 店長替自己加分 → forbidden');
  ok(call(ptC1, 'evSupSave', { emp: ptC2.emp, quarter: Q, adj_att: 5 }).error === 'forbidden', 'C 計時同仁替同事加分 → forbidden');
  ok(call(smA, 'evUnitResults', { unit: U.B.unit, quarter: Q }).error === 'forbidden', 'C A 店店長看 B 店單位結果 → forbidden');
  const ua = call(smA, 'evUnitResults', {});
  ok(ua.ok && J(ua.data.units.map((x) => x.unit)) === J([U.A.unit]) && ua.data.company.length === 0, 'C 店長的單位清單只有自己店、看不到給公司的話', ua.data && ua.data.units);
  ok(call(smA, 'evFinalize', { unit: U.A.unit, quarter: Q }).error === 'forbidden' && call(hs, 'evFinalize', { unit: U.A.unit, quarter: Q }).error === 'forbidden', 'C 店長、人資同仁（非總監）不能定稿');
}

// 公布前（1/7）：我的成績沒有本季、主管回饋也不出現；留言照樣看得到
{
  today = '2027-01-07';
  let bad = 0;
  evalPeople.forEach((p) => { const r = call(p, 'evMyScores'); if (!r.ok || r.data.quarters.some((x) => x.quarter === Q) || r.data.feedback.some((x) => x.quarter === Q)) bad++; });
  ok(bad === 0, 'C 1/7（公布前）每個人的我的成績都沒有 2026-Q4、也沒有本季主管回饋');
  today = '2027-01-12';
}

// ============================================================
// D. 定稿
// ============================================================
{
  const k = 'A';
  const before = call(hs, 'evUnitResults', { unit: U[k].unit, quarter: Q }).data.rows;
  const fin = call(hm, 'evFinalize', { unit: U[k].unit, quarter: Q });
  const expSkipped = unitPeople[k].filter((p) => { const e = expectPerson(p); return e && p.kind === 'ft' && e.performance === null; }).map((p) => p.name).sort();
  const expCount = unitPeople[k].filter((p) => { const e = expectPerson(p); return e && !(p.kind === 'ft' && e.performance === null); }).length;
  ok(fin.ok && fin.data.count === expCount && J(fin.data.skipped.slice().sort()) === J(expSkipped), `D 定稿 A 店：鎖 ${expCount} 人、KPI 沒評完的正職 ${expSkipped.length} 人略過不鎖`, fin);
  const after = call(hs, 'evUnitResults', { unit: U[k].unit, quarter: Q }).data;
  let same = true;
  unitPeople[k].forEach((p) => {
    const b = before.find((x) => x.emp === p.emp), a = after.rows.find((x) => x.emp === p.emp);
    const e = expectPerson(p);
    const lockedWant = !!e && !(p.kind === 'ft' && e.performance === null);
    if (a.locked !== lockedWant) same = false;
    if (b.result && (!a.result || a.result.total !== b.result.total || a.result.grade !== b.result.grade || a.result.attitude !== b.result.attitude)) same = false;
    if (lockedWant && a.result.source !== 'final') same = false;
  });
  ok(same, 'D 定稿後每人總分／等第＝定稿前的即時值；只有有定稿列的人被鎖');
  const lockedP = unitPeople[k].find((p) => p !== smA && after.rows.find((x) => x.emp === p.emp).locked);
  if (lockedP) {
    ok(call(smA, 'evSupSave', { emp: lockedP.emp, quarter: Q, adj_att: 9 }).error === 'finalized', 'D 定稿後店長改分 → finalized');
    // 題目改字（窗外可改）：定稿的人題目文字不變
    const snap = call(hs, 'evPersonDetail', { emp: lockedP.emp, quarter: Q }).data.result;
    const set = lockedP.kind === 'pt' ? 'pt_att' : 'ft_att';
    must(call(hm, 'evBankSave', { brand: 'mzt', set, items: Array.from({ length: bankN.mzt[set] }, (_, i) => ({ key: set.replace('_', '') + (i + 1), label: `改過的題目${i + 1}`, levels: LV })) }), '改題目');
    const snap2 = call(hs, 'evPersonDetail', { emp: lockedP.emp, quarter: Q }).data.result;
    ok(J(snap.attLabels) === J(snap2.attLabels) && !/改過的題目/.test(J(snap2)), 'D 定稿後改題目文字 → 定稿的人仍顯示當時的題目');
  }
  const un = call(hm, 'evUnfinalize', { unit: U[k].unit, quarter: Q });
  const back = call(hs, 'evUnitResults', { unit: U[k].unit, quarter: Q }).data;
  ok(un.ok && back.finalized === false && back.rows.every((x) => !x.locked) && back.rows.every((x) => { const b = before.find((y) => y.emp === x.emp); return (!b.result && !x.result) || (b.result && x.result && b.result.total === x.result.total); }), 'D 解除定稿 → 回到即時值、沒有人被鎖');
  ok(call(hm, 'evFinalize', { unit: U[k].unit, quarter: '2027-Q1' }).error === 'bad_request', 'D 還沒到的季度不能定稿');
}

// ============================================================
// 探針 1～10（2026-12-23 驗證發現；fx1223 修正後改成斷言修正後的行為）
// ============================================================
console.log('\n── 探針 1～10（修正後行為）──');
today = '2027-01-12';
// 1. 匿名：店長也是評分者時，扣掉他之後同事要 ≥2 位才給逐題；剛好剩 1 位 → 由星等算出的分數都不給（否則總分或逐題×人數−自己給的＝另一位）
{
  let n = 0, hid = 0; const bad = [];
  [['A', smA], ['B', smB], ['C', smC]].forEach(([k, sm]) => {
    const ur = call(sm, 'evUnitResults', { unit: U[k].unit, quarter: Q }).data.rows;
    unitPeople[k].filter((t) => t !== sm).forEach((t) => {
      const e = expectPerson(t);
      if (!e) return;
      const peers = peerRec[t.emp] || [];
      const rated = peers.some((x) => x.rater === sm.emp);
      const others = peers.length - (rated ? 1 : 0);
      const det = call(sm, 'evPersonDetail', { emp: t.emp, quarter: Q }).data.result;
      const row = ur.find((x) => x.emp === t.emp).result;
      n++;
      const wantHidden = others < 2;   // 店長不是看全集團的人：扣掉他之後少於 2 位 → 不給（fx1223 驗收 #1，不管他自己有沒有評）
      const wantItems = others >= 2;
      if (wantHidden) hid++;
      if (!!det.scoresHidden !== wantHidden || !!row.scoresHidden !== wantHidden) bad.push([k, t.emp, 'scoresHidden', det.scoresHidden, row.scoresHidden, { rated, others }]);
      if (wantHidden && [det.total, det.attitude, det.subtotal, det.grade, row.total, row.attitude, row.subtotal, row.grade].some((v) => v !== null)) bad.push([k, t.emp, '隱藏時還有分數']);
      if (wantHidden && (det.wageIdx !== -1 || row.wageIdx !== -1)) bad.push([k, t.emp, '隱藏時還有時薪落點']);
      if (!wantHidden && Math.round(det.total * 10) !== e.total10) bad.push([k, t.emp, '總分', det.total, e.total10]);
      if (wantItems !== Array.isArray(det.attItems) || (!wantItems && (det.selfAtt !== null || det.peerAttItems !== null || det.attItems !== null))) bad.push([k, t.emp, '逐題', { others, attItems: det.attItems, selfAtt: det.selfAtt }]);
    });
  });
  ok(bad.length === 0, `探針1 匿名：店長看 ${n} 位同仁（其中 ${hid} 位扣掉店長後評分同事少於 2 位 → 不給分數）逐題／分數守門＝規則`, bad.slice(0, 5));
  // 店長的單位結果照列誰送了互評（同原本）；匿名靠上面的分數門檻
  [['A', smA], ['B', smB], ['C', smC]].forEach(([k, sm]) => {
    const d0 = call(sm, 'evUnitResults', { unit: U[k].unit, quarter: Q }).data;
    ok(d0.rows.every((x) => x.peerDone === !!submittedPeer[x.emp]), `探針1 ${k} 店店長：照有逐人互評進度（催填用）`, d0.rows.map((x) => x.peerDone));
  });
  // C 店固定情境：店長＋ptC2 都評 ptC1 → 店長拿不到可反推的數字；人資（不是評分者）照看
  const d = call(smC, 'evPersonDetail', { emp: ptC1.emp, quarter: Q }).data.result;
  const h = call(hs, 'evPersonDetail', { emp: ptC1.emp, quarter: Q }).data.result;
  const eC = expectPerson(ptC1);
  ok(d.scoresHidden === true && d.peerAttItems === null && d.peerPerfItems === null && d.attItems === null && d.total === null, '探針1 三人店：店長看 ptC1 不回逐題平均與總分（無法「×2−自己給的」反推）', d);
  ok(Math.round(h.total * 10) === eC.total10 && Array.isArray(h.attItems) && !h.scoresHidden, '探針1 三人店：人資看 ptC1 照常有總分與逐題', h);
}
// 2. 兩人店：本人只有 1 位同事（店長）評 → 只給實際分數／等第／時薪，不拆態度／表現（不能用「態度×2−自評」扣出店長給的態度合計）
{
  const q = call(ptB, 'evMyScores').data.quarters.find((x) => x.quarter === Q); const e = expectPerson(ptB);
  if (e && e.peerCount === 1) ok(q && q.splitHidden === true && !q.scoresHidden && q.attitude === null && q.performance === null && q.subtotal === null && q.attItems === null && Math.round(q.total * 10) === e.total10 && q.wageIdx === wageIdxOf(q.total), '探針2 兩人店：計時同仁看到實際分數與時薪落點、不拆態度表現', q);
  else console.log('探針2 條件不成立（這個種子兩人店有人沒送）');
}
// 3. 調整下限：總分不低於 0（上限 100 原本就有）
{
  today = '2027-01-08';
  const r = call(smC, 'evSupSave', { emp: ptC2.emp, quarter: Q, adj_att: -100, adj_perf: -100 });
  const t = call(hs, 'evPersonDetail', { emp: ptC2.emp, quarter: Q }).data.result;
  ok(r.ok && t.total === 0 && t.grade === 'D' && t.wageIdx === 7, '探針3 態度 -100、表現 -100 → 總分封在 0、D 等、最低一級', { r, total: t.total, grade: t.grade, idx: t.wageIdx });
  const r2 = call(smC, 'evSupSave', { emp: ptC2.emp, quarter: Q, adj_att: 100, adj_perf: 100 });
  ok(r2.ok && call(hs, 'evPersonDetail', { emp: ptC2.emp, quarter: Q }).data.result.total === 100, '探針3 +100、+100 → 封在 100');
  ok(call(smC, 'evSupSave', { emp: ptC2.emp, quarter: Q, adj_att: -101 }).error === 'bad_request', '探針3 單項調整超過 ±100 仍擋');
  must(call(smC, 'evSupSave', { emp: ptC2.emp, quarter: Q, adj_att: (supRec[ptC2.emp] || {}).adjAtt || 0, adj_perf: (supRec[ptC2.emp] || {}).adjPerf || 0 }), '還原 ptC2 調整');
  today = '2027-01-12';
}
// 4. 公布後不能改分；要改由人資「解除公布」→ 改 → 定稿（重新公布）；沒評分的舊季不能打分
{
  const before = call(ptC1, 'evMyScores').data.quarters.find((x) => x.quarter === Q);
  today = '2027-03-20';
  const r = call(smC, 'evSupSave', { emp: ptC1.emp, quarter: Q, adj_att: -7 });
  const after = call(ptC1, 'evMyScores').data.quarters.find((x) => x.quarter === Q);
  ok(r.error === 'published' && before && after && after.total === before.total, '探針4 3/20 店長改 2026-Q4 調整 → published、同仁分數不變', { r, b: before && before.total, a: after && after.total });
  ok(call(smC, 'evSupSave', { emp: ptC1.emp, quarter: Q, feedback: '公布後補寫回饋' }).ok, '探針4 公布後只寫回饋（不動分數）→ 照收');
  ok(call(smC, 'evSupSave', { emp: ptC1.emp, quarter: '2025-Q1', adj_att: 3, feedback: '很久以前' }).error === 'no_ratings', '探針4 對沒有任何評分的 2025-Q1 打分 → no_ratings');
  ok(!call(ptC1, 'evMyScores').data.quarters.some((x) => x.quarter === '2025-Q1'), '探針4 同仁季度清單沒有冒出 2025-Q1');
  ok(call(smC, 'evUnfinalize', { unit: U.C.unit, quarter: Q, reopen: true }).error === 'forbidden', '探針4 店長不能解除公布');
  ok(call(hm, 'evUnfinalize', { unit: U.C.unit, quarter: Q, reopen: true }).ok, '探針4 人資總監解除公布');
  ok(call(smC, 'evSupSave', { emp: ptC1.emp, quarter: '2025-Q1', adj_att: 3 }).error === 'no_ratings', '探針4 解除公布也不能替沒評分的舊季打分');
  const mid = call(ptC1, 'evMyScores').data;
  ok(!mid.quarters.some((x) => x.quarter === Q) && mid.paused.includes(Q), '探針4 解除公布中：同仁暫時看不到 2026-Q4（paused）', { qs: mid.quarters.map((x) => x.quarter), paused: mid.paused });
  ok(call(smC, 'evSupSave', { emp: ptC1.emp, quarter: Q, adj_att: -7 }).ok, '探針4 解除公布中店長可以改');
  (supRec[ptC1.emp] = supRec[ptC1.emp] || { kpi: null, adjAtt: 0, adjPerf: 0 }).adjAtt = -7;
  const f = call(hm, 'evFinalize', { unit: U.C.unit, quarter: Q });
  const fin = call(ptC1, 'evMyScores').data.quarters.find((x) => x.quarter === Q);
  ok(f.ok && fin && fin.source === 'final' && Math.round(fin.total * 10) === expectPerson(ptC1).total10 && call(hs, 'evUnitResults', { unit: U.C.unit, quarter: Q }).data.reopened === false, '探針4 人資定稿＝重新公布：同仁看到修正後的定稿分數', { f, fin: fin && fin.total, want: expectPerson(ptC1).total10 });
  must(call(hm, 'evUnfinalize', { unit: U.C.unit, quarter: Q }), '還原 C 店定稿');
  today = '2027-01-12';
}
// 5. 填寫期間不能定稿；6 號以後才可以。（萬一有舊定稿）定稿後再送互評／自評 → 明確回 finalized
{
  const app2 = freshApp(); const sb2 = app2.sb; let t2 = '2026-12-20'; sb2.evToday_ = () => t2;
  const nm = makeNamer(makeRng(seed ^ 77));
  const mk2 = (title, unit, brand, dept) => { const n = nm(); const emp = activate(app2, n, { brand, unit, dept: dept || '', title }); return { emp, name: n, tok: loginAs(app2, emp) }; };
  const s = mk2('sm', 'mala-gf', 'mala'), a = mk2('pt', 'mala-gf', 'mala'), b = mk2('pt', 'mala-gf', 'mala'), c = mk2('pt', 'mala-gf', 'mala'), h = mk2('hm', 'dzy-hq', 'dzy', 'hr');
  post(sb2, 'permInit', {}, app2.admin); app2.props.PERMS_ON = '1'; post(sb2, 'evSetup', {}, app2.admin);
  ['pt_att', 'pt_perf', 'ft_att'].forEach((set) => post(sb2, 'evBankSave', { brand: 'mala', set, items: [1, 2].map((i) => ({ key: 'x' + i, label: 'L' + i, levels: LV })) }, h.tok));
  t2 = '2027-01-02';
  post(sb2, 'evPeerSubmit', { ratings: [{ ratee: a.emp, att: [5, 5], perf: [5, 5] }] }, b.tok);
  const f = post(sb2, 'evFinalize', { unit: 'mala-gf', quarter: '2026-Q4' }, h.tok);
  const ur = post(sb2, 'evUnitResults', { unit: 'mala-gf', quarter: '2026-Q4' }, h.tok).data;
  ok(f.error === 'window_open' && /6 號以後/.test(ur.finalizeBlocked || ''), '探針5 1/2（填寫期間）定稿 → window_open，單位結果帶 finalizeBlocked 說明', { f, fb: ur.finalizeBlocked });
  const late = post(sb2, 'evPeerSubmit', { ratings: [{ ratee: a.emp, att: [1, 1], perf: [1, 1] }, { ratee: b.emp, att: [3, 3], perf: [3, 3] }] }, c.tok);
  const selfLate = post(sb2, 'evSelfSubmit', { att: [1, 1], perf: [1, 1] }, a.tok);
  ok(late.ok && selfLate.ok, '探針5 窗內後送的互評、自評照收');
  t2 = '2027-01-06';
  const f2 = post(sb2, 'evFinalize', { unit: 'mala-gf', quarter: '2026-Q4' }, h.tok);
  ok(f2.ok && f2.data.count === 2 && !post(sb2, 'evUnitResults', { unit: 'mala-gf', quarter: '2026-Q4' }, h.tok).data.finalizeBlocked, '探針5 1/6 可以定稿（鎖 2 人）', f2);
  t2 = '2027-01-12';
  const res = post(sb2, 'evPersonDetail', { emp: a.emp, quarter: '2026-Q4' }, h.tok).data.result;
  ok(res.total === 9.3 && res.attCount === 3, '探針5 定稿分數含窗內每一份（5 星＋1 星＋自評 1 星 → 9.3）', res);
  // 舊資料防呆：日期倒回窗內（模擬修正前已在窗內定稿的季度）→ 再送要明確回錯
  t2 = '2027-01-03';
  const g1 = post(sb2, 'evPeerSubmit', { ratings: [{ ratee: a.emp, att: [2, 2], perf: [2, 2] }] }, s.tok);
  const g2 = post(sb2, 'evSelfSubmit', { att: [2, 2], perf: [2, 2] }, b.tok);
  ok(g1.error === 'finalized' && g2.error === 'finalized' && app2.sheets.ev_peer._data.length === 4 && app2.sheets.ev_self._data.length === 2, '探針5 已定稿的人再被評／再自評 → finalized、不寫入', { g1, g2, peer: app2.sheets.ev_peer._data.length, self: app2.sheets.ev_self._data.length });
  void c;
  // 6. 互評時是計時、公布前升正職 → 以受評當時（計時）計分
  const app3 = freshApp(); const sb3 = app3.sb; let t3 = '2026-12-20'; sb3.evToday_ = () => t3;
  const mk3 = (title, dept, unit, brand) => { const n = nm(); const emp = activate(app3, n, { brand: brand || 'mala', unit: unit || 'mala-gf', dept: dept || '', title }); return { emp, name: n, tok: loginAs(app3, emp) }; };
  const s3 = mk3('sm'), x3 = mk3('pt'), y3 = mk3('pt'), z3 = mk3('pt'), h3 = mk3('hm', 'hr', 'dzy-hq', 'dzy');
  post(sb3, 'permInit', {}, app3.admin); app3.props.PERMS_ON = '1'; post(sb3, 'evSetup', {}, app3.admin);
  post(sb3, 'evBankSave', { brand: 'mala', set: 'pt_att', items: [1, 2, 3, 4, 5, 6].map((i) => ({ key: 'a' + i, label: '計時態度' + i, levels: LV })) }, h3.tok);
  post(sb3, 'evBankSave', { brand: 'mala', set: 'pt_perf', items: Array.from({ length: 14 }, (_, i) => ({ key: 'p' + i, label: '計時表現' + i, levels: LV })) }, h3.tok);
  post(sb3, 'evBankSave', { brand: 'mala', set: 'ft_att', items: [1, 2, 3, 4, 5].map((i) => ({ key: 'f' + i, label: '正職態度' + i, levels: LV })) }, h3.tok);
  post(sb3, 'evTplSave', { brand: 'mala', title: 'ft', items: [{ key: 'k1', type: '技能', label: 'K', weight: 70 }] }, h3.tok);
  t3 = '2027-01-03';
  [s3, y3, z3].forEach((r) => post(sb3, 'evPeerSubmit', { ratings: [{ ratee: x3.emp, att: [5, 5, 5, 5, 5, 4], perf: Array(14).fill(4) }] }, r.tok));
  post(sb3, 'evSelfSubmit', { att: [5, 5, 5, 5, 5, 5], perf: Array(14).fill(5) }, x3.tok);
  const row = app3.sheets.staff._data.find((r) => r[sb3.STF_COL.emp_no] === x3.emp);
  row[sb3.STF_COL.title] = 'ft';                       // 1/6 升正職（人事異動生效）
  t3 = '2027-01-12';
  const d3 = post(sb3, 'evPersonDetail', { emp: x3.emp, quarter: '2026-Q4' }, h3.tok).data;
  // 計時：態度 (29×3+30)/4＝29.25、表現 (56×3+70)/4＝59.5 → 88.75 → 88.8
  ok(d3.kind === 'pt' && d3.result.attitude === 29.25 && d3.result.performance === 59.5 && d3.result.total === 88.8 && d3.result.attLabels[0] === '計時態度1' && d3.tpl.items.length === 0, '探針6 互評時是計時、公布前升正職 → 照計時算（態度 29.25、表現 59.5、總分 88.8；不 ×1.2、不改等 KPI）', { kind: d3.kind, r: d3.result && [d3.result.attitude, d3.result.performance, d3.result.total] });
  const my3 = post(sb3, 'evMyScores', {}, x3.tok).data.quarters[0];
  const ur3 = post(sb3, 'evUnitResults', { unit: 'mala-gf', quarter: '2026-Q4' }, h3.tok).data.rows.find((r) => r.emp === x3.emp);
  ok(my3.kind === 'pt' && my3.total === 88.8 && ur3.kind === 'pt' && ur3.result.total === 88.8, '探針6 我的成績、單位結果同一套（計時、88.8）', { my3: my3 && my3.total, ur3: ur3 && ur3.result });
  const f3 = post(sb3, 'evFinalize', { unit: 'mala-gf', quarter: '2026-Q4' }, h3.tok);
  ok(f3.ok && f3.data.skipped.length === 0 && app3.sheets.ev_final._data.some((r) => r[2] === x3.emp && r[3] === 'pt'), '探針6 定稿存計時（不被當成 KPI 沒評完的正職略過）', f3);
  void s3; void y3; void z3;
}
// 7. 正職 ×1.2 的 .x5：改成可靠進位後跟精確四捨五入一致
{
  const mkStars = (n, q, S) => { const a = Array.from({ length: n }, () => Array(q).fill(1)); let rem = S - n * q; for (let st = 0; st < 4 && rem; st++) for (let i = 0; i < n && rem; i++) for (let j = 0; j < q && rem; j++) { a[i][j]++; rem--; } return a; };
  const tplI = [{ key: 'k1', type: '執行力', weight: 34 }, { key: 'k2', type: '執行力', weight: 36 }];
  const a1 = sb.evAggregate_({ kind: 'ft', att: mkStars(8, 5, 109), kpiItems: tplI, kpiSel: { k1: '完成', k2: '未完成' } });
  ok(a1.total === 50.4, '探針7 8 人評、星等合計 109 ×1.2＋KPI 34 → 50.4（以前 50.3）', a1.total);
  const a3 = sb.evAggregate_({ kind: 'ft', att: mkStars(8, 5, 101), kpiItems: [{ key: 'k1', type: '技能', weight: 1 }, { key: 'k2', type: '技能', weight: 69 }], kpiSel: { k1: 'B', k2: 'A' } });
  ok(a3.total === 85 && a3.grade === 'A' && a3.bonusBase === 1, '探針7 15.15＋KPI 69.8 → 85.0（A、基數 1；以前 84.9 B）', a3);
  const a4 = sb.evAggregate_({ kind: 'ft', att: mkStars(8, 5, 101), kpiItems: [{ key: 'k1', type: '執行力', weight: 70 }], kpiSel: { k1: '完成' }, adj: { att: -0.2, perf: 0 } });
  ok(a4.total === 85 && a4.grade === 'A', '探針7 15.15＋70−0.2 → 85.0（A）', a4);
  let mis = 0, flip = 0, all = 0; const ex = [];
  for (let n = 2; n <= 16; n++) for (let SA = 5 * n; SA <= 25 * n; SA++) for (let k10 = 0; k10 <= 700; k10++) {
    all++;
    const sys = sb.evCapScore_(sb.evFtAttitudeScale_(SA / n) + sb.evKpiTotal_([{ key: 'k', type: '執行力', weight: k10 / 10 }], { k: '完成' }));
    const want = Math.min(r1x(12 * SA + k10 * n, 10 * n), 1000) / 10;
    if (sys !== want) { mis++; if (ex.length < 3) ex.push([n, SA, k10, sys, want]); if (gradeOf(sys) !== gradeOf(want)) flip++; }
  }
  ok(mis === 0 && flip === 0, `探針7 全掃（評分者 2～16 位、態度 5 題、KPI 0～70 每 0.1）${all} 組：系統總分＝精確四捨五入`, { mis, flip, ex });
}
// 8. 分數帶小數、落在兩個時薪級距之間歸哪一級（規格疑問，沒改；只印現況）
{
  const tiers = [['96 分以上', '340'], ['91～95 分', '300'], ['86～90 分', '280'], ['81～85 分', '230'], ['76～80 分', '220'], ['71～75 分', '210'], ['66～70 分', '205'], ['65 分以下', '法定時薪']];
  console.log('探針8（未改，規格疑問）時薪級距空隙：' + [95.5, 90.5, 85.9, 65.5, 65.1].map((x) => x + ' 分→「' + tiers[sb.evWageTierIndex_(tiers, x)][0] + '」').join('、'));
}
// 9. 離職後重新定稿不刪他的定稿成績；10. 同名
{
  const app4 = freshApp(); const sb4 = app4.sb; let t4 = '2026-12-20'; sb4.evToday_ = () => t4;
  const nm = makeNamer(makeRng(seed ^ 99));
  const mk4 = (title, dept, unit, brand, fixedName) => { const n = fixedName || nm(); const emp = activate(app4, n, { brand: brand || 'mala', unit: unit || 'mala-gf', dept: dept || '', title }); return { emp, name: n, tok: loginAs(app4, emp) }; };
  const s4 = mk4('sm'), x4 = mk4('pt'), y4 = mk4('pt'), z4 = mk4('pt'), h4 = mk4('hm', 'hr', 'dzy-hq', 'dzy');
  post(sb4, 'permInit', {}, app4.admin); app4.props.PERMS_ON = '1'; post(sb4, 'evSetup', {}, app4.admin);
  ['pt_att', 'pt_perf', 'ft_att'].forEach((set) => post(sb4, 'evBankSave', { brand: 'mala', set, items: [1, 2].map((i) => ({ key: 'x' + i, label: 'L' + i, levels: LV })) }, h4.tok));
  t4 = '2027-01-03';
  [s4, y4, z4].forEach((r) => post(sb4, 'evPeerSubmit', { ratings: [{ ratee: x4.emp, att: [4, 4], perf: [4, 4] }] }, r.tok));
  t4 = '2027-01-12';
  const f1 = post(sb4, 'evFinalize', { unit: 'mala-gf', quarter: '2026-Q4' }, h4.tok);
  const rowBefore = JSON.stringify(app4.sheets.ev_final._data.find((r) => r[2] === x4.emp));
  const off = post(sb4, 'staffSetActive', { emp_no: x4.emp, active: false }, app4.admin);
  const f2 = post(sb4, 'evFinalize', { unit: 'mala-gf', quarter: '2026-Q4' }, h4.tok);
  const rowsAfter = app4.sheets.ev_final._data.filter((r) => r[2] === x4.emp);
  ok(f1.ok && f1.data.count === 1 && off.ok && f2.ok && f2.data.kept === 1 && rowsAfter.length === 1 && JSON.stringify(rowsAfter[0]) === rowBefore, '探針9 定稿後受評同仁停用，再按重新定稿 → 他的定稿列原樣保留（kept 1）', { f1: f1.data, f2: f2.data, n: rowsAfter.length });
  // 同名：互評名單兩張卡、編號不同（畫面顯示編號由 test/eval-fill-front.test.mjs 驗）
  let d1 = null, d2 = null;
  try { d1 = mk4('pt', '', 'mala-gf', 'mala', '測同名'); d2 = mk4('pt', '', 'mala-gf', 'mala', '測同名'); } catch (e) { /* 平台不准同名時就不測 */ }
  if (d1 && d2) {
    t4 = '2027-01-03';
    const me = post(sb4, 'evMe', {}, y4.tok).data;
    const cards = me.peers.filter((p) => p.name === '測同名');
    ok(cards.length === 2 && cards[0].emp !== cards[1].emp, '探針10 同名：互評名單兩張卡、各帶不同編號（前端據此顯示編號）', cards);
  } else console.log('探針10 平台不讓建同名同仁，略過');
}

console.log(`\n共 ${passed + failed} 項檢查，通過 ${passed}，失敗 ${failed}（seed ${seed}）`);
if (failed) { console.error('失敗項目：\n  ' + fails.slice(0, 30).join('\n  ')); process.exit(1); }
