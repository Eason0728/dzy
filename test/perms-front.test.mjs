/**
 * 個人帳號第二期前端純函式測試（modules/perms/lib.js、modules/me/perm-block.js、manifest）
 * 跑法：node test/perms-front.test.mjs
 */
import assert from 'node:assert/strict';
import _fs from 'node:fs';
import _vm from 'node:vm';
import * as L from '../modules/perms/lib.js';
import * as B from '../modules/me/perm-block.js';
import permsManifest from '../modules/perms/manifest.js';
import stockManifest from '../modules/audit-stock/manifest.js';
import opsManifest from '../modules/audit-ops/manifest.js';
import { validateManifest } from '../platform/manifest-check.js';
import { READ_ACTIONS } from '../platform/dryrun.js';

let pass = 0;
const fails = [];
function t(name, fn) {
  try { fn(); pass++; } catch (e) { fails.push(`${name}｜${e.message}`); }
}

const ORG = {
  ladders: [{ code: 'store', name: '門市' }, { code: 'office', name: '品牌辦公室' }, { code: 'hq', name: '總部' }],
  titles: [
    { code: 'sm', name: '店長', ladder: 'store', rank: 3 },
    { code: 'osv', name: '區督導', ladder: 'office', rank: 2 },
    { code: 'ceo', name: '執行長', ladder: 'hq', rank: 9 },
    { code: 'hm', name: '人資主管', ladder: 'hq', rank: 5 }
  ],
  depts: [{ code: 'hr', name: '人資部', unit: 'dzy-hq' }, { code: 'ops', name: '營運部', unit: 'dzy-hq' }]
};

t('chip：門市・店長', () => assert.equal(L.ruleTargetText({ ladder: 'store', dept: '', title: 'sm' }, ORG), '門市・店長'));
t('chip：品牌辦公室・區督導', () => assert.equal(L.ruleTargetText({ ladder: 'office', dept: '', title: 'osv' }, ORG), '品牌辦公室・區督導'));
t('chip：總部・人資部・全部職稱', () => assert.equal(L.ruleTargetText({ ladder: 'hq', dept: 'hr', title: '*' }, ORG), '總部・人資部・全部職稱'));
t('chip：總部・全部部門・執行長', () => assert.equal(L.ruleTargetText({ ladder: 'hq', dept: '', title: 'ceo' }, ORG), '總部・全部部門・執行長'));
t('chip：找不到名稱退回代碼', () => assert.equal(L.ruleTargetText({ ladder: 'hq', dept: 'zz', title: 'qq' }, ORG), '總部・zz・qq'));

const RULES = [
  { rule_id: 'R019', ladder: 'hq', dept: 'hr', title: 'hm', perm: 'platform.permmap' },
  { rule_id: 'R001', ladder: 'store', dept: '', title: 'sm', perm: 'audit.read.own' },
  { rule_id: 'R005', ladder: 'hq', dept: 'ops', title: '*', perm: 'audit.read' },
  { rule_id: 'R007', ladder: 'hq', dept: '', title: 'ceo', perm: 'audit.read' },
  { rule_id: 'R002', ladder: 'office', dept: '', title: 'osv', perm: 'audit.read.brand' }
];
const DATA = Object.assign({ rules: RULES, grantable: L.FEATURE_ORDER.slice().reverse(), locked: ['platform.users', 'platform.permmap', 'audit.write', 'platform.staff', 'payroll.write', 'pnl.admin'] }, ORG);

t('對照表 37 列（2026-12-25 加新店工程三碼 platform.eng-edit／eng-ops／eng-fin；2026-12-22 加年度計畫 platform.mktplan-view／edit；2026-11-18 加匯款清單 platform.remit；2026-11-13 加考勤作廢 att.void；2026-11-02 加 AI 小幫手）、順序固定（2026-10-30 作廢巡檢碼；2026-10-29 補績效評核四碼、營運巡檢五碼）（不跟後端 grantable 順序）', () => {
  const rows = L.featureRows(DATA);
  assert.equal(rows.length, 37);
  assert.equal(rows[19].perm, 'transfer.write');
  assert.equal(rows[19].name, '調撥管理');
  assert.equal(rows[11].perm, 'att.void');
  assert.equal(rows[11].name, '人資考勤代理');
  assert.equal(rows[14].perm, 'platform.bulletin');
  assert.equal(rows[14].name, '公告管理');
  assert.deepEqual(rows.map((r) => r.perm), L.FEATURE_ORDER);
  assert.equal(rows[0].name, '看自己店稽核');
  assert.equal(rows[8].name, '改權限對照表');
  assert.equal(rows[9].name, '收支作廢');
  assert.equal(rows[10].name, '額外考勤核定');
  assert.equal(rows[12].name, '薪酬計算');
  assert.equal(rows[13].name, '收支管理');
});
t('鎖住的兩列', () => {
  const locked = L.featureRows(DATA).filter((r) => r.locked).map((r) => r.perm);
  assert.deepEqual(locked.slice().sort(), ['audit.write', 'payroll.write', 'platform.permmap', 'platform.staff', 'platform.users', 'pnl.admin']);
});
t('同一列的 chip 依階梯→部門排', () => {
  const r = L.featureRows(DATA).find((x) => x.perm === 'audit.read');
  assert.deepEqual(r.rules.map((x) => x.text), ['總部・全部部門・執行長', '總部・營運部・全部職稱']);
});
t('★對照表列以後端 grantable 為準（FEATURE_ORDER 只管排序與中文名；後端沒給的碼不畫，多給的接在後面；沒回才退回全部，2026-10-29）', () => {
  const sub = L.featureRows(Object.assign({}, DATA, { grantable: ['pnl.read', 'audit.read', 'x.new'] }));
  assert.deepEqual(sub.map((r) => r.perm), ['audit.read', 'pnl.read', 'x.new']);
  assert.equal(L.featureRows(Object.assign({}, DATA, { grantable: [] })).length, 37, '空陣列當沒回');
  assert.equal(L.featureRows(Object.assign({}, DATA, { grantable: undefined })).length, 37);
});
t('沒有規則的功能 rules 為空', () => assert.deepEqual(L.featureRows(DATA).find((x) => x.perm === 'dorm.write').rules, []));

t('錯誤碼 → 中文（2026-10-29：後端有 error 字串就優先顯示，沒有或只是代碼才套固定句）', () => {
  assert.equal(L.errorText({ ok: false, error: 'perm_self', code: 'perm_self' }), '這個改動會改到你自己的權限，請系統管理員處理');
  assert.equal(L.errorText({ ok: false, code: 'perm_self' }), '這個改動會改到你自己的權限，請系統管理員處理');
  assert.equal(L.errorText({ ok: false, error: '不能對自己設定例外', data: { code: 'perm_self' } }), '不能對自己設定例外', '後端 permAcFail_ 的 message 經 api.js 落在 error → 優先顯示');
  assert.equal(L.errorText({ ok: false, error: 'perm_locked', data: { code: 'perm_locked' } }), '只有系統管理員能改這個功能的對象');
  assert.equal(L.errorText({ ok: false, error: '', data: { code: 'no_perm' } }), '沒有權限');
  assert.equal(L.errorText({ ok: false, error: '人資主管要請系統管理員設定', data: { code: 'perm_admin_only' } }), '人資主管要請系統管理員設定');
  assert.equal(L.errorText({ ok: false, error: '後端原文' }), '後端原文');
});

t('alerts：非 admin 不回', () => assert.deepEqual(L.computeAlerts({ isAdmin: false, audit: { unseen: 3 } }), []));
t('alerts：未讀異動', () => {
  const a = L.computeAlerts({ isAdmin: true, audit: { inited: true, unseen: 3 }, stores: { inited: true, items: [], units: [] } });
  assert.deepEqual(a, [{ level: 'warn', text: '有 3 筆權限異動待看', view: 'audit' }]);
});
t('alerts：門市單位沒對照稽核店', () => {
  const stores = { inited: true, items: [{ unit: 'a', audit_store: 'sxl-gf' }, { unit: 'b', audit_store: '' }],
    units: [{ code: 'a', ladder: 'store' }, { code: 'b', ladder: 'store' }, { code: 'c', ladder: 'store' }, { code: 'h', ladder: 'hq' }] };
  const a = L.computeAlerts({ isAdmin: true, audit: { inited: true, unseen: 0 }, stores });
  assert.deepEqual(a, [{ level: 'info', text: '有 2 個門市單位還沒對照稽核店', view: 'stores' }]);
});
t('2026-12-30 驗收 16：店別對照下拉寫「單位名（代碼）」，沒有單位名才只寫代碼', () => {
  const d = { units: [{ code: 'a', name: '甲店' }, { code: 'b', name: '乙店' }], items: [{ unit: 'a', audit_store: 'mzt-x' }, { unit: 'b', audit_store: 'mzt-x' }, { unit: 'gone', audit_store: 'old' }, { unit: 'z', unit_name: '丙店', audit_store: 'p' }] };
  assert.equal(L.storeCodeLabel(d, 'mzt-x'), '甲店、乙店（mzt-x）');
  assert.equal(L.storeCodeLabel(d, 'p'), '丙店（p）');
  assert.equal(L.storeCodeLabel(d, 'old'), 'old');
  assert.equal(L.storeCodeLabel(null, 'x'), 'x');
});
t('2026-12-30 驗收 17：「誰改的／建立者」顯示名稱、退回代碼，且「原因」前的全形空格還在', () => {
  const read = (f) => _fs.readFileSync(new URL('../modules/perms/views/' + f, import.meta.url), 'utf8');
  assert.match(read('audit.js'), /誰改的：\$\{esc\(it\.by_name \|\| it\.by\)\}\u3000原因：/);
  assert.match(read('ex.js'), /建立者：\$\{esc\(x\.created_by_name \|\| x\.created_by\)\}\$\{x\.created_at/);
});
t('alerts：全部正常＝空；未初始化＝一列提醒', () => {
  assert.deepEqual(L.computeAlerts({ isAdmin: true, audit: { inited: true, unseen: 0 }, stores: { inited: true, items: [], units: [] } }), []);
  assert.deepEqual(L.computeAlerts({ isAdmin: true, map: { inited: false } }), [{ level: 'warn', text: '權限設定還沒初始化', view: 'map' }]);
});

t('例外狀態與排序', () => {
  assert.equal(L.exStatus({ status: 'expired', active: true }).dim, true);
  assert.equal(L.exStatus({ status: 'revoked', active: false }).revocable, false);
  assert.equal(L.exStatus({ status: 'active', active: true }).dim, false);
  const s = L.sortExItems([{ ex_id: 'X1', status: 'revoked', created_at: '2026-10-03' }, { ex_id: 'X2', status: 'active', created_at: '2026-10-01' }, { ex_id: 'X3', status: 'expired', created_at: '2026-10-02' }]);
  assert.deepEqual(s.map((x) => x.ex_id), ['X2', 'X3', 'X1']);
  assert.equal(L.untilText(''), '不到期');
  assert.equal(L.untilText('2026-10-31'), '到 2026-10-31');
});
t('找同仁：編號、姓名、同名、找不到', () => {
  const staff = [{ emp_no: 'DZY001', name: '王小明' }, { emp_no: 'DZY002', name: '李大華' }, { emp_no: 'DZY003', name: '李大華' }];
  assert.equal(L.resolvePerson('dzy001', staff).person.emp_no, 'DZY001');
  assert.equal(L.resolvePerson('DZY001 王小明', staff).person.emp_no, 'DZY001');
  assert.equal(L.resolvePerson('王小明', staff).person.emp_no, 'DZY001');
  assert.ok(L.resolvePerson('李大華', staff).error.includes('同名'));
  assert.ok(L.resolvePerson('沒這人', staff).error);
  assert.ok(L.resolvePerson('', staff).error);
});
t('拿掉看全部店稽核的提示', () => {
  assert.ok(L.removeAuditReadHint('audit.read', 'remove').includes('填單權限仍可看全部店'));
  assert.equal(L.removeAuditReadHint('audit.read', 'add'), '');
  assert.equal(L.removeAuditReadHint('dorm.read', 'remove'), '');
});
t('權限異動白話', () => {
  const v = L.auditRowView({ cause: 'staff_edit', emp_no: 'DZY001', name: '王小明', added: 'audit.read.own', removed: 'dorm.read,audit.write' });
  assert.equal(v.who, '王小明（DZY001）');
  assert.equal(v.causeText, '改了同仁的單位／職稱');
  assert.deepEqual(v.added, ['看自己店稽核']);
  assert.deepEqual(v.removed, ['看宿舍清單', '填稽核單與門市管理']);
  const m = L.auditRowView({ cause: 'perm_map', detail: { rules_added: ['R020'], rules_removed: [], affected: 4, people: [] } });
  assert.equal(m.isMap, true);
  assert.equal(m.summary, '新增 1 條、移除 0 條規則，影響 4 人');
  assert.equal(L.causeText('perm_ex'), '個別例外');
});

// ---- 我的資料：我能用的功能 ----
const prof = { title_name: '店長', dept_name: '人資部' };
t('來源文字', () => {
  assert.equal(B.sourceText({ source: 'title' }, prof), '因為職稱：店長');
  assert.equal(B.sourceText({ source: 'dept' }, prof), '因為部門：人資部');
  assert.equal(B.sourceText({ source: 'exception', until: '2026-10-31' }, prof), '個別例外，到 10/31');
  assert.equal(B.sourceText({ source: 'exception' }, prof), '個別例外');
  assert.equal(B.sourceText({ source: 'implied' }, prof), '因為能填稽核單');
  assert.equal(B.sourceText({ source: 'role' }, prof), '系統角色');
});
t('稽核範圍文字', () => {
  assert.equal(B.scopeText('all', []), '全部店');
  assert.equal(B.scopeText(['sxl-gf'], ['audit.read.own']), '自己店');
  assert.equal(B.scopeText(['a', 'b', 'c'], ['audit.read.brand']), '自己品牌 3 家');
  assert.equal(B.scopeText('none', []), '');
});
t('同功能多來源合併一列、隱藏登入碼', () => {
  const lines = B.permLines([
    { perm: 'audit.read', source: 'title' }, { perm: 'audit.read', source: 'exception', until: '2026-10-31' },
    { perm: 'platform.login', source: 'role' }, { perm: 'platform.self', source: 'role' }
  ], prof);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].name, '看全部店稽核');
  assert.deepEqual(lines[0].texts, ['因為職稱：店長', '個別例外，到 10/31']);
});
t('enabled:false 不顯示這塊', () => {
  const esc = (s) => String(s);
  assert.equal(B.permBlockHtml({ enabled: false }, prof, esc), '');
  assert.equal(B.permBlockHtml(null, prof, esc), '');
  const h = B.permBlockHtml({ enabled: true, items: [{ perm: 'audit.read.own', source: 'title' }], audit_scope: ['sxl-gf'] }, prof, esc);
  assert.ok(h.includes('我能用的功能') && h.includes('因為職稱：店長') && h.includes('稽核範圍：自己店'));
});

// ---- manifest ----
t('perms manifest 合法、dept=it（2026-10-27 Eason：權限設定移到資訊部門）、四個分頁', () => {
  const r = validateManifest(permsManifest);
  assert.ok(r.ok, JSON.stringify(r.errors));
  assert.equal(permsManifest.dept, 'it');
  assert.deepEqual(permsManifest.requires, ['platform.permmap']);
  assert.deepEqual(permsManifest.views.map((v) => v.id), ['map', 'ex', 'stores', 'audit']);
  assert.deepEqual(permsManifest.views.slice(1).map((v) => v.requires[0]), ['platform.permmap', 'platform.permex', 'platform.permex']);
});
t('稽核兩模組 requires', () => {
  for (const m of [stockManifest, opsManifest]) {
    assert.ok(validateManifest(m).ok);
    assert.deepEqual(m.requires, ['audit.read', 'audit.read.brand', 'audit.read.own']);
    const v = (id) => (m.views.find((x) => x.id === id) || {}).requires;
    assert.deepEqual(v('overview'), ['audit.read', 'audit.read.brand']);
    assert.deepEqual(v('report'), ['audit.read', 'audit.read.brand']);
    assert.deepEqual(v('fill'), ['audit.write']);
    assert.deepEqual(v('my'), ['audit.read.own']);
  }
  const s = stockManifest.views;
  assert.deepEqual(s.find((x) => x.id === 'analysis').requires, ['audit.read', 'audit.read.brand']);
  assert.deepEqual(s.find((x) => x.id === 'stores').requires, ['audit.write']);
});
t('試跑模式放行五個讀取 action、不放行寫入', () => {
  for (const a of ['permMapGet', 'permExList', 'permStoreGet', 'myPerms', 'permAuditList', 'permWho']) assert.ok(READ_ACTIONS.platform.includes(a), a);
  for (const a of ['permInit', 'permMapSave', 'permExSave', 'permExRevoke', 'permStoreSave', 'permAuditSeen']) assert.ok(!READ_ACTIONS.platform.includes(a), a);
});

// ---------- 對照表改版（版本 B） ----------
const ORG_B = Object.assign({}, ORG, {
  titles: ORG.titles.concat([{ code: 'pt', name: '計時同仁', ladder: 'store', rank: 1 }, { code: 'gm', name: '總經理', ladder: 'hq', rank: 8 }, { code: 'hs', name: '部門同仁', ladder: 'hq', rank: 1 }])
});
const DATA_B = Object.assign({ rules: RULES.concat([
  { rule_id: 'R020', ladder: 'hq', dept: 'hr', title: '*', perm: 'platform.permmap' },
  { rule_id: 'R021', ladder: 'hq', dept: '', title: '*', perm: 'dorm.read' },     // 不在清單上的目標 → 其他
  { rule_id: 'R022', ladder: 'store', dept: '', title: '*', perm: 'dorm.read' }   // 門市全部職稱 → 其他
]), locked: ['platform.users', 'platform.permmap', 'audit.write', 'platform.staff'], counts: { 'store||sm': 9 } }, ORG_B);

t('身分清單：分組與順序', () => {
  const g = L.identityGroups(DATA_B);
  assert.deepEqual(g.map((x) => x.id), ['store', 'office', 'hq-dept', 'hq-top', 'other']);
  assert.deepEqual(g[0].items.map((x) => x.name), ['計時同仁', '店長']);   // 依職級
  assert.deepEqual(g[2].items.map((x) => x.key), ['hq|hr|*', 'hq|hr|hm', 'hq|ops|*', 'hq|ops|hm']);
  assert.deepEqual(g[2].items.map((x) => x.name), ['人資部・全部職稱', '人資部・總監', '營運部・全部職稱', '營運部・總監']);
  // 2026-10-26：總監（不分部門）排在最前，名稱帶「（全部部門）」；公告管理預設給 hq||hm
  assert.equal(g[3].title, '總部（不分部門）');
  assert.deepEqual(g[3].items.map((x) => x.key), ['hq||hm', 'hq||gm', 'hq||ceo']);
  assert.equal(g[3].items[0].name, '人資主管（全部部門）');
});
t('身分清單：現有規則目標不在清單 → 放「其他」不得隱藏', () => {
  const other = L.identityGroups(DATA_B).find((x) => x.id === 'other');
  assert.deepEqual(other.items.map((x) => x.key).sort(), ['hq||*', 'store||*']);
  assert.equal(other.items.find((x) => x.key === 'store||*').name, '門市・全部職稱');
  // 每條規則的目標都能在清單裡找到
  const all = L.identityGroups(DATA_B).flatMap((x) => x.items.map((i) => i.key));
  RULES.concat(DATA_B.rules).forEach((r) => assert.ok(all.includes(L.ruleKey(r)), L.ruleKey(r)));
});
t('身分清單：沒有多餘規則就沒有「其他」', () => assert.ok(!L.identityGroups(Object.assign({}, DATA_B, { rules: RULES })).some((x) => x.id === 'other')));

t('開關狀態：已存＋暫存', () => {
  assert.equal(L.isOn(DATA_B, {}, 'store||sm', 'audit.read.own'), true);
  assert.equal(L.isOn(DATA_B, {}, 'store||sm', 'dorm.read'), false);
  assert.equal(L.isOn(DATA_B, { 'store||sm|dorm.read': true }, 'store||sm', 'dorm.read'), true);
  assert.equal(L.isOn(DATA_B, { 'store||sm|audit.read.own': false }, 'store||sm', 'audit.read.own'), false);
});
t('未儲存變更：跟已存相同的不算', () => {
  const ch = L.pendingChanges(DATA_B, { 'store||sm|dorm.read': true, 'store||sm|audit.read.own': true });
  assert.deepEqual(ch, [{ key: 'store||sm', perm: 'dorm.read', on: true }]);
});
t('payload：開＝add、關＝remove 規則 id', () => {
  const p = L.buildPayload(DATA_B, [{ key: 'store||sm', perm: 'dorm.read', on: true }, { key: 'store||sm', perm: 'audit.read.own', on: false }, { key: 'hq|hr|hm', perm: 'platform.permmap', on: false }]);
  assert.deepEqual(p.add, [{ ladder: 'store', dept: '', title: 'sm', perm: 'dorm.read' }]);
  assert.deepEqual(p.remove, ['R001', 'R019']);
});
t('「也從…拿到」：人資主管同時命中人資部全部職稱', () => {
  assert.deepEqual(L.alsoFrom(DATA_B, {}, 'hq|hr|hm', 'platform.permmap'), ['人資部・全部職稱']);
  assert.deepEqual(L.alsoFrom(DATA_B, {}, 'hq|hr|*', 'platform.permmap'), []);          // 自己不算、且「全部職稱」不被單一職稱規則涵蓋
  assert.deepEqual(L.alsoFrom(DATA_B, {}, 'hq|ops|hm', 'platform.permmap'), []);        // 別的部門不算
  assert.deepEqual(L.alsoFrom(DATA_B, {}, 'store||sm', 'dorm.read'), ['門市・全部職稱']); // 其他分組的規則也算
  assert.deepEqual(L.alsoFrom(DATA_B, {}, 'store||sm', 'audit.read.own'), []);
});
t('「也從…拿到」：跟著暫存狀態變', () => {
  assert.deepEqual(L.alsoFrom(DATA_B, { 'hq|hr|*|platform.permmap': false }, 'hq|hr|hm', 'platform.permmap'), []);
  assert.deepEqual(L.alsoFrom(DATA_B, { 'hq|ops|*|dorm.write': true }, 'hq|ops|hm', 'dorm.write'), ['營運部・全部職稱']);
});
t('變更摘要文字', () => {
  const one = [{ key: 'store||sm', perm: 'dorm.read', on: true }];
  assert.equal(L.changeSummary(DATA_B, one), '店長 多了『看宿舍清單』');
  assert.equal(L.changeSummary(DATA_B, [{ key: 'store||sm', perm: 'audit.read.own', on: false }]), '店長 少了『看自己店稽核』');
  const two = one.concat([{ key: 'hq|hr|hm', perm: 'dorm.write', on: true }]);
  assert.equal(L.changeSummary(DATA_B, two), '店長 多了『看宿舍清單』、人資部・總監 多了『宿舍建約點交』');
  const many = two.concat([{ key: 'hq||ceo', perm: 'dorm.read', on: true }]);
  assert.equal(L.changeSummary(DATA_B, many), '店長 多了『看宿舍清單』、人資部・總監 多了『宿舍建約點交』 等 3 項');
  assert.equal(L.changeSummary(DATA_B, []), '');
});
t('preview 名單：文字與截斷', () => {
  const mk = (i, added, removed) => ({ emp_no: 'DZY' + String(i).padStart(3, '0'), name: '同仁' + i, added: added || [], removed: removed || [] });
  const v1 = L.previewView([mk(1, ['dorm.read'], ['audit.read.own'])], 30);
  assert.equal(v1.total, 1);
  assert.equal(v1.rest, 0);
  assert.deepEqual(v1.lines[0], { who: '同仁1（DZY001）', text: '多了 看宿舍清單；少了 看自己店稽核' });
  const people = Array.from({ length: 45 }, (_, i) => mk(i + 1, ['dorm.read']));
  const v2 = L.previewView(people, 30);
  assert.equal(v2.lines.length, 30);
  assert.equal(v2.rest, 15);
  assert.equal(v2.total, 45);
  assert.equal(L.previewView(people.slice(0, 30), 30).rest, 0);
  assert.equal(L.previewView(null).total, 0);
});
t('搜尋結果的來源白話與「我能用的功能」一致', () => {
  const profile = { title_name: '店長', dept_name: '人資部' };
  [{ source: 'title' }, { source: 'dept' }, { source: 'exception', until: '2026-10-31' }, { source: 'exception' }, { source: 'implied' }, { source: 'role' }, { source: 'x' }]
    .forEach((src) => assert.equal(L.sourceText(src, profile), B.sourceText(src, profile), src.source));
  const items = [{ perm: 'audit.read.own', source: 'title', name_zh: '稽核：我的門市' }, { perm: 'platform.login', source: 'role' }, { perm: 'dorm.read', source: 'exception', until: '2026-10-31' }, { perm: 'dorm.read', source: 'title' }];
  const mine = B.permLines(items, profile).map((x) => [x.perm, x.name, x.texts]);
  const who = L.whoLines(Object.assign({ sources: items }, profile)).map((x) => [x.perm, x.name, x.texts]);
  assert.deepEqual(who, mine);
  for (const [s, perms] of [['all', []], ['none', []], [[], []], [['a'], []], [['a', 'b'], ['audit.read.brand']]]) assert.equal(L.scopeLabel(s, perms), B.scopeText(s, perms));
});
t('★前後端功能清單一致（2026-10-29）：FEATURE_ORDER＝Perms.gs PERM_GRANTABLE；HR_EX_FEATURES＝StoreOps.gs STORE_HR_GRANTABLE', () => {
  const fs = _fs; const vm = _vm;
  const gs = fs.readFileSync(new URL('../apps-script/platform/Perms.gs', import.meta.url), 'utf8');
  const so = fs.readFileSync(new URL('../apps-script/platform/StoreOps.gs', import.meta.url), 'utf8');
  const arr = (src, name) => { const m = new RegExp('var ' + name + ' = (\\[[\\s\\S]*?\\]);').exec(src); return vm.runInNewContext(m[1].replace(/\/\/[^\n]*/g, '')); };
  assert.deepEqual(L.FEATURE_ORDER, Array.from(arr(gs, 'PERM_GRANTABLE')));
  assert.deepEqual(L.HR_EX_FEATURES, Array.from(arr(so, 'STORE_HR_GRANTABLE')));
  L.FEATURE_ORDER.forEach((p) => assert.ok(L.FEATURE_NAMES[p], '缺中文名：' + p));
});
t('★個別例外的功能下拉以後端 permExList 回的 grantable 為準；沒回才退回前端清單（2026-10-29）', () => {
  assert.deepEqual(L.exFeatureList({ grantable: ['a.b', 'c.d'] }, true), ['a.b', 'c.d']);
  assert.deepEqual(L.exFeatureList({ grantable: ['store.void'] }, false), ['store.void']);
  assert.deepEqual(L.exFeatureList({ grantable: ['ok', 7, '', null] }, true), ['ok'], '只收非空字串');
  assert.deepEqual(L.exFeatureList({}, true), L.FEATURE_ORDER);
  assert.deepEqual(L.exFeatureList(null, false), L.HR_EX_FEATURES);
  assert.deepEqual(L.exFeatureList({ grantable: [] }, true), L.FEATURE_ORDER, '空陣列當沒回');
});
t('人資主管在個別例外只能選的三碼（2026-10-26 加公告管理），都在可給清單裡', () => {
  assert.deepEqual(L.HR_EX_FEATURES, ['store.void', 'att.extra', 'att.void', 'platform.bulletin']);
  L.HR_EX_FEATURES.forEach((p) => assert.ok(L.FEATURE_ORDER.includes(p), p));
});
t('薪酬負責門市（payroll.store@，docs/payroll-scope/spec.md §5）：代碼、名稱', () => {
  assert.equal(L.payrollStoreCode('CF'), 'payroll.store@CF');
  assert.equal(L.payrollStoreCode(' mztjs '), 'payroll.store@MZTJS');
  ['A B', '', 'A', 'ABCDEFGHIJKLM', 'a@b', null].forEach((c) => assert.equal(L.payrollStoreCode(c), '', String(c)));
  assert.equal(L.payrollStoreOf('payroll.store@CF'), 'CF');
  ['att.view@ck', 'payroll.store@', 'payroll.store@cf', 'payroll.write', '', null].forEach((c) => assert.equal(L.payrollStoreOf(c), '', String(c)));
  const stores = [{ code: 'MZTJS', name: '墨竹亭金山', active: true }];
  assert.equal(L.featureName('payroll.store@MZTJS', null, stores), '薪酬負責門市：墨竹亭金山（MZTJS）');
  assert.equal(L.featureName('payroll.store@CF', null, stores), '薪酬負責門市：CF');
  assert.equal(L.featureName('payroll.store@CF'), '薪酬負責門市：CF');
  assert.ok(!L.FEATURE_ORDER.includes('payroll.store@CF'));
});
t('薪資門市清單解析（殼對代轉 ns 可能多包一層 data.data）', () => {
  const rows = [{ code: 'CF', name: '央廚', active: true }, { code: 'OLD', name: '舊店', active: false }, { code: '', name: 'x' }, null];
  const want = [{ code: 'CF', name: '央廚', active: true }, { code: 'OLD', name: '舊店', active: false }];
  assert.deepEqual(L.parsePayrollStores({ ok: true, data: { stores: rows } }), want);
  assert.deepEqual(L.parsePayrollStores({ ok: true, data: { ok: true, data: { stores: rows } } }), want);
  assert.deepEqual(L.parsePayrollStores({ ok: true, data: { data: { stores: rows } } }), want);
  assert.equal(L.parsePayrollStores({ ok: false, error: 'x' }), null);
  assert.equal(L.parsePayrollStores({ ok: true, data: {} }), null);
  assert.equal(L.parsePayrollStores(null), null);
  assert.equal(L.payrollStoreLabel({ code: 'OLD', name: '舊店', active: false }), '舊店（OLD）停用');
  assert.equal(L.payrollStoreLabel({ code: 'CF', name: '央廚', active: true }), '央廚（CF）');
});
t('薪資門市 active：薪資後端門市表存字串 \'true\'／\'false\'，布林與字串都要認（fix2-7）', () => {
  const rows = [{ code: 'A1', active: 'false' }, { code: 'A2', active: 'FALSE' }, { code: 'A3', active: ' false ' }, { code: 'A4', active: false },
    { code: 'B1', active: 'true' }, { code: 'B2', active: true }, { code: 'B3' }, { code: 'B4', active: '' }];
  const got = L.parsePayrollStores({ ok: true, data: { stores: rows } }).map((x) => x.code + ':' + x.active).join();
  assert.equal(got, 'A1:false,A2:false,A3:false,A4:false,B1:true,B2:true,B3:true,B4:true');
  assert.equal(L.payrollStoreLabel({ code: 'OLD', name: '舊店', active: 'false' }), '舊店（OLD）停用');
  assert.equal(L.payrollStoreLabel({ code: 'OLD', name: '舊店', active: 'FALSE' }), '舊店（OLD）停用');
  assert.equal(L.payrollStoreLabel({ code: 'CF', name: '央廚', active: 'true' }), '央廚（CF）');
});
t('每個功能都有白話說明', () => L.FEATURE_ORDER.forEach((p) => assert.ok(L.FEATURE_DESC[p], p)));
t('指定門市只看考勤（2026-10-26 docs/att-support/spec.md §2）：代碼、名稱、不在可給清單', () => {
  assert.equal(L.attViewUnitOf('att.view@mala-gf'), 'mala-gf');
  ['att.view@', 'att.view@a b', 'att.extra', 'att.view@x@y', '', null].forEach((c) => assert.equal(L.attViewUnitOf(c), '', String(c)));
  assert.equal(L.attViewCode('mala-gf'), 'att.view@mala-gf');
  assert.equal(L.attViewCode(' ck '), 'att.view@ck');
  assert.equal(L.attViewCode(''), '');
  assert.equal(L.attViewCode('a b'), '');
  const units = [{ code: 'mala-gf', name: '麻的小辛辣 新竹光復' }];
  assert.equal(L.featureName('att.view@mala-gf', units), '只看考勤（麻的小辛辣 新竹光復）');
  assert.equal(L.featureName('att.view@mala-gf', { 'mala-gf': '光復' }), '只看考勤（光復）');
  assert.equal(L.featureName('att.view@mzt-gf', units), '只看考勤（mzt-gf）');
  assert.deepEqual(['att.view@ck'].map(L.featureName), ['只看考勤（ck）']);   // Array.map 傳 index 不會壞
  assert.equal(L.featureName('att.extra', units), '額外考勤核定');
  assert.ok(!L.FEATURE_ORDER.some((p) => p.indexOf('@') !== -1) && !L.HR_EX_FEATURES.includes(L.ATT_VIEW_CHOICE), '不在可給清單、也不在人資主管清單');
  assert.equal(L.ATT_VIEW_CHOICE_NAME, '指定門市只看考勤');
  assert.equal(L.attViewUnitOf(L.ATT_VIEW_CHOICE), '');
});


if (fails.length) {
  console.log(`FAIL ${fails.length} 項：`);
  fails.forEach((f) => console.log('  - ' + f));
  process.exit(1);
}
console.log(`PASS ${pass}`);
