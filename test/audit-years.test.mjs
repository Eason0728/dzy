// 稽核兩模組總覽的年份下拉：資料裡的年份＋今年（台北時間），新的在前（2026-12-23）
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import * as Ops from '../modules/audit-ops/views/fill-submit.js';
import * as Stock from '../modules/audit-stock/views/fill-submit.js';

const Format = createRequire(import.meta.url)('../modules/audit-shared/format.js');
const rec = (month) => ({ store: 'test-a', month });
// 與 overview.js 同一個算法：今年＝currentMonth（台北）的前 4 碼
const yearsAt = (now, records, mod = Ops) => Format.auditYears(records, mod.currentMonth(now).slice(0, 4));

// ① 今年 2026、資料只有 2026 → ['2026']（與改之前相同）
assert.deepEqual(yearsAt(new Date('2026-12-23T02:00:00Z'), [rec('2026-03'), rec('2026-11')]), ['2026']);
// ② 今年 2027、資料只有 2026 → 新的在前
assert.deepEqual(yearsAt(new Date('2027-02-10T02:00:00Z'), [rec('2026-03'), rec('2026-12')]), ['2027', '2026']);
// ③ 沒有資料（空陣列、null、undefined）→ 只有今年
assert.deepEqual(yearsAt(new Date('2026-12-23T02:00:00Z'), []), ['2026']);
assert.deepEqual(yearsAt(new Date('2027-05-01T02:00:00Z'), null), ['2027']);
assert.deepEqual(yearsAt(new Date('2027-05-01T02:00:00Z'), undefined), ['2027']);
// ④ 台北 2027-01-01 00:30（UTC 還是 2026-12-31 16:30）→ 含 2027；兩個模組都一樣
const ny = new Date('2026-12-31T16:30:00Z');
assert.equal(ny.getUTCFullYear(), 2026, '前提：此刻 UTC 還在 2026');
assert.deepEqual(yearsAt(ny, [rec('2026-12')]), ['2027', '2026']);
assert.deepEqual(yearsAt(ny, [rec('2026-12')], Stock), ['2027', '2026']);
// 台北 2026-12-31 23:59（UTC 15:59）還是 2026
assert.deepEqual(yearsAt(new Date('2026-12-31T15:59:00Z'), [rec('2026-12')]), ['2026']);
// 其他：重複只出現一次、亂序資料降冪、資料有未來年份也列出、壞資料略過
assert.deepEqual(Format.auditYears([rec('2026-01'), rec('2028-02'), rec('2026-07'), rec('2027-05')], '2027'), ['2028', '2027', '2026']);
assert.deepEqual(Format.auditYears([{ store: 'x' }, null, { month: '' }, rec('2026-08')], '2026'), ['2026']);
assert.deepEqual(Format.auditYears([rec('2026-08')], ''), ['2026']);
// 寫死的 ['2026'] 不能再回來
import fs from 'node:fs';
for (const f of ['modules/audit-ops/views/overview.js', 'modules/audit-stock/views/overview.js']) {
  const src = fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
  assert.ok(!/YEARS\s*=\s*\[/.test(src), f + ' 不能再寫死年份陣列');
  assert.ok(/Format\.auditYears\(/.test(src), f + ' 要用 Format.auditYears');
  assert.ok(/shell\.setYears\(/.test(src), f + ' 資料載入後要更新年份選項');
}
console.log('PASS: 稽核總覽年份下拉 12 項（資料年份＋今年台北、降冪不重複）');
