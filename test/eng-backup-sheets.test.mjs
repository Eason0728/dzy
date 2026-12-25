// test/eng-backup-sheets.test.mjs —— engSetup 實際建出來的分頁，必須剛好是 15 張 eng_*，且與 dzy-minikit 的 backupExclude 同步（2026-12-25）
// 為什麼：每日 03:40 備份端單批上限 60 張分頁，超過整批失敗（12/24 曾因 61 張整晚失敗）；platform 已送 53 張，eng_* 若沒排除會變 68 張。
// 排除寫在 dzy-minikit 的 apps/dzy-platform/app.json（backupExclude 的 "eng_*"）；那邊 test/apps/eng-backup-exclude.test.js 驗同一份清單。
// ⚠ dzy 是公開 repo：全部假資料。
'use strict';

import { buildWorld } from './eng-world.mjs';

let passed = 0, failed = 0;
function ok(cond, label, extra) {
  if (cond) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra).slice(0, 1800) : '')); }
}

// 與 dzy-minikit test/apps/eng-backup-exclude.test.js 的 ENG_SHEETS 同一份（兩邊要一起改）
const EXPECTED = ['eng_bills', 'eng_changes', 'eng_defects', 'eng_delays', 'eng_diary', 'eng_docs', 'eng_files', 'eng_hv_items', 'eng_log', 'eng_owners', 'eng_projects', 'eng_settings', 'eng_stations', 'eng_todos', 'eng_tpl'];
const HINT = '新增 eng 分頁要同步加進 dzy-minikit apps/dzy-platform/app.json 的 backupExclude（並更新本檔與 minikit test/apps/eng-backup-exclude.test.js 的清單），否則每日備份會超過 60 張整批失敗';

const w = buildWorld();
const before = Object.keys(w.app.sheets);
const r = w.post('engSetup', {}, w.admin);
ok(r.ok, 'engSetup 成功', r);
const after = Object.keys(w.app.sheets);
const created = after.filter((n) => before.indexOf(n) === -1).sort();

ok(created.length > 0 && created.every((n) => /^eng_/.test(n)), 'engSetup 新建的分頁全部以 eng_ 開頭。' + HINT, created.filter((n) => !/^eng_/.test(n)));
ok(JSON.stringify(created) === JSON.stringify(EXPECTED.slice().sort()), 'engSetup 建出的分頁集合＝清單的 15 張。' + HINT, { created, expected: EXPECTED, 多出: created.filter((n) => EXPECTED.indexOf(n) === -1), 少了: EXPECTED.filter((n) => created.indexOf(n) === -1) });
const engAll = after.filter((n) => /^eng/i.test(n) && !/^eng_/.test(n));
ok(engAll.length === 0, '沒有不是 eng_ 開頭卻以 eng 開頭的分頁（會漏掉排除）。' + HINT, engAll);

console.log('\n通過 ' + passed + ' / 失敗 ' + failed + '（共 ' + (passed + failed) + '）');
process.exit(failed ? 1 : 0);
