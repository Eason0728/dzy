// node test/apv-remit-due.mock.test.mjs —— 個人代墊「次月 10 日匯款」的卡關判定（2026-12-28）
// 公司規定代墊款統一次月 10 號匯款：advance 的 handling 到期日＝這一版送出月份（台北）的次月 10 日，過完那天還沒匯才算卡關。
// ⚠ 沙盒、假人員沿用 test/fixtures/apv-adv-harness.mjs；全部是假資料。
'use strict';

import { freshApp, counter, tp, HOUR, post, send, resubmit, decide, formRow, eq } from './fixtures/apv-adv-harness.mjs';
import * as cards from '../modules/approvals/cards.js';

const t = counter();
const { ok } = t;

const at = (app, s) => { app.now = tp(s); };
const view = (app, id) => post(app, 'admin', 'apvGet', { id }).data.form;
const setCell = (app, id, key, val) => {
  const d = app.sheets.apv_forms._data;
  d.find((r, i) => i > 0 && r[d[0].indexOf('id')] === id)[d[0].indexOf(key)] = val;
};
/** 一路核准到不再是 signing */
function approveAll(app, id) {
  for (let n = 0; n < 6; n++) {
    const f = post(app, 'admin', 'apvGet', { id }).data.form;
    if (f.status !== 'signing') return f.status;
    const who = f.route.steps[f.step].candidates[0].emp;
    const r = decide(app, who, id, 'approve');
    if (!r.ok) throw new Error('核准失敗 ' + JSON.stringify(r));
  }
  throw new Error('簽不完');
}
/** 在 sentAt 送一張、approvedAt 簽完（進匯款清單）的單 */
function handlingForm(sentAt, approvedAt, type) {
  const app = freshApp({ now: tp(sentAt) });
  const r = type === 'unitpay'
    ? send(app, 'DZY901', 800, { type, body: { pay_date: '2027-01-05', category: 'repair', amount: 800, desc: '測試維修', vendor_name: '範例冷凍行' } })
    : send(app, 'DZY901', 800);
  if (!r.ok) throw new Error('送單失敗 ' + JSON.stringify(r));
  at(app, approvedAt || sentAt);
  const st = approveAll(app, r.data.id);
  if (st !== 'handling') throw new Error('沒有進 handling：' + st);
  return { app, id: r.data.id };
}
const check = (app, id, when, stuck, label) => {
  at(app, when);
  const v = view(app, id);
  const d = app.sb.apvDigest_();
  ok(v.stuck === stuck && d.count === (stuck ? 1 : 0) && d.text.includes(id) === stuck, label, { when, stuck: v.stuck, remit_due: v.remit_due, digest: d });
};

// ── 1. 12/22 進匯款清單 ──
{
  const { app, id } = handlingForm('2026-12-22 10:00');
  ok(formRow(app, id).step_at === tp('2026-12-22 10:00') && view(app, id).remit_due === '2027-01-10', '12/22 的代墊：到期日＝隔年 1/10', view(app, id).remit_due);
  check(app, id, '2026-12-28 10:00', false, '12/28（已超過 72 小時）不卡關、彙整不列');
  check(app, id, '2027-01-10 23:59', false, '1/10 23:59（台北）不卡關、彙整不列');
  check(app, id, '2027-01-11 00:00', true, '1/11 00:00 起卡關、彙整列出');
  ok(/｜個人代墊｜承辦：[^｜]+｜19天$/.test(app.sb.apvDigest_().text), '彙整天數照原算法（進匯款清單起算）', app.sb.apvDigest_().text);
  at(app, '2026-12-28 10:00');
  ok(post(app, 'DZY901', 'apvMine', {}).data.forms[0].remit_due === '2027-01-10' && post(app, 'DZY901', 'apvMine', {}).data.forms[0].stuck === false, '「我的單」列表同樣帶 remit_due、stuck=false');
}

// ── 2. 月底最後一天與月初第一天（台北時區切月）──
[['2026-11-30 23:59', '2026-12-10', '2026-12-11 00:00'], ['2026-12-01 00:00', '2027-01-10', '2027-01-11 00:00'],
  ['2026-12-31 23:59', '2027-01-10', '2027-01-11 00:00'], ['2027-01-01 00:00', '2027-02-10', '2027-02-11 00:00']].forEach(([sent, due, over]) => {
  const { app, id } = handlingForm(sent);
  ok(view(app, id).remit_due === due, `${sent} 的代墊：到期日 ${due}`, view(app, id).remit_due);
  at(app, `${due} 23:59`);
  const before = view(app, id).stuck;
  at(app, over);
  ok(before === false && view(app, id).stuck === true, `${sent}：${due} 23:59 不卡關、${over} 卡關`);
});

// ── 3. 歸月＝送出月份（同月底彙整清單），不是簽完那一刻 ──
{
  const { app, id } = handlingForm('2026-12-30 09:00', '2027-01-04 09:00');
  ok(view(app, id).remit_due === '2027-01-10', '12/30 送出、1/4 簽完：到期日仍是 1/10（歸 12 月）', view(app, id).remit_due);
  check(app, id, '2027-01-11 00:00', true, '上例 1/11 起卡關');
}
{
  // 退回再送＝算再送那一版的月份
  const app = freshApp({ now: tp('2026-11-28 09:00') });
  const id = send(app, 'DZY901', 800).data.id;
  const first = view(app, id);
  const rj = decide(app, first.route.steps[first.step].candidates[0].emp, id, 'reject', '收據不清楚');
  at(app, '2026-12-03 09:00');
  const rs = resubmit(app, 'DZY901', id, 800);
  approveAll(app, id);
  ok(rj.ok && rs.ok && view(app, id).remit_due === '2027-01-10', '11/28 送、退回、12/3 再送：歸 12 月，到期 1/10', { rj, rs, due: view(app, id).remit_due });
  app.sheets.apv_revisions._data.splice(1);
  ok(view(app, id).remit_due === '2026-12-10', '版次紀錄裡沒有這一版：退回用第一次送出時間', view(app, id).remit_due);
}

// ── 4. 其他情況不變 ──
{
  const { app, id } = handlingForm('2026-12-22 10:00', null, 'unitpay');
  // 2027-01-02 主管決定：單位請款過了希望付款日（這裡 2027-01-05）還沒匯才算卡關；完整邊界見 test/apv-unitpay-cost-unit.mock.test.mjs
  ok(view(app, id).remit_due === '2027-01-05', '單位請款：到期日＝希望付款日', view(app, id).remit_due);
  check(app, id, '2026-12-25 10:00', false, '單位請款 handling 滿 72 小時、還沒到希望付款日：不卡關');
  check(app, id, '2027-01-06 00:00', true, '單位請款過了希望付款日還沒匯：卡關');
}
{
  const app = freshApp({ now: tp('2026-12-22 10:00') });
  const id = send(app, 'DZY901', 800).data.id;
  ok(view(app, id).status === 'signing' && view(app, id).remit_due === undefined, '代墊簽核中沒有 remit_due');
  check(app, id, '2026-12-25 09:59', false, '代墊 signing 未滿 72 小時不卡關');
  check(app, id, '2026-12-25 10:00', true, '代墊 signing 滿 72 小時仍卡關');
  setCell(app, id, 'status', 'exception');
  setCell(app, id, 'step_at', tp('2026-12-25 10:00'));
  check(app, id, '2026-12-25 10:00', true, 'exception 一律卡關（當下就算）');
}
{
  const { app, id } = handlingForm('2026-12-22 10:00');
  at(app, '2027-01-20 10:00');
  setCell(app, id, 'status', 'done');
  const v = view(app, id);
  ok(v.stuck === false && v.remit_due === undefined && app.sb.apvDigest_().count === 0, '已匯款（done）：不卡關、沒有 remit_due、彙整不列', v);
  ok(app.sb.apvIsStuck_('handling', 1, 1 + 72 * HOUR, '') === true && app.sb.apvIsStuck_('handling', 1, 72 * HOUR, '') === false, '沒有 remit_due 時維持 72 小時');
}

// ── 5. 畫面（前端只看後端的 stuck／remit_due）──
{
  const esc = (s) => String(s === undefined || s === null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmt = { date: () => '2026-12-28', datetime: () => '2026-12-22 10:00' };
  const NOW = tp('2026-12-28 10:00');
  const f = { id: 'APV-261222-901', type: 'advance', status: 'handling', handler_dept: 'fin', amount: 800, route: { steps: [] }, sender: { emp: 'DZY901', name: '測試甲', unit_name: '測試店' }, created_at: tp('2026-12-22 10:00'), updated_at: tp('2026-12-22 10:00'), stuck: false, remit_due: '2027-01-10', can: {} };
  const all = (x, now) => [cards.rowHtml(x, 'mine', esc, fmt, { now }), cards.tableRowHtml(x, esc, fmt, { now }), cards.panelHtml(x, null, 'mine', esc, fmt, { now })];
  const before = all(f, NOW);
  ok(before.every((h) => h.includes('data-role="apv-due">預計 1/10 匯款<') && !h.includes('data-role="apv-wait"') && !h.includes('卡關')), '到期前：列／表格／面板顯示「預計 1/10 匯款」，沒有紅色等待天數與卡關', before);
  ok(cards.waitDays(f, NOW) === 0, '到期前 waitDays＝0');
  const late = all(Object.assign({}, f, { stuck: true }), tp('2027-01-11 10:00'));
  ok(late.every((h) => h.includes('data-role="apv-wait"') && /等 20 天/.test(h) && h.includes('卡關') && !h.includes('apv-due')), '過期：紅色等待天數＋卡關，不再顯示預計匯款', late);
  const old = Object.assign({}, f); delete old.remit_due;
  ok(all(old, NOW).every((h) => h.includes('data-role="apv-wait"') && /等 6 天/.test(h) && !h.includes('apv-due')), '後端沒給 remit_due（舊後端、其他單種）：畫面同以前');
  ok(eq([cards.remitDueText(Object.assign({}, f, { status: 'done' })), cards.remitDueText(Object.assign({}, f, { remit_due: 'x' }))], ['', '']), '非待匯款或格式不對：不顯示');
}

t.done();
