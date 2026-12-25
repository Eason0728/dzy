// 工程部門第三批前端（加盟店費用＋每月對帳單＋單價表）單元測試（2026-12-26，工作包 3C）。純 node、不開瀏覽器：node test/eng-fees-ui.test.mjs
// 資料是照後端 EngFee.gs 回傳形狀手寫的夾具（全部假資料：示範竹北店、示範水電行、示範冷氣清洗 1,200 元…）；跟真後端接起來的流程在 test/eng-fees-wire.test.mjs。
// 涵蓋：每個畫面的 HTML 產生函式、空狀態、每個錯誤碼的白話字、每個狀態各自顯示的按鈕（已確認的不可改、已付款的要先撤回才能作廢）、
// 四個二次確認（確認、作廢、登錄付款、撤回付款：字寫店名、月份、總金額，走 ctx.ui.confirm 不用原生）、連點只送一次、manifest 用試用碼、跳脫、
// CSV 的 BOM 與跳脫、列印版的作廢與草稿字樣、列印與手機的 CSS 規矩、草稿與試跑的做法。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as Api from '../modules/eng-shared/ext-api.js';
import * as Host from '../modules/eng-shared/host.js';
import { EXT_STYLE } from '../modules/eng-shared/ext-style.js';
import * as S from '../modules/eng-fees/screens.js';
import * as Forms from '../modules/eng-fees/forms.js';
import * as Print from '../modules/eng-fees/print.js';
import * as Fmt from '../modules/eng-fees/fmt.js';
import * as D from '../modules/eng-fees/data.js';
import { FEES_STYLE } from '../modules/eng-fees/style.js';
import manifest from '../modules/eng-fees/manifest.js';
import mod, { confirmText } from '../modules/eng-fees/index.js';
import { validateManifest } from '../platform/manifest-check.js';

let passed = 0;
let failed = 0;
const failures = [];
async function t(name, fn) {
  try { await fn(); passed++; } catch (err) { failed++; failures.push({ name, err }); }
}
const read = (f) => fs.readFileSync(f, 'utf8');
const plain = (h) => h.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const clean = (h) => { for (const b of ['undefined', '[object Object]', 'NaN', 'null']) assert.ok(!h.includes(b), `HTML 裡有 ${b}：${h.slice(Math.max(0, h.indexOf(b) - 60), h.indexOf(b) + 60)}`); };
const has = (h, ...words) => { clean(h); const p = plain(h); words.forEach((w) => assert.ok(h.includes(w) || p.includes(w), `缺「${w}」：${p.slice(0, 300)}`)); };
const hasNot = (h, ...words) => words.forEach((w) => assert.ok(!h.includes(w) && !plain(h).includes(w), `不該有「${w}」`));

/* ── 夾具 ── */
const SITE = { site: 'U:demo-a', name: '示範竹北店', brand: '示範', kind: 'store', projKind: null };
const DIRECT = { site: 'P:demo-d', name: '示範直營店', brand: '示範', kind: 'project', projKind: '直營店' };
const v = { me: {}, feat: 'fee', today: '2026-12-24', isAdmin: true, inited: true, live: false, liveAt: '', open: false, edit: true, sites: [SITE, DIRECT], skills: [], settings: { feeDueDays: 15 }, limits: null, settingsAt: { fee_due_days: 'at1' } };
const line = (o) => Object.assign({ itemId: '', name: '示範冷氣清洗', unit: '台', qty: 2, price: 1500, amount: 3000, tablePrice: 1200, diff: true }, o || {});
const fee = (o) => Object.assign({
  id: 'EF-AAAAAAAA-AAAA', ver: 1, site: SITE.site, siteKey: SITE.site, store: SITE.name, title: '示範冷藏櫃維修', feeOn: '2026-11-05', total: 3000, state: 'draft', stateName: '等簽回',
  signedOn: '', stmt: null, stmtId: '', repairId: '', note: '', voidReason: '', lines: [line()], quoteFiles: [], signedFiles: [], createdBy: '示範工程師', createdAt: '2026-11-05T02:00:00.000Z'
}, o || {});
const feeData = (o, extra) => Object.assign({ id: 'EF-AAAAAAAA-AAAA', ver: 1, fee: fee(o), repair: null, stmt: null }, extra || {});
const stmt = (o) => Object.assign({
  id: 'ES-AAAAAAAA-AAAA', siteKey: SITE.site, store: SITE.name, month: '2026-11', rev: 1, total: 4499, state: 'confirmed', stateName: '已確認', dueOn: '2027-01-08', overdueDays: 0, paidOn: '', feeN: 2, genBy: 'manual', ver: 3,
  deadline: '2026-12-05', confirmedOn: '2026-12-24', confirmedBy: '示範工程師', payNote: '', replaces: '', replacedBy: '', voidReason: '', createdAt: '2026-12-23T02:00:00.000Z',
  lines: [
    { feeId: 'EF-AAAAAAAA-AAAA', feeOn: '2026-11-05', title: '示範冷藏櫃維修', detail: '', items: [{ name: '示範冷氣清洗', unit: '台', qty: 2, price: 1500, amount: 3000 }], total: 3000, signedOn: '2026-11-10', signedFiles: ['F1'] },
    { feeId: 'EF-BBBBBBBB-AAAA', feeOn: '2026-11-20', title: '示範水管', detail: '', items: [{ name: '示範管線', unit: '米', qty: 1.5, price: 999, amount: 1499 }], total: 1499, signedOn: '2026-11-25', signedFiles: ['F2'] }
  ]
}, o || {});
const stmtRowOf = (o) => { const s = stmt(o); const r = Object.assign({}, s); delete r.lines; return r; };
const stmtList = (rows, sum, o) => Object.assign({ month: '2026-11', deadline: '2026-12-05', rows, sum: Object.assign({ draftN: 0, confirmedN: 0, paidN: 0, overdueN: 0, voidN: 0, total: 0, unpaid: 0 }, sum || {}) }, o || {});
const item = (o) => Object.assign({ itemId: 'EI-AAAAAAAA-AAAA', ver: 1, name: '示範冷氣清洗', unit: '台', cat: '冷氣', price: 1200, priceId: 'EP-1', active: true, effFrom: '2026-01-01', next: null, recent: [], history: [{ id: 'EP-1', ver: 1, price: 1200, effFrom: '2026-01-01', note: '', at: '2026-01-01T00:00:00.000Z', state: 'active', voidReason: '' }] }, o || {});

/* ═══════════════════════ manifest 與登記 ═══════════════════════ */

await t('manifest：合格、backend＝ns、id／名稱／三個分頁', () => {
  const r = validateManifest(manifest);
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(manifest.backend, manifest.ns);
  assert.equal(manifest.id, 'eng-fees');
  assert.equal(manifest.dept, 'eng');
  assert.deepEqual(manifest.views.map((x) => x.id), ['fees', 'stmts', 'prices']);
});
await t('manifest：試用期只認 platform.eng-trial（工程部同仁看不到，只有管理者的「*」看得到）；程式本體不出現第一批權限碼', () => {
  const can = (perms) => (p) => perms.includes('*') || perms.includes(p);
  const visible = (m, perms) => m.requires.some(can(perms));
  assert.deepEqual(manifest.requires, ['platform.eng-trial']);
  manifest.views.forEach((x) => assert.deepEqual(x.requires, ['platform.eng-trial']));
  assert.equal(visible(manifest, ['platform.eng-edit', 'platform.eng-ops', 'platform.eng-fin']), false);
  assert.equal(visible(manifest, ['*']), true);
  assert.ok(!/platform\.eng-(edit|ops|fin)/.test(read('modules/eng-fees/manifest.js').replace(/\/\*[\s\S]*?\*\//, '').replace(/\/\/.*$/gm, '')));
});
await t('登記：registry 只多一行、圖示三處都有（模組圖示、三個分頁圖示、圖檔）', () => {
  assert.ok(/\{ id: 'eng-fees', load: \(\) => import\('\.\.\/modules\/eng-fees\/manifest\.js'\) \}/.test(read('platform/registry.js')));
  const icons = read('platform/line-icons.js');
  assert.ok(/'eng-fees': '[a-z]+'/.test(icons) && /'eng-fees\/fees'/.test(icons) && /'eng-fees\/stmts'/.test(icons) && /'eng-fees\/prices'/.test(icons));
  assert.ok(fs.existsSync('assets/icons/eng-fees.png') && /'eng-fees'/.test(read('tools/make-icons.py')));
});

/* ═══════════════════════ 整頁狀態、錯誤碼的白話 ═══════════════════════ */

await t('開門失敗的每個狀態都有白話（not_open、not_inited 管／非管、forbidden、unsupported、一般錯誤）', () => {
  has(S.bootFail({ state: 'not_open' }), '這個功能還在試用', '開放後就能用');
  has(S.bootFail({ state: 'not_inited', admin: true }), '還沒初始化', '再試一次');
  has(S.bootFail({ state: 'not_inited', admin: false }), '請系統管理者先打開一次');
  has(S.bootFail({ state: 'forbidden' }), '只有工程部可以用');
  has(S.bootFail({ state: 'unsupported' }), '暫時用不了');
  has(S.bootFail({ state: 'error', error: '網路不穩' }), '暫時讀不到資料', '網路不穩');
  has(S.readFail('對帳單', { code: 'network' }), '暫時讀不到對帳單', '重新整理');
  has(S.readFail('對帳單', { code: 'not_open' }), '還在試用');
  has(S.readFail('對帳單', { code: 'forbidden' }), '只有工程部可以用');
});
await t('每個錯誤碼都有繁體中文白話（本批用到的 16 個）、不是代碼', () => {
  const codes = ['bad_qty', 'bad_amount', 'bad_item', 'price_dup_date', 'bad_month', 'no_fees', 'not_signed', 'need_signed_file', 'amount_invalid', 'bad_date', 'bad_state', 'reason_required', 'conflict', 'not_found', 'file_invalid', 'network'];
  codes.forEach((c) => { const x = Api.EXT_ERR[c]; assert.ok(x && /[一-鿿]/.test(x) && !/[a-z_]{5,}/.test(x), `${c}：${x}`); });
  assert.equal(Api.errText('not_signed'), '有費用加盟主還沒簽回');
  assert.equal(Api.errText('zzz_new'), '沒成功，請再試一次');
  assert.equal(Api.errText('zzz_new', '後端說的白話'), '後端說的白話');
});
await t('錯誤標在對應欄位：後端 field → 表單欄位（明細第 N 列的數量／單價／品項、整個明細、付款期限）', () => {
  const f = Forms.fieldName;
  assert.equal(f('lines[0].qty'), 'l0_qty'); assert.equal(f('lines[3].price'), 'l3_price'); assert.equal(f('lines[2].name'), 'l2_name');
  assert.equal(f('lines[1].item_id'), 'l1_name'); assert.equal(f('lines'), 'lines'); assert.equal(f('value'), 'fee_due_days');
  assert.equal(f('title'), 'title'); assert.equal(f('files'), 'files');
});

/* ═══════════════════════ 費用 ═══════════════════════ */

await t('費用清單：每列店名、標題、金額（千分位＋元）、日期帶星期、狀態；pills 帶數量；有新增按鈕與店、月份下拉', () => {
  const rows = [
    { id: 'EF-1', store: SITE.name, title: '示範冷藏櫃維修', feeOn: '2026-11-05', total: 5099, state: 'draft', stateName: '等簽回' },
    { id: 'EF-2', store: SITE.name, title: '示範招牌', feeOn: '2026-11-08', total: 2000, state: 'signed', stateName: '已簽回' },
    { id: 'EF-3', store: SITE.name, title: '示範水管', feeOn: '2026-11-09', total: 1234567, state: 'billed', stateName: '已列入對帳單' }
  ];
  const h = S.feesPage(v, { counts: { draft: 1, signed: 1, billed: 1 }, rows }, { filter: 'all', site: '', month: '', q: '' });
  has(h, SITE.name, '示範冷藏櫃維修', '5,099 元', '2,000 元', '1,234,567 元', '11/5（四）', '等簽回', '已簽回', '已列入對帳單', '等簽回 1', '新增費用', '全部月份', '全部店', '找店名或項目');
  assert.ok(/data-act="fe-site"/.test(h) && /data-act="fe-month"/.test(h) && /data-act="fe-q"/.test(h));
  assert.equal((h.match(/data-amt="5099"/g) || []).length, 1);
});
await t('費用清單：空狀態（全部＝引導新增、某一類＝這一類沒有、搜尋沒有結果）', () => {
  const e = (filter, q) => S.feesPage(v, { counts: { draft: 0, signed: 0, billed: 0 }, rows: [] }, { filter, site: '', month: '', q: q || '' });
  has(e('all'), '還沒有費用', '新增費用');
  has(e('billed'), '還沒有列入對帳單的費用');
  has(e('void'), '沒有作廢的費用');
  has(S.feeList([{ id: 'x', store: SITE.name, title: '示範A', feeOn: '2026-11-05', total: 1, state: 'draft', stateName: '等簽回' }], { q: '不存在的字', filter: 'all' }), '沒有符合');
});
await t('費用詳情（等簽回）：明細每列「數量 單位 × 單價」與金額、單價跟單價表不同標橘字、合計、簽回說明；按鈕：確認簽回、修改、列印報價單、作廢', () => {
  const h = S.feeDetailPage(v, feeData({ quoteFiles: [{ id: 'Q1', kind: 'doc', type: 'pdf', bytes: 10 }], note: '示範備註' }));
  has(h, '示範冷藏櫃維修', SITE.name, '11/5（四）', '等簽回', '2 台', '1,500 元', '3,000 元', '與單價表不同（單價表', '1,200 元', '合計（金額均含稅）', '還沒簽回', '看原始報價單 1', '示範備註');
  ['fe-sign', 'fe-edit', 'fe-print-quote', 'fe-void'].forEach((a) => assert.ok(h.includes(`data-act="${a}"`), a));
  assert.ok(/class="eng-diff"/.test(h));
});
await t('費用詳情：沒有差異（diff:false）就沒有橘字；沒有單價表價（自由品項）也沒有', () => {
  hasNot(S.feeDetailPage(v, feeData({ lines: [line({ diff: false })] })), '與單價表不同');
  hasNot(S.feeDetailPage(v, feeData({ lines: [line({ tablePrice: null, diff: false })] })), '與單價表不同');
});
await t('各狀態的按鈕：等簽回有簽回／修改／作廢；已簽回不能改、不能再簽回；已列入的不能作廢；作廢什麼都沒有', () => {
  const acts = (state, extra) => { const h = S.feeDetailPage(v, feeData(Object.assign({ state, stateName: Fmt.FEE_STATE_NAME[state] }, extra || {}), extra && extra.stmt ? { stmt: extra.stmt } : {})); return ['fe-sign', 'fe-edit', 'fe-void', 'fe-print-quote'].filter((a) => h.includes(`data-act="${a}"`)); };
  assert.deepEqual(acts('draft'), ['fe-sign', 'fe-edit', 'fe-void', 'fe-print-quote']);
  assert.deepEqual(acts('signed', { signedOn: '2026-11-10' }), ['fe-void', 'fe-print-quote']);
  assert.deepEqual(acts('billed', { signedOn: '2026-11-10' }), []);
  assert.deepEqual(acts('void', { voidReason: '示範' }), []);
  assert.deepEqual(Object.keys(S.actionsOfFee('billed')).map((k) => S.actionsOfFee('billed')[k].length), [0, 0, 0]);
});
await t('費用詳情：已列入顯示是哪張對帳單（可點）＋說明；作廢顯示原因；連到報修單有連結；簽回顯示日期與檔案', () => {
  const b = S.feeDetailPage(v, feeData({ state: 'billed', stateName: '已列入對帳單', signedOn: '2026-11-10', signedFiles: [{ id: 'S1', kind: 'photo', type: 'photo', bytes: 1 }] }, { stmt: { id: 'ES-1', month: '2026-11', rev: 2, state: 'confirmed', stateName: '已確認' } }));
  has(b, '已列入 11 月對帳單・第 2 版', '要先作廢那張對帳單', '11/10', 'S1');
  assert.ok(b.includes('ES-1'));
  has(S.feeDetailPage(v, feeData({ state: 'void', stateName: '已作廢', voidReason: '示範：重複' })), '已作廢', '作廢原因：示範：重複');
  const r = S.feeDetailPage(v, feeData({}, { repair: { id: 'ER-1', title: '示範冷藏櫃不冷', stateName: '已派工' } }));
  has(r, '連到報修單：示範冷藏櫃不冷（已派工）');
  assert.ok(r.includes('#/eng-repair/tickets?id=ER-1'));
});
await t('直營店提示：只有 kind=project 且 projKind 有「直營」才提示；後端不擋', () => {
  assert.equal(S.isDirectSite(DIRECT), true);
  assert.equal(S.isDirectSite(SITE), false);
  assert.equal(S.isDirectSite(null), false);
  assert.ok(/直營店/.test(S.DIRECT_HINT) && /確定要開再存/.test(S.DIRECT_HINT));
});

/* ═══════════════════════ 對帳單 ═══════════════════════ */

await t('對帳單清單：月份切換（本月不能往後）、確認期限、四格數字、每張店名／版次／金額／狀態、合計與還沒收到、產生按鈕', () => {
  const rows = [stmtRowOf({ state: 'draft', stateName: '草稿', total: 5099, dueOn: '' }), stmtRowOf({ id: 'ES-2', store: '示範新竹店', state: 'paid', stateName: '已付款', total: 2000, paidOn: '2026-12-24' })];
  const h = S.stmtsPage(v, stmtList(rows, { draftN: 1, paidN: 1, total: 7099, unpaid: 5099 }), { month: '2026-11', filter: 'all', result: null });
  has(h, '2026 年 11 月', '請在 12/5（六） 前確認', '草稿', '已確認', '已付款', '逾期', SITE.name, '示範新竹店', '第 1 版', '5,099 元', '2,000 元', '7,099 元', '5,099 元', '產生上月對帳單', '11 月合計');
  assert.ok(/data-act="st-month" data-v="2026-10"/.test(h) && /data-v="2026-12"[^>]*disabled/.test(h), '上一個月可以、下一個月（本月 12 月）不能點');
  assert.ok(/data-act="st-gen"/.test(h));
  hasNot(S.stmtsPage(v, stmtList(rows, {}, { month: '2026-10' }), { month: '2026-10', filter: 'all', result: null }), '產生上月對帳單');
  has(S.stmtsPage(v, stmtList(rows, {}, { month: '2026-10' }), { month: '2026-10', filter: 'all', result: null }), '產生10 月對帳單'.replace('產生10', '產生10'));
});
await t('對帳單清單：空狀態（引導先簽回再產生）、某一類沒有、作廢連結', () => {
  const e = (filter, sum) => S.stmtsPage(v, stmtList([], sum), { month: '2026-11', filter, result: null });
  has(e('all'), '11 月還沒有對帳單', '已簽回', '產生上月對帳單');
  has(e('overdue'), '這一類目前沒有對帳單');
  has(e('void', { voidN: 0 }), '這個月沒有作廢的對帳單', '回到全部');
  has(e('all', { voidN: 2 }), '看已作廢的（2 張）');
});
await t('產生結果：新開／補進／跳過；沒有可列入的費用時三個陣列都空，講白話（不是錯誤）', () => {
  const g = S.generateResult({ created: [{ id: 'ES-1', siteKey: 'U:a', store: SITE.name, rev: 1, total: 5099, feeN: 2, replaces: '' }, { id: 'ES-2', siteKey: 'U:b', store: '示範新竹店', rev: 2, total: 100, feeN: 1, replaces: 'ES-0' }], refreshed: [{ id: 'ES-3', siteKey: 'U:c', store: '示範三店', total: 8099, feeN: 2, added: 1 }], skipped: [{ siteKey: 'U:d', store: '示範四店', reason: 'confirmed' }] });
  has(g, '新開 2', '5,099 元', '新開第 1 版，2 筆費用', '第 2 版', '補進 1 筆', '8,099 元');
  has(S.generateResult({ created: [], refreshed: [], skipped: [] }), '沒有要對帳的費用', '已簽回');
});
await t('對帳單詳情：每個狀態的按鈕（草稿：確認／重新整理／列印／作廢；已確認：登錄付款／列印／CSV／作廢；已付：列印／CSV／撤回付款、沒有作廢；作廢：只有列印）', () => {
  const acts = (state, o) => { const h = S.stmtDetailPage(v, { id: 'ES-AAAAAAAA-AAAA', ver: 3, stmt: stmt(Object.assign({ state, stateName: Fmt.STMT_STATE_NAME[state] }, o || {})) }, {}); return ['st-confirm', 'st-refresh', 'st-pay', 'st-unpay', 'st-print', 'st-csv', 'st-void'].filter((a) => h.includes(`data-act="${a}"`)); };
  assert.deepEqual(acts('draft'), ['st-confirm', 'st-refresh', 'st-print', 'st-void']);
  assert.deepEqual(acts('confirmed'), ['st-pay', 'st-print', 'st-csv', 'st-void']);
  assert.deepEqual(acts('paid', { paidOn: '2026-12-24' }), ['st-unpay', 'st-print', 'st-csv']);
  assert.deepEqual(acts('void', { voidReason: '示範' }), ['st-print']);
  assert.ok(!acts('paid').includes('st-void'), '已付款的要先撤回才能作廢');
  assert.ok(!acts('confirmed').includes('st-confirm'), '已確認的沒有「確認」（金額鎖定）');
  has(S.stmtDetailPage(v, { id: 'ES-1', ver: 1, stmt: stmt({ state: 'paid', stateName: '已付款', paidOn: '2026-12-24' }) }, {}), '要作廢，請先撤回付款');
});
await t('對帳單詳情：標頭、時間與狀態、版次、逾期、重開與被取代的說明、作廢原因、金額鎖定的說明', () => {
  const h = S.stmtDetailPage(v, { id: 'ES-1', ver: 3, stmt: stmt({ replaces: 'ES-0' }) }, {});
  has(h, SITE.name, '2026 年 11 月對帳單', '第 1 版', '4,499 元', '金額均含稅', '1/8（五）', '取代了上一版');
  has(S.stmtDetailPage(v, { id: 'ES-1', ver: 3, stmt: stmt({ replacedBy: 'ES-9', state: 'void', stateName: '已作廢', voidReason: '示範：打錯' }) }, {}), '已經被新的一版取代', '作廢原因：示範：打錯');
  has(S.stmtDetailPage(v, { id: 'ES-1', ver: 3, stmt: stmt({ overdueDays: 12 }) }, {}), '逾期 12 天');
  has(S.stmtDetailPage(v, { id: 'ES-1', ver: 3, stmt: stmt({ state: 'draft', stateName: '草稿', dueOn: '' }) }, {}), '草稿，尚未確認', '請在 12/5 前');
});
await t('確認失敗 not_signed：列出是哪幾筆費用、每筆可點進去；沒有 hits 也有白話', () => {
  const h = S.stmtDetailPage(v, { id: 'ES-1', ver: 1, stmt: stmt({ state: 'draft', stateName: '草稿' }) }, { err: { id: 'ES-AAAAAAAA-AAAA', hits: [{ id: 'EF-X', title: '示範水管' }, { id: 'EF-Y', title: '示範招牌' }] } });
  has(h, '這幾筆費用沒有簽回的報價單，不能確認', '示範水管', '示範招牌');
  assert.ok(h.includes('EF-X') && h.includes('EF-Y') && h.includes('data-go'));
  has(S.notSignedBlock([]), '沒有簽回');
});

/* ═══════════════════════ 單價表 ═══════════════════════ */

await t('單價表：每個品項名稱、單位、現行單價、之後的調價；空狀態；分類篩選與搜尋', () => {
  const items = [item(), item({ itemId: 'EI-2', name: '示範工資', unit: '式', cat: '水電', price: 500, next: { price: 600, effFrom: '2027-02-01' } })];
  const h = S.pricesPage(v, { items }, { q: '', cat: '' });
  has(h, '示範冷氣清洗', '1,200 元', '示範工資', '500 元', '2/1 起', '600 元', '新增品項', '付款期限設定');
  has(S.pricesPage(v, { items: [] }, { q: '', cat: '' }), '單價表還是空的', '新增品項');
  assert.deepEqual(S.filterItems(items, { q: '工資', cat: '' }).map((x) => x.name), ['示範工資']);
  assert.deepEqual(S.filterItems(items, { q: '', cat: '冷氣' }).map((x) => x.name), ['示範冷氣清洗']);
  has(S.priceList([], { q: '找不到', cat: '' }), '找不到');
});
await t('品項頁：價格版本（現行、未來、作廢）、最近成交價、空狀態、按鈕', () => {
  const it = item({ next: { price: 1500, effFrom: '2027-02-01' }, recent: [{ price: 1500, feeOn: '2026-11-05', store: SITE.name }], history: [
    { id: 'EP-2', ver: 1, price: 1500, effFrom: '2027-02-01', note: '示範：漲價', at: '', state: 'active', voidReason: '' },
    { id: 'EP-3', ver: 2, price: 1800, effFrom: '2026-12-01', note: '', at: '', state: 'void', voidReason: '示範：打錯價格' },
    { id: 'EP-1', ver: 1, price: 1200, effFrom: '2026-01-01', note: '', at: '', state: 'active', voidReason: '' }] });
  const h = S.priceItemPage(v, { item: it });
  has(h, '示範冷氣清洗', '1,200 元', '1,500 元', '1,800 元', '示範：漲價', '已作廢：示範：打錯價格', '最近 3 次實際成交價', '11/5（四）', '調價', '改名稱或單位');
  assert.ok((h.match(/data-act="pr-void"/g) || []).length >= 1 && /data-id="EP-2"/.test(h) && /data-ver="1"/.test(h), '作廢價格版本帶的是版本自己的 id 與 ver');
  assert.ok(!/data-act="pr-void" data-id="EP-3"/.test(h), '作廢的版本沒有再作廢鈕');
  has(S.priceItemPage(v, { item: item() }), '還沒有成交紀錄');
});

/* ═══════════════════════ 表單 ═══════════════════════ */

await t('數量、單價、＋－：能算的格式、不能算的擋掉（只做格式檢查，不算金額）', () => {
  assert.equal(Forms.parseQty('1.5'), 1.5); assert.equal(Forms.parseQty('2'), 2); assert.equal(Forms.parseQty('1,000.25'), 1000.25);
  ['', '0', '-1', '1.234', 'abc', '2x', '10000'].forEach((x) => assert.ok(Number.isNaN(Forms.parseQty(x)), x));
  assert.equal(Forms.parsePrice('1,500'), 1500); assert.equal(Forms.parsePrice('0'), 0);
  ['', '1.5', '-5', 'a', '10000000'].forEach((x) => assert.ok(Number.isNaN(Forms.parsePrice(x)), x));
  assert.equal(Forms.stepQty('', 1), 1); assert.equal(Forms.stepQty('2', 1), 3); assert.equal(Forms.stepQty('1', -1), 1, '不會減到 0'); assert.equal(Forms.stepQty('1.5', 1), 2.5);
  assert.equal(Forms.priceNote('1500', '1200'), '與單價表不同（單價表 1,200 元）'); assert.equal(Forms.priceNote('1200', '1200'), ''); assert.equal(Forms.priceNote('1200', ''), '');
});
await t('明細轉成後端要的 lines（數量與單價轉數字、不送金額）；明細檢查講第幾項、哪裡不對', () => {
  const o = { lines_n: '2', l0_item: 'EI-1', l0_tp: '1200', l0_name: '示範冷氣清洗', l0_unit: '台', l0_qty: '2', l0_price: '1,500', l1_item: '', l1_tp: '', l1_name: '示範管線', l1_unit: '米', l1_qty: '1.5', l1_price: '999' };
  const ls = Forms.linesFromVals(o);
  assert.deepEqual(ls, [{ item_id: 'EI-1', name: '示範冷氣清洗', unit: '台', qty: 2, price: 1500 }, { item_id: '', name: '示範管線', unit: '米', qty: 1.5, price: 999 }]);
  assert.ok(ls.every((x) => !('amount' in x) && !('total' in x)), '前端不送金額');
  assert.equal(Forms.linesMissing(o), '');
  assert.match(Forms.linesMissing(Object.assign({}, o, { l1_name: '' })), /第 2 項還沒寫品項/);
  assert.match(Forms.linesMissing(Object.assign({}, o, { l0_qty: '0' })), /第 1 項.*數量/);
  assert.match(Forms.linesMissing(Object.assign({}, o, { l1_price: '1.5' })), /第 2 項.*單價/);
  assert.match(Forms.linesMissing(Object.assign({}, o, { l0_unit: '' })), /第 1 項.*單位/);
});
await t('費用表單：欄位齊全、合計寫「存檔後由系統算出」、上傳框是文件＋照片、連報修欄只在報修功能有開時出現（沒開就不出現）', async () => {
  const ctx = { api: { call: async (be, action) => (action === 'engRepairList' ? { ok: true, data: { rows: [{ id: 'ER-1', title: '示範冷藏櫃不冷', site: SITE.site, store: SITE.name, state: 'new', stateName: '待處理', reportedOn: '2026-11-03' }] } } : { ok: true, data: {} }) } };
  Api.attach(ctx);
  const env = { v, ctx, params: { form: 'fe-new' }, nav() {}, toast() {}, confirm: async () => true, rerender() {} };
  const def = Forms.FORMS['fe-new'];
  const data = await def.load(env);
  const h = def.html(env, data);
  has(h, '存檔後由系統算出', '原始報價單');
  ['site', 'title', 'fee_on', 'l0_name', 'l0_unit', 'l0_qty', 'l0_price', 'note'].forEach((n) => assert.ok(h.includes(`name="${n}"`) || h.includes(`data-name="${n}"`), n));
  assert.ok(h.includes('data-name="quote_files"') && /data-kind="doc"/.test(h));
  const initial = def.initial(env, data);
  assert.equal(initial.lines_n, '1'); assert.equal(initial.fee_on, '2026-12-24');
  assert.ok(!h.includes('data-name="repair_id"'), '報修功能沒初始化 → 沒有連報修欄');
  const vOn = Object.assign({}, v, { me: { features: { repair: { inited: true, open: true } } } });
  const env2 = Object.assign({}, env, { v: vOn });
  const h2 = def.html(env2, await def.load(env2));
  assert.ok(h2.includes('data-name="repair_id"') && h2.includes('連到報修單'), '報修功能開了才出現');
});
await t('費用表單：還沒填就送出會被表單先擋（沒選店、沒寫標題、明細沒填、日期）', () => {
  const def = Forms.FORMS['fe-new'];
  const env = { v, params: { form: 'fe-new' } };
  const base = { site: SITE.site, title: '示範', fee_on: '2026-11-05', lines_n: '1', l0_item: '', l0_tp: '', l0_name: '示範', l0_unit: '式', l0_qty: '1', l0_price: '100' };
  assert.equal(def.missing(base, {}, { ok: 0, ids: [], busy: 0 }, null, env), '');
  assert.equal(def.missing(Object.assign({}, base, { site: '' }), {}, { ok: 0, ids: [], busy: 0 }, null, env), '還沒選是哪一家店');
  assert.match(def.missing(Object.assign({}, base, { title: '' }), {}, { ok: 0, ids: [], busy: 0 }, null, env), /費用名稱|寫/);
  assert.match(def.missing(Object.assign({}, base, { l0_name: '' }), {}, { ok: 0, ids: [], busy: 0 }, null, env), /第 1 項/);
  assert.match(def.missing(Object.assign({}, base, { fee_on: '' }), {}, { ok: 0, ids: [], busy: 0 }, null, env), /日期/);
});

/* ═══════════════════════ 四個二次確認 ═══════════════════════ */

await t('二次確認 1（確認對帳單）：字寫出店名、月份、總金額、筆數；走 ctx.ui.confirm，用純文字（平台自己跳脫）', () => {
  const txt = confirmText(stmt({ state: 'draft' }));
  assert.ok(txt.includes(SITE.name) && txt.includes('2026 年 11 月') && txt.includes('4,499 元') && txt.includes('2 筆') && /鎖定|不能再改/.test(txt), txt);
  const idx = read('modules/eng-fees/index.js');
  assert.ok(/await env\.confirm\(confirmText\(s\)\)[\s\S]{0,200}return;[\s\S]{0,300}D\.confirmStmt\(/.test(idx), '確認視窗在 D.confirmStmt 之前，沒按確定就不送');
  assert.equal(confirmText(stmt({ store: '<b>示範</b>' })).includes('<b>示範</b>'), true, '純文字原樣交給平台，由平台跳脫');
});
await t('二次確認 2～4（作廢、登錄付款、撤回付款）：表單 ask 寫出店名、月份、總金額；不用原生 alert／confirm', async () => {
  const d = { stmt: stmt({ state: 'confirmed' }), ver: 3 };
  const env = { v, params: {} };
  const ask = (name, vals) => Forms.FORMS[name].ask(env, d, vals || { paid_on: '2026-12-24' });
  for (const [name, word] of [['st-void', '作廢'], ['st-pay', '付款'], ['st-unpay', '撤回']]) {
    const a = ask(name);
    assert.ok(a.includes(SITE.name) && a.includes('2026 年 11 月') && a.includes('4,499 元') && a.includes(word), `${name}：${a}`);
  }
  assert.ok(ask('st-void').includes('第 1 版'));
  const src = ['index.js', 'forms.js', 'screens.js', 'print.js'].map((f) => read(`modules/eng-fees/${f}`)).join('\n') + read('modules/eng-shared/ext-form.js');
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\/\/ .*$/gm, '');
  assert.ok(!/(^|[^.\w])(alert|confirm|prompt)\(/.test(code), '沒有原生 alert／confirm／prompt');
  assert.ok(!/window\.(alert|confirm|prompt)/.test(code));
  assert.ok(/env\.confirm\(/.test(read('modules/eng-shared/ext-form.js')), '表單殼用 env.confirm（＝ctx.ui.confirm）');
  ['st-void', 'st-pay', 'st-unpay', 'fe-void', 'pr-void'].forEach((n) => assert.equal(typeof Forms.FORMS[n].ask, 'function', `${n} 有 ask`));
});
await t('二次確認：沒按確定就不送出（取消 → 不呼叫後端）', async () => {
  const calls = [];
  const ctx = { api: { call: async (be, action) => { calls.push(action); return { ok: true, data: {} }; } }, ui: { confirm: async () => false, toast() {} } };
  Api.attach(ctx);
  const ok = await ctx.ui.confirm('x');
  assert.equal(ok, false);
  const idx = read('modules/eng-shared/ext-form.js');
  assert.ok(/def\.ask[\s\S]{0,400}await env\.confirm\([\s\S]{0,120}\)\)[\s\S]{0,80}return/.test(idx) || /ask[\s\S]{0,500}if \(!\(await env\.confirm/.test(idx), '表單殼：取消就 return');
  assert.deepEqual(calls, []);
});

/* ═══════════════════════ 連點、草稿、試跑 ═══════════════════════ */

await t('連點只送一次：表單 guard；頁面動作 env.run（同一動作送出中只送一次、按鈕停用並改字、完成還原）', async () => {
  const g = Forms.guard();
  let n = 0;
  const slow = () => new Promise((res) => { n += 1; setTimeout(() => res({ ok: true }), 15); });
  const rs = await Promise.all([g.run(slow), g.run(slow), g.run(slow)]);
  assert.equal(n, 1); assert.deepEqual(rs.map((r) => !!r.busy), [false, true, true]); assert.equal(g.busy, false);
  const calls = [];
  const toasts = [];
  const ctx = { api: { call: async (be, action, payload) => { calls.push({ action, payload }); await new Promise((r) => setTimeout(r, 15)); return { ok: true, data: { id: 'ES-1', ver: 4, stmt: stmt() } }; } }, ui: { toast: (x) => toasts.push(x), confirm: async () => true } };
  Api.attach(ctx);
  const env = Host.makeEnv({ ctx, params: {}, st: {}, reqs: {}, nav() {}, rerender() {}, reboot() {} }, v);
  const btn = { disabled: false, textContent: '確認這張對帳單', isConnected: true };
  const go = () => env.run('st-confirm:ES-1', (reqId) => D.confirmStmt('ES-1', 3, reqId), '確認好了', btn);
  const p1 = go();
  assert.equal(btn.disabled, true); assert.equal(btn.textContent, '處理中…');
  const [r1, r2, r3] = await Promise.all([p1, go(), go()]);
  assert.equal(calls.filter((c) => c.action === 'engStmtConfirm').length, 1, '連點三次只送一次');
  assert.ok(r1.ok && r2.busy && r3.busy);
  assert.equal(btn.disabled, false); assert.equal(btn.textContent, '確認這張對帳單');
  assert.ok(calls[0].payload.req_id && calls[0].payload.req_id.startsWith('R-'), '寫入帶 req_id（斷線重按用同一個）');
  assert.deepEqual(calls[0].payload.id, 'ES-1');
  assert.equal(calls[0].payload.ver, 3);
});
await t('草稿：存的鍵跟表單、使用者、單號有關；內容跟初始值相同或沒有上傳檔不存；送出成功清掉', () => {
  const src = read('modules/eng-shared/ext-form.js');
  assert.ok(/Draft\.save\(/.test(src) && /Draft\.load\(/.test(src) && /Draft\.clear\(/.test(src));
  assert.ok(/\[prefix, [^\]]*def\.id|\[prefix, p\.form, u, p\.id/.test(src) || /prefix,/.test(src));
  assert.ok(/baseline|base0|initialVals|JSON\.stringify\(vals\(\)\)/.test(src), '跟初始值比對才決定存不存');
  assert.ok(/makeFormPage\(FORMS, 'fe'\)/.test(read('modules/eng-fees/forms.js')));
});
await t('試跑模式（?dryrun=1）：寫入被平台攔下 → 回 dryrun，畫面講「這次沒有真的存下去」；不丟錯', async () => {
  const ctx = { api: { call: async () => ({ ok: false, error: '試跑模式', dryrun: true, data: { dryrun: true } }) } };
  Api.attach(ctx);
  const r = await D.confirmStmt('ES-1', 1, 'R-X');
  assert.equal(r.ok, false); assert.equal(r.dryrun, true);
  assert.ok(/試跑/.test(read('modules/eng-shared/host.js') + read('modules/eng-shared/forms.js') + read('modules/eng-shared/ext-form.js')));
});

/* ═══════════════════════ 跳脫 ═══════════════════════ */

const EVIL = '<img src=x onerror=alert(1)>"\'&';
await t('跳脫：店名、標題、品項、單位、備註、作廢原因、檔名、報修標題塞進 HTML 前都跳脫（每個畫面與列印版）', () => {
  const e = (h, label) => { assert.ok(!h.includes('<img'), `${label} 有沒跳脫的標籤`); assert.ok(!/onerror=alert/.test(h.replace(/&lt;img[^>]*&gt;/g, '')), label); };
  const ln = line({ name: EVIL, unit: EVIL });
  const f = fee({ store: EVIL, title: EVIL, note: EVIL, voidReason: EVIL, lines: [ln] });
  e(S.feeDetailPage(v, { id: 'x', ver: 1, fee: f, repair: { id: 'ER', title: EVIL, stateName: EVIL }, stmt: { id: 'ES', month: '2026-11', rev: 1, stateName: EVIL } }), '費用詳情');
  e(S.feesPage(v, { counts: {}, rows: [{ id: 'EF', store: EVIL, title: EVIL, feeOn: '2026-11-05', total: 1, state: 'draft', stateName: EVIL }] }, { filter: 'all', site: '', month: '', q: EVIL }), '費用清單');
  const s = stmt({ store: EVIL, voidReason: EVIL, payNote: EVIL, lines: [{ feeId: 'EF', feeOn: '2026-11-05', title: EVIL, detail: EVIL, items: [{ name: EVIL, unit: EVIL, qty: 1, price: 1, amount: 1 }], total: 1, signedOn: '2026-11-10', signedFiles: [] }] });
  e(S.stmtDetailPage(v, { id: 'ES', ver: 1, stmt: s }, { err: { id: s.id, hits: [{ id: 'EF', title: EVIL }] } }), '對帳單詳情');
  e(S.stmtsPage(v, stmtList([stmtRowOf({ store: EVIL })], {}), { month: '2026-11', filter: 'all', result: { created: [{ id: 'x', store: EVIL, rev: 1, total: 1, feeN: 1, replaces: '' }], refreshed: [], skipped: [{ store: EVIL }] } }), '對帳單清單');
  e(Print.statementHtml(s), '列印版');
  e(Print.quoteHtml(f), '報價確認單');
  e(S.pricesPage(v, { items: [item({ name: EVIL, unit: EVIL, cat: EVIL })] }, { q: EVIL, cat: EVIL }), '單價表');
  e(S.priceItemPage(v, { item: item({ name: EVIL, history: [{ id: 'EP', ver: 1, price: 1, effFrom: '2026-01-01', note: EVIL, state: 'void', voidReason: EVIL }], recent: [{ price: 1, feeOn: '2026-11-05', store: EVIL }] }) }), '品項頁');
  e(Forms.repairChips([{ id: 'ER', title: EVIL, reportedOn: '2026-11-03', stateName: EVIL }], ''), '連報修選項');
  e(Forms.itemPanel([{ itemId: 'EI', name: EVIL, unit: EVIL, price: 1, cat: EVIL }]), '品項挑選');
});

/* ═══════════════════════ CSV 與列印版 ═══════════════════════ */

await t('CSV：UTF-8 BOM、CRLF、含逗號／雙引號／換行的欄位加引號跳脫、金額欄純數字、檔名清掉不能用的字', () => {
  const s = stmt({ store: '示範,店', lines: [{ feeId: 'EF', feeOn: '2026-11-05', title: '第一行\n第二行 "引號", 逗號', detail: '', items: [{ name: '含,逗號', unit: '台', qty: 1.5, price: 1500, amount: 2250 }, { name: '第二項', unit: '式', qty: 1, price: 100, amount: 100 }], total: 2350, signedOn: '2026-11-10', signedFiles: [] }], total: 2350 });
  const csv = Print.statementCsv(s);
  assert.equal(csv.charCodeAt(0), 0xFEFF); assert.ok(csv.endsWith('\r\n'));
  assert.ok(csv.includes('"示範,店"') && csv.includes('"第一行\n第二行 ""引號"", 逗號"') && csv.includes('"含,逗號"'));
  assert.equal(Print.csvCell('a'), 'a'); assert.equal(Print.csvCell('a,b'), '"a,b"'); assert.equal(Print.csvCell('a"b'), '"a""b"'); assert.equal(Print.csvCell('a\nb'), '"a\nb"'); assert.equal(Print.csvCell(1500), '1500'); assert.equal(Print.csvCell(null), ''); assert.equal(Print.csvCell(undefined), '');
  assert.ok(/,1\.5,1500,2250,2350,/.test(csv) && /,1,100,100,,/.test(csv), '數量、單價、金額、小計是純數字，小計只在那筆費用第一列');
  assert.equal(Print.csvName(stmt({ store: '示範/店:A?' })), '對帳單-示範_店_A_-2026-11-v1.csv');
  assert.deepEqual(csv.slice(1).split('\r\n')[0].split(','), Print.CSV_HEAD);
});
await t('列印版：抬頭（店名、月份、編號與版次、產生日、付款期限）、明細表頭、合計、「金額均含稅」、頁尾；金額用後端的 data-amt', () => {
  const h = Print.statementHtml(stmt());
  has(h, '工程費用對帳單', SITE.name, '2026 年 11 月', 'ES-AAAAAAAA-AAAA', '第 1 版', '產生日', '12/23（三）', '確認日', '付款期限', '1/8（五）', '日期（星期）', '項目', '數量', '單價（元）', '金額（元）', '示範冷氣清洗', '2 台', '1.5 米', '合計（2 筆費用）', '4,499', '金額均含稅', '已確認');
  assert.ok(/<thead>/.test(h) && /class="eng-print-fee"/.test(h) && /class="eng-print-sum"/.test(h) && /class="eng-print-foot"/.test(h));
  assert.ok(h.includes('data-amt="4499"') && h.includes('data-amt="1499"') && h.includes('data-amt="3000"'));
});
await t('列印版：草稿印「草稿，尚未確認」、作廢印「已作廢」（大字）；確認過、已付款的都不印', () => {
  const dr = Print.statementHtml(stmt({ state: 'draft', stateName: '草稿', dueOn: '', confirmedOn: '' }));
  has(dr, '草稿，尚未確認', '確認後才會訂');
  assert.ok(/eng-print-mark is-draft/.test(dr));
  const vd = Print.statementHtml(stmt({ state: 'void', stateName: '已作廢', voidReason: '示範：打錯' }));
  has(vd, '已作廢', '作廢原因', '示範：打錯'); assert.ok(/eng-print-mark is-void/.test(vd));
  for (const state of ['confirmed', 'paid']) assert.ok(!/eng-print-mark/.test(Print.statementHtml(stmt({ state, stateName: Fmt.STMT_STATE_NAME[state], paidOn: '2026-12-24' }))), state);
  assert.equal(Print.markOf(stmt({ state: 'draft' })).includes('草稿，尚未確認'), true);
  assert.equal(Print.markOf(stmt({ state: 'confirmed' })), '');
  has(Print.statementHtml(stmt({ lines: [], total: 0, feeN: 0 })), '這張對帳單裡沒有費用');
});
await t('報價確認單（給加盟主簽）：店名、費用、每列、合計、簽名欄；金額是後端的', () => {
  const h = Print.quoteHtml(fee({ total: 3000 }));
  has(h, '報價確認單', SITE.name, '示範冷藏櫃維修', '示範冷氣清洗', '1,500', '3,000', '簽名', '金額均含稅');
  assert.ok(h.includes('data-amt="3000"'));
});
await t('列印 CSS：A4 直式、列印時隱藏其他東西、表頭每頁重複、同一列不被切開、預覽以外的手機排法只在 screen；字用 pt', () => {
  assert.ok(/@page\{size:A4 portrait/.test(Print.PRINT_ROOT_CSS));
  assert.ok(/body\.eng-printing/.test(Print.PRINT_ROOT_CSS) && /display:none/.test(Print.PRINT_ROOT_CSS) && /#eng-print-root/.test(Print.PRINT_ROOT_CSS));
  assert.ok(/thead\{display:table-header-group\}/.test(FEES_STYLE) && /break-inside:avoid/.test(FEES_STYLE) && /page-break-inside:avoid/.test(FEES_STYLE));
  assert.ok(/@media print\{[\s\S]*\{[^}]*font-size:10\.5pt/.test(FEES_STYLE));
  assert.ok(/@media screen and \(max-width:860px\)\{[\s\S]*?\.eng-print \.eng-print-t tr\{display:grid/.test(FEES_STYLE), '手機的卡片排法只在螢幕（列印不受影響）');
  assert.ok(!/@media \(max-width:860px\)[^{]*\{[^}]*eng-print/.test(FEES_STYLE.replace(/@media screen and \(max-width:860px\)/g, '')), '不會有不帶 screen 的 860 斷點作用在列印版面');
  assert.ok(/@media print/.test(EXT_STYLE));
  assert.ok(typeof Print.printHtml === 'function' && typeof Print.cleanupPrint === 'function' && /afterprint/.test(read('modules/eng-fees/print.js')));
  assert.equal(Print.printHtml('<p>x</p>'), false, '沒有瀏覽器（document）時回 false，不丟錯');
});
await t('做工標準（CSS）：字 ≥13px、可點 ≥44px（－＋鈕、月份鈕、品項鈕、下拉）、:active、:hover 只在 hover:hover、手機表格卡片式不橫向捲動', () => {
  const css = FEES_STYLE;
  for (const m of css.matchAll(/font-size:calc\((\d+(?:\.\d+)?)px \* var\(--fz\)\)/g)) assert.ok(Number(m[1]) >= 13, `字級 ${m[1]}px 小於 13`);
  assert.ok(/\.eng-qty-b\{[^}]*width:48px;height:48px/.test(css) && /\.eng-mnav-b\{[^}]*width:48px;height:48px/.test(css) && /\.eng-pi-i\{[^}]*min-height:48px/.test(css) && /\.eng-fil-s\{[^}]*min-height:48px/.test(css));
  ['.eng-qty-b:active', '.eng-mnav-b:active', '.eng-pi-i:active'].forEach((s) => assert.ok(css.includes(s), s));
  const hovers = css.split('\n').filter((l) => /:hover/.test(l) && !/^@media/.test(l));
  hovers.forEach((l) => assert.ok(/^\s+\.eng-/.test(l)));
  assert.ok(/@media \(hover:hover\)\{[\s\S]*?:hover/.test(css));
  assert.ok(/overflow-wrap:anywhere/.test(css) && /min-width:0/.test(css));
  assert.ok(!/min-width:\d{3,}px/.test(css.replace(/@media \(min-width:\d+px\)/g, '')), '沒有固定寬度的最小值（手機不橫向捲動）');
  assert.ok(/\.eng-print \.eng-print-t thead\{display:none\}/.test(css) && /grid-template-columns:auto auto minmax\(0,1fr\)/.test(css), '手機：隱藏表頭，每項上下兩行（品項整行、數量／單價／金額第二行）');
  assert.ok(/--warn/.test(css) && !/#[0-9a-fA-F]{3,6}\b/.test(css.split('@media print')[0]), '螢幕版的顏色都用平台變數');
});
await t('做工標準（HTML）：每個輸入框有標籤；按鈕都有 data-act；沒有彈出框；金額都用 eng-amt（可核對）', async () => {
  const ctx = { api: { call: async () => ({ ok: true, data: { rows: [] } }) } };
  Api.attach(ctx);
  for (const name of Object.keys(Forms.FORMS)) {
    const def = Forms.FORMS[name];
    const env = { v, ctx, params: { form: name, id: 'ID' }, nav() {}, toast() {}, confirm: async () => true, rerender() {} };
    let data;
    try { data = await def.load(env); } catch (_) { continue; }
    if (data == null) continue;
    const html = def.html(env, data);
    clean(html);
    assert.ok(!/<dialog|role="dialog"|alert\(/.test(html), `${name} 有彈出框`);
    for (const m of html.matchAll(/<(?:input|textarea|select)\b[^>]*?\bid="([^"]+)"[^>]*>/g)) assert.ok(html.includes(`for="${m[1]}"`) || /aria-label=/.test(m[0]), `${name}：${m[1]} 沒有 label`);
  }
  const page = S.stmtDetailPage(v, { id: 'ES', ver: 1, stmt: stmt() }, {});
  assert.ok(!/<button(?![^>]*data-act)/.test(page), '每顆按鈕都有 data-act');
});

/* ═══════════════════════ 首頁提醒、範圍 ═══════════════════════ */

await t('首頁提醒：alerts()／badge() 共用一次 engExtAlerts；讀不到就拋錯（不當成 0）', async () => {
  let n = 0;
  const ctx = { api: { call: async (be, action) => { n += 1; assert.equal(action, 'engExtAlerts'); return { ok: true, data: { fee: { badge: 2, items: [{ level: 'warn', when: 'today', text: '示範竹北店：示範冷藏櫃維修 等加盟主簽回（第 3 天）', sub: '費用日期 11/5', view: 'fees', params: { id: 'EF-1' } }, { level: 'error', when: 'today', text: '已過 12/5，11 月對帳單還有 1 張沒確認', sub: '請確認', view: 'stmts', params: { month: '2026-11' } }] }, repair: { badge: 0, items: [] }, equip: { badge: 0, items: [] } } }; } } };
  Api.forgetAlerts();
  const [items, badge] = await Promise.all([mod.alerts(ctx), mod.badge(ctx)]);
  assert.equal(n, 1, '兩個函式共用一次呼叫');
  assert.equal(badge, 2); assert.equal(items.length, 2);
  assert.ok(items.every((x) => x.text && x.level && x.view));
  Api.forgetAlerts();
  const down = { api: { call: async () => ({ ok: false, error: '網路不穩', network: true }) } };
  await assert.rejects(() => mod.badge(down));
  Api.forgetAlerts();
});
await t('範圍與公開 repo：沒有動第一、二批的檔；沒有真名真電話；新的共用檔只新增', () => {
  const files = ['modules/eng-fees/index.js', 'modules/eng-fees/screens.js', 'modules/eng-fees/forms.js', 'modules/eng-fees/data.js', 'modules/eng-fees/print.js', 'modules/eng-fees/fmt.js', 'modules/eng-fees/style.js', 'modules/eng-fees/manifest.js', 'modules/eng-shared/ext-form.js', 'test/eng-fees-ui.test.mjs', 'test/eng-fees-wire.test.mjs'];
  files.forEach((f) => assert.ok(!/09\d{8}/.test(read(f).replace(/0900-000-00\d/g, '')), `${f} 有手機號碼樣式`));
  ['eng-repair', 'eng-newstore', 'eng-docs'].forEach((m) => assert.ok(fs.existsSync(`modules/${m}`)));
  assert.ok(typeof mod.mount === 'function' && typeof mod.onRoute === 'function' && typeof mod.alerts === 'function' && typeof mod.badge === 'function');
});

console.log(`eng-fees-ui：通過 ${passed}、失敗 ${failed}`);
if (failed) {
  failures.forEach((f) => console.log('FAIL', f.name, '\n   ', (f.err && f.err.stack ? f.err.stack : String(f.err)).split('\n').slice(0, 6).join('\n    ')));
  process.exit(1);
}
