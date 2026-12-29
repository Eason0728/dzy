/**
 * modules/eng-shared/store.js — 資料從哪來，全部集中在這一檔：呼叫後端（ctx.api.call('platform', '<eng…>', …)）。
 *
 * 規矩（主管定的）：
 *  - 權限由後端裁：後端沒回的欄位，畫面就不畫；這裡不再裁欄位、不藏欄位。viewer（v）只用來決定按鈕：
 *    v.edit＝engMe.roles.edit（工程部）；按鈕再看每個專案的 can.edit、每一項待辦的 canCheck、engMe.canUpload。
 *  - 金額、延後、狀態由後端算：這裡只把後端的鍵整理成畫面好讀的樣子（加 live、stations[].i…），不做任何加減。
 *  - 資料不遺失：每個寫入都帶規格要求的編號（新增類：前端先產生，重送同一個編號＝同一筆）、ver（修改類）、req_id（重送判斷）。
 *  - 回傳約定：讀取回資料（拿不到回 null／空）；寫入回
 *      { ok:true, id, ver, project?, dup? }
 *      { ok:false, code, error:'白話', conflict?, project?（conflict 時：最新的）, hits?, field?（防漏：哪一格）, network?, dryrun? }
 *    錯誤的白話優先用後端的 message；網路斷線 network:true（表單要保留內容、重送用同一個 req_id）。
 * 寫入一律走 ctx.api.call（平台的試跑模式才攔得到）。
 */
'use strict';

import * as C from './calc.js';
import { STATIONS } from './consts.js';

let CTX = null;
let ME = null;
let meAt = 0;
const ME_TTL = 20000;

const isCode = (s) => /^[a-z][a-z0-9_]*$/.test(String(s || ''));
const NETWORK = '網路不穩，這次沒送出去。你打的字都還在，網路好了再按一次就好。';
/** 後端沒附 message 時的白話 */
const ERR_TEXT = {
  unauthorized: '登入過期了，請重新登入', forbidden: '你沒有這項權限', not_inited: '新店工程還沒開放使用',
  bad_request: '填的內容有地方不對，請檢查一下', not_found: '找不到這筆資料，可能已經被作廢了',
  conflict: '剛被別人改過，已更新成最新的', busy: '系統忙碌中，請稍後再按一次',
  reason_required: '要寫原因', need_reason: '改原預算要寫原因', need_signed_file: '要先上傳加盟主簽回的報價單',
  not_signed: '加盟主還沒簽回，不能通知廠商', earlier_open: '前面還有站沒完成，不能標開幕', opened_locked: '已經標開幕了，要先取消開幕才能改前面的站', bad_date: '日期不對', bad_state: '現在這個狀態不能做這件事',
  ops_text_leak: '這一句營運部看得到，不能寫金額、電話、加盟主姓名或廠商名', fin_text_leak: '這一句財務部看得到，不能寫加盟主姓名或電話',
  amount_invalid: '金額要填整數元', bad_amount: '這樣改會讓預估總額變成負的', file_invalid: '檔案不對，請重新上傳', test_rows_left: '還有測試資料沒清掉',
  already_live: '已經開始正式使用了', stmt_locked: '這個專案的費用已經列在確認過的對帳單，要先作廢那張對帳單才能改門市',
  stmt_active: '這個專案的費用還在對帳單裡，要先處理那張對帳單才能作廢專案',
  fee_open: '這個專案還有已簽回、還沒收款的費用，要先把費用作廢才能作廢專案'
};

/** 平台回應 → 統一格式 */
export function normalize(r) {
  if (!r) return { ok: false, network: true, code: 'network', error: NETWORK };
  if (r.dryrun) return { ok: false, dryrun: true, code: 'dryrun', error: '試跑模式：這次沒有真的存下去' };
  if (r.ok) return { ok: true, data: r.data || {} };
  const data = r.data || {};
  if (!isCode(r.error)) return { ok: false, network: true, code: 'network', error: NETWORK, detail: String(r.error || '') };
  const out = { ok: false, code: r.error, error: data.message || ERR_TEXT[r.error] || '沒成功，請再試一次', data };
  if (Array.isArray(data.hits)) out.hits = data.hits;
  // 防漏（ops_text_leak／fin_text_leak）：後端指出是哪一格（store_name、todo.text、why、change.title、vendor、defect.vendor、bill.note、owner.name）；範本另有 row（第幾項）
  const field = typeof data.field === 'string' ? data.field : typeof r.field === 'string' ? r.field : '';
  if (field) out.field = field;
  if (data.row !== undefined && data.row !== null) out.row = Number(data.row);
  if (r.error === 'conflict') out.conflict = true;
  return out;
}
const call = async (action, payload) => {
  try { return normalize(await CTX.api.call('platform', action, payload || {})); } catch (_) { return normalize(null); }
};

/* ───────────────────────── 身分 ───────────────────────── */

/** 只登記 ctx（首頁提醒用，不讀 engMe） */
export function attach(ctx) { CTX = ctx; }

/**
 * 每次畫面開始畫之前呼叫：登記 ctx、讀 engMe。回
 *  { ok:true, v, me } 或 { ok:false, state:'not_inited'|'forbidden'|'error', error }
 * v：{ edit, eng, ops, fin, isAdmin, canUpload, todo, tpl, today, live, me }
 */
export async function boot(ctx, force) {
  CTX = ctx;
  if (!force && ME && Date.now() - meAt < ME_TTL) return { ok: true, v: viewerOf(ME), me: ME };
  let r = await call('engMe');
  const admin = ctx && ctx.user && ctx.user.role === 'admin';
  if (!r.ok && r.code === 'not_inited' && admin && !boot.triedSetup) {
    boot.triedSetup = true;
    const s = await call('engSetup');
    if (s.ok) r = await call('engMe');
  }
  if (!r.ok) return { ok: false, state: r.code === 'not_inited' ? 'not_inited' : r.code === 'forbidden' ? 'forbidden' : 'error', error: r.error, admin: !!admin };
  ME = r.data; meAt = Date.now();
  return { ok: true, v: viewerOf(ME), me: ME };
}
export function viewerOf(me) {
  const roles = (me && me.roles) || {};
  return {
    me, today: (me && me.today) || '', live: !!(me && me.live), liveAt: (me && me.liveAt) || '', isAdmin: !!(me && me.isAdmin), canUpload: !!(me && me.canUpload),
    eng: !!roles.edit, ops: !!roles.ops, fin: !!roles.fin,
    edit: !!roles.edit,
    todo: !!(roles.edit || roles.ops), tpl: !!roles.edit,
    limits: (me && me.limits) || null
  };
}
export const forgetMe = () => { ME = null; meAt = 0; };
export const me = () => ME;
/** 部門名稱 → 後端代號（engMe.depts） */
export const deptCode = (name) => { const d = ((ME && ME.depts) || []).find((x) => x.name === name || x.code === name); return d ? d.code : ''; };
export const deptList = () => ((ME && ME.depts) || []).map((x) => x.name);
/** 工程部在職同仁 [{emp, name}]（engMe.staff，只有工程部拿得到；負責工程師選單用）。營運、財務沒有這個鍵 → 空陣列 */
export const staffList = () => ((ME && Array.isArray(ME.staff)) ? ME.staff : []);
/** 主管管理負責工程師名單用：讀 engMe（帶 pmAdmin:1），回 { candidates:[{emp,name,dept,inEng}], extra, hidden }；順便把最新的 staff 放進身分快取。失敗回 null */
export async function pmAdminLoad() {
  const r = await call('engMe', { pmAdmin: 1 });
  if (!r.ok) return null;
  const d = Object.assign({}, r.data);
  const info = d.pmAdmin || null;
  delete d.pmAdmin;
  ME = d; meAt = Date.now();
  return info;
}
/** 加人或移除（op：'add'｜'remove'）。成功回 { ok:true, staff, extra, hidden }，同時更新身分快取的 staff（表單的膠囊選項跟著變） */
export async function pmSave(op, emp) {
  const r = await call('engPmSave', { op, emp });
  if (!r.ok) return r;
  if (ME && Array.isArray(r.data.staff)) ME.staff = r.data.staff;
  return { ok: true, staff: r.data.staff || [], extra: r.data.extra || [], hidden: r.data.hidden || [] };
}
export const tradeList = () => ((ME && ME.trades) || []);
export const docCatList = () => ((ME && ME.docCats) || []);
/** 開始點交時後端會建的預設項目 [{area,name}]（只有工程部拿得到；其他身分是空的） */
export const hvList = () => ((ME && Array.isArray(ME.hvList)) ? ME.hvList : []);

/* ───────────────────────── 編號 ───────────────────────── */

const B36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const rand4 = () => { let s = ''; for (let i = 0; i < 4; i += 1) s += B36[Math.floor(Math.random() * 36)]; return s; };
/** 新增類的編號：EP-<時間>-<4 碼>（重送同一個編號＝同一筆） */
export const newId = (prefix) => `${prefix}-${Date.now().toString(36).toUpperCase().slice(-9)}-${rand4()}`;
/** 修改類的重送判斷：同一次按下「存檔」＝同一個 req_id */
export const newReq = () => `R-${Date.now().toString(36).toUpperCase()}-${rand4()}${rand4()}`;

/* ───────────────────────── 後端的專案 → 畫面好讀的樣子（只整理鍵，不算數字） ───────────────────────── */

export function adaptProject(raw) {
  if (!raw) return null;
  const p = Object.assign({}, raw);
  p.live = !raw.opened;
  p.c = {};
  if (Array.isArray(raw.stations)) {
    const list = raw.stations.map((s) => Object.assign({}, s, { i: s.idx - 1 }));
    const pr = raw.progress || {};
    p.c.stations = { list, doneN: pr.doneN, total: pr.total, next: pr.nextIdx ? list.find((s) => s.idx === pr.nextIdx) || null : null, opened: !!raw.opened };
  }
  if (Array.isArray(raw.todos)) p.todos = raw.todos.map((t) => Object.assign({}, t, { pid: raw.id, store: raw.store }));
  return p;
}

/* ───────────────────────── 讀取 ───────────────────────── */

/** 全部專案：{ live:[…], done:[…], kpis } ；沒權限／失敗回 null */
export async function listProjects() {
  const [a, b] = await Promise.all([call('engProjectList', { filter: 'live' }), call('engProjectList', { filter: 'done' })]);
  if (!a.ok) return null;
  const rows = (x) => ((x.ok ? x.data.rows : []) || []).map(adaptProject);
  return { live: rows(a), done: rows(b), kpis: a.data.kpis || {}, doneKpis: b.ok ? b.data.kpis || {} : {} };
}
export async function getProject(id) {
  const r = await call('engProjectGet', { id });
  return r.ok ? adaptProject(r.data) : null;
}
/** 全部待辦（跨專案，後端只給進行中的專案）。dept＝部門代號，空＝全部 */
export async function listTodos(dept) {
  const r = await call('engTodoList', Object.assign({ include_done: true }, dept ? { dept } : {}));
  if (!r.ok) return null;
  return C.groupTodos((r.data.items || []).map((t) => Object.assign({}, t, { pid: t.projectId })));
}
export async function getTemplate() {
  const r = await call('engTplGet');
  return r.ok ? { ver: r.data.ver, items: (r.data.items || []).map((t, i) => Object.assign({ i }, t)) } : null;
}
export async function history(projectId) {
  const r = await call('engHistory', { project_id: projectId, limit: 50 });
  return r.ok ? r.data.items || [] : [];
}
export async function alerts() {
  const r = await call('engAlerts');
  return r.ok ? r.data : { badge: 0, items: [] };
}

/* 文件圖面：後端一份圖面一個 group，每版一列 */
const catLabel = (c) => c.name;
function adaptDocs(list) {
  const files = [];
  (list.cats || []).forEach((cat) => {
    (cat.docs || []).forEach((g) => {
      const cur = g.current;
      files.push({
        group: g.group, id: cur.id, dver: cur.dver, cat: catLabel(cat), catCode: cat.cat, name: cur.title, ver: cur.ver, date: cur.date, by: cur.by,
        type: cur.type, bytes: cur.bytes, why: cur.why, fileId: cur.fileId,
        versions: [{ id: cur.id, dver: cur.dver, ver: cur.ver, date: cur.date, by: cur.by, why: cur.why, fileId: cur.fileId, type: cur.type, bytes: cur.bytes }]
          .concat((g.olds || []).map((o) => ({ id: o.id, dver: o.dver, ver: o.ver, date: o.date, by: '', why: '', fileId: o.fileId })))
      });
    });
  });
  return files;
}
const docInfo = (files) => {
  const latest = files.slice().sort((a, b) => String(b.date).localeCompare(String(a.date)))[0] || null;
  return { n: files.length, latest: latest ? { name: latest.name, date: latest.date } : null };
};
export async function listDocStores() {
  const r = await call('engDocFolders');
  if (!r.ok) return null;
  return (r.data.folders || []).map((f) => ({ id: f.folder, store: f.store, brand: f.brand, note: f.note, n: f.files, latest: f.files ? { name: '', date: f.updated } : null, updated: f.updated }));
}
/** 一家店（資料夾）的圖面。folder＝'P:<專案id>' 或 'U:<門市代號>' */
export async function getDocStore(folder) {
  const [l, fs] = await Promise.all([call('engDocList', { folder }), call('engDocFolders')]);
  if (!l.ok) return null;
  const meta = ((fs.ok && fs.data.folders) || []).find((x) => x.folder === folder) || {};
  const files = adaptDocs(l.data);
  return { id: folder, store: l.data.name || meta.store || '', brand: meta.brand || '', note: meta.note || '', files, info: docInfo(files) };
}

/* ───────────────────────── 寫入共通 ───────────────────────── */

async function write(action, payload) {
  const r = await call(action, payload);
  if (r.ok) {
    const d = r.data;
    return { ok: true, id: d.id, ver: d.ver, dup: !!d.dup, project: d.project ? adaptProject(d.project) : null, data: d };
  }
  if (r.conflict && r.data && r.data.current) r.project = r.data.current.id ? adaptProject(r.data.current) : null;
  if (r.conflict) r.error = '剛被別人改過，已更新成最新的';
  return r;
}
const num = (v) => Number(v);

/* ───────────────────────── 專案 ───────────────────────── */

/** v：{ id, store, brand(代號), kind, budget, ownerName, ownerPhone, plans[8], reqId } */
export async function createProject(v) {
  const owner = v.kind === '加盟店' && String(v.ownerName || '').trim() ? { name: String(v.ownerName).trim(), phone: String(v.ownerPhone || '').trim() } : undefined;
  const pm = String(v.pm || '').trim();
  return write('engProjectCreate', Object.assign({ id: v.id, store_name: String(v.store || '').trim(), brand: v.brand, kind: v.kind, budget: num(v.budget), plans: v.plans, use_tpl: true }, owner ? { owner } : {}, pm ? { pm_emp: pm } : {}));
}
/** v：{ ver, reqId, store, brand, kind, pm(員工編號，空＝不指定), budget, budgetReason, ownerName, ownerPhone } */
export async function updateProject(id, v) {
  const owner = String(v.ownerName || '').trim() ? { name: String(v.ownerName).trim(), phone: String(v.ownerPhone || '').trim() } : undefined;
  const p = { id, ver: v.ver, req_id: v.reqId, store_name: String(v.store || '').trim(), brand: v.brand, kind: v.kind, budget: num(v.budget) };
  if (owner && v.kind === '加盟店') p.owner = owner;
  if (v.pm !== undefined) p.pm_emp = String(v.pm || '').trim();   // 空字串＝先不指定
  if (v.budgetReason) { p.reason = v.budgetReason; p.budget_reason = v.budgetReason; }
  return write('engProjectSave', p);
}

/* ───────────────────────── 進度 ───────────────────────── */

/** 改預計日。idx 1～8 */
export async function planStation(pid, idx, v) {
  return write('engStationPlan', { project_id: pid, idx, plan: v.date, reason: v.reason || '', ver: v.ver, req_id: v.reqId });
}
/** 標完成（done 空字串＝取消完成） */
export async function doneStation(pid, idx, v) {
  return write('engStationDone', { project_id: pid, idx, done: v.date || '', reason: v.reason || '', ver: v.ver, req_id: v.reqId });
}

/* ───────────────────────── 待辦 ───────────────────────── */

export async function checkTodo(id, done, ver, reqId) { return write('engTodoCheck', { id, done: !!done, ver, req_id: reqId }); }
/** v：{ id(新增才要), ver(改才要), text, dept(部門名稱或代號), due, reqId } */
export async function saveTodo(pid, v) {
  return write('engTodoSave', Object.assign({ id: v.id, project_id: pid, text: v.text, dept: deptCode(v.dept) || v.dept, due: v.due, req_id: v.reqId }, v.ver != null ? { ver: v.ver } : {}));
}
export async function removeTodo(id, ver, reqId) { return write('engTodoVoid', { id, ver, req_id: reqId }); }

/* ───────────────────────── 變更單與請款 ───────────────────────── */

const signedAmt = (dir, amt) => (dir === 'minus' ? -1 : 1) * Math.abs(num(amt));
/** v：{ id, title, dir, amt, vendor, days } */
export async function createChange(pid, v) {
  return write('engChangeCreate', Object.assign({ id: v.id, project_id: pid, title: String(v.title || '').trim(), amount: signedAmt(v.dir, v.amt), days: Number(v.days) || 0, vendor: String(v.vendor || '').trim() },
    Array.isArray(v.quoteFiles) && v.quoteFiles.length ? { quote_files: v.quoteFiles } : {}));
}
export async function saveChange(c, v) {
  return write('engChangeSave', { id: c.id, ver: v.ver, req_id: v.reqId, title: String(v.title || '').trim(), amount: signedAmt(v.dir, v.amt), days: Number(v.days) || 0, vendor: String(v.vendor || '').trim() });
}
export async function voidChange(c, v) { return write('engChangeVoid', { id: c.id, ver: v.ver, reason: v.reason, req_id: v.reqId }); }
/** v：{ ver, date, fileIds, reqId } */
export async function signChange(c, v) { return write('engChangeSign', { id: c.id, ver: v.ver, signed_on: v.date, files: v.fileIds || [], req_id: v.reqId }); }
export async function notifyVendor(c, v) { return write('engChangeNotify', { id: c.id, ver: v.ver, req_id: v.reqId }); }
export async function finishChange(c, v) { return write('engChangeDone', { id: c.id, ver: v.ver, finished_on: v.date, req_id: v.reqId }); }
/** v：{ id, date, amt, note } */
export async function addBill(pid, v) { return write('engBillAdd', { id: v.id, project_id: pid, billed_on: v.date, amount: num(v.amt), note: String(v.note || '').trim() }); }
export async function voidBill(b, v) { return write('engBillVoid', { id: b.id, ver: v.ver, reason: v.reason, req_id: v.reqId }); }

/* ───────────────────────── 日誌 ───────────────────────── */

/** v：{ id, date, trades[], text, issue, photos[檔號], ver?(改既有那一天才要), reqId } */
export async function saveDiary(pid, v) {
  return write('engDiarySave', Object.assign({ id: v.id, project_id: pid, date: v.date, trades: v.trades || [], note: String(v.text || '').trim(), issue: String(v.issue || '').trim(), photos: v.photos || [], req_id: v.reqId }, v.ver != null ? { ver: v.ver } : {}));
}

/* ───────────────────────── 點交 ───────────────────────── */

export async function startHandover(pid, v) { return write('engHvStart', { project_id: pid, ver: v.ver, req_id: v.reqId }); }
/** 加一項（不帶 ver）或改一項（帶 ver）。v：{ id, ver?, area, name, reqId } */
export async function saveHvItem(pid, v) {
  return write('engHvItemSave', Object.assign({ id: v.id, project_id: pid, area: String(v.area || '').trim(), name: String(v.name || '').trim(), req_id: v.reqId }, v.ver != null ? { ver: v.ver } : {}));
}
export async function removeHvItem(item, v) { return write('engHvItemVoid', { id: item.id, ver: v.ver, req_id: v.reqId }); }
export async function confirmItem(item, v) { return write('engHvItemCheck', { id: item.id, ver: v.ver, result: 'ok', photos: v.photos || [], req_id: v.reqId }); }
/** 記缺失＝這一項點成「有問題」：要有照片；v：{ ver, photos, text, vendor, due, reqId } */
export async function reportDefect(item, v) {
  return write('engHvItemCheck', { id: item.id, ver: v.ver, result: 'bad', photos: v.photos || [], defect: { text: String(v.text || '').trim(), vendor: String(v.vendor || '').trim(), due: v.due || '' }, req_id: v.reqId });
}
export async function defectFixed(d, v) { return write('engDefectFix', { id: d.id, ver: v.ver, fixed_on: v.date, photos: v.photos || [], req_id: v.reqId }); }
export async function defectRecheck(d, v) { return write('engDefectRecheck', { id: d.id, ver: v.ver, pass: !!v.pass, note: v.note || '', req_id: v.reqId }); }

/* ───────────────────────── 文件圖面 ───────────────────────── */

/** v：{ id, cat(中文名或代號), title, fileId, note, groupId?(給＝上傳新版) } */
export async function addDoc(folder, v) {
  const cat = ((ME && ME.docCats) || []).find((x) => x.name === v.cat || x.code === v.cat);
  return write('engDocAdd', Object.assign({ id: v.id, folder, cat: cat ? cat.code : v.cat, title: String(v.title || '').trim(), file_id: v.fileId, note: String(v.note || '').trim() }, v.groupId ? { group_id: v.groupId } : {}));
}
export async function renameDoc(doc, v) { return write('engDocSave', { id: doc.id, ver: v.ver, title: String(v.title || '').trim(), req_id: v.reqId }); }

/* ───────────────────────── 檢核表範本 ───────────────────────── */

const tplOut = (t) => ({ id: t.id, text: t.text, dept: t.deptCode || deptCode(t.dept), anchor_idx: t.anchorIdx, offset_days: t.offset });
/** 整份取代：items＝完整清單（後端格式），expected＝讀到時的版本 */
export async function saveTemplate(items, expected) {
  const r = await call('engTplSave', { items, expected_ver: expected });
  if (r.ok) return { ok: true, ver: r.data.ver };
  if (r.conflict && r.data && r.data.current) r.template = r.data.current;
  if (r.conflict) r.error = '範本剛被別人改過，已更新成最新的';
  return r;
}
/** 範本一項的表單值 → 後端格式：dir 前／後＋days → offset */
export function tplItem(v, id) {
  const days = Math.abs(Number(v.days) || 0);
  return { id: id || undefined, text: String(v.text || '').trim(), dept: deptCode(v.dept) || v.dept, anchor_idx: STATIONS.indexOf(v.st) + 1, offset_days: v.dir === '後' ? days : -days };
}
export async function tplUpsert(cur, id, item) {
  const items = cur.items.map(tplOut);
  if (id) { const k = items.findIndex((x) => x.id === id); if (k < 0) return { ok: false, code: 'not_found', error: '找不到這一項，可能已經被改掉了' }; items[k] = item; } else items.push(item);
  return saveTemplate(items, cur.ver);
}
export async function tplRemove(cur, id) {
  return saveTemplate(cur.items.filter((t) => t.id !== id).map(tplOut), cur.ver);
}
/** 貼上匯入：先請後端檢查（第一行補上表頭），沒錯才接在現有項目後面存回去 */
export async function tplImport(cur, text) {
  const body = String(text || '').replace(/^﻿/, '').trim();
  const head = '項目,負責部門,哪一站,前或後,天數';
  const full = /^項目[,\t]/.test(body) ? body : `${head}\n${body}`;
  const pv = await call('engTplImport', { mode: 'preview', text: full, expected_ver: cur.ver });
  if (!pv.ok) return pv;
  const errs = pv.data.errors || [];
  if (errs.length) return { ok: false, code: 'bad_request', error: errs.map((e) => `第 ${Math.max(1, e.row - 1)} 行：${e.message}`).join('；') };
  const add = (pv.data.items || []).map(tplOut);
  const r = await saveTemplate(cur.items.map(tplOut).concat(add), cur.ver);
  return r.ok ? { ok: true, n: add.length } : r;
}

/* ───────────────────────── 預設點交清單 ───────────────────────── */

/** { ver, items:[{area,name}] }；讀不到回 null */
export async function getHvTemplate() {
  const r = await call('engHvTplGet');
  return r.ok ? { ver: r.data.ver, items: r.data.items || [] } : null;
}
/** 整份存回去。expected＝讀到時的版本。成功後丟掉身分快取（engMe.hvList＝「先看點交清單」要重讀） */
export async function saveHvTemplate(items, expected, reqId) {
  const r = await call('engHvTplSave', { items: items.map((x) => ({ area: x.area, name: x.name })), expected_ver: expected, req_id: reqId });
  if (r.ok) { forgetMe(); return { ok: true, ver: r.data.ver }; }
  if (r.conflict) r.error = '清單剛被別人改過，已更新成最新的';
  return r;
}

/* ───────────────────────── 上線準備（只有系統管理者） ───────────────────────── */

export async function goLive(confirm) { const r = await call('engGoLive', { confirm }); if (r.ok) forgetMe(); return r.ok ? { ok: true, data: r.data } : r; }
export async function purgeTest(confirm) { return call('engPurgeTest', { confirm }); }
export async function undoPurge(batch) { return call('engPurgeTest', { undo_batch: batch }); }
