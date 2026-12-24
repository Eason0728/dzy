/**
 * 個人帳號第二期：依單位＋職稱給權限（docs/permissions/spec.md v1.1，衝突以第 13 節為準）。
 * P1 後端計算：常數、四張表建表、permCompute_（純函式）、規則／例外驗證、讀表 helper。
 * 不接線（Auth.gs／Code.gs 是 P2）。所有代碼比對先 String()：Mac mini 的假試算表會把像數字的字串變數字。
 */

// ============================================================
// 1. 常數
// ============================================================

// 可給的權限碼白名單（順序即畫面順序）
var PERM_GRANTABLE = ['audit.read.own', 'audit.read.brand', 'audit.read', 'audit.write', 'dorm.read', 'dorm.write', 'platform.staff', 'platform.users', 'platform.permmap',
  'store.void', 'att.extra', 'att.void',   // 2026-11-13 att.void 考勤作廢（只能作廢已核准申請，docs/att-void-hr）；2026-10-18 營運系統：收支作廢、額外考勤核定（人資主管也能設這兩碼的個別例外，PermActions.gs）
  'payroll.write',              // 2026-10-19 薪酬系統（全集團薪資讀寫，一個開關＝全部功能；鎖碼，Eason：只有他親自開給的人能進）
  'cashbook.write',             // 2026-10-24 收支管理（會計跨店查帳、作廢、月結鎖定、改科目）；2026-10-25 曾改鎖碼（審查 B-01），2026-10-27 Eason 改回不鎖碼：「將四項改成人資都能開」
  'platform.bulletin',         // 2026-10-26 公告管理（電子佈告欄的公告管理／新增公告；原本同仁名單逐人勾 BULLETIN_ADMINS，Eason：搬進權限設定、不鎖碼、人資可設）
  'platform.purchase',           // 2026-10-24 貨單核對（財務部門；不鎖碼，Eason：財務部門自動有、他可再用個別例外加人；docs/purchase-fin）
  'pnl.read', 'pnl.write', 'pnl.admin',   // 2026-10-24 損益試算：看／填（財務部門預設）／管（定稿與設定，鎖碼）
  'transfer.write',            // 2026-10-24 調撥管理（財務部門看調撥總覽（原月報＋卡關總覽，2026-12-22 合併成第一個分頁「總覽」）、品項記憶、類別設定（2026-11-17）；不鎖碼，Eason Q1 B：人資可在權限設定打開）
  'platform.eval-manage', 'platform.eval-brand', 'platform.eval-all', 'platform.eval-admin',
  'platform.insp-do', 'platform.insp-own', 'platform.insp-brand', 'platform.insp-all', 'platform.insp-bank',
  'platform.insp-void',
  'platform.remit',   // 2026-11-18 匯款清單（財務部門；不鎖碼，預設規則 hq/fin/*；docs/remit/progress.md）。插在 aihelp 前：aihelp 固定最後一碼
  'platform.mktplan-view', 'platform.mktplan-edit',   // 2026-12-22 行銷部門年度計畫：查看／編輯（編輯隱含可看；不鎖碼；預設規則 hq/marketing/* 在 MktPlan.gs MKT_PERM_DEFAULT_RULES，mktplanSetup 補進 perm_map）。插在 aihelp 前
  'platform.aihelp'];   // 2026-11-02 AI 小幫手管理（docs/ai-helper §8、§12.5；鎖碼：只有 admin 能給）；上一碼 platform.insp-void 的註解：2026-10-30 作廢巡檢獨立權限碼（Eason 照推薦；預設只給營運部，不鎖碼；正式環境 admin 要再按一次「初始化營運巡檢」補規則）   // 2026-10-27 營運巡檢（docs/inspection/spec.md；預設規則在 Inspect.gs INSP_PERM_DEFAULT_RULES，inspSetup 補進 perm_map；不鎖碼）   // 2026-10-26 績效評核（docs/eval/spec.md §2.2；預設規則在 Eval.gs EV_PERM_DEFAULT_RULES，evSetup 補進 perm_map）
// 鎖碼：只有 role admin 能在對照表新增／刪除含這些碼的規則，也只有 admin 能改變某人有無這些碼（2026-10-17 擴大到四碼）
// 角色（roles 分頁）含 * 或與 PERM_LOCKED 有交集＝高權限角色，只有 admin 能指派（Users.gs usrRoleIsSuper_，同一份清單）
var PERM_LOCKED = ['platform.users', 'platform.permmap', 'audit.write', 'platform.staff', 'payroll.write', 'pnl.admin', 'platform.aihelp'];   // 2026-11-02 加 AI 小幫手管理；2026-10-19 加薪酬系統；2026-10-25 加收支管理、2026-10-27 Eason 改回不鎖（人資可開，與貨單／調撥／損益同一套）
// 2026-10-26 指定門市只看考勤（docs/att-support/spec.md §2，Eason 7A）：帶單位的功能碼 att.view@<單位代碼>，例 att.view@mala-gf。
//   不在 PERM_GRANTABLE：對照表規則一律不收（permValidateRule_／permCompute_ 規則迴圈都只認 PERM_GRANTABLE），只能用個別例外給、只能「多給」；
//   只有 admin 能設（不在 StoreOps.gs STORE_HR_GRANTABLE）；單位要存在、啟用、store 階梯（含央廚 ck）。效果在 StoreOps.gs（ident att.view_people、platform.att）。
//   admin 專屬：人資調動同仁時若會改變某人有無這種碼，也比照鎖碼擋下（permStaffChangeCheck_／permNewRowBlock_）。
var PERM_ATT_VIEW_PREFIX = 'att.view@';
var PERM_ATT_VIEW_RE = /^att\.view@([A-Za-z0-9_-]{1,40})$/;
// 2026-10-29 兼任店長（docs/att-hr-acting/spec.md，Eason 1A 2A 3B）：帶單位的功能碼 store.sm@<單位代碼>，例 store.sm@mzt-lzl。
//   跟 att.view@ 一樣只走個別例外、只能「多給」、不進 permCompute_ 的 perms；admin 與人資主管都能設（PermActions.gs permAcExAuth_）。
//   單位要存在、啟用、store 階梯、不是央廚 ck（央廚是廠長制）。效果全部即時計算：permActingUnitsOf_ → 考勤（StoreOps.gs）、
//   認領審核／人事異動直屬主管／績效評核（Staff.gs stfReviewScope_）、請購請款第一關（ApprovalRoute.gs）、稽核看店（permSessionCompute_）。
//   2026-10-30 Eason 選 A：可設在本人主要單位（代理店長）；兼任店長可核自己在兼任店的工時（申請照舊不能核自己）。
var PERM_ACTING_PREFIX = 'store.sm@';
var PERM_ACTING_RE = /^store\.sm@([A-Za-z0-9_-]{1,40})$/;
// 2026-10-30 指定同仁可新增同仁（docs/staff-add-ex/requirements.md，Eason 1A 2B 3A 4A）：staff.add@<單位代碼>，例 staff.add@mala-gf。
//   跟 store.sm@ 一樣只走個別例外、只能「多給」、不進 permCompute_ 的 perms；admin 與人資主管都能設（PermActions.gs permAcExAuth_）。
//   單位要存在、啟用、store 階梯（含央廚 ck），而且要＝被設的人目前的主要單位；調店後自動失效（permStaffAddUnitOf_ 只認主要單位）。
//   效果：StaffClock.gs clkActor_ 把他當成該店的單位主管（新增、離職登記、打卡連結、打卡對照、本店打卡提醒；職級照本人職稱）。
var PERM_STAFF_ADD_PREFIX = 'staff.add@';
var PERM_STAFF_ADD_RE = /^staff\.add@([A-Za-z0-9_-]{1,40})$/;
// 2026-11-15 排班管理（指定門市）（docs/sched-admin-ex，Eason 開工 1A 2A 3A 4A）：sched.admin@<門市單位>，例 sched.admin@mzt-gf。
//   跟 store.sm@ 一樣只走個別例外、只能「多給」、不進 permCompute_ 的 perms；admin 與人資主管都能設（PermActions.gs permAcExAuth_）。
//   單位要存在、啟用、store 階梯、不是央廚（同 permActingUnitOk_）；可以是任何一家門市（不限本人主要單位，督導也能用）。
//   效果只有排班：StoreOps.gs 把這些門市併進 ident.sched_units（營運系統 schedUnit＝排班跟店長一樣，不算 isManager），排班選單 storeSchedGate_ 放行。
var PERM_SCHED_ADMIN_PREFIX = 'sched.admin@';
var PERM_SCHED_ADMIN_RE = /^sched\.admin@([A-Za-z0-9_-]{1,40})$/;
// 2026-10-29 薪酬負責門市（docs/payroll-scope/spec.md §1）：payroll.store@<薪資店代碼>，例 payroll.store@CF。同 att.view@ 的做法：
//   不在 PERM_GRANTABLE、規則一律不收、只走個別例外、只認 add；只有 admin 能設（permAcExAuth_：人資主管只能動 STORE_HR_GRANTABLE，不含它）。
//   平台不驗證代碼是否存在於薪資門市表（平台讀不到）；代轉時 proxyWithOperator_ 把這些代碼整理成 scope 交給薪資後端裁切。
var PERM_PAYROLL_STORE_PREFIX = 'payroll.store@';
var PERM_PAYROLL_STORE_RE = /^payroll\.store@([A-Z0-9]{2,12})$/;
// 2026-11-17 財務部身分＝薪酬全部門市（permCompute_ 衍生 payroll.write＋payroll.admin；permPayrollAll_ 是唯一判斷「不限門市」的地方）
var PERM_PAYROLL_FIN_DEPT = 'fin';
// 2026-12-25 主管指示：薪酬全部門市＋集團總覽的部門名單（總部階梯；主要部門或兼任部門都算）。值＝該部門哪些職稱算（'*'＝不分職稱）。
//   fin：2026-11-17 起不分職稱（照舊）。hr、mgmt：「人資同仁跟總監跟管理部要人資六個功能全開」＝部門全部職稱，
//   含主要部門填管理部的董事長／執行長／總經理（chair／ceo／gm）。
//   要調人進出這三個部門會牽動鎖碼 payroll.write：非 admin 的調動由 permStaffChangeCheck_／permNewRowBlock_ 照鎖碼規則擋（要系統管理者處理）。
var PERM_PAYROLL_ALL_DEPTS = { fin: '*', hr: '*', mgmt: '*' };
// 2026-12-25 主管指示（C1ALT）：稽核填寫範圍收成本品牌／負責區域的職稱（階梯:職稱）。只有主要身分是這三種的人會被收；
//   其他任何人（店長、廠長、廚藝總監…另外被給了 audit.write）照改動前的行為＝全部。判斷見 permAuditWriteScoped_。
var PERM_AUDIT_SCOPED_TITLES = ['store:am', 'office:osv', 'office:odir'];
// 2026-12-25 主管指示（調撥管理只給墨竹亭、小辛辣兩個品牌的總監）：規則可以限定品牌。
//   寫法：perm_map 的「部門」欄填 brand:<品牌代碼>（例 brand:mzt），只准門市（store）、品牌辦公室（office）兩種階梯；部門欄空白＝不分品牌（照舊）。
//   不另加欄位：舊版程式只讀前 8 欄，新欄位會被忽略而把限定品牌的規則當成不分品牌（放寬）；寫在部門欄時舊版拿它去比部門代碼、永遠比不到＝這條規則不生效（只會收窄）。
//   品牌＝本人「主要單位」的品牌歸屬（org 單位列的 parent），兼任身分（一律是總部）不適用；品牌要存在、啟用、底下有啟用中的品牌辦公室（permRuleBrandOk_）。
var PERM_RULE_BRAND_PREFIX = 'brand:';
var PERM_RULE_BRAND_RE = /^brand:([A-Za-z0-9_-]{1,40})$/;
var PERM_RULE_BRAND_LADDERS = ['store', 'office'];

var PERM_SHEET_MAP = 'perm_map';
var PERM_SHEET_EX = 'perm_ex';
var PERM_SHEET_STORE = 'perm_store_map';
var PERM_SHEET_AUDIT = 'perm_audit';

var PERM_MAP_HEADERS = ['rule_id', 'ladder', 'dept', 'title', 'perm', 'active', 'updated_at', 'updated_by'];
var PERM_EX_HEADERS = ['ex_id', 'emp_no', 'perm', 'mode', 'until', 'note', 'active', 'created_at', 'created_by', 'revoked_at', 'revoked_by'];
var PERM_STORE_HEADERS = ['unit', 'audit_store', 'updated_at', 'updated_by'];
var PERM_AUDIT_HEADERS = ['at', 'by', 'emp_no', 'added', 'removed', 'cause', 'seen'];

var PERM_LADDERS = ['store', 'office', 'hq'];

// 預設規則（spec §3.1）：[ladder, dept, title, perm]；寫入時依序編 R001…（共 27 條）
var PERM_DEFAULT_RULES = (function () {
  var out = [];
  var add = function (ladder, dept, title, perms) {
    perms.forEach(function (p) { out.push([ladder, dept, title, p]); });
  };
  add('store', '', 'sm', ['audit.read.own']);
  ['oam', 'osv', 'odir'].forEach(function (t) { add('office', '', t, ['audit.read.brand']); });
  add('hq', 'ops', '*', ['audit.read']);
  add('hq', 'mgmt', '*', ['audit.read', 'audit.write']);
  add('hq', 'fin', '*', ['audit.read', 'audit.write']);
  ['ceo', 'gm', 'chair'].forEach(function (t) { add('hq', '', t, ['audit.read', 'dorm.read']); });
  add('hq', 'hr', '*', ['platform.staff', 'dorm.read', 'dorm.write']);
  add('hq', 'hr', 'hm', ['platform.permmap']);
  add('store', '', 'sm', ['store.void']);   // 2026-10-18：店長預設可作廢收支（第 20 條；已初始化的環境不會自動補，見 StoreOps.gs storeopsPermSeed_）
  // 2026-10-20（docs/org/spec.md 第 15 節；第 21–26 條，接在後面不改既有編號）：區經理 am、中央工廠廠長 fm／廚藝總監 rdd 與店長同一套預設。
  // 正式環境 perm_map 早已初始化，由 orgUpgrade202610 複製「店長的現行規則」（Eason 可能改過店長）；oam 已停用、它的規則保留不影響。
  ['am', 'fm', 'rdd'].forEach(function (t) { add('store', '', t, ['audit.read.own', 'store.void']); });
  add('hq', 'fin', '*', ['cashbook.write']);   // 2026-10-24 收支管理（第 27 條；正式環境 perm_map 已初始化不會自動補，由 Eason 在權限設定打開）
  // 2026-10-26 公告管理（第 28–33 條）：總監級以上預設打開（Eason）。總監 hm 不分部門一條；正式環境同樣由 Eason 在權限設定打開。
  add('hq', '', 'hm', ['platform.bulletin']);
  add('office', '', 'odir', ['platform.bulletin']);
  add('store', '', 'rdd', ['platform.bulletin']);
  ['ceo', 'gm', 'chair'].forEach(function (t) { add('hq', '', t, ['platform.bulletin']); });
  // 2026-10-24（docs/purchase-fin，第 34 條）：財務部門預設可進貨單核對。正式環境 perm_map 早已初始化，由 Eason 在「權限設定 → 財務部門」打開同一個開關
  add('hq', 'fin', '*', ['platform.purchase']);
  // 2026-10-24（docs/pnl-fin）：財務部門預設損益試算「填」級；正式環境由 Eason 在權限設定打開
  add('hq', 'fin', '*', ['pnl.write']);
  add('hq', 'fin', '*', ['transfer.write']);
  add('hq', 'fin', '*', ['platform.remit']);   // 2026-11-18 匯款清單（第 37 條；正式環境 perm_map 已初始化，要在權限設定手動打開）   // 2026-10-24 調撥管理（第 36 條；正式環境 perm_map 已初始化不會自動補，由 Eason 在權限設定打開）
  return out;
})();

// 預設店別對照（spec §3.3）：[組織單位, 稽核店別]
var PERM_DEFAULT_STORES = [['mala-gf', 'sxl-gf'], ['ck', 'ck'], ['mzt-gf', 'mzt-gf'], ['mzt-js', 'mzt-js'], ['mzt-lzl', 'mzt-lzl']];

// ============================================================
// 2. 小工具
// ============================================================

function permStr_(v) { return (v === undefined || v === null) ? '' : String(v).trim(); }

function permPad2_(n) { return (n < 10 ? '0' : '') + n; }

function permIsDate_(v) {
  return !!v && typeof v === 'object' && typeof v.getTime === 'function';
}

/** 台北現在時間文字 YYYY-MM-DD HH:mm:ss（不依賴其他 .gs） */
function permNowText_() {
  var t = new Date(Date.now() + 8 * 3600 * 1000);
  return t.getUTCFullYear() + '-' + permPad2_(t.getUTCMonth() + 1) + '-' + permPad2_(t.getUTCDate()) + ' ' +
    permPad2_(t.getUTCHours()) + ':' + permPad2_(t.getUTCMinutes()) + ':' + permPad2_(t.getUTCSeconds());
}

/** 台北今天 YYYY-MM-DD（給呼叫端用；permCompute_ 本身不取時間） */
function permTodayTaipei_() { return permNowText_().slice(0, 10); }

/**
 * Sheet 的 Date 物件或字串 → 台北 YYYY-MM-DD；無效回 ''。
 * 字串接受 YYYY-MM-DD、YYYY/M/D（後面帶時間會忽略）；日期必須真實存在。
 */
function permNormDate_(v) {
  if (v === undefined || v === null) return '';
  if (permIsDate_(v)) {
    if (isNaN(v.getTime())) return '';
    if (typeof Utilities !== 'undefined' && Utilities && typeof Utilities.formatDate === 'function') {
      return Utilities.formatDate(v, 'Asia/Taipei', 'yyyy-MM-dd');
    }
    var t = new Date(v.getTime() + 8 * 3600 * 1000);
    return t.getUTCFullYear() + '-' + permPad2_(t.getUTCMonth() + 1) + '-' + permPad2_(t.getUTCDate());
  }
  if (typeof v !== 'string') return '';
  var m = /^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})(?:[ T].*)?$/.exec(v.trim());
  if (!m) return '';
  var y = +m[1], mo = +m[2], d = +m[3];
  var dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return '';
  return y + '-' + permPad2_(mo) + '-' + permPad2_(d);
}

function permIdx_(perm) { return PERM_GRANTABLE.indexOf(perm); }
function permIsGrantable_(perm) { return permIdx_(permStr_(perm)) !== -1; }
/** att.view@<單位> → 單位代碼；不是這種碼（或格式不對）→ '' */
function permAttViewUnit_(perm) {
  var m = PERM_ATT_VIEW_RE.exec(permStr_(perm));
  return m ? m[1] : '';
}
/** 只看考勤的單位合不合法：org＝permOrgIndex_ 形狀（units:{code:{ladder,parent,active}}）；存在、啟用、ladder store（含 ck）或 hq（鼎兆元總部）。
 *  2026-11-03 Eason：總部也能設（會計月底看總部的申請單彙整）；總部打卡店是多單位共用，給 dzy-hq＝看在總部打卡的全部帳號。品牌辦公室（office）不開 */
function permAttViewUnitOk_(unit, org) {
  var u = unit && org && org.units ? org.units[unit] : null;
  var ladder = u ? permStr_(u.ladder) : '';
  return !!(u && u.active !== false && (ladder === 'store' || ladder === 'hq'));
}
/** store.sm@<單位> → 單位代碼；不是這種碼 → '' */
function permActingUnit_(perm) {
  var m = PERM_ACTING_RE.exec(permStr_(perm));
  return m ? m[1] : '';
}
/** 兼任店長的單位合不合法：org＝permOrgIndex_ 形狀；存在、啟用、ladder store、不是央廚（代碼 ck 或品牌 ck） */
function permActingUnitOk_(unit, org) {
  var u = unit && org && org.units ? org.units[unit] : null;
  return !!(u && u.active !== false && permStr_(u.ladder) === 'store' && unit !== 'ck' && permStr_(u.parent) !== 'ck');
}
var PERM_ACTING_CACHE_ = null;
var PERM_ACTING_TTL_MS = 3000;   // 不經 dispatch_ 的全域函式（mini 排程）也不會一直拿舊值
/** 每個請求開頭清（Code.gs dispatch_）；測試改了 perm_ex 也要清 */
function permActingReset_() { PERM_ACTING_CACHE_ = null; PERM_STAFF_ADD_CACHE_ = null; PERM_SCHED_ADMIN_CACHE_ = null; }
/**
 * 兼任店長對照（同一個請求內快取）：{同仁編號: [單位…]}（排序去重）。
 * 只採 perm_ex 中 active、mode add、碼合法、單位合法（permActingUnitOk_）、沒過期（到期日當天仍有效；壞日期＝不給）的列，
 * 再過「有效兼任」：兼任者在職、主要身分有效（permStaffIdentityOk_）、兼任店在試點（STORE_SSO_UNITS）。
 * 2026-10-30 Eason 選 A：兼任店可以是本人主要單位（例：值班主管兼任自己那家店的店長＝代理店長）；本人已是該店店長／廠長時新增就擋（PermActions.gs）。
 * 所有消費端（考勤、認領、請購、績效、稽核）都只吃這份（2026-10-29 Codex 審查 1、5：不要各自過濾）。
 * 不看 PERMS_ON（同 att.view@ 的讀法）。表沒建或讀失敗＝{}。
 */
function permActingMap_() {
  if (PERM_ACTING_CACHE_ && Date.now() - PERM_ACTING_CACHE_.at < PERM_ACTING_TTL_MS) return PERM_ACTING_CACHE_.map;
  var out = {};
  try {
    var ss = SpreadsheetApp.getActive();
    var t = permReadTable_(ss, PERM_SHEET_EX, PERM_EX_HEADERS);
    if (!t.missing && !t.mismatch && t.rows.length) {
      var org = permOrgIndex_();
      var today = permTodayTaipei_();
      t.rows.forEach(function (r) {
        var unit = permActingUnit_(r[2]);
        if (!unit || !permIsActive_(r[6]) || permStr_(r[3]).toLowerCase() !== 'add') return;
        if (!permActingUnitOk_(unit, org)) return;
        if (permStr_(r[4]) !== '') { var u = permNormDate_(r[4]); if (!u || u < today) return; }
        var emp = permStr_(r[1]).toUpperCase();
        if (!emp) return;
        (out[emp] = out[emp] || []).push(unit);
      });
      var pilot = typeof storePilotUnits_ === 'function' ? storePilotUnits_() : [];
      Object.keys(out).forEach(function (k) {
        var hit = typeof stfFindByEmp_ === 'function' ? stfFindByEmp_(k) : null;
        var v = hit ? hit.values : null;
        if (!v || permStr_(v[STF_COL.status]) !== 'active' || !permStaffIdentityOk_(org, v)) { delete out[k]; return; }
        var units = permUniqSorted_(out[k]).filter(function (u) { return pilot.indexOf(u) !== -1; });
        if (units.length) out[k] = units; else delete out[k];
      });
    }
  } catch (e) { out = {}; }
  PERM_ACTING_CACHE_ = { at: Date.now(), map: out };
  return out;
}
/** staff.add@<單位> → 單位代碼；不是這種碼 → '' */
function permStaffAddUnit_(perm) {
  var m = PERM_STAFF_ADD_RE.exec(permStr_(perm));
  return m ? m[1] : '';
}
/** 可新增同仁的單位合不合法：存在、啟用、store 階梯（含央廚 ck）；同 permAttViewUnitOk_ */
function permStaffAddUnitOk_(unit, org) {   // 2026-11-03 只看考勤開放總部後拆開：可新增同仁仍只限門市／央廚
  var u = unit && org && org.units ? org.units[unit] : null;
  return !!(u && u.active !== false && permStr_(u.ladder) === 'store');
}
/**
 * 某人「可新增同仁」生效的單位（''＝沒有）。values＝staff 一列。只看 perm_ex 中 active、mode add、沒過期、
 * 碼＝staff.add@<本人目前主要單位> 的列；本人要在職、主要身分有效（permStaffIdentityOk_）、單位合法。不看 PERMS_ON。
 * 表的讀取有請求內快取（permStaffAddRows_；dispatch_ 開頭與寫例外後都清），撤銷、調店下一個請求就收回；表沒建或讀失敗＝''。
 */
var PERM_STAFF_ADD_CACHE_ = null;   // {at, rows}：perm_ex 裡 staff.add@ 的列（同一個請求內只讀一次表；permActingReset_ 一起清、TTL 同兼任店長）
function permStaffAddRows_() {
  if (PERM_STAFF_ADD_CACHE_ && Date.now() - PERM_STAFF_ADD_CACHE_.at < PERM_ACTING_TTL_MS) return PERM_STAFF_ADD_CACHE_.rows;
  var rows = [];
  var t = permReadTable_(SpreadsheetApp.getActive(), PERM_SHEET_EX, PERM_EX_HEADERS);
  if (!t.missing && !t.mismatch) rows = t.rows.filter(function (r) { return !!permStaffAddUnit_(r[2]); });
  PERM_STAFF_ADD_CACHE_ = { at: Date.now(), rows: rows };
  return rows;
}
function permStaffAddUnitOf_(values) {
  try {
    if (!values || permStr_(values[STF_COL.status]) !== 'active') return '';
    var emp = permStr_(values[STF_COL.emp_no]).toUpperCase();
    var home = permStr_(values[STF_COL.unit]);
    if (!emp || !home) return '';
    var rows = permStaffAddRows_();
    if (!rows.length) return '';
    var today = permTodayTaipei_();
    var want = PERM_STAFF_ADD_PREFIX + home;
    var hit = rows.some(function (r) {
      if (permStr_(r[1]).toUpperCase() !== emp || permStr_(r[2]) !== want) return false;
      if (!permIsActive_(r[6]) || permStr_(r[3]).toLowerCase() !== 'add') return false;
      if (permStr_(r[4]) !== '') { var u = permNormDate_(r[4]); if (!u || u < today) return false; }
      return true;
    });
    if (!hit) return '';
    var org = permOrgIndex_();
    if (!permStaffAddUnitOk_(home, org) || !permStaffIdentityOk_(org, values)) return '';
    return home;
  } catch (e) { return ''; }
}
/** 主要身分有效：單位存在且啟用、職稱存在且啟用且屬於該單位階梯（同 permCompute_ 開頭的一致性檢查；org＝permOrgIndex_ 形狀） */
function permStaffIdentityOk_(org, values) {
  var unit = org.units && org.units[permStr_(values[STF_COL.unit])];
  if (!unit || unit.active === false) return false;
  var title = permStr_(values[STF_COL.title]);
  var tdef = title && org.titles && org.titles[title];
  if (!(tdef && tdef.active !== false && permStr_(tdef.parent) === permStr_(unit.ladder))) return false;
  // 單位限定職稱（例：中央工廠沒有店長；Fable 審查低 1）
  return !(org.unitRules && typeof stfTitleUnitOk_ === 'function' && !stfTitleUnitOk_(org.unitRules, title, permStr_(values[STF_COL.unit])));
}
/** 某人兼任店長的單位（[]＝沒有） */
/** 目前持有 att.extra（額外考勤核定）的同仁編號（大寫）→ true：只走個別例外（add、active、未到期）。StoreOps.gs storeHoursGaps_ 用（2026-10-30）。 */
function permAttExtraEmps_() {
  var out = {};
  try {
    var t = permReadTable_(SpreadsheetApp.getActive(), PERM_SHEET_EX, PERM_EX_HEADERS);
    if (t.missing || t.mismatch) return out;
    var today = permTodayTaipei_();
    t.rows.forEach(function (r) {
      if (permStr_(r[2]) !== 'att.extra' || !permIsActive_(r[6]) || permStr_(r[3]).toLowerCase() !== 'add') return;
      if (permStr_(r[4]) !== '') { var u = permNormDate_(r[4]); if (!u || u < today) return; }
      var emp = permStr_(r[1]).toUpperCase();
      if (emp) out[emp] = true;
    });
  } catch (e) { return {}; }
  return out;
}
/** sched.admin@<單位> → 單位代碼；不是這種碼 → '' */
function permSchedAdminUnit_(perm) {
  var m = PERM_SCHED_ADMIN_RE.exec(permStr_(perm));
  return m ? m[1] : '';
}
/** 排班管理（指定門市）的單位合不合法：同兼任店長（存在、啟用、store 階梯、不是央廚）。央廚是固定排班、總部是自填，不適用 */
function permSchedAdminUnitOk_(unit, org) { return permActingUnitOk_(unit, org); }
/**
 * 排班管理（指定門市）對照（同一個請求內快取，TTL 同兼任店長）：{同仁編號: [{unit, until, ex_id}…]}（依單位排序、同店只留一筆，取最晚到期）。
 * 只採 perm_ex 中 active、mode add、碼合法、單位合法、沒過期（到期日當天仍有效；壞日期＝不給）的列；
 * 本人要在職、主要身分有效（permStaffIdentityOk_）、單位在試點（STORE_SSO_UNITS）。不看 PERMS_ON。表沒建或讀失敗＝{}。
 */
var PERM_SCHED_ADMIN_CACHE_ = null;
function permSchedAdminMap_() {
  if (PERM_SCHED_ADMIN_CACHE_ && Date.now() - PERM_SCHED_ADMIN_CACHE_.at < PERM_ACTING_TTL_MS) return PERM_SCHED_ADMIN_CACHE_.map;
  var out = {};
  try {
    var t = permReadTable_(SpreadsheetApp.getActive(), PERM_SHEET_EX, PERM_EX_HEADERS);
    if (!t.missing && !t.mismatch && t.rows.length) {
      var org = permOrgIndex_();
      var today = permTodayTaipei_();
      t.rows.forEach(function (r) {
        var unit = permSchedAdminUnit_(r[2]);
        if (!unit || !permIsActive_(r[6]) || permStr_(r[3]).toLowerCase() !== 'add') return;
        if (!permSchedAdminUnitOk_(unit, org)) return;
        var until = '';
        if (permStr_(r[4]) !== '') { until = permNormDate_(r[4]); if (!until || until < today) return; }
        var emp = permStr_(r[1]).toUpperCase();
        if (!emp) return;
        var list = out[emp] = out[emp] || [];
        var old = list.filter(function (x) { return x.unit === unit; })[0];
        if (!old) list.push({ unit: unit, until: until, ex_id: permStr_(r[0]) });
        else if (old.until !== '' && (until === '' || until > old.until)) { old.until = until; old.ex_id = permStr_(r[0]); }
      });
      var pilot = typeof storePilotUnits_ === 'function' ? storePilotUnits_() : [];
      Object.keys(out).forEach(function (k) {
        var hit = typeof stfFindByEmp_ === 'function' ? stfFindByEmp_(k) : null;
        var v = hit ? hit.values : null;
        if (!v || permStr_(v[STF_COL.status]) !== 'active' || !permStaffIdentityOk_(org, v)) { delete out[k]; return; }
        var list = out[k].filter(function (x) { return pilot.indexOf(x.unit) !== -1; });
        list.sort(function (a, b) { return a.unit < b.unit ? -1 : (a.unit > b.unit ? 1 : 0); });
        if (list.length) out[k] = list; else delete out[k];
      });
    }
  } catch (e) { out = {}; }
  PERM_SCHED_ADMIN_CACHE_ = { at: Date.now(), map: out };
  return out;
}
/** 某人「排班管理（指定門市）」生效的門市單位（[]＝沒有） */
function permSchedAdminUnitsOf_(emp) {
  var e = permStr_(emp).toUpperCase();
  return e ? (permSchedAdminMap_()[e] || []).map(function (x) { return x.unit; }) : [];
}
function permActingUnitsOf_(emp) {
  var e = permStr_(emp).toUpperCase();
  return e ? (permActingMap_()[e] || []).slice() : [];
}
/** payroll.store@<薪資店代碼> → 代碼；不是這種碼（或格式不對）→ '' */
function permPayrollStoreCode_(perm) {
  var m = PERM_PAYROLL_STORE_RE.exec(permStr_(perm));
  return m ? m[1] : '';
}
/**
 * 一個身分（permCompute_ 的 ident：階梯、部門集合、職稱）是否在「薪酬全部門市」部門名單 PERM_PAYROLL_ALL_DEPTS 裡（2026-12-25）。
 * 回對到的部門代碼（照名單順序第一個），對不到回 ''。只認總部階梯。
 */
function permPayrollAllDeptOf_(ladder, depts, title) {
  if (permStr_(ladder) !== 'hq' || !depts) return '';
  var t = permStr_(title);
  var hit = '';
  Object.keys(PERM_PAYROLL_ALL_DEPTS).some(function (d) {
    var titles = PERM_PAYROLL_ALL_DEPTS[d];
    if (!depts[d] || !(titles === '*' || (Array.isArray(titles) && titles.indexOf(t) !== -1))) return false;
    hit = d;
    return true;
  });
  return hit;
}
/**
 * 兼任身分 {dept, title} 是否有效（2026-12-25 抽出；permCompute_ 的兼任身分與排班 StoreOps.gs stfIsSchedAll_ 共用同一套）：
 * 部門存在且啟用；職稱存在、啟用、屬於總部階梯（hq）。中央工廠 ck 沒有職稱 → false。
 * depts／titles＝{代碼:{active, parent}}：permOrgIndex_ 的 depts／titles，或 Staff.gs stfReadOrg_ 的 dept／title（欄位同義）。
 */
function permExtraRoleOk_(x, depts, titles) {
  if (!x || !permStr_(x.title)) return false;
  var d = permStr_(x.dept);
  var def = d && depts ? depts[d] : null;
  if (!def || def.active === false) return false;
  var tx = titles ? titles[permStr_(x.title)] : null;
  return !!(tx && tx.active !== false && permStr_(tx.parent) === 'hq');
}
/** 部門在 PERM_PAYROLL_ALL_DEPTS 的順序（排序用；不在名單＝排最後） */
function permPayrollDeptRank_(dept) {
  var i = Object.keys(PERM_PAYROLL_ALL_DEPTS).indexOf(permStr_(dept));
  return i === -1 ? 99 : i;
}
/** 薪酬不限門市：系統管理者（*）或財務部／人資部／管理部身分（衍生的 payroll.admin，部門名單 PERM_PAYROLL_ALL_DEPTS）。scope '*'、同仁名單、打卡對照都用這一支判斷 */
function permPayrollAll_(perms) {
  return Array.isArray(perms) && (perms.indexOf('*') !== -1 || perms.indexOf('payroll.admin') !== -1);
}
/** perms（session／me 的權限陣列）中所有 payroll.store@X 的 X：排序去重，格式不對的略過；非陣列 → [] */
function permPayrollStoresOf_(perms) {
  var out = [];
  if (!Array.isArray(perms)) return out;
  perms.forEach(function (p) {
    var c = permPayrollStoreCode_(p);
    if (c && out.indexOf(c) === -1) out.push(c);
  });
  out.sort();
  return out;
}
/** 規則「部門」欄是不是限定品牌的寫法（brand: 開頭，不論後面合不合法） */
function permRuleIsBrand_(dept) { return permStr_(dept).indexOf(PERM_RULE_BRAND_PREFIX) === 0; }
/** 規則「部門」欄 brand:<代碼> → 品牌代碼；不是這種寫法或格式不對（空白、多值、怪字元）→ '' */
function permRuleBrand_(dept) {
  var m = PERM_RULE_BRAND_RE.exec(permStr_(dept));
  return m ? m[1] : '';
}
/**
 * 規則可以限定的品牌：org（permOrgIndex_ 形狀，要有 brands）裡存在、啟用，而且底下至少有一個啟用中的品牌辦公室（office 階梯單位）。
 * 央廚、總部沒有品牌辦公室，自然不算。org 沒帶 brands（舊呼叫端）＝一律不算（fail closed）。
 */
function permRuleBrandOk_(code, org) {
  var c = permStr_(code);
  var b = c && org && org.brands ? org.brands[c] : null;
  if (!b || b.active === false) return false;
  var units = org.units || {};
  return Object.keys(units).some(function (k) {
    var u = units[k];
    return u && u.active !== false && permStr_(u.ladder) === 'office' && permStr_(u.parent) === c;
  });
}
/**
 * 限定品牌的規則有沒有對到這個身分：規則階梯是門市／品牌辦公室、身分是主要身分（不是兼任）、
 * 品牌合法（permRuleBrandOk_）、本人主要單位的品牌＝規則的品牌。unitBrand＝本人主要單位的 parent。
 */
function permRuleBrandHit_(dept, ladder, ident, unitBrand, org) {
  var b = permRuleBrand_(dept);
  if (!b || !ident || ident.extra) return false;
  if (PERM_RULE_BRAND_LADDERS.indexOf(permStr_(ladder)) === -1) return false;
  return permStr_(unitBrand) === b && permRuleBrandOk_(b, org);
}
function permIsActive_(v) {
  if (v === true) return true;
  return permStr_(v).toUpperCase() === 'TRUE';
}

function permUniqSorted_(arr) {
  var seen = {};
  var out = [];
  arr.forEach(function (x) { if (!seen[x]) { seen[x] = true; out.push(x); } });
  return out.sort();
}

// ============================================================
// 3. 建表（admin 按「初始化」才建；只補不覆蓋）
// ============================================================

function permAuthRole_(auth) {
  if (!auth) return '';
  if (auth.role !== undefined) return permStr_(auth.role);
  if (auth.user && auth.user.role !== undefined) return permStr_(auth.user.role);
  return '';
}
function permAuthId_(auth) {
  if (!auth) return '';
  if (auth.id !== undefined) return permStr_(auth.id);
  if (auth.user && auth.user.id !== undefined) return permStr_(auth.user.id);
  return '';
}

/** 表頭檢查：回 '' ＝可用（不存在、空表頭、或一致）；否則回錯誤訊息 */
function permHeaderProblem_(ss, name, headers) {
  var sh = ss.getSheetByName(name);
  if (!sh) return '';
  var cur = sh.getRange(1, 1, 1, headers.length).getValues()[0].map(function (v) { return String(v).trim(); });
  var empty = cur.every(function (v) { return v === ''; });
  if (empty || cur.join('|') === headers.join('|')) return '';
  return '分頁「' + name + '」的表頭與程式不一致，停止初始化以免資料錯位：' + cur.join(',');
}

function permEnsureSheet_(ss, name, headers) {
  var sh = ss.getSheetByName(name);
  var created = false;
  if (!sh) { sh = ss.insertSheet(name); created = true; }
  var cur = sh.getRange(1, 1, 1, headers.length).getValues()[0];
  var empty = cur.every(function (v) { return String(v).trim() === ''; });
  if (empty) sh.getRange(1, 1, 1, headers.length).setValues([headers]);
  return { sheet: sh, created: created };
}

/**
 * 初始化四張權限分頁。只有 role admin。只補不覆蓋：表頭一致就不動；
 * perm_map 只有表頭（空表）才寫預設規則（PERM_DEFAULT_RULES，目前 27 條）；perm_store_map 空表才寫 5 筆對照。
 * 任一分頁表頭不一致 → 一張都不建，回錯。
 * 回 { ok:true, created:[分頁名], rules_seeded:n, stores_seeded:n } 或 { ok:false, error, message }
 */
function permInit_(auth) {
  if (permAuthRole_(auth) !== 'admin') return { ok: false, error: 'no_perm', message: '只有系統管理者能初始化權限分頁' };
  var ss = SpreadsheetApp.getActive();
  var specs = [[PERM_SHEET_MAP, PERM_MAP_HEADERS], [PERM_SHEET_EX, PERM_EX_HEADERS], [PERM_SHEET_STORE, PERM_STORE_HEADERS], [PERM_SHEET_AUDIT, PERM_AUDIT_HEADERS]];
  for (var i = 0; i < specs.length; i++) {
    var prob = permHeaderProblem_(ss, specs[i][0], specs[i][1]);
    if (prob) return { ok: false, error: 'header_mismatch', message: prob };
  }
  var created = [];
  var sheets = {};
  specs.forEach(function (s) {
    var r = permEnsureSheet_(ss, s[0], s[1]);
    sheets[s[0]] = r.sheet;
    if (r.created) created.push(s[0]);
  });
  var now = permNowText_();
  var by = permAuthId_(auth) || 'system';
  var rulesSeeded = 0, storesSeeded = 0;

  var mapSh = sheets[PERM_SHEET_MAP];
  if (mapSh.getLastRow() <= 1) {
    var rows = PERM_DEFAULT_RULES.map(function (r, idx) {
      var n = idx + 1;
      return ['R' + (n < 10 ? '00' : n < 100 ? '0' : '') + n, r[0], r[1], r[2], r[3], 'TRUE', now, by];
    });
    mapSh.getRange(2, 1, rows.length, PERM_MAP_HEADERS.length).setValues(rows);
    rulesSeeded = rows.length;
  }
  var stSh = sheets[PERM_SHEET_STORE];
  if (stSh.getLastRow() <= 1) {
    var srows = PERM_DEFAULT_STORES.map(function (s) { return [s[0], s[1], now, by]; });
    stSh.getRange(2, 1, srows.length, PERM_STORE_HEADERS.length).setValues(srows);
    storesSeeded = srows.length;
  }
  return { ok: true, created: created, rules_seeded: rulesSeeded, stores_seeded: storesSeeded };
}

// ============================================================
// 4. 權限計算（純函式）
// ============================================================

/**
 * input = { staff:{status,brand,unit,dept,title,extra_depts:[...],emp_no?},
 *           org:{units:{code:{ladder,parent}}, titles:{code:{parent,rank}}},
 *           rules:[{rule_id,ladder,dept,title,perm}], exs:[{ex_id,emp_no?,perm,mode,until}],
 *           storeMap:{unit:audit_store}, today:'YYYY-MM-DD', regionCtx?:{on, idx} }
 * regionCtx（區域，Regions.gs regionCtx_；由呼叫端讀好傳入）：開著時 osv／oam 的 audit.read.brand 只回負責區域的門市
 * 回 { perms:[…], auditScope:'all'|'none'|[codes], sources:[{perm,source,rule_id?,ex_id?,until?}] }
 * rules／exs 預期已只含 active 的列；exs 只採用 emp_no 非空且等於本人的列（本人無工號＝全部不採用）。
 */
function permCompute_(input) {
  var empty = { perms: [], auditScope: 'none', sources: [] };
  if (!input || !input.staff) return empty;
  var staff = input.staff;
  if (permStr_(staff.status).toLowerCase() !== 'active') return empty;

  var org = input.org || {};
  // 組織一致性（fail closed）：單位要存在且啟用；職稱要存在、啟用、且屬於該單位的階梯，否則整個回空權限
  var unit = org.units && org.units[permStr_(staff.unit)];
  if (!unit || unit.active === false) return empty;
  var ladder = permStr_(unit.ladder);
  var title = permStr_(staff.title);
  var tdef = title && org.titles && org.titles[title];
  if (!tdef || tdef.active === false || permStr_(tdef.parent) !== ladder) return empty;
  // 單位限定職稱（Staff.gs STF_UNIT_TITLES；docs/org/spec.md 第 15 節）：org.unitRules 由 permOrgIndex_ 帶入，例如中央工廠的店長 → 空權限
  if (org.unitRules && typeof stfTitleUnitOk_ === 'function' && !stfTitleUnitOk_(org.unitRules, title, permStr_(staff.unit))) return empty;
  var brand = permStr_(unit.parent);   // 品牌一律由單位推得，不信 staff.brand
  var today = permStr_(input.today);

  // 部門只採 org 中存在且啟用的
  var deptOk = function (d) { d = permStr_(d); var def = d && org.depts && org.depts[d]; return !!(def && def.active !== false); };
  // 身分：主要（本人階梯／職稱＋主要部門），再加每個兼任部門各一個（2026-11-02 Eason：兼任部門的權限等同主要部門＝總部階梯、該部門、選的總監／部門同仁）。
  // staff.extra_roles＝[{dept,title}]（permStaffObj_ 帶）；只有 extra_depts（舊呼叫端、代碼或 '代碼:職稱'）時照 Staff.gs stfExtraRoles_ 換算（沒寫職稱＝照主要職稱）
  var idents = [{ ladder: ladder, title: title, depts: {}, extra: false }];
  if (deptOk(staff.dept)) idents[0].depts[permStr_(staff.dept)] = true;
  var roles = Array.isArray(staff.extra_roles) ? staff.extra_roles
    : (staff.extra_depts || []).map(function (tok) {
      var s = permStr_(tok), i = s.indexOf(':');
      var t = i === -1 ? (title === 'hm' && s !== 'mgmt' ? 'hm' : 'hs') : s.slice(i + 1).trim();
      return { dept: i === -1 ? s : s.slice(0, i).trim(), title: t === 'hm' || t === 'hs' ? t : 'hs' };
    });
  roles.forEach(function (x) {
    if (!permExtraRoleOk_(x, org.depts, org.titles)) return;   // 部門、職稱要有效；中央工廠 ck 沒有職稱、不是部門：不產生身分
    var dd = {}; dd[permStr_(x.dept)] = true;
    idents.push({ ladder: 'hq', title: x.title, depts: dd, extra: true });
  });

  // 3. 規則聯集
  var granted = {};   // perm -> [sources]
  var auditWriteByExtra = false;
  var addSource = function (perm, src) {
    if (!granted[perm]) granted[perm] = [];
    granted[perm].push(src);
  };
  (input.rules || []).forEach(function (r) {
    if (!r) return;
    var perm = permStr_(r.perm);
    if (!permIsGrantable_(perm)) return;
    var rl = permStr_(r.ladder), rt = permStr_(r.title), rd = permStr_(r.dept);
    // 2026-12-25 限定品牌的規則（部門欄 brand:<代碼>）：只比主要身分的品牌（permRuleBrandHit_）；格式不對的 brand: 一律不生效
    var byBrand = permRuleIsBrand_(rd);
    var hits = idents.filter(function (id) {
      if (!id.ladder || rl !== id.ladder || !(rt === '*' || rt === id.title)) return false;
      if (byBrand) return permRuleBrandHit_(rd, rl, id, brand, org);
      return rd === '' || !!id.depts[rd];
    });
    if (!hits.length) return;
    var src = { perm: perm, source: (!byBrand && rd !== '' && rt === '*') ? 'dept' : 'title' };
    if (byBrand) src.brand = permRuleBrand_(rd);   // 「我的權限」與查同仁顯示「限某品牌」
    if (!hits.some(function (id) { return !id.extra; })) src.via = 'extra';   // 只因兼任部門拿到
    if (perm === 'audit.write' && hits.some(function (id) { return id.extra; })) auditWriteByExtra = true;   // 稽核填寫另有兼任身分來源（permAuditWriteScoped_）
    if (permStr_(r.rule_id)) src.rule_id = permStr_(r.rule_id);
    addSource(perm, src);
  });

  // 4. 例外：add 加入；remove 優先
  var removes = {};
  var empNo = permStr_(staff.emp_no).toUpperCase();
  (input.exs || []).forEach(function (x) {
    if (!x) return;
    // 只採用「emp_no 非空且等於本人」的例外（fail closed）：沒填工號、或本人沒有工號 → 不生效
    if (!empNo || !permStr_(x.emp_no) || permStr_(x.emp_no).toUpperCase() !== empNo) return;
    var perm = permStr_(x.perm);
    var avu = permAttViewUnit_(perm);   // 2026-10-26 只看考勤 att.view@<單位>：只走例外、單位要合法（fail closed）、只認 add
    if (avu) {
      if (!permAttViewUnitOk_(avu, org) || permStr_(x.mode).toLowerCase() !== 'add') return;
    } else if (permPayrollStoreCode_(perm)) {   // 2026-10-29 薪酬負責門市：只走例外、只認 add
      if (permStr_(x.mode).toLowerCase() !== 'add') return;
    } else if (!permIsGrantable_(perm)) return;
    var mode = permStr_(x.mode).toLowerCase();
    var rawUntil = permStr_(x.until);
    var until = permNormDate_(x.until);
    var valid;
    if (rawUntil === '' ) valid = true;
    else if (until === '') valid = (mode === 'remove');   // 壞日期：add 不給（fail closed）、remove 照樣拿掉
    else valid = until >= today;
    if (!valid) return;
    if (mode === 'add') {
      var src = { perm: perm, source: 'exception' };
      if (permStr_(x.ex_id)) src.ex_id = permStr_(x.ex_id);
      if (until) src.until = until;
      addSource(perm, src);
    } else if (mode === 'remove') {
      removes[perm] = true;
    }
  });

  var perms = Object.keys(granted).filter(function (p) { return !removes[p]; });
  // 2026-11-17 財務部身分＝薪酬計算全部門市（Eason：「只要有財務部同仁身份都可以編輯、觀看、修改內容，不分門市也不綁限定單位」；
  //   主要部門或兼任部門是財務部都算、不分總監／同仁；含集團總覽；開關與 remove 例外都關不掉，要擋只能調部門）。
  //   payroll.admin 不在 PERM_GRANTABLE：只由這裡衍生，permPayrollAll_ 看到它就給 scope '*'。
  //   2026-12-25 主管指示：人資部、管理部（全部職稱，含兼任）比照財務部，名單見 PERM_PAYROLL_ALL_DEPTS。
  //   來源 source＝對到的部門代碼（fin／hr／mgmt）；有財務部身分時一律標 fin（跟改之前逐欄相同），否則主要身分優先、再照名單順序。
  var payDeptOf = function (id) { return permPayrollAllDeptOf_(id.ladder, id.depts, id.title); };
  var payHits = idents.filter(function (id) { return !!payDeptOf(id); });
  if (payHits.length) {
    var finHits = payHits.filter(function (id) { return payDeptOf(id) === PERM_PAYROLL_FIN_DEPT; });
    var pool = finHits.length ? finHits : payHits;
    var payMain = pool.filter(function (id) { return !id.extra; });
    var payPick = (payMain.length ? payMain : pool).slice().sort(function (a, b) { return permPayrollDeptRank_(payDeptOf(a)) - permPayrollDeptRank_(payDeptOf(b)); })[0];
    ['payroll.write', 'payroll.admin'].forEach(function (p) {
      var fs = { perm: p, source: payDeptOf(payPick) };
      if (!payMain.length) fs.via = 'extra';
      addSource(p, fs);
      if (perms.indexOf(p) === -1) perms.push(p);
    });
  }
  perms.sort(function (a, b) { return permIdx_(a) - permIdx_(b); });
  // 輸出陣列去重＋依代碼排序（契約：陣列已去重、排序）
  perms = permUniqSorted_(perms);

  var sources = [];
  perms.forEach(function (p) {
    var seen = {};
    granted[p].forEach(function (s) {
      var k = s.source + '|' + (s.rule_id || '') + '|' + (s.ex_id || '');
      if (seen[k]) return;
      seen[k] = true;
      sources.push(s);
    });
  });

  // 6. 稽核範圍
  var has = function (p) { return perms.indexOf(p) !== -1; };
  var scope = 'none';
  var storeMap = input.storeMap || {};
  // 2026-12-25 主管指示（區經理、區督導、品牌總監保留填寫、範圍收成本品牌／負責區域）：audit.write 只有在「沒有 audit.read.brand／own」時才算全部；
  //   只有主要身分是 PERM_AUDIT_SCOPED_TITLES 三種職稱、又有 brand／own 的填單者照下面 brand／own 的範圍（permAuditWriteScoped_）；
  //   其他填單者、有 audit.read 的、填寫權另有兼任身分來源的照舊全部。
  //   判斷「收不收」與收的時候的範圍，看同一份有效權限＝計算結果 ∪ 角色權限（input.rolePerms，登入時 permSessionCompute_ 帶 roles 分頁的權限；
  //   Codex 審查 R2-1）：角色帶 audit.write＝視同規則給的；角色帶 audit.read 或 *＝不收（照舊全部）。不收的人照改動前只看計算結果。
  var rolePerms = Array.isArray(input.rolePerms) ? input.rolePerms.map(permStr_).filter(function (p) { return p; }) : [];
  var eff = perms.concat(rolePerms.filter(function (p) { return perms.indexOf(p) === -1; }));
  var auditScoped = permAuditWriteScoped_(eff, ladder + ':' + title, auditWriteByExtra);
  var hasA = auditScoped ? function (p) { return eff.indexOf(p) !== -1; } : has;
  if (!auditScoped && (has('audit.read') || has('audit.write'))) {
    scope = 'all';
  } else if (hasA('audit.read.brand')) {
    var list = [];
    var units = org.units || {};
    var rc = input.regionCtx;
    if (rc && rc.on && (title === 'osv' || title === 'oam')) {
      // 區域（docs/regions/spec.md 第 6 節）：區督導只看自己負責區域的門市；沒有區域＝[]
      var idx = rc.idx || {};
      ((idx.bySupervisor || {})[empNo] || []).forEach(function (c) {
        var reg = (idx.byRegion || {})[c];
        (reg ? reg.stores : []).forEach(function (u) {
          if (!units[u] || units[u].active === false) return;
          var st = permStr_(storeMap[u]);
          if (st) list.push(st);
        });
      });
    } else {
      Object.keys(units).forEach(function (code) {
        if (!brand || units[code].active === false || permStr_(units[code].parent) !== brand) return;
        var st = permStr_(storeMap[code]);
        if (st) list.push(st);
      });
    }
    scope = permUniqSorted_(list);
  } else if (hasA('audit.read.own')) {
    var own = permStr_(storeMap[permStr_(staff.unit)]);
    var ownList = own ? [own] : [];
    // 區經理當區域負責人（2026-11-03）：另外看他負責區域的門市（開關開才算）
    var rc2 = input.regionCtx;
    if (rc2 && rc2.on && typeof REG_HEAD_STORE_TITLES !== 'undefined' && REG_HEAD_STORE_TITLES.indexOf(title) !== -1) {
      var idx2 = rc2.idx || {};
      ((idx2.bySupervisor || {})[empNo] || []).forEach(function (c) {
        var reg = (idx2.byRegion || {})[c];
        (reg ? reg.stores : []).forEach(function (u) {
          var st = permStr_(storeMap[u]);
          if (st) ownList.push(st);
        });
      });
    }
    scope = permUniqSorted_(ownList);
  }
  return { perms: perms, auditScope: scope, sources: sources, auditScoped: auditScoped };
}

// ============================================================
// 5. 驗證
// ============================================================

function permErr_(code, message) { return { error: code, message: message }; }

/**
 * 規則驗證。rule={ladder,dept,title,perm}；org 為 permOrgIndex_() 的形狀（含 depts）；isAdmin 布林。
 * 回 null＝合法；否則 {error:'bad_perm'|'perm_locked'|'bad_target', message}
 */
function permValidateRule_(rule, org, isAdmin) {
  rule = rule || {};
  org = org || {};
  var perm = permStr_(rule.perm);
  if (!permIsGrantable_(perm)) return permErr_('bad_perm', '這個功能不能設定在對照表裡');
  if (!isAdmin && PERM_LOCKED.indexOf(perm) !== -1) return permErr_('perm_locked', '只有系統管理者能改這個功能的對象');
  var ladder = permStr_(rule.ladder);
  if (PERM_LADDERS.indexOf(ladder) === -1) return permErr_('bad_target', '單位階梯不正確');
  var title = permStr_(rule.title);
  if (title !== '*') {
    var t = org.titles && org.titles[title];
    if (!t || t.active === false || permStr_(t.parent) !== ladder) return permErr_('bad_target', '這個職稱不屬於所選的單位階梯，或已停用');
  }
  var dept = permStr_(rule.dept);
  if (permRuleIsBrand_(dept)) {   // 2026-12-25 限定品牌：只准門市、品牌辦公室；品牌要合法（存在、啟用、有品牌辦公室）
    if (PERM_RULE_BRAND_LADDERS.indexOf(ladder) === -1) return permErr_('bad_target', '只有門市、品牌辦公室能限定品牌');
    if (!permRuleBrandOk_(permRuleBrand_(dept), org)) return permErr_('bad_target', '這個品牌不存在、已停用，或沒有品牌辦公室');
    return null;
  }
  if (dept !== '') {
    if (ladder !== 'hq') return permErr_('bad_target', '只有總部能指定部門');
    var d = org.depts && org.depts[dept];
    if (!d || d.active === false) return permErr_('bad_target', '這個部門不存在或已停用');
  }
  return null;
}

/**
 * 例外驗證。ex={perm,mode,until,note}；today 為台北 YYYY-MM-DD；org＝permOrgIndex_() 形狀（只有 att.view@<單位> 需要，沒給＝那種碼一律不合法）。
 * 回 null＝合法；否則 {error:'bad_perm'|'bad_mode'|'bad_target'|'bad_until'|'bad_note', message}
 * att.view@<單位>（2026-10-26）：單位存在、啟用、store 階梯（含 ck），且只能「多給」。誰能設（admin）由 PermActions.gs permAcExAuth_ 擋。
 */
function permValidateEx_(ex, today, org) {
  ex = ex || {};
  var avu = permAttViewUnit_(ex.perm);
  var acu = permActingUnit_(ex.perm);
  var psc = permPayrollStoreCode_(ex.perm);
  var sau = permStaffAddUnit_(ex.perm);
  var sdu = permSchedAdminUnit_(ex.perm);
  if (!avu && !acu && !psc && !sau && !sdu && !permIsGrantable_(ex.perm)) return permErr_('bad_perm', '這個功能不能設成例外');
  var mode = permStr_(ex.mode);
  if (mode !== 'add' && mode !== 'remove') return permErr_('bad_mode', '請選擇多給或拿掉');
  if (psc && mode !== 'add') return permErr_('bad_mode', '薪酬負責門市只能「多給」；要收回請撤銷那筆例外');
  if (avu) {
    if (mode !== 'add') return permErr_('bad_mode', '指定門市只看考勤只能「多給」；要收回請撤銷那筆例外');
    if (!permAttViewUnitOk_(avu, org)) return permErr_('bad_target', '這個門市不存在、已停用，或不是門市／央廚／總部');
  }
  if (sau) {
    if (mode !== 'add') return permErr_('bad_mode', '可新增同仁只能「多給」；要收回請撤銷那筆例外');
    if (!permStaffAddUnitOk_(sau, org)) return permErr_('bad_target', '這個門市不存在、已停用，或不是門市／央廚');
  }
  if (sdu) {
    if (mode !== 'add') return permErr_('bad_mode', '排班管理只能「多給」；要收回請撤銷那筆例外');
    if (!permSchedAdminUnitOk_(sdu, org)) return permErr_('bad_target', '這個門市不存在、已停用，或不是門市（央廚、總部不適用）');
  }
  if (acu) {
    if (mode !== 'add') return permErr_('bad_mode', '兼任店長只能「多給」；要收回請撤銷那筆例外');
    if (!permActingUnitOk_(acu, org)) return permErr_('bad_target', '這個門市不存在、已停用，或不是門市（央廚不適用）');
  }
  var rawUntil = ex.until;
  if (!(rawUntil === undefined || rawUntil === null || permStr_(rawUntil) === '')) {
    var n = permNormDate_(rawUntil);
    if (!n || (typeof rawUntil === 'string' && permStr_(rawUntil) !== n)) return permErr_('bad_until', '到期日格式要是 YYYY-MM-DD');
    if (n < permStr_(today)) return permErr_('bad_until', '到期日不能早於今天');
  }
  var note = permStr_(ex.note);
  var len = Array.from(note).length;
  if (len < 1 || len > 50) return permErr_('bad_note', '原因必填，1 到 50 個字');
  return null;
}

// ============================================================
// 6. 讀表 helper（碰 SpreadsheetApp；不進 permCompute_）
// ============================================================

function permReadTable_(ss, name, headers) {
  var sh = ss.getSheetByName(name);
  if (!sh) return { missing: true, rows: [] };
  var cur = sh.getRange(1, 1, 1, headers.length).getValues()[0].map(function (v) { return String(v).trim(); });
  if (cur.join('|') !== headers.join('|')) return { missing: false, mismatch: true, rows: [] };
  var last = sh.getLastRow();
  if (last < 2) return { missing: false, rows: [] };
  return { missing: false, rows: sh.getRange(2, 1, last - 1, headers.length).getValues() };
}

/**
 * 讀 perm_map／perm_ex／perm_store_map（只取 active=TRUE）。
 * 表不存在或表頭不對 → {inited:false}（表頭不對另帶 error:'header_mismatch'）。
 * 成功 → {inited:true, rules:[…], exs:[…], storeMap:{unit:audit_store}}
 */
/** 讀表時的到期日：合法日期正規化成 YYYY-MM-DD；空白＝''（不到期）；無效的非空值保留原字串（不正規化成空字串，否則會變成永不到期） */
function permLoadUntil_(v) {
  var raw = permStr_(v);
  if (raw === '') return '';
  var n = permNormDate_(v);
  return n !== '' ? n : raw;
}

function permLoadTables_() {
  var ss = SpreadsheetApp.getActive();
  var m = permReadTable_(ss, PERM_SHEET_MAP, PERM_MAP_HEADERS);
  var x = permReadTable_(ss, PERM_SHEET_EX, PERM_EX_HEADERS);
  var s = permReadTable_(ss, PERM_SHEET_STORE, PERM_STORE_HEADERS);
  if (m.mismatch || x.mismatch || s.mismatch) return { inited: false, error: 'header_mismatch' };
  if (m.missing || x.missing || s.missing) return { inited: false };
  var rules = [];
  m.rows.forEach(function (r) {
    if (!permIsActive_(r[5])) return;
    rules.push({ rule_id: permStr_(r[0]), ladder: permStr_(r[1]), dept: permStr_(r[2]), title: permStr_(r[3]), perm: permStr_(r[4]) });
  });
  var exs = [];
  x.rows.forEach(function (r) {
    if (!permIsActive_(r[6])) return;
    exs.push({ ex_id: permStr_(r[0]), emp_no: permStr_(r[1]).toUpperCase(), perm: permStr_(r[2]), mode: permStr_(r[3]).toLowerCase(), until: permLoadUntil_(r[4]), note: permStr_(r[5]) });
  });
  var storeMap = {};
  s.rows.forEach(function (r) {
    var u = permStr_(r[0]);
    if (u) storeMap[u] = permStr_(r[1]);
  });
  return { inited: true, rules: rules, exs: exs, storeMap: storeMap };
}

/**
 * 從 org 分頁組出 permCompute_ 要的 org：{units:{code:{ladder,parent,active}}, titles:{code:{parent,rank,active}}, depts:{code:{parent,active}}}
 * （停用的也收進來，帶 active 旗標；驗證看旗標、計算只看 ladder／parent）
 */
function permOrgIndex_() {
  var out = { units: {}, titles: {}, depts: {}, brands: {} };   // brands：2026-12-25 規則限定品牌用（permRuleBrandOk_）
  var sh = SpreadsheetApp.getActive().getSheetByName('org');
  if (!sh) return out;
  var last = sh.getLastRow();
  if (last < 2) return out;
  var rows = sh.getRange(2, 1, last - 1, 8).getValues();
  rows.forEach(function (r) {
    var kind = permStr_(r[0]);
    var code = permStr_(r[1]);
    if (!code) return;
    var active = permStr_(r[7]).toUpperCase() !== 'FALSE';
    if (kind === 'unit') out.units[code] = { ladder: permStr_(r[4]), parent: permStr_(r[3]), active: active };
    else if (kind === 'title') out.titles[code] = { parent: permStr_(r[3]), rank: Number(r[5]) || 0, active: active };
    else if (kind === 'dept') out.depts[code] = { parent: permStr_(r[3]), active: active };
    else if (kind === 'brand') out.brands[code] = { active: active };
  });
  if (typeof stfUnitTitleRules_ === 'function') out.unitRules = stfUnitTitleRules_(function (c) { return !!out.titles[c] && out.titles[c].active; });
  return out;
}

// ============================================================
// 7. 接線（P2a）：開關、登入／代轉用的算法
// ============================================================

// 權限碼中文名（myPerms 與畫面用；沒列到的顯示代碼本身）
var PERM_NAMES = {
  'audit.read.own': '稽核：我的門市', 'audit.read.brand': '稽核：自己品牌的店（區督導只看自己區）', 'audit.read': '稽核：全部店',
  'audit.write': '稽核：填單與門市管理', 'dorm.read': '宿舍：查看', 'dorm.write': '宿舍：建約與點交',
  'platform.staff': '同仁名單', 'platform.users': '人員管理', 'platform.permmap': '權限設定',
  'platform.permex': '個別例外', 'platform.self': '我的資料', 'platform.review': '待審核', 'platform.unitstaff': '我的單位',
  'platform.bulletin': '公告管理', 'platform.login': '登入', '*': '全部功能',
  'store.void': '收支作廢', 'att.extra': '額外考勤核定', 'att.void': '人資考勤代理', 'platform.att': '考勤管理', 'platform.sched': '排班管理', 'platform.storeops': '營運工具',
  'payroll.write': '薪酬計算', 'payroll.admin': '薪酬計算：全部門市與集團總覽', 'cashbook.write': '收支管理', 'platform.purchase': '貨單核對',
  'pnl.read': '損益試算：看', 'pnl.write': '損益試算：填', 'pnl.admin': '損益試算：管', 'transfer.write': '調撥管理', 'platform.remit': '匯款清單',
  'platform.eval-manage': '績效評核：替所屬同仁打分', 'platform.eval-brand': '績效評核：看自己品牌各店', 'platform.eval-all': '績效評核：看全集團', 'platform.eval-admin': '績效評核：題目設定與定稿',
  'platform.insp-do': '營運巡檢：到店巡檢', 'platform.insp-own': '營運巡檢：看自己店', 'platform.insp-brand': '營運巡檢：看自己品牌各店', 'platform.insp-all': '營運巡檢：看全集團', 'platform.insp-bank': '營運巡檢：題目設定', 'platform.insp-void': '營運巡檢：作廢巡檢',
  'platform.mktplan-view': '年度計畫：查看', 'platform.mktplan-edit': '年度計畫：編輯',
  'platform.aihelp': 'AI 小幫手管理'
};
function permName_(code) {
  if (PERM_NAMES[code]) return PERM_NAMES[code];
  var avu = permAttViewUnit_(code);
  if (avu) {
    var org = null;
    try { org = typeof stfReadOrg_ === 'function' ? stfReadOrg_() : null; } catch (e) { org = null; }
    return '只看考勤（' + permAttViewLabel_(avu, org) + '）';
  }
  var acu = permActingUnit_(code);
  if (acu) {
    var org2 = null;
    try { org2 = typeof stfReadOrg_ === 'function' ? stfReadOrg_() : null; } catch (e2) { org2 = null; }
    return '兼任店長（' + permAttViewLabel_(acu, org2) + '）';
  }
  var sau = permStaffAddUnit_(code);
  if (sau) {
    var org3 = null;
    try { org3 = typeof stfReadOrg_ === 'function' ? stfReadOrg_() : null; } catch (e3) { org3 = null; }
    return '可新增同仁（' + permAttViewLabel_(sau, org3) + '）';
  }
  var sdu = permSchedAdminUnit_(code);
  if (sdu) {
    var org4 = null;
    try { org4 = typeof stfReadOrg_ === 'function' ? stfReadOrg_() : null; } catch (e4) { org4 = null; }
    return '排班管理（' + permAttViewLabel_(sdu, org4) + '）';
  }
  var psc = permPayrollStoreCode_(code);
  if (psc) return '薪酬負責門市（' + psc + '）';
  return code;
}

/**
 * 只看考勤的單位顯示名（2026-10-26）：org＝stfReadOrg_() 形狀，可為 null。
 * 兩個品牌都有「新竹光復」，所以門市前面加品牌名（單位名已含品牌名、或央廚 ck 就不加）；查不到單位 → 代碼本身。
 */
function permAttViewLabel_(unit, org) {
  var u = org && org.unit ? org.unit[unit] : null;
  if (!u) return unit;
  var name = permStr_(u.name) || unit;
  var b = org.brand ? org.brand[permStr_(u.parent)] : null;
  var bn = b ? permStr_(b.name) : '';
  if (!bn || permStr_(u.parent) === 'ck' || name.indexOf(bn) !== -1) return name;
  return bn + ' ' + name;
}

/** 開關：Script Property PERMS_ON 恰好是 '1' 才開（預設關＝行為與第一期完全相同，不讀 perm 表） */
function permEnabled_() {
  try {
    var v = PropertiesService.getScriptProperties().getProperty('PERMS_ON');
    return v !== null && v !== undefined && String(v) === '1';
  } catch (e) {
    return false;
  }
}

function permDefaultRuleObjs_() {
  return PERM_DEFAULT_RULES.map(function (r) { return { rule_id: '', ladder: r[0], dept: r[1], title: r[2], perm: r[3] }; });
}

/**
 * 讀一次計算要用的全部資料。useDefaults＝perm 表未初始化時改用預設規則（防呆守門用；登入計算不用，表沒建＝沒有規則）。
 * 回 {inited, rules, exs, storeMap, org, today}
 */
function permLoadCtx_(useDefaults) {
  var t = permLoadTables_();
  var inited = !!t.inited;
  return {
    inited: inited,
    rules: inited ? t.rules : (useDefaults ? permDefaultRuleObjs_() : []),
    exs: inited ? t.exs : [],
    storeMap: inited ? t.storeMap : {},
    org: permOrgIndex_(),
    today: permTodayTaipei_(),
    regionCtx: typeof regionCtx_ === 'function' ? regionCtx_() : null
  };
}

/** staff 分頁一列（values）＋兼任代碼陣列 → permCompute_ 的 staff 物件 */
function permStaffObj_(values, extraCodes) {
  var s = function (k) { return permStr_(values[STF_COL[k]]); };
  // extraCodes＝staff 第 27 欄切開的陣列（'代碼' 或 '代碼:職稱'）：extra_depts 只放代碼，extra_roles 帶職稱（2026-11-02）
  var toks = extraCodes || [];
  return { emp_no: s('emp_no'), status: s('status'), brand: s('brand'), unit: s('unit'), dept: s('dept'), title: s('title'),
    extra_depts: stfExtraCodes_(toks), extra_roles: stfExtraRoles_(toks, s('title')) };
}

/** 對一列 staff 算權限（ctx 來自 permLoadCtx_；rules 可覆寫成假設的規則集；rolePerms＝角色權限，只拿來判斷稽核範圍收不收，見 permCompute_ 第 6 步） */
function permComputeRow_(ctx, values, extraCodes, rulesOverride, rolePerms) {
  return permCompute_({
    staff: permStaffObj_(values, extraCodes), org: ctx.org,
    rules: rulesOverride || ctx.rules, exs: ctx.exs, storeMap: ctx.storeMap, today: ctx.today, regionCtx: ctx.regionCtx || null,
    rolePerms: rolePerms || []
  });
}

/**
 * 填稽核單的範圍受限（2026-12-25 主管指示）：主要身分（階梯:職稱）在 PERM_AUDIT_SCOPED_TITLES（區經理、區督導、品牌總監），
 * 有 audit.write（不論來自規則或個別例外）、沒有 audit.read（不論來自哪個身分或例外）、沒有 *，有 audit.read.brand 或 audit.read.own，
 * 而且 audit.write 不是由兼任身分的規則給的（writeByExtra 不是 true）→ 只能看、只能填自己範圍內的店；不補「看全部店」audit.read。
 * 其他人（例：店長、廠長、廚藝總監另被給了 audit.write）照改動前＝全部。
 * 代轉寫入時平台照範圍擋別的店（Auth.gs proxyAuthorize_ 帶 filterNode、mini 的 proxy-hook.js 檢查店別）；門市管理（新增、停用、改名門市）只給範圍＝全部的人。
 */
function permAuditWriteScoped_(perms, ladderTitle, writeByExtra) {
  if (!Array.isArray(perms) || writeByExtra === true) return false;
  if (PERM_AUDIT_SCOPED_TITLES.indexOf(permStr_(ladderTitle)) === -1) return false;
  var has = function (p) { return perms.indexOf(p) !== -1; };
  return has('audit.write') && !has('audit.read') && !has('*') && (has('audit.read.brand') || has('audit.read.own'));
}

/** 角色權限 ∪ 計算結果；audit.write 存在時補 audit.read（決定 2026-10-17）。
 *  範圍受限的填單者不補：auditScoped＝permCompute_ 回的 auditScoped（permAuditWriteScoped_，2026-12-25）；沒傳＝照舊補 */
function permMergePerms_(base, computed, auditScoped) {
  var out = base.slice();
  computed.forEach(function (p) { if (out.indexOf(p) === -1) out.push(p); });
  // auditScoped 已含角色權限（permCompute_ 的 rolePerms）：角色帶 audit.write 照收、不補；角色帶 audit.read／* 本來就不會收（這裡再擋一次）
  var scoped = auditScoped === true && base.indexOf('audit.read') === -1 && base.indexOf('*') === -1;
  if (out.indexOf('*') === -1 && out.indexOf('audit.write') !== -1 && out.indexOf('audit.read') === -1 && !scoped) out.push('audit.read');
  return out;
}

/**
 * 登入／me／代轉用：role staff 且開關開時，算 {perms, auditScope, sources}。
 * base＝角色權限＋既有衍生（review）。staffValues 來自 authStaffGate_（已確認存在且 active）。
 * 同一個請求只在這裡算一次；perm 表沒初始化＝等同沒有規則。
 */
function permSessionCompute_(base, staffValues) {
  var ctx = permLoadCtx_(false);
  var emp = permStr_(staffValues[STF_COL.emp_no]).toUpperCase();
  var extra = stfSplitCodes_(stfReadExtraMap_()[emp]);
  var r = permComputeRow_(ctx, staffValues, extra, null, base);   // 角色權限一起判斷稽核範圍收不收（R2-1）
  var perms = permMergePerms_(base, r.perms, r.auditScoped);
  var sources = [];
  base.forEach(function (p) { sources.push({ perm: p, source: 'role' }); });
  r.sources.forEach(function (s) { sources.push(s); });
  if (perms.indexOf('audit.read') !== -1 && !sources.some(function (s) { return s.perm === 'audit.read'; })) {
    sources.push({ perm: 'audit.read', source: 'implied' });
  }
  // 角色本身就給稽核全部（roles 分頁被改過）→ 範圍跟著放寬到全部；否則以計算結果為準。
  //   範圍受限的填單者（r.auditScoped，已含角色權限）不放寬：角色帶 audit.write 視同規則給的（2026-12-25 大腦決定，R2-1）
  var scope = r.auditScope;
  if (!r.auditScoped && (base.indexOf('*') !== -1 || base.indexOf('audit.read') !== -1 || base.indexOf('audit.write') !== -1)) scope = 'all';
  // 兼任店長（docs/att-hr-acting/spec.md §2.3）：主要身分有效（permCompute_ 沒回空）才給——稽核範圍加兼任店、沒有稽核讀權限就補「看自己店」；
  //   績效評核「替所屬同仁打分」（範圍仍由 Eval.gs evScope_ 走 stfReviewScope_）。
  var acting = permStr_(staffValues[STF_COL.status]) === 'active' ? permActingUnitsOf_(emp) : [];
  if (acting.length) {
    if (scope !== 'all') {
      var list = Array.isArray(scope) ? scope.slice() : [];
      acting.forEach(function (u) { var st = permStr_(ctx.storeMap[u]); if (st) list.push(st); });
      scope = permUniqSorted_(list);
    }
    var addP = function (p) { if (perms.indexOf(p) === -1 && perms.indexOf('*') === -1) { perms.push(p); sources.push({ perm: p, source: 'acting' }); } };
    if (!perms.some(function (p) { return p === 'audit.read' || p === 'audit.write' || p === 'audit.read.brand' || p === 'audit.read.own'; })) addP('audit.read.own');
    addP('platform.eval-manage');
  }
  // 排班管理（指定門市）（2026-11-15）：權限本身是衍生的 platform.sched（排班選單），這裡只補來源讓「我的資料」列出是哪幾家店、到哪天
  if (permStr_(staffValues[STF_COL.status]) === 'active') {
    (permSchedAdminMap_()[permStr_(emp).toUpperCase()] || []).forEach(function (x) {
      var s0 = { perm: PERM_SCHED_ADMIN_PREFIX + x.unit, source: 'exception', ex_id: x.ex_id };
      if (x.until) s0.until = x.until;
      sources.push(s0);
    });
  }
  return { perms: perms, auditScope: scope, sources: sources };
}

// ============================================================
// 8. 組織欄改動的防呆與異動紀錄（P2b；spec 13.1）
// ============================================================

var PERM_MSG_ADMIN_ONLY = '人資主管要請系統管理員設定';
// 非 admin 的調動改變了對方的鎖碼：依實際變動的碼組出中文訊息（含 platform.permmap 沿用原句）
var PERM_LOCKED_PHRASE = { 'audit.write': '稽核填單', 'platform.staff': '同仁名單', 'platform.users': '系統管理', 'platform.permmap': '系統管理', 'payroll.write': '薪酬計算', 'pnl.admin': '損益試算定稿與設定', 'platform.aihelp': 'AI 小幫手管理' };
function permLockedMsg_(changedCodes) {
  if (changedCodes.indexOf('platform.permmap') !== -1) return PERM_MSG_ADMIN_ONLY;
  var ph = [];
  changedCodes.forEach(function (c) { var t = PERM_LOCKED_PHRASE[c] || (permAttViewUnit_(c) ? '只看考勤' : c); if (ph.indexOf(t) === -1) ph.push(t); });
  return '這個調動會改變對方的' + ph.join('／') + '權限，請系統管理員處理';
}
var PERM_MSG_SELF_ORG = '不能修改自己的單位、部門或職稱，請找人資或系統管理員';

function permDiff_(before, after) {
  var added = after.filter(function (p) { return before.indexOf(p) === -1; });
  var removed = before.filter(function (p) { return after.indexOf(p) === -1; });
  return (added.length || removed.length) ? { added: added, removed: removed } : null;
}

/** 複製一列 staff 值並把 status 設成 active（判斷「這個人若在職會拿到什麼」） */
function permAsActive_(values) {
  var c = values.slice();
  c[STF_COL.status] = 'active';
  return c;
}

/**
 * 停用／離職停用成功後呼叫：對方「若在職」原本有任何權限 → 寫一列 perm_audit（removed＝那些權限，cause＝staff_edit）。
 * values 為停用前後皆可（內部強制以 active 計算）。perm 表未初始化＝沒有規則可算，不寫。
 */
function permAuditDisabled_(by, values) {
  try {
    var ctx = permLoadCtx_(false);
    if (!ctx.inited) return false;
    var emp = permStr_(values[STF_COL.emp_no]).toUpperCase();
    var extra = stfSplitCodes_(stfReadExtraMap_()[emp]);
    var r = permComputeRow_(ctx, permAsActive_(values), extra);
    if (!r.perms.length) return false;
    return permAuditAppend_(by, emp, '', r.perms.join(','), 'staff_edit');
  } catch (e) {
    return false;
  }
}

/**
 * 非 admin 改某位同仁的組織欄（brand／unit／dept／title／extra_depts）前後各算一次：
 * 對方的鎖碼（PERM_LOCKED 全部）有無改變 → block（perm_admin_only）。perm 表未初始化也擋（用預設規則算），開關關時也擋。
 * 另回 diff（完整權限前後差異，沒差異是 null）與 inited，給呼叫端成功後寫 perm_audit 用。
 * before／after 是 staff 分頁一列的值（after 的 status 要是改完後的狀態）。
 */
function permStaffChangeCheck_(isAdmin, beforeValues, beforeExtra, afterValues, afterExtra) {
  var ctx = permLoadCtx_(true);
  // 一律以「若在職」計算：停用中的人 permCompute_ 回空，會讓停用期間改組織欄 / 之後啟用繞過檢查
  // 從沒開通過的列（未認領／待審／被退回）：組織欄只是預填，不算「原本就有」的權限 → before 當空權限
  var bSt = permStr_(beforeValues[STF_COL.status]);
  var neverActive = bSt === 'unclaimed' || bSt === 'pending' || bSt === 'rejected';
  var b = neverActive ? { perms: [] } : permComputeRow_(ctx, permAsActive_(beforeValues), beforeExtra);
  var a = permComputeRow_(ctx, permAsActive_(afterValues), afterExtra);
  var res = { block: null, diff: null, inited: ctx.inited };
  // 鎖碼家族（PERM_LOCKED 全部碼，含 platform.users、platform.permmap）：任一有無改變且非 admin → 擋
  var lockedChanged = PERM_LOCKED.filter(function (c) {
    return (b.perms.indexOf(c) !== -1) !== (a.perms.indexOf(c) !== -1);
  });
  // 2026-10-26 admin 專屬的 att.view@<單位>（例：單位停用後 permCompute_ 不再給）也比照鎖碼
  b.perms.concat(a.perms).forEach(function (c) {
    if (!permAttViewUnit_(c) || lockedChanged.indexOf(c) !== -1) return;
    if ((b.perms.indexOf(c) !== -1) !== (a.perms.indexOf(c) !== -1)) lockedChanged.push(c);
  });
  if (!isAdmin && lockedChanged.length) {
    res.block = { ok: false, error: permLockedMsg_(lockedChanged), code: 'perm_admin_only' };
    return res;
  }
  res.diff = permDiff_(b.perms, a.perms);
  return res;
}

/**
 * 啟用／復職成功後呼叫：對方（此刻以在職計算）若有任何權限 → 寫一列 perm_audit（added＝那些權限，cause＝staff_edit）。
 * perm 表未初始化＝沒有規則可算，不寫。
 */
function permAuditEnabled_(by, values) {
  try {
    var ctx = permLoadCtx_(false);
    if (!ctx.inited) return false;
    var emp = permStr_(values[STF_COL.emp_no]).toUpperCase();
    var extra = stfSplitCodes_(stfReadExtraMap_()[emp]);
    var r = permComputeRow_(ctx, permAsActive_(values), extra);
    if (!r.perms.length) return false;
    return permAuditAppend_(by, emp, r.perms.join(','), '', 'staff_edit');
  } catch (e) {
    return false;
  }
}

/**
 * 非 admin 新建同仁列（組織欄一併寫入）前呼叫：這列若在職會拿到任一 PERM_LOCKED 碼 → 回 perm_admin_only 的錯誤，否則 null。
 * values 是準備寫入的 staff 一列。
 */
function permNewRowBlock_(isAdmin, values) {
  if (isAdmin) return null;
  var r = permComputeRow_(permLoadCtx_(true), permAsActive_(values), []);
  var hit = PERM_LOCKED.filter(function (c) { return r.perms.indexOf(c) !== -1; })
    .concat(r.perms.filter(function (c) { return permAttViewUnit_(c) !== ''; }));   // 2026-10-26 att.view@<單位> 比照鎖碼
  return hit.length ? { ok: false, error: permLockedMsg_(hit), code: 'perm_admin_only' } : null;
}

/** 追加一列 perm_audit（分頁不存在或表頭不對就略過，回 false）。added／removed 是字串（逗號相連的權限碼，或 perm_map 的 JSON 明細） */
function permAuditAppend_(by, empNo, added, removed, cause) {
  var ss = SpreadsheetApp.getActive();
  var sh = ss.getSheetByName(PERM_SHEET_AUDIT);
  if (!sh || permHeaderProblem_(ss, PERM_SHEET_AUDIT, PERM_AUDIT_HEADERS) !== '') return false;
  if (sh.getRange(1, 1, 1, PERM_AUDIT_HEADERS.length).getValues()[0].every(function (v) { return String(v).trim() === ''; })) return false;
  sh.getRange(sh.getLastRow() + 1, 1, 1, PERM_AUDIT_HEADERS.length).setValues([[permNowText_(), permStr_(by), permStr_(empNo), added, removed, cause, 'FALSE']]);
  return true;
}

/** 組織欄改動成功後呼叫：diff 非空才寫一列（cause＝staff_edit｜confirm） */
function permAuditStaffChange_(by, empNo, check, cause) {
  if (!check || !check.diff || !check.inited) return false;
  return permAuditAppend_(by, empNo, check.diff.added.join(','), check.diff.removed.join(','), cause);
}
