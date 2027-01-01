/**
 * platform/dryrun.js — 試跑模式（?dryrun=1）的共用判斷與提示（2026-10-12 安全修補）
 *
 * 試跑模式：讀取照常走真實後端，寫入一律攔下不送出。給「請人用正式資料試用」時用，
 * 避免「試按一下送出」變成一筆假資料寫進正式試算表。
 *
 * 本檔零依賴（api.js 與 auth.js 互相 import，共用邏輯放這裡才不會循環）。
 * 白名單原則：每個 backend 只列「確定是讀取」的 action；沒列到的一律當寫入擋
 * （往關的方向失敗）。新增讀取 action 時要來這裡補，否則試跑模式下會被擋。
 */

'use strict';

/** 每個 backend 的讀取 action 白名單（逐一對照 modules/*、platform/ 的呼叫點與後端 handler 確認）。 */
export const READ_ACTIONS = {
  platform: ['login', 'me', 'listUsers', 'listRoles', 'orgOptions', 'claimLookup',
    'myProfile', 'myUnit', 'staffList', 'unitPending',
    // 新進同仁自行申請（2026-11-06，docs/self-apply）：查進度是純讀取（比照 claimLookup）；applySubmit／applyApprove／applyReject 不列（寫入，試跑會攔）
    'applyStatus',
    // 員工名單統一（2026-10-13）：單位名單、打卡對照清單、首頁提醒是純讀取
    // clockJobStatus 刻意不列：查 link 單會從快取取走並刪掉一次性金鑰（有副作用）；試跑時新增／取連結本來就被攔，前端不輪詢
    'staffUnitList', 'staffLeaveChecklist', 'clockMapList', 'clockAlerts',
    // logout 不是資料寫入（只讓自己的登入失效），試跑模式也要真的登出（2026-10-12）
    'logout',
    // 公告專區換佈告欄入場券（2026-10-16）：只在快取放一張 60 秒的券，不寫任何資料；試跑時也要能自動登入佈告欄
    'ssoTicket',
    // 個人帳號第二期（2026-10-17）：權限設定的純讀取；permInit／permMapSave／permEx*／permStoreSave／permAuditSeen 不列（寫入，試跑會攔）
    'permMapGet', 'permExList', 'permStoreGet', 'myPerms', 'permAuditList', 'permWho',
    // 我的資料 → 設定（2026-11-17，docs/alert-prefs/spec.md）：讀自己的提醒開關；myPrefsSave 不列（寫入，試跑會攔）
    'myPrefsGet',
    // 住宿同仁自己的宿舍合約（2027-01-01，DormSelf.gs）：純讀取；確認續租走 svc/dorm-renew（modules/me/dorm-self.js 自己攔試跑）
    'dormMine', 'dormRenewStatus',
    // 第三期表單簽核（2026-10-18）：純讀取；apvSubmit／apvResubmit／apvWithdraw／apvDecide／apvSign／apvHandle／apvReassign／apvVoid／apvThresholdSave 不列（寫入，試跑會攔）
    'apvThresholdGet', 'apvRoutePreview', 'apvMine', 'apvTodo', 'apvGet', 'apvList', 'apvExport', 'apvFileMeta',
    // 2026-11-18 匯款清單：純讀取（apvRemitMark／apvRemitUnmark／apvVendorSave／apvVendorToggle／apvAcctSave 是寫入，不列）
    'apvRemitList', 'apvRemitSummary', 'apvVendorList', 'apvVendorNames', 'apvAcctGet',
    // 2026-12-08 例行款：讀取（apvRecurSave／apvRecurToggle／apvRemitAdd／apvRemitItemEdit／apvRemitItemSkip／apvRemitItemDelete 是寫入，不列）
    'apvRecurList',
    // 2026-12-13 差旅餐費：apvTravelCfgGet、apvTravelQuote 純讀取（apvTravelCfgSave 是寫入，不列；apvSubmit 照舊攔）
    'apvTravelCfgGet', 'apvTravelQuote',
    // 2026-12-28 個人代墊費用歸屬單位：可選單位，純讀取
    'apvCostUnits',
    // 2026-12-14 個人代墊月底彙整清單：純讀取（apvAdvMonthlyDecide／apvAdvMonthlyResend 是寫入，不列）
    'apvAdvMonthlyList', 'apvAdvMonthlyGet',
    // 區域（2026-10-25，docs/regions/spec.md 第 9 節）：純讀取；regionSave（preview:false）／regionSwitch 不列（寫入，試跑會攔）
    'regionList', 'regionCheck',
    // LINE 認身分（2026-10-25）：同仁名單顯示最近 LINE 紀錄的純讀取；lineRevoke（寫入）不列，試跑會攔
    'lineAuthLog',
    // 績效評核（2026-10-26，docs/eval/plan.md）：純讀取；evSetup／evPeerSubmit／evSelfSubmit／evNewbieSubmit／evSupSave／ev*Save／evFinalize／evUnfinalize／evImportCommit 不列
    // evImportPreview 只比對姓名、不寫資料
    'evMe', 'evMyScores', 'evNewbieList', 'evUnitResults', 'evPersonDetail', 'evBankGet', 'evImportPreview',
    // 營運巡檢（2026-10-27，docs/inspection/spec.md）：純讀取；inspSetup／inspSubmit／inspVoid／inspBankSave 不列（寫入，試跑會攔）
    'inspMe', 'inspList', 'inspGet', 'inspBankGet',
    // 年度計畫（2026-12-22，MktPlan.gs）：純讀取；mktplanSetup／mktplanCreate／mktplanCellSave／mktplanImport 不列（寫入，試跑會攔；匯入預覽也一起攔）
    'mktplanMeta', 'mktplanGet', 'mktplanHistory',
    // 工程部門新店工程（2026-12-25，Eng.gs）：純讀取 9 支；其餘 eng* 都是寫入（engSetup／engProjectCreate…／engTplImport 的 preview 也一起攔，試跑會攔）
    'engMe', 'engProjectList', 'engProjectGet', 'engTodoList', 'engTplGet', 'engDocFolders', 'engDocList', 'engAlerts', 'engHistory',
    // 工程部門第二批（2026-12-26，報修派工＋廠商）：純讀取 6 支；engExtSetup／engExtGoLive／engExtPurge／engExtSettingSave 與 engVendor*／engRepair* 的寫入都不列（試跑會攔）
    'engExtMe', 'engExtAlerts', 'engVendorList', 'engVendorGet', 'engRepairList', 'engRepairGet',
    // 工程部門第三批（2026-12-26，加盟店費用與對帳單）：純讀取 5 支；engPrice*／engFee*／engStmt* 其餘 10 支是寫入（試跑會攔）
    'engPriceList', 'engFeeList', 'engFeeGet', 'engStmtList', 'engStmtGet',
    // 工程部門第四批（2026-12-26，設備與保養）：純讀取 2 支；engEquipSave／engEquipRetire／engMaintAdd／engMaintVoid 是寫入（試跑會攔）
    'engEquipList', 'engEquipGet',
    'engHvTplGet',   // 工程部門預設點交清單（2026-12-27）：純讀取；engHvTplSave 是寫入（試跑會攔）
    // 值班主管本人的申請改由上層審（2026-10-28，docs/req-upper）：找不到上層的提醒，純讀取
    'attUpperGaps',
    // 薪酬管理差異清單（2026-10-28）：依薪酬門市列同仁名單，純讀取；帶入／停用走 payroll_master_set（已在 WRITE_ACTIONS.payroll）
    'payrollStaffRoster',
    // 跨店支援時數自動帶入（2026-11-05）：同仁 ↔ 各店打卡帳號對照，純讀取
    'payrollXmap',
    // 薪酬計算首頁提醒（2026-12-25）：有打卡、還沒建薪資主檔的新人，純讀取
    'payrollNoMasterAlerts',
    // AI 小幫手管理（2026-11-02，docs/ai-helper/spec.md §8）：純讀取；aihSetup／aihKbSave／aihPendingSet／aihPauseSet 不列（寫入，試跑會攔）
    'aihKbList', 'aihKbHist', 'aihPendingList', 'aihUsage',
    // 問答紀錄清單（2026-11-05）：純讀取
    'aihLogList',
    // 首頁少等（2026-11-10）：一次讀多筆白名單內的純讀取（BATCH_READ_ACTIONS）；每筆在後端各自驗權限
    'batchRead'],
  audit: ['getAll'],
  dorm: ['rooms', 'list', 'contract', 'handover'],
  // 薪酬系統（2026-10-19）：必須與 Auth.gs PROXY_READ_ACTIONS.payroll 一致（test/proxy-authorize.test.mjs 比對）
  payroll: ['payroll_month', 'payroll_get', 'payroll_group', 'payroll_trend', 'payroll_inputs', 'payroll_punch',
    'payroll_master_get', 'payroll_store_get', 'payroll_leave_type_get', 'payroll_leave_event_get', 'payroll_leave_options',
    'payroll_attendance_export', 'payroll_attach_get', 'payroll_audit_get', 'payroll_xmap_get',
    'payroll_status',
    'payroll_annual_left',
    'payroll_net_list', 'payroll_bank_reveal', 'payroll_bank_get'],   // 2026-12-09 匯款清單「薪資」分頁（bank_reveal 照實記一筆操作紀錄＝誰看了全碼）、員工設定讀帳戶
    // payroll_status（2026-11-22）：月結狀態唯讀查詢；payroll_attach_get（2026-10-30）：出勤紀錄表上已核准申請的證明，純讀取
  // 考勤管理首頁待辦（2026-10-24，營運系統 spec §17.5）：必須與 Auth.gs PROXY_READ_ACTIONS.attendance 一致；只回件數的純讀取
  attendance: ['attAlerts', 'reqMine', 'reqDecided', 'reqPending', 'ckAlerts'],   // 2026-11-06 手機「待處理」三支讀取；ckAlerts 2026-12-10 開收班巡檢首頁提醒（營運工具）
  // 收支管理（2026-10-24）：必須與 Auth.gs PROXY_READ_ACTIONS.cashbook 一致（test/proxy-authorize.test.mjs 比對）
  cashbook: ['adminStores', 'adminList', 'adminLocks', 'adminGet'],
  // 排班管理首頁待辦（2026-10-24，hr-move-spec §5）：必須與 Auth.gs PROXY_READ_ACTIONS.schedule 一致；只回店名與期別的純讀取
  schedule: ['schedAlerts'],
  // 損益試算（2026-10-24）：必須與 Auth.gs PROXY_READ_ACTIONS.pnl 一致
  pnl: ['getMonth', 'getTrend', 'getTrendMulti', 'getSettings', 'exportEntries', 'getAttachment', 'getInventory', 'getDailyPnl', 'getJob', 'adminSelfCheck'],
  // 調撥管理（2026-10-24）：必須與 Auth.gs PROXY_READ_ACTIONS.transfer 一致（test/proxy-authorize.test.mjs 比對）
  transfer: ['bootstrap', 'adminData', 'adminOverview', 'getDoc']
};

/**
 * 首頁少等（2026-11-10）：可併進一次 batchRead 的 platform 讀取。必須與 apps-script/platform/Code.gs CODE_BATCH_READ_ACTIONS 逐字一致
 * （test/batch-read.mock.test.mjs 比對），且全部都在上面 READ_ACTIONS.platform 內。
 * 進來的條件：首頁 badge()／alerts() 會用到、純讀取（不寫試算表）、後端內部不呼叫 UrlFetchApp（慢的外部請求不能拖住整批）。
 * ssoTicket／clockJobStatus 這類有副作用的、apvMine 這類首頁不用的，一律不收。
 */
export const BATCH_READ_ACTIONS = ['clockAlerts', 'regionList', 'apvTodo', 'permMapGet', 'permAuditList', 'permStoreGet',
  'staffList', 'myProfile', 'unitPending', 'attUpperGaps', 'evMe', 'evNewbieList', 'aihPendingList', 'engAlerts', 'engExtAlerts', 'dormMine'];   // engAlerts（2026-12-25）：工程部門首頁提醒與 badge 共用同一次呼叫；engExtAlerts（2026-12-26）：第二～四批三個模組的提醒合成一次

/**
 * audit／dorm 代轉的「寫入」action 白名單（必須與 apps-script/platform/Auth.gs PROXY_WRITE_ACTIONS 一致，
 * test/proxy-authorize.test.mjs 有比對）。新增前端寫入 action 時兩邊都要補，否則後端會拒絕。
 */
export const WRITE_ACTIONS = {
  audit: ['submitAudit', 'markRest', 'submitOpsAudit', 'markOpsRest', 'cancelOpsRest', 'addStore', 'setStoreStatus', 'renameStore'],
  dorm: ['create', 'terminate', 'handoverCreate', 'handoverSign', 'handoverPdf'],
  payroll: ['payroll_calc', 'payroll_finalize', 'payroll_bootstrap', 'payroll_master_set', 'payroll_config_set', 'payroll_holiday_sync',
    'payroll_input_set', 'payroll_bonus_set', 'payroll_store_set', 'payroll_leave_type_set', 'payroll_leave_event_set',
    'payroll_xmap_set', 'payroll_support_decide', 'payroll_hol_emp_set',
    'payroll_bank_set'],   // 2026-12-09 員工設定改匯款帳戶；payroll_hol_emp_set：2026-11-22 選舉假名單（mala-clock-in#209）
  cashbook: ['adminSave', 'adminVoid', 'adminLock', 'adminUnlock'],
  attendance: ['reqDecide'],   // 2026-11-06 手機「待處理」清單直接核准／退回
  pnl: ['addEntry', 'voidEntry', 'importEntries', 'uploadAttachment', 'confirmZero', 'finalize', 'unlock', 'saveSettings', 'createDraft',
    'replaceEntry', 'saveUnitItem', 'loadUnitAccounts', 'saveInventory',
    'refreshConnectors', 'refreshFixed', 'loadGroupUnits', 'adminSyncSeed', 'adminApplyS01Connectors', 'adminCreateLastMonthDraft', 'adminLoadStoreSeedS01'],
  transfer: ['buildMonthlyReport', 'adminUpdate']
};

export const DRYRUN_MESSAGE = '試跑模式，未寫入';

/** 網址帶 ?dryrun=1 就進入試跑模式。非瀏覽器環境（node 測試）預設不啟用，可用 __setDryRun 覆寫。 */
let override = null;
export function __setDryRun(v) { override = (v === true || v === false) ? v : null; }

export function isDryRun() {
  if (override !== null) return override;
  try {
    if (typeof window === 'undefined' || !window.location) return false;
    return new URLSearchParams(window.location.search).get('dryrun') === '1';
  } catch {
    return false;
  }
}

/**
 * 這次呼叫是不是「讀取」。拿不準一律 false（當寫入擋）。
 * staffImport／staffReinstate 帶 preview:true 只回預覽、後端在寫入前就 return，視為讀取。
 */
export function isReadAction(backendId, action, payload) {
  const list = READ_ACTIONS[backendId];
  if (Array.isArray(list) && list.includes(action)) return true;
  if (backendId === 'platform' && action === 'staffImport'
    && payload && payload.preview === true) return true;
  // 切換組織先 dryrun:true 預覽（Staff.gs 在寫入前就 return）視為讀取；dryrun:false 與 orgRollback2026 仍攔
  if (backendId === 'platform' && action === 'orgUpgrade2026'
    && payload && payload.dryrun === true) return true;
  // 2026-10-20 職稱調整同一套：dryrun:true 預覽放行；dryrun:false 與 orgRollback202610 仍攔
  if (backendId === 'platform' && action === 'orgUpgrade202610'
    && payload && payload.dryrun === true) return true;
  // 2026-10-23 名稱調整同一套：dryrun:true 預覽放行；dryrun:false 與 orgRenameRollback202610 仍攔
  if (backendId === 'platform' && action === 'orgRename202610'
    && payload && payload.dryrun === true) return true;
  // 2026-10-23 新增品牌發展部同一套：dryrun:true 預覽放行；dryrun:false 與 orgAddBranddevRollback202610 仍攔
  if (backendId === 'platform' && action === 'orgAddBranddev202610'
    && payload && payload.dryrun === true) return true;
  // 2026-10-29 重新啟用墨竹亭台中美村同一套：dryrun:true 預覽放行；dryrun:false 與 orgEnableMztMcRollback202610 仍攔
  if (backendId === 'platform' && action === 'orgEnableMztMc202610'
    && payload && payload.dryrun === true) return true;
  // 2026-10-29 墨竹亭台中美村加進打卡對照同一套：dryrun:true 預覽放行；dryrun:false 與 clockAddMztMcRollback202610 仍攔
  if (backendId === 'platform' && action === 'clockAddMztMc202610'
    && payload && payload.dryrun === true) return true;
  // 2026-11-01 重新啟用墨竹亭內湖瑞光同一套：dryrun:true 預覽放行；dryrun:false 與 orgEnableMztRgRollback202611 仍攔
  if (backendId === 'platform' && action === 'orgEnableMztRg202611'
    && payload && payload.dryrun === true) return true;
  // 2026-11-01 墨竹亭內湖瑞光加進打卡對照同一套：dryrun:true 預覽放行；dryrun:false 與 clockAddMztRgRollback202611 仍攔
  if (backendId === 'platform' && action === 'clockAddMztRg202611'
    && payload && payload.dryrun === true) return true;
  // 2026-11-04 重新啟用墨竹亭台中文心同一套：dryrun:true 預覽放行；dryrun:false 與 orgEnableMztWxRollback202611 仍攔
  if (backendId === 'platform' && action === 'orgEnableMztWx202611'
    && payload && payload.dryrun === true) return true;
  // 2026-11-04 墨竹亭台中文心加進打卡對照同一套：dryrun:true 預覽放行；dryrun:false 與 clockAddMztWxRollback202611 仍攔
  if (backendId === 'platform' && action === 'clockAddMztWx202611'
    && payload && payload.dryrun === true) return true;
  // 2026-10-29 停用營運部同一套：dryrun:true 預覽放行；dryrun:false 與 orgDisableOpsRollback202610 仍攔
  if (backendId === 'platform' && action === 'orgDisableOps202610'
    && payload && payload.dryrun === true) return true;
  // 區域存檔先 preview（只回差異、後端在寫入前就 return）視為讀取；真的存檔仍攔
  if (backendId === 'platform' && action === 'regionSave'
    && payload && payload.preview === true) return true;
  // 復職先 preview（只回舊對照清單、後端在寫入前就 return）視為讀取
  if (backendId === 'platform' && action === 'staffReinstate'
    && payload && payload.preview === true) return true;
  return false;
}

let notifier = null;
/** shell 啟動時註冊（ui.toast）；沒註冊就只寫 console。 */
export function setDryRunNotifier(fn) { notifier = (typeof fn === 'function') ? fn : null; }

const SENSITIVE_KEY = /pass|secret|token|birthday|phone|addr|id_no/i;

/** 遞迴遮罩：鍵名含密碼、金鑰、憑證、生日、電話、地址、身分證者一律換成 '***'。回傳新物件，不改原值。 */
export function maskPayload(value, depth = 0) {
  if (value === null || typeof value !== 'object') return value;
  if (depth > 8) return '***';
  if (Array.isArray(value)) return value.map((v) => maskPayload(v, depth + 1));
  const out = {};
  for (const k of Object.keys(value)) {
    out[k] = SENSITIVE_KEY.test(k) ? '***' : maskPayload(value[k], depth + 1);
  }
  return out;
}

/** 只印 backendId 與 action；payload 不進主控台（參數保留是為了相容舊呼叫）。 */
export function notifyDryRun(backendId, action, _payload) {
  try { console.warn(`[${DRYRUN_MESSAGE}] ${backendId}/${action}`); } catch { /* ignore */ }
  if (notifier) { try { notifier(DRYRUN_MESSAGE); } catch { /* ignore */ } }
}
