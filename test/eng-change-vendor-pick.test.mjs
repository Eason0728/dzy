// 工程部門 D6／2E「變更單廠商欄可挑也可手打」前端單元測試（2026-12-26）。純 node、不開瀏覽器：node test/eng-change-vendor-pick.test.mjs
// 第一批的變更單表單（modules/eng-shared/forms.js 的 chg-new／chg-edit）多一顆「從廠商名單挑」：只改前端，vendor 仍是 ≤40 字的文字，不存 vendor_id；
// 只有「工程部＋報修派工已正式使用＋廠商名單讀得到且至少一家使用中」才出現，其餘一律與主線版 HTML 一字不差。
// 後端是真的 Eng.gs（test/e2e/eng_backend.mjs 的 world）；engExtMe／engVendorList 由這支測試自己扮演。全部假資料（示範水電行…）。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { world as W } from './e2e/eng_backend.mjs';
import * as S from '../modules/eng-shared/store.js';
import * as Ext from '../modules/eng-shared/ext-api.js';
import * as U from '../modules/eng-shared/ui.js';
import * as Forms from '../modules/eng-shared/forms.js';
import { parse, installDocument, El } from './eng-minidom.mjs';

installDocument();
// 迷你 DOM 沒有 input.name／input.type 這兩個屬性（ui.js 的 read() 要用），測試裡補上
Object.defineProperty(El.prototype, 'name', { get() { return this.getAttribute('name') || ''; }, configurable: true });
Object.defineProperty(El.prototype, 'type', { get() { return this.getAttribute('type') || ''; }, configurable: true });
/** 表單欄位的 id／for 帶全域計數（eng-f-title-7），每次畫都不一樣：比對前先抹成固定的 N */
const norm = (h) => String(h).replace(/(eng-f-[A-Za-z]+)-\d+/g, '$1-N');
let passed = 0;
let failed = 0;
const failures = [];
async function t(name, fn) {
  try { await fn(); passed++; } catch (err) { failed++; failures.push({ name, err }); }
}
const before = JSON.parse(fs.readFileSync(new URL('./fixtures/eng-chgform-before.json', import.meta.url), 'utf8'));     // 改動前（主線）的表單 HTML
const PLANS = ['2026-12-28', '2027-01-04', '2027-01-11', '2027-01-25', '2027-02-08', '2027-02-15', '2027-02-22', '2027-02-26'];

/* ── 假 ctx：第一批的 action 交給真後端；engExtMe／engVendorList 看 scenario ── */
let calls = [];
const scen = { me: 'live', vendors: 'ok', rows: [] };
const baseCtx = (who) => {
  const tok = who === 'admin' ? W.admin : W.T(who);
  return {
    user: { role: who === 'admin' ? 'admin' : 'staff' },
    api: {
      call: async (be, action, payload) => {
        calls.push({ action, payload });
        if (action === 'engExtMe') {
          if (scen.me === 'error') return { ok: false, error: '暫時用不了' };
          const f = { inited: true, live: scen.me === 'live', open: true, liveAt: scen.me === 'live' ? '2027-01-05' : '' };
          return { ok: true, data: { today: '2027-01-12', isAdmin: false, features: { repair: scen.me === 'none' ? { inited: false, live: false, open: false } : f, fee: {}, equip: {} } } };
        }
        if (action === 'engVendorList') {
          if (scen.vendors === 'error') return { ok: false, error: '暫時用不了' };
          return { ok: true, data: { rows: scen.rows } };
        }
        const r = W.post(action, payload, tok);
        if (r.ok === true) return { ok: true, data: r.data };
        const rest = Object.assign({}, r); delete rest.ok; delete rest.error;
        return { ok: false, error: r.error || r.message || '請求失敗', data: rest };
      }
    }
  };
};
const rowsA = [
  { id: 'EW-1', name: '示範水電行', state: 'active' },
  { id: 'EW-2', name: '示範冷氣工程', state: 'active' },
  { id: 'EW-3', name: '已停用的示範廠商', state: 'off' },
  { id: 'EW-4', name: '示範水電行', state: 'active' },
  { id: 'EW-5', name: '示範超長名稱廠商'.padEnd(45, '甲'), state: 'active' }
];
const callsOf = (a) => calls.filter((c) => c.action === a).length;
async function setup(who, o) {
  S.forgetMe(); Ext.forget(); Ext.forgetAlerts(); calls = [];
  Object.assign(scen, { me: 'live', vendors: 'ok', rows: rowsA }, o || {});
  const ctx = baseCtx(who || 'eng1');
  const b = await S.boot(ctx, true);
  calls = [];
  return { ctx, b };
}
const mkEnv = (b, ctx, params) => ({ v: b.v, ctx, params: Object.assign({ form: 'chg-new' }, params || {}), nav() {}, toast() {}, confirm: async () => true });
let PID; let CNO;
await t('準備：開一個專案與一張待簽回的變更單', async () => {
  const { b } = await setup('eng1');
  PID = S.newId('EP');
  const r = await S.createProject({ id: PID, store: '示範竹北店', brand: 'mala', kind: '加盟店', budget: '2800000', plans: PLANS });
  assert.equal(r.ok, true, JSON.stringify(r));
  const c = await S.createChange(PID, { id: S.newId('EC'), title: '加一組插座', dir: 'plus', amt: '5000', vendor: '示範水電行', days: 1 });
  assert.equal(c.ok, true, JSON.stringify(c));
  CNO = c.project.changes[0].no;
  assert.ok(CNO && b.ok);
});

/* ═════════════ 條件成立：有鈕 ═════════════ */
await t('條件成立（工程部、報修已正式使用、有使用中廠商）：開變更單表單有「從廠商名單挑」鈕與名單；只列使用中、同名只一格、超過 40 字截到 40 字', async () => {
  const { ctx, b } = await setup('eng1');
  const env = mkEnv(b, ctx, { id: PID });
  const def = Forms.FORMS['chg-new'];
  const d = await def.load(env);
  const html = def.html(env, d);
  assert.ok(html.includes('從廠商名單挑') && html.includes('data-act="chg-vpick-toggle"'), '有鈕');
  const names = [...html.matchAll(/data-act="chg-vpick" data-v="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(names.length, 3, names.join('|'));
  assert.ok(names.includes('示範水電行') && names.includes('示範冷氣工程'));
  assert.ok(!html.includes('已停用的示範廠商'), '停用的不列');
  const long = names.find((n) => n.startsWith('示範超長名稱廠商'));
  assert.equal([...long].length, 40, '超過 40 字的截到 40 字');
  assert.ok(html.includes('name="vendor"'), '文字框還在（仍可手打）');
  assert.ok(html.indexOf('name="vendor"') < html.indexOf('從廠商名單挑'), '鈕在文字框旁（後面）');
  assert.ok(/class="eng-vpick-list"|eng-vpick-list/.test(html) && /<div class="eng-chips eng-vpick-list"[^>]*\shidden>/.test(html), '名單一開始是收起來的');
  assert.equal(callsOf('engExtMe'), 1); assert.equal(callsOf('engVendorList'), 1, '只多讀這兩次（都是唯讀）');
  assert.ok(calls.every((c) => !/Setup|Save|Create|Void|GoLive|Purge/.test(c.action) || false), '沒有任何寫入或初始化：' + calls.map((c) => c.action).join(','));
});
await t('修改變更單（待簽回的）也有同一顆鈕，名單相同；表單其餘欄位與主線一致', async () => {
  const { ctx, b } = await setup('eng1');
  const env = mkEnv(b, ctx, { id: PID, no: CNO, form: 'chg-edit' });
  const def = Forms.FORMS['chg-edit'];
  const d = await def.load(env);
  assert.ok(d && d.c);
  const html = def.html(env, d);
  assert.ok(html.includes('從廠商名單挑') && html.includes('示範冷氣工程'));
  const stripped = html.replace(/<div class="eng-vpick">.*?<\/div><\/div>/s, '');
  assert.equal(norm(stripped), norm(before.edit), '拿掉挑選區之後，與主線的修改表單一字不差');
  const dn = await Forms.FORMS['chg-new'].load(mkEnv(b, ctx, { id: PID }));
  assert.equal(norm(Forms.FORMS['chg-new'].html(mkEnv(b, ctx, { id: PID }), dn).replace(/<div class="eng-vpick">.*?<\/div><\/div>/s, '')), norm(before.new), '開單表單也是');
});
await t('已經讀過 engExtMe 而且說已正式使用（不會倒退）：不再多讀一次 engExtMe，只讀廠商名單', async () => {
  const { ctx, b } = await setup('eng1');
  const r = await Ext.call('engExtMe'); assert.ok(r.ok);
  await Ext.boot(ctx, 'repair', true);        // 一般進報修模組時的讀法（填進快取）
  calls = [];
  const env = mkEnv(b, ctx, { id: PID });
  const names = await Forms.loadVendorNames(env);
  assert.equal(names.length, 3); assert.equal(callsOf('engExtMe'), 0); assert.equal(callsOf('engVendorList'), 1);
});

/* ═════════════ 條件不成立：表單與主線一字不差 ═════════════ */
const sameAsMain = async (label, o, who) => {
  const { ctx, b } = await setup(who || 'eng1', o);
  const env = mkEnv(b, ctx, { id: PID });
  const d = await Forms.FORMS['chg-new'].load(env);
  const html = Forms.FORMS['chg-new'].html(env, d);
  assert.equal(norm(html), norm(before.new), `${label}：開單表單與主線版相同`);
  const env2 = mkEnv(b, ctx, { id: PID, no: CNO, form: 'chg-edit' });
  const d2 = await Forms.FORMS['chg-edit'].load(env2);
  assert.equal(norm(Forms.FORMS['chg-edit'].html(env2, d2)), norm(before.edit), `${label}：修改表單與主線版相同`);
  assert.ok(!html.includes('vpick') && !html.includes('從廠商名單挑'));
  return calls;
};
await t('報修派工還在試用（未正式使用）：不出現；也不去讀廠商名單（試用期的廠商都是測試資料）', async () => {
  const c = await sameAsMain('試用', { me: 'trial', rows: rowsA });
  assert.equal(c.filter((x) => x.action === 'engVendorList').length, 0);
});
await t('報修派工還沒初始化：不出現、不讀廠商名單', async () => {
  const c = await sameAsMain('未初始化', { me: 'none' });
  assert.equal(c.filter((x) => x.action === 'engVendorList').length, 0);
});
await t('engExtMe 讀取失敗：不出現、不顯示錯誤、不讀廠商名單', async () => {
  const c = await sameAsMain('engExtMe 失敗', { me: 'error' });
  assert.equal(c.filter((x) => x.action === 'engVendorList').length, 0);
});
await t('廠商名單讀取失敗：不出現、不顯示錯誤', async () => { await sameAsMain('名單失敗', { vendors: 'error' }); });
await t('廠商名單是空的、或全部都已停用：不出現', async () => {
  await sameAsMain('空名單', { rows: [] });
  await sameAsMain('全停用', { rows: [{ id: 'EW-3', name: '已停用的示範廠商', state: 'off' }] });
  await sameAsMain('名單格式不對', { rows: null });
});
await t('沒有工程部權限（營運部、財務部）：整頁表單進不來，一個廠商相關的請求都不會送；他們看到的畫面不變', async () => {
  for (const who of ['ops', 'fin']) {
    const { ctx, b } = await setup(who);
    assert.equal(b.v.edit, false, who);
    const out = await Forms.page(mkEnv(b, ctx, { id: PID }));
    assert.ok(!out.html.includes('vpick') && !out.html.includes('從廠商名單挑') && !out.html.includes('name="vendor"'), who);
    assert.equal(callsOf('engExtMe') + callsOf('engVendorList'), 0, who + ' 沒有讀 engExtMe／廠商名單');
    assert.deepEqual(await Forms.loadVendorNames(mkEnv(b, ctx, {})), [], who);
    assert.equal(callsOf('engExtMe') + callsOf('engVendorList'), 0);
  }
});
await t('其他表單不受影響：缺失表單的「哪個廠商要修」仍是純文字框；日誌、請款等表單沒有挑選區', async () => {
  const { ctx, b } = await setup('eng1');
  const env = mkEnv(b, ctx, { id: PID });
  for (const [name, def] of Object.entries(Forms.FORMS)) {
    if (name === 'chg-new' || name === 'chg-edit') continue;
    let h = '';
    try { h = def.html(env, {}) || ''; } catch (_) { continue; }
    assert.ok(!/vpick|從廠商名單挑/.test(String(h)), name);
  }
  assert.equal(callsOf('engVendorList'), 0);
});

/* ═════════════ 挑一家 → 文字框、送出的 vendor ═════════════ */
await t('挑一家：名稱填進文字框（截到 40 字）、名單收起來、標出挑的那格；還可以再手改；送出的 payload.vendor 是文字框的值（不帶 vendor_id）', async () => {
  const { ctx, b } = await setup('eng1');
  const env = mkEnv(b, ctx, { id: PID });
  const def = Forms.FORMS['chg-new'];
  const d = await def.load(env);
  const root = parse(def.html(env, d));
  const input = root.querySelector('input[name="vendor"]');
  const list = root.querySelector('.eng-vpick-list');
  assert.ok(input && list && list.hidden);
  assert.equal(Forms.toggleVendorPick(root), true); assert.equal(list.hidden, false); assert.equal(root.querySelector('[data-act="chg-vpick-toggle"]').getAttribute('aria-expanded'), 'true');
  assert.equal(Forms.toggleVendorPick(root), false); assert.equal(list.hidden, true);
  Forms.toggleVendorPick(root);
  assert.equal(Forms.pickVendor(root, '示範冷氣工程'), true);
  assert.equal(input.value, '示範冷氣工程'); assert.equal(U.read(root).vendor, '示範冷氣工程');
  assert.equal(list.hidden, true, '挑完收起來');
  assert.equal(root.querySelectorAll('[data-act="chg-vpick"]').filter((x) => x.classList.contains('is-on')).length, 1);
  // 挑完還可以改
  input.value = U.read(root).vendor + '（二店）';
  assert.equal(U.read(root).vendor, '示範冷氣工程（二店）');
  // 再挑另一家＝整個換掉
  assert.equal(Forms.pickVendor(root, '示範水電行'), true); assert.equal(U.read(root).vendor, '示範水電行');
  // 空名稱、找不到文字框：不動
  assert.equal(Forms.pickVendor(root, ''), false); assert.equal(Forms.pickVendor(parse('<div></div>'), 'x'), false);
  assert.equal(U.read(root).vendor, '示範水電行');
  // 送出
  const vals = Object.assign({ title: '加一組插座（挑廠商）', dir: 'plus', amt: '3200', days: '1' }, { vendor: U.read(root).vendor });
  assert.equal(def.missing(vals, d, { ok: 0 }), '', '挑完廠商欄就算填了');
  const res = await def.submit(vals, env, d, { ids: [] }, { id: (p) => S.newId(p), reqId: S.newReq() });
  assert.equal(res.ok, true, JSON.stringify(res));
  const create = calls.filter((c) => c.action === 'engChangeCreate').pop().payload;
  assert.equal(create.vendor, '示範水電行'); assert.equal(create.vendor_id, undefined); assert.ok(!('vendor_id' in create));
  // 手改過的名稱照送
  const vals2 = Object.assign({}, vals, { title: '另一張', vendor: '示範冷氣工程（二店）' });
  const res2 = await def.submit(vals2, env, d, { ids: [] }, { id: (p) => S.newId(p), reqId: S.newReq() });
  assert.equal(res2.ok, true, JSON.stringify(res2));
  assert.equal(calls.filter((c) => c.action === 'engChangeCreate').pop().payload.vendor, '示範冷氣工程（二店）');
  // 超過 40 字的名稱（名單上就已經截過；直接餵進 pickVendor 也截）
  Forms.pickVendor(root, '甲'.repeat(60));
  assert.equal([...U.read(root).vendor].length, 40);
});
await t('表單殼接線：forms.js 的 click 處理接上 chg-vpick-toggle／chg-vpick，挑完走 onChange（存草稿、更新底部那句話）', () => {
  const src = fs.readFileSync(new URL('../modules/eng-shared/forms.js', import.meta.url), 'utf8');
  assert.ok(/act === 'chg-vpick-toggle'[\s\S]{0,120}toggleVendorPick\(box\)/.test(src));
  assert.ok(/act === 'chg-vpick'[\s\S]{0,160}pickVendor\(box, a\.getAttribute\('data-v'\)\)\) onChange\(\)/.test(src));
  assert.ok(/'chg-new': \{[\s\S]{0,200}load: withVendors\(projectOf\)/.test(src) && /'chg-edit': \{[\s\S]{0,200}load: withVendors\(/.test(src));
  assert.ok(!/vendor_id\s*[:=]/.test(src.slice(src.indexOf('變更單「從廠商名單挑」'), src.indexOf('const chgMissing'))), '變更單這一塊不組任何 vendor_id');
  assert.ok(!/vendor_id/.test(src.slice(src.indexOf("'chg-new': {"), src.indexOf("'chg-void': {"))), '開單、改單的 submit 不帶 vendor_id');
});
await t('後端不動：變更單的 vendor 欄仍是文字（≤40 字）：存 40 字可以、41 字被擋', async () => {
  const { ctx, b } = await setup('eng1');
  const ok40 = await S.createChange(PID, { id: S.newId('EC'), title: '四十字廠商', dir: 'plus', amt: '100', vendor: '甲'.repeat(40), days: 0 });
  assert.equal(ok40.ok, true, JSON.stringify(ok40));
  const bad41 = await S.createChange(PID, { id: S.newId('EC'), title: '四十一字廠商', dir: 'plus', amt: '100', vendor: '甲'.repeat(41), days: 0 });
  assert.equal(bad41.ok, false);
  assert.ok(ctx && b);
});

console.log(`eng-change-vendor-pick：通過 ${passed}、失敗 ${failed}`);
for (const f of failures) console.error('FAIL ' + f.name + '\n  ' + (f.err && f.err.stack ? f.err.stack.split('\n').slice(0, 14).join('\n  ') : f.err));
process.exit(failed ? 1 : 0);
