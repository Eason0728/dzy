// node test/staff-master-front.test.mjs —— 員工名單統一前端的純函式與接線檢查（docs/personnel/master-data/task.md D1–D6）
'use strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateManifest } from '../platform/manifest-check.js';
import * as L from '../modules/staff-shared/clock-lib.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0, failed = 0;
const ok = (c, l) => { if (c) { passed++; console.log('PASS: ' + l); } else { failed++; console.error('FAIL: ' + l); } };

// ---- 日期限制（D2）----
ok(L.addDays('2026-10-13', -7) === '2026-10-06', 'addDays 往回 7 天');
ok(L.addDays('2026-03-01', -1) === '2026-02-28' && L.addDays('2024-03-01', -1) === '2024-02-29', 'addDays 跨月與閏年');
ok(L.addDays('2026-13-01', 1) === '', 'addDays 格式錯回空字串');
ok(L.leaveMinDate('2026-10-13', false) === '2026-10-06' && L.leaveMinDate('2026-10-13', true) === '', '店長最小日=今天-7；總部不擋');
ok(L.leaveDateError('2026-10-06', '2026-10-13', false) === '', '店長：第 7 天可以');
ok(L.leaveDateError('2026-10-05', '2026-10-13', false).includes('7 天'), '店長：第 8 天擋下並說最多補 7 天');
ok(L.leaveDateError('2026-01-01', '2026-10-13', true) === '', '總部：不擋往回');
ok(L.leaveDateError('2026-10-13', '2026-10-13', false) === '' && L.leaveDateError('2026-10-31', '2026-10-13', false) === '', '今天與未來日可登記');
ok(L.leaveDateError('2027-10-13', '2026-10-13', true) !== '' && L.leaveDateError('2027-10-12', '2026-10-13', true) === '', '今天+365 天以後不收');
ok(L.leaveDateError('', '2026-10-13', false) !== '' && L.leaveDateError('2026-02-30', '2026-10-13', false) !== '', '空白與不存在的日期擋下');
ok(L.leaveLabel('2026-10-31') === '10/31 離職' && L.leaveLabel('2026-01-05') === '1/5 離職' && L.leaveLabel('') === '', '離職標籤 10/31 離職');

// ---- 打卡已停 n/m ----
ok(L.stoppedLabel({ clock_total: 3, clock_stopped: 2, last_day: '2026-10-31' }) === '打卡已停 2/3', '打卡已停 2/3');
ok(L.stoppedLabel({ clock_total: 1, clock_stopped: 0, status: 'disabled' }) === '打卡已停 0/1', '已停用也顯示');
ok(L.stoppedLabel({ clock_total: 2, clock_stopped: 0 }) === '' && L.stoppedLabel({ clock_total: 0, last_day: '2026-10-31' }) === '', '在職無離職日、或沒有打卡 → 不顯示');
ok(L.allStopped({ clock_total: 2, clock_stopped: 2 }) && !L.allStopped({ clock_total: 2, clock_stopped: 1 }) && !L.allStopped({ clock_total: 0 }), 'allStopped');

// ---- 權限顯示判斷（D2/D3）----
const lead = { isHq: false, isLead: true, user: { username: 'DZY010' } };
const hq = { isHq: true, isLead: false, user: { username: 'DZY001' } };
const p = (o) => Object.assign({ emp_no: 'DZY050', status: 'active', clock_total: 1, clock_stopped: 0, last_day: '', can_cancel_leave: false }, o);
ok(L.personActions(p(), lead).link && L.personActions(p(), hq).link, '店長與總部看得到「顯示打卡連結」');
ok(!L.personActions(p(), { isHq: false, isLead: false }).link && !L.personActions(p(), {}).leave, '其他人（非店長非總部）看不到連結與離職');
ok(!L.personActions(p({ clock_total: 0 }), hq).link, '沒有生效打卡對照 → 不顯示連結');
ok(!L.personActions(p({ status: 'disabled' }), hq).link && !L.personActions(p({ status: 'disabled' }), hq).leave, '已停用 → 不顯示連結、不能登記離職');
ok(!L.personActions(p({ emp_no: 'DZY010' }), lead).leave, '店長不能對自己登記離職');
ok(L.personActions(p({ last_day: '2026-10-31', can_cancel_leave: true }), lead).cancelLeave, '可撤銷時出現撤銷鈕');
ok(!L.personActions(p({ last_day: '2026-10-01', can_cancel_leave: false }), hq).cancelLeave, '不可撤銷（已過）→ 沒有撤銷鈕');
ok(!L.personActions(p({ last_day: '', can_cancel_leave: true }), hq).cancelLeave, '沒登記離職 → 沒有撤銷鈕');
ok(!L.personActions(p({ emp_no: 'DZY010', last_day: '2026-10-31', can_cancel_leave: true }), lead).cancelLeave, '店長不能撤銷自己的離職');
ok(L.personActions(p(), hq).rename && !L.personActions(p(), lead).rename, '改名只有總部');
ok(L.personActions(p({ status: 'disabled' }), hq).reinstate && !L.personActions(p(), hq).reinstate && !L.personActions(p({ status: 'disabled' }), lead).reinstate, '復職只有總部、且只對已停用的人');
ok(!L.personActions(p({ status: 'unclaimed' }), hq).rename, '未開通者走既有改姓名，不重複出現');

// ---- 新增表單 ----
const good = { name: '測試人', title: 'pt', hire_date: '2026-10-13', phone: '0912-000-111' };
ok(L.addFormErrors(good, '2026-10-13').length === 0, '新增表單：合格');
ok(L.addFormErrors({ ...good, phone: '0812000111' }, '2026-10-13').length === 1, '手機非 09 開頭擋下');
ok(L.addFormErrors({ ...good, name: ' ' }, '2026-10-13').length === 1 && L.addFormErrors({ ...good, name: 'x'.repeat(31) }, '2026-10-13').length === 1, '姓名空白／超過 30 字擋下');
ok(L.addFormErrors({ ...good, hire_date: '1999-12-31' }, '2026-10-13').length === 1 && L.addFormErrors({ ...good, hire_date: '2028-01-01' }, '2026-10-13').length === 1, '到職日太早／太晚擋下');
ok(L.addFormErrors({ ...good, title: '' }, '2026-10-13').length === 1, '沒選職稱擋下');
ok(L.addUnitChoice(lead, [], 'mzt-gf').fixed === true && L.addUnitChoice(lead, [], 'mzt-gf').unit === 'mzt-gf', '店長版單位固定為自己單位');
ok(L.addUnitChoice(hq, [{ code: 'a' }], '').fixed === false && L.addUnitChoice(hq, [{ code: 'a' }], '').options.length === 1, '總部版可選單位');

// ---- 輪詢（D1：每 3 秒、最多 60 秒）----
function fakeClock() {
  let t = 0; const sleeps = [];
  return { now: () => t, sleep: async (ms) => { sleeps.push(ms); t += ms; }, sleeps, get t() { return t; } };
}
{
  const c = fakeClock(); let n = 0;
  const r = await L.pollJob(async () => ({ ok: true, data: { state: ++n >= 3 ? 'done' : 'running', emp_id: 'E09' } }), c);
  ok(r.status === 'done' && r.job.emp_id === 'E09' && n === 3, '輪詢：第 3 次拿到 done，打卡編號帶回');
  ok(c.sleeps.every((x) => x === 3000) && c.sleeps.length === 2, '輪詢：間隔 3 秒');
}
{
  const c = fakeClock(); let n = 0;
  const r = await L.pollJob(async () => { n++; return { ok: true, data: { state: 'pending' } }; }, c);
  ok(r.status === 'timeout', '輪詢：一直 pending → 逾時');
  ok(c.t <= 60000 && c.t >= 57000, '輪詢：逾時時間不超過 60 秒（' + c.t + 'ms）');
  ok(n === 21, '輪詢：60 秒內共問 21 次（0,3,…,60 秒）：' + n);
}
{
  const r = await L.pollJob(async () => ({ ok: true, data: { state: 'failed', last_error: 'x' } }), fakeClock());
  ok(r.status === 'failed', '輪詢：failed → 失敗畫面');
  const r2 = await L.pollJob(async () => ({ ok: true, data: { state: 'cancelled' } }), fakeClock());
  ok(r2.status === 'failed', '輪詢：cancelled 也算失敗');
  const r3 = await L.pollJob(async () => ({ ok: false, code: 'no_job', error: '找不到' }), fakeClock());
  ok(r3.status === 'failed', '輪詢：查不到單 → 失敗');
}
{
  const c = fakeClock(); let n = 0;
  const r = await L.pollJob(async () => { n++; if (n < 4) throw new Error('network'); return { ok: true, data: { state: 'done', emp_id: 'E1' } }; }, c);
  ok(r.status === 'done', '輪詢：中間網路失敗會繼續問');
  const c2 = fakeClock();
  const r2 = await L.pollJob(async () => { throw new Error('down'); }, c2);
  ok(r2.status === 'timeout', '輪詢：網路一直失敗 → 逾時，不會當成成功');
}
{
  let stop = false; let n = 0;
  const r = await L.pollJob(async () => { n++; if (n === 2) stop = true; return { ok: true, data: { state: 'running' } }; }, { ...fakeClock(), shouldStop: () => stop });
  ok(r.status === 'stopped' && n === 2, '輪詢：關掉畫面就停止，不再呼叫後端');
}

// ---- 打卡連結（D3）----
ok(L.clockLinkUrl('gf', 'Ab+3x/7m') === 'https://eason0728.github.io/mala-clock-in/clock.html?k=Ab%2B3x%2F7m', '光復打卡網址：clock.html?k=（金鑰編碼）');
ok(L.clockLinkUrl('mztjs', 'K1').endsWith('/clock-mztjs.html?k=K1') && L.clockLinkUrl('cf', 'K1').endsWith('/clock-cf.html?k=K1') && L.clockLinkUrl('hq', 'K1').endsWith('/clock-hq.html?k=K1'), '各店頁名（stores.json page 欄）');
ok(L.clockLinkUrl('zzz', 'K1') === '' && L.clockLinkUrl('gf', '') === '', '店代碼不認得或沒金鑰 → 空字串（畫面只顯示金鑰）');
ok(L.linkOutcome({ status: 'done', job: { link_key: 'KK' } }).kind === 'ok', 'linkOutcome：拿到金鑰');
ok(L.linkOutcome({ status: 'done', job: { link_expired: true } }).kind === 'expired', 'linkOutcome：已取走／過期');
ok(L.linkOutcome({ status: 'timeout', job: null }).kind === 'timeout' && L.linkOutcome({ status: 'failed', job: { last_error: 'x' } }).kind === 'failed', 'linkOutcome：逾時／失敗');

// ---- 首頁提醒 D5 ----
const A = {
  outbox_failed: [{ job_id: 'J1' }], unmapped: [{}, {}], left_but_active: [{}], pending_confirm: { count: 4, items: [] },
  no_home_map: ['DZY1'], name_diff: [{}], payroll_diff: [{}], transfer_ask: [{}], needs_hq_count: 2, candidates_count: 3
};
const rowsHq = L.alertRows(A, hq);
ok(rowsHq.length === 10, '總部：每一類一列（共 10 類）：' + rowsHq.length);
ok(rowsHq.find((r) => r.key === 'outbox_failed').retry === true && rowsHq.find((r) => r.key === 'outbox_failed').view === 'clockmap' && rowsHq.find((r) => r.key === 'outbox_failed').params.t === 'jobs', '失敗待辦單那列帶重試、導到打卡對照');
ok(rowsHq.find((r) => r.key === 'pending_confirm').count === 4 && rowsHq.find((r) => r.key === 'unmapped').text.includes('2'), '件數寫進文字');
const rowsLead = L.alertRows({ ...A, needs_hq_count: 0, candidates_count: 0 }, lead);
ok(!rowsLead.some((r) => ['payroll_diff', 'payroll_check_missing', 'transfer_ask', 'needs_hq', 'candidates'].includes(r.key)), '店長看不到總部才有的類別');
ok(rowsLead.find((r) => r.key === 'pending_confirm').view === 'clock' && rowsLead.find((r) => r.key === 'outbox_failed').view === 'team', '店長的提醒導到「打卡對照」「我的單位」分頁');
ok(L.alertRows({}, hq).length === 0 && L.alertRows(null, hq).length === 0, '全零異常 → 沒有任何提醒列');
ok(L.staleSyncStores({ gf: '2026-10-13 00:10:00', cf: '2026-10-11 00:10:00' }, Date.parse('2026-10-13T12:00:00+08:00')).join() === 'cf', '超過 26 小時沒同步的店會被點名');


// ---- 薪資主檔對打卡名冊：全店擴充（2026-11-30）----
{
  const rows = L.alertRows({ payroll_diff: [{}, {}], payroll_check_missing: [{ store_code: 'cf' }] }, hq);
  const pd = rows.find((r) => r.key === 'payroll_diff'), pm = rows.find((r) => r.key === 'payroll_check_missing');
  ok(pd && pd.count === 2 && pd.view === 'clockmap' && pd.params.t === 'paydiff' && pd.text.includes('2'), 'NC 首頁：薪資主檔對不上 → 導到打卡對照「薪資對照」分頁、件數寫進文字', pd);
  ok(pm && pm.count === 1 && pm.level === 'warn' && pm.params.t === 'paydiff' && /沒檢查到/.test(pm.text) && /不代表沒問題/.test(pm.text), 'NC 首頁：資料沒讀到有獨立一列「沒檢查到（不代表沒問題）」', pm);
  ok(!/姓名不同，請會計改成一致/.test(pd.text), 'NC 首頁：提醒文字不再只講姓名');
  const t1 = L.payDiffText({ kind: 'missing', emp_id: 'T19', pay_store: 'MZTGF', hint_emp_ids: ['T12'], master_active: true });
  ok(/T19/.test(t1.what) && /T12/.test(t1.fix) && /薪酬管理 → 員工設定/.test(t1.fix) && t1.note === '', 'NC 說明（工號不存在＋同名帳號）：寫出該改成哪個代號、去哪改');
  const t2 = L.payDiffText({ kind: 'missing', emp_id: 'T19', pay_store: 'MZTGF', hint_emp_ids: [], master_active: null });
  ok(/離職就把主檔停用/.test(t2.fix) && /沒讀到/.test(t2.note), 'NC 說明（工號不存在、沒有同名帳號）：請確認是否離職；在職狀態沒讀到會加註');
  const t3 = L.payDiffText({ kind: 'name', emp_id: 'H13', pay_store: 'MZTHQ', payroll_name: '甲', roster_name: '乙', roster_active: false, hint_emp_ids: [] });
  ok(/甲/.test(t3.what) && /乙/.test(t3.what) && /停用/.test(t3.what) && /已是不同的人/.test(t3.fix) && /墨竹亭總部/.test(t3.title), 'NC 說明（同工號不同人）：兩邊姓名都寫出來、說明打卡帳號停用中');
  const t4 = L.payDiffText({ kind: 'dup', emp_id: 'H05', pay_store: 'HQ', pay_stores: ['HQ', 'MZTHQ'] });
  ok(/鼎兆元總部、墨竹亭總部/.test(t4.what) && /只留/.test(t4.fix), 'NC 說明（兩家搶同一帳號）：列出兩家');
  const t6 = L.payDiffText({ kind: 'nomaster', emp_id: 'N90', pay_store: 'MZTGF', roster_name: '新同事', store_name: '墨竹亭 新竹光復', last_punch: '2026-11-28', hint_emp_ids: [], master_active: null });
  ok(t6.title === '新同事（N90）：有打卡、沒有薪資主檔' && t6.what === '這位同仁在墨竹亭 新竹光復有在職的打卡帳號 N90、最近有打卡（2026-11-28），但沒有任何薪資主檔會算到他。' && t6.fix === '請會計到「薪酬管理 → 差異清單」把他帶入「墨竹亭光復」，或確認他不經系統發薪。' && t6.note === '', 'NC 說明（有打卡、沒有主檔）：白話、寫出怎麼處理', t6);
  const t5 = L.payDiffText({ emp_id: 'E5', pay_store: 'SSLGF', payroll_name: 'x', roster_name: 'y' });
  ok(/小辛辣光復/.test(t5.title), 'NC 舊格式（沒有 kind）當姓名不同、店名轉白話');
  const ui = fs.readFileSync(path.join(ROOT, 'modules/staff-shared/clock-ui.js'), 'utf8');
  ok(/\['paydiff', '薪資對照'\]/.test(ui) && /paydiff: payDiffHtml/.test(ui) && /payDiffText/.test(ui), 'NC 打卡對照畫面有「薪資對照」分頁、用 payDiffText 逐筆畫');
}

// ---- 缺口補強（2026-10-13）：is_self、dryrun 白名單、結案 ----
ok(L.isSelf({ emp_no: 'DZY010', is_self: true }, {}) === true && L.isSelf({ emp_no: 'DZY010', is_self: false }, { username: 'DZY010' }) === false, 'isSelf：後端給的 is_self 優先');
ok(!L.personActions({ emp_no: 'DZY010', status: 'active', clock_total: 1, is_self: true }, lead).leave, '店長不能對 is_self 那列登記離職（按鈕不出現）');
ok(L.personActions({ emp_no: 'DZY010', status: 'active', clock_total: 1, is_self: true, last_day: '2026-10-31', can_cancel_leave: true }, hq).cancelLeave, '總部對自己那列的撤銷不受店長限制（後端另擋）');
{
  const { isReadAction } = await import('../platform/dryrun.js');
  for (const a of ['staffUnitList', 'clockMapList', 'clockAlerts']) ok(isReadAction('platform', a, {}), `dryrun 放行讀取 ${a}`);
  ok(isReadAction('platform', 'staffReinstate', { emp_no: 'DZY001', preview: true }), 'dryrun 放行 staffReinstate preview:true');
  ok(!isReadAction('platform', 'staffReinstate', { emp_no: 'DZY001' }) && !isReadAction('platform', 'staffReinstate', { emp_no: 'DZY001', preview: false }), 'dryrun 擋真正的 staffReinstate');
  for (const a of ['staffCreateByUnit', 'staffLeave', 'staffLeaveCancel', 'staffRename', 'clockLink', 'clockJobStatus', 'clockMapDecide', 'clockMapBuild', 'clockOutboxRetry', 'clockOutboxCancel', 'clockOldHomeDecide', 'clockCandidateCreate', 'clockCandidateDismiss']) ok(!isReadAction('platform', a, {}), `dryrun 擋（非純讀取）${a}`);
}
{
  const ui = fs.readFileSync(path.join(ROOT, 'modules/staff-shared/clock-ui.js'), 'utf8');
  ok(/clockOutboxCancel/.test(ui) && /data-act="job-cancel"/.test(ui) && /請填結案原因/.test(ui), '待辦單每筆有「結案」鈕，必填原因後送 clockOutboxCancel');
  ok(/data\.confirmed/.test(ui) && /personFilter\('?\w*'?/.test(ui) && /name_diff === true/.test(fs.readFileSync(path.join(ROOT, 'modules/staff-shared/clock-lib.js'), 'utf8')), '全部對照用後端 confirmed；打卡姓名不同用 name_diff 布林');
  ok(/auto_support_map: '自動（已確認身分的跨店支援）'/.test(ui) && /data-role="cm-source"/.test(ui), '全部對照看得出自動確認（auto_support_map 中文標籤）');
  ok(!/btn btn-primary" data-act="cm-yes"/.test(ui) && /data-act="cm-yes"/.test(ui), '「對」不是紅色主按鈕（改用 --ok 綠）');
  ok(/isHq && confirmed \? `<button[^`]*data-act="cm-drop"[^`]*移除這筆對照/.test(ui), '已確認的對照：只有總部看得到「移除這筆對照」');
  ok(/a === 'cm-drop'[\s\S]{0,400}ctx\.ui\.confirm\([\s\S]{0,300}decision: 'reject'/.test(ui), '「移除這筆對照」先確認、再送 clockMapDecide reject');
}

// ---- 第 4 段：在主店建打卡帳號（總部，no_home_map 異常列）----
ok(L.personActions(p({ no_home: true, clock_total: 1 }), hq).addHome, '總部看 no_home 列有「在主店建打卡帳號」');
ok(!L.personActions(p({ no_home: true }), lead).addHome, '★店長看不到「在主店建打卡帳號」');
ok(!L.personActions(p({ no_home: false }), hq).addHome && !L.personActions(p({}), hq).addHome, '不在 no_home_map 的列沒有這顆鈕');
ok(!L.personActions(p({ no_home: true, status: 'disabled' }), hq).addHome, '已停用沒有這顆鈕');
ok(L.personFilter('nohome', { status: 'unclaimed', clock_total: 1, no_home: true }, '2026-10-14') && !L.personFilter('nohome', { status: 'active', clock_total: 0, no_home: false }, '2026-10-14'), 'nohome 篩選：後端有帶 no_home 就照它（與首頁 no_home_map 一致）');
ok(L.personFilter('nohome', { status: 'active', clock_total: 0 }, '2026-10-14') && !L.personFilter('nohome', { status: 'active', clock_total: 1 }, '2026-10-14'), 'nohome 篩選：舊後端沒帶 no_home → 退回舊判斷');
{
  const { isReadAction } = await import('../platform/dryrun.js');
  ok(!isReadAction('platform', 'clockAddHome', { emp_no: 'DZY001' }), 'dryrun 擋 clockAddHome（寫入）');
  const ui = fs.readFileSync(path.join(ROOT, 'modules/staff-shared/clock-ui.js'), 'utf8');
  ok(/'add-home'/.test(ui) && /在主店建打卡帳號/.test(ui) && /'clockAddHome'/.test(ui) && /openAddHome[\s\S]*ctx\.ui\.dialog[\s\S]*clockAddHome[\s\S]*env\.reload\(\)/.test(ui), '「在主店建打卡帳號」鈕：先 dialog 確認、送 clockAddHome、成功後重新整理');
}


// ---- 第 2 輪審查修正（issue #1）----
// #15 後端 clockAlerts 的每個 key，前端都要有對應的一列（後端新增 key 沒接前端 → 這條紅）
{
  const gs = fs.readFileSync(path.join(ROOT, 'apps-script/platform/StaffClock.gs'), 'utf8');
  const lit = /var empty = \{([\s\S]*?)\};\n/.exec(gs)[1];
  const backendKeys = Array.from(lit.matchAll(/(\w+):/g)).map((m) => m[1]).filter((k, i, a) => a.indexOf(k) === i && k !== 'count' && k !== 'items'); // count／items 是 pending_confirm 的內層欄位
  const NOT_ALERT = ['counts', 'last_sync', 'name_diff_items', 'no_home_map_items', 'unmapped_excluded']; // 非「一類提醒」：統計、同步時間、逐人明細
  // 後端 key → alertRows 的 key（count 類的欄位名不同）
  const ROW_KEY = { needs_hq_count: 'needs_hq', candidates_count: 'candidates' };
  const feed = (k) => (k === 'pending_confirm' ? { count: 1, items: [{}] } : (k === 'needs_hq_count' || k === 'candidates_count') ? 1 : [{ emp_no: 'DZY001', store_code: 'gf', emp_id: 'E1' }]);
  ok(backendKeys.length >= 14, '#15 解析得到後端 clockAlerts 的 key：' + backendKeys.join());
  for (const k of backendKeys.filter((x) => !NOT_ALERT.includes(x))) {
    const rk = ROW_KEY[k] || k;
    const hqRows = L.alertRows({ [k]: feed(k) }, hq);
    ok(hqRows.length === 1 && hqRows[0].key === rk, `#15 總部：${k} 有對應的一列`, hqRows);
    if (!['unmapped', 'payroll_diff', 'payroll_check_missing', 'transfer_ask', 'needs_hq_count', 'candidates_count', 'transfer_failed'].includes(k)) {
      ok(L.alertRows({ [k]: feed(k) }, lead).length === 1, `#15 店長：${k} 有對應的一列`);
    }
  }
  const mkp = (o) => ({ emp_no: 'DZY050', status: 'active', clock_total: 1, clock_stopped: 0, last_day: '', clocks: [], ...o });
  ok(L.personFilter('overdue', mkp({ last_day: '2026-10-01' }), '2026-10-13') && !L.personFilter('overdue', mkp({ last_day: '2026-10-01', status: 'disabled' }), '2026-10-13') && !L.personFilter('overdue', mkp({ last_day: '2026-10-20' }), '2026-10-13'), '#15 篩選 overdue：離職日已過且還沒停用');
  ok(L.personFilter('homestopped', mkp({ clocks: [{ role: 'home', roster_active: false }] }), 'x') && !L.personFilter('homestopped', mkp({ clocks: [{ role: 'support', roster_active: false }] }), 'x') && !L.personFilter('homestopped', mkp({ last_day: '2026-10-31', clocks: [{ role: 'home', roster_active: false }] }), 'x'), '#15 篩選 homestopped：在職、沒登記離職、主店被停');
  // 下拉選項清單（匯出的 FILTERS，也是畫面實際用來產生 <option> 的那份）：首頁提醒用到的每個篩選值都要在裡面
  const { FILTERS } = await import('../modules/staff/views/list.js');
  const optVals = FILTERS.map((x) => x[0]);
  for (const v of ['left', 'nohome', 'overdue', 'homestopped']) ok(optVals.includes(v), `#15 同仁名單下拉有篩選選項 ${v}`, optVals);
  const lstSrc = fs.readFileSync(path.join(ROOT, 'modules/staff/views/list.js'), 'utf8');
  ok(/FILTERS\.map\(/.test(lstSrc), '#15 下拉選項確實由 FILTERS 產生');
  // 首頁提醒導到名單的每個 f 參數，名單都得有對應選項（或是已知的特例 namediff＝看全部）
  const fVals = L.alertRows({ left_but_active: [1], leave_overdue: [1], home_stopped: [1], no_home_map: [1], name_diff: [1] }, hq).filter((r) => r.view === 'list').map((r) => r.params.f);
  ok(fVals.every((v) => optVals.includes(v) || v === 'namediff'), '#15 提醒導到名單的 f 參數都有下拉選項', fVals);
}
// ---- 2026-12-30 驗收 1、2、18：首頁件數點進去要看得到同一批 ----
{
  const um = L.alertRows({ unmapped: [{ store_code: 'gf', emp_id: 'A' }], needs_hq_count: 1 }, hq);
  ok(um.find((r) => r.key === 'unmapped').params.t === 'unmapped' && um.find((r) => r.key === 'needs_hq').params.t === 'needs', '1 「沒有對照到同仁」導到自己的分頁，不是「需總部處理」');
  const ui = fs.readFileSync(path.join(ROOT, 'modules/staff-shared/clock-ui.js'), 'utf8');
  ok(/\['unmapped', '沒對照到同仁'\]/.test(ui) && /unmapped: unmappedHtml/.test(ui) && /const \{ rows, emptyText, note \} = unmappedView\(alerts\);/.test(ui) && /data-role="unmapped-excluded"/.test(ui) &&/unmapped: \(alerts\.unmapped \|\| \[\]\)\.length/.test(ui), '1 分頁清單與分頁上的件數都用首頁那份 alerts.unmapped');
  const old = L.unmappedView({ unmapped: [{ store_code: 'gf', emp_id: 'A' }] });
  ok(old.rows.length === 1 && old.note === '' && L.unmappedView({ unmapped: [] }).emptyText === '打卡上在職的帳號都對到同仁了' && L.unmappedView(null).rows.length === 0, '1 舊後端沒有 unmapped_excluded：照列、不寫小字、不報錯');
  const person = (status) => ({ status, last_day: '', clocks: [{ role: 'home', roster_active: false }] });
  ok(['active', 'unclaimed', 'pending', 'rejected'].every((s) => L.personFilter('homestopped', person(s), 'x')) && !L.personFilter('homestopped', person('disabled'), 'x'), '2 主店打卡被停：清單與首頁同一個算法（沒停用就列，含還沒開通）');
  const gs = fs.readFileSync(path.join(ROOT, 'apps-script/platform/StaffClock.gs'), 'utf8');
  ok(/m\.role === 'home' && m\.roster_active === 'FALSE' && clkStaffStatus_\(s\) !== 'disabled' && !s\.last/.test(gs), '2 後端 home_stopped 的條件沒變（變了清單要跟著改）');
  const backend = Array.from(/var CLK_DEFAULT_STORES = \[([\s\S]*?)\n\];/.exec(gs)[1].matchAll(/\['(\w+)', '([^']+)', \[\[/g)).map((m) => [m[1], m[2]]);
  ok(backend.length === 9 && backend.every(([c, n]) => L.CLOCK_STORE_NAME[c] === n) && Object.keys(L.CLOCK_STORE_NAME).length === backend.length, '18 打卡店名對照和後端預設九家一致', backend);
  ok(L.clockStoreName('MZTJS') === '墨竹亭 新竹金山' && L.clockStoreName('zzz') === 'zzz' && L.clockStoreName('') === '', '18 店代碼大小寫都認得、不認得照原樣');
  ok(L.jobErrorText('duplicate_name：打卡上已有同名在職同仁') === '打卡上已有同名在職同仁', '18 失敗原因：代碼＋中文 → 只留中文');
  ok(L.jobErrorText('duplicate_name') === '打卡上已有同名的在職帳號（duplicate_name）' && L.jobErrorText('timeout').includes('timeout'), '18 只有代碼 → 中文（代碼）');
  ok(L.jobErrorText('bad_input') === 'bad_input' && L.jobErrorText('總部取消：打卡端已有（原錯誤 x）') === '總部取消：打卡端已有（原錯誤 x）' && L.jobErrorText('') === '' && L.jobErrorText(undefined) === '', '18 認不得的、中文開頭的照原樣');
}
// ---- 2026-12-30 驗收 14、25：同名單位帶品牌；手機版看得到品牌／單位下拉 ----
{
  const { unitOptions } = await import('../modules/staff/views/list.js');
  const u = unitOptions([{ unit: 'a', unit_name: '新竹光復', brand_name: '甲品牌' }, { unit: 'b', unit_name: '新竹光復', brand_name: '乙品牌' }, { unit: 'c', unit_name: '台中美村', brand_name: '甲品牌' }, { unit: 'a', unit_name: '新竹光復', brand_name: '甲品牌' }, { unit: '', unit_name: 'x' }]);
  ok(u.length === 3 && u.map((x) => x[1]).sort().join('|') === ['乙品牌 新竹光復', '甲品牌 新竹光復', '台中美村'].sort().join('|'), '14 同名單位加品牌名、不同名的照舊', u);
  ok(unitOptions([{ unit: 'z', unit_name: '' }])[0][1] === 'z' && unitOptions(null).length === 0, '14 沒有單位名用代碼；空名單不壞');
  const css = fs.readFileSync(path.join(ROOT, 'modules/staff/views/list-cards.js'), 'utf8');
  const mobile = css.slice(css.indexOf('@media (max-width: 860px)'));
  ok(!/\.stf-desk\{display:none\}/.test(css) && /\.stf-selw\.stf-desk\{display:inline-flex;order:2/.test(mobile), '25 手機版不再藏掉品牌／單位下拉');
}
// #19 姓名上限 20
ok(L.NAME_MAX === 20 && L.addFormErrors({ ...good, name: 'x'.repeat(20) }, '2026-10-13').length === 0 && L.addFormErrors({ ...good, name: 'x'.repeat(21) }, '2026-10-13').length === 1, '#19 姓名 20 字可、21 字擋下');
{
  const ui = fs.readFileSync(path.join(ROOT, 'modules/staff-shared/clock-ui.js'), 'utf8');
  ok(!/maxlength="30"/.test(ui) && (ui.match(/maxlength="20"/g) || []).length >= 2, '#19 姓名欄 maxlength 都是 20');
}
// #20 試跑：clockJobStatus 不是讀取；前端遇到 dryrun 結果不輪詢
{
  const { isReadAction, READ_ACTIONS } = await import('../platform/dryrun.js');
  ok(!READ_ACTIONS.platform.includes('clockJobStatus') && !isReadAction('platform', 'clockJobStatus', { job_id: 'J1' }), '#20 clockJobStatus 不在試跑讀取白名單（取連結金鑰有副作用）');
  ok(L.isDryRunResult({ ok: true, dryrun: true, data: { dryRun: true } }) && !L.isDryRunResult({ ok: true, data: { job_id: 'J1' } }), '#20 isDryRunResult 辨識試跑回應');
  const ui = fs.readFileSync(path.join(ROOT, 'modules/staff-shared/clock-ui.js'), 'utf8');
  ok((ui.match(/isDryRunResult\(/g) || []).length >= 4, '#20 新增／取連結（兩處）／建立對照 遇到試跑結果都不輪詢');
  // 行為：試跑回應 → 新增流程不呼叫 clockJobStatus
  const { openAddFlow } = await import('../modules/staff-shared/clock-ui.js');
  const calls = [];
  const dlgQueue = [];
  globalThis.document = { createElement: () => { const el = { _h: '', set innerHTML(v) { this._h = v; this.children = []; }, get innerHTML() { return this._h; }, querySelector: (sel) => (sel === '#ad-name' ? { value: '測試人' } : sel === '#ad-hire' ? { value: '2026-10-13' } : sel === '#ad-phone' ? { value: '0912000111' } : sel === '#ad-title' ? { value: 'pt' } : null) }; return el; } };
  const toasts = [];
  const ctxD = { ui: { dialog: async () => 'ok', toast: (m, t) => toasts.push(m), loading() {}, confirm: async () => true },
    api: { call: async (m, a) => { calls.push(a); return a === 'staffCreateByUnit' ? { ok: true, dryrun: true, data: { dryRun: true } } : { ok: false }; } } };
  const done = await openAddFlow({ ctx: ctxD, mod: 'me', viewer: lead, org: { titles: [] }, myUnitName: '光復', reload: async () => {} });
  ok(done === false && !calls.includes('clockJobStatus') && toasts.some((t) => t.includes('試跑模式')), '#20 試跑新增：不輪詢 clockJobStatus、顯示試跑訊息', { calls, toasts });
  delete globalThis.document;
}
// 第 15 節（2026-10-20）：主管新增同仁的職稱下拉依自己的單位過濾（中央工廠：計時／正職／廠長／廚藝總監）
{
  const { openAddFlow } = await import('../modules/staff-shared/clock-ui.js');
  globalThis.document = { createElement: () => ({ _h: '', set innerHTML(v) { this._h = v; }, get innerHTML() { return this._h; }, querySelector: () => null }) };
  const ORG15 = { units: [{ code: 'ck', name: '中央工廠', parent: 'ck', ladder: 'store' }, { code: 'mala-gf', name: '光復', parent: 'mala', ladder: 'store' }],
    titles: ['pt', 'ft', 'sm', 'am', 'fm', 'rdd'].map((c, i) => ({ code: c, name: c + '名', parent: 'store', rank: i })), unit_titles: { ck: ['pt', 'ft', 'fm', 'rdd'] }, title_units: { fm: ['ck'], rdd: ['ck'] } };
  const opts = async (unit) => {
    let html = '';
    const ctx15 = { ui: { dialog: async (o) => { html = o.body.innerHTML; return null; }, toast() {}, loading() {} }, api: { call: async () => ({ ok: false }) } };
    await openAddFlow({ ctx: ctx15, mod: 'me', viewer: lead, org: ORG15, myUnit: unit, myUnitName: unit, reload: async () => {} });
    return Array.from(html.matchAll(/<option value="([a-z]+)"/g)).map((m) => m[1]).join();
  };
  ok(await opts('ck') === 'pt,ft,fm,rdd', '15 中央工廠主管新增：職稱只有 pt／ft／fm／rdd', await opts('ck'));
  ok(await opts('mala-gf') === 'pt,ft,sm,am', '15 門市店長新增：職稱 pt／ft／sm／am（沒有廠長、廚藝總監）', await opts('mala-gf'));
  delete globalThis.document;
}
// #22 總部單位部門主管開店長分頁 → 白話說明，不露 no_perm
{
  ok(L.storeLeadOnlyText({ ok: false, code: 'no_perm', error: '沒有權限' }).includes('門市店長') && L.storeLeadOnlyText({ ok: false, code: 'busy' }) === '', '#22 storeLeadOnlyText 只對 no_perm 出白話說明');
  const { mountTeam, mountClockMap } = await import('../modules/staff-shared/clock-ui.js');
  for (const [name, fn] of [['我的單位', mountTeam], ['打卡對照', mountClockMap]]) {
    const el = { innerHTML: '', addEventListener() {}, removeEventListener() {} };
    const ctx = { params: {}, api: { call: async () => ({ ok: false, code: 'no_perm', error: 'no_perm' }) }, ui: {} };
    const stop = fn(el, { ctx, mod: 'me', viewer: { isHq: false, isLead: true } });
    await new Promise((r) => setTimeout(r, 20));
    ok(el.innerHTML.includes('這個分頁給門市店長') && !el.innerHTML.includes('no_perm'), `#22 ${name}：收到 no_perm 顯示白話說明`, el.innerHTML);
    if (typeof stop === 'function') stop();
  }
}

// #10 總部／admin 進「我的單位」：後端回全部單位 → 標題「全部單位」＋單位篩選下拉
{
  const { mountTeam } = await import('../modules/staff-shared/clock-ui.js');
  const mk = (n, u, un) => ({ emp_no: n, name: '人' + n, status: 'active', unit: u, unit_name: un, title_name: '', clocks: [], clock_total: 0, clock_stopped: 0 });
  const el = { innerHTML: '', _l: {}, addEventListener(t, f) { this._l[t] = f; }, removeEventListener() {} };
  const ctx = { params: {}, ui: {}, api: { call: async (m, a) => {
    if (a === 'staffUnitList') return { ok: true, data: { people: [mk('A1', 'u-gf', '新竹光復'), mk('B1', 'u-hq', '總部')], unit: '' } };
    if (a === 'orgOptions') return { ok: true, data: { brands: [], units: [{ code: 'u-gf', name: '新竹光復', parent: 'b' }, { code: 'u-hq', name: '總部', parent: 'b' }], depts: [], titles: [] } };
    return { ok: true, data: { outbox_failed: [] } };
  } } };
  const stop = mountTeam(el, { ctx, mod: 'me', viewer: { isHq: true, isLead: false } });
  await new Promise((r) => setTimeout(r, 20));
  ok(el.innerHTML.includes('我的單位｜全部單位') && !el.innerHTML.includes('我的單位｜新竹光復'), '#10 總部標題顯示「全部單位」，不是第一個人的單位', el.innerHTML.slice(0, 200));
  ok(el.innerHTML.includes('data-role="unit-filter"') && el.innerHTML.includes('value="u-gf"'), '#10 有單位篩選下拉（選項來自 orgOptions）');
  el._l.change && el._l.change({ target: { getAttribute: (k) => (k === 'data-role' ? 'unit-filter' : null), value: 'u-hq' } });
  ok(el.innerHTML.includes('人B1') && !el.innerHTML.includes('人A1'), '#10 選單位後只列該單位的人');
  if (typeof stop === 'function') stop();
}

// 薪資對照分頁實際畫出來（總部、t=paydiff）：每筆差異一張卡，講清楚發生什麼、怎麼處理；讀不到的店另外一張提示
{
  const { mountClockMap } = await import('../modules/staff-shared/clock-ui.js');
  const alertsData = {
    payroll_diff: [
      { store_code: 'mztgf', emp_id: 'T19', kind: 'missing', pay_store: 'MZTGF', roster_name: '', payroll_name: '丙丙', roster_active: null, master_active: true, hint_emp_ids: ['T12'], pay_stores: [] },
      { store_code: 'hq', emp_id: 'H13', kind: 'name', pay_store: 'MZTHQ', roster_name: '乙乙', payroll_name: '甲甲', roster_active: true, master_active: null, hint_emp_ids: [], pay_stores: [] },
      { store_code: 'mztgf', store_name: '墨竹亭 新竹光復', emp_id: 'N90', kind: 'nomaster', pay_store: 'MZTGF', roster_name: '新同事', payroll_name: '', last_punch: '2026-11-28', roster_active: true, master_active: null, hint_emp_ids: [], pay_stores: [] },
      { store_code: 'hq', emp_id: 'H05', kind: 'dup', pay_store: 'HQ', roster_name: '丁丁', payroll_name: '丁丁', roster_active: true, master_active: true, hint_emp_ids: [], pay_stores: ['HQ', 'MZTHQ'] }
    ],
    payroll_check_missing: [{ store_code: 'cf', store_name: '中央廚房', at: '2026-11-29 00:10:00' }]
  };
  const mk = (t, al) => ({ innerHTML: '', _l: {}, addEventListener(ty, f) { this._l[ty] = f; }, removeEventListener() {},
    ctx: { params: { t }, ui: {}, api: { call: async (m, a) => (a === 'clockMapList' ? { ok: true, data: { suggested: [], confirmed: [], needs_hq: [], candidates: [], confirmed_count: 0, built_at: '' } } : { ok: true, data: al }) } } });
  const e1 = mk('paydiff', alertsData);
  const stop1 = mountClockMap(e1, { ctx: e1.ctx, mod: 'staff', viewer: { isHq: true } });
  await new Promise((r) => setTimeout(r, 20));
  const h = e1.innerHTML;
  ok((h.match(/data-role="paydiff-row"/g) || []).length === 4 && /data-kind="missing"/.test(h) && /data-kind="dup"/.test(h) && /data-kind="name"/.test(h) && /data-kind="nomaster"/.test(h) && h.includes('有打卡、沒有薪資主檔'), 'NC 薪資對照分頁：四筆各一張卡（含有打卡沒主檔）', h.slice(0, 300));
  ok(h.includes('T12') && h.includes('薪酬管理 → 員工設定') && h.includes('墨竹亭總部') && h.includes('沒讀到'), 'NC 薪資對照分頁：寫出該改成的代號、去哪改、在職狀態沒讀到的加註');
  ok(h.includes('data-role="paydiff-missing"') && h.includes('中央廚房') && h.includes('不代表沒問題'), 'NC 薪資對照分頁：沒讀到薪資主檔的店另有提示');
  ok(/薪資對照 4/.test(h), 'NC 分頁標籤帶件數');
  if (typeof stop1 === 'function') stop1();
  const e2 = mk('paydiff', { payroll_diff: [], payroll_check_missing: [] });
  const stop2 = mountClockMap(e2, { ctx: e2.ctx, mod: 'staff', viewer: { isHq: true } });
  await new Promise((r) => setTimeout(r, 20));
  ok(e2.innerHTML.includes('沒有對不上的') && !e2.innerHTML.includes('paydiff-missing'), 'NC 薪資對照分頁：全部一致顯示「沒有對不上的」');
  if (typeof stop2 === 'function') stop2();
}

// 復職：同一家店有兩個打卡帳號 → 看得出哪筆是哪個、逐個帳號送出（2026-12-31）
{
  const { handleClockAct } = await import('../modules/staff-shared/clock-ui.js');
  const M = (store, eid, role, state, more) => Object.assign({ store_code: store, store_name: store === 'mztgf' ? '光復' : '巨蛋', emp_id: eid, role, state, roster_active: false, cross_brand: false }, more);
  // 跑一次復職：choose(列, 預設有沒有勾) → 要不要勾；回送出的內容與畫面
  const run = async (maps, choose) => {
    const calls = [], toasts = []; let html = '';
    globalThis.document = { createElement: () => ({ _h: '', set innerHTML(v) { this._h = v; }, get innerHTML() { return this._h; },
      querySelectorAll() { return Array.from(this._h.matchAll(/<input type="checkbox"([^>]*)>\s*<label[^>]*>([^<]*)</g)).map((q) => ({ checked: choose(q[2], / checked/.test(q[1])), getAttribute: (k) => (new RegExp(k + '="([^"]*)"').exec(q[1]) || [])[1] })); } }) };
    const ctx = { ui: { dialog: async (o) => { html = o.body.innerHTML; return 'ok'; }, toast: (t) => toasts.push(t), loading() {}, confirm: async () => true },
      api: { call: async (m, a, p) => { calls.push(p); return { ok: true, data: p.preview ? { maps } : { job_ids: [] } }; } } };
    await handleClockAct('reinstate', { emp_no: 'DZY050', name: '獨主甲' }, { ctx, mod: 'staff', viewer: hq, reload: async () => {} });
    delete globalThis.document;
    return { pv: calls[0], sent: calls[1], html, toast: toasts.join(), ids: ((calls[1] || {}).accounts || []).map((c) => c.store_code + ':' + c.emp_id).join() };
  };
  const two = [M('mztgf', 'E09', 'support', 'suggested'), M('mztgf', 'E20', 'home', 'confirmed'), M('mztjs', 'J09', 'support', 'confirmed')];
  let r = await run(two, (t, on) => on);
  ok(Array.isArray(r.pv.accounts) && r.pv.preview === true, '復職預覽：告訴後端是新畫面（帶 accounts）', r.pv);
  ok(/E09（支援・對照等確認・打卡已停）/.test(r.html) && /E20（主店・已生效・打卡已停）/.test(r.html) && /J09（支援・打卡已停）/.test(r.html) && r.html.includes('data-role="rs-twin"'), '★同店兩個帳號：看得出哪筆是哪個、有提醒', r.html);
  ok(r.ids === 'mztgf:E20,mztjs:J09' && r.toast.includes('2 個打卡帳號'), '★同店已有生效帳號：等確認的舊帳號預設不勾', r);
  for (const [k, want] of [['E09', 'mztgf:E09'], ['E20', 'mztgf:E20']]) { r = await run(two, (t) => t.includes(k)); ok(r.ids === want && r.sent.stores.join() === 'mztgf', '★只勾 ' + k + ' → 只送 ' + want, r.sent); }
  r = await run(two, () => true); ok(r.ids === 'mztgf:E09,mztgf:E20,mztjs:J09', '★全勾 → 三個帳號都送', r.sent);
  r = await run(two, () => false); ok(r.ids === '' && Array.isArray(r.sent.accounts) && r.toast === '已復職', '★全不勾 → 送空的', r.sent);
  r = await run([M('mztgf', 'E09', 'support', 'suggested'), M('mztjs', 'J09', 'home', 'confirmed')], (t, on) => on);
  ok(r.ids === 'mztgf:E09,mztjs:J09' && !r.html.includes('rs-twin'), '那家只有等確認的帳號 → 預設勾選、不出現兩個帳號的提醒', r);
  r = await run([M('mztgf', 'E20', 'home', undefined)], (t, on) => on);
  ok(r.ids === 'mztgf:E20' && r.sent.stores.join() === 'mztgf' && /E20（主店・打卡已停）/.test(r.html), '舊後端（沒帶狀態）→ 照舊可用，同時帶店代碼', r);
}

// 一般 add 單晚成功、本人已有別家主店 → 留成待確認（2026-12-31）：總部畫面看得到、按鈕齊全；按「對」之後才出現「設為主店」
{
  const { mountClockMap } = await import('../modules/staff-shared/clock-ui.js');
  const m = (store, eid, role, state) => ({ emp_no: 'DZY050', name: '獨主甲', unit: 'mzt-js', unit_name: '巨蛋', store_code: store, store_name: store, emp_id: eid, role, state, source: 'created', roster_active: true, last_punch: '', pinned: false });
  const row = async (list) => {
    const el = { innerHTML: '', addEventListener() {}, removeEventListener() {} };
    const ctx = { params: { t: 'suggested' }, ui: {}, api: { call: async (_, a) => ({ ok: true, data: a === 'clockMapList' ? Object.assign({ suggested: [], confirmed: [], needs_hq: [], candidates: [], confirmed_count: 0, built_at: '' }, list) : {} }) } };
    const stop = mountClockMap(el, { ctx, mod: 'staff', viewer: { isHq: true } });
    await new Promise((r) => setTimeout(r, 20));
    if (typeof stop === 'function') stop();
    return (/<tr data-role="cm-row"[^>]*data-store="mztgf"[\s\S]*?<\/tr>/.exec(el.innerHTML) || [''])[0];
  };
  const p = await row({ suggested: [m('mztgf', 'E09', 'support', 'suggested')], confirmed: [m('mztjs', 'J09', 'home', 'confirmed')] });
  ok(p.includes('等確認') && p.includes('支援') && p.includes('data-act="cm-yes"') && p.includes('data-act="cm-no"') && !p.includes('data-act="cm-home"'), 'OH ★總部「全部對照」列出待確認那筆：等確認、支援、對／不對', p);
  const q = await row({ confirmed: [m('mztjs', 'J09', 'home', 'confirmed'), m('mztgf', 'E09', 'support', 'confirmed')] });
  ok(q.includes('已確認') && q.includes('data-act="cm-home"'), 'OH ★按「對」之後 → 出現「設為主店」', q);
  const t = L.alertRows({ pending_confirm: { count: 1, items: [] } }, { isHq: true }).find((r) => r.key === 'pending_confirm');
  ok(t && t.view === 'clockmap' && t.count === 1, 'OH 總部首頁列出「1 筆打卡對照等你確認」並導到打卡對照', t);
}

// ---- 打卡待辦單失敗的提示：永久性錯誤不叫人按重試 ----
{
  const gs = fs.readFileSync(path.join(ROOT, 'apps-script/platform/StaffClock.gs'), 'utf8');
  const back = Array.from(/var CLK_PERMANENT_ERRORS = \[([^\]]*)\]/.exec(gs)[1].matchAll(/'(\w+)'/g)).map((m) => m[1]);
  ok(back.join() === L.PERMANENT_ERRORS.join(), '永久錯誤清單前後端同一份', back);

  const dup = 'duplicate_name：本店已有在職同仁同名';
  const { mountTeam, mountClockMap } = await import('../modules/staff-shared/clock-ui.js');
  const job = (kind, last_error) => ({ job_id: 'J1', kind, emp_no: 'DZY050', store_code: 'mztmc', state: 'failed', tries: 1, last_error });
  const render = async (fn, env, jobs) => {
    const el = { innerHTML: '', addEventListener() {}, removeEventListener() {} };
    const ctx = { params: { t: 'jobs' }, ui: {}, api: { call: async (m, a) => {
      if (a === 'staffUnitList') return { ok: true, data: { people: [], unit: 'u-mc', unit_name: '美村' } };
      if (a === 'clockMapList') return { ok: true, data: { suggested: [], confirmed: [], needs_hq: [], candidates: [], confirmed_count: 0, built_at: '' } };
      if (a === 'clockAlerts') return { ok: true, data: { outbox_failed: jobs } };
      return { ok: true, data: {} };
    } } };
    const stop = fn(el, Object.assign({ ctx }, env));
    await new Promise((r) => setTimeout(r, 20));
    if (typeof stop === 'function') stop();
    return el.innerHTML;
  };
  const team = (jobs) => render(mountTeam, { mod: 'me', viewer: lead }, jobs).then((h) => /data-role="team-failed">([\s\S]*?)<\/div>\s*<div class="me-card/.exec(h)[1]);
  const hqJobs = (jobs) => render(mountClockMap, { mod: 'staff', viewer: { isHq: true } }, jobs);

  const tDup = await team([job('add', dup)]);
  const fixFirst = (h) => h.includes('姓名與單位') && h.includes('打卡名冊') && !h.includes('重試不會成功') && h.indexOf('姓名與單位') < h.indexOf('按「重試」') && h.indexOf('按「重試」') < h.indexOf('打卡對照');
  ok(fixFirst(tDup), '我的單位：同名 → 先核對名單、再重試、仍失敗才人工確認', tDup);
  const tTmp = await team([job('add', 'busy：打卡端忙碌')]);
  ok(tTmp.includes('請通知總部按「重試」；你不用重新新增。') && !tTmp.includes('打卡對照'), '我的單位：暫時性錯誤 → 原本的重試指引', tTmp);
  const tOther = await team([job('reactivate', dup)]);
  ok(!/按「?重試/.test(tOther) && tOther.includes('請通知總部處理') && !tOther.includes('打卡對照'), '我的單位：恢復打卡撞名 → 不叫人按重試、不套建立對照那句', tOther);
  const tMix = await team([job('add', dup), job('deactivate', 'network：逾時')]);
  ok(tMix.indexOf('姓名與單位') > -1 && tMix.indexOf('姓名與單位') < tMix.indexOf('停用打卡') && tMix.lastIndexOf('按「重試」') > tMix.indexOf('停用打卡'), '我的單位：混合時提示跟著各自那一筆', tMix);
  ok((await team([job('add', 'x<img>')])).includes('<img') === false, '我的單位：last_error 有跳脫');

  const hDup = await hqJobs([job('add', dup)]);
  ok(fixFirst(/data-role="job-hint">([^<]*)</.exec(hDup)?.[1] || ''), '總部待辦單卡：同名 → 文字符合實際', hDup);
  ok(hDup.includes('data-role="job-hint"') && hDup.indexOf('結案，再到') < hDup.indexOf('data-act="job-retry"') && hDup.includes('data-act="job-cancel"'), '總部待辦單卡：同名 → 先結案再建立對照，兩顆按鈕照舊');
  ok(!(await hqJobs([job('add', 'busy：打卡端忙碌')])).includes('data-role="job-hint"'), '總部待辦單卡：暫時性錯誤不加說明');
  // 調店單撞同名不會自動接上 → 沿用原本的說明
  const moved = Object.assign(job('add', dup), { transfer: true });
  ok((await team([moved])).includes('這位同仁在本店已有同名的打卡帳號，重試不會成功。請通知總部到「打卡對照」把帳號對上，不用重新新增同仁。'), '我的單位：調店單同名 → 原文');
  ok((await hqJobs([moved])).includes('本店已有同名在職帳號，重試不會成功。請先把這張待辦單結案，再到「打卡對照」按「建立打卡對照」，把這位同仁對到既有帳號並確認。'), '總部待辦單卡：調店單同名 → 原文');
}

// ---- 接線：manifest／檔案存在／分層 ----
for (const id of ['me', 'staff']) {
  const m = (await import(`../modules/${id}/manifest.js`)).default;
  ok(validateManifest(m).ok, `${id} manifest 仍通過驗證`);
}
const me = (await import('../modules/me/manifest.js')).default;
const staff = (await import('../modules/staff/manifest.js')).default;
ok(me.views.some((v) => v.id === 'team') && me.views.some((v) => v.id === 'clock'), 'me 多了「我的單位」「打卡對照」分頁');
for (const id of ['team', 'clock']) {
  // 2026-10-30：店長（platform.review）或「可新增同仁」例外（platform.unitstaff）；一般同仁看不到
  ok(me.views.find((v) => v.id === id).requires.join() === 'platform.review,platform.unitstaff', `${id} 分頁只要 platform.review 或 platform.unitstaff`);
}
ok(me.views.find((v) => v.id === 'review').requires.indexOf('platform.unitstaff') === -1, '待審核分頁不給 platform.unitstaff');
ok(staff.views.some((v) => v.id === 'clockmap' && v.requires.join() === 'platform.staff'), 'staff 多了「打卡對照」分頁（總部）');
for (const f of ['modules/staff-shared/clock-lib.js', 'modules/staff-shared/clock-ui.js', 'modules/staff-shared/viewer.js', 'modules/me/views/team.js', 'modules/me/views/clock.js', 'modules/staff/views/clockmap.js']) {
  const s = fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, ''); // 去掉註解再檢查
  ok(!/from '\.\.\/(\.\.\/)*platform\//.test(s), `${f} 沒有 import platform/`);
  ok(!/localStorage|sessionStorage|indexedDB/.test(s), `${f} 不碰瀏覽器儲存（打卡金鑰不落地）`);
  ok(!/console\.(log|info|debug)/.test(s), `${f} 不 console 輸出（金鑰不進 log）`);
}
const idx = fs.readFileSync(path.join(ROOT, 'modules/me/index.js'), 'utf8');
ok(/team: mountTeamView/.test(idx) && /clock: mountClockView/.test(idx), 'me/index.js 有接線新分頁（入口點得到）');
const sidx = fs.readFileSync(path.join(ROOT, 'modules/staff/index.js'), 'utf8');
ok(/clockmap: mountClockmap/.test(sidx) && /clockAlerts/.test(sidx), 'staff/index.js 有接線打卡對照與 clockAlerts');

// ---- 未認領者（單位空）卡片顯示 ----
ok(/const unitOf = \(x\) => x\.unit_name \|\| x\.unit \|\| '單位未填（未認領）'/.test(fs.readFileSync(path.join(ROOT, 'modules/staff-shared/clock-ui.js'), 'utf8')), '對照卡片：單位為空時顯示「單位未填（未認領）」而不是空白');

// ---- 總部設為主店（clockSetHome）----
{
  const cx = (x, v) => L.homeAction(Object.assign({ state: 'confirmed', role: 'support' }, x), v);
  ok(cx({}, hq) === 'btn', '「設為主店」：總部、已確認、不是主店 → 出現按鈕');
  ok(cx({ role: 'home' }, hq) === 'mark', '已是主店 → 只顯示「主店」標記、不給按鈕');
  ok(cx({ state: 'suggested' }, hq) === '' && cx({ state: 'rejected' }, hq) === '', '待確認／已退回的列不出現');
  ok(cx({}, lead) === '' && cx({}, { isHq: false }) === '' && cx({}, null) === '', '店長與非總部看不到按鈕');
  const ui = fs.readFileSync(path.join(ROOT, 'modules/staff-shared/clock-ui.js'), 'utf8');
  ok(/data-act="cm-home"/.test(ui) && /ctx\.ui\.confirm\(`要把 \$\{emp\} 的主店指定為/.test(ui) && /'clockSetHome'/.test(ui) && /homeAction\(x, \{ isHq \}\) === 'btn'/.test(ui), '按鈕接線：二次確認後呼叫 clockSetHome、成功後 act() 重新載入');
  const { isReadAction } = await import('../platform/dryrun.js');
  ok(!isReadAction('platform', 'clockSetHome', { emp_no: 'DZY001', store_code: 'hq' }), 'dryrun 不放行 clockSetHome（是寫入）');
}

ok(L.alertRows({ no_home_map: [1] }, hq).some((r) => r.text.includes('沒有打卡對照的人無法考勤')), 'no_home_map 提醒文字說明後果（無法考勤）');

console.log(`\n通過 ${passed}／${passed + failed}`);
process.exit(failed ? 1 : 0);

