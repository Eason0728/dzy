// node test/apv-fx1223-front.test.mjs —— 表單簽核四件的前端部分（2026-12-24 fx1223 APV）：日期欄範圍、dup_changed 提示、同一張照片不重複附
// ⚠ 姓名、編號全是假資料；dzy 是 public repo。
'use strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const lib = await import('../modules/approvals/lib.js');
const photo = await import('../modules/approvals/photo.js');

let passed = 0, failed = 0;
const ok = (c, l, extra) => { if (c) { passed++; console.log('PASS: ' + l); } else { failed++; console.error('FAIL: ' + l + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); } };
const src = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

// 1. 日期範圍（與後端 apvDateNearFail_ 同規則）
ok(JSON.stringify(lib.dateYearRange('2026-12-24')) === JSON.stringify({ min: '2025-12-24', max: '2027-12-24' }), '今天 2026-12-24 → 2025-12-24 ～ 2027-12-24', lib.dateYearRange('2026-12-24'));
ok(JSON.stringify(lib.dateYearRange('2028-02-29')) === JSON.stringify({ min: '2027-03-01', max: '2029-03-01' }), '閏日 2028-02-29 → 2027-03-01 ～ 2029-03-01（與後端一致）', lib.dateYearRange('2028-02-29'));
ok(lib.dateYearRange('') === null && lib.dateYearRange('abc') === null, '今天未知 → null（不擋）');
const T = '2026-12-24';
ok(lib.dateRangeMsg('支出日', '2026-12-10', T) === '', '近期 → 通過');
ok(lib.dateRangeMsg('支出日', '2025-12-24', T) === '' && lib.dateRangeMsg('支出日', '2027-12-24', T) === '', '邊界（剛好一年）→ 通過');
const m1 = lib.dateRangeMsg('支出日', '2025-12-23', T), m2 = lib.dateRangeMsg('希望付款日', '2099-12-31', T);
ok(/「支出日」2025-12-23 離今天超過一年/.test(m1) && /2025-12-24 到 2027-12-24/.test(m1), '差一天 → 擋下，寫明原因與範圍', m1);
ok(/「希望付款日」2099-12-31/.test(m2), '2099 → 擋下', m2);
ok(lib.dateRangeMsg('支出日', '', T) === '' && lib.dateRangeMsg('支出日', '2020-01-01', '') === '', '空日期、今天未知 → 不在這裡擋（沒填由別的檢查處理）');

// 2. 錯誤碼
const t = lib.errText({ ok: false, error: 'dup_changed', data: { message: '這張單已經送出過了（單號 APV-261224-001）…' } });
ok(t.startsWith('這張單已經送出過了（單號 APV-261224-001）'), 'dup_changed 顯示後端訊息', t);
ok(/送出過了/.test(lib.errText({ ok: false, error: 'dup_changed' })) && !lib.isConflict({ ok: false, error: 'dup_changed' }), 'dup_changed 沒有訊息時有預設說明，且不被當成 conflict（不會顯示「被別人處理過」）');

// 3. 照片內容雜湊：同內容同雜湊、不同內容不同
const d1 = await photo.b64Digest('AAAA'), d2 = await photo.b64Digest('AAAA'), d3 = await photo.b64Digest('AAAB');
ok(/^[0-9a-f]{64}$/.test(d1) && d1 === d2 && d1 !== d3, 'b64Digest：同內容同雜湊、不同內容不同', { d1, d3 });

// 4. 接線檢查（源碼）：送單頁每個日期欄都有 min／max 與送出前檢查；照片挑選器帶 has 去重
const sub = src('modules/approvals/views/submit.js');
ok((sub.match(/\$\{DATE_ATTR\(\)\}/g) || []).length === 5, '送單頁 5 個日期欄（需求日、支出日×2、希望付款日、生效日）都帶 min／max');
ok((sub.match(/dateRangeMsg\(/g) || []).length === 4, '送出前檢查：請購、費用請款、個人代墊／單位請款、人事異動 4 處');
const wd = src('modules/approvals/widgets.js');
ok(/has: \(d\) => items\.some\(\(x\) => x\.digest === d\)/.test(wd) && /dup_photo/.test(wd), '照片挑選器：已附過同一份內容就略過、提示');

console.log(`\n${passed} 項通過，${failed} 項失敗`);
process.exit(failed ? 1 : 0);
