// node test/eval-results-front.test.mjs —— 績效「單位結果」前端（fx1223，2026-12-23）：假 DOM、假資料，驗新畫面元素
//   ① 店長自己也評、扣掉只剩 1 位 → 列表「不顯示」標籤、明細說明（#1）
//   ② 已公布 → 明細分數欄鎖住、回饋可補寫、儲存只送回饋；人資有「解除公布」鈕、解除中有標籤（#2）
//   ③ 填寫期間定稿鈕停用＋說明（#5）；④ 另一種身分的評分不計入說明（#4）；⑤ 加減分封 0～100 說明（#3）
'use strict';

import assert from 'node:assert/strict';
import { mountResults } from '../modules/eval/views/results.js';

let n = 0;
async function t(name, fn) { await fn(); n++; console.log('PASS: ' + name); }
const flush = () => new Promise((r) => setTimeout(r, 0));
const esc = (s) => String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// 假 DOM：記下每個 selector 的監聽，讓測試可以「點」
function fakeEl() {
  const listeners = {};
  const stub = (sel) => ({ sel, innerHTML: '', value: '', dataset: { emp: 'E2', role: (/data-role="([^"]+)"/.exec(sel) || [])[1] }, textContent: '',
    addEventListener: (ev, fn) => { (listeners[sel] = listeners[sel] || []).push(fn); }, scrollIntoView() {}, querySelector: () => null, classList: { add() {}, toggle() {} } });
  const nodes = {};
  const box = stub('[data-role="person"]');
  box.querySelectorAll = () => [];
  box.querySelector = (s) => (nodes['box:' + s] = nodes['box:' + s] || Object.assign(stub(s), { value: s === '#ev-adj-att' ? '2' : s === '#ev-adj-perf' ? '0' : s === '#ev-feedback' ? '補寫回饋' : '' }));
  const el = {
    innerHTML: '', classList: { add() {} },
    querySelector: (s) => (s === '[data-role="person"]' ? box : (el.innerHTML.includes(s.replace(/^#/, 'id="').replace(/^\[data-role="([^"]+)"\]$/, 'data-role="$1"')) ? (nodes[s] = nodes[s] || stub(s)) : null)),
    querySelectorAll: (s) => (s.includes('data-role="open"') ? [Object.assign(stub(s), { dataset: { emp: 'E2' } })] : [])
  };
  const click = async (sel) => { for (const fn of (listeners[sel] || []).slice()) await fn({ preventDefault() {} }); await flush(); };
  return { el, box, click, listeners };
}
function ctxWith(resp, calls) {
  return { fmt: { esc }, params: {}, ui: { confirm: async () => true, toast() {} },
    api: { call: async (_ns, action, payload) => { calls.push([action, payload]); const r = resp[action]; return typeof r === 'function' ? r(payload) : r; } } };
}
const unit = (over) => ({ ok: true, data: Object.assign({ units: [{ unit: 'u1', name: '測試店', brand: 'mala' }], unit: 'u1', unitName: '測試店', brand: 'mala', quarter: '2026-Q4', finalized: false,
  windowOpen: false, company: [], wageTiers: [['60 分以上', '200'], ['59 分以下', '190']], gradeTable: [], canFinalize: false, published: false, reopened: false, finalizeBlocked: '',
  rows: [{ emp: 'E2', name: '測計時乙', title: 'pt', titleName: '計時同仁', kind: 'pt', isMe: false, canManage: true, canView: true, locked: false, peerDone: true, selfDone: true,
    result: { attitude: 20, performance: 50, adjAtt: 0, adjPerf: 0, subtotal: 70, total: 70, grade: 'C', wageIdx: 0, attCount: 3, perfCount: 3, source: 'live', scoresHidden: false, kindOther: 0 } }] }, over) });
const detail = (over, resOver) => ({ ok: true, data: Object.assign({ emp: 'E2', name: '測計時乙', kind: 'pt', unit: 'u1', brand: 'mala', quarter: '2026-Q4', canManage: true, finalized: false, supLock: '',
  result: Object.assign({ attitude: 20, performance: 50, adjAtt: 0, adjPerf: 0, subtotal: 70, total: 70, grade: 'C', wageIdx: 0, attItems: [4, 4], perfItems: [5, 5], attLabels: ['準時', '禮貌'], perfLabels: ['出餐', '清潔'], attCount: 3, perfCount: 3, peerCount: 2, kindOther: 0 }, resOver || {}),
  source: 'live', sup: { kpi: {}, adjAtt: 2, adjPerf: 0, adjReason: '', feedback: '' }, tpl: { title: '', items: [] }, tplTitles: [], newbie: null }, over) });

await t('① 店長自己也評、只剩 1 位（scoresHidden）→ 列表顯示「不顯示」標籤、沒有總分；明細有說明', async () => {
  const { el, box, click } = fakeEl(); const calls = [];
  const hiddenRow = { result: { attitude: null, performance: null, adjAtt: 0, adjPerf: 0, subtotal: null, total: null, grade: null, wageIdx: -1, attCount: 3, perfCount: 3, source: 'live', scoresHidden: true, kindOther: 0 } };
  const u = unit(); u.data.rows[0] = Object.assign({}, u.data.rows[0], hiddenRow);
  mountResults(el, ctxWith({ evUnitResults: u, evPersonDetail: detail({}, { attitude: null, performance: null, subtotal: null, total: null, grade: null, wageIdx: -1, attItems: null, perfItems: null, itemsHidden: true, scoresHidden: true }) }, calls));
  await flush();
  assert.match(el.innerHTML, /data-role="scores-hidden"/);
  assert.match(el.innerHTML, /data-hidden="1"/);
  assert.ok(!/<strong>70<\/strong>/.test(el.innerHTML), '不出總分');
  await click('[data-role="open"],[data-role="open-act"]');
  assert.match(box.innerHTML, /data-role="scores-hidden-note"/, box.innerHTML.slice(0, 300));
  assert.ok(!/職能態度（/.test(box.innerHTML) && !/<tr class="grand"><td>實際分數/.test(box.innerHTML), '明細不出分數表');
  assert.match(box.innerHTML, /data-role="save-sup"/, '仍可加減分與回饋');
});
await t('② 已公布（supLock published）→ 加減分欄鎖住、回饋可寫、按鈕叫「儲存回饋」、只送回饋與原因', async () => {
  const { el, box, click } = fakeEl(); const calls = [];
  mountResults(el, ctxWith({ evUnitResults: unit({ published: true }), evPersonDetail: detail({ supLock: 'published' }), evSupSave: { ok: true, data: { saved: true } } }, calls));
  await flush();
  assert.match(el.innerHTML, /data-role="published-tag"/);
  await click('[data-role="open"],[data-role="open-act"]');
  assert.match(box.innerHTML, /data-role="sup-lock"/);
  assert.match(box.innerHTML, /成績已公布，分數不能再改/);
  assert.match(box.innerHTML, /id="ev-adj-att" type="number" step="0.5" value="2" disabled/);
  assert.match(box.innerHTML, /id="ev-feedback" rows="3" maxlength="2000" >/, '回饋沒有 disabled');
  assert.match(box.innerHTML, />儲存回饋</);
  assert.match(box.innerHTML, /實際分數封在 0～100 分/, '⑤ 加減分說明');
  await click('[data-role="save-sup"]');
  const save = calls.find((c) => c[0] === 'evSupSave');
  assert.ok(save && !('adj_att' in save[1]) && !('adj_perf' in save[1]) && save[1].feedback === '補寫回饋', JSON.stringify(save));
});
await t('② 舊季沒評分（supLock no_ratings）→ 回饋也鎖、沒有儲存鈕', async () => {
  const { el, box, click } = fakeEl(); const calls = [];
  mountResults(el, ctxWith({ evUnitResults: unit(), evPersonDetail: detail({ supLock: 'no_ratings' }) }, calls));
  await flush();
  await click('[data-role="open"],[data-role="open-act"]');
  assert.match(box.innerHTML, /沒有任何評分，不能打分或寫回饋/);
  assert.ok(!/data-role="save-sup"/.test(box.innerHTML));
});
await t('② 人資：已公布 → 有「解除公布」鈕，按了送 evUnfinalize reopen；解除中顯示標籤、不再出鈕', async () => {
  const { el, click } = fakeEl(); const calls = [];
  let reopened = false;
  mountResults(el, ctxWith({ evUnitResults: () => unit({ canFinalize: true, published: true, reopened }), evUnfinalize: (pl) => { reopened = !!pl.reopen; return { ok: true, data: { reopened } }; } }, calls));
  await flush();
  assert.match(el.innerHTML, /data-role="reopen"/);
  await click('[data-role="reopen"]');
  await flush();
  const u = calls.find((c) => c[0] === 'evUnfinalize');
  assert.ok(u && u[1].reopen === true && u[1].unit === 'u1' && u[1].quarter === '2026-Q4', JSON.stringify(u));
  assert.match(el.innerHTML, /data-role="reopened-tag"/);
  assert.ok(!/data-role="reopen"/.test(el.innerHTML));
});
await t('③ 填寫期間（finalizeBlocked）→ 定稿鈕 disabled＋說明；按了不呼叫後端', async () => {
  const { el, click } = fakeEl(); const calls = [];
  mountResults(el, ctxWith({ evUnitResults: unit({ canFinalize: true, windowOpen: true, finalizeBlocked: '填寫期間（每季第一個月 1～5 號）還在收互評與自評，6 號以後才能定稿' }) }, calls));
  await flush();
  assert.match(el.innerHTML, /data-role="finalize" disabled/);
  assert.match(el.innerHTML, /data-role="finalize-blocked"/);
  await click('[data-role="finalize"]');
  assert.ok(!calls.some((c) => c[0] === 'evFinalize'));
});
await t('④ kindOther → 明細說明另一種身分的評分不計入', async () => {
  const { el, box, click } = fakeEl(); const calls = [];
  mountResults(el, ctxWith({ evUnitResults: unit(), evPersonDetail: detail({}, { kindOther: 1 }) }, calls));
  await flush();
  await click('[data-role="open"],[data-role="open-act"]');
  assert.match(box.innerHTML, /data-role="kind-other"/);
});
await t('驗收 #1 店長：不顯示列有手機版說明格；填寫進度照列誰還沒送互評（催填用）', async () => {
  const { el } = fakeEl(); const calls = [];
  const u = unit({ windowOpen: true });
  u.data.rows = [Object.assign({}, u.data.rows[0], { peerDone: true, result: { attitude: null, performance: null, adjAtt: 0, adjPerf: 0, subtotal: null, total: null, grade: null, wageIdx: -1, attCount: 1, perfCount: 1, source: 'live', scoresHidden: true, kindOther: 0 } }),
    Object.assign({}, u.data.rows[0], { emp: 'E3', name: '測計時丙', peerDone: false })];
  mountResults(el, ctxWith({ evUnitResults: u }, calls));
  await flush();
  assert.match(el.innerHTML, /互評還沒送：測計時丙/);
  assert.match(el.innerHTML, /data-role="hidden-mline">評分同事少於 2 位/);
});
await t('驗收 #1 人資：peerDone 是布林 → 照列誰還沒送互評', async () => {
  const { el } = fakeEl(); const calls = [];
  const u = unit({ windowOpen: true, canFinalize: true, peerDoneCount: 0 });
  u.data.rows[0] = Object.assign({}, u.data.rows[0], { peerDone: false });
  mountResults(el, ctxWith({ evUnitResults: u }, calls));
  await flush();
  assert.match(el.innerHTML, /互評還沒送：測計時乙/);
});
await t('驗收 #4 解除公布後還沒重新定稿 → 有定稿權限的人看到醒目提示（這一季＋其他店季）；沒權限的人不出', async () => {
  const { el } = fakeEl(); const calls = [];
  const pend = [{ unit: 'u1', unitName: '測試店', quarter: '2026-Q4', at: '2027-01-12' }, { unit: 'u9', unitName: '另一店', quarter: '2026-Q3', at: '2026-10-20' }];
  mountResults(el, ctxWith({ evUnitResults: unit({ canFinalize: true, published: true, reopened: true, reopenPending: pend }) }, calls));
  await flush();
  assert.match(el.innerHTML, /data-role="reopen-pending"/);
  assert.match(el.innerHTML, /這一季已解除公布、尚未重新定稿/);
  assert.match(el.innerHTML, /另一店 2026 年第 3 季（2026-10-20 解除）/);
  const two = fakeEl();
  mountResults(two.el, ctxWith({ evUnitResults: unit({ canFinalize: false, reopenPending: pend }) }, []));
  await flush();
  assert.ok(!/data-role="reopen-pending"/.test(two.el.innerHTML));
});
await t('驗收 #2 定稿回應 elsewhere → 提示寫出略過的人與原店', async () => {
  const { el, click } = fakeEl(); const calls = []; const toasts = [];
  const ctx = ctxWith({ evUnitResults: unit({ canFinalize: true, published: true }), evFinalize: { ok: true, data: { count: 1, skipped: [], kept: 0, elsewhere: [{ name: '測計時丁', emp: 'E4', unit: 'u2', unitName: '原店' }] } } }, calls);
  ctx.ui.toast = (m) => toasts.push(m);
  mountResults(el, ctx);
  await flush();
  await click('[data-role="finalize"]');
  assert.ok(toasts.some((m) => /已在原店定稿、這店略過：測計時丁（原店）/.test(m)), JSON.stringify(toasts));
});
await t('驗收 #5 手機版：「不顯示」那列的說明格自己一行、可以換行（不跟「看明細 ›」重疊）', async () => {
  const fs = await import('node:fs');
  const css = fs.readFileSync(new URL('../modules/eval/lib.js', import.meta.url), 'utf8');
  assert.match(css, /tr\[data-hidden\] td\.evr-mline\{grid-column:1\/4;grid-row:3\}/);
  assert.match(css, /td\.evr-mline\{min-width:0;white-space:normal;overflow-wrap:anywhere\}/);
});
await t('第 4 輪 #6 填寫期間（windowHidden）→ 列表一句說明、每列「填寫期間不顯示」、沒有「已有人評」格；明細只出說明、仍可打 KPI／回饋', async () => {
  const { el, box, click } = fakeEl(); const calls = [];
  const wr = { windowHidden: true, scoresHidden: true, itemsHidden: true, attitude: null, performance: null, adjAtt: null, adjPerf: null, subtotal: null, total: null, grade: null, bonusBase: null, wageIdx: -1, attCount: null, perfCount: null, peerCount: null, kindOther: 0, source: null };
  const u = unit({ windowOpen: true, windowHidden: true });
  u.data.rows = [Object.assign({}, u.data.rows[0], { peerDone: true, result: wr }), Object.assign({}, u.data.rows[0], { emp: 'E3', name: '測計時丙', peerDone: false, result: wr })];
  mountResults(el, ctxWith({ evUnitResults: u, evPersonDetail: detail({ windowHidden: true, source: null }, wr) }, calls));
  await flush();
  assert.match(el.innerHTML, /data-role="window-hidden-note">填寫期間不顯示分數，6 號起可查看/);
  assert.equal((el.innerHTML.match(/data-role="window-hidden"/g) || []).length, 2);
  assert.ok(!/已有人評/.test(el.innerHTML), '不畫「已有人評」');
  assert.ok(!/null 人|<strong>/.test(el.innerHTML), '沒有分數、沒有份數');
  assert.match(el.innerHTML, /互評還沒送：測計時丙/, '照列誰還沒送');
  await click('[data-role="open"],[data-role="open-act"]');
  assert.match(box.innerHTML, /data-role="window-hidden-note"/);
  assert.ok(!/職能態度（/.test(box.innerHTML) && !/scores-hidden-note/.test(box.innerHTML), '明細不出分數表');
  assert.match(box.innerHTML, /data-role="save-sup"/, '仍可加減分與回饋');
});
await t('第 4 輪 #6 一般期間（windowHidden false）→ 不出填寫期間說明、照畫總分', async () => {
  const { el } = fakeEl(); const calls = [];
  mountResults(el, ctxWith({ evUnitResults: unit({ windowHidden: false }) }, calls));
  await flush();
  assert.ok(!/window-hidden/.test(el.innerHTML));
  assert.match(el.innerHTML, /<strong>70<\/strong>/);
});
await t('第 4 輪 B4 定稿回應 noScore → 提示寫出算不出分數而略過的人（沿用原定稿的註明）', async () => {
  const { el, click } = fakeEl(); const calls = []; const toasts = [];
  const ctx = ctxWith({ evUnitResults: unit({ canFinalize: true, published: true }), evFinalize: { ok: true, data: { count: 1, skipped: [], kept: 1, elsewhere: [], noScore: [{ name: '測計時戊', emp: 'E5', kept: false }, { name: '測計時己', emp: 'E6', kept: true }] } } }, calls);
  ctx.ui.toast = (m) => toasts.push(m);
  mountResults(el, ctx);
  await flush();
  await click('[data-role="finalize"]');
  assert.ok(toasts.some((m) => /沒有互評與自評、算不出分數、略過：測計時戊、測計時己（沿用原定稿）/.test(m)), JSON.stringify(toasts));
});
await t('第 4 輪 B3 舊定稿只遮表現組（scoresHidden、attitude 有值）→ 列表照顯示態度、表現與總分不顯示', async () => {
  const { el } = fakeEl(); const calls = [];
  const u = unit();
  u.data.rows[0] = Object.assign({}, u.data.rows[0], { result: { attitude: 21.5, performance: null, adjAtt: 0, adjPerf: 0, subtotal: null, total: null, grade: null, wageIdx: -1, attCount: 3, perfCount: 1, source: 'final', scoresHidden: true, kindOther: 0 } });
  mountResults(el, ctxWith({ evUnitResults: u }, calls));
  await flush();
  assert.match(el.innerHTML, /data-hidden="1"/);
  assert.match(el.innerHTML, />21\.5</);
  assert.match(el.innerHTML, /data-role="scores-hidden"/);
});
console.log(`\n通過 ${n}／${n}`);
