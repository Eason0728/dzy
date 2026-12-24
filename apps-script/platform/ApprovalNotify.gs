/**
 * 鼎兆元管理系統｜表單簽核「輪到你簽」LINE 私訊通知 — 平台端（規格：docs/approvals/line-notify-spec.md）
 *
 * 做法一句話：不在任何寫入動作（送單、核准、退回再送、改派…）裡埋通知；mini 每 5 分鐘（與寫入動作後 90 秒）
 * 經 runGas 呼叫本檔 jobs 專用全域函式——claim：從「現況」重算現在輪到誰、比對已發紀錄（apv_notify 分頁）、回待發清單；
 * mini 把清單交給打卡端發 LINE；mark：把結果記回來。所以送單／核准的請求路徑沒有任何新程式碼，通知出任何錯都碰不到單子。
 *
 * ⚠ 本檔所有函式結尾是底線＝jobs 專用：不准進 Code.gs 分派表、不准進 minikit readActions、不進 dryrun。
 * ⚠ 不讀任何新的 Script Property（開關與 dry 模式全在 mini .env；關著時 mini 不呼叫本檔任何函式、也不會建 apv_notify 分頁）。
 * ⚠ 不寫回單子（不呼叫 apvPersistEff_），只寫 apv_notify。
 * v1.2（待辦總覽）：mini .env 設了 APV_EXEC_NOTIFY_EMPS 才會在 claim 的 opts.exec 帶名單與出勤資料進來；名單上的人改收「招呼語＋全部待辦」一則，
 *   名單外的人、名單沒設時，所有程式路徑與回傳逐字不變（opts.exec 不存在 → apvNotifyExecCfg_ 回 null → 下面全部跳過）。
 * v1.3（每天彙整）：名單上的人的表單簽核新事項也不即時發，跟出勤一樣等「名單時段」（opts.exec.slots，預設 07:00，可收 06:00–21:30；opts.exec.formInstant===true 才維持即時）；
 *   有新事項才發、內容是當下全部待辦。opts.execOnly===true＝只處理名單上的人（mini 在 08:00 前的名單時段呼叫，名單外的人的列一律不動）。
 * v1.4（名單專屬模式，2026-12-24；mini .env APV_LINE_NOTIFY_EXEC_ONLY=1）：mini 全天都用 execOnly 呼叫 claim，名單外的人完全不建列、不送。對應三處：
 *   ①claim 在 execOnly 時改成「只清名單上的人的 120 天前終態列」（原本 execOnly 完全不清＝分頁會一直變長；名單外的列仍一個字不動）；
 *   ②新函式 apvNotifySeed_：模式關掉後、第一輪正常 claim 之前，mini 先呼叫一次，把名單外的人「現在已經在等」的單記成 seeded（不補發），關模式才不會一次補發一大批；
 *   ③preview 認 opts.execOnly（dry 模式只算名單上的人）。
 * ⚠ dzy 是 public repo：程式、測試、註解不得出現真實姓名、金鑰、LINE userId、群組 id。
 * 本檔頂層不引用別檔的全域變數（Apps Script 檔案載入順序不保證），一律在函式裡才用。
 */

var APV_NOTIFY_SHEET = 'apv_notify';
var APV_NOTIFY_HEADERS = ['key', 'kind', 'ref_id', 'rev', 'step', 'emp', 'state', 'op', 'tries', 'next_at', 'last_code', 'created_at', 'claim_at', 'done_at'];
// state：pending → sending → sent｜no_line｜rejected｜capped｜failed；任何時候可變 gone；seeded＝mini 設定「開關第一次打開不補發」時，當下已在等的單記成已處理
var APV_NOTIFY_FINAL = ['sent', 'no_line', 'rejected', 'capped', 'failed', 'gone', 'seeded'];
var APV_NOTIFY_GONE_SENDING = 'gone_sending';        // last_code 的記號：sending 中被判 gone（可能已送出），不復活
var APV_NOTIFY_WAIT_MS = 60 * 1000;                  // 新鍵等 1 分鐘，讓連續核准的幾張合併成一則
var APV_NOTIFY_STALE_MS = 15 * 60 * 1000;            // sending 超過 15 分鐘＝mini 中途掛掉，沿用原 op 重送（光復用 op 去重）
var APV_NOTIFY_RETRY_MS = [5 * 60 * 1000, 15 * 60 * 1000, 45 * 60 * 1000, 2 * 60 * 60 * 1000, 6 * 60 * 60 * 1000];   // 第 1～5 次失敗後等多久
var APV_NOTIFY_MAX_TRIES = 6;                        // 第 6 次失敗＝failed
var APV_NOTIFY_HOLD_MS = 30 * 60 * 1000;             // 整批錯（光復沒開／金鑰不對／還沒部署…）不加 tries，30 分鐘後再試
var APV_NOTIFY_HOLD_CODES = ['hub_off', 'hub_unauthorized', 'hub_bad_version', 'hub_unknown_action', 'hub_not_configured', 'hub_no_token'];
var APV_NOTIFY_KEEP_MS = 120 * 24 * 60 * 60 * 1000;  // 終態列保留 120 天
var APV_NOTIFY_PURGE_MAX = 200;
var APV_NOTIFY_CAND_MAX = 5;                         // 一關最多取幾位候選人
var APV_NOTIFY_TO_MAX = 6;
var APV_NOTIFY_KEYS_MAX = 20;                        // 打卡端一則最多收幾把鍵
var APV_NOTIFY_LIMIT_MAX = 20;
var APV_NOTIFY_LINES_MAX = 6;
var APV_NOTIFY_TEXT_MAX = 1000;
var APV_NOTIFY_STORES = ['gf', 'mztjs', 'mztgf', 'mztlzl', 'mztmc', 'mztrg', 'mztwx', 'hq', 'cf'];   // 打卡端認得的店代碼；其他的不送（送了整批會被打卡端判格式錯）
var APV_NOTIFY_URL = 'https://dzy.mozhuting.com/#/approvals/sign';
var APV_NOTIFY_DAY_MS = 24 * 60 * 60 * 1000;
// ---- v1.2 待辦總覽（只對 opts.exec.emps 名單上的人生效） ----
var APV_NOTIFY_EXEC_MAX = 5;                         // 名單最多幾人
var APV_NOTIFY_EXEC_URL = 'https://dzy.mozhuting.com/#/todo';
var APV_NOTIFY_EXEC_GREET_DEFAULT = '{職稱}您好，目前有以下事項等您處理：';
var APV_NOTIFY_EXEC_GREET_MAX = 40;
var APV_NOTIFY_EXEC_SLOTS_DEFAULT = ['07:00'];       // 名單上的人的彙整時段（台北；v1.3 起預設 07:00，原 v1.2 是 09:30）
var APV_NOTIFY_EXEC_SLOTS_MAX = 4;
var APV_NOTIFY_EXEC_FORM_LINES = 6;                  // 表單段最多列幾行
var APV_NOTIFY_EXEC_ATT_LINES = 8;                   // 出勤段最多列幾行
var APV_NOTIFY_EXEC_ATT_READ_MAX = 300;              // 每人最多讀幾件出勤申請（防外面丟太多進來）
var APV_NOTIFY_EXEC_KINDS = { leave: '請假', ot: '加班', trip: '出差', miss: '忘打卡' };   // 不寫假別、事由、姓名（健康與隱私）
var APV_NOTIFY_EXEC_ID_RE = /^[A-Za-z0-9_.:-]{1,40}$/;
var APV_NOTIFY_TP_MS = 8 * 60 * 60 * 1000;           // 台北 UTC+8（沒有日光節約）

// ============================================================
// 1. 純函式：鍵、組字
// ============================================================

/** 一關一人一把鍵：表單 f:<單號>#<rev>#<關卡序號>#<DZY>；月底清單 m:<清單 id>#<rev>#<關卡序號>#<DZY> */
function apvNotifyKey_(kind, refId, rev, step, emp) {
  return kind + ':' + refId + '#' + rev + '#' + step + '#' + emp;
}

/** op＝排序後的鍵以換行串接的 sha256 前 32 字 */
function apvNotifyOp_(keys) {
  return apvSha256Hex_(keys.slice().sort().join('\n')).slice(0, 32);
}

/** 表單一行：單種｜送件單位｜金額。人事異動不寫金額也不寫異動類別（避免調薪、離職從 LINE 外流）；不寫姓名、單號、事由 */
function apvNotifyFormLine_(c, f) {
  var name = (typeof APV_TYPE_NAME === 'object' && APV_TYPE_NAME[f.type]) || '表單';
  var unit = apvUnitName_(c, f.unit);
  if (f.type === 'personnel') return name + '｜' + unit;
  var amt = f.amount;
  if (typeof amt === 'number' && isFinite(amt)) return name + '｜' + unit + '｜$' + apvMoneyText_(amt);
  return name + '｜' + unit;
}
/** 月底清單一行 */
function apvNotifyListLine_(c, o) {
  return '月底代墊彙整 ' + o.month + '｜' + apvUnitName_(c, o.unit) + '｜共 ' + o.count + ' 筆 $' + apvMoneyText_(o.total);
}

/** 全文：lines＝這一則要講的每張單一行；total＝這個人此刻所有輪到他的關數（含已通知過的） */
function apvNotifyText_(lines, total) {
  var n = lines.length;
  var head = '【表單簽核】有 ' + n + ' 張單輪到你簽' + (total > n ? '（目前共 ' + total + ' 張待簽）' : '');
  var parts = [head];
  lines.slice(0, APV_NOTIFY_LINES_MAX).forEach(function (l) { parts.push('・' + String(l).slice(0, 80)); });
  if (n > APV_NOTIFY_LINES_MAX) parts.push('…另 ' + (n - APV_NOTIFY_LINES_MAX) + ' 張');
  parts.push('請到管理系統「表單簽核 → 待我簽」：');
  parts.push(APV_NOTIFY_URL);
  return parts.join('\n').slice(0, APV_NOTIFY_TEXT_MAX);
}

/** mark 的結果代碼 → 怎麼記：{k:'done', state} | {k:'hold'}（不加 tries，30 分鐘後再試）| {k:'retry'}（tries+1，退避，第 6 次 failed） */
function apvNotifyOutcome_(result) {
  var r = apvStr_(result);
  if (r === 'sent' || r === 'dup') return { k: 'done', state: 'sent' };
  if (r === 'no_line') return { k: 'done', state: 'no_line' };
  if (r === 'push_rejected') return { k: 'done', state: 'rejected' };
  if (r === 'cap') return { k: 'done', state: 'capped' };
  if (APV_NOTIFY_HOLD_CODES.indexOf(r) !== -1) return { k: 'hold' };
  return { k: 'retry' };   // quota、push_error、unreadable、hub_timeout、hub_network、hub_bad_response，以及任何看不懂的代碼
}

// ============================================================
// 2. 讀寫（apv_notify 整張讀進記憶體、改完一次寫回；沒改就不寫）
// ============================================================

function apvNotifyRows_() {
  if (!stfSheet_(APV_NOTIFY_SHEET)) return [];
  return apvRows_(APV_NOTIFY_SHEET, APV_NOTIFY_HEADERS).map(function (r) {
    var o = r.o;
    return { key: apvStr_(o.key), kind: apvStr_(o.kind), ref_id: apvStr_(o.ref_id), rev: Number(o.rev) || 0, step: Number(o.step) || 0, emp: apvStr_(o.emp).toUpperCase(),
      state: apvStr_(o.state), op: apvStr_(o.op), tries: Number(o.tries) || 0, next_at: Number(o.next_at) || 0, last_code: apvStr_(o.last_code),
      created_at: Number(o.created_at) || 0, claim_at: Number(o.claim_at) || 0, done_at: Number(o.done_at) || 0 };
  }).filter(function (o) { return o.key !== ''; });
}
function apvNotifyWrite_(rows, prevCount) {
  var sh = stfSheet_(APV_NOTIFY_SHEET);
  var vals = rows.map(function (o) { return APV_NOTIFY_HEADERS.map(function (h) { return (o[h] === undefined || o[h] === null) ? '' : o[h]; }); });
  var blanks = Math.max(0, prevCount - rows.length);   // 刪掉的列：同一次寫回時用空列蓋掉
  for (var i = 0; i < blanks; i++) vals.push(APV_NOTIFY_HEADERS.map(function () { return ''; }));
  if (!vals.length) return;
  var range = sh.getRange(2, 1, vals.length, APV_NOTIFY_HEADERS.length);
  range.setNumberFormat('@');
  range.setValues(vals);
}

/** DZY 編號 → 打卡對照 [{store, emp_id}]（只放 confirmed、打卡端認得的店；主店在前；最多 6 筆）。StaffClock.gs 沒載入＝全部沒對照 */
function apvNotifyMaps_() {
  var by = {};
  if (typeof clkMaps_ !== 'function') return by;
  clkMaps_().forEach(function (m) {
    if (m.state !== 'confirmed' || !m.emp_no || !m.store_code || !m.emp_id || APV_NOTIFY_STORES.indexOf(m.store_code) === -1) return;
    (by[m.emp_no] = by[m.emp_no] || []).push({ store: m.store_code, emp_id: String(m.emp_id), home: m.role === 'home' });
  });
  Object.keys(by).forEach(function (emp) {
    by[emp].sort(function (a, b) { return (a.home === b.home ? 0 : a.home ? -1 : 1) || (a.store < b.store ? -1 : a.store > b.store ? 1 : 0) || (a.emp_id < b.emp_id ? -1 : a.emp_id > b.emp_id ? 1 : 0); });
    by[emp] = by[emp].slice(0, APV_NOTIFY_TO_MAX).map(function (x) { return { store: x.store, emp_id: x.emp_id }; });
  });
  return by;
}

/**
 * 現在輪到誰（只算不寫）：signing 的單與 signing 的月底清單，該關的候選人（最多 5 位）各一把鍵。
 * 本人簽名關、exception、handling 不發；送件人本人、自核那關本來就不會是候選人（apvRCtx_ 的 exclude）。
 * 回 {list:[{key, kind, ref_id, rev, step, emp, line}], errors:n}；單張算失敗只略過那張、記 errors。
 */
function apvNotifyDue_(c) {
  var list = [], errors = 0;
  function add(kind, refId, rev, eff, line) {
    var st = eff && eff.route && eff.route.steps ? eff.route.steps[eff.index] : null;
    if (!eff || eff.status !== 'signing' || !st || st.role === 'self_sign') return;
    eff.candidates.slice(0, APV_NOTIFY_CAND_MAX).forEach(function (p) {
      var emp = apvStr_(p && p.emp).toUpperCase();
      if (!emp) return;
      list.push({ key: apvNotifyKey_(kind, refId, rev, eff.index, emp), kind: kind, ref_id: refId, rev: rev, step: eff.index, emp: emp, line: line });
    });
  }
  apvReadForms_().forEach(function (fr) {
    var f = fr.f;
    if (f.status !== 'signing') return;
    try { add('f', f.id, f.rev, apvEffOf_(c, f), apvNotifyFormLine_(c, f)); } catch (e) { errors++; }
  });
  apvAdvmLists_().forEach(function (x) {
    var o = x.o;
    if (o.status !== 'signing') return;
    try { add('m', o.id, o.rev, apvAdvmEff_(c, o), apvNotifyListLine_(c, o)); } catch (e) { errors++; }
  });
  return { list: list, errors: errors };
}

// ============================================================
// 2b. 待辦總覽（v1.2；只對 opts.exec.emps 名單上的人生效）
// ============================================================

/** 出勤金鑰（module_secrets attendance/read）給 mini Node 用；沒設回 {key:''}。⚠ 呼叫端不得印出或寫進 log（同 apvPnlSecret_） */
function apvNotifyAttSecret_() {
  var by = readModuleSecrets_();
  var v = by.attendance && by.attendance.read !== undefined && by.attendance.read !== null ? String(by.attendance.read).trim() : '';
  return { key: v };
}

/**
 * 招呼語（第一行）規則——與打卡端 ApvNotify.gs 的 apvNotifyGreetOk_ 第一行規則一字不差（打卡端是最後把關，這裡只能比它嚴或相同）：
 * 1–40 字（JS length）、不全是空白、沒有控制字元（U+0000–001F、007F–009F，含換行、tab、\r）與零寬／方向控制字元（U+200B–200F、2028–202E、2060–2064、FEFF）、
 * 沒有「【」「】」、沒有 http（不分大小寫）與 ://。不合格的招呼語由呼叫端退回預設招呼語（不擋發送）。範例檔 apv-notify-greet-v1.json 三端逐字相同。
 * 注意：這裡不 trim；呼叫端先 trim 再驗，所以驗的就是最後送出的那一行。
 */
function apvNotifyGreetOk_(s) {
  if (typeof s !== 'string') return false;
  if (s.length < 1 || s.length > APV_NOTIFY_EXEC_GREET_MAX || !/\S/.test(s)) return false;
  if (/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2064\ufeff]/.test(s)) return false;
  if (/[【】]/.test(s) || /http|:\/\//i.test(s)) return false;
  return true;
}

/** 台北「HH:MM」→ 當天第幾分鐘；不合格回 -1。時段只收 06:00–21:30（v1.3；原 08:00–21:30） */
function apvNotifySlotMin_(s) {
  var m = /^(\d{1,2}):(\d{2})$/.exec(apvStr_(s));
  if (!m) return -1;
  var h = parseInt(m[1], 10), mi = parseInt(m[2], 10);
  if (h > 23 || mi > 59) return -1;
  var t = h * 60 + mi;
  return (t >= 6 * 60 && t <= 21 * 60 + 30) ? t : -1;
}

/** 下一個觸發時段（含剛好等於）：afterMs 之後最近的「台北當天或隔天的某個時段」。slots＝分鐘陣列（已排序） */
function apvNotifyNextSlot_(afterMs, slots) {
  var dayStart = Math.floor((afterMs + APV_NOTIFY_TP_MS) / APV_NOTIFY_DAY_MS) * APV_NOTIFY_DAY_MS - APV_NOTIFY_TP_MS;
  for (var d = 0; d < 2; d++) {
    for (var i = 0; i < slots.length; i++) {
      var t = dayStart + d * APV_NOTIFY_DAY_MS + slots[i] * 60 * 1000;
      if (t >= afterMs) return t;
    }
  }
  return dayStart + 2 * APV_NOTIFY_DAY_MS + slots[0] * 60 * 1000;
}

/**
 * 解 opts.exec（v1.3：formInstant＝true 才讓名單上的人的表單簽核維持即時；預設不即時，跟出勤一樣只在時段發）。沒給、不是物件、名單空或沒有合格編號 → 回 null（＝整個 v1.2 跳過，行為與沒有這個功能時逐字相同）。
 * 回 {emps, empSet, greetFirst, formInstant, hoursLine, slots(分鐘陣列), greet:{emp:招呼語}, att:{emp:{ok, reqs, hours}}}。
 * 招呼語：個人覆寫 → 全體模板 → 預設；模板可含 {職稱}（取 org 職稱名）；不合格退預設。
 */
function apvNotifyExecCfg_(c, opts) {
  var x = opts && opts.exec;
  if (!x || typeof x !== 'object' || !Array.isArray(x.emps)) return null;
  var emps = [], empSet = {};
  x.emps.forEach(function (e) {
    var s = apvStr_(e).toUpperCase();
    if (/^DZY\d{3,4}$/.test(s) && !empSet[s] && emps.length < APV_NOTIFY_EXEC_MAX) { empSet[s] = true; emps.push(s); }
  });
  if (!emps.length) return null;
  var slots = [];
  (Array.isArray(x.slots) ? x.slots : []).forEach(function (s) {
    var t = apvNotifySlotMin_(s);
    if (t >= 0 && slots.indexOf(t) === -1 && slots.length < APV_NOTIFY_EXEC_SLOTS_MAX) slots.push(t);
  });
  if (!slots.length) slots = APV_NOTIFY_EXEC_SLOTS_DEFAULT.map(apvNotifySlotMin_);
  slots.sort(function (a, b) { return a - b; });
  var greet = {};
  emps.forEach(function (emp) {
    var person = c && c.byEmp ? c.byEmp[emp] : null;
    var tt = person && c.org && c.org.title ? c.org.title[person.title] : null;
    var tname = tt && tt.name ? apvStr_(tt.name) : '';
    var by = x.greetBy && typeof x.greetBy === 'object' ? x.greetBy[emp] : '';
    var cands = [by, x.greet, APV_NOTIFY_EXEC_GREET_DEFAULT];
    for (var i = 0; i < cands.length; i++) {
      if (typeof cands[i] !== 'string' || !cands[i]) continue;
      var g = cands[i].split('{職稱}').join(tname).trim();
      if (apvNotifyGreetOk_(g)) { greet[emp] = g; return; }
    }
    greet[emp] = '您好，目前有以下事項等您處理：';
  });
  var att = {};
  emps.forEach(function (emp) { att[emp] = (x.att && typeof x.att === 'object' && x.att[emp] && typeof x.att[emp] === 'object') ? x.att[emp] : { ok: false }; });
  return { emps: emps, empSet: empSet, greetFirst: x.greetFirst === true, formInstant: x.formInstant === true, hoursLine: x.hoursLine !== false, slots: slots, greet: greet, att: att };
}
function apvNotifyAttOk_(cfg, emp) { return !!(cfg && cfg.att[emp] && cfg.att[emp].ok === true); }

/** 出勤申請的冪等鍵：r:<店>|<id>#<DZY>；id 不合格式（含 | 或太長）就換成 ~ 加 sha256 前 24 字。總長 ≤80 */
function apvNotifyAttKey_(store, id, emp) {
  var rid = APV_NOTIFY_EXEC_ID_RE.test(id) ? id : '~' + apvSha256Hex_(id).slice(0, 24);
  return { ref: store + '|' + rid, key: 'r:' + store + '|' + rid + '#' + emp };
}

/** 工時未核定／等補單的行（只寫數字；沒有鍵、不觸發發送） */
function apvNotifyExecHoursLines_(cfg, emp) {
  var h = apvNotifyAttOk_(cfg, emp) && cfg.hoursLine ? cfg.att[emp].hours : null;
  if (!h || typeof h !== 'object') return [];
  var n = function (v) { var k = Math.floor(Number(v)); return (isFinite(k) && k > 0 && k <= 9999) ? k : 0; };
  var mon = function (ym) { var m = /^\d{4}-(\d{2})$/.exec(apvStr_(ym)); return m ? parseInt(m[1], 10) : 0; };
  var out = [];
  if (n(h.prevApprove) && mon(h.prevYm)) out.push('・' + mon(h.prevYm) + ' 月還有 ' + n(h.prevApprove) + ' 天沒核定');
  if (n(h.approve) && mon(h.ym)) out.push('・' + mon(h.ym) + ' 月還有 ' + n(h.approve) + ' 天沒核定');
  if (n(h.wait)) out.push('・結薪前還有 ' + n(h.wait) + ' 筆等補單');
  return out;
}

/**
 * 名單上每個人此刻按得下去的出勤申請 → 一把一把鍵。att[emp].ok 不是 true（讀不到、partial、pending）→ 該人這輪不產生任何 r（呼叫端另外保護既有 r 列不判 gone）。
 * 只留 store／id／kind／date；store 只認 APV_NOTIFY_STORES（空字串＝gf）、kind 只認請假／加班／出差／忘打卡、date 要 YYYY-MM-DD，其他整筆丟。
 * line＝<種類>｜<打卡店名>｜<M/D>（不寫姓名、假別、事由、時數）。
 */
function apvNotifyExecDue_(cfg) {
  var list = [];
  if (!cfg) return list;
  var names = {};
  try {
    if (typeof clkStores_ === 'function') clkStores_().forEach(function (r) { if (r.store_code) names[String(r.store_code).toLowerCase()] = apvStr_(r.store_name); });
  } catch (e) { names = {}; }
  cfg.emps.forEach(function (emp) {
    if (!apvNotifyAttOk_(cfg, emp)) return;
    var reqs = cfg.att[emp].reqs;
    if (!Array.isArray(reqs)) return;
    var seen = {};
    reqs.slice(0, APV_NOTIFY_EXEC_ATT_READ_MAX).forEach(function (q) {
      if (!q || typeof q !== 'object') return;
      var store = apvStr_(q.store).toLowerCase() || 'gf';
      var kind = apvStr_(q.kind);
      var id = apvStr_(q.id);
      var date = apvStr_(q.date);
      if (APV_NOTIFY_STORES.indexOf(store) === -1 || !APV_NOTIFY_EXEC_KINDS[kind] || !id || id.length > 200 || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
      var k = apvNotifyAttKey_(store, id, emp);
      if (seen[k.key]) return;
      seen[k.key] = true;
      var md = parseInt(date.slice(5, 7), 10) + '/' + parseInt(date.slice(8, 10), 10);
      list.push({ key: k.key, kind: 'r', ref_id: k.ref, rev: 0, step: 0, emp: emp, att: true, date: date, line: APV_NOTIFY_EXEC_KINDS[kind] + '｜' + (names[store] || store) + '｜' + md });
    });
  });
  return list;
}

/**
 * 名單上的人的全文（純函式）。p＝{greet, greetFirst, forms:[{line,isNew}], atts:[{line,isNew}], attFail, hours:[行]}。
 * 格式：greetFirst=false → 第一行「【表單簽核】招呼語」、第二行「待辦：…」；true → 第一行招呼語、第二行「【待辦提醒】…」。
 * 其後各段（沒東西的段整段不印）、結尾兩行（說明＋連結）。≤1000 字：先把出勤段降到 3 行、表單段降到 3 行、再只留各段標題與件數；連結那行永遠保留。
 */
function apvNotifyExecText_(p) {
  var forms = p.forms || [], atts = p.atts || [], hours = p.hours || [];
  var head = p.greetFirst ? p.greet : '【表單簽核】' + p.greet;
  var parts = [];
  if (forms.length) parts.push('表單簽核 ' + forms.length + ' 張');
  if (atts.length) parts.push('出勤申請 ' + atts.length + ' 件');
  var sum = (p.greetFirst ? '【待辦提醒】' : '待辦：') + (parts.length ? parts.join('、') : '請到管理系統查看');
  var tail = ['請到管理系統「待處理」查看、核准：', APV_NOTIFY_EXEC_URL];
  var NUM = ['一', '二', '三', '四'];
  function sec(title, items, unit, cap) {
    var newN = items.filter(function (x) { return x.isNew; }).length;
    var out = [title + '（' + items.length + ' ' + unit + (newN ? '，新 ' + newN : '') + '）'];
    var shown = items.slice(0, cap);
    shown.forEach(function (x) { out.push('・' + String(x.line).slice(0, 80) + (x.isNew ? '（新）' : '')); });
    if (cap > 0 && items.length > shown.length) out.push('…另 ' + (items.length - shown.length) + ' ' + unit);
    return out;
  }
  function build(formCap, attCap) {
    var blocks = [];
    if (forms.length) blocks.push(sec('表單簽核', forms, '張', formCap));
    if (atts.length) blocks.push(sec('出勤申請', atts, '件', attCap));
    else if (p.attFail) blocks.push(['出勤申請：暫時讀不到，請到管理系統查看']);
    if (hours.length) blocks.push(['工時核定'].concat(hours));
    var mid = [];
    blocks.forEach(function (b, i) { mid.push(NUM[i] + '、' + b[0]); for (var j = 1; j < b.length; j++) mid.push(b[j]); });
    return mid;
  }
  var tries = [[APV_NOTIFY_EXEC_FORM_LINES, APV_NOTIFY_EXEC_ATT_LINES], [APV_NOTIFY_EXEC_FORM_LINES, 3], [3, 3], [0, 0]];
  var mid;
  for (var i = 0; i < tries.length; i++) {
    mid = build(tries[i][0], tries[i][1]);
    var text = [head, sum].concat(mid, tail).join('\n');
    if (text.length <= APV_NOTIFY_TEXT_MAX) return text;
  }
  // 保險：標題與件數都放不下（幾乎不可能）→ 切正文、結尾兩行一定留
  var pre = [head, sum].join('\n') + '\n', post = '\n' + tail.join('\n');
  var room = Math.max(0, APV_NOTIFY_TEXT_MAX - pre.length - post.length - 1);
  return pre + mid.join('\n').slice(0, room) + '…' + post;
}

/** 名單上這個人此刻全部待辦（cur＝這輪 key→due 項目）→ apvNotifyExecText_ 的輸入；newKeys＝這一則的鍵（標「（新）」） */
function apvNotifyExecPart_(cfg, cur, emp, newKeys) {
  var isNew = {};
  newKeys.forEach(function (k) { isNew[k] = true; });
  var forms = [], atts = [];
  Object.keys(cur).sort().forEach(function (k) {
    var d = cur[k];
    if (d.emp !== emp) return;
    var it = { line: d.line, isNew: !!isNew[k], date: d.date || '', key: k };
    if (d.kind === 'r') atts.push(it); else forms.push(it);
  });
  atts.sort(function (a, b) {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  });
  return { greet: cfg.greet[emp], greetFirst: cfg.greetFirst, forms: forms, atts: atts, attFail: !apvNotifyAttOk_(cfg, emp), hours: apvNotifyExecHoursLines_(cfg, emp) };
}

// ============================================================
// 3. claim（jobs 專用）
// ============================================================

/**
 * mini 呼叫：算現在輪到誰 → 比對 apv_notify → 回待發清單。
 *   apvNotifyClaim_(nowMs, limit, opts)；limit＝一次最多幾人（上限 20）；opts.backfill===false＝這是第一次 claim（分頁還沒建）時，
 *   當下已經在等的單全記 seeded（不補發）；預設（沒給或給 true）＝補發，每人合併一則（大腦 2026-12-23 定案）。分頁已存在時 opts 不起作用。
 * 回 {ok:true, items:[{emp, op, keys:[≤20], to:[{store, emp_id}], text}], stat:{due, pending, failed7d, noLine7d, cappedMonth, errors}} 或 {ok:false, error:'busy'|'not_inited'|'bad_sheet'}。
 * keys 最多回 20 把（打卡端的上限）；同一則裡超過 20 把的其餘鍵也歸同一個 op（mark 靠 op 對上）。
 */
function apvNotifyClaim_(nowMs, limit, opts) {
  var now = Number(nowMs) || apvNow_();
  var max = Math.min(Math.max(parseInt(limit, 10) || APV_NOTIFY_LIMIT_MAX, 1), APV_NOTIFY_LIMIT_MAX);
  var backfill = !(opts && opts.backfill === false);
  var execOnly = !!(opts && opts.execOnly === true);   // v1.3：只處理名單上的人（mini 在 08:00 以前的「名單時段」呼叫）：名單外的人不建列、不判 gone、不選進這一輪、不刪舊列＝一個字都不動
  var noop = function () { return { ok: true, items: [], stat: { due: 0, pending: 0, failed7d: 0, noLine7d: 0, cappedMonth: 0, errors: 0 } }; };
  return apvWithLock_(function () {
    if (!apvReady_()) return apvNotInited_();
    var existed = !!stfSheet_(APV_NOTIFY_SHEET);
    if (execOnly && !existed) return noop();   // 分頁還沒建（第一次 claim 要照 backfill 規則處理所有人）：留給正常那一輪，不在這裡建
    if (!existed) {
      try { apvRemitEnsure_(APV_NOTIFY_SHEET, APV_NOTIFY_HEADERS); } catch (e) { return apvFail_('bad_sheet', 'apv_notify 表頭與程式不一致'); }
    }
    var c = apvEnter_Anon_();
    var due = apvNotifyDue_(c);
    var cfg = apvNotifyExecCfg_(c, opts);   // null＝沒設名單：下面所有 v1.2 的分支都不進，行為與改前逐字相同
    if (cfg) due.list = due.list.concat(apvNotifyExecDue_(cfg));
    if (execOnly && !cfg) return noop();
    var inScope = function (emp) { return !execOnly || !!cfg.empSet[emp]; };
    if (execOnly) due.list = due.list.filter(function (d) { return inScope(d.emp); });
    // 新列／復活的 next_at：出勤（r）一律等時段；名單上的人的表單簽核（f、m）也等時段（v1.3，除非 formInstant）；其他人照舊 1 分鐘後（合併連續核准）
    var nextAtOf = function (d) {
      if (cfg && (d.kind === 'r' || (cfg.empSet[d.emp] && !cfg.formInstant))) return apvNotifyNextSlot_(now, cfg.slots);
      return now + APV_NOTIFY_WAIT_MS;
    };
    var maps = apvNotifyMaps_();
    var rows = apvNotifyRows_();
    var prevCount = rows.length;
    var dirty = false;
    var byKey = {}, cur = {}, total = {};
    rows.forEach(function (o) { byKey[o.key] = o; });
    due.list.forEach(function (d) { cur[d.key] = d; total[d.emp] = (total[d.emp] || 0) + 1; });

    // 新鍵 → 一列（沒有打卡對照也照樣排進去：打卡端另有行政群綁定表，用 DZY 編號查；第一次又不補發就記 seeded）；退回後又輪到、從沒送過的 gone 鍵（改派走又改派回來）→ 復活
    due.list.forEach(function (d) {
      var o = byKey[d.key];
      if (!o) {
        o = { key: d.key, kind: d.kind, ref_id: d.ref_id, rev: d.rev, step: d.step, emp: d.emp, state: 'pending', op: '', tries: 0, next_at: nextAtOf(d), last_code: '', created_at: now, claim_at: 0, done_at: 0 };
        if (!existed && !backfill) { o.state = 'seeded'; o.next_at = 0; o.done_at = now; }
        rows.push(o); byKey[d.key] = o; dirty = true;
      } else if (o.state === 'gone' && o.last_code !== APV_NOTIFY_GONE_SENDING) {   // gone 且不是「送出中被判 gone」（沒進過 sent；失敗等重試的、從沒 claim 過的都算）→ 復活，tries 歸零（不會因此直接 failed）
        o.state = 'pending'; o.tries = 0; o.next_at = nextAtOf(d); o.done_at = 0; dirty = true;
      }
    });
    // 已不在現況的 pending／sending（已核准、撤回、作廢、改派走、換人）→ gone，不發
    rows.forEach(function (o) {
      if (!inScope(o.emp)) return;
      if ((o.state === 'pending' || o.state === 'sending') && !cur[o.key]) {
        if (o.kind === 'r' && cfg && cfg.empSet[o.emp] && !apvNotifyAttOk_(cfg, o.emp)) return;   // 出勤資料這輪讀不到（營運系統忙、被拒、partial）：不判 gone、這輪也不選，等讀得到再比
        if (o.state === 'sending') o.last_code = APV_NOTIFY_GONE_SENDING;   // 已送光復、結果還沒回來就被判 gone：訊息可能已發出，之後輪到同一人也不再發（避免重複）
        o.state = 'gone'; o.next_at = 0; o.done_at = now; dirty = true;
      }
    });

    // 選這一輪要發的：pending 且 next_at 到了的人（連同他其他還沒重試過的 pending 一起合併一則）＋ sending 逾 15 分鐘的（沿用原 op、自成一組）
    var groups = [], pendBy = {}, staleBy = {};
    rows.forEach(function (o) {
      if (!inScope(o.emp)) return;
      if (o.kind === 'r' && !cur[o.key]) return;   // 只有上面「讀不到不動」的出勤列會走到這裡：不選進這一輪
      if (o.state === 'pending') (pendBy[o.emp] = pendBy[o.emp] || []).push(o);
      else if (o.state === 'sending' && o.op && o.claim_at <= now - APV_NOTIFY_STALE_MS) (staleBy[o.op] = staleBy[o.op] || []).push(o);
    });
    Object.keys(pendBy).forEach(function (emp) {
      var ready = pendBy[emp].filter(function (o) { return o.next_at <= now; });
      if (!ready.length) return;
      var mine = pendBy[emp].filter(function (o) { return o.next_at <= now || o.tries === 0; });
      groups.push({ emp: emp, rows: mine, op: '' });
    });
    Object.keys(staleBy).forEach(function (op) { groups.push({ emp: staleBy[op][0].emp, rows: staleBy[op], op: op }); });
    groups.forEach(function (g) { g.at = g.rows.reduce(function (m, o) { return Math.min(m, o.created_at); }, Infinity); });
    groups.sort(function (a, b) { return a.at - b.at || (a.emp < b.emp ? -1 : a.emp > b.emp ? 1 : 0); });

    var items = [];
    groups.slice(0, max).forEach(function (g) {
      var keys = g.rows.map(function (o) { return o.key; }).sort();
      var op = g.op || apvNotifyOp_(keys);
      g.rows.forEach(function (o) { o.state = 'sending'; o.op = op; o.claim_at = now; });
      dirty = true;
      if (cfg && cfg.empSet[g.emp]) {   // 名單上的人：招呼語＋此刻全部待辦；fmt 只給 mini 分批用（mini 不送給打卡端）
        items.push({ emp: g.emp, op: op, keys: keys.slice(0, APV_NOTIFY_KEYS_MAX), to: maps[g.emp] || [], text: apvNotifyExecText_(apvNotifyExecPart_(cfg, cur, g.emp, keys)), fmt: 'exec' });
        return;
      }
      var lines = keys.map(function (k) { return cur[k].line; });
      items.push({ emp: g.emp, op: op, keys: keys.slice(0, APV_NOTIFY_KEYS_MAX), to: maps[g.emp] || [], text: apvNotifyText_(lines, total[g.emp] || keys.length) });
    });

    // 終態超過 120 天的列順手刪（一次最多 200 列，最舊的先）
    // execOnly 時只清名單上的人的列（inScope）；名單外的人的列一個字都不動。沒帶 execOnly 時 inScope 恆為真＝與改前逐字相同
    var old = rows.filter(function (o) { return inScope(o.emp) && APV_NOTIFY_FINAL.indexOf(o.state) !== -1 && o.done_at && o.done_at < now - APV_NOTIFY_KEEP_MS; })
      .sort(function (a, b) { return a.done_at - b.done_at; }).slice(0, APV_NOTIFY_PURGE_MAX);
    if (old.length) {
      var drop = {};
      old.forEach(function (o) { drop[o.key] = true; });
      rows = rows.filter(function (o) { return !drop[o.key]; });
      dirty = true;
    }
    if (dirty) apvNotifyWrite_(rows, prevCount);

    var s7 = now - 7 * APV_NOTIFY_DAY_MS, ym = apvMonth_(now);
    var stat = { due: due.list.length, pending: 0, failed7d: 0, noLine7d: 0, cappedMonth: 0, errors: due.errors };
    rows.forEach(function (o) {
      if (o.state === 'pending') stat.pending++;
      else if (o.state === 'failed' && o.done_at >= s7) stat.failed7d++;
      else if (o.state === 'no_line' && o.done_at >= s7) stat.noLine7d++;
      else if (o.state === 'capped' && o.done_at && apvMonth_(o.done_at) === ym) stat.cappedMonth++;
    });
    return { ok: true, items: items, stat: stat };
  });
}

// ============================================================
// 3b. 名單專屬模式關閉前的「記已處理」（v1.4；jobs 專用）
// ============================================================

/**
 * mini 在「名單專屬模式剛關掉」的第一輪、第一次正常 claim 之前呼叫一次（opts.exec.emps＝名單，沒名單就不帶）。
 * 名單專屬模式期間名單外的人沒有任何 apv_notify 列；若直接恢復正常 claim，分頁已存在、這些人又沒有列，所有「現在已經在等」的單會被當新鍵、1 分鐘後一次補發。
 * 所以先把名單外的人現況的鍵記成 seeded（沒列就建、列還是 pending／可復活的 gone 就改）；之後新來的單照一般規則發。
 * 不碰名單上的人的列、不碰 sending／sent 等其他狀態；分頁還沒建＝什麼都不做（第一次 claim 照 backfill 規則）。
 * 回 {ok:true, seeded:n} 或 {ok:false, error}。呼叫不到這個函式（平台還是舊版）→ mini 不會繼續正常 claim。
 */
function apvNotifySeed_(nowMs, opts) {
  var now = Number(nowMs) || apvNow_();
  return apvWithLock_(function () {
    if (!apvReady_()) return apvNotInited_();
    if (!stfSheet_(APV_NOTIFY_SHEET)) return { ok: true, seeded: 0 };
    var c = apvEnter_Anon_();
    var due = apvNotifyDue_(c);
    var cfg = apvNotifyExecCfg_(c, opts);
    var rows = apvNotifyRows_();
    var prevCount = rows.length;
    var byKey = {};
    rows.forEach(function (o) { byKey[o.key] = o; });
    var n = 0;
    due.list.forEach(function (d) {
      if (cfg && cfg.empSet[d.emp]) return;
      var o = byKey[d.key];
      if (!o) {
        o = { key: d.key, kind: d.kind, ref_id: d.ref_id, rev: d.rev, step: d.step, emp: d.emp, state: 'seeded', op: '', tries: 0, next_at: 0, last_code: '', created_at: now, claim_at: 0, done_at: now };
        rows.push(o); byKey[d.key] = o; n++;
      } else if (o.state === 'pending' || (o.state === 'gone' && o.last_code !== APV_NOTIFY_GONE_SENDING)) {
        o.state = 'seeded'; o.next_at = 0; o.done_at = now; n++;
      }
    });
    if (n) apvNotifyWrite_(rows, prevCount);
    return { ok: true, seeded: n };
  });
}

// ============================================================
// 4. mark（jobs 專用）
// ============================================================

/**
 * mini 呼叫：記這一批的結果。results＝[{op, keys, result, code?}]（result 見 apvNotifyOutcome_；hub_ 開頭＝整批錯）。
 * 以 op 對列：只更新 state 還是 sending 且 op 相同的列（已被判 gone、或逾時改由新 op 重送的列，晚到的結果不算）；keys 只是對照用，不影響結果。
 * 回 {ok:true, marked:n} 或 {ok:false, error}。第三參數 nowMs 只給測試。
 */
function apvNotifyMark_(results, nowMs) {
  if (!Array.isArray(results)) return apvFail_('bad_request', 'results 要是陣列');
  var now = Number(nowMs) || apvNow_();
  return apvWithLock_(function () {
    if (!apvReady_() || !stfSheet_(APV_NOTIFY_SHEET)) return apvNotInited_();
    var rows = apvNotifyRows_();
    var marked = 0;
    results.slice(0, 200).forEach(function (r) {
      if (!r || typeof r !== 'object') return;
      var op = apvStr_(r.op);
      if (!op) return;
      var res = apvStr_(r.result);
      var code = apvStr_(r.code === undefined || r.code === null || r.code === '' ? res : r.code).replace(/[^A-Za-z0-9_]/g, '').slice(0, 30);
      var out = apvNotifyOutcome_(res);
      rows.forEach(function (o) {
        if (o.state !== 'sending' || o.op !== op) return;
        o.last_code = code;
        if (out.k === 'done') { o.state = out.state; o.done_at = now; o.next_at = 0; }
        else if (out.k === 'hold') { o.state = 'pending'; o.next_at = now + APV_NOTIFY_HOLD_MS; }
        else {
          o.tries += 1;
          if (o.tries >= APV_NOTIFY_MAX_TRIES) { o.state = 'failed'; o.done_at = now; o.next_at = 0; }
          else { o.state = 'pending'; o.next_at = now + APV_NOTIFY_RETRY_MS[o.tries - 1]; }
        }
        marked++;
      });
    });
    if (marked) apvNotifyWrite_(rows, rows.length);
    return { ok: true, marked: marked };
  });
}

// ============================================================
// 5. dry 模式預覽（jobs 專用；只讀：不建分頁、不寫入）
// ============================================================

/** 開開關前看量：同 claim 的算法，回「這一刻會發給幾個人、幾行」。回 {ok:true, people, lines, keys, noMap} 或 {ok:false, error} */
function apvNotifyPreview_(nowMs, opts) {
  return apvWithLock_(function () {
    if (!apvReady_()) return apvNotInited_();
    var c = apvEnter_Anon_();
    var due = apvNotifyDue_(c);
    var cfg = apvNotifyExecCfg_(c, opts);
    if (cfg && opts && opts.execOnly === true) due.list = due.list.filter(function (d) { return !!cfg.empSet[d.emp]; });   // v1.4 名單專屬模式：只算名單上的人
    var execDue = cfg ? apvNotifyExecDue_(cfg) : [];
    var maps = apvNotifyMaps_();
    var byKey = {};
    apvNotifyRows_().forEach(function (o) { byKey[o.key] = o; });
    var per = {}, noMap = {}, keys = 0;
    due.list.forEach(function (d) {
      var o = byKey[d.key];
      if (o && !(o.state === 'pending' || o.state === 'sending' || (o.state === 'gone' && o.last_code !== APV_NOTIFY_GONE_SENDING))) return;   // 已經有終態（發過、沒綁、失敗…）的不會再發
      if (!maps[d.emp]) noMap[d.emp] = true;   // 沒有打卡對照也算（打卡端用 DZY 編號查行政群綁定表）；只是回報有幾人走這條
      per[d.emp] = (per[d.emp] || 0) + 1;
      keys++;
    });
    var lines = 0;
    Object.keys(per).forEach(function (emp) { lines += Math.min(per[emp], APV_NOTIFY_LINES_MAX) + (per[emp] > APV_NOTIFY_LINES_MAX ? 1 : 0); });
    var out = { ok: true, people: Object.keys(per).length, lines: lines, keys: keys, noMap: Object.keys(noMap).length, errors: due.errors };
    if (cfg) {   // 名單上的人另外算（上面 people／lines／keys 的算法不變）：幾位會收到、全文大約幾行（表單與出勤各自受行數上限）
      var ex = {};
      due.list.concat(execDue).forEach(function (d) {
        if (!cfg.empSet[d.emp]) return;
        var o = byKey[d.key];
        if (o && !(o.state === 'pending' || o.state === 'sending' || (o.state === 'gone' && o.last_code !== APV_NOTIFY_GONE_SENDING))) return;
        var e = ex[d.emp] = ex[d.emp] || { f: 0, a: 0 };
        if (d.kind === 'r') e.a++; else e.f++;
      });
      var exLines = 0;
      Object.keys(ex).forEach(function (emp) {
        exLines += Math.min(ex[emp].f, APV_NOTIFY_EXEC_FORM_LINES) + (ex[emp].f > APV_NOTIFY_EXEC_FORM_LINES ? 1 : 0) + Math.min(ex[emp].a, APV_NOTIFY_EXEC_ATT_LINES) + (ex[emp].a > APV_NOTIFY_EXEC_ATT_LINES ? 1 : 0);
      });
      out.execPeople = Object.keys(ex).length;
      out.execLines = exLines;
    }
    return out;
  });
}
