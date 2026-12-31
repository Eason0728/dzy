// 單位選單共用順序（2026-12-31 Eason）：前後端同一份、同品牌由北到南、排序不丟單位不改原陣列
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { UNIT_ORDER, unitRank, sortUnits } from '../modules/staff-shared/unit-order.js';

const WANT = ['dzy-hq', 'mzt-hq', 'mala-hq', 'yiwu-hq', 'ck', 'mzt-rg', 'mzt-xtg', 'mzt-lzl', 'mzt-gf', 'mzt-js', 'mzt-wx', 'mzt-mc', 'mala-gf', 'mala-mc', 'mala-nc', 'yiwu-wx', 'yiwu-js'];
assert.deepEqual(UNIT_ORDER.map((r) => r[0]), WANT, '順序改了：Staff.gs STF_UNIT_ORDER、mala-store-ops/web/js/unit-order.js、payroll.html、report.html、貨單 unit-order.js 要一起改');
const gs = fs.readFileSync('apps-script/platform/Staff.gs', 'utf8');
assert.deepEqual(vm.runInNewContext(`JSON.stringify(${/var STF_UNIT_ORDER = (\[[^\]]+\]);/.exec(gs)[1]})`), JSON.stringify(WANT), 'Staff.gs 與前端不同步');
// 各系統的代碼都對得到（墨竹亭瑞光、文心、美村、金山、兩家光復）
[['MZTRG', 'mztrg', 'st-05', 'S26', 'M06', 'mzt-rg'], ['MZTWX', 'st-03', 'S25', 'M05'], ['MZTMC', 'st-02', 'S24', 'M07'], ['MZTJS', 'MZTZS', 'S21', 'M01', '新竹金山', '墨竹亭・新竹金山'],
  ['mzt-gf', 'MZTGF', 'S22', 'M02'], ['mala-gf', 'MDGF', 'SSLGF', 'sxl-gf', 'S01', '麻的小辛辣新竹光復', '小辛辣・新竹光復'], ['ck', 'CF', 'S11', '中央廚房'], ['dzy-hq', 'HQ', 'S10']]
  .forEach((g) => assert.equal(new Set(g.map(unitRank)).size, 1, g.join()));
const src = [{ c: 'NEW1' }, { c: 'mala-gf' }, { c: '' }, { c: 'mzt-gf' }, { c: 'ALL' }, { c: 'dzy-hq' }, { c: 'NEW2' }];
const before = JSON.stringify(src);
assert.deepEqual(sortUnits(src, (x) => x.c).map((x) => x.c), ['ALL', 'dzy-hq', 'mzt-gf', 'mala-gf', 'NEW1', '', 'NEW2'], '不認得的排最後、照原順序、一個都不能少');
assert.equal(JSON.stringify(src), before, '不改原陣列');
assert.deepEqual(sortUnits(undefined), []);
console.log('unit-order 全部通過');
