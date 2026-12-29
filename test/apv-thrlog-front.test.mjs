// node test/apv-thrlog-front.test.mjs —— 核決權限「修改紀錄」前端（2026-12-24）：
//   1. 比較用純函式（lib.js）：before/after 為 null、兩邊相同、加一級、刪一級、改上限、改門市角色、改總部角色、壞資料；
//   2. 顯示條件：apvThresholdGet 有 data.log 陣列才有連結（thr.js）；沒有 → 不畫、頁面其他部分照常；
//   3. 「只顯示最近 N 筆（共 M 筆）」條件；點開／關閉（連結、關閉鈕、Esc）不多打任何後端請求；後端字串一律跳脫；
//   4. 儲存前確認（data-role thr-diff）的文字與送出的 payload 跟修改前一樣（GOLDEN 用 origin/main 當時的程式跑同一份操作錄下）。
// ⚠ 全部假資料（金額、人名、時間都是虛構）。純邏輯＋假 DOM，不開瀏覽器。
'use strict';

import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

let passed = 0, failed = 0;
const ok = (c, l, extra) => { if (c) { passed++; console.log('PASS: ' + l); } else { failed++; console.error('FAIL: ' + l + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); } };
const eq = (a, b, l) => ok(JSON.stringify(a) === JSON.stringify(b), l, { got: a, want: b });

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.APV_THRLOG_ROOT ? path.resolve(process.env.APV_THRLOG_ROOT) : path.resolve(HERE, '..');
const imp = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

globalThis.document = { createElement: () => ({ innerHTML: '' }) };   // save() 的確認框用（widgets.domOf）
globalThis.localStorage = { getItem() { return null; }, setItem() {}, removeItem() {} };
const lib = await imp('modules/approvals/lib.js');
const { mountThr } = await imp('modules/approvals/views/thr.js');
const { esc, datetime } = await imp('platform/fmt.js');
const tick = () => new Promise((r) => setTimeout(r, 0));

const R = (seq, max, s, h) => ({ seq, max, store_role: s, hq_role: h });
const BASE = () => [R(1, 5000, 'head', 'head'), R(2, 10000, 'brand_dir', 'head'), R(3, 30000, 'gm', 'gm'), R(4, null, 'chair', 'chair')];
const chg = (before, after) => lib.thrLogChange({ before, after });

// ══ 1. 純函式 ══
{
  eq(chg(null, BASE()), { kind: 'unreadable', lines: ['這一筆的內容讀不出來'] }, 'before 是 null → 讀不出來');
  eq(chg(BASE(), null), { kind: 'unreadable', lines: ['這一筆的內容讀不出來'] }, 'after 是 null → 讀不出來');
  eq(chg(undefined, undefined).kind, 'unreadable', '兩邊都沒有 → 讀不出來');
  eq(lib.thrLogChange(null).kind, 'unreadable', '整筆不是物件 → 讀不出來');
  eq(chg(BASE(), BASE()), { kind: 'same', lines: ['沒有變更內容'] }, '兩邊相同 → 沒有變更內容');

  const add = BASE(); add[2].max = 30000; add.splice(3, 0, R(4, 50000, 'ceo', 'ceo')); add[4].seq = 5;
  eq(chg(BASE(), add).lines, lib.diffThr(lib.thrLogSide(BASE()), lib.thrLogSide(add)), '加一級：文字就是 diffThr 的輸出');
  ok(chg(BASE(), add).lines.some((x) => x.startsWith('新增第 5 級')) || chg(BASE(), add).lines.length > 0, '加一級：有句子', chg(BASE(), add));
  const del = BASE().slice(0, 3); del[2].max = null;
  const d1 = chg(BASE(), del);
  ok(d1.kind === 'diff' && d1.lines.some((x) => x.startsWith('刪除第 4 級')), '刪一級：有「刪除第 4 級」', d1);
  const up = BASE(); up[1].max = 12000;
  eq(chg(BASE(), up).lines, ['第 2 級：金額上限 10,000 → 12,000'], '改上限');
  const st = BASE(); st[2].store_role = 'ceo';
  eq(chg(BASE(), st).lines, ['第 3 級：門市 總經理 → 執行長'], '改門市角色');
  const hq = BASE(); hq[0].hq_role = 'brand_dir';
  eq(chg(BASE(), hq).lines, ['第 1 級：總部 總監 → 品牌總監'], '改總部角色');
  const last = BASE(); last[3].max = 99999;
  eq(chg(BASE(), last).kind, 'same', '最後一級的金額一律當「以上全部」（跟儲存前確認同樣的正規化）');
  // 型別照後端 apvThrRowView_：max 可能是數字、空字串或 null
  const strMax = BASE().map((r) => ({ ...r, max: r.max === null ? '' : String(r.max) }));
  eq(chg(strMax, BASE()).kind, 'same', 'max 是字串也能比');
  // 壞資料
  eq(chg([1, 2], BASE()).kind, 'unreadable', '元素不是物件 → 讀不出來');
  eq(chg({ a: 1 }, BASE()).kind, 'unreadable', '不是陣列 → 讀不出來');
  eq(chg([R(1, 'abc', 'head', 'head'), R(2, null, 'chair', 'chair')], BASE()).kind, 'unreadable', '非最後一級金額不是數字 → 讀不出來');
  eq(chg([R(1, 100, 'boss', 'head'), R(2, null, 'chair', 'chair')], BASE()).kind, 'unreadable', '權限人代碼不認得 → 讀不出來（不印出 undefined）');
  eq(chg(new Array(50).fill(R(1, 5, 'head', 'head')), BASE()).kind, 'unreadable', '超過 20 級 → 讀不出來');
  eq(chg([], []).kind, 'same', '兩邊都是空陣列 → 沒有變更內容');
  // 順序：依 seq 排
  const shuffled = BASE().reverse();
  eq(chg(shuffled, BASE()).kind, 'same', '打亂順序但 seq 對 → 視為相同');

  ok(lib.thrLogVisible({ log: [] }) && lib.thrLogVisible({ log: [1] }), '有 log 陣列（含空）→ 顯示連結');
  ok(!lib.thrLogVisible({}) && !lib.thrLogVisible({ log: null }) && !lib.thrLogVisible({ log: 'x' }) && !lib.thrLogVisible({ log: {} }) && !lib.thrLogVisible(null) && !lib.thrLogVisible(undefined), '沒有 log／不是陣列／null → 不顯示');
  eq(lib.thrLogNote(2, 25), '只顯示最近 2 筆（共 25 筆）', 'log_total 比較多 → 有說明');
  eq([lib.thrLogNote(2, 2), lib.thrLogNote(2, 1), lib.thrLogNote(2, undefined), lib.thrLogNote(2, null), lib.thrLogNote(2, 'x'), lib.thrLogNote(0, 0)], ['', '', '', '', '', ''], 'log_total 不大於筆數／沒有 → 不加說明');
}

// ══ 假 DOM（同 test/apv-cfg-ui.test.mjs 的做法） ══
function mount(getData, opt = {}) {
  const handlers = {};
  const el = {
    innerHTML: '',
    focused: null,
    addEventListener(t, f) { handlers[t] = f; },
    removeEventListener() {},
    querySelector(sel) { return sel === '[data-role="thr-log-link"]' && el.innerHTML.includes('data-role="thr-log-link"') ? { focus() { el.focused = 'link'; } } : null; },
    querySelectorAll() { return []; }
  };
  const calls = [];
  const dialogs = [];
  const ctx = {
    fmt: { esc, datetime },
    api: { call: async (m, action, payload) => { calls.push({ action, payload: JSON.parse(JSON.stringify(payload)) }); return getData(action); } },
    ui: { toast() {}, loading() {}, dialog: async (o) => { dialogs.push(o); return 'ok'; } }
  };
  const unmount = mountThr(el, ctx);
  const clickOn = (act, i) => handlers.click({ target: { closest: (sel) => (sel === '[data-act]' ? { getAttribute: (k) => (k === 'data-act' ? act : k === 'data-i' ? String(i) : null) } : null) } });
  return {
    el, calls, dialogs, unmount, click: clickOn,
    key: (k) => handlers.keydown && handlers.keydown({ key: k }),
    typeMax: (i, v) => handlers.input({ target: { getAttribute: (a) => (a === 'data-max' ? String(i) : null), value: v } }),
    pick: (i, which, val) => handlers.change({ target: { getAttribute: (a) => (a === 'data-pick' ? which : a === 'data-i' ? String(i) : null), value: val } })
  };
}
const THR_ROWS = [R(1, 3000, 'head', 'head'), R(2, 8000, 'brand_dir', 'head'), R(3, 20000, 'gm', 'gm'), R(4, null, 'chair', 'chair')];
const getData = (extra) => (action) => (action === 'apvThresholdGet'
  ? { ok: true, data: Object.assign({ ver: 7, rows: JSON.parse(JSON.stringify(THR_ROWS)) }, extra || {}) }
  : { ok: true, data: { ver: 8, diff: [] } });
const count = (h, re) => (h.match(re) || []).length;

const AT1 = '2026-12-20T03:04:05.000Z';   // 台北 2026-12-20 11:04:05
const AT2 = '2026-12-21T05:30:00.000Z';   // 台北 2026-12-21 13:30:00
const LOG2 = [
  { at: AT2, by: 'T02', by_name: '測試員乙', before: [R(1, 3000, 'head', 'head'), R(2, 8000, 'brand_dir', 'head'), R(3, 20000, 'gm', 'gm'), R(4, null, 'chair', 'chair')], after: [R(1, 3000, 'head', 'head'), R(2, 9000, 'brand_dir', 'head'), R(3, 20000, 'gm', 'gm'), R(4, null, 'chair', 'chair')] },
  { at: AT1, by: 'T01', by_name: '', before: null, after: [R(1, 3000, 'head', 'head'), R(2, null, 'chair', 'chair')] }
];

// ══ 2. 顯示條件 ══
{
  const a = mount(getData({ log: LOG2, log_total: 25 })); await tick();
  const b = mount(getData()); await tick();
  const c = mount(getData({ log: [], log_total: 0 })); await tick();
  const ha = a.el.innerHTML, hb = b.el.innerHTML, hc = c.el.innerHTML;
  ok(ha.includes('data-role="thr-log-link"') && ha.includes('>修改紀錄<') && /<button[^>]*data-role="thr-log-link"/.test(ha), '有 log → 有「修改紀錄」連結（button）');
  ok(!hb.includes('data-role="thr-log') && !hb.includes('修改紀錄'), '沒有 log（舊後端／非管理者）→ 連結、清單都不畫');
  ok(hc.includes('data-role="thr-log-link"'), 'log 是空陣列 → 仍有連結');
  ok(!ha.includes('data-role="thr-log"'), '還沒點開 → 清單不畫');
  eq(count(hb, /data-role="thr-row"/g), 4, '沒有 log 時其他部分照常（四列）');
  ok(hb.includes('目前版本 7') && hb.includes('data-act="save"'), '沒有 log 時說明與儲存鈕照常');
  eq(count(ha, /data-role="thr-row"/g), 4, '有 log 時表格照常（四列）');
  a.unmount(); b.unmount(); c.unmount();
}

// ══ 3. 點開、內容、關閉、不多打請求 ══
{
  const m = mount(getData({ log: LOG2, log_total: 25 })); await tick();
  const n0 = m.calls.length;
  eq(m.calls.map((c) => c.action), ['apvThresholdGet'], '載入只打一次 apvThresholdGet');
  m.click('thr-log');
  let h = m.el.innerHTML;
  ok(h.includes('data-role="thr-log"') && h.includes('aria-expanded="true"'), '點連結 → 展開、aria-expanded=true');
  eq(count(h, /data-role="thr-log-row"/g), 2, '兩筆');
  ok(h.includes('第 2 級：金額上限 8,000 → 9,000'), '第一筆改了什麼：金額上限 8,000 → 9,000');
  ok(h.includes('這一筆的內容讀不出來'), '第二筆 before 是 null → 讀不出來');
  ok(h.includes('2026-12-21 13:30:00') && h.includes('2026-12-20 11:04:05'), '時間用 fmt.datetime（台北時區）');
  ok(h.includes('測試員乙') && h.includes('T01') && !h.includes('T02'), '姓名用 by_name；空的才顯示 by');
  ok(h.indexOf('2026-12-21') < h.indexOf('2026-12-20'), '順序＝後端給的順序（最新在前）');
  ok(h.includes('只顯示最近 2 筆（共 25 筆）') && h.includes('data-role="thr-log-note"'), '底下一行「只顯示最近 2 筆（共 25 筆）」');
  ok(m.el.focused === 'link', '展開後焦點回到連結（鍵盤操作）');
  m.click('thr-log-close');
  h = m.el.innerHTML;
  ok(!h.includes('data-role="thr-log"') && h.includes('aria-expanded="false"'), '關閉鈕 → 收起');
  m.click('thr-log'); m.key('Escape');
  ok(!m.el.innerHTML.includes('data-role="thr-log"'), 'Esc → 收起');
  m.click('thr-log'); m.key('Enter');
  ok(m.el.innerHTML.includes('data-role="thr-log"'), '別的鍵不收');
  m.click('thr-log');
  ok(!m.el.innerHTML.includes('data-role="thr-log"'), '再按連結 → 收起');
  eq(m.calls.length, n0, '開關過程沒有多打任何後端請求');
  // 編輯中的內容、訊息不因開關而丟
  m.typeMax(0, '4500');
  m.click('thr-log');
  ok(m.el.innerHTML.includes('value="4500"'), '編輯中的上限開關後還在');
  m.unmount();

  const e = mount(getData({ log: [], log_total: 0 })); await tick();
  e.click('thr-log');
  ok(e.el.innerHTML.includes('data-role="thr-log"') && e.el.innerHTML.includes('還沒有修改紀錄。') && !e.el.innerHTML.includes('thr-log-row') && !e.el.innerHTML.includes('thr-log-note'), '空清單 → 「還沒有修改紀錄。」、沒有說明行');
  e.unmount();

  const eqn = mount(getData({ log: LOG2, log_total: 2 })); await tick();
  eqn.click('thr-log');
  ok(!eqn.el.innerHTML.includes('只顯示最近'), 'log_total 等於筆數 → 不加說明行');
  eqn.unmount();

  const nt = mount(getData({ log: LOG2 })); await tick();   // 後端沒回 log_total（舊版／缺欄）
  nt.click('thr-log');
  ok(!nt.el.innerHTML.includes('只顯示最近') && nt.el.innerHTML.includes('thr-log-row'), '沒有 log_total → 不加說明行、清單照畫');
  nt.unmount();

  // 超過 20 筆只畫 20 筆，說明用實際畫出的筆數
  const many = Array.from({ length: 25 }, (_, i) => ({ at: AT1, by: 'T0' + (i % 9), by_name: '', before: THR_ROWS, after: THR_ROWS }));
  const mm = mount(getData({ log: many, log_total: 40 })); await tick();
  mm.click('thr-log');
  eq(count(mm.el.innerHTML, /data-role="thr-log-row"/g), 20, '一次最多畫 20 筆');
  ok(mm.el.innerHTML.includes('只顯示最近 20 筆（共 40 筆）') && mm.el.innerHTML.includes('沒有變更內容'), '說明用實際畫出的筆數；兩邊相同 → 沒有變更內容');
  mm.unmount();

  // 後端字串一律跳脫
  const evil = [{ at: AT1, by: '<img src=x onerror=1>', by_name: '<b>測試員甲</b>', before: THR_ROWS, after: THR_ROWS }, { at: AT2, by: 'T01', before: [{ seq: 1, max: null, store_role: '<script>', hq_role: 'head' }], after: THR_ROWS }, 'abc', null, 7];
  const ev = mount(getData({ log: evil, log_total: 5 })); await tick();
  ev.click('thr-log');
  const hv = ev.el.innerHTML;
  ok(!hv.includes('<b>測試員甲') && !hv.includes('<img') && !hv.includes('<script>') && hv.includes('&lt;b&gt;測試員甲'), '姓名等後端字串都跳脫');
  eq(count(hv, /data-role="thr-log-row"/g), 5, '壞元素（字串、null、數字）也各占一列、不報錯');
  ev.unmount();
}

// ══ 4. 儲存前確認與 payload 不變（GOLDEN＝origin/main 587adff 同操作的輸出） ══
{
  const run = async (extra, steps) => {
    const m = mount(getData(extra)); await tick();
    steps(m);
    m.click('save'); await tick(); await tick();
    const saves = m.calls.filter((c) => c.action === 'apvThresholdSave');
    const dlg = m.dialogs[0];
    m.unmount();
    return { saves, title: dlg && dlg.title, body: dlg && dlg.body && dlg.body.innerHTML, actions: dlg && dlg.actions.map((a) => a.label + '/' + a.value) };
  };
  const steps = (m) => { m.typeMax(0, '4500'); m.pick(1, 'store', 'ceo'); m.pick(2, 'hq', 'brand_dir'); };
  const GOLD_BODY = '<p>儲存後，新送出的單照新的表走；已送出的單不受影響。</p><ul data-role="thr-diff"><li>第 1 級：金額上限 3,000 → 4,500</li><li>第 2 級：門市 品牌總監／廚藝總監 → 執行長</li><li>第 3 級：總部 總經理 → 品牌總監</li></ul>';
  const GOLD_SAVE = { expected_ver: 7, rows: [R(1, 4500, 'head', 'head'), R(2, 8000, 'ceo', 'head'), R(3, 20000, 'gm', 'brand_dir'), R(4, null, 'chair', 'chair')] };
  for (const [name, extra] of [['沒有 log', undefined], ['有 log', { log: LOG2, log_total: 25 }]]) {
    const r = await run(extra, steps);
    eq(r.body, GOLD_BODY, `儲存前確認文字不變（${name}）`);
    eq(r.title, '確認要改的地方', `確認框標題不變（${name}）`);
    eq(r.actions, ['取消/null', '確定儲存/ok'], `確認框按鈕不變（${name}）`);
    eq(r.saves.length, 1, `只送一次 apvThresholdSave（${name}）`);
    eq(r.saves[0] && r.saves[0].payload, GOLD_SAVE, `送出的 payload 逐欄不變（${name}）`);
  }
  // 展開狀態：儲存後重新讀取，修改紀錄維持展開，且只多打 apvThresholdSave 與重讀 apvThresholdGet 各一次
  const m = mount(getData({ log: LOG2, log_total: 2 })); await tick();
  m.click('thr-log'); m.typeMax(0, '4500'); m.click('save'); await tick(); await tick();
  ok(m.el.innerHTML.includes('thr-log-row'), '展開後儲存、重新讀取，修改紀錄維持展開');
  eq(m.calls.map((c) => c.action), ['apvThresholdGet', 'apvThresholdSave', 'apvThresholdGet'], '請求序列照舊：讀、存、重讀');
  m.unmount();
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
