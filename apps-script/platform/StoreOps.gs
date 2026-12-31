/**
 * 門市營運系統 ↔ 管理系統｜管理系統這一側（2026-10-18；規格 mala-store-ops-approver docs/approver/spec.md §10、§12、§13）。
 * 契約唯一正本：test/fixtures/dzy-store-contract-v2.json（兩個 repo 各一份、逐字相同）。
 *
 * 內容：
 *  1. ssoTicket aud 'store' 的 sub 判斷（storeSubForUser_；StaffClock.gs handleSsoTicket_ 呼叫）
 *  2. svcStoreRedeem／svcStoreWho／svcStoreRoster／svcStoreHireLink（寫入；憑 Script Property STORE_SVC_KEY）
 *  3. 誰核誰：attNeedOf_／attApproverOf_（純函式，分核定工時 hours／申請 req 兩張表）＋ storeAttTargets_（以人為單位）
 *     ＋ 督導／總監「只看」名單：attViewUnitsOf_／storeAttViewTargets_（ident att.view_people；掛 REGIONS_ON，docs/att-view/spec.md）
 *     ＋ 支援打卡依「打卡帳號所在的店」算（storeAttLists_，2026-10-26 docs/att-support/spec.md）＋ 指定門市只看考勤 att.view@<單位>
 *  4. 身分 ident 計算（storeIdent_）、試點開關 STORE_SSO_UNITS
 *  5. 衍生權限 platform.att／platform.sched／platform.storeops 的閘門（storeAttGate_／storeSchedGate_／storeOpsGate_；Staff.gs stfLoginGate_ 呼叫）
 *     ＋ 營運工具只開放小辛辣、墨竹亭（storeOpsScope_，2026-12-24；選單、入場券 use:'ops'、ident.ops_units 同一套）
 *  6. 人資主管判斷 stfIsHrHead_（人資部同仁 stfIsHrStaff_、人資部／管理部含兼任 stfIsSchedAll_ 只給排班）、perm_map 補預設規則 storeopsPermSeed_
 *
 * ⚠ ssoTicket／svcStoreRedeem／svcStoreWho／svcStoreRoster／svcStoreHireLink 永遠不可列進 minikit app.json 的 readActions，
 *    也不可列進 platform/dryrun.js 的 READ_ACTIONS（重放＝券能用兩次；審查 dzy-bulletin#42-6、approver spec §11-11）。
 * ⚠ 本檔不改 stfReviewNeed_；考勤的「誰核誰」是另一張表（spec §12），獨立實作。
 */

var STORE_PROP_SVC_KEY = 'STORE_SVC_KEY';
var STORE_PROP_PILOT = 'STORE_SSO_UNITS';
var STORE_SUB_STAFF_RE = /^DZY\d{3,}$/;
var STORE_SUB_ADMIN_RE = /^U:[A-Za-z0-9_-]{1,64}$/;
var STORE_UNIT_RE = /^[A-Za-z0-9_-]{1,40}$/;
var STORE_TICKET_RE = /^[0-9a-f]{64}$/;
var STORE_LOCK_WAIT_MS = 10000;

// 責任制職稱（spec §12）：不打卡、不列入任何人的可核名單；仍可以當核定人
var STORE_NO_ATT_TITLES = ['odir', 'hm', 'ceo', 'gm', 'chair'];
// 門市／中央工廠的單位主管同等職稱（spec §12＋docs/org/spec.md 第 15 節）：店長 sm、廠長 fm、區經理 am、廚藝總監 rdd
//   用途：營運系統「管理單位」units_managed（本店同仁權限、整店功能）。誰核誰改看下面兩張表（Eason 2026-10-21）。
var STORE_ATT_HEAD_TITLES = ['sm', 'fm', 'am', 'rdd'];
// 被核者要列入考勤名單的帳號狀態（2026-10-29 Eason 選 A）：在職同仁都要被核，跟有沒有開通管理系統帳號無關；只有停用（離職）不列
var STORE_ATT_LIST_STATUSES = ['active', 'unclaimed', 'pending', 'rejected'];
// 離職後還能核工時的天數（2026-11-19 Eason，考勤驗收 11-10 不符 2）：停用（離職）後第 1～7 天，原本核他工時的人（打卡店店長／廠長、人資主管、admin…）
//   工時名單仍列他（那一筆多 last_day），營運系統只准核離職日（含）以前；申請名單、只看名單不列。離職日＝staff last_day，沒有就用 staff_log 最近一次停用那天。
var STORE_LEFT_GRACE_DAYS = 7;
// 離職者的打卡帳號：名冊已停用（roster_active=FALSE，離職連動）也照列，但最後一次打卡要在離職日前這麼多天內（很久以前就停掉的支援帳號不列）
var STORE_LEFT_PUNCH_BACK_DAYS = 62;
// 人還在職、但某個打卡帳號被店端設成離職（名冊 roster_active=FALSE；店端「同仁異動→設為離職」、或管理系統復職時沒勾那家）：
//   每晚 00:10 名冊同步後，原本核他工時的人工時名單照列這個帳號（不帶 last_day），營運系統「同仁異動」才找得到、能按「恢復在職」。
//   只列名冊停用約這麼多天內的帳號（帳號列 updated_at 或最後打卡在台北今天往前這麼多天內），很久以前停掉的舊帳號不列（2026-11-20 Eason「要改」）。
var STORE_OFF_SHOW_DAYS = 62;
// 離職超過 7 天的「只能看」名單 att.past_people（2026-11-22 Eason 裁示「核定過的人紀錄都要顯示在當天，跟有沒有離職應該不影響」；
//   docs/org/spec.md 15.1b）：Script Property 恰好是字串 '1' 才開（放寬性開關：沒設、空白、打錯一律當關）；關著時 ident 不出現 past_people。
var STORE_PROP_ATT_PAST = 'ATT_PAST_ON';

// ── 誰核誰（Eason 2026-10-21，docs/org/spec.md 第 15.1 節）：分「核定工時 hours」與「加班單／請假單／忘刷單 req」兩張表 ──
// 核定工時：門市／中央工廠所有打卡的人（pt ft sm fm am rdd）都由本單位店長／廠長核；店長／廠長可核自己的工時
var STORE_HOURS_UNIT_HEAD_TITLES = ['sm', 'fm'];
// 申請：門市／中央工廠計時、正職 → 本單位店長／廠長（同上）
var STORE_REQ_UNIT_HEAD_TITLES = ['sm', 'fm'];
// 申請：店長／廠長本人的申請 → 同單位這些職稱（門市＝區經理 am；中央工廠＝廚藝總監 rdd，職稱只能掛在各自單位）
var STORE_REQ_HEAD_BY_UNIT = ['am', 'rdd'];
// 申請：門市店長本人的申請也可以由該品牌辦公室的這些職稱核（區督導 osv）
var STORE_REQ_HEAD_BY_OFFICE = ['osv'];
// 區域開關開、且這家店沒有有效督導（沒劃區或區沒督導）時，店長本人的申請另外放行同品牌辦公室的這些職稱（docs/regions/spec.md 第 0 節 Q4）
var STORE_REQ_HEAD_NO_SUP_OFFICE = ['odir'];
// 申請：區經理本人的申請 → 該品牌辦公室的這些職稱（預設區督導、總監；要改只改這裡）
// 2026-11-03 執行長：區經理與督導同一層 → 區經理本人的申請只給品牌總監（不再給區督導）
var STORE_REQ_AM_OFFICE_TITLES = ['odir'];
// 申請：廚藝總監本人的申請 → 總部這些職稱（預設執行長、總經理、董事長；要改只改這裡）
var STORE_REQ_RDD_HQ_TITLES = ['ceo', 'gm', 'chair'];
// 管理部同仁 → 執行長以上（兩張表相同）
var STORE_EXEC_TITLES = ['ceo', 'gm', 'chair'];
// 總部這些主要部門的同仁（hs）改由人資主管核（兩張表相同）；這些部門的總監（hm）也不因職稱拿到考勤管理選單（Q4 B）。
//   人資主管、admin、att.extra 例外照舊可核。要加部門只改這裡。
//   2026-10-29 曾放 'fin'（財務總監不核）；2026-11-02 Eason：財務總監也要核 → 清空，財務部回到「同部門總監核」，人資主管照舊可核。
var STORE_ATT_HR_ONLY_DEPTS = [];
// 考勤管理選單（platform.att）：會核人的職稱＋責任制職稱（區督導 2026-10-21 起核品牌內店長的申請）
var STORE_ATT_GATE_TITLES = ['sm', 'fm', 'am', 'rdd', 'osv', 'odir', 'hm', 'ceo', 'gm', 'chair'];
// 排班管理選單（platform.sched，2026-10-24 Eason）：只給「能排班」的人＝店長同等職（店長、廠長、區經理）；人資主管另算，admin 是 '*'。
// 2026-12-06 主管定案：人資部同仁（主要部門 hr，任何職稱）也有（stfIsHrStaff_），營運系統依 ident.hr_sched 讓他排所有試點門市、央廚、總部（只有排班）。
// 2026-12-25 主管指示：管理部（全部職稱）比照人資部，兩個部門都含兼任（stfIsSchedAll_）。
// 不含區督導／總監／執行長以上、廚藝總監，也不含 att.extra 例外。
var STORE_SCHED_GATE_TITLES = ['sm', 'fm', 'am'];
// 2026-10-25 起另加：ladder 為 hq（總部）或 office（品牌辦公室）單位的在職同仁，且有 hq 打卡對照（總部自填排班，docs/schedule-hq/spec.md §5）。
var STORE_SCHED_GATE_LADDERS = ['hq', 'office'];
// 總部排班的打卡店別
var STORE_SELF_CLOCK = 'hq';
// 人資主管（不是 admin）可以設個別例外的兩個權限碼（spec §13.1）
var STORE_HR_GRANTABLE = ['store.void', 'att.extra', 'att.void', 'platform.bulletin'];   // 2026-11-13 加考勤作廢 att.void（docs/att-void-hr）   // 2026-10-26 加公告管理（Eason：人資也能設）
var STORE_PERM_VOID = 'store.void';
var STORE_PERM_ATT_EXTRA = 'att.extra';
// 考勤作廢（2026-11-13 Eason 開工 1A～6A，docs/att-void-hr）：只走個別例外。持有人（非 admin／人資主管、在職、身分有效）
//   ‧ident att.void_hours／att.void_req＝跟人資主管同一份工時／申請名單（全集團、不含自己）；營運系統只拿來「讀」與「作廢」，不核准、不退回、不核定工時
//   ‧有 platform.att（考勤管理選單）、platform.sched（唯讀看門市班表，2026-11-13 Eason 第 6 題 A）；沒有 platform.storeops
var STORE_PERM_ATT_VOID = 'att.void';

// ── 營運工具（platform.storeops）開放範圍（2026-12-24 主管定案）──
// 只開放給這些品牌的單位：小辛辣 mala、墨竹亭 mzt。品牌一律看 org 單位的 parent（storeOpsBrand_），不寫死單位代碼：之後新開的門市自動涵蓋；讀不到品牌＝看不到。
// 只管「營運工具」這個入口與裡面的功能；排班管理（platform.sched）、考勤管理（platform.att）不看這裡。
var STORE_OPS_BRANDS = ['mala', 'mzt'];
// 跨品牌高階職稱：總部總監、執行長、總經理、董事長（不含品牌總監 odir：odir 只看自己品牌）
var STORE_OPS_EXEC_TITLES = ['hm', 'ceo', 'gm', 'chair'];
// ssoTicket aud 'store' 的 payload.use（選填）：ops＝營運工具（要有 platform.storeops）；duty＝考勤管理、schedule＝排班管理（照舊，不另外驗）
var STORE_TICKET_USES = ['ops', 'duty', 'schedule'];

// ── 支援打卡誰來核（2026-10-26 Eason 定案，docs/att-support/spec.md §1）──
// 支援帳號：打卡帳號所在打卡店的單位清單（clkUnitsOf_）不含這位同仁的單位；總部打卡（hq）一律不算支援。
// 支援帳號的核定人（工時與申請都一樣）＝打卡店單位 S 的主管，依序取第一層有人的：
//   1. 同單位在職的店長／廠長（STORE_SUP_L1）　2. 同單位在職的區經理／廚藝總監（STORE_SUP_L2）
//   3. 門市（非 ck）：REGIONS_ON 開時負責 S 那區的在職區督導（STORE_SUP_L3_OFFICE）　4. 門市（非 ck）：S 品牌辦公室的在職總監（STORE_SUP_L4_OFFICE）
// 人資主管、admin 一律可核（不含自己）；原單位主管對支援帳號只看（att.view_people）。
var STORE_SUP_L1 = ['sm', 'fm'];
var STORE_SUP_L2 = ['am', 'rdd'];
var STORE_SUP_L3_OFFICE = ['osv'];
var STORE_SUP_L4_OFFICE = ['odir'];

// ── 值班主管本人的申請改由上層審（2026-10-28 Eason 照推薦，docs/req-upper）──
// 人物物件的 duty_units（storePeople_ 由 staff_clock.duty_mgr＋clock_stores 算出）：這位同仁是值班主管的那些打卡店 → 單位清單。
// 只影響 mode 'req'：target 是值班主管 → 計時／正職改走店長的鏈（head）；approver 在同單位也拿主管鑰匙（duty_units 含 need.unit）的一律不算。
// 人資主管、admin 照舊全可核；核定工時 hours 完全不變。

var STORE_MSG = {
  UNAUTHORIZED: '服務金鑰錯誤或未設定',
  BAD_AUD: '不支援的系統',
  TICKET_INVALID: '入場券無效或已過期',
  NO_EMP: '這個帳號沒有同仁編號',
  NO_OPS: '營運工具目前只開放小辛辣、墨竹亭的門市與品牌辦公室使用',
  BAD_INPUT: '格式錯誤',
  BUSY: '系統忙碌中，請稍後再試'
};

// ============================================================
// 1. 小工具
// ============================================================

/** 試點單位（Script Property STORE_SSO_UNITS，逗號分隔；空＝全關）→ 排序去重的陣列 */
function storePilotUnits_() {
  var raw = '';
  try { raw = PropertiesService.getScriptProperties().getProperty(STORE_PROP_PILOT) || ''; } catch (e) { raw = ''; }
  var seen = {}, out = [];
  String(raw).split(',').forEach(function (x) {
    x = String(x).trim();
    if (x && STORE_UNIT_RE.test(x) && !seen[x]) { seen[x] = true; out.push(x); }
  });
  return out.sort();
}

function storeUniqSorted_(arr) {
  var seen = {}, out = [];
  arr.forEach(function (x) { if (!seen[x]) { seen[x] = true; out.push(x); } });
  return out.sort();
}

function storeDatePart_(v) {
  var s = stfDate_(v);
  var m = /^(\d{4}-\d{2}-\d{2})/.exec(String(s));
  return m ? m[1] : '';
}

function storeKeyOk_(payload) {
  var want = PropertiesService.getScriptProperties().getProperty(STORE_PROP_SVC_KEY);
  var got = payload && typeof payload.svc_key === 'string' ? payload.svc_key : '';
  return !!want && !!got && authSafeEqual_(got, want);
}

// ============================================================
// 2. 人資主管與「誰核誰」（純函式）
// ============================================================

/** 人資部同仁＝主要部門 hr、在職（任何職稱，含人資主管）。p＝{status, dept, title}。不含兼任部門。
 *  2026-12-06 主管定案「人資部全員自動有排班」：只拿來給排班（storeSchedGate_ 的 platform.sched、ident.hr_sched），
 *  不准拿去放寬考勤核定、作廢、權限設定、個別例外等人資主管的能力（那些仍只認 stfIsHrHead_）。 */
function stfIsHrStaff_(p) {
  if (!p) return false;
  return stfStr_(p.status) === 'active' && stfStr_(p.dept) === 'hr';
}

/**
 * 排所有單位的班（ident.hr_sched、排班選單 storeSchedGate_）：在職，且主要部門或兼任部門是人資部 hr 或管理部 mgmt（任何職稱，
 * 含主要部門填管理部的董事長／執行長／總經理）。2026-12-06 主管定案人資部同仁（主要部門 hr）；2026-12-25 主管指示
 * 「人資同仁跟總監跟管理部要人資六個功能全開」＝加管理部、並含兼任部門。
 * p＝{status, dept, title, extra}；extra＝兼任欄拆開的字串陣列（storePeople_ 的 p.extra；'mgmt:hs' 這種格式，見 Staff.gs stfExtraRoles_）。
 * org＝stfReadOrg_() 結果（省略就自己讀）。兼任身分要有效（部門、職稱啟用、職稱屬總部階梯）：跟薪酬同一支 Perms.gs permExtraRoleOk_；
 * 主要部門管理部也要啟用（同 permCompute_ 的部門檢查）。
 * 只拿來給排班：考勤核定、作廢、權限設定、個別例外仍只認 stfIsHrHead_（主要部門 hr 的總監）。
 */
var STORE_SCHED_ALL_DEPTS = ['hr', 'mgmt'];   // 'mgmt'＝Staff.gs STF_MGMT_DEPT（寫字面值：Apps Script 檔案載入順序不保證 Staff.gs 先跑）
function stfIsSchedAll_(p, org) {
  if (stfIsHrStaff_(p)) return true;   // 主要部門 hr：2026-12-06 那一條，照舊只走 stfIsHrStaff_
  if (!p || stfStr_(p.status) !== 'active') return false;
  var o = org || stfReadOrg_();
  var mg = o && o.dept ? o.dept.mgmt : null;
  if (stfStr_(p.dept) === 'mgmt' && mg && mg.active !== false) return true;   // 主要部門管理部（任何職稱；部門要啟用）
  if (typeof permExtraRoleOk_ !== 'function') return false;   // 共用的有效性檢查不在＝不認兼任（往關的方向）
  return stfExtraRoles_(Array.isArray(p.extra) ? p.extra : [], stfStr_(p.title)).some(function (r) {
    return STORE_SCHED_ALL_DEPTS.indexOf(r.dept) !== -1 && permExtraRoleOk_(r, o.dept, o.title);
  });
}

/** 人資主管＝人資部（主要部門 hr）且職稱總監（hm）、在職。p＝{status, dept, title}。不含兼任部門。 */
function stfIsHrHead_(p) {
  if (!p) return false;
  return stfIsHrStaff_(p) && stfStr_(p.title) === 'hm';
}

/** 單位與職稱都存在、啟用、且職稱屬於該單位的階梯 → 回 {unit, title, ladder}，否則 null */
function storeOrgOf_(p, org) {
  if (!p) return null;
  var u = org.unit[stfStr_(p.unit)];
  var t = org.title[stfStr_(p.title)];
  if (!u || !u.active || !t || !t.active) return null;
  var ladder = u.ladder || 'store';
  if (!stfTitleFitsUnit_(org, stfStr_(p.title), stfStr_(p.unit))) return null;   // 含單位限定職稱（中央工廠沒有店長）
  return { unit: u, title: t, ladder: ladder };
}

/** p.duty_units 是不是非空陣列（值班主管） */
function storeIsDuty_(p) { return !!p && Array.isArray(p.duty_units) && p.duty_units.length > 0; }

/** p 的值班店單位是否含 unit */
function storeDutyHas_(p, unit) { return !!unit && storeIsDuty_(p) && p.duty_units.indexOf(unit) !== -1; }

/** mode 只認 'req'，其他（含省略）一律當 'hours' */
function storeAttMode_(mode) { return mode === 'req' ? 'req' : 'hours'; }

/**
 * 被核者需要什麼樣的核定人（spec §12＋docs/org/spec.md 第 15.1 節）。回 null＝不考勤（責任制職稱、資料不合規）。
 * mode：'hours' 核定工時（預設）／'req' 加班單、請假單、忘刷單。target＝{unit, dept, title}。回 {kind, unit?, brand?, dept?}：
 *   'unit'         本單位店長／廠長（hours：門市／中央工廠所有打卡的人；req：計時、正職）
 *   'head'         req 店長／廠長本人：同單位區經理（中央工廠＝廚藝總監），門市另可由該品牌辦公室區督導
 *   'brand_office' req 區經理本人：該品牌總監（2026-11-03 起不再給區督導）
 *   'hq_exec'      req 廚藝總監本人：總部執行長、總經理、董事長
 *   'office'       品牌辦公室行政／督導（同辦公室總監）
 *   'dept'         總部部門同仁（同主要部門的總監）　'mgmt' 管理部同仁（執行長以上）
 *   'hr_only'      總部 STORE_ATT_HR_ONLY_DEPTS 部門同仁（表上沒有人；只剩人資主管、admin、att.extra）
 */
function attNeedOf_(target, org, mode) {
  mode = storeAttMode_(mode);
  var o = storeOrgOf_(target, org);
  if (!o) return null;
  var title = stfStr_(target.title);
  if (STORE_NO_ATT_TITLES.indexOf(title) !== -1) return null;
  var unit = stfStr_(target.unit);
  if (o.ladder === 'store') {
    var clocks = title === 'pt' || title === 'ft' || STORE_ATT_HEAD_TITLES.indexOf(title) !== -1;
    if (!clocks) return null;
    if (mode === 'hours') return { kind: 'unit', unit: unit };
    if (title === 'pt' || title === 'ft') {
      // 值班主管兼的計時／正職：不給同店店長（也拿主管鑰匙），往上走店長的鏈
      return storeIsDuty_(target) ? { kind: 'head', unit: unit, brand: o.unit.parent } : { kind: 'unit', unit: unit };
    }
    if (STORE_REQ_UNIT_HEAD_TITLES.indexOf(title) !== -1) return { kind: 'head', unit: unit, brand: o.unit.parent };
    if (title === 'am') return { kind: 'brand_office', brand: o.unit.parent, unit: unit };   // unit：區域限區用
    if (title === 'rdd') return { kind: 'hq_exec' };
    return null;
  }
  if (o.ladder === 'office') {
    if (title === 'ofs' || title === 'osv' || title === 'oam') return { kind: 'office', unit: unit };
    return null;
  }
  if (o.ladder === 'hq') {
    if (title !== 'hs') return null;
    var dept = stfStr_(target.dept);
    var d = org.dept[dept];
    if (!d || !d.active || d.parent !== unit) return null;
    if (dept === STF_MGMT_DEPT) return { kind: 'mgmt' };
    if (STORE_ATT_HR_ONLY_DEPTS.indexOf(dept) !== -1) return { kind: 'hr_only', dept: dept };
    return { kind: 'dept', dept: dept };
  }
  return null;
}

/**
 * approver 能不能核 target（只算表格；人資主管、admin、att.extra 在 storeAttTargets_ 另外處理）。
 * approver／target＝{emp, status, unit, dept, title}；mode 同 attNeedOf_。
 * 任何人都不能核自己，唯一例外是核定工時的店長／廠長核自己（申請一律不能自己核）。
 * rctx＝區域 {on, idx}（選填，省略＝開關關）：品牌辦公室核門市店長／區經理申請時，區督導只限負責該店的區（docs/regions/spec.md 第 5 節）。
 *   head／brand_office 只在 req 模式出現，核定工時 hours 不受影響。
 *   Q4：開關開、且這家店沒有有效督導（Regions.gs regionStoreHasSupervisor_）→ head 另外放行同品牌總監（STORE_REQ_HEAD_NO_SUP_OFFICE）；
 *   開關關、或該店有有效督導 → 總監照舊不核店長。
 */
function attApproverOf_(approver, target, org, mode, rctx) {
  mode = storeAttMode_(mode);
  if (!approver || !target) return false;
  if (stfStr_(approver.status) !== 'active' || stfStr_(target.status) !== 'active') return false;
  var need = attNeedOf_(target, org, mode);
  if (!need) return false;
  var ao = storeOrgOf_(approver, org);
  if (!ao) return false;
  var title = stfStr_(approver.title);
  var aUnit = stfStr_(approver.unit);
  var sameMan = stfStr_(approver.emp) !== '' && stfStr_(approver.emp) === stfStr_(target.emp);
  // 值班主管本人的申請：同單位也拿主管鑰匙的人（含區經理）不核，往上找
  if (mode === 'req' && storeIsDuty_(target) && need.unit && storeDutyHas_(approver, need.unit)) return false;
  var heads = mode === 'hours' ? STORE_HOURS_UNIT_HEAD_TITLES : STORE_REQ_UNIT_HEAD_TITLES;
  if (need.kind === 'unit') {
    // 兼任店長（docs/att-hr-acting/spec.md §2.2）：當作該單位店長核；2026-10-30 Eason 選 A：跟店長一樣可核自己的工時，申請照舊不能核自己
    if (storeActingHas_(approver, need.unit) && (!sameMan || mode === 'hours')) return true;
    if (sameMan && mode !== 'hours') return false;
    return ao.ladder === 'store' && heads.indexOf(title) !== -1 && aUnit === need.unit;
  }
  if (sameMan) return false;
  if (need.kind === 'head') {
    if (ao.ladder === 'store') return (STORE_REQ_HEAD_BY_UNIT.indexOf(title) !== -1 && aUnit === need.unit) ||
      storeRegionHeadCovers_(approver, title, need.unit, rctx);   // 區經理當區域負責人（2026-11-03）：簽區內各店
    if (ao.ladder !== 'office' || ao.unit.parent !== need.brand) return false;
    if (STORE_REQ_HEAD_BY_OFFICE.indexOf(title) !== -1) return storeRegionCovers_(approver, title, need.unit, rctx);
    return STORE_REQ_HEAD_NO_SUP_OFFICE.indexOf(title) !== -1 && !!rctx && !!rctx.on &&
      !regionStoreHasSupervisor_(rctx.idx, need.unit);
  }
  if (need.kind === 'brand_office') return ao.ladder === 'office' && STORE_REQ_AM_OFFICE_TITLES.indexOf(title) !== -1 && ao.unit.parent === need.brand &&
    storeRegionCovers_(approver, title, need.unit, rctx);
  if (need.kind === 'hq_exec') return ao.ladder === 'hq' && STORE_REQ_RDD_HQ_TITLES.indexOf(title) !== -1;
  if (need.kind === 'office') return ao.ladder === 'office' && title === 'odir' && aUnit === need.unit;
  if (need.kind === 'dept') return (ao.ladder === 'hq' && title === 'hm' && stfStr_(approver.dept) === need.dept) ||
    (Array.isArray(approver.extra_heads) && approver.extra_heads.indexOf(need.dept) !== -1);   // 兼任總監（2026-11-02）
  if (need.kind === 'mgmt') return ao.ladder === 'hq' && STORE_EXEC_TITLES.indexOf(title) !== -1;
  return false;
}

/** p.acting_units（storePeople_ 由 Perms.gs permActingUnitsOf_ 帶入：兼任店長的單位）是否含 unit */
function storeActingHas_(p, unit) { return !!unit && !!p && Array.isArray(p.acting_units) && p.acting_units.indexOf(unit) !== -1; }

/** 區經理是這家店所屬區域的負責人（Regions.gs REG_HEAD_STORE_TITLES、regionIsHead_）；開關關＝false（只管自己那家店，照舊） */
function storeRegionHeadCovers_(approver, title, unit, rctx) {
  if (!rctx || !rctx.on || typeof REG_HEAD_STORE_TITLES === 'undefined' || REG_HEAD_STORE_TITLES.indexOf(title) === -1) return false;
  return regionIsHead_(rctx.idx, unit, approver.emp);
}

/** 區域限區（Regions.gs regionOfficeCovers_）；沒給 rctx 或開關關 → true */
function storeRegionCovers_(approver, title, unit, rctx) {
  if (!rctx || !rctx.on) return true;
  return regionOfficeCovers_({ emp: approver.emp, title: title }, unit, rctx);
}

/** 單位或職稱是空的、或代碼不存在／已停用 → true（正式資料不完整，才輪得到主店推算） */
function storeOrgIncomplete_(p, org) {
  var u = stfStr_(p.unit), t = stfStr_(p.title);
  if (!u || !t) return true;
  return !(org.unit[u] && org.unit[u].active && org.title[t] && org.title[t].active);
}

/**
 * 主店打卡推算（Eason 2026-10-18 選 A）：被核者單位或職稱不完整時，用主店打卡（home）對到的唯一一個 store 階梯單位，
 * 當作該單位 rank 1 的一般同仁。home(emp)＝{units: [單位代碼…]}（沒有主店打卡回 null）。
 * 回 {unit, title} 或 null（沒有主店、對到零個或多個單位、單位不是啟用的 store 階梯、org 沒有 rank 1 職稱）。
 */
function storeInferFromHome_(t, org, home) {
  if (!home) return null;
  var h = home(stfStr_(t.emp));
  if (!h || !h.units || h.units.length !== 1) return null;
  // 個人例外：主店是他「不算支援」的那家 → 不推算成那家的人（走 orphan，只剩人資主管／admin；2026-10-29 審查）
  if ((STORE_NOT_SUPPORT_EX[stfStr_(t.emp)] || []).indexOf(stfStr_(h.store)) !== -1) return null;
  var u = org.unit[h.units[0]];
  if (!u || !u.active || (u.ladder || 'store') !== 'store') return null;
  var title = '';
  org.list.title.forEach(function (x) {
    if (!title && x.active && x.parent === 'store' && x.rank === 1) title = x.code;
  });
  return title ? { unit: u.code, title: title } : null;
}

/**
 * 把一位同仁變成「算名單用的被核者」。回 null＝不列入；
 * 否則回 {…同仁, pilotUnits, inferred, orphan}：正式資料完整 → 原樣（pilotUnits＝[unit]）；
 * 完整但還沒開通（unclaimed／pending／rejected）→ 同完整，status 視為 active、notClaimed＝原狀態；
 * 不完整且能推算 → unit／title 換成推算值、status 視為 active、inferred＝true；
 * 不完整又推算不出 → orphan＝true（只有人資主管與 admin 看得到，pilotUnits＝主店對到的全部單位）。
 * 只處理 STORE_ATT_LIST_STATUSES（停用不列）；責任制職稱（只在有填職稱時判斷）一律不列。
 * 例外：leftCut（'yyyy-MM-dd'，storeLeftCut_；只有 storeAttLists_ 會給）＝停用但離職日 ≥ leftCut 的人照上面規則列入，多 left＝離職日。
 * 離職超過 7 天（2026-11-22）：t0.past_left===true（只有 storeLeftPastFill_ 的複本有）且離職日 < leftCut → 同上列入，多 left＝離職日、past＝true。
 */
function storeEffectiveTarget_(t0, org, home, leftCut) {
  var st = stfStr_(t0.status);
  var e = {};
  Object.keys(t0).forEach(function (k) { e[k] = t0[k]; });
  // 離職 7 天內（只有 storeAttLists_ 給 leftCut）：停用的人照原身分算、status 視為 active、e.left＝離職日（2026-11-19）
  var left = st === 'disabled' && leftCut ? storeLeftDay_(t0) : '';
  // 停用優先（2026-11-20 Eason「要改」）：離職日比台北今天還晚＝沒經過 storeLeftFill_ 換成停用那天，一律不列（不能拿未來的日子當離職日一路列下去）
  if (left && left > clkAddDays_(leftCut, STORE_LEFT_GRACE_DAYS)) left = '';
  if (left && left >= leftCut) { e.status = 'active'; e.left = left; }
  // 離職超過 7 天（2026-11-22）：只有 storeLeftPastFill_ 做出來的複本帶 past_left，原本的 people 永遠不帶 → 7 天名單、其他呼叫端完全照舊
  else if (left && t0.past_left === true && left < leftCut) { e.status = 'active'; e.left = left; e.past = true; }
  else if (STORE_ATT_LIST_STATUSES.indexOf(st) === -1) return null;
  if (!storeOrgIncomplete_(t0, org)) {
    // 還沒開通（未認領、待審、被退回）但人資已填好單位職稱：照正式資料列入、status 視為 active（同推算分支），本單位店長／廠長才核得到
    if (st !== 'active' && !e.left) { e.status = 'active'; e.notClaimed = st; }
    e.pilotUnits = [stfStr_(t0.unit)];
    return e;
  }
  if (STORE_NO_ATT_TITLES.indexOf(stfStr_(t0.title)) !== -1) return null;
  var inf = storeInferFromHome_(t0, org, home);
  if (inf) {
    e.status = 'active'; e.unit = inf.unit; e.title = inf.title; e.dept = ''; e.inferred = true; e.pilotUnits = [inf.unit];
    return e;
  }
  var h = home ? home(stfStr_(t0.emp)) : null;
  e.orphan = true; e.pilotUnits = h && h.units ? h.units.slice() : [];
  return e;
}

/** 台北今天往前 STORE_LEFT_GRACE_DAYS 天：離職日 ≥ 這天的停用同仁還列在工時名單（離職隔天＝第 1 天、第 7 天還在、第 8 天不在）。today 選填 'yyyy-MM-dd' */
function storeLeftCut_(today) {
  return clkAddDays_(today || clkTodayOf_(new Date()), -STORE_LEFT_GRACE_DAYS);
}

/** 停用同仁的離職日：left_on（storeLeftFill_ 補的）＞ last（staff last_day）；都沒有＝''（不列）。
 *  離職日在未來的停用同仁一定要先跑過 storeLeftFill_（left_on＝停用那天與離職日取早），不然會被當成還沒離職的日子一路列到離職日後 7 天。 */
function storeLeftDay_(p) {
  if (p.left_none) return '';
  var d = storeDatePart_(p.left_on) || storeDatePart_(p.last);
  return d || '';
}

/**
 * 停用同仁的「離職日」寫進 p.left_on（同一批 people 只讀一次 staff_log）：
 *  ‧last_day ≤ 台北今天 → left_on＝last_day（照舊）。
 *  ‧沒有 last_day → 用 staff_log 最近一次 disable 的日期（照舊）。
 *  ‧last_day 在未來（預約離職日、帳號先被停用）→ 停用優先：left_on＝min(last_day, 最近一次 disable 的日期)（2026-11-20 Eason「要改」：
 *    改前照列到「未來的離職日」後 7 天、那一筆 last_day 是未來的日子；改後跟沒有 last_day 一樣，從停用那天算 7 天、只准核到停用那天）。
 *    找不到停用紀錄＝不列（同「停用、沒有離職日也沒有停用紀錄」）。
 * 給了 leftCut 時，staff 列 updated_at（停用會寫）早於 leftCut 的人一定在 7 天外，不為他讀 log（left_on 直接給 updated_at 那天＝不列）；
 * 沒有需要的人就整個不讀。回 people（原陣列）。
 */
function storeLeftFill_(people, leftCut) {
  var today = leftCut ? clkAddDays_(leftCut, STORE_LEFT_GRACE_DAYS) : clkTodayOf_(new Date());
  var need = [];
  (people || []).forEach(function (p) {
    if (stfStr_(p.status) !== 'disabled') return;
    var last = storeDatePart_(p.last);
    if (last && last <= today) { p.left_on = last; return; }
    var upd = p.values ? storeDatePart_(p.values[STF_COL.updated_at]) : '';
    if (leftCut && upd && upd < leftCut) { if (last) p.left_on = upd; return; }   // 停用在 7 天以前：未來離職日的人 left_on＝那天（不列）；沒離職日的照舊不讀
    need.push(p);
  });
  if (!need.length) return people;
  var map = {};
  try {
    stfReadRows_(STF_SHEET_LOG, STF_LOG_HEADERS.length).forEach(function (r) {
      if (stfStr_(r[2]) !== 'disable') return;
      var emp = stfNormEmp_(r[1]), d = storeDatePart_(r[0]);
      if (emp && d && (!map[emp] || d > map[emp])) map[emp] = d;
    });
  } catch (e) { map = {}; }
  need.forEach(function (p) {
    if (p.left_on) return;
    var last = storeDatePart_(p.last), off = map[p.emp] || '';
    if (off) p.left_on = off;                 // 未來的離職日：停用那天（一定早於離職日）
    else if (last) p.left_none = true;        // 未來的離職日、找不到停用紀錄：不列（storeLeftDay_ 不退回去用未來的 last）
  });
  return people;
}

/** att.past_people 開關（2026-11-22）：Script Property ATT_PAST_ON 恰好是字串 '1' 才開；沒設、空白、'on'、'true'、全形、前後帶空白一律當關（填錯＝少給，不會多給） */
function storeAttPastOn_() {
  try { return PropertiesService.getScriptProperties().getProperty(STORE_PROP_ATT_PAST) === '1'; } catch (e) { return false; }
}

/**
 * 離職超過 7 天的被核者（2026-11-22，att.past_people；只在 storeAttPastOn_() 時由 storeIdent_ 呼叫）。回 {people: 新陣列, n: 這種人的人數}。
 * 新陣列跟 people 同順序：停用、離職日 < leftCut 的人換成淺複本（left_on＝離職日、past_left＝true），其他人照放原物件（當核定人用，
 * 不會進 past：storeAttLists_ opt.pastOnly 只收 t.past）。原 people 一個欄位都不改，所以 7 天名單與其他三份名單照舊。
 * 離職日跟 storeLeftFill_ 同一套：last_day ≤ 台北今天 → last_day；沒有 last_day 或在未來 → staff_log 最近一次 disable 那天（停用優先）；
 * 都沒有＝不列。差別只在不用 updated_at 省讀 log（不限期間，很久以前停用的人也要真的離職日）。
 */
function storeLeftPastFill_(people, leftCut) {
  var today = clkAddDays_(leftCut, STORE_LEFT_GRACE_DAYS);
  var map = null;
  var offDay = function (emp) {
    if (!map) {
      map = {};
      try {
        stfReadRows_(STF_SHEET_LOG, STF_LOG_HEADERS.length).forEach(function (r) {
          if (stfStr_(r[2]) !== 'disable') return;
          var e = stfNormEmp_(r[1]), d = storeDatePart_(r[0]);
          if (e && d && (!map[e] || d > map[e])) map[e] = d;
        });
      } catch (err) { map = {}; }
    }
    return map[emp] || '';
  };
  var n = 0;
  var out = (people || []).map(function (p) {
    if (stfStr_(p.status) !== 'disabled') return p;
    var last = storeDatePart_(p.last);
    var d = last && last <= today ? last : offDay(p.emp);
    if (!d || d >= leftCut) return p;   // 7 天內（或找不到離職日）：照 storeLeftFill_ 的結果，不進 past
    var c = {};
    Object.keys(p).forEach(function (k) { c[k] = p[k]; });
    delete c.left_none;
    c.left_on = d;
    c.past_left = true;
    n++;
    return c;
  });
  return { people: out, n: n };
}

/**
 * 這個人能核的人（尚未換成打卡帳號）。
 * me＝{emp, status, unit, dept, title}（admin 沒有同仁編號時 emp 為空）；flags＝{admin, hrHead, attExtra}；
 * people＝全部同仁物件陣列；home＝選填，emp → {units}（主店打卡推算用，見 storeInferFromHome_）；mode 同 attNeedOf_；rctx 同 attApproverOf_。回符合的 target 陣列。
 * 推算出來的人當作單位 rank 1 一般同仁；推算不出的 orphan 只有 admin／人資主管看得到。
 */
function storeAttTargets_(me, flags, people, org, home, mode, rctx, leftCut) {
  mode = storeAttMode_(mode);
  var out = [];
  // admin／人資主管：全部要考勤的人、不含自己；核定工時的店長／廠長例外（含自己，同 attApproverOf_）；申請一律不含自己
  var selfOk = mode === 'hours' && STORE_HOURS_UNIT_HEAD_TITLES.indexOf(stfStr_(me.title)) !== -1;
  people.forEach(function (t0) {
    var t = storeEffectiveTarget_(t0, org, home, leftCut);
    if (!t) return;
    if (!t.orphan && !attNeedOf_(t, org, mode)) return;
    var notSelf = !(stfStr_(me.emp) && stfStr_(me.emp) === stfStr_(t.emp));
    var ok = false;
    if (flags.admin || flags.hrHead) ok = notSelf || selfOk;
    else if (t.orphan) ok = false;
    else {
      ok = attApproverOf_(me, t, org, mode, rctx);
      // 值班主管本人的申請（req）：同店也是值班主管的 att.extra 例外一樣不核（docs/req-upper）
      var extraDutyBlock = mode === 'req' && storeIsDuty_(t) && storeDutyHas_(me, stfStr_(t.unit));
      if (!ok && flags.attExtra && notSelf && stfStr_(me.unit) && stfStr_(me.unit) === stfStr_(t.unit) && !extraDutyBlock) ok = true;
    }
    if (ok) out.push(t);
  });
  return out;
}

/** 「只看」可看的門市單位：org 裡存在且 active、ladder store、屬於督導／總監所在辦公室的品牌、不是央廚（osv 與 odir 共用） */
function storeViewUnitOk_(code, org, brand) {
  var u = code ? org.unit[code] : null;
  return !!(u && u.active && (u.ladder || 'store') === 'store' && brand && u.parent === brand && code !== STF_EXTRA_CK && brand !== STF_EXTRA_CK);
}

/**
 * 督導／總監「只看」考勤的門市單位代碼（純函式；docs/att-view/spec.md §2）。
 * osv（品牌辦公室區督導）→ regionIdx.bySupervisor[本人 emp] 各區的 stores 聯集（regionIdx 為 null／沒有本人＝[]）；
 * odir（品牌辦公室總監）→ 所屬品牌底下 active、ladder store、非 ck 的門市；其他職稱、非 active＝[]。回排序去重陣列。
 */
function attViewUnitsOf_(me, org, regionIdx) {
  if (!me || stfStr_(me.status) !== 'active') return [];
  var title = stfStr_(me.title);
  var o = storeOrgOf_(me, org);
  // 區經理當區域負責人（2026-11-03）：單位在門市，只看他負責的區（跟區督導同一套）
  var storeHead = !!o && o.ladder === 'store' && typeof REG_HEAD_STORE_TITLES !== 'undefined' && REG_HEAD_STORE_TITLES.indexOf(title) !== -1;
  if (!o || (o.ladder !== 'office' && !storeHead)) return [];
  var out = [];
  var brand = o.unit.parent;
  if (!brand || brand === STF_EXTRA_CK) return [];
  if (title === 'osv' || storeHead) {
    var codes = regionIdx && regionIdx.bySupervisor ? regionIdx.bySupervisor[stfStr_(me.emp)] : null;
    if (!codes || !codes.length) return [];
    codes.forEach(function (c) {
      var r = regionIdx.byRegion ? regionIdx.byRegion[c] : null;
      if (r && r.stores) r.stores.forEach(function (u) { if (storeViewUnitOk_(stfStr_(u), org, brand)) out.push(stfStr_(u)); });
    });
  } else if (title === 'odir') {
    org.list.unit.forEach(function (u) { if (storeViewUnitOk_(u.code, org, brand)) out.push(u.code); });
  } else {
    return [];
  }
  return storeUniqSorted_(out.filter(function (x) { return x; }));
}

/** 「只看」名單的被看者（尚未換成打卡帳號）：units 內、需要核定工時、非 orphan、非本人（與 storeAttTargets_ 分開，不把看混進核）。
 *  2026-10-26 起 ident 改走 storeAttLists_（同一套條件、只用在非支援帳號）；本函式留作測試對照舊算法（test 9j）。 */
function storeAttViewTargets_(me, people, org, home, units) {
  var out = [];
  if (!units || !units.length) return out;
  people.forEach(function (t0) {
    var t = storeEffectiveTarget_(t0, org, home);
    if (!t || t.orphan) return;
    if (!attNeedOf_(t, org, 'hours')) return;
    if (units.indexOf(stfStr_(t.unit)) === -1) return;
    if (stfStr_(me.emp) && stfStr_(me.emp) === stfStr_(t.emp)) return;
    out.push(t);
  });
  return out;
}

// ── 支援打卡：依「每一個打卡帳號所在的店」算名單（純函式，2026-10-26 docs/att-support/spec.md） ──

/** 兩個陣列有沒有交集 */
function storeAnyIn_(arr, set) {
  for (var i = 0; i < arr.length; i++) if (set.indexOf(arr[i]) !== -1) return true;
  return false;
}

/**
 * 這個打卡帳號算不算支援（spec §1）。t＝storeEffectiveTarget_ 的結果；units＝打卡店的 clkUnitsOf_。
 * orphan 的人、總部打卡 hq、打卡店沒有填單位（或不在 clock_stores）、品牌辦公室同仁（給了 org 時）→ 不算（照舊）；推算者 2026-10-30 起套本規則。
 */
function storeAttIsSupport_(t, storeCode, units, org) {
  // 2026-10-30 Eason 照推薦：推算者（inferred，單位＝主店推算出來的）到非主店打卡也套支援規則——由打卡店店長→區經理…核，主店主管只看；orphan 照舊不算
  if (!t || t.orphan) return false;
  if (storeCode === STORE_SELF_CLOCK) return false;
  if ((STORE_NOT_SUPPORT_EX[stfStr_(t.emp)] || []).indexOf(stfStr_(storeCode)) !== -1) return false;   // 個人例外：在這家打卡不算支援
  // 2026-10-26 Eason：品牌辦公室同仁（區督導、行政、區經理 oam）到門市打卡不算支援，照原規則由辦公室總監核（不讓店長核督導）
  var tu = org && org.unit ? org.unit[stfStr_(t.unit)] : null;
  if (tu && tu.ladder === 'office') return false;
  // 總部同仁（含財務部）到門市打卡＝支援：工時由該店主管核；申請照原身分（storeAttLists_ 的 reqByHome，2026-10-29 Eason）
  if (!units || !units.length) return false;
  return units.indexOf(stfStr_(t.unit)) === -1;
}

/** 個人例外：這些人在指定的打卡店上班不算支援（工時、申請都照原身分核；薪資歸原單位）。{emp: [store_code…]}
 *  2026-10-29 Eason：財務部一位同仁固定在央廚上班，不算支援、薪水算總部 → 工時與申請都由人資主管核，央廚主管看不到也核不了。 */
var STORE_NOT_SUPPORT_EX = { DZY027: ['cf'] };

/** 對象所屬單位是總部（hq 階梯）→ true（支援帳號的申請照原身分簽，storeAttLists_） */
function storeIsHqTarget_(t, org) {
  var u = t && org && org.unit ? org.unit[stfStr_(t.unit)] : null;
  return !!(u && u.ladder === 'hq');
}

/**
 * 打卡端保護名單（給 Mac mini 同步員，經 clockUpperEmps_ 帶出；2026-10-29）：每店 → emp_id
 *   dept：不在本人單位打卡的帳號（a.away：支援、品牌辦公室同仁在門市；2026-11-04 起不只總部同仁）——申請照原身分簽，打卡店值班核定頁不能審（REQ_DEPT_EMPS）。
 *   home：STORE_NOT_SUPPORT_EX 指定的人在指定店的帳號——不算支援，打卡店值班核定頁看不到、核不了（REQ_HOME_EMPS）。
 * home 不看推算與否（認領還在待確認的人也要擋）。回 { dept:{store:[…]}, home:{store:[…]} }。
 */
function storeClockGuardLists_(people, org, maps, storeUnits) {
  var dept = {}, home = {};
  var add = function (o, c, id) { if (!id) return; (o[c] = o[c] || []); if (o[c].indexOf(id) === -1) o[c].push(id); };
  (maps || []).forEach(function (m) {
    if (m.state !== 'confirmed' || m.roster_active === 'FALSE') return;
    if ((STORE_NOT_SUPPORT_EX[stfStr_(m.emp_no)] || []).indexOf(stfStr_(m.store_code)) !== -1) add(home, m.store_code, stfStr_(m.emp_id));
  });
  storeAttAccounts_(people, org, null, maps || [], storeUnits || {}).forEach(function (a) {
    if (a.away) add(dept, a.m.store_code, stfStr_(a.m.emp_id));   // 2026-11-04：所有不在本人單位打卡的帳號，申請都回原單位上層
  });
  return { dept: dept, home: home };
}

/** 單位顯示名稱（同 att.view@ 的「品牌 單位」，例「麻的小辛辣 新竹光復」；央廚與已含品牌名的不加；查不到＝代碼）。Perms.gs 沒載入時只給單位名稱 */
function storeUnitLabel_(unit, org) {
  if (!unit) return '';
  if (typeof permAttViewLabel_ === 'function') return permAttViewLabel_(unit, org);
  var u = org && org.unit ? org.unit[unit] : null;
  return (u && stfStr_(u.name)) || unit;
}

/**
 * 全部打卡帳號（staff_clock state=confirmed、roster_active 不是 FALSE），依 people 順序、maps 順序：
 * [{t, m, units, support, homeUnit?, homeName?}]（homeUnit／homeName 只在支援帳號：本人單位代碼與顯示名稱，2026-10-26 營運系統「支援」標示）；t＝storeEffectiveTarget_（null 的人整個略過），units＝打卡店的單位清單（storeUnits[store_code]，沒有＝[]）。
 * leftCut（選填，storeAttLists_ 才給）：離職 7 天內的人也列（t.left），他名冊已停用的帳號也算（最後打卡在離職日前 62 天內）；
 *   人還在職、帳號被店端設成離職（名冊停用）的也列，標 off＝true（帳號列 updated_at 或最後打卡在台北今天往前 STORE_OFF_SHOW_DAYS 天內；2026-11-20）。
 */
function storeAttAccounts_(people, org, home, maps, storeUnits, leftCut) {
  var pilot = null;   // 推算者的支援判斷才需要，延後讀
  var byEmp = {};
  var offCut = leftCut ? clkAddDays_(leftCut, STORE_LEFT_GRACE_DAYS - STORE_OFF_SHOW_DAYS) : '';   // 台北今天往前 STORE_OFF_SHOW_DAYS 天
  (maps || []).forEach(function (m) {
    if (m.state !== 'confirmed') return;
    if (m.roster_active === 'FALSE' && !leftCut) return;   // 名冊停用的帳號只有離職 7 天內的人、或在職者被店端設離職的帳號可能用到（下面再看）
    (byEmp[m.emp_no] = byEmp[m.emp_no] || []).push(m);
  });
  var out = [];
  people.forEach(function (t0) {
    var t = storeEffectiveTarget_(t0, org, home, leftCut);
    if (!t) return;
    (byEmp[t.emp] || []).forEach(function (m) {
      // 名冊已停用（roster_active=FALSE）：只有離職 7 天內的人、而且最後一次打卡在離職日前 STORE_LEFT_PUNCH_BACK_DAYS 天內（或沒紀錄）才列（2026-11-19）
      //   att.past_people（離職超過 7 天，t.left＋t.past）也走這一行：界線是「離職日往前 62 天」，不是「台北今天往前 62 天」（在職者被設離職的 offCut），
      //   所以離職很久、打卡帳號早就停用的人照樣列（只看他離職前那段的帳號）。這比「假設他還在職」看得寬，是刻意的：
      //   2026-11-23 Eason 裁示「打卡帳號停用超過二個月的人在系統也要顯示，同仁端在 LINE 上面不顯示」（交叉審查擋項 1 的答案）。
      //   只影響「看」：past_people 在營運系統只放行讀取，寫入只有 can_approve 的人核「還沒核定」的日子（見 storeIdent_）。
      var off = false;
      if (m.roster_active === 'FALSE') {
        if (t.left) { if (m.last_punch && m.last_punch < clkAddDays_(t.left, -STORE_LEFT_PUNCH_BACK_DAYS)) return; }
        else if (offCut && ((m.last_punch && m.last_punch >= offCut) || storeDatePart_(m.updated_at) >= offCut)) off = true;   // 在職、帳號被店端設離職（2026-11-20）
        else return;
      }
      // 只認 org 裡 active 的 store 階梯單位（2026-10-26 Fable 審查 1：打錯或停用的 unit_code 當成沒填＝不算支援，免得沒有店端核定人、原主管又被降成只看）
      var units = ((storeUnits && storeUnits[m.store_code]) || []).filter(function (c) {
        var u = org.unit[c]; return !!(u && u.active && (u.ladder || 'store') === 'store');
      });
      var support = storeAttIsSupport_(t, m.store_code, units, org);
      // 推算者（inferred）：只有打卡店在試點才走支援規則（2026-10-30 對抗驗證）；非試點店維持改規則前的行為（不當支援，主店店長靠 pilotUnits 照舊核、人資主管／admin 看得到）
      if (support && t.inferred) { if (pilot === null) pilot = storePilotUnits_(); support = storeAnyIn_(units, pilot); }
      var a = { t: t, m: m, units: units, support: support, off: off,
                ex: (STORE_NOT_SUPPORT_EX[stfStr_(t.emp)] || []).indexOf(stfStr_(m.store_code)) !== -1 };   // 個人例外（不算支援）
      // 不在本人單位打卡（2026-11-04）：支援帳號，或品牌辦公室同仁在門市打卡——工時跟打卡店、申請回原單位；營運系統標「支援（原單位）」
      a.away = !a.ex && !t.orphan && units.length > 0 && units.indexOf(stfStr_(t.unit)) === -1;
      if (a.support || a.away) { a.homeUnit = stfStr_(t.unit); a.homeName = storeUnitLabel_(a.homeUnit, org); }
      // 個人例外的帳號：姓名旁標歸屬（總部同仁標「總部」），總部同仁另給 homeClock＝hq，營運系統在總部那組放捷徑卡（2026-11-01 Eason 選 A）
      if (a.ex && !t.orphan && !t.inferred) {
        var hqT = storeIsHqTarget_(t, org);
        a.homeTag = hqT ? '總部' : storeUnitLabel_(stfStr_(t.unit), org);
        if (hqT) a.homeClock = STORE_SELF_CLOCK;
      }
      out.push(a);
    });
  });
  return out;
}

/**
 * 支援帳號的核定人（不含人資主管、admin、att.extra）：回 {emp: true}。units＝打卡店單位清單（只取 org 裡 active 的 store 階梯）。
 * 多單位的店：每一層把所有單位的人合起來看，取第一層有人的那層（不逐單位各自往上找）。
 * excludeEmp（選填）：把這個同仁編號剔出候選（被核者本人）。
 * excludeDuty（選填，值班主管本人的 req 申請用）：店長／廠長層整層跳過（值班主管的單不給店長）；打卡店單位的值班主管（duty_units 含任一 units）先剔除，再取第一層有人的那層。
 * people 只認 status=active、單位職稱合法（storeOrgOf_）、有同仁編號的人；推算出來的人不當核定人。
 */
function storeSupportApprovers_(units, people, org, rctx, excludeDuty, excludeEmp) {
  var su = units.filter(function (c) { var u = org.unit[c]; return !!(u && u.active && (u.ladder || 'store') === 'store'); });
  var out = {};
  if (!su.length) return out;
  var cand = [];
  people.forEach(function (p) {
    if (stfStr_(p.status) !== 'active' || !stfStr_(p.emp)) return;
    if (excludeEmp && stfStr_(p.emp) === excludeEmp) return;   // 被核者本人（例：兼任店長自己到兼任店支援）不算，免得第 1 層只有他、往上找不到人（Fable 審查中 2）
    var o = storeOrgOf_(p, org);
    if (o && excludeDuty && su.some(function (c) { return storeDutyHas_(p, c); })) return;   // 值班主管本人的申請：打卡店單位的值班主管不核
    if (o) cand.push({ emp: stfStr_(p.emp), title: stfStr_(p.title), unit: stfStr_(p.unit), ladder: o.ladder, brand: o.unit.parent, acting: p.acting_units || [] });
  });
  var shops = su.filter(function (c) { return c !== STF_EXTRA_CK && org.unit[c].parent !== STF_EXTRA_CK; });   // 第 3、4 層只給門市（央廚沒有督導／總監這兩層）
  var layers = [
    function (c) {   // excludeDuty（對象是值班主管）：店長層整層跳過；兼任店長算這一層（Eason 2026-10-29 Q2 A）
      if (excludeDuty) return false;
      if (c.ladder === 'store' && STORE_SUP_L1.indexOf(c.title) !== -1 && su.indexOf(c.unit) !== -1) return true;
      return c.acting.some(function (u) { return su.indexOf(u) !== -1; });
    },
    function (c) { return c.ladder === 'store' && STORE_SUP_L2.indexOf(c.title) !== -1 && su.indexOf(c.unit) !== -1; },
    function (c) {
      // 區經理當區域負責人（2026-11-03）：跟該區督導同一層
      if (c.ladder === 'store' && shops.some(function (u) { return storeRegionHeadCovers_(c, c.title, u, rctx); })) return true;
      if (!rctx || !rctx.on || c.ladder !== 'office' || STORE_SUP_L3_OFFICE.indexOf(c.title) === -1) return false;
      return shops.some(function (u) { return org.unit[u].parent === c.brand && regionOfficeCovers_({ emp: c.emp, title: c.title }, u, rctx); });
    },
    function (c) {
      if (c.ladder !== 'office' || STORE_SUP_L4_OFFICE.indexOf(c.title) === -1) return false;
      return shops.some(function (u) { return org.unit[u].parent === c.brand; });
    }
  ];
  for (var i = 0; i < layers.length; i++) {
    var hit = cand.filter(layers[i]);
    if (hit.length) { hit.forEach(function (c) { out[c.emp] = true; }); return out; }
  }
  return out;
}

/**
 * 打卡單位的店長層（2026-11-04 工時／忘刷單依打卡單位核）：units 任一單位的在職店長／廠長（STORE_SUP_L1，store 階梯）或兼任店長，回 {emp: true}。
 * 本人也算（店長核自己的工時與忘刷單）；只認 status=active、身分有效（storeOrgOf_）、有同仁編號的人。
 */
function storeClockHeads_(units, people, org) {
  var out = {};
  (people || []).forEach(function (p) {
    if (stfStr_(p.status) !== 'active' || !stfStr_(p.emp)) return;
    var o = storeOrgOf_(p, org);
    if (!o) return;
    var head = o.ladder === 'store' && STORE_SUP_L1.indexOf(stfStr_(p.title)) !== -1 && units.indexOf(stfStr_(p.unit)) !== -1;
    if (head || (p.acting_units || []).some(function (u) { return units.indexOf(u) !== -1; })) out[stfStr_(p.emp)] = true;
  });
  return out;
}

/**
 * 打卡帳號 → 契約的一筆 {clock, emp_id, sub, name}；同一份名單以 clock|emp_id 去重，最後依 clock、emp_id 排序。
 * 支援帳號多三個選填欄位 support:true、home_unit（本人單位代碼）、home_unit_name（例「麻的小辛辣 新竹光復」），營運系統在名字旁標「支援（…）」；非支援帳號形狀不變。
 * 個人例外（STORE_NOT_SUPPORT_EX）帳號多 home_tag（例「總部」）；總部同仁再多 home_clock＝'hq'（營運系統總部那組的捷徑卡用）。
 */
function storeAttListAdd_(list, a) {
  var k = a.m.store_code + '|' + a.m.emp_id;
  if (list.seen[k]) return;
  list.seen[k] = true;
  var row = { clock: a.m.store_code, emp_id: a.m.emp_id, sub: a.t.emp, name: a.t.name };
  if (a.t.left) row.last_day = a.t.left;   // 離職 7 天內（2026-11-19）：營運系統只准核到這天
  if (a.support || a.away) { row.support = true; row.home_unit = a.homeUnit || ''; row.home_unit_name = a.homeName || ''; }
  if (a.homeTag) { row.home_tag = a.homeTag; if (a.homeClock) row.home_clock = a.homeClock; }
  list.rows.push(row);
}
function storeAttListOut_(list) {
  return list.rows.sort(function (a, b) {
    if (a.clock !== b.clock) return a.clock < b.clock ? -1 : 1;
    return a.emp_id < b.emp_id ? -1 : (a.emp_id > b.emp_id ? 1 : 0);
  });
}

/** att.past_people 收尾（2026-11-22）：rows 以 clock|emp_id 去重（先到先留）、拿掉已在 skipLists（people、void_hours）裡的帳號，依 clock、emp_id 排序 */
function storeAttPastRows_(rows, skipLists) {
  var skip = {};
  (skipLists || []).forEach(function (arr) { (arr || []).forEach(function (r) { skip[r.clock + '|' + r.emp_id] = true; }); });
  var list = { seen: {}, rows: [] };
  (rows || []).forEach(function (r) {
    var k = r.clock + '|' + r.emp_id;
    if (skip[k] || list.seen[k]) return;
    list.seen[k] = true;
    list.rows.push(r);
  });
  return storeAttListOut_(list);
}

/**
 * ident 的三份考勤名單（純函式；2026-10-26 起依「每一個打卡帳號所在的店」算，docs/att-support/spec.md）。
 * me／flags／people／org／home／rctx 同 storeAttTargets_；maps＝clkMaps_()；storeUnits＝{打卡店代碼: clkUnitsOf_}；pilot＝試點單位陣列。
 * opt＝{viewUnits: 督導／總監只看的單位（attViewUnitsOf_，呼叫端只在 REGIONS_ON 且非 admin／人資主管才給），
 *       exViewUnits: 指定門市只看考勤 att.view@<單位> 的單位（呼叫端只在非 admin／人資主管才給）, origView: 原單位主管只看支援帳號（預設 true）}。
 * 回 {people, req_people, view_people}，每份都是 {clock, emp_id, sub, name}（支援帳號另加 support／home_unit／home_unit_name）、依 clock、emp_id 排序。
 *
 * 非支援帳號：完全照舊（人在 storeAttTargets_ 名單內、人所屬單位在試點 → 他所有非支援帳號；只看＝人所屬單位在 viewUnits）。
 * 支援帳號（storeAttIsSupport_）：試點看打卡店單位；核定＝storeSupportApprovers_ 那層、人資主管、admin、att.extra（打卡店單位＝我的單位）；
 *   不核自己的支援帳號，唯一例外：兼任店長自己在兼任店的支援帳號，工時可以自己核（2026-10-30 Eason 選 A；申請照舊不行）；
 *   原本（以人為單位）能核這個人、但核不到這個帳號的人 → 只看；督導／總監只看看打卡店單位。
 * 指定門市只看（exViewUnits）：打卡店單位在清單內、且在試點的全部帳號（帳號主人要核工時、非 orphan、非本人）。
 * opt.leftCut（storeLeftCut_）：停用、離職日 ≥ leftCut 的人照原本會核他的人列進工時名單（那一筆多 last_day），申請、只看名單不列（2026-11-19）。
 * opt.pastOnly（2026-11-22，people 要先過 storeLeftPastFill_）：只收離職超過 7 天的人（t.past），回傳的 people＝att.past_people（同一條 apprH 判斷）。
 */
function storeAttLists_(me, flags, people, org, home, maps, storeUnits, rctx, pilot, opt) {
  opt = opt || {};
  flags = flags || {};
  var L = { hours: { seen: {}, rows: [] }, req: { seen: {}, rows: [] }, view: { seen: {}, rows: [] } };
  var done = function () { return { people: storeAttListOut_(L.hours), req_people: storeAttListOut_(L.req), view_people: storeAttListOut_(L.view) }; };
  if (!pilot || !pilot.length) return done();
  var viewUnits = opt.viewUnits || [];
  var exViewUnits = opt.exViewUnits || [];
  var origView = opt.origView !== false;
  var empSet = function (arr) { var o = {}; arr.forEach(function (t) { o[t.emp] = true; }); return o; };
  var leftCut = opt.leftCut || '';   // 離職 7 天內（2026-11-19）：只進工時名單（apprH），申請、只看都不列
  var hrsT = empSet(storeAttTargets_(me, flags, people, org, home, 'hours', rctx, leftCut));
  var reqT = empSet(storeAttTargets_(me, flags, people, org, home, 'req', rctx, leftCut));
  var myEmp = stfStr_(me.emp), myUnit = stfStr_(me.unit);
  var headCache = {};
  storeAttAccounts_(people, org, home, maps, storeUnits, leftCut).forEach(function (a) {
    var t = a.t;
    if (opt.pastOnly && !t.past) return;   // att.past_people（2026-11-22）：只收離職超過 7 天的人；他們 t.left 有值，下面申請、只看本來就不列，只會進工時那份
    // att.left_req（2026-11-23 Eason「離職前送出、還沒審的單，原本有權審的主管可以繼續審」）：只收離職的人（t.left，含 7 天內與 past），
    //   照在職時同一條申請名單判斷（reqT／attNeedOf_ req／orphan 給人資主管與 admin）放進 L.req；工時、只看照常算但呼叫端不用。被店端設離職的帳號（a.off）不收。
    if (opt.leftReqOnly) {
      if (!t.left || a.off) return;
      // 2026-11-23 Codex 第三輪擋項 B：left_req 不能比在職時的申請名單寬。在職時名冊停用（roster_active=FALSE）的帳號一律不在申請名單（近期停用標 off、更早的整個不列），
      //   storeAttAccounts_ 對離職的人卻照「最後打卡在離職日前 62 天內」放回來（那是工時那兩份 people／past_people 的規則：主管裁示停用也顯示、可核，不收緊）。
      //   這裡只對 left_req 再擋一次：名冊停用、而且對照列 updated_at（停用時寫入，同 off 判斷用的欄位）的日期早於離職日或空白＝在職時就停用＝不列；
      //   updated_at 在離職日（含）以後＝離職時／之後才停用（每晚對帳的停用單、名冊同步）＝照列。名冊在職（TRUE／空白）照舊。
      if (a.m.roster_active === 'FALSE' && !(storeDatePart_(a.m.updated_at) >= t.left)) return;
      var lrClock = storeAnyIn_(a.units, pilot), lrPHome = storeAnyIn_(t.pilotUnits || [t.unit], pilot) || (a.ex && lrClock);
      var lrByClock = a.units.length > 0 && !a.ex && !t.orphan && (lrClock || a.support);
      var lrAcct = lrByClock ? lrClock : lrPHome;
      var lrOrphan = false;
      if (t.orphan && (flags.admin || flags.hrHead)) {
        var lrCu = ((storeUnits && storeUnits[a.m.store_code]) || []).filter(function (c) { var u = org.unit[c]; return !!(u && u.active && ((u.ladder || 'store') === 'store' || u.ladder === 'hq')); });
        lrOrphan = lrPHome || storeAnyIn_(lrCu, pilot);
      }
      if ((lrAcct && reqT[t.emp] && !t.orphan && attNeedOf_(t, org, 'req')) || (lrOrphan && reqT[t.emp])) storeAttListAdd_(L.req, a);
      return;
    }
    var self = !!myEmp && myEmp === stfStr_(t.emp);
    var needH = !t.orphan && !!attNeedOf_(t, org, 'hours');
    var viewable = needH && !self && !t.left && !a.off;   // 只看名單的共同條件（同 storeAttViewTargets_）；離職的人、被設離職的帳號不進只看
    // 2026-11-04 Eason：在門市／央廚打卡（打卡店有 store 階梯單位）＝工時與忘刷單一律由打卡單位的店長／廠長／兼任店長核（薪資跟打卡門市請款），
    //   不管本人職稱；店長本人也核自己的。總部打卡、個人例外（STORE_NOT_SUPPORT_EX）照原身分（attApproverOf_ hours）。
    //   加班單、假單、出差單一律照本人原單位的上層（reqT＝attApproverOf_ req），不看在哪裡打卡。忘刷單跟工時名單走（營運系統依申請種類分）。
    var pClock = storeAnyIn_(a.units, pilot);
    // 推算不出的人（orphan）照舊只給人資主管／admin；打卡店不在試點時，非支援帳號（推算者、品牌辦公室同仁）照原身分（同 10-30 對抗驗證：不讓帳號從所有人名單消失）
    var byClock = a.units.length > 0 && !a.ex && !t.orphan && (pClock || a.support);
    var pHome = storeAnyIn_(t.pilotUnits || [t.unit], pilot) || (a.ex && pClock);   // 個人例外的帳號：打卡店在試點也算（2026-10-29 審查低 3）
    // 推算不出單位的人（orphan：單位或職稱空白／停用、又沒有可推算的主店）一律給人資主管與 admin 核工時＋申請（2026-11-19 Eason，考勤驗收 11-10 不符 6；
    //   取代 2026-11-15 C1-1 只補「有單位沒職稱」那一種）：主店對到的單位在試點（pHome），或這個打卡帳號的店（門市、央廚或總部）在試點就列。
    //   包含「單位空白、主店打卡在總部」（原本申請名單沒有）與「單位空白、只有支援打卡帳號」（原本兩份都沒有）。其他身分不受影響（orphan 不在他們的 hrsT／reqT）。
    var hrOrphan = false;
    if (t.orphan && (flags.admin || flags.hrHead)) {
      var cu = ((storeUnits && storeUnits[a.m.store_code]) || []).filter(function (c) { var u = org.unit[c]; return !!(u && u.active && ((u.ladder || 'store') === 'store' || u.ladder === 'hq')); });
      hrOrphan = pHome || storeAnyIn_(cu, pilot);
    }
    var apprH;
    if (byClock) {
      // 多單位共用的打卡店：在本人單位打卡只看本人單位的店長（不讓同店別單位店長核），不在本人單位才看打卡店全部單位
      var hu = a.away ? a.units : [stfStr_(t.unit)];
      var key = hu.join(',');
      if (!headCache[key]) headCache[key] = storeClockHeads_(hu, people, org);
      var extra = !!flags.attExtra && !!myUnit && (a.away ? a.units : [stfStr_(t.unit)]).indexOf(myUnit) !== -1 && !self;
      apprH = pClock && needH && (((flags.admin || flags.hrHead) && !self) || extra || (!!myEmp && !!headCache[key][myEmp]));
    } else {
      apprH = (pHome || hrOrphan) && !!hrsT[t.emp];   // 同 10-26 前：人資主管／admin 也看得到不推算的人（hrsT 已含）
    }
    if (apprH) storeAttListAdd_(L.hours, a);
    // 申請資料存在打卡店那邊：門市／央廚打卡要打卡店在試點才列（營運系統才讀得到），總部打卡與個人例外看本人
    var pAcct = byClock ? pClock : pHome;
    if (t.left || a.off) { /* 離職 7 天內：只補核工時，申請不列（2026-11-19）；在職者被店端設離職的帳號同（2026-11-20：只為了同仁異動找得到、能恢復） */ }
    else if (pAcct && reqT[t.emp] && !t.orphan && attNeedOf_(t, org, 'req')) storeAttListAdd_(L.req, a);
    else if (hrOrphan && reqT[t.emp]) storeAttListAdd_(L.req, a);   // orphan 的申請只有人資主管／admin 核得到（reqT 已不含本人）
    if (viewable && pAcct) {
      // 督導／總監只看：在本人單位打卡看本人單位、不在本人單位看打卡店單位（同舊規則）；
      // 原本照身分能核工時、改規則後核不到這個帳號的人（例：督導到門市打卡時的總監、支援同仁的原單位店長）→ 只看
      var viewHit = a.away ? storeAnyIn_(a.units, viewUnits) : viewUnits.indexOf(stfStr_(t.unit)) !== -1;
      if (viewHit || (!apprH && origView && hrsT[t.emp])) storeAttListAdd_(L.view, a);
    }
    // 指定門市只看考勤（att.view@<單位>）：打卡店單位＝該單位（且在試點），支援與否都算
    if (viewable && exViewUnits.length && !L.hours.seen[a.m.store_code + '|' + a.m.emp_id]) {
      // a.units 只留 store 階梯（支援判斷用）；總部打卡店的 dzy-hq 另外從 storeUnits 補回來（2026-11-03 總部也能設只看）
      var hqU = ((storeUnits && storeUnits[a.m.store_code]) || []).filter(function (c) { var u = org.unit[c]; return !!(u && u.active && u.ladder === 'hq'); });
      var hitU = a.units.concat(hqU).filter(function (u) { return exViewUnits.indexOf(u) !== -1 && pilot.indexOf(u) !== -1; });
      if (hitU.length) storeAttListAdd_(L.view, a);
    }
  });
  return done();
}

/**
 * 找不到上層的值班主管（純函式；docs/req-upper，首頁提醒用）。
 * 值班主管（duty_units 非空）且在職、要考勤，但「依表」（req 模式，不計人資主管／admin）找不到任何在職核准人：
 * 本單位那一條 attApproverOf_ 全沒人，或他有支援帳號（storeAttIsSupport_）而該打卡店單位照支援規則（剔除值班主管）沒人。
 * people／org／rctx 同 storeAttTargets_；maps／storeUnits 同 storeAttLists_。回 [{emp, name, unit}]（依 emp 排序）。
 */
function storeUpperGaps_(people, org, rctx, maps, storeUnits) {
  var out = [];
  var acct = {};
  storeAttAccounts_(people, org, null, maps || [], storeUnits || {}).forEach(function (a) {
    if (a.away) (acct[a.t.emp] = acct[a.t.emp] || []).push(a);
  });
  people.forEach(function (t) {
    if (!storeIsDuty_(t) || stfStr_(t.status) !== 'active' || !stfStr_(t.emp)) return;
    var needR = attNeedOf_(t, org, 'req');
    if (!needR || needR.kind === 'hr_only') return;   // 人資核的部門：表上本來就沒人，不算缺上層（Fable 審查低 4）
    // 2026-11-04：申請一律照本人原單位的上層（不看打卡店），所以只看表上有沒有人
    var gap = !people.some(function (ap) { return attApproverOf_(ap, t, org, 'req', rctx); });
    if (gap) out.push({ emp: t.emp, name: stfStr_(t.name), unit: stfStr_(t.unit) });
  });
  // 不在本人單位打卡的同仁（非值班主管）：申請照原身分，但原單位那條表上已沒有在職核定人（例：部門主管停用）→ 也提醒（2026-10-29 審查低 2；2026-11-04 擴大到全部）
  var listed = {}; out.forEach(function (x) { listed[x.emp] = true; });
  people.forEach(function (t) {
    if (listed[t.emp] || storeIsDuty_(t) || stfStr_(t.status) !== 'active' || !stfStr_(t.emp)) return;
    if (!(acct[t.emp] || []).length) return;   // 2026-11-04：不只總部同仁，不在本人單位打卡的都算
    var needR = attNeedOf_(t, org, 'req');
    if (!needR || needR.kind === 'hr_only') return;
    if (!people.some(function (ap) { return attApproverOf_(ap, t, org, 'req', rctx); })) out.push({ emp: t.emp, name: stfStr_(t.name), unit: stfStr_(t.unit) });
  });
  return out.sort(function (a, b) { return a.emp < b.emp ? -1 : (a.emp > b.emp ? 1 : 0); });
}

/**
 * 工時找不到核定人的同仁（2026-10-30 Eason 照推薦；attUpperGaps.hours_items）：在職、身分有效（storeOrgOf_）、要核工時（attNeedOf_ hours 非 null、非 hr_only）、
 * 有生效打卡帳號；非支援帳號看表上有沒有人能核（attApproverOf_ hours，店長核自己算有），支援帳號看打卡店四層（storeSupportApprovers_）有沒有人。
 * 除人資主管／admin 外沒人能核就列（例：共用打卡店的另一單位沒店長、沒總監的辦公室）。推算／orphan 的人不算（另有「沒有對照」提醒）。
 * 回 [{emp, name, unit}]，依 emp 排序。
 */
function storeHoursGaps_(people, org, rctx, maps, storeUnits) {
  var out = [];
  var acct = {};
  storeAttAccounts_(people, org, null, maps || [], storeUnits || {}).forEach(function (a) { (acct[a.t.emp] = acct[a.t.emp] || []).push(a); });
  // att.extra（額外考勤核定，只走個別例外）持有人：在職、身分有效，核「被核者單位＝自己單位」（支援帳號看打卡店單位），不核自己（對抗驗證 2026-10-30）
  var extraEmps = typeof permAttExtraEmps_ === 'function' ? permAttExtraEmps_() : {};
  var extraHolders = people.filter(function (p) { return extraEmps[stfStr_(p.emp).toUpperCase()] && stfStr_(p.status) === 'active' && !!storeOrgOf_(p, org); });
  var pilotG = storePilotUnits_();
  var extraCovers = function (units, selfEmp) { return extraHolders.some(function (h) { return stfStr_(h.emp) !== selfEmp && units.indexOf(stfStr_(h.unit)) !== -1; }); };
  people.forEach(function (t) {
    if (stfStr_(t.status) !== 'active' || !stfStr_(t.emp)) return;
    if (!storeOrgOf_(t, org)) return;
    var need = attNeedOf_(t, org, 'hours');
    if (!need || need.kind === 'hr_only') return;
    var list = acct[t.emp] || [];
    if (!list.length) return;
    var gap = false;
    list.forEach(function (a) {
      if (a.units.length && !a.ex && !a.t.orphan && (a.support || storeAnyIn_(a.units, pilotG))) {   // 同 storeAttLists_ 的 byClock
        // 2026-11-04：在門市／央廚打卡＝打卡單位的店長／廠長／兼任店長核（本人是店長也算有人）
        var hu = a.away ? a.units : [stfStr_(t.unit)];
        if (!Object.keys(storeClockHeads_(hu, people, org)).length && !extraCovers(hu, stfStr_(t.emp))) gap = true;
      } else if (!people.some(function (ap) { return attApproverOf_(ap, t, org, 'hours', rctx); }) && !extraCovers([stfStr_(t.unit)], stfStr_(t.emp))) gap = true;
    });
    if (gap) out.push({ emp: t.emp, name: stfStr_(t.name), unit: stfStr_(t.unit) });
  });
  return out.sort(function (a, b) { return a.emp < b.emp ? -1 : (a.emp > b.emp ? 1 : 0); });
}

/**
 * 讀取 action attUpperGaps（docs/req-upper）：只有「有 platform.att 且是人資主管或 admin」的人看得到，其他一律回空。
 * 回 { ok:true, data:{ items:[{emp, name, unit_name}], unmapped:[{store_code, emp_id, reason:'unmapped'}], hours_items:[{emp, name, unit_name}] } }；unit_name＝單位顯示名稱。
 * hours_items＝工時找不到核定人的同仁（storeHoursGaps_，2026-10-30）；同一支讀取 action，dryrun READ_ACTIONS／minikit readActions 不用改。
 */
function handleAttUpperGaps_(token) {
  var me = handleMe_(token);
  if (!me.ok) return me;
  var empty = { ok: true, data: { items: [] } };
  if (!hasPerm_(me.data.perms, 'platform.att')) return empty;
  var admin = String(me.data.user.role) === 'admin';
  var hr = false;
  if (!admin) {
    var self = stfFindByUserId_(me.data.user.id);
    hr = !!self && stfIsHrHead_({ status: stfStr_(self.values[STF_COL.status]), dept: stfStr_(self.values[STF_COL.dept]), title: stfStr_(self.values[STF_COL.title]) });
  }
  if (!admin && !hr) return empty;
  if (!clkSheetsReady_()) return empty;
  var org = stfReadOrg_();
  var rctx = typeof regionCtx_ === 'function' ? regionCtx_() : null;
  var maps = clkMaps_();
  var people = storePeople_(), su = storeClockUnits_();
  var label = function (g) { return { emp: g.emp, name: g.name, unit_name: storeUnitLabel_(g.unit, org) }; };
  var items = storeUpperGaps_(people, org, rctx, maps, su).map(label);
  var hoursItems = storeHoursGaps_(people, org, rctx, maps, su).map(label);   // 2026-10-30 工時沒人核
  // 值班主管但管理系統沒有 confirmed 對照的打卡帳號：打卡開關開了也沒人能核（不含姓名）
  return { ok: true, data: { items: items, unmapped: clkDutyUnmapped_(maps), hours_items: hoursItems } };
}

/** 兼任單位 ∩ 試點（排序去重） */
function storeActingPilot_(units, pilot) {
  return storeUniqSorted_((units || []).filter(function (u) { return pilot.indexOf(u) !== -1; }));
}

/** staff 一列的兼任單位 ∩ 試點：在職且主要身分有效才算（閘門用） */
function storeRowActingPilot_(values, pilot) {
  if (typeof permActingUnitsOf_ !== 'function' || !values || stfStr_(values[STF_COL.status]) !== 'active') return [];
  var units = permActingUnitsOf_(stfNormEmp_(values[STF_COL.emp_no]));
  if (!units.length) return [];
  if (!storeOrgOf_({ unit: stfStr_(values[STF_COL.unit]), title: stfStr_(values[STF_COL.title]) }, stfReadOrg_())) return [];
  return storeActingPilot_(units, pilot);
}

/** perms 裡的 att.view@<單位> → 合法單位（org 存在、active、store 階梯含 ck，或 hq 總部〔2026-11-03〕）排序去重；Perms.gs 沒載入＝[] */
function storeAttViewExUnits_(perms, org) {
  if (typeof permAttViewUnit_ !== 'function') return [];
  var out = [];
  (perms || []).forEach(function (c) {
    var u = permAttViewUnit_(c);
    var d = u ? org.unit[u] : null;
    if (d && d.active && ((d.ladder || 'store') === 'store' || d.ladder === 'hq')) out.push(u);
  });
  return storeUniqSorted_(out);
}

/** 打卡店代碼 → 單位清單（clock_stores 的 unit_code）；表沒建＝{} */
function storeClockUnits_() {
  var out = {};
  if (!clkSheetsReady_()) return out;
  clkStores_().forEach(function (st) { out[st.store_code] = clkUnitsOf_(st); });
  return out;
}

// ============================================================
// 3. 讀資料（碰試算表）
// ============================================================

/**
 * 值班主管的打卡店單位（純函式）：maps＝staff_clock 列；storeUnits＝{打卡店代碼: 單位清單}。
 * 回 {emp_no: [單位…]}（排序去重）：只算 state=confirmed、roster_active 不是 FALSE、duty_mgr=TRUE 的對照；店沒有填單位＝不貢獻單位。
 */
function storeDutyUnitsMap_(maps, storeUnits) {
  var out = {};
  (maps || []).forEach(function (m) {
    if (m.state !== 'confirmed' || m.roster_active === 'FALSE') return;
    if (String(m.duty_mgr === undefined || m.duty_mgr === null ? '' : m.duty_mgr).trim().toUpperCase() !== 'TRUE') return;
    var us = (storeUnits && storeUnits[m.store_code]) || [];
    out[m.emp_no] = storeUniqSorted_((out[m.emp_no] || []).concat(us));
  });
  return out;
}

function storePeople_() {
  var extraMap = stfReadExtraMap_();
  var orgX = stfReadOrg_();
  var dutyMap = {};
  try {
    if (clkSheetsReady_()) dutyMap = storeDutyUnitsMap_(clkMaps_(), storeClockUnits_());
  } catch (e) { dutyMap = {}; }
  return clkStaffAll_().map(function (s) {
    var v = s.values;
    return {
      duty_units: dutyMap[s.emp] || [],
      acting_units: (typeof permActingUnitsOf_ === 'function' && stfStr_(v[STF_COL.status]) === 'active') ? permActingUnitsOf_(s.emp) : [],   // 兼任店長（docs/att-hr-acting）
      emp: s.emp, name: stfStr_(v[STF_COL.name]), status: stfStr_(v[STF_COL.status]), last: s.last,   // last＝last_day（離職 7 天內補核工時用，2026-11-19）
      unit: stfStr_(v[STF_COL.unit]), dept: stfStr_(v[STF_COL.dept]), title: stfStr_(v[STF_COL.title]),
      userId: stfStr_(v[STF_COL.user_id]), hire: s.hire, confirmedAt: storeDatePart_(v[STF_COL.confirmed_at]),
      values: v, extra: stfSplitCodes_(extraMap[s.emp]),
      extra_heads: stfExtraHeadDepts_(extraMap[s.emp], stfStr_(v[STF_COL.title]), orgX)   // 兼任總監的部門（2026-11-02：核那個部門同仁，等同主要部門總監）
    };
  });
}

/** 同仁最近一次在職起日：到職日、staff_log 最近一次 enable／reinstate（復職）取較晚者；都沒有就用開通日 */
function storeEpoch_(p, logBest) {
  var best = storeDatePart_(p.hire);
  var d = (logBest || storeEpochLogMap_())[p.emp];
  if (d && d > best) best = d;
  return best || p.confirmedAt || '';
}

/** staff_log 只讀一次：回 {同仁編號: 最近一次 enable／reinstate 的日期}（名冊整批算 epoch 用） */
function storeEpochLogMap_() {
  var map = {};
  stfReadRows_(STF_SHEET_LOG, STF_LOG_HEADERS.length).forEach(function (r) {
    var ev = stfStr_(r[2]);
    if (ev !== 'enable' && ev !== 'reinstate') return;
    var emp = stfNormEmp_(r[1]);
    var d = storeDatePart_(r[0]);
    if (emp && d && (!map[emp] || d > map[emp])) map[emp] = d;
  });
  return map;
}

/** 主店打卡對照：emp → {store, units}。取 staff_clock 中 state=confirmed、roster_active 不是 FALSE、role=home 的那一筆（多個不同店互相矛盾就當沒有）；units＝該店 clock_stores 的 unit_code（逗號多個都列） */
function storeHomeFn_() {
  if (!clkSheetsReady_()) return function () { return null; };
  var byStore = {};
  clkStores_().forEach(function (st) { byStore[st.store_code] = clkUnitsOf_(st); });
  var homes = {};
  clkMaps_().forEach(function (m) {
    if (m.state !== 'confirmed' || m.roster_active === 'FALSE' || m.role !== 'home') return;
    (homes[m.emp_no] = homes[m.emp_no] || {})[m.store_code] = true;
  });
  return function (emp) {
    var h = homes[emp];
    if (!h) return null;
    var codes = Object.keys(h);
    if (codes.length !== 1) return null;
    return { store: codes[0], units: byStore[codes[0]] || [] };
  };
}

/**
 * 總部排班身分（ident.self，2026-10-25 docs/schedule-hq/spec.md §3.1）：本人 staff_clock 中 state=confirmed、roster_active 不是 FALSE、
 * 打卡店別（store_code）＝'hq' 的對照；不論 role、不受試點限制。個人例外的總部同仁另列例外那家的對照（多 home_clock＝'hq'，2026-11-03）。approval＝有人核他工時（attNeedOf_ 'hours' 不是 null）；
 * false（總監、執行長以上）→ 營運系統那邊送出就生效。admin 沒有同仁編號 → []。
 */
function storeSelfClocks_(p, org) {
  if (!p || !p.emp || !clkSheetsReady_()) return [];
  var approval = attNeedOf_(p, org, 'hours') !== null;
  var seen = {}, out = [];
  // 個人例外（STORE_NOT_SUPPORT_EX）的總部同仁：在別家打卡、班表在總部自填（2026-11-03 Eason：財務部一位同仁）→ 那家的帳號也列，多 home_clock＝hq；
  // 營運系統要另外設 sch_home（server/tools/set-sched-home.js）才會用，沒設＝不進任何店
  var exClocks = storeIsHqTarget_(p, org) ? (STORE_NOT_SUPPORT_EX[stfStr_(p.emp)] || []) : [];
  clkMaps_().forEach(function (m) {
    if (m.emp_no !== p.emp || m.state !== 'confirmed' || m.roster_active === 'FALSE') return;
    var ex = m.store_code !== STORE_SELF_CLOCK && exClocks.indexOf(stfStr_(m.store_code)) !== -1;
    if (m.store_code !== STORE_SELF_CLOCK && !ex) return;
    var k = m.store_code + '|' + m.emp_id;
    if (seen[k]) return;
    seen[k] = true;
    var o = { clock: m.store_code, emp_id: m.emp_id, approval: approval };
    if (ex) o.home_clock = STORE_SELF_CLOCK;
    out.push(o);
  });
  out.sort(function (a, b) { return a.emp_id < b.emp_id ? -1 : (a.emp_id > b.emp_id ? 1 : 0); });
  return out;
}

/**
 * 本人全部的打卡帳號（2026-11-06 Eason：一般同仁在手機「待處理 → 我送出的」也要看得到自己的考勤申請）。
 * 只列已確認、名冊在職的對照 [{clock, emp_id}]；營運系統 reqMine 只拿它過濾「本人的單」，不給任何核定權限。
 */
function storeOwnClocks_(p) {
  if (!p || !p.emp || !clkSheetsReady_()) return [];
  var seen = {}, out = [];
  clkMaps_().forEach(function (m) {
    if (m.emp_no !== p.emp || m.state !== 'confirmed' || m.roster_active === 'FALSE') return;
    var k = m.store_code + '|' + m.emp_id;
    if (seen[k]) return;
    seen[k] = true;
    out.push({ clock: m.store_code, emp_id: m.emp_id });
  });
  out.sort(function (a, b) { var x = a.clock + '|' + a.emp_id, y = b.clock + '|' + b.emp_id; return x < y ? -1 : (x > y ? 1 : 0); });
  return out;
}

/** 某位同仁現在的第二期權限（不看 PERMS_ON 開關；perm 表沒建＝沒有規則） */
function storePermsOf_(p) {
  try {
    var ctx = permLoadCtx_(false);
    return permComputeRow_(ctx, p.values, p.extra).perms;
  } catch (e) {
    return [];
  }
}

/** 試點內全部 store 階梯單位（含 ck） */
function storeStoreUnits_(org, pilot) {
  var out = [];
  org.list.unit.forEach(function (u) {
    if (u.active && (u.ladder || 'store') === 'store' && pilot.indexOf(u.code) !== -1) out.push(u.code);
  });
  return storeUniqSorted_(out);
}

/**
 * 總監排班（2026-10-30，docs/director-sched，契約 rules.sched_director；純函式）。me＝{status, unit, title}。
 * units＝品牌辦公室總監 odir：本品牌（辦公室 parent）全部 active、store 階梯、非 ck 的門市（同 storeViewUnitOk_），只留試點內，排序去重；其他人＝[]。
 *   不看 REGIONS_ON、不要求店裡有要核工時／有打卡的人（跟 attViewUnitsOf_ 的呼叫端不同）。
 * hqShift＝在職且 title hm／odir（能改總部自填排班的班別清單）。兩欄都不影響考勤、units_managed、void_units。
 * ident 的 sched_units／sched_hq_shift 與排班選單閘門 storeSchedGate_ 共用本函式。
 */
function storeSchedDirector_(me, org, pilot) {
  var out = { units: [], hqShift: false };
  if (!me || stfStr_(me.status) !== 'active') return out;
  var title = stfStr_(me.title);
  out.hqShift = title === 'hm' || title === 'odir' || (Array.isArray(me.extra_heads) && me.extra_heads.length > 0);   // 兼任總監（2026-11-02）等同總監
  if (title === 'odir') {
    out.units = attViewUnitsOf_(me, org, null).filter(function (u) { return (pilot || []).indexOf(u) !== -1; });   // attViewUnitsOf_ 的 odir 分支不用區域索引
  }
  return out;
}

// ============================================================
// 4. ident
// ============================================================

/**
 * 用 sub 算身分。回契約的 ident_active／ident_admin_no_emp，或 {sub, active:false}。
 * 停用、離職、查無、pending（任何 status 不是 active）、對應的登入帳號不存在或已停用 → inactive。
 */
function storeIdent_(sub) {
  sub = String(sub || '');
  var inactive = { sub: sub, active: false };
  var org = stfReadOrg_();
  var pilot = storePilotUnits_();
  var user = null, p = null, tokenAfter = 0;

  if (STORE_SUB_ADMIN_RE.test(sub)) {
    var f = findUserById_(sub.slice(2));
    if (!f || !isActiveValue_(f.values[AUTH_USERS_COL.active])) return inactive;
    user = rowToUser_(f.values);
    tokenAfter = Number(f.values[AUTH_USERS_COL.token_after]) || 0;
    if (String(user.role) !== 'admin') return inactive;
  } else if (STORE_SUB_STAFF_RE.test(sub)) {
    var all = storePeople_();
    for (var i = 0; i < all.length; i++) if (all[i].emp === sub) { p = all[i]; break; }
    if (!p || p.status !== 'active' || !p.userId) return inactive;
    if (typeof clkLeaveBlocks_ === 'function' && clkLeaveBlocks_(p.emp)) return inactive;   // 2026-10-30 離職日已到：營運系統與平台同一天停（svcStoreWho／svcStoreRoster 回 inactive，營運系統重查身分時會刪 session）
    var uf = findUserById_(p.userId);
    if (!uf || !isActiveValue_(uf.values[AUTH_USERS_COL.active])) return inactive;
    user = rowToUser_(uf.values);
    tokenAfter = Number(uf.values[AUTH_USERS_COL.token_after]) || 0;
    if (String(user.role) !== 'admin' && String(user.role) !== 'staff') return inactive;
  } else {
    return inactive;
  }

  var admin = String(user.role) === 'admin';
  var perms = p ? storePermsOf_(p) : [];
  var hrHead = p ? stfIsHrHead_(p) : false;
  var hrSched = p ? stfIsSchedAll_(p, org) : false;   // 人資部同仁排所有單位的班（2026-12-06）＋人資部／管理部全部職稱（含兼任，2026-12-25）：只進 ident.hr_sched，不進 flags（考勤名單照舊）
  var flags = { admin: admin, hrHead: hrHead, attExtra: perms.indexOf(STORE_PERM_ATT_EXTRA) !== -1 };
  var me = p || { emp: '', status: 'active', unit: '', dept: '', title: '' };
  var people = (p || admin) ? storePeople_() : [];
  var valid = p ? storeOrgOf_(p, org) : null;

  var managed = [], voidUnits = [];
  if (admin) {
    managed = storeStoreUnits_(org, pilot);
    voidUnits = managed.slice();
  } else {
    if (valid && STORE_ATT_HEAD_TITLES.indexOf(p.title) !== -1 && valid.ladder === 'store' && pilot.indexOf(p.unit) !== -1) managed = [p.unit];
    // 兼任店長（Eason 2026-10-29 Q1 A）：營運系統裡該店＝店長（整店功能、排班）；主要身分要有效
    if (valid) storeActingPilot_(p.acting_units, pilot).forEach(function (u) { managed.push(u); });
    if (valid && perms.indexOf(STORE_PERM_VOID) !== -1 && pilot.indexOf(p.unit) !== -1) voidUnits = [p.unit];
  }

  var home = storeHomeFn_();
  var rctx = typeof regionCtx_ === 'function' ? regionCtx_() : null;   // 區域：入口只讀一次
  var viewUnits = [];
  var viewOn = false;
  try { viewOn = PropertiesService.getScriptProperties().getProperty('REGIONS_ON') === '1'; } catch (e) { viewOn = false; }
  if (viewOn && p && !admin && !hrHead) {
    var vIdx = null;
    if ((p.title === 'osv' || p.title === 'am') && typeof regionIndexLive_ === 'function') {
      try { vIdx = regionIndexLive_(); } catch (e2) { vIdx = null; }
    }
    viewUnits = attViewUnitsOf_(me, org, vIdx);
  }
  // 2026-10-26 依打卡帳號所在的店算（支援打卡交給打卡店主管；docs/att-support/spec.md）＋ 指定門市只看考勤（att.view@<單位>）
  var dirSched = p ? storeSchedDirector_(p, org, pilot) : { units: [], hqShift: false };   // 總監排班（2026-10-30）
  var schedEx = p && typeof permSchedAdminUnitsOf_ === 'function' ? permSchedAdminUnitsOf_(p.emp).filter(function (u) { return pilot.indexOf(u) !== -1; }) : [];   // 排班管理（指定門市）（2026-11-15，docs/sched-admin-ex）
  var attMaps = clkSheetsReady_() ? clkMaps_() : [], attStoreUnits = storeClockUnits_();
  var leftCut = storeLeftCut_();
  storeLeftFill_(people, leftCut);   // 停用同仁的離職日（2026-11-19；last_day，沒有就用停用紀錄）
  var lists = storeAttLists_(me, flags, people, org, home, attMaps, attStoreUnits, rctx, pilot, {
    viewUnits: viewUnits,
    exViewUnits: (p && !admin && !hrHead) ? storeAttViewExUnits_(perms, org) : [],
    leftCut: leftCut
  });
  // 考勤作廢 att.void：照人資主管的名單算（flags 換成 hrHead），只給作廢與讀取用；admin／人資主管本來就能作廢 → 不另給
  var voidLists = { people: [], req_people: [] };
  var voidHolder = !!(p && valid && !admin && !hrHead && perms.indexOf(STORE_PERM_ATT_VOID) !== -1);
  var voidFlags = { admin: false, hrHead: true, attExtra: false };
  var hrHeadSubs = {};
  var dropHr = function (arr) { return arr.filter(function (e) { return !hrHeadSubs[e.sub]; }); };
  if (voidHolder) {
    voidLists = storeAttLists_(me, voidFlags, people, org, home, attMaps, attStoreUnits, rctx, pilot, { leftCut: leftCut });
    // 人資主管本人的單不給屬下作廢（2026-11-13 審查 1：人資主管自己的名單本來就不含自己，持有人不能比他寬）
    people.forEach(function (x) { if (stfIsHrHead_(x)) hrHeadSubs[stfStr_(x.emp)] = true; });
    voidLists = { people: dropHr(voidLists.people), req_people: dropHr(voidLists.req_people) };
  }
  var att = { people: lists.people, req_people: lists.req_people, view_people: lists.view_people, void_hours: voidLists.people, void_req: voidLists.req_people };   // void_hours／void_req＝考勤作廢 att.void（2026-11-13；只讀＋作廢）；   // people＝核定工時；req_people＝加班單／請假單／忘刷單（2026-10-21）；view_people＝只看（督導／總監 REGIONS_ON='1'、原單位主管看支援帳號、att.view@<單位>；2026-10-25／26）
  // 離職超過 7 天、已核定的只能看（2026-11-22 Eason 裁示；docs/org/spec.md 15.1b）：開關 ATT_PAST_ON 恰好 '1' 才多這一欄（關著＝ident 跟改前逐位元組相同）。
  //   誰拿到＝工時名單同一條判斷（apprH：打卡店店長／廠長／兼任店長、人資主管、admin、att.extra）＋考勤作廢持有人照 void_hours 的算法（扣人資主管本人）；
  //   申請名單、只看名單（督導、總監、原單位主管）不給。上面五份名單一筆都不因此改變；同一個 clock|emp_id 已在 people／void_hours 就不重複列。
  // by_void（2026-12-30 複驗）：past_people／left_req 裡「只因人資考勤代理（att.void）才拿到」的列標 by_void:true；同一個 clock|emp_id 自己的名單也有＝以自己那筆為準、不標
  //   （自己那份排在前面，storeAttPastRows_ 先到先留）。持有人的 att 另帶 by_void_on:true＝這份名單有分來源（沒標的就是他自己的）。不是持有人＝兩個都沒有，輸出逐字不變。
  if (storeAttPastOn_()) {
    var byVoid = function (arr) { return dropHr(arr).map(function (r) { var c = {}; Object.keys(r).forEach(function (k) { c[k] = r[k]; }); c.by_void = true; return c; }); };
    var pastRows = [];
    var pf = storeLeftPastFill_(people, leftCut);
    if (pf.n) {
      var pastOpt = { leftCut: leftCut, pastOnly: true };
      // can_approve（2026-11-23 Eason 方案 A「可以，核到完」）：照今天的組織本來就核他工時的人（apprH）那幾筆標 true，營運系統只准他們核「離職日（含）以前、還沒核定」的日子；
      //   人資考勤代理（att.void 持有人）那份也標（2026-12-30 主管「離職前的可核可審」，範圍比照人資主管、扣人資主管本人）。
      pastRows = storeAttLists_(me, flags, pf.people, org, home, attMaps, attStoreUnits, rctx, pilot, pastOpt).people;
      if (voidHolder) pastRows = pastRows.concat(byVoid(storeAttLists_(me, voidFlags, pf.people, org, home, attMaps, attStoreUnits, rctx, pilot, pastOpt).people));
      pastRows = pastRows.map(function (r) {
        var c = {}; Object.keys(r).forEach(function (k) { c[k] = r[k]; }); c.can_approve = true; return c;
      });
    }
    att.past_people = storeAttPastRows_(pastRows, [att.people, att.void_hours]);
    // att.left_req（2026-11-23 Eason「全照推薦」第 1 題）：離職同仁（7 天內與 past 都算）裡，照在職時的申請名單這個人本來就審得到加班／請假／出差單的那幾個帳號。
    //   營運系統只拿來放行審核（核准、退回）離職日（含）以前、還在待審的申請單；忘刷單照工時那份（people 的 last_day、past_people 的 can_approve）。
    //   人資考勤代理（att.void 持有人）2026-12-30 起也給：照人資主管的申請名單（voidFlags）、扣人資主管本人。
    var lrPeople = pf.n ? pf.people : people, lrOpt = { leftCut: leftCut, leftReqOnly: true };
    var lrRows = storeAttLists_(me, flags, lrPeople, org, home, attMaps, attStoreUnits, rctx, pilot, lrOpt).req_people;
    if (voidHolder) lrRows = lrRows.concat(byVoid(storeAttLists_(me, voidFlags, lrPeople, org, home, attMaps, attStoreUnits, rctx, pilot, lrOpt).req_people));
    att.left_req = storeAttPastRows_(lrRows, []);
    if (voidHolder) att.by_void_on = true;
  }
  var ops = storeOpsScope_(p, org, { admin: admin, pilot: pilot,
    acting: function () { return valid ? storeActingPilot_(p.acting_units, pilot) : []; },
    attExtra: function () { return flags.attExtra; } });
  return {
    sub: sub, active: true,
    emp_no: p ? p.emp : '',
    name: p ? p.name : String(user.name || ''),
    admin: admin,
    hr_head: hrHead,
    unit: p ? p.unit : '',
    title: p ? p.title : '',
    epoch: p ? storeEpoch_(p) : '',
    token_after: tokenAfter,
    pilot_units: pilot,
    units_managed: storeUniqSorted_(managed),
    void_units: storeUniqSorted_(voidUnits),
    att: att,
    self: storeSelfClocks_(p, org),   // 總部排班身分（2026-10-25）：只列 clock＝hq，不受試點限制
    sched_units: storeUniqSorted_(dirSched.units.concat(schedEx)),   // 總監排班（2026-10-30）：odir＝本品牌試點內門市；＋個別例外「排班管理」sched.admin@<門市>（2026-11-15）；其他＝[]
    sched_hq_shift: dirSched.hqShift,     // hm／odir 在職＝true（改總部班別清單）
    own_clocks: storeOwnClocks_(p),       // 本人全部打卡帳號（2026-11-06）：只給「我送出的」過濾本人申請用，不給任何權限
    hr_sched: hrSched,                    // 人資部同仁（主要部門 hr、在職、任何職稱）＝排班跟人資主管一樣排所有試點門市、央廚、總部（2026-12-06；契約 rules.hr_sched）；2026-12-25 加管理部全部職稱、兩部門都含兼任（stfIsSchedAll_）；只有排班，不給考勤核定、作廢、權限
    ops_units: ops.units,                 // 可以用營運工具的門市（2026-12-24，契約 rules.ops_units）：不在裡面的店，營運系統只留出勤核定、排班
    ops_view_units: ops.view_units        // 其中另外給「只看」的門市（品牌辦公室、跨品牌高階職稱）
  };
}

// ============================================================
// 5. ssoTicket aud 'store' 的 sub
// ============================================================

/**
 * 登入的帳號 → sub。在職同仁（有同仁編號、staff 列 active）→ DZY 編號；
 * role admin 沒有同仁編號 → 'U:'+users.id；其他 → ''（呼叫端回 no_emp）。
 */
function storeSubForUser_(user) {
  if (!user) return '';
  var role = String(user.role);
  if (role !== 'staff' && role !== 'admin') return '';
  var emp = String(user.username || '').toUpperCase();
  if (STORE_SUB_STAFF_RE.test(emp)) {
    var hit = stfFindByUserId_(user.id);
    if (hit && stfStr_(hit.values[STF_COL.status]) === 'active' && stfNormEmp_(hit.values[STF_COL.emp_no]) === emp) return emp;
  }
  if (role === 'staff') return '';
  var id = String(user.id || '');
  return STORE_SUB_ADMIN_RE.test('U:' + id) ? 'U:' + id : '';
}

// ============================================================
// 6. 四支服務 action（金鑰 STORE_SVC_KEY）
// ============================================================

/** 營運系統伺服器兌換入場券。LockService 包住 get＋remove：同一張券只有一次成功。 */
function handleSvcStoreRedeem_(payload) {
  if (!storeKeyOk_(payload)) return clkErr_('unauthorized', STORE_MSG.UNAUTHORIZED);
  var aud = payload && typeof payload.aud === 'string' ? payload.aud : '';
  if (aud !== 'store') return clkErr_('bad_aud', STORE_MSG.BAD_AUD);
  var ticket = payload && typeof payload.ticket === 'string' ? payload.ticket : '';
  if (!STORE_TICKET_RE.test(ticket)) return clkErr_('ticket_invalid', STORE_MSG.TICKET_INVALID);
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(STORE_LOCK_WAIT_MS)) return clkErr_('busy', STORE_MSG.BUSY);
  var raw;
  try {
    var cache = CacheService.getScriptCache(), key = SSO_CACHE_PREFIX + ticket;
    raw = cache.get(key);
    // 刻意先取出就作廢（安全優先）：就算後面驗 aud 失敗，這張券也不會留著被重用
    cache.remove(key);
  } finally {
    lock.releaseLock();
  }
  var rec = null;
  try { rec = raw ? JSON.parse(raw) : null; } catch (e) { rec = null; }
  if (!rec || rec.aud !== 'store' || typeof rec.sub !== 'string' || !(STORE_SUB_STAFF_RE.test(rec.sub) || STORE_SUB_ADMIN_RE.test(rec.sub))) {
    return clkErr_('ticket_invalid', STORE_MSG.TICKET_INVALID);
  }
  return { ok: true, data: storeIdent_(rec.sub) };
}

function handleSvcStoreWho_(payload) {
  if (!storeKeyOk_(payload)) return clkErr_('unauthorized', STORE_MSG.UNAUTHORIZED);
  var sub = payload && typeof payload.sub === 'string' ? payload.sub : '';
  if (!(STORE_SUB_STAFF_RE.test(sub) || STORE_SUB_ADMIN_RE.test(sub))) return clkErr_('bad_input', STORE_MSG.BAD_INPUT);
  return { ok: true, data: storeIdent_(sub) };
}

function handleSvcStoreRoster_(payload) {
  if (!storeKeyOk_(payload)) return clkErr_('unauthorized', STORE_MSG.UNAUTHORIZED);
  var unit = payload && typeof payload.unit === 'string' ? payload.unit : '';
  if (!STORE_UNIT_RE.test(unit)) return clkErr_('bad_input', STORE_MSG.BAD_INPUT);
  var list = storePeople_().filter(function (p) {
    return p.status === 'active' && p.unit === unit && STORE_SUB_STAFF_RE.test(p.emp);
  }).sort(function (a, b) { return a.emp < b.emp ? -1 : (a.emp > b.emp ? 1 : 0); });
  var logMap = list.length ? storeEpochLogMap_() : {};
  // 2026-12-18（營運系統考勤月結「核定逾期次數」總部拆部門）：多回單位／部門的中文名（讀 org 表，現在登記的）。
  // 選填欄位：unit_name＝單位名；dept＝主要部門代碼（空白不給）；dept_name＝部門名（org 沒有或停用不給名）。舊的呼叫端不看這幾欄、不受影響
  var org = list.length ? stfReadOrg_() : null;
  return { ok: true, data: { staff: list.map(function (p) {
    var o = { sub: p.emp, emp_no: p.emp, name: p.name, title: p.title, unit: p.unit, epoch: storeEpoch_(p, logMap) };
    var un = org && org.unit[p.unit];
    if (un && un.name) o.unit_name = un.name;
    if (p.dept) {
      o.dept = p.dept;
      var dp = org && org.dept[p.dept];
      if (dp && dp.name) o.dept_name = dp.name;
    }
    return o;
  }) } };
}

/**
 * 排班頁「新增同仁」剛建好打卡帳號 → 對得上同仁名單就自動建主店對照（2026-12-30；規則在 StaffClock.gs clkAutoPairCheck_）。
 * payload：{svc_key, clock（打卡店代碼）, emp_id（打卡編號）, name, by（登入者 sub，只進紀錄）}。不給任何人新的權限：能不能新增同仁由營運系統照舊判斷。
 */
function handleSvcStoreHireLink_(payload) {
  if (!storeKeyOk_(payload)) return clkErr_('unauthorized', STORE_MSG.UNAUTHORIZED);
  var str = function (k) { return typeof payload[k] === 'string' ? payload[k].trim() : ''; };
  var p = { store: str('clock'), emp_id: str('emp_id'), name: str('name'), by: str('by') };
  if (!/^[a-z][a-z0-9]{0,19}$/.test(p.store) || !/^[A-Za-z0-9_-]{1,32}$/.test(p.emp_id) || !p.name || p.name.length > CLK_NAME_MAX ||
      (p.by && !(STORE_SUB_STAFF_RE.test(p.by) || STORE_SUB_ADMIN_RE.test(p.by)))) return clkErr_('bad_input', STORE_MSG.BAD_INPUT);
  return clkHireLink_(p, new Date());
}

// ============================================================
// 7. 衍生權限 platform.att（給前端「考勤管理」選單；不寫進 roles）
// ============================================================

/**
 * 總開關（STORE_SSO_UNITS）空 → 一律 false（考勤管理選單不顯示）。
 * 否則：在職且（職稱 STORE_ATT_GATE_TITLES：sm／fm／am／rdd／osv／odir／hm／ceo／gm／chair、或人資主管、或有 att.extra、
 *   或有合法的 att.view@<單位>（2026-10-26 指定門市只看考勤））→ true。
 * admin 本來就是 '*'，不在這裡判斷。values＝staff 分頁一列。
 */
function storeAttGate_(values) {
  if (!storePilotUnits_().length) return false;
  if (!values || stfStr_(values[STF_COL.status]) !== 'active') return false;
  var p = { status: 'active', dept: stfStr_(values[STF_COL.dept]), title: stfStr_(values[STF_COL.title]) };
  // 人資核的部門（STORE_ATT_HR_ONLY_DEPTS）的總監：不因職稱拿到（Q4 B），其他來源照舊
  var hrOnlyHead = p.title === 'hm' && STORE_ATT_HR_ONLY_DEPTS.indexOf(p.dept) !== -1;
  if (STORE_ATT_GATE_TITLES.indexOf(p.title) !== -1 && !hrOnlyHead) return true;
  if (stfIsHrHead_(p)) return true;
  if (storeRowActingPilot_(values, storePilotUnits_()).length) return true;   // 兼任店長
  // 兼任總監（2026-11-02）：跟主要部門總監一樣有考勤管理（人資核的部門照 STORE_ATT_HR_ONLY_DEPTS 排除）
  if (stfExtraHeadDepts_(stfReadExtraMap_()[stfNormEmp_(values[STF_COL.emp_no])], p.title, stfReadOrg_()).some(function (d) { return STORE_ATT_HR_ONLY_DEPTS.indexOf(d) === -1; })) return true;
  var perms = storeRowPerms_(values);
  if (perms.indexOf(STORE_PERM_ATT_EXTRA) !== -1) return true;
  if (perms.indexOf(STORE_PERM_ATT_VOID) !== -1) return true;   // 考勤作廢（2026-11-13）
  // 沒有 att.view@ 碼就不讀 org（Fable 審查 2：一般同仁每次登入都會走到這裡）
  if (!perms.some(function (c) { return String(c).indexOf('att.view@') === 0; })) return false;
  return storeAttViewExUnits_(perms, stfReadOrg_()).length > 0;
}

/**
 * 衍生權限 platform.sched（「排班管理」選單；不寫進 roles）。
 * 總開關（STORE_SSO_UNITS）空 → false。否則在職且（職稱 STORE_SCHED_GATE_TITLES：sm／fm／am、或人資主管、或人資部同仁（2026-12-06，任何職稱）、或人資部／管理部含兼任（2026-12-25，任何職稱）、
 * 或總監排班 storeSchedDirector_ 的 units 非空／hqShift（2026-10-30：odir、hm，不必有打卡對照），
 * 或所在單位階梯為 hq／office 的總部、品牌辦公室同仁，且本人有 confirmed、roster_active 不是 FALSE 的 hq 打卡對照）→ true。不含 att.extra。admin 是 '*'，不在這裡判斷。values＝staff 分頁一列。
 */
function storeSchedGate_(values) {
  if (!storePilotUnits_().length) return false;
  if (!values || stfStr_(values[STF_COL.status]) !== 'active') return false;
  var p = { status: 'active', dept: stfStr_(values[STF_COL.dept]), title: stfStr_(values[STF_COL.title]) };
  if (STORE_SCHED_GATE_TITLES.indexOf(p.title) !== -1) return true;
  if (stfIsHrHead_(p)) return true;
  if (stfIsHrStaff_(p)) return true;   // 人資部同仁（任何職稱）排所有單位的班（2026-12-06 主管定案；ident.hr_sched）
  // 人資部／管理部（主要或兼任、任何職稱，2026-12-25 主管指示）（同一個判斷 stfIsSchedAll_；兼任欄只在這裡才讀）
  if (stfIsSchedAll_({ status: 'active', dept: p.dept, title: p.title, extra: stfSplitCodes_(stfReadExtraMap_()[stfNormEmp_(values[STF_COL.emp_no])]) }, stfReadOrg_())) return true;
  if (storeRowActingPilot_(values, storePilotUnits_()).length) return true;   // 兼任店長（Q1 A：可排兼任店的班）
  if (storeSchedViewGate_(values)) return true;   // 督導／總監「只看」名單非空＝唯讀看班表（2026-10-25 Eason）
  if (storeRowPerms_(values).indexOf(STORE_PERM_ATT_VOID) !== -1) return true;   // 考勤作廢＝唯讀看門市班表（2026-11-13 Eason 第 6 題 A）
  if (typeof permSchedAdminUnitsOf_ === 'function' && permSchedAdminUnitsOf_(stfNormEmp_(values[STF_COL.emp_no])).length) return true;   // 排班管理（指定門市）個別例外（2026-11-15；對照已濾在職、身分有效、試點）
  // 總監排班（2026-10-30）：sched_units 非空或 sched_hq_shift＝true，不必有 hq 打卡對照（跟 ident 同一個函式）
  var orgS = stfReadOrg_();
  var dir = storeSchedDirector_({ status: 'active', unit: stfStr_(values[STF_COL.unit]), title: p.title,
    extra_heads: stfExtraHeadDepts_(stfReadExtraMap_()[stfNormEmp_(values[STF_COL.emp_no])], p.title, orgS) }, orgS, storePilotUnits_());
  if (dir.units.length || dir.hqShift) return true;
  var u = stfReadOrg_().unit[stfStr_(values[STF_COL.unit])];   // 總部／品牌辦公室同仁（單位階梯 hq／office）
  if (!(u && u.active && STORE_SCHED_GATE_LADDERS.indexOf(u.ladder || 'store') !== -1)) return false;
  // 還要有 hq 打卡對照（跟 ident.self／storeSelfClocks_ 同一套判斷），沒有對照的人營運系統沒有入口；
  // 個人例外的總部同仁，例外那家的對照也算（2026-11-03：例外同仁只有央廚帳號、班在總部自填，選單原本被藏）
  var emp = stfNormEmp_(values[STF_COL.emp_no]);
  return storeHasSelfClock_(emp, u.ladder === 'hq' ? (STORE_NOT_SUPPORT_EX[emp] || []) : []);
}

/**
 * 督導／總監唯讀看班表的入口（2026-10-25 Eason：跟「只看考勤」同一批、只看門市）：
 * REGIONS_ON='1' 且職稱 osv／odir、只看名單（同 ident att.view_people 的算法）非空 → true。營運系統端依 att.view_people 給唯讀排班（scheduleAdmin 仍 false、看不到特休）。
 * 區域索引讀失敗＝督導沒有（不拖垮登入）；總監不靠索引。
 */
function storeSchedViewGate_(values) {
  var on = false;
  try { on = PropertiesService.getScriptProperties().getProperty('REGIONS_ON') === '1'; } catch (e) { on = false; }
  if (!on) return false;
  var title = stfStr_(values[STF_COL.title]);
  if (title !== 'osv' && title !== 'odir' && title !== 'am') return false;
  var me = { emp: stfNormEmp_(values[STF_COL.emp_no]), status: stfStr_(values[STF_COL.status]), unit: stfStr_(values[STF_COL.unit]), dept: stfStr_(values[STF_COL.dept]), title: title };
  var idx = null;
  if (title === 'osv' || title === 'am') {
    if (typeof regionIndexLive_ !== 'function') return false;
    try { idx = regionIndexLive_(); } catch (e2) { return false; }
  }
  try {
    // 跟 ident 的 att.view_people 走同一條路（Fable QA 第 2 條）：區內要有需核工時、在試點、有打卡對照的同仁，營運系統才會給排班功能
    var org = stfReadOrg_();
    var units = attViewUnitsOf_(me, org, idx);
    if (!units.length) return false;
    // 2026-10-26 依打卡帳號所在的店（docs/att-support/spec.md）：只算督導／總監的區域只看（不含原單位主管只看、att.view@），旗標全空＝不算核定
    var rctx = null;
    try { rctx = typeof regionCtx_ === 'function' ? regionCtx_() : null; } catch (e4) { rctx = null; }
    return storeAttLists_(me, {}, storePeople_(), org, storeHomeFn_(), clkSheetsReady_() ? clkMaps_() : [], storeClockUnits_(), rctx, storePilotUnits_(),
      { viewUnits: units, origView: false }).view_people.length > 0;
  } catch (e3) { return false; }
}

/** 本人有沒有 confirmed、roster_active 不是 FALSE 的總部（STORE_SELF_CLOCK）打卡對照；表沒建或讀失敗＝沒有 */
function storeHasSelfClock_(emp, exClocks) {
  if (!emp) return false;
  try {
    if (!clkSheetsReady_()) return false;
    return clkMaps_().some(function (m) {
      return m.emp_no === emp && m.state === 'confirmed' && m.roster_active !== 'FALSE' &&
        (m.store_code === STORE_SELF_CLOCK || (exClocks || []).indexOf(stfStr_(m.store_code)) !== -1);
    });
  } catch (e) {
    return false;
  }
}

function storeHasAttExtra_(values) {
  return storeRowPerms_(values).indexOf(STORE_PERM_ATT_EXTRA) !== -1;
}

/** staff 一列現在的第二期權限（perm 表沒建或讀失敗＝[]） */
function storeRowPerms_(values) {
  try {
    var emp = stfNormEmp_(values[STF_COL.emp_no]);
    var ctx = permLoadCtx_(false);
    if (!ctx.inited) return [];
    return permComputeRow_(ctx, values, stfSplitCodes_(stfReadExtraMap_()[emp])).perms;
  } catch (e) {
    return [];
  }
}

/** 單位的營運工具品牌：門市（store）或品牌辦公室（office）、啟用中、parent 在 STORE_OPS_BRANDS → 品牌代碼；其他（央廚、總部、一悟、查不到、沒填 parent）→ '' */
function storeOpsBrand_(unit, org) {
  var code = stfStr_(unit);
  var u = code && org ? org.unit[code] : null;
  if (!u || !u.active || code === STF_EXTRA_CK) return '';
  var ladder = u.ladder || 'store';
  if (ladder !== 'store' && ladder !== 'office') return '';
  return STORE_OPS_BRANDS.indexOf(u.parent) !== -1 ? u.parent : '';
}

/** 營運工具開放的門市（store 階梯）單位代碼；brand 有給＝只要那個品牌。排序去重 */
function storeOpsStores_(org, brand) {
  return storeUniqSorted_(org.list.unit.filter(function (u) {
    var b = (u.ladder || 'store') === 'store' ? storeOpsBrand_(u.code, org) : '';
    return !!b && (!brand || b === brand);
  }).map(function (u) { return u.code; }));
}

/**
 * 營運工具的範圍（選單閘門 storeOpsGate_、ident.ops_units／ops_view_units 共用同一支，兩邊不會不一致）。
 * p＝{status, unit, title}；opt＝{admin, pilot, acting:()=>兼任店長的試點單位, attExtra:()=>有沒有 att.extra}（後兩個要讀表，用到才呼叫）。
 * 回 {ok, units, view_units}：
 *   ok＝看不看得到營運工具；
 *   units＝可以用營運工具的門市（上限；每家店實際拿到哪些功能仍由營運系統照原規則算，不因為列在這裡就多出來）；
 *   view_units＝另外給「只看」身分的門市（營運系統只給開收班巡檢的只看，見契約 rules.ops_units）。
 * 規則（2026-12-24）：
 *   總開關空、不在職 → 都沒有。系統管理員、跨品牌高階職稱 → 兩個品牌的全部門市（高階職稱另給只看：總部不在名單裡，沒有這個就一家都進不去）。
 *   mala／mzt 試點門市的人（職稱有效）→ 照舊。mala／mzt 品牌辦公室的在職人員（不分職稱）→ 只有自己品牌的門市、只看。
 *   兼任店長、att.extra → 對象店是 mala／mzt 才算，而且只有那家店。其他人 → 沒有。
 */
function storeOpsScope_(p, org, opt) {
  var none = { ok: false, units: [], view_units: [] };
  var pilot = opt.pilot || [];
  if (!pilot.length) return none;
  var inPilot = function (u) { return pilot.indexOf(u) !== -1; };
  if (opt.admin) return { ok: true, units: storeOpsStores_(org), view_units: [] };
  if (!p || stfStr_(p.status) !== 'active') return none;
  var title = stfStr_(p.title), unit = stfStr_(p.unit);
  if (STORE_OPS_EXEC_TITLES.indexOf(title) !== -1) {
    var all = storeOpsStores_(org);
    return { ok: true, units: all, view_units: all.filter(inPilot) };
  }
  var brand = storeOpsBrand_(unit, org);
  var office = !!brand && org.unit[unit].ladder === 'office';
  if (brand && !office && inPilot(unit) && storeOrgOf_({ unit: unit, title: title }, org)) return { ok: true, units: storeOpsStores_(org), view_units: [] };
  var units = [], view = [];
  if (office) {
    view = storeOpsStores_(org, brand).filter(inPilot);
    if (view.length) units = storeOpsStores_(org, brand);   // 這個品牌還沒有試點門市＝進去沒有店可選，先不顯示
  }
  (opt.acting ? opt.acting() : []).forEach(function (u) { if (storeOpsBrand_(u, org)) units.push(u); });   // 兼任店長（Q1 A：門市營運整店功能）
  if (brand && !office && opt.attExtra && opt.attExtra()) units.push(unit);   // att.extra 的對象店＝自己的單位
  units = storeUniqSorted_(units);
  return { ok: units.length > 0, units: units, view_units: view };
}

/**
 * 衍生權限 platform.storeops（「營運工具」選單；登入時的便宜判斷，不跑 storeIdent_ 的完整計算）。規則見 storeOpsScope_。
 * admin 是 '*'，不在這裡判斷。values＝staff 分頁一列；org＝stfReadOrg_() 結果（可省略）。
 */
function storeOpsGate_(values, org) {
  var pilot = storePilotUnits_();
  if (!pilot.length) return false;
  if (!values || stfStr_(values[STF_COL.status]) !== 'active') return false;
  return storeOpsScope_({ status: 'active', unit: stfStr_(values[STF_COL.unit]), title: stfStr_(values[STF_COL.title]) }, org || stfReadOrg_(), {
    pilot: pilot,
    acting: function () { return storeRowActingPilot_(values, pilot); },
    attExtra: function () { return storeHasAttExtra_(values); }
  }).ok;
}

// ============================================================
// 8. perm_map 補預設規則（正式環境 perm_map 已初始化，新預設規則不會自動生效；用這支只補不覆蓋）
// ============================================================

/**
 * 補 PERM_DEFAULT_RULES 裡「perm_map 還沒有同一條（ladder、dept、title、perm 都相同，不論 active）」的規則，
 * 流水號接在最大號之後。已有的一律不動（含被人工停用的）。只有 role admin。回 {ok, added:[rule_id…]}。
 */
function storeopsPermSeed_(auth) {
  if (permAuthRole_(auth) !== 'admin') return { ok: false, error: 'no_perm', message: '只有系統管理者能補預設規則' };
  var ss = SpreadsheetApp.getActive();
  var t = permReadTable_(ss, PERM_SHEET_MAP, PERM_MAP_HEADERS);
  if (t.missing || t.mismatch) return { ok: false, error: 'not_inited', message: '權限分頁還沒初始化' };
  var have = {};
  t.rows.forEach(function (r) { have[[permStr_(r[1]), permStr_(r[2]), permStr_(r[3]), permStr_(r[4])].join('|')] = true; });
  var next = permAcNextId_(t.rows, 'R');
  var now = permNowText_(), by = permAuthId_(auth) || 'system';
  var rows = [], ids = [];
  PERM_DEFAULT_RULES.forEach(function (r) {
    if (have[r.join('|')]) return;
    var id = next();
    ids.push(id);
    rows.push([id, r[0], r[1], r[2], r[3], 'TRUE', now, by]);
  });
  if (rows.length) {
    var sh = ss.getSheetByName(PERM_SHEET_MAP);
    sh.getRange(sh.getLastRow() + 1, 1, rows.length, PERM_MAP_HEADERS.length).setValues(rows);
    stfLog_('', 'perm_map_seed', by, ids.join(','));
  }
  return { ok: true, added: ids };
}
