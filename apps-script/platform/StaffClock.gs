/**
 * 鼎兆元管理系統｜平台後端 — 員工名單統一（人員資料當正本，打卡對照與待辦單）
 * 正本規格：docs/personnel/master-data/spec.md（v2，衝突時以 §11 為準）；契約：docs/personnel/master-data/api.md。
 *
 * 架構一句話：後端實際跑在 Mac mini 的 Node 外殼，.gs 沒有 UrlFetchApp，所以本檔所有「打卡動作」
 * 都只寫 clock_outbox 待辦單；由另一支 Node 同步員（jobs.js）經 runGas 呼叫本檔「結尾是底線的內部函式」
 * 撿單與回填。內部函式不進 Code.gs 分派表（打 doPost 呼叫它們一律回 unknown action）。
 *
 * 依賴：Auth.gs（handleMe_／hasPerm_／setTokenAfter_／authSafeCell_／authSafeEqual_）、
 *       Users.gs（findUsrRowById_／findUsrRowByUsername_／generateNextUserId_／usrFormatTaipeiDatetime_）、
 *       Staff.gs（stf* 小工具與 STF_*）。**本檔頂層不引用別檔的全域變數**（Apps Script 檔案載入順序不保證），
 *       一律在函式裡才用。
 *
 * ⚠ dzy 是 public repo：本檔與測試不得出現真實姓名、網址、金鑰、試算表 ID。
 * ⚠ staff_log 的 detail 只寫欄位名稱／代碼／job_id，不寫姓名、手機、生日、地址。
 * ⚠ 打卡連結金鑰只進 CacheService（120 秒、取一次即刪），不進任何分頁、不進 Script Properties。
 */

var CLK_SHEET_STORES = 'clock_stores';
var CLK_SHEET_MAP = 'staff_clock';
var CLK_SHEET_OUTBOX = 'clock_outbox';

var CLK_STORES_HEADERS = ['store_code', 'store_name', 'unit_code', 'enabled', 'payroll_store'];
var CLK_NAME_MAX = 20;   // 會進打卡的姓名上限（與打卡端 svc_add／mgr_add_employee 一致）
var CLK_MAP_BASE = ['emp_no', 'store_code', 'emp_id', 'role', 'state', 'source', 'roster_active',
  'last_punch', 'confirmed_by', 'confirmed_at', 'updated_at'];
// LINE 認身分（docs/line-auth/spec.md §3）：每晚由 svc_roster 同步進來；舊分頁表頭缺這四欄時由 clkEnsureMapExtra_ 自動補
var CLK_MAP_LINE = ['line_h', 'line_kid', 'line_bound_at', 'line_ok_at'];
// 值班主管本人的申請改由上層審（docs/req-upper）：打卡端 svc_roster 每列的 duty_mgr（'TRUE'／'FALSE'），排在 LINE 四欄之後；舊表缺這欄時由 clkEnsureMapExtra_ 補表頭
var CLK_MAP_DUTY = ['duty_mgr'];
var CLK_MAP_HEADERS = CLK_MAP_BASE.concat(CLK_MAP_LINE, CLK_MAP_DUTY);
var CLK_OUTBOX_HEADERS = ['job_id', 'kind', 'emp_no', 'store_code', 'emp_id', 'name', 'op_id', 'expect_json',
  'state', 'tries', 'next_at', 'lease_until', 'last_error', 'created_at', 'updated_at', 'done_at'];
var CLK_STAFF_EXTRA = ['hire_date', 'last_day', 'extra_depts', 'line_revoked_at'];   // extra_depts＝兼任部門（組織改版 T2，Staff.gs 讀寫）；line_revoked_at＝人資停用 LINE 開通／重設的時間（毫秒，LineAuth.gs 讀寫）；舊表缺尾端欄時自動補

// 預設六列：[store_code, store_name, [[品牌代碼, 單位名稱]…], payroll_store]；unit_code 由 STF_DEFAULT_ORG 依品牌＋單位名稱查（多個單位以逗號串起來），查不到的留空。
// payroll_store＝薪資模組自己的門市代碼（SSLGF＝打卡 Payroll.gs PAY_DEFAULT_STORE；CF／HQ／MZTJS／MZTLZL／MZTMC／MZTRG／MZTWX 見 mala-clock-in、mala-payroll skill 的薪酬門市表紀錄）；
// 墨竹亭光復 mztgf：文件記載「不在薪酬門市表」、無代碼證據，留空（空白時退回用 store_code 比對）
var CLK_DEFAULT_STORES = [
  ['gf', '小辛辣 新竹光復', [['mala', '新竹光復']], 'SSLGF'],
  ['mztjs', '墨竹亭 新竹金山', [['mzt', '新竹金山']], 'MZTJS'],
  ['mztgf', '墨竹亭 新竹光復', [['mzt', '新竹光復']], 'MZTGF'],
  ['mztlzl', '墨竹亭 台北六張犁', [['mzt', '台北六張犁']], 'MZTLZL'],
  ['mztmc', '墨竹亭 台中美村', [['mzt', '台中美村']], 'MZTMC'],   // 2026-10-29 第七家打卡店；正式表由 clockAddMztMc202610 補列
  ['mztrg', '墨竹亭 內湖瑞光', [['mzt', '內湖瑞光']], 'MZTRG'],   // 2026-11-01 第八家打卡店；正式表由 clockAddMztRg202611 補列
  ['mztwx', '墨竹亭 台中文心', [['mzt', '台中文心']], 'MZTWX'],   // 2026-11-04 第九家打卡店；正式表由 clockAddMztWx202611 補列
  // 總部：管理系統有四個總部／品牌辦公室單位（Eason 2026-10-14），打卡共用同一套總部打卡 → unit_code 逗號分隔四個
  ['hq', '鼎兆元 總部', [['dzy', '鼎兆元總部'], ['mzt', '墨竹亭品牌辦公室'], ['mala', '小辛辣品牌辦公室'], ['yiwu', '一悟燒肉品牌辦公室']], 'HQ'],
  ['cf', '中央廚房', [['ck', '中央工廠（央廚）']], 'CF']
];

var CLK_KINDS = ['add', 'deactivate', 'reactivate', 'link', 'build'];
var CLK_OPEN_STATES = ['pending', 'running'];
var CLK_LEASE_MINUTES = 5;
var CLK_RETRY_MINUTES = [1, 5, 30];   // 第 1、2、3 次失敗後等多久；之後每 6 小時
var CLK_RETRY_LATER_MINUTES = 360;
var CLK_ALERT_TRIES = 3;               // 第 3 次失敗起進 alerts
var CLK_LINK_TTL_SECONDS = 120;
var CLK_LEAVE_BACK_DAYS = 7;
var CLK_LEAVE_FWD_DAYS = 365;
var CLK_BASELINE_COUNT = 113;          // §4.3 前置檢查：DZY001～DZY113 都要在
// 打卡端回報的這些錯誤代碼是「重試也不會好」的，直接 failed、不排自動重試
var CLK_PERMANENT_ERRORS = ['unauthorized', 'bad_version', 'bad_input', 'duplicate_name', 'not_found', 'disabled', 'conflict'];

var CLK_PROP_MAP_STATE = 'CLOCK_MAP_STATE';        // 建對照結果：candidates／needs_hq／excluded
var CLK_PROP_SYNC_PREFIX = 'CLOCK_SYNC_';           // + store_code：每店同步結果（未對照、姓名不同、薪資姓名不同）
var CLK_PROP_TRANSFER_FAIL = 'CLOCK_TRANSFER_FAIL';  // 調店開 add 單失敗的 emp_no
var CLK_PROP_HOME_PIN = 'CLOCK_HOME_PIN';           // 總部指定主店（釘選）：{emp_no: store_code}
var CLK_PROP_TRANSFER_ASK = 'CLOCK_TRANSFER_ASK';   // 調店後待總部決定要不要停用舊店
var CLK_CACHE_LINK_PREFIX = 'clk_link_';
var CLK_PROP_SVC_KEY = 'BULLETIN_SVC_KEY';

var CLK_MSG = {
  NO_PERM: '沒有權限',
  NOT_FOUND: '找不到這位同仁',
  BAD_INPUT: '資料格式不對',
  NAME_REQUIRED: '請填姓名',
  NAME_TOO_LONG: '姓名最多 20 個字（打卡系統的限制）',
  NAME_CLASH_UNIT: '這個單位已經有同名的在職同仁，請在姓名後加註（例如「姓名-B」）區分',
  NAME_CLASH_UNCLAIMED: '名單上已有同名、還沒認領的人，請在姓名後加註（例如「姓名-B」）區分',
  // 店長／可新增同仁的人按「新增同仁」撞到全名單同名、還沒開通的人時用（staffCreateByUnit 專用；改名、候選新人建檔仍用上面那句）。
  // 畫面用語與系統標籤逐字一致：登入頁「第一次使用」、我的資料→「待審核」。人資在同仁名單對「還沒開通」的人沒有「改資料」，所以不承諾人資能代調單位
  NAME_CLASH_UNCLAIMED_ADD: '名單上已經有同名、還沒開通的同仁。如果是同一個人，不用重新新增：請他本人在登入頁按「第一次使用」，單位選本單位，送出後再請店長到「我的資料」的「待審核」按通過（不確定是不是同一個人，請洽人資）。如果是另一位同名的人，才在姓名後加註（例如「姓名-B」）區分',
  PHONE: '手機要是 09 開頭的 10 碼數字',
  HIRE_DATE: '到職日格式要是 YYYY-MM-DD，且要是有效的日期',
  UNIT_REQUIRED: '請選擇單位',
  TITLE_ABOVE_SELF: '不能新增比自己職級高的職稱',
  FULL: '編號已經用到 DZY999，請聯絡系統維護者',
  EMP_CONFLICT: '編號已被使用，請稍後再試',
  SELF_LEAVE: '不能對自己登記離職',
  LEAVE_RANK: '不能對職級跟自己一樣或更高的同仁登記離職，請找總部',
  ALREADY_DISABLED: '這位同仁已經停用',
  LAST_DAY_FORMAT: '最後上班日格式要是 YYYY-MM-DD',
  LAST_DAY_PAST: '最後上班日最多只能往回補 7 天',
  LAST_DAY_FAR: '最後上班日太遠，請再確認',
  NO_LEAVE: '這位同仁沒有登記離職',
  LEAVE_PASSED: '最後上班日已經過了，不能撤銷；要復職請找總部',
  LEFT: '已離職，帳號已停用；要復職請找人資',   // 2026-10-30 離職當場停：last_day ≤ 台北今天的人登入／token 都擋
  NOT_DISABLED: '這位同仁沒有停用，不需要復職',
  BUSY: '系統忙碌中，請稍後再試',
  NO_JOB: '找不到這張待辦單',
  NOT_RETRYABLE: '這張待辦單目前不能重試',
  NO_MAP: '這位同仁在這家店沒有生效的打卡對照',
  NO_CLOCK_STORE: '這個單位沒有對應的打卡',
  DUP_CONFIRMED: '這位同仁在這家店已經有生效的打卡編號，請先處理舊的',
  EMP_ID_TAKEN: '這個打卡編號已經確認給別人了',
  HOME_EXISTS: '這位同仁已經有主店，請先改成支援店',
  PRECHECK_BASELINE: '同仁名單還沒有 DZY001～DZY113，不能建立打卡對照',
  PRECHECK_DUP_NAME: '同仁名單有重複姓名還沒處理，不能建立打卡對照',
  PRECHECK_OUTBOX: '還有沒完成的待辦單，不能建立打卡對照',
  PRECHECK_NO_STORE: '沒有啟用的打卡店',
  NAME_SAME: '姓名沒有變',
  DEAD_STATE: '目前的狀態不能做這個動作',
  UNAUTHORIZED: '服務金鑰錯誤',
  NAME_START: '姓名開頭不能是 = + - @ 這四個符號（會被試算表當成公式），請改寫或加註在後面',
  JOB_OPEN: '這個打卡編號還有送出中的待辦單，請等它完成再改',
  EMPTY_ROSTER: '打卡端回了空名冊，但這家店已有生效對照——疑似打錯分頁或網址，不套用',
  SUPPORT_LINK_HQ: '支援店的打卡連結只給總部',
  ADD_HOME_LEFT: '這位同仁離職日已過，不能建打卡帳號',
  ADD_HOME_NO_UNIT: '這位同仁還沒有單位，請先用「改資料」設定單位',
  ADD_HOME_HAS_MAP: '這位同仁在主店已經有生效的打卡編號，不用再建；要改主店請到打卡對照處理',
  ADD_HOME_JOB_OPEN: '主店打卡帳號已經在建檔中，請等它完成',
  CROSS_BRAND: '小辛辣與墨竹亭的同仁不能互相支援打卡（央廚、總部兩邊都可以）'
};

// ============================================================
// 1. 小工具
// ============================================================

function clkErr_(code, message) { return { ok: false, error: message, code: code }; }
function clkPad_(n) { return (n < 10 ? '0' : '') + n; }

/** 把 now（Date／毫秒數／'yyyy-MM-dd HH:mm:ss' 或 'yyyy-MM-dd' 台北時間字串／未給）轉成 Date */
function clkDate_(now) {
  var d = null;
  if (now === undefined || now === null || now === '') return new Date();
  if (typeof now === 'number') d = new Date(now);
  else if (typeof now === 'string') {
    var m = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}):(\d{2}))?$/.exec(now.trim());
    if (m) d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)) - 8 * 3600 * 1000);
  } else if (typeof now.getTime === 'function') d = new Date(now.getTime());
  if (!d || isNaN(d.getTime())) return new Date();
  return d;
}
function clkNowText_(d) { return usrFormatTaipeiDatetime_(d); }
function clkTodayOf_(d) { return clkNowText_(d).slice(0, 10); }
function clkAddMinutes_(d, min) { return new Date(d.getTime() + min * 60000); }
function clkAddDays_(ymd, n) {
  var p = ymd.split('-');
  var t = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2] + n));
  return t.getUTCFullYear() + '-' + clkPad_(t.getUTCMonth() + 1) + '-' + clkPad_(t.getUTCDate());
}
function clkValidYmd_(s) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s));
  if (!m) return false;
  var y = +m[1], mo = +m[2], d = +m[3];
  var t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}
/** 打卡編號以打卡名冊原字串為準（只去頭尾空白，不改大小寫；打卡端比對區分大小寫） */
function clkEid_(v) { return stfStr_(v); }
function clkCode_(v) { return stfStr_(v).toLowerCase(); }
/** 開頭是 = + - @ 的姓名會在試算表變公式：新增／改名／候選建立一律擋 */
function clkNameBadStart_(name) { return /^[=+\-@]/.test(String(name)); }
function clkNormName_(v) { return String(v === undefined || v === null ? '' : v).replace(/[\s　]+/g, ''); }
function clkTruthy_(v) { return v === true || String(v).trim().toUpperCase() === 'TRUE'; }
function clkBoolText_(b) { return b ? 'TRUE' : 'FALSE'; }
function clkJson_(s, dflt) { try { var o = JSON.parse(s); return (o && typeof o === 'object') ? o : dflt; } catch (e) { return dflt; } }

function clkGetState_(key, dflt) {
  var raw = PropertiesService.getScriptProperties().getProperty(key);
  return raw ? clkJson_(raw, dflt) : dflt;
}
function clkSetState_(key, obj) {
  PropertiesService.getScriptProperties().setProperty(key, JSON.stringify(obj));
}

/**
 * 每店同步結果（payroll_diff 可能帶 nomaster 的 first_seen）專用的寫入關卡（2026-12-25，獨立審查 B1）。
 * 不變式：改動前寫得進去的內容，改動後一定也寫得進去，而且除了 first_seen 以外逐位元組相同。
 * 有 kept_home（2026-12-31，clkSetRole_ 用）先帶著寫；寫不進去就丟掉它（只是改成等下次同步才退回），再照下面走。
 * 先照原樣（帶 first_seen）寫；寫入丟例外（例如屬性值超過容量）→ 把這份裡的 first_seen 全部拿掉、用與改動前完全相同的內容再寫一次並記錄；
 * 這份本來就沒有 first_seen，或第二次還是失敗 → 例外原樣往外丟（與改動前同一個行為，不多吞）。
 */
function clkSetSyncState_(key, obj) {
  if (obj && obj.kept_home) {
    try { clkSetState_(key, obj); return; } catch (e) { delete obj.kept_home; console.error('[clkSetSyncState_] ' + key + ' 寫不進去，略過 kept_home：' + (e && e.message ? e.message : e)); }
  }
  try {
    clkSetState_(key, obj);
    return;
  } catch (e) {
    var n = 0;
    (Array.isArray(obj && obj.payroll_diff) ? obj.payroll_diff : []).forEach(function (it) {
      if (it && typeof it === 'object' && Object.prototype.hasOwnProperty.call(it, 'first_seen')) { delete it.first_seen; n++; }
    });
    if (!n) throw e;
    console.error('[clkSetSyncState_] ' + key + ' 因容量／寫入錯誤略過 first_seen（' + n + ' 筆）：' + (e && e.message ? e.message : e));
  }
  clkSetState_(key, obj);
}

// ============================================================
// 2. 分頁讀寫
// ============================================================

function clkRows_(name, headers) {
  return stfReadRows_(name, headers.length).map(function (v, i) {
    var o = { _row: i + 2 };
    headers.forEach(function (h, k) { o[h] = (v[k] === undefined || v[k] === null) ? '' : v[k]; });
    return o;
  });
}

function clkSave_(name, headers, o) {
  var vals = headers.map(function (h) { return o[h] === undefined ? '' : o[h]; });
  if (!o._row) o._row = stfSheet_(name).getLastRow() + 1;
  stfWriteRow_(name, o._row, vals, headers.length);
  return o;
}

function clkSheetsReady_() {
  return !!(stfSheet_(CLK_SHEET_STORES) && stfSheet_(CLK_SHEET_MAP) && stfSheet_(CLK_SHEET_OUTBOX));
}

/** 預設六列 clock_stores；unit_code 由 STF_DEFAULT_ORG 依「品牌＋單位名稱」對上，查不到留空 */
function clkDefaultStoreRows_() {
  return CLK_DEFAULT_STORES.map(function (s) {
    var units = [];
    s[2].forEach(function (pair) {
      STF_DEFAULT_ORG.forEach(function (r) {
        if (r[0] === 'unit' && r[3] === pair[0] && r[2] === pair[1] && units.indexOf(r[1]) === -1) units.push(r[1]);
      });
    });
    return [s[0], s[1], units.join(','), 'TRUE', s[3]];
  });
}

/**
 * 表頭尾端補欄共用：start＝起始欄號（1-based），want＝完整表頭。
 * 已填的部分必須是 want 的前綴、其後全空才補（minFilled＝已填欄數至少要幾欄，0＝全空也可）；其他內容丟錯停下，免得資料錯位。
 */
function clkFillTailHeaders_(sh, start, want, minFilled, label) {
  var cur = sh.getRange(1, start, 1, want.length).getValues()[0].map(function (v) { return String(v).trim(); });
  var k = 0;
  while (k < cur.length && cur[k] !== '') k++;
  var tailEmpty = cur.slice(k).every(function (v) { return v === ''; });
  var prefixOk = cur.slice(0, k).join('|') === want.slice(0, k).join('|');
  if (!prefixOk || !tailEmpty || (k > 0 && k < minFilled)) {
    throw new Error('分頁「' + label + '」右側的表頭與程式不一致，停止初始化以免資料錯位：' + cur.join(','));
  }
  if (k < want.length) sh.getRange(1, start + k, 1, want.length - k).setValues([want.slice(k)]);
}

/** staff 右側補 hire_date、last_day、extra_depts、line_revoked_at：空的或只缺尾端才補；已經一模一樣就略過；其他內容停下回錯 */
function clkEnsureStaffExtra_(ss) {
  var sh = ss.getSheetByName(STF_SHEET);
  if (!sh) return;
  var start = STF_COL_COUNT + 1;
  var need = STF_COL_COUNT + CLK_STAFF_EXTRA.length;
  if (typeof sh.getMaxColumns === 'function' && sh.getMaxColumns() < need && typeof sh.insertColumnsAfter === 'function') {
    sh.insertColumnsAfter(sh.getMaxColumns(), need - sh.getMaxColumns());
  }
  clkFillTailHeaders_(sh, start, CLK_STAFF_EXTRA, 2, STF_SHEET);
}

/** staff_clock 尾端補 line_h、line_kid、line_bound_at、line_ok_at、duty_mgr（前 11 欄必須是舊表頭才動；空表交給 stfEnsureSheet_） */
function clkEnsureMapExtra_(ss) {
  var sh = ss.getSheetByName(CLK_SHEET_MAP);
  if (!sh) return;
  var n = CLK_MAP_HEADERS.length;
  var base = sh.getRange(1, 1, 1, CLK_MAP_BASE.length).getValues()[0].map(function (v) { return String(v).trim(); });
  if (base.join('|') !== CLK_MAP_BASE.join('|')) return;   // 空表或不一致：交給 stfEnsureSheet_ 處理
  if (typeof sh.getMaxColumns === 'function' && sh.getMaxColumns() < n && typeof sh.insertColumnsAfter === 'function') {
    sh.insertColumnsAfter(sh.getMaxColumns(), n - sh.getMaxColumns());
  }
  clkFillTailHeaders_(sh, CLK_MAP_BASE.length + 1, CLK_MAP_LINE.concat(CLK_MAP_DUTY), 0, CLK_SHEET_MAP);
}

/** 由 setupStaff 呼叫（只補不覆蓋；表頭不一致丟錯停下） */
function clkEnsureStoresExtra_(ss) {
  var sh = ss.getSheetByName(CLK_SHEET_STORES);
  if (!sh) return;
  var n = CLK_STORES_HEADERS.length;
  var head = sh.getRange(1, 1, 1, 4).getValues()[0].map(function (v) { return String(v).trim(); });
  if (head.join('|') !== CLK_STORES_HEADERS.slice(0, 4).join('|')) return;   // 空表或不一致：交給 stfEnsureSheet_ 處理
  if (typeof sh.getMaxColumns === 'function' && sh.getMaxColumns() < n && typeof sh.insertColumnsAfter === 'function') {
    sh.insertColumnsAfter(sh.getMaxColumns(), n - sh.getMaxColumns());
  }
  if (String(sh.getRange(1, n, 1, 1).getValues()[0][0]).trim() !== '') return;
  sh.getRange(1, n, 1, 1).setValues([[CLK_STORES_HEADERS[n - 1]]]);
  CLK_DEFAULT_STORES.forEach(function (d) {   // 只補空白：舊表的光復列補 SSLGF
    if (!d[3]) return;
    var last = sh.getLastRow();
    for (var r = 2; r <= last; r++) {
      if (clkCode_(sh.getRange(r, 1, 1, 1).getValues()[0][0]) === d[0]) sh.getRange(r, n, 1, 1).setValues([[d[3]]]);
    }
  });
}

function clkSetup_(ss) {
  clkEnsureStoresExtra_(ss);
  clkEnsureMapExtra_(ss);
  stfEnsureSheet_(ss, CLK_SHEET_STORES, CLK_STORES_HEADERS, clkDefaultStoreRows_());
  stfEnsureSheet_(ss, CLK_SHEET_MAP, CLK_MAP_HEADERS, []);
  stfEnsureSheet_(ss, CLK_SHEET_OUTBOX, CLK_OUTBOX_HEADERS, []);
  clkEnsureStaffExtra_(ss);
  clkUpgradeHqUnits_(ss);
  var conflict = clkUnitConflict_();
  if (conflict) throw new Error('分頁「clock_stores」設定衝突，停止初始化：' + conflict);
  return { ok: true };
}

/**
 * 升級：舊預設 hq 列的 unit_code 只有 dzy-hq → 補成三個總部單位（dzy-hq,mzt-hq,mala-hq）。
 * 只動「恰好等於舊預設」的值；總部已自訂成別的值就不碰。
 */
function clkUpgradeHqUnits_(ss) {
  var sh = ss.getSheetByName(CLK_SHEET_STORES);
  if (!sh) return;
  var want = clkDefaultStoreRows_().filter(function (r) { return r[0] === 'hq'; })[0];
  if (!want || want[2].split(',').length < 2) return;   // org 預設查不到多個單位時不升級
  var last = sh.getLastRow();
  for (var r = 2; r <= last; r++) {
    var row = sh.getRange(r, 1, 1, 3).getValues()[0];
    if (clkCode_(row[0]) === 'hq' && stfStr_(row[2]) === 'dzy-hq') sh.getRange(r, 3, 1, 1).setValues([[want[2]]]);
  }
}

/** 三個新分頁＋staff 右側兩欄的表頭是否和程式一致；回 ''＝一致，否則回說明 */
function clkHeaderProblem_() {
  var checks = [[CLK_SHEET_STORES, CLK_STORES_HEADERS], [CLK_SHEET_MAP, CLK_MAP_HEADERS], [CLK_SHEET_OUTBOX, CLK_OUTBOX_HEADERS]];
  for (var i = 0; i < checks.length; i++) {
    var sh = stfSheet_(checks[i][0]);
    if (!sh) return '分頁「' + checks[i][0] + '」不存在';
    var cur = sh.getRange(1, 1, 1, checks[i][1].length).getValues()[0].map(function (v) { return String(v).trim(); });
    if (cur.join('|') !== checks[i][1].join('|')) return '分頁「' + checks[i][0] + '」的表頭與程式不一致：' + cur.join(',');
  }
  if (!clkStaffExtraReady_()) return '分頁「staff」右側缺 hire_date、last_day、extra_depts、line_revoked_at 表頭';
  return clkUnitConflict_() ? ('clock_stores 設定衝突：' + clkUnitConflict_()) : '';
}

/** 每支 action 開頭：分頁沒建就建；建完（或本來就有）再核對表頭，不一致就停下回錯，不寫任何資料 */
function clkReady_() {
  try {
    if (!stfSheetsReady_() || !clkSheetsReady_() || !clkStaffExtraReady_() || clkHeaderProblem_()) setupStaff();
    var problem = clkHeaderProblem_();
    if (problem) return clkErr_('setup_failed', '分頁初始化失敗：' + problem);
    return { ok: true };
  } catch (e) {
    return clkErr_('setup_failed', '分頁初始化失敗：' + (e && e.message ? e.message : e));
  }
}
function clkStaffExtraReady_() {
  var sh = stfSheet_(STF_SHEET);
  if (!sh) return false;
  try {
    var cur = sh.getRange(1, STF_COL_COUNT + 1, 1, CLK_STAFF_EXTRA.length).getValues()[0].map(function (v) { return String(v).trim(); });
    return cur.join('|') === CLK_STAFF_EXTRA.join('|');
  } catch (e) {
    return false;   // 欄數不夠（還沒擴欄）→ 交給 setupStaff 補
  }
}

// staff（含右側兩欄）
function clkStaffAll_() {
  return stfReadRows_(STF_SHEET, STF_COL_COUNT + CLK_STAFF_EXTRA.length).map(function (v, i) {
    return { row: i + 2, values: v, emp: stfNormEmp_(v[STF_COL.emp_no]), hire: stfDate_(v[STF_COL_COUNT]), last: stfDate_(v[STF_COL_COUNT + 1]) };
  });
}
function clkStaffByEmp_(empNo) {
  var t = stfNormEmp_(empNo);
  var all = clkStaffAll_();
  for (var i = 0; i < all.length; i++) if (all[i].emp === t) return all[i];
  return null;
}
function clkStaffUnit_(s) { return stfStr_(s.values[STF_COL.unit]); }
function clkStaffStatus_(s) { return stfStr_(s.values[STF_COL.status]); }
function clkStaffName_(s) { return stfStr_(s.values[STF_COL.name]); }
function clkSetStaffExtra_(row, hire, last) {
  var r = stfSheet_(STF_SHEET).getRange(row, STF_COL_COUNT + 1, 1, 2);   // 只寫 hire_date、last_day 兩格，不碰 extra_depts
  r.setNumberFormat('@');
  r.setValues([[hire, last]]);
}

// stores
function clkStores_() {
  return clkRows_(CLK_SHEET_STORES, CLK_STORES_HEADERS).filter(function (r) { return stfStr_(r.store_code) !== ''; }).map(function (r) {
    r.store_code = clkCode_(r.store_code);
    r.unit_code = stfStr_(r.unit_code);
    r.enabled = String(r.enabled).trim().toUpperCase() !== 'FALSE';
    return r;
  });
}
function clkStoreByCode_(code) {
  var c = clkCode_(code);
  var all = clkStores_();
  for (var i = 0; i < all.length; i++) if (all[i].store_code === c) return all[i];
  return null;
}
/** unit_code 欄可放多個單位（逗號分隔，如總部三單位共用 hq） */
function clkUnitsOf_(store) {
  return stfStr_(store && store.unit_code).split(',').map(function (u) { return stfStr_(u); }).filter(function (u) { return u; });
}
/** 單位 → 店：這個單位在某家啟用的店的 unit_code 清單裡就算 */
function clkStoreOfUnit_(unit) {
  if (!unit) return null;
  var all = clkStores_();
  for (var i = 0; i < all.length; i++) if (all[i].enabled && clkUnitsOf_(all[i]).indexOf(unit) !== -1) return all[i];
  return null;
}
/** 設定檢查：同一個單位不得出現在兩家店；回說明字串或 ''（停用的店也算，避免之後啟用才爆） */
function clkUnitConflict_() {
  var seen = {};
  var all = clkStores_();
  for (var i = 0; i < all.length; i++) {
    var us = clkUnitsOf_(all[i]);
    for (var k = 0; k < us.length; k++) {
      if (seen[us[k]] && seen[us[k]] !== all[i].store_code) return '單位「' + us[k] + '」同時出現在店 ' + seen[us[k]] + ' 與 ' + all[i].store_code + ' 的 unit_code';
      seen[us[k]] = all[i].store_code;
    }
  }
  return '';
}

// ---- 主店判斷（build、decide、每日同步、調店共用）----
/**
 * 這個人的主店。順序：
 * 1) DZY 單位對得到打卡店 → 用它（by:'unit'；單位有值的人以單位為準，不被打卡資料覆蓋）
 * 2) 總部指定主店（clockSetHome 釘選，且該店仍有未停用的 confirmed 對照）→ 釘選的店（by:'pin'）
 * 3) 單位空（第一期匯入、尚未認領）或對不到店 → 用打卡對照推斷（by:'infer'）：
 *    只在一家名冊在職（roster_active≠FALSE、對照未被退回）＝那家；多家＝last_punch 較近者；
 *    同日或都沒有 → 目前已是 home 的那家，再不然 store_code 字母序最前。
 *    ※ 平台目前只存每個對照的 last_punch（最近一次打卡日），沒有近 60 天次數／名冊建立日，所以用最近打卡日。
 * 回 {store, by}；推斷不出來 store＝''。
 */
function clkPins_() { return clkGetState_(CLK_PROP_HOME_PIN, {}); }

function clkHomeStoreFor_(s, maps) {
  var unit = clkStaffUnit_(s);
  var us = unit ? clkStoreOfUnit_(unit) : null;
  if (us) return { store: us.store_code, by: 'unit' };
  // 總部指定（釘選）：該店仍有未停用的 confirmed 對照才算數，停用／rejected 時自動失效（不刪表）
  var pin = clkPins_()[s.emp];
  if (pin && maps.some(function (m) { return m.emp_no === s.emp && m.store_code === pin && m.state === 'confirmed' && m.roster_active !== 'FALSE'; })) {
    return { store: pin, by: 'pin' };
  }
  var best = {};
  maps.forEach(function (m) {
    if (m.emp_no !== s.emp || m.state === 'rejected' || m.roster_active === 'FALSE') return;
    var cur = best[m.store_code] || { last: '', home: false };
    if ((m.last_punch || '') > cur.last) cur.last = m.last_punch || '';
    if (m.role === 'home') cur.home = true;
    best[m.store_code] = cur;
  });
  var keys = Object.keys(best);
  if (!keys.length) return { store: '', by: '' };
  keys.sort(function (x, y) {
    if (best[x].last !== best[y].last) return best[x].last > best[y].last ? -1 : 1;
    if (best[x].home !== best[y].home) return best[x].home ? -1 : 1;
    return x < y ? -1 : (x > y ? 1 : 0);
  });
  return { store: keys[0], by: 'infer' };
}

/**
 * 重算一個人各對照的 role（只改 role，不改 state、不發任何打卡單）。
 * 單位對得到店、且已有 confirmed home 的人不動（以單位／既有為準）；單位空的人 suggested 與 confirmed 都可改。
 * 回改了幾筆；有改寫 staff_log（role_recalc，只記店代碼與依據）。
 */
function clkRecomputeRoles_(empNo, d, why) {
  var s = clkStaffByEmp_(empNo);
  if (!s) return 0;
  var maps = clkMaps_();
  var mine = maps.filter(function (m) { return m.emp_no === s.emp && m.state !== 'rejected'; });
  if (!mine.length) return 0;
  var unitStore = clkStaffUnit_(s) ? clkStoreOfUnit_(clkStaffUnit_(s)) : null;
  if (unitStore && mine.some(function (m) { return m.state === 'confirmed' && m.role === 'home'; })) return 0;
  var h = clkHomeStoreFor_(s, maps);
  if (!h.store || !mine.some(function (m) { return m.store_code === h.store; })) return 0;
  // 別店還有不生效的帳號（clkQuietMapsOf_；以前是生效主店，所以整個人不重算）→ 猜成主店的不改標支援，不然那家店長就按得成「對」。先看有沒有這種列再讀單子
  var keep = unitStore ? mine.filter(function (m) { return m.state === 'suggested' && m.role === 'home' && m.store_code !== h.store; }) : [];
  if (keep.length) {
    var quiet = clkQuietMapsOf_(maps, clkJobs_(), s.emp);
    keep = keep.filter(function (m) { return quiet.indexOf(m) < 0 && quiet.some(function (q) { return q.store_code !== m.store_code; }); });
    mine = mine.filter(function (m) { return keep.indexOf(m) < 0; });
  }
  var n = clkMarkHome_(mine, s.emp, h.store, d);
  if (n) stfLog_(s.emp, 'role_recalc', 'sync', (why || '') + ' ' + h.store + ' ' + h.by);
  return n;
}

// staff_clock
function clkMaps_() {
  return clkRows_(CLK_SHEET_MAP, CLK_MAP_HEADERS).map(function (m) {
    m.emp_no = stfNormEmp_(m.emp_no); m.store_code = clkCode_(m.store_code); m.emp_id = clkEid_(m.emp_id);
    m.role = stfStr_(m.role); m.state = stfStr_(m.state); m.source = stfStr_(m.source);
    m.roster_active = stfStr_(m.roster_active).toUpperCase();
    m.last_punch = stfDate_(m.last_punch);
    return m;
  });
}
function clkMapFind_(maps, store, empId) {
  for (var i = 0; i < maps.length; i++) if (maps[i].store_code === store && maps[i].emp_id === empId) return maps[i];
  return null;
}
function clkMapsOf_(maps, empNo) { return maps.filter(function (m) { return m.emp_no === empNo; }); }
function clkConfirmedOf_(maps, empNo) { return maps.filter(function (m) { return m.emp_no === empNo && m.state === 'confirmed'; }); }
/** 本人在這家（store）以外已有生效主店。一個人只能有一個：會寫出生效主店的地方都先問這支 */
function clkHasOtherHome_(maps, empNo, store) {
  return maps.some(function (m) { return m.emp_no === empNo && m.store_code !== store && m.state === 'confirmed' && m.role === 'home'; });
}
/** 主店能不能改到這家：這家已有本人的生效對照，或別家本來就沒有生效主店。不行就別把別家降支援（會變成沒有生效主店）。降別家的地方都先問這支 */
function clkCanMoveHome_(maps, empNo, store) {
  return !clkHasOtherHome_(maps, empNo, store) || maps.some(function (m) { return m.emp_no === empNo && m.store_code === store && m.state === 'confirmed'; });
}
/**
 * 待確認（suggested）但確定是本人的帳號：本人的一般 add 單真的在打卡端建出來、因為已有別家主店才留成待確認（clockOutboxDone_ 的 map_held）。
 * 認法：source＝created，而且有一張同人、同店、同打卡編號、已完成的 add 單。系統用姓名猜的待確認、被退回的都不算（不能停到別人的帳號）。
 */
function clkIsHeldAdd_(m, jobs) {
  return m.state === 'suggested' && m.source === 'created' && !!m.emp_id && jobs.some(function (j) {
    return j.kind === 'add' && j.state === 'done' && j.emp_no === m.emp_no && j.store_code === m.store_code && j.emp_id === m.emp_id;
  });
}
/** 這個人看得到的對照列。店長不含上面那種待確認帳號（主管 2026-12-31 決定：總部已把主店定在別家，這筆只給總部看與處理）。會把對照列或件數給店長的地方都用這支 */
function clkMapsFor_(a) {
  var maps = clkMaps_();
  if (a.isHq) return maps;
  var jobs = clkJobs_();
  return maps.filter(function (m) { return !clkIsHeldAdd_(m, jobs); });
}
/** 本人名下的帳號：生效的＋上面那種。停用／復職一起處理。別的地方（核定、認人、名單）仍只看生效 */
function clkOwnMapsOf_(maps, jobs, empNo) {
  return maps.filter(function (m) { return m.emp_no === empNo && (m.state === 'confirmed' || clkIsHeldAdd_(m, jobs)); });
}
/**
 * 不生效、但那家店已有他的帳號，要不要再認一個由總部決定：只給總部的待確認，加上建帳號單回填時維持退回的（單子記 kept；之後有人再決定過就清掉，clkForgetKept_）。
 * 2026-12-31 前這些都是生效對照，會擋住店長再認別的編號。只用來擋店長按「對」、建立打卡對照、排班頁新增；停用、復職、名單都不看退回的。
 */
function clkQuietMapsOf_(maps, jobs, empNo) {
  return maps.filter(function (m) {
    if (m.emp_no !== empNo || m.state === 'confirmed') return false;
    if (m.state !== 'rejected') return clkIsHeldAdd_(m, jobs);
    return jobs.some(function (j) {
      return j.kind === 'add' && j.state === 'done' && j.emp_no === empNo && j.store_code === m.store_code && j.emp_id === m.emp_id &&
        clkJson_(j.expect_json, {}).kept;
    });
  });
}
/** 有人（回填之後）對這個打卡編號按過「對」「不對」→ 上面的 kept 不再算 */
function clkForgetKept_(store, eid) {
  clkJobs_().forEach(function (j) {
    if (j.kind !== 'add' || j.store_code !== store || j.emp_id !== eid) return;
    var ex = clkJson_(j.expect_json, {});
    if (ex.kept) { delete ex.kept; j.expect_json = JSON.stringify(ex); clkSave_(CLK_SHEET_OUTBOX, CLK_OUTBOX_HEADERS, j); }
  });
}
/** 開單時記的對照狀態還成立：一樣，或原本待確認、後來確認了（同一個人，由呼叫端比對） */
function clkStateHolds_(m, ex) {
  var want = ex.state || 'confirmed';
  return m.state === want || (want === 'suggested' && m.state === 'confirmed');
}
/** 主店決定是這家（調店、總部按「在主店建打卡帳號」），而這家已有上面那種待確認帳號、在打卡端也還在職 → 直接接上：生效＋主店，別家降支援並問調店題。沒有回 null */
function clkTakeHeldHome_(empNo, store, by, d) {
  var maps = clkMaps_(), jobs = clkJobs_();
  var here = maps.filter(function (m) { return m.emp_no === empNo && m.store_code === store; });
  if (here.some(function (m) { return m.state === 'confirmed'; })) return null;
  // 停用中（例：復職沒勾這家）或正在停用／恢復的不算：主店不能指到停用帳號，照舊開單。可用的超過一筆 → 不自動選，由總部決定
  var can = here.filter(function (x) { return clkIsHeldAdd_(x, jobs) && x.roster_active !== 'FALSE' && !clkInFlightFor_(store, x.emp_id, clkNowText_(d)); });
  if (can.length !== 1) return null;
  var m = can[0];
  m.role = 'home'; m.state = 'confirmed'; m.confirmed_by = by || '管理系統'; m.confirmed_at = clkNowText_(d);
  clkMapSave_(m, d);
  clkAddTransferAsk_(empNo, clkPromoteHome_(clkMaps_(), empNo, store, d));
  stfLog_(empNo, 'map_confirm', by || 'system', store + ':' + m.emp_id + ' home held');
  return m;
}
/**
 * 主店定在 store：把這個人的對照（mine，不含退回的）標成主店／支援，回改了幾筆。每日重算與認領共用。
 * 那家還只是待確認、別家已有生效主店（clkCanMoveHome_ 不成立）→ 不能把別家擠掉（會變成沒有生效主店）：生效的、只給總部的待確認都不動，等確認之後再換；
 * 用姓名猜的待確認照樣標（那家＝主店）：店長按「對」會是 home_exists、交總部決定，不會自己把人變成那家的支援。
 */
function clkMarkHome_(mine, empNo, store, d) {
  var move = clkCanMoveHome_(mine, empNo, store), jobs = move ? [] : clkJobs_(), n = 0;
  mine.forEach(function (m) {
    if (!move && (m.state === 'confirmed' || clkIsHeldAdd_(m, jobs))) return;
    var want = m.store_code === store ? 'home' : 'support';
    if (m.role !== want) { clkSetRole_(m, want, d); n++; }
  });
  return n;
}
/**
 * 首次支援的帳號被店端停用、人還在職 → 這筆要標退回，之後不再自動加回。只在名冊同步時判斷（打卡端的實際狀態）；還是主店的先不退回（會變成沒有主店），
 * 記進那家的同步結果 kept_home，由首頁「主店打卡被停」提醒。復職恢復單還沒做完的不算：那是停用時留下的狀態，總部已經勾選要恢復。
 */
function clkAutoDropped_(m, s) {
  return m.state === 'confirmed' && m.source === 'auto_support' && m.roster_active === 'FALSE' && !!s && clkStaffStatus_(s) !== 'disabled' && !s.last &&
    !clkOpenJob_(clkJobs_(), 'reactivate', m.emp_no, m.store_code, m.emp_id);
}
/**
 * kept_home 記的是「那次同步看到的這一列」。之後這列只要被動過（按對／不對、改指定、設主店、降支援、復職、單子回填…，一律會改 updated_at）就對不上＝記號過期，
 * 等下次同步依實際狀態重記。動作本身沒有要改列的內容、但算是有人確認過的（重按設為主店、調到本來就是主店的店、復職勾選），也要存一次。
 */
function clkKeptMark_(m) { return [m.emp_id, m.emp_no, stfStr_(m.confirmed_at), stfStr_(m.updated_at)].join('|'); }
/**
 * 換主店時改一筆對照的主店／支援（會把別家降支援的地方都用這支）。同步時因為是主店才留著的（kept_home），降支援當下就標退回。
 * 其他原因停用的（本人停用、復職沒做完、停用舊主店的單）不在當下退回，照舊等下次名冊同步看實際狀態。
 */
function clkSetRole_(m, role, d) {
  m.role = role;
  if (role === 'support' && m.source === 'auto_support' && m.roster_active === 'FALSE' &&
      (clkSyncState_(m.store_code).kept_home || []).indexOf(clkKeptMark_(m)) !== -1 && clkAutoDropped_(m, clkStaffByEmp_(m.emp_no))) m.state = 'rejected';
  return clkMapSave_(m, d);
}
function clkMapSave_(m, d) { m.updated_at = clkNowText_(d); return clkSave_(CLK_SHEET_MAP, CLK_MAP_HEADERS, m); }
function clkNewMap_(empNo, store, empId, role, state, source, rosterActive, by, d) {
  var now = clkNowText_(d);
  return clkSave_(CLK_SHEET_MAP, CLK_MAP_HEADERS, {
    emp_no: empNo, store_code: store, emp_id: empId, role: role, state: state, source: source,
    roster_active: rosterActive === '' ? '' : clkBoolText_(rosterActive), last_punch: '',
    confirmed_by: state === 'confirmed' ? by : '', confirmed_at: state === 'confirmed' ? now : '', updated_at: now
  });
}

// clock_outbox
function clkJobs_() {
  return clkRows_(CLK_SHEET_OUTBOX, CLK_OUTBOX_HEADERS).map(function (j) {
    j.tries = Number(j.tries) || 0;
    j.emp_no = stfNormEmp_(j.emp_no); j.store_code = clkCode_(j.store_code); j.emp_id = clkEid_(j.emp_id);
    return j;
  });
}
function clkJobSave_(j, d) { j.updated_at = clkNowText_(d); return clkSave_(CLK_SHEET_OUTBOX, CLK_OUTBOX_HEADERS, j); }
function clkJobById_(jobs, id) {
  for (var i = 0; i < jobs.length; i++) if (jobs[i].job_id === id) return jobs[i];
  return null;
}
function clkOpenJob_(jobs, kind, empNo, store, empId) {
  for (var i = 0; i < jobs.length; i++) {
    var j = jobs[i];
    if (j.kind === kind && j.emp_no === empNo && j.store_code === store && (!empId || j.emp_id === empId) &&
        CLK_OPEN_STATES.indexOf(j.state) !== -1) return j;
  }
  return null;
}

/** job_id＝J + 台北 yyyyMMddHHmmss + - + 4 位小寫十六進位亂數（共用契約）；op_id＝dzy: + job_id */
function clkNewJobId_(d, used) {
  var stamp = clkNowText_(d).replace(/[-: ]/g, '');
  for (var tries = 0; tries < 200; tries++) {
    var hex = '';
    for (var k = 0; k < 4; k++) hex += Math.floor(Math.random() * 16).toString(16);
    var id = 'J' + stamp + '-' + hex;
    if (!used[id]) { used[id] = true; return id; }
  }
  throw new Error('job_id 產生失敗');
}
function clkUsedIds_(jobs) { var u = {}; jobs.forEach(function (j) { u[j.job_id] = true; }); return u; }

/** 寫一張待辦單（狀態 pending、next_at＝現在）。fields：kind, emp_no, store_code, emp_id, name, expect（物件） */
function clkEnqueue_(fields, d, used) {
  var id = clkNewJobId_(d, used);
  var now = clkNowText_(d);
  var j = {
    job_id: id, kind: fields.kind, emp_no: fields.emp_no || '', store_code: fields.store_code || '', emp_id: fields.emp_id || '',
    name: fields.name ? authSafeCell_(fields.name) : '', op_id: 'dzy:' + id,
    expect_json: JSON.stringify(fields.expect || {}), state: 'pending', tries: 0, next_at: now, lease_until: '',
    last_error: '', created_at: now, updated_at: now, done_at: ''
  };
  return clkSave_(CLK_SHEET_OUTBOX, CLK_OUTBOX_HEADERS, j);
}

// ============================================================
// 3. 權限
// ============================================================

/**
 * 呼叫者身分：總部＝platform.staff；店長＝門市單位（org ladder＝store）、職級店長以上（rank≥3）、同單位——
 * 沿用 Staff.gs stfManagerScope_ 的判斷，再多擋一層「總部單位的總監不能走店長路徑」。
 */
function clkActor_(token, payload) {
  var me = handleMe_(token);
  if (!me.ok) return me;
  var org = stfReadOrg_();
  var self = stfFindByUserId_(me.data.user.id);
  var isHq = hasPerm_(me.data.perms, 'platform.staff');
  // units＝這個人以「店長」身分管得到的門市（[{unit, unit_name, rank, via}]）；scope／rank＝這次操作選定的那一家（payload.unit 在清單內就用它，否則第一家）
  var units = [];
  var addUnitOf = function (code, rank, via) {
    var u = org.unit[code];
    if (!u || (u.ladder || 'store') !== 'store' || units.some(function (x) { return x.unit === code; })) return;
    units.push({ unit: code, unit_name: u.name || '', rank: rank, via: via });
  };
  if (self && hasPerm_(me.data.perms, 'platform.self')) {
    var t = org.title[stfStr_(self.values[STF_COL.title])];
    var ownRank = t ? t.rank : 0;
    var sc = stfManagerScope_(self.values, org);
    var unit = sc ? org.unit[sc.unit] : null;
    if (sc && (unit ? (unit.ladder || 'store') : 'store') === 'store') {
      units.push({ unit: sc.unit, unit_name: sc.unit_name || (unit ? unit.name : '') || '', rank: ownRank, via: 'own' });
    }
    // 2026-10-30 可新增同仁（staff.add@<主要單位>，docs/staff-add-ex）：本人不是單位主管時，當成本店的單位主管（Eason 2B：跟店長一樣），職級照本人職稱
    if (!units.length && typeof permStaffAddUnitOf_ === 'function') {
      var addUnit = permStaffAddUnitOf_(self.values);
      if (addUnit) addUnitOf(addUnit, ownRank, 'staff_add');
    }
    // 2026-10-31 兼任店長（Perms.gs store.sm@<單位>，docs/acting-unitstaff）：兼任的店比照店長，職級＝店長職級（本人更高就照本人，Eason 1A 2A）
    if (typeof permActingUnitsOf_ === 'function') {
      var smRank = org.title.sm ? org.title.sm.rank : 3;
      permActingUnitsOf_(stfNormEmp_(self.values[STF_COL.emp_no])).forEach(function (c) {
        var au = org.unit[c];
        if (au && au.active && c !== 'ck') addUnitOf(c, Math.max(ownRank, smRank), 'acting');
      });
    }
  }
  var want = stfStr_(payload && payload.unit);
  var pick = null;
  units.forEach(function (x) { if (!pick && want && x.unit === want) pick = x; });
  if (!pick) pick = units[0] || null;
  var scope = pick ? { unit: pick.unit, unit_name: pick.unit_name, dept: '', ladder: 'store', sameDept: false, via: pick.via } : null;
  return { ok: true, user: me.data.user, perms: me.data.perms, isHq: isHq, scope: scope, rank: pick ? pick.rank : 0, units: units, org: org,
    selfEmp: self ? stfNormEmp_(self.values[STF_COL.emp_no]) : '' };
}
function clkCanManageUnit_(a, unit) { return a.isHq || (unit !== '' && (a.units || []).some(function (x) { return x.unit === unit; })); }
/** 對某單位的同仁，呼叫者以多高的職級操作（兼任的店＝店長職級）；管不到 → 0 */
function clkRankFor_(a, unit) {
  var hit = (a.units || []).filter(function (x) { return x.unit === unit; })[0];
  return hit ? hit.rank : 0;
}
/** 呼叫者管得到的門市對應的打卡店代碼（多家＝兼任） */
function clkMyStoreCodes_(a) {
  var out = [];
  (a.units || []).forEach(function (x) { var st = clkStoreOfUnit_(x.unit); if (st && out.indexOf(st.store_code) === -1) out.push(st.store_code); });
  return out;
}
function clkActorLabel_(a) {
  if (a.selfEmp) return a.selfEmp;
  var u = findUsrRowById_(a.user.id);
  return u ? stfStr_(u.values[USR_COL.username]) : String(a.user.id);
}
/** 需要「總部或店長」；回 actor 或錯誤 */
function clkNeedActor_(token, payload) {
  var a = clkActor_(token, payload);
  if (!a.ok) return a;
  if (!a.isHq && !a.scope) return clkErr_('no_perm', CLK_MSG.NO_PERM);
  return a;
}
function clkNeedHq_(token) {
  var a = clkActor_(token);
  if (!a.ok) return a;
  if (!a.isHq) return clkErr_('no_perm', CLK_MSG.NO_PERM);
  return a;
}

// ============================================================
// 4. 停用／復職（沿用第一期 staffSetActive 的寫法）
// ============================================================

function clkDisableStaff_(s, by, detail, d) {
  var v = s.values.slice(0, STF_COL_COUNT);
  var status = stfStr_(v[STF_COL.status]);
  if (status === 'disabled') return clkErr_('already_disabled', CLK_MSG.ALREADY_DISABLED);
  // 平台帳號列遺失也要把 staff 標停用（店端停用單才驗得過、才發得出去）；回 warn 讓呼叫端記錄、進首頁異常
  var userRow = findUsrRowById_(stfStr_(v[STF_COL.user_id]));
  v[STF_COL.prev_status] = status;
  v[STF_COL.status] = 'disabled';
  v[STF_COL.updated_at] = clkNowText_(d);
  if (userRow) {
    stfSheet_(USR_SHEET_USERS).getRange(userRow.row, USR_COL.active + 1).setValue('FALSE');
    setTokenAfter_(userRow.row);
  }
  stfWriteRow_(STF_SHEET, s.row, v, STF_COL_COUNT);
  if (typeof lineAutoRevoke_ === 'function') lineAutoRevoke_(s.row);   // 停用＝LINE 開通／重設也收回（LineAuth.gs；失敗不擋停用）
  stfLog_(s.emp, 'disable', by, detail || '');
  if (typeof permAuditDisabled_ === 'function') permAuditDisabled_(by, v);   // 離職停用收回的權限留一筆異動紀錄
  return userRow ? { ok: true } : { ok: true, warn: 'user_missing' };
}
function clkEnableStaff_(s, by, detail, d) {
  var v = s.values.slice(0, STF_COL_COUNT);
  if (stfStr_(v[STF_COL.status]) !== 'disabled') return clkErr_('not_disabled', CLK_MSG.NOT_DISABLED);
  var userRow = findUsrRowById_(stfStr_(v[STF_COL.user_id]));
  if (!userRow) return clkErr_('not_found', CLK_MSG.NOT_FOUND);
  var prev = stfStr_(v[STF_COL.prev_status]);
  v[STF_COL.status] = STF_STATUSES.indexOf(prev) !== -1 && prev !== 'disabled' ? prev : 'pending';
  v[STF_COL.prev_status] = '';
  v[STF_COL.updated_at] = clkNowText_(d);
  stfSheet_(USR_SHEET_USERS).getRange(userRow.row, USR_COL.active + 1).setValue('TRUE');
  stfWriteRow_(STF_SHEET, s.row, v, STF_COL_COUNT);
  stfLog_(s.emp, 'enable', by, detail || '');
  if (typeof permAuditEnabled_ === 'function') permAuditEnabled_(by, v);   // 恢復的權限留一筆異動紀錄
  return { ok: true };
}

// ============================================================
// 5. 新增（店長／總部）— staffCreateByUnit
// ============================================================

function clkPayloadTooLong_(payload, fields, max) {
  return fields.some(function (f) { return stfTooLong_(payload[f], max); });
}

/** 新增同仁共用的組織欄驗證；回 {error,code} 或 {unit,brand,dept,title} */
function clkResolveOrg_(a, payload) {
  var org = a.org;
  var unit = a.isHq ? stfStr_(payload.unit) : a.scope.unit;   // 店長：只用自己管的門市（clkActor_ 依 payload.unit 從清單挑；管不到的照舊忽略、用第一家）
  if (!unit) return clkErr_('bad_input', CLK_MSG.UNIT_REQUIRED);
  var u = org.unit[unit];
  if (!u || !u.active) return clkErr_('bad_input', '請選擇單位');
  var dept = a.isHq ? stfStr_(payload.dept) : '';
  var title = stfStr_(payload.title);
  var err = stfValidateOrg_(org, { brand: u.parent, unit: unit, dept: dept, title: title });
  if (err) return clkErr_('bad_input', err);
  if (!a.isHq && org.title[title].rank > a.rank) return clkErr_('no_perm', CLK_MSG.TITLE_ABOVE_SELF);
  return { ok: true, unit: unit, brand: u.parent, dept: dept, title: title };
}

/** 同單位在職同名、或全名單有同名未認領 → 回錯誤，否則 null */
function clkNameClash_(name, unit, exceptEmp) {
  var all = clkStaffAll_();
  for (var i = 0; i < all.length; i++) {
    var s = all[i];
    if (s.emp === exceptEmp || clkNormName_(clkStaffName_(s)) !== clkNormName_(name) || clkStaffStatus_(s) === 'disabled') continue;
    if (clkStaffUnit_(s) === unit) return clkErr_('duplicate_name', CLK_MSG.NAME_CLASH_UNIT);
    if (clkStaffStatus_(s) === 'unclaimed') return clkErr_('duplicate_name', CLK_MSG.NAME_CLASH_UNCLAIMED);
  }
  return null;
}

function clkNewStaffRows_(empNo, name, o, hire, phone, nowText) {
  var uid = generateNextUserId_();
  var u = [];
  u[USR_COL.id] = uid; u[USR_COL.username] = empNo; u[USR_COL.name] = authSafeCell_(name); u[USR_COL.role] = 'staff';
  u[USR_COL.node] = ''; u[USR_COL.salt] = ''; u[USR_COL.hash] = ''; u[USR_COL.active] = 'TRUE';
  u[USR_COL.created_at] = nowText; u[USR_COL.last_login_at] = '';
  var row = [];
  for (var k = 0; k < STF_COL_COUNT + CLK_STAFF_EXTRA.length; k++) row.push('');
  row[STF_COL.emp_no] = empNo; row[STF_COL.user_id] = uid; row[STF_COL.name] = name; row[STF_COL.status] = 'unclaimed';
  row[STF_COL.brand] = o.brand; row[STF_COL.unit] = o.unit; row[STF_COL.dept] = o.dept; row[STF_COL.title] = o.title;
  row[STF_COL.phone] = phone; row[STF_COL.reset_fail] = 0; row[STF_COL.reset_lock_count] = 0; row[STF_COL.updated_at] = nowText;
  row[STF_COL_COUNT] = hire; row[STF_COL_COUNT + 1] = '';
  return { user: u, staff: row };
}

function handleStaffCreateByUnit_(token, payload) {
  var a = clkNeedActor_(token, payload);
  if (!a.ok) return a;
  payload = payload || {};
  if (stfTooLong_(payload.name, CLK_NAME_MAX)) return clkErr_('bad_input', CLK_MSG.NAME_TOO_LONG);
  if (clkPayloadTooLong_(payload, ['title', 'unit', 'dept'], STF_MAX.org)) return clkErr_('bad_input', CLK_MSG.BAD_INPUT);
  if (stfTooLong_(payload.phone, STF_MAX.phone) || stfTooLong_(payload.hire_date, STF_MAX.birthday)) return clkErr_('bad_input', CLK_MSG.BAD_INPUT);
  var ready = clkReady_();
  if (!ready.ok) return ready;

  var name = stfStr_(payload.name);
  if (!name) return clkErr_('bad_input', CLK_MSG.NAME_REQUIRED);
  if (name.length > CLK_NAME_MAX) return clkErr_('bad_input', CLK_MSG.NAME_TOO_LONG);
  if (clkNameBadStart_(name)) return clkErr_('bad_input', CLK_MSG.NAME_START);
  var o = clkResolveOrg_(a, payload);
  if (!o.ok) return o;
  var phone = stfPhone_(payload.phone);
  if (stfValidatePhone_(phone)) return clkErr_('bad_input', CLK_MSG.PHONE);
  var hire = stfStr_(payload.hire_date);
  var d = new Date();
  var today = clkTodayOf_(d);
  if (!clkValidYmd_(hire) || hire < '2000-01-01' || hire > clkAddDays_(today, CLK_LEAVE_FWD_DAYS)) return clkErr_('bad_input', CLK_MSG.HIRE_DATE);
  var clash = clkNameClash_(name, o.unit, '');
  // 只換提示文字：同名還沒開通的人，教他走「第一次使用→待審核」；錯誤碼、擋不擋都不變
  if (clash) return clash.error === CLK_MSG.NAME_CLASH_UNCLAIMED ? clkErr_('duplicate_name', CLK_MSG.NAME_CLASH_UNCLAIMED_ADD) : clash;

  var n = stfMaxEmpNum_() + 1;
  if (n > 999) return clkErr_('full', CLK_MSG.FULL);
  var empNo = stfEmpOf_(n);
  // emp_no 唯一：staff、users 兩邊都不能已經有這個編號（同時也被寫入鎖保護）
  if (stfFindByEmp_(empNo) || findUsrRowByUsername_(empNo)) return clkErr_('emp_conflict', CLK_MSG.EMP_CONFLICT);

  var nowText = clkNowText_(d);
  var rows = clkNewStaffRows_(empNo, name, o, hire, phone, nowText);
  var lockBlock = typeof permNewRowBlock_ === 'function' ? permNewRowBlock_(stfActorIsAdmin_(a.user), rows.staff.slice(0, STF_COL_COUNT)) : null;
  if (lockBlock) return lockBlock;
  var store = clkStoreOfUnit_(o.unit);
  var by = clkActorLabel_(a);
  // 同一支呼叫內寫完：users → staff → 待辦單 → log
  stfAppendBlock_(USR_SHEET_USERS, [rows.user], USR_COL_COUNT, false);
  stfAppendBlock_(STF_SHEET, [rows.staff], STF_COL_COUNT + CLK_STAFF_EXTRA.length, true);
  var jobId = null;
  if (store) {
    var job = clkEnqueue_({ kind: 'add', emp_no: empNo, store_code: store.store_code, name: name,
      expect: { emp_no: empNo, store_code: store.store_code, name: name, by: by, uid: String(a.user.id) } }, d, clkUsedIds_(clkJobs_()));
    jobId = job.job_id;
  }
  stfLog_(empNo, 'add_by_unit', a.user.id, '單位 ' + o.unit + (jobId ? '；待辦單 ' + jobId : '；無打卡'));
  return { ok: true, data: { emp_no: empNo, job_id: jobId, unit: o.unit, store_code: store ? store.store_code : null } };
}

// ============================================================
// 6. 離職登記／撤銷 — staffLeave／staffLeaveCancel
// ============================================================

function clkLeaveTarget_(token, payload) {
  var a = clkNeedActor_(token);
  if (!a.ok) return a;
  payload = payload || {};
  if (stfTooLong_(payload.emp_no, STF_MAX.emp_no)) return clkErr_('not_found', CLK_MSG.NOT_FOUND);
  var ready = clkReady_();
  if (!ready.ok) return ready;
  var s = clkStaffByEmp_(payload.emp_no);
  if (!s) return clkErr_('not_found', CLK_MSG.NOT_FOUND);
  if (a.selfEmp && a.selfEmp === s.emp) return clkErr_('self_leave', CLK_MSG.SELF_LEAVE);
  if (!clkCanManageUnit_(a, clkStaffUnit_(s))) return clkErr_('no_perm', CLK_MSG.NO_PERM);
  // 2026-10-25 審查 A-02：店長只能對職級比自己低的人登記／撤銷離職（同級也擋，Eason 決定；離職會停帳號，比審核嚴）
  if (!a.isHq) {
    var tt = a.org.title[stfStr_(s.values[STF_COL.title])];
    if ((tt ? tt.rank : 0) >= clkRankFor_(a, clkStaffUnit_(s))) return clkErr_('no_perm', CLK_MSG.LEAVE_RANK);
  }
  return { ok: true, a: a, s: s, d: new Date() };
}

/**
 * 離職登記的「檢查」段（staffLeave 與表單簽核「已處理」＝Approvals.gs handleApvHandle_ 共用同一套，規則只在這裡）：
 * t＝clkLeaveTarget_ 的成功結果。只讀、不寫。回 {ok:true, last_day, today} 或 clkErr_。
 */
function clkLeaveCheck_(t, lastDayRaw) {
  if (clkStaffStatus_(t.s) === 'disabled') return clkErr_('already_disabled', CLK_MSG.ALREADY_DISABLED);
  var lastDay = stfStr_(lastDayRaw);
  if (!clkValidYmd_(lastDay)) return clkErr_('bad_input', CLK_MSG.LAST_DAY_FORMAT);
  var today = clkTodayOf_(t.d);
  // 店長：最多往回補 7 天（含第 7 天）；總部不擋往回，但仍不收太遠的未來
  if (!t.a.isHq && lastDay < clkAddDays_(today, -CLK_LEAVE_BACK_DAYS)) return clkErr_('last_day_past', CLK_MSG.LAST_DAY_PAST);
  if (lastDay > clkAddDays_(today, CLK_LEAVE_FWD_DAYS)) return clkErr_('last_day_far', CLK_MSG.LAST_DAY_FAR);
  return { ok: true, last_day: lastDay, today: today };
}

/** 離職登記的「寫入」段：呼叫前必須先過 clkLeaveCheck_。同一天重複寫是冪等（只是把同一個日期再寫一次）。 */
function clkLeaveWrite_(t, chk) {
  var lastDay = chk.last_day, today = chk.today;
  clkSetStaffExtra_(t.s.row, t.s.hire, lastDay);
  stfLog_(t.s.emp, 'leave_set', t.a.user.id, 'last_day');
  // 2026-10-30 Eason 照推薦：離職日 ≤ 台北今天 → 當場踢掉他所有登入（之後登入／me／代轉由 clkLeaveBlocks_ 擋）；未來日期照舊等每晚同步停用
  if (lastDay <= today) {
    var ur = typeof findUsrRowById_ === 'function' ? findUsrRowById_(stfStr_(t.s.values[STF_COL.user_id])) : null;
    if (ur && typeof setTokenAfter_ === 'function') setTokenAfter_(ur.row);
  }
  return { ok: true, data: { emp_no: t.s.emp, last_day: lastDay, can_cancel: lastDay >= today } };
}

function handleStaffLeave_(token, payload) {
  var t = clkLeaveTarget_(token, payload);
  if (!t.ok) return t;
  var chk = clkLeaveCheck_(t, payload.last_day);
  if (!chk.ok) return chk;
  return clkLeaveWrite_(t, chk);
}

/**
 * 登入／token 守門（Staff.gs stfLoginGate_ 呼叫，2026-10-30 Eason 照推薦「離職當場停」）：
 * 在職但登記的離職日 ≤ 台北今天 → 回擋下訊息（視同停用）；撤銷離職（清掉 last_day）後就放行；未來日期放行。沒有名單分頁或找不到人 → null。
 * 每晚 00:10 同步把這些人真的停用的流程不變，這裡只是把「當天到隔天 00:10」這段空窗補起來。
 */
function clkLeaveBlocks_(empNo) {
  if (!clkSheetsReady_()) return null;
  var s = clkStaffByEmp_(empNo);
  if (!s || !s.last) return null;
  var today = clkTodayOf_(new Date());
  if (s.last > today) return null;
  // 預先登記、日子到了（沒人呼叫過 setTokenAfter_）：第一次擋下時補寫 token_after，營運系統沿用 token_after 的 session 才會被刪（對抗驗證 2026-10-30）。
  // 只在 token_after 早於台北今天 00:00 時寫一次，之後的請求不再寫；撤銷離職不回退 token_after（本來就要重登）。
  try {
    var ur = typeof findUsrRowById_ === 'function' ? findUsrRowById_(stfStr_(s.values[STF_COL.user_id])) : null;
    if (ur && typeof setTokenAfter_ === 'function') {
      var ta = Number(ur.values[AUTH_USERS_COL.token_after]) || 0;
      if (ta < Date.parse(today + 'T00:00:00+08:00')) setTokenAfter_(ur.row);
    }
  } catch (e) { /* 踢人失敗不影響擋下 */ }
  return CLK_MSG.LEFT;
}

/** 是不是店長／值班主管：職稱店長或廠長、兼任店長，或打卡端標成值班主管（已確認的對照）。只回是/否 */
function clkIsStoreLead_(s) {
  if (STF_STORE_HEAD_TITLES.indexOf(stfStr_(s.values[STF_COL.title])) !== -1) return true;
  if (typeof permActingUnitsOf_ === 'function' && permActingUnitsOf_(s.emp).length) return true;
  return clkMaps_().some(function (m) {
    return m.emp_no === s.emp && m.state === 'confirmed' && stfStr_(m.duty_mgr).toUpperCase() === 'TRUE';
  });
}

/**
 * 離職／停用時「系統不會全部幫你做」的提醒資料（docs/personnel/spec.md「離職提醒」）。純讀取、不寫任何東西。
 * 權限與登記離職同一套（clkLeaveTarget_）；只回件數與是/否，不回單號、內容或送件人。
 * pending_self_sign＝要他本人簽名的件數、pending_sign＝其他輪到他簽的件數；兩個都是 null 表示表單簽核還沒建表。
 */
function handleStaffLeaveChecklist_(token, payload) {
  // 唯讀 action 不上鎖：分頁沒備齊時不能讓 clkReady_ 順手建表（同 apvLeaveInfo_）
  if (!stfSheetsReady_() || !clkSheetsReady_() || !clkStaffExtraReady_() || clkHeaderProblem_()) return clkErr_('setup_failed', '打卡分頁還沒備齊');
  var t = clkLeaveTarget_(token, payload);
  if (!t.ok) return t;
  var n = typeof apvPendingSignCounts_ === 'function' ? apvPendingSignCounts_(t.s.emp) : null;
  return { ok: true, data: { emp_no: t.s.emp, pending_self_sign: n ? n.self : null, pending_sign: n ? n.other : null,
    store_lead: clkIsStoreLead_(t.s) } };
}

function handleStaffLeaveCancel_(token, payload) {
  var t = clkLeaveTarget_(token, payload);
  if (!t.ok) return t;
  if (clkStaffStatus_(t.s) === 'disabled') return clkErr_('already_disabled', CLK_MSG.ALREADY_DISABLED);
  if (!t.s.last) return clkErr_('no_leave', CLK_MSG.NO_LEAVE);
  if (t.s.last < clkTodayOf_(t.d)) return clkErr_('leave_passed', CLK_MSG.LEAVE_PASSED);
  clkSetStaffExtra_(t.s.row, t.s.hire, '');
  stfLog_(t.s.emp, 'leave_cancel', t.a.user.id, 'last_day');
  return { ok: true, data: { emp_no: t.s.emp } };
}

// ============================================================
// 7. 改名、復職（spec §4.8）
// ============================================================

function handleStaffRename_(token, payload) {
  var a = clkNeedHq_(token);
  if (!a.ok) return a;
  payload = payload || {};
  if (stfTooLong_(payload.name, CLK_NAME_MAX)) return clkErr_('bad_input', CLK_MSG.NAME_TOO_LONG);
  var ready = clkReady_();
  if (!ready.ok) return ready;
  var s = clkStaffByEmp_(payload.emp_no);
  if (!s) return clkErr_('not_found', CLK_MSG.NOT_FOUND);
  var name = stfStr_(payload.name);
  if (!name) return clkErr_('bad_input', CLK_MSG.NAME_REQUIRED);
  if (clkNameBadStart_(name)) return clkErr_('bad_input', CLK_MSG.NAME_START);
  if (name === clkStaffName_(s)) return clkErr_('no_change', CLK_MSG.NAME_SAME);
  var clash = clkNameClash_(name, clkStaffUnit_(s), s.emp);
  if (clash) return clash;
  var d = new Date();
  var v = s.values.slice(0, STF_COL_COUNT);
  v[STF_COL.name] = name;
  v[STF_COL.updated_at] = clkNowText_(d);
  stfWriteRow_(STF_SHEET, s.row, v, STF_COL_COUNT);
  var userRow = findUsrRowById_(stfStr_(v[STF_COL.user_id]));
  if (userRow) stfSheet_(USR_SHEET_USERS).getRange(userRow.row, USR_COL.name + 1).setValue(authSafeCell_(name));
  // 已有對照的店：先標「打卡姓名不同」，下一次每日同步會用真正的名冊重算
  var pending = [];
  clkConfirmedOf_(clkMaps_(), s.emp).forEach(function (m) {
    var st = clkGetState_(CLK_PROP_SYNC_PREFIX + m.store_code, { at: '', unmapped: [], name_diff: [], payroll_diff: [] });
    if (!st.name_diff.some(function (x) { return x.emp_no === s.emp && x.emp_id === m.emp_id; })) {
      st.name_diff.push({ emp_no: s.emp, emp_id: m.emp_id });
      clkSetSyncState_(CLK_PROP_SYNC_PREFIX + m.store_code, st);
    }
    pending.push(m.store_code);
  });
  stfLog_(s.emp, 'rename', a.user.id, 'name；打卡待改 ' + pending.length + ' 家');
  return { ok: true, data: { emp_no: s.emp, name: name, clock_stores_to_fix: pending } };
}

/**
 * 復職（總部）。preview:true → 只列出過去的對照讓總部勾；否則 accounts＝要恢復打卡的帳號 [{store_code, emp_id}]，
 * 同一支呼叫內：staff 恢復＋清 last_day＋每個帳號發一張 reactivate 單。
 * 同一家店可能有兩個帳號（生效的＋確定是本人的待確認），所以用「店＋打卡編號」認。沒帶 accounts（舊畫面只送 stores 店代碼）→ 照舊只列、只恢復生效的那筆（一家最多一筆）。
 */
function handleStaffReinstate_(token, payload) {
  var a = clkNeedHq_(token);
  if (!a.ok) return a;
  payload = payload || {};
  var ready = clkReady_();
  if (!ready.ok) return ready;
  var s = clkStaffByEmp_(payload.emp_no);
  if (!s) return clkErr_('not_found', CLK_MSG.NOT_FOUND);
  if (clkStaffStatus_(s) !== 'disabled') return clkErr_('not_disabled', CLK_MSG.NOT_DISABLED);
  var byAcct = Array.isArray(payload.accounts);
  var maps = byAcct ? clkOwnMapsOf_(clkMaps_(), clkJobs_(), s.emp) : clkConfirmedOf_(clkMaps_(), s.emp);
  var org = stfReadOrg_();
  var past = maps.map(function (m) {
    var st = clkStoreByCode_(m.store_code);
    return { store_code: m.store_code, store_name: st ? st.store_name : '', emp_id: m.emp_id, role: m.role, state: m.state, roster_active: m.roster_active === 'TRUE',
      cross_brand: !!clkCrossBrandMsg_(clkUnitBrand_(clkStaffUnit_(s), org), clkStoreBrand_(st, org), org) };
  });
  if (payload.preview === true) return { ok: true, data: { emp_no: s.emp, preview: true, maps: past } };

  var pick = byAcct ? payload.accounts.map(function (c) { return { store: clkCode_(c && c.store_code), eid: clkEid_(c && c.emp_id) }; })
    : (Array.isArray(payload.stores) ? payload.stores : []).map(function (c) { return { store: clkCode_(c) }; });
  var isPick = function (c, m) { return m.store_code === c.store && (!byAcct || m.emp_id === c.eid); };
  var bad = pick.filter(function (c) { return !maps.some(function (m) { return isPick(c, m); }); });
  if (bad.length) return clkErr_('no_map', CLK_MSG.NO_MAP);
  // 跨品牌的舊對照不准恢復（預覽照列，cross_brand 標起來讓畫面提示）
  for (var ci = 0; ci < pick.length; ci++) {
    var cmsg = clkCrossBrandMsg_(clkUnitBrand_(clkStaffUnit_(s), org), clkStoreBrand_(clkStoreByCode_(pick[ci].store), org), org);
    if (cmsg) return clkErr_('cross_brand', cmsg);
  }
  var d = new Date();
  var res = clkEnableStaff_(s, a.user.id, 'reinstate', d);
  if (!res.ok) return res;
  clkSetStaffExtra_(s.row, s.hire, '');
  var jobs = clkJobs_();
  var used = clkUsedIds_(jobs);
  var made = [];
  maps.forEach(function (m) {
    if (!pick.some(function (c) { return isPick(c, m); }) || clkOpenJob_(jobs, 'reactivate', s.emp, m.store_code, m.emp_id)) return;
    var j = clkEnqueue_({ kind: 'reactivate', emp_no: s.emp, store_code: m.store_code, emp_id: m.emp_id,
      expect: { map: m.store_code + ':' + m.emp_id, emp_no: s.emp, state: m.state, staff: 'active', by: clkActorLabel_(a), uid: String(a.user.id) } }, d, used);
    made.push(j.job_id);
    clkMapSave_(m, d);   // kept_home 記號過期：恢復失敗也等下次同步看實際狀態
  });
  stfLog_(s.emp, 'reinstate', a.user.id, '恢復打卡 ' + made.length + ' 家');
  return { ok: true, data: { emp_no: s.emp, job_ids: made } };
}

// ============================================================
// 8. 打卡對照：建立／列表／決定
// ============================================================

function clkOrgOfStaff_(s, org) {
  var u = org.unit[clkStaffUnit_(s)];
  return { unit: clkStaffUnit_(s), unit_name: u ? u.name : '' };
}

/** 總部按「建立打卡對照」：做前置檢查，通過就寫一張 kind=build 的待辦單，同步員撿到後拉六店名冊再呼叫 clockMapBuildApply_ */
function handleClockMapBuild_(token) {
  var a = clkNeedHq_(token);
  if (!a.ok) return a;
  var ready = clkReady_();
  if (!ready.ok) return ready;
  var all = clkStaffAll_();
  var have = {};
  all.forEach(function (s) { have[s.emp] = true; });
  for (var i = 1; i <= CLK_BASELINE_COUNT; i++) {
    if (!have[stfEmpOf_(i)]) return clkErr_('precheck_baseline', CLK_MSG.PRECHECK_BASELINE);
  }
  var seen = {}, dup = 0;
  all.forEach(function (s) {
    if (clkStaffStatus_(s) === 'disabled') return;
    var n = clkNormName_(clkStaffName_(s));
    if (n === '') return;
    if (seen[n]) dup++; seen[n] = true;
  });
  if (dup) return clkErr_('precheck_dup_name', CLK_MSG.PRECHECK_DUP_NAME);
  var jobs = clkJobs_();
  if (jobs.some(function (j) { return j.state === 'pending' || j.state === 'running' || j.state === 'failed'; })) {
    return clkErr_('precheck_outbox', CLK_MSG.PRECHECK_OUTBOX);
  }
  if (!clkStores_().some(function (s) { return s.enabled; })) return clkErr_('precheck_no_store', CLK_MSG.PRECHECK_NO_STORE);
  var d = new Date();
  var job = clkEnqueue_({ kind: 'build', expect: { by: clkActorLabel_(a), uid: String(a.user.id) } }, d, clkUsedIds_(jobs));
  stfLog_('', 'map_build', a.user.id, job.job_id);
  return { ok: true, data: { job_id: job.job_id } };
}

function clkMapRowView_(m, s, org, stores) {
  var st = stores[m.store_code];
  var o = s ? clkOrgOfStaff_(s, org) : { unit: '', unit_name: '' };
  return { emp_no: m.emp_no, name: s ? clkStaffName_(s) : '', unit: o.unit, unit_name: o.unit_name,
    store_code: m.store_code, store_name: st ? st.store_name : '', emp_id: m.emp_id, role: m.role, state: m.state,
    source: m.source, roster_active: m.roster_active === 'TRUE' ? true : (m.roster_active === 'FALSE' ? false : null),
    last_punch: m.last_punch, pinned: clkPins_()[m.emp_no] === m.store_code };
}
function clkStoreIndex_() { var o = {}; clkStores_().forEach(function (s) { o[s.store_code] = s; }); return o; }
function clkStaffIndex_() { var o = {}; clkStaffAll_().forEach(function (s) { o[s.emp] = s; }); return o; }

function handleClockMapList_(token) {
  var a = clkNeedActor_(token);
  if (!a.ok) return a;
  if (!clkSheetsReady_()) return { ok: true, data: { suggested: [], confirmed: [], needs_hq: [], candidates: [], confirmed_count: 0, built_at: '' } };
  var stores = clkStoreIndex_(), staff = clkStaffIndex_();
  var myStoresL = clkMyStoreCodes_(a);
  var maps = clkMapsFor_(a);
  var suggested = maps.filter(function (m) {
    if (m.state !== 'suggested' || !m.emp_no) return false;
    // 店長：對照列的 store_code 屬於他單位對應的店就看得到（包含單位還是空的未認領者）
    return a.isHq || myStoresL.indexOf(m.store_code) !== -1;
  }).map(function (m) { return clkMapRowView_(m, staff[m.emp_no], a.org, stores); });
  var data = { suggested: suggested, confirmed: [], needs_hq: [], candidates: [], confirmed_count: maps.filter(function (m) { return m.state === 'confirmed'; }).length, built_at: '' };
  if (a.isHq) {
    // 全部已生效對照（總部才有；店長看到空陣列）
    data.confirmed = maps.filter(function (m) { return m.state === 'confirmed' && m.emp_no; })
      .map(function (m) { return clkMapRowView_(m, staff[m.emp_no], a.org, stores); });
    var st = clkGetState_(CLK_PROP_MAP_STATE, { built_at: '', candidates: [], needs_hq: [], excluded: [] });
    data.built_at = st.built_at || '';
    data.candidates = st.candidates || [];
    data.needs_hq = (st.needs_hq || []).map(function (n) {
      var opts = (n.emp_nos || []).map(function (e) {
        var s = staff[e];
        return s ? { emp_no: e, name: clkStaffName_(s), unit: clkStaffUnit_(s) } : { emp_no: e, name: '', unit: '' };
      });
      return { kind: n.kind, name: n.name, entries: n.entries, options: opts };
    });
  }
  return { ok: true, data: data };
}

/**
 * 決定一筆對照。payload：{store_code, emp_id, decision:'confirm'|'reject', emp_no?, role?}
 * - 店長：只能決定自己單位、state＝suggested 的列；confirm＝生效；reject＝標 rejected 並轉總部（needs_hq）。
 * - 總部：可指定 emp_no（把任一打卡編號指給任一 DZY）、可改已 confirmed 的列。
 */
function handleClockMapDecide_(token, payload) {
  var a = clkNeedActor_(token);
  if (!a.ok) return a;
  payload = payload || {};
  var ready = clkReady_();
  if (!ready.ok) return ready;
  var store = clkCode_(payload.store_code), eid = clkEid_(payload.emp_id), decision = stfStr_(payload.decision);
  if (!store || !eid || (decision !== 'confirm' && decision !== 'reject')) return clkErr_('bad_input', CLK_MSG.BAD_INPUT);
  if (stfTooLong_(payload.emp_id, 32) || stfTooLong_(payload.store_code, 16)) return clkErr_('bad_input', CLK_MSG.BAD_INPUT);
  var st = clkStoreByCode_(store);
  if (!st) return clkErr_('bad_input', CLK_MSG.BAD_INPUT);
  var maps = clkMaps_();
  var row = clkMapFind_(maps, store, eid);
  var d = new Date();
  var by = clkActorLabel_(a);
  var emp = row ? row.emp_no : '';

  // 只給總部的待確認帳號：店長按什麼、什麼時候按都是沒權限（先於下面「送出中」，不透露有單在跑）
  if (!a.isHq && row && clkIsHeldAdd_(row, clkJobs_())) return clkErr_('no_perm', CLK_MSG.NO_PERM);
  // 這個打卡編號有送出中（running）的單時禁止改綁／退回：單送出的是舊對照，回填會蓋到新對照
  var targetEmp = (a.isHq && payload.emp_no !== undefined && payload.emp_no !== '') ? stfNormEmp_(payload.emp_no) : emp;
  // 不以對照列存在為前提（補償單沒有對照列）；lease 過期的 running 視同 pending，不擋
  if ((!row || decision === 'reject' || row.emp_no !== targetEmp) && clkInFlightFor_(store, eid, clkNowText_(d))) {
    return clkErr_('job_open', CLK_MSG.JOB_OPEN);
  }
  if (!a.isHq) {
    // 店長：必須是自己單位、suggested、而且不能改指給別人
    if (!row || row.state !== 'suggested') return clkErr_('dead_state', CLK_MSG.DEAD_STATE);
    // 店長只能決定「自己店」那家打卡帳號的對照（不看 DZY 單位：未認領的人單位是空的）
    if (clkMyStoreCodes_(a).indexOf(row.store_code) === -1) return clkErr_('no_perm', CLK_MSG.NO_PERM);
    if (payload.emp_no !== undefined && stfNormEmp_(payload.emp_no) !== row.emp_no) return clkErr_('no_perm', CLK_MSG.NO_PERM);
  } else if (payload.emp_no !== undefined && payload.emp_no !== '') {
    emp = stfNormEmp_(payload.emp_no);
  }

  if (decision === 'reject') {
    if (!row) return clkErr_('dead_state', CLK_MSG.DEAD_STATE);
    var wasOwner = row.emp_no;
    row.state = 'rejected'; row.confirmed_by = by; row.confirmed_at = clkNowText_(d);
    clkMapSave_(row, d);
    clkForgetKept_(store, eid);
    if (!a.isHq) {   // 店長按「不對」→ 轉總部
      var ms = clkGetState_(CLK_PROP_MAP_STATE, { built_at: '', candidates: [], needs_hq: [], excluded: [] });
      var who = clkStaffByEmp_(wasOwner);
      ms.needs_hq = (ms.needs_hq || []).filter(function (n) { return !(n.kind === 'escalated' && n.entries && n.entries[0] && n.entries[0].store_code === store && n.entries[0].emp_id === eid); });
      ms.needs_hq.push({ kind: 'escalated', name: who ? clkStaffName_(who) : '', entries: [{ store_code: store, emp_id: eid }], emp_nos: [wasOwner] });
      clkSetState_(CLK_PROP_MAP_STATE, ms);
    }
    stfLog_(wasOwner, 'map_reject', a.user.id, store + ':' + eid);
    return { ok: true, data: { store_code: store, emp_id: eid, state: 'rejected', escalated: !a.isHq } };
  }

  // confirm
  if (!emp) return clkErr_('bad_input', CLK_MSG.BAD_INPUT);
  var target = clkStaffByEmp_(emp);
  if (!target) return clkErr_('not_found', CLK_MSG.NOT_FOUND);
  // 跨品牌（2026-11-09）：手動確認／指定也擋，規則同 7A。已經生效給同一人的對照只是改主店／支援，不擋（舊資料才改得動）
  if (!(row && row.state === 'confirmed' && row.emp_no === emp)) {
    var xOrg = stfReadOrg_();
    var xUnit = clkStaffUnit_(target);
    var xWho = xUnit ? clkUnitBrand_(xUnit, xOrg) : clkConfirmedOf_(maps, emp).reduce(function (b, m) {   // 單位空白（還沒認領）才看已綁的店
      return b || (m.store_code === store ? '' : clkStoreBrand_(clkStoreByCode_(m.store_code), xOrg));
    }, '');
    var xMsg = clkCrossBrandMsg_(xWho, clkStoreBrand_(st, xOrg), xOrg);
    if (xMsg) return clkErr_('cross_brand', xMsg);
  }
  // 同人同店只一個 confirmed
  var quiet = a.isHq ? [] : clkQuietMapsOf_(maps, clkJobs_(), emp);   // 店長：那家店已有、但不生效的帳號也算已有（總部可以直接改認另一個編號）
  var clash = clkConfirmedOf_(maps, emp).concat(quiet).filter(function (m) { return m.store_code === store && m.emp_id !== eid; });
  if (clash.length) return clkErr_('dup_confirmed', CLK_MSG.DUP_CONFIRMED);
  // 一個打卡編號只能對一個人：已經 confirmed 給別人的，不能被店長改；總部可以（記 log）
  if (row && row.state === 'confirmed' && row.emp_no !== emp && !a.isHq) return clkErr_('emp_id_taken', CLK_MSG.EMP_ID_TAKEN);
  var roleAsked = a.isHq ? stfStr_(payload.role) : '';
  var role = roleAsked || (row && row.role) || '';
  if (['home', 'support'].indexOf(role) === -1 && role !== '') return clkErr_('bad_input', CLK_MSG.BAD_INPUT);
  if (!role) {
    var hs = clkHomeStoreFor_(target, maps);
    role = (hs.store === store) ? 'home' : 'support';
  }
  // 推算的 home 不去搶已經生效的主店 → 支援。待確認列上原本就猜成主店的，只有總部（沒指名角色）能這樣改；店長照舊報 home_exists，不能自己把人變成本店支援
  if ((a.isHq ? !roleAsked : !(row && row.role)) && role === 'home' && clkHasOtherHome_(maps, emp, store)) role = 'support';
  if (role === 'home' && (clkHasOtherHome_(maps, emp, store) || quiet.some(function (m) { return m.store_code !== store; }))) {
    return clkErr_('home_exists', CLK_MSG.HOME_EXISTS);
  }
  if (!row) {
    row = clkNewMap_(emp, store, eid, role, 'confirmed', 'name_match', '', by, d);
  } else {
    row.emp_no = emp; row.role = role; row.state = 'confirmed'; row.confirmed_by = by; row.confirmed_at = clkNowText_(d);
    clkMapSave_(row, d);
  }
  clkForgetKept_(store, eid);
  stfLog_(emp, 'map_confirm', a.user.id, store + ':' + eid + ' ' + role);
  return { ok: true, data: { emp_no: emp, store_code: store, emp_id: eid, role: role, state: 'confirmed' } };
}

/**
 * 總部指定主店（釘選）。payload：{emp_no, store_code}；store_code 空字串＝清除釘選。
 * 該人在該店必須有 confirmed 對照（bad_input）。立刻把那店 confirmed 對照設 home、其他 confirmed 設 support；
 * 不改 state、不發任何打卡單。釘選存 Script Property CLOCK_HOME_PIN；每日重算與 build／decide 都尊重它
 * （單位對得到店的人仍以單位為準；釘選的對照被停用或 rejected 時自動失效）。
 */
function handleClockSetHome_(token, payload) {
  var a = clkNeedHq_(token);
  if (!a.ok) return a;
  payload = payload || {};
  var ready = clkReady_();
  if (!ready.ok) return ready;
  var s = clkStaffByEmp_(payload.emp_no);
  if (!s) return clkErr_('not_found', CLK_MSG.NOT_FOUND);
  var store = clkCode_(payload.store_code);
  var d = new Date();
  var pins = clkPins_();
  if (!store) {
    delete pins[s.emp];
    clkSetState_(CLK_PROP_HOME_PIN, pins);
    var n = clkRecomputeRoles_(s.emp, d, 'unpin');
    stfLog_(s.emp, 'home_pin', a.user.id, 'clear');
    return { ok: true, data: { emp_no: s.emp, store_code: '', pinned: false, role_changes: n } };
  }
  var maps = clkMaps_();
  if (!clkStoreByCode_(store) || !maps.some(function (m) { return m.emp_no === s.emp && m.store_code === store && m.state === 'confirmed'; })) {
    return clkErr_('bad_input', '這位同仁在這家店沒有生效的打卡對照，不能指定為主店');
  }
  pins[s.emp] = store;
  clkSetState_(CLK_PROP_HOME_PIN, pins);
  var changed = 0;
  maps.forEach(function (m) {
    if (m.emp_no !== s.emp || m.state !== 'confirmed') return;
    var want = m.store_code === store ? 'home' : 'support';
    if (m.role !== want) { clkSetRole_(m, want, d); changed++; }
    else if (want === 'home') clkMapSave_(m, d);   // 總部又確認一次：kept_home 記號過期
  });
  stfLog_(s.emp, 'home_pin', a.user.id, store);
  return { ok: true, data: { emp_no: s.emp, store_code: store, pinned: true, role_changes: changed } };
}

/** 總部確認候選新人是真人 → 補 DZY（unclaimed）＋把他在各店的打卡編號全部 confirmed。payload：{candidate_key, unit, title, dept?, hire_date?} */
function handleClockCandidateCreate_(token, payload) {
  var a = clkNeedHq_(token);
  if (!a.ok) return a;
  payload = payload || {};
  var ready = clkReady_();
  if (!ready.ok) return ready;
  var ms = clkGetState_(CLK_PROP_MAP_STATE, { built_at: '', candidates: [], needs_hq: [], excluded: [] });
  var cand = null;
  (ms.candidates || []).forEach(function (c) { if (c.key === stfStr_(payload.candidate_key)) cand = c; });
  if (!cand) return clkErr_('not_found', '找不到這個候選新人');
  var unit = stfStr_(payload.unit);
  if (!unit && cand.entries[0]) {
    // 店 → 單位：該店只對一個單位才可預設；總部這種對到多個單位的店不得自動猜，要總部指定
    var s0 = clkStoreByCode_(cand.entries[0].store_code);
    var us0 = s0 ? clkUnitsOf_(s0) : [];
    if (us0.length > 1) return clkErr_('bad_input', '這家店對應多個單位（' + us0.join('、') + '），請指定單位');
    unit = us0[0] || '';
  }
  var o = clkResolveOrg_(a, { unit: unit, title: payload.title, dept: payload.dept });
  if (!o.ok) return o;
  var hire = stfStr_(payload.hire_date);
  if (hire && !clkValidYmd_(hire)) return clkErr_('bad_input', CLK_MSG.HIRE_DATE);
  var name = stfStr_(cand.name);
  if (name.length > CLK_NAME_MAX) return clkErr_('bad_input', CLK_MSG.NAME_TOO_LONG);
  if (clkNameBadStart_(name)) return clkErr_('bad_input', CLK_MSG.NAME_START);
  var clash = clkNameClash_(name, o.unit, '');
  if (clash) return clash;
  var nowC = clkNowText_(new Date());
  if (cand.entries.some(function (e) { return clkInFlightFor_(clkCode_(e.store_code), clkEid_(e.emp_id), nowC); })) return clkErr_('job_open', CLK_MSG.JOB_OPEN);
  var n = stfMaxEmpNum_() + 1;
  if (n > 999) return clkErr_('full', CLK_MSG.FULL);
  var empNo = stfEmpOf_(n);
  if (stfFindByEmp_(empNo) || findUsrRowByUsername_(empNo)) return clkErr_('emp_conflict', CLK_MSG.EMP_CONFLICT);
  var d = new Date();
  var rows = clkNewStaffRows_(empNo, name, o, hire, '', clkNowText_(d));
  stfAppendBlock_(USR_SHEET_USERS, [rows.user], USR_COL_COUNT, false);
  stfAppendBlock_(STF_SHEET, [rows.staff], STF_COL_COUNT + CLK_STAFF_EXTRA.length, true);
  var home = clkStoreOfUnit_(o.unit), homeDone = false, by = clkActorLabel_(a);
  cand.entries.forEach(function (e) {
    var role = (home && home.store_code === e.store_code && !homeDone) ? 'home' : 'support';
    if (role === 'home') homeDone = true;
    clkNewMap_(empNo, e.store_code, clkEid_(e.emp_id), role, 'confirmed', 'roster_seen', true, by, d);
  });
  ms.candidates = ms.candidates.filter(function (c) { return c.key !== cand.key; });
  clkSetState_(CLK_PROP_MAP_STATE, ms);
  stfLog_(empNo, 'add_from_candidate', a.user.id, '單位 ' + o.unit);
  return { ok: true, data: { emp_no: empNo, unit: o.unit } };
}

/** 總部排除候選新人（TEST、錯字）：之後重建對照不會再出現 */
function handleClockCandidateDismiss_(token, payload) {
  var a = clkNeedHq_(token);
  if (!a.ok) return a;
  payload = payload || {};
  var ms = clkGetState_(CLK_PROP_MAP_STATE, { built_at: '', candidates: [], needs_hq: [], excluded: [] });
  var cand = null;
  (ms.candidates || []).forEach(function (c) { if (c.key === stfStr_(payload.candidate_key)) cand = c; });
  if (!cand) return clkErr_('not_found', '找不到這個候選新人');
  ms.excluded = ms.excluded || [];
  cand.entries.forEach(function (e) { ms.excluded.push(e.store_code + ':' + clkEid_(e.emp_id)); });
  ms.candidates = ms.candidates.filter(function (c) { return c.key !== cand.key; });
  clkSetState_(CLK_PROP_MAP_STATE, ms);
  stfLog_('', 'candidate_dismiss', a.user.id, cand.key);
  return { ok: true, data: { candidate_key: cand.key } };
}

// ============================================================
// 9. 待辦單：重試、狀態、打卡連結
// ============================================================

function handleClockOutboxRetry_(token, payload) {
  var a = clkNeedHq_(token);
  if (!a.ok) return a;
  var ready = clkReady_();
  if (!ready.ok) return ready;
  var jobs = clkJobs_();
  var j = clkJobById_(jobs, stfStr_(payload && payload.job_id));
  if (!j) return clkErr_('no_job', CLK_MSG.NO_JOB);
  var stuck = clkJobStuck_(j, clkNowText_(new Date()));
  if (!stuck) return clkErr_('not_retryable', CLK_MSG.NOT_RETRYABLE);
  var d = new Date(), ex = clkJson_(j.expect_json, {});
  if (ex.requeued) { delete ex.requeued; j.expect_json = JSON.stringify(ex); }   // 總部親自按重試：照一般單
  j.state = 'pending'; j.tries = 0; j.next_at = clkNowText_(d); j.lease_until = ''; j.last_error = '';
  clkJobSave_(j, d);
  stfLog_(j.emp_no, 'outbox_retry', a.user.id, j.job_id);
  return { ok: true, data: { job_id: j.job_id, state: 'pending' } };
}

/**
 * 結案：永久失敗（或卡住）的單不會自己消失，總部確認不用做了就取消（failed → cancelled，記原因與 staff_log）。
 * 輸入 {job_id, reason?}。只有 failed，或未完成且 tries≥3 的單可取消。
 */
function handleClockOutboxCancel_(token, payload) {
  var a = clkNeedHq_(token);
  if (!a.ok) return a;
  var ready = clkReady_();
  if (!ready.ok) return ready;
  payload = payload || {};
  var j = clkJobById_(clkJobs_(), stfStr_(payload.job_id));
  if (!j) return clkErr_('no_job', CLK_MSG.NO_JOB);
  var stuck = clkJobStuck_(j, clkNowText_(new Date()));
  if (!stuck) return clkErr_('not_retryable', CLK_MSG.NOT_RETRYABLE);
  var reason = stfStr_(payload.reason).slice(0, 100);
  var d = new Date();
  j.state = 'cancelled'; j.lease_until = ''; j.next_at = ''; j.done_at = clkNowText_(d);
  j.last_error = authSafeCell_('總部取消' + (reason ? '：' + reason : '') + '（原錯誤 ' + stfStr_(j.last_error).slice(0, 80) + '）');
  clkJobSave_(j, d);
  stfLog_(j.emp_no, 'outbox_cancel', a.user.id, j.kind + ' ' + j.job_id);
  return { ok: true, data: { job_id: j.job_id, state: 'cancelled' } };
}

/**
 * 在主店建打卡帳號（2026-10-14，第 4 段；只有總部）：給 no_home_map 異常列用。
 * 輸入 {emp_no}。條件：在職（未停用、離職日未過）、有單位、單位對得到啟用的打卡店、那家沒有 confirmed 對照、
 * 沒有同店未完成的 add 單 → 開一張 add 單（role home；寫法同 staffCreateByUnit，另帶 demote_old：成功後別家舊主店改 support 並問總部）。
 * CLOCK_WRITE=0 時同步員不送，單停在 pending，畫面顯示「打卡建檔中」（同一般 add 單）。
 * 錯誤：no_perm、not_found、already_disabled、already_left、no_unit、no_clock_store、dup_confirmed、job_open、setup_failed。
 */
function handleClockAddHome_(token, payload) {
  var a = clkNeedHq_(token);
  if (!a.ok) return a;
  payload = payload || {};
  if (stfTooLong_(payload.emp_no, STF_MAX.emp_no)) return clkErr_('not_found', CLK_MSG.NOT_FOUND);
  var ready = clkReady_();
  if (!ready.ok) return ready;
  var s = clkStaffByEmp_(payload.emp_no);
  if (!s) return clkErr_('not_found', CLK_MSG.NOT_FOUND);
  var d = new Date();
  if (clkStaffStatus_(s) === 'disabled') return clkErr_('already_disabled', CLK_MSG.ALREADY_DISABLED);
  if (s.last && s.last < clkTodayOf_(d)) return clkErr_('already_left', CLK_MSG.ADD_HOME_LEFT);
  var unit = clkStaffUnit_(s);
  if (!unit) return clkErr_('no_unit', CLK_MSG.ADD_HOME_NO_UNIT);
  var store = clkStoreOfUnit_(unit);
  if (!store) return clkErr_('no_clock_store', CLK_MSG.NO_CLOCK_STORE);
  var here = clkConfirmedOf_(clkMaps_(), s.emp).filter(function (m) { return m.store_code === store.store_code; })[0];
  if (here) return clkErr_('dup_confirmed', CLK_MSG.ADD_HOME_HAS_MAP + '（' + store.store_code + ':' + here.emp_id + '）');
  var jobs = clkJobs_();
  var open = clkOpenJob_(jobs, 'add', s.emp, store.store_code, '');
  if (open) return clkErr_('job_open', CLK_MSG.ADD_HOME_JOB_OPEN + '（' + open.job_id + '）');
  // 這家的帳號其實已經建好、只是還待確認 → 直接接上，不再開單去撞同名
  var held = clkTakeHeldHome_(s.emp, store.store_code, clkActorLabel_(a), d);
  if (held) return { ok: true, data: { emp_no: s.emp, job_id: '', store_code: store.store_code, state: 'done' } };
  var name = clkStaffName_(s);
  var job = clkEnqueue_({ kind: 'add', emp_no: s.emp, store_code: store.store_code, name: name,
    expect: { emp_no: s.emp, store_code: store.store_code, name: name, by: clkActorLabel_(a), uid: String(a.user.id), demote_old: true } }, d, clkUsedIds_(jobs));
  stfLog_(s.emp, 'add_home', a.user.id, '單位 ' + unit + '；待辦單 ' + job.job_id);
  return { ok: true, data: { emp_no: s.emp, job_id: job.job_id, store_code: store.store_code, state: job.state } };
}

/** 這個人（emp_no）的單位，呼叫者管不管得到；build 單只有總部 */
function clkCanSeeJob_(a, j) {
  if (a.isHq) return true;
  if (!j.emp_no) return false;
  var s = clkStaffByEmp_(j.emp_no);
  return !!s && clkCanManageUnit_(a, clkStaffUnit_(s));
}

/** 顯示打卡連結：寫一張 kind=link 單（不寫金鑰）。payload：{emp_no, store_code?}（預設主店） */
function handleClockLink_(token, payload) {
  var a = clkNeedActor_(token);
  if (!a.ok) return a;
  payload = payload || {};
  var ready = clkReady_();
  if (!ready.ok) return ready;
  var s = clkStaffByEmp_(payload.emp_no);
  if (!s) return clkErr_('not_found', CLK_MSG.NOT_FOUND);
  if (!clkCanManageUnit_(a, clkStaffUnit_(s))) return clkErr_('no_perm', CLK_MSG.NO_PERM);
  if (clkStaffStatus_(s) === 'disabled') return clkErr_('disabled', CLK_MSG.ALREADY_DISABLED);
  var confirmed = clkConfirmedOf_(clkMaps_(), s.emp);
  var want = clkCode_(payload.store_code);
  var m = null;
  confirmed.forEach(function (x) {
    if (want ? x.store_code === want : (x.role === 'home' && !m)) m = x;
  });
  if (!m) return clkErr_('no_map', CLK_MSG.NO_MAP);
  if (m.role !== 'home' && !a.isHq) return clkErr_('no_perm', CLK_MSG.SUPPORT_LINK_HQ);   // 支援店連結只給總部
  var d = new Date();
  var jobs = clkJobs_();
  var j = clkEnqueue_({ kind: 'link', emp_no: s.emp, store_code: m.store_code, emp_id: m.emp_id,
    expect: { map: m.store_code + ':' + m.emp_id, emp_no: s.emp, state: 'confirmed', staff: 'active', by: clkActorLabel_(a), uid: String(a.user.id) } }, d, clkUsedIds_(jobs));
  stfLog_(s.emp, 'clock_link', a.user.id, m.store_code);   // 只記有人要過連結，不記金鑰
  return { ok: true, data: { job_id: j.job_id } };
}

/**
 * 查待辦單狀態。kind=link 且已完成時，金鑰從 CacheService 取一次就刪（只給當初要連結的那個人）。
 * 輸出：{job_id, kind, state, emp_no, store_code, emp_id, tries, last_error, link_key?, link_expired?}
 */
function handleClockJobStatus_(token, payload) {
  var a = clkNeedActor_(token);
  if (!a.ok) return a;
  if (!clkSheetsReady_()) return clkErr_('no_job', CLK_MSG.NO_JOB);
  var j = clkJobById_(clkJobs_(), stfStr_(payload && payload.job_id));
  if (!j || !clkCanSeeJob_(a, j)) return clkErr_('no_job', CLK_MSG.NO_JOB);
  var out = { job_id: j.job_id, kind: j.kind, state: j.state, emp_no: j.emp_no, store_code: j.store_code,
    emp_id: j.emp_id, tries: j.tries, last_error: stfStr_(j.last_error) };
  if (j.kind === 'link' && j.state === 'done') {
    var ex = clkJson_(j.expect_json, {});
    if (String(ex.uid || '') === String(a.user.id)) {
      var cache = CacheService.getScriptCache();
      var key = cache.get(CLK_CACHE_LINK_PREFIX + j.job_id);
      if (key) { out.link_key = key; cache.remove(CLK_CACHE_LINK_PREFIX + j.job_id); } else { out.link_expired = true; }
    }
  }
  return { ok: true, data: out };
}

// ============================================================
// 10. 內部函式（給同步員經 runGas 呼叫；不進分派表）
// ============================================================

/** 內部函式共用的寫入鎖（Code.gs 的寫入鎖只包對外 action；內部函式自己拿）。拿不到回 busy */
function clkWithLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return clkErr_('busy', CLK_MSG.BUSY);
  try {
    var ready = clkReady_();
    if (!ready.ok) return ready;
    return fn();
  } finally {
    lock.releaseLock();
  }
}

/** 送出前重驗（expect_json）：回 null＝可送；字串＝取消原因 */
function clkJobInvalid_(j, maps, staffByEmp, d) {
  var ex = clkJson_(j.expect_json, {});
  if (j.kind === 'build') return null;
  if (ex.comp) {   // 補償停用單：只在這個打卡編號已被人合法對照（confirmed）時取消
    var cm = clkMapFind_(maps, j.store_code, j.emp_id);
    return (cm && cm.state === 'confirmed') ? '這個打卡編號已經有生效對照' : null;
  }
  // 已經試著送過的 add 單（tries>0，或 running 過期＝可能已送達）不取消：打卡端已有（或可能有）這個人，
  // 取消會留下平台沒對照、沒人會停的在職帳號。照送（svc_add 以 origin_op 冪等），之後由對帳／離職連動處理
  if (j.kind === 'add' && (Number(j.tries) > 0 || j.state === 'running')) return null;
  var s = staffByEmp[j.emp_no];
  if (!s) return '同仁已不存在';
  var status = clkStaffStatus_(s);
  var expectStaff = ex.staff || (j.kind === 'deactivate' ? 'disabled' : 'active');
  if (j.kind === 'add') {
    if (status === 'disabled' || (s.last && s.last < clkTodayOf_(d))) return '同仁已停用或已離職';
    var st = clkStoreByCode_(j.store_code);
    if (!st || !st.enabled) return '這家店已停用打卡';
    var have = clkConfirmedOf_(maps, j.emp_no).some(function (m) { return m.store_code === j.store_code && m.role === 'home'; });
    if (have) return '這家店已經有生效的主店對照';
    return null;
  }
  if ((expectStaff === 'disabled') !== (status === 'disabled')) return '同仁狀態已改變';
  var key = j.store_code + ':' + j.emp_id;
  if (ex.map && ex.map !== key) return '對照內容已改變';
  var m = clkMapFind_(maps, j.store_code, j.emp_id);
  if (!m || m.emp_no !== j.emp_no) return '對照已被更正';
  if (!clkStateHolds_(m, ex)) return '對照已取消或改過';
  if (ex.then === 'reject' && m.role === 'home') return '又調回這家，現在是主店';   // 調店題「停用舊主店」開單後又調回來：不停、不退回（會變成沒有主店）
  return null;
}

/**
 * 撿單。輸入 now（Date／毫秒／台北時間字串），limit 預設 10，kinds（選填）只撿這些 kind。
 * 撿 state＝pending 且 next_at≤now，或 state＝running 且 lease_until＜now；先重驗 expect_json，
 * 不通過的轉 cancelled（不回傳）；通過的轉 running、lease_until＝now+5 分鐘。
 * 回 {ok:true, data:{jobs:[{job_id,kind,emp_no,store_code,emp_id,name,op_id,tries,by}], cancelled:[job_id]}}
 */
function clockOutboxClaim_(now, limit, kinds) {
  return clkWithLock_(function () {
    var d = clkDate_(now), nowText = clkNowText_(d);
    var max = Math.max(1, Math.min(50, Number(limit) || 10));
    var jobs = clkJobs_();
    var maps = clkMaps_();
    var staff = clkStaffIndex_();
    var out = [], cancelled = [];
    for (var i = 0; i < jobs.length && out.length < max; i++) {
      var j = jobs[i];
      if (Array.isArray(kinds) && kinds.indexOf(j.kind) === -1) continue;   // 例：CLOCK_WRITE=0 時只收 ['link','build']
      var due = (j.state === 'pending' && stfStr_(j.next_at) <= nowText) ||
        (j.state === 'running' && stfStr_(j.lease_until) < nowText);
      if (!due) continue;
      var why = clkJobInvalid_(j, maps, staff, d);
      if (why) {
        if (clkJson_(j.expect_json, {}).requeued) { j.state = 'failed'; j.last_error = why; clkJobSave_(j, d); continue; }   // 調店時從 failed 重排的單：退回 failed，首頁提醒照舊留著
        j.state = 'cancelled'; j.last_error = why; j.lease_until = ''; j.done_at = nowText;
        clkJobSave_(j, d);
        cancelled.push(j.job_id);
        continue;
      }
      var sendName = j.name;
      if (j.kind === 'add') {   // 排隊期間改過名 → 用現在的姓名建；給打卡端的是原字串（待辦單格子裡的 authSafeCell_ 前導單引號不外送）
        var nm = clkStaffName_(staff[j.emp_no]);
        if (nm) { sendName = nm; if (nm !== j.name && authSafeCell_(nm) !== j.name) j.name = authSafeCell_(nm); }
        else sendName = clkUnquote_(j.name);
      }
      if (j.state === 'running') {   // 上一次撿走後 5 分鐘沒回填（同步員當掉）：算一次失敗，才到得了紅燈
        j.tries = (Number(j.tries) || 0) + 1;
        j.last_error = 'lease_expired';
      }
      j.state = 'running';
      j.lease_until = clkNowText_(clkAddMinutes_(d, CLK_LEASE_MINUTES));
      clkJobSave_(j, d);
      var ex = clkJson_(j.expect_json, {});
      var item = { job_id: j.job_id, kind: j.kind, emp_no: j.emp_no, store_code: j.store_code, emp_id: j.emp_id,
        name: sendName, op_id: j.op_id, tries: j.tries, by: ex.by || '', comp: !!ex.comp };
      if (j.kind === 'add' && !clkIsTransferAdd_(ex)) item.adopt = true;   // 撞同名時可以重讀名冊試著接上
      out.push(item);
    }
    return { ok: true, data: { jobs: out, cancelled: cancelled } };
  });
}

/** 去掉 authSafeCell_ 為防公式加的前導單引號（只在後面接 = + - @ 時） */
function clkUnquote_(v) { var t = String(v); return /^'[=+\-@]/.test(t) ? t.slice(1) : t; }

/** 這個人的姓名會進打卡名冊（有未被退回的對照，或單位有對應打卡）→ true */
function clkNameIntoClock_(empNo) {
  if (!clkSheetsReady_()) return false;
  var emp = stfNormEmp_(empNo);
  var s = clkStaffByEmp_(emp);
  if (s && clkStoreOfUnit_(clkStaffUnit_(s))) return true;
  return clkMapsOf_(clkMaps_(), emp).some(function (m) { return m.state !== 'rejected'; });
}

/** 這張單「送出中」：running 且 lease 還沒過期（過期＝同步員可能當掉，視同 pending，交給送前重驗） */
function clkJobInFlight_(j, nowText) { return j.state === 'running' && stfStr_(j.lease_until) >= nowText; }
/** 卡住、可由總部重試或取消：failed、未完成且 tries≥3、或 running 但 lease 已過期 */
function clkJobStuck_(j, nowText) {
  return j.state === 'failed' || (CLK_OPEN_STATES.indexOf(j.state) !== -1 && j.tries >= CLK_ALERT_TRIES) ||
    (j.state === 'running' && stfStr_(j.lease_until) < nowText);
}
/** 這個打卡編號有沒有送出中的 add／deactivate／reactivate 單（不看對照列存不存在） */
function clkInFlightFor_(store, eid, nowText) {
  return clkJobs_().some(function (j) {
    return j.store_code === store && j.emp_id === eid && ['add', 'deactivate', 'reactivate'].indexOf(j.kind) !== -1 && clkJobInFlight_(j, nowText);
  });
}

function clkRetryDelay_(tries) {
  return tries <= CLK_RETRY_MINUTES.length ? CLK_RETRY_MINUTES[tries - 1] : CLK_RETRY_LATER_MINUTES;
}

function clkPromoteHome_(maps, empNo, keepStore, d) {
  var old = [];
  if (!clkCanMoveHome_(maps, empNo, keepStore)) return old;
  maps.forEach(function (m) {
    if (m.emp_no === empNo && m.state === 'confirmed' && m.role === 'home' && m.store_code !== keepStore) {
      clkSetRole_(m, 'support', d);
      if (m.state === 'confirmed') old.push(m.store_code);   // 已停用而標退回的不用再問要不要停用舊店
    }
  });
  return old;
}
function clkAddTransferAsk_(empNo, stores) {
  if (!stores.length) return;
  var ask = clkGetState_(CLK_PROP_TRANSFER_ASK, { items: [] });
  stores.forEach(function (s) {
    if (!ask.items.some(function (x) { return x.emp_no === empNo && x.store_code === s; })) ask.items.push({ emp_no: empNo, store_code: s });
  });
  clkSetState_(CLK_PROP_TRANSFER_ASK, ask);
}

// ---- 自動接上同店同名的打卡帳號（2026-12-30）----
// 新人常被建兩次：排班頁「新增同仁」先建了打卡帳號、管理系統沒有對照；或反過來，同仁名單的 add 單撞到店裡已有的同名帳號而失敗。
// 沒有 confirmed 對照的人不進考勤核定名單，店長核不到。只有「毫無疑義」才自動接，其他一律維持總部人工確認（不改任何狀態）。
var CLK_AUTO_PAIR_BY = '系統自動（同單位唯一同名）';   // confirmed_by 的標記（用既有欄位）；source 寫 name_match
var CLK_AUTO_PAIR_STATUSES = ['active', 'unclaimed'];   // 在職：已開通、還沒開通。pending（單位是本人自己填的、還沒審）、rejected 不自動
var CLK_AUTO_PAIR_MGR_RANK = { store: 3, office: 2, hq: 2 };   // 排班頁那條路：主管職（門市店長以上、辦公室督導以上、總部總監以上）不自動對。那裡建帳號的人不受「不能新增比自己職級高」的限制，對照又能拿來用 LINE 認身分
var CLK_AUTO_PAIR_WHY = {
  not_found: '同仁名單沒有同名的在職同仁', ambiguous: '同名兩位以上', not_active: '這位同仁還沒審核通過', other_unit: '同名的同仁不在這家店的單位（含跨品牌）',
  account_taken: '這個打卡帳號已經對給別人或被退回過', has_account: '這位同仁在這家店已經有別的打卡對照',
  has_home: '這位同仁已經有別家主店', other_add: '這位同仁在別家還有沒完成的建打卡單', job_open: '這個打卡帳號有還沒完成的停用單', store_disabled: '這家店已停用打卡', manager: '主管職要由總部確認',
  support_account: '那個帳號是別家店來支援的', excluded: '這個打卡帳號被總部排除過', state_unreadable: '排除清單讀不出來', bad_input: '資料格式不對', staff_changed: '這位同仁已停用、離職或改名'
};

/** 調店單（clkAfterConfirm_ 開的 add 單：有 demote_old、沒有 uid；總部「在主店建打卡帳號」的單有 uid，不算），或調店時從 failed 重排的原單（requeued）。撞同名一律不自動接。 */
function clkIsTransferAdd_(ex) { return !!ex.demote_old && (!ex.uid || !!ex.requeued); }

/** 自動接用的排除清單。沒有這個屬性或沒有 excluded＝空清單；讀壞（不是 JSON 物件、excluded 不是陣列）回 null＝一律不自動接。 */
function clkAutoPairExcluded_() {
  try {
    var raw = PropertiesService.getScriptProperties().getProperty(CLK_PROP_MAP_STATE);
    if (!raw) return [];
    var st = JSON.parse(raw);
    if (!st || typeof st !== 'object' || Array.isArray(st)) return null;
    if (st.excluded === undefined || st.excluded === null) return [];
    return Array.isArray(st.excluded) ? st.excluded : null;
  } catch (e) { return null; }
}

/**
 * 這家店的打卡帳號（eid，姓名 name）能不能自動對給同仁名單上的人。唯讀；呼叫端要已經在寫入鎖內。
 * o：{store, eid, name, d, emp?（指定只能是這個人，add 單用）, block_manager?}
 * 回 {ok:true, emp_no, row（既有對照列或 null）, already（本來就是生效對照）}；不行回 {ok:false, reason}（CLK_AUTO_PAIR_WHY 的鍵）。
 * 同名比對去掉全部空白（同打卡端擋同名的比法）；在職＝沒停用、離職日還沒到。全名單（不限單位）有第二位在職同名就不自動對。
 */
function clkAutoPairCheck_(o) {
  var no = function (reason) { return { ok: false, reason: reason }; };
  var store = clkCode_(o.store), eid = clkEid_(o.eid), key = clkNormName_(o.name);
  if (!store || !key || !/^[A-Za-z0-9_-]{1,32}$/.test(eid)) return no('bad_input');
  var st = clkStoreByCode_(store);
  if (!st || !st.enabled) return no('store_disabled');
  var today = clkTodayOf_(o.d);
  var same = clkStaffAll_().filter(function (s) {
    return clkNormName_(clkStaffName_(s)) === key && clkStaffStatus_(s) !== 'disabled' && !(s.last && s.last <= today);
  });
  if (!same.length) return no('not_found');
  if (same.length > 1) return no('ambiguous');
  var s = same[0];
  if (o.emp && s.emp !== stfNormEmp_(o.emp)) return no('staff_changed');
  if (CLK_AUTO_PAIR_STATUSES.indexOf(clkStaffStatus_(s)) === -1) return no('not_active');
  var unit = clkStaffUnit_(s);
  if (!unit || clkUnitsOf_(st).indexOf(unit) === -1) return no('other_unit');   // 本人的單位就是這家店的單位＝跨品牌的人也在這裡擋掉
  var maps = clkMaps_();
  var row = clkMapFind_(maps, store, eid);
  if (row && (row.emp_no !== s.emp || row.state === 'rejected')) return no('account_taken');
  // 本人在別家已有主店：本店這列就算是他自己的支援對照也不算「已對上」，接下去會變兩個主店
  var hasHome = clkHasOtherHome_(maps, s.emp, store);
  var jobs = clkJobs_();
  // 別家的 add 單只要沒結束（done／cancelled 以外；failed 還能重試）就可能再建出那一家的帳號，主店該是哪家還不確定 → 這裡先不接
  var otherAdd = jobs.some(function (j) { return j.kind === 'add' && j.emp_no === s.emp && j.store_code !== store && j.state !== 'done' && j.state !== 'cancelled'; });
  var offOpen = jobs.some(function (j) { return j.kind === 'deactivate' && j.store_code === store && j.emp_id === eid && CLK_OPEN_STATES.indexOf(j.state) !== -1; });
  // 本店支援對照要算「已對上」（會升主店）也得過這三關
  if (row && row.state === 'confirmed' && (row.role === 'home' || !(hasHome || otherAdd || offOpen))) return { ok: true, emp_no: s.emp, row: row, already: true };
  // 總部在「打卡對照」按過「排除候選」的打卡帳號（TEST、錯字；記法「店代碼:打卡編號」）：整個帳號不自動接
  var excluded = clkAutoPairExcluded_();
  if (!excluded) return no('state_unreadable');
  if (excluded.indexOf(store + ':' + eid) !== -1) return no('excluded');
  if (o.block_manager) {
    var t = stfReadOrg_().title[stfStr_(s.values[STF_COL.title])];
    if (t && t.rank >= (CLK_AUTO_PAIR_MGR_RANK[t.ladder || 'store'] || 1)) return no('manager');
  }
  if (maps.some(function (m) { return m.emp_no === s.emp && m.store_code === store && m.emp_id !== eid && m.state !== 'rejected'; }) ||
    (o.block_manager && clkQuietMapsOf_(maps, jobs, s.emp).some(function (m) { return m.store_code === store; }))) return no('has_account');   // 排班頁新增（店裡的人按的）：總部退回過的帳號也算已有
  if (hasHome) return no('has_home');
  if (otherAdd) return no('other_add');
  if (offOpen) return no('job_open');
  return { ok: true, emp_no: s.emp, row: row, already: false };
}

/**
 * add 單撞到 duplicate_name：roster＝同步員當下重讀的那家店名冊（至少含同名的列）。
 * 名冊恰好一個在職同名帳號、不是別家店來支援的、又過得了 clkAutoPairCheck_ → {ok:true, emp_id, already}；否則 {ok:false, reason}。
 */
function clkAdoptDup_(j, roster, d) {
  var s = clkStaffByEmp_(j.emp_no);
  var name = s ? clkStaffName_(s) : '';
  if (!name) return { ok: false, reason: 'staff_changed' };
  var hits = roster.filter(function (r) { return r && clkTruthy_(r.active) && clkNormName_(r.name) === clkNormName_(name); });
  if (!hits.length) return { ok: false, reason: 'staff_changed' };
  if (hits.length > 1) return { ok: false, reason: 'ambiguous' };
  if (clkCode_(hits[0].src_store) || clkEid_(hits[0].src_emp_id)) return { ok: false, reason: 'support_account' };
  var chk = clkAutoPairCheck_({ store: j.store_code, eid: hits[0].emp_id, name: name, emp: j.emp_no, d: d });
  return chk.ok ? { ok: true, emp_id: clkEid_(hits[0].emp_id), already: chk.already } : chk;
}

/**
 * 排班頁「新增同仁」剛在打卡端建好帳號（svcStoreHireLink，StoreOps.gs；Code.gs 已上寫入鎖）→ 對得上就寫主店 confirmed 對照。
 * p：{store, emp_id, name, by（營運系統登入者 sub，只進紀錄）}。同一組重送冪等。
 * 回 {ok:true, data:{state}}：linked＝已對上；not_found＝同仁名單沒有這個人；review＝有同名但不能自動對（reason 只給代碼，不帶同仁資料）。
 */
function clkHireLink_(p, d) {
  var ready = clkReady_();
  if (!ready.ok) return ready;
  var chk = clkAutoPairCheck_({ store: p.store, eid: p.emp_id, name: p.name, block_manager: true, d: d });
  if (!chk.ok) return { ok: true, data: chk.reason === 'not_found' ? { state: 'not_found' } : { state: 'review', reason: chk.reason } };
  if (chk.already) return { ok: true, data: { state: 'linked', already: true } };
  var store = clkCode_(p.store), eid = clkEid_(p.emp_id);
  if (chk.row) {
    var m = chk.row;
    m.role = 'home'; m.state = 'confirmed'; m.roster_active = 'TRUE'; m.confirmed_by = CLK_AUTO_PAIR_BY; m.confirmed_at = clkNowText_(d);
    clkMapSave_(m, d);
  } else {
    clkNewMap_(chk.emp_no, store, eid, 'home', 'confirmed', 'name_match', true, CLK_AUTO_PAIR_BY, d);
  }
  stfLog_(chk.emp_no, 'map_auto', stfStr_(p.by) || 'store-ops', store + ':' + eid + ' home hire');
  return { ok: true, data: { state: 'linked' } };
}

/**
 * 回填結果。result：
 *   成功 {ok:true, emp_id?（add）, link_key?（link）}
 *   失敗 {ok:false, error:<打卡端代碼或 network/timeout>, message?, retry?:false, roster?（add 撞 duplicate_name 時同步員重讀的同名名冊列）}
 *   非調店的 add 撞 duplicate_name 且帶 roster → 先試 clkAdoptDup_ 接上既有帳號（當成功）；接不上才照舊 failed，原因附在 last_error。
 * add 成功 → staff_clock 寫 home／created／confirmed（本人已有別家主店、又不是總部主動換主店的單 → support／created／suggested，等人確認）；deactivate/reactivate 成功 → roster_active 立刻改；
 * link 成功 → 金鑰只進 CacheService 120 秒。失敗 → 暫時性錯誤依 1/5/30 分、之後 6 小時排 next_at，
 * 永久性錯誤（duplicate_name 等）直接 failed。已經 done／cancelled 的單重複回填不改任何東西。
 */
function clockOutboxDone_(job_id, result, now) {
  return clkWithLock_(function () {
    var d = clkDate_(now), nowText = clkNowText_(d);
    var jobs = clkJobs_();
    var j = clkJobById_(jobs, stfStr_(job_id));
    if (!j) return clkErr_('no_job', CLK_MSG.NO_JOB);
    if (j.state === 'done' || j.state === 'cancelled') return { ok: true, data: { job_id: j.job_id, state: j.state, already: true } };
    result = (result && typeof result === 'object') ? result : {};
    var ex = clkJson_(j.expect_json, {});
    // 換主店的單（調店、在主店建帳號）送出後，這個人又調去別家 → 那次換店已過期：不再搶主店，當一般 add 單處理（別家已有主店就留待確認）
    var who = j.kind === 'add' && ex.demote_old ? clkStaffByEmp_(j.emp_no) : null, nowStore = who ? clkStoreOfUnit_(clkStaffUnit_(who)) : null;
    // 打卡端回的是已停用的帳號（例：先前建好、又被店端停用）→ 也不搶：主店不能指到停用帳號，原主店留著，這筆留給總部確認
    var takeHome = !!ex.demote_old && result.active !== false && !(nowStore && nowStore.store_code !== j.store_code);

    // G9：同步員回報店端實際狀態（actual_active）與目標不同＝這張單沒達成（店端另有人改過）——
    // 對照的 roster_active 照實寫，單轉 failed（conflict）進紅燈，不當成功
    if ((j.kind === 'deactivate' || j.kind === 'reactivate') && typeof result.actual_active === 'boolean') {
      var target = j.kind === 'reactivate';
      if (result.ok === true && result.actual_active === target) { /* 達成，走下面一般成功流程 */ }
      else if (result.actual_active !== target) {
        var cm = clkMapFind_(clkMaps_(), j.store_code, j.emp_id);
        if (cm && !ex.comp && cm.emp_no === j.emp_no) { cm.roster_active = clkBoolText_(result.actual_active); clkMapSave_(cm, d); }
        return clkFail_(j, 'conflict', '店端實際狀態與目標不同（actual_active=' + result.actual_active + '）', false, d);
      }
    }
    var adopted = null;
    if (j.kind === 'add' && !clkIsTransferAdd_(ex) && result.ok !== true && stfStr_(result.error) === 'duplicate_name' && Array.isArray(result.roster)) {
      adopted = clkAdoptDup_(j, result.roster, d);
      var why = '（沒有自動接上：' + (CLK_AUTO_PAIR_WHY[adopted.reason] || adopted.reason) + '）';   // last_error 只留 200 字：原因要留住，先截打卡端訊息
      result = adopted.ok ? { ok: true, emp_id: adopted.emp_id, active: true }
        : { ok: false, error: 'duplicate_name', message: stfStr_(result.message).slice(0, 200 - 'duplicate_name：'.length - why.length) + why };
    }
    if (result.ok === true) {
      var maps = clkMaps_();
      if (j.kind === 'add') {
        var eid = clkEid_(result.emp_id);
        if (!/^[A-Za-z0-9_-]{1,32}$/.test(eid)) return clkFail_(j, 'bad_input', '打卡端沒有回有效的打卡編號', false, d);
        var existing = clkMapFind_(maps, j.store_code, eid);
        if (existing && existing.emp_no !== j.emp_no) return clkFail_(j, 'conflict', '這個打卡編號已經對給別人', false, d);
        var other = maps.filter(function (m) { return m.emp_no === j.emp_no && m.store_code === j.store_code && m.state === 'confirmed' && m.emp_id !== eid; });
        if (other.length) return clkFail_(j, 'conflict', CLK_MSG.DUP_CONFIRMED, false, d);
        var mapState = 'confirmed';
        if (existing && existing.state === 'rejected') {
          // 送出後、回填前有人按過「不對」（名冊同步先看到這個帳號）：以人的決定為準，維持退回、不搶主店、也不自動停用；單子算完成，首頁「對照被退回」提醒總部
          mapState = 'rejected'; ex.kept = true; j.expect_json = JSON.stringify(ex);   // kept：店長不能因此在這家再認別的編號（clkQuietMapsOf_）
          existing.roster_active = clkBoolText_(result.active !== false); clkMapSave_(existing, d);
          stfLog_(j.emp_no, 'map_held', 'sync', j.store_code + ':' + eid + ' rejected ' + j.job_id);
        } else if (adopted && existing && adopted.already) {   // 本來就對好了（例：排班頁那條路先對上）：只確保是主店，不改原本的來源與確認人
          if (existing.role !== 'home') { existing.role = 'home'; clkMapSave_(existing, d); }
        } else if (adopted && existing) {
          existing.role = 'home'; existing.state = 'confirmed'; existing.roster_active = 'TRUE';
          existing.confirmed_by = CLK_AUTO_PAIR_BY; existing.confirmed_at = nowText; clkMapSave_(existing, d);
        } else if (adopted) {
          clkNewMap_(j.emp_no, j.store_code, eid, 'home', 'confirmed', 'name_match', true, CLK_AUTO_PAIR_BY, d);
        } else if (!takeHome && clkHasOtherHome_(maps, j.emp_no, j.store_code)) {
          // 一般 add 單晚成功、本人已有別家主店：帳號確實建好了（單子照樣完成），但不搶主店，也不自動給這家生效支援（那家主管會因此看得到、能核定）
          // → 留成待確認的支援（打卡對照「等確認」、首頁待辦），由人決定。這一列已經是生效的就維持原樣
          mapState = existing ? existing.state : 'suggested';
          if (mapState === 'suggested' && existing) { existing.role = 'support'; existing.source = 'created'; }   // 系統原本用姓名猜的：現在確定是這張單建的；猜成主店的不改，按「對」會被 home_exists 擋下
          if (existing) { existing.roster_active = clkBoolText_(result.active !== false); clkMapSave_(existing, d); }
          else clkNewMap_(j.emp_no, j.store_code, eid, 'support', 'suggested', 'created', result.active !== false, '', d);
          stfLog_(j.emp_no, 'map_held', 'sync', j.store_code + ':' + eid + ' ' + mapState + ' ' + j.job_id);
        } else if (existing) {
          existing.role = 'home'; existing.state = 'confirmed'; existing.source = 'created'; existing.roster_active = clkBoolText_(result.active !== false);
          existing.confirmed_by = ex.by || '管理系統'; existing.confirmed_at = nowText; clkMapSave_(existing, d);
        } else {
          // 打卡端冪等命中已停用的列時會帶 active:false：照實寫，不假裝在職（alerts.home_stopped 會列出）
          clkNewMap_(j.emp_no, j.store_code, eid, 'home', 'confirmed', 'created', result.active !== false, ex.by || '管理系統', d);
        }
        j.emp_id = eid;
        if (adopted) stfLog_(j.emp_no, 'map_auto', 'sync', j.store_code + ':' + eid + ' home ' + j.job_id);
        // 排隊期間這個人已被停用（add 單照送了）：打卡端現在有個在職帳號，立刻補一張停用單，不等隔日對帳
        var gone = clkStaffByEmp_(j.emp_no);
        if (gone && mapState !== 'rejected' && (clkStaffStatus_(gone) === 'disabled' || (gone.last && gone.last < clkTodayOf_(d)))) {
          var allJobs = clkJobs_();
          if (!clkOpenJob_(allJobs, 'deactivate', j.emp_no, j.store_code, eid)) {
            clkEnqueue_({ kind: 'deactivate', emp_no: j.emp_no, store_code: j.store_code, emp_id: eid,
              expect: { map: j.store_code + ':' + eid, emp_no: j.emp_no, state: mapState, staff: 'disabled', by: 'add-done' } }, d, clkUsedIds_(allJobs));
          }
        }
        if (takeHome) clkAddTransferAsk_(j.emp_no, clkPromoteHome_(clkMaps_(), j.emp_no, j.store_code, d));
      } else if (j.kind === 'deactivate' || j.kind === 'reactivate') {
        var m = clkMapFind_(maps, j.store_code, j.emp_id);
        // 回填前比對 expect：送出期間這個打卡編號若被改綁給別人（或狀態變了），不拿舊單的結果去蓋新對照
        var same = m && (ex.comp ? m.state !== 'confirmed' : (m.emp_no === j.emp_no && clkStateHolds_(m, ex)));
        if (same) {
          m.roster_active = j.kind === 'deactivate' ? 'FALSE' : 'TRUE';
          if (j.kind === 'deactivate' && ex.then === 'reject' && m.role !== 'home') { m.state = 'rejected'; }   // 送出途中又調回來：主店不退回，首頁「主店打卡被停」會提醒
          clkMapSave_(m, d);
        } else if (m) {
          stfLog_(j.emp_no, 'outbox_done_stale', 'sync', j.kind + ' ' + j.job_id);   // 下一次名冊同步會用真實狀態校正
        }
      } else if (j.kind === 'link') {
        var key = stfStr_(result.link_key);
        if (!key) return clkFail_(j, 'bad_input', '打卡端沒有回連結金鑰', false, d);
        CacheService.getScriptCache().put(CLK_CACHE_LINK_PREFIX + j.job_id, key, CLK_LINK_TTL_SECONDS);   // 唯一去處
      }
      j.state = 'done'; j.last_error = ''; j.lease_until = ''; j.done_at = nowText; j.next_at = '';
      clkJobSave_(j, d);
      stfLog_(j.emp_no, 'outbox_done', 'sync', j.kind + ' ' + j.job_id);
      return { ok: true, data: { job_id: j.job_id, state: 'done', emp_id: j.emp_id } };
    }

    var code = stfStr_(result.error) || 'error';
    var permanent = CLK_PERMANENT_ERRORS.indexOf(code) !== -1 || result.retry === false;
    return clkFail_(j, code, stfStr_(result.message), !permanent, d);
  });
}

function clkFail_(j, code, message, retryable, d) {
  var nowText = clkNowText_(d);
  j.tries = (Number(j.tries) || 0) + 1;
  j.last_error = authSafeCell_((code + (message ? '：' + message : '')).slice(0, 200));
  j.lease_until = '';
  if (retryable) {
    j.state = 'pending';
    j.next_at = clkNowText_(clkAddMinutes_(d, clkRetryDelay_(j.tries)));
  } else {
    j.state = 'failed';
    j.next_at = '';
  }
  j.done_at = '';
  clkJobSave_(j, d);
  stfLog_(j.emp_no, 'outbox_fail', 'sync', j.kind + ' ' + j.job_id + ' ' + code);
  return { ok: true, data: { job_id: j.job_id, state: j.state, tries: j.tries, next_at: j.next_at } };
}

// ---- 名冊同步 ----

/** 把 svc_roster 列的 LINE 四鍵寫進對照列 m（舊版名冊沒有這些鍵＝寫空字串）。回 true＝有變動 */
/** 時間值（Date 或字串）→ 毫秒；空或不是時間 → NaN（本檔自帶，舊測試沙盒不一定載入 LineAuth.gs） */
function clkLineMs_(x) {
  if (x instanceof Date) return x.getTime();
  var t = stfStr_(x);
  return t ? Date.parse(t) : NaN;
}

function clkApplyLineCols_(m, r) {
  var changed = false;
  CLK_MAP_LINE.forEach(function (k) {
    var v = stfStr_(r && r[k]);
    var cur = m[k];
    var same;
    if (k === 'line_bound_at' || k === 'line_ok_at') {
      // 試算表可能把時間字串轉成 Date：兩邊都轉毫秒比（同一時刻不重寫）；都不是時間才退回字串比對
      var a = clkLineMs_(cur), b = clkLineMs_(v);
      same = (isFinite(a) && isFinite(b)) ? a === b : stfStr_(cur) === v;
    } else {
      same = stfStr_(cur) === v;
    }
    if (!same) { m[k] = v; changed = true; }
  });
  // duty_mgr：名冊列沒這個鍵（舊版打卡端）＝FALSE；儲存格空白也視同 FALSE；試算表可能把 TRUE／FALSE 轉成布林，比對前先正規化
  var duty = (r && String(r.duty_mgr === undefined || r.duty_mgr === null ? '' : r.duty_mgr).trim().toUpperCase() === 'TRUE') ? 'TRUE' : 'FALSE';
  var curDuty = String(m.duty_mgr === undefined || m.duty_mgr === null ? '' : m.duty_mgr).trim().toUpperCase() === 'TRUE' ? 'TRUE' : 'FALSE';
  if (curDuty !== duty) { m.duty_mgr = duty; changed = true; }   // 空白視同 FALSE，不為了補 FALSE 而重寫整列
  return changed;
}

function clkSyncState_(store) { return clkGetState_(CLK_PROP_SYNC_PREFIX + store, { at: '', unmapped: [], name_diff: [], payroll_diff: [], pay_state: '', pay_at: '' }); }

/**
 * 每日／建對照共用：一家店的完整名冊（svc_roster 的陣列）套進 staff_clock。
 * rows：[{emp_id,name,active,created_at,removed_at,line_bound,last_punch,src_store,src_emp_id}]
 * payrollNames（選填；2026-11-30 起全店）：整個薪資主檔 [{store,emp_id,name,active?}]，每家店只取自己對應的薪酬店代碼（見 clkPayrollCheck_）；沒給或空陣列＝這次沒檢查到
 * 做的事：更新 roster_active／last_punch；名冊沒有的對照列 roster_active＝FALSE；
 * 新出現的在職列：有 src_* 且來源對照 confirmed → support／auto_support／confirmed；否則記入「打卡上有、沒對照」；
 * 首次支援的人被 B 店主管移除（名冊停用、DZY 仍在職）→ 對照標 rejected；
 * 重算「打卡姓名≠管理系統姓名」「薪資主檔對不上打卡名冊」（工號不存在／姓名不同／兩家主檔搶同一個帳號）。
 */
function clockRosterApply_(store_code, rows, payrollNames, now) {
  return clkWithLock_(function () {
    var store = clkCode_(store_code);
    var st = clkStoreByCode_(store);
    if (!st) return clkErr_('bad_input', '不認得的店代碼');
    if (!Array.isArray(rows)) return clkErr_('bad_input', CLK_MSG.BAD_INPUT);
    // 先自己確保 staff_clock 表頭（舊 15 欄表補 duty_mgr；冪等），不依賴人先跑 setupStaff；補完表頭仍不一致就不寫，免得寫到錯欄
    try {
      var mapSh = stfSheet_(CLK_SHEET_MAP);
      if (mapSh) {
        clkEnsureMapExtra_(SpreadsheetApp.getActive());
        var hd = mapSh.getRange(1, 1, 1, CLK_MAP_HEADERS.length).getValues()[0].map(function (v) { return String(v).trim(); });
        if (hd.join('|') !== CLK_MAP_HEADERS.join('|')) return clkErr_('bad_input', '分頁「' + CLK_SHEET_MAP + '」表頭與程式不一致，停止寫入以免資料錯位');
      }
    } catch (e) {
      return clkErr_('bad_input', '分頁「' + CLK_SHEET_MAP + '」表頭無法補齊，停止寫入');
    }
    var d = clkDate_(now), nowText = clkNowText_(d);
    var maps = clkMaps_();
    // 空名冊而這家店已有生效對照 → 視為抓取失敗（分頁改名、網址指錯），不套用，否則整店對照會被標成停用
    if (rows.length === 0 && maps.some(function (x) { return x.store_code === store && x.state === 'confirmed'; })) {
      return clkErr_('empty_roster', CLK_MSG.EMPTY_ROSTER);
    }
    var jobsCache = null, usedIds = null;
    var staff = clkStaffIndex_();
    var inRoster = {};
    var summary = { updated: 0, created: 0, rejected: 0, unmapped: 0, name_diff: 0, payroll_diff: 0, conflicts: 0, compensated: 0 };
    var unmapped = [], nameDiff = [], keptHome = [], by = 'roster-sync';
    var jobs = null;
    rows.forEach(function (r) {
      var eid = clkEid_(r && r.emp_id);
      if (!eid) return;
      inRoster[eid] = r;
      var active = clkTruthy_(r.active);
      var punch = stfDate_(r.last_punch || '');
      var m = clkMapFind_(maps, store, eid);
      if (m) {
        var s = staff[m.emp_no];
        var changed = false;
        var ra = clkBoolText_(active);
        if (m.roster_active !== ra) { m.roster_active = ra; changed = true; }
        if (punch && m.last_punch !== punch) { m.last_punch = punch; changed = true; }
        if (clkApplyLineCols_(m, r)) changed = true;
        // 首次支援被 B 店主管移除：DZY 仍在職 → rejected，之後不再自動加回
        if (clkAutoDropped_(m, s)) {
          if (m.role === 'home') keptHome.push(m);
          else { m.state = 'rejected'; changed = true; summary.rejected++; }
        }
        if (changed) { clkMapSave_(m, d); summary.updated++; }
        if (active && m.state === 'confirmed' && s && clkNormName_(clkStaffName_(s)) !== clkNormName_(r.name)) {
          nameDiff.push({ emp_no: m.emp_no, emp_id: eid });
        }
        return;
      }
      if (!active) return;
      // 新出現的在職列
      var srcStore = clkCode_(r.src_store), srcEid = clkEid_(r.src_emp_id);
      var src = (srcStore && srcEid) ? clkMapFind_(maps, srcStore, srcEid) : null;
      if (src && src.state === 'confirmed' && staff[src.emp_no]) {
        // 與 7A 同一套把關（clockAutoSupportCheck_）：不過 → 列為異常，並發補償停用單（店端多出來的在職帳號沒人管）
        var chk = clockAutoSupportCheck_({ store_code: store, src_store: srcStore, src_emp_id: srcEid });
        if (!chk.data.allowed) {
          summary.conflicts++;
          unmapped.push(clkUnmappedItem_(eid, r));
          if (!jobsCache) { jobsCache = clkJobs_(); usedIds = clkUsedIds_(jobsCache); }
          if (clkCompensateCore_(store, eid, 'roster_' + chk.data.reason, src.emp_no, d, jobsCache, usedIds)) summary.compensated++;
          return;
        }
        var nm = clkNewMap_(src.emp_no, store, eid, 'support', 'confirmed', 'auto_support', true, by, d);
        nm.last_punch = punch; clkApplyLineCols_(nm, r); clkSave_(CLK_SHEET_MAP, CLK_MAP_HEADERS, nm);
        maps.push(nm);
        summary.created++;
        return;
      }
      unmapped.push(clkUnmappedItem_(eid, r));
    });
    // 名冊完全沒有這個編號的對照列 → 視為不在職
    maps.forEach(function (m) {
      if (m.store_code === store && !inRoster[m.emp_id] && m.roster_active !== 'FALSE' && m.state !== 'rejected') {
        m.roster_active = 'FALSE'; clkMapSave_(m, d); summary.updated++;
      }
    });
    // 薪資主檔對打卡名冊檢查（B8b；2026-11-30 擴到全店）：payrollNames 是整個薪資主檔（全店，同步員從光復打卡端的 payroll_master 拿來），
    // 這家店只取自己對應的薪酬店代碼（clkPayCodesOf_，總部打卡共用一張表＝HQ、MZTHQ、SSLHQ 合併看）。
    // 沒給名單（null／undefined／空陣列＝這次沒讀到）：保留上次的結果並標「這次沒檢查到」，不可當成沒問題。
    var prevSync = clkSyncState_(store);
    var payrollDiff, payState, payAt;
    if (Array.isArray(payrollNames) && payrollNames.length > 0) {
      var chk = clkPayrollCheck_(rows, payrollNames, clkPayCodesOf_(st));
      payrollDiff = chk.items.concat(clkNoMasterCheck_(rows, payrollNames, clkPayCodesOf_(st), store, maps, staff, clkStores_(), clkTodayOf_(d), chk.items));
      clkStampNoMasterFirstSeen_(payrollDiff, prevSync, clkTodayOf_(d), store);   // 只加欄位 first_seen，不改判定；出錯時照舊寫入（沒有 first_seen）
      payState = chk.master_n > 0 ? 'ok' : 'none';   // none＝這家店在薪資主檔沒有任何一筆（例如還沒建薪資的新店），沒東西可比
      payAt = nowText;
    } else {
      payrollDiff = Array.isArray(prevSync.payroll_diff) ? prevSync.payroll_diff : [];
      payState = 'unavailable';
      payAt = stfStr_(prevSync.pay_at);
    }
    var sync = { at: nowText, unmapped: unmapped, name_diff: nameDiff, payroll_diff: payrollDiff, pay_state: payState, pay_at: payAt };
    if (keptHome.length) sync.kept_home = keptHome.map(clkKeptMark_);   // 沒有就不寫這個鍵，內容跟以前一樣
    clkSetSyncState_(CLK_PROP_SYNC_PREFIX + store, sync);
    summary.unmapped = unmapped.length; summary.name_diff = nameDiff.length; summary.payroll_diff = payrollDiff.length;
    return { ok: true, data: summary };
  });
}

/**
 * 這家打卡店對應的薪酬店代碼（大寫，不重複）：clock_stores.payroll_store（空白退回預設、再退回店代碼）＋
 * 這家店的單位在 PAY_UNIT_STORE 對到的總部薪酬店。總部打卡（hq）共用一張表 → HQ、MZTHQ、SSLHQ 都算它的。
 */
function clkPayCodesOf_(st) {
  var out = [];
  var add = function (c) { c = stfStr_(c).toUpperCase(); if (c && out.indexOf(c) === -1) out.push(c); };
  add(clkPayStoreOf_(st) || (st && st.store_code));
  clkUnitsOf_(st).forEach(function (u) { if (Object.prototype.hasOwnProperty.call(PAY_UNIT_STORE, u)) add(PAY_UNIT_STORE[u]); });
  return out;
}

/**
 * 薪資主檔對打卡名冊（純函式，2026-11-30）：
 *   roster＝這家店 svc_roster 的列；pay＝薪資主檔 [{store,emp_id,name,active?}]（全店都可以給，這裡只取 codes 內的）；codes＝clkPayCodesOf_
 * 只看「在職」的主檔列：active 明確是 false 的略過（離職者主檔留著是正常的）；沒給 active（舊資料）當在職未知、照樣檢查，item.master_active＝null。
 * 回 { items, master_n（這家店的主檔筆數，含已停用）, skipped（略過的已停用筆數） }；items 每筆：
 *   kind 'missing'：主檔工號在打卡名冊找不到這個帳號；'name'：同工號、姓名不同（打卡帳號停用中也算）；
 *   'dup'：同一個打卡帳號被兩筆在職主檔認領（例如 HQ 與 MZTHQ 都填了同一個工號）；
 *   hint_emp_ids：打卡名冊上有在職帳號、姓名和這筆主檔一樣、工號不同、而且還沒被別筆主檔正確對上 → 主檔工號可能填錯（最多 3 個）。
 * 只比較不寫入、不擋任何操作；姓名比對去空白（同 clkNormName_）。
 */
function clkPayrollCheck_(roster, pay, codes) {
  var byId = {};
  (Array.isArray(roster) ? roster : []).forEach(function (r) { var e = clkEid_(r && r.emp_id); if (e) byId[e] = r; });
  var rows = [], masterN = 0, skipped = 0;
  (Array.isArray(pay) ? pay : []).forEach(function (p) {
    if (!p) return;
    var ps = stfStr_(p.store).toUpperCase();
    var eid = clkEid_(p.emp_id);
    if (codes.indexOf(ps) === -1 || !eid) return;
    masterN++;
    var act = (p.active === undefined || p.active === null || p.active === '') ? null : clkTruthy_(p.active);
    if (act === false) { skipped++; return; }
    rows.push({ ps: ps, eid: eid, name: stfStr_(p.name), nn: clkNormName_(p.name), act: act });
  });
  var paired = {}, byEid = {};
  rows.forEach(function (m) {
    var r = byId[m.eid];
    if (r && clkNormName_(r.name) === m.nn) paired[m.eid] = true;
    (byEid[m.eid] = byEid[m.eid] || []).push(m);
  });
  var items = [];
  rows.forEach(function (m) {
    var r = byId[m.eid];
    var kind = !r ? 'missing' : (clkNormName_(r.name) !== m.nn ? 'name' : '');
    if (!kind) return;
    var hints = [];
    if (m.nn) (Array.isArray(roster) ? roster : []).forEach(function (x) {
      var e = clkEid_(x && x.emp_id);
      if (e && e !== m.eid && clkTruthy_(x.active) && clkNormName_(x.name) === m.nn && !paired[e] && hints.indexOf(e) === -1) hints.push(e);
    });
    items.push({ kind: kind, emp_id: m.eid, pay_store: m.ps, roster_name: r ? stfStr_(r.name) : '', payroll_name: m.name,
      roster_active: r ? clkTruthy_(r.active) : null, master_active: m.act, hint_emp_ids: hints.slice(0, 3) });
  });
  Object.keys(byEid).forEach(function (e) {
    var l = byEid[e];
    if (l.length < 2) return;
    var r = byId[e];
    items.push({ kind: 'dup', emp_id: e, pay_store: l[0].ps, pay_stores: l.map(function (m) { return m.ps; }),
      roster_name: r ? stfStr_(r.name) : '', payroll_name: l[0].name, roster_active: r ? clkTruthy_(r.active) : null,
      master_active: l.every(function (m) { return m.act === true; }) ? true : null, hint_emp_ids: [] });
  });
  return { items: items, master_n: masterN, skipped: skipped };
}

/**
 * kind 'nomaster' 的每一筆加 first_seen（台北日期 YYYY-MM-DD）＝第一次被同步偵測到的日期（2026-12-25；給「單位會計登入提醒」與行政群每日提醒算「幾天沒建主檔」）。
 * 同一個打卡帳號代碼（emp_id）上一份同步結果也是 nomaster 且有合法 first_seen → 沿用；否則＝today。
 * 中間消失過（上一份沒有他）→ 重新起算。只加欄位、不動判定與筆數；整段包在自己的 try/catch：
 * 出錯就記錄、已經寫好的先留著，沒寫到的那幾筆照舊（沒有 first_seen），不能讓整段同步失敗。
 */
function clkStampNoMasterFirstSeen_(items, prevSync, today, store) {
  try {
    var prev = {};
    var prevItems = prevSync ? prevSync.payroll_diff : null;
    (Array.isArray(prevItems) ? prevItems : []).forEach(function (p) {
      if (p && p.kind === 'nomaster' && clkValidYmd_(stfStr_(p.first_seen))) prev[stfStr_(p.emp_id)] = p.first_seen;   // 要是真的日期（2026-99-99 不沿用）
    });
    items.forEach(function (it) {
      if (it && it.kind === 'nomaster') it.first_seen = prev.hasOwnProperty(stfStr_(it.emp_id)) ? prev[stfStr_(it.emp_id)] : today;
    });
  } catch (e) {
    console.error('[clkStampNoMasterFirstSeen_] ' + store + ' ' + (e && e.message ? e.message : e));
  }
}

/** 「近期有打卡」的天數（35 天）。⚠ 這是「近期有核定工時」的替代：平台拿不到核定工時，只有打卡端回的最近打卡日（staff_clock.last_punch） */
var CLK_NOMASTER_DAYS = 35;

/**
 * 打卡帳號在職、近期有打卡，卻沒有任何薪資主檔會算到他（純函式，2026-12-01）。只報這種人（kind 'nomaster'）：
 *   1. 這個打卡帳號在這家店的薪酬代碼（codes）裡有主檔列（不論在職或停用）→ 不報（停用的屬於另一類，不在這裡處理）。
 *   2. 近期有打卡：roster 該列的 last_punch 在 today 往前 35 天內。⚠ last_punch 空白、讀不到或不是日期 → 不報（寧可不報，不亂響）。
 *      用最近打卡日代替「近期有核定工時」，因為平台拿不到核定工時。
 *   3. 帳號要對得到人：有 confirmed／suggested 對照、對照的 role 是 home（主店；**支援帳號一律不報**，同一人最多一筆）、同仁在名單內、狀態是在職（離職或停用的另有「離職卻還在職」提醒）。沒對照的另有「打卡上有、沒對照」提醒。
 *   4. 他的計薪店（payStoreOfStaff_，與薪酬頁的差異清單同一支）空白（單位未填、未認領）→ 不報。
 *   5. 他的計薪店在薪資主檔完全沒有任何一筆（美村、瑞光、文心的現況）→ 不報。
 *   6. 計薪店有在職主檔（沒帶 active＝在職未知，也算）而且工號是他任一個打卡帳號（含別店的支援帳號、主店帳號）或姓名和他相同 → 有人算得到他，不報。
 *      （同名但工號填錯的，另由 a／b 類報，不重複）
 *   7. 這個帳號已經是 a／b 類某筆的「改成這個工號」提示對象（skipItems.hint_emp_ids）→ 不重複報。
 * 其餘才報。回 [{ kind:'nomaster', emp_id, emp_no, pay_store, roster_name, payroll_name:'', roster_active:true, master_active:null, hint_emp_ids:[], last_punch }]
 */
function clkNoMasterCheck_(roster, pay, codes, store, maps, staffIdx, stores, today, skipItems) {
  var since = clkAddDays_(today, -CLK_NOMASTER_DAYS);
  var masters = [];
  (Array.isArray(pay) ? pay : []).forEach(function (p) {
    if (!p) return;
    var act = (p.active === undefined || p.active === null || p.active === '') ? null : clkTruthy_(p.active);
    masters.push({ ps: stfStr_(p.store).toUpperCase(), eid: clkEid_(p.emp_id), nn: clkNormName_(p.name), act: act });
  });
  var direct = {}, anyOfPay = {};
  masters.forEach(function (m) { anyOfPay[m.ps] = true; if (codes.indexOf(m.ps) !== -1) direct[m.eid] = true; });
  var hinted = {};
  (skipItems || []).forEach(function (it) { (it.hint_emp_ids || []).forEach(function (e) { hinted[e] = true; }); });
  var out = [], seenEmp = {};
  (Array.isArray(roster) ? roster : []).forEach(function (r) {
    var eid = clkEid_(r && r.emp_id);
    if (!eid || !clkTruthy_(r.active) || direct[eid] || hinted[eid]) return;
    var lp = stfDate_(r.last_punch || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(lp) || lp < since || lp > today) return;
    var m = null;
    for (var i = 0; i < maps.length; i++) {
      if (maps[i].store_code === store && maps[i].emp_id === eid && (maps[i].state === 'confirmed' || maps[i].state === 'suggested')) { m = maps[i]; break; }
    }
    if (!m || m.role !== 'home' || seenEmp[m.emp_no]) return;   // 只報主店帳號；支援帳號一律不報（他的時數靠跨店支援帶入）；同一人最多一筆
    var s = staffIdx[m.emp_no];
    if (!s || payStaffState_(clkStaffStatus_(s), s.last, today) !== 'active') return;
    var ps = payStoreOfStaff_(s, stores);
    if (!ps || !anyOfPay[ps]) return;
    var ids = {};
    maps.forEach(function (x) { if (x.emp_no === m.emp_no && x.emp_id && (x.state === 'confirmed' || x.state === 'suggested')) ids[x.emp_id] = true; });
    var nn = clkNormName_(clkStaffName_(s));
    var covered = masters.some(function (x) { return x.ps === ps && x.act !== false && (ids[x.eid] === true || (nn && x.nn === nn)); });
    if (covered) return;
    seenEmp[m.emp_no] = true;
    out.push({ kind: 'nomaster', emp_id: eid, emp_no: m.emp_no, pay_store: ps, roster_name: stfStr_(r.name), payroll_name: '',
      roster_active: true, master_active: null, hint_emp_ids: [], last_punch: lp });
  });
  return out;
}

/** 「打卡上有、沒對照」的一筆；打卡端說他是值班主管就多 duty:true（值班主管沒對照＝打卡端開關開了也沒人能核，docs/req-upper） */
function clkUnmappedItem_(eid, r) {
  var o = { emp_id: eid, name: stfStr_(r.name) };
  var dm = r && r.duty_mgr !== undefined && r.duty_mgr !== null ? r.duty_mgr : '';
  if (String(dm).trim().toUpperCase() === 'TRUE') o.duty = true;
  return o;
}

/**
 * 值班主管但管理系統沒有 confirmed 對照的帳號：回 [{store_code, emp_id, reason:'unmapped'}]（不含姓名）。
 * 來源：① staff_clock 裡 duty_mgr=TRUE、roster_active 不是 FALSE、state 不是 confirmed 的列；
 * ② 每日同步記下的「打卡上有、沒對照」且 duty:true 的帳號（還沒有對照列，已排除同店同編號已 confirmed 的）。
 */
function clkDutyUnmapped_(maps) {
  var out = [], seen = {};
  var add = function (store, eid) { var k = store + '|' + eid; if (!seen[k]) { seen[k] = true; out.push({ store_code: store, emp_id: eid, reason: 'unmapped' }); } };
  var confirmed = {};
  maps.forEach(function (m) { if (m.state === 'confirmed') confirmed[m.store_code + '|' + m.emp_id] = true; });
  maps.forEach(function (m) {
    if (m.state !== 'confirmed' && m.roster_active !== 'FALSE' && m.emp_id && String(m.duty_mgr === undefined || m.duty_mgr === null ? '' : m.duty_mgr).trim().toUpperCase() === 'TRUE') add(m.store_code, m.emp_id);
  });
  clkStores_().forEach(function (st) {
    var ss = clkSyncState_(st.store_code);
    (ss.unmapped || []).forEach(function (u) {
      if (u && u.duty === true && u.emp_id && !confirmed[st.store_code + '|' + u.emp_id]) add(st.store_code, clkEid_(u.emp_id));
    });
  });
  return out;
}

/**
 * 值班主管名單（給 Mac mini 同步員用，**不進 Code.gs 分派表**）：
 * 任一 state=confirmed、roster_active!=='FALSE'、duty_mgr=TRUE 的對照 → 這個 DZY 同仁算值班主管；
 * 回他在每一店所有 confirmed 對照的 emp_id（含不是值班主管的那幾店：跨店支援時申請也要送上層）。
 * 六店代碼都有 key（沒有＝空陣列）。回 { ok:true, stores:{ <store_code>:[emp_id…] }, unmapped:<值班主管沒有 confirmed 對照的帳號數> }。
 */
function clockUpperEmps_() {
  var stores = {};
  CLK_DEFAULT_STORES.forEach(function (d) { stores[d[0]] = []; });
  clkStores_().forEach(function (st) { stores[st.store_code] = []; });
  var maps = clkMaps_();
  var duty = {};
  maps.forEach(function (m) {
    if (m.state === 'confirmed' && m.roster_active !== 'FALSE' && String(m.duty_mgr === undefined || m.duty_mgr === null ? '' : m.duty_mgr).trim().toUpperCase() === 'TRUE') duty[m.emp_no] = true;
  });
  maps.forEach(function (m) {
    if (m.state !== 'confirmed' || !duty[m.emp_no] || !m.emp_id) return;
    if (!stores[m.store_code]) stores[m.store_code] = [];
    if (stores[m.store_code].indexOf(m.emp_id) === -1) stores[m.store_code].push(m.emp_id);
  });
  var out = { ok: true, stores: stores, unmapped: clkDutyUnmapped_(maps).length };
  // 部門同仁／不算支援名單（2026-10-29，StoreOps.gs storeClockGuardLists_）：同仁每店都給 key，沒有＝空陣列（推空＝清掉）
  if (typeof storeClockGuardLists_ === 'function') {
    var g = storeClockGuardLists_(storePeople_(), stfReadOrg_(), maps, storeClockUnits_());
    out.dept = {}; out.home = {};
    Object.keys(stores).forEach(function (c) { out.dept[c] = g.dept[c] || []; out.home[c] = g.home[c] || []; });
  }
  return out;
}

/**
 * LINE 打卡提醒開通管理系統（2026-11-06 Eason）：同步員每 15 分鐘取這份，推到光復打卡機器人（line_hub_dzy_remind_put）。
 * 只列在職、還沒開通的同仁：unclaimed／rejected → 'open'（請按第一次使用）；pending → 'wait'（已送出，等主管審核）。
 * 人要有 confirmed 打卡對照、對照上有 line_h（每晚 00:10 同步寫入）；對不上的不列（Eason 定：不提醒，等人資補對照）。
 * 離職日已到的不列。同一個 line_h 對到兩個以上同仁 → 都不列（寧可不提醒也不催錯人）。
 * 回 { ok, items:[{ h, emp, st }] }。全域函式、不進 Code.gs 分派表（只給同步員用）。
 */
function clockLineRemind_() {
  var today = clkTodayOf_(new Date());
  var want = {};
  clkStaffAll_().forEach(function (s) {
    var st = clkStaffStatus_(s);
    var k = st === 'unclaimed' || st === 'rejected' ? 'open' : st === 'pending' ? 'wait' : '';
    if (!k || !s.emp || (s.last && s.last <= today)) return;
    want[s.emp] = k;
  });
  var byH = {};
  clkMaps_().forEach(function (m) {
    var h = stfStr_(m.line_h).toLowerCase();
    if (m.state !== 'confirmed' || m.roster_active === 'FALSE' || !/^[0-9a-f]{64}$/.test(h)) return;
    (byH[h] = byH[h] || {})[m.emp_no] = true;
  });
  var items = [];
  Object.keys(byH).forEach(function (h) {
    var emps = Object.keys(byH[h]);
    if (emps.length !== 1 || !want[emps[0]]) return;
    items.push({ h: h, emp: emps[0], st: want[emps[0]] });
  });
  return { ok: true, items: items };
}

// ---- 每日 ----

/**
 * 每日 00:10（同步員先 clockRosterApply_ 六店，再呼叫本函式）。today：'yyyy-MM-dd'（或 Date／毫秒）。
 * 1. last_day＜today 且還在職 → staff 停用（第一期 disable：token_after、登出）＋該人每個 confirmed 對照各一張 deactivate 單（同一支呼叫寫完）
 * （1、2 的對照都含「本人 add 單建出來、還待確認」的帳號，clkIsHeldAdd_；用姓名猜的待確認不算）
 * 2. 對帳：DZY 已停用、但 confirmed 對照店名冊仍在職（roster_active＝TRUE）→ 自動補 deactivate 單（已有未完成單、或今天已完成就不重複）
 * 3. 回報異常：打卡單位在職者沒有 home 對照、也沒有有效待辦單
 * 跑兩次不重複發單。
 */
function clockDailyApply_(today) {
  return clkWithLock_(function () {
    var isYmd = typeof today === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(today);
    var d = isYmd ? new Date() : clkDate_(today);   // 只給日期時，時間戳用現在
    var todayText = isYmd ? today : clkTodayOf_(d);
    var jobs = clkJobs_();
    var used = clkUsedIds_(jobs);
    var maps = clkMaps_();
    var out = { today: todayText, disabled: [], disable_errors: [], jobs: [], reconcile_jobs: [], no_home_map: [] };

    var needDeactivate = function (empNo, expectExtra) {
      clkOwnMapsOf_(maps, jobs, empNo).forEach(function (m) {
        if (clkOpenJob_(jobs, 'deactivate', empNo, m.store_code, m.emp_id)) return;
        var j = clkEnqueue_({ kind: 'deactivate', emp_no: empNo, store_code: m.store_code, emp_id: m.emp_id,
          expect: { map: m.store_code + ':' + m.emp_id, emp_no: empNo, state: m.state, staff: 'disabled', by: 'daily' } }, d, used);
        jobs.push(j);
        expectExtra.push(j.job_id);
      });
    };

    // 1. 離職連動
    clkStaffAll_().forEach(function (s) {
      if (!s.last || s.last >= todayText || clkStaffStatus_(s) === 'disabled') return;
      var res = clkDisableStaff_(s, 'daily', 'last_day', d);
      if (!res.ok) {
        out.disable_errors.push({ emp_no: s.emp, code: res.code });
        stfLog_(s.emp, 'disable_failed', 'daily', res.code || '');   // 首頁 alerts.leave_overdue 也會列出，直到處理好
        return;
      }
      if (res.warn) {   // 平台帳號列遺失：staff 已標停用、店端停用單照發（不被本地失敗擋住），但留紀錄並進首頁異常
        out.disable_errors.push({ emp_no: s.emp, code: res.warn });
        stfLog_(s.emp, 'disable_failed', 'daily', res.warn);
      }
      out.disabled.push(s.emp);
      needDeactivate(s.emp, out.jobs);
    });

    // 2. 對帳
    var staff = clkStaffIndex_();
    maps = clkMaps_();
    maps.forEach(function (m) {
      var s = staff[m.emp_no];
      if (!s || clkStaffStatus_(s) !== 'disabled' || m.roster_active !== 'TRUE' || !(m.state === 'confirmed' || clkIsHeldAdd_(m, jobs))) return;
      if (clkOpenJob_(jobs, 'deactivate', m.emp_no, m.store_code, m.emp_id)) return;
      var doneToday = jobs.some(function (j) {
        return j.kind === 'deactivate' && j.state === 'done' && j.emp_no === m.emp_no && j.store_code === m.store_code &&
          j.emp_id === m.emp_id && stfStr_(j.done_at).slice(0, 10) === todayText;
      });
      if (doneToday) return;
      var j = clkEnqueue_({ kind: 'deactivate', emp_no: m.emp_no, store_code: m.store_code, emp_id: m.emp_id,
        expect: { map: m.store_code + ':' + m.emp_id, emp_no: m.emp_no, state: m.state, staff: 'disabled', by: 'daily' } }, d, used);
      jobs.push(j);
      out.reconcile_jobs.push(j.job_id);
    });

    // 2b. rejected 的首次支援對照（被店端移除過），打卡端帳號卻又變在職、人也還在職 → 發停用單（首頁另有 rejected_active 異常）
    out.rejected_jobs = [];
    maps = clkMaps_();
    maps.forEach(function (m) {
      var s = staff[m.emp_no];
      if (!s || m.state !== 'rejected' || m.source !== 'auto_support' || m.roster_active !== 'TRUE') return;
      if (clkStaffStatus_(s) === 'disabled' || (s.last && s.last < todayText)) return;
      if (clkOpenJob_(jobs, 'deactivate', m.emp_no, m.store_code, m.emp_id)) return;
      var doneToday = jobs.some(function (j) {
        return j.kind === 'deactivate' && j.state === 'done' && j.emp_no === m.emp_no && j.store_code === m.store_code &&
          j.emp_id === m.emp_id && stfStr_(j.done_at).slice(0, 10) === todayText;
      });
      if (doneToday) return;
      var j = clkEnqueue_({ kind: 'deactivate', emp_no: m.emp_no, store_code: m.store_code, emp_id: m.emp_id,
        expect: { map: m.store_code + ':' + m.emp_id, emp_no: m.emp_no, state: 'rejected', staff: 'active', by: 'daily' } }, d, used);
      jobs.push(j);
      out.rejected_jobs.push(j.job_id);
    });

    // 2c. 重算主店 role（單位空的人依打卡資料；只改 role，不改 state、不發單）
    out.role_changes = [];
    var seenEmp = {};
    clkMaps_().forEach(function (m) {
      if (!m.emp_no || seenEmp[m.emp_no] || m.state === 'rejected') return;
      seenEmp[m.emp_no] = true;
      var sx = staff[m.emp_no];
      if (!sx || clkStaffStatus_(sx) === 'disabled') return;
      if (clkRecomputeRoles_(m.emp_no, d, 'daily')) out.role_changes.push(m.emp_no);
    });

    // 3. 異常：在職者沒有 home 對照、也沒有有效待辦
    out.no_home_map = clkNoHomeMap_(clkStaffAll_(), clkMaps_(), jobs, todayText).map(function (s) { return s.emp; });
    return { ok: true, data: out };
  });
}

// 2026-11-04 Eason：「總監以上都是免打卡」——主要職稱是這幾個的人不列「沒有主店打卡編號」（只影響提醒、篩選、補建按鈕，不停用既有打卡帳號）
var CLK_NO_CLOCK_TITLES = ['hm', 'odir', 'rdd', 'ceo', 'gm', 'chair'];

/** 打卡單位在職者沒有 home 對照（confirmed）、也沒有進行中的 add 單；免打卡職稱不算 */
function clkNoHomeMap_(staffAll, maps, jobs, todayText) {
  return staffAll.filter(function (s) {
    var status = clkStaffStatus_(s);
    if (status === 'disabled' || (s.last && s.last < todayText)) return false;
    if (CLK_NO_CLOCK_TITLES.indexOf(stfStr_(s.values[STF_COL.title])) !== -1) return false;
    var store = clkStoreOfUnit_(clkStaffUnit_(s));
    if (!store) return false;
    // 個人例外（StoreOps.gs STORE_NOT_SUPPORT_EX）指定的打卡店也算主店：例 DZY027 在央廚打卡、薪水算總部
    var exStores = (typeof STORE_NOT_SUPPORT_EX !== 'undefined' && STORE_NOT_SUPPORT_EX[s.emp]) || [];
    var hasHome = maps.some(function (m) {
      if (m.emp_no !== s.emp || m.state !== 'confirmed') return false;
      return (m.store_code === store.store_code && m.role === 'home') || exStores.indexOf(m.store_code) !== -1;
    });
    if (hasHome) return false;
    return !jobs.some(function (j) { return j.kind === 'add' && j.emp_no === s.emp && j.store_code === store.store_code && CLK_OPEN_STATES.indexOf(j.state) !== -1; });
  });
}

// ---- 建對照 ----

/**
 * 第一次建對照（F1）：六店名冊 → 先跨店聚成「人」（同名去空白＋src_*），再拿每個人去比全部 DZY（不限單位）。
 * rostersByStore：{ gf:[roster row…], mztjs:[…], … }（只看 active）。
 * 唯一同名 → staff_clock suggested（home＝DZY 單位對應那家，其他 support）；
 * 同名多人、或一人同一家有兩個編號 → needs_hq；DZY 找不到 → candidates（不建 staff）。
 */
var CLK_SRC_AUTO_MAP = 'auto_support_map';
var CLK_AUTO_MAP_BY = '系統自動（已確認身分的跨店支援）';
function clockMapBuildApply_(rostersByStore, now) {
  return clkWithLock_(function () {
    var d = clkDate_(now), nowText = clkNowText_(d);
    var ms = clkGetState_(CLK_PROP_MAP_STATE, { built_at: '', candidates: [], needs_hq: [], excluded: [] });
    var excluded = {};
    (ms.excluded || []).forEach(function (k) { excluded[k] = true; });
    var maps = clkMaps_();
    var staffAll = clkStaffAll_();
    var entries = [], seen = {};
    Object.keys(rostersByStore || {}).forEach(function (code) {
      var store = clkStoreByCode_(code);
      if (!store) return;
      (rostersByStore[code] || []).forEach(function (r) {
        var eid = clkEid_(r && r.emp_id), name = stfStr_(r && r.name);
        if (!eid || !name || !clkTruthy_(r.active)) return;
        var key = store.store_code + ':' + eid;
        if (seen[key] || excluded[key]) return;
        seen[key] = true;
        entries.push({ store: store.store_code, eid: eid, name: name, key: key, norm: clkNormName_(name),
          src: (clkCode_(r.src_store) && clkEid_(r.src_emp_id)) ? clkCode_(r.src_store) + ':' + clkEid_(r.src_emp_id) : '',
          punch: stfDate_(r.last_punch || '') });
      });
    });
    // 聚人：union-find（同名去空白；src_* 指到的那一列）
    var parent = entries.map(function (e, i) { return i; });
    var find = function (i) { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    var union = function (a, b) { var ra = find(a), rb = find(b); if (ra !== rb) parent[rb] = ra; };
    var byNorm = {}, byKey = {};
    entries.forEach(function (e, i) {
      byKey[e.key] = i;
      if (byNorm[e.norm] !== undefined) union(byNorm[e.norm], i); else byNorm[e.norm] = i;
    });
    entries.forEach(function (e, i) { if (e.src && byKey[e.src] !== undefined) union(byKey[e.src], i); });
    var groups = {};
    entries.forEach(function (e, i) { var r = find(i); (groups[r] = groups[r] || []).push(e); });

    var res = { suggested: 0, auto_confirmed: 0, kept: 0, candidates: 0, needs_hq: 0, role_changes: 0 };
    var candidates = [], needs = [];
    // 保留總部尚未處理的「店長轉來」項目（只要那一列現在仍是 rejected 且沒別的生效對照）
    (ms.needs_hq || []).forEach(function (n) {
      if (n.kind !== 'escalated') return;
      var e0 = n.entries && n.entries[0];
      var m0 = e0 ? clkMapFind_(maps, e0.store_code, clkEid_(e0.emp_id)) : null;
      if (m0 && m0.state === 'rejected') needs.push(n);
    });
    var staffByNorm = {}, deadByNorm = {}, todayB = clkTodayOf_(d), jobsB = clkJobs_();
    staffAll.forEach(function (s) {
      var n = clkNormName_(clkStaffName_(s));
      if (!n) return;
      // 名字比對只看還在職的人：已停用、或離職日已過的人不當候選（否則在職的新人會被對到舊人）
      var dead = clkStaffStatus_(s) === 'disabled' || (s.last && s.last < todayB);
      (dead ? deadByNorm : staffByNorm)[n] = (dead ? deadByNorm : staffByNorm)[n] || [];
      (dead ? deadByNorm : staffByNorm)[n].push(s);
    });
    var stores = {};
    Object.keys(groups).forEach(function (g) {
      var grp = groups[g].sort(function (a, b) { return a.key < b.key ? -1 : (a.key > b.key ? 1 : 0); });
      var name = grp[0].name;
      var view = grp.map(function (e) { return { store_code: e.store, emp_id: e.eid }; });
      var perStore = {}, dupStore = false;
      grp.forEach(function (e) { if (perStore[e.store]) dupStore = true; perStore[e.store] = true; });
      if (dupStore) { needs.push({ kind: 'dup_in_store', name: name, entries: view, emp_nos: (staffByNorm[grp[0].norm] || []).map(function (s) { return s.emp; }) }); return; }
      var cands = staffByNorm[grp[0].norm] || [];
      if (cands.length === 0 && (deadByNorm[grp[0].norm] || []).length) {   // 只對得到已離職的人：交總部，不當新人建、也不自動對照
        needs.push({ kind: 'disabled_match', name: name, entries: view, emp_nos: deadByNorm[grp[0].norm].map(function (s) { return s.emp; }) });
        return;
      }
      if (cands.length === 0) {
        if (grp.every(function (e) { return !!clkMapFind_(maps, e.store, e.eid); })) return;
        candidates.push({ key: grp[0].key, name: name, entries: view });
        return;
      }
      if (cands.length > 1) {
        needs.push({ kind: 'ambiguous', name: name, entries: view, emp_nos: cands.map(function (s) { return s.emp; }) });
        return;
      }
      var s = cands[0];
      grp.forEach(function (e) {
        var ex = clkMapFind_(maps, e.store, e.eid);
        if (ex) {
          if (ex.state === 'rejected') {
            if (!needs.some(function (n) { return n.kind === 'escalated' && n.entries[0].store_code === e.store && n.entries[0].emp_id === e.eid; })) {
              needs.push({ kind: 'rejected', name: name, entries: [{ store_code: e.store, emp_id: e.eid }], emp_nos: [s.emp] });
            }
          } else { res.kept++; }
          return;
        }
        var other = clkConfirmedOf_(maps, s.emp).concat(clkQuietMapsOf_(maps, jobsB, s.emp)).filter(function (m) { return m.store_code === e.store; });   // 含不生效但已有的帳號：不再替他在這家另建一列（店長會看得到），一樣交總部
        if (other.length) {
          needs.push({ kind: 'conflict', name: name, entries: [{ store_code: e.store, emp_id: e.eid }], emp_nos: [s.emp] });
          return;
        }
        // 自動確認（Eason 2026-10-19）：身分已被人確認過的在職同仁，到「非主店」的名冊多一個編號 → 直接 confirmed／support。
        // 條件：唯一同名（含停用）、狀態 active／unclaimed、已有 confirmed 對照、這家不是主店。source 用 auto_support_map，
        // 不沿用 auto_support（那是 LINE 首次支援；被退回時 clockDailyApply_ 會對 auto_support 發停用單，這裡的帳號是本來就有的，不能停）。
        // 主店要把這一列算進去再判斷（單位空的人靠打卡推斷，新列若最近打卡就會變主店 → 不自動）
        var st = clkStaffStatus_(s), homeNow = clkHomeStoreFor_(s, maps.concat([{ emp_no: s.emp, store_code: e.store, emp_id: e.eid, role: 'support', state: 'suggested', roster_active: 'TRUE', last_punch: e.punch }])).store;
        var auto = (st === 'active' || st === 'unclaimed') && !(deadByNorm[grp[0].norm] || []).length &&
          maps.some(function (m) { return m.emp_no === s.emp && m.state === 'confirmed'; }) && !!homeNow && homeNow !== e.store;
        var row = clkNewMap_(s.emp, e.store, e.eid, 'support', auto ? 'confirmed' : 'suggested', auto ? CLK_SRC_AUTO_MAP : 'name_match', true, auto ? CLK_AUTO_MAP_BY : '', d);
        row.last_punch = e.punch; clkSave_(CLK_SHEET_MAP, CLK_MAP_HEADERS, row);
        maps.push(row);
        if (auto) { res.auto_confirmed++; stfLog_(s.emp, 'auto_support_map', 'sync', e.store + ':' + e.eid); } else res.suggested++;
      });
      // 主店依 clkHomeStoreFor_（DZY 單位優先，單位空用打卡資料推斷）；已存在的列也一起更新 role（重跑 build 也會校正）
      res.role_changes += clkRecomputeRoles_(s.emp, d, 'build');
    });
    res.candidates = candidates.length; res.needs_hq = needs.length;
    clkSetState_(CLK_PROP_MAP_STATE, { built_at: nowText, candidates: candidates, needs_hq: needs, excluded: ms.excluded || [] });
    return { ok: true, data: res };
  });
}

// ---- 補償停用 ----

/** 補償停用單（沒有生效對照的打卡帳號要被停掉）。回新單，或已有未完成的同一張，或 null（該編號已有生效對照＝合法，不補償） */
function clkCompensateCore_(store, eid, reason, empNo, d, jobs, used) {
  var cm = clkMapFind_(clkMaps_(), store, eid);
  if (cm && cm.state === 'confirmed') return null;
  for (var i = 0; i < jobs.length; i++) {
    var o = jobs[i];
    if (o.kind === 'deactivate' && o.store_code === store && o.emp_id === eid && CLK_OPEN_STATES.indexOf(o.state) !== -1 &&
        clkJson_(o.expect_json, {}).comp) return null;
  }
  var why = String(reason || 'compensate').replace(/[^A-Za-z0-9_:.\-]/g, '').slice(0, 60);
  var j = clkEnqueue_({ kind: 'deactivate', emp_no: empNo || '', store_code: store, emp_id: eid,
    expect: { comp: true, map: store + ':' + eid, reason: why, by: 'comp' } }, d, used);
  jobs.push(j);
  stfLog_(empNo || '', 'compensate', 'sync', store + ' ' + why + ' ' + j.job_id);
  return j;
}

/**
 * 給同步員：7A 在店端建好人（svc_add 成功）卻寫不進對照 → 立刻開一張補償停用單並進首頁紅燈（alerts.compensations）。
 * reason：短英數說明（如 record_failed）；emp_no 選填（知道是誰就帶）。
 * 回 {ok:true, data:{job_id, existing:boolean}}；該打卡編號已有生效（confirmed）對照 → {ok:false, code:'conflict'}。
 */
function clockCompensate_(store_code, emp_id, reason, emp_no, now) {
  return clkWithLock_(function () {
    var store = clkCode_(store_code), eid = clkEid_(emp_id);
    if (!clkStoreByCode_(store) || !/^[A-Za-z0-9_-]{1,32}$/.test(eid)) return clkErr_('bad_input', CLK_MSG.BAD_INPUT);
    var d = clkDate_(now);
    var jobs = clkJobs_();
    var cm = clkMapFind_(clkMaps_(), store, eid);
    if (cm && cm.state === 'confirmed') return clkErr_('conflict', '這個打卡編號已經有生效對照，不補償');
    var before = jobs.length;
    var j = clkCompensateCore_(store, eid, reason, stfNormEmp_(emp_no), d, jobs, clkUsedIds_(jobs));
    if (j) return { ok: true, data: { job_id: j.job_id, existing: false } };
    var open = jobs.filter(function (o) { return o.kind === 'deactivate' && o.store_code === store && o.emp_id === eid && CLK_OPEN_STATES.indexOf(o.state) !== -1 && clkJson_(o.expect_json, {}).comp; })[0];
    return { ok: true, data: { job_id: open ? open.job_id : null, existing: true } };
  });
}

// ---- 禁止跨品牌（2026-11-06 Eason：小辛辣同仁不可在墨竹亭門市打卡，反過來也是；央廚、總部兩邊都可以）----
// 品牌看管理系統 org 單位對照（打卡端 LineHub lineHubCrossBrand_ 看薪資門市表 brand 欄，兩邊結果一致：gf＝小辛辣、mzt*＝墨竹亭、hq／cf 不屬於任何品牌）。

/** 單位的品牌：只有門市（ladder store、品牌不是 ck）才有；品牌辦公室、總部、央廚、查不到 → ''（不擋） */
function clkUnitBrand_(unit, org) {
  var u = org && org.unit[stfStr_(unit)];
  if (!u || u.ladder !== 'store' || !u.parent || u.parent === 'ck') return '';
  return u.parent;
}
/** 打卡店的品牌：unit_code 每個單位都是同一品牌的門市才算；總部（多個辦公室單位）、央廚 → '' */
function clkStoreBrand_(store, org) {
  var us = clkUnitsOf_(store);
  if (!us.length) return '';
  var b = clkUnitBrand_(us[0], org);
  for (var i = 1; i < us.length; i++) if (clkUnitBrand_(us[i], org) !== b) return '';
  return b;
}
/** 品牌 a 的人到品牌 b 的店：兩邊都知道品牌而且不同 → 回說明字串；否則 ''（不擋） */
function clkCrossBrandMsg_(a, b, org) {
  if (!a || !b || a === b) return '';
  var name = function (c) { return (org && org.brand[c] && org.brand[c].name) || c; };
  return '這位同仁是' + name(a) + '的人，不能在' + name(b) + '的門市開打卡帳號；' + CLK_MSG.CROSS_BRAND;
}

// ---- 7A ----

/**
 * 7A mini 把關（spec §4.4）。params：{store_code（B 店）, src_store, src_emp_id（他已綁那家）}
 * 全部成立才 allowed：來源對照 confirmed、對到的 DZY 在職且沒登記離職、B 店沒有指向他的 rejected／停用對照、B 店打卡啟用。
 * 回 {ok:true, data:{allowed:boolean, reason?, emp_no?, name?}}（唯讀，不鎖不寫）
 */
function clockAutoSupportCheck_(params) {
  var p = params || {};
  var b = clkCode_(p.store_code), src = clkCode_(p.src_store), sid = clkEid_(p.src_emp_id);
  var no = function (reason) { return { ok: true, data: { allowed: false, reason: reason } }; };
  if (!b || !src || !sid) return no('bad_input');
  if (!clkSheetsReady_()) return no('not_ready');
  var bs = clkStoreByCode_(b);
  if (!bs || !bs.enabled) return no('store_disabled');
  if (b === src) return no('same_store');
  var maps = clkMaps_();
  var sm = clkMapFind_(maps, src, sid);
  if (!sm || sm.state !== 'confirmed') return no('source_not_confirmed');
  if (sm.roster_active === 'FALSE') return no('source_stopped');   // 來源店名冊已停用：不能拿停用的帳號去別店建檔
  var s = clkStaffByEmp_(sm.emp_no);
  if (!s || clkStaffStatus_(s) === 'disabled') return no('staff_left');
  if (s.last) return no('leave_registered');
  // 跨品牌：同仁品牌看他的主要單位；單位空白（還沒認領）才退回看他已綁那家店
  var org = stfReadOrg_();
  var who = clkStaffUnit_(s) ? clkUnitBrand_(clkStaffUnit_(s), org) : clkStoreBrand_(clkStoreByCode_(src), org);
  if (clkCrossBrandMsg_(who, clkStoreBrand_(bs, org), org)) return no('cross_brand');
  var here = clkMapsOf_(maps, sm.emp_no).filter(function (m) { return m.store_code === b; });
  for (var i = 0; i < here.length; i++) {
    var m = here[i];
    if (m.state === 'rejected' || (m.state === 'confirmed' && m.roster_active === 'FALSE')) return no('removed_before');
    if (m.state === 'confirmed') return no('already_mapped');
    if (m.state === 'suggested') return no('suggested_exists');
  }
  return { ok: true, data: { allowed: true, emp_no: sm.emp_no, name: clkStaffName_(s), store_code: b } };
}

/**
 * 7A 建好之後寫對照（mini 用 B 店金鑰呼叫 svc_add 成功後）。params：{store_code, src_store, src_emp_id, emp_id}
 * 寫入前再把關一次（防止檢查到寫入之間狀態改變）；同一組重送冪等（同店同編號同人 → ok）。
 * 寫 staff_clock：support／auto_support／confirmed。
 */
function clockAutoSupportRecord_(params, now) {
  return clkWithLock_(function () {
    var p = params || {};
    var b = clkCode_(p.store_code), eid = clkEid_(p.emp_id);
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(eid)) return clkErr_('bad_input', CLK_MSG.BAD_INPUT);
    var d = clkDate_(now);
    var maps = clkMaps_();
    var existing = clkMapFind_(maps, b, eid);
    var sm = clkMapFind_(maps, clkCode_(p.src_store), clkEid_(p.src_emp_id));
    if (existing && sm && existing.emp_no === sm.emp_no && existing.source === 'auto_support' && existing.state === 'confirmed') {
      return { ok: true, data: { emp_no: existing.emp_no, store_code: b, emp_id: eid, already: true } };
    }
    // p.hq===true（mini 的 mode:'hq'，總部同仁不到場加入）：寫入前用總部把關再查一次（clockHqJoinCheck_，含 7A 全部把關），
    // 並在 confirmed_by 留「總部遠端加入」標記：source 恰為 auto_support 加上這個標記，只有這條路徑會寫出（到場 7A、每日同步補建、人工確認都不會），
    // 之後光復綁 LINE 失敗、隔天重試時 mini 靠它認得「這是本流程建的列」，不依賴會過期的記憶。
    var hqJoin = p.hq === true;
    if (hqJoin && clkCode_(p.src_store) !== 'hq') return clkErr_('not_allowed', '不符合自動支援條件：not_hq');
    var chk = hqJoin ? clockHqJoinCheck_({ store_code: b, src_emp_id: p.src_emp_id }) : clockAutoSupportCheck_(p);
    if (!chk.data.allowed) return clkErr_('not_allowed', '不符合自動支援條件：' + chk.data.reason);
    if (existing) return clkErr_('conflict', '這個打卡編號已經對給別人');
    clkNewMap_(chk.data.emp_no, b, eid, 'support', 'confirmed', 'auto_support', true, hqJoin ? CLK_HQ_JOIN_BY : 'LINE 自動（首次支援）', d);
    stfLog_(chk.data.emp_no, 'auto_support', 'sync', b + ':' + eid);
    return { ok: true, data: { emp_no: chk.data.emp_no, store_code: b, emp_id: eid } };
  });
}

/**
 * 總部同仁不到場加入任何店（2026-12-12，mini 路由 auto-support 的 mode:'hq_check'／'hq'）的權威把關。
 * params：{src_emp_id（他在總部打卡名冊的工號）, store_code?（要加入的店；不帶＝只確認他是不是總部的人）}
 * 全部成立才 allowed（每一關都是白名單：只認明確的好值，其他字串、空白、未知值一律不過）：總部（hq）的對照 state 恰為 confirmed 且 roster_active 恰為 TRUE、
 *   對到的 DZY 狀態只認 CLK_HQ_JOIN_STATUSES（active、unclaimed；pending、rejected、disabled、空白、未知字串都不算）且沒登記離職，
 *   而且他「本人的主要單位」在組織表是 ladder==='hq' 且 active 恰為 true（同 StoreOps.gs storeIsHqTarget_）——品牌辦公室（office）、單位空白（沒認領）都不算。
 * 有帶 store_code：再接 clockAutoSupportCheck_（7A 全部把關：跨品牌、B 店 rejected／停用／待確認對照…），一個條件都不放寬。
 * 該店 reason 是 already_mapped 時多帶 existing_emp_id（那家店他本人那一列的工號）、existing_source、existing_by（那一列對照的 source、confirmed_by）：只有「那家店他的對照剛好一列、state 恰為 confirmed、roster_active 恰為 TRUE」才帶（否則兩個都是空字串）；
 *   有 rejected／停用／多列的一律不帶。existing_source 與 existing_by 讓 mini 判斷是不是本流程建的（source 為 auto_support 且 confirmed_by 為 CLK_HQ_JOIN_BY）。
 * 回 {ok:true, data:{allowed:boolean, reason?, emp_no?, name?, store_code?, existing_emp_id?, existing_source?}}（唯讀，不鎖不寫）
 */
// 總部同仁不到場加入：DZY 同仁狀態白名單。Staff.gs 沒有共用的「有效同仁」判斷；既有做法是 clockMapBuildApply_ 的自動確認「狀態 active／unclaimed」（本檔 st === 'active' || st === 'unclaimed'，身分已被人確認過的在職同仁）——這裡用同一組值。
var CLK_HQ_JOIN_STATUSES = ['active', 'unclaimed'];
// 總部遠端加入建的對照列在 confirmed_by 的標記（用既有欄位，不新增欄位）。寫入者清單：confirmed_by 只有 clkNewMap_／clkMapSave_ 寫，值是登入帳號、'roster-sync'、'管理系統'、CLK_AUTO_MAP_BY、'LINE 自動（首次支援）' 或本常數；本常數只有 clockAutoSupportRecord_ 在 p.hq===true 時寫。
var CLK_HQ_JOIN_BY = 'LINE 自動（總部遠端加入）';
function clockHqJoinCheck_(params) {
  var p = params || {};
  var sid = clkEid_(p.src_emp_id), b = clkCode_(p.store_code);
  var no = function (reason) { return { ok: true, data: { allowed: false, reason: reason } }; };
  if (!sid) return no('bad_input');
  if (!clkSheetsReady_()) return no('not_ready');
  var maps = clkMaps_();
  var sm = clkMapFind_(maps, 'hq', sid);
  if (!sm || sm.state !== 'confirmed') return no('source_not_confirmed');
  if (sm.roster_active !== 'TRUE') return no('source_stopped');
  var s = clkStaffByEmp_(sm.emp_no);
  if (!s || clkStaffStatus_(s) === 'disabled') return no('staff_left');
  if (CLK_HQ_JOIN_STATUSES.indexOf(clkStaffStatus_(s)) === -1) return no('not_hq');   // pending、rejected、空白、未知字串：不是有效在職同仁＝不當總部的人
  if (s.last) return no('leave_registered');
  var org = stfReadOrg_();
  var u = org.unit[clkStaffUnit_(s)];
  if (!u || u.ladder !== 'hq' || u.active !== true) return no('not_hq');
  if (!b) return { ok: true, data: { allowed: true, emp_no: sm.emp_no, name: clkStaffName_(s) } };
  var chk = clockAutoSupportCheck_({ store_code: b, src_store: 'hq', src_emp_id: sid });
  if (!chk || !chk.ok || !chk.data) return no('platform_error');
  if (chk.data.allowed === true || chk.data.reason !== 'already_mapped') return chk;
  var here = clkMapsOf_(maps, sm.emp_no).filter(function (m) { return m.store_code === b; });
  var clean = here.length === 1 && here[0].state === 'confirmed' && here[0].roster_active === 'TRUE';
  return { ok: true, data: { allowed: false, reason: 'already_mapped', existing_emp_id: clean ? here[0].emp_id : '', existing_source: clean ? here[0].source : '', existing_by: clean ? stfStr_(here[0].confirmed_by) : '' } };
}

// ============================================================
// 11. 調店（Staff.gs 確認組織變更後的掛勾）、舊主店決定
// ============================================================

/**
 * staffConfirm／unitApprove 確認「改單位」後呼叫（已在寫入鎖內）。條件：舊單位不是空的、他已經有 confirmed 對照
 *（第一次認領把單位從空填成某單位不算調店）。
 * 新單位有打卡：他在那家已有 confirmed 對照（或確定是本人的待確認帳號）→ 直接改成主店；那家有沒完成的 add 單 → 沿用；否則開一張 add 單（成功時舊主店改 support 並問總部）。
 */
function clkAfterConfirm_(empNo, oldUnit, newUnit, byLabel) {
  try {
    if (!newUnit || oldUnit === newUnit || !clkSheetsReady_()) return null;
    var store = clkStoreOfUnit_(newUnit);
    if (!store) return null;
    var emp = stfNormEmp_(empNo);
    if (oldUnit && clkTakeHeldHome_(emp, store.store_code, byLabel, new Date())) return { mode: 'promote' };   // 認領不走這裡：待確認的由總部決定
    var maps = clkMaps_();
    if (!oldUnit) {
      // 認領後單位從空變有值（不是調店，不發單）：新單位的店已有這個人的對照 → 那筆改 home、其他改 support；
      // 沒有對照 → 不開 add 單，他會出現在 no_home_map 異常讓總部處理
      var mineC = maps.filter(function (m) { return m.emp_no === emp && m.state !== 'rejected'; });
      if (mineC.some(function (m) { return m.store_code === store.store_code; }) && clkMarkHome_(mineC, emp, store.store_code, new Date())) {
        stfLog_(emp, 'role_recalc', 'system', 'claim ' + store.store_code + ' unit');
      }
      return { mode: 'claim' };
    }
    var mine = clkConfirmedOf_(maps, emp);
    if (!mine.length) return null;
    var d = new Date();
    var here = mine.filter(function (m) { return m.store_code === store.store_code; })[0];
    if (here) {
      if (here.role !== 'home') {
        here.role = 'home'; clkMapSave_(here, d);
        clkAddTransferAsk_(emp, clkPromoteHome_(clkMaps_(), emp, store.store_code, d));
      } else clkMapSave_(here, d);   // kept_home 記號過期
      return { mode: 'promote' };
    }
    var jobs = clkJobs_();
    // 這家已有沒完成的建帳號單（含 failed）→ 沿用它完成調店：補上 demote_old，failed 的重新排隊（另開一張會撞到原單建出來的同名帳號）
    var openAdd = jobs.filter(function (j) { return j.kind === 'add' && j.emp_no === emp && j.store_code === store.store_code && j.state !== 'done' && j.state !== 'cancelled'; });
    if (openAdd.length) {
      openAdd.forEach(function (j) {
        var ex = clkJson_(j.expect_json, {});
        ex.demote_old = true;
        if (j.state === 'failed') { ex.requeued = true; j.state = 'pending'; j.tries = 0; j.next_at = clkNowText_(d); }   // requeued：送不出去就退回 failed（提醒不消失），撞同名也不自動接（同調店單）
        j.expect_json = JSON.stringify(ex);
        clkJobSave_(j, d);
      });
      stfLog_(emp, 'transfer_add', 'system', '新單位 ' + newUnit + '；沿用 ' + openAdd.map(function (j) { return j.job_id; }).join('、'));
      return { mode: 'add' };
    }
    var s = clkStaffByEmp_(emp);
    clkEnqueue_({ kind: 'add', emp_no: emp, store_code: store.store_code, name: s ? clkStaffName_(s) : '',
      expect: { emp_no: emp, store_code: store.store_code, name: s ? clkStaffName_(s) : '', by: byLabel || '', demote_old: true } }, d, clkUsedIds_(jobs));
    stfLog_(emp, 'transfer_add', 'system', '新單位 ' + newUnit);
    return { mode: 'add' };
  } catch (e) {
    console.error('[clkAfterConfirm_] ' + (e && e.message ? e.message : e));
    try {   // 不讓確認失敗，但留痕跡：staff_log 與 alerts.transfer_failed（直到他有主店對照或進行中的 add 單）
      stfLog_(stfNormEmp_(empNo), 'transfer_add_failed', 'system', '調店開單失敗');
      var tf = clkGetState_(CLK_PROP_TRANSFER_FAIL, { items: [] });
      if (tf.items.indexOf(stfNormEmp_(empNo)) === -1) tf.items.push(stfNormEmp_(empNo));
      clkSetState_(CLK_PROP_TRANSFER_FAIL, tf);
    } catch (e2) { console.error('[clkAfterConfirm_] 記錄失敗 ' + e2); }
    return { mode: 'failed', warning: 'transfer_add_failed' };
  }
}

/** 調店後舊主店：總部決定要不要停用。payload：{emp_no, store_code, deactivate:boolean} */
function handleClockOldHomeDecide_(token, payload) {
  var a = clkNeedHq_(token);
  if (!a.ok) return a;
  payload = payload || {};
  var ready = clkReady_();
  if (!ready.ok) return ready;
  var emp = stfNormEmp_(payload.emp_no), store = clkCode_(payload.store_code);
  if (typeof payload.deactivate !== 'boolean') return clkErr_('bad_input', CLK_MSG.BAD_INPUT);
  var ask = clkGetState_(CLK_PROP_TRANSFER_ASK, { items: [] });
  var hit = ask.items.filter(function (x) { return x.emp_no === emp && x.store_code === store; });
  if (!hit.length) return clkErr_('not_found', '沒有這筆待決定的舊主店');
  var d = new Date();
  var jobId = null;
  if (payload.deactivate) {
    var m = clkConfirmedOf_(clkMaps_(), emp).filter(function (x) { return x.store_code === store; })[0];
    if (!m) return clkErr_('no_map', CLK_MSG.NO_MAP);
    var jobs = clkJobs_();
    var j = clkOpenJob_(jobs, 'deactivate', emp, store, m.emp_id);
    if (!j) {
      j = clkEnqueue_({ kind: 'deactivate', emp_no: emp, store_code: store, emp_id: m.emp_id,
        expect: { map: store + ':' + m.emp_id, emp_no: emp, state: 'confirmed', staff: 'active', then: 'reject', by: clkActorLabel_(a), uid: String(a.user.id) } }, d, clkUsedIds_(jobs));
    }
    jobId = j.job_id;
  }
  ask.items = ask.items.filter(function (x) { return !(x.emp_no === emp && x.store_code === store); });
  clkSetState_(CLK_PROP_TRANSFER_ASK, ask);
  stfLog_(emp, 'old_home_decide', a.user.id, store + (payload.deactivate ? ' 停用' : ' 保留'));
  return { ok: true, data: { emp_no: emp, store_code: store, job_id: jobId } };
}

// ============================================================
// 12. 檢視：同仁名單加欄、單位名單、alerts、佈告欄名單
// ============================================================

/** 一位同仁的打卡摘要（名單與單位名單共用） */
function clkPersonClock_(empNo, maps, jobs, stores) {
  var mine = maps.filter(function (m) { return m.emp_no === empNo && m.state === 'confirmed'; });
  var open = null;
  jobs.forEach(function (j) { if (j.emp_no === empNo && j.kind === 'add' && j.state !== 'done' && j.state !== 'cancelled') open = j; });
  return {
    clocks: mine.map(function (m) {
      var st = stores[m.store_code];
      return { store_code: m.store_code, store_name: st ? st.store_name : '', emp_id: m.emp_id, role: m.role,
        roster_active: m.roster_active === 'TRUE' ? true : (m.roster_active === 'FALSE' ? false : null) };
    }),
    clock_total: mine.length,
    clock_stopped: mine.filter(function (m) { return m.roster_active === 'FALSE'; }).length,
    clock_job: open ? { job_id: open.job_id, state: open.state, tries: open.tries } : null
  };
}

/** clkNoHomeMap_ 結果轉成 {emp_no:true}（名單加欄用） */
function clkNoHomeSet_(staffAll, maps, jobs) {
  var o = {};
  clkNoHomeMap_(staffAll, maps, jobs, clkTodayOf_(new Date())).forEach(function (s) { o[s.emp] = true; });
  return o;
}

/** 打卡名冊姓名≠管理系統姓名的同仁（各店同步狀態 name_diff 合併）：{emp_no:true} */
function clkNameDiffEmps_() {
  var o = {};
  if (!clkSheetsReady_()) return o;
  clkStores_().forEach(function (st) {
    clkSyncState_(st.store_code).name_diff.forEach(function (n) { if (n.emp_no) o[n.emp_no] = true; });
  });
  return o;
}

/** handleStaffList_ 的掛勾：每位同仁多 hire_date、last_day、clocks… */
function clkDecorateStaffList_(list, token) {
  if (!clkSheetsReady_()) return list;
  var selfEmp = '';
  if (token) { var act = clkActor_(token); if (act.ok) selfEmp = act.selfEmp; }
  var nameDiff = clkNameDiffEmps_();
  var maps = clkMaps_(), jobs = clkJobs_(), stores = clkStoreIndex_(), extra = {};
  var all = clkStaffAll_();
  all.forEach(function (s) { extra[s.emp] = s; });
  var noHome = clkNoHomeSet_(all, maps, jobs);
  return list.map(function (p) {
    var s = extra[p.emp_no];
    var c = clkPersonClock_(p.emp_no, maps, jobs, stores);
    p.hire_date = s ? s.hire : ''; p.last_day = s ? s.last : '';
    p.clocks = c.clocks; p.clock_total = c.clock_total; p.clock_stopped = c.clock_stopped; p.clock_job = c.clock_job;
    p.is_self = !!selfEmp && p.emp_no === selfEmp;
    p.name_diff = !!nameDiff[p.emp_no];
    p.no_home = !!noHome[p.emp_no];   // 與 clockAlerts.no_home_map 同一套判斷（前端「沒有打卡編號」篩選用）
    return p;
  });
}

/**
 * 單位同仁名單（店長看自己單位；總部可帶 unit，不帶＝全部）。唯讀，不含手機／生日／地址。
 * 輸出每人：emp_no,name,status,unit,unit_name,title,title_name,hire_date,last_day,can_cancel_leave,clocks[],clock_total,clock_stopped,clock_job,is_self,name_diff
 */
function handleStaffUnitList_(token, payload) {
  var a = clkNeedActor_(token, payload);
  if (!a.ok) return a;
  if (!stfSheetsReady_()) return { ok: true, data: { people: [] } };
  var unit = a.isHq ? stfStr_(payload && payload.unit) : a.scope.unit;
  var maps = clkSheetsReady_() ? clkMapsFor_(a) : [], jobs = clkSheetsReady_() ? clkJobs_() : [], stores = clkSheetsReady_() ? clkStoreIndex_() : {};
  var today = clkTodayOf_(new Date());
  var nameDiff = clkSheetsReady_() ? clkNameDiffEmps_() : {};
  var myStoreU = (!a.isHq && a.scope) ? clkStoreOfUnit_(a.scope.unit) : null;
  var staffAll = clkStaffAll_();
  var noHome = clkSheetsReady_() ? clkNoHomeSet_(staffAll, maps, jobs) : {};
  var people = staffAll.filter(function (s) {
    if (!unit || clkStaffUnit_(s) === unit) return true;
    // 店長：單位還是空的（未認領）、但在他那家店有對照的人也要看得到
    return !a.isHq && clkStaffUnit_(s) === '' && !!myStoreU && maps.some(function (m) { return m.emp_no === s.emp && m.store_code === myStoreU.store_code && m.state !== 'rejected'; });
  }).map(function (s) {
    var o = stfToObj_(s.values, a.org, false);
    var c = clkPersonClock_(s.emp, maps, jobs, stores);
    return { emp_no: s.emp, name: o.name, status: o.status, unit: o.unit, unit_name: o.unit_name, title: o.title, title_name: o.title_name,
      hire_date: s.hire, last_day: s.last, can_cancel_leave: !!s.last && s.last >= today && o.status !== 'disabled',
      clocks: c.clocks, clock_total: c.clock_total, clock_stopped: c.clock_stopped, clock_job: c.clock_job,
      is_self: !!a.selfEmp && s.emp === a.selfEmp, name_diff: !!nameDiff[s.emp], unit_empty: clkStaffUnit_(s) === '', no_home: !!noHome[s.emp] };
  });
  // units：管兩家以上（兼任店長）時前端顯示門市切換
  var units = a.isHq ? [] : (a.units || []).map(function (x) { return { code: x.unit, name: x.unit_name }; });
  return { ok: true, data: { people: people, unit: unit, unit_name: a.isHq ? '' : a.scope.unit_name, units: units } };
}

/**
 * 首頁「待辦與異常」資料。總部看全部；店長只看自己單位的人相關項目。
 * data：{ counts:{…}, outbox_failed[], unmapped[]（不含按過「排除」的帳號）, unmapped_excluded（因排除而沒列的帳號數；非總部＝0）, left_but_active[], pending_confirm{count,items[]},
 *         no_home_map[], name_diff[], payroll_diff[], payroll_check_missing[], transfer_ask[], needs_hq_count, candidates_count, last_sync{store:at} }
 *   payroll_diff[i]：{ store_code, store_name, emp_id, emp_no, last_punch, kind:'missing'|'name'|'dup'|'nomaster', pay_store, roster_name, payroll_name, roster_active, master_active, hint_emp_ids[], pay_stores? }
 *   payroll_check_missing[i]：{ store_code, store_name, at }＝這家店最近一次同步沒拿到薪資主檔（payroll_diff 顯示的是上次的結果）
 */
function handleClockAlerts_(token) {
  var a = clkNeedActor_(token);
  if (!a.ok) return a;
  var empty = { counts: {}, outbox_failed: [], unmapped: [], unmapped_excluded: 0, left_but_active: [], pending_confirm: { count: 0, items: [] }, no_home_map: [],
    name_diff: [], name_diff_items: [], no_home_map_items: [], payroll_diff: [], payroll_check_missing: [], leave_overdue: [], home_stopped: [], transfer_failed: [], transfer_ask: [], needs_hq_count: 0, candidates_count: 0, last_sync: {} };
  if (!clkSheetsReady_()) return { ok: true, data: empty };
  var staff = clkStaffIndex_(), maps = clkMapsFor_(a), jobs = clkJobs_(), stores = clkStores_();
  var today = clkTodayOf_(new Date());
  var mine = function (empNo) {
    if (a.isHq) return true;
    var s = staff[empNo];
    return !!s && clkCanManageUnit_(a, clkStaffUnit_(s));
  };
  var out = empty;
  out.outbox_failed = jobs.filter(function (j) {
    var bad = j.state === 'failed' || (CLK_OPEN_STATES.indexOf(j.state) !== -1 && j.tries >= CLK_ALERT_TRIES);
    return bad && (j.emp_no ? mine(j.emp_no) : a.isHq);
  }).map(function (j) {
    var x = { job_id: j.job_id, kind: j.kind, emp_no: j.emp_no, store_code: j.store_code, state: j.state, tries: j.tries, last_error: stfStr_(j.last_error) };
    if (j.kind === 'add' && clkIsTransferAdd_(clkJson_(j.expect_json, {}))) x.transfer = true;
    return x;
  });
  out.left_but_active = maps.filter(function (m) {
    var s = staff[m.emp_no];
    return s && clkStaffStatus_(s) === 'disabled' && m.state === 'confirmed' && m.roster_active === 'TRUE' && mine(m.emp_no);
  }).map(function (m) { return { emp_no: m.emp_no, store_code: m.store_code, emp_id: m.emp_id }; });
  var myStoresA = clkMyStoreCodes_(a);
  var sug = maps.filter(function (m) { return m.state === 'suggested' && m.emp_no && (a.isHq || myStoresA.indexOf(m.store_code) !== -1); });
  out.pending_confirm = { count: sug.length, items: sug.map(function (m) { return { emp_no: m.emp_no, store_code: m.store_code, emp_id: m.emp_id }; }) };
  var staffAll = clkStaffAll_();
  out.no_home_map = clkNoHomeMap_(staffAll, maps, jobs, today).filter(function (s) { return mine(s.emp); }).map(function (s) { return s.emp; });
  out.no_home_map_items = out.no_home_map.map(function (e) {
    var sp = staff[e], stc = sp ? clkStoreOfUnit_(clkStaffUnit_(sp)) : null;
    return { emp_no: e, name: sp ? clkStaffName_(sp) : '', store_code: stc ? stc.store_code : '' };
  });
  // 離職日已過、卻還沒停用（連動停用失敗，例如帳號列遺失）
  out.leave_overdue = staffAll.filter(function (s) { return s.last && s.last < today && clkStaffStatus_(s) !== 'disabled' && mine(s.emp); }).map(function (s) { return s.emp; });
  // DZY 在職、沒登記離職，但主店打卡被停（例如店長在打卡端用舊按鈕停用）
  out.home_stopped = maps.filter(function (m) {
    var s = staff[m.emp_no];
    return s && m.state === 'confirmed' && m.role === 'home' && m.roster_active === 'FALSE' && clkStaffStatus_(s) !== 'disabled' && !s.last && mine(m.emp_no);
  }).map(function (m) { return { emp_no: m.emp_no, store_code: m.store_code, emp_id: m.emp_id }; });
  out.transfer_failed = [];
  // 停用卻沒做乾淨（平台帳號列遺失、或帳號仍啟用）也算離職日已過未處理
  staffAll.forEach(function (s) {
    if (!s.last || s.last >= today || !mine(s.emp) || out.leave_overdue.indexOf(s.emp) !== -1) return;
    var ur = findUsrRowById_(stfStr_(s.values[STF_COL.user_id]));
    if (clkStaffStatus_(s) === 'disabled' && (!ur || String(ur.values[USR_COL.active]).toUpperCase() !== 'FALSE')) out.leave_overdue.push(s.emp);
  });
  // 對照被退回（rejected）、打卡端帳號卻是在職 → 併入 unmapped（reason:'rejected'）；
  // 離職者只有待確認（suggested）對照、打卡端還在職 → 併入 left_but_active（suggested:true）；
  // 補償停用單（沒有生效對照的打卡帳號要被停掉）→ 併入 outbox_failed（comp:true，未完成就先亮紅燈）。前端不必新增類別
  var rejectedActive = maps.filter(function (m) {
    return m.state === 'rejected' && m.roster_active === 'TRUE' && !!staff[m.emp_no] && (a.isHq || clkStaffStatus_(staff[m.emp_no]) !== 'disabled') && mine(m.emp_no);   // 總部連本人已停用的也列：退回的帳號不會自動停，沒列就沒人知道
  });
  var leftSuggested = maps.filter(function (m) {
    var s = staff[m.emp_no];
    return s && m.state === 'suggested' && m.roster_active === 'TRUE' && (clkStaffStatus_(s) === 'disabled' || (s.last && s.last < today)) && mine(m.emp_no);
  });
  var compJobs = a.isHq ? jobs.filter(function (j) {
    return clkJson_(j.expect_json, {}).comp && ['pending', 'running', 'failed'].indexOf(j.state) !== -1;
  }) : [];
  if (a.isHq) {
    rejectedActive.forEach(function (m) { out.unmapped.push({ store_code: m.store_code, emp_id: m.emp_id, name: clkStaffName_(staff[m.emp_no]), reason: 'rejected', emp_no: m.emp_no }); });
  }
  leftSuggested.forEach(function (m) { out.left_but_active.push({ emp_no: m.emp_no, store_code: m.store_code, emp_id: m.emp_id, suggested: true }); });
  compJobs.forEach(function (j) {
    if (!out.outbox_failed.some(function (x) { return x.job_id === j.job_id; })) {
      out.outbox_failed.push({ job_id: j.job_id, kind: j.kind, emp_no: j.emp_no, store_code: j.store_code, state: j.state, tries: j.tries,
        last_error: stfStr_(j.last_error), comp: true, reason: clkJson_(j.expect_json, {}).reason || '' });
    }
  });
  stores.forEach(function (st) {
    var ss = clkSyncState_(st.store_code);
    if (ss.at) out.last_sync[st.store_code] = ss.at;
    if (a.isHq) {
      ss.unmapped.forEach(function (u) { out.unmapped.push({ store_code: st.store_code, emp_id: u.emp_id, name: u.name }); });
      (ss.payroll_diff || []).forEach(function (p) {
        var item = { store_code: st.store_code, store_name: stfStr_(st.store_name), emp_id: p.emp_id, emp_no: p.emp_no || '', last_punch: p.last_punch || '', kind: p.kind || 'name', pay_store: p.pay_store || '', roster_name: p.roster_name, payroll_name: p.payroll_name,
          roster_active: p.roster_active === undefined ? null : p.roster_active, master_active: p.master_active === undefined ? null : p.master_active,
          hint_emp_ids: Array.isArray(p.hint_emp_ids) ? p.hint_emp_ids : [], pay_stores: Array.isArray(p.pay_stores) ? p.pay_stores : [] };
        if (p.kind === 'nomaster' && stfStr_(p.first_seen)) item.first_seen = stfStr_(p.first_seen);   // 2026-12-25：第一次偵測到的日期（沒有就不帶）
        out.payroll_diff.push(item);
      });
      if (st.enabled && ss.at && ss.pay_state === 'unavailable') out.payroll_check_missing.push({ store_code: st.store_code, store_name: stfStr_(st.store_name), at: stfStr_(ss.pay_at) });
    }
    ss.name_diff.forEach(function (n) {
      if (!mine(n.emp_no)) return;
      var sp = staff[n.emp_no], nm = sp ? clkStaffName_(sp) : '';
      out.name_diff.push({ emp_no: n.emp_no, name: nm, store_code: st.store_code, emp_id: n.emp_id });
      out.name_diff_items.push({ emp_no: n.emp_no, name: nm, store_code: st.store_code });
    });
  });
  if (a.isHq) {
    out.transfer_ask = clkGetState_(CLK_PROP_TRANSFER_ASK, { items: [] }).items.map(function (x) {
      var sp = staff[x.emp_no];
      return { emp_no: x.emp_no, name: sp ? clkStaffName_(sp) : '', store_code: x.store_code };
    });
    var noHome = {};
    out.no_home_map.forEach(function (e) { noHome[e] = true; });
    out.transfer_failed = (clkGetState_(CLK_PROP_TRANSFER_FAIL, { items: [] }).items || []).filter(function (e) { return noHome[e]; });
    var ms = clkGetState_(CLK_PROP_MAP_STATE, { candidates: [], needs_hq: [] });
    out.needs_hq_count = (ms.needs_hq || []).length;
    out.candidates_count = (ms.candidates || []).length;
    // 「沒有對照到同仁」扣掉按過「排除」的帳號（同建對照用的 excluded：店代碼:打卡編號）；扣掉幾個另回，畫面註明
    var excluded = {}, hidden = {};
    (Array.isArray(ms.excluded) ? ms.excluded : []).forEach(function (k) { excluded[k] = true; });   // 屬性壞掉（不是陣列）＝沒有排除，首頁提醒照常回
    out.unmapped = out.unmapped.filter(function (u) {
      var k = u.store_code + ':' + clkEid_(u.emp_id);
      if (!excluded[k]) return true;
      hidden[k] = true;
      return false;
    });
    out.unmapped_excluded = Object.keys(hidden).length;
  }
  out.counts = {
    outbox_failed: out.outbox_failed.length, unmapped: out.unmapped.length, left_but_active: out.left_but_active.length,
    pending_confirm: out.pending_confirm.count, no_home_map: out.no_home_map.length, leave_overdue: out.leave_overdue.length,
    home_stopped: out.home_stopped.length, transfer_failed: out.transfer_failed.length,
    rejected_active: rejectedActive.length, left_suggested: leftSuggested.length, compensations: compJobs.length, name_diff: out.name_diff.length,
    payroll_diff: out.payroll_diff.length, payroll_check_missing: out.payroll_check_missing.length, transfer_ask: out.transfer_ask.length, needs_hq: out.needs_hq_count, candidates: out.candidates_count
  };
  return { ok: true, data: out };
}

/**
 * 佈告欄名單（spec §4.6）。不靠登入 token：payload.svc_key 要等於 Script Property BULLETIN_SVC_KEY（未設＝全拒，常數時間比對）。
 * 回 data＝[{emp_no,name,unit,unit_name,title,active,clocks:[{store_code,emp_id,role}]}]（title＝職稱代碼，2026-10-25），只含 confirmed 對照，不含手機／生日／地址。
 */
function handleSvcDirectory_(payload) {
  var want = PropertiesService.getScriptProperties().getProperty(CLK_PROP_SVC_KEY);
  var got = payload && typeof payload.svc_key === 'string' ? payload.svc_key : '';
  if (!want || !got || !authSafeEqual_(got, want)) return clkErr_('unauthorized', CLK_MSG.UNAUTHORIZED);
  if (!stfSheetsReady_()) return { ok: true, data: [], total: 0, generated_at: clkNowText_(new Date()) };
  var today = clkTodayOf_(new Date());
  var org = stfReadOrg_();
  var maps = clkSheetsReady_() ? clkMaps_().filter(function (m) { return m.state === 'confirmed'; }) : [];
  var data = clkStaffAll_().map(function (s) {
    var unit = clkStaffUnit_(s);
    return {
      emp_no: s.emp, name: clkStaffName_(s), unit: unit, unit_name: org.unit[unit] ? org.unit[unit].name : '',
      title: stfStr_(s.values[STF_COL.title]),   // 職稱代碼（2026-10-25）：佈告欄依職稱決定總監級以上看得到全部品牌
      active: clkStaffStatus_(s) !== 'disabled' && !(s.last && s.last <= today),   // 離職日 ≤ 今天視同停用（同 clkLeaveBlocks_），不等每晚 00:10 停用
      clocks: maps.filter(function (m) { return m.emp_no === s.emp; }).map(function (m) { return { store_code: m.store_code, emp_id: m.emp_id, role: m.role }; })
    };
  });
  return { ok: true, data: data, total: data.length, generated_at: clkNowText_(new Date()) };
}

// ============================================================
// SSO：公告專區自動登入電子佈告欄（2026-10-16）
// 流程：管理系統前端（已登入）→ ssoTicket 換一張一次性入場券（60 秒）→ postMessage 給嵌在 iframe 裡的佈告欄 →
// 佈告欄的 Mac mini 伺服器拿券＋BULLETIN_SVC_KEY 打 svcSsoRedeem → 回同仁編號（DZY###）→ 佈告欄依 staff.dzy 登入那位。
// 登入 token 本身永遠不離開管理系統；券只能換一次、只回編號、只給有服務金鑰的佈告欄伺服器換。
// ⚠ ssoTicket／svcSsoRedeem 永遠不可列進 minikit apps/dzy-platform/app.json 的 readActions（唯讀動作在鏡像／回退模式可能被重放＝券能用兩次；審查 dzy-bulletin#42-6）
// ============================================================
var SSO_TTL_SEC = 60;
var SSO_CACHE_PREFIX = 'sso_tkt:';
var SSO_AUDS = { bulletin: 1, 'bulletin-admin': 1, store: 1, purchase: 1 };   // purchase：貨單核對（PurchaseSso.gs，2026-10-24）

/**
 * 換一張入場券。aud：
 *  - bulletin：同仁本人登入佈告欄。只發給 role staff＋DZY###；系統帳號回 no_emp，佈告欄照舊選名字。
 *  - bulletin-admin（2026-10-17）：管理系統「公告管理／新增公告」分頁用，換佈告欄的管理憑證。要有 platform.bulletin（權限設定，2026-10-26 起）或 admin（'*'）。
 */
function handleSsoTicket_(token, payload) {
  var aud = payload && typeof payload.aud === 'string' ? payload.aud : '';
  if (!SSO_AUDS.hasOwnProperty(aud)) return clkErr_('bad_aud', '不支援的系統');
  var res = authResolveSession_(token);
  if (!res.ok) return res;
  var emp = String(res.user.username || '').toUpperCase();
  var rec;
  if (aud === 'store') {
    // 門市營運系統（StoreOps.gs）：sub＝DZY 編號；沒有同仁編號的 admin＝'U:'+users.id；其他回 no_emp
    var storeSub = storeSubForUser_(res.user);
    if (!storeSub) return clkErr_('no_emp', '這個帳號沒有同仁編號');
    // use（選填，2026-12-24）：營運工具帶 'ops' → 要有 platform.storeops；考勤 'duty'、排班 'schedule' 與沒帶的（舊畫面）照舊發券——
    //   那種券換到的身分帶 ident.ops_units，不能用營運工具的人在營運系統一樣拿不到營運功能
    var use = payload.use === undefined ? '' : payload.use;
    if (use !== '' && STORE_TICKET_USES.indexOf(use) === -1) return clkErr_('bad_input', '用途格式錯誤');
    if (use === 'ops' && !hasPerm_(res.perms, 'platform.storeops')) return clkErr_('no_perm', STORE_MSG.NO_OPS);
    rec = { sub: storeSub, aud: aud };
  } else if (aud === 'purchase') {
    // 貨單核對（PurchaseSso.gs）：要有 platform.purchase（財務部門預設有、可個別例外加人；不鎖碼）；sub＝DZY 編號或 'U:'+users.id
    if (!hasPerm_(res.perms, 'platform.purchase')) return clkErr_('no_perm', '沒有貨單核對權限');
    var purSub = purchaseSubForUser_(res.user);
    if (!purSub) return clkErr_('no_emp', '這個帳號沒有同仁編號');
    rec = { sub: purSub, aud: aud };
  } else if (aud === 'bulletin') {
    if (res.user.role !== 'staff' || !STF_EMP_RE.test(emp)) return clkErr_('no_emp', '這個帳號沒有同仁編號');
    rec = { emp: emp, aud: aud };
  } else {
    if (!hasPerm_(res.perms, 'platform.bulletin')) return clkErr_('no_perm', '沒有公告管理權限');
    // 系統帳號沒有 DZY 編號：emp 留空，用帳號 id 與名字給佈告欄記操作紀錄
    rec = { emp: STF_EMP_RE.test(emp) ? emp : '', aud: aud, admin: true, uid: String(res.user.id || ''), name: String(res.user.name || '') };
  }
  // 兩個隨機 UUID 雜湊成 64 位十六進位（不依賴 getUuid 的字串格式）
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + ':' + Utilities.getUuid());
  var ticket = digest.map(function (b) { return ('0' + ((b + 256) % 256).toString(16)).slice(-2); }).join('');
  CacheService.getScriptCache().put(SSO_CACHE_PREFIX + ticket, JSON.stringify(rec), SSO_TTL_SEC);
  return { ok: true, data: { ticket: ticket, expires_in: SSO_TTL_SEC } };
}

/** 佈告欄伺服器兌換入場券（服務金鑰同 svcDirectory）。一張券只能兌換一次；過期、換過、aud 不符都回 ticket_invalid。
 *  bulletin → {emp_no}；bulletin-admin → {admin:true, emp_no（系統帳號為空字串）, uid, name}。 */
function handleSvcSsoRedeem_(payload) {
  var want = PropertiesService.getScriptProperties().getProperty(CLK_PROP_SVC_KEY);
  var got = payload && typeof payload.svc_key === 'string' ? payload.svc_key : '';
  if (!want || !got || !authSafeEqual_(got, want)) return clkErr_('unauthorized', CLK_MSG.UNAUTHORIZED);
  var ticket = payload && typeof payload.ticket === 'string' ? payload.ticket : '';
  var aud = payload && typeof payload.aud === 'string' ? payload.aud : '';
  if (!/^[0-9a-f]{64}$/.test(ticket)) return clkErr_('ticket_invalid', '入場券無效');
  // LockService 包住 get＋remove：兩個請求同時兌換同一張券，只有一個拿得到（比照 PurchaseSso.gs，審查 2026-10-28 #5）
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return clkErr_('busy', CLK_MSG.BUSY);
  var raw;
  try {
    var cache = CacheService.getScriptCache(), key = SSO_CACHE_PREFIX + ticket;
    raw = cache.get(key);
    cache.remove(key);
  } finally {
    lock.releaseLock();
  }
  var rec = null;
  try { rec = raw ? JSON.parse(raw) : null; } catch (e) { rec = null; }
  if (!rec || rec.aud !== aud) return clkErr_('ticket_invalid', '入場券無效或已過期');
  if (aud === 'bulletin') {
    if (!STF_EMP_RE.test(String(rec.emp || ''))) return clkErr_('ticket_invalid', '入場券無效或已過期');
    return { ok: true, data: { emp_no: rec.emp } };
  }
  if (rec.admin !== true) return clkErr_('ticket_invalid', '入場券無效或已過期');
  return { ok: true, data: { admin: true, emp_no: String(rec.emp || ''), uid: String(rec.uid || ''), name: String(rec.name || '') } };
}

/** Staff.gs stfClearClaim_ 的掛勾：有到職日（店長新增才會有）或已有 confirmed 打卡對照 → 退回認領時保留品牌、單位、部門、職稱 */
function clkKeepOrgOnClear_(v) {
  if (!clkSheetsReady_()) return false;
  var empNo = stfNormEmp_(v[STF_COL.emp_no]);
  var s = clkStaffByEmp_(empNo);
  if (s && s.hire) return true;
  return clkMapsOf_(clkMaps_(), empNo).some(function (m) { return m.state === 'confirmed'; });
}

/** Staff.gs staffSetActive(true) 的掛勾：有 last_day 的人回提示文字（走復職），否則 null */
function clkLeaveBlocksEnable_(empNo) {
  if (!clkSheetsReady_()) return null;
  var s = clkStaffByEmp_(empNo);
  if (s && s.last) return '這位同仁登記過離職日（' + s.last + '），請用「復職」恢復，才會一併清掉離職日並恢復打卡';
  return null;
}

/** Staff.gs staffSetActive(false) 的掛勾：舊的「停用」按鈕只停平台帳號，這裡同時對他每個生效對照發停用單（不必等隔日對帳） */
function clkAfterDisable_(empNo, byLabel) {
  try {
    if (!clkSheetsReady_()) return null;
    var emp = stfNormEmp_(empNo), d = new Date();
    var jobs = clkJobs_(), used = clkUsedIds_(jobs), made = [];
    clkOwnMapsOf_(clkMaps_(), jobs, emp).forEach(function (m) {
      if (m.roster_active === 'FALSE' || clkOpenJob_(jobs, 'deactivate', emp, m.store_code, m.emp_id)) return;
      var j = clkEnqueue_({ kind: 'deactivate', emp_no: emp, store_code: m.store_code, emp_id: m.emp_id,
        expect: { map: m.store_code + ':' + m.emp_id, emp_no: emp, state: m.state, staff: 'disabled', by: String(byLabel || 'staffSetActive') } }, d, used);
      jobs.push(j); made.push(j.job_id);
    });
    return made;
  } catch (e) {
    console.error('[clkAfterDisable_] ' + (e && e.message ? e.message : e));
    try { stfLog_(stfNormEmp_(empNo), 'disable_jobs_failed', 'system', '停用單開單失敗'); } catch (e2) { /* 每日對帳會補 */ }
    return null;
  }
}

// ============================================================
// 薪酬管理「差異清單＋一鍵帶入」（2026-10-28，Eason 選 B 方案：不自動建檔）
// ============================================================
// 薪酬頁（mala-clock-in/payroll.html，嵌在薪酬管理模組）選一家薪酬門市時，用這支拿「該店的同仁名單」跟薪資主檔比：
// 新人、該停用、姓名不一致。按「帶入／停用」才由薪酬頁自己用 payroll_master_set 寫入，這支只讀、不碰薪資。
// 判斷「這個人屬於哪家薪酬門市」一律看同仁名單的所屬單位（不看打卡名冊）：去別店支援、共用打卡機的人才不會被列成新人。

/** 共用總部打卡（hq）的單位，薪資分屬不同薪酬門市：單位 → 「依規則」的計薪單位，優先於 clock_stores.payroll_store。
 *  計薪單位跟所屬單位是兩件事（主管 2026-11-30 定案）：所屬單位＝組織歸屬，不因薪水算在哪而改；
 *  總部的人預設算墨竹亭總部（dzy-hq、mzt-hq → MZTHQ），小辛辣品牌辦公室算小辛辣總部（mala-hq → SSLHQ），
 *  少數人個別指定（見 PAY_EMP_STORE_SEED）。門市、央廚不在這張表，照 clock_stores.payroll_store（跟改版前一字不差）。
 *  yiwu-hq（一悟品牌辦公室）薪資先不建立（Eason 2026-10-28）：列在 PAY_UNIT_NONE＝不出現在任何一家的名單，
 *  ids 標 pay_none，薪酬頁顯示「一悟品牌辦公室尚未設薪資門市」。不要建薪酬門市、不要建主檔。 */
var PAY_UNIT_STORE = { 'dzy-hq': 'MZTHQ', 'mala-hq': 'SSLHQ', 'mzt-hq': 'MZTHQ' };
var PAY_UNIT_NONE = ['yiwu-hq'];
/** 個別指定的計薪單位只能選這三個總部薪酬門市（第二階段同仁名單「計薪單位」欄的值域；空白＝依規則） */
var PAY_STORE_CHOICES = ['HQ', 'MZTHQ', 'SSLHQ'];
/** 個別指定的種子表（主管 2026-11-30 定案：董事長、執行長、總經理與財務部兩位的薪水算鼎兆元總部）。
 *  第一階段先寫在這裡、部署即生效；第二階段同仁名單加「計薪單位」欄後，欄位有值以欄位為準，這張表只當沒填時的預設。
 *  只在所屬單位是總部三單位（PAY_UNIT_STORE 有的）時生效：調到門市或央廚就照門市算，不會被這張表留在總部。 */
var PAY_EMP_STORE_SEED = { DZY001: 'HQ', DZY002: 'HQ', DZY007: 'HQ', DZY009: 'HQ', DZY027: 'HQ' };

/** 打卡店的薪酬店代碼：clock_stores.payroll_store；空白時退回 CLK_DEFAULT_STORES 的預設（正式表 mztgf 曾是空白） */
function clkPayStoreOf_(st) {
  var v = stfStr_(st && st.payroll_store).toUpperCase();
  if (v) return v;
  var code = clkCode_(st && st.store_code);
  for (var i = 0; i < CLK_DEFAULT_STORES.length; i++) if (CLK_DEFAULT_STORES[i][0] === code) return stfStr_(CLK_DEFAULT_STORES[i][3]).toUpperCase();
  return '';
}

/** 單位 → 薪酬店代碼（純函式）：stores＝clkStores_()；對不到回 '' */
function payStoreOfUnit_(unit, stores) {
  var u = stfStr_(unit);
  if (!u || PAY_UNIT_NONE.indexOf(u) !== -1) return '';
  if (PAY_UNIT_STORE[u]) return PAY_UNIT_STORE[u];
  for (var i = 0; i < stores.length; i++) {
    if (stores[i].enabled && clkUnitsOf_(stores[i]).indexOf(u) !== -1) return clkPayStoreOf_(stores[i]);
  }
  return '';
}

/** 同仁的計薪單位（純函式；差異清單、跨店對照、之後的同仁名單畫面都只用這一支，不另寫第二套）：
 *  ① 所屬單位空白或在 PAY_UNIT_NONE → ''（同改版前）
 *  ② 所屬單位是總部三單位時：個別指定（override，第二階段的欄位值；只收 PAY_STORE_CHOICES，其他值當沒填）→ 種子表 → 依規則
 *  ③ 其他單位（門市、央廚）一律照 payStoreOfUnit_，override 與種子表都不看 */
function payStoreOfStaffCore_(empNo, unit, override, stores) {
  var u = stfStr_(unit);
  if (!u || PAY_UNIT_NONE.indexOf(u) !== -1) return '';
  if (Object.prototype.hasOwnProperty.call(PAY_UNIT_STORE, u)) {
    var o = stfStr_(override).toUpperCase();
    if (PAY_STORE_CHOICES.indexOf(o) !== -1) return o;
    var seed = PAY_EMP_STORE_SEED[stfNormEmp_(empNo)];
    if (seed && PAY_STORE_CHOICES.indexOf(seed) !== -1) return seed;
  }
  return payStoreOfUnit_(u, stores);
}
/** clkStaffAll_() 的一列 → 計薪單位（第一階段沒有個別指定欄，override 一律空白） */
function payStoreOfStaff_(s, stores) {
  return payStoreOfStaffCore_(s && s.emp, clkStaffUnit_(s), '', stores);
}

/** 薪酬店代碼 → 去哪家打卡店找打卡編號（純函式）：payroll_store 相同的店優先，否則找含有「對照到這家薪酬店的單位」的店 */
function payClockStoreOf_(pay, stores) {
  var p = stfStr_(pay).toUpperCase();
  if (!p) return null;
  for (var i = 0; i < stores.length; i++) if (stores[i].enabled && clkPayStoreOf_(stores[i]) === p) return stores[i];
  var units = Object.keys(PAY_UNIT_STORE).filter(function (u) { return PAY_UNIT_STORE[u] === p; });
  for (var j = 0; j < stores.length; j++) {
    if (!stores[j].enabled) continue;
    var us = clkUnitsOf_(stores[j]);
    if (units.some(function (u) { return us.indexOf(u) !== -1; })) return stores[j];
  }
  return null;
}

/** 同仁在職狀態：disabled＝已停用；最後上班日已過＝已離職；其他（含未認領、待審）都算在職 */
function payStaffState_(status, last, today) {
  if (status === 'disabled') return 'disabled';
  if (last && last < today) return 'left';
  return 'active';
}

/**
 * 組名單（純函式，測試直接呼叫）：
 *   staffAll＝clkStaffAll_() 形狀、maps＝clkMaps_()、stores＝clkStores_()、org＝stfReadOrg_()、today＝'yyyy-MM-dd'
 * 回 { store, clock_store, clock_store_name, staff:[…歸這家薪酬門市的人], ids:{打卡編號: …} }
 *   staff[i]：{ emp_no, name, state, last_day, hire_date, unit, unit_name, title, title_name, emp_id[, clock_elsewhere] }（emp_id＝該打卡店 confirmed 對照；沒有＝''；
 *     clock_elsewhere＝emp_id 空白、但別家打卡店有 confirmed 對照時的打卡店代碼陣列，其他情況沒有這個欄位）
 *   ids：該打卡店（不含 rejected）＋其他店的對照，薪資主檔的編號拿來查「這個人現在在哪、還在不在職」；同編號以該打卡店優先
 *   ids[eid]：{ emp_no, name, state, unit_name, pay_store, pay_none, store_code, here }（here＝在這家打卡店；pay_none＝單位在 PAY_UNIT_NONE）
 */
function payStaffRosterBuild_(pay, staffAll, maps, stores, org, today) {
  var p = stfStr_(pay).toUpperCase();
  var cs = payClockStoreOf_(p, stores);
  var csCode = cs ? cs.store_code : '';
  var byEmp = {};
  staffAll.forEach(function (s) { if (s.emp) byEmp[s.emp] = s; });
  function view(s) {
    var unit = clkStaffUnit_(s), u = org.unit[unit], tc = stfStr_(s.values[STF_COL.title]), t = org.title[tc];
    return { emp_no: s.emp, name: clkStaffName_(s), state: payStaffState_(clkStaffStatus_(s), s.last, today),
      last_day: s.last || '', hire_date: s.hire || '', unit: unit, unit_name: u ? u.name : unit, title: tc, title_name: t ? t.name : tc,
      pay_store: payStoreOfStaff_(s, stores) };
  }
  var staff = [];
  staffAll.forEach(function (s) {
    if (!s.emp) return;
    var v = view(s);
    if (v.pay_store !== p) return;
    var mine = maps.filter(function (m) { return m.emp_no === s.emp && m.store_code === csCode && m.state === 'confirmed'; });
    mine.sort(function (a, b) { return (a.role === 'home' ? 0 : 1) - (b.role === 'home' ? 0 : 1); });
    v.emp_id = mine.length ? mine[0].emp_id : '';
    // 本店沒有打卡編號、但在別家打卡店有 confirmed 對照（例：央廚打卡、總部發薪）→ 多帶 clock_elsewhere＝那些打卡店代碼（去重、排序）。
    // 別店帳號已停用（roster_active＝FALSE）＝當作沒有帳號，不算（照列提示）；空白（不知道）照算。
    // 薪資頁「同仁名單→主檔自動同步」看到就不列「還沒有本店打卡編號」。只有真的有時才加這個欄位（沒有＝跟改版前一字不差）；
    // 本店有編號、或這家薪酬門市沒有對到打卡店（csCode 空白）時都不加。
    if (!mine.length && csCode) {
      var elsewhere = [];
      maps.forEach(function (m) {
        if (m.emp_no === s.emp && m.state === 'confirmed' && m.roster_active !== 'FALSE' && m.emp_id && m.store_code && m.store_code !== csCode && elsewhere.indexOf(m.store_code) === -1) elsewhere.push(m.store_code);
      });
      if (elsewhere.length) v.clock_elsewhere = elsewhere.sort();
    }
    delete v.pay_store;
    staff.push(v);
  });
  staff.sort(function (a, b) { return a.emp_no < b.emp_no ? -1 : (a.emp_no > b.emp_no ? 1 : 0); });
  var ids = {};
  function put(m, here) {
    if (!m.emp_id || m.state === 'rejected') return;
    if (ids[m.emp_id] && (ids[m.emp_id].here || !here)) return;
    var s = byEmp[m.emp_no];
    var v = s ? view(s) : null;
    ids[m.emp_id] = { emp_no: m.emp_no, name: v ? v.name : '', state: v ? v.state : 'missing', unit_name: v ? v.unit_name : '',
      pay_store: v ? v.pay_store : '', pay_none: !!(v && PAY_UNIT_NONE.indexOf(v.unit) !== -1), store_code: m.store_code, here: here };
  }
  maps.forEach(function (m) { if (m.store_code === csCode) put(m, true); });
  maps.forEach(function (m) { if (m.store_code !== csCode) put(m, false); });
  return { store: p, clock_store: csCode, clock_store_name: cs ? stfStr_(cs.store_name) : '', staff: staff, ids: ids };
}

/**
 * 讀取 action payrollStaffRoster {store}（薪酬店代碼，如 SSLGF）：要 payroll.write（薪酬管理同一個權限）。
 * 只回姓名、在職狀態、單位、職稱、到職／最後上班日、打卡編號（不回手機、生日、地址）。
 */
/** 負責門市裁 ids（純函式；payroll-scope final review C1、fix2-2）：ids 是全集團打卡對照，非 admin 不可看到別店同仁的姓名／員編。
 *  只有 pay_store 在負責門市 L 內才保留完整；其餘（包含在本打卡店打卡、支援或共用打卡表的別店同仁）只回 {state, pay_store, pay_none}
 *  （payroll.html staffDiff 對這些編號只用這三欄判斷「該停用／待確認」，unit_name／name 可缺；可能看到別店代碼，不會看到人）。 */
function payScopeIds_(ids, L) {
  var out = {};
  Object.keys(ids || {}).forEach(function (k) {
    var x = ids[k];
    if (x.pay_store && L.indexOf(x.pay_store) !== -1) {
      var y = {};
      Object.keys(x).forEach(function (f) { y[f] = x[f]; });
      out[k] = y;
    } else {
      out[k] = { state: x.state, pay_store: x.pay_store, pay_none: x.pay_none };
    }
  });
  return out;
}

/** payload.emp_ids 是陣列 → ids 只留這些編號＋本店名單（staff）的打卡編號（帶入新人後重算不會變「對不到」）；
 *  不是陣列＝沒帶，照舊全回。admin 也套用（只是少傳，不是權限）。fix2-2 */
function payPickIds_(ids, empIds, staff) {
  if (!Array.isArray(empIds)) return ids;
  var want = {};
  empIds.forEach(function (v) { var k = stfStr_(v); if (k) want[k] = true; });
  (staff || []).forEach(function (p) { if (p.emp_id) want[p.emp_id] = true; });
  var out = {};
  Object.keys(ids || {}).forEach(function (k) { if (want[k]) out[k] = ids[k]; });
  return out;
}

function handlePayrollStaffRoster_(token, payload) {
  var me = handleMe_(token);
  if (!me.ok) return me;
  if (!hasPerm_(me.data.perms, 'payroll.write')) return { ok: false, code: 'FORBIDDEN', error: '沒有權限' };
  var pay = stfStr_(payload && payload.store).toUpperCase();
  if (!/^[A-Z0-9]{2,12}$/.test(pay)) return clkErr_('bad_input', '門市代碼不正確');
  // 負責門市（docs/payroll-scope/spec.md §2）：非 admin（perms 沒有 *）只能讀 payroll.store@ 清單內的門市，與代轉的 scope 同一套規則
  if (!permPayrollAll_(me.data.perms) && permPayrollStoresOf_(me.data.perms).indexOf(pay) === -1) {
    return { ok: false, code: 'FORBIDDEN', error: 'scope_forbidden' };
  }
  if (!clkSheetsReady_()) return clkErr_('not_ready', '同仁名單還沒和打卡系統對照');
  var data = payStaffRosterBuild_(pay, clkStaffAll_(), clkMaps_(), clkStores_(), stfReadOrg_(), clkTodayOf_(new Date()));
  data.ids = payPickIds_(data.ids, payload && payload.emp_ids, data.staff);
  if (!permPayrollAll_(me.data.perms)) {
    var scopeL = permPayrollStoresOf_(me.data.perms);
    data.ids = payScopeIds_(data.ids, scopeL);
    // 沒帶 emp_ids（不是陣列）→ 別店編號整筆不回，連 state／pay_store／pay_none 都不給，免得列舉全集團打卡編號與薪資門市（fix3）
    if (!Array.isArray(payload && payload.emp_ids)) {
      Object.keys(data.ids).forEach(function (k) {
        if (!data.ids[k].pay_store || scopeL.indexOf(data.ids[k].pay_store) === -1) delete data.ids[k];
      });
    }
  }
  data.unit_none = PAY_UNIT_NONE.slice();
  return { ok: true, data: data };
}

// ============================================================
// 薪酬計算「跨店支援時數自動帶入」：同仁 ↔ 各店打卡帳號對照（2026-11-05；mala-clock-in docs/support-auto/spec.md §2、§7-7～9）
// ============================================================
// 薪酬頁（嵌入模式）經 bridge 的 payroll_dzy_xmap 改道到這支，拿到後由薪資後端 payroll_xmap_set 存快照。
// 只回 emp_no／pay_store／acct_store／emp_id／state／not_support 六欄，不回姓名、手機、生日。

/**
 * 組對照（純函式，測試直接呼叫）：
 *   staffAll＝clkStaffAll_()、maps＝clkMaps_()、stores＝clkStores_()、org＝stfReadOrg_()（目前未用，簽名比照 payStaffRosterBuild_）、
 *   today＝'yyyy-MM-dd'、scopeList＝null（admin，全部）或薪酬店代碼陣列（pay_store 或 acct_store 在清單內就回：
 *   負責打卡店的人要看得到「別店同仁在本店有打卡帳號」，才能提醒「在本店有打卡、沒有主檔」；仍只回六欄、不含姓名）
 * 回 rows：[{ emp_no, pay_store, acct_store, emp_id, state, not_support }]
 *   - state 只收 confirmed／suggested；pay_store＝同仁的計薪單位（payStoreOfStaff_：個別指定／種子表／依所屬單位）；
 *     acct_store＝對照 store_code 在 clock_stores 的薪酬代碼（clkPayStoreOf_）；任一為空 → 不出
 *   - not_support＝個人例外 STORE_NOT_SUPPORT_EX 指定的打卡店
 *   - 最後上班日早於本月 1 號的離職同仁不出（本月才離職的照出，當月還要算薪）
 */
function payXmapBuild_(staffAll, maps, stores, org, today, scopeList) {
  // 離職同仁保留到離職月份的下個月底：上個月薪資通常次月初才算，對照不在就會漏帶他上個月的支援時數（薪資審查 GPT #4）
  var monthStart = (function () {
    var y = parseInt(stfStr_(today).slice(0, 4), 10), mo = parseInt(stfStr_(today).slice(5, 7), 10) - 1;
    if (mo < 1) { mo = 12; y--; }
    return y + '-' + ('0' + mo).slice(-2) + '-01';
  })();
  var byEmp = {};
  (staffAll || []).forEach(function (s) { if (s.emp) byEmp[s.emp] = s; });
  var storeBy = {};
  (stores || []).forEach(function (st) { if (st.store_code && !storeBy[st.store_code]) storeBy[st.store_code] = st; });
  var exMap = (typeof STORE_NOT_SUPPORT_EX !== 'undefined' && STORE_NOT_SUPPORT_EX) || {};
  var payCache = {};
  function payOf(s) {
    if (!Object.prototype.hasOwnProperty.call(payCache, s.emp)) payCache[s.emp] = payStoreOfStaff_(s, stores);
    return payCache[s.emp];
  }
  var rows = [];
  (maps || []).forEach(function (m) {
    if (m.state !== 'confirmed' && m.state !== 'suggested') return;
    if (!m.emp_id) return;
    var s = byEmp[m.emp_no];
    if (!s) return;
    if (payStaffState_(clkStaffStatus_(s), s.last, today) === 'left' && s.last && s.last < monthStart) return;
    var pay = payOf(s);
    var st = storeBy[m.store_code];
    var acct = st ? clkPayStoreOf_(st) : '';
    if (!pay || !acct) return;
    if (Array.isArray(scopeList) && scopeList.indexOf(pay) === -1 && scopeList.indexOf(acct) === -1) return;
    rows.push({ emp_no: m.emp_no, pay_store: pay, acct_store: acct, emp_id: m.emp_id, state: m.state,
      not_support: (exMap[m.emp_no] || []).indexOf(m.store_code) !== -1 });
  });
  rows.sort(function (a, b) {
    var ka = a.emp_no + '|' + a.acct_store + '|' + a.emp_id, kb = b.emp_no + '|' + b.acct_store + '|' + b.emp_id;
    if (ka === kb) return 0;
    return ka < kb ? -1 : 1;
  });
  return rows;
}

/**
 * 讀取 action payrollXmap {}（payload 其他欄位一律忽略）：要 payroll.write；
 * admin（perms 有 *）回全部，否則只回 pay_store 或 acct_store 在 payroll.store@ 負責門市清單內的列。
 * 回 { ok:true, data:{ rows:[…], generated_at:'<ISO>', directors?:[…] } }（directors 見下方 payDirBuild_；不給的人回應跟改版前相同）
 */
function handlePayrollXmap_(token, payload) {
  var me = handleMe_(token);
  if (!me.ok) return me;
  if (!hasPerm_(me.data.perms, 'payroll.write')) return { ok: false, code: 'FORBIDDEN', error: '沒有權限' };
  var scopeList = permPayrollAll_(me.data.perms) ? null : permPayrollStoresOf_(me.data.perms);
  if (!clkSheetsReady_()) return clkErr_('not_ready', '同仁名單還沒和打卡系統對照');
  var now = new Date();
  var staffAll = clkStaffAll_();
  var rows = payXmapBuild_(staffAll, clkMaps_(), clkStores_(), stfReadOrg_(), clkTodayOf_(now), scopeList);
  var data = { rows: rows, generated_at: now.toISOString() };
  var dirs = payDirBuild_(staffAll, scopeList);   // 總監名單（2026-12-01 總監排班第一包）：負責範圍不含總部計薪單位＝不給
  if (dirs) data.directors = dirs;
  return { ok: true, data: data };
}

// ============================================================
// 總監名單（2026-12-01 總監排班第一包；對應 mala-clock-in Payroll.gs payDirSave_／payDirMatch_）
// ============================================================
// 薪資頁對總監以上（廚藝總監除外）顯示「免打卡」、不列「有排班沒來」（只顯示，不改金額）。名單跟打卡對照同一條路送過去
// （payroll_dzy_xmap → 薪資頁 → payroll_xmap_set 的 directors），薪資端用「姓名＋三個總部計薪單位」對主檔認人。
// 名單＝總部三個單位在職、職稱是總監層級：同營運系統 att-digest.js 的 HQ_DIRECTOR_TITLES／HQ_ROSTER_UNITS，但不含廚藝總監 rdd（主管 2026-12-01「廚藝總監不用」）。
// 這裡要回姓名（薪資端只有姓名能對主檔）：只回四欄 emp_no／name／title／unit，而且只給「全部門市」或負責門市含總部計薪單位的人。
var PAY_DIR_UNITS = ['dzy-hq', 'mala-hq', 'mzt-hq'];
var PAY_DIR_TITLES = ['hm', 'odir', 'bd', 'ceo', 'gm', 'chair'];
var PAY_DIR_PAY_STORES = ['HQ', 'MZTHQ', 'SSLHQ'];

/**
 * 組總監名單（純函式，測試直接呼叫）：staffAll＝clkStaffAll_()、scopeList＝null（全部）或薪酬店代碼陣列。
 * scopeList 是陣列、而且不含 HQ／MZTHQ／SSLHQ 任一個 → 回 null（不給名單）。否則回 [{emp_no,name,title,unit}]（依工號排序，可能是空陣列）。
 */
function payDirBuild_(staffAll, scopeList) {
  if (Array.isArray(scopeList) && !scopeList.some(function (c) { return PAY_DIR_PAY_STORES.indexOf(c) !== -1; })) return null;
  var out = [];
  (staffAll || []).forEach(function (s) {
    var v = s && s.values;
    if (!v || !s.emp) return;
    if (stfStr_(v[STF_COL.status]) !== 'active') return;
    var unit = stfStr_(v[STF_COL.unit]), title = stfStr_(v[STF_COL.title]), name = stfStr_(v[STF_COL.name]);
    if (PAY_DIR_UNITS.indexOf(unit) === -1 || PAY_DIR_TITLES.indexOf(title) === -1 || !name) return;
    out.push({ emp_no: s.emp, name: name, title: title, unit: unit });
  });
  out.sort(function (a, b) { return a.emp_no < b.emp_no ? -1 : 1; });
  return out;
}
