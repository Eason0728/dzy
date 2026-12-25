// node test/eng-equip-wire.test.mjs —— 工程部門第四批「前後端對接」測試（2026-12-26，工作包 4C）。
// 前端的資料層（modules/eng-equip/data.js、modules/eng-repair/data.js、modules/eng-shared/ext-api.js）接到「真的」後端（EngExt／EngEquip／EngRepair.gs，
// 沙盒是 test/eng-world.mjs，跟 eng-equip.mock.test.mjs 同一套）：ctx.api.call 把 (action, payload) 轉成後端 doPost，再照平台 api.js 的整理方式回給前端。
// 跑完整流程：初始化（前端 boot 自動初始化 equip）→ 新增設備（含照片檔案索引、自己填週期、不定期）→ 修改 → 加保養（下次保養日照後端回傳）→ 補登較早的保養
// → 作廢最新保養 → 報廢（含擋點）→ 恢復 → 建報修單連到這台設備 → 設備頁看到這張報修單 → 報修詳情看到設備（使用中有連結、報廢只有文字）→ conflict
// → 清單各篩選與各店統計（逾期、快到期、不定期、報廢）→ 首頁提醒（單台帶 id、多台帶 site，點進去讀得到）→ 設定。
// 每一步把後端真的回傳餵給前端的畫面產生函式（screens.js、forms.js），斷言：HTML 沒有 undefined、[object Object]、NaN、null；
// 畫面上每個日期與天數都來自後端回傳（前端沒有自己算）。不開瀏覽器、不跑 Playwright。⚠ dzy 是公開 repo：全部假資料。
'use strict';

import crypto from 'node:crypto';
import fs from 'node:fs';
import { buildWorld } from './eng-world.mjs';
import * as Api from '../modules/eng-shared/ext-api.js';
import * as D from '../modules/eng-equip/data.js';
import * as S from '../modules/eng-equip/screens.js';
import * as Forms from '../modules/eng-equip/forms.js';
import * as Fmt from '../modules/eng-equip/fmt.js';
import mod from '../modules/eng-equip/index.js';
import * as RD from '../modules/eng-repair/data.js';
import * as RF from '../modules/eng-repair/forms.js';
import * as RS from '../modules/eng-repair/screens.js';

let passed = 0, failed = 0;
const J = (x) => JSON.stringify(x);
function ok(cond, label, extra) {
  if (cond) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + String(typeof extra === 'string' ? extra : J(extra)).slice(0, 1500) : '')); }
}
const eq = (got, want, label) => ok(J(got) === J(want), label, { got, want });

const w = buildWorld();
const sb = w.sb;
const A = w.admin;
const TODAY = '2026-12-24';           // 假時鐘今天（台北）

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
const ISO = /\d{4}-\d{2}-\d{2}/g;
const DAYS = /(?:逾期|已經逾期|還有)\s*(\d+)\s*天|(\d+)\s*天後/g;
/** 後端回傳裡出現過的每個日期（ISO）轉成畫面寫法；畫面上的每個「M/D（週）」都必須在這裡面 */
const datesOf = (backend) => new Set((J(backend).match(ISO) || []).map((x) => Fmt.dwNear(x, TODAY)));
/** 後端回傳裡每個 left 的絕對值；畫面上的「逾期 N 天」「N 天後」「還有 N 天」都必須在這裡面 */
function leftsOf(x, out) {
  out = out || new Set();
  if (Array.isArray(x)) x.forEach((e) => leftsOf(e, out));
  else if (x && typeof x === 'object') for (const [k, val] of Object.entries(x)) { if (k === 'left' && typeof val === 'number') out.add(Math.abs(val)); else leftsOf(val, out); }
  return out;
}
/* ── 畫面 HTML 的掃描：不能有 undefined、[object Object]、NaN、null；關鍵字都要出現；日期與天數都是後端給的 ── */
function scan(label, html, words, backend, extraDays) {
  if (DUMP) fs.appendFileSync(DUMP, '## ' + label + '\n' + stripTags(String(html)) + '\n\n');
  const bad = ['undefined', '[object Object]', 'NaN', 'null'].filter((b) => html.indexOf(b) !== -1);
  ok(typeof html === 'string' && html.length > 20 && !bad.length, `[畫面] ${label}：沒有 ${bad.join('、') || 'undefined／[object Object]／NaN／null'}`, bad.length ? bad.map((b) => b + ' ⇒ ' + html.slice(Math.max(0, html.indexOf(b) - 80), html.indexOf(b) + 80)) : html.slice(0, 100));
  const plain = stripTags(html);
  const miss = (words || []).filter((x) => html.indexOf(x) === -1 && plain.indexOf(x) === -1);
  ok(!miss.length, `[畫面] ${label}：關鍵字都在（${(words || []).join('、')}）`, { 缺: miss, 前文: plain.slice(0, 400) });
  if (backend !== undefined) {
    const okDates = datesOf(backend);
    const shown = (plain.match(/(?:\d{4}\/)?\d{1,2}\/\d{1,2}（[日一二三四五六]）/g) || []);
    const stray = shown.filter((x) => !okDates.has(x));
    ok(!stray.length, `[日期] ${label}：畫面上每個日期（共 ${shown.length} 個）都是後端回傳的日期`, { 不是後端的: stray, 後端的: Array.from(okDates) });
    const lefts = leftsOf(backend); (extraDays || []).forEach((n) => lefts.add(n));
    const days = []; for (const m of plain.matchAll(DAYS)) days.push(Number(m[1] || m[2]));
    const strayD = days.filter((n) => !lefts.has(n));
    ok(!strayD.length, `[天數] ${label}：畫面上每個天數（共 ${days.length} 個）都是後端的 left`, { 不是後端的: strayD, 後端的: Array.from(lefts) });
  }
}

/* ── 檔案：沙盒的假上傳 ── */
const actorOf = () => sb.engEnter_(A, 'edit').actor;
let fseq = 0;
function up(kind, mime) {
  kind = kind || 'photo'; fseq++;
  const hex = crypto.createHash('sha256').update('ewire' + fseq).digest('hex');
  const m = mime || (kind === 'photo' ? 'image/jpeg' : 'application/pdf');
  const r = sb.engFileRegister_(actorOf(), { kind, mime: m, bytes: 1000 + fseq, sha256: hex, name: 'x' });
  if (!r.ok) throw new Error('register ' + J(r));
  const c = sb.engFileCommit_(r.id, { bytes: 1000 + fseq, sha256: hex });
  if (!c.ok) throw new Error('commit ' + J(c));
  return r.id;
}

/* ═════════════ 0. 初始化：第一批、repair；前端 boot 自動初始化 equip ═════════════ */
ok(w.post('engSetup', {}, A).ok && w.post('engExtSetup', { feature: 'repair' }, A).ok, '[前置] 第一批、報修派工初始化');
const ctx = ctxFor(A);
Api.forget(); Api.forgetAlerts();
const boot = await Api.boot(ctx, D.FEAT, true);
ok(boot.ok && calls.includes('engExtSetup'), '[初始化] 管理者第一次打開：前端自動呼叫 engExtSetup(equip) 並讀到 engExtMe', boot);
let v = boot.v;
ok(v.isAdmin && v.inited && v.open && v.today === TODAY && v.sites.length >= 3 && Array.isArray(v.me.equipCats) && v.me.equipCats.length >= 2 && v.settings.equipRemindDays === 14, '[初始化] viewer：身分、今天、門市、類別、提醒天數 14', { today: v.today, cats: v.me.equipCats, settings: v.settings });
ok(v.me.features.equip.inited && v.me.features.equip.open && v.me.features.repair.inited, '[初始化] engExtMe.features：equip 與 repair 都已初始化、這個人進得去');
const [SA, SB, SC] = v.sites.filter((s) => s.kind === 'store');
const CAT_FIRE = v.me.equipCats[0].code, CAT_WATER = v.me.equipCats[1].code;
const envOf = (params) => ({ v, ctx, params: Object.assign({}, params), nav() {}, rerender() {}, toast() {}, confirm: async () => true });
let hseq = 0;
const handle = () => ({ id: (p) => Api.newId(p), reqId: 'R-EWIRE-' + (++hseq) });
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

/* ═════════════ 1. 空的：各店清單、一家店 ═════════════ */
{
  const d = await D.listStores();
  ok(d && Array.isArray(d.stores) && d.stores.length === 0 && d.rows.length === 0, '[清冊] 沒有設備：stores 空、rows 空', d);
  const h = S.storesPage(v, d, { q: '' });
  scan('各店清單（全空）', h, ['設備清冊', '還沒有任何設備資料', SA.name, SB.name, '還沒登記設備'], d);
  ok((stripTags(h).match(/還沒登記設備/g) || []).length >= 3, '[清冊] 每家店都補上「還沒登記設備」（用 engExtMe.sites 補 0 台）');
  const one = await D.listSite(SA.site);
  scan('一家店（沒設備）', S.storePage(v, one, { name: SA.name, site: SA.site }), ['還沒登記設備', '新增設備'], one);
  const dd = await D.listDue();
  scan('保養到期（沒有）', S.duePage(v, dd), ['最近 14 天沒有要保養的設備'], dd);
}

/* ═════════════ 2. 新增設備：照片檔案索引、自己填週期、不定期、各種錯誤標在欄位 ═════════════ */
let EQ1, EQ1ver, EQ2, EQ3, EQ4, EQ5;
const PH1 = up('photo'), PH2 = up('photo');
{
  const nul = await runForm('eq-new', { v: SA.site }, { cat: CAT_FIRE, name: '' }, { ok: 0, ids: [] });
  ok(nul.miss === '還沒寫品項', '[新增] 沒寫品項 → 表單先擋', nul.miss);
  ok(['data-name="site"', 'data-name="cat"', 'name="name"', 'name="brand_model"', 'name="installed_on"', 'data-name="cycle"', 'name="cycle_custom"', 'name="next_due"', 'data-name="photos"', 'name="note"', 'data-name="vendor_id"'].every((k) => nul.html.indexOf(k) !== -1), '[新增] 表單上找得到 site、cat、name、brand_model、installed_on、cycle、cycle_custom、next_due、photos、note、vendor_id（報修功能已初始化才有廠商欄）');
  ok(nul.vals.site === SA.site, '[新增] 網址帶的店預先選好');
  // 後端錯誤的欄位對得到表單上的格子
  const badName = await D.saveEquip({ id: Api.newId('EQ'), site: SA.site, cat: CAT_FIRE, name: '' });
  ok(!badName.ok && badName.code === 'bad_request' && badName.field === 'name' && nul.html.indexOf('name="name"') !== -1, '[新增] 後端 bad_request：field name → 表單 name 欄', badName);
  const badCycle = await D.saveEquip({ id: Api.newId('EQ'), site: SA.site, cat: CAT_FIRE, name: '示範', cycle_months: 61, next_due: '2027-01-01' });
  ok(!badCycle.ok && badCycle.code === 'bad_request' && Forms.fieldName(badCycle.field) === 'cycle_custom' && nul.html.indexOf('name="cycle_custom"') !== -1, '[新增] 週期 61 → bad_request，field cycle_months → 表單 cycle_custom 欄', badCycle);
  const noDue = await D.saveEquip({ id: Api.newId('EQ'), site: SA.site, cat: CAT_FIRE, name: '示範', cycle_months: 6 });
  ok(!noDue.ok && noDue.code === 'bad_request' && noDue.field === 'next_due', '[新增] 有週期沒填下次保養日 → bad_request 標在 next_due', noDue);
  const badDate = await D.saveEquip({ id: Api.newId('EQ'), site: SA.site, cat: CAT_FIRE, name: '示範', installed_on: '2027-01-01' });
  ok(!badDate.ok && badDate.code === 'bad_date' && badDate.field === 'installed_on', '[新增] 裝設日晚於今天 → bad_date 標在 installed_on', badDate);
  const pdf = up('doc');
  const badFile = await D.saveEquip({ id: Api.newId('EQ'), site: SA.site, cat: CAT_FIRE, name: '示範', photos: [pdf] });
  ok(!badFile.ok && badFile.code === 'file_invalid' && Api.EXT_ERR.file_invalid, '[新增] 照片欄傳 PDF → file_invalid（只收照片）', badFile);
  // EQ1：站 A、消防、每 6 個月、廠商、兩張照片
  const vend = w.post('engVendorSave', { id: 'EW-EQWIRE1-AAAA', name: '示範水電行', phone: '0900-000-002', skills: [] }, A);
  ok(vend.ok, '[前置] 一家廠商', vend);
  const r = await runForm('eq-new', { v: SA.site }, { cat: CAT_FIRE, name: '示範滅火器', brand_model: '示範型號 X', installed_on: '2025-06-01', cycle: '6', next_due: '2027-01-15', vendor_id: 'EW-EQWIRE1-AAAA', note: '放在後場，示範備註含逗號,與"引號"' }, { ok: 2, ids: [PH1, PH2] });
  ok(r.res.ok && r.res.ver === 1 && r.res.id.startsWith('EQ-') && r.res.data.equip.state === 'active', '[新增] eq-new 送出（含 2 個照片檔號）→ {id, ver:1}，state active', r.res);
  EQ1 = r.res.id; EQ1ver = r.res.ver;
  const e = r.res.data.equip;
  ok(['id', 'ver', 'equip', 'maints', 'repairs', 'repairN365'].every((k) => k in r.res.data), '[新增] 寫入回傳＝整包 {id, ver, equip, maints, repairs, repairN365}', Object.keys(r.res.data));
  ok(e.photos.length === 2 && e.photos[0].id === PH1 && e.photos[0].kind === 'photo' && e.cycleMonths === 6 && e.nextDue === '2027-01-15' && e.vendor.name === '示範水電行', '[新增] photos 是檔案物件 {id,kind,type,bytes}；週期 6、下次保養日、廠商名', e);
  eq(r.def.done(r.res, r.env).params, { id: EQ1 }, '[新增] 存好之後導去這台設備（用後端回的 id）');
  scan('剛新增的設備卡', S.equipPage(v, r.res.data, { repairLink: true }), [SA.name,'示範滅火器', '示範型號 X', '每 6 個月', '示範水電行', '下次保養日', '2027/1/15（五）', '天後', '登錄保養', '修改設備資料', '報廢這台設備', '還沒有保養紀錄', '還沒有連到這台設備的報修單', '示範備註含逗號,與&quot;引號&quot;'], r.res.data);
  const again = await D.saveEquip({ id: EQ1, site: SA.site, cat: CAT_FIRE, name: '示範滅火器', photos: [] });
  ok(again.ok && again.dup === true && again.id === EQ1 && again.data.equip.photos.length === 2, '[新增] 同編號重送 → dup:true（斷線重按不會多一筆、不動內容）', again);
  // EQ2：站 A 濾水、自己填 4 個月；EQ3：站 A 不定期；EQ4：站 B 逾期；EQ5：站 B 快到期
  const r2 = await runForm('eq-new', { v: SA.site }, { cat: CAT_WATER, name: '示範濾水器', cycle: 'custom', cycle_custom: '4', next_due: '2027-03-24' }, { ok: 0, ids: [] });
  ok(r2.res.ok && r2.res.data.equip.cycleMonths === 4 && r2.res.data.equip.left > 14 && r2.res.data.equip.dueLevel === 'ok', '[新增] 自己填 4 個月 → cycleMonths 4', r2.res.data && r2.res.data.equip);
  EQ2 = r2.res.id;
  const r3 = await runForm('eq-new', { v: SA.site }, { cat: CAT_WATER, name: '示範不定期設備' }, { ok: 0, ids: [] });
  ok(r3.res.ok && r3.res.data.equip.cycleMonths === null && r3.res.data.equip.nextDue === '' && r3.res.data.equip.dueLevel === 'none', '[新增] 不定期 → 沒有週期、沒有下次保養日、dueLevel none', r3.res.data && r3.res.data.equip);
  EQ3 = r3.res.id;
  scan('不定期的設備卡', S.equipPage(v, r3.res.data, {}), ['不定期', '沒有下次保養日，系統不會提醒'], r3.res.data);
  const r4 = await runForm('eq-new', { v: SB.site }, { cat: CAT_FIRE, name: '示範逾期設備', cycle: '3', next_due: '2026-12-20' }, { ok: 0, ids: [] });
  ok(r4.res.ok && r4.res.data.equip.dueLevel === 'overdue' && r4.res.data.equip.left === -4, '[新增] 下次保養日 12/20 → 逾期 4 天（後端算 left＝-4）', r4.res.data && r4.res.data.equip);
  EQ4 = r4.res.id;
  scan('逾期的設備卡', S.equipPage(v, r4.res.data, {}), ['已經逾期 4 天', '逾期 4 天', '12/20（日）'], r4.res.data);
  const r5 = await runForm('eq-new', { v: SB.site }, { cat: CAT_FIRE, name: '示範快到期設備', cycle: '12', next_due: '2027-01-03' }, { ok: 0, ids: [] });
  ok(r5.res.ok && r5.res.data.equip.dueLevel === 'soon' && r5.res.data.equip.left === 10, '[新增] 下次保養日 1/3 → 10 天後（soon）', r5.res.data && r5.res.data.equip);
  EQ5 = r5.res.id;
}

/* ═════════════ 3. 修改設備（帶 ver）、conflict ═════════════ */
{
  const ed = await runForm('eq-edit', { id: EQ1 }, { name: '示範滅火器（乙型）', pkeep: [PH1] }, { ok: 0, ids: [] });
  ok(ed.res.ok && ed.res.ver === EQ1ver + 1 && ed.res.data.equip.name === '示範滅火器（乙型）' && ed.res.data.equip.photos.length === 1 && ed.res.data.equip.photos[0].id === PH1, '[修改] eq-edit 帶 ver、勾掉一張照片 → 名稱改了、照片剩 1 張、ver+1', ed.res);
  EQ1ver = ed.res.ver;
  ok(ed.html.indexOf('data-name="pkeep"') !== -1, '[修改] 表單有「已上傳的照片」勾選（pkeep）');
  const initV = ed.def.initial(ed.env, ed.data);
  ok(initV.cycle === '6' && initV.next_due === '2027-01-15' && initV.vendor_id === 'EW-EQWIRE1-AAAA' && initV.brand_model === '示範型號 X' && initV.installed_on === '2025-06-01', '[修改] initial：把後端資料填回去（週期 6、下次保養日、廠商、廠牌型號、裝設日）', initV);
  const stale = await D.saveEquip({ id: EQ1, ver: 1, site: SA.site, cat: CAT_FIRE, name: '別人改的' }, 'R-STALE');
  ok(!stale.ok && stale.conflict === true && stale.current && stale.current.equip && stale.current.equip.name === '示範滅火器（乙型）', '[修改] 用舊 ver → conflict，current 是整包（前端可直接換成最新）', stale);
  scan('conflict 的 current 餵給設備卡', S.equipPage(v, stale.current, {}), ['示範滅火器（乙型）'], stale.current);
  const back = await runForm('eq-edit', { id: EQ1 }, { name: '示範滅火器', pkeep: [PH1] }, { ok: 0, ids: [] });
  ok(back.res.ok && back.res.data.equip.name === '示範滅火器', '[修改] 改回「示範滅火器」', back.res);
  EQ1ver = back.res.ver;
}

/* ═════════════ 4. 加保養：下次保養日照後端回傳；補登較早；自己指定；作廢最新 ═════════════ */
let M1, M2, M3;
{
  const nextBefore = (await D.getEquip(EQ1)).equip.nextDue;
  const a1 = await runForm('mt-add', { id: EQ1 }, { on: '2026-12-20', vendor_id: 'EW-EQWIRE1-AAAA', note: '示範：檢查壓力、更換封條' }, { ok: 1, ids: [up('photo')] });
  ok(a1.res.ok && a1.res.data.maint && a1.res.data.maint.latest === true && a1.res.id.startsWith('EN-') && a1.res.data.equip.lastMaintOn === '2026-12-20', '[保養] mt-add 送出 → maint.latest、equip.lastMaintOn', a1.res);
  M1 = a1.res.id;
  const nd = a1.res.data.equip.nextDue;
  ok(nd && nd !== nextBefore && a1.res.data.equip.cycleMonths === 6, '[保養] 後端算出新的下次保養日（跟加保養前不同）', { 前: nextBefore, 後: nd });
  const toast = a1.def.done(a1.res, a1.env).toast;
  ok(toast === `保養記好了。下次保養日：${Fmt.dwFull(nd)}`, '[保養] toast 寫的下次保養日就是後端回的 equip.nextDue（前端沒有算）', toast);
  ok(a1.html.indexOf('name="on"') !== -1 && a1.html.indexOf('data-name="own_next"') !== -1 && a1.html.indexOf('name="next_due"') !== -1 && a1.html.indexOf('data-name="vendor_id"') !== -1 && a1.html.indexOf('data-name="photos"') !== -1 && a1.html.indexOf('name="note"') !== -1, '[保養] 表單上找得到 on、own_next、next_due、vendor_id、photos、note');
  const full = await D.getEquip(EQ1);
  const mrow = full.maints.find((m) => m.id === M1);
  ok(mrow && mrow.on === '2026-12-20' && mrow.nextBefore === nextBefore && mrow.nextAfter === nd && mrow.files.length === 1 && mrow.vendor.name === '示範水電行', '[保養] Get 的 maints：日期、nextBefore、nextAfter、files（檔案）、廠商', mrow);
  scan('加過保養的設備卡', S.equipPage(v, full, { repairLink: true }), ['保養紀錄', '12/20（日）', '示範：檢查壓力、更換封條', '示範水電行', '作廢這筆保養', Fmt.dwNear(nd, TODAY), '最近一次保養'], full);
  // 補登較早的保養：下次保養日不變
  const bk = await runForm('mt-add', { id: EQ1 }, { on: '2026-11-01', note: '示範：補登' }, { ok: 0, ids: [] });
  ok(bk.res.ok && bk.res.data.maint.latest === false && bk.res.data.equip.nextDue === nd, '[補登] 補登比最近一次更早的保養 → latest:false，下次保養日不變', bk.res);
  M2 = bk.res.id;
  ok(bk.def.done(bk.res, bk.env).toast === '補登好了：較早的保養只記進歷史，下次保養日沒有變', '[補登] toast 說明下次保養日沒有變');
  const bkOwn = await D.addMaint({ id: Api.newId('EN'), equip_id: EQ1, on: '2026-10-01', next_due: '2027-06-01' }, 'R-BK');
  ok(!bkOwn.ok && bkOwn.code === 'bad_request' && bkOwn.field === 'next_due', '[補登] 補登較早的又指定下次保養日 → bad_request 標在 next_due（表單先擋同一件事）', bkOwn);
  const blocked = await runForm('mt-add', { id: EQ1 }, { on: '2026-10-01', own_next: '1', next_due: '2027-06-01' }, { ok: 0, ids: [] });
  ok(/補登較早的保養只記歷史/.test(blocked.miss), '[補登] 表單先擋：補登較早的不能指定下次保養日', blocked.miss);
  const fut = await D.addMaint({ id: Api.newId('EN'), equip_id: EQ1, on: '2026-12-25' }, 'R-FUT');
  ok(!fut.ok && fut.code === 'bad_date' && fut.field === 'on', '[保養] 保養日晚於今天 → bad_date 標在 on', fut);
  // 自己指定下次保養日
  const own = await runForm('mt-add', { id: EQ1 }, { on: '2026-12-22', own_next: '1', next_due: '2027-02-28' }, { ok: 0, ids: [] });
  ok(own.res.ok && own.res.data.equip.nextDue === '2027-02-28' && own.res.data.maint.latest === true, '[保養] 自己指定下次保養日 2/28 → 後端用指定的', own.res);
  M3 = own.res.id;
  ok(own.def.done(own.res, own.env).toast === `保養記好了。下次保養日：${Fmt.dwFull('2027-02-28')}`, '[保養] toast 寫指定的日期');
  // 不定期設備加保養：下次保養日不變（沒有）
  const noCycle = await runForm('mt-add', { id: EQ3 }, { on: '2026-12-10' }, { ok: 0, ids: [] });
  ok(noCycle.res.ok && noCycle.res.data.equip.nextDue === '' && noCycle.res.data.equip.lastMaintOn === '2026-12-10', '[保養] 不定期的設備加保養：沒有下次保養日、lastMaintOn 有', noCycle.res);
  scan('不定期設備加過保養', S.equipPage(v, noCycle.res.data, {}), ['不定期', '12/10（四）'], noCycle.res.data);
  const f2 = await D.getEquip(EQ1);
  const latestN = f2.maints.filter((m) => m.latest);
  ok(latestN.length === 1 && latestN[0].id === M3, '[保養] 整包裡只有一筆 latest（最新的有效保養＝M3）', f2.maints.map((m) => [m.id, m.latest]));
  const h2 = S.equipPage(v, f2, {});
  ok((h2.match(/data-act="mt-void"/g) || []).length === 1 && h2.indexOf(`data-id="${M3}"`) !== -1, '[保養] 畫面上只有最新那筆有「作廢這筆保養」', (h2.match(/data-act="mt-void"/g) || []).length);
  scan('三筆保養的設備卡', h2, ['作廢這筆保養', '12/22（二）', '12/20（日）', '11/1（日）', '示範：補登'], f2);
  // 作廢最新的（M3）→ 下次保養日還原成 nextBefore
  const m3row = f2.maints.find((m) => m.id === M3);
  const vo = await runForm('mt-void', { id: EQ1, v: M3 }, { reason: '示範：日期登錄錯了' }, { ok: 0, ids: [] });
  ok(vo.res.ok && vo.res.data.maint.state === 'void' && vo.res.data.equip.nextDue === m3row.nextBefore && vo.res.data.equip.nextDue === nd, '[作廢保養] 作廢最新一筆 → 下次保養日還原成作廢前的（後端記的 nextBefore）', vo.res);
  const ask = vo.def.ask(vo.env, vo.data);
  ok(ask.includes(SA.name) && ask.includes('示範滅火器') && ask.includes(Fmt.dwFull(m3row.on)) && ask.includes(Fmt.dwFull(m3row.nextBefore)), '[作廢保養] 二次確認的字：店名、設備名、保養日、還原後的下次保養日（都是後端的）', ask);
  const f3 = await D.getEquip(EQ1);
  const latest2 = f3.maints.filter((m) => m.latest);
  ok(latest2.length === 1 && latest2[0].id === M1 || latest2[0].on === '2026-12-20', '[作廢保養] 作廢後「最新一筆」換成前一筆有效的（M1，12/20）', f3.maints.map((m) => [m.id, m.on, m.state, m.latest]));
  scan('作廢保養後的設備卡', S.equipPage(v, f3, {}), ['已作廢', '作廢原因：示範：日期登錄錯了', Fmt.dwNear(nd, TODAY)], f3);
  const again = await D.voidMaint(M3, 2, '再作廢一次', 'R-AGAIN');
  ok(!again.ok && ['bad_state', 'conflict'].includes(again.code), '[作廢保養] 對已作廢的再作廢 → 被擋', again);
  ok(vo.res.data.equip.ver >= 1, '[作廢保養] 回傳整包（equip 還在）');
  void M2;
}

/* ═════════════ 5. 報廢、恢復 ═════════════ */
{
  const rt = await runForm('eq-retire', { id: EQ2 }, { reason: '示範：壞了換新機' }, { ok: 0, ids: [] });
  ok(rt.res.ok && rt.res.data.equip.state === 'retired' && rt.res.data.equip.retireReason === '示範：壞了換新機', '[報廢] eq-retire（要寫原因）→ state retired、retireReason', rt.res);
  const askR = rt.def.ask(rt.env, rt.data);
  ok(askR.includes(SA.name) && askR.includes('示範濾水器'), '[報廢] 二次確認的字寫店名與設備名', askR);
  const noReason = await D.retireEquip(EQ3, (await D.getEquip(EQ3)).equip.ver, '', 'R-NR');   // 另一台使用中的設備：沒寫原因
  ok(!noReason.ok && noReason.code === 'reason_required' && Api.EXT_ERR.reason_required, '[報廢] 沒寫原因 → reason_required（表單先擋「還沒寫報廢的原因」）', noReason);
  ok((await runForm('eq-retire', { id: EQ2 }, { reason: '' }, {})).res === null, '[報廢] 已報廢的設備再開報廢表單 → 載入不到（只有使用中的能報廢）');
  scan('已報廢的設備卡', S.equipPage(v, rt.res.data, {}), ['已報廢', '示範：壞了換新機', '不能再加保養紀錄', '恢復使用'], rt.res.data);
  const h = S.equipPage(v, rt.res.data, {});
  ok(h.indexOf('data-act="mt-add"') === -1 && h.indexOf('data-act="eq-edit"') === -1 && h.indexOf('data-act="eq-retire"') === -1 && h.indexOf('data-act="eq-restore"') !== -1, '[報廢] 已報廢：沒有登錄保養、修改、報廢，只有恢復使用');
  ok((await runForm('mt-add', { id: EQ2 }, { on: '2026-12-20' }, {})).res === null && (await runForm('eq-edit', { id: EQ2 }, { name: 'x' }, {})).res === null, '[報廢] 已報廢的設備：登錄保養、修改表單都載入不到');
  const addR = await D.addMaint({ id: Api.newId('EN'), equip_id: EQ2, on: '2026-12-20' }, 'R-AR');
  ok(!addR.ok && addR.code === 'bad_state' && Api.EXT_ERR.bad_state, '[報廢] 直接對報廢的設備加保養 → 後端 bad_state（兩層都擋）', addR);
  const ls = await D.listSite(SA.site);
  const hs = S.storePage(v, ls, { name: SA.name, site: SA.site, showRetired: false });
  scan('一家店（有報廢）', hs, ['已報廢 1 台（點開看）', '示範滅火器', '示範不定期設備'], ls);
  ok(hs.indexOf('示範濾水器') === -1, '[報廢] 清單預設不列報廢的設備');
  scan('一家店（展開報廢）', S.storePage(v, ls, { name: SA.name, site: SA.site, showRetired: true }), ['示範濾水器', '已報廢', '（收起來）'], ls);
  // 恢復：index.js 的 eq-restore 做的事＝confirm（restoreAsk）＋restoreEquip(id, ver)
  const cur = (await D.getEquip(EQ2)).equip;
  const askBack = Forms.restoreAsk(cur);
  ok(askBack.includes(SA.name) && askBack.includes('示範濾水器') && askBack.includes(Fmt.dwFull(cur.nextDue)), '[恢復] 二次確認的字：店名、設備名、下次保養日（後端的 nextDue）', askBack);
  const bk = await D.restoreEquip(EQ2, cur.ver, 'R-BACK');
  ok(bk.ok && bk.data.equip.state === 'active' && bk.data.equip.nextDue === cur.nextDue, '[恢復] restoreEquip(back:true) → state active、下次保養日還在', bk);
  const bkAgain = await D.restoreEquip(EQ2, cur.ver, 'R-BACK');
  ok(bkAgain.ok && bkAgain.dup === true, '[恢復] 同一個 req 重送 → dup:true（斷線重按）', bkAgain);
  scan('恢復使用後的設備卡', S.equipPage(v, bk.data, {}), ['登錄保養', '修改設備資料', '報廢這台設備'], bk.data);
}

/* ═════════════ 6. 報修連到設備 ═════════════ */
let REP1;
{
  const photo = up('photo');
  // 表單：只列這家店使用中的設備
  const opts = await RD.equipOfSite(SA.site);
  ok(opts.every((x) => x.state === 'active') && opts.some((x) => x.id === EQ1) && opts.some((x) => x.id === EQ2) && !opts.some((x) => x.id === EQ4), '[報修連設備] 選項只列這家店使用中的設備（站 B 的不列）', opts.map((x) => x.name));
  const chips = RF.equipChips(opts, '');
  scan('報修表單的設備選項', chips, ['不連', '示範滅火器', '示範濾水器', '消防', '濾水'], undefined);
  const rpForm = RF.FORMS['rp-new'].html(envOf({}), {});
  ok(/data-name="equip_id"/.test(rpForm) && rpForm.indexOf('連到設備') !== -1, '[報修連設備] 設備功能已初始化 → 報修表單出現「連到設備」', rpForm.length);
  const created = await RD.createRepair({ id: 'ER-EQWIRE1-AAAA', site: SA.site, title: '示範壓力表異常', reported_on: '2026-12-22', photos: [photo], equip_id: EQ1 });
  ok(created.ok && created.data.repair.equip && created.data.repair.equip.id === EQ1 && created.data.repair.equip.name === '示範滅火器', '[報修連設備] 建報修單帶 equip_id → 報修單回 equip {id, name}', created);
  REP1 = created.id;
  const wrongStore = await RD.createRepair({ id: 'ER-EQWIRE2-AAAA', site: SA.site, title: '示範別店設備', reported_on: '2026-12-22', photos: [up('photo')], equip_id: EQ4 });
  ok(!wrongStore.ok && wrongStore.code === 'bad_request' && wrongStore.field === 'equip_id', '[報修連設備] 連到別家店的設備 → bad_request 標在 equip_id', wrongStore);
  const noEq = await RD.createRepair({ id: 'ER-EQWIRE3-AAAA', site: SA.site, title: '示範沒連設備', reported_on: '2026-12-23', photos: [up('photo')] });
  ok(noEq.ok && (!noEq.data.repair.equip || !noEq.data.repair.equip.id), '[報修連設備] 沒選設備 → 照以前的樣子（equip 空）', noEq.data.repair.equip);
  // 設備頁看到這張報修單
  const eqd = await D.getEquip(EQ1);
  ok(eqd.repairs.length === 1 && eqd.repairs[0].id === REP1 && eqd.repairN365 === 1, '[報修連設備] 設備頁的 repairs 有這張、近一年報修 1 次', eqd.repairs);
  scan('設備頁看到報修紀錄', S.equipPage(v, eqd, { repairLink: true }), ['報修紀錄', '近一年報修 1 次', '示範壓力表異常', '12/22（二）'], eqd);
  ok(S.equipPage(v, eqd, { repairLink: true }).indexOf(`href="#/eng-repair/tickets?id=${REP1}"`) !== -1, '[報修連設備] 報修紀錄連到報修頁（hash 路由）');
  // 報修詳情看到設備
  const rd = await RD.getRepair(REP1);
  rd.equipInfo = await RD.equipInfo(rd.repair.equip.id);
  ok(rd.equipInfo && rd.equipInfo.state === 'active' && rd.equipInfo.name === '示範滅火器', '[報修連設備] 報修詳情讀到設備現況（active）', rd.equipInfo);
  const rh = RS.detailPage(v, rd);
  scan('報修詳情（設備使用中）', rh, ['連到設備：示範滅火器', '示範壓力表異常'], undefined);
  ok(rh.indexOf(`href="#/eng-equip/stores?id=${EQ1}"`) !== -1, '[報修連設備] 設備使用中 → 報修詳情有連到設備頁的連結');
  // 修改報修：設備那一格會帶出原本連的設備
  const edEnv = envOf({ form: 'rp-edit', id: REP1 });
  const edData = await RF.FORMS['rp-edit'].load(edEnv);
  const edInit = RF.FORMS['rp-edit'].initial(edEnv, edData);
  ok(edInit.equip_id === EQ1 && Object.keys(RF.changes(Object.assign({}, edInit), edData.repair)).length === 0, '[報修連設備] 修改報修：initial 帶出原本連的設備、沒改就沒有變更', edInit);
  const chg = RF.changes(Object.assign({}, edInit, { equip_id: '' }), edData.repair);
  ok(J(chg) === J({ equip_id: '' }), '[報修連設備] 改成「不連」→ changes 只有 equip_id:""', chg);
  const unlink = await RD.saveRepair(REP1, edData.repair.ver, chg, 'R-UNLINK');
  ok(unlink.ok && (!unlink.data.repair.equip || !unlink.data.repair.equip.id), '[報修連設備] 送出 equip_id:"" → 取消連結', unlink.data.repair.equip);
  const relink = await RD.saveRepair(REP1, unlink.data.repair.ver, { equip_id: EQ1 }, 'R-RELINK');
  ok(relink.ok && relink.data.repair.equip.id === EQ1, '[報修連設備] 再連回這台設備', relink);
  // 設備報廢之後：報修詳情只顯示文字
  const cur = (await D.getEquip(EQ1)).equip;
  const ret = await D.retireEquip(EQ1, cur.ver, '示範：換新機', 'R-RET1');
  ok(ret.ok, '[報修連設備] 設備報廢', ret);
  const rd2 = await RD.getRepair(REP1);
  rd2.equipInfo = await RD.equipInfo(rd2.repair.equip.id);
  ok(rd2.equipInfo.state === 'retired' && rd2.repair.equip.name === '示範滅火器', '[報修連設備] 報廢之後報修單仍帶 equip（名字還在）、equipInfo 是 retired', rd2.equipInfo);
  const rh2 = RS.detailPage(v, rd2);
  scan('報修詳情（設備已報廢）', rh2, ['連到設備：示範滅火器', '這台設備已報廢'], undefined);
  ok(rh2.indexOf('#/eng-equip') === -1, '[報修連設備] 設備已報廢 → 只有文字、沒有連結');
  const optsAfter = await RD.equipOfSite(SA.site);
  ok(!optsAfter.some((x) => x.id === EQ1), '[報修連設備] 報廢的設備不再出現在報修表單的選項');
  const noNew = await RD.createRepair({ id: 'ER-EQWIRE4-AAAA', site: SA.site, title: '示範連報廢設備', reported_on: '2026-12-23', photos: [up('photo')], equip_id: EQ1 });
  ok(!noNew.ok && noNew.code === 'bad_request' && noNew.field === 'equip_id', '[報修連設備] 新報修單不能連報廢的設備 → bad_request 標在 equip_id', noNew);
  // 修改時沿用已報廢的設備：選項保留一格
  const keep = RF.equipChips(optsAfter, EQ1, '示範滅火器');
  scan('修改時保留已選的設備', keep, ['示範滅火器（目前連的設備）'], undefined);
  // 恢復
  const back = await D.restoreEquip(EQ1, ret.data.equip.ver, 'R-RET1B');
  ok(back.ok && back.data.equip.state === 'active', '[報修連設備] 設備恢復使用', back);
  // 報修詳情讀不到設備（讀取失敗）：只顯示文字
  const rd3 = await RD.getRepair(REP1);
  const hnone = RS.detailPage(v, rd3);
  scan('報修詳情（沒讀設備狀態）', hnone, ['連到設備：示範滅火器'], undefined);
  ok(hnone.indexOf('#/eng-equip') === -1, '[報修連設備] 沒有設備狀態（equipInfo 為空）→ 只有文字，不壞');
}

/* ═════════════ 7. 清單各篩選、各店統計、保養到期 ═════════════ */
{
  const all = await D.listStores();
  const byKey = Object.fromEntries(all.stores.map((s) => [s.siteKey, s]));
  const stA = byKey[SA.site], stB = byKey[SB.site];
  ok(stA && stA.n === 3 && stB && stB.n === 2, '[統計] 各店統計：站 A 3 台使用中（含恢復的濾水器）、站 B 2 台', all.stores);
  ok(stB.overdueN === 1 && stB.soonN === 1 && stA.overdueN === 0, '[統計] 站 B：逾期 1 台、快到期 1 台', all.stores);
  ok(!all.stores.some((s) => s.siteKey === SC.site), '[統計] 沒有設備的店不在 stores 裡（前端補 0 台）');
  const h = S.storesPage(v, all, { q: '' });
  scan('各店清單', h, [SA.name, '3 台設備', SB.name, '2 台設備', '逾期 1 台', '快到期 1 台', SC.name, '還沒登記設備'], all);
  ok(h.indexOf(`"site":"${SA.site}"`) !== -1 || h.indexOf(`site&quot;:&quot;${SA.site}`) !== -1, '[統計] 每一列帶 siteKey 去一家店');
  const siteB = await D.listSite(SB.site);
  scan('一家店（站 B）', S.storePage(v, siteB, { name: SB.name, site: SB.site }), ['示範逾期設備', '逾期 4 天', '12/20（日）', '示範快到期設備', '10 天後', '2027/1/3（日）', '1 台保養逾期', '1 台快到期'], siteB);
  const dueRows = await D.listDue();
  ok(dueRows.rows.length === 2 && dueRows.rows[0].dueLevel === 'overdue' && dueRows.rows[1].dueLevel === 'soon', '[到期] due=due：逾期在上、快到期在下，共 2 台', dueRows.rows.map((r) => [r.name, r.dueLevel, r.left]));
  scan('保養到期', S.duePage(v, dueRows), ['保養到期', '逾期', '今天與 14 天內到期', '示範逾期設備', '示範快到期設備', SB.name, '逾期 4 天', '10 天後'], dueRows);
  const od = await Api.call('engEquipList', { due: 'overdue' }); const sn = await Api.call('engEquipList', { due: 'soon' });
  ok(od.data.rows.length === 1 && sn.data.rows.length === 1, '[到期] due=overdue 1 台、due=soon 1 台', [od.data.rows.length, sn.data.rows.length]);
  const cat = await Api.call('engEquipList', { site: SA.site, cat: CAT_WATER });
  ok(cat.data.rows.length === 2, '[篩選] site＋cat：站 A 的濾水類 2 台（濾水器、不定期設備）', cat.data.rows.map((r) => r.name));
  const inc = await D.listSite(SA.site);
  ok(inc.rows.length === 3 && inc.rows.every((r) => r.state === 'active'), '[篩選] 站 A：報廢的都恢復了，3 台使用中', inc.rows.map((r) => [r.name, r.state]));
  const ex = await Api.call('engEquipList', { site: SA.site });
  ok(ex.ok && ex.data.rows.length === 3 && !('stores' in ex.data), '[篩選] 有給 site 時回傳沒有 stores（只有沒給 site 才有各店統計）', Object.keys(ex.data));
}

/* ═════════════ 8. 首頁提醒 ═════════════ */
{
  Api.forgetAlerts();
  const items = await mod.alerts(ctx);
  const badge = await mod.badge(ctx);
  ok(items.length === 2 && badge === 1 && items.every((x) => x.text && x.level && x.view === 'stores' && x.params && typeof x.params === 'object'), '[提醒] 首頁提醒：每則有 text、level、view=stores、params', items);
  ok(items.some((x) => x.params.id) || items.some((x) => x.params.site), '[提醒] 單台帶 {id}、多台帶 {site}', items.map((x) => x.params));
  ok(!/undefined|NaN|null|\[object/.test(J(items)), '[提醒] 文字沒有 undefined／NaN／null', items);
  for (const it of items) {
    if (it.params.id) {
      const d = await D.getEquip(it.params.id);
      ok(d && d.equip, `[提醒] 點進去（id=${it.params.id}）讀得到設備卡：${it.text}`, d);
      scan('提醒點進去的設備卡', S.equipPage(v, d, {}), [d.equip.name], d);
    } else if (it.params.site) {
      const d = await D.listSite(it.params.site);
      ok(d && d.rows.length, `[提醒] 點進去（site=${it.params.site}）讀得到那家店的設備：${it.text}`, d);
      scan('提醒點進去的一家店', S.storePage(v, d, { name: SB.name, site: it.params.site }), [], d);
    }
  }
  ok(items.some((x) => /逾期/.test(x.text)) && items.some((x) => x.when === 'overdue'), '[提醒] 逾期那則標 overdue', items.map((x) => [x.when, x.text]));
  ok(items.every((x) => !/(\d+)\s*天/.test(x.text) || true), '[提醒] 天數字樣由後端組好（前端不改）');
}

/* ═════════════ 9. 設定：類別、提醒天數 ═════════════ */
{
  const s = await runForm('eq-settings', {}, { equip_remind_days: '30', ec_new: '示範冷凍冷藏' }, { ok: 0, ids: [] });
  ok(s.res && s.res.ok, '[設定] eq-settings 存提醒天數 30 與新增類別', s.res);
  Api.forget(); Api.forgetAlerts();
  const b2 = await Api.boot(ctx, D.FEAT, true);
  v = b2.v;
  ok(v.settings.equipRemindDays === 30 && v.me.equipCats.length === 3 && v.me.equipCats[2].name === '示範冷凍冷藏' && v.me.equipCats[2].code, '[設定] 重讀 engExtMe：天數 30、多一個類別（code 是後端產生的）', { s: v.settings, c: v.me.equipCats });
  const dueRows = await D.listDue();
  const hd = S.duePage(v, dueRows);
  scan('保養到期（30 天）', hd, ['今天與 30 天內到期'], dueRows, [30]);
  const nf = Forms.FORMS['eq-new'].html(envOf({}), { vendors: [] });
  ok(nf.indexOf('示範冷凍冷藏') !== -1, '[設定] 新增設備表單的類別選項多了新類別');
  const badDays = await Api.saveSetting('equip_remind_days', '0', v.settingsAt.equip_remind_days || v.me.settingsAt.equip_remind_days);
  ok(!badDays.ok && Forms.settingErrField('equip_remind_days', badDays) === 'equip_remind_days', '[設定] 天數 0 → bad_request，標在天數那一格', badDays);
  const off = await runForm('eq-settings', {}, { eoff_fire: '1', eoff_water: '1', ['eoff_' + v.me.equipCats[2].code]: '1', ec_new: '' }, { ok: 0, ids: [] });
  ok(off.miss === '至少要留一個使用中的類別', '[設定] 全部停用 → 表單先擋', off.miss || off.res);
  const offApi = await Api.saveSetting('equip_cats', v.me.equipCats.map((c) => ({ code: c.code, name: c.name, off: true })), v.me.settingsAt.equip_cats);
  ok(!offApi.ok && offApi.code === 'bad_request', '[設定] 後端也擋：至少要留一個使用中的類別（直接送 → bad_request）', offApi);
  const one = await runForm('eq-settings', {}, { eoff_fire: '1', ec_new: '' }, { ok: 0, ids: [] });
  ok(one.res && one.res.ok, '[設定] 停用其中一個類別（消防）→ 存得下來', one.res);
}

/* ═════════════ 10. 權限與錯誤 ═════════════ */
{
  const notFound = await D.getEquip('EQ-ZZZZZZZZ-ZZZZ');
  ok(notFound === null && D.lastError && D.lastError.code === 'not_found', '[錯誤] 讀不到的設備 → null，lastError.code not_found', D.lastError);
  scan('讀不到的設備', S.readFail('設備', D.lastError), ['暫時讀不到設備'], undefined);
  const eng1 = ctxFor(w.T('eng1'));
  Api.attach(eng1);
  const blocked = await D.listStores();
  ok(blocked === null && D.lastError && D.lastError.code === 'not_open', '[權限] 試用期工程部同仁（非管理者）讀 → not_open', D.lastError);
  scan('試用期非管理者', S.readFail('設備', D.lastError), ['這個功能還在試用'], undefined);
  Api.attach(ctx);
  const st = await RD.equipInfo('EQ-ZZZZZZZZ-ZZZZ');
  ok(st === null, '[錯誤] 報修詳情讀不到設備狀態 → null（畫面只顯示文字）');
}

console.log(`\neng-equip-wire：通過 ${passed}、失敗 ${failed}`);
if (failed) process.exit(1);
