// node test/remit-small-1223.test.mjs —— 匯款清單四個小修（2026-12-23，只改畫面）：待填金額加註、沒有付款日說明、來源欄不隱藏、搜尋後匯出提示。⚠ 全部是假資料。
'use strict';

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { segmentRows, remitKpis, needAmountN, needAmountNote, totalOf, toCsv } from '../modules/remit/lib.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const read = (p) => strip(fs.readFileSync(path.join(ROOT, p), 'utf8'));
let passed = 0, failed = 0;
const ok = (c, label, extra) => { if (c) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); } };

const TODAY = '2026-12-23';
const r = (id, type, date, amount, extra) => Object.assign({ id, type, date, amount, state: 'pending', unit: 'u1' }, extra || {});
const ROWS = [
  r('A1', 'unitpay', '2026-12-20', 6800),
  r('B1', 'recur', '2026-12-24', null, { extra: true, need_amount: true }),
  r('B2', 'recur', '2026-12-25', null, { extra: true, need_amount: true }),
  r('B3', 'unitpay', '2026-12-26', 4200),
  r('D1', 'advance', '2026-12-18', 560),
  r('P1', 'unitpay', '2026-12-05', 7777, { state: 'paid' })
];

// 1. 待填金額：合計算法不變（算 0 元），多出「含 N 筆待填金額」的筆數
ok(needAmountN(ROWS) === 2 && needAmountN([]) === 0 && needAmountN(null) === 0, 'needAmountN：數待填金額的列（空、null 都是 0）');
ok(needAmountNote(2) === '含 2 筆待填金額' && needAmountNote(0) === '' && needAmountNote(1) === '含 1 筆待填金額', 'needAmountNote：N＝0 不顯示');
const segs = segmentRows(ROWS, TODAY);
const seg = (k) => segs.find((s) => s.key === k);
ok(seg('week').nAmt === 2 && seg('week').n === 3 && seg('week').total === 4200, '每段小計：本週 3 筆、合計 4,200（待填金額算 0）、含 2 筆待填金額', seg('week'));
ok(seg('overdue').nAmt === 0 && seg('nodate').nAmt === 0 && seg('paid').nAmt === 0, '沒有待填金額的段 nAmt＝0（畫面不顯示）');
ok(segs.reduce((t, s) => t + s.total, 0) === totalOf(ROWS) && segs.reduce((n, s) => n + s.n, 0) === ROWS.length, '加註不影響合計與筆數：各段相加＝原本');
const k = remitKpis(ROWS, TODAY);
ok(k.pending.nAmt === 2 && k.week.nAmt === 2 && k.overdue.nAmt === 0 && k.paid.nAmt === 0, '摘要四格：待出帳、本週各含 2 筆待填金額；已過付款日、已匯款 0 筆');
ok(k.pending.n === 5 && k.pending.total === 6800 + 4200 + 560 && k.week.total === 4200, '摘要四格的筆數與合計跟以前一樣', k);
// 匯出內容不變：待填金額照舊寫「待填金額」，不受加註影響
ok(/待填金額/.test(toCsv([ROWS[1]])), 'CSV：待填金額列仍寫「待填金額」');

// 畫面原始碼（改版守門）
const list = read('modules/remit/views/list.js');
const style = read('modules/remit/style.js');
ok(/data-role="seg-amt-pending"/.test(list) && /data-role="amt-pending"/.test(list) && /needAmountNote\(seg\.nAmt\)/.test(list) && /needAmountNote\(c\.nAmt\)/.test(list), '摘要格與段落標題都用 needAmountNote 加註');
// 2. 沒有付款日那一段才有說明
ok(/seg\.key === 'nodate' \? `<span class="rmx-sgh" data-role="seg-hint">/.test(list) && /個人代墊、差旅沒有付款日，固定排在這裡/.test(list), '「沒有付款日」段標題旁有說明（只在 nodate 段）');
// 3. 861–1100 不再隱藏來源欄
const m1100 = /@media \(max-width:1100px\)\{([\s\S]*?)\n\}/.exec(style);
ok(m1100 && !/c-src\{display:none\}/.test(m1100[1]) && /c-src/.test(m1100[1]), '≤1100px：不再隱藏來源欄（改成可折行）');
ok(/td\.c-src \.rmx-srct\{[^}]*-webkit-line-clamp:2[^}]*overflow:hidden/.test(style) && /<span class="rmx-srct" title="\$\{esc\(r\.type_name\)\}">/.test(list), '來源欄最多兩行、太長截掉並有 title');
ok(!/\.rmx-tbl \.c-src\{display:none\}/.test(style), '整份樣式沒有任何地方隱藏 .c-src（手機版由列版面自己收）');
// 4. 搜尋後匯出提示
ok(/if \(q\.trim\(\)\) ctx\.ui\.toast\(`只匯出目前搜尋到的 \$\{rows\.length\} 筆/.test(list), '搜尋框有字時匯出會提示「只匯出目前搜尋到的 N 筆」，沒字不提示');
const exp = list.slice(list.indexOf('function onExport'));
ok(exp.indexOf('toast(`只匯出') < exp.indexOf('new Blob([toCsv(rows)]') && /new Blob\(\[toCsv\(rows\)\]/.test(exp), '匯出內容仍是 toCsv(rows)（rows＝畫面上的列），沒改');

console.log(`\n${passed} 項通過、${failed} 項失敗`);
process.exit(failed ? 1 : 0);
