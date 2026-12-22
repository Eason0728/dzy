/**
 * MktPlan.gs — 行銷部門「年度計畫」（2026-12-22）
 *
 * 一份計畫＝一個品牌的一個年度（plan_id＝<brand>-<year>）；內容是 12 個月 ×（本月主軸＋四種項目 × W1–W4）。
 * 每一格一列（mkt_plan_cells），有版本號 ver；每次真的改到內容就在 mkt_plan_log 追加一列（只追加，不改不刪）。
 *
 * - 權限（後端每支 action 都驗；admin 全部可看可改）：
 *     platform.mktplan-view  查看
 *     platform.mktplan-edit  編輯（隱含可看）
 *   預設規則（2026-12-22 晚主管定案「預設每個人都看得到、範圍全公司」）：查看碼給全公司（門市含央廚與計時、品牌辦公室、總部各部門），
 *   編輯碼只給 hq/marketing/*。由 admin 按「初始化年度計畫」（mktplanSetup）補進 perm_map（逐條比對、只補沒有的，重按不重複；
 *   在權限設定關掉過的規則列還在（active FALSE），重按也不會打開）。
 * - 文字一律 JSON.stringify 後存（試算表與 Mac mini 的假試算表會把「像數字的字串」變成數字；JSON 字串一定以 " 開頭，也不會被當公式）。
 *   換行統一 LF（CRLF／單獨 CR 都換成 LF）；其餘逐字保留（不去頭尾空白）。每格最多 MKT_TEXT_MAX 字（以 Unicode 字元計，emoji 算 1 字）。
 * - CSV 匯入匯出都在這支後端（mktCsvParse_／mktCsvToCells_／mktCsvBuild_ 是純函式，node 測試直接測）：
 *     匯出：UTF-8 BOM、CRLF、每一欄都加引號；開頭是 = + - @ Tab CR（前面可有任意個 '）的格子，前面多加一個 '（防試算表公式注入）。
 *     匯入：開頭是「一個以上 ' 再接 = + - @ Tab CR」的格子，拿掉最前面那一個 '。兩條規則互為反函數，所以匯出再匯入逐字相同，
 *           原本就以 ' 開頭的字串（例如 '=abc）也能往返。
 * - 寫入自己上鎖（mktWithLock_），刻意不列 Code.gs MUTATING_ACTIONS（同 Inspect.gs、Eval.gs）。
 * - 匯入：mode preview 只算差異不寫；mode commit 要帶 preview 回的每一格版本（expected），任一格對不上整批拒絕、一格都不寫。
 */

var MKT_PLANS_SHEET = 'mkt_plans';
var MKT_PLANS_H = ['plan_id', 'brand', 'year', 'created_by', 'created_at'];
var MKT_CELLS_SHEET = 'mkt_plan_cells';
var MKT_CELLS_H = ['plan_id', 'month', 'kind', 'week', 'text_json', 'ver', 'updated_by', 'updated_at'];
var MKT_LOG_SHEET = 'mkt_plan_log';
var MKT_LOG_H = ['plan_id', 'month', 'kind', 'week', 'before_json', 'after_json', 'by', 'at', 'via'];

var MKT_PERM_VIEW = 'platform.mktplan-view';
var MKT_PERM_EDIT = 'platform.mktplan-edit';
// 預設規則：[ladder, dept, title, perm]。前兩條＝第一版（行銷部全部職稱可看可改），順序與內容不改。
// 後三條＝全公司查看（2026-12-22 晚主管定案）：perm_map 沒有「全部階梯」的寫法（Perms.gs permCompute_ 的 ladder 要完全相等；
// permValidateRule_ 只收 PERM_LADDERS 裡的值），所以照 PERM_LADDERS 每個階梯各一條「不分部門、全部職稱」（同權限設定畫面「其他」群組的 store||*、hq||*）。
// ⚠ Perms.gs PERM_LADDERS 將來多一個階梯，這裡要跟著補一條（test/mktplan.mock.test.mjs 1k2 會紅），admin 再按一次初始化才會補進正式 perm_map。
// 不在這裡用 PERM_LADDERS 動態產生：Apps Script 各檔頂層的載入順序不保證，MktPlan.gs 可能比 Perms.gs 先跑。
var MKT_PERM_DEFAULT_RULES = [['hq', 'marketing', '*', MKT_PERM_VIEW], ['hq', 'marketing', '*', MKT_PERM_EDIT],
  ['store', '', '*', MKT_PERM_VIEW], ['office', '', '*', MKT_PERM_VIEW], ['hq', '', '*', MKT_PERM_VIEW]];

var MKT_BRANDS = ['mzt', 'mala', 'yiwu'];
var MKT_YEAR_MIN = 2024;
var MKT_YEAR_MAX = 2100;
var MKT_ROW_KINDS = ['event', 'exec', 'collab', 'note'];   // 每月四列的順序（CSV 與畫面同序）
var MKT_KIND_LABELS = { theme: '本月主軸', event: '檔期／新品', exec: '執行細節', collab: '聯名進度', note: '備註' };
// 匯入時「項目」欄可接受的寫法（比對前去掉所有空白、英文轉小寫）
var MKT_KIND_ALIASES = {
  event: ['檔期／新品', '檔期/新品', '活動', '行銷活動', '活動企劃', 'event'],
  exec: ['執行細節', '執行', '執行項目', '執行事項', '執行內容', 'exec'],
  collab: ['聯名進度', '聯名', '聯名合作', '異業合作', '合作', 'collab'],
  note: ['備註', '其他', '備忘', 'note']
};
var MKT_TEXT_MAX = 2000;
var MKT_HISTORY_MAX = 50;
var MKT_CSV_MAX_BYTES = 180 * 1024;   // 平台 /api 請求本文上限 256KB，留空間給 JSON 跳脫
var MKT_CSV_MAX_RECORDS = 1000;
var MKT_CSV_HEADER = ['月份', '本月主軸', '項目', 'W1', 'W2', 'W3', 'W4'];
var MKT_CSV_TRIGGER_RE = /^'*[=+\-@\t\r]/;   // 匯出時要加 ' 的開頭
var MKT_CSV_UNESC_RE = /^'+[=+\-@\t\r]/;     // 匯入時要拿掉一個 ' 的開頭（上面那條加了 ' 之後的樣子）

// ============================================================
// 小工具
// ============================================================

function mktFail_(error, message, extra) {
  var o = { ok: false, error: error, message: message || '' };
  if (extra) Object.keys(extra).forEach(function (k) { o[k] = extra[k]; });
  return o;
}
function mktStr_(v) { return (v === undefined || v === null) ? '' : String(v).trim(); }
function mktNow_() { return new Date().toISOString(); }
/** 換行統一 LF；其餘逐字保留 */
function mktNorm_(s) { return String(s).replace(/\r\n?/g, '\n'); }
/** 字數：以 Unicode 字元計（emoji 等代理對算 1 字） */
function mktLen_(s) { return String(s).replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, '_').length; }
/** 存進試算表的 JSON 欄位讀回成字串；非 JSON（有人手改）就照原值轉字串 */
function mktJsonText_(v) {
  if (v === undefined || v === null || v === '') return '';
  if (typeof v !== 'string') return String(v);
  try { var p = JSON.parse(v); return typeof p === 'string' ? p : String(v); } catch (e) { return v; }
}
/** 整數：number 或純數字字串；其他回 null */
function mktInt_(v) {
  if (typeof v === 'number') return (isFinite(v) && v % 1 === 0) ? v : null;
  var s = mktStr_(v);
  return /^-?\d{1,9}$/.test(s) ? Number(s) : null;
}
function mktKey_(m, kind, w) { return m + '|' + kind + '|' + w; }

/** 檢查一格的位置：month 1–12；kind theme（week 0）或四種項目（week 1–4）。回 {month, kind, week} 或 null */
function mktCellPos_(month, kind, week) {
  var m = mktInt_(month), w = mktInt_(week), k = mktStr_(kind);
  if (m === null || m < 1 || m > 12) return null;
  if (k === 'theme') return (w === 0 || (w === null && (week === undefined || week === null || week === ''))) ? { month: m, kind: k, week: 0 } : null;
  if (MKT_ROW_KINDS.indexOf(k) === -1 || w === null || w < 1 || w > 4) return null;
  return { month: m, kind: k, week: w };
}
/** 全年每一格的位置（固定順序：每月 主軸、檔期／新品 W1–W4、執行細節…、聯名進度…、備註…；共 12×17＝204 格） */
function mktAllPos_() {
  var out = [];
  for (var m = 1; m <= 12; m++) {
    out.push({ month: m, kind: 'theme', week: 0 });
    MKT_ROW_KINDS.forEach(function (k) { for (var w = 1; w <= 4; w++) out.push({ month: m, kind: k, week: w }); });
  }
  return out;
}
/** 檢查文字：要是字串；換行轉 LF；超過上限回錯 */
function mktCleanText_(v) {
  if (typeof v !== 'string') return mktFail_('bad_request', '內容格式錯誤');
  var t = mktNorm_(v);
  if (mktLen_(t) > MKT_TEXT_MAX) return mktFail_('too_long', '每一格最多 ' + MKT_TEXT_MAX + ' 字（目前 ' + mktLen_(t) + ' 字）');
  return { ok: true, text: t };
}

function mktWithLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return mktFail_('busy', '系統忙碌中，請稍後再試');
  try { return fn(); } finally { lock.releaseLock(); }
}
function mktReady_() { return !!stfSheet_(MKT_PLANS_SHEET) && !!stfSheet_(MKT_CELLS_SHEET) && !!stfSheet_(MKT_LOG_SHEET); }
function mktNotInited_() { return mktFail_('not_inited', '年度計畫還沒初始化，請系統管理者先按「初始化年度計畫」'); }

function mktReadSheet_(name, headers) {
  var sh = stfSheet_(name);
  if (!sh) return [];
  var last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, headers.length).getValues().map(function (v, i) {
    var o = { _row: i + 2 };
    headers.forEach(function (h, j) { o[h] = v[j]; });
    return o;
  });
}
function mktPlanRows_() {
  return mktReadSheet_(MKT_PLANS_SHEET, MKT_PLANS_H).map(function (o) {
    return { _row: o._row, plan_id: mktStr_(o.plan_id), brand: mktStr_(o.brand), year: Number(o.year), created_by: mktStr_(o.created_by), created_at: mktStr_(o.created_at) };
  }).filter(function (o) { return o.plan_id !== ''; });
}
function mktFindPlan_(planId) {
  var hit = null;
  mktPlanRows_().forEach(function (o) { if (o.plan_id === planId) hit = o; });
  return hit;
}
/** 某份計畫目前的每一格：key → {row, month, kind, week, text, ver, updated_by, updated_at}（沒存過的格不在裡面＝空白、ver 0） */
function mktCellMap_(planId) {
  var map = {};
  mktReadSheet_(MKT_CELLS_SHEET, MKT_CELLS_H).forEach(function (o) {
    if (mktStr_(o.plan_id) !== planId) return;
    var p = mktCellPos_(o.month, mktStr_(o.kind), o.week);
    if (!p) return;
    map[mktKey_(p.month, p.kind, p.week)] = {
      row: o._row, month: p.month, kind: p.kind, week: p.week, text: mktJsonText_(o.text_json),
      ver: Number(o.ver) || 0, updated_by: mktStr_(o.updated_by), updated_at: mktStr_(o.updated_at)
    };
  });
  return map;
}
function mktCur_(map, p) {
  return map[mktKey_(p.month, p.kind, p.week)] || { row: 0, month: p.month, kind: p.kind, week: p.week, text: '', ver: 0, updated_by: '', updated_at: '' };
}

// ============================================================
// 脈絡、權限、人名
// ============================================================

/** need：'view'（查看）或 'edit'（編輯）。admin 全部可以；edit 隱含可看 */
function mktEnter_(token, need) {
  var c = apvEnter_(token);
  if (!c.ok) return c;
  c.perms = c.perms || [];
  c.canEdit = c.isAdmin || hasPerm_(c.perms, MKT_PERM_EDIT);
  c.canView = c.canEdit || hasPerm_(c.perms, MKT_PERM_VIEW);
  if (!c.canView) return mktFail_('forbidden', '你沒有年度計畫的權限');
  if (need === 'edit' && !c.canEdit) return mktFail_('forbidden', '你只能查看年度計畫，沒有編輯權限');
  c.actorId = c.me ? c.me.emp : 'U:' + String(c.user.id);
  var cache = {};
  c.nameOf = function (id) {
    id = mktStr_(id);
    if (!id) return '';
    if (Object.prototype.hasOwnProperty.call(cache, id)) return cache[id];
    var n = id;
    if (c.byEmp[id]) n = c.byEmp[id].name || id;
    else if (id.indexOf('U:') === 0) {
      var f = findUserById_(id.slice(2));
      if (f) n = mktStr_(f.values[AUTH_USERS_COL.name]) || id;
    }
    cache[id] = n;
    return n;
  };
  return c;
}

function mktCellOut_(c, cur) {
  return { month: cur.month, kind: cur.kind, week: cur.week, text: cur.text, ver: cur.ver,
    updated_by: cur.updated_by, updated_by_name: c.nameOf(cur.updated_by), updated_at: cur.updated_at };
}
function mktBrandName_(c, b) { return (c.org.brand && c.org.brand[b] && c.org.brand[b].name) || b; }
function mktPlanOut_(c, p, map) {
  var out = { plan_id: p.plan_id, brand: p.brand, brand_name: mktBrandName_(c, p.brand), year: p.year,
    created_by: p.created_by, created_by_name: c.nameOf(p.created_by), created_at: p.created_at };
  if (map) out.filled = Object.keys(map).filter(function (k) { return map[k].text !== ''; }).length;
  return out;
}
function mktPlanIdOf_(payload) { return mktStr_(payload && payload.plan_id); }

// ============================================================
// 讀取
// ============================================================

/** 能不能用、有哪些計畫。不需要 ready（沒初始化回 ready:false，前端顯示「未初始化」） */
function handleMktplanMeta_(token) {
  var c = mktEnter_(token, 'view');
  if (!c.ok) return c;
  var ready = mktReady_();
  var plans = [];
  if (ready) {
    var cells = mktReadSheet_(MKT_CELLS_SHEET, MKT_CELLS_H);
    var filled = {};
    cells.forEach(function (o) { var id = mktStr_(o.plan_id); if (mktJsonText_(o.text_json) !== '') filled[id] = (filled[id] || 0) + 1; });
    plans = mktPlanRows_().map(function (p) { var o = mktPlanOut_(c, p, null); o.filled = filled[p.plan_id] || 0; return o; });
    plans.sort(function (a, b) { return (b.year - a.year) || (MKT_BRANDS.indexOf(a.brand) - MKT_BRANDS.indexOf(b.brand)); });
  }
  return { ok: true, data: {
    ready: ready, is_admin: c.isAdmin, can_view: c.canView, can_edit: c.canEdit,
    brands: MKT_BRANDS.map(function (b) { return { brand: b, brand_name: mktBrandName_(c, b) }; }),
    kinds: ['theme'].concat(MKT_ROW_KINDS).map(function (k) { return { kind: k, label: MKT_KIND_LABELS[k] }; }),
    limits: { text_max: MKT_TEXT_MAX, history_max: MKT_HISTORY_MAX, year_min: MKT_YEAR_MIN, year_max: MKT_YEAR_MAX, csv_max_bytes: MKT_CSV_MAX_BYTES },
    plans: plans
  } };
}

/** 一份計畫的全部 204 格（沒存過的格 text ''、ver 0）。payload {plan_id, format?:'csv'}；format csv 另回 csv 字串與檔名 */
function handleMktplanGet_(token, payload) {
  var c = mktEnter_(token, 'view');
  if (!c.ok) return c;
  if (!mktReady_()) return mktNotInited_();
  var plan = mktFindPlan_(mktPlanIdOf_(payload));
  if (!plan) return mktFail_('not_found', '找不到這份年度計畫');
  var map = mktCellMap_(plan.plan_id);
  var data = {
    plan: mktPlanOut_(c, plan, map),
    cells: mktAllPos_().map(function (p) { return mktCellOut_(c, mktCur_(map, p)); })
  };
  if (mktStr_(payload && payload.format) === 'csv') {
    var texts = {};
    Object.keys(map).forEach(function (k) { texts[k] = map[k].text; });
    data.csv = mktCsvBuild_(texts);
    data.filename = '年度計畫-' + mktBrandName_(c, plan.brand) + '-' + plan.year + '.csv';
  }
  return { ok: true, data: data };
}

/** 單格修改紀錄（新到舊，最多 MKT_HISTORY_MAX 筆）。payload {plan_id, month, kind, week} */
function handleMktplanHistory_(token, payload) {
  var c = mktEnter_(token, 'view');
  if (!c.ok) return c;
  if (!mktReady_()) return mktNotInited_();
  payload = payload || {};
  var p = mktCellPos_(payload.month, payload.kind, payload.week);
  if (!p) return mktFail_('bad_request', '格子位置錯誤');
  var plan = mktFindPlan_(mktPlanIdOf_(payload));
  if (!plan) return mktFail_('not_found', '找不到這份年度計畫');
  var hits = mktReadSheet_(MKT_LOG_SHEET, MKT_LOG_H).filter(function (o) {
    if (mktStr_(o.plan_id) !== plan.plan_id) return false;
    var q = mktCellPos_(o.month, mktStr_(o.kind), o.week);
    return !!q && q.month === p.month && q.kind === p.kind && q.week === p.week;
  });
  var items = hits.slice(-MKT_HISTORY_MAX).reverse().map(function (o) {
    return { before: mktJsonText_(o.before_json), after: mktJsonText_(o.after_json), by: mktStr_(o.by), by_name: c.nameOf(o.by),
      at: mktStr_(o.at), via: mktStr_(o.via) };
  });
  return { ok: true, data: { month: p.month, kind: p.kind, week: p.week, items: items, total: hits.length, more: hits.length > MKT_HISTORY_MAX } };
}

// ============================================================
// 寫入
// ============================================================

/** 建三個分頁（已有就只檢查表頭）＋ perm_map 補預設規則。只有 role admin。回 {created:[分頁], permAdded:[規則編號]} */
function setupMktPlan(auth) {
  var ss = SpreadsheetApp.getActive();
  var created = [];
  [[MKT_PLANS_SHEET, MKT_PLANS_H], [MKT_CELLS_SHEET, MKT_CELLS_H], [MKT_LOG_SHEET, MKT_LOG_H]].forEach(function (d) {
    if (!ss.getSheetByName(d[0])) created.push(d[0]);
    stfEnsureSheet_(ss, d[0], d[1], []);
  });
  return { created: created, permAdded: mktPermSeed_(auth) };
}
/** 同 Inspect.gs inspPermSeed_：逐條比對 ladder|dept|title|perm，只補 perm_map 還沒有的那幾條（不看 active：權限設定關掉的列仍算「有」，不會被重新打開）；
 *  既有列一律不改。perm 表沒初始化就略過 */
function mktPermSeed_(auth) {
  var ss = SpreadsheetApp.getActive();
  var t = permReadTable_(ss, PERM_SHEET_MAP, PERM_MAP_HEADERS);
  if (t.missing || t.mismatch) return [];
  var have = {};
  t.rows.forEach(function (r) { have[[permStr_(r[1]), permStr_(r[2]), permStr_(r[3]), permStr_(r[4])].join('|')] = true; });
  var next = permAcNextId_(t.rows, 'R');
  var now = permNowText_(), by = permAuthId_(auth) || 'system';
  var rows = [], ids = [];
  MKT_PERM_DEFAULT_RULES.forEach(function (r) {
    if (have[r.join('|')]) return;
    var rid = next();
    ids.push(rid);
    rows.push([rid, r[0], r[1], r[2], r[3], 'TRUE', now, by]);
  });
  if (rows.length) {
    var sh = ss.getSheetByName(PERM_SHEET_MAP);
    sh.getRange(sh.getLastRow() + 1, 1, rows.length, PERM_MAP_HEADERS.length).setValues(rows);
    stfLog_('', 'perm_map_seed', by, ids.join(','));
  }
  return ids;
}
function handleMktplanSetup_(token) {
  var sess = authResolveSession_(token);
  if (!sess.ok) return mktFail_('unauthorized', sess.error);
  if (String(sess.user.role) !== 'admin') return mktFail_('forbidden', '只有系統管理者可以初始化');
  return mktWithLock_(function () {
    try { return { ok: true, data: setupMktPlan(sess.user) }; } catch (e) { return mktFail_('bad_request', String(e && e.message || e)); }
  });
}

/** 新增一份計畫。payload {brand, year} */
function handleMktplanCreate_(token, payload) {
  var c = mktEnter_(token, 'edit');
  if (!c.ok) return c;
  if (!mktReady_()) return mktNotInited_();
  payload = payload || {};
  var brand = mktStr_(payload.brand);
  if (MKT_BRANDS.indexOf(brand) === -1) return mktFail_('bad_request', '品牌錯誤');
  var year = mktInt_(payload.year);
  if (year === null || year < MKT_YEAR_MIN || year > MKT_YEAR_MAX) return mktFail_('bad_request', '年度要在 ' + MKT_YEAR_MIN + '～' + MKT_YEAR_MAX);
  var planId = brand + '-' + year;
  return mktWithLock_(function () {
    if (mktFindPlan_(planId)) return mktFail_('exists', '這個品牌的 ' + year + ' 年度計畫已經有了', { plan_id: planId });
    var row = { plan_id: planId, brand: brand, year: year, created_by: c.actorId, created_at: mktNow_() };
    stfAppendBlock_(MKT_PLANS_SHEET, [MKT_PLANS_H.map(function (h) { return row[h]; })], MKT_PLANS_H.length, true);
    stfLog_('', 'mktplan_create', c.actorId, planId);
    return { ok: true, data: { plan: mktPlanOut_(c, { plan_id: planId, brand: brand, year: year, created_by: c.actorId, created_at: row.created_at }, {}) } };
  });
}

/**
 * 寫入一批格子（已在鎖內、已驗過版本）：格子表整塊一次 setValues（新格接在後面），再一次追加紀錄。
 * changes：[{pos, cur, text}]；回寫入後的 cur 陣列
 */
function mktWriteCells_(planId, changes, actor, via) {
  if (!changes.length) return [];
  var at = mktNow_();
  var sh = stfSheet_(MKT_CELLS_SHEET);
  var last = sh.getLastRow();
  var vals = last >= 2 ? sh.getRange(2, 1, last - 1, MKT_CELLS_H.length).getValues() : [];
  var logs = [], out = [];
  changes.forEach(function (ch) {
    var p = ch.pos, ver = ch.cur.ver + 1;
    var row = [planId, p.month, p.kind, p.week, JSON.stringify(ch.text), ver, actor, at];
    if (ch.cur.row) vals[ch.cur.row - 2] = row; else vals.push(row);
    logs.push([planId, p.month, p.kind, p.week, JSON.stringify(ch.cur.text), JSON.stringify(ch.text), actor, at, via]);
    out.push({ row: 0, month: p.month, kind: p.kind, week: p.week, text: ch.text, ver: ver, updated_by: actor, updated_at: at });
  });
  if (changes.length === 1 && changes[0].cur.row) {
    var r1 = sh.getRange(changes[0].cur.row, 1, 1, MKT_CELLS_H.length);
    r1.setNumberFormat('@');
    r1.setValues([vals[changes[0].cur.row - 2]]);
  } else if (changes.length === 1) {
    stfAppendBlock_(MKT_CELLS_SHEET, [vals[vals.length - 1]], MKT_CELLS_H.length, true);
  } else {
    var rg = sh.getRange(2, 1, vals.length, MKT_CELLS_H.length);
    rg.setNumberFormat('@');
    rg.setValues(vals);
  }
  stfAppendBlock_(MKT_LOG_SHEET, logs, MKT_LOG_H.length, true);
  return out;
}

/**
 * 存一格。payload {plan_id, month, kind, week, text, expected_ver}
 * 內容跟目前一樣 → 不增版、不寫紀錄（changed:false，回目前那格）。
 * 內容不同且 expected_ver ≠ 目前版本 → conflict（回目前內容、版本、誰改的）；要覆蓋就拿 current.ver 當 expected_ver 再送一次。
 */
function handleMktplanCellSave_(token, payload) {
  var c = mktEnter_(token, 'edit');
  if (!c.ok) return c;
  if (!mktReady_()) return mktNotInited_();
  payload = payload || {};
  var p = mktCellPos_(payload.month, payload.kind, payload.week);
  if (!p) return mktFail_('bad_request', '格子位置錯誤');
  var tc = mktCleanText_(payload.text);
  if (!tc.ok) return tc;
  var exp = mktInt_(payload.expected_ver);
  if (exp === null || exp < 0) return mktFail_('bad_request', '缺少版本號（expected_ver）');
  var planId = mktPlanIdOf_(payload);
  return mktWithLock_(function () {
    if (!mktFindPlan_(planId)) return mktFail_('not_found', '找不到這份年度計畫');
    var cur = mktCur_(mktCellMap_(planId), p);
    if (cur.text === tc.text) return { ok: true, data: { changed: false, cell: mktCellOut_(c, cur) } };
    if (cur.ver !== exp) return mktFail_('conflict', '這一格剛被別人改過', { current: mktCellOut_(c, cur) });
    var done = mktWriteCells_(planId, [{ pos: p, cur: cur, text: tc.text }], c.actorId, 'edit');
    return { ok: true, data: { changed: true, cell: mktCellOut_(c, done[0]) } };
  });
}

/** 比對檔案與目前內容：回 {changes:[{pos, cur, text, op}], same} */
function mktDiff_(fileCells, map) {
  var changes = [], same = 0;
  mktAllPos_().forEach(function (p) {
    var k = mktKey_(p.month, p.kind, p.week);
    if (!Object.prototype.hasOwnProperty.call(fileCells, k)) return;
    var cur = mktCur_(map, p), text = fileCells[k];
    if (cur.text === text) { same++; return; }
    changes.push({ pos: p, cur: cur, text: text, op: cur.text === '' ? 'add' : (text === '' ? 'clear' : 'update') });
  });
  return { changes: changes, same: same };
}

/**
 * CSV 匯入。payload {plan_id, csv, mode:'preview'|'commit', expected?:[{month, kind, week, ver}]}
 * preview：不寫，回新增／修改／清空清單（每格帶目前版本 ver）。
 * commit：重新解析同一份 csv、在鎖內重算差異；expected 要剛好涵蓋每一格要改的格、版本都對上，
 *         任一格不符（別人剛改過、或 preview 之後才有差異的格）→ conflict，整批一格都不寫。
 */
function handleMktplanImport_(token, payload) {
  var c = mktEnter_(token, 'edit');
  if (!c.ok) return c;
  if (!mktReady_()) return mktNotInited_();
  payload = payload || {};
  var mode = mktStr_(payload.mode);
  if (mode !== 'preview' && mode !== 'commit') return mktFail_('bad_request', '匯入模式錯誤');
  if (typeof payload.csv !== 'string' || payload.csv === '') return mktFail_('bad_request', '沒有檔案內容');
  if (mktUtf8Len_(payload.csv) > MKT_CSV_MAX_BYTES) return mktFail_('too_large', '檔案太大（最多 ' + Math.floor(MKT_CSV_MAX_BYTES / 1024) + ' KB）');
  var plan = mktFindPlan_(mktPlanIdOf_(payload));
  if (!plan) return mktFail_('not_found', '找不到這份年度計畫');
  var parsed = mktCsvToCells_(payload.csv, plan.year);
  if (!parsed.ok) return parsed;

  var expMap = null;
  if (mode === 'commit') {
    var exp = payload.expected;
    if (!Array.isArray(exp) || exp.length > 300) return mktFail_('bad_request', '缺少版本清單（expected）');
    expMap = {};
    for (var i = 0; i < exp.length; i++) {
      var e = exp[i] || {};
      var ep = mktCellPos_(e.month, e.kind, e.week);
      var ev = mktInt_(e.ver);
      if (!ep || ev === null || ev < 0) return mktFail_('bad_request', '版本清單格式錯誤');
      var ek = mktKey_(ep.month, ep.kind, ep.week);
      if (Object.prototype.hasOwnProperty.call(expMap, ek)) return mktFail_('bad_request', '版本清單有重複的格子');
      expMap[ek] = { pos: ep, ver: ev };
    }
  }

  var run = function () {
    var map = mktCellMap_(plan.plan_id);
    var d = mktDiff_(parsed.cells, map);
    var counts = { add: 0, update: 0, clear: 0, same: d.same };
    d.changes.forEach(function (ch) { counts[ch.op]++; });
    var changesOut = d.changes.map(function (ch) {
      return { month: ch.pos.month, kind: ch.pos.kind, week: ch.pos.week, op: ch.op, before: ch.cur.text, after: ch.text,
        ver: ch.cur.ver, updated_by: ch.cur.updated_by, updated_by_name: c.nameOf(ch.cur.updated_by), updated_at: ch.cur.updated_at };
    });
    if (mode === 'preview') {
      return { ok: true, data: { mode: 'preview', plan_id: plan.plan_id, rows: parsed.rows, counts: counts, changes: changesOut, missing: parsed.missing } };
    }
    var conflicts = [], changedKeys = {};
    d.changes.forEach(function (ch) {
      var k = mktKey_(ch.pos.month, ch.pos.kind, ch.pos.week);
      changedKeys[k] = true;
      var ex = expMap[k];
      if (!ex) conflicts.push({ month: ch.pos.month, kind: ch.pos.kind, week: ch.pos.week, expected_ver: null, reason: 'not_in_preview', current: mktCellOut_(c, ch.cur) });
      else if (ex.ver !== ch.cur.ver) conflicts.push({ month: ch.pos.month, kind: ch.pos.kind, week: ch.pos.week, expected_ver: ex.ver, reason: 'changed', current: mktCellOut_(c, ch.cur) });
    });
    Object.keys(expMap).forEach(function (k) {
      if (changedKeys[k]) return;
      var cur = mktCur_(map, expMap[k].pos);
      if (cur.ver !== expMap[k].ver) conflicts.push({ month: cur.month, kind: cur.kind, week: cur.week, expected_ver: expMap[k].ver, reason: 'changed', current: mktCellOut_(c, cur) });
    });
    if (conflicts.length) return mktFail_('conflict', '預覽之後有 ' + conflicts.length + ' 格被別人改過，這次匯入整批沒有寫入，請重新預覽', { conflicts: conflicts });
    mktWriteCells_(plan.plan_id, d.changes, c.actorId, 'import');
    if (d.changes.length) stfLog_('', 'mktplan_import', c.actorId, plan.plan_id + ' 新增' + counts.add + ' 修改' + counts.update + ' 清空' + counts.clear);
    return { ok: true, data: { mode: 'commit', plan_id: plan.plan_id, written: d.changes.length, counts: counts } };
  };
  return mode === 'commit' ? mktWithLock_(run) : run();
}

function mktUtf8Len_(s) {
  var n = 0;
  for (var i = 0; i < s.length; i++) {
    var cc = s.charCodeAt(i);
    if (cc < 0x80) n += 1;
    else if (cc < 0x800) n += 2;
    else if (cc >= 0xD800 && cc <= 0xDBFF && i + 1 < s.length) { n += 4; i++; }
    else n += 3;
  }
  return n;
}

// ============================================================
// CSV（純函式）
// ============================================================

/** 匯出：開頭像公式的格子前面加一個 '（MKT_CSV_TRIGGER_RE，含原本就以 ' 開頭再接觸發字元的字串） */
function mktCsvEsc_(s) { return MKT_CSV_TRIGGER_RE.test(s) ? "'" + s : s; }
/** 匯入：mktCsvEsc_ 的反函數 */
function mktCsvUnesc_(s) { return MKT_CSV_UNESC_RE.test(s) ? s.slice(1) : s; }
function mktCsvQuote_(s) { return '"' + String(s).replace(/"/g, '""') + '"'; }

/**
 * 解析 CSV 文字 → {ok:true, records:[{no, f:[欄位…]}]}（no＝第幾列，表頭是第 1 列，跟試算表的列號一樣；引號內換行不算新的一列）
 * 支援 BOM、CRLF／LF／CR、引號內的逗號、換行與 ""。格式錯誤回 {ok:false, error:'csv_invalid', row, message}。
 */
function mktCsvParse_(text) {
  var s = String(text);
  if (s.charCodeAt(0) === 0xFEFF) s = s.slice(1);
  var bad = function (row, msg) { return mktFail_('csv_invalid', '第 ' + row + ' 列：' + msg, { row: row }); };
  if (s.indexOf('�') !== -1) return mktFail_('csv_invalid', '檔案不是 UTF-8 編碼（請在試算表另存成「CSV UTF-8」）', { row: 0 });
  var recs = [], rec = [], field = '', inQ = false, quoted = false, no = 1, n = s.length, i = 0;
  while (i < n) {
    var ch = s.charAt(i);
    if (inQ) {
      if (ch === '"') {
        if (s.charAt(i + 1) === '"') { field += '"'; i += 2; continue; }
        inQ = false; i++;
        if (i < n) {
          var nx = s.charAt(i);
          if (nx !== ',' && nx !== '\n' && nx !== '\r') return bad(no, '引號結束後面還有文字（要整格用引號包起來，格內的 " 要寫成 ""）');
        }
        continue;
      }
      field += ch; i++;
      continue;
    }
    if (ch === '"' && field === '' && !quoted) { inQ = true; quoted = true; i++; continue; }
    if (ch === ',') { rec.push(field); field = ''; quoted = false; i++; continue; }
    if (ch === '\r' || ch === '\n') {
      rec.push(field); recs.push({ no: no, f: rec });
      if (recs.length > MKT_CSV_MAX_RECORDS) return bad(no, '列數太多（最多 ' + MKT_CSV_MAX_RECORDS + ' 列）');
      rec = []; field = ''; quoted = false; no++;
      i += (ch === '\r' && s.charAt(i + 1) === '\n') ? 2 : 1;
      continue;
    }
    field += ch; i++;
  }
  if (inQ) return bad(no, '引號沒有結尾');
  if (field !== '' || quoted || rec.length) { rec.push(field); recs.push({ no: no, f: rec }); }
  return { ok: true, records: recs };
}

function mktCsvKind_(raw) {
  var s = String(raw).replace(/\s+/g, '').toLowerCase();
  var hit = null;
  MKT_ROW_KINDS.forEach(function (k) { if (MKT_KIND_ALIASES[k].indexOf(s) !== -1) hit = k; });
  return hit;
}
var MKT_ZH_MONTH = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10, '十一': 11, '十二': 12 };
/** 月份欄：1、01、1月、2027-01、2027/1、2027年1月、一月…十二月。回 {month} 或 {error} */
function mktCsvMonth_(raw, year) {
  var s = String(raw).replace(/\s+/g, '');
  var m = null, y = null, mm;
  if ((mm = /^(\d{1,2})月?$/.exec(s))) m = Number(mm[1]);
  else if ((mm = /^(\d{4})(?:[-\/.]|年)(\d{1,2})月?$/.exec(s))) { y = Number(mm[1]); m = Number(mm[2]); }
  else if ((mm = /^(十[一二]?|[一二三四五六七八九])月$/.exec(s))) m = MKT_ZH_MONTH[mm[1]];
  if (m === null || m < 1 || m > 12) return { error: '月份「' + String(raw).slice(0, 20) + '」看不懂（例：1月、01、' + year + '-01）' };
  if (y !== null && y !== year) return { error: '月份寫的是 ' + y + ' 年，這份計畫是 ' + year + ' 年' };
  return { month: m };
}

/**
 * CSV 文字 → 各格文字。回 {ok:true, cells:{'月|kind|週': 文字}, rows:資料列數, missing:[{month, kind}]} 或 {ok:false, error:'csv_invalid', row, message}
 * 規則：表頭 月份,本月主軸,項目,W1,W2,W3,W4；月份空白＝沿用上一列；每月每種項目一列，不可重複；
 *       同一個月的「本月主軸」可只寫在一列，也可每列重複寫同一個值（寫了兩種不同的值＝錯）；
 *       整列空白跳過；檔案裡沒有的月份／項目＝不動（列在 missing）。
 */
function mktCsvToCells_(text, year) {
  var p = mktCsvParse_(text);
  if (!p.ok) return p;
  var recs = p.records;
  var bad = function (row, msg) { return mktFail_('csv_invalid', '第 ' + row + ' 列：' + msg, { row: row }); };
  if (!recs.length) return bad(1, '檔案是空的');
  var head = recs[0].f.map(function (x) { return mktStr_(x).toUpperCase(); });
  while (head.length > MKT_CSV_HEADER.length && head[head.length - 1] === '') head.pop();
  if (head.join(',') !== MKT_CSV_HEADER.join(',')) return bad(1, '表頭要是「' + MKT_CSV_HEADER.join(',') + '」');
  var cells = {}, seen = {}, themes = {}, themeRow = {}, cur = null, rows = 0;
  for (var r = 1; r < recs.length; r++) {
    var no = recs[r].no, f = recs[r].f.slice();
    while (f.length < MKT_CSV_HEADER.length) f.push('');
    for (var x = MKT_CSV_HEADER.length; x < f.length; x++) if (mktStr_(f[x]) !== '') return bad(no, '欄位比表頭多（第 ' + (x + 1) + ' 欄有內容）');
    f = f.slice(0, MKT_CSV_HEADER.length);
    if (f.every(function (v) { return mktStr_(v) === ''; })) continue;
    var mRaw = mktStr_(f[0]);
    if (mRaw === '') {
      if (cur === null) return bad(no, '沒有月份');
    } else {
      var mo = mktCsvMonth_(mRaw, year);
      if (mo.error) return bad(no, mo.error);
      cur = mo.month;
    }
    var kRaw = mktStr_(f[2]);
    var vals = [f[1], f[3], f[4], f[5], f[6]].map(function (v) { return mktNorm_(mktCsvUnesc_(v)); });
    if (kRaw === '') {
      if (vals.every(function (v) { return v === ''; })) continue;
      return bad(no, '「項目」是空白（要寫 ' + MKT_ROW_KINDS.map(function (k) { return MKT_KIND_LABELS[k]; }).join('／') + '）');
    }
    var kind = mktCsvKind_(kRaw);
    if (!kind) return bad(no, '項目「' + kRaw.slice(0, 20) + '」不認得（要寫 ' + MKT_ROW_KINDS.map(function (k) { return MKT_KIND_LABELS[k]; }).join('／') + '）');
    var rk = cur + '|' + kind;
    if (seen[rk]) return bad(no, cur + ' 月的「' + MKT_KIND_LABELS[kind] + '」重複（第 ' + seen[rk] + ' 列已經有）');
    seen[rk] = no;
    rows++;
    var theme = vals[0];
    if (mktLen_(theme) > MKT_TEXT_MAX) return bad(no, '「本月主軸」超過 ' + MKT_TEXT_MAX + ' 字');
    if (!Object.prototype.hasOwnProperty.call(themes, cur)) themes[cur] = '';
    if (theme !== '') {
      if (themes[cur] !== '' && themes[cur] !== theme) return bad(no, cur + ' 月的「本月主軸」跟第 ' + themeRow[cur] + ' 列寫的不一樣');
      if (themes[cur] === '') { themes[cur] = theme; themeRow[cur] = no; }
    }
    for (var w = 1; w <= 4; w++) {
      var t = vals[w];
      if (mktLen_(t) > MKT_TEXT_MAX) return bad(no, 'W' + w + ' 超過 ' + MKT_TEXT_MAX + ' 字（' + mktLen_(t) + ' 字）');
      cells[mktKey_(cur, kind, w)] = t;
    }
  }
  Object.keys(themes).forEach(function (m) { cells[mktKey_(Number(m), 'theme', 0)] = themes[m]; });
  var missing = [];
  for (var m2 = 1; m2 <= 12; m2++) MKT_ROW_KINDS.forEach(function (k) { if (!seen[m2 + '|' + k]) missing.push({ month: m2, kind: k }); });
  return { ok: true, cells: cells, rows: rows, missing: missing };
}

/** 各格文字（key → 文字；沒有的格＝空白）→ CSV 文字（UTF-8 BOM、CRLF、每欄加引號、防公式注入）。全年 48 列、主軸只寫在每月第一列 */
function mktCsvBuild_(texts) {
  var get = function (m, k, w) { var v = texts[mktKey_(m, k, w)]; return v === undefined || v === null ? '' : String(v); };
  var lines = [MKT_CSV_HEADER.map(mktCsvQuote_).join(',')];
  for (var m = 1; m <= 12; m++) {
    MKT_ROW_KINDS.forEach(function (k, ki) {
      var row = [m + '月', ki === 0 ? get(m, 'theme', 0) : '', MKT_KIND_LABELS[k]];
      for (var w = 1; w <= 4; w++) row.push(get(m, k, w));
      lines.push(row.map(function (v, j) { return mktCsvQuote_(j === 0 || j === 2 ? v : mktCsvEsc_(v)); }).join(','));
    });
  }
  return '﻿' + lines.join('\r\n') + '\r\n';
}
