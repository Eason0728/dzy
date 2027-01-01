/**
 * DormSelf.gs — 住宿同仁自己的宿舍合約：看到期、確認續租（2027-01-01 Eason）
 *
 * 條文第二條：屆滿前一個月沒通知退租，屆滿次日起自動轉月租。所以「確認續租」只是多留一份紀錄，不是轉月租的條件，也不改宿舍合約本身。
 *
 * 開關：指令碼屬性 DORM_SELF_ON，只有恰好 '1' 才開（.env GAS_PROP_DORM_SELF_ON，預設關）。關＝讀取只回 {enabled:false}、確認一律拒絕、Mac mini 也不去讀宿舍後端。
 *
 * 合約正本在宿舍後端（Apps Script），這裡不連外：Mac mini 的 dorm-self.js 每 15 分鐘用既有代轉設定讀一次清單，
 *   只留「在住」與畫面要用的欄位，經 dormSelfPut_ 放進快取（不落分頁、不進備份）。首頁讀取只讀這份快取，不會每人每次打宿舍後端。
 *   快取超過 1 小時沒更新＝回 DORM_UNAVAILABLE（不是「沒有合約」）；那份舊資料若顯示他有合約，另帶 maybe:true，前端才顯示「暫時讀不到」。
 * 確認續租走 Mac mini 路由 svc/dorm-renew：當場重讀宿舍後端再呼叫 dormSelfConfirm_（不信快取、不信瀏覽器）。
 *
 * 身分：只認 token。合約只有姓名，所以放進快取時就先綁好帳號編號（規則見 dormSelfBind_），讀取、確認都用編號比對；
 *   分不出是誰的（同名同姓、帳號比合約晚建）一律當對不到：本人讀不到、不能確認，管理端標「對不到同仁帳號」，由人資處理。
 *
 * 分頁 dorm_renew_confirms（第一次確認時自動建、進每日備份）：只增，不改不刪；每份合約看最後一列。
 *   kind confirm＝同仁確認；void＝之後讀到這份合約已標記終止，前面的確認不算數（終止優先；取消終止後要重新確認，再加一列 confirm）。
 *   目前有效的確認最多一筆：已經有效就不再加，重複按回原本的時間。
 * ⚠ 結尾底線的 dormSelf*_ 給 Mac mini 直接呼叫（其中 dormSelfSource_ 會回通行碼），刻意不在 Code.gs 白名單，也不可加進去。
 */
'use strict';

var DORM_SELF_SHEET = 'dorm_renew_confirms';
var DORM_SELF_HEADERS = ['at', 'contract_id', 'user_id', 'name', 'term_end', 'text_ver', 'text', 'kind'];
var DORM_SELF_CACHE_KEY = 'dormSelf:living';
var DORM_SELF_CACHE_SEC = 21600;           // 快取保留 6 小時（只為了 maybe）；超過 FRESH 就不當現況用
var DORM_SELF_FRESH_MS = 3600 * 1000;
var DORM_SELF_SOON_DAYS = 30;
var DORM_SELF_LAUNCH_DAY = '2026-10-11';  // 系統開通、舊同仁整批建帳號的日子（見 dormSelfBind_）
/** 確認文字：同仁按下前看到的全文（前端顯示這一份）。改字一定要換版本號，舊畫面送來的舊版本會被擋下重讀 */
var DORM_SELF_TEXT_VER = '2027-01-01';
var DORM_SELF_MSG_NOT_FOUND = '找不到你的這份在住合約，請重新整理後再看';
var DORM_SELF_TEXT = '期滿後繼續承租，改以月為單位，租金與條件不變。之後要退租，請提前一個月通知。確定要續租嗎？';

function dormSelfOn_() {
  return PropertiesService.getScriptProperties().getProperty('DORM_SELF_ON') === '1';
}

function dormSelfFail_(code, error) { return { ok: false, code: code, error: error }; }

/** 快取裡的在住合約（每份在放進來時就綁好 uid）：{rows, at, fresh}；沒有或壞掉＝null */
function dormSelfCached_() {
  try {
    var j = JSON.parse(CacheService.getScriptCache().get(DORM_SELF_CACHE_KEY) || 'null');
    if (!j || !Array.isArray(j.rows)) return null;
    return { rows: j.rows, at: Number(j.at), fresh: Date.now() - Number(j.at) < DORM_SELF_FRESH_MS };
  } catch (e) { return null; }
}

/**
 * 每份合約現在該綁給哪個帳號（跟 rows 同順序，綁不到＝''）。綁得到要全部成立：
 *   1. 姓名在啟用中帳號恰好一筆、在住合約也恰好一份。
 *   2. 同名帳號（停用的也算）裡「可能是簽約人」的恰好一個，而且就是啟用中那個。不然可能是簽約的人離職停用、換成同名的另一位。
 *      可能是簽約人＝帳號在簽署當天（含）以前建立，或在 DORM_SELF_LAUNCH_DAY（系統開通、舊同仁整批建帳號，一定晚於舊合約）建立。
 */
function dormSelfBind_(rows) {
  var byName = Object.create(null), living = Object.create(null), isDay = /^\d{4}-\d{2}-\d{2}$/;
  readUsersRows_().forEach(function (r) {
    var n = stfStr_(r[AUTH_USERS_COL.name]);
    if (n) (byName[n] = byName[n] || []).push({ id: stfStr_(r[AUTH_USERS_COL.id]), on: isActiveValue_(r[AUTH_USERS_COL.active]), made: stfDate_(r[AUTH_USERS_COL.created_at]).slice(0, 10) });
  });
  rows.forEach(function (c) { var n = stfStr_(c.name); living[n] = (living[n] || 0) + 1; });
  return rows.map(function (c) {
    var n = stfStr_(c.name), users = byName[n] || [], signed = stfStr_(c.signed_at).slice(0, 10);
    if (stfStr_(c.status) !== '在住' || living[n] !== 1 || !isDay.test(signed)) return '';
    // 建立日讀不出來的帳號也算「可能」：寧可對不到
    var maybe = users.filter(function (u) { return !isDay.test(u.made) || u.made <= signed || u.made === DORM_SELF_LAUNCH_DAY; });
    return maybe.length === 1 && maybe[0].on && users.filter(function (u) { return u.on; }).length === 1 ? maybe[0].id : '';
  });
}

/** 快取裡對得到人的合約：當初綁的帳號，現在重算還是同一個才算（帳號停用、改名、多了同名都會對不上） */
function dormSelfMatched_(rows) {
  var now = dormSelfBind_(rows);
  return rows.filter(function (c, i) { return c.uid && c.uid === now[i]; });
}

function dormSelfMine_(user, rows) {
  var uid = stfStr_(user.id);
  return dormSelfMatched_(rows).filter(function (c) { return c.uid === uid; });
}

/** 合約編號 → 目前有效的確認時間（照列的順序：confirm 生效、void 作廢） */
function dormSelfConfirms_() {
  var m = {};
  stfReadRows_(DORM_SELF_SHEET, DORM_SELF_HEADERS.length).forEach(function (r) {
    var id = stfStr_(r[1]);
    if (stfStr_(r[7]) === 'void') delete m[id];
    else if (id && !m[id]) m[id] = stfStr_(r[0]);
  });
  return m;
}

function dormSelfIndefinite_(c) { return stfStr_(c.term_no).indexOf('不定期') === 0; }

/** 回給本人的欄位白名單；不含 token、電話、身分證、簽名、PDF。已標記終止就不回確認時間（終止優先） */
function dormSelfView_(c, confirms) {
  var id = stfStr_(c.contract_id), ended = !!stfStr_(c.terminate_flag);
  return {
    contract_id: id, room: stfStr_(c.room), rent: c.rent === undefined || c.rent === null ? '' : c.rent,
    term_start: stfStr_(c.term_start), term_end: stfStr_(c.term_end),
    indefinite: dormSelfIndefinite_(c), terminated: ended, confirmed_at: ended ? '' : confirms[id] || ''
  };
}

/** dormMine：本人的在住合約（登入即可；payload 一律不看，所以連參數都不收） */
function handleDormMine_(token) {
  var sess = authResolveSession_(token);
  if (!sess.ok) return { ok: false, error: sess.error };
  if (!dormSelfOn_()) return { ok: true, data: { enabled: false } };
  var snap = dormSelfCached_();
  var mine = snap ? dormSelfMine_(sess.user, snap.rows) : [];
  if (!snap || !snap.fresh) {
    var fail = dormSelfFail_('DORM_UNAVAILABLE', '宿舍資料暫時讀不到，請稍後再試');
    if (mine.length) fail.maybe = true;
    return fail;
  }
  var confirms = mine.length ? dormSelfConfirms_() : {};
  return { ok: true, data: { enabled: true, contracts: mine.map(function (c) { return dormSelfView_(c, confirms); }),
    confirm: { ver: DORM_SELF_TEXT_VER, text: DORM_SELF_TEXT } } };
}

/** dormRenewStatus：管理端合約清單用（要 dorm.read 或 dorm.write）。unmatched＝對不到人的在住合約（見 dormSelfMatched_）；快取讀不到＝null（不知道） */
function handleDormRenewStatus_(token) {
  var sess = authResolveSession_(token);
  if (!sess.ok) return { ok: false, error: sess.error };
  if (!hasPerm_(sess.perms, 'dorm.read') && !hasPerm_(sess.perms, 'dorm.write')) return { ok: false, error: '沒有權限' };
  if (!dormSelfOn_()) return { ok: true, data: { enabled: false } };
  var snap = dormSelfCached_();
  var matched = snap ? dormSelfMatched_(snap.rows) : [];
  return { ok: true, data: { enabled: true, confirmed: dormSelfConfirms_(),
    unmatched: snap && snap.fresh ? snap.rows.filter(function (c) { return matched.indexOf(c) < 0; }).map(function (c) { return stfStr_(c.contract_id); }) : null } };
}

// ============================================================
// 以下只給 Mac mini（dorm-self.js）直接呼叫
// ============================================================

/** 讀宿舍後端要用的通行碼；開關關＝不給（Mac mini 就不會去讀） */
function dormSelfSource_() {
  if (!dormSelfOn_()) return { ok: false, code: 'OFF' };
  var secret = pickSecretFor_(['dorm.write'], 'dorm') || pickSecretFor_(['dorm.read'], 'dorm');
  return secret ? { ok: true, secret: secret } : { ok: false, code: 'NO_SECRET' };
}

/**
 * 放進快取。at＝這次讀取「開始」的時間（Mac mini 給，只增不重複）：較早開始的讀取晚回來時，不蓋掉較新的。
 * 回 rows＝目前最新的那一份（已綁帳號），確認續租就用它判斷。已標記終止的合約若有生效中的確認，順便加一列作廢（void）。快取時間比現在還晚（時鐘被調過）就不理它，直接蓋掉。
 */
function dormSelfPut_(rows, at) {
  if (!dormSelfOn_() || !Array.isArray(rows)) return { ok: false, code: 'OFF' };
  var cur = dormSelfCached_();
  if (cur && cur.at > at && cur.at <= Date.now()) return { ok: true, rows: cur.rows };
  dormSelfBind_(rows).forEach(function (uid, i) { rows[i].uid = uid; });
  CacheService.getScriptCache().put(DORM_SELF_CACHE_KEY, JSON.stringify({ at: at, rows: rows }), DORM_SELF_CACHE_SEC);
  dormSelfVoid_(rows);
  return { ok: true, rows: rows };
}

function dormSelfVoid_(rows) {
  var ended = rows.filter(function (c) { return stfStr_(c.terminate_flag); });
  var confirms = ended.length ? dormSelfConfirms_() : {};
  ended.forEach(function (c) {
    var id = stfStr_(c.contract_id);
    if (!confirms[id]) return;
    stfAppendRow_(DORM_SELF_SHEET, [stfNowText_(), id, '', stfStr_(c.name), stfStr_(c.term_end), '', '合約已標記終止，' + confirms[id] + ' 的確認不算數', 'void'], DORM_SELF_HEADERS.length);
    stfLog_('system', 'dorm_renew_void', 'system', '宿舍合約 ' + id + ' 已標記終止，' + confirms[id] + ' 的續租確認不算數');
    delete confirms[id];
  });
}

/** 確認前先擋：沒登入、開關關、快取裡沒有他這份合約、確認文字不是現行版本的請求，不會讓 Mac mini 去打宿舍後端 */
function dormSelfPre_(token, contractId, textVer) {
  var sess = authResolveSession_(token);
  if (!sess.ok) return dormSelfFail_('UNAUTHORIZED', sess.error);
  if (!dormSelfOn_()) return dormSelfFail_('OFF', '這個功能目前沒有開放');
  var snap = dormSelfCached_(), id = stfStr_(contractId);
  if (!snap || !dormSelfMine_(sess.user, snap.rows).some(function (c) { return stfStr_(c.contract_id) === id; })) {
    return snap && snap.fresh ? dormSelfFail_('NOT_FOUND', DORM_SELF_MSG_NOT_FOUND) : dormSelfFail_('DORM_UNAVAILABLE', '宿舍資料暫時讀不到，還沒有確認，請稍後再試');
  }
  if (stfStr_(textVer) !== DORM_SELF_TEXT_VER) return dormSelfFail_('TEXT_CHANGED', '確認內容已更新，請重新整理後再看一次');
  return { ok: true, user: { id: sess.user.id, username: sess.user.username, name: sess.user.name } };
}

/**
 * 寫入確認。rows＝Mac mini 在他按下確認「之後」才開始讀的在住合約（不是瀏覽器給的），at＝那次讀取開始的時間。
 * 執行器一次只跑一個請求，「查有沒有→寫一列」中間不會被插隊；重複按回原本那一筆的時間。
 */
function dormSelfConfirm_(token, contractId, textVer, rows, at) {
  var put = dormSelfPut_(rows, at);
  if (!put.ok) return dormSelfFail_('OFF', '這個功能目前沒有開放');
  var pre = dormSelfPre_(token, contractId, textVer);   // 快取剛換成最新的，登入、對人、文字版本再驗一次
  if (!pre.ok) return pre;
  var user = pre.user, id = stfStr_(contractId);
  var c = dormSelfMine_(user, put.rows).filter(function (r) { return stfStr_(r.contract_id) === id; })[0];
  if (!c) return dormSelfFail_('NOT_FOUND', DORM_SELF_MSG_NOT_FOUND);
  if (stfStr_(c.terminate_flag)) return dormSelfFail_('TERMINATED', '這份合約已標記終止，不能確認續租；有疑問請洽人資');
  var confirms = dormSelfConfirms_();
  if (!confirms[id]) {
    var end = stfStr_(c.term_end);
    var limit = usrFormatTaipeiDatetime_(new Date(Date.now() + DORM_SELF_SOON_DAYS * 86400000)).slice(0, 10);
    if (!dormSelfIndefinite_(c) && !(/^\d{4}-\d{2}-\d{2}$/.test(end) && end <= limit)) return dormSelfFail_('TOO_EARLY', '到期前 30 天才能確認續租');
    var now = stfNowText_();
    stfEnsureSheet_(SpreadsheetApp.getActive(), DORM_SELF_SHEET, DORM_SELF_HEADERS, []);
    stfAppendRow_(DORM_SELF_SHEET, [now, id, String(user.id), stfStr_(user.name), end, DORM_SELF_TEXT_VER, DORM_SELF_TEXT, 'confirm'], DORM_SELF_HEADERS.length);
    stfLog_(stfStr_(user.username), 'dorm_renew_confirm', stfStr_(user.username), '宿舍合約 ' + id + ' 確認續租（月租）');
    confirms[id] = now;
  }
  return { ok: true, data: { contract: dormSelfView_(c, confirms) } };
}

/**
 * 寫入後、回覆前的核對：rows＝寫入之後才開始讀的那一份。正本在外部不能一起鎖，所以寫入那一瞬間剛好被標終止的，在這裡抓出來
 * （dormSelfPut_ 已加一列 void）；再晚才標的，由之後的背景讀取作廢。
 */
function dormSelfVerify_(contractId, rows, at) {
  var put = dormSelfPut_(rows, at);
  if (!put.ok) return put;
  var id = stfStr_(contractId);
  var c = put.rows.filter(function (r) { return stfStr_(r.contract_id) === id; })[0];
  if (!c) return dormSelfFail_('NOT_FOUND', DORM_SELF_MSG_NOT_FOUND);
  if (stfStr_(c.terminate_flag)) return dormSelfFail_('TERMINATED', '這份合約剛剛被標記終止，這次的確認不算數；有疑問請洽人資');
  return { ok: true, data: { contract: dormSelfView_(c, dormSelfConfirms_()) } };
}
