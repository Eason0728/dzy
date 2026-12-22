// node test/mktplan-front.test.mjs —— 年度計畫前端純函式＋manifest＋登記（2026-12-22）。全部自編假資料。
'use strict';

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import manifest from '../modules/mktplan/manifest.js';
import { validateManifest } from '../platform/manifest-check.js';
import { READ_ACTIONS } from '../platform/dryrun.js';
import { keyOf, parseKey, normText, charCount, errText, highlight, taipeiNow, ROW_KINDS, STYLE } from '../modules/mktplan/lib.js';
import { cellName, askConflict, showHistory, showImportPreview } from '../modules/mktplan/dialogs.js';
import { esc } from '../platform/fmt.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
let passed = 0, failed = 0;
function ok(c, label, extra) { if (c) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); } }

// manifest
const mv = validateManifest(manifest);
ok(mv && mv.errors.length === 0, 'manifest 驗證沒有錯誤', mv);
ok(manifest.id === 'mktplan' && manifest.ns === 'platform' && manifest.backend === 'platform' && manifest.dept === 'marketing' && manifest.name === '年度計畫', 'manifest：mktplan／platform／行銷部門／年度計畫');
ok(manifest.requires.join() === 'platform.mktplan-view,platform.mktplan-edit' && manifest.views.every((v) => v.requires.join() === manifest.requires.join()), '查看碼或編輯碼任一個都看得到選單與分頁');
ok(fs.existsSync(path.join(ROOT, 'assets/icons', manifest.icon + '.png')) && fs.readFileSync(path.join(ROOT, 'tools/make-icons.py'), 'utf8').includes("'mktplan':"), '選單圖示檔存在，make-icons.py 有那一列');
const reg = fs.readFileSync(path.join(ROOT, 'platform/registry.js'), 'utf8');
ok(/modules\/mktplan\/manifest\.js/.test(reg), 'registry 有年度計畫一列');
ok(['mktplanMeta', 'mktplanGet', 'mktplanHistory'].every((a) => READ_ACTIONS.platform.includes(a)) && ['mktplanSetup', 'mktplanCreate', 'mktplanCellSave', 'mktplanImport'].every((a) => !READ_ACTIONS.platform.includes(a)), '試跑模式：三支讀取放行、四支寫入（含匯入預覽）攔下');

// 格子位置、字數、換行
ok(keyOf(3, 'event', 2) === '3|event|2' && keyOf(3, 'theme', 4) === '3|theme|0', 'keyOf：主軸的週一律 0');
const p = parseKey('11|collab|4');
ok(p.month === 11 && p.kind === 'collab' && p.week === 4, 'parseKey');
ok(normText('a\r\nb\rc') === 'a\nb\nc', '換行統一成 LF');
ok(charCount('😀😀a') === 3 && charCount('a\r\nb') === 3, '字數以 Unicode 字元計（emoji 算 1、CRLF 算 1 個換行）');
ok(ROW_KINDS.join() === 'event,exec,collab,note', '四種項目順序');

// 錯誤訊息
ok(errText({ ok: false, error: 'forbidden', data: { message: '你只能查看年度計畫，沒有編輯權限' } }) === '你只能查看年度計畫，沒有編輯權限', 'errText：優先用後端中文 data.message');
ok(errText({ ok: false, error: 'busy' }).includes('忙碌') && errText(null).includes('連不上'), 'errText：代碼對照、沒回應');
ok(errText({ ok: false, error: '網路連線失敗，請稍後再試' }) === '網路連線失敗，請稍後再試', 'errText：api 層的中文錯誤原樣');

// 搜尋標示（轉義、不分大小寫）
ok(highlight(esc, 'A<b>a', 'a') === '<mark>A</mark>&lt;b&gt;<mark>a</mark>', 'highlight：標示且先轉義', highlight(esc, 'A<b>a', 'a'));
ok(highlight(esc, '<x>', '') === '&lt;x&gt;', 'highlight：沒搜尋字只轉義');

// 格子名稱、台北時間
const kinds = { theme: '本月主軸', event: '檔期／新品', exec: '執行細節', collab: '聯名進度', note: '備註' };
ok(cellName(kinds, { month: 3, kind: 'event', week: 2 }) === '3 月 檔期／新品 W2' && cellName(kinds, { month: 12, kind: 'theme', week: 0 }) === '12 月 本月主軸', 'cellName');
const tn = taipeiNow();
ok(tn.month >= 1 && tn.month <= 12 && tn.year >= 2026, 'taipeiNow 回合理的年月');

// 樣式規矩：不自訂色碼（全用 tokens）；手機斷點 860px；列印 A4 橫式在 JS 裡動態加
ok(!/#[0-9a-fA-F]{3,8}\b/.test(STYLE) && !/rgba?\(/.test(STYLE), '樣式沒有寫死色碼，顏色全用 tokens');
ok(STYLE.includes('@media (max-width:860px)') && STYLE.includes('@media print'), '有 ≤860px 手機版與列印樣式');
const planJs = fs.readFileSync(path.join(ROOT, 'modules/mktplan/views/plan.js'), 'utf8');
ok(planJs.includes('size:A4 landscape'), '列印頁面設定 A4 橫式');
ok(!/\\uFEFF|\\ufeff|\u{feff}/u.test(planJs), '匯出不另外加 BOM（後端 csv 已含）');
ok(!/split\(['"]\\n['"]\)|parseCsv|csvParse/i.test(planJs), '前端不自己解析 CSV（規則只在後端）');

// ───── 第 2 輪審查（B2）：使用者文字不經 innerHTML 進 <pre>／<textarea>（HTML 解析器會吃掉開頭的第一個換行）─────
// 沒有 jsdom：用極簡替身，只做「innerHTML 設定後，找出 <pre data-pre>，textContent 由程式填」這件事
globalThis.document = {
  createElement() {
    const d = {
      className: '', pres: [], textContent: '',
      set innerHTML(h) {
        this._h = h;
        this.pres = [];
        for (const m of h.matchAll(/<pre data-pre="(\d+)"([^>]*)><\/pre>/g)) {
          const attrs = m[2];
          this.pres.push({ idx: m[1], role: (attrs.match(/data-role="([^"]+)"/) || [])[1] || '', textContent: '<尚未填>', getAttribute(n) { return n === 'data-pre' ? m[1] : null; } });
        }
      },
      get innerHTML() { return this._h; },
      querySelectorAll() { return this.pres; }
    };
    return d;
  }
};
const fctx = { fmt: { esc, datetime: (x) => String(x) }, ui: { dialog: (o) => o } };
const lead = '\n第一行\n\n第三行 <b>不是標籤</b>';
const c1 = askConflict(fctx, { name: '3 月 備註 W1', mine: lead, current: { text: '\n別人的', updated_by_name: '甲', updated_at: '2026-12-22T01:00:00Z' } }).body;
ok(c1.pres.length === 2 && c1.pres[0].textContent === lead && c1.pres[1].textContent === '\n別人的', '衝突視窗：兩份文字用 textContent 原樣放（開頭換行、標籤字樣都保留）', c1.pres.map((x) => x.textContent));
ok(!c1.innerHTML.includes('第一行') && !c1.innerHTML.includes('別人的'), '衝突視窗：使用者文字沒有寫進 innerHTML 字串');
const c2 = askConflict(fctx, { name: 'x', mine: '', current: { text: '' } }).body;
ok(c2.pres[0].textContent === '（空白）' && c2.pres[1].textContent === '（空白）', '衝突視窗：空白顯示「（空白）」');
const h1 = showHistory(fctx, { name: 'x', data: { items: [{ by_name: '甲', at: 't', before: '\nA', after: '\n\nB', via: 'edit' }] } }).body;
ok(h1.pres.length === 2 && h1.pres[0].textContent === '\nA' && h1.pres[1].textContent === '\n\nB', '修改紀錄：改前改後原樣（開頭換行保留）');
const i1 = showImportPreview(fctx, { data: { counts: { add: 1, update: 1, clear: 0, same: 0 }, rows: 2, missing: [], changes: [{ op: 'add', month: 1, kind: 'note', week: 1, after: '\n新' }, { op: 'update', month: 2, kind: 'note', week: 1, before: '\n舊', after: '\n改' }] }, kinds, fileName: 'f.csv' }).body;
ok(i1.pres.map((x) => x.textContent).join('|') === '\n新|\n舊|\n改', '匯入預覽：新增／修改的文字原樣（開頭換行保留）', i1.pres.map((x) => x.textContent));

// 編輯框：用 .value 放草稿、不寫進 innerHTML；結束編輯一律重畫；送出後新打的字不能被清掉
ok(/<textarea id="mp-ta"[^>]*><\/textarea>/.test(planJs) && !/<textarea[^>]*>\$\{/.test(planJs), '編輯框：<textarea> 建成空的，草稿不插進 innerHTML');
ok(/function fillEditor\(\)[\s\S]{0,160}\.value = st\.draft/.test(planJs), '編輯框：草稿用 .value 放進去');
ok(/async function leaveEdit\(\)[\s\S]*?st\.ed = null;[^\n]*\n\s*draw\(\);/.test(planJs), 'leaveEdit 結束編輯後立刻重畫');
ok(/normText\(st\.draft\) !== normText\(mine\)/.test(planJs), '儲存成功：比對送出內容與文字框現在的內容，不同就保留草稿');
ok(/function stashDraft\(\)/.test(planJs) && /stashDraft\(\);\s*\n\s*alive = false;/.test(planJs), '卸載時沒存的草稿先暫放（R3）');

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
