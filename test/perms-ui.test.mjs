/**
 * 權限設定改外觀（第 5 批，2026-12-22）純函式與分頁可見性測試。
 * 跑法：node test/perms-ui.test.mjs
 * 只改畫面：這裡釘住「分組一個開關都不能漏」「摘要文字」「例外分段」，以及第 4 點「各身分前後看得到的分頁」。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as L from '../modules/perms/lib.js';
import permsManifest from '../modules/perms/manifest.js';
import { WORK_GROUPS } from '../platform/config.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0;
const fails = [];
function t(name, fn) {
  try { fn(); pass++; } catch (e) { fails.push(`${name}｜${e.message}`); }
}

// ---- 1. 分組：用各模組 manifest 的 work 欄位（只讀），一個開關都不能漏 ----
const mods = fs.readdirSync(path.join(ROOT, 'modules')).filter((d) => fs.existsSync(path.join(ROOT, 'modules', d, 'manifest.js')));
const manifests = [];
for (const d of mods) manifests.push((await import(`../modules/${d}/manifest.js`)).default);

t('WORK_GROUPS 五組（人、店、錢、系統設定、公告與我）都有對到畫面分組標題', () => {
  assert.deepEqual(WORK_GROUPS.map((g) => g.id), ['people', 'store', 'money', 'system', 'self']);
  assert.deepEqual(L.WORK_GROUP_TITLES.map((g) => g.id), ['people', 'store', 'money', 'system', 'self', 'other']);
  WORK_GROUPS.forEach((g) => assert.ok(L.WORK_GROUP_TITLES.find((x) => x.id === g.id), g.id));
});
t('每個可給的功能碼（FEATURE_ORDER）都登記了分類，且分類是 WORK_GROUPS 之一', () => {
  const ids = new Set(WORK_GROUPS.map((g) => g.id));
  L.FEATURE_ORDER.forEach((p) => { assert.ok(L.PERM_WORK[p], p + ' 沒登記'); assert.ok(ids.has(L.PERM_WORK[p]), p); });
  assert.deepEqual(Object.keys(L.PERM_WORK).filter((p) => L.FEATURE_ORDER.indexOf(p) === -1), []);
});
t('登記的分類＝擁有這個權限碼的模組 manifest 的 work（模組 requires 提到這個碼的模組，work 要一致）', () => {
  for (const [perm, work] of Object.entries(L.PERM_WORK)) {
    const hits = manifests.filter((m) => (m.requires || []).indexOf(perm) !== -1);
    hits.forEach((m) => assert.equal(m.work, work, `${perm}：${m.id}.work=${m.work}，登記 ${work}`));
  }
});
t('已知對應（沒有 manifest requires 直接提到的碼）：考勤＝attendance、收支作廢＝門市營運、公告管理＝bulletin', () => {
  const w = (id) => manifests.find((m) => m.id === id).work;
  assert.equal(L.PERM_WORK['att.extra'], w('attendance'));
  assert.equal(L.PERM_WORK['att.void'], w('attendance'));
  assert.equal(L.PERM_WORK['store.void'], w('storeops'));
  assert.equal(L.PERM_WORK['platform.bulletin'], w('bulletin'));
  assert.equal(L.PERM_WORK['platform.permmap'], w('perms'));
  assert.equal(L.PERM_WORK['platform.aihelp'], w('ai-help'));
  ['platform.eval-manage', 'platform.eval-brand', 'platform.eval-all', 'platform.eval-admin'].forEach((p) => assert.equal(L.PERM_WORK[p], w('eval')));
  assert.equal(L.PERM_WORK['platform.staff'], w('staff'));
});
t('featureGroups：每一列恰好在一組、沒有漏；對不到分類的碼自成「其他」放最後；組內順序照原列順序', () => {
  const data = { grantable: L.FEATURE_ORDER.concat(['zz.future', 'yy.other']), locked: [], rules: [], names: {} };
  const rows = L.featureRows(data);
  const groups = L.featureGroups(rows);
  const flat = groups.flatMap((g) => g.rows.map((r) => r.perm));
  assert.equal(flat.length, rows.length);
  assert.deepEqual(flat.slice().sort(), rows.map((r) => r.perm).sort());
  assert.equal(groups[groups.length - 1].id, 'other');
  assert.deepEqual(groups[groups.length - 1].rows.map((r) => r.perm), ['zz.future', 'yy.other']);
  assert.deepEqual(groups.map((g) => g.id), ['people', 'store', 'money', 'system', 'self', 'other']);
  groups.forEach((g) => assert.deepEqual(g.rows.map((r) => r.perm), rows.filter((r) => g.rows.indexOf(r) !== -1).map((r) => r.perm)));
});
t('featureGroups：後端只給部分碼時只出現有列的組，不出現空組', () => {
  const g = L.featureGroups(L.featureRows({ grantable: ['platform.bulletin', 'cashbook.write'] }));
  assert.deepEqual(g.map((x) => x.id), ['money', 'self']);
});

// ---- 2. 底列文字 ----
const DATA = {
  titles: [{ code: 'sm', name: '店長', ladder: 'store', rank: 3 }, { code: 'pt', name: '計時同仁', ladder: 'store', rank: 1 }],
  ladders: [{ code: 'store', name: '門市' }], depts: [],
  rules: [{ rule_id: 'R001', ladder: 'store', dept: '', title: 'sm', perm: 'dorm.read' }]
};
t('changeBarText：沒有改動＝0、空字串', () => { const b = L.changeBarText(DATA, []); assert.equal(b.count, 0); assert.equal(b.text, ''); });
t('changeBarText：一項一律寫身分名「改了 1 項：店長・公告管理 關 → 開」', () => {
  const b = L.changeBarText(DATA, [{ key: 'store||sm', perm: 'platform.bulletin', on: true }]);
  assert.equal(b.text, '改了 1 項：店長・公告管理 關 → 開');
  assert.equal(b.head, '改了 1 項');
  assert.deepEqual(b.who, ['店長']);
  assert.equal(b.whoText, '店長');
});
t('changeBarText：關掉＝「開 → 關」；同身分兩項只在前面寫一次身分名', () => {
  const b = L.changeBarText(DATA, [{ key: 'store||sm', perm: 'dorm.read', on: false }, { key: 'store||sm', perm: 'platform.bulletin', on: true }]);
  assert.equal(b.text, '改了 2 項：店長・看宿舍清單 開 → 關、公告管理 關 → 開');
});
t('changeBarText：只改店長一項、目前選的是計時同仁 → 仍寫店長，並有「含其他身分的改動」提示', () => {
  const ch = [{ key: 'store||sm', perm: 'dorm.read', on: true }];
  const b = L.changeBarText(DATA, ch, 'store||pt');
  assert.equal(b.text, '改了 1 項：店長・看宿舍清單 關 → 開');
  assert.equal(b.others, true);
  assert.equal(b.notice, '含其他身分的改動，儲存會一起送出');
  const same = L.changeBarText(DATA, ch, 'store||sm');
  assert.equal(same.others, false);
  assert.equal(same.notice, '');
  assert.equal(L.changeBarText(DATA, ch).others, false, '沒傳目前身分＝不判斷');
});
t('changeBarText：兩個身分各改一項 → 依身分分組、各寫身分名；目前選其一仍有提示', () => {
  const b = L.changeBarText(DATA, [{ key: 'store||sm', perm: 'platform.bulletin', on: true }, { key: 'store||pt', perm: 'dorm.read', on: true }], 'store||pt');
  assert.equal(b.text, '改了 2 項：店長・公告管理 關 → 開；計時同仁・看宿舍清單 關 → 開');
  assert.equal(b.others, true);
  assert.equal(b.whoText, '店長、計時同仁');
});
t('changeBarText：超過 2 項只列前 2 項、接「…等 N 項」（改版前「超過 2 項顯示…」的等價檢查），完整在 full、身分依分組', () => {
  const b = L.changeBarText(DATA, [
    { key: 'store||sm', perm: 'platform.bulletin', on: true }, { key: 'store||pt', perm: 'platform.bulletin', on: true }, { key: 'store||pt', perm: 'dorm.read', on: true }], 'store||sm');
  assert.equal(b.text, '改了 3 項：店長・公告管理 關 → 開；計時同仁・公告管理 關 → 開…等 3 項');
  assert.equal(b.full, '改了 3 項：店長・公告管理 關 → 開；計時同仁・公告管理 關 → 開、看宿舍清單 關 → 開');
  assert.doesNotMatch(b.text, /看宿舍清單/, '第 3 項只在 full，不在截斷文字');
  assert.equal(b.groups.length, 2);
  assert.equal(b.groups[1].items.length, 2);
  // 同一身分超過 2 項也截斷
  const c = L.changeBarText(DATA, [
    { key: 'store||sm', perm: 'platform.bulletin', on: true }, { key: 'store||sm', perm: 'dorm.read', on: false }, { key: 'store||sm', perm: 'platform.aihelp', on: true }]);
  assert.equal(c.text, '改了 3 項：店長・公告管理 關 → 開、看宿舍清單 開 → 關…等 3 項');
});
t('changeBarText：三個以上身分 → whoText 改寫「N 個身分」', () => {
  const D = Object.assign({}, DATA, { titles: DATA.titles.concat([{ code: 'am', name: '副店長', ladder: 'store', rank: 2 }]) });
  const b = L.changeBarText(D, ['store||sm', 'store||pt', 'store||am'].map((k) => ({ key: k, perm: 'dorm.read', on: true })));
  assert.equal(b.whoText, '3 個身分');
  assert.deepEqual(b.who, ['店長', '計時同仁', '副店長']);
});
t('onCount：算含畫面暫存的已開項數', () => {
  const d = Object.assign({ grantable: ['dorm.read', 'platform.bulletin'] }, DATA);
  assert.equal(L.onCount(d, null, 'store||sm'), 1);
  assert.equal(L.onCount(d, { 'store||sm|platform.bulletin': true }, 'store||sm'), 2);
  assert.equal(L.onCount(d, { 'store||sm|dorm.read': false }, 'store||sm'), 0);
});

// ---- 3. 個別例外：分段、搜尋、到期天數 ----
const EX = [
  { ex_id: 'X1', emp_no: 'DZY011', name: '測試甲', perm: 'cashbook.write', mode: 'add', until: '2026-12-31', note: '代班', status: 'active', active: true, created_at: '2026-12-01' },
  { ex_id: 'X2', emp_no: 'DZY012', name: '測試乙', perm: 'audit.read', mode: 'add', until: '2020-01-01', note: '結束', status: 'expired', active: true, created_at: '2026-09-01' },
  { ex_id: 'X3', emp_no: 'DZY013', name: '測試丙', perm: 'store.void', mode: 'remove', until: '', note: '撤', status: 'revoked', active: false, created_at: '2026-10-01' },
  { ex_id: 'X4', emp_no: 'DZY014', name: '測試丁', perm: 'att.extra', mode: 'add', until: '', note: '支援', status: 'active', active: true, created_at: '2026-12-10' }
];
t('exSegments：有效＝生效中；過期與已撤銷另一段；各自新的在前；合起來一筆不少', () => {
  const s = L.exSegments(EX);
  assert.deepEqual(s.live.map((x) => x.ex_id), ['X4', 'X1']);
  assert.deepEqual(s.other.map((x) => x.ex_id), ['X2', 'X3']);
  assert.equal(s.live.length + s.other.length, EX.length);
});
t('exMatches：姓名、編號、功能名稱、原因都找得到；空字串＝全部', () => {
  const nm = (p) => L.featureName(p);
  assert.ok(L.exMatches(EX[0], '', nm));
  assert.ok(L.exMatches(EX[0], '測試甲', nm));
  assert.ok(L.exMatches(EX[0], 'dzy011', nm));
  assert.ok(L.exMatches(EX[0], '收支', nm));
  assert.ok(L.exMatches(EX[0], '代班', nm));
  assert.ok(!L.exMatches(EX[0], '薪酬', nm));
});
t('daysLeft：今天＝0、明天＝1、昨天＝-1、跨月；沒日期＝null', () => {
  assert.equal(L.daysLeft('2026-12-22', '2026-12-22'), 0);
  assert.equal(L.daysLeft('2026-12-31', '2026-12-22'), 9);
  assert.equal(L.daysLeft('2027-01-15', '2026-12-22'), 24);
  assert.equal(L.daysLeft('2026-12-21', '2026-12-22'), -1);
  assert.equal(L.daysLeft('', '2026-12-22'), null);
});

// ---- 4. 第 4 點：各身分前後看得到的分頁（分頁看不看得到＝manifest views requires 任一符合；改版前後 manifest 的 requires 沒動） ----
const BASE = fs.readFileSync(path.join(ROOT, 'modules/perms/manifest.js'), 'utf8');
const requiresOf = (id) => (permsManifest.views.find((v) => v.id === id) || {}).requires;
t('manifest 四個分頁的 requires 與改版前逐字相同（map／ex＝platform.permmap、stores／audit＝platform.permex）', () => {
  assert.deepEqual(permsManifest.views.map((v) => [v.id, v.name, v.requires]), [
    ['map', '對照表', ['platform.permmap']], ['ex', '個別例外', ['platform.permmap']],
    ['stores', '店別對照', ['platform.permex']], ['audit', '權限異動', ['platform.permex']]]);
  assert.deepEqual(permsManifest.requires, ['platform.permmap']);
  assert.ok(!/dynamicTabs/.test(BASE));
});
const can = (perms) => (p) => perms.indexOf('*') !== -1 || perms.indexOf(p) !== -1;
// 改版前（2ab5c05）manifest 的四個分頁，逐字寫死在這裡當「前」；「後」讀現在的 manifest
const BEFORE_VIEWS = [
  { id: 'map', name: '對照表', requires: ['platform.permmap'] }, { id: 'ex', name: '個別例外', requires: ['platform.permmap'] },
  { id: 'stores', name: '店別對照', requires: ['platform.permex'] }, { id: 'audit', name: '權限異動', requires: ['platform.permex'] }];
const tabsOf = (views, perms) => views.filter((v) => (v.requires || []).some(can(perms))).map((v) => v.name);
const tabsFor = (perms) => tabsOf(permsManifest.views, perms);
// 後端 permExList（permAcExAuth_）放行誰：admin；在職、主要部門 hr、職稱 hm、且有 platform.permmap 的人資部總監
const IDS = [
  { who: '系統管理員（admin）', user: { role: 'admin' }, perms: ['*'], profile: null },
  { who: '人資部總監（有 platform.permmap）', user: { role: 'staff' }, perms: ['platform.self', 'platform.staff', 'platform.permmap'], profile: { status: 'active', dept: 'hr', title: 'hm' } },
  { who: '其他部門總監（被給了 platform.permmap）', user: { role: 'staff' }, perms: ['platform.self', 'platform.permmap'], profile: { status: 'active', dept: 'ops', title: 'hm' } },
  { who: '人資部一般同仁（被給了 platform.permmap）', user: { role: 'staff' }, perms: ['platform.self', 'platform.permmap'], profile: { status: 'active', dept: 'hr', title: 'hs' } },
  { who: '一般有 platform.permmap 的人（店長）', user: { role: 'staff' }, perms: ['platform.self', 'platform.permmap'], profile: { status: 'active', dept: '', title: 'sm' } },
  { who: '一般同仁（沒有 platform.permmap）', user: { role: 'staff' }, perms: ['platform.self'], profile: { status: 'active', dept: '', title: 'pt' } }
];
const table = [];
for (const id of IDS) {
  const tabs = tabsFor(id.perms);
  const backendEx = L.exAccessOf(id.user, id.profile).allowed;
  table.push({ 身分: id.who, 改版前分頁: tabsOf(BEFORE_VIEWS, id.perms).join('／') || '（整個模組看不到）', 改版後分頁: tabsFor(id.perms).join('／') || '（整個模組看不到）', 後端放行個別例外: backendEx ? '是' : '否',
    進個別例外會看到: !tabs.includes('個別例外') ? '—' : (backendEx ? '清單與表單' : '「沒有權限」說明') });
}
t('各身分前後看得到的分頁相同；後端放行的人（admin、人資部總監）一個都不少', () => {
  table.forEach((r) => assert.equal(r.改版前分頁, r.改版後分頁));
  assert.equal(table[0].改版後分頁, '對照表／個別例外／店別對照／權限異動');
  assert.equal(table[1].改版後分頁, '對照表／個別例外');
  assert.equal(table[1].後端放行個別例外, '是');
  assert.equal(table[0].後端放行個別例外, '是');
});
t('後端會擋的人（其他部門總監、人資部一般同仁、店長）：分頁看得到（前端分不出），進去顯示清楚的一句說明', () => {
  [2, 3, 4].forEach((i) => {
    assert.equal(table[i].後端放行個別例外, '否');
    assert.equal(table[i].進個別例外會看到, '「沒有權限」說明');
  });
  assert.equal(table[5].改版後分頁, '（整個模組看不到）');
  const txt = L.noPermText({ ok: false, error: '沒有權限', data: { code: 'no_perm' } }, 'ex');
  assert.match(txt, /系統管理員與人資部總監/);
  assert.equal(L.noPermText({ ok: false, error: '系統忙碌' }, 'ex'), '');
});
t('exAccessOf：人資部總監但離職（status≠active）或兼任部門不算（只看主要部門）', () => {
  assert.equal(L.exAccessOf({ role: 'staff' }, { status: 'inactive', dept: 'hr', title: 'hm' }).allowed, false);
  assert.equal(L.exAccessOf({ role: 'manager' }, { status: 'active', dept: 'hr', title: 'hm' }).allowed, false);
  assert.equal(L.exAccessOf({ role: 'staff' }, null).allowed, false);
});

// ---- 5. 檔案層檢查：沒動 platform／apps-script 以外的規則；字級沒寫死 ----
t('perms 模組樣式的字級都是 calc(Npx * var(--fz))（沒有寫死的 font-size: Npx）', () => {
  for (const f of ['lib.js', 'views/map.js', 'views/ex.js', 'views/stores.js', 'views/audit.js']) {
    const src = fs.readFileSync(path.join(ROOT, 'modules/perms', f), 'utf8');
    const bad = src.match(/font-size:\s*\d+(\.\d+)?px/g);
    assert.equal(bad, null, f + ' ' + bad);
  }
});

console.log('--- 第 4 點：各身分前後看得到的分頁 ---');
console.table(table);
if (fails.length) { console.error(fails.join('\n')); console.error(`FAIL ${fails.length} / PASS ${pass}`); process.exit(1); }
console.log(`PASS ${pass}`);
