// test/eng-files-integration.mock.test.mjs —— 真的 Eng.gs＋真的 EngFiles.gs 一起跑（A、B 兩包的接縫）（2026-12-25）
// 驗：財務部讀簽回報價單 true、讀圖面 false、單作廢後 false、專案被清後工程部也 false；營與無權限一律 false；綁定在鎖內、被擋時不綁。
// 讀回授權走 B 的 engFileCanRead_(token, id)（svc 每一段都呼叫它），它再呼叫 A 的 engFileReadable_。全部假資料。
'use strict';

import { buildWorld, DEMO_PLANS, rid } from './eng-world.mjs';

let passed = 0, failed = 0;
function ok(cond, label, extra) {
  if (cond) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra).slice(0, 1200) : '')); }
}
const w = buildWorld();
const T = (k) => (k === 'admin' ? w.admin : k === 'anon' ? 'bad-token' : w.T(k));
const can = (who, id) => w.sb.engFileCanRead_(T(who), id);
const P = (a, p, who) => w.post(a, p, T(who));
let N = 0;
const nid = (pre) => rid(pre, ++N);

ok(typeof w.sb.engFilesCheck_ === 'function' && typeof w.sb.engFilesBind_ === 'function' && typeof w.sb.engFileReadable_ === 'function' && typeof w.sb.engFileCanRead_ === 'function', '[接縫] 四支介面函式都在（B：Check／Bind／CanRead，A：Readable）');
ok(w.post('engSetup', {}, w.admin).ok && JSON.stringify(w.app.sheets.eng_files._rows()[0]) === JSON.stringify(w.sb.ENG_FILES_H), '[接縫] engSetup 建的 eng_files 表頭就是 EngFiles.gs 的 ENG_FILES_H（17 欄，尾端 purged）');

const pid = nid('EP');
ok(P('engProjectCreate', { id: pid, store_name: '示範竹北店', brand: 'mala', kind: '加盟店', budget: 2800000, owner: { name: '示範加盟主甲', phone: '0900-000-001' }, plans: DEMO_PLANS.slice(), use_tpl: false }, 'eng1').ok, '[前置] 建專案');
const cid = nid('EC');
const quote = w.upload('eng1', 'doc'), signed = w.upload('eng1', 'doc');
ok(P('engChangeCreate', { id: cid, project_id: pid, title: '加裝冷藏櫃電源', amount: 38000, vendor: '示範水電行', quote_files: [quote] }, 'eng1').ok, '[前置] 開變更單（附廠商報價單）');
ok(P('engChangeSign', { id: cid, ver: 1, signed_on: '2026-12-24', files: [signed] }, 'eng1').ok, '[前置] 簽回（附簽回檔）');
const drawing = w.upload('eng1', 'doc');
const folder = 'P:' + pid;
ok(P('engDocAdd', { id: nid('EV'), folder, cat: 'plan', title: '平面配置圖', file_id: drawing }, 'eng1').ok, '[前置] 上傳圖面');
const photo = w.upload('eng1');
ok(P('engDiarySave', { id: nid('ED'), project_id: pid, date: '2026-12-23', trades: ['空調'], note: '骨架完成', photos: [photo] }, 'eng1').ok, '[前置] 日誌照片');
const mine = w.upload('eng1');   // 還沒綁

// 綁定結果（B 的列）
const row = (id) => w.sb.engFilesGet_(id);
ok(row(signed).state === 'bound' && row(signed).bound_type === 'change_signed' && row(signed).bound_id === cid && row(signed).project_id === pid && row(quote).bound_type === 'change_quote' && row(drawing).bound_type === 'doc' && row(photo).bound_type === 'diary', '[接縫] 各種檔案在 A 的鎖內被 B 綁成對的 bound_type／bound_id／project_id');

// 工
ok(can('eng1', signed).ok === true && can('eng1', quote).ok === true && can('eng1', drawing).ok === true && can('eng1', photo).ok === true, '[讀回] 工：簽回檔、報價單、圖面、日誌照片都讀得到');
ok(can('eng1', mine).ok === true && can('eng2', mine).ok === false && can('eng2', mine).error === 'forbidden', '[讀回] 工：自己還沒綁的檔讀得到，別的工讀不到');
ok(can('admin', signed).ok === true && can('admin', drawing).ok === true, '[讀回] 管理者：bound 的檔都讀得到');
// 財
ok(can('fin', signed).ok === true && can('both', signed).ok === true, '[讀回] 財（含營＋財）：讀簽回報價單 → true');
ok(can('fin', drawing).ok === false && can('fin', quote).ok === false && can('fin', photo).ok === false && can('fin', mine).ok === false, '[讀回] 財：圖面、廠商報價單、日誌照片、未綁的檔 → false（forbidden）');
ok(can('fin', drawing).error === 'forbidden' && can('fin', 'E0000000000000').error === 'forbidden', '[讀回] 財：不存在的檔號也回 forbidden（不讓人探測檔號）');
// 營與其他人
ok(['ops', 'plain', 'other'].every((x) => ['signed', 'quote', 'drawing', 'photo'].every((n) => can(x, { signed, quote, drawing, photo }[n]).error === 'forbidden')), '[讀回] 營、沒碼、不相干部門：所有檔都 forbidden');
ok(can('anon', signed).error === 'unauthorized', '[讀回] token 壞 → unauthorized（只有這一種不是 forbidden）');
// 被擋的簽回不綁檔
const cid2 = nid('EC');
P('engChangeCreate', { id: cid2, project_id: pid, title: '另一張', amount: 1000 }, 'eng1');
const f2 = w.upload('eng1', 'doc');
ok(P('engChangeSign', { id: cid2, ver: 1, signed_on: '2026-12-31', files: [f2] }, 'eng1').error === 'bad_date' && row(f2).state === 'uploaded', '[接縫] 日期不合被擋：簽回檔沒被綁走（綁定在所有檢查之後）');
ok(P('engChangeSign', { id: cid2, ver: 1, signed_on: '2026-12-24', files: [f2] }, 'eng2').error === 'forbidden' || P('engChangeSign', { id: cid2, ver: 1, signed_on: '2026-12-24', files: [f2] }, 'eng2').error === 'file_invalid', '[接縫] 別人上傳的檔不能拿去簽回（只有上傳者本人）');
ok(row(f2).state === 'uploaded', '[接縫] 上面被擋之後檔仍是 uploaded');
// 變更單作廢（未簽回的單）→ 它的報價單讀不到；簽回的單不能作廢（改用負數變更單）
const q3 = w.upload('eng1', 'doc');
const cid3 = nid('EC');
P('engChangeCreate', { id: cid3, project_id: pid, title: '要作廢的單', amount: 500, quote_files: [q3] }, 'eng1');
ok(can('eng1', q3).ok === true, '[讀回] 作廢前：工讀得到那張單的報價單');
ok(P('engChangeVoid', { id: cid3, ver: 1, reason: '不做了' }, 'eng1').ok, '[前置] 作廢未簽回的單');
ok(can('eng1', q3).ok === false && can('admin', q3).ok === false, '[讀回] 變更單作廢後：報價單連工與管理者都讀不到（false）');
// fin 讀簽回檔：用「單作廢」的情況，直接把簽回的單標 void（模擬資料被改）
{
  const sheet = w.app.sheets.eng_changes;
  const H = w.sb.ENG_H.eng_changes;
  const ri = sheet._rows().findIndex((r, k) => k > 0 && JSON.parse(r[0]) === cid);
  const col = H.indexOf('state');
  const old = sheet._data[ri][col];
  sheet._data[ri][col] = '"void"';
  ok(can('fin', signed).ok === false && can('eng1', signed).ok === false, '[讀回] 變更單被標作廢：簽回檔財與工都 false（單作廢後 false）');
  sheet._data[ri][col] = old;
  ok(can('fin', signed).ok === true, '[讀回] 還原後財又讀得到（證明是狀態在決定，不是檔案壞了）');
}
// 清測試資料
const pg = w.post('engPurgeTest', { confirm: '清除測試資料' }, w.admin);
ok(pg.ok && pg.data.purged.eng_files >= 5, '[前置] 清測試資料（含綁到的檔）', pg);
ok(can('eng1', signed).ok === false && can('eng1', drawing).ok === false && can('admin', quote).ok === false && can('fin', signed).ok === false && can('eng1', photo).ok === false, '[讀回] 專案被清測試資料後：工、管理者、財全部讀不到（false）');
ok(row(signed).purged !== '' && row(f2).purged === '' , '[接縫] 被清的檔 purged 有 batch；沒綁的檔不動');
ok(w.post('engPurgeTest', { undo_batch: pg.data.batch }, w.admin).ok && can('eng1', signed).ok === true && can('fin', signed).ok === true && can('eng1', drawing).ok === true, '[讀回] undo_batch 救回後：原本讀得到的又讀得到');
// 直接呼叫 engFileReadable_ 的回傳型別：嚴格布林
{
  const sb = w.sb;
  const c = { perms: ['*'], isAdmin: true, me: null, user: { id: 'u001' } };
  ok(sb.engFileReadable_(c, row(signed)) === true && sb.engFileReadable_(c, row(f2)) === false && sb.engFileReadable_(c, null) === false && sb.engFileReadable_(null, row(signed)) === false, '[接縫] engFileReadable_ 回嚴格 true／false（不是 truthy 值）');
}
console.log('\n通過 ' + passed + ' / 失敗 ' + failed + '（共 ' + (passed + failed) + '）');
process.exit(failed ? 1 : 0);
