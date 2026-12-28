// node test/staff-leave-checklist-front.test.mjs —— 離職提醒前端（modules/staff-shared/leave-checklist.js）與登記離職後的接線
// ⚠ 全是假資料（測試甲、DZY9xx）。
'use strict';
import * as C from '../modules/staff-shared/leave-checklist.js';

let passed = 0, failed = 0;
const ok = (c, l, x) => { if (c) { passed++; console.log('PASS: ' + l); } else { failed++; console.error('FAIL: ' + l + (x !== undefined ? '\n  ' + JSON.stringify(x) : '')); } };
const keys = (a) => a.map((x) => x.key).join(',');
const text = (a, k) => (a.filter((x) => x.key === k)[0] || {}).text || '';
const P = (o) => Object.assign({ emp_no: 'DZY902', name: '測試乙', status: 'active', title: 'sm', last_day: '2026-12-31' }, o || {});
const info = (n, lead) => ({ info: { pending_sign: n, store_lead: lead }, dorm: null });

// ---- 四項內容 ----
let a = C.leaveChecklistItems(P(), info(3, true));
ok(keys(a) === 'dorm,approval,password,payroll', '店長＋3 件待簽 → 四項', keys(a));
ok(text(a, 'approval').includes('目前有 3 件') && text(a, 'approval').includes('改派') && text(a, 'approval').includes('往上一級'), '待簽：件數＋會自動改給別人＋指定接手要改派');
ok(!/不會自動/.test(text(a, 'approval')), '待簽：不可寫「不會自動轉人」（系統實際會往上走）');
a = C.leaveChecklistItems(P(), info(0, false));
ok(keys(a) === 'dorm,payroll', '沒有待簽單、不是店長 → 不出現簽核與密碼那兩行', keys(a));
ok(keys(C.leaveChecklistItems(P({ title: 'sm' }), info(0, false))) === 'dorm,payroll', '後端說不是店長就以後端為準');
ok(keys(C.leaveChecklistItems(P({ title: 'ft' }), info(0, true))) === 'dorm,password,payroll', '店長角色才出現密碼提醒（值班主管、兼任由後端判）');
a = C.leaveChecklistItems(P(), { info: null, dorm: null });
ok(text(a, 'approval').includes('讀不到') && keys(a).includes('password'), '後端讀不到 → 提醒自己去查；密碼退回用職稱判斷');
ok(!C.leaveChecklistItems(P({ title: 'ft' }), { info: null, dorm: null }).some((x) => x.key === 'password'), '讀不到且職稱不是店長 → 不出現密碼');
ok(text(C.leaveChecklistItems(P(), info(2, false), { disabled: true }), 'approval').startsWith('停用前有 2 件'), '剛停用 → 說明是停用前的件數');
ok(text(C.leaveChecklistItems(P(), info(0, false)), 'payroll').includes('才會依最後上班日'), '薪資：有離職日 → 打開薪資頁才同步');
ok(text(C.leaveChecklistItems(P({ last_day: '', status: 'disabled' }), info(0, false)), 'payroll').includes('不會自動停用'), '薪資：只停用沒離職日 → 要手動');

// ---- 宿舍 ----
const cs = [{ name: '測試乙', status: '在住' }, { name: '測試 乙', status: '待簽' }, { name: '測試乙', status: '已退宿' }, { name: '測試甲', status: '在住' }];
ok(C.dormMatchCount(cs, '測試乙') === 2, '同名進行中合約：在住＋待簽、忽略空白；已退宿不算');
ok(C.dormMatchCount(cs, '') === 0 && C.dormMatchCount(undefined, '測試乙') === 0, '空名字／空清單 → 0');
ok(text(C.leaveChecklistItems(P(), { info: null, dorm: 2 }), 'dorm').includes('比對到 2 份'), '宿舍：有比對到寫份數');
ok(text(C.leaveChecklistItems(P(), { info: null, dorm: 0 }), 'dorm').includes('沒有找到'), '宿舍：比對 0 份');
ok(!text(C.leaveChecklistItems(P(), { info: null, dorm: null }), 'dorm').includes('比對'), '宿舍：沒權限查 → 只有文字提醒');
ok(C.leaveChecklistHtml([{ key: 'x', title: '<b>', text: '"&' }]).includes('&lt;b&gt;'), '文字有跳脫');

// ---- 取資料 ----
const calls = [];
const mkCtx = (over) => Object.assign({
  can: () => true,
  api: { call: async (m, act, pl) => { calls.push([m, act, pl]); if (act === 'staffLeaveChecklist') return { ok: true, data: { emp_no: 'DZY902', pending_sign: 1, store_lead: true } }; if (act === 'list') return { ok: true, data: { contracts: cs } }; return { ok: true, data: { emp_no: 'DZY902', last_day: pl.last_day } }; } }
}, over || {});
ok((await C.fetchLeaveInfo(mkCtx(), 'me', P())).pending_sign === 1 && calls[0][0] === 'me', '待簽資料走呼叫端的模組 id');
ok(await C.fetchLeaveInfo(mkCtx({ api: { call: async () => ({ ok: false, error: '未知的動作' }) } }), 'staff', P()) === null, '舊後端沒有這支 → null，不報錯');
ok(await C.fetchLeaveInfo(mkCtx({ api: { call: async () => { throw new Error('x'); } } }), 'staff', P()) === null, '丟例外 → null');
ok(await C.fetchLeaveInfo(mkCtx({ api: { call: async () => ({ ok: true, dryrun: true, data: {} }) } }), 'staff', P()) === null, '試跑模式回應 → null');
ok(await C.fetchDormCount(mkCtx(), P()) === 2, '有 dorm.read → 查既有 dorm list');
calls.length = 0;
ok(await C.fetchDormCount(mkCtx({ can: (p) => p !== 'dorm.read' }), P()) === null && calls.length === 0, '★沒有 dorm.read → 根本不呼叫');

// ---- 登記離職成功後跳提示 ----
const fakeEl = () => { const d = { innerHTML: '', querySelector: () => ({ value: '2026-12-31' }) }; return d; };
globalThis.document = { createElement: fakeEl };
const { handleClockAct } = await import('../modules/staff-shared/clock-ui.js');
{
  const dialogs = [], toasts = [];
  let reloaded = 0;
  calls.length = 0;
  const ctx = mkCtx({ ui: { dialog: (o) => { dialogs.push(o); return Promise.resolve('ok'); }, toast: (t) => toasts.push(t), loading: () => {} } });
  const done = await handleClockAct('leave', P({ last_day: '' }), { ctx, mod: 'staff', viewer: { isHq: true }, reload: async () => { reloaded++; } });
  await new Promise((r) => setTimeout(r, 0));
  ok(done === true && reloaded === 1 && dialogs.length === 2 && dialogs[1].title.startsWith(C.CHECKLIST_TITLE), '登記離職成功 → 重讀名單後跳提示', dialogs.map((d) => d.title));
  const html = dialogs[1].body.innerHTML;
  ok(['dorm', 'approval', 'password', 'payroll'].every((k) => html.includes(`data-item="${k}"`)), '提示視窗有四項', html);
  ok(calls.filter((c) => c[1] === 'staffLeave').length === 1 && calls.every((c) => ['staffLeave', 'staffLeaveChecklist', 'list'].indexOf(c[1]) !== -1), '除了登記離職只多了兩支讀取', calls.map((c) => c[1]));
}
{
  const dialogs = [];
  const ctx = mkCtx({ api: { call: async () => ({ ok: false, error: '不行' }) }, ui: { dialog: (o) => { dialogs.push(o); return Promise.resolve(dialogs.length === 1 ? 'ok' : null); }, toast: () => {}, loading: () => {} } });
  await handleClockAct('leave', P({ last_day: '' }), { ctx, mod: 'staff', viewer: { isHq: true }, reload: async () => {} });
  ok(dialogs.every((d) => !d.title.startsWith(C.CHECKLIST_TITLE)), '登記失敗 → 不跳提示');
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
