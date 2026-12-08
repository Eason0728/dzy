/**
 * 損益「年＋月」月份選擇器（modules/pnl/views/month-picker.js）純函式＋HTML：
 * 可選範圍要跟原本的長下拉（monthList 24 個月＋目前值）完全一致。
 */
import assert from 'node:assert/strict';
import { monthList } from '../modules/pnl/views/common.js';
import { shiftYm, pickerRange, allowedYm, pickerYears, pickerMonths, monthForYear, monthPickerHtml } from '../modules/pnl/views/month-picker.js';

let n = 0;
const t = (name, fn) => { fn(); n++; console.log('PASS ' + name); };
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// 範圍內所有可選的 YYYY-MM（跑遍年選單×月選單）
const selectable = (r) => pickerYears(r).flatMap((y) => pickerMonths(y, r).filter((x) => x.ok).map((x) => y + '-' + String(x.m).padStart(2, '0')));

t('shiftYm 跨年', () => {
  assert.equal(shiftYm('2026-01', -1), '2025-12');
  assert.equal(shiftYm('2026-12', -23), '2025-01');
  assert.equal(shiftYm('2026-12', 1), '2027-01');
  assert.equal(shiftYm('2026-03', -15), '2024-12');
});

t('可選月份 ＝ 原本 monthList(本月, 24)（涵蓋 2025-01～2026-12、12 月與 1 月本月）', () => {
  for (const cur of ['2026-12', '2026-01', '2026-06', '2027-03']) {
    const r = pickerRange({ max: cur });
    assert.deepEqual(selectable(r).sort(), monthList(cur, 24).slice().sort(), cur);
  }
  const r = pickerRange({ max: '2026-12' });
  assert.deepEqual(pickerYears(r), [2026, 2025]);
  assert.equal(pickerMonths(2026, r).every((x) => x.ok), true);
});

t('範圍外的月份不可選（未來月份、24 個月以前）', () => {
  const r = pickerRange({ max: '2026-11' });
  assert.equal(allowedYm('2026-12', r), false);
  assert.equal(allowedYm('2026-11', r), true);
  assert.equal(allowedYm('2024-11', r), false);   // 24 個月＝2024-12～2026-11
  assert.equal(allowedYm('2024-12', r), true);
  assert.deepEqual(pickerMonths(2026, r).filter((x) => !x.ok).map((x) => x.m), [12]);
  assert.deepEqual(pickerMonths(2024, r).filter((x) => x.ok).map((x) => x.m), [12]);
  assert.deepEqual(pickerMonths(2023, r).filter((x) => x.ok).map((x) => x.m), []);
  assert.deepEqual(pickerMonths(2025, r).filter((x) => x.ok).map((x) => x.m), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
});

t('目前值不在範圍（網址帶來的）：照原本也列出，其餘仍不可選', () => {
  const r = pickerRange({ max: '2026-12', extra: '2023-05' });
  assert.deepEqual(pickerYears(r), [2026, 2025, 2023]);
  assert.deepEqual(pickerMonths(2023, r).filter((x) => x.ok).map((x) => x.m), [5]);
  assert.equal(allowedYm('2023-06', r), false);
  assert.equal(selectable(r).length, 25);
});

t('換年：月份可選就沿用，不可選改成該年最後一個可選月份', () => {
  const r = pickerRange({ max: '2026-11' });
  assert.equal(monthForYear(2025, '12', r), '2025-12');
  assert.equal(monthForYear(2026, '12', r), '2026-11');   // 12 月在 2026 還沒到
  assert.equal(monthForYear(2026, '05', r), '2026-05');
  assert.equal(monthForYear(2024, '05', r), '2024-12');    // 2024 年只有 12 月可選
  assert.equal(monthForYear(2023, '05', r), '');           // 2023 年完全沒有可選月份
  const r2 = pickerRange({ max: '2026-12' });
  assert.equal(monthForYear(2025, '12', r2), '2025-12');
  assert.equal(monthForYear(2025, '01', r2), '2025-01');
  const r3 = pickerRange({ max: '2026-03', min: '2020-01' });
  assert.equal(monthForYear(2026, '09', r3), '2026-03');
  assert.equal(monthForYear(2020, '09', r3), '2020-09');
  assert.equal(monthForYear(2019, '09', r3), '');
});

t('設定頁建立草稿／拉取：下限 2020-01、上限＝本月（原 type=month 只有 max）', () => {
  const r = pickerRange({ max: '2026-12', min: '2020-01' });
  assert.deepEqual(pickerYears(r), [2026, 2025, 2024, 2023, 2022, 2021, 2020]);
  assert.equal(allowedYm('2027-01', r), false);
  assert.equal(allowedYm('2020-01', r), true);
});

t('HTML：年／月下拉不可被壓到比內容窄（min-width 不是 0，要 max-content 保底），否則「2026 年」被截成「2026 ⌄」', () => {
  const h = monthPickerHtml(esc, { value: '2026-11', max: '2026-11' });
  const styles = [...h.matchAll(/<select[^>]*style="([^"]*)"/g)].map((m) => m[1]);
  assert.equal(styles.length, 2);
  for (const st of styles) {
    assert.ok(!/min-width:\s*0(?![\d.])/.test(st), '不可 min-width:0：' + st);
    assert.match(st, /min-width:max-content/);
  }
});

t('HTML：隱藏欄位帶原 data-role／data-f／值，年月兩個 select 沿用 .input，月份 disabled 標在選項上', () => {
  const h = monthPickerHtml(esc, { id: 'x-month', f: 'finMonth', role: 'pnl-fin-month', value: '2026-11', max: '2026-11' });
  assert.match(h, /<input type="hidden" data-role="pnl-fin-month" data-f="finMonth" value="2026-11">/);
  assert.match(h, /<select class="input" id="x-month" data-mp="y"/);
  assert.match(h, /<select class="input" data-mp="m"/);
  assert.match(h, /<option value="2026" selected>2026 年<\/option><option value="2025">2025 年<\/option>/);
  assert.match(h, /<option value="11" selected>11 月<\/option><option value="12" disabled>12 月<\/option>/);
  const bare = monthPickerHtml(esc, { value: '2026-11', max: '2026-12', cls: '' });
  assert.ok(!/class="input"/.test(bare));
  assert.match(bare, /data-role="pnl-month"/);
});

t('HTML：值缺漏或不合法 → 取上限；值是跳脫字元也安全', () => {
  assert.match(monthPickerHtml(esc, { value: '', max: '2026-12' }), /value="2026-12"/);
  assert.match(monthPickerHtml(esc, { value: '2026-13', max: '2026-12' }), /value="2026-12"/);
  assert.ok(!monthPickerHtml(esc, { value: '"><script>', max: '2026-12' }).includes('<script>'));
});

console.log('pnl-month-picker 全部通過（' + n + ' 組）');
