/**
 * 匯款清單「薪資」分頁（2026-12-09，主管定案做法 C；docs/remit-salary/progress.md）
 *
 * 金額與名單一律由薪資後端給（打卡 Apps Script 的 payroll_net_list，經 Mac mini 代轉，只回已鎖定月份）；
 * 平台這邊只記「哪一位、哪個月、哪一店，用多少錢標記已匯款」——標記當下的金額存下來，
 * 之後薪資解鎖重算、金額變了，畫面拿現在的實付跟這裡存的比，不同就標紅「金額已變動」（不擋解鎖）。
 *
 * 權限（定案第 2 題）：platform.remit「而且」有薪資門市權限（payroll.store@X；系統管理者 * 或財務部／人資部／管理部 payroll.admin＝全部門市）。
 *   只能看、標記自己負責門市的列；一個條件都不能少。
 *
 * ⚠ 這一節**不推損益**：不寫 apv_pnl、不寫 apv_remit_extra、不呼叫任何外部網址（tests/remit-salary.mock.test.mjs 掃原始碼守）。
 * ⚠ 不改 Approvals.gs：只沿用它的小工具（apvRemitEnter_、apvStr_、apvDateOk_、apvRows_、apvPutRow_、apvAppendObj_、apvRemitEnsure_…）。
 */

var APV_SHEET_SALARY_PAID = 'apv_salary_paid';
var APV_SALARY_PAID_HEADERS = ['ym', 'store', 'emp_id', 'name', 'amount', 'paid_date', 'by', 'at', 'state', 'note', 'updated_at'];
var APV_SHEET_SALARY_PAID_LOG = 'apv_salary_paid_log';
var APV_SALARY_PAID_LOG_HEADERS = ['at', 'actor', 'action', 'ym', 'store', 'emp_id', 'amount', 'paid_date', 'note'];
var APV_SALARY_MARK_MAX = 500;               // 一次最多標幾筆（一家店一個月的人數遠低於這個）
var APV_SALARY_AMOUNT_MAX = 10000000;        // 單筆上限（防打錯）

/** 進場：匯款清單權限＋薪資門市權限。回 c（apvRemitEnter_ 的內容）加 scope：'*' 或店碼陣列（非空） */
function apvSalaryEnter_(token) {
  var c = apvRemitEnter_(token);
  if (!c.ok) return c;
  var all = permPayrollAll_(c.perms);
  var stores = all ? [] : permPayrollStoresOf_(c.perms);
  if (!all && !stores.length) return apvForbidden_('沒有薪資門市的權限（匯款清單的薪資分頁要兩個權限都有）');
  c.salaryScope = all ? '*' : stores;
  return c;
}

function apvSalaryInScope_(c, store) {
  return c.salaryScope === '*' || c.salaryScope.indexOf(store) !== -1;
}

function apvSalaryYmOk_(ym) { return /^\d{4}-(0[1-9]|1[0-2])$/.test(ym); }
function apvSalaryStoreOk_(s) { return /^[A-Z0-9]{2,12}$/.test(s); }   // 同 Perms.gs PERM_PAYROLL_STORE_RE（薪資後端回的店碼一律大寫）
function apvSalaryEmpOk_(s) { return typeof s === 'string' && s.length >= 1 && s.length <= 30 && !/[\s\u0000-\u001f]/.test(s); }
function apvSalaryKey_(ym, store, emp) { return ym + '|' + store + '|' + emp; }

/** 讀標記表：{ key: {row, o} }（ym、store、emp_id 都 trim；amount 轉數字） */
function apvSalaryRead_() {
  var out = {};
  if (!stfSheet_(APV_SHEET_SALARY_PAID)) return out;
  apvRows_(APV_SHEET_SALARY_PAID, APV_SALARY_PAID_HEADERS).forEach(function (r) {
    var o = r.o;
    var ym = apvStr_(o.ym), st = apvStr_(o.store), emp = apvStr_(o.emp_id);
    if (!ym || !st || !emp) return;
    out[apvSalaryKey_(ym, st, emp)] = { row: r.row, o: {
      ym: ym, store: st, emp_id: emp, name: apvStr_(o.name), amount: Number(apvStr_(o.amount)) || 0,
      paid_date: apvStr_(o.paid_date), by: apvStr_(o.by), at: Number(o.at) || 0, state: apvStr_(o.state), note: apvStr_(o.note),
      updated_at: Number(o.updated_at) || 0 } };
  });
  return out;
}

function apvSalaryLog_(c, action, o) {
  apvRemitEnsure_(APV_SHEET_SALARY_PAID_LOG, APV_SALARY_PAID_LOG_HEADERS);
  apvAppendObj_(APV_SHEET_SALARY_PAID_LOG, APV_SALARY_PAID_LOG_HEADERS, { at: c.now, actor: c.actor, action: action, ym: o.ym, store: o.store,
    emp_id: o.emp_id, amount: o.amount, paid_date: o.paid_date, note: o.note });
}

/** action apvSalaryPaidList {ym}：這個月（薪資月份）負責門市的已匯款標記。純讀取 */
function handleApvSalaryPaidList_(token, payload) {
  var c = apvSalaryEnter_(token);
  if (!c.ok) return c;
  payload = payload || {};
  var ym = apvStr_(payload.ym);
  if (!apvSalaryYmOk_(ym)) return apvFail_('bad_request', 'ym 格式要是 YYYY-MM');
  var all = apvSalaryRead_();
  var rows = [];
  Object.keys(all).forEach(function (k) {
    var o = all[k].o;
    if (o.ym !== ym || !apvSalaryInScope_(c, o.store)) return;
    rows.push({ ym: o.ym, store: o.store, emp_id: o.emp_id, name: o.name, amount: o.amount, paid_date: o.paid_date, state: o.state === 'paid' ? 'paid' : 'unpaid',
      by: o.by, by_name: o.by ? apvName_(c, o.by) : '', at: o.at, note: o.note });
  });
  rows.sort(function (a, b) { return apvCmp_(a.store, b.store) || apvCmp_(a.emp_id, b.emp_id); });
  return { ok: true, data: { ym: ym, rows: rows, today: apvTodayYmd_(c.now), scope: c.salaryScope } };
}

/**
 * action apvSalaryPaidMark {ym, paid_date, note?, items:[{store, emp_id, name, amount}]}：一次標記多位已匯款（同一個匯款日）。
 * amount＝畫面上那一刻的實付（正整數）；負數、0 不能標（定案第 6 題）。整批檢查都過才寫，任何一筆不行整批不寫。
 */
function handleApvSalaryPaidMark_(token, payload) {
  var c = apvSalaryEnter_(token);
  if (!c.ok) return c;
  payload = payload || {};
  var ym = apvStr_(payload.ym);
  if (!apvSalaryYmOk_(ym)) return apvFail_('bad_request', 'ym 格式要是 YYYY-MM');
  var pd = apvStr_(payload.paid_date);
  if (!apvDateOk_(pd)) return apvFail_('bad_request', '請填匯款日');
  if (apvCmp_(pd, apvTodayYmd_(c.now)) > 0) return apvFail_('bad_request', '匯款日不能是未來的日子');
  var note = apvStr_(payload.note);
  if (note.length > APV_NOTE_MAX) return apvFail_('bad_request', '備註最多 200 字');
  var items = payload.items;
  if (!Array.isArray(items) || !items.length) return apvFail_('bad_request', '請勾選要標記的同仁');
  if (items.length > APV_SALARY_MARK_MAX) return apvFail_('bad_request', '一次最多標記 ' + APV_SALARY_MARK_MAX + ' 筆');
  var clean = [], seen = {};
  for (var i = 0; i < items.length; i++) {
    var it = items[i] || {};
    var st = apvStr_(it.store), emp = apvStr_(it.emp_id), name = apvStr_(it.name).slice(0, 60);
    if (!apvSalaryStoreOk_(st) || !apvSalaryEmpOk_(emp)) return apvFail_('bad_request', '第 ' + (i + 1) + ' 筆的門市或員工編號不對');
    if (!apvSalaryInScope_(c, st)) return apvForbidden_('「' + st + '」不在你負責的薪資門市');
    var amt = it.amount;
    if (typeof amt !== 'number' || !isFinite(amt) || Math.floor(amt) !== amt || amt <= 0 || amt > APV_SALARY_AMOUNT_MAX) {
      return apvFail_('bad_request', (name || emp) + ' 的金額不能標記（要是大於 0 的整數）');
    }
    var k = apvSalaryKey_(ym, st, emp);
    if (seen[k]) return apvFail_('bad_request', (name || emp) + ' 重複了');
    seen[k] = 1;
    clean.push({ k: k, store: st, emp_id: emp, name: name, amount: amt });
  }
  var cur = apvSalaryRead_();
  var dup = clean.filter(function (x) { return cur[x.k] && cur[x.k].o.state === 'paid'; });
  if (dup.length) {
    return { ok: false, error: 'conflict', message: '這幾位剛被別人標記過，請重新整理：' + dup.map(function (x) { return x.name || x.emp_id; }).join('、'),
      cells: dup.map(function (x) { return x.store + '|' + x.emp_id; }) };
  }
  apvRemitEnsure_(APV_SHEET_SALARY_PAID, APV_SALARY_PAID_HEADERS);
  clean.forEach(function (x) {
    var o = { ym: ym, store: x.store, emp_id: x.emp_id, name: x.name, amount: x.amount, paid_date: pd, by: c.actor, at: c.now, state: 'paid', note: note, updated_at: c.now };
    var rm = cur[x.k];
    if (rm) apvPutRow_(APV_SHEET_SALARY_PAID, APV_SALARY_PAID_HEADERS, rm.row, o);
    else apvAppendObj_(APV_SHEET_SALARY_PAID, APV_SALARY_PAID_HEADERS, o);
    apvSalaryLog_(c, 'paid', o);
  });
  return { ok: true, data: { count: clean.length, paid_date: pd } };
}

/** action apvSalaryPaidUnmark {ym, store, emp_id, reason}：標錯取消（要寫原因） */
function handleApvSalaryPaidUnmark_(token, payload) {
  var c = apvSalaryEnter_(token);
  if (!c.ok) return c;
  payload = payload || {};
  var ym = apvStr_(payload.ym), st = apvStr_(payload.store), emp = apvStr_(payload.emp_id);
  if (!apvSalaryYmOk_(ym) || !apvSalaryStoreOk_(st) || !apvSalaryEmpOk_(emp)) return apvFail_('bad_request', '月份、門市或員工編號不對');
  if (!apvSalaryInScope_(c, st)) return apvForbidden_('「' + st + '」不在你負責的薪資門市');
  var reason = apvText_(payload.reason, 1, APV_NOTE_MAX);
  if (reason === null) return apvFail_('bad_request', '取消要寫原因');
  var rm = apvSalaryRead_()[apvSalaryKey_(ym, st, emp)];
  if (!rm || rm.o.state !== 'paid') return apvFail_('conflict', '這位還沒標記匯款（可能剛被別人取消），請重新整理');
  var o = { ym: ym, store: st, emp_id: emp, name: rm.o.name, amount: rm.o.amount, paid_date: '', by: c.actor, at: c.now, state: 'unpaid', note: reason, updated_at: c.now };
  apvPutRow_(APV_SHEET_SALARY_PAID, APV_SALARY_PAID_HEADERS, rm.row, o);
  apvSalaryLog_(c, 'unpaid', { ym: ym, store: st, emp_id: emp, amount: rm.o.amount, paid_date: rm.o.paid_date, note: reason });
  return { ok: true, data: { state: 'unpaid' } };
}
