// node test/eng-equip.mock.test.mjs —— 工程部門第四批：設備與保養後端（EngEquip.gs；docs/eng/spec-batch2.md 3.5、4.5、4.6、5.5、9.3 Q-01～Q-13）
// 每個被拒的情境都比對 eng_* 全部分頁（含檔案索引、操作紀錄）前後相同；會上傳檔案的動作都在 rej 之外先做好。
// 涵蓋：試用期與 test 標記、新增／修改／報廢／恢復、保養登錄（下次保養日、補登、override、作廢最新一筆）、冪等與 ver 衝突、
// 報修連設備四種情況、設備頁的報修紀錄與容錯（廠商、報修單被清、報修功能沒初始化）、首頁提醒、清測試資料只動設備自己的表與保養事件、開始正式使用。
// ⚠ dzy 是公開 repo：全部假資料（新竹光復、示範工程師甲、示範水電行、示範滅火器）。
'use strict';

import fs from 'node:fs';
import crypto from 'node:crypto';
import { buildWorld, DEMO_PLANS } from './eng-world.mjs';

let passed = 0, failed = 0;
const J = (x) => JSON.stringify(x);
function ok(cond, label, extra) {
  if (cond) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + J(extra).slice(0, 1800) : '')); }
}
const eq = (got, want, label) => ok(J(got) === J(want), label, { got, want });

/** 一個測試世界的工具組（P 打 action、snap 全表快照、up 上傳假檔、rej 被拒情境） */
function env(w, tag) {
  const sb = w.sb, A = w.admin;
  const tok = (who) => (who === 'admin' ? A : who === 'anon' ? '' : w.T(who));
  const E = {
    w, sb, A, tok,
    P: (a, p, who) => w.post(a, p || {}, tok(who || 'admin')),
    rows: (n) => (w.app.sheets[n] ? w.app.sheets[n]._rows() : null),
    ALL: () => Object.keys(w.app.sheets).filter((n) => /^eng_/.test(n)).sort(),
    stRow: (table, id) => sb.engStore_().all(table).find((o) => o.id === id),
    actorOf: (who) => (who === 'admin' ? sb.engEnter_(A, 'edit').actor : w.people[who].emp)
  };
  E.snap = () => J(E.ALL().map((n) => [n, E.rows(n)]));
  let fseq = 0, idn = 0;
  E.up = (who, kind) => {
    kind = kind || 'photo'; fseq++;
    const hex = crypto.createHash('sha256').update('b4a' + tag + fseq).digest('hex');
    const mime = kind === 'photo' ? 'image/jpeg' : kind === 'video' ? 'video/mp4' : 'application/pdf';
    const r = sb.engFileRegister_(E.actorOf(who), { kind, mime, bytes: 1000 + fseq, sha256: hex, name: 'x' });
    if (!r.ok) throw new Error('register ' + J(r));
    const c = sb.engFileCommit_(r.id, { bytes: 1000 + fseq, sha256: hex });
    if (!c.ok) throw new Error('commit ' + J(c));
    return r.id;
  };
  E.ID = (pre) => { idn++; return pre + '-MJB4' + tag + String(idn).padStart(2, '0') + '-' + String(idn).padStart(4, '0'); };
  E.rej = (label, fn, error, field) => {
    const s0 = E.snap();
    const r = fn();
    ok(r && r.ok === false && r.error === error && (field === undefined || r.field === field), label + ' → ' + error + (field ? '（field ' + field + '）' : ''), r);
    ok(E.snap() === s0, label + '：全表快照前後相同');
    return r;
  };
  return E;
}
const D = (n) => '2026-12-' + String(n).padStart(2, '0');   // 假時鐘今天＝2026-12-24

// ════════════════════════════════════════════════════════════════════
// 0. 登記與閘門：6 支 handler 第一段都過 engExtEnter_(token,'equip')；Code.gs 與 dryrun.js 的登記
// ════════════════════════════════════════════════════════════════════
const NEW6 = ['engEquipList', 'engEquipGet', 'engEquipSave', 'engEquipRetire', 'engMaintAdd', 'engMaintVoid'];
{
  const src = fs.readFileSync(new URL('../apps-script/platform/EngEquip.gs', import.meta.url), 'utf8');
  const all = [...src.matchAll(/function (handleEng\w+)\(/g)].map((m) => m[1]);
  const gated = [...src.matchAll(/function (handleEng\w+)\(token[^)]*\) \{\n  var c = engExtEnter_\(token, 'equip'\);\n  if \(!c\.ok\) return c;/g)].map((m) => m[1]);
  eq(all.length, 6, '[閘門] EngEquip.gs 共 6 支 handler');
  eq(gated.slice().sort(), all.slice().sort(), '[閘門] 6 支的第一段都是 engExtEnter_(token,\'equip\')＋失敗就回');
  const code = fs.readFileSync(new URL('../apps-script/platform/Code.gs', import.meta.url), 'utf8');
  const sb = buildWorld().sb;
  const allowed = Array.from(sb.CODE_ALLOWED_ACTIONS);
  ok(NEW6.every((a) => allowed.indexOf(a) !== -1 && new RegExp("case '" + a + "': return typeof handle[A-Za-z]+_ === 'function'").test(code)), '[登記] 6 支都在 CODE_ALLOWED_ACTIONS 與 switch（typeof 保護）');
  ok(all.every((n) => code.indexOf('typeof ' + n + ' === ') !== -1), '[登記] 6 支 handler 名稱與 Code.gs 登記的一致');
  const mut = code.slice(code.indexOf('var MUTATING_ACTIONS'), code.indexOf('if (MUTATING_ACTIONS[action])'));
  ok(!/engEquip|engMaint/.test(mut), '[登記] 不列 MUTATING_ACTIONS（engWithLock_ 自己上鎖）');
  ok(!/'eng[A-Za-z]*_'/.test(code), '[登記] engEquipCheck_、engEquipAlerts_ 等底線函式不在 Code.gs 白名單', code.match(/'eng[A-Za-z]*_'/g));
  ok(/engEquipCheck_/.test(code) === true && !/^\s*'engEquipCheck_'/m.test(code), '[登記] （說明）Code.gs 只在註解提到底線函式');
}
{
  const { READ_ACTIONS } = await import('../platform/dryrun.js');
  ok(['engEquipList', 'engEquipGet'].every((a) => READ_ACTIONS.platform.includes(a)) && ['engEquipSave', 'engEquipRetire', 'engMaintAdd', 'engMaintVoid'].every((a) => !READ_ACTIONS.platform.includes(a)), '[登記] dryrun.js READ_ACTIONS 只放 2 支讀取，4 支寫入不在（試跑會攔）');
}

// ════════════════════════════════════════════════════════════════════
// 主世界：第一批＋repair＋equip 都初始化；兩個功能都在試用
// ════════════════════════════════════════════════════════════════════
const X = env(buildWorld(), 'A');
const { w, sb, P, rows, stRow, snap, ID, up, rej } = X;
const SITE = 'U:mala-gf';
const FIRST15 = Array.from(sb.ENG_SHEET_ORDER);
ok(P('engSetup', {}, 'admin').ok && P('engExtSetup', { feature: 'repair' }, 'admin').ok, '[前置] 第一批與 repair 功能初始化');
const sitesAll = P('engExtMe', {}, 'admin').data.sites.filter((x) => x.kind === 'store');
const OTHER = sitesAll.find((x) => x.site !== SITE).site;
const V1 = ID('EW'), V2 = ID('EW');
ok(P('engVendorSave', { id: V1, name: '示範水電行', phone: '0900-000-002', skills: ['s01'] }).ok && P('engVendorSave', { id: V2, name: '示範冷凍行', skills: ['s03'] }).ok, '[前置] 建兩家廠商（V2 稍後停用）');
ok(P('engVendorOff', { id: V2, ver: 1, off: true }).ok, '[前置] 停用 V2');

// ════════════════════════════════════════════════════════════════════
// 1. 還沒初始化、試用期（Q-01～Q-04）
// ════════════════════════════════════════════════════════════════════
{
  const s0 = snap();
  const ni = NEW6.map((a) => [a, P(a, {}, 'admin')]).filter(([, r]) => !(r.ok === false && r.error === 'not_inited'));
  ok(ni.length === 0 && snap() === s0, '[未初始化] 管打 6 支 → 全部 not_inited，沒寫任何東西', ni);
  ok(P('engExtAlerts', {}, 'admin').ok && P('engExtAlerts', {}, 'admin').data.equip === undefined, '[未初始化] engExtAlerts 沒有 equip 一塊、也不拋錯');
  ok(sb.engEquipAlerts_({ today: D(24), isAdmin: true }, sb.engStore_()).badge === 0 && sb.engEquipCheck_(sb.engStore_(), ID('EQ'), SITE) === false, '[未初始化] engEquipAlerts_ 直接呼叫回空的一塊；engEquipCheck_ 回 false（不拋錯）');
  ok(P('engExtSetup', { feature: 'equip' }, 'admin').ok, '[前置] equip 功能初始化');
  const ne = NEW6.map((a) => [a, P(a, {}, 'eng1')]).filter(([, r]) => !(r.ok === false && r.error === 'not_open'));
  ok(ne.length === 0, '[Q-01] 試用期：工（非管）打 6 支 → 全部 not_open', ne);
}
const EQ_A = ID('EQ'), EQ_B = ID('EQ'), EQ_C = ID('EQ');
const phA = up('admin', 'photo');
const baseEq = (o) => Object.assign({ id: ID('EQ'), site: SITE, cat: 'fire', name: '示範滅火器', brand_model: '示範型號X', installed_on: '2026-01-10', cycle_months: 6, next_due: '2027-01-15', vendor_id: V1, photos: [phA], note: '示範備註' }, o);
{
  const r = P('engEquipSave', baseEq({ id: EQ_A }));
  ok(r.ok && r.data.id === EQ_A && r.data.ver === 1, '[Save] 新增設備 → ok、ver 1', r);
  eq(Object.keys(r.data).sort(), ['equip', 'id', 'maints', 'repairN365', 'repairs', 'ver'], '[Save] 回傳＝Get 的整包（equip、maints、repairs、repairN365）＋id、ver');
  const e = r.data.equip;
  ok(e.id === EQ_A && e.store === '新竹光復' && e.cat === 'fire' && e.catName === '消防設備' && e.name === '示範滅火器' && e.brandModel === '示範型號X' && e.installedOn === '2026-01-10' && e.cycleMonths === 6 && e.nextDue === '2027-01-15' && e.lastMaintOn === '' && e.vendor.name === '示範水電行' && e.state === 'active' && e.stateName === '使用中' && e.note === '示範備註', '[Save] equip 欄位：店名、類別名、廠牌型號、週期、下次保養日、廠商名、狀態', e);
  ok(e.photos.length === 1 && e.photos[0].id === phA && e.photos[0].kind === 'photo' && sb.engFilesGet_(phA).bound_type === 'equip' && sb.engFilesGet_(phA).bound_id === EQ_A && sb.engFilesGet_(phA).state === 'bound', '[Save] 照片綁成 equip', e.photos);
  ok(e.left === 22 && e.dueLevel === 'ok', '[Save] left＝22 天、dueLevel＝ok（超過提醒天數 14）', e);
  ok(stRow('eng_equip', EQ_A).test === true && stRow('eng_equip', EQ_A).created_by === X.actorOf('admin'), '[Q-04] 試用期新增的設備 test＝TRUE、記操作人');
  const lg = sb.engStore_().all('eng_log').filter((l) => l.target_id === EQ_A).map((l) => l.action);
  ok(lg.indexOf('engEquipSave') !== -1, '[Save] eng_log 有紀錄', lg);
  const n0 = rows('eng_equip').length;
  const dup = P('engEquipSave', baseEq({ id: EQ_A, photos: [] }));
  ok(dup.ok && dup.data.dup === true && rows('eng_equip').length === n0 && dup.data.equip.photos.length === 1, '[冪等] 同編號重送 → dup:true，不多一筆、不動內容');
  ok(P('engEquipSave', { id: EQ_B, site: SITE, cat: 'water', name: '示範濾水器' }).ok && stRow('eng_equip', EQ_B).cycle_months === null && stRow('eng_equip', EQ_B).next_due === '', '[Save] 最少欄位（店、類別、品項）；不定期＝週期與下次保養日都空');
  ok(P('engEquipSave', baseEq({ id: EQ_C, site: OTHER, name: '示範排煙機', cat: 'water', cycle_months: null, next_due: '2027-05-01', vendor_id: '', photos: [] })).ok && stRow('eng_equip', EQ_C).next_due === '2027-05-01', '[Save] 沒週期但有填下次保養日：存得下來（只是不提醒）');
}
// ---- 擋點：每一個都比對全表快照 ----
{
  const S = (o) => () => P('engEquipSave', baseEq(Object.assign({ photos: [] }, o)));
  const phOther = up('eng1', 'photo'), phVid = up('admin', 'video'), ph12 = Array.from({ length: 13 }, (_, i) => 'E0000000000' + String(i).padStart(2, '0'));
  rej('[Save] 編號格式錯', S({ id: 'EQ-1' }), 'bad_request', 'id');
  rej('[Save] 品項空', S({ name: '  ' }), 'bad_request', 'name');
  rej('[Save] 品項 41 字', S({ name: '字'.repeat(41) }), 'bad_request', 'name');
  rej('[Save] 類別空', S({ cat: '' }), 'bad_request', 'cat');
  rej('[Save] 類別不存在', S({ cat: 'nope' }), 'bad_request', 'cat');
  rej('[Save] 廠牌型號 61 字', S({ brand_model: '字'.repeat(61) }), 'bad_request', 'brand_model');
  rej('[Save] 備註 501 字', S({ note: '字'.repeat(501) }), 'bad_request', 'note');
  rej('[Save] 裝設日晚於今天', S({ installed_on: D(25) }), 'bad_date', 'installed_on');
  rej('[Save] 裝設日格式錯', S({ installed_on: '2026/01/10' }), 'bad_date', 'installed_on');
  [[0, '0'], [-1, '負數'], [1.5, '小數'], [61, '61'], ['6', '字串']].forEach(([v, n]) => rej('[Save] 保養週期 ' + n, S({ cycle_months: v }), 'bad_request', 'cycle_months'));
  rej('[Q-08] 有週期沒填下次保養日', S({ next_due: '' }), 'bad_request', 'next_due');
  rej('[Q-08] 有週期、下次保養日 null', S({ next_due: null }), 'bad_request', 'next_due');
  rej('[Save] 下次保養日格式錯', S({ next_due: '2027-02-30' }), 'bad_date', 'next_due');
  rej('[Save] 店不合法', S({ site: 'U:nope' }), 'bad_request', 'site');
  rej('[Save] 店空', S({ site: '' }), 'bad_request', 'site');
  rej('[Save] 不存在的新店專案', S({ site: 'P:EP-NOPE00-0000' }), 'bad_request', 'site');
  rej('[Save] 廠商不存在', S({ vendor_id: ID('EW') }), 'bad_request', 'vendor_id');
  rej('[Save] 廠商已停用', S({ vendor_id: V2 }), 'vendor_off', 'vendor_id');
  rej('[Save] 照片是別人上傳的', S({ photos: [phOther] }), 'file_invalid', 'photos');
  rej('[Save] 照片是影片', S({ photos: [phVid] }), 'file_invalid', 'photos');
  rej('[Save] 照片不存在', S({ photos: ['EZZZZZZZZZZZZ'] }), 'file_invalid', 'photos');
  rej('[Save] 照片超過 12 張', S({ photos: ph12 }), 'bad_request', 'photos');
  rej('[Save] photos 不是陣列', S({ photos: 'abc' }), 'bad_request', 'photos');
  ok(sb.engFilesGet_(phOther).state === 'uploaded' && sb.engFilesGet_(phVid).state === 'uploaded', '[Save] 被拒時照片沒被綁走（還是 uploaded）');
  rej('[Save] 改不存在的設備（帶 ver）', () => P('engEquipSave', { id: ID('EQ'), ver: 1, name: 'x' }), 'not_found');
}

// ════════════════════════════════════════════════════════════════════
// 2. 修改、冪等、ver 衝突
// ════════════════════════════════════════════════════════════════════
{
  const ver = () => stRow('eng_equip', EQ_A).ver;
  const phNew = up('admin', 'photo');
  const u = P('engEquipSave', { id: EQ_A, ver: 1, req_id: 'rq-eq1', name: '示範滅火器（乙型）', note: '', photos: [phA, phNew] });
  ok(u.ok && u.data.ver === 2 && u.data.equip.name === '示範滅火器（乙型）' && u.data.equip.note === '' && u.data.equip.photos.length === 2 && u.data.equip.cycleMonths === 6 && u.data.equip.nextDue === '2027-01-15' && u.data.equip.brandModel === '示範型號X', '[Save] 改資料：只送要改的欄位，其餘保留；原本的照片保留、新照片加入', u);
  ok(sb.engFilesGet_(phNew).bound_type === 'equip' && sb.engFilesGet_(phNew).bound_id === EQ_A, '[Save] 新照片綁成 equip');
  const rp = P('engEquipSave', { id: EQ_A, ver: 1, req_id: 'rq-eq1', name: '示範滅火器（乙型）' });
  ok(rp.ok && rp.data.dup === true && rp.data.ver === 2, '[冪等] 同 req_id 重送（ver 已過期）→ 回現況 dup:true');
  const cf = rej('[Save] 用舊 ver 改', () => P('engEquipSave', { id: EQ_A, ver: 1, name: '別人改的' }), 'conflict');
  ok(cf.current && cf.current.equip && cf.current.equip.ver === 2 && Array.isArray(cf.current.maints), '[ver] conflict 附最新的整包資料 current', cf);
  {
    const s0 = snap(), r0 = P('engEquipSave', baseEq({ id: EQ_A, name: '硬改' }));   // 沒帶 ver、同一個人、編號已存在＝新增的重送：回現況 dup:true，不動內容
    ok(r0.ok && r0.data.dup === true && r0.data.equip.name === '示範滅火器（乙型）' && snap() === s0, '[冪等] 沒帶 ver、同一個人用已存在的編號再送新增 → 當成重送（dup:true），不會硬改內容');
  }
  // 拿掉一張照片、換類別、換廠商
  const u2 = P('engEquipSave', { id: EQ_A, ver: ver(), photos: [phNew], cat: 'water', vendor_id: '' });
  ok(u2.ok && u2.data.equip.photos.length === 1 && u2.data.equip.photos[0].id === phNew && u2.data.equip.cat === 'water' && u2.data.equip.vendor === null, '[Save] 可拿掉照片、換類別、清掉負責廠商', u2);
  ok(P('engEquipSave', { id: EQ_A, ver: ver(), cat: 'fire', vendor_id: V1, photos: [phNew] }).ok, '[Save] 換回消防、再挑廠商');
  // 週期清掉＝不定期；再設回要有下次保養日
  const u3 = P('engEquipSave', { id: EQ_A, ver: ver(), cycle_months: null });
  ok(u3.ok && u3.data.equip.cycleMonths === null && u3.data.equip.nextDue === '2027-01-15' && u3.data.equip.dueLevel === 'none' && u3.data.equip.left === null, '[Save] 週期改空＝不定期：不再算到期（dueLevel none），next_due 還留著', u3);
  ok(P('engEquipSave', { id: EQ_A, ver: ver(), cycle_months: 6 }).ok, '[Save] 週期再設回 6（next_due 還在）');
  ok(P('engEquipSave', { id: EQ_A, ver: ver(), name: '示範滅火器' }).ok, '[Save] 改回原名（後面的算例用）');
  // 店：同店（含 P: 對應後）不算換店；換成別家店（沒有報修）可以
  const rs = P('engEquipSave', { id: EQ_C, ver: stRow('eng_equip', EQ_C).ver, site: SITE });
  ok(rs.ok && rs.data.equip.site === SITE && rs.data.equip.store === '新竹光復', '[Save] 沒有報修紀錄的設備可以換店', rs);
  ok(P('engEquipSave', { id: EQ_C, ver: stRow('eng_equip', EQ_C).ver, site: OTHER }).ok, '[Save] 換回去');
  // 負責廠商後來被停用：沒換廠商的修改不被擋；要挑它（或新設備挑它）才擋
  const V3 = ID('EW'), EQ_V3 = ID('EQ');
  ok(P('engVendorSave', { id: V3, name: '示範電機行', skills: [] }).ok && P('engEquipSave', baseEq({ id: EQ_V3, name: '示範配電盤', vendor_id: V3, photos: [] })).ok, '[前置] 建廠商 V3 與掛它負責的設備');
  ok(P('engVendorOff', { id: V3, ver: 1, off: true }).ok, '[前置] 停用 V3');
  ok(P('engEquipSave', { id: EQ_V3, ver: stRow('eng_equip', EQ_V3).ver, note: '示範：廠商停用後改備註' }).ok && P('engEquipGet', { id: EQ_V3 }).data.equip.vendor.id === V3, '[Save] 負責廠商後來停用：沒換廠商的修改照常（廠商欄保留）');
  rej('[Save] 把別台設備改掛已停用的廠商', () => P('engEquipSave', { id: EQ_A, ver: stRow('eng_equip', EQ_A).ver, vendor_id: V3 }), 'vendor_off', 'vendor_id');
  ok(P('engMaintAdd', { id: ID('EN'), equip_id: EQ_V3, on: D(1) }).ok, '[保養] 沒指定廠商時，不看負責廠商有沒有停用');
}

// ════════════════════════════════════════════════════════════════════
// 3. 停用（報廢）與恢復（Q-10 的狀態部分）
// ════════════════════════════════════════════════════════════════════
const EQ_R = ID('EQ');
{
  ok(P('engEquipSave', baseEq({ id: EQ_R, name: '示範舊冷氣', photos: [], vendor_id: '' })).ok, '[前置] 建一台準備報廢的');
  const ver = () => stRow('eng_equip', EQ_R).ver;
  const R = (o) => () => P('engEquipRetire', Object.assign({ id: EQ_R, ver: ver() }, o));
  rej('[報廢] 沒寫原因', R({}), 'reason_required', 'reason');
  rej('[報廢] 原因全空白', R({ reason: '   ' }), 'reason_required', 'reason');
  rej('[報廢] 原因 201 字', R({ reason: '字'.repeat(201) }), 'bad_request', 'reason');
  rej('[報廢] back 不是布林', R({ reason: '示範', back: 'yes' }), 'bad_request', 'back');
  rej('[報廢] 恢復使用一台沒報廢的', R({ back: true }), 'bad_state');
  rej('[報廢] 用舊 ver', () => P('engEquipRetire', { id: EQ_R, ver: 99, reason: '示範' }), 'conflict');
  rej('[報廢] 不存在', () => P('engEquipRetire', { id: ID('EQ'), ver: 1, reason: '示範' }), 'not_found');
  const rt = P('engEquipRetire', { id: EQ_R, ver: ver(), req_id: 'rq-rt', reason: '示範：換新機' });
  ok(rt.ok && rt.data.equip.state === 'retired' && rt.data.equip.stateName === '已報廢' && rt.data.equip.retireReason === '示範：換新機' && rt.data.equip.dueLevel === 'none' && rt.data.equip.left === null, '[報廢] active → retired：記原因、不再算到期', rt);
  ok(P('engEquipRetire', { id: EQ_R, ver: 1, req_id: 'rq-rt', reason: '示範：換新機' }).data.dup === true, '[冪等] 報廢同 req_id 重送 → dup:true');
  rej('[報廢] 再報廢', R({ reason: '再一次' }), 'bad_state');
  rej('[報廢] 報廢的設備不能再修改', () => P('engEquipSave', { id: EQ_R, ver: ver(), name: '改名' }), 'bad_state');
  rej('[報廢] 報廢的設備不能再加保養', () => P('engMaintAdd', { id: ID('EN'), equip_id: EQ_R, on: D(20) }), 'bad_state');
  const g = P('engEquipGet', { id: EQ_R });
  ok(g.ok && g.data.equip.state === 'retired', '[Q-10] 報廢的設備 Get 照樣讀得到（歷史）');
  const bk = P('engEquipRetire', { id: EQ_R, ver: ver(), back: true });
  ok(bk.ok && bk.data.equip.state === 'active' && bk.data.equip.retireReason === '' && bk.data.equip.dueLevel !== 'none', '[報廢] 恢復使用：回 active、原因清空、又算到期', bk);
  rej('[報廢] 恢復使用一台已恢復的', R({ back: true }), 'bad_state');
  ok(P('engEquipRetire', { id: EQ_R, ver: ver(), reason: '示範：最後報廢' }).ok, '[前置] 再報廢（之後測連結與提醒）');
  // 作廢（建錯）狀態沒有 action 會產生；直接改試算表模擬，確認各支都擋
  const EQ_V = ID('EQ');
  ok(P('engEquipSave', baseEq({ id: EQ_V, name: '示範建錯的', photos: [], vendor_id: '' })).ok, '[前置] 建一台再用試算表改成 void');
  const stv = sb.engStore_(), rv = stv.find('eng_equip', EQ_V); rv.state = 'void'; rv.void_reason = '示範建錯'; stv.save('eng_equip', rv);
  rej('[void] 作廢的設備不能修改', () => P('engEquipSave', { id: EQ_V, ver: stRow('eng_equip', EQ_V).ver, name: 'x' }), 'bad_state');
  rej('[void] 作廢的設備不能報廢', () => P('engEquipRetire', { id: EQ_V, ver: stRow('eng_equip', EQ_V).ver, reason: 'x' }), 'bad_state');
  rej('[void] 作廢的設備不能恢復使用', () => P('engEquipRetire', { id: EQ_V, ver: stRow('eng_equip', EQ_V).ver, back: true }), 'bad_state');
  rej('[void] 作廢的設備不能加保養', () => P('engMaintAdd', { id: ID('EN'), equip_id: EQ_V, on: D(20) }), 'bad_state');
  ok(P('engEquipGet', { id: EQ_V }).data.equip.stateName === '已作廢', '[void] Get 照樣讀得到');
  ok(sb.engEquipCheck_(sb.engStore_(), EQ_V, SITE) === false, '[void] 不能被新報修連結');
}

// ════════════════════════════════════════════════════════════════════
// 4. 保養登錄與作廢（Q-09、N1～N8 的端到端）
// ════════════════════════════════════════════════════════════════════
const M1 = ID('EN'), M2 = ID('EN'), M3 = ID('EN');
{
  const verA = () => stRow('eng_equip', EQ_A).ver;
  const A0 = () => stRow('eng_equip', EQ_A);
  const phM = up('admin', 'photo'), phM2 = up('eng1', 'photo');
  const M = (o) => () => P('engMaintAdd', Object.assign({ id: ID('EN'), equip_id: EQ_A, on: D(20) }, o));
  rej('[保養] 編號格式錯', M({ id: 'EN-1' }), 'bad_request', 'id');
  rej('[保養] 設備編號格式錯', M({ equip_id: 'x' }), 'bad_request', 'equip_id');
  rej('[保養] 設備不存在', M({ equip_id: ID('EQ') }), 'not_found');
  rej('[保養] 保養日晚於今天', M({ on: D(25) }), 'bad_date', 'on');
  rej('[保養] 保養日格式錯', M({ on: '12/20' }), 'bad_date', 'on');
  rej('[保養] 沒給保養日', M({ on: undefined }), 'bad_date', 'on');
  rej('[保養] 內容 501 字', M({ note: '字'.repeat(501) }), 'bad_request', 'note');
  rej('[保養] 廠商不存在', M({ vendor_id: ID('EW') }), 'bad_request', 'vendor_id');
  rej('[保養] 廠商已停用', M({ vendor_id: V2 }), 'vendor_off', 'vendor_id');
  rej('[N7] 指定的下次保養日等於保養日', M({ next_due: D(20) }), 'bad_date', 'next_due');
  rej('[N7] 指定的下次保養日早於保養日', M({ next_due: D(19) }), 'bad_date', 'next_due');
  rej('[保養] 指定的下次保養日格式錯', M({ next_due: '2027-02-30' }), 'bad_date', 'next_due');
  rej('[保養] 照片是別人上傳的', M({ photos: [phM2] }), 'file_invalid', 'photos');
  rej('[保養] 照片超過 12 張', M({ photos: Array.from({ length: 13 }, (_, i) => 'E0000000000' + String(i).padStart(2, '0')) }), 'bad_request', 'photos');
  rej('[保養] photos 不是陣列', M({ photos: 'abc' }), 'bad_request', 'photos');
  ok(sb.engFilesGet_(phM2).state === 'uploaded', '[保養] 被拒時照片沒被綁走');
  // M1：保養日 12/20，週期 6 → 下次 2027-06-20（M4：以實際保養日為基準）
  const v0 = verA();
  const a1 = P('engMaintAdd', { id: M1, equip_id: EQ_A, on: D(20), vendor_id: V1, note: '示範：檢查壓力、更換封條', photos: [phM], req_id: 'rq-m1' });
  ok(a1.ok && a1.data.id === M1 && a1.data.ver === 1 && a1.data.maint.id === M1 && a1.data.maint.on === D(20) && a1.data.maint.text === '示範：檢查壓力、更換封條' && a1.data.maint.vendor.name === '示範水電行' && a1.data.maint.files.length === 1, '[Q-09] 登錄保養：回 maint（日期、內容、廠商名、照片）', a1);
  ok(a1.data.equip.nextDue === '2027-06-20' && a1.data.equip.lastMaintOn === D(20) && a1.data.equip.ver === v0 + 1 && a1.data.maints.length === 1 && a1.data.maints[0].latest === true, '[Q-09] 下次保養日＝保養日＋週期（2027-06-20）、last_maint_on 更新、設備 ver＋1、回整包', a1.data.equip);
  const e1 = stRow('eng_events', M1);
  ok(e1.type === 'maint' && e1.parent_id === EQ_A && e1.next_before === '2027-01-15' && e1.next_after === '2027-06-20' && e1.test === true && e1.vendor_id === V1 && e1.created_by === X.actorOf('admin') && e1.state === 'active', '[Q-09] 事件：type maint、記保養前後的下次保養日、test＝TRUE、廠商、操作人', e1);
  ok(sb.engFilesGet_(phM).bound_type === 'maint' && sb.engFilesGet_(phM).bound_id === M1, '[保養] 照片綁成 maint');
  ok(sb.engFileCanRead_(X.A, phM).ok === true && sb.engFileCanRead_(w.T('ops'), phM).error === 'forbidden' && sb.engFileCanRead_(w.T('fin'), phM).error === 'forbidden', '[保養] 管讀得到保養照片；營、財 forbidden');
  const nEv = rows('eng_events').length;
  const dp = P('engMaintAdd', { id: M1, equip_id: EQ_A, on: D(20) });
  ok(dp.ok && dp.data.dup === true && dp.data.id === M1 && rows('eng_events').length === nEv && A0().next_due === '2027-06-20', '[冪等] 同編號重送 → dup:true，不多一筆、next_due 不重算', dp);
  rej('[冪等] 同編號但連到別台設備', () => P('engMaintAdd', { id: M1, equip_id: EQ_B, on: D(20) }), 'conflict');
  // M2：指定下次保養日（override 優先）
  const a2 = P('engMaintAdd', { id: M2, equip_id: EQ_A, on: D(22), next_due: '2027-01-31', note: '示範：臨時檢查' });
  ok(a2.ok && a2.data.equip.nextDue === '2027-01-31' && a2.data.equip.lastMaintOn === D(22) && a2.data.maints[0].id === M2 && a2.data.maints[0].latest === true && a2.data.maints[1].latest === false, '[N7] 自己指定下次保養日（覆寫優先於週期）；最新一筆是 M2', a2.data.equip);
  ok(stRow('eng_events', M2).next_before === '2027-06-20' && stRow('eng_events', M2).next_after === '2027-01-31', '[N7] 事件記 before 2027-06-20、after 2027-01-31');
  // M3：補登較早的保養（N8）：只記歷史
  const v2 = verA(), s0 = snap();
  const a3 = P('engMaintAdd', { id: M3, equip_id: EQ_A, on: '2026-11-01', note: '示範：補登去年的紀錄' });
  ok(a3.ok && a3.data.equip.nextDue === '2027-01-31' && a3.data.equip.lastMaintOn === D(22) && a3.data.equip.ver === v2 && a3.data.maints.length === 3 && a3.data.maints[0].id === M2 && a3.data.maints[2].id === M3, '[N8] 補登較早的保養：next_due、last_maint_on、設備 ver 都不動；歷史多一筆，排在最後', a3.data.equip);
  ok(snap() !== s0 && stRow('eng_events', M3).next_before === '2027-01-31' && stRow('eng_events', M3).next_after === '2027-01-31', '[N8] 事件 before＝after（沒改過）');
  rej('[N8] 補登較早的保養不能指定下次保養日', M({ on: '2026-10-01', next_due: '2027-12-31' }), 'bad_request', 'next_due');
  // 月底（N1 端到端）：另一台設備、第一次保養日 2026-08-31、週期 6 → 2027-02-28
  const EQ_N1 = ID('EQ');
  ok(P('engEquipSave', baseEq({ id: EQ_N1, name: '示範月底設備', photos: [], vendor_id: '', next_due: '2026-12-31' })).ok, '[前置] 建月底示範設備');
  const n1 = P('engMaintAdd', { id: ID('EN'), equip_id: EQ_N1, on: '2026-08-31' });
  ok(n1.ok && n1.data.equip.nextDue === '2027-02-28', '[N1] 端到端：2026-08-31 保養、週期 6 → 2027-02-28', n1.data && n1.data.equip);
  const n2 = P('engMaintAdd', { id: ID('EN'), equip_id: EQ_N1, on: '2026-08-31', next_due: '2028-02-29' });
  ok(n2.ok && n2.data.equip.nextDue === '2028-02-29', '[N7] 同一天再登一筆（不算補登）指定 2028-02-29 → 照指定（閏日）');
  // 沒週期的設備：next_due 不變、last_maint_on 更新
  const bV = stRow('eng_equip', EQ_C).ver;
  const nb = P('engMaintAdd', { id: ID('EN'), equip_id: EQ_C, on: D(1), note: '示範：沒有週期的設備' });
  ok(nb.ok && nb.data.equip.nextDue === '2027-05-01' && nb.data.equip.lastMaintOn === D(1) && nb.data.equip.ver === bV + 1, '[Q-09] 沒週期的設備：登錄保養後 next_due 不變、last_maint_on 更新', nb.data && nb.data.equip);
  // ---- 作廢（只有最新一筆）----
  const V = (o) => () => P('engMaintVoid', Object.assign({ id: M2, ver: stRow('eng_events', M2).ver }, o));
  rej('[Q-09] 作廢較早的一筆（M1，最新是 M2）', () => P('engMaintVoid', { id: M1, ver: stRow('eng_events', M1).ver, reason: '示範' }), 'bad_state');
  rej('[Q-09] 作廢補登的較早一筆（M3）', () => P('engMaintVoid', { id: M3, ver: stRow('eng_events', M3).ver, reason: '示範' }), 'bad_state');
  rej('[作廢] 沒寫原因', V({}), 'reason_required', 'reason');
  rej('[作廢] 原因 201 字', V({ reason: '字'.repeat(201) }), 'bad_request', 'reason');
  rej('[作廢] 用舊 ver', () => P('engMaintVoid', { id: M2, ver: 99, reason: '示範' }), 'conflict');
  rej('[作廢] 不存在', () => P('engMaintVoid', { id: ID('EN'), ver: 1, reason: '示範' }), 'not_found');
  const repairEv = sb.engStore_().all('eng_events').find((e) => e.type !== 'maint');
  rej('[作廢] 拿別種事件的編號來作廢', () => P('engMaintVoid', { id: repairEv ? repairEv.id : ID('EN'), ver: 1, reason: '示範' }), 'not_found');
  const vv = P('engMaintVoid', { id: M2, ver: stRow('eng_events', M2).ver, req_id: 'rq-v2', reason: '示範：登錯日期' });
  ok(vv.ok && vv.data.id === M2 && vv.data.maint.state === 'void' && vv.data.maint.voidReason === '示範：登錯日期' && vv.data.equip.nextDue === '2027-06-20' && vv.data.equip.lastMaintOn === D(20), '[Q-09] 作廢最新一筆（M2）：next_due＝剩下最新一筆 M1（12/20）＋6 個月＝2027-06-20（4G 規則①）、last_maint_on 退回前一筆（12/20）', vv.data && vv.data.equip);
  ok(vv.data.maints.find((m) => m.id === M1).latest === true && vv.data.maints.find((m) => m.id === M2).latest === false, '[作廢] 作廢後 M1 變成最新一筆');
  ok(P('engMaintVoid', { id: M2, ver: 1, req_id: 'rq-v2', reason: '示範：登錯日期' }).data.dup === true, '[冪等] 作廢同 req_id 重送 → dup:true');
  rej('[作廢] 再作廢已作廢的', () => P('engMaintVoid', { id: M2, ver: stRow('eng_events', M2).ver, reason: '再一次' }), 'bad_state');
  ok(sb.engFileCanRead_(X.A, phM).ok === true, '[作廢] 作廢保養後，它的照片照樣讀得到（證據）');
  const vm1 = P('engMaintVoid', { id: M1, ver: stRow('eng_events', M1).ver, reason: '示範：重來' });
  // 4G 規則改變（取代「退回該筆的 next_before」）：還有其他有效保養且有週期 → 剩下最新一筆的保養日＋週期；沒有其他 → 退回 next_before；有週期的設備不會沒有下次保養日
  ok(vm1.ok && vm1.data.equip.nextDue === '2027-05-01' && vm1.data.equip.lastMaintOn === '2026-11-01', '[Q-09][4G] 再作廢 M1：剩下補登那筆（2026-11-01）→ next_due＝2026-11-01＋6 個月＝2027-05-01、last_maint_on 退回 2026-11-01', vm1.data && vm1.data.equip);
  const vm3 = P('engMaintVoid', { id: M3, ver: stRow('eng_events', M3).ver, reason: '示範：補登的也不要了' });
  // 開放前修正 F1 改：全部作廢完 → 退回「最早建立的那筆保養（M1，含已作廢）的 next_before」＝登任何保養之前的原始值 2027-01-15（原本是「該筆沒改過 next_due → 維持 2027-05-01」）
  ok(vm3.ok && vm3.data.equip.nextDue === '2027-01-15' && vm3.data.equip.lastMaintOn === '', '[Q-09][F1] 最後作廢補登那筆：已沒有有效保養 → 退回最早一筆保養的 next_before（登保養之前的原始值 2027-01-15）、last_maint_on 變空', vm3.data && vm3.data.equip);
  ok(vm3.data.maints.length === 3 && vm3.data.maints.every((m) => m.state === 'void'), '[作廢] 三筆都留在歷史（state void），不刪除');
  // 作廢之後可以再登
  const again = P('engMaintAdd', { id: ID('EN'), equip_id: EQ_A, on: D(21) });
  ok(again.ok && again.data.equip.nextDue === '2027-06-21', '[保養] 作廢後再登一筆 → 照 on＋週期重新算（2027-06-21）', again.data && again.data.equip);
  // eng_log
  const lg = sb.engStore_().all('eng_log').filter((l) => l.target_id === EQ_A).map((l) => l.action);
  ok(['engMaintAdd', 'engMaintVoid'].every((a) => lg.indexOf(a) !== -1), '[保養] eng_log 有登錄、作廢的紀錄', lg);
}

// ════════════════════════════════════════════════════════════════════
// 5. 報修連到設備（Q-11）：同店可、不同店擋、不存在擋、已報廢擋；新店專案對應門市後算同店
// ════════════════════════════════════════════════════════════════════
const pFree = 'EP-MJB4P1-0001', pLinked = 'EP-MJB4P2-0002';
const DEMO_BODY = (id, extra) => Object.assign({ id, store_name: '示範竹北店', brand: 'mala', kind: '加盟店', budget: 2800000, owner: { name: '示範加盟主甲', phone: '0900-000-001' }, plans: DEMO_PLANS.slice(), use_tpl: false }, extra || {});
let RP1;
{
  ok(P('engProjectCreate', DEMO_BODY(pFree, { store_name: '示範新豐店', brand: 'mzt' })).ok && P('engProjectCreate', DEMO_BODY(pLinked, { store_name: '示範竹北二店', unit: 'mala-gf' })).ok, '[前置] 建兩個新店專案：一個沒對應門市、一個已對應 mala-gf');
  const base = (o) => Object.assign({ id: ID('ER'), site: SITE, title: '示範：滅火器壓力不足', reported_on: D(20), photos: [] }, o);
  const phs = [up('admin', 'photo'), up('admin', 'photo'), up('admin', 'photo'), up('admin', 'photo'), up('admin', 'photo')];
  const C = (o, i) => () => P('engRepairCreate', base(Object.assign({ photos: [phs[i || 0]] }, o)));
  rej('[Q-11] 連到別家店的設備', C({ equip_id: EQ_C }), 'bad_request', 'equip_id');
  rej('[Q-11] 連到不存在的設備', C({ equip_id: ID('EQ') }), 'bad_request', 'equip_id');
  rej('[Q-11] 連到已報廢的設備', C({ equip_id: EQ_R }), 'bad_request', 'equip_id');
  rej('[Q-11] 設備編號格式錯', C({ equip_id: 'EQ-1' }), 'bad_request', 'equip_id');
  RP1 = ID('ER');
  const ok1 = P('engRepairCreate', base({ id: RP1, equip_id: EQ_A, photos: [phs[1]] }));
  ok(ok1.ok && ok1.data.repair.equip && ok1.data.repair.equip.id === EQ_A && ok1.data.repair.equip.name === '示範滅火器', '[Q-11] 連到同店、使用中的設備 → 成功，報修單帶出設備', ok1);
  ok(stRow('eng_repairs', RP1).equip_id === EQ_A, '[Q-11] eng_repairs.equip_id 存下來了');
  // 新店專案：已對應門市＝同店；沒對應＝自己一家店
  const rpLinked = P('engRepairCreate', base({ id: ID('ER'), site: 'P:' + pLinked, equip_id: EQ_A, photos: [phs[2]] }));
  ok(rpLinked.ok, '[Q-11] 報修店選「已對應 mala-gf 的新店專案」，連 mala-gf 的設備 → 同店，成功', rpLinked);
  rej('[Q-11] 報修店選「沒對應門市的新店專案」，連 mala-gf 的設備 → 不同店', C({ site: 'P:' + pFree, equip_id: EQ_A }, 3), 'bad_request', 'equip_id');
  const EQ_P = ID('EQ');
  ok(P('engEquipSave', baseEq({ id: EQ_P, site: 'P:' + pFree, name: '示範新店設備', photos: [], vendor_id: '' })).ok, '[Q-11] 設備可以登記在沒對應門市的新店專案底下');
  ok(P('engRepairCreate', base({ id: ID('ER'), site: 'P:' + pFree, equip_id: EQ_P, photos: [phs[3]] })).ok, '[Q-11] 同一個新店專案的報修可連它的設備');
  // 設備頁：報修紀錄
  const g = P('engEquipGet', { id: EQ_A }).data;
  eq(g.repairs.map((r) => r.id).sort(), [RP1, rpLinked.data.id].sort(), '[Q-11] 設備卡看得到連到它的報修單（含用已對應專案開的那張）');
  ok(g.repairs[0].title === '示範：滅火器壓力不足' && g.repairs[0].state === 'wait' && g.repairs[0].stateName === '待處理' && g.repairs[0].reportedOn === D(20) && g.repairs[0].closedOn === '' && g.repairN365 === 2, '[Q-11] 報修欄位 id、title、state、reportedOn、closedOn；近一年報修 +1 → 2 次', g.repairs[0]);
  // 換店：有報修紀錄不能換
  rej('[Save] 設備已有報修紀錄，不能換店', () => P('engEquipSave', { id: EQ_A, ver: stRow('eng_equip', EQ_A).ver, site: OTHER }), 'bad_state', 'site');
  ok(P('engEquipSave', { id: EQ_A, ver: stRow('eng_equip', EQ_A).ver, site: 'P:' + pLinked }).ok, '[Save] 換成「對應同一家店的新店專案」不算換店（歸戶後相同），照存');
  eq(stRow('eng_equip', EQ_A).site, SITE, '[Save] 歸戶鍵相同時保留原本的 site 字串，不改寫');
  // 作廢報修單不算：作廢後從設備頁拿掉、近一年次數 −1
  const cl = P('engRepairVoid', { id: rpLinked.data.id, ver: 1, reason: '示範：重複報修' });
  ok(cl.ok, '[前置] 作廢那張從專案開的報修');
  const g2 = P('engEquipGet', { id: EQ_A }).data;
  ok(g2.repairs.length === 1 && g2.repairs[0].id === RP1 && g2.repairN365 === 1, '[Q-11] 作廢的報修單不列、不算近一年次數', g2.repairs);
  // 結案的報修：closedOn
  const vend = P('engRepairStep', { id: RP1, ver: 1, to: 'closed', vendor_id: V1, on: D(24) });
  ok(vend.ok, '[前置] 報修單一路跳到結案');
  const g3 = P('engEquipGet', { id: EQ_A }).data;
  ok(g3.repairs[0].state === 'closed' && g3.repairs[0].closedOn === D(24), '[Q-11] 結案的報修：state closed、closedOn 12/24', g3.repairs[0]);
  // 近 365 天邊界：365 天前（2025-12-24）算、366 天前（2025-12-23）不算
  const EQ_Y = ID('EQ');
  ok(P('engEquipSave', baseEq({ id: EQ_Y, name: '示範邊界設備', photos: [], vendor_id: '' })).ok, '[前置] 邊界設備');
  const mkRp = (on) => P('engRepairCreate', base({ id: ID('ER'), equip_id: EQ_Y, reported_on: on, photos: [up('admin', 'photo')] }));
  ok(mkRp('2025-12-24').ok && mkRp('2025-12-23').ok && mkRp(D(24)).ok, '[前置] 三張報修：365 天前、366 天前、今天');
  const gy = P('engEquipGet', { id: EQ_Y }).data;
  ok(gy.repairs.length === 3 && gy.repairN365 === 2, '[Q-11] 近 365 天：365 天前算、366 天前不算（共 3 張報修、近一年 2 次）', { n: gy.repairN365, r: gy.repairs.map((r) => r.reportedOn) });
  // 報修單被清掉：設備頁容錯
  const stp = sb.engStore_(), rr = stp.find('eng_repairs', RP1); rr.purged = 'FB-TEST00-0000'; stp.save('eng_repairs', rr);
  const g4 = P('engEquipGet', { id: EQ_A });
  ok(g4.ok && g4.data.repairs.length === 0 && g4.data.repairN365 === 0, '[容錯] 報修單被清掉 → 設備頁照常打開、報修紀錄空');
  rr.purged = ''; stp.save('eng_repairs', rr);
  // 舊報修單與舊保養紀錄：設備報廢後照樣讀得到
  const ret = P('engEquipRetire', { id: EQ_Y, ver: stRow('eng_equip', EQ_Y).ver, reason: '示範：報廢' });
  ok(ret.ok && ret.data.repairs.length === 3, '[守則 3] 報廢後設備頁的報修紀錄照樣在（3 張）');
  ok(P('engRepairGet', { id: RP1 }).data.repair.equip.name === '示範滅火器', '[守則 3] 報修單頁照樣顯示設備名稱');
  rej('[守則 3] 報廢後不能被新報修連結', C({ equip_id: EQ_Y }, 4), 'bad_request', 'equip_id');
}

// ════════════════════════════════════════════════════════════════════
// 6. 首頁提醒 engExtAlerts（Q-10、Q-12；4.6）：台灣今天、同店同類合成一則、報廢不提醒
// ════════════════════════════════════════════════════════════════════
{
  // 前面用過的設備先全部處理掉，免得干擾：只留 A（next_due 2027-06-21）
  const retireAll = () => sb.engStore_().all('eng_equip').filter((e) => e.state === 'active' && e.id !== EQ_A).forEach((e) => P('engEquipRetire', { id: e.id, ver: e.ver, reason: '示範：整理' }));
  retireAll();
  ok(P('engExtAlerts', {}).data.equip.badge === 0 && P('engExtAlerts', {}).data.equip.items.length === 0, '[提醒] 沒有快到期的設備 → equip 一塊 badge 0、items 空');
  const mk = (site, cat, name, nd) => { const id = ID('EQ'); const r = P('engEquipSave', { id, site, cat, name, cycle_months: 6, next_due: nd }); if (!r.ok) throw new Error(J(r)); return id; };
  const d1 = mk(SITE, 'fire', '示範偵煙器', D(21)), d2 = mk(SITE, 'fire', '示範緊急照明', D(19)), d3 = mk(SITE, 'fire', '示範警報器', '2027-01-03'), g1 = mk(SITE, 'water', '示範濾水器甲', D(24));
  const a = P('engExtAlerts', {}).data.equip;
  eq(a.items.map((x) => [x.level, x.text]), [['error', '新竹光復：消防設備 2 台保養逾期（最久 5 天）'], ['warn', '新竹光復：濾水設備 1 台今天到期'], ['info', '新竹光復：消防設備 1 台 10 天內到期']], '[T4] 首頁提醒：逾期 error＋今天到期 warn＋10 天內 info（同店同類合成一則）');
  eq(a.badge, 2, '[T4] badge＝error＋warn＝2（info 不算）');
  ok(a.items.every((x) => x.sub && x.view === 'stores' && x.params && ['overdue', 'today', 'week', 'info'].indexOf(x.when) !== -1), '[提醒] 每則都帶 sub、view、params、when', a.items);
  eq(a.items[0].params, { site: SITE }, '[提醒] 多台那則 params 帶 site；單台那則帶設備編號 id');
  eq(a.items[1].params, { id: g1 }, '[提醒] 單台 params.id＝設備編號');
  // 試用期：工（非管）看不到（功能還沒開放 → 沒有 equip 一塊）
  ok(P('engExtAlerts', {}, 'eng1').data.equip === undefined, '[提醒] 試用期工（非管）的 engExtAlerts 沒有 equip 一塊');
  // 台灣今天：台灣 12/24 23:59 還是今天到期；台灣 12/25 00:00 逾期 1 天
  w.clock.ms = Date.parse('2026-12-24T15:59:00Z');
  ok(/濾水設備 1 台今天到期/.test(J(P('engExtAlerts', {}).data.equip.items)), '[T3] 台灣 12/24 23:59：濾水那台仍是「今天到期」');
  w.clock.ms = Date.parse('2026-12-24T16:00:00Z');
  const a2 = P('engExtAlerts', {}).data.equip;
  ok(a2.items[1].text === '新竹光復：濾水設備 1 台保養逾期（最久 1 天）' && P('engExtMe', {}).data.today === '2026-12-25' && a2.items[0].text === '新竹光復：消防設備 2 台保養逾期（最久 6 天）', '[T3] 台灣 12/25 00:00：換日了——濾水那台逾期 1 天、消防逾期最久 6 天', a2.items);
  w.clock.ms = Date.parse('2026-12-24T04:00:00Z');
  // 報廢：不再提醒（Q-10）
  ok(P('engEquipRetire', { id: d1, ver: stRow('eng_equip', d1).ver, reason: '示範：拆除' }).ok && P('engEquipRetire', { id: d2, ver: stRow('eng_equip', d2).ver, reason: '示範：拆除' }).ok, '[前置] 把兩台逾期的消防設備報廢');
  const a3 = P('engExtAlerts', {}).data.equip;
  eq(a3.items.map((x) => x.level), ['warn', 'info'], '[Q-10] 報廢的設備不出現在提醒（逾期那則消失）');
  eq(a3.badge, 1, '[Q-10] badge 跟著變 1');
  // 保養完提醒消失
  ok(P('engMaintAdd', { id: ID('EN'), equip_id: g1, on: D(24) }).ok, '[前置] 濾水器今天保養');
  eq(P('engExtAlerts', {}).data.equip.items.map((x) => x.level), ['info'], '[Q-09] 保養後下次保養日往後 6 個月：今天到期那則消失');
  // 提醒天數 14→30（Q-12）：A（2027-06-21）還是太遠，改個近的
  const dA = stRow('eng_equip', EQ_A);
  ok(P('engEquipSave', { id: EQ_A, ver: dA.ver, next_due: '2027-01-20' }).ok, '[前置] A 的下次保養日改成 2027-01-20（27 天後）');
  eq(P('engExtAlerts', {}).data.equip.items.length, 1, '[Q-12] 提醒天數 14：27 天後的 A 不提醒');
  const me = P('engExtMe', {}).data;
  const sv = P('engExtSettingSave', { key: 'equip_remind_days', value: 30, expected_at: me.settingsAt.equip_remind_days });
  ok(sv.ok && sv.data.value === 30, '[Q-12] 管把提醒天數改成 30');
  const a4 = P('engExtAlerts', {}).data.equip;
  ok(a4.items.length === 1 && a4.items[0].text === '新竹光復：消防設備 2 台 27 天內到期' && a4.items[0].level === 'info', '[Q-12] 首頁即時跟著變：消防 2 台 27 天內到期（警報器 10 天、A 27 天）', a4.items);
  const l30 = P('engEquipList', { due: 'soon', site: SITE }).data.rows.map((r) => r.id);
  ok(l30.indexOf(EQ_A) !== -1 && l30.indexOf(d3) !== -1, '[Q-12] 設備清單的「快到期」篩選也跟著變（A 進來了）', l30);
  ok(P('engExtSettingSave', { key: 'equip_remind_days', value: 14, expected_at: P('engExtMe', {}).data.settingsAt.equip_remind_days }).ok, '[前置] 改回 14');
  // 廠商被清掉：提醒不受影響
  const stv = sb.engStore_(), vr = stv.find('eng_vendors', V1); vr.purged = 'FB-TEST00-0000'; stv.save('eng_vendors', vr);
  ok(P('engExtAlerts', {}).ok && P('engEquipList', {}).ok && P('engEquipGet', { id: EQ_A }).data.equip.vendor.name === '（找不到這家廠商）', '[容錯] 廠商被清掉：提醒、清單照常，設備頁顯示「（找不到這家廠商）」不拋錯');
  ok(P('engEquipGet', { id: EQ_A }).data.maints.every((m) => m.vendor === null || m.vendor.name === '（找不到這家廠商）'), '[容錯] 保養紀錄的廠商也一樣容錯');
  vr.purged = ''; stv.save('eng_vendors', vr);
}

// ════════════════════════════════════════════════════════════════════
// 7. 類別（Q-13）與清單
// ════════════════════════════════════════════════════════════════════
{
  const at = () => P('engExtMe', {}).data.settingsAt.equip_cats;
  const cur = () => P('engExtMe', {}).data.equipCats;
  const add = P('engExtSettingSave', { key: 'equip_cats', value: cur().concat([{ code: '', name: '冷凍冷藏', off: false }]), expected_at: at() });
  ok(add.ok && add.data.value.length === 3 && add.data.value[2].code === 'q01', '[Q-13] 新增第三個類別「冷凍冷藏」（代號 q01，後端產生）', add);
  const EQ_Q = ID('EQ');
  ok(P('engEquipSave', baseEq({ id: EQ_Q, site: OTHER, cat: 'q01', name: '示範冷藏櫃', photos: [], vendor_id: '' })).data.equip.catName === '冷凍冷藏', '[Q-13] 新增的類別可選');
  // 停用 water：新設備選不到、舊設備照樣顯示與可修改
  const off = P('engExtSettingSave', { key: 'equip_cats', value: cur().map((x) => (x.code === 'water' ? Object.assign({}, x, { off: true }) : x)), expected_at: at() });
  ok(off.ok, '[Q-13] 停用「濾水設備」');
  const phW = up('admin', 'photo');
  rej('[Q-13] 停用的類別，新設備選不到', () => P('engEquipSave', baseEq({ id: ID('EQ'), cat: 'water', photos: [], vendor_id: '' })), 'bad_request', 'cat');
  const wEq = sb.engStore_().all('eng_equip').find((e) => e.cat === 'water' && e.state === 'active');
  ok(wEq && P('engEquipGet', { id: wEq.id }).data.equip.catName === '濾水設備', '[Q-13] 舊設備照樣顯示停用類別的名稱');
  ok(P('engEquipSave', { id: wEq.id, ver: wEq.ver, note: '示範：改備註', photos: [phW] }).ok, '[Q-13] 舊設備保留原類別時可繼續修改（改備註、加照片）');
  rej('[Q-13] 舊設備要改成另一個停用類別也不行', () => P('engEquipSave', { id: EQ_Q, ver: stRow('eng_equip', EQ_Q).ver, cat: 'water' }), 'bad_request', 'cat');
  ok(J(P('engEquipList', { cat: 'water' }).data.rows.map((r) => r.cat).filter((x, i, a) => a.indexOf(x) === i)) === '["water"]', '[Q-13] 清單依類別篩選');
}
{
  // 清單：stores 摘要、篩選與排序（用這個世界現成的資料驗結構，精確數字在獨立世界 W2）
  const l = P('engEquipList', {}).data;
  ok(Array.isArray(l.stores) && l.stores.length >= 1 && l.stores.every((s) => s.siteKey && s.store && typeof s.n === 'number' && typeof s.overdueN === 'number' && typeof s.soonN === 'number'), '[清單] 沒給 site：有 stores（siteKey、store、n、overdueN、soonN）', l.stores);
  ok(l.rows.every((r) => r.state !== 'retired' && r.state !== 'void'), '[Q-10] 預設不含報廢、作廢的設備');
  ok(P('engEquipList', { include_retired: true }).data.rows.some((r) => r.state === 'retired') && P('engEquipList', { include_retired: '1' }).data.rows.some((r) => r.state === 'retired'), '[清單] include_retired 才含報廢的（true 或 "1"）');
  ok(P('engEquipList', { site: SITE }).data.stores === undefined && P('engEquipList', { site: SITE }).data.rows.every((r) => r.siteKey === SITE), '[清單] 給 site：沒有 stores，只回那家店的 rows');
  ok(P('engEquipList', { site: 'P:' + pLinked }).data.rows.every((r) => r.siteKey === SITE) && P('engEquipList', { site: 'P:' + pLinked }).data.rows.length > 0, '[清單] site 給「已對應門市的新店專案」＝歸戶到那家店');
  rej('[清單] due 篩選值錯', () => P('engEquipList', { due: 'nope' }), 'bad_request', 'due');
  const rowOne = P('engEquipList', { site: SITE }).data.rows.find((r) => r.id === EQ_A);
  ok(rowOne && ['id', 'site', 'store', 'cat', 'catName', 'name', 'brandModel', 'nextDue', 'left', 'dueLevel', 'vendor', 'state', 'ver'].every((k) => k in rowOne), '[清單] 一列的欄位：id、site、store、cat、catName、name、brandModel、nextDue、left、dueLevel、vendor、state、ver', Object.keys(rowOne || {}));
  rej('[Get] 不存在', () => P('engEquipGet', { id: ID('EQ') }), 'not_found');
  rej('[Get] 沒給 id', () => P('engEquipGet', {}), 'not_found');
}

// ════════════════════════════════════════════════════════════════════
// 8. 機器忙碌：4 支寫入都回 busy、沒寫任何東西
// ════════════════════════════════════════════════════════════════════
{
  const eqv = stRow('eng_equip', EQ_A);
  w.app.counters.lockBusy = true;
  const s0 = snap();
  const calls = [
    P('engEquipSave', { id: ID('EQ'), site: SITE, cat: 'fire', name: '示範' }),
    P('engEquipRetire', { id: EQ_A, ver: eqv.ver, reason: '示範' }),
    P('engMaintAdd', { id: ID('EN'), equip_id: EQ_A, on: D(20) }),
    P('engMaintVoid', { id: M1, ver: 1, reason: '示範' })
  ];
  w.app.counters.lockBusy = false;
  ok(calls.every((r) => r.ok === false && r.error === 'busy') && snap() === s0, '[busy] 鎖被占住：4 支寫入都回 busy，全表快照不變', calls);
}

// ════════════════════════════════════════════════════════════════════
// 9. 清測試資料與開始正式使用（Q-02、Q-03、Q-05、Q-06）：只動設備自己的表與保養事件
// ════════════════════════════════════════════════════════════════════
{
  const evTypeCol = sb.ENG_H.eng_events.indexOf('type');
  // 第一批 15 張表（除了設定、操作紀錄、檔案索引三張：清測試一定會在這三張留紀錄；設定另外只比「不是清測試／上線開關」的列）＋廠商、報修單、報修類事件逐格比對
  const setKeyCol = sb.ENG_H.eng_settings.indexOf('key');
  const others = () => J(FIRST15.filter((n) => ['eng_settings', 'eng_log', 'eng_files'].indexOf(n) === -1).concat(['eng_vendors', 'eng_repairs']).map((n) => [n, rows(n)])
    .concat([['eng_events(non-maint)', rows('eng_events').filter((r) => String(r[evTypeCol]).replace(/"/g, '') !== 'maint')], ['eng_settings(not purge/live)', rows('eng_settings').filter((r) => !/^"?(fpurge:|purge:|live_)/.test(String(r[setKeyCol])))]]));
  const filesOfOthers = () => J(sb.engStore_().all('eng_files').filter((f) => ['equip', 'maint'].indexOf(f.bound_type) === -1).map((f) => [f.id, f.purged, f.state]));
  const o0 = others(), f0 = filesOfOthers();
  const left = P('engExtGoLive', { feature: 'equip', confirm: '開始正式使用' });
  ok(left.error === 'test_rows_left' && left.tables.eng_equip >= 5 && left.tables.eng_events >= 3 && Object.keys(left.tables).sort().join() === 'eng_equip,eng_events', '[Q-03] 還有測試資料 → test_rows_left，只算設備與保養事件（不算報修事件）', left);
  const equipBefore = sb.engStore_().all('eng_equip').length, maintBefore = sb.engStore_().all('eng_events').filter((e) => e.type === 'maint').length;
  const pr = P('engExtPurge', { feature: 'equip', confirm: '清除測試資料' });
  ok(pr.ok && pr.data.purged.eng_equip === equipBefore && pr.data.purged.eng_events === maintBefore && pr.data.purged.eng_files > 0, '[Q-05] 清測試：設備、保養事件、照片檔', pr);
  ok(others() === o0 && filesOfOthers() === f0, '[Q-05] 第一批 15 張表與報修的表（廠商、報修單、報修事件、報修照片）逐格前後相同',
    JSON.parse(o0).map(([n, r], i) => (J(r) !== J(JSON.parse(others())[i][1]) ? n : null)).filter(Boolean).concat(filesOfOthers() === f0 ? [] : ['files']));
  rej('[Q-05] 設備被清後 Get → not_found', () => P('engEquipGet', { id: EQ_A }), 'not_found');
  rej('[Q-05] 設備被清後 Save（帶 ver）→ not_found', () => P('engEquipSave', { id: EQ_A, ver: 1, name: 'x' }), 'not_found');
  rej('[Q-05] 設備被清後 Retire → not_found', () => P('engEquipRetire', { id: EQ_A, ver: 1, reason: 'x' }), 'not_found');
  rej('[Q-05] 設備被清後 MaintAdd → not_found', () => P('engMaintAdd', { id: ID('EN'), equip_id: EQ_A, on: D(20) }), 'not_found');
  rej('[Q-05] 保養事件被清後 MaintVoid → not_found', () => P('engMaintVoid', { id: M1, ver: 1, reason: 'x' }), 'not_found');
  rej('[Q-05] 設備被清後，同編號重新新增 → conflict（編號已被用過）', () => P('engEquipSave', baseEq({ id: EQ_A, photos: [] })), 'conflict');
  ok(sb.engFileCanRead_(X.A, phA).ok === false, '[Q-05] 被清的設備照片連管也讀不到');
  ok(P('engRepairGet', { id: RP1 }).ok && P('engRepairGet', { id: RP1 }).data.repair.equip.id === EQ_A && P('engRepairGet', { id: RP1 }).data.repair.equip.name === '', '[容錯] 設備被清後，報修單照常打開（設備名稱顯示空、不拋錯）');
  ok(P('engExtAlerts', {}).data.equip.items.length === 0, '[Q-05] 設備被清後提醒也沒了');
  // undo
  const batch = pr.data.batch;
  const un = P('engExtPurge', { feature: 'equip', undo_batch: batch });
  ok(un.ok && un.data.restored.eng_equip === equipBefore && un.data.restored.eng_events === maintBefore && P('engEquipGet', { id: EQ_A }).ok && sb.engFileCanRead_(X.A, phA).ok === true, '[Q-05] 救回：設備、保養、照片都回來', un);
  ok(others() === o0, '[Q-05] 救回之後第一批與報修的表仍逐格相同');
  const pr2 = P('engExtPurge', { feature: 'equip', confirm: '清除測試資料' });
  ok(pr2.ok, '[Q-05] 再清一次');
  ok(P('engExtGoLive', { feature: 'equip', confirm: '開始正式使用' }).ok, '[Q-03] 清乾淨 → 開始正式使用');
  ok(P('engExtMe', {}, 'eng1').data.features.equip.open === true, '[Q-03] 工（非管）看到設備功能 open');
  // 正式後：工（甲）可用；新資料 test＝FALSE；同事乙可看；營財擋
  const E1 = (a, p) => P(a, p, 'eng1');
  const eqL = ID('EQ'), mL = ID('EN'), phL = up('eng1', 'photo');
  const sv = E1('engEquipSave', { id: eqL, site: SITE, cat: 'fire', name: '示範正式滅火器', cycle_months: 12, next_due: '2027-02-01', photos: [phL] });
  ok(sv.ok && stRow('eng_equip', eqL).test === false && stRow('eng_equip', eqL).created_by === X.actorOf('eng1'), '[Q-04] 正式後新建的設備 test＝FALSE（就算報修、第一批早已正式）、操作人是甲', sv);
  const ma = E1('engMaintAdd', { id: mL, equip_id: eqL, on: D(24) });
  ok(ma.ok && stRow('eng_events', mL).test === false && ma.data.equip.nextDue === '2027-12-24', '[Q-04] 正式後的保養事件 test＝FALSE，下次保養日 2027-12-24', ma);
  ok(P('engEquipGet', { id: eqL }, 'eng2').ok && P('engMaintAdd', { id: ID('EN'), equip_id: eqL, on: D(23) }, 'eng2').ok, '[正式] 同部門同事（乙）可看、可登錄保養');
  rej('[正式] 乙用甲的設備編號重送新增 → 不是原作者', () => P('engEquipSave', { id: eqL, site: SITE, cat: 'fire', name: 'x' }, 'eng2'), 'conflict');
  rej('[正式] 乙用舊 ver 改甲建的設備', () => P('engEquipSave', { id: eqL, ver: 1, name: 'x' }, 'eng2'), 'conflict');
  ok(sb.engFileCanRead_(w.T('eng1'), phL).ok && sb.engFileCanRead_(w.T('eng2'), phL).ok && ['ops', 'fin', 'both', 'plain'].every((x) => sb.engFileCanRead_(w.T(x), phL).error === 'forbidden'), '[正式] 工讀得到設備照片；營、財、營＋財、沒碼 forbidden');
  const al = E1('engExtAlerts', {});
  ok(al.ok && al.data.equip && al.data.equip.items.length === 0, '[正式] 工（非管）的 engExtAlerts 現在有 equip 一塊');
  ok(P('engEquipRetire', { id: eqL, ver: stRow('eng_equip', eqL).ver, reason: '示範：換新機' }, 'eng2').ok, '[正式] 乙可以報廢甲建的設備');
  rej('[Q-02] 上線後清測試', () => P('engExtPurge', { feature: 'equip', confirm: '清除測試資料' }), 'already_live');
  // 報修功能的開關不受影響
  ok(P('engExtMe', {}).data.features.repair.live === false && P('engExtMe', {}).data.features.equip.live === true, '[Q-06] 兩個功能的開關互相獨立（repair 仍在試用、equip 已正式）');
}

// ════════════════════════════════════════════════════════════════════
// 獨立世界 W2：只初始化設備功能（報修與廠商的表都沒有）——精確數字與容錯
// ════════════════════════════════════════════════════════════════════
{
  const Y = env(buildWorld(), 'B');
  const P2 = Y.P;
  ok(P2('engSetup', {}).ok && P2('engExtSetup', { feature: 'equip' }).ok && !Y.w.app.sheets.eng_repairs && !Y.w.app.sheets.eng_vendors, '[W2] 前置：只初始化設備功能（沒有報修、廠商的表）');
  const SA = 'U:mala-gf', SB = P2('engExtMe', {}).data.sites.filter((x) => x.kind === 'store').find((x) => x.site !== SA).site;
  const mk = (site, cat, name, cy, nd, extra) => { const id = Y.ID('EQ'); const r = P2('engEquipSave', Object.assign({ id, site, cat, name, cycle_months: cy, next_due: nd }, extra || {})); if (!r.ok) throw new Error(J(r)); return id; };
  const a1 = mk(SA, 'fire', '示範滅火器', 6, D(21)), a2 = mk(SA, 'fire', '示範緊急照明', 6, D(19)), a3 = mk(SA, 'fire', '示範偵煙器', 6, '2027-01-03');
  const a4 = mk(SA, 'water', '示範濾水器', 6, D(24)), a5 = mk(SA, 'water', '示範濾心', 6, '2027-06-01'), a6 = mk(SA, 'water', '示範不定期設備', null, '');
  const b1 = mk(SB, 'fire', '示範滅火器', 6, '2027-03-01'), b2 = mk(SB, 'fire', '示範舊設備', 6, D(1));
  ok(P2('engEquipRetire', { id: b2, ver: 1, reason: '示範' }).ok, '[W2] 前置：B 店那台逾期的報廢');
  Y.rej('[W2] 設備功能單獨初始化時，廠商欄給值 → bad_request（找不到這家廠商）', () => P2('engEquipSave', { id: Y.ID('EQ'), site: SA, cat: 'fire', name: 'x', vendor_id: 'EW-MJB4B1-0001' }), 'bad_request', 'vendor_id');
  const l = P2('engEquipList', {}).data;
  eq(l.stores.map((s) => [s.store, s.n, s.overdueN, s.soonN]), [['新竹光復', 6, 2, 2], [l.stores[1].store, 1, 0, 0]], '[W2] stores：新竹光復 6 台、逾期 2、快到期（今天＋10 天內）2；B 店 1 台（報廢的不算）');
  eq(P2('engEquipList', { include_retired: true }).data.stores[1].n, 2, '[W2] include_retired → B 店 2 台');
  eq(P2('engEquipList', { due: 'overdue' }).data.rows.map((r) => r.id), [a2, a1], '[W2] due=overdue：逾期的 2 台，依下次保養日（最早在前）');
  eq(P2('engEquipList', { due: 'soon' }).data.rows.map((r) => r.id), [a4, a3], '[W2] due=soon：今天到期＋N 天內，依日期');
  eq(P2('engEquipList', { due: 'due' }).data.rows.map((r) => r.id), [a2, a1, a4, a3], '[W2] due=due：逾期＋今天＋快到期，逾期在上');
  eq(P2('engEquipList', { due: 'overdue', site: SB }).data.rows.length, 0, '[W2] due=overdue 且 site＝B 店 → 0（報廢的不算逾期）');
  eq(P2('engEquipList', { cat: 'water' }).data.rows.map((r) => r.id).sort(), [a4, a5, a6].sort(), '[W2] cat=water：3 台');
  eq(P2('engEquipList', { site: SA }).data.rows.map((r) => r.name), ['示範緊急照明', '示範滅火器', '示範偵煙器', '示範濾水器', '示範濾心', '示範不定期設備'], '[W2] 單店清單：依類別順序（消防在前、濾水在後），同類依下次保養日（沒有日期的排最後）');
  const dl = P2('engEquipList', { site: SA }).data.rows;
  ok(dl.find((r) => r.id === a6).dueLevel === 'none' && dl.find((r) => r.id === a6).left === null && dl.find((r) => r.id === a5).dueLevel === 'ok' && dl.find((r) => r.id === a1).dueLevel === 'overdue' && dl.find((r) => r.id === a1).left === -3 && dl.find((r) => r.id === a4).dueLevel === 'today' && dl.find((r) => r.id === a3).dueLevel === 'soon' && dl.find((r) => r.id === a3).left === 10, '[W2] dueLevel／left：不定期 none、遠 ok、逾期 3 天 overdue（−3）、今天 today、10 天 soon', dl.map((r) => [r.name, r.dueLevel, r.left]));
  // 提醒：沒有報修功能也照常；回傳形狀
  const al = P2('engExtAlerts', {});
  ok(al.ok && al.data.repair === undefined && al.data.equip && al.data.equip.items.length === 3 && al.data.equip.badge === 2, '[W2] 報修功能沒初始化：engExtAlerts 只有 equip，不丟例外', al);
  // 設備頁：報修紀錄容錯（沒有 eng_repairs 表）、廠商 null
  const g = P2('engEquipGet', { id: a1 });
  ok(g.ok && Array.isArray(g.data.repairs) && g.data.repairs.length === 0 && g.data.repairN365 === 0 && g.data.equip.vendor === null && g.data.maints.length === 0, '[W2] 報修功能沒初始化：設備頁報修紀錄＝空陣列、近一年 0、不丟例外', g.data);
  ok(P2('engMaintAdd', { id: Y.ID('EN'), equip_id: a1, on: D(20) }).ok && P2('engEquipRetire', { id: a2, ver: 1, reason: '示範' }).ok, '[W2] 保養、報廢也都不需要報修功能');
  // 報修功能沒初始化時，engEquipCheck_ 仍可呼叫（報修的 handler 在 repair 沒初始化時根本進不來，這裡直接驗函式）
  ok(Y.sb.engEquipCheck_(Y.sb.engStore_(), a1, SA) === true && Y.sb.engEquipCheck_(Y.sb.engStore_(), a1, SB) === false && Y.sb.engEquipCheck_(Y.sb.engStore_(), a2, SA) === false, '[W2] engEquipCheck_(st, 設備, 店)：同店＝true、不同店＝false、報廢＝false');
  // 兩個世界的「時鐘」：同一份資料換日
  Y.w.setToday('2027-01-04');
  const al2 = P2('engExtAlerts', {}).data.equip;
  ok(al2.items.length >= 1 && /保養逾期/.test(al2.items[0].text), '[W2] 時間往後走（2027-01-04）：提醒跟著變', al2.items);
}

// ════════════════════════════════════════════════════════════════════
// 7. 試用期的測試設備不能被「已正式使用」的報修單連結（4C 後端小修；engEquipCheck_）
//    報修 live＋設備試用 → 擋（bad_request field equip_id，全表不變）；兩邊都試用 → 可連；兩邊都 live → 可連
// ════════════════════════════════════════════════════════════════════
{
  // 世界 Z1：兩邊都在試用 → 可連
  const Z1 = env(buildWorld(), 'C');
  ok(Z1.P('engSetup', {}).ok && Z1.P('engExtSetup', { feature: 'repair' }).ok && Z1.P('engExtSetup', { feature: 'equip' }).ok, '[試用連結] 前置：初始化第一批、報修、設備');
  const eT = Z1.ID('EQ');
  ok(Z1.P('engEquipSave', { id: eT, site: SITE, cat: 'fire', name: '示範試用滅火器' }).ok && Z1.stRow('eng_equip', eT).test === true, '[試用連結] 試用期建的設備 test＝TRUE');
  const mkRp = (Z, o) => Z.P('engRepairCreate', Object.assign({ id: Z.ID('ER'), site: SITE, title: '示範：試用連結', reported_on: D(20), photos: [Z.up('admin', 'photo')] }, o));
  const r1 = mkRp(Z1, { equip_id: eT });
  ok(r1.ok && r1.data.repair.equip && r1.data.repair.equip.id === eT, '[試用連結] 兩邊都在試用 → 報修單可連試用設備', r1);

  // 世界 Z2：報修已正式使用、設備還在試用 → 擋；設備清掉並正式後 → 可連
  const Z2 = env(buildWorld(), 'D');
  ok(Z2.P('engSetup', {}).ok && Z2.P('engExtSetup', { feature: 'repair' }).ok && Z2.P('engExtSetup', { feature: 'equip' }).ok, '[試用連結] Z2 前置：初始化');
  const eT2 = Z2.ID('EQ');
  ok(Z2.P('engEquipSave', { id: eT2, site: SITE, cat: 'fire', name: '示範試用濾水器' }).ok && Z2.stRow('eng_equip', eT2).test === true, '[試用連結] Z2 設備建在試用期（test＝TRUE）');
  ok(Z2.P('engExtGoLive', { feature: 'repair', confirm: '開始正式使用' }).ok && Z2.P('engExtMe', {}).data.features.repair.live === true && Z2.P('engExtMe', {}).data.features.equip.live === false, '[試用連結] Z2 報修已正式使用、設備還在試用');
  ok(Z2.sb.engEquipCheck_(Z2.sb.engStore_(), eT2, SITE) === false, '[試用連結] engEquipCheck_ 直接呼叫：報修 live＋設備試用 → false');
  const ph = Z2.up('admin', 'photo');
  Z2.rej('[試用連結] 報修已正式、設備還是測試資料 → 擋下', () => Z2.P('engRepairCreate', { id: Z2.ID('ER'), site: SITE, title: '示範：正式報修', reported_on: D(20), photos: [ph], equip_id: eT2 }), 'bad_request', 'equip_id');
  const okRp = Z2.ID('ER');
  ok(Z2.P('engRepairCreate', { id: okRp, site: SITE, title: '示範：正式報修（不連設備）', reported_on: D(20), photos: [ph] }).ok, '[試用連結] 同一個世界，不連設備的正式報修照常建');
  Z2.rej('[試用連結] 正式報修改連試用設備（Save）→ 也擋下', () => Z2.P('engRepairSave', { id: okRp, ver: 1, equip_id: eT2 }), 'bad_request', 'equip_id');
  // 設備清掉測試資料、開始正式使用後新建的設備 → 可連（兩邊都 live）
  ok(Z2.P('engExtPurge', { feature: 'equip', confirm: '清除測試資料' }).ok && Z2.P('engExtGoLive', { feature: 'equip', confirm: '開始正式使用' }).ok, '[試用連結] Z2 清掉設備測試資料、設備開始正式使用');
  const eL = Z2.ID('EQ');
  ok(Z2.P('engEquipSave', { id: eL, site: SITE, cat: 'fire', name: '示範正式滅火器' }).ok && Z2.stRow('eng_equip', eL).test === false, '[試用連結] 正式後新建的設備 test＝FALSE');
  const r2 = Z2.P('engRepairSave', { id: okRp, ver: 1, equip_id: eL });
  ok(r2.ok && r2.data.repair.equip && r2.data.repair.equip.id === eL, '[試用連結] 兩邊都正式 → 報修單可連正式設備', r2);
}

// ════════════════════════════════════════════════════════════════════
// 8. 4G-G2：設備已正式使用，不可掛試用期的測試廠商（設備負責廠商、保養紀錄的廠商兩處都擋）
// ════════════════════════════════════════════════════════════════════
{
  const mkWorld = (tag) => { const Z = env(buildWorld(), tag); ok(Z.P('engSetup', {}).ok && Z.P('engExtSetup', { feature: 'repair' }).ok && Z.P('engExtSetup', { feature: 'equip' }).ok, '[G2] ' + tag + ' 前置：初始化'); return Z; };
  // 兩邊都在試用 → 可
  const Y1 = mkWorld('G2A'); const vT1 = Y1.ID('EW');
  ok(Y1.P('engVendorSave', { id: vT1, name: '示範水電行', skills: [] }).ok && Y1.stRow('eng_vendors', vT1).test === true, '[G2] 試用期建的廠商 test＝TRUE');
  const q1 = Y1.ID('EQ');
  ok(Y1.P('engEquipSave', { id: q1, site: SITE, cat: 'fire', name: '示範滅火器', cycle_months: 6, next_due: '2027-01-15', vendor_id: vT1 }).ok, '[G2] 兩邊都在試用 → 設備可掛測試廠商');
  ok(Y1.P('engMaintAdd', { id: Y1.ID('EN'), equip_id: q1, on: D(20), vendor_id: vT1 }).ok, '[G2] 兩邊都在試用 → 保養可記測試廠商');
  // 設備正式、廠商（報修）還在試用 → 擋
  const Y2 = mkWorld('G2B'); const vT2 = Y2.ID('EW');
  ok(Y2.P('engVendorSave', { id: vT2, name: '示範冷凍行', skills: [] }).ok && Y2.stRow('eng_vendors', vT2).test === true, '[G2] Y2 前置：試用期廠商');
  ok(Y2.P('engExtGoLive', { feature: 'equip', confirm: '開始正式使用' }).ok && Y2.P('engExtMe', {}).data.features.equip.live === true && Y2.P('engExtMe', {}).data.features.repair.live === false, '[G2] Y2：設備已正式、報修還在試用');
  const qOk = Y2.ID('EQ');
  ok(Y2.P('engEquipSave', { id: qOk, site: SITE, cat: 'fire', name: '示範正式設備', cycle_months: 6, next_due: '2027-01-15', vendor_id: '' }).ok && Y2.stRow('eng_equip', qOk).test === false, '[G2] Y2 前置：正式設備（不指定廠商）');
  const rv = Y2.rej('[G2] 新增設備挑測試廠商 → 擋', () => Y2.P('engEquipSave', { id: Y2.ID('EQ'), site: SITE, cat: 'fire', name: '示範正式設備乙', vendor_id: vT2 }), 'vendor_off', 'vendor_id');
  ok(/測試資料/.test(rv.message || ''), '[G2] 白話訊息說明這家是測試資料', rv);
  Y2.rej('[G2] 修改設備換成測試廠商 → 擋', () => Y2.P('engEquipSave', { id: qOk, ver: Y2.stRow('eng_equip', qOk).ver, vendor_id: vT2 }), 'vendor_off', 'vendor_id');
  Y2.rej('[G2] 登錄保養挑測試廠商 → 擋', () => Y2.P('engMaintAdd', { id: Y2.ID('EN'), equip_id: qOk, on: D(20), vendor_id: vT2 }), 'vendor_off', 'vendor_id');
  ok(Y2.P('engMaintAdd', { id: Y2.ID('EN'), equip_id: qOk, on: D(20), vendor_id: '' }).ok, '[G2] 同一台設備不指定廠商的保養照常登');
  // 兩邊都正式 → 可（報修要先清測試資料才能正式使用；之後新建的廠商是正式資料）
  ok(Y2.P('engExtPurge', { feature: 'repair', confirm: '清除測試資料' }).ok && Y2.P('engExtGoLive', { feature: 'repair', confirm: '開始正式使用' }).ok, '[G2] Y2：報修清掉測試資料、也開始正式使用');
  const vL = Y2.ID('EW');
  ok(Y2.P('engVendorSave', { id: vL, name: '示範正式水電行', skills: [] }).ok && Y2.stRow('eng_vendors', vL).test === false, '[G2] 報修正式後新建的廠商 test＝FALSE');
  ok(Y2.P('engEquipSave', { id: qOk, ver: Y2.stRow('eng_equip', qOk).ver, vendor_id: vL }).ok, '[G2] 兩邊都正式 → 設備可掛這家廠商');
  ok(Y2.P('engMaintAdd', { id: Y2.ID('EN'), equip_id: qOk, on: D(21), vendor_id: vL }).ok, '[G2] 兩邊都正式 → 保養可記這家廠商');
}

// ════════════════════════════════════════════════════════════════════
// 9. 4G-G3：作廢最新一筆保養後的下次保養日（①剩下最新一筆＋週期 ②沒有其他→退回 next_before ③有週期不可變空→保留 ④沒週期→退回 next_before）
// ════════════════════════════════════════════════════════════════════
{
  const Z = env(buildWorld(), 'G3');
  ok(Z.P('engSetup', {}).ok && Z.P('engExtSetup', { feature: 'repair' }).ok && Z.P('engExtSetup', { feature: 'equip' }).ok, '[G3] 前置：初始化');
  const mk = (o) => { const id = Z.ID('EQ'); const r = Z.P('engEquipSave', Object.assign({ id, site: SITE, cat: 'fire', name: '示範滅火器', cycle_months: 6, next_due: D(1) }, o)); if (!r.ok) throw new Error(J(r)); return id; };
  const add = (q, on, extra) => { const id = Z.ID('EN'); const r = Z.P('engMaintAdd', Object.assign({ id, equip_id: q, on }, extra || {})); if (!r.ok) throw new Error(J(r)); return id; };
  const vd = (m) => Z.P('engMaintVoid', { id: m, ver: Z.stRow('eng_events', m).ver, reason: '示範：登錯' });
  const nx = (q) => { const e = Z.stRow('eng_equip', q); return [e.next_due, e.last_maint_on]; };
  // 情境 a：登 12/10、補登 12/05、作廢 12/10 → 12/05＋6 個月（修前＝退回登 12/10 之前的 2026-12-01）
  const qa = mk(); const a1 = add(qa, D(10)); add(qa, D(5));
  ok(J(nx(qa)) === J(['2027-06-10', D(10)]), '[G3-a] 前置：登 12/10 → 下次 2027-06-10；補登 12/05 不動', nx(qa));
  const va = vd(a1);
  ok(va.ok && J(nx(qa)) === J(['2027-06-05', D(5)]) && va.data.equip.nextDue === '2027-06-05' && va.data.equip.lastMaintOn === D(5), '[G3-a] 作廢 12/10 → 下次保養日＝12/05＋6 個月＝2027-06-05、最近一次＝12/05', va.data && va.data.equip);
  // 情境 b：登保養後手動改過下次日再作廢（沒有其他保養 → 規則②：退回該筆的 next_before）
  const qb = mk(); const b1 = add(qb, D(10));
  ok(Z.P('engEquipSave', { id: qb, ver: Z.stRow('eng_equip', qb).ver, next_due: '2027-01-31' }).ok, '[G3-b] 前置：手動把下次日改成 2027-01-31');
  const vb = vd(b1);
  ok(vb.ok && J(nx(qb)) === J([D(1), '']), '[G3-b] 沒有其他保養 → 退回該筆的 next_before（2026-12-01）；手改的 2027-01-31 被取代', nx(qb));
  // 情境 b2：同上但還有較早的保養（規則①）→ 手改的日期也被「剩下最新一筆＋週期」取代
  const qb2 = mk(); add(qb2, D(5)); const b2 = add(qb2, D(10));
  ok(Z.P('engEquipSave', { id: qb2, ver: Z.stRow('eng_equip', qb2).ver, next_due: '2027-01-31' }).ok && vd(b2).ok && J(nx(qb2)) === J(['2027-06-05', D(5)]), '[G3-b2] 有其他保養＋手改過 → 作廢最新那筆後＝剩下那筆＋週期（2027-06-05）', nx(qb2));
  // 情境 c：不定期、登保養並指定下次日、再設成每 6 個月、作廢 → 下次日保留、仍在提醒裡、之後改備註不被擋（修前＝下次日變空、不提醒、改備註 bad_request）
  const qc = mk({ cycle_months: null, next_due: '' }); const c1 = add(qc, D(10), { next_due: '2027-01-05' });
  ok(J(nx(qc)) === J(['2027-01-05', D(10)]), '[G3-c] 前置：不定期登保養、指定下次 2027-01-05', nx(qc));
  ok(Z.P('engEquipSave', { id: qc, ver: Z.stRow('eng_equip', qc).ver, cycle_months: 6 }).ok, '[G3-c] 前置：改成每 6 個月');
  const vc = vd(c1);
  ok(vc.ok && J(nx(qc)) === J(['2027-01-05', '']) && vc.data.equip.nextDue === '2027-01-05' && vc.data.equip.lastMaintOn === '', '[G3-c] 作廢 → 下次保養日保留 2027-01-05（規則③）、最近一次空', vc.data && vc.data.equip);
  const alc = Z.P('engExtAlerts', {}).data.equip;
  ok(alc.items.some((i) => J(i.params).indexOf(qc) !== -1 || /示範滅火器/.test(i.sub || '')), '[G3-c] 設備仍在首頁提醒裡（2027-01-05 在 14 天內）', alc);
  ok(Z.P('engEquipSave', { id: qc, ver: Z.stRow('eng_equip', qc).ver, note: '示範：改備註' }).ok, '[G3-c] 之後改備註不被擋');
  // 規則④：沒週期的設備 → 退回 next_before（可為空）
  const qd = mk({ cycle_months: null, next_due: '' }); const d1 = add(qd, D(10), { next_due: '2027-03-01' });
  const vdd = vd(d1);
  ok(vdd.ok && J(nx(qd)) === J(['', '']), '[G3-④] 沒週期的設備作廢 → 退回 next_before（空）', nx(qd));
  // ---- 開放前修正 F1：①前一筆人工指定過下次保養日 → 作廢後面那筆回到那個指定日；②全部作廢完 → 退回最早一筆（含已作廢）的 next_before ----
  const prevOf = (q) => { const m = Z.P('engEquipGet', { id: q }).data.maints.find((x) => x.latest); return m ? [m.voidNextDue, m.voidLastOn] : null; };
  const f1 = mk(); const f1a = add(f1, D(10), { next_due: '2027-03-01' }); const f1b = add(f1, D(20));
  ok(J(nx(f1)) === J(['2027-06-20', D(20)]), '[F1-S1] 前置：12/10 指定 2027-03-01、12/20 自動算 → 下次 2027-06-20', nx(f1));
  const f1pv = prevOf(f1), f1v = vd(f1b);
  ok(f1v.ok && J(nx(f1)) === J(['2027-03-01', D(10)]) && J(f1pv) === J(nx(f1)), '[F1-S1] 作廢後面那筆 → 回到前一筆人工指定的 2027-03-01（不是 12/10＋6 個月）、預覽＝實際', [nx(f1), f1pv]);
  const f1w = vd(f1a);
  ok(f1w.ok && J(nx(f1)) === J([D(1), '']), '[F1-S1] 再作廢最後一筆 → 原始值 ' + D(1), nx(f1));
  // 前一筆是自動算的 → 照舊（日期＋現在的週期）
  const f1c = mk(); add(f1c, D(10)); const f1d = add(f1c, D(20));
  ok(vd(f1d).ok && J(nx(f1c)) === J(['2027-06-10', D(10)]), '[F1-S1b] 前一筆是自動算的 → 作廢後面那筆＝前一筆日期＋6 個月（2027-06-10）', nx(f1c));
  // S2/S4：登 12/10、補登 12/05；作廢 12/10 → 12/05＋6；再作廢 12/05 → 原始值（不是被作廢那筆補登紀錄記的「當時的下次日」）
  const f2 = mk(); const f2a = add(f2, D(10)); const f2b = add(f2, D(5));
  const f2pv = prevOf(f2), f2v = vd(f2a);
  ok(f2v.ok && J(nx(f2)) === J(['2027-06-05', D(5)]) && J(f2pv) === J(nx(f2)), '[F1-S2] 作廢 12/10 → 補登那筆是自動算的（沒動過下次日）→ 12/05＋6 個月、預覽＝實際', [nx(f2), f2pv]);
  const f2w = vd(f2b);
  ok(f2w.ok && J(nx(f2)) === J([D(1), '']) && f2w.data.equip.nextDue === D(1), '[F1-S2] 再作廢補登那筆（已沒有有效保養）→ 原始值 ' + D(1) + '（修前是 2027-06-05）', nx(f2));
  // 作廢後再補登、再作廢（S4）
  const f4 = mk(); const f4a = add(f4, D(10)); const f4b = add(f4, D(20)); vd(f4b); const f4c = add(f4, D(5));
  ok(J(nx(f4)) === J(['2027-06-10', D(10)]), '[F1-S4] 前置：作廢 12/20 後補登 12/05，下次日不動', nx(f4));
  ok(vd(f4a).ok && J(nx(f4)) === J(['2027-06-05', D(5)]), '[F1-S4] 作廢 12/10 → 12/05＋6 個月', nx(f4));
  ok(vd(f4c).ok && J(nx(f4)) === J([D(1), '']), '[F1-S4] 全部作廢完 → 原始值 ' + D(1), nx(f4));
  // 沒週期：登保養指定日期、再登一筆，全部作廢完 → 最早一筆的 next_before（空）
  const f5 = mk({ cycle_months: null, next_due: '' }); const f5a = add(f5, D(10), { next_due: '2027-03-01' }); const f5b = add(f5, D(15));
  ok(vd(f5b).ok && J(nx(f5)) === J(['2027-03-01', D(10)]) && vd(f5a).ok && J(nx(f5)) === J(['', '']), '[F1-④] 沒週期：作廢後面那筆＝不動（仍 2027-03-01）；全部作廢完＝空（最早一筆的 next_before）', nx(f5));
  // 手改過 next_due 之後全部作廢完 → 一樣退回原始值（手改的被取代，規格 4.5）
  const f6 = mk(); const f6a = add(f6, D(10));
  ok(Z.P('engEquipSave', { id: f6, ver: Z.stRow('eng_equip', f6).ver, next_due: '2027-01-31' }).ok && vd(f6a).ok && J(nx(f6)) === J([D(1), '']), '[F1-S10] 手改 next_due 後只剩一筆被作廢 → 原始值', nx(f6));
  // 作廢後 engEquipGet 的最新一筆帶 voidNextDue／voidLastOn（畫面二次確認用）：作廢前就預告作廢後的樣子
  const qe = mk(); add(qe, D(5)); add(qe, D(10));
  const ge = Z.P('engEquipGet', { id: qe }).data;
  ok(ge.maints[0].latest === true && ge.maints[0].voidNextDue === '2027-06-05' && ge.maints[0].voidLastOn === D(5) && ge.maints[1].voidNextDue === undefined, '[G3] engEquipGet：最新一筆帶 voidNextDue（2027-06-05）／voidLastOn（12/05），其他筆不帶', ge.maints.map((m) => [m.latest, m.voidNextDue, m.voidLastOn]));
  const vqe = vd(ge.maints[0].id);
  ok(vqe.ok && vqe.data.equip.nextDue === ge.maints[0].voidNextDue, '[G3] 預告的跟實際作廢後一致');
}

// ---- engEquipCheck_ 簽名與型別（報修呼叫的就是這個形狀）----
ok(typeof sb.engEquipCheck_ === 'function' && sb.engEquipCheck_.length === 3 && sb.engEquipCheck_(sb.engStore_(), undefined, SITE) === false && sb.engEquipCheck_(sb.engStore_(), '', SITE) === false && sb.engEquipCheck_(sb.engStore_(), EQ_A, undefined) === false, '[介面] engEquipCheck_(st, equipId, site)：缺參數回 false（不拋錯）、一律回布林');

console.log('\n通過 ' + passed + ' / 失敗 ' + failed + '（共 ' + (passed + failed) + '）');
process.exit(failed ? 1 : 0);
