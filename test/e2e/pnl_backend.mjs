#!/usr/bin/env node
/**
 * 損益原生化 P3：本機起一個「真的」損益後端給 e2e／手動測試用（不連任何正式系統）。
 *   node test/e2e/pnl_backend.mjs <port>
 * 用 ~/dzy-minikit 的 kit 執行器載入 ~/mala-pnl-auto/gas（依 ~/dzy-minikit/apps/pnl/app.json 的清單）＋測試輔助函式，
 * 資料放暫存資料夾（每次全新）：初始化、載入光復種子、加一家測試店 S02、建 2026-08 草稿＋寫入裁判明細（假資料，來自損益 repo 的測試 fixture）。
 * 金鑰是測試用假值 PNL_DZY_KEY=test-dzy-key-0123456789abcdef（pnl_mock.py 用同一把）。印出「READY <port>」後常駐。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const HOME = os.homedir();
// 後端執行器：環境變數 DZY_KIT_DIR（分支測試用）> ~/dzy-minikit
const KIT = process.env.DZY_KIT_DIR || path.join(HOME, 'dzy-minikit');
// 損益系統開發副本：環境變數 PNL_AUTO_DIR > ~/mala-pnl-auto（MacBook）> ~/dev/mala-pnl-auto（mini，docs/path-map.md）
const PNL = [process.env.PNL_AUTO_DIR, path.join(HOME, 'mala-pnl-auto'), path.join(HOME, 'dev', 'mala-pnl-auto')].filter(Boolean).find((d) => fs.existsSync(path.join(d, 'gas'))) || path.join(HOME, 'mala-pnl-auto');
const KEY = 'test-dzy-key-0123456789abcdef';
const port = Number(process.argv[2] || 18804);

const real = JSON.parse(fs.readFileSync(path.join(KIT, 'apps/pnl/app.json'), 'utf8'));
const gas = real.gasSource.map((p) => (/^~\/mala-pnl-auto\//.test(p) ? path.join(PNL, p.replace(/^~\/mala-pnl-auto\//, '')) : path.join(HOME, p.replace(/^~\//, ''))));
gas.push(path.join(KIT, 'test/apps/pnl-fixtures/TestHelpers.js'));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pnl-e2e-app-'));
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'pnl-e2e-data-'));
fs.writeFileSync(path.join(dir, 'app.json'), JSON.stringify({ name: 'pnl', port, path: '/pnl', dataDir: data, gas, props: real.props || ['PNL_DZY_KEY'], tz: 'Asia/Taipei', maxBodyBytes: 4194304, files: { dir: 'files' } }));

// PNL_E2E_STORE_INV=1：假的門市營運盤點端（庫存盤點 e2e 用；光復 MDGF 每個月都有一次完成盤點，全部假資料、假金鑰）
const storeInv = {};
if (process.env.PNL_E2E_STORE_INV === '1') {
  const inv = http.createServer((req, res) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => { const j = JSON.parse(b);
    if (j.svcKey !== 'test-store-inv-key') { res.statusCode = 403; res.end('{"ok":false,"error":"FORBIDDEN"}'); return; }
    const finish = j.store === 'MDGF' ? { id: 1, at: j.month + '-28T12:00:00Z', total: 1540, cats: [{ name: '蔬菜', total: 420 }, { name: '火鍋料', total: 1000 }, { name: '包材', total: 120 }] } : null;
    res.end(JSON.stringify({ ok: true, data: { store: j.store, month: j.month, finish } })); }); });
  await new Promise((x) => inv.listen(0, '127.0.0.1', x));
  inv.unref();
  Object.assign(storeInv, { GAS_PROP_PNL_STORE_INV_KEY: 'test-store-inv-key', GAS_PROP_PNL_STORE_INV_URL: 'http://127.0.0.1:' + inv.address().port + '/inv' });
}

const { loadApp } = require(path.join(KIT, 'kit/lib/config'));
const { createRunner } = require(path.join(KIT, 'kit/runner/server'));
const cfg = loadApp(dir, { MINIKIT_DATA_DIR: data, MINIKIT_PORT: String(port), GAS_PROP_PNL_DZY_KEY: KEY, ...storeInv, ...(process.env.PNL_E2E_HQ === '1' ? { GAS_PROP_PNL_PAYROLL_UNITS: 'S30' } : {}),
  // PNL_E2E_DAILY=1：開「當日損益」（光復）＋假的 POS 推送金鑰，讓 e2e 能用 posDaily 寫入逐日營業額、拿真後端算出的 getDailyPnl 回應
  ...(process.env.PNL_E2E_DAILY === '1' ? { GAS_PROP_PNL_DAILY_UNITS: 'S01', GAS_PROP_PNL_PUSH_KEY: 'test-push-key-0123456789ABCDEFGH' } : {}) });
const r = createRunner(dir, { config: cfg, log: () => {} });
await r.listen(port);
await r.runGas('initSystem');
await r.runGas('loadStoreSeed_S01_');
await r.runGas('__testAddStore', 'S02');
// 2026-08 光復：建草稿（直接跑工作佇列那段邏輯）＋裁判明細
const post = (b) => fetch('http://127.0.0.1:' + port + '/pnl/api', { method: 'POST', body: JSON.stringify(b) }).then((x) => x.json());
const q = await post({ action: 'dzyProxy', key: KEY, level: 'admin', account: 'SEED', operator: 'seed', inner: 'createDraft', payload: { store_id: 'S01', month: '2026-08', client_id: 'seed-draft-0001' } });
if (q.ok && q.data && q.data.queued) { const j = await r.runGas('pnlJobClaim_'); await r.runGas('pnlJobRun_', j.job_id, {}); }
const fx = JSON.parse(fs.readFileSync(path.join(PNL, 'test/fixtures/202608-S01.json'), 'utf8'));
await r.runGas('__testAppendEntries', fx.entries);
// PNL_E2E_HQ=1：多一個小辛辣總部（S30）＋假薪資端（本月損益的 e2e 用，全部假資料）
if (process.env.PNL_E2E_HQ === '1') {
  await r.runGas('__testAddStore', 'S30');
  const rows = { base_ft: 36000, bonus_sales: 12000, bonus_proj: 2000, co_labor: 3100, co_health: 1700, co_pension: 2200 };
  const pay = http.createServer((req, res) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => { const j = JSON.parse(b);
    if (process.env.PNL_E2E_PAY_DOWN && fs.existsSync(process.env.PNL_E2E_PAY_DOWN)) { res.statusCode = 500; res.end('x'); return; }   // 這個檔案在＝假薪資端壞掉
    res.end(JSON.stringify({ ok: true, ym: j.ym, store: j.store, rows, support: {}, as_of: '11/30', days_elapsed: 30 })); }); });
  await new Promise((x) => pay.listen(0, '127.0.0.1', x));
  pay.unref();
  await r.runGas('__testAddPayrollConnector', 'http://127.0.0.1:' + pay.address().port + '/p', 'k');
}
// PNL_E2E_MZT=1：多一家墨竹亭（S21），本月寫入系統帶入的營業額（A001 備註帶收款別附記）；光復本月也寫五筆系統帶入（沒有附記）。全部假資料
if (process.env.PNL_E2E_MZT === '1') {
  await r.runGas('__testAddStore', 'S21');
  const month = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 7);
  const note = 'through_date=' + month + '-01；days_covered=1；';
  const pay = 'pay11=v1|cash:13500|card:2000|lp:3000|lpo:500|fp:1200|ue:2300|jkp:0|jko:0|qy:0|qyo:0|misc:0；';
  const row = (store, acc, amount, text) => ({ row_id: 'mzt-' + store + '-' + acc, store_id: store, month, acc_id: acc, amount, split_months: 1, source: '匯入:POS自動', note: text, attach_url: '', created_by: '', created_at: '', void: false });
  await r.runGas('__testAppendEntries', ['A001', 'A002', 'A003', 'A004', 'A005'].map((a, i) => row('S21', a, i ? 0 : 22500, i ? note + '墨竹亭每日營收表' : note + pay + '墨竹亭每日營收表'))
    .concat([row('S21', 'A070', 3000, note + '墨竹亭每日營收表')], ['A001', 'A002', 'A003', 'A004', 'A005'].map((a, i) => row('S01', a, (i + 1) * 1000, note + 'POS自動採集'))));
}
// 排隊工作（建立草稿／立即拉取／建上月草稿）：用 mini 正式的 jobs.js 每秒撿一次單（沒有連接器就不連網）
const { createJobs } = require(path.join(KIT, 'apps/pnl/jobs.js'));
// 本月損益的 e2e 要有每日更新帶入的薪資：凌晨跑測試時，把工作程式的時鐘往後撥到同一天 06:30 以後
const early = process.env.PNL_E2E_HQ === '1' && (Date.now() + 8 * 3600000) % 86400000 < 7 * 3600000 ? 7 * 3600000 : 0;
const jobs = createJobs({ now: () => Date.now() + early, runGas: r.runGas, env: { PNL_JOBS_ON: '1' }, log: () => {}, setTimer: (fn, ms) => { const t = setTimeout(fn, ms); return { clear: () => clearTimeout(t) }; } });
await jobs.ready;
setInterval(() => { jobs._.drainQueue(); }, 1000);
// 結束時刪掉暫存資料夾（夜審 #14：不在 $TMPDIR 累積）
const cleanup = () => { try { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(data, { recursive: true, force: true }); } catch (_) { /* 盡力 */ } };
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { cleanup(); process.exit(0); });
process.on('exit', cleanup);
console.log('READY ' + port);
