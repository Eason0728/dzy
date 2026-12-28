/**
 * Eng.gs — 工程部門「新店工程＋文件圖面」後端（2026-12-25，docs/eng/spec.md A、B、I、J 節；修正單 spec-fix-1）
 *
 * - 資料在 15 張 eng_* 分頁（engSetup 只補不覆蓋）。文字欄一律 JSON.stringify 後存（同 MktPlan.gs：假試算表會把全是數字的電話變成數字、吃掉開頭的 0）；
 *   金額、天數、序號、版本存整數。日期台北 YYYY-MM-DD；時間 ISO。
 * - 不刪列：作廢＝state 'void'＋void_reason；清測試資料＝填 purged 欄（存 batch 編號，**不覆寫 state**），所有讀取一律濾掉 purged 非空的列。
 *   沒有 purged／test 欄的子表（eng_owners、eng_stations、eng_delays）跟著父專案一起隱藏（只從未被隱藏的專案去取）。
 * - 金額、延後連動、流程擋點、首頁提醒、三身分欄位裁切、自由文字防漏的判斷全在 EngCalc.gs（純函式）；這裡只負責：驗權限、讀表、上鎖、
 *   呼叫 EngCalc、寫表、ver 遞增、寫 eng_delays／eng_log。讀取一律經 EngCalc 的 engView*_ 白名單投影，**不自己組一包再 delete 欄位**；
 *   營運部、財務部的讀取路徑只讀 engNeeds_ 允許的表（營、財不讀 eng_owners、eng_diary、eng_hv_items、eng_defects、eng_docs；營不讀 eng_changes、eng_bills）。
 * - 寫入自己上鎖（engWithLock_），刻意不列 Code.gs MUTATING_ACTIONS（同 Inspect.gs、MktPlan.gs）。
 * - 權限：platform.eng-edit（工）、eng-ops（營）、eng-fin（財）；沒有任何預設規則（ENG_PERM_DEFAULT_RULES＝[]），engSetup 不寫 perm_map，所以只有 role admin 看得到。
 * - 檔案（EngFiles.gs，另一個包）：鎖內呼叫 engFilesCheck_／engFilesBind_；本檔提供 engFileReadable_(c, fileRow) 給它。
 * ⚠ dzy 是公開 repo：註解與測試一律假資料。
 */

var ENG_PERM_DEFAULT_RULES = [];   // 刻意空：新碼不給任何職位，先只有系統管理者看得到（主管 2026-12-25 定案）

var ENG_C = ['test', 'state', 'ver', 'last_req', 'created_by', 'created_at', 'updated_by', 'updated_at', 'purged'];
var ENG_H = {
  eng_projects: ['id', 'store_name', 'unit', 'brand', 'kind', 'pm_emp', 'pm_name', 'budget', 'hv_started_at', 'note', 'void_reason'].concat(ENG_C),
  eng_owners: ['project_id', 'name', 'phone', 'updated_by', 'updated_at'],
  eng_stations: ['project_id', 'idx', 'orig', 'plan', 'done', 'late', 'why', 'updated_by', 'updated_at'],
  eng_delays: ['id', 'project_id', 'idx', 'kind', 'before', 'after', 'days', 'reason', 'moved', 'by', 'at'],
  eng_todos: ['id', 'project_id', 'seq', 'dept', 'text', 'due', 'anchor_idx', 'offset_days', 'done_at', 'done_by', 'checker', 'tpl_id'].concat(ENG_C),
  eng_tpl: ['id', 'seq', 'text', 'dept', 'anchor_idx', 'offset_days', 'state'],
  eng_settings: ['key', 'value', 'updated_by', 'updated_at'],
  eng_changes: ['id', 'project_id', 'no', 'title', 'amount', 'days', 'vendor', 'opened_on', 'signed_on', 'signed_files', 'quote_files', 'notified_on', 'finished_on', 'void_reason'].concat(ENG_C),
  eng_bills: ['id', 'project_id', 'billed_on', 'amount', 'note', 'void_reason'].concat(ENG_C),
  eng_diary: ['id', 'project_id', 'date', 'trades', 'note', 'issue', 'photos'].concat(ENG_C),
  eng_hv_items: ['id', 'project_id', 'seq', 'area', 'name', 'result', 'photos', 'checked_by', 'checked_at'].concat(ENG_C),
  eng_defects: ['id', 'project_id', 'item_id', 'text', 'vendor', 'due', 'photos', 'fixed_on', 'fixed_photos', 'closed_on', 'closed_by', 'recheck_note'].concat(ENG_C),
  eng_docs: ['id', 'group_id', 'folder', 'cat', 'title', 'ver_no', 'file_id', 'note'].concat(ENG_C),
  eng_log: ['at', 'by', 'action', 'project_id', 'target_id', 'summary'],
  // ---- 第二～四批（spec-batch2.md 2.3）：七張表一次宣告齊；不在 ENG_SHEET_ORDER／ENG_PURGE_TABLES，建表與清測試資料都在 EngExt.gs 的 ENG_EXT_FEATURES ----
  eng_vendors: ['id', 'name', 'contact', 'phone', 'skills', 'note', 'off_reason'].concat(ENG_C),
  eng_repairs: ['id', 'site', 'title', 'detail', 'skill', 'urgent', 'reported_on', 'reporter', 'equip_id', 'vendor_id', 'photos', 'sent_on', 'doing_on', 'check_on', 'closed_on', 'void_reason'].concat(ENG_C),
  eng_events: ['id', 'type', 'parent_id', 'on', 'from_state', 'to_state', 'vendor_id', 'text', 'amount', 'files', 'ref_id', 'next_before', 'next_after', 'void_reason'].concat(ENG_C),
  eng_prices: ['id', 'item_id', 'cat', 'name', 'unit', 'price', 'eff_from', 'note', 'void_reason'].concat(ENG_C),
  eng_fees: ['id', 'site', 'title', 'fee_on', 'repair_id', 'lines', 'total', 'quote_files', 'signed_files', 'signed_on', 'stmt_id', 'note', 'void_reason'].concat(ENG_C),
  eng_stmts: ['id', 'site_key', 'site_name', 'month', 'rev', 'fee_ids', 'snap', 'total', 'gen_by', 'due_on', 'confirmed_on', 'confirmed_by', 'paid_on', 'pay_note', 'replaces', 'void_reason'].concat(ENG_C),
  eng_equip: ['id', 'site', 'cat', 'name', 'brand_model', 'installed_on', 'cycle_months', 'next_due', 'last_maint_on', 'vendor_id', 'photos', 'note', 'retire_reason', 'void_reason'].concat(ENG_C)
};
/** 各表表頭。eng_files 只認 EngFiles.gs（B 包）的 ENG_FILES_H：在函式內才取用，不靠 GAS 檔案載入順序 */
function engHeaders_(name) { return name === 'eng_files' ? ENG_FILES_H : ENG_H[name]; }
var ENG_SHEET_ORDER = ['eng_projects', 'eng_owners', 'eng_stations', 'eng_delays', 'eng_todos', 'eng_tpl', 'eng_settings', 'eng_changes', 'eng_bills', 'eng_diary', 'eng_hv_items', 'eng_defects', 'eng_docs', 'eng_files', 'eng_log'];
var ENG_KEYCOL = { eng_projects: 'id', eng_owners: 'project_id', eng_stations: 'project_id', eng_delays: 'id', eng_todos: 'id', eng_tpl: 'id', eng_settings: 'key', eng_changes: 'id', eng_bills: 'id', eng_diary: 'id', eng_hv_items: 'id', eng_defects: 'id', eng_docs: 'id', eng_files: 'id', eng_log: 'at',
  eng_vendors: 'id', eng_repairs: 'id', eng_events: 'id', eng_prices: 'id', eng_fees: 'id', eng_stmts: 'id', eng_equip: 'id' };
// 有 test／purged 欄的表（清測試資料、上線前把關用）
var ENG_PURGE_TABLES = ['eng_projects', 'eng_todos', 'eng_changes', 'eng_bills', 'eng_diary', 'eng_hv_items', 'eng_defects', 'eng_docs'];
var ENG_NUMCOLS = { budget: 1, ver: 1, idx: 1, late: 1, days: 1, seq: 1, anchor_idx: 1, offset_days: 1, amount: 1, ver_no: 1, bytes: 1,
  price: 1, total: 1, rev: 1, cycle_months: 1 };   // 後四個是第二～四批（spec-batch2.md 2.3）
var ENG_JSONCOLS = { trades: 1, photos: 1, moved: 1, signed_files: 1, quote_files: 1, fixed_photos: 1,
  skills: 1, files: 1, lines: 1, fee_ids: 1, snap: 1 };   // 後五個是第二～四批（spec-batch2.md 2.3）

var ENG_ID_PREFIXES = ['EP', 'ET', 'EK', 'EC', 'EB', 'ED', 'EH', 'EX', 'EV', 'EG', 'ER', 'EW', 'EN', 'EI', 'EF', 'ES', 'EQ'];   // 後七個是第二～四批；清測試批次 FB 見 EngExt.gs
var ENG_TRADES = ['拆除', '泥作', '水電', '木作', '油漆', '空調', '消防', '設備', '清潔'];
var ENG_DOC_CATS = [{ code: 'plan', name: '平面圖' }, { code: 'mep', name: '水電圖' }, { code: 'fire', name: '消防安檢' }, { code: 'other', name: '其他' }];
var ENG_LIVE_CONFIRM = '開始正式使用';
var ENG_PURGE_CONFIRM = '清除測試資料';
var ENG_PHOTO_MAX = 12;
var ENG_REASON_MAX = 200;
var ENG_TPL_MAX = 200;
var ENG_HV_MAX = 100;   // 點交項目、預設點交清單的上限
var ENG_HV_REQ_MAX = 80;   // 預設清單存檔的 req_id 上限（它跟清單存在同一格）
var ENG_HV_BLANK_RE = /[\s\u0000-\u001f\u007f-\u009f\u00ad\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u2069\u3000\ufeff]/;   // 區域／名稱頭尾要去掉的「看不見的字」
var ENG_TPL_CSV_MAX_BYTES = 180 * 1024;
var ENG_LOG_LIMIT_MAX = 200;
var ENG_SETTING_CHUNK = 40000;
var ENG_FILE_ERRORS = { file_invalid: 1, file_too_large: 1, quota: 1, disk_full: 1, bad_request: 1 };
// 預設點交清單的初始內容：工程部還沒在畫面存過時用這份（存過之後以 eng_settings 的 hv_tpl 為準，見 engHvTplRead_）
var ENG_HV_DEFAULT = [
  { area: '外觀', name: '招牌與外牆' }, { area: '外觀', name: '大門與玻璃' },
  { area: '用餐區', name: '地坪與牆面' }, { area: '用餐區', name: '桌椅與燈光' },
  { area: '吧台', name: '檯面與水槽' }, { area: '吧台', name: '設備電源與插座' },
  { area: '廚房', name: '排煙與瓦斯管線' }, { area: '廚房', name: '給排水與地排' },
  { area: '廁所', name: '衛浴設備' }, { area: '倉庫', name: '置物架與門鎖' },
  { area: '消防', name: '滅火器與逃生指示' }, { area: '空調', name: '冷氣與送風' }
];
// 檢核表範本種子（原型 data.js TEMPLATE 14 項；st＝哪一站、dir 前＝offset 負、後＝正）
var ENG_TPL_SEED = [
  ['平面圖給加盟主確認', 'eng', 2, -3], ['水電圖送審', 'eng', 3, -7], ['消防安檢申請', 'eng', 5, -20], ['瓦斯管線檢查', 'eng', 5, -12],
  ['招牌安裝', 'eng', 5, -7], ['加盟金入帳確認', 'fin', 1, 2], ['發票機申請', 'fin', 7, -30], ['店長人選確認', 'ops', 4, -14],
  ['人員招募', 'ops', 6, -24], ['POS 與外送平台開通', 'ops', 6, -16], ['教育訓練排程', 'ops', 6, -12], ['開店物料下單', 'purchase', 4, -9],
  ['餐具與包材到貨確認', 'purchase', 6, -9], ['開幕活動規劃', 'marketing', 8, -22]
];

// ============================================================
// 小工具
// ============================================================

function engFail_(error, message, extra) {
  var o = { ok: false, error: error, message: message || '' };
  if (extra) Object.keys(extra).forEach(function (k) { o[k] = extra[k]; });
  return o;
}
function engStr_(v) { return (v === undefined || v === null) ? '' : String(v).trim(); }
function engNowIso_() { return new Date(apvNow_()).toISOString(); }
function engToday_() { var t = apvTaipei_(apvNow_()); return t.y + '-' + t.m + '-' + t.d; }
function engDateOk_(s) { return typeof s === 'string' && apvDateOk_(s); }
function engInt_(v) { return typeof v === 'number' && isFinite(v) && v % 1 === 0 ? v : null; }
function engTextLen_(s) { return String(s).replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, '_').length; }
function engIdOk_(prefix, id) { return typeof id === 'string' && new RegExp('^' + prefix + '-[0-9A-Z]{6,12}-[0-9A-Z]{4}$').test(id); }
function engRand4_() { var s = ''; for (var i = 0; i < 4; i++) s += '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'.charAt(Math.floor(Math.random() * 36)); return s; }
/** 後端產生的編號（待辦範本項、點交項目、缺失、延後紀錄、批次）：<字首>-<base36 時間>-<4 位亂數>，與現有編號不重複 */
function engNewId_(prefix, taken) {
  var t = apvNow_().toString(36).toUpperCase();
  while (t.length < 6) t = '0' + t;
  for (var i = 0; i < 50; i++) {
    var id = prefix + '-' + t + '-' + engRand4_();
    if (!taken || !taken[id]) { if (taken) taken[id] = true; return id; }
  }
  throw new Error('engNewId_ 產不出不重複的編號');
}
function engWithLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return engFail_('busy', '系統忙碌中，請稍後再試');
  try { return fn(); } finally { lock.releaseLock(); }
}
function engReady_() {
  for (var i = 0; i < ENG_SHEET_ORDER.length; i++) if (!stfSheet_(ENG_SHEET_ORDER[i])) return false;
  return true;
}
function engNotInited_() { return engFail_('not_inited', '新店工程還沒初始化，請系統管理者先按「初始化新店工程」'); }

// ---- 欄位編碼 ----
function engDecText_(v) {
  if (v === undefined || v === null || v === '') return '';
  if (typeof v === 'string' && v.charAt(0) === '"') { try { var p = JSON.parse(v); if (typeof p === 'string') return p; } catch (e) { /* 當純文字 */ } }
  return String(v);
}
function engDec_(col, v) {
  if (ENG_NUMCOLS[col]) { if (v === '' || v === null || v === undefined) return null; var n = Number(v); return isNaN(n) ? null : n; }
  if (ENG_JSONCOLS[col]) {
    if (Array.isArray(v) || (v && typeof v === 'object')) return v;
    if (v === '' || v === null || v === undefined) return col === 'moved' ? {} : [];
    try { return JSON.parse(v); } catch (e) { return col === 'moved' ? {} : []; }
  }
  if (col === 'test') return v === true || String(v).toUpperCase() === 'TRUE';
  return engDecText_(v);
}
function engEnc_(col, v) {
  if (ENG_NUMCOLS[col]) return (v === null || v === undefined || v === '') ? '' : Number(v);
  if (ENG_JSONCOLS[col]) return JSON.stringify(v === null || v === undefined ? (col === 'moved' ? {} : []) : v);
  if (col === 'test') return v ? 'TRUE' : '';
  return (v === null || v === undefined || v === '') ? '' : JSON.stringify(String(v));
}

// ---- 讀寫層（一次請求內每張表只讀一次；讀幾次記在 st.reads，測試用來證明營、財根本不去讀某些表）----
function engStore_() {
  var cache = {}, st = { reads: {} };
  st.all = function (name) {
    if (!cache[name]) {
      st.reads[name] = (st.reads[name] || 0) + 1;
      var H = engHeaders_(name), key = ENG_KEYCOL[name];
      cache[name] = stfReadRows_(name, H.length).map(function (v, i) {
        var o = { _row: i + 2 };
        H.forEach(function (h, j) { o[h] = engDec_(h, v[j]); });
        return o;
      }).filter(function (o) { return engStr_(o[key]) !== ''; });
    }
    return cache[name];
  };
  /** 沒被清掉的列（有 purged 欄的表才濾；其他表原樣） */
  st.vis = function (name) {
    var rows = st.all(name);
    if (engHeaders_(name).indexOf('purged') === -1) return rows;
    return rows.filter(function (o) { return o.purged === ''; });
  };
  st.find = function (name, id) {
    var key = ENG_KEYCOL[name], hit = null;
    st.vis(name).forEach(function (o) { if (o[key] === id) hit = o; });
    return hit;
  };
  /** 含已清掉的列（檢查編號有沒有被用過） */
  st.findAny = function (name, id) {
    var key = ENG_KEYCOL[name], hit = null;
    st.all(name).forEach(function (o) { if (o[key] === id) hit = o; });
    return hit;
  };
  st.byProject = function (name) {
    var out = {};
    st.vis(name).forEach(function (o) { var k = o.project_id; (out[k] = out[k] || []).push(o); });
    return out;
  };
  st.toArr = function (name, o) { return engHeaders_(name).map(function (h) { return engEnc_(h, o[h]); }); };
  st.save = function (name, o) { stfWriteRow_(name, o._row, st.toArr(name, o), engHeaders_(name).length); return o; };
  st.add = function (name, o) {
    var rows = st.all(name);
    var sh = stfSheet_(name);
    o._row = sh.getLastRow() + 1;
    stfAppendBlock_(name, [st.toArr(name, o)], engHeaders_(name).length, true);
    rows.push(o);
    return o;
  };
  st.invalidate = function (name) { delete cache[name]; };
  return st;
}

function engSetting_(st, key) {
  var hit = null;
  st.all('eng_settings').forEach(function (o) { if (o.key === key) hit = o; });
  return hit;
}
function engSetSetting_(st, c, key, value) {
  var hit = engSetting_(st, key);
  var by = c ? c.actor : 'system', at = engNowIso_();
  if (hit) { hit.value = value; hit.updated_by = by; hit.updated_at = at; st.save('eng_settings', hit); }
  else st.add('eng_settings', { key: key, value: value, updated_by: by, updated_at: at });
}
function engLive_(st) { var s = engSetting_(st, 'live'); return !!s && String(s.value).toUpperCase() === 'TRUE'; }

function engStampNew_(c, st, o, state) {
  o.test = !engLive_(st); o.state = state; o.ver = 1; o.last_req = '';
  o.created_by = c.actor; o.created_at = engNowIso_(); o.updated_by = c.actor; o.updated_at = o.created_at; o.purged = '';
  return o;
}
function engStampUpd_(c, o, reqId) {
  o.ver = (Number(o.ver) || 0) + 1; o.last_req = engStr_(reqId); o.updated_by = c.actor; o.updated_at = engNowIso_();
  return o;
}
function engLog_(st, c, action, projectId, targetId, summary) {
  st.add('eng_log', { at: engNowIso_(), by: c ? c.actor : 'system', action: action, project_id: projectId || '', target_id: targetId || '', summary: summary || '' });
}

// ============================================================
// 脈絡與身分
// ============================================================

function engRoles_(c) {
  var has = function (p) { return !!c.isAdmin || hasPerm_(c.perms, p); };
  return { edit: has('platform.eng-edit'), ops: has('platform.eng-ops'), fin: has('platform.eng-fin') };
}
/** need：'any'（任一碼）／'todo'（工或營）／'edit'（工）。回脈絡 c（c.roles、c.actor、c.today）或錯誤 */
function engEnter_(token, need) {
  var c = apvEnter_(token);
  if (!c.ok) return c;
  c.perms = c.perms || [];
  c.roles = engRoles_(c);
  var r = c.roles;
  if (!(r.edit || r.ops || r.fin)) return engFail_('forbidden', '你沒有新店工程的權限');
  if (need === 'edit' && !r.edit) return engFail_('forbidden', '這個操作只有工程部可以做');
  if (need === 'todo' && !(r.edit || r.ops)) return engFail_('forbidden', '你沒有看待辦的權限');
  if (!engReady_()) return engNotInited_();
  c.actor = c.me ? c.me.emp : 'U:' + String(c.user.id);
  c.today = engToday_();
  var cache = {};
  c.nameOf = function (id) {
    id = engStr_(id);
    if (!id) return '';
    if (Object.prototype.hasOwnProperty.call(cache, id)) return cache[id];
    var n = id;
    if (c.byEmp[id]) n = c.byEmp[id].name || id;
    else if (id.indexOf('U:') === 0) { var f = findUserById_(id.slice(2)); if (f) n = engStr_(f.values[AUTH_USERS_COL.name]) || id; }
    cache[id] = n;
    return n;
  };
  return c;
}

// ============================================================
// 組裝 EngCalc 要的 raw（只讀 engNeeds_ 允許的表）
// ============================================================

function engSortSeq_(a, b) { return (Number(a.seq) || 0) - (Number(b.seq) || 0); }

/** 一批專案的 raw（共用同一份索引；呼叫端傳 needs＝engNeeds_(roles)） */
function engRawBuilder_(c, st, needs) {
  var owners = needs.owner ? (function () { var m = {}; st.all('eng_owners').forEach(function (o) { m[o.project_id] = o; }); return m; })() : {};
  var stations = {};
  st.all('eng_stations').forEach(function (o) { (stations[o.project_id] = stations[o.project_id] || []).push(o); });
  var todos = needs.todos ? st.byProject('eng_todos') : {};
  var changes = needs.changes ? st.byProject('eng_changes') : {};
  var bills = needs.bills ? st.byProject('eng_bills') : {};
  var diary = needs.diary ? st.byProject('eng_diary') : {};
  var hv = needs.hv ? st.byProject('eng_hv_items') : {};
  var defects = needs.hv ? st.byProject('eng_defects') : {};
  var fileMap = null;
  if (needs.changes) { fileMap = {}; st.vis('eng_files').forEach(function (o) { fileMap[o.id] = { mime: o.mime, bytes: o.bytes || 0, state: o.state }; }); }
  var docs = needs.docs ? st.vis('eng_docs') : [];
  var projUnit = {};
  return function (p) {
    var raw = { project: engPickRow_(p, ['id', 'store_name', 'unit', 'brand', 'kind', 'pm_emp', 'pm_name', 'budget', 'hv_started_at', 'note', 'void_reason', 'state', 'ver', 'test', 'last_req']) };
    raw.owner = needs.owner ? (owners[p.id] ? { name: owners[p.id].name, phone: owners[p.id].phone } : null) : null;
    raw.stations = (stations[p.id] || []).slice().sort(function (a, b) { return a.idx - b.idx; }).map(function (s) {
      return { idx: s.idx, orig: s.orig, plan: s.plan, done: s.done, late: s.late || 0, why: s.why };
    });
    raw.todos = (todos[p.id] || []).slice().sort(engSortSeq_).map(function (t) {
      return { id: t.id, seq: t.seq, dept: t.dept, text: t.text, due: t.due, anchor_idx: t.anchor_idx, offset_days: t.offset_days, done_at: t.done_at, done_by: c.nameOf(t.done_by), checker: t.checker, tpl_id: t.tpl_id, state: t.state, ver: t.ver };
    });
    raw.changes = (changes[p.id] || []).slice().sort(function (a, b) { return a.no < b.no ? -1 : a.no > b.no ? 1 : 0; }).map(function (x) {
      return { id: x.id, no: x.no, title: x.title, amount: x.amount, days: x.days || 0, vendor: x.vendor, opened_on: x.opened_on, signed_on: x.signed_on, signed_files: x.signed_files, quote_files: x.quote_files, notified_on: x.notified_on, finished_on: x.finished_on, void_reason: x.void_reason, state: x.state, ver: x.ver };
    });
    raw.bills = (bills[p.id] || []).slice().map(function (b) { return { id: b.id, billed_on: b.billed_on, amount: b.amount, note: b.note, void_reason: b.void_reason, state: b.state, ver: b.ver }; });
    raw.diary = (diary[p.id] || []).slice().map(function (d) { return { id: d.id, date: d.date, by: c.nameOf(d.created_by), trades: d.trades, note: d.note, issue: d.issue, photos: d.photos, state: d.state, ver: d.ver }; });
    raw.hvItems = (hv[p.id] || []).slice().sort(engSortSeq_).map(function (h) { return { id: h.id, seq: h.seq, area: h.area, name: h.name, result: h.result, photos: h.photos, checked_by: c.nameOf(h.checked_by), checked_at: h.checked_at, state: h.state, ver: h.ver }; });
    raw.defects = (defects[p.id] || []).slice().map(function (d) { return { id: d.id, item_id: d.item_id, text: d.text, vendor: d.vendor, due: d.due, photos: d.photos, fixed_on: d.fixed_on, fixed_photos: d.fixed_photos, closed_on: d.closed_on, closed_by: c.nameOf(d.closed_by), recheck_note: d.recheck_note, state: d.state, ver: d.ver }; });
    if (needs.docs) {
      var f = 'P:' + p.id, folders = [f];
      if (p.unit) folders.push('U:' + p.unit);
      var mine = docs.filter(function (d) { return d.state !== 'void' && folders.indexOf(d.folder) !== -1; });
      var upd = '';
      mine.forEach(function (d) { var day = engStr_(d.created_at).slice(0, 10); if (day > upd) upd = day; });
      raw.docs = { files: mine.length, updated: upd };
    } else raw.docs = { files: 0, updated: '' };
    raw.files = fileMap || {};
    return raw;
  };
}
function engPickRow_(o, keys) { var out = {}; keys.forEach(function (k) { out[k] = o[k]; }); return out; }

/** 一個專案、一個身分的畫面（寫入回傳的 project、conflict 的 current、engProjectGet） */
function engProjectView_(c, st, projectRow, opts) {
  var needs = engNeeds_(c.roles);
  var raw = engRawBuilder_(c, st, needs)(projectRow);
  return engViewProject_(c.roles, raw, c.today, opts);
}

function engGetProject_(st, id, includeVoid) {
  var p = st.find('eng_projects', engStr_(id));
  if (!p || (p.state === 'void' && !includeVoid)) return null;
  return p;
}
var ENG_MSG_NOT_FOUND = '找不到這筆資料，或它已被作廢、清除';

// ============================================================
// 寫入共通：ver／req_id、重送、回傳
// ============================================================

/** 改已存在的列：ver 必填（修正單 3）。回 null＝通過；{replay:true}＝同一次請求重送（視為已成功）；否則 conflict 回應 */
function engVerGate_(c, st, row, p, projectRow) {
  var chk = engVerCheck_(row, p.ver, engStr_(p.req_id), c.actor);   // ver 沒帶也算不符（修正單 3）
  if (chk && chk.ok) return chk.replay ? { replay: true } : null;
  var cur = projectRow ? engProjectView_(c, st, projectRow) : { ver: row.ver };
  return engFail_('conflict', '剛被別人改過，已更新成最新的', { current: cur });
}
function engOkWrite_(c, st, id, ver, projectRow, extra) {
  var data = { id: id, ver: ver };
  if (projectRow) data.project = engProjectView_(c, st, projectRow);
  if (extra) Object.keys(extra).forEach(function (k) { data[k] = extra[k]; });
  return { ok: true, data: data };
}
/** 同編號、同一人、這次沒帶 ver ＝新增類的重送（斷線重按）：回原列＋dup:true；不同人或帶了 ver 的不算 */
function engIsCreateReplay_(c, ex, p) {
  return !!ex && ex.state !== 'void' && ex.purged === '' && (p.ver === undefined || p.ver === null || p.ver === '') && ex.created_by === c.actor;
}
/** 新增類重送：同編號同人＝回原本那筆；同編號不同人（或已被清掉）＝conflict */
function engDupCreate_(c, st, table, id, projectRow) {
  var ex = st.findAny(table, id);
  if (!ex) return null;
  if (ex.purged === '' && ex.created_by === c.actor) return engOkWrite_(c, st, id, ex.ver, projectRow, { dup: true });
  return engFail_('conflict', '這個編號已被使用，請重新整理後再送一次');
}

// ---- 檔案介面（EngFiles.gs 提供 engFilesCheck_／engFilesBind_）----
function engFilesTry_(c, st, ids, kinds, boundType, boundId, projectId, folder) {
  if (!Array.isArray(ids)) ids = [];
  var seen = {}, u = [];
  ids.forEach(function (x) { x = engStr_(x); if (x && !seen[x]) { seen[x] = true; u.push(x); } });
  if (!u.length) return { ok: true, ids: [] };
  var chk = engFilesCheck_(u, c.actor, kinds);
  if (!chk || !chk.ok) return engFail_(chk && ENG_FILE_ERRORS[chk.error] ? chk.error : 'file_invalid', (chk && chk.message) || '檔案不合法');
  var b = engFilesBind_(chk.items, boundType, boundId, projectId, folder || '');
  if (!b || b.ok === false) return engFail_(b && ENG_FILE_ERRORS[b.error] ? b.error : 'file_invalid', (b && b.message) || '檔案綁定失敗');
  st.invalidate('eng_files');
  return { ok: true, ids: u };
}

/** 加盟主姓名、廠商名單（自由文字防漏的比對用）：本專案 */
function engLeakCtx_(st, projectId) {
  var owners = [], vendors = [];
  st.all('eng_owners').forEach(function (o) { if (o.project_id === projectId && o.name) owners.push(o.name); });
  st.vis('eng_changes').forEach(function (x) { if (x.project_id === projectId && x.vendor) vendors.push(x.vendor); });
  st.vis('eng_defects').forEach(function (x) { if (x.project_id === projectId && x.vendor && x.state !== 'void') vendors.push(x.vendor); });   // 缺失的廠商也算（2026-12-25）
  return { owners: owners, vendors: vendors };
}
/** 營運部看得到的文字寫入前檢查（待辦名稱、延後原因、店名）。回 null 或 ops_text_leak 錯誤 */
function engOpsLeak_(st, projectId, text, extraOwners, extraVendors) {
  var ctx = projectId ? engLeakCtx_(st, projectId) : { owners: [], vendors: [] };
  (extraOwners || []).forEach(function (n) { if (n) ctx.owners.push(n); });
  (extraVendors || []).forEach(function (n) { if (n) ctx.vendors.push(n); });
  var r = engTextLeak_(String(text), ctx);
  return r && r.ok ? null : r;
}
/** 財務部看得到的文字（變更單標題、廠商、請款備註、店名）：擋本專案加盟主姓名與電話樣式（金額不擋；修正單 2） */
function engFinLeak_(st, projectId, text, extraOwners) {
  var ctx = projectId ? engLeakCtx_(st, projectId) : { owners: [], vendors: [] };
  (extraOwners || []).forEach(function (n) { if (n) ctx.owners.push(n); });
  var r = engFinTextLeak_(String(text), { owners: ctx.owners });
  return r && r.ok ? null : r;
}
/** 防漏被擋時指出是哪一格（只有工程部打得到這些寫入；訊息只講「哪一格、哪一類」，不回被擋的那段字或名字）。
 *  field：store_name／todo.text／why／change.title／vendor／defect.vendor／bill.note／owner.name；正向檢查的訊息在這裡補成白話，反向檢查（hits）保留 EngCalc 原訊息 */
var ENG_LEAK_LABELS = { store_name: '店名', 'todo.text': '待辦名稱', why: '延後原因', 'change.title': '變更單標題', vendor: '廠商', 'defect.vendor': '缺失的廠商', 'bill.note': '請款備註', 'owner.name': '加盟主姓名' };
var ENG_LEAK_WHAT = { amount: '金額', phone: '電話', owner: '加盟主的名字', vendor: '廠商名' };
function engLeakAt_(err, field) {
  if (!err || err.ok !== false || (err.error !== 'ops_text_leak' && err.error !== 'fin_text_leak')) return err;
  err.field = field;
  if (!err.hits) {
    var who = err.error === 'fin_text_leak' ? '財務部' : '營運部';
    var what = ENG_LEAK_WHAT[err.hit] || (err.error === 'fin_text_leak' ? '加盟主的名字或電話' : '金額、電話、廠商或加盟主的名字');
    err.message = '『' + (ENG_LEAK_LABELS[field] || field) + '』裡不能寫' + what + '（' + who + '看得到這一格）';
  }
  return err;
}
/** 一個專案的完整 raw（工的視野；反向掃用）。storeName 有給就用它取代現在的店名（同一次存檔要改店名時） */
function engRawFull_(c, st, proj, storeName) {
  var raw = engRawBuilder_(c, st, engNeeds_({ edit: true }))(proj);
  if (storeName !== undefined) raw.project.store_name = storeName;
  return raw;
}
/** 反向掃（修正單 1b）：新的廠商名或加盟主姓名，不能已經出現在營運部看得到的文字（待辦名稱、延後原因、店名）。命中回 ops_text_leak（hits 說明是哪一段） */
function engScanOpsTexts_(c, st, projectRow, names, storeName) {
  var items = engOpsTexts_(engRawFull_(c, st, projectRow, storeName));
  for (var i = 0; i < names.length; i++) { var r = engReverseLeak_(names[i], items, 'ops_text_leak'); if (!r.ok) return r; }
  return null;
}
/** 反向掃（修正單 2）：新的加盟主姓名不能已經出現在財務部看得到的文字（變更單標題、廠商、已請款備註、店名）。命中回 fin_text_leak */
function engScanFinTexts_(c, st, projectRow, names, storeName) {
  var items = engFinTexts_(engRawFull_(c, st, projectRow, storeName));
  for (var i = 0; i < names.length; i++) { var r = engReverseLeak_(names[i], items, 'fin_text_leak'); if (!r.ok) return r; }
  return null;
}

// ============================================================
// engSetup（只有 role admin）：建 15 張表（只補不覆蓋）、空範本放 14 項、tpl_ver。不補任何權限規則
// ============================================================

function handleEngSetup_(token) {
  var sess = authResolveSession_(token);
  if (!sess.ok) return engFail_('unauthorized', sess.error);
  if (String(sess.user.role) !== 'admin') return engFail_('forbidden', '只有系統管理者可以初始化');
  return engWithLock_(function () {
    try {
      var ss = SpreadsheetApp.getActive(), created = [];
      ENG_SHEET_ORDER.forEach(function (n) {
        if (!ss.getSheetByName(n)) created.push(n);
        stfEnsureSheet_(ss, n, engHeaders_(n), []);
      });
      var st = engStore_();
      var by = 'U:' + String(sess.user.id), seeded = 0;
      if (st.all('eng_tpl').length === 0) {
        var taken = {};
        ENG_TPL_SEED.forEach(function (t, i) {
          st.add('eng_tpl', { id: engNewId_('EK', taken), seq: i + 1, text: t[0], dept: t[1], anchor_idx: t[2], offset_days: t[3], state: 'active' });
          seeded++;
        });
      }
      if (!engSetting_(st, 'tpl_ver')) st.add('eng_settings', { key: 'tpl_ver', value: 'tpl-v1', updated_by: by, updated_at: engNowIso_() });
      return { ok: true, data: { created: created, tplSeeded: seeded, permAdded: [] } };
    } catch (e) { return engFail_('bad_request', String(e && e.message || e)); }
  });
}

// ============================================================
// 讀取
// ============================================================

/** 這個人是不是工程部（部門代號 eng，含兼任 extra_depts）的在職同仁 */
function engIsEngPerson_(p) {
  return p.status === 'active' && !!p.emp && !!p.name && (p.dept === 'eng' || (p.extra || []).indexOf('eng') !== -1);
}
/** eng_settings 裡存成 JSON 陣列字串的員工編號清單（pm_extra、pm_hidden）；壞掉或沒有＝空陣列，去重 */
function engSettingList_(st, key) {
  var s = engSetting_(st, key), out = [];
  if (!s || !s.value) return out;
  try {
    var a = JSON.parse(String(s.value));
    if (Array.isArray(a)) a.forEach(function (e) { e = engStr_(e); if (e && out.indexOf(e) === -1) out.push(e); });
  } catch (e) { /* 壞掉當空 */ }
  return out;
}
/**
 * 負責工程師的有效名單 [{emp, name}]＝（工程部在職同仁 ∪ pm_extra）− pm_hidden，且人員狀態為在職（emp 一律字串）。
 * 沒給 st（單元測試用）＝只算工程部在職同仁，不看手動加入與移除。名單順序跟著同仁名單。
 */
function engStaffList_(c, st) {
  var extra = st ? engSettingList_(st, 'pm_extra') : [], hidden = st ? engSettingList_(st, 'pm_hidden') : [];
  var out = [];
  (c.people || []).forEach(function (p) {
    if (p.status !== 'active' || !p.emp || !p.name) return;
    var emp = String(p.emp);
    if (hidden.indexOf(emp) !== -1) return;
    if (engIsEngPerson_(p) || extra.indexOf(emp) !== -1) out.push({ emp: emp, name: String(p.name) });
  });
  return out;
}
function engStaffHas_(list, emp) { return list.some(function (x) { return x.emp === emp; }); }
/** 主管管理名單用：全公司在職同仁（只給員工編號、姓名、部門名、是否屬工程部）＋手動加入／移除清單 */
function engPmAdminInfo_(c, st) {
  var cands = [];
  (c.people || []).forEach(function (p) {
    if (p.status !== 'active' || !p.emp || !p.name) return;
    var d = c.org && c.org.dept ? c.org.dept[p.dept] : null;
    cands.push({ emp: String(p.emp), name: String(p.name), dept: (d && d.name) || p.dept || '', inEng: engIsEngPerson_(p) });
  });
  return { candidates: cands, extra: engSettingList_(st, 'pm_extra'), hidden: engSettingList_(st, 'pm_hidden') };
}
/** 開始正式使用的日期 YYYY-MM-DD（台北）：新的記在 live_at；沒有 live_at 的舊資料用 live 那一列的更新時間 */
function engLiveAt_(st) {
  if (!engLive_(st)) return '';
  var a = engSetting_(st, 'live_at');
  if (a && engDateOk_(String(a.value))) return String(a.value);
  var l = engSetting_(st, 'live'), ms = l ? Date.parse(String(l.updated_at)) : NaN;
  if (isNaN(ms)) return '';
  var t = apvTaipei_(ms);
  return t.y + '-' + t.m + '-' + t.d;
}

function handleEngMe_(token, payload) {
  var c = engEnter_(token, 'any');
  if (!c.ok) return c;
  var st = engStore_();
  var r = c.roles;
  var info = {
    today: c.today, roles: { edit: r.edit, ops: r.ops, fin: r.fin }, isAdmin: !!c.isAdmin, canUpload: r.edit, live: engLive_(st), liveAt: engLiveAt_(st),
    stations: ENG_STATION_NAMES.slice(), depts: ENG_DEPTS.map(function (d) { return { code: d.code, name: d.name }; }),
    trades: ENG_TRADES.slice(), docCats: ENG_DOC_CATS.map(function (d) { return { code: d.code, name: d.name }; }),
    limits: { partBytes: 184320, photoMax: 184320, docMax: 20971520 }
  };
  if (r.edit) info.staff = engStaffList_(c, st);   // 負責工程師選單用；營、財不算也不給（ENG_FIELDS.me 只有工有 staff）
  if (r.edit) info.hvList = engHvTplRead_(st).items;   // 「先看點交清單」用：開始點交時會建的預設項目（目前的預設清單；營、財不給）
  var data = engViewMe_(c.roles, info);   // 營、財不給 trades、docCats、limits，canUpload＝false（修正單 10；由 EngCalc 裁）
  if (!data) return engFail_('forbidden', '你沒有新店工程的權限');
  // 主管管理負責工程師名單用：帶 pmAdmin:1 而且有工程部身分才給（營、財帶了也沒有這個鍵）
  var pa = payload && payload.pmAdmin;
  if (r.edit && (pa === 1 || pa === '1' || pa === true)) data.pmAdmin = engPmAdminInfo_(c, st);
  return { ok: true, data: data };
}

/** 全部沒清掉的專案的 raw（依身分只讀允許的表）；includeVoid＝連作廢的也要 */
function engAllRaws_(c, st, includeVoid) {
  var build = engRawBuilder_(c, st, engNeeds_(c.roles));
  return st.vis('eng_projects').filter(function (p) { return includeVoid || p.state !== 'void'; }).map(build);
}

function handleEngProjectList_(token, payload) {
  var c = engEnter_(token, 'any');
  if (!c.ok) return c;
  var st = engStore_();
  var filter = engStr_(payload && payload.filter) === 'done' ? 'done' : 'live';
  var v = engViewList_(c.roles, engAllRaws_(c, st, false), c.today, { filter: filter });
  if (!v) return engFail_('forbidden', '你沒有新店工程的權限');
  return { ok: true, data: v };
}

function handleEngProjectGet_(token, payload) {
  var c = engEnter_(token, 'any');
  if (!c.ok) return c;
  var st = engStore_();
  var inc = !!(c.roles.edit && payload && payload.include_void === true);
  var p = engGetProject_(st, payload && payload.id, inc);
  if (!p) return engFail_('not_found', ENG_MSG_NOT_FOUND);
  var v = engProjectView_(c, st, p, { includeVoid: inc });
  if (!v) return engFail_('forbidden', '你沒有新店工程的權限');
  return { ok: true, data: v };
}

function handleEngTodoList_(token, payload) {
  var c = engEnter_(token, 'todo');
  if (!c.ok) return c;
  payload = payload || {};
  var st = engStore_();
  var opts = { include_done: payload.include_done === true };
  var dept = engStr_(payload.dept);
  if (dept) {
    if (!ENG_DEPTS.some(function (d) { return d.code === dept; })) return engFail_('bad_dept', '部門代號不對');
    opts.dept = dept;
  }
  var v = engViewTodoList_(c.roles, engAllRaws_(c, st, false), c.today, opts);
  if (!v) return engFail_('forbidden', '你沒有看待辦的權限');
  return { ok: true, data: v };
}

function engDeptLabel_(code) { var n = code; ENG_DEPTS.forEach(function (x) { if (x.code === code) n = x.name; }); return n; }
function engTplItemOut_(t) {
  var anchor = t.anchor_idx, off = t.offset_days || 0, rule = '';
  if (anchor) rule = ENG_STATION_NAMES[anchor - 1] + (off === 0 ? ' 當天' : (off < 0 ? ' 前 ' : ' 後 ') + Math.abs(off) + ' 天');
  return { id: t.id, text: t.text, dept: engDeptLabel_(t.dept), deptCode: t.dept, anchorIdx: anchor, offset: off, rule: rule };
}
function engTplActive_(st) { return st.all('eng_tpl').filter(function (t) { return t.state === 'active'; }).sort(engSortSeq_); }
function engTplVer_(st) { var s = engSetting_(st, 'tpl_ver'); return s ? String(s.value) : 'tpl-v1'; }

function handleEngTplGet_(token) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  var st = engStore_();
  return { ok: true, data: { ver: engTplVer_(st), items: engTplActive_(st).map(engTplItemOut_) } };
}

// ---- 文件圖面 ----
function engUnits_(c) {
  var out = [], org = c.org;
  (org.list && org.list.unit ? org.list.unit : Object.keys(org.unit)).forEach(function (u) {
    var code = typeof u === 'string' ? u : u.code;
    var d = org.unit[code];
    if (!d || d.active === false || (d.ladder || 'store') !== 'store') return;
    if (['mzt', 'mala', 'yiwu'].indexOf(d.parent) === -1) return;
    out.push({ code: code, name: d.name || code, brand: d.parent });
  });
  return out;
}
function engBrandName_(c, code) { return ENG_BRANDS[code] || (c.org.brand && c.org.brand[code] && c.org.brand[code].name) || code; }
function engDocType_(f) { var e = f ? engStr_(f.ext).toLowerCase() : ''; return e === 'pdf' ? 'PDF' : e === 'png' ? 'PNG' : e ? 'JPG' : ''; }

function handleEngDocFolders_(token) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  var st = engStore_();
  var docs = st.vis('eng_docs').filter(function (d) { return d.state !== 'void'; });
  var stat = function (folders) {
    var n = 0, upd = '';
    docs.forEach(function (d) { if (folders.indexOf(d.folder) !== -1) { n++; var day = engStr_(d.created_at).slice(0, 10); if (day > upd) upd = day; } });
    return { files: n, updated: upd };
  };
  var folders = [], linked = {};
  st.vis('eng_projects').forEach(function (p) {
    if (p.state === 'void') return;
    var fs = ['P:' + p.id];
    if (p.unit) { fs.push('U:' + p.unit); linked['U:' + p.unit] = true; }
    var s = stat(fs);
    folders.push({ folder: 'P:' + p.id, store: p.store_name, brand: engBrandName_(c, p.brand), note: '新店', files: s.files, updated: s.updated });
  });
  engUnits_(c).forEach(function (u) {
    if (linked['U:' + u.code]) return;
    var s = stat(['U:' + u.code]);
    folders.push({ folder: 'U:' + u.code, store: u.name, brand: engBrandName_(c, u.brand), note: '營業中', files: s.files, updated: s.updated });
  });
  return { ok: true, data: { folders: folders } };
}

/** 資料夾 → {folder, name, projectId, folders:[要收的資料夾字串]}；找不到回 null（連到專案的門市資料夾併進專案資料夾） */
function engResolveFolder_(c, st, folder) {
  folder = engStr_(folder);
  if (/^P:/.test(folder)) {
    var p = engGetProject_(st, folder.slice(2));
    if (!p) return null;
    return { folder: folder, name: p.store_name, projectId: p.id, folders: p.unit ? [folder, 'U:' + p.unit] : [folder] };
  }
  if (/^U:/.test(folder)) {
    var code = folder.slice(2), hit = null;
    engUnits_(c).forEach(function (u) { if (u.code === code) hit = u; });
    if (!hit) return null;
    return { folder: folder, name: hit.name, projectId: '', folders: [folder] };
  }
  return null;
}

function handleEngDocList_(token, payload) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  var st = engStore_();
  var f = engResolveFolder_(c, st, payload && payload.folder);
  if (!f) return engFail_('not_found', ENG_MSG_NOT_FOUND);
  var files = {};
  st.vis('eng_files').forEach(function (o) { files[o.id] = o; });
  var groups = {}, order = [];
  st.vis('eng_docs').forEach(function (d) {
    if (d.state === 'void' || f.folders.indexOf(d.folder) === -1) return;
    if (!groups[d.group_id]) { groups[d.group_id] = []; order.push(d.group_id); }
    groups[d.group_id].push(d);
  });
  var cats = ENG_DOC_CATS.map(function (cat) { return { cat: cat.code, name: cat.name, docs: [] }; });
  order.forEach(function (g) {
    var vs = groups[g].slice().sort(function (a, b) { return b.ver_no - a.ver_no; });
    var out = function (d) {
      var fr = files[d.file_id];
      return { id: d.id, title: d.title, ver: d.ver_no, dver: d.ver, date: engStr_(d.created_at).slice(0, 10), by: c.nameOf(d.created_by), type: engDocType_(fr), bytes: fr ? fr.bytes || 0 : 0, why: d.note, fileId: d.file_id };
    };
    var bucket = null;
    cats.forEach(function (x) { if (x.cat === vs[0].cat) bucket = x; });
    if (!bucket) return;
    bucket.docs.push({ group: g, current: out(vs[0]), olds: vs.slice(1).map(function (d) { return { id: d.id, ver: d.ver_no, dver: d.ver, date: engStr_(d.created_at).slice(0, 10), fileId: d.file_id }; }) });
  });
  return { ok: true, data: { folder: f.folder, name: f.name, cats: cats } };
}

// ---- 首頁提醒 ----
function handleEngAlerts_(token) {
  var c = engEnter_(token, 'any');
  if (!c.ok) return c;
  var st = engStore_();
  var views = [];
  var build = engRawBuilder_(c, st, engNeeds_(c.roles));
  st.vis('eng_projects').forEach(function (p) {
    if (p.state === 'void') return;
    var raw = build(p);
    if (!engIsLive_(raw)) return;
    var v = engViewProject_(c.roles, raw, c.today);
    if (v) views.push(v);
  });
  var r = engAlerts_(c.roles, views, c.today);
  if (!r) return engFail_('forbidden', '你沒有新店工程的權限');
  return { ok: true, data: r };
}

// ---- 操作紀錄（工） ----
function handleEngHistory_(token, payload) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  payload = payload || {};
  var st = engStore_();
  var p = engGetProject_(st, payload.project_id, true);
  if (!p) return engFail_('not_found', ENG_MSG_NOT_FOUND);
  var limit = engInt_(payload.limit);
  if (limit === null || limit < 1) limit = 50;
  if (limit > ENG_LOG_LIMIT_MAX) limit = ENG_LOG_LIMIT_MAX;
  var no = {};
  st.vis('eng_changes').forEach(function (x) { if (x.project_id === p.id) no[x.id] = '變更單 ' + x.no; });
  var items = [];
  st.all('eng_log').forEach(function (l) {
    if (l.project_id !== p.id) return;
    items.push({ at: l.at, by: c.nameOf(l.by), action: l.action, target: no[l.target_id] || l.target_id, summary: l.summary });
  });
  st.all('eng_delays').forEach(function (d) {
    if (d.project_id !== p.id) return;
    items.push({ at: d.at, by: c.nameOf(d.by), action: d.kind === 'done' ? 'engStationDone' : 'engStationPlan', target: ENG_STATION_NAMES[d.idx - 1] || String(d.idx),
      summary: d.before + ' → ' + d.after + '（' + (d.days > 0 ? '+' : '') + d.days + ' 天）' + (d.reason ? '：' + d.reason : '') });
  });
  items.sort(function (a, b) { return a.at < b.at ? 1 : a.at > b.at ? -1 : 0; });
  return { ok: true, data: { items: items.slice(0, limit) } };
}

// ============================================================
// 專案、站點（延後連動）、待辦、範本
// ============================================================

var ENG_BRAND_CODES = ['mzt', 'mala', 'yiwu'];
var ENG_KINDS = ['加盟店', '直營店'];

function engPhoneOk_(s) { return typeof s === 'string' && /^[0-9+\-() ]{6,20}$/.test(s); }
function engUnitOk_(c, unit) { return unit === '' || !!(c.org.unit && c.org.unit[unit]); }
function engDeptCodeOk_(code) { return ENG_DEPTS.some(function (d) { return d.code === code; }); }
function engStationsOf_(st, pid) {
  return st.all('eng_stations').filter(function (s) { return s.project_id === pid; }).sort(function (a, b) { return a.idx - b.idx; });
}
function engStationsPlain_(rows) {
  return rows.map(function (s) { return { idx: s.idx, orig: s.orig, plan: s.plan, done: s.done, late: s.late || 0, why: s.why }; });
}
function engTodosOf_(st, pid) { return st.vis('eng_todos').filter(function (t) { return t.project_id === pid; }); }
function engPlansOk_(plans) {
  if (!Array.isArray(plans) || plans.length !== 8) return engFail_('bad_request', '八站的預計日要填滿');
  for (var i = 0; i < 8; i++) {
    if (!engDateOk_(plans[i])) return engFail_('bad_request', '第 ' + (i + 1) + ' 站的日期格式錯誤');
    if (i > 0 && plans[i] < plans[i - 1]) return engFail_('station_order', '第 ' + (i + 1) + ' 站不能早於前一站');
  }
  return null;
}
function engOwnerIn_(o) {
  if (o === undefined || o === null) return { ok: true, owner: null };
  if (typeof o !== 'object' || Array.isArray(o)) return engFail_('bad_request', '加盟主資料格式錯誤');
  var name = engStr_(o.name), phone = engStr_(o.phone);
  if (!name || engTextLen_(name) > 30) return engFail_('bad_request', '加盟主姓名要 1～30 字');
  if (phone && !engPhoneOk_(phone)) return engFail_('bad_request', '加盟主電話格式錯誤');
  return { ok: true, owner: { name: name, phone: phone } };
}

function handleEngProjectCreate_(token, p) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  p = p || {};
  var id = engStr_(p.id), name = engStr_(p.store_name), brand = engStr_(p.brand), kind = engStr_(p.kind), unit = engStr_(p.unit), pm = engStr_(p.pm_emp);
  if (!engIdOk_('EP', id)) return engFail_('bad_request', '專案編號格式錯誤');
  if (!name || engTextLen_(name) > 40) return engFail_('bad_request', '店名要 1～40 字');
  if (ENG_BRAND_CODES.indexOf(brand) === -1) return engFail_('bad_request', '品牌錯誤');
  if (ENG_KINDS.indexOf(kind) === -1) return engFail_('bad_request', '種類錯誤');
  var am = engAmountCheck_('budget', p.budget);
  if (!am.ok) return am;
  if (!engUnitOk_(c, unit)) return engFail_('bad_request', '門市代號不存在');
  if (pm && !c.byEmp[pm]) return engFail_('bad_request', '找不到負責工程師', { field: 'pm_emp' });
  var ow = engOwnerIn_(p.owner);
  if (!ow.ok) return ow;
  var perr = engPlansOk_(p.plans);
  if (perr) return perr;
  var plans = p.plans.slice();
  return engWithLock_(function () {
    var st = engStore_();
    var dup = engDupCreate_(c, st, 'eng_projects', id, null);
    if (dup) { if (dup.ok) dup.data.project = engProjectView_(c, st, st.find('eng_projects', id)); return dup; }
    if (pm && !engStaffHas_(engStaffList_(c, st), pm)) return engFail_('bad_request', '找不到負責工程師', { field: 'pm_emp' });   // 要在有效名單內（可用「管理名單」加人）
    var ownerName = ow.owner && kind === '加盟店' ? ow.owner.name : '';
    var le = engOpsLeak_(st, '', name, [ownerName], []);
    if (le) return engLeakAt_(le, 'store_name');
    var fe = engFinLeak_(st, '', name, [ownerName]);
    if (fe) return engLeakAt_(fe, 'store_name');
    var tplItems = p.use_tpl === true ? engTplActive_(st) : [];
    var todoRows = [];
    var taken = {};
    st.all('eng_todos').forEach(function (t) { taken[t.id] = true; });
    for (var i = 0; i < tplItems.length; i++) {
      var t = tplItems[i];
      var l2 = engOpsLeak_(st, '', t.text, [ownerName], []);
      if (l2) return engLeakAt_(l2, l2.hit === 'owner' ? 'owner.name' : 'todo.text');   // 範本項目含加盟主姓名：要改的是姓名那一格
      var anchor = t.anchor_idx || null;
      todoRows.push({ id: engNewId_('ET', taken), project_id: id, seq: i + 1, dept: t.dept, text: t.text, anchor_idx: anchor, offset_days: anchor ? (t.offset_days || 0) : null,
        due: anchor ? engAddDays_(plans[anchor - 1], t.offset_days || 0) : plans[7], done_at: '', done_by: '', checker: 'eng', tpl_id: t.id });
    }
    var proj = { id: id, store_name: name, unit: unit, brand: brand, kind: kind, pm_emp: pm, pm_name: pm ? (c.byEmp[pm].name || pm) : '', budget: p.budget, hv_started_at: '', note: '', void_reason: '' };
    engStampNew_(c, st, proj, 'active');
    st.add('eng_projects', proj);
    if (ownerName) st.add('eng_owners', { project_id: id, name: ow.owner.name, phone: ow.owner.phone, updated_by: c.actor, updated_at: engNowIso_() });
    for (var k = 0; k < 8; k++) st.add('eng_stations', { project_id: id, idx: k + 1, orig: plans[k], plan: plans[k], done: '', late: 0, why: '', updated_by: c.actor, updated_at: engNowIso_() });
    todoRows.forEach(function (o) { engStampNew_(c, st, o, 'active'); st.add('eng_todos', o); });
    engLog_(st, c, 'engProjectCreate', id, id, '新增新店專案' + (todoRows.length ? '，帶入 ' + todoRows.length + ' 項待辦' : ''));
    return engOkWrite_(c, st, id, proj.ver, proj);
  });
}

function handleEngProjectSave_(token, p) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  p = p || {};
  var has = function (k) { return Object.prototype.hasOwnProperty.call(p, k); };
  var v = {};
  if (has('store_name')) { v.store_name = engStr_(p.store_name); if (!v.store_name || engTextLen_(v.store_name) > 40) return engFail_('bad_request', '店名要 1～40 字'); }
  if (has('unit')) { v.unit = engStr_(p.unit); if (!engUnitOk_(c, v.unit)) return engFail_('bad_request', '門市代號不存在'); }
  if (has('brand')) { v.brand = engStr_(p.brand); if (ENG_BRAND_CODES.indexOf(v.brand) === -1) return engFail_('bad_request', '品牌錯誤'); }
  if (has('kind')) { v.kind = engStr_(p.kind); if (ENG_KINDS.indexOf(v.kind) === -1) return engFail_('bad_request', '種類錯誤'); }
  if (has('pm_emp')) { v.pm_emp = engStr_(p.pm_emp); if (v.pm_emp && !c.byEmp[v.pm_emp]) return engFail_('bad_request', '找不到負責工程師', { field: 'pm_emp' }); }
  if (has('budget')) { var am = engAmountCheck_('budget', p.budget); if (!am.ok) return am; v.budget = p.budget; }
  var ow = null;
  if (has('owner')) { ow = engOwnerIn_(p.owner); if (!ow.ok) return ow; if (!ow.owner) return engFail_('bad_request', '加盟主資料不能清空'); }
  if (has('origs')) { var oe = engPlansOk_(p.origs); if (oe) return oe; }
  var reason = engStr_(p.reason);
  return engWithLock_(function () {
    var st = engStore_();
    var proj = engGetProject_(st, p.id);
    if (!proj) return engFail_('not_found', ENG_MSG_NOT_FOUND);
    var g = engVerGate_(c, st, proj, p, proj);
    if (g) return g.replay ? engOkWrite_(c, st, proj.id, proj.ver, proj, { dup: true }) : g;
    // 負責工程師要在有效名單內；沒改負責人（等於原本的）就不檢查，免得原負責人被移除或離職後其他欄位存不了
    if (has('pm_emp') && v.pm_emp && v.pm_emp !== proj.pm_emp && !engStaffHas_(engStaffList_(c, st), v.pm_emp)) return engFail_('bad_request', '找不到負責工程師', { field: 'pm_emp' });
    var bg = has('budget') ? engBudgetGate_(proj.budget, v.budget, reason) : { ok: true, changed: false };   // 改原預算要帶原因（修正單 15）
    if (!bg.ok) return bg;
    var ownerRow = null;
    st.all('eng_owners').forEach(function (o) { if (o.project_id === proj.id) ownerRow = o; });
    var kind = has('kind') ? v.kind : proj.kind;
    var newOwnerName = ow && kind === '加盟店' ? ow.owner.name : '';
    var oldOwnerName = ownerRow ? ownerRow.name : '';
    // 自由文字防漏（修正單 1、2）：新店名要過營、財的檢查；新加盟主姓名反向掃營、財看得到的文字
    if (has('store_name') && v.store_name !== proj.store_name) {
      var le = engOpsLeak_(st, proj.id, v.store_name, [newOwnerName], []);
      if (le) return engLeakAt_(le, 'store_name');
      var fe = engFinLeak_(st, proj.id, v.store_name, [newOwnerName]);
      if (fe) return engLeakAt_(fe, 'store_name');
    }
    if (newOwnerName && newOwnerName !== oldOwnerName) {
      var se = engScanOpsTexts_(c, st, proj, [newOwnerName], has('store_name') ? v.store_name : undefined);
      if (se) return engLeakAt_(se, 'owner.name');
      var sf = engScanFinTexts_(c, st, proj, [newOwnerName], has('store_name') ? v.store_name : undefined);
      if (sf) return engLeakAt_(sf, 'owner.name');
    }
    // 所有會回錯誤的檢查都在第一個寫入之前（回錯誤時一格都不能寫）
    if (has('origs') && st.all('eng_delays').some(function (d) { return d.project_id === proj.id; })) return engFail_('bad_state', '已經有延後紀錄，原訂日不能再改');
    if (bg.changed) {   // 預估總額不能變成負的
      var ch = st.vis('eng_changes').filter(function (x) { return x.project_id === proj.id; });
      var bl = st.vis('eng_bills').filter(function (x) { return x.project_id === proj.id; });
      if (engSum_(v.budget, ch.map(engChangePlain_), bl.map(engBillPlain_)).est < 0) return engFail_('bad_amount', '改完後預估總額會是負的，請先確認變更單');
    }
    // 改對應門市：掛在這個專案的加盟店費用會跟著換店。已列在確認過的對帳單 → 擋下；在草稿裡 → 專案存好後搬到正確的店（EngFee.gs）
    var rb = has('unit') && v.unit !== proj.unit ? engFeeRebindCheck_(c, st, proj, v.unit) : { ok: true, drafts: [] };
    if (!rb.ok) return rb;
    var now = engNowIso_(), sum = [];
    if (bg.changed) {
      sum.push('原預算 ' + engMoney_(proj.budget) + ' → ' + engMoney_(v.budget) + '（' + reason + '）');
      proj.budget = v.budget;
    }
    ['store_name', 'unit', 'brand', 'kind'].forEach(function (k) { if (has(k) && v[k] !== proj[k]) { sum.push(k + ' 改為 ' + v[k]); proj[k] = v[k]; } });
    if (has('pm_emp') && v.pm_emp !== proj.pm_emp) { proj.pm_emp = v.pm_emp; proj.pm_name = v.pm_emp ? (c.byEmp[v.pm_emp].name || v.pm_emp) : ''; sum.push('負責工程師改為 ' + (proj.pm_name || '（無）')); }
    if (ow && kind === '加盟店' && (!ownerRow || ownerRow.name !== ow.owner.name || ownerRow.phone !== ow.owner.phone)) {
      if (ownerRow) { ownerRow.name = ow.owner.name; ownerRow.phone = ow.owner.phone; ownerRow.updated_by = c.actor; ownerRow.updated_at = now; st.save('eng_owners', ownerRow); }
      else st.add('eng_owners', { project_id: proj.id, name: ow.owner.name, phone: ow.owner.phone, updated_by: c.actor, updated_at: now });
      sum.push('更新加盟主資料');
    }
    if (has('origs')) {
      var rows = engStationsOf_(st, proj.id);
      // 已完成的站只改原訂日、預計日不動：預計日是「標完成當時對照的日子」，取消完成要用它算回晚的天數（2026-12-25 第四輪，審查 NOTE 3）
      rows.forEach(function (s) { s.orig = p.origs[s.idx - 1]; if (!s.done) s.plan = p.origs[s.idx - 1]; s.updated_by = c.actor; s.updated_at = now; st.save('eng_stations', s); });
      engTodosOf_(st, proj.id).forEach(function (t) {
        if (t.state === 'void' || t.done_at || !t.anchor_idx) return;
        t.due = engAddDays_(p.origs[t.anchor_idx - 1], t.offset_days || 0);
        engStampUpd_(c, t, ''); st.save('eng_todos', t);
      });
      sum.push('改原訂日');
    }
    engStampUpd_(c, proj, p.req_id);
    st.save('eng_projects', proj);
    engLog_(st, c, 'engProjectSave', proj.id, proj.id, sum.join('；') || '儲存');
    var moves = rb.drafts.length ? engFeeRebind_(c, st, proj, rb.drafts) : [];
    return engOkWrite_(c, st, proj.id, proj.ver, proj, moves.length ? { feeMoves: moves } : null);
  });
}

function handleEngProjectVoid_(token, p) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  p = p || {};
  var reason = engStr_(p.reason);
  if (!reason || engTextLen_(reason) > ENG_REASON_MAX) return engFail_('reason_required', '作廢要寫原因（1～' + ENG_REASON_MAX + ' 字）');
  return engWithLock_(function () {
    var st = engStore_();
    var proj = engGetProject_(st, p.id);
    if (!proj) return engFail_('not_found', ENG_MSG_NOT_FOUND);
    var g = engVerGate_(c, st, proj, p, proj);
    if (g) return g.replay ? engOkWrite_(c, st, proj.id, proj.ver, null, { dup: true }) : g;
    var fb = engFeeProjVoidCheck_(c, st, proj);   // 費用還在有效對帳單裡 → 擋下（EngFee.gs）；在第一個寫入之前
    if (fb) return fb;
    proj.state = 'void'; proj.void_reason = reason;
    engStampUpd_(c, proj, p.req_id);
    st.save('eng_projects', proj);
    engLog_(st, c, 'engProjectVoid', proj.id, proj.id, '作廢專案：' + reason);
    return { ok: true, data: { id: proj.id, ver: proj.ver } };
  });
}

// ---- 站點：改預計日、標完成（連動全在 EngCalc.engShift_；這裡只套用它回的結果）----
function engHandoverOf_(st, proj) {
  var items = st.vis('eng_hv_items').filter(function (h) { return h.project_id === proj.id && h.state !== 'void'; });
  var defects = st.vis('eng_defects').filter(function (d) { return d.project_id === proj.id && d.state !== 'void'; });
  return engHandoverState_(proj.hv_started_at, items, defects);
}
function engStationOp_(token, p, kind) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  p = p || {};
  var idx = engInt_(p.idx);
  if (idx === null || idx < 1 || idx > 8) return engFail_('bad_request', '站別錯誤');
  var value = kind === 'plan' ? p.plan : (p.done === null || p.done === undefined ? '' : p.done);
  if (typeof value !== 'string' || (value !== '' && !engDateOk_(value))) return engFail_('bad_request', '日期格式錯誤');
  if (kind === 'plan' && value === '') return engFail_('bad_request', '預計日不能空白');
  var reason = engStr_(p.reason);
  return engWithLock_(function () {
    var st = engStore_();
    var proj = engGetProject_(st, p.project_id);
    if (!proj) return engFail_('not_found', ENG_MSG_NOT_FOUND);
    var g = engVerGate_(c, st, proj, p, proj);
    if (g) return g.replay ? engOkWrite_(c, st, proj.id, proj.ver, proj, { dup: true }) : g;
    var rows = engStationsOf_(st, proj.id);
    if (rows.length !== 8) return engFail_('not_found', ENG_MSG_NOT_FOUND);
    var todos = engTodosOf_(st, proj.id);
    var op = { kind: kind, idx: idx, value: value, reason: reason, leak: engLeakCtx_(st, proj.id) };
    if (kind === 'done' && idx === 5) op.handoverState = engHandoverOf_(st, proj);
    var r = engShift_(engStationsPlain_(rows), todos.map(function (t) {
      return { id: t.id, due: t.due, anchor_idx: t.anchor_idx, offset_days: t.offset_days, done_at: t.done_at, state: t.state };
    }), op, c.today);
    if (!r || !r.ok) return engLeakAt_(r, 'why');
    if (r.noop) return engOkWrite_(c, st, proj.id, proj.ver, proj);
    var now = engNowIso_();
    // 先寫只追加的紀錄，再改列
    if (r.delay) {
      st.add('eng_delays', { id: engNewId_('EY', null), project_id: proj.id, idx: r.delay.idx, kind: r.delay.kind, before: r.delay.before, after: r.delay.after, days: r.delay.days,
        reason: r.delay.reason, moved: r.delay.moved, by: c.actor, at: now });
    }
    var byIdx = {};
    rows.forEach(function (s) { byIdx[s.idx] = s; });
    (r.stations || []).forEach(function (x) {
      var s = byIdx[x.idx];
      Object.keys(x.set || {}).forEach(function (k) { s[k] = x.set[k]; });
      s.updated_by = c.actor; s.updated_at = now;
      st.save('eng_stations', s);
    });
    var byId = {};
    todos.forEach(function (t) { byId[t.id] = t; });
    (r.todos || []).forEach(function (x) {
      var t = byId[x.id];
      if (!t) return;
      Object.keys(x.set || {}).forEach(function (k) { t[k] = x.set[k]; });
      engStampUpd_(c, t, '');
      st.save('eng_todos', t);
    });
    engStampUpd_(c, proj, p.req_id);
    st.save('eng_projects', proj);
    var label = ENG_STATION_NAMES[idx - 1];
    engLog_(st, c, kind === 'plan' ? 'engStationPlan' : 'engStationDone', proj.id, proj.id,
      kind === 'plan' ? label + ' 預計日改為 ' + value + (reason ? '（' + reason + '）' : '') : (value ? label + ' 標完成 ' + value : label + ' 取消完成'));
    return engOkWrite_(c, st, proj.id, proj.ver, proj);
  });
}
function handleEngStationPlan_(token, p) { return engStationOp_(token, p, 'plan'); }
function handleEngStationDone_(token, p) { return engStationOp_(token, p, 'done'); }

// ---- 待辦 ----

function handleEngTodoSave_(token, p) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  p = p || {};
  var has = function (k) { return Object.prototype.hasOwnProperty.call(p, k); };
  var id = engStr_(p.id), text = engStr_(p.text), dept = engStr_(p.dept), due = engStr_(p.due);
  if (!engIdOk_('ET', id)) return engFail_('bad_request', '待辦編號格式錯誤');
  if (engTextLen_(text) > 60) return engFail_('bad_request', '待辦名稱最多 60 字');
  var anchorGiven = has('anchor_idx'), anchor = null;
  if (anchorGiven && p.anchor_idx !== null && p.anchor_idx !== '') {
    anchor = engInt_(p.anchor_idx);
    if (anchor === null || anchor < 1 || anchor > 8) return engFail_('bad_request', '錨站錯誤');
  }
  return engWithLock_(function () {
    var st = engStore_();
    var proj = engGetProject_(st, p.project_id);
    if (!proj) return engFail_('not_found', ENG_MSG_NOT_FOUND);
    var ex = st.findAny('eng_todos', id);
    if (ex && (ex.purged !== '' || ex.project_id !== proj.id)) return engFail_('conflict', '這個編號已被使用，請重新整理後再送一次');
    if (engIsCreateReplay_(c, ex, p)) return engOkWrite_(c, st, id, ex.ver, proj, { dup: true });   // 新增重送：回原列，不回 conflict
    var tg = engTodoGate_({ text: text, dept: dept, due: due }, engLeakCtx_(st, proj.id));   // bad_request／bad_dept／bad_date／ops_text_leak
    if (!tg.ok) return engLeakAt_(tg, 'todo.text');
    var rows = engStationsOf_(st, proj.id);
    var plain = engStationsPlain_(rows);
    var now = engNowIso_();
    if (ex) {
      if (ex.state === 'void') return engFail_('not_found', ENG_MSG_NOT_FOUND);
      var g = engVerGate_(c, st, ex, p, proj);
      if (g) return g.replay ? engOkWrite_(c, st, id, ex.ver, proj, { dup: true }) : g;
      var a = anchorGiven ? anchor : ex.anchor_idx;
      ex.text = text; ex.dept = dept; ex.due = due;
      if (a) { var au0 = engTodoAnchor_(plain, due, a); ex.anchor_idx = au0.anchor_idx; ex.offset_days = au0.offset_days; }   // 手動改期限：錨站不變、offset 重算（修正單 16）
      else { ex.anchor_idx = null; ex.offset_days = null; }
      engStampUpd_(c, ex, p.req_id);
      st.save('eng_todos', ex);
      engLog_(st, c, 'engTodoSave', proj.id, id, '改待辦「' + text + '」期限 ' + due);
      return engOkWrite_(c, st, id, ex.ver, proj);
    }
    var seq = 0;
    engTodosOf_(st, proj.id).forEach(function (t) { if (t.seq > seq) seq = t.seq; });
    var aIdx, off;
    if (anchorGiven) { if (anchor) { var au1 = engTodoAnchor_(plain, due, anchor); aIdx = au1.anchor_idx; off = au1.offset_days; } else { aIdx = null; off = null; } }
    else { var au = engTodoAnchor_(plain, due); aIdx = au.anchor_idx; off = au.offset_days; }
    var row = { id: id, project_id: proj.id, seq: seq + 1, dept: dept, text: text, due: due, anchor_idx: aIdx || null, offset_days: aIdx ? off : null, done_at: '', done_by: '', checker: 'eng', tpl_id: '' };
    engStampNew_(c, st, row, 'active');
    st.add('eng_todos', row);
    engLog_(st, c, 'engTodoSave', proj.id, id, '新增待辦「' + text + '」期限 ' + due);
    return engOkWrite_(c, st, id, row.ver, proj);
  });
}

function handleEngTodoCheck_(token, p) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  p = p || {};
  if (typeof p.done !== 'boolean') return engFail_('bad_request', 'done 要是 true 或 false');
  return engWithLock_(function () {
    var st = engStore_();
    var t = st.find('eng_todos', engStr_(p.id));
    var proj = t ? engGetProject_(st, t.project_id) : null;
    if (!t || !proj || t.state === 'void') return engFail_('not_found', ENG_MSG_NOT_FOUND);
    if (t.checker !== 'eng') return engFail_('forbidden', '這一項要由該部門自己打勾');   // 之後改 checker＝dept 才開放（M 節）
    var g = engVerGate_(c, st, t, p, proj);
    if (g) return g.replay ? engOkWrite_(c, st, t.id, t.ver, proj, { dup: true }) : g;
    var isDone = t.done_at !== '';
    if (isDone === p.done) return engOkWrite_(c, st, t.id, t.ver, proj);   // 設成指定值，已經是了就不動
    t.done_at = p.done ? c.today : '';
    t.done_by = p.done ? c.actor : '';
    engStampUpd_(c, t, p.req_id);
    st.save('eng_todos', t);
    engLog_(st, c, 'engTodoCheck', proj.id, t.id, (p.done ? '打勾「' : '取消打勾「') + t.text + '」');
    return engOkWrite_(c, st, t.id, t.ver, proj);
  });
}

function handleEngTodoVoid_(token, p) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  p = p || {};
  return engWithLock_(function () {
    var st = engStore_();
    var t = st.find('eng_todos', engStr_(p.id));
    var proj = t ? engGetProject_(st, t.project_id) : null;
    if (!t || !proj || t.state === 'void') return engFail_('not_found', ENG_MSG_NOT_FOUND);
    var g = engVerGate_(c, st, t, p, proj);
    if (g) return g.replay ? engOkWrite_(c, st, t.id, t.ver, proj, { dup: true }) : g;
    t.state = 'void';
    engStampUpd_(c, t, p.req_id);
    st.save('eng_todos', t);
    engLog_(st, c, 'engTodoVoid', proj.id, t.id, '作廢待辦「' + t.text + '」');
    return engOkWrite_(c, st, t.id, t.ver, proj);
  });
}

// ---- 檢核表範本 ----
function engTplNormItem_(it, idx) {
  if (!it || typeof it !== 'object') return engFail_('bad_request', '第 ' + (idx + 1) + ' 項格式錯誤');
  var text = engStr_(it.text), dept = engStr_(it.dept);
  var byName = null;
  ENG_DEPTS.forEach(function (d) { if (d.name === dept) byName = d.code; });
  if (byName) dept = byName;
  var a = it.anchorIdx !== undefined ? it.anchorIdx : it.anchor_idx;
  var off = it.offset !== undefined ? it.offset : it.offset_days;
  if (!text || engTextLen_(text) > 60) return engFail_('bad_request', '第 ' + (idx + 1) + ' 項名稱要 1～60 字');
  if (!engDeptCodeOk_(dept)) return engFail_('bad_dept', '第 ' + (idx + 1) + ' 項部門不對');
  a = engInt_(a); off = engInt_(off);
  if (a === null || a < 1 || a > 8) return engFail_('bad_request', '第 ' + (idx + 1) + ' 項要選哪一站');
  if (off === null || off < -365 || off > 365) return engFail_('bad_request', '第 ' + (idx + 1) + ' 項天數要在 0～365');
  return { ok: true, item: { id: engStr_(it.id), text: text, dept: dept, anchor_idx: a, offset_days: off } };
}
/** 整份取代範本（舊的標 void，新的接在後面）；回新版號。items 已正規化 */
function engTplReplace_(c, st, items, expectedVer) {
  var cur = engTplVer_(st);
  if (engStr_(expectedVer) !== cur) return engFail_('conflict', '範本剛被別人改過，已更新成最新的', { current: { ver: cur, items: engTplActive_(st).map(engTplItemOut_) } });
  for (var i = 0; i < items.length; i++) {
    var le = engOpsLeak_(st, '', items[i].text, [], []);
    if (le) { engLeakAt_(le, 'todo.text'); le.row = i + 1; return le; }   // row＝第幾項（從 1 起）
  }
  var now = engNowIso_(), taken = {};
  st.all('eng_tpl').forEach(function (t) { taken[t.id] = true; if (t.state === 'active') { t.state = 'void'; st.save('eng_tpl', t); } });
  items.forEach(function (it, i) {
    var id = it.id && engIdOk_('EK', it.id) && !taken[it.id] ? it.id : engNewId_('EK', taken);
    taken[id] = true;
    st.add('eng_tpl', { id: id, seq: i + 1, text: it.text, dept: it.dept, anchor_idx: it.anchor_idx, offset_days: it.offset_days, state: 'active' });
  });
  var n = (Number(String(cur).replace(/^\D+/, '')) || 0) + 1;
  var ver = 'tpl-v' + n;
  engSetSetting_(st, c, 'tpl_ver', ver);
  engLog_(st, c, 'engTplSave', '', '', '檢核表範本改為 ' + items.length + ' 項（' + ver + '）');
  return { ok: true, data: { ver: ver, count: items.length } };
}

function handleEngTplSave_(token, p) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  p = p || {};
  if (!Array.isArray(p.items) || !p.items.length || p.items.length > ENG_TPL_MAX) return engFail_('bad_request', '範本要 1～' + ENG_TPL_MAX + ' 項');
  var items = [];
  for (var i = 0; i < p.items.length; i++) { var r = engTplNormItem_(p.items[i], i); if (!r.ok) return r; items.push(r.item); }
  return engWithLock_(function () { return engTplReplace_(c, engStore_(), items, p.expected_ver); });
}

/**
 * 主管自己增減負責工程師名單（規格 O 節）：op add／remove＋emp。只動 eng_settings 的 pm_extra、pm_hidden，不碰任何專案。
 * add：emp 要是在職同仁；在 pm_hidden 就拿掉；不屬工程部且不在 pm_extra 就加進去。
 * remove：在 pm_extra 就拿掉；屬工程部就加進 pm_hidden。冪等；有變動才寫設定與 eng_log。
 */
function handleEngPmSave_(token, p) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  p = p || {};
  var op = engStr_(p.op), emp = engStr_(p.emp);
  if (op !== 'add' && op !== 'remove') return engFail_('bad_request', '操作不對', { field: 'op' });
  var person = emp ? c.byEmp[emp] : null;
  if (!person) { if (!emp || op === 'add') return engFail_('bad_request', '找不到這位同仁', { field: 'emp' }); }
  if (op === 'add' && (person.status !== 'active' || !person.name)) return engFail_('bad_request', '這位同仁不是在職狀態，不能加入名單', { field: 'emp' });
  return engWithLock_(function () {
    var st = engStore_();
    var extra = engSettingList_(st, 'pm_extra'), hidden = engSettingList_(st, 'pm_hidden');
    var inEng = !!person && engIsEngPerson_(person);
    var nameOf = person && person.name ? person.name : emp;
    var chExtra = false, chHidden = false, ix;
    if (op === 'add') {
      if ((ix = hidden.indexOf(emp)) !== -1) { hidden.splice(ix, 1); chHidden = true; }
      if (!inEng && extra.indexOf(emp) === -1) { extra.push(emp); chExtra = true; }
    } else {
      if ((ix = extra.indexOf(emp)) !== -1) { extra.splice(ix, 1); chExtra = true; }
      if (inEng && hidden.indexOf(emp) === -1) { hidden.push(emp); chHidden = true; }
    }
    if (chExtra) engSetSetting_(st, c, 'pm_extra', JSON.stringify(extra));
    if (chHidden) engSetSetting_(st, c, 'pm_hidden', JSON.stringify(hidden));
    if (chExtra || chHidden) engLog_(st, c, 'engPmSave', '', emp, '負責工程師名單' + (op === 'add' ? '加入 ' : '移除 ') + nameOf);
    return { ok: true, data: { staff: engStaffList_(c, st), extra: extra, hidden: hidden } };
  });
}

/** 把貼上的文字（CSV 或 Tab 分隔）解成範本項；回 {items, errors:[{row,message}]} */
function engTplParse_(text) {
  var errors = [], items = [];
  var lines = String(text).replace(/^﻿/, '').split(/\r\n|\n|\r/);
  var splitLine = function (line, delim) {
    var out = [], cur = '', q = false;
    for (var i = 0; i < line.length; i++) {
      var ch = line.charAt(i);
      if (q) { if (ch === '"') { if (line.charAt(i + 1) === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
      else if (ch === '"' && cur === '') q = true;
      else if (ch === delim) { out.push(cur); cur = ''; }
      else cur += ch;
    }
    out.push(cur);
    return out.map(function (x) { return x.trim(); });
  };
  var head = lines[0] || '';
  var delim = head.indexOf('\t') !== -1 ? '\t' : ',';
  var H = ['項目', '負責部門', '哪一站', '前或後', '天數'];
  if (splitLine(head, delim).join('|') !== H.join('|')) return { items: [], errors: [{ row: 1, message: '表頭要是：' + H.join('、') }] };
  var n = 0;
  for (var li = 1; li < lines.length; li++) {
    if (lines[li].trim() === '') continue;
    n++;
    if (n > ENG_TPL_MAX) { errors.push({ row: li + 1, message: '最多 ' + ENG_TPL_MAX + ' 列' }); break; }
    var f = splitLine(lines[li], delim), row = li + 1;
    if (f.length !== 5) { errors.push({ row: row, message: '欄位要是 5 欄' }); continue; }
    var dept = null, anchor = 0;
    ENG_DEPTS.forEach(function (d) { if (d.name === f[1]) dept = d.code; });
    ENG_STATION_NAMES.forEach(function (s, i) { if (s === f[2]) anchor = i + 1; });
    if (!f[0] || engTextLen_(f[0]) > 60) { errors.push({ row: row, message: '項目要 1～60 字' }); continue; }
    if (!dept) { errors.push({ row: row, message: '不認得部門「' + f[1] + '」（要寫工程部／營運部／採購部／財務部／行銷部）' }); continue; }
    if (!anchor) { errors.push({ row: row, message: '不認得站名「' + f[2] + '」' }); continue; }
    if (f[3] !== '前' && f[3] !== '後') { errors.push({ row: row, message: '前或後只能寫「前」或「後」' }); continue; }
    if (!/^\d{1,3}$/.test(f[4]) || Number(f[4]) > 365) { errors.push({ row: row, message: '天數要是 0～365 的整數' }); continue; }
    items.push({ id: '', text: f[0], dept: dept, anchor_idx: anchor, offset_days: f[3] === '前' ? -Number(f[4]) : Number(f[4]) });
  }
  if (!items.length && !errors.length) errors.push({ row: 2, message: '沒有任何一列資料' });
  return { items: items, errors: errors };
}

function handleEngTplImport_(token, p) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  p = p || {};
  var mode = engStr_(p.mode);
  if (mode !== 'preview' && mode !== 'commit') return engFail_('bad_request', 'mode 要是 preview 或 commit');
  if (typeof p.text !== 'string') return engFail_('bad_request', '沒有內容');
  if (p.text.length > ENG_TPL_CSV_MAX_BYTES) return engFail_('bad_request', '內容太大（最多 180KB）');
  var parsed = engTplParse_(p.text);
  var st = engStore_();
  if (mode === 'preview') {
    return { ok: true, data: { items: parsed.items.map(engTplItemOut_), errors: parsed.errors, ver: engTplVer_(st) } };
  }
  if (parsed.errors.length) return engFail_('bad_request', '匯入內容有錯，請先修正', { errors: parsed.errors });
  return engWithLock_(function () { return engTplReplace_(c, engStore_(), parsed.items, p.expected_ver); });
}

// ============================================================
// 變更單（四步：等簽回 → 已簽回 → 廠商施工中 → 完工；擋點在 EngCalc.engChangeGate_）、已請款
// ============================================================

function engChangePlain_(x) {
  return { id: x.id, no: x.no, title: x.title, amount: x.amount, days: x.days || 0, vendor: x.vendor, opened_on: x.opened_on, signed_on: x.signed_on, signed_files: x.signed_files,
    quote_files: x.quote_files, notified_on: x.notified_on, finished_on: x.finished_on, void_reason: x.void_reason, state: x.state, ver: x.ver };
}
function engBillPlain_(b) { return { id: b.id, billed_on: b.billed_on, amount: b.amount, note: b.note, void_reason: b.void_reason, state: b.state, ver: b.ver }; }
function engChangesOf_(st, pid) { return st.vis('eng_changes').filter(function (x) { return x.project_id === pid; }); }
function engBillsOf_(st, pid) { return st.vis('eng_bills').filter(function (x) { return x.project_id === pid; }); }
function engSignedAmt_(amount) { return (amount > 0 ? '+' : '') + engMoney_(amount); }
function engNoText_(n) { return n < 10 ? '0' + n : String(n); }

/** 取變更單＋它的專案；找不到回錯誤 */
function engChangeCtx_(st, id) {
  var x = st.find('eng_changes', engStr_(id));
  var proj = x ? engGetProject_(st, x.project_id) : null;
  if (!x || !proj) return { err: engFail_('not_found', ENG_MSG_NOT_FOUND) };
  return { x: x, proj: proj };
}

function handleEngChangeCreate_(token, p) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  p = p || {};
  var id = engStr_(p.id), title = engStr_(p.title), vendor = engStr_(p.vendor);
  if (!engIdOk_('EC', id)) return engFail_('bad_request', '變更單編號格式錯誤');
  if (!title || engTextLen_(title) > 60) return engFail_('bad_request', '標題要 1～60 字');
  if (engTextLen_(vendor) > 40) return engFail_('bad_request', '廠商名稱最多 40 字');
  var am = engAmountCheck_('change', p.amount);
  if (!am.ok) return am;
  var days = p.days === undefined || p.days === null ? 0 : engInt_(p.days);
  if (days === null || days < 0 || days > 365) return engFail_('bad_request', '影響工期要是 0～365 天');
  return engWithLock_(function () {
    var st = engStore_();
    var proj = engGetProject_(st, p.project_id);
    if (!proj) return engFail_('not_found', ENG_MSG_NOT_FOUND);
    var dup = engDupCreate_(c, st, 'eng_changes', id, proj);
    if (dup) return dup;
    var fe = engFinLeak_(st, proj.id, title, []);
    if (fe) return engLeakAt_(fe, 'change.title');
    var fv = vendor ? engFinLeak_(st, proj.id, vendor, []) : null;
    if (fv) return engLeakAt_(fv, 'vendor');
    if (vendor) { var se = engScanOpsTexts_(c, st, proj, [vendor]); if (se) return engLeakAt_(se, 'vendor'); }   // 反向掃：新廠商名不能已出現在營運部看得到的文字（修正單 1b）
    var no = 0;
    st.all('eng_changes').forEach(function (x) { if (x.project_id === proj.id) { var n = Number(x.no); if (n > no) no = n; } });   // 作廢也佔號、被清掉的也佔，不重用
    var bound = engFilesTry_(c, st, p.quote_files, ['photo', 'doc'], 'change_quote', id, proj.id, '');
    if (!bound.ok) return bound;
    var row = { id: id, project_id: proj.id, no: engNoText_(no + 1), title: title, amount: p.amount, days: days, vendor: vendor, opened_on: c.today, signed_on: '', signed_files: [], quote_files: bound.ids,
      notified_on: '', finished_on: '', void_reason: '' };
    engStampNew_(c, st, row, 'wait');
    st.add('eng_changes', row);
    engLog_(st, c, 'engChangeCreate', proj.id, id, '開變更單 ' + row.no + ' ' + engSignedAmt_(p.amount));
    return engOkWrite_(c, st, id, row.ver, proj);
  });
}

function handleEngChangeSave_(token, p) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  p = p || {};
  var has = function (k) { return Object.prototype.hasOwnProperty.call(p, k); };
  var input = {};
  if (has('title')) { input.title = engStr_(p.title); if (!input.title || engTextLen_(input.title) > 60) return engFail_('bad_request', '標題要 1～60 字'); }
  if (has('vendor')) { input.vendor = engStr_(p.vendor); if (engTextLen_(input.vendor) > 40) return engFail_('bad_request', '廠商名稱最多 40 字'); }
  if (has('days')) { input.days = engInt_(p.days); if (input.days === null || input.days < 0 || input.days > 365) return engFail_('bad_request', '影響工期要是 0～365 天'); }
  if (has('amount')) input.amount = p.amount;
  return engWithLock_(function () {
    var st = engStore_();
    var k = engChangeCtx_(st, p.id);
    if (k.err) return k.err;
    var x = k.x, proj = k.proj;
    var g = engVerGate_(c, st, x, p, proj);
    if (g) return g.replay ? engOkWrite_(c, st, x.id, x.ver, proj, { dup: true }) : g;
    var gate = engChangeGate_('save', engChangePlain_(x), { amount: input.amount }, c.today);
    if (!gate.ok) return gate;
    if (has('title') && input.title !== x.title) { var e1 = engFinLeak_(st, proj.id, input.title, []); if (e1) return engLeakAt_(e1, 'change.title'); }
    if (has('vendor') && input.vendor !== x.vendor && input.vendor) {
      var e2 = engFinLeak_(st, proj.id, input.vendor, []); if (e2) return engLeakAt_(e2, 'vendor');
      var e3 = engScanOpsTexts_(c, st, proj, [input.vendor]); if (e3) return engLeakAt_(e3, 'vendor');
    }
    ['title', 'vendor', 'days', 'amount'].forEach(function (f) { if (has(f)) x[f] = input[f]; });
    engStampUpd_(c, x, p.req_id);
    st.save('eng_changes', x);
    engLog_(st, c, 'engChangeSave', proj.id, x.id, '改變更單 ' + x.no + ' ' + engSignedAmt_(x.amount));
    return engOkWrite_(c, st, x.id, x.ver, proj);
  });
}

function engDateGate_(label, v, lo, hi) {
  if (!engDateOk_(v)) return engFail_('bad_date', label + '日期格式錯誤');
  if (hi && v > hi) return engFail_('bad_date', label + '不能晚於今天');
  if (lo && v < lo) return engFail_('bad_date', label + '不能早於 ' + lo);
  return null;
}

function handleEngChangeSign_(token, p) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  p = p || {};
  return engWithLock_(function () {
    var st = engStore_();
    var k = engChangeCtx_(st, p.id);
    if (k.err) return k.err;
    var x = k.x, proj = k.proj;
    var g = engVerGate_(c, st, x, p, proj);
    if (g) return g.replay ? engOkWrite_(c, st, x.id, x.ver, proj, { dup: true }) : g;
    var files = Array.isArray(p.files) ? p.files.map(engStr_).filter(Boolean) : [];
    // est＝簽回前的預估總額；簽回後會變負的，gate 回 bad_amount（修正單 14）
    var est = engSum_(proj.budget, engChangesOf_(st, proj.id).map(engChangePlain_), engBillsOf_(st, proj.id).map(engBillPlain_)).est;
    var gate = engChangeGate_('sign', engChangePlain_(x), { signed_on: p.signed_on, files: files, est: est }, c.today);
    if (!gate.ok) return gate;
    var bound = engFilesTry_(c, st, files, ['photo', 'doc'], 'change_signed', x.id, proj.id, '');
    if (!bound.ok) return bound;
    x.state = 'signed'; x.signed_on = p.signed_on; x.signed_files = bound.ids;
    engStampUpd_(c, x, p.req_id);
    st.save('eng_changes', x);
    engLog_(st, c, 'engChangeSign', proj.id, x.id, '簽回 ' + engSignedAmt_(x.amount));
    return engOkWrite_(c, st, x.id, x.ver, proj);
  });
}

function handleEngChangeNotify_(token, p) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  p = p || {};
  return engWithLock_(function () {
    var st = engStore_();
    var k = engChangeCtx_(st, p.id);
    if (k.err) return k.err;
    var x = k.x, proj = k.proj;
    var g = engVerGate_(c, st, x, p, proj);
    if (g) return g.replay ? engOkWrite_(c, st, x.id, x.ver, proj, { dup: true }) : g;
    // 簽回檔仍有效＝在 eng_files 是 bound（綁在這張單上）、沒被清掉
    var fm = {};
    st.vis('eng_files').forEach(function (f) { fm[f.id] = f; });
    var files = {};
    (x.signed_files || []).forEach(function (fid) {
      var f = fm[fid];
      files[fid] = { state: f && f.bound_type === 'change_signed' && f.bound_id === x.id ? f.state : 'invalid' };
    });
    var on = p.notified_on === undefined || p.notified_on === null || p.notified_on === '' ? undefined : p.notified_on;
    var gate = engChangeGate_('notify', engChangePlain_(x), { notified_on: on, files: files }, c.today);
    if (!gate.ok) return gate;
    var date = on === undefined ? c.today : on;
    x.state = 'work'; x.notified_on = date;
    engStampUpd_(c, x, p.req_id);
    st.save('eng_changes', x);
    engLog_(st, c, 'engChangeNotify', proj.id, x.id, '通知廠商');
    return engOkWrite_(c, st, x.id, x.ver, proj);
  });
}

function handleEngChangeDone_(token, p) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  p = p || {};
  return engWithLock_(function () {
    var st = engStore_();
    var k = engChangeCtx_(st, p.id);
    if (k.err) return k.err;
    var x = k.x, proj = k.proj;
    var g = engVerGate_(c, st, x, p, proj);
    if (g) return g.replay ? engOkWrite_(c, st, x.id, x.ver, proj, { dup: true }) : g;
    var gate = engChangeGate_('done', engChangePlain_(x), { finished_on: p.finished_on }, c.today);
    if (!gate.ok) return gate;
    x.state = 'done'; x.finished_on = p.finished_on;
    engStampUpd_(c, x, p.req_id);
    st.save('eng_changes', x);
    engLog_(st, c, 'engChangeDone', proj.id, x.id, '完工');
    return engOkWrite_(c, st, x.id, x.ver, proj);
  });
}

function handleEngChangeVoid_(token, p) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  p = p || {};
  var reason = engStr_(p.reason);
  if (reason && engTextLen_(reason) > ENG_REASON_MAX) return engFail_('bad_request', '原因最多 ' + ENG_REASON_MAX + ' 字');
  return engWithLock_(function () {
    var st = engStore_();
    var k = engChangeCtx_(st, p.id);
    if (k.err) return k.err;
    var x = k.x, proj = k.proj;
    var g = engVerGate_(c, st, x, p, proj);
    if (g) return g.replay ? engOkWrite_(c, st, x.id, x.ver, proj, { dup: true }) : g;
    var gate = engChangeGate_('void', engChangePlain_(x), { reason: reason }, c.today);
    if (!gate.ok) return gate;
    x.state = 'void'; x.void_reason = reason;
    engStampUpd_(c, x, p.req_id);
    st.save('eng_changes', x);
    engLog_(st, c, 'engChangeVoid', proj.id, x.id, '作廢變更單 ' + x.no + '：' + reason);
    return engOkWrite_(c, st, x.id, x.ver, proj);
  });
}

// ---- 已請款 ----
function handleEngBillAdd_(token, p) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  p = p || {};
  var id = engStr_(p.id), note = engStr_(p.note);
  if (!engIdOk_('EB', id)) return engFail_('bad_request', '請款編號格式錯誤');
  if (engTextLen_(note) > 60) return engFail_('bad_request', '備註最多 60 字');
  var bg = engBillGate_({ amount: p.amount, billed_on: p.billed_on }, c.today);   // amount_invalid、bad_date（修正單 13）
  if (!bg.ok) return bg;
  return engWithLock_(function () {
    var st = engStore_();
    var proj = engGetProject_(st, p.project_id);
    if (!proj) return engFail_('not_found', ENG_MSG_NOT_FOUND);
    var dup = engDupCreate_(c, st, 'eng_bills', id, proj);
    if (dup) return dup;
    var fe = note ? engFinLeak_(st, proj.id, note, []) : null;
    if (fe) return engLeakAt_(fe, 'bill.note');
    var row = { id: id, project_id: proj.id, billed_on: p.billed_on, amount: p.amount, note: note, void_reason: '' };
    engStampNew_(c, st, row, 'active');
    st.add('eng_bills', row);
    engLog_(st, c, 'engBillAdd', proj.id, id, '登錄請款 ' + engMoney_(p.amount));
    return engOkWrite_(c, st, id, row.ver, proj);
  });
}

function handleEngBillVoid_(token, p) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  p = p || {};
  var reason = engStr_(p.reason);
  if (!reason || engTextLen_(reason) > ENG_REASON_MAX) return engFail_('reason_required', '作廢要寫原因（1～' + ENG_REASON_MAX + ' 字）');
  return engWithLock_(function () {
    var st = engStore_();
    var b = st.find('eng_bills', engStr_(p.id));
    var proj = b ? engGetProject_(st, b.project_id) : null;
    if (!b || !proj || b.state === 'void') return engFail_('not_found', ENG_MSG_NOT_FOUND);
    var g = engVerGate_(c, st, b, p, proj);
    if (g) return g.replay ? engOkWrite_(c, st, b.id, b.ver, proj, { dup: true }) : g;
    b.state = 'void'; b.void_reason = reason;
    engStampUpd_(c, b, p.req_id);
    st.save('eng_bills', b);
    engLog_(st, c, 'engBillVoid', proj.id, b.id, '作廢請款 ' + engMoney_(b.amount) + '：' + reason);
    return engOkWrite_(c, st, b.id, b.ver, proj);
  });
}

// ============================================================
// 施工日誌
// ============================================================

function handleEngDiarySave_(token, p) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  p = p || {};
  var id = engStr_(p.id), note = engStr_(p.note), issue = engStr_(p.issue);
  if (!engIdOk_('ED', id)) return engFail_('bad_request', '日誌編號格式錯誤');
  var de = engDateGate_('日誌', engStr_(p.date), '', c.today);
  if (de) return de;
  var trades = Array.isArray(p.trades) ? p.trades.map(engStr_).filter(Boolean) : [];
  var seenT = {};
  for (var i = 0; i < trades.length; i++) {
    if (ENG_TRADES.indexOf(trades[i]) === -1) return engFail_('bad_request', '工種「' + trades[i] + '」不在清單內');
    seenT[trades[i]] = true;
  }
  trades = Object.keys(seenT);
  if (!trades.length) return engFail_('bad_request', '要點至少一個工種', { field: 'trades' });   // 規格 M 節：日誌工種必填（2026-12-25 第四輪，補驗建議 3）
  if (engTextLen_(note) > 1000) return engFail_('bad_request', '內容最多 1000 字');
  if (engTextLen_(issue) > 500) return engFail_('bad_request', '狀況最多 500 字');
  var photos = Array.isArray(p.photos) ? p.photos.map(engStr_).filter(Boolean) : [];
  var seenP = {};
  photos = photos.filter(function (x) { if (seenP[x]) return false; seenP[x] = true; return true; });
  if (photos.length > ENG_PHOTO_MAX) return engFail_('bad_request', '照片最多 ' + ENG_PHOTO_MAX + ' 張');
  return engWithLock_(function () {
    var st = engStore_();
    var proj = engGetProject_(st, p.project_id);
    if (!proj) return engFail_('not_found', ENG_MSG_NOT_FOUND);
    var ex = st.findAny('eng_diary', id);
    if (ex && (ex.purged !== '' || ex.project_id !== proj.id)) return engFail_('conflict', '這個編號已被使用，請重新整理後再送一次');
    if (engIsCreateReplay_(c, ex, p)) return engOkWrite_(c, st, id, ex.ver, proj, { dup: true });   // 新增重送：回原列，不回 conflict
    var target = ex;
    if (!target) {   // 同一專案同一天只能一筆有效：已有就改那一筆（ver 必填，修正單 3）
      st.vis('eng_diary').forEach(function (d) { if (d.project_id === proj.id && d.date === p.date && d.state !== 'void') target = d; });
    }
    if (target && target.state === 'void') return engFail_('not_found', ENG_MSG_NOT_FOUND);
    if (target) {
      var g = engVerGate_(c, st, target, p, proj);
      if (g) return g.replay ? engOkWrite_(c, st, target.id, target.ver, proj, { dup: true }) : g;
      if (target.date !== p.date) {
        var clash = false;
        st.vis('eng_diary').forEach(function (d) { if (d.project_id === proj.id && d.date === p.date && d.state !== 'void' && d.id !== target.id) clash = true; });
        if (clash) return engFail_('conflict', '那一天已經有日誌了', { current: engProjectView_(c, st, proj) });
      }
      var fresh = photos.filter(function (x) { return (target.photos || []).indexOf(x) === -1; });
      var b1 = engFilesTry_(c, st, fresh, ['photo'], 'diary', target.id, proj.id, '');
      if (!b1.ok) return b1;
      target.date = p.date; target.trades = trades; target.note = note; target.issue = issue; target.photos = photos;
      engStampUpd_(c, target, p.req_id);
      st.save('eng_diary', target);
      engLog_(st, c, 'engDiarySave', proj.id, target.id, '改施工日誌 ' + p.date);
      return engOkWrite_(c, st, target.id, target.ver, proj);
    }
    var b2 = engFilesTry_(c, st, photos, ['photo'], 'diary', id, proj.id, '');
    if (!b2.ok) return b2;
    var row = { id: id, project_id: proj.id, date: p.date, trades: trades, note: note, issue: issue, photos: photos };
    engStampNew_(c, st, row, 'active');
    st.add('eng_diary', row);
    engLog_(st, c, 'engDiarySave', proj.id, id, '寫施工日誌 ' + p.date);
    return engOkWrite_(c, st, id, row.ver, proj);
  });
}

function handleEngDiaryVoid_(token, p) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  p = p || {};
  return engWithLock_(function () {
    var st = engStore_();
    var d = st.find('eng_diary', engStr_(p.id));
    var proj = d ? engGetProject_(st, d.project_id) : null;
    if (!d || !proj || d.state === 'void') return engFail_('not_found', ENG_MSG_NOT_FOUND);
    var g = engVerGate_(c, st, d, p, proj);
    if (g) return g.replay ? engOkWrite_(c, st, d.id, d.ver, proj, { dup: true }) : g;
    d.state = 'void';
    engStampUpd_(c, d, p.req_id);
    st.save('eng_diary', d);
    engLog_(st, c, 'engDiaryVoid', proj.id, d.id, '作廢施工日誌 ' + d.date);
    return engOkWrite_(c, st, d.id, d.ver, proj);
  });
}

// ============================================================
// 點交與缺失
// ============================================================

// ---- 預設點交清單（2026-12-27：工程部自己加、改、刪、調順序；只影響之後才「開始點交」的店）----
// 整份存在 eng_settings 的一格（key hv_tpl：{ver, items, req}），不另開分頁：
// ENG_SHEET_ORDER 多一張表的話，部署後到重新初始化之前整個工程部門會回 not_inited。eng_settings 本來就在每日整庫備份裡。
function engCopyItems_(list) { return list.map(function (x) { return { area: x.area, name: x.name }; }); }
/** 區域／名稱：頭尾的空白、全形空白、零寬字元、控制字元一起去掉（中間的留著，不拆壞組合表情符號）；不是字串＝空字串（當沒填，不存成 "[object Object]"） */
function engHvText_(v) {
  if (typeof v !== 'string') return '';
  var a = 0, b = v.length;
  while (a < b && ENG_HV_BLANK_RE.test(v.charAt(a))) a++;
  while (b > a && ENG_HV_BLANK_RE.test(v.charAt(b - 1))) b--;
  return v.slice(a, b);
}
/** bad＝有存過但讀不懂（照樣退回內建清單）；只在開始點交、存檔時記一筆操作紀錄，純讀取不寫 */
function engHvTplRead_(st) {
  var s = engSetting_(st, 'hv_tpl');
  if (s) {
    try {
      var o = JSON.parse(s.value);
      if (o && Array.isArray(o.items) && o.items.length) return { ver: String(o.ver), items: engCopyItems_(o.items), req: engStr_(o.req), by: s.updated_by };
    } catch (e) { /* 讀不懂＝走下面的內建清單 */ }
  }
  return { ver: 'hv-v1', items: engCopyItems_(ENG_HV_DEFAULT), req: '', by: '', bad: !!s };
}

function handleEngHvTplGet_(token) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  var cur = engHvTplRead_(engStore_());
  return { ok: true, data: { ver: cur.ver, items: cur.items } };
}

function handleEngHvTplSave_(token, p) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  p = p || {};
  if (!Array.isArray(p.items) || !p.items.length || p.items.length > ENG_HV_MAX) return engFail_('bad_request', '預設點交清單要 1～' + ENG_HV_MAX + ' 項');
  var it = engItemsIn_(p.items);
  if (!it.ok) return it;
  var reqId = engStr_(p.req_id);
  if (reqId.length > ENG_HV_REQ_MAX) return engFail_('bad_request', '這次送出的資料格式不對，請重新整理後再試一次');
  return engWithLock_(function () {
    var st = engStore_();
    var cur = engHvTplRead_(st);
    if (engStr_(p.expected_ver) !== cur.ver) {
      // 同一人、同 req_id、內容也一樣＝斷線重送：回現況、不重寫
      if (reqId && cur.req === reqId && cur.by === c.actor && JSON.stringify(cur.items) === JSON.stringify(it.items)) return { ok: true, data: { ver: cur.ver, items: cur.items, dup: true } };
      return engFail_('conflict', '清單剛被別人改過，已更新成最新的', { current: { ver: cur.ver, items: cur.items } });
    }
    var ver = 'hv-v' + ((Number(String(cur.ver).replace(/^\D+/, '')) || 0) + 1);
    var packed = JSON.stringify({ ver: ver, items: it.items, req: reqId });
    // 超過一格放得下的長度：每日備份會在 49000 字截斷成壞資料，所以不存
    if (packed.length > ENG_SETTING_CHUNK) return engFail_('bad_request', '預設點交清單的內容太長，存不下，請把名稱改短一點再存');
    if (cur.bad) engLog_(st, c, 'engHvTplBad', '', '', '原本存的預設點交清單讀不懂，改用這次存的內容蓋掉');
    engSetSetting_(st, c, 'hv_tpl', packed);
    engLog_(st, c, 'engHvTplSave','', '', '預設點交清單改為 ' + it.items.length + ' 項（' + ver + '）');
    return { ok: true, data: { ver: ver, items: it.items } };
  });
}

function engItemsIn_(items) {
  if (!Array.isArray(items) || !items.length || items.length > ENG_HV_MAX) return engFail_('bad_request', '點交項目要 1～' + ENG_HV_MAX + ' 項');
  var out = [];
  for (var i = 0; i < items.length; i++) {
    var area = engHvText_(items[i] && items[i].area), name = engHvText_(items[i] && items[i].name);
    if (!area || !name || engTextLen_(area) > 20 || engTextLen_(name) > 40) return engFail_('bad_request', '第 ' + (i + 1) + ' 項的區域與名稱要填（區域 20 字、名稱 40 字內）');
    out.push({ area: area, name: name });
  }
  return { ok: true, items: out };
}

function handleEngHvStart_(token, p) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  p = p || {};
  var given = p.items !== undefined && p.items !== null;
  var it = given ? engItemsIn_(p.items) : { ok: true };
  if (!it.ok) return it;
  return engWithLock_(function () {
    var st = engStore_();
    var tpl = given ? null : engHvTplRead_(st);
    if (tpl) it.items = tpl.items;   // 沒給 items＝用目前的預設清單（鎖內讀，拿到最新的）
    var proj = engGetProject_(st, p.project_id);
    if (!proj) return engFail_('not_found', ENG_MSG_NOT_FOUND);
    var g = engVerGate_(c, st, proj, p, proj);   // 帶 req_id 重送＝視為已成功，不重複建項目（修正單 17）
    if (g) return g.replay ? engOkWrite_(c, st, proj.id, proj.ver, proj, { dup: true }) : g;
    var hg = engHvStartGate_(engPickRow_(proj, ['id', 'hv_started_at', 'last_req', 'updated_by', 'state']), engStr_(p.req_id), c.actor);
    if (!hg.ok) return hg;
    if (hg.replay) return engOkWrite_(c, st, proj.id, proj.ver, proj, { dup: true });
    var taken = {};
    st.all('eng_hv_items').forEach(function (h) { taken[h.id] = true; });
    it.items.forEach(function (x, i) {
      var row = { id: engNewId_('EH', taken), project_id: proj.id, seq: i + 1, area: x.area, name: x.name, result: 'todo', photos: [], checked_by: '', checked_at: '' };
      engStampNew_(c, st, row, 'active');
      st.add('eng_hv_items', row);
    });
    proj.hv_started_at = c.today;
    engStampUpd_(c, proj, p.req_id);
    st.save('eng_projects', proj);
    engLog_(st, c, 'engHvStart', proj.id, proj.id, '開始點交，' + it.items.length + ' 項');
    if (tpl && tpl.bad) engLog_(st, c, 'engHvTplBad', proj.id, proj.id, '存的預設點交清單讀不懂，這次開始點交改用內建的 ' + it.items.length + ' 項');
    return engOkWrite_(c, st, proj.id, proj.ver, proj);
  });
}

/** 第 5 站（點交）是不是已標完成 */
function engHvStationDone_(st, proj) {
  var done = false;
  engStationsOf_(st, proj.id).forEach(function (x) { if (Number(x.idx) === 5 && x.done) done = true; });
  return done;
}
function engOpenDefectsOf_(st, itemId) {
  return st.vis('eng_defects').filter(function (d) { return d.item_id === itemId && (d.state === 'open' || d.state === 'fixed'); });
}

function handleEngHvItemSave_(token, p) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  p = p || {};
  var id = engStr_(p.id), area = engHvText_(p.area), name = engHvText_(p.name);
  if (!engIdOk_('EH', id)) return engFail_('bad_request', '點交項目編號格式錯誤');
  if (!area || !name || engTextLen_(area) > 20 || engTextLen_(name) > 40) return engFail_('bad_request', '區域與名稱都要填（區域 20 字、名稱 40 字內）');
  return engWithLock_(function () {
    var st = engStore_();
    var proj = engGetProject_(st, p.project_id);
    if (!proj) return engFail_('not_found', ENG_MSG_NOT_FOUND);
    var ex = st.findAny('eng_hv_items', id);
    if (ex && (ex.purged !== '' || ex.project_id !== proj.id)) return engFail_('conflict', '這個編號已被使用，請重新整理後再送一次');
    if (engIsCreateReplay_(c, ex, p)) {   // 新增重送：內容一樣才回原列；改了字再按（第一次的回應遺失）不能假裝存了
      if (ex.area === area && ex.name === name) return engOkWrite_(c, st, id, ex.ver, proj, { dup: true });
      return engFail_('conflict', '剛被別人改過，已更新成最新的', { current: engProjectView_(c, st, proj) });
    }
    if (ex) {
      if (ex.state === 'void') return engFail_('not_found', ENG_MSG_NOT_FOUND);
      var g = engVerGate_(c, st, ex, p, proj);
      if (g && !g.replay) return g;
      if (g) {   // 同 req_id 重送：內容一樣才算已經存好；改了字再按不能假裝存了
        if (ex.area === area && ex.name === name) return engOkWrite_(c, st, id, ex.ver, proj, { dup: true });
        return engFail_('conflict', '剛被別人改過，已更新成最新的', { current: engProjectView_(c, st, proj) });
      }
      var eg = engHvItemGate_('edit', {}, {}, [], engHvStationDone_(st, proj));
      if (!eg.ok) return eg;
      ex.area = area; ex.name = name;
      engStampUpd_(c, ex, p.req_id);
      st.save('eng_hv_items', ex);
      engLog_(st, c, 'engHvItemSave', proj.id, id, '改點交項目「' + name + '」');
      return engOkWrite_(c, st, id, ex.ver, proj);
    }
    if (!proj.hv_started_at) return engFail_('bad_state', '還沒開始點交');
    var ag = engHvItemGate_('add', {}, {}, [], engHvStationDone_(st, proj));   // 第 5 站已標完成：不能再加項目（station_done）
    if (!ag.ok) return ag;
    var seq = 0, live = 0;
    st.vis('eng_hv_items').forEach(function (h) {
      if (h.project_id !== proj.id) return;
      if (h.seq > seq) seq = h.seq;
      if (h.state !== 'void') live++;
    });
    if (live >= ENG_HV_MAX) return engFail_('bad_request', '點交項目最多 ' + ENG_HV_MAX + ' 項，要先刪掉不用的才能再加');
    var row = { id: id, project_id: proj.id, seq: seq + 1, area: area, name: name, result: 'todo', photos: [], checked_by: '', checked_at: '' };
    engStampNew_(c, st, row, 'active');
    st.add('eng_hv_items', row);
    engLog_(st, c, 'engHvItemSave', proj.id, id, '加點交項目「' + name + '」');
    return engOkWrite_(c, st, id, row.ver, proj);
  });
}

function handleEngHvItemVoid_(token, p) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  p = p || {};
  return engWithLock_(function () {
    var st = engStore_();
    var h = st.find('eng_hv_items', engStr_(p.id));
    var proj = h ? engGetProject_(st, h.project_id) : null;
    if (!h || !proj) return engFail_('not_found', ENG_MSG_NOT_FOUND);
    if (h.state === 'void') {   // 刪除的斷線重送（同一人、同 req_id）＝已經刪好了
      if (engStr_(p.req_id) && h.last_req === engStr_(p.req_id) && h.updated_by === c.actor) return engOkWrite_(c, st, h.id, h.ver, proj, { dup: true });
      return engFail_('not_found', ENG_MSG_NOT_FOUND);
    }
    var g = engVerGate_(c, st, h, p, proj);
    // 這一列還沒刪掉：同 req_id 但版本不合，代表上次做的是別的事（不是刪除），不能回成功
    if (g) return g.replay ? engFail_('conflict', '剛被別人改過，已更新成最新的', { current: engProjectView_(c, st, proj) }) : g;
    var vg = engHvItemGate_('void', engPickRow_(h, ['id', 'result', 'photos', 'state']), {}, st.vis('eng_defects').filter(function (d) { return d.item_id === h.id && d.state !== 'void'; }).map(engDefectPlain_), engHvStationDone_(st, proj));
    if (!vg.ok) return vg;   // station_done／has_open_defect（修正單 6）
    h.state = 'void';
    engStampUpd_(c, h, p.req_id);
    st.save('eng_hv_items', h);
    engLog_(st, c, 'engHvItemVoid', proj.id, h.id, '作廢點交項目「' + h.name + '」');
    return engOkWrite_(c, st, h.id, h.ver, proj);
  });
}

function handleEngHvItemCheck_(token, p) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  p = p || {};
  var photos = Array.isArray(p.photos) ? p.photos.map(engStr_).filter(Boolean) : [];
  if (photos.length > ENG_PHOTO_MAX) return engFail_('bad_request', '照片最多 ' + ENG_PHOTO_MAX + ' 張');
  return engWithLock_(function () {
    var st = engStore_();
    var h = st.find('eng_hv_items', engStr_(p.id));
    var proj = h ? engGetProject_(st, h.project_id) : null;
    if (!h || !proj || h.state === 'void') return engFail_('not_found', ENG_MSG_NOT_FOUND);
    var g = engVerGate_(c, st, h, p, proj);
    if (g) return g.replay ? engOkWrite_(c, st, h.id, h.ver, proj, { dup: true }) : g;
    var gate = engHvItemGate_('check', engPickRow_(h, ['id', 'result', 'photos', 'state']), { result: p.result, photos: photos, defect: p.defect },
      st.vis('eng_defects').filter(function (d) { return d.item_id === h.id && d.state !== 'void'; }).map(engDefectPlain_), engHvStationDone_(st, proj));   // 第 5 站已標完成：不能判有問題（station_done）
    if (!gate.ok) return gate;
    if (engOpenDefectsOf_(st, h.id).length) return engFail_('bad_state', '這一項還有沒複查通過的缺失');
    var df = null;
    if (p.result === 'bad') {
      var d = p.defect || {};
      var text = engStr_(d.text), vendor = engStr_(d.vendor), due = engStr_(d.due);
      if (!text || engTextLen_(text) > 200) return engFail_('bad_request', '缺失說明要 1～200 字');
      if (engTextLen_(vendor) > 40) return engFail_('bad_request', '廠商名稱最多 40 字');
      if (due && !engDateOk_(due)) return engFail_('bad_date', '缺失期限日期格式錯誤');
      df = { text: text, vendor: vendor, due: due };
      if (vendor) { var sv = engScanOpsTexts_(c, st, proj, [vendor]); if (sv) return engLeakAt_(sv, 'defect.vendor'); }   // 反向掃：缺失廠商名不能已出現在營運部看得到的文字
    }
    var bound = engFilesTry_(c, st, photos, ['photo'], 'hv_item', h.id, proj.id, '');
    if (!bound.ok) return bound;
    h.result = p.result; h.photos = bound.ids; h.checked_by = c.actor; h.checked_at = engNowIso_();
    engStampUpd_(c, h, p.req_id);
    st.save('eng_hv_items', h);
    if (df) {
      var taken = {};
      st.all('eng_defects').forEach(function (x) { taken[x.id] = true; });
      var row = { id: engNewId_('EX', taken), project_id: proj.id, item_id: h.id, text: df.text, vendor: df.vendor, due: df.due, photos: bound.ids, fixed_on: '', fixed_photos: [], closed_on: '', closed_by: '', recheck_note: '' };
      engStampNew_(c, st, row, 'open');
      st.add('eng_defects', row);
    }
    engLog_(st, c, 'engHvItemCheck', proj.id, h.id, '點交「' + h.name + '」' + (p.result === 'ok' ? '通過' : '有缺失'));
    return engOkWrite_(c, st, h.id, h.ver, proj);
  });
}

function engDefectCtx_(st, id) {
  var d = st.find('eng_defects', engStr_(id));
  var proj = d ? engGetProject_(st, d.project_id) : null;
  if (!d || !proj || d.state === 'void') return { err: engFail_('not_found', ENG_MSG_NOT_FOUND) };
  return { d: d, proj: proj };
}

function handleEngDefectFix_(token, p) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  p = p || {};
  var photos = Array.isArray(p.photos) ? p.photos.map(engStr_).filter(Boolean) : [];
  if (photos.length > ENG_PHOTO_MAX) return engFail_('bad_request', '照片最多 ' + ENG_PHOTO_MAX + ' 張');
  return engWithLock_(function () {
    var st = engStore_();
    var k = engDefectCtx_(st, p.id);
    if (k.err) return k.err;
    var d = k.d, proj = k.proj;
    var g = engVerGate_(c, st, d, p, proj);
    if (g) return g.replay ? engOkWrite_(c, st, d.id, d.ver, proj, { dup: true }) : g;
    var gate = engDefectGate_('fix', engDefectPlain_(d), { fixed_on: p.fixed_on, photos: photos }, c.today);
    if (!gate.ok) return gate;
    var bound = engFilesTry_(c, st, photos, ['photo'], 'defect_fix', d.id, proj.id, '');
    if (!bound.ok) return bound;
    d.state = gate.state || 'fixed'; d.fixed_on = p.fixed_on; d.fixed_photos = bound.ids;
    engStampUpd_(c, d, p.req_id);
    st.save('eng_defects', d);
    engLog_(st, c, 'engDefectFix', proj.id, d.id, '缺失已修好，等複查');
    return engOkWrite_(c, st, d.id, d.ver, proj);
  });
}
function engDefectPlain_(d) {
  return { id: d.id, item_id: d.item_id, text: d.text, vendor: d.vendor, due: d.due, photos: d.photos, fixed_on: d.fixed_on, fixed_photos: d.fixed_photos, closed_on: d.closed_on, closed_by: d.closed_by,
    recheck_note: d.recheck_note, state: d.state, ver: d.ver };
}

function handleEngDefectRecheck_(token, p) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  p = p || {};
  if (typeof p.pass !== 'boolean') return engFail_('bad_request', 'pass 要是 true 或 false');
  var note = engStr_(p.note);
  if (engTextLen_(note) > 200) return engFail_('bad_request', '複查說明最多 200 字');
  return engWithLock_(function () {
    var st = engStore_();
    var k = engDefectCtx_(st, p.id);
    if (k.err) return k.err;
    var d = k.d, proj = k.proj;
    var g = engVerGate_(c, st, d, p, proj);
    if (g) return g.replay ? engOkWrite_(c, st, d.id, d.ver, proj, { dup: true }) : g;
    var gate = engDefectGate_('recheck', engDefectPlain_(d), { pass: p.pass, note: note }, c.today);
    if (!gate.ok) return gate;
    d.state = gate.state;
    d.recheck_note = note;
    if (p.pass) { d.closed_on = c.today; d.closed_by = c.actor; } else { d.fixed_on = ''; d.closed_on = ''; d.closed_by = ''; }
    engStampUpd_(c, d, p.req_id);
    st.save('eng_defects', d);
    // 該項的缺失全部複查通過 → 該項自動改 ok
    var item = st.find('eng_hv_items', d.item_id);
    if (item && item.state !== 'void') {
      var mine = st.vis('eng_defects').filter(function (x) { return x.item_id === item.id && x.state !== 'void'; }).map(engDefectPlain_);
      var auto = engHvItemAuto_(engPickRow_(item, ['id', 'result', 'photos', 'state']), mine);
      if (auto === 'ok' && item.result !== 'ok') { item.result = 'ok'; engStampUpd_(c, item, ''); st.save('eng_hv_items', item); }
    }
    engLog_(st, c, 'engDefectRecheck', proj.id, d.id, p.pass ? '複查通過' : '複查不通過：' + note);
    return engOkWrite_(c, st, d.id, d.ver, proj);
  });
}

// ============================================================
// 文件圖面
// ============================================================

function engDocOut_(c, st, f, id, ver) {
  var proj = f.projectId ? engGetProject_(st, f.projectId) : null;
  return engOkWrite_(c, st, id, ver, proj);
}

function handleEngDocAdd_(token, p) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  p = p || {};
  var id = engStr_(p.id), cat = engStr_(p.cat), title = engStr_(p.title), note = engStr_(p.note), fileId = engStr_(p.file_id), groupId = engStr_(p.group_id);
  if (!engIdOk_('EV', id)) return engFail_('bad_request', '圖面編號格式錯誤');
  if (!title || engTextLen_(title) > 60) return engFail_('bad_request', '圖面名稱要 1～60 字');
  if (engTextLen_(note) > 100) return engFail_('bad_request', '備註最多 100 字');
  if (!fileId) return engFail_('file_invalid', '沒有檔案');
  if (groupId && !engIdOk_('EG', groupId)) return engFail_('bad_request', '圖面群組編號格式錯誤');
  if (!ENG_DOC_CATS.some(function (x) { return x.code === cat; })) return engFail_('bad_request', '圖面分類錯誤');
  return engWithLock_(function () {
    var st = engStore_();
    var f = engResolveFolder_(c, st, p.folder);
    if (!f) return engFail_('not_found', ENG_MSG_NOT_FOUND);
    var dup = st.findAny('eng_docs', id);
    if (dup) {
      if (dup.purged === '' && dup.created_by === c.actor) { var rr = engDocOut_(c, st, f, id, dup.ver); if (rr.ok) rr.data.dup = true; return rr; }
      return engFail_('conflict', '這個編號已被使用，請重新整理後再送一次');
    }
    var verNo = 1, useGroup = '', useCat = cat;
    if (groupId) {
      var inGroup = st.vis('eng_docs').filter(function (d) { return d.group_id === groupId && f.folders.indexOf(d.folder) !== -1; });
      if (!inGroup.length) return engFail_('not_found', ENG_MSG_NOT_FOUND);
      inGroup.forEach(function (d) { if (d.ver_no >= verNo) verNo = d.ver_no + 1; });
      useGroup = groupId; useCat = inGroup[0].cat;
    } else {
      var taken = {};
      st.all('eng_docs').forEach(function (d) { taken[d.group_id] = true; });
      useGroup = engNewId_('EG', taken);
    }
    var bound = engFilesTry_(c, st, [fileId], ['doc'], 'doc', id, f.projectId, f.folder);
    if (!bound.ok) return bound;
    var row = { id: id, group_id: useGroup, folder: f.folder, cat: useCat, title: title, ver_no: verNo, file_id: fileId, note: note };
    engStampNew_(c, st, row, 'active');
    st.add('eng_docs', row);
    engLog_(st, c, 'engDocAdd', f.projectId, id, (groupId ? '上傳新版 v' + verNo : '新增圖面') + '「' + title + '」');
    return engDocOut_(c, st, f, id, row.ver);
  });
}

function handleEngDocSave_(token, p) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  p = p || {};
  var has = function (k) { return Object.prototype.hasOwnProperty.call(p, k); };
  var title = has('title') ? engStr_(p.title) : null, cat = has('cat') ? engStr_(p.cat) : null;
  if (title !== null && (!title || engTextLen_(title) > 60)) return engFail_('bad_request', '圖面名稱要 1～60 字');
  if (cat !== null && !ENG_DOC_CATS.some(function (x) { return x.code === cat; })) return engFail_('bad_request', '圖面分類錯誤');
  return engWithLock_(function () {
    var st = engStore_();
    var d = st.find('eng_docs', engStr_(p.id));
    var f = d ? engResolveFolder_(c, st, d.folder) : null;
    if (!d || !f || d.state === 'void') return engFail_('not_found', ENG_MSG_NOT_FOUND);
    var proj = f.projectId ? engGetProject_(st, f.projectId) : null;
    var g = engVerGate_(c, st, d, p, proj);
    if (g) return g.replay ? engDocOut_(c, st, f, d.id, d.ver) : g;
    st.vis('eng_docs').forEach(function (x) {
      if (x.group_id !== d.group_id || x.state === 'void') return;
      if (cat !== null) x.cat = cat;
      if (title !== null && x.id === d.id) x.title = title;
      engStampUpd_(c, x, x.id === d.id ? p.req_id : '');
      st.save('eng_docs', x);
    });
    engLog_(st, c, 'engDocSave', f.projectId, d.id, '改圖面「' + d.title + '」');
    return engDocOut_(c, st, f, d.id, d.ver);
  });
}

function handleEngDocVoid_(token, p) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  p = p || {};
  var reason = engStr_(p.reason);
  if (!reason || engTextLen_(reason) > ENG_REASON_MAX) return engFail_('reason_required', '作廢要寫原因（1～' + ENG_REASON_MAX + ' 字）');
  return engWithLock_(function () {
    var st = engStore_();
    var d = st.find('eng_docs', engStr_(p.id));
    var f = d ? engResolveFolder_(c, st, d.folder) : null;
    if (!d || !f || d.state === 'void') return engFail_('not_found', ENG_MSG_NOT_FOUND);
    var proj = f.projectId ? engGetProject_(st, f.projectId) : null;
    var g = engVerGate_(c, st, d, p, proj);
    if (g) return g.replay ? engDocOut_(c, st, f, d.id, d.ver) : g;
    d.state = 'void';   // 只改列，檔案不刪
    engStampUpd_(c, d, p.req_id);
    st.save('eng_docs', d);
    engLog_(st, c, 'engDocVoid', f.projectId, d.id, '作廢圖面「' + d.title + '」：' + reason);
    return engDocOut_(c, st, f, d.id, d.ver);
  });
}

// ============================================================
// 上線與清測試資料（只有 role admin）：engGoLive／engPurgeTest 互相把關（修正單 5）
// ============================================================

function engTestRowsLeft_(st) {
  var out = {}, total = 0;
  ENG_PURGE_TABLES.forEach(function (t) {
    var n = st.all(t).filter(function (o) { return o.test === true && o.purged === ''; }).length;
    if (n) { out[t] = n; total += n; }
  });
  return { tables: out, total: total };
}

function handleEngGoLive_(token, p) {
  var c = engEnter_(token, 'any');
  if (!c.ok) return c;
  if (!c.isAdmin) return engFail_('forbidden', '只有系統管理者可以開始正式使用');
  p = p || {};
  if (p.confirm !== ENG_LIVE_CONFIRM) return engFail_('bad_request', '請輸入「' + ENG_LIVE_CONFIRM + '」確認');
  return engWithLock_(function () {
    var st = engStore_();
    if (engLive_(st)) return { ok: true, data: { live: true, already: true } };
    var left = engTestRowsLeft_(st);
    if (left.total) return engFail_('test_rows_left', '還有 ' + left.total + ' 筆測試資料沒清掉，請先清除測試資料', { tables: left.tables });
    engSetSetting_(st, c, 'live', 'TRUE');
    engSetSetting_(st, c, 'live_at', c.today);
    engLog_(st, c, 'engGoLive', '', '', '開始正式使用');
    return { ok: true, data: { live: true } };
  });
}

function engBatchOk_(s) { return typeof s === 'string' && /^PB-[0-9A-Z]{6,12}-[0-9A-Z]{4}$/.test(s); }
function engFilePurgeWrite_(st, row, value) {
  var col = ENG_FILES_H.indexOf('purged') + 1;
  stfSheet_('eng_files').getRange(row, col, 1, 1).setValues([[value === '' ? '' : JSON.stringify(value)]]);
}

function handleEngPurgeTest_(token, p) {
  var c = engEnter_(token, 'any');
  if (!c.ok) return c;
  if (!c.isAdmin) return engFail_('forbidden', '只有系統管理者可以清除測試資料');
  p = p || {};
  var undo = engStr_(p.undo_batch);
  if (!undo && p.confirm !== ENG_PURGE_CONFIRM) return engFail_('bad_request', '請輸入「' + ENG_PURGE_CONFIRM + '」確認');
  return engWithLock_(function () {
    var st = engStore_();
    if (engLive_(st)) return engFail_('already_live', '已經開始正式使用，不能再清測試資料或救回');
    var counts = {};
    if (undo) {
      if (!engBatchOk_(undo)) return engFail_('bad_request', '批次編號格式錯誤');
      var rec = engSetting_(st, 'purge:' + undo);
      if (!rec) return engFail_('not_found', '找不到這個批次');
      if (engSetting_(st, 'purge:' + undo + ':undone')) return { ok: true, data: { batch: undo, restored: {}, already: true } };
      ENG_PURGE_TABLES.forEach(function (t) {
        st.all(t).forEach(function (o) { if (o.purged === undo) { o.purged = ''; st.save(t, o); counts[t] = (counts[t] || 0) + 1; } });
      });
      var fileIds = [];
      st.all('eng_settings').forEach(function (s) { if (s.key.indexOf('purge:' + undo + ':f') === 0) { try { fileIds = fileIds.concat(JSON.parse(s.value)); } catch (e) { /* 略過壞掉的 */ } } });
      var fset = {};
      fileIds.forEach(function (x) { fset[x] = true; });
      st.all('eng_files').forEach(function (f) { if (fset[f.id] && f.purged === undo) { engFilePurgeWrite_(st, f._row, ''); f.purged = ''; counts.eng_files = (counts.eng_files || 0) + 1; } });
      engSetSetting_(st, c, 'purge:' + undo + ':undone', engNowIso_());
      engLog_(st, c, 'engPurgeUndo', '', undo, '救回測試資料批次 ' + undo);
      return { ok: true, data: { batch: undo, restored: counts } };
    }
    var batch = engNewId_('PB', null);
    var ids = {};
    ENG_PURGE_TABLES.forEach(function (t) {
      st.all(t).forEach(function (o) {
        if (o.test === true && o.purged === '') { o.purged = batch; st.save(t, o); counts[t] = (counts[t] || 0) + 1; ids[o.id] = true; }
      });
    });
    // 綁到被清掉的資料的檔：一起隱藏（磁碟檔留著、讀不到）；批次紀錄存檔號，undo 才救得回
    var files = [];
    st.all('eng_files').forEach(function (f) {
      if (f.purged === '' && (ids[f.bound_id] || (f.project_id && ids[f.project_id]))) { engFilePurgeWrite_(st, f._row, batch); f.purged = batch; files.push(f.id); }
    });
    if (files.length) counts.eng_files = files.length;
    engSetSetting_(st, c, 'purge:' + batch, JSON.stringify({ at: engNowIso_(), counts: counts }));
    for (var i = 0, n = 0; i < files.length; i += 1500, n++) engSetSetting_(st, c, 'purge:' + batch + ':f' + n, JSON.stringify(files.slice(i, i + 1500)));
    engLog_(st, c, 'engPurgeTest', '', batch, '清除測試資料批次 ' + batch);
    return { ok: true, data: { batch: batch, purged: counts } };
  });
}

// ============================================================
// 給 EngFiles.gs 的介面：這個人讀不讀得了這個檔（C 表最後一列的規則；放這裡是因為要看變更單與專案狀態）
// fileRow＝eng_files 一列（已解碼的物件）；c＝apvEnter_ 脈絡（至少要有 perms、isAdmin、user／me）
// ============================================================
function engFileReadable_(c, fileRow) {
  if (!c || !fileRow) return false;
  var r = engRoles_(c);
  if (engStr_(fileRow.purged) !== '') return false;
  var state = engStr_(fileRow.state);
  var actor = c.me && c.me.emp ? String(c.me.emp) : (c.user ? 'U:' + String(c.user.id) : '');
  if (state === 'uploaded') return !!r.edit && actor !== '' && engStr_(fileRow.owner) === actor;   // 還沒綁的檔：只有上傳者本人（工）
  if (state !== 'bound') return false;
  if (!r.edit && !r.fin) return false;   // 營與其他人：一律不行
  var bt = engStr_(fileRow.bound_type);
  if (r.fin && !r.edit && bt !== 'change_signed') return false;   // 財：只有簽回報價單
  var st = engStore_();
  // 專案被清測試資料（purged）＝find 看不到：連工也讀不到
  var pid = engStr_(fileRow.project_id);
  if (pid !== '' && !st.find('eng_projects', pid)) return false;
  var table = bt.indexOf('change_') === 0 ? 'eng_changes' : bt === 'diary' ? 'eng_diary' : bt === 'hv_item' ? 'eng_hv_items' : (bt === 'defect' || bt === 'defect_fix') ? 'eng_defects' : bt === 'doc' ? 'eng_docs' : '';
  if (table === '' && typeof engExtFileReadable_ === 'function') return engExtFileReadable_(c, r, st, fileRow);   // 第二～四批新綁定類型的讀取規則（EngExt.gs）
  if (table === '') return false;
  var target = st.find(table, engStr_(fileRow.bound_id));
  if (!target) return false;                                        // 綁定對象被清掉或不存在
  if (table === 'eng_changes' && target.state === 'void') return false;   // 變更單作廢：誰都不行
  return true;
}
