/**
 * 損益試算模組（2026-10-24；2026-11-03 原生化 P3 拿掉 iframe 轉接測試）：回傳還原成 {ok,data} 形狀；
 * manifest 合規、分頁與 bridge 一致、白名單與 dryrun／Auth.gs 一致、首頁提醒文字。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { toPageResult, PNL_PAGES, PNL_ACTIONS, currentMonth, buildAlerts } from '../modules/pnl/bridge.js';
import manifest from '../modules/pnl/manifest.js';
import { validateManifest } from '../platform/manifest-check.js';
import { READ_ACTIONS, WRITE_ACTIONS } from '../platform/dryrun.js';

let n = 0;
const t = (name, fn) => { fn(); n++; console.log('PASS ' + name); };

t('成功：取損益後端的內層 data', () => {
  assert.deepEqual(toPageResult({ ok: true, data: { data: { stores: [1] } } }), { ok: true, data: { stores: [1] } });
  assert.deepEqual(toPageResult({ ok: true, data: {} }), { ok: true, data: null });
});
t('損益後端錯誤：碼原樣、訊息用後端的中文', () => {
  assert.deepEqual(toPageResult({ ok: false, error: 'FORBIDDEN', data: { message: '沒有權限' } }), { ok: false, error: 'FORBIDDEN', message: '沒有權限' });
  assert.deepEqual(toPageResult({ ok: false, error: 'LOCKED' }), { ok: false, error: 'LOCKED', message: 'LOCKED' });
});
t('代轉層錯誤：401→AUTH、其他→BUSY；試跑攔下的寫入不當成功', () => {
  assert.deepEqual(toPageResult({ ok: false, error: '登入已過期', status: 401 }), { ok: false, error: 'AUTH', message: '登入已過期' });
  assert.deepEqual(toPageResult({ ok: false, error: '沒有權限', status: 403 }), { ok: false, error: 'BUSY', message: '沒有權限' });
  assert.deepEqual(toPageResult({ ok: false, error: '網路連線失敗' }), { ok: false, error: 'BUSY', message: '網路連線失敗' });
  assert.equal(toPageResult({ ok: true, dryrun: true, data: { dryRun: true } }).ok, false);
  assert.equal(toPageResult(null).ok, false);
});
t('manifest：財務部門、backend＝ns、keepAlive 30 分鐘、驗證通過', () => {
  const r = validateManifest(manifest);
  assert.ok(r.ok !== false && !(r.errors && r.errors.length), JSON.stringify(r));
  assert.equal(manifest.dept, 'fin');
  assert.equal(manifest.ns, 'pnl');
  assert.equal(manifest.backend, 'pnl');
  assert.equal(manifest.name, '損益試算');
  assert.equal(manifest.keepAlive, 30 * 60 * 1000);
  assert.deepEqual(manifest.requires, ['pnl.read', 'pnl.write', 'pnl.admin']);
});
t('分頁：manifest.views 與 PNL_PAGES 一致；看級看得到本月損益、庫存盤點與比較走勢、設定只給管', () => {
  assert.deepEqual(manifest.views.map((v) => [v.id, v.name]), PNL_PAGES);
  const canSee = (perm) => manifest.views.filter((v) => v.requires.includes(perm)).map((v) => v.id);
  assert.deepEqual(canSee('pnl.read'), ['month', 'inventory', 'dashboard']);
  assert.ok(!canSee('pnl.write').includes('settings'));
  assert.equal(canSee('pnl.admin').length, 4);
});
t('白名單：bridge PNL_ACTIONS ＝ dryrun 讀＋寫；Auth.gs 兩份清單與 dryrun 逐字一致', () => {
  assert.deepEqual(PNL_ACTIONS.slice().sort(), READ_ACTIONS.pnl.concat(WRITE_ACTIONS.pnl).sort());
  const gs = fs.readFileSync(new URL('../apps-script/platform/Auth.gs', import.meta.url), 'utf8');
  const grab = (name) => {
    const block = gs.slice(gs.indexOf('var ' + name + ' = {'));
    const m = block.match(/\n  pnl: (\[[\s\S]*?\])/);
    return JSON.parse(m[1].replace(/'/g, '"'));
  };
  assert.deepEqual(grab('PROXY_READ_ACTIONS'), READ_ACTIONS.pnl);
  assert.deepEqual(grab('PROXY_WRITE_ACTIONS'), WRITE_ACTIONS.pnl);
});
t('舊網址都有新的去處', () => {
  ['pending', 'food', 'labor', 'controllable', 'uncontrollable', 'revenue', 'import'].forEach((id) => {
    const to = manifest.viewAliases[id];
    assert.ok(to && manifest.views.some((v) => v.id === to.split('?')[0]), id);
  });
});
t('首頁提醒：只列還缺的單位，文字含店名與月份', () => {
  assert.equal(currentMonth(Date.UTC(2026, 9, 31, 17, 0)), '2026-11');   // 台北 11/1 01:00
  assert.deepEqual(buildAlerts([{ store_id: 'S01', name: '新竹光復', count: 2 }, { store_id: 'S02', name: '台中美村', count: 0 }], '2026-10'),
    [{ level: 'warn', text: '新竹光復 10 月損益還缺 2 項', view: 'month', params: { store: 'S01' } }]);
});
console.log(`pnl-module：${n} 項全部通過`);
