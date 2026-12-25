// test/eng-ext-backup-sheets.test.mjs —— 第二～四批三個功能建出來的分頁必須全是 eng_ 開頭（2026-12-26）；第一批 engSetup 仍剛好 15 張
// 為什麼：每日 03:40 試算表備份端單批上限 60 張分頁，超過整批失敗；排除寫在 dzy-minikit apps/dzy-platform/app.json backupExclude 的 "eng_*"（萬用字元，新表自動排除）。
// 若新增的表不是 eng_ 開頭，就逃過排除、備份會爆。第一批的 test/eng-backup-sheets.test.mjs 照舊（15 張）。
// ⚠ dzy 是公開 repo：全部假資料。
'use strict';

import { buildWorld } from './eng-world.mjs';

let passed = 0, failed = 0;
function ok(cond, label, extra) {
  if (cond) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra).slice(0, 1800) : '')); }
}
const HINT = '新增 eng 分頁必須 eng_ 開頭，否則逃過備份排除（app.json backupExclude 的 "eng_*"）、每日備份會超過 60 張整批失敗';
const EXPECTED_EXT = ['eng_equip', 'eng_events', 'eng_fees', 'eng_prices', 'eng_repairs', 'eng_stmts', 'eng_vendors'];

const w = buildWorld();
const before = Object.keys(w.app.sheets);
ok(w.post('engSetup', {}, w.admin).ok, 'engSetup 成功');
const afterFirst = Object.keys(w.app.sheets).filter((n) => before.indexOf(n) === -1);
ok(afterFirst.length === 15 && afterFirst.every((n) => /^eng_/.test(n)) && afterFirst.every((n) => EXPECTED_EXT.indexOf(n) === -1), '第一批 engSetup 仍剛好建 15 張、都不是第二～四批的表', afterFirst);

const mid = Object.keys(w.app.sheets);
const made = {};
['repair', 'fee', 'equip'].forEach((f) => {
  const r = w.post('engExtSetup', { feature: f }, w.admin);
  ok(r.ok, 'engExtSetup ' + f + ' 成功', r);
  made[f] = r.data.created;
});
const created = Object.keys(w.app.sheets).filter((n) => mid.indexOf(n) === -1).sort();
ok(created.length > 0 && created.every((n) => /^eng_/.test(n)), 'engExtSetup 三個功能新建的分頁全部以 eng_ 開頭。' + HINT, created.filter((n) => !/^eng_/.test(n)));
ok(JSON.stringify(created) === JSON.stringify(EXPECTED_EXT), '三個功能一共新建 7 張（eng_events 兩個功能共用，只建一次）。' + HINT, { created, expected: EXPECTED_EXT });
ok(JSON.stringify(made.repair) === JSON.stringify(['eng_vendors', 'eng_repairs', 'eng_events']) && JSON.stringify(made.fee) === JSON.stringify(['eng_prices', 'eng_fees', 'eng_stmts']) && JSON.stringify(made.equip) === JSON.stringify(['eng_equip']), '各功能 created 回報：repair 3 張、fee 3 張、equip 只多 eng_equip（events 已有）', made);
const engAll = Object.keys(w.app.sheets).filter((n) => /^eng/i.test(n) && !/^eng_/.test(n));
ok(engAll.length === 0, '沒有不是 eng_ 開頭卻以 eng 開頭的分頁（會漏掉排除）。' + HINT, engAll);
ok(Object.keys(w.app.sheets).filter((n) => /^eng_/.test(n)).length === 22, '全部 eng_ 分頁共 22 張（15＋7）；備份端都排除，不佔 60 張額度', Object.keys(w.app.sheets).filter((n) => /^eng_/.test(n)).length);

console.log('\n通過 ' + passed + ' / 失敗 ' + failed + '（共 ' + (passed + failed) + '）');
process.exit(failed ? 1 : 0);
