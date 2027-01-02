/**
 * 鼎兆元管理系統｜第三期表單簽核 — 資料表、action handler、jobs 專用全域函式
 * 正本規格：docs/approvals/spec.md（§14 設計審修正優先）＋ api.md（每支 action 的形狀）＋ plan.md（共用契約）。
 *
 * 依賴：Auth.gs（authResolveSession_／hasPerm_／readUsersRows_）、Staff.gs（org／staff 讀寫小工具）、ApprovalRoute.gs（路線、金額）。
 * 規則：
 *  - 每支 handler 自己驗 token（authResolveSession_，每次重查 active）；寫入類 action 由 Code.gs 的 MUTATING_ACTIONS 統一拿全域鎖。
 *  - 改單的 action 必帶 rev（改步驟的另帶 step），不符一律 conflict（spec §14.2）。
 *  - 失敗統一 {ok:false, error:'<代碼>', message:'<中文>'}（api.md）。
 *  - 檔案（照片、簽名）不進資料表，apv_files 只記帳；jobs 專用全域函式（結尾 _ 且不在 Code.gs 分派表）見檔尾。
 * ⚠ 本檔與 repo 任何地方都不得出現真實同仁資料（dzy 是 public repo）；events 的 note 不寫個資。
 */

var APV_SHEET_FORMS = 'apv_forms';
var APV_SHEET_EVENTS = 'apv_events';
var APV_SHEET_FILES = 'apv_files';
var APV_SHEET_THR = 'apv_thresholds';
var APV_SHEET_THRLOG = 'apv_threshold_log';
var APV_SHEET_REVS = 'apv_revisions';
var APV_SHEET_PNL = 'apv_pnl';

var APV_FORM_HEADERS = ['id', 'type', 'status', 'sender', 'unit', 'subject', 'amount', 'body_json', 'route_json', 'step', 'step_at',
  'handler_dept', 'created_at', 'updated_at', 'rev', 'client_id'];
var APV_EVENT_HEADERS = ['at', 'form_id', 'rev', 'actor', 'action', 'note', 'sha256'];
var APV_FILE_HEADERS = ['id', 'owner', 'form_id', 'path', 'bytes', 'sha256', 'created_at', 'kind', 'state', 'seq', 'rev', 'deleting_at'];
var APV_THR_HEADERS = ['form_type', 'seq', 'max_amount', 'store_role', 'hq_role', 'ver'];
var APV_THRLOG_HEADERS = ['at', 'actor', 'form_type', 'before_json', 'after_json'];
var APV_PNL_HEADERS = ['form_id', 'state', 'store_id', 'month', 'acc_id', 'amount', 'row_id', 'tries', 'last_code', 'next_at', 'updated_at'];
var APV_REV_HEADERS = ['form_id', 'rev', 'at', 'body_json', 'amount', 'files_json', 'route_json', 'thr_ver', 'sha256'];

// 2026-12-13 差旅餐費（type＝travel；docs/approvals/travel-spec.md 第 1.4、9 節）：四張新表，只新增不動舊表；setupApprovals 補建
var APV_SHEET_TCFG = 'apv_travel_cfg';
var APV_SHEET_TSNAP = 'apv_trip_snap';
var APV_SHEET_GEO = 'apv_geo';
var APV_SHEET_GEOCACHE = 'apv_geo_cache';
var APV_TCFG_HEADERS = ['ver', 'cfg_json', 'updated_at', 'updated_by'];
var APV_TSNAP_HEADERS = ['emp', 'date', 'fetched_at', 'state', 'fresh_at', 'rows_json'];
var APV_GEO_HEADERS = ['id', 'owner', 'at', 'from_text', 'to_text', 'from_key', 'to_key', 'from_label', 'to_label', 'meters', 'status', 'err'];
var APV_GEOCACHE_HEADERS = ['key', 'kind', 'value_json', 'at'];

var APV_THR_DEFAULT = [
  ['spend', 1, 5000, 'head', 'head', 1],
  ['spend', 2, 10000, 'brand_dir', 'head', 1],
  ['spend', 3, 30000, 'gm', 'gm', 1],
  ['spend', 4, '', 'chair', 'chair', 1]
];

var APV_CATEGORIES = ['repair', 'food', 'misc', 'transport', 'supplies', 'other'];
var APV_CATEGORY_NAME = { repair: '設備維修', food: '食材臨時採購', misc: '雜支', transport: '交通', supplies: '文具耗材', other: '其他' };
// 個人代墊自訂類別（2026-12-15）：category 仍存 'other'（損益照舊 A107、退回舊版程式時舊單照常顯示「其他」），自訂名稱另存選填欄位 body.category_note
var APV_CAT_NOTE_MAX = 20;
/** 自訂類別名稱正規化＋檢查：連續空白與換行併成一個空白、去頭尾空白、最多 20 字（以字元計）、拒收控制字元與零寬／雙向控制字元。回 {ok, note} 或 {ok:false, msg}；空字串＝沒有自訂（note ''） */
function apvCatNoteCheck_(v) {
  if (v === undefined || v === null) return { ok: true, note: '' };
  if (typeof v !== 'string') return { ok: false, msg: '自訂類別名稱格式錯誤' };
  var s = v.replace(/\s+/g, ' ').replace(/^ | $/g, '');
  if (/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁤⁦-⁩﻿]/.test(s)) return { ok: false, msg: '自訂類別名稱不能含控制字元' };
  if (Array.from(s).length > APV_CAT_NOTE_MAX) return { ok: false, msg: '自訂類別名稱最多 ' + APV_CAT_NOTE_MAX + ' 字' };
  if (APV_CATEGORIES.indexOf(s) !== -1) return { ok: false, msg: '這個名稱不能使用，請換一個' };   // 跟內部代碼（repair、other…）同字的不收：月底清單的類別欄是名稱表查表顯示，會被顯示成別的類別
  return { ok: true, note: s };
}
/** 中文類別名 → 代碼（'交通' → 'transport'）；對不到 ''。自訂名稱剛好等於既有名稱時改選回既有類別 */
function apvCatIdByName_(name) {
  for (var i = 0; i < APV_CATEGORIES.length; i++) if (APV_CATEGORY_NAME[APV_CATEGORIES[i]] === name) return APV_CATEGORIES[i];
  return '';
}
/** 可以用自訂類別、費用歸屬單位的單種：個人代墊；單位請款（2027-01-02，docs/approvals/unitpay-cost-unit.md） */
var APV_COST_TYPES = ['advance', 'unitpay'];
/** 這張單的自訂類別名稱；只有個人代墊、單位請款且類別是 other 才有，沒有回 ''。顯示用：有它就用它，沒有就照舊的名稱表 */
function apvCatNoteOf_(type, b) {
  if (APV_COST_TYPES.indexOf(type) === -1 || !b || b.category !== 'other' || typeof b.category_note !== 'string') return '';
  return apvStr_(b.category_note);
}
/** 類別代碼 → 顯示名；查表只認自己的鍵（constructor、__proto__ 這類名稱不會查到 Object 原型上的東西） */
function apvCatNameOf_(x) {
  return Object.prototype.hasOwnProperty.call(APV_CATEGORY_NAME, x) ? APV_CATEGORY_NAME[x] : x;
}
// 2026-11-18：可以「新送」的種類；費用請款 expense 只剩舊單的退回再送（引擎照舊，apvResubmit 不受這張表限制）
var APV_SUBMIT_TYPES = ['purchase', 'personnel', 'advance', 'unitpay'];
var APV_TYPE_NAME = { purchase: '請購', expense: '費用請款', personnel: '人事異動', advance: '個人代墊', unitpay: '單位請款', travel: '差旅餐費' };
// 差旅餐費：開關 Script Property APV_TRAVEL_ON（只有值恰好是 '1' 才能「新送」；已存在的單照常簽核、匯款、推損益、匯出、再送）；明細收據上限 30 張（其他種類 5 張）
var APV_TRAVEL_PROP_ON = 'APV_TRAVEL_ON';
// 差旅餐費「住宿」明細（2026-12-14）：開關 Script Property APV_TRAVEL_STAY_ON（恰好 '1' 才能新送含住宿的單；沒開＝前端不顯示住宿、後端拒收；已存在含住宿的單的簽核、匯款、匯出、損益、詳情都不看開關；退回再送只限原單本來就有住宿的）
var APV_TRAVEL_STAY_PROP_ON = 'APV_TRAVEL_STAY_ON';
// 個人代墊核決表（2026-12-14；docs/approvals/adv-matrix.md）：APV_ADV_MATRIX_ON 恰好 '1'＝新送與退回再送的個人代墊走新規則（已送出的單看路線快照、不看開關）；
// APV_ADV_HEADS＝訓練部總監、工程部總監、財務部總監三關的指定簽核人「training:<編號>,eng:<編號>,fin:<編號>」，沒指定的部門找主要部門總監
var APV_ADV_PROP_ON = 'APV_ADV_MATRIX_ON';
var APV_ADV_PROP_HEADS = 'APV_ADV_HEADS';
// 個人代墊＋差旅餐費簽核路線第二版（2026-12-15 主管看圖確認；docs/approvals/adv-matrix.md 第 10 節）：APV_ROUTE_V2_ON 恰好 '1'＝
// 新送與退回再送的個人代墊與差旅餐費都照 APV_ADV_MATRIX2 逐關簽、不附加財務部主管（不看 APV_ADV_MATRIX_ON）。其他值＝與改版前逐字相同。
// 已送出的單看路線快照、不看開關。單位請款、人事異動不受影響。
var APV_ROUTE_V2_PROP_ON = 'APV_ROUTE_V2_ON';
// 單位請款固定三關（2026-12-23 主管定案；docs/approvals/spec.md 第 18 節）：APV_UNITPAY_V2_ON 恰好 '1'＝新送與退回再送的單位請款不分金額走
// 單位主管→單位會計→財務部主管。其他值＝與改版前逐字相同。已送出的單看路線快照（route.unitpay）、不看開關。
var APV_UNITPAY_V2_PROP_ON = 'APV_UNITPAY_V2_ON';
// 2026-12-28 個人代墊「費用歸屬單位」（docs/approvals/adv-cost-unit.md，第 2b 節）：恰好 '1' 才能替別的單位代墊。
// 其他值＝新單一律歸送件人自己的單位；已經帶歸屬單位的單照單上的內容走、不看開關。
var APV_COST_PROP_ON = 'APV_ADV_COST_UNIT_ON';
// 2026-12-29 指定名單：列在上面的同仁可以替全部啟用單位代墊（同總部總監）。員工代碼、逗號分隔；沒設、空字串＝沒有人。一樣受上面的開關管。
var APV_COST_PROP_ALL_EMPS = 'APV_COST_ALL_UNIT_EMPS';
// 2026-12-29 個人代墊以外的單種，「同一個 client_id、內容不同」要不要擋（docs/approvals/adv-cost-unit.md 第 13 節）：
// 值＝要比的單種（unitpay、personnel、travel，逗號分隔）；沒設＝都不比，與改版前相同。個人代墊一律比、不看這個開關。
var APV_DUP_PROP = 'APV_DUP_CHECK_TYPES';
var APV_DUP_TYPES = ['unitpay', 'personnel', 'travel'];
var APV_TRAVEL_FILE_MAX = 30;
var APV_TRAVEL_BODY_MAX = 40000;                                  // body_json 上限：備份到 Google 試算表單格 50,000 字，保守設 40,000
var APV_TRAVEL_OTHER_STATUS = ['signing', 'handling', 'done', 'exception'];   // 算「有效」的差旅單（跨張查重用）；退回、撤回、作廢不算
var APV_TRAVEL_PNL_ACC = 'A105';                                  // 損益「請款-交通」；spec Q1 待主管，科目集中在這一個常數
var APV_TRAVEL_SNAP_STATES = ['ok', 'none', 'pending', 'unavailable'];
var APV_TRAVEL_GEO_STATUS = ['ok', 'not_found', 'unavailable', 'quota'];
var APV_TRAVEL_RT_KEEP_MS = 365 * 24 * 60 * 60 * 1000;            // 座標對→公尺快取保存 365 天（spec 2.3）
var APV_FILE_LIMIT = { receipt: 180 * 1024, sign: 100 * 1024 };
var APV_FILE_DAILY_QUOTA = 60;
var APV_FILE_MAX_PER_FORM = 5;
var APV_FILE_ID_RE = /^F[0-9A-Z]{8,24}$/;
var APV_LIST_MAX = 200;
var APV_DIGEST_MAX = 1000;
var APV_NOTE_MAX = 200;
var APV_ACTIVE_STATUSES = ['signing', 'handling', 'exception'];

// 費用請款 → 損益試算（契約：結案 done 的 expense 由 mini 推進損益；單位代碼皆已在 Staff.gs org 種子核對存在）
// dzy org unit code → 損益 store_id；不在表內（小辛辣美村／南昌、一悟各店）一律不推
var APV_PNL_UNIT_STORE = {
  'mala-gf': 'S01', 'dzy-hq': 'S10', 'ck': 'S11', 'mzt-hq': 'S20', 'mzt-js': 'S21', 'mzt-gf': 'S22',
  'mzt-lzl': 'S23', 'mzt-mc': 'S24', 'mzt-wx': 'S25', 'mzt-rg': 'S26', 'mala-hq': 'S30'
};
// 請款類別 → 損益「請款-」科目（損益 seed/mala-template.json version 5）
var APV_PNL_CATEGORY_ACC = { repair: 'A102', food: 'A103', misc: 'A104', transport: 'A105', supplies: 'A106', other: 'A107' };
var APV_PNL_BACKOFF_FIRST_MS = 30 * 60 * 1000;
var APV_PNL_BACKOFF_MAX_MS = 6 * 60 * 60 * 1000;
var APV_PNL_ALERT_TRIES = 6;
var APV_PNL_CLAIM_MAX = 50;
var APV_PNL_MONTH_BACK = 12;                       // 支出月早於「台北當月往前 12 個月」不推（年份打錯會在損益生出孤兒月）
var APV_PNL_AGED_MS = 7 * 24 * 60 * 60 * 1000;     // 結案後超過 7 天還沒推進去 → 進 stat 問題清單
var APV_TRAVEL_NOSTORE_ALERT_MS = 30 * 24 * 60 * 60 * 1000;   // 差旅單無損益對照：結案 30 天內列進 stat 問題清單（B3；之後只留匯出、匯款清單註記與 no_store 總數）

// ============================================================
// 1. 小工具
// ============================================================

function apvFail_(error, message) { return { ok: false, error: error, message: message || '' }; }
function apvForbidden_(message) { return apvFail_('forbidden', message || '沒有權限'); }
function apvNow_() { return Date.now(); }
function apvStr_(v) { return (v === undefined || v === null) ? '' : String(v).trim(); }
function apvNum_(v) { return (v === '' || v === undefined || v === null) ? null : Number(v); }

function apvCols_(headers) {
  var m = {};
  headers.forEach(function (h, i) { m[h] = i; });
  return m;
}

/** 台北時間（UTC+8）拆欄；不靠 Utilities／執行環境時區，好測 */
function apvTaipei_(ms) {
  var t = new Date(ms + 8 * 60 * 60 * 1000);
  var pad = function (n) { return (n < 10 ? '0' : '') + n; };
  var y = t.getUTCFullYear();
  return { y: y, m: pad(t.getUTCMonth() + 1), d: pad(t.getUTCDate()), yy: pad(y % 100) };
}
function apvYmd6_(ms) { var t = apvTaipei_(ms); return t.yy + t.m + t.d; }
function apvYmd8_(ms) { var t = apvTaipei_(ms); return t.y + t.m + t.d; }
function apvMonth_(ms) { var t = apvTaipei_(ms); return t.y + '-' + t.m; }

function apvDateOk_(s) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s));
  if (!m) return false;
  var y = +m[1], mo = +m[2], d = +m[3];
  if (y < 2000 || y > 2100) return false;
  var dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** 文字欄：必須是字串，trim 後長度在 min..max；否則回 null */
function apvText_(v, min, max) {
  if (typeof v !== 'string') return null;
  var s = v.trim();
  if (s.length < min || s.length > max) return null;
  return s;
}

function apvSha256Hex_(text) {
  var d = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text);
  var hex = '';
  for (var i = 0; i < d.length; i++) hex += ((d[i] + 256) % 256 + 256).toString(16).slice(1);
  return hex;
}

/** 這一版的證據雜湊（spec §14.1）：body_json＋amount＋files_json */
function apvRevHash_(bodyJson, amount, filesJson) {
  return apvSha256Hex_(bodyJson + '|' + (amount === null || amount === undefined ? '' : amount) + '|' + filesJson);
}

function apvParseJson_(s, fallback) {
  try { return JSON.parse(s); } catch (e) { return fallback; }
}

// ---- 試算表讀寫（沿用 Staff.gs 的純文字寫入，避免公式注入）----

function apvRows_(name, headers) {
  var cols = apvCols_(headers);
  return stfReadRows_(name, headers.length).map(function (v, i) {
    var o = {};
    Object.keys(cols).forEach(function (h) { o[h] = v[cols[h]]; });
    return { row: i + 2, o: o };
  });
}
function apvPutRow_(name, headers, rowNumber, o) {
  stfWriteRow_(name, rowNumber, headers.map(function (h) { return (o[h] === undefined || o[h] === null) ? '' : o[h]; }), headers.length);
}
function apvAppendObj_(name, headers, o) {
  stfAppendRow_(name, headers.map(function (h) { return (o[h] === undefined || o[h] === null) ? '' : o[h]; }), headers.length);
}

// ---- 單據 ----

function apvParseForm_(o) {
  var f = {};
  APV_FORM_HEADERS.forEach(function (h) { f[h] = o[h]; });
  f.id = apvStr_(f.id);
  f.type = apvStr_(f.type);
  f.status = apvStr_(f.status);
  f.sender = apvStr_(f.sender).toUpperCase();
  f.subject = apvStr_(f.subject).toUpperCase();
  f.unit = apvStr_(f.unit);
  f.handler_dept = apvStr_(f.handler_dept);
  f.client_id = apvStr_(f.client_id);
  f.amount = apvNum_(f.amount);
  f.step = apvNum_(f.step);
  f.step_at = Number(f.step_at) || 0;
  f.created_at = Number(f.created_at) || 0;
  f.updated_at = Number(f.updated_at) || 0;
  f.rev = Number(f.rev) || 1;
  f.route = apvParseJson_(f.route_json, { v: 1, steps: [] });
  return f;
}
function apvBodyOf_(f) { return apvParseJson_(f.body_json, {}); }

function apvReadForms_() {
  return apvRows_(APV_SHEET_FORMS, APV_FORM_HEADERS).map(function (r) { return { row: r.row, f: apvParseForm_(r.o) }; })
    .filter(function (r) { return r.f.id !== ''; });
}
function apvFindForm_(id) {
  var list = apvReadForms_();
  for (var i = 0; i < list.length; i++) if (list[i].f.id === id) return list[i];
  return null;
}
function apvSaveForm_(fr) {
  var f = fr.f;
  f.route_json = JSON.stringify(f.route);
  apvPutRow_(APV_SHEET_FORMS, APV_FORM_HEADERS, fr.row, f);
}

function apvAddEvent_(f, actor, action, note, sha, at) {
  apvAppendObj_(APV_SHEET_EVENTS, APV_EVENT_HEADERS, { at: at || apvNow_(), form_id: f.id, rev: f.rev, actor: actor, action: action, note: note || '', sha256: sha || '' });
}
function apvReadEvents_(formId) {
  var out = [];
  apvRows_(APV_SHEET_EVENTS, APV_EVENT_HEADERS).forEach(function (r) {
    if (!formId || apvStr_(r.o.form_id) === formId) {
      out.push({ at: Number(r.o.at) || 0, form_id: apvStr_(r.o.form_id), rev: Number(r.o.rev) || 0, actor: apvStr_(r.o.actor), action: apvStr_(r.o.action), note: apvStr_(r.o.note), sha256: apvStr_(r.o.sha256) });
    }
  });
  return out;
}
function apvReadRevisions_(formId) {
  return apvRows_(APV_SHEET_REVS, APV_REV_HEADERS).filter(function (r) { return apvStr_(r.o.form_id) === formId; })
    .map(function (r) { return { rev: Number(r.o.rev) || 0, at: Number(r.o.at) || 0, sha256: apvStr_(r.o.sha256) }; });
}
function apvCurrentSha_(f) {
  var revs = apvReadRevisions_(f.id);
  for (var i = 0; i < revs.length; i++) if (revs[i].rev === f.rev) return revs[i].sha256;
  return '';
}

// ---- 核決權限表 ----

function apvReadTable_() {
  if (!stfSheet_(APV_SHEET_THR)) return null;
  var rows = apvRows_(APV_SHEET_THR, APV_THR_HEADERS).filter(function (r) { return apvStr_(r.o.form_type) === 'spend'; });
  if (!rows.length) return null;
  rows.sort(function (a, b) { return Number(a.o.seq) - Number(b.o.seq); });
  return {
    ver: Number(rows[0].o.ver) || 0,
    rows: rows.map(function (r) {
      return { seq: Number(r.o.seq), max: apvNum_(r.o.max_amount), store_role: apvStr_(r.o.store_role), hq_role: apvStr_(r.o.hq_role) };
    })
  };
}

// ---- 檔案帳 ----

function apvReadFiles_() {
  return apvRows_(APV_SHEET_FILES, APV_FILE_HEADERS).map(function (r) {
    var o = r.o;
    return { row: r.row, o: { id: apvStr_(o.id), owner: apvStr_(o.owner).toUpperCase(), form_id: apvStr_(o.form_id), path: apvStr_(o.path), bytes: Number(o.bytes) || 0,
      sha256: apvStr_(o.sha256), created_at: Number(o.created_at) || 0, kind: apvStr_(o.kind), state: apvStr_(o.state), seq: Number(o.seq) || 0, rev: apvNum_(o.rev), deleting_at: Number(o.deleting_at) || 0 } };
  }).filter(function (r) { return r.o.id !== ''; });
}
function apvSaveFile_(fr) { apvPutRow_(APV_SHEET_FILES, APV_FILE_HEADERS, fr.row, fr.o); }

/**
 * 綁定前檢查（spec §14.9）：擁有者＝本人、種類相符、狀態 uploaded（重送時允許「已綁在同一張單」的舊檔）。
 * 回 {ok:true, items} 或 {ok:false,...}；不寫入。
 */
function apvCheckFiles_(ids, owner, kind, formId) {
  var all = apvReadFiles_();
  var items = [];
  for (var i = 0; i < ids.length; i++) {
    var hit = null;
    for (var j = 0; j < all.length; j++) if (all[j].o.id === ids[i]) { hit = all[j]; break; }
    if (!hit) return apvFail_('file_invalid', '找不到檔案 ' + ids[i]);
    if (hit.o.owner !== owner) return apvFail_('file_invalid', '檔案不是你上傳的');
    if (hit.o.kind !== kind) return apvFail_('file_invalid', '檔案種類不符');
    var reusable = hit.o.state === 'bound' && formId !== '' && hit.o.form_id === formId;
    if (hit.o.state !== 'uploaded' && !reusable) return apvFail_('file_invalid', '檔案已使用或已失效');
    items.push(hit);
  }
  return { ok: true, items: items };
}
function apvBindFiles_(items, formId, rev) {
  items.forEach(function (fr) { fr.o.state = 'bound'; fr.o.form_id = formId; fr.o.rev = rev; apvSaveFile_(fr); });
}
function apvFilesOfForm_(allFiles, f) {
  return allFiles.filter(function (x) { return x.o.form_id === f.id && x.o.state === 'bound' && x.o.rev === f.rev; })
    .map(function (x) { return { id: x.o.id, kind: x.o.kind, bytes: x.o.bytes }; });
}

/** 檔案 id 陣列：去重、格式、數量。回陣列或 null */
function apvFileIds_(v, max) {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > max) return null;
  var out = [];
  for (var i = 0; i < v.length; i++) {
    if (typeof v[i] !== 'string' || !APV_FILE_ID_RE.test(v[i])) return null;
    if (out.indexOf(v[i]) === -1) out.push(v[i]);
  }
  return out;
}

// ============================================================
// 2. 進場：驗身分＋讀組織／人員目錄
// ============================================================

/** 讀組織與人員目錄（沒有登入者也能用：摘要、對帳） */
function apvDirectory_() {
  var org = stfReadOrg_();
  var extra = stfReadExtraMap_();
  var uact = {};
  readUsersRows_().forEach(function (r) { uact[String(r[AUTH_USERS_COL.id])] = isActiveValue_(r[AUTH_USERS_COL.active]); });
  var people = stfAllRows_().map(function (r) {
    var emp = stfNormEmp_(r.values[STF_COL.emp_no]);
    return apvPerson_(r.values, org, stfSplitCodes_(extra[emp]), uact[stfStr_(r.values[STF_COL.user_id])] === true, extra[emp] || '');
  });
  var byEmp = {};
  people.forEach(function (p) { byEmp[p.emp] = p; });
  return { org: org, people: people, byEmp: byEmp };
}

/**
 * 驗 token 並建好本次請求的脈絡。失敗回 {ok:false,...}；成功回
 * {ok:true, user, perms, isStaffPerm, isAdmin, org, people, byEmp, me, actor, now}（me＝本人的 staff 列，沒有就是 null）
 */
function apvEnter_(token) {
  var sess = authResolveSession_(token);
  if (!sess.ok) return apvFail_('unauthorized', sess.error);
  var d = apvDirectory_();
  var me = null;
  d.people.forEach(function (p) { if (p.uid !== '' && p.uid === String(sess.user.id)) me = p; });
  return {
    ok: true, user: sess.user, perms: sess.perms,
    isStaffPerm: hasPerm_(sess.perms, 'platform.staff'),
    isAdmin: String(sess.user.role) === 'admin',
    org: d.org, people: d.people, byEmp: d.byEmp, me: me,
    actor: me ? me.emp : String(sess.user.id),
    now: apvNow_()
  };
}

function apvName_(c, emp) {
  if (emp === 'system') return '系統';
  var p = c.byEmp[emp];
  return p ? p.name : emp;
}
function apvUnitName_(c, unit) { return c.org.unit[unit] ? c.org.unit[unit].name : unit; }

/**
 * 路線計算用的脈絡：送件人（與人事單的對象）永遠不能簽自己的單。
 * 個人代墊核決表的單（route.matrix）：查「送件人是誰」一律回送出當時的單位／部門（f.unit、matrix.dept），與月底清單同一支 apvAdvmRCtx_；
 * 送件人後來調動，未簽的關仍由送出時單位的現任簽核人簽，新單位的主管看不到。其他單照送件人現在的身分，行為不變。
 */
function apvRCtx_(c, f) {
  var ovCheck = APV_OVCHECK_TYPES.indexOf(f.type) !== -1;
  if (APV_MATRIX_TYPES.indexOf(f.type) !== -1 && f.route && f.route.matrix) {
    return Object.assign(apvAdvmRCtx_(c, { emp: f.sender, unit: f.unit, dept: apvStr_(f.route.matrix.dept) }), { ovCheck: ovCheck });
  }
  var ex = [f.sender];
  if (f.subject) ex.push(f.subject);
  var rc = { org: c.org, people: c.people, byEmp: c.byEmp, exclude: ex, ovCheck: ovCheck };
  if (APV_MATRIX_TYPES.indexOf(f.type) !== -1) rc.advHeads = apvAdvHeadsNow_(c);
  if (f.type === 'unitpay') {
    rc.unitAccts = function (unit) { return apvUnitAcctsNow_(c, unit); };
    if (f.route && f.route.unitpay) rc.byEmp = apvUnitpayByEmp_(c, f);
  }
  return rc;
}
/** 單位目前有效的會計（匯款清單「單位會計」設定；同一次請求只讀一次表）：換會計、離職、調出財務部都即時反映 */
function apvUnitAcctsNow_(c, unit) {
  if (!c.unitAccts) c.unitAccts = apvReadAccts_();
  return apvAcctLive_(c, c.unitAccts[unit] ? c.unitAccts[unit].emps : []);
}
/** 固定三關的單：查「送件人是誰」時，單位一律回送出當時的（調動後，未簽的關仍由送出時品牌的現任總監簽）；職稱、職級照現在（只有第 3 關往上找時的現行做法會看） */
function apvUnitpayByEmp_(c, f) {
  var unit = f.route.unitpay.unit, u = c.org.unit[unit], by = Object.create(c.byEmp);
  by[f.sender] = Object.assign({}, c.byEmp[f.sender] || {}, { emp: f.sender, unit: unit, brand: u ? u.parent : '', ladder: u ? (u.ladder || 'store') : '' });
  return by;
}
/** 可能走核決表（route.matrix）的單種：個人代墊、差旅餐費（2026-12-15）。單位請款、人事異動、舊單種不會有 matrix */
var APV_MATRIX_TYPES = ['advance', 'travel'];
/**
 * 改派的人每次重驗資格、沒真的簽過不算簽過（2026-12-23 主管；docs/approvals/spec.md 第 19 節）的單種，新舊路線都是。
 * 單位請款只有固定三關（route.unitpay）適用、看路線不看這裡；請購、費用請款、舊路線的單位請款照舊。
 */
var APV_OVCHECK_TYPES = ['advance', 'travel', 'personnel'];

/** 這張單的改派要不要每次重驗 */
function apvOvChecked_(f) { return APV_OVCHECK_TYPES.indexOf(f.type) !== -1 || !!(f.route && f.route.unitpay); }

/** 個人代墊新規則的開關（恰好 '1'） */
function apvAdvMatrixOn_() { return PropertiesService.getScriptProperties().getProperty(APV_ADV_PROP_ON) === '1'; }
/** 個人代墊＋差旅餐費第二版路線的開關（恰好 '1'） */
function apvRouteV2On_() { return PropertiesService.getScriptProperties().getProperty(APV_ROUTE_V2_PROP_ON) === '1'; }
/** 單位請款固定三關的開關（恰好 '1'） */
function apvUnitpayV2On_() { return PropertiesService.getScriptProperties().getProperty(APV_UNITPAY_V2_PROP_ON) === '1'; }
/** 各部門指定簽核人（同一次請求只讀一次）；可指定的部門＝啟用中的總部部門 */
function apvAdvHeadsNow_(c) {
  if (!c.advHeads) c.advHeads = apvAdvParseHeads_(PropertiesService.getScriptProperties().getProperty(APV_ADV_PROP_HEADS), apvAdvHeadDepts_(c.org));
  return c.advHeads;
}

/** signing 的單懶式重解（spec §14.5）：只在記憶體裡算，回 apvAdvance_ 結果；非 signing 回 null */
function apvEffOf_(c, f) {
  if (f.status !== 'signing') return null;
  return apvAdvance_(f.route, apvRCtx_(c, f));
}

function apvRoleLabel_(role) { return APV_ROLE_LABEL[role] || apvAdvRoleLabel_(role); }
/** 某一關（或 skip／dup 紀錄）的中文名：部門總監用建路線時就寫好的「<部門>總監」，其餘同 apvRoleLabel_（舊單的文字不變） */
function apvStepRoleLabel_(s) { return s && s.role === 'adv_dept' && s.label ? s.label : apvRoleLabel_(s ? s.role : ''); }

/** 跳過一關的事件文字。self／warn 只有個人代墊核決表（matrix 路線）會有 */
function apvSkipNote_(s) {
  if (s.merged) return apvStepRoleLabel_(s) + ' 與後面的' + apvRoleLabel_(s.next) + '是同一人，只在' + apvRoleLabel_(s.next) + '那一關簽一次';   // 第二版合併（2026-12-15）
  if (s.lost) return apvStepRoleLabel_(s) + ' 改派的人目前不能簽（離職、停用或已不是這一關的合格簽核人），改回由這一關原本的簽核人簽';   // 單位請款固定三關、APV_OVCHECK_TYPES（2026-12-23）
  if (s.role === 'unit_acct') return '單位會計 ' + (s.self ? '只有送件人本人' : (s.cost ? '費用歸屬單位' : '這個單位') + '目前沒有有效的會計') + '，這一關略過';
  var why = s.warn ? ' 指定的簽核人目前不能簽（不在職、查無此人或設定格式錯）' : s.self ? ' 就是送件人本人，不能簽自己的單' : ' 找不到合格的人';
  return apvStepRoleLabel_(s) + why + (s.next ? '，改找' + apvRoleLabel_(s.next) : '，已無更高一級');
}
/** 同一人前面已簽過、後面的關自動完成：每關補一筆 approve 事件（只有 matrix 路線會有 dups） */
function apvDupEvents_(f, eff, sha, at) {
  (eff.dups || []).forEach(function (d) {
    apvAddEvent_(f, d.by, 'approve', '前面的關已簽過，' + apvStepRoleLabel_(d) + '這一關自動完成', sha, at);
  });
}

/** 把懶式重解結果寫回（寫 skip 事件、更新路線與指標）。只在鎖內的 action／jobs 呼叫 */
function apvPersistEff_(c, fr, eff, now) {
  var f = fr.f;
  eff.skips.forEach(function (s) { apvAddEvent_(f, 'system', 'skip', apvSkipNote_(s), '', now); });
  if (eff.dups) apvDupEvents_(f, eff, apvCurrentSha_(f), now);
  f.route = eff.route;
  f.status = eff.status;
  f.step = eff.status === 'handling' ? null : eff.index;
  f.step_at = now;
  f.updated_at = now;
  apvSaveForm_(fr);
}
function apvEffChanged_(f, eff) {
  return !!eff && (eff.skips.length > 0 || eff.status !== f.status || (eff.status !== 'handling' && eff.index !== f.step));
}

// ============================================================
// 2b. 個人代墊「費用歸屬單位」（2026-12-28；docs/approvals/adv-cost-unit.md）
//   存法：body_json.cost_unit＝單位代碼，只有跟送件人單位（f.unit）不同時才存。f.unit 仍是送件人單位：簽核路線、月底清單的分張與簽核人都看它。
//   要看「費用算誰的」一律走 apvCostUnitOf_（匯款清單、推損益），不要直接讀 f.unit。
//   2027-01-02 起單位請款也可以選（docs/approvals/unitpay-cost-unit.md）：可選單位、開關、存法同一套；差別只有簽核第 2 關改由歸屬單位的會計簽，
//   所以要固定三關開著（apvUnitpayV2On_）才能選——舊路線沒有單位會計那一關。
// ============================================================

/** 可以改選歸屬單位的職稱：區經理、區督導、品牌總監、廚藝總監、總部總監、執行長、總經理、董事長。其他職稱（含兼任店長的店長）不開放 */
var APV_COST_TITLES = ['am', 'osv', 'odir', 'rdd', 'hm', 'ceo', 'gm', 'chair'];
// 可以選全部啟用單位的總監職（2026-12-28 主管決定開放）：總部總監 hm（職稱只屬 hq 階梯，stfTitleFitsUnit_ 會擋掉放錯單位的）、
// 廚藝總監 rdd（只能在中央工廠；資料上是 store 階梯，簽核上比照總監）。品牌辦公室總監 odir 不在這裡，仍只有自己品牌。
var APV_COST_ALL_UNIT_TITLES = ['hm', 'rdd'];
var APV_COST_NOPNL_TEXT = '未入損益：歸屬單位沒有損益表對照，代墊款不會自動進損益，請會計手動入帳';
var APV_COST_NOPNL_TEXT_UNITPAY = '未入損益：歸屬單位沒有損益表對照，這筆請款不會自動進損益，請會計手動入帳';
var APV_COST_NO_ACCT = 'unit_no_acct';   // 單位請款：選的歸屬單位沒有有效的單位會計（錯誤回應的 reason）
var APV_COST_NOT_SENT = 'cost_unit_not_sent';   // 單位請款退回再送：原單歸別的單位、這次沒帶歸屬單位（舊畫面）
var APV_COST_ROUTE_BAD = 'cost_route_bad';      // 單位請款：算出來的路線沒有歸屬單位的會計關
var APV_COST_MOVED_HINT = '；剛調過單位的話，請重新整理畫面';   // 新畫面一律帶所選的代碼，調職前開著的畫面帶的「自己單位」會被當成別的單位
var APV_BATCH_MAX = 10;   // 單位請款「一次送多張」的上限（同個人代墊畫面的 10 筆）

/** 開關開著、而且推損益的分頁在（沒有它就沒地方放保留列，見 apvPnlHold_） */
function apvCostUnitOn_() { return PropertiesService.getScriptProperties().getProperty(APV_COST_PROP_ON) === '1' && !!stfSheet_(APV_SHEET_PNL); }

/** emp 在不在指定名單（APV_COST_ALL_UNIT_EMPS）：整個代碼相等才算，大小寫、前後空白照員工代碼慣例（stfNormEmp_） */
function apvCostAllUnitEmp_(emp) {
  return !!emp && apvStr_(PropertiesService.getScriptProperties().getProperty(APV_COST_PROP_ALL_EMPS)).split(',').map(stfNormEmp_).indexOf(emp) !== -1;
}

/** 單上存的歸屬單位代碼；沒有（舊單、歸自己單位、其他單種）回 '' */
function apvCostUnitRaw_(f) { return APV_COST_TYPES.indexOf(f.type) !== -1 ? apvStr_((apvBodyOf_(f) || {}).cost_unit) : ''; }
/** 這張單的費用算哪個單位（唯一判定） */
function apvCostUnitOf_(f) { return apvCostUnitRaw_(f) || f.unit; }

/** 畫面用：{unit, unit_name, brand_name}。不同品牌有同名門市，一定要帶品牌 */
function apvCostUnitView_(c, unit) {
  var u = c.org.unit[unit], b = u ? c.org.brand[u.parent] : null;
  return { unit: unit, unit_name: apvUnitName_(c, unit), brand_name: b ? b.name : '' };
}

/**
 * p（目錄人員）可以替哪些「別的」單位代墊 → 單位代碼陣列（依 org 順序、不含自己的單位；沒有＝[]）。只用既有的負責範圍資料：
 *   執行長以上、總部總監、廚藝總監（APV_COST_ALL_UNIT_TITLES）＝全部啟用單位；品牌總監＝自己品牌啟用中的門市；區督導、區經理＝自己負責區域的門市（regions 分頁）；
 *   任何上面職稱另加：兼任店長的門市、兼任部門所屬單位（總部部門＝總部；中央工廠＝中央工廠）。
 *   指定名單（apvCostAllUnitEmp_）上的人＝全部啟用單位，不看職稱在不在 APV_COST_TITLES。
 * 身分失效（離職、單位或職稱停用、職稱不屬於該單位）→ []，由 stfReviewScope_／stfTitleFitsUnit_ 同一套規則判斷。
 */
function apvCostUnitsOf_(c, p) {
  if (!p || !p.opened) return [];
  var listed = apvCostAllUnitEmp_(p.emp);
  if (!listed && APV_COST_TITLES.indexOf(p.title) === -1) return [];
  var org = c.org, home = org.unit[p.unit], title = org.title[p.title];
  if (!home || !home.active || !title || !title.active || !stfTitleFitsUnit_(org, p.title, p.unit)) return [];
  var hit = {};
  var scope = stfReviewScope_(p.values, org, p.extraRaw);
  if (listed || (scope && scope.kinds.indexOf('exec') !== -1) || APV_COST_ALL_UNIT_TITLES.indexOf(p.title) !== -1) org.list.unit.forEach(function (u) { hit[u.code] = true; });
  if (scope) scope.acting.forEach(function (u) { hit[u] = true; });
  if (p.title === 'odir') regAssignableStores_(org, home.parent).forEach(function (u) { hit[u.code] = true; });
  if (p.title === 'osv' || p.title === 'am') regionStoresOf_(regionIndexLive_(), p.emp).forEach(function (u) { hit[u] = true; });
  p.extra.forEach(function (code) {
    if (code === STF_EXTRA_CK) { hit[STF_EXTRA_CK] = true; return; }
    var d = org.dept[code];
    if (d && d.active) hit[d.parent] = true;
  });
  return org.list.unit.filter(function (u) { return u.active && hit[u.code] === true && u.code !== p.unit; }).map(function (u) { return u.code; });
}

/**
 * 驗送件人選的歸屬單位。raw＝payload.body.cost_unit；existing＝再送時原本那張單。回 {ok:true, unit}（''＝歸自己單位）或 {ok:false,...}。
 * - 空字串或自己的單位＝歸自己，任何人、任何時候都可以。
 * - 再送時沒帶這個欄位（舊畫面還開著）：個人代墊＝沿用原本的，不默默改回自己單位；沿用也要重驗範圍。
 *   單位請款的原單歸別的單位＝拒絕（reason:'cost_unit_not_sent'）：舊畫面預告的是自己單位的會計，沿用的話他確認的簽核人跟實際的不同。
 * - 選別的單位：開關要開（沿用原本的不看開關），而且要在 apvCostUnitsOf_ 裡。
 * - 單位請款另外要固定三關開著（沿用原本的也要）：關了之後再送走舊路線、沒有單位會計那一關，不能收一張「歸屬單位會計簽不到」的單。
 * - 單位請款的歸屬單位此刻要有有效的單位會計（沿用原本的也要；跟第 2 關「沒人就略過」看同一支 apvUnitAcctsNow_）：不然會計關略過、只剩兩關。
 *   回 error:'bad_request'＋reason:'unit_no_acct'（沿用 bad_request，畫面才知道「確定沒收到」）。送出之後會計才停用、離職的不在這裡管，照略過的規則走。
 */
function apvCostUnitCheck_(c, raw, existing, type) {
  var prior = existing ? apvCostUnitRaw_(existing) : '';
  var bad = apvCostUnitTypeErr_(raw);
  if (bad) return bad;
  if (type === 'unitpay' && prior && (raw === undefined || raw === null)) {
    return Object.assign(apvFail_('bad_request', '這張單的費用歸屬別的單位，請重新整理畫面後再送。'), { reason: APV_COST_NOT_SENT });
  }
  var sw = apvCostSw_(c);
  var unit = apvStr_(raw === undefined || raw === null ? prior : raw);
  if (unit === '' || unit === c.me.unit) return { ok: true, unit: '' };
  if ((unit !== prior && !sw.cost) || (type === 'unitpay' && !sw.v2)) {
    return apvFail_('bad_request', type === 'unitpay' ? '單位請款目前只能算在自己的單位，請把費用歸屬單位改成自己的單位再送' + APV_COST_MOVED_HINT : '目前不能替別的單位代墊，請重新整理畫面再送');
  }
  if (apvCostUnitsOf_(c, c.me).indexOf(unit) === -1) {
    var u = c.org.unit.hasOwnProperty(unit) ? c.org.unit[unit] : null;
    return apvFail_('bad_request', (u ? '「' + u.name + '」' : '選的單位') + '不在你負責的範圍，請重新選費用歸屬單位' + (type === 'unitpay' ? APV_COST_MOVED_HINT : ''));
  }
  if (type === 'unitpay' && !apvUnitAcctsNow_(c, unit).length) {
    return Object.assign(apvFail_('bad_request', apvBrandUnitLabel_(c, unit) + '還沒設單位會計，不能把費用算在這個單位。請改選單位，或先到匯款清單的單位會計設定。'), { reason: APV_COST_NO_ACCT, unit: unit });
  }
  return { ok: true, unit: unit };
}
/** 歸屬單位的型別檢查（首次送件與重送比對共用）：不是字串回錯誤；undefined／null＝沒帶，回 null */
function apvCostUnitTypeErr_(raw) {
  return raw === undefined || raw === null || typeof raw === 'string' ? null : apvFail_('bad_request', '欄位「費用歸屬單位」格式錯誤');
}

/** 歸屬單位要看的兩個開關。同一次請求只讀一次：驗證跟建路線看到的一定是同一份，中途切開關不會存出「歸別單位、卻沒有單位會計關」的單 */
function apvCostSw_(c) {
  if (!c.costSw) c.costSw = { cost: apvCostUnitOn_(), v2: apvUnitpayV2On_() };
  return c.costSw;
}
/** 單位請款這個人現在真的能選的別單位：開關都開、在負責範圍內、而且有有效的單位會計。能力旗標與「一次送多張」的資格共用 */
function apvUnitpayPicks_(c) {
  var sw = apvCostSw_(c);
  return sw.cost && sw.v2 ? apvCostUnitsOf_(c, c.me).filter(function (u) { return apvUnitAcctsNow_(c, u).length > 0; }) : [];
}
/**
 * 不變式（寫單前最後一道，不靠前面的驗證）：費用歸別單位的單位請款，路線一定要有「那個單位」的會計關。回 null＝可以。
 * 送件人自己就是那個單位的會計＝那一關在、已自動通過，照收。
 */
function apvCostRouteErr_(f, costUnit, route) {
  if (f.type !== 'unitpay' || !costUnit) return null;
  var up = route.unitpay;
  var has = !!up && up.cost_unit === costUnit && (route.steps || []).some(function (s) { return s.gate === 'unit_acct' && s.scope === costUnit && s.status !== 'skipped'; });
  return has ? null : Object.assign(apvFail_('bad_request', '簽核路線裡沒有費用歸屬單位的會計，這張沒有送出。請重新整理畫面再送'), { reason: APV_COST_ROUTE_BAD });
}

/**
 * 單位請款「一次送多張」的申報（payload.batch＝{n:這次共幾張, i:這是第幾張，從 1 起}）。沒帶＝單張，照舊。回 null＝可以，或 {ok:false,...}。
 * 每張仍是獨立的 apvSubmit（同個人代墊），後端分不出「一張一張送」與「一次送多張」，所以靠畫面申報；申報了就要合格：最多 10 張、而且至少有一個別的單位真的能選（apvUnitpayPicks_；全部沒有會計＝不能一次多張）。
 */
function apvBatchCheck_(c, batch) {
  if (batch === undefined || batch === null) return null;
  var whole = function (v) { return typeof v === 'number' && isFinite(v) && Math.floor(v) === v && v >= 1; };
  if (typeof batch !== 'object' || Array.isArray(batch) || !whole(batch.n) || !whole(batch.i)) return apvFail_('bad_request', '欄位「batch」格式錯誤');
  if (batch.n > APV_BATCH_MAX || batch.i > APV_BATCH_MAX) return apvFail_('bad_request', '一次最多送 ' + APV_BATCH_MAX + ' 張');
  if (batch.i > batch.n) return apvFail_('bad_request', '欄位「batch」格式錯誤');
  if (batch.n > 1 && !apvUnitpayPicks_(c).length) return apvFail_('bad_request', '只有可以選費用歸屬單位的主管能一次送多張，請一張一張送');
  return null;
}

/**
 * action apvCostUnits：送單畫面用（純讀取）。{on, own, units:[{unit, unit_name, brand_name, pnl}], unitpay}；units 不含自己單位，空＝畫面不出現這個欄位。pnl:false＝那個單位沒有損益表。
 * unitpay＝單位請款的能力旗標（2027-01-02）；舊後端沒有這個鍵，畫面沒看到就整組不顯示，不會把歸屬單位送給不認得的後端：
 *   cost_unit：這個人現在送單位請款可以選 units 裡的單位（no_acct 列到的除外）；no_acct：units 裡目前沒有有效單位會計、不能選的代碼；batch_max：一次最多幾張（1＝不能一次送多張）；custom_category：收自訂類別；
 *   dup_check：「同一個 client_id、內容不同」會擋（APV_DUP_CHECK_TYPES 有列 unitpay）。只有 true，逾時後的表單才可以放寬成繼續改。
 */
function handleApvCostUnits_(token) {
  var c = apvEnter_(token);
  if (!c.ok) return c;
  if (!apvReady_()) return apvNotInited_();
  if (!c.me || !c.me.opened) return apvForbidden_('只有已開通帳號的同仁可以送單');
  var sw = apvCostSw_(c), on = sw.cost;
  var view = function (code) { return Object.assign(apvCostUnitView_(c, code), { pnl: APV_PNL_UNIT_STORE.hasOwnProperty(code) }); };
  var units = on ? apvCostUnitsOf_(c, c.me).map(view) : [];
  var upCost = units.length > 0 && sw.v2;
  var picks = upCost ? apvUnitpayPicks_(c) : [];
  return { ok: true, data: { on: on, own: view(c.me.unit), units: units,
    unitpay: { cost_unit: upCost, no_acct: upCost ? units.map(function (u) { return u.unit; }).filter(function (u) { return picks.indexOf(u) === -1; }) : [], batch_max: picks.length ? APV_BATCH_MAX : 1, custom_category: true, dup_check: apvDupOn_('unitpay') } } };
}

/** 月底清單明細用：各版次凍結的歸屬單位 {'單號#版次': 單位代碼}（只有帶歸屬單位的版次） */
function apvCostUnitByRev_() {
  var m = {};
  apvRows_(APV_SHEET_REVS, APV_REV_HEADERS).forEach(function (r) {
    if (String(r.o.body_json).indexOf('"cost_unit"') === -1) return;
    var u = apvStr_((apvParseJson_(r.o.body_json, null) || {}).cost_unit);
    if (u) m[apvStr_(r.o.form_id) + '#' + Number(r.o.rev)] = u;
  });
  return m;
}

// ============================================================
// 3. 看得到什麼、能做什麼（spec §14.7）
// ============================================================

function apvIsHandlerOf_(c, f) { return !!c.me && apvIsHandler_(c.me, f.handler_dept); }

/**
 * 本人在這張單上有沒有「簽過」的紀錄（路線快照＋事件）。
 * 單位請款固定三關（route.unitpay）、APV_OVCHECK_TYPES：曾被改派但沒真的簽過的不算；改派有效中的人由 apvCanView_ 的候選人判斷看得到。其他單照舊，被改派過就算。
 */
function apvSignedBefore_(c, f, events) {
  if (!c.me) return false;
  var emp = c.me.emp;
  var steps = (f.route && f.route.steps) || [];
  var signedOnly = apvOvChecked_(f);
  for (var i = 0; i < steps.length; i++) {
    if (steps[i].by === emp || steps[i].rej === emp) return true;
    if (!signedOnly && steps[i].override && steps[i].override.to === emp) return true;
  }
  for (var j = 0; j < events.length; j++) {
    if (events[j].actor === emp && ['approve', 'reject', 'sign', 'handle'].indexOf(events[j].action) !== -1) return true;
  }
  return false;
}

function apvCanView_(c, f, eff, events) {
  if (c.isStaffPerm || c.isAdmin) return true;
  if (!c.me) return false;
  if (f.sender === c.me.emp) return true;
  if (apvIsHandlerOf_(c, f) && (f.status === 'handling' || f.status === 'done')) return true;
  // 匯款清單（2026-11-18）：有 platform.remit 的人看得到待出帳／已匯款的個人代墊、單位請款（含收據）
  if (APV_REMIT_TYPES.indexOf(f.type) !== -1 && (f.status === 'handling' || f.status === 'done') && hasPerm_(c.perms, 'platform.remit')) return true;
  if (eff && eff.candidates.some(function (p) { return p.emp === c.me.emp; })) return true;
  return apvSignedBefore_(c, f, events || []);
}

/**
 * 寫入類 action 專用：這個人是不是這張單「走過的關」的候選人（單已前進、他晚一步按核准時要拿到 conflict 而不是 not_found）。
 * signing 中看目前這關「之前」的關，以及目前這關被改派前的原候選人；單已不在簽核中（退回、撤回、承辦…）看路線上所有的關。
 * 候選人一律不看改派（override）：被改派掉的人晚一步按也拿到 conflict／forbidden，不是 not_found。
 */
function apvWasInRoute_(c, f, eff) {
  if (!c.me) return false;
  var steps = (f.route && f.route.steps) || [];
  var rc = apvRCtx_(c, f);
  var limit = eff ? eff.index + 1 : steps.length;
  for (var i = 0; i < steps.length && i < limit; i++) {
    var st = steps[i];
    if (i === limit - 1 && eff && !st.override) continue;   // 目前這關沒改派：候選人本來就看得到
    var plain = JSON.parse(JSON.stringify(st));
    delete plain.override;
    if (apvCandidates_(plain, rc).some(function (p) { return p.emp === c.me.emp; })) return true;
  }
  return false;
}

function apvHasDoneStep_(route) {
  // 固定三關：送件人本人就是會計或財務部主管而自動通過的關（self）不算「已經有人核准」，還是可以撤回；其他路線不變
  return (route.steps || []).some(function (s) { return s.status === 'done' && s.role !== 'self_sign' && !(route.unitpay && s.self); });
}

/** 前端按鈕用的旗標（伺服器算好；每支 action 仍各自重驗） */
function apvCan_(c, f, status, route, index, cands) {
  var meEmp = c.me ? c.me.emp : '';
  var inCands = !!meEmp && cands.some(function (p) { return p.emp === meEmp; });
  var step = (index !== null && index >= 0) ? route.steps[index] : null;
  var selfSign = !!step && step.role === 'self_sign';
  return {
    decide: status === 'signing' && inCands && !selfSign,
    sign: status === 'signing' && inCands && selfSign,
    resubmit: status === 'rejected' && f.sender === meEmp,
    withdraw: status === 'signing' && f.sender === meEmp && !apvHasDoneStep_(route),
    handle: status === 'handling' && apvIsHandlerOf_(c, f) && APV_REMIT_TYPES.indexOf(f.type) === -1,   // 個人代墊／單位請款在匯款清單出帳
    reassign: (status === 'signing' || status === 'exception') && c.isStaffPerm,
    void: status !== 'done' && status !== 'voided' && (c.isStaffPerm || c.isAdmin)
  };
}

/**
 * 個人代墊（advance）簽完等匯款（handling）的匯款到期日＝歸屬月份的次月 10 日（台北 'YYYY-MM-DD'）；其他情況回 ''。
 * 公司規定所有人的代墊款統一次月 10 號匯款。歸屬月份同月底彙整清單（ApprovalAdvMonthly.gs apvAdvmAt_）：目前這一版的送出時間
 * ——第 1 版＝created_at；退回再送＝apv_revisions 那一版的 at（沒有就 created_at）。
 * 單位請款（2027-01-02）：到期日＝單上的希望付款日；空白或壞值 → ''（照舊用 72 小時）。
 */
function apvRemitDue_(c, f, status) {
  if (status !== 'handling') return '';
  if (f.type === 'unitpay') { var pd = apvStr_((apvBodyOf_(f) || {}).pay_date); return apvDateOk_(pd) ? pd : ''; }
  if (f.type !== 'advance') return '';
  var at = f.created_at;
  if (f.rev > 1) {
    if (!c.revAt) {
      c.revAt = {};
      apvRows_(APV_SHEET_REVS, APV_REV_HEADERS).forEach(function (r) { c.revAt[apvStr_(r.o.form_id) + '#' + Number(r.o.rev)] = Number(r.o.at) || 0; });
    }
    at = c.revAt[f.id + '#' + f.rev] || at;
  }
  return at > 0 ? apvIdxMonth_(apvMonthIdx_(apvMonth_(at)) + 1) + '-10' : '';
}

/**
 * 卡關（唯一判定，畫面與每日彙整共用；前端不重算）。exception 一律算；
 * remitDue 有值（代墊、單位請款等匯款，見 apvRemitDue_）＝到期日那天（台北）過完還沒標記已匯款才算；
 * 其他 signing／handling＝同一關停滿 72 小時。
 */
function apvIsStuck_(status, stepAt, now, remitDue) {
  if (status === 'exception') return true;
  if (remitDue) return apvTodayYmd_(now) > remitDue;
  return (status === 'signing' || status === 'handling') && stepAt > 0 && now - stepAt >= APV_STUCK_MS;
}

/** api.md 的 Form。eff＝懶式重解結果（signing 才有）；opts.body／opts.candidates／files */
function apvFormView_(c, f, eff, allFiles, opts) {
  opts = opts || {};
  var route = eff ? eff.route : f.route;
  var status = eff ? eff.status : f.status;
  var index = eff ? (eff.status === 'handling' ? null : eff.index) : f.step;
  var cands = eff ? eff.candidates : [];
  var remitDue = apvRemitDue_(c, f, status);
  var view = {
    id: f.id, type: f.type, status: status, rev: f.rev, step: index,
    sender: { emp: f.sender, name: apvName_(c, f.sender), unit_name: apvUnitName_(c, f.unit) },
    amount: f.amount,
    files: apvFilesOfForm_(allFiles, f),
    route: route,
    handler_dept: f.handler_dept,
    created_at: f.created_at, updated_at: f.updated_at,
    stuck: apvIsStuck_(status, f.step_at, c.now, remitDue),
    can: apvCan_(c, f, status, route, index, cands)
  };
  if (remitDue) view.remit_due = remitDue;   // 只有代墊、單位請款等匯款的單才有；畫面到期前顯示「預計 M/10 匯款」
  var costUnit = apvCostUnitRaw_(f);
  if (costUnit) view.cost_unit = apvCostUnitView_(c, costUnit);   // 費用算哪個單位；只有歸屬單位跟送件人單位不同的個人代墊、單位請款才有
  if (f.subject) view.subject = { emp: f.subject, name: apvName_(c, f.subject) };
  if (f.type === 'travel') view.warn_n = apvTravelWarnN_(f);   // 列表卡片「有 N 項要注意」用（列表不帶 body）
  if (opts.body) view.body = apvBodyOf_(f);
  if (opts.candidates) {
    view.route = JSON.parse(JSON.stringify(route));
    apvAttachCandidates_(view.route, apvRCtx_(c, f));
  }
  return view;
}

// ============================================================
// 4. 建表（手動在編輯器執行一次 setupApprovals，可重跑；只補不覆蓋）
// ============================================================

/** 舊表（11 欄、沒有 deleting_at）：表頭剛好是舊版才補第 12 欄表頭，資料不動；其他不一致照舊讓 stfEnsureSheet_ 停下 */
function apvMigrateFilesHeader_(ss) {
  var sh = ss.getSheetByName(APV_SHEET_FILES);
  if (!sh) return;
  var n = APV_FILE_HEADERS.length - 1;
  var cur = sh.getRange(1, 1, 1, APV_FILE_HEADERS.length).getValues()[0].map(function (v) { return String(v).trim(); });
  if (cur.slice(0, n).join('|') === APV_FILE_HEADERS.slice(0, n).join('|') && cur[n] === '') {
    sh.getRange(1, n + 1, 1, 1).setValues([[APV_FILE_HEADERS[n]]]);
  }
}

function setupApprovals() {
  var ss = SpreadsheetApp.getActive();
  var org = stfReadOrg_();
  ['purchase', 'fin', 'hr'].forEach(function (code) {
    if (!org.dept[code] || !org.dept[code].active) throw new Error('承辦部門「' + code + '」不在 org 或已停用，停止初始化');
  });
  stfEnsureSheet_(ss, APV_SHEET_FORMS, APV_FORM_HEADERS, []);
  stfEnsureSheet_(ss, APV_SHEET_EVENTS, APV_EVENT_HEADERS, []);
  apvMigrateFilesHeader_(ss);
  stfEnsureSheet_(ss, APV_SHEET_FILES, APV_FILE_HEADERS, []);
  stfEnsureSheet_(ss, APV_SHEET_THR, APV_THR_HEADERS, APV_THR_DEFAULT);
  stfEnsureSheet_(ss, APV_SHEET_THRLOG, APV_THRLOG_HEADERS, []);
  stfEnsureSheet_(ss, APV_SHEET_REVS, APV_REV_HEADERS, []);
  stfEnsureSheet_(ss, APV_SHEET_PNL, APV_PNL_HEADERS, []);
  // 差旅餐費四張表（2026-12-13）：只補不覆蓋；apv_travel_cfg 不寫預設列（沒有人存過設定前表是空的，用程式常數）
  stfEnsureSheet_(ss, APV_SHEET_TCFG, APV_TCFG_HEADERS, []);
  stfEnsureSheet_(ss, APV_SHEET_TSNAP, APV_TSNAP_HEADERS, []);
  stfEnsureSheet_(ss, APV_SHEET_GEO, APV_GEO_HEADERS, []);
  stfEnsureSheet_(ss, APV_SHEET_GEOCACHE, APV_GEOCACHE_HEADERS, []);
  return { ok: true };
}

// ------------------------------------------------------------
// 開機補表專用（2026-12-14，外部審查 PR 165 擋項①②）：只建「完全不存在」的分頁，已存在的表一律不碰
// （不比表頭、不補第 12 欄、不寫預設列、不讀 org）。與 setupApprovals 並存、不改它對其他呼叫者的行為。
// 表清單與 setupApprovals 逐張對照（test/apps/apv-boot-setup.test.js 會比對）；.gs 新增表要同時加在兩處。
// ------------------------------------------------------------
function apvBootSpecs_() {
  return [
    { name: APV_SHEET_FORMS, headers: APV_FORM_HEADERS, defaults: [] },
    { name: APV_SHEET_EVENTS, headers: APV_EVENT_HEADERS, defaults: [] },
    { name: APV_SHEET_FILES, headers: APV_FILE_HEADERS, defaults: [] },
    { name: APV_SHEET_THR, headers: APV_THR_HEADERS, defaults: APV_THR_DEFAULT },
    { name: APV_SHEET_THRLOG, headers: APV_THRLOG_HEADERS, defaults: [] },
    { name: APV_SHEET_REVS, headers: APV_REV_HEADERS, defaults: [] },
    { name: APV_SHEET_PNL, headers: APV_PNL_HEADERS, defaults: [] },
    { name: APV_SHEET_TCFG, headers: APV_TCFG_HEADERS, defaults: [] },
    { name: APV_SHEET_TSNAP, headers: APV_TSNAP_HEADERS, defaults: [] },
    { name: APV_SHEET_GEO, headers: APV_GEO_HEADERS, defaults: [] },
    { name: APV_SHEET_GEOCACHE, headers: APV_GEOCACHE_HEADERS, defaults: [] }
  ];
}

/** 建一張「新」分頁：只在這張剛 insertSheet 出來時寫表頭（與預設列），所以不可能動到既有表 */
function apvCreateSheet_(ss, spec) {
  var sh = ss.insertSheet(spec.name);
  sh.getRange(1, 1, 1, spec.headers.length).setValues([spec.headers]);
  if (spec.defaults && spec.defaults.length) sh.getRange(2, 1, spec.defaults.length, spec.headers.length).setValues(spec.defaults);
  return sh;
}

/** 開機補表：回 {ok, created:[新建的表], still:[建完仍不存在的表]}。丟例外＝kit 整批回滾（不留半套） */
function apvBootSetup_() {
  var ss = SpreadsheetApp.getActive();
  var specs = apvBootSpecs_();
  var created = [];
  specs.forEach(function (sp) {
    if (ss.getSheetByName(sp.name)) return;     // 已存在（含剛被別的流程建好）＝完全不碰
    apvCreateSheet_(ss, sp);
    created.push(sp.name);
  });
  var still = specs.filter(function (sp) { return !ss.getSheetByName(sp.name); }).map(function (sp) { return sp.name; });
  return { ok: true, created: created, still: still };
}

/** action apvSetup：只有 role admin；呼叫 setupApprovals（只補不覆蓋，重按無害）。讓上線時不必在 mini 下指令。 */
function handleApvSetup_(token) {
  var c = apvEnter_(token);
  if (!c.ok) return c;
  if (!c.isAdmin) return apvForbidden_('只有系統管理者可以初始化');
  try { setupApprovals(); } catch (e) { return apvFail_('bad_request', String(e && e.message || e)); }
  return { ok: true, data: { inited: true } };
}

/** 沒建表 → 讀寫都回 not_inited（不自動建表；建表只有 setupApprovals） */
function apvReady_() {
  return !!(stfSheet_(APV_SHEET_FORMS) && stfSheet_(APV_SHEET_EVENTS) && stfSheet_(APV_SHEET_FILES) && stfSheet_(APV_SHEET_THR) && stfSheet_(APV_SHEET_REVS));
}
function apvNotInited_() { return apvFail_('not_inited', '表單簽核還沒初始化，請系統管理者先執行 setupApprovals'); }

// ============================================================
// 5. 核決權限表 get／save
// ============================================================

function apvThrRowView_(r) { return { seq: r.seq, max: r.max, store_role: r.store_role, hq_role: r.hq_role }; }

/**
 * 核決權限修改紀錄的一邊（before_json／after_json 原字串）→ apvThrRowView_ 形狀的陣列，或 null。只讀、不丟錯。
 * null 的情況：解析失敗（含空白）、不是陣列、任一元素不是物件（null、陣列也算不是）、元素超過 100 個（正常存檔最多 APV_TABLE_MAX_ROWS 列，防巨大陣列撐爆回應）。
 * 每個元素只留四個鍵、型別固定：seq／max＝有限數字否則 null；store_role／hq_role＝字串（數字、布林轉字串，其他給 ''，最長 40 字）。
 */
function apvThrLogSide_(raw) {
  var a = apvParseJson_(raw === undefined || raw === null ? '' : String(raw), null);
  if (!Array.isArray(a) || a.length > 100) return null;
  var num = function (v) { return typeof v === 'number' && isFinite(v) ? v : null; };
  var str = function (v) { return (typeof v === 'string' ? v : (typeof v === 'number' || typeof v === 'boolean') ? String(v) : '').slice(0, 40); };
  var out = [];
  for (var i = 0; i < a.length; i++) {
    var e = a[i];
    if (!e || typeof e !== 'object' || Array.isArray(e)) return null;
    out.push({ seq: num(e.seq), max: num(e.max), store_role: str(e.store_role), hq_role: str(e.hq_role) });
  }
  return out;
}

/**
 * 讀 apv_threshold_log（只讀；只給 handleApvThresholdGet_ 的系統管理者區塊用）。回 {log, log_total}：
 * 只看 form_type 'spend' 的列；log＝依分頁列序最新在前、最多 20 筆 {at, by, by_name, before, after}；log_total＝spend 列總數；分頁不存在 → {log:[], log_total:0}。
 * at、by、by_name 比照差旅設定修改紀錄（handleApvTravelCfgGet_）：at＝有限數字否則 0（Infinity、1e999、非數字都給 0）、by＝apvStr_、by_name＝apvName_（查不到＝原編號）。
 */
function apvThrLogView_(c) {
  var spend = stfSheet_(APV_SHEET_THRLOG)
    ? apvRows_(APV_SHEET_THRLOG, APV_THRLOG_HEADERS).filter(function (r) { return apvStr_(r.o.form_type) === 'spend'; })
    : [];
  var log = spend.slice(-20).reverse().map(function (r) {
    var by = apvStr_(r.o.actor);
    // byEmp 是一般物件：'constructor'、'__proto__' 這類名字不能拿去查（會查到內建屬性），查不到一律回原編號，與 apvName_ 相同
    var name = (by === 'system' || Object.prototype.hasOwnProperty.call(c.byEmp, by)) ? apvName_(c, by) : by;
    var at = Number(r.o.at);
    return { at: isFinite(at) ? at : 0, by: by, by_name: String(name), before: apvThrLogSide_(r.o.before_json), after: apvThrLogSide_(r.o.after_json) };
  });
  return { log: log, log_total: spend.length };
}

function handleApvThresholdGet_(token) {
  var c = apvEnter_(token);
  if (!c.ok) return c;
  if (!apvReady_()) return apvNotInited_();
  if (!(c.me && c.me.opened) && !c.isAdmin && !c.isStaffPerm) return apvForbidden_();
  var t = apvReadTable_();
  if (!t) return apvNotInited_();
  var data = { ver: t.ver, rows: t.rows.map(apvThrRowView_) };
  // 個人代墊核決表（唯讀顯示，含指定簽核人的編號姓名與設定警示）：不論開關都只給系統管理者；送單預告走 apvRoutePreview，不靠這裡
  if (c.isAdmin) {
    var v2 = apvRouteV2On_();
    data.adv = Object.assign({ on: apvAdvMatrixOn_(), monthly_on: typeof apvAdvMonthlyOn_ === 'function' && apvAdvMonthlyOn_() },
      apvAdvInfo_({ org: c.org, people: c.people, byEmp: c.byEmp, advHeads: apvAdvHeadsNow_(c) }, v2 ? 2 : 1));
    if (v2) data.adv.v2_on = true;   // 第二版開著才多這欄（關＝回應與改版前逐字相同）
    // 修改紀錄（2026-12-24，只讀）：一樣只給系統管理者；其他人的回應沒有 log、log_total 這兩欄（不是空陣列）
    var thrLog = apvThrLogView_(c);
    data.log = thrLog.log;
    data.log_total = thrLog.log_total;
  }
  if (apvUnitpayV2On_()) data.unitpay_v2_on = true;   // 單位請款不看這張表（固定三關）；關＝沒有這欄
  return { ok: true, data: data };
}

function handleApvThresholdSave_(token, payload) {
  var c = apvEnter_(token);
  if (!c.ok) return c;
  if (!c.isAdmin) return apvForbidden_('只有系統管理者可以修改核決權限');   // 只認 role admin（不是 '*' 權限）
  if (!apvReady_()) return apvNotInited_();
  payload = payload || {};
  if (typeof payload.expected_ver !== 'number' || !Array.isArray(payload.rows)) return apvFail_('bad_request', '缺少 expected_ver 或 rows');
  var cur = apvReadTable_();
  if (!cur) return apvNotInited_();
  var rows = [];
  for (var i = 0; i < payload.rows.length; i++) {
    var r = payload.rows[i];
    if (!r || typeof r !== 'object') return apvFail_('bad_request', '第 ' + (i + 1) + ' 列格式錯誤');
    rows.push({ seq: i + 1, max: apvOpenMax_(r.max) ? null : r.max, store_role: r.store_role, hq_role: r.hq_role });
  }
  var v = apvValidateTable_(rows);
  if (!v.ok) return apvFail_('bad_request', v.error);
  if (cur.ver !== payload.expected_ver) return apvFail_('conflict', '核決權限剛被別人改過，請重新整理再改');
  var ver = cur.ver + 1;
  var diff = [];
  var n = Math.max(cur.rows.length, rows.length);
  for (var k = 0; k < n; k++) {
    var before = cur.rows[k] ? apvThrRowView_(cur.rows[k]) : null;
    var after = rows[k] ? apvThrRowView_(rows[k]) : null;
    if (JSON.stringify(before) !== JSON.stringify(after)) diff.push({ seq: k + 1, before: before, after: after });
  }
  var existing = apvRows_(APV_SHEET_THR, APV_THR_HEADERS);
  var sheetRows = existing.map(function (x) { return x.row; });
  var total = Math.max(n, sheetRows.length);
  for (var w = 0; w < total; w++) {
    var rowNo = w < sheetRows.length ? sheetRows[w] : stfSheet_(APV_SHEET_THR).getLastRow() + 1;
    if (w < rows.length) {
      apvPutRow_(APV_SHEET_THR, APV_THR_HEADERS, rowNo, { form_type: 'spend', seq: rows[w].seq, max_amount: rows[w].max === null ? '' : rows[w].max,
        store_role: rows[w].store_role, hq_role: rows[w].hq_role, ver: ver });
    } else {
      apvPutRow_(APV_SHEET_THR, APV_THR_HEADERS, rowNo, {});   // 刪掉的列清空（form_type 空＝不讀）
    }
  }
  if (stfSheet_(APV_SHEET_THRLOG)) {
    apvAppendObj_(APV_SHEET_THRLOG, APV_THRLOG_HEADERS, { at: c.now, actor: c.actor, form_type: 'spend',
      before_json: JSON.stringify(cur.rows.map(apvThrRowView_)), after_json: JSON.stringify(rows.map(apvThrRowView_)) });
  }
  return { ok: true, data: { ver: ver, diff: diff } };
}

// ============================================================
// 6. 送出、退回再送、撤回、預覽
// ============================================================

/**
 * 驗 body、算金額、挑出要綁的檔案。回
 * {ok:true, body, amount, subject, kind, fileGroups:[{ids, kind}]} 或 {ok:false,...}
 * existing＝再送時原本那張單（id 排除、subject 固定用它的）
 */
function apvNormalize_(c, type, rawBody, rawFiles, rawSubject, forms, existing) {
  var b = rawBody;
  if (!b || typeof b !== 'object' || Array.isArray(b)) return apvFail_('bad_request', 'body 格式錯誤');
  var bad = function (field) { return apvFail_('bad_request', '欄位「' + field + '」格式錯誤或沒填'); };
  if (type === 'travel') return apvTravelNormalize_(c, b, existing);   // 金額、明細全由 apvTravelCalc_ 後端重算；rawFiles 不看（收據檔號從明細取）
  if (type === 'purchase') {
    if (!Array.isArray(b.items) || b.items.length < 1 || b.items.length > 30) return bad('items');
    var items = [];
    for (var i = 0; i < b.items.length; i++) {
      var it = b.items[i];
      if (!it || typeof it !== 'object') return bad('items');
      var nm = apvText_(it.name, 1, 60), un = apvText_(it.unit, 1, 10);
      if (nm === null) return bad('items.name');
      if (un === null) return bad('items.unit');
      items.push({ name: nm, qty: it.qty, unit: un, price: it.price });
    }
    var vendor = b.vendor === undefined || b.vendor === '' || b.vendor === null ? '' : apvText_(b.vendor, 0, 60);
    var purpose = apvText_(b.purpose, 1, 200);
    if (vendor === null) return bad('vendor');
    if (purpose === null) return bad('purpose');
    if (typeof b.need_date !== 'string' || !apvDateOk_(b.need_date)) return bad('need_date');
    var calc = apvCalcAmount_('purchase', { items: items });
    if (!calc.ok) return apvFail_(calc.error, calc.error === 'bad_amount' ? '金額不合法（數量、單價要是正數且在範圍內）' : 'items 格式錯誤');
    var pf = apvFileIds_(rawFiles, APV_FILE_MAX_PER_FORM);
    if (pf === null) return apvFail_('file_invalid', '照片最多 5 張，檔號格式要正確');
    return { ok: true, body: { items: items, vendor: vendor, purpose: purpose, need_date: b.need_date }, amount: calc.amount, subject: null, kind: '', fileGroups: [{ ids: pf, kind: 'receipt' }] };
  }
  if (type === 'expense') {
    if (typeof b.spend_date !== 'string' || !apvDateOk_(b.spend_date)) return bad('spend_date');
    if (APV_CATEGORIES.indexOf(b.category) === -1) return bad('category');
    var desc = apvText_(b.desc, 1, 200);
    if (desc === null) return bad('desc');
    if (b.payee !== 'self' && b.payee !== 'vendor') return bad('payee');
    var vname = '';
    if (b.payee === 'vendor') { vname = apvText_(b.vendor_name, 1, 60); if (vname === null) return bad('vendor_name'); }
    var ec = apvCalcAmount_('expense', { amount: b.amount });
    if (!ec.ok) return apvFail_(ec.error, '金額要是 1～10,000,000 的整數元');
    var purchaseId = '';
    if (b.purchase_id !== undefined && b.purchase_id !== null && b.purchase_id !== '') {
      purchaseId = apvText_(b.purchase_id, 1, 30);
      var ok = false;
      if (purchaseId !== null) {
        for (var j = 0; j < forms.length; j++) {
          var pf0 = forms[j].f;
          if (pf0.id === purchaseId && pf0.type === 'purchase' && pf0.status === 'done' && pf0.unit === c.me.unit) ok = true;
        }
      }
      if (!ok) return apvFail_('bad_request', '對應的請購單必須是自己單位已結案的請購單');
    }
    var ef = apvFileIds_(rawFiles, APV_FILE_MAX_PER_FORM);
    if (ef === null) return apvFail_('file_invalid', '收據最多 5 張，檔號格式要正確');
    if (ef.length < 1) return apvFail_('no_files', '請款單至少要附一張收據');
    var eb = { spend_date: b.spend_date, category: b.category, amount: ec.amount, desc: desc, payee: b.payee };
    if (vname) eb.vendor_name = vname;
    if (purchaseId) eb.purchase_id = purchaseId;
    return { ok: true, body: eb, amount: ec.amount, subject: null, kind: '', fileGroups: [{ ids: ef, kind: 'receipt' }] };
  }
  if (type === 'advance' || type === 'unitpay') {
    // 2026-11-18：個人代墊＝支出日；單位請款＝希望付款日＋廠商名稱（付款對象）
    var dKey = type === 'advance' ? 'spend_date' : 'pay_date';
    if (typeof b[dKey] !== 'string' || !apvDateOk_(b[dKey])) return bad(dKey);
    if (APV_CATEGORIES.indexOf(b.category) === -1) return bad('category');
    var rdesc = apvText_(b.desc, 1, 200);
    if (rdesc === null) return bad('desc');
    var rv = '';
    if (type === 'unitpay') { rv = apvText_(b.vendor_name, 1, 60); if (rv === null) return bad('vendor_name'); rv = rv.replace(/\s+/g, ' '); }
    var rcat = b.category, rnote = '';
    if (rcat === 'other') {   // 自訂類別名稱只收「其他」（個人代墊；2027-01-02 起含單位請款）；其他類別忽略該欄位、不存
      var cn = apvCatNoteCheck_(b.category_note);
      if (!cn.ok) return apvFail_('bad_request', cn.msg);
      rnote = cn.note;
      var sameId = rnote ? apvCatIdByName_(rnote) : '';
      if (sameId) { rcat = sameId; rnote = ''; }   // 自訂名稱同既有名稱（例「交通」）→ 直接記成既有類別
    }
    var rc0 = apvCalcAmount_(type, { amount: b.amount });
    if (!rc0.ok) return apvFail_(rc0.error, '金額要是 1～10,000,000 的整數元');
    var rfs = apvFileIds_(rawFiles, APV_FILE_MAX_PER_FORM);
    if (rfs === null) return apvFail_('file_invalid', '單據最多 5 張，檔號格式要正確');
    if (rfs.length < 1) return apvFail_('no_files', type === 'advance' ? '個人代墊至少要附一張收據' : '單位請款至少要附一張單據');
    var rb = { category: rcat, amount: rc0.amount, desc: rdesc, payee: type === 'advance' ? 'self' : 'vendor' };
    if (rnote) rb.category_note = rnote;
    var rcu = apvCostUnitCheck_(c, b.cost_unit, existing, type);   // 費用歸屬單位（第 2b 節）；不認得、沒資格的一律拒絕，不默默改成自己單位
    if (!rcu.ok) return rcu;
    if (rcu.unit) rb.cost_unit = rcu.unit;
    rb[dKey] = b[dKey];
    if (rv) rb.vendor_name = rv;
    // 單位請款「費用日期」（費用實際發生那天，2027-01-01）：舊畫面不帶，沒帶就不存；損益月份照舊看 pay_date
    if (type === 'unitpay' && b.spend_date !== undefined && b.spend_date !== null && b.spend_date !== '') {
      if (typeof b.spend_date !== 'string' || !apvDateOk_(b.spend_date)) return bad('spend_date');
      rb.spend_date = b.spend_date;
    }
    return { ok: true, body: rb, amount: rc0.amount, subject: null, kind: '', fileGroups: [{ ids: rfs, kind: 'receipt' }] };
  }
  if (type === 'personnel') {
    var kind = b.kind;
    if (['leave', 'transfer', 'raise'].indexOf(kind) === -1) return bad('kind');
    // 前端「本人送離職」不帶 subject（前端不知道自己的 DZY 編號）→ 空的視為送件人本人
    var subj = apvFindPerson_(c, existing ? existing.subject : (apvStr_(rawSubject) ? rawSubject : c.me.emp));
    if (!subj || ['unclaimed', 'pending', 'active'].indexOf(subj.status) === -1) return apvFail_('bad_request', '找不到這位對象同仁');
    if (typeof b.effective !== 'string' || !apvDateOk_(b.effective)) return bad('effective');
    var reason = apvText_(b.reason, 1, 200);
    if (reason === null) return bad('reason');
    var fromO = b.from && typeof b.from === 'object' ? b.from : null;
    var toO = b.to && typeof b.to === 'object' ? b.to : {};
    if (!fromO) return bad('from');
    var cleanSide = function (s, isTo) {
      var o = {};
      ['unit', 'title'].forEach(function (k) {
        if (s[k] !== undefined && s[k] !== null && s[k] !== '') { var t = apvText_(s[k], 1, 40); if (t === null) o = null; else if (o) o[k] = t; }
      });
      if (o === null) return null;
      if (s.pay !== undefined && s.pay !== null && s.pay !== '') {
        if (typeof s.pay !== 'number' || !isFinite(s.pay) || s.pay < 0 || s.pay > 10000000) return null;
        o.pay = s.pay;
      }
      return o;
    };
    var from = cleanSide(fromO, false), to = cleanSide(toO, true);
    if (from === null) return bad('from');
    if (to === null) return bad('to');
    if (kind === 'raise' && typeof to.pay !== 'number') return bad('to.pay');
    if (kind === 'transfer') {
      var tu = to.unit && c.org.unit[to.unit];
      if (!tu || !tu.active) return apvFail_('bad_request', '調動後的單位必須是啟用中的單位');
    }
    var pb = { kind: kind, effective: b.effective, from: from, to: to, reason: reason };
    var groups = [];
    var self = c.me.emp === subj.emp;
    if (kind === 'leave') {
      if (self) {
        if (typeof b.sign_file !== 'string' || !APV_FILE_ID_RE.test(b.sign_file)) return apvFail_('file_invalid', '離職單本人要簽名');
        pb.sign_file = b.sign_file;
        groups.push({ ids: [b.sign_file], kind: 'sign' });
      } else if (subj.opened) {
        // 已開通的對象要本人線上簽名；帶了紙本照不默默忽略（照片會變孤兒、使用者以為已附）
        if (Array.isArray(b.paper_files) ? b.paper_files.length > 0 : (b.paper_files !== undefined && b.paper_files !== null)) return apvFail_('bad_request', '對象已開通帳號，請改用線上簽名');
      } else {
        var paper = apvFileIds_(b.paper_files, 2);
        if (paper === null || paper.length < 1) return apvFail_('file_invalid', '對象沒有開通帳號，請附 1～2 張紙本簽名照');
        pb.paper_files = paper;
        groups.push({ ids: paper, kind: 'receipt' });
      }
    }
    return { ok: true, body: pb, amount: null, subject: subj, kind: kind, fileGroups: groups };
  }
  return apvFail_('bad_request', 'type 不合法');
}

/**
 * 建新的一版路線＋懶式重解。回 {ok, route, eff}。一律用送件人「現在」的身分：退回再送時 f.route 還是上一版的，不能帶進來。
 * costUnit＝已驗過的費用歸屬單位（apvCostUnitCheck_ 的結果）；只有單位請款固定三關的第 2 關會看，個人代墊的路線不受歸屬單位影響。
 */
function apvRouteFor_(c, f, kind, amount, subject, table, signedAtSubmit, costUnit) {
  var rctx = apvRCtx_(c, { type: f.type, sender: f.sender, subject: f.subject });
  var v2 = APV_MATRIX_TYPES.indexOf(f.type) !== -1 && apvRouteV2On_();   // 第二版：個人代墊、差旅餐費（2026-12-15）
  var input = { type: f.type, kind: kind, amount: amount, sender: c.byEmp[f.sender], subject: subject, table: table, ctx: rctx, now: c.now, signedAtSubmit: signedAtSubmit,
    advMatrix: f.type === 'advance' && (v2 || apvAdvMatrixOn_()), travelMatrix: f.type === 'travel' && v2 };
  if (v2) input.matrixVer = 2;
  if (f.type === 'unitpay' && apvCostSw_(c).v2) { input.unitpayV2 = true; if (costUnit) input.costUnit = costUnit; }
  var built = apvBuildRoute_(input);
  if (!built.ok) return apvFail_(built.error, built.error === 'not_inited' ? '核決權限表還沒建立' : '路線建立失敗');
  var eff = apvAdvance_(built.route, rctx);
  return apvCostRouteErr_(f, costUnit, eff.route) || { ok: true, route: built.route, eff: eff };
}

function apvCheckGroups_(groups, owner, formId, maxFiles) {
  var allItems = [];
  var total = 0;
  for (var g = 0; g < groups.length; g++) {
    total += groups[g].ids.length;
    if (!groups[g].ids.length) continue;
    var chk = apvCheckFiles_(groups[g].ids, owner, groups[g].kind, formId);
    if (!chk.ok) return chk;
    allItems = allItems.concat(chk.items);
  }
  var cap = maxFiles || APV_FILE_MAX_PER_FORM;
  if (total > cap) return apvFail_('file_invalid', '照片最多 ' + cap + ' 張');
  return { ok: true, items: allItems };
}

/** 下一個單號 APV-YYMMDD-NNN。extraIds＝例行款／手動款已用的單號（第 12 節；不給就自己讀 apv_remit_extra），共用流水號才不會撞號 */
function apvNextFormId_(forms, now, extraIds) {
  var prefix = 'APV-' + apvYmd6_(now) + '-';
  var max = 0;
  var see = function (id) { if (id.indexOf(prefix) === 0) { var n = parseInt(id.slice(prefix.length), 10); if (n > max) max = n; } };
  forms.forEach(function (fr) { see(fr.f.id); });
  (extraIds || apvExtraIds_()).forEach(see);
  var s = String(max + 1);
  while (s.length < 3) s = '0' + s;
  return prefix + s;
}

/** 寫入一個新版本的共同流程（送出、再送共用）：寫單、事件、版本證據、綁檔 */
function apvWriteVersion_(c, fr, isNew, norm, eff, items, signedAtSubmit, note) {
  var f = fr.f;
  var bodyJson = JSON.stringify(norm.body);
  var filesJson = JSON.stringify(items.map(function (x) { return x.o.id; }));
  var sha = apvRevHash_(bodyJson, norm.amount, filesJson);
  f.body_json = bodyJson;
  f.amount = norm.amount;
  f.status = eff.status;
  f.step = eff.status === 'handling' ? null : eff.index;
  f.step_at = c.now;
  f.updated_at = c.now;
  f.route = eff.route;
  if (APV_COST_TYPES.indexOf(f.type) !== -1) apvPnlHold_(f);   // 要在寫單之前：單在、保留列不在的空窗會讓舊版程式推到錯的店
  if (isNew) { apvAppendObj_(APV_SHEET_FORMS, APV_FORM_HEADERS, Object.assign({}, f, { route_json: JSON.stringify(f.route) })); }
  else { apvSaveForm_(fr); }
  apvAddEvent_(f, c.actor, 'submit', note, sha, c.now);
  if (signedAtSubmit) apvAddEvent_(f, c.actor, 'sign', '', sha, c.now);
  if ((eff.route.steps || []).some(function (s) { return s.self && s.status === 'done' && s.role !== 'fin_head' && s.role !== 'unit_acct'; })) apvAddEvent_(f, c.actor, 'approve', '本人核准（金額在自己的核決權限內）', sha, c.now);
  if ((eff.route.steps || []).some(function (s) { return s.self && s.status === 'done' && s.role === 'unit_acct'; })) apvAddEvent_(f, c.actor, 'approve', norm.body.cost_unit ? '本人核准（送件人就是費用歸屬單位的會計）' : '本人核准（送件人就是這個單位的會計）', sha, c.now);
  if ((eff.route.steps || []).some(function (s) { return s.self && s.status === 'done' && s.role === 'fin_head'; })) apvAddEvent_(f, c.actor, 'approve', '本人核准（財務部主管本人送單）', sha, c.now);
  eff.skips.forEach(function (s) { apvAddEvent_(f, 'system', 'skip', apvSkipNote_(s), '', c.now); });
  apvAppendObj_(APV_SHEET_REVS, APV_REV_HEADERS, { form_id: f.id, rev: f.rev, at: c.now, body_json: bodyJson, amount: norm.amount, files_json: filesJson,
    route_json: JSON.stringify(eff.route), thr_ver: eff.route.thr_ver || 0, sha256: sha });
  apvBindFiles_(items, f.id, f.rev);
}

function handleApvSubmit_(token, payload) {
  var c = apvEnter_(token);
  if (!c.ok) return c;
  if (!apvReady_()) return apvNotInited_();
  if (!c.me || !c.me.opened) return apvForbidden_('只有已開通帳號的同仁可以送單');
  payload = payload || {};
  var clientId = apvStr_(payload.client_id);
  // 至少一個非數字字元：全數字會被試算表轉成數字，重送比對（字串 ===）會失準（審查 2026-10-28 #6）；前端 UUID 一定含 -
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(clientId) || !/[^0-9]/.test(clientId)) return apvFail_('bad_request', '缺少 client_id');
  var type = payload.type;
  if (APV_TYPES.indexOf(type) === -1) return apvFail_('bad_request', 'type 不合法');
  if (type !== 'travel' && APV_SUBMIT_TYPES.indexOf(type) === -1) return apvFail_('bad_request', '「' + (APV_TYPE_NAME[type] || type) + '」已改成「個人代墊」與「單位請款」，請重新整理後改用新的種類');
  var forms = apvReadForms_();
  for (var i = 0; i < forms.length; i++) {   // 重送：同一個人＋同一個 client_id 回原單
    if (forms[i].f.sender === c.me.emp && forms[i].f.client_id === clientId) {
      var compared = false;   // 這次內容真的跟第 1 版比過而且相同
      var badUnit = APV_COST_TYPES.indexOf(type) !== -1 ? apvCostUnitTypeErr_((payload.body || {}).cost_unit) : null;   // 型別不對：照首次送件的錯誤回，不進比對
      if (badUnit) return badUnit;
      if (type === 'advance') {
        if (!apvSameAdvance_(c, forms[i].f, payload)) return apvDupMismatch_(forms[i].f.id);   // 內容不同不是重送：不寫、不改原單
        compared = true;
      } else if (apvDupOn_(type)) {
        var diff = apvDupDiffers_(c, forms[i].f, type, payload);
        if (diff) return apvDupMismatch_(forms[i].f.id, forms[i].f.status);
        compared = diff === false;
      }
      // existing：畫面說「這個 client_id 是上次沒問到結果的」才回，告訴它這不是新開的單（開關沒開時，它靠這個才不會把改過的內容當成已送出）
      // compared：同樣只在 retry 時回；有它，畫面就不再用自己的指紋猜「改的沒生效」
      var again = payload.retry === true ? Object.assign({ existing: true }, compared ? { compared: true } : {}) : {};
      return { ok: true, data: Object.assign({ id: forms[i].f.id, status: forms[i].f.status, route: forms[i].f.route }, apvCostUnitEcho_(c, forms[i].f), again) };
    }
  }
  // 差旅餐費「新送」看開關（spec 1.5）；放在 client_id 回原單之後：已送成功的單重複送出仍回原單。退回再送（apvResubmit）不看開關
  if (type === 'travel' && !apvTravelOn_()) return apvFail_('bad_request', '差旅餐費目前還沒開放送單');
  // 一次送多張的張數與資格（單位請款）；放在 client_id 回原單之後：已收下的那張重送仍回原單
  var badBatch = type === 'unitpay' ? apvBatchCheck_(c, payload.batch) : null;
  if (badBatch) return badBatch;
  var norm = apvNormalize_(c, type, payload.body, payload.files, payload.subject, forms, null);
  if (!norm.ok) return norm;
  var f = { id: apvNextFormId_(forms, c.now), type: type, status: 'signing', sender: c.me.emp, unit: c.me.unit, subject: norm.subject ? norm.subject.emp : '',
    amount: norm.amount, body_json: '', route_json: '', step: 0, step_at: c.now, handler_dept: APV_HANDLER_DEPT[type], created_at: c.now, updated_at: c.now, rev: 1, client_id: clientId };
  if (type === 'personnel') {
    var rc = apvRCtx_(c, f);
    if (!apvCanSendPersonnel_(norm.kind, c.me, norm.subject, rc, c.isStaffPerm)) return apvForbidden_('你不能送這位同仁的這種人事異動單');
  }
  var signed = type === 'personnel' && norm.kind === 'leave' && norm.subject.emp === c.me.emp;
  var rt = apvRouteFor_(c, f, norm.kind, norm.amount, norm.subject, type === 'personnel' ? null : apvReadTable_(), signed, norm.body.cost_unit);
  if (!rt.ok) return rt;
  var chk = apvCheckGroups_(norm.fileGroups, c.me.emp, '', norm.fileMax);
  if (!chk.ok) return chk;
  apvWriteVersion_(c, { row: 0, f: f }, true, norm, rt.eff, chk.items, signed, '');
  return { ok: true, data: Object.assign({ id: f.id, status: f.status, route: f.route }, apvCostUnitEcho_(c, f)) };
}
/** 送出、再送的回應：帶歸屬單位的單多回 cost_unit，前端拿來確認後端真的收下了（舊後端不會回） */
// 單位請款另外一律回 charge_unit＝這張單實際算在哪個單位（含自己單位），畫面拿來跟所選的核對。
// 不把自己單位放進 cost_unit：舊畫面看到 cost_unit 就當成「歸到別的單位」，會誤警告要他撤回重送。
function apvCostUnitEcho_(c, f) {
  var u = apvCostUnitRaw_(f), o = u ? { cost_unit: u } : {};
  if (f.type === 'unitpay') o.charge_unit = apvCostUnitView_(c, apvCostUnitOf_(f));
  return o;
}

/**
 * 個人代墊：同一人＋同一個 client_id 再送一次，內容跟「當初用這個 client_id 送的那一版（第 1 版）」是不是同一件事（docs/approvals/adv-cost-unit.md 第 7 節）。
 * 比會影響錢與歸屬的欄位：支出日、金額、類別（含自訂名稱）、說明、歸屬單位；寫法上的差別（空白、沒帶欄位＝自己單位、自訂名稱同既有類別）照送出時的規則收成一樣。
 * 照片比檔號（不看順序）：payload.files 有就比它；沒帶（重新整理後再問）比 payload.sent_files（那次送的檔號，只用來比對、不綁檔）；兩個都沒有就不比。
 * 不重跑 apvNormalize_：原單收下之後開關、範圍、照片狀態可能變了，同內容重送仍要回原單。
 */
function apvSameAdvance_(c, f, payload) {
  var b = payload.body;
  if (f.type !== 'advance' || !b || typeof b !== 'object' || Array.isArray(b)) return false;
  var first = apvRows_(APV_SHEET_REVS, APV_REV_HEADERS).filter(function (r) { return apvStr_(r.o.form_id) === f.id && Number(r.o.rev) === 1; })[0];
  var was = (first ? apvParseJson_(first.o.body_json, null) : apvBodyOf_(f)) || {};
  var cat = b.category, note = '';
  if (cat === 'other') {
    var cn = apvCatNoteCheck_(b.category_note);
    if (!cn.ok) return false;
    note = cn.note;
    var sameId = note ? apvCatIdByName_(note) : '';
    if (sameId) { cat = sameId; note = ''; }
  }
  var money = apvCalcAmount_('advance', { amount: b.amount });
  if (!money.ok || money.amount !== Number(was.amount) || b.spend_date !== was.spend_date || cat !== was.category || note !== (was.category_note || '')
    || apvText_(b.desc, 1, 200) !== was.desc || !apvSameCostUnit_(c, f, apvStr_(b.cost_unit), apvStr_(was.cost_unit))) return false;
  var files = apvFileIds_(payload.files, APV_FILE_MAX_PER_FORM);
  if (files && !files.length) files = apvFileIds_(payload.sent_files, APV_FILE_MAX_PER_FORM);
  if (files === null) return false;
  if (!files.length || !first) return true;
  return files.slice().sort().join() === (apvParseJson_(first.o.files_json, []) || []).slice().sort().join();
}
/**
 * 重送帶的歸屬單位（now）跟原單存的（was）是不是同一件事。送完之後送件人可能調職，「歸自己單位」要認原單當時的單位：
 * - 原單沒存 cost_unit（歸自己）：沒帶、原單當時的單位（f.unit）、現在的自己單位（畫面預設自動帶的「我的單位」）都算相同。
 * - 原單存了別的單位：帶同一個才相同；沒帶只有在那個單位現在就是自己單位（調職調進那裡）時算相同。
 * f.unit 在「退回再送」時會換成再送當時的單位：再送過又調職的單，更早的單位認不出來（回衝突並帶原單號，不會多開單）。
 */
function apvSameCostUnit_(c, f, now, was) {
  if (was) return now === was || (!now && was === c.me.unit);
  return !now || now === c.me.unit || now === f.unit;
}
/**
 * 回應帶原單號（前端拿來告訴使用者是哪一張）；舊畫面只會顯示 message。
 * status 只有個人代墊以外的單種帶（原單現在的狀態：撤回、作廢的可以用新內容重送）；個人代墊不帶 status，回應與改版前相同。
 */
function apvDupMismatch_(id, status) {
  var head = '這筆已用不同內容送過（單號 ' + id + '），這次的內容沒有送出。';
  if (status === undefined) return Object.assign(apvFail_('duplicate_mismatch', head + '請到「我的單」確認；要另外送一張，重新整理畫面後再填'), { id: id });
  var tail = status === 'withdrawn' || status === 'voided' ? '原單已經' + (status === 'voided' ? '作廢' : '撤回') + '；要送請重新整理畫面後再填'
    : '請到「我的單」看原單；要改內容，請先撤回原單再重送，已經有人簽過就請簽核人退回。';
  return Object.assign(apvFail_('duplicate_mismatch', head + tail), { id: id, status: status });
}

/** 開關 APV_DUP_CHECK_TYPES 有沒有列這個單種 */
function apvDupOn_(type) {
  if (APV_DUP_TYPES.indexOf(type) === -1) return false;
  return apvStr_(PropertiesService.getScriptProperties().getProperty(APV_DUP_PROP)).split(',').map(apvStr_).indexOf(type) !== -1;
}
/**
 * 跟這個 client_id 當初送的那一版（第 1 版）確定不同才回 true，比過相同回 false。第 1 版讀不到、或比對途中出錯＝無法確定 → null（照舊回原單，不擋人；也不回 compared）。
 * 只比同仁填的欄位：後端算的（公里、金額、上限、餐費、出差單快照、費率、旗標）不比；不重跑 apvNormalize_（原單收下後開關、廠商、單位、照片狀態可能變了）。
 */
function apvDupDiffers_(c, f, type, payload) {
  try {
    if (f.type !== type) return true;
    var key = { unitpay: apvDupKeyUnitpay_, personnel: apvDupKeyPersonnel_, travel: apvDupKeyTravel_ }[type];
    var first = apvRows_(APV_SHEET_REVS, APV_REV_HEADERS).filter(function (r) { return apvStr_(r.o.form_id) === f.id && Number(r.o.rev) === 1; })[0];
    var was = first ? apvParseJson_(first.o.body_json, null) : null;
    if (!key || !was || typeof was !== 'object') return null;
    var b = payload.body;
    if (!b || typeof b !== 'object' || Array.isArray(b)) return true;
    if (type === 'personnel' && (apvStr_(payload.subject) || c.me.emp).toUpperCase() !== f.subject) return true;
    if (key(b) !== key(was)) return true;
    if (type === 'unitpay') {
      // 費用日期：兩邊都有才比（舊單、舊畫面沒有這項，比對結果不變）
      var day = apvDupT_(b.spend_date), had = apvDupT_(was.spend_date);
      if (day && had && day !== had) return true;
      // 費用歸屬單位（2027-01-02）：同個人代墊那一支（沒帶＝歸自己單位；送件後調職照原單當時的單位認）
      if (!apvSameCostUnit_(c, f, apvStr_(b.cost_unit), apvStr_(was.cost_unit))) return true;
      // 重新整理後再問沒有照片可帶：改比那次送的檔號（只比對、不綁檔）；兩個都沒有就不比（同個人代墊）
      var now = Array.isArray(payload.files) && payload.files.length ? payload.files : payload.sent_files;
      return Array.isArray(now) && now.length ? apvDupFilesDiffer_(now, apvParseJson_(first.o.files_json, null)) : false;
    }
    if (type === 'personnel') return apvDupFilesDiffer_(b.paper_files, was.paper_files || []);
    return apvDupFilesDiffer_(apvDupTravelFiles_(b), apvDupTravelFiles_(was));
  } catch (e) { return null; }
}
/** 文字去頭尾空白；沒帶、null、空字串算相同 */
function apvDupT_(v) { return typeof v === 'string' ? v.trim() : v === undefined || v === null ? '' : 'bad:' + JSON.stringify(v); }
/** 數字與數字字串算相同 */
function apvDupNum_(v) { var n = apvTravelNum_(v); return n === null ? apvDupT_(v) : n; }
/** 類別＋自訂名稱，照送出時的規則收成一樣（空白、自訂名稱同既有類別不算差別）；不合規的名稱＝不同 */
function apvDupCat_(b) {
  if (b.category !== 'other') return [b.category, ''];
  var n = apvCatNoteCheck_(b.category_note), same = n.ok && n.note ? apvCatIdByName_(n.note) : '';
  return !n.ok ? ['other', 'bad:' + JSON.stringify(b.category_note)] : same ? [same, ''] : ['other', n.note];
}
function apvDupKeyUnitpay_(b) {
  return JSON.stringify([b.pay_date, apvDupCat_(b), apvDupNum_(b.amount), apvDupT_(b.desc), apvDupT_(b.vendor_name).replace(/\s+/g, ' ')]);
}
/** 不比 sign_file：前端每次按送出都重傳一張簽名，檔號必然不同 */
function apvDupKeyPersonnel_(b) {
  var side = function (s) { s = s && typeof s === 'object' ? s : {}; return [apvDupT_(s.unit), apvDupT_(s.title), apvDupNum_(s.pay)]; };
  return JSON.stringify([b.kind, b.effective, apvDupT_(b.reason), side(b.from), side(b.to)]);
}
/** 明細不看順序；起訖點用查重同一把鍵（全半形、空白不算差別） */
function apvDupKeyTravel_(b) {
  var st = function (v) { return String(v === undefined || v === null ? '' : v); };
  var items = (Array.isArray(b.items) ? b.items : []).map(function (it) {
    it = it || {};
    if (it.k === 'drive') return ['drive', it.date, apvTravelPlaceKey_(it.from), apvTravelPlaceKey_(it.to), it.round === true, st(it.manual_km) ? apvDupNum_(it.manual_km) : 'map', apvDupT_(it.note)];
    if (it.k === 'transit') {
      var nc = APV_TRAVEL_MODE_NOCAP.indexOf(it.mode) !== -1;   // 不套上限的種類，後端存單時把起迄站清成空白
      return ['transit', it.date, it.mode, nc ? '' : st(it.st_from), nc ? '' : st(it.st_to), apvDupNum_(it.paid), apvDupT_(it.note)];
    }
    if (it.k === 'park') return ['park', it.date, apvDupNum_(it.paid), apvDupT_(it.note)];
    if (it.k === 'stay') return ['stay', it.date, apvDupNum_(it.nights), apvDupNum_(it.paid), apvDupT_(it.reason)];
    return [st(it.k), it.date];
  }).map(function (t) { return JSON.stringify(t); }).sort();
  return JSON.stringify([b.date_from, b.date_to, apvDupT_(b.desc), items]);
}
function apvDupTravelFiles_(b) {
  return (Array.isArray(b.items) ? b.items : []).filter(function (it) { return it && it.file; }).map(function (it) { return apvDupT_(it.file); });
}
/** 檔號不看順序；檔號不同再比內容雜湊（同一張照片移除後重附，檔號會變、雜湊不變）。had 讀不到＝不比 */
function apvDupFilesDiffer_(now, had) {
  if (!Array.isArray(had)) return false;
  var uniq = function (a) { return (Array.isArray(a) ? a : []).filter(function (x, i, all) { return all.indexOf(x) === i; }); };
  var a = uniq(now), h = uniq(had);
  if (a.slice().sort().join() === h.slice().sort().join()) return false;
  var sha = Object.create(null);
  apvReadFiles_().forEach(function (fr) { if (fr.o.sha256) sha[fr.o.id] = String(fr.o.sha256).toLowerCase(); });
  var by = function (ids) { return ids.map(function (id) { return sha[id] || id; }).sort().join(); };
  return by(a) !== by(h);
}

function handleApvResubmit_(token, payload) {
  // rejected 單的 step 是 null：前端也要送 null 才算相符（spec §14.2，同 apvDecide）
  var o = apvOpenForWrite_(token, payload, true);
  if (!o.ok) return o;
  var c = o.c, fr = o.fr, f = o.f;
  payload = payload || {};
  if (!c.me || f.sender !== c.me.emp) return apvForbidden_('只有送件人可以修改再送');
  if (f.status !== 'rejected') return apvFail_('conflict', '這張單剛被別人處理過，請重新整理');
  var forms = apvReadForms_();
  var norm = apvNormalize_(c, f.type, payload.body, payload.files, f.subject, forms, f);
  if (!norm.ok) return norm;
  if (f.type === 'personnel' && !apvCanSendPersonnel_(norm.kind, c.me, norm.subject, apvRCtx_(c, f), c.isStaffPerm)) return apvForbidden_('你不能送這位同仁的這種人事異動單');
  f.unit = c.me.unit;
  f.rev = f.rev + 1;
  var signed = f.type === 'personnel' && norm.kind === 'leave' && norm.subject.emp === c.me.emp;
  var rt = apvRouteFor_(c, f, norm.kind, norm.amount, norm.subject, f.type === 'personnel' ? null : apvReadTable_(), signed, norm.body.cost_unit);
  if (!rt.ok) return rt;
  var chk = apvCheckGroups_(norm.fileGroups, c.me.emp, f.id, norm.fileMax);
  if (!chk.ok) return chk;
  apvWriteVersion_(c, fr, false, norm, rt.eff, chk.items, signed, '修改再送');
  return { ok: true, data: Object.assign({ id: f.id, rev: f.rev, status: f.status, route: f.route }, apvCostUnitEcho_(c, f)) };
}

function handleApvWithdraw_(token, payload) {
  // 與 apvDecide 同一套開頭：先把懶式重解寫回，畫面看到的 step 就等於這裡比對的 step
  var o = apvOpenForWrite_(token, payload, true);
  if (!o.ok) return o;
  var c = o.c, fr = o.fr, f = o.f;
  if (!c.me || f.sender !== c.me.emp) return apvForbidden_('只有送件人可以撤回');
  if (f.status !== 'signing') return apvFail_('conflict', '這張單剛被別人處理過，請重新整理');
  if (apvHasDoneStep_(f.route)) return apvFail_('conflict', '已經有人核准，不能撤回');
  f.status = 'withdrawn';
  f.step = null;
  f.step_at = c.now;
  f.updated_at = c.now;
  apvSaveForm_(fr);
  apvAddEvent_(f, c.actor, 'withdraw', '', '', c.now);
  return { ok: true, data: { status: 'withdrawn' } };
}

function handleApvRoutePreview_(token, payload) {
  var c = apvEnter_(token);
  if (!c.ok) return c;
  if (!apvReady_()) return apvNotInited_();
  if (!c.me || !c.me.opened) return apvForbidden_('只有已開通帳號的同仁可以送單');
  payload = payload || {};
  var type = payload.type;
  if (APV_TYPES.indexOf(type) === -1) return apvFail_('bad_request', 'type 不合法');
  var f = { type: type, sender: c.me.emp, subject: '' };
  var amount = null, subject = null, kind = '', signed = false;
  if (type === 'unitpay' && apvCostSw_(c).v2 && (payload.amount === undefined || payload.amount === null || payload.amount === '')) {
    amount = null;   // 固定三關不分金額：還沒填金額也能預告（有填就照舊檢查）
  } else if (type === 'purchase' || APV_PAY_TYPES.indexOf(type) !== -1) {
    var calc = apvCalcAmount_('expense', { amount: payload.amount });
    if (!calc.ok) return apvFail_('bad_amount', '金額要是 1～10,000,000 的整數元');
    amount = calc.amount;
  } else {
    kind = payload.kind;
    subject = apvFindPerson_(c, apvStr_(payload.subject) ? payload.subject : c.me.emp);
    if (['leave', 'transfer', 'raise'].indexOf(kind) === -1 || !subject) return apvFail_('bad_request', '缺少 kind 或 subject');
    f.subject = subject.emp;
    if (!apvCanSendPersonnel_(kind, c.me, subject, apvRCtx_(c, f), c.isStaffPerm)) return apvForbidden_('你不能送這位同仁的這種人事異動單');
    signed = kind === 'leave' && subject.emp === c.me.emp;
  }
  var pcu = type === 'unitpay' ? apvCostUnitCheck_(c, payload.cost_unit, null, type) : { ok: true, unit: '' };   // 單位請款選了別的單位：預告也要看歸屬單位的會計；沒資格的照送出時一樣拒絕
  if (!pcu.ok) return pcu;
  var rt = apvRouteFor_(c, f, kind, amount, subject, type === 'personnel' ? null : apvReadTable_(), signed, pcu.unit);
  if (!rt.ok) return rt;
  var route = JSON.parse(JSON.stringify(rt.eff.route));
  apvAttachCandidates_(route, apvRCtx_(c, f));
  var pv = { steps: route.steps, handler: route.handler };
  if (route.matrix) pv.matrix = apvPreviewMatrix_(c, route, amount);
  if (route.unitpay) pv.unitpay = { v: route.unitpay.v, unit: route.unitpay.unit, unit_name: apvUnitName_(c, route.unitpay.unit) };
  if (route.unitpay && route.unitpay.cost_unit) pv.unitpay.cost_unit = apvCostUnitView_(c, route.unitpay.cost_unit);   // 第 2 關是這個單位的會計；沒選別的單位就沒有這欄
  return { ok: true, data: pv };
}

/**
 * 預告用的 matrix（apvRoutePreview 與差旅試算 apvTravelQuote 共用）：{table, name, ladder?, at?}。
 * 2026-12-15 送單頁路線卡的階梯：走核決表（不是 spend）時，另回這張表的全部級距（只有角色名與金額上限、不含人名）與這筆金額落在第幾級。純唯讀，不影響誰簽。
 * 部門總監的名稱用送件人（c.me）現在的部門（＝這張單送出時會凍結的部門）。
 */
function apvPreviewMatrix_(c, route, amount) {
  var m = { table: route.matrix.table, name: route.matrix.name };
  var tbs = apvAdvSpec_(route.matrix.v).tables;   // 第二版的表跟第一版可能同名，靠快照的版本分
  var lt = route.matrix.table !== 'spend' && tbs.hasOwnProperty(route.matrix.table) ? tbs[route.matrix.table] : null;
  if (lt) {
    var dept = route.matrix.dept || '';
    m.ladder = lt.rows.map(function (r) { return { max: r[0], role: r[1], label: apvAdvRoleLabel_(r[1], dept, c.org) }; });
    var at = apvAdvRowIndex_(lt.rows, amount);
    if (at !== -1) m.at = at;
  }
  return m;
}

// ============================================================
// 7. 簽核：核准／退回、本人簽名、承辦、改派、作廢
// ============================================================

/**
 * 改單 action 的共同開頭：驗身分、找單、（signing 的單）先把懶式重解寫回、確認看得到、比對 rev／step。
 * 回 {ok:true, c, fr, f, eff} 或失敗。needStep＝這支 action 要比對 step。
 */
function apvOpenForWrite_(token, payload, needStep) {
  var c = apvEnter_(token);
  if (!c.ok) return c;
  if (!apvReady_()) return apvNotInited_();
  payload = payload || {};
  var fr = apvFindForm_(apvStr_(payload.id));
  if (!fr) return apvFail_('not_found', '找不到這張單');
  var f = fr.f;
  var eff = apvEffOf_(c, f);
  if (eff && apvEffChanged_(f, eff)) {
    apvPersistEff_(c, fr, eff, c.now);   // 權限人被停用等造成空缺：先寫 skip、往上
    eff = apvEffOf_(c, f);
  }
  // 順序：看不看得到（看不到＝跟不存在的單一樣 not_found，不洩漏單號、rev、step）→ rev／step（conflict）→ 動作權限（forbidden，由各 action 判斷）。
  // 「走過這張單的關」的人（同時按核准的第二位候選人）也算看得到，才拿得到 conflict（spec §14.2）
  var ev = apvReadEvents_(f.id);
  if (!apvCanView_(c, f, eff, ev) && !apvWasInRoute_(c, f, eff)) return apvFail_('not_found', '找不到這張單');
  if (payload.rev !== f.rev || (needStep && payload.step !== f.step)) return apvFail_('conflict', '這張單剛被別人處理過，請重新整理');
  return { ok: true, c: c, fr: fr, f: f, eff: eff };
}

/** 某一關標完成後往下走（只算、不寫）。回 apvAdvance_ 結果，由呼叫端先寫事件再 apvPersistEff_ */
function apvStepDone_(c, f, index, patch) {
  var route = JSON.parse(JSON.stringify(f.route));
  var st = route.steps[index];
  Object.keys(patch).forEach(function (k) { st[k] = patch[k]; });
  st.status = 'done';
  if (route.unitpay) return apvAdvance_(route, apvRCtx_(c, f), true);   // 固定三關：相鄰同一人由 apvUnitpayAdvance_ 一併完成
  if (route.matrix) return apvAdvance_(route, apvRCtx_(c, f));   // 個人代墊核決表：同一人後面的關由 apvAdvAdvance_ 自動完成
  // 請款類（2026-11-18）：剛核准的人同時是財務部主管 → 後面那關財務部主管一併算完成（簽一次兩關都算）
  var nx = route.steps[index + 1];
  var byP = patch.by ? c.byEmp[patch.by] : null;
  if (nx && nx.role === 'fin_head' && nx.status === 'pending' && !nx.override && byP && apvIsFinHead_(byP) && patch.by !== f.sender) {
    nx.status = 'done'; nx.by = patch.by; nx.at = patch.at; nx.dup = true;
  }
  return apvAdvance_(route, apvRCtx_(c, f));
}

function handleApvDecide_(token, payload) {
  var o = apvOpenForWrite_(token, payload, true);
  if (!o.ok) return o;
  var c = o.c, fr = o.fr, f = o.f, eff = o.eff;
  if (payload.decision !== 'approve' && payload.decision !== 'reject') return apvFail_('bad_request', 'decision 要是 approve 或 reject');
  if (f.status !== 'signing' || !eff) return apvFail_('conflict', '這張單目前不在簽核中');
  var step = f.route.steps[f.step];
  if (!step || step.role === 'self_sign') return apvForbidden_('這一關是本人簽名，請用簽名功能');
  if (!c.me || !eff.candidates.some(function (p) { return p.emp === c.me.emp; })) return apvForbidden_('你不是這一關的簽核人');
  var sha = apvCurrentSha_(f);
  if (payload.decision === 'reject') {
    var note = apvText_(payload.note, 1, APV_NOTE_MAX);
    if (note === null) return apvFail_('bad_request', '退回要寫原因（1～200 字）');
    f.route.steps[f.step].rej = c.me.emp;
    f.status = 'rejected';
    f.step = null;
    f.step_at = c.now;
    f.updated_at = c.now;
    apvSaveForm_(fr);
    apvAddEvent_(f, c.me.emp, 'reject', note, sha, c.now);
    return { ok: true, data: { status: 'rejected', step: null } };
  }
  var n = apvStr_(payload.note);
  var next = apvStepDone_(c, f, f.step, { by: c.me.emp, at: c.now });
  apvAddEvent_(f, c.me.emp, 'approve', n.slice(0, APV_NOTE_MAX), sha, c.now);
  var dupSt = next.route.matrix || next.route.unitpay ? null : next.route.steps[f.step + 1];   // matrix、固定三關路線的 dup 事件由 apvPersistEff_ 補
  if (dupSt && dupSt.dup && dupSt.by === c.me.emp && !(f.route.steps[f.step + 1] || {}).dup) apvAddEvent_(f, c.me.emp, 'approve', '同時是財務部主管，一併核准', sha, c.now);
  apvPersistEff_(c, fr, next, c.now);
  return { ok: true, data: { status: f.status, step: f.step } };
}

function handleApvSign_(token, payload) {
  var o = apvOpenForWrite_(token, payload, true);
  if (!o.ok) return o;
  var c = o.c, fr = o.fr, f = o.f, eff = o.eff;
  if (f.status !== 'signing' || !eff) return apvFail_('conflict', '這張單目前不在簽核中');
  var step = f.route.steps[f.step];
  if (!step || step.role !== 'self_sign') return apvFail_('conflict', '目前這一關不是本人簽名');
  if (!c.me || c.me.emp !== f.subject || c.me.emp !== step.emp || !eff.candidates.some(function (p) { return p.emp === c.me.emp; })) return apvForbidden_('只有離職本人可以簽名');
  if (typeof payload.sign_file !== 'string' || !APV_FILE_ID_RE.test(payload.sign_file)) return apvFail_('file_invalid', '請先上傳簽名檔');
  var chk = apvCheckFiles_([payload.sign_file], c.me.emp, 'sign', '');
  if (!chk.ok) return chk;
  var sha = apvCurrentSha_(f);
  var nextS = apvStepDone_(c, f, f.step, { by: c.me.emp, at: c.now, sign_file: payload.sign_file });
  apvAddEvent_(f, c.me.emp, 'sign', '', sha, c.now);
  apvPersistEff_(c, fr, nextS, c.now);
  apvBindFiles_(chk.items, f.id, f.rev);
  return { ok: true, data: { status: f.status, step: f.step } };
}

function handleApvHandle_(token, payload) {
  // handling 單的 step 是 null：前端也要送 null 才算相符（spec §14.2）
  var o = apvOpenForWrite_(token, payload, true);
  if (!o.ok) return o;
  var c = o.c, fr = o.fr, f = o.f;
  if (payload.result !== 'done' && payload.result !== 'return') return apvFail_('bad_request', 'result 要是 done 或 return');
  if (f.status !== 'handling') return apvFail_('conflict', '這張單目前不在承辦中');
  if (!apvIsHandlerOf_(c, f)) return apvForbidden_('只有承辦部門的人可以處理');
  if (APV_REMIT_TYPES.indexOf(f.type) !== -1) return apvForbidden_('個人代墊、單位請款請到「匯款清單」標記已匯款');
  var note = apvStr_(payload.note);
  if (note.length > APV_NOTE_MAX) return apvFail_('bad_request', '備註最多 200 字');
  var sha = apvCurrentSha_(f);
  if (payload.result === 'return') {
    if (note === '') return apvFail_('bad_request', '退回要寫原因');
    f.status = 'rejected';
    f.step = null;
    f.step_at = c.now;
    f.updated_at = c.now;
    apvSaveForm_(fr);
    apvAddEvent_(f, c.me.emp, 'reject', '[承辦退回] ' + note, sha, c.now);
    return { ok: true, data: { status: 'rejected' } };
  }
  // 離職單（2026-12-15）：人資按「已處理」時一併登記離職。沒帶 leave 欄位（舊前端）＝照舊只結案。
  var lv = apvLeaveOfHandle_(token, f, payload, note);
  if (!lv.ok) return lv;
  if (lv.write) clkLeaveWrite_(lv.t, lv.chk);   // 檢查都過了才寫；寫完才結案。結案寫入失敗＝單子仍在承辦中，重按一次可完成（同日重寫是冪等）
  f.status = 'done';
  f.step = null;
  f.step_at = c.now;
  f.updated_at = c.now;
  apvSaveForm_(fr);
  apvAddEvent_(f, c.me.emp, 'handle', lv.event_note !== null ? lv.event_note : note, sha, c.now);
  var out = { status: 'done' };
  if (lv.result) out.leave = lv.result;
  return { ok: true, data: out };
}

/** 離職登記失敗的訊息：沿用既有離職登記的錯誤訊息，再講明可以請誰處理（error 固定 leave_failed，code＝原錯誤碼） */
function apvLeaveFail_(r) {
  var code = r && r.code ? r.code : '';
  var msg = (r && (r.error || r.message)) || '離職登記失敗';
  if (code === 'no_perm' && msg === CLK_MSG.NO_PERM) msg += '（登記離職要有「同仁名單」權限，請找人資主管或總部登記）';
  if (code === 'self_leave') msg += '。請找其他人資同仁登記';
  if (code === 'no_perm' || code === 'self_leave' || code === 'already_disabled' || code === 'not_found') msg += '。也可以改選「只結案，不登記離職」並寫原因';
  var o = apvFail_('leave_failed', msg);
  o.code = code;
  return o;
}

/**
 * 「已處理」帶的離職欄位（只看 leave 欄位，對象一律取單子的 subject，不收前端的編號）。
 * 回 {ok:true, write:boolean, t, chk, event_note, result}；event_note＝null 表示用原承辦備註（沒帶 leave 欄位）。
 * 這裡只檢查、不寫任何東西；寫入由呼叫端在確認一切都過之後做。
 */
function apvLeaveOfHandle_(token, f, payload, note) {
  var lv = payload.leave;
  if (lv === undefined || lv === null) return { ok: true, write: false, event_note: null, result: null };
  if (f.type !== 'personnel' || apvBodyOf_(f).kind !== 'leave') return apvFail_('bad_request', '只有離職單可以帶離職登記');
  if (typeof lv !== 'object' || Array.isArray(lv)) return apvFail_('bad_request', 'leave 格式錯誤');
  var tail = note ? '；承辦備註：' + note : '';
  if (lv.skip === true) {
    if (lv.last_day !== undefined && lv.last_day !== null && lv.last_day !== '') return apvFail_('bad_request', '不登記離職就不用帶最後上班日');
    if (note === '') return apvFail_('bad_request', '不登記離職要寫原因');
    return { ok: true, write: false, event_note: '未登記離職：' + note, result: { registered: false } };
  }
  if (typeof lv.last_day !== 'string') return apvFail_('bad_request', '請填最後上班日，或選「只結案，不登記離職」');
  if (typeof clkLeaveTarget_ !== 'function') return apvFail_('internal_error', '離職登記功能不在這個環境');
  var t = clkLeaveTarget_(token, { emp_no: f.subject });
  if (!t.ok) return apvLeaveFail_(t);
  var day = apvStr_(lv.last_day);
  var chk;
  if (clkStaffStatus_(t.s) === 'disabled' && t.s.last !== '' && t.s.last === day) {
    // 上一次已經登記成功、半夜同步也已停用，只是結案沒寫成：視為已登記，不重寫
    if (!clkValidYmd_(day)) return apvLeaveFail_(clkErr_('bad_input', CLK_MSG.LAST_DAY_FORMAT));
    return { ok: true, write: false, t: t, event_note: '已登記離職，最後上班日 ' + day + tail,
      result: { registered: true, last_day: day, immediate: day <= clkTodayOf_(t.d), already: true } };
  }
  chk = clkLeaveCheck_(t, day);
  if (!chk.ok) return apvLeaveFail_(chk);
  return { ok: true, write: true, t: t, chk: chk, event_note: '已登記離職，最後上班日 ' + chk.last_day + tail,
    result: { registered: true, last_day: chk.last_day, immediate: chk.last_day <= chk.today } };
}

/** 承辦人開離職單明細時要的離職登記現況（只給能承辦這張「承辦中」離職單的人；最小欄位）。回 null＝不適用 */
function apvLeaveInfo_(token, c, f) {
  if (f.type !== 'personnel' || f.status !== 'handling' || apvBodyOf_(f).kind !== 'leave') return null;
  if (!apvIsHandlerOf_(c, f) || typeof clkLeaveTarget_ !== 'function') return null;
  // apvGet 是不上鎖的唯讀 action：分頁沒備齊時不能讓 clkReady_ 順手建表（會寫入）→ 直接不回現況，前端走原本的備註對話框
  if (!stfSheetsReady_() || !clkSheetsReady_() || !clkStaffExtraReady_() || clkHeaderProblem_()) return null;
  var t = clkLeaveTarget_(token, { emp_no: f.subject });
  var info = { last_day: '', disabled: false, block: '' };
  if (!t.ok) { info.block = apvLeaveFail_(t).message; return info; }
  info.last_day = t.s.last || '';
  info.disabled = clkStaffStatus_(t.s) === 'disabled';
  if (info.disabled) info.block = apvLeaveFail_(clkErr_('already_disabled', CLK_MSG.ALREADY_DISABLED)).message;
  return info;
}

function handleApvReassign_(token, payload) {
  var o = apvOpenForWrite_(token, payload, true);
  if (!o.ok) return o;
  var c = o.c, fr = o.fr, f = o.f;
  if (!c.isStaffPerm) return apvForbidden_('只有人資可以改派');
  if (f.status !== 'signing' && f.status !== 'exception') return apvFail_('conflict', '這張單目前不能改派');
  var reason = apvText_(payload.reason, 1, APV_NOTE_MAX);
  if (reason === null) return apvFail_('bad_request', '改派要寫原因');
  var to = apvStr_(payload.to).toUpperCase();
  var step = f.route.steps[f.step];
  if (!step || step.status === 'done') return apvFail_('conflict', '這一關已經完成');
  var rc = apvRCtx_(c, f);
  var allowed = apvReassignMembers_(f.route, f.step, f.status, rc);
  if (!allowed.some(function (p) { return p.emp === to; })) return apvFail_('bad_request', '改派對象必須是這一關（或更高一級）已開通的合格簽核人，且不能是送件人');
  step.status = 'pending';
  if (step.gate) delete step.self_skip;   // 固定三關：這一關改由別人簽，不再是「送件人本人略過」
  step.override = { to: to, by: c.actor, reason: reason, rev: f.rev, at: c.now };
  if (apvOvChecked_(f) && f.status === 'exception') step.override.ex = true;   // 之後重驗資格要用同一個範圍（apvOverrideLive_）
  f.status = 'signing';
  f.step_at = c.now;
  f.updated_at = c.now;
  apvSaveForm_(fr);
  apvAddEvent_(f, c.actor, 'reassign', '改派給 ' + to + '：' + reason, '', c.now);
  return { ok: true, data: { status: 'signing', step: f.step } };
}

function handleApvVoid_(token, payload) {
  // 順序同其他改單 action：看得到→rev／step（conflict）→權限（forbidden）
  var o = apvOpenForWrite_(token, payload, true);
  if (!o.ok) return o;
  var c = o.c, fr = o.fr, f = o.f;
  if (!c.isStaffPerm && !c.isAdmin) return apvForbidden_('只有人資或系統管理者可以作廢');
  var reason = apvText_(payload.reason, 1, APV_NOTE_MAX);
  if (reason === null) return apvFail_('bad_request', '作廢要寫原因');
  if (f.status === 'done' || f.status === 'voided') return apvFail_('conflict', '這張單已結案或已作廢');
  f.status = 'voided';
  f.step = null;
  f.step_at = c.now;
  f.updated_at = c.now;
  apvSaveForm_(fr);
  apvAddEvent_(f, c.actor, 'void', reason, apvCurrentSha_(f), c.now);
  return { ok: true, data: { status: 'voided' } };
}

// ============================================================
// 8. 查詢：我的單、待辦、單張、列表、匯出、檔案資料
// ============================================================

function apvSortNewest_(list) { return list.sort(function (a, b) { return b.f.created_at - a.f.created_at; }); }

function apvListViews_(c, frs, cap) {
  var files = apvReadFiles_();
  return frs.slice(0, cap || APV_LIST_MAX).map(function (fr) { return apvFormView_(c, fr.f, apvEffOf_(c, fr.f), files, {}); });
}

function handleApvMine_(token, payload) {
  var c = apvEnter_(token);
  if (!c.ok) return c;
  if (!apvReady_()) return apvNotInited_();
  if (!c.me) return { ok: true, data: { forms: [] } };
  payload = payload || {};
  var st = apvStr_(payload.status);
  var mine = apvSortNewest_(apvReadForms_().filter(function (fr) { return fr.f.sender === c.me.emp && (!st || fr.f.status === st); }));
  var views = apvListViews_(c, mine);
  // 2026-10-25 審查 A-11：被退回的單直接帶退回原因（該單最後一筆有 note 的 reject／handle 事件），
  // 前端不必再對每張退回單各打一次 apvGet。事件表只讀一次
  var rejected = {};
  views.forEach(function (v) { if (v && v.status === 'rejected') rejected[v.id] = true; });
  if (Object.keys(rejected).length) {
    var last = {};
    apvReadEvents_('').forEach(function (e) {
      if (rejected[e.form_id] && (e.action === 'reject' || e.action === 'handle') && e.note) last[e.form_id] = e;
    });
    views.forEach(function (v) {
      var e = v && last[v.id];
      if (e) v.reject_note = { note: e.note, by: apvName_(c, e.actor) };
    });
  }
  return { ok: true, data: { forms: views } };
}

function handleApvTodo_(token) {
  var c = apvEnter_(token);
  if (!c.ok) return c;
  if (!apvReady_()) return apvNotInited_();
  var files = apvReadFiles_();
  var sign = [], handle = [], exception = [];
  apvSortNewest_(apvReadForms_()).forEach(function (fr) {
    var f = fr.f;
    var eff = apvEffOf_(c, f);
    var status = eff ? eff.status : f.status;
    if (status === 'signing' && c.me && eff && eff.candidates.some(function (p) { return p.emp === c.me.emp; })) sign.push(apvFormView_(c, f, eff, files, {}));
    else if (status === 'handling' && apvIsHandlerOf_(c, f) && APV_REMIT_TYPES.indexOf(f.type) === -1) handle.push(apvFormView_(c, f, eff, files, {}));
    else if (status === 'exception' && (c.isStaffPerm || c.isAdmin)) exception.push(apvFormView_(c, f, eff, files, {}));
  });
  var data = { sign: sign.slice(0, APV_LIST_MAX), handle: handle.slice(0, APV_LIST_MAX) };
  if (c.isStaffPerm || c.isAdmin) data.exception = exception.slice(0, APV_LIST_MAX);
  if (typeof apvAdvmTodo_ === 'function') apvAdvmTodo_(c, data);   // 個人代墊月底彙整清單（ApprovalAdvMonthly.gs）：有開或有待辦才多 monthly 這欄
  return { ok: true, data: data };
}

function handleApvGet_(token, payload) {
  var c = apvEnter_(token);
  if (!c.ok) return c;
  if (!apvReady_()) return apvNotInited_();
  payload = payload || {};
  var fr = apvFindForm_(apvStr_(payload.id));
  if (!fr) return apvFail_('not_found', '找不到這張單');
  var f = fr.f;
  var eff = apvEffOf_(c, f);
  var events = apvReadEvents_(f.id);
  if (!apvCanView_(c, f, eff, events)) return apvForbidden_();
  var view = apvFormView_(c, f, eff, apvReadFiles_(), { body: true, candidates: true });
  var out = {
    form: view,
    events: events.map(function (e) { return { at: e.at, rev: e.rev, actor: { emp: e.actor, name: apvName_(c, e.actor) }, action: e.action, note: e.note }; }),
    revisions: apvReadRevisions_(f.id)
  };
  var li = apvLeaveInfo_(token, c, f);
  if (li) out.leave_info = li;   // 只有承辦這張承辦中離職單的人拿得到
  return { ok: true, data: out };
}

/**
 * apvList 與「單位當月總表」的尚未處理欄共用的可見範圍：platform.staff／admin 全部；承辦部門只看自己部門的 handling／done。
 * 兩種身分都不是回 null（整支拒絕）。
 */
function apvListScope_(c) {
  var meDepts = [];
  if (c.me && c.me.opened) {
    [c.me.dept].concat(c.me.extra).forEach(function (d) { if (d && meDepts.indexOf(d) === -1) meDepts.push(d); });
  }
  var all = c.isStaffPerm || c.isAdmin;
  var isHandler = ['purchase', 'fin', 'hr'].some(function (d) { return meDepts.indexOf(d) !== -1; });
  if (!all && !isHandler) return null;
  return function (f) { return all || (meDepts.indexOf(f.handler_dept) !== -1 && (f.status === 'handling' || f.status === 'done')); };
}

function handleApvList_(token, payload) {
  var c = apvEnter_(token);
  if (!c.ok) return c;
  if (!apvReady_()) return apvNotInited_();
  payload = payload || {};
  var inScope = apvListScope_(c);
  if (!inScope) return apvForbidden_();
  var month = apvStr_(payload.month), type = apvStr_(payload.type), status = apvStr_(payload.status);
  if (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return apvFail_('bad_request', 'month 格式要是 YYYY-MM');
  var list = apvSortNewest_(apvReadForms_().filter(function (fr) {
    var f = fr.f;
    if (!inScope(f)) return false;
    if (month && apvMonth_(f.created_at) !== month) return false;
    if (type && f.type !== type) return false;
    if (status && f.status !== status) return false;
    return true;
  }));
  return { ok: true, data: { forms: apvListViews_(c, list) } };
}

/** 匯出與單位總表共用：有金額的單種（費用請款與請購） */
function apvIsMoneyType_(f) { return f.type === 'purchase' || APV_PAY_TYPES.indexOf(f.type) !== -1; }
/** 匯出與單位總表共用的「類別」值；請購沒有類別 */
function apvCategoryOf_(f, b) {
  return f.type === 'travel' ? APV_TYPE_NAME.travel : f.type !== 'purchase' ? (apvCatNoteOf_(f.type, b) || APV_CATEGORY_NAME[b.category] || b.category) : undefined;
}
/** 「品牌・單位」（不同品牌有同名門市，一定帶品牌） */
function apvBrandUnitLabel_(c, unit) {
  var cv = apvCostUnitView_(c, unit);
  return [cv.brand_name, cv.unit_name].filter(Boolean).join('・');
}
/** 個人代墊替別的單位付的那個單位 */
function apvCostUnitLabel_(c, f) { return apvBrandUnitLabel_(c, apvCostUnitRaw_(f)); }

function handleApvExport_(token, payload) {
  var c = apvEnter_(token);
  if (!c.ok) return c;
  if (!apvReady_()) return apvNotInited_();
  payload = payload || {};
  var month = apvStr_(payload.month);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return apvFail_('bad_request', 'month 格式要是 YYYY-MM');
  var isFin = !!c.me && apvIsHandler_(c.me, 'fin');
  if (!isFin && !c.isStaffPerm && !c.isAdmin) return apvForbidden_();
  var ev = apvReadEvents_('');
  var handleAt = {}, approvedAt = {};
  ev.forEach(function (e) {
    if (e.action === 'handle') handleAt[e.form_id + '#' + e.rev] = e;
    if (e.action === 'approve' || e.action === 'sign') {
      var k = e.form_id + '#' + e.rev;
      if (!approvedAt[k] || e.at > approvedAt[k]) approvedAt[k] = e.at;
    }
  });
  var done = [];   // {f, row}
  var forms = apvReadForms_();
  forms.forEach(function (fr) {
    var f = fr.f;
    if (f.status !== 'done' || !apvIsMoneyType_(f)) return;
    var h = handleAt[f.id + '#' + f.rev];
    if (!h || apvMonth_(h.at) !== month) return;
    var b = apvBodyOf_(f);
    var xr = {
      id: f.id, rev: f.rev, type: f.type, unit_name: apvUnitName_(c, f.unit), sender_name: apvName_(c, f.sender), amount: f.amount,
      category: apvCategoryOf_(f, b),
      vendor: f.type !== 'purchase' ? (b.vendor_name || '') : (b.vendor || ''),
      desc: f.type !== 'purchase' ? b.desc : b.purpose,
      created_at: f.created_at, approved_at: approvedAt[f.id + '#' + f.rev] || null, done_at: h.at, handle_note: h.note
    };
    xr.cost_unit_name = apvBrandUnitLabel_(c, apvCostUnitOf_(f));   // unit_name 維持送件人單位；這欄＝單位當月總表分列用的單位（每列都有）
    if (f.type === 'travel') xr.travel = apvTravelPartsOf_(b);   // 四欄小計：開車騎車、大眾運輸、停車、餐費（只有差旅單有）
    if (apvTravelNoPnlStore_(f)) xr.pnl_note = APV_TRAVEL_NOPNL_TEXT;   // B3：匯出 CSV 在「說明」欄後面加註（前端 toCsv）
    done.push({ f: f, row: xr });
  });
  done.sort(function (a, b) { return a.row.done_at - b.row.done_at; });
  // 單位當月總表掛在匯出這支上：權限檢查與「已處理」的篩選就是上面同一段，不另寫一份
  if (payload.summary === true) return { ok: true, data: apvUnitSummary_(c, month, done, forms) };
  return { ok: true, data: { rows: done.map(function (x) { return x.row; }) } };
}

/**
 * 單位當月總表。已處理＝匯出 CSV 的同一批；尚未處理＝同單種、還在 signing／handling／exception（退回、撤回、作廢不算）、
 * 送件日在該月、而且呼叫者在 apvList 本來就看得到的單。
 * 分列依費用歸屬單位（apvCostUnitOf_：有填算歸屬單位，沒填算送件人單位），用單位代碼分、帶品牌名（不同品牌有同名門市）。
 * 啟用中的單位全部列出（沒單＝0）；不在啟用清單但當月有單的單位照列，不漏金額。
 * 金額用整數分累加避免浮點誤差；沒有可用金額的單照 CSV 視為空白不加總，另計 no_amount 讓畫面提醒。
 */
function apvUnitSummary_(c, month, done, forms) {
  var byUnit = Object.create(null);   // 單位代碼當鍵；用 {} 的話代碼是 constructor 這類字會拿到原型上的東西
  var blank = function () { return { done_count: 0, done_amount: 0, pending_count: 0, pending_amount: 0, no_amount: 0 }; };
  var total = blank();
  var row = function (code) { return byUnit[code] || (byUnit[code] = Object.assign(apvCostUnitView_(c, code), blank(), { forms: [] })); };
  c.org.list.unit.forEach(function (x) { if (x.active) row(x.code); });
  var add = function (f, doneAt) {
    var unit = apvCostUnitOf_(f), u = row(unit);
    var has = typeof f.amount === 'number' && isFinite(f.amount);
    var cents = has ? Math.round(f.amount * 100) : 0;
    var side = f.status === 'done' ? 'done' : 'pending';
    [u, total].forEach(function (t) {
      t[side + '_count']++;
      t[side + '_amount'] += cents;
      if (!has) t.no_amount++;
    });
    var item = { id: f.id, type: f.type, sender_name: apvName_(c, f.sender), amount: has ? f.amount : null, category: apvCategoryOf_(f, apvBodyOf_(f)), status: f.status, done_at: doneAt };
    if (unit !== f.unit) item.sender_unit_name = apvBrandUnitLabel_(c, f.unit);
    u.forms.push(item);
  };
  done.forEach(function (x) { add(x.f, x.row.done_at); });
  var inScope = apvListScope_(c);   // 有匯出權限的人一定也是 apvList 的對象；萬一不是，尚未處理一張都不給
  forms.map(function (fr) { return fr.f; }).filter(function (f) {
    return !!inScope && inScope(f) && apvIsMoneyType_(f) && ['signing', 'handling', 'exception'].indexOf(f.status) !== -1 && apvMonth_(f.created_at) === month;
  }).sort(function (a, b) { return a.created_at - b.created_at; }).forEach(function (f) { add(f, null); });
  var order = c.org.list.unit.map(function (u) { return u.code; });
  var pos = function (code) { var i = order.indexOf(code); return i === -1 ? order.length : i; };
  var units = Object.keys(byUnit).sort(function (a, b) { return pos(a) - pos(b); }).map(function (k) { return byUnit[k]; });
  units.concat([total]).forEach(function (t) { t.done_amount /= 100; t.pending_amount /= 100; });
  return { month: month, units: units, total: total };
}

function handleApvFileMeta_(token, payload) {
  var c = apvEnter_(token);
  if (!c.ok) return c;
  if (!apvReady_()) return apvNotInited_();
  payload = payload || {};
  var fid = apvStr_(payload.id);
  var hit = null;
  apvReadFiles_().forEach(function (x) { if (x.o.id === fid && (x.o.state === 'uploaded' || x.o.state === 'bound')) hit = x; });
  if (!hit) return apvFail_('not_found', '找不到檔案');
  var access = apvFileAccess_(c, hit);
  if (!access) return apvForbidden_();
  return { ok: true, data: { id: hit.o.id, kind: hit.o.kind, bytes: hit.o.bytes, form_id: hit.o.form_id } };
}

/** 這個人能不能看這個檔案：沒綁單＝只有擁有者（與 platform 管理者）；綁了單＝看得到那張單的人 */
function apvFileAccess_(c, fileRow) {
  if (!fileRow.o.form_id) return (!!c.me && c.me.emp === fileRow.o.owner) || c.isStaffPerm || c.isAdmin;
  // 2026-10-27 營運巡檢的照片（form_id 'INSP:<巡檢編號>'）：看得到那筆巡檢的人才看得到（Inspect.gs）
  if (fileRow.o.form_id.indexOf('INSP:') === 0) return typeof inspFileCanView_ === 'function' && inspFileCanView_(c, fileRow.o.form_id.slice(5));
  var fr = apvFindForm_(fileRow.o.form_id);
  if (!fr) return false;
  return apvCanView_(c, fr.f, apvEffOf_(c, fr.f), apvReadEvents_(fr.f.id));
}

// ============================================================
// 9. jobs 專用全域函式（jobs.js 經 runGas 呼叫；絕不進 Code.gs 分派表）
// ============================================================

function apvWithLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, error: 'busy' };
  try { return fn(); } finally { lock.releaseLock(); }
}

/** token → {ok:true, emp}；沒開通、沒有同仁列、token 失效 → {ok:false, error} */
function apvFileAuthorize_(token) {
  var c = apvEnter_(token);
  if (!c.ok) return { ok: false, error: c.error };
  if (!c.me || !c.me.opened) return { ok: false, error: 'forbidden' };
  return { ok: true, emp: c.me.emp };
}

function apvFileNewId_(existing) {
  for (var tries = 0; tries < 20; tries++) {
    var s = 'F' + Date.now().toString(36).toUpperCase();
    var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    for (var i = 0; i < 4; i++) s += chars.charAt(Math.floor(Math.random() * chars.length));
    if (!existing[s]) return s;
  }
  return '';
}

/** 記帳：meta {kind, mime, bytes, sha256, ext}。回 {ok:true, id, path}（path 相對 apv-files，例 2026/10/F….jpg）；每人每天 60 張 */
function apvFileRegister_(emp, meta) {
  return apvWithLock_(function () {
    if (!apvReady_()) return apvNotInited_();
    var e = stfNormEmp_(emp);
    if (!STF_EMP_RE.test(e)) return apvFail_('bad_request', 'emp 格式錯誤');
    if (!meta || (meta.kind !== 'receipt' && meta.kind !== 'sign')) return apvFail_('file_invalid', 'kind 不合法');
    if (typeof meta.bytes !== 'number' || !isFinite(meta.bytes) || meta.bytes < 1 || Math.floor(meta.bytes) !== meta.bytes) return apvFail_('file_invalid', 'bytes 不合法');
    if (meta.bytes > APV_FILE_LIMIT[meta.kind]) return apvFail_('file_too_large', '檔案太大');
    if (typeof meta.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(meta.sha256)) return apvFail_('file_invalid', 'sha256 不合法');
    var now = apvNow_();
    var files = apvReadFiles_();
    var today = apvYmd8_(now);
    var count = 0, maxSeq = 0, ids = {};
    files.forEach(function (x) {
      ids[x.o.id] = 1;
      if (x.o.seq > maxSeq) maxSeq = x.o.seq;
      if (x.o.owner === e && apvYmd8_(x.o.created_at) === today && x.o.state !== 'deleted') count++;   // 登記後 rename 失敗被作廢的不吃額度
    });
    if (count >= APV_FILE_DAILY_QUOTA) return apvFail_('quota', '今天上傳的張數已達上限');
    var id = apvFileNewId_(ids);
    if (!id) return apvFail_('busy', '請再試一次');
    var t = apvTaipei_(now);
    var ext = meta.ext === 'jpg' || meta.ext === 'png' ? meta.ext : (meta.kind === 'sign' ? 'png' : 'jpg');
    if ((meta.kind === 'sign') !== (ext === 'png')) return apvFail_('file_invalid', '副檔名與種類不符');
    var path = t.y + '/' + t.m + '/' + id + '.' + ext;   // 相對 apv-files 目錄（jobs 把 tmp 檔 rename 到這裡）
    apvAppendObj_(APV_SHEET_FILES, APV_FILE_HEADERS, { id: id, owner: e, form_id: '', path: path, bytes: meta.bytes, sha256: meta.sha256, created_at: now,
      kind: meta.kind, state: 'putting', seq: maxSeq + 1, rev: '' });   // putting＝登記了、檔還沒落地；jobs rename 成功後 apvFileCommit_ 才變 uploaded
    return { ok: true, id: id, path: path };
  });
}

/** 檔案已落地（jobs rename 成功後呼叫）：putting → uploaded。已是 uploaded 回 ok（重送無害）；其他狀態失敗 */
function apvFileCommit_(id) {
  return apvWithLock_(function () {
    if (!apvReady_()) return apvNotInited_();
    var fid = apvStr_(id);
    if (!APV_FILE_ID_RE.test(fid)) return apvFail_('file_invalid', '檔號格式錯誤');
    var hit = null;
    apvReadFiles_().forEach(function (x) { if (x.o.id === fid) hit = x; });
    if (!hit) return apvFail_('not_found', '找不到檔案');
    if (hit.o.state === 'uploaded') return { ok: true, id: fid };
    if (hit.o.state !== 'putting') return apvFail_('conflict', '檔案已失效');
    hit.o.state = 'uploaded';
    apvSaveFile_(hit);
    return { ok: true, id: fid };
  });
}

/** 檔案沒能落地（jobs rename 失敗後呼叫）：putting → deleted。只動 putting 的 */
function apvFileAbort_(id) {
  return apvWithLock_(function () {
    if (!apvReady_()) return apvNotInited_();
    var fid = apvStr_(id);
    if (!APV_FILE_ID_RE.test(fid)) return apvFail_('file_invalid', '檔號格式錯誤');
    var hit = null;
    apvReadFiles_().forEach(function (x) { if (x.o.id === fid) hit = x; });
    if (!hit) return apvFail_('not_found', '找不到檔案');
    if (hit.o.state === 'deleted') return { ok: true, id: fid };
    if (hit.o.state !== 'putting') return apvFail_('conflict', '檔案已落地或已使用，不能作廢');
    hit.o.state = 'deleted';
    apvSaveFile_(hit);
    return { ok: true, id: fid };
  });
}

/** 讀取授權：看得到那張單（或未綁單時是擁有者）才回 {ok:true, path, mime} */
function apvFileCanRead_(token, id) {
  var c = apvEnter_(token);
  if (!c.ok) return { ok: false, error: c.error };
  if (!apvReady_()) return { ok: false, error: 'not_inited' };
  var hit = null;
  apvReadFiles_().forEach(function (x) { if (x.o.id === String(id) && (x.o.state === 'uploaded' || x.o.state === 'bound')) hit = x; });
  if (!hit) return { ok: false, error: 'not_found' };
  if (!apvFileAccess_(c, hit)) return { ok: false, error: 'forbidden' };
  return { ok: true, path: hit.o.path, mime: hit.o.kind === 'sign' ? 'image/png' : 'image/jpeg' };
}

/**
 * 孤兒清除第一步：列 uploaded 超過 24 小時、putting 超過 1 小時（put 中途當機）的檔，
 * 以及 deleting 超過 1 小時的檔（jobs 刪檔後、回報前當機會卡住；刪檔對 ENOENT 視為成功，重列無害），並在鎖內改成／維持 deleting 且記 deleting_at。回 [{id, path}]
 */
function apvFileSweepList_() {
  var r = apvWithLock_(function () {
    if (!apvReady_()) return { ok: true, list: [] };
    var now = apvNow_();
    var list = [];
    apvReadFiles_().forEach(function (x) {
      if ((x.o.state === 'uploaded' && now - x.o.created_at > 24 * 60 * 60 * 1000) || (x.o.state === 'putting' && now - x.o.created_at > 60 * 60 * 1000) ||
          (x.o.state === 'deleting' && now - x.o.deleting_at > 60 * 60 * 1000)) {
        x.o.state = 'deleting';
        x.o.deleting_at = now;
        apvSaveFile_(x);
        list.push({ id: x.o.id, path: x.o.path });
      }
    });
    return { ok: true, list: list };
  });
  return r.ok ? r.list : [];
}

/** 孤兒清除第二步：jobs 刪完檔後回報。只收 deleting 的 */
function apvFileSweepDone_(ids) {
  return apvWithLock_(function () {
    if (!Array.isArray(ids)) return { ok: true, done: 0 };
    var done = 0;
    apvReadFiles_().forEach(function (x) {
      if (x.o.state === 'deleting' && ids.indexOf(x.o.id) !== -1) { x.o.state = 'deleted'; apvSaveFile_(x); done++; }
    });
    return { ok: true, done: done };
  });
}

/** 備份水位：seq 大於 afterSeq、還在的檔 */
function apvBackupList_(afterSeq) {
  var after = Number(afterSeq) || 0;
  if (!apvReady_()) return [];
  return apvReadFiles_().filter(function (x) { return x.o.seq > after && (x.o.state === 'uploaded' || x.o.state === 'bound'); })
    .sort(function (a, b) { return a.o.seq - b.o.seq; })
    .map(function (x) { return { seq: x.o.seq, id: x.o.id, path: x.o.path, sha256: x.o.sha256, form_id: x.o.form_id, rev: x.o.rev }; });
}

/** 每日彙整：卡關（判定見 apvIsStuck_：signing／handling 超過 72 小時、代墊等匯款過了次月 10 日、單位請款等匯款過了希望付款日、exception 當天即算）。沒有就回 count 0。文字 ≤1000 字，超過寫「…另 N 張」 */
function apvDigest_() {
  if (!apvReady_()) return { count: 0, title: '', text: '' };
  var c = apvEnter_Anon_();
  var rows = [];
  apvReadForms_().forEach(function (fr) {
    var f = fr.f;
    if (APV_ACTIVE_STATUSES.indexOf(f.status) === -1) return;
    var eff = apvEffOf_(c, f);
    var status = eff ? eff.status : f.status;
    if (!apvIsStuck_(status, f.step_at, c.now, apvRemitDue_(c, f, status))) return;
    var who;
    if (status === 'signing') {
      var step = eff.route.steps[eff.index];
      var names = eff.candidates.slice(0, 3).map(function (p) { return p.name; }).join('、');
      who = apvStepRoleLabel_(step) + (names ? '（' + names + (eff.candidates.length > 3 ? ' 等' : '') + '）' : '');
    } else if (status === 'handling') {
      who = '承辦：' + (c.org.dept[f.handler_dept] ? c.org.dept[f.handler_dept].name : f.handler_dept);
    } else {
      who = '無合格簽核人';
    }
    var days = Math.floor(Math.max(0, c.now - f.step_at) / 86400000);
    rows.push({ at: f.step_at, line: f.id + '｜' + (APV_TYPE_NAME[f.type] || f.type) + '｜' + who + '｜' + days + '天' });
  });
  if (!rows.length) return { count: 0, title: '', text: '' };
  rows.sort(function (a, b) { return a.at - b.at; });
  var lines = rows.map(function (r) { return r.line; });
  var text = lines.join('\n');
  if (text.length > APV_DIGEST_MAX) {
    var kept = [];
    var len = 0;
    for (var i = 0; i < lines.length; i++) {
      var left = lines.length - i;
      var tail = '\n…另 ' + left + ' 張';
      if (len + (kept.length ? 1 : 0) + lines[i].length + tail.length > APV_DIGEST_MAX) break;
      len += (kept.length ? 1 : 0) + lines[i].length;
      kept.push(lines[i]);
    }
    text = kept.join('\n') + '\n…另 ' + (lines.length - kept.length) + ' 張';
    if (text.length > APV_DIGEST_MAX) text = text.slice(0, APV_DIGEST_MAX);
  }
  return { count: rows.length, title: '表單簽核：' + rows.length + ' 張卡關', text: text };
}

/**
 * 某同仁名下「輪到他簽」的張數，判定同 apvTodo 的「待我簽」。只讀、只回數字；沒建表回 null。
 * self＝要他本人簽名的關（self_sign：不能改派，停用後單子變 exception）；other＝其餘（含個人代墊月底彙整清單）。
 * 已停用、未開通的人不會是任何一關的簽核人 → 兩個都是 0。
 */
function apvPendingSignCounts_(emp) {
  if (!apvReady_()) return null;
  var c = apvEnter_Anon_();
  var out = { self: 0, other: 0 };
  var add = function (eff) {
    if (!eff || eff.status !== 'signing' || !eff.candidates.some(function (p) { return p.emp === emp; })) return;
    if (eff.route.steps[eff.index].role === 'self_sign') out.self++; else out.other++;
  };
  apvReadForms_().forEach(function (fr) { add(apvEffOf_(c, fr.f)); });
  if (typeof apvAdvmLists_ === 'function') apvAdvmLists_().forEach(function (x) { add(apvAdvmEff_(c, x.o)); });
  return out;
}

/** 摘要／對帳沒有登入者：只有組織與人員目錄（沒有 me） */
function apvEnter_Anon_() {
  var d = apvDirectory_();
  return { org: d.org, people: d.people, byEmp: d.byEmp, me: null, isStaffPerm: false, isAdmin: false, actor: 'system', now: apvNow_() };
}

/** 對所有 signing 單做懶式重解並寫回（權限人被停用後沒人再打開的單）。回 {skipped} */
function apvReconcile_() {
  var r = apvWithLock_(function () {
    if (!apvReady_()) return { ok: true, skipped: 0 };
    var c = apvEnter_Anon_();
    var skipped = 0;
    apvReadForms_().forEach(function (fr) {
      var eff = apvEffOf_(c, fr.f);
      if (eff && apvEffChanged_(fr.f, eff)) {
        skipped += eff.skips.length;
        apvPersistEff_(c, fr, eff, c.now);
      }
    });
    return { ok: true, skipped: skipped };
  });
  return r.ok ? { skipped: r.skipped } : { skipped: 0, error: r.error };
}

// ============================================================
// 10. 費用請款推進損益（jobs 專用全域函式；mini apv.js 每 15 分鐘 claim → POST 損益 → mark）
// ============================================================

function apvPnlRows_() {
  if (!stfSheet_(APV_SHEET_PNL)) return null;
  return apvRows_(APV_SHEET_PNL, APV_PNL_HEADERS).filter(function (r) { return apvStr_(r.o.form_id) !== ''; });
}

// 帶歸屬單位的個人代墊、單位請款：apv_pnl 那一列在損益收下之前一律存 state='failed'＋last_code='CU_…'（保留列），送單當下就寫。
//   為什麼：上一版程式不認得 cost_unit，會用送件人單位推損益、推了收不回來。它看到 failed 就不推、列進問題清單；這一版把保留列當成 pending 照常推對的店。
//   真的失敗（BAD_INPUT／BAD_MONTH）存原本的代碼，沒有 CU_ 前綴。讀 state／last_code 一律走下面兩支。
//   單位請款（2027-01-02）用另一個前綴 'UCU_'：上一版（2027-01-01）已經認得 'CU_'、會把它當待推，卻不看單位請款的 cost_unit → 會推到送件人單位；換前綴它才會停住。
var APV_PNL_CU = 'CU_';
var APV_PNL_UCU = 'UCU_';
var APV_PNL_HOLD = 'HOLD';            // 前綴後面接 HOLD＝還沒推過
function apvPnlCuPrefix_(f) { return f.type === 'unitpay' ? APV_PNL_UCU : APV_PNL_CU; }
/** 保留列的前綴；不是保留列回 '' */
function apvPnlHeldPrefix_(o) {
  if (!o || apvStr_(o.state) !== 'failed') return '';
  var code = apvStr_(o.last_code);
  return code.indexOf(APV_PNL_CU) === 0 ? APV_PNL_CU : code.indexOf(APV_PNL_UCU) === 0 ? APV_PNL_UCU : '';
}
function apvPnlHeld_(o) { return apvPnlHeldPrefix_(o) !== ''; }
function apvPnlStateOf_(o) { return !o || apvPnlHeld_(o) ? 'pending' : apvStr_(o.state); }
function apvPnlCodeOf_(o) {
  if (!apvPnlHeld_(o)) return o ? apvStr_(o.last_code) : '';
  var code = apvStr_(o.last_code).slice(apvPnlHeldPrefix_(o).length);
  return code === APV_PNL_HOLD ? '' : code;
}

/** 送出／再送個人代墊、單位請款時（寫單之前、鎖內）：帶歸屬單位 → 寫或更新保留列；改回自己單位 → 原本的保留列還原成一般待推 */
function apvPnlHold_(f) {
  var cost = apvCostUnitRaw_(f), cur = null;
  if (!stfSheet_(APV_SHEET_PNL)) return;
  apvPnlRows_().forEach(function (r) { if (apvStr_(r.o.form_id) === f.id) cur = r; });
  if (!cost) {
    if (cur && apvPnlHeld_(cur.o)) apvPutRow_(APV_SHEET_PNL, APV_PNL_HEADERS, cur.row, Object.assign({}, cur.o, { state: 'pending', store_id: '', tries: 0, last_code: '', next_at: 0, updated_at: apvNow_() }));
    return;
  }
  if (cur && apvPnlStateOf_(cur.o) !== 'pending') return;      // 已推完或真的失敗：不動（正常流程走不到，退回的單還沒結案）
  var b = apvBodyOf_(f);
  var o = { form_id: f.id, state: 'failed', store_id: APV_PNL_UNIT_STORE.hasOwnProperty(cost) ? APV_PNL_UNIT_STORE[cost] : '', month: apvStr_(f.type === 'unitpay' ? b.pay_date : b.spend_date).slice(0, 7),
    acc_id: APV_PNL_CATEGORY_ACC[b.category] || '', amount: f.amount, row_id: '', tries: 0, last_code: apvPnlCuPrefix_(f) + APV_PNL_HOLD, next_at: 0, updated_at: apvNow_() };
  if (cur) apvPutRow_(APV_SHEET_PNL, APV_PNL_HEADERS, cur.row, o);
  else apvAppendObj_(APV_SHEET_PNL, APV_PNL_HEADERS, o);
}

/** 明天（台北）06:00 的毫秒時間 */
function apvPnlTomorrow6_(ms) {
  var dayMs = 24 * 60 * 60 * 1000, tz = 8 * 60 * 60 * 1000;
  return Math.floor((ms + tz) / dayMs) * dayMs - tz + dayMs + 6 * 60 * 60 * 1000;
}

/** 台北當月往前 APV_PNL_MONTH_BACK 個月的月份字串（YYYY-MM）；早於它的支出月不推 */
function apvPnlCutoffMonth_(ms) {
  var t = apvTaipei_(ms);
  var idx = t.y * 12 + (Number(t.m) - 1) - APV_PNL_MONTH_BACK;
  var m = (idx % 12) + 1;
  return Math.floor(idx / 12) + '-' + (m < 10 ? '0' : '') + m;
}

/** 'YYYY-MM' 台北當月 1 日 00:00 的毫秒時間 */
function apvPnlMonthStart_(ym) { return Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1, 1) - 8 * 60 * 60 * 1000; }

/** 這張單該推的內容；不是 expense、單位或類別沒對照、日期或金額壞 → null。金額取「目前這一版」的 rev 金額（沒有就用單上金額） */
function apvPnlItemOf_(f, revAmount) {
  if (APV_PAY_TYPES.indexOf(f.type) === -1 || f.status !== 'done') return null;
  var cost = apvCostUnitOf_(f);   // 個人代墊、單位請款看歸屬單位（第 2b 節）；其他單種＝f.unit
  var store = APV_PNL_UNIT_STORE.hasOwnProperty(cost) ? APV_PNL_UNIT_STORE[cost] : '';
  var b = apvBodyOf_(f);
  var acc = f.type === 'travel' ? APV_TRAVEL_PNL_ACC : (APV_PNL_CATEGORY_ACC.hasOwnProperty(b.category) ? APV_PNL_CATEGORY_ACC[b.category] : '');
  var day = f.type === 'unitpay' ? b.pay_date : f.type === 'travel' ? b.date_from : b.spend_date;   // 單位請款沒有支出日，用希望付款日的月份（2026-11-18）；差旅單一張只推一列，月份＝出差起日的月份（spec 7.2）
  if (!store || !acc || typeof day !== 'string' || !apvDateOk_(day)) return null;
  var amount = revAmount !== undefined && revAmount !== null && revAmount !== '' ? Number(revAmount) : Number(f.amount);
  if (!isFinite(amount) || amount < 1 || amount > 1000000000 || Math.floor(amount) !== amount) return null;
  return { form_id: f.id, store_id: store, spend_month: day.slice(0, 7), acc_id: acc, amount: amount, desc: String(b.desc === undefined || b.desc === null ? '' : b.desc).slice(0, 60) };
}

/**
 * 找出該推的請款單：type=expense、status=done、單位在對照表內、apv_pnl 沒有 done／failed 列、next_at ≤ nowMs。
 * 回 [{form_id, store_id, spend_month, acc_id, amount, desc}]（最舊的先，最多 limit 筆）。沒建 apv_pnl 分頁（還沒跑 setupApprovals）→ []；鎖忙 → []（下一輪再來）。
 * 表單（單位請款、個人代墊）照舊不寫任何東西；例行款／手動款把這次送出的內容記在 apv_remit_extra.pnl_json.claim（不改 rev），
 * mark 回「確定沒寫進去」的碼或 done 才解開；解開前取消已匯款會被擋（2026-12-08 Codex BLOCKER 1）。
 */
function apvPnlClaim_(nowMs, limit) {
  if (!apvReady_()) return [];
  // 例行款、手動款要在同一把鎖裡「讀內容＋記下送出的內容」（apvExtraUnmark_ 在推送結果未明時擋取消已匯款；2026-12-08 Codex BLOCKER 1）
  var r = apvWithLock_(function () { return { ok: true, list: apvPnlClaimIn_(nowMs, limit) }; });
  return r.ok ? r.list : [];
}
function apvPnlClaimIn_(nowMs, limit) {
  var now = Number(nowMs) || apvNow_();
  var max = Math.min(Math.max(parseInt(limit, 10) || 20, 1), APV_PNL_CLAIM_MAX);
  var pr = apvPnlRows_();
  if (pr === null) return [];
  var pnl = {};
  pr.forEach(function (r) { pnl[apvStr_(r.o.form_id)] = r.o; });
  var revAmt = {};
  apvRows_(APV_SHEET_REVS, APV_REV_HEADERS).forEach(function (r) { revAmt[apvStr_(r.o.form_id) + '#' + Number(r.o.rev)] = r.o.amount; });
  var list = [], badMonth = [];
  var cutoff = apvPnlCutoffMonth_(now);
  var curMonth = apvMonth_(now);
  apvReadForms_().forEach(function (fr) {
    var f = fr.f;
    if (APV_PAY_TYPES.indexOf(f.type) === -1 || f.status !== 'done') return;
    var p = pnl[f.id];
    if (p && apvPnlStateOf_(p) !== 'pending') return;
    var item = apvPnlItemOf_(f, revAmt[f.id + '#' + f.rev]);
    if (!item) return;
    if (item.spend_month < cutoff) { badMonth.push(f.id); return; }       // 不送損益，直接 failed（走 failed 通知）
    if (item.spend_month > curMonth) return;                              // 單位請款付款日在未來月份：同下面例行款，到那個月才推（2027-01-02）
    if (p && (Number(p.next_at) || 0) > now) return;
    list.push({ at: Number(f.updated_at) || 0, item: item });
  });
  // 例行款、手動款（第 12 節）：已匯款那筆，同一張 apv_pnl、同一套欄位；付款日在未來月份的先不推（損益不收未來月份），到那個月才推
  // 12 個月上限以「標記已匯款那一刻」算（apvExtraMark_ 同一條線擋）：標得起來的就推得出去，不會因為隔天跨月變 BAD_MONTH
  apvReadExtra_().forEach(function (x) {
    var item = apvPnlExtraItemOf_(x.o);
    if (!item) return;
    var p = pnl[item.form_id];
    if (p && (apvStr_(p.state) === 'done' || apvStr_(p.state) === 'failed')) return;
    if (item.spend_month < apvPnlCutoffMonth_(x.o.paid_at || now)) { badMonth.push(item.form_id); return; }
    if (item.spend_month > curMonth) return;
    if (p && (Number(p.next_at) || 0) > now) return;
    list.push({ at: x.o.paid_at || 0, item: item, x: x });
  });
  badMonth.forEach(function (id) { apvPnlMarkIn_(id, { code: 'BAD_MONTH' }, now); });
  list.sort(function (a, b) { return a.at - b.at; });
  var out = list.slice(0, max);
  // 例行款、手動款：記下這次送出的內容（不改 rev）；mark 前內容不能變（取消已匯款會被擋），mark 時再核對一次
  out.forEach(function (e) {
    if (!e.x) return;
    var it = e.item;
    apvPutRow_(APV_SHEET_EXTRA, APV_EXTRA_HEADERS, e.x.row, Object.assign({}, e.x.o, { pnl_json: JSON.stringify({ claim: { at: now, store_id: it.store_id, month: it.spend_month, acc_id: it.acc_id, amount: it.amount } }) }));
  });
  return out.map(function (e) { return e.item; });
}

/** 例行款／手動款這筆「已送出、結果還沒確定」時的送出內容（apvPnlClaim_ 記的）；沒有回 null */
function apvExtraClaimOf_(o) {
  var j = apvParseJson_(o && o.pnl_json, null);
  return j && j.claim && typeof j.claim === 'object' ? j.claim : null;
}
/** 損益回這些碼＝確定沒寫進去（在損益寫入前就擋下），送出內容的鎖可以解開；其他（逾時、網路、INTERNAL…）結果未明，照樣鎖住 */
var APV_PNL_NOT_WRITTEN = { STORE_INACTIVE: 1, MONTH_FINALIZED: 1, BAD_INPUT: 1, BAD_MONTH: 1, AUTH: 1, BUSY: 1, LOCKED: 1 };

/**
 * 記錄一次推送結果（寫 apv_pnl，一單一列）。result：
 *  {ok:true, month, row_id}（含損益回 dup）→ done；{code:'STORE_INACTIVE'} → pending、明天 06:00 再試（不算失敗次數）；
 *  {code:'MONTH_FINALIZED'}（例行款／手動款房租水電四類：所屬月份損益已定稿，損益不寫、不改記當月）→ pending、tries+1、明天 06:00 再試（會計解除定稿後自動補進），stat 立刻列問題（finalized:true）；
 *  例行款／手動款成功時另把損益回的 skipped／human_amount／replaced 存進 apv_remit_extra.pnl_json（清單顯示「已入損益…取代…」「沿用」用）；
 *  {code:'BAD_INPUT'}（或 claim 自己標的 BAD_MONTH）→ failed（永久）；其他碼（AUTH／BAD_RESPONSE／NETWORK／TIMEOUT／INTERNAL／LOCKED／BUSY…）→ pending、tries+1、指數退避（30 分起、上限 6 小時）。
 * 已是 done／failed 的單不再改（回目前狀態）。第三參數 nowMs 只給測試。回 {ok:true, state, tries, last_code} 或 {ok:false, error}。
 */
function apvPnlMark_(formId, result, nowMs) {
  return apvWithLock_(function () { return apvPnlMarkIn_(formId, result, nowMs); });
}
/** apvPnlMark_ 本體（呼叫端要已拿到鎖：apvPnlMark_、apvPnlClaimIn_） */
function apvPnlMarkIn_(formId, result, nowMs) {
  var id = apvStr_(formId);
  var res = result && typeof result === 'object' ? result : {};
  return (function () {
    if (!apvReady_() || !stfSheet_(APV_SHEET_PNL)) return { ok: false, error: 'not_inited' };
    var fr = apvFindForm_(id);
    var item = null, xr = null;
    if (fr) {
      var ra;
      apvRows_(APV_SHEET_REVS, APV_REV_HEADERS).forEach(function (r) { if (apvStr_(r.o.form_id) === id && Number(r.o.rev) === fr.f.rev) ra = r.o.amount; });
      item = apvPnlItemOf_(fr.f, ra);
    } else {
      apvReadExtra_().forEach(function (x) { if (x.o.id === id) { xr = x; item = apvPnlExtraItemOf_(x.o); } });   // 例行款、手動款（第 12 節）
    }
    if (!item) return { ok: false, error: 'not_found' };
    var now = Number(nowMs) || apvNow_();
    var cur = null;
    (apvPnlRows_() || []).forEach(function (r) { if (apvStr_(r.o.form_id) === id) cur = r; });
    var o = cur ? cur.o : { form_id: id, state: 'pending', store_id: item.store_id, month: item.spend_month, acc_id: item.acc_id, amount: item.amount, row_id: '', tries: 0, last_code: '', next_at: 0, updated_at: 0 };
    if (cur && apvPnlStateOf_(o) !== 'pending') return { ok: true, state: apvStr_(o.state), tries: Number(o.tries) || 0, last_code: apvStr_(o.last_code) };
    o.store_id = item.store_id; o.acc_id = item.acc_id; o.amount = item.amount;
    if (!apvStr_(o.month)) o.month = item.spend_month;
    var tries = Number(o.tries) || 0;
    var sent = xr ? apvExtraClaimOf_(xr.o) : null;     // 例行款／手動款：claim 時送出的內容
    var changed = !!sent && (sent.store_id !== item.store_id || sent.month !== item.spend_month || sent.acc_id !== item.acc_id || Number(sent.amount) !== item.amount);
    if (res.ok === true && /^\d{4}-(0[1-9]|1[0-2])$/.test(String(res.month || '')) && changed) {
      // 送出後內容被改過（正常畫面擋得住，只有直接改分頁或舊資料會到這）：損益收到的是送出那版，不標 done、不重送（損益以單號去重，重送只會回舊列）→ failed 進問題清單，請人到損益手動改
      o.state = 'failed'; o.month = String(res.month); o.row_id = apvStr_(res.row_id).slice(0, 60); o.last_code = 'CHANGED'; o.next_at = 0;
      o.store_id = sent.store_id; o.acc_id = sent.acc_id; o.amount = Number(sent.amount);
      tries += 1;
      apvPutRow_(APV_SHEET_EXTRA, APV_EXTRA_HEADERS, xr.row, Object.assign({}, xr.o, { pnl_json: JSON.stringify({ kind: 'changed', month: String(res.month), sent_amount: Number(sent.amount) }) }));
    } else if (res.ok === true && /^\d{4}-(0[1-9]|1[0-2])$/.test(String(res.month || ''))) {
      o.state = 'done'; o.month = String(res.month); o.row_id = apvStr_(res.row_id).slice(0, 60); o.last_code = ''; o.next_at = 0;
      if (xr) apvPutRow_(APV_SHEET_EXTRA, APV_EXTRA_HEADERS, xr.row, Object.assign({}, xr.o, { pnl_json: JSON.stringify(apvPnlResultInfo_(res)) }));
    } else {
      var code = res.ok === true ? 'BAD_RESPONSE' : String(res.code === undefined || res.code === null ? '' : res.code).replace(/[^A-Za-z0-9_]/g, '').slice(0, 30);
      if (!code) code = 'INTERNAL';
      o.last_code = code;
      if (code === 'STORE_INACTIVE') {
        o.state = 'pending'; o.next_at = apvPnlTomorrow6_(now);
      } else if (code === 'MONTH_FINALIZED') {
        // 所屬月份損益已定稿（只有房租水電四類會回）：不算資料錯，請會計決定；明天 06:00 再試（解除定稿就自動補進）、立刻進問題清單
        tries += 1; o.tries = tries; o.state = 'pending'; o.next_at = apvPnlTomorrow6_(now);
      } else if (code === 'BAD_INPUT' || code === 'BAD_MONTH') {
        o.state = 'failed'; o.next_at = 0; tries += 1; o.tries = tries;
      } else {
        tries += 1; o.tries = tries; o.state = 'pending';
        o.next_at = now + Math.min(APV_PNL_BACKOFF_FIRST_MS * Math.pow(2, tries - 1), APV_PNL_BACKOFF_MAX_MS);
      }
      // 確定沒寫進損益 → 解開送出內容的鎖（會計可以取消已匯款、改金額）；結果未明的照樣鎖住
      if (sent && APV_PNL_NOT_WRITTEN[code] === 1) apvPutRow_(APV_SHEET_EXTRA, APV_EXTRA_HEADERS, xr.row, Object.assign({}, xr.o, { pnl_json: '' }));
    }
    o.tries = tries;
    o.updated_at = now;
    if (o.state === 'pending' && fr && apvCostUnitRaw_(fr.f)) { o.state = 'failed'; o.last_code = apvPnlCuPrefix_(fr.f) + apvStr_(o.last_code); }   // 還要再試的，續存成保留列
    if (cur) apvPutRow_(APV_SHEET_PNL, APV_PNL_HEADERS, cur.row, o);
    else apvAppendObj_(APV_SHEET_PNL, APV_PNL_HEADERS, o);
    return { ok: true, state: apvPnlStateOf_(o), tries: tries, last_code: apvPnlCodeOf_(o) };
  })();
}

/** 損益回的 skipped／human_amount／replaced → 清單要顯示的摘要（來源換成看得懂的名稱；不存列號） */
function apvPnlResultInfo_(res) {
  var rep = Array.isArray(res.replaced) ? res.replaced.slice(0, 5).map(function (r) {
    return { name: apvPnlSourceName_(r && r.source), amount: Number(r && r.amount) || 0 };
  }) : [];
  if (res.skipped === 'HUMAN') return { kind: 'human', month: String(res.month), human_amount: Number(res.human_amount) || 0 };
  return { kind: rep.length ? 'replaced' : 'ok', month: String(res.month), replaced: rep };
}
/** 損益明細來源 → 畫面名稱（同損益月表）：固定＝每月固定、連接器:現金帳＝現金帳、進貨＝貨單、POS */
function apvPnlSourceName_(src) {
  var s = apvStr_(src);
  if (s === '固定') return '每月固定';
  if (s === '上月結轉') return '上月結轉';
  if (/^連接器:/.test(s)) return s.slice(4).slice(0, 20) || '連接器';
  if (/進貨/.test(s)) return '貨單';
  if (/POS/.test(s)) return 'POS';
  return '系統帶入';
}
function apvMoneyText_(n) { return String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }

/**
 * 有問題的單給 mini 寫通知匣與 health：failed；pending 但 tries ≥ 6；pending 且結案（單的 updated_at）超過 7 天還沒推進去（含 STORE_INACTIVE 一直沒啟用、從沒被標過的）。
 * 回 {count, pending, problems:[{form_id, state, tries, last_code, aged}]（最多 20 筆）}；pending＝可推但還沒推完的單數（mini 沒設網址或金鑰時用來亮 health）。
 */
function apvPnlStat_(nowMs) {
  var now = Number(nowMs) || apvNow_();
  var pr = apvReady_() ? apvPnlRows_() : null;
  if (pr === null) return { count: 0, pending: 0, problems: [] };
  var pnl = {};
  pr.forEach(function (r) { pnl[apvStr_(r.o.form_id)] = r.o; });
  var out = [], pending = 0, noStore = 0;
  var curMonth = apvMonth_(now);
  apvReadForms_().forEach(function (fr) {
    var f = fr.f;
    if (APV_PAY_TYPES.indexOf(f.type) === -1 || f.status !== 'done') return;
    // 2026-12-14 外部審查 B3：差旅單結案但單位沒有損益表對照 → 推不進損益（apvPnlItemOf_ 回 null），不可靜默略過：
    //   全部算進 no_store；結案 30 天內的另列進 problems（mini 照既有機制寫通知匣一次、health 亮 apv_pnl_problem），過了 30 天只留匯出與匯款清單的註記。
    //   既有單種（個人代墊、單位請款、費用請款）沒對照照舊略過，不在這裡改（設計如此：「不在表內一律不推」）。
    if (apvTravelNoPnlStore_(f)) {
      noStore++;
      if (now - (Number(f.updated_at) || now) <= APV_TRAVEL_NOSTORE_ALERT_MS) out.push({ form_id: f.id, state: 'failed', tries: 0, last_code: 'NO_PNL_STORE', aged: false, no_store: true });
      return;
    }
    var p = pnl[f.id], st = apvPnlStateOf_(p);
    if (st === 'done') return;
    var item = apvPnlItemOf_(f, undefined);
    if (!item) return;
    var tries = p ? Number(p.tries) || 0 : 0;
    if (st === 'failed') { out.push({ form_id: f.id, state: 'failed', tries: tries, last_code: apvStr_(p.last_code), aged: false }); return; }
    if (item.spend_month > curMonth) return;   // 付款日在未來月份的還不該推，不算（同下面例行款）；已經失敗過的舊單照舊列在上面
    pending++;
    var aged = now - Math.max(Number(f.updated_at) || now, apvPnlMonthStart_(item.spend_month)) > APV_PNL_AGED_MS;
    if (tries >= APV_PNL_ALERT_TRIES || aged) out.push({ form_id: f.id, state: 'pending', tries: tries, last_code: apvPnlCodeOf_(p), aged: aged });
  });
  apvReadExtra_().forEach(function (x) {   // 例行款、手動款（第 12 節）；付款日在未來月份的還不該推，不算
    var item = apvPnlExtraItemOf_(x.o);
    if (!item || item.spend_month > curMonth) return;
    var p = pnl[item.form_id], st = p ? apvStr_(p.state) : 'pending';
    if (st === 'done') return;
    var tries = p ? Number(p.tries) || 0 : 0;
    if (st === 'failed') { out.push({ form_id: item.form_id, state: 'failed', tries: tries, last_code: apvStr_(p.last_code), aged: false }); return; }
    pending++;
    var aged = now - (x.o.paid_at || now) > APV_PNL_AGED_MS;
    if (p && apvStr_(p.last_code) === 'MONTH_FINALIZED') { out.push({ form_id: item.form_id, state: 'pending', tries: tries, last_code: 'MONTH_FINALIZED', aged: aged, finalized: true, month: item.spend_month }); return; }
    if (tries >= APV_PNL_ALERT_TRIES || aged) out.push({ form_id: item.form_id, state: 'pending', tries: tries, last_code: p ? apvStr_(p.last_code) : '', aged: aged });
  });
  var res = { count: out.length, pending: pending, problems: out.slice(0, 20) };
  if (noStore) res.no_store = noStore;     // 只有出現時才多這欄（沒有差旅無對照單時回傳形狀與以前逐字相同）
  return res;
}

/** 差旅單、而單位沒有損益表對照（APV_PNL_UNIT_STORE）→ 結案後推不進損益（B3：要看得到，不靜默） */
function apvTravelNoPnlStore_(f) {
  return !!f && f.type === 'travel' && !APV_PNL_UNIT_STORE.hasOwnProperty(f.unit);
}
var APV_TRAVEL_NOPNL_TEXT = '未入損益：這個單位沒有損益表對照，差旅款不會自動進損益，請會計手動入帳';

/** 損益 pnl/write 金鑰（module_secrets）給 mini Node 用；沒設回 {key:''}。⚠ 呼叫端不得印出或寫進 log */
function apvPnlSecret_() {
  var by = readModuleSecrets_();
  var v = by.pnl && by.pnl.write !== undefined && by.pnl.write !== null ? String(by.pnl.write).trim() : '';
  return { key: v };
}

// ============================================================
// 11. 匯款清單（2026-11-18 Eason，docs/remit/progress.md）
//   個人代墊、單位請款簽完（handling、承辦 fin）＝待出帳；單位會計在這裡「標記已匯款」＝結案 done（照舊推損益）。
//   廠商銀行帳戶、單位會計設定也在這裡。權限 platform.remit（財務部門預設、可個別加；不鎖碼）。
//   分頁第一次寫入才建（apvRemitEnsure_）；讀不到分頁＝空。
// ============================================================

var APV_SHEET_REMIT = 'apv_remit';
var APV_SHEET_VENDORS = 'apv_vendors';
var APV_SHEET_VENDOR_LOG = 'apv_vendor_log';
var APV_SHEET_ACCTS = 'apv_accountants';
var APV_REMIT_HEADERS = ['form_id', 'state', 'paid_date', 'by', 'at', 'bank_json', 'note', 'updated_at'];
var APV_VENDOR_HEADERS = ['id', 'name', 'bank_code', 'bank_name', 'branch', 'acct_name', 'acct_no', 'note', 'active', 'updated_at', 'updated_by'];
var APV_VENDOR_LOG_HEADERS = ['at', 'actor', 'vendor_id', 'action', 'before_json', 'after_json'];
var APV_ACCT_HEADERS = ['unit', 'emps', 'updated_at', 'updated_by'];
var APV_REMIT_PERM = 'platform.remit';
var APV_ACCT_MAX = 5;
var APV_VENDOR_MAX = 2000;

function apvRemitEnsure_(name, headers) {
  if (stfSheet_(name)) return;
  stfEnsureSheet_(SpreadsheetApp.getActive(), name, headers, []);
}

/** 進場：已初始化＋有 platform.remit（admin 的 * 也算） */
function apvRemitEnter_(token) {
  var c = apvEnter_(token);
  if (!c.ok) return c;
  if (!apvReady_()) return apvNotInited_();
  if (!hasPerm_(c.perms, APV_REMIT_PERM)) return apvForbidden_('沒有匯款清單的權限');
  return c;
}

/** 廠商名稱比對用的鍵：去前後空白、中間連續空白併一個、英文不分大小寫 */
function apvVendorKey_(name) { return apvStr_(name).replace(/\s+/g, ' ').toLowerCase(); }

function apvReadVendors_() {
  if (!stfSheet_(APV_SHEET_VENDORS)) return [];
  return apvRows_(APV_SHEET_VENDORS, APV_VENDOR_HEADERS).map(function (r) {
    var o = r.o;
    return { row: r.row, o: { id: apvStr_(o.id), name: apvStr_(o.name), bank_code: apvStr_(o.bank_code), bank_name: apvStr_(o.bank_name), branch: apvStr_(o.branch),
      acct_name: apvStr_(o.acct_name), acct_no: apvStr_(o.acct_no), note: apvStr_(o.note), active: apvStr_(o.active).toUpperCase() !== 'FALSE',
      updated_at: Number(o.updated_at) || 0, updated_by: apvStr_(o.updated_by) } };
  }).filter(function (r) { return r.o.id !== ''; });
}
/** 廠商名稱鍵 → 啟用中的廠商（同鍵只會有一筆，存檔時擋） */
function apvVendorIndex_(vendors) {
  var m = {};
  vendors.forEach(function (v) { if (v.o.active) m[apvVendorKey_(v.o.name)] = v.o; });
  return m;
}
/** 廠商帳戶欄位原樣（含空的）：只給異動紀錄用 */
function apvBankFields_(v) {
  return { vendor_id: v.id, bank_code: v.bank_code, bank_name: v.bank_name, branch: v.branch, acct_name: v.acct_name, acct_no: v.acct_no, note: v.note };
}
/**
 * 帶進匯款清單／標記匯款快照的帳戶。2026-12-08 起廠商可以只有名稱、帳戶之後再補：
 * 沒有帳號＝還沒設定帳戶，回 null（畫面顯示「還沒設定帳戶」、不能標記已匯款，跟找不到廠商同一個處理）。
 */
function apvBankView_(v) {
  return v && v.acct_no ? apvBankFields_(v) : null;
}

function apvReadRemit_() {
  var m = {};
  if (!stfSheet_(APV_SHEET_REMIT)) return m;
  apvRows_(APV_SHEET_REMIT, APV_REMIT_HEADERS).forEach(function (r) {
    var id = apvStr_(r.o.form_id);
    if (id) m[id] = { row: r.row, o: { form_id: id, state: apvStr_(r.o.state), paid_date: apvStr_(r.o.paid_date), by: apvStr_(r.o.by), at: Number(r.o.at) || 0,
      bank_json: apvStr_(r.o.bank_json), note: apvStr_(r.o.note), updated_at: Number(r.o.updated_at) || 0 } };
  });
  return m;
}

/** 單位 → {row, emps:[DZY…], updated_at, updated_by} */
function apvReadAccts_() {
  var m = {};
  if (!stfSheet_(APV_SHEET_ACCTS)) return m;
  apvRows_(APV_SHEET_ACCTS, APV_ACCT_HEADERS).forEach(function (r) {
    var u = apvStr_(r.o.unit);
    if (!u) return;
    m[u] = { row: r.row, emps: apvStr_(r.o.emps).split(',').map(function (x) { return x.trim().toUpperCase(); }).filter(Boolean),
      updated_at: Number(r.o.updated_at) || 0, updated_by: apvStr_(r.o.updated_by) };
  });
  return m;
}
/** 能當會計的人：已開通、主要或兼任財務部 */
function apvAcctCandidates_(c) {
  return c.people.filter(function (p) { return apvIsHandler_(p, 'fin'); });
}
/** 單位會計現在有效的名單（離職、停用、調出財務部的自動不算） */
function apvAcctLive_(c, emps) {
  return (emps || []).filter(function (e) { return apvIsHandler_(c.byEmp[e], 'fin'); });
}

function apvTodayYmd_(ms) { var t = apvTaipei_(ms); return t.y + '-' + t.m + '-' + t.d; }

function apvCmp_(x, y) { return x === y ? 0 : (x < y ? -1 : 1); }

/** 匯款日最多可選到今天起第幾天（含當天）：會計在網銀預約匯款，可以記未來日期（2027-01-02 主管）。薪資（RemitSalary.gs）不適用，仍不能選未來。前端同規則：modules/remit/lib.js */
var APV_PAID_AHEAD_DAYS = 90;
var APV_PAID_TOO_FAR_TEXT = '匯款日最多只能選 ' + APV_PAID_AHEAD_DAYS + ' 天內';
function apvPaidTooFar_(pd, now) { return apvCmp_(pd, apvTodayYmd_(now + APV_PAID_AHEAD_DAYS * 86400000)) > 0; }

/** 匯款清單一列（給畫面與匯出）。bankIdx＝廠商索引；rm＝apv_remit 那筆（沒有就 null） */
function apvRemitRow_(c, f, rm, bankIdx, accts, pnlById) {
  var b = apvBodyOf_(f);
  var paid = f.status === 'done';
  var date = f.type === 'unitpay' ? apvStr_(b.pay_date) : f.type === 'travel' ? apvStr_(b.date_from) : apvStr_(b.spend_date);
  var cost = apvCostUnitOf_(f);   // 哪個單位的會計處理、列在哪個單位底下：看歸屬單位（第 2b 節）；其他單種＝f.unit
  var acc = apvAcctLive_(c, accts[cost] ? accts[cost].emps : []);
  var bank = null;
  if (f.type === 'unitpay') {
    if (paid && rm && rm.o.state === 'paid') bank = rm.o.bank_json ? apvParseJson_(rm.o.bank_json, null) : null;   // 已匯款＝只看標記當時的快照；沒帳號就標記的，之後廠商補了帳號也不回頭顯示（2026-12-09）
    else bank = apvBankView_(bankIdx[apvVendorKey_(b.vendor_name)] || null);
  }
  var today = apvTodayYmd_(c.now);
  var row = {
    id: f.id, rev: f.rev, type: f.type, type_name: APV_TYPE_NAME[f.type], unit: cost, unit_name: apvUnitName_(c, cost),
    sender: { emp: f.sender, name: apvName_(c, f.sender) },
    date: date, date_label: f.type === 'unitpay' ? '希望付款日' : f.type === 'travel' ? '出差日' : '支出日',
    payee: f.type === 'unitpay' ? apvStr_(b.vendor_name) : apvName_(c, f.sender) + '（' + f.sender + '）',
    vendor_name: f.type === 'unitpay' ? apvStr_(b.vendor_name) : '',
    desc: apvStr_(b.desc), category: f.type === 'travel' ? APV_TYPE_NAME.travel : (apvCatNoteOf_(f.type, b) || APV_CATEGORY_NAME[b.category] || apvStr_(b.category)), amount: Number(f.amount) || 0,
    state: paid ? 'paid' : 'pending',
    bank: bank, self_pay: f.type === 'advance' || f.type === 'travel',
    overdue: !paid && f.type === 'unitpay' && date !== '' && apvCmp_(date, today) < 0,
    accountants: acc.map(function (e) { return { emp: e, name: apvName_(c, e) }; }),
    mine: !!c.me && acc.indexOf(c.me.emp) !== -1,
    own: !!c.me && f.sender === c.me.emp
  };
  if (f.type === 'unitpay' && b.spend_date) row.spend_date = apvStr_(b.spend_date);   // 費用日期；date 仍是希望付款日
  if (cost !== f.unit) {
    row.sender_unit = apvCostUnitView_(c, f.unit);   // 送件人單位（只有費用算別的單位時才有這欄）
    row.cost_brand_name = apvCostUnitView_(c, cost).brand_name;
    if (!APV_PNL_UNIT_STORE.hasOwnProperty(cost)) { row.pnl_state = 'no_store'; row.pnl_text = f.type === 'unitpay' ? APV_COST_NOPNL_TEXT_UNITPAY : APV_COST_NOPNL_TEXT; }
  }
  if (f.type === 'travel') row.travel = apvTravelPartsOf_(b);   // 四小計（spec 7.1）：開車騎車、大眾運輸、停車、餐費
  if (apvTravelNoPnlStore_(f)) { row.pnl_state = 'no_store'; row.pnl_text = APV_TRAVEL_NOPNL_TEXT; }   // B3：差旅單單位沒有損益對照，清單與匯出看得到
  if (paid) {
    row.paid = rm && rm.o.state === 'paid' ? { date: rm.o.paid_date, by: rm.o.by, by_name: apvName_(c, rm.o.by), at: rm.o.at, note: rm.o.note } : { date: '', by: '', by_name: '', at: f.updated_at, note: '' };
    // 付款日在未來月份、還沒推也沒失敗的單：寫明到那個月才記（不是失敗）
    var item = apvPnlItemOf_(f, undefined);
    if (item && item.spend_month > apvMonth_(c.now) && apvPnlStateOf_(pnlById[f.id]) === 'pending') {
      row.pnl_state = 'wait';
      row.pnl_text = '到 ' + Number(item.spend_month.slice(0, 4)) + ' 年 ' + Number(item.spend_month.slice(5, 7)) + ' 月才記入損益';
    }
  }
  return row;
}

/** 所有在匯款清單上的單（待出帳＋已匯款）：個人代墊／單位請款、status handling 或 done */
function apvRemitForms_() {
  return apvReadForms_().filter(function (fr) {
    return APV_REMIT_TYPES.indexOf(fr.f.type) !== -1 && (fr.f.status === 'handling' || fr.f.status === 'done');
  });
}

function apvRemitSummaryOf_(rows) {
  var s = { pending: 0, pending_total: 0, overdue: 0, mine: 0, unassigned: 0 };
  rows.forEach(function (r) {
    if (r.state !== 'pending') return;
    s.pending++; s.pending_total += r.amount || 0;
    if (r.need_amount) s.need_amount = (s.need_amount || 0) + 1;
    if (r.overdue) s.overdue++;
    if (r.mine) s.mine++;
    if (!r.accountants.length) s.unassigned++;
  });
  return s;
}

function apvRemitAllRows_(c) {
  var rm = apvReadRemit_(), idx = apvVendorIndex_(apvReadVendors_()), accts = apvReadAccts_(), pnlById = apvPnlById_();
  return apvRemitForms_().map(function (fr) { return apvRemitRow_(c, fr.f, rm[fr.f.id] || null, idx, accts, pnlById); })
    .concat(apvExtraAllRows_(c, accts));   // 例行款、手動款（第 12 節；沒建分頁＝沒有）
}

/** 已匯款那列算哪個月：匯款日的月份（舊資料沒有匯款日就用結案時間） */
function apvRemitPaidMonth_(r) {
  if (!r.paid) return '';
  return r.paid.date ? r.paid.date.slice(0, 7) : apvMonth_(r.paid.at || 0);
}

/** action apvRemitList {state:'pending'|'paid'|'all', month:'YYYY-MM'}：待出帳一律全列；已匯款依匯款日的月份 */
function handleApvRemitList_(token, payload) {
  var c = apvRemitEnter_(token);
  if (!c.ok) return c;
  payload = payload || {};
  var state = apvStr_(payload.state) || 'pending';
  if (['pending', 'paid', 'all'].indexOf(state) === -1) return apvFail_('bad_request', 'state 要是 pending、paid 或 all');
  var month = apvStr_(payload.month) || apvMonth_(c.now);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return apvFail_('bad_request', 'month 格式要是 YYYY-MM');
  var all = apvRemitAllRows_(c);
  var inMonth = function (r) { return r.state === 'paid' && apvRemitPaidMonth_(r) === month; };
  var rows = all.filter(function (r) {
    if (state === 'pending') return r.state === 'pending';
    if (state === 'paid') return inMonth(r);
    return r.state === 'pending' || inMonth(r);
  });
  rows.sort(function (a, b) {
    if (a.state !== b.state) return a.state === 'pending' ? -1 : 1;
    if (a.state === 'pending') return apvCmp_(a.date, b.date) || apvCmp_(a.id, b.id);
    return apvCmp_(b.paid.date || '', a.paid.date || '') || apvCmp_(b.id, a.id);
  });
  var paidRows = all.filter(inMonth);
  var sum = apvRemitSummaryOf_(all);
  sum.paid = paidRows.length;
  sum.paid_total = paidRows.reduce(function (t, r) { return t + r.amount; }, 0);
  var mg = apvRemitManage_(c, apvReadAccts_());
  return { ok: true, data: { month: month, state: state, rows: rows.slice(0, 500), summary: sum, today: apvTodayYmd_(c.now),
    can_add: mg.all || Object.keys(mg.units).length > 0 } };
}

/** action apvRemitSummary：首頁提醒用（只回數字） */
function handleApvRemitSummary_(token) {
  var c = apvRemitEnter_(token);
  if (!c.ok) return c;
  return { ok: true, data: apvRemitSummaryOf_(apvRemitAllRows_(c)) };
}

/** 改匯款狀態的共同開頭：權限、找單、種類、rev */
function apvRemitOpen_(token, payload) {
  var c = apvRemitEnter_(token);
  if (!c.ok) return c;
  payload = payload || {};
  var fr = apvFindForm_(apvStr_(payload.id));
  if (!fr || APV_REMIT_TYPES.indexOf(fr.f.type) === -1 || (fr.f.status !== 'handling' && fr.f.status !== 'done')) return apvFail_('not_found', '匯款清單上找不到這張單');
  if (payload.rev !== fr.f.rev) return apvFail_('conflict', '這張單剛被別人處理過，請重新整理');
  return { ok: true, c: c, fr: fr, f: fr.f };
}

function apvRemitUpsert_(rm, o) {
  apvRemitEnsure_(APV_SHEET_REMIT, APV_REMIT_HEADERS);
  if (rm) apvPutRow_(APV_SHEET_REMIT, APV_REMIT_HEADERS, rm.row, o);
  else apvAppendObj_(APV_SHEET_REMIT, APV_REMIT_HEADERS, o);
}

/** action apvRemitMark {id, rev, paid_date, note?}：標記已匯款＝結案（done、寫 handle 事件，照舊推損益） */
function handleApvRemitMark_(token, payload) {
  if (payload && typeof payload.id === 'string' && apvReady_() && apvExtraIdOf_(apvStr_(payload.id))) return apvExtraMark_(token, payload);   // 例行款／手動款（第 12 節）
  var o = apvRemitOpen_(token, payload);
  if (!o.ok) return o;
  var c = o.c, fr = o.fr, f = o.f;
  if (f.status !== 'handling') return apvFail_('conflict', '這張單已經標記匯款了');
  var pd = apvStr_(payload.paid_date);
  if (!apvDateOk_(pd)) return apvFail_('bad_request', '請填匯款日');
  if (apvPaidTooFar_(pd, c.now)) return apvFail_('bad_request', APV_PAID_TOO_FAR_TEXT);
  var note = apvStr_(payload.note);
  if (note.length > APV_NOTE_MAX) return apvFail_('bad_request', '備註最多 200 字');
  var bank = null;
  if (f.type === 'unitpay') {
    var v = apvVendorIndex_(apvReadVendors_())[apvVendorKey_(apvBodyOf_(f).vendor_name)];
    bank = apvBankView_(v || null);   // 找不到廠商、或廠商還沒填帳號＝沒有帳戶快照（bank_json 留空）；2026-12-09 主管：沒有帳號也要能標記已匯款
  }
  var rm = apvReadRemit_()[f.id] || null;
  f.status = 'done';
  f.step = null;
  f.step_at = c.now;
  f.updated_at = c.now;
  apvSaveForm_(fr);
  apvAddEvent_(f, c.actor, 'handle', ('已匯款 ' + pd + (note ? '：' + note : '')).slice(0, APV_NOTE_MAX), apvCurrentSha_(f), c.now);
  apvRemitUpsert_(rm, { form_id: f.id, state: 'paid', paid_date: pd, by: c.actor, at: c.now, bank_json: bank ? JSON.stringify(bank) : '', note: note, updated_at: c.now });
  return { ok: true, data: { status: 'done', paid_date: pd } };
}

/** action apvRemitUnmark {id, rev, reason}：標錯取消 → 回到待出帳（已推的損益不撤、之後也不重推） */
function handleApvRemitUnmark_(token, payload) {
  if (payload && typeof payload.id === 'string' && apvReady_() && apvExtraIdOf_(apvStr_(payload.id))) return apvExtraUnmark_(token, payload);
  var o = apvRemitOpen_(token, payload);
  if (!o.ok) return o;
  var c = o.c, fr = o.fr, f = o.f;
  if (f.status !== 'done') return apvFail_('conflict', '這張單還沒標記匯款');
  var reason = apvText_(payload.reason, 1, APV_NOTE_MAX);
  if (reason === null) return apvFail_('bad_request', '取消要寫原因');
  var rm = apvReadRemit_()[f.id] || null;
  f.status = 'handling';
  f.step = null;
  f.step_at = c.now;
  f.updated_at = c.now;
  apvSaveForm_(fr);
  apvAddEvent_(f, c.actor, 'unpaid', reason, apvCurrentSha_(f), c.now);
  apvRemitUpsert_(rm, { form_id: f.id, state: 'unpaid', paid_date: '', by: c.actor, at: c.now, bank_json: '', note: reason, updated_at: c.now });
  return { ok: true, data: { status: 'handling' } };
}

// ---- 廠商帳戶 ----

function apvVendorFull_(c, v, logs) {
  return { id: v.id, name: v.name, bank_code: v.bank_code, bank_name: v.bank_name, branch: v.branch, acct_name: v.acct_name, acct_no: v.acct_no, note: v.note,
    active: v.active, updated_at: v.updated_at, updated_by: v.updated_by, updated_by_name: v.updated_by ? apvName_(c, v.updated_by) : '', log: logs || [] };
}

/** action apvVendorList：廠商帳戶全部（含停用）＋每家最近 5 筆異動 */
function handleApvVendorList_(token) {
  var c = apvRemitEnter_(token);
  if (!c.ok) return c;
  var logs = {};
  if (stfSheet_(APV_SHEET_VENDOR_LOG)) {
    apvRows_(APV_SHEET_VENDOR_LOG, APV_VENDOR_LOG_HEADERS).forEach(function (r) {
      var id = apvStr_(r.o.vendor_id);
      if (!id) return;
      (logs[id] = logs[id] || []).push({ at: Number(r.o.at) || 0, actor: apvStr_(r.o.actor), actor_name: apvName_(c, apvStr_(r.o.actor)), action: apvStr_(r.o.action) });
    });
  }
  var list = apvReadVendors_().map(function (v) { return apvVendorFull_(c, v.o, (logs[v.o.id] || []).slice(-5).reverse()); });
  list.sort(function (a, b) { return a.active === b.active ? apvCmp_(a.name, b.name) : (a.active ? -1 : 1); });
  return { ok: true, data: { vendors: list } };
}

/** action apvVendorNames：送單頁的廠商名稱建議（只回啟用中的名稱，不含帳戶）。已開通同仁都能叫 */
function handleApvVendorNames_(token) {
  var c = apvEnter_(token);
  if (!c.ok) return c;
  if (!(c.me && c.me.opened) && !hasPerm_(c.perms, APV_REMIT_PERM)) return apvForbidden_();
  var names = apvReadVendors_().filter(function (v) { return v.o.active; }).map(function (v) { return v.o.name; });
  names.sort();
  return { ok: true, data: { names: names } };
}

function apvVendorClean_(p) {
  var bad = function (f) { return apvFail_('bad_request', f); };
  var name = apvText_(p.name, 1, 60); if (name === null) return bad('廠商名稱要 1～60 字');
  name = name.replace(/\s+/g, ' ');
  // 2026-12-08：銀行代碼、銀行名稱、戶名、帳號都改選填（先建廠商名稱、帳戶之後補）；有填才檢查格式
  var code = apvStr_(p.bank_code); if (code !== '' && !/^\d{3}$/.test(code)) return bad('銀行代碼要是 3 位數字（沒有就留空）');
  var bname = p.bank_name === undefined || p.bank_name === null ? '' : apvText_(p.bank_name, 0, 30); if (bname === null) return bad('銀行名稱最多 30 字');
  var branch = p.branch === undefined || p.branch === null ? '' : apvText_(p.branch, 0, 30); if (branch === null) return bad('分行最多 30 字');
  var an = p.acct_name === undefined || p.acct_name === null ? '' : apvText_(p.acct_name, 0, 60); if (an === null) return bad('戶名最多 60 字');
  var no = apvStr_(p.acct_no).replace(/\s+/g, '');
  var digits = no.replace(/-/g, '');
  if (no !== '' && (!/^[0-9-]+$/.test(no) || digits.length < 6 || digits.length > 16 || /^-|-$|--/.test(no))) return bad('帳號只能是 6～16 位數字（可用 - 分段）');
  var note = p.note === undefined || p.note === null ? '' : apvText_(p.note, 0, 100); if (note === null) return bad('備註最多 100 字');
  return { ok: true, v: { name: name, bank_code: code, bank_name: bname, branch: branch, acct_name: an, acct_no: no, note: note } };
}

/** action apvVendorSave {id?, name, bank_code, bank_name, branch, acct_name, acct_no, note, expected_updated_at?}：新增或修改（同名擋、改要帶 expected_updated_at） */
function handleApvVendorSave_(token, payload) {
  var c = apvRemitEnter_(token);
  if (!c.ok) return c;
  payload = payload || {};
  var cl = apvVendorClean_(payload);
  if (!cl.ok) return cl;
  var vs = apvReadVendors_();
  var id = apvStr_(payload.id);
  var cur = null;
  if (id) { vs.forEach(function (v) { if (v.o.id === id) cur = v; }); if (!cur) return apvFail_('not_found', '找不到這家廠商'); }
  var key = apvVendorKey_(cl.v.name);
  for (var i = 0; i < vs.length; i++) {
    if (vs[i].o.id !== id && apvVendorKey_(vs[i].o.name) === key) return apvFail_('dup', '已經有同名的廠商「' + vs[i].o.name + '」' + (vs[i].o.active ? '' : '（已停用，可以到廠商帳戶重新啟用）'));
  }
  if (cur && payload.expected_updated_at !== cur.o.updated_at) return apvFail_('conflict', '這家廠商剛被別人改過，請重新整理');
  if (!cur && vs.length >= APV_VENDOR_MAX) return apvFail_('bad_request', '廠商已達上限 ' + APV_VENDOR_MAX + ' 家');
  apvRemitEnsure_(APV_SHEET_VENDORS, APV_VENDOR_HEADERS);
  apvRemitEnsure_(APV_SHEET_VENDOR_LOG, APV_VENDOR_LOG_HEADERS);
  var before = cur ? cur.o.name + '｜' + JSON.stringify(apvBankFields_(cur.o)) : '';
  var o = Object.assign({}, cur ? cur.o : {}, cl.v, { updated_at: c.now, updated_by: c.actor });
  if (!cur) {
    var maxN = 0;
    vs.forEach(function (v) { var n = parseInt(v.o.id.slice(1), 10); if (n > maxN) maxN = n; });
    var s = String(maxN + 1);
    while (s.length < 4) s = '0' + s;
    o.id = 'V' + s;
    o.active = 'TRUE';
    apvAppendObj_(APV_SHEET_VENDORS, APV_VENDOR_HEADERS, o);
  } else {
    o.active = cur.o.active ? 'TRUE' : 'FALSE';
    apvPutRow_(APV_SHEET_VENDORS, APV_VENDOR_HEADERS, cur.row, o);
  }
  apvAppendObj_(APV_SHEET_VENDOR_LOG, APV_VENDOR_LOG_HEADERS, { at: c.now, actor: c.actor, vendor_id: o.id, action: cur ? 'edit' : 'add',
    before_json: before, after_json: o.name + '｜' + JSON.stringify(apvBankFields_(o)) });
  return { ok: true, data: { id: o.id, updated_at: c.now } };
}

/** action apvVendorToggle {id, active, expected_updated_at}：停用／重新啟用（停用的廠商不會帶進清單） */
function handleApvVendorToggle_(token, payload) {
  var c = apvRemitEnter_(token);
  if (!c.ok) return c;
  payload = payload || {};
  if (typeof payload.active !== 'boolean') return apvFail_('bad_request', 'active 要是 true 或 false');
  var cur = null;
  apvReadVendors_().forEach(function (v) { if (v.o.id === apvStr_(payload.id)) cur = v; });
  if (!cur) return apvFail_('not_found', '找不到這家廠商');
  if (payload.expected_updated_at !== cur.o.updated_at) return apvFail_('conflict', '這家廠商剛被別人改過，請重新整理');
  if (cur.o.active === payload.active) return { ok: true, data: { id: cur.o.id, updated_at: cur.o.updated_at } };
  apvRemitEnsure_(APV_SHEET_VENDOR_LOG, APV_VENDOR_LOG_HEADERS);
  var o = Object.assign({}, cur.o, { active: payload.active ? 'TRUE' : 'FALSE', updated_at: c.now, updated_by: c.actor });
  apvPutRow_(APV_SHEET_VENDORS, APV_VENDOR_HEADERS, cur.row, o);
  apvAppendObj_(APV_SHEET_VENDOR_LOG, APV_VENDOR_LOG_HEADERS, { at: c.now, actor: c.actor, vendor_id: o.id, action: payload.active ? 'enable' : 'disable', before_json: '', after_json: '' });
  return { ok: true, data: { id: o.id, updated_at: c.now } };
}

// ---- 單位會計 ----

function apvAcctCanEdit_(c) { return c.isAdmin || (!!c.me && apvIsFinHead_(c.me)); }

/** action apvAcctGet：每個啟用單位的會計＋可選的人（財務部同仁）＋能不能改（admin、財務部主管） */
function handleApvAcctGet_(token) {
  var c = apvRemitEnter_(token);
  if (!c.ok) return c;
  var accts = apvReadAccts_();
  var units = (c.org.list.unit || []).filter(function (u) { return u.active; }).map(function (u) {
    var a = accts[u.code];
    var emps = a ? a.emps : [];
    return { unit: u.code, unit_name: u.name, brand_name: c.org.brand[u.parent] ? c.org.brand[u.parent].name : '',
      accountants: emps.map(function (e) { return { emp: e, name: apvName_(c, e), live: apvIsHandler_(c.byEmp[e], 'fin') }; }),
      updated_at: a ? a.updated_at : 0, updated_by_name: a && a.updated_by ? apvName_(c, a.updated_by) : '' };
  });
  var cands = apvAcctCandidates_(c).map(function (p) { return { emp: p.emp, name: p.name }; });
  return { ok: true, data: { units: units, candidates: cands, can_edit: apvAcctCanEdit_(c) } };
}

/**
 * action payrollNoMasterAlerts（2026-12-25，薪酬計算首頁提醒）：有打卡、薪資主檔沒有這個人（payroll_diff 的 nomaster）的新人，
 * 依「同仁自己的所屬單位」分組，只回給負責那個單位的人：
 *   - 單位有至少一位有效的單位會計（apvAcctLive_；離職、停用、調出財務部的不算）→ 只有這幾位看得到，no_acct:false；
 *   - 單位沒有有效單位會計 → 只有能設定單位會計的人（apvAcctCanEdit_＝系統管理者 admin 或財務部主管，兩者都在這個退路內）看得到，no_acct:true；
 *   其他人（別單位的會計、一般同仁）一律回空。不放寬成所有人／所有會計。
 * 單位的對照直接用同仁名單的所屬單位，與單位會計設定（apv_accountants.unit）同一套代碼，不另建對照表。
 * 所屬單位空白、不在組織裡、對不到同仁名單的新人歸「單位不明」（unit:''、unknown_unit:true），只給 apvAcctCanEdit_（系統管理者或財務部主管）。
 * names 只放姓名（沒有姓名的放「姓名未填」，仍計入 count），最多 10 筆，永遠不放員工編號或打卡帳號代碼。
 * 回 {items:[{unit, unit_name, count, names[], no_acct, unknown_unit}]}；只有單位名稱與姓名，沒有任何薪資金額、電話等個資。純讀取。
 */
function handlePayrollNoMasterAlerts_(token) {
  var c = apvEnter_(token);
  if (!c.ok) return c;
  if (!clkSheetsReady_()) return { ok: true, data: { items: [] } };
  var staff = clkStaffIndex_(), accts = apvReadAccts_();
  var canEdit = apvAcctCanEdit_(c);
  var byUnit = {}, order = [], seenEmp = {}, unknown = [];
  clkStores_().forEach(function (st) {
    (clkSyncState_(st.store_code).payroll_diff || []).forEach(function (p) {
      if (!p || p.kind !== 'nomaster' || !p.emp_no || seenEmp[p.emp_no]) return;
      seenEmp[p.emp_no] = true;
      var s = staff[p.emp_no];
      var unit = s ? clkStaffUnit_(s) : '';
      var name = (s ? clkStaffName_(s) : '') || stfStr_(p.roster_name) || '姓名未填';   // names 永遠不放員工編號或任何代碼（獨立審查 B2）；沒姓名的照樣計入 count
      // 所屬單位空白、對不到 org、對不到同仁名單：歸「單位不明」，不讓這位新人沒人看到（只給 apvAcctCanEdit_，見下）
      if (!unit || !c.org.unit[unit]) { unknown.push(name); return; }
      if (!byUnit[unit]) { byUnit[unit] = []; order.push(unit); }
      byUnit[unit].push(name);
    });
  });
  var items = [];
  order.forEach(function (unit) {
    var live = apvAcctLive_(c, accts[unit] ? accts[unit].emps : []);
    var noAcct = live.length === 0;
    var mine = noAcct ? canEdit : (!!c.me && live.indexOf(c.me.emp) !== -1);
    if (!mine) return;
    items.push({ unit: unit, unit_name: apvUnitName_(c, unit), count: byUnit[unit].length, names: byUnit[unit].slice(0, 10), no_acct: noAcct, unknown_unit: false });
  });
  // 單位不明：只有能設定單位會計的人（系統管理者、財務部主管）看得到；任何單位會計、店長、人資都不會看到
  if (unknown.length && canEdit) items.push({ unit: '', unit_name: '', count: unknown.length, names: unknown.slice(0, 10), no_acct: false, unknown_unit: true });
  return { ok: true, data: { items: items } };
}

/** action apvAcctSave {unit, emps:[DZY…], expected_updated_at}：admin 或財務部主管；只能選財務部同仁、最多 5 位 */
function handleApvAcctSave_(token, payload) {
  var c = apvRemitEnter_(token);
  if (!c.ok) return c;
  if (!apvAcctCanEdit_(c)) return apvForbidden_('只有財務部主管或系統管理者可以設定單位會計');
  payload = payload || {};
  var unit = apvStr_(payload.unit);
  if (!c.org.unit[unit] || !c.org.unit[unit].active) return apvFail_('bad_request', '單位不存在或已停用');
  if (!Array.isArray(payload.emps) || payload.emps.length > APV_ACCT_MAX) return apvFail_('bad_request', '會計最多 ' + APV_ACCT_MAX + ' 位');
  var emps = [];
  for (var i = 0; i < payload.emps.length; i++) {
    var e = apvStr_(payload.emps[i]).toUpperCase();
    if (!apvIsHandler_(c.byEmp[e], 'fin')) return apvFail_('bad_request', '單位會計要選已開通的財務部同仁（' + e + '）');
    if (emps.indexOf(e) === -1) emps.push(e);
  }
  var cur = apvReadAccts_()[unit] || null;
  if ((cur ? cur.updated_at : 0) !== payload.expected_updated_at) return apvFail_('conflict', '這個單位的會計剛被別人改過，請重新整理');
  apvRemitEnsure_(APV_SHEET_ACCTS, APV_ACCT_HEADERS);
  var o = { unit: unit, emps: emps.join(','), updated_at: c.now, updated_by: c.actor };
  if (cur) apvPutRow_(APV_SHEET_ACCTS, APV_ACCT_HEADERS, cur.row, o);
  else apvAppendObj_(APV_SHEET_ACCTS, APV_ACCT_HEADERS, o);
  return { ok: true, data: { unit: unit, emps: emps, updated_at: c.now } };
}

// ============================================================
// 12. 例行款＋手動新增匯款（2026-12-08，docs/remit/progress.md「例行款＋手動新增匯款」）
//   例行款設定 apv_recur；每月那筆與手動款 apv_remit_extra（不進 apv_forms，別的下游不會誤讀）；異動紀錄 apv_remit_extra_log。
//   每月那筆「讀的時候算、寫的時候落地」：讀取（匯款清單、首頁摘要）只在記憶體算出當月應有的虛擬列（不寫、不上鎖）；
//   任何寫入在全域鎖內先把該例行款到當月為止的月份落地（唯一鍵＝例行款編號＋月份），再做動作。
//   單號落地時給 APV-YYMMDD-NNN（與表單共用流水號；損益收單只收這個格式）。標記已匯款後走 apv_pnl 同一條路推損益。
//   權限：看、標記已匯款＝platform.remit；新增／修改／停用／跳過／刪除／填金額＝admin、財務部主管（任何單位）或該單位的單位會計。
// ============================================================

var APV_SHEET_RECUR = 'apv_recur';
var APV_SHEET_EXTRA = 'apv_remit_extra';
var APV_SHEET_EXTRA_LOG = 'apv_remit_extra_log';
var APV_RECUR_HEADERS = ['id', 'unit', 'vendor_id', 'payee', 'category', 'amount_mode', 'amount', 'pay_day', 'start_month', 'end_month', 'desc',
  'active', 'from_month', 'created_at', 'created_by', 'updated_at', 'updated_by', 'rev'];
var APV_EXTRA_HEADERS = ['id', 'kind', 'recur_id', 'month', 'unit', 'vendor_id', 'payee', 'category', 'amount', 'pay_date', 'desc', 'state',
  'paid_date', 'paid_by', 'paid_at', 'bank_json', 'note', 'created_at', 'created_by', 'updated_at', 'updated_by', 'rev', 'pnl_json'];
var APV_EXTRA_LOG_HEADERS = ['at', 'actor', 'target', 'action', 'before_json', 'after_json', 'note'];
var APV_EXTRA_KIND_NAME = { recur: '例行款', manual: '手動匯款' };
var APV_RECUR_MAX = 500;
var APV_RECUR_BACKFILL = APV_PNL_MONTH_BACK + 1;      // 最多往回補 13 個月＝推損益收的最舊月（apvPnlCutoffMonth_）到當月；from_month 壞掉也不會一次生幾十筆（2026-12-08 Codex：原 24 個月，超過 12 個月的標得起來卻推不出去）
var APV_RECUR_DESC_MAX = 40;                          // 每月那筆會加上「12 月」前綴；損益備註上限 60
var APV_EXTRA_DESC_MAX = 60;
var APV_EXTRA_AMOUNT_MAX = 1000000000;
// 例行款／手動款的科目＝單位請款六類＋房租水電四類＋包材（2026-12-08 主管「甲」：沿用損益既有科目，不新造；單位請款不加。2026-12-09 主管：再加「包材」，記損益包材區新增的「請款-包材」A108，不記進金采／總公司／旺旺來-包材與現金包材）
var APV_EXTRA_CATEGORIES = APV_CATEGORIES.concat(['rent', 'water', 'power', 'ngas', 'pack']);
var APV_EXTRA_CATEGORY_NAME = Object.assign({}, APV_CATEGORY_NAME, { rent: '店舖租金', water: '水費', power: '電費', ngas: '天然氣(扣繳)', pack: '包材' });
// 推損益科目：六類同單位請款；四類＝損益既有 A084 店舖租金、A065 水費、A066 電費、A068 天然氣(扣繳)（瓦斯(現金) A067 走現金帳，不收）；pack＝損益 A108 請款-包材（損益 seed v6，要先在損益有這一行才推得進去）
var APV_PNL_EXTRA_ACC = Object.assign({}, APV_PNL_CATEGORY_ACC, { rent: 'A084', water: 'A065', power: 'A066', ngas: 'A068', pack: 'A108' });
var APV_RECUR_VID_RE = /^(RC\d{4,})@(\d{4}-(0[1-9]|1[0-2]))$/;   // 還沒落地的每月那筆（虛擬列）的代號
var APV_MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

// ---- 月份小工具 ----
function apvMonthIdx_(ym) { return Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1; }
function apvIdxMonth_(i) { var m = (i % 12) + 1; return Math.floor(i / 12) + '-' + (m < 10 ? '0' : '') + m; }
function apvLastDay_(ym) { return new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate(); }
/** 某月的付款日：每月 N 號；小月沒有那天 → 該月最後一天（31 號遇 2 月＝2/28 或 2/29） */
function apvRecurPayDate_(ym, day) {
  var d = Math.min(Number(day) || 1, apvLastDay_(ym));
  return ym + '-' + (d < 10 ? '0' : '') + d;
}
function apvMonthOk_(s) { return typeof s === 'string' && APV_MONTH_RE.test(s) && Number(s.slice(0, 4)) >= 2000 && Number(s.slice(0, 4)) <= 2100; }

// ---- 讀表 ----
function apvReadRecur_() {
  if (!stfSheet_(APV_SHEET_RECUR)) return [];
  var rows = apvRows_(APV_SHEET_RECUR, APV_RECUR_HEADERS).map(function (r) {
    var o = r.o;
    return { row: r.row, o: { id: apvStr_(o.id), unit: apvStr_(o.unit), vendor_id: apvStr_(o.vendor_id), payee: apvStr_(o.payee), category: apvStr_(o.category),
      amount_mode: apvStr_(o.amount_mode) === 'monthly' ? 'monthly' : 'fixed', amount: apvNum_(o.amount), pay_day: Number(o.pay_day) || 1,
      start_month: apvStr_(o.start_month), end_month: apvStr_(o.end_month), desc: apvStr_(o.desc), active: apvStr_(o.active).toUpperCase() !== 'FALSE',
      from_month: apvStr_(o.from_month), created_at: Number(o.created_at) || 0, created_by: apvStr_(o.created_by), updated_at: Number(o.updated_at) || 0,
      updated_by: apvStr_(o.updated_by), rev: Number(o.rev) || 1 } };
  }).filter(function (r) { return r.o.id !== ''; });
  // 同 id 出現兩列（只有人手改分頁才會）：以最後一列為準（與修改／停用找的那列一致），避免清單重複、落地時同月排兩筆
  var last = {};
  rows.forEach(function (r, i) { last[r.o.id] = i; });
  return rows.filter(function (r, i) { return last[r.o.id] === i; });
}
function apvReadExtra_() {
  if (!stfSheet_(APV_SHEET_EXTRA)) return [];
  return apvRows_(APV_SHEET_EXTRA, APV_EXTRA_HEADERS).map(function (r) {
    var o = r.o;
    return { row: r.row, o: { id: apvStr_(o.id), kind: apvStr_(o.kind) === 'recur' ? 'recur' : 'manual', recur_id: apvStr_(o.recur_id), month: apvStr_(o.month),
      unit: apvStr_(o.unit), vendor_id: apvStr_(o.vendor_id), payee: apvStr_(o.payee), category: apvStr_(o.category), amount: apvNum_(o.amount),
      pay_date: apvStr_(o.pay_date), desc: apvStr_(o.desc), state: apvStr_(o.state) || 'pending', paid_date: apvStr_(o.paid_date), paid_by: apvStr_(o.paid_by),
      paid_at: Number(o.paid_at) || 0, bank_json: apvStr_(o.bank_json), note: apvStr_(o.note), created_at: Number(o.created_at) || 0, created_by: apvStr_(o.created_by),
      updated_at: Number(o.updated_at) || 0, updated_by: apvStr_(o.updated_by), rev: Number(o.rev) || 1, pnl_json: apvStr_(o.pnl_json) } };
  }).filter(function (r) { return r.o.id !== ''; });
}
/** apv_remit_extra 已用掉的單號（表單流水號也要看，免得撞號） */
function apvExtraIds_() { return apvReadExtra_().map(function (x) { return x.o.id; }); }
function apvVendorById_(vendors) { var m = {}; vendors.forEach(function (v) { m[v.o.id] = v.o; }); return m; }

function apvExtraLog_(c, target, action, before, after, note) {
  apvRemitEnsure_(APV_SHEET_EXTRA_LOG, APV_EXTRA_LOG_HEADERS);
  apvAppendObj_(APV_SHEET_EXTRA_LOG, APV_EXTRA_LOG_HEADERS, { at: c.now, actor: c.actor, target: target, action: action,
    before_json: before ? JSON.stringify(before) : '', after_json: after ? JSON.stringify(after) : '', note: apvStr_(note).slice(0, APV_NOTE_MAX) });
}
/** target → 最近 n 筆紀錄（新的在前） */
function apvExtraLogs_(c, n) {
  var m = {};
  if (!stfSheet_(APV_SHEET_EXTRA_LOG)) return m;
  apvRows_(APV_SHEET_EXTRA_LOG, APV_EXTRA_LOG_HEADERS).forEach(function (r) {
    var t = apvStr_(r.o.target);
    if (!t) return;
    (m[t] = m[t] || []).push({ at: Number(r.o.at) || 0, actor: apvStr_(r.o.actor), actor_name: apvName_(c, apvStr_(r.o.actor)), action: apvStr_(r.o.action), note: apvStr_(r.o.note) });
  });
  Object.keys(m).forEach(function (k) { m[k] = m[k].slice(-(n || 10)).reverse(); });
  return m;
}

// ---- 權限：誰能設定哪個單位 ----
/** {all:true}＝admin 或財務部主管（任何單位）；否則 units＝我是有效單位會計的單位 */
function apvRemitManage_(c, accts) {
  if (c.isAdmin || (!!c.me && apvIsFinHead_(c.me))) return { all: true, units: {} };
  var units = {};
  if (c.me) Object.keys(accts).forEach(function (u) { if (apvAcctLive_(c, accts[u].emps).indexOf(c.me.emp) !== -1) units[u] = true; });
  return { all: false, units: units };
}
function apvRemitCanManage_(mg, unit) { return mg.all || (!!unit && mg.units[unit] === true); }
/** 可以選的單位（新增時的單位選單）：admin／財務部主管＝全部啟用中的單位；單位會計＝自己負責、啟用中的 */
function apvRemitManageUnits_(c, mg) {
  return (c.org.list.unit || []).filter(function (u) { return u.active && apvRemitCanManage_(mg, u.code); })
    .map(function (u) { return { unit: u.code, unit_name: u.name }; });
}

// ---- 每月那筆：算、落地 ----
/** 這筆例行款到 curMonth 為止「應該有、但還沒落地」的月份（taken＝已落地的 recur_id|月份，含跳過、刪除） */
function apvRecurDueMonths_(rule, curMonth, taken) {
  if (!rule.active || !apvMonthOk_(rule.start_month) || !apvMonthOk_(curMonth)) return [];
  var floor = apvMonthIdx_(rule.start_month);
  if (apvMonthOk_(rule.from_month)) floor = Math.max(floor, apvMonthIdx_(rule.from_month));
  var last = apvMonthIdx_(curMonth);
  if (rule.end_month && apvMonthOk_(rule.end_month)) last = Math.min(last, apvMonthIdx_(rule.end_month));
  floor = Math.max(floor, last - APV_RECUR_BACKFILL + 1);
  var out = [];
  for (var i = floor; i <= last; i++) { var m = apvIdxMonth_(i); if (!taken[rule.id + '|' + m]) out.push(m); }
  return out;
}
function apvRecurTaken_(extras) {
  var t = {};
  extras.forEach(function (x) { if (x.o.kind === 'recur' && x.o.recur_id && x.o.month) t[x.o.recur_id + '|' + x.o.month] = x; });
  return t;
}
/** 例行款某月那筆的內容（虛擬列與落地都用這一份）：金額、付款日、說明「12 月電費」 */
function apvRecurItemOf_(rule, ym, vendorsById) {
  var v = vendorsById[rule.vendor_id];
  return { id: rule.id + '@' + ym, kind: 'recur', recur_id: rule.id, month: ym, unit: rule.unit, vendor_id: rule.vendor_id, payee: v ? v.name : rule.payee,
    category: rule.category, amount: rule.amount_mode === 'fixed' ? rule.amount : null, pay_date: apvRecurPayDate_(ym, rule.pay_day),
    desc: (Number(ym.slice(5, 7)) + ' 月' + rule.desc).slice(0, APV_EXTRA_DESC_MAX), state: 'pending', paid_date: '', paid_by: '', paid_at: 0, bank_json: '', note: '',
    created_at: 0, created_by: 'system', updated_at: 0, updated_by: '', rev: 0, virtual: true };
}

/**
 * 落地（只在寫入動作、全域鎖內呼叫）：把 ruleId（不給＝全部）到當月為止還沒落地的月份寫成實列。冪等：唯一鍵 recur_id＋月份已存在就不寫。
 * 回落地後的 apv_remit_extra 全部列（含新寫的）。
 */
function apvRecurMaterialize_(c, ruleId) {
  var rules = apvReadRecur_();
  var extras = apvReadExtra_();
  var taken = apvRecurTaken_(extras);
  var cur = apvMonth_(c.now);
  var todo = [];
  rules.forEach(function (r) {
    if (ruleId && r.o.id !== ruleId) return;
    apvRecurDueMonths_(r.o, cur, taken).forEach(function (m) { todo.push({ rule: r.o, month: m }); });
  });
  if (!todo.length) return extras;
  apvRemitEnsure_(APV_SHEET_EXTRA, APV_EXTRA_HEADERS);
  var vById = apvVendorById_(apvReadVendors_());
  var forms = apvReadForms_();
  var ids = extras.map(function (x) { return x.o.id; });
  todo.forEach(function (t) {
    var it = apvRecurItemOf_(t.rule, t.month, vById);
    var o = Object.assign({}, it, { id: apvNextFormId_(forms, c.now, ids), created_at: c.now, created_by: 'system', updated_at: c.now, updated_by: 'system', rev: 1 });
    delete o.virtual;
    ids.push(o.id);
    apvAppendObj_(APV_SHEET_EXTRA, APV_EXTRA_HEADERS, o);
  });
  return apvReadExtra_();
}

/** 讀取用：落地的（待出帳、已匯款）＋還沒落地的虛擬列。跳過、刪除的不列 */
function apvExtraItems_(c, extras, rules, vById) {
  var cur = apvMonth_(c.now);
  var taken = apvRecurTaken_(extras);
  var out = extras.filter(function (x) { return x.o.state === 'pending' || x.o.state === 'paid'; }).map(function (x) { return x.o; });
  rules.forEach(function (r) { apvRecurDueMonths_(r.o, cur, taken).forEach(function (m) { out.push(apvRecurItemOf_(r.o, m, vById)); }); });
  return out;
}

/** 寫入用：id 可以是單號或虛擬代號（RC0001@2026-12）；虛擬的先落地。找不到回 null */
function apvExtraResolve_(c, id) {
  var vm = APV_RECUR_VID_RE.exec(id);
  var extras;
  if (vm) {
    extras = apvRecurMaterialize_(c, vm[1]);
    for (var i = 0; i < extras.length; i++) if (extras[i].o.kind === 'recur' && extras[i].o.recur_id === vm[1] && extras[i].o.month === vm[2]) return extras[i];
    return null;
  }
  extras = apvReadExtra_();
  for (var j = 0; j < extras.length; j++) if (extras[j].o.id === id) return extras[j];
  return null;
}
/** 不寫入地查出這筆屬於哪個單位（虛擬代號：已落地看那筆、沒落地看例行款設定且該月要排）；找不到回 null */
function apvExtraPeekUnit_(c, id) {
  var vm = APV_RECUR_VID_RE.exec(id);
  var extras = apvReadExtra_();
  var i;
  if (!vm) { for (i = 0; i < extras.length; i++) if (extras[i].o.id === id) return extras[i].o.unit; return null; }
  for (i = 0; i < extras.length; i++) if (extras[i].o.kind === 'recur' && extras[i].o.recur_id === vm[1] && extras[i].o.month === vm[2]) return extras[i].o.unit;
  var rules = apvReadRecur_();
  for (i = 0; i < rules.length; i++) {
    if (rules[i].o.id !== vm[1]) continue;
    return apvRecurDueMonths_(rules[i].o, apvMonth_(c.now), apvRecurTaken_(extras)).indexOf(vm[2]) !== -1 ? rules[i].o.unit : null;
  }
  return null;
}
/** rev 檢查：虛擬列前端拿到的是 0，落地後沒被改過是 1，也算相符 */
function apvExtraRevOk_(x, rev) { return rev === x.o.rev || (rev === 0 && x.o.rev === 1); }
/** 已推進損益（apv_pnl done）的那筆不能再改金額、單位、科目、日期，也不能刪 */
function apvExtraPushed_(id) {
  var pr = apvReady_() ? apvPnlRows_() : null;
  if (!pr) return false;
  for (var i = 0; i < pr.length; i++) if (apvStr_(pr[i].o.form_id) === id && apvStr_(pr[i].o.state) === 'done') return true;
  return false;
}

/** 匯款清單一列（例行款／手動款；欄位與 apvRemitRow_ 同一套，多 kind、extra、virtual、need_amount、can_manage） */
function apvExtraRow_(c, o, vById, accts, mg, logs, pnlById) {
  var paid = o.state === 'paid';
  var acc = apvAcctLive_(c, accts[o.unit] ? accts[o.unit].emps : []);
  var v = vById[o.vendor_id] || null;
  var bank = paid ? (o.bank_json ? apvParseJson_(o.bank_json, null) : null) : (v && v.active ? apvBankView_(v) : null);   // 已匯款＝只看標記當時的快照（沒帳號就標記的＝null）
  var amt = o.amount === null || o.amount === undefined || o.amount === '' || !isFinite(Number(o.amount)) ? null : Number(o.amount);
  var row = {
    id: o.id, rev: o.virtual ? 0 : o.rev, type: o.kind, type_name: APV_EXTRA_KIND_NAME[o.kind], unit: o.unit, unit_name: apvUnitName_(c, o.unit),
    sender: null, date: o.pay_date, date_label: '付款日', payee: v ? v.name : o.payee, vendor_name: v ? v.name : o.payee, vendor_id: o.vendor_id,
    desc: o.desc, category: APV_EXTRA_CATEGORY_NAME[o.category] || o.category, category_id: o.category, amount: amt, need_amount: amt === null,
    state: paid ? 'paid' : 'pending', bank: bank, self_pay: false, vendor_inactive: !!(v && !v.active),
    overdue: !paid && o.pay_date !== '' && apvCmp_(o.pay_date, apvTodayYmd_(c.now)) < 0,
    accountants: acc.map(function (e) { return { emp: e, name: apvName_(c, e) }; }),
    mine: !!c.me && acc.indexOf(c.me.emp) !== -1, own: false,
    extra: true, kind: o.kind, virtual: !!o.virtual, recur_id: o.recur_id || '', month: o.month || '',
    can_manage: apvRemitCanManage_(mg, o.unit), log: (logs && logs[o.id]) || []
  };
  if (paid) row.paid = { date: o.paid_date, by: o.paid_by, by_name: apvName_(c, o.paid_by), at: o.paid_at, note: o.note };
  if (paid) { var pt = apvExtraPnlText_(c, o, pnlById ? pnlById[o.id] : null); if (pt) { row.pnl_text = pt.text; row.pnl_state = pt.state; } }
  return row;
}
function apvExtraAllRows_(c, accts) {
  var vById = apvVendorById_(apvReadVendors_());
  var mg = apvRemitManage_(c, accts);
  var logs = apvExtraLogs_(c, 10);
  var pnlById = apvPnlById_();
  return apvExtraItems_(c, apvReadExtra_(), apvReadRecur_(), vById).map(function (o) { return apvExtraRow_(c, o, vById, accts, mg, logs, pnlById); });
}
function apvPnlById_() {
  var m = {};
  ((apvReady_() ? apvPnlRows_() : null) || []).forEach(function (r) { m[apvStr_(r.o.form_id)] = r.o; });
  return m;
}
/**
 * 已匯款那筆在損益的狀況（2026-12-08 主管確認頁的字，畫面不出現代碼）：回 {state, text}；不推損益的單位回 null。
 * state：done（已入）／human（沿用自己填的）／wait（等待）／finalized（所屬月份已定稿）／failed
 */
function apvExtraPnlText_(c, o, p) {
  var item = apvPnlExtraItemOf_(o);
  if (!item) return null;
  var st = p ? apvStr_(p.state) : 'pending';
  var ym = st === 'done' && APV_MONTH_RE.test(apvStr_(p.month)) ? apvStr_(p.month) : item.spend_month;
  var mm = Number(ym.slice(5, 7)) + ' 月';
  var name = APV_EXTRA_CATEGORY_NAME[o.category] || o.category;
  if (st === 'done') {
    var info = apvParseJson_(o.pnl_json, null) || {};
    if (info.kind === 'human') return { state: 'human', text: '沒有重複入帳：損益已有自己填的 ' + mm + name + ' ' + apvMoneyText_(info.human_amount) + '，沿用那筆' };
    var rp = info.kind === 'replaced' && Array.isArray(info.replaced) ? info.replaced : [];
    return { state: 'done', text: '已入損益：' + apvUnitName_(c, o.unit) + ' ' + mm + name + ' ' + apvMoneyText_(item.amount) +
      (rp.length ? '（取代' + rp.map(function (r) { return apvStr_(r.name) + ' ' + apvMoneyText_(r.amount); }).join('、') + '）' : '') };
  }
  if (st === 'failed' && apvStr_(p && p.last_code) === 'CHANGED') {
    var ch = apvParseJson_(o.pnl_json, null) || {};
    return { state: 'failed', text: '損益記的是送出當時的 ' + apvMoneyText_(ch.sent_amount) + '，跟這筆現在的金額不同：請到損益手動改，已通知系統管理者' };
  }
  if (st === 'failed') return { state: 'failed', text: '沒有入損益：資料送不進損益，已通知系統管理者' };
  if (apvStr_(p && p.last_code) === 'MONTH_FINALIZED') return { state: 'finalized', text: '沒有入損益：' + mm + '損益已定稿，請會計決定要不要記到本月' };
  return { state: 'wait', text: '等待入損益（每 15 分鐘自動送）' };
}
/** 例行款分頁「推損益」那行：依科目說明會怎麼進損益 */
function apvRecurPnlRule_(r) {
  if (!APV_PNL_UNIT_STORE.hasOwnProperty(r.unit)) return '不推損益：這個單位沒有損益表';
  var name = APV_EXTRA_CATEGORY_NAME[r.category] || r.category;
  if (r.category === 'rent') return '推損益：' + name + '，付款當月取代損益的每月固定';
  if (r.category === 'water' || r.category === 'power' || r.category === 'ngas') return '推損益：' + name + '，若損益已有自己填或上傳的金額就沿用那筆';
  return '推損益：' + name;
}

// ---- 欄位檢查 ----
function apvExtraAmount_(v) {
  var n = typeof v === 'number' ? v : (typeof v === 'string' && /^\s*\d+\s*$/.test(v) ? Number(v) : NaN);
  return isFinite(n) && Math.floor(n) === n && n >= 1 && n <= APV_EXTRA_AMOUNT_MAX ? n : null;
}
/** 單位、對象（廠商帳戶）、科目共同檢查；回 {ok, unit, vendor} 或錯誤 */
function apvExtraBase_(c, p, vs) {
  var unit = apvStr_(p.unit);
  if (!c.org.unit[unit] || !c.org.unit[unit].active) return apvFail_('bad_request', '請選單位（要是啟用中的單位）');
  var vid = apvStr_(p.vendor_id), vendor = null;
  vs.forEach(function (v) { if (v.o.id === vid) vendor = v.o; });
  if (!vendor) return apvFail_('bad_request', '請從廠商帳戶選對象');
  if (!vendor.active) return apvFail_('bad_request', '這家廠商帳戶已停用，請先到廠商帳戶重新啟用');
  if (APV_EXTRA_CATEGORIES.indexOf(apvStr_(p.category)) === -1) return apvFail_('bad_request', '請選科目');
  return { ok: true, unit: unit, vendor: vendor, category: apvStr_(p.category) };
}
function apvRecurClean_(c, p, vs) {
  var b = apvExtraBase_(c, p, vs);
  if (!b.ok) return b;
  var mode = p.amount_mode === 'monthly' ? 'monthly' : (p.amount_mode === 'fixed' ? 'fixed' : '');
  if (!mode) return apvFail_('bad_request', '請選固定金額或每月填金額');
  var amount = null;
  if (mode === 'fixed') { amount = apvExtraAmount_(p.amount); if (amount === null) return apvFail_('bad_request', '固定金額要是 1～1,000,000,000 的整數'); }
  var day = typeof p.pay_day === 'number' ? p.pay_day : Number(apvStr_(p.pay_day));
  if (!(Math.floor(day) === day && day >= 1 && day <= 31)) return apvFail_('bad_request', '每月幾號要是 1～31');
  var start = apvStr_(p.start_month), end = apvStr_(p.end_month);
  if (!apvMonthOk_(start)) return apvFail_('bad_request', '請選從哪個月開始');
  if (end && (!apvMonthOk_(end) || end < start)) return apvFail_('bad_request', '結束月份不能早於開始月份');
  var desc = apvText_(p.desc, 1, APV_RECUR_DESC_MAX);
  if (desc === null) return apvFail_('bad_request', '說明要 1～' + APV_RECUR_DESC_MAX + ' 字');
  return { ok: true, v: { unit: b.unit, vendor_id: b.vendor.id, payee: b.vendor.name, category: b.category, amount_mode: mode, amount: amount, pay_day: day,
    start_month: start, end_month: end, desc: desc } };
}
function apvRecurView_(c, r, mg, cur, taken, logs, pnlById) {
  var t = taken[r.id + '|' + cur];
  var dueNow = apvRecurDueMonths_(r, cur, taken).indexOf(cur) !== -1;
  var st = t ? t.o.state : (dueNow ? 'pending' : 'none');
  var pt = t && st === 'paid' ? apvExtraPnlText_(c, t.o, pnlById ? pnlById[t.o.id] : null) : null;
  var monthText = st === 'paid'
    ? '本月：已匯款' + (!pt ? '' : pt.state === 'done' ? '、已入損益' : pt.state === 'human' ? '、沿用損益自己填的金額' : pt.state === 'wait' ? '、等待入損益'
      : pt.state === 'finalized' ? '、沒有入損益（損益已定稿）' : '、沒有入損益')
    : st === 'pending' ? '本月：待匯款' : st === 'skipped' ? '本月：跳過' : '本月：不排';
  return { id: r.id, rev: r.rev, unit: r.unit, unit_name: apvUnitName_(c, r.unit), vendor_id: r.vendor_id, payee: r.payee, category: r.category,
    category_name: APV_EXTRA_CATEGORY_NAME[r.category] || r.category, amount_mode: r.amount_mode, amount: r.amount, pay_day: r.pay_day, start_month: r.start_month,
    end_month: r.end_month, desc: r.desc, active: r.active, updated_at: r.updated_at, updated_by_name: r.updated_by ? apvName_(c, r.updated_by) : '',
    this_month: { state: st, id: t ? t.o.id : (dueNow ? r.id + '@' + cur : ''), rev: t ? t.o.rev : 0, text: monthText }, pnl_rule: apvRecurPnlRule_(r),
    can_manage: apvRemitCanManage_(mg, r.unit), log: logs[r.id] || [] };
}

// ---- 讀取 action ----

/** action apvRecurList：例行款全部（含停用）＋新增表單要的選項（我能設的單位、啟用中的廠商、科目）。有 platform.remit 都能看 */
function handleApvRecurList_(token) {
  var c = apvRemitEnter_(token);
  if (!c.ok) return c;
  var accts = apvReadAccts_();
  var mg = apvRemitManage_(c, accts);
  var vs = apvReadVendors_();
  var vById = apvVendorById_(vs);
  var cur = apvMonth_(c.now);
  var taken = apvRecurTaken_(apvReadExtra_());
  var logs = apvExtraLogs_(c, 5);
  var pnlById = apvPnlById_();
  var rules = apvReadRecur_().map(function (r) {
    var o = Object.assign({}, r.o);
    if (vById[o.vendor_id]) o.payee = vById[o.vendor_id].name;
    return apvRecurView_(c, o, mg, cur, taken, logs, pnlById);
  });
  rules.sort(function (a, b) { return a.active === b.active ? (a.pay_day - b.pay_day || apvCmp_(a.id, b.id)) : (a.active ? -1 : 1); });
  var units = apvRemitManageUnits_(c, mg);
  return { ok: true, data: { month: cur, today: apvTodayYmd_(c.now), rules: rules, units: units, can_add: units.length > 0, can_all: mg.all,
    vendors: vs.filter(function (v) { return v.o.active; }).map(function (v) { return { id: v.o.id, name: v.o.name }; }).sort(function (a, b) { return apvCmp_(a.name, b.name); }),
    categories: APV_EXTRA_CATEGORIES.map(function (k) { return { id: k, name: APV_EXTRA_CATEGORY_NAME[k] }; }) } };
}

// ---- 寫入 action（都在 MUTATING_ACTIONS，拿全域鎖）----

/** action apvRecurSave {id?, rev?, unit, vendor_id, category, amount_mode, amount, pay_day, start_month, end_month, desc}：新增或修改例行款 */
function handleApvRecurSave_(token, payload) {
  var c = apvRemitEnter_(token);
  if (!c.ok) return c;
  payload = payload || {};
  var accts = apvReadAccts_();
  var mg = apvRemitManage_(c, accts);
  var vs = apvReadVendors_();
  if (!mg.all && !Object.keys(mg.units).length) return apvForbidden_('只有財務部主管、系統管理者或該單位的會計可以設定例行款');   // 無權者一律 forbidden（先於找 id）
  var id = apvStr_(payload.id);
  var cur = null;
  var rules = apvReadRecur_();
  if (id) { rules.forEach(function (r) { if (r.o.id === id) cur = r; }); if (!cur) return mg.all ? apvFail_('not_found', '找不到這筆例行款') : apvForbidden_('你不能修改這個單位的例行款'); }   // 單位會計：不存在＝別單位（不能探測）
  if (cur && !apvRemitCanManage_(mg, cur.o.unit)) return apvForbidden_('你不能修改這個單位的例行款');
  var cl = apvRecurClean_(c, payload, vs);
  if (!cl.ok) return cl;
  if (!apvRemitCanManage_(mg, cl.v.unit)) return apvForbidden_('你只能設定自己負責的單位');
  if (cur && payload.rev !== cur.o.rev) return apvFail_('conflict', '這筆例行款剛被別人改過，請重新整理');
  if (!cur && rules.length >= APV_RECUR_MAX) return apvFail_('bad_request', '例行款已達上限 ' + APV_RECUR_MAX + ' 筆');
  apvRemitEnsure_(APV_SHEET_RECUR, APV_RECUR_HEADERS);
  var month = apvMonth_(c.now);
  var o;
  if (cur) {
    apvRecurMaterialize_(c, cur.o.id);   // 已經排進來（到當月為止）的照舊；改的只影響還沒排進來的月份
    o = Object.assign({}, cur.o, cl.v, { updated_at: c.now, updated_by: c.actor, rev: cur.o.rev + 1 });
    o.active = cur.o.active ? 'TRUE' : 'FALSE';
    apvPutRow_(APV_SHEET_RECUR, APV_RECUR_HEADERS, cur.row, o);
    apvExtraLog_(c, o.id, 'recur_edit', apvRecurLogView_(cur.o), apvRecurLogView_(o), '');
  } else {
    var maxN = 0;
    rules.forEach(function (r) { var n = parseInt(r.o.id.slice(2), 10); if (n > maxN) maxN = n; });
    var s = String(maxN + 1);
    while (s.length < 4) s = '0' + s;
    o = Object.assign({ id: 'RC' + s }, cl.v, { active: 'TRUE', from_month: month, created_at: c.now, created_by: c.actor, updated_at: c.now, updated_by: c.actor, rev: 1 });
    apvAppendObj_(APV_SHEET_RECUR, APV_RECUR_HEADERS, o);
    apvExtraLog_(c, o.id, 'recur_add', null, apvRecurLogView_(o), '');
  }
  return { ok: true, data: { id: o.id, rev: o.rev } };
}
function apvRecurLogView_(o) {
  return { unit: o.unit, vendor_id: o.vendor_id, payee: o.payee, category: o.category, amount_mode: o.amount_mode, amount: o.amount, pay_day: o.pay_day,
    start_month: o.start_month, end_month: o.end_month, desc: o.desc };
}

/** action apvRecurToggle {id, rev, active}：停用（這個月已排進來的那筆照舊，要不付就按本月跳過）／重新啟用（從當月起排，停用期間的月份不補） */
function handleApvRecurToggle_(token, payload) {
  var c = apvRemitEnter_(token);
  if (!c.ok) return c;
  payload = payload || {};
  var tmg = apvRemitManage_(c, apvReadAccts_());
  if (!tmg.all && !Object.keys(tmg.units).length) return apvForbidden_('只有財務部主管、系統管理者或該單位的會計可以設定例行款');   // 無權者一律 forbidden（先於找 id）
  if (typeof payload.active !== 'boolean') return apvFail_('bad_request', 'active 要是 true 或 false');
  var cur = null;
  apvReadRecur_().forEach(function (r) { if (r.o.id === apvStr_(payload.id)) cur = r; });
  if (!cur) return tmg.all ? apvFail_('not_found', '找不到這筆例行款') : apvForbidden_('你不能停用或啟用這個單位的例行款');   // 單位會計：不存在＝別單位（不能探測）
  if (!apvRemitCanManage_(tmg, cur.o.unit)) return apvForbidden_('你不能停用或啟用這個單位的例行款');
  if (payload.rev !== cur.o.rev) return apvFail_('conflict', '這筆例行款剛被別人改過，請重新整理');
  if (cur.o.active === payload.active) return { ok: true, data: { id: cur.o.id, rev: cur.o.rev } };
  if (!payload.active) apvRecurMaterialize_(c, cur.o.id);
  var o = Object.assign({}, cur.o, { active: payload.active ? 'TRUE' : 'FALSE', updated_at: c.now, updated_by: c.actor, rev: cur.o.rev + 1 });
  if (payload.active) o.from_month = apvMonth_(c.now);
  apvPutRow_(APV_SHEET_RECUR, APV_RECUR_HEADERS, cur.row, o);
  apvExtraLog_(c, o.id, payload.active ? 'recur_enable' : 'recur_disable', null, null, '');
  return { ok: true, data: { id: o.id, rev: o.rev } };
}

/** action apvRemitAdd {unit, vendor_id, category, amount, pay_date, desc}：手動新增一筆單次匯款（不簽核，直接待出帳） */
function handleApvRemitAdd_(token, payload) {
  var c = apvRemitEnter_(token);
  if (!c.ok) return c;
  payload = payload || {};
  var mg = apvRemitManage_(c, apvReadAccts_());
  if (!mg.all && !Object.keys(mg.units).length) return apvForbidden_('只有財務部主管、系統管理者或該單位的會計可以新增匯款');
  var b = apvExtraBase_(c, payload, apvReadVendors_());
  if (!b.ok) return b;
  if (!apvRemitCanManage_(mg, b.unit)) return apvForbidden_('你只能新增自己負責的單位的匯款');
  var amount = apvExtraAmount_(payload.amount);
  if (amount === null) return apvFail_('bad_request', '金額要是 1～1,000,000,000 的整數');
  var pd = apvStr_(payload.pay_date);
  if (!apvDateOk_(pd)) return apvFail_('bad_request', '請選付款日');
  var tooOld = apvExtraTooOld_({ kind: 'manual', unit: b.unit, category: b.category, amount: amount, pay_date: pd, month: pd.slice(0, 7) }, c.now, '不能新增。');
  if (tooOld) return tooOld;
  var desc = apvText_(payload.desc, 1, APV_EXTRA_DESC_MAX);
  if (desc === null) return apvFail_('bad_request', '說明要 1～' + APV_EXTRA_DESC_MAX + ' 字');
  apvRemitEnsure_(APV_SHEET_EXTRA, APV_EXTRA_HEADERS);
  var o = { id: apvNextFormId_(apvReadForms_(), c.now, apvExtraIds_()), kind: 'manual', recur_id: '', month: pd.slice(0, 7), unit: b.unit, vendor_id: b.vendor.id,
    payee: b.vendor.name, category: b.category, amount: amount, pay_date: pd, desc: desc, state: 'pending', created_at: c.now, created_by: c.actor,
    updated_at: c.now, updated_by: c.actor, rev: 1 };
  apvAppendObj_(APV_SHEET_EXTRA, APV_EXTRA_HEADERS, o);
  apvExtraLog_(c, o.id, 'add', null, apvExtraLogView_(o), '');
  return { ok: true, data: { id: o.id, rev: 1 } };
}
function apvExtraLogView_(o) {
  return { unit: o.unit, vendor_id: o.vendor_id, payee: o.payee, category: o.category, amount: o.amount, pay_date: o.pay_date, desc: o.desc, state: o.state };
}

/** 單筆寫入共同開頭：權限、找（虛擬的先落地）、rev、待出帳、能不能設定這個單位 */
function apvExtraOpen_(token, payload, needManage) {
  var c = apvRemitEnter_(token);
  if (!c.ok) return c;
  payload = payload || {};
  var mg = apvRemitManage_(c, apvReadAccts_());
  if (needManage && !mg.all && !Object.keys(mg.units).length) return apvForbidden_('只有財務部主管、系統管理者或該單位的會計可以做這件事');
  if (needManage) {   // 先查單位權限再落地：他單位的人對虛擬代號動作，不能先寫進 apv_remit_extra（驗收 2026-12-08）
    var pk = apvExtraPeekUnit_(c, apvStr_(payload.id));
    // 單位會計：別單位的、不存在的一律同一個 forbidden（不能拿代號探測別單位有沒有這筆）；admin／財務部主管才分 not_found
    if (pk === null) return mg.all ? apvFail_('not_found', '匯款清單上找不到這筆') : apvForbidden_('你不能改這個單位的匯款');
    if (!apvRemitCanManage_(mg, pk)) return apvForbidden_('你不能改這個單位的匯款');
  }
  var x = apvExtraResolve_(c, apvStr_(payload.id));
  if (!x || x.o.state === 'skipped' || x.o.state === 'deleted') return apvFail_('not_found', '匯款清單上找不到這筆');
  if (needManage && !apvRemitCanManage_(mg, x.o.unit)) return apvForbidden_('你不能改這個單位的匯款');
  if (!apvExtraRevOk_(x, payload.rev)) return apvFail_('conflict', '這筆剛被別人處理過，請重新整理');
  return { ok: true, c: c, x: x, mg: mg };
}
function apvExtraSave_(c, x, patch) {
  var o = Object.assign({}, x.o, patch, { updated_at: c.now, updated_by: c.actor, rev: x.o.rev + 1 });
  apvPutRow_(APV_SHEET_EXTRA, APV_EXTRA_HEADERS, x.row, o);
  return o;
}

/** action apvRemitItemEdit {id, rev, amount?, pay_date?, desc?, category?, vendor_id?, unit?}：改待出帳那筆（含「每月填金額」填金額） */
function handleApvRemitItemEdit_(token, payload) {
  var op = apvExtraOpen_(token, payload, true);
  if (!op.ok) return op;
  var c = op.c, x = op.x, p = payload;
  if (x.o.state !== 'pending') return apvFail_('conflict', '已匯款的不能改；要改請先取消已匯款');
  if (apvExtraPushed_(x.o.id)) return apvFail_('conflict', '這筆已推進損益，不能再改；要調整請到損益手動改');
  var patch = {};
  if (p.unit !== undefined || p.vendor_id !== undefined || p.category !== undefined) {
    var b = apvExtraBase_(c, { unit: p.unit !== undefined ? p.unit : x.o.unit, vendor_id: p.vendor_id !== undefined ? p.vendor_id : x.o.vendor_id,
      category: p.category !== undefined ? p.category : x.o.category }, apvReadVendors_());
    if (!b.ok) return b;
    if (!apvRemitCanManage_(op.mg, b.unit)) return apvForbidden_('你只能把單位設成自己負責的單位');
    patch.unit = b.unit; patch.vendor_id = b.vendor.id; patch.payee = b.vendor.name; patch.category = b.category;
  }
  if (p.amount !== undefined) { var a = apvExtraAmount_(p.amount); if (a === null) return apvFail_('bad_request', '金額要是 1～1,000,000,000 的整數'); patch.amount = a; }
  if (p.pay_date !== undefined) {
    var pd = apvStr_(p.pay_date);
    if (!apvDateOk_(pd)) return apvFail_('bad_request', '請選付款日');
    patch.pay_date = pd;
    if (x.o.kind === 'manual') patch.month = pd.slice(0, 7);   // 手動款的月份跟著付款日（例行款的月份＝所屬月份，不跟）
  }
  if (p.desc !== undefined) { var d = apvText_(p.desc, 1, APV_EXTRA_DESC_MAX); if (d === null) return apvFail_('bad_request', '說明要 1～' + APV_EXTRA_DESC_MAX + ' 字'); patch.desc = d; }
  if (!Object.keys(patch).length) return apvFail_('bad_request', '沒有要改的欄位');
  if (patch.pay_date !== undefined || patch.unit !== undefined || patch.category !== undefined) {   // 改付款日（或改成會推損益的單位、科目）：同新增、標記的 12 個月上限
    var tooOld = apvExtraTooOld_(Object.assign({}, x.o, patch, { amount: patch.amount !== undefined ? patch.amount : (x.o.amount || 1) }), c.now, '不能改成這樣。');
    if (tooOld) return tooOld;
  }
  var filled = (x.o.amount === null || x.o.amount === '') && patch.amount !== undefined;
  var o = apvExtraSave_(c, x, patch);
  apvExtraLog_(c, o.id, filled ? 'fill' : 'edit', apvExtraLogView_(x.o), apvExtraLogView_(o), '');
  return { ok: true, data: { id: o.id, rev: o.rev } };
}

/** action apvRemitItemSkip {id, rev, reason}：例行款本月（這一筆）跳過，要寫原因；跳過的不再出現、也不會重排 */
function handleApvRemitItemSkip_(token, payload) {
  var op = apvExtraOpen_(token, payload, true);
  if (!op.ok) return op;
  var c = op.c, x = op.x;
  if (x.o.kind !== 'recur') return apvFail_('bad_request', '手動新增的匯款請用刪除');
  if (x.o.state !== 'pending') return apvFail_('conflict', '已匯款的不能跳過；要跳過請先取消已匯款');
  if (apvExtraPushed_(x.o.id)) return apvFail_('conflict', '這筆已推進損益，不能跳過');
  var reason = apvText_(payload.reason, 1, APV_NOTE_MAX);
  if (reason === null) return apvFail_('bad_request', '跳過要寫原因');
  var o = apvExtraSave_(c, x, { state: 'skipped', note: reason });
  apvExtraLog_(c, o.id, 'skip', apvExtraLogView_(x.o), apvExtraLogView_(o), reason);
  return { ok: true, data: { id: o.id, state: 'skipped' } };
}

/** action apvRemitItemDelete {id, rev, reason}：刪手動新增的那筆（只限還沒匯款；留紀錄、要寫原因） */
function handleApvRemitItemDelete_(token, payload) {
  var op = apvExtraOpen_(token, payload, true);
  if (!op.ok) return op;
  var c = op.c, x = op.x;
  if (x.o.kind !== 'manual') return apvFail_('bad_request', '例行款請用「本月跳過」');
  if (x.o.state !== 'pending') return apvFail_('conflict', '已匯款的不能刪；要刪請先取消已匯款');
  if (apvExtraPushed_(x.o.id)) return apvFail_('conflict', '這筆已推進損益，不能刪');
  var reason = apvText_(payload.reason, 1, APV_NOTE_MAX);
  if (reason === null) return apvFail_('bad_request', '刪除要寫原因');
  var o = apvExtraSave_(c, x, { state: 'deleted', note: reason });
  apvExtraLog_(c, o.id, 'delete', apvExtraLogView_(x.o), apvExtraLogView_(o), reason);
  return { ok: true, data: { id: o.id, state: 'deleted' } };
}

/** 會推損益的那筆，所屬月份早於推損益收的最舊月（12 個月）→ 回 bad_request（what＝「不能新增。」等）；沒問題、或不推損益的單位 → null。新增、改付款日、標記已匯款共用 */
function apvExtraTooOld_(o, now, what) {
  var would = apvPnlExtraItemOf_(Object.assign({}, o, { id: APV_PNL_FORM_RE.test(o.id || '') ? o.id : 'APV-000000-000', state: 'paid' }));
  if (!would || would.spend_month >= apvPnlCutoffMonth_(now)) return null;
  return apvFail_('bad_request', '這筆是 ' + would.spend_month.slice(0, 4) + ' 年 ' + Number(would.spend_month.slice(5, 7)) + ' 月的，超過 12 個月，損益不收，' + what + '要入帳請直接到損益手動記一筆');
}

/** 是不是例行款／手動款的單號（給 apvRemitMark／Unmark 分流）：虛擬代號，或 apv_forms 沒有、apv_remit_extra 有 */
function apvExtraIdOf_(id) {
  if (APV_RECUR_VID_RE.test(id)) return true;
  if (apvFindForm_(id)) return false;
  return apvReadExtra_().some(function (x) { return x.o.id === id; });
}

/** apvRemitMark 的例行款／手動款版：要有金額；有完整帳戶就存帳戶快照，沒帳號也能標記（快照留空）（之後推損益） */
function apvExtraMark_(token, payload) {
  var op = apvExtraOpen_(token, payload, false);
  if (!op.ok) return op;
  var c = op.c, x = op.x;
  if (x.o.state !== 'pending') return apvFail_('conflict', '這筆已經標記匯款了');
  if (x.o.amount === null || x.o.amount === '' || !(Number(x.o.amount) >= 1)) return apvFail_('need_amount', '這筆是「每月填金額」，請先填金額再標記已匯款');
  var pd = apvStr_(payload.paid_date);
  if (!apvDateOk_(pd)) return apvFail_('bad_request', '請填匯款日');
  if (apvPaidTooFar_(pd, c.now)) return apvFail_('bad_request', APV_PAID_TOO_FAR_TEXT);
  // 推損益只收 12 個月內（apvPnlCutoffMonth_）：太舊的標了也推不出去 → 不讓標（2026-12-08 Codex BLOCKER 2；單位請款規則不變）
  var old = apvExtraTooOld_(Object.assign({}, x.o, { paid_date: pd }), c.now, '不能標記已匯款。' + (x.o.kind === 'recur' ? '請按「本月跳過」' : '請刪除這筆') + '；');
  if (old) return old;
  var note = apvStr_(payload.note);
  if (note.length > APV_NOTE_MAX) return apvFail_('bad_request', '備註最多 200 字');
  // 2026-12-09 主管「沒有帳號也要能標記已匯款」：廠商找不到、停用、或還沒填帳號都照樣標記，快照 bank_json 留空；完整帳戶的廠商存快照（同以前）
  var v = apvVendorById_(apvReadVendors_())[x.o.vendor_id];
  var bankNow = v && v.active ? apvBankView_(v) : null;
  var o = apvExtraSave_(c, x, { state: 'paid', paid_date: pd, paid_by: c.actor, paid_at: c.now, bank_json: bankNow ? JSON.stringify(bankNow) : '', note: note });
  apvExtraLog_(c, o.id, 'paid', null, { paid_date: pd, amount: o.amount }, note);
  return { ok: true, data: { status: 'done', paid_date: pd, id: o.id } };
}
/** apvRemitUnmark 的例行款／手動款版：回待出帳（已推的損益不撤、之後也不重推） */
function apvExtraUnmark_(token, payload) {
  var op = apvExtraOpen_(token, payload, false);
  if (!op.ok) return op;
  var c = op.c, x = op.x;
  if (x.o.state !== 'paid') return apvFail_('conflict', '這筆還沒標記匯款');
  // 已送出、損益結果還沒確定（apvPnlClaim_ 記的送出內容還在）：這時改了，損益記的會是舊金額（2026-12-08 Codex BLOCKER 1）
  if (apvExtraClaimOf_(x.o)) return apvFail_('conflict', '這筆正在送進損益，請 15 分鐘後再改（一直不能改請找系統管理者）');
  var reason = apvText_(payload.reason, 1, APV_NOTE_MAX);
  if (reason === null) return apvFail_('bad_request', '取消要寫原因');
  var o = apvExtraSave_(c, x, { state: 'pending', paid_date: '', paid_by: '', paid_at: 0, bank_json: '', note: reason });
  apvExtraLog_(c, o.id, 'unpaid', null, null, reason);
  return { ok: true, data: { status: 'handling', id: o.id } };
}

// ---- 推損益（apvPnlClaim_／apvPnlMark_／apvPnlStat_ 呼叫）----
/**
 * 例行款／手動款已匯款那筆要推的內容：單位請款那幾欄＋origin（recur／manual）＋paid_date（匯款日，損益備註「，12/05 匯款」）。
 * 月份：例行款＝所屬月份（主管 12/08：提早或延後付都記那個月）；手動款＝付款日的月份（同單位請款用希望付款日）。
 */
function apvPnlExtraItemOf_(o) {
  if (!o || o.state !== 'paid') return null;
  var store = APV_PNL_UNIT_STORE.hasOwnProperty(o.unit) ? APV_PNL_UNIT_STORE[o.unit] : '';
  var acc = APV_PNL_EXTRA_ACC.hasOwnProperty(o.category) ? APV_PNL_EXTRA_ACC[o.category] : '';
  if (!store || !acc || !apvDateOk_(o.pay_date) || !APV_PNL_FORM_RE.test(o.id)) return null;
  var amount = Number(o.amount);
  if (!isFinite(amount) || amount < 1 || amount > 1000000000 || Math.floor(amount) !== amount) return null;
  var ym = o.kind === 'recur' && apvMonthOk_(o.month) ? o.month : o.pay_date.slice(0, 7);
  var item = { form_id: o.id, store_id: store, spend_month: ym, acc_id: acc, amount: amount, desc: String(o.desc || '').slice(0, 60), origin: o.kind === 'recur' ? 'recur' : 'manual' };
  if (apvDateOk_(o.paid_date)) item.paid_date = o.paid_date;
  return item;
}
var APV_PNL_FORM_RE = /^APV-\d{6}-\d{3,}$/;            // 損益 expensePush 與 mini apv.js 只收這個格式

// ============================================================
// 13. 差旅餐費（type＝travel；2026-12-13；技術設計 docs/approvals/travel-spec.md、決定紀錄 travel-progress.md）
//   金額只在這裡（.gs）算：apvTravelCalc_（ApprovalTravel.gs 純函式）。本節只負責「準備資料、驗身分、讀寫表」：
//   試算 apvTravelQuote 與送單 apvSubmit／apvResubmit 走同一支 apvTravelRun_；前端送來的任何金額、公里、上限、核給值一律不看。
//   連外（地圖、出差單）在 mini Node 路由，結果經 jobs 專用函式寫進表（apvTravelSnapPut_／apvTravelGeoPut_）；送單時只認這幾張表裡的紀錄。
// ============================================================

/** 開關：Script Property APV_TRAVEL_ON 恰好是 '1' 才能「新送」；已存在的單不受影響 */
function apvTravelOn_() {
  return PropertiesService.getScriptProperties().getProperty(APV_TRAVEL_PROP_ON) === '1';
}
/** 住宿開關：Script Property APV_TRAVEL_STAY_ON 恰好是 '1' 才能新送含住宿明細的單 */
function apvTravelStayOn_() {
  return PropertiesService.getScriptProperties().getProperty(APV_TRAVEL_STAY_PROP_ON) === '1';
}
/** 這張單（已存在）的明細裡有沒有住宿：退回再送時，原單本來就含住宿的不看開關（比照 APV_TRAVEL_ON 對舊單的做法） */
function apvTravelHasStay_(f) {
  var b = f ? apvBodyOf_(f) : null;
  return !!(b && Array.isArray(b.items) && b.items.some(function (it) { return it && it.k === 'stay'; }));
}
function apvTravelReady_() {
  return !!(stfSheet_(APV_SHEET_TCFG) && stfSheet_(APV_SHEET_TSNAP) && stfSheet_(APV_SHEET_GEO) && stfSheet_(APV_SHEET_GEOCACHE));
}
function apvTravelNotReady_() { return apvFail_('not_inited', '差旅餐費的資料表還沒建立，請系統管理者先按「初始化」(apvSetup)'); }

/** 計算核心回的 errors → 失敗回應（帶 errors 給前端逐筆顯示）；有 trip_refresh 時頂層 error 就是 trip_refresh，前端自動重讀出差單 */
function apvTravelErrFail_(errors) {
  var list = Array.isArray(errors) && errors.length ? errors : [{ path: '', code: 'bad_request', msg: '單據內容有誤' }];
  var refresh = list.some(function (e) { return e.code === 'trip_refresh'; });
  // 2026-12-16：讀不到出差單 → 頂層錯誤碼 trip_unavailable、訊息固定那句白話（不加「另有 N 項」，申請人只需要知道這件事）
  var unav = !refresh && list.some(function (e) { return e.code === 'trip_unavailable'; });
  var msg = refresh ? '出差單資料要重新讀取' : unav ? APV_TRAVEL_TRIP_UNAVAILABLE_MSG : list[0].msg + (list.length > 1 ? '（另有 ' + (list.length - 1) + ' 項）' : '');
  var out = apvFail_(refresh ? 'trip_refresh' : unav ? 'trip_unavailable' : 'bad_request', msg);
  out.errors = list.slice(0, 50);
  return out;
}

// ---- 設定表（只附加不改；最大 ver 生效；每一列＝一次修改紀錄）----

/** 全部版本，ver 由小到大。回 {bad:true}（有列的版本號不對或重複）或 {list:[{ver, cfg（cfg_json 解析後或 null）, at, by}]}；完全空白的列略過 */
function apvTravelCfgRows_() {
  var list = [], seen = {};
  var bad = false;
  apvRows_(APV_SHEET_TCFG, APV_TCFG_HEADERS).forEach(function (r) {
    var vs = apvStr_(r.o.ver), js = apvStr_(r.o.cfg_json);
    if (vs === '' && js === '') return;
    if (!/^\d{1,9}$/.test(vs) || Number(vs) < 1 || seen[vs]) { bad = true; return; }
    seen[vs] = true;
    var cfg = apvParseJson_(js, null);
    list.push({ ver: Number(vs), cfg: cfg && typeof cfg === 'object' && !Array.isArray(cfg) ? cfg : null, at: Number(r.o.updated_at) || 0, by: apvStr_(r.o.updated_by) });
  });
  if (bad) return { bad: true };
  list.sort(function (a, b) { return a.ver - b.ver; });
  return { list: list };
}

/** 目前生效的設定快照（1.3 的 cfg）：表是空的用預設；最新一列缺任何欄就回錯，不補預設。回 {ok, cfg} 或 {ok:false, errors} */
function apvTravelCfgNow_() {
  var rows = apvTravelCfgRows_();
  if (rows.bad) return { ok: false, errors: [{ path: 'cfg', code: 'cfg_bad', msg: '差旅設定表有版本號看不懂的列，請聯絡管理者' }] };
  var last = rows.list.length ? rows.list[rows.list.length - 1] : null;
  return apvTravelCfgSnap_(last ? { ver: last.ver, cfg: last.cfg } : null);
}

/** 最新一版的地標清單（含座標，只給後端用）；沒有設定或讀不到 → [] */
function apvTravelLandmarks_() {
  var rows = apvTravelCfgRows_();
  if (rows.bad || !rows.list.length) return [];
  var cfg = rows.list[rows.list.length - 1].cfg;
  return cfg && Array.isArray(cfg.landmarks) ? cfg.landmarks : [];
}

// ---- 試算與正規化（送單、再送、試算共用）----

/** 出差單快照：這個人每天最新一次（apv_trip_snap）。只讀本人的列 */
function apvTravelTripsOf_(emp) {
  var m = {};
  var tcell = function (v) {
    if (v === '' || v === null || v === undefined) return null;
    if (typeof v === 'object' && typeof v.getTime === 'function') return new Date(v.getTime()).toISOString();
    var s = String(v).trim();
    return /^\d{10,}$/.test(s) ? Number(s) : s;
  };
  apvRows_(APV_SHEET_TSNAP, APV_TSNAP_HEADERS).forEach(function (r) {
    if (apvStr_(r.o.emp).toUpperCase() !== emp) return;
    var d = apvStr_(r.o.date);
    if (!d) return;
    m[d] = { state: apvStr_(r.o.state), fetched_at: tcell(r.o.fetched_at), fresh_at: tcell(r.o.fresh_at), rows: apvParseJson_(apvStr_(r.o.rows_json), null) };
  });
  return m;
}

/** 這張單明細裡用到的 geo_id／geo_fail_id → apv_geo 紀錄（只挑用到的；owner 與起訖鍵是否相符由 apvTravelCalc_ 判斷）；失敗紀錄另帶 superseded（見下） */
function apvTravelGeosFor_(body, now) {
  var want = Object.create(null);
  var items = body && Array.isArray(body.items) ? body.items.slice(0, 60) : [];
  items.forEach(function (it) {
    if (!it || typeof it !== 'object') return;
    ['geo_id', 'geo_fail_id'].forEach(function (k) { if (typeof it[k] === 'string' && it[k]) want[it[k]] = true; });
  });
  var out = {};
  if (!Object.keys(want).length) return out;
  var okAt = Object.create(null);     // 起訖鍵對 → 最新一筆「成功」查詢的時間（任何人查的都算，保守；時間讀不懂＝當成最新）
  apvRows_(APV_SHEET_GEO, APV_GEO_HEADERS).forEach(function (r) {
    var id = apvStr_(r.o.id);
    var m = apvNum_(r.o.meters);
    var pk = apvStr_(r.o.from_key) + '\n' + apvStr_(r.o.to_key);
    if (apvStr_(r.o.status) === 'ok' && m !== null && isFinite(m) && m > 0) {
      var t = Date.parse(apvStr_(r.o.at));
      var tv = isFinite(t) ? t : Infinity;
      if (!(pk in okAt) || tv > okAt[pk]) okAt[pk] = tv;
    }
    if (!id || !want[id]) return;
    out[id] = { id: id, owner: apvStr_(r.o.owner).toUpperCase(), from_key: apvStr_(r.o.from_key), to_key: apvStr_(r.o.to_key),
      from_text: apvStr_(r.o.from_text), to_text: apvStr_(r.o.to_text), from_label: apvStr_(r.o.from_label), to_label: apvStr_(r.o.to_label),
      meters: m === null || !isFinite(m) ? null : m, status: apvStr_(r.o.status), _at: apvStr_(r.o.at) };
  });
  // 2026-12-14 外部審查（很少見①）：手填公里的前提是「這段起訖目前查不到」。失敗紀錄之後同起訖已經查得到（座標對快取命中，
  //   或有比這筆失敗更新的成功紀錄）→ 標 superseded，計算核心回 manual_not_allowed，同仁按「重新查」就會拿到地圖距離。
  var fails = Object.keys(out).filter(function (id) { return APV_TRAVEL_GEO_FAIL.indexOf(out[id].status) !== -1; });
  if (fails.length) {
    var lms = apvTravelLandmarks_();
    var cache = apvRows_(APV_SHEET_GEOCACHE, APV_GEOCACHE_HEADERS);
    fails.forEach(function (id) {
      var g = out[id];
      var pk = g.from_key + '\n' + g.to_key;
      var fat = Date.parse(g._at);
      var newer = (pk in okAt) && (!isFinite(fat) || okAt[pk] > fat);
      var A = apvTravelKeyCoord_(g.from_key, lms, cache), B = apvTravelKeyCoord_(g.to_key, lms, cache);
      var cm = A && B ? apvTravelRtCached_(A, B, cache, now) : null;
      g.superseded = newer || (cm !== null && cm > 0);
    });
  }
  Object.keys(out).forEach(function (id) { delete out[id]._at; });
  return out;
}

/**
 * 原單第 1 版（created_at 那次送出）的出差起訖日 {date_from, date_to}；讀不到回 null（呼叫端＝當新送算期限）。
 * 2026-12-14 外部審查 B2：再送沿用原單送出日的前提是「同一趟」。取第 1 版而不是歷次版本的聯集：
 *   後來的版本若超出第 1 版的日期，那一版是用它自己送出當天算期限（等同新送），它多出來的日子跟 created_at 無關，不能拿 created_at 再算一次。
 */
function apvTravelFirstRange_(f) {
  var bj = null;
  apvRows_(APV_SHEET_REVS, APV_REV_HEADERS).forEach(function (r) {
    if (bj === null && apvStr_(r.o.form_id) === f.id && Number(r.o.rev) === 1) bj = apvStr_(r.o.body_json);
  });
  if (bj === null && Number(f.rev) === 1) bj = f.body_json;      // 只有一版：單上的 body 就是第 1 版
  var b = apvParseJson_(bj, null);
  if (!b || typeof b !== 'object' || !apvDateOk_(b.date_from) || !apvDateOk_(b.date_to) || b.date_from > b.date_to) return null;
  return { date_from: b.date_from, date_to: b.date_to };
}

/**
 * 準備資料並呼叫計算核心。送件人一律是 token 的人（c.me.emp）：快照、地圖查詢紀錄的 owner、其他單的比對都用它，body 裡沒有任何「誰」的欄位。
 * existing＝再送時的原單（排除自己、期限從原單送出日算）。回 {calc, amount, errors}。
 */
function apvTravelRun_(c, body, existing) {
  var cfg = apvTravelCfgNow_();
  if (!cfg.ok) return { calc: null, amount: 0, errors: cfg.errors };
  var emp = c.me.emp;
  var others = [];
  apvReadForms_().forEach(function (fr) {
    var f = fr.f;
    if (f.type !== 'travel' || f.sender !== emp || (existing && f.id === existing.id)) return;
    if (APV_TRAVEL_OTHER_STATUS.indexOf(f.status) === -1) return;
    others.push({ id: f.id, body: f.body_json, body_json: f.body_json });
  });
  var fileSha = apvTravelFileShaOf_(emp, body, others);
  var r = apvTravelCalc_({
    no_mapping: apvTravelNoMapping_(emp),
    body: body, cfg: cfg.cfg, emp: emp, now_ms: c.now,
    base_date: existing ? apvTodayYmd_(existing.created_at) : undefined,
    base_range: existing ? apvTravelFirstRange_(existing) : undefined,
    form_id: existing ? existing.id : undefined,
    trips: apvTravelTripsOf_(emp), geos: apvTravelGeosFor_(body, c.now), others: others,
    file_sha: fileSha,
    stay_on: apvTravelStayOn_() || (!!existing && apvTravelHasStay_(existing))     // 新送看開關；退回再送只放行「原單本來就有住宿」的（沒有住宿的舊單不能藉再送加住宿）
  });
  r.file_not_own = apvTravelFilesNotOwn_(emp, body);
  // 退回後再送：跟上一版比，起訖日、事由、明細有變就在單上加一個提醒（進 warns＝進 warn_n；只提示，不改期限規則；2026-12-14 第 2 輪）
  if (existing && r.calc && Array.isArray(r.calc.warns)) {
    var ch = apvTravelResubmitChanges_(apvBodyOf_(existing), r.calc);
    if (ch.length) r.calc.warns.push({ code: 'resubmit_changed', changed: ch });
  }
  return r;
}

/**
 * 送件人在平台有沒有已確認的打卡帳號對照（跟 apvTravelAuth_ 同一個判斷：clkConfirmedOf_(clkMaps_(), emp)）。
 * 回 true＝對照表讀得到、而且這個人真的沒有任何 confirmed 對照（mini 因此把每天標成讀不到，這種情況不是「暫時讀不到」）；
 * 其餘一律回 false（有對照、對照表分頁不存在或是空的、讀取丟例外）＝照一般「讀不到出差單」處理（整張擋）。
 * 送出、再送、試算每次都重查，不信前端。
 */
function apvTravelNoMapping_(emp) {
  try {
    if (!stfSheet_(CLK_SHEET_MAP)) return false;
    var maps = clkMaps_();
    if (!Array.isArray(maps) || !maps.length) return false;
    return clkConfirmedOf_(maps, String(emp)).length === 0;
  } catch (e) { return false; }
}

/** body 裡用到、但檔案帳上不是「送件人自己的收據」的檔號（不存在、別人的、種類不對）；送單時這種檔回 file_invalid（跟其他單種一致） */
function apvTravelFilesNotOwn_(emp, body) {
  var ids = [];
  (body && Array.isArray(body.items) ? body.items : []).forEach(function (it) {
    if (it && typeof it.file === 'string' && it.file.trim() && ids.indexOf(it.file.trim()) < 0) ids.push(it.file.trim());
  });
  if (!ids.length) return [];
  var me = String(emp).toUpperCase();
  var have = Object.create(null);
  apvReadFiles_().forEach(function (fr) { if (fr.o.owner === me && fr.o.kind === 'receipt') have[fr.o.id] = true; });
  return ids.filter(function (id) { return have[id] !== true; });
}

/**
 * 收據照片的內容雜湊：回 {檔號: sha256}，只含「這張單（body）與其他有效差旅單（others）用到的收據」且「檔案帳上是送件人自己的收據」。
 * 雜湊來源：mini 上傳時對落地檔案自己算（apv.js filePut，不是前端傳的），由 apvFileRegister_ 驗格式後存進 apv_files.sha256。
 * 檔案帳沒有這個檔、不是本人的、雜湊空白或格式不對 → 不放進結果（apvTravelCalc_ 會當成查不到而不放行）。
 */
function apvTravelFileShaOf_(emp, body, others) {
  var want = Object.create(null);
  var take = function (b) {
    if (typeof b === 'string') b = apvParseJson_(b, null);
    if (!b || typeof b !== 'object' || !Array.isArray(b.items)) return;
    b.items.forEach(function (it) {
      if (it && typeof it.file === 'string' && it.file.trim()) want[it.file.trim()] = true;
    });
  };
  take(body);
  (others || []).forEach(function (o) { take(o && o.body); });
  var out = Object.create(null);
  if (!Object.keys(want).length) return out;
  var me = String(emp).toUpperCase();
  apvReadFiles_().forEach(function (fr) {
    var o = fr.o;
    var sha = String(o.sha256 || '').trim().toLowerCase();
    if (want[o.id] === true && o.owner === me && o.kind === 'receipt' && /^[0-9a-f]{64}$/.test(sha)) out[o.id] = sha;
  });
  return out;
}

/** apvNormalize_ 的 travel 分支。回 {ok, body（後端重算的正規化結果）, amount（重算的合計）, …} 或 apvFail_ */
function apvTravelNormalize_(c, b, existing) {
  if (!apvTravelReady_()) return apvTravelNotReady_();
  if (JSON.stringify(b).length > 200000) return apvFail_('bad_request', '單據太大，請拆成兩張');
  var r = apvTravelRun_(c, b, existing);
  // 只因為「收據不存在或不是本人上傳的」而查不到雜湊：維持原本的 file_invalid（同其他單種）
  if (r.errors.length && r.file_not_own && r.file_not_own.length && r.errors.every(function (e) { return e.code === 'file_hash_missing'; })) return apvFail_('file_invalid', '收據照片不存在或不是你上傳的');
  if (r.errors.length || !r.calc) return apvTravelErrFail_(r.errors);
  var amount = r.amount;
  if (typeof amount !== 'number' || !isFinite(amount) || Math.floor(amount) !== amount || amount < 1 || amount > APV_AMOUNT_MAX) return apvFail_('bad_amount', '這張單沒有可核給的金額');
  var bodyJson = JSON.stringify(r.calc);
  if (bodyJson.length > APV_TRAVEL_BODY_MAX) return apvFail_('bad_request', '明細太多，請拆成兩張');
  var need = [];
  r.calc.items.forEach(function (it) { if (it.k === 'transit' || it.k === 'park' || it.k === 'stay' || it.file) need.push(it.file); });   // it.file：開車騎車選填的收據
  var ids = apvFileIds_(need, APV_TRAVEL_FILE_MAX);
  if (ids === null || ids.length !== need.length) return apvFail_('file_invalid', '收據檔號格式不對，或同一張照片用了兩次');
  return { ok: true, body: r.calc, amount: amount, subject: null, kind: '', fileGroups: [{ ids: ids, kind: 'receipt' }], fileMax: APV_TRAVEL_FILE_MAX };
}

/** 差旅單要注意的項目數：calc.warns 筆數＋各明細旗標（map_landmark 只是說明來源，不算；dup_item 每筆在 warns 已算一次，明細旗標不重複算）；讀不到 body 回 0 */
function apvTravelWarnN_(f) {
  var b = apvBodyOf_(f);
  var n = Array.isArray(b.warns) ? b.warns.length : 0;
  (Array.isArray(b.items) ? b.items : []).forEach(function (it) {
    var fl = it && it.calc && Array.isArray(it.calc.flags) ? it.calc.flags : [];
    fl.forEach(function (x) { if (x !== 'map_landmark' && x !== 'dup_item') n++; });
  });
  return n;
}

/** 四類小計（匯款清單、匯出用）；單上沒有 totals＝null */
function apvTravelPartsOf_(b) {
  var t = b && b.totals;
  if (!t || typeof t !== 'object') return null;
  var parts = { drive: Number(t.drive) || 0, transit: Number(t.transit) || 0, park: Number(t.park) || 0, meal: Number(t.meal) || 0 };
  if (apvTravelHas_(t, 'stay')) parts.stay = Number(t.stay) || 0;     // 住宿：只有含住宿的單才有這欄（匯款清單、匯出 CSV 的住宿小計；沒有就是空白，不是 0）
  return parts;
}

/**
 * action apvTravelQuote {body, id?}：只讀試算，不寫任何表。id＝退回再送時的原單（只能是自己的差旅單）。
 * 回 {calc, amount, errors:[{path,code,msg}], route:{steps,handler}|null}；errors 非空＝現在不能送（calc 仍回，畫面顯示其他筆）。
 */
function handleApvTravelQuote_(token, payload) {
  var c = apvEnter_(token);
  if (!c.ok) return c;
  if (!apvReady_()) return apvNotInited_();
  if (!c.me || !c.me.opened) return apvForbidden_('只有已開通帳號的同仁可以試算');
  if (!apvTravelReady_()) return apvTravelNotReady_();
  payload = payload || {};
  var existing = null;
  if (payload.id !== undefined && payload.id !== null && payload.id !== '') {
    var fr = apvFindForm_(apvStr_(payload.id));
    if (!fr || fr.f.type !== 'travel' || fr.f.sender !== c.me.emp) return apvFail_('not_found', '找不到這張單');
    existing = fr.f;
  } else if (!apvTravelOn_()) {
    return apvFail_('bad_request', '差旅餐費目前還沒開放送單');
  }
  var b = payload.body;
  if (!b || typeof b !== 'object' || Array.isArray(b)) return apvFail_('bad_request', 'body 格式錯誤');
  if (JSON.stringify(b).length > 200000) return apvFail_('bad_request', '單據太大，請拆成兩張');
  var r = apvTravelRun_(c, b, existing);
  var route = null;
  if (r.calc && r.amount >= 1 && r.amount <= APV_AMOUNT_MAX) {
    var f = { type: 'travel', sender: c.me.emp, subject: '' };
    var rt = apvRouteFor_(c, f, '', r.amount, null, apvReadTable_(), false);
    if (rt.ok) {
      var rr = JSON.parse(JSON.stringify(rt.eff.route));
      apvAttachCandidates_(rr, apvRCtx_(c, f));
      route = { steps: rr.steps, handler: rr.handler };
      if (rr.matrix) route.matrix = apvPreviewMatrix_(c, rr, r.amount);   // 2026-12-15 走核決表時跟 apvRoutePreview 同形（table、name、ladder、at）；開關關＝沒有這欄，與原本相同
    }
  }
  return { ok: true, data: { calc: r.calc, amount: r.amount, errors: r.errors, route: route } };
}

// ---- 設定：讀、存 ----

function apvTravelFmtRate_(rateC) { return String(Number(rateC) / 100); }

/** 兩版設定的差異（修改紀錄用）：[{field, from, to}]，值是畫面用的字串 */
function apvTravelCfgChanges_(before, after) {
  var out = [];
  var b = before || {}, a = after || {};
  ['rate_c', 'park_cap', 'meal_amt', 'meal_min_h', 'deadline_days'].forEach(function (k) {
    if (b[k] !== a[k]) out.push({ field: k, from: b[k] === undefined ? '' : (k === 'rate_c' ? apvTravelFmtRate_(b[k]) : String(b[k])), to: k === 'rate_c' ? apvTravelFmtRate_(a[k]) : String(a[k]) });
  });
  // 住宿每晚上限：舊版本沒有這欄＝1,200，所以「沒有 → 1,200」不算改動（沒改就存不出新版本、紀錄也不會多一列）
  if (apvTravelStayCapOf_(b) !== apvTravelStayCapOf_(a)) out.push({ field: 'stay_cap', from: String(apvTravelStayCapOf_(b)), to: String(apvTravelStayCapOf_(a)) });
  var bk = Array.isArray(b.nomeal_keys) ? b.nomeal_keys : [], ak = Array.isArray(a.nomeal_keys) ? a.nomeal_keys : [];
  if (JSON.stringify(bk) !== JSON.stringify(ak)) out.push({ field: 'nomeal_keys', from: bk.join('、'), to: ak.join('、') });
  var bl = Array.isArray(b.landmarks) ? b.landmarks : [], al = Array.isArray(a.landmarks) ? a.landmarks : [];
  if (JSON.stringify(bl) !== JSON.stringify(al)) {
    var bm = {}, am = {};
    bl.forEach(function (l) { bm[l.id] = l; });
    al.forEach(function (l) { am[l.id] = l; });
    var added = al.filter(function (l) { return !bm[l.id]; }).length;
    var removed = bl.filter(function (l) { return !am[l.id]; }).length;
    var changed = al.filter(function (l) { return bm[l.id] && JSON.stringify(bm[l.id]) !== JSON.stringify(l); }).length;
    out.push({ field: 'landmarks', from: '共 ' + bl.length + ' 筆', to: '共 ' + al.length + ' 筆（新增 ' + added + '、刪除 ' + removed + '、改動 ' + changed + '）' });
  }
  return out;
}

/** action apvTravelCfgGet：已登入就能讀（同仁看費率與地標名稱；座標與修改紀錄只給 admin） */
function handleApvTravelCfgGet_(token) {
  var c = apvEnter_(token);
  if (!c.ok) return c;
  if (!apvTravelReady_()) return apvTravelNotReady_();
  var rows = apvTravelCfgRows_();
  var snap = apvTravelCfgNow_();
  if (!snap.ok) return apvFail_('bad_request', snap.errors[0].msg);
  var cfg = snap.cfg;
  var lms = rows.list.length && rows.list[rows.list.length - 1].cfg && Array.isArray(rows.list[rows.list.length - 1].cfg.landmarks) ? rows.list[rows.list.length - 1].cfg.landmarks : [];
  var data = {
    on: apvTravelOn_(), stay_on: apvTravelStayOn_(), ver: cfg.ver,
    cfg: { ver: cfg.ver, rate_c: cfg.rate_c, rate: cfg.rate_c / 100, park_cap: cfg.park_cap, meal_amt: cfg.meal_amt, meal_min_h: cfg.meal_min_h,
      deadline_days: cfg.deadline_days, nomeal_keys: cfg.nomeal_keys, fare_ver: cfg.fare_ver, stay_cap: apvTravelStayCapOf_(cfg) },
    landmarks: c.isAdmin
      ? lms.map(function (l) { return { id: l.id, name: l.name, lat: l.lat, lng: l.lng, on: l.on !== false }; })
      : lms.filter(function (l) { return l.on !== false; }).map(function (l) { return { id: l.id, name: l.name }; }),
    stations: APV_TRA_STATIONS, fare_ver: APV_TRA_FARE_VER
  };
  if (c.isAdmin) {
    var list = rows.list || [];
    var def = Object.assign({}, APV_TRAVEL_CFG_DEFAULT);
    data.log = list.map(function (v, i) {
      var prev = i ? list[i - 1].cfg : def;
      return { ver: v.ver, at: v.at, by: v.by, by_name: apvName_(c, v.by), changes: apvTravelCfgChanges_(prev, v.cfg) };
    }).reverse().slice(0, 20);
  }
  return { ok: true, data: data };
}

/** action apvTravelCfgSave {expected_ver, cfg}：只有 role admin；驗證用 apvTravelCfgNorm_；只附加一列（不改舊列），舊單不受影響 */
function handleApvTravelCfgSave_(token, payload) {
  var c = apvEnter_(token);
  if (!c.ok) return c;
  if (!c.isAdmin) return apvForbidden_('只有系統管理者可以修改差旅設定');
  if (!apvTravelReady_()) return apvTravelNotReady_();
  payload = payload || {};
  if (typeof payload.expected_ver !== 'number' || !isFinite(payload.expected_ver) || Math.floor(payload.expected_ver) !== payload.expected_ver || payload.expected_ver < 0) return apvFail_('bad_request', '缺少 expected_ver');
  if (!payload.cfg || typeof payload.cfg !== 'object' || Array.isArray(payload.cfg)) return apvFail_('bad_request', '缺少 cfg');
  var rows = apvTravelCfgRows_();
  if (rows.bad) return apvFail_('bad_request', '差旅設定表有版本號看不懂的列，請先處理');
  var last = rows.list.length ? rows.list[rows.list.length - 1] : null;
  var curVer = last ? last.ver : 0;
  if (curVer !== payload.expected_ver) return apvFail_('conflict', '差旅設定剛被別人改過，請重新整理再改');
  var cur = last ? last.cfg : APV_TRAVEL_CFG_DEFAULT;
  var raw = Object.assign({}, payload.cfg);
  if (raw.rate === undefined && raw.rate_c !== undefined) {   // 前端設定頁送 rate_c（元×100 的整數）；apvTravelCfgNorm_ 吃 rate（元）
    if (typeof raw.rate_c !== 'number' || !isFinite(raw.rate_c) || Math.floor(raw.rate_c) !== raw.rate_c) return apvFail_('bad_request', '每公里費率格式不對');
    raw.rate = raw.rate_c / 100;
  }
  // 地標代號：沿用現有的；沒有或不認得（前端暫時代號）的一律由後端新編（歷史上用過的代號不重用，舊查詢紀錄的 lm: 鍵才不會指到別的地標）
  var known = {}, usedMax = 0;
  rows.list.forEach(function (v) {
    ((v.cfg && Array.isArray(v.cfg.landmarks)) ? v.cfg.landmarks : []).forEach(function (l) {
      var m = /^LM(\d+)$/.exec(String(l && l.id));
      if (m && Number(m[1]) > usedMax) usedMax = Number(m[1]);
    });
  });
  ((cur && Array.isArray(cur.landmarks)) ? cur.landmarks : []).forEach(function (l) { if (l && l.id) known[String(l.id)] = true; });
  if (Array.isArray(raw.landmarks)) {
    raw.landmarks = raw.landmarks.map(function (l) {
      if (!l || typeof l !== 'object') return l;
      var o = Object.assign({}, l);
      if (!(o.id && known[String(o.id)])) o.id = '';
      return o;
    });
  }
  var n = apvTravelCfgNorm_(raw);
  if (!n.ok) { var fl = apvFail_('bad_request', n.errors[0].msg); fl.errors = n.errors; return fl; }
  if (n.cfg.stay_cap === undefined && apvTravelHas_(cur, 'stay_cap')) n.cfg.stay_cap = cur.stay_cap;     // 舊前端沒帶住宿上限：沿用目前版本的值，不要存成「沒有」而悄悄回到 1,200
  n.cfg.landmarks.forEach(function (l) { if (!l.id) { usedMax++; l.id = 'LM' + (usedMax < 100 ? ('00' + usedMax).slice(-3) : String(usedMax)); } });
  if (!apvTravelCfgChanges_(cur, n.cfg).length) return apvFail_('bad_request', '設定沒有改動');
  var json = JSON.stringify(n.cfg);
  if (json.length > 45000) return apvFail_('bad_request', '設定太大（地標太多）');
  var ver = curVer + 1;
  apvAppendObj_(APV_SHEET_TCFG, APV_TCFG_HEADERS, { ver: ver, cfg_json: json, updated_at: c.now, updated_by: c.actor });
  return { ok: true, data: { ver: ver } };
}

// ---- jobs 專用（mini apv-travel.js 經 runGas 呼叫；結尾底線、不進 Code.gs 分派表）----

/** token → {ok, emp, accounts:[{store, emp_id}]}：只回「本人」已確認的打卡帳號對照（含已停用名冊列，過去的出差單仍要查得到） */
function apvTravelAuth_(token) {
  var c = apvEnter_(token);
  if (!c.ok) return { ok: false, error: c.error };
  if (!c.me || !c.me.opened) return { ok: false, error: 'forbidden' };
  var accounts = clkConfirmedOf_(clkMaps_(), c.me.emp).map(function (m) { return { store: m.store_code, emp_id: m.emp_id }; });
  return { ok: true, emp: c.me.emp, accounts: accounts };
}

function apvTravelEmpOk_(emp) { return typeof emp === 'string' && STF_EMP_RE.test(emp); }
function apvTravelIsoOrNull_(v) {
  if (v === null || v === undefined || v === '') return null;
  var t = typeof v === 'number' ? v : (typeof v === 'string' ? Date.parse(v) : NaN);
  return isFinite(t) && t > 0 ? new Date(t).toISOString() : false;
}

/** 出差單快照寫入：days＝[{date, fetched_at, state, fresh_at, rows}]，每人每天一列 upsert。回 {ok, written} */
function apvTravelSnapPut_(emp, days) {
  return apvWithLock_(function () {
    if (!apvTravelReady_()) return apvTravelNotReady_();
    var e = stfNormEmp_(emp);
    if (!apvTravelEmpOk_(e)) return apvFail_('bad_request', 'emp 格式錯誤');
    if (!Array.isArray(days) || days.length < 1 || days.length > 31) return apvFail_('bad_request', 'days 要 1–31 天');
    var clean = [];
    for (var i = 0; i < days.length; i++) {
      var d = days[i];
      if (!d || typeof d !== 'object' || typeof d.date !== 'string' || !apvDateOk_(d.date)) return apvFail_('bad_request', '第 ' + (i + 1) + ' 天日期格式錯誤');
      if (APV_TRAVEL_SNAP_STATES.indexOf(d.state) === -1) return apvFail_('bad_request', '第 ' + (i + 1) + ' 天 state 不合法');
      var fa = apvTravelIsoOrNull_(d.fetched_at), fr = apvTravelIsoOrNull_(d.fresh_at);
      if (!fa || fr === false) return apvFail_('bad_request', '第 ' + (i + 1) + ' 天時間格式錯誤');
      var rows = d.rows === undefined || d.rows === null ? [] : d.rows;
      if (!Array.isArray(rows) || rows.length > 20) return apvFail_('bad_request', '第 ' + (i + 1) + ' 天 rows 格式錯誤');
      var rj = JSON.stringify(rows);
      if (rj.length > 30000) return apvFail_('bad_request', '第 ' + (i + 1) + ' 天出差單內容太長');
      clean.push({ emp: e, date: d.date, fetched_at: fa, state: d.state, fresh_at: fr || '', rows_json: rj });
    }
    var have = {};
    apvRows_(APV_SHEET_TSNAP, APV_TSNAP_HEADERS).forEach(function (r) { have[apvStr_(r.o.emp).toUpperCase() + '#' + apvStr_(r.o.date)] = r.row; });
    clean.forEach(function (o) {
      var key = o.emp + '#' + o.date;
      if (have[key]) apvPutRow_(APV_SHEET_TSNAP, APV_TSNAP_HEADERS, have[key], o);
      else apvAppendObj_(APV_SHEET_TSNAP, APV_TSNAP_HEADERS, o);
    });
    return { ok: true, written: clean.length };
  });
}

function apvTravelRtKey_(a, b) { return 'rt|' + Number(a.lat).toFixed(5) + ',' + Number(a.lng).toFixed(5) + '|' + Number(b.lat).toFixed(5) + ',' + Number(b.lng).toFixed(5); }

/**
 * 查距離前的準備（Node 呼叫）：驗 token（本人、已開通）、把起訖點換成比對鍵（apvTravelPlaceKey_，A1 靠它確認起訖沒被改過）、
 * 地標換座標、讀座標快取。回 {ok, emp, from:{key,text,lat?,lng?,label?}, to:{…}, cached_meters?}
 */
function apvTravelGeoPrep_(token, from, to) {
  var c = apvEnter_(token);
  if (!c.ok) return { ok: false, error: c.error };
  if (!c.me || !c.me.opened) return { ok: false, error: 'forbidden' };
  if (!apvTravelReady_()) return apvTravelNotReady_();
  var lms = apvTravelLandmarks_();
  var cache = apvRows_(APV_SHEET_GEOCACHE, APV_GEOCACHE_HEADERS);
  var side = function (p) {
    var key = apvTravelPlaceKey_(p);
    if (!key) return null;
    var o = { key: key, text: '' };
    var xy = apvTravelKeyCoord_(key, lms, cache);
    if (key.indexOf('lm:') === 0) {
      if (!xy) return null;
      o.text = xy.label; o.lat = xy.lat; o.lng = xy.lng; o.label = xy.label;
    } else {
      o.text = String(p.text).trim();
      if (xy) { o.lat = xy.lat; o.lng = xy.lng; o.label = xy.label; }
    }
    return o;
  };
  var A = side(from), B = side(to);
  if (!A || !B) return { ok: false, error: 'bad_request', message: '起點或終點不合格（要填地址或選啟用中的地標）' };
  var out = { ok: true, emp: c.me.emp, from: A, to: B };
  if (A.lat !== undefined && B.lat !== undefined) {
    var cm = apvTravelRtCached_(A, B, cache, c.now);
    if (cm !== null) out.cached_meters = cm;
  }
  return out;
}

/** 起訖鍵 → 座標 {lat, lng, label}：地標用最新設定（停用、沒座標＝null）、地址用座標快取 kind=pt（同鍵最後一列）；沒有回 null。
 *  查距離前準備（GeoPrep）與手填前提（apvTravelGeosFor_）共用，兩邊「查得到」的判斷才會一致（2026-12-14） */
function apvTravelKeyCoord_(key, lms, cache) {
  key = String(key || '');
  if (key.indexOf('lm:') === 0) {
    var id = key.slice(3), hit = null;
    (lms || []).forEach(function (l) { if (l && String(l.id) === id) hit = l; });
    if (!hit || hit.on === false || !isFinite(Number(hit.lat)) || !isFinite(Number(hit.lng))) return null;
    return { lat: Number(hit.lat), lng: Number(hit.lng), label: String(hit.name || '') };
  }
  if (key.indexOf('t:') !== 0) return null;
  var o = null;
  (cache || []).forEach(function (r) {
    if (apvStr_(r.o.kind) !== 'pt' || apvStr_(r.o.key) !== key) return;
    var v = apvParseJson_(apvStr_(r.o.value_json), null);
    if (v && isFinite(Number(v.lat)) && isFinite(Number(v.lng))) o = { lat: Number(v.lat), lng: Number(v.lng), label: String(v.label || '') };
  });
  return o;
}
/** 座標對快取 kind=rt（單向、365 天內、同鍵最後一列）→ 公尺；沒有回 null */
function apvTravelRtCached_(A, B, cache, now) {
  var rk = apvTravelRtKey_(A, B), m = null;
  (cache || []).forEach(function (r) {
    if (apvStr_(r.o.kind) !== 'rt' || apvStr_(r.o.key) !== rk) return;
    var at = Date.parse(apvStr_(r.o.at));
    var v = apvParseJson_(apvStr_(r.o.value_json), null);
    if (isFinite(at) && now - at <= APV_TRAVEL_RT_KEEP_MS && v && isFinite(Number(v.meters)) && Number(v.meters) >= 0) m = Number(v.meters);
  });
  return m;
}

/**
 * 寫地圖查詢紀錄與快取（Node 呼叫）：rec＝{at, from_text, to_text, from_key, to_key, from_label, to_label, meters, status, err}（owner 用 emp、id 由這裡產）。
 * 鍵必須是 apvTravelPlaceKey_ 產生的樣子（文字鍵要跟文字對得上）。回 {ok, id}
 */
function apvTravelGeoPut_(emp, rec, cacheRows) {
  return apvWithLock_(function () {
    if (!apvTravelReady_()) return apvTravelNotReady_();
    var e = stfNormEmp_(emp);
    if (!apvTravelEmpOk_(e)) return apvFail_('bad_request', 'emp 格式錯誤');
    if (!rec || typeof rec !== 'object') return apvFail_('bad_request', 'rec 格式錯誤');
    if (APV_TRAVEL_GEO_STATUS.indexOf(rec.status) === -1) return apvFail_('bad_request', 'status 不合法');
    var keyOk = function (key, text) {
      if (typeof key !== 'string' || key.length > 200) return false;
      if (key.indexOf('lm:') === 0) return /^lm:[\w-]{1,40}$/.test(key);
      return key.indexOf('t:') === 0 && key === apvTravelPlaceKey_({ text: String(text == null ? '' : text) });
    };
    if (!keyOk(rec.from_key, rec.from_text) || !keyOk(rec.to_key, rec.to_text)) return apvFail_('bad_request', '起訖鍵不合格');
    var meters = '';
    if (rec.status === 'ok') {
      meters = Number(rec.meters);
      if (!isFinite(meters) || meters <= 0 || meters > 3000000) return apvFail_('bad_request', 'meters 不合法');
    }
    var at = apvTravelIsoOrNull_(rec.at);
    if (at === false) return apvFail_('bad_request', 'at 格式錯誤');
    var cut = function (v, n) { return String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').slice(0, n); };
    var ids = {};
    apvRows_(APV_SHEET_GEO, APV_GEO_HEADERS).forEach(function (r) { ids[apvStr_(r.o.id)] = 1; });
    var id = '';
    for (var tries = 0; tries < 20 && !id; tries++) {
      var s = 'G' + Date.now().toString(36).toUpperCase();
      var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
      for (var i = 0; i < 4; i++) s += chars.charAt(Math.floor(Math.random() * chars.length));
      if (!ids[s]) id = s;
    }
    if (!id) return apvFail_('busy', '請再試一次');
    var crows = Array.isArray(cacheRows) ? cacheRows : [];
    if (crows.length > 6) return apvFail_('bad_request', '快取列太多');
    var cleanC = [];
    for (var j = 0; j < crows.length; j++) {
      var cr = crows[j];
      if (!cr || (cr.kind !== 'pt' && cr.kind !== 'rt') || typeof cr.key !== 'string' || !cr.key || cr.key.length > 200 || typeof cr.value_json !== 'string' || cr.value_json.length > 600) return apvFail_('bad_request', '快取列格式錯誤');
      var v = apvParseJson_(cr.value_json, null);
      if (!v || typeof v !== 'object') return apvFail_('bad_request', '快取列內容錯誤');
      if (cr.kind === 'pt' && !(isFinite(Number(v.lat)) && isFinite(Number(v.lng)) && Math.abs(Number(v.lat)) <= 90 && Math.abs(Number(v.lng)) <= 180)) return apvFail_('bad_request', '座標快取內容錯誤');
      if (cr.kind === 'rt' && !(isFinite(Number(v.meters)) && Number(v.meters) >= 0 && Number(v.meters) <= 3000000)) return apvFail_('bad_request', '距離快取內容錯誤');
      var cat = apvTravelIsoOrNull_(cr.at);
      cleanC.push({ key: cr.key, kind: cr.kind, value_json: cr.value_json, at: cat || new Date(apvNow_()).toISOString() });
    }
    apvAppendObj_(APV_SHEET_GEO, APV_GEO_HEADERS, { id: id, owner: e, at: at || new Date(apvNow_()).toISOString(), from_text: cut(rec.from_text, 200), to_text: cut(rec.to_text, 200),
      from_key: rec.from_key, to_key: rec.to_key, from_label: cut(rec.from_label, 200), to_label: cut(rec.to_label, 200), meters: meters, status: rec.status, err: /^[\w.\-]{0,40}$/.test(String(rec.err || '')) ? String(rec.err || '') : 'err' });
    if (cleanC.length) {
      var have = {};
      apvRows_(APV_SHEET_GEOCACHE, APV_GEOCACHE_HEADERS).forEach(function (r) { have[apvStr_(r.o.kind) + '#' + apvStr_(r.o.key)] = r.row; });
      cleanC.forEach(function (o) {
        var k = o.kind + '#' + o.key;
        if (have[k]) apvPutRow_(APV_SHEET_GEOCACHE, APV_GEOCACHE_HEADERS, have[k], o);
        else apvAppendObj_(APV_SHEET_GEOCACHE, APV_GEOCACHE_HEADERS, o);
      });
    }
    return { ok: true, id: id };
  });
}
