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
