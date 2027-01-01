// 2026-12-30 使用者角度檢視「加盟店費用」「設備與保養」後的前端修正。純 node、不開瀏覽器：node test/eng-ui-1230.test.mjs
// 全部假資料。每一節對應檢視紀錄的一項。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parse, El, installDocument } from './eng-minidom.mjs';
import * as ES from '../modules/eng-shared/ext-style.js';
import * as Launch from '../modules/eng-shared/ext-launch.js';
import * as Pick from '../modules/eng-shared/ext-pick.js';
import * as FS from '../modules/eng-fees/screens.js';
import * as FF from '../modules/eng-fees/forms.js';
import * as QS from '../modules/eng-equip/screens.js';
import * as QF from '../modules/eng-equip/forms.js';
import * as D from '../modules/eng-equip/data.js';
import * as Api from '../modules/eng-shared/ext-api.js';
import mod from '../modules/eng-equip/index.js';

const EXT_STYLE = ES.EXT_STYLE;
const TEST_BAR_STYLE = ES.TEST_BAR_STYLE || '';
let passed = 0;
let failed = 0;
const failures = [];
async function t(name, fn) {
  try { await fn(); passed++; } catch (err) { failed++; failures.push({ name, err }); }
}
const read = (f) => fs.readFileSync(f, 'utf8');
const count = (h, re) => (h.match(re) || []).length;

const SITE = { site: 'U:demo-a', name: '示範竹北店', brand: '示範甲', kind: 'store', projKind: null };
const SAME = { site: 'U:demo-b', name: '示範竹北店', brand: '示範乙', kind: 'store', projKind: null };
const NEWP = { site: 'P:demo-n', name: '示範新店面', brand: '示範甲', kind: 'project', projKind: '加盟店' };
const v = { me: { equipCats: [{ code: 'fire', name: '消防', off: false }] }, feat: 'fee', today: '2026-12-24', isAdmin: true, inited: true, live: false, liveAt: '', open: true, edit: true, sites: [SITE, SAME], skills: [], settings: { feeDueDays: 15 }, limits: null, settingsAt: {} };
const sum = (o) => Object.assign({ draftN: 0, confirmedN: 0, paidN: 0, overdueN: 0, voidN: 0, total: 0, unpaid: 0 }, o || {});

/* 1 */
await t('選店：品牌標題自己佔一整列，不佔按鈕格', () => {
  assert.ok(/\.eng-pickg \.eng-pick-b\{grid-column:1 \/ -1\}/.test(EXT_STYLE));
  const box = parse(Pick.sitePick([SITE, SAME], '', 'site'));
  const grid = box.querySelector('.eng-pickg');
  assert.deepEqual(grid.children.map((c) => c.tag), ['p', 'button', 'p', 'button'], '品牌標題後面接自己品牌的店');
});

/* 2 */
await t('上線準備寫出清除範圍：逐表對照後端 EngExt.gs，後端改了範圍這裡要跟著改', () => {
  const gs = read('apps-script/platform/EngExt.gs');
  const block = gs.slice(gs.indexOf('var ENG_EXT_FEATURES'), gs.indexOf('var ENG_EXT_FEATURE_ORDER'));
  for (const feat of ['repair', 'fee', 'equip']) {
    const at = block.indexOf(`  ${feat}: {`);
    const line = block.slice(at).match(/purge: \[(.*)\],?\n/)[1];
    const tables = [...line.matchAll(/table: '(\w+)'/g)].map((m) => m[1]);
    assert.deepEqual(Launch.PURGE_SCOPE[feat].tables, tables, feat);
    const h = Launch.panel(v, {}, feat);
    assert.ok(h.includes('清除測試資料會清掉') && h.includes(Launch.PURGE_SCOPE[feat].gone) && h.includes('不會清'), feat);
  }
  assert.ok(Launch.PURGE_SCOPE.fee.gone.includes('單價表'));
  assert.ok(Launch.PURGE_SCOPE.equip.gone.includes('保養紀錄'));
});

/* 3 */
await t('上線準備預設收合；「開始正式使用」是警示樣式不是主鈕；打字確認照舊擋', async () => {
  const h = Launch.panel(v, {}, 'fee');
  assert.ok(h.includes('<details class="eng-launch-d">'), '沒有 open');
  assert.ok(Launch.panel(v, { open: true }, 'fee').includes('<details class="eng-launch-d" open>'));
  assert.ok(Launch.panel(v, { msg: '清好了' }, 'fee').includes('<details class="eng-launch-d" open>'), '有結果要看就打開');
  const go = parse(h).querySelector('[data-act="live-go"]');
  assert.ok(go.classList.contains('btn-danger') && !go.classList.contains('btn-primary'));
  assert.ok(h.includes('不能復原') && h.includes('name="goConfirm"') && h.includes('name="purgeConfirm"'));
  for (const [act, field] of [['live-go', 'goConfirm'], ['live-purge', 'purgeConfirm']]) {
    let asked = 0;
    const st = {};
    const box = parse(h);
    const el = box.querySelector(`[data-act="${act}"]`);
    box.querySelector(`[name="${field}"]`).setAttribute('value', '打錯的字');
    await Launch.on(act, el, { st, feat: 'fee', busy: false, confirm: async () => { asked++; return true; }, rerender: () => {}, reboot: async () => {} });
    assert.equal(asked, 0, `${act}：字打錯不會往下走`);
    assert.ok(st.bad && /要先在上面那一格輸入/.test(st.msg));
    assert.equal(st.open, true, '重畫後維持打開');
  }
});

/* 4 */
await t('對帳單：一張都沒有（或只有作廢的）就不寫確認期限', () => {
  const page = (s) => FS.stmtsPage(v, { month: '2026-11', deadline: '2026-12-05', rows: [], sum: sum(s) }, { filter: 'all' });
  assert.ok(!page({}).includes('前確認'));
  assert.ok(!page({ voidN: 2 }).includes('前確認'));
  for (const k of ['draftN', 'confirmedN', 'paidN']) assert.ok(page({ [k]: 1 }).includes('前確認'), k);
});

/* 5 */
await t('保養到期：一台都沒登記時寫「還沒登記設備」並給設備清冊的連結；有登記只是還沒到期照舊', () => {
  const none = QS.duePage(v, { rows: [] }, { noEquip: true });
  assert.ok(none.includes('還沒登記設備') && !none.includes('沒有要保養的設備'));
  const go = parse(none).querySelector('[data-act="go"]');
  assert.equal(go.textContent, '到設備清冊');
  assert.equal(JSON.parse(go.getAttribute('data-go'))._view, 'stores');
  for (const o of [{ noEquip: false }, undefined]) assert.ok(QS.duePage(v, { rows: [] }, o).includes('天沒有要保養的設備'));
});

/* 7 */
await t('「測試中」提示：兩個模組都用黏在頂端、有框線的樣式', () => {
  assert.ok(/position:sticky/.test(TEST_BAR_STYLE) && /border:1\.5px solid var\(--warn\)/.test(TEST_BAR_STYLE));
  for (const m of ['eng-fees', 'eng-equip']) assert.ok(/const STYLES = \[[^\]]*TEST_BAR_STYLE\]/.test(read(`modules/${m}/index.js`)), m);
  assert.ok(Launch.testBanner(v).includes('class="eng-test"'));
  assert.ok(/setProperty\('--eng-top'/.test(read('modules/eng-shared/ui.js')), '電腦版接在分頁列下面');
});

/* 8、9：整頁表單真的跑起來（迷你 DOM） */
installDocument();
Object.defineProperty(El.prototype, 'name', { configurable: true, get() { return this.getAttribute('name') || ''; } });
Object.defineProperty(El.prototype, 'type', { configurable: true, get() { return this.getAttribute('type') || ''; } });
El.prototype.addEventListener = function (type, fn) { this._ls = this._ls || {}; this._ls[type] = (this._ls[type] || []).concat(fn); };
El.prototype.removeEventListener = function (type, fn) { if (this._ls && this._ls[type]) this._ls[type] = this._ls[type].filter((x) => x !== fn); };
async function fire(target, type) {
  for (let n = target; n; n = n.parent) for (const fn of (n._ls && n._ls[type]) || []) await fn({ type, target, preventDefault() {} });
}
let seq = 0;
async function openForm() {
  seq += 1;
  const env = { v, params: { form: 'pr-new' }, ctx: { user: { id: `demo-${seq}` } }, asked: [], navs: [] };
  env.toast = () => {};
  env.nav = (p, view) => env.navs.push([p, view]);
  env.confirm = async (msg) => { env.asked.push(msg); return false; };
  const out = await FF.page(env);
  const host = parse(out.html);
  out.after(host);
  const q = (s) => host.querySelector(s);
  return {
    env, q, host,
    async type(name, val) { const el = q(`[name="${name}"]`); el.value = val; await fire(el, 'input'); },
    discard: () => fire(q('[data-act="form-discard"]'), 'click'),
    save: () => fire(q('[data-act="form-ok"]'), 'click')
  };
}
await t('放棄：什麼都沒填直接返回不問；填過才問', async () => {
  const a = await openForm();
  await a.discard();
  assert.equal(a.env.asked.length, 0);
  assert.equal(a.env.navs.length, 1);
  const b = await openForm();
  await b.type('name', '示範品項');
  await b.discard();
  assert.equal(b.env.asked.length, 1);
  assert.equal(b.env.navs.length, 0, '按取消就留在原頁');
});
await t('缺漏一次列全、每一格都標紅框；只缺一項時照原本的白話', async () => {
  const a = await openForm();
  assert.equal(a.q('.eng-foot-n').textContent, '還有 3 項沒填好：品項名稱、單位、單價');
  await a.save();
  assert.equal(a.host.querySelectorAll('.eng-field.is-err').length, 3);
  assert.equal(a.q('[name="name"]').focused, true, '停在第一個缺的那一格');
  await a.type('name', '示範品項');
  await a.type('unit', '台');
  assert.equal(a.q('.eng-foot-n').textContent, '單價要填整數元（0～9,999,999）');
});
await t('必填有標示；費用、設備表單的缺漏清單列得全', () => {
  const fee = FF.FORMS['fe-new'];
  const fh = fee.html({ v, params: { form: 'fe-new' } }, { items: [], repairs: [] });
  for (const word of ['哪一家店', '標題', '費用日期', '品項', '數量', '單位', '單價（元）']) assert.ok(fh.includes(`${word} <span class="eng-req">必填</span>`), word);
  const empty = { site: '', title: '', fee_on: '', lines_n: '1', l0_name: '', l0_unit: '', l0_qty: '1', l0_price: '' };
  assert.deepEqual(fee.missingAll(empty, {}, { ok: 0 }).map((x) => x[1]), ['site', 'title', 'fee_on', 'l0_name', 'l0_unit', 'l0_price']);
  const eq = QF.FORMS['eq-new'];
  const eh = eq.html({ v, params: {} }, { vendors: null });
  for (const word of ['哪一家店', '設備類別', '品項']) assert.ok(eh.includes(`${word} <span class="eng-req">必填</span>`), word);
  assert.deepEqual(eq.missingAll({ site: '', cat: '', name: '', cycle: '3', next_due: '' }, {}, { ok: 0 }).map((x) => x[1]), ['site', 'cat', 'name', 'next_due']);
  assert.ok(!fh.includes('小計 ') && fh.includes('存檔後由系統算出'), '合計仍由後端算（規格 D4），前端不算');
});

/* 10 */
await t('產生對帳單：說明、空白狀態與作廢確認字都寫跟按鈕一樣的名字', () => {
  const h = FS.stmtsPage(v, { month: '2026-11', deadline: '2026-12-05', rows: [], sum: sum() }, { filter: 'all' });
  assert.ok(h.includes('按下面的「產生上月對帳單」才會產生') && !h.includes('「產生對帳單」'));
  const ask = FF.FORMS['st-void'].ask({ v }, { stmt: { store: '示範竹北店', month: '2026-10', rev: 1, total: 100 } });
  assert.ok(ask.includes(`「${FS.genLabel('2026-10', v.today)}」重開`), ask);
});

/* 11 */
await t('空白狀態只有一顆新增鈕；有資料時底部那一顆照舊', () => {
  const fees = (rows, filter) => FS.feesPage(v, { counts: {}, rows }, { filter, site: '', month: '', q: '' });
  assert.equal(count(fees([], 'all'), /data-act="fe-new"/g), 1);
  assert.equal(count(fees([], 'draft'), /data-act="fe-new"/g), 1, '篩選的空白沒有自己的鈕，底部那顆要在');
  const prices = FS.pricesPage(v, { cats: [], items: [] }, {});
  assert.equal(count(prices, /data-act="pr-new"/g), 1);
  const store = QS.storePage(v, { rows: [] }, { site: SITE.site });
  assert.equal(count(store, /data-act="eq-new"/g), 1);
});

/* 12 */
await t('「新店」那句：清單裡真的有新店才寫', () => {
  const fee = (sites) => FF.FORMS['fe-new'].html({ v: Object.assign({}, v, { sites }), params: {} }, { items: [], repairs: [] });
  const eq = (sites) => QF.FORMS['eq-new'].html({ v: Object.assign({}, v, { sites }), params: {} }, { vendors: null });
  for (const f of [fee, eq]) {
    assert.ok(!f([SITE, SAME]).includes('「新店」'));
    assert.ok(f([SITE, NEWP]).includes('點有「新店」標記的'));
  }
});

/* 5（驗收追加）：真的跑模組的畫面，數「清冊」那支讀了幾次 */
async function equipModule() {
  const db = { stores: [], reads: [] };
  const me = { isAdmin: true, today: '2026-12-24', sites: [SITE], skills: [], settings: { equipRemindDays: 14 }, equipCats: [], features: { equip: { inited: true, live: false, open: true } } };
  const ctx = {
    params: {}, viewId: 'due', nav: () => {}, user: { id: 'demo-equip' }, ui: { toast: () => {}, confirm: async () => true },
    api: { call: async (_m, action, p) => {
      if (action === 'engExtMe') return { ok: true, data: me };
      if (action === 'engExtPurge') { db.stores = []; return { ok: true, data: { batch: 'B1', purged: {} } }; }
      if (action === 'engEquipList' && !p.due) db.reads.push(p);
      if (action === 'engEquipList') return { ok: true, data: { stores: db.stores, rows: [] } };
      return { ok: true, data: { id: 'EQ-DEMO', ver: 1 } };
    } }
  };
  Api.forget();
  const el = new El('div');
  const settle = async () => { for (let i = 0; i < 5; i += 1) await new Promise((r) => setTimeout(r, 0)); };
  const stop = mod.mount(el, ctx);
  await settle();
  const go = async (viewId) => { ctx.viewId = viewId; mod.onRoute(ctx); await settle(); };
  const page = () => el.children[el.children.length - 1].innerHTML;
  return { db, go, page, stop };
}
const oneStore = [{ siteKey: SITE.site, store: SITE.name, n: 1, overdueN: 0, soonN: 0 }];
await t('保養到期連進三次：清冊最多讀一次；清冊頁讀過就一次都不多讀', async () => {
  const a = await equipModule();
  await a.go('due');
  await a.go('due');
  assert.equal(a.db.reads.length, 1, '三次進頁只多讀一次');
  assert.ok(a.page().includes('還沒登記設備'));
  a.stop();
  const b = await equipModule();   // 離開模組再進來：重認
  assert.equal(b.db.reads.length, 1);
  b.stop();
  for (const stores of [oneStore, []]) {
    const c = await equipModule();
    c.db.stores = stores;
    D.forgetKnown();
    await c.go('stores');
    const before = c.db.reads.length;
    await c.go('due'); await c.go('due'); await c.go('due');
    assert.equal(c.db.reads.length, before, '清冊讀過：保養到期不多讀');
    assert.equal(c.page().includes('還沒登記設備'), !stores.length);
    c.stop();
  }
});
await t('設備新增、報廢、恢復使用、清除測試資料之後，保養到期重認一次', async () => {
  const a = await equipModule();
  const changes = [
    () => D.saveEquip({ id: 'EQ-DEMO', site: SITE.site, cat: 'fire', name: '示範' }),
    () => D.retireEquip('EQ-DEMO', 1, '示範'),
    () => D.restoreEquip('EQ-DEMO', 1),
    () => Api.purge('equip', '清除測試資料')
  ];
  for (const [i, change] of changes.entries()) {
    const before = a.db.reads.length;
    await change();
    await a.go('due'); await a.go('due');
    assert.equal(a.db.reads.length, before + 1, `第 ${i + 1} 種改動`);
  }
  a.stop();
});
await t('登錄保養：保養日清空時，缺漏清單只有「還沒選保養日」', () => {
  const def = QF.FORMS['mt-add'];
  const vals = { on: '', own_next: '1', next_due: '2027-06-01' };
  const data = { equip: { lastMaintOn: '2026-10-01' } };
  assert.deepEqual(def.missingAll(vals, data, { ok: 0 }, null, { v }).map((x) => x[0]), ['還沒選保養日']);
  assert.deepEqual(def.missingAll(Object.assign({}, vals, { on: '2026-09-01' }), data, { ok: 0 }, null, { v }).map((x) => x[0]), ['補登較早的保養只記歷史，不能指定下次保養日'], '真的補登較早的照舊擋');
});

for (const f of failures) console.log(`FAIL ${f.name}\n    ${String(f.err && f.err.stack || f.err).split('\n').slice(0, 8).join('\n    ')}`);
console.log(`eng-ui-1230：通過 ${passed}、失敗 ${failed}`);
process.exit(failed ? 1 : 0);
