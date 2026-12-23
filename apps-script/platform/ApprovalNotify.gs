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
  return apvWithLock_(function () {
    if (!apvReady_()) return apvNotInited_();
    var existed = !!stfSheet_(APV_NOTIFY_SHEET);
    if (!existed) {
      try { apvRemitEnsure_(APV_NOTIFY_SHEET, APV_NOTIFY_HEADERS); } catch (e) { return apvFail_('bad_sheet', 'apv_notify 表頭與程式不一致'); }
    }
    var c = apvEnter_Anon_();
    var due = apvNotifyDue_(c);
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
        o = { key: d.key, kind: d.kind, ref_id: d.ref_id, rev: d.rev, step: d.step, emp: d.emp, state: 'pending', op: '', tries: 0, next_at: now + APV_NOTIFY_WAIT_MS, last_code: '', created_at: now, claim_at: 0, done_at: 0 };
        if (!existed && !backfill) { o.state = 'seeded'; o.next_at = 0; o.done_at = now; }
        rows.push(o); byKey[d.key] = o; dirty = true;
      } else if (o.state === 'gone' && o.last_code !== APV_NOTIFY_GONE_SENDING) {   // gone 且不是「送出中被判 gone」（沒進過 sent；失敗等重試的、從沒 claim 過的都算）→ 復活，tries 歸零（不會因此直接 failed）
        o.state = 'pending'; o.tries = 0; o.next_at = now + APV_NOTIFY_WAIT_MS; o.done_at = 0; dirty = true;
      }
    });
    // 已不在現況的 pending／sending（已核准、撤回、作廢、改派走、換人）→ gone，不發
    rows.forEach(function (o) {
      if ((o.state === 'pending' || o.state === 'sending') && !cur[o.key]) {
        if (o.state === 'sending') o.last_code = APV_NOTIFY_GONE_SENDING;   // 已送光復、結果還沒回來就被判 gone：訊息可能已發出，之後輪到同一人也不再發（避免重複）
        o.state = 'gone'; o.next_at = 0; o.done_at = now; dirty = true;
      }
    });

    // 選這一輪要發的：pending 且 next_at 到了的人（連同他其他還沒重試過的 pending 一起合併一則）＋ sending 逾 15 分鐘的（沿用原 op、自成一組）
    var groups = [], pendBy = {}, staleBy = {};
    rows.forEach(function (o) {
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
      var lines = keys.map(function (k) { return cur[k].line; });
      g.rows.forEach(function (o) { o.state = 'sending'; o.op = op; o.claim_at = now; });
      dirty = true;
      items.push({ emp: g.emp, op: op, keys: keys.slice(0, APV_NOTIFY_KEYS_MAX), to: maps[g.emp] || [], text: apvNotifyText_(lines, total[g.emp] || keys.length) });
    });

    // 終態超過 120 天的列順手刪（一次最多 200 列，最舊的先）
    var old = rows.filter(function (o) { return APV_NOTIFY_FINAL.indexOf(o.state) !== -1 && o.done_at && o.done_at < now - APV_NOTIFY_KEEP_MS; })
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
function apvNotifyPreview_(nowMs) {
  return apvWithLock_(function () {
    if (!apvReady_()) return apvNotInited_();
    var c = apvEnter_Anon_();
    var due = apvNotifyDue_(c);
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
    return { ok: true, people: Object.keys(per).length, lines: lines, keys: keys, noMap: Object.keys(noMap).length, errors: due.errors };
  });
}
