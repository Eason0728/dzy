// node test/apv-sign-batch.test.mjs —— 待我簽「一鍵核定」的純邏輯（modules/approvals/views/sign.js）：列入範圍、只送勾選的、逐張結果分類。全部假資料。
'use strict';

import { approvable, needSign, pickItems, runApproveBatch, totalText, confirmHtml, summaryHtml } from '../modules/approvals/views/sign.js';

let passed = 0;
let failed = 0;
function ok(cond, label, extra) {
  if (cond) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); }
}
const J = (x) => JSON.stringify(x);
const eq = (a, b) => J(a) === J(b);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const form = (id, can, more = {}) => Object.assign({ id, type: 'advance', rev: 1, step: 0, amount: 100, sender: { name: '測試甲', unit_name: '測試店' }, can }, more);
const F = [
  form('A1', { decide: true }, { rev: 2, step: 1, amount: 8600 }),
  form('A2', { decide: true }, { type: 'unitpay', amount: 2500 }),
  form('S1', { sign: true }, { type: 'personnel', amount: null, subject: { name: '測試乙' } }),
  form('X1', { decide: false, void: true }),
  form('A3', { decide: true }, { type: 'personnel', amount: null }),
  form('A4', { decide: true }, { step: 0, amount: 1 })
];
const ALL = new Set(F.map((f) => f.id));

/** 假 send：answers[id] 給回應（函式＝丟例外），沒給就成功；記下每次送出的 payload */
function fake(answers = {}) {
  const sent = [];
  return { sent, send: async (p) => {
    sent.push(p);
    const a = answers[p.id];
    if (typeof a === 'function') return a();
    return a || { ok: true, data: { status: 'handling', step: null } };
  } };
}

ok(eq(approvable(F).map((f) => f.id), ['A1', 'A2', 'A3', 'A4']), '列入範圍＝有「核准」按鈕的單；簽名單、不能核的單不列入', approvable(F).map((f) => f.id));
ok(eq(needSign(F).map((f) => f.id), ['S1']), '要親簽的單另外算張數');
ok(eq(pickItems(F, ALL).map((x) => x.id), ['A1', 'A2', 'A3', 'A4']), '就算簽名單的編號混進勾選清單也不送');
ok(eq(pickItems([F[0], F[0]], ALL), [{ id: 'A1', rev: 2, step: 1 }]), '同一張重複出現只送一次');

// 全選全部成功
let f = fake();
const prog = [];
let res = await runApproveBatch(pickItems(F, ALL), { send: f.send, onProgress: (i, n) => prog.push(`${i}/${n}`) });
ok(eq(f.sent, [
  { id: 'A1', rev: 2, step: 1, decision: 'approve' }, { id: 'A2', rev: 1, step: 0, decision: 'approve' },
  { id: 'A3', rev: 1, step: 0, decision: 'approve' }, { id: 'A4', rev: 1, step: 0, decision: 'approve' }
]), '逐張送 {id,rev,step,decision:approve}，次數＝張數', f.sent);
ok(eq(res, { ok: ['A1', 'A2', 'A3', 'A4'], failed: [], unknown: null, unsent: [], dryrun: false }), '全部成功', res);
ok(eq(prog, ['1/4', '2/4', '3/4', '4/4']), '進度 第幾張／共幾張', prog);

// 快照：挑完之後清單資料變了也照舊的 rev／step 送
const live = [form('A1', { decide: true })];
const snap = pickItems(live, ALL);
live[0].rev = 9; live[0].step = 3;
ok(eq(snap, [{ id: 'A1', rev: 1, step: 0 }]), '送的是按確認當下的快照');

// 取消勾選
f = fake();
await runApproveBatch(pickItems(F, new Set(['A2', 'A4'])), { send: f.send });
ok(eq(f.sent.map((p) => p.id), ['A2', 'A4']), '只送勾選的', f.sent);
f = fake();
await runApproveBatch(pickItems(F, new Set()), { send: f.send });
ok(f.sent.length === 0, '一張都沒勾就什麼都不送');

// 後端明確回錯：其餘照送
f = fake({ A2: { ok: false, error: 'conflict', data: { message: '這張單剛被別人處理過' } }, A3: { ok: false, error: 'forbidden', data: { message: '你不是這一關的簽核人' } }, A4: { ok: false, error: 'not_found' } });
res = await runApproveBatch(pickItems(F, ALL), { send: f.send });
ok(f.sent.length === 4 && eq(res.ok, ['A1']) && res.unknown === null && res.unsent.length === 0, '回錯的那張不影響其他張', res);
ok(eq(res.failed, [{ id: 'A2', msg: '這張單剛被別人處理過，請重新整理' }, { id: 'A3', msg: '你不是這一關的簽核人' }, { id: 'A4', msg: '找不到這張單' }]), '沒核成的逐張記原因', res.failed);
const sum = summaryHtml(res, esc);
ok(sum.includes('核定成功 1 張') && sum.includes('沒核成 3 張') && sum.includes('A2：這張單剛被別人處理過') && !sum.includes('apv-oc-unknown'), '摘要列出沒核成的單號與原因', sum);

// 不知道有沒有寫進去：立刻停
for (const [label, answer] of [
  ['逾時', { ok: false, error: '請求逾時，請稍後再試' }],
  ['斷線', { ok: false, error: 'Failed to fetch' }],
  ['後端例外', { ok: false, error: '系統忙碌中，請稍後再試' }],
  ['櫃台 502', { ok: false, error: '舊系統暫時無法連線', status: 502 }],
  ['回應看不懂', { ok: false, error: '伺服器回應格式錯誤' }],
  ['send 丟例外', () => { throw new Error('boom'); }]
]) {
  f = fake({ A2: answer });
  res = await runApproveBatch(pickItems(F, ALL), { send: f.send });
  ok(eq(f.sent.map((p) => p.id), ['A1', 'A2']) && eq(res.unknown, { no: 2, id: 'A2' }) && eq(res.unsent, ['A3', 'A4']) && eq(res.ok, ['A1']), `${label}：停在那一張、後面不送、也不重送`, { sent: f.sent, res });
}
ok(summaryHtml(res, esc).includes('第 2 張（A2）結果不明、後面 2 張未送出，請重新整理後確認'), '結果不明的摘要文字', summaryHtml(res, esc));

// 登入過期：後面送了也一定失敗，停
f = fake({ A2: { ok: false, error: 'unauthorized' } });
res = await runApproveBatch(pickItems(F, ALL), { send: f.send });
ok(f.sent.length === 2 && res.failed.length === 1 && eq(res.unsent, ['A3', 'A4']) && res.unknown === null, '登入過期就停', res);
ok(summaryHtml(res, esc).includes('未送出 2 張'), '摘要寫未送出張數');

// 試跑模式（api.js 回 ok＋dryrun）：不算成功、不往下送
f = fake({ A1: { ok: true, dryrun: true, data: { dryRun: true } } });
res = await runApproveBatch(pickItems(F, ALL), { send: f.send });
ok(f.sent.length === 1 && res.dryrun && res.ok.length === 0 && res.unsent.length === 4, '試跑模式不算核定成功', res);

// 離開待我簽畫面：送完手上這張就不往下送
f = fake();
let alive = true;
res = await runApproveBatch(pickItems(F, ALL), { send: async (p) => { const r = await f.send(p); alive = false; return r; }, isAlive: () => alive });
ok(f.sent.length === 1 && eq(res.ok, ['A1']) && res.unsent.length === 3, '離開畫面就停', res);

// 確認清單
ok(totalText(approvable(F)) === '已選 4 張・金額合計 NT$ 11,101', '張數與金額合計（沒有金額的不計）', totalText(approvable(F)));
ok(totalText([F[4]]) === '已選 1 張' && totalText([]) === '已選 0 張', '都沒金額就不顯示合計');
const html = confirmHtml(approvable(F).concat(form('<x>', { decide: true })), 1, esc);
ok((html.match(/type="checkbox"[^>]* checked/g) || []).length === 5, '預設全勾');
ok(html.includes('另有 1 張需要親自簽名，請個別處理') && !confirmHtml([F[0]], 0, esc).includes('親自簽名'), '有簽名單才寫那一行');
ok(!html.includes('<x>') && html.includes('&lt;x&gt;'), '欄位有跳脫');

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
