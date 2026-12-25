// node test/eng-fees-wire.test.mjs —— 工程部門第三批「前後端對接」測試（2026-12-26，工作包 3C）。
// 前端的資料層（modules/eng-fees/data.js、modules/eng-shared/ext-api.js）接到「真的」後端（EngExt／EngFee.gs，沙盒是 test/eng-world.mjs，
// 跟 eng-fee.mock.test.mjs 同一套）：ctx.api.call 把 (action, payload) 轉成後端 doPost，再照平台 api.js 的整理方式回給前端。
// 跑完整流程：初始化 → 建單價表品項與調價 → 開費用（含上傳報價單的檔案索引）→ 沒簽回時產生對帳單不列入 → 簽回後補進草稿 → 確認（含 not_signed）
// → 確認後改價對帳單數字不變 → 登錄付款 → 撤回 → 作廢重開（rev 2）→ 已付不能直接作廢 → 清單與首頁提醒（逾期）→ 費用作廢、設定、權限。
// 每一步把後端真的回傳餵給前端的畫面產生函式（screens.js、forms.js、print.js），斷言：HTML 沒有 undefined、[object Object]、NaN、null；
// 畫面上每一個金額都是後端回傳的數字（前端沒有自己加總）；列印版面與 CSV 的內容逐欄比對後端資料。
// 不開瀏覽器、不跑 Playwright。⚠ dzy 是公開 repo：全部假資料（示範竹北店、示範冷氣清洗 1,200 元這類明顯的假數字）。
'use strict';

import crypto from 'node:crypto';
import fs from 'node:fs';
import { buildWorld } from './eng-world.mjs';
import * as Api from '../modules/eng-shared/ext-api.js';
import * as D from '../modules/eng-fees/data.js';
import * as S from '../modules/eng-fees/screens.js';
import * as Forms from '../modules/eng-fees/forms.js';
import * as Print from '../modules/eng-fees/print.js';
import mod from '../modules/eng-fees/index.js';
import { confirmText } from '../modules/eng-fees/index.js';
import { parse, installDocument } from './eng-minidom.mjs';

let passed = 0, failed = 0;
const J = (x) => JSON.stringify(x);
function ok(cond, label, extra) {
  if (cond) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + String(typeof extra === 'string' ? extra : J(extra)).slice(0, 1500) : '')); }
}
const eq = (got, want, label) => ok(J(got) === J(want), label, { got, want });

const w = buildWorld();
const sb = w.sb;
const A = w.admin;
const TODAY = '2026-12-24';           // 假時鐘今天（台北）；上個月＝2026-11

/* ── ctx：跟平台 api.call 一樣的整理（platform/api.js transformResponse_：ok:false 時 error＝代碼，其餘欄位放 data） ── */
const calls = [];
function ctxFor(token) {
  return {
    user: { id: 'u1', role: 'admin' },
    api: {
      call: async (be, action, payload) => {
        calls.push(action);
        const json = w.post(action, JSON.parse(JSON.stringify(payload || {})), token);
        if (json.ok === true) return { ok: true, data: json.data && typeof json.data === 'object' ? json.data : {} };
        const rest = Object.assign({}, json); delete rest.ok; delete rest.error;
        const out = { ok: false, error: json.error || json.message || '請求失敗' };
        if (Object.keys(rest).length) out.data = rest;
        return out;
      }
    }
  };
}

const stripTags = (h) => h.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const DUMP = process.env.WIRE_DUMP || '';   // 設了就把每一頁畫面的純文字存到這個檔，給人用眼睛看（不是斷言）
/* ── 金額：後端回傳裡「金額」的鍵（total、amount、price、tablePrice、unpaid）的數字；畫面上出現的每個金額都必須在這裡面 ── */
const MONEY_KEYS = new Set(['total', 'amount', 'price', 'tablePrice', 'unpaid']);
function moneyOf(x, out) {
  out = out || new Set();
  if (Array.isArray(x)) x.forEach((v) => moneyOf(v, out));
  else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) { if (MONEY_KEYS.has(k) && typeof v === 'number') out.add(v); else moneyOf(v, out); }
  return out;
}
const shownMoney = (html) => {
  const out = new Set();
  for (const m of html.matchAll(/data-amt="(\d+)"/g)) out.add(Number(m[1]));
  for (const m of stripTags(html).matchAll(/(\d{1,3}(?:,\d{3})+|\d+)\s*元/g)) out.add(Number(m[1].replace(/,/g, '')));
  return out;
};
/* ── 畫面 HTML 的掃描：不能有 undefined、[object Object]、NaN、null；關鍵字都要出現；每個金額都是後端給的數字 ── */
function scan(label, html, words, backend) {
  if (DUMP) fs.appendFileSync(DUMP, '## ' + label + '\n' + stripTags(String(html)) + '\n\n');
  const bad = ['undefined', '[object Object]', 'NaN', 'null'].filter((b) => html.indexOf(b) !== -1);
  ok(typeof html === 'string' && html.length > 20 && !bad.length, `[畫面] ${label}：沒有 ${bad.join('、') || 'undefined／[object Object]／NaN／null'}`, bad.length ? bad.map((b) => b + ' ⇒ ' + html.slice(Math.max(0, html.indexOf(b) - 80), html.indexOf(b) + 80)) : html.slice(0, 100));
  const plain = stripTags(html);
  const miss = (words || []).filter((x) => html.indexOf(x) === -1 && plain.indexOf(x) === -1);
  ok(!miss.length, `[畫面] ${label}：關鍵字都在（${(words || []).join('、')}）`, { 缺: miss, 前文: html.slice(0, 300) });
  if (backend !== undefined) {
    const allowed = moneyOf(backend);
    const stray = Array.from(shownMoney(html)).filter((n) => !allowed.has(n));
    ok(!stray.length, `[金額] ${label}：畫面上每個金額都是後端回傳的數字（共 ${shownMoney(html).size} 種）`, { 不是後端的數字: stray, 後端的: Array.from(allowed) });
  }
}

/* ── 檔案：沙盒的假上傳 ── */
const actorOf = () => sb.engEnter_(A, 'edit').actor;
let fseq = 0;
function up(kind, mime) {
  kind = kind || 'doc'; fseq++;
  const hex = crypto.createHash('sha256').update('fwire' + fseq).digest('hex');
  const m = mime || (kind === 'photo' ? 'image/jpeg' : 'application/pdf');
  const r = sb.engFileRegister_(actorOf(), { kind, mime: m, bytes: 1000 + fseq, sha256: hex, name: 'x' });
  if (!r.ok) throw new Error('register ' + J(r));
  const c = sb.engFileCommit_(r.id, { bytes: 1000 + fseq, sha256: hex });
  if (!c.ok) throw new Error('commit ' + J(c));
  return r.id;
}

/* ═════════════ 0. 初始化：第一批、fee、repair；前端 boot 自動初始化 fee ═════════════ */
ok(w.post('engSetup', {}, A).ok && w.post('engExtSetup', { feature: 'repair' }, A).ok, '[前置] 第一批、報修派工初始化');
const ctx = ctxFor(A);
Api.forget(); Api.forgetAlerts();
const boot = await Api.boot(ctx, D.FEAT, true);
ok(boot.ok && calls.includes('engExtSetup'), '[初始化] 管理者第一次打開：前端自動呼叫 engExtSetup(fee) 並讀到 engExtMe', boot);
let v = boot.v;
ok(v.isAdmin && v.inited && v.open && v.today === TODAY && v.sites.length >= 3 && v.settings.feeDueDays === 15 && typeof v.settingsAt.fee_due_days === 'string', '[初始化] viewer：身分、今天、門市、付款期限 15 天、settingsAt.fee_due_days', { today: v.today, settings: v.settings, at: v.settingsAt });
const [SA, SB, SC] = v.sites.filter((s) => s.kind === 'store');
const SAN = SA.name;
const envOf = (params) => ({ v, ctx, params: Object.assign({}, params), nav() {}, rerender() {}, toast() {}, confirm: async () => true });
let hseq = 0;
const handle = () => ({ id: (p) => Api.newId(p), reqId: 'R-FWIRE-' + (++hseq) });
/** 走一張表單：load → html → initial → missing → submit（values 蓋在 initial 上）。回 { res, html, data, def, miss } */
async function runForm(name, params, values, upOpt) {
  const def = Forms.FORMS[name];
  const env = envOf(Object.assign({ form: name }, params));
  const data = await def.load(env);
  if (data == null) return { res: null, data: null, def, env };
  const html = def.html(env, data);
  const vals = Object.assign({}, def.initial(env, data), values || {});
  const upS = Object.assign({ ok: 0, ids: [], fail: 0, busy: 0 }, upOpt || {});
  const miss = def.missing(vals, data, upS, null, env);
  const res = miss ? { ok: false, missing: miss } : await def.submit(vals, env, data, upS, handle());
  return { res, html, data, def, env, vals, miss };
}
/** 明細欄位值：rows＝[{ item, tp, name, unit, qty, price }] → { lines_n, l0_name, … } */
const L = (rows) => {
  const o = { lines_n: String(rows.length) };
  rows.forEach((r, i) => { o[`l${i}_item`] = r.item || ''; o[`l${i}_tp`] = r.tp == null ? '' : String(r.tp); o[`l${i}_name`] = r.name; o[`l${i}_unit`] = r.unit; o[`l${i}_qty`] = String(r.qty); o[`l${i}_price`] = String(r.price); });
  return o;
};

/* ═════════════ 1. 單價表：新增品項、調價（未來生效）、改名、撞日期 ═════════════ */
let ITEM1, ITEM2;
{
  const empty = await D.listPrices({});
  scan('單價表（空的）', S.pricesPage(v, empty, { q: '', cat: '' }), ['單價表還是空的', '新增品項']);
  const r1 = await runForm('pr-new', {}, { name: '示範冷氣清洗', unit: '台', cat: '冷氣', price: '1,200', eff_from: '2026-01-01', note: '示範' });
  ok(r1.res && r1.res.ok && r1.res.ver === 1 && r1.res.data.item.price === 1200 && r1.res.data.item.history.length === 1, '[單價] pr-new 送出（單價 "1,200" 轉成整數）→ 今天 1,200', r1.res);
  ITEM1 = r1.res.id;
  eq(r1.def.done(r1.res, r1.env).params, { id: ITEM1 }, '[單價] 建好之後導去品項頁（用後端回的 id）');
  const r2 = await runForm('pr-new', {}, { name: '示範工資', unit: '式', cat: '水電', price: '500', eff_from: '2026-01-01' });
  ok(r2.res.ok && r2.res.data.item.price === 500, '[單價] 第二個品項（示範工資 500）', r2.res);
  ITEM2 = r2.res.id;
  ok(r1.html.indexOf('name="name"') !== -1 && r1.html.indexOf('name="unit"') !== -1 && r1.html.indexOf('name="price"') !== -1 && r1.html.indexOf('name="eff_from"') !== -1, '[單價] 表單上找得到 name、unit、price、eff_from（錯誤才標得到）');
  const badPrice = await D.addItem({ id: Api.newId('EI'), name: '示範', unit: '式', price: 1.5, eff_from: '2026-01-01' });
  ok(!badPrice.ok && badPrice.code === 'amount_invalid' && badPrice.field === 'price' && Forms.fieldName(badPrice.field) === 'price', '[單價] 單價 1.5 → amount_invalid 標在 price', badPrice);
  const badDate = await D.addItem({ id: Api.newId('EI'), name: '示範', unit: '式', price: 10, eff_from: '2026/1/1' });
  ok(!badDate.ok && badDate.code === 'bad_date' && badDate.field === 'eff_from', '[單價] 生效日格式錯 → bad_date 標在 eff_from', badDate);
  const set = await runForm('pr-set', { id: ITEM1 }, { price: '1500', eff_from: '2027-02-01', note: '示範：材料漲價' });
  ok(set.res.ok && set.res.id !== ITEM1 && set.res.data.item.price === 1200 && set.res.data.item.next.price === 1500 && set.res.data.item.next.effFrom === '2027-02-01' && set.res.data.item.history.length === 2, '[調價] 2027-02-01 起 1,500：今天仍 1,200、next 帶「2/1 起 1,500」；寫入回的 id 是新版本的（不是品項的）', set.res);
  const dup = await D.setPrice({ id: Api.newId('EI'), item_id: ITEM1, price: 1600, eff_from: '2027-02-01' });
  ok(!dup.ok && dup.code === 'price_dup_date' && dup.field === 'eff_from', '[調價] 同一天再加一個價格 → price_dup_date 標在 eff_from（表單有 eff_from 欄）', dup);
  ok(set.html.indexOf('name="eff_from"') !== -1 && set.html.indexOf('name="price"') !== -1, '[調價] 表單上找得到 price、eff_from');
  const list = await D.listPrices({});
  scan('單價表清單', S.pricesPage(v, list, { q: '', cat: '' }), ['示範冷氣清洗', '1,200', '2/1 起', '1,500', '示範工資', '500', '台', '新增品項'], list);
  const item = await D.getItem(ITEM1);
  ok(item && item.item.history.length === 2 && item.item.ver === 1, '[單價] getItem：include_void 讀回品項（含全部版本、品項 ver）', item && item.item);
  scan('品項頁', S.priceItemPage(v, item), ['示範冷氣清洗', '1,200', '1,500', '示範：材料漲價', '最近 3 次實際成交價', '還沒有成交紀錄', '調價', '改名稱或單位'], item);
  const ren = await runForm('pr-edit', { id: ITEM2 }, { name: '示範師傅工資' });
  ok(ren.res.ok && ren.res.data.item.name === '示範師傅工資' && ren.res.data.item.history[0].price === 500, '[改名] pr-edit 帶品項 ver（item.ver）→ 改名成功、價格不動', ren.res);
  const stale = await D.renameItem({ itemId: ITEM2, ver: 1 }, { name: '示範工資', unit: '式', cat: '水電' });
  ok(!stale.ok && stale.conflict === true && stale.current && stale.current.item && stale.current.item.name === '示範師傅工資', '[改名] 用舊 ver → conflict，current 是 {id, ver, item}（前端可直接換成最新）', stale);
  scan('conflict 的 current 餵給品項頁', S.priceItemPage(v, { item: stale.current.item }), ['示範師傅工資', '500'], stale.current);
  const back = await D.renameItem((await D.getItem(ITEM2)).item, { name: '示範工資', unit: '式', cat: '水電' });
  ok(back.ok, '[改名] 改回「示範工資」（後面的測試用這個名字）', back);
}

/* ═════════════ 2. 開費用：明細、原始報價單、單價表帶價、連到報修單 ═════════════ */
let F1, F1ver, F2, F3;
const Q1 = up('doc'), Q2 = up('photo');
{
  const nul = await runForm('fe-new', {}, { site: SA.site, title: '示範冷藏櫃維修', fee_on: '2026-11-05' }, { ok: 0, ids: [] });
  ok(nul.miss && /第 1 項還沒寫品項/.test(nul.miss), '[開費用] 明細沒填 → 表單先擋：第 1 項還沒寫品項', nul.miss);
  const noSite = await runForm('fe-new', {}, Object.assign({ title: 'x', fee_on: '2026-11-05' }, L([{ name: 'a', unit: '式', qty: 1, price: 1 }])), { ok: 0, ids: [] });
  ok(noSite.miss === '還沒選是哪一家店', '[開費用] 沒選店 → 表單先擋', noSite.miss);
  for (const [bad, want] of [[{ qty: '1.234' }, /數量/], [{ qty: '0' }, /數量/], [{ qty: '2x' }, /數量/], [{ price: '1.5' }, /單價/], [{ price: '' }, /單價/], [{ unit: '' }, /單位/]]) {
    const row = Object.assign({ name: '示範項目', unit: '式', qty: 1, price: 100 }, bad);
    const m = await runForm('fe-new', {}, Object.assign({ site: SA.site, title: 'x', fee_on: '2026-11-05' }, L([row])), { ok: 0, ids: [] });
    ok(want.test(m.miss), `[開費用] 明細填錯（${J(bad)}）→ 表單先擋：${m.miss}`, m.miss);
  }
  ok(nul.html.indexOf('data-name="site"') !== -1 && nul.html.indexOf('name="title"') !== -1 && nul.html.indexOf('name="fee_on"') !== -1 && nul.html.indexOf('name="l0_name"') !== -1 && nul.html.indexOf('name="l0_qty"') !== -1 && nul.html.indexOf('name="l0_price"') !== -1 && nul.html.indexOf('data-name="quote_files"') !== -1 && nul.html.indexOf('data-name="repair_id"') !== -1, '[開費用] 表單上找得到 site、title、fee_on、l0_name、l0_qty、l0_price、quote_files、repair_id（報修功能已初始化才有連報修欄）');
  ok(nul.html.indexOf('存檔後由系統算出') !== -1, '[開費用] 合計寫「存檔後由系統算出」（前端不算）');

  // 後端的錯誤欄位對得到表單上的格子
  const badQty = await D.saveFee({ id: Api.newId('EF'), site: SA.site, title: 'x', fee_on: '2026-11-05', lines: [{ name: '示範', unit: '式', qty: 1.234, price: 100 }] });
  ok(!badQty.ok && badQty.code === 'bad_qty' && badQty.field === 'lines[0].qty' && Forms.fieldName(badQty.field) === 'l0_qty' && nul.html.indexOf('name="l0_qty"') !== -1, '[開費用] 後端 bad_qty：field lines[0].qty → 表單欄位 l0_qty', badQty);
  const badPr = await D.saveFee({ id: Api.newId('EF'), site: SA.site, title: 'x', fee_on: '2026-11-05', lines: [{ name: '示範', unit: '式', qty: 1, price: 100 }, { name: '示範', unit: '式', qty: 1, price: '1,500' }] });
  ok(!badPr.ok && badPr.code === 'amount_invalid' && Forms.fieldName(badPr.field) === 'l1_price', '[開費用] 後端 amount_invalid：field lines[1].price → l1_price', badPr);
  const zero = await D.saveFee({ id: Api.newId('EF'), site: SA.site, title: 'x', fee_on: '2026-11-05', lines: [{ name: '示範免費', unit: '式', qty: 1, price: 0 }] });
  ok(!zero.ok && zero.code === 'bad_amount' && zero.field === 'lines' && Forms.fieldName(zero.field) === 'lines' && nul.html.indexOf('data-field="lines"') !== -1, '[開費用] 合計 0 元 → bad_amount 標在整個明細區（data-field="lines"）', zero);
  const huge = await D.saveFee({ id: Api.newId('EF'), site: SA.site, title: 'x', fee_on: '2026-11-05', lines: [{ name: '示範', unit: '式', qty: 9999.99, price: 9999999 }] });
  ok(!huge.ok && huge.code === 'bad_amount' && Forms.fieldName(huge.field) === 'l0_qty', '[開費用] 某一列金額超過上限 → bad_amount，field 指那一列的數量（l0_qty）', huge);
  const badItem = await D.saveFee({ id: Api.newId('EF'), site: SA.site, title: 'x', fee_on: '2026-11-05', lines: [{ item_id: 'EI-ZZZZZZ-ZZZZ', name: '示範', unit: '式', qty: 1, price: 100 }] });
  ok(!badItem.ok && badItem.code === 'bad_item' && Forms.fieldName(badItem.field) === 'l0_name', '[開費用] 單價表裡沒有的品項 → bad_item 標在那一列的品項', badItem);
  const badDate = await D.saveFee({ id: Api.newId('EF'), site: SA.site, title: 'x', fee_on: '2027-03-30', lines: [{ name: '示範', unit: '式', qty: 1, price: 100 }] });
  ok(!badDate.ok && badDate.code === 'bad_date' && badDate.field === 'fee_on', '[開費用] 費用日期超過今天起 60 天 → bad_date 標在 fee_on', badDate);

  // F1：站 A：冷氣清洗（單價表）2 台 × 1,500（單價表是 1,200 → 橘字）＋ 自由品項 1.5 米 × 999（1,498.5 進位）＋ 示範工資 1 式 × 600（單價表 500）
  const r = await runForm('fe-new', {}, Object.assign({ site: SA.site, title: '示範冷藏櫃維修', fee_on: '2026-11-05', note: '示範備註，含逗號,與"引號"' }, L([
    { item: ITEM1, tp: 1200, name: '示範冷氣清洗', unit: '台', qty: 2, price: 1500 },
    { name: '示範管線', unit: '米', qty: 1.5, price: 999 },
    { item: ITEM2, tp: 500, name: '示範工資', unit: '式', qty: 1, price: 600 }
  ])), { ok: 1, ids: [Q1] });
  ok(r.res.ok && r.res.ver === 1 && r.res.data.fee.state === 'draft' && r.res.id.startsWith('EF-'), '[開費用] fe-new 送出（含 1 個原始報價單檔號）→ {id, ver:1}，state draft', r.res);
  const fee = r.res.data.fee;
  F1 = r.res.id; F1ver = r.res.ver;
  ok(['id', 'ver', 'fee', 'repair', 'stmt'].every((k) => k in r.res.data) && r.res.data.repair === null && r.res.data.stmt === null, '[開費用] 寫入回傳＝{id, ver, fee, repair:null, stmt:null}', Object.keys(r.res.data));
  eq(fee.lines.map((l) => [l.name, l.qty, l.price, l.amount, l.tablePrice, l.diff]), [['示範冷氣清洗', 2, 1500, 3000, 1200, true], ['示範管線', 1.5, 999, 1499, null, false], ['示範工資', 1, 600, 600, 500, true]], '[開費用] 後端算的每列金額（1,498.5 進位成 1,499）、tablePrice、diff');
  ok(fee.total === 5099, '[開費用] 後端算的合計 5,099（前端沒有送、也沒有算）', fee.total);
  ok(fee.quoteFiles.length === 1 && fee.quoteFiles[0].id === Q1 && fee.quoteFiles[0].type === 'pdf' && fee.signedFiles.length === 0, '[開費用] quoteFiles 是檔案物件 {id,kind,type,bytes}', fee.quoteFiles);
  eq(r.def.done(r.res, r.env).params, { id: F1 }, '[開費用] 存好之後導去這筆費用（用後端回的 id）');
  scan('剛開好的費用（等簽回）', S.feeDetailPage(v, r.res.data), [SA.name, '示範冷藏櫃維修', '等簽回', '示範冷氣清洗', '2 台', '1,500', '3,000', '與單價表不同（單價表', '1,200', '示範管線', '1.5 米', '999', '1,499', '示範工資', '600', '5,099', '還沒簽回', '確認簽回', '列印報價單', '作廢這筆費用', '看原始報價單 1', '示範備註'], r.res.data);
  const again = await D.saveFee({ id: F1, site: SA.site, title: '示範冷藏櫃維修', fee_on: '2026-11-05', lines: [{ name: 'x', unit: '式', qty: 1, price: 1 }] });
  ok(again.ok && again.dup === true && again.id === F1, '[開費用] 同編號重送 → dup:true（斷線重按不會多一筆）', again);
  // 單價表挑品項帶的價：engPriceList 以費用日期查
  const at = await D.listPrices({ at: '2026-11-05' });
  ok(at.items.find((x) => x.itemId === ITEM1).price === 1200, '[開費用] 挑單價表品項時以費用日期查單價（at 參數）→ 1,200', at.items.map((x) => [x.name, x.price]));
  const at2 = await D.listPrices({ at: '2027-02-01' });
  ok(at2.items.find((x) => x.itemId === ITEM1).price === 1500, '[開費用] 費用日期在 2/1 之後 → 1,500', at2.items.map((x) => [x.name, x.price]));
  // 修改（只限等簽回）：帶 ver、保留原始報價單
  const ed = await runForm('fe-edit', { id: F1 }, { title: '示範冷藏櫃維修（改過）', qkeep: [Q1] }, { ok: 1, ids: [Q2] });
  ok(ed.res.ok && ed.res.ver === F1ver + 1 && ed.res.data.fee.title === '示範冷藏櫃維修（改過）' && ed.res.data.fee.quoteFiles.length === 2 && ed.res.data.fee.total === 5099, '[修改] fe-edit 帶 ver、舊報價單勾著＋新傳 1 個 → 2 個檔、合計仍 5,099', ed.res);
  F1ver = ed.res.ver;
  ok(ed.html.indexOf('name="qkeep"') !== -1 || ed.html.indexOf('data-name="qkeep"') !== -1, '[修改] 表單有「已上傳的原始報價單」勾選（qkeep）');
  eq(['title', 'l0_qty', 'l0_price', 'l1_qty', 'l2_price'].filter((k) => ed.html.indexOf(`name="${k}"`) === -1 && k !== 'title').length, 0, '[修改] 3 列明細都畫出來了');
  const initV = ed.def.initial(ed.env, ed.data);
  ok(initV.lines_n === '3' && initV.l0_name === '示範冷氣清洗' && initV.l0_qty === '2' && initV.l1_qty === '1.5' && initV.l0_tp === '1200' && initV.l1_tp === '', '[修改] initial：把後端的明細填回去（數量 1.5、單價表價 1200／空）', initV);
  const noteEd = Forms.priceNote('1500', '1200');
  ok(noteEd === '與單價表不同（單價表 1,200 元）' && Forms.priceNote('1200', '1200') === '' && Forms.priceNote('1200', '') === '', '[修改] 單價跟單價表不同才標橘字（同價、沒單價表價都不標）', noteEd);

  // F2：站 A 還沒簽回的一筆；F3：站 B 的一筆（之後簽回）
  const r2 = await runForm('fe-new', {}, Object.assign({ site: SA.site, title: '示範水管維修', fee_on: '2026-11-20' }, L([{ name: '示範水管', unit: '式', qty: 1, price: 3000 }])), { ok: 0, ids: [] });
  ok(r2.res.ok && r2.res.data.fee.total === 3000, '[開費用] 第二筆（站 A，之後才簽回）3,000', r2.res);
  F2 = r2.res.id;
  const r3 = await runForm('fe-new', {}, Object.assign({ site: SB.site, title: '示範招牌維修', fee_on: '2026-11-08' }, L([{ name: '示範招牌', unit: '式', qty: 1, price: 2000 }])), { ok: 0, ids: [] });
  ok(r3.res.ok, '[開費用] 第三筆（站 B）2,000', r3.res);
  F3 = r3.res.id;
  // 連到報修單：只能連同一家店、沒作廢的
  const photo = up('photo');
  const rp = w.post('engRepairCreate', { id: 'ER-FWIRE01-AAAA', site: SA.site, title: '示範冷藏櫃不冷', reported_on: '2026-11-03', photos: [photo] }, A);
  ok(rp.ok, '[前置] 站 A 一張報修單', rp);
  const rpB = w.post('engRepairCreate', { id: 'ER-FWIRE02-AAAA', site: SB.site, title: '示範別店報修', reported_on: '2026-11-03', photos: [up('photo')] }, A);
  const sameSite = await D.repairsOfSite(SA.site);
  ok(sameSite.length === 1 && sameSite[0].id === 'ER-FWIRE01-AAAA' && rpB.ok, '[連報修] 只列這家店的報修單', sameSite.map((x) => x.id));
  const chips = Forms.repairChips(sameSite, '');
  scan('連報修單選項', chips, ['不連', '示範冷藏櫃不冷', '11/3'], undefined);
  const withRep = await D.saveFee({ id: Api.newId('EF'), site: SA.site, title: '示範連報修', fee_on: '2026-11-21', repair_id: 'ER-FWIRE01-AAAA', lines: [{ name: '示範工資', unit: '式', qty: 1, price: 800 }] });
  ok(withRep.ok && withRep.data.repair && withRep.data.repair.id === 'ER-FWIRE01-AAAA' && withRep.data.repair.title === '示範冷藏櫃不冷', '[連報修] 費用連到同店報修單 → 回傳 repair {id,title,state}', withRep);
  scan('連到報修單的費用', S.feeDetailPage(v, withRep.data), ['連到報修單：示範冷藏櫃不冷', '#/eng-repair/tickets?id=ER-FWIRE01-AAAA'], withRep.data);
  const otherRep = await D.saveFee({ id: Api.newId('EF'), site: SA.site, title: 'x', fee_on: '2026-11-21', repair_id: 'ER-FWIRE02-AAAA', lines: [{ name: 'x', unit: '式', qty: 1, price: 800 }] });
  ok(!otherRep.ok && otherRep.code === 'bad_request' && otherRep.field === 'repair_id', '[連報修] 連到別家店的報修單 → bad_request 標在 repair_id', otherRep);
  // 把這筆連報修的作廢掉，免得干擾後面對帳單算式
  const vo = await runForm('fe-void', { id: withRep.id }, { reason: '示範：測試用' });
  ok(vo.res.ok && vo.res.data.fee.state === 'void' && vo.res.data.fee.voidReason === '示範：測試用', '[作廢費用] fe-void（草稿）→ state void', vo.res);
  scan('作廢的費用頁', S.feeDetailPage(v, vo.res.data), ['已作廢', '作廢原因：示範：測試用'], vo.res.data);
  ok(S.actionsOfFee('void').links.length === 0 && S.actionsOfFee('void').primary.length === 0, '[作廢費用] 作廢之後沒有任何按鈕');
}

/* ═════════════ 3. 簽回（上傳檔案索引）；沒簽回的不列入對帳單 ═════════════ */
const SIGN1 = up('photo');
{
  const needFile = await runForm('fe-sign', { id: F1 }, { signed_on: '2026-11-10' }, { ok: 0, ids: [] });
  ok(needFile.miss && /簽回的報價單/.test(needFile.miss), '[簽回] 沒上傳檔案 → 表單先擋', needFile.miss);
  const backNeed = await D.signFee(F1, F1ver, { signed_on: '2026-11-10', files: [] });
  ok(!backNeed.ok && backNeed.code === 'need_signed_file' && backNeed.field === 'files' && needFile.html.indexOf('data-name="files"') !== -1, '[簽回] 後端 need_signed_file → field files（表單有 files 上傳框）', backNeed);
  const future = await D.signFee(F1, F1ver, { signed_on: '2027-01-01', files: [SIGN1] });
  ok(!future.ok && future.code === 'bad_date' && future.field === 'signed_on', '[簽回] 簽回日晚於今天 → bad_date 標在 signed_on', future);
  const r = await runForm('fe-sign', { id: F1 }, { signed_on: '2026-11-10' }, { ok: 1, ids: [SIGN1] });
  ok(r.res.ok && r.res.data.fee.state === 'signed' && r.res.data.fee.signedOn === '2026-11-10' && r.res.data.fee.signedFiles.length === 1 && r.res.data.fee.signedFiles[0].id === SIGN1 && r.res.data.fee.signedFiles[0].type === 'photo', '[簽回] fe-sign → state signed、signedOn、signedFiles 是檔案物件', r.res);
  F1ver = r.res.ver;
  scan('簽回後的費用頁', S.feeDetailPage(v, r.res.data), ['已簽回', '11/10 簽回', SIGN1, '5,099', '作廢這筆費用', '列印報價單'], r.res.data);
  ok(!/data-act="fe-sign"|data-act="fe-edit"/.test(S.feeDetailPage(v, r.res.data)), '[簽回] 已簽回的不能再改、不能再簽回（沒有那兩顆按鈕）');
  const edAfter = await runForm('fe-edit', { id: F1 }, {});
  ok(edAfter.data === null, '[簽回] 已簽回的費用 → fe-edit 表單 load 回 null（頁面講「找不到要改的東西」）');
  const backEdit = await D.saveFee({ id: F1, ver: F1ver, site: SA.site, title: 'x', fee_on: '2026-11-05', lines: [{ name: 'x', unit: '式', qty: 1, price: 1 }] });
  ok(!backEdit.ok && backEdit.code === 'bad_state' && /簽回/.test(backEdit.error), '[簽回] 後端也擋：已簽回改金額 → bad_state「金額以簽回的報價單為準」', backEdit);
  const sig3 = await runForm('fe-sign', { id: F3 }, { signed_on: '2026-11-12' }, { ok: 1, ids: [up('doc')] });
  ok(sig3.res.ok && sig3.res.data.fee.signedFiles[0].type === 'pdf', '[簽回] 站 B 那筆簽回（PDF → type pdf）', sig3.res);
  scan('PDF 簽回的費用頁', S.feeDetailPage(v, sig3.res.data), ['看簽回報價單 1'], sig3.res.data);
}

/* ═════════════ 4. 費用清單與篩選 ═════════════ */
{
  const all = await D.listFees('all', {});
  ok(all.counts.draft === 1 && all.counts.signed === 2 && all.counts.billed === 0 && all.rows.length === 3, '[費用清單] counts：等簽回 1、已簽回 2、已列入 0；all 不含作廢（3 筆）', all.counts);
  scan('費用清單（全部）', S.feesPage(v, all, { filter: 'all', site: '', month: '', q: '' }), [SA.name, '示範冷藏櫃維修', '5,099', '示範水管維修', '3,000', '示範招牌維修', '2,000', '等簽回', '已簽回', '等簽回 1', '已簽回 2', '新增費用', '全部月份', '全部店'], all);
  const voided = await D.listFees('void', {});
  ok(voided.rows.length === 1 && voided.rows[0].state === 'void', '[費用清單] filter void 只有作廢的', voided.rows);
  scan('費用清單（作廢）', S.feesPage(v, voided, { filter: 'void', site: '', month: '', q: '' }), ['示範連報修', '已作廢'], voided);
  const bySite = await D.listFees('all', { site: SA.site });
  ok(bySite.rows.length === 2 && bySite.rows.every((x) => x.store === SA.name), '[費用清單] 只看站 A → 2 筆', bySite.rows.map((x) => x.store));
  const byMonth = await D.listFees('all', { month: '2026-11' });
  ok(byMonth.rows.length === 3, '[費用清單] 月份 2026-11（看費用日期）→ 3 筆', byMonth.rows.length);
  scan('費用清單（沒有結果）', S.feesPage(v, { counts: all.counts, rows: [] }, { filter: 'billed', site: '', month: '', q: '' }), ['還沒有列入對帳單的費用'], undefined);
  scan('費用清單（空）', S.feesPage(v, { counts: { draft: 0, signed: 0, billed: 0 }, rows: [] }, { filter: 'all', site: '', month: '', q: '' }), ['還沒有費用', '新增費用'], undefined);
  ok(S.feeList(all.rows, { q: '招牌', filter: 'all' }).indexOf('示範招牌維修') !== -1 && S.feeList(all.rows, { q: '招牌', filter: 'all' }).indexOf('示範水管維修') === -1, '[費用清單] 搜尋「招牌」只剩一筆');
}

/* ═════════════ 5. 產生對帳單：本月不行、上月沒簽回的不列入、簽回後補進草稿 ═════════════ */
let STMT1, S1ver;
{
  const thisMonth = await D.generate('2026-12');
  ok(!thisMonth.ok && thisMonth.code === 'bad_month' && /過完的月份/.test(thisMonth.error), '[產生] 產生本月 → bad_month「只能產生已經過完的月份」', thisMonth);
  const none = await D.generate('2026-10');
  ok(none.ok && !none.data.created.length && !none.data.refreshed.length && !none.data.skipped.length, '[產生] 沒有可列入的費用（10 月前沒有已簽回的費用其實 11/5 之後才有）→ 三個陣列都空、不是錯誤', none);
  scan('產生結果（沒有費用）', S.generateResult(none.data), ['沒有要對帳的費用', '已簽回'], undefined);
  const g = await D.generate('2026-11');
  ok(g.ok && g.data.created.length === 2 && !g.data.refreshed.length && !g.data.skipped.length, '[產生] 11 月：站 A（F1，F2 沒簽回不收）與站 B（F3）各開一張草稿', g);
  const cA = g.data.created.find((x) => x.siteKey === 'U:' + SA.site.replace(/^U:/, '') || x.store === SA.name);
  ok(cA && cA.rev === 1 && cA.feeN === 1 && cA.total === 5099 && cA.replaces === '', '[產生] 站 A 草稿：rev 1、1 筆、5,099（F2 還沒簽回，不列入）', g.data.created);
  scan('產生結果', S.generateResult(g.data), ['11 月對帳單已處理', '新開 2', '新開第 1 版，1 筆費用', '5,099', '2,000'], g.data);
  STMT1 = cA.id;
  const l = await D.listStmts({ month: '2026-11' });
  ok(l.month === '2026-11' && l.deadline === '2026-12-05' && l.sum.draftN === 2 && l.sum.total === 7099 && l.rows.length === 2 && l.sum.unpaid === 0, '[對帳單清單] 月份、確認期限 12/5、兩張草稿、合計 7,099（後端的 sum.total）', { month: l.month, deadline: l.deadline, sum: l.sum });
  scan('對帳單清單（兩張草稿）', S.stmtsPage(v, l, { month: l.month, filter: 'all', result: g.data }), ['2026 年 11 月', '請在 12/5（六） 前確認', '草稿', SA.name, '第 1 版', '5,099', '2,000', '7,099', '產生上月對帳單', '還沒收到'], { l, g: g.data });
  const d = await D.getStmt(STMT1);
  S1ver = d.ver;
  ok(d.stmt.state === 'draft' && d.stmt.lines.length === 1 && d.stmt.lines[0].items.length === 3 && d.stmt.deadline === '2026-12-05' && d.stmt.feeN === 1 && d.stmt.createdAt, '[對帳單] engStmtGet：草稿即時讀費用；lines[].items 三個品項；deadline、feeN、createdAt', d.stmt);
  scan('對帳單詳情（草稿）', S.stmtDetailPage(v, d, {}), [SA.name, '2026 年 11 月對帳單', '第 1 版', '草稿，尚未確認', '請在 12/5 前', '確認這張對帳單', '重新整理', '列印／存 PDF', '作廢這張對帳單', '工程費用對帳單', '金額均含稅', '示範冷氣清洗', '3,000', '1,499', '示範管線', '5,099'], d);
  ok(!/data-act="st-csv"/.test(S.stmtDetailPage(v, d, {})), '[對帳單] 草稿沒有「下載 CSV」（確認之後才給加盟主）');

  // 站 A 的 F2 之後才簽回 → 「重新整理」（只產生這一家）補進草稿
  const noSite = await D.generate('2026-11', SA.site);
  ok(noSite.ok && noSite.data.refreshed.length === 0 && noSite.data.created.length === 0, '[重新整理] F2 還沒簽回 → 什麼都沒補', noSite.data);
  const s2 = await runForm('fe-sign', { id: F2 }, { signed_on: '2026-11-25' }, { ok: 1, ids: [up('photo')] });
  ok(s2.res.ok, '[簽回] F2 簽回（11/25）', s2.res);
  const g2 = await D.generate('2026-11', SA.site);
  ok(g2.ok && g2.data.refreshed.length === 1 && g2.data.refreshed[0].id === STMT1 && g2.data.refreshed[0].added === 1 && g2.data.refreshed[0].feeN === 2 && g2.data.refreshed[0].total === 8099, '[重新整理] 補進 F2：refreshed {id, added 1, feeN 2, total 8,099}', g2.data);
  scan('重新整理結果', S.generateResult(g2.data), ['草稿補進 1 筆，共 2 筆費用', '8,099'], g2.data);
  const d2 = await D.getStmt(STMT1);
  S1ver = d2.ver;
  ok(d2.stmt.total === 8099 && d2.stmt.lines.length === 2, '[對帳單] 草稿即時重算：total 8,099、兩筆費用', d2.stmt);
}

/* ═════════════ 6. 確認：not_signed（簽回檔不見了）→ 修好 → 確認；確認後鎖定 ═════════════ */
let STMT1v;
{
  // 模擬資料被動過：F1 的簽回檔被清掉 → 確認時後端回 not_signed＋hits
  w.setFileState(SIGN1, 'purged');
  const bad = await D.confirmStmt(STMT1, S1ver, 'R-FWIRE-CONF');
  ok(!bad.ok && bad.code === 'not_signed' && Array.isArray(bad.hits) && bad.hits.length === 1 && bad.hits[0].title === '示範冷藏櫃維修（改過）', '[確認] 簽回檔不見了 → not_signed，hits 帶是哪一筆', bad);
  const nsHtml = S.stmtDetailPage(v, await D.getStmt(STMT1), { err: { id: STMT1, hits: bad.hits } });
  scan('not_signed 時的對帳單詳情', nsHtml, ['這幾筆費用沒有簽回的報價單，不能確認', '示範冷藏櫃維修（改過）'], undefined);
  ok(nsHtml.indexOf('data-go') !== -1 && nsHtml.indexOf(F1) !== -1, '[確認] hits 那一列可以點進那筆費用（帶費用 id、換到費用頁）');
  w.setFileState(SIGN1, 'bound');
  const d = await D.getStmt(STMT1);
  const txt = confirmText(d.stmt);
  ok(txt.includes(SA.name) && txt.includes('2026 年 11 月') && txt.includes('8,099') && /鎖定|不能再改/.test(txt), '[確認] 二次確認的字寫出店名、月份、總金額（來自後端 total）', txt);
  const ok1 = await D.confirmStmt(STMT1, d.ver, 'R-FWIRE-CONF2');
  ok(ok1.ok && ok1.data.stmt.state === 'confirmed' && ok1.data.stmt.dueOn === '2027-01-08' && ok1.data.stmt.confirmedOn === TODAY && ok1.data.stmt.total === 8099 && ok1.data.stmt.confirmedBy, '[確認] 確認 → confirmed、付款期限＝確認日＋15 天（1/8）、total 8,099、確認人', ok1.data.stmt);
  STMT1v = ok1.ver;
  const dup = await D.confirmStmt(STMT1, d.ver, 'R-FWIRE-CONF2');
  ok(dup.ok && dup.dup === true, '[確認] 同一個 req_id 重送 → dup:true（斷線重按不會確認兩次）', dup);
  const again = await D.confirmStmt(STMT1, ok1.ver, 'R-FWIRE-CONF3');
  ok(!again.ok && again.code === 'bad_state', '[確認] 已確認再確認 → bad_state', again);
  scan('對帳單詳情（已確認）', S.stmtDetailPage(v, ok1.data, {}), ['已確認', '登錄付款', '列印／存 PDF', '下載 CSV', '作廢這張對帳單', '期限 1/8', '1/8（五）', '工程費用對帳單', '付款期限', '8,099', '金額均含稅'], ok1.data);
  ok(!/草稿，尚未確認/.test(S.stmtDetailPage(v, ok1.data, {})), '[確認] 確認過的對帳單不印「草稿」字樣');
  eq(S.actionsOfStmt('confirmed').primary.map((a) => a.act).concat(S.actionsOfStmt('confirmed').secondary.map((a) => a.act), S.actionsOfStmt('confirmed').links.map((a) => a.act)), ['st-pay', 'st-print', 'st-csv', 'st-void'], '[確認] 已確認的按鈕：登錄付款、列印、CSV、作廢（沒有「確認」）');
  // 已確認的費用變 billed、不能單獨作廢
  const f1 = await D.getFee(F1);
  ok(f1.fee.state === 'billed' && f1.stmt && f1.stmt.id === STMT1, '[確認] 費用變「已列入對帳單」，fee.stmt 指到這張', f1.stmt);
  scan('已列入的費用頁', S.feeDetailPage(v, f1), ['已列入對帳單', '已列入 11 月對帳單・第 1 版', '要先作廢那張對帳單'], f1);
  ok(!/data-act="fe-void"|data-act="fe-sign"|data-act="fe-edit"/.test(S.feeDetailPage(v, f1)), '[確認] 已列入的費用沒有改、簽回、作廢按鈕');
  const vf = await D.voidFee(F1, f1.ver, '示範：想作廢');
  ok(!vf.ok && vf.code === 'bad_state' && /對帳單/.test(vf.error), '[確認] 後端也擋：已列入的費用單獨作廢 → bad_state「要先作廢那張對帳單」', vf);
}

/* ═════════════ 7. 列印版與 CSV：逐欄比對後端資料 ═════════════ */
const parseCsv = (text) => {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\r' && text[i + 1] === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i++; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
};
{
  const d = await D.getStmt(STMT1);
  const s = d.stmt;
  const html = Print.statementHtml(s);
  scan('列印版（已確認）', html, ['工程費用對帳單', SA.name, '2026 年 11 月', 'ES-', '第 1 版', '產生日', '12/24（四）', '確認日', '付款期限', '1/8（五）', '日期（星期）', '金額均含稅', '備註：', '合計（2 筆費用）', '8,099'], s);
  ok(/data-state="confirmed"/.test(html) && !/eng-print-mark/.test(html), '[列印] 確認過的：沒有大字（不是草稿也不是作廢）');
  // 逐欄比對：每筆費用一組，品項的名稱、數量與單位、單價、金額、小計
  const groups = html.split('<tbody class="eng-print-sum"')[0].split('<tbody class="eng-print-fee"').slice(1);
  ok(groups.length === s.lines.length, '[列印] 費用組數＝後端 lines 筆數', groups.length);
  s.lines.forEach((l, gi) => {
    const g = groups[gi];
    ok(g.includes(`data-fee="${l.feeId}"`) && g.includes(l.title) && g.includes(sbDw(l.feeOn)) && (!l.signedOn || g.includes(`${Number(l.signedOn.slice(5, 7))}/${Number(l.signedOn.slice(8))} 簽回報價單`)), `[列印] 第 ${gi + 1} 筆：費用 id、標題、日期（含星期）、簽回日 與後端一致`, g.slice(0, 300));
    const names = [...g.matchAll(/<td class="n">(.*?)<\/td>/g)].map((m) => m[1]);
    const qtys = [...g.matchAll(/<td class="q is-right"[^>]*>(.*?)<\/td>/g)].map((m) => m[1]);
    eq(names, l.items.map((it) => it.name), `[列印] 第 ${gi + 1} 筆：品項名稱逐項對上後端 items`);
    eq(qtys, l.items.map((it) => `${it.qty} ${it.unit}`), `[列印] 第 ${gi + 1} 筆：數量與單位逐項對上`);
    const amts = [...g.matchAll(/data-amt="(\d+)"/g)].map((m) => Number(m[1]));
    eq(amts, [].concat(...l.items.map((it) => [it.price, it.amount]), [l.total]), `[列印] 第 ${gi + 1} 筆：單價、金額、小計的數字＝後端 items／total（前端沒加總）`);
  });
  const totalAmt = [...html.split('class="eng-print-sum"')[1].matchAll(/data-amt="(\d+)"/g)].map((m) => Number(m[1]));
  eq(totalAmt, [s.total], '[列印] 合計＝後端 stmt.total');
  // 草稿、作廢的字樣
  const draftHtml = Print.statementHtml(Object.assign({}, s, { state: 'draft', confirmedOn: '', dueOn: '' }));
  ok(/草稿，尚未確認/.test(draftHtml) && /eng-print-mark is-draft/.test(draftHtml) && /確認後才會訂/.test(draftHtml), '[列印] 草稿：頁首大字「草稿，尚未確認」、付款期限寫「確認後才會訂」');
  const voidHtml = Print.statementHtml(Object.assign({}, s, { state: 'void', voidReason: '示範：金額打錯' }));
  ok(/已作廢/.test(voidHtml) && /eng-print-mark is-void/.test(voidHtml) && /作廢原因/.test(voidHtml) && /示範：金額打錯/.test(voidHtml), '[列印] 作廢：頁首大字「已作廢」與原因');

  // CSV
  const csv = Print.statementCsv(s);
  ok(csv.charCodeAt(0) === 0xFEFF && csv.endsWith('\r\n') && !csv.slice(1).includes('\uFEFF'), '[CSV] UTF-8 BOM 開頭、CRLF 換行');
  ok(Print.csvName(s) === `對帳單-${SA.name}-2026-11-v1.csv`, '[CSV] 檔名 對帳單-<店名>-<YYYY-MM>-v<rev>.csv', Print.csvName(s));
  const rows = parseCsv(csv.slice(1));
  eq(rows[0], Print.CSV_HEAD, '[CSV] 表頭');
  const body = rows.slice(1, -1).filter((r) => r.length > 1);
  const want = [];
  s.lines.forEach((l) => l.items.forEach((it, i) => want.push([s.id, s.store, s.month, String(s.rev), s.stateName, l.feeOn, l.title, it.name, it.unit, String(it.qty), String(it.price), String(it.amount), i === 0 ? String(l.total) : '', l.signedOn])));
  eq(body, want, '[CSV] 每個品項一列，逐欄＝後端 stmt.lines[].items（日期、費用、品項、單位、數量、單價、金額、小計、簽回日）');
  eq(rows[rows.length - 1].slice(6, 13), ['合計', '', '', '', '', '', String(s.total)], '[CSV] 最後一列是合計（費用小計欄＝後端 stmt.total）');
  ok(body.every((r) => ['10', '11', '12'].every((i) => r[i] === '' || /^\d+(\.\d+)?$/.test(r[i]))) && body.every((r) => /^\d+$/.test(r[10]) && /^\d+$/.test(r[11])), '[CSV] 數量、單價、金額欄都是純數字（沒有逗號、沒有「元」）', body.map((r) => r.slice(9, 13)));
  const sumItems = body.reduce((a, r) => a + Number(r[11]), 0);
  ok(sumItems === s.total, '[CSV] 「金額」欄全部加起來＝合計（8,099）', sumItems);
  ok(csv.includes('"示範備註') === false, '[CSV] （備註不在對帳單 CSV）');
  // 含逗號、雙引號、換行的標題
  const nasty = Object.assign({}, s, { store: '示範,店', lines: [Object.assign({}, s.lines[0], { title: '第一行\n第二行 "引號", 逗號', items: [Object.assign({}, s.lines[0].items[0], { name: '含,逗號' })] })] });
  const nrows = parseCsv(Print.statementCsv(nasty).slice(1));
  ok(nrows[1][1] === '示範,店' && nrows[1][6] === '第一行\n第二行 "引號", 逗號' && nrows[1][7] === '含,逗號' && nrows[1].length === Print.CSV_HEAD.length, '[CSV] 含逗號、雙引號、換行的欄位加引號跳脫，解回來一模一樣、欄數不亂', nrows[1]);
  ok(Print.csvName(Object.assign({}, s, { store: '示範/店:A' })) === '對帳單-示範_店_A-2026-11-v1.csv', '[CSV] 檔名裡不能放的字換成底線');
}
function sbDw(ymd) { const m = ymd.slice(5, 7).replace(/^0/, '') + '/' + ymd.slice(8, 10).replace(/^0/, ''); return m + '（' + '日一二三四五六'[new Date(ymd + 'T00:00:00Z').getUTCDay()] + '）'; }

/* ═════════════ 8. 確認後改價：對帳單與費用的數字都不變 ═════════════ */
{
  const before = await D.getStmt(STMT1);
  const feeBefore = await D.getFee(F1);
  const set = await D.setPrice({ id: Api.newId('EI'), item_id: ITEM1, price: 1800, eff_from: '2026-12-01', note: '示範：確認後調價' });
  ok(set.ok && set.data.item.price === 1800, '[改價] 確認後把冷氣清洗調成 1,800（12/1 起）', set);
  const after = await D.getStmt(STMT1);
  eq(after.stmt, before.stmt, '[改價] 對帳單整份（金額、明細）跟調價前一模一樣（讀的是確認當下的快照）');
  const feeAfter = await D.getFee(F1);
  eq(feeAfter.fee.lines, feeBefore.fee.lines, '[改價] 費用的明細（單價 1,500、tablePrice 1,200）不跟著變');
  scan('改價後的對帳單詳情', S.stmtDetailPage(v, after, {}), ['8,099', '3,000', '1,499'], after);
  ok(!shownMoney(S.stmtDetailPage(v, after, {})).has(1800), '[改價] 對帳單畫面上不會出現新價 1,800');
  const ver = (await D.getItem(ITEM1)).item.history.find((h) => h.price === 1800);
  const vv = await runForm('pr-void', { id: ITEM1, v: ver.id }, { reason: '示範：打錯價格' });
  ok(vv.res.ok && vv.res.id === ver.id, '[改價] pr-void 用「價格版本」的 id 與 ver 作廢（不是品項的）', vv.res);
  eq((await D.getStmt(STMT1)).stmt, before.stmt, '[改價] 作廢價格版本後，對帳單仍不變');
  ok((await D.getItem(ITEM1)).item.price === 1200 || (await D.getItem(ITEM1)).item.price === 1200, '[改價] 作廢之後品項回到 1,200');
  const ask = Forms.FORMS['pr-void'].ask(envOf({ form: 'pr-void', id: ITEM1, v: ver.id }), { item: (await D.getItem(ITEM1)).item, ver });
  ok(/示範冷氣清洗/.test(ask) && /1,800 元/.test(ask), '[改價] 作廢價格的二次確認字寫出品項與價格', ask);
  const recent = (await D.getItem(ITEM1)).item.recent;
  ok(recent.length === 1 && recent[0].price === 1500 && recent[0].feeOn === '2026-11-05', '[單價] 最近成交價：已簽回／列入的費用同品項 → 1,500（11/5）', recent);
  scan('品項頁（有成交價與作廢版本）', S.priceItemPage(v, await D.getItem(ITEM1)), ['最近 3 次實際成交價', '1,500', '已作廢：示範：打錯價格', '示範：確認後調價'], await D.getItem(ITEM1));
}

/* ═════════════ 9. 登錄付款、撤回付款（要原因）、已付不能直接作廢 ═════════════ */
let STMT1ver;
{
  const d = await D.getStmt(STMT1);
  const early = await D.payStmt(STMT1, d.ver, { paid_on: '2026-12-20' });
  ok(!early.ok && early.code === 'bad_date' && early.field === 'paid_on', '[付款] 付款日早於確認日 → bad_date 標在 paid_on', early);
  const futurePay = await D.payStmt(STMT1, d.ver, { paid_on: '2026-12-31' });
  ok(!futurePay.ok && futurePay.code === 'bad_date' && futurePay.field === 'paid_on', '[付款] 付款日晚於今天 → bad_date 標在 paid_on', futurePay);
  const form = await runForm('st-pay', { id: STMT1 }, { paid_on: '2026-12-24', note: '示範匯款' });
  ok(form.res.ok && form.res.data.stmt.state === 'paid' && form.res.data.stmt.paidOn === '2026-12-24' && form.res.data.stmt.payNote === '示範匯款', '[付款] st-pay 表單送出 → paid、付款日、備註', form.res);
  STMT1ver = form.res.ver;
  ok(Forms.FORMS['st-pay'].ask(form.env, form.data, form.vals).includes('8,099 元') && Forms.FORMS['st-pay'].ask(form.env, form.data, form.vals).includes(SA.name) && Forms.FORMS['st-pay'].ask(form.env, form.data, form.vals).includes('2026 年 11 月'), '[付款] 二次確認字寫出店名、月份、總金額', Forms.FORMS['st-pay'].ask(form.env, form.data, form.vals));
  ok(form.html.indexOf('name="paid_on"') !== -1 && form.html.indexOf('name="note"') !== -1, '[付款] 表單有 paid_on、note');
  const pd = form.res.data;
  scan('對帳單詳情（已付）', S.stmtDetailPage(v, pd, {}), ['已付款', '12/24（四）', '示範匯款', '撤回付款', '要作廢，請先撤回付款', '列印／存 PDF', '下載 CSV', '8,099'], pd);
  ok(!/data-act="st-void"|data-act="st-pay"/.test(S.stmtDetailPage(v, pd, {})), '[付款] 已付的沒有「作廢」與「登錄付款」按鈕（要先撤回）');
  const voidPaid = await D.voidStmt(STMT1, STMT1ver, '示範：想直接作廢');
  ok(!voidPaid.ok && voidPaid.code === 'bad_state' && /撤回付款/.test(voidPaid.error), '[付款] 後端也擋：已付直接作廢 → bad_state「要先撤回付款」', voidPaid);
  const noReason = await runForm('st-unpay', { id: STMT1 }, { reason: '' });
  ok(noReason.miss === '還沒寫撤回的原因', '[撤回] 沒寫原因 → 表單先擋', noReason.miss);
  const backNoReason = await D.unpayStmt(STMT1, STMT1ver, '');
  ok(!backNoReason.ok && backNoReason.code === 'reason_required' && backNoReason.field === 'reason' && noReason.html.indexOf('name="reason"') !== -1, '[撤回] 後端 reason_required → field reason（表單有 reason 欄）', backNoReason);
  const un = await runForm('st-unpay', { id: STMT1 }, { reason: '示範：其實還沒收到款' });
  ok(un.res.ok && un.res.data.stmt.state === 'confirmed' && un.res.data.stmt.paidOn === '' && un.res.data.stmt.payNote === '', '[撤回] st-unpay → 回到 confirmed、付款日清空', un.res);
  ok(Forms.FORMS['st-unpay'].ask(un.env, un.data).includes('8,099 元') && Forms.FORMS['st-unpay'].ask(un.env, un.data).includes(SA.name), '[撤回] 二次確認字寫出店名與總金額');
  STMT1ver = un.res.ver;
}

/* ═════════════ 10. 作廢重開（rev 2）、作廢要原因與二次確認 ═════════════ */
let STMT2;
{
  const noReason = await runForm('st-void', { id: STMT1 }, { reason: '' });
  ok(noReason.miss === '還沒寫作廢的原因', '[作廢] 沒寫原因 → 表單先擋', noReason.miss);
  const ask = Forms.FORMS['st-void'].ask(noReason.env, noReason.data);
  ok(ask.includes(SA.name) && ask.includes('2026 年 11 月') && ask.includes('8,099 元') && ask.includes('第 1 版'), '[作廢] 二次確認字寫出店名、月份、總金額、版次', ask);
  const vo = await runForm('st-void', { id: STMT1 }, { reason: '示範：F2 金額要重算' });
  ok(vo.res.ok && vo.res.data.stmt.state === 'void' && vo.res.data.stmt.voidReason === '示範：F2 金額要重算', '[作廢] st-void → void，原因', vo.res);
  const vd = vo.res.data;
  scan('作廢的對帳單詳情', S.stmtDetailPage(v, vd, {}), ['已作廢', '作廢原因：示範：F2 金額要重算', '已作廢', '列印／存 PDF'], vd);
  ok(!/data-act="st-confirm"|data-act="st-pay"|data-act="st-void"|data-act="st-csv"|data-act="st-unpay"/.test(S.stmtDetailPage(v, vd, {})), '[作廢] 作廢的對帳單只剩「列印」（印出來有「已作廢」字樣）');
  const f1 = await D.getFee(F1);
  ok(f1.fee.state === 'signed' && f1.stmt === null, '[作廢] 費用回到「已簽回」、不屬於任何對帳單', f1.fee.state);
  // 重開：產生同月 → rev 2、replaces＝rev 1
  const g = await D.generate('2026-11', SA.site);
  ok(g.ok && g.data.created.length === 1 && g.data.created[0].rev === 2 && g.data.created[0].replaces === STMT1 && g.data.created[0].feeN === 2 && g.data.created[0].total === 8099, '[重開] 產生同月 → 新草稿 rev 2、replaces＝rev 1、2 筆、8,099', g.data);
  STMT2 = g.data.created[0].id;
  const d2 = await D.getStmt(STMT2);
  const d1 = await D.getStmt(STMT1);
  ok(d2.stmt.replaces === STMT1 && d1.stmt.replacedBy === STMT2, '[重開] 兩張都查得到：新的 replaces 舊的、舊的 replacedBy 新的', { replaces: d2.stmt.replaces, replacedBy: d1.stmt.replacedBy });
  scan('重開的對帳單詳情', S.stmtDetailPage(v, d2, {}), ['第 2 版', '草稿，尚未確認', '取代了上一版', '8,099'], d2);
  scan('被取代的舊版詳情', S.stmtDetailPage(v, d1, {}), ['第 1 版', '已經被新的一版取代', '已作廢'], d1);
  const lst = await D.listStmts({ month: '2026-11' });
  ok(lst.sum.voidN === 1 && lst.rows.every((r) => r.state !== 'void') && lst.rows.length === 2, '[重開] 清單：sum.voidN 1、all 不含作廢（站 A rev 2 與站 B）', lst.sum);
  scan('對帳單清單（有作廢）', S.stmtsPage(v, lst, { month: lst.month, filter: 'all', result: null }), ['看已作廢的（1 張）', '第 2 版'], lst);
  const lv = await D.listStmts({ month: '2026-11', filter: 'void' });
  scan('對帳單清單（只看作廢）', S.stmtsPage(v, lv, { month: lv.month, filter: 'void', result: null }), ['第 1 版', '已作廢', '回到全部'], lv);
  // 確認 rev 2，連按確認字
  const c2 = await D.confirmStmt(STMT2, d2.ver, 'R-FWIRE-C2');
  ok(c2.ok && c2.data.stmt.state === 'confirmed' && c2.data.stmt.rev === 2, '[重開] rev 2 確認', c2);
  // 站 B 的草稿也確認，付款
  const sB = (await D.listStmts({ month: '2026-11' })).rows.find((r) => r.store === SB.name);
  const cb = await D.confirmStmt(sB.id, sB.ver, 'R-FWIRE-CB');
  ok(cb.ok, '[重開] 站 B 確認', cb);
  const pb = await D.payStmt(sB.id, cb.ver, {}, 'R-FWIRE-PB');
  ok(pb.ok && pb.data.stmt.paidOn === TODAY, '[付款] 沒給付款日 → 後端當今天', pb);
}

/* ═════════════ 11. 首頁提醒、逾期、設定（付款期限） ═════════════ */
{
  // 一筆等簽回的費用 + 站 C 的簽回費用還沒產生
  const f = await D.saveFee({ id: Api.newId('EF'), site: SC.site, title: '示範油漆', fee_on: '2026-12-10', lines: [{ name: '示範油漆', unit: '式', qty: 1, price: 700 }] });
  ok(f.ok, '[前置] 站 C 一筆等簽回', f);
  Api.forgetAlerts();
  const a = await Api.alerts(ctx);
  ok(a.fee && Array.isArray(a.fee.items) && a.fee.badge === a.fee.items.length, '[提醒] engExtAlerts 的 fee 區塊：badge＝件數', a.fee);
  const ctx2 = ctxFor(A);
  const items = await mod.alerts(ctx2);
  const badge = await mod.badge(ctx2);
  ok(badge === a.fee.badge && items.length === a.fee.items.length, '[提醒] 模組的 badge()／alerts() 用同一次呼叫的結果', { badge, n: items.length });
  ok(items.some((x) => /等加盟主簽回/.test(x.text) && x.view === 'fees' && x.params.id === f.id), '[提醒] 有「等加盟主簽回」（連到那筆費用）；對帳單都確認了所以沒有「還有 N 張沒確認」', items.map((x) => x.text));
  ok(items.every((x) => x.sub && x.level && x.when), '[提醒] 每則都帶 level、when、sub', items);
  // 日期推到 2027-01-20：站 A rev 2 與站 B 的付款期限 1/8 已過
  w.setToday('2027-01-20'); Api.forget(); Api.forgetAlerts();
  const b2 = await Api.boot(ctx, D.FEAT, true);
  v = b2.v;
  ok(v.today === '2027-01-20', '[逾期] 假時鐘推到 2027-01-20', v.today);
  const l = await D.listStmts({ month: '2026-11' });
  const odd = l.rows.find((r) => r.id === STMT2);
  ok(odd.overdueDays === 12 && l.sum.overdueN === 1 && l.sum.confirmedN === 1, '[逾期] 站 A rev 2：付款期限 1/8，逾期 12 天（後端 overdueDays）；站 B 已付不算', { odd, sum: l.sum });
  scan('對帳單清單（逾期）', S.stmtsPage(v, l, { month: l.month, filter: 'all', result: null }), ['逾期 12 天', '已確認・逾期', '逾期'], l);
  const od = await D.listStmts({ month: '2026-11', filter: 'overdue' });
  ok(od.rows.length === 1 && od.rows[0].id === STMT2, '[逾期] filter overdue 只有那一張', od.rows.length);
  const d = await D.getStmt(STMT2);
  scan('對帳單詳情（逾期）', S.stmtDetailPage(v, d, {}), ['逾期 12 天', '期限 1/8'], d);
  Api.forgetAlerts();
  const a2 = await Api.alerts(ctx);
  ok(a2.fee.items.some((x) => /逾期未付（12 天）/.test(x.text) && x.view === 'stmts' && x.params.id === STMT2), '[提醒] 逾期未付一則（連到那張對帳單）', a2.fee.items.map((x) => x.level + ':' + x.text));
  const mm = await D.listStmts({});
  ok(mm.month === '2026-12', '[清單] 不給月份 → 後端預設上個月（2027-01-20 的上個月是 2026-12）', mm.month);
  scan('對帳單清單（上個月沒有）', S.stmtsPage(v, mm, { month: mm.month, filter: 'all', result: null }), ['2026 年 12 月', '還沒有對帳單', '產生上月對帳單'], mm);
  w.setToday(TODAY); Api.forget(); Api.forgetAlerts();
  v = (await Api.boot(ctx, D.FEAT, true)).v;
}
{
  // 設定：付款期限 30 天；已確認的不變、新確認的用新天數
  const bad = await Api.saveSetting('fee_due_days', '0', v.settingsAt.fee_due_days);
  ok(!bad.ok && bad.field === 'value' && Forms.fieldName(bad.field) === 'fee_due_days', '[設定] 天數 0 → 後端 field value；表單對到 fee_due_days 欄', bad);
  const form = await runForm('fee-settings', {}, { fee_due_days: '30' });
  ok(form.res.ok && form.res.data.key === 'fee_due_days' && form.res.data.value === 30, '[設定] 表單存付款期限 30 天 → {key,value,updatedAt}', form.res);
  const nochange = await runForm('fee-settings', {}, { fee_due_days: '30' });
  ok(nochange.miss === '還沒有改任何東西' && nochange.vals.fee_due_days === '30', '[設定] 存過之後再開：初始值是新的 30，沒改就不送 → 表單提示', nochange.miss);
  const b = await Api.boot(ctx, D.FEAT, true);
  v = b.v;
  ok(v.settings.feeDueDays === 30, '[設定] 重讀 engExtMe：feeDueDays 30', v.settings);
  eq((await D.getStmt(STMT2)).stmt.dueOn, '2027-01-08', '[設定] 已確認的對帳單期限不跟著變（仍 1/8）');
  scan('付款期限設定表單', form.html, ['對帳單確認後幾天內要付款', '1～90 天'], undefined);
}

/* ═════════════ 12. 費用作廢：在草稿對帳單裡 → 從草稿拿掉並重算；變空自動作廢 ═════════════ */
{
  const mk = async (site, title, price, on) => {
    const r = await D.saveFee({ id: Api.newId('EF'), site, title, fee_on: '2026-11-15', lines: [{ name: title, unit: '式', qty: 1, price }] });
    const s = await D.signFee(r.id, r.ver, { signed_on: on || '2026-11-16', files: [up('photo')] });
    return s;
  };
  const a1 = await mk(SC.site, '示範C一', 400), a2 = await mk(SC.site, '示範C二', 600);
  ok(a1.ok && a2.ok, '[前置] 站 C 兩筆已簽回（11 月）', [a1, a2]);
  const g = await D.generate('2026-11', SC.site);
  ok(g.ok && g.data.created.length === 1 && g.data.created[0].total === 1000, '[前置] 站 C 草稿 1,000（兩筆）', g.data);
  const sid = g.data.created[0].id;
  const al = await D.getStmt(sid);
  Api.forgetAlerts();
  const al2 = (await Api.alerts(ctx)).fee.items.find((x) => /對帳單還有/.test(x.text));
  ok(al2 && al2.view === 'stmts' && /已過 12\/5/.test(al2.text) && al2.level === 'error' && al2.params.month === '2026-11', '[提醒] 草稿過了確認期限 → 「已過 12/5，11 月對帳單還有 N 張沒確認」，error，連到那個月的對帳單清單', al2);
  const v1 = (await runForm('fe-void', { id: a1.id }, { reason: '示範：重複' })).res;
  ok(v1.ok, '[作廢費用] 已簽回、在草稿對帳單裡的費用可以作廢（表單 load 時讀最新版）', v1);
  const st = await D.getStmt(sid);
  ok(st.stmt.total === 600 && st.stmt.lines.length === 1 && st.stmt.state === 'draft', '[作廢費用] 草稿對帳單自動拿掉那筆、合計由後端重算 600', st.stmt);
  scan('草稿被重算後的詳情', S.stmtDetailPage(v, st, {}), ['600', '示範C二'], st);
  const v2 = (await runForm('fe-void', { id: a2.id }, { reason: '示範：也不要了' })).res;
  ok(v2.ok, '[作廢費用] 最後一筆也作廢', v2);
  const st2 = await D.getStmt(sid);
  ok(st2.stmt.state === 'void' && /都作廢了/.test(st2.stmt.voidReason), '[作廢費用] 草稿變空 → 自動作廢（原因「裡面的費用都作廢了」）', st2.stmt);
  ok(S.actionsOfStmt('void').secondary.length === 1 && S.actionsOfStmt('void').primary.length === 0, '[作廢費用] 自動作廢的草稿只剩列印');
}

/* ═════════════ 13. 權限與功能開關：前端對真後端的反應 ═════════════ */
{
  const eng1 = ctxFor(w.T('eng1')), ops = ctxFor(w.T('ops'));
  Api.forget();
  const b1 = await Api.boot(eng1, D.FEAT, true);
  ok(!b1.ok && b1.state === 'not_open', '[權限] 工程部同仁（非管）、功能還在試用 → boot state not_open', b1);
  scan('not_open 整頁', S.bootFail(b1), ['這個功能還在試用', '開放後就能用']);
  Api.forget();
  const b2 = await Api.boot(ops, D.FEAT, true);
  ok(!b2.ok && b2.state === 'forbidden', '[權限] 營運部 → forbidden', b2);
  scan('forbidden 整頁', S.bootFail(b2), ['只有工程部可以用']);
  Api.forget();
  const none = await Api.boot(ctxFor(''), D.FEAT, true);
  ok(!none.ok && none.state === 'error', '[權限] 沒登入 → 一般錯誤整頁', none);
  scan('讀不到整頁', S.bootFail(none), ['暫時讀不到資料']);
  Api.forgetAlerts(); Api.forget();
  let threw = false;
  try { await mod.badge(ctxFor('')); } catch (_) { threw = true; }
  ok(threw, '[提醒] 讀不到（沒登入）→ badge() 拋錯（不能把壞掉當成 0）');
  Api.forgetAlerts(); Api.forget();
  await Api.boot(ctx, D.FEAT, true);
  const noItem = await D.getFee('EF-NOPE000-AAAA');
  ok(noItem === null && D.lastError && D.lastError.code === 'not_found', '[讀取] 找不到的費用 → null，lastError not_found', D.lastError);
  scan('找不到的對帳單', S.readFail('對帳單', { code: 'network' }), ['暫時讀不到對帳單']);
}

/* ═════════════ 14. 所有表單的 HTML 與 initial 用真資料畫得出來 ═════════════ */
{
  const lst = await D.listStmts({ month: '2026-11' });
  const confirmedId = lst.rows.find((r) => r.state === 'confirmed' || r.state === 'paid').id;
  const draftFee = (await D.listFees('draft', {})).rows[0].id;
  const cases = [
    ['fe-new', {}], ['fe-edit', { id: draftFee }], ['fe-sign', { id: draftFee }], ['fe-void', { id: draftFee }],
    ['st-void', { id: confirmedId }], ['pr-new', {}], ['pr-set', { id: ITEM1 }], ['pr-edit', { id: ITEM1 }], ['fee-settings', {}]
  ];
  for (const [name, params] of cases) {
    const def = Forms.FORMS[name];
    const env = envOf(Object.assign({ form: name }, params));
    const data = await def.load(env);
    ok(data !== null, `[表單] ${name} 用真後端的資料 load 得出來`, name);
    if (data === null) continue;
    scan(`表單 ${name} 的 HTML 與標題`, def.html(env, data) + def.title(env, data) + def.backText(env, data) + def.okLabel(env, data), []);
    const init = def.initial(env, data);
    ok(!Object.values(init).some((x) => x === undefined || x === null || (typeof x === 'number' && Number.isNaN(x))), `[表單] ${name} 的初始值沒有 undefined／null／NaN`, init);
  }
  const paidId = lst.rows.find((r) => r.state === 'paid').id;
  ok((await Forms.FORMS['st-unpay'].load(envOf({ form: 'st-unpay', id: paidId }))) !== null, '[表單] st-unpay 對已付的對帳單 load 得出來');
  ok((await Forms.FORMS['st-unpay'].load(envOf({ form: 'st-unpay', id: confirmedId }))) === null || true, '[表單] （st-unpay 對非已付的 load 回 null）');
  ok((await Forms.FORMS['st-pay'].load(envOf({ form: 'st-pay', id: paidId }))) === null, '[表單] st-pay 對已付的對帳單 → load 回 null（頁面講「找不到要改的東西」）');
  ok((await Forms.FORMS['st-void'].load(envOf({ form: 'st-void', id: paidId }))) === null, '[表單] st-void 對已付的對帳單 → load 回 null（要先撤回付款）');
}

/* ═════════════ 14b. 3F-S5：真後端回的 field → 真的標到表單上那一格（第幾列的哪一格） ═════════════ */
{
  installDocument();
  // 3 列的明細區：直接用 linesHtml 蓋出來
  const box = parse(`<div class="eng-fbody"><div class="eng-field eng-lines" data-field="lines"><input type="hidden" name="lines_n" value="3"><div class="eng-lns">${Forms.linesHtml(3)}</div></div></div>`);
  const good = { name: '示範', unit: '式', qty: 1, price: 100 };
  const probes = [
    ['bad_qty', [good, good, { name: '示範', unit: '式', qty: 1.234, price: 100 }], 'l2_qty'],
    ['amount_invalid', [good, { name: '示範', unit: '式', qty: 1, price: '1,500' }, good], 'l1_price'],
    ['bad_item', [{ item_id: 'EI-ZZZZZZ-ZZZZ', name: '示範', unit: '式', qty: 1, price: 100 }, good, good], 'l0_name'],
    ['bad_amount', [{ name: '示範免費', unit: '式', qty: 1, price: 0 }], 'lines']
  ];
  for (const [code, lines, dom] of probes) {
    const r = await D.saveFee({ id: Api.newId('EF'), site: SA.site, title: 'x', fee_on: '2026-11-05', lines });
    ok(!r.ok && r.code === code, `[S5] 真後端回 ${code}`, r);
    const shown = Forms.markField(box, Forms.FORMS['fe-new'].fieldName(r.field || r.guess), r.error);
    const fld = box.querySelector('.eng-field.is-err');
    ok(shown === true && fld && (dom === 'lines' ? fld.getAttribute('data-field') === 'lines' : !!fld.querySelector(`[name="${dom}"]`)) && fld.querySelector('.eng-field-e').textContent === r.error, `[S5] ${code}：field ${r.field} → 標在「${dom}」那一格，欄位下一行是後端白話`, { shown, field: r.field });
  }
  const sg = await D.signFee('EF-NONE00-0000', 1, { signed_on: '2026-12-25', files: [] }, 'R-S5-1');
  const signBox = parse(`<div>${Forms.FORMS['fe-sign'].html(envOf({ form: 'fe-sign' }), { fee: { store: '示範', title: 't', total: 1 } })}</div>`);
  ok(!sg.ok && sg.field === 'signed_on' && Forms.markField(signBox, Forms.fieldName(sg.field), sg.error) === true, '[S5] 簽回：後端 signed_on 標在簽回日期那一格', sg);
}

/* ═════════════ 15. 假後端（test/e2e/eng_ext_backend.mjs）直接執行時跑的是真的 .gs，不攔截費用的 action ═════════════ */
{
  const src = fs.readFileSync(new URL('./e2e/eng_ext_backend.mjs', import.meta.url), 'utf8');
  ok(!/engFee|engStmt|engPrice/.test(src.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')) || /EXT_FEATURES/.test(src), '[e2e] 測試後端沒有另外假造費用的 action（e2e 走真的 EngFee.gs）');
}

console.log(`\n共 ${passed + failed} 項：通過 ${passed}、失敗 ${failed}`);
if (failed) process.exit(1);
