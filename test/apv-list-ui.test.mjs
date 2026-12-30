// node test/apv-list-ui.test.mjs —— 表單簽核清單改外觀（2026-12-22 第 2 批）的單元檢查：
// 各種類面板欄位對照改版前的明細（一個欄位都不能漏）、事由、已等 N 天、列／表格列／面板底部動作、退回原因、請求不變。全部假資料。
'use strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const cards = await import('../modules/approvals/cards.js');
const lib = await import('../modules/approvals/lib.js');
const { esc, datetime, date } = await import('../platform/fmt.js');
const fmt = { datetime, date, esc };

let passed = 0, failed = 0;
const ok = (c, l, extra) => { if (c) { passed++; console.log('PASS: ' + l); } else { failed++; console.error('FAIL: ' + l + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); } };
const eq = (a, b, l) => ok(JSON.stringify(a) === JSON.stringify(b), l, { got: a, want: b });
const text = (h) => String(h).replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();

const NOW = Date.UTC(2026, 11, 22, 4, 0);   // 2026-12-22 12:00 台北
const HOUR = 3600 * 1000;
const SND = { emp: 'DZY901', name: '測試店員甲', unit_name: '測試光復店' };
const base = (type, body, extra) => ({ id: 'APV-261222-901', type, status: 'signing', rev: 1, step: 0, sender: SND, amount: 8600, created_at: NOW - 5 * HOUR, updated_at: NOW - 5 * HOUR,
  route: { steps: [{ role: 'brand_dir', status: 'pending', candidates: [{ emp: 'DZY902', name: '測試乙' }] }] }, files: [{ id: 'F1', kind: 'receipt', bytes: 1 }], body,
  can: { decide: true, resubmit: true, withdraw: true, handle: true, reassign: true, void: true, sign: true }, ...extra });

// ── 1. 面板欄位對照：改版前 bodyHtml 的每一列（標籤＋內容），改版後面板上都找得到 ──
const mapping = [];
{
  const pairs = (html) => [...String(html).matchAll(/<tr><th>([^<]*)<\/th><td>([\s\S]*?)<\/td><\/tr>/g)].map((m) => [text(m[1]), text(m[2])]);
  const cases = {
    advance: base('advance', { spend_date: '2026-12-21', category: 'supplies', amount: 8600, desc: '員工聚餐用紙杯', payee: 'self' }),
    advance_custom: base('advance', { spend_date: '2026-12-21', category: 'other', category_note: '訓練教材', amount: 8600, desc: '買書', payee: 'self' }),
    unitpay: base('unitpay', { pay_date: '2026-12-25', category: 'repair', amount: 8600, vendor_name: '測試冷凍行', desc: '冷藏櫃維修' }),
    expense: base('expense', { spend_date: '2026-12-20', category: 'misc', amount: 8600, desc: '雜支', payee: 'vendor', vendor_name: '測試行', purchase_id: 'APV-261201-001' }),
    expense_self: base('expense', { spend_date: '2026-12-20', category: 'misc', amount: 8600, desc: '雜支', payee: 'self' }),
    purchase: base('purchase', { items: [{ name: '乾辣椒', qty: 10, unit: '包', price: 250 }, { name: '花椒', qty: 3, unit: '袋', price: 100 }], vendor: '測試食材行', purpose: '補週末備料', need_date: '2026-12-26' }),
    purchase_novendor: base('purchase', { items: [{ name: '紙箱', qty: 1, unit: '個', price: 9 }], purpose: '出貨', need_date: '2026-12-26' }),
    leave: base('personnel', { kind: 'leave', effective: '2027-01-10', from: { unit: '測試光復店', title: '店員' }, to: {}, reason: '個人規劃' }, { amount: null, subject: { emp: 'DZY951', name: '測試同仁乙' } }),
    transfer: base('personnel', { kind: 'transfer', effective: '2027-01-05', from: { unit: '測試央廚', title: '正職同仁' }, to: { unit: '測試光復店', title: '正職同仁' }, reason: '門市缺人' }, { amount: null, subject: { emp: 'DZY952', name: '測試同仁丙' } }),
    raise: base('personnel', { kind: 'raise', effective: '2027-01-01', from: { unit: '測試光復店', title: '正職同仁', pay: 38000 }, to: { unit: '測試光復店', title: '正職同仁', pay: 40000 }, reason: '年度考核' }, { amount: null, subject: { emp: 'DZY953', name: '測試同仁丁' } })
  };
  for (const [k, f] of Object.entries(cases)) {
    const old = pairs(cards.bodyHtml(f, esc));
    const panel = text(cards.panelHtml(f, { form: f, events: [] }, 'sign', esc, fmt, { now: NOW, reason: cards.reasonText(f, f.body) }));
    const bf = cards.bodyFields(f, esc);
    const rows = bf.rows.map(([a, b]) => [text(esc(a)), text(b)]);
    const missing = [];
    for (const [th, td] of old) {
      const hit = rows.find(([a, b]) => a === th && b === td);
      if (hit) { mapping.push(`${k}｜${th}｜面板欄位「${th}」`); continue; }
      // 沒有獨立欄位的：金額／合計→標題大字；說明／用途→標題粗體事由。內容一定要在面板上、且標籤只能是這四個
      const inHead = ['金額', '合計', '說明', '用途'].includes(th) && panel.includes(td.replace(/^NT\$ /, ''));
      if (inHead) mapping.push(`${k}｜${th}｜${th === '金額' || th === '合計' ? '標題大字金額' : '標題事由（粗體）'}`); else missing.push([th, td]);
    }
    ok(missing.length === 0, `欄位對照 ${k}：改版前 ${old.length} 列都在面板上`, missing);
    if (k === 'purchase' || k === 'purchase_novendor') {
      const blk = text(bf.block);
      const tbl = [...String(cards.bodyHtml(f, esc)).matchAll(/<tr><td>([^<]*)<\/td><td>([^<]*)<\/td><td>([^<]*)<\/td><td>([^<]*)<\/td><\/tr>/g)];
      ok(tbl.length === f.body.items.length && tbl.every((m) => [m[1], m[2], m[3], m[4]].every((v) => blk.includes(text(v)))), `欄位對照 ${k}：品項的品名／數量／單位／單價都在品項區`, blk);
      mapping.push(`${k}｜品名、數量、單位、單價（品項表）｜品項 N 項區塊（每項：品名 數量 單位、單價）`);
    }
  }
  // 差旅：整段沿用 travelBodyHtml（逐字相同）
  const tb = { v: 1, date_from: '2026-12-18', date_to: '2026-12-18', desc: '員林巡店', cfg: { rate_c: 450, park_cap: 240, meal_amt: 100, meal_min_h: 6 }, days: [], items: [{ k: 'park', date: '2026-12-18', paid: 300, calc: { day_cap_left: 240, granted: 240, flags: ['cap_cut'] } }], totals: { drive: 0, transit: 0, park: 240, meal: 0, total: 240 }, warns: [] };
  const tf = base('travel', tb, { amount: 240 });
  ok(cards.bodyFields(tf, esc).block === cards.bodyHtml(tf, esc), '差旅：面板內容與改版前展開明細逐字相同（沿用 travelBodyHtml）');
  mapping.push('travel｜出差期間、事由、每日出差單與餐費、交通停車住宿明細、小計、合計、費率、要注意提醒｜整段沿用 travelBodyHtml（面板內同一份 HTML）');
  globalThis.__mapping = mapping;
}

// ── 2. 事由、等了幾天、時間文字 ──
{
  eq(cards.reasonText(base('advance', { desc: '買紙杯' })), '買紙杯', '事由：個人代墊＝說明');
  eq(cards.reasonText(base('unitpay', { desc: '修冷藏櫃' })), '修冷藏櫃', '事由：單位請款＝說明');
  eq(cards.reasonText(base('purchase', { purpose: '補備料', items: [{ name: 'x' }] })), '補備料', '事由：請購＝用途');
  eq(cards.reasonText(base('purchase', { items: [{ name: '乾辣椒' }] })), '乾辣椒', '事由：請購沒填用途→第一個品名');
  eq(cards.reasonText(base('travel', { desc: '員林巡店' })), '員林巡店', '事由：差旅＝事由');
  eq(cards.reasonText(base('personnel', { kind: 'raise' }, { subject: { name: '測試丁' } })), '調薪　測試丁', '事由：人事異動＝種類＋對象');
  eq(cards.reasonText(base('personnel', null, { subject: { name: '測試丁' }, body: undefined })), '測試丁', '事由：列表沒帶 body 時人事異動先顯示對象');
  eq(cards.reasonText(base('advance', null, { body: undefined })), '', '列表沒帶 body：事由算不出來＝空字串（畫面顯示讀取中，不編造）');
  eq(cards.waitDays(base('advance', {}, { updated_at: NOW - 47 * HOUR }), NOW), 0, '已等：未滿兩天不顯示');
  eq(cards.waitDays(base('advance', {}, { updated_at: NOW - 48 * HOUR }), NOW), 2, '已等：滿兩天＝2');
  eq(cards.waitDays(base('advance', {}, { updated_at: NOW - 80 * HOUR }), NOW), 3, '已等：80 小時＝3 天');
  eq(cards.waitDays(base('advance', {}, { updated_at: undefined, created_at: NOW - 100 * HOUR }), NOW), 4, '已等：沒有 updated_at 用 created_at');
  eq(cards.waitDays(base('advance', {}, { status: 'done', updated_at: NOW - 200 * HOUR }), NOW), 0, '已等：已結束的單不算');
  eq(cards.waitDays(base('advance', {}, { status: 'exception', updated_at: NOW - 72 * HOUR }), NOW), 3, '已等：找不到簽核人的單也算');
  eq(cards.waitDays(base('advance', {}, { updated_at: undefined, created_at: undefined }), NOW), 0, '已等：兩個時間欄都沒有→不顯示');
  eq(cards.whenText(NOW - 2 * HOUR, fmt, NOW), '今天 10:00', '時間：今天');
  eq(cards.whenText(NOW - 30 * HOUR, fmt, NOW), '12/21 06:00', '時間：同年不帶年');
  eq(cards.whenText(Date.UTC(2025, 11, 30, 2, 5), fmt, NOW), '2025/12/30 10:05', '時間：跨年帶年');
}

// ── 3. 列 ──
{
  const f = base('advance', { desc: '買紙杯' }, { updated_at: NOW - 60 * HOUR, stuck: true });
  const h = cards.rowHtml(f, 'sign', esc, fmt, { now: NOW, reason: '買紙杯' });
  ok(h.includes('data-role="apv-card"') && h.includes('data-id="APV-261222-901"') && h.includes('data-status="signing"') && h.includes('data-stuck="1"'), '列：保留 data-role／data-id／data-status／data-stuck');
  ok(h.includes('個人代墊') && h.includes('買紙杯') && h.includes('測試店員甲・測試光復店') && h.includes('8,600') && h.includes('已等 2 天') && h.includes('卡關'), '列：種類標籤、事由、送件人與單位、金額、已等 2 天、卡關');
  ok(!h.includes('data-act='), '列上沒有任何動作按鈕（動作都在面板／⋯ 選單）');
  ok(!cards.rowHtml(base('advance', {}, { updated_at: NOW - 40 * HOUR }), 'sign', esc, fmt, { now: NOW }).includes('已等'), '列：未滿兩天不寫已等');
  ok(cards.rowHtml(base('advance', {}), 'sign', esc, fmt, { now: NOW }).includes('讀取事由中'), '列：事由還沒讀到時顯示「讀取事由中」');
  const evil = cards.rowHtml(base('advance', {}, { sender: { emp: 'DZY901', name: '<img src=x onerror=1>', unit_name: 'u' } }), 'mine', esc, fmt, { now: NOW, reason: '<script>x</script>' });
  ok(!evil.includes('<img src=x') && !evil.includes('<script>'), '列：姓名與事由都有轉義');
  const mine = cards.rowHtml(base('advance', {}, { status: 'rejected', step: null, reject_note: { note: '收據看不清楚', by: '測試乙', at: 1 } }), 'mine', esc, fmt, { now: NOW, reason: 'x' });
  ok(mine.includes('data-role="reject-note"') && mine.includes('收據看不清楚（測試乙）') && !mine.includes('[object Object]'), '我的單：後端給的 reject_note（物件）畫成「退回原因：…（誰）」，沒有 [object Object]');
  ok(cards.rowHtml(base('advance', {}, { status: 'rejected', step: null, reject_note: '舊格式字串原因' }), 'mine', esc, fmt, { now: NOW }).includes('舊格式字串原因'), '我的單：reject_note 是字串也行');
  const tr = cards.rowHtml(base('travel', null, { body: undefined, warn_n: 2 }), 'sign', esc, fmt, { now: NOW });
  ok(tr.includes('有 2 項要注意'), '差旅單：列上有「有 N 項要注意」');
  ok(cards.rowHtml(base('advance', {}), 'mine', esc, fmt, { now: NOW }).includes('卡在：品牌總監／廚藝總監（測試乙）'), '我的單：列上寫卡在誰');
}

// ── 4. 面板底部動作（順序、顏色、依 can） ──
{
  const acts = (f, scope) => [...cards.footHtml(f, scope, esc).matchAll(/data-act="([^"]+)"/g)].map((m) => m[1]);
  eq(acts(base('advance', {}), 'sign'), ['reject', 'approve', 'sign'], '待我簽：退回在左、核准在右');
  const sg = cards.footHtml(base('advance', {}), 'sign', esc);
  ok(/class="btn btn-secondary apl-b-danger" data-act="reject"/.test(sg) && /class="btn btn-primary apl-b-main" data-act="approve"/.test(sg), '待我簽：退回＝紅框、核准＝藍色主按鈕');
  eq(acts(base('purchase', {}, { status: 'handling' }), 'handle'), ['return', 'reassign', 'done'], '待我辦：退回送件人、（改派）、已處理');
  eq(acts(base('advance', {}, { can: { withdraw: true, resubmit: true } }), 'mine'), ['withdraw', 'resubmit'], '我的單：撤回、改完再送');
  eq(acts(base('advance', {}, { can: { reassign: true, void: true } }), 'all'), ['void', 'reassign'], '全部單據：作廢、改派（手機面板底部用）');
  eq(acts(base('advance', {}, { can: {} }), 'sign'), [], '沒有資格：不出按鈕');
  ok(cards.footHtml(base('advance', {}), 'all', esc).includes('apl-foot-all'), '全部單據的面板底部只在手機顯示（電腦用「⋯」）');
}

// ── 5. 表格列（全部單據） ──
{
  const row = (extra) => cards.tableRowHtml(base('advance', { desc: '買紙杯' }, extra), esc, fmt, { now: NOW, reason: '買紙杯', menu: true });
  const sg = row({});
  ok(text(sg).includes('APV-261222-901') && text(sg).includes('個人代墊') && sg.includes('買紙杯') && sg.includes('測試店員甲') && sg.includes('8,600') && sg.includes('data-act="menu"'), '表格列：單號、種類、事由、送件人、金額、⋯');
  ok(text(sg).includes('品牌總監／廚藝總監（測試乙）'), '表格列：現在在誰那裡＝卡在哪一關的人');
  ok(row({ updated_at: NOW - 60 * HOUR }).includes('等 2 天'), '表格列：簽核中超過兩天標「等 2 天」');
  ok(row({ status: 'rejected', step: null }).includes('tag-warn') && text(row({ status: 'rejected', step: null })).includes('退回'), '表格列：退回＝橘色標籤');
  ok(row({ status: 'voided', step: null }).includes('is-void') && text(row({ status: 'voided', step: null })).includes('已作廢'), '表格列：作廢整列灰');
  ok(row({ status: 'done', step: null }).includes('is-done') && text(row({ status: 'done', step: null })).includes('已完成'), '表格列：已完成用灰字');
  ok(text(row({ status: 'handling', step: null, type: 'advance' })).includes('財務部匯款') && text(row({ status: 'handling', step: null, type: 'purchase', handler_dept: 'purchase' })).includes('採購部承辦'), '表格列：承辦中寫哪個部門');
  ok(!cards.tableRowHtml(base('advance', {}), esc, fmt, { now: NOW, menu: false }).includes('data-act="menu"'), '沒有改派／作廢資格的列不放「⋯」');
}

// ── 6. 面板 ──
{
  const f = base('purchase', { items: [{ name: '乾辣椒', qty: 10, unit: '包', price: 250 }], vendor: 'V', purpose: '補備料', need_date: '2026-12-26' }, { amount: 2500, updated_at: NOW - 72 * HOUR });
  const data = { form: f, events: [{ at: NOW - 5 * HOUR, actor: { name: '測試店員甲' }, action: 'submit', note: '' }, { at: NOW - 2 * HOUR, actor: { name: '測試乙' }, action: 'reject', note: '重寫' }] };
  const h = cards.panelHtml(f, data, 'sign', esc, fmt, { now: NOW, reason: '補備料', nav: { i: 2, n: 3 } });
  ok(h.includes('2,500 元') && h.includes('補備料') && h.includes('APV-261222-901・請購') && h.includes('2 / 3') && h.includes('已等 3 天'), '面板：金額最大、事由、單號・種類、第幾張、已等天數');
  ok(h.includes('送件人') && h.includes('測試店員甲・測試光復店') && h.includes('data-role="detail-body"') && h.includes('簽核進度') && h.includes('處理紀錄') && h.includes('data-file="F1"'), '面板：送件資料、簽核進度、處理紀錄、附件縮圖（保留 detail-body）');
  ok(h.includes('data-act="approve"') && h.includes('data-role="panel-close"'), '面板：底部核准／退回、關閉鈕');
  ok(cards.panelHtml(f, null, 'sign', esc, fmt, { now: NOW }).includes('讀取中'), '面板：明細還沒回來先顯示讀取中（動作鈕已可用）');
  const rj = cards.panelHtml(base('advance', {}, { status: 'rejected', step: null }), { form: base('advance', {}), events: [{ at: 1, actor: { name: '測試乙' }, action: 'reject', note: '請補收據' }] }, 'mine', esc, fmt, { now: NOW });
  ok(rj.includes('退回原因：請補收據（測試乙）'), '面板：列表沒帶退回原因時用處理紀錄補');
  // 簽核進度：舊規則與新規則寫法都沿用 detailHtml
  const mx = base('advance', {}, { route: { matrix: { v: 1 }, steps: [{ role: 'adv_area', label: '區經理', status: 'done', candidates: [] }, { role: 'adv_ops', label: '營運總監', status: 'pending', candidates: [{ name: '測試丙' }] }] }, step: 1 });
  const sh = text(cards.stepsHtml({ form: mx, events: [] }, esc));
  ok(sh.includes('區經理：已簽') && sh.includes('營運總監：等 測試丙 簽') && !sh.includes('adv_'), '簽核進度：新規則每關白話、沒有 adv_ 代碼');
  ok(cards.stepsHtml({ form: f, events: [] }, esc).includes('品牌總監／廚藝總監（測試乙）'), '簽核進度：舊規則寫職稱（人名）');
}

// ── 7. 請求不變（原始碼層面：列表分頁打的 action 與 payload 跟改版前一樣） ──
{
  const src = (f) => fs.readFileSync(path.join(ROOT, 'modules/approvals', f), 'utf8');
  ok(/call\('approvals', 'apvMine', status \? \{ status \} : \{\}\)/.test(src('views/mine.js')), '我的單：讀 apvMine（沒選狀態＝{}，選了狀態＝{status}，跟改版前的狀態下拉一樣）');
  ok(/call\('approvals', 'apvTodo', \{\}\)/.test(src('views/sign.js')) && /call\('approvals', 'apvTodo', \{\}\)/.test(src('views/handle.js')), '待我簽／待我辦：讀 apvTodo {}');
  const all = src('views/all.js');
  ok(/apvList/.test(all) && /p\.month = q\.month/.test(all) && /p\.type = q\.type/.test(all) && /if \(status\) p\.status = status/.test(all), '全部單據：apvList 帶 month／type，選了狀態才多帶 status（同改版前）');
  ok(/apvExport', \{ month: q\.month \}/.test(all) && /toCsv\(rows, \(t\) => ctx\.fmt\.datetime\(t\)\)/.test(all), '匯出 CSV：action、payload、內容轉換都沒動');
  const actions = src('actions.js');
  let orig = actions;
  try { orig = execFileSync('git', ['show', '9a290c4:modules/approvals/actions.js'], { cwd: ROOT, encoding: 'utf8' }); } catch (e) { /* 沒有 git 歷史（例如打包後）：只驗字樣 */ }
  // 2026-12-29 離職提醒：只准多這三行（離職單登記成功後跳提示，不改任何送出的請求與確認步驟）；先逐字拿掉再比
  const LEAVE_ADDED = [
    "import { showLeaveChecklist } from '../staff-shared/leave-checklist.js';\n",
    '      // 跟同仁名單登記離職同一個提示（純提示，不等他關）\n',
    "      if (lv.registered && form.subject) showLeaveChecklist({ ctx, mod: 'approvals' }, { emp_no: form.subject.emp, name: form.subject.name, last_day: lv.last_day });\n"
  ];
  ok(LEAVE_ADDED.reduce((s, line) => s.replace(line, ''), actions) === orig && /apvDecide/.test(actions) && /apvHandle/.test(actions) && /apvWithdraw/.test(actions) && /apvReassign/.test(actions) && /apvVoid/.test(actions), 'actions.js：動作與確認步驟的程式沒有改（這一批不碰它）');
}

// ── 單位當月總表的畫面（數字是後端算好的，這裡只驗畫法） ──
{
  const { unitSummaryHtml } = await import('../modules/approvals/views/all.js');
  const t = (o) => ({ done_count: 1, done_amount: 1200, pending_count: 1, pending_amount: 40, no_amount: 0, ...o });
  const data = { month: '2026-12', total: t({}), units: [t({ unit: 'mzt-gf', unit_name: '新竹光復', brand_name: '墨竹亭', forms: [
    { id: 'APV-261201-001', type: 'advance', sender_name: '<img src=x>', amount: 1200, category: '設備維修', status: 'done', done_at: Date.UTC(2026, 11, 4, 16, 0) },
    { id: 'APV-261201-002', type: 'purchase', sender_name: '測試乙', amount: 40, status: 'handling', done_at: null, sender_unit_name: '麻的小辛辣・品牌辦公室' }
  ] })] };
  const shut = unitSummaryHtml(data, new Set(), esc, date);
  ok(text(shut).includes('墨竹亭・新竹光復') && text(shut).includes('全集團合計 1 1,200 1 40') && !shut.includes('apv-unitsum-item') && shut.includes('aria-expanded="false"'), '總表：單位帶品牌名、有合計列、預設收合', text(shut));
  const opened = unitSummaryHtml(data, new Set(['mzt-gf']), esc, date);
  const rows = [...opened.matchAll(/<tr data-role="apv-unitsum-item">([\s\S]*?)<\/tr>/g)].map((m) => [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => text(c[1])));
  eq(rows.map((r) => [r[2], r[4]]), [['1,200', ''], ['', '40']], '總表明細：已處理的金額放已處理欄、尚未處理的放尚未處理欄');
  ok(rows[0][0].includes('APV-261201-001') && rows[0][0].includes('設備維修・已完成・2026-12-05 處理') && rows[1][0].includes('請購・待承辦') && rows[1][0].includes('送件人：麻的小辛辣・品牌辦公室') && !rows[0][0].includes('送件人：') && !opened.includes('歸屬：'), '總表明細：單號、送件人、類別、狀態、處理日（台北日期）、送件人單位不同才註明', rows);
  // 品牌排序與不列 0 筆（2026-12-30 主管指示）：輸入照單位主檔 order 交錯
  const org = {
    brands: [['mzt', '墨竹亭'], ['mala', '麻的小辛辣'], ['yiwu', '一悟燒肉'], ['ck', '研發部'], ['dzy', '鼎兆元總部']].map(([code, name]) => ({ code, name })),
    units: [['mzt-js', 'store'], ['mala-gf', 'store'], ['yiwu-js', 'store'], ['dzy-hq', 'hq'], ['mala-hq', 'office'], ['mzt-lzl', 'store'], ['yiwu-hq', 'office'], ['mzt-hq', 'office']].map(([code, ladder]) => ({ code, ladder }))
  };
  const row = (unit, brand_name, unit_name, o) => t({ unit, brand_name, unit_name, forms: [], ...o });
  const none = { done_count: 0, done_amount: 0, pending_count: 0, pending_amount: 0 };
  const mixed = [
    row('x-old', '', '對不到品牌'),
    row('mzt-js', '墨竹亭', '新竹金山', { pending_count: 0 }),
    row('mala-gf', '麻的小辛辣', '新竹光復', { done_count: 0, done_amount: 0 }),
    row('yiwu-js', '一悟燒肉', '新竹金山', none),
    row('dzy-hq', '鼎兆元總部', '鼎兆元總部', { done_amount: 0, pending_amount: 0 }),
    row('mala-hq', '麻的小辛辣', '小辛辣品牌辦公室'),
    row('mzt-lzl', '墨竹亭', '台北六張犁'),
    row('yiwu-hq', '一悟燒肉', '一悟燒肉品牌辦公室', none),
    row('mzt-hq', '墨竹亭', '墨竹亭品牌辦公室')
  ];
  const names = (html) => [...html.matchAll(/<tr data-role="apv-unitsum-unit"><td>([\s\S]*?)<\/td>/g)].map((m) => text(m[1]).replace('▸ ', ''));
  const total = t({ done_count: 9, done_amount: 98765, pending_count: 8, pending_amount: 4321 });
  const sorted = unitSummaryHtml({ month: '2026-12', total, units: mixed }, new Set(), esc, date, org);
  eq(names(sorted), ['墨竹亭・墨竹亭品牌辦公室', '墨竹亭・新竹金山', '墨竹亭・台北六張犁', '麻的小辛辣・小辛辣品牌辦公室', '麻的小辛辣・新竹光復', '鼎兆元總部・鼎兆元總部', '對不到品牌'],
    '總表：同品牌相連、品牌照主檔順序、辦公室在前；兩種筆數都 0 不列、只有一種或金額 0 照列；對不到品牌排最後');
  ok(text(sorted).includes('全集團合計 9 98,765 8 4,321'), '總表：合計列照後端數字，不受排序與不列影響', text(sorted));
  const allZero = unitSummaryHtml({ month: '2026-12', total: t(none), units: [row('mzt-js', '墨竹亭', '新竹金山', none)] }, new Set(), esc, date, org);
  ok(text(allZero).includes('這個月沒有費用請款或請購的單') && !allZero.includes('<table') && !allZero.includes('全集團合計'), '總表：全部 0 筆只顯示空狀態', text(allZero));
  ok(!opened.includes('<img src=x'), '總表明細：姓名有轉義');
  ok(!shut.includes('apv-unitsum-warn') && unitSummaryHtml({ ...data, total: t({ no_amount: 2 }) }, new Set(), esc, date).includes('有 2 筆單沒有金額'), '總表：有單沒金額才出提醒');
  ok(text(unitSummaryHtml({ month: '2020-01', units: [], total: t({}) }, new Set(), esc, date)).includes('這個月沒有費用請款或請購的單'), '總表：整個月沒有單');
  ok(text(unitSummaryHtml({ ...data, units: [t({ unit: '', unit_name: '', brand_name: '', forms: data.units[0].forms })] }, new Set(), esc, date)).includes('▸ 未設單位'), '總表：單位代碼空白顯示「未設單位」');
  ok(text(shut).includes('總表只看月份，不受上方種類、狀態篩選與搜尋影響') && text(shut).includes('單位＝費用歸屬單位'), '總表：說明只看月份、依費用歸屬單位');
}

// ── 換月份時清單讀取失敗：舊月份的總表要清掉 ──
{
  const { mountAll } = await import('../modules/approvals/views/all.js');
  const nodes = new Map();
  const node = () => ({ innerHTML: '', textContent: '', value: '', hidden: false, style: {}, on: {}, classList: { toggle() {} },
    addEventListener(e, f) { this.on[e] = f; }, removeEventListener() {}, setAttribute() {}, getAttribute: () => null, removeAttribute() {},
    querySelector: (s) => pick(s), querySelectorAll: () => [] });
  const pick = (s) => { if (!nodes.has(s)) nodes.set(s, node()); return nodes.get(s); };
  let listOk = true;
  const sumUnit = (unit, brand_name) => ({ unit, unit_name: unit, brand_name, done_count: 1, done_amount: 1, pending_count: 0, pending_amount: 0, forms: [] });
  const api = { call: async (_m, action, p) => (action === 'apvList' ? (listOk ? { ok: true, data: { forms: [] } } : { ok: false, error: 'busy' })
    : action === 'orgOptions' ? { ok: true, data: { brands: [{ name: '甲牌' }, { name: '乙牌' }], units: [] } }
      : { ok: true, data: { month: p.month, units: [sumUnit('u-b', '乙牌'), sumUnit('u-a', '甲牌')], total: {} } }) };
  const unmount = mountAll(node(), { fmt, api, ui: { toast() {}, loading() {} }, nav() {} });
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const slot = () => pick('[data-role="apv-extra"]').innerHTML;
  const month = async (v) => { pick('#apv-all-month').value = v; pick('#apv-all-month').on.change(); await tick(); };
  await tick();
  await month('2026-11');
  pick('[data-role="apv-unitsum"]').on.click();
  await tick();
  ok(slot().includes('單位當月總表（2026-11）'), '總表：開起來讀到 11 月', slot());
  ok(slot().indexOf('甲牌・u-a') !== -1 && slot().indexOf('甲牌・u-a') < slot().indexOf('乙牌・u-b'), '總表：畫面有讀單位主檔的品牌順序來排', slot());
  listOk = false;
  await month('2026-10');
  eq(slot(), '', '換月份時清單讀取失敗：舊月份的總表清掉');
  listOk = true;
  await month('2026-10');
  ok(slot().includes('單位當月總表（2026-10）'), '總表：下一次讀得到就顯示新月份', slot());
  unmount();
}

if (globalThis.__mapping && process.env.APV_MAPPING) fs.writeFileSync(process.env.APV_MAPPING, globalThis.__mapping.join('\n') + '\n');
console.log(`\n通過 ${passed}／${passed + failed}`);
process.exit(failed ? 1 : 0);
