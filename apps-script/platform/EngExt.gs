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
    rows.push({ b: brandOrder[u.brand] === undefined ? 9 : brandOrder[u.brand], r: stfUnitRank_(u.code), o: { site: 'U:' + u.code, name: u.name, brand: engBrandName_(c, u.brand), kind: 'store' } });
  });
  st.vis('eng_projects').forEach(function (p) {
    if (p.state === 'void' || (p.unit && isUnit[p.unit])) return;
    rows.push({ b: brandOrder[p.brand] === undefined ? 9 : brandOrder[p.brand], r: 999, o: { site: 'P:' + p.id, name: p.store_name, brand: engBrandName_(c, p.brand), kind: 'project', projKind: p.kind } });
  });
  rows.sort(function (a, b) { return a.b !== b.b ? a.b - b.b : a.r !== b.r ? a.r - b.r : a.o.name < b.o.name ? -1 : a.o.name > b.o.name ? 1 : 0; });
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
// 設定值（eng_settings）讀寫小工具
// ============================================================

/** 清單類設定（skills、equip_cats）→ [{code,name,off}]；壞掉或沒有＝空陣列 */
function engExtList_(st, key) {
  var s = engSetting_(st, key), out = [];
  if (!s || !s.value) return out;
  try {
    var a = JSON.parse(String(s.value));
    if (Array.isArray(a)) a.forEach(function (x) {
      if (x && typeof x === 'object' && engStr_(x.code)) out.push({ code: engStr_(x.code), name: engStr_(x.name), off: x.off === true });
    });
  } catch (e) { /* 壞掉當空 */ }
  return out;
}
/** 數字類設定（repair_slow_days、fee_due_days、equip_remind_days）→ 整數；沒有或超出範圍＝預設值 */
function engExtNum_(st, key) {
  var d = ENG_EXT_NUM_SETTINGS[key], s = engSetting_(st, key);
  if (!d) return null;
  var n = s ? Number(s.value) : NaN;
  return (isFinite(n) && n % 1 === 0 && n >= d.min && n <= d.max) ? n : d.def;
}
/** 建表時補進 eng_settings 的種子值 */
function engExtSeedValue_(key) {
  if (key === 'skills') return JSON.stringify(ENG_EXT_SKILLS_DEFAULT.map(function (n, i) { return { code: 's' + (i < 9 ? '0' : '') + (i + 1), name: n, off: false }; }));
  if (key === 'equip_cats') return JSON.stringify(ENG_EXT_EQUIP_CATS_DEFAULT);
  if (ENG_EXT_NUM_SETTINGS[key]) return String(ENG_EXT_NUM_SETTINGS[key].def);
  return '';
}
function engExtSettingAt_(st, key) { var s = engSetting_(st, key); return s ? engStr_(s.updated_at) : ''; }

// ============================================================
// engExtMe：給前端一次拿齊（工；不看開關，要告訴非管「還沒開放」）
// ============================================================

function handleEngExtMe_(token, payload) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  var st = engStore_();
  var features = {};
  ENG_EXT_FEATURE_ORDER.forEach(function (f) {
    var inited = engExtInited_(f), live = inited && engExtLive_(st, f);
    features[f] = { inited: inited, live: live, liveAt: live ? engExtLiveAt_(st, f) : '', open: !!c.isAdmin || live };
  });
  var settings = { repairSlowDays: engExtNum_(st, 'repair_slow_days'), feeDueDays: engExtNum_(st, 'fee_due_days'), equipRemindDays: engExtNum_(st, 'equip_remind_days') };
  var at = {};
  Object.keys(ENG_EXT_SETTING_FEAT).forEach(function (k) { at[k] = engExtSettingAt_(st, k); });   // 存設定時帶回 expected_at 用（規格 5.1 的 expected_at 要有地方拿）
  return { ok: true, data: {
    today: c.today, isAdmin: !!c.isAdmin, features: features,
    sites: engSites_(c, st), skills: engExtList_(st, 'skills'), equipCats: engExtList_(st, 'equip_cats'),
    settings: settings, settingsAt: at,
    limits: { partBytes: 184320, photoMax: 184320, docMax: 20971520, videoMax: 20971520 }
  } };
}

// ============================================================
// engExtAlerts：首頁提醒與 badge（三個模組合計只打一次；batchRead 白名單）
// 只含「已初始化且對此人 open」的功能；各功能的 engXxxAlerts_ 還沒進來＝空的一塊（badge 0）
// 讀不到就拋錯（不吞掉）：前端 badge() 要看得到失敗，不能把壞掉當成 0（spec.md §4.6 2026-11-10 規則）
// ============================================================

function handleEngExtAlerts_(token) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  var st = engStore_();
  var out = {};
  ENG_EXT_FEATURE_ORDER.forEach(function (f) {
    if (!engExtInited_(f)) return;
    if (!c.isAdmin && !engExtLive_(st, f)) return;
    c.feat = f; c.st = st;
    var r = null;
    if (f === 'repair' && typeof engRepairAlerts_ === 'function') r = engRepairAlerts_(c, st);
    else if (f === 'fee' && typeof engFeeAlerts_ === 'function') r = engFeeAlerts_(c, st);
    else if (f === 'equip' && typeof engEquipAlerts_ === 'function') r = engEquipAlerts_(c, st);
    var items = r && Array.isArray(r.items) ? r.items : [];
    out[f] = { badge: r && typeof r.badge === 'number' ? r.badge : 0, items: items };
  });
  return { ok: true, data: out };
}

// ============================================================
// engExtSetup：建該功能的表、補設定種子（只補不覆蓋；只有管）
// ============================================================

function handleEngExtSetup_(token, p) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  if (!c.isAdmin) return engFail_('forbidden', '只有系統管理者可以初始化');
  var feat = engStr_(p && p.feature), def = engExtDef_(feat);
  if (!def) return engFail_('bad_request', '功能代號錯誤', { field: 'feature' });
  return engWithLock_(function () {
    try {
      var ss = SpreadsheetApp.getActive(), created = [], seeded = [];
      def.tables.forEach(function (n) {
        if (!ss.getSheetByName(n)) created.push(n);
        stfEnsureSheet_(ss, n, engHeaders_(n), []);
      });
      var st = engStore_();
      def.seeds.forEach(function (k) {
        if (!engSetting_(st, k)) { engSetSetting_(st, c, k, engExtSeedValue_(k)); seeded.push(k); }
      });
      if (created.length || seeded.length) engLog_(st, c, 'engExtSetup', '', feat, '初始化' + def.name + '：建 ' + created.length + ' 張表、補 ' + seeded.length + ' 項設定');
      return { ok: true, data: { feature: feat, created: created, seeded: seeded } };
    } catch (e) { return engFail_('bad_request', String(e && e.message || e)); }
  });
}

// ============================================================
// engExtGoLive、engExtPurge：照第一批 handleEngGoLive_／handleEngPurgeTest_，範圍只取該功能（spec 2.5）
// ============================================================

/** 該功能範圍內還沒清掉的測試列：{tables:{表:筆數}, total} */
function engExtTestLeft_(st, feat) {
  var def = engExtDef_(feat), out = {}, total = 0;
  def.purge.forEach(function (pt) {
    var n = st.all(pt.table).filter(function (o) {
      return o.test === true && o.purged === '' && (!pt.types || pt.types.indexOf(o.type) !== -1);
    }).length;
    if (n) { out[pt.table] = (out[pt.table] || 0) + n; total += n; }
  });
  return { tables: out, total: total };
}

function handleEngExtGoLive_(token, p) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  if (!c.isAdmin) return engFail_('forbidden', '只有系統管理者可以開始正式使用');
  p = p || {};
  var feat = engStr_(p.feature), def = engExtDef_(feat);
  if (!def) return engFail_('bad_request', '功能代號錯誤', { field: 'feature' });
  if (p.confirm !== ENG_LIVE_CONFIRM) return engFail_('bad_request', '請輸入「' + ENG_LIVE_CONFIRM + '」確認');
  return engWithLock_(function () {
    var st = engStore_();
    if (!engExtInited_(feat)) return engFail_('not_inited', def.name + '還沒初始化，請先打開一次');
    if (engExtLive_(st, feat)) return { ok: true, data: { feature: feat, live: true, liveAt: engExtLiveAt_(st, feat), already: true } };
    var left = engExtTestLeft_(st, feat);
    if (left.total) return engFail_('test_rows_left', '還有 ' + left.total + ' 筆測試資料沒清掉，請先清除測試資料', { tables: left.tables });
    var regen = feat === 'fee' ? engFeeTrialGenReset_(st, c) : [];   // 試用期記的「這個月對帳單做過了」不能算到正式使用（先改記號再開開關：中途斷掉可以再按一次）
    engSetSetting_(st, c, 'live_' + feat, 'TRUE');
    engSetSetting_(st, c, 'live_' + feat + '_at', c.today);
    engLog_(st, c, 'engExtGoLive', '', feat, def.name + '開始正式使用' + (regen.length ? '（試用期的對帳單產生記號已重設：' + regen.join('、') + '）' : ''));
    return { ok: true, data: { feature: feat, live: true, liveAt: c.today } };
  });
}

function engExtBatchOk_(s) { return typeof s === 'string' && /^FB-[0-9A-Z]{6,12}-[0-9A-Z]{4}$/.test(s); }

function handleEngExtPurge_(token, p) {
  var c = engEnter_(token, 'edit');
  if (!c.ok) return c;
  if (!c.isAdmin) return engFail_('forbidden', '只有系統管理者可以清除測試資料');
  p = p || {};
  var feat = engStr_(p.feature), def = engExtDef_(feat);
  if (!def) return engFail_('bad_request', '功能代號錯誤', { field: 'feature' });
  var undo = engStr_(p.undo_batch);
  if (!undo && p.confirm !== ENG_PURGE_CONFIRM) return engFail_('bad_request', '請輸入「' + ENG_PURGE_CONFIRM + '」確認');
  return engWithLock_(function () {
    var st = engStore_();
    if (!engExtInited_(feat)) return engFail_('not_inited', def.name + '還沒初始化，請先打開一次');
    if (engExtLive_(st, feat)) return engFail_('already_live', '已經開始正式使用，不能再清測試資料或救回');
    var counts = {}, recKey = function (b) { return 'fpurge:' + feat + ':' + b; };
    if (undo) {
      if (!engExtBatchOk_(undo)) return engFail_('bad_request', '批次編號格式錯誤');
      if (!engSetting_(st, recKey(undo))) return engFail_('not_found', '找不到這個批次');
      if (engSetting_(st, recKey(undo) + ':undone')) return { ok: true, data: { feature: feat, batch: undo, restored: {}, already: true } };
      def.purge.forEach(function (pt) {
        st.all(pt.table).forEach(function (o) {
          if (o.purged !== undo || (pt.types && pt.types.indexOf(o.type) === -1)) return;
          o.purged = ''; st.save(pt.table, o); counts[pt.table] = (counts[pt.table] || 0) + 1;
        });
      });
      var fileIds = [];
      st.all('eng_settings').forEach(function (s) {
        if (s.key.indexOf(recKey(undo) + ':f') === 0) { try { fileIds = fileIds.concat(JSON.parse(s.value)); } catch (e) { /* 略過壞掉的 */ } }
      });
      var fset = {};
      fileIds.forEach(function (x) { fset[x] = true; });
      st.all('eng_files').forEach(function (f) {
        if (fset[f.id] && f.purged === undo) { engFilePurgeWrite_(st, f._row, ''); f.purged = ''; counts.eng_files = (counts.eng_files || 0) + 1; }
      });
      engSetSetting_(st, c, recKey(undo) + ':undone', engNowIso_());
      engLog_(st, c, 'engExtPurgeUndo', '', undo, '救回' + def.name + '測試資料批次 ' + undo);
      return { ok: true, data: { feature: feat, batch: undo, restored: counts } };
    }
    var batch = engNewId_('FB', null), ids = {};
    def.purge.forEach(function (pt) {
      st.all(pt.table).forEach(function (o) {
        if (o.test !== true || o.purged !== '' || (pt.types && pt.types.indexOf(o.type) === -1)) return;
        o.purged = batch; st.save(pt.table, o); counts[pt.table] = (counts[pt.table] || 0) + 1; ids[o.id] = true;
      });
    });
    // 綁到被清掉的資料的檔（只算這個功能的綁定類型）：一起隱藏（磁碟檔留著、讀不到）；批次紀錄存檔號，undo 才救得回
    var files = [];
    st.all('eng_files').forEach(function (f) {
      if (f.purged === '' && def.bound.indexOf(f.bound_type) !== -1 && ids[f.bound_id]) { engFilePurgeWrite_(st, f._row, batch); f.purged = batch; files.push(f.id); }
    });
    if (files.length) counts.eng_files = files.length;
    engSetSetting_(st, c, recKey(batch), JSON.stringify({ at: engNowIso_(), counts: counts }));
    for (var i = 0, n = 0; i < files.length; i += 1500, n++) engSetSetting_(st, c, recKey(batch) + ':f' + n, JSON.stringify(files.slice(i, i + 1500)));
    engLog_(st, c, 'engExtPurge', '', batch, '清除' + def.name + '測試資料批次 ' + batch);
    return { ok: true, data: { feature: feat, batch: batch, purged: counts } };
  });
}

// ============================================================
// engExtSettingSave：改專長類別、設備類別、提醒天數、付款期限（工；依 key 對應的功能過 engExtEnter_）
// 清單類（skills、equip_cats）：代號由後端產生、只可停用不可刪（舊資料還指著它）
// ============================================================

function engExtListNormalize_(key, cur, input) {
  var bad = function (msg) { return engFail_('bad_request', msg, { field: 'value' }); };
  if (!Array.isArray(input)) return bad('清單格式錯誤');
  if (input.length > ENG_EXT_LIST_MAX) return bad('最多 ' + ENG_EXT_LIST_MAX + ' 項');
  var curCodes = {}, seenCode = {}, seenName = {}, maxN = 0, prefix = key === 'skills' ? 's' : 'q', list = [];
  cur.forEach(function (x) { curCodes[x.code] = true; });
  Object.keys(curCodes).concat(input.map(function (x) { return x && typeof x === 'object' ? engStr_(x.code) : ''; })).forEach(function (cd) {
    var m = new RegExp('^' + prefix + '(\\d+)$').exec(cd);
    if (m && +m[1] > maxN) maxN = +m[1];
  });
  for (var i = 0; i < input.length; i++) {
    var x = input[i];
    if (!x || typeof x !== 'object' || Array.isArray(x)) return bad('清單格式錯誤');
    var name = engStr_(x.name), code = engStr_(x.code);
    if (!name || engTextLen_(name) > ENG_EXT_NAME_MAX) return bad('名稱要 1～' + ENG_EXT_NAME_MAX + ' 字');
    if (x.off !== undefined && typeof x.off !== 'boolean') return bad('停用欄位格式錯誤');
    if (code) {
      if (!curCodes[code]) return bad('找不到這個代號：' + code);
      if (seenCode[code]) return bad('代號重複');
      seenCode[code] = true;
    }
    var nk = name.toLowerCase();
    if (seenName[nk]) return bad('「' + name + '」重複了');
    seenName[nk] = true;
    list.push({ code: code, name: name, off: x.off === true });
  }
  var lost = Object.keys(curCodes).filter(function (cd) { return !seenCode[cd]; });
  if (lost.length) return bad('既有的項目不能刪除，只能停用');
  list.forEach(function (x) { if (!x.code) { maxN++; x.code = prefix + (maxN < 10 ? '0' : '') + maxN; } });
  if (key === 'equip_cats' && !list.some(function (x) { return !x.off; })) return bad('至少要留一個沒停用的類別');
  return { ok: true, list: list };
}

function handleEngExtSettingSave_(token, p) {
  p = p || {};
  var key = engStr_(p.key), feat = Object.prototype.hasOwnProperty.call(ENG_EXT_SETTING_FEAT, key) ? ENG_EXT_SETTING_FEAT[key] : '';
  if (!feat) {
    var c0 = engEnter_(token, 'edit');
    return c0.ok ? engFail_('bad_request', '設定項目錯誤', { field: 'key' }) : c0;
  }
  var c = engExtEnter_(token, feat);
  if (!c.ok) return c;
  var isList = key === 'skills' || key === 'equip_cats', num = ENG_EXT_NUM_SETTINGS[key], n = null;
  if (!isList) {
    var v = p.value;
    n = typeof v === 'number' ? v : (typeof v === 'string' && /^\d{1,3}$/.test(v.trim()) ? Number(v.trim()) : NaN);
    if (!isFinite(n) || n % 1 !== 0 || n < num.min || n > num.max) return engFail_('bad_request', num.label + '要填 ' + num.min + '～' + num.max + ' 的整數', { field: 'value' });
  }
  return engWithLock_(function () {
    var st = engStore_();
    var curAt = engExtSettingAt_(st, key);
    var shown = function () { return isList ? engExtList_(st, key) : engExtNum_(st, key); };
    if (engStr_(p.expected_at) !== curAt) return engFail_('conflict', '剛被別人改過，已更新成最新的', { current: { key: key, value: shown(), updatedAt: curAt } });
    var value;
    if (isList) {
      var r = engExtListNormalize_(key, engExtList_(st, key), p.value);
      if (!r.ok) return r;
      value = JSON.stringify(r.list);
    } else value = String(n);
    engSetSetting_(st, c, key, value);
    engLog_(st, c, 'engExtSettingSave', '', key, '改設定 ' + key);
    return { ok: true, data: { key: key, value: shown(), updatedAt: engExtSettingAt_(st, key) } };
  });
}
