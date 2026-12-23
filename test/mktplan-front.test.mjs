// node test/mktplan-front.test.mjs —— 年度計畫前端純函式＋manifest＋登記（2026-12-22）。全部自編假資料。
'use strict';

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import manifest from '../modules/mktplan/manifest.js';
import { validateManifest } from '../platform/manifest-check.js';
import { READ_ACTIONS } from '../platform/dryrun.js';
import { keyOf, parseKey, normText, charCount, errText, highlight, taipeiNow, weekDays, weekOf, ROW_KINDS, STYLE } from '../modules/mktplan/lib.js';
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
ok(tn.day >= 1 && tn.day <= 31, 'taipeiNow 回合理的日');

// W1–W4 的日期範圍（全年總覽與細表欄頭用）：1–7、8–14、15–21、22–月底
ok([1, 2, 3].every((w) => weekDays(2027, 5, w).join() === ['1,7', '8,14', '15,21'][w - 1]), 'weekDays：W1–W3 固定 1–7、8–14、15–21');
ok(weekDays(2027, 2, 4).join() === '22,28', 'weekDays：平年 2 月到 28');
ok(weekDays(2028, 2, 4).join() === '22,29' && weekDays(2100, 2, 4).join() === '22,28' && weekDays(2000, 2, 4).join() === '22,29', 'weekDays：閏年 2 月到 29（2100 不是閏年、2000 是）');
ok([1, 3, 5, 7, 8, 10, 12].every((mm) => weekDays(2027, mm, 4).join() === '22,31') && [4, 6, 9, 11].every((mm) => weekDays(2027, mm, 4).join() === '22,30'), 'weekDays：大小月月底 31／30');
ok(weekDays(2026, 12, 4).join() === '22,31' && weekDays(2027, 1, 1).join() === '1,7' && weekDays(2027, 1, 4).join() === '22,31', 'weekDays：跨年（12 月底、隔年 1 月）');
ok([1, 7, 8, 14, 15, 21, 22, 28, 29, 31].map(weekOf).join() === '1,1,2,2,3,3,4,4,4,4', 'weekOf：1、7、8、14、15、21、22、28、29、31', [1, 7, 8, 14, 15, 21, 22, 28, 29, 31].map(weekOf));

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
ok(/function stashDraft\(\)/.test(planJs) && /try \{ stashDraft\(\); \} catch \(e\) \{[^}]*\}\s*\n\s*alive = false;/.test(planJs), '卸載時沒存的草稿先暫放（R3）');

// ───── 第 3 輪審查：草稿暫存的單一關卡（modules/mktplan/stash.js）─────
const { STASH_KEY, STASH_TTL_MS, putDraft, takeDraft, purgeStash, validCellKey } = await import('../modules/mktplan/stash.js');
function mem(init) {
  const d = new Map(init ? Object.entries(init) : []);
  return { getItem: (k) => (d.has(k) ? d.get(k) : null), setItem: (k, v) => { d.set(k, String(v)); }, removeItem: (k) => { d.delete(k); }, _d: d };
}
const T0 = 1800000000000;
const good = (o) => Object.assign({ plan: 'p1', k: '3|event|2', ver: 4, text: '草稿甲' }, o || {});
// ① 同一人、同一份、未過期才取得；取回後移除
let ms = mem();
ok(putDraft('u1', good(), ms, T0) === true && takeDraft('u1', 'p1', ms, T0 + 1000).text === '草稿甲', '暫存：同一人、同一份計畫、未過期 → 取得');
ok(!ms._d.has(STASH_KEY), '暫存：取回最後一份後整個鍵移除');
ms = mem(); putDraft('u1', good(), ms, T0);
ok(takeDraft('u2', 'p1', ms, T0 + 1) === null && !ms._d.has(STASH_KEY), '暫存：別人讀 → 取不到，且當場刪光（含 A 的內容）');
ms = mem(); putDraft('u1', good(), ms, T0);
ok(takeDraft('u1', 'p1', ms, T0 + STASH_TTL_MS + 1) === null && !ms._d.has(STASH_KEY), '暫存：過期 → 取不到，當場刪');
ms = mem(); putDraft('u1', good(), ms, T0); putDraft('u1', good({ plan: 'p2', text: '乙' }), ms, T0);
ok(takeDraft('u1', 'p3', ms, T0 + 1) === null && ms._d.has(STASH_KEY), '暫存：同一人、別份計畫 → 取不到，但不動它（還在）');
// ② 不同計畫互不覆蓋（B4）
ms = mem();
putDraft('u1', good({ plan: 'A', text: 'A 的活動企劃' }), ms, T0);
putDraft('u1', good({ plan: 'B', k: '5|note|1', text: 'B 的活動企劃' }), ms, T0 + 5000);
ok(JSON.parse(ms._d.get(STASH_KEY)).A.text === 'A 的活動企劃' && JSON.parse(ms._d.get(STASH_KEY)).B.text === 'B 的活動企劃', '暫存 B4：先後存兩份計畫的草稿，兩份都在');
ok(takeDraft('u1', 'A', ms, T0 + 6000).text === 'A 的活動企劃' && takeDraft('u1', 'B', ms, T0 + 6000).text === 'B 的活動企劃', '暫存 B4：兩份各自取回、內容正確');
ms = mem();
putDraft('u1', good({ plan: 'A', text: 'A1' }), ms, T0); putDraft('u1', good({ plan: 'A', text: 'A2' }), ms, T0 + 1);
ok(takeDraft('u1', 'A', ms, T0 + 2).text === 'A2', '暫存：同一份計畫再存 → 取代自己（不是別人）');
ms = mem();
putDraft('u1', good({ plan: 'A' }), ms, T0);
putDraft('u2', good({ plan: 'B', text: '別人' }), ms, T0 + 1);
ok(Object.keys(JSON.parse(ms._d.get(STASH_KEY))).join() === 'B' && JSON.parse(ms._d.get(STASH_KEY)).B.u === 'u2', '暫存：換人寫入時，前一個人的草稿被刪（只剩現在這個人的）');
ok(takeDraft('u1', 'A', ms, T0 + 2) === null && !ms._d.has(STASH_KEY), '暫存：前一個人再來讀 → 取不到，別人的也當場刪');
// ① N9：格式完整（逐項壞掉都要被刪）
const bads = {
  'k 月份 99': { k: '99|event|1' }, 'k 週 99': { k: '1|theme|99' }, 'k 月份小數': { k: '1.5|event|1' }, 'k 週 0（非 theme）': { k: '1|event|0' },
  'k 非標準（前導 0）': { k: '03|event|1' }, 'k 種類不存在': { k: '1|zzz|1' }, 'k 不是字串': { k: 5 }, 'ver 缺漏': { ver: undefined },
  'ver 字串': { ver: '4' }, 'ver 負數': { ver: -1 }, 'ver 小數': { ver: 1.5 }, 'text 不是字串': { text: 7 }, 'at 字串': { at: 'x' }, 'at 在未來': { at: T0 + 10 * 60 * 1000 }
};
for (const [name, patch] of Object.entries(bads)) {
  const e = Object.assign({ u: 'u1', plan: 'p1', k: '3|event|2', ver: 4, text: 'x', at: T0 }, patch);
  const m2 = mem({ [STASH_KEY]: JSON.stringify({ p1: e }) });
  ok(takeDraft('u1', 'p1', m2, T0 + 1000) === null && !m2._d.has(STASH_KEY), `暫存 N9：${name} → 取不到、當場刪`);
}
ok(validCellKey('1|theme|0') && validCellKey('12|note|4') && !validCellKey('1|theme|1') && !validCellKey('13|note|1'), 'validCellKey：標準格式才算');
let m3 = mem({ [STASH_KEY]: '{壞掉' });
ok(takeDraft('u1', 'p1', m3, T0) === null && !m3._d.has(STASH_KEY), '暫存：JSON 壞掉 → 當場刪');
m3 = mem({ [STASH_KEY]: JSON.stringify({ plan: 'p1', k: '3|event|2', ver: 1, text: 'x', u: 'u1', at: T0 }) });
ok(takeDraft('u1', 'p1', m3, T0) === null && !m3._d.has(STASH_KEY), '暫存：舊的單筆格式 → 當場刪');
m3 = mem({ [STASH_KEY]: JSON.stringify({ p1: { u: 'u1', plan: 'pX', k: '3|event|2', ver: 1, text: 'x', at: T0 } }) });
ok(takeDraft('u1', 'p1', m3, T0) === null && !m3._d.has(STASH_KEY), '暫存：集合的鍵與草稿裡的 plan 不一致 → 當場刪');
// 一好一壞：壞的被刪、好的留下
m3 = mem({ [STASH_KEY]: JSON.stringify({ p1: { u: 'u1', plan: 'p1', k: '3|event|2', ver: 1, text: 'x', at: T0 }, p2: { u: 'u2', plan: 'p2', k: '3|event|2', ver: 1, text: 'y', at: T0 } }) });
purgeStash('u1', m3, T0 + 1);
ok(Object.keys(JSON.parse(m3._d.get(STASH_KEY))).join() === 'p1', 'purgeStash：進模組時只清不屬於這個人的，這個人的留著');
// ⑤ R4：寫入／讀取／刪除失敗都不丟例外
const boom = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('quota'); }, removeItem() { throw new Error('denied'); } };
let threw = false; let r1; let r2;
try { r1 = putDraft('u1', good(), boom, T0); r2 = takeDraft('u1', 'p1', boom, T0); purgeStash('u1', boom, T0); } catch (e) { threw = true; }
ok(!threw && r1 === false && r2 === null, '暫存 R4：瀏覽器拒絕讀寫 → 不丟例外（寫入回 false、取回回 null）');
const full = mem(); full.setItem = () => { throw new Error('QuotaExceededError'); };
ok(putDraft('u1', good(), full, T0) === false, '暫存 R4：容量滿 → 寫入回 false');
ok(putDraft('', good(), mem(), T0) === false && putDraft('u1', good({ k: 'x' }), mem(), T0) === false, '暫存：沒有使用者 id、格子位置不合法 → 不寫');
// ④ 單一關卡：模組內只有 stash.js 碰 sessionStorage 與暫存鍵
{
  const files = [];
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (f.endsWith('.js')) files.push(f); });
  walk(path.join(ROOT, 'modules/mktplan'));
  const offenders = files.filter((f) => !f.endsWith(path.join('mktplan', 'stash.js')) && /sessionStorage|localStorage|dzy\.mktplan\.draft|STASH_KEY/.test(fs.readFileSync(f, 'utf8')));
  ok(files.length >= 5 && offenders.length === 0, '暫存 ④：modules/mktplan 內只有 stash.js 碰 sessionStorage／暫存鍵', offenders);
}
ok(/purgeStash\(uid\(\)\)/.test(planJs) && /takeDraft\(uid\(\), st\.planId\)/.test(planJs) && /putDraft\(uid\(\)/.test(planJs), '暫存：plan.js 只透過 purgeStash／putDraft／takeDraft');
ok(/async function newPlanDialog\(\) \{\s*\n\s*if \(st\.saving\)/.test(planJs), 'N8：儲存中按「新增計畫」→ 先擋，不開視窗');
ok(/function restoreDraft\(\)[\s\S]*?if \(st\.q\) \{[\s\S]*?st\.q = '';[\s\S]*?qi\.value = '';[\s\S]*?\}[\s\S]*?st\.ed = s\.k/.test(planJs), 'N7：還原草稿前先清搜尋條件並同步搜尋框');

// 2026-12-22 晚：預設全公司可看、只有行銷部可改——畫面上的說明要跟著改（不能再寫「只有行銷部門」）
{
  const permsLib = fs.readFileSync(path.join(ROOT, 'modules/perms/lib.js'), 'utf8');
  const vLine = (permsLib.match(/'platform\.mktplan-view': '看行銷[^\n]*/) || [''])[0];
  const eLine = (permsLib.match(/'platform\.mktplan-edit': '改行銷[^\n]*/) || [''])[0];
  ok(/全公司預設有/.test(vLine) && !/行銷部門預設有/.test(vLine) && /行銷部門預設有/.test(eLine), '權限設定說明：查看＝全公司預設有、編輯＝行銷部門預設有', [vLine, eLine]);
  ok(/補上預設規則（全公司都能看、行銷部門可以改）/.test(planJs) && !/補上行銷部門的預設規則/.test(planJs), '初始化說明：寫明全公司可看、行銷部可改');
}

// 2026-12-23：已啟用後，管理者可再按一次「補上預設權限」（呼叫既有 mktplanSetup，只補缺的）
{
  const btn = (planJs.match(/\$\{st\.meta\.is_admin \? '<button[^\n]*data-a="reseed"[^\n]*\}/) || [''])[0];
  ok(/補上預設權限<\/button>/.test(btn) && /role="menuitem"/.test(btn) && !/mp-dk/.test(btn), '補權限鈕：只在 is_admin 時畫、收進「⋯」選單的選項、手機也顯示（不加 mp-dk）', btn);
  const menuHtml = (planJs.match(/<div class="mp-menu"[\s\S]*?<\/div>/) || [''])[0];
  ok(/data-a="reseed"[\s\S]*data-a="reload"/.test(menuHtml), '補權限鈕：在「⋯」選單裡、排在「重新整理」前面', menuHtml);
  ok(!/\$\{ed \? '<button[^\n]*data-a="reseed"/.test(planJs) && !/mp-notready[\s\S]{0,400}data-a="reseed"/.test(planJs), '補權限鈕：不靠編輯權（admin 才有），也不放在「還沒啟用」畫面');
  const fn = (planJs.match(/async function reseed\(\) \{[\s\S]*?\n  \}\n/) || [''])[0];
  ok(/call\('mktplanSetup', \{\}\)/.test(fn) && /ctx\.ui\.loading\(true\)[\s\S]*?finally \{ ctx\.ui\.loading\(false\)/.test(fn), '補權限：呼叫 mktplanSetup、有 loading 並在 finally 關掉', fn);
  ok(/r\.dryrun\) \{ ctx\.ui\.toast\('試跑模式：沒有真的補上權限', 'warn'\)/.test(fn), '補權限：試跑模式只提示、不當成成功');
  ok(/Array\.isArray\(r\.data\.permAdded\)/.test(fn) && /已補上 \$\{n\} 條預設權限/.test(fn) && /預設權限都已經有了/.test(fn), '補權限：依後端 data.permAdded 的長度顯示「已補上 N 條」或「都已經有了」');
  ok(!/boot\(\)|draw\(\)|loadPlan\(|buildFrame\(|el\.innerHTML|setBody\(/.test(fn), '補權限：成功後只提示，不重畫（編輯中的字、捲動位置不動）', fn);
  ok(/case 'reseed': await reseed\(\); break;/.test(planJs), '補權限：按鈕事件接到 reseed()');
  const gs = fs.readFileSync(path.join(ROOT, 'apps-script/platform/MktPlan.gs'), 'utf8');
  ok(/return \{ created: created, permAdded: mktPermSeed_\(auth\) \}/.test(gs), '後端回傳欄位仍是 permAdded（前端依賴它）');
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
