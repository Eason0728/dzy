// node test/eng-ext.mock.test.mjs —— 工程部門第二～四批的共用地基（apps-script/platform/EngExt.gs；docs/eng/spec-batch2.md 2.3～2.5、3.0、5.1、9.1 R-01～R-07、R-22）
// 重點：開關（試用期非管理者回 not_open）、營／財／沒權限被擋、setup 只補不覆蓋、purge 只清該功能的測試資料（不動第一批與其他功能）、
//      undo、go-live 把關、settings、新綁定類型的檔案讀取、部署後尚未初始化時第一批照常。
// 第二批的廠商、報修 handler（EngVendor.gs／EngRepair.gs，2B 包）還沒進來也能跑：測試資料用 engExtStamp_ 直接寫列。
// ⚠ dzy 是公開 repo：全部假資料（示範竹北店、示範工程師甲、示範水電行）。
'use strict';

import fs from 'node:fs';
import { buildWorld, DEMO_PLANS } from './eng-world.mjs';
import { BATCH_READ_ACTIONS, READ_ACTIONS } from '../platform/dryrun.js';

let passed = 0, failed = 0;
const J = (x) => JSON.stringify(x);
function ok(cond, label, extra) {
  if (cond) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + J(extra).slice(0, 1800) : '')); }
}
const eq = (got, want, label) => ok(J(got) === J(want), label, { got, want });

const w = buildWorld();
const sb = w.sb;
const A = w.admin;
const tok = (who) => (who === 'admin' ? A : who === 'anon' ? '' : w.T(who));
const P = (a, p, who) => w.post(a, p || {}, tok(who || 'admin'));
const rows = (n) => (w.app.sheets[n] ? w.app.sheets[n]._rows() : null);
const snapOf = (names) => J(names.map((n) => [n, rows(n)]));
const FIRST15 = Array.from(sb.ENG_SHEET_ORDER);
const first15 = () => snapOf(FIRST15);
const EXT_TABLES = ['eng_vendors', 'eng_repairs', 'eng_events', 'eng_prices', 'eng_fees', 'eng_stmts', 'eng_equip'];
const settingOf = (key) => { const s = sb.engSetting_(sb.engStore_(), key); return s ? String(s.value) : null; };
const settingKeys = () => sb.engStore_().all('eng_settings').map((s) => s.key);
const NEW20 = ['engExtMe', 'engExtAlerts', 'engExtSetup', 'engExtGoLive', 'engExtPurge', 'engExtSettingSave',
  'engVendorList', 'engVendorGet', 'engVendorSave', 'engVendorOff', 'engVendorQuoteAdd', 'engVendorQuoteVoid',
  'engRepairList', 'engRepairGet', 'engRepairCreate', 'engRepairSave', 'engRepairStep', 'engRepairBack', 'engRepairNote', 'engRepairVoid'];
const NEW_READS = ['engExtMe', 'engExtAlerts', 'engVendorList', 'engVendorGet', 'engRepairList', 'engRepairGet'];

ok(P('engSetup', {}, 'admin').ok, '[前置] 第一批初始化（15 張表）');

// ════════════════════════════════════════════════════════════════════
// 0. 登記與常數
// ════════════════════════════════════════════════════════════════════
{
  const code = fs.readFileSync(new URL('../apps-script/platform/Code.gs', import.meta.url), 'utf8');
  const allowed = Array.from(sb.CODE_ALLOWED_ACTIONS);
  ok(NEW20.length === 20 && NEW20.every((a) => allowed.indexOf(a) !== -1 && new RegExp("case '" + a + "':").test(code)), '[登記] 第二批 20 支（14 寫入＋6 讀取）都在 CODE_ALLOWED_ACTIONS 與 switch', NEW20.filter((a) => allowed.indexOf(a) === -1));
  const mut = code.slice(code.indexOf('var MUTATING_ACTIONS'), code.indexOf('if (MUTATING_ACTIONS[action])'));
  ok(mut.length > 100 && !/\beng[A-Z]/.test(mut), '[登記] 不列 MUTATING_ACTIONS（engWithLock_ 自己上鎖）');
  ok(NEW_READS.every((a) => READ_ACTIONS.platform.includes(a)) && NEW20.filter((a) => NEW_READS.indexOf(a) === -1).every((a) => !READ_ACTIONS.platform.includes(a)), '[登記] dryrun.js READ_ACTIONS 只放 6 支讀取，14 支寫入不在（試跑會攔）');
  ok(Array.from(sb.CODE_BATCH_READ_ACTIONS).includes('engExtAlerts') && BATCH_READ_ACTIONS.includes('engExtAlerts') && J(Array.from(sb.CODE_BATCH_READ_ACTIONS)) === J(BATCH_READ_ACTIONS), '[登記] batchRead 白名單加 engExtAlerts（後端與 dryrun.js 逐字一致）');
  ok(!/'eng[A-Za-z]*_'/.test(code), '[登記] 底線結尾的函式（engExtFileReadable_、engFeeMonthJob_ 等）不在 Code.gs 白名單', code.match(/'eng[A-Za-z]*_'/g));
  const NEW4 = ['engEquipList', 'engEquipGet', 'engEquipSave', 'engEquipRetire', 'engMaintAdd', 'engMaintVoid'];
  ok(NEW4.every((a) => allowed.indexOf(a) !== -1 && new RegExp("case '" + a + "':").test(code)), '[登記] 第四批（設備）6 支也都在 CODE_ALLOWED_ACTIONS 與 switch（第二、三、四批都已登記）');
  // 第一批 15 張、清測試範圍：一個字都沒動
  eq(FIRST15.length, 15, '[常數] ENG_SHEET_ORDER 仍是 15 張');
  eq(Array.from(sb.ENG_PURGE_TABLES), ['eng_projects', 'eng_todos', 'eng_changes', 'eng_bills', 'eng_diary', 'eng_hv_items', 'eng_defects', 'eng_docs'], '[常數] ENG_PURGE_TABLES 仍是第一批 8 張');
  ok(EXT_TABLES.every((t) => FIRST15.indexOf(t) === -1) && EXT_TABLES.every((t) => sb.ENG_H[t] && sb.ENG_KEYCOL[t] === 'id' && J(sb.ENG_H[t].slice(-9)) === J(Array.from(sb.ENG_C))), '[常數] 七張新表有表頭與主鍵、尾欄是 ENG_C、但不在 ENG_SHEET_ORDER');
  eq(Array.from(sb.ENG_ID_PREFIXES).slice(-7), ['ER', 'EW', 'EN', 'EI', 'EF', 'ES', 'EQ'], '[常數] 七個新編號字首');
  ok(['price', 'total', 'rev', 'cycle_months'].every((k) => sb.ENG_NUMCOLS[k]) && ['skills', 'files', 'lines', 'fee_ids', 'snap'].every((k) => sb.ENG_JSONCOLS[k]), '[常數] 數字欄與 JSON 欄補齊');
  ok(['repair', 'repair_note', 'vendor_quote', 'fee_quote', 'fee_signed', 'equip', 'maint'].every((t) => sb.ENG_FILE_BOUND_TYPES.indexOf(t) !== -1) && sb.ENG_FILE_BOUND_TYPES.length === 14, '[常數] 檔案綁定類型多 7 個（共 14）');
  const v = sb.engFilesRule_('video', 'video/mp4'), mv = sb.engFilesRule_('video', 'video/quicktime');
  ok(v && v.ext === 'mp4' && v.max === 20971520 && mv && mv.ext === 'mov' && mv.max === 20971520 && sb.engFilesRule_('video', 'video/webm') === null && sb.engFilesRule_('photo', 'image/jpeg').max === 184320, '[常數] 檔案規則加影片（mp4／mov ≤20MB），照片與文件規則不變');
  ok(sb.engFileReadable_.toString().indexOf("typeof engExtFileReadable_ === 'function'") !== -1, '[常數] engFileReadable_ 有 typeof 掛鉤');
  // 三個功能的定義
  const F = sb.ENG_EXT_FEATURES;
  eq(Array.from(sb.ENG_EXT_FEATURE_ORDER), ['repair', 'fee', 'equip'], '[功能表] 三個功能');
  eq([Array.from(F.repair.tables), Array.from(F.fee.tables), Array.from(F.equip.tables)], [['eng_vendors', 'eng_repairs', 'eng_events'], ['eng_prices', 'eng_fees', 'eng_stmts'], ['eng_equip', 'eng_events']], '[功能表] 各功能的表');
  eq([Array.from(F.repair.bound), Array.from(F.fee.bound), Array.from(F.equip.bound)], [['repair', 'repair_note', 'vendor_quote'], ['fee_quote', 'fee_signed'], ['equip', 'maint']], '[功能表] 各功能的綁定類型');
  eq(F.repair.purge.map((x) => [x.table, x.types && Array.from(x.types)]), [['eng_vendors', undefined], ['eng_repairs', undefined], ['eng_events', ['repair_step', 'repair_note', 'vendor_quote']]], '[功能表] repair 的清測試範圍（events 只清報修類）');
  eq(F.equip.purge.map((x) => [x.table, x.types && Array.from(x.types)]), [['eng_equip', undefined], ['eng_events', ['maint']]], '[功能表] equip 的清測試範圍（events 只清 maint）');
}

// ════════════════════════════════════════════════════════════════════
// 1. 部署後、管按初始化之前：第一批照常，新 action 不會讓任何東西壞掉（R-07）
// ════════════════════════════════════════════════════════════════════
const DEMO_BODY = (id, extra) => Object.assign({ id, store_name: '示範竹北店', brand: 'mala', kind: '加盟店', budget: 2800000, owner: { name: '示範加盟主甲', phone: '0900-000-001' }, plans: DEMO_PLANS.slice(), use_tpl: false }, extra || {});
let pid1 = 'EP-MJ3K01-0001';
{
  ok(sb.engReady_() === true && EXT_TABLES.every((t) => !w.app.sheets[t]), '[未初始化] 第一批 engReady_ 為真、七張新表都還沒有');
  const before = Object.keys(w.app.sheets).sort();
  const me = P('engMe', {}, 'eng1');
  ok(me.ok && me.data.roles.edit === true, '[未初始化] 第一批 engMe 照常（不會 not_inited）', me);
  const cr = P('engProjectCreate', DEMO_BODY(pid1), 'eng1');
  ok(cr.ok, '[未初始化] 第一批建專案照常', cr);
  ok(P('engProjectList', {}, 'eng1').ok && P('engAlerts', {}, 'eng1').ok && P('engProjectGet', { id: pid1 }, 'eng1').ok, '[未初始化] 第一批 engProjectList／engAlerts／engProjectGet 照常');
  ok(P('engTodoSave', { id: 'ET-MJ3K01-0001', project_id: pid1, dept: 'eng', text: '示範待辦', due: '2026-12-30' }, 'eng1').ok, '[未初始化] 第一批寫入（待辦）照常');
  ok(J(Object.keys(w.app.sheets).sort()) === J(before), '[未初始化] 第一批的操作沒有偷偷建出任何新分頁');
  // 新讀取：不 not_inited，告訴前端「還沒初始化」
  const m = P('engExtMe', {}, 'admin');
  ok(m.ok && J(Object.values(m.data.features).map((f) => f.inited)) === J([false, false, false]) && m.data.isAdmin === true && m.data.today === '2026-12-24', '[未初始化] engExtMe：三個功能都 inited:false、open（管）', m);
  const ml = P('engExtMe', {}, 'eng1');
  ok(ml.ok && ml.data.isAdmin === false && Object.values(ml.data.features).every((f) => f.open === false && f.live === false), '[未初始化] engExtMe：工（非管）三個功能 open:false', ml);
  const al = P('engExtAlerts', {}, 'admin');
  ok(al.ok && J(al.data) === '{}', '[未初始化] engExtAlerts：沒有任何已初始化的功能＝空物件', al);
  eq(P('engExtSettingSave', { key: 'skills', value: [] }, 'admin').error, 'not_inited', '[未初始化] engExtSettingSave → not_inited（管也一樣）');
  // 還沒部署的 handler：回明確的錯誤碼，不拋例外
  const missing = NEW20.filter((a) => typeof sb['handle' + a[0].toUpperCase() + a.slice(1) + '_'] !== 'function');
  ok(missing.every((a) => { const r = P(a, {}, 'admin'); return r.ok === false && r.error === '不支援的操作' && r.code === 'not_deployed'; }), '[未部署] 檔案還沒進來的 handler（' + missing.length + ' 支）回 not_deployed，不拋例外', missing);
  const had = sb.handleEngVendorList_;
  sb.handleEngVendorList_ = undefined;
  const r1 = P('engVendorList', {}, 'admin');
  ok(r1.ok === false && r1.code === 'not_deployed' && r1.error === '不支援的操作', '[未部署] 把廠商 handler 拿掉（模擬 EngVendor.gs 還沒進來）→ not_deployed');
  const b = P('batchRead', { items: [{ action: 'engExtAlerts' }, { action: 'engVendorList' }] }, 'admin');
  ok(b.ok && b.data.results[0].ok === true && b.data.results[1].error === '不支援的操作', '[未部署] batchRead 裡一筆沒部署的 action 不拖累別筆（engVendorList 不在 batch 白名單，本來就是不支援）', b);
  sb.handleEngVendorList_ = had;   // 還原（2B 的檔進來後它就是真的 handler；沒進來時原本就是 undefined）
}

// ════════════════════════════════════════════════════════════════════
// 2. 權限：營、財、沒權限、不相干部門一律 forbidden；沒登入 unauthorized；工（非管）不能做管的事
// ════════════════════════════════════════════════════════════════════
{
  const probe = { engExtMe: {}, engExtAlerts: {}, engExtSetup: { feature: 'repair' }, engExtGoLive: { feature: 'repair', confirm: '開始正式使用' }, engExtPurge: { feature: 'repair', confirm: '清除測試資料' }, engExtSettingSave: { key: 'repair_slow_days', value: 7 } };
  const s0 = first15();
  const bad = [];
  ['ops', 'fin', 'both', 'plain', 'other'].forEach((who) => Object.keys(probe).forEach((a) => {
    const r = P(a, probe[a], who);
    if (!(r.ok === false && r.error === 'forbidden' && !r.data)) bad.push(who + ':' + a + ':' + J(r).slice(0, 80));
  }));
  ok(bad.length === 0, '[權限] 營、財、營＋財、沒碼、不相干部門打已實作的 6 支 → 全部 forbidden（連 engExtMe 也是）', bad);
  ok(Object.keys(probe).every((a) => P(a, probe[a], 'anon').error === 'unauthorized'), '[權限] 沒登入 → unauthorized');
  ok(['engExtSetup', 'engExtGoLive', 'engExtPurge'].every((a) => P(a, probe[a], 'eng1').error === 'forbidden'), '[權限] 工（非管）不能 setup／go-live／purge → forbidden');
  ok(!sb.engStore_().all('eng_settings').some((s) => /^(live_|fpurge:)/.test(s.key)) && first15() === s0 && EXT_TABLES.every((t) => !w.app.sheets[t]), '[權限] 被擋的請求什麼都沒寫、什麼表都沒建');
  const body = J(['ops', 'fin', 'plain'].map((who) => P('engExtMe', {}, who)));
  ok(!/示範竹北店|0900-|EW-|ER-|台北六張犁/.test(body), '[權限] 被擋的回應全文沒有店名、電話、廠商或報修編號');
}

// ════════════════════════════════════════════════════════════════════
// 3. engExtSetup：只有管、只補不覆蓋、每個功能只建自己的表
// ════════════════════════════════════════════════════════════════════
{
  eq(P('engExtSetup', { feature: 'nope' }, 'admin').error, 'bad_request', '[setup] 功能代號錯 → bad_request');
  eq(P('engExtSetup', {}, 'admin').error, 'bad_request', '[setup] 沒給功能 → bad_request');
  eq(P('engExtSetup', { feature: 'constructor' }, 'admin').error, 'bad_request', '[setup] 功能代號是原型鏈上的名字（constructor）→ bad_request');
  const s0 = first15();
  const r = P('engExtSetup', { feature: 'repair' }, 'admin');
  ok(r.ok && r.data.feature === 'repair' && J(r.data.created) === J(['eng_vendors', 'eng_repairs', 'eng_events']) && J(r.data.seeded) === J(['skills', 'repair_slow_days']), '[setup] repair：建 3 張表、補 skills 與 repair_slow_days', r);
  ok(['eng_vendors', 'eng_repairs', 'eng_events'].every((n) => J(rows(n)[0]) === J(sb.engHeaders_(n))), '[setup] 三張表表頭＝engHeaders_');
  ok(!w.app.sheets.eng_prices && !w.app.sheets.eng_fees && !w.app.sheets.eng_stmts && !w.app.sheets.eng_equip, '[setup] repair 沒建別的功能的表');
  ok(Object.keys(w.app.sheets).filter((n) => /^eng/i.test(n)).every((n) => /^eng_/.test(n)), '[setup] 建出的分頁全部 eng_ 開頭（03:40 備份整批排除）');
  const skills = JSON.parse(settingOf('skills'));
  ok(skills.length === 13 && skills[0].code === 's01' && skills[0].name === '水電' && skills[2].code === 's03' && skills[2].name === '冷凍冷藏' && skills[12].code === 's13' && skills[12].name === '其他' && skills.every((x) => x.off === false), '[setup] 預設專長 13 項，代號 s01…s13（s03＝冷凍冷藏）', skills);
  ok(settingOf('repair_slow_days') === '7' && settingOf('equip_cats') === null && settingOf('fee_due_days') === null, '[setup] 只補自己功能的設定（repair_slow_days＝7）');
  ok(first15() !== s0 && FIRST15.filter((n) => n !== 'eng_settings' && n !== 'eng_log').every((n) => snapOf([n]) === J([[n, JSON.parse(s0).find((x) => x[0] === n)[1]]])), '[setup] 第一批 15 張表只有 eng_settings、eng_log 多了列，其他一格沒動');
  // 只補不覆蓋：改掉設定、塞資料、改表頭以外的任何東西，再按一次
  P('engExtSettingSave', { key: 'repair_slow_days', value: 10, expected_at: sb.engSetting_(sb.engStore_(), 'repair_slow_days').updated_at }, 'admin');
  const c = sb.engExtEnter_(A, 'repair');
  const vrow = { id: 'EW-MJ8Z00-0001', name: '示範水電行', phone: '0900-000-002', skills: ['s01'] };
  sb.engExtStamp_(c, c.st, vrow, 'active', 'repair'); c.st.add('eng_vendors', vrow);
  const all0 = snapOf(Object.keys(w.app.sheets).filter((n) => /^eng_/.test(n)));
  const r2 = P('engExtSetup', { feature: 'repair' }, 'admin');
  ok(r2.ok && J(r2.data.created) === '[]' && J(r2.data.seeded) === '[]', '[setup] 重跑：沒建任何表、沒補任何設定', r2);
  ok(snapOf(Object.keys(w.app.sheets).filter((n) => /^eng_/.test(n))) === all0, '[setup] 重跑：全部 eng_* 分頁（含 eng_log）一格沒變——不覆蓋既有資料與改過的設定');
  ok(settingOf('repair_slow_days') === '10', '[setup] 改過的設定（10 天）重跑後還在');
  // 表頭被人動過 → 停下、不覆寫
  const hdr = rows('eng_vendors')[0].slice();
  w.app.sheets.eng_vendors._data[0][1] = 'oops';
  const rb = P('engExtSetup', { feature: 'repair' }, 'admin');
  ok(rb.ok === false && rb.error === 'bad_request' && w.app.sheets.eng_vendors._data[0][1] === 'oops' && rows('eng_vendors').length === 2, '[setup] 表頭與程式不一致 → 停下回 bad_request，不覆寫表頭也不動資料', rb);
  w.app.sheets.eng_vendors._data[0] = hdr;
  // equip：eng_events 已經在，只建 eng_equip
  const re = P('engExtSetup', { feature: 'equip' }, 'admin');
  ok(re.ok && J(re.data.created) === J(['eng_equip']) && J(re.data.seeded) === J(['equip_cats', 'equip_remind_days']), '[setup] equip：eng_events 已有，只建 eng_equip、補 2 項設定', re);
  eq(JSON.parse(settingOf('equip_cats')), [{ code: 'fire', name: '消防設備', off: false }, { code: 'water', name: '濾水設備', off: false }], '[setup] 預設設備類別：消防設備、濾水設備');
  ok(settingOf('equip_remind_days') === '14', '[setup] equip_remind_days＝14');
  const rf = P('engExtSetup', { feature: 'fee' }, 'admin');
  ok(rf.ok && J(rf.data.created) === J(['eng_prices', 'eng_fees', 'eng_stmts']) && J(rf.data.seeded) === J(['fee_due_days']) && settingOf('fee_due_days') === '15', '[setup] fee：建 3 張表、fee_due_days＝15', rf);
  eq(EXT_TABLES.every((t) => !!w.app.sheets[t]), true, '[setup] 七張新表都建好了');
  // 第一批 engSetup 仍剛好 15 張、不碰新表
  const w2 = buildWorld();
  const before = Object.keys(w2.app.sheets);
  const s1 = w2.post('engSetup', {}, w2.admin);
  const made = Object.keys(w2.app.sheets).filter((n) => before.indexOf(n) === -1);
  ok(s1.ok && s1.data.created.length === 15 && made.length === 15 && made.every((n) => FIRST15.indexOf(n) !== -1), '[setup] 第一批 engSetup 仍剛好建 15 張、不建任何新表', made);
  ok(w2.post('engExtMe', {}, w2.admin).data.features.repair.inited === false, '[setup] 第一批初始化後，第二批仍是「未初始化」（兩邊互不牽動）');
}

// ════════════════════════════════════════════════════════════════════
// 4. 進門 engExtEnter_：試用期非管理者回 not_open、管可以、營／財被擋
// ════════════════════════════════════════════════════════════════════
const rowId = { n: 0 };
const nextId = (pre) => pre + '-MJ9A' + String(++rowId.n).padStart(2, '0') + '-' + String(rowId.n).padStart(4, '0');
/** 用 engExtStamp_ 直接寫一列（2B 的 handler 還沒進來，測試資料自己種）；回列 id */
function addRow(table, feat, o, state, mutate) {
  const c = sb.engExtEnter_(A, feat);
  if (!c.ok) throw new Error('engExtEnter_ 失敗 ' + J(c));
  const row = Object.assign({ id: nextId({ eng_vendors: 'EW', eng_repairs: 'ER', eng_events: 'EN', eng_equip: 'EQ', eng_prices: 'EI', eng_fees: 'EF', eng_stmts: 'ES' }[table]) }, o);
  sb.engExtStamp_(c, c.st, row, state || 'active', feat);
  if (mutate) mutate(row);
  c.st.add(table, row);
  return row.id;
}
const bindFile = (who, bt, boundId) => {
  const id = w.upload(who, 'photo');
  const chk = sb.engFilesCheck_([id], w.people[who].emp, ['photo']);
  if (!chk.ok) throw new Error('engFilesCheck_ ' + J(chk));
  const b = sb.engFilesBind_(chk.items, bt, boundId, '', '');
  if (!b.ok) throw new Error('engFilesBind_ ' + J(b));
  return id;
};
{
  eq(sb.engExtEnter_(A, 'nope').error, 'bad_request', '[進門] 功能代號錯 → bad_request');
  eq(sb.engExtEnter_(A, 'constructor').error, 'bad_request', '[進門] 功能代號是原型鏈上的名字 → bad_request');
  const cA = sb.engExtEnter_(A, 'repair');
  ok(cA.ok && cA.feat === 'repair' && typeof cA.st.find === 'function' && cA.isAdmin === true && cA.today === '2026-12-24' && typeof cA.nameOf === 'function', '[進門] 管：進得去，c 帶 feat、st、today、nameOf');
  const r1 = sb.engExtEnter_(w.T('eng1'), 'repair');
  ok(r1.ok === false && r1.error === 'not_open' && /試用/.test(r1.message), '[進門] 工（非管）在功能未開放時 → not_open', r1);
  ok(['ops', 'fin', 'both', 'plain', 'other'].every((who) => sb.engExtEnter_(w.T(who), 'repair').error === 'forbidden'), '[進門] 營、財、營＋財、沒碼、不相干部門 → forbidden（不是 not_open，不洩漏開關狀態）');
  eq(sb.engExtEnter_('', 'repair').error, 'unauthorized', '[進門] 沒登入 → unauthorized');
  const settingsReq = P('engExtSettingSave', { key: 'repair_slow_days', value: 7, expected_at: 'x' }, 'eng1');
  eq(settingsReq.error, 'not_open', '[進門] 同樣的 not_open 也擋在 engExtSettingSave（走 engExtEnter_）');
  // 沒初始化的功能：not_inited 排在 not_open 前面（spec 3.0 的順序）
  const w3 = buildWorld(); w3.post('engSetup', {}, w3.admin);
  eq(w3.sb.engExtEnter_(w3.T('eng1'), 'repair').error, 'not_inited', '[進門] 表沒建 → not_inited（先於 not_open）');
  eq(w3.sb.engExtEnter_(w3.admin, 'fee').error, 'not_inited', '[進門] 管也一樣 not_inited（前端管自動呼叫 engExtSetup）');
  // 第一批還沒初始化：engExtEnter_ 走第一批的 engEnter_，回 not_inited
  const w4 = buildWorld();
  eq(w4.sb.engExtEnter_(w4.admin, 'repair').error, 'not_inited', '[進門] 第一批都還沒初始化 → not_inited');
}

// ════════════════════════════════════════════════════════════════════
// 5. engExtStamp_：test 看該功能的開關，不看第一批的 live（R-04）
// ════════════════════════════════════════════════════════════════════
{
  const g1 = P('engGoLive', { confirm: '開始正式使用' }, 'admin');
  // 第一批有測試資料（上面建的專案與待辦）→ 要先清才能 live；這是第一批的規矩，不是新功能的事
  eq(g1.error, 'test_rows_left', '[蓋章] （前置）第一批還有測試列，engGoLive 照舊把關');
  ok(P('engPurgeTest', { confirm: '清除測試資料' }, 'admin').ok && P('engGoLive', { confirm: '開始正式使用' }, 'admin').ok, '[蓋章] （前置）第一批清測試資料並開始正式使用（live＝TRUE，模擬現況）');
  ok(settingOf('live') === 'TRUE', '[蓋章] 第一批 live＝TRUE');
  const c = sb.engExtEnter_(A, 'repair');
  const o = sb.engExtStamp_(c, c.st, { id: 'EW-X' }, 'active', 'repair');
  ok(o.test === true && o.state === 'active' && o.ver === 1 && o.purged === '' && o.created_by === c.actor && o.updated_at === o.created_at && o.last_req === '', '[蓋章] 第一批已正式使用、repair 還在試用：新列 test＝TRUE（不是被第一批的 live 帶成正式）', o);
  const o2 = sb.engStampNew_(c, c.st, { id: 'EW-Y' }, 'active');
  ok(o2.test === false, '[蓋章] （對照）直接用 engStampNew_ 會得到 test＝FALSE——所以第二批一律不能用它');
  eq(sb.engExtLive_(c.st, 'repair'), false, '[蓋章] engExtLive_(repair)＝false');
}

// ════════════════════════════════════════════════════════════════════
// 6. 清測試資料、上線把關、救回（R-05、R-06）
// ════════════════════════════════════════════════════════════════════
let vendorId, repairId, evStep, evQuote, evMaint, equipId, fRepair, fQuote, fMaint;
{
  vendorId = addRow('eng_vendors', 'repair', { name: '示範水電行', phone: '0900-000-002', skills: ['s01'] });
  repairId = addRow('eng_repairs', 'repair', { site: 'U:mala-gf', title: '冷藏櫃不冷', reported_on: '2026-12-20', vendor_id: vendorId, photos: [] }, 'wait');
  evStep = addRow('eng_events', 'repair', { type: 'repair_step', parent_id: repairId, on: '2026-12-21', from_state: 'wait', to_state: 'sent', vendor_id: vendorId });
  evQuote = addRow('eng_events', 'repair', { type: 'vendor_quote', parent_id: vendorId, on: '2026-12-22', text: '示範報價', amount: 38000 });
  evMaint = addRow('eng_events', 'equip', { type: 'maint', parent_id: 'EQ-NONE', on: '2026-12-22', text: '示範保養' });
  equipId = addRow('eng_equip', 'equip', { site: 'U:mala-gf', cat: 'fire', name: '滅火器', cycle_months: 6, next_due: '2027-06-22', photos: [] });
  fRepair = bindFile('eng1', 'repair', repairId);
  fQuote = bindFile('eng1', 'vendor_quote', evQuote);
  fMaint = bindFile('eng1', 'maint', evMaint);
  const allTest = ['eng_vendors', 'eng_repairs', 'eng_events', 'eng_equip'].every((t) => sb.engStore_().all(t).every((o) => o.test === true));
  ok(allTest, '[清測試] （前置）試用期種下的列 test 全是 TRUE');

  // go-live 把關
  const bad0 = P('engExtGoLive', { feature: 'repair', confirm: '' }, 'admin');
  eq(bad0.error, 'bad_request', '[上線] 沒打確認字 → bad_request');
  eq(P('engExtGoLive', { feature: 'nope', confirm: '開始正式使用' }, 'admin').error, 'bad_request', '[上線] 功能代號錯 → bad_request');
  eq(P('engExtGoLive', { feature: 'fee', confirm: '開始正式使用' }, 'admin').ok, true, '[上線] （對照）fee 沒有測試列，可以直接開始正式使用——之後再用別的測試把它關回去不可能，所以用 equip／repair 測');
  const left = P('engExtGoLive', { feature: 'repair', confirm: '開始正式使用' }, 'admin');
  ok(left.ok === false && left.error === 'test_rows_left' && J(left.tables) === J({ eng_vendors: 2, eng_repairs: 1, eng_events: 2 }), '[上線] 還有測試列 → test_rows_left，附各表筆數（廠商 2＝第 3 節種的那筆＋這裡的；events 只算報修類 2 筆，maint 不算）', left);
  ok(settingOf('live_repair') === null, '[上線] 被擋時沒寫開關');

  // purge 前快照
  const first0 = first15();
  const purgeKeys0 = settingKeys().filter((k) => /^purge:/.test(k));
  const evBefore = J(rows('eng_events'));
  eq(P('engExtPurge', { feature: 'repair', confirm: '' }, 'admin').error, 'bad_request', '[清測試] 沒打確認字 → bad_request');
  eq(P('engExtPurge', { feature: 'repair', confirm: '清除測試資料' }, 'eng1').error, 'forbidden', '[清測試] 工（非管）→ forbidden');
  eq(P('engExtPurge', { feature: 'zzz', confirm: '清除測試資料' }, 'admin').error, 'bad_request', '[清測試] 功能代號錯 → bad_request');
  const pr = P('engExtPurge', { feature: 'repair', confirm: '清除測試資料' }, 'admin');
  ok(pr.ok && /^FB-[0-9A-Z]{6,12}-[0-9A-Z]{4}$/.test(pr.data.batch) && pr.data.feature === 'repair' && J(pr.data.purged) === J({ eng_vendors: 2, eng_repairs: 1, eng_events: 2, eng_files: 2 }), '[清測試] repair：清 廠商 2、報修 1、報修類事件 2、檔案 2（只算 repair／vendor_quote 綁定）', pr);
  const batch = pr.data.batch;
  const st = sb.engStore_();
  ok(st.find('eng_vendors', vendorId) === null && st.find('eng_repairs', repairId) === null && st.find('eng_events', evStep) === null && st.find('eng_events', evQuote) === null, '[清測試] 被清的列讀不到（st.find 看不到）');
  ok(st.find('eng_events', evMaint) !== null && st.find('eng_equip', equipId) !== null, '[清測試] 其他功能的資料（設備、保養事件）沒動');
  ok(sb.engFilesGet_(fMaint).purged === '' && sb.engFilesGet_(fRepair).purged === batch && sb.engFilesGet_(fQuote).purged === batch, '[清測試] 只有 repair 的兩個檔被隱藏；maint 的檔沒動');
  const firstNoSet = (s) => J(JSON.parse(s).filter((x) => ['eng_settings', 'eng_log', 'eng_files'].indexOf(x[0]) === -1));
  ok(firstNoSet(first15()) === firstNoSet(first0), '[清測試] 第一批 15 張表（除設定、操作紀錄、檔案索引三張）每一格前後相同');
  const filesAt = (s) => JSON.parse(s).find((x) => x[0] === 'eng_files')[1];
  const changedFiles = filesAt(first15()).filter((r, i) => J(r) !== J(filesAt(first0)[i])).length;
  ok(changedFiles === 2 && filesAt(first15()).length === filesAt(first0).length, '[清測試] 檔案索引只有那 2 個被隱藏的檔變了（其餘檔案一格沒動）', changedFiles);
  ok(J(settingKeys().filter((k) => /^purge:/.test(k))) === J(purgeKeys0) && settingKeys().indexOf('fpurge:repair:' + batch) !== -1 && settingKeys().some((k) => k === 'fpurge:repair:' + batch + ':f0'), '[清測試] 第一批 purge: 紀錄不變；新紀錄用 fpurge:repair: 開頭（含檔號分段）');
  ok(JSON.parse(settingOf('fpurge:repair:' + batch + ':f0')).sort().join() === [fRepair, fQuote].sort().join(), '[清測試] 批次紀錄存了被隱藏的檔號');
  // 檔案讀取：被清＝連管也讀不到
  ok(sb.engFileCanRead_(A, fRepair).ok === false && sb.engFileCanRead_(A, fMaint).ok === true, '[檔案] 被清掉的報修照片連管也讀不到；設備保養照片（沒清）管讀得到（R-22）');

  // undo
  eq(P('engExtPurge', { feature: 'repair', undo_batch: 'bad' }, 'admin').error, 'bad_request', '[救回] 批次編號格式錯 → bad_request');
  eq(P('engExtPurge', { feature: 'repair', undo_batch: 'FB-MJ9ZZZ-ZZZZ' }, 'admin').error, 'not_found', '[救回] 沒有這個批次 → not_found');
  eq(P('engExtPurge', { feature: 'equip', undo_batch: batch }, 'admin').error, 'not_found', '[救回] 拿 repair 的批次去救 equip → not_found（各功能的批次互不相通）');
  eq(P('engExtPurge', { feature: 'repair', undo_batch: batch }, 'eng1').error, 'forbidden', '[救回] 工（非管）→ forbidden');
  const un = P('engExtPurge', { feature: 'repair', undo_batch: batch }, 'admin');
  ok(un.ok && J(un.data.restored) === J({ eng_vendors: 2, eng_repairs: 1, eng_events: 2, eng_files: 2 }), '[救回] 救回：廠商 2、報修、2 筆事件、2 個檔', un);
  ok(J(rows('eng_events')) === evBefore, '[救回] eng_events 回到清之前的樣子（每一格）');
  ok(sb.engFileCanRead_(A, fRepair).ok === true && sb.engFilesGet_(fRepair).purged === '', '[救回] 檔案讀得到了');
  const un2 = P('engExtPurge', { feature: 'repair', undo_batch: batch }, 'admin');
  ok(un2.ok && un2.data.already === true && J(un2.data.restored) === '{}', '[救回] 再救一次 → already:true，什麼都沒動', un2);
  // 再清一次、清乾淨之後上線
  const pr2 = P('engExtPurge', { feature: 'repair', confirm: '清除測試資料' }, 'admin');
  ok(pr2.ok && pr2.data.batch !== batch, '[清測試] 再清一次得到新批次');
  const livePre = P('engMe', {}, 'admin').data;
  const gl = P('engExtGoLive', { feature: 'repair', confirm: '開始正式使用' }, 'admin');
  ok(gl.ok && gl.data.live === true && gl.data.liveAt === '2026-12-24' && !gl.data.already && settingOf('live_repair') === 'TRUE' && settingOf('live_repair_at') === '2026-12-24', '[上線] 清乾淨後 → live，記 live_repair 與 live_repair_at', gl);
  ok(P('engMe', {}, 'admin').data.live === livePre.live && P('engMe', {}, 'admin').data.liveAt === livePre.liveAt && livePre.live === true, '[上線] 第一批 engMe 的 live、liveAt 不變（早就是正式）');
  const gl2 = P('engExtGoLive', { feature: 'repair', confirm: '開始正式使用' }, 'admin');
  ok(gl2.ok && gl2.data.already === true && gl2.data.liveAt === '2026-12-24', '[上線] 再按一次 → already:true', gl2);
  eq(P('engExtPurge', { feature: 'repair', confirm: '清除測試資料' }, 'admin').error, 'already_live', '[上線後] 清測試資料 → already_live');
  eq(P('engExtPurge', { feature: 'repair', undo_batch: pr2.data.batch }, 'admin').error, 'already_live', '[上線後] 救回 → already_live');
  const me = P('engExtMe', {}, 'admin').data.features;
  ok(me.repair.live === true && me.repair.liveAt === '2026-12-24' && me.repair.open === true && me.equip.live === false && me.equip.open === true && me.fee.live === true, '[上線] engExtMe 的 features 反映各自的開關', me);
  const mel = P('engExtMe', {}, 'eng1').data.features;
  ok(mel.repair.open === true && mel.equip.open === false && mel.fee.open === true, '[上線] 工（非管）看 engExtMe：已開的 open、還在試用的 equip 不 open', mel);

  // 開放後：工進得去、新列 test＝FALSE、清 equip 不碰 repair
  const cE = sb.engExtEnter_(w.T('eng1'), 'repair');
  ok(cE.ok && cE.feat === 'repair', '[開放] repair 正式使用後，工（非管）進得去');
  eq(sb.engExtEnter_(w.T('eng1'), 'equip').error, 'not_open', '[開放] equip 還在試用，工仍是 not_open（各功能開關互相獨立）');
  const o = sb.engExtStamp_(cE, cE.st, { id: 'EW-Z' }, 'active', 'repair');
  eq(o.test, false, '[開放] 正式使用後新建的列 test＝FALSE');
  const vNew = addRow('eng_vendors', 'repair', { name: '示範冷凍空調行' });
  ok(sb.engStore_().find('eng_vendors', vNew).test === false, '[開放] 正式使用後寫進去的廠商是正式資料');
  // 手動放一筆「報修類、test＝TRUE」的事件，證明 equip 的清測試與上線把關不看它
  const evOdd = addRow('eng_events', 'repair', { type: 'repair_note', parent_id: repairId, on: '2026-12-23', text: '示範備註' }, 'active', (r) => { r.test = true; });
  const leftE = P('engExtGoLive', { feature: 'equip', confirm: '開始正式使用' }, 'admin');
  ok(leftE.error === 'test_rows_left' && J(leftE.tables) === J({ eng_equip: 1, eng_events: 1 }), '[上線] equip 把關只算設備 1 與保養事件 1（報修類事件不算）', leftE);
  const pe = P('engExtPurge', { feature: 'equip', confirm: '清除測試資料' }, 'admin');
  ok(pe.ok && J(pe.data.purged) === J({ eng_equip: 1, eng_events: 1, eng_files: 1 }), '[清測試] equip：設備 1、保養事件 1、保養照片 1', pe);
  const st2 = sb.engStore_();
  ok(st2.find('eng_events', evOdd) !== null && st2.find('eng_vendors', vNew) !== null && st2.find('eng_events', evMaint) === null && st2.find('eng_equip', equipId) === null, '[清測試] equip 的清除不碰報修類事件與廠商');
  ok(P('engExtGoLive', { feature: 'equip', confirm: '開始正式使用' }, 'admin').ok, '[上線] equip 清乾淨後可以開始正式使用');
}

// ════════════════════════════════════════════════════════════════════
// 7. 檔案讀取規則 engExtFileReadable_（R-22）
// ════════════════════════════════════════════════════════════════════
{
  const rid = addRow('eng_repairs', 'repair', { site: 'U:mala-gf', title: '示範報修', reported_on: '2026-12-23', photos: [] }, 'wait');
  const fid = bindFile('eng1', 'repair', rid);
  const can = (who, id) => sb.engFileCanRead_(tok(who), id);
  ok(can('eng1', fid).ok === true && can('eng2', fid).ok === true && can('admin', fid).ok === true, '[檔案] 工（本人與同事）、管讀得到報修照片');
  ok(['ops', 'fin', 'both', 'plain', 'other'].every((who) => can(who, fid).error === 'forbidden'), '[檔案] 營、財、營＋財、沒碼、不相干部門 → forbidden');
  ok(can('anon', fid).error === 'unauthorized', '[檔案] 沒登入 → unauthorized');
  // 作廢的單照樣讀得到（證據）
  const stv = sb.engStore_(); const rrow = stv.find('eng_repairs', rid); rrow.state = 'void'; stv.save('eng_repairs', rrow);
  ok(can('eng1', fid).ok === true, '[檔案] 作廢的報修單，照片照樣讀得到（證據不消失）');
  // 綁定對象被清掉＝讀不到；不存在的對象＝讀不到
  const rrow2 = sb.engStore_().find('eng_repairs', rid); rrow2.purged = 'FB-TEST00-0000'; sb.engStore_().save('eng_repairs', rrow2);
  ok(can('eng1', fid).ok === false && can('admin', fid).ok === false, '[檔案] 報修被清測試資料後，連工與管都讀不到');
  const fid2 = bindFile('eng1', 'equip', 'EQ-GHOST0-0000');
  ok(can('admin', fid2).ok === false, '[檔案] 綁定對象不存在 → 讀不到');
  // 還沒開放的功能：工（非管）讀不到，管讀得到
  const eid = addRow('eng_equip', 'equip', { site: 'U:mala-gf', cat: 'fire', name: '示範設備', photos: [] });
  w.app.sheets.eng_settings._data.forEach((r) => { if (String(r[0]).indexOf('live_equip') !== -1) r[1] = JSON.stringify('FALSE'); });   // 直接改試算表：模擬 equip 還在試用（live_equip 與 live_equip_at 都改成 FALSE）
  const fid3 = bindFile('eng2', 'equip', eid);
  ok(can('admin', fid3).ok === true && can('eng1', fid3).error === 'forbidden', '[檔案] 功能還在試用：管讀得到、工（非管）讀不到');
  // 第一批的規則不變：沒綁定類型 → 照舊 false；財讀簽回報價單的規則在 eng-files 測試涵蓋
  ok(sb.engExtFileReadable_({ isAdmin: true }, { edit: true }, sb.engStore_(), { bound_type: 'doc', bound_id: 'x' }) === false, '[檔案] engExtFileReadable_ 只認新綁定類型（doc 之類回 false，不越權）');
  ok(sb.engExtFileReadable_({ isAdmin: true }, { edit: false, fin: true }, sb.engStore_(), { bound_type: 'repair', bound_id: rid }) === false, '[檔案] 只有財的身分直接丟進去也是 false');
}

// ════════════════════════════════════════════════════════════════════
// 8. engExtSettingSave
// ════════════════════════════════════════════════════════════════════
{
  const at = (k) => sb.engSetting_(sb.engStore_(), k).updated_at;
  const S = (p, who) => P('engExtSettingSave', p, who || 'eng1');
  // 時間往前走，updated_at 才會不同（假時鐘固定在同一毫秒）
  w.clock.ms += 60000;
  eq(S({ key: 'nope', value: 1 }).error, 'bad_request', '[設定] 不認得的 key → bad_request');
  eq(S({ key: 'nope', value: 1 }, 'ops').error, 'forbidden', '[設定] 不認得的 key＋營 → forbidden（先過權限）');
  const r1 = S({ key: 'repair_slow_days', value: 14, expected_at: at('repair_slow_days') });
  ok(r1.ok && r1.data.key === 'repair_slow_days' && r1.data.value === 14 && r1.data.updatedAt !== '' && settingOf('repair_slow_days') === '14', '[設定] 工改 repair_slow_days＝14', r1);
  ok(S({ key: 'repair_slow_days', value: '30', expected_at: r1.data.updatedAt }).data.value === 30, '[設定] 數字字串也收');
  const bad = [0, 61, 1.5, -3, '', 'abc', '1e1', null, '１０', {}].map((v) => S({ key: 'repair_slow_days', value: v, expected_at: at('repair_slow_days') }));
  ok(bad.every((r) => r.error === 'bad_request' && r.field === 'value'), '[設定] repair_slow_days 超出 1～60 或不是整數 → bad_request＋field value', bad.map((r) => r.error));
  ok(settingOf('repair_slow_days') === '30', '[設定] 被擋的值沒寫進去');
  ok(S({ key: 'fee_due_days', value: 90, expected_at: at('fee_due_days') }).ok && S({ key: 'fee_due_days', value: 91, expected_at: at('fee_due_days') }).error === 'bad_request' && S({ key: 'fee_due_days', value: 0, expected_at: at('fee_due_days') }).error === 'bad_request', '[設定] fee_due_days 1～90');
  eq(S({ key: 'equip_remind_days', value: 30, expected_at: at('equip_remind_days') }).error, 'not_open', '[設定] equip 還在試用，工（非管）改設備設定 → not_open');
  ok(S({ key: 'equip_remind_days', value: 30, expected_at: at('equip_remind_days') }, 'admin').ok, '[設定] 管可以（試用期）');
  eq(P('engExtMe', {}, 'eng1').data.settings, { repairSlowDays: 30, feeDueDays: 90, equipRemindDays: 30 }, '[設定] engExtMe 的 settings 跟著變');
  // conflict
  w.clock.ms += 60000;
  const stale = at('repair_slow_days');
  ok(S({ key: 'repair_slow_days', value: 5, expected_at: stale }).ok, '[設定] （前置）別人先改了');
  const cf = S({ key: 'repair_slow_days', value: 9, expected_at: stale });
  ok(cf.ok === false && cf.error === 'conflict' && cf.current.value === 5 && cf.current.updatedAt === at('repair_slow_days') && settingOf('repair_slow_days') === '5', '[設定] expected_at 過期 → conflict，附最新值，不寫', cf);
  eq(S({ key: 'repair_slow_days', value: 9 }).error, 'conflict', '[設定] 沒帶 expected_at → conflict');
  ok(P('engExtMe', {}, 'eng1').data.settingsAt.repair_slow_days === at('repair_slow_days'), '[設定] engExtMe 的 settingsAt 給前端當 expected_at');
  // 清單類
  const cur = () => JSON.parse(settingOf('skills'));
  const sk = cur();
  w.clock.ms += 60000;
  const edit = sk.map((x) => Object.assign({}, x));
  edit[0].name = '水電工程'; edit[12].off = true;
  edit.push({ name: '玻璃' }); edit.push({ code: '', name: '防水', off: false });
  const r2 = S({ key: 'skills', value: edit, expected_at: at('skills') });
  ok(r2.ok && r2.data.value.length === 15 && r2.data.value[0].code === 's01' && r2.data.value[0].name === '水電工程' && r2.data.value[12].off === true && r2.data.value[13].code === 's14' && r2.data.value[14].code === 's15', '[設定] 改名、停用、新增兩項：新代號由後端產生（s14、s15）、舊代號不變', r2);
  const skills2 = cur();
  const lens = (v) => S({ key: 'skills', value: v, expected_at: at('skills') });
  w.clock.ms += 60000;
  const dropped = skills2.slice(1);
  eq([lens(dropped).error, lens(dropped).field], ['bad_request', 'value'], '[設定] 拿掉既有項目（刪除）→ bad_request：不可刪只可停用');
  eq(lens(skills2.concat([{ name: ' 水電工程 ' }])).error, 'bad_request', '[設定] 名稱重複（去空白）→ bad_request');
  eq(lens(skills2.concat([{ name: '' }])).error, 'bad_request', '[設定] 空名稱 → bad_request');
  eq(lens(skills2.concat([{ name: '一二三四五六七八九十一二三四五六七八九十一' }])).error, 'bad_request', '[設定] 名稱超過 20 字 → bad_request');
  eq(lens(skills2.concat([{ code: 's99', name: '憑空代號' }])).error, 'bad_request', '[設定] 帶了不存在的代號 → bad_request');
  eq(lens(skills2.concat([{ code: 's01', name: '重複代號' }])).error, 'bad_request', '[設定] 代號重複 → bad_request');
  eq(lens(skills2.concat(['x'])).error, 'bad_request', '[設定] 項目不是物件 → bad_request');
  eq(lens(skills2.map((x, i) => (i === 0 ? Object.assign({}, x, { off: 'yes' }) : x))).error, 'bad_request', '[設定] off 不是布林 → bad_request');
  eq(lens('x').error, 'bad_request', '[設定] 清單不是陣列 → bad_request');
  ok(J(cur()) === J(skills2), '[設定] 全部被擋的請求沒改任何東西');
  // 設備類別：新代號 q01、至少留一個沒停用
  const cats = JSON.parse(settingOf('equip_cats'));
  const rc = S({ key: 'equip_cats', value: cats.concat([{ name: '冷凍冷藏' }]), expected_at: at('equip_cats') }, 'admin');
  ok(rc.ok && rc.data.value.length === 3 && rc.data.value[2].code === 'q01' && rc.data.value[2].name === '冷凍冷藏', '[設定] 設備類別新增第三個：代號 q01', rc);
  w.clock.ms += 60000;
  eq(S({ key: 'equip_cats', value: rc.data.value.map((x) => Object.assign({}, x, { off: true })), expected_at: at('equip_cats') }, 'admin').error, 'bad_request', '[設定] 設備類別全部停用 → bad_request（至少留一個）');
  ok(S({ key: 'equip_cats', value: rc.data.value.map((x, i) => Object.assign({}, x, { off: i === 0 })), expected_at: at('equip_cats') }, 'admin').ok, '[設定] 停用其中一個可以');
  const meAfter = P('engExtMe', {}, 'eng1').data;
  ok(meAfter.skills.length === 15 && meAfter.equipCats.length === 3 && meAfter.equipCats[0].off === true, '[設定] engExtMe 的 skills／equipCats 帶停用狀態（舊資料照樣顯示名稱）');
  ok(sb.engStore_().all('eng_log').some((l) => l.action === 'engExtSettingSave') && sb.engStore_().all('eng_log').some((l) => l.action === 'engExtGoLive') && sb.engStore_().all('eng_log').some((l) => l.action === 'engExtPurge'), '[設定] setup／go-live／purge／設定都有留操作紀錄（eng_log）');
}

// ════════════════════════════════════════════════════════════════════
// 9. 首頁提醒 engExtAlerts：只含「已初始化且對此人 open」的功能；掛鉤沒進來＝空的一塊
// ════════════════════════════════════════════════════════════════════
{
  const a1 = P('engExtAlerts', {}, 'eng1');
  ok(a1.ok && J(Object.keys(a1.data).sort()) === J(['fee', 'repair']) && J(a1.data.repair) === '{"badge":0,"items":[]}', '[提醒] 工（非管）：repair、fee 已正式使用 → 各一塊（掛鉤還沒進來＝badge 0、空）；equip 試用中不給', a1);
  const aA = P('engExtAlerts', {}, 'admin');
  ok(J(Object.keys(aA.data).sort()) === J(['equip', 'fee', 'repair']), '[提醒] 管：三塊都有（試用中也看得到）', aA);
  const seen = [];
  sb.engRepairAlerts_ = (c, st) => { seen.push(c.feat + ':' + (typeof st.find)); return { badge: 2, items: [{ level: 'error', when: 'today', text: '示範竹北店：冷藏櫃不冷 還沒派廠商（第 2 天）', sub: '影響營業', view: 'tickets', params: { id: 'ER-X' } }] }; };
  const a2 = P('engExtAlerts', {}, 'eng1');
  ok(a2.ok && a2.data.repair.badge === 2 && a2.data.repair.items.length === 1 && a2.data.repair.items[0].view === 'tickets' && J(seen) === J(['repair:function']), '[提醒] 有掛鉤就用它的結果（c.feat 已設、傳 st）', a2);
  const b = P('batchRead', { items: [{ action: 'engExtAlerts' }, { action: 'engAlerts' }] }, 'eng1');
  ok(b.ok && J(b.data.results[0]) === J(P('engExtAlerts', {}, 'eng1')) && b.data.results[1].ok === true, '[提醒] batchRead 裡的 engExtAlerts 與單筆逐字相同');
  sb.engRepairAlerts_ = () => { throw new Error('讀不到'); };
  const errs = []; sb.console = { log() {}, error: (...x) => errs.push(x.join(' ')) };
  const bt = P('batchRead', { items: [{ action: 'engExtAlerts' }, { action: 'engAlerts' }] }, 'eng1');
  ok(bt.ok && bt.data.results[0].ok === false && bt.data.results[1].ok === true, '[提醒] 掛鉤拋錯 → 那一筆回錯（前端 badge 才看得到失敗，不會把壞掉當 0），不拖累別筆', bt);
  sb.engRepairAlerts_ = undefined;
  ok(['ops', 'fin', 'both', 'plain'].every((who) => P('engExtAlerts', {}, who).error === 'forbidden'), '[提醒] 營、財、沒碼 → forbidden');
}

// ════════════════════════════════════════════════════════════════════
// 10. 店：歸戶鍵、選店清單、驗店（spec 2.1、R-17）
// ════════════════════════════════════════════════════════════════════
{
  const pFree = 'EP-MJ3K02-0002', pLinked = 'EP-MJ3K03-0003', pVoid = 'EP-MJ3K04-0004';
  ok(P('engProjectCreate', DEMO_BODY(pFree, { store_name: '示範新豐店', brand: 'mzt' }), 'eng1').ok, '[店] （前置）建一個還沒對應門市的專案');
  ok(P('engProjectCreate', DEMO_BODY(pLinked, { store_name: '示範竹北二店', unit: 'mala-gf' }), 'eng1').ok, '[店] （前置）建一個已對應門市（mala-gf）的專案');
  const cv = P('engProjectCreate', DEMO_BODY(pVoid, { store_name: '示範作廢店', unit: 'mzt-js' }), 'eng1');
  ok(cv.ok && P('engProjectVoid', { id: pVoid, ver: cv.data.project.ver, reason: '示範作廢' }, 'eng1').ok, '[店] （前置）建一個再作廢的專案（有對應門市）');
  const c = sb.engExtEnter_(A, 'repair'), st = c.st;
  eq([sb.engExtSiteKey_(st, 'U:mala-gf'), sb.engExtSiteKey_(st, 'P:' + pFree), sb.engExtSiteKey_(st, 'P:' + pLinked), sb.engExtSiteKey_(st, 'P:' + pVoid), sb.engExtSiteKey_(st, 'P:NOPE'), sb.engExtSiteKey_(st, '')], ['U:mala-gf', 'P:' + pFree, 'U:mala-gf', 'P:' + pVoid, 'P:NOPE', ''], '[店] 歸戶鍵：已對應門市的專案＝U:<門市>；未對應、作廢、不存在 → 原字串');
  ok(sb.engSiteKey_(st, 'P:' + pLinked) === 'U:mala-gf', '[店] 規格內文的名字 engSiteKey_ 是同一支');
  eq([sb.engExtSiteName_(c, st, 'P:' + pFree), sb.engExtSiteName_(c, st, 'P:' + pLinked), sb.engExtSiteName_(c, st, 'P:' + pVoid), sb.engExtSiteName_(c, st, 'U:mala-gf'), sb.engExtSiteName_(c, st, 'P:NOPE')], ['示範新豐店', '新竹光復', '（已作廢的專案）', '新竹光復', '（已作廢的專案）'], '[店] 店名：專案之後對應門市，顯示門市名；作廢或不存在「（已作廢的專案）」');
  const sites = sb.engSites_(c, st);
  ok(sites.some((x) => x.site === 'P:' + pFree && x.kind === 'project' && x.projKind === '加盟店' && x.name === '示範新豐店' && x.brand === '墨竹亭'), '[店] 選店清單有還沒對應門市的專案（kind project、projKind、品牌名）');
  ok(!sites.some((x) => x.site === 'P:' + pLinked || x.site === 'P:' + pVoid), '[店] 已對應門市的專案、作廢的專案不列（店已在營業中的店裡）');
  ok(sites.filter((x) => x.kind === 'store').length === 6 && sites.every((x) => x.site && x.name && x.brand), '[店] 營業中的店 6 家（kind store）、每筆有 site／name／brand', sites.length);
  ok(P('engExtMe', {}, 'eng1').data.sites.length === sites.length, '[店] engExtMe 的 sites 就是它');
  const info = (s) => sb.engExtSiteInfo_(c, st, s);
  ok(info('U:mala-gf').kind === 'store' && info('P:' + pFree).kind === 'project' && info('P:' + pLinked).key === 'U:mala-gf' && info('P:' + pLinked).name === '新竹光復', '[店] engExtSiteInfo_：合法的店／專案（已對應的專案也收，歸戶成門市）');
  ok([info('U:nope'), info('P:' + pVoid), info('P:NOPE'), info(''), info('mala-gf'), info('X:1')].every((x) => x === null), '[店] engExtSiteInfo_：不存在的門市、作廢或不存在的專案、格式錯 → null');
}

// ════════════════════════════════════════════════════════════════════
// 11. 兩邊互不干擾：第一批的上線與清測試，不碰第二批的測試資料；第一批 engSetup／backup 規則不變
// ════════════════════════════════════════════════════════════════════
{
  // 此時 equip 已 live；再手放一列 fee 的測試資料（fee 還沒 live 的情況用新世界重現會太長，這裡 fee 已 live，所以改放 test＝TRUE 的 eng_equip 列）
  const eq2 = addRow('eng_equip', 'equip', { site: 'U:mala-gf', cat: 'fire', name: '示範設備二', photos: [] }, 'active', (r) => { r.test = true; });
  const ext0 = snapOf(EXT_TABLES);
  // 第一批：再種一筆測試專案，走第一批的清除與上線流程
  const pidB = 'EP-MJ3K09-0009';
  // 第一批 live 已經是 TRUE：建出來的專案 test＝FALSE，用不上清測試；這裡只驗證第一批 engPurgeTest 回 already_live、也沒動新表
  ok(P('engProjectCreate', DEMO_BODY(pidB, { store_name: '示範新豐二店' }), 'eng1').ok, '[互不干擾] 第一批已正式使用，再建專案');
  eq(P('engPurgeTest', { confirm: '清除測試資料' }, 'admin').error, 'already_live', '[互不干擾] 第一批 engPurgeTest 仍是 already_live（沒被第二批的開關影響）');
  ok(snapOf(EXT_TABLES) === ext0, '[互不干擾] 第一批的操作沒動到七張新表的任何一格');
  ok(sb.engStore_().find('eng_equip', eq2) !== null, '[互不干擾] 新表的測試列還在');
  // 反過來：新世界，第一批還在試用、第二批 repair 有資料 → 第一批 purge／go-live 只算自己的表
  const w5 = buildWorld(); const sb5 = w5.sb;
  w5.post('engSetup', {}, w5.admin);
  w5.post('engProjectCreate', DEMO_BODY('EP-MJ3K05-0005'), w5.T('eng1'));
  ok(w5.post('engExtSetup', { feature: 'repair' }, w5.admin).ok, '[互不干擾] （新世界）第一批試用中、repair 初始化');
  const c5 = sb5.engExtEnter_(w5.admin, 'repair');
  const v5 = { id: 'EW-MJ8Z05-0005', name: '示範水電行' }; sb5.engExtStamp_(c5, c5.st, v5, 'active', 'repair'); c5.st.add('eng_vendors', v5);
  const l5 = w5.post('engGoLive', { confirm: '開始正式使用' }, w5.admin);
  ok(l5.error === 'test_rows_left' && J(Object.keys(l5.tables)) === J(['eng_projects']) , '[互不干擾] 第一批 engGoLive 的 test_rows_left 只列第一批的表（不含 eng_vendors）', l5);
  const p5 = w5.post('engPurgeTest', { confirm: '清除測試資料' }, w5.admin);
  ok(p5.ok && /^PB-/.test(p5.data.batch) && p5.data.purged.eng_vendors === undefined && sb5.engStore_().find('eng_vendors', 'EW-MJ8Z05-0005') !== null, '[互不干擾] 第一批 engPurgeTest（PB 批次）不碰新表的測試列', p5);
  ok(w5.post('engGoLive', { confirm: '開始正式使用' }, w5.admin).ok, '[互不干擾] 第一批清完就能上線（新表的測試列不擋）');
  const g5 = w5.post('engExtGoLive', { feature: 'repair', confirm: '開始正式使用' }, w5.admin);
  ok(g5.error === 'test_rows_left' && J(g5.tables) === J({ eng_vendors: 1 }), '[互不干擾] repair 自己仍被它自己的測試列擋住（反向也成立）', g5);
}

console.log('\n通過 ' + passed + ' / 失敗 ' + failed + '（共 ' + (passed + failed) + '）');
process.exit(failed ? 1 : 0);
