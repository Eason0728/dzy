// node test/eng-repair-wire.test.mjs —— 工程部門第二批「前後端對接」測試（2026-12-26，工作包 2I）。
// 前端的資料層（modules/eng-repair/data.js、modules/eng-shared/ext-api.js）接到「真的」後端（EngExt／EngVendor／EngRepair.gs，
// 沙盒是 test/eng-world.mjs，跟 eng-repair.mock.test.mjs 同一套）：ctx.api.call 把 (action, payload) 轉成後端 doPost，再照平台 api.js 的整理方式回給前端。
// 跑完整流程：初始化 → 建廠商 → 加報價（PDF＋圖檔）→ 建報修（照片檔案索引）→ 派工 → 換站（含一次跳站、一次退回）→ 補備註（含結案後）
// → 作廢 → 停用廠商 → 廠商被清掉 → 讀清單與首頁提醒。每一步把後端真的回傳餵給前端的畫面產生函式（screens.js、forms.js 的表單 HTML 與 submit），
// 斷言：HTML 沒有 undefined、[object Object]、NaN，關鍵字（店名、廠商名、站名、日期）有出現；錯誤的 field 對得到表單上的欄位。
// 不開瀏覽器、不跑 Playwright。⚠ dzy 是公開 repo：全部假資料（示範工程師甲、示範冷凍空調行、0900-000-00x）。
'use strict';

import crypto from 'node:crypto';
import fs from 'node:fs';
import { buildWorld } from './eng-world.mjs';
import * as Api from '../modules/eng-shared/ext-api.js';
import * as D from '../modules/eng-repair/data.js';
import * as S from '../modules/eng-repair/screens.js';
import * as Forms from '../modules/eng-repair/forms.js';
import mod from '../modules/eng-repair/index.js';

let passed = 0, failed = 0;
const J = (x) => JSON.stringify(x);
function ok(cond, label, extra) {
  if (cond) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + String(typeof extra === 'string' ? extra : J(extra)).slice(0, 1500) : '')); }
}
const eq = (got, want, label) => ok(J(got) === J(want), label, { got, want });

const w = buildWorld();
const sb = w.sb;
const A = w.admin;
const D_ = (n) => '2026-12-' + String(n).padStart(2, '0');       // 假時鐘今天＝2026-12-24
const TODAY = D_(24);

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
/* ── 畫面 HTML 的掃描：不能有 undefined、[object Object]、NaN；關鍵字都要出現 ── */
function scan(label, html, words) {
  if (DUMP) fs.appendFileSync(DUMP, '## ' + label + '\n' + stripTags(String(html)) + '\n\n');
  const bad = ['undefined', '[object Object]', 'NaN', 'null'].filter((b) => html.indexOf(b) !== -1);
  ok(typeof html === 'string' && html.length > 20 && !bad.length, `[畫面] ${label}：沒有 ${bad.join('、') || 'undefined／[object Object]／NaN／null'}`, bad.length ? bad.map((b) => b + ' ⇒ ' + html.slice(Math.max(0, html.indexOf(b) - 80), html.indexOf(b) + 80)) : html.slice(0, 100));
  const miss = (words || []).filter((x) => html.indexOf(x) === -1);
  ok(!miss.length, `[畫面] ${label}：關鍵字都在（${(words || []).join('、')}）`, { 缺: miss, 前文: html.slice(0, 300) });
}

/* ── 檔案：沙盒的假上傳（跟 eng-repair.mock.test.mjs 同一套）── */
const actorOf = () => sb.engEnter_(A, 'edit').actor;
let fseq = 0;
function up(kind, mime) {
  kind = kind || 'photo'; fseq++;
  const hex = crypto.createHash('sha256').update('wire' + fseq).digest('hex');
  const m = mime || (kind === 'photo' ? 'image/jpeg' : 'application/pdf');
  const r = sb.engFileRegister_(actorOf(), { kind, mime: m, bytes: 1000 + fseq, sha256: hex, name: 'x' });
  if (!r.ok) throw new Error('register ' + J(r));
  const c = sb.engFileCommit_(r.id, { bytes: 1000 + fseq, sha256: hex });
  if (!c.ok) throw new Error('commit ' + J(c));
  return r.id;
}

/* ═════════════ 0. 初始化：第一批、第二批 repair；前端 boot 自動初始化 ═════════════ */
ok(w.post('engSetup', {}, A).ok, '[前置] 第一批初始化');
const ctx = ctxFor(A);
Api.forget(); Api.forgetAlerts();
const boot = await Api.boot(ctx, D.FEAT, true);
ok(boot.ok && calls.includes('engExtSetup'), '[初始化] 管理者第一次打開：前端自動呼叫 engExtSetup 並讀到 engExtMe', boot);
const v = boot.v;
ok(v.isAdmin && v.inited && v.open && v.today === TODAY && v.sites.length >= 2 && v.skills.length >= 5 && v.settings.repairSlowDays === 7, '[初始化] viewer：身分、今天、門市、類別、提醒天數', { today: v.today, sites: v.sites.length, skills: v.skills.length });
ok(v.limits && v.limits.photoMax === 184320 && v.settingsAt && typeof v.settingsAt.repair_slow_days === 'string', '[初始化] limits 與 settingsAt 有給（存設定要帶 expected_at）', v.settingsAt);
const SITE = v.sites.find((s) => s.kind === 'store');
const SITE2 = v.sites.filter((s) => s.kind === 'store')[1];
const STORE = SITE.name, STORE2 = SITE2.name;
const stOf = { sub: '', q: '', skill: '', showOff: false };

/* 表單的環境：forms.js 的 load／html／initial／missing／submit／done 都用這個走 */
const envOf = (params) => ({ v, ctx, params: Object.assign({}, params), nav() {}, rerender() {}, toast() {}, confirm: async () => true });
let hseq = 0;
const handle = () => ({ id: (p) => Api.newId(p), reqId: 'R-WIRE-' + (++hseq) });
/** 走一張表單：load → html → initial → missing → submit（values 蓋在 initial 上）。回 { res, html, data, def } */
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
const detail = async (id) => S.detailPage(v, await D.getRepair(id));

/* ═════════════ 1. 廠商：建、加報價、清單與資料卡 ═════════════ */
const V1 = Api.newId('EW'), V2 = Api.newId('EW');
let vend1;
{
  const r = await runForm('vd-new', {}, { name: '示範冷凍空調行', contact: '示範聯絡人', phone: '0900-000-002', skills: ['s03'], note: '示範備註' });
  ok(r.res && r.res.ok && r.res.id && r.res.ver === 1, '[廠商] vd-new 表單送出 → 後端回 {id, ver:1}', r.res);
  eq(r.def.done(r.res, r.env, r.data, r.vals).params, { id: r.res.id }, '[廠商] 建好之後導去這家的資料卡（用後端回的 id）');
  vend1 = r.res.id;
  ok(r.res.data.vendor.name === '示範冷凍空調行' && Array.isArray(r.res.data.quotes) && Array.isArray(r.res.data.repairs) && r.res.data.vendor.stats.dispatchN === 0, '[廠商] 寫入回傳＝{id, ver, vendor, quotes, repairs}（vendor 含 stats）', Object.keys(r.res.data));
  scan('廠商資料卡（剛建好、還沒有任何紀錄）', S.vendorPage(v, r.res.data), ['示範冷凍空調行', '冷凍冷藏', '0900-000-002', '還沒有報價紀錄', '還沒有派工紀錄', '還沒有結案的單']);
  const r2 = await D.saveVendor({ id: V2, name: '示範水電行', contact: '', phone: '', skills: ['s01'], note: '' });
  ok(r2.ok && r2.id === V2, '[廠商] 第二家（電話、聯絡人空白）建好', r2);
  const dupName = await D.saveVendor({ id: Api.newId('EW'), name: '示範 冷凍空調行', skills: [] });
  ok(!dupName.ok && dupName.code === 'dup_name' && dupName.field === 'name', '[廠商] 同名（空白不同）→ dup_name 標在 name 欄', dupName);
  const badPhone = await D.saveVendor({ id: Api.newId('EW'), name: '示範電話錯誤行', phone: 'abc', skills: [] });
  ok(!badPhone.ok && badPhone.code === 'bad_request' && badPhone.field === 'phone', '[廠商] 電話格式錯 → field phone', badPhone);
  ok(r.html.indexOf('name="name"') !== -1 && r.html.indexOf('name="phone"') !== -1 && r.html.indexOf('data-name="skills"') !== -1, '[廠商] 表單上找得到 name、phone、skills 三個欄位（錯誤才標得到）');
}
// 修改（帶 ver）：資料卡拿到的 ver 要對
{
  const g = await D.getVendor(vend1);
  const r = await runForm('vd-edit', { id: vend1 }, { note: '示範備註（改過）' });
  ok(r.res.ok && r.res.ver === g.vendor.ver + 1 && r.res.data.vendor.note === '示範備註（改過）', '[廠商] vd-edit 帶資料卡的 ver 存檔 → ver+1', r.res);
  const stale = await D.saveVendor({ id: vend1, ver: g.vendor.ver, name: '示範冷凍空調行', skills: ['s03'] });
  ok(!stale.ok && stale.conflict === true && stale.current && stale.current.vendor && stale.current.vendor.ver === r.res.ver, '[廠商] 用舊 ver 存 → conflict，current 是整包（含 vendor.ver）', stale);
  scan('conflict 的 current 餵給廠商資料卡', S.vendorPage(v, stale.current), ['示範冷凍空調行', '示範備註（改過）']);
}
// 報價：PDF＋圖檔報價單＋照片
let quoteId, quoteVer;
{
  const pdf = up('doc'), jpgDoc = up('doc', 'image/jpeg'), ph = up('photo');
  const r = await runForm('vd-quote', { id: vend1 }, { title: '壓縮機更換報價', on: D_(20), amount: '38,000', ref_id: '' }, { ok: 3, ids: [pdf, jpgDoc, ph] });
  ok(r.res.ok && r.res.id === r.res.data.quote.id && r.res.ver === r.res.data.quote.ver && r.res.id !== vend1, '[報價] 寫入回的 id／ver 是「報價那筆」的（不是廠商的），另有 quote', { id: r.res.id, ver: r.res.ver, vendorVer: r.res.data.vendor && r.res.data.vendor.ver });
  const q = r.res.data.quote;
  eq(q.files.map((f) => f.type), ['pdf', 'doc', 'photo'], '[報價] 檔案是物件 {id,kind,type,bytes}：PDF＝pdf、圖檔報價單＝doc、照片＝photo');
  ok(q.files.every((f) => f.id && f.kind && typeof f.bytes === 'number'), '[報價] 檔案物件四個欄位都有', q.files);
  quoteId = q.id; quoteVer = q.ver;
  const page = S.vendorPage(v, await D.getVendor(vend1));
  scan('廠商資料卡（有報價）', page, ['壓縮機更換報價', '38,000', '看報價單 1', '看報價單 2', pdf, ph, C_dw('2026-12-20')]);
  ok((page.match(/data-act="rp-openfile"/g) || []).length === 2, '[報價] PDF 與圖檔報價單各一顆「看報價單」，照片走縮圖（不重複）');
  const dupQ = await D.addQuote({ id: q.id, vendor_id: vend1, on: D_(20), title: '壓縮機更換報價', amount: 38000, files: [] });
  ok(dupQ.ok && dupQ.dup === true, '[報價] 同編號重送 → dup:true（斷線重按不會多一筆）', dupQ);
  const noAmt = await D.addQuote({ id: Api.newId('EN'), vendor_id: vend1, on: D_(21), title: '示範無金額報價', files: [] });
  ok(noAmt.ok && noAmt.data.quote.amount === null, '[報價] 不填金額 → amount null', noAmt);
  scan('資料卡（沒填金額的報價）', S.vendorPage(v, await D.getVendor(vend1)), ['示範無金額報價', '沒填金額']);
  const badAmt = await D.addQuote({ id: Api.newId('EN'), vendor_id: vend1, on: D_(21), title: '示範', amount: 12.5, files: [] });
  ok(!badAmt.ok && badAmt.code === 'amount_invalid' && badAmt.field === 'amount', '[報價] 金額 12.5 → amount_invalid 標在 amount', badAmt);
  const futureQ = await D.addQuote({ id: Api.newId('EN'), vendor_id: vend1, on: D_(30), title: '示範', files: [] });
  ok(!futureQ.ok && futureQ.code === 'bad_date' && futureQ.field === 'on', '[報價] 晚於今天 → bad_date 標在 on', futureQ);
  const voidQ = await runForm('vd-qvoid', { id: vend1, q: noAmt.id }, { reason: '示範：打錯' });
  ok(voidQ.res.ok && voidQ.res.id === noAmt.id && voidQ.res.data.quote.state === 'void', '[報價] vd-qvoid 用報價自己的 ver 作廢 → 成功，quote.state=void', voidQ.res);
  const after = S.vendorPage(v, await D.getVendor(vend1));
  ok(after.indexOf('示範無金額報價') === -1, '[報價] 作廢的不再出現在資料卡');
}
function C_dw(ymd) { return ymd.slice(5, 7).replace(/^0/, '') + '/' + ymd.slice(8, 10).replace(/^0/, ''); }

/* ═════════════ 2. 建報修（照片檔案索引） ═════════════ */
let R1, R1ver;
{
  const ph1 = up('photo'), ph2 = up('photo');
  const noPhoto = await runForm('rp-new', {}, { site: SITE.site, title: '冷藏櫃不冷', reported_on: D_(22) }, { ok: 0, ids: [] });
  ok(noPhoto.miss && /照片/.test(noPhoto.miss), '[建單] 表單自己先擋：還沒附照片', noPhoto.miss);
  const noPhotoBack = await D.createRepair({ id: Api.newId('ER'), site: SITE.site, title: '冷藏櫃不冷', reported_on: D_(22), photos: [] });
  ok(!noPhotoBack.ok && noPhotoBack.code === 'need_photo' && noPhotoBack.field === 'photos', '[建單] 後端 need_photo → field photos（表單有 photos 上傳框）', noPhotoBack);
  ok(noPhoto.html.indexOf('data-name="photos"') !== -1 && noPhoto.html.indexOf('data-name="site"') !== -1 && noPhoto.html.indexOf('name="reported_on"') !== -1, '[建單] 表單上找得到 photos、site、reported_on 欄位');
  ok(!/equip|連到設備/.test(noPhoto.html), '[建單] 報修表單這一輪沒有「連到設備」欄位（equip_id 後端一律 bad_request）');
  ok(noPhoto.html.indexOf('data-kind="media"') !== -1 && /accept="image\/\*,video\/mp4,video\/quicktime"/.test(noPhoto.html) && noPhoto.html.indexOf('data-max-video="3"') !== -1, '[建單] 表單收照片或影片（上傳框 data-kind=media、accept 照片＋mp4／mov、最多 3 支影片）');
  const eqTry = await Api.write('engRepairCreate', { id: Api.newId('ER'), site: SITE.site, title: 'x', reported_on: D_(22), photos: [ph1], equip_id: 'EQ-ABCDEF-ABCD' });
  ok(!eqTry.ok && eqTry.code === 'bad_request' && eqTry.field === 'equip_id', '[建單] 後端對 equip_id 給值一律 bad_request（設備是第四批）', eqTry);
  const badSite = await D.createRepair({ id: Api.newId('ER'), site: 'U:nope', title: 'x', reported_on: D_(22), photos: [ph1] });
  ok(!badSite.ok && badSite.code === 'bad_request' && badSite.field === 'site', '[建單] 店不對 → field site', badSite);
  const future = await D.createRepair({ id: Api.newId('ER'), site: SITE.site, title: 'x', reported_on: D_(30), photos: [ph1] });
  ok(!future.ok && future.code === 'bad_date' && future.field === 'reported_on', '[建單] 報修日晚於今天 → bad_date 標在 reported_on', future);

  const r = await runForm('rp-new', {}, { site: SITE.site, title: '冷藏櫃不冷', detail: '下午開始溫度 12 度', skill: 's03', urgent: '1', reported_on: D_(22), reporter: '示範店長' }, { ok: 2, ids: [ph1, ph2] });
  ok(r.res.ok && r.res.id && r.res.ver === 1, '[建單] rp-new 表單送出 → {id, ver:1}', r.res);
  const d = r.res.data;
  ok(['id', 'ver', 'repair', 'stations', 'timeline', 'vendor', 'docsLink'].every((k) => k in d), '[建單] 寫入回傳＝engRepairGet 整包加 id、ver', Object.keys(d));
  eq(d.repair.photos.map((f) => [f.id, f.kind, f.type]), [[ph1, 'photo', 'photo'], [ph2, 'photo', 'photo']], '[建單] repair.photos 是檔案物件（id、kind、type）');
  ok(d.repair.skillName === '冷凍冷藏' && d.repair.createdBy === '系統管理者' && d.repair.vendorId === '' && d.repair.sentOn === '' && d.repair.offReason === undefined, '[建單] 多給的欄位：skillName、createdBy、vendorId、sentOn…', d.repair);
  R1 = r.res.id; R1ver = r.res.ver;
  eq(r.def.done(r.res, r.env, r.data, r.vals).params, { id: R1 }, '[建單] 建好之後導去詳情（用後端回的 id）');
  scan('建單回傳直接餵詳情頁', S.detailPage(v, d), [STORE, '冷藏櫃不冷', '待處理', '下午開始溫度 12 度', '影響營業', '冷凍冷藏', '示範店長', '第 2 天', '派廠商', ph1, ph2]);
  const again = await D.createRepair({ id: R1, site: SITE.site, title: '冷藏櫃不冷', reported_on: D_(22), photos: [ph1, ph2] });
  ok(again.ok && again.dup === true && again.id === R1, '[建單] 同編號重送 → dup:true（回同一張）', again);
  // 檔案被別人綁走：file_invalid 標在 photos
  const used = await D.createRepair({ id: Api.newId('ER'), site: SITE.site, title: 'x', reported_on: D_(22), photos: [ph1] });
  ok(!used.ok && used.code === 'file_invalid' && used.field === 'photos', '[建單] 照片已綁在別張單 → file_invalid 標在 photos', used);
}

/* ═════════════ 3. 派工、換站（跳站、退回）、備註、結案 ═════════════ */
{
  // 派工表單：只列使用中的廠商；挑停用的、不挑、換廠商都有對應欄位
  const dispatchForm = await runForm('rp-dispatch', { id: R1 }, { vendor_id: '' }, null);
  ok(dispatchForm.miss === '還沒挑廠商', '[派工] 沒挑廠商表單先擋', dispatchForm.miss);
  scan('派工表單 HTML', dispatchForm.html, ['示範冷凍空調行', '示範水電行', '派工日']);
  ok(dispatchForm.html.indexOf('data-name="vendor_id"') !== -1 && dispatchForm.html.indexOf('data-name="to"') !== -1 && dispatchForm.html.indexOf('name="on"') !== -1, '[派工] 表單上找得到 vendor_id、to、on');
  const noV = await D.stepRepair(R1, R1ver, { to: 'sent', on: D_(23) });
  ok(!noV.ok && noV.code === 'need_vendor' && noV.field === 'vendor_id', '[派工] 後端 need_vendor → field vendor_id', noV);
  const earlier = await D.stepRepair(R1, R1ver, { to: 'sent', on: D_(21), vendor_id: vend1 });
  ok(!earlier.ok && earlier.code === 'bad_date' && earlier.field === 'on', '[派工] 派工日早於報修日 → bad_date 標在 on', earlier);

  const sent = await runForm('rp-dispatch', { id: R1 }, { vendor_id: vend1, on: D_(23), to: 'sent' });
  ok(sent.res.ok && sent.res.ver === R1ver + 1 && sent.res.data.repair.state === 'sent' && sent.res.data.repair.vendorId === vend1, '[派工] 派給示範冷凍空調行 → state sent、vendorId、ver+1', sent.res);
  R1ver = sent.res.ver;
  const d = sent.res.data;
  eq(d.vendor && [d.vendor.name, d.vendor.phone, d.vendor.state], ['示範冷凍空調行', '0900-000-002', 'active'], '[派工] 回傳的 vendor 物件（名字、電話、state）');
  eq(d.timeline[0].vendor, '示範冷凍空調行', '[派工] 時間線事件的 vendor 是「名字字串」');
  eq(d.timeline[0].vendorId, vend1, '[派工] 另附 vendorId');
  eq(d.stations.map((s) => s.key + ':' + (s.on ? 'Y' : 'n')), ['wait:Y', 'sent:Y', 'doing:n', 'check:n', 'closed:n'], '[派工] 五站：到 sent 為止有日期');
  scan('派工後的詳情頁（用寫入回傳）', S.detailPage(v, d), [STORE, '已派廠商', '示範冷凍空調行', '0900-000-002', '派給 示範冷凍空調行', '聯絡人 示範聯絡人', '12/23', '廠商開始處理', '退回上一站', '第 2 天']);
  ok(/要換廠商，請先退回到「待處理」/.test(S.detailPage(v, d)), '[派工] 已派廠商的詳情頁有講「要換廠商請先退回待處理」', stripTags(S.detailPage(v, d)).slice(0, 400));
  const list = await D.listRepairs('open');
  const row = list.rows.find((x) => x.id === R1);
  ok(row.ageDays === 2 && row.stepDays === 1 && row.vendor.name === '示範冷凍空調行' && row.photoN === 2, '[清單] 列有 ageDays（2）、stepDays（1）、vendor{id,name}、photoN', row);
  scan('清單頁（派出去的單）', S.listPage(v, list, { filter: 'open', sub: '', q: '' }), [STORE, '冷藏櫃不冷', '示範冷凍空調行', '派出 1 天', '第 2 天', '已派廠商']);

  // 已派廠商的單：換成別家 → bad_state（field vendor_id）；帶同一家沒關係
  const swap = await D.stepRepair(R1, R1ver, { to: 'doing', on: D_(23), vendor_id: V2 });
  ok(!swap.ok && swap.code === 'bad_state' && swap.field === 'vendor_id' && /退回/.test(swap.error), '[換站] 已派廠商的單帶別家 vendor_id → bad_state（field vendor_id）、訊息講要先退回', swap);
  // 往前、同站：bad_state field to；表單沒有 to 欄位的畫面 → 當一般訊息
  const same = await D.stepRepair(R1, R1ver, { to: 'sent' });
  ok(!same.ok && same.code === 'bad_state' && same.field === 'to', '[換站] 同站 → bad_state（field to）', same);
  const stepForm = await runForm('rp-step', { id: R1, to: 'doing' }, { on: D_(23) });
  ok(stepForm.html.indexOf('name="to"') === -1 && stepForm.html.indexOf('data-name="to"') === -1, '[換站] rp-step 表單沒有 to 欄位 → field to 的錯誤只能顯示成一般訊息（markField 找不到會回 false）');
  ok(stepForm.res.ok && stepForm.res.data.repair.state === 'doing' && stepForm.res.data.repair.doingOn === D_(23), '[換站] rp-step（廠商開始處理）→ doing，doingOn', stepForm.res);
  R1ver = stepForm.res.ver;
  scan('處理中的詳情頁', S.detailPage(v, stepForm.res.data), ['廠商處理中', '廠商說修好了', '示範冷凍空調行']);

  // 退回：要寫原因
  const backForm = await runForm('rp-back', { id: R1 }, { reason: '' });
  ok(backForm.miss === '還沒寫退回的原因', '[退回] 沒寫原因表單先擋', backForm.miss);
  const noReason = await D.backRepair(R1, R1ver, '   ');
  ok(!noReason.ok && noReason.code === 'reason_required' && noReason.field === 'reason' && backForm.html.indexOf('name="reason"') !== -1, '[退回] 後端 reason_required → field reason（表單有 reason 欄）', noReason);
  const back = await runForm('rp-back', { id: R1 }, { reason: '零件不對，要重修' });
  ok(back.res.ok && back.res.data.repair.state === 'sent' && back.res.data.repair.doingOn === '' && back.res.data.repair.vendorId === vend1, '[退回] doing → sent：doingOn 清掉、廠商還在', back.res);
  R1ver = back.res.ver;
  const tl0 = back.res.data.timeline[0];
  ok(tl0.type === 'repair_step' && tl0.from === 'doing' && tl0.to === 'sent' && tl0.text === '零件不對，要重修', '[退回] 時間線最上面是退回事件（from、to、text 原因）', tl0);
  scan('退回後的詳情頁（時間線有退回與原因）', S.detailPage(v, back.res.data), ['退回：廠商處理中 → 已派廠商', '原因：零件不對，要重修', '已派廠商']);

  // 一次跳站：sent → check（中間 doing 記同一天、skip:true）
  const jump = await D.stepRepair(R1, R1ver, { to: 'check', on: D_(24), note: '更換壓縮機，已恢復 4 度', photos: [up('photo')] });
  ok(jump.ok && jump.data.repair.state === 'check' && jump.data.repair.doingOn === TODAY && jump.data.repair.checkOn === TODAY, '[跳站] sent → check 一次跳兩站：doingOn、checkOn 都是當天', jump);
  R1ver = jump.ver;
  const tl = jump.data.timeline;
  eq(tl.filter((e) => e.type === 'repair_step' && e.to === 'doing').map((e) => e.skip), [true, false], '[跳站] 中間站（doing）的事件 skip:true（最新的在上；下面那筆是更早、退回前正常換站的 skip:false）');
  eq(tl.filter((e) => e.type === 'repair_step' && e.to === 'check').map((e) => e.skip), [false], '[跳站] 目標站（check）的事件 skip:false');
  const noteEv = tl.find((e) => e.type === 'repair_note');
  ok(noteEv && noteEv.text === '更換壓縮機，已恢復 4 度' && noteEv.files.length === 1 && noteEv.files[0].type === 'photo', '[跳站] 換站附的備註與完工照片成一筆處理紀錄（files 是物件）', noteEv);
  scan('跳站後的詳情頁', S.detailPage(v, jump.data), ['完工待確認', '廠商說修好了'.replace('廠商說修好了', '確認結案'), '同一天一併標記', '更換壓縮機，已恢復 4 度', '處理紀錄', noteEv.files[0].id]);
  const back2 = await D.stepRepair(R1, R1ver, { to: 'sent' });
  ok(!back2.ok && back2.code === 'bad_state' && back2.field === 'to', '[換站] check → sent（往前）→ bad_state（field to）', back2);
  const staleStep = await D.stepRepair(R1, R1ver - 1, { to: 'closed', on: D_(24) });
  ok(!staleStep.ok && staleStep.conflict === true && staleStep.current && staleStep.current.repair.id === R1 && Array.isArray(staleStep.current.timeline), '[換站] 舊 ver → conflict，current 是整包（repair、stations、timeline…）', staleStep);
  scan('conflict 的 current 餵給詳情頁', S.detailPage(v, staleStep.current), [STORE, '完工待確認']);
  const preClose = await D.getRepair(R1);
  const noEarlier = await D.stepRepair(R1, R1ver, { to: 'closed', on: D_(23) });
  ok(!noEarlier.ok && noEarlier.code === 'bad_date' && noEarlier.field === 'on' && preClose.repair.checkOn === TODAY, '[換站] 結案日早於目前這一站 → bad_date 標在 on', noEarlier);

  // 結案
  const closed = await runForm('rp-step', { id: R1, to: 'closed' }, { on: D_(24), note: '' });
  ok(closed.res.ok && closed.res.data.repair.state === 'closed' && closed.res.data.repair.closedOn === TODAY, '[結案] rp-step（確認結案）→ closed、closedOn', closed.res);
  R1ver = closed.res.ver;
  eq(closed.res.data.stations.map((s) => s.on), [D_(22), D_(23), TODAY, TODAY, TODAY], '[結案] 五站的日期（5 站都有）');
  const closedPage = S.detailPage(v, closed.res.data);
  scan('結案後的詳情頁', closedPage, [STORE, '結案', '加備註', '示範冷凍空調行', '12/24']);
  eq(S.actionsOf('closed').links, [], '[結案] 結案後沒有改、退回、作廢（actionsOf）');
  ok(closedPage.indexOf('data-act="rp-void"') === -1 && closedPage.indexOf('data-act="rp-back"') === -1 && closedPage.indexOf('data-act="rp-edit"') === -1 && closedPage.indexOf('data-act="rp-note"') !== -1, '[結案] 結案後的詳情頁只剩「加備註」');
  const saveClosed = await D.saveRepair(R1, R1ver, { title: '改標題' });
  ok(!saveClosed.ok && saveClosed.code === 'bad_state', '[結案] 後端也擋：結案後改內容 → bad_state', saveClosed);
  const voidClosed = await D.voidRepair(R1, R1ver, '示範');
  ok(!voidClosed.ok && voidClosed.code === 'bad_state', '[結案] 結案後作廢 → bad_state', voidClosed);

  // 補備註（結案後也可以）
  const nph = up('photo');
  const nForm = await runForm('rp-note', { id: R1 }, { text: '廠商說要等零件，週四來' }, { ok: 1, ids: [nph] });
  ok(nForm.res.ok && nForm.res.id === R1 && nForm.res.data.timeline[0].type === 'repair_note' && nForm.res.data.timeline[0].files[0].id === nph, '[備註] 結案後 rp-note 成功：回傳 id 是報修單、時間線最上面是這筆備註', nForm.res);
  scan('補備註之後的詳情頁', S.detailPage(v, nForm.res.data), ['廠商說要等零件，週四來', '處理紀錄', nph]);
  const noteId = nForm.res.data.timeline[0].id;
  const dupNote = await D.noteRepair({ id: noteId, repair_id: R1, text: '廠商說要等零件，週四來', photos: [nph] });
  ok(dupNote.ok && dupNote.dup === true, '[備註] 同編號重送 → dup:true', dupNote);
  const emptyNote = await D.noteRepair({ id: Api.newId('EN'), repair_id: R1, text: '' });
  ok(!emptyNote.ok && emptyNote.code === 'bad_request' && emptyNote.field === 'text' && nForm.html.indexOf('name="text"') !== -1, '[備註] 空的 → bad_request 標在 text（表單有 text 欄）', emptyNote);
  const g = await D.getRepair(R1);
  scan('結案單的詳情頁（Get）', S.detailPage(v, g), [STORE, '冷藏櫃不冷', '結案', '廠商說要等零件，週四來', '退回：']);
  eq(g.timeline.filter((e) => e.type === 'repair_step').map((e) => e.from + '>' + e.to), ['check>closed', 'doing>check', 'sent>doing', 'doing>sent', 'sent>doing', 'wait>sent'], '[結案] 換站事件 6 筆（派工、開始處理、退回、跳過 doing、check、結案），新的在上');
}

/* ═════════════ 4. 第二張、第三張：wait 直接跳到 check、作廢、廠商停用／被清掉 ═════════════ */
let R2, R3, R4;
{
  // R2：待處理直接派工並標到「修好等確認」（wait → check 跳三站）
  const mk = async (title, site, extra) => {
    const r = await runForm('rp-new', {}, Object.assign({ site: site || SITE.site, title, reported_on: D_(23), urgent: '' }, extra || {}), { ok: 1, ids: [up('photo')] });
    if (!r.res || !r.res.ok) throw new Error('建單失敗 ' + J(r.res));
    return r.res;
  };
  const c2 = await mk('排水孔堵住', SITE2.site, { skill: 's01' });
  R2 = c2.id;
  const disp = await runForm('rp-dispatch', { id: R2 }, { vendor_id: V2, on: D_(24), to: 'check' });
  ok(disp.res.ok && disp.res.data.repair.state === 'check' && disp.res.data.repair.sentOn === TODAY && disp.res.data.repair.doingOn === TODAY && disp.res.data.repair.checkOn === TODAY, '[跳站] 待處理一次派到 check（派工表單 to=check）：sent／doing／check 都是當天', disp.res);
  eq(disp.res.data.timeline.filter((e) => e.type === 'repair_step').map((e) => e.to + ':' + e.skip), ['check:false', 'doing:true', 'sent:true'], '[跳站] 三筆事件：sent、doing 是 skip:true，check 是 skip:false（新的在上）');
  const sentEv = disp.res.data.timeline.find((e) => e.to === 'sent');
  ok(sentEv.vendor === '示範水電行' && sentEv.vendorId === V2, '[跳站] 跳站的 sent 事件仍帶廠商名字與 vendorId', sentEv);
  const html = S.detailPage(v, disp.res.data);
  scan('跳三站後的詳情頁', html, [STORE2, '排水孔堵住', '完工待確認', '示範水電行', '派給 示範水電行', '確認結案']);
  ok(html.indexOf('派給 示範水電行（同一天一併標記）') === -1 && html.indexOf('廠商處理中（同一天一併標記）') !== -1, '[跳站] 「已派廠商」那筆是派工本身，不標「同一天一併標記」；被跳過的「廠商處理中」才標', stripTags(html).slice(-300));

  // R3：作廢（待處理）
  const c3 = await mk('招牌燈不亮', SITE.site, {});
  R3 = c3.id;
  const noWhy = await D.voidRepair(R3, c3.ver, '');
  ok(!noWhy.ok && noWhy.code === 'reason_required' && noWhy.field === 'reason', '[作廢] 沒寫原因 → reason_required（field reason）', noWhy);
  const vf = await runForm('rp-void', { id: R3 }, { reason: '重複建單' });
  ok(vf.res.ok && vf.res.data.repair.state === 'void' && vf.res.data.repair.voidReason === '重複建單', '[作廢] rp-void → void、voidReason', vf.res);
  scan('作廢單的詳情頁', S.detailPage(v, vf.res.data), ['已作廢', '原因：重複建單', '招牌燈不亮']);
  eq(S.actionsOf('void'), { primary: [], note: null, links: [] }, '[作廢] 作廢之後什麼都不能做');
  const voidNote = await D.noteRepair({ id: Api.newId('EN'), repair_id: R3, text: '還想補一筆' });
  ok(!voidNote.ok && voidNote.code === 'bad_state', '[作廢] 作廢的單補備註 → bad_state', voidNote);
  const voidList = await D.listRepairs('void');
  scan('作廢清單', S.listPage(v, voidList, { filter: 'void', sub: '', q: '' }), ['招牌燈不亮', '已作廢']);

  // R4：派給 V2 做到 doing；之後 V2 被停用（單上照樣顯示、標已停用）
  const c4 = await mk('洗手台漏水', SITE2.site, { skill: 's01', urgent: '1' });
  R4 = c4.id;
  const s4 = await runForm('rp-dispatch', { id: R4 }, { vendor_id: V2, on: D_(23), to: 'doing' });
  ok(s4.res.ok && s4.res.data.repair.state === 'doing', '[派工] R4 派給 V2 並標成處理中（to=doing）', s4.res);
  const offForm = await D.offVendor(V2, (await D.getVendor(V2)).vendor.ver, true, '示範：不再合作');
  ok(offForm.ok && offForm.data.vendor.state === 'off' && offForm.data.vendor.offReason === '示範：不再合作', '[廠商] 停用：vendor.state=off、offReason', offForm);
  const g4 = await D.getRepair(R4);
  ok(g4.vendor && g4.vendor.state === 'off' && g4.vendor.name === '示範水電行', '[停用] 單上的廠商物件 state=off、名字還在', g4.vendor);
  scan('停用廠商的單詳情頁', S.detailPage(v, g4), ['示範水電行', '已停用', '洗手台漏水']);
  const vcard = S.vendorPage(v, await D.getVendor(V2));
  scan('停用廠商的資料卡', vcard, ['示範水電行', '已停用', '停用原因：示範：不再合作', '恢復使用', '洗手台漏水']);
  const lst = await D.listVendors({});
  ok(!lst.rows.some((x) => x.id === V2) && lst.rows.some((x) => x.id === vend1), '[停用] engVendorList 預設不含停用的', lst.rows.map((x) => x.name));
  const all = await D.listVendors({ include_off: true });
  scan('廠商清單（含停用）', S.vendorsPage(v, all, { q: '', skill: '', showOff: true }), ['示範冷凍空調行', '示範水電行', '已停用', '派工 1 次', '平均', '已停用 1 家']);
  const vendorStats = all.rows.find((x) => x.id === vend1).stats;
  ok(vendorStats.dispatchN === 1 && vendorStats.doneN === 1 && vendorStats.avgDays === 1 && vendorStats.openN === 0 && vendorStats.lastSentOn === D_(23), '[統計] 示範冷凍空調行：派工 1、完工 1、openN 0、lastSentOn 12/23（平均 1：2F 起起算日＝「待處理→已派廠商」那筆 12/23，到完工 12/24＝1 天；原本取最後一筆 to=sent＝12/24 退回那筆而算成 0）', vendorStats);
  // 新單挑停用廠商 → vendor_off（表單 field vendor_id）；停用的不在可選名單
  const c5 = await mk('排風扇很吵', SITE.site, {});
  const pickDef = Forms.FORMS['rp-dispatch'], pickEnv = envOf({ form: 'rp-dispatch', id: c5.id });
  const pickHtml = pickDef.html(pickEnv, await pickDef.load(pickEnv));
  ok(pickHtml.indexOf('示範水電行') === -1 && pickHtml.indexOf('示範冷凍空調行') !== -1, '[停用] 派工表單的可選名單不含停用的廠商', '');
  const offPick = await D.stepRepair(c5.id, c5.ver, { to: 'sent', on: D_(24), vendor_id: V2 });
  ok(!offPick.ok && offPick.code === 'vendor_off' && offPick.field === 'vendor_id', '[停用] 派給停用的廠商 → vendor_off（field vendor_id）', offPick);
  ok(Forms.FORMS['rp-dispatch'].reloadOn.includes('vendor_off'), '[停用] 派工表單遇到 vendor_off 會重畫成最新名單（reloadOn）');
  const back0 = await D.offVendor(V2, all.rows.find((x) => x.id === V2).ver, false);
  ok(back0.ok && back0.data.vendor.state === 'active' && back0.data.vendor.offReason === '', '[廠商] 恢復使用 → active、offReason 清空', back0);
  const bs = await D.offVendor(V2, back0.ver, false);
  ok(!bs.ok && bs.code === 'bad_state', '[廠商] 已經在使用中再恢復 → bad_state', bs);
  const offAgain = await D.offVendor(V2, back0.ver, true, '示範：再停用');
  ok(offAgain.ok, '[廠商] 再停用（後面「被清掉」那段會用）', offAgain);

  // 廠商被清掉：單的 vendor 物件 state:'gone'、名字「（找不到這家廠商）」；畫面不拋錯、不給連結
  const stx = sb.engStore_();
  const row = stx.findAny('eng_vendors', V2);
  row.purged = 'FB-WIRE';
  stx.save('eng_vendors', row);
  const gone = await D.getRepair(R4);
  ok(gone && gone.vendor && gone.vendor.state === 'gone' && gone.vendor.name === '（找不到這家廠商）' && gone.vendor.id === V2, '[被清掉] engRepairGet：vendor 物件 state:gone、名字「（找不到這家廠商）」', gone && gone.vendor);
  eq(gone.timeline.filter((e) => e.vendorId).map((e) => e.vendor), ['（找不到這家廠商）'], '[被清掉] 時間線事件的 vendor 字串也是「（找不到這家廠商）」');
  const goneHtml = S.detailPage(v, gone);
  scan('廠商被清掉的詳情頁', goneHtml, ['（找不到這家廠商）', '洗手台漏水', '廠商處理中']);
  ok(goneHtml.indexOf('"_view":"vendors"') === -1 && goneHtml.indexOf('tel:') === -1, '[被清掉] 廠商卡沒有連去資料卡的連結、沒有電話連結（點進去只會 not_found）', '');
  const goneList = await D.listRepairs('open');
  const goneRow = goneList.rows.find((x) => x.id === R4);
  ok(goneRow.vendor.name === '（找不到這家廠商）', '[被清掉] 清單列的 vendor.name 也是「（找不到這家廠商）」', goneRow.vendor);
  scan('廠商被清掉的清單', S.listPage(v, goneList, { filter: 'open', sub: '', q: '' }), ['（找不到這家廠商）', '洗手台漏水']);
  const goneDispatch = await D.stepRepair(R4, gone.repair.ver, { to: 'check', on: D_(24) });
  ok(goneDispatch.ok && goneDispatch.data.vendor.state === 'gone', '[被清掉] 單已經派過、廠商被清掉：照樣可以往後換站（回傳的 vendor 仍是 gone）', goneDispatch);
  scan('被清掉廠商的單換站之後', S.detailPage(v, goneDispatch.data), ['（找不到這家廠商）', '完工待確認']);
}

/* ═════════════ 5. 清單、計數、搜尋、首頁提醒 ═════════════ */
{
  const open = await D.listRepairs('open');
  ok(open.counts && ['wait', 'sent', 'doing', 'check', 'closed'].every((k) => typeof open.counts[k] === 'number'), '[清單] counts 五個數字都有', open.counts);
  eq(open.counts, { wait: 1, sent: 0, doing: 0, check: 2, closed: 1 }, '[清單] counts 是全部單的數字（R5 待處理 1、R2＋R4 等確認 2、R1 結案 1；作廢的不算）');
  const page = S.listPage(v, open, { filter: 'open', sub: '', q: '' });
  scan('進行中清單', page, ['待處理', '等確認', '排水孔堵住', '洗手台漏水', '排風扇很吵', '新增報修']);
  const closed = await D.listRepairs('closed');
  scan('已結案清單', S.listPage(v, closed, { filter: 'closed', sub: '', q: '' }), [STORE, '冷藏櫃不冷', '示範冷凍空調行', '結案']);
  const allL = await D.listRepairs('all');
  ok(allL.rows.length === 5 && allL.rows.some((x) => x.state === 'void'), '[清單] all 含作廢的（共 5 張）', allL.rows.map((x) => x.state));
  const q = await D.listRepairs('open', { q: '排水' });
  ok(q.rows.length === 1 && q.counts.check === 2, '[清單] 搜尋 q：列只剩符合的，counts 仍是全部單的數字', q);
  const bySite = await D.listRepairs('open', { site: SITE2.site });
  ok(bySite.rows.every((x) => x.site === SITE2.site) && bySite.rows.length === 2, '[清單] site 篩選', bySite.rows.map((x) => x.site));
  const byVendor = await D.listRepairs('all', { vendor_id: vend1 });
  eq(byVendor.rows.map((x) => x.id), [R1], '[清單] vendor_id 篩選');
  ok(allL.rows.every((x) => typeof x.ageDays === 'number' && 'stepDays' in x && x.stepOn !== undefined), '[清單] 每一列有 ageDays、stepOn、stepDays', allL.rows[0]);
  ok(!Forms.FORMS['rp-new'].html(envOf({}), {}).includes('equip_id'), '[清單] （表單不帶 equip_id）');
  const filterBad = await Api.call('engRepairList', { filter: 'nope' });
  ok(!filterBad.ok && filterBad.code === 'bad_request' && filterBad.field === 'filter', '[清單] filter 不對 → bad_request（field filter，畫面沒有這格 → 一般訊息）', filterBad);
}
{
  // 首頁提醒：badge、items 句子（後端組好）原樣轉給首頁
  Api.forgetAlerts();
  const items = await mod.alerts(ctx);
  const badge = await mod.badge(ctx);
  ok(badge === items.length && badge >= 3, '[提醒] badge 是 items 的數量（待處理 1＋等確認 2）', { badge, items: items.length });
  const text = items.map((i) => i.text + ' ' + i.sub).join('\n');
  scan('首頁提醒的句子', text, [STORE, '排風扇很吵', '還沒派廠商', '排水孔堵住', '洗手台漏水', '等你確認']);
  ok(items.every((i) => i.level && i.when && i.view === 'tickets' && i.params && i.params.id && typeof i.sub === 'string'), '[提醒] 每一則有 level、when、view=tickets、params.id、sub', items[0]);
  ok(items.some((i) => /（找不到這家廠商）/.test(i.text) === false), '[提醒] 等確認的句子沒有 undefined', '');
  // 時間往後：派出去的單超過天數 → 「派給… N 天還沒修好」；待處理的「第 N 天」跟著走
  const sentOld = await runForm('rp-new', {}, { site: SITE.site, title: '空調出風不冷', reported_on: D_(20), skill: 's02' }, { ok: 1, ids: [up('photo')] });
  const vv = await D.saveVendor({ id: Api.newId('EW'), name: '示範空調工程行', skills: ['s02'] });
  const sd = await D.stepRepair(sentOld.res.id, sentOld.res.ver, { to: 'sent', on: D_(21), vendor_id: vv.id });
  ok(sd.ok, '[提醒] 前置：空調單 12/21 派給示範空調工程行', sd);
  Api.forgetAlerts();
  const it2 = await mod.alerts(ctx);
  ok(!it2.some((x) => /空調出風不冷/.test(x.text)), '[提醒] 派出去 3 天、門檻 7 天：還不提醒', it2.map((x) => x.text));
  w.setToday('2027-01-05');
  Api.forget(); Api.forgetAlerts();
  const it3 = await mod.alerts(ctx);
  const slow = it3.find((x) => /空調出風不冷/.test(x.text));
  ok(slow && /派給示範空調工程行 15 天還沒修好/.test(slow.text) && slow.level === 'warn', '[提醒] 時間到 1/5：派出去 15 天 → 提醒（句子是後端組好的）', slow);
  scan('逾期提醒的句子', slow.text + ' ' + slow.sub, ['示範空調工程行', '15 天', '12/21']);
  const lateList = await D.listRepairs('open');
  const lateRow = lateList.rows.find((x) => x.id === sentOld.res.id);
  ok(lateRow.ageDays === 16 && lateRow.stepDays === 15, '[清單] 1/5 時：ageDays 16（12/20 起）、stepDays 15（12/21 派）', lateRow);
  scan('逾期的清單頁', S.listPage(v, lateList, { filter: 'open', sub: '', q: '' }), ['空調出風不冷', '派出 15 天', '第 16 天']);
  w.setToday('2026-12-24');
  Api.forget(); Api.forgetAlerts();
  await Api.boot(ctx, D.FEAT, true);
}

/* ═════════════ 6. 修改報修（Save）與設定 ═════════════ */
{
  const g = await D.getRepair(R2);
  eq(Forms.changes({ site: g.repair.site, title: g.repair.title, detail: g.repair.detail, skill: g.repair.skill, urgent: g.repair.urgent === '1' ? '1' : '', reported_on: g.repair.reportedOn, reporter: g.repair.reporter }, g.repair), {}, '[修改] 沒改任何欄位 → changes 是空的（用真後端的 repair 物件對初始值）');
  const edit = await runForm('rp-edit', { id: R2 }, { title: '排水孔堵住（已確認是油垢）', detail: '示範補充' });
  ok(edit.res.ok && edit.res.data.repair.title === '排水孔堵住（已確認是油垢）' && edit.res.ver === g.repair.ver + 1, '[修改] rp-edit 只送有改的欄位 → 存成功、ver+1', edit.res);
  scan('修改後的詳情頁', S.detailPage(v, edit.res.data), ['排水孔堵住（已確認是油垢）', '示範補充']);
  const dispatched = await D.getRepair(R1);   // 已結案；R2 在 check：改店要 bad_state field site
  const changeSite = await D.saveRepair(R2, edit.res.ver, { site: SITE.site });
  ok(!changeSite.ok && changeSite.code === 'bad_state' && changeSite.field === 'site', '[修改] 已派廠商的單改店 → bad_state（field site）；表單派了廠商就把店鎖住不送 site', changeSite);
  const lockedForm = Forms.FORMS['rp-edit'].html(envOf({ id: R2 }), { repair: edit.res.data.repair });
  ok(lockedForm.indexOf('不能換店') !== -1 && !dispatched.repair.photos.some((f) => !f.type), '[修改] 派了廠商的單：店欄位換成「不能換店」說明', '');
  const badTitle = await D.saveRepair(R2, edit.res.ver, { title: '' });
  ok(!badTitle.ok && badTitle.code === 'bad_request' && badTitle.field === 'title', '[修改] 狀況空白 → field title', badTitle);
}
{
  // 設定：存修改的值要帶 expected_at；錯誤的 field 是 value
  const me = Api.me();
  const at = me.settingsAt.repair_slow_days;
  const bad = await Api.saveSetting('repair_slow_days', '0', at);
  ok(!bad.ok && bad.field === 'value' && Forms.settingErrField('repair_slow_days', bad) === 'repair_slow_days', '[設定] 天數 0 → 後端 field 是 value；表單對到 repair_slow_days 欄', bad);
  const stale = await Api.saveSetting('repair_slow_days', '10', 'old');
  ok(!stale.ok && stale.conflict === true && stale.current && stale.current.key === 'repair_slow_days', '[設定] expected_at 不符 → conflict，current={key,value,updatedAt}', stale);
  const saved = await Api.saveSetting('repair_slow_days', '10', at);
  ok(saved.ok && saved.data.key === 'repair_slow_days' && saved.data.value === 10 && saved.data.updatedAt, '[設定] 正確存檔 → {key,value,updatedAt}', saved);
  const b2 = await Api.boot(ctx, D.FEAT, true);
  ok(b2.v.settings.repairSlowDays === 10 && b2.v.settingsAt.repair_slow_days === saved.data.updatedAt, '[設定] 重讀 engExtMe：repairSlowDays 10、settingsAt 更新', b2.v.settings);
  // 設定頁表單：改類別名與天數，一次存兩個 key
  const defS = Forms.FORMS['vd-settings'];
  const envS = envOf({ form: 'vd-settings' });
  const dataS = await defS.load(envS);
  const htmlS = defS.html(envS, dataS);
  scan('設定頁表單 HTML', htmlS, ['報修類別', '水電', '冷凍冷藏', '派出去幾天還沒修好要提醒']);
  const iv = defS.initial(envS, dataS);
  const rs = await defS.submit(Object.assign({}, iv, { sk_new: '玻璃', repair_slow_days: '5' }), envS, dataS, {}, handle());
  ok(rs.ok, '[設定] 表單一次存「新類別＋天數」兩個 key 都成功', rs);
  const b3 = await Api.boot(ctx, D.FEAT, true);
  ok(b3.v.skills.some((s) => s.name === '玻璃' && s.code && !s.off) && b3.v.settings.repairSlowDays === 5, '[設定] 新類別拿到後端產生的 code、天數 5', b3.v.skills.slice(-2));
  const dupSkill = await defS.submit(Object.assign({}, defS.initial(envS, await defS.load(envS)), { sk_new: '玻璃' }), envS, await defS.load(envS), {}, handle());
  ok(!dupSkill.ok && !dupSkill.field && dupSkill.error, '[設定] 類別名稱重複 → 後端 field value：畫面對不到欄位，當一般訊息（field 清掉）', dupSkill);
}

/* ═════════════ 7. 權限與功能開關：前端對真後端的反應 ═════════════ */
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
  Api.forget();
  await Api.boot(ctx, D.FEAT, true);   // 換回管
}

/* ═════════════ 8. 所有表單的 HTML 與 initial 用真資料畫得出來 ═════════════ */
{
  const g = await D.getRepair(R2);
  const cases = [
    ['rp-new', {}], ['rp-edit', { id: R2 }], ['rp-dispatch', { id: R3 }], ['rp-step', { id: R2, to: 'closed' }], ['rp-back', { id: R2 }],
    ['rp-note', { id: R2 }], ['rp-void', { id: R2 }], ['vd-new', {}], ['vd-edit', { id: vend1 }], ['vd-quote', { id: vend1 }], ['vd-qvoid', { id: vend1, q: quoteId }], ['vd-settings', {}]
  ];
  for (const [name, params] of cases) {
    const def = Forms.FORMS[name];
    const env = envOf(Object.assign({ form: name }, params));
    const data = await def.load(env);
    if (name === 'rp-dispatch') { ok(data === null, '[表單] rp-dispatch 對「已作廢」的單 → load 回 null（頁面講「找不到要改的東西」）', ''); continue; }
    ok(data !== null, `[表單] ${name} 用真後端的資料 load 得出來`, name);
    if (data === null) continue;
    scan(`表單 ${name} 的 HTML 與標題`, def.html(env, data) + def.title(env, data) + def.backText(env, data) + def.okLabel(env, data), []);
    const init = def.initial(env, data);
    ok(!Object.values(init).some((x) => x === undefined || x === null || (typeof x === 'number' && Number.isNaN(x))), `[表單] ${name} 的初始值沒有 undefined／null／NaN`, init);
  }
  ok(g.repair.id === R2, '[表單] （R2 仍在）', '');
}

/* ═════════════ 9. 去別頁（新增廠商）前的草稿：沒改就不存；影片這一輪不開放 ═════════════ */
{
  const src = fs.readFileSync(new URL('../modules/eng-repair/forms.js', import.meta.url), 'utf8');
  const blk = src.slice(src.indexOf("act === 'form-nav'"), src.indexOf("act === 'form-discard'"));
  ok(/if \(JSON\.stringify\(vals\(\)\) !== baseline \|\| Draft\.hasContent\(\{ values: \{\}, uploads: Up\.snapshot\(box\) \}\)\) Draft\.save\(/.test(blk) && (blk.match(/Draft\.save\(/g) || []).length === 1, '[草稿] form-nav（去新增廠商）只在欄位改過或有上傳檔案時才存草稿（預填的派工日不會變成舊草稿）');
  const files = ['data.js', 'forms.js', 'index.js', 'manifest.js', 'screens.js'].map((f) => fs.readFileSync(new URL('../modules/eng-repair/' + f, import.meta.url), 'utf8'));
  const uploadBoxes = files.join('\n').match(/uploadBox\([^)]*\)/g) || [];
  const vidBoxes = uploadBoxes.filter((x) => /kind: 'media'/.test(x));
  ok(uploadBoxes.length >= 4 && vidBoxes.length === 1 && /accept: REPAIR_ACCEPT/.test(vidBoxes[0]) && uploadBoxes.filter((x) => !/kind: 'media'/.test(x)).every((x) => /kind: '(photo|doc)'/.test(x)) && !/kind: 'video'|accept=[^\n]*video/.test(files.join('\n')), '[影片] 2D：報修只有「建單」這一個上傳框收影片（kind media、accept 用 REPAIR_ACCEPT）；其餘（完工照、補充備註、報價單）仍只有 photo、doc 兩種', uploadBoxes);
}

/* ═════════════ 10. 假後端（test/e2e/eng_ext_backend.mjs buildFake）的回傳形狀要跟真後端一致 ═════════════ */
// 同一串呼叫各打真後端與假後端，比每個回應的「鍵的結構」（空陣列、null 當萬用；型別要同）。假後端漂移了這裡會紅。
{
  const { buildFake } = await import('./e2e/eng_ext_backend.mjs');
  const shape = (x) => {
    if (x === null || x === undefined) return '*';
    if (Array.isArray(x)) return x.length ? [shape(x[0])] : '*';
    if (typeof x === 'object') { const o = {}; Object.keys(x).sort().forEach((k) => { o[k] = shape(x[k]); }); return o; }
    return typeof x;
  };
  const diff = (a, b, path, out) => {
    if (a === '*' || b === '*') return;
    const ao = a && typeof a === 'object' && !Array.isArray(a), bo = b && typeof b === 'object' && !Array.isArray(b);
    if (Array.isArray(a) && Array.isArray(b)) { diff(a[0], b[0], path + '[]', out); return; }
    if (ao && bo) {
      new Set([...Object.keys(a), ...Object.keys(b)]).forEach((k) => {
        if (!(k in a)) out.push(path + '.' + k + '：只有假後端有');
        else if (!(k in b)) out.push(path + '.' + k + '：只有真後端有');
        else diff(a[k], b[k], path + '.' + k, out);
      });
      return;
    }
    if (J(a) !== J(b)) out.push(path + '：型別不同 真=' + J(a) + ' 假=' + J(b));
  };
  const runScenario = (P, mkFile) => {
    const R = {};
    const go = (label, action, payload) => { const r = P(action, payload); R[label] = r; return r; };
    const ph = mkFile('photo'), ph2 = mkFile('photo'), ph3 = mkFile('photo'), pdf = mkFile('doc');
    const me0 = go('me', 'engExtMe', {});
    const SITE0 = me0.data.sites.find((x) => x.kind === 'store').site;
    const vid = 'EW-PARITY1-AAAA', vid2 = 'EW-PARITY2-AAAA';
    go('vSave', 'engVendorSave', { id: vid, name: '示範對照行', contact: '示範聯絡人', phone: '0900-000-009', skills: ['s03'], note: '示範' });
    go('vSave2', 'engVendorSave', { id: vid2, name: '示範對照二行', skills: [] });
    const qa = go('qAdd', 'engVendorQuoteAdd', { id: 'EN-PARITY1-AAAA', vendor_id: vid, on: '2026-12-20', title: '示範報價', amount: 1000, files: [pdf] });
    const rid = 'ER-PARITY1-AAAA';
    go('rCreate', 'engRepairCreate', { id: rid, site: SITE0, title: '示範對照單', detail: '示範', skill: 's03', urgent: '1', reported_on: '2026-12-22', reporter: '示範店長', photos: [ph] });
    go('rCreateDup', 'engRepairCreate', { id: rid, site: SITE0, title: '示範對照單', reported_on: '2026-12-22', photos: [ph] });
    let ver = 1;
    const step = (label, p) => { const r = go(label, 'engRepairStep', Object.assign({ id: rid, ver, req_id: 'R-' + label }, p)); if (r.ok) ver = r.data.ver; return r; };
    step('stSent', { to: 'sent', on: '2026-12-23', vendor_id: vid });
    go('stSwap', 'engRepairStep', { id: rid, ver, req_id: 'R-swap', to: 'doing', vendor_id: vid2 });
    go('stSame', 'engRepairStep', { id: rid, ver, req_id: 'R-same', to: 'sent' });
    go('stStale', 'engRepairStep', { id: rid, ver: ver - 1, req_id: 'R-stale', to: 'doing' });
    step('stDoing', { to: 'doing', on: '2026-12-23', note: '示範備註', photos: [ph2] });
    const bk = go('back', 'engRepairBack', { id: rid, ver, req_id: 'R-back', reason: '示範退回' }); if (bk.ok) ver = bk.data.ver;
    step('stJump', { to: 'check', on: '2026-12-24' });
    go('note', 'engRepairNote', { id: 'EN-PARITY2-AAAA', repair_id: rid, text: '示範補充', photos: [ph3] });
    go('noteDup', 'engRepairNote', { id: 'EN-PARITY2-AAAA', repair_id: rid, text: '示範補充', photos: [ph3] });
    step('stClose', { to: 'closed', on: '2026-12-24' });
    go('saveClosed', 'engRepairSave', { id: rid, ver, req_id: 'R-sv', title: '改' });
    go('get', 'engRepairGet', { id: rid });
    go('list', 'engRepairList', { filter: 'all' });
    go('listOpen', 'engRepairList', {});
    const r2 = 'ER-PARITY2-AAAA';
    go('rCreate2', 'engRepairCreate', { id: r2, site: SITE0, title: '示範對照二', reported_on: '2026-12-23', photos: [mkFile('photo')] });
    go('rVoid', 'engRepairVoid', { id: r2, ver: 1, req_id: 'R-void', reason: '示範作廢' });
    go('rNeedVendor', 'engRepairStep', { id: rid, ver, to: 'closed' });
    const r3 = 'ER-PARITY3-AAAA';
    go('rCreate3', 'engRepairCreate', { id: r3, site: SITE0, title: '示範對照三', reported_on: '2026-12-23', photos: [mkFile('photo')] });
    go('rNoVendor', 'engRepairStep', { id: r3, ver: 1, req_id: 'R-nv', to: 'sent' });
    go('rBackWait', 'engRepairBack', { id: r3, ver: 1, req_id: 'R-bw', reason: '示範' });
    go('rBadReason', 'engRepairBack', { id: rid, ver, req_id: 'R-br', reason: '' });
    go('vGet', 'engVendorGet', { id: vid });
    go('vList', 'engVendorList', { include_off: true });
    go('qVoid', 'engVendorQuoteVoid', { id: qa.ok ? qa.data.id : 'x', ver: qa.ok ? qa.data.ver : 1, req_id: 'R-qv', reason: '示範' });
    go('vOff', 'engVendorOff', { id: vid2, ver: 1, req_id: 'R-off', off: true, reason: '示範停用' });
    go('vOffDup', 'engVendorOff', { id: vid2, ver: 2, req_id: 'R-off2', off: true });
    go('vDup', 'engVendorSave', { id: 'EW-PARITY3-AAAA', name: '示範對照行', skills: [] });
    go('vConflict', 'engVendorSave', { id: vid, ver: 99, req_id: 'R-vc', name: '示範對照行', skills: ['s03'] });
    go('alerts', 'engExtAlerts', {});
    go('setBad', 'engExtSettingSave', { key: 'repair_slow_days', value: '0', expected_at: '' });
    go('rGetNone', 'engRepairGet', { id: 'ER-NOPE000-AAAA' });
    return R;
  };
  const real = buildWorld();
  real.post('engSetup', {}, real.admin); real.post('engExtSetup', { feature: 'repair' }, real.admin);
  const rsb = real.sb; const ractor = rsb.engEnter_(real.admin, 'edit').actor;
  let rseq = 0;
  const mkReal = (kind) => { rseq++; const hex = crypto.createHash('sha256').update('par' + rseq).digest('hex'); const m = kind === 'photo' ? 'image/jpeg' : 'application/pdf'; const r = rsb.engFileRegister_(ractor, { kind, mime: m, bytes: 1000 + rseq, sha256: hex, name: 'x' }); rsb.engFileCommit_(r.id, { bytes: 1000 + rseq, sha256: hex }); return r.id; };
  const realOut = runScenario((a, p) => real.post(a, JSON.parse(JSON.stringify(p)), real.admin), mkReal);
  const fake = buildFake({ today: () => TODAY, now: () => '2026-12-24T04:00:00Z', kindOf: (id) => (/DOC/.test(id) ? 'doc' : 'photo') });
  let fseq2 = 0;
  const fakeOut = runScenario((a, p) => fake.dispatch(a, JSON.parse(JSON.stringify(p)), 'admin'), (kind) => `E-${kind === 'doc' ? 'DOC' : 'PH'}-${++fseq2}`);
  const labels = Object.keys(realOut);
  const all = [];
  labels.forEach((k) => {
    const out = [];
    const a = realOut[k], b = fakeOut[k];
    if (a.ok !== b.ok) out.push('ok 不同：真=' + a.ok + ' 假=' + b.ok + '｜真=' + J(a).slice(0, 160) + '｜假=' + J(b).slice(0, 160));
    else if (a.ok === false) {
      if (a.error !== b.error) out.push('錯誤碼不同：真=' + a.error + ' 假=' + b.error);
      else if ((a.field || '') !== (b.field || '')) out.push('field 不同：真=' + a.field + ' 假=' + b.field);
      else if ('current' in a || 'current' in b) diff(shape(a.current), shape(b.current), 'current', out);
    } else diff(shape(a.data), shape(b.data), 'data', out);
    ok(!out.length, '[形狀對照] ' + k + '：假後端跟真後端一致', out);
    if (out.length) all.push(k + ' → ' + out.join('；'));
  });
  if (all.length && process.env.WIRE_DUMP) fs.appendFileSync(process.env.WIRE_DUMP + '.parity', all.join('\n') + '\n');
}

console.log(`\n共 ${passed + failed} 項：通過 ${passed}、失敗 ${failed}`);
if (failed) process.exit(1);
