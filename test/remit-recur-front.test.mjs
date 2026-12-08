// node test/remit-recur-front.test.mjs —— 匯款清單：例行款＋手動新增匯款的前端純函式（2026-12-08，docs/remit/progress.md）
'use strict';

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { payDateOf, ruleAmountText, periodText, checkRule, checkManual, flatRow, toCsv, errText, totalOf, KIND_TAG, LOG_ZH, pnlLineHtml } from '../modules/remit/lib.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let passed = 0, failed = 0;
function ok(c, label, extra) { if (c) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); } }

// 付款日：小月月底（與後端 apvRecurPayDate_ 同規則）
ok(['2027-02', '2028-02', '2027-04', '2026-12'].map((m) => payDateOf(m, 31)).join() === '2027-02-28,2028-02-29,2027-04-30,2026-12-31', 'payDateOf：31 號遇小月排月底、閏年 2/29');
ok(payDateOf('2026-12', 5) === '2026-12-05' && payDateOf('bad', 5) === '', 'payDateOf：一般日子補零、月份壞掉回空');
const gs = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'platform', 'Approvals.gs'), 'utf8');
ok(gs.indexOf('var d = Math.min(Number(day) || 1, apvLastDay_(ym));') !== -1, '後端付款日規則同一句（取該月最後一天與設定日較小者）');

ok(ruleAmountText({ amount_mode: 'monthly', amount: null }) === '每月填' && ruleAmountText({ amount_mode: 'fixed', amount: 85000 }) === '85,000', 'ruleAmountText：每月填／千分位');
ok(periodText({ start_month: '2026-01', end_month: '2028-12' }) === '2026/01 – 2028/12' && periodText({ start_month: '2026-12', end_month: '' }) === '2026/12 起', 'periodText：有結束／不結束');

const R = { vendor_id: 'V0001', unit: 'mala-gf', category: 'other', amount_mode: 'fixed', amount: '85000', pay_day: 5, start_month: '2026-12', end_month: '', desc: '店面租金' };
ok(checkRule(R) === '' && checkRule({ ...R, amount_mode: 'monthly', amount: '' }) === '', '例行款表單：固定、每月填都合法');
ok(['vendor_id', 'unit', 'category'].every((k) => checkRule({ ...R, [k]: '' }) !== ''), '例行款表單：對象、單位、科目必填');
ok(checkRule({ ...R, amount: '0' }) !== '' && checkRule({ ...R, amount: '12.5' }) !== '' && checkRule({ ...R, amount_mode: '' }) !== '', '例行款表單：固定金額要正整數、要選金額方式');
ok(checkRule({ ...R, pay_day: 0 }) !== '' && checkRule({ ...R, pay_day: 32 }) !== '' && checkRule({ ...R, pay_day: 31 }) === '', '例行款表單：每月 1～31 號');
ok(checkRule({ ...R, end_month: '2026-11' }) !== '' && checkRule({ ...R, end_month: '2026-12' }) === '' && checkRule({ ...R, start_month: '' }) !== '', '例行款表單：結束不能早於開始、開始必填');
ok(checkRule({ ...R, desc: 'x'.repeat(41) }) !== '' && checkRule({ ...R, desc: ' ' }) !== '', '例行款表單：說明 1～40 字');
const M = { vendor_id: 'V0002', unit: 'mala-gf', category: 'misc', amount: '3500', pay_date: '2026-12-12', desc: '臨時清運費' };
ok(checkManual(M) === '' && checkManual({ ...M, amount: '' }) !== '' && checkManual({ ...M, pay_date: '' }) !== '' && checkManual({ ...M, desc: '' }) !== '' && checkManual({ ...M, vendor_id: '' }) !== '', '手動新增表單：金額、付款日、說明、對象必填');

// 匯出、合計、錯誤訊息
const pend = { id: 'RC0001@2026-12', date: '2026-12-10', type_name: '例行款', unit_name: '央廚', payee: '電力', desc: '12 月電費', category: '其他', amount: null, need_amount: true, state: 'pending', self_pay: false, bank: { bank_code: '004', bank_name: '臺銀', branch: '', acct_name: '電力', acct_no: '0123' } };
ok(flatRow(pend).amount === '待填金額' && flatRow({ ...pend, need_amount: false, amount: 900 }).amount === 900, '匯出：待填金額那格寫「待填金額」');
ok(/例行款/.test(toCsv([pend])) && /待填金額/.test(toCsv([pend])), '匯出 CSV 帶例行款、待填金額');
ok(totalOf([pend, { amount: 100 }]) === 100, '合計：待填金額算 0');
ok(errText({ ok: false, error: 'need_amount' }) === '這筆要先填金額，才能標記已匯款', 'errText：need_amount');
ok(KIND_TAG.recur === '例行' && KIND_TAG.manual === '手動' && LOG_ZH.skip === '本月跳過' && LOG_ZH.recur_disable === '停用', '標籤、紀錄中文');

// 畫面檔：語法正確、例行款分頁接上、新增按鈕只看後端 can_add
const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'modules', 'remit', f), 'utf8');
ok(/recur: mountRecur/.test(read('index.js')), 'index.js 接上例行款分頁');
ok(/data && data\.can_add \?/.test(read('views/list.js')) && /data\.can_add \?/.test(read('views/recur.js')), '「新增」按鈕只在後端說 can_add 時出現');
ok(/r\.can_manage/.test(read('views/list.js')) && /r\.can_manage/.test(read('views/recur.js')), '修改／跳過／刪除按鈕看 can_manage');

// 損益狀況那行（2026-12-08 自動讓位）：字由後端給、照原樣顯示；沒進損益的標紅；沒有字就不出現
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const t1 = '已入損益：新竹光復 12 月店舖租金 85,000（取代每月固定 85,000）';
ok(pnlLineHtml({ pnl_text: t1, pnl_state: 'done' }, esc).includes(t1) && !pnlLineHtml({ pnl_text: t1, pnl_state: 'done' }, esc).includes('remit-pnl-bad'), '損益行：已入損益原句、不標紅');
ok(pnlLineHtml({ pnl_text: '沒有入損益：11 月損益已定稿，請會計決定要不要記到本月', pnl_state: 'finalized' }, esc).includes('remit-pnl-bad') && pnlLineHtml({ pnl_text: 'x', pnl_state: 'failed' }, esc).includes('remit-pnl-bad'), '損益行：已定稿、送不進去標紅');
ok(pnlLineHtml({ state: 'paid' }, esc) === '' && pnlLineHtml({ pnl_text: '<b>', pnl_state: 'wait' }, esc).includes('&lt;b&gt;'), '損益行：沒有字不出現；有跳脫');
ok((read('views/list.js').match(/pnlLineHtml\(r, esc\)/g) || []).length === 2 && /by_name\)}<\/div>` : ''}\$\{pnlLineHtml\(r, esc\)}/.test(read('views/list.js')) && !/pnl_conflict|ACC_CONFLICT/.test(read('views/list.js') + read('lib.js')), '清單已匯款列與明細接損益行；舊的「未入損益」代碼提醒已拿掉');
ok(/data-role="pnl-rule"/.test(read('views/recur.js')) && /data-role="month-text"/.test(read('views/recur.js')), '例行款分頁每列兩行：推損益、本月');

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
