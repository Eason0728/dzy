// test/eng-perms.mock.test.mjs —— 工程部門權限：三種身分看到的欄位不同，一律後端裁（2026-12-25）
// 身分：工（platform.eng-edit）、營（eng-ops）、財（eng-fin）、營＋財聯集、沒碼、不相干部門、管理者。
// 做法：種一個什麼都有的專案（加盟主、廠商、金額、日誌、點交、圖面），每個身分打每支讀取 action，**掃回應全文**；
//      再數每張分頁被讀的次數，證明營、財的讀取路徑根本沒去讀不該看的表（不是讀了再刪）。
// ⚠ dzy 是公開 repo：全部假資料（示範竹北店、示範加盟主甲、0900-000-001、示範水電行）。
'use strict';

import { buildWorld, DEMO_PLANS, rid } from './eng-world.mjs';

let passed = 0, failed = 0;
function ok(cond, label, extra) {
  if (cond) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra).slice(0, 1500) : '')); }
}

const w = buildWorld();
const T = (k) => w.T(k);
const P = (a, p, who) => w.post(a, p, who === 'admin' ? w.admin : who === 'anon' ? '' : T(who));
let N = 0;
const nid = (pre) => rid(pre, ++N);
ok(w.post('engSetup', {}, w.admin).ok, '[前置] 初始化');

// ── 種資料（用工的身分，全部走真的 action）──
const pid = nid('EP');
const cr = P('engProjectCreate', { id: pid, store_name: '示範竹北店', brand: 'mala', kind: '加盟店', budget: 2800000, owner: { name: '示範加盟主甲', phone: '0900-000-001' }, plans: DEMO_PLANS.slice(), use_tpl: true }, 'eng1');
ok(cr.ok, '[前置] 建專案', cr);
let g = cr.data.project;
const dl = P('engStationPlan', { project_id: pid, idx: 2, plan: '2026-11-20', reason: '圖面調整，順延三天', ver: g.ver }, 'eng1');
ok(dl.ok, '[前置] 延後一次（營要看得到延後原因）', dl);
const cid = nid('EC');
ok(P('engChangeCreate', { id: cid, project_id: pid, title: '加裝冷藏櫃電源', amount: 38000, days: 2, vendor: '示範水電行' }, 'eng1').ok, '[前置] 開變更單（廠商示範水電行、38,000）');
const doc = w.upload('eng1', 'doc');
ok(P('engChangeSign', { id: cid, ver: 1, signed_on: '2026-12-24', files: [doc] }, 'eng1').ok, '[前置] 簽回');
ok(P('engBillAdd', { id: nid('EB'), project_id: pid, billed_on: '2026-12-10', amount: 1120000, note: '第一期款' }, 'eng1').ok, '[前置] 已請款 1,120,000');
ok(P('engDiarySave', { id: nid('ED'), project_id: pid, date: '2026-12-23', trades: ['空調'], note: '骨架完成', issue: '', photos: [w.upload('eng1')] }, 'eng1').ok, '[前置] 日誌');
const hs = P('engHvStart', { project_id: pid, ver: P('engProjectGet', { id: pid }, 'eng1').data.ver, items: [{ area: '吧台', name: '檯面' }] }, 'eng1');
ok(hs.ok, '[前置] 開始點交', hs);
const it = hs.data.project.handover.items[0];
ok(P('engHvItemCheck', { id: it.id, ver: it.ver, result: 'bad', photos: [w.upload('eng1')], defect: { text: '檯面有刮痕', vendor: '示範木作行', due: '2026-12-30' } }, 'eng1').ok, '[前置] 點交不合格＋缺失');
const folder = 'P:' + pid;
ok(P('engDocAdd', { id: nid('EV'), folder, cat: 'plan', title: '平面配置圖', file_id: w.upload('eng1', 'doc') }, 'eng1').ok, '[前置] 圖面');
const fullProj = P('engProjectGet', { id: pid }, 'eng1').data;
ok(Object.keys(fullProj).indexOf('owner') !== -1 && fullProj.changes.length === 1 && fullProj.bills.length === 1 && fullProj.diary.length === 1 && fullProj.handover.items.length === 1 && fullProj.docs !== undefined, '[前置] 工看得到全部（owner、changes、bills、diary、handover、docs）', Object.keys(fullProj));

// ── 每支讀取 action 的標準 payload ──
const READS = {
  engMe: {}, engProjectList: {}, engProjectGet: { id: pid }, engTodoList: {}, engTplGet: {},
  engDocFolders: {}, engDocList: { folder }, engAlerts: {}, engHistory: { project_id: pid }
};
const READ_NAMES = Object.keys(READS);
// 誰可以打哪幾支（其餘都要 forbidden）
const ALLOW = {
  eng1: READ_NAMES.slice(),
  admin: READ_NAMES.slice(),
  ops: ['engMe', 'engProjectList', 'engProjectGet', 'engTodoList', 'engAlerts'],
  fin: ['engMe', 'engProjectList', 'engProjectGet', 'engAlerts'],
  both: ['engMe', 'engProjectList', 'engProjectGet', 'engTodoList', 'engAlerts'],
  plain: [],
  other: []
};

const MONEY_TEXT = ['2800000', '2,800,000', '38000', '38,000', '1120000', '1,120,000'];
const OWNER_TEXT = ['示範加盟主甲', '0900-000-001', '0900-'];
const VENDOR_TEXT = ['示範水電行', '示範木作行'];
const keyRe = (k) => new RegExp('"' + k + '"\\s*:');
const AMOUNT_RE = /NT\$|\$\s?\d|\d{1,3}(,\d{3})+|\d{5,}/;   // 金額樣式：千分位、NT$、五位數以上（編號 EP-…-0001 只有四位）

const STAFF_TEXT = ['示範工程師甲', '示範工程師乙', '示範工程己'];   // engMe.staff（負責工程師選單）會列的工程部同仁姓名：只有工程部看得到（2026-12-25）
const scan = {};   // who → { action → 回應全文 }
const BOTH_TABLES_NEVER = ['eng_owners', 'eng_diary', 'eng_hv_items', 'eng_defects', 'eng_docs'];
const NEVER_READ = {
  ops: BOTH_TABLES_NEVER.concat(['eng_changes', 'eng_bills', 'eng_files']),
  fin: BOTH_TABLES_NEVER.concat(['eng_todos']),
  both: BOTH_TABLES_NEVER
};
const readsSeen = { ops: {}, fin: {}, both: {} };

for (const who of Object.keys(ALLOW)) {
  scan[who] = {};
  for (const a of READ_NAMES) {
    w.app.counters.reads = {};
    const r = P(a, READS[a], who);
    const text = JSON.stringify(r);
    scan[who][a] = text;
    if (readsSeen[who]) Object.keys(w.app.counters.reads).forEach((k) => { readsSeen[who][k] = (readsSeen[who][k] || 0) + w.app.counters.reads[k]; });
    if (ALLOW[who].indexOf(a) !== -1) ok(r.ok === true, '[' + a + '] ' + who + ' 可以打', r);
    else ok(r.ok === false && r.error === 'forbidden', '[' + a + '] ' + who + ' → forbidden', r);
  }
}
ok(P('engProjectList', {}, 'anon').error === 'unauthorized' && READ_NAMES.every((a) => P(a, READS[a], 'anon').error === 'unauthorized'), '[讀取] 沒登入打每支讀取都 → unauthorized');

// ── 沒碼、不相干：回應全文一個字都沒有專案資料 ──
for (const who of ['plain', 'other']) {
  const all = Object.values(scan[who]).join('\n');
  ok(!/示範|竹北|0900|EP-|2800000|38000/.test(all) && READ_NAMES.every((a) => !keyRe('data').test(scan[who][a])), '[權限] ' + who + '：九支讀取的回應全文沒有任何專案資料');
}

// ── 營 ──
{
  const all = READ_NAMES.map((a) => scan.ops[a]).join('\n');
  ok(MONEY_TEXT.every((m) => all.indexOf(m) === -1) && !AMOUNT_RE.test(all.replace(/EMJ3K\d+|ET-[0-9A-Z-]+|EP-[0-9A-Z-]+/g, '')), '[權限] 營：全部讀取回應全文沒有金額（預算、變更、已請款，也沒有千分位或 NT$ 樣式）', all.match(AMOUNT_RE));
  ok(OWNER_TEXT.every((m) => all.indexOf(m) === -1), '[權限] 營：沒有加盟主姓名、電話、0900-');
  ok(VENDOR_TEXT.every((m) => all.indexOf(m) === -1), '[權限] 營：沒有廠商名（變更單廠商、缺失廠商）');
  ok(['owner', 'changes', 'bills', 'diary', 'handover', 'docs', 'budget', 'billed', 'sum', 'vendor', 'amt', 'phone'].every((k) => !keyRe(k).test(all)), '[權限] 營：沒有 owner、changes、bills、diary、handover、docs、budget、billed、sum、vendor、amt 這些鍵');
  const pj = JSON.parse(scan.ops.engProjectGet).data;
  ok(pj.todos.length > 0 && pj.stations.length === 8 && pj.can.edit === false && pj.stations[1].why.indexOf('順延') !== -1, '[權限] 營：看得到進度、待辦、站別與延後原因；can.edit false', pj.can);
  ok(JSON.parse(scan.ops.engProjectList).data.kpis.waitN === undefined && JSON.parse(scan.ops.engProjectList).data.kpis.billedTotal === undefined, '[權限] 營：kpis 沒有財務欄位');
  ok(keyRe('quoteFiles').test(all) === false && keyRe('signedFiles').test(all) === false, '[權限] 營：沒有檔案欄位（簽回檔、報價單）');
  const me = JSON.parse(scan.ops.engMe).data;
  ok(me.canUpload === false && me.docCats === undefined && me.limits === undefined && me.trades === undefined, '[權限] 營：engMe 沒有 docCats、limits、trades，canUpload false');
  ok(STAFF_TEXT.every((m) => all.indexOf(m) === -1) && !keyRe('staff').test(all) && !keyRe('pmEmp').test(all) && !('staff' in me) && 'liveAt' in me, '[權限] 營：九支讀取全文沒有 staff 鍵、沒有工程部同仁姓名、沒有 pmEmp；engMe 有 liveAt（只是一個日期）');
  ok(!('hvList' in me) && !keyRe('hvList').test(all) && all.indexOf('招牌與外牆') === -1, '[權限] 營：engMe 與九支讀取全文都沒有 hvList（先看點交清單只給工程部）');
  ok(NEVER_READ.ops.every((t) => !readsSeen.ops[t]), '[權限] 營：九支讀取跑完，這幾張表一次都沒被讀（根本不讀，不是讀了再刪）：' + NEVER_READ.ops.join('、'), readsSeen.ops);
}

// ── 財 ──
{
  const all = READ_NAMES.filter((a) => a !== 'engMe').map((a) => scan.fin[a]).join('\n');   // engMe 的 stations 是「八站名稱清單」（人人一樣），不是專案資料
  ok(OWNER_TEXT.every((m) => all.indexOf(m) === -1), '[權限] 財：沒有加盟主姓名、電話、0900-');
  ok(['owner', 'todos', 'stations', 'diary', 'handover', 'docs', 'phone'].every((k) => !keyRe(k).test(all)), '[權限] 財：沒有 owner、todos、stations、diary、handover、docs 這些鍵');
  const pj = JSON.parse(scan.fin.engProjectGet).data;
  ok(pj.budget === 2800000 && pj.billed === 1120000 && pj.sum.est === 2838000 && pj.changes.length === 1 && pj.changes[0].vendor === '示範水電行' && pj.bills.length === 1 && pj.can.edit === false, '[權限] 財：看得到預算、已請款、變更單（含廠商）、請款；can.edit false', pj);
  ok(pj.changes[0].state === 'signed' && pj.changes[0].signedFiles.length === 1 && pj.changes[0].quoteFiles === undefined, '[權限] 財：只看到簽回檔，沒有廠商報價單（quoteFiles）');
  const k = JSON.parse(scan.fin.engProjectList).data.kpis;
  ok(k.live === undefined && k.firstOpen === undefined && k.overdueN === undefined && k.billedTotal === 1120000, '[權限] 財：kpis 只有財務欄位（沒有 live、firstOpen、逾期）', k);
  const me = JSON.parse(scan.fin.engMe).data;
  ok(me.canUpload === false && me.docCats === undefined && me.limits === undefined && me.trades === undefined, '[權限] 財：engMe 同營');
  ok(JSON.parse(scan.fin.engAlerts).data.items.every((x) => !/逾期|待辦/.test(x.text)), '[權限] 財：首頁提醒沒有工程待辦逾期（只有財務相關）', JSON.parse(scan.fin.engAlerts).data);
  ok(STAFF_TEXT.every((m) => all.indexOf(m) === -1) && !keyRe('staff').test(all) && !keyRe('pmEmp').test(all) && !('staff' in me), '[權限] 財：九支讀取全文沒有 staff 鍵、沒有工程部同仁姓名、沒有 pmEmp');
  ok(!('hvList' in me) && !keyRe('hvList').test(all) && all.indexOf('招牌與外牆') === -1, '[權限] 財：engMe 與九支讀取全文都沒有 hvList');
  ok(NEVER_READ.fin.every((t) => !readsSeen.fin[t]), '[權限] 財：這幾張表一次都沒被讀：' + NEVER_READ.fin.join('、'), readsSeen.fin);
}

// ── 營＋財聯集 ──
{
  const all = READ_NAMES.map((a) => scan.both[a]).join('\n');
  const pj = JSON.parse(scan.both.engProjectGet).data;
  ok(pj.todos.length > 0 && pj.stations.length === 8 && pj.budget === 2800000 && pj.changes.length === 1 && pj.bills.length === 1, '[權限] 營＋財：聯集＝進度、待辦、預算、變更、請款都有', Object.keys(pj));
  ok(OWNER_TEXT.every((m) => all.indexOf(m) === -1) && ['owner', 'diary', 'handover', 'docs'].every((k) => !keyRe(k).test(all)), '[權限] 營＋財：仍然沒有加盟主、日誌、點交、圖面（聯集不會變成工）');
  ok(P('engTodoList', {}, 'both').ok && P('engTplGet', {}, 'both').error === 'forbidden' && P('engDocFolders', {}, 'both').error === 'forbidden' && P('engHistory', { project_id: pid }, 'both').error === 'forbidden', '[權限] 營＋財：工專屬的讀取（範本、圖面、歷史）仍 forbidden');
  ok(pj.can.edit === false && JSON.parse(scan.both.engMe).data.canUpload === false, '[權限] 營＋財：can.edit false、canUpload false');
  ok(STAFF_TEXT.every((m) => all.indexOf(m) === -1) && !keyRe('staff').test(all) && !keyRe('pmEmp').test(all), '[權限] 營＋財：沒有 staff 鍵、工程部同仁姓名、pmEmp');
  ok(!keyRe('hvList').test(all) && !('hvList' in JSON.parse(scan.both.engMe).data) && all.indexOf('招牌與外牆') === -1, '[權限] 營＋財：沒有 hvList');
  ok(NEVER_READ.both.every((t) => !readsSeen.both[t]), '[權限] 營＋財：owner、日誌、點交、缺失、圖面表一次都沒被讀', readsSeen.both);
}

// ── 工、管理者：什麼都看得到；工的 owner 有電話 ──
{
  const e = JSON.parse(scan.eng1.engProjectGet).data, a = JSON.parse(scan.admin.engProjectGet).data;
  ok(e.owner.phone === '0900-000-001' && a.owner.phone === '0900-000-001' && e.can.edit === true && a.can.edit === true, '[權限] 工與管理者：看得到加盟主與電話、can.edit true');
  const es = JSON.parse(scan.eng1.engMe).data.staff, as = JSON.parse(scan.admin.engMe).data.staff;
  ok(Array.isArray(es) && es.length === 3 && STAFF_TEXT.every((n) => es.some((x) => x.name === n)) && Array.isArray(as) && as.length === 3 && JSON.parse(scan.eng1.engProjectGet).data.pmEmp === '', '[權限] 工與管理者：engMe.staff 是工程部三位同仁；專案有 pmEmp（沒指定＝空字串）', es);
  const hvE = JSON.parse(scan.eng1.engMe).data.hvList, hvA = JSON.parse(scan.admin.engMe).data.hvList;
  ok(Array.isArray(hvE) && hvE.length === 12 && hvE.every((x) => Object.keys(x).sort().join() === 'area,name') && Array.isArray(hvA) && hvA.length === 12, '[權限] 工與管理者：engMe.hvList 是預設點交清單 12 項 {area, name}', hvE);
  ok(JSON.parse(scan.eng1.engMe).data.docCats.length === 4 && JSON.parse(scan.admin.engMe).data.canUpload === true, '[權限] 工：engMe 有圖面分類；管理者可以上傳');
}

// ── 寫入類 action：沒權限的人打每一支都被擋，而且一格都沒寫 ──
const WRITES = ['engSetup', 'engProjectCreate', 'engProjectSave', 'engProjectVoid', 'engStationPlan', 'engStationDone', 'engTodoSave', 'engTodoCheck', 'engTodoVoid', 'engTplSave', 'engTplImport',
  'engChangeCreate', 'engChangeSave', 'engChangeSign', 'engChangeNotify', 'engChangeDone', 'engChangeVoid', 'engBillAdd', 'engBillVoid', 'engDiarySave', 'engDiaryVoid', 'engHvStart', 'engHvItemSave',
  'engHvItemVoid', 'engHvItemCheck', 'engDefectFix', 'engDefectRecheck', 'engDocAdd', 'engDocSave', 'engDocVoid', 'engGoLive', 'engPurgeTest', 'engPmSave'];
ok(WRITES.length + READ_NAMES.length === 42, '[登記] 42 支 action＝9 讀取＋33 寫入');
const snap = () => JSON.stringify(Object.keys(w.app.sheets).filter((k) => /^eng_/.test(k)).sort().map((k) => [k, w.app.sheets[k]._rows()]));
// 用「像樣的 payload」：帶了真的 id 與正確的 ver，證明被擋的原因是權限，不是 payload 不合格
const proj = P('engProjectGet', { id: pid }, 'eng1').data;
const todo0 = proj.todos[0];
const REAL = {
  engSetup: {}, engProjectCreate: { id: nid('EP'), store_name: '示範新店', brand: 'mala', kind: '直營店', budget: 1, plans: DEMO_PLANS.slice(), use_tpl: false },
  engProjectSave: { id: pid, ver: proj.ver, store_name: '示範竹北店二' }, engProjectVoid: { id: pid, ver: proj.ver, reason: '測試' },
  engStationPlan: { project_id: pid, idx: 3, plan: '2026-12-30', reason: '測試', ver: proj.ver }, engStationDone: { project_id: pid, idx: 1, done: '2026-11-03', ver: proj.ver },
  engTodoSave: { id: nid('ET'), project_id: pid, text: '新待辦', dept: 'eng', due: '2027-01-02' }, engTodoCheck: { id: todo0.id, done: true, ver: todo0.ver }, engTodoVoid: { id: todo0.id, ver: todo0.ver },
  engTplSave: { items: [{ text: '項目', dept: 'eng', anchorIdx: 1, offset: 0 }], expected_ver: 'tpl-v1' }, engTplImport: { mode: 'preview', text: '項目,負責部門,哪一站,前或後,天數\n甲,工程部,點交,前,3\n', expected_ver: 'tpl-v1' },
  engChangeCreate: { id: nid('EC'), project_id: pid, title: '新單', amount: 100 }, engChangeSave: { id: cid, ver: 1, title: '改' }, engChangeSign: { id: cid, ver: 1, signed_on: '2026-12-24', files: [doc] },
  engChangeNotify: { id: cid, ver: 1 }, engChangeDone: { id: cid, ver: 1, finished_on: '2026-12-24' }, engChangeVoid: { id: cid, ver: 1, reason: '測試' },
  engBillAdd: { id: nid('EB'), project_id: pid, billed_on: '2026-12-10', amount: 100 }, engBillVoid: { id: 'EB-AAAAAA-0001', ver: 1, reason: '測試' },
  engDiarySave: { id: nid('ED'), project_id: pid, date: '2026-12-22', trades: ['空調'], note: '測試' }, engDiaryVoid: { id: 'ED-AAAAAA-0001', ver: 1 }, engHvStart: { project_id: pid, ver: proj.ver },
  engHvItemSave: { id: nid('EH'), project_id: pid, area: '倉庫', name: '門' }, engHvItemVoid: { id: it.id, ver: it.ver }, engHvItemCheck: { id: it.id, ver: it.ver, result: 'ok', photos: [doc] },
  engDefectFix: { id: 'EX-AAAAAA-0001', ver: 1, fixed_on: '2026-12-24' }, engDefectRecheck: { id: 'EX-AAAAAA-0001', ver: 1, pass: true }, engDocAdd: { id: nid('EV'), folder, cat: 'plan', title: '圖', file_id: doc },
  engDocSave: { id: 'EV-AAAAAA-0001', ver: 1, title: '改' }, engDocVoid: { id: 'EV-AAAAAA-0001', ver: 1, reason: '測試' },
  engGoLive: { confirm: '開始正式使用' }, engPurgeTest: { confirm: '清除測試資料' }, engPmSave: { op: 'add', emp: w.people.other.emp }
};
const before = snap();
const ADMIN_ONLY = ['engSetup', 'engGoLive', 'engPurgeTest'];
for (const who of ['plain', 'other', 'ops', 'fin', 'both']) {
  const bad = WRITES.filter((a) => { const r = P(a, REAL[a], who); return !(r.ok === false && r.error === 'forbidden'); });
  ok(bad.length === 0, '[權限] ' + who + '：33 支寫入 action 全部 → forbidden', bad);
}
ok(snap() === before, '[權限] 沒權限的人打完 165 次寫入，eng_* 每一格都沒變');
{
  const bad = WRITES.filter((a) => { const r = P(a, REAL[a], 'anon'); return !(r.ok === false && r.error === 'unauthorized'); });
  ok(bad.length === 0 && snap() === before, '[權限] 沒登入：33 支寫入全部 unauthorized、沒寫', bad);
}
{
  // 工（有 eng-edit 但不是管理者）：管理者專用的三支也要擋
  const bad = ADMIN_ONLY.filter((a) => { const r = P(a, REAL[a], 'eng1'); return !(r.ok === false && r.error === 'forbidden'); });
  ok(bad.length === 0 && snap() === before, '[權限] 工（非管理者）：engSetup、engGoLive、engPurgeTest 一律 forbidden，沒寫', bad);
}
{
  // 工能寫的（不是管理者專用的）：同樣的 payload 不會被權限擋
  const notForbidden = WRITES.filter((a) => ADMIN_ONLY.indexOf(a) === -1).filter((a) => P(a, { id: 'x' }, 'eng1').error === 'forbidden');
  ok(notForbidden.length === 0, '[權限] 工：30 支寫入沒有一支被權限擋掉（被擋也只會是 payload 不合格）', notForbidden);
}

// ── 負責工程師名單管理（engMe pmAdmin）：只有工程部（edit）拿得到；不帶參數時 engMe 的鍵集合不變 ──
{
  const keys = (who) => Object.keys(P('engMe', {}, who).data).sort().join();
  const EDIT_KEYS = 'canUpload,depts,docCats,hvList,isAdmin,limits,live,liveAt,roles,staff,stations,today,trades';
  const VIEW_KEYS = 'canUpload,depts,isAdmin,live,liveAt,roles,stations,today';
  ok(keys('eng1') === EDIT_KEYS && keys('admin') === EDIT_KEYS && keys('ops') === VIEW_KEYS && keys('fin') === VIEW_KEYS && keys('both') === VIEW_KEYS, '[權限] 不帶參數的 engMe：鍵集合跟改動前完全相同（工／管＝13 鍵，營、財、聯集＝8 鍵）', [keys('eng1'), keys('ops')]);
  const withPm = (who) => P('engMe', { pmAdmin: 1 }, who);
  for (const who of ['ops', 'fin', 'both']) {
    const r = withPm(who);
    const j = JSON.stringify(r);
    ok(r.ok && !('pmAdmin' in r.data) && keys(who) === Object.keys(r.data).sort().join() && !/candidates|inEng|示範工程|示範營運丙|示範財務丁|示範營財戊|示範行銷庚/.test(j), '[權限] ' + who + '：帶 pmAdmin:1 呼叫 engMe，沒有 pmAdmin 鍵、整包回應沒有 candidates 或任何同仁姓名', Object.keys(r.data));
  }
  for (const who of ['plain', 'other']) ok(withPm(who).error === 'forbidden', '[權限] ' + who + '：沒有任何 eng 碼，帶 pmAdmin:1 一樣 forbidden');
  const e = withPm('eng1').data, a = withPm('admin').data;
  ok(e.pmAdmin && a.pmAdmin && e.pmAdmin.candidates.length === 7 && Object.keys(e.pmAdmin).sort().join() === 'candidates,extra,hidden' && e.pmAdmin.candidates.every((c) => Object.keys(c).sort().join() === 'dept,emp,inEng,name'), '[權限] 工與管理者帶 pmAdmin:1：candidates 7 位，每筆只有 dept、emp、inEng、name', e.pmAdmin && e.pmAdmin.candidates[0]);
  ok(!/phone|0900|birthday|address|perm|salary/i.test(JSON.stringify(e.pmAdmin)), '[權限] candidates 整包沒有電話、生日、地址、權限、薪資這類字');
}

// ── 新權限碼：預設沒有任何職位拿得到 ──
{
  const rows = w.app.sheets.perm_map._rows();
  ok(rows.filter((r) => r.some((c) => /platform\.eng-/.test(String(c)))).length === 0, '[權限] 跑完 engSetup 與全部操作後，權限對照表找不到任何一列含三個新碼');
  const adminView = P('permMapGet', {}, 'admin');
  ok(adminView.ok && Array.isArray(adminView.data.rules) && !JSON.stringify(adminView.data.rules).includes('platform.eng-') && JSON.stringify(adminView.data.grantable || adminView.data).includes('platform.eng-edit'), '[權限] permMapGet（權限設定畫面讀的）沒有任何預設規則含三個新碼（碼本身有列在可授權清單）');
  // 沒被個別加碼的同仁（含工程部、營運部、財務部的人）都拿不到
  const plainPerms = P('myPerms', {}, 'plain');
  ok(plainPerms.ok && !JSON.stringify(plainPerms.data).includes('platform.eng-'), '[權限] 工程部同仁但沒被開權限的人：myPerms 沒有任何 eng 碼');
  ok(JSON.stringify(P('myPerms', {}, 'eng1').data).includes('platform.eng-edit') && !JSON.stringify(P('myPerms', {}, 'eng1').data).includes('platform.eng-fin'), '[權限] 個別加碼只給到被加的人（eng1 只有 eng-edit）');
}

console.log('\n通過 ' + passed + ' / 失敗 ' + failed + '（共 ' + (passed + failed) + '）');
process.exit(failed ? 1 : 0);
