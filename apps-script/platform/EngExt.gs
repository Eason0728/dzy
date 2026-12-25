/**
 * EngExt.gs — 工程部門第二～四批（報修派工＋廠商、加盟店費用與對帳單、設備與保養）的共用地基（規格 docs/eng/spec-batch2.md 2.3～2.5、3.0、5.1）。
 *
 * - 七張新表（eng_vendors、eng_repairs、eng_events、eng_prices、eng_fees、eng_stmts、eng_equip）**不加進** ENG_SHEET_ORDER／ENG_PURGE_TABLES／engSetup：
 *   engReady_() 要第一批 15 張表都在才算初始化好，第一批每支 action 都先過它；新表若算進去，部署到「管按初始化」之間已正式使用的第一批會全部 not_inited。
 *   所以新表的清單、建表、清測試資料、上線開關全部放這裡的 ENG_EXT_FEATURES（三個功能 repair／fee／equip 各管各的）。
 * - 每個功能自己一個開關（eng_settings 的 live_<功能>）：沒開＝只有系統管理者用得到（後端 not_open 擋）；管試過、清測試資料、按「開始正式使用」後工程部同仁才用得到。
 *   **完全不影響第一批**（第一批的 live、ENG_PURGE_TABLES、engPurgeTest 一個字都不動）。
 * - 新增資料的 test 欄看該功能的開關（engExtStamp_），不看第一批的 live（它現在已經是 TRUE，測試資料會被標成正式）。
 * - 第二批的 2B 包（EngVendor.gs、EngRepair.gs）、第三批（EngFee.gs）、第四批（EngEquip.gs）都只呼叫這裡的 engExtEnter_／engExtStamp_／engExtSiteKey_／engSites_ 等；
 *   它們的 handler 檔案還沒進來時，Code.gs 的分派會回「還沒部署」（codeExtMissing_），不會讓整個後端載入失敗。
 * - 首頁提醒掛鉤（engExtAlerts 呼叫，函式不存在就當沒有）：engRepairAlerts_(c, st)／engFeeAlerts_(c, st)／engEquipAlerts_(c, st)，各回 {badge, items:[{level,when,text,sub,view,params}]}。
 *   c＝engExtEnter_ 回的脈絡（c.today、c.nameOf…）；st＝engStore_()。
 * - 寫入一律 engWithLock_ 自己上鎖，刻意不列 Code.gs MUTATING_ACTIONS；底線結尾的函式絕不進 Code.gs 白名單。
 * ⚠ dzy 是公開 repo：註解與測試一律假資料。
 */

var ENG_EXT_FEATURES = {
  repair: {
    name: '報修派工',
    tables: ['eng_vendors', 'eng_repairs', 'eng_events'],
    // 清測試資料與上線把關的範圍：types＝只算 eng_events 中這些 type 的列（eng_events 是報修與設備共用的表）
    purge: [{ table: 'eng_vendors' }, { table: 'eng_repairs' }, { table: 'eng_events', types: ['repair_step', 'repair_note', 'vendor_quote'] }],
    bound: ['repair', 'repair_note', 'vendor_quote'],
    seeds: ['skills', 'repair_slow_days']
  },
  fee: {
    name: '加盟店費用',
    tables: ['eng_prices', 'eng_fees', 'eng_stmts'],
    purge: [{ table: 'eng_prices' }, { table: 'eng_fees' }, { table: 'eng_stmts' }],
    bound: ['fee_quote', 'fee_signed'],
    seeds: ['fee_due_days']
  },
  equip: {
    name: '設備與保養',
    tables: ['eng_equip', 'eng_events'],
    purge: [{ table: 'eng_equip' }, { table: 'eng_events', types: ['maint'] }],
    bound: ['equip', 'maint'],
    seeds: ['equip_cats', 'equip_remind_days']
  }
};
var ENG_EXT_FEATURE_ORDER = ['repair', 'fee', 'equip'];
// 新綁定類型 → 它綁在哪張表（engExtFileReadable_ 用）
var ENG_EXT_BOUND_TABLE = { repair: 'eng_repairs', repair_note: 'eng_events', vendor_quote: 'eng_events', fee_quote: 'eng_fees', fee_signed: 'eng_fees', equip: 'eng_equip', maint: 'eng_events' };
// 設定 key → 它屬於哪個功能（engExtSettingSave 過哪個功能的進門）
var ENG_EXT_SETTING_FEAT = { skills: 'repair', repair_slow_days: 'repair', fee_due_days: 'fee', equip_cats: 'equip', equip_remind_days: 'equip' };
var ENG_EXT_SKILLS_DEFAULT = ['水電', '空調', '冷凍冷藏', '排煙', '瓦斯', '消防', '濾水', '木作', '油漆', '泥作', '招牌', '設備', '其他'];   // 代號 s01…s13
var ENG_EXT_EQUIP_CATS_DEFAULT = [{ code: 'fire', name: '消防設備', off: false }, { code: 'water', name: '濾水設備', off: false }];
var ENG_EXT_NUM_SETTINGS = { repair_slow_days: { def: 7, min: 1, max: 60, label: '派出去幾天沒修好要提醒' }, fee_due_days: { def: 15, min: 1, max: 90, label: '付款期限天數' }, equip_remind_days: { def: 14, min: 1, max: 90, label: '到期前幾天提醒' } };
var ENG_EXT_NAME_MAX = 20;   // 專長／設備類別名稱字數上限
var ENG_EXT_LIST_MAX = 60;   // 專長／設備類別最多幾項

// ============================================================
// 介面（2B／2C／3A／4A 都靠這幾支）
// ============================================================

function engExtDef_(feat) {
  return Object.prototype.hasOwnProperty.call(ENG_EXT_FEATURES, feat) ? ENG_EXT_FEATURES[feat] : null;
}
/** 這個功能的表是不是全都建好了（「已初始化」的定義，spec 2.5） */
function engExtInited_(feat) {
  var def = engExtDef_(feat);
  if (!def) return false;
  for (var i = 0; i < def.tables.length; i++) if (!stfSheet_(def.tables[i])) return false;
  return true;
}
/** 這個功能開始正式使用了嗎（eng_settings 的 live_<feat>＝TRUE） */
function engExtLive_(st, feat) {
  var s = engSetting_(st, 'live_' + feat);
  return !!s && String(s.value).toUpperCase() === 'TRUE';
}
/** 開始正式使用的日期 YYYY-MM-DD；沒開回 '' */
function engExtLiveAt_(st, feat) {
  if (!engExtLive_(st, feat)) return '';
  var a = engSetting_(st, 'live_' + feat + '_at');
  return a && engDateOk_(String(a.value)) ? String(a.value) : '';
}

/**
 * 共通進門（每一支第二～四批的 action 第一步，spec 3.0）：
 * ① 登入、且是工程部（工）——營、財、沒權限＝forbidden（不回任何資料）；② 該功能的表沒建 → not_inited；
 * ③ 不是系統管理者、且該功能開關沒開 → not_open；④ 回脈絡 c（另帶 c.feat、c.st）。
 * 寫入接著 engWithLock_，所有檢查都在第一個寫入之前。
 */
function engExtEnter_(token, feat) {
  var def = engExtDef_(feat);
  if (!def) return engFail_('bad_request', '功能代號錯誤');
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  var st = engStore_();
  if (!engExtInited_(feat)) return engFail_('not_inited', def.name + '還沒初始化，請系統管理者先打開一次');
  if (!c.isAdmin && !engExtLive_(st, feat)) return engFail_('not_open', '這個功能還在由系統管理者試用，開放後就能用');
  c.feat = feat;
  c.st = st;
  return c;
}

/**
 * 新增一列時蓋章：先照一般規矩（engStampNew_），再把 test 改成「該功能還沒開始正式使用」。
 * ⚠ 第二～四批的新增一律用這支，不可直接用 engStampNew_（它看第一批的 live，現在已是 TRUE，測試資料會被標成正式）。
 */
function engExtStamp_(c, st, o, state, feat) {
  engStampNew_(c, st, o, state);
  o.test = !engExtLive_(st, feat);
  return o;
}

/**
 * 「店」的歸戶鍵（spec 2.1）：site＝'U:<門市代號>' 或 'P:<新店專案 id>'。
 * P: 專案已對應門市（unit 非空）→ 當成 'U:<unit>'；專案作廢、被清、不存在 → 原字串。
 */
function engExtSiteKey_(st, site) {
  site = engStr_(site);
  if (/^P:/.test(site)) {
    var p = st.find('eng_projects', site.slice(2));
    if (p && p.state !== 'void' && p.unit) return 'U:' + p.unit;
  }
  return site;
}
/** 規格內文也寫作 engSiteKey_，兩個名字同一支 */
function engSiteKey_(st, site) { return engExtSiteKey_(st, site); }

/** 店名（歸戶後）：U: → 門市名（不在名單就用代號）；P: 已對應門市 → 那間門市的名；P: 未對應 → 專案店名；作廢或不存在的專案 → 「（已作廢的專案）」 */
function engExtSiteName_(c, st, site) {
  var key = engExtSiteKey_(st, site);
  if (/^U:/.test(key)) {
    var code = key.slice(2), u = c.org && c.org.unit ? c.org.unit[code] : null;
    return u && u.name ? u.name : code;
  }
  if (/^P:/.test(key)) {
    var p = st.find('eng_projects', key.slice(2));
    return p && p.state !== 'void' ? p.store_name : '（已作廢的專案）';
  }
  return key;
}

/**
 * 這個 site 字串能不能用（建單、建費用、建設備時驗店）：U: 要是營業中的店（engUnits_）；P: 要是沒作廢的新店專案（已對應門市的也行）。
 * 合法回 {site, key, name, brand, kind:'store'|'project'}；不合法回 null。
 */
function engExtSiteInfo_(c, st, site) {
  site = engStr_(site);
  if (/^U:/.test(site)) {
    var hit = null;
    engUnits_(c).forEach(function (u) { if ('U:' + u.code === site) hit = u; });
    return hit ? { site: site, key: site, name: hit.name, brand: engBrandName_(c, hit.brand), kind: 'store' } : null;
  }
  if (/^P:/.test(site)) {
    var p = st.find('eng_projects', site.slice(2));
    if (!p || p.state === 'void') return null;
    return { site: site, key: engExtSiteKey_(st, site), name: engExtSiteName_(c, st, site), brand: engBrandName_(c, p.brand), kind: 'project', projKind: p.kind };
  }
  return null;
}

/**
 * 選店清單（engExtMe 的 sites）：營業中的店（kind store）＋還沒對應門市的新店專案（kind project，標加盟店／直營店）。
 * 已對應門市的專案不再列（它的店已經在營業中的店裡，歸戶一樣用 engExtSiteKey_）；作廢的專案不列。依品牌、名稱排序。
 */
function engSites_(c, st) {
  var out = [], brandOrder = { mzt: 0, mala: 1, yiwu: 2 }, rows = [], isUnit = {};
  engUnits_(c).forEach(function (u) {
    isUnit[u.code] = true;
    rows.push({ b: brandOrder[u.brand] === undefined ? 9 : brandOrder[u.brand], o: { site: 'U:' + u.code, name: u.name, brand: engBrandName_(c, u.brand), kind: 'store' } });
  });
  st.vis('eng_projects').forEach(function (p) {
    if (p.state === 'void' || (p.unit && isUnit[p.unit])) return;
    rows.push({ b: brandOrder[p.brand] === undefined ? 9 : brandOrder[p.brand], o: { site: 'P:' + p.id, name: p.store_name, brand: engBrandName_(c, p.brand), kind: 'project', projKind: p.kind } });
  });
  rows.sort(function (a, b) { return a.b !== b.b ? a.b - b.b : a.o.name < b.o.name ? -1 : a.o.name > b.o.name ? 1 : 0; });
  rows.forEach(function (r) { out.push(r.o); });
  return out;
}

/**
 * 新綁定類型（repair、repair_note、vendor_quote、fee_quote、fee_signed、equip、maint）的檔案讀取規則（spec 5.1）；
 * Eng.gs engFileReadable_ 在「table 空」時呼叫。只有工；該功能對此人 open（管，或已正式使用）；綁定對象要還在（被清＝讀不到）；作廢的單照樣讀得到（證據）。
 * 財的「只讀 change_signed」規則在 engFileReadable_ 前段已擋掉，營更早就擋。
 */
function engExtFileReadable_(c, roles, st, fileRow) {
  if (!roles || !roles.edit || !fileRow) return false;
  var bt = engStr_(fileRow.bound_type), table = ENG_EXT_BOUND_TABLE[bt];
  if (!table) return false;
  var feat = '';
  ENG_EXT_FEATURE_ORDER.forEach(function (f) { if (ENG_EXT_FEATURES[f].bound.indexOf(bt) !== -1) feat = f; });
  if (!feat || !engExtInited_(feat)) return false;
  if (!c.isAdmin && !engExtLive_(st, feat)) return false;
  return !!st.find(table, engStr_(fileRow.bound_id));
}

// ============================================================
// handler（Code.gs 的分派呼叫）：這個 commit 先是空殼，完整實作在下一個 commit
// ============================================================

function handleEngExtMe_(token, payload) { return engFail_('bad_request', '尚未實作'); }
function handleEngExtAlerts_(token) { return engFail_('bad_request', '尚未實作'); }
function handleEngExtSetup_(token, p) { return engFail_('bad_request', '尚未實作'); }
function handleEngExtGoLive_(token, p) { return engFail_('bad_request', '尚未實作'); }
function handleEngExtPurge_(token, p) { return engFail_('bad_request', '尚未實作'); }
function handleEngExtSettingSave_(token, p) { return engFail_('bad_request', '尚未實作'); }
