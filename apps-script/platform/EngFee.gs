/**
 * EngFee.gs — 工程部門第三批：加盟店費用、單價表、每月對帳單（規格 docs/eng/spec-batch2.md 3.3、3.4、4.1～4.3、4.6、5.4、7）。
 *
 * 15 支 action（全部第一步過 engExtEnter_(token,'fee')：營、財、沒權限＝forbidden；功能還沒開放的非管理者＝not_open；所有檢查都在第一個寫入之前）：
 *   讀 5：engPriceList、engFeeList、engFeeGet、engStmtList、engStmtGet
 *   寫 10：engPriceSave、engPriceSet、engPriceVoid、engFeeSave、engFeeSign、engFeeVoid、engStmtGenerate、engStmtConfirm、engStmtVoid、engStmtPay
 * 另提供：engFeeAlerts_（首頁提醒掛鉤，EngExt.gs engExtAlerts 呼叫）、engFeeMonthJob_（每月產生上月對帳單草稿；kit 排程呼叫，不進 Code.gs）、
 *   純函式 engFeeCalc_／engFeeTotal_（費用小計與合計）、engPriceAt_（某天的單價）、engStmtPlan_（對帳單要開新的、補進草稿、或跳過）、engStmtGate_（對帳單狀態擋點）。
 *
 * 金額規則（紅燈：算錯＝加盟主收到錯的對帳單）：
 * - 一律整數新台幣、後端算；前端傳來的 amount、total 一律不看（只收 qty、price）。
 * - 每列 amount＝Math.floor((qty×100 × price + 50) / 100)（四捨五入到元，整數運算）；合計＝Σ amount，1～99,999,999；不另計稅（M1：金額即含稅總額）。
 * - 費用存檔時把當下單價表的價（table_price）與實際單價（price）一起寫進 lines（快照）：之後改價、作廢價格版本，已開立的費用一律不變。
 * - 沒有簽回報價單的費用不會被收進對帳單（只收 state＝signed）；確認時再驗一次「簽回檔還綁著且沒被清」，否則 not_signed。
 * - 對帳單確認時把每筆費用的明細寫進 snap，之後 engStmtGet 只讀 snap；確認後的對帳單沒有任何 action 能改內容（只有付款、撤回付款、作廢）。
 * - 新店專案改對應門市時，掛在專案上的費用跟著換店：草稿裡的當場搬到正確的店，已確認／已付款的擋下（engFeeRebindCheck_、engFeeRebind_；engProjectSave 呼叫）；
 *   確認對帳單時再逐筆核對「費用現在歸哪家店」，跟對帳單不同就拒絕（site_changed）。
 * - 同一家店同一個月最多一張未作廢的對帳單；同一筆費用的 stmt_id 只能指一張未作廢的對帳單。作廢＝費用回到 signed、stmt_id 清空，可再被收。
 *
 * 約定（規格沒寫死、這裡定下來的地方；回報列為設計補充）：
 * - 單價表「品項的 ver」＝該品項最後建立的那個版本列的 ver（改名會把每個版本列的 ver 都 +1）。
 * - engStmtGenerate 沒指定店（全部店）時才寫 eng_settings 的 fee_gen:<月份>；只產生一家店不算「該月做過」，排程照樣會跑其他店。
 * - engFeeMonthJob_ 試用期也照跑（規格 7：產生的是 test 草稿，清測試資料時一起清）。
 * ⚠ dzy 是公開 repo：註解與測試一律假資料、假價格。
 */

var ENG_FEE_NAMES = { draft: '等簽回', signed: '已簽回', billed: '已列入對帳單', 'void': '作廢' };
var ENG_STMT_NAMES = { draft: '草稿', confirmed: '已確認', paid: '已付', 'void': '作廢' };
var ENG_FEE_TITLE_MAX = 60;
var ENG_FEE_NOTE_MAX = 500;
var ENG_FEE_LINES_MAX = 50;
var ENG_FEE_LINE_NAME_MAX = 40;
var ENG_FEE_UNIT_MAX = 10;
var ENG_FEE_CAT_MAX = 20;
var ENG_FEE_PRICE_MAX = 9999999;      // 單價上限（元）
var ENG_FEE_AMOUNT_MAX = 99999999;    // 每列金額、每筆合計上限（元）
var ENG_FEE_FUTURE_DAYS = 60;         // 費用日期最晚今天＋60 天
var ENG_FEE_FILES_MAX = 10;           // 原始報價單、簽回報價單各最多幾個檔
var ENG_FEE_PAY_NOTE_MAX = 200;
var ENG_FEE_PRICE_NOTE_MAX = 200;
var ENG_FEE_LIST_LIMIT = 500;
var ENG_FEE_STMT_CONFIRM_BY_DAY = 5;  // 上個月的對帳單請在這個月幾號前確認
var ENG_FEE_MSG_NOT_FOUND = '找不到這筆費用，或它已被清除';
var ENG_STMT_MSG_NOT_FOUND = '找不到這張對帳單，或它已被清除';
var ENG_PRICE_MSG_NOT_FOUND = '找不到這個品項，或它已被清除';
var ENG_STMT_EMPTY_REASON = '裡面的費用都作廢了';
var ENG_STMT_REBIND_REASON_PREFIX = '專案改對應門市，費用改歸到';   // 專案改門市、費用全搬走的那張草稿的作廢原因＝這句＋「新的店」
var ENG_STMT_MERGED_REASON_PREFIX = '已併入 ';   // 同店同月多張草稿合併時，被併掉的那張的作廢原因＝這句＋主單編號

// ============================================================
// 純函式：數字檢查、費用小計與合計（4.1）
// ============================================================

/** 單價：number、整數、0～9,999,999。字串（含 '1,500'）、小數、負數、NaN 一律 false */
function engFeePriceOk_(v) {
  return typeof v === 'number' && isFinite(v) && Math.floor(v) === v && v >= 0 && v <= ENG_FEE_PRICE_MAX;
}

/** 合計＝Σ 每列 amount（M1 預設不另計稅；要加稅只改這裡，已確認的對帳單讀 snap 不重算） */
function engFeeTotal_(lines) {
  var t = 0;
  (lines || []).forEach(function (l) { t += Number(l.amount) || 0; });
  return t;
}

/**
 * 費用明細檢查與計算（純函式；不寫任何東西）。
 * linesIn＝前端送的 [{item_id?, name, unit, qty, price}]（amount、total 就算有送也不看）；
 * lookup(itemId)＝單價表查詢：品項存在且至少一個版本沒作廢 → {name, unit, tablePrice（fee_on 當天的單價，還沒生效＝null）}；否則 null。
 * 回 {ok:true, lines:[{item_id, name, unit, qty, price, amount, table_price}], total} 或錯誤（bad_request／bad_item／bad_qty／amount_invalid／bad_amount，field＝哪一格）。
 */
function engFeeCalc_(linesIn, lookup) {
  if (!Array.isArray(linesIn) || linesIn.length < 1) return engFail_('bad_request', '至少要有一列明細', { field: 'lines' });
  if (linesIn.length > ENG_FEE_LINES_MAX) return engFail_('bad_request', '明細最多 ' + ENG_FEE_LINES_MAX + ' 列', { field: 'lines' });
  var out = [];
  for (var i = 0; i < linesIn.length; i++) {
    var x = linesIn[i], f = function (k) { return 'lines[' + i + '].' + k; };
    if (!x || typeof x !== 'object' || Array.isArray(x)) return engFail_('bad_request', '第 ' + (i + 1) + ' 列格式錯誤', { field: 'lines[' + i + ']' });
    var itemId = engStr_(x.item_id), item = null;
    if (itemId !== '') {
      if (!engIdOk_('EI', itemId)) return engFail_('bad_item', '第 ' + (i + 1) + ' 列的品項不在單價表裡', { field: f('item_id') });
      item = lookup ? lookup(itemId) : null;
      if (!item) return engFail_('bad_item', '第 ' + (i + 1) + ' 列的品項已作廢或不存在，請重新挑選或改成自由品項', { field: f('item_id') });
    }
    var name = engStr_(x.name) || (item ? item.name : ''), unit = engStr_(x.unit) || (item ? item.unit : '');
    if (!name || engTextLen_(name) > ENG_FEE_LINE_NAME_MAX) return engFail_('bad_request', '第 ' + (i + 1) + ' 列的項目要 1～' + ENG_FEE_LINE_NAME_MAX + ' 字', { field: f('name') });
    if (!unit || engTextLen_(unit) > ENG_FEE_UNIT_MAX) return engFail_('bad_request', '第 ' + (i + 1) + ' 列的單位要 1～' + ENG_FEE_UNIT_MAX + ' 字', { field: f('unit') });
    var q100 = engQty100_(x.qty);
    if (q100 === null) return engFail_('bad_qty', '第 ' + (i + 1) + ' 列的數量要大於 0、最多 9,999.99、最多兩位小數', { field: f('qty') });
    if (!engFeePriceOk_(x.price)) return engFail_('amount_invalid', '第 ' + (i + 1) + ' 列的單價要填 0～9,999,999 的整數元（不能有小數、逗號或文字）', { field: f('price') });
    var amount = engLineAmount_(q100, x.price);
    if (amount > ENG_FEE_AMOUNT_MAX) return engFail_('bad_amount', '第 ' + (i + 1) + ' 列的金額超過 99,999,999 元', { field: f('qty') });
    out.push({ item_id: itemId, name: name, unit: unit, qty: q100 / 100, price: x.price, amount: amount, table_price: item && typeof item.tablePrice === 'number' ? item.tablePrice : null });
  }
  var total = engFeeTotal_(out);
  if (total < 1) return engFail_('bad_amount', '合計是 0 元不用開費用', { field: 'lines' });
  if (total > ENG_FEE_AMOUNT_MAX) return engFail_('bad_amount', '合計超過 99,999,999 元', { field: 'lines' });
  return { ok: true, lines: out, total: total };
}

// ============================================================
// 純函式：單價表（4.3）
// ============================================================

/** 某品項在日期 d 生效的那個版本列：同 item_id、state active、沒被清、eff_from ≤ d 中 eff_from 最大的；沒有＝null */
function engPriceRowAt_(rows, itemId, d) {
  var hit = null;
  (rows || []).forEach(function (r) {
    if (!r || r.item_id !== itemId || r.state !== 'active' || engStr_(r.purged) !== '') return;
    if (!engIsDate_(r.eff_from) || !(r.eff_from <= d)) return;
    if (!hit || r.eff_from > hit.eff_from) hit = r;
  });
  return hit;
}
/** 某品項在日期 d 的單價（整數）；還沒生效或品項不存在＝null */
function engPriceAt_(rows, itemId, d) {
  var r = engPriceRowAt_(rows, itemId, d);
  return r ? Number(r.price) : null;
}
/** d 之後最近一次生效的版本列（「2/1 起 1,500」）；沒有＝null */
function engPriceNextRow_(rows, itemId, d) {
  var hit = null;
  (rows || []).forEach(function (r) {
    if (!r || r.item_id !== itemId || r.state !== 'active' || engStr_(r.purged) !== '') return;
    if (!engIsDate_(r.eff_from) || !(r.eff_from > d)) return;
    if (!hit || r.eff_from < hit.eff_from) hit = r;
  });
  return hit;
}

// ============================================================
// 純函式：對帳單（4.2）、狀態擋點（3.4）、期限
// ============================================================

/**
 * 對帳單規劃（純函式）。fees、stmts＝已解碼的列；month＝'YYYY-MM'；siteKeyOf(site)＝歸戶鍵；onlySite＝只做這一家（歸戶鍵，空＝全部）。
 * 1. 可列入＝state signed、stmt_id 空、沒被清、fee_on ≤ 該月最後一天（較早月份漏掉的也收）。
 * 2. 依店分組。3. 同店同月（對帳單存下來的 site_key 也要用 siteKeyOf 重新歸戶後再比：新店專案後來對應到門市，舊單的 P: 鍵與新費用的 U: 鍵是同一家店）未作廢的：有草稿 → refresh（補進去）；有已確認／已付 → skipped（locked，等下個月）；都沒有 → create，
 *    rev＝1＋同店同月所有版本（含作廢）最大的 rev，replaces＝同店同月最新一張作廢的。
 * 4. 同店同月有 2 張以上草稿（新店專案對應到門市前後各開過一張、兩個專案對應到同一家門市）且沒有已確認／已付的 → 留最早建立的（建立時間、編號）當主單，
 *    refresh 項多一個 mergeIds（其餘草稿，呼叫端把它們的費用併進主單後作廢）；這時就算沒有新費用也會出現（addIds 可為空）。有已確認／已付的 → 草稿不動。
 * 回 {create:[{siteKey, feeIds, rev, replaces}], refresh:[{stmtId, siteKey, addIds[, mergeIds]}], skipped:[{siteKey, reason, feeIds}]}（店依歸戶鍵排序；費用依日期、編號排序）。
 */
function engStmtPlan_(fees, stmts, month, siteKeyOf, onlySite) {
  var out = { create: [], refresh: [], skipped: [] }, end = engMonthEnd_(month);
  if (!end) return out;
  var groups = {};
  (fees || []).forEach(function (f) {
    if (!f || f.state !== 'signed' || engStr_(f.stmt_id) !== '' || engStr_(f.purged) !== '') return;
    if (!engIsDate_(f.fee_on) || !(f.fee_on <= end)) return;
    var k = siteKeyOf(f.site);
    if (onlySite && k !== onlySite) return;
    (groups[k] = groups[k] || []).push(f);
  });
  // 同店同月的對帳單（用歸戶鍵重新歸戶後分組）；同店同月有 2 張以上草稿（又沒有已確認／已付的）時，即使這次沒有新費用也要併
  var stmtsOf = {};
  (stmts || []).forEach(function (s) {
    if (!s || engStr_(s.purged) !== '' || s.month !== month) return;
    var k = siteKeyOf(engStr_(s.site_key));
    if (onlySite && k !== onlySite) return;
    (stmtsOf[k] = stmtsOf[k] || []).push(s);
  });
  var keys = {};
  Object.keys(groups).forEach(function (k) { keys[k] = true; });
  Object.keys(stmtsOf).forEach(function (k) { if (stmtsOf[k].filter(function (s) { return s.state === 'draft'; }).length > 1) keys[k] = true; });
  Object.keys(keys).sort().forEach(function (k) {
    var ids = (groups[k] || []).slice().sort(function (a, b) { return a.fee_on < b.fee_on ? -1 : a.fee_on > b.fee_on ? 1 : (a.id < b.id ? -1 : a.id > b.id ? 1 : 0); }).map(function (f) { return f.id; });
    var same = stmtsOf[k] || [];
    var locked = null, drafts = [], maxRev = 0, lastVoid = null;
    same.forEach(function (s) {
      var rv = Number(s.rev) || 0;
      if (rv > maxRev) maxRev = rv;
      if (s.state === 'confirmed' || s.state === 'paid') locked = s;
      else if (s.state === 'draft') drafts.push(s);
      else if (s.state === 'void' && (!lastVoid || rv > (Number(lastVoid.rev) || 0))) lastVoid = s;
    });
    if (locked) { if (ids.length) out.skipped.push({ siteKey: k, reason: 'locked', feeIds: ids }); }   // 有已確認／已付的：草稿不併（照現況）
    else if (drafts.length) {
      // 多張草稿：留最早建立的當主單（建立時間、編號），其餘併進主單後作廢
      drafts.sort(function (a, b) { var ca = engStr_(a.created_at), cb = engStr_(b.created_at); return ca < cb ? -1 : ca > cb ? 1 : (a.id < b.id ? -1 : a.id > b.id ? 1 : 0); });
      var item = { stmtId: drafts[0].id, siteKey: k, addIds: ids };
      if (drafts.length > 1) item.mergeIds = drafts.slice(1).map(function (s) { return s.id; });
      out.refresh.push(item);
    }
    else if (ids.length) out.create.push({ siteKey: k, feeIds: ids, rev: maxRev + 1, replaces: lastVoid ? lastVoid.id : '' });
  });
  return out;
}

/** 對帳單某個月份的確認期限＝下個月 5 日。例：'2027-01' → '2027-02-05' */
function engStmtDeadline_(month) {
  var end = engMonthEnd_(month);
  return end ? engAddDays_(end, ENG_FEE_STMT_CONFIRM_BY_DAY) : '';
}
/** 付款期限＝確認日＋天數。例：2027-02-03＋15 → 2027-02-18 */
function engStmtDueOn_(confirmedOn, days) { return engIsDate_(confirmedOn) ? engAddDays_(confirmedOn, days) : ''; }
/** 逾期天數：今天晚於付款期限幾天（到期當天＝0；沒有期限＝0） */
function engStmtOverdueDays_(dueOn, today) {
  var d = engDays_(dueOn, today);
  return d !== null && d > 0 ? d : 0;
}

/**
 * 對帳單狀態擋點（純函式；3.4）。action：confirm／void／pay／unpay。回 null＝可以；否則錯誤。
 * paid 不能直接作廢（M6：先撤回付款）。
 */
function engStmtGate_(action, s) {
  var st = s ? s.state : '';
  if (st === 'void') return engFail_('bad_state', '這張對帳單已作廢');
  if (action === 'confirm') return st === 'draft' ? null : engFail_('bad_state', '這張對帳單已經確認過了');
  if (action === 'void') return st === 'paid' ? engFail_('bad_state', '已登錄付款，要先撤回付款') : (st === 'draft' || st === 'confirmed') ? null : engFail_('bad_state', '這張對帳單不能作廢');
  if (action === 'pay') return st === 'confirmed' ? null : st === 'paid' ? engFail_('bad_state', '已經登錄過付款了') : engFail_('bad_state', '對帳單要先確認，才能登錄付款');
  if (action === 'unpay') return st === 'paid' ? null : engFail_('bad_state', '這張對帳單還沒登錄付款');
  return engFail_('bad_request', '不認得的動作');
}

/** 'YYYY-MM' → 「1 月」；跟今天不同年、又不是上個月時加年份（「2025 年 12 月」） */
function engFeeMonthLabel_(month, today) {
  if (!engMonthOk_(month)) return month;
  var m = +month.slice(5, 7) + ' 月';
  if (month.slice(0, 4) === String(today).slice(0, 4) || month === engPrevMonth_(today)) return m;
  return month.slice(0, 4) + ' 年 ' + m;
}
/** ISO 時間 → 台北日期 'YYYY-MM-DD'（台灣沒有日光節約，固定 +8 小時）；不是時間回 '' */
function engFeeTaipeiDate_(iso) {
  var ms = Date.parse(String(iso || ''));
  return isFinite(ms) ? new Date(ms + 8 * 3600000).toISOString().slice(0, 10) : '';
}

/**
 * 首頁提醒的判斷（4.6；純函式）。in＝{drafts:[{month}], unpaid:[{id, store, month, dueOn}], waitFees:[{id, store, title, createdOn, feeOn}]}。
 * - 月份 M 的草稿：今天 ≤ M 的下個月 5 日 → 一則 warn（when today）；超過 → 一則 error（when overdue）。
 * - 已確認未付且逾期 → 每張一則 warn。等簽回的費用 → 每筆 warn，第幾天＝max(1, 建立日到今天)。
 * - 已簽回但還沒列入任何有效對帳單的費用（in.unlisted:[{month}]，費用月份早於本月）→ 合成一則 info「有 N 筆已簽回的費用還沒列入對帳單」，點了到對帳單清單（最早那個月）。
 * badge＝error＋warn 的則數（info 不算）。回 {badge, items:[{level, when, text, sub, view, params}]}（error 在前，info 最後）。
 */
function engFeeAlertItems_(input, today) {
  input = input || {};
  var list = [], byMonth = {};
  (input.drafts || []).forEach(function (d) { byMonth[d.month] = (byMonth[d.month] || 0) + 1; });
  Object.keys(byMonth).sort().forEach(function (m) {
    var n = byMonth[m], dl = engStmtDeadline_(m), label = engFeeMonthLabel_(m, today);
    var late = dl && today > dl;
    list.push({ level: late ? 'error' : 'warn', when: late ? 'overdue' : 'today',
      text: late ? '已過 ' + engMD_(dl) + '，' + label + '對帳單還有 ' + n + ' 張沒確認' : label + '對帳單還有 ' + n + ' 張沒確認（請在 ' + engMD_(dl) + ' 前）',
      sub: '對帳單草稿・確認後才能列印給加盟主', view: 'stmts', params: { month: m } });
  });
  (input.unpaid || []).forEach(function (s) {
    var d = engStmtOverdueDays_(s.dueOn, today);
    if (d <= 0) return;
    list.push({ level: 'warn', when: 'overdue', text: s.store + ' ' + engFeeMonthLabel_(s.month, today) + '對帳單逾期未付（' + d + ' 天）', sub: '付款期限 ' + engMD_(s.dueOn), view: 'stmts', params: { id: s.id } });
  });
  (input.waitFees || []).forEach(function (f) {
    var n = Math.max(1, engDays_(f.createdOn, today) || 0);
    list.push({ level: 'warn', when: 'today', text: f.store + '：' + f.title + ' 等加盟主簽回（第 ' + n + ' 天）', sub: '費用日期 ' + engMD_(f.feeOn) + '・簽回後才能列入對帳單', view: 'fees', params: { id: f.id } });
  });
  var un = input.unlisted || [];
  if (un.length) {
    var first = un.map(function (u) { return u.month; }).sort()[0];
    list.push({ level: 'info', when: 'week', text: '有 ' + un.length + ' 筆已簽回的費用還沒列入對帳單', sub: '到對帳單清單按「產生」才會列入・最早是 ' + first.slice(0, 4) + ' 年 ' + (+first.slice(5, 7)) + ' 月的', view: 'stmts', params: { month: first } });
  }
  var rank = { error: 0, warn: 1, info: 2 };
  var items = list.map(function (it, i) { return { it: it, i: i }; })
    .sort(function (a, b) { return (rank[a.it.level] - rank[b.it.level]) || (a.i - b.i); })
    .map(function (x) { return x.it; });
  return { badge: items.filter(function (it) { return it.level !== 'info'; }).length, items: items };
}

/** 首頁提醒掛鉤（EngExt.gs engExtAlerts 呼叫；c.feat、c.st 已設）。只看沒被清的資料 */
function engFeeAlerts_(c, st) {
  var drafts = [], unpaid = [], waitFees = [], unlisted = [], thisMonth = String(c.today).slice(0, 7), prev = engPrevMonth_(c.today);
  var locked = {}, keyOfSite = {};   // 已確認／已付款的單：歸戶鍵|月份 → 該店該月的新費用要等下個月才會列入（系統會自動處理，不算漏）
  var siteKey = function (site) { return Object.prototype.hasOwnProperty.call(keyOfSite, site) ? keyOfSite[site] : (keyOfSite[site] = engExtSiteKey_(st, site)); };
  st.vis('eng_stmts').forEach(function (s) {
    if (s.state === 'draft') drafts.push({ month: s.month });
    else if (s.state === 'confirmed') unpaid.push({ id: s.id, store: s.site_name, month: s.month, dueOn: s.due_on });
    if (s.state === 'confirmed' || s.state === 'paid') locked[siteKey(engStr_(s.site_key)) + '|' + s.month] = true;
  });
  st.vis('eng_fees').forEach(function (f) {
    if (f.state === 'draft') waitFees.push({ id: f.id, store: engExtSiteName_(c, st, f.site), title: f.title, createdOn: engFeeTaipeiDate_(f.created_at), feeOn: f.fee_on });
    // 已簽回、還沒列入任何對帳單、費用月份早於本月（上個月那份還沒跑過 fee_gen 時不算：排程或按鈕還沒做就不算漏）
    else if (f.state === 'signed' && engStr_(f.stmt_id) === '' && engIsDate_(f.fee_on)) {
      var fm = String(f.fee_on).slice(0, 7);
      // 該店該月已有確認／已付款的單、而下個月的對帳單還沒產生過 → 這筆要等下個月才會自動列入，不算「漏掉」，不進這則提醒
      var waitNext = locked[siteKey(f.site) + '|' + fm] && !engSetting_(st, 'fee_gen:' + engAddMonths_(fm + '-01', 1).slice(0, 7));
      if (fm < thisMonth && (fm !== prev || engSetting_(st, 'fee_gen:' + fm)) && !waitNext) unlisted.push({ month: fm });
    }
  });
  return engFeeAlertItems_({ drafts: drafts, unpaid: unpaid, waitFees: waitFees, unlisted: unlisted }, c.today);
}

// ============================================================
// 共用小工具：錯誤、ver 閘門、檔案、查表
// ============================================================

function engFeeBad_(msg, field) { return engFail_('bad_request', msg, field ? { field: field } : null); }
function engFeeHas_(p, k) { return Object.prototype.hasOwnProperty.call(p, k) && p[k] !== undefined && p[k] !== null; }

/** ver 閘門：null＝通過；{replay:true}＝同一次請求重送；否則 conflict（附 current＝最新的整包） */
function engFeeVerGate_(c, row, p, currentFn) {
  var chk = engVerCheck_(row, p.ver, engStr_(p.req_id), c.actor);
  if (chk && chk.ok) return chk.replay ? { replay: true } : null;
  return engFail_('conflict', '剛被別人改過，已更新成最新的', { current: currentFn() });
}

function engFeeReasonIn_(p) {
  var reason = engStr_(p && p.reason);
  if (!reason) return engFail_('reason_required', '要寫原因', { field: 'reason' });
  if (engTextLen_(reason) > ENG_REASON_MAX) return engFeeBad_('原因最多 ' + ENG_REASON_MAX + ' 字', 'reason');
  return { ok: true, reason: reason };
}

/** 檔號清單先驗（唯讀）：keep＝已經綁在這筆的檔（不再驗）；其他要本人上傳、未綁、種類 photo／doc。回 {ok, ids（全部，去重）, items（要新綁的）} */
function engFeeFilesCheck_(c, ids, keep, field) {
  if (ids === undefined || ids === null) ids = [];
  if (!Array.isArray(ids)) return engFeeBad_('檔案格式錯誤', field);
  var u = [], seen = {}, fresh = [], kept = {};
  (keep || []).forEach(function (x) { kept[x] = true; });
  ids.forEach(function (x) { x = engStr_(x); if (x && !seen[x]) { seen[x] = true; u.push(x); if (!kept[x]) fresh.push(x); } });
  if (u.length > ENG_FEE_FILES_MAX) return engFeeBad_('最多 ' + ENG_FEE_FILES_MAX + ' 個檔案', field);
  var out = { ok: true, ids: u, items: [] };
  if (!fresh.length) return out;
  var chk = engFilesCheck_(fresh, c.actor, ['photo', 'doc']);
  if (!chk || !chk.ok) return engFail_('file_invalid', (chk && chk.message) || '檔案不合法', { field: field });
  out.items = chk.items;
  return out;
}
/** 綁檔（寫入）：沒有要新綁的就略過；失敗整批不寫（EngFiles 保證），回錯誤 */
function engFeeBind_(st, chk, boundType, boundId) {
  if (!chk.items.length) return null;
  var b = engFilesBind_(chk.items, boundType, boundId, '', '');
  st.invalidate('eng_files');
  if (!b || b.ok === false) return engFail_(b && ENG_FILE_ERRORS[b.error] ? b.error : 'file_invalid', (b && b.message) || '檔案綁定失敗');
  return null;
}

/** 查表小工具（一次請求內檔案索引、店名、單價表、對帳單只算一次） */
function engFeeLookups_(c, st) {
  var L = { c: c, st: st, files: null, siteNames: {}, prices: null, stmts: null, feesById: null };
  L.file = function (id) {
    if (!L.files) { L.files = {}; engFilesRows_().forEach(function (f) { L.files[f.id] = f; }); }
    return L.files[id] || null;
  };
  L.filesOut = function (ids) {
    return (Array.isArray(ids) ? ids : []).map(function (id) {
      var f = L.file(id), kind = f ? f.kind : '', ext = f ? engStr_(f.ext).toLowerCase() : '';
      return { id: id, kind: kind, type: kind === 'doc' ? (ext === 'pdf' ? 'pdf' : 'doc') : kind, bytes: f ? f.bytes : 0 };
    });
  };
  L.siteName = function (site) { return Object.prototype.hasOwnProperty.call(L.siteNames, site) ? L.siteNames[site] : (L.siteNames[site] = engExtSiteName_(c, st, site)); };
  L.priceRows = function () { return L.prices || (L.prices = st.vis('eng_prices')); };
  L.stmt = function (id) {
    if (!id) return null;
    if (!L.stmts) { L.stmts = {}; st.vis('eng_stmts').forEach(function (s) { L.stmts[s.id] = s; }); }
    return L.stmts[id] || null;
  };
  L.fee = function (id) {
    if (!L.feesById) { L.feesById = {}; st.vis('eng_fees').forEach(function (f) { L.feesById[f.id] = f; }); }
    return L.feesById[id] || null;
  };
  /** 單價表查詢（engFeeCalc_ 用）：品項存在且至少一個版本沒作廢 → {name, unit, tablePrice（d 當天）}；否則 null */
  L.itemLookup = function (d) {
    return function (itemId) {
      var rows = L.priceRows().filter(function (r) { return r.item_id === itemId; });
      if (!rows.some(function (r) { return r.state === 'active'; })) return null;
      var head = engPriceHead_(rows);
      return { name: head.name, unit: head.unit, tablePrice: engPriceAt_(rows, itemId, d) };
    };
  };
  return L;
}

// ============================================================
// 單價表：輸出組裝
// ============================================================

/** 品項的「最新版本」＝最後建立的那一列（試算表上最後一列）；品項的 ver 看它 */
function engPriceHead_(rows) {
  var head = null;
  (rows || []).forEach(function (r) { if (!head || (r._row || 0) > (head._row || 0)) head = r; });
  return head;
}
function engPriceVersionsOf_(st, itemId) { return st.vis('eng_prices').filter(function (r) { return r.item_id === itemId; }); }

/** 一個品項（engPriceList 的一項）。rows＝這個品項的所有版本列（沒被清）；at＝看哪一天的單價；recent＝最近成交價（已排序） */
function engPriceItemObj_(c, rows, at, includeVoid, recent) {
  var head = engPriceHead_(rows), itemId = head.item_id;
  var cur = engPriceRowAt_(rows, itemId, at), nx = engPriceNextRow_(rows, itemId, at);
  var hist = rows.filter(function (r) { return includeVoid || r.state === 'active'; }).slice()
    .sort(function (a, b) { return a.eff_from < b.eff_from ? 1 : a.eff_from > b.eff_from ? -1 : ((b._row || 0) - (a._row || 0)); })
    .map(function (r) { return { id: r.id, price: r.price, effFrom: r.eff_from, note: r.note, by: c.nameOf(r.created_by), at: r.created_at, state: r.state, voidReason: r.void_reason, ver: r.ver }; });
  return {
    itemId: itemId, cat: head.cat, name: head.name, unit: head.unit,
    price: cur ? cur.price : null, effFrom: cur ? cur.eff_from : '', priceId: cur ? cur.id : '',
    next: nx ? { id: nx.id, price: nx.price, effFrom: nx.eff_from } : null,
    active: rows.some(function (r) { return r.state === 'active'; }),
    history: hist, recent: recent || [], ver: head.ver
  };
}
/** 每個品項最近 3 次實際成交價（已簽回、已列入對帳單的費用中同 item_id 的列）：{itemId: [{feeOn, price, feeId}]} */
function engPriceRecent_(st) {
  var all = {};
  st.vis('eng_fees').forEach(function (f) {
    if (f.state !== 'signed' && f.state !== 'billed') return;
    (Array.isArray(f.lines) ? f.lines : []).forEach(function (l) {
      if (!l || !l.item_id) return;
      (all[l.item_id] = all[l.item_id] || []).push({ feeOn: f.fee_on, price: l.price, feeId: f.id });
    });
  });
  Object.keys(all).forEach(function (k) {
    all[k] = all[k].sort(function (a, b) { return a.feeOn < b.feeOn ? 1 : a.feeOn > b.feeOn ? -1 : (a.feeId < b.feeId ? 1 : -1); }).slice(0, 3);
  });
  return all;
}
/** 寫入成功回的整包：{id（寫的那一列）, ver（那一列的 ver）, item（品項今天的樣子）} */
function engPriceOkWrite_(c, st, row, extra) {
  var rows = engPriceVersionsOf_(st, row.item_id);
  var data = { id: row.id, ver: row.ver, item: engPriceItemObj_(c, rows, c.today, true, engPriceRecent_(st)[row.item_id] || []) };
  if (extra) Object.keys(extra).forEach(function (k) { data[k] = extra[k]; });
  return { ok: true, data: data };
}

// ============================================================
// 讀取：engPriceList
// ============================================================

function handleEngPriceList_(token, p) {
  var c = engExtEnter_(token, 'fee');
  if (!c.ok) return c;
  p = p || {};
  var st = c.st, at = engStr_(p.at) || c.today, q = engStr_(p.q).toLowerCase(), cat = engStr_(p.cat), includeVoid = p.include_void === true;
  if (!engDateOk_(at)) return engFail_('bad_date', '日期格式錯誤', { field: 'at' });
  var groups = {}, cats = {};
  st.vis('eng_prices').forEach(function (r) { (groups[r.item_id] = groups[r.item_id] || []).push(r); });
  var recent = engPriceRecent_(st), items = [];
  Object.keys(groups).forEach(function (k) {
    var it = engPriceItemObj_(c, groups[k], at, includeVoid, recent[k] || []);
    if (!it.active && !includeVoid) return;
    if (it.active && it.cat) cats[it.cat] = true;
    if (cat && it.cat !== cat) return;
    if (q && String(it.name).toLowerCase().indexOf(q) === -1 && String(it.cat).toLowerCase().indexOf(q) === -1) return;
    items.push(it);
  });
  items.sort(function (a, b) { return (a.active === b.active ? 0 : a.active ? -1 : 1) || (a.cat < b.cat ? -1 : a.cat > b.cat ? 1 : 0) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) || (a.itemId < b.itemId ? -1 : 1); });
  return { ok: true, data: { at: at, items: items, cats: Object.keys(cats).sort() } };
}

// ============================================================
// 寫入：engPriceSave（新品項，或改名）、engPriceSet（調價＝加一個版本）、engPriceVoid（作廢一個版本）
// ============================================================

function engPriceTextIn_(p) {
  var name = engStr_(p.name), unit = engStr_(p.unit), cat = engStr_(p.cat);
  if (!name || engTextLen_(name) > ENG_FEE_LINE_NAME_MAX) return engFeeBad_('品項名稱要 1～' + ENG_FEE_LINE_NAME_MAX + ' 字', 'name');
  if (!unit || engTextLen_(unit) > ENG_FEE_UNIT_MAX) return engFeeBad_('單位要 1～' + ENG_FEE_UNIT_MAX + ' 字', 'unit');
  if (engTextLen_(cat) > ENG_FEE_CAT_MAX) return engFeeBad_('分類最多 ' + ENG_FEE_CAT_MAX + ' 字', 'cat');
  return { ok: true, name: name, unit: unit, cat: cat };
}
function engPriceNumIn_(p) {
  if (!engFeePriceOk_(p.price)) return engFail_('amount_invalid', '單價要填 0～9,999,999 的整數元（不能有小數、逗號或文字）', { field: 'price' });
  var eff = engStr_(p.eff_from);
  if (!engDateOk_(eff)) return engFail_('bad_date', '生效日格式錯誤', { field: 'eff_from' });
  var note = engStr_(p.note);
  if (engTextLen_(note) > ENG_FEE_PRICE_NOTE_MAX) return engFeeBad_('調價原因最多 ' + ENG_FEE_PRICE_NOTE_MAX + ' 字', 'note');
  return { ok: true, price: p.price, eff_from: eff, note: note };
}

function handleEngPriceSave_(token, p) {
  var c = engExtEnter_(token, 'fee');
  if (!c.ok) return c;
  p = p || {};
  var id = engStr_(p.id), itemId = engStr_(p.item_id) || id;
  if (!engIdOk_('EI', id)) return engFeeBad_('品項編號格式錯誤', 'id');
  if (!engIdOk_('EI', itemId)) return engFeeBad_('品項編號格式錯誤', 'item_id');
  var t = engPriceTextIn_(p);
  if (!t.ok) return t;
  var hasVer = engFeeHas_(p, 'ver') && p.ver !== '';
  return engWithLock_(function () {
    var st = engStore_();
    var rows = engPriceVersionsOf_(st, itemId);
    if (!rows.length) {
      // ---- 新品項（item_id＝本次 id）----
      if (itemId !== id) return engFail_('not_found', ENG_PRICE_MSG_NOT_FOUND, { field: 'item_id' });
      var ex = st.findAny('eng_prices', id);
      if (ex) return engFail_('conflict', '這個編號已被使用，請重新整理後再送一次');
      if (hasVer) return engFail_('not_found', ENG_PRICE_MSG_NOT_FOUND, { field: 'item_id' });
      var n = engPriceNumIn_(p);
      if (!n.ok) return n;
      var row = { id: id, item_id: id, cat: t.cat, name: t.name, unit: t.unit, price: n.price, eff_from: n.eff_from, note: n.note, void_reason: '' };
      engExtStamp_(c, st, row, 'active', 'fee');
      st.add('eng_prices', row);
      engLog_(st, c, 'engPriceSave', '', id, '新增品項 ' + t.name + '：' + n.eff_from + ' 起 ' + engMoney_(n.price) + ' 元／' + t.unit);
      return engPriceOkWrite_(c, st, row);
    }
    // ---- 既有品項：改名（名稱、單位、分類每個版本一起改；單價、生效日不在這裡改，用 engPriceSet）----
    var head = engPriceHead_(rows);
    if (!hasVer) {
      var anchor = null;
      rows.forEach(function (r) { if (r.id === id) anchor = r; });
      if (anchor && id === itemId && anchor.created_by === c.actor) return engPriceOkWrite_(c, st, anchor, { dup: true });   // 新增品項的重送
      return engFail_('conflict', '這個編號已被使用，請重新整理後再送一次');
    }
    var g = engFeeVerGate_(c, head, p, function () { return engPriceOkWrite_(c, st, head).data; });
    if (g) return g.replay ? engPriceOkWrite_(c, st, head, { dup: true }) : g;
    var before = head.name + '／' + head.unit + (head.cat ? '／' + head.cat : '');
    rows.forEach(function (r) {
      r.name = t.name; r.unit = t.unit; r.cat = t.cat;
      engStampUpd_(c, r, p.req_id);
      st.save('eng_prices', r);
    });
    engLog_(st, c, 'engPriceSave', '', itemId, '改品項：' + before + ' → ' + t.name + '／' + t.unit + (t.cat ? '／' + t.cat : ''));
    return engPriceOkWrite_(c, st, head);
  });
}

function handleEngPriceSet_(token, p) {
  var c = engExtEnter_(token, 'fee');
  if (!c.ok) return c;
  p = p || {};
  var id = engStr_(p.id), itemId = engStr_(p.item_id);
  if (!engIdOk_('EI', id)) return engFeeBad_('價格版本編號格式錯誤', 'id');
  if (!engIdOk_('EI', itemId)) return engFeeBad_('品項編號格式錯誤', 'item_id');
  var n = engPriceNumIn_(p);
  if (!n.ok) return n;
  return engWithLock_(function () {
    var st = engStore_();
    var ex = st.findAny('eng_prices', id);
    if (ex) {
      if (ex.purged === '' && ex.item_id === itemId && ex.created_by === c.actor) return engPriceOkWrite_(c, st, ex, { dup: true });
      return engFail_('conflict', '這個編號已被使用，請重新整理後再送一次');
    }
    var rows = engPriceVersionsOf_(st, itemId);
    if (!rows.length) return engFail_('not_found', ENG_PRICE_MSG_NOT_FOUND, { field: 'item_id' });
    if (rows.some(function (r) { return r.state === 'active' && r.eff_from === n.eff_from; })) return engFail_('price_dup_date', '這個品項 ' + engMD_(n.eff_from) + ' 已經有一個價格了，要改請先作廢那一個', { field: 'eff_from' });
    var head = engPriceHead_(rows), was = engPriceAt_(rows, itemId, n.eff_from);
    var row = { id: id, item_id: itemId, cat: head.cat, name: head.name, unit: head.unit, price: n.price, eff_from: n.eff_from, note: n.note, void_reason: '' };
    engExtStamp_(c, st, row, 'active', 'fee');
    st.add('eng_prices', row);
    engLog_(st, c, 'engPriceSet', '', itemId, '調價 ' + head.name + '：' + n.eff_from + ' 起 ' + (was === null ? '（原本沒有）' : engMoney_(was)) + ' → ' + engMoney_(n.price) + (n.note ? '（' + n.note + '）' : ''));
    return engPriceOkWrite_(c, st, row);
  });
}

function handleEngPriceVoid_(token, p) {
  var c = engExtEnter_(token, 'fee');
  if (!c.ok) return c;
  p = p || {};
  var id = engStr_(p.id);
  return engWithLock_(function () {
    var st = engStore_();
    var r = id ? st.find('eng_prices', id) : null;
    if (!r) return engFail_('not_found', ENG_PRICE_MSG_NOT_FOUND);
    var g = engFeeVerGate_(c, r, p, function () { return engPriceOkWrite_(c, st, r).data; });
    if (g) return g.replay ? engPriceOkWrite_(c, st, r, { dup: true }) : g;
    if (r.state !== 'active') return engFail_('bad_state', '這個價格已經作廢了');
    var rs = engFeeReasonIn_(p);
    if (!rs.ok) return rs;
    r.state = 'void'; r.void_reason = rs.reason;
    engStampUpd_(c, r, p.req_id);
    st.save('eng_prices', r);
    engLog_(st, c, 'engPriceVoid', '', r.id, '作廢價格 ' + r.name + '：' + r.eff_from + ' 起 ' + engMoney_(r.price) + '（' + rs.reason + '）');
    return engPriceOkWrite_(c, st, r);
  });
}

// ============================================================
// 費用：輸出組裝
// ============================================================

function engFeeStmtBrief_(s) { return s ? { id: s.id, month: s.month, rev: s.rev, state: s.state, stateName: ENG_STMT_NAMES[s.state] || s.state } : null; }

function engFeeRow_(L, f) {
  return {
    id: f.id, site: f.site, siteKey: engExtSiteKey_(L.st, f.site), store: L.siteName(f.site), title: f.title, feeOn: f.fee_on, total: f.total,
    state: f.state, stateName: ENG_FEE_NAMES[f.state] || f.state, signedOn: f.signed_on,
    stmt: engFeeStmtBrief_(L.stmt(f.stmt_id)), repairId: f.repair_id, ver: f.ver
  };
}
function engFeeLinesOut_(lines) {
  return (Array.isArray(lines) ? lines : []).map(function (l) {
    var tp = typeof l.table_price === 'number' ? l.table_price : null;
    return { itemId: l.item_id || '', name: l.name, unit: l.unit, qty: l.qty, price: l.price, amount: l.amount, tablePrice: tp, diff: tp !== null && tp !== l.price };
  });
}
function engFeeObj_(L, f) {
  var o = engFeeRow_(L, f);
  o.stmtId = f.stmt_id; o.note = f.note; o.voidReason = f.void_reason;
  o.lines = engFeeLinesOut_(f.lines);
  o.quoteFiles = L.filesOut(f.quote_files); o.signedFiles = L.filesOut(f.signed_files);
  o.createdBy = L.c.nameOf(f.created_by); o.createdAt = f.created_at;
  return o;
}
/** engFeeGet 的整包 data（寫入成功與 conflict 的 current 也用它） */
function engFeeBundle_(c, st, f) {
  var L = engFeeLookups_(c, st), rep = null;
  if (f.repair_id && stfSheet_('eng_repairs')) {
    var r = st.find('eng_repairs', f.repair_id);
    if (r) rep = { id: r.id, title: r.title, state: r.state, stateName: typeof ENG_REPAIR_NAMES === 'object' && ENG_REPAIR_NAMES[r.state] ? ENG_REPAIR_NAMES[r.state] : r.state };
  }
  return { id: f.id, ver: f.ver, fee: engFeeObj_(L, f), repair: rep, stmt: engFeeStmtBrief_(L.stmt(f.stmt_id)) };
}
function engFeeOkWrite_(c, st, f, extra) {
  var data = engFeeBundle_(c, st, f);
  if (extra) Object.keys(extra).forEach(function (k) { data[k] = extra[k]; });
  return { ok: true, data: data };
}
function engFeeFind_(st, id) { return typeof id === 'string' && id ? st.find('eng_fees', id) : null; }

// ============================================================
// 讀取：engFeeList、engFeeGet
// ============================================================

function handleEngFeeList_(token, p) {
  var c = engExtEnter_(token, 'fee');
  if (!c.ok) return c;
  p = p || {};
  var st = c.st, filter = engStr_(p.filter) || 'all', month = engStr_(p.month);
  if (['draft', 'signed', 'billed', 'void', 'all'].indexOf(filter) === -1) return engFeeBad_('篩選條件錯誤', 'filter');
  if (month && !engMonthOk_(month)) return engFeeBad_('月份格式錯誤', 'month');
  var siteKey = engStr_(p.site) ? engExtSiteKey_(st, engStr_(p.site)) : '';
  var L = engFeeLookups_(c, st), counts = { draft: 0, signed: 0, billed: 0 }, picked = [];
  st.vis('eng_fees').forEach(function (f) {
    if (counts[f.state] !== undefined) counts[f.state]++;
    if (filter === 'all' ? f.state === 'void' : f.state !== filter) return;
    if (siteKey && engExtSiteKey_(st, f.site) !== siteKey) return;
    if (month && String(f.fee_on).slice(0, 7) !== month) return;
    picked.push(f);
  });
  picked.sort(function (a, b) { return a.fee_on < b.fee_on ? 1 : a.fee_on > b.fee_on ? -1 : (a.id < b.id ? 1 : -1); });
  return { ok: true, data: { counts: counts, rows: picked.slice(0, ENG_FEE_LIST_LIMIT).map(function (f) { return engFeeRow_(L, f); }) } };
}

function handleEngFeeGet_(token, p) {
  var c = engExtEnter_(token, 'fee');
  if (!c.ok) return c;
  var f = engFeeFind_(c.st, engStr_(p && p.id));
  if (!f) return engFail_('not_found', ENG_FEE_MSG_NOT_FOUND);
  return { ok: true, data: engFeeBundle_(c, c.st, f) };
}

// ============================================================
// 寫入：engFeeSave（新增或改；只限等簽回）
// ============================================================

function handleEngFeeSave_(token, p) {
  var c = engExtEnter_(token, 'fee');
  if (!c.ok) return c;
  p = p || {};
  var id = engStr_(p.id);
  if (!engIdOk_('EF', id)) return engFeeBad_('費用編號格式錯誤', 'id');
  var title = engStr_(p.title), feeOn = engStr_(p.fee_on), note = engStr_(p.note), repairId = engStr_(p.repair_id);
  if (!title || engTextLen_(title) > ENG_FEE_TITLE_MAX) return engFeeBad_('標題要 1～' + ENG_FEE_TITLE_MAX + ' 字', 'title');
  if (!engDateOk_(feeOn)) return engFail_('bad_date', '費用日期格式錯誤', { field: 'fee_on' });
  if (feeOn > engAddDays_(c.today, ENG_FEE_FUTURE_DAYS)) return engFail_('bad_date', '費用日期最晚只能填今天起 ' + ENG_FEE_FUTURE_DAYS + ' 天內', { field: 'fee_on' });
  if (engTextLen_(note) > ENG_FEE_NOTE_MAX) return engFeeBad_('備註最多 ' + ENG_FEE_NOTE_MAX + ' 字', 'note');
  if (repairId !== '' && !engIdOk_('ER', repairId)) return engFeeBad_('報修單編號格式錯誤', 'repair_id');
  if (!Array.isArray(p.lines)) return engFeeBad_('至少要有一列明細', 'lines');
  var hasVer = engFeeHas_(p, 'ver') && p.ver !== '';
  return engWithLock_(function () {
    var st = engStore_();
    var ex = st.findAny('eng_fees', id), f = null;
    if (ex && ex.purged !== '') return engFail_('conflict', '這個編號已被使用，請重新整理後再送一次');
    if (ex && !hasVer) {
      if (ex.created_by === c.actor) return engFeeOkWrite_(c, st, ex, { dup: true });   // 新增的重送（斷線重按）
      var rp = engVerCheck_(ex, undefined, engStr_(p.req_id), c.actor);
      if (rp && rp.replay) return engFeeOkWrite_(c, st, ex, { dup: true });
      return engFail_('conflict', '這個編號已被使用，請重新整理後再送一次');
    }
    if (!ex && hasVer) return engFail_('not_found', ENG_FEE_MSG_NOT_FOUND);
    if (ex) {
      var g = engFeeVerGate_(c, ex, p, function () { return engFeeBundle_(c, st, ex); });
      if (g) return g.replay ? engFeeOkWrite_(c, st, ex, { dup: true }) : g;
      if (ex.state !== 'draft') return engFail_('bad_state', ex.state === 'void' ? '這筆費用已作廢' : '已簽回，金額以簽回的報價單為準');
      f = ex;
    }
    var site = engExtSiteInfo_(c, st, p.site);
    if (!site) return engFeeBad_('請選一家店（或還沒對應門市的新店專案）', 'site');
    if (repairId !== '') {
      var rep = stfSheet_('eng_repairs') ? st.find('eng_repairs', repairId) : null;
      if (!rep || rep.state === 'void') return engFeeBad_('找不到這張報修單', 'repair_id');
      if (engExtSiteKey_(st, rep.site) !== site.key) return engFeeBad_('這張報修單不是這家店的', 'repair_id');
    }
    var L = engFeeLookups_(c, st);
    var calc = engFeeCalc_(p.lines, L.itemLookup(feeOn));
    if (!calc.ok) return calc;
    var chk = engFeeFilesCheck_(c, engFeeHas_(p, 'quote_files') ? p.quote_files : (f ? f.quote_files : []), f ? f.quote_files : [], 'quote_files');
    if (!chk.ok) return chk;
    // ---- 檢查都過了，開始寫 ----
    var be = engFeeBind_(st, chk, 'fee_quote', id);
    if (be) return be;
    if (f) {
      var was = f.total;
      f.site = site.site; f.title = title; f.fee_on = feeOn; f.repair_id = repairId; f.lines = calc.lines; f.total = calc.total; f.quote_files = chk.ids; f.note = note;
      engStampUpd_(c, f, p.req_id);
      st.save('eng_fees', f);
      engLog_(st, c, 'engFeeSave', '', id, '改費用（' + engMoney_(was) + ' → ' + engMoney_(calc.total) + ' 元，' + calc.lines.length + ' 列）');
      return engFeeOkWrite_(c, st, f);
    }
    var row = { id: id, site: site.site, title: title, fee_on: feeOn, repair_id: repairId, lines: calc.lines, total: calc.total, quote_files: chk.ids,
      signed_files: [], signed_on: '', stmt_id: '', note: note, void_reason: '' };
    engExtStamp_(c, st, row, 'draft', 'fee');
    st.add('eng_fees', row);
    engLog_(st, c, 'engFeeSave', '', id, '新增費用 ' + engMoney_(calc.total) + ' 元（' + calc.lines.length + ' 列）');
    return engFeeOkWrite_(c, st, row);
  });
}

// ============================================================
// 寫入：engFeeSign（上傳加盟主簽回的報價單 → 已簽回）
// ============================================================

function handleEngFeeSign_(token, p) {
  var c = engExtEnter_(token, 'fee');
  if (!c.ok) return c;
  p = p || {};
  var signedOn = engStr_(p.signed_on);
  if (!engDateOk_(signedOn)) return engFail_('bad_date', '簽回日期格式錯誤', { field: 'signed_on' });
  if (signedOn > c.today) return engFail_('bad_date', '簽回日期不能晚於今天', { field: 'signed_on' });
  if (p.files !== undefined && p.files !== null && !Array.isArray(p.files)) return engFeeBad_('檔案格式錯誤', 'files');
  if (!Array.isArray(p.files) || !p.files.some(function (x) { return engStr_(x) !== ''; })) return engFail_('need_signed_file', '請上傳加盟主簽回的報價單', { field: 'files' });
  return engWithLock_(function () {
    var st = engStore_();
    var f = engFeeFind_(st, engStr_(p.id));
    if (!f) return engFail_('not_found', ENG_FEE_MSG_NOT_FOUND);
    var g = engFeeVerGate_(c, f, p, function () { return engFeeBundle_(c, st, f); });
    if (g) return g.replay ? engFeeOkWrite_(c, st, f, { dup: true }) : g;
    if (f.state !== 'draft') return engFail_('bad_state', f.state === 'void' ? '這筆費用已作廢' : '這筆費用已經簽回了');
    // 專案作廢（或測試資料被清掉）後不能再簽回：簽回就會被「產生」收進店名是「（已作廢的專案）」的單。新增、改掛由 engFeeSave 的 engExtSiteInfo_ 擋
    if (/^P:/.test(engStr_(f.site)) && !engExtSiteInfo_(c, st, f.site)) return engFail_('project_void', '這筆費用的專案已作廢，不能簽回，要先把這筆費用作廢。還要收的話，改開在門市名下');
    var chk = engFeeFilesCheck_(c, p.files, [], 'files');
    if (!chk.ok) return chk;
    var be = engFeeBind_(st, chk, 'fee_signed', f.id);
    if (be) return be;
    f.signed_files = chk.ids; f.signed_on = signedOn; f.state = 'signed';
    engStampUpd_(c, f, p.req_id);
    st.save('eng_fees', f);
    engLog_(st, c, 'engFeeSign', '', f.id, '加盟主簽回（' + signedOn + '，金額 ' + engMoney_(f.total) + ' 元，' + chk.ids.length + ' 個檔）');
    return engFeeOkWrite_(c, st, f);
  });
}

// ============================================================
// 寫入：engFeeVoid（作廢；已簽回而在草稿對帳單裡 → 同一個鎖內從草稿拿掉、重算；草稿變空就自動作廢）
// ============================================================

/** 依 fee_ids 重算對帳單合計（只算還指著這張的費用） */
function engStmtSum_(st, s) {
  var t = 0;
  (Array.isArray(s.fee_ids) ? s.fee_ids : []).forEach(function (fid) { var f = st.find('eng_fees', fid); if (f) t += Number(f.total) || 0; });
  return t;
}

function handleEngFeeVoid_(token, p) {
  var c = engExtEnter_(token, 'fee');
  if (!c.ok) return c;
  p = p || {};
  return engWithLock_(function () {
    var st = engStore_();
    var f = engFeeFind_(st, engStr_(p.id));
    if (!f) return engFail_('not_found', ENG_FEE_MSG_NOT_FOUND);
    var g = engFeeVerGate_(c, f, p, function () { return engFeeBundle_(c, st, f); });
    if (g) return g.replay ? engFeeOkWrite_(c, st, f, { dup: true }) : g;
    if (f.state === 'billed') return engFail_('bad_state', '已列入確認過的對帳單，要先作廢那張對帳單');
    if (f.state !== 'draft' && f.state !== 'signed') return engFail_('bad_state', '這筆費用已作廢');
    var s = f.stmt_id ? st.find('eng_stmts', f.stmt_id) : null;
    if (f.stmt_id && s && s.state !== 'draft' && s.state !== 'void') return engFail_('bad_state', '已列入確認過的對帳單，要先作廢那張對帳單');
    var rs = engFeeReasonIn_(p);
    if (!rs.ok) return rs;
    // ---- 檢查都過了，開始寫 ----
    var from = f.state;
    f.state = 'void'; f.void_reason = rs.reason;
    var oldStmt = f.stmt_id;
    f.stmt_id = '';
    engStampUpd_(c, f, p.req_id);
    st.save('eng_fees', f);
    var extra = '';
    if (s && s.state === 'draft') {
      s.fee_ids = (Array.isArray(s.fee_ids) ? s.fee_ids : []).filter(function (x) { return x !== f.id; });
      s.total = engStmtSum_(st, s);
      if (!s.fee_ids.length) { s.state = 'void'; s.void_reason = ENG_STMT_EMPTY_REASON; extra = '，對帳單 ' + s.id + ' 沒有費用了、自動作廢'; }
      else extra = '，對帳單 ' + s.id + ' 合計改成 ' + engMoney_(s.total) + ' 元';
      engStampUpd_(c, s, '');
      st.save('eng_stmts', s);
      if (s.state === 'void') engLog_(st, c, 'engStmtVoid', '', s.id, '對帳單自動作廢：' + ENG_STMT_EMPTY_REASON);
    }
    engLog_(st, c, 'engFeeVoid', '', f.id, '作廢費用（原狀態：' + ENG_FEE_NAMES[from] + '，金額 ' + engMoney_(f.total) + ' 元' + (oldStmt ? '，原在 ' + oldStmt : '') + extra + '）：' + rs.reason);
    return engFeeOkWrite_(c, st, f);
  });
}

// ============================================================
// 對帳單：輸出組裝
// ============================================================

function engStmtLineDetail_(lines) {
  return (Array.isArray(lines) ? lines : []).map(function (l) { return l.name + ' ' + l.qty + ' ' + l.unit + ' × ' + engMoney_(l.price); }).join('；');
}
function engStmtLineItems_(lines) {
  return (Array.isArray(lines) ? lines : []).map(function (l) { return { name: l.name, unit: l.unit, qty: l.qty, price: l.price, amount: l.amount }; });
}
/** 確認當下的快照（規格 2.2 snap）：每筆費用的日期、標題、明細、合計、簽回日、簽回檔 */
function engStmtSnap_(fees) {
  return fees.map(function (f) {
    return { fee_id: f.id, fee_on: f.fee_on, title: f.title, lines: JSON.parse(JSON.stringify(Array.isArray(f.lines) ? f.lines : [])), total: f.total, signed_on: f.signed_on, signed_files: (Array.isArray(f.signed_files) ? f.signed_files : []).slice() };
  });
}
/** 明細列：有快照（確認過）讀快照；草稿（或從草稿作廢的）即時讀費用 */
function engStmtLines_(L, s) {
  var src = Array.isArray(s.snap) && s.snap.length ? s.snap : null;
  if (!src) {
    src = [];
    (Array.isArray(s.fee_ids) ? s.fee_ids : []).forEach(function (fid) {
      var f = L.fee(fid);
      if (f) src.push({ fee_id: f.id, fee_on: f.fee_on, title: f.title, lines: f.lines, total: f.total, signed_on: f.signed_on, signed_files: f.signed_files });
    });
  }
  return src.map(function (x) {
    return { feeId: x.fee_id, feeOn: x.fee_on, title: x.title, detail: engStmtLineDetail_(x.lines), items: engStmtLineItems_(x.lines), total: x.total, signedOn: x.signed_on, signedFiles: (Array.isArray(x.signed_files) ? x.signed_files : []).slice() };
  });
}
function engStmtRow_(L, s) {
  return {
    id: s.id, siteKey: s.site_key, store: s.site_name, month: s.month, rev: s.rev, total: s.total,
    state: s.state, stateName: ENG_STMT_NAMES[s.state] || s.state, dueOn: s.due_on,
    overdueDays: s.state === 'confirmed' ? engStmtOverdueDays_(s.due_on, L.c.today) : 0,
    paidOn: s.paid_on, feeN: Array.isArray(s.fee_ids) ? s.fee_ids.length : 0, genBy: s.gen_by, ver: s.ver
  };
}
function engStmtObj_(L, s) {
  var o = engStmtRow_(L, s), by = '';
  L.st.vis('eng_stmts').forEach(function (x) { if (x.replaces === s.id) by = x.id; });
  o.deadline = engStmtDeadline_(s.month);
  o.confirmedOn = s.confirmed_on; o.confirmedBy = s.confirmed_by ? L.c.nameOf(s.confirmed_by) : '';
  o.payNote = s.pay_note; o.replaces = s.replaces; o.replacedBy = by; o.voidReason = s.void_reason;
  o.createdAt = s.created_at; o.lines = engStmtLines_(L, s);
  return o;
}
function engStmtBundle_(c, st, s) { return { id: s.id, ver: s.ver, stmt: engStmtObj_(engFeeLookups_(c, st), s) }; }
function engStmtOkWrite_(c, st, s, extra) {
  var data = engStmtBundle_(c, st, s);
  if (extra) Object.keys(extra).forEach(function (k) { data[k] = extra[k]; });
  return { ok: true, data: data };
}
function engStmtFind_(st, id) { return typeof id === 'string' && id ? st.find('eng_stmts', id) : null; }

// ============================================================
// 讀取：engStmtList、engStmtGet
// ============================================================

function handleEngStmtList_(token, p) {
  var c = engExtEnter_(token, 'fee');
  if (!c.ok) return c;
  p = p || {};
  var st = c.st, month = engStr_(p.month) || engPrevMonth_(c.today), filter = engStr_(p.filter) || 'all';
  if (!engMonthOk_(month)) return engFeeBad_('月份格式錯誤', 'month');
  if (['all', 'draft', 'confirmed', 'paid', 'overdue', 'void'].indexOf(filter) === -1) return engFeeBad_('篩選條件錯誤', 'filter');
  var L = engFeeLookups_(c, st), sum = { draftN: 0, confirmedN: 0, paidN: 0, overdueN: 0, voidN: 0, total: 0, unpaid: 0 }, rows = [];
  st.vis('eng_stmts').forEach(function (s) {
    if (s.month !== month) return;
    var r = engStmtRow_(L, s);
    if (s.state === 'void') sum.voidN++;
    else {
      sum.total += Number(s.total) || 0;
      if (s.state === 'draft') sum.draftN++;
      if (s.state === 'confirmed') { sum.confirmedN++; sum.unpaid += Number(s.total) || 0; if (r.overdueDays > 0) sum.overdueN++; }
      if (s.state === 'paid') sum.paidN++;
    }
    var hit = filter === 'all' ? s.state !== 'void' : filter === 'overdue' ? r.overdueDays > 0 : s.state === filter;
    if (hit) rows.push(r);
  });
  rows.sort(function (a, b) { return (a.store < b.store ? -1 : a.store > b.store ? 1 : 0) || ((Number(b.rev) || 0) - (Number(a.rev) || 0)); });
  return { ok: true, data: { month: month, deadline: engStmtDeadline_(month), sum: sum, rows: rows } };
}

function handleEngStmtGet_(token, p) {
  var c = engExtEnter_(token, 'fee');
  if (!c.ok) return c;
  var s = engStmtFind_(c.st, engStr_(p && p.id));
  if (!s) return engFail_('not_found', ENG_STMT_MSG_NOT_FOUND);
  return { ok: true, data: engStmtBundle_(c, c.st, s) };
}

// ============================================================
// 寫入：engStmtGenerate（產生某月對帳單；按鈕與排程共用 engStmtRun_）
// ============================================================

/**
 * 在鎖內跑一次產生（不拿鎖、不檢查月份；呼叫端負責）。onlySite＝歸戶鍵或空；genBy＝manual／auto。
 * onlyFees（選填，{費用編號:true}）＝只列入這幾筆（專案改對應門市搬費用用：不順便收進別的費用）；同店同月多張草稿照樣會併。
 * 回 {month, created:[{id, siteKey, store, rev, total, feeN, replaces}], refreshed:[{id, siteKey, store, rev, total, feeN, added}], skipped:[{siteKey, store, reason}]}
 */
function engStmtRun_(c, st, month, onlySite, genBy, onlyFees) {
  var keys = {};
  var siteKeyOf = function (site) { return Object.prototype.hasOwnProperty.call(keys, site) ? keys[site] : (keys[site] = engExtSiteKey_(st, site)); };
  var pool = st.vis('eng_fees');
  if (onlyFees) pool = pool.filter(function (f) { return onlyFees[f.id] === true; });
  var plan = engStmtPlan_(pool, st.vis('eng_stmts'), month, siteKeyOf, onlySite);
  var feeById = {}, taken = {}, out = { month: month, created: [], refreshed: [], skipped: [], merged: [] };
  st.vis('eng_fees').forEach(function (f) { feeById[f.id] = f; });
  st.all('eng_stmts').forEach(function (s) { taken[s.id] = true; });
  var attach = function (ids, stmtId) {
    ids.forEach(function (fid) { var f = feeById[fid]; f.stmt_id = stmtId; engStampUpd_(c, f, ''); st.save('eng_fees', f); });
  };
  plan.create.forEach(function (x) {
    var sid = engNewId_('ES', taken), total = 0;
    x.feeIds.forEach(function (fid) { total += Number(feeById[fid].total) || 0; });
    var row = { id: sid, site_key: x.siteKey, site_name: engExtSiteName_(c, st, x.siteKey), month: month, rev: x.rev, fee_ids: x.feeIds.slice(), snap: [], total: total, gen_by: genBy,
      due_on: '', confirmed_on: '', confirmed_by: '', paid_on: '', pay_note: '', replaces: x.replaces, void_reason: '' };
    engExtStamp_(c, st, row, 'draft', 'fee');
    st.add('eng_stmts', row);
    attach(x.feeIds, sid);
    engLog_(st, c, 'engStmtGenerate', '', sid, '產生 ' + month + ' 對帳單（第 ' + x.rev + ' 版，' + x.feeIds.length + ' 筆，' + engMoney_(total) + ' 元' + (x.replaces ? '，取代 ' + x.replaces : '') + '，' + (genBy === 'auto' ? '排程' : '按鈕') + '）');
    out.created.push({ id: sid, siteKey: x.siteKey, store: row.site_name, rev: x.rev, total: total, feeN: x.feeIds.length, replaces: x.replaces });
  });
  plan.refresh.forEach(function (x) {
    var s = st.find('eng_stmts', x.stmtId), moved = [], mergedHere = [];
    // 先看要併哪些（只算、不寫）：同店同月的其他草稿（歸戶後變成同一家店；已確認／已付的單 plan 不會走到這裡）
    (x.mergeIds || []).forEach(function (oid) {
      var o = st.find('eng_stmts', oid);
      if (!o || o.state !== 'draft') return;
      var ids = (Array.isArray(o.fee_ids) ? o.fee_ids : []).filter(function (fid) { var f = feeById[fid]; return !!f && f.stmt_id === o.id && f.state === 'signed'; });
      moved = moved.concat(ids);
      mergedHere.push({ id: o.id, into: s.id, siteKey: x.siteKey, store: engExtSiteName_(c, st, x.siteKey), moved: ids.length, _o: o, _ids: ids });
    });
    // 寫入順序（B1 修正，2026-12-28）：主單先存、費用後改。反過來的話，中途斷掉會有費用指著一張沒列到它的單——那張照樣確認得過，這筆錢就漏收了；
    // 現在的順序斷在哪裡都是「單上有列、費用還沒指過來」，確認會被擋（not_signed），作廢再產生就對了
    var have = {};
    s.fee_ids = (Array.isArray(s.fee_ids) ? s.fee_ids : []).concat(moved, x.addIds).filter(function (fid) { if (have[fid]) return false; have[fid] = true; return true; });
    s.total = engStmtSum_(st, s);
    s.site_key = x.siteKey;   // 只有草稿會走到這裡；把歸戶鍵更新成最新的（已確認／已付款／已作廢的單不動）
    s.site_name = engExtSiteName_(c, st, s.site_key);
    engStampUpd_(c, s, '');
    st.save('eng_stmts', s);
    // 費用併進主單、那張草稿作廢（原因寫「已併入 主單編號」）
    mergedHere.forEach(function (m) {
      var o = m._o;
      attach(m._ids, s.id);
      delete m._o; delete m._ids;
      o.state = 'void'; o.void_reason = ENG_STMT_MERGED_REASON_PREFIX + s.id;
      engStampUpd_(c, o, '');
      st.save('eng_stmts', o);
      engLog_(st, c, 'engStmtVoid', '', o.id, '對帳單自動作廢：' + o.void_reason + '（' + m.moved + ' 筆費用併進 ' + s.id + '，' + (genBy === 'auto' ? '排程' : '按鈕') + '）');
    });
    attach(x.addIds, s.id);
    if (x.addIds.length || moved.length) engLog_(st, c, 'engStmtGenerate', '', s.id, (x.addIds.length ? '補進 ' + x.addIds.length + ' 筆費用' : '') + (moved.length ? (x.addIds.length ? '、' : '') + '併入 ' + mergedHere.length + ' 張草稿的 ' + moved.length + ' 筆費用' : '') + '，合計 ' + engMoney_(s.total) + ' 元（' + (genBy === 'auto' ? '排程' : '按鈕') + '）');
    if (x.addIds.length) out.refreshed.push({ id: s.id, siteKey: x.siteKey, store: s.site_name, rev: s.rev, total: s.total, feeN: s.fee_ids.length, added: x.addIds.length });
    mergedHere.forEach(function (m) { m.total = s.total; m.feeN = s.fee_ids.length; out.merged.push(m); });
  });
  plan.skipped.forEach(function (x) { out.skipped.push({ siteKey: x.siteKey, store: engExtSiteName_(c, st, x.siteKey), reason: x.reason }); });
  if (!onlySite) engSetSetting_(st, c, 'fee_gen:' + month, engNowIso_());
  return out;
}

function handleEngStmtGenerate_(token, p) {
  var c = engExtEnter_(token, 'fee');
  if (!c.ok) return c;
  p = p || {};
  var month = engStr_(p.month), prev = engPrevMonth_(c.today);
  if (!engMonthOk_(month) || month > prev) return engFail_('bad_month', '只能產生已經過完的月份', { field: 'month' });
  var siteIn = engStr_(p.site_key);
  return engWithLock_(function () {
    var st = engStore_();
    var only = siteIn ? engExtSiteKey_(st, siteIn) : '';
    return { ok: true, data: engStmtRun_(c, st, month, only, 'manual') };
  });
}

// ============================================================
// 新店專案改對應門市 → 掛在專案上、已列入對帳單的費用要歸到正確的店（規格 4.2；Eng.gs engProjectSave 在鎖內呼叫）
// ============================================================

/**
 * 先檢查（唯讀，在任何寫入之前）：這個專案有沒有費用已經在對帳單裡。newUnit＝要改成的門市代號（可空）。
 * - 已確認／已付款（或費用已標成「已列入」、或指著一張找不到／已作廢的單）→ 擋下 stmt_locked，說清楚是哪一張（店、月份、版次、狀態、編號）與要先做什麼。
 * - 例外：專案「第一次」對應門市（原本沒對應），而且那張單就是用專案自己的名義開的（site_key＝P:專案）→ 不擋、那張單也不動：
 *   同一家新店從專案變成門市，錢沒有換人收（4.2「舊鍵的單已確認」既有規則）。
 * 回 {ok:true, drafts:[草稿對帳單]}（可能是空的）或錯誤。加盟店費用還沒初始化＝沒有費用，直接通過。
 */
function engFeeRebindCheck_(c, st, proj, newUnit) {
  if (!engExtInited_('fee') || engStr_(proj.unit) === engStr_(newUnit)) return { ok: true, drafts: [] };
  var site = 'P:' + proj.id, first = engStr_(proj.unit) === '', drafts = {}, locked = {};
  st.vis('eng_fees').forEach(function (f) {
    if (engStr_(f.site) !== site || engStr_(f.stmt_id) === '') return;
    var s = engStmtFind_(st, f.stmt_id);
    if (s && s.state === 'draft' && f.state === 'signed') { drafts[s.id] = s; return; }
    if (s && first && (s.state === 'confirmed' || s.state === 'paid') && engStr_(s.site_key) === site) return;
    locked[f.stmt_id] = { id: f.stmt_id, store: s ? s.site_name : '', month: s ? s.month : '', rev: s ? s.rev : '', state: s ? s.state : '' };
  });
  var hits = Object.keys(locked).map(function (k) { return locked[k]; });
  if (!hits.length) return { ok: true, drafts: Object.keys(drafts).map(function (k) { return drafts[k]; }) };
  var names = engStmtHitNames_(hits);
  var paid = hits.some(function (x) { return x.state === 'paid'; });
  var how = !c.isAdmin && !engExtLive_(st, 'fee') ? '加盟店費用還在試用，請系統管理者先處理這張對帳單。'
    : '請先到「加盟店費用」把這張對帳單' + (paid ? '撤回付款、再作廢' : '作廢') + '，再回來改門市；改好後按「產生」，費用會列到正確的店。';
  return engFail_('stmt_locked', '這個專案的費用已經列在確認過的對帳單，不能直接改門市：' + names + '。' + how, { field: 'unit', hits: hits });
}

/** 擋下時要點名的對帳單（hits＝[{id, store, month, rev, state}]，順手依月份、編號排好）→「店」年月第幾版（狀態，單號）；不帶金額 */
function engStmtHitNames_(hits) {
  hits.sort(function (a, b) { return a.month < b.month ? -1 : a.month > b.month ? 1 : (a.id < b.id ? -1 : 1); });
  return hits.map(function (x) {
    if (!x.month) return x.id + '（找不到這張對帳單，請通知系統管理者）';
    return '「' + x.store + '」' + x.month.slice(0, 4) + ' 年 ' + (+x.month.slice(5, 7)) + ' 月第 ' + x.rev + ' 版（' + (ENG_STMT_NAMES[x.state] || x.state) + '，' + x.id + '）';
  }).join('、');
}

/**
 * 作廢專案前的檢查（唯讀；Eng.gs engProjectVoid 在鎖內、第一個寫入之前呼叫）：掛在這個專案的費用
 * ① 還在有效（沒作廢）的對帳單裡 → 擋下 stmt_active（點名是哪一張）；② 已簽回、還沒列入任何有效對帳單 → 擋下 fee_open（說有幾筆）。兩種都有＝stmt_active，訊息連 ② 一起講。
 * 為什麼：專案一作廢，這些費用就歸不到店：原草稿不能確認（同一張裡別的費用也一起卡住），再產生還會開出店名是「（已作廢的專案）」的單。
 * 其他（沒掛費用、只有等簽回或已作廢的費用、加盟店費用還沒初始化）→ 回 null，作廢照舊。
 */
function engFeeProjVoidCheck_(c, st, proj) {
  if (!engExtInited_('fee')) return null;
  var site = 'P:' + proj.id, found = {}, open = 0;
  st.vis('eng_fees').forEach(function (f) {
    if (engStr_(f.site) !== site) return;
    var s = engStr_(f.stmt_id) === '' ? null : engStmtFind_(st, f.stmt_id);
    if (s && s.state !== 'void') found[s.id] = { id: s.id, store: s.site_name, month: s.month, rev: s.rev, state: s.state };
    else if (f.state !== 'draft' && f.state !== 'void') open++;
  });
  var hits = Object.keys(found).map(function (k) { return found[k]; });
  var trial = !c.isAdmin && !engExtLive_(st, 'fee');
  if (!hits.length) {
    return !open ? null : engFail_('fee_open', '這個專案還有 ' + open + ' 筆已簽回、還沒收款的費用，不能作廢專案。'
      + (trial ? '加盟店費用還在試用，請系統管理者先處理。' : '要先到「加盟店費用」把這些費用作廢；費用還要收的話，改開在門市名下。處理完再回來作廢專案。'), { feeN: open });
  }
  var names = engStmtHitNames_(hits), has = function (x) { return hits.some(function (h) { return h.state === x; }); }, steps = [];
  if (has('draft')) steps.push('草稿裡的，到「加盟店費用」把這個專案的費用作廢');
  if (has('confirmed') || has('paid')) steps.push((has('paid') ? '已付的先撤回付款；' : '') + '確認過的對帳單要先作廢，再把這個專案的費用作廢');
  if (open) steps.push('另外還有 ' + open + ' 筆已簽回、還沒收款的費用，也要先作廢');
  var how = trial ? '加盟店費用還在試用，請系統管理者先處理。'
    : steps.join('；') + '。費用還要收的話，改開在門市名下。處理完再回來作廢專案。';
  return engFail_('stmt_active', '這個專案的費用還在對帳單裡，不能作廢專案：' + names + '。' + how, { hits: hits });
}

/**
 * 專案的門市已經改好、存好之後，把草稿裡「掛在這個專案的費用」歸到正確的店（drafts＝engFeeRebindCheck_ 回的）。
 * - 草稿本來就跟著專案走（用專案名義開的、第一次對應門市）→ 整張換成那家門市；那家店同月已有草稿就照既有規則併成一張（留最早建立的）。
 * - 其他 → 從原草稿拿出來、原草稿重算合計（拿光了就自動作廢），再照「產生」的同一套規則列到新的店：
 *   同店同月已有草稿＝補進去；沒有＝開新草稿；已有確認過的單＝先留著，下個月自動列入（skipped locked）。只搬這幾筆，不順便收別的費用。
 * 寫入順序：專案（呼叫端先存）→ 費用離開原草稿 → 原草稿 → 新草稿。中途斷掉時，沒搬完的費用過不了 engStmtConfirm 的核對，不會用錯的店收錢。
 * 回 [{month, feeN, total, from, to}]（from、to＝對帳單編號；to 空＝先留著等下個月）。
 */
function engFeeRebind_(c, st, proj, drafts) {
  var site = 'P:' + proj.id, key = engExtSiteKey_(st, site), name = engExtSiteName_(c, st, site), moves = [];
  drafts.slice().sort(function (a, b) { return a.month < b.month ? -1 : a.month > b.month ? 1 : (a.id < b.id ? -1 : 1); }).forEach(function (s) {
    var month = s.month, from = s.site_name, total = 0, set = {};
    var mine = st.vis('eng_fees').filter(function (f) { return f.stmt_id === s.id && engStr_(f.site) === site; });
    if (!mine.length) return;
    mine.forEach(function (f) { total += Number(f.total) || 0; set[f.id] = true; });
    var locked = st.vis('eng_stmts').some(function (x) { return x.month === month && (x.state === 'confirmed' || x.state === 'paid') && engExtSiteKey_(st, engStr_(x.site_key)) === key; });
    if (!locked && engExtSiteKey_(st, engStr_(s.site_key)) === key) {
      s.site_key = key; s.site_name = name;
      engStampUpd_(c, s, '');
      st.save('eng_stmts', s);
      engLog_(st, c, 'engStmtRebind', '', s.id, '專案 ' + proj.id + ' 改對應門市：' + month + ' 對帳單草稿由「' + from + '」換成「' + name + '」（' + mine.length + ' 筆，' + engMoney_(total) + ' 元）');
    } else {
      mine.forEach(function (f) { f.stmt_id = ''; engStampUpd_(c, f, ''); st.save('eng_fees', f); });
      var rest = (Array.isArray(s.fee_ids) ? s.fee_ids : []).filter(function (fid) { return !set[fid]; });
      if (rest.length) { s.fee_ids = rest; s.total = engStmtSum_(st, s); }
      else { s.state = 'void'; s.void_reason = ENG_STMT_REBIND_REASON_PREFIX + '「' + name + '」'; }   // 作廢的草稿留著原本的 fee_ids 當歷史（同合併的做法）
      engStampUpd_(c, s, '');
      st.save('eng_stmts', s);
      engLog_(st, c, 'engStmtRebind', '', s.id, '專案 ' + proj.id + ' 改對應門市：' + month + ' 對帳單草稿（' + from + '）拿出 ' + mine.length + ' 筆、' + engMoney_(total) + ' 元，改歸「' + name + '」；' + (rest.length ? '這張剩 ' + rest.length + ' 筆、合計 ' + engMoney_(s.total) + ' 元' : '這張沒有費用了、自動作廢'));
    }
    engStmtRun_(c, st, month, key, 'manual', set);
    var to = st.find('eng_fees', mine[0].id).stmt_id;
    if (!to) engLog_(st, c, 'engStmtRebind', '', s.id, '「' + name + '」' + month + ' 的對帳單已經確認過，這 ' + mine.length + ' 筆先留著，下個月的對帳單會列入');
    moves.push({ month: month, feeN: mine.length, total: total, from: s.id, to: to });
  });
  return moves;
}

// ============================================================
// 寫入：engStmtConfirm（確認＝鎖定：費用 → billed、寫快照、付款期限）
// ============================================================

/** 這筆費用的簽回檔至少一張還綁著、沒被清（eng_files 實際狀態） */
function engFeeSignedOk_(L, f) {
  return (Array.isArray(f.signed_files) ? f.signed_files : []).some(function (fid) {
    var r = L.file(fid);
    return !!r && r.state === 'bound' && engStr_(r.purged) === '' && r.bound_type === 'fee_signed' && r.bound_id === f.id;
  });
}

function handleEngStmtConfirm_(token, p) {
  var c = engExtEnter_(token, 'fee');
  if (!c.ok) return c;
  p = p || {};
  return engWithLock_(function () {
    var st = engStore_();
    var s = engStmtFind_(st, engStr_(p.id));
    if (!s) return engFail_('not_found', ENG_STMT_MSG_NOT_FOUND);
    var g = engFeeVerGate_(c, s, p, function () { return engStmtBundle_(c, st, s); });
    if (g) return g.replay ? engStmtOkWrite_(c, st, s, { dup: true }) : g;
    var sg = engStmtGate_('confirm', s);
    if (sg) return sg;
    var ids = Array.isArray(s.fee_ids) ? s.fee_ids : [];
    if (!ids.length) return engFail_('no_fees', '這張對帳單沒有費用，不能確認');
    var L = engFeeLookups_(c, st), fees = [], hits = [];
    ids.forEach(function (fid) {
      var f = st.find('eng_fees', fid);
      if (!f || f.state !== 'signed' || f.stmt_id !== s.id || !engFeeSignedOk_(L, f)) hits.push({ id: fid, title: f ? f.title : '（找不到這筆費用）' });
      else fees.push(f);
    });
    if (hits.length) return engFail_('not_signed', '有 ' + hits.length + ' 筆費用沒有簽回的報價單，不能確認', { hits: hits });
    // 每一筆費用「現在」歸的店要跟這張對帳單的店一致（專案改了對應門市或作廢，歸戶就會變）；不一致＝會跟錯的店收錢，不給確認
    var sk = engExtSiteKey_(st, engStr_(s.site_key));
    var moved = fees.filter(function (f) { return engExtSiteKey_(st, f.site) !== sk; }).map(function (f) { return { id: f.id, title: f.title, store: engExtSiteName_(c, st, f.site) }; });
    if (moved.length) return engFail_('site_changed', '有 ' + moved.length + ' 筆費用現在不屬於這家店了，不能確認。請先作廢這張對帳單，再按「產生」，費用會重新列到正確的店', { hits: moved });
    // ---- 檢查都過了，開始寫 ----
    var total = 0;
    fees.forEach(function (f) { total += Number(f.total) || 0; f.state = 'billed'; engStampUpd_(c, f, ''); st.save('eng_fees', f); });
    s.snap = engStmtSnap_(fees);
    s.total = total;
    s.site_name = engExtSiteName_(c, st, s.site_key);
    s.confirmed_on = c.today; s.confirmed_by = c.actor;
    s.due_on = engStmtDueOn_(c.today, engExtNum_(st, 'fee_due_days'));
    s.state = 'confirmed';
    engStampUpd_(c, s, p.req_id);
    st.save('eng_stmts', s);
    engLog_(st, c, 'engStmtConfirm', '', s.id, '確認 ' + s.month + ' 對帳單（第 ' + s.rev + ' 版，' + fees.length + ' 筆，' + engMoney_(total) + ' 元，付款期限 ' + s.due_on + '）');
    return engStmtOkWrite_(c, st, s);
  });
}

// ============================================================
// 寫入：engStmtVoid（作廢；費用回到已簽回、可再被收）、engStmtPay（登錄付款／撤回付款）
// ============================================================

function handleEngStmtVoid_(token, p) {
  var c = engExtEnter_(token, 'fee');
  if (!c.ok) return c;
  p = p || {};
  return engWithLock_(function () {
    var st = engStore_();
    var s = engStmtFind_(st, engStr_(p.id));
    if (!s) return engFail_('not_found', ENG_STMT_MSG_NOT_FOUND);
    var g = engFeeVerGate_(c, s, p, function () { return engStmtBundle_(c, st, s); });
    if (g) return g.replay ? engStmtOkWrite_(c, st, s, { dup: true }) : g;
    var sg = engStmtGate_('void', s);
    if (sg) return sg;
    var rs = engFeeReasonIn_(p);
    if (!rs.ok) return rs;
    // ---- 檢查都過了，開始寫 ----
    var n = 0, from = s.state;
    (Array.isArray(s.fee_ids) ? s.fee_ids : []).forEach(function (fid) {
      var f = st.find('eng_fees', fid);
      if (!f || f.stmt_id !== s.id) return;
      if (f.state === 'billed') f.state = 'signed';
      f.stmt_id = '';
      engStampUpd_(c, f, '');
      st.save('eng_fees', f);
      n++;
    });
    s.state = 'void'; s.void_reason = rs.reason;
    engStampUpd_(c, s, p.req_id);
    st.save('eng_stmts', s);
    engLog_(st, c, 'engStmtVoid', '', s.id, '作廢 ' + s.month + ' 對帳單（第 ' + s.rev + ' 版，原狀態：' + ENG_STMT_NAMES[from] + '，' + n + ' 筆費用回到已簽回）：' + rs.reason);
    return engStmtOkWrite_(c, st, s);
  });
}

function handleEngStmtPay_(token, p) {
  var c = engExtEnter_(token, 'fee');
  if (!c.ok) return c;
  p = p || {};
  if (typeof p.paid !== 'boolean') return engFeeBad_('要登錄付款還是撤回付款？', 'paid');
  var note = engStr_(p.note);
  if (engTextLen_(note) > ENG_FEE_PAY_NOTE_MAX) return engFeeBad_('付款備註最多 ' + ENG_FEE_PAY_NOTE_MAX + ' 字', 'note');
  var paidOn = p.paid ? (engStr_(p.paid_on) || c.today) : '';
  if (p.paid && !engDateOk_(paidOn)) return engFail_('bad_date', '付款日期格式錯誤', { field: 'paid_on' });
  if (p.paid && paidOn > c.today) return engFail_('bad_date', '付款日期不能晚於今天', { field: 'paid_on' });
  return engWithLock_(function () {
    var st = engStore_();
    var s = engStmtFind_(st, engStr_(p.id));
    if (!s) return engFail_('not_found', ENG_STMT_MSG_NOT_FOUND);
    var g = engFeeVerGate_(c, s, p, function () { return engStmtBundle_(c, st, s); });
    if (g) return g.replay ? engStmtOkWrite_(c, st, s, { dup: true }) : g;
    var sg = engStmtGate_(p.paid ? 'pay' : 'unpay', s);
    if (sg) return sg;
    if (p.paid) {
      if (paidOn < s.confirmed_on) return engFail_('bad_date', '付款日期不能早於確認日（' + engMD_(s.confirmed_on) + '）', { field: 'paid_on' });
      s.paid_on = paidOn; s.pay_note = note; s.state = 'paid';
      engStampUpd_(c, s, p.req_id);
      st.save('eng_stmts', s);
      engLog_(st, c, 'engStmtPay', '', s.id, '登錄付款 ' + paidOn + '（' + engMoney_(s.total) + ' 元）' + (note ? '：' + note : ''));
      return engStmtOkWrite_(c, st, s);
    }
    var rs = engFeeReasonIn_(p);
    if (!rs.ok) return rs;
    var was = s.paid_on;
    s.paid_on = ''; s.pay_note = ''; s.state = 'confirmed';
    engStampUpd_(c, s, p.req_id);
    st.save('eng_stmts', s);
    engLog_(st, c, 'engStmtUnpay', '', s.id, '撤回付款（原付款日 ' + was + '）：' + rs.reason);
    return engStmtOkWrite_(c, st, s);
  });
}

// ============================================================
// 排程：engFeeMonthJob_（kit eng-jobs.js 每天 06:30 呼叫；不進 Code.gs 白名單）
// ============================================================

/**
 * 每月產生上個月的對帳單草稿（全部店；actor system、gen_by auto）。月份用台北今天（todayOverride 給測試用）。
 * fee 功能未初始化 → {ok:false, error:'not_inited'}；fee_gen:<上個月> 已有 → {ok:true, data:{skipped:'done', month}}；
 * 否則跑一次 → {ok:true, data:{month, created[], refreshed[], skipped[]}}（沒有可列入的費用＝三個空陣列，照樣記「做過」）。
 * 冪等：同一個月第二次起一律 skipped:'done'；不動已確認的對帳單。試用期也跑（產生的是 test 草稿，清測試資料時一起清；規格 7）。
 */
function engFeeMonthJob_(todayOverride) {
  if (todayOverride !== undefined && todayOverride !== null && todayOverride !== '' && !engDateOk_(String(todayOverride))) return { ok: false, error: 'bad_request', message: '日期格式錯誤' };
  if (!engReady_() || !engExtInited_('fee')) return { ok: false, error: 'not_inited', message: '加盟店費用還沒初始化' };
  var today = todayOverride ? String(todayOverride) : engToday_(), month = engPrevMonth_(today);
  return engWithLock_(function () {
    var st = engStore_();
    if (engSetting_(st, 'fee_gen:' + month)) return { ok: true, data: { skipped: 'done', month: month } };
    var c = apvEnter_Anon_();
    c.actor = 'system'; c.today = today; c.isAdmin = false; c.perms = []; c.roles = { edit: false, ops: false, fin: false };
    c.nameOf = function (id) { id = engStr_(id); return id === 'system' ? '系統' : (c.byEmp && c.byEmp[id] ? c.byEmp[id].name || id : id); };
    return { ok: true, data: engStmtRun_(c, st, month, '', 'auto') };
  });
}

/**
 * 按「開始正式使用」時（EngExt.gs engExtGoLive，鎖內）：試用期留下的「這個月做過了」記號 fee_gen:<月份> 改名成 trial_fee_gen:<月份>（留紀錄、不再算數）。
 * 為什麼：試用期的產生（排程或按鈕）收的是測試費用，都清掉了；記號留著的話，正式費用的那個月會被當成做過，排程不產生草稿。
 * 改名後，下一次 06:30 排程照平常規則替上個月跑一次。回改了哪幾個月。
 */
function engFeeTrialGenReset_(st, c) {
  var out = [];
  st.all('eng_settings').forEach(function (s) {
    if (String(s.key).indexOf('fee_gen:') !== 0) return;
    out.push(s.key.slice(8));
    s.key = 'trial_' + s.key; s.updated_by = c.actor; s.updated_at = engNowIso_();
    st.save('eng_settings', s);
  });
  return out;
}
