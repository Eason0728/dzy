// test/mktplan.mock.test.mjs —— 行銷部門「年度計畫」後端（MktPlan.gs）＋權限碼＋試跑清單（2026-12-22）
// 權限（無權／僅看／僅編輯／行銷部／admin／停用；2026-12-22 晚起初始化後全公司可看）、未初始化、setup 重按與舊狀態升級、衝突、整批拒絕、特殊字串往返、2000 字、紀錄、CSV 純函式。
// ⚠ dzy 是 public repo：計畫內容、人名一律自編（虛構的品牌活動）。
'use strict';

import fs from 'node:fs';
import { buildWorld } from './e2e/mktplan_backend.mjs';
import { READ_ACTIONS } from '../platform/dryrun.js';
import { FEATURE_ORDER, FEATURE_NAMES } from '../modules/perms/lib.js';

let passed = 0, failed = 0;
function ok(cond, label, extra) {
  if (cond) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra).slice(0, 1500) : '')); }
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const w = buildWorld();
const { post, people: P, sb, app } = w;
const A = sb.__admin;
const T = (k) => P[k].token;
const snap = () => JSON.stringify([app.sheets.mkt_plans._rows(), app.sheets.mkt_plan_cells._rows(), app.sheets.mkt_plan_log._rows()]);
const logRows = () => app.sheets.mkt_plan_log._rows().length - 1;

// 特殊字串（往返要逐字相同）
const SPECIAL = ['250', '007', '=1+1', '1/6', '  前後空白  ', '第一行\n第二行\n\n第四行', '🎉 慶祝 👨‍👩‍👧', '+886', '-5%', '@某人', '\t開頭是 Tab', "'=已經有單引號", "''-兩個單引號", "'普通單引號", '含 "引號" 與,逗號', '0', '1e5', '-0', 'TRUE', '2027-01-06', '   ', '"', ',', '""'];

// ── 1. 權限碼、試跑清單、白名單 ──
{
  ok(sb.PERM_GRANTABLE.indexOf('platform.mktplan-view') !== -1 && sb.PERM_GRANTABLE.indexOf('platform.mktplan-edit') !== -1, '1a 兩碼進 PERM_GRANTABLE');
  ok(sb.PERM_GRANTABLE[sb.PERM_GRANTABLE.length - 1] === 'platform.aihelp', '1b platform.aihelp 仍是最後一碼');
  ok(sb.PERM_LOCKED.indexOf('platform.mktplan-view') === -1 && sb.PERM_LOCKED.indexOf('platform.mktplan-edit') === -1, '1c 不鎖碼');
  ok(sb.permName_('platform.mktplan-view') === '年度計畫：查看' && sb.permName_('platform.mktplan-edit') === '年度計畫：編輯', '1d 後端中文名');
  ok(eq(FEATURE_ORDER, Array.from(sb.PERM_GRANTABLE)) && FEATURE_NAMES['platform.mktplan-view'] === '年度計畫：查看' && FEATURE_NAMES['platform.mktplan-edit'] === '年度計畫：編輯', '1e 前端權限設定清單與名稱一致');
  ok(['mktplanMeta', 'mktplanGet', 'mktplanHistory'].every((a) => READ_ACTIONS.platform.includes(a)), '1f 試跑放行三支讀取');
  ok(['mktplanSetup', 'mktplanCreate', 'mktplanCellSave', 'mktplanImport'].every((a) => !READ_ACTIONS.platform.includes(a)), '1g 四支寫入不在試跑清單');
  const code = fs.readFileSync(new URL('../apps-script/platform/Code.gs', import.meta.url), 'utf8');
  const all = ['mktplanSetup', 'mktplanMeta', 'mktplanGet', 'mktplanHistory', 'mktplanCreate', 'mktplanCellSave', 'mktplanImport'];
  ok(all.every((a) => sb.CODE_ALLOWED_ACTIONS.indexOf(a) !== -1), '1h 七支都在 Code.gs 白名單');
  const mut = code.slice(code.indexOf('var MUTATING_ACTIONS'), code.indexOf('if (MUTATING_ACTIONS[action])'));
  ok(mut.length > 100 && !/mktplan/.test(mut), '1i 不列 MUTATING_ACTIONS（自己上鎖）');
  ok(sb.CODE_BATCH_READ_ACTIONS.every((a) => !/^mktplan/.test(a)), '1j 不進首頁 batchRead');
  const DEF = Array.from(sb.MKT_PERM_DEFAULT_RULES, (r) => Array.from(r));
  ok(eq(DEF, [['hq', 'marketing', '*', 'platform.mktplan-view'], ['hq', 'marketing', '*', 'platform.mktplan-edit'],
    ['store', '', '*', 'platform.mktplan-view'], ['office', '', '*', 'platform.mktplan-view'], ['hq', '', '*', 'platform.mktplan-view']]), '1k 預設規則：行銷部可看可改（前兩條不變）＋三個階梯各一條全部職稱查看', DEF);
  // 1k2 鎖住「Perms.gs 將來多一個單位階梯，全公司查看會漏掉那個階梯」：perm_map 沒有「全部階梯」寫法，只能每個階梯一條
  const viewAll = DEF.filter((r) => r[3] === 'platform.mktplan-view' && r[1] === '' && r[2] === '*').map((r) => r[0]).sort();
  ok(eq(viewAll, Array.from(sb.PERM_LADDERS).sort()), '1k2 全公司查看＝PERM_LADDERS 每個階梯各一條（不分部門、全部職稱）；PERM_LADDERS 多了階梯這條會紅，要補 MKT_PERM_DEFAULT_RULES 並請 admin 重按初始化', { viewAll, ladders: Array.from(sb.PERM_LADDERS) });
  ok(DEF.filter((r) => r[3] === 'platform.mktplan-edit').every((r) => r[0] === 'hq' && r[1] === 'marketing') && DEF.filter((r) => r[3] === 'platform.mktplan-edit').length === 1, '1k3 編輯碼的預設規則只有 hq/marketing/* 一條（沒有順帶放寬）');
  ok(DEF.every((r) => ['platform.mktplan-view', 'platform.mktplan-edit'].indexOf(r[3]) !== -1), '1k4 預設規則只碰年度計畫兩碼');
  ok(sb.PERM_DEFAULT_RULES.every((r) => !/mktplan/.test(r[3])), '1l 沒動 PERM_DEFAULT_RULES（正式 perm_map 已初始化，靠模組 seed）');
}

// ── 2. CSV 純函式 ──
{
  const esc = sb.mktCsvEsc_, unesc = sb.mktCsvUnesc_;
  const tricky = SPECIAL.concat(['=', "'", "''", "'''=", '-', "'@", "'\t", 'a=b', ' =前面有空白']);
  ok(tricky.every((s) => unesc(esc(s)) === s), '2a 防公式前綴：每個字串 加 → 拿掉 逐字相同（含原本就以 \' 開頭的）', tricky.filter((s) => unesc(esc(s)) !== s));
  ok(['=1+1', '+886', '-5%', '@某人', '\tx', "'=x", "''-x"].every((s) => esc(s) === "'" + s) && ['250', "'普通", 'a=b', ' =x', ''].every((s) => esc(s) === s), '2b 只有 = + - @ Tab（前面可有 \'）開頭才加前綴');
  ok(['=1+1', '+886', '-5%', '@x'].every((s) => !/^[=+\-@\t\r]/.test(esc(s))), '2c 匯出後沒有任何格子以公式字元開頭');

  const p1 = sb.mktCsvParse_('﻿"月份","x"\r\n1,"多行\r\n第二行, 有逗號 ""引號"""\n2,b\r3,c');
  ok(p1.ok && p1.records.length === 4 && p1.records[1].f[1] === '多行\r\n第二行, 有逗號 "引號"' && p1.records[0].f[0] === '月份' && p1.records[2].no === 3 && p1.records[3].f[1] === 'c', '2d 解析：BOM、引號內換行與逗號、""、CRLF／LF／CR 混用', p1);
  ok(p1.records[2].no === 3, '2e 列號照試算表算（引號內換行不算新的一列）');
  const u = sb.mktCsvParse_('a,b\n1,"沒有結尾\n2,x');
  ok(!u.ok && u.error === 'csv_invalid' && u.row === 2 && /第 2 列/.test(u.message), '2f 引號沒結尾 → 報第 2 列', u);
  const q = sb.mktCsvParse_('a,b\n1,2\n3,"x"y');
  ok(!q.ok && q.row === 3, '2g 引號後面還有字 → 報第 3 列', q);
  ok(sb.mktCsvParse_('a,b\n1,�').error === 'csv_invalid', '2h 不是 UTF-8（有亂碼字元）→ 擋');

  const H = '月份,本月主軸,項目,W1,W2,W3,W4\n';
  const c1 = sb.mktCsvToCells_(H + '1月,虛構主軸,活動,a,b,c,d\n,,執行,e,,,\n,虛構主軸,聯名,,,,\n,,備註,,,,"x"\n\n2027-02,,活動,f,,,\n', 2027);
  ok(c1.ok && c1.rows === 5 && c1.cells['1|theme|0'] === '虛構主軸' && c1.cells['1|exec|1'] === 'e' && c1.cells['1|note|4'] === 'x' && c1.cells['2|event|1'] === 'f' && c1.cells['2|theme|0'] === '', '2i 月份空白沿用上一列、主軸可重複寫同值、空白列跳過、2027-02 格式', c1);
  ok(c1.missing.length === 48 - 5 && !c1.missing.some((m) => m.month === 1) && c1.missing.some((m) => m.month === 2 && m.kind === 'exec'), '2j 檔案沒有的月份／項目列在 missing（不動）');
  ok(!('3|theme|0' in c1.cells) && !('2|exec|1' in c1.cells), '2k 檔案沒有的格不在 cells（不會被清空）');
  const err = (csv, year) => sb.mktCsvToCells_(csv, year || 2027);
  ok(err('月份,主軸,項目,W1,W2,W3,W4\n').row === 1, '2l 表頭不對 → 第 1 列');
  ok(err(H + '1月,,活動,,,,\n13月,,活動,,,,\n').row === 3, '2m 月份 13 → 第 3 列');
  ok(err(H + '1月,,活動,,,,\n1月,,虛構項目,,,,\n').row === 3 && /不認得/.test(err(H + '1月,,活動,,,,\n1月,,虛構項目,,,,\n').message), '2n 項目不認得 → 第 3 列');
  ok(err(H + '1月,,活動,,,,\n,,活動,,,,\n').row === 3 && /重複/.test(err(H + '1月,,活動,,,,\n,,活動,,,,\n').message), '2o 同月同項目重複 → 第 3 列');
  ok(err(H + '1月,甲,活動,,,,\n,乙,執行,,,,\n').row === 3, '2p 同月主軸寫兩種 → 第 3 列');
  ok(err(H + ',,活動,,,,\n').row === 2, '2q 第一列資料沒有月份 → 第 2 列');
  ok(err(H + '2026-01,,活動,,,,\n').row === 2 && /2026/.test(err(H + '2026-01,,活動,,,,\n').message), '2r 月份年份跟計畫不同 → 擋');
  ok(err(H + '1月,,活動,,,,,多的\n').row === 2, '2s 欄位比表頭多 → 擋');
  ok(err(H + '1月,,活動,' + 'あ'.repeat(2001) + ',,,\n').row === 2 && err(H + '1月,,活動,' + 'あ'.repeat(2000) + ',,,\n').ok, '2t 匯入也守 2000 字');
  ok(err(H + '1月,,,x,,,\n').row === 2, '2u 有內容但項目空白 → 擋');
  ok(['1', '01', '1月', '01月', '2027/1', '2027年1月', '一月', ' 1 月 '].every((m) => sb.mktCsvMonth_(m, 2027).month === 1) && sb.mktCsvMonth_('十二月', 2027).month === 12 && sb.mktCsvMonth_('十一月', 2027).month === 11, '2v 月份寫法');
  ok(['活動', ' 活 動 ', 'EVENT'].every((k) => sb.mktCsvKind_(k) === 'event') && sb.mktCsvKind_('備註') === 'note' && sb.mktCsvKind_('聯名') === 'collab' && sb.mktCsvKind_('執行') === 'exec', '2w 項目寫法');
  // 正式名稱（行銷實際在用）與半形斜線寫法
  const FW = '檔期\uFF0F新品';
  ok(['活動', ' 活 動 ', 'EVENT', FW, ' 檔期 \uFF0F 新品 ', '檔期/新品', ' 檔期 / 新品 '].every((k) => sb.mktCsvKind_(k) === 'event') && sb.mktCsvKind_('執行細節') === 'exec' && sb.mktCsvKind_('聯名進度') === 'collab' && sb.mktCsvKind_('備註') === 'note' && sb.mktCsvKind_('檔期') === null, '2w2 項目正式名稱與半形斜線別名都認得（舊名仍可用）');
  ok(sb.MKT_KIND_LABELS.event === FW && sb.MKT_KIND_LABELS.exec === '執行細節' && sb.MKT_KIND_LABELS.collab === '聯名進度' && sb.MKT_KIND_LABELS.note === '備註' && sb.MKT_KIND_LABELS.theme === '本月主軸', '2w3 正式名稱常數');
  {
    const csvN = H + '1月,虛構主軸,' + FW + ',a,,,\n,,執行細節,b,,,\n,,聯名進度,c,,,\n,,備註,d,,,\n2月,,檔期/新品,e,,,\n';
    const rn = sb.mktCsvToCells_(csvN, 2027);
    ok(rn.ok && rn.cells['1|event|1'] === 'a' && rn.cells['1|exec|1'] === 'b' && rn.cells['1|collab|1'] === 'c' && rn.cells['1|note|1'] === 'd' && rn.cells['2|event|1'] === 'e', '2w4 正式名稱與半形斜線整份 CSV 匯得進', rn);
    const outCsv = sb.mktCsvBuild_(rn.cells);
    const kc = sb.mktCsvParse_(outCsv).records.slice(1).map((r) => r.f[2]);
    ok(kc.length === 48 && kc.every((k, i) => k === [FW, '執行細節', '聯名進度', '備註'][i % 4]) && !/(^|,)"?(活動|執行|聯名)"?(,|\r)/.test(outCsv), '2w5 匯出的項目欄一律用正式名稱');
    const rb = sb.mktCsvToCells_(outCsv, 2027);
    ok(rb.ok && Object.keys(rn.cells).every((k) => rb.cells[k] === rn.cells[k]) && Object.keys(rb.cells).every((k) => rb.cells[k] === (rn.cells[k] || '')), '2w6 匯出再匯入 0 差異');
  }

  // 匯出 → 匯入：每格都放特殊字串
  const texts = {};
  sb.mktAllPos_().forEach((p, i) => { texts[sb.mktKey_(p.month, p.kind, p.week)] = SPECIAL[i % SPECIAL.length]; });
  const csv = sb.mktCsvBuild_(texts);
  ok(csv.charCodeAt(0) === 0xFEFF && csv.endsWith('\r\n') && csv.split('\r\n').length === 1 + 48 + 1, '2x 匯出：BOM、CRLF、表頭＋48 列');
  const lines = sb.mktCsvParse_(csv).records;
  ok(lines.slice(1).every((r) => r.f.slice(1).every((v) => !/^[=+\-@\t\r]/.test(v))), '2y 匯出的每一格都不以公式字元開頭');
  const back = sb.mktCsvToCells_(csv, 2027);
  ok(back.ok && back.missing.length === 0 && Object.keys(texts).every((k) => back.cells[k] === texts[k]), '2z 匯出再匯入 204 格逐字相同', back.ok ? Object.keys(texts).filter((k) => back.cells[k] !== texts[k]).slice(0, 5) : back);
  const crlf = sb.mktCsvToCells_('月份,本月主軸,項目,W1,W2,W3,W4\r\n1月,,活動,"a\r\nb\rc",,,\r\n', 2027);
  ok(crlf.ok && crlf.cells['1|event|1'] === 'a\nb\nc', '2A 匯入時 CRLF／CR 換成 LF');
}

// ── 3. 未初始化、setup ──
ok(post('mktplanMeta', {}, T('mkt')).error === 'forbidden', '3a 還沒初始化：行銷部還沒有規則 → forbidden（規則由 setup 補）');
// 後端「沒有碼＝沒有權限」：還沒初始化（perm_map 沒有年度計畫規則）時，一般帳號六支全部擋
const PLAIN = ['none', 'storeSm', 'ckFt', 'storePt', 'office'];   // 總部非行銷、門市店長、央廚、計時、品牌辦公室（都沒有個別例外）
{
  const pre = [['mktplanMeta', {}], ['mktplanGet', { plan_id: 'mzt-2031' }], ['mktplanHistory', { plan_id: 'mzt-2031', month: 1, kind: 'event', week: 1 }],
    ['mktplanCreate', { brand: 'mzt', year: 2031 }], ['mktplanCellSave', { plan_id: 'mzt-2031', month: 1, kind: 'event', week: 1, text: '虛構', expected_ver: 0 }],
    ['mktplanImport', { plan_id: 'mzt-2031', mode: 'preview', csv: '月份,本月主軸,項目,W1,W2,W3,W4\n1月,,活動,x,,,\n' }]];
  const bad = [];
  PLAIN.forEach((k) => pre.forEach(([a, p]) => { const r = post(a, p, T(k)); if (r.error !== 'forbidden') bad.push([k, a, r.error]); }));
  ok(bad.length === 0, '3a2 還沒初始化：總部非行銷／門市／央廚／計時／品牌辦公室 六支全部 forbidden', bad);
}
const m0 = post('mktplanMeta', {}, A);
ok(m0.ok && m0.data.ready === false && m0.data.is_admin && m0.data.plans.length === 0, '3b admin 看 Meta：ready false（前端顯示未初始化）', m0);
const mv0 = post('mktplanMeta', {}, T('viewer'));
ok(mv0.ok && mv0.data.ready === false && mv0.data.can_edit === false, '3c 有查看權的人看 Meta：ready false', mv0);
ok(post('mktplanGet', { plan_id: 'mzt-2031' }, T('viewer')).error === 'not_inited', '3d 未初始化 Get → not_inited');
ok(post('mktplanCreate', { brand: 'mzt', year: 2031 }, T('editorEx')).error === 'not_inited', '3e 未初始化 Create → not_inited');
ok(post('mktplanSetup', {}, T('mktHm')).error === 'forbidden' && post('mktplanSetup', {}, T('editorEx')).error === 'forbidden', '3f 非 admin 不能初始化');
ok(post('mktplanSetup', {}, '').error === 'unauthorized', '3g 沒登入不能初始化');
const pm0 = app.sheets.perm_map._rows().length;
const s1 = post('mktplanSetup', {}, A);
ok(s1.ok && eq(s1.data.created, ['mkt_plans', 'mkt_plan_cells', 'mkt_plan_log']) && s1.data.permAdded.length === 5, '3h admin 初始化：建三個分頁＋補 5 條規則', s1);
ok(app.sheets.perm_map._rows().length === pm0 + 5, '3i perm_map 多 5 列');
const added = app.sheets.perm_map._rows().slice(-5).map((r) => r.slice(1, 6).join('|'));
ok(eq(added, ['hq|marketing|*|platform.mktplan-view|TRUE', 'hq|marketing|*|platform.mktplan-edit|TRUE',
  'store||*|platform.mktplan-view|TRUE', 'office||*|platform.mktplan-view|TRUE', 'hq||*|platform.mktplan-view|TRUE']), '3j 補的是 行銷部兩碼＋三個階梯全部職稱查看', added);
const s2 = post('mktplanSetup', {}, A);
ok(s2.ok && s2.data.created.length === 0 && s2.data.permAdded.length === 0 && app.sheets.perm_map._rows().length === pm0 + 5, '3k 再按一次：不重建、不重複補', s2);
{
  // 補進去的規則經得起權限設定的驗證（跟 admin 在畫面上手動加的是同一種規則）
  const org = sb.permOrgIndex_();
  const check = (isAdmin) => Array.from(sb.MKT_PERM_DEFAULT_RULES).map((r) => sb.permValidateRule_({ ladder: r[0], dept: r[1], title: r[2], perm: r[3] }, org, isAdmin));
  const v = check(true);
  ok(v.every((x) => x === null), '3k2 五條預設規則都通過 permValidateRule_（admin 能在權限設定改）', v);
  const nv = check(false);
  ok(nv.every((x) => x && x.error === 'perm_locked'), '3k2b 非 admin 改這五條 → perm_locked（年度計畫開給誰只有系統管理者能調）', nv);
  const mg = post('permMapGet', {}, A);
  const mine = mg.ok ? mg.data.rules.filter((r) => /mktplan/.test(r.perm)).map((r) => [r.ladder, r.dept, r.title, r.perm].join('|')) : [];
  ok(mine.length === 5 && mine.indexOf('store||*|platform.mktplan-view') !== -1, '3k3 權限設定（permMapGet）看得到這 5 條、可以個別關', mine);
}
ok(eq(app.sheets.mkt_plan_cells._rows(), [Array.from(sb.MKT_CELLS_H)]) && eq(app.sheets.mkt_plan_log._rows(), [Array.from(sb.MKT_LOG_H)]) && eq(app.sheets.mkt_plans._rows(), [Array.from(sb.MKT_PLANS_H)]), '3l 三個分頁只有表頭（重按不多列）');

// ── 4. 權限矩陣 ──
const PID = 'mzt-2031';
ok(post('mktplanCreate', { brand: 'mzt', year: 2031 }, T('mkt')).ok, '4a 行銷部同仁可新增計畫');
const READS = [['mktplanMeta', {}], ['mktplanGet', { plan_id: PID }], ['mktplanHistory', { plan_id: PID, month: 1, kind: 'event', week: 1 }]];
const WRITES = [['mktplanCreate', { brand: 'mala', year: 2031 }], ['mktplanCellSave', { plan_id: PID, month: 1, kind: 'event', week: 1, text: '虛構', expected_ver: 0 }],
  ['mktplanImport', { plan_id: PID, mode: 'preview', csv: '月份,本月主軸,項目,W1,W2,W3,W4\n1月,,活動,x,,,\n' }]];
{
  const before = snap();
  // 4b（2026-12-22 晚改：初始化後全公司都能看）：沒有個別例外的總部非行銷、門市、央廚、計時、品牌辦公室 → 三支讀取 ok、三支寫入＋初始化 forbidden
  {
    const bad = [];
    PLAIN.forEach((k) => {
      READS.forEach(([a, p]) => { const r = post(a, p, T(k)); if (!r.ok) bad.push([k, a, r.error]); });
      WRITES.concat([['mktplanSetup', {}], ['mktplanImport', { plan_id: PID, mode: 'commit', csv: '月份,本月主軸,項目,W1,W2,W3,W4\n1月,,活動,x,,,\n', expected: {} }]]).forEach(([a, p]) => { const r = post(a, p, T(k)); if (r.error !== 'forbidden') bad.push([k, a, r.error]); });
      const me = post('mktplanMeta', {}, T(k)).data;
      if (!me || !me.can_view || me.can_edit) bad.push([k, 'meta', me && me.can_view, me && me.can_edit]);
    });
    ok(bad.length === 0, '4b 初始化後：總部非行銷／門市店長／央廚／計時／品牌辦公室 Meta、Get、History 可讀，Create、CellSave、Import（preview／commit）、Setup 全部 forbidden', bad);
    const g = post('mktplanGet', { plan_id: PID }, T('ckFt'));
    ok(g.ok && Array.isArray(g.data.cells) && g.data.can_edit !== true, '4b2 央廚帳號讀得到整份計畫格子', g.ok ? Object.keys(g.data) : g);
    const csvR = post('mktplanGet', { plan_id: PID, format: 'csv' }, T('storePt'));
    ok(csvR.ok && typeof csvR.data.csv === 'string' && csvR.data.csv.charCodeAt(0) === 0xFEFF, '4b3 計時帳號可匯出 CSV', csvR.ok ? '' : csvR);
  }
  ok(READS.every(([a, p]) => post(a, p, T('viewer')).ok), '4c 只能看：三支讀取 ok');
  const vw = WRITES.map(([a, p]) => post(a, p, T('viewer')));
  ok(vw.every((r) => r.error === 'forbidden' && /只能查看/.test(r.message)), '4d 只能看：三支寫入 forbidden', vw);
  ok(READS.concat(WRITES).every(([a, p]) => post(a, p, '').error === 'unauthorized'), '4e 沒登入：全部 unauthorized');
  ok(snap() === before, '4f 被擋的請求沒有寫任何東西');
  const me = post('mktplanMeta', {}, T('editorEx')).data;
  ok(me.can_view && me.can_edit && READS.every(([a, p]) => post(a, p, T('editorEx')).ok), '4g 只給編輯碼（個別例外）的人也能看（編輯隱含可看）');
  ok(post('mktplanMeta', {}, T('mktHm')).data.can_edit && post('mktplanMeta', {}, A).data.can_edit, '4h 行銷部總監、admin 可改');
  const gone = T('gone');
  ok(post('mktplanMeta', {}, gone).ok, '4i 停用前：行銷部同仁看得到');
  const off = post('staffSetActive', { emp_no: P.gone.emp, active: false }, A);
  ok(off.ok, '4j admin 停用一位行銷部同仁', off);
  ok(READS.concat(WRITES).every(([a, p]) => { const r = post(a, p, gone); return r.ok === false && (r.error === 'unauthorized' || r.error === 'forbidden'); }), '4k 停用帳號：舊 token 六支全部擋下');
  ok(post('mktplanSetup', {}, gone).ok === false, '4l 停用帳號也不能初始化');
}

// ── 5. 新增計畫 ──
{
  ok(post('mktplanCreate', { brand: 'xx', year: 2031 }, T('mkt')).error === 'bad_request', '5a 品牌錯 → 擋');
  ok([2023, 2101, 'abc', 2031.5, null].every((y) => post('mktplanCreate', { brand: 'mala', year: y }, T('mkt')).error === 'bad_request'), '5b 年度不在 2024–2100 或不是整數 → 擋');
  const dup = post('mktplanCreate', { brand: 'mzt', year: '2031' }, T('mktHm'));
  ok(dup.error === 'exists' && dup.plan_id === PID, '5c 同品牌同年度重複 → exists', dup);
  ok(post('mktplanCreate', { brand: 'yiwu', year: 2030 }, T('editorEx')).ok && post('mktplanCreate', { brand: 'mala', year: 2031 }, A).ok, '5d 其他品牌、年度可以自己新增');
  const plans = post('mktplanMeta', {}, T('viewer')).data.plans;
  ok(eq(plans.map((p) => p.plan_id), ['mzt-2031', 'mala-2031', 'yiwu-2030']) && plans[0].brand_name === '墨竹亭' && plans[0].created_by_name === '假行銷甲', '5e 計畫清單：年度新到舊、品牌照順序、帶建立人姓名', plans);
  ok(app.sheets.mkt_plans._rows().length === 4, '5f mkt_plans 三列');
  ok(post('mktplanGet', { plan_id: 'mzt-2099' }, T('viewer')).error === 'not_found', '5g 不存在的計畫 → not_found');
}

// ── 6. 存一格：驗證、衝突、沒變不增版、特殊字串 ──
const save = (k, pos, text, ver) => post('mktplanCellSave', Object.assign({ plan_id: PID, text, expected_ver: ver }, pos), T(k));
const getCell = (pos, k) => post('mktplanGet', { plan_id: PID }, T(k || 'viewer')).data.cells.find((c) => c.month === pos.month && c.kind === pos.kind && c.week === pos.week);
{
  const bads = [{ month: 13, kind: 'event', week: 1 }, { month: 0, kind: 'event', week: 1 }, { month: 1, kind: 'theme', week: 1 }, { month: 1, kind: 'event', week: 0 }, { month: 1, kind: 'event', week: 5 }, { month: 1, kind: 'xx', week: 1 }];
  ok(bads.every((pos) => save('mkt', pos, 'x', 0).error === 'bad_request'), '6a 格子位置錯 → bad_request');
  ok(post('mktplanCellSave', { plan_id: PID, month: 1, kind: 'event', week: 1, text: 'x' }, T('mkt')).error === 'bad_request', '6b 沒帶 expected_ver → 擋（不准盲寫）');
  ok(save('mkt', { month: 1, kind: 'event', week: 1 }, 123, 0).error === 'bad_request' && save('mkt', { month: 1, kind: 'event', week: 1 }, null, 0).error === 'bad_request', '6c text 不是字串 → 擋');
  ok(post('mktplanCellSave', { plan_id: 'mzt-2099', month: 1, kind: 'event', week: 1, text: 'x', expected_ver: 0 }, T('mkt')).error === 'not_found', '6d 計畫不存在 → not_found');

  const pos = { month: 3, kind: 'collab', week: 2 };
  const r1 = save('mkt', pos, '虛構聯名：假品牌甲', 0);
  ok(r1.ok && r1.data.changed && r1.data.cell.ver === 1 && r1.data.cell.updated_by_name === '假行銷甲', '6e 存一格 → ver 1', r1);
  const th = save('mkt', { month: 3, kind: 'theme' }, '虛構主軸：春季', 0);
  ok(th.ok && th.data.cell.week === 0, '6f 主軸格（week 省略＝0）');
  const before = snap(), nLog = logRows();
  const cf = save('mktHm', pos, '總監改的版本', 0);
  ok(cf.error === 'conflict' && cf.current && cf.current.text === '虛構聯名：假品牌甲' && cf.current.ver === 1 && cf.current.updated_by === P.mkt.emp && cf.current.updated_by_name === '假行銷甲' && cf.current.updated_at, '6g 舊版本號存不同內容 → conflict，回現值、版本、誰改的', cf);
  ok(snap() === before && logRows() === nLog, '6h 衝突時資料與紀錄完全沒變');
  const ow = save('mktHm', pos, '總監改的版本', cf.current.ver);
  ok(ow.ok && ow.data.changed && ow.data.cell.ver === 2 && ow.data.cell.updated_by_name === '假行銷總監', '6i 「用我寫的覆蓋」＝拿 current.ver 再送 → ver 2');
  const same = save('mkt', pos, '總監改的版本', 2);
  ok(same.ok && same.data.changed === false && same.data.cell.ver === 2 && logRows() === nLog + 1, '6j 內容沒變 → 不增版、不寫紀錄', same);
  const sameStale = save('mkt', pos, '總監改的版本', 0);
  ok(sameStale.ok && sameStale.data.changed === false && sameStale.data.cell.ver === 2, '6k 內容跟目前一樣時即使版本舊也不算衝突（沒有東西會被蓋掉），回目前版本');
  const lf = save('mkt', pos, '第一行\r\n第二行\r第三行', 2);
  ok(lf.ok && lf.data.cell.text === '第一行\n第二行\n第三行', '6l CRLF／CR → LF');
  ok(save('mkt', pos, '第一行\n第二行\n第三行', 3).data.changed === false, '6m 只差換行符號 → 視為沒變');

  // 2000 字（以字元計，emoji 算 1 字）
  const p2 = { month: 4, kind: 'note', week: 1 };
  ok(save('mkt', p2, '字'.repeat(2000), 0).ok, '6n 2000 字可以存');
  const tl = save('mkt', p2, '字'.repeat(2001), 1);
  ok(tl.error === 'too_long' && /2000/.test(tl.message), '6o 2001 字 → too_long', tl);
  ok(save('mkt', p2, '😀'.repeat(2000), 1).ok && save('mkt', p2, '😀'.repeat(2001), 2).error === 'too_long', '6p emoji 一個算 1 字（2000 個可以、2001 個擋）');
  ok(save('mkt', p2, 'a'.repeat(1999) + '\r\n', 2).ok, '6q 長度算 CRLF→LF 之後的（1999＋換行＝2000）');

  // 特殊字串：存 → 讀逐字相同；試算表裡存的是 JSON 字串（不會被變成數字）
  const vers = {};
  SPECIAL.forEach((s, i) => {
    const pp = { month: 5 + Math.floor(i / 16), kind: ['event', 'exec', 'collab', 'note'][Math.floor(i / 4) % 4], week: (i % 4) + 1 };
    const r = save('mkt', pp, s, 0);
    vers[i] = r;
  });
  const grid = post('mktplanGet', { plan_id: PID }, T('viewer')).data.cells;
  const bad = SPECIAL.filter((s, i) => {
    const pp = { month: 5 + Math.floor(i / 16), kind: ['event', 'exec', 'collab', 'note'][Math.floor(i / 4) % 4], week: (i % 4) + 1 };
    const c = grid.find((x) => x.month === pp.month && x.kind === pp.kind && x.week === pp.week);
    return !(vers[i].ok && c && c.text === s && typeof c.text === 'string');
  });
  ok(bad.length === 0, '6r 特殊字串（250、007、=1+1、1/6、前後空白、多行、emoji…）存了再讀逐字相同', bad);
  ok(app.sheets.mkt_plan_cells._rows().slice(1).every((r) => typeof r[4] === 'string' && r[4].charAt(0) === '"'), '6s 試算表裡 text_json 全是 JSON 字串（假試算表會把像數字的字串轉數字，JSON 不會被轉）');
  ok(grid.length === 204 && grid.every((c) => typeof c.ver === 'number' && typeof c.month === 'number'), '6t Get 回全年 204 格（沒存過的 ver 0）');
}

// ── 7. 修改紀錄 ──
{
  const pos = { month: 12, kind: 'event', week: 4 };
  let ver = 0;
  for (let i = 1; i <= 55; i++) { const r = save(i % 2 ? 'mkt' : 'mktHm', pos, '第' + i + '版', ver); ver = r.data.cell.ver; }
  const h = post('mktplanHistory', Object.assign({ plan_id: PID }, pos), T('viewer'));
  ok(h.ok && h.data.items.length === 50 && h.data.total === 55 && h.data.more === true, '7a 單格紀錄最多回 50 筆（總共 55）', h.data && { n: h.data.items.length, total: h.data.total });
  ok(h.data.items[0].after === '第55版' && h.data.items[0].before === '第54版' && h.data.items[49].after === '第6版', '7b 新到舊');
  ok(h.data.items.every((x) => x.via === 'edit') && h.data.items[0].by_name === '假行銷甲' && h.data.items[1].by_name === '假行銷總監', '7c via edit、帶改的人姓名');
  ok(post('mktplanHistory', { plan_id: PID, month: 12, kind: 'event', week: 3 }, T('viewer')).data.items.length === 0, '7d 別格沒有紀錄');
  ok(post('mktplanHistory', { plan_id: PID, month: 12, kind: 'event', week: 9 }, T('viewer')).error === 'bad_request', '7e 格子位置錯 → 擋');
  const h0 = post('mktplanHistory', { plan_id: PID, month: 3, kind: 'collab', week: 2 }, T('viewer')).data.items;
  ok(h0[h0.length - 1].before === '' && h0[h0.length - 1].after === '虛構聯名：假品牌甲', '7f 第一筆紀錄 before 是空白');
}

// ── 8. 匯入：預覽、正式寫入、整批拒絕 ──
{
  const exp = post('mktplanGet', { plan_id: PID, format: 'csv' }, T('viewer'));
  ok(exp.ok && exp.data.filename === '年度計畫-墨竹亭-2031.csv' && exp.data.csv.charCodeAt(0) === 0xFEFF, '8a 匯出：檔名、BOM', exp.data && exp.data.filename);
  const before0 = snap();
  const pv0 = post('mktplanImport', { plan_id: PID, mode: 'preview', csv: exp.data.csv }, T('mkt'));
  ok(pv0.ok && pv0.data.changes.length === 0 && pv0.data.counts.same === 204 && pv0.data.missing.length === 0 && pv0.data.rows === 48, '8b 匯出再匯入（含特殊字串、2000 字、emoji）＝0 差異', pv0.ok ? pv0.data.changes.slice(0, 3) : pv0);
  ok(snap() === before0, '8c 預覽不寫任何東西');

  // 改檔：1 月新增、3 月 collab W2 修改、4 月 note W1 清空、5 月主軸新增
  const recs = sb.mktCsvParse_(exp.data.csv).records.map((r) => r.f.slice());
  const row = (m, label) => recs.findIndex((r) => r[0] === m + '月' && r[2] === label);
  recs[row(1, '檔期／新品')][3] = '虛構新活動 A';
  recs[row(3, '聯名進度')][4] = '虛構聯名改過';
  recs[row(4, '備註')][3] = '';
  recs[row(5, '檔期／新品')][1] = '虛構五月主軸';
  const toCsv = (rs) => '﻿' + rs.map((r) => r.map((v) => '"' + v.replace(/"/g, '""') + '"').join(',')).join('\r\n') + '\r\n';
  const csv2 = toCsv(recs);
  const pv = post('mktplanImport', { plan_id: PID, mode: 'preview', csv: csv2 }, T('mkt'));
  const ops = pv.ok ? pv.data.changes.map((c) => c.month + c.kind + c.week + ':' + c.op).sort() : [];
  ok(pv.ok && eq(ops, ['1event1:add', '3collab2:update', '4note1:clear', '5theme0:add'].sort()) && pv.data.counts.add === 2 && pv.data.counts.update === 1 && pv.data.counts.clear === 1 && pv.data.counts.same === 200, '8d 預覽：新增 2、修改 1、清空 1（清空明白列出）', pv.ok ? pv.data : pv);
  const clr = pv.data.changes.find((c) => c.op === 'clear');
  ok(clr && clr.before === 'a'.repeat(1999) + '\n' && clr.after === '' && clr.ver > 0 && clr.updated_by_name, '8e 清空那格帶原本內容、版本、誰改的');

  // 整批拒絕 ①：預覽後有人改了其中一格
  const expected = pv.data.changes.map((c) => ({ month: c.month, kind: c.kind, week: c.week, ver: c.ver }));
  const cur3 = getCell({ month: 3, kind: 'collab', week: 2 });
  ok(save('mktHm', { month: 3, kind: 'collab', week: 2 }, '別人搶先改', cur3.ver).ok, '8f （另一人在預覽後改了 3 月聯名 W2）');
  const b1 = snap(), l1 = logRows(), w1 = app.counters.bySheet.mkt_plan_cells || 0;
  const cm1 = post('mktplanImport', { plan_id: PID, mode: 'commit', csv: csv2, expected }, T('mkt'));
  ok(cm1.error === 'conflict' && cm1.conflicts.length === 1 && cm1.conflicts[0].month === 3 && cm1.conflicts[0].current.text === '別人搶先改' && cm1.conflicts[0].current.updated_by_name === '假行銷總監' && cm1.conflicts[0].reason === 'changed', '8g 正式寫入：一格版本不符 → 整批 conflict，列出那格現值與誰改', cm1);
  ok(snap() === b1 && logRows() === l1 && (app.counters.bySheet.mkt_plan_cells || 0) === w1, '8h 整批拒絕後：格子、紀錄、計畫三張表完全沒變（一格都沒寫）');

  // 整批拒絕 ②：預覽時「沒變」的格，預覽後被別人改了 → 這次會被檔案蓋掉 → 也要擋
  const pv2 = post('mktplanImport', { plan_id: PID, mode: 'preview', csv: csv2 }, T('mkt'));
  const exp2 = pv2.data.changes.map((c) => ({ month: c.month, kind: c.kind, week: c.week, ver: c.ver }));
  const c7 = getCell({ month: 7, kind: 'exec', week: 1 });
  ok(save('mktHm', { month: 7, kind: 'exec', week: 1 }, c7.text + '（總監補充）', c7.ver).ok, '8i （另一人改了一格預覽時沒差異的格）');
  const b2 = snap();
  const cm2 = post('mktplanImport', { plan_id: PID, mode: 'commit', csv: csv2, expected: exp2 }, T('mkt'));
  ok(cm2.error === 'conflict' && cm2.conflicts.some((x) => x.month === 7 && x.kind === 'exec' && x.reason === 'not_in_preview') && snap() === b2, '8j 預覽後才出現的差異 → 整批拒絕、沒寫', cm2);
  ok(post('mktplanImport', { plan_id: PID, mode: 'commit', csv: csv2, expected: [] }, T('mkt')).error === 'conflict' && snap() === b2, '8k expected 空的（沒先預覽）→ 整批拒絕');
  ok(post('mktplanImport', { plan_id: PID, mode: 'commit', csv: csv2 }, T('mkt')).error === 'bad_request', '8l 沒帶 expected → bad_request');
  ok(post('mktplanImport', { plan_id: PID, mode: 'commit', csv: csv2, expected: [{ month: 1, kind: 'event', week: 1, ver: 0 }, { month: 1, kind: 'event', week: 1, ver: 0 }] }, T('mkt')).error === 'bad_request', '8m expected 重複 → bad_request');
  ok(post('mktplanImport', { plan_id: PID, mode: 'commit', csv: csv2, expected: [{ month: 1, kind: 'event', week: 7, ver: 0 }] }, T('mkt')).error === 'bad_request' && snap() === b2, '8n expected 格式錯 → bad_request、沒寫');

  // 正式寫入成功
  const pv3 = post('mktplanImport', { plan_id: PID, mode: 'preview', csv: csv2 }, T('mkt'));
  const l3 = logRows(), wCells = app.counters.bySheet.mkt_plan_cells || 0, oldLog = app.sheets.mkt_plan_log._rows();
  const cm3 = post('mktplanImport', { plan_id: PID, mode: 'commit', csv: csv2, expected: pv3.data.changes.map((c) => ({ month: c.month, kind: c.kind, week: c.week, ver: c.ver })) }, T('mkt'));
  ok(cm3.ok && cm3.data.written === pv3.data.changes.length && cm3.data.written === 5, '8o 照預覽的版本正式寫入（5 格）', cm3);
  ok((app.counters.bySheet.mkt_plan_cells || 0) === wCells + 1, '8p 格子表整批一次寫入（一次 setValues，不會寫一半）');
  ok(logRows() === l3 + 5 && eq(app.sheets.mkt_plan_log._rows().slice(0, oldLog.length), oldLog), '8q 紀錄只追加 5 列，舊紀錄一字不動');
  ok(getCell({ month: 1, kind: 'event', week: 1 }).text === '虛構新活動 A' && getCell({ month: 4, kind: 'note', week: 1 }).text === '' && getCell({ month: 5, kind: 'theme', week: 0 }).text === '虛構五月主軸' && getCell({ month: 7, kind: 'exec', week: 1 }).text === c7.text, '8r 寫入後內容正確（含清空、7 月那格照檔案改回）');
  const h = post('mktplanHistory', { plan_id: PID, month: 4, kind: 'note', week: 1 }, T('viewer')).data.items[0];
  ok(h.via === 'import' && h.after === '' && h.by_name === '假行銷甲', '8s 匯入的紀錄 via import');
  const again = post('mktplanGet', { plan_id: PID, format: 'csv' }, T('viewer')).data.csv;
  ok(post('mktplanImport', { plan_id: PID, mode: 'preview', csv: again }, T('mkt')).data.changes.length === 0, '8t 寫入後再匯出 → 匯入 0 差異');

  // 格式錯誤、大小、模式
  const b4 = snap();
  const fe = post('mktplanImport', { plan_id: PID, mode: 'commit', csv: '月份,本月主軸,項目,W1,W2,W3,W4\n1月,,活動,"x\n', expected: [] }, T('mkt'));
  ok(fe.error === 'csv_invalid' && fe.row === 2 && snap() === b4, '8u 格式錯誤 → 報第幾列、不匯入', fe);
  ok(post('mktplanImport', { plan_id: PID, mode: 'preview', csv: 'x'.repeat(190 * 1024) }, T('mkt')).error === 'too_large', '8v 檔案太大 → too_large');
  ok(post('mktplanImport', { plan_id: PID, mode: 'go', csv: again }, T('mkt')).error === 'bad_request' && post('mktplanImport', { plan_id: PID, mode: 'preview', csv: '' }, T('mkt')).error === 'bad_request', '8w 模式錯、沒內容 → 擋');
  ok(post('mktplanImport', { plan_id: 'mzt-2099', mode: 'preview', csv: again }, T('mkt')).error === 'not_found', '8x 計畫不存在 → not_found');
  // 部分檔案：只有 2 月 → 其他月不動
  const part = post('mktplanImport', { plan_id: PID, mode: 'preview', csv: '月份,本月主軸,項目,W1,W2,W3,W4\n2月,,活動,虛構二月,,,\n' }, T('mkt'));
  ok(part.ok && part.data.missing.length === 47 && part.data.changes.every((c) => c.month === 2), '8y 只有部分列的檔案：沒列到的不動（missing 47）', part.data && part.data.changes);
  const meta = post('mktplanMeta', {}, T('viewer')).data.plans.find((p) => p.plan_id === PID);
  ok(meta.filled === post('mktplanGet', { plan_id: PID }, T('viewer')).data.cells.filter((c) => c.text !== '').length && meta.filled > 0, '8z Meta 的 filled＝有內容的格數');
}

// ── 9. 全公司查看：編輯碼沒放寬、停用帳號、把規則拿掉就回到被擋（2026-12-22 晚） ──
{
  const MKT_SIDE = ['mkt', 'mktHm', 'gone', 'editorEx'];   // 行銷部同仁＋個別例外給編輯碼的人
  const permsOf = (k) => { const r = post('me', {}, T(k)); return r.ok ? r.data.perms : null; };
  const leaked = Object.keys(P).filter((k) => MKT_SIDE.indexOf(k) === -1).filter((k) => { const pp = permsOf(k); return !pp || pp.indexOf('platform.mktplan-edit') !== -1; });
  ok(leaked.length === 0, '9a 編輯碼沒有順帶給任何非行銷部的人（me.perms 都沒有 platform.mktplan-edit）', leaked);
  const editRules = app.sheets.perm_map._rows().slice(1).filter((r) => r[4] === 'platform.mktplan-edit').map((r) => r.slice(1, 6).join('|'));
  ok(eq(editRules, ['hq|marketing|*|platform.mktplan-edit|TRUE']), '9b perm_map 的編輯碼規則只有 hq/marketing/* 一條', editRules);
  ok(post('mktplanCellSave', { plan_id: PID, month: 6, kind: 'note', week: 4, text: '虛構行銷仍可改', expected_ver: 0 }, T('mkt')).ok, '9c 行銷部同仁仍可改');

  // 停用一位門市帳號（品牌辦公室同理）：舊 token 全擋
  const offTok = T('office');
  ok(post('mktplanMeta', {}, offTok).ok, '9d 停用前：品牌辦公室同仁看得到');
  ok(post('staffSetActive', { emp_no: P.office.emp, active: false }, A).ok, '9e admin 停用品牌辦公室同仁');
  ok(READS.concat(WRITES).every(([a, p]) => { const r = post(a, p, offTok); return r.ok === false && (r.error === 'unauthorized' || r.error === 'forbidden'); }), '9f 停用帳號：六支全部擋下（全公司查看不會放行停用的人）');

  // 在權限設定把三條「全部職稱查看」關掉（permMapSave remove＝列標成 active FALSE）→ 一般帳號回到被擋；證明不是寫死在程式裡
  const rowsNow = app.sheets.perm_map._rows();
  const allIds = rowsNow.slice(1).filter((r) => r[3] === '*' && r[2] === '' && r[4] === 'platform.mktplan-view').map((r) => String(r[0]));
  ok(allIds.length === 3, '9g 找到三條全部職稱查看規則', allIds);
  const rm = post('permMapSave', { remove: allIds }, A);
  ok(rm.ok && rm.data.removed.length === 3, '9h admin 在權限設定關掉這三條', rm);
  const back = [];
  ['none', 'storeSm', 'ckFt', 'storePt'].forEach((k) => READS.concat(WRITES).forEach(([a, p]) => { const r = post(a, p, T(k)); if (r.error !== 'forbidden') back.push([k, a, r.error]); }));
  ok(back.length === 0, '9i 規則拿掉後：總部非行銷／門市／央廚／計時 六支全部 forbidden（沒有碼＝沒有權限）', back);
  ok(post('mktplanMeta', {}, T('viewer')).ok && post('mktplanMeta', {}, T('mktHm')).data.can_edit, '9j 個別例外給查看的人、行銷部不受影響');
  const pmN = app.sheets.perm_map._rows().length;
  const before9 = JSON.stringify(app.sheets.perm_map._rows());
  const s9 = post('mktplanSetup', {}, A);
  ok(s9.ok && s9.data.permAdded.length === 0 && app.sheets.perm_map._rows().length === pmN && JSON.stringify(app.sheets.perm_map._rows()) === before9, '9k 關掉後再按初始化：不會重新打開、也不多補（尊重權限設定的手動修改）', s9);
  ok(post('mktplanMeta', {}, T('storeSm')).error === 'forbidden', '9l 重按初始化後門市店長仍被擋');
}

// ── 10. 舊狀態升級：perm_map 只有第一版的行銷部兩條 → 新版再按初始化只補三條全公司查看 ──
{
  const w2 = buildWorld();
  const A2 = w2.sb.__admin;
  const NEW = w2.sb.MKT_PERM_DEFAULT_RULES;
  w2.sb.MKT_PERM_DEFAULT_RULES = [['hq', 'marketing', '*', 'platform.mktplan-view'], ['hq', 'marketing', '*', 'platform.mktplan-edit']];   // 第一版（今晚上線那版）的預設規則
  const old = w2.post('mktplanSetup', {}, A2);
  w2.sb.MKT_PERM_DEFAULT_RULES = NEW;   // 換上新版程式
  ok(old.ok && old.data.permAdded.length === 2, '10a 第一版初始化：只補行銷部兩條', old);
  ok(w2.post('mktplanMeta', {}, w2.people.storeSm.token).error === 'forbidden' && w2.post('mktplanMeta', {}, w2.people.none.token).error === 'forbidden', '10b 舊狀態：門市、總部非行銷看不到');
  // 舊狀態下 admin 手動把行銷部的查看規則關掉（模擬「別人手動改過」），也手動加一條無關規則
  const pmRows = () => w2.app.sheets.perm_map._rows();
  const mktViewId = String(pmRows().slice(1).find((r) => r[2] === 'marketing' && r[4] === 'platform.mktplan-view')[0]);
  ok(w2.post('permMapSave', { remove: [mktViewId], add: [{ ladder: 'store', dept: '', title: 'sm', perm: 'dorm.read' }] }, A2).ok, '10c 舊狀態下 admin 手動改了兩處');
  const oldRows = pmRows();
  const up = w2.post('mktplanSetup', {}, A2);
  const rowsUp = pmRows();
  ok(up.ok && up.data.created.length === 0 && up.data.permAdded.length === 3 && rowsUp.length === oldRows.length + 3, '10d 新版再按初始化：只多 3 列', up);
  ok(eq(rowsUp.slice(0, oldRows.length), oldRows), '10e 既有規則（含手動關掉的行銷部查看、手動加的規則）逐字不變');
  ok(eq(rowsUp.slice(-3).map((r) => r.slice(1, 6).join('|')), ['store||*|platform.mktplan-view|TRUE', 'office||*|platform.mktplan-view|TRUE', 'hq||*|platform.mktplan-view|TRUE']), '10f 補的是三個階梯的全部職稱查看', rowsUp.slice(-3));
  const ids = rowsUp.slice(1).map((r) => String(r[0]));
  ok(new Set(ids).size === ids.length, '10g 規則編號沒有重複');
  const up2 = w2.post('mktplanSetup', {}, A2);
  ok(up2.ok && up2.data.permAdded.length === 0 && eq(pmRows(), rowsUp), '10h 再按一次：不再增加、一字不動', up2);
  const okAll = ['none', 'storeSm', 'ckFt', 'storePt', 'office'].every((k) => { const r = w2.post('mktplanMeta', {}, w2.people[k].token); return r.ok && r.data.can_view && !r.data.can_edit; });
  ok(okAll, '10i 升級後：總部非行銷／門市／央廚／計時／品牌辦公室 可看不可改');
  const mm = w2.post('mktplanMeta', {}, w2.people.mkt.token);
  ok(mm.ok && mm.data.can_edit && w2.post('mktplanCreate', { brand: 'mzt', year: 2032 }, w2.people.mkt.token).ok, '10j 升級後行銷部仍可改（查看規則被手動關掉也照樣看得到：編輯隱含查看）');
  ok(w2.post('mktplanCreate', { brand: 'mala', year: 2032 }, w2.people.storeSm.token).error === 'forbidden', '10k 升級後門市店長不能新增');
}

console.log(`\n年度計畫：${passed} 通過，${failed} 失敗`);
if (failed) process.exit(1);
