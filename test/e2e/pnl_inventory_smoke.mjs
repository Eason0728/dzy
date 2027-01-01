#!/usr/bin/env node
/**
 * 庫存盤點（2026-12-07）整合實跑：本機起一個「真的」損益後端（同 pnl_backend.mjs 的做法，kit 執行器＋暫存資料夾＋假金鑰），
 * 從 HTTP 走 dzyProxy（跟管理系統代轉同一條路）實際操作，逐項比對手算。不連任何正式系統、不碰正式資料庫。
 *   PNL_AUTO_DIR=<損益分支> DZY_KIT_DIR=<minikit 分支> node test/e2e/pnl_inventory_smoke.mjs [port]
 * 手算：總部 S10，2026-10
 *   食材：牛肉 250×3.5＝875、高麗菜 40×10＝400 → 1,275；包材：外帶盒 2.5×120＝300、筷子 0.35×1000＝350 → 650；合計 1,925
 *   期初 食材 2,000、包材 500 → 食材組＝2,000−1,275＝725、包材組＝500−650＝−150
 *   定稿 2026-10 → 2026-11：上月欄帶 1,275／650（上月結轉）；品項帶入、數量清空；牛肉填 2 → 500（比上月 −61% 標黃）
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const HOME = os.homedir();
const KIT = process.env.DZY_KIT_DIR || path.join(HOME, 'dzy-minikit');
const PNL = process.env.PNL_AUTO_DIR || path.join(HOME, 'dev', 'mala-pnl-auto');
const KEY = 'test-dzy-key-0123456789abcdef';
const port = Number(process.argv[2] || 18931);
if ([8796, 8799, 8803, 8804].includes(port)) throw new Error('不能用正式埠');

const real = JSON.parse(fs.readFileSync(path.join(KIT, 'apps/pnl/app.json'), 'utf8'));
const gas = real.gasSource.map((p) => path.join(PNL, p.replace(/^~\/mala-pnl-auto\//, '')));
gas.push(path.join(KIT, 'test/apps/pnl-fixtures/TestHelpers.js'));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pnl-inv-app-'));
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'pnl-inv-data-'));
fs.writeFileSync(path.join(dir, 'InvHelpers.js'), `function __invSetType(id, type) {
  var sh = SpreadsheetApp.getActive().getSheetByName('門市');
  var v = sh.getDataRange().getValues(), ti = v[0].indexOf('類型');
  for (var r = 1; r < v.length; r++) if (v[r][0] === id) sh.getRange(r + 1, ti + 1).setValue(type);
  if (typeof invalidateTableCache_ === 'function') invalidateTableCache_();
  return { ok: true };
}`);
gas.push(path.join(dir, 'InvHelpers.js'));
fs.writeFileSync(path.join(dir, 'app.json'), JSON.stringify({ name: 'pnl', port, path: '/pnl', dataDir: data, gas, props: real.props, tz: 'Asia/Taipei', maxBodyBytes: 4194304, files: { dir: 'files' } }));
const cleanup = () => { try { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(data, { recursive: true, force: true }); } catch (_) { /* 盡力 */ } };
process.on('exit', cleanup);

const { loadApp } = require(path.join(KIT, 'kit/lib/config'));
const { createRunner } = require(path.join(KIT, 'kit/runner/server'));
const cfg = loadApp(dir, { MINIKIT_DATA_DIR: data, MINIKIT_PORT: String(port), GAS_PROP_PNL_DZY_KEY: KEY });
const r = createRunner(dir, { config: cfg, log: () => {} });
await r.listen(port);
await r.runGas('initSystem');
await r.runGas('loadStoreSeed_S01_');
await r.runGas('__testAddStore', 'S10');
await r.runGas('__invSetType', 'S10', '總部');

let fails = 0;
const ok = (cond, label, got) => { console.log((cond ? 'PASS ' : 'FAIL ') + label + (cond ? '' : '  → ' + JSON.stringify(got))); if (!cond) fails++; };
const call = async (inner, payload, level) => {
  const res = await fetch('http://127.0.0.1:' + port + '/pnl/api', { method: 'POST', body: JSON.stringify({ action: 'dzyProxy', key: KEY, level: level || 'admin', account: 'E2E', operator: 'e2e', inner, payload }) });
  const j = await res.json();
  if (!j.ok) throw new Error(inner + ' ' + JSON.stringify(j));
  return j.data;
};
const save = (month, p, level) => call('saveInventory', Object.assign({ store_id: 'S10', month }, p), level);
const live = async (month) => ((await call('getMonth', { store_id: 'S10', month })).entries || []).filter((e) => e.void !== true);
const M1 = '2026-10', M2 = '2026-11';

try {
  let s = await call('getInventory', { store_id: 'S10', month: M1 });
  ok(s.mode === 'hq', '總部 S10 是自己盤（hq）', s.mode);
  const food = s.options.filter((o) => o.kind === 'pair' && /食材/.test(o.name))[0], pack = s.options.filter((o) => o.kind === 'pair' && /包材/.test(o.name))[0];
  ok(food && pack, '下拉選單有食材、包材兩組（顯示名稱：' + (food && food.name) + '、' + (pack && pack.name) + '）', s.options);
  s = await save(M1, { op: 'saveCat', name: '食材', acc_id: food.acc_id });
  s = await save(M1, { op: 'saveCat', name: '包材', acc_id: pack.acc_id });
  const [cf, cp] = s.cats.map((c) => c.cat_id);
  await save(M1, { op: 'saveItem', cat_id: cf, name: '牛肉', unit: '公斤', price: 250, qty: 3.5, note: '冷凍庫' });
  await save(M1, { op: 'saveItem', cat_id: cf, name: '高麗菜', unit: '顆', price: 40, qty: 10 });
  await save(M1, { op: 'saveItem', cat_id: cp, name: '外帶盒', unit: '個', price: 2.5, qty: 120 });
  s = await save(M1, { op: 'saveItem', cat_id: cp, name: '筷子', unit: '雙', price: 0.35, qty: 1000 }, 'write');
  ok(JSON.stringify(s.cats.map((c) => c.total)) === '[1275,650]' && s.total === 1925, '分類合計 1,275／650、合計 1,925', [s.cats.map((c) => c.total), s.total]);
  let e = await live(M1);
  const now = (acc) => e.filter((x) => x.acc_id === acc).map((x) => [x.amount, x.source]);
  ok(JSON.stringify(now(food.acc_id)) === '[[1275,"庫存盤點"]]' && JSON.stringify(now(pack.acc_id)) === '[[650,"庫存盤點"]]', '寫進本月損益：本月庫存盤點 1,275／650（來源 庫存盤點）', [now(food.acc_id), now(pack.acc_id)]);
  const lastF = s.groups.filter((g) => g.now_id === food.acc_id)[0].last_id, lastP = s.groups.filter((g) => g.now_id === pack.acc_id)[0].last_id;
  await save(M1, { op: 'setOpening', now_id: food.acc_id, amount: 2000 });
  s = await save(M1, { op: 'setOpening', now_id: pack.acc_id, amount: 500 });
  const m1 = await call('getMonth', { store_id: 'S10', month: M1 });
  ok(m1.result.accounts[lastF] === 2000 && m1.result.accounts[food.acc_id] === -1275, '食材組：上月 2,000、本月 −1,275（扣項）', [m1.result.accounts[lastF], m1.result.accounts[food.acc_id]]);
  ok(m1.inventory && m1.inventory.driven[food.acc_id] === '庫存盤點', 'getMonth 帶 inventory（本月損益畫面把兩格改唯讀）', m1.inventory);
  const fin = await call('finalize', { store_id: 'S10', month: M1, zero_confirm: m1.result.pending });
  ok(fin.status === '定稿', '2026-10 定稿', fin);
  let locked = '';
  try { await save(M1, { op: 'saveItem', cat_id: cf, name: '豬肉', price: 1, qty: 1 }); } catch (x) { locked = String(x.message); }
  ok(/LOCKED/.test(locked), '定稿後不能改（LOCKED）', locked);

  s = await call('getInventory', { store_id: 'S10', month: M2 });
  ok(s.template_from === M1 && !s.materialized, '2026-11 沿用 2026-10 的分類與品項', [s.template_from, s.materialized]);
  ok(s.cats[0].items.every((i) => i.qty === null) && s.cats[0].items[0].price === 250 && s.cats[0].items[0].unit === '公斤', '品項與單價帶入、數量清空', s.cats[0].items);
  ok(s.groups.filter((g) => g.now_id === food.acc_id)[0].last_amount === 1275, '上月庫存盤點＝1,275（跟 10 月本月庫存盤點同數）', s.groups);
  const tplBeef = s.cats[0].items[0];
  s = await save(M2, { op: 'saveItem', item_id: tplBeef.item_id, base_ver: tplBeef.ver, cat_id: s.cats[0].cat_id, name: '牛肉', unit: '公斤', price: 250, qty: 2, note: '冷凍庫' });
  let stale = '';
  try { await save(M2, { op: 'saveItem', item_id: tplBeef.item_id, base_ver: tplBeef.ver, cat_id: s.cats[0].cat_id, name: '牛肉', unit: '公斤', price: 250, qty: 9, note: '冷凍庫' }); } catch (x) { stale = String(x.message); }
  ok(/CONFLICT/.test(stale), '拿舊版本再存同一品項 → CONFLICT（不靜默覆蓋）', stale);
  e = await live(M2);
  const lastOf = (acc) => e.filter((x) => x.acc_id === acc).map((x) => [x.amount, x.source]);
  ok(JSON.stringify(lastOf(lastF)) === '[[1275,"上月結轉"]]' && JSON.stringify(lastOf(lastP)) === '[[650,"上月結轉"]]', '2026-11 上月欄：1,275／650（上月結轉）', [lastOf(lastF), lastOf(lastP)]);
  ok(s.cats[0].total === 500 && s.cats[0].diff_warn === true, '牛肉 2 → 食材 500，比上月 1,275 差超過 30% 標黃', s.cats[0]);
  const m2 = await call('getMonth', { store_id: 'S10', month: M2 });
  ok(m2.result.accounts[lastF] === 1275 && m2.result.accounts[food.acc_id] === -500, '2026-11 食材組：1,275−500＝775', [m2.result.accounts[lastF], m2.result.accounts[food.acc_id]]);
  ok(m2.result.accounts[lastP] === 0, '包材本月沒盤 → 這一組只有上月一格，不算（0）', m2.result.accounts[lastP]);
  await call('unlock', { store_id: 'S10', month: M1, reason: '整合實跑' });
  s = await save(M1, { op: 'saveItem', cat_id: cf, name: '豬肉', price: 100, qty: 1 });
  ok(s.cats[0].total === 1375, '解除定稿後可以改（食材 1,375）', s.cats[0].total);
  const m1b = await call('getMonth', { store_id: 'S10', month: M1 });
  const fin2 = await call('finalize', { store_id: 'S10', month: M1, zero_confirm: m1b.result.pending });
  ok(fin2.status === '定稿', '2026-10 重新定稿', fin2);
  e = await live(M2);
  ok(JSON.stringify(lastOf(lastF)) === '[[1375,"上月結轉"]]', '2026-11（草稿）上月欄跟著更新成 1,375', lastOf(lastF));

  // 2026-12-30：上月有庫存、本月沒盤 → 不能定稿；真的沒盤點填估計值；自己填兩格的單位用 replaceEntry 標
  const tryFin = async (store) => { try { const g = await call('getMonth', { store_id: store, month: M2 }); return (await call('finalize', { store_id: store, month: M2, zero_confirm: g.result.pending })).status; } catch (x) { return String(x.message); } };
  const blocked = await tryFin('S10');
  ok(/BAD_STATE/.test(blocked) && /包材/.test(blocked) && /可以在那一頁填估計金額/.test(blocked), '2026-11 包材沒盤 → 定稿被擋，說明可以填估計金額', blocked);
  s = await save(M2, { op: 'setEstimate', now_id: pack.acc_id, amount: 600 });
  ok(s.groups.filter((g) => g.now_id === pack.acc_id)[0].now_estimate === 600, '庫存盤點分頁填估計金額 600', s.groups);
  const m2e = await call('getMonth', { store_id: 'S10', month: M2 });
  ok(m2e.result.accounts[pack.acc_id] === -600 && JSON.stringify(m2e.inventory_estimates) === JSON.stringify([{ acc_id: pack.acc_id, carried: false }]), '本月損益：包材 −600、標示估計值', [m2e.result.accounts[pack.acc_id], m2e.inventory_estimates]);
  const fin3 = await tryFin('S10');
  ok(fin3 === '定稿', '填了估計值就能定稿', fin3);
  await call('addEntry', { entry: { store_id: 'S01', month: M1, acc_id: 'A021', amount: 8000, split_months: 1, note: '', attach_url: '' } });
  await call('addEntry', { entry: { store_id: 'S01', month: M2, acc_id: 'A065', amount: 100, split_months: 1, note: '', attach_url: '' } });   // 建 11 月草稿
  const b1 = await tryFin('S01');
  ok(/BAD_STATE/.test(b1) && /請先把 2026 年 10 月 定稿/.test(b1), '自己填的單位：上月 8,000、本月兩格空白 → 擋', b1);
  const add = await call('addEntry', { entry: { store_id: 'S01', month: M2, acc_id: 'A021', amount: 7000, split_months: 1, note: '', attach_url: '' } });
  await call('replaceEntry', { store_id: 'S01', month: M2, acc_id: 'A021', row_id: add.row_id, amount: 7000, estimate: true });
  const m3 = await call('getMonth', { store_id: 'S01', month: M2 });
  ok(JSON.stringify(m3.inventory_estimates) === '[{"acc_id":"A021","carried":false}]', '「標成估計值」經代轉存得進去', m3.inventory_estimates);
  // 估計值之後上個月才補盤 → 估計值讓給結轉
  const O1 = '2026-08', O2 = '2026-09';
  await call('addEntry', { entry: { store_id: 'S01', month: O1, acc_id: 'A065', amount: 100, split_months: 1, note: '', attach_url: '' } });
  await call('addEntry', { entry: { store_id: 'S01', month: O2, acc_id: 'A020', amount: 1234, split_months: 1, note: '', attach_url: '', estimate: true } });
  await call('addEntry', { entry: { store_id: 'S01', month: O2, acc_id: 'A021', amount: 20000, split_months: 1, note: '', attach_url: '' } });
  await call('addEntry', { entry: { store_id: 'S01', month: O1, acc_id: 'A021', amount: 8000, split_months: 1, note: '', attach_url: '' } });
  await call('addEntry', { entry: { store_id: 'S01', month: O1, acc_id: 'A020', amount: 5000, split_months: 1, note: '', attach_url: '' } });
  const o1 = await call('getMonth', { store_id: 'S01', month: O2 });
  ok(o1.opening_missing.length === 1 && o1.opening_missing[0].outdated.to === 8000, '上月格是估計值、上月後來補盤 → 提醒並擋', o1.opening_missing);
  await call('finalize', { store_id: 'S01', month: O1, zero_confirm: (await call('getMonth', { store_id: 'S01', month: O1 })).result.pending });
  const o2 = await call('getMonth', { store_id: 'S01', month: O2 });
  ok(o2.result.accounts.A020 === 8000 && !o2.opening_missing && o2.inventory_estimates.length === 0, '上月定稿後估計值換成 8,000', [o2.result.accounts.A020, o2.opening_missing]);
} catch (x) {
  fails++;
  console.log('FAIL 例外：' + (x && x.message));
}
console.log(fails ? fails + ' 項失敗' : '全部通過');
await r.close();
process.exit(fails ? 1 : 0);
