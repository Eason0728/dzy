// node test/staff-leave-checklist-front.test.mjs —— 離職提醒前端（modules/staff-shared/leave-checklist.js）與登記離職後的接線
// ⚠ 全是假資料（測試甲、DZY9xx）。
'use strict';
import * as C from '../modules/staff-shared/leave-checklist.js';

let passed = 0, failed = 0;
const ok = (c, l, x) => { if (c) { passed++; console.log('PASS: ' + l); } else { failed++; console.error('FAIL: ' + l + (x !== undefined ? '\n  ' + JSON.stringify(x) : '')); } };
const keys = (a) => a.map((x) => x.key).join(',');
const text = (a, k) => (a.filter((x) => x.key === k)[0] || {}).text || '';
const P = (o) => Object.assign({ emp_no: 'DZY902', name: '測試乙', status: 'active', title: 'sm', last_day: '2026-12-31' }, o || {});
const info = (n, lead, self) => ({ info: { pending_self_sign: self || 0, pending_sign: n, store_lead: lead }, dorm: null });
const BEFORE = { today: '2026-12-01' };

// ---- 四項內容 ----
let a = C.leaveChecklistItems(P(), info(3, true));
ok(keys(a) === 'dorm,approval,password,payroll', '店長＋3 件待簽 → 四項', keys(a));
ok(text(a, 'approval').includes('輪到他簽的單有 3 件') && text(a, 'approval').includes('改派') && text(a, 'approval').includes('往上一級') && !text(a, 'approval').includes('本人簽名'), '只有一般待簽：件數＋會自動交給別人＋指定接手要改派');
const selfOnly = text(C.leaveChecklistItems(P(), info(0, false, 1), BEFORE), 'approval');
ok(selfOnly.includes('本人簽名的單有 1 件') && selfOnly.includes('不能改派') && selfOnly.includes('最後上班日當天起') && selfOnly.includes('簽完') && !selfOnly.includes('自動交給'), '★只有本人簽名單：不能改派、要先簽完，不可說會自動交給別人', selfOnly);
const both = text(C.leaveChecklistItems(P(), info(2, false, 1), BEFORE), 'approval');
ok(both.includes('本人簽名的單有 1 件') && both.includes('其他輪到他簽的單有 2 件'), '★兩者都有：分開兩個件數', both);
ok(!C.leaveChecklistItems(P(), info(0, false, 0), BEFORE).some((x) => x.key === 'approval'), '★兩者皆 0：不顯示簽核那行');
const passedDay = text(C.leaveChecklistItems(P(), info(0, false, 1), { today: '2026-12-31' }), 'approval');
ok(passedDay.includes('已不能登入') && !passedDay.includes('簽完'), '最後上班日當天／已過：直接說他已不能登入', passedDay);
const offSelf = text(C.leaveChecklistItems(P(), info(1, false, 1), { disabled: true }), 'approval');
ok(offSelf.includes('停用前有 1 件要他本人簽名') && offSelf.includes('停住') && offSelf.includes('停用前有 1 件其他'), '剛停用：本人簽名單停住，其他自動交給別人', offSelf);
ok(!/不會自動/.test(text(a, 'approval')), '待簽：不可寫「不會自動轉人」（系統實際會往上走）');
a = C.leaveChecklistItems(P(), info(0, false));
ok(keys(a) === 'dorm,payroll', '沒有待簽單、不是店長 → 不出現簽核與密碼那兩行', keys(a));
ok(keys(C.leaveChecklistItems(P({ title: 'sm' }), info(0, false))) === 'dorm,payroll', '後端說不是店長就以後端為準');
ok(keys(C.leaveChecklistItems(P({ title: 'ft' }), info(0, true))) === 'dorm,password,payroll', '店長角色才出現密碼提醒（值班主管、兼任由後端判）');
a = C.leaveChecklistItems(P(), { info: null, dorm: null });
ok(text(a, 'approval').includes('讀不到') && keys(a).includes('password'), '後端讀不到 → 提醒自己去查；密碼退回用職稱判斷');
ok(!C.leaveChecklistItems(P({ title: 'ft' }), { info: null, dorm: null }).some((x) => x.key === 'password'), '讀不到且職稱不是店長 → 不出現密碼');
ok(text(C.leaveChecklistItems(P(), info(2, false), { disabled: true }), 'approval').startsWith('停用前有 2 件輪到他簽'), '剛停用 → 說明是停用前的件數');
ok(['不是每天自動跑', '打開他發薪那家店的薪資頁', '手填的離職日跟名單不同', '已鎖定', '沒有打卡帳號'].every((w) => text(C.leaveChecklistItems(P(), info(0, false)), 'payroll').includes(w)), '薪資：觸發條件＋不會自動處理的例外');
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
  api: { call: async (m, act, pl) => { calls.push([m, act, pl]); if (act === 'staffLeaveChecklist') return { ok: true, data: { emp_no: 'DZY902', pending_self_sign: 0, pending_sign: 1, store_lead: true } }; if (act === 'list') return { ok: true, data: { contracts: cs } }; return { ok: true, data: { emp_no: 'DZY902', last_day: pl.last_day } }; } }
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

// ---- 名單頁按「停用帳號」：預讀卡住或出錯，停用都要送出 ----
{
  const { mountList } = await import('../modules/staff/views/list.js');
  const realSetTimeout = globalThis.setTimeout;
  const tick = () => new Promise((r) => realSetTimeout(r, 0));
  const limits = [];   // 5 秒上限攔下來手動觸發，不真的等
  globalThis.setTimeout = (fn, ms, ...a) => (ms === 5000 ? limits.push(() => fn(...a)) : realSetTimeout(fn, ms, ...a));
  const person = P({ status: 'active', last_day: '' });
  const fakeNode = () => {
    const kids = {}, on = {};
    return {
      innerHTML: '', style: {}, on,
      querySelector(s) { return kids[s] || (kids[s] = fakeNode()); },
      querySelectorAll: () => [],
      addEventListener(type, fn) { on[type] = fn; },
      setAttribute: () => {}, getAttribute: () => null, focus: () => {}
    };
  };
  const clickDisable = async (preRead) => {
    const sent = [], loading = [];
    const el = fakeNode();
    const ctx = {
      can: () => false, user: {}, params: {}, fmt: { esc: (v) => String(v) },
      ui: { confirm: async () => true, loading: (on) => loading.push(on), toast: () => {}, dialog: () => Promise.resolve('ok') },
      api: { call: (m, act) => {
        sent.push(act);
        if (act === 'staffList') return Promise.resolve({ ok: true, data: { staff: [person] } });
        if (act === 'staffLeaveChecklist') return preRead();
        if (act === 'staffSetActive') return Promise.resolve({ ok: true, data: { staff: Object.assign({}, person, { status: 'disabled' }) } });
        return Promise.resolve({ ok: false });
      } }
    };
    limits.length = 0;
    mountList(el, ctx);
    await tick();
    const btn = { getAttribute: (k) => (k === 'data-act' ? 'disable' : person.emp_no) };
    el.querySelector('[data-role="panel"]').on.click({ target: { closest: (s) => (s === '[data-act]' ? btn : null) } });
    await tick();
    return { sent, loading };
  };

  let t = await clickDisable(() => new Promise(() => {}));
  ok(t.sent.includes('staffLeaveChecklist') && !t.sent.includes('staffSetActive') && limits.length === 1, '預讀沒回來、上限還沒到 → 先等', t.sent);
  if (limits[0]) limits[0]();
  await tick();
  ok(t.sent.includes('staffSetActive'), '★預讀永不結束：5 秒上限到了照樣送出停用', t.sent);
  ok(t.loading.filter(Boolean).length === t.loading.filter((x) => !x).length, '★載入遮罩有收掉', t.loading);
  t = await clickDisable(() => { throw new Error('x'); });
  ok(t.sent.includes('staffSetActive'), '★預讀丟錯 → 停用照樣送出', t.sent);
  t = await clickDisable(() => Promise.reject(new Error('x')));
  ok(t.sent.includes('staffSetActive'), '★預讀 reject → 停用照樣送出', t.sent);
  globalThis.setTimeout = realSetTimeout;
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
