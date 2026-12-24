// 稽核兩模組的可選年份（2026-12-23）：2026 起到今年（台北時間），不再寫死 2026
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { auditYears, defaultYear, isAuditYear, auditMonthList, clampMonth, taipeiYear } from '../modules/audit-shared/years.js';

// 2026-12-31 23:59 台北（＝UTC 15:59）→ 只有 2026
const eve = new Date('2026-12-31T15:59:00Z');
assert.deepEqual(auditYears(eve), ['2026']);
assert.equal(defaultYear(eve), '2026');
// 2027-01-01 00:00 台北（＝UTC 2026-12-31 16:00）→ 2026、2027，預設 2027
const ny = new Date('2026-12-31T16:00:00Z');
assert.equal(ny.getUTCFullYear(), 2026, '前提：此刻 UTC 還在 2026');
assert.equal(taipeiYear(ny), 2027);
assert.deepEqual(auditYears(ny), ['2026', '2027']);
assert.equal(defaultYear(ny), '2027');
// 2028 年 → 三年
const y28 = new Date('2028-06-15T04:00:00Z');
assert.deepEqual(auditYears(y28), ['2026', '2027', '2028']);
assert.equal(defaultYear(y28), '2028');
// 今天（2026-12-23）＝只有 2026（行為不變）
const today = new Date('2026-12-23T02:00:00Z');
assert.deepEqual(auditYears(today), ['2026']);
assert.equal(auditMonthList(today).length, 12);
assert.equal(auditMonthList(today)[0], '2026-01');
assert.equal(auditMonthList(today)[11], '2026-12');
// 時鐘錯亂（早於 2026）→ 至少 2026
assert.deepEqual(auditYears(new Date('2024-01-01T00:00:00Z')), ['2026']);
// 月份清單跨年：24 個月、由舊到新
const ml = auditMonthList(ny);
assert.equal(ml.length, 24);
assert.equal(ml[12], '2027-01');
assert.equal(ml[23], '2027-12');
// isAuditYear／clampMonth
assert.equal(isAuditYear('2027', ny), true);
assert.equal(isAuditYear(2027, today), false);
assert.equal(isAuditYear('2025', ny), false);
assert.equal(clampMonth('2027-01', ny), '2027-01');
assert.equal(clampMonth('2027-01', today), '2026-01');
assert.equal(clampMonth('', today), '2026-01');

// 兩個模組的總覽／填寫頁都要用共用函式，不能再寫死年份
for (const f of ['modules/audit-stock/views/overview.js', 'modules/audit-ops/views/overview.js', 'modules/audit-stock/views/fill.js', 'modules/audit-ops/views/fill.js', 'modules/audit-stock/index.js']) {
  const src = fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
  assert.ok(/audit-shared\/years\.js/.test(src), f + ' 要 import audit-shared/years.js');
  assert.ok(!/(const|let)\s+YEARS?\s*=\s*['\[]/.test(src), f + ' 不能再寫死 YEAR／YEARS');
}
console.log('PASS: 稽核可選年份（跨年、台北時間、月份清單）');

// 草稿一覽標籤帶年份（2026-12-24）：跨年同月份要分得出來
{
  const { yearMonthLabel } = await import('../modules/audit-shared/years.js');
  assert.equal(yearMonthLabel('2026-06'), '2026 年 6 月');
  assert.equal(yearMonthLabel('2027-06'), '2027 年 6 月');
  assert.equal(yearMonthLabel('2027-12'), '2027 年 12 月');
  assert.notEqual(yearMonthLabel('2026-06'), yearMonthLabel('2027-06'));
  assert.equal(yearMonthLabel(''), '');
  assert.equal(yearMonthLabel('abc'), 'abc');
}

// 報告頁年份下拉（2026-12-24）：年份選項、預設年份、換年後的月份
{
  const { monthYear, pickReportYear, monthsOfYear, monthAfterYearChange, defaultMonthOfYear } = await import('../modules/audit-shared/years.js');
  const t26 = new Date('2026-12-24T02:00:00Z');   // 今年只有 2026
  const t27 = new Date('2027-03-10T04:00:00Z');   // 2026、2027
  // 選項：只有一年也有選項
  assert.deepEqual(auditYears(t26), ['2026']);
  assert.deepEqual(auditYears(t27), ['2026', '2027']);
  // monthYear：只認可選年份內的 YYYY-MM
  assert.equal(monthYear('2026-08', t27), '2026');
  assert.equal(monthYear('2027-08', t26), '', '今年還沒到 2027 → 不可選');
  assert.equal(monthYear('2025-12', t27), '');
  assert.equal(monthYear('', t27), '');
  assert.equal(monthYear(undefined, t27), '');
  assert.equal(monthYear('2026-8', t27), '', '格式不對');
  // 預設年份：網址月份 → 記住的月份 → 有資料的最新年 → 今年
  assert.equal(pickReportYear({ paramMonth: '2026-05', carriedMonth: '2027-01' }, t27), '2026');
  assert.equal(pickReportYear({ carriedMonth: '2026-11' }, t27), '2026');
  assert.equal(pickReportYear({ dataMonths: ['2026-03', '2027-02', '2026-12'] }, t27), '2027', '沒網址月份、沒記住的月份 → 今年（資料月份不參與）');
  assert.equal(pickReportYear({ dataMonths: ['2026-03'] }, t27), '2027', '資料只有舊年 → 仍是今年（2026-12-25 改：不退回舊年一月；要看舊的切年份下拉）');
  assert.equal(pickReportYear({ dataMonths: [] }, t27), '2027', '都沒有 → defaultYear()');
  assert.equal(pickReportYear({}, t26), '2026');
  assert.equal(pickReportYear(undefined, t26), '2026');
  assert.equal(pickReportYear({ paramMonth: '2027-01', dataMonths: ['2026-03'] }, t26), '2026', '網址年份不可選 → 往下一順位');
  assert.equal(pickReportYear({ dataMonths: ['2025-05', '2099-01'] }, t27), '2027', '範圍外的資料月份不算');
  // 月份清單
  assert.equal(monthsOfYear('2027').length, 12);
  assert.equal(monthsOfYear(2027)[0], '2027-01');
  assert.equal(monthsOfYear('2027')[11], '2027-12');
  // 換年後的月份：沿用同一個月
  assert.equal(monthAfterYearChange('2026-08', '2027', t27), '2027-08');
  assert.equal(monthAfterYearChange('2027-12', '2026', t27), '2026-12');
  assert.equal(monthAfterYearChange('2026-01', '2026', t27), '2026-01');
  assert.equal(monthAfterYearChange('', '2027', t27), '2027-01', '沒有月份 → 一月');
  assert.equal(monthAfterYearChange('2026-13', '2027', t27), '2027-01', '月份不合法 → 一月');
  assert.equal(monthAfterYearChange('2026-08', '2030', t27), '2026-01', '年份不可選 → clampMonth 退回第一年一月');
  // 沒指定月份的預設月：看的是當月所在年 → 當月，否則該年一月
  assert.equal(defaultMonthOfYear('2027', '2027-03'), '2027-03');
  assert.equal(defaultMonthOfYear('2026', '2027-03'), '2026-01');
  // 兩個報告頁都要用共用函式、年份下拉 id 與 aria-label 不能掉
  const fs2 = await import('node:fs');
  for (const [f, id] of [['modules/audit-stock/views/report.js', 'report-year-select'], ['modules/audit-ops/views/report.js', 'opsreport-year']]) {
    const src = fs2.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
    assert.ok(/audit-shared\/years\.js/.test(src), f + ' 要 import audit-shared/years.js');
    assert.ok(src.includes("'" + id + "'") && src.includes("'aria-label': '年份'"), f + ' 要有年份下拉 id 與 aria-label');
  }
  console.log('PASS: 報告頁年份下拉（選項、預設年份、換年後的月份）');
}
