// node test/eng-repair.mock.test.mjs —— 工程部門第二批：報修派工與廠商管理後端（EngRepair.gs、EngVendor.gs；docs/eng/spec-batch2.md 3.1、3.2、5.2、5.3、9.1 R-04、R-08、R-10～R-17、R-22、V-01～V-05）
// 每個被拒的情境都比對 eng_* 全部分頁（含檔案索引、操作紀錄）前後相同。
// ⚠ dzy 是公開 repo：全部假資料（示範竹北店、示範工程師甲、示範水電行、0900-000-00x）。
'use strict';

import fs from 'node:fs';
import crypto from 'node:crypto';
import { buildWorld } from './eng-world.mjs';

let passed = 0, failed = 0;
const J = (x) => JSON.stringify(x);
function ok(cond, label, extra) {
  if (cond) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + J(extra).slice(0, 1800) : '')); }
}
const eq = (got, want, label) => ok(J(got) === J(want), label, { got, want });

const w = buildWorld();
const sb = w.sb;
const A = w.admin;
const tok = (who) => (who === 'admin' ? A : who === 'anon' ? '' : w.T(who));
const P = (a, p, who) => w.post(a, p || {}, tok(who || 'admin'));
const rows = (n) => (w.app.sheets[n] ? w.app.sheets[n]._rows() : null);
const ALL = () => Object.keys(w.app.sheets).filter((n) => /^eng_/.test(n)).sort();
const snap = () => J(ALL().map((n) => [n, rows(n)]));
const idn = { n: 0 };
const ID = (pre) => { idn.n++; return pre + '-MJB2' + String(idn.n).padStart(2, '0') + '-' + String(idn.n).padStart(4, '0'); };
const actorOf = (who) => (who === 'admin' ? sb.engEnter_(A, 'edit').actor : w.people[who].emp);
let fseq = 0;
function up(who, kind) {
  kind = kind || 'photo'; fseq++;
  const hex = crypto.createHash('sha256').update('b2f' + fseq).digest('hex');
  const mime = kind === 'photo' ? 'image/jpeg' : kind === 'video' ? 'video/mp4' : 'application/pdf';
  const r = sb.engFileRegister_(actorOf(who), { kind, mime, bytes: 1000 + fseq, sha256: hex, name: 'x' });
  if (!r.ok) throw new Error('register ' + J(r));
  const c = sb.engFileCommit_(r.id, { bytes: 1000 + fseq, sha256: hex });
  if (!c.ok) throw new Error('commit ' + J(c));
  return r.id;
}
/** 被拒的情境：錯誤碼（與 field）要對，且 eng_* 全表快照前後相同 */
function rej(label, fn, error, field) {
  const s0 = snap();
  const r = fn();
  ok(r && r.ok === false && r.error === error && (field === undefined || r.field === field), label + ' → ' + error + (field ? '（field ' + field + '）' : ''), r);
  ok(snap() === s0, label + '：全表快照前後相同');
  return r;
}
const stRow = (table, id) => sb.engStore_().all(table).find((o) => o.id === id);
const nEvents = (parent, type) => sb.engStore_().all('eng_events').filter((e) => e.parent_id === parent && (!type || e.type === type)).length;
const D = (n) => '2026-12-' + String(n).padStart(2, '0');   // 假時鐘今天＝2026-12-24

ok(P('engSetup', {}, 'admin').ok && P('engExtSetup', { feature: 'repair' }, 'admin').ok, '[前置] 第一批與 repair 功能初始化');

// ════════════════════════════════════════════════════════════════════
// 0. 每一支 handler 的第一段都過 engExtEnter_（回應投影：電話、金額只給有 edit 身分的人）
// ════════════════════════════════════════════════════════════════════
{
  const src = ['EngVendor.gs', 'EngRepair.gs'].map((f) => fs.readFileSync(new URL('../apps-script/platform/' + f, import.meta.url), 'utf8')).join('\n');
  const fns = [...src.matchAll(/function (handleEng(?:Vendor|Repair)\w+)\(token[^)]*\) \{\n  var c = engExtEnter_\(token, 'repair'\);\n  if \(!c\.ok\) return c;/g)].map((m) => m[1]);
  const all = [...src.matchAll(/function (handleEng(?:Vendor|Repair)\w+)\(/g)].map((m) => m[1]);
  eq(all.length, 14, '[閘門] 兩個檔共 14 支 handler');
  eq(fns.slice().sort(), all.slice().sort(), '[閘門] 14 支的第一段都是 engExtEnter_(token,\'repair\')＋失敗就回');
  const code = fs.readFileSync(new URL('../apps-script/platform/Code.gs', import.meta.url), 'utf8');
  ok(all.every((n) => code.indexOf('typeof ' + n + ' === ') !== -1), '[閘門] 14 支名稱都與 Code.gs 登記的一致');
}

// ════════════════════════════════════════════════════════════════════
// 1. 試用期：工（非管）not_open、管可以；寫入的列 test＝TRUE（R-04）
// ════════════════════════════════════════════════════════════════════
const V1 = ID('EW'), V2 = ID('EW'), V3 = ID('EW');
{
  ok(['engRepairList', 'engVendorList'].every((a) => P(a, {}, 'eng1').error === 'not_open'), '[試用] 工（非管）打廠商、報修 → not_open');
  const r = P('engVendorSave', { id: V1, name: '示範水電行', contact: '示範聯絡人', phone: '0900-000-002', skills: ['s01'], note: '示範備註' }, 'admin');
  ok(r.ok && r.data.id === V1 && r.data.ver === 1 && r.data.vendor.phone === '0900-000-002' && r.data.vendor.skills[0].name === '水電' && r.data.vendor.state === 'active', '[廠商] 新增：電話開頭 0 還在、專長帶名稱（V-05）', r);
  ok(stRow('eng_vendors', V1).test === true && stRow('eng_vendors', V1).created_by === actorOf('admin'), '[試用] 新增的廠商 test＝TRUE、記操作人（R-04）');
  ok(r.data.vendor.stats.dispatchN === 0 && r.data.vendor.stats.avgDays === null, '[廠商] 沒有派工 → 統計 0、平均 null');
}

// ════════════════════════════════════════════════════════════════════
// 2. 廠商：新增、同名、欄位檢查、修改、冪等、conflict、停用／恢復（3.2、V-01、V-02）
// ════════════════════════════════════════════════════════════════════
{
  const n0 = rows('eng_vendors').length;
  const dup = P('engVendorSave', { id: V1, name: '示範水電行', phone: '0900-000-002', skills: ['s01'] }, 'admin');
  ok(dup.ok && dup.data.dup === true && rows('eng_vendors').length === n0, '[廠商] 同編號重送 → dup:true，不多一筆（R-15）');
  const r2 = P('engVendorSave', { id: V2, name: '示範冷凍空調行', contact: '', phone: '', skills: ['s03', 's03'] }, 'admin');
  ok(r2.ok && r2.data.vendor.skills.length === 1 && r2.data.vendor.phone === '', '[廠商] 電話可空；專長重複自動去重', r2);
  ok(P('engVendorSave', { id: V3, name: 'Demo Co', skills: [] }, 'admin').ok, '[廠商] （前置）英文名廠商');
  const S = (p) => () => P('engVendorSave', p, 'admin');
  rej('[V-01] 同名', S({ id: ID('EW'), name: '示範水電行' }), 'dup_name', 'name');
  rej('[V-01] 同名（中間空白不同）', S({ id: ID('EW'), name: ' 示範 水電行 ' }), 'dup_name', 'name');
  rej('[V-01] 同名（大小寫與空白不同）', S({ id: ID('EW'), name: 'demo   CO' }), 'dup_name', 'name');
  rej('[廠商] 名稱空', S({ id: ID('EW'), name: '  ' }), 'bad_request', 'name');
  rej('[廠商] 名稱 41 字', S({ id: ID('EW'), name: '字'.repeat(41) }), 'bad_request', 'name');
  rej('[廠商] 電話格式錯', S({ id: ID('EW'), name: '示範甲', phone: 'abc-123' }), 'bad_request', 'phone');
  rej('[廠商] 聯絡人 21 字', S({ id: ID('EW'), name: '示範甲', contact: '字'.repeat(21) }), 'bad_request', 'contact');
  rej('[廠商] 備註 501 字', S({ id: ID('EW'), name: '示範甲', note: '字'.repeat(501) }), 'bad_request', 'note');
  rej('[廠商] 專長代號不存在', S({ id: ID('EW'), name: '示範甲', skills: ['s99'] }), 'bad_request', 'skills');
  rej('[廠商] 專長不是陣列', S({ id: ID('EW'), name: '示範甲', skills: 's01' }), 'bad_request', 'skills');
  rej('[廠商] 專長超過 10 個', S({ id: ID('EW'), name: '示範甲', skills: ['s01', 's02', 's03', 's04', 's05', 's06', 's07', 's08', 's09', 's10', 's11'] }), 'bad_request', 'skills');
  rej('[廠商] 編號格式錯', S({ id: 'X-1', name: '示範甲' }), 'bad_request', 'id');
  rej('[廠商] 改不存在的廠商（帶 ver）', S({ id: ID('EW'), ver: 1, name: '示範甲' }), 'not_found');
  // 修改
  const u = P('engVendorSave', { id: V1, ver: 1, req_id: 'rq-v1', name: '示範水電行', contact: '示範聯絡人乙', phone: '0900-000-002', skills: ['s01', 's02'], note: '' }, 'admin');
  ok(u.ok && u.data.ver === 2 && u.data.vendor.contact === '示範聯絡人乙' && u.data.vendor.skills.length === 2, '[廠商] 改資料：ver 2', u);
  const rp = P('engVendorSave', { id: V1, ver: 1, req_id: 'rq-v1', name: '示範水電行', contact: '示範聯絡人乙', phone: '0900-000-002', skills: ['s01', 's02'] }, 'admin');
  ok(rp.ok && rp.data.dup === true && rp.data.ver === 2, '[廠商] 同 req_id 重送（ver 已過期）→ 回現況 dup:true（R-15）', rp);
  const cf = rej('[廠商] 用舊 ver 改', S({ id: V1, ver: 1, name: '示範水電行', phone: '0900-000-002' }), 'conflict');
  ok(cf.current && cf.current.vendor && cf.current.vendor.ver === 2, '[廠商] conflict 附最新的整包資料 current', cf);
  rej('[V-01] 改名撞到別家', S({ id: V2, ver: 1, name: '示範水電行' }), 'dup_name', 'name');
  ok(P('engVendorSave', { id: V2, ver: 1, name: '示範冷凍空調行', skills: ['s03'], phone: '0900-000-003' }, 'admin').ok, '[廠商] 改自己的資料，名字不變不算同名');
  // 停用／恢復
  const O = (p) => () => P('engVendorOff', p, 'admin');
  const v3 = stRow('eng_vendors', V3);
  rej('[廠商] off 不是布林', O({ id: V3, ver: v3.ver, off: 'yes' }), 'bad_request', 'off');
  rej('[廠商] 恢復使用一家沒停用的', O({ id: V3, ver: v3.ver, off: false }), 'bad_state');
  rej('[廠商] 停用用舊 ver', O({ id: V3, ver: 99, off: true }), 'conflict');
  rej('[廠商] 停用不存在的', O({ id: ID('EW'), ver: 1, off: true }), 'not_found');
  const off = P('engVendorOff', { id: V3, ver: v3.ver, req_id: 'rq-off', off: true, reason: '示範：不再合作' }, 'admin');
  ok(off.ok && off.data.vendor.state === 'off' && off.data.vendor.offReason === '示範：不再合作' && off.data.ver === v3.ver + 1, '[廠商] 停用（原因選填）', off);
  rej('[廠商] 再停用已停用的', O({ id: V3, ver: off.data.ver, off: true }), 'bad_state');
  ok(P('engVendorOff', { id: V3, ver: v3.ver, req_id: 'rq-off', off: true }, 'admin').data.dup === true, '[廠商] 停用同 req_id 重送 → dup:true');
  const lst = P('engVendorList', {}, 'admin').data.rows;
  eq(lst.map((x) => x.name), ['示範冷凍空調行', '示範水電行'].sort(), '[V-02] 清單預設不含停用的（派工選單不出現）、依名稱排序');
  const lst2 = P('engVendorList', { include_off: true }, 'admin').data.rows;
  ok(lst2.length === 3 && lst2[2].id === V3 && lst2[2].state === 'off', '[廠商] include_off:true → 含停用、排最後', lst2.map((x) => x.name + ':' + x.state));
  eq(P('engVendorList', { skill: 's03' }, 'admin').data.rows.map((x) => x.id), [V2], '[廠商] 依專長篩選');
  const back = P('engVendorOff', { id: V3, ver: off.data.ver, req_id: 'rq-on', off: false }, 'admin');
  ok(back.ok && back.data.vendor.state === 'active' && back.data.vendor.offReason === '', '[V-02] 恢復使用 → 又出現在清單', back);
  ok(P('engVendorList', {}, 'admin').data.rows.length === 3, '[V-02] 恢復後清單 3 家');
  ok(P('engVendorOff', { id: V3, ver: back.data.ver, off: true }, 'admin').ok, '[廠商] （前置）再停用，之後測派工被拒');
  rej('[廠商] Get 不存在', () => P('engVendorGet', { id: ID('EW') }, 'admin'), 'not_found');
  const g = P('engVendorGet', { id: V1 }, 'admin');
  ok(g.ok && g.data.vendor.id === V1 && Array.isArray(g.data.quotes) && Array.isArray(g.data.repairs), '[廠商] Get 形狀：vendor、quotes、repairs', g);
}

// ════════════════════════════════════════════════════════════════════
// 3. 廠商報價（V-04）
// ════════════════════════════════════════════════════════════════════
const R1 = ID('ER');
{
  const pdf = up('admin', 'doc'), jpg = up('admin', 'photo');
  const Q = (p) => () => P('engVendorQuoteAdd', Object.assign({ id: ID('EN'), vendor_id: V1, on: D(20), title: '示範冷藏櫃報價' }, p), 'admin');
  rej('[V-04] 金額 "38,000"（字串）', Q({ amount: '38,000' }), 'amount_invalid', 'amount');
  rej('[報價] 金額 1.5', Q({ amount: 1.5 }), 'amount_invalid', 'amount');
  rej('[報價] 金額負數', Q({ amount: -1 }), 'amount_invalid', 'amount');
  rej('[報價] 金額 1 億', Q({ amount: 100000000 }), 'amount_invalid', 'amount');
  rej('[報價] 日期晚於今天', Q({ on: D(25) }), 'bad_date', 'on');
  rej('[報價] 日期格式錯', Q({ on: '12/20' }), 'bad_date', 'on');
  rej('[報價] 標題空', Q({ title: ' ' }), 'bad_request', 'title');
  rej('[報價] 標題 61 字', Q({ title: '字'.repeat(61) }), 'bad_request', 'title');
  rej('[報價] 廠商不存在', Q({ vendor_id: ID('EW') }), 'not_found');
  rej('[報價] 連到不存在的報修單', Q({ ref_id: ID('ER') }), 'bad_request', 'ref_id');
  rej('[報價] 檔案不存在', Q({ files: ['EZZZZZZZZZZZZ'] }), 'file_invalid', 'files');
  rej('[報價] 別人上傳的檔', Q({ files: [up('eng1', 'photo')] }), 'file_invalid', 'files');
  rej('[報價] 檔案超過 5 個', Q({ files: [1, 2, 3, 4, 5, 6].map((i) => 'E00000000000' + i) }), 'bad_request', 'files');
  rej('[報價] 編號格式錯', Q({ id: 'bad' }), 'bad_request', 'id');
  const qid = ID('EN');
  const a = P('engVendorQuoteAdd', { id: qid, vendor_id: V1, on: D(20), title: '示範冷藏櫃報價', note: '含安裝', amount: 38000, files: [pdf, jpg] }, 'admin');
  ok(a.ok && a.data.id === qid && a.data.ver === 1 && a.data.quote.amount === 38000 && a.data.quote.title === '示範冷藏櫃報價' && a.data.quote.note === '含安裝' && a.data.quote.files.length === 2, '[V-04] 加報價：金額、備註、2 個檔', a);
  eq(a.data.quote.files.map((f) => f.type), ['pdf', 'photo'], '[V-04] 報價檔 type 值域：pdf／photo（前端 pdf、doc 當文件）');
  ok(sb.engFilesGet_(pdf).bound_type === 'vendor_quote' && sb.engFilesGet_(pdf).bound_id === qid && sb.engFilesGet_(pdf).state === 'bound', '[V-04] 檔案綁成 vendor_quote');
  ok(sb.engFileCanRead_(A, pdf).ok === true && sb.engFileCanRead_(w.T('ops'), pdf).error === 'forbidden' && sb.engFileCanRead_(w.T('fin'), pdf).error === 'forbidden', '[V-04] 工點得開、營、財 forbidden');
  const nq = rows('eng_events').length;
  ok(P('engVendorQuoteAdd', { id: qid, vendor_id: V1, on: D(20), title: '示範冷藏櫃報價', amount: 38000 }, 'admin').data.dup === true && rows('eng_events').length === nq, '[報價] 同編號重送 → dup:true、不多一筆');
  rej('[報價] 同編號、別的廠商', () => P('engVendorQuoteAdd', { id: qid, vendor_id: V2, on: D(20), title: 'x' }, 'admin'), 'conflict');
  ok(P('engVendorQuoteAdd', { id: ID('EN'), vendor_id: V1, on: D(21), title: '示範無金額報價' }, 'admin').data.quote.amount === null, '[報價] 金額可不填 → null');
  const old = P('engVendorQuoteAdd', { id: ID('EN'), vendor_id: V3, on: D(1), title: '停用廠商也能補報價', amount: 0 }, 'admin');
  ok(old.ok && old.data.quote.amount === 0, '[報價] 停用的廠商也可以補報價；金額 0 可');
  const gq = P('engVendorGet', { id: V1 }, 'admin').data.quotes;
  eq(gq.map((x) => x.title), ['示範無金額報價', '示範冷藏櫃報價'], '[報價] 歷次報價新的在上');
  // 作廢
  const V = (p) => () => P('engVendorQuoteVoid', p, 'admin');
  rej('[報價] 作廢沒寫原因', V({ id: qid, ver: 1 }), 'reason_required', 'reason');
  rej('[報價] 作廢用舊 ver', V({ id: qid, ver: 5, reason: '示範' }), 'conflict');
  rej('[報價] 作廢不存在的', V({ id: ID('EN'), ver: 1, reason: '示範' }), 'not_found');
  const vv = P('engVendorQuoteVoid', { id: qid, ver: 1, req_id: 'rq-qv', reason: '示範：金額報錯' }, 'admin');
  ok(vv.ok && vv.data.quote.state === 'void' && vv.data.quote.voidReason === '示範：金額報錯' && vv.data.ver === 2, '[報價] 作廢（原因必填）', vv);
  rej('[報價] 再作廢', V({ id: qid, ver: 2, reason: '再一次' }), 'bad_state');
  ok(P('engVendorQuoteVoid', { id: qid, ver: 1, req_id: 'rq-qv', reason: '示範：金額報錯' }, 'admin').data.dup === true, '[報價] 作廢同 req_id 重送 → dup:true');
  eq(P('engVendorGet', { id: V1 }, 'admin').data.quotes.map((x) => x.title), ['示範無金額報價'], '[報價] 作廢的不再出現在廠商卡');
  ok(sb.engFileCanRead_(A, pdf).ok === true, '[報價] 作廢後檔案照樣讀得到（證據）');
}

// ════════════════════════════════════════════════════════════════════
// 4. 建單（R-08、R-15、R-17）
// ════════════════════════════════════════════════════════════════════
const SITE = 'U:mala-gf';
const base = (o) => Object.assign({ id: ID('ER'), site: SITE, title: '冷藏櫃不冷', detail: '下午開始溫度 12 度', skill: 's03', urgent: true, reported_on: D(20), reporter: '示範店長', photos: [] }, o);
{
  const C = (o) => () => P('engRepairCreate', base(o), 'admin');
  const ph = up('admin', 'photo'), vid = up('admin', 'video');
  rej('[R-08] 沒給 photos', () => P('engRepairCreate', (() => { const b = base({}); delete b.photos; return b; })(), 'admin'), 'need_photo', 'photos');
  rej('[R-08] photos 空陣列', C({ photos: [] }), 'need_photo', 'photos');
  rej('[R-08] 只有影片', C({ photos: [vid] }), 'need_photo', 'photos');
  rej('[建單] 店不合法', C({ site: 'U:nope', photos: [ph] }), 'bad_request', 'site');
  rej('[建單] 店空', C({ site: '', photos: [ph] }), 'bad_request', 'site');
  rej('[建單] 不存在的專案', C({ site: 'P:EP-NOPE00-0000', photos: [ph] }), 'bad_request', 'site');
  rej('[建單] 標題空', C({ title: '', photos: [ph] }), 'bad_request', 'title');
  rej('[建單] 標題 61 字', C({ title: '字'.repeat(61), photos: [ph] }), 'bad_request', 'title');
  rej('[建單] 說明 1001 字', C({ detail: '字'.repeat(1001), photos: [ph] }), 'bad_request', 'detail');
  rej('[建單] 報修人 21 字', C({ reporter: '字'.repeat(21), photos: [ph] }), 'bad_request', 'reporter');
  rej('[建單] 類別不存在', C({ skill: 's99', photos: [ph] }), 'bad_request', 'skill');
  rej('[R-14] 報修日晚於今天', C({ reported_on: D(25), photos: [ph] }), 'bad_date', 'reported_on');
  rej('[R-14] 報修日格式錯', C({ reported_on: '12/20', photos: [ph] }), 'bad_date', 'reported_on');
  rej('[建單] 編號格式錯', C({ id: 'ER-1', photos: [ph] }), 'bad_request', 'id');
  rej('[建單] 連到設備（設備功能還沒初始化）', C({ equip_id: 'EQ-MJB201-0001', photos: [ph] }), 'bad_request', 'equip_id');
  rej('[建單] 設備編號格式錯', C({ equip_id: 'EQ-1', photos: [ph] }), 'bad_request', 'equip_id');
  rej('[建單] 檔案不存在', C({ photos: ['EZZZZZZZZZZZZ'] }), 'file_invalid', 'photos');
  rej('[建單] 別人上傳的檔', C({ photos: [up('eng1', 'photo')] }), 'file_invalid', 'photos');
  rej('[建單] 超過 12 個檔', C({ photos: [ph].concat(Array.from({ length: 12 }, (_, i) => 'E0000000000' + String(i).padStart(2, '0'))) }), 'bad_request', 'photos');
  const vids = [up('admin', 'video'), up('admin', 'video'), up('admin', 'video'), up('admin', 'video')];
  rej('[建單] 影片超過 3 支', C({ photos: [ph].concat(vids) }), 'bad_request', 'photos');
  ok(sb.engFilesGet_(ph).state === 'uploaded' && sb.engFilesGet_(vids[0]).state === 'uploaded', '[建單] 被拒時照片沒被綁走（還是 uploaded）');
  // 成功
  const r = P('engRepairCreate', base({ id: R1, photos: [ph, vid] }), 'admin');
  ok(r.ok && r.data.id === R1 && r.data.ver === 1 && r.data.repair.state === 'wait' && r.data.repair.stateName === '待處理' && r.data.repair.urgent === '1' && r.data.repair.photos.length === 2 && r.data.repair.store === '新竹光復', '[R-08] 照片＋影片建單 → wait', r);
  eq(r.data.repair.photos.map((x) => x.kind), ['photo', 'video'], '[R-08] photos 輸出 {id,kind,bytes}');
  eq(Object.keys(r.data).sort(), ['docsLink', 'id', 'repair', 'stations', 'timeline', 'vendor', 'ver'], '[建單] 回傳＝Get 的整包（repair、stations、timeline、vendor、docsLink）＋id、ver');
  ok(r.data.vendor === null && r.data.docsLink.view === 'stores' && r.data.docsLink.params.id === SITE, '[建單] 還沒派廠商 vendor＝null；docsLink 指到該店圖面');
  ok(sb.engFilesGet_(ph).bound_type === 'repair' && sb.engFilesGet_(ph).bound_id === R1 && sb.engFilesGet_(vid).state === 'bound', '[R-08] 檔案綁成 repair');
  ok(stRow('eng_repairs', R1).test === true && stRow('eng_repairs', R1).state === 'wait', '[R-04] 試用期建的報修 test＝TRUE');
  eq(r.data.stations.map((s) => [s.key, s.on !== '', s.by !== '']), [['wait', true, true], ['sent', false, false], ['doing', false, false], ['check', false, false], ['closed', false, false]], '[建單] 五站：只有待處理有日期與操作人');
  ok(r.data.stations[0].on === D(20) && r.data.stations[0].by === '系統管理者' && /^\d{4}-\d\d-\d\dT/.test(r.data.stations[0].at), '[建單] 待處理站：日期＝報修日、記操作人與系統時間');
  const n0 = rows('eng_repairs').length;
  const dup = P('engRepairCreate', base({ id: R1, photos: [up('admin', 'photo')] }), 'admin');
  ok(dup.ok && dup.data.dup === true && rows('eng_repairs').length === n0, '[R-15] 同編號重送 create → dup:true 不多一張（用過的照片也不再檢查）', dup);
  ok(P('engRepairCreate', base({ title: '最少欄位', detail: undefined, skill: '', urgent: false, reporter: '', photos: [up('admin', 'photo')] }), 'admin').ok, '[建單] 說明、類別、報修人、影響營業都可空');
  ok(P('engRepairGet', { id: R1 }, 'eng1').error === 'not_open', '[試用] 工（非管）看報修單 → not_open');
}

// ════════════════════════════════════════════════════════════════════
// 5. 五站走完（R-10、R-11、R-12、R-14、R-13）
// ════════════════════════════════════════════════════════════════════
{
  const get = () => P('engRepairGet', { id: R1 }, 'admin').data;
  const ver = () => get().repair.ver;
  const S = (p) => () => P('engRepairStep', Object.assign({ id: R1, ver: ver() }, p), 'admin');
  // ---- 擋點（R-10、R-14、跳站）----
  rej('[R-10] 待處理直接按「廠商開始處理」不給廠商', S({ to: 'doing' }), 'need_vendor', 'vendor_id');
  rej('[R-10] 派工不給廠商', S({ to: 'sent' }), 'need_vendor', 'vendor_id');
  rej('[R-10] 挑停用的廠商', S({ to: 'sent', vendor_id: V3 }), 'vendor_off', 'vendor_id');
  rej('[派工] 廠商不存在', S({ to: 'sent', vendor_id: ID('EW') }), 'bad_request', 'vendor_id');
  rej('[R-14] 派工日早於報修日', S({ to: 'sent', vendor_id: V1, on: D(19) }), 'bad_date', 'on');
  rej('[R-14] 派工日晚於今天', S({ to: 'sent', vendor_id: V1, on: D(25) }), 'bad_date', 'on');
  rej('[派工] 日期格式錯', S({ to: 'sent', vendor_id: V1, on: '12/21' }), 'bad_date', 'on');
  rej('[R-11] 往前（回到 wait）', S({ to: 'wait' }), 'bad_state', 'to');
  rej('[派工] to 不認得', S({ to: 'fly', vendor_id: V1 }), 'bad_request', 'to');
  rej('[派工] 備註 501 字', S({ to: 'sent', vendor_id: V1, note: '字'.repeat(501) }), 'bad_request', 'note');
  rej('[派工] 附別人的照片', S({ to: 'sent', vendor_id: V1, photos: [up('eng1', 'photo')] }), 'file_invalid', 'photos');
  rej('[派工] 用舊 ver', () => P('engRepairStep', { id: R1, ver: 99, to: 'sent', vendor_id: V1 }, 'admin'), 'conflict');
  rej('[派工] 報修單不存在', () => P('engRepairStep', { id: ID('ER'), ver: 1, to: 'sent', vendor_id: V1 }, 'admin'), 'not_found');
  rej('[退回] 待處理沒有上一站', () => P('engRepairBack', { id: R1, ver: ver(), reason: '示範' }, 'admin'), 'bad_state');
  // ---- wait → sent ----
  const s1 = P('engRepairStep', { id: R1, ver: ver(), req_id: 'rq-s1', to: 'sent', vendor_id: V1, on: D(21) }, 'admin');
  ok(s1.ok && s1.data.repair.state === 'sent' && s1.data.repair.sentOn === D(21) && s1.data.repair.vendorId === V1 && s1.data.vendor.id === V1 && s1.data.vendor.name === '示範水電行' && s1.data.vendor.phone === '0900-000-002', '[派工] wait → sent：記派工日、廠商，回廠商卡（含電話）', s1);
  ok(s1.data.stations[1].on === D(21) && s1.data.stations[1].by === '系統管理者' && /T/.test(s1.data.stations[1].at), '[派工] 已派廠商站：日期、操作人、系統時間');
  ok(nEvents(R1, 'repair_step') === 1 && stRow('eng_events', s1.data.timeline[0].id).to_state === 'sent' && stRow('eng_events', s1.data.timeline[0].id).vendor_id === V1, '[派工] 事件 repair_step：from wait、to sent、記廠商');
  rej('[派工] 已派給廠商，順便換廠商', () => P('engRepairStep', { id: R1, ver: ver(), to: 'doing', vendor_id: V2 }, 'admin'), 'bad_state', 'vendor_id');
  rej('[派工] 同站（sent → sent）', S({ to: 'sent' }), 'bad_state', 'to');
  rej('[R-14] 開始處理日早於派工日', S({ to: 'doing', on: D(20) }), 'bad_date', 'on');
  rej('[R-12] 退回沒寫原因', () => P('engRepairBack', { id: R1, ver: ver(), reason: '   ' }, 'admin'), 'reason_required', 'reason');
  rej('[R-12] 退回原因 201 字', () => P('engRepairBack', { id: R1, ver: ver(), reason: '字'.repeat(201) }, 'admin'), 'bad_request', 'reason');
  // ---- sent → doing（附備註與照片）----
  const nph = up('admin', 'photo');
  const nid0 = nEvents(R1);
  const s2 = P('engRepairStep', { id: R1, ver: ver(), to: 'doing', on: D(22), note: '廠商說要等零件', photos: [nph] }, 'admin');
  ok(s2.ok && s2.data.repair.state === 'doing' && s2.data.repair.doingOn === D(22) && nEvents(R1) === nid0 + 2, '[派工] sent → doing，附備註與照片 → 多一列換站＋一列處理紀錄', s2);
  const note = s2.data.timeline.find((t) => t.type === 'repair_note');
  ok(note && note.text === '廠商說要等零件' && note.files.length === 1 && sb.engFilesGet_(nph).bound_type === 'repair_note' && sb.engFilesGet_(nph).bound_id === note.id, '[派工] 備註成處理紀錄、照片綁成 repair_note', note);
  // ---- doing → check ----
  const s3 = P('engRepairStep', { id: R1, ver: ver(), to: 'check', on: D(24) }, 'admin');
  ok(s3.ok && s3.data.repair.state === 'check' && s3.data.repair.checkOn === D(24), '[派工] doing → check', s3);
  // ---- 退回（R-12）----
  const bk = P('engRepairBack', { id: R1, ver: ver(), req_id: 'rq-bk', reason: '示範：還在漏水' }, 'admin');
  ok(bk.ok && bk.data.repair.state === 'doing' && bk.data.repair.checkOn === '' && bk.data.repair.doingOn === D(22) && bk.data.repair.vendorId === V1, '[R-12] check → doing：清 check_on，保留廠商與其他站日期', bk);
  const bt = bk.data.timeline[0];
  ok(bt.type === 'repair_step' && bt.from === 'check' && bt.to === 'doing' && bt.text === '示範：還在漏水' && bt.by === '系統管理者' && bt.fromName === '完工待確認' && bt.toName === '廠商處理中', '[R-12] 時間線多一筆「退回」：原因、操作人、前後站', bt);
  ok(P('engRepairBack', { id: R1, ver: 1, req_id: 'rq-bk', reason: '示範：還在漏水' }, 'admin').data.dup === true && nEvents(R1, 'repair_step') === 4, '[R-15] 退回同 req_id 重送 → dup:true、不多事件');
  // ---- 再完工、結案 ----
  ok(P('engRepairStep', { id: R1, ver: ver(), to: 'check', on: D(24) }, 'admin').ok, '[派工] 重修後再完工');
  const s5 = P('engRepairStep', { id: R1, ver: ver(), req_id: 'rq-s5', to: 'closed', on: D(24), note: '示範：已確認', photos: [] }, 'admin');
  ok(s5.ok && s5.data.repair.state === 'closed' && s5.data.repair.closedOn === D(24) && s5.data.repair.stateName === '結案', '[結案] check → closed', s5);
  eq(s5.data.stations.map((s) => s.on), [D(20), D(21), D(22), D(24), D(24)], '[五站] 每站都有日期（待處理＝報修日 12/20、派 12/21、處理中 12/22、完工 12/24、結案 12/24）');
  ok(s5.data.stations.every((s) => s.by === '系統管理者' && /^\d{4}-\d\d-\d\dT/.test(s.at)), '[五站] 每站記系統時間與操作人');
  const stepEv = sb.engStore_().all('eng_events').filter((e) => e.parent_id === R1 && e.type === 'repair_step');
  eq(stepEv.map((e) => e.from_state + '→' + e.to_state), ['wait→sent', 'sent→doing', 'doing→check', 'check→doing', 'doing→check', 'check→closed'], '[五站] 事件依序：每跨一站一列（含退回）');
  ok(stepEv.every((e) => e.ref_id === '' && e.created_by === actorOf('admin') && e.test === true), '[五站] 逐站走的事件不標 skip、記操作人、test＝TRUE');
  const lg = sb.engStore_().all('eng_log').filter((l) => l.target_id === R1).map((l) => l.action);
  ok(['engRepairCreate', 'engRepairStep', 'engRepairBack'].every((a) => lg.indexOf(a) !== -1), '[五站] eng_log 有建單、換站、退回的紀錄', lg);
  const vg = P('engVendorGet', { id: V1 }, 'admin').data;
  ok(vg.vendor.stats.dispatchN === 1 && vg.vendor.stats.doneN === 1 && vg.vendor.stats.avgDays === 3 && vg.vendor.stats.openN === 0 && vg.vendor.stats.lastSentOn === D(21), '[V-03] 廠商統計：派 12/21、完工 12/24 → 3 天（重修時用最後一次完工）', vg.vendor.stats);
  ok(vg.repairs.length === 1 && vg.repairs[0].id === R1 && vg.repairs[0].days === 3 && vg.repairs[0].store === '新竹光復' && vg.repairs[0].sentOn === D(21), '[V-03] 廠商卡的最近派工：有天數', vg.repairs);
  // ---- 結案後（R-13）----
  const rv = ver();
  rej('[R-13] 結案後 Save', () => P('engRepairSave', { id: R1, ver: rv, title: '改標題' }, 'admin'), 'bad_state');
  rej('[R-13] 結案後 Step', () => P('engRepairStep', { id: R1, ver: rv, to: 'closed' }, 'admin'), 'bad_state');
  rej('[R-13] 結案後 Back', () => P('engRepairBack', { id: R1, ver: rv, reason: '示範' }, 'admin'), 'bad_state');
  rej('[R-13] 結案後 Void', () => P('engRepairVoid', { id: R1, ver: rv, reason: '示範' }, 'admin'), 'bad_state');
  const nn = P('engRepairNote', { id: ID('EN'), repair_id: R1, text: '示範：結案後補充', photos: [up('admin', 'photo')] }, 'admin');
  ok(nn.ok && nn.data.repair.state === 'closed' && nn.data.timeline[0].text === '示範：結案後補充' && nn.data.timeline[0].files.length === 1 && nn.data.repair.ver === rv, '[R-13] 結案後 Note 可以（不動單的 ver）', nn);
  // ---- 廠商停用後舊單照樣讀得到 ----
  const v1 = stRow('eng_vendors', V1);
  ok(P('engVendorOff', { id: V1, ver: v1.ver, off: true, reason: '示範' }, 'admin').ok, '[V-02] （前置）停用示範水電行');
  const g2 = get();
  ok(g2.vendor.name === '示範水電行' && g2.vendor.phone === '0900-000-002' && g2.vendor.state === 'off', '[V-02] 廠商停用後，舊報修單照樣讀得到廠商名、電話', g2.vendor);
  ok(P('engRepairList', { filter: 'closed' }, 'admin').data.rows[0].vendor.name === '示範水電行', '[V-02] 列表照樣顯示廠商名');
  ok(P('engVendorGet', { id: V1 }, 'admin').data.repairs.length === 1, '[V-02] 停用的廠商卡還查得到歷史派工');
  const v1b = stRow('eng_vendors', V1);
  ok(P('engVendorOff', { id: V1, ver: v1b.ver, off: false }, 'admin').ok, '[V-02] （前置）恢復使用');
}

// ════════════════════════════════════════════════════════════════════
// 6. 跳站（R-11）、多站退回、作廢規則
// ════════════════════════════════════════════════════════════════════
const R2 = ID('ER'), R3 = ID('ER'), R4 = ID('ER'), R5 = ID('ER');
{
  const mkRepair = (id, o) => { const r = P('engRepairCreate', base(Object.assign({ id, photos: [up('admin', 'photo')] }, o || {})), 'admin'); if (!r.ok) throw new Error(J(r)); return r.data; };
  mkRepair(R2, { reported_on: D(24), title: '當天修好' });
  const v = () => stRow('eng_repairs', R2).ver;
  rej('[R-11] 跳站但沒給廠商', () => P('engRepairStep', { id: R2, ver: v(), to: 'check' }, 'admin'), 'need_vendor', 'vendor_id');
  const sk = P('engRepairStep', { id: R2, ver: v(), to: 'check', vendor_id: V2, on: D(24) }, 'admin');
  ok(sk.ok && sk.data.repair.state === 'check' && sk.data.repair.sentOn === D(24) && sk.data.repair.doingOn === D(24) && sk.data.repair.checkOn === D(24) && sk.data.repair.vendorId === V2, '[R-11] 待處理一次跳到完工待確認：派工、處理中、完工都記同一天、廠商一起帶', sk);
  const evs = sb.engStore_().all('eng_events').filter((e) => e.parent_id === R2 && e.type === 'repair_step');
  eq(evs.map((e) => [e.from_state, e.to_state, e.ref_id, e.vendor_id]), [['wait', 'sent', 'skip', V2], ['sent', 'doing', 'skip', ''], ['doing', 'check', '', '']], '[R-11] 每跨一站一列事件；中間的站標 skip（ref_id）；只有 to=sent 記廠商');
  eq(sk.data.timeline.map((t) => t.skip), [false, true, true], '[R-11] 時間線 skip 旗標（新的在上）');
  eq(P('engRepairGet', { id: R2 }, 'admin').data.timeline.map((t) => t.to), ['check', 'doing', 'sent'], '[R-11] 時間線新的在上');
  rej('[R-11] 往前（check → doing）', () => P('engRepairStep', { id: R2, ver: v(), to: 'doing' }, 'admin'), 'bad_state', 'to');
  rej('[R-11] 往前（check → sent）', () => P('engRepairStep', { id: R2, ver: v(), to: 'sent' }, 'admin'), 'bad_state', 'to');
  ok(P('engRepairStep', { id: R2, ver: v(), to: 'closed', on: D(24) }, 'admin').data.repair.state === 'closed', '[R-11] check → closed');
  const s2 = P('engVendorList', {}, 'admin').data.rows.find((x) => x.id === V2).stats;
  ok(s2.dispatchN === 1 && s2.doneN === 1 && s2.avgDays === 0 && s2.openN === 0, '[V-03] 當天派當天完工 → 0 天、平均 0', s2);
  // 一路跳到結案
  mkRepair(R3, { reported_on: D(22), title: '一次結案' });
  const j = P('engRepairStep', { id: R3, ver: 1, to: 'closed', vendor_id: V2, on: D(23) }, 'admin');
  ok(j.ok && j.data.repair.state === 'closed' && [j.data.repair.sentOn, j.data.repair.doingOn, j.data.repair.checkOn, j.data.repair.closedOn].every((x) => x === D(23)), '[R-11] 待處理一次跳到結案：四站同一天', j);
  ok(nEvents(R3, 'repair_step') === 4, '[R-11] 一次跳到結案 → 4 列事件');
  // 退回到待處理清空
  mkRepair(R4, { reported_on: D(20), title: '退回測試' });
  let r4 = P('engRepairStep', { id: R4, ver: 1, to: 'doing', vendor_id: V2, on: D(21) }, 'admin').data;
  r4 = P('engRepairBack', { id: R4, ver: r4.ver, reason: '示範：廠商沒來' }, 'admin').data;
  ok(r4.repair.state === 'sent' && r4.repair.doingOn === '' && r4.repair.sentOn === D(21) && r4.repair.vendorId === V2, '[R-12] doing → sent：清 doing_on、保留廠商', r4.repair);
  r4 = P('engRepairBack', { id: R4, ver: r4.ver, reason: '示範：換別家' }, 'admin').data;
  ok(r4.repair.state === 'wait' && r4.repair.vendorId === '' && r4.repair.sentOn === '' && r4.vendor === null && r4.repair.vendor === null, '[R-12] sent → wait：vendor 清空、sent_on 清空', r4.repair);
  eq(r4.stations.map((s) => s.on !== ''), [true, false, false, false, false], '[R-12] 退回待處理：只剩第一站有日期');
  eq(r4.timeline.slice(0, 2).map((t) => t.text), ['示範：換別家', '示範：廠商沒來'], '[R-12] 時間線有兩筆退回，原因都在');
  rej('[R-12] 待處理再退回', () => P('engRepairBack', { id: R4, ver: r4.ver, reason: '示範' }, 'admin'), 'bad_state');
  // 重新派給別家
  // 2F（F2）：退回待處理那筆記退回當天 12/24，重派的日期不能比它早——原本填 D(20)，改成 D(24)；早於退回日的情形在下面另測
  rej('[F2] 退回待處理後重派，日期早於退回那天 → bad_date（field on），訊息寫出最早可填哪天', () => P('engRepairStep', { id: R4, ver: r4.ver, to: 'sent', vendor_id: V1, on: D(20) }, 'admin'), 'bad_date', 'on');
  // 開放前修正 F10：訊息改成一句白話（原本「…，最早可填 12/24」）
  ok(P('engRepairStep', { id: R4, ver: r4.ver, to: 'sent', vendor_id: V1, on: D(20) }, 'admin').message === '日期不能早於 12/24（上一次換站或退回的日期）', '[F2][F10] 訊息：日期不能早於 12/24（上一次換站或退回的日期）');
  const again = P('engRepairStep', { id: R4, ver: r4.ver, to: 'sent', vendor_id: V1, on: D(24) }, 'admin');
  ok(again.ok && again.data.repair.vendorId === V1 && again.data.repair.sentOn === D(24), '[派工] 退回後可重派給別家', again);
  const st4 = P('engVendorList', { include_off: true }, 'admin').data.rows;
  ok(st4.find((x) => x.id === V2).stats.dispatchN === 3 && st4.find((x) => x.id === V1).stats.dispatchN === 2 && st4.find((x) => x.id === V1).stats.openN === 1, '[V-03] 派過但被退回的也算派工次數（A3）；openN 只算目前派給這家的', st4.map((x) => x.name + J(x.stats)));
  // 2F（F2）：處理中退回已派廠商（記退回當天），之後補登「更早的完工日」→ bad_date、全表不變；不早於退回日就可以
  {
    ok(P('engRepairStep', { id: R4, ver: stRow('eng_repairs', R4).ver, to: 'doing', on: D(24) }, 'admin').ok, '[F2] （前置）R4 派 12/24、處理中 12/24');
    w.setToday('2026-12-28');
    const bk4 = P('engRepairBack', { id: R4, ver: stRow('eng_repairs', R4).ver, reason: '示範：還沒修好' }, 'admin');
    ok(bk4.ok && bk4.data.repair.state === 'sent' && bk4.data.timeline[0].on === D(28), '[F2] （前置）12/28 處理中退回已派廠商：退回那筆記 12/28', bk4);
    const early = rej('[F2] 退回後補登早於退回日的完工日（12/25）', () => P('engRepairStep', { id: R4, ver: stRow('eng_repairs', R4).ver, to: 'check', on: D(25) }, 'admin'), 'bad_date', 'on');
    ok(early.message === '日期不能早於 12/28（上一次換站或退回的日期）' && !/最早可填/.test(early.message), '[F2][F10] 訊息：日期不能早於 12/28（上一次換站或退回的日期）', early.message);
    rej('[F2] 同樣擋「跳到結案」早於退回日', () => P('engRepairStep', { id: R4, ver: stRow('eng_repairs', R4).ver, to: 'closed', on: D(27) }, 'admin'), 'bad_date', 'on');
    ok(P('engRepairStep', { id: R4, ver: stRow('eng_repairs', R4).ver, to: 'doing', on: D(28) }, 'admin').ok && P('engRepairBack', { id: R4, ver: stRow('eng_repairs', R4).ver, reason: '示範：再退回，回到已派廠商' }, 'admin').ok, '[F2] 不早於退回日（12/28）可以換站；（前置）再退回一次');
    w.setToday('2026-12-24');
  }
  // 作廢規則
  const VO =(id, p) => () => P('engRepairVoid', Object.assign({ id, ver: stRow('eng_repairs', id).ver }, p), 'admin');
  rej('[作廢] 沒寫原因', VO(R4, {}), 'reason_required', 'reason');
  rej('[作廢] 原因 201 字', VO(R4, { reason: '字'.repeat(201) }), 'bad_request', 'reason');
  rej('[作廢] 用舊 ver', () => P('engRepairVoid', { id: R4, ver: 1, reason: '示範' }, 'admin'), 'conflict');
  rej('[作廢] 已結案的不能作廢', VO(R3, { reason: '示範' }), 'bad_state');
  const vd = P('engRepairVoid', { id: R4, ver: stRow('eng_repairs', R4).ver, req_id: 'rq-vd', reason: '示範：重複報修' }, 'admin');
  ok(vd.ok && vd.data.repair.state === 'void' && vd.data.repair.stateName === '作廢' && vd.data.repair.voidReason === '示範：重複報修' && vd.data.timeline[0].to === 'void' && vd.data.timeline[0].text === '示範：重複報修', '[作廢] 派工中的單可以作廢：寫原因、時間線有紀錄', vd);
  const vver = stRow('eng_repairs', R4).ver;
  rej('[作廢] 作廢後 Save', () => P('engRepairSave', { id: R4, ver: vver, title: 'x' }, 'admin'), 'bad_state');
  rej('[作廢] 作廢後 Step', () => P('engRepairStep', { id: R4, ver: vver, to: 'doing' }, 'admin'), 'bad_state');
  rej('[作廢] 作廢後 Back', () => P('engRepairBack', { id: R4, ver: vver, reason: 'x' }, 'admin'), 'bad_state');
  rej('[作廢] 作廢後再 Void', () => P('engRepairVoid', { id: R4, ver: vver, reason: 'x' }, 'admin'), 'bad_state');
  rej('[作廢] 作廢後 Note', () => P('engRepairNote', { id: ID('EN'), repair_id: R4, text: 'x' }, 'admin'), 'bad_state');
  ok(P('engRepairVoid', { id: R4, ver: 1, req_id: 'rq-vd', reason: '示範：重複報修' }, 'admin').data.dup === true, '[作廢] 同 req_id 重送 → dup:true');
  const stv = P('engVendorList', { include_off: true }, 'admin').data.rows.find((x) => x.id === V1).stats;
  ok(stv.dispatchN === 1 && stv.openN === 0, '[A8] 作廢的單不算任何派工、處理中次數', stv);
  // 完工待確認時作廢可以
  mkRepair(R5, { reported_on: D(23), title: '待確認時作廢' });
  // 開放前修正 F10：沒有換站事件、日期早於「目前這一站的日期」（待處理＝報修日）→ 一句白話
  const badOn = rej('[F10] 待處理派工日（12/20）早於報修日（12/23）', () => P('engRepairStep', { id: R5, ver: 1, to: 'sent', vendor_id: V2, on: D(20) }, 'admin'), 'bad_date', 'on');
  ok(badOn.message === '日期不能早於 12/23（目前這一站的日期）', '[F10] 訊息：日期不能早於 12/23（目前這一站的日期）', badOn.message);
  P('engRepairStep', { id: R5, ver: 1, to: 'check', vendor_id: V2, on: D(23) }, 'admin');
  ok(P('engRepairVoid', { id: R5, ver: stRow('eng_repairs', R5).ver, reason: '示範：誤報' }, 'admin').data.repair.state === 'void', '[作廢] 完工待確認時作廢可以');
  const AFTER = P('engVendorList', { include_off: true }, 'admin').data.rows.find((x) => x.id === V2).stats;
  ok(AFTER.dispatchN === 2 && AFTER.doneN === 2, '[A8] 完工待確認時作廢的單不影響統計（V2：R2、R3 完工；R4 作廢、R5 作廢都不算）', AFTER);
}

// ════════════════════════════════════════════════════════════════════
// 7. Save（改欄位）、冪等、conflict
// ════════════════════════════════════════════════════════════════════
const R6 = ID('ER');
{
  P('engRepairCreate', base({ id: R6, reported_on: D(21), photos: [up('admin', 'photo')] }), 'admin');
  const SV = (p) => () => P('engRepairSave', Object.assign({ id: R6, ver: stRow('eng_repairs', R6).ver }, p), 'admin');
  rej('[Save] 標題空', SV({ title: '' }), 'bad_request', 'title');
  rej('[Save] 類別不存在', SV({ skill: 'nope' }), 'bad_request', 'skill');
  rej('[Save] 店不合法', SV({ site: 'U:nope' }), 'bad_request', 'site');
  rej('[Save] 報修日晚於今天', SV({ reported_on: D(25) }), 'bad_date', 'reported_on');
  rej('[Save] 用舊 ver', () => P('engRepairSave', { id: R6, ver: 99, title: 'x' }, 'admin'), 'conflict');
  rej('[Save] 沒帶 ver', () => P('engRepairSave', { id: R6, title: 'x' }, 'admin'), 'conflict');
  rej('[Save] 不存在', () => P('engRepairSave', { id: ID('ER'), ver: 1, title: 'x' }, 'admin'), 'not_found');
  rej('[Save] 設備（設備功能還沒初始化）', SV({ equip_id: 'EQ-MJB201-0001' }), 'bad_request', 'equip_id');
  const sites = P('engExtMe', {}, 'admin').data.sites.filter((x) => x.kind === 'store');
  const other = sites.find((x) => x.site !== SITE).site;
  const s = P('engRepairSave', { id: R6, ver: 1, req_id: 'rq-sv', title: '改過的標題', detail: '', urgent: false, site: other, skill: 's01', reporter: '示範店長乙' }, 'admin');
  ok(s.ok && s.data.repair.title === '改過的標題' && s.data.repair.site === other && s.data.repair.urgent === '' && s.data.repair.skill === 's01' && s.data.repair.skillName === '水電' && s.data.ver === 2 && s.data.repair.state === 'wait', '[Save] 待處理可改店、標題、類別、影響營業；只送要改的欄位', s);
  ok(P('engRepairSave', { id: R6, ver: 1, req_id: 'rq-sv', title: '改過的標題' }, 'admin').data.dup === true, '[Save] 同 req_id 重送 → dup:true');
  ok(P('engRepairSave', { id: R6, ver: 2, site: other }, 'admin').ok, '[Save] 店沒變不算改店');
  const sent = P('engRepairStep', { id: R6, ver: stRow('eng_repairs', R6).ver, to: 'sent', vendor_id: V2, on: D(22) }, 'admin').data;
  rej('[Save] 已派廠商不能改店', () => P('engRepairSave', { id: R6, ver: sent.ver, site: SITE }, 'admin'), 'bad_state', 'site');
  rej('[Save] 報修日晚於派工日', () => P('engRepairSave', { id: R6, ver: sent.ver, reported_on: D(23) }, 'admin'), 'bad_date', 'reported_on');
  const s2 = P('engRepairSave', { id: R6, ver: sent.ver, title: '派工後改標題', reported_on: D(22) }, 'admin');
  ok(s2.ok && s2.data.repair.title === '派工後改標題' && s2.data.repair.state === 'sent', '[Save] 已派廠商可改標題與報修日（不晚於派工日）', s2);
  // 冪等：Step 重送、conflict current
  const cv = stRow('eng_repairs', R6).ver;
  const st1 = P('engRepairStep', { id: R6, ver: cv, req_id: 'rq-st', to: 'doing', on: D(22) }, 'admin');
  const nE = nEvents(R6);
  const st2 = P('engRepairStep', { id: R6, ver: cv, req_id: 'rq-st', to: 'doing', on: D(22) }, 'admin');
  ok(st1.ok && st2.ok && st2.data.dup === true && st2.data.repair.ver === st1.data.repair.ver && nEvents(R6) === nE, '[R-15] Step 同 req_id 重送 → 回現況 dup:true，不重複換站、不多事件', st2);
  const cfl = rej('[R-15] Step 用舊 ver（別的 req_id）', () => P('engRepairStep', { id: R6, ver: cv, req_id: 'rq-other', to: 'check' }, 'admin'), 'conflict');
  ok(cfl.current && cfl.current.repair.state === 'doing' && cfl.current.repair.ver === st1.data.repair.ver && Array.isArray(cfl.current.stations), '[R-15] conflict 附 current（整包最新的報修單）', cfl.current && cfl.current.repair);
}

// ════════════════════════════════════════════════════════════════════
// 8. 列表、篩選、counts、首頁提醒、容錯
// ════════════════════════════════════════════════════════════════════
{
  const all = P('engRepairList', { filter: 'all' }, 'admin').data;
  const open = P('engRepairList', {}, 'admin').data;
  const closed = P('engRepairList', { filter: 'closed' }, 'admin').data;
  const vd = P('engRepairList', { filter: 'void' }, 'admin').data;
  ok(J(open.counts) === J(all.counts) && J(open.counts) === J(closed.counts) && J(open.counts) === J(vd.counts), '[列表] counts 是全部單的數字，不隨篩選變', [open.counts, closed.counts]);
  eq(open.counts, { wait: 1, sent: 0, doing: 1, check: 0, closed: 3 }, '[列表] counts：待處理 1（最少欄位那張）、處理中 1（R6）、結案 3（R1、R2、R3）');
  ok(open.rows.every((r) => ['wait', 'sent', 'doing', 'check'].indexOf(r.state) !== -1) && closed.rows.every((r) => r.state === 'closed') && vd.rows.every((r) => r.state === 'void') && vd.rows.length === 2, '[列表] open／closed／void 各自只含該狀態；void 2 張', [open.rows.length, closed.rows.length, vd.rows.length]);
  ok(all.rows.length === open.rows.length + closed.rows.length + vd.rows.length, '[列表] all＝三者之和');
  const row = closed.rows.find((r) => r.id === R1);
  ok(row.store === '新竹光復' && row.title === '冷藏櫃不冷' && row.stateName === '結案' && row.urgent === '1' && row.photoN === 2 && row.reportedOn === D(20) && row.ageDays === 4 && row.stepOn === D(24) && row.stepDays === null && row.vendor.name === '示範水電行' && typeof row.ver === 'number', '[列表] 一列的欄位：店名、狀態名、影響營業、張數、ageDays（報修到結案）、廠商', row);
  const o1 = open.rows.find((r) => r.state === 'doing');
  ok(o1 && o1.ageDays === 2 && o1.stepOn === D(22) && o1.stepDays === 2, '[列表] 進行中：ageDays（報修日到今天）、stepDays（這一站到今天）', o1);
  ok(P('engRepairGet', { id: o1.id }, 'admin').data.repair.ageDays === 2 && P('engRepairGet', { id: o1.id }, 'admin').data.repair.stepDays === 2, '[列表] engRepairGet 的 repair 也有 ageDays、stepDays');
  eq(P('engRepairList', { filter: 'all', vendor_id: V2 }, 'admin').data.rows.every((r) => r.vendor && r.vendor.id === V2), true, '[列表] 依廠商篩選');
  ok(P('engRepairList', { filter: 'all', q: '冷藏櫃' }, 'admin').data.rows.every((r) => r.title.indexOf('冷藏櫃') !== -1) && P('engRepairList', { filter: 'all', q: '光復' }, 'admin').data.rows.length > 0 && P('engRepairList', { filter: 'all', q: '查無此店' }, 'admin').data.rows.length === 0, '[列表] q 搜店名或標題');
  ok(P('engRepairList', { filter: 'all', site: SITE }, 'admin').data.rows.length === all.rows.length - 1, '[列表] 依店篩選（改了店的那張不在）');
  eq(P('engRepairList', { filter: 'zzz' }, 'admin').error, 'bad_request', '[列表] filter 不認得 → bad_request');
  rej('[Get] 不存在', () => P('engRepairGet', { id: ID('ER') }, 'admin'), 'not_found');
  rej('[Get] 沒給 id', () => P('engRepairGet', {}, 'admin'), 'not_found');
  // 首頁提醒
  const al = P('engExtAlerts', {}, 'admin').data.repair;
  ok(al.badge === al.items.length && al.badge >= 1 && al.items.every((i) => i.view === 'tickets' && i.params.id && i.sub && /^(error|warn)$/.test(i.level)), '[R-18] engExtAlerts.repair：badge＝error＋warn 則數、每則帶 view/params/sub', al);
  ok(al.items.some((i) => /最少欄位 還沒派廠商（第 4 天）/.test(i.text) && i.level === 'warn'), '[R-18] 待處理、沒影響營業 → warn「還沒派廠商（第 4 天）」', al.items.map((i) => i.text));
  const urgentId = ID('ER');
  ok(P('engRepairCreate', base({ id: urgentId, title: '影響營業的單', reported_on: D(23), photos: [up('admin', 'photo')] }), 'admin').ok, '[R-18] （前置）建一張影響營業的單');
  w.setToday('2027-01-05');
  const al2 = P('engExtAlerts', {}, 'admin').data.repair;
  ok(al2.items[0].level === 'error' && /影響營業的單 還沒派廠商（第 13 天）/.test(al2.items[0].text), '[R-18] 影響營業＝error 排最前面', al2.items.map((i) => i.level + i.text));
  ok(al2.items.some((i) => /派工後改標題 派給示範冷凍空調行 14 天還沒修好/.test(i.text) && i.level === 'warn'), '[R-18] 派出去超過 7 天沒修好 → warn（派 12/22、今天 1/5＝14 天）', al2.items.map((i) => i.text));
  eq(al2.badge, al2.items.length, '[R-18] badge＝則數');
  eq(P('batchRead', { items: [{ action: 'engExtAlerts' }] }, 'admin').data.results[0].data.repair.badge, al2.badge, '[R-18] batchRead 取到同樣的 badge（三個模組合計只打一次）');
  w.setToday('2026-12-24');
  // 容錯：廠商被清掉
  const stx = sb.engStore_(); const v2 = stx.find('eng_vendors', V2); v2.purged = 'FB-TEST00-0000'; stx.save('eng_vendors', v2);
  const g = P('engRepairGet', { id: R6 }, 'admin');
  ok(g.ok && g.data.vendor.name === '（找不到這家廠商）' && g.data.repair.vendor.name === '（找不到這家廠商）', '[容錯] 廠商被清測試資料後，報修單照樣讀得到（廠商顯示「找不到」）', g.data && g.data.vendor);
  ok(P('engRepairList', { filter: 'all' }, 'admin').ok && P('engVendorList', { include_off: true }, 'admin').ok && P('engExtAlerts', {}, 'admin').ok && P('engVendorGet', { id: V1 }, 'admin').ok, '[容錯] 列表、廠商清單、首頁提醒、其他廠商卡都不壞');
  ok(P('engRepairGet', { id: R2 }, 'admin').data.timeline.every((t) => typeof t.vendor === 'string'), '[容錯] 時間線的 vendor 一律是名字字串');
  rej('[容錯] 廠商卡 Get 被清的廠商', () => P('engVendorGet', { id: V2 }, 'admin'), 'not_found');
  v2.purged = ''; stx.save('eng_vendors', v2);
}

// ════════════════════════════════════════════════════════════════════
// 9. 店：新店專案（R-17）
// ════════════════════════════════════════════════════════════════════
{
  const pid = 'EP-MJB2P1-0001';
  ok(P('engProjectCreate', { id: pid, store_name: '示範新豐店', brand: 'mzt', kind: '加盟店', budget: 2800000, owner: { name: '示範加盟主甲', phone: '0900-000-001' }, plans: ['2026-11-03', '2026-11-17', '2026-11-24', '2026-12-21', '2027-01-12', '2027-01-19', '2027-01-26', '2027-01-29'], use_tpl: false }, 'admin').ok, '[R-17] （前置）建新店專案（未對應門市）');
  const rid = ID('ER');
  const r = P('engRepairCreate', base({ id: rid, site: 'P:' + pid, photos: [up('admin', 'photo')] }), 'admin');
  ok(r.ok && r.data.repair.store === '示範新豐店', '[R-17] 報修店可選尚未對應門市的新店專案', r);
  const stx = sb.engStore_(), pr = stx.find('eng_projects', pid); pr.unit = 'mala-gf'; stx.save('eng_projects', pr);
  ok(P('engRepairGet', { id: rid }, 'admin').data.repair.store === '新竹光復' && P('engRepairList', { site: SITE, filter: 'all' }, 'admin').data.rows.some((x) => x.id === rid), '[R-17] 專案之後對應門市 → 店名顯示門市名、並入該店', P('engRepairGet', { id: rid }, 'admin').data.repair.store);
  pr.unit = ''; pr.state = 'void'; stx.save('eng_projects', pr);
  ok(P('engRepairGet', { id: rid }, 'admin').data.repair.store === '（已作廢的專案）', '[R-17] 專案作廢 → 「（已作廢的專案）」，不壞');
  const phv = up('admin', 'photo');
  rej('[R-17] 作廢的專案不能再建單', () => P('engRepairCreate', base({ site: 'P:' + pid, photos: [phv] }), 'admin'), 'bad_request', 'site');
}

// ════════════════════════════════════════════════════════════════════
// 10. 清測試資料、上線、之後工（非管）的操作（R-04、R-06、R-22）
// ════════════════════════════════════════════════════════════════════
{
  const left = P('engExtGoLive', { feature: 'repair', confirm: '開始正式使用' }, 'admin');
  ok(left.error === 'test_rows_left' && left.tables.eng_vendors === 3 && left.tables.eng_repairs >= 7, '[R-06] 還有測試資料 → test_rows_left', left);
  const firstRepairFile = sb.engStore_().all('eng_files').find((f) => f.bound_type === 'repair').id;
  const pr = P('engExtPurge', { feature: 'repair', confirm: '清除測試資料' }, 'admin');
  ok(pr.ok && pr.data.purged.eng_vendors === 3 && pr.data.purged.eng_files > 0, '[R-05] 清測試：廠商、報修、事件、檔案', pr);
  ok(sb.engFileCanRead_(A, firstRepairFile).ok === false, '[R-22] 報修被清測試後連管也讀不到照片');
  ok(P('engRepairGet', { id: R1 }, 'admin').error === 'not_found' && P('engVendorGet', { id: V1 }, 'admin').error === 'not_found', '[R-05] 被清的單與廠商：Get → not_found');
  ok(P('engExtGoLive', { feature: 'repair', confirm: '開始正式使用' }, 'admin').ok, '[R-06] 清乾淨 → 開始正式使用');
  // 工（非管）現在進得去
  const E = (a, p) => P(a, p, 'eng1');
  const v = ID('EW'), rr = ID('ER');
  const sv = E('engVendorSave', { id: v, name: '示範電機行', phone: '0900-000-004', skills: ['s01'] });
  ok(sv.ok && stRow('eng_vendors', v).test === false, '[R-04] 正式後新建的廠商 test＝FALSE（就算第一批 live 早已是 TRUE）', sv);
  const ph = up('eng1', 'photo');
  const cr = E('engRepairCreate', base({ id: rr, photos: [ph] }));
  ok(cr.ok && stRow('eng_repairs', rr).test === false && cr.data.stations[0].by === '示範工程師甲', '[R-04] 正式後新建的報修 test＝FALSE、操作人是示範工程師甲', cr);
  ok(sb.engFileCanRead_(w.T('eng1'), ph).ok === true && sb.engFileCanRead_(w.T('eng2'), ph).ok === true && ['ops', 'fin', 'both', 'plain'].every((x) => sb.engFileCanRead_(w.T(x), ph).error === 'forbidden'), '[R-22] 工讀得到報修照片；營、財、營＋財、沒碼 forbidden');
  ok(E('engRepairGet', { id: rr }).ok && P('engRepairNote', { id: ID('EN'), repair_id: rr, text: '示範：同事補充' }, 'eng2').ok, '[正式] 同部門同事（乙）可看、可補紀錄');
  const s = E('engRepairStep', { id: rr, ver: 1, to: 'sent', vendor_id: v, on: D(22) });
  ok(s.ok && s.data.stations[1].by === '示範工程師甲' && stRow('eng_events', s.data.timeline[0].id).test === false, '[R-04] 換站事件 test＝FALSE、操作人記甲', s);
  const ph2 = up('eng2', 'photo');
  rej('[正式] 同事乙用同一個編號重送建單 → 不是原作者', () => P('engRepairCreate', base({ id: rr, photos: [ph2] }), 'eng2'), 'conflict');
  rej('[正式] 乙改單帶舊 ver', () => P('engRepairSave', { id: rr, ver: 1, title: 'x' }, 'eng2'), 'conflict');
  const s2 = P('engRepairStep', { id: rr, ver: s.data.ver, to: 'closed', on: D(24) }, 'eng2');
  ok(s2.ok && s2.data.stations[1].by === '示範工程師甲' && s2.data.stations[4].by === '示範工程師乙', '[五站] 不同人操作各站記各自的操作人', s2.data && s2.data.stations && s2.data.stations.map((x) => x.by));
  rej('[R-06] 上線後清測試', () => P('engExtPurge', { feature: 'repair', confirm: '清除測試資料' }, 'admin'), 'already_live');
}

// ════════════════════════════════════════════════════════════════════
// 10. 報修連到設備（第四批 EngEquip.gs 的 engEquipCheck_）：設備功能初始化後，同店可連；不同店、不存在、已報廢被擋（Q-11）
// 報修功能這時已正式使用，設備功能也先開始正式使用（兩邊都正式，所以連得上正式設備）：報修已正式而設備還在試用時，後端一律擋（測試設備不能被正式報修連結，見 eng-equip.mock.test.mjs 第 7 節）
// ════════════════════════════════════════════════════════════════════
{
  const sites = P('engExtMe', {}, 'admin').data.sites.filter((x) => x.kind === 'store');
  const other = sites.find((x) => x.site !== SITE).site;
  ok(P('engExtSetup', { feature: 'equip' }, 'admin').ok, '[設備] （前置）設備功能初始化（只建 eng_equip，eng_events 已在）');
  ok(P('engExtGoLive', { feature: 'equip', confirm: '開始正式使用' }, 'admin').ok, '[設備] 設備功能也先開始正式使用，之後建的設備 test＝FALSE');
  const mkEq = (site, name) => { const id = ID('EQ'); const r = P('engEquipSave', { id, site, cat: 'fire', name, cycle_months: 6, next_due: '2027-03-01' }, 'admin'); if (!r.ok) throw new Error(J(r)); return id; };
  const eqSame = mkEq(SITE, '示範滅火器'), eqOther = mkEq(other, '示範濾水器'), eqGone = mkEq(SITE, '示範舊冷氣');
  const ret = P('engEquipRetire', { id: eqGone, ver: 1, reason: '示範：報廢' }, 'admin');
  ok(ret.ok && ret.data.equip.state === 'retired', '[設備] （前置）一台報廢');
  const phs = [up('eng1', 'photo'), up('eng1', 'photo'), up('eng1', 'photo')];   // 先上傳好：rej 比對快照的那段不能有上傳
  const E = (o) => () => P('engRepairCreate', base(Object.assign({ id: ID('ER'), photos: [phs[0]] }, o)), 'eng1');
  rej('[Q-11] 連到別家店的設備', E({ equip_id: eqOther }), 'bad_request', 'equip_id');
  rej('[Q-11] 連到不存在的設備', E({ equip_id: ID('EQ') }), 'bad_request', 'equip_id');
  rej('[Q-11] 連到已報廢的設備', E({ equip_id: eqGone }), 'bad_request', 'equip_id');
  const okR = P('engRepairCreate', base({ id: ID('ER'), equip_id: eqSame, photos: [up('eng1', 'photo')] }), 'eng1');
  ok(okR.ok && okR.data.repair.equip && okR.data.repair.equip.id === eqSame && okR.data.repair.equip.name === '示範滅火器', '[Q-11] 連到同店、使用中的設備 → 成功，報修單帶出設備名稱', okR);
  const rid = okR.data.id;
  const sv = (p) => () => P('engRepairSave', Object.assign({ id: rid, ver: stRow('eng_repairs', rid).ver }, p), 'eng1');
  rej('[Q-11] Save 改連到別家店的設備', sv({ equip_id: eqOther }), 'bad_request', 'equip_id');
  rej('[Q-11] Save 改連到已報廢的設備', sv({ equip_id: eqGone }), 'bad_request', 'equip_id');
  ok(P('engRepairSave', { id: rid, ver: stRow('eng_repairs', rid).ver, equip_id: '' }, 'eng1').ok, '[Q-11] Save 把設備拿掉（空字串）→ 成功');
  ok(P('engRepairSave', { id: rid, ver: stRow('eng_repairs', rid).ver, equip_id: eqSame }, 'eng1').ok, '[Q-11] Save 再連回同店設備 → 成功');
  rej('[Q-11] Save 改店（待處理）但設備是原店的 → 設備不屬於新店', sv({ site: other }), 'bad_request', 'equip_id');
  // 設備之後報廢：已連的舊報修單照樣顯示（不重驗），只是不能再被新的連結
  ok(P('engEquipRetire', { id: eqSame, ver: stRow('eng_equip', eqSame).ver, reason: '示範：報廢' }, 'admin').ok, '[設備] （前置）把已連報修的設備報廢');
  const g = P('engRepairGet', { id: rid }, 'eng1').data;
  ok(g.repair.equip && g.repair.equip.id === eqSame && g.repair.equip.name === '示範滅火器', '[Q-11] 設備報廢後，舊報修單照樣顯示設備名稱', g.repair.equip);
  ok(P('engRepairSave', { id: rid, ver: stRow('eng_repairs', rid).ver, title: '示範改標題' }, 'eng1').ok, '[Q-11] 設備報廢後，舊報修單改別的欄位不受影響（沒動 equip_id 就不重驗）');
}

console.log('\n通過 ' + passed + ' / 失敗 ' + failed + '（共 ' + (passed + failed) + '）');
process.exit(failed ? 1 : 0);
