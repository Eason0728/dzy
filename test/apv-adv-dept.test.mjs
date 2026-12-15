// node test/apv-adv-dept.test.mjs —— 總部「部門同仁」的個人代墊一律給自己部門的總監（2026-12-15 主管：「每個部門都是給自己部門總監簽」）
// 契約：docs/approvals/adv-matrix.md 第 1、1.2、1.6 節。期望值照規則手寫（不是從程式常數推出來的）。
// 舊快照相容：test/fixtures/apv-adv-legacy-routes.json 是拿改版前（origin/main 7092103）的 .gs 送單、逐關簽出來的：
//   mkdir -p /tmp/old && git archive 7092103 apps-script/platform | tar -x -C /tmp/old && node test/apv-adv-dept.test.mjs --write /tmp/old/apps-script/platform
// ⚠ 姓名、編號全是假資料；dzy 是 public repo。
'use strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freshApp, peopleWith, J, eq, counter, post, send, resubmit, decide, formRow, eventsOf, rowsOf, tp } from './fixtures/apv-adv-harness.mjs';

const LEGACY = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'apv-adv-legacy-routes.json');

// 多加的假人員：資訊部（同仁＋總監）、行銷部（同仁＋總監）、管理部同仁（管理部不設總監）、加盟部同仁（加盟部只有兼任總監）、沒有部門的部門同仁
const EXTRA = [
  ['DZY940', '測試甲一', 'staff', 'dzy-hq', 'it', 'hs'],
  ['DZY941', '測試甲二', 'staff', 'dzy-hq', 'it', 'hm'],
  ['DZY942', '測試甲三', 'staff', 'dzy-hq', 'marketing', 'hs'],
  ['DZY943', '測試甲四', 'staff', 'dzy-hq', 'marketing', 'hm'],
  ['DZY944', '測試甲五', 'staff', 'dzy-hq', 'mgmt', 'hs'],
  ['DZY945', '測試甲六', 'staff', 'dzy-hq', 'franchise', 'hs'],
  ['DZY946', '測試甲七', 'staff', 'dzy-hq', 'it', 'hs', { extra: 'franchise:hm' }],   // 資訊部同仁、兼任加盟部總監（兼任不算）
  ['DZY947', '測試甲八', 'staff', 'dzy-hq', '', 'hs']
];
/** 名單：chg＝{編號: null（拿掉）或 [單位,部門,職稱,選項]}（基本名單與上面多加的人都適用）；add＝再多加的人 */
const PPL = (chg, add) => { chg = chg || {}; return peopleWith(chg, EXTRA.filter((p) => chg[p[0]] !== null).map((p) => (chg[p[0]] ? [p[0], p[1], p[2]].concat(chg[p[0]]) : p)).concat(add || [])); };

const { ok, done } = counter();
const labels = (r) => r.steps.map((s) => s.label);
function run(app, emp, amount) {
  const s = send(app, emp, amount);
  if (!s.ok) return { error: s.error, s };
  const who = [];
  for (let n = 0; n < 8; n++) {
    const g = post(app, 'admin', 'apvGet', { id: s.data.id }).data.form;
    if (g.status !== 'signing') break;
    const cs = g.route.steps[g.step].candidates;
    who.push(cs.map((c) => c.emp).join('/'));
    const d = decide(app, cs[0].emp, s.data.id, 'approve');
    if (!d.ok) throw new Error(J(d));
  }
  const f = post(app, 'admin', 'apvGet', { id: s.data.id }).data.form;
  return { labels: labels(s.data.route), who, status: f.status, route: f.route, id: s.data.id, s };
}
const trail = (r) => r.route.steps.map((s) => s.label + ':' + (s.status === 'done' ? s.by + (s.dup ? '*' : '') + (s.self ? '(本人)' : '') : s.status)).join(' > ');

// ===== 產生舊快照對照檔（只在 --write 時）=====
const LEGACY_CASES = [
  // [代號, 送件人, 金額, APV_ADV_HEADS]
  ['L1 訓練專員 3,000', 'DZY914', 3000, ''],
  ['L2 工程主任 8,001', 'DZY917', 8001, ''],
  ['L3 採購部同仁（舊：專案經理表→財務主管）3,000', 'DZY907', 3000, ''],
  ['L4 財務部同仁 8,001、財務指定總經理', 'DZY909', 8001, 'fin:DZY904'],
  ['L5 人資部同仁 3,000、三關都指定', 'DZY911', 3000, 'training:DZY915,eng:DZY905,fin:DZY904'],
  ['L6 採購部同仁 5,000', 'DZY907', 5000, '']
];
function legacyWalk(app, emp, amount) {
  const s = send(app, emp, amount);
  if (!s.ok) throw new Error('送單失敗 ' + J(s));
  const route_json = formRow(app, s.data.id).route_json;
  const cands = [], who = [];
  for (let n = 0; n < 8; n++) {
    const g = post(app, 'admin', 'apvGet', { id: s.data.id }).data.form;
    if (g.status !== 'signing') break;
    const cs = g.route.steps[g.step].candidates.map((c) => c.emp);
    cands.push(cs);
    who.push(cs[0]);
    decide(app, cs[0], s.data.id, 'approve');
  }
  const f = post(app, 'admin', 'apvGet', { id: s.data.id }).data.form;
  return { route_json, cands, who, status: f.status };
}
const wi = process.argv.indexOf('--write');
if (wi !== -1) {
  const dir = path.resolve(process.argv[wi + 1]);
  const out = {};
  LEGACY_CASES.forEach(([k, emp, amt, heads]) => { out[k] = legacyWalk(freshApp({ dir, on: '1', heads: heads || undefined }), emp, amt); });
  fs.writeFileSync(LEGACY, JSON.stringify(out, null, 1) + '\n');
  console.log('寫好 ' + LEGACY);
  process.exit(0);
}

// ===== 1. 各部門同仁 × 金額邊界 → 第一關是自己部門的總監 =====
{
  const C = '執行長', G = '總經理';
  // [部門名稱, 送件人, 第一關名稱, 第一關由誰簽（手寫）]
  const DEPTS = [
    ['資訊部', 'DZY940', '資訊部總監', 'DZY941'],
    ['行銷部', 'DZY942', '行銷部總監', 'DZY943'],
    ['採購部', 'DZY907', '採購部總監', 'DZY908'],
    ['財務部', 'DZY909', '財務部總監', 'DZY912'],
    ['訓練部', 'DZY914', '訓練部總監', 'DZY915'],
    ['工程部', 'DZY917', '工程部總監', 'DZY921']
  ];
  const app = freshApp({ on: '1', people: PPL() });
  const c = app.sb.apvEnter_Anon_();
  DEPTS.forEach(([dn, emp, X]) => [[1, [X]], [500, [X]], [3000, [X]], [3001, [X, C]], [8000, [X, C]], [8001, [X, C, G]], [30001, [X, C, G]]].forEach(([amt, want]) => {
    const r = app.sb.apvRouteFor_(c, { type: 'advance', sender: emp, subject: '' }, '', amt, null, null, false);
    ok(r.ok && r.eff.route.matrix.table === 'dept' && r.eff.route.matrix.name === '部門同仁' && eq(labels(r.eff.route), want) && r.eff.status === 'signing',
      `${dn}同仁 ${amt} → ${want.join('、')}`, r.eff && [r.eff.route.matrix, labels(r.eff.route)]);
  }));
  DEPTS.forEach(([dn, emp, X, head]) => {
    const a = run(app, emp, 500);
    ok(eq(a.who, [head]) && a.status === 'handling' && a.route.steps[0].role === 'adv_dept' && a.route.steps[0].scope === 'dzy-hq/' + a.route.matrix.dept, `${dn}同仁 500：只有${X}簽 → 待出帳`, trail(a));
    const b = run(app, emp, 8001);
    ok(eq(b.who, [head, 'DZY905', 'DZY904']) && b.status === 'handling' && !b.route.steps.some((s) => s.role === 'fin_head'), `${dn}同仁 8,001：${X} → 執行長 → 總經理，沒有財務部主管`, trail(b));
  });
  const p = run(app, 'DZY907', 3000);
  ok(!p.route.steps.some((s) => s.by === 'DZY912'), '採購部同仁不再給財務部總監簽（規則變動）', trail(p));
  const f = run(app, 'DZY909', 3000);
  ok(eq(f.who, ['DZY912']) && trail(f) === '財務部總監:DZY912', '財務部同仁：仍是財務部總監（同現況）', trail(f));
}

// ===== 2. 沒有總監、只有兼任、沒有部門、管理部 =====
{
  const app = freshApp({ on: '1', people: PPL() });
  const hr = run(app, 'DZY911', 3000);
  ok(trail(hr) === '人資部總監:skipped > 執行長:DZY905' && hr.status === 'handling', '人資部沒有主要總監：略過 → 執行長', trail(hr));
  ok(eventsOf(app, hr.id).some((e) => e.action === 'skip' && e.note === '人資部總監 找不到合格的人，改找執行長'), '　略過紀錄寫「人資部總監」', eventsOf(app, hr.id).map((e) => e.note));
  const hr2 = run(app, 'DZY911', 3001);
  ok(trail(hr2) === '人資部總監:skipped > 執行長:DZY905' && hr2.status === 'handling', '人資部 3,001：第一關略過、執行長簽（本來就要執行長）', trail(hr2));
  const fr = run(app, 'DZY945', 3000);
  ok(trail(fr) === '加盟部總監:skipped > 執行長:DZY905', '加盟部只有兼任總監（資訊部同仁兼任）：兼任不算 → 略過給執行長', trail(fr));
  const mg = run(app, 'DZY944', 3000);
  ok(trail(mg) === '管理部總監:skipped > 執行長:DZY905', '管理部不設總監：略過給執行長', trail(mg));
  const mg2 = run(app, 'DZY944', 8001);
  ok(trail(mg2) === '管理部總監:skipped > 執行長:DZY905 > 總經理:DZY904', '管理部 8,001：略過 → 執行長 → 總經理', trail(mg2));
  const nd = run(app, 'DZY947', 3000);
  ok(nd.route.matrix.table === 'dept' && trail(nd) === '部門總監:skipped > 執行長:DZY905', '總部同仁沒有填部門：不猜部門 → 略過給執行長', trail(nd));
  // 部門停用：org 把資訊部停用 → 資訊部總監這一關沒人
  const off = freshApp({ on: '1', people: PPL() });
  const orow = off.sheets.org._data.find((r) => r[0] === 'dept' && r[1] === 'it');
  orow[7] = 'FALSE';
  ok(trail(run(off, 'DZY940', 3000)) === '資訊部總監:skipped > 執行長:DZY905', '部門停用：該部門總監這一關視為沒人 → 執行長');
  // 最高一級沒人時往上補到底
  const none = freshApp({ on: '1', people: PPL({ DZY905: null, DZY904: null, DZY906: null }) });
  ok(send(none, 'DZY944', 500).data.status === 'exception', '管理部同仁、執行長以上都沒人 → 找不到簽核人（不會無人簽就通過）');
  const noCeo = freshApp({ on: '1', people: PPL({ DZY905: null }) });
  ok(trail(run(noCeo, 'DZY911', 3000)) === '人資部總監:skipped > 執行長:skipped > 總經理:DZY904', '人資部沒有總監、也沒有執行長 → 總經理');
}

// ===== 3. 指定簽核人 APV_ADV_HEADS：接受任何啟用中的總部部門 =====
{
  const a = freshApp({ on: '1', heads: 'it:DZY943', people: PPL() });
  const r = run(a, 'DZY940', 3000);
  ok(eq(r.who, ['DZY943']) && r.route.steps[0].label === '資訊部總監', '資訊部指定一位（不是資訊部的人也可以）：只認他，不找資訊部主要總監', trail(r));
  ok(eq(run(a, 'DZY942', 3000).who, ['DZY943']) && eq(run(a, 'DZY914', 3000).who, ['DZY915']), '　其他部門照主要總監');
  const hr = freshApp({ on: '1', heads: 'hr:DZY912', people: PPL() });
  ok(eq(run(hr, 'DZY911', 3000).who, ['DZY912']), '人資部沒有總監、指定財務部總監代簽：只認他');
  // 指定人有問題：視為沒人、帶警示、往上，不默默改找部門主要總監
  [['查無此人', 'it:DZY999', 'head_not_found'], ['未開通', 'it:DZY927', 'head_inactive'], ['不在職', 'it:DZY941', 'head_inactive', { DZY941: ['dzy-hq', 'it', 'hm', { status: 'left' }] }],
    ['編號格式錯', 'it:941', 'head_bad_format'], ['同部門寫兩次', 'it:DZY941,it:DZY943', 'head_bad_format'], ['部門代碼打錯', 'itt:DZY941', 'head_bad_format']].forEach(([n, heads, code, chg]) => {
    const ap = freshApp({ on: '1', heads, people: PPL(chg) });
    const x = run(ap, 'DZY940', 3000);
    ok(!x.error && trail(x) === '資訊部總監:skipped > 執行長:DZY905' && x.route.steps[0].warn === code, `資訊部指定人${n}（${heads}）→ 視為沒人、執行長簽、警示 ${code}`, x.error || [trail(x), x.route.steps[0].warn]);
  });
  // 整段有看不懂的部門代碼：所有沒正確指定的部門都視為格式錯（保守，同現行）
  const junk = freshApp({ on: '1', heads: 'it:DZY941,xyz:DZY943', people: PPL() });
  ok(eq(run(junk, 'DZY940', 3000).who, ['DZY941']) && trail(run(junk, 'DZY942', 3000)) === '行銷部總監:skipped > 執行長:DZY905' && run(junk, 'DZY914', 3000).route.steps[0].warn === 'head_bad_format',
    '有一段看不懂（xyz）：有寫對的資訊部照指定，其餘部門（行銷、訓練）全部視為格式錯、往上');
  // 停用的部門不能指定（視為看不懂）
  const st = freshApp({ on: '1', heads: 'it:DZY941,ops:DZY943', people: PPL() });
  st.sheets.org._data.find((r) => r[0] === 'dept' && r[1] === 'ops')[7] = 'FALSE';
  ok(run(st, 'DZY942', 3000).route.steps[0].warn === 'head_bad_format', '指定到停用的部門（ops）：當成看不懂 → 其餘部門視為格式錯');
  // 舊的三個鍵照舊
  const old = freshApp({ on: '1', heads: 'training:DZY915,eng:DZY905,fin:DZY904', people: PPL() });
  ok(eq(run(old, 'DZY914', 3000).who, ['DZY915']) && trail(run(old, 'DZY917', 8001)) === '工程部總監:DZY905 > 執行長:DZY905* > 總經理:DZY904' && eq(run(old, 'DZY909', 3000).who, ['DZY904']),
    '舊的 training／eng／fin 指定照舊（工程指定執行長：執行長關自動完成）');
  ok(eq(run(old, 'DZY907', 3000).who, ['DZY908']), '　採購部同仁不受財務指定影響（改給採購部總監）');
  // 送件人本人就是被指定的人
  const self = freshApp({ on: '1', heads: 'it:DZY940', people: PPL() });
  const se = run(self, 'DZY940', 3000);
  ok(trail(se) === '資訊部總監:skipped > 執行長:DZY905' && se.route.steps[0].self_skip === true, '送件人本人就是資訊部指定人：自己那關略過 → 執行長', trail(se));
  ok(eventsOf(self, se.id).some((x) => x.note === '資訊部總監 就是送件人本人，不能簽自己的單，改找執行長'), '　紀錄寫明是本人');
  ok(trail(run(self, 'DZY940', 8001)) === '資訊部總監:skipped > 執行長:DZY905 > 總經理:DZY904', '　8,001：自己那關略過，其餘照簽');
  // 換指定：還沒簽的關由新的人簽
  const chg = freshApp({ on: '1', heads: 'it:DZY943', people: PPL() });
  const cs = send(chg, 'DZY940', 3000);
  chg.props.APV_ADV_HEADS = 'it:DZY941';
  ok(decide(chg, 'DZY943', cs.data.id, 'approve').ok === false && decide(chg, 'DZY941', cs.data.id, 'approve').ok, '指定換人：還沒簽的關由新指定的人簽');
}

// ===== 4. 兩位總監、預覽、核決權限頁 =====
{
  const app = freshApp({ on: '1', people: PPL({}, [['DZY948', '測試甲九', 'staff', 'dzy-hq', 'it', 'hm']]) });
  const pv = post(app, 'DZY940', 'apvRoutePreview', { type: 'advance', amount: 5000 }).data;
  ok(pv.matrix.table === 'dept' && pv.matrix.name === '部門同仁' && eq(pv.matrix.ladder, [{ max: 3000, role: 'adv_dept', label: '資訊部總監' }, { max: 8000, role: 'ceo', label: '執行長' }, { max: null, role: 'gm', label: '總經理' }]) && pv.matrix.at === 1,
    '預覽：部門同仁表的階梯寫「資訊部總監」、5,000 落在第 2 級', pv.matrix);
  ok(pv.steps[0].warn === 'multi' && eq(pv.steps[0].candidates.map((p) => p.emp), ['DZY941', 'DZY948']) && !J(pv.matrix).includes('測試'), '資訊部兩位主要總監：都列、帶 multi；階梯不含人名', pv.steps[0]);
  const s = send(app, 'DZY940', 3000);
  ok(decide(app, 'DZY948', s.data.id, 'approve').data.status === 'handling', '任一位簽就過');
  const adv = post(app, 'admin', 'apvThresholdGet').data.adv;
  ok(eq(adv.tables.map((t) => t.key), ['store', 'area', 'dept', 'director']) && adv.tables[2].name === '部門同仁' && eq(adv.tables[2].rows.map((r) => r.signers.map((x) => x.label).join('→')), ['部門總監', '部門總監→執行長', '部門總監→執行長→總經理']),
    '核決權限頁：四張表，部門同仁表 3,000／8,000／以上', adv.tables);
  const hd = (d) => adv.heads.find((h) => h.dept === d);
  ok(eq(adv.heads.map((h) => h.dept), ['fin', 'hr', 'it', 'eng', 'franchise', 'purchase', 'ops', 'training', 'marketing', 'mgmt', 'branddev']), '各部門總監：每個啟用中的總部部門一列（照組織順序）', adv.heads.map((h) => h.dept));
  ok(hd('it').label === '資訊部總監' && hd('it').emp_no === '' && hd('it').people.length === 2 && hd('it').ok === true && hd('it').source === 'dept_head', '　資訊部兩位：不自行挑一位');
  ok(hd('mgmt').ok === false && hd('mgmt').source === 'none' && hd('purchase').emp_no === 'DZY908' && hd('hr').ok === false, '　管理部、人資部沒有總監 → ok=false；採購部＝主要總監');
  ok(adv.warnings.some((w) => w.code === 'multi' && w.role === 'adv_dept' && w.label === '資訊部總監') && adv.warnings.some((w) => w.code === 'vacant' && w.label === '人資部總監')
    && !adv.warnings.some((w) => w.label === '品牌發展部總監'), '　警示：資訊部兩位、人資部沒人（有部門同仁才提醒；品牌發展部沒有同仁不提醒）', adv.warnings);
  ok(adv.on === true && adv.travel_on === false, '　差旅開關狀態一併給（沒開＝false）');
}

// ===== 5. 送出後調動、退回再送 =====
{
  const app = freshApp({ on: '1', people: PPL() });
  const s = send(app, 'DZY940', 3000), id = s.data.id;
  const row = app.sheets.staff._data.find((r) => r[app.sb.STF_COL.emp_no] === 'DZY940');
  row[app.sb.STF_COL.dept] = 'marketing';                                          // 送出後調到行銷部
  const g = post(app, 'admin', 'apvGet', { id }).data.form;
  ok(eq(g.route.steps[0].candidates.map((p) => p.emp), ['DZY941']) && post(app, 'DZY943', 'apvGet', { id }).ok === false, '送出後調部門：未簽的關仍由送出時部門（資訊部）的總監簽，新部門總監看不到', g.route.steps[0]);
  decide(app, 'DZY941', id, 'reject', '補說明');
  const r = resubmit(app, 'DZY940', id, 3000);
  ok(r.ok && r.data.route.matrix.dept === 'marketing' && r.data.route.steps[0].label === '行銷部總監' && decide(app, 'DZY943', id, 'approve').data.status === 'handling', '退回再送：照再送當下的部門（行銷部總監）', r.data && r.data.route);
}

// ===== 6. 舊快照相容：改版前送出的單（adv_train／adv_eng／adv_fin）照舊找到同一位 =====
{
  const gold = JSON.parse(fs.readFileSync(LEGACY, 'utf8'));
  // 手寫的期望（改版前的規則）：每一關由誰簽
  const WANT = {
    'L1 訓練專員 3,000': [['adv_train'], ['DZY915']],
    'L2 工程主任 8,001': [['adv_eng', 'ceo', 'gm'], ['DZY921', 'DZY905', 'DZY904']],
    'L3 採購部同仁（舊：專案經理表→財務主管）3,000': [['adv_fin'], ['DZY912']],
    'L4 財務部同仁 8,001、財務指定總經理': [['adv_fin', 'ceo', 'gm'], ['DZY904', 'DZY905']],
    'L5 人資部同仁 3,000、三關都指定': [['adv_fin'], ['DZY904']],
    'L6 採購部同仁 5,000': [['adv_fin', 'ceo'], ['DZY912', 'DZY905']]
  };
  LEGACY_CASES.forEach(([k, emp, amt, heads]) => {
    const old = gold[k];
    const oldRoute = JSON.parse(old.route_json);
    ok(eq(oldRoute.steps.map((s) => s.role), WANT[k][0]) && eq(old.who, WANT[k][1]), `${k}：對照檔確實是舊規則產生的（${WANT[k][0].join('、')}）`, [oldRoute.steps.map((s) => s.role), old.who]);
    // 新程式：送一張同樣的單（建好附件、版本），再把路線換成改版前凍結的那一份＝「已送出、簽核中」的舊單
    const app = freshApp({ on: '1', heads: heads || undefined, people: PPL() });
    const s = send(app, emp, amt);
    const fs0 = app.sheets.apv_forms._data, hdr = fs0[0], rc = hdr.indexOf('route_json');
    fs0.find((r) => r[0] === s.data.id)[rc] = old.route_json;
    const rv = app.sheets.apv_revisions._data, rh = rv[0];
    rv.find((r) => r[rh.indexOf('form_id')] === s.data.id)[rh.indexOf('route_json')] = old.route_json;
    const cands = [], who = [];
    for (let n = 0; n < 8; n++) {
      const g = post(app, 'admin', 'apvGet', { id: s.data.id }).data.form;
      if (g.status !== 'signing') break;
      const cs = g.route.steps[g.step].candidates.map((c) => c.emp);
      cands.push(cs); who.push(cs[0]);
      decide(app, cs[0], s.data.id, 'approve');
    }
    const f = post(app, 'admin', 'apvGet', { id: s.data.id }).data.form;
    ok(eq(cands, old.cands) && eq(who, old.who) && f.status === old.status && f.status === 'handling' && !f.route.steps.some((x) => x.role === 'adv_dept'),
      `${k}：新程式照舊快照逐關找到同樣的人（${old.who.join('→')}），不會改成部門總監`, { cands, old: old.cands });
  });
  // 舊快照的單，還在簽核中時：改派人選、待辦也照舊
  const app = freshApp({ on: '1', people: PPL() });
  const s = send(app, 'DZY907', 3000);
  const fs0 = app.sheets.apv_forms._data, rc = fs0[0].indexOf('route_json');
  fs0.find((r) => r[0] === s.data.id)[rc] = gold['L3 採購部同仁（舊：專案經理表→財務主管）3,000'].route_json;
  ok(post(app, 'DZY912', 'apvTodo').data.sign.some((f) => f.id === s.data.id) && !post(app, 'DZY908', 'apvTodo').data.sign.some((f) => f.id === s.data.id), '舊單：待辦在財務部總監，不在採購部總監');
  ok(post(app, 'DZY911', 'apvReassign', { id: s.data.id, rev: 1, step: 0, to: 'DZY908', reason: 'x' }).error === 'bad_request' && post(app, 'DZY911', 'apvReassign', { id: s.data.id, rev: 1, step: 0, to: 'DZY905', reason: 'x' }).ok,
    '舊單改派：只能給這一關或更高一級（採購部總監不在舊路線上，不能派；執行長可以）');
}

// ===== 7. 月底彙整清單：同月有舊快照與新規則的單 =====
{
  const gold = JSON.parse(fs.readFileSync(LEGACY, 'utf8'));
  const app = freshApp({ on: '1', monthly: '1', people: PPL() });
  app.now = tp('2026-12-15 10:00');
  const put = (id, k) => { const d = app.sheets.apv_forms._data, rc = d[0].indexOf('route_json'); d.find((r) => r[0] === id)[rc] = gold[k].route_json;
    const rv = app.sheets.apv_revisions._data, rh = rv[0]; rv.find((r) => r[rh.indexOf('form_id')] === id)[rh.indexOf('route_json')] = gold[k].route_json; };
  const o1 = send(app, 'DZY907', 3000).data.id; put(o1, 'L3 採購部同仁（舊：專案經理表→財務主管）3,000');
  const n1 = send(app, 'DZY907', 2000).data.id;
  const o2 = send(app, 'DZY914', 3000).data.id; put(o2, 'L1 訓練專員 3,000');
  const n2 = send(app, 'DZY914', 1000).data.id;
  app.now = tp('2026-12-31 23:30');
  const r = app.sb.apvAdvMonthlyRun_();
  const L = (emp) => post(app, 'admin', 'apvAdvMonthlyGet', { id: 'ADM-202612-' + emp }).data.list;
  const p = L('DZY907'), t = L('DZY914');
  ok(r.ok && eq(p.steps.map((x) => x.label), ['財務部總監', '採購部總監']) && eq(p.steps.map((x) => x.candidates.map((c) => c.emp)), [['DZY912'], ['DZY908']]),
    '採購部同仁：舊單要財務部總監、新單要採購部總監 → 清單兩位都簽（各單所需角色的聯集）', p && p.steps);
  ok(eq(p.items.map((i) => i.need.map((n) => n.label).join()), ['財務部總監', '採購部總監']), '　明細：每筆需要誰寫中文（採購部總監，不是「部門總監」）', p.items.map((i) => i.need));
  ok(eq(t.steps.map((x) => x.label), ['訓練部總監', '訓練部總監']) && eq(t.steps.map((x) => x.role), ['adv_train', 'adv_dept']), '訓練專員：舊單（adv_train）＋新單（adv_dept）都是訓練部總監、同一人', t.steps);
  ok(post(app, 'DZY915', 'apvAdvMonthlyDecide', { id: t.id, rev: t.rev, step: t.step, decision: 'approve', note: '' }).data.status === 'done', '　他簽一次，第二關自動完成 → 清單完成');
  ok(eventsOf(app, t.id).some((e) => e.note === '前面的關已簽過，訓練部總監這一關自動完成'), '　自動完成紀錄寫「訓練部總監」');
}
done();
