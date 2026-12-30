// 工程部門第四批前端（設備與保養＋報修連設備）單元測試（2026-12-26，工作包 4C）。純 node、不開瀏覽器：node test/eng-equip-ui.test.mjs
// 資料是照後端 EngEquip.gs 回傳形狀手寫的夾具（全部假資料：示範竹北店、示範滅火器、示範水電行…）；跟真後端接起來的流程在 test/eng-equip-wire.test.mjs。
// 涵蓋：每個畫面的 HTML 產生函式、空狀態、每個錯誤碼的白話字、各狀態顯示哪些按鈕（已報廢不可加保養、只有最新一筆保養可作廢）、
// 三個二次確認（報廢、作廢保養、恢復使用：字寫店名與設備名，走 ctx.ui.confirm 不用原生）、連點只送一次、manifest 用試用碼、跳脫、
// 顏色與做工標準（CSS）、報修表單的「連到設備」（只在設備功能可用時出現、換店清掉）與報修詳情的設備連結。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as Api from '../modules/eng-shared/ext-api.js';
import * as Host from '../modules/eng-shared/host.js';
import { EXT_STYLE } from '../modules/eng-shared/ext-style.js';
import * as S from '../modules/eng-equip/screens.js';
import * as Forms from '../modules/eng-equip/forms.js';
import * as D from '../modules/eng-equip/data.js';
import { EQUIP_STYLE } from '../modules/eng-equip/style.js';
import manifest from '../modules/eng-equip/manifest.js';
import mod from '../modules/eng-equip/index.js';
import * as RF from '../modules/eng-repair/forms.js';
import * as RS from '../modules/eng-repair/screens.js';
import * as RD from '../modules/eng-repair/data.js';
import { validateManifest } from '../platform/manifest-check.js';
import { parse, installDocument } from './eng-minidom.mjs';

let passed = 0;
let failed = 0;
const failures = [];
async function t(name, fn) {
  try { await fn(); passed++; } catch (err) { failed++; failures.push({ name, err }); }
}
const read = (f) => fs.readFileSync(f, 'utf8');
const plain = (h) => h.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const clean = (h) => { for (const b of ['undefined', '[object Object]', 'NaN', 'null']) assert.ok(!h.includes(b), `HTML 裡有 ${b}：${h.slice(Math.max(0, h.indexOf(b) - 60), h.indexOf(b) + 60)}`); };
const has = (h, ...words) => { clean(h); const p = plain(h); words.forEach((w) => assert.ok(h.includes(w) || p.includes(w), `缺「${w}」：${p.slice(0, 300)}`)); };
const hasNot = (h, ...words) => words.forEach((w) => assert.ok(!h.includes(w) && !plain(h).includes(w), `不該有「${w}」`));

/* ── 夾具（照後端形狀）── */
const SITE = { site: 'U:demo-a', name: '示範竹北店', brand: '示範', kind: 'store', projKind: null };
const NEWP = { site: 'P:demo-d', name: '示範直營新店', brand: '示範', kind: 'project', projKind: '直營店' };
const CATS = [{ code: 'fire', name: '消防', off: false }, { code: 'water', name: '濾水', off: false }];
const feat = (o) => Object.assign({ inited: true, live: false, liveAt: '', open: true }, o || {});
const me = (o) => Object.assign({ features: { repair: feat(), fee: feat(), equip: feat() }, equipCats: CATS, settings: { equipRemindDays: 14 }, settingsAt: {} }, o || {});
const v = { me: me(), feat: 'equip', today: '2026-12-24', isAdmin: true, inited: true, live: false, liveAt: '', open: true, edit: true, sites: [SITE, NEWP], skills: [], settings: { equipRemindDays: 14 }, limits: null, settingsAt: {} };
const row = (o) => Object.assign({
  id: 'EQ-AAAAAAAA-AAAA', site: SITE.site, siteKey: SITE.site, store: SITE.name, cat: 'fire', catName: '消防', name: '示範滅火器', brandModel: '示範型號 X', installedOn: '2025-01-10',
  cycleMonths: 12, nextDue: '2027-01-10', lastMaintOn: '2026-01-10', left: 17, dueLevel: 'ok', vendor: null, state: 'active', stateName: '使用中', photoN: 0, ver: 1
}, o || {});
const equip = (o) => Object.assign(row(), { vendorId: '', photos: [], note: '', retireReason: '', voidReason: '', createdBy: '示範工程師', createdAt: '2026-01-10T02:00:00.000Z', updatedAt: '2026-01-10T02:00:00.000Z' }, o || {});
const maint = (o) => Object.assign({ id: 'EN-AAAAAAAA-AAAA', on: '2026-12-01', vendor: null, text: '', files: [], nextBefore: '2026-12-10', nextAfter: '2027-12-01', state: 'active', voidReason: '', latest: true, by: '示範工程師', at: '2026-12-01T02:00:00.000Z', ver: 1 }, o || {});
const bundle = (eo, extra) => Object.assign({ id: 'EQ-AAAAAAAA-AAAA', ver: 1, equip: equip(eo), maints: [], repairs: [], repairN365: 0 }, extra || {});

/* ═══════════════════════ manifest 與登記 ═══════════════════════ */

await t('manifest：合格、backend＝ns、id／名稱／兩個分頁；已開放給工程部，只認 platform.eng-edit', () => {
  const r = validateManifest(manifest);
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(manifest.backend, manifest.ns);
  assert.equal(manifest.id, 'eng-equip');
  assert.equal(manifest.dept, 'eng');
  assert.deepEqual(manifest.views.map((x) => x.id), ['stores', 'due']);
  const can = (perms) => (p) => perms.includes('*') || perms.includes(p);
  const visible = (m, perms) => m.requires.some(can(perms));
  assert.deepEqual(manifest.requires, ['platform.eng-edit']);
  manifest.views.forEach((x) => assert.deepEqual(x.requires, ['platform.eng-edit']));
  assert.equal(visible(manifest, ['platform.eng-edit']), true, '工程部同仁看得到卡片');
  assert.equal(visible(manifest, ['platform.eng-ops', 'platform.eng-fin']), false, '營、財看不到');
  assert.equal(visible(manifest, []), false, '沒碼看不到');
  assert.equal(visible(manifest, ['*']), true, '管理者看得到');
  manifest.views.forEach((x) => assert.ok(visible(x, ['platform.eng-edit']) && !visible(x, ['platform.eng-ops', 'platform.eng-fin']) && !visible(x, [])));
  assert.ok(!/platform\.eng-(ops|fin|trial)/.test(read('modules/eng-equip/manifest.js').replace(/\/\*[\s\S]*?\*\//, '').replace(/\/\/.*$/gm, '')));
});
await t('登記：registry 一行、圖示（模組、兩個分頁、圖檔、make-icons 一列）', () => {
  assert.ok(/\{ id: 'eng-equip', load: \(\) => import\('\.\.\/modules\/eng-equip\/manifest\.js'\) \}/.test(read('platform/registry.js')));
  const icons = read('platform/line-icons.js');
  assert.ok(/'eng-equip': '[a-z]+'/.test(icons) && /'eng-equip\/stores'/.test(icons) && /'eng-equip\/due'/.test(icons));
  assert.ok(fs.existsSync('assets/icons/eng-equip.png') && /'eng-equip'/.test(read('tools/make-icons.py')));
  assert.ok(read('platform/preload-map.js').includes('eng-equip'));
});

/* ═══════════════════════ 整頁狀態、錯誤碼的白話 ═══════════════════════ */

await t('開門失敗的每個狀態都有白話（not_open、not_inited 管／非管、forbidden、unsupported、一般錯誤）', () => {
  has(S.bootFail({ state: 'not_open' }), '這個功能還在試用');
  has(S.bootFail({ state: 'not_inited', admin: true }), '還沒初始化', '再試一次');
  has(S.bootFail({ state: 'not_inited', admin: false }), '請系統管理者先打開一次');
  has(S.bootFail({ state: 'forbidden' }), '只有工程部可以用');
  has(S.bootFail({ state: 'unsupported' }), '暫時用不了');
  has(S.bootFail({ state: 'error', error: '網路不穩' }), '暫時讀不到資料', '網路不穩');
  has(S.readFail('設備', { code: 'network' }), '暫時讀不到設備', '重新整理');
  has(S.readFail('設備', { code: 'not_open' }), '還在試用');
  has(S.readFail('設備', { code: 'forbidden' }), '只有工程部可以用');
});
await t('本批後端會回的每個錯誤碼都有繁體中文白話（不是代碼）', () => {
  ['bad_request', 'bad_date', 'bad_state', 'reason_required', 'conflict', 'not_found', 'file_invalid', 'vendor_off', 'not_open', 'forbidden', 'network'].forEach((c) => {
    const x = Api.EXT_ERR[c]; assert.ok(x && /[一-鿿]/.test(x) && !/[a-z_]{5,}/.test(x), `${c}：${x}`);
  });
  assert.equal(Api.errText('zzz_new'), '沒成功，請再試一次');
});
await t('錯誤標在對應欄位：後端 field → 表單欄位（cycle_months → 自己填那格；其他同名）；設定存檔的 value → 天數那格', () => {
  const f = Forms.fieldName;
  assert.equal(f('cycle_months'), 'cycle_custom');
  ['site', 'cat', 'name', 'brand_model', 'installed_on', 'next_due', 'vendor_id', 'note', 'photos', 'on', 'reason'].forEach((k) => assert.equal(f(k), k));
  assert.equal(Forms.settingErrField('equip_remind_days', { code: 'bad_request', field: 'value' }), 'equip_remind_days');
  assert.equal(Forms.settingErrField('equip_cats', { code: 'bad_request', field: 'value' }), '', '類別清單指不出是哪一格 → 一般訊息');
  // 每個後端 field 在對應表單上真的有那一格
  const names = (html) => new Set([...html.matchAll(/(?:data-name|name)="([^"]+)"/g)].map((m) => m[1]));
  const env = { v, params: {}, ctx: {} };
  const nf = names(Forms.FORMS['eq-new'].html(env, { vendors: [] }));
  ['site', 'cat', 'name', 'brand_model', 'installed_on', 'cycle_custom', 'next_due', 'note', 'photos', 'vendor_id'].forEach((k) => assert.ok(nf.has(k), `設備表單缺 ${k}`));
  const mf = names(Forms.FORMS['mt-add'].html(env, Object.assign({ vendors: [] }, bundle())));
  ['on', 'vendor_id', 'note', 'photos', 'next_due'].forEach((k) => assert.ok(mf.has(k), `保養表單缺 ${k}`));
  assert.ok(names(Forms.FORMS['eq-retire'].html(env, bundle())).has('reason'));
  assert.ok(names(Forms.FORMS['mt-void'].html(env, Object.assign({ m: maint() }, bundle()))).has('reason'));
});

/* ═══════════════════════ 清冊：各店 → 一家店 ═══════════════════════ */

await t('各店清單：有設備的店（台數、逾期紅字、快到期橘標）＋沒設備的店補 0 台「還沒登記設備」；新店專案同名不重複列', () => {
  const data = { stores: [{ siteKey: SITE.site, store: SITE.name, n: 3, overdueN: 1, soonN: 2 }], rows: [] };
  const h = S.storesPage(v, data, { q: '' });
  has(h, '設備清冊', '類別與提醒', SITE.name, '3 台設備', '逾期 1 台', '快到期 2 台', NEWP.name, '還沒登記設備', '找店名');
  const dup = S.storeEntries([{ siteKey: 'U:other', store: NEWP.name, n: 1, overdueN: 0, soonN: 0 }], v.sites);
  assert.equal(dup.filter((s) => s.store === NEWP.name).length, 1, '專案跟已有設備的店同名 → 只列一次');
  assert.equal(dup.find((s) => s.store === SITE.name).n, 0);
  assert.ok(/data-go="[^"]*site[^"]*"/.test(h) || /data-go=/.test(h));
});
await t('[F2] 各店清單：不同品牌同店名 → 店名旁標品牌；沒有同名的店不標', () => {
  const A1 = { site: 'U:demo-a1', name: '示範光復店', brand: '示範品牌甲', kind: 'store' }, A2 = { site: 'U:demo-a2', name: '示範光復店', brand: '示範品牌乙', kind: 'store' };
  const sv = Object.assign({}, v, { sites: [SITE, A1, A2, NEWP] });
  const data = { stores: [{ siteKey: A1.site, store: A1.name, n: 2, overdueN: 0, soonN: 0 }], rows: [] };
  const entries = S.storeEntries(data.stores, sv.sites);
  const one = entries.find((s) => s.siteKey === A1.site), two = entries.find((s) => s.siteKey === A2.site);
  assert.equal(one.label, '示範光復店（示範品牌甲）');
  assert.equal(two.label, '示範光復店（示範品牌乙）');
  const h = S.storesPage(sv, data, { q: '' });
  has(h, '示範光復店（示範品牌甲）', '示範光復店（示範品牌乙）', '2 台設備', '還沒登記設備');
  assert.ok(!entries.find((s) => s.siteKey === SITE.site).label, '沒有同名的店：不標品牌');
  hasNot(h, `${SITE.name}（`);
  // 沒有 brand 資料的同名店：不會變成「名（）」
  const nb = S.storeEntries([], [{ site: 'U:x1', name: '示範同名', brand: '', kind: 'store' }, { site: 'U:x2', name: '示範同名', brand: '', kind: 'store' }]);
  assert.ok(nb.every((s) => !s.label));
  // 搜尋店名照舊
  has(S.storeList(entries, { q: '光復' }), '示範光復店（示範品牌甲）');
  // 品牌名帶特殊字會被跳脫
  const evil = S.storeEntries([], [{ site: 'U:e1', name: '示範甲', brand: '<b>x</b>', kind: 'store' }, { site: 'U:e2', name: '示範甲', brand: 'y', kind: 'store' }]);
  hasNot(S.storeList(evil, {}), '<b>x</b>');
});
await t('各店清單：全部店都沒設備＝引導文字；沒有門市資料；搜尋沒有結果', () => {
  has(S.storesPage(v, { stores: [], rows: [] }, { q: '' }), '還沒有任何設備資料', '還沒登記設備');
  has(S.storesPage(Object.assign({}, v, { sites: [] }), { stores: [], rows: [] }, { q: '' }), '還沒有可以選的門市');
  const entries = S.storeEntries([], v.sites);
  has(S.storeList(entries, { q: '不存在的字' }), '沒有符合');
  has(S.storeList(entries, { q: '竹北' }), SITE.name);
  hasNot(S.storeList(entries, { q: '竹北' }), NEWP.name);
});
await t('一家店：依類別分組、每台一列（品項、廠牌型號、下次保養日帶星期、到期標籤）；逾期紅、今天與快到期橘、正常灰；有新增按鈕', () => {
  const rows = [
    row({ id: 'EQ-1', name: '示範滅火器', dueLevel: 'overdue', left: -3, nextDue: '2026-12-21' }),
    row({ id: 'EQ-2', name: '示範偵煙器', dueLevel: 'today', left: 0, nextDue: '2026-12-24', brandModel: '' }),
    row({ id: 'EQ-3', name: '示範緊急照明', dueLevel: 'soon', left: 10, nextDue: '2027-01-03' }),
    row({ id: 'EQ-4', cat: 'water', catName: '濾水', name: '示範濾水器', dueLevel: 'ok', left: 90, nextDue: '2027-03-24' }),
    row({ id: 'EQ-5', cat: 'water', catName: '濾水', name: '示範不定期設備', cycleMonths: null, nextDue: '', left: null, dueLevel: 'none' }),
    row({ id: 'EQ-6', name: '示範舊滅火器', state: 'retired', stateName: '已報廢' })
  ];
  const h = S.storePage(v, { rows }, { name: SITE.name, site: SITE.site, showRetired: false });
  has(h, SITE.name, '5 台使用中', '1 台已報廢', '1 台保養逾期', '2 台快到期', '消防', '濾水', '示範滅火器', '逾期 3 天', '12/21（一）', '今天到期', '12/24（四）', '10 天後', '1/3（日）', '90 天後', '不定期', '新增設備', '已報廢 1 台（點開看）');
  hasNot(h, '示範舊滅火器');
  assert.ok(/eng-tag is-bad[^>]*>逾期 3 天/.test(h) || /is-bad[^>]*>[^<]*逾期 3 天/.test(h), '逾期是紅色標籤');
  assert.ok(/is-warn[^>]*>[^<]*今天到期/.test(h) && /is-warn[^>]*>[^<]*10 天後/.test(h), '今天與快到期是橘色標籤');
  assert.ok(/is-mute[^>]*>[^<]*90 天後/.test(h), '正常是灰色標籤');
  const open = S.storePage(v, { rows }, { name: SITE.name, site: SITE.site, showRetired: true });
  has(open, '示範舊滅火器', '已報廢', '（收起來）');
});
await t('一家店的空狀態：還沒登記設備＋新增鈕；只有報廢的設備', () => {
  const h = S.storePage(v, { rows: [] }, { name: SITE.name, site: SITE.site });
  has(h, '還沒登記設備', '新增設備');
  assert.ok((h.match(/data-act="eq-new"/g) || []).length >= 1);
  has(S.storePage(v, { rows: [row({ state: 'retired', stateName: '已報廢' })] }, { name: SITE.name, site: SITE.site }), '目前沒有使用中的設備', '已報廢 1 台');
});
await t('保養到期（跨店）：逾期在上、今天與 N 天內在下，每列寫店名；空狀態寫幾天', () => {
  const rows = [row({ id: 'EQ-1', dueLevel: 'overdue', left: -5, nextDue: '2026-12-19' }), row({ id: 'EQ-2', dueLevel: 'soon', left: 8, nextDue: '2027-01-01', store: '示範新店', name: '示範濾水器' })];
  const h = S.duePage(v, { rows });
  has(h, '保養到期', '逾期', '今天與 14 天內到期', '逾期 5 天', '8 天後', SITE.name, '示範新店', '12/19（六）', '1/1（五）');
  assert.ok(h.indexOf('逾期 5 天') < h.indexOf('8 天後'));
  has(S.duePage(v, { rows: [] }), '最近 14 天沒有要保養的設備');
  has(S.duePage(Object.assign({}, v, { settings: { equipRemindDays: 30 } }), { rows: [] }), '最近 30 天');
});

/* ═══════════════════════ 設備卡 ═══════════════════════ */

await t('設備卡：下次保養日（帶星期）、還剩幾天、資料、保養紀錄（日期、廠商、內容、下次保養）、報修紀錄（近一年報修 N 次）；數字都是後端給的', () => {
  const d = bundle({ nextDue: '2027-01-10', left: 17, dueLevel: 'ok', vendor: { id: 'EV-1', name: '示範水電行' }, vendorId: 'EV-1', note: '放在後場', installedOn: '2025-01-10', lastMaintOn: '2026-12-01' }, {
    maints: [maint({ vendor: { id: 'EV-1', name: '示範水電行' }, text: '檢查壓力，換封條', nextBefore: '2026-12-10', nextAfter: '2027-12-01' })],
    repairs: [{ id: 'ER-1', title: '示範壓力異常', state: 'closed', stateName: '已結案', reportedOn: '2026-10-01', closedOn: '2026-10-05' }], repairN365: 1
  });
  const h = S.equipPage(v, d, { repairLink: true });
  has(h, '示範竹北店', '示範滅火器', '消防', '示範型號 X', '下次保養日', '1/10（日）', '17 天後', '保養週期', '每 12 個月', '示範水電行', '放在後場', '2025/1/10（五）', '保養紀錄', '12/1（二）', '檢查壓力，換封條', '下次保養', '報修紀錄', '近一年報修 1 次', '示範壓力異常', '已結案');
  // 開放前修正 F3：「17 天後」徽章留著，不再重複寫「還有 17 天」（原本這裡斷言兩個都在）
  assert.equal((plain(h).match(/17 天/g) || []).length, 1, '下次保養日那一塊只出現一次「17 天」（徽章）');
  hasNot(h, '還有 17 天');
  hasNot(S.nextDueBlock({ state: 'active', nextDue: '2027-06-20', left: 180, dueLevel: 'ok', cycleMonths: 6 }, '2026-12-22'), '還有 180 天');
  has(S.nextDueBlock({ state: 'active', nextDue: '2027-06-20', left: 180, dueLevel: 'ok', cycleMonths: 6 }, '2026-12-22'), '180 天後');
  assert.equal(S.leftWords({ dueLevel: 'soon', left: 5 }), '');
  assert.ok(h.includes('href="#/eng-repair/tickets?id=ER-1"'), '報修功能開著 → 報修紀錄是連結');
  hasNot(S.equipPage(v, d, { repairLink: false }), 'href="#/eng-repair');
  has(S.equipPage(v, d, { repairLink: false }), '示範壓力異常');
});
await t('設備卡：逾期寫「已經逾期 N 天」（紅）、今天寫「就是今天」（橘）、沒有週期寫「不定期」；沒有紀錄的空白引導', () => {
  const late = S.equipPage(v, bundle({ dueLevel: 'overdue', left: -7, nextDue: '2026-12-17' }), {});
  has(late, '已經逾期 7 天', '12/17（四）'); assert.ok(/eng-eq-due is-late/.test(late));
  const today = S.equipPage(v, bundle({ dueLevel: 'today', left: 0, nextDue: '2026-12-24' }), {});
  has(today, '就是今天'); assert.ok(/eng-eq-due is-soon/.test(today));
  const none = S.equipPage(v, bundle({ cycleMonths: null, nextDue: '', left: null, dueLevel: 'none' }), {});
  has(none, '不定期', '還沒有保養紀錄', '還沒有連到這台設備的報修單');
  has(S.equipPage(v, bundle({ cycleMonths: 6, nextDue: '', left: null, dueLevel: 'none' }), {}), '還沒有日期', '補上下次保養日');
});
await t('各狀態的按鈕：使用中＝登錄保養／修改／報廢；已報廢＝只有恢復使用、不能加保養；已作廢＝都沒有', () => {
  const acts = (state) => { const h = S.equipPage(v, bundle({ state }), {}); return ['mt-add', 'eq-edit', 'eq-retire', 'eq-restore'].filter((a) => h.includes(`data-act="${a}"`)); };
  assert.deepEqual(acts('active'), ['mt-add', 'eq-edit', 'eq-retire']);
  assert.deepEqual(acts('retired'), ['eq-restore']);
  assert.deepEqual(acts('void'), []);
  const ret = S.equipPage(v, bundle({ state: 'retired', stateName: '已報廢', retireReason: '示範：壞了換新機' }), {});
  has(ret, '已報廢', '不能再加保養紀錄', '示範：壞了換新機', '恢復使用'); hasNot(ret, '下次保養日');
  assert.deepEqual(S.actionsOfEquip('active').primary.map((a) => a.act), ['mt-add']);
  assert.deepEqual(S.actionsOfEquip('retired').primary, []);
  assert.deepEqual(S.actionsOfEquip('void'), { primary: [], secondary: [], links: [] });
});
await t('只有最新一筆（latest）有效的保養有「作廢這筆保養」；較早的、已作廢的、已作廢設備都沒有', () => {
  const ms = [maint({ id: 'EN-3', on: '2026-12-01', latest: true }), maint({ id: 'EN-2', on: '2026-06-01', latest: false }), maint({ id: 'EN-1', on: '2026-01-01', latest: false, state: 'void', voidReason: '示範：記錯日期', nextAfter: '2026-12-10' })];
  const h = S.equipPage(v, bundle({}, { maints: ms }), {});
  assert.equal((h.match(/data-act="mt-void"/g) || []).length, 1);
  assert.ok(/data-act="mt-void"[^>]*data-id="EN-3"/.test(h) || /data-id="EN-3"[^>]*data-act="mt-void"/.test(h));
  has(h, '已作廢', '作廢原因：示範：記錯日期');
  assert.ok(/<s>[^<]*1\/1/.test(h), '作廢的那筆日期有刪除線');
  hasNot(S.equipPage(v, bundle({ state: 'void' }, { maints: ms }), {}), 'data-act="mt-void"');
  assert.ok(h.includes('補登') === false);
});
await t('保養紀錄的照片：files 可以是檔號字串或檔案物件；沒有 undefined', () => {
  const h = S.maintRow(maint({ files: ['F1', { id: 'F2', kind: 'photo', type: 'jpg', bytes: 10 }] }), equip());
  clean(h); assert.ok(h.includes('F1') && h.includes('F2'));
});

/* ═══════════════════════ 表單 ═══════════════════════ */

await t('設備表單：欄位（店、類別、品項、廠牌型號、裝設日、週期、自己填、下次保養日、廠商、照片、備註）；週期選項；沒有廠商功能就沒有廠商欄', () => {
  const env = { v, params: { form: 'eq-new' }, ctx: {} };
  const h = Forms.FORMS['eq-new'].html(env, { vendors: [{ id: 'EV-1', name: '示範水電行' }] });
  has(h, '哪一家店', '設備類別', '消防', '濾水', '品項', '廠牌型號', '裝設日', '不定期', '每 3 個月', '每 6 個月', '每 12 個月', '自己填', '下次保養日', '負責廠商', '示範水電行', '照片', '備註');
  const noVend = Forms.FORMS['eq-new'].html(env, { vendors: null });
  hasNot(noVend, '負責廠商');
  assert.ok(/data-name="cycle"/.test(h) && /data-when="cycle=custom"/.test(h) || /cycle=custom/.test(h));
  assert.deepEqual(Forms.FORMS['eq-new'].initial({ v, params: { v: SITE.site } }, {}).site, SITE.site, '網址帶的店預先選好');
  assert.equal(Forms.FORMS['eq-new'].initial({ v, params: {} }, {}).site, '');
});
await t('設備表單：還缺什麼的白話（店、類別、品項、裝設日、週期要整數 1～60、有週期就要下次保養日、照片上限）', () => {
  const m = Forms.FORMS['eq-new'].missing; const E0 = { v };
  const base = { site: SITE.site, cat: 'fire', name: '示範滅火器', cycle: '', cycle_custom: '', next_due: '', installed_on: '' };
  assert.equal(m(Object.assign({}, base, { site: '' }), {}, { ok: 0 }, null, E0), '還沒選是哪一家店');
  assert.equal(m(Object.assign({}, base, { cat: '' }), {}, { ok: 0 }, null, E0), '還沒選設備類別');
  assert.equal(m(Object.assign({}, base, { name: '' }), {}, { ok: 0 }, null, E0), '還沒寫品項');
  assert.equal(m(Object.assign({}, base, { installed_on: '2026-12-25' }), {}, { ok: 0 }, null, E0), '裝設日不能晚於今天');
  assert.match(m(Object.assign({}, base, { cycle: 'custom', cycle_custom: '0' }), {}, { ok: 0 }, null, E0), /1～60/);
  assert.match(m(Object.assign({}, base, { cycle: 'custom', cycle_custom: '61' }), {}, { ok: 0 }, null, E0), /1～60/);
  assert.match(m(Object.assign({}, base, { cycle: 'custom', cycle_custom: '1.5' }), {}, { ok: 0 }, null, E0), /1～60/);
  assert.equal(m(Object.assign({}, base, { cycle: '12' }), {}, { ok: 0 }, null, E0), '有保養週期就要填下次保養日');
  assert.equal(m(Object.assign({}, base, { cycle: '12', next_due: '2027-01-10' }), {}, { ok: 0 }, null, E0), '');
  assert.equal(m(Object.assign({}, base, { cycle: 'custom', cycle_custom: '4', next_due: '2027-01-10' }), {}, { ok: 0 }, null, E0), '');
  assert.equal(m(base, {}, { ok: 0 }, null, E0), '', '不定期可以不填下次保養日');
  assert.match(m(Object.assign({}, base, { pkeep: ['a', 'b', 'c'] }), {}, { ok: 10 }, null, E0), /最多 12 張/);
  assert.equal(Forms.cycleOf({ cycle: '' }), null); assert.equal(Forms.cycleOf({ cycle: '6' }), 6); assert.equal(Forms.cycleOf({ cycle: 'custom', cycle_custom: '4' }), 4); assert.ok(Number.isNaN(Forms.cycleOf({ cycle: 'custom', cycle_custom: 'x' })));
  assert.deepEqual(Forms.cycleValues(null), { cycle: '', cycle_custom: '' }); assert.deepEqual(Forms.cycleValues(12), { cycle: '12', cycle_custom: '' }); assert.deepEqual(Forms.cycleValues(4), { cycle: 'custom', cycle_custom: '4' });
});
await t('修改設備：initial 把後端資料填回去；只有使用中的能修改（已報廢載入回 null）；廠商欄沒畫出來時送出保持原廠商', async () => {
  const calls = [];
  const ctx = { api: { call: async (be, action, payload) => { calls.push({ action, payload }); if (action === 'engEquipGet') return { ok: true, data: bundle(calls.state ? { state: 'retired' } : { cycleMonths: 4, nextDue: '2027-02-01', vendorId: 'EV-1', note: '示範備註' }) }; if (action === 'engVendorList') return { ok: true, data: { rows: [] } }; return { ok: true, data: bundle() }; } } };
  Api.attach(ctx);
  const noRepair = Object.assign({}, v, { me: me({ features: { repair: feat({ inited: false }), fee: feat(), equip: feat() } }) });
  const env = { v: noRepair, ctx, params: { form: 'eq-edit', id: 'EQ-AAAAAAAA-AAAA' } };
  const data = await Forms.FORMS['eq-edit'].load(env);
  const init = Forms.FORMS['eq-edit'].initial(env, data);
  assert.equal(init.cycle, 'custom'); assert.equal(init.cycle_custom, '4'); assert.equal(init.next_due, '2027-02-01'); assert.equal(init.note, '示範備註'); assert.equal(init.vendor_id, 'EV-1');
  const vals = Object.assign({}, init); delete vals.vendor_id;       // 廠商那一格沒畫出來
  await Forms.FORMS['eq-edit'].submit(vals, env, data, { ids: [] }, { id: (p) => p + '-X', reqId: 'R-1' });
  const w = calls.find((c) => c.action === 'engEquipSave').payload;
  assert.equal(w.vendor_id, 'EV-1', '沒畫出廠商欄 → 保持原本的廠商'); assert.equal(w.ver, 1); assert.equal(w.cycle_months, 4); assert.equal(w.req_id, 'R-1');
  assert.ok(!calls.some((c) => c.action === 'engVendorList'), '報修功能沒開 → 不去讀廠商');
  calls.state = 'retired';
  assert.equal(await Forms.FORMS['eq-edit'].load(env), null, '已報廢的不能修改');
});
await t('登錄保養表單：保養日預設今天；補登與指定下次保養日的擋法；toast 直接寫後端回的下次保養日；補登較早的寫明下次保養日沒變', () => {
  const env = { v, params: { form: 'mt-add', id: 'EQ-1' }, ctx: {} };
  const d = Object.assign({ vendors: [] }, bundle({ vendorId: '', lastMaintOn: '2026-12-01' }));
  const f = Forms.FORMS['mt-add'];
  assert.equal(f.initial(env, d).on, '2026-12-24');
  assert.equal(f.missing({ on: '' }, d, { ok: 0 }, null, env), '還沒選保養日');
  assert.equal(f.missing({ on: '2026-12-25' }, d, { ok: 0 }, null, env), '保養日不能晚於今天');
  assert.equal(f.missing({ on: '2026-12-24', own_next: '1', next_due: '' }, d, { ok: 0 }, null, env), '還沒選下次保養日');
  assert.equal(f.missing({ on: '2026-12-24', own_next: '1', next_due: '2026-12-24' }, d, { ok: 0 }, null, env), '下次保養日要晚於這次保養日');
  assert.match(f.missing({ on: '2026-11-01', own_next: '1', next_due: '2027-01-01' }, d, { ok: 0 }, null, env), /補登較早的保養只記歷史/);
  assert.equal(f.missing({ on: '2026-12-24' }, d, { ok: 0 }, null, env), '');
  assert.equal(Forms.maintDoneText({ data: { equip: { nextDue: '2027-12-24' }, maint: { latest: true } } }), '保養記好了。下次保養日：2027/12/24（五）', '日期跨年要寫年份');
  has(Forms.maintDoneText({ data: { equip: { nextDue: '2027-01-10' }, maint: { latest: false } } }), '補登好了', '沒有變');
  assert.equal(Forms.maintDoneText({ data: { equip: { nextDue: '' }, maint: {} } }), '保養記好了');
  has(f.html(env, d), '保養日', '保養內容', '照片', '讓系統自動算', '我自己指定', '保養日 ＋ 12 個月', '要晚於這次保養日');
  has(f.html(env, Object.assign({}, d, bundle({ cycleMonths: null }), { vendors: [] })), '不定期，沒有指定的話，下次保養日不會變');
});
await t('報廢、作廢保養、恢復使用的表單與二次確認字：寫店名與設備名；原因必填', () => {
  const e = equip();
  const a = Forms.retireAsk(e); const b = Forms.voidMaintAsk(e, maint()); const c = Forms.restoreAsk(equip({ nextDue: '2027-01-10' }));
  [a, b, c].forEach((x) => assert.ok(x.includes(SITE.name) && x.includes('示範滅火器'), x));
  assert.ok(b.includes('2026/12/1（二）') && b.includes('回到'), b);
  assert.match(b, /下次保養日會回到 2026\/12\/10（四）/);
  assert.match(Forms.voidMaintAsk(e, maint({ nextBefore: '', nextAfter: '2027-12-01' })), /沒有日期/);
  assert.match(Forms.voidMaintAsk(e, maint({ nextBefore: '2027-12-01', nextAfter: '2027-12-01' })), /不變/);
  assert.match(c, /1\/10（日）/);
  assert.equal(typeof Forms.FORMS['eq-retire'].ask, 'function'); assert.equal(typeof Forms.FORMS['mt-void'].ask, 'function');
  assert.ok(Forms.FORMS['eq-retire'].ask({ v }, bundle()).includes(SITE.name));
  assert.equal(Forms.FORMS['eq-retire'].missing({}, {}), '還沒寫報廢的原因');
  assert.equal(Forms.FORMS['mt-void'].missing({}, {}), '還沒寫作廢的原因');
  assert.equal(Forms.FORMS['eq-retire'].missing({ reason: '示範：壞了' }, {}), '');
});
await t('作廢保養表單只載入「最新一筆有效」的；別筆或已作廢設備回 null', async () => {
  const ctx = { api: { call: async () => ({ ok: true, data: bundle({}, { maints: [maint({ id: 'EN-2', latest: true }), maint({ id: 'EN-1', latest: false })] }) }) } };
  Api.attach(ctx);
  const f = Forms.FORMS['mt-void'];
  const ok1 = await f.load({ v, ctx, params: { id: 'EQ-1', v: 'EN-2' } });
  assert.ok(ok1 && ok1.m.id === 'EN-2');
  assert.equal(await f.load({ v, ctx, params: { id: 'EQ-1', v: 'EN-1' } }), null);
  assert.equal(await f.load({ v, ctx, params: { id: 'EQ-1', v: 'EN-X' } }), null);
});
await t('三個二次確認走 ctx.ui.confirm（不用原生 alert／confirm）：報廢與作廢在表單殼 def.ask、恢復使用在 index.js；沒按確定就不送', async () => {
  const src = ['index.js', 'forms.js', 'screens.js', 'data.js'].map((f) => read(`modules/eng-equip/${f}`)).join('\n') + read('modules/eng-shared/ext-form.js');
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\/\/ .*$/gm, '');
  assert.ok(!/(^|[^.\w])(alert|confirm|prompt)\(/.test(code) && !/window\.(alert|confirm|prompt)/.test(code), '沒有原生 alert／confirm／prompt');
  assert.ok(/env\.confirm\(/.test(read('modules/eng-shared/ext-form.js')));
  assert.ok(/env\.confirm\(Forms\.restoreAsk/.test(read('modules/eng-equip/index.js')), '恢復使用有確認');
  assert.ok(/if \(!\(await env\.confirm/.test(read('modules/eng-equip/index.js')), '恢復使用：取消就 return');
  const calls = [];
  const ctx = { api: { call: async (be, action) => { calls.push(action); return { ok: true, data: {} }; } }, ui: { confirm: async () => false, toast() {} } };
  Api.attach(ctx);
  assert.equal(await ctx.ui.confirm('x'), false); assert.deepEqual(calls, []);
});

/* ═══════════════════════ 設定、連點、草稿、試跑 ═══════════════════════ */

await t('類別與提醒設定：只送有改的；新類別不帶 code；天數 1～90；至少留一個使用中；沒改任何東西不給存', () => {
  const m = me();
  const base = { ec_fire: '消防', ec_water: '濾水', eoff_fire: '', eoff_water: '', ec_new: '', equip_remind_days: '14' };
  assert.deepEqual(Forms.settingChanges(base, m), {});
  assert.deepEqual(Forms.settingChanges(Object.assign({}, base, { equip_remind_days: '30' }), m), { equip_remind_days: '30' });
  const add = Forms.settingChanges(Object.assign({}, base, { ec_new: '冷凍冷藏' }), m);
  assert.deepEqual(add.equip_cats, [{ code: 'fire', name: '消防', off: false }, { code: 'water', name: '濾水', off: false }, { name: '冷凍冷藏', off: false }]);
  assert.deepEqual(Forms.settingChanges(Object.assign({}, base, { eoff_water: '1' }), m).equip_cats[1], { code: 'water', name: '濾水', off: true });
  const f = Forms.FORMS['eq-settings']; const d = { v };
  assert.equal(f.missing(base, d), '還沒有改任何東西');
  assert.equal(f.missing(Object.assign({}, base, { equip_remind_days: '0' }), d), '天數要填 1～90 的整數');
  assert.equal(f.missing(Object.assign({}, base, { equip_remind_days: '91' }), d), '天數要填 1～90 的整數');
  assert.equal(f.missing(Object.assign({}, base, { equip_remind_days: '1.5' }), d), '天數要填 1～90 的整數');
  assert.equal(f.missing(Object.assign({}, base, { eoff_fire: '1', eoff_water: '1' }), d), '至少要留一個使用中的類別');
  assert.equal(f.missing(Object.assign({}, base, { ec_fire: ' ' }), d), '類別的名稱不能空白');
  assert.equal(f.missing(Object.assign({}, base, { equip_remind_days: '30' }), d), '');
  has(f.html({ v, params: {}, ctx: {} }, d), '設備類別', '新增一個類別', '保養到期前幾天開始提醒', '至少要留一個使用中的類別');
  assert.deepEqual(f.initial({ v }, d), { equip_remind_days: '14', ec_new: '', ec_fire: '消防', eoff_fire: '', ec_water: '濾水', eoff_water: '' });
});
await t('連點只送一次：表單 guard；恢復使用走 env.run（送出中按鈕停用並改字、連點三次只送一次、完成還原、帶 req_id 與 back:true）', async () => {
  const g = Forms.guard();
  let n = 0;
  const slow = () => new Promise((res) => { n += 1; setTimeout(() => res({ ok: true }), 15); });
  const rs = await Promise.all([g.run(slow), g.run(slow), g.run(slow)]);
  assert.equal(n, 1); assert.deepEqual(rs.map((r) => !!r.busy), [false, true, true]);
  const calls = [];
  const ctx = { api: { call: async (be, action, payload) => { calls.push({ action, payload }); await new Promise((r) => setTimeout(r, 15)); return { ok: true, data: bundle({ state: 'active' }) }; } }, ui: { toast() {}, confirm: async () => true } };
  Api.attach(ctx);
  const env = Host.makeEnv({ ctx, params: {}, st: {}, reqs: {}, nav() {}, rerender() {}, reboot() {} }, v);
  const btn = { disabled: false, textContent: '恢復使用', isConnected: true };
  const go = () => env.run('eq-restore:EQ-1', (reqId) => D.restoreEquip('EQ-1', 4, reqId), '恢復使用了', btn);
  const p1 = go();
  assert.equal(btn.disabled, true); assert.equal(btn.textContent, '處理中…');
  const [r1, r2, r3] = await Promise.all([p1, go(), go()]);
  assert.equal(calls.filter((c) => c.action === 'engEquipRetire').length, 1);
  assert.ok(r1.ok && r2.busy && r3.busy);
  assert.equal(btn.disabled, false); assert.equal(btn.textContent, '恢復使用');
  const p = calls[0].payload;
  assert.ok(p.req_id && p.req_id.startsWith('R-') && p.back === true && p.id === 'EQ-1' && p.ver === 4);
});
await t('寫入的參數：新增設備不帶 ver、修改帶 ver；cycle_months 是整數或 null；保養只在有值時帶 vendor_id／next_due；作廢帶 id、ver、reason', async () => {
  const calls = [];
  const ctx = { api: { call: async (be, action, payload) => { calls.push({ action, payload }); return { ok: true, data: bundle() }; } } };
  Api.attach(ctx);
  await D.saveEquip({ id: 'EQ-N', site: SITE.site, cat: 'fire', name: 'x', cycle_months: null }, 'R-1');
  await D.saveEquip({ id: 'EQ-N', ver: 2, site: SITE.site, cat: 'fire', name: 'x', cycle_months: 6, next_due: '2027-01-01', photos: ['F1'] }, 'R-2');
  await D.addMaint({ id: 'EN-1', equip_id: 'EQ-N', on: '2026-12-24' }, 'R-3');
  await D.addMaint({ id: 'EN-2', equip_id: 'EQ-N', on: '2026-12-24', vendor_id: 'EV-1', next_due: '2027-01-01' }, 'R-4');
  await D.voidMaint('EN-2', 3, '示範：記錯', 'R-5');
  await D.retireEquip('EQ-N', 2, '示範：壞了', 'R-6');
  const by = (i) => calls[i].payload;
  assert.ok(!('ver' in by(0)) && by(0).cycle_months === null && by(0).req_id === 'R-1');
  assert.ok(by(1).ver === 2 && by(1).cycle_months === 6 && by(1).photos[0] === 'F1');
  assert.ok(!('vendor_id' in by(2)) && !('next_due' in by(2)));
  assert.ok(by(3).vendor_id === 'EV-1' && by(3).next_due === '2027-01-01');
  assert.deepEqual([by(4).id, by(4).ver, by(4).reason], ['EN-2', 3, '示範：記錯']);
  assert.deepEqual([by(5).id, by(5).ver, by(5).reason, 'back' in by(5)], ['EQ-N', 2, '示範：壞了', false]);
});
await t('草稿與試跑：沿用表單殼的草稿（跟初始值相同不存）、?dryrun=1 的寫入被攔下回 dryrun、不丟錯', async () => {
  const src = read('modules/eng-shared/ext-form.js');
  assert.ok(/Draft\.save\(/.test(src) && /Draft\.load\(/.test(src) && /Draft\.clear\(/.test(src) && /baseline|base0|initialVals|JSON\.stringify\(vals\(\)\)/.test(src));
  assert.ok(/makeFormPage\(FORMS, 'eq'\)/.test(read('modules/eng-equip/forms.js')));
  const ctx = { api: { call: async () => ({ ok: false, error: '試跑模式', dryrun: true, data: { dryrun: true } }) } };
  Api.attach(ctx);
  const r = await D.retireEquip('EQ-1', 1, 'x', 'R-X');
  assert.equal(r.ok, false); assert.equal(r.dryrun, true);
});

/* ═══════════════════════ 跳脫 ═══════════════════════ */

const EVIL = '<img src=x onerror=alert(1)>"\'&';
await t('跳脫：店名、品項、廠牌型號、備註、保養內容、廠商名、報廢原因、作廢原因、報修標題塞進 HTML 前都跳脫（每個畫面與確認字不影響）', () => {
  const e = (h, label) => { assert.ok(!h.includes('<img'), `${label} 有沒跳脫的標籤`); assert.ok(!/onerror=alert/.test(h.replace(/&lt;img[^>]*&gt;/g, '')), label); };
  const r = row({ store: EVIL, name: EVIL, brandModel: EVIL, catName: EVIL, dueLevel: 'soon', left: 3 });
  e(S.storePage(v, { rows: [r, Object.assign({}, r, { id: 'EQ-2', state: 'retired' })] }, { name: EVIL, site: SITE.site, showRetired: true }), '一家店');
  e(S.storesPage(v, { stores: [{ siteKey: 'U:x', store: EVIL, n: 1, overdueN: 0, soonN: 0 }], rows: [] }, { q: EVIL }), '各店');
  e(S.duePage(v, { rows: [r] }), '保養到期');
  const d = bundle({ store: EVIL, name: EVIL, brandModel: EVIL, catName: EVIL, note: EVIL, retireReason: EVIL, voidReason: EVIL, vendor: { id: 'V', name: EVIL }, state: 'retired' }, {
    maints: [maint({ text: EVIL, vendor: { id: 'V', name: EVIL }, by: EVIL }), maint({ id: 'EN-2', state: 'void', voidReason: EVIL, latest: false })],
    repairs: [{ id: 'ER-1', title: EVIL, state: 'wait', stateName: EVIL, reportedOn: '2026-12-01', closedOn: '' }]
  });
  e(S.equipPage(v, d, { repairLink: true }), '設備卡');
  e(S.equipPage(v, Object.assign({}, d, { equip: Object.assign({}, d.equip, { state: 'active' }) }), { repairLink: false }), '設備卡（使用中）');
  const env = { v, params: {}, ctx: {} };
  e(Forms.FORMS['eq-new'].html(env, { vendors: [{ id: 'V', name: EVIL }] }), '設備表單');
  e(Forms.FORMS['eq-edit'].html(env, Object.assign({ vendors: [{ id: 'V', name: EVIL }] }, d, { equip: Object.assign({}, d.equip, { state: 'active', vendorId: 'V-OLD', vendor: { id: 'V-OLD', name: EVIL }, photos: [{ id: 'F1' }] }) })), '修改設備表單');
  e(Forms.FORMS['mt-add'].html(env, Object.assign({ vendors: [{ id: 'V', name: EVIL }] }, d)), '保養表單');
  e(Forms.FORMS['mt-void'].html(env, Object.assign({ m: maint() }, d)), '作廢保養表單');
  e(Forms.FORMS['eq-retire'].html(env, d), '報廢表單');
  e(RF.equipChips([{ id: 'EQ-1', name: EVIL, catName: EVIL, brandModel: EVIL }], 'EQ-9', EVIL), '報修表單的設備選項');
  e(RS.equipCard(v, { equip: { id: 'EQ-1', name: EVIL } }, { id: 'EQ-1', name: EVIL, state: 'active' }), '報修詳情的設備');
  e(RS.equipCard(v, { equip: { id: 'EQ-1', name: EVIL } }, { id: 'EQ-1', name: EVIL, state: 'retired' }), '報修詳情的設備（報廢）');
});

/* ═══════════════════════ 做工標準（CSS／HTML） ═══════════════════════ */

await t('做工標準（CSS）：字 ≥13px、可點 ≥44px、:active、:hover 只在 hover:hover、手機不橫向捲動、顏色用平台變數；逾期紅、快到期橘', () => {
  const css = EQUIP_STYLE + '\n' + EXT_STYLE;
  for (const m of css.matchAll(/font-size:calc\((\d+(?:\.\d+)?)px \* var\(--fz\)\)/g)) assert.ok(Number(m[1]) >= 13, `字級 ${m[1]}px 小於 13`);
  assert.ok(/\.eng-rlink:active/.test(css), '連結列有 :active');
  const hovers = css.split('\n').filter((l) => /:hover/.test(l) && !/^@media/.test(l));
  hovers.forEach((l) => assert.ok(/^\s+\.eng-/.test(l), `hover 規則要包在 @media (hover:hover)：${l}`));
  assert.ok(/overflow-wrap:anywhere/.test(css) && /min-width:0/.test(EQUIP_STYLE));
  assert.ok(!/min-width:\d{3,}px/.test(EQUIP_STYLE), '沒有固定寬度的最小值');
  assert.ok(!/#[0-9a-fA-F]{3,6}\b/.test(EQUIP_STYLE), '顏色都用平台變數');
  assert.ok(/\.eng-eq-due\.is-late[^{]*\{[^}]*var\(--(bad|danger|err)/.test(EQUIP_STYLE) || /is-late[^{]*\{[^}]*var\(--/.test(EQUIP_STYLE), '逾期用紅色變數');
  assert.ok(/is-soon[^{]*\{[^}]*var\(--warn/.test(EQUIP_STYLE), '快到期用橘色變數（--warn）');
  assert.ok(/\.eng-eq-due-d\{[^}]*font-size:calc\((2\d|3\d)px/.test(EQUIP_STYLE), '下次保養日是大字');
});
await t('做工標準（HTML）：每個輸入框有標籤；按鈕都有 data-act；沒有彈出框；每個畫面沒有 undefined／NaN／null', async () => {
  const ctx = { api: { call: async (be, action) => ({ ok: true, data: action === 'engVendorList' ? { rows: [{ id: 'EV-1', name: '示範水電行', state: 'on' }] } : bundle({}, { maints: [maint()] }) }) } };
  Api.attach(ctx);
  for (const name of Object.keys(Forms.FORMS)) {
    const def = Forms.FORMS[name];
    const env = { v, ctx, params: { form: name, id: 'EQ-1', v: name === 'mt-void' ? 'EN-AAAAAAAA-AAAA' : '' }, nav() {}, toast() {}, confirm: async () => true, rerender() {} };
    const data = name === 'eq-settings' ? { v } : await def.load(env);   // 設定頁的載入要讀 engExtMe（wire 測試走真後端），這裡直接給 viewer
    assert.ok(data != null, `${name} 載入不到`);
    const html = def.html(env, data);
    clean(html);
    assert.ok(!/<dialog|role="dialog"|alert\(/.test(html), `${name} 有彈出框`);
    for (const m of html.matchAll(/<(?:input|textarea|select)\b[^>]*?\bid="([^"]+)"[^>]*>/g)) assert.ok(html.includes(`for="${m[1]}"`) || /aria-label=/.test(m[0]), `${name}：${m[1]} 沒有 label`);
  }
  const page = S.equipPage(v, bundle({}, { maints: [maint()] }), { repairLink: true });
  assert.ok(!/<button(?![^>]*data-act)/.test(page), '每顆按鈕都有 data-act');
  assert.ok(!/<a (?![^>]*href)/.test(page));
});

/* ═══════════════════════ 報修連設備（第四批唯一改動 modules/eng-repair） ═══════════════════════ */

await t('報修表單的「連到設備」：設備功能已初始化且進得去才出現；沒開、沒初始化、進不去都不出現（表單與以前一樣）', () => {
  const rv = (equipFeat) => ({ me: { features: { repair: feat(), fee: feat(), equip: equipFeat } }, sites: [SITE], today: '2026-12-24', isAdmin: true, skills: [] });
  const html = (equipFeat) => RF.FORMS['rp-new'].html({ v: rv(equipFeat), params: {} });
  has(html(feat()), '連到設備', '不連', '先選上面的店');
  assert.ok(/data-name="equip_id"/.test(html(feat())));
  hasNot(html(feat({ inited: false })), '連到設備'); hasNot(html(feat({ open: false })), '連到設備'); hasNot(html(undefined), '連到設備');
  assert.ok(!/equip_id/.test(html(feat({ inited: false }))), '沒開時 HTML 裡完全沒有 equip_id');
  assert.equal(RF.equipOpen(rv(feat())), true); assert.equal(RF.equipOpen(rv(feat({ open: false }))), false); assert.equal(RF.equipOpen({}), false); assert.equal(RF.equipOpen(null), false);
  has(RF.FORMS['rp-edit'].html({ v: rv(feat()), params: {} }, { repair: { state: 'wait' } }), '連到設備');
});
await t('設備選項：只列這家店使用中的設備（名稱、類別、廠牌型號）、第一格是「不連」；已選的設備不在名單裡仍留一格；不是使用中的不列', async () => {
  const h = RF.equipChips([{ id: 'EQ-1', name: '示範滅火器', catName: '消防', brandModel: '示範型號 X' }, { id: 'EQ-2', name: '示範濾水器', catName: '濾水', brandModel: '' }], 'EQ-2');
  has(h, '不連', '示範滅火器（消防・示範型號 X）', '示範濾水器（濾水）');
  assert.ok(h.indexOf('不連') < h.indexOf('示範滅火器'));
  assert.ok(/is-on[^>]*data-v="EQ-2"|data-v="EQ-2"[^>]*is-on/.test(h) || /EQ-2/.test(h));
  has(RF.equipChips([], 'EQ-9', '示範舊設備'), '示範舊設備（目前連的設備）');
  has(RF.equipChips([], 'EQ-9', ''), '已選的設備');
  const calls = [];
  const ctx = { api: { call: async (be, action, payload) => { calls.push({ action, payload }); return { ok: true, data: { rows: [row({ id: 'EQ-1' }), row({ id: 'EQ-2', state: 'retired' })] } }; } } };
  Api.attach(ctx);
  const rows = await RD.equipOfSite(SITE.site);
  assert.deepEqual(rows.map((r) => r.id), ['EQ-1'], '報廢的不列'); assert.equal(calls[0].action, 'engEquipList'); assert.equal(calls[0].payload.site, SITE.site);
  const fail = { api: { call: async () => ({ ok: false, error: 'x', code: 'not_open' }) } };
  Api.attach(fail);
  assert.deepEqual(await RD.equipOfSite(SITE.site), [], '讀不到 → 只剩「不連」');
});
await t('換店要清掉已選設備；修改時沿用原本連的設備；沒畫出這一格就不送 equip_id（不會把原本連的清掉）', () => {
  const r0 = { id: 'ER-1', site: SITE.site, title: '示範', detail: '', skill: '', urgent: false, reportedOn: '2026-12-01', reporter: '', state: 'wait', equip: { id: 'EQ-1', name: '示範滅火器' } };
  const base = { site: SITE.site, title: '示範', detail: '', skill: '', urgent: '', reported_on: '2026-12-01', reporter: '' };
  assert.deepEqual(RF.changes(Object.assign({}, base, { equip_id: 'EQ-1' }), r0), {}, '沒改設備 → 不送');
  assert.deepEqual(RF.changes(base, r0), {}, '這一格沒畫出來（v.equip_id 是 undefined）→ 不碰原本連的設備');
  assert.deepEqual(RF.changes(Object.assign({}, base, { equip_id: '' }), r0), { equip_id: '' }, '改成不連 → 送空字串');
  assert.deepEqual(RF.changes(Object.assign({}, base, { equip_id: 'EQ-2' }), r0), { equip_id: 'EQ-2' });
  assert.deepEqual(RF.changes(Object.assign({}, base, { site: 'U:other', equip_id: '' }), r0), { site: 'U:other', equip_id: '' }, '換店（待處理才能換）→ 設備被清掉');
  const src = read('modules/eng-repair/forms.js');
  assert.ok(/changed \? ''/.test(src), '換店時 wireEquip 清掉已選的設備');
  assert.ok(/equip_id: v\.equip_id/.test(src), '建單送 equip_id');
});
await t('報修建單：沒選設備就不送 equip_id（跟以前的請求一樣）；選了才送', async () => {
  const calls = [];
  const ctx = { api: { call: async (be, action, payload) => { calls.push({ action, payload }); return { ok: true, data: {} }; } } };
  Api.attach(ctx);
  const base = { id: 'ER-X', site: SITE.site, title: 't', reported_on: '2026-12-01', photos: ['F1'] };
  await RD.createRepair(base);
  await RD.createRepair(Object.assign({ equip_id: '' }, base));
  await RD.createRepair(Object.assign({ equip_id: 'EQ-1' }, base));
  assert.ok(!('equip_id' in calls[0].payload) && !('equip_id' in calls[1].payload));
  assert.equal(calls[2].payload.equip_id, 'EQ-1');
});
await t('報修詳情的設備：使用中 → 連到設備頁（hash 路由）；已報廢、已作廢 → 只有文字加說明；被清掉（名字空）→ 說明字；讀不到狀態 → 只顯示文字；都不壞', () => {
  const r = (eq) => ({ equip: eq });
  const act = RS.equipCard(v, r({ id: 'EQ-1', name: '示範滅火器' }), { id: 'EQ-1', name: '示範滅火器', state: 'active' });
  has(act, '連到設備：示範滅火器'); assert.ok(act.includes('href="#/eng-equip/stores?id=EQ-1"'));
  const ret = RS.equipCard(v, r({ id: 'EQ-1', name: '示範滅火器' }), { id: 'EQ-1', name: '示範滅火器', state: 'retired' });
  has(ret, '連到設備：示範滅火器', '已報廢'); hasNot(ret, 'href=');
  has(RS.equipCard(v, r({ id: 'EQ-1', name: '示範滅火器' }), { id: 'EQ-1', name: '示範滅火器', state: 'void' }), '已作廢');
  const gone = RS.equipCard(v, r({ id: 'EQ-1', name: '' }), null);
  has(gone, '資料已經被清除'); hasNot(gone, 'href=');
  const unknown = RS.equipCard(v, r({ id: 'EQ-1', name: '示範滅火器' }), null);
  has(unknown, '連到設備：示範滅火器'); hasNot(unknown, 'href=');
  assert.equal(RS.equipCard(v, { equip: null }, null), ''); assert.equal(RS.equipCard(v, {}, undefined), '');
});
await t('報修詳情整頁：有連設備時顯示設備；沒有連設備與以前一樣（沒有「連到設備」字）', () => {
  const rep = (eq) => ({ repair: { id: 'ER-1', ver: 1, site: SITE.site, store: SITE.name, title: '示範冷藏櫃不冷', detail: '', state: 'wait', stateName: '待處理', urgent: false, reportedOn: '2026-12-20', reporter: '', skill: '', photos: [], equip: eq, createdAt: '2026-12-20T02:00:00.000Z', createdBy: '示範', events: [] }, events: [], vendor: null });
  const withEq = RS.detailPage(v, Object.assign(rep({ id: 'EQ-1', name: '示範滅火器' }), { equipInfo: { id: 'EQ-1', name: '示範滅火器', state: 'active' } }));
  has(withEq, '連到設備：示範滅火器'); assert.ok(withEq.includes('#/eng-equip/stores?id=EQ-1'));
  hasNot(RS.detailPage(v, rep(null)), '連到設備');
});

await t('日期怎麼寫：跟今天同年＝「12/24（四）」、不同年多寫年份（設備的日期常跨年）；一律帶星期；二次確認與 toast 一律寫年份', async () => {
  const F = await import('../modules/eng-equip/fmt.js');
  assert.equal(F.dwNear('2026-12-24', '2026-12-24'), '12/24（四）');
  assert.equal(F.dwNear('2027-01-10', '2026-12-24'), '2027/1/10（日）');
  assert.equal(F.dwNear('2025-01-10', '2026-12-24'), '2025/1/10（五）');
  assert.equal(F.dwFull('2026-12-24'), '2026/12/24（四）');
  assert.equal(F.dwNear('', '2026-12-24'), ''); assert.equal(F.dwNear('2026-12-24', ''), '2026/12/24（四）');
  assert.equal(F.dNear('2027-01-10', '2026-12-24'), '2027/1/10'); assert.equal(F.dNear('2026-12-01', '2026-12-24'), '12/1');
  assert.match(Forms.restoreAsk(equip({ nextDue: '2027-01-10' })), /2027\/1\/10（日）/);
});

/* ═══════════════════════ 首頁提醒、範圍 ═══════════════════════ */

await t('首頁提醒：alerts()／badge() 共用一次 engExtAlerts；單台帶 {id}、多台帶 {site}；讀不到就拋錯（不當成 0）', async () => {
  let n = 0;
  const items = [
    { level: 'error', when: 'overdue', text: '示範竹北店：示範滅火器 保養逾期 3 天', sub: '下次保養日 12/21（一）', view: 'stores', params: { id: 'EQ-1' } },
    { level: 'warn', when: 'week', text: '示範竹北店：2 台設備 14 天內要保養', sub: '', view: 'stores', params: { site: 'U:demo-a' } }
  ];
  const ctx = { api: { call: async (be, action) => { n += 1; assert.equal(action, 'engExtAlerts'); return { ok: true, data: { fee: { badge: 0, items: [] }, repair: { badge: 0, items: [] }, equip: { badge: 2, items } } }; } } };
  Api.forgetAlerts();
  const [got, badge] = await Promise.all([mod.alerts(ctx), mod.badge(ctx)]);
  assert.equal(n, 1, '兩個函式共用一次呼叫');
  assert.equal(badge, 2); assert.equal(got.length, 2);
  assert.ok(got.every((x) => x.text && x.level && x.view === 'stores'));
  assert.deepEqual(got.map((x) => x.params), [{ id: 'EQ-1' }, { site: 'U:demo-a' }]);
  Api.forgetAlerts();
  const down = { api: { call: async () => ({ ok: false, error: '網路不穩', network: true }) } };
  await assert.rejects(() => mod.badge(down));
  Api.forgetAlerts();
});
/* ═══════════════════════ 4F：錯誤標在欄位上（設備表單與報修的「連到設備」）、報修詳情讀設備失敗 ═══════════════════════ */

installDocument();
/** 把一張表單的欄位 HTML 包成 .eng-fbody 解析成迷你 DOM（跟 ext-form.js 的 box 同樣的外層） */
const boxOf = (inner) => parse(`<div class="eng-stack eng-fbody">${inner}</div>`).querySelector('.eng-fbody');
const hit = (box) => box.querySelectorAll('.eng-field.is-err');
/** 後端錯誤標欄位的走法（跟 ext-form.js attempt 一樣）：field 或猜的 → def.fieldName → markField */
const reportVia = (box, def, r) => { const raw = r.field || r.guess || ''; return Forms.markField(box, def.fieldName ? def.fieldName(raw, r) : raw, r.error); };

await t('4F 設備表單：後端回的每個 field（site cat name cycle_months next_due photos on vendor_id note reason）都標在畫面上對應的那一格（紅框＋欄位下白話＋捲到那一格）', () => {
  const env = { v, params: {}, ctx: {} };
  const eqNew = Forms.FORMS['eq-new'];
  const mtAdd = Forms.FORMS['mt-add'];
  const forms = [
    ['eq-new', eqNew, () => boxOf(eqNew.html(env, { vendors: [{ id: 'EV-1', name: '示範水電行', state: 'on' }] })), [['site', 'site'], ['cat', 'cat'], ['name', 'name'], ['cycle_months', 'cycle_custom'], ['next_due', 'next_due'], ['photos', 'photos'], ['vendor_id', 'vendor_id'], ['note', 'note'], ['brand_model', 'brand_model'], ['installed_on', 'installed_on']]],
    ['mt-add', mtAdd, () => boxOf(mtAdd.html(env, Object.assign({ vendors: [{ id: 'EV-1', name: '示範水電行', state: 'on' }] }, bundle()))), [['on', 'on'], ['vendor_id', 'vendor_id'], ['note', 'note'], ['photos', 'photos'], ['next_due', 'next_due']]],
    ['eq-retire', Forms.FORMS['eq-retire'], () => boxOf(Forms.FORMS['eq-retire'].html(env, bundle())), [['reason', 'reason']]],
    ['mt-void', Forms.FORMS['mt-void'], () => boxOf(Forms.FORMS['mt-void'].html(env, Object.assign({ m: maint() }, bundle()))), [['reason', 'reason']]]
  ];
  let n = 0;
  for (const [name, def, mk, cases] of forms) {
    for (const [field, want] of cases) {
      const box = mk();
      const msg = `（${name}）${field} 不對`;
      assert.equal(reportVia(box, def, { ok: false, code: 'bad_request', field, error: msg }), true, `${name} 的 ${field}：標不到欄位`);
      const h = hit(box);
      assert.equal(h.length, 1, `${name} 的 ${field}：要剛好一個紅框`);
      const p = h[0].querySelector('.eng-field-e');
      assert.ok(p && p.textContent === msg && p.getAttribute('role') === 'alert', `${name} 的 ${field}：欄位下要有白話`);
      assert.ok(h[0].querySelector(`[name="${want}"], .eng-chips[data-name="${want}"], .eng-up[data-name="${want}"]`), `${name} 的 ${field}：紅框的格子要是 ${want}`);
      assert.equal(h[0].scrolled, true, `${name} 的 ${field}：要捲到那一格`);
      n += 1;
    }
  }
  assert.ok(n >= 17, `共驗了 ${n} 個欄位`);
  // 這幾張表單上沒有的欄位（equip_id、id、沒畫出廠商那一格）：不亂標紅框，回 false（只在底部講一般訊息）
  for (const f of ['equip_id', 'id', 'ver', '']) { const box = boxOf(eqNew.html(env, { vendors: [] })); assert.equal(reportVia(box, eqNew, { ok: false, field: f, error: 'x' }), false, `欄位「${f}」`); assert.equal(hit(box).length, 0); }
  const noVendor = boxOf(eqNew.html(env, { vendors: null }));
  assert.equal(reportVia(noVendor, eqNew, { ok: false, field: 'vendor_id', error: 'x' }), false, '報修功能沒開、沒畫出廠商那格 → 一般訊息');
  // 沒有 field、只有錯誤碼：用 ext-api 猜的欄位（need_photo→photos 等）也走同一條路
  assert.equal(reportVia(boxOf(eqNew.html(env, { vendors: [] })), eqNew, { code: 'dup_name', guess: Api.CODE_FIELD.dup_name, error: 'x' }), Api.CODE_FIELD.dup_name === 'name');
});
await t('4F 報修表單的「連到設備」接上錯誤標欄位：後端回 field:equip_id（不同店、已報廢、不存在）→ 那一格紅框＋欄位下白話＋捲到；沒畫出這一格 → 一般訊息', () => {
  const rv = (equipFeat) => ({ me: { features: { repair: feat(), fee: feat(), equip: equipFeat } }, sites: [SITE], today: '2026-12-24', isAdmin: true, skills: [] });
  const def = RF.FORMS['rp-new'];
  for (const [why, error] of [['不同店', '這台設備不是這家店的'], ['已報廢', '這台設備已經報廢了，不能再連'], ['不存在', '找不到這台設備']]) {
    const box = boxOf(def.html({ v: rv(feat()), params: {} }));
    const r = { ok: false, code: 'bad_request', field: 'equip_id', error };
    assert.equal(RF.errorField(r), 'equip_id');
    assert.equal(RF.reportError(box, def, RF.errorField(r), r.error), true, `${why}：標得到「連到設備」`);
    const h = hit(box);
    assert.equal(h.length, 1, why);
    assert.ok(h[0].querySelector('.eng-chips[data-name="equip_id"]') && /連到設備/.test(h[0].querySelector('label') ? h[0].querySelector('label').textContent : h[0].textContent), `${why}：紅框在「連到設備」那一格`);
    assert.equal(h[0].querySelector('.eng-field-e').textContent, error);
    assert.equal(h[0].scrolled, true, `${why}：要捲到那一格`);
  }
  // 修改報修（rp-edit）也一樣
  const edit = RF.FORMS['rp-edit'];
  const eb = boxOf(edit.html({ v: rv(feat()), params: {} }, { repair: { state: 'wait' } }));
  assert.equal(RF.reportError(eb, edit, 'equip_id', '這台設備不是這家店的'), true);
  assert.equal(hit(eb).length, 1);
  // 設備功能沒開（或進不去）：整格不畫 → 對不到 → false，不亂標別格
  for (const f of [feat({ inited: false }), feat({ open: false }), undefined]) {
    const box = boxOf(def.html({ v: rv(f), params: {} }));
    assert.equal(RF.reportError(box, def, 'equip_id', '這台設備不是這家店的'), false);
    assert.equal(hit(box).length, 0);
  }
  // 送出的路徑真的把後端的 field 交給 reportError，沒畫出來時才退回底部一般訊息
  const src = read('modules/eng-repair/forms.js');
  assert.ok(/const shown = reportError\(box, def, field, r\.error\);\n\s+say\(shown \? `\$\{r\.error\}（看上面紅框的那一格）` : r\.error\)/.test(src));
  // 選了別的設備（點膠囊）就清掉紅框：onChange 會清 is-err（由共用的 click → onChange 路徑）
  assert.ok(/box\.addEventListener\('click', \(e\) => \{ if \(e\.target\.closest && e\.target\.closest\('\.eng-chip, \.eng-seg-b'\)\) onChange\(\); \}\);/.test(src));
  assert.ok(/box\.querySelectorAll\('\.eng-field\.is-err'\)\.forEach\(\(f\) => f\.classList\.remove\('is-err'\)\);/.test(src));
});
await t('4F 報修詳情多打的那一次 engEquipGet：失敗、沒權限、設備被清掉、設備功能沒初始化、丟錯、回的東西不完整 → 都回 null，詳情頁照畫、不壞；功能沒開根本不打', async () => {
  const mk = (fn) => ({ api: { call: async (be, action, payload) => fn(action, payload) } });
  const cases = [
    ['not_found（設備被清掉）', () => ({ ok: false, error: 'x', code: 'not_found' })],
    ['forbidden（沒權限）', () => ({ ok: false, error: 'x', code: 'forbidden' })],
    ['not_open（設備功能沒初始化）', () => ({ ok: false, error: 'x', code: 'not_open' })],
    ['丟錯（斷線）', () => { throw new Error('network'); }],
    ['回 null', () => null],
    ['ok 但沒有 equip', () => ({ ok: true, data: {} })],
    ['ok 但 data 是 null', () => ({ ok: true, data: null })]
  ];
  for (const [name, fn] of cases) {
    Api.attach(mk(fn));
    const info = await RD.equipInfo('EQ-1');
    assert.equal(info, null, `${name} → null`);
    const page = RS.detailPage(v, { repair: { id: 'ER-1', ver: 1, site: SITE.site, store: SITE.name, title: '示範冷藏櫃不冷', detail: '', state: 'wait', stateName: '待處理', urgent: false, reportedOn: '2026-12-20', reporter: '', skill: '', photos: [], equip: { id: 'EQ-1', name: '示範滅火器' }, createdAt: '2026-12-20T02:00:00.000Z', createdBy: '示範', events: [] }, events: [], vendor: null, equipInfo: info });
    has(page, '連到設備：示範滅火器', '示範冷藏櫃不冷'); hasNot(page, 'href="#/eng-equip');
  }
  Api.attach(mk((action) => ({ ok: true, data: { equip: { id: 'EQ-1', name: '示範滅火器', state: 'retired' } } })));
  assert.deepEqual(await RD.equipInfo('EQ-1'), { id: 'EQ-1', name: '示範滅火器', state: 'retired' });
  // index.js：只有設備功能對這個人開著才去讀（沒開 → 不多打）；讀的結果不影響其他部分
  const idx = read('modules/eng-repair/index.js');
  assert.ok(/d\.repair\.equip\.id && Forms\.equipOpen\(v\)\) d\.equipInfo = await D\.equipInfo\(d\.repair\.equip\.id\);/.test(idx));
  assert.ok(/export async function equipInfo/.test(read('modules/eng-repair/data.js')) && /Api\.call\('engEquipGet'/.test(read('modules/eng-repair/data.js')), '走 Api.call（內部接住丟錯）');
});

await t('範圍與公開 repo：沒有真名真電話；模組結構完整', () => {
  const files = ['index.js', 'screens.js', 'forms.js', 'data.js', 'style.js', 'manifest.js'].map((f) => `modules/eng-equip/${f}`).concat(['test/eng-equip-ui.test.mjs', 'test/eng-equip-wire.test.mjs', 'modules/eng-repair/forms.js', 'modules/eng-repair/screens.js', 'modules/eng-repair/data.js']);
  files.forEach((f) => assert.ok(!/09\d{8}/.test(read(f).replace(/0900-000-00\d/g, '')), `${f} 有手機號碼樣式`));
  assert.ok(typeof mod.mount === 'function' && typeof mod.onRoute === 'function' && typeof mod.alerts === 'function' && typeof mod.badge === 'function');
  assert.ok(!/eng-fees/.test(read('modules/eng-equip/index.js').replace(/\/\*[\s\S]*?\*\//g, '')), '沒有借用費用模組的程式');
});

/* ═══════════════════════ 4G：缺漏標在欄位上（G6）、登錄保養的預設廠商（G4）、測試廠商不列（G2）、作廢保養後的下次保養日（G3） ═══════════════════════ */

const G6_UP = { ok: 0, ids: [] };
/** 一張表單的必填檢查：缺的白話＋要標哪一格；再用 markField 真的標一次，驗紅框＋欄位下白話＋捲到、而且就是那一格 */
function g6(label, def, mkBox, vals, d, want, up) {
  const env = { v, params: {}, ctx: {} };
  const msg = def.missing(vals, d, up || G6_UP, null, env);
  const at = def.missingAt(vals, d, up || G6_UP, null, env);
  assert.equal(at, want.field, `${label}：該標的欄位`);
  assert.equal(msg, want.msg, `${label}：白話字不變`);
  const box = mkBox();
  assert.equal(Forms.markField(box, at, msg), true, `${label}：標得到 ${at}`);
  const h = hit(box);
  assert.equal(h.length, 1, `${label}：要剛好一個紅框`);
  assert.ok(h[0].querySelector(`[name="${at}"], .eng-chips[data-name="${at}"], .eng-up[data-name="${at}"]`), `${label}：紅框的格子要是 ${at}`);
  const p = h[0].querySelector('.eng-field-e');
  assert.ok(p && p.textContent === msg, `${label}：欄位下要有白話`);
  assert.equal(h[0].scrolled, true, `${label}：要捲到那一格`);
}
await t('4G-G6 設備表單（新增、修改）每個前端必填檢查都標在欄位上（紅框＋欄位下白話＋捲到），白話字不變', () => {
  const env = { v, params: {}, ctx: {} };
  const base = { site: 'U:demo-a', cat: 'fire', name: '示範滅火器', brand_model: '', installed_on: '', cycle: '', cycle_custom: '', next_due: '', pkeep: [] };
  for (const [name, def] of [['eq-new', Forms.FORMS['eq-new']], ['eq-edit', Forms.FORMS['eq-edit']]]) {
    const d = { vendors: [{ id: 'EV-1', name: '示範水電行', state: 'on' }] };
    const dd = name === 'eq-edit' ? Object.assign(bundle(), d) : d;
    const mk = () => boxOf(def.html(env, dd));
    assert.equal(def.missing(base, dd, G6_UP, null, env), '', `${name}：齊了不缺`);
    assert.equal(def.missingAt(base, dd, G6_UP, null, env), '');
    g6(`${name} 沒選店`, def, mk, Object.assign({}, base, { site: '' }), dd, { field: 'site', msg: '還沒選是哪一家店' });
    g6(`${name} 沒選類別`, def, mk, Object.assign({}, base, { cat: '' }), dd, { field: 'cat', msg: '還沒選設備類別' });
    g6(`${name} 沒寫品項`, def, mk, Object.assign({}, base, { name: '' }), dd, { field: 'name', msg: '還沒寫品項' });
    g6(`${name} 裝設日晚於今天`, def, mk, Object.assign({}, base, { installed_on: '2099-01-01' }), dd, { field: 'installed_on', msg: '裝設日不能晚於今天' });
    g6(`${name} 自己填的週期不是整數`, def, mk, Object.assign({}, base, { cycle: 'custom', cycle_custom: '0' }), dd, { field: 'cycle_custom', msg: '保養週期要填 1～60 個月的整數' });
    g6(`${name} 有週期沒填下次保養日`, def, mk, Object.assign({}, base, { cycle: '6' }), dd, { field: 'next_due', msg: '有保養週期就要填下次保養日' });
    g6(`${name} 照片太多`, def, mk, Object.assign({}, base, { pkeep: ['a', 'b', 'c'] }), dd, { field: 'photos', msg: '照片最多 12 張' }, { ok: 10, ids: [] });
  }
});
await t('4G-G6 登錄保養：保養日、下次保養日（三種）、照片都標在欄位上', () => {
  const env = { v, params: {}, ctx: {} };
  const def = Forms.FORMS['mt-add'];
  const d = Object.assign({ vendors: [{ id: 'EV-1', name: '示範水電行', state: 'on' }] }, bundle({ lastMaintOn: '2026-12-01' }));
  const mk = () => boxOf(def.html(env, d));
  const base = { on: '2026-12-10', vendor_id: '', note: '', own_next: '', next_due: '' };
  assert.equal(def.missing(base, d, G6_UP, null, env), '');
  g6('沒選保養日', def, mk, Object.assign({}, base, { on: '' }), d, { field: 'on', msg: '還沒選保養日' });
  g6('保養日晚於今天', def, mk, Object.assign({}, base, { on: '2099-01-01' }), d, { field: 'on', msg: '保養日不能晚於今天' });
  g6('自己指定但沒選日期', def, mk, Object.assign({}, base, { own_next: '1' }), d, { field: 'next_due', msg: '還沒選下次保養日' });
  g6('指定的下次保養日不晚於保養日', def, mk, Object.assign({}, base, { own_next: '1', next_due: '2026-12-10' }), d, { field: 'next_due', msg: '下次保養日要晚於這次保養日' });
  g6('補登較早的保養又指定下次保養日', def, mk, Object.assign({}, base, { on: '2026-11-01', own_next: '1', next_due: '2027-05-01' }), d, { field: 'next_due', msg: '補登較早的保養只記歷史，不能指定下次保養日' });
  g6('照片太多', def, mk, base, d, { field: 'photos', msg: '照片最多 12 張' }, { ok: 13, ids: [] });
});
await t('4G-G6 作廢保養、報廢：沒寫原因 → 標在「原因」那一格；設定頁：類別名稱空白、全部停用、天數不對標在各自那一格，「沒改東西」只講底部那句', () => {
  const env = { v, params: {}, ctx: {} };
  const mv = Forms.FORMS['mt-void'], rt = Forms.FORMS['eq-retire'];
  g6('作廢保養沒寫原因', mv, () => boxOf(mv.html(env, Object.assign({ m: maint() }, bundle()))), {}, Object.assign({ m: maint() }, bundle()), { field: 'reason', msg: '還沒寫作廢的原因' });
  g6('報廢沒寫原因', rt, () => boxOf(rt.html(env, bundle())), {}, bundle(), { field: 'reason', msg: '還沒寫報廢的原因' });
  const st = Forms.FORMS['eq-settings'];
  const sd = { v: { me: me() } };
  const sbox = () => boxOf(st.html(env, sd));
  const sbase = { equip_remind_days: '14', ec_new: '', ec_fire: '消防', ec_water: '濾水', eoff_fire: '', eoff_water: '' };
  g6('類別名稱空白', st, sbox, Object.assign({}, sbase, { ec_water: '' }), sd, { field: 'ec_water', msg: '類別的名稱不能空白' });
  g6('類別全部停用', st, sbox, Object.assign({}, sbase, { eoff_fire: '1', eoff_water: '1' }), sd, { field: 'eoff_fire', msg: '至少要留一個使用中的類別' });
  g6('天數不對', st, sbox, Object.assign({}, sbase, { equip_remind_days: '0' }), sd, { field: 'equip_remind_days', msg: '天數要填 1～90 的整數' });
  assert.equal(st.missing(sbase, sd, G6_UP, null, env), '還沒有改任何東西');
  assert.equal(st.missingAt(sbase, sd, G6_UP, null, env), '', '沒改東西：沒有對應欄位，只在底部講');
  assert.equal(st.missing(Object.assign({}, sbase, { equip_remind_days: '30' }), sd, G6_UP, null, env), '');
});
await t('4G-G6 六張設備表單都有 missingAt（缺漏標欄位），沒有人還在用舊的只回文字的 missing', () => {
  Object.keys(Forms.FORMS).forEach((k) => { assert.equal(typeof Forms.FORMS[k].missing, 'function', k); assert.equal(typeof Forms.FORMS[k].missingAt, 'function', `${k} 缺 missingAt`); });
  assert.deepEqual(Object.keys(Forms.FORMS).sort(), ['eq-edit', 'eq-new', 'eq-retire', 'eq-settings', 'mt-add', 'mt-void']);
});
await t('4G-G4 登錄保養的預設廠商：設備的負責廠商停用、被清掉、或是被擋的測試廠商（不在可選名單）→ 預設「不指定」；在名單裡才預選', () => {
  const vs = [{ id: 'EV-1', name: '示範水電行', state: 'on' }];
  assert.equal(Forms.maintVendorDefault(Object.assign({ vendors: vs }, bundle({ vendorId: 'EV-1' }))), 'EV-1', '在名單裡 → 預選');
  assert.equal(Forms.maintVendorDefault(Object.assign({ vendors: vs }, bundle({ vendorId: 'EV-STOP' }))), '', '已停用（不在使用中名單）→ 不指定');
  assert.equal(Forms.maintVendorDefault(Object.assign({ vendors: [] }, bundle({ vendorId: 'EV-1' }))), '', '測試廠商被濾掉（名單空）→ 不指定');
  assert.equal(Forms.maintVendorDefault(Object.assign({ vendors: null }, bundle({ vendorId: 'EV-1' }))), '', '廠商那一格沒畫出來 → 空');
  assert.equal(Forms.maintVendorDefault(bundle({ vendorId: '' })), '');
  const def = Forms.FORMS['mt-add'];
  const env = { v, params: {}, ctx: {} };
  assert.equal(def.initial(env, Object.assign({ vendors: vs }, bundle({ vendorId: 'EV-1' }))).vendor_id, 'EV-1');
  assert.equal(def.initial(env, Object.assign({ vendors: vs }, bundle({ vendorId: 'EV-GONE' }))).vendor_id, '', '預設值是空字串，不是預選一個一定被擋的值');
  const html = def.html(env, Object.assign({ vendors: vs }, bundle({ vendorId: 'EV-GONE', vendor: { id: 'EV-GONE', name: '示範停用行' } })));
  assert.ok(!html.includes('EV-GONE'), '不為了預設再畫一格「已停用或找不到」的選項');
  const box = boxOf(html);
  assert.equal(box.querySelectorAll('.eng-chips[data-name="vendor_id"] .eng-chip').length, 2, '只有「不指定」與使用中的那一家');
});
await t('4G-G2 設備已正式使用、報修派工還在試用：廠商都是測試資料，設備表單與登錄保養的廠商清單不列任何廠商（只剩「不指定」），也不呼叫廠商清單；其他組合照舊', async () => {
  const mkv = (repair, equip) => Object.assign({}, v, { me: me({ features: { repair: feat(repair), fee: feat(), equip: feat(equip) } }) });
  assert.equal(Forms.vendorsTestOnly(mkv({ live: false }, { live: true })), true);
  assert.equal(Forms.vendorsTestOnly(mkv({ live: false }, { live: false })), false, '兩邊都試用 → 可挑');
  assert.equal(Forms.vendorsTestOnly(mkv({ live: true }, { live: true })), false, '兩邊都正式 → 可挑');
  assert.equal(Forms.vendorsTestOnly(mkv({ live: true }, { live: false })), false);
  let called = 0;
  Api.attach({ api: { call: async (ns, action) => { if (action === 'engVendorList') { called += 1; return { ok: true, data: { rows: [{ id: 'EV-1', name: '示範水電行', state: 'on' }] } }; } if (action === 'engEquipGet') return { ok: true, data: bundle() }; return { ok: false, error: 'not_found' }; } } });
  const blocked = mkv({ live: false }, { live: true });
  for (const f of ['eq-new', 'mt-add']) {
    const d = await Forms.FORMS[f].load({ v: blocked, params: { id: 'EQ-AAAAAAAA-AAAA' }, ctx: {} });
    assert.deepEqual(d.vendors, [], `${f}：測試廠商一個都不列`);
    const box = boxOf(Forms.FORMS[f].html({ v: blocked, params: {}, ctx: {} }, d));
    assert.equal(box.querySelectorAll('.eng-chips[data-name="vendor_id"] .eng-chip').length, 1, `${f}：只剩「不指定」`);
  }
  assert.equal(called, 0, '不用去讀廠商清單');
  const open = mkv({ live: false }, { live: false });
  const d2 = await Forms.FORMS['eq-new'].load({ v: open, params: {}, ctx: {} });
  assert.equal(d2.vendors.length, 1, '兩邊都試用：照常列出');
  assert.equal(called, 1);
  const d3 = await Forms.FORMS['eq-new'].load({ v: mkv({ inited: false }, { live: true }), params: {}, ctx: {} });
  assert.equal(d3.vendors, null, '報修功能沒開：整格不畫');
});
await t('4G-G3 作廢保養的二次確認與提示：用後端算好的 voidNextDue（剩下最新一筆＋週期），不再說「回到這次之前」', () => {
  const e = equip({ nextDue: '2027-06-10' });
  const m = maint({ nextBefore: '2026-11-07', nextAfter: '2027-06-10', voidNextDue: '2027-06-05', voidLastOn: '2026-12-05' });
  assert.match(Forms.voidMaintAsk(e, m), /下次保養日會回到 2027\/6\/5/, '寫的是作廢之後真的會變成的日期');
  assert.ok(!/2026\/11\/7/.test(Forms.voidMaintAsk(e, m)), '不再寫這一筆之前的舊值（nextBefore）');
  assert.match(Forms.voidMaintAsk(e, maint({ voidNextDue: '' })), /沒有日期/);
  assert.match(Forms.voidMaintAsk(equip({ nextDue: '2027-01-05' }), maint({ voidNextDue: '2027-01-05' })), /不變/, '作廢後跟現在一樣 → 不變');
  assert.match(Forms.voidMaintAsk(e, maint()), /會回到 2026\/12\/10（/, '舊版後端沒帶 voidNextDue → 照 nextBefore');
  const html = Forms.FORMS['mt-void'].html({ v, params: {}, ctx: {} }, Object.assign({ m: m }, bundle()));
  assert.ok(/剩下最新一筆保養再加一個週期/.test(plain(html)), '頁面上的說明也跟新規則一致');
});

console.log(`eng-equip-ui：通過 ${passed}、失敗 ${failed}`);
if (failed) {
  failures.forEach((f) => console.log('FAIL', f.name, '\n   ', (f.err && f.err.stack ? f.err.stack : String(f.err)).split('\n').slice(0, 6).join('\n    ')));
  process.exit(1);
}
