// 工程部門第二批前端（報修派工＋廠商）單元測試（2026-12-26，工作包 2C）。純 node、不開瀏覽器：node test/eng-repair-ui.test.mjs
// 資料來自 test/e2e/eng_ext_backend.mjs 的假後端（照規格 5.7 的回傳形狀與 3.1／3.2 的狀態機），全部假資料（示範竹北店、示範水電行、測試冷凍工程…）。
// 涵蓋：每個畫面的 HTML 產生函式、空狀態、每個錯誤碼的白話字、五站各自顯示的按鈕、結案後只剩「加備註」、退回要填原因、派工必選廠商、
// 停用的廠商不出現在可選名單、連點只送一次、manifest 只開給工程部、姓名與廠商名的跳脫、首頁提醒共用一次呼叫、上線準備卡、手機做工的 CSS 規矩。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildFake } from './e2e/eng_ext_backend.mjs';
import * as Api from '../modules/eng-shared/ext-api.js';
import * as Pick from '../modules/eng-shared/ext-pick.js';
import * as Launch from '../modules/eng-shared/ext-launch.js';
import { EXT_STYLE } from '../modules/eng-shared/ext-style.js';
import * as Host from '../modules/eng-shared/host.js';
import * as D from '../modules/eng-repair/data.js';
import * as S from '../modules/eng-repair/screens.js';
import * as Forms from '../modules/eng-repair/forms.js';
import manifest from '../modules/eng-repair/manifest.js';
import mod from '../modules/eng-repair/index.js';
import { validateManifest } from '../platform/manifest-check.js';
import { parse, installDocument, El } from './eng-minidom.mjs';
import { settleToasts } from '../modules/eng-repair/index.js';

let passed = 0;
let failed = 0;
const failures = [];
async function t(name, fn) {
  try { await fn(); passed++; } catch (err) { failed++; failures.push({ name, err }); }
}

/* ── 測試用的世界 ── */
let fake;
let extra;
let today = '2027-01-12';
let nowIso = '2027-01-12T02:10:00Z';
function fresh(opts) {
  today = '2027-01-12';
  fake = buildFake(Object.assign({ today: () => today, now: () => nowIso }, opts || {}));
  extra = { calls: [] };
  photoSeq = 0;
  Api.forget(); Api.forgetAlerts();
}
const as = async (who) => { Api.forget(); extra = { calls: [] }; const ctx = fake.ctxOf(who, extra); const b = await Api.boot(ctx, D.FEAT, true); return Object.assign({ ctx }, b); };
const callsOf = (action) => extra.calls.filter((c) => c.action === action);
const PHOTO = (n) => `E-PH-${n}`;
let seq = 0;
let photoSeq = 0;
const nextPhoto = () => `E-PH-${(photoSeq += 1)}`;
const nid = (p) => `${p}-T${(seq += 1).toString().padStart(5, '0')}-AAAA`;
async function mkVendor(name, skills, who) {
  const r = await D.saveVendor({ id: nid('EW'), name, contact: '示範聯絡人', phone: '0900-000-001', skills: skills || [], note: '' });
  assert.ok(r.ok, JSON.stringify(r));
  return r.id;
}
async function mkRepair(o) {
  const r = await D.createRepair(Object.assign({ id: nid('ER'), site: 'U:demo-zb', title: '冷藏櫃不冷', reported_on: '2027-01-10', photos: [nextPhoto()], skill: 's03', urgent: false }, o || {}));
  assert.ok(r.ok, JSON.stringify(r));
  return r.id;
}
const viewerAdmin = async () => (await as('admin')).v;
const act = (html, a) => (html.match(new RegExp(`data-act="${a}"`, 'g')) || []).length;
const acts = (html) => Array.from(new Set(Array.from(html.matchAll(/data-act="([^"]+)"/g), (m) => m[1])));
const XSS = '<img src=x onerror=alert(1)>"\'&';

/* ═══════════════════════ manifest 與模組登記 ═══════════════════════ */

await t('manifest：合格、backend＝ns、名稱與說明字數合規', () => {
  const r = validateManifest(manifest);
  assert.equal(r.ok, true, r.errors.join('；'));
  assert.equal(manifest.backend, manifest.ns);
  assert.equal(manifest.id, 'eng-repair');
  assert.deepEqual(manifest.views.map((v) => v.id), ['tickets', 'vendors']);
});
await t('manifest：已開放給工程部，只認 platform.eng-edit（營、財、沒碼看不到；管理者的「*」看得到）', () => {
  const can = (perms) => (p) => perms.includes('*') || perms.includes(p);
  const visible = (m, perms) => m.requires.some(can(perms));
  assert.deepEqual(manifest.requires, ['platform.eng-edit']);
  manifest.views.forEach((v) => assert.deepEqual(v.requires, ['platform.eng-edit']));
  assert.equal(visible(manifest, ['platform.eng-edit']), true, '工程部同仁看得到卡片');
  assert.equal(visible(manifest, ['platform.eng-ops', 'platform.eng-fin']), false, '營、財看不到');
  assert.equal(visible(manifest, []), false);
  assert.equal(visible(manifest, ['*']), true, '管理者看得到');
  assert.equal(manifest.views.every((v) => visible({ requires: v.requires }, ['platform.eng-edit']) && !visible({ requires: v.requires }, ['platform.eng-ops', 'platform.eng-fin'])), true);
  assert.ok(!/platform\.eng-(ops|fin|trial)/.test(fs.readFileSync('modules/eng-repair/manifest.js', 'utf8').replace(/\/\*[\s\S]*?\*\//, '').replace(/\/\/.*$/gm, '')), '程式碼本體只能開給工程部，不能帶到營、財');
});
await t('登記：registry 一行、line-icons 有模組與兩個分頁圖示、圖示檔在', () => {
  const reg = fs.readFileSync('platform/registry.js', 'utf8');
  assert.equal((reg.match(/eng-repair/g) || []).length, 2, 'registry 只有一行（id 與 import 路徑各一次）');
  assert.ok(/eng-repair': 'wrench'/.test(fs.readFileSync('platform/line-icons.js', 'utf8')));
  assert.ok(fs.existsSync('assets/icons/eng-repair.png'));
  assert.ok(/'eng-repair':/.test(fs.readFileSync('tools/make-icons.py', 'utf8')));
});
await t('模組本體：匯出 mount／onRoute／alerts／badge', () => {
  ['mount', 'onRoute', 'alerts', 'badge'].forEach((k) => assert.equal(typeof mod[k], 'function', k));
});

/* ═══════════════════════ 錯誤碼白話 ═══════════════════════ */

const SPEC_CODES = ['unauthorized', 'forbidden', 'not_inited', 'bad_request', 'not_found', 'conflict', 'busy', 'reason_required', 'bad_date', 'bad_state', 'amount_invalid', 'file_invalid', 'file_too_large',
  'quota', 'disk_full', 'test_rows_left', 'already_live', 'not_open', 'dup_name', 'vendor_off', 'need_vendor', 'need_photo', 'bad_qty', 'bad_amount', 'bad_item', 'price_dup_date', 'bad_month', 'no_fees', 'not_signed', 'need_signed_file'];
await t('錯誤碼：規格 3.0 列的每一個碼都有白話字（繁體中文、不含碼本身、不是英文）', () => {
  SPEC_CODES.forEach((c) => {
    const s = Api.errText(c);
    assert.ok(Api.EXT_ERR[c], `${c} 沒有白話`);
    assert.ok(/[一-鿿]/.test(s), `${c}：${s}`);
    assert.ok(!/[a-z_]{4,}/.test(s), `${c} 的白話裡有英文碼：${s}`);
  });
  assert.ok(Api.errText('nope_code').length > 4, '沒登記的碼也有一句白話');
});
await t('錯誤碼：後端沒附 message 時走白話表；附了就用後端的；帶 field 保留；conflict 附最新那份', async () => {
  const stub = (res) => ({ api: { call: async () => res } });
  Api.attach(stub({ ok: false, error: 'dup_name' }));
  let r = await Api.call('engVendorSave', {});
  assert.equal(r.ok, false); assert.equal(r.error, '已經有同名的廠商'); assert.equal(r.guess, 'name');
  Api.attach(stub({ ok: false, error: 'dup_name', data: { message: '後端說：同名了', field: 'name' } }));
  r = await Api.call('engVendorSave', {});
  assert.equal(r.error, '後端說：同名了'); assert.equal(r.field, 'name');
  Api.attach(stub({ ok: false, error: 'conflict', data: { current: { id: 'ER-1' } } }));
  r = await Api.call('engRepairSave', {});
  assert.equal(r.conflict, true); assert.equal(r.error, '剛被別人改過，已更新成最新的'); assert.equal(r.current.id, 'ER-1');
  Api.attach(stub(null));
  r = await Api.call('engRepairList', {});
  assert.equal(r.network, true); assert.ok(/網路不穩/.test(r.error));
});
await t('錯誤碼：真後端（假）回的每一種擋點，前端拿到的都是白話', async () => {
  fresh();
  await as('admin');
  const cases = [
    [() => D.createRepair({ id: nid('ER'), site: 'U:demo-zb', title: 'x', reported_on: today, photos: [] }), 'need_photo'],
    [() => D.createRepair({ id: nid('ER'), site: 'U:demo-zb', title: 'x', reported_on: '2027-02-01', photos: [PHOTO(1)] }), 'bad_date'],
    [() => D.saveVendor({ id: nid('EW'), name: '', skills: [] }), 'bad_request'],
    [() => D.noteRepair({ id: nid('EN'), repair_id: 'ER-nope', text: 'x' }), 'not_found']
  ];
  for (const [fn, code] of cases) { const r = await fn(); assert.equal(r.code, code); assert.ok(/[一-鿿]/.test(r.error), `${code}：${r.error}`); }
});

/* ═══════════════════════ 開門：身分與功能開關 ═══════════════════════ */

await t('boot：管理者進得去、拿到店與類別；試用期 live＝false', async () => {
  fresh();
  const b = await as('admin');
  assert.equal(b.ok, true); assert.equal(b.v.isAdmin, true); assert.equal(b.v.live, false); assert.equal(b.v.sites.length, 3);
  assert.ok(b.v.skills.some((s) => s.name === '冷凍冷藏'));
});
await t('boot：工程部同仁（非管）在還沒開放時 → state not_open，畫面講「還在試用」', async () => {
  fresh();
  const b = await as('eng1');
  assert.equal(b.ok, false); assert.equal(b.state, 'not_open');
  const html = S.bootFail(b);
  assert.ok(html.includes('還在試用') && html.includes('開放後就能用'));
});
await t('boot：開放後（live）工程部同仁進得去；營、財、沒權限＝forbidden（一個字的資料都沒有）', async () => {
  fresh({ features: { repair: { live: true, liveAt: '2027-01-12' } } });
  assert.equal((await as('eng1')).ok, true);
  for (const who of ['ops', 'fin', 'plain']) {
    const b = await as(who);
    assert.equal(b.ok, false, who); assert.equal(b.state, 'forbidden', who);
    assert.ok(S.bootFail(b).includes('只有工程部可以用'));
    const r = await D.listRepairs('open');
    assert.equal(r, null); assert.equal(D.lastError.code, 'forbidden');
  }
});
await t('boot：功能還沒初始化 → 管理者自動 engExtSetup 一次；非管只看到白話', async () => {
  fresh({ features: { repair: { inited: false } } });
  let b = await as('eng1');
  assert.equal(b.state, 'not_inited');
  assert.ok(S.bootFail(b).includes('請系統管理者先打開一次'));
  fresh({ features: { repair: { inited: false } } });
  b = await as('admin');
  assert.equal(b.ok, true);
  assert.equal(callsOf('engExtSetup').length, 1);
  assert.deepEqual(callsOf('engExtSetup')[0].payload, { feature: 'repair' });
});
await t('boot：舊後端不認得（平台回一句中文，不是代碼）→ 「暫時用不了」；斷線 → 讀不到＋重試鈕', async () => {
  fresh();
  const old = { api: { call: async () => ({ ok: false, error: '不支援的操作' }) } };
  Api.forget();
  let b = await Api.boot(old, 'repair', true);
  assert.equal(b.state, 'unsupported');
  assert.ok(S.bootFail(b).includes('暫時用不了') && act(S.bootFail(b), 'retry') === 1);
  Api.forget();
  b = await Api.boot({ api: { call: async () => { throw new Error('x'); } } }, 'repair', true);
  assert.equal(b.state, 'error');
  assert.ok(S.bootFail(b).includes('暫時讀不到'));
});
await t('boot：結果快取 20 秒（同一輪連續畫面只問一次 engExtMe）', async () => {
  fresh();
  const ctx = fake.ctxOf('admin', extra);
  Api.forget();
  await Api.boot(ctx, 'repair', true);
  await Api.boot(ctx, 'repair');
  await Api.boot(ctx, 'repair');
  assert.equal(callsOf('engExtMe').length, 1);
});

/* ═══════════════════════ 首頁提醒 ═══════════════════════ */

await t('alerts／badge：三個模組合計只打一次 engExtAlerts；badge＝後端給的數字；每則都帶 sub', async () => {
  fresh();
  const { ctx } = await as('admin');
  await mkRepair({ urgent: true }); await mkRepair({ title: '漏水' });
  Api.forgetAlerts(); extra.calls.length = 0;
  const [a, b, c] = await Promise.all([mod.alerts(ctx), mod.badge(ctx), mod.alerts(ctx)]);
  assert.equal(callsOf('engExtAlerts').length, 1, '同時三個呼叫只打一次');
  assert.equal(b, 2);
  assert.equal(a.length, 2); assert.equal(c.length, 2);
  a.forEach((it) => { assert.ok(it.sub && it.text && it.level && it.when && it.view === 'tickets' && it.params.id); });
  assert.equal(a.find((it) => it.level === 'error').sub.includes('影響營業'), true);
});
await t('alerts／badge：讀不到要拋錯（殼才會標「暫時讀不到」）；真的沒有回 0 與空陣列', async () => {
  fresh();
  const down = { api: { call: async () => ({ ok: false, error: '連線逾時，請檢查網路' }) } };
  Api.forgetAlerts();
  await assert.rejects(() => mod.badge(down));
  await assert.rejects(() => mod.alerts(down));
  fresh({ features: { repair: { inited: false } } });
  const { ctx } = { ctx: fake.ctxOf('admin', extra) };
  Api.forgetAlerts();
  assert.equal(await mod.badge(ctx), 0);
  Api.forgetAlerts();
  assert.deepEqual(await mod.alerts(ctx), []);
});
await t('alerts：試跑模式（平台攔下）不報錯、當沒有', async () => {
  const ctx = { api: { call: async () => ({ ok: true, dryrun: true, data: { dryRun: true } }) } };
  Api.forgetAlerts();
  assert.equal(await mod.badge(ctx), 0);
});

/* ═══════════════════════ R1 報修單清單 ═══════════════════════ */

await t('R1 空狀態：目前沒有進行中的報修＋新增報修；已結案／作廢也各有白話', async () => {
  fresh();
  const v = await viewerAdmin();
  const d = await D.listRepairs('open');
  const html = S.listPage(v, d, { filter: 'open', sub: '', q: '' });
  assert.ok(html.includes('目前沒有進行中的報修') && html.includes('新增報修'));
  assert.equal(act(html, 'rp-new'), 1, '2F（F5③）：空狀態不再放第二顆，只剩底部固定列那一顆（原本斷言是 >= 2）');
  assert.ok(S.ticketList([], {}, 'closed').includes('還沒有已結案的報修'));
  assert.ok(S.ticketList([], {}, 'void').includes('沒有作廢的報修單'));
});
await t('R1 清單：四格數字、分段、搜尋框、每列店名／狀況／狀態標籤／第 N 天／廠商名；影響營業標紅', async () => {
  fresh();
  const v = await viewerAdmin();
  const vid = await mkVendor('示範水電行', ['s01']);
  const a = await mkRepair({ title: '冷藏櫃不冷', urgent: true });
  const b = await mkRepair({ title: '水龍頭滴水', site: 'U:demo-xz', skill: 's01' });
  const g = await D.getRepair(b);
  await D.stepRepair(b, g.repair.ver, { to: 'sent', on: '2027-01-11', vendor_id: vid });
  const d = await D.listRepairs('open');
  const html = S.listPage(v, d, { filter: 'open', sub: '', q: '' });
  ['rp-kpi', 'rp-filter', 'rp-q', 'rp-new'].forEach((x) => assert.ok(html.includes(`data-act="${x}"`), x));
  assert.equal(act(html, 'rp-kpi'), 4);
  assert.ok(html.includes('待處理') && html.includes('已派') && html.includes('處理中') && html.includes('等確認'));
  assert.ok(html.includes('示範竹北店') && html.includes('冷藏櫃不冷') && html.includes('待處理・影響營業') && html.includes('is-bad'));
  assert.ok(html.includes('示範水電行') && html.includes('已派廠商'));
  assert.ok(/第 2 天/.test(html), '報修日 1/10、今天 1/12 → 第 2 天（後端的 ageDays 算好的）');
  assert.ok(a && b);
});
await t('R1 篩選：點「待處理」只留待處理；點已結案；搜尋店名或標題', async () => {
  fresh();
  const v = await viewerAdmin();
  const vid = await mkVendor('示範水電行', []);
  await mkRepair({ title: '冷藏櫃不冷' });
  const b = await mkRepair({ title: '水龍頭滴水', site: 'U:demo-xz' });
  await D.stepRepair(b, 1, { to: 'sent', vendor_id: vid });
  const d = await D.listRepairs('open');
  assert.ok(!S.listPage(v, d, { filter: 'open', sub: 'wait', q: '' }).includes('水龍頭滴水'));
  assert.ok(S.listPage(v, d, { filter: 'open', sub: 'wait', q: '' }).includes('冷藏櫃不冷'));
  assert.ok(S.listPage(v, d, { filter: 'open', sub: 'wait', q: '' }).includes('只看這一類'));
  assert.ok(S.ticketList(d.rows, { q: '新竹' }, 'open').includes('水龍頭滴水'));
  assert.ok(!S.ticketList(d.rows, { q: '新竹' }, 'open').includes('冷藏櫃不冷'));
  assert.ok(S.ticketList(d.rows, { q: '不存在的字' }, 'open').includes('沒有符合'));
  const closed = S.listPage(v, { counts: {}, rows: [] }, { filter: 'closed' });
  assert.ok(!closed.includes('rp-kpi'), '已結案頁不畫四格');
});
await t('R1：最下面「新增報修」固定列；管理者最下面有上線準備卡（index 組裝，Launch.panel 只有管看得到）', async () => {
  fresh();
  const v = await viewerAdmin();
  const html = S.listPage(v, { counts: {}, rows: [] }, { filter: 'open' });
  assert.ok(html.includes('eng-foot') && html.includes('data-act="rp-new"'));
  assert.ok(Launch.panel(v, {}, 'repair').includes('上線準備'));
  assert.equal(Launch.panel(Object.assign({}, v, { isAdmin: false }), {}, 'repair'), '');
});
await t('R1 讀不到：暫時讀不到報修單＋重新整理；not_open／forbidden 各有白話', () => {
  const html = S.readFail('報修單', { code: 'network' });
  assert.ok(html.includes('暫時讀不到報修單，請稍後再試') && html.includes('重新整理'));
  assert.ok(S.readFail('報修單', { code: 'not_open' }).includes('還在試用'));
  assert.ok(S.readFail('報修單', { code: 'forbidden' }).includes('只有工程部'));
});

/* ═══════════════════════ R3 詳情、五站按鈕 ═══════════════════════ */

await t('五站各自顯示哪些按鈕：actionsOf（畫面與測試同一份）', () => {
  const names = (s) => { const a = S.actionsOf(s); return { primary: a.primary.map((x) => x.act + (x.to ? ':' + x.to : '')), note: a.note && a.note.act, links: a.links.map((x) => x.act) }; };
  assert.deepEqual(names('wait'), { primary: ['rp-dispatch'], note: 'rp-note', links: ['rp-edit', 'rp-void'] });
  assert.deepEqual(names('sent'), { primary: ['rp-step:doing'], note: 'rp-note', links: ['rp-edit', 'rp-back', 'rp-void'] });
  assert.deepEqual(names('doing'), { primary: ['rp-step:check'], note: 'rp-note', links: ['rp-edit', 'rp-back', 'rp-void'] });
  assert.deepEqual(names('check'), { primary: ['rp-step:closed'], note: 'rp-note', links: ['rp-edit', 'rp-back', 'rp-void'] });
  assert.deepEqual(names('closed'), { primary: [], note: 'rp-note', links: [] });
  assert.deepEqual(names('void'), { primary: [], note: null, links: [] });
  assert.equal(S.actionsOf('closed').note.text, '加備註');
  assert.equal(S.actionsOf('doing').note.text, '補一筆處理紀錄');
  assert.deepEqual(S.actionsOf('wait').primary.map((x) => x.text), ['派廠商']);
  assert.deepEqual(['sent', 'doing', 'check'].map((s) => S.actionsOf(s).primary[0].text), ['廠商開始處理', '廠商說修好了', '確認結案']);
});
await t('R3 畫面：五站各自畫出對的按鈕；結案後整頁只剩「加備註」；作廢後什麼按鈕都沒有', async () => {
  fresh();
  const v = await viewerAdmin();
  const vid = await mkVendor('示範水電行', ['s03']);
  const id = await mkRepair({});
  const ACTS = ['rp-dispatch', 'rp-step', 'rp-back', 'rp-note', 'rp-void', 'rp-edit'];
  const seen = async () => { const d = await D.getRepair(id); const html = S.detailPage(v, d); return { d, html, used: ACTS.filter((a) => act(html, a)) }; };
  let x = await seen();
  assert.deepEqual(x.used, ['rp-dispatch', 'rp-note', 'rp-void', 'rp-edit']);
  await D.stepRepair(id, x.d.repair.ver, { to: 'sent', vendor_id: vid });
  x = await seen();
  assert.deepEqual(x.used, ['rp-step', 'rp-back', 'rp-note', 'rp-void', 'rp-edit']);
  assert.ok(x.html.includes('data-to="doing"') && x.html.includes('廠商開始處理'));
  await D.stepRepair(id, x.d.repair.ver, { to: 'doing' });
  x = await seen();
  assert.ok(x.html.includes('data-to="check"') && x.html.includes('廠商說修好了'));
  await D.stepRepair(id, x.d.repair.ver, { to: 'check' });
  x = await seen();
  assert.ok(x.html.includes('data-to="closed"') && x.html.includes('確認結案') && x.html.includes('退回上一站（回到「廠商處理中」）'));
  await D.stepRepair(id, x.d.repair.ver, { to: 'closed' });
  x = await seen();
  assert.deepEqual(x.used, ['rp-note'], '結案後只剩加備註');
  assert.ok(x.html.includes('加備註') && !x.html.includes('補一筆處理紀錄') && !x.html.includes('退回上一站') && !x.html.includes('作廢這張'));
  assert.equal(act(x.html, 'rp-step'), 0);
  const id2 = await mkRepair({ title: '建錯了' });
  const g2 = await D.getRepair(id2);
  await D.voidRepair(id2, g2.repair.ver, '重複建單');
  const y = S.detailPage(v, await D.getRepair(id2));
  assert.deepEqual(acts(y).filter((a) => a.startsWith('rp-')), [], '作廢後沒有任何操作按鈕');
  assert.ok(y.includes('已作廢') && y.includes('重複建單'));
});
await t('R3 內容：店頭、報修日帶星期、影響營業、五站每站日期與誰、廠商卡（電話可撥）、圖面連結、時間線新的在上', async () => {
  fresh();
  nowIso = '2027-01-11T02:10:00Z';
  const v = await viewerAdmin();
  const vid = await mkVendor('示範水電行', ['s03']);
  const id = await mkRepair({ urgent: true, reporter: '示範店長', detail: '下午開始溫度 12 度' });
  let g = await D.getRepair(id);
  await D.stepRepair(id, g.repair.ver, { to: 'sent', on: '2027-01-11', vendor_id: vid });
  g = await D.getRepair(id);
  await D.noteRepair({ id: nid('EN'), repair_id: id, text: '廠商說要等零件', photos: [PHOTO(2)] });
  g = await D.getRepair(id);
  const html = S.detailPage(v, g);
  assert.ok(html.includes('示範竹北店') && html.includes('冷藏櫃不冷') && html.includes('1/10（日）') && html.includes('影響營業') && html.includes('下午開始溫度 12 度'));
  assert.ok(html.includes('示範店長 報的') && html.includes('冷凍冷藏'));
  assert.ok(html.includes('eng-stbar') && html.includes('1/11（一）') && html.includes('示範管理者') && /10:10/.test(html), '站別日期帶星期與時間（台北時間）');
  assert.ok(html.includes('href="tel:0900000001"') && html.includes('0900-000-001'), '電話是 tel: 連結');
  assert.ok(html.includes('href="#/eng-docs/stores?id=U%3Ademo-zb"') && html.includes('看這家店的圖面'));
  assert.ok(html.indexOf('廠商說要等零件') < html.indexOf('派給 示範水電行'), '時間線新的在上');
  assert.ok(html.includes('data-fid="E-PH-1"') && html.includes('data-fid="E-PH-2"'), '報修照片與紀錄照片縮圖');
});
await t('R3 時間線：退回含原因與操作人；跳站標「同一天一併標記」；影片給「看影片」不當成照片', async () => {
  fresh({ kindOf: (id) => (/VID/.test(id) ? 'video' : 'photo') });
  const v = await viewerAdmin();
  const vid = await mkVendor('示範水電行', []);
  const id = await mkRepair({ photos: [PHOTO(1), 'E-VID-1'] });
  await D.stepRepair(id, 1, { to: 'check', on: '2027-01-12', vendor_id: vid });
  let g = await D.getRepair(id);
  await D.backRepair(id, g.repair.ver, '零件不對，要重修');
  g = await D.getRepair(id);
  const html = S.detailPage(v, g);
  assert.ok(html.includes('退回：完工待確認 → 廠商處理中') && html.includes('原因：零件不對，要重修') && html.includes('示範管理者'));
  assert.ok(html.includes('（同一天一併標記）'));
  assert.ok(html.includes('rp-openfile') && html.includes('看影片'));
  assert.ok(!html.includes('data-fid="E-VID-1"'));
});
await t('R3：廠商後來被停用，舊單照樣顯示廠商名與電話（標已停用）', async () => {
  fresh();
  const v = await viewerAdmin();
  const vid = await mkVendor('測試冷凍工程', ['s03']);
  const id = await mkRepair({});
  await D.stepRepair(id, 1, { to: 'sent', vendor_id: vid });
  const vd = await D.getVendor(vid);
  await D.offVendor(vid, vd.vendor.ver, true, '');
  const html = S.detailPage(v, await D.getRepair(id));
  assert.ok(html.includes('測試冷凍工程') && html.includes('0900-000-001') && html.includes('已停用'));
});
await t('R3 狀態被別人改過：舊 ver 送出 → conflict（附最新）、不會蓋掉', async () => {
  fresh();
  await as('admin');
  const vid = await mkVendor('示範水電行', []);
  const id = await mkRepair({});
  const g = await D.getRepair(id);
  const ok1 = await D.stepRepair(id, g.repair.ver, { to: 'sent', vendor_id: vid });
  assert.ok(ok1.ok);
  const r = await D.stepRepair(id, g.repair.ver, { to: 'doing', vendor_id: vid });
  assert.equal(r.ok, false); assert.equal(r.conflict, true); assert.ok(r.current && r.current.repair && r.current.repair.state === 'sent' && Array.isArray(r.current.timeline), 'conflict 附的是整包（同 engRepairGet）');
  assert.equal(r.error, '剛被別人改過，已更新成最新的');
});

/* ═══════════════════════ 表單 ═══════════════════════ */

const envFor = (v, ctx, params) => ({ v, ctx, params, nav() {}, toast() {}, confirm: async () => true, rerender() {} });
const formHtml = async (name, v, ctx, params) => { const out = await Forms.page(envFor(v, ctx, Object.assign({ form: name }, params || {}))); return out.html; };

await t('R2 新增報修表單：選店（品牌分組、新店標記、搜尋）、狀況、說明、類別、影響營業、報修日、誰報的、照片（≥1，相機）、存檔列', async () => {
  fresh();
  const b = await as('admin');
  const html = await formHtml('rp-new', b.v, b.ctx);
  ['name="title"', 'name="detail"', 'name="reported_on"', 'name="reporter"', 'data-name="site"', 'data-name="skill"', 'data-name="urgent"', 'data-name="photos"', 'data-act="form-ok"', 'data-act="form-discard"', 'data-kind="media"', 'video/mp4,video/quicktime', 'data-act="pick-q"'].forEach((x) => assert.ok(html.includes(x), x));
  assert.ok(html.includes('示範竹北店') && html.includes('示範新豐店') && html.includes('eng-pick-new') && html.includes('小辛辣') && html.includes('墨竹亭'));
  assert.ok(html.includes('data-wd="reported_on"'), '報修日欄位旁有星期');
  assert.ok(html.includes('建立報修單') && html.includes('至少 1 張'));
  assert.equal(html.includes('type="file"') && /accept="image\/\*,video\/mp4,video\/quicktime"/.test(html), true, '建單的上傳框：照片或 mp4／mov 影片，不收 PDF');
});
await t('R2 還缺什麼：沒選店、沒寫狀況、沒附照片、日期晚於今天 → 各一句白話；補齊才空字串', async () => {
  fresh();
  const b = await as('admin');
  const m = Forms.FORMS['rp-new'].missing;
  const env = { v: b.v };
  const full = { site: 'U:demo-zb', title: '冷藏櫃不冷', reported_on: today };
  assert.equal(m({}, {}, { ok: 0 }, null, env), '還沒選是哪一家店');
  assert.equal(m({ site: 'U:demo-zb' }, {}, { ok: 0 }, null, env), '還沒寫狀況');
  assert.equal(m(Object.assign({}, full), {}, { ok: 0 }, null, env), '還沒附照片（至少 1 張）');
  assert.equal(m(Object.assign({}, full, { reported_on: '2027-02-01' }), {}, { ok: 1 }, null, env), '門市報修日不能晚於今天');
  assert.equal(m(full, {}, { ok: 1 }, null, env), '');
});
await t('R2 送出：用前端先產生的編號、photos 是已上傳的檔號、urgent 轉成 1；試用期資料標 test', async () => {
  fresh();
  const b = await as('admin');
  const h = { id: () => 'ER-FIXED0001-AAAA', reqId: 'R-1' };
  const r = await Forms.FORMS['rp-new'].submit({ site: 'U:demo-zb', title: '冷藏櫃不冷', detail: '', skill: 's03', urgent: '1', reported_on: today, reporter: '' }, envFor(b.v, b.ctx, {}), {}, { ids: [PHOTO(9)] }, h);
  assert.ok(r.ok && r.id === 'ER-FIXED0001-AAAA');
  const p = callsOf('engRepairCreate')[0].payload;
  assert.equal(p.urgent, '1'); assert.deepEqual(p.photos, [PHOTO(9)]); assert.equal(p.site, 'U:demo-zb'); assert.ok(p.req_id);
  assert.equal(fake.S.repairs[0].test, true, '試用期建的是測試資料');
  const again = await Forms.FORMS['rp-new'].submit({ site: 'U:demo-zb', title: '冷藏櫃不冷', reported_on: today }, envFor(b.v, b.ctx, {}), {}, { ids: [PHOTO(9)] }, h);
  assert.equal(again.dup, true, '重送同一個編號＝同一筆');
  assert.equal(fake.S.repairs.length, 1);
});
await t('R2 錯誤標在對應欄位：need_photo → 照片區、bad_date → 報修日、field 優先於碼', async () => {
  fresh();
  const b = await as('admin');
  const r1 = await Forms.FORMS['rp-new'].submit({ site: 'U:demo-zb', title: 'x', reported_on: today }, envFor(b.v, b.ctx, {}), {}, { ids: [] }, { id: () => nid('ER'), reqId: 'R' });
  assert.equal(r1.code, 'need_photo'); assert.equal(r1.field, 'photos'); assert.equal(r1.error, '要至少附一張照片');
  const r2 = await Forms.FORMS['rp-new'].submit({ site: 'U:demo-zb', title: 'x', reported_on: '2027-03-01' }, envFor(b.v, b.ctx, {}), {}, { ids: [PHOTO(1)] }, { id: () => nid('ER'), reqId: 'R' });
  assert.equal(r2.code, 'bad_date'); assert.equal(r2.field, 'reported_on');
  assert.equal(Api.CODE_FIELD.need_photo, 'photos'); assert.equal(Api.CODE_FIELD.dup_name, 'name'); assert.equal(Api.CODE_FIELD.reason_required, 'reason');
});
await t('R2 修改：只送有改的欄位；派了廠商不能換店（不送 site、畫面講原因）；沒改東西不能存', async () => {
  fresh();
  const b = await as('admin');
  const vid = await mkVendor('示範水電行', []);
  const id = await mkRepair({});
  let g = await D.getRepair(id);
  const same = { site: 'U:demo-zb', title: '冷藏櫃不冷', detail: '', skill: 's03', urgent: '', reported_on: '2027-01-10', reporter: '' };
  assert.deepEqual(Forms.changes(same, g.repair), {});
  assert.deepEqual(Forms.changes(Object.assign({}, same, { title: '冷凍櫃不冷', site: 'U:demo-xz' }), g.repair), { title: '冷凍櫃不冷', site: 'U:demo-xz' });
  assert.equal(Forms.FORMS['rp-edit'].missing(same, g, null), '還沒有改任何東西');
  await D.stepRepair(id, g.repair.ver, { to: 'sent', vendor_id: vid });
  g = await D.getRepair(id);
  assert.deepEqual(Forms.changes(Object.assign({}, same, { site: 'U:demo-xz' }), g.repair), {}, '已派廠商：site 不送');
  const html = await formHtml('rp-edit', b.v, b.ctx, { id });
  assert.ok(html.includes('不能換店') && !html.includes('data-name="site"') && !html.includes('data-name="photos"'));
  const r = await Forms.FORMS['rp-edit'].submit(Object.assign({}, same, { title: '冷凍櫃不冷' }), envFor(b.v, b.ctx, { id }), g, null, { reqId: 'R-9' });
  assert.ok(r.ok); assert.deepEqual(Object.keys(callsOf('engRepairSave')[0].payload).sort(), ['id', 'req_id', 'title', 'ver']);
});
await t('R2 結案或作廢的單：修改表單打不開（找不到要改的東西）', async () => {
  fresh();
  const b = await as('admin');
  const vid = await mkVendor('示範水電行', []);
  const id = await mkRepair({});
  await D.stepRepair(id, 1, { to: 'closed', vendor_id: vid, on: '2027-01-12' });
  const html = await formHtml('rp-edit', b.v, b.ctx, { id });
  assert.ok(html.includes('找不到要改的東西') && !html.includes('data-act="form-ok"'));
});

await t('R4 派廠商：必選廠商；停用的不在可選名單；類別膠囊預設＝報修類別；派工日、跳站選項', async () => {
  fresh();
  const b = await as('admin');
  const a = await mkVendor('示範水電行', ['s01', 's03']);
  const off = await mkVendor('已停用的冷凍行', ['s03']);
  const vd = await D.getVendor(off);
  await D.offVendor(off, vd.vendor.ver, true, '搬走了');
  const id = await mkRepair({});
  const html = await formHtml('rp-dispatch', b.v, b.ctx, { id });
  assert.ok(html.includes('示範水電行') && html.includes(`data-v="${a}"`));
  assert.ok(!html.includes('已停用的冷凍行') && !html.includes(off), '停用的廠商不出現');
  assert.ok(html.includes('data-name="vskill"') && html.includes('data-name="vendor_id"') && html.includes('name="on"') && html.includes('data-name="to"'));
  assert.ok(html.includes('廠商已在處理') && html.includes('已修好，等我確認') && html.includes('派給這家'));
  assert.ok(html.includes('派工還沒有人挑') === false);
  const def = Forms.FORMS['rp-dispatch'];
  assert.equal(def.missing({ on: today, to: 'sent' }, null), '還沒挑廠商');
  assert.equal(def.missing({ vendor_id: a, on: today }, null), '');
  const x = await def.load(envFor(b.v, b.ctx, { id }));
  assert.deepEqual(def.initial({ v: b.v }, x), { vskill: 's03', on: today, to: 'sent', vendor_id: '' });
  assert.ok(x.vendors.every((v) => v.state !== 'off'));
});
await t('R4 派工：沒廠商可挑 → 引導去新增廠商；送出帶 vendor_id、派工日、跳站 to；vendor_off 時後端擋', async () => {
  fresh();
  const b = await as('admin');
  const id = await mkRepair({});
  const empty = await formHtml('rp-dispatch', b.v, b.ctx, { id });
  assert.ok(empty.includes('還沒有廠商') && empty.includes('去新增廠商') && empty.includes('form-nav'));
  const vid = await mkVendor('示範水電行', ['s03']);
  const x = await Forms.FORMS['rp-dispatch'].load(envFor(b.v, b.ctx, { id }));
  const r = await Forms.FORMS['rp-dispatch'].submit({ vendor_id: vid, on: '2027-01-12', to: 'doing' }, envFor(b.v, b.ctx, { id }), x, null, { reqId: 'R-2' });
  assert.ok(r.ok);
  assert.deepEqual(Object.assign({}, callsOf('engRepairStep')[0].payload, { req_id: 'x' }), { id, ver: 1, to: 'doing', on: '2027-01-12', vendor_id: vid, req_id: 'x' });
  const g = await D.getRepair(id);
  assert.equal(g.repair.state, 'doing');
  assert.ok(g.timeline.some((e) => e.skip), '跳站的事件標 skip');
  // 剛被停用：後端 vendor_off、前端重畫成最新（reloadOn）
  const id2 = await mkRepair({ title: '漏水' });
  const v2 = await mkVendor('測試冷凍工程', []);
  const vv = await D.getVendor(v2);
  await D.offVendor(v2, vv.vendor.ver, true, '');
  const bad = await Forms.FORMS['rp-dispatch'].submit({ vendor_id: v2, on: '2027-01-12', to: 'sent' }, envFor(b.v, b.ctx, { id: id2 }), { d: await D.getRepair(id2) }, null, { reqId: 'R-3' });
  assert.equal(bad.code, 'vendor_off'); assert.equal(bad.error, '這家廠商已停用，請挑別家'); assert.deepEqual(Forms.FORMS['rp-dispatch'].reloadOn, ['vendor_off']);
});
await t('R4 規則：沒給廠商直接跳站 → need_vendor；日期早於報修日／晚於今天 → bad_date', async () => {
  fresh();
  await as('admin');
  const vid = await mkVendor('示範水電行', []);
  const id = await mkRepair({});
  let r = await D.stepRepair(id, 1, { to: 'sent' });
  assert.equal(r.code, 'need_vendor'); assert.equal(r.error, '請先選派工的廠商');
  r = await D.stepRepair(id, 1, { to: 'sent', vendor_id: vid, on: '2027-01-09' });
  assert.equal(r.code, 'bad_date');
  r = await D.stepRepair(id, 1, { to: 'sent', vendor_id: vid, on: '2027-01-13' });
  assert.equal(r.code, 'bad_date');
  r = await D.stepRepair(id, 1, { to: 'wait', vendor_id: vid });
  assert.equal(r.code, 'bad_state');
});
await t('R5 換站表單：開始處理／完工（可附完工照片）／結案（講結案後只能補備註）；站不對打不開', async () => {
  fresh();
  const b = await as('admin');
  const vid = await mkVendor('示範水電行', []);
  const id = await mkRepair({});
  await D.stepRepair(id, 1, { to: 'sent', vendor_id: vid });
  const h1 = await formHtml('rp-step', b.v, b.ctx, { id, to: 'doing' });
  assert.ok(h1.includes('廠商開始處理') && h1.includes('name="on"') && h1.includes('name="note"') && !h1.includes('data-name="photos"'));
  const bad = await formHtml('rp-step', b.v, b.ctx, { id, to: 'closed' });
  assert.ok(bad.includes('找不到要改的東西'), '還在已派的單不能直接結案（要從目前這站往下）');
  await D.stepRepair(id, 2, { to: 'doing' });
  const h2 = await formHtml('rp-step', b.v, b.ctx, { id, to: 'check' });
  assert.ok(h2.includes('廠商說修好了') && h2.includes('data-name="photos"') && h2.includes('完工照片') && h2.includes('完工日'));
  await D.stepRepair(id, 3, { to: 'check' });
  const h3 = await formHtml('rp-step', b.v, b.ctx, { id, to: 'closed' });
  assert.ok(h3.includes('確認結案') && h3.includes('結案之後只能補備註') && h3.includes('結案日'));
  const r = await Forms.FORMS['rp-step'].submit({ on: today, note: '', }, envFor(b.v, b.ctx, { id, to: 'closed' }), await D.getRepair(id), { ids: [] }, { reqId: 'R-5' });
  assert.ok(r.ok);
  assert.ok(!('photos' in callsOf('engRepairStep').pop().payload), '沒傳照片就不送 photos');
});
await t('R6 退回上一站：唯讀顯示退到哪一站、原因必填（前端先擋、後端也擋）；退回待處理講「會拿掉廠商」', async () => {
  fresh();
  const b = await as('admin');
  const vid = await mkVendor('示範水電行', []);
  const id = await mkRepair({});
  await D.stepRepair(id, 1, { to: 'sent', vendor_id: vid });
  const html = await formHtml('rp-back', b.v, b.ctx, { id });
  assert.ok(html.includes('已派廠商') && html.includes('待處理') && html.includes('name="reason"') && html.includes('拿掉目前的廠商') && html.includes('一定要寫原因'));
  const def = Forms.FORMS['rp-back'];
  assert.equal(def.missing({}, null), '還沒寫退回的原因');
  assert.equal(def.missing({ reason: '   ' }, null) === '' ? 'blank-passes' : 'ok', 'blank-passes', '前端只看有沒有字（空白由後端擋）');
  const g = await D.getRepair(id);
  const r = await D.backRepair(id, g.repair.ver, '');
  assert.equal(r.code, 'reason_required'); assert.equal(r.error, '要寫原因');
  const g2 = await D.getRepair(id);
  assert.equal(g2.repair.state, 'sent', '沒寫原因不會退');
  const ok1 = await def.submit({ reason: '廠商聯絡不上' }, envFor(b.v, b.ctx, { id }), g2, null, { reqId: 'R-6' });
  assert.ok(ok1.ok);
  const g3 = await D.getRepair(id);
  assert.equal(g3.repair.state, 'wait'); assert.equal(g3.vendor, null, '退回待處理拿掉廠商');
  assert.ok(g3.timeline[0].text === '廠商聯絡不上' && g3.timeline[0].by === '示範管理者');
  const nope = await formHtml('rp-back', b.v, b.ctx, { id });
  assert.ok(nope.includes('找不到要改的東西'), '待處理不能再退回');
});
await t('R7 補處理紀錄：文字或照片至少一樣；結案後也能補（標題改「加備註」）；作廢後打不開', async () => {
  fresh();
  const b = await as('admin');
  const vid = await mkVendor('示範水電行', []);
  const id = await mkRepair({});
  const html = await formHtml('rp-note', b.v, b.ctx, { id });
  assert.ok(html.includes('補一筆處理紀錄') && html.includes('name="text"') && html.includes('data-name="photos"'));
  const def = Forms.FORMS['rp-note'];
  assert.equal(def.missing({}, null, { ok: 0 }), '要寫一句話，或附一張照片');
  assert.equal(def.missing({ text: '來過了' }, null, { ok: 0 }), '');
  assert.equal(def.missing({}, null, { ok: 1 }), '');
  await D.stepRepair(id, 1, { to: 'closed', vendor_id: vid, on: '2027-01-12' });
  const closedHtml = await formHtml('rp-note', b.v, b.ctx, { id });
  assert.ok(closedHtml.includes('加備註') && closedHtml.includes('只能補備註'));
  const r = await def.submit({ text: '加盟主來電謝謝', }, envFor(b.v, b.ctx, { id }), await D.getRepair(id), { ids: [] }, { id: () => 'EN-FIXED-0001', reqId: 'R' });
  assert.ok(r.ok);
  assert.equal((await D.getRepair(id)).timeline[0].text, '加盟主來電謝謝');
  const id2 = await mkRepair({ title: '建錯' });
  await D.voidRepair(id2, 1, '重複');
  assert.ok((await formHtml('rp-note', b.v, b.ctx, { id: id2 })).includes('找不到要改的東西'));
});
await t('作廢表單：要寫原因、送出前再問一次；結案的單打不開（後端也擋：已結案不能作廢）', async () => {
  fresh();
  const b = await as('admin');
  const id = await mkRepair({});
  const html = await formHtml('rp-void', b.v, b.ctx, { id });
  assert.ok(html.includes('作廢這張報修單') && html.includes('name="reason"') && html.includes('不能復原'));
  assert.ok(Forms.FORMS['rp-void'].ask.includes('確定嗎'));
  assert.equal(Forms.FORMS['rp-void'].missing({}, null), '還沒寫作廢的原因');
  const vid = await mkVendor('示範水電行', []);
  const id2 = await mkRepair({ title: '修好了' });
  await D.stepRepair(id2, 1, { to: 'closed', vendor_id: vid, on: '2027-01-12' });
  const r = await D.voidRepair(id2, 2, '手滑');
  assert.equal(r.code, 'bad_state');
  assert.ok((await formHtml('rp-void', b.v, b.ctx, { id: id2 })).includes('找不到要改的東西'));
});
await t('結案後 Save／Step／Back／Void 一律 bad_state，只有 Note 可以', async () => {
  fresh();
  await as('admin');
  const vid = await mkVendor('示範水電行', []);
  const id = await mkRepair({});
  await D.stepRepair(id, 1, { to: 'closed', vendor_id: vid, on: '2027-01-12' });
  const g = await D.getRepair(id);
  for (const r of [await D.saveRepair(id, g.repair.ver, { title: '改' }), await D.stepRepair(id, g.repair.ver, { to: 'closed' }), await D.backRepair(id, g.repair.ver, '原因'), await D.voidRepair(id, g.repair.ver, '原因')]) {
    assert.equal(r.ok, false); assert.equal(r.code, 'bad_state');
  }
  assert.ok((await D.noteRepair({ id: nid('EN'), repair_id: id, text: '備註' })).ok);
});

/* ═══════════════════════ 廠商 ═══════════════════════ */

await t('V1 空狀態：還沒有廠商，先新增一家常合作的', async () => {
  fresh();
  const v = await viewerAdmin();
  const html = S.vendorsPage(v, { rows: [] }, {});
  assert.ok(html.includes('還沒有廠商，先新增一家常合作的'.slice(0, 5)) && html.includes('先新增一家常合作的') && html.includes('新增廠商'));
  assert.ok(act(html, 'vd-new') >= 2);
});
await t('V1 清單：名稱、專長、「派工 N 次・平均 X 天」、處理中 N；專長膠囊與搜尋；停用的收在「已停用 N 家」', async () => {
  fresh();
  const v = await viewerAdmin();
  const a = await mkVendor('示範水電行', ['s01', 's03']);
  const off = await mkVendor('舊的冷凍行', ['s03']);
  const ids = [];
  for (const [i, days] of [[0, 4], [1, 0], [2, 8]]) {
    const id = await mkRepair({ title: `單${i}`, reported_on: '2026-12-30' });
    await D.stepRepair(id, 1, { to: 'sent', on: '2027-01-01', vendor_id: a });
    const g = await D.getRepair(id);
    await D.stepRepair(id, g.repair.ver, { to: 'check', on: `2027-01-${String(1 + days).padStart(2, '0')}` });
    await D.stepRepair(id, g.repair.ver + 1, { to: 'closed', on: `2027-01-${String(1 + days).padStart(2, '0')}` });
    ids.push(id);
  }
  const vo = await D.getVendor(off);
  await D.offVendor(off, vo.vendor.ver, true, '');
  const d = await D.listVendors({ include_off: true });
  const html = S.vendorsPage(v, d, {});
  assert.ok(html.includes('派工 3 次・平均 4.0 天'), html.match(/派工[^<]*/g)?.join('|'));
  assert.ok(html.includes('水電、冷凍冷藏'.replace('、', '、')) || html.includes('水電'));
  assert.ok(html.includes('data-act="vd-skill"') && html.includes('data-act="vd-q"') && html.includes('data-act="vd-settings"') && html.includes('類別與提醒'));
  assert.ok(html.includes('已停用 1 家') && !html.includes('舊的冷凍行'), '停用的預設收起來');
  assert.ok(S.vendorList(d.rows, { showOff: true }).includes('舊的冷凍行'));
  assert.ok(S.vendorList(d.rows, { skill: 's01' }).includes('示範水電行') && !S.vendorList(d.rows, { skill: 's01' }).includes('舊的冷凍行'));
  assert.ok(S.vendorList(d.rows, { q: '沒有這個字' }).includes('沒有符合的廠商'));
  assert.ok(Pick.statsText({ dispatchN: 0 }) === '還沒派過工' && Pick.statsText({ dispatchN: 2, avgDays: null }) === '派工 2 次・平均 — 天');
});
await t('V2 資料卡：聯絡人、電話（tel）、專長、備註、四格統計、歷次報價（日期帶星期、金額千分位、檔案）、最近派工；沒有報價有空狀態', async () => {
  fresh();
  const b = await as('admin');
  const a = await mkVendor('示範水電行', ['s01']);
  const id = await mkRepair({});
  await D.stepRepair(id, 1, { to: 'sent', on: '2027-01-11', vendor_id: a });
  let d = await D.getVendor(a);
  let html = S.vendorPage(b.v, d);
  assert.ok(html.includes('示範聯絡人') && html.includes('tel:0900000001') && html.includes('專長：水電') && html.includes('還沒有報價紀錄'));
  assert.ok(html.includes('派工次數') && html.includes('處理中') && html.includes('平均完工') && html.includes('還沒有結案的單'));
  assert.ok(html.includes('示範竹北店') && html.includes('冷藏櫃不冷'), '最近派工');
  assert.ok(['vd-edit', 'vd-quote', 'vd-off'].every((x) => act(html, x) === 1) && act(html, 'vd-on') === 0);
  const q = await D.addQuote({ id: nid('EN'), vendor_id: a, on: '2027-01-10', title: '壓縮機更換', amount: 38000, files: ['E-DOC-1'], ref_id: id });
  assert.ok(q.ok);
  d = await D.getVendor(a);
  html = S.vendorPage(b.v, d);
  assert.ok(html.includes('壓縮機更換') && html.includes('38,000') && html.includes('1/10（日）') && html.includes('vd-qvoid'));
  const off = await D.offVendor(a, d.vendor.ver, true, '');
  assert.ok(off.ok);
  html = S.vendorPage(b.v, await D.getVendor(a));
  assert.ok(html.includes('已停用') && act(html, 'vd-on') === 1 && act(html, 'vd-off') === 0);
});
await t('V3 廠商表單：名稱必填、電話 tel、專長多選；同名（大小寫、空白不同）→ dup_name 標在名稱欄；電話開頭 0 保留', async () => {
  fresh();
  const b = await as('admin');
  const html = await formHtml('vd-new', b.v, b.ctx);
  ['name="name"', 'name="contact"', 'name="phone"', 'type="tel"', 'data-name="skills"', 'data-multi', 'name="note"'].forEach((x) => assert.ok(html.includes(x), x));
  const def = Forms.FORMS['vd-new'];
  assert.equal(def.missing({}), '還沒寫廠商名稱');
  assert.equal(def.missing({ name: '示範水電行' }), '');
  const r1 = await def.submit({ name: '示範水電行', contact: '甲', phone: '0900-000-002', skills: ['s01'] }, envFor(b.v, b.ctx, {}), {}, null, { id: () => nid('EW'), reqId: 'R' });
  assert.ok(r1.ok);
  const r2 = await def.submit({ name: '  示範 水電行 ', skills: [] }, envFor(b.v, b.ctx, {}), {}, null, { id: () => nid('EW'), reqId: 'R' });
  assert.equal(r2.code, 'dup_name'); assert.equal(r2.field, 'name'); assert.equal(r2.error, '已經有同名的廠商');
  assert.equal((await D.getVendor(r1.id)).vendor.phone, '0900-000-002');
  assert.ok(telLinkOk(S.telLink('0900-000-002')));
  const edit = await formHtml('vd-edit', b.v, b.ctx, { id: r1.id });
  assert.ok(edit.includes('修改廠商資料'));
  const d = await D.getVendor(r1.id);
  assert.deepEqual(Forms.FORMS['vd-edit'].initial(envFor(b.v, b.ctx, {}), d), { name: '示範水電行', contact: '甲', phone: '0900-000-002', skills: ['s01'], note: '' });
  const r3 = await Forms.FORMS['vd-edit'].submit({ name: '示範水電行二店', contact: '甲', phone: '0900-000-002', skills: ['s01'] }, envFor(b.v, b.ctx, {}), d, null, { reqId: 'R-7' });
  assert.ok(r3.ok); assert.equal(callsOf('engVendorSave').pop().payload.ver, d.vendor.ver);
});
function telLinkOk(s) { return s.includes('href="tel:0900000002"') && s.includes('0900-000-002'); }

await t('V4 報價表單：標題、日期帶星期、金額（只收整數；「38,000」前端轉成 38000；小數與文字擋下）、連到報修單、檔案', async () => {
  fresh();
  const b = await as('admin');
  const a = await mkVendor('示範水電行', ['s01']);
  const id = await mkRepair({});
  await D.stepRepair(id, 1, { to: 'sent', vendor_id: a });
  const html = await formHtml('vd-quote', b.v, b.ctx, { id: a });
  ['name="title"', 'name="on"', 'name="amount"', 'data-name="ref_id"', 'data-name="files"', 'name="note"', 'data-wd="on"'].forEach((x) => assert.ok(html.includes(x), x));
  assert.ok(html.includes('示範竹北店') && html.includes('不連'));
  const def = Forms.FORMS['vd-quote'];
  assert.equal(def.missing({ on: today }, null, { ok: 0 }), '還沒寫報價標題');
  assert.equal(def.missing({ title: 'x', on: today, amount: '12.5' }, null, { ok: 0 }), '金額只能填整數元');
  assert.equal(def.missing({ title: 'x', on: today, amount: '三萬' }, null, { ok: 0 }), '金額只能填整數元');
  assert.equal(def.missing({ title: 'x', on: today, amount: '38,000' }, null, { ok: 0 }), '');
  const d = await D.getVendor(a);
  const r = await def.submit({ title: '壓縮機', on: today, amount: '38,000', ref_id: '' }, envFor(b.v, b.ctx, {}), d, { ids: ['E-DOC-1'] }, { id: () => 'EN-Q-0001', reqId: 'R' });
  assert.ok(r.ok);
  assert.equal(callsOf('engVendorQuoteAdd')[0].payload.amount, 38000, '送出去的是數字');
  const raw = await D.addQuote({ id: nid('EN'), vendor_id: a, on: today, title: 'x', amount: '38,000' });
  assert.equal(raw.code, 'amount_invalid'); assert.equal(raw.error, '金額要填整數元');
  const rv = await D.voidQuote('EN-Q-0001', 1, '');
  assert.equal(rv.code, 'reason_required');
  const html2 = await formHtml('vd-qvoid', b.v, b.ctx, { id: a, q: 'EN-Q-0001' });
  assert.ok(html2.includes('作廢這筆報價') && html2.includes('name="reason"') && html2.includes('38,000'));
});
await t('設定頁：類別改名／停用／新增（只能停用不能刪）、派出幾天提醒（1～60）；只送有改的 key，帶 expected_at；conflict 白話', async () => {
  fresh();
  const b = await as('admin');
  const html = await formHtml('vd-settings', b.v, b.ctx);
  assert.ok(html.includes('name="sk_s01"') && html.includes('data-name="off_s01"') && html.includes('name="sk_new"') && html.includes('name="repair_slow_days"') && html.includes('不能刪掉'));
  const d = await Forms.FORMS['vd-settings'].load(envFor(b.v, b.ctx, {}));
  const base = Forms.FORMS['vd-settings'].initial({}, d);
  assert.equal(base.repair_slow_days, '7'); assert.equal(base['sk_s03'], '冷凍冷藏'); assert.equal(base['off_s03'], '');
  assert.deepEqual(Forms.settingChanges(base, d.v), {});
  assert.equal(Forms.FORMS['vd-settings'].missing(base, d), '還沒有改任何東西');
  assert.equal(Forms.FORMS['vd-settings'].missing(Object.assign({}, base, { repair_slow_days: '99' }), d), '幾天要填 1～60 的整數');
  assert.equal(Forms.FORMS['vd-settings'].missing(Object.assign({}, base, { sk_s01: '' }), d), '類別的名稱不能空白');
  const next = Object.assign({}, base, { repair_slow_days: '5', sk_s02: '冷氣', off_s13: '1', sk_new: '玻璃' });
  const ch = Forms.settingChanges(next, d.v);
  assert.deepEqual(Object.keys(ch).sort(), ['repair_slow_days', 'skills']);
  assert.equal(ch.skills.length, 14); assert.equal(ch.skills[13].code, undefined); assert.equal(ch.skills[1].name, '冷氣'); assert.equal(ch.skills[12].off, true);
  const r = await Forms.FORMS['vd-settings'].submit(next, envFor(b.v, b.ctx, {}), d);
  assert.ok(r.ok);
  assert.equal(callsOf('engExtSettingSave').length, 2);
  assert.equal(callsOf('engExtSettingSave')[0].payload.expected_at, 'v1');
  assert.equal(fake.S.skills.length, 14, '新類別由後端給代號');
  assert.equal(fake.S.settings.repair_slow_days, '5');
  const stale = await Forms.FORMS['vd-settings'].submit(Object.assign({}, base, { repair_slow_days: '6' }), envFor(b.v, b.ctx, {}), d);
  assert.equal(stale.ok, false); assert.equal(stale.conflict, true); assert.equal(stale.error, '剛被別人改過，已更新成最新的');
  Api.forget();
  const bad = await Api.saveSetting('repair_slow_days', '0', '');
  assert.ok(!bad.ok && bad.field === 'value', '真後端說 field 是 value（不是畫面上輸入框的名字）');
  assert.equal(Forms.settingErrField('repair_slow_days', bad), 'repair_slow_days', '畫面把它對到天數那一格');
  assert.equal(Forms.settingErrField('skills', { field: 'value' }), '', '類別清單指不出是哪一格 → 一般訊息');
});
await t('廠商統計（後端算）＝規格 A1／A2／A4：4、0、8 天 → 派工 3 次、平均 4.0；V1 顯示「派工 3 次・平均 4.0 天」', async () => {
  fresh();
  const b = await as('admin');
  const a = await mkVendor('示範水電行', []);
  for (const [sent, check] of [['2026-12-01', '2026-12-05'], ['2026-12-01', '2026-12-01'], ['2026-12-01', '2026-12-09']]) {
    const id = await mkRepair({ reported_on: '2026-11-30' });
    await D.stepRepair(id, 1, { to: 'sent', on: sent, vendor_id: a });
    const g = await D.getRepair(id);
    await D.stepRepair(id, g.repair.ver, { to: 'check', on: check });
    await D.stepRepair(id, g.repair.ver + 1, { to: 'closed', on: check });
  }
  const html = S.vendorsPage(b.v, await D.listVendors({ include_off: true }), {});
  assert.ok(html.includes('派工 3 次・平均 4.0 天'));
});
await t('停用／恢復使用：停用的廠商派工挑不到（後端 vendor_off）、舊單照樣顯示；恢復使用後又出現', async () => {
  fresh();
  const b = await as('admin');
  const a = await mkVendor('示範水電行', ['s03']);
  const id = await mkRepair({});
  const list = async () => (await Forms.FORMS['rp-dispatch'].load(envFor(b.v, b.ctx, { id }))).vendors.map((x) => x.id);
  assert.deepEqual(await list(), [a]);
  let vd = await D.getVendor(a);
  assert.ok((await D.offVendor(a, vd.vendor.ver, true, '搬走了')).ok);
  assert.deepEqual(await list(), []);
  assert.equal((await D.stepRepair(id, 1, { to: 'sent', vendor_id: a })).code, 'vendor_off');
  vd = await D.getVendor(a);
  assert.equal(vd.vendor.offReason, '搬走了');
  assert.ok((await D.offVendor(a, vd.vendor.ver, false)).ok);
  assert.deepEqual(await list(), [a]);
});

/* ═══════════════════════ 連點只送一次、req_id、草稿 ═══════════════════════ */

await t('連點只送一次：表單的 guard（送出中再按回 busy、不會再呼叫）', async () => {
  const g = Forms.guard();
  let n = 0;
  const slow = () => new Promise((res) => { n += 1; setTimeout(() => res({ ok: true }), 20); });
  const rs = await Promise.all([g.run(slow), g.run(slow), g.run(slow)]);
  assert.equal(n, 1, '三次點擊只送一次');
  assert.deepEqual(rs.map((r) => !!r.busy), [false, true, true]);
  assert.equal(g.busy, false, '送完可以再按');
  assert.equal((await g.run(async () => ({ ok: true }))).ok, true);
  const down = await g.run(async () => { throw new Error('boom'); });
  assert.equal(down.network, true); assert.equal(g.busy, false, '丟錯也會放開');
});
await t('連點只送一次：頁面上的動作（env.run，停用廠商等）同一個動作送出中只送一次，且停用按鈕、改字', async () => {
  fresh();
  const b = await as('admin');
  const a = await mkVendor('示範水電行', []);
  const reqs = {};
  let toasts = [];
  const env = Host.makeEnv({ ctx: Object.assign(b.ctx, { ui: { toast: (t) => toasts.push(t), confirm: async () => true } }), params: {}, st: {}, reqs, nav() {}, rerender() {}, reboot() {} }, b.v);
  const btn = { disabled: false, textContent: '停用這家', isConnected: true };
  const vd = await D.getVendor(a);
  extra.calls.length = 0; extra.delay = 20;
  const go = () => env.run(`vd-off:${a}`, (reqId) => D.offVendor(a, vd.vendor.ver, true, '', reqId), '已停用', btn);
  const p1 = go();
  assert.equal(btn.disabled, true); assert.equal(btn.textContent, '處理中…');
  const [r1, r2, r3] = await Promise.all([p1, go(), go()]);
  assert.equal(callsOf('engVendorOff').length, 1, '連點三次只送一次');
  assert.ok(r1.ok && r2.busy && r3.busy);
  assert.equal(btn.disabled, false); assert.equal(btn.textContent, '停用這家');
  assert.deepEqual(toasts, ['已停用']);
  extra.delay = 0;
});
await t('req_id：同一次按下＝同一個（斷線重按用同一個，後端只改一次）；後端明確說不行才換新的', async () => {
  fresh();
  const b = await as('admin');
  const vid = await mkVendor('示範水電行', []);
  const id = await mkRepair({});
  const g = await D.getRepair(id);
  extra.netDown = true;
  const r1 = await D.stepRepair(id, g.repair.ver, { to: 'sent', vendor_id: vid }, 'R-SAME');
  assert.equal(r1.network, true); assert.ok(/你打的字都還在/.test(r1.error));
  extra.netDown = false;
  const r2 = await D.stepRepair(id, g.repair.ver, { to: 'sent', vendor_id: vid }, 'R-SAME');
  assert.ok(r2.ok);
  const r3 = await D.stepRepair(id, g.repair.ver, { to: 'sent', vendor_id: vid }, 'R-SAME');
  assert.ok(r3.ok, '同 req_id 重送回現況，不會多派一次');
  assert.equal(fake.S.events.filter((e) => e.type === 'repair_step' && e.to_state === 'sent').length, 1);
  assert.deepEqual(callsOf('engRepairStep').map((c) => c.payload.req_id), ['R-SAME', 'R-SAME', 'R-SAME']);
  const w = await Api.write('engRepairNote', { id: nid('EN'), repair_id: id, text: '自動帶 req_id' });
  assert.ok(callsOf('engRepairNote')[0].payload.req_id.startsWith('R-'), 'write() 沒給就自動帶');
  assert.ok(w.ok);
  assert.ok(b);
});
await t('試跑模式：寫入被平台攔下 → 回 dryrun（畫面講「試跑模式：這次沒有真的存下去」），eng_repairs 列數不變；讀取正常', async () => {
  fresh();
  const b = await as('admin');
  extra.dryrun = true;
  const r = await D.createRepair({ id: nid('ER'), site: 'U:demo-zb', title: 'x', reported_on: today, photos: [PHOTO(1)] });
  assert.equal(r.ok, false); assert.equal(r.dryrun, true); assert.equal(r.error, '試跑模式：這次沒有真的存下去');
  assert.equal(fake.S.repairs.length, 0);
  assert.ok((await D.listRepairs('open')) !== null, '讀取照常');
  extra.dryrun = false;
  assert.ok(b);
});

/* ═══════════════════════ 上線準備（管） ═══════════════════════ */

await t('上線準備：測試階段兩步、清掉才能上線；上線後只留「已於 M/D 開始正式使用」＋工程部同仁看得到', async () => {
  fresh();
  const b = await as('admin');
  const html = Launch.panel(b.v, {}, 'repair');
  assert.ok(html.includes('第一步　清除測試資料') && html.includes('第二步　開始正式使用') && html.includes('live-purge') && html.includes('live-go'));
  assert.ok(html.includes('輸入「清除測試資料」') && html.includes('輸入「開始正式使用」'));
  assert.ok(Launch.testBanner(b.v).includes('測試中'));
  await mkRepair({});
  const r1 = await Api.goLive('repair', '開始正式使用');
  assert.equal(r1.code, 'test_rows_left'); assert.ok(r1.data.tables.eng_repairs >= 1);
  assert.ok(Launch.countsText('repair', r1.data.tables).includes('報修單 1 筆'));
  const p = await Api.purge('repair', '清除測試資料');
  assert.ok(p.ok && p.data.purged.eng_repairs === 1);
  const back = await Api.undoPurge('repair', p.data.batch);
  assert.ok(back.ok && back.data.restored.eng_repairs === 1);
  await Api.purge('repair', '清除測試資料');
  const r2 = await Api.goLive('repair', '開始正式使用');
  assert.ok(r2.ok && r2.data.liveAt === today);
  assert.equal((await Api.purge('repair', '清除測試資料')).code, 'already_live');
  const b2 = await as('admin');
  const done = Launch.panel(b2.v, {}, 'repair');
  assert.ok(done.includes('已於 1/12 開始正式使用') && done.includes('工程部同仁現在看得到、也能用這個功能') && !done.includes('通知資訊部') && !done.includes('live-purge') && !done.includes('live-go'));
  assert.equal(Launch.testBanner(b2.v), '');
  assert.equal(Launch.panel(Object.assign({}, b2.v, { isAdmin: false }), {}, 'repair'), '');
});
await t('R-04／R-06：試用期建的 test＝TRUE；正式後新建的 test＝FALSE（就算第一批 live 早已是 TRUE）', async () => {
  fresh();
  await as('admin');
  await mkRepair({});
  assert.equal(fake.S.repairs[0].test, true);
  await Api.purge('repair', '清除測試資料');
  await Api.goLive('repair', '開始正式使用');
  await as('admin');
  await mkRepair({ title: '正式的' });
  assert.equal(fake.S.repairs[1].test, false);
  const b = await as('eng1');
  assert.equal(b.ok, true, '開放後工程部同仁進得去');
});

/* ═══════════════════════ 跳脫 ═══════════════════════ */

await t('跳脫：店名、狀況、說明、誰報的、處理紀錄、退回原因、廠商名、聯絡人、電話、備註、報價標題在每個畫面都不會變成標籤', async () => {
  fresh({ sites: [{ site: 'U:x', name: `店${XSS}`, brand: `品牌${XSS}`, kind: 'store' }, { site: 'P:x2', name: `專案${XSS}`, brand: '', kind: 'project' }] });
  const b = await as('admin');
  const vid = await D.saveVendor({ id: nid('EW'), name: `廠商${XSS}`, contact: `人${XSS}`, phone: `09${XSS}`, skills: ['s01'], note: `備註${XSS}` });
  assert.ok(vid.ok);
  const id = await mkRepair({ site: 'U:x', title: `狀況${XSS}`, detail: `說明${XSS}`, reporter: `報${XSS}` });
  await D.stepRepair(id, 1, { to: 'sent', vendor_id: vid.id });
  await D.noteRepair({ id: nid('EN'), repair_id: id, text: `紀錄${XSS}` });
  let g = await D.getRepair(id);
  await D.backRepair(id, g.repair.ver, `原因${XSS}`);
  await D.addQuote({ id: nid('EN'), vendor_id: vid.id, on: today, title: `報價${XSS}`, amount: 1 });
  g = await D.getRepair(id);
  const d = await D.listRepairs('open');
  const vlist = await D.listVendors({ include_off: true });
  const vget = await D.getVendor(vid.id);
  const pages = [
    S.listPage(b.v, d, { filter: 'open', sub: '', q: '' }), S.detailPage(b.v, g), S.vendorsPage(b.v, vlist, {}), S.vendorPage(b.v, vget), S.ticketList(d.rows, { q: XSS }, 'open'),
    await formHtml('rp-new', b.v, b.ctx), await formHtml('rp-edit', b.v, b.ctx, { id }), await formHtml('rp-dispatch', b.v, b.ctx, { id }),
    await formHtml('rp-note', b.v, b.ctx, { id }), await formHtml('rp-void', b.v, b.ctx, { id }), await formHtml('vd-edit', b.v, b.ctx, { id: vid.id }),
    await formHtml('vd-quote', b.v, b.ctx, { id: vid.id }), Pick.sitePick(b.v.sites, 'U:x'), Pick.vendorPick(vlist.rows, vid.id), S.vendorList(vlist.rows, { q: XSS })
  ];
  pages.forEach((html, i) => {
    assert.ok(!html.includes('<img src=x'), `畫面 ${i} 有未跳脫的標籤`);
    assert.ok(!/onerror=alert/.test(html.replace(/&lt;img src=x onerror=alert\(1\)&gt;/g, '')), `畫面 ${i} 有 onerror`);
  });
  assert.ok(pages[1].includes('&lt;img src=x onerror=alert(1)&gt;&quot;&#39;&amp;'), '詳情頁的字是跳脫後的樣子');
  assert.ok(pages[3].includes('09&lt;img'), '電話也跳脫');
  assert.ok(S.stateTag({ state: 'x', stateName: XSS }).includes('&lt;img'));
});

/* ═══════════════════════ 做工標準：CSS 與表單骨架 ═══════════════════════ */

await t('做工標準（CSS）：字級全乘 --fz 且 ≥13；可點的格子 ≥44；有 :active；:hover 包在 @media (hover:hover)；手機斷點 860', () => {
  const css = EXT_STYLE.replace(/@media print\{[\s\S]*?\n\}\n/, '');
  assert.ok(!/font-size:\s*\d+(\.\d+)?px/.test(css), '有沒乘 --fz 的寫死字級');
  for (const m of css.matchAll(/font-size:calc\((\d+(?:\.\d+)?)px \* var\(--fz\)\)/g)) assert.ok(Number(m[1]) >= 13, `字級 ${m[1]}px 小於 13`);
  assert.ok(/\.eng-tel\{[^}]*min-height:44px/.test(css) && /\.eng-pickg \.eng-chip\{[^}]*min-height:48px/.test(css));
  assert.ok(/\.eng-pickg \.eng-chip:active/.test(css));
  const hovers = css.split('\n').filter((l) => /:hover/.test(l) && !/^@media/.test(l));
  hovers.forEach((l) => assert.ok(/^\s+\.eng-/.test(l)));
  assert.ok(/@media \(hover:hover\)\{[\s\S]*?:hover/.test(css), ':hover 在 hover:hover 裡面');
  assert.ok(/grid-template-columns:minmax\(0,1fr\)/.test(css) && /@media \(min-width:861px\)\{[\s\S]*?repeat\(3/.test(css), '選店格子：手機一列一個、電腦一列三個');
  assert.ok(/overflow-wrap:anywhere/.test(css));
  assert.ok(/@media print/.test(EXT_STYLE) && /visibility:hidden/.test(EXT_STYLE), '列印版 CSS（第三批用）在');
});
await t('做工標準（HTML）：每一頁的存檔列在底部、每個輸入框有標籤、按鈕都有 data-act、沒有彈出框', async () => {
  fresh();
  const b = await as('admin');
  const a = await mkVendor('示範水電行', ['s03']);
  const id = await mkRepair({});
  for (const [name, p] of [['rp-new', {}], ['rp-edit', { id }], ['rp-dispatch', { id }], ['rp-note', { id }], ['rp-void', { id }], ['vd-new', {}], ['vd-edit', { id: a }], ['vd-quote', { id: a }], ['vd-settings', {}]]) {
    const html = await formHtml(name, b.v, b.ctx, p);
    assert.ok(html.includes('eng-foot') && html.includes('data-act="form-ok"'), `${name} 沒有底部存檔列`);
    assert.ok(html.includes('data-act="form-discard"'), `${name} 沒有放棄`);
    assert.ok(/data-act="back"/.test(html), `${name} 沒有返回列`);
    assert.ok(!/<dialog|role="dialog"|alert\(/.test(html), `${name} 有彈出框`);
    for (const m of html.matchAll(/<(?:input|textarea|select)\b[^>]*?\bid="([^"]+)"[^>]*>/g)) assert.ok(html.includes(`for="${m[1]}"`) || /aria-label=/.test(m[0]), `${name}：${m[1]} 沒有 label`);
  }
});
await t('檔案上傳（報修建單可附照片或影片；2D 包）：上傳框是 media 種類（照片或 mp4／mov 影片，最多 3 支）；報修表單不收 PDF；報價單照舊', async () => {
  fresh();
  const b = await as('admin');
  const html = await formHtml('rp-new', b.v, b.ctx);
  assert.ok(/data-name="photos" data-kind="media"/.test(html));
  const q = await formHtml('vd-quote', b.v, b.ctx, { id: await mkVendor('示範水電行', []) });
  assert.ok(/data-name="files" data-kind="doc"/.test(q), '報價單照片或 PDF 都可以');
});
await t('draft 草稿：每張表單的草稿鍵跟使用者、表單、單號有關（換頁再回來字還在，不同單不串）', async () => {
  const src = fs.readFileSync('modules/eng-repair/forms.js', 'utf8');
  assert.ok(/Draft\.save\(key, \{ values: vals\(\), uploads: Up\.snapshot\(box\) \}\)/.test(src) && /Draft\.load\(key\)/.test(src) && /Draft\.clear\(key\)/.test(src));
  assert.ok(/\['rp', p\.form, u, p\.id \|\| '', p\.to \|\| '', p\.q \|\| ''\]/.test(src));
});
await t('範圍：沒有動第一批共用檔、沒有真名真電話進程式', () => {
  const sh = ['shell.js', 'forms.js', 'store.js', 'files.js', 'launch.js', 'style.js', 'ui.js'];
  sh.forEach((f) => assert.ok(fs.existsSync(`modules/eng-shared/${f}`)));
  const files = ['modules/eng-repair/index.js', 'modules/eng-repair/screens.js', 'modules/eng-repair/forms.js', 'modules/eng-repair/data.js', 'modules/eng-shared/ext-api.js', 'modules/eng-shared/ext-pick.js', 'modules/eng-shared/ext-launch.js', 'test/e2e/eng_ext_backend.mjs'];
  files.forEach((f) => assert.ok(!/09\d{8}/.test(fs.readFileSync(f, 'utf8')), `${f} 有手機號碼樣式`));
});

/* ═══════════════════════ 2F：F3 錯誤標在欄位上、F4 類別沒廠商改列全部、F5 小修 ═══════════════════════ */

installDocument();
/** 畫出一張表單的 HTML，解析成迷你 DOM，回 { box, def }（box 是 .eng-fbody，forms.js 的 box） */
async function formBox(name, b, params) {
  const html = await formHtml(name, b.v, b.ctx, params);
  const root = parse(html);
  return { box: root.querySelector('.eng-fbody'), def: Forms.FORMS[name], root };
}
const errsIn = (box) => box.querySelectorAll('.eng-field.is-err');

await t('F3 後端每個 field 名都對得到表單上的那一格：紅框 class＋欄位下一行白話＋捲到那一格', async () => {
  fresh();
  const b = await as('admin');
  const vid = await mkVendor('示範水電行', ['s03']);
  const wait = await mkRepair({});
  const sentId = await mkRepair({ title: '排風扇很吵' });
  await D.stepRepair(sentId, (await D.getRepair(sentId)).repair.ver, { to: 'sent', vendor_id: vid });
  // [欄位名, 表單名, 參數]：後端 payload 的欄位名（規格 5.1）與它出現的表單
  const MAP = [
    ['site', 'rp-new', {}], ['title', 'rp-new', {}], ['detail', 'rp-new', {}], ['skill', 'rp-new', {}], ['urgent', 'rp-new', {}], ['reported_on', 'rp-new', {}], ['reporter', 'rp-new', {}], ['photos', 'rp-new', {}],
    ['vendor_id', 'rp-dispatch', { id: wait }], ['on', 'rp-dispatch', { id: wait }], ['to', 'rp-dispatch', { id: wait }],
    ['reason', 'rp-back', { id: sentId }], ['text', 'rp-note', { id: sentId }],
    ['name', 'vd-new', {}], ['contact', 'vd-new', {}], ['phone', 'vd-new', {}], ['skills', 'vd-new', {}], ['note', 'vd-new', {}],
    ['amount', 'vd-quote', { id: vid }], ['ref_id', 'vd-quote', { id: vid }], ['files', 'vd-quote', { id: vid }], ['title', 'vd-quote', { id: vid }], ['on', 'vd-quote', { id: vid }], ['note', 'vd-quote', { id: vid }],
    ['reason', 'rp-void', { id: sentId }], ['reason', 'vd-qvoid', null]
  ];
  let n = 0;
  for (const [field, form, params] of MAP) {
    if (params === null) continue;   // vd-qvoid 要先有報價，下面單獨測
    const { box, def } = await formBox(form, b, params);
    // 模擬後端回錯：{ ok:false, code:'bad_request', field, error:'白話' }，走跟送出失敗一樣的挑欄位（errorField）＋標欄位（reportError）
    const msg = `（${form}）${field} 不對`;
    const shown = Forms.reportError(box, def, Forms.errorField({ ok: false, code: 'bad_request', field, error: msg }), msg);
    assert.equal(shown, true, `${form} 的 ${field}：找不到欄位`);
    const hit = errsIn(box);
    assert.equal(hit.length, 1, `${form} 的 ${field}：要剛好一個欄位紅框`);
    const p = hit[0].querySelector('.eng-field-e');
    assert.ok(p && p.textContent === msg && p.getAttribute('role') === 'alert', `${form} 的 ${field}：欄位下要有那句白話`);
    assert.ok(hit[0].querySelector(`[name="${field}"], .eng-chips[data-name="${field}"], .eng-up[data-name="${field}"]`), `${form} 的 ${field}：紅框的那一格要真的是這個欄位`);
    assert.equal(hit[0].scrolled, true, `${form} 的 ${field}：要捲到那一格`);
    // 再標一次別的欄位：前一個紅框要清掉（不累積）
    Forms.reportError(box, def, 'zzz_none', 'x');
    assert.equal(errsIn(box).length, 0, '標到沒有的欄位 → 舊的紅框清掉');
    n += 1;
  }
  assert.ok(n >= 24, `共驗了 ${n} 個欄位`);
  // 輸入框（有 name）要被聚焦；膠囊與上傳區沒有游標可放，只捲過去
  const t = await formBox('rp-new', b, {});
  Forms.reportError(t.box, t.def, 'title', 'x');
  assert.equal(t.box.querySelector('[name="title"]').focused, true, '輸入框要放游標');
  // 沒有 field 但有錯誤碼：ext-api 依碼猜（need_photo→photos、need_vendor→vendor_id、dup_name→name、reason_required→reason…），同一條路
  const g = Api.CODE_FIELD;
  for (const [code, form, params, el] of [['need_photo', 'rp-new', {}, 'photos'], ['need_vendor', 'rp-dispatch', { id: wait }, 'vendor_id'], ['vendor_off', 'rp-dispatch', { id: wait }, 'vendor_id'], ['dup_name', 'vd-new', {}, 'name'],
    ['reason_required', 'rp-back', { id: sentId }, 'reason'], ['amount_invalid', 'vd-quote', { id: vid }, 'amount'], ['bad_amount', 'vd-quote', { id: vid }, 'amount'], ['file_invalid', 'rp-new', {}, 'photos']]) {
    assert.equal(g[code], el, `CODE_FIELD.${code}`);
    const { box, def } = await formBox(form, b, params);
    assert.equal(Forms.reportError(box, def, Forms.errorField({ code, guess: g[code] }), '白話'), true, `${code} → ${el}`);
    assert.equal(errsIn(box).length, 1, code);
  }
  // 後端寫的 field 優先於猜的
  assert.equal(Forms.errorField({ field: 'on', guess: 'photos' }), 'on');
  assert.equal(Forms.errorField({ code: 'x' }), '');
});
await t('F3 設定存檔：後端說 field 是 value → 對到「幾天要提醒」那一格；類別清單（一個清單對好幾格）與別的 field 顯示一般訊息', async () => {
  fresh();
  const b = await as('admin');
  assert.equal(Forms.settingErrField('repair_slow_days', { field: 'value' }), 'repair_slow_days');
  assert.equal(Forms.settingErrField('repair_slow_days', { code: 'bad_request' }), 'repair_slow_days');
  assert.equal(Forms.settingErrField('skills', { field: 'value' }), '');
  assert.equal(Forms.settingErrField('skills', { field: 'key' }), '');
  const { box, def } = await formBox('vd-settings', b, {});
  assert.equal(Forms.reportError(box, def, Forms.settingErrField('repair_slow_days', { field: 'value' }), '幾天要填 1～60'), true);
  assert.equal(errsIn(box).length, 1);
  assert.ok(errsIn(box)[0].querySelector('[name="repair_slow_days"]'));
  assert.equal(Forms.reportError(box, def, Forms.settingErrField('skills', { field: 'value' }), '類別有問題'), false, '類別清單：對不到單一格 → 一般訊息（回 false）');
  assert.equal(errsIn(box).length, 0);
});
await t('F3 對不到欄位的錯誤回 false（只顯示一般訊息）：這張表單沒有那一格、沒給欄位、亂寫的欄位', async () => {
  fresh();
  const b = await as('admin');
  const vid = await mkVendor('示範水電行', ['s03']);
  const id = await mkRepair({});
  await D.stepRepair(id, 1, { to: 'sent', vendor_id: vid });
  const step = await formBox('rp-step', b, { id, to: 'doing' });
  assert.equal(Forms.reportError(step.box, step.def, 'to', '只能往後換站'), false, 'rp-step 的 to 是網址參數，沒有那一格');
  assert.equal(Forms.reportError(step.box, step.def, 'vendor_id', '已派給廠商'), false);
  const edit = await formBox('rp-edit', b, { id });
  assert.equal(Forms.reportError(edit.box, edit.def, 'site', '已派廠商，不能改店'), false, '派了廠商的修改表單沒有選店那一格');
  assert.equal(Forms.reportError(edit.box, edit.def, 'photos', 'x'), false, '修改表單不收照片');
  for (const f of ['', undefined, null, 'no_such_field', 'key']) assert.equal(Forms.reportError(step.box, step.def, f, 'x'), false, `欄位 ${String(f)}`);
  assert.equal(errsIn(step.box).length + errsIn(edit.box).length, 0, '對不到的不會亂標紅框');
});
await t('F3 前端自己的必填檢查也走同一條路：每張表單缺什麼 → missingAt 指出那一格 → 紅框＋欄位下白話', async () => {
  fresh();
  const b = await as('admin');
  const vid = await mkVendor('示範水電行', ['s03']);
  const id = await mkRepair({});
  const sentId = await mkRepair({ title: '排風扇很吵' });
  await D.stepRepair(sentId, (await D.getRepair(sentId)).repair.ver, { to: 'sent', vendor_id: vid });
  const env = { v: b.v };
  const rn = Forms.FORMS['rp-new'];
  const full = { site: 'U:demo-zb', title: '冷藏櫃不冷', reported_on: today };
  // 每一句缺什麼，都附帶指出欄位（missing 的字一個都沒改）
  const cases = [
    ['rp-new', {}, rn.missing({}, {}, { ok: 0 }, null, env), rn.missingAt({}, {}, { ok: 0 }, null, env), '還沒選是哪一家店', 'site'],
    ['rp-new', {}, rn.missing({ site: 's' }, {}, { ok: 0 }, null, env), rn.missingAt({ site: 's' }, {}, { ok: 0 }, null, env), '還沒寫狀況', 'title'],
    ['rp-new', {}, rn.missing({ site: 's', title: 't' }, {}, { ok: 0 }, null, env), rn.missingAt({ site: 's', title: 't' }, {}, { ok: 0 }, null, env), '還沒選門市報修日', 'reported_on'],
    ['rp-new', {}, rn.missing(Object.assign({}, full, { reported_on: '2027-02-01' }), {}, { ok: 1 }, null, env), rn.missingAt(Object.assign({}, full, { reported_on: '2027-02-01' }), {}, { ok: 1 }, null, env), '門市報修日不能晚於今天', 'reported_on'],
    ['rp-new', {}, rn.missing(full, {}, { ok: 0 }, null, env), rn.missingAt(full, {}, { ok: 0 }, null, env), '還沒附照片（至少 1 張）', 'photos'],
    ['rp-dispatch', { id }, Forms.FORMS['rp-dispatch'].missing({ on: today }, null), Forms.FORMS['rp-dispatch'].missingAt({ on: today }, null), '還沒挑廠商', 'vendor_id'],
    ['rp-dispatch', { id }, Forms.FORMS['rp-dispatch'].missing({ vendor_id: 'x', on: '' }, null), Forms.FORMS['rp-dispatch'].missingAt({ vendor_id: 'x', on: '' }, null), '還沒選派工日', 'on'],
    ['rp-back', { id: sentId }, Forms.FORMS['rp-back'].missing({}), Forms.FORMS['rp-back'].missingAt({}), '還沒寫退回的原因', 'reason'],
    ['rp-void', { id: sentId }, Forms.FORMS['rp-void'].missing({}), Forms.FORMS['rp-void'].missingAt({}), '還沒寫作廢的原因', 'reason'],
    ['rp-note', { id: sentId }, Forms.FORMS['rp-note'].missing({}, null, { ok: 0 }), Forms.FORMS['rp-note'].missingAt({}, null, { ok: 0 }), '要寫一句話，或附一張照片', 'text'],
    ['vd-new', {}, Forms.FORMS['vd-new'].missing({}), Forms.FORMS['vd-new'].missingAt({}), '還沒寫廠商名稱', 'name'],
    ['vd-quote', { id: vid }, Forms.FORMS['vd-quote'].missing({}, null, { ok: 0 }), Forms.FORMS['vd-quote'].missingAt({}, null, { ok: 0 }), '還沒寫報價標題', 'title'],
    ['vd-quote', { id: vid }, Forms.FORMS['vd-quote'].missing({ title: 't', on: '' }, null, { ok: 0 }), Forms.FORMS['vd-quote'].missingAt({ title: 't', on: '' }, null, { ok: 0 }), '還沒選報價日', 'on'],
    ['vd-quote', { id: vid }, Forms.FORMS['vd-quote'].missing({ title: 't', on: today, amount: '3.5' }, null, { ok: 0 }), Forms.FORMS['vd-quote'].missingAt({ title: 't', on: today, amount: '3.5' }, null, { ok: 0 }), '金額只能填整數元', 'amount'],
    ['vd-quote', { id: vid }, Forms.FORMS['vd-quote'].missing({ title: 't', on: today }, null, { ok: 6 }), Forms.FORMS['vd-quote'].missingAt({ title: 't', on: today }, null, { ok: 6 }), '報價單檔案最多 5 個', 'files']
  ];
  for (const [form, params, msg, at, wantMsg, wantAt] of cases) {
    assert.equal(msg, wantMsg, `${form} 的白話字不能變`);
    assert.equal(at, wantAt, `${form}「${wantMsg}」要指到 ${wantAt}`);
    const { box, def } = await formBox(form, b, params);
    assert.equal(Forms.reportError(box, def, at, msg), true, `${form}「${wantMsg}」：標得到欄位`);
    const hit = errsIn(box);
    assert.equal(hit.length, 1);
    assert.equal(hit[0].querySelector('.eng-field-e').textContent, wantMsg);
  }
  // 設定頁：類別名稱空白 → 那一格（sk_<code>）；天數不對 → repair_slow_days；沒改東西 → 沒有欄位（一般訊息）
  const st = await formBox('vd-settings', b, {});
  const dv = await Forms.FORMS['vd-settings'].load(envFor(b.v, b.ctx, {}));
  const base = Forms.FORMS['vd-settings'].initial({}, dv);
  const first = dv.v.skills[0].code;
  assert.equal(Forms.FORMS['vd-settings'].missingAt(Object.assign({}, base, { ['sk_' + first]: '' }), dv), 'sk_' + first);
  assert.equal(Forms.FORMS['vd-settings'].missingAt(Object.assign({}, base, { repair_slow_days: '99' }), dv), 'repair_slow_days');
  assert.equal(Forms.FORMS['vd-settings'].missing(base, dv), '還沒有改任何東西');
  assert.equal(Forms.FORMS['vd-settings'].missingAt(base, dv), '', '沒改東西沒有對應的格子 → 只講一般訊息');
  assert.equal(Forms.reportError(st.box, st.def, 'sk_' + first, '類別的名稱不能空白'), true);
  const ed = await Forms.FORMS['rp-edit'].load(envFor(b.v, b.ctx, { id }));
  assert.equal(Forms.FORMS['rp-edit'].missingAt({ title: '' }, ed), 'title');
  assert.equal(Forms.FORMS['rp-edit'].missingAt(Object.assign({ site: 'U:demo-zb', title: '冷藏櫃不冷', detail: '', skill: 's03', urgent: '', reported_on: '2027-01-10', reporter: '' }), ed), '', '沒改東西＝一般訊息');
  // 送出前的檢查真的走這條路（attempt 裡呼叫 reportError，不是只 say 一句）
  const src = fs.readFileSync('modules/eng-repair/forms.js', 'utf8');
  assert.ok(/def\.missingAt\(/.test(src) && /reportError\(box, def, at, m\)/.test(src) && /reportError\(box, def, field, r\.error\)/.test(src), '必填檢查與後端錯誤共用 reportError');
});
await t('F3 作廢報價表單（vd-qvoid）：reason 紅框', async () => {
  fresh();
  const b = await as('admin');
  const vid = await mkVendor('示範水電行', []);
  const q = await D.addQuote({ id: nid('EN'), vendor_id: vid, on: today, title: '更換壓縮機', amount: 38000, files: [], ref_id: '', note: '' });
  assert.ok(q.ok, JSON.stringify(q));
  const { box, def } = await formBox('vd-qvoid', b, { id: vid, q: q.id });
  assert.equal(def.missingAt({}), 'reason');
  assert.equal(Forms.reportError(box, def, 'reason', def.missing({})), true);
  assert.equal(errsIn(box).length, 1);
});

await t('F4 派工頁：這個類別沒有任何廠商 → 自動改列全部，清單上方一行灰字說明；有符合的照舊只留符合的', async () => {
  fresh();
  const b = await as('admin');
  const water = await mkVendor('示範水電行', ['s01']);
  const cold = await mkVendor('示範冷凍行', ['s03']);
  const none = await mkRepair({ skill: 's05' });        // 瓦斯：沒有任何瓦斯廠商
  const some = await mkRepair({ title: '冷藏櫃不冷', skill: 's03' });
  // 畫面 HTML：灰字那一行在清單上方、預設藏著；舊的「還沒有這個類別的廠商」不見了
  const html = await formHtml('rp-dispatch', b.v, b.ctx, { id: none });
  assert.ok(html.includes('data-vfall hidden') && html.includes(Pick.VFALL_TEXT) && Pick.VFALL_TEXT === '這個類別還沒有廠商，先列出全部');
  assert.ok(html.indexOf('data-vfall') < html.indexOf('data-name="vendor_id"'), '灰字在廠商清單上方');
  assert.ok(!html.includes('還沒有這個類別的廠商'));
  // 接上篩選之後（迷你 DOM 跑真的 applyPick）
  const run = async (repairId, pickCode) => {
    const { box } = await formBox('rp-dispatch', b, { id: repairId });
    if (pickCode !== undefined) {   // 換成別的類別膠囊
      box.querySelectorAll('.eng-chips[data-name="vskill"] .eng-chip').forEach((c) => c.classList.remove('is-on'));
      const target = box.querySelector(`.eng-chips[data-name="vskill"] .eng-chip[data-v="${pickCode}"]`);
      target.classList.add('is-on');
    } else {   // 預設＝報修類別（initial 的 vskill）
      const want = repairId === none ? 's05' : 's03';
      box.querySelectorAll('.eng-chips[data-name="vskill"] .eng-chip').forEach((c) => c.classList.toggle('is-on', c.getAttribute('data-v') === want));
    }
    Pick.applyPick(box);
    const cells = box.querySelectorAll('.eng-pickg[data-pick="vendor"] .eng-chip');
    return { shown: cells.filter((c) => !c.hidden).map((c) => c.getAttribute('data-v')), note: box.querySelector('p[data-vfall]') };
  };
  const a = await run(none);
  assert.deepEqual(a.shown.sort(), [cold, water].sort(), '瓦斯沒有廠商 → 列出全部');
  assert.equal(a.note.hidden, false, '灰字打開');
  assert.equal(a.note.textContent, '這個類別還沒有廠商，先列出全部');
  const c = await run(some);
  assert.deepEqual(c.shown, [cold], '冷凍有廠商 → 只留符合的');
  assert.equal(c.note.hidden, true, '有符合的 → 灰字不出現');
  const d = await run(some, '');
  assert.deepEqual(d.shown.sort(), [cold, water].sort(), '選「全部類別」→ 全部');
  assert.equal(d.note.hidden, true);
  const e = await run(some, 's01');
  assert.deepEqual(e.shown, [water], '點水電 → 只留水電');
  const f = await run(some, 's05');
  assert.equal(f.shown.length, 2, '手動點到沒有廠商的類別也一樣改列全部');
  assert.equal(f.note.hidden, false);
  // 廠商一家都沒有：維持原本的「還沒有廠商」引導（不是這條灰字）
  fresh();
  const b2 = await as('admin');
  const id2 = await mkRepair({ skill: 's05' });
  const h2 = await formHtml('rp-dispatch', b2.v, b2.ctx, { id: id2 });
  assert.ok(h2.includes('還沒有廠商') && h2.includes('去新增廠商') && !h2.includes('data-vfall'));
});

await t('F5 ① 處理紀錄空狀態那行字有內距（style.js 的「p 一律 padding:0」壓掉了 .eng-none，這裡用更高優先序補回）', () => {
  assert.ok(/\.eng-root p\.eng-none\{padding:\d+px 16px\}/.test(EXT_STYLE), 'ext-style 補了 .eng-root p.eng-none 的內距');
  const html = S.timelineHtml([]);
  assert.ok(html.includes('class="eng-none"') && html.includes('還沒有處理紀錄'));
  const sty = fs.readFileSync('modules/eng-shared/style.js', 'utf8');
  assert.ok(/:is\(h2,h3,p,ol,ul\)\{margin:0;padding:0\}/.test(sty), '根因：第一批 style.js 這條會把 p 的內距清掉（那一檔不改）');
});
await t('F5 ② 底部提示條：換頁時上一頁就陪過的清掉、剛發的留給這一頁；提示條在時頁面底部多留空間', () => {
  const doc = new El('#root');
  const stack = doc.appendChild(new El('div'));
  stack.className = 'toast-stack';
  const mk = (txt) => { const el = new El('div'); el.className = 'toast toast-ok'; el.textContent = txt; stack.appendChild(el); return el; };
  const t1 = mk('報修單建好了');
  settleToasts(doc);   // 第一次畫新頁：剛發的留下，記一個「已陪過一頁」的記號
  assert.equal(stack.children.length, 1);
  assert.equal(t1.getAttribute('data-eng-seen'), '1');
  const t2 = mk('已停用');
  settleToasts(doc);   // 再換一頁：t1 已經陪過上一頁 → 清掉；t2 剛發的留下
  assert.deepEqual(stack.children.map((c) => c.textContent), ['已停用']);
  assert.equal(t2.getAttribute('data-eng-seen'), '1');
  settleToasts(doc);
  assert.equal(stack.children.length, 0, '再換頁就都沒了');
  settleToasts(doc);   // 沒有提示條也不出錯
  settleToasts({ querySelectorAll() { throw new Error('沒有畫面環境'); } });
  assert.ok(/body:has\(\.toast-stack \.toast\) \.eng-root\{padding-bottom:calc\(76px \* var\(--fz\)\)\}/.test(EXT_STYLE), '提示條還在時 .eng-root 底部多留空間');
  assert.ok(/max-width:860px\) and \(min-height:501px\)\{[^}]*\.eng-root:has\(\.eng-foot\)\{padding-bottom:calc\(var\(--eng-foot-h, 67px\) \+ 4px \+ 76px \* var\(--fz\)\)/.test(EXT_STYLE), '有固定底部列的頁面：留的是底部列＋提示條');
  // 開放前修正 F10：手機上提示條改貼在頂列與分頁列下面、頁面最上面留出同高的空間（捲在最上面時不蓋住「下一步」或第一列）；電腦版不動
  assert.ok(/@media \(max-width:860px\)\{\s*body:has\(\.eng-root\) \.toast-stack\{top:calc\(var\(--m-bar-h, 0px\) \+ var\(--m-nav-h, 0px\) \+ 8px\);bottom:auto\}\s*body:has\(\.toast-stack \.toast\) \.eng-root\{padding-top:calc\(64px \* var\(--fz\)\)\}\s*\}/.test(EXT_STYLE), '手機：提示條貼頂、頁面頂端留空間');
  assert.ok(!/@media \(min-width:861px\)\{[^}]*toast-stack/.test(EXT_STYLE), '電腦版不動提示條位置');
  const src = fs.readFileSync('modules/eng-repair/index.js', 'utf8');
  assert.ok(/runCleanup\(\);\n  settleToasts\(\);/.test(src), '每次畫新的一頁都清一次');
});
await t('F5 ③ 空狀態只有一顆「新增報修」：進行中的空狀態沒有按鈕；底部固定列那顆還在；有資料時不變', async () => {
  fresh();
  const v = await viewerAdmin();
  const d = await D.listRepairs('open');
  const empty = S.ticketList([], { sub: '', q: '' }, 'open');
  assert.equal(act(empty, 'rp-new'), 0, '空狀態裡不再放按鈕');
  assert.ok(empty.includes('按下面的「新增報修」'));
  const page = S.listPage(v, d, { filter: 'open', sub: '', q: '' });
  assert.equal(act(page, 'rp-new'), 1);
  assert.ok(page.includes('eng-foot'));
  await mkRepair({});
  const d2 = await D.listRepairs('open');
  assert.equal(act(S.listPage(v, d2, { filter: 'open', sub: '', q: '' }), 'rp-new'), 1);
});

/* ═══════════════════════ 4G：修改報修時設備連結不可被悄悄清掉（G1）、報修已正式而設備還在試用時不畫「連到設備」（G5） ═══════════════════════ */

const G_FEAT = (o) => Object.assign({ inited: true, live: false, liveAt: '', open: true }, o || {});
const G_V = (repair, equip) => ({ me: { features: { repair: G_FEAT(repair), fee: G_FEAT(), equip: G_FEAT(equip) } }, sites: [{ site: 'U:demo-zb', name: '示範竹北店', brand: '示範', kind: 'store', projKind: null }], today: '2027-01-12', isAdmin: true, skills: [] });
const G_REP = { id: 'ER-G1', state: 'wait', site: 'U:demo-zb', title: '冷藏櫃不冷', detail: '', skill: '', urgent: '', reportedOn: '2027-01-10', reporter: '', equip: { id: 'EQ-G1', name: '示範冷氣' }, ver: 3 };
/** 迷你 box：只有 wireEquip 會碰到的幾個選擇器；equip_id 那一格的 outerHTML 被換掉時記下來 */
function gBox(initialPicked) {
  const st = { picked: initialPicked, html: RF_G.equipChips([], initialPicked, '示範冷氣'), replaced: 0 };
  const holder = { set outerHTML(h) { st.html = h; st.replaced += 1; const m = /class="eng-chip is-on"[^>]*data-v="([^"]*)"|data-v="([^"]*)"[^>]*class="eng-chip is-on"/.exec(h); st.picked = m ? (m[1] !== undefined ? m[1] : m[2]) : ''; } };
  const box = {
    querySelector(sel) {
      if (sel === '.eng-chips[data-name="equip_id"]') return holder;
      if (sel === '.eng-chips[data-name="equip_id"] .eng-chip.is-on') return st.picked ? { getAttribute: () => st.picked } : null;
      return null;   // 店那一格鎖住（已派廠商）：siteOf 退回報修單的店
    },
    addEventListener() {}, removeEventListener() {}
  };
  return { st, box };
}
const RF_G = Forms;
await t('G1 修改報修：第一次畫就先放一格「目前連的設備」並選好（設備清單還沒回來也看得到、選著）', () => {
  const html = Forms.FORMS['rp-edit'].html({ v: G_V(), params: {} }, { repair: G_REP });
  assert.ok(html.includes('data-name="equip_id"'), '有「連到設備」那一格');
  assert.ok(/示範冷氣（目前連的設備）/.test(html.replace(/<[^>]*>/g, '')), '有一格「目前連的設備」');
  const box = parse(`<div class="eng-fbody">${html}</div>`).querySelector('.eng-fbody');
  const on = box.querySelectorAll('.eng-chips[data-name="equip_id"] .eng-chip.is-on');
  assert.equal(on.length, 1, '剛好選著一格');
  assert.equal(on[0].getAttribute('data-v'), 'EQ-G1', '選的是原本連的設備，不是「不連」');
  // 沒連設備的報修單：只有「不連」，且選著它
  const none = parse(`<div class="eng-fbody">${Forms.FORMS['rp-edit'].html({ v: G_V(), params: {} }, { repair: Object.assign({}, G_REP, { equip: null }) })}</div>`).querySelector('.eng-fbody');
  assert.equal(none.querySelectorAll('.eng-chips[data-name="equip_id"] .eng-chip').length, 1);
  assert.equal(none.querySelectorAll('.eng-chips[data-name="equip_id"] .eng-chip.is-on')[0].getAttribute('data-v'), '');
});
await t('G1 修改報修：設備清單回來之前改標題存檔 → 送出的內容沒有 equip_id（連結不變）；清單回來後原本連的設備仍選著', async () => {
  fresh();
  let release;
  const gate = new Promise((res) => { release = res; });
  Api.attach({ api: { call: async (ns, action) => { if (action === 'engEquipList') { await gate; return { ok: true, data: { rows: [{ id: 'EQ-G2', name: '示範濾水器', catName: '濾水', brandModel: '', state: 'active' }] } }; } return { ok: false, error: 'not_found' }; } } });
  const { st, box } = gBox('EQ-G1');
  const rep = Object.assign({}, G_REP);
  let refreshed = 0;
  const stop = Forms.wireEquip(box, { data: { repair: rep }, refresh: () => { refreshed += 1; } });
  // 清單還沒回來：畫面讀到的值（修好之後）＝原本連的那一格 → 沒有 equip_id
  const v0 = { site: 'U:demo-zb', title: '冷凍櫃不冷', detail: '', skill: '', urgent: '', reported_on: '2027-01-10', reporter: '', equip_id: st.picked };
  assert.deepEqual(Forms.changes(v0, rep), { title: '冷凍櫃不冷' }, '只送改的標題');
  // 就算讀到的是空字串（舊行為：那一格還沒有選項）：清單還沒回來、沒換店 → 不送 equip_id
  assert.deepEqual(Forms.changes(Object.assign({}, v0, { equip_id: '' }), rep), { title: '冷凍櫃不冷' }, '清單還沒讀完時，空字串不是使用者選的');
  release();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(st.replaced, 1, '清單回來後重畫了那一格');
  assert.equal(st.picked, 'EQ-G1', '原本連的設備仍選著');
  assert.ok(/示範濾水器/.test(st.html) && /示範冷氣（目前連的設備）/.test(st.html.replace(/<[^>]*>/g, '')), '清單裡有別台，也保留「目前連的設備」');
  assert.equal(refreshed >= 1, true);
  // 清單讀完後：使用者明確改成「不連」→ 照送空字串（既有行為）
  assert.deepEqual(Forms.changes(Object.assign({}, v0, { equip_id: '' }), rep), { title: '冷凍櫃不冷', equip_id: '' });
  assert.deepEqual(Forms.changes(Object.assign({}, v0, { equip_id: 'EQ-G2' }), rep), { title: '冷凍櫃不冷', equip_id: 'EQ-G2' });
  stop();
});
await t('G1 修改報修：清單還沒回來就換店（待處理）→ equip_id 空字串照送（換店一定要清掉原本連的設備）', () => {
  fresh();
  Api.attach({ api: { call: async () => new Promise(() => {}) } });
  const { box } = gBox('EQ-G1');
  const rep = Object.assign({}, G_REP);
  Forms.wireEquip(box, { data: { repair: rep }, refresh: () => {} });
  const v1 = { site: 'U:demo-xz', title: '冷藏櫃不冷', detail: '', skill: '', urgent: '', reported_on: '2027-01-10', reporter: '', equip_id: '' };
  assert.deepEqual(Forms.changes(v1, rep), { site: 'U:demo-xz', equip_id: '' });
});
/** F5 用的迷你 box：店已選好（還原草稿填進去的），設備膠囊一開始只有「不連」、沒有選著任何一格（草稿裡選的設備那時還不在膠囊裡） */
function nBox(site) {
  const st = { picked: '', html: '', replaced: 0, site };
  const holder = { set outerHTML(h) { st.html = h; st.replaced += 1; const m = /class="eng-chip is-on"[^>]*data-v="([^"]*)"|data-v="([^"]*)"[^>]*class="eng-chip is-on"/.exec(h); st.picked = m ? (m[1] !== undefined ? m[1] : m[2]) : ''; } };
  const box = {
    querySelector(sel) {
      if (sel === '.eng-chips[data-name="equip_id"]') return holder;
      if (sel === '.eng-chips[data-name="equip_id"] .eng-chip.is-on') return st.picked ? { getAttribute: () => st.picked } : null;
      if (sel === '.eng-chips[data-name="site"] .eng-chip.is-on') return { getAttribute: () => st.site };
      return null;
    },
    addEventListener() {}, removeEventListener() {}
  };
  return { st, box };
}
const listApi = (rows, gate) => Api.attach({ api: { call: async (ns, action) => { if (action === 'engEquipList') { if (gate) await gate; return { ok: true, data: { rows } }; } return { ok: false, error: 'x' }; } } });
await t('[F5] 新增報修還原草稿：草稿裡選的設備，清單讀完後套回去（不會變回「不連」）；讀完前任何一次存草稿也不會把它掉成「不連」', async () => {
  fresh();
  let release; const gate = new Promise((res) => { release = res; });
  listApi([{ id: 'EQ-D1', name: '示範冷氣', catName: '冷氣', brandModel: '', state: 'active' }, { id: 'EQ-D2', name: '示範濾水器', catName: '濾水', brandModel: '', state: 'active' }], gate);
  const { st, box } = nBox('U:demo-zb');
  let changed = 0, refreshed = 0;
  const draft = { site: 'U:demo-zb', title: '冷氣不冷', equip_id: 'EQ-D1' };
  const stop = Forms.wireEquip(box, { data: {}, change: () => { changed += 1; }, refresh: () => { refreshed += 1; }, restored: draft, values: draft });
  assert.equal(st.picked, 'EQ-D1', '清單還沒回來：先放一格選著，這時存草稿讀到的是 EQ-D1，不是空字串');
  assert.ok(/已選的設備/.test(st.html.replace(/<[^>]*>/g, '')));
  release();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(st.picked, 'EQ-D1', '清單讀完：仍選著草稿裡的那台');
  assert.ok(/示範冷氣/.test(st.html) && /示範濾水器/.test(st.html) && !/已選的設備/.test(st.html.replace(/<[^>]*>/g, '')), '清單裡有它，不再是「已選的設備」那一格');
  assert.equal(changed, 1, '讀完把套回去的設備寫回草稿（一次）');
  assert.equal(refreshed, 0);
  stop();
});
await t('[F5] 新增報修還原草稿：草稿裡的設備已不在清單（報廢、被作廢）→ 維持「不連」；沒有還原草稿的新表單行為照舊（不預放、不存草稿）', async () => {
  fresh();
  listApi([{ id: 'EQ-D2', name: '示範濾水器', catName: '濾水', brandModel: '', state: 'active' }, { id: 'EQ-D3', name: '已報廢冷氣', state: 'retired' }]);
  const a = nBox('U:demo-zb');
  const draft = { site: 'U:demo-zb', title: 'x', equip_id: 'EQ-D1' };
  Forms.wireEquip(a.box, { data: {}, change: () => {}, refresh: () => {}, restored: draft, values: draft });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(a.st.picked, '', '不在清單 → 不連');
  assert.ok(/示範濾水器/.test(a.st.html) && !/已報廢冷氣/.test(a.st.html), '只列使用中的設備');
  // 沒有還原草稿（全新表單）：行為跟以前一樣
  const b = nBox('U:demo-zb');
  let changed = 0, refreshed = 0;
  Forms.wireEquip(b.box, { data: {}, change: () => { changed += 1; }, refresh: () => { refreshed += 1; }, restored: null, values: { site: '', equip_id: '' } });
  assert.equal(b.st.replaced, 0, '全新表單：讀完之前不動那一格');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(b.st.replaced, 1);
  assert.equal(b.st.picked, '');
  assert.equal(changed, 0, '全新表單：讀完不存草稿');
  assert.equal(refreshed, 1);
  // 還原的草稿沒選設備（equip_id 空）：不預放、也不多存
  const c = nBox('U:demo-zb');
  let ch = 0;
  Forms.wireEquip(c.box, { data: {}, change: () => { ch += 1; }, refresh: () => {}, restored: { site: 'U:demo-zb', title: 'x', equip_id: '' }, values: { equip_id: '' } });
  assert.equal(c.st.replaced, 0);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(c.st.picked, '');
});
await t('[F5] 報修表單的草稿還原把 restored 交給 wire（只有真的還原了草稿才有值）', () => {
  const src = fs.readFileSync('modules/eng-repair/forms.js', 'utf8');
  assert.ok(/restored: saved && Draft\.hasContent\(saved\) \? saved\.values : null/.test(src));
});
await t('G5 報修已正式使用、設備還在試用 → 報修表單不畫「連到設備」（新增、修改都一樣）；其他組合照舊', () => {
  const draws = (v, form, d) => Forms.FORMS[form].html({ v, params: {} }, d || { repair: Object.assign({}, G_REP, { equip: null }) }).includes('data-name="equip_id"');
  // 報修正式、設備試用 → 不畫（只會列出測試設備，選了後端一定擋）
  assert.equal(Forms.equipOpen(G_V({ live: true }, { live: false })), false);
  assert.equal(draws(G_V({ live: true }, { live: false }), 'rp-new'), false);
  assert.equal(draws(G_V({ live: true }, { live: false }), 'rp-edit'), false);
  // 兩邊都試用、兩邊都正式、報修試用＋設備正式 → 畫
  assert.equal(draws(G_V({ live: false }, { live: false }), 'rp-new'), true);
  assert.equal(draws(G_V({ live: true }, { live: true }), 'rp-new'), true);
  assert.equal(draws(G_V({ live: false }, { live: true }), 'rp-edit'), true);
  // 設備沒初始化、不開放 → 照舊不畫
  assert.equal(draws(G_V({ live: false }, { inited: false }), 'rp-new'), false);
  assert.equal(draws(G_V({ live: false }, { open: false }), 'rp-new'), false);
  // 沒畫出這一格 → changes 不碰 equip_id（v.equip_id 是 undefined）
  assert.deepEqual(Forms.changes({ site: 'U:demo-zb', title: '冷凍櫃不冷', detail: '', skill: '', urgent: '', reported_on: '2027-01-10', reporter: '' }, G_REP), { title: '冷凍櫃不冷' });
});

console.log(`eng-repair-ui：通過 ${passed}、失敗 ${failed}`);
if (failed) {
  failures.forEach((f) => console.log('FAIL', f.name, '\n   ', (f.err && f.err.stack ? f.err.stack : String(f.err)).split('\n').slice(0, 6).join('\n    ')));
  process.exit(1);
}
