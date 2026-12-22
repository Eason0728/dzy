// node test/apv-cfg-ui.test.mjs —— 核決權限（views/thr.js）、差旅設定（views/tcfg.js）改外觀（2026-12-22）後，「存出去的內容一個欄位都沒變」。
// 做法：用假 DOM 跑 mountThr／mountTcfg，照使用者的操作送事件（打字、選下拉／點按鈕、按儲存），攔下 apvThresholdSave／apvTravelCfgSave 的 payload，
// 跟「改版前（9a290c4）同樣操作送出的 payload」逐欄比（下面 GOLDEN_* 是用改版前的程式跑同一份操作錄下來的）。
// 要自己再對一次：APV_CFG_ROOT=<改版前的 worktree 路徑> node test/apv-cfg-ui.test.mjs（預設用這份 repo）——同一份測試在兩邊都要全過。
// ⚠ 全部假資料（金額、地標、座標都是虛構）。
'use strict';

import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

let passed = 0, failed = 0;
const ok = (c, l, extra) => { if (c) { passed++; console.log('PASS: ' + l); } else { failed++; console.error('FAIL: ' + l + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); } };
const eq = (a, b, l) => ok(JSON.stringify(a) === JSON.stringify(b), l, { got: a, want: b });

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.APV_CFG_ROOT ? path.resolve(process.env.APV_CFG_ROOT) : path.resolve(HERE, '..');
const imp = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

globalThis.document = { createElement: () => ({ innerHTML: '' }) };   // 只給 save() 的確認框用（widgets.domOf）
globalThis.localStorage = { getItem() { return null; }, setItem() {}, removeItem() {} };
const { mountThr } = await imp('modules/approvals/views/thr.js');
const tcfg = await imp('modules/approvals/views/tcfg.js');
const { esc } = await imp('platform/fmt.js');

const tick = () => new Promise((r) => setTimeout(r, 0));
const attrs = (o) => ({ getAttribute: (k) => (k in o ? o[k] : null) });

// ── 假 DOM：只實作這兩支檔案會碰到的 ──
function mount(fn, getData, opt = {}) {
  const handlers = {};
  const rangeNodes = [];   // 每一級的「起點」字（核決權限用）
  const el = {
    innerHTML: '',
    addEventListener(t, f) { handlers[t] = f; },
    removeEventListener() {},
    querySelector(sel) { return sel === '[data-act="init"]' && el.innerHTML.includes('data-act="init"') ? { addEventListener() {} } : null; },
    querySelectorAll(sel) {
      if (sel !== '[data-role="thr-row"]') return [];
      const n = (el.innerHTML.match(/data-role="thr-row"/g) || []).length;
      while (rangeNodes.length < n) rangeNodes.push({ textContent: '' });
      return rangeNodes.slice(0, n).map((rn) => ({ querySelector: (s) => (s === '[data-role="range"]' ? rn : null) }));
    }
  };
  const calls = [];
  const toasts = [];
  const ctx = {
    fmt: { esc, datetime: (x) => String(x) },
    api: { call: async (m, action, payload) => { calls.push({ action, payload: JSON.parse(JSON.stringify(payload)) }); return opt.reply && opt.reply(action, payload) || getData(action); } },
    ui: { toast: (m, k) => toasts.push([m, k]), loading() {}, dialog: async () => 'ok' }
  };
  const unmount = fn(el, ctx);
  const clickOn = (data) => handlers.click({ target: { closest: (sel) => (data[sel] ? { getAttribute: (k) => (k in data[sel] ? data[sel][k] : null) } : null) } });
  return {
    el, calls, toasts, unmount, handlers, rangeNodes,
    click: (act, i) => clickOn({ '[data-act]': { 'data-act': act, ...(i === undefined ? {} : { 'data-i': String(i) }) } }),
    typeMax: (i, v) => handlers.input({ target: { ...attrs({ 'data-max': String(i) }), value: v } }),
    // 權限人：改版前是點按鈕（click，帶 data-pick／data-val）；改版後是下拉（change，帶 value）。兩種都走使用者實際的操作方式
    pick: (i, which, val) => {
      if (handlers.change) return handlers.change({ target: { ...attrs({ 'data-pick': which, 'data-i': String(i) }), value: val } });
      return clickOn({ '[data-pick]': { 'data-pick': which, 'data-i': String(i), 'data-val': val } });
    },
    typeFld: (f, v) => handlers.input({ target: { ...attrs({ 'data-fld': f }), value: v } }),
    typeLm: (lm, i, v, checked) => (handlers.change || handlers.input)({ target: { ...attrs({ 'data-lm': lm, 'data-i': String(i) }), value: v, checked } })
  };
}

// ══ A. 核決權限：存檔 payload 與改版前逐欄相同 ══
const THR_ROWS = [
  { seq: 1, max: 3000, store_role: 'head', hq_role: 'head' },
  { seq: 2, max: 8000, store_role: 'brand_dir', hq_role: 'head' },
  { seq: 3, max: 20000, store_role: 'gm', hq_role: 'gm' },
  { seq: 4, max: null, store_role: 'chair', hq_role: 'chair' }
];
const thrData = (extra) => (action) => (action === 'apvThresholdGet'
  ? { ok: true, data: Object.assign({ ver: 7, rows: JSON.parse(JSON.stringify(THR_ROWS)) }, extra || {}) }
  : { ok: true, data: { ver: 8, diff: [] } });
async function thrRun(steps, extra, opt) {
  const m = mount(mountThr, thrData(extra), opt);
  await tick();
  await steps(m);
  m.click('save');
  await tick(); await tick();
  const saves = m.calls.filter((c) => c.action === 'apvThresholdSave');
  m.unmount();
  return { m, saves };
}
// 改版前（9a290c4）同樣操作錄下來的 payload
const GOLDEN_THR = {
  one: { expected_ver: 7, rows: [{ seq: 1, max: 4500, store_role: 'head', hq_role: 'head' }, { seq: 2, max: 8000, store_role: 'brand_dir', hq_role: 'head' }, { seq: 3, max: 20000, store_role: 'gm', hq_role: 'gm' }, { seq: 4, max: null, store_role: 'chair', hq_role: 'chair' }] },
  two: { expected_ver: 7, rows: [{ seq: 1, max: 4500, store_role: 'head', hq_role: 'head' }, { seq: 2, max: 12000, store_role: 'brand_dir', hq_role: 'head' }, { seq: 3, max: 20000, store_role: 'gm', hq_role: 'gm' }, { seq: 4, max: null, store_role: 'chair', hq_role: 'chair' }] },
  roles: { expected_ver: 7, rows: [{ seq: 1, max: 3000, store_role: 'head', hq_role: 'head' }, { seq: 2, max: 8000, store_role: 'ceo', hq_role: 'head' }, { seq: 3, max: 20000, store_role: 'gm', hq_role: 'brand_dir' }, { seq: 4, max: null, store_role: 'chair', hq_role: 'chair' }] },
  addDel: { expected_ver: 7, rows: [{ seq: 1, max: 3000, store_role: 'head', hq_role: 'head' }, { seq: 2, max: 20000, store_role: 'gm', hq_role: 'gm' }, { seq: 3, max: 40000, store_role: 'chair', hq_role: 'chair' }, { seq: 4, max: null, store_role: 'chair', hq_role: 'chair' }] }
};
{
  let r = await thrRun(async (m) => { m.typeMax(0, '4500'); });
  eq(r.saves.length, 1, '核決權限：只改一級上限 → 打了 1 次 apvThresholdSave');
  eq(r.saves[0].payload, GOLDEN_THR.one, '★核決權限 payload（只改一級上限）與改版前逐欄相同');
  r = await thrRun(async (m) => { m.typeMax(0, '4500'); m.typeMax(1, '12000'); });
  eq(r.saves[0].payload, GOLDEN_THR.two, '★核決權限 payload（改兩級上限）與改版前逐欄相同');
  r = await thrRun(async (m) => { m.pick(1, 'store', 'ceo'); m.pick(2, 'hq', 'brand_dir'); });
  eq(r.saves[0].payload, GOLDEN_THR.roles, '★核決權限 payload（改簽核人下拉：第 2 級門市、第 3 級總部）與改版前逐欄相同');
  r = await thrRun(async (m) => { m.click('add'); m.typeMax(3, '40000'); m.click('del', 1); });
  eq(r.saves[0].payload, GOLDEN_THR.addDel, '★核決權限 payload（新增一級、刪除第 2 級）與改版前逐欄相同');
  eq(Object.keys(r.saves[0].payload).sort(), ['expected_ver', 'rows'], 'payload 只有 expected_ver、rows 兩個欄位');
  ok(r.saves[0].payload.rows.every((x) => Object.keys(x).sort().join() === 'hq_role,max,seq,store_role'), '每一列只有 seq／max／store_role／hq_role（沒有任何「起點」「範圍」欄位）');
}

// ── 下一級的起點只是顯示，不進 payload ──
{
  const m = mount(mountThr, thrData());
  await tick();
  const html0 = m.el.innerHTML;
  ok(/data-role="range">0<\/span>/.test(html0) && /data-role="range">3,001<\/span>/.test(html0) && /data-role="range">8,001<\/span>/.test(html0) && /data-role="range">20,001<\/span>/.test(html0), '起點：第 1 級 0、其餘＝上一級上限＋1（3,001／8,001／20,001）');
  ok(!/data-max="3"/.test(html0) && /id="thr-max-3" value="以上全部" disabled/.test(html0), '最後一級上限欄是停用的「以上全部」');
  m.typeMax(0, '4500');
  eq(m.rangeNodes.map((n) => n.textContent), ['0', '4,501', '8,001', '20,001'], '改第 1 級上限 → 畫面上第 2 級起點變 4,501，其他不動');
  m.typeMax(0, '');
  eq(m.rangeNodes[1].textContent, '?', '上限清空 → 下一級起點顯示 ?');
  m.typeMax(0, '4500');
  m.click('save');
  await tick(); await tick();
  const sv = m.calls.filter((c) => c.action === 'apvThresholdSave')[0];
  ok(JSON.stringify(sv.payload).indexOf('4501') === -1 && JSON.stringify(sv.payload).indexOf('3001') === -1, '★起點數字（4501、3001）不在送出的 payload 裡');
  m.unmount();
}

// ── 沒有改動／前端檢查：不打後端 ──
{
  let r = await thrRun(async () => {});
  eq(r.saves.length, 0, '沒改任何東西按儲存 → 不打 apvThresholdSave');
  r = await thrRun(async (m) => { m.typeMax(1, '2000'); });
  eq(r.saves.length, 0, '第 2 級金額比上一級小 → 前端擋、不打 apvThresholdSave');
  ok(r.m.toasts.some((t) => t[1] === 'warn' && /要比上一級大/.test(t[0])), '前端擋的提示照舊（要比上一級大）');
}

// ── 版本衝突：提示、重新讀取（與改版前相同）──
{
  const { m, saves } = await thrRun(async (x) => { x.typeMax(0, '4500'); }, undefined, { reply: (a) => (a === 'apvThresholdSave' ? { ok: false, error: 'conflict' } : null) });
  eq(saves.length, 1, '版本衝突：有送出一次');
  ok(m.toasts.some((t) => t[0] === '這張表剛被別人改過，已重新讀取最新版，請再確認' && t[1] === 'warn'), '★版本衝突提示文字與類型照舊');
  eq(m.calls.filter((c) => c.action === 'apvThresholdGet').length, 2, '版本衝突後重新讀取（apvThresholdGet 共 2 次）');
}

// ── 畫面結構（新外觀）：一張表、下拉、固定按鈕 ──
{
  const m = mount(mountThr, thrData());
  await tick();
  const h = m.el.innerHTML;
  eq((h.match(/data-role="thr-row"/g) || []).length, 4, '四級＝四列');
  eq((h.match(/<select[^>]*data-pick="store"/g) || []).length, 4, '門市下拉 4 個');
  eq((h.match(/<select[^>]*data-pick="hq"/g) || []).length, 4, '總部下拉 4 個');
  ok(!/<button[^>]*data-pick/.test(h) && (h.match(/<button/g) || []).length === 4 + 3, '沒有權限人按鈕了：只剩每列「刪除」4 顆＋新增一級／放棄修改／儲存 3 顆');
  ok(h.includes('data-act="reset"') && h.includes('>放棄修改<') && h.includes('data-act="save"') && h.includes('data-act="add"'), '放棄修改／儲存／新增一級 都在');
  ok(h.includes('門市、央廚的單') && h.includes('總部的單') && h.includes('金額範圍（元）'), '表頭：級別、金額範圍、門市央廚、總部');
  ok(h.includes('selected>') || /<option value="brand_dir" selected>品牌總監／廚藝總監<\/option>/.test(h), '第 2 級門市下拉停在目前的權限人（品牌總監／廚藝總監）');
  ok(!h.includes('修改紀錄'), '核決權限沒有修改紀錄連結（後端沒回紀錄）');
  m.unmount();
}
{
  // 有／沒有個人代墊區：內容與權限（誰看得到）照舊——只有後端回 adv 才畫
  const ADV = { on: true, monthly_on: false, tables: [], heads: [], warnings: [] };
  const a = mount(mountThr, thrData({ adv: ADV })); await tick();
  const b = mount(mountThr, thrData()); await tick();
  ok(a.el.innerHTML.includes('data-role="thr-adv"') && a.el.innerHTML.includes('data-role="thr-adv-intro"'), '後端回 adv → 畫個人代墊唯讀區與說明');
  ok(!b.el.innerHTML.includes('data-role="thr-adv"') && !b.el.innerHTML.includes('thr-adv-intro'), '後端沒回 adv（非管理者／舊後端）→ 不畫');
  a.unmount(); b.unmount();
  const n = mount(mountThr, () => ({ ok: false, error: 'not_inited' })); await tick();
  ok(n.el.innerHTML.includes('data-act="init"') && n.el.innerHTML.includes('初始化表單簽核'), '尚未初始化 → 還是有「初始化表單簽核」按鈕');
  n.unmount();
}

// ══ B. 差旅設定：每一種存檔動作的 payload 與改版前逐欄相同 ══
const TCFG = { rate_c: 420, park_cap: 180, stay_cap: 1100, meal_amt: 90, meal_min_h: 5, deadline_days: 21, nomeal_keys: ['聚餐', '餐敘'],
  landmarks: [{ id: 'LMA', name: '測試地標甲', lat: 24.1, lng: 120.1, on: true }, { id: 'LMB', name: '測試地標乙', lat: 24.2, lng: 120.2, on: true }] };
const tcfgData = () => (action) => (action === 'apvTravelCfgGet'
  ? { ok: true, data: { ver: 5, cfg: JSON.parse(JSON.stringify(TCFG)), landmarks: JSON.parse(JSON.stringify(TCFG.landmarks)), on: true, fare_ver: 'T', log: [] } }
  : { ok: true, data: { ver: 6 } });
async function tcRun(steps, opt) {
  const m = mount(tcfg.mountTcfg, tcfgData(), opt);
  await tick();
  await steps(m);
  m.click('save');
  await tick(); await tick();
  const saves = m.calls.filter((c) => c.action === 'apvTravelCfgSave');
  m.unmount();
  // 新增的地標代號是亂數（後端會覆蓋），比對時換成固定字
  saves.forEach((s) => s.payload.cfg.landmarks.forEach((l) => { if (!/^LM[AB]$/.test(l.id)) l.id = '<new>'; }));
  return { m, saves };
}
const base = (patch) => ({ expected_ver: 5, cfg: Object.assign({ rate_c: 420, park_cap: 180, meal_amt: 90, meal_min_h: 5, deadline_days: 21, nomeal_keys: ['聚餐', '餐敘'],
  landmarks: [{ id: 'LMA', name: '測試地標甲', lat: 24.1, lng: 120.1, on: true }, { id: 'LMB', name: '測試地標乙', lat: 24.2, lng: 120.2, on: true }], stay_cap: 1100 }, patch) });
const GOLDEN_TC = {
  rate: base({ rate_c: 450 }),
  park: base({ park_cap: 200 }),
  stay: base({ stay_cap: 1300 }),
  meal: base({ meal_amt: 100, meal_min_h: 6, deadline_days: 30 }),
  keys: base({ nomeal_keys: ['聚餐', '尾牙'] }),
  lmAdd: base({ landmarks: [{ id: 'LMA', name: '測試地標甲', lat: 24.1, lng: 120.1, on: true }, { id: 'LMB', name: '測試地標乙', lat: 24.2, lng: 120.2, on: true }, { id: '<new>', name: '測試地標丙', lat: 24.3, lng: 120.3, on: true }] }),
  lmEdit: base({ landmarks: [{ id: 'LMA', name: '測試地標甲改', lat: 24.15, lng: 120.1, on: true }, { id: 'LMB', name: '測試地標乙', lat: 24.2, lng: 120.25, on: true }] }),
  lmOff: base({ landmarks: [{ id: 'LMA', name: '測試地標甲', lat: 24.1, lng: 120.1, on: false }, { id: 'LMB', name: '測試地標乙', lat: 24.2, lng: 120.2, on: true }] }),
  lmDel: base({ landmarks: [{ id: 'LMB', name: '測試地標乙', lat: 24.2, lng: 120.2, on: true }] })
};
{
  let r = await tcRun(async (m) => { m.typeFld('rate', '4.5'); });
  eq(r.saves[0].payload, GOLDEN_TC.rate, '★差旅設定 payload（費率 4.5 → rate_c 450）與改版前逐欄相同');
  r = await tcRun(async (m) => { m.typeFld('park_cap', '200'); });
  eq(r.saves[0].payload, GOLDEN_TC.park, '★差旅設定 payload（停車每日上限）與改版前逐欄相同');
  r = await tcRun(async (m) => { m.typeFld('stay_cap', '1300'); });
  eq(r.saves[0].payload, GOLDEN_TC.stay, '★差旅設定 payload（住宿每晚上限）與改版前逐欄相同');
  r = await tcRun(async (m) => { m.typeFld('meal_amt', '100'); m.typeFld('meal_min_h', '6'); m.typeFld('deadline_days', '30'); });
  eq(r.saves[0].payload, GOLDEN_TC.meal, '★差旅設定 payload（餐費金額、門檻時數、送單期限）與改版前逐欄相同');
  r = await tcRun(async (m) => { m.typeFld('keys', '聚餐\n尾牙'); });
  eq(r.saves[0].payload, GOLDEN_TC.keys, '★差旅設定 payload（關鍵字）與改版前逐欄相同');
  r = await tcRun(async (m) => { m.click('lm-add'); m.typeLm('name', 2, '測試地標丙'); m.typeLm('lat', 2, '24.3'); m.typeLm('lng', 2, '120.3'); });
  eq(r.saves[0].payload, GOLDEN_TC.lmAdd, '★差旅設定 payload（地標新增）與改版前逐欄相同');
  r = await tcRun(async (m) => { m.typeLm('name', 0, '測試地標甲改'); m.typeLm('lat', 0, '24.15'); m.typeLm('lng', 1, '120.25'); });
  eq(r.saves[0].payload, GOLDEN_TC.lmEdit, '★差旅設定 payload（地標編輯：改名、改座標）與改版前逐欄相同');
  r = await tcRun(async (m) => { m.typeLm('on', 0, '', false); });
  eq(r.saves[0].payload, GOLDEN_TC.lmOff, '★差旅設定 payload（地標停用）與改版前逐欄相同');
  r = await tcRun(async (m) => { m.click('lm-del', 0); });
  eq(r.saves[0].payload, GOLDEN_TC.lmDel, '★差旅設定 payload（地標刪除）與改版前逐欄相同');
  eq(Object.keys(r.saves[0].payload).sort(), ['cfg', 'expected_ver'], 'payload 只有 expected_ver、cfg');
}

// ── 版本衝突、前端檢查、還原 ──
{
  const { m, saves } = await tcRun(async (x) => { x.typeFld('rate', '4.5'); }, { reply: (a) => (a === 'apvTravelCfgSave' ? { ok: false, error: 'conflict' } : null) });
  eq(saves.length, 1, '差旅設定：版本衝突有送出一次');
  ok(m.toasts.some((t) => t[0] === '這份設定剛被別人改過，已重新讀取最新版，請再確認' && t[1] === 'warn'), '★差旅設定版本衝突提示文字與類型照舊');
  eq(m.calls.filter((c) => c.action === 'apvTravelCfgGet').length, 2, '版本衝突後重新讀取（apvTravelCfgGet 共 2 次）');
  const bad = await tcRun(async (x) => { x.typeFld('rate', '4.555'); });
  eq(bad.saves.length, 0, '費率 3 位小數：前端擋、不打後端');
  const none = await tcRun(async () => {});
  eq(none.saves.length, 0, '沒改任何東西按儲存 → 不打後端');
}

// ── 畫面結構（新外觀）：欄位、按鈕、說明文字都在；修改紀錄折疊 ──
{
  const log = [1, 2, 3, 4, 5].map((v) => ({ ver: 10 - v, at: 1792252800000, by_name: '示範管理員', changes: ['停車每日上限：150 → 180'] }));
  const m = mount(tcfg.mountTcfg, (a) => (a === 'apvTravelCfgGet' ? { ok: true, data: { ver: 5, cfg: JSON.parse(JSON.stringify(TCFG)), landmarks: TCFG.landmarks, on: true, fare_ver: 'TEST-1', log } } : { ok: true, data: { ver: 6 } }));
  await tick();
  const h = m.el.innerHTML;
  for (const id of ['tc-rate', 'tc-park', 'tc-stay', 'tc-meal', 'tc-minh', 'tc-dl', 'tc-keys', 'lm-paste', 'lm-name-0', 'lm-lat-0', 'lm-lng-0', 'lm-on-0', 'lm-name-1']) ok(h.includes(`id="${id}"`), `欄位 #${id} 還在`);
  for (const act of ['save', 'reset', 'lm-add', 'lm-del', 'lm-paste-add']) ok(h.includes(`data-act="${act}"`), `按鈕 data-act="${act}" 還在`);
  for (const t of ['每公里費率（元）', '停車每日上限（元）', '住宿每晚上限（元）', '餐費補助金額（元）', '餐費門檻（出差滿幾小時）', '送單期限（出差日起幾天內）', '不給餐費的地點關鍵字（一行一個，地點含這些字就不給；每個最多 10 字）',
    '住宿明細每晚最多補助這個金額', '票價表版本：TEST-1', '新送單開關：開（開關由系統設定，這裡不能改）', '座標請自己用地圖確認後填入', '一次貼上多筆', '修改紀錄（最近 20 版）', '補助標準', '同仁送單時可選', '目前版本 5']) ok(h.includes(t), `文字「${t}」還在`);
  ok(/<ul class="apvs-log" data-role="tcfg-log">/.test(h) && (h.match(/class="apvs-lg"/g) || []).length === 3 && h.includes('看全部 5 筆'), '修改紀錄預設列 3 筆、有「看全部 5 筆」');
  m.click('log-more');
  ok((m.el.innerHTML.match(/class="apvs-lg"/g) || []).length === 5 && m.el.innerHTML.includes('收合'), '按「看全部」→ 列出全部 5 筆');
  ok(/id="lm-on-0" data-lm="on" data-i="0" checked/.test(h), '啟用中的地標開關是打開的');
  m.unmount();
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
