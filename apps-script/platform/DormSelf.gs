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
 * 分頁 dorm_renew_confirms（第一次確認時自動建、進每日備份）：只增，不改不刪；每份合約照列的順序看最後狀態（dormSelfStates_）：
 *   kind confirm＝同仁按了確認，核對中（還不算數）。
 *   kind ok＝核對通過，生效。核對＝「寫入 confirm 之後才開始」的正本讀取，讀到沒終止、帳號也還對得上。確認時間一律用 confirm 那一列（他按下的時間）。
 *   kind void＝讀到已標記終止，或帳號對不上，前面的確認不算數；之後要重新確認（再加一列 confirm）。已生效的之後被標終止也一樣作廢（終止優先）。
 *   核對由 dormSelfSettle_ 做，每次放進新的正本資料都會跑：確認當下、背景每 15 分鐘、重啟後第一次讀取，所以核對讀取失敗或中途重啟只會停在核對中，不會漏掉。
 *   核對中或生效時再按，不再加一列。
 * 看合約全文走 Mac mini 路由 svc/dorm-pdf（2027-01-02 Eason 同意本人可看自己那份）：PDF 取自這台主機每晚的宿舍備份。身分與綁定同上，另外合約與人員主檔的手機要完全相同
 *   （dormSelfPdfPhoneOk_）——PDF 有身分證字號，光靠姓名綁定不夠。每看一次記一筆 staff_log 的 dorm_pdf_view（帳號、時間、合約編號）；記不成就不給檔。
 * ⚠ 結尾底線的 dormSelf*_ 給 Mac mini 直接呼叫（其中 dormSelfSource_ 會回通行碼），刻意不在 Code.gs 白名單，也不可加進去。
 */
'use strict';

var DORM_SELF_SHEET = 'dorm_renew_confirms';
var DORM_SELF_HEADERS = ['at', 'contract_id', 'user_id', 'name', 'term_end', 'text_ver', 'text', 'kind', 'ms'];
var DORM_SELF_CACHE_KEY = 'dormSelf:living';
var DORM_SELF_CACHE_SEC = 21600;           // 快取保留 6 小時（只為了 maybe）；超過 FRESH 就不當現況用
var DORM_SELF_FRESH_MS = 3600 * 1000;
var DORM_SELF_SOON_DAYS = 30;
var DORM_SELF_LAUNCH_DAY = '2026-10-11';  // 系統開通、舊同仁整批建帳號的日子（見 dormSelfBind_）
/** 確認文字：同仁按下前看到的全文（前端顯示這一份）。改字一定要換版本號，舊畫面送來的舊版本會被擋下重讀 */
var DORM_SELF_TEXT_VER = '2027-01-01';
var DORM_SELF_MSG_NOT_FOUND = '找不到你的這份在住合約，請重新整理後再看';
var DORM_SELF_MSG_UNAVAILABLE = '宿舍資料暫時讀不到，請稍後再試';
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

/** 合約編號 → {at 按下確認的時間, uid, ms 寫入的毫秒, ok 核對通過了沒}；沒確認過或已作廢的沒有 */
function dormSelfStates_() {
  var m = {};
  stfReadRows_(DORM_SELF_SHEET, DORM_SELF_HEADERS.length).forEach(function (r) {
    var id = stfStr_(r[1]), kind = stfStr_(r[7]);
    if (kind === 'confirm') m[id] = m[id] || { at: stfStr_(r[0]), uid: stfStr_(r[2]), ms: Number(r[8]), ok: false };
    else if (kind === 'ok' && m[id]) m[id].ok = true;
    else if (kind === 'void') delete m[id];
  });
  return m;
}

function dormSelfIndefinite_(c) { return stfStr_(c.term_no).indexOf('不定期') === 0; }

/** 回給本人的欄位白名單；不含 token、電話、身分證、簽名、PDF。已標記終止就不回確認狀態（終止優先）；核對中只回 checking，不回確認時間 */
function dormSelfView_(c, states) {
  var id = stfStr_(c.contract_id), ended = !!stfStr_(c.terminate_flag), s = ended ? null : states[id];
  return {
    contract_id: id, room: stfStr_(c.room), rent: c.rent === undefined || c.rent === null ? '' : c.rent,
    term_start: stfStr_(c.term_start), term_end: stfStr_(c.term_end),
    indefinite: dormSelfIndefinite_(c), terminated: ended, confirmed_at: s && s.ok ? s.at : '', checking: !!s && !s.ok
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
    var fail = dormSelfFail_('DORM_UNAVAILABLE', DORM_SELF_MSG_UNAVAILABLE);
    if (mine.length) fail.maybe = true;
    return fail;
  }
  var states = mine.length ? dormSelfStates_() : {};
  return { ok: true, data: { enabled: true, contracts: mine.map(function (c) { return dormSelfView_(c, states); }),
    confirm: { ver: DORM_SELF_TEXT_VER, text: DORM_SELF_TEXT } } };
}

/** dormRenewStatus：管理端合約清單用（要 dorm.read 或 dorm.write）。confirmed＝{合約編號:確認時間}；checking＝已送出、核對中的合約編號；unmatched＝對不到人的在住合約（見 dormSelfMatched_）；快取讀不到＝null（不知道） */
function handleDormRenewStatus_(token) {
  var sess = authResolveSession_(token);
  if (!sess.ok) return { ok: false, error: sess.error };
  if (!hasPerm_(sess.perms, 'dorm.read') && !hasPerm_(sess.perms, 'dorm.write')) return { ok: false, error: '沒有權限' };
  if (!dormSelfOn_()) return { ok: true, data: { enabled: false } };
  var snap = dormSelfCached_();
  var matched = snap ? dormSelfMatched_(snap.rows) : [];
  var states = dormSelfStates_(), confirmed = {}, checking = [];
  Object.keys(states).forEach(function (id) { if (states[id].ok) confirmed[id] = states[id].at; else checking.push(id); });
  return { ok: true, data: { enabled: true, confirmed: confirmed, checking: checking,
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
 * 回 rows＝目前最新的那一份（已綁帳號），確認續租就用它判斷。放進新的之後順便核對確認紀錄（dormSelfSettle_）。快取時間比現在還晚（時鐘被調過）就不理它，直接蓋掉。
 */
function dormSelfPut_(rows, at) {
  if (!dormSelfOn_() || !Array.isArray(rows)) return { ok: false, code: 'OFF' };
  var cur = dormSelfCached_();
  if (cur && cur.at > at && cur.at <= Date.now()) return { ok: true, rows: cur.rows };
  dormSelfBind_(rows).forEach(function (uid, i) { rows[i].uid = uid; });
  CacheService.getScriptCache().put(DORM_SELF_CACHE_KEY, JSON.stringify({ at: at, rows: rows }), DORM_SELF_CACHE_SEC);
  dormSelfSettle_(rows, at);
  return { ok: true, rows: rows };
}

/** 用剛放進快取的正本資料核對確認紀錄。at＝這次讀取開始的時間：比 confirm 寫入早就開始的，不能拿來讓它生效 */
function dormSelfSettle_(rows, at) {
  var states = rows.length ? dormSelfStates_() : {};
  rows.forEach(function (c) {
    var id = stfStr_(c.contract_id), s = states[id];
    if (!s) return;
    var ended = !!stfStr_(c.terminate_flag), after = at > s.ms;
    // 生效後帳號停用等對不上的（uid 空白）不追究；已經換成別人才作廢
    var wrong = c.uid !== s.uid && (!s.ok || !!c.uid);
    if (ended || (after && wrong)) dormSelfAppend_('void', c, s, at, ended ? '已標記終止' : '對不到原本確認的同仁');
    else if (after && !s.ok) dormSelfAppend_('ok', c, s, at, '');
  });
}

function dormSelfAppend_(kind, c, s, at, why) {
  var id = stfStr_(c.contract_id), bad = kind === 'void';
  var text = s.at + ' 的續租確認' + (bad ? '不算數（' + why + '）' : '核對通過、生效');
  stfAppendRow_(DORM_SELF_SHEET, [stfNowText_(), id, s.uid, stfStr_(c.name), stfStr_(c.term_end), '', text, kind, at], DORM_SELF_HEADERS.length);
  stfLog_('system', bad ? 'dorm_renew_void' : 'dorm_renew_ok', 'system', '宿舍合約 ' + id + ' ' + text);
}

/** 登入的人是不是這份在住合約的本人（只看 token 與快取裡綁好的帳號）。別人的與不存在的編號回同一個錯誤。回 {ok, user, c, fresh} */
function dormSelfOwn_(token, contractId) {
  var sess = authResolveSession_(token);
  if (!sess.ok) return dormSelfFail_('UNAUTHORIZED', sess.error);
  if (!dormSelfOn_()) return dormSelfFail_('OFF', '這個功能目前沒有開放');
  var snap = dormSelfCached_(), id = stfStr_(contractId);
  var c = snap ? dormSelfMine_(sess.user, snap.rows).filter(function (r) { return stfStr_(r.contract_id) === id; })[0] : null;
  if (c) return { ok: true, user: sess.user, c: c, fresh: snap.fresh };
  return snap && snap.fresh ? dormSelfFail_('NOT_FOUND', DORM_SELF_MSG_NOT_FOUND) : dormSelfFail_('DORM_UNAVAILABLE', DORM_SELF_MSG_UNAVAILABLE);
}

/** 確認前先擋：沒登入、開關關、快取裡沒有他這份合約、確認文字不是現行版本的請求，不會讓 Mac mini 去打宿舍後端 */
function dormSelfPre_(token, contractId, textVer) {
  var own = dormSelfOwn_(token, contractId);
  if (!own.ok) return own.code === 'DORM_UNAVAILABLE' ? dormSelfFail_(own.code, '宿舍資料暫時讀不到，還沒有確認，請稍後再試') : own;
  if (stfStr_(textVer) !== DORM_SELF_TEXT_VER) return dormSelfFail_('TEXT_CHANGED', '確認內容已更新，請重新整理後再看一次');
  return { ok: true, user: { id: own.user.id, username: own.user.username, name: own.user.name } };
}

// 在住就能看，含已標記終止；退宿後才擋（退宿的不在在住清單裡）
/** 看合約全文第一關：本人的在住合約，而且快取夠新（太舊可能已退宿）。回簽署時間，讓 Mac mini 分得出「剛簽、還沒備份到」 */
function dormSelfPdfPre_(token, contractId) {
  var own = dormSelfOwn_(token, contractId);
  if (own.ok && !own.fresh) return dormSelfFail_('DORM_UNAVAILABLE', DORM_SELF_MSG_UNAVAILABLE);
  return own.ok ? { ok: true, user: own.user, signed_at: stfStr_(own.c.signed_at) } : own;
}

/** 看全文專用的手機正規化（不用 stfPhone_：它會把小數四捨五入成合格手機）。數字只收 9 開頭 9 碼的整數（被吃掉開頭 0），文字只忽略空白、連字號；其他一律 ''（沒有） */
function dormSelfPdfPhone_(v) {
  if (typeof v === 'number') return Number.isSafeInteger(v) && /^9[0-9]{8}$/.test(String(v)) ? '0' + v : '';
  var s = typeof v === 'string' ? v.replace(/[\s-]/g, '') : '';
  return /^09[0-9]{8}$/.test(s) ? s : '';
}

/**
 * 備份裡這份合約的手機（簽約人自己填的）要跟這個帳號在人員主檔的手機完全相同（只忽略空白、連字號）。擋的是「簽約人沒建過帳號、剛好有更早的同名帳號」。
 * 任一邊沒有合格的手機＝對不上（不給看）；號碼不符或缺號碼由人資更正資料。
 */
function dormSelfPdfPhoneOk_(userId, phone) {
  var hit = stfFindByUserId_(userId), a = dormSelfPdfPhone_(phone), b = hit ? dormSelfPdfPhone_(hit.values[STF_COL.phone]) : '';
  return a !== '' && a === b;
}

/** 看合約全文第二關，給檔前最後一步：再驗一次本人、對手機、留稽核紀錄 */
function dormSelfPdfLog_(token, contractId, phone) {
  var pre = dormSelfPdfPre_(token, contractId);
  if (!pre.ok) return pre;
  if (!dormSelfPdfPhoneOk_(pre.user.id, phone)) return dormSelfFail_('PHONE_MISMATCH', '合約上的手機和「我的資料」登記的手機不一致，或有一邊沒有登記，為了保護個資先不開放。請人資核對手機號碼');
  if (!stfSheet_(STF_SHEET_LOG)) return { ok: false, code: 'NO_LOG_SHEET' };   // stfLog_ 沒有分頁時不會出聲
  stfLog_(stfStr_(pre.user.username), 'dorm_pdf_view', stfStr_(pre.user.username), '看宿舍合約 ' + stfStr_(contractId) + ' 全文');
  return { ok: true };
}

/**
 * 寫入確認。rows＝Mac mini 在他按下確認「之後」才開始讀的在住合約（不是瀏覽器給的），at＝那次讀取開始的時間，mark＝到目前為止最後一次讀取開始的時間。
 * 執行器一次只跑一個請求，「查有沒有→寫一列」中間不會被插隊；核對中或生效中再按不會多一列。寫入後是核對中，要再讀一次正本（dormSelfVerify_）才生效。
 */
function dormSelfConfirm_(token, contractId, textVer, rows, at, mark) {
  var put = dormSelfPut_(rows, at);
  if (!put.ok) return dormSelfFail_('OFF', '這個功能目前沒有開放');
  var pre = dormSelfPre_(token, contractId, textVer);   // 快取剛換成最新的，登入、對人、文字版本再驗一次
  if (!pre.ok) return pre;
  var user = pre.user, id = stfStr_(contractId);
  var c = dormSelfMine_(user, put.rows).filter(function (r) { return stfStr_(r.contract_id) === id; })[0];
  if (!c) return dormSelfFail_('NOT_FOUND', DORM_SELF_MSG_NOT_FOUND);
  if (stfStr_(c.terminate_flag)) return dormSelfFail_('TERMINATED', '這份合約已標記終止，不能確認續租；有疑問請洽人資');
  var states = dormSelfStates_();
  if (!states[id]) {
    var end = stfStr_(c.term_end);
    var limit = usrFormatTaipeiDatetime_(new Date(Date.now() + DORM_SELF_SOON_DAYS * 86400000)).slice(0, 10);
    if (!dormSelfIndefinite_(c) && !(/^\d{4}-\d{2}-\d{2}$/.test(end) && end <= limit)) return dormSelfFail_('TOO_EARLY', '到期前 30 天才能確認續租');
    var now = stfNowText_(), ms = Math.max(Date.now(), Number(mark) || 0);   // 已經開始的讀取都不算「之後」
    stfEnsureSheet_(SpreadsheetApp.getActive(), DORM_SELF_SHEET, DORM_SELF_HEADERS, []);
    stfAppendRow_(DORM_SELF_SHEET, [now, id, String(user.id), stfStr_(user.name), end, DORM_SELF_TEXT_VER, DORM_SELF_TEXT, 'confirm', ms], DORM_SELF_HEADERS.length);
    stfLog_(stfStr_(user.username), 'dorm_renew_confirm', stfStr_(user.username), '宿舍合約 ' + id + ' 確認續租（月租）');
    states[id] = { at: now, uid: stfStr_(user.id), ms: ms, ok: false };
  }
  // ms 只給 Mac mini 用：核對那次讀取的開始時間要排在它後面
  return { ok: true, ms: states[id].ms, data: { contract: dormSelfView_(c, states) } };
}

/** 寫入後、回覆前的核對：rows＝寫入之後才開始讀的那一份；真正的判斷在 dormSelfSettle_，這裡只把結果回給同仁 */
function dormSelfVerify_(token, contractId, rows, at) {
  var put = dormSelfPut_(rows, at), sess = authResolveSession_(token);
  if (!put.ok || !sess.ok) return { ok: false };
  var id = stfStr_(contractId), states = dormSelfStates_();
  function same(r) { return stfStr_(r.contract_id) === id; }
  var c = put.rows.filter(same)[0];
  if (c && stfStr_(c.terminate_flag)) return dormSelfFail_('TERMINATED', '這份合約剛剛被標記終止，這次的確認不算數；有疑問請洽人資');
  if (!c || !states[id] || !dormSelfMine_(sess.user, put.rows).some(same)) return dormSelfFail_('NOT_FOUND', DORM_SELF_MSG_NOT_FOUND);
  return states[id].ok ? { ok: true, data: { contract: dormSelfView_(c, states) } } : { ok: false };
}
