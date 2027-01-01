/**
 * 鼎兆元管理系統｜平台後端 — 對外入口（T1-5）
 * 對應 docs/spec.md §4.8 送出與回傳格式／§5.2 API actions。
 *
 * 這是整個系統唯一的後端進入點。doPost 白名單分派七個 action：
 * login／me／listUsers／saveUser／setActive／resetPassword／listRoles，未知 action 一律拒絕。
 * 不管內部任何一支 handler 是否拋錯，doPost 一律回 {ok,...}，絕不讓例外變成 500。
 *
 * 錯誤訊息規則（spec §5.2，2026-08-15 補）：doPost 在 catch 到「未預期例外」時，
 * 一律回前端通用訊息 CODE_MSG_INTERNAL_ERROR，細節只寫進伺服器端 console.error（Apps Script
 * 會送進 Stackdriver），避免例外訊息帶出分頁名、函式名等內部結構洩漏給前端。
 * 注意：handler 自己正常 return 的 {ok:false, error:'...'}（業務訊息，例如帳號或密碼錯誤、
 * 沒有權限）不是「被 catch 的例外」，dispatch_ 直接 return 那個物件，不會經過這個 catch，
 * 訊息原樣保留，不受這條規則影響。
 */

var CODE_ALLOWED_ACTIONS = ['login', 'me', 'listUsers', 'saveUser', 'setActive', 'resetPassword', 'listRoles', 'changePassword',
  // 個人帳號管理（2026-10-11，docs/personnel/spec.md §6）
  'orgOptions', 'claimLookup', 'claimSubmit', 'forgotReset', 'myProfile', 'saveMyProfile', 'myUnit',
  'staffList', 'staffImport', 'staffAdd', 'staffConfirm', 'staffReject', 'staffSetActive', 'staffUnclaim',
  'staffUnlockReset', 'staffEdit',
  // 2026-10-12：登出全部裝置、認領後主管審核（docs/personnel/spec.md §6.8／§6.9）
  'logout', 'unitPending', 'unitApprove', 'unitReject',
  // 2026-11-06：新進同仁自行申請帳號（docs/self-apply/spec.md）；applySubmit／applyStatus 登入前不帶 token（同 claimLookup／claimSubmit）
  'applySubmit', 'applyStatus', 'applyApprove', 'applyReject',
  // 2026-10-13：員工名單統一（StaffClock.gs，契約 docs/personnel/master-data/api.md）；內部函式（結尾底線）不在這裡
  'staffCreateByUnit', 'staffLeave', 'staffLeaveCancel', 'staffLeaveChecklist', 'staffRename', 'staffReinstate', 'staffUnitList',
  'clockMapBuild', 'clockMapList', 'clockMapDecide', 'clockCandidateCreate', 'clockCandidateDismiss',
  'clockOutboxRetry', 'clockOutboxCancel', 'clockSetHome', 'clockOldHomeDecide', 'clockLink', 'clockJobStatus', 'clockAlerts', 'svcDirectory',
  // 2026-10-14：第 4 段，總部在主店補建打卡帳號（no_home_map 異常列）
  'clockAddHome',
  // 2026-10-14：組織架構改版一次性升級／回退（只有 role admin；Staff.gs 第 10 節）
  'orgUpgrade2026', 'orgRollback2026',
  // 2026-10-20：職稱調整（區經理移回門市、中央工廠廠長／廚藝總監）一次性升級／回退（只有 role admin；Staff.gs 第 11 節）
  'orgUpgrade202610', 'orgRollback202610',
  // 2026-10-23：名稱調整（加盟招商部→加盟部、總監→總監、廚藝總監→廚藝總監，只改 org 三格名稱；Staff.gs 第 12 節）
  'orgRename202610', 'orgRenameRollback202610',
  // 2026-10-23：鼎兆元總部新增品牌發展部 branddev 一次性新增／退回（只有 role admin；Staff.gs 第 13 節）
  'orgAddBranddev202610', 'orgAddBranddevRollback202610',
  'orgEnableMztMc202610', 'orgEnableMztMcRollback202610',
  // 2026-10-29：墨竹亭台中美村加進打卡對照 clock_stores（第七家打卡店 MZTMC；Staff.gs 第 15 段）
  'clockAddMztMc202610', 'clockAddMztMcRollback202610',
  // 2026-11-01：墨竹亭內湖瑞光啟用＋加進打卡對照 clock_stores（第八家打卡店 MZTRG；Staff.gs 第 16、17 段）
  'orgEnableMztRg202611', 'orgEnableMztRgRollback202611', 'clockAddMztRg202611', 'clockAddMztRgRollback202611',
  // 2026-11-04：墨竹亭台中文心啟用＋加進打卡對照 clock_stores（第九家打卡店 MZTWX；Staff.gs 第 18、19 段）
  'orgEnableMztWx202611', 'orgEnableMztWxRollback202611', 'clockAddMztWx202611', 'clockAddMztWxRollback202611',
  'orgDisableOps202610', 'orgDisableOpsRollback202610',
  // 2026-10-16：公告專區自動登入電子佈告欄（StaffClock.gs SSO 節）
  'ssoTicket', 'svcSsoRedeem',
  // 2026-10-17：個人帳號第二期，依單位＋職稱給權限（PermActions.gs）
  'permInit', 'permMapGet', 'permMapSave', 'permExList', 'permExSave', 'permExRevoke',
  'permStoreGet', 'permStoreSave', 'myPerms', 'permAuditList', 'permAuditSeen', 'permWho',
  // 2026-10-18：第三期表單簽核（Approvals.gs；契約 docs/approvals/api.md）。jobs 專用的全域函式（apvFile*_／apvDigest_ 等）刻意不在這裡
  'apvSetup', 'apvThresholdGet', 'apvThresholdSave', 'apvRoutePreview', 'apvMine', 'apvTodo', 'apvGet', 'apvList', 'apvExport', 'apvFileMeta',
  'apvSubmit', 'apvResubmit', 'apvWithdraw', 'apvDecide', 'apvSign', 'apvHandle', 'apvReassign', 'apvVoid',
  // 2026-11-18 匯款清單（Approvals.gs 第 11 節，docs/remit/progress.md）
  'apvRemitList', 'apvRemitSummary', 'apvVendorList', 'apvVendorNames', 'apvAcctGet', 'apvRemitMark', 'apvRemitUnmark', 'apvVendorSave', 'apvVendorToggle', 'apvAcctSave',
  // 2026-12-08 例行款＋手動新增匯款（Approvals.gs 第 12 節）。apvRecurList 是讀取，其餘寫入（上鎖）
  'apvRecurList', 'apvRecurSave', 'apvRecurToggle', 'apvRemitAdd', 'apvRemitItemEdit', 'apvRemitItemSkip', 'apvRemitItemDelete',
  // 2026-12-09 匯款清單「薪資」分頁（RemitSalary.gs，docs/remit-salary/progress.md）。apvSalaryPaidList 是讀取，其餘寫入（上鎖）；都不推損益
  'apvSalaryPaidList', 'apvSalaryPaidMark', 'apvSalaryPaidUnmark',
  // 2026-12-13 差旅餐費（Approvals.gs 第 13 節）。apvTravelCfgGet／apvTravelQuote 是讀取（不寫表），apvTravelCfgSave 寫入（上鎖、只有 admin）；apvTravelAuth_／GeoPrep_／GeoPut_／SnapPut_ 是 jobs 專用，不在這裡
  'apvTravelCfgGet', 'apvTravelCfgSave', 'apvTravelQuote',
  // 2026-12-28 個人代墊費用歸屬單位（Approvals.gs 第 2b 節，docs/approvals/adv-cost-unit.md）：可選單位，純讀取
  'apvCostUnits',
  // 2026-12-14 個人代墊月底彙整清單（ApprovalAdvMonthly.gs；docs/approvals/adv-matrix.md）。List／Get 是讀取，Decide／Resend 寫入（上鎖）；產生清單 apvAdvMonthlyRun_ 是 jobs 專用，不在這裡
  'apvAdvMonthlyList', 'apvAdvMonthlyGet', 'apvAdvMonthlyDecide', 'apvAdvMonthlyResend',
  // 2026-10-18：門市營運系統（StoreOps.gs）；永遠不可列進 minikit readActions 與 dryrun READ_ACTIONS
  'svcStoreRedeem', 'svcStoreWho', 'svcStoreRoster',
  // 2026-12-30：排班頁新增同仁後自動對上同仁名單（寫入，上鎖）
  'svcStoreHireLink',
  // 2026-10-28：值班主管本人的申請改由上層審（docs/req-upper）。attUpperGaps 是純讀取（人資主管／admin 才有內容），首頁提醒用
  'attUpperGaps',
  // 2026-10-28：薪酬管理「差異清單＋一鍵帶入」（StaffClock.gs 末節）。純讀取，要 payroll.write；寫入仍由薪酬頁走 payroll_master_set
  'payrollStaffRoster',
  // 2026-11-05：跨店支援時數自動帶入（mala-clock-in docs/support-auto/spec.md §2）。純讀取，要 payroll.write；同仁 ↔ 各店打卡帳號對照
  'payrollXmap',
  // 2026-12-25：薪酬計算首頁提醒「有打卡、還沒建薪資主檔的新人」（Approvals.gs；只回給負責該單位的單位會計；沒設有效會計的單位與「單位不明」只給 apvAcctCanEdit_＝系統管理者或財務部主管）。純讀取
  'payrollNoMasterAlerts',
  // 2026-10-25：區域（督導負責區，Regions.gs；docs/regions/spec.md 第 9 節）。regionList／regionCheck 是讀取；regionSave／regionSwitch 寫入（上鎖）
  'regionList', 'regionSave', 'regionCheck', 'regionSwitch',
  // 2026-10-25：LINE 認身分的人資操作（LineAuth.gs；docs/line-auth/spec.md §3.2）。lineRevoke 寫入（上鎖）、lineAuthLog 讀取。
  // ⚠ 給 mini 路由用的 LINE 全域函式（LineAuth.gs 內結尾底線的那三支）刻意不在這裡，也不可加進來
  'lineRevoke', 'lineAuthLog',
  // 2026-10-24：貨單核對（PurchaseSso.gs）；永遠不可列進 minikit readActions 與 dryrun READ_ACTIONS
  'svcPurchaseRedeem', 'svcPurchaseWho',
  // 2026-10-26：績效評核（Eval.gs；docs/eval/plan.md）。寫入由 Eval.gs evWithLock_ 自己上鎖，刻意不列 MUTATING_ACTIONS（避免重複取鎖）
  'evSetup', 'evMe', 'evPeerSubmit', 'evSelfSubmit', 'evMyScores', 'evNewbieList', 'evNewbieSubmit', 'evUnitResults', 'evPersonDetail',
  'evSupSave', 'evBankGet', 'evBankSave', 'evTplSave', 'evWageSave', 'evGradeSave', 'evFinalize', 'evUnfinalize', 'evImportPreview', 'evImportCommit',
  // 2026-10-27：營運巡檢（Inspect.gs；docs/inspection/spec.md）。inspMe／inspList／inspGet 讀取；inspSetup／inspSubmit／inspVoid 寫入（inspWithLock_ 自己上鎖）
  'inspSetup', 'inspMe', 'inspList', 'inspGet', 'inspSubmit', 'inspVoid', 'inspBankGet', 'inspBankSave',
  // 2026-12-22：行銷部門年度計畫（MktPlan.gs）。mktplanMeta／mktplanGet／mktplanHistory 讀取；mktplanSetup／mktplanCreate／mktplanCellSave／mktplanImport 寫入（mktWithLock_ 自己上鎖，不列 MUTATING_ACTIONS）
  'mktplanSetup', 'mktplanMeta', 'mktplanGet', 'mktplanHistory', 'mktplanCreate', 'mktplanCellSave', 'mktplanImport',
  // 2026-12-25：工程部門新店工程（Eng.gs；docs/eng/spec.md B 節）。讀取 10 支（engMe／engProjectList／engProjectGet／engTodoList／engTplGet／engHvTplGet／engDocFolders／engDocList／engAlerts／engHistory），其餘寫入（engWithLock_ 自己上鎖，不列 MUTATING_ACTIONS）。
  // ⚠ 檔案用的全域函式（EngFiles.gs 內結尾底線的 engFile*_ 與 engFilesCheck_／engFilesBind_）刻意不在這裡，也不可加進來
  'engMe', 'engProjectList', 'engProjectGet', 'engTodoList', 'engTplGet', 'engDocFolders',
  'engDocList', 'engAlerts', 'engHistory', 'engSetup', 'engProjectCreate', 'engProjectSave',
  'engProjectVoid', 'engStationPlan', 'engStationDone', 'engTodoSave', 'engTodoCheck', 'engTodoVoid',
  'engTplSave', 'engTplImport', 'engChangeCreate', 'engChangeSave', 'engChangeSign', 'engChangeNotify',
  'engChangeDone', 'engChangeVoid', 'engBillAdd', 'engBillVoid', 'engDiarySave', 'engDiaryVoid',
  'engHvStart', 'engHvItemSave', 'engHvItemVoid', 'engHvItemCheck', 'engDefectFix', 'engDefectRecheck',
  'engHvTplGet', 'engHvTplSave',
  'engDocAdd', 'engDocSave', 'engDocVoid', 'engGoLive', 'engPurgeTest', 'engPmSave',
  // 2026-12-26：工程部門第二批（報修派工＋廠商；docs/eng/spec-batch2.md 5.0～5.3）。讀取 6 支（engExtMe／engExtAlerts／engVendorList／engVendorGet／engRepairList／engRepairGet），寫入 14 支（engWithLock_ 自己上鎖，不列 MUTATING_ACTIONS）。
  // 第三批（費用）、第四批（設備）的 action 各自上線時再加。⚠ 底線結尾的函式（engExtFileReadable_ 等）刻意不在這裡，也不可加進來
  'engExtMe', 'engExtAlerts', 'engExtSetup', 'engExtGoLive', 'engExtPurge', 'engExtSettingSave',
  'engVendorList', 'engVendorGet', 'engVendorSave', 'engVendorOff', 'engVendorQuoteAdd', 'engVendorQuoteVoid',
  'engRepairList', 'engRepairGet', 'engRepairCreate', 'engRepairSave', 'engRepairStep', 'engRepairBack', 'engRepairNote', 'engRepairVoid',
  // 2026-12-26：工程部門第三批（加盟店費用與對帳單；docs/eng/spec-batch2.md 5.4）。讀取 5 支（engPriceList／engFeeList／engFeeGet／engStmtList／engStmtGet），寫入 10 支（engWithLock_ 自己上鎖，不列 MUTATING_ACTIONS）。
  // ⚠ 每月產生對帳單的排程函式（EngFee.gs 的 engFeeMonthJob_）由 kit 直接呼叫，刻意不在這裡，也不可加進來
  'engPriceList', 'engPriceSave', 'engPriceSet', 'engPriceVoid',
  'engFeeList', 'engFeeGet', 'engFeeSave', 'engFeeSign', 'engFeeVoid',
  'engStmtList', 'engStmtGet', 'engStmtGenerate', 'engStmtConfirm', 'engStmtVoid', 'engStmtPay',
  // 2026-12-26：工程部門第四批（設備與保養；docs/eng/spec-batch2.md 5.5）。讀取 2 支（engEquipList／engEquipGet），寫入 4 支（engEquipSave／engEquipRetire／engMaintAdd／engMaintVoid；engWithLock_ 自己上鎖，不列 MUTATING_ACTIONS）。
  // ⚠ 報修連設備用的 engEquipCheck_、首頁提醒用的 engEquipAlerts_ 都是底線函式，刻意不在這裡，也不可加進來
  'engEquipList', 'engEquipGet', 'engEquipSave', 'engEquipRetire', 'engMaintAdd', 'engMaintVoid',
  // 2026-11-02：AI 小幫手管理（AiHelp.gs；docs/ai-helper/spec.md §8）。寫入由 AiHelp.gs aihWithLock_ 自己上鎖，不列 MUTATING_ACTIONS。
  // ⚠ 給 Mac mini node 路由用的全域函式（AiHelp.gs 內結尾底線那 8 支）刻意不在這裡，也不可加進來（test/ai-help.mock.test.mjs 會比對 Code.gs 全文）
  'aihSetup', 'aihKbList', 'aihKbSave', 'aihKbImport', 'aihKbHist', 'aihPendingList', 'aihPendingSet', 'aihUsage', 'aihLogList', 'aihPauseSet',
  // 2026-11-10：首頁少等。一次讀多筆白名單內的純讀取（見下方 CODE_BATCH_READ_ACTIONS）；純讀取，不上鎖
  'batchRead',
  // 2026-11-17：我的資料 → 設定（Prefs.gs；docs/alert-prefs/spec.md）。myPrefsGet 讀取、myPrefsSave 寫入（上鎖）；都只碰自己的
  'myPrefsGet', 'myPrefsSave',
  // 2027-01-01：住宿同仁自己的宿舍合約（DormSelf.gs）。兩支都是純讀取：dormMine 只回本人、dormRenewStatus 要 dorm.read／dorm.write。
  // 確認續租（寫入）要當場重讀宿舍後端，走 Mac mini 路由 svc/dorm-renew，不在這裡；⚠ 結尾底線的 dormSelf*_ 也不可加進來（其中一支會回通行碼）
  'dormMine', 'dormRenewStatus'];

// batchRead 的白名單（2026-11-10，首頁少等）。必須與前端 platform/dryrun.js BATCH_READ_ACTIONS 逐字一致（test/batch-read.mock.test.mjs 比對）。
// 進來的條件，三條缺一不可：① 純讀取（不寫試算表、不在 dispatch_ 的 MUTATING_ACTIONS 內）② 首頁 badge()／alerts() 會用到
// ③ 內部（含它呼叫到的所有函式）完全不呼叫 UrlFetchApp——會去問 Google 或外部的慢請求不准進來，免得拖住同一批的其他筆。
// 不收：寫入、ssoTicket／svc* 這類有副作用或給機器用的、batchRead 自己（不准巢狀）。
var CODE_BATCH_READ_ACTIONS = ['clockAlerts', 'regionList', 'apvTodo', 'permMapGet', 'permAuditList', 'permStoreGet',
  'staffList', 'myProfile', 'unitPending', 'attUpperGaps', 'evMe', 'evNewbieList', 'aihPendingList', 'engAlerts', 'engExtAlerts', 'dormMine'];
var CODE_BATCH_MAX = 20;
var CODE_BATCH_MSG_TOO_MANY = '一次最多讀取 20 筆';
var CODE_MSG_BAD_REQUEST = '請求格式錯誤';
var CODE_MSG_UNKNOWN_ACTION = '不支援的操作';
var CODE_MSG_INTERNAL_ERROR = '系統忙碌中，請稍後再試';

function doPost(e) {
  var result;
  try {
    result = dispatch_(e);
  } catch (err) {
    logInternalError_(err);
    result = { ok: false, error: CODE_MSG_INTERNAL_ERROR };
  }
  return jsonOutput_(result);
}

/** 未預期例外只留在伺服器端記錄，絕不把 err.message 原文送給前端（會洩漏分頁名／函式名等內部結構） */
function logInternalError_(err) {
  var message = (err && err.message) ? err.message : String(err);
  var stack = (err && err.stack) ? err.stack : '';
  console.error('[doPost] unexpected error: ' + message + (stack ? '\n' + stack : ''));
}

function doGet(e) {
  // 健康檢查，不接受任何 action（e 完全不解析）
  return jsonOutput_({ ok: true, data: { service: 'dzy-platform' } });
}

/** 解析 body、白名單檢查、分派到對應 handler。任何格式問題都回一般物件，不拋例外往外丟 */
function dispatch_(e) {
  // 區域快取（Regions.gs）只活在同一次請求：每次進來先清（mini 常駐行程的全域變數會跨請求留著）
  if (typeof regionCtxReset_ === 'function') regionCtxReset_();
  if (typeof permActingReset_ === 'function') permActingReset_();   // 兼任店長對照（Perms.gs）同理
  var body = parseJsonBody_(e);
  if (body === null) {
    return { ok: false, error: CODE_MSG_BAD_REQUEST };
  }

  var action = body.action;
  if (typeof action !== 'string' || !action) {
    return { ok: false, error: CODE_MSG_BAD_REQUEST };
  }
  if (CODE_ALLOWED_ACTIONS.indexOf(action) === -1) {
    return { ok: false, error: CODE_MSG_UNKNOWN_ACTION };
  }

  var token = body.token;
  var payload = (body.payload && typeof body.payload === 'object') ? body.payload : {};
  var ipHash = codeIpHash_(e);

  // 會寫入試算表的動作要拿全域鎖：Apps Script 允許並發執行，
  // 兩個管理者同時建帳號會各自用 appendRow 前的列數推 id，撞出重複資料列。
  // 唯讀動作（login/me/listUsers/listRoles）不上鎖，登入速度不受影響。
  var MUTATING_ACTIONS = { saveUser: 1, setActive: 1, resetPassword: 1, changePassword: 1,
    claimSubmit: 1, forgotReset: 1, saveMyProfile: 1, staffImport: 1, staffAdd: 1, staffConfirm: 1,
    staffReject: 1, staffSetActive: 1, staffUnclaim: 1, staffUnlockReset: 1, staffEdit: 1,
    logout: 1, unitApprove: 1, unitReject: 1, applySubmit: 1, applyApprove: 1, applyReject: 1,
    staffCreateByUnit: 1, staffLeave: 1, staffLeaveCancel: 1, staffRename: 1, staffReinstate: 1,
    clockMapBuild: 1, clockMapDecide: 1, clockCandidateCreate: 1, clockCandidateDismiss: 1,
    clockOutboxRetry: 1, clockOutboxCancel: 1, clockSetHome: 1, clockOldHomeDecide: 1, clockLink: 1, clockAddHome: 1,
    orgUpgrade2026: 1, orgRollback2026: 1, orgUpgrade202610: 1, orgRollback202610: 1, orgRename202610: 1, orgRenameRollback202610: 1, orgAddBranddev202610: 1, orgAddBranddevRollback202610: 1, orgEnableMztMc202610: 1, orgEnableMztMcRollback202610: 1, clockAddMztMc202610: 1, clockAddMztMcRollback202610: 1, orgEnableMztRg202611: 1, orgEnableMztRgRollback202611: 1, clockAddMztRg202611: 1, clockAddMztRgRollback202611: 1, orgEnableMztWx202611: 1, orgEnableMztWxRollback202611: 1, clockAddMztWx202611: 1, clockAddMztWxRollback202611: 1, orgDisableOps202610: 1, orgDisableOpsRollback202610: 1,
    permInit: 1, permMapSave: 1, permExSave: 1, permExRevoke: 1, permStoreSave: 1, permAuditSeen: 1,
    apvSetup: 1, apvThresholdSave: 1, apvSubmit: 1, apvResubmit: 1, apvWithdraw: 1, apvDecide: 1, apvSign: 1, apvHandle: 1, apvReassign: 1, apvVoid: 1,
    apvRemitMark: 1, apvRemitUnmark: 1, apvVendorSave: 1, apvVendorToggle: 1, apvAcctSave: 1,
    apvRecurSave: 1, apvRecurToggle: 1, apvRemitAdd: 1, apvRemitItemEdit: 1, apvRemitItemSkip: 1, apvRemitItemDelete: 1,
    apvSalaryPaidMark: 1, apvSalaryPaidUnmark: 1, apvTravelCfgSave: 1, apvAdvMonthlyDecide: 1, apvAdvMonthlyResend: 1,
    regionSave: 1, regionSwitch: 1, lineRevoke: 1, myPrefsSave: 1, svcStoreHireLink: 1 };
  if (MUTATING_ACTIONS[action]) {
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(20000)) {
      return { ok: false, error: CODE_MSG_INTERNAL_ERROR };
    }
    try {
      return dispatchAction_(action, token, payload, ipHash);
    } finally {
      lock.releaseLock();
    }
  }
  return dispatchAction_(action, token, payload, ipHash);
}

/**
 * 來源雜湊（2026-10-12）：Apps Script 拿不到 client IP，回空字串（login 改用全域桶）。
 * 執行環境若在事件物件放了 e.clientIp（字串；例如 minikit 執行器從 X-Forwarded-For 最後一段取出），
 * 就取 SHA-256 前 12 bytes 的十六進位（24 字，純英數字，不會觸發公式防護），原始 IP 不落地。
 */
function codeIpHash_(e) {
  var ip = e && typeof e.clientIp === 'string' ? e.clientIp.trim().slice(0, 64) : '';
  if (!ip) return '';
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, 'dzy-ip:' + ip);
  var hex = '';
  for (var i = 0; i < 12; i++) hex += ((digest[i] + 256) % 256 + 256).toString(16).slice(1);
  return hex;
}

function dispatchAction_(action, token, payload, ipHash) {
  switch (action) {
    case 'login':
      return handleLogin_(payload, ipHash);
    case 'me':
      return handleMe_(token);
    case 'listUsers':
      return handleListUsers_(token);
    case 'saveUser':
      return handleSaveUser_(token, payload);
    case 'setActive':
      return handleSetActive_(token, payload);
    case 'resetPassword':
      return handleResetPassword_(token, payload);
    case 'listRoles':
      return handleListRoles_(token);
    case 'changePassword':
      // 本人改自己的密碼，不需要 platform.users（見 Users.gs §5b 說明）
      return handleChangePassword_(token, payload);
    case 'orgOptions': return handleOrgOptions_();
    case 'claimLookup': return handleClaimLookup_(payload);
    case 'claimSubmit': return handleClaimSubmit_(payload);
    case 'forgotReset': return handleForgotReset_(payload);
    case 'myProfile': return handleMyProfile_(token);
    case 'saveMyProfile': return handleSaveMyProfile_(token, payload);
    case 'myUnit': return handleMyUnit_(token);
    case 'staffList': return handleStaffList_(token);
    case 'staffImport': return handleStaffImport_(token, payload);
    case 'staffAdd': return handleStaffAdd_(token, payload);
    case 'staffConfirm': return handleStaffConfirm_(token, payload);
    case 'staffReject': return handleStaffReject_(token, payload);
    case 'staffSetActive': return handleStaffSetActive_(token, payload);
    case 'staffUnclaim': return handleStaffUnclaim_(token, payload);
    case 'staffUnlockReset': return handleStaffUnlockReset_(token, payload);
    case 'staffEdit': return handleStaffEdit_(token, payload);
    case 'logout': return handleLogout_(token);
    case 'unitPending': return handleUnitPending_(token);
    case 'unitApprove': return handleUnitApprove_(token, payload);
    case 'unitReject': return handleUnitReject_(token, payload);
    case 'applySubmit': return handleApplySubmit_(payload);
    case 'applyStatus': return handleApplyStatus_(payload);
    case 'applyApprove': return handleApplyApprove_(token, payload);
    case 'applyReject': return handleApplyReject_(token, payload);
    case 'staffCreateByUnit': return handleStaffCreateByUnit_(token, payload);
    case 'staffLeave': return handleStaffLeave_(token, payload);
    case 'staffLeaveCancel': return handleStaffLeaveCancel_(token, payload);
    case 'staffLeaveChecklist': return handleStaffLeaveChecklist_(token, payload);
    case 'staffRename': return handleStaffRename_(token, payload);
    case 'staffReinstate': return handleStaffReinstate_(token, payload);
    case 'staffUnitList': return handleStaffUnitList_(token, payload);
    case 'clockMapBuild': return handleClockMapBuild_(token);
    case 'clockMapList': return handleClockMapList_(token);
    case 'clockMapDecide': return handleClockMapDecide_(token, payload);
    case 'clockCandidateCreate': return handleClockCandidateCreate_(token, payload);
    case 'clockCandidateDismiss': return handleClockCandidateDismiss_(token, payload);
    case 'clockOutboxRetry': return handleClockOutboxRetry_(token, payload);
    case 'clockSetHome': return handleClockSetHome_(token, payload);
    case 'clockOutboxCancel': return handleClockOutboxCancel_(token, payload);
    case 'clockAddHome': return handleClockAddHome_(token, payload);
    case 'clockOldHomeDecide': return handleClockOldHomeDecide_(token, payload);
    case 'clockLink': return handleClockLink_(token, payload);
    case 'clockJobStatus': return handleClockJobStatus_(token, payload);
    case 'clockAlerts': return handleClockAlerts_(token);
    case 'svcDirectory': return handleSvcDirectory_(payload);
    case 'ssoTicket': return handleSsoTicket_(token, payload);
    case 'svcSsoRedeem': return handleSvcSsoRedeem_(payload);
    case 'orgUpgrade2026': return handleOrgUpgrade_(token, payload);
    case 'orgRollback2026': return handleOrgRollback_(token);
    case 'orgUpgrade202610': return handleOrgUpgrade202610_(token, payload);
    case 'orgRollback202610': return handleOrgRollback202610_(token);
    case 'orgRename202610': return handleOrgRename202610_(token, payload);
    case 'orgRenameRollback202610': return handleOrgRenameRollback202610_(token, payload);
    case 'orgAddBranddev202610': return handleOrgAddBranddev202610_(token, payload);
    case 'orgAddBranddevRollback202610': return handleOrgAddBranddevRollback202610_(token, payload);
    case 'orgEnableMztMc202610': return handleOrgEnableMztMc202610_(token, payload);
    case 'orgEnableMztMcRollback202610': return handleOrgEnableMztMcRollback202610_(token, payload);
    case 'clockAddMztMc202610': return handleClockAddMztMc202610_(token, payload);
    case 'clockAddMztMcRollback202610': return handleClockAddMztMcRollback202610_(token, payload);
    case 'orgEnableMztRg202611': return handleOrgEnableMztRg202611_(token, payload);
    case 'orgEnableMztRgRollback202611': return handleOrgEnableMztRgRollback202611_(token, payload);
    case 'clockAddMztRg202611': return handleClockAddMztRg202611_(token, payload);
    case 'clockAddMztRgRollback202611': return handleClockAddMztRgRollback202611_(token, payload);
    case 'orgEnableMztWx202611': return handleOrgEnableMztWx202611_(token, payload);
    case 'orgEnableMztWxRollback202611': return handleOrgEnableMztWxRollback202611_(token, payload);
    case 'clockAddMztWx202611': return handleClockAddMztWx202611_(token, payload);
    case 'clockAddMztWxRollback202611': return handleClockAddMztWxRollback202611_(token, payload);
    case 'orgDisableOps202610': return handleOrgDisableOps202610_(token, payload);
    case 'orgDisableOpsRollback202610': return handleOrgDisableOpsRollback202610_(token, payload);
    case 'permInit': return handlePermInit_(token);
    case 'permMapGet': return handlePermMapGet_(token);
    case 'permMapSave': return handlePermMapSave_(token, payload);
    case 'permExList': return handlePermExList_(token, payload);
    case 'permExSave': return handlePermExSave_(token, payload);
    case 'permExRevoke': return handlePermExRevoke_(token, payload);
    case 'permStoreGet': return handlePermStoreGet_(token);
    case 'permStoreSave': return handlePermStoreSave_(token, payload);
    case 'myPerms': return handleMyPerms_(token);
    case 'myPrefsGet': return handleMyPrefsGet_(token);
    case 'myPrefsSave': return handleMyPrefsSave_(token, payload);
    case 'dormMine': return handleDormMine_(token);
    case 'dormRenewStatus': return handleDormRenewStatus_(token);
    case 'permAuditList': return handlePermAuditList_(token, payload);
    case 'permAuditSeen': return handlePermAuditSeen_(token, payload);
    case 'permWho': return handlePermWho_(token, payload);
    case 'apvThresholdGet': return handleApvThresholdGet_(token);
    case 'apvSetup': return handleApvSetup_(token);
    case 'apvThresholdSave': return handleApvThresholdSave_(token, payload);
    case 'apvRoutePreview': return handleApvRoutePreview_(token, payload);
    case 'apvCostUnits': return handleApvCostUnits_(token);
    case 'apvMine': return handleApvMine_(token, payload);
    case 'apvTodo': return handleApvTodo_(token);
    case 'apvGet': return handleApvGet_(token, payload);
    case 'apvList': return handleApvList_(token, payload);
    case 'apvExport': return handleApvExport_(token, payload);
    case 'apvFileMeta': return handleApvFileMeta_(token, payload);
    case 'apvSubmit': return handleApvSubmit_(token, payload);
    case 'apvResubmit': return handleApvResubmit_(token, payload);
    case 'apvWithdraw': return handleApvWithdraw_(token, payload);
    case 'apvDecide': return handleApvDecide_(token, payload);
    case 'apvSign': return handleApvSign_(token, payload);
    case 'apvHandle': return handleApvHandle_(token, payload);
    case 'apvReassign': return handleApvReassign_(token, payload);
    case 'apvVoid': return handleApvVoid_(token, payload);
    case 'apvRemitList': return handleApvRemitList_(token, payload);
    case 'apvRemitSummary': return handleApvRemitSummary_(token);
    case 'apvVendorList': return handleApvVendorList_(token);
    case 'apvVendorNames': return handleApvVendorNames_(token);
    case 'apvAcctGet': return handleApvAcctGet_(token);
    case 'apvRemitMark': return handleApvRemitMark_(token, payload);
    case 'apvRemitUnmark': return handleApvRemitUnmark_(token, payload);
    case 'apvVendorSave': return handleApvVendorSave_(token, payload);
    case 'apvVendorToggle': return handleApvVendorToggle_(token, payload);
    case 'apvAcctSave': return handleApvAcctSave_(token, payload);
    case 'apvTravelCfgGet': return handleApvTravelCfgGet_(token);
    case 'apvTravelCfgSave': return handleApvTravelCfgSave_(token, payload);
    case 'apvTravelQuote': return handleApvTravelQuote_(token, payload);
    case 'apvAdvMonthlyList': return handleApvAdvMonthlyList_(token, payload);
    case 'apvAdvMonthlyGet': return handleApvAdvMonthlyGet_(token, payload);
    case 'apvAdvMonthlyDecide': return handleApvAdvMonthlyDecide_(token, payload);
    case 'apvAdvMonthlyResend': return handleApvAdvMonthlyResend_(token, payload);
    case 'apvSalaryPaidList': return handleApvSalaryPaidList_(token, payload);
    case 'apvSalaryPaidMark': return handleApvSalaryPaidMark_(token, payload);
    case 'apvSalaryPaidUnmark': return handleApvSalaryPaidUnmark_(token, payload);
    case 'apvRecurList': return handleApvRecurList_(token);
    case 'apvRecurSave': return handleApvRecurSave_(token, payload);
    case 'apvRecurToggle': return handleApvRecurToggle_(token, payload);
    case 'apvRemitAdd': return handleApvRemitAdd_(token, payload);
    case 'apvRemitItemEdit': return handleApvRemitItemEdit_(token, payload);
    case 'apvRemitItemSkip': return handleApvRemitItemSkip_(token, payload);
    case 'apvRemitItemDelete': return handleApvRemitItemDelete_(token, payload);
    case 'svcStoreRedeem': return handleSvcStoreRedeem_(payload);
    case 'svcStoreWho': return handleSvcStoreWho_(payload);
    case 'svcStoreRoster': return handleSvcStoreRoster_(payload);
    case 'svcStoreHireLink': return handleSvcStoreHireLink_(payload);
    case 'attUpperGaps': return handleAttUpperGaps_(token);
    case 'payrollStaffRoster': return handlePayrollStaffRoster_(token, payload);
    case 'payrollXmap': return handlePayrollXmap_(token, payload);
    case 'payrollNoMasterAlerts': return handlePayrollNoMasterAlerts_(token);
    case 'regionList': return handleRegionList_(token);
    case 'regionSave': return handleRegionSave_(token, payload);
    case 'regionCheck': return handleRegionCheck_(token);
    case 'regionSwitch': return handleRegionSwitch_(token, payload);
    case 'lineRevoke': return handleLineRevoke_(token, payload);
    case 'lineAuthLog': return handleLineAuthLog_(token, payload);
    case 'svcPurchaseRedeem': return handleSvcPurchaseRedeem_(payload);
    case 'svcPurchaseWho': return handleSvcPurchaseWho_(payload);
    case 'evSetup': return handleEvSetup_(token);
    case 'evMe': return handleEvMe_(token);
    case 'evPeerSubmit': return handleEvPeerSubmit_(token, payload);
    case 'evSelfSubmit': return handleEvSelfSubmit_(token, payload);
    case 'evMyScores': return handleEvMyScores_(token);
    case 'evNewbieList': return handleEvNewbieList_(token);
    case 'evNewbieSubmit': return handleEvNewbieSubmit_(token, payload);
    case 'evUnitResults': return handleEvUnitResults_(token, payload);
    case 'evPersonDetail': return handleEvPersonDetail_(token, payload);
    case 'evSupSave': return handleEvSupSave_(token, payload);
    case 'evBankGet': return handleEvBankGet_(token, payload);
    case 'evBankSave': return handleEvBankSave_(token, payload);
    case 'evTplSave': return handleEvTplSave_(token, payload);
    case 'evWageSave': return handleEvWageSave_(token, payload);
    case 'evGradeSave': return handleEvGradeSave_(token, payload);
    case 'evFinalize': return handleEvFinalize_(token, payload);
    case 'evUnfinalize': return handleEvUnfinalize_(token, payload);
    case 'evImportPreview': return handleEvImportPreview_(token, payload);
    case 'evImportCommit': return handleEvImportCommit_(token, payload);
    // 2026-10-27：營運巡檢（Inspect.gs；docs/inspection/spec.md）。寫入由 inspWithLock_ 自己上鎖，不列 MUTATING_ACTIONS
    case 'inspSetup': return handleInspSetup_(token);
    case 'inspMe': return handleInspMe_(token);
    case 'inspList': return handleInspList_(token, payload);
    case 'inspGet': return handleInspGet_(token, payload);
    case 'inspSubmit': return handleInspSubmit_(token, payload);
    case 'inspVoid': return handleInspVoid_(token, payload);
    case 'inspBankGet': return handleInspBankGet_(token, payload);
    case 'inspBankSave': return handleInspBankSave_(token, payload);
    // 2026-12-22：行銷部門年度計畫（MktPlan.gs）。每支自己驗權限；寫入自己上鎖
    case 'mktplanSetup': return handleMktplanSetup_(token);
    case 'mktplanMeta': return handleMktplanMeta_(token);
    case 'mktplanGet': return handleMktplanGet_(token, payload);
    case 'mktplanHistory': return handleMktplanHistory_(token, payload);
    case 'mktplanCreate': return handleMktplanCreate_(token, payload);
    case 'mktplanCellSave': return handleMktplanCellSave_(token, payload);
    case 'mktplanImport': return handleMktplanImport_(token, payload);
    // 2026-12-25：工程部門新店工程（Eng.gs）。每支自己驗權限；寫入自己上鎖（engWithLock_）
    case 'engMe': return handleEngMe_(token, payload);
    case 'engProjectList': return handleEngProjectList_(token, payload);
    case 'engProjectGet': return handleEngProjectGet_(token, payload);
    case 'engTodoList': return handleEngTodoList_(token, payload);
    case 'engTplGet': return handleEngTplGet_(token);
    case 'engDocFolders': return handleEngDocFolders_(token);
    case 'engDocList': return handleEngDocList_(token, payload);
    case 'engAlerts': return handleEngAlerts_(token);
    case 'engHistory': return handleEngHistory_(token, payload);
    case 'engSetup': return handleEngSetup_(token);
    case 'engProjectCreate': return handleEngProjectCreate_(token, payload);
    case 'engProjectSave': return handleEngProjectSave_(token, payload);
    case 'engProjectVoid': return handleEngProjectVoid_(token, payload);
    case 'engStationPlan': return handleEngStationPlan_(token, payload);
    case 'engStationDone': return handleEngStationDone_(token, payload);
    case 'engTodoSave': return handleEngTodoSave_(token, payload);
    case 'engTodoCheck': return handleEngTodoCheck_(token, payload);
    case 'engTodoVoid': return handleEngTodoVoid_(token, payload);
    case 'engTplSave': return handleEngTplSave_(token, payload);
    case 'engPmSave': return handleEngPmSave_(token, payload);
    case 'engTplImport': return handleEngTplImport_(token, payload);
    case 'engChangeCreate': return handleEngChangeCreate_(token, payload);
    case 'engChangeSave': return handleEngChangeSave_(token, payload);
    case 'engChangeSign': return handleEngChangeSign_(token, payload);
    case 'engChangeNotify': return handleEngChangeNotify_(token, payload);
    case 'engChangeDone': return handleEngChangeDone_(token, payload);
    case 'engChangeVoid': return handleEngChangeVoid_(token, payload);
    case 'engBillAdd': return handleEngBillAdd_(token, payload);
    case 'engBillVoid': return handleEngBillVoid_(token, payload);
    case 'engDiarySave': return handleEngDiarySave_(token, payload);
    case 'engDiaryVoid': return handleEngDiaryVoid_(token, payload);
    case 'engHvTplGet': return handleEngHvTplGet_(token);
    case 'engHvTplSave': return handleEngHvTplSave_(token, payload);
    case 'engHvStart': return handleEngHvStart_(token, payload);
    case 'engHvItemSave': return handleEngHvItemSave_(token, payload);
    case 'engHvItemVoid': return handleEngHvItemVoid_(token, payload);
    case 'engHvItemCheck': return handleEngHvItemCheck_(token, payload);
    case 'engDefectFix': return handleEngDefectFix_(token, payload);
    case 'engDefectRecheck': return handleEngDefectRecheck_(token, payload);
    case 'engDocAdd': return handleEngDocAdd_(token, payload);
    case 'engDocSave': return handleEngDocSave_(token, payload);
    case 'engDocVoid': return handleEngDocVoid_(token, payload);
    case 'engGoLive': return handleEngGoLive_(token, payload);
    case 'engPurgeTest': return handleEngPurgeTest_(token, payload);
    // 2026-12-26：工程部門第二批（報修派工＋廠商）。EngExt.gs 一定在；廠商、報修的 handler 在別的檔，檔案還沒進來時回「還沒部署」，不讓整個後端壞掉
    case 'engExtMe': return handleEngExtMe_(token, payload);
    case 'engExtAlerts': return handleEngExtAlerts_(token);
    case 'engExtSetup': return handleEngExtSetup_(token, payload);
    case 'engExtGoLive': return handleEngExtGoLive_(token, payload);
    case 'engExtPurge': return handleEngExtPurge_(token, payload);
    case 'engExtSettingSave': return handleEngExtSettingSave_(token, payload);
    case 'engVendorList': return typeof handleEngVendorList_ === 'function' ? handleEngVendorList_(token, payload) : codeExtMissing_();
    case 'engVendorGet': return typeof handleEngVendorGet_ === 'function' ? handleEngVendorGet_(token, payload) : codeExtMissing_();
    case 'engVendorSave': return typeof handleEngVendorSave_ === 'function' ? handleEngVendorSave_(token, payload) : codeExtMissing_();
    case 'engVendorOff': return typeof handleEngVendorOff_ === 'function' ? handleEngVendorOff_(token, payload) : codeExtMissing_();
    case 'engVendorQuoteAdd': return typeof handleEngVendorQuoteAdd_ === 'function' ? handleEngVendorQuoteAdd_(token, payload) : codeExtMissing_();
    case 'engVendorQuoteVoid': return typeof handleEngVendorQuoteVoid_ === 'function' ? handleEngVendorQuoteVoid_(token, payload) : codeExtMissing_();
    case 'engRepairList': return typeof handleEngRepairList_ === 'function' ? handleEngRepairList_(token, payload) : codeExtMissing_();
    case 'engRepairGet': return typeof handleEngRepairGet_ === 'function' ? handleEngRepairGet_(token, payload) : codeExtMissing_();
    case 'engRepairCreate': return typeof handleEngRepairCreate_ === 'function' ? handleEngRepairCreate_(token, payload) : codeExtMissing_();
    case 'engRepairSave': return typeof handleEngRepairSave_ === 'function' ? handleEngRepairSave_(token, payload) : codeExtMissing_();
    case 'engRepairStep': return typeof handleEngRepairStep_ === 'function' ? handleEngRepairStep_(token, payload) : codeExtMissing_();
    case 'engRepairBack': return typeof handleEngRepairBack_ === 'function' ? handleEngRepairBack_(token, payload) : codeExtMissing_();
    case 'engRepairNote': return typeof handleEngRepairNote_ === 'function' ? handleEngRepairNote_(token, payload) : codeExtMissing_();
    case 'engRepairVoid': return typeof handleEngRepairVoid_ === 'function' ? handleEngRepairVoid_(token, payload) : codeExtMissing_();
    // 2026-12-26：工程部門第三批（加盟店費用與對帳單，EngFee.gs）。檔案還沒進來時回「還沒部署」，不讓整個後端壞掉
    case 'engPriceList': return typeof handleEngPriceList_ === 'function' ? handleEngPriceList_(token, payload) : codeExtMissing_();
    case 'engPriceSave': return typeof handleEngPriceSave_ === 'function' ? handleEngPriceSave_(token, payload) : codeExtMissing_();
    case 'engPriceSet': return typeof handleEngPriceSet_ === 'function' ? handleEngPriceSet_(token, payload) : codeExtMissing_();
    case 'engPriceVoid': return typeof handleEngPriceVoid_ === 'function' ? handleEngPriceVoid_(token, payload) : codeExtMissing_();
    case 'engFeeList': return typeof handleEngFeeList_ === 'function' ? handleEngFeeList_(token, payload) : codeExtMissing_();
    case 'engFeeGet': return typeof handleEngFeeGet_ === 'function' ? handleEngFeeGet_(token, payload) : codeExtMissing_();
    case 'engFeeSave': return typeof handleEngFeeSave_ === 'function' ? handleEngFeeSave_(token, payload) : codeExtMissing_();
    case 'engFeeSign': return typeof handleEngFeeSign_ === 'function' ? handleEngFeeSign_(token, payload) : codeExtMissing_();
    case 'engFeeVoid': return typeof handleEngFeeVoid_ === 'function' ? handleEngFeeVoid_(token, payload) : codeExtMissing_();
    case 'engStmtList': return typeof handleEngStmtList_ === 'function' ? handleEngStmtList_(token, payload) : codeExtMissing_();
    case 'engStmtGet': return typeof handleEngStmtGet_ === 'function' ? handleEngStmtGet_(token, payload) : codeExtMissing_();
    case 'engStmtGenerate': return typeof handleEngStmtGenerate_ === 'function' ? handleEngStmtGenerate_(token, payload) : codeExtMissing_();
    case 'engStmtConfirm': return typeof handleEngStmtConfirm_ === 'function' ? handleEngStmtConfirm_(token, payload) : codeExtMissing_();
    case 'engStmtVoid': return typeof handleEngStmtVoid_ === 'function' ? handleEngStmtVoid_(token, payload) : codeExtMissing_();
    case 'engStmtPay': return typeof handleEngStmtPay_ === 'function' ? handleEngStmtPay_(token, payload) : codeExtMissing_();
    // 2026-12-26：工程部門第四批（設備與保養，EngEquip.gs）。檔案還沒進來時回「還沒部署」，不讓整個後端壞掉
    case 'engEquipList': return typeof handleEngEquipList_ === 'function' ? handleEngEquipList_(token, payload) : codeExtMissing_();
    case 'engEquipGet': return typeof handleEngEquipGet_ === 'function' ? handleEngEquipGet_(token, payload) : codeExtMissing_();
    case 'engEquipSave': return typeof handleEngEquipSave_ === 'function' ? handleEngEquipSave_(token, payload) : codeExtMissing_();
    case 'engEquipRetire': return typeof handleEngEquipRetire_ === 'function' ? handleEngEquipRetire_(token, payload) : codeExtMissing_();
    case 'engMaintAdd': return typeof handleEngMaintAdd_ === 'function' ? handleEngMaintAdd_(token, payload) : codeExtMissing_();
    case 'engMaintVoid': return typeof handleEngMaintVoid_ === 'function' ? handleEngMaintVoid_(token, payload) : codeExtMissing_();
    // 2026-11-02：AI 小幫手管理（AiHelp.gs）。寫入自己上鎖
    case 'aihSetup': return handleAihSetup_(token);
    case 'aihKbList': return handleAihKbList_(token, payload);
    case 'aihKbSave': return handleAihKbSave_(token, payload);
    case 'aihKbImport': return handleAihKbImport_(token, payload);
    case 'aihKbHist': return handleAihKbHist_(token, payload);
    case 'aihPendingList': return handleAihPendingList_(token, payload);
    case 'aihPendingSet': return handleAihPendingSet_(token, payload);
    case 'aihUsage': return handleAihUsage_(token, payload);
    case 'aihLogList': return handleAihLogList_(token, payload);
    case 'aihPauseSet': return handleAihPauseSet_(token, payload);
    // 2026-11-10：首頁少等。每一筆都走本函式（dispatchAction_）、用同一個 token，各 handler 自己驗權限，與單筆呼叫完全同一條路
    case 'batchRead': return handleBatchRead_(token, payload, ipHash);
    default:
      // 理論上到不了這裡（上面白名單已擋），留著防呆
      return { ok: false, error: CODE_MSG_UNKNOWN_ACTION };
  }
}

/** 分派到的 handler 所在的檔案還沒部署（例：後端先上了登記、EngVendor.gs／EngRepair.gs 還沒進來）：回明確的錯誤碼，不拋例外、不讓整個後端載入失敗 */
function codeExtMissing_() {
  return { ok: false, error: CODE_MSG_UNKNOWN_ACTION, code: 'not_deployed' };
}

/**
 * batchRead（2026-11-10，首頁少等）：payload {items:[{action, payload}]}，1～20 筆。
 * 回 {ok:true, data:{results:[…]}}：results 與 items 一對一同序，每一格就是該 action 單筆呼叫會回的東西
 * （{ok:true,data} 或 {ok:false,error,…}），前端可以原樣當單筆結果用。
 * - 白名單（CODE_BATCH_READ_ACTIONS）外、寫入、巢狀 batchRead、格式不對：只有那一筆回錯，其他筆照常。
 * - 每筆各自 try/catch：一筆拋例外只讓那一筆回通用錯誤，不影響其他筆。
 * - 整批的結構不對（不是陣列、空的、超過 20 筆）才整個回錯。
 */
function handleBatchRead_(token, payload, ipHash) {
  var items = payload && payload.items;
  if (!Array.isArray(items) || items.length === 0) return { ok: false, error: CODE_MSG_BAD_REQUEST };
  if (items.length > CODE_BATCH_MAX) return { ok: false, error: CODE_BATCH_MSG_TOO_MANY };
  var results = [];
  for (var i = 0; i < items.length; i++) {
    var it = items[i];
    if (!it || typeof it !== 'object' || Array.isArray(it) || typeof it.action !== 'string' || !it.action) {
      results.push({ ok: false, error: CODE_MSG_BAD_REQUEST });
      continue;
    }
    // 白名單先擋；batchRead 不在白名單內，所以也不可能巢狀
    if (CODE_BATCH_READ_ACTIONS.indexOf(it.action) === -1 || CODE_ALLOWED_ACTIONS.indexOf(it.action) === -1) {
      results.push({ ok: false, error: CODE_MSG_UNKNOWN_ACTION });
      continue;
    }
    var p = (it.payload && typeof it.payload === 'object' && !Array.isArray(it.payload)) ? it.payload : {};
    try {
      results.push(dispatchAction_(it.action, token, p, ipHash));
    } catch (err) {
      logInternalError_(err);
      results.push({ ok: false, error: CODE_MSG_INTERNAL_ERROR });
    }
  }
  return { ok: true, data: { results: results } };
}

/** 前端用 Content-Type: text/plain 送 JSON 字串（避開 CORS preflight）；body 不是合法 JSON 一律回 null */
function parseJsonBody_(e) {
  if (!e || !e.postData || typeof e.postData.contents !== 'string') return null;
  var parsed;
  try {
    parsed = JSON.parse(e.postData.contents);
  } catch (err) {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  return parsed;
}

function jsonOutput_(result) {
  return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
}
