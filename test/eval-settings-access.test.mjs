// node test/eval-settings-access.test.mjs —— 績效評核題目設定：後端 access → 畫面權限（2026-12-25 鎖品牌）
// 舊後端沒有 access＝照舊全部可改；有 access 時只認 true、品牌只認四個題庫品牌（往關的方向）。
'use strict';

import assert from 'node:assert/strict';
import { settingsAccess } from '../modules/eval/views/settings.js';

let n = 0;
function t(name, fn) { fn(); n++; console.log('PASS: ' + name); }

t('舊後端（沒有 access）→ 四品牌全部可改', () => {
  for (const a of [undefined, null, {}, { brands: 'mzt' }]) {
    const r = settingsAccess(a);
    assert.deepEqual(r.brands, ['mala', 'mzt', 'yiwu', 'ck']);
    assert.ok(r.all && r.bank && r.tpl && r.wage && r.grade && r.manage && r.legacy, JSON.stringify(a));
  }
});
t('只有自己品牌：題目、範本可改，時薪、等第、匯入不行', () => {
  const r = settingsAccess({ all: false, brands: ['mzt'], bank: true, tpl: true, wage: false, grade: false, manage: false });
  assert.deepEqual(r.brands, ['mzt']);
  assert.ok(!r.all && r.bank && r.tpl && !r.wage && !r.grade && !r.manage && !r.legacy);
});
t('全部品牌管理者', () => {
  const r = settingsAccess({ all: true, brands: ['mzt', 'mala', 'yiwu', 'ck'], bank: true, tpl: true, wage: true, grade: true, manage: true });
  assert.deepEqual(r.brands, ['mala', 'mzt', 'yiwu', 'ck']);
  assert.ok(r.all && r.wage && r.grade && r.manage);
});
t('沒有題庫品牌 → 空清單、全部不能', () => {
  const r = settingsAccess({ all: false, brands: [], bank: false, tpl: false, wage: false, grade: false, manage: false });
  assert.deepEqual(r.brands, []);
  assert.ok(!r.bank && !r.tpl && !r.wage && !r.grade && !r.manage);
});
t('不是 true 的值一律當不能；不認得的品牌丟掉', () => {
  const r = settingsAccess({ all: 'yes', brands: ['mzt', 'dzy', 'xx'], bank: 1, tpl: 'true', wage: null, grade: undefined, manage: 'TRUE' });
  assert.deepEqual(r.brands, ['mzt']);
  assert.ok(!r.all && !r.bank && !r.tpl && !r.wage && !r.grade && !r.manage);
});
console.log(`\n通過 ${n}／${n}`);
