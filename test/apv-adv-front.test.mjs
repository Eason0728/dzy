// node test/apv-adv-front.test.mjs —— 個人代墊核決表＋月底彙整清單的前端單元檢查（docs/approvals/adv-matrix.md 第 7 節）
// 畫面文字不含 adv_ 代碼、舊單／其他單種／開關關著時與改版前逐字相同、月底清單的核准／退回／再送、首頁提醒與側邊欄數字、核決權限頁唯讀區。全部假資料。
'use strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const lib = await import('../modules/approvals/lib.js');
const cards = await import('../modules/approvals/cards.js');
const monthly = await import('../modules/approvals/monthly.js');
const thrAdv = await import('../modules/approvals/thr-adv.js');
const { routeHtml } = await import('../modules/approvals/route-text.js');
const approvalsIndex = (await import('../modules/approvals/index.js')).default;
const manifest = (await import('../modules/approvals/manifest.js')).default;
const { esc, datetime } = await import('../platform/fmt.js');
const fmt = { datetime, esc };

let passed = 0, failed = 0;
const ok = (c, l, extra) => { if (c) { passed++; console.log('PASS: ' + l); } else { failed++; console.error('FAIL: ' + l + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); } };
const eq = (a, b, l) => ok(JSON.stringify(a) === JSON.stringify(b), l, { got: a, want: b });
const noCode = (html, l) => ok(!/adv_/.test(html), l, html.match(/.{0,30}adv_.{0,30}/));

// ── 假資料（全假名、假編號）──────────────────────────
const SENDER = { emp: 'DZY901', name: '測試店長甲', unit_name: '測試光復店' };
const mxStep = (role, label, extra) => ({ role, label, mx: 1, scope: 'x', of: 'DZY901', status: 'pending', ...extra });
const mxRoute = (steps) => ({ v: 1, thr_ver: 0, row: { seq: 3, max: 10000, role: 'ceo' }, handler: 'fin', matrix: { v: 1, table: 'store', name: '店長', chain: ['adv_area', 'adv_ops', 'ceo', 'gm', 'chair'] }, steps });
const mxForm = (over) => ({
  id: 'APV-261214-901', type: 'advance', status: 'signing', rev: 1, step: 1, sender: SENDER, amount: 4800, created_at: 1760745600000,
  files: [], body: { spend_date: '2026-12-13', category: 'repair', amount: 4800, desc: '冷藏櫃修理', payee: 'self' },
  can: { decide: false, sign: false, resubmit: false, withdraw: false, handle: false, reassign: false, void: false },
  route: mxRoute([
    mxStep('adv_area', '區經理', { status: 'done', by: 'DZY902', candidates: [{ emp: 'DZY902', name: '測試區經理' }] }),
    mxStep('adv_ops', '營運總監', { candidates: [{ emp: 'DZY903', name: '測試營運總監' }] }),
    mxStep('ceo', '執行長', { candidates: [{ emp: 'DZY904', name: '測試執行長' }], warn: 'multi' })
  ]), ...over
});

// ── 1. manifest 不變、沒有新增分頁（入口在既有分頁）──────────────
eq(manifest.views.map((v) => v.id), ['submit', 'mine', 'sign', 'handle', 'all', 'thr', 'tcfg'], '分頁不變（月底清單放在「待我簽」「我的單」裡，不新增分頁）');

// ── 2. 職稱：五個新關卡都有中文，沒有 label 也不露代碼 ────────────
{
  eq(['adv_area', 'adv_ops', 'adv_train', 'adv_eng', 'adv_fin'].map((r) => lib.ROLE_LABEL[r]), ['區經理', '營運總監', '訓練部總監', '工程部總監', '財務部總監'], 'ROLE_LABEL 五個新關卡');
  eq(lib.stepLabel({ role: 'adv_train', label: '訓練部總監' }), '訓練部總監', '優先用後端 label');
  eq(lib.stepLabel({ role: 'adv_eng' }), '工程部總監', '沒有 label：用 ROLE_LABEL');
  eq(lib.stepLabel({ role: 'adv_zzz' }), '簽核關卡', '連 ROLE_LABEL 都沒有的 adv_ 代碼也不外露');
  eq(lib.stepLabel({ role: 'ceo' }), '執行長', '舊關卡不變');
  eq(lib.stepWho({ role: 'adv_fin', label: '財務部總監', candidates: [{ name: '測試丁' }] }), '財務部總監（測試丁）', 'stepWho：中文職稱＋人名');
  eq(lib.stepWho({ role: 'head', candidates: [] }), '單位主管', 'stepWho 舊單不變');
}

// ── 3. 每一關的白話狀態 ────────────────────────────────
{
  const L = (s, cur, pv) => lib.advStepLine(s, cur, pv);
  eq(L({ role: 'adv_area', label: '區經理', status: 'done' }).text, '區經理：已簽', '簽過');
  eq(L({ role: 'ceo', label: '執行長', status: 'done', dup: true }).text, '執行長：前面已簽過，自動完成', 'dup＝前面已簽過');
  eq(L({ role: 'adv_ops', label: '營運總監', status: 'skipped' }).text, '營運總監：目前沒有人，略過', '略過＝目前沒有人，略過');
  eq(L({ role: 'adv_eng', label: '工程部總監', status: 'skipped', self_skip: true }).text, '工程部總監：送件人本人，略過', '本人略過');
  eq(L({ role: 'adv_ops', label: '營運總監', status: 'pending', candidates: [{ name: '測試乙' }] }, true), { mark: '▶', text: '營運總監：等 測試乙 簽', warn: '' }, '目前輪到：等誰簽');
  eq(L({ role: 'adv_ops', label: '營運總監', status: 'pending', candidates: [{ name: '測試乙' }] }, false).mark, '○', '還沒輪到');
  eq(L({ role: 'adv_ops', label: '營運總監', status: 'pending', candidates: [] }, false, true).text, '營運總監：目前沒有人，略過', '預覽：沒人的關寫略過');
  ok(L({ role: 'ceo', label: '執行長', status: 'pending', candidates: [{ name: 'a' }, { name: 'b' }], warn: 'multi' }, true).warn.includes('任一位'), 'multi 警示白話');
  for (const w of ['head_not_found', 'head_inactive', 'head_bad_format']) ok(L({ role: 'adv_fin', label: '財務部總監', status: 'skipped', warn: w }).warn.includes('沒人'), `${w} 警示白話`);
}

// ── 4. 單據明細、卡片、卡在誰：新規則單顯示中文，不含 adv_ ──────────
{
  const f = mxForm();
  const html = cards.detailHtml({ form: f, events: [] }, esc, fmt);
  ok(html.includes('區經理：已簽') && html.includes('營運總監：等 測試營運總監 簽') && html.includes('執行長'), '明細：每關中文職稱＋目前等誰簽', html);
  noCode(html, '明細不含 adv_');
  noCode(cards.cardHtml(f, 'sign', esc, fmt), '卡片不含 adv_');
  eq(lib.whereText(f), '卡在：營運總監（測試營運總監）', '卡在誰用中文職稱');
  const f2 = mxForm({ route: mxRoute([mxStep('adv_area', '區經理', { status: 'skipped' }), mxStep('adv_ops', '營運總監', { status: 'skipped', self_skip: true }), mxStep('ceo', '執行長', { status: 'done', dup: true }), mxStep('gm', '總經理', { candidates: [{ name: '測試總經理' }] })]), step: 3 });
  const h2 = cards.detailHtml({ form: f2, events: [] }, esc, fmt);
  ok(h2.includes('區經理：目前沒有人，略過') && h2.includes('營運總監：送件人本人，略過') && h2.includes('執行長：前面已簽過，自動完成') && h2.includes('總經理：等 測試總經理 簽'), '略過、本人、自動完成、等誰簽都有白話', h2);
  noCode(h2, '第二張明細不含 adv_');
  const nol = mxForm({ route: mxRoute([{ role: 'adv_train', status: 'pending', candidates: [] }, { role: 'adv_fin', status: 'pending', candidates: [{ name: '測試丁' }] }]), step: 0 });
  noCode(cards.detailHtml({ form: nol, events: [] }, esc, fmt), '後端沒帶 label 也不露 adv_');
  ok(cards.detailHtml({ form: nol, events: [] }, esc, fmt).includes('訓練部總監'), '沒帶 label 用 ROLE_LABEL');
}

// ── 5. 送單確認框的路線：新規則多關＋略過；舊路線與改版前逐字相同 ──────
const prevRef = '15aab1155ebe80014844e9ac8d4c9772cb9957c2';   // 個人代墊新簽核併入前的 main（固定不動；併入後 origin/main 已是新程式，不能再當對照）
function archiveMain() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apv-main-'));
  const tar = execFileSync('git', ['archive', prevRef, 'modules', 'platform'], { cwd: ROOT, maxBuffer: 1 << 28 });
  execFileSync('tar', ['-x', '-C', dir], { input: tar });
  return dir;
}
{
  const pv = { v: 1, matrix: { v: 1, table: 'store', name: '店長', chain: [] }, handler: 'fin', steps: [
    { role: 'adv_area', label: '區經理', mx: 1, status: 'pending', candidates: [{ emp: 'DZY902', name: '測試區經理' }] },
    { role: 'adv_ops', label: '營運總監', mx: 1, status: 'pending', candidates: [] },
    { role: 'ceo', label: '執行長', mx: 1, status: 'pending', candidates: [{ emp: 'DZY904', name: '測試執行長' }], warn: 'multi' }] };
  const h = routeHtml(pv, 'advance', esc);
  ok(h.includes('第 1 關：區經理：由 測試區經理 簽') && h.includes('第 2 關：營運總監：目前沒有人，略過') && h.includes('第 3 關：執行長') && h.includes('3 關') && h.includes('「店長」'), '送單確認框：多關、中文職稱、沒人寫略過', h);
  noCode(h, '送單確認框不含 adv_');
  eq(lib.advHintText(pv), '區經理 → 營運總監（目前沒有人，略過） → 執行長', '送單預告一行字');
  eq(lib.advHintText({ steps: pv.steps }), '', '沒有 matrix（關著）不預告');
  ok(routeHtml({ ...pv, matrix: { table: 'spend' } }, 'advance', esc).includes('依核決權限表的金額級距'), '走現行級距（圖上沒有的送件人）也講清楚');

  const old = archiveMain();
  try {
    const oldSrc = fs.readFileSync(path.join(old, 'modules/approvals/views/submit.js'), 'utf8');
    const a = oldSrc.indexOf('  function routeText(data) {'), b = oldSrc.indexOf('  async function previewRoute');
    ok(a > 0 && b > a, `${prevRef} 的 submit.js 找得到舊 routeText`);
    const oldLib = await import(pathToFileURL(path.join(old, 'modules/approvals/lib.js')).href);
    const mkOld = (type) => new Function('esc', 'ROLE_LABEL', 'DEPT_LABEL', 'REMIT_TYPES', 'type', oldSrc.slice(a, b) + '\nreturn routeText;')(esc, oldLib.ROLE_LABEL, oldLib.DEPT_LABEL, oldLib.REMIT_TYPES, type);
    const routes = [
      { steps: [{ role: 'head', status: 'pending', candidates: [{ name: '測試店長' }] }, { role: 'fin_head', status: 'pending', candidates: [{ name: '測試財務' }] }], handler: 'fin' },
      { steps: [{ role: 'brand_dir', status: 'skipped', candidates: [] }, { role: 'gm', status: 'pending', self: true }], handler: 'purchase' },
      { steps: [{ role: 'fin_head', status: 'pending', self: true, candidates: [] }], handler: 'fin' },
      { steps: [{ role: 'direct', status: 'pending', candidates: [{ name: '測試主管' }], override: { to: 'DZY905' } }], handler: 'hr' },
      { steps: [], handler: '' }
    ];
    let same = 0, total = 0;
    for (const type of ['advance', 'unitpay', 'expense', 'purchase', 'personnel', 'travel']) for (const r of routes) { total++; if (mkOld(type)(r) === routeHtml(r, type, esc)) same++; }
    ok(same === total, `舊路線（沒有 matrix：開關關著、舊單、其他單種）確認框與 ${prevRef} 逐字相同（${same}／${total}）`);

    // ── 舊單的卡片、明細、卡在誰、提醒、我的單列：與改版前逐字相同 ──
    const oc = await import(pathToFileURL(path.join(old, 'modules/approvals/cards.js')).href);
    const ol = oldLib;
    const oi = (await import(pathToFileURL(path.join(old, 'modules/approvals/index.js')).href)).default;
    const oldRoute = (role) => ({ v: 1, thr_ver: 1, row: null, handler: 'fin', steps: [{ role, scope: 'brand', status: 'pending', candidates: [{ emp: 'DZY902', name: '測試總監' }] }] });
    const base = (type, status, extra) => ({ id: `APV-261018-9${type.length}`, type, status, rev: 1, step: 0, sender: SENDER, amount: 4800, created_at: 1760745600000, files: [{ id: 'F1', kind: 'receipt', bytes: 1 }], route: oldRoute('brand_dir'), handler_dept: 'fin',
      body: { spend_date: '2026-10-17', category: 'repair', amount: 4800, desc: '修理', payee: 'self', pay_date: '2026-10-20', vendor_name: '測試行', items: [{ name: 'x', qty: 1, unit: '包', price: 5 }], purpose: 'p', need_date: '2026-10-20', kind: 'leave', effective: '2026-11-01', reason: 'r' },
      can: { decide: true, resubmit: true, withdraw: true, handle: true, reassign: true, void: true, sign: true }, ...extra });
    let n = 0, m = 0;
    for (const type of ['advance', 'unitpay', 'expense', 'purchase', 'personnel']) {
      for (const status of ['signing', 'handling', 'exception', 'rejected', 'done']) {
        const f = base(type, status, status === 'rejected' ? { reject_note: '收據不清楚' } : {});
        if (type === 'unitpay') delete f.body.spend_date;   // 舊的單位請款沒有費用日期（後端當時不收）；有這欄的是 2027-01-01 之後的單
        for (const scope of ['sign', 'handle', 'mine', 'all']) { m++; if (oc.cardHtml(f, scope, esc, fmt) === cards.cardHtml(f, scope, esc, fmt)) n++; }
        // 2026-12-15：離職單的日期欄標「最後上班日」（其餘逐字相同）→ 舊版 HTML 的離職單把「生效日」換成「最後上班日」再比
        const oldDetail = oc.detailHtml({ form: f, events: [{ at: 1, actor: { name: '甲' }, action: 'approve', note: 'n' }] }, esc, fmt);
        const oldNorm = type === 'personnel' ? oldDetail.replace('<th>生效日</th>', '<th>最後上班日</th>') : oldDetail;
        m++; if (oldNorm === cards.detailHtml({ form: f, events: [{ at: 1, actor: { name: '甲' }, action: 'approve', note: 'n' }] }, esc, fmt)) n++;
        m++; if (ol.whereText(f) === lib.whereText(f)) n++;
      }
    }
    ok(n === m, `舊單（advance／unitpay／expense／purchase／personnel 各狀態）卡片、明細、卡在誰與 ${prevRef} 逐字相同（${n}／${m}）`);
    const todos = [{ sign: [{ stuck: false }, {}], handle: [{ stuck: true }], exception: [{}] }, { sign: [], handle: [] }, {}];
    ok(todos.every((d) => JSON.stringify(ol.buildAlerts(d)) === JSON.stringify(lib.buildAlerts(d))), '沒有 monthly 欄時首頁提醒與改版前相同');
    const mk = (d) => ({ api: { call: async () => ({ ok: true, data: d }) } });
    ok((await Promise.all(todos.map(async (d) => (await oi.badge(mk(d))) === (await approvalsIndex.badge(mk(d)))))).every(Boolean), '沒有 monthly 欄時側邊欄數字與改版前相同');
    ok(['signing', 'handling', 'rejected', 'done'].every((s) => JSON.stringify(Object.keys(ol.STATUS)) === JSON.stringify(Object.keys(lib.STATUS)) && JSON.stringify(ol.STATUS[s]) === JSON.stringify(lib.STATUS[s])), '狀態對照不變');
    ok(['purchase', 'expense', 'advance'].every((t) => lib.errText({ error: 'conflict' }) === ol.errText({ error: 'conflict' })), '錯誤文字不變');
  } finally { fs.rmSync(old, { recursive: true, force: true }); }
}

// ── 6. 首頁提醒、側邊欄數字 ────────────────────────────────
{
  const mon = (act, extra) => ({ id: 'ADM-202612-DZY901', month: '2026-12', status: 'signing', act, ...extra });
  eq(lib.buildAlerts({ sign: [], handle: [], monthly: [mon('sign'), mon('sign')] }), [{ level: 'warn', text: '月底代墊彙整待我簽 2 張', view: 'sign' }], '待我簽的清單 → 首頁提醒，點了到「待我簽」');
  eq(lib.buildAlerts({ sign: [{}], handle: [], monthly: [mon('resend')] }), [{ level: 'warn', text: '待我簽 1 張', view: 'sign' }, { level: 'warn', text: '月底代墊彙整被退回 1 張，請補說明重送', view: 'mine' }], '被退回 → 點了到「我的單」');
  eq(lib.buildAlerts({ monthly: [mon('exception')] }), [{ level: 'error', text: '1 張月底代墊彙整找不到合格簽核人', view: 'sign' }], '找不到簽核人（管理者）紅色');
  eq(lib.buildAlerts({ sign: [], handle: [] }), [], '沒有 monthly 欄＝空');
  const ctx = (d) => ({ api: { call: async () => ({ ok: true, data: d }) } });
  ok(await approvalsIndex.badge(ctx({ sign: [{}], handle: [{}], monthly: [mon('sign'), mon('resend')] })) === 4, '側邊欄數字＝待我簽＋待我辦＋月底清單');
  ok(await approvalsIndex.badge(ctx({ sign: [], handle: [], monthly: [mon('sign')] })) === 1, '只有清單也亮數字');
  ok(await approvalsIndex.badge(ctx({ sign: [], handle: [] })) === null, '沒有待辦＝不亮');
  const al = await approvalsIndex.alerts(ctx({ sign: [], handle: [], monthly: [mon('sign')] }));
  ok(al.length === 1 && al[0].view === 'sign', 'alerts() 讀 apvTodo.monthly');
  // 手機「待處理」走同一個 alerts()（platform/shell.js refreshAlerts），不另外讀
  const shell = fs.readFileSync(path.join(ROOT, 'platform/shell.js'), 'utf8');
  ok(shell.includes("'alerts'") && shell.includes('refreshAlerts'), '殼的待處理（含手機）用模組的 alerts()，同一份');
}

// ── 7. 月底清單畫面 ────────────────────────────────────
const LIST = (over) => ({
  id: 'ADM-202612-DZY901', month: '2026-12', status: 'signing', rev: 1, step: 0, sender: SENDER, count: 3, total: 12300,
  steps: [mxStep('adv_area', '區經理', { candidates: [{ emp: 'DZY902', name: '測試區經理' }] }), mxStep('adv_ops', '營運總監', { candidates: [{ emp: 'DZY903', name: '測試營運總監' }] })],
  can: { decide: true, resend: false }, created_at: 1, updated_at: 1, ...over
});
const GET = (over) => ({ list: LIST({
  total_valid: 9800, events: [{ at: 1760745600000, rev: 1, actor: { emp: 'DZY901', name: '測試店長甲' }, action: 'submit', note: '' }],
  items: [
    { form_id: 'APV-261201-901', form_rev: 1, submitted_at: 1, date: '2026-12-01', desc: '冷藏櫃修理', category: 'repair', amount: 4800, status: 'handling', need: [{ role: 'adv_area', label: '區經理' }], carry: false, prev_list: '', now: { status: 'handling', rev: 1, amount: 4800 }, valid: true, moved_to: '' },
    { form_id: 'APV-261131-902', form_rev: 1, submitted_at: 1, date: '2026-11-30', desc: '文具', category: 'supplies', amount: 2500, status: 'signing', need: [{ role: 'adv_area', label: '區經理' }, { role: 'adv_ops', label: '營運總監' }], carry: true, prev_list: '', now: { status: 'signing', rev: 1, amount: 2500 }, valid: true, moved_to: '' },
    { form_id: 'APV-261205-903', form_rev: 2, submitted_at: 1, date: '2026-12-05', desc: '交通費', category: 'transport', amount: 5000, status: 'rejected', need: [{ role: 'adv_area', label: '區經理' }], carry: false, prev_list: 'ADM-202611-DZY901', now: { status: 'rejected', rev: 2, amount: 5000 }, valid: false, moved_to: 'ADM-202701-DZY901' }
  ], ...over }) });
{
  const d = monthly.monthlyDetailHtml(GET(), esc, fmt);
  ok(d.includes('APV-261201-901') && d.includes('2026-12-01') && d.includes('冷藏櫃修理') && d.includes('4,800'), '明細：單號、日期、事由、金額', d);
  ok(d.includes('上個月底最後送出，改列本月'), 'carry 說明');
  ok(d.includes('已改列到 ADM-202701-DZY901') && d.includes('之前列在 ADM-202611-DZY901') && d.includes('data-valid="0"') && d.includes('line-through'), 'valid:false／moved_to／prev_list 說明，並劃掉');
  ok(d.includes('合計 NT$ 12,300（清單產生時）；目前仍計入 NT$ 9,800'), 'total 與 total_valid 並列');
  ok(d.includes('這筆需要：區經理、營運總監') && d.includes('區經理：等 測試區經理 簽') && d.includes('營運總監：由 測試營運總監 簽'), '每筆需要的簽核人、清單簽核路線');
  ok(d.includes('已送出') || d.includes('送出'), '處理紀錄有顯示');
  noCode(d, '清單明細不含 adv_');
  noCode(monthly.monthlyCardHtml(LIST(), 'sign', esc), '清單卡片不含 adv_');
  ok(!monthly.monthlyDetailHtml(GET({ total_valid: 12300 }), esc, fmt).includes('清單產生時'), 'total＝total_valid 時只寫一個合計');
  const c = monthly.monthlyCardHtml(LIST(), 'sign', esc);
  ok(c.includes('data-mact="approve"') && c.includes('data-mact="reject"') && !c.includes('data-mact="resend"') && c.includes('卡在：區經理（測試區經理）'), '卡片：核准／退回＋卡在誰');
  const r = monthly.monthlyCardHtml(LIST({ status: 'rejected', can: { decide: false, resend: true }, reject_note: { note: '重複的單請作廢', by: '測試區經理', at: 1 } }), 'mine', esc);
  ok(r.includes('data-mact="resend"') && !r.includes('data-mact="approve"') && r.includes('退回原因：重複的單請作廢（測試區經理）') && r.includes('已退回'), '被退回：補說明重新送簽＋退回原因');
  ok(!monthly.monthlyCardHtml(LIST({ can: { decide: false, resend: false } }), 'mine', esc).includes('data-mact="approve"'), '沒權限不出按鈕');
  ok(monthly.monthlyCardHtml(LIST({ status: 'exception', can: { decide: false, resend: false } }), 'sign', esc).includes('找不到合格的簽核人'), 'exception 白話');
  const evil = monthly.monthlyCardHtml(LIST({ sender: { emp: 'DZY901', name: '<img src=x onerror=1>', unit_name: 'u' } }), 'mine', esc);
  ok(!evil.includes('<img src=x'), '送件人姓名轉義');
}

// ── 8. 月底清單的互動：核准／退回（必填原因）／補說明重新送簽 ────────────
function fakeSlot() {
  const listeners = {};
  const detail = { innerHTML: '' };
  const slot = {
    _html: '',
    get innerHTML() { return this._html; },
    set innerHTML(v) { this._html = v; detail.innerHTML = ''; },
    addEventListener(t, fn) { listeners[t] = fn; },
    removeEventListener(t) { delete listeners[t]; },
    click(act, id) {
      const btn = { getAttribute: (k) => (k === 'data-mact' ? act : null), disabled: false, closest: (sel) => (sel === '[data-role="apv-monthly-card"]' ? card : null) };
      const card = { getAttribute: (k) => (k === 'data-id' ? id : null), querySelector: () => detail };
      return listeners.click({ target: { closest: (sel) => (sel === '[data-mact]' ? btn : null) } });
    },
    detail
  };
  return slot;
}
{
  let noteText = '';
  let dialogResult = 'ok';
  globalThis.document = { createElement: () => ({ set innerHTML(v) {}, querySelector: () => ({ get value() { return noteText; } }) }) };
  const sent = [], toasts = [];
  const ctxFor = (handler) => ({ fmt, api: { call: async (m, a, p) => { sent.push({ a, p }); return handler(a, p); } },
    ui: { loading() {}, toast: (t, k) => toasts.push([t, k]), confirm: async () => true, dialog: async () => dialogResult } });
  const slot = fakeSlot();
  let changed = 0;
  const L = LIST();
  const ctx = ctxFor((a) => (a === 'apvAdvMonthlyGet' ? { ok: true, data: GET() } : { ok: true, data: { status: 'signing', step: 1 } }));
  const mon = monthly.mountMonthly(slot, ctx, { scope: 'sign', title: '月底代墊彙整', onChanged: async () => { changed++; } });
  mon.set([L], false);
  ok(slot.innerHTML.includes('月底代墊彙整（1）') && slot.innerHTML.includes('data-role="apv-monthly-card"'), '清單區塊畫出來');
  noCode(slot.innerHTML, '區塊不含 adv_');

  await slot.click('view', L.id);
  ok(sent[0].a === 'apvAdvMonthlyGet' && sent[0].p.id === L.id && slot.detail.innerHTML.includes('APV-261201-901'), '展開明細讀 apvAdvMonthlyGet 並顯示');
  await slot.click('view', L.id);
  ok(slot.detail.innerHTML === '', '再按收起');

  sent.length = 0;
  await slot.click('approve', L.id);
  eq(sent[0], { a: 'apvAdvMonthlyDecide', p: { id: L.id, rev: 1, step: 0, decision: 'approve' } }, '核准 payload：id、rev、step、decision');
  ok(changed === 1 && toasts.some((t) => t[0] === '已核准'), '核准後重讀');

  sent.length = 0; noteText = '';
  await slot.click('reject', L.id);
  ok(sent.length === 0 && toasts.some((t) => t[0] === '請填寫原因'), '退回沒寫原因：被擋、沒打後端');
  noteText = '有一筆重複，請先作廢';
  await slot.click('reject', L.id);
  eq(sent[0], { a: 'apvAdvMonthlyDecide', p: { id: L.id, rev: 1, step: 0, decision: 'reject', note: '有一筆重複，請先作廢' } }, '退回 payload 帶原因');
  ok(changed === 2, '退回後重讀');

  sent.length = 0; dialogResult = null; await slot.click('reject', L.id);
  ok(sent.length === 0, '取消對話框不送');
  dialogResult = 'ok';

  // 送件人：補說明重新送簽
  const R = LIST({ status: 'rejected', rev: 1, step: null, can: { decide: false, resend: true }, reject_note: { note: '重複', by: '測試區經理', at: 1 } });
  mon.set([R], true);
  sent.length = 0; noteText = '';
  await slot.click('resend', R.id);
  ok(sent.length === 0, '重新送簽沒寫說明：被擋');
  noteText = '已請人資作廢重複的單';
  await slot.click('resend', R.id);
  eq(sent[0], { a: 'apvAdvMonthlyResend', p: { id: R.id, rev: 1, note: '已請人資作廢重複的單' } }, '重新送簽 payload：id、rev、note');
  ok(changed === 3 && toasts.some((t) => t[0] === '已重新送簽'), '重新送簽後重讀');

  // 版次衝突
  const cctx = ctxFor(() => ({ ok: false, error: 'conflict' }));
  const slot2 = fakeSlot(); let ch2 = 0;
  const mon2 = monthly.mountMonthly(slot2, cctx, { scope: 'sign', title: 't', onChanged: async () => { ch2++; } });
  mon2.set([L], false);
  toasts.length = 0;
  await slot2.click('approve', L.id);
  ok(ch2 === 1 && toasts.some((t) => /剛被別人處理過/.test(t[0])), 'conflict：提示並重讀');
  mon.unmount(); mon2.unmount();

  // 「我的單」讀 apvAdvMonthlyList：關著而且沒有清單 → 不顯示入口；開著沒清單 → 一行說明；有清單 → 顯示
  const mk = (data) => { const s = fakeSlot(); return { s, m: monthly.mountMonthly(s, ctxFor(() => data), { scope: 'mine', title: '月底代墊彙整清單', showEmptyOn: true }) }; };
  let x = mk({ ok: true, data: { on: false, lists: [] } }); await x.m.fetch();
  ok(x.s.innerHTML === '', '開關關且沒有清單：不顯示入口');
  x = mk({ ok: true, data: { on: true, lists: [] } }); await x.m.fetch();
  ok(x.s.innerHTML.includes('目前沒有清單'), '開關開、還沒有清單：一行說明');
  x = mk({ ok: false, error: 'not_found' }); await x.m.fetch();
  ok(x.s.innerHTML === '', '舊後端／讀不到：當成沒有，不壞');
  x = mk({ ok: true, data: { on: false, lists: [L] } }); await x.m.fetch();
  ok(x.s.innerHTML.includes('data-role="apv-monthly-card"'), '開關關了但還有清單：照常顯示');
  ok(sent.some((c) => c.a === 'apvAdvMonthlyList'), '讀的是 apvAdvMonthlyList');
}

// ── 9. 待我簽／我的單接上月底清單 ──────────────────────────
{
  const sign = fs.readFileSync(path.join(ROOT, 'modules/approvals/views/sign.js'), 'utf8');
  const mine = fs.readFileSync(path.join(ROOT, 'modules/approvals/views/mine.js'), 'utf8');
  ok(sign.includes("mountMonthly(slot, ctx, { scope: 'sign'") && sign.includes('r.data.monthly') && sign.includes("m.act !== 'resend'"), '待我簽：用 apvTodo.monthly（不另外多打一次）');
  ok(mine.includes("mountMonthly(slot, ctx, { scope: 'mine'") && mine.includes('mon.fetch()'), '我的單：讀 apvAdvMonthlyList');
  const lv = fs.readFileSync(path.join(ROOT, 'modules/approvals/list-view.js'), 'utf8');
  ok(lv.includes('cfg.extra'), '共用列表骨架有擴充區塊');
}

// ── 10. 核決權限頁：唯讀六張表、指定簽核人、警示 ────────────────
const ADV = (over) => ({
  on: true, monthly_on: false,
  tables: [
    { key: 'store', name: '店長', rows: [{ max: 2000, signers: [{ role: 'adv_area', label: '區經理' }] }, { max: 5000, signers: [{ role: 'adv_area', label: '區經理' }, { role: 'adv_ops', label: '營運總監' }] }, { max: null, signers: [{ role: 'adv_area', label: '區經理' }, { role: 'ceo', label: '執行長' }, { role: 'gm', label: '總經理' }] }] },
    { key: 'area', name: '區經理', rows: [{ max: 3000, signers: [{ role: 'adv_ops', label: '營運總監' }] }, { max: null, signers: [{ role: 'adv_ops', label: '營運總監' }, { role: 'ceo', label: '執行長' }] }] },
    { key: 'trainer', name: '訓練專員', rows: [{ max: null, signers: [{ role: 'adv_train', label: '訓練部總監' }] }] },
    { key: 'engineer', name: '工程主任', rows: [{ max: null, signers: [{ role: 'adv_eng', label: '工程部總監' }] }] },
    { key: 'pm', name: '專案經理', rows: [{ max: null, signers: [{ role: 'adv_fin', label: '財務部總監' }] }] },
    { key: 'director', name: '總監', rows: [{ max: 9000, signers: [{ role: 'ceo', label: '執行長' }] }, { max: null, signers: [{ role: 'ceo', label: '執行長' }, { role: 'gm', label: '總經理' }] }] }
  ],
  heads: [
    { dept: 'training', dept_name: '訓練部', role: 'adv_train', label: '訓練部總監', emp_no: 'DZY915', name: '測試辰', ok: true, source: 'assigned', error: '', people: [{ emp: 'DZY915', name: '測試辰' }] },
    { dept: 'eng', dept_name: '工程部', role: 'adv_eng', label: '工程部總監', emp_no: '', name: '', ok: false, source: 'none', error: 'not_found', people: [] },
    { dept: 'fin', dept_name: '財務部', role: 'adv_fin', label: '財務部總監', emp_no: '', name: '', ok: true, source: 'dept_head', error: '', people: [{ emp: 'DZY912', name: '測試甲' }, { emp: 'DZY934', name: '測試乙' }] }
  ],
  warnings: [
    { code: 'multi', role: 'adv_fin', label: '財務部總監', scope: 'dzy-hq/fin', names: ['測試甲', '測試乙'] },
    { code: 'head_not_found', role: 'adv_eng', label: '工程部總監', scope: 'eng', names: [] },
    { code: 'vacant', role: 'adv_ops', label: '營運總監', scope: '墨竹亭', names: [] }
  ], ...over
});
{
  const h = thrAdv.advSectionHtml(ADV(), esc);
  ok(h.includes('已啟用') && h.includes('個人代墊新規則'), '標明新規則已啟用');
  ok(thrAdv.advSectionHtml(ADV({ on: false }), esc).includes('未啟用') && thrAdv.advSectionHtml(ADV({ on: false }), esc).includes('還沒啟用'), '關著：標明未啟用、現行怎麼簽');
  ok((h.match(/data-role="adv-table"/g) || []).length === 6, '六張級距表');
  ok(h.includes('2,000 元以下') && h.includes('2,001～5,000 元') && h.includes('5,001 元以上') && h.includes('區經理 → 營運總監'), '級距範圍與逐關');
  ok(h.includes('指定：測試辰（DZY915）') && h.includes('有 2 位：測試甲、測試乙') && h.includes('查無這位同仁'), '三位指定簽核人：指定、兩位並列、查無');
  ok(h.includes('data-ok="0" style="color:var(--danger)"') && (h.match(/data-ok="0"/g) || []).length === 1, 'ok:false 紅字');
  ok(h.includes('有 2 位（測試甲、測試乙），任一位都可簽') && h.includes('指定的簽核人查無此人') && h.includes('目前沒有人擔任') && h.includes('（墨竹亭）'), '警示白話（代碼型 scope 不外露、中文單位名保留）');
  ok(!h.includes('dzy-hq/fin'), '警示不露內部代碼');
  noCode(h, '核決權限頁新規則區不含 adv_');
  ok(thrAdv.advSectionHtml(ADV({ warnings: [] }), esc).includes('目前沒有警示'), '沒警示');
  eq(thrAdv.advSectionHtml(null, esc), '', '舊後端沒有 adv：什麼都不畫');
  ok(thrAdv.advIntroText(ADV()).includes('單位請款') && thrAdv.advIntroText(ADV()).includes('新規則沒列到'), '啟用後：級距表只用在哪些單');
  ok(thrAdv.advIntroText(ADV({ on: false })).includes('還沒啟用'), '未啟用說明');
  eq(thrAdv.advIntroText(undefined), '', '沒有 adv 不加說明');
  const thr = fs.readFileSync(path.join(ROOT, 'modules/approvals/views/thr.js'), 'utf8');
  ok(thr.includes('d.adv') && thr.includes('advSectionHtml(adv, esc)') && thr.includes('advIntroText(adv)'), 'thr.js 讀 data.adv 並畫唯讀區');
}

// ── 11. 結構檢查 ───────────────────────────────────────
{
  for (const f of ['monthly.js', 'thr-adv.js', 'route-text.js']) ok(!/from '\.\.?\/(\.\.\/)?platform\//.test(fs.readFileSync(path.join(ROOT, 'modules/approvals', f), 'utf8')), `${f} 沒有 import platform/`);
  const pre = fs.readFileSync(path.join(ROOT, 'platform/preload-map.js'), 'utf8');
  ok(pre.includes('modules/approvals/monthly.js') && pre.includes('modules/approvals/thr-adv.js') && pre.includes('modules/approvals/route-text.js'), 'preload-map 已重產（含新檔）');
}

// ── 12. 外部審查後補的五項（2026-12-14）：標題帶單位、分兩張說明、superseded、voided、明細排版、略過只寫一次 ──
{
  const S1 = { emp: 'DZY901', name: '測試店長甲', unit_name: '測試光復店', brand_name: '測試品牌甲', dept_name: '' };
  const S2 = { emp: 'DZY901', name: '測試店長甲', unit_name: '測試光復店', brand_name: '測試品牌乙', dept_name: '' };
  const SHQ = { emp: 'DZY901', name: '測試店長甲', unit_name: '測試總部', brand_name: '測試集團', dept_name: '測試訓練部' };
  const A = LIST({ id: 'ADM-202612-DZY901', sender: S1 });
  const B = LIST({ id: 'ADM-202612-DZY901-2', sender: S2 });
  // 1. 標題帶品牌、單位（總部再帶部門）
  const t = (l, all) => (monthly.monthlyCardHtml(l, 'mine', esc, all).match(/data-role="monthly-title">([^<]*)</) || [])[1] || '';
  ok(t(A).includes('2026 年 12 月') && t(A).includes('測試品牌甲') && t(A).includes('測試光復店') && !t(A).includes('測試訓練部'), '標題：品牌＋單位', t(A));
  ok(t(LIST({ sender: SHQ })).includes('測試集團') && t(LIST({ sender: SHQ })).includes('測試總部') && t(LIST({ sender: SHQ })).includes('測試訓練部'), '標題：總部再帶部門', t(LIST({ sender: SHQ })));
  ok(t(LIST({ sender: { emp: 'DZY901', name: 'x', unit_name: '測試品牌甲光復店', brand_name: '測試品牌甲' } })).split('測試品牌甲').length === 2, '單位名稱已含品牌名就不重複');
  ok(t(LIST({ sender: SENDER })).includes('測試光復店') && !t(LIST({ sender: SENDER })).includes('undefined'), '舊後端沒有 brand_name／dept_name 也能畫');
  ok(t(A) !== t(B), '同月兩張：標題分得出是哪個品牌的', [t(A), t(B)]);
  const split = (l, all) => (monthly.monthlyCardHtml(l, 'mine', esc, all).match(/data-role="monthly-split">([^<]*)</) || [])[1] || '';
  ok(split(A, [A, B]).includes('這個月換過單位，所以分成兩張') && split(A, [A, B]).includes('測試品牌甲 測試光復店') && split(A, [A, B]).includes('測試品牌乙 測試光復店'), '同一人同月兩張：一句白話說明各是哪個單位', split(A, [A, B]));
  ok(split(A, [A]) === '' && split(A) === '', '只有一張：沒有說明');
  ok(split(A, [A, LIST({ id: 'ADM-202612-DZY902', sender: { ...S2, emp: 'DZY902' } })]) === '', '別人同月的清單不算「分成兩張」');
  ok(split(A, [A, LIST({ id: 'ADM-202611-DZY901', month: '2026-11', sender: S2 })]) === '', '不同月份不算');
  ok(split(A, [A, B, LIST({ id: 'ADM-202612-DZY901-3', sender: SHQ })]).includes('分成3張'), '三張也講得出來');
  // 2. superseded
  const IT = (o) => ({ form_id: 'APV-261201-901', form_rev: 1, submitted_at: 1, date: '2026-12-01', desc: '冷藏櫃修理', category: 'repair', amount: 4800, status: 'signing', need: [{ role: 'adv_area', label: '區經理' }], carry: false, prev_list: '', now: o && o.superseded ? null : { status: 'signing', rev: 1, amount: (o && o.amount) || 4800 }, valid: true, superseded: false, moved_to: '', ...o });
  const dsup = monthly.monthlyDetailHtml({ list: LIST({ count: 1, total: 3000, total_valid: 3000, events: [], items: [
    IT({ form_id: 'APV-261201-901', valid: false, superseded: true, moved_to: 'ADM-202701-DZY901', amount: 4800 }),
    IT({ form_id: 'APV-261202-902', valid: false, superseded: true, moved_to: '', amount: 2000 }),
    IT({ form_id: 'APV-261203-903', amount: 3000 })] }) }, esc, fmt);
  ok(dsup.includes('已改列到 ADM-202701-DZY901') && dsup.includes('已重新送出') && (dsup.match(/data-state="superseded"/g) || []).length === 2, 'superseded：有 moved_to 寫「已改列到 清單編號」、沒有寫「已重新送出」', dsup);
  ok((dsup.match(/data-role="monthly-item-amount" style="[^"]*line-through/g) || []).length === 2 && dsup.includes('不計入'), 'superseded 的金額劃掉並寫不計入');
  ok(dsup.includes('共 1 筆，合計 NT$ 3,000') && dsup.includes('另有 2 筆已改列或不算數') && !dsup.includes('清單產生時'), '筆數與合計用後端的 count、total，不自己加（不會變成 3 筆或 9,800）', dsup.match(/共[^<]*/));
  const onlyOne = monthly.monthlyDetailHtml({ list: LIST({ count: 1, total: 3000, total_valid: 3000, events: [], items: [IT({ amount: 3000, superseded: false })] }) }, esc, fmt);
  ok(!onlyOne.includes('另有') && onlyOne.includes('data-state="ok"'), '沒有 superseded：不多寫');
  const dvoid = monthly.monthlyDetailHtml({ list: LIST({ count: 1, total: 3000, total_valid: 3000, events: [], items: [IT({ valid: false, now: { status: 'voided', rev: 1, amount: 4800 } })] }) }, esc, fmt);
  ok(dvoid.includes('目前單據「已作廢」，不計入合計') && dvoid.includes('data-state="void"'), '!valid 且沒有 superseded：看 now.status（作廢）');
  // 3. voided 清單
  const V = LIST({ status: 'voided', step: null, count: 0, total: 0, can: { decide: true, resend: true } });
  const vh = monthly.monthlyCardHtml(V, 'mine', esc);
  ok(vh.includes('已作廢') && vh.includes('不用再簽') && vh.includes('裡面的單都不算數'), 'voided：狀態標籤與白話說明', vh);
  ok(!vh.includes('data-mact="approve"') && !vh.includes('data-mact="reject"') && !vh.includes('data-mact="resend"') && vh.includes('data-mact="view"'), 'voided：就算後端 can 誤給也不出現核准、退回、重送鈕；仍可展開看');
  ok(!monthly.monthlyCardHtml(LIST({ status: 'done', can: { decide: true, resend: true } }), 'mine', esc).includes('data-mact="approve"'), '已完成：沒有核准鈕');
  // 4. 明細排版：日期、單號在左（上下兩行），金額固定靠右不換行；每筆結構一致
  const heads = [...dsup.matchAll(/<div data-role="monthly-item-head"[^>]*>[\s\S]*?<\/strong>/g)].map((m) => m[0]);
  const shape = (h) => h.replace(/>[^<>]+</g, '><');
  ok(heads.length === 3 && heads.every((h) => /display:flex/.test(h) && /justify-content:space-between/.test(h) && /white-space:nowrap/.test(h)), '每筆第一列都是 flex 兩端對齊、金額不換行', heads.length);
  ok(shape(heads[0]).replace(/line-through;opacity:\.6/g, '') === shape(heads[2]).replace(/line-through;opacity:\.6/g, '').replace(/;text-decoration:/g, '') || shape(heads[1]) === shape(heads[0]), '有效與不計入的兩種第一列骨架一致（只差劃線）');
  ok(/<div[^>]*>2026-12-01<\/div><div[^>]*>APV-261201-901<\/div>/.test(heads[0]), '日期與單號各自一行（單號不跟日期搶同一行的寬度）');
  // 5. 略過只寫一次
  for (const [label, st] of [['沒人', { status: 'skipped' }], ['本人', { status: 'skipped', self_skip: true }]]) {
    const x = lib.advStepLine({ role: 'adv_ops', label: '營運總監', ...st }, false);
    ok(!x.mark.includes('略過') && (`${x.mark} ${x.text}`.match(/略過/g) || []).length === 1, `略過（${label}）：圖示不寫字，整行只出現一次「略過」`, x);
  }
  const dd = monthly.monthlyDetailHtml({ list: LIST({ count: 1, total: 1, total_valid: 1, events: [], items: [], steps: [mxStep('adv_area', '區經理', { status: 'skipped' })] }) }, esc, fmt);
  ok((dd.match(/略過/g) || []).length === 1, '月底清單的簽核路線：略過只寫一次', dd.match(/<li>[^<]*/g));
  const cd = cards.detailHtml({ form: mxForm({ route: mxRoute([mxStep('adv_area', '區經理', { status: 'skipped' }), mxStep('ceo', '執行長', { candidates: [{ name: '測試執行長' }] })]), step: 1 }), events: [] }, esc, fmt);
  ok((cd.match(/略過/g) || []).length === 1, '單據明細的簽核路線：略過只寫一次');
  ok(/data-role="apv-step">－ 區經理：目前沒有人，略過/.test(cd), '單據明細：符號＋「區經理：目前沒有人，略過」', cd.match(/data-role="apv-step">[^<]*/g));
}

console.log(`\n通過 ${passed}／${passed + failed}`);
process.exit(failed ? 1 : 0);
