// node test/eng-calc2.test.mjs —— 工程部門第二～四批共用純函式（apps-script/platform/EngCalc2.gs；docs/eng/spec-batch2.md 第 4 節）
// 算例照規格 C1–C4（費用小計）、N1–N4（加月份）、S5（產生月份）、A7（平均四捨五入）逐條；另測邊界（月底、閏年、非法輸入）。
// ⚠ dzy 是公開 repo：全部假資料。
'use strict';

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'apps-script', 'platform');
let passed = 0, failed = 0;
const J = (x) => JSON.stringify(x);
function ok(cond, label, extra) {
  if (cond) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + J(extra) : '')); }
}
const eq = (got, want, label) => ok(J(got) === J(want), label, { got, want });

// EngCalc2 用到 EngCalc.gs 的 engIsDate_／engDays_（同一個後端，兩個檔都在）
const sb = { console };
vm.createContext(sb);
['EngCalc.gs', 'EngCalc2.gs'].forEach((f) => vm.runInContext(fs.readFileSync(path.join(DIR, f), 'utf8'), sb, { filename: f }));
const F = sb;

// ── engMonthOk_／engMonthEnd_ ──
eq(['2027-01', '2027-02', '2028-02', '2027-04', '2027-12'].map(F.engMonthEnd_), ['2027-01-31', '2027-02-28', '2028-02-29', '2027-04-30', '2027-12-31'], 'engMonthEnd_：大月、小月、平年二月、閏年二月');
eq(['2027-13', '2027-00', '2027-1', '27-01', '', null, undefined, 20270, '2027-01-01', '1999-12', '2101-01'].map(F.engMonthEnd_), Array(11).fill(null), 'engMonthEnd_：不合法的月份一律 null');
ok(F.engMonthOk_('2027-02') === true && F.engMonthOk_('2027-2') === false && F.engMonthOk_('abc') === false, 'engMonthOk_');
// 1900 年不是閏年、2000 年是閏年（Date.UTC 的年份 0～99 會被當成 1900+，用 2000 以上的年份不會踩到）
eq([F.engMonthEnd_('2000-02'), F.engMonthEnd_('2100-02')], ['2000-02-29', '2100-02-28'], 'engMonthEnd_：2000 是閏年、2100 不是');

// ── engAddMonths_（N1–N4）──
eq(F.engAddMonths_('2026-08-31', 6), '2027-02-28', 'N1 2026-08-31 加 6 個月 → 2027-02-28');
eq(F.engAddMonths_('2027-08-31', 6), '2028-02-29', 'N2 2027-08-31 加 6 個月 → 2028-02-29（閏年）');
eq(F.engAddMonths_('2028-02-29', 12), '2029-02-28', 'N3 2028-02-29 加 12 個月 → 2029-02-28');
eq([F.engAddMonths_('2027-01-31', 1), F.engAddMonths_('2026-11-30', 3), F.engAddMonths_('2027-03-31', 6)], ['2027-02-28', '2027-02-28', '2027-09-30'], 'N4 月底三例');
eq([F.engAddMonths_('2027-03-01', 6), F.engAddMonths_('2027-09-01', 6), F.engAddMonths_('2027-04-10', 6)], ['2027-09-01', '2028-03-01', '2027-10-10'], 'N5／N6 實際保養日加週期（提早 3/1、延後 4/10）');
eq([F.engAddMonths_('2027-03-15', 0), F.engAddMonths_('2027-03-15', 12), F.engAddMonths_('2027-03-15', 60)], ['2027-03-15', '2028-03-15', '2032-03-15'], '加 0、12、60 個月');
eq([F.engAddMonths_('2027-03-31', -1), F.engAddMonths_('2027-01-15', -1), F.engAddMonths_('2027-01-15', -13)], ['2027-02-28', '2026-12-15', '2025-12-15'], '負數＝往前（跨年、月底）');
eq([F.engAddMonths_('2027-12-31', 2), F.engAddMonths_('2027-11-15', 3)], ['2028-02-29', '2028-02-15'], '跨年');
eq([F.engAddMonths_('2027-02-30', 1), F.engAddMonths_('abc', 1), F.engAddMonths_('', 1), F.engAddMonths_(null, 1), F.engAddMonths_('2027-03-01', 1.5), F.engAddMonths_('2027-03-01', '6'), F.engAddMonths_('2027-03-01', NaN)], Array(7).fill(null), 'engAddMonths_：日期或月數不合法一律 null');

// ── engPrevMonth_（S5 與產生月份的邊界）──
eq([F.engPrevMonth_('2027-02-01'), F.engPrevMonth_('2027-01-15'), F.engPrevMonth_('2027-12-31'), F.engPrevMonth_('2028-03-31')], ['2027-01', '2026-12', '2027-11', '2028-02'], 'engPrevMonth_：二月 1 日→一月、一月→去年十二月');
eq([F.engPrevMonth_('2027-02-30'), F.engPrevMonth_('2027-02'), F.engPrevMonth_(''), F.engPrevMonth_(undefined)], Array(4).fill(null), 'engPrevMonth_：不是日期 → null');
// S5：今天 2/1 要產生 2 月 → 2 月 > 上個月（用字串比較就能判斷）
ok('2027-02' > F.engPrevMonth_('2027-02-01') && !('2027-01' > F.engPrevMonth_('2027-02-01')), 'S5 今天 2/1：2 月比「上個月」晚（bad_month）、1 月不晚');

// ── engRound1_（A7）──
eq([F.engRound1_((1 + 1 + 2) / 3), F.engRound1_((2 + 2 + 1) / 3), F.engRound1_((1 + 2) / 2)], [1.3, 1.7, 1.5], 'A7 平均 1,1,2→1.3；2,2,1→1.7；1,2→1.5');
eq([F.engRound1_((4 + 0 + 8) / 3), F.engRound1_(0), F.engRound1_(7)], [4, 0, 7], '平均 4.0（存成數字 4，畫面補 .0）、0、整數');
eq([F.engRound1_(1.25), F.engRound1_(1.05), F.engRound1_(2.35), F.engRound1_(0.05)], [1.3, 1.1, 2.4, 0.1], 'engRound1_：進位在浮點誤差邊界也要進（1.25、1.05、2.35、0.05）');
eq([F.engRound1_(NaN), F.engRound1_(Infinity), F.engRound1_('3'), F.engRound1_(null), F.engRound1_(undefined)], Array(5).fill(null), 'engRound1_：不是有限數字 → null');

// ── engQty100_（C1–C3）──
eq([2, 1.5, 0.33, 2.25, 9999.99, 0.01, 1.15, 4.35].map(F.engQty100_), [200, 150, 33, 225, 999999, 1, 115, 435], 'engQty100_：合法數量換成 ×100 整數（含 1.15、4.35 這種浮點會差一點的）');
eq([1.234, 0, -1, 10000, 10000.01, 0.001, '2', '1,5', '', null, undefined, NaN, Infinity, true, [2], {}].map(F.engQty100_), Array(16).fill(null), 'C3 engQty100_：三位小數、0、負數、超過上限、字串、NaN 等一律 null（bad_qty）');

// ── engLineAmount_（C1、C2）──
eq([F.engLineAmount_(F.engQty100_(2), 1500), F.engLineAmount_(F.engQty100_(1.5), 999)], [3000, 1499], 'C1 冷氣清洗 2×1,500＝3,000；管線 1.5×999＝1,498.5 進位 1,499');
eq(3000 + 1499, 4499, 'C1 合計 4,499');
eq([F.engLineAmount_(F.engQty100_(0.33), 100), F.engLineAmount_(F.engQty100_(2.25), 333)], [33, 749], 'C2 0.33×100＝33；2.25×333＝749.25 → 749');
eq([F.engLineAmount_(100, 0), F.engLineAmount_(1, 1), F.engLineAmount_(50, 1), F.engLineAmount_(49, 1)], [0, 0, 1, 0], '邊界：單價 0＝0；0.01×1＝0.01→0；0.5×1＝0.5→進位 1；0.49×1→0');
eq(F.engLineAmount_(999999, 9999999), 99999890000, '最大數量×最大單價（9,999.99 × 9,999,999）：整數運算不失真');
ok(999999 * 9999999 + 50 < Number.MAX_SAFE_INTEGER, '最大乘積在安全整數範圍內');
// 整數運算＝不靠浮點小數：1.005 元這類情況不存在（價格是整數、數量 ×100 整數）
eq([F.engLineAmount_(333, 3), F.engLineAmount_(167, 3)], [10, 5], '3.33×3＝9.99→10；1.67×3＝5.01→5');

console.log('\n通過 ' + passed + ' / 失敗 ' + failed + '（共 ' + (passed + failed) + '）');
process.exit(failed ? 1 : 0);
