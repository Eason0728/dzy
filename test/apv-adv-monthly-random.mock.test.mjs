// node test/apv-adv-monthly-random.mock.test.mjs [組數] [種子] —— 月底彙整清單的隨機時序測試（預設 600 組，結果可重現）
// 每組：12 月中到 2 月底，隨機送出／退回／核准／重送／作廢／撤回／調動／換區負責人／產生／補產／停機／寫入中斷／清單核准、退回、重新送簽。
// 另檢查每一位讀者實際拿到的明細：只能是該列凍結那一版（外部審查第二輪）。
// 高層（總經理、執行長、董事長）也會送單，途中會離職、復職、另有一位同職稱的人到任：能看或能簽的人，對清單裡每一筆都要有資格（外部審查第三輪）。
// 判斷對錯的資料（每一版是誰在哪個單位送的、誰有權看）由本檔自己記，不拿被測程式的結果當答案。
// 對改版前的程式跑：APV_GS_DIR=<舊的 apps-script/platform> node test/apv-adv-monthly-random.mock.test.mjs 60
// ⚠ 姓名、編號全是假資料；dzy 是 public repo。
'use strict';
import { freshApp, J, counter, post, send, resubmit, rowsOf, tp, PEOPLE, HOUR } from './fixtures/apv-adv-harness.mjs';

const { ok, done } = counter();
const RUNS = Number(process.argv[2]) || 600, SEED = Number(process.argv[3]) || 20261214;
const COUNTED = ['signing', 'handling', 'done', 'exception'];
const showErr = console.error; console.error = () => {};                                  // 故障注入會讓 doPost 印出錯誤堆疊，這裡不看
const rng = (a) => () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

const TEAM = PEOPLE.concat([['DZY928', '測試尾', 'staff', 'mala-hq', '', 'osv'], ['DZY929', '測試箕', 'staff', 'mzt-hq', '', 'osv'],
  ['DZY931', '測試備一', 'staff', 'dzy-hq', 'mgmt', 'gm', { status: 'left' }], ['DZY932', '測試備二', 'staff', 'dzy-hq', 'mgmt', 'ceo', { status: 'left' }], ['DZY933', '測試備三', 'staff', 'dzy-hq', 'mgmt', 'chair', { status: 'left' }]]);
const TOP = ['DZY904', 'DZY905', 'DZY906', 'DZY931', 'DZY932', 'DZY933'];
const SENDERS = ['DZY902', 'DZY901', 'DZY907', 'DZY914', 'DZY917', 'DZY916', 'DZY919', 'DZY904', 'DZY905', 'DZY906'];
const PLACES = [['mala-gf', '', 'sm'], ['mzt-gf', '', 'sm'], ['yiwu-js', '', 'sm'], ['mala-gf', '', 'ft'], ['mzt-gf', '', 'ft'], ['mala-hq', '', 'osv'], ['mzt-hq', '', 'osv'], ['mala-hq', '', 'odir'],
  ['dzy-hq', 'training', 'hs'], ['dzy-hq', 'eng', 'hs'], ['dzy-hq', 'purchase', 'hs'], ['ck', '', 'ft']];
const AMOUNTS = [1, 500, 1500, 2000, 2001, 3000, 3001, 5000, 5001, 8000, 8001, 9001, 10001, 40000];
const BRAND = { 'mala-gf': 'mala', 'mala-hq': 'mala', 'mzt-gf': 'mzt', 'mzt-hq': 'mzt', 'yiwu-js': 'yiwu' };
/** 本檔自己的核決規則（不用被測程式的）：職稱的層級；一次送出所需的最高層級，eyes＝在本人權限內、改由任一位非本人高層看 */
const LV = { sm: 10, fm: 10, hm: 20, osv: 20, am: 20, odir: 30, rdd: 30, ceo: 40, gm: 50, chair: 60 };
const ROLE_LV = { head: 10, adv_area: 20, adv_train: 20, adv_eng: 20, adv_fin: 20, adv_dept: 20, adv_ops: 30, brand_dir: 30, ceo: 40, gm: 50, chair: 60 };
const TBL = { sm: [[2000, 20], [5000, 30], [10000, 40], [Infinity, 50]], osv: [[3000, 30], [8000, 40], [Infinity, 50]], hs: [[3000, 20], [8000, 40], [Infinity, 50]], odir: [[9000, 40], [Infinity, 50]] };
const needOf = (t) => {
  const tb = t.unit === 'ck' ? null : TBL[t.title];
  if (tb) return { lv: tb.find((x) => t.amount <= x[0])[1] };
  const lv = t.amount <= 5000 ? 10 : t.amount <= 10000 ? (t.unit === 'dzy-hq' ? 10 : 30) : t.amount <= 30000 ? 50 : 60;
  return (LV[t.title] || 0) >= lv ? { lv: 40, eyes: true } : { lv };
};
const month = (ms) => new Date(ms + 8 * HOUR).toISOString().slice(0, 7);

const stat = { unfit: 0, peer: 0, stuck: 0, hidden: 0, rows: 0, lists: 0, split: 0, moved: 0, voided: 0, crash: 0, resend: 0, transfer: 0, forms: 0, seen: 0, sign: 0 };
const bad = {};
let mark = 0;                                              // 每一次送出的事由都不同（‹1›、‹2›…），用來抓「回應裡出現別的版次的內容」
const ITEM_KEYS = ['form_id', 'form_rev', 'submitted_at', 'date', 'desc', 'category', 'amount', 'status', 'need', 'carry', 'prev_list', 'now', 'valid', 'superseded', 'moved_to'].sort().join();
const fail = (kind, extra) => { (bad[kind] = bad[kind] || []).push(extra); };

function oneRun(seed) {
  const r = rng(seed), pick = (a) => a[Math.floor(r() * a.length)], chance = (p) => r() < p;
  const on = chance(0.85) ? '1' : '0', finHead = chance(0.3) ? 'DZY904' : '';
  const app = freshApp({ on, monthly: '1', people: TEAM, heads: finHead ? 'fin:' + finHead : undefined, now: tp('2026-12-12 09:00'), dir: process.env.APV_GS_DIR });
  const sb = app.sb, C = sb.STF_COL, sheet = app.sheets.staff._data;
  const staff = (e) => sheet.find((x) => x[C.emp_no] === e);
  const at = (s) => { app.now = Math.max(app.now, tp(s)); };
  const regions = app.sheets.regions._data;
  regions.push(['r-mzt-a', '墨竹亭一區', 'mzt', 'mzt-gf', 'DZY925', 'TRUE', '', '']);
  const senders = (chance(0.3) ? TOP.slice(0, 3) : [0, 1, 2].map(() => pick(SENDERS))).filter((x, i, a) => a.indexOf(x) === i);
  const truth = {};                                        // '單號#版次' → {emp, unit, dept, at, amount}
  const transferred = {};
  const acted = {};                                        // 清單 id → 簽過或退回過的人
  const forms = () => rowsOf(app, 'apv_forms');
  const note = (emp, id) => { const f = forms().find((x) => x.id === id), s = staff(emp); truth[id + '#' + f.rev] = { emp, unit: s[C.unit], dept: s[C.unit] === 'dzy-hq' ? s[C.dept] : '', title: s[C.title], at: app.now, amount: Number(f.amount), desc: JSON.parse(f.body_json).desc }; };

  /** 這個人對「在 unit／dept 送出的單」本來就有權看嗎（區負責人、同品牌營運主管、部門總監、單位主管、執行長以上、財務部主管、系統管理者、送件人） */
  const entitled = (who, t) => {
    const p = staff(who), u = p[C.unit], ti = p[C.title];
    if (who === t.emp || who === 'DZY904' || who === 'DZY912') return true;                   // 財務部主管（含兼任）：現行規則看得到全部
    if (['ceo', 'gm', 'chair'].includes(ti)) return true;
    if (regions.some((g) => g[3] === t.unit && g[4] === who)) return true;
    if (ti === 'odir' && BRAND[t.unit] && BRAND[u] === BRAND[t.unit]) return true;
    if (t.unit === 'dzy-hq') return u === 'dzy-hq' && ti === 'hm' && p[C.dept] === t.dept;
    if (t.unit === 'ck') return u === 'ck' && ['rdd', 'fm'].includes(ti);
    if (['mala-hq', 'mzt-hq'].includes(t.unit)) return u === t.unit && ['am', 'osv'].includes(ti);      // 品牌辦公室的單位主管
    return u === t.unit && ti === 'sm';
  };
  const lists = () => rowsOf(app, 'apv_adv_monthly');
  const view = (id) => post(app, 'admin', 'apvAdvMonthlyGet', { id }).data.list;
  const log = [];
  const matrix = on === '1', active = (e) => staff(e)[C.status] === 'active';
  const signed = {};                                       // '清單#版次' → [[簽的人, 簽當時的層級]]
  const lvOf = (e) => LV[staff(e)[C.title]] || 0;
  const tOf = (i) => truth[i.form_id + '#' + i.form_rev];
  /** 這個人（層級 lv）對這一筆夠不夠格。指定的財務部總監（APV_ADV_HEADS）不看他現在的職稱，但只限財務部同仁 3,000 以內（2026-12-15 起部門同仁給自己部門總監） */
  const able = (e, t, lv) => needOf(t).lv <= lv || (e === finHead && t.title === 'hs' && t.unit === 'dzy-hq' && t.dept === 'fin' && needOf(t).lv <= 20);
  /** 能看能簽的人：是某一關的候選人，而且每一筆他都夠格；不夠格的那幾筆，清單上要另有一關（沒被略過的）是給夠格的人 */
  const fit = (l) => {
    if (!matrix || l.status === 'done' || l.status === 'voided' || l.status === 'rejected') return;
    if (l.status === 'exception') stat.stuck++;
    const open = l.steps.map((s, n) => ({ s, n })).filter((x) => x.s.status !== 'skipped');
    const seers = {};
    open.forEach(({ s, n }) => (s.status === 'pending' ? s.candidates || [] : []).forEach(({ emp }) => {
      seers[emp] = true;
      if (['DZY931', 'DZY932', 'DZY933'].includes(emp)) stat.peer++;
      l.items.filter((i) => i.valid && !able(emp, tOf(i), lvOf(emp))).forEach((i) => {
        stat.unfit++;
        if (!open.some((x) => x.n !== n && ROLE_LV[x.s.role] >= needOf(tOf(i)).lv)) fail('能看能簽的人對某一筆沒資格', [seed, emp, l.id, l.steps.map((y) => [y.role, y.status]), tOf(i)]);
      });
    }));
    TEAM.forEach(([e]) => {                                 // 看得到的人（送件人、財務部主管、簽過的人除外）一定是上面的候選人
      if (seers[e] || e === l.sender.emp || e === 'DZY904' || e === 'DZY912' || !active(e) || (acted[l.id] || []).includes(e)) return;
      if (post(app, e, 'apvAdvMonthlyGet', { id: l.id }).ok) fail('看得到但不是任何一關的簽核人', [seed, e, l.id]);
    });
  };

  const crashable = (fn) => {                              // 有時在隨機一次寫入時中斷，接著重做一次
    if (!chance(0.25)) return fn();
    const orig = sb.stfWriteRow_; let n = 0; const k = 1 + Math.floor(r() * 5);
    sb.stfWriteRow_ = function () { if (++n === k) throw new Error('中斷'); return orig.apply(null, arguments); };
    let res; try { res = fn(); } catch (e) { res = { ok: false }; }
    sb.stfWriteRow_ = orig;
    if (n < k) return res;
    stat.crash++; log.push('crash@' + k);
    while (chance(0.4)) step(false);                       // 重做之前別的事先發生
    return fn();
  };
  const gen = (when) => { log.push('gen ' + (when || 'now')); const x = crashable(() => sb.apvAdvMonthlyRun_(when)); if (!x.ok) fail('產生失敗', [seed, x]); };
  /** 讀者從清單拿到的每一列，只能是該列凍結那一版；別張清單的編號，看得到那張才有 */
  const frozenOnly = (who, l, mine) => {
    const own = l.items.map((i) => { const t = truth[i.form_id + '#' + i.form_rev]; return t && t.desc; });
    stat.rows += l.items.length;
    l.items.forEach((i) => {
      const t = truth[i.form_id + '#' + i.form_rev], newer = !!truth[i.form_id + '#' + (i.form_rev + 1)], k = [seed, who, l.id, i];
      if (Object.keys(i).sort().join() !== ITEM_KEYS || !t || i.amount !== t.amount || i.desc !== t.desc || i.submitted_at !== t.at) fail('拿到凍結版以外的內容', k);
      if (i.now && (i.now.rev !== i.form_rev || i.now.amount !== t.amount || newer)) fail('拿到凍結版以外的內容', k);
      if (i.superseded !== newer) fail('superseded 標錯', k);
      [i.moved_to, i.prev_list].forEach((x) => { if (x && !mine.includes(x)) fail('給了看不到的清單編號', k); });
      if (newer && !i.moved_to) stat.hidden++;
    });
    (J(l).match(/‹\d+›/g) || []).forEach((x) => { if (!own.includes('測試' + x)) fail('拿到凍結版以外的內容', [seed, who, l.id, x]); });
  };
  const check = () => {                                    // 任何時刻：一次送出最多一張、不會有人看到原本無權看的單
    const seen = {};
    const fs2 = Object.fromEntries(forms().map((f) => [f.id, f]));
    const views = lists().map((l) => view(l.id));
    views.forEach((l) => {
      let sum = 0;
      l.items.forEach((i) => {
        const key = i.form_id + '#' + i.form_rev, f = fs2[i.form_id], live = Number(f.rev) === i.form_rev && COUNTED.includes(f.status);
        if (i.valid !== live) fail('valid 標錯', [seed, l.id, key]);
        if (live) { if (seen[key]) fail('同一次送出進兩列', [seed, key, seen[key], l.id]); seen[key] = l.id; sum += Number(f.amount); }
        if (live && month(truth[key].at) > l.month) fail('收進比送出還早的月份', [seed, l.id, key]);
      });
      if (sum !== l.total_valid) fail('total_valid 不等於有效單總和', [seed, l.id, sum, l.total_valid]);
      fit(l);
      if (l.status === 'signing' && !l.items.length) fail('空清單還要人簽', [seed, l.id]);
    });
    TEAM.forEach(([who]) => {
      if (!app.tok[who] || staff(who)[C.status] !== 'active') return;
      const mine = post(app, who, 'apvAdvMonthlyList', {}).data.lists.map((x) => x.id);
      stat.seen += mine.length;
      mine.forEach((id) => { const g = post(app, who, 'apvAdvMonthlyGet', { id }); if (!g.ok) fail('列表看得到卻打不開', [seed, who, id]); else frozenOnly(who, g.data.list, mine); });
      if (/‹/.test(J([post(app, who, 'apvAdvMonthlyList', {}).data, post(app, who, 'apvTodo', {}).data.monthly || []]))) fail('拿到凍結版以外的內容', [seed, who, '列表或待辦']);
      views.filter((l) => mine.includes(l.id) && !(acted[l.id] || []).includes(who)).forEach((l) => {
        l.items.forEach((i) => { if (!entitled(who, truth[i.form_id + '#' + i.form_rev])) fail('看到原本無權看的單', [seed, who, l.id, i.form_id, truth[i.form_id + '#' + i.form_rev]]); });
      });
    });
    return seen;
  };
  const signList = (l, decision) => {
    const v = view(l.id); fit(v); if (v.status !== 'signing') return;
    const who = pick(v.steps[v.step].candidates).emp;
    if (who === l.emp) fail('送件人是自己清單的簽核人', [seed, l.id]);
    v.items.filter((i) => i.valid).forEach((i) => { if (!entitled(who, truth[i.form_id + '#' + i.form_rev])) fail('由無權的人簽', [seed, who, l.id, i.form_id]); });
    if (post(app, l.emp, 'apvAdvMonthlyDecide', { id: l.id, rev: v.rev, step: v.step, decision: 'approve' }).ok) fail('送件人自己核准', [seed, l.id]);
    const x = post(app, who, 'apvAdvMonthlyDecide', { id: l.id, rev: v.rev, step: v.step, decision, note: '看過' });
    if (!x.ok) fail('候選人簽不了', [seed, who, l.id, x]); else { (acted[l.id] = acted[l.id] || []).push(who); stat.sign++; }
    const k = l.id + '#' + v.rev;
    if (x.ok && decision === 'approve') (signed[k] = signed[k] || []).push([who, lvOf(who)]);
    if (x.ok && x.data.status === 'done' && matrix) v.items.filter((i) => i.valid).forEach((i) => {
      if (!signed[k].some(([e, lv]) => able(e, tOf(i), Math.max(lv, lvOf(e))))) fail('簽完的清單有一筆沒有夠格的人簽過', [seed, l.id, signed[k], tOf(i)]);
    });
  };
  function step(canCrash) {
    if (chance(0.12)) { const e = pick(TOP), s = staff(e); s[C.status] = active(e) ? 'left' : 'active'; log.push(s[C.status] + ' ' + e); if (chance(0.5)) sb.apvReconcile_(); lists().forEach((l) => fit(view(l.id))); }
    const x = r(), fs2 = forms();
    if (x < 0.24) { const e = pick(senders); if (!active(e)) return; const s = send(app, e, pick(AMOUNTS), { b: { desc: '測試‹' + (++mark) + '›' } }); if (!s.ok) return fail('送不出去', [seed, s]); note(e, s.data.id); stat.forms++; log.push('send ' + s.data.id); }
    else if (x < 0.42) {                                   // 原單：退回／核准
      const f = pick(fs2.filter((y) => y.status === 'signing').concat([null])); if (!f) return;
      const g = post(app, 'admin', 'apvGet', { id: f.id }).data.form, cs = g.status === 'signing' ? (g.route.steps[g.step].candidates || []) : [];
      if (cs.length) { const d = chance(0.6) ? 'reject' : 'approve'; post(app, cs[0].emp, 'apvDecide', { id: f.id, rev: g.rev, step: g.step, decision: d, note: '看過' }); log.push(d + ' ' + f.id); }
    } else if (x < 0.56) { const f = pick(fs2.filter((y) => y.status === 'rejected').concat([null])); if (f && resubmit(app, f.sender, f.id, pick(AMOUNTS), { desc: '測試‹' + (++mark) + '›' }).ok) { note(f.sender, f.id); log.push('resubmit ' + f.id); } }
    else if (x < 0.59) { const f = pick(fs2.concat([null])); if (f) { const g = post(app, 'admin', 'apvGet', { id: f.id }).data.form; post(app, 'DZY911', 'apvVoid', { id: f.id, rev: g.rev, step: g.step, reason: '重複' }); } }
    else if (x < 0.61) { const f = pick(fs2.concat([null])); if (f) { const g = post(app, 'admin', 'apvGet', { id: f.id }).data.form; post(app, f.sender, 'apvWithdraw', { id: f.id, rev: g.rev, step: g.step }); } }
    else if (x < 0.71) { const e = pick(senders), p = pick(PLACES), s = staff(e); s[C.unit] = p[0]; s[C.dept] = p[1]; s[C.title] = p[2]; stat.transfer++; transferred[e] = true; log.push('move ' + e + ' ' + p); if (chance(0.5)) sb.apvReconcile_(); }
    else if (x < 0.73) { const g = chance(0.5) ? [1, ['DZY916', 'DZY928']] : [2, ['DZY925', 'DZY929']]; regions[g[0]][4] = pick(g[1]); sb.regionCtxReset_(); }
    else {
      const l = pick(lists().filter((y) => y.status === 'signing' || y.status === 'rejected').concat([null])); if (!l) return;
      if (l.status === 'signing') { signList(l, chance(0.6) ? 'reject' : 'approve'); log.push('list ' + l.id); }
      else if (active(l.emp)) { const go = () => post(app, l.emp, 'apvAdvMonthlyResend', { id: l.id, rev: Number(l.rev), note: '已處理' }); const y = canCrash === false ? go() : crashable(go); if (y.ok) stat.resend++; log.push('resend ' + l.id + ' ' + J(y.data || y.error)); }
    }
  }
  const some = (n, hours) => { const k = Math.floor(r() * n); for (let i = 0; i < k; i++) { app.now += Math.floor(r() * hours * HOUR); sb.regionCtxReset_(); step(); } };

  some(16, 40); at('2026-12-31 22:00'); some(8, 0.2); at('2026-12-31 23:30');
  if (chance(0.8)) gen();
  check(); some(14, 0.03); at('2027-01-01 00:01'); some(10, 0.03); at('2027-01-01 00:20');
  if (chance(0.8)) gen('2026-12-31');
  check(); some(16, 50); if (chance(0.5) && app.now < tp('2027-01-07 23:00')) gen(); some(16, 40); at('2027-01-31 23:30');
  if (chance(0.8)) gen();
  check(); some(6, 0.06); at('2027-02-01 00:20'); if (chance(0.8)) gen('2027-01-31'); some(16, 40);
  // 收尾：2 月底產生後，被退回的清單全部重送、沒進清單的都帶入（3 月底再跑一次，收 2 月底最後一刻的）
  ['DZY904', 'DZY905', 'DZY906'].forEach((e) => { staff(e)[C.status] = 'active'; });
  at('2027-02-28 23:30'); gen(); at('2027-03-31 23:30'); gen();
  for (let guard = 0; guard < 4; guard++) lists().filter((l) => l.status === 'rejected').forEach((l) => { const y = post(app, l.emp, 'apvAdvMonthlyResend', { id: l.id, rev: Number(l.rev), note: '已處理' }); if (!y.ok || lists().find((z) => z.id === l.id).status === 'rejected') fail('被退回的清單卡住', [seed, l.id, y]); });
  at('2027-04-30 23:30'); gen();
  const seen = check();
  const live = forms().filter((f) => f.type === 'advance' && COUNTED.includes(f.status));
  live.forEach((f) => { if (!seen[f.id + '#' + f.rev]) fail('有效的單沒進任何清單', [seed, f.id, f.rev, log]); });
  const all = lists().map((l) => view(l.id)), want = live.reduce((t, f) => t + Number(f.amount), 0), got = all.reduce((t, l) => t + l.total_valid, 0);
  if (got !== want) fail('各清單 total_valid 總和不等於有效單金額', [seed, got, want]);
  rowsOf(app, 'apv_events').filter((e) => e.form_id.startsWith('ADM-') && e.action === 'approve').forEach((e) => { if (lists().find((l) => l.id === e.form_id).emp === e.actor) fail('送件人自己核准', [seed, e.form_id]); });
  const keys = {}, raw = {};
  lists().forEach((l) => { const k = [l.emp, l.month, l.unit, l.dept].join('|'); if (keys[k]) fail('同人同月同單位兩張', [seed, k]); keys[k] = 1; });
  rowsOf(app, 'apv_adv_monthly_items').filter((i) => i.list_id).forEach((i) => { const k = [i.list_id, i.list_rev, i.form_id, i.form_rev].join('|'); if (raw[k]) fail('明細表有重複列', [seed, k]); raw[k] = 1; if (i.moved) stat.moved++; });
  if (app.props.APV_ADV_MATRIX_ON === '1') senders.filter((e) => !transferred[e]).forEach((e) => { const ms = lists().filter((l) => l.emp === e).map((l) => l.month); if (new Set(ms).size !== ms.length) fail('沒調動過卻分成兩張', [seed, e, ms]); });
  stat.lists += lists().length; stat.split += lists().filter((l) => /-\d+$/.test(l.id)).length; stat.voided += lists().filter((l) => l.status === 'voided').length;
}
for (let i = 0; i < RUNS; i++) { try { oneRun(SEED + i * 7919); } catch (e) { fail('測試本身出錯', [SEED + i * 7919, String(e.stack).slice(0, 400)]); } }
console.error = showErr;
console.log('組數', RUNS, '種子', SEED, J(stat));
const KINDS = ['能看能簽的人對某一筆沒資格', '看得到但不是任何一關的簽核人', '簽完的清單有一筆沒有夠格的人簽過', '有效的單沒進任何清單', '同一次送出進兩列', 'total_valid 不等於有效單總和', '各清單 total_valid 總和不等於有效單金額', '看到原本無權看的單', '由無權的人簽', '送件人自己核准', '送件人是自己清單的簽核人',
  '收進比送出還早的月份', '同人同月同單位兩張', '沒調動過卻分成兩張', '明細表有重複列', '被退回的清單卡住', '空清單還要人簽', 'valid 標錯', '拿到凍結版以外的內容', 'superseded 標錯', '給了看不到的清單編號', '列表看得到卻打不開', '產生失敗', '候選人簽不了', '送不出去', '測試本身出錯'];
KINDS.forEach((k) => { if (bad[k]) console.log('  例：' + J(bad[k][0]).slice(0, 700)); ok(!bad[k], `${RUNS} 組隨機時序：沒有「${k}」` + (bad[k] ? `（${bad[k].length} 次）` : '')); });
ok(RUNS < 300 || ['split', 'moved', 'voided', 'crash', 'resend', 'transfer', 'sign', 'hidden', 'unfit', 'peer', 'stuck'].every((k) => stat[k] >= 50), '各種情況都真的有發生（不是空跑）', stat);
done();
