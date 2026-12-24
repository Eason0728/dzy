/**
 * Eval.gs — 績效評核（docs/eval/spec.md；契約 plan.md「共用契約」）
 * 舊站 mala-eval（只給新竹光復）搬進管理系統、四個「品牌」各一套題目與表：mzt、mala、yiwu、ck。
 *
 * 1. 常數與分頁　2. 小工具　3. 脈絡（evEnter_）與範圍（evScope_）　4. 題庫與表
 * 5. 同仁：evMe、evPeerSubmit、evSelfSubmit、evMyScores
 * 6. 主管：evNewbieList、evNewbieSubmit、evUnitResults、evPersonDetail、evSupSave
 * 7. 設定：evSetup、evBankSave、evTplSave、evWageSave、evGradeSave、evFinalize、evUnfinalize、evImportPreview、evImportCommit
 *
 * 規矩：
 * - 互評原始分數（誰給誰幾分）永遠不出現在任何回應；只回彙總（EvalCalc.gs evAggregate_）。
 * - 季度與填寫窗由後端判斷，不信前端。每筆送出存當下題目文字（labels），之後改題不會對錯題。
 * - 權限碼 platform.eval-manage／platform.eval-brand／platform.eval-all／platform.eval-admin（Perms.gs）；預設規則 EV_PERM_DEFAULT_RULES 由 evSetup 補進 perm_map。
 * - 依賴：Staff.gs（組織、同仁列）、ApprovalRoute.gs apvPerson_、Approvals.gs apvDirectory_、Auth.gs、Perms.gs、EvalCalc.gs。
 */

// ============================================================
// 1. 常數
// ============================================================

var EV_BRANDS = ['mzt', 'mala', 'yiwu', 'ck'];
var EV_SETS = ['pt_att', 'pt_perf', 'ft_att'];
var EV_NEWBIE_SINCE = '2026-11-20';   // 到職日早於這天不觸發新人考核（上線 2026-12-20 前一個月）

var EV_SH = {
  bank: 'ev_bank', tpl: 'ev_kpi_tpl', assign: 'ev_kpi_assign', wage: 'ev_wage', grade: 'ev_grade',
  peer: 'ev_peer', self: 'ev_self', msg: 'ev_msg', sup: 'ev_sup', newbie: 'ev_newbie', fin: 'ev_final', hist: 'ev_hist'
};
var EV_H = {
  bank: ['brand', 'set', 'ord', 'key', 'label', 'levels', 'active', 'updated_at', 'updated_by'],
  tpl: ['brand', 'title', 'ord', 'key', 'type', 'label', 'target', 'a', 'b', 'c', 'd', 'weight'],
  assign: ['emp_no', 'brand', 'title', 'updated_at', 'updated_by'],
  wage: ['brand', 'ord', 'range_text', 'wage'],
  grade: ['brand', 'grade', 'min_score', 'bonus_base'],
  peer: ['quarter', 'unit', 'rater', 'ratee', 'att', 'perf', 'labels', 'at'],
  self: ['quarter', 'unit', 'emp_no', 'att', 'perf', 'labels', 'at'],
  msg: ['quarter', 'from', 'kind', 'to', 'text', 'anon', 'at'],
  sup: ['quarter', 'ratee', 'kpi', 'tpl_title', 'adj_att', 'adj_perf', 'adj_reason', 'feedback', 'by', 'at'],
  newbie: ['emp_no', 'unit', 'hire_date', 'rater', 'att', 'perf', 'labels', 'at'],
  fin: ['quarter', 'unit', 'emp_no', 'kind', 'result', 'by', 'at'],
  hist: ['quarter', 'emp_no', 'kind', 'result', 'src', 'by', 'at']
};

// 權限預設規則：[ladder, dept, title, perm]（Q5 A：全依單位＋職稱；Eason 可在權限設定改）
var EV_PERM_DEFAULT_RULES = (function () {
  var out = [];
  var add = function (ladder, dept, titles, perms) {
    titles.forEach(function (t) { perms.forEach(function (p) { out.push([ladder, dept, t, p]); }); });
  };
  add('store', '', ['sm', 'am', 'fm'], ['platform.eval-manage']);
  add('store', '', ['rdd'], ['platform.eval-manage', 'platform.eval-brand']);
  add('office', '', ['osv', 'odir'], ['platform.eval-manage', 'platform.eval-brand']);
  add('hq', 'hr', ['*'], ['platform.eval-all']);
  add('hq', '', ['ceo', 'gm', 'chair'], ['platform.eval-all', 'platform.eval-manage']);   // manage：廚藝總監 rdd 的上一層是執行長以上（審查 2026-10-26 #2）
  add('hq', 'hr', ['hm'], ['platform.eval-admin']);
  return out;
})();

// 等第與時薪預設（舊站值；evSetup 給四品牌各寫一份，之後各自改）
var EV_WAGE_DEFAULT = [['96 分以上', '340'], ['91～95 分', '300'], ['86～90 分', '280'], ['81～85 分', '230'],
  ['76～80 分', '220'], ['71～75 分', '210'], ['66～70 分', '205'], ['65 分以下', '法定時薪']];

// ============================================================
// 2. 小工具
// ============================================================

function evFail_(error, message) { return { ok: false, error: error, message: message || '' }; }
function evStr_(v) { return (v === undefined || v === null) ? '' : String(v).trim(); }
function evJson_(s, fb) { if (s === '' || s === null || s === undefined) return fb; try { return JSON.parse(s); } catch (e) { return fb; } }

/** 台北日期 'YYYY-MM-DD'（測試可在 sandbox 覆寫 evToday_） */
function evToday_() {
  var d = new Date(Date.now() + 8 * 3600 * 1000);
  var p = function (n) { return (n < 10 ? '0' : '') + n; };
  return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate());
}
function evNowText_() { return new Date().toISOString(); }

/** 剛結束的上一季（1～3 月→去年 Q4；4～6→Q1…），與舊站 currentQuarter 相同 */
function evQuarterNow_(today) {
  var p = evYmd_(today);
  var q = Math.floor((p.m - 1) / 3);   // 0..3＝本季序
  return q === 0 ? (p.y - 1) + '-Q4' : p.y + '-Q' + q;
}
function evWindowOpen_(today) { var p = evYmd_(today); return (p.m - 1) % 3 === 0 && p.d <= 5; }
/** 本季（剛結束那季）在每季第一個月 10 號前不公布；其餘季度都可看 */
function evResultVisible_(quarter, today) {
  if (quarter !== evQuarterNow_(today)) return evQuarterCmp_(quarter, evQuarterNow_(today)) < 0;
  var p = evYmd_(today);
  return !((p.m - 1) % 3 === 0 && p.d < 10);
}
function evQuarterCmp_(a, b) { return a < b ? -1 : (a > b ? 1 : 0); }
function evValidQuarter_(q) { return /^\d{4}-Q[1-4]$/.test(evStr_(q)); }

function evRows_(key) {
  var h = EV_H[key];
  // 跳過整列空白（evRewrite_ 清掉的列；Mac mini 的假試算表 getLastRow 可能仍算到它們）
  return stfReadRows_(EV_SH[key], h.length).map(function (v, i) {
    if (v.every(function (x) { return x === '' || x === null || x === undefined; })) return null;
    var o = { _row: i + 2 };
    h.forEach(function (name, j) { o[name] = v[j]; });
    return o;
  }).filter(Boolean);
}
function evToRow_(key, o) { return EV_H[key].map(function (h) { var v = o[h]; return (v === undefined || v === null) ? '' : v; }); }
function evAppend_(key, objs) {
  if (!objs.length) return;
  stfAppendBlock_(EV_SH[key], objs.map(function (o) { return evToRow_(key, o); }), EV_H[key].length, true);
}
/** 刪掉符合條件的列後整張重寫（資料量小：一季一店幾十列）；keepFn 回 true 的留下 */
function evRewrite_(key, keepFn, extra) {
  var h = EV_H[key];
  var rows = evRows_(key).filter(keepFn).map(function (o) { return evToRow_(key, o); }).concat((extra || []).map(function (o) { return evToRow_(key, o); }));
  var sh = stfSheet_(EV_SH[key]);
  var last = sh.getLastRow();
  if (last >= 2) {
    var blank = [];
    for (var i = 0; i < last - 1; i++) { var r = []; for (var j = 0; j < h.length; j++) r.push(''); blank.push(r); }
    sh.getRange(2, 1, last - 1, h.length).setValues(blank);
  }
  if (rows.length) {
    var range = sh.getRange(2, 1, rows.length, h.length);
    range.setNumberFormat('@');
    range.setValues(rows);
  }
}
function evWithLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return evFail_('busy', '系統忙碌中，請稍後再試');
  try { return fn(); } finally { lock.releaseLock(); }
}
function evReady_() {
  for (var k in EV_SH) if (!stfSheet_(EV_SH[k])) return false;
  return true;
}
function evNotInited_() { return evFail_('not_inited', '績效評核還沒初始化，請系統管理者先按「初始化績效評核」'); }

/**
 * 單項調整值（主管加減分、匯入成績的 adjAtt／adjPerf 共用；第 4 輪 B5）：有限數字、-100～100；數字字串也收。其他 → null。
 */
function evAdjNum_(v) {
  if (typeof v !== 'number' && !(typeof v === 'string' && v.trim() !== '')) return null;
  var n = Number(v);
  return (isFinite(n) && Math.abs(n) <= 100) ? n : null;
}
/** 有限數字（匯入成績的分項、總分）；數字字串也收；空白、null、布林、陣列 → null */
function evFiniteNum_(v) {
  if (typeof v !== 'number' && !(typeof v === 'string' && v.trim() !== '')) return null;
  var n = Number(v);
  return isFinite(n) ? n : null;
}
// 公布後主管還能改的欄位（不影響分數的文字）；KPI 的「實際值」另外處理（第 4 輪 B1）
var EV_SUP_TEXT_AFTER_PUBLISH = ['adj_reason', 'feedback'];

/** 星等陣列：長度 n、每格 1～5 整數 */
function evStarsOk_(arr, n) {
  if (!Array.isArray(arr) || arr.length !== n) return false;
  return arr.every(function (v) { return typeof v === 'number' && v % 1 === 0 && v >= 1 && v <= 5; });
}

// ============================================================
// 3. 脈絡與範圍
// ============================================================

/** 讀 staff 右側 hire_date（第 STF_COL_COUNT 欄，0-based） */
function evHireMap_() {
  var m = {};
  stfReadRows_(STF_SHEET, STF_COL_COUNT + 1).forEach(function (v) {
    var emp = stfNormEmp_(v[STF_COL.emp_no]);
    if (emp) m[emp] = evStr_(v[STF_COL_COUNT]).slice(0, 10);
  });
  return m;
}

/** 這個人是不是評核對象：開通、門市／央廚單位（品牌 mzt／mala／yiwu／ck、ladder store）、單位啟用 */
function evEvaluable_(p, org) {
  if (!p || !p.opened) return false;
  var u = org.unit[p.unit];
  return !!u && u.active !== false && EV_BRANDS.indexOf(p.brand) !== -1 && (p.ladder || 'store') === 'store';
}
function evKind_(p) { return p.title === 'pt' ? 'pt' : 'ft'; }

function evEnter_(token) {
  var sess = authResolveSession_(token);
  if (!sess.ok) return evFail_('unauthorized', sess.error);
  var d = apvDirectory_();
  var me = null;
  d.people.forEach(function (p) { if (p.uid !== '' && p.uid === String(sess.user.id)) me = p; });
  var c = {
    ok: true, user: sess.user, perms: sess.perms || [], org: d.org, people: d.people, byEmp: d.byEmp, me: me,
    isAdmin: String(sess.user.role) === 'admin', today: evToday_()
  };
  c.scope = evScope_(c);
  return c;
}

/**
 * 範圍：{all, units:{unit:true}, admin, canManage(p)}
 * platform.eval-all → 全部；platform.eval-brand → 同品牌單位；platform.eval-manage → 目前身分往上一層可審的人（stfReviewNeed_，S3 A）。
 */
function evScope_(c) {
  var has = function (p) { return c.isAdmin || hasPerm_(c.perms, p); };
  var s = { all: has('platform.eval-all'), units: {}, admin: has('platform.eval-admin'), manage: has('platform.eval-manage') };
  if (!s.all && hasPerm_(c.perms, 'platform.eval-brand') && c.me && c.me.brand) {
    Object.keys(c.org.unit).forEach(function (u) { if (c.org.unit[u].parent === c.me.brand) s.units[u] = true; });
  }
  var rscope = (s.manage && c.me) ? stfReviewScope_(c.me.values, c.org) : null;
  // 區域（REGIONS_ON='1'）：區督導只管自己區的店，跟認領審核同一套（審查 2026-10-28 #3）；請求內快取
  var rctx = rscope && typeof regionCtx_ === 'function' ? regionCtx_() : null;
  s.canManage = function (p) {
    if (!p || (c.me && p.emp === c.me.emp)) return false;
    if (c.isAdmin) return true;
    // 用目前身分判斷（stfCanReview_ 看的是認領送出的 p_* 欄，認領通過後會清空）；規則同同仁認領審核「往上一層」
    return !!rscope && stfScopeMeets_(rscope, stfReviewNeed_(c.org, p.unit, p.dept, p.title), rctx);
  };
  s.canView = function (p) {
    if (!p) return false;
    if (c.me && p.emp === c.me.emp) return false;   // 自己的成績走 evMyScores
    return s.all || !!s.units[p.unit] || s.canManage(p);
  };
  return s;
}

// ============================================================
// 4. 題庫與表
// ============================================================

function evBankOf_(brand) {
  var out = { pt_att: [], pt_perf: [], ft_att: [] };
  evRows_('bank').forEach(function (r) {
    if (evStr_(r.brand) !== brand || !out[evStr_(r.set)] || String(r.active).toUpperCase() === 'FALSE') return;
    out[evStr_(r.set)].push({ key: evStr_(r.key), ord: Number(r.ord) || 0, label: evStr_(r.label), levels: evJson_(r.levels, []) });
  });
  EV_SETS.forEach(function (s) { out[s].sort(function (a, b) { return a.ord - b.ord; }); });
  return out;
}
function evTplOf_(brand, title) {
  return evRows_('tpl').filter(function (r) { return evStr_(r.brand) === brand && evStr_(r.title) === title; })
    .map(function (r) {
      return { key: evStr_(r.key), ord: Number(r.ord) || 0, type: evStr_(r.type), label: evStr_(r.label), target: evStr_(r.target),
        a: evStr_(r.a), b: evStr_(r.b), c: evStr_(r.c), d: evStr_(r.d), weight: Number(r.weight) || 0 };
    }).sort(function (a, b) { return a.ord - b.ord; });
}
function evTplTitles_(brand) {
  var m = {};
  evRows_('tpl').forEach(function (r) { if (evStr_(r.brand) === brand) m[evStr_(r.title)] = true; });
  return Object.keys(m);
}
/** 這個正職用哪張範本：個別指定 > 本人職稱 > 'ft' */
function evTplFor_(p, supRow) {
  var titles = evTplTitles_(p.brand);
  var pick = '';
  if (supRow && evStr_(supRow.tpl_title) && titles.indexOf(evStr_(supRow.tpl_title)) !== -1) pick = evStr_(supRow.tpl_title);
  if (!pick) evRows_('assign').forEach(function (r) { if (stfNormEmp_(r.emp_no) === p.emp && titles.indexOf(evStr_(r.title)) !== -1) pick = evStr_(r.title); });
  if (!pick && titles.indexOf(p.title) !== -1) pick = p.title;
  if (!pick && titles.indexOf('ft') !== -1) pick = 'ft';
  return { title: pick, items: pick ? evTplOf_(p.brand, pick) : [] };
}
function evWageOf_(brand) {
  return evRows_('wage').filter(function (r) { return evStr_(r.brand) === brand; })
    .sort(function (a, b) { return Number(a.ord) - Number(b.ord); }).map(function (r) { return [evStr_(r.range_text), evStr_(r.wage)]; });
}
function evGradeOf_(brand) {
  var t = evRows_('grade').filter(function (r) { return evStr_(r.brand) === brand; })
    .map(function (r) { return { grade: evStr_(r.grade), min: Number(r.min_score), base: Number(r.bonus_base) }; });
  return t.length ? t.sort(function (a, b) { return b.min - a.min; }) : EV_GRADE_DEFAULT;
}
function evBankReady_(bank) { return bank.pt_att.length > 0 && bank.pt_perf.length > 0 && bank.ft_att.length > 0; }
function evSetsFor_(kind) { return kind === 'pt' ? { att: 'pt_att', perf: 'pt_perf' } : { att: 'ft_att', perf: null }; }
function evLabels_(bank, kind) {
  var s = evSetsFor_(kind);
  return { att: bank[s.att].map(function (i) { return i.label; }), perf: s.perf ? bank[s.perf].map(function (i) { return i.label; }) : [] };
}

// ============================================================
// 5. 同仁
// ============================================================

/** 送出狀態與同店名單（填寫頁用）。非評核對象也回 ok（畫面顯示「你不在評核範圍」） */
function handleEvMe_(token) {
  var c = evEnter_(token);
  if (!c.ok) return c;
  if (!evReady_()) return evNotInited_();
  var q = evQuarterNow_(c.today);
  var me = c.me;
  var out = {
    today: c.today, quarter: q, windowOpen: evWindowOpen_(c.today), resultVisible: evResultVisible_(q, c.today),
    evaluable: !!(me && evEvaluable_(me, c.org)),
    perms: { manage: c.scope.manage, readBrand: !c.scope.all && Object.keys(c.scope.units).length > 0, read: c.scope.all, admin: c.scope.admin }
  };
  if (!out.evaluable) return { ok: true, data: out };
  var bank = evBankOf_(me.brand);
  out.me = { emp: me.emp, name: me.name, unit: me.unit, unitName: (c.org.unit[me.unit] || {}).name || me.unit, brand: me.brand, kind: evKind_(me) };
  out.bank = bank;
  out.bankReady = evBankReady_(bank);
  out.peers = c.people.filter(function (p) { return p.emp !== me.emp && p.unit === me.unit && evEvaluable_(p, c.org); })
    .map(function (p) { return { emp: p.emp, name: p.name, kind: evKind_(p) }; });
  out.peerDone = evRows_('peer').some(function (r) { return r.quarter === q && stfNormEmp_(r.rater) === me.emp; });
  out.selfDone = evRows_('self').some(function (r) { return r.quarter === q && stfNormEmp_(r.emp_no) === me.emp; });
  return { ok: true, data: out };
}

/** payload {ratings:[{ratee, att:[…], perf:[…]}]}：只收評完的人；一季一次 */
function handleEvPeerSubmit_(token, payload) {
  var c = evEnter_(token);
  if (!c.ok) return c;
  if (!evReady_()) return evNotInited_();
  var me = c.me;
  if (!me || !evEvaluable_(me, c.org)) return evFail_('forbidden', '你不在本季評核範圍');
  if (!evWindowOpen_(c.today)) return evFail_('window_closed', '現在不是填寫期間（每季第一個月 1～5 號）');
  if (!evBankReady_(evBankOf_(me.brand))) return evFail_('bad_request', '這個品牌的題目還沒設定好');
  var list = payload && payload.ratings;
  if (!Array.isArray(list) || !list.length) return evFail_('bad_request', '至少要完整評完一位同仁');
  var q = evQuarterNow_(c.today);
  var bank = evBankOf_(me.brand);
  var rows = [], seen = {};
  for (var i = 0; i < list.length; i++) {
    var r = list[i] || {};
    var p = c.byEmp[stfNormEmp_(r.ratee)];
    if (!p || p.emp === me.emp || p.unit !== me.unit || !evEvaluable_(p, c.org)) return evFail_('not_in_unit', '只能評同一家店的同仁');
    if (seen[p.emp]) return evFail_('bad_request', '同一位同仁重複出現');
    seen[p.emp] = true;
    var kind = evKind_(p), sets = evSetsFor_(kind);
    if (!evStarsOk_(r.att, bank[sets.att].length)) return evFail_('bad_request', p.name + ' 的態度題沒評完');
    if (sets.perf && !evStarsOk_(r.perf, bank[sets.perf].length)) return evFail_('bad_request', p.name + ' 的工作表現題沒評完');
    rows.push({ quarter: q, unit: me.unit, rater: me.emp, ratee: p.emp, att: JSON.stringify(r.att),
      perf: sets.perf ? JSON.stringify(r.perf) : '', labels: JSON.stringify(evLabels_(bank, kind)), at: evNowText_() });
  }
  return evWithLock_(function () {
    if (evRows_('peer').some(function (x) { return x.quarter === q && stfNormEmp_(x.rater) === me.emp; })) return evFail_('duplicate', '本季已送出過評鑑');
    // 受評者這季已定稿 → 送了也不會算分，明確回錯（fx1223 #5；填寫期間已不能定稿，這裡只防舊資料）
    var finEmp = {};
    evRows_('fin').forEach(function (x) { if (x.quarter === q && !evIsReopenRow_(x)) finEmp[stfNormEmp_(x.emp_no)] = true; });
    var lockedNames = rows.filter(function (x) { return finEmp[x.ratee]; }).map(function (x) { return c.byEmp[x.ratee].name; });
    if (lockedNames.length) return evFail_('finalized', lockedNames.join('、') + ' 這一季已定稿，評分不會再計入；請拿掉後再送出');
    evAppend_('peer', rows);
    return { ok: true, data: { quarter: q, count: rows.length } };
  });
}

/** payload {att, perf, note, company, peers:[{to, msg, anon}]} */
function handleEvSelfSubmit_(token, payload) {
  var c = evEnter_(token);
  if (!c.ok) return c;
  if (!evReady_()) return evNotInited_();
  var me = c.me;
  if (!me || !evEvaluable_(me, c.org)) return evFail_('forbidden', '你不在本季評核範圍');
  if (!evWindowOpen_(c.today)) return evFail_('window_closed', '現在不是填寫期間（每季第一個月 1～5 號）');
  payload = payload || {};
  var q = evQuarterNow_(c.today);
  var bank = evBankOf_(me.brand), kind = evKind_(me), sets = evSetsFor_(kind);
  if (!evBankReady_(bank)) return evFail_('bad_request', '這個品牌的題目還沒設定好');
  if (!evStarsOk_(payload.att, bank[sets.att].length)) return evFail_('bad_request', '態度題沒評完');
  if (sets.perf && !evStarsOk_(payload.perf, bank[sets.perf].length)) return evFail_('bad_request', '工作表現題沒評完');
  var now = evNowText_();
  var msgs = [];
  var clip = function (s) { return evStr_(s).slice(0, 1000); };
  if (clip(payload.note)) msgs.push({ quarter: q, from: me.emp, kind: 'self', to: me.emp, text: clip(payload.note), anon: '', at: now });
  if (clip(payload.company)) msgs.push({ quarter: q, from: me.emp, kind: 'company', to: me.unit, text: clip(payload.company), anon: 'TRUE', at: now });
  var peers = Array.isArray(payload.peers) ? payload.peers : [];
  for (var i = 0; i < peers.length; i++) {
    var m = peers[i] || {};
    if (!clip(m.msg)) continue;
    var to = c.byEmp[stfNormEmp_(m.to)];
    if (!to || to.unit !== me.unit || to.emp === me.emp || !evEvaluable_(to, c.org)) return evFail_('not_in_unit', '留言對象要是同一家店的同仁');
    msgs.push({ quarter: q, from: me.emp, kind: 'peer', to: to.emp, text: clip(m.msg), anon: m.anon === false ? 'FALSE' : 'TRUE', at: now });
  }
  return evWithLock_(function () {
    if (evRows_('self').some(function (x) { return x.quarter === q && stfNormEmp_(x.emp_no) === me.emp; })) return evFail_('duplicate', '本季已送出過自評');
    if (evRows_('fin').some(function (x) { return x.quarter === q && !evIsReopenRow_(x) && stfNormEmp_(x.emp_no) === me.emp; })) return evFail_('finalized', '你這一季的成績已定稿，自評不會再計入');   // fx1223 #5
    evAppend_('msg', msgs);   // 留言先寫、自評最後寫（自評列＝閘門，同舊站）
    evAppend_('self', [{ quarter: q, unit: me.unit, emp_no: me.emp, att: JSON.stringify(payload.att),
      perf: sets.perf ? JSON.stringify(payload.perf) : '', labels: JSON.stringify(evLabels_(bank, kind)), at: now }]);
    return { ok: true, data: { quarter: q } };
  });
}

/**
 * 一人一季的完整結果（不含評分者身分）。定稿／匯入值優先。
 * 回 {quarter, kind, source:'live'|'final'|'hist', agg, attLabels, perfLabels, kpi:[…], selfAtt, selfPerf, peerAttItems, peerPerfItems}
 */
/** 一筆互評／自評送出時受評者是計時還是正職：計時題組有表現星等、正職沒有（evPeerSubmit／evSelfSubmit 依送出當下身分寫） */
function evRowKind_(r) {
  var perf = evJson_(r && r.perf, null);
  return Array.isArray(perf) && perf.length ? 'pt' : 'ft';
}
/**
 * 這一季用哪個身分計分（2026-12-23 fx1223 #4）：以「受評當時」為準，不看現在的職稱。
 * 收到的互評＋自評多數是哪種身分就用哪種（同數取最早送出的那筆）；一份都沒有才用現在的職稱。
 * 計時與正職題目不同，少數身分那幾份無法合併平均 → 不計分，回 kindOther 份數給畫面說明。
 */
function evQuarterKind_(p, peers, self) {
  var rows = peers.concat(self ? [self] : []);
  if (!rows.length) return evKind_(p);
  var n = { pt: 0, ft: 0 };
  rows.forEach(function (r) { n[evRowKind_(r)]++; });
  if (n.pt !== n.ft) return n.pt > n.ft ? 'pt' : 'ft';
  var first = rows.slice().sort(function (a, b) { return evStr_(a.at) < evStr_(b.at) ? -1 : (evStr_(a.at) > evStr_(b.at) ? 1 : 0); })[0];
  return evRowKind_(first);
}

function evPersonQuarter_(c, p, q, cache) {
  var fin = cache.fin.filter(function (r) { return r.quarter === q && stfNormEmp_(r.emp_no) === p.emp; })[0];
  var hist = cache.hist.filter(function (r) { return r.quarter === q && stfNormEmp_(r.emp_no) === p.emp; })[0];
  if (fin || hist) {
    var src = fin || hist;
    var res = evJson_(src.result, {});
    return { quarter: q, kind: evStr_(src.kind) || evKind_(p), source: fin ? 'final' : 'hist', frozen: res };
  }
  var peersAll = cache.peer.filter(function (r) { return r.quarter === q && stfNormEmp_(r.ratee) === p.emp; });
  var selfAll = cache.self.filter(function (r) { return r.quarter === q && stfNormEmp_(r.emp_no) === p.emp; })[0];
  var sup = cache.sup.filter(function (r) { return r.quarter === q && stfNormEmp_(r.ratee) === p.emp; })[0];
  if (!peersAll.length && !selfAll && !sup) return null;
  var kind = evQuarterKind_(p, peersAll, selfAll);
  var peers = peersAll.filter(function (r) { return evRowKind_(r) === kind; });
  var self = selfAll && evRowKind_(selfAll) === kind ? selfAll : null;
  var kindOther = (peersAll.length - peers.length) + (selfAll && !self ? 1 : 0);
  var raters = {};
  peers.forEach(function (r) { raters[stfNormEmp_(r.rater)] = true; });
  var lab = evJson_((self && self.labels) || (peers[0] && peers[0].labels), null) || evLabels_(evBankOf_(p.brand), kind);
  var attL = peers.map(function (r) { return evJson_(r.att, []); });
  var perfL = peers.map(function (r) { return evJson_(r.perf, []); });
  var selfAtt = self ? evJson_(self.att, []) : null, selfPerf = self ? evJson_(self.perf, []) : null;
  var tpl = kind === 'ft' ? evTplFor_(p, sup) : { title: '', items: [] };
  var kpiSel = sup ? evJson_(sup.kpi, {}) : {};
  var agg = evAggregate_({
    kind: kind,
    att: attL.concat(selfAtt ? [selfAtt] : []),
    perf: kind === 'pt' ? perfL.concat(selfPerf && selfPerf.length ? [selfPerf] : []) : [],
    kpiItems: tpl.items, kpiSel: kpiSel,
    adj: sup ? { att: sup.adj_att, perf: sup.adj_perf } : {},
    wageTiers: evWageOf_(p.brand), gradeTable: evGradeOf_(p.brand)
  });
  var peerAtt = evAverageItems_(attL.filter(function (s) { return s.length; }));
  return {
    quarter: q, kind: kind, source: 'live', agg: agg,
    attLabels: lab.att || [], perfLabels: lab.perf || [],
    kpiTitle: tpl.title,
    kpi: tpl.items.map(function (it) { var v = kpiSel[it.key] || {}; return { key: it.key, label: it.label, type: it.type, weight: it.weight, target: it.target, sel: v.sel || '', actual: v.actual || '', score: evKpiItemScore_(it, v.sel) }; }),
    selfAtt: selfAtt, selfPerf: selfPerf,
    // 只有一位同事評時不回逐題「同事平均」（就是那一個人的原始星等，可反推；審查 2026-10-26 #4）
    peerAttItems: peers.length < 2 ? null : (peerAtt && kind === 'ft' ? peerAtt.map(evFtAttitudeScale_) : peerAtt),
    peerPerfItems: peers.length < 2 ? null : evAverageItems_(perfL.filter(function (s) { return s.length; })),
    peerCount: peers.length, kindOther: kindOther,
    _raters: raters   // 只給匿名守門用（evAnon_），不會被 evFreeze_ 帶進任何回應
  };
}
/** 定稿用：live 結果壓成可存的 result（存 peerCount，定稿後也能做匿名守門；定稿／匯入值原樣沿用；匯入值另標 src:'hist'，定稿後仍認得是舊系統成績） */
function evFreeze_(r) {
  if (!r) return null;
  if (r.source === 'hist') return Object.assign({}, r.frozen, { src: 'hist' });
  if (r.source !== 'live') return r.frozen;
  var a = r.agg;
  return { attitude: a.attitude, performance: a.performance, adjAtt: a.adjAtt, adjPerf: a.adjPerf, subtotal: a.subtotal, total: a.total,
    grade: a.grade, bonusBase: a.bonusBase, wageIdx: a.wageIdx, attItems: a.attItems, perfItems: a.perfItems,
    attLabels: r.attLabels, perfLabels: r.perfLabels, kpiTitle: r.kpiTitle, kpi: r.kpi, attCount: a.attCount, perfCount: a.perfCount, peerCount: r.peerCount,
    kindOther: r.kindOther || 0 };
}
/**
 * 匿名守門的人數（審查 #4、2026-10-28 #1 #2；2026-12-23 fx1223 #1 補「看的人自己也是評分者」）。
 * 規則：扣掉「看的人自己」之後，評這位同仁的同事要有 2 位以上，才給逐題與自評星等。
 *   例：三人店（店長＋2 位計時），店長也評了 A → 扣掉店長只剩 1 位 → 逐題平均×2−自己給的＝另一位的星等，所以不給。
 * 回 {rated: 看的人是不是評分者之一, att／perf: 扣掉看的人之後「態度題組／計時表現題組」各自的有效同事人數（null＝人數不明）,
 *    others: 兩組取小（任一組不明＝null；正職只看態度組，表現是主管 KPI）, hist: 舊系統匯入的成績}
 * 人數來源（2026-12-24 第 4 輪 B3：態度與表現各自守門）：
 *   live：互評列只計同一身分，態度與表現是同一批同事 → 兩組都＝r.peerCount。
 *   定稿（本版寫的，有 kindOther 欄）：同上，兩組都＝peerCount。
 *   舊定稿（修正前寫的，沒有 kindOther）：當時依現在職稱計分、各組人數可能不同 →
 *     態度組＝min(peerCount, attCount − 有自評)，表現組＝min(peerCount, perfCount − 自評有表現星等)；
 *     缺 peerCount 或該組份數 → null（不再用 attCount−1 估，估錯會少遮）。
 *   匯入（hist，或由匯入值定稿的列 src:'hist'）：沒存人數 → null，但分數照給（舊系統早已公布），逐題照遮。
 */
function evAnon_(r, f, cache, p, q, viewer) {
  var num = function (v) { return (v === '' || v === null || v === undefined || isNaN(Number(v))) ? null : Number(v); };
  var rated = false;
  if (viewer) {
    if (r && r.source === 'live') rated = !!(r._raters && r._raters[viewer]);
    else rated = cache.peer.some(function (x) { return x.quarter === q && stfNormEmp_(x.ratee) === p.emp && stfNormEmp_(x.rater) === viewer; });
  }
  var kind = (r && r.kind) === 'pt' ? 'pt' : 'ft';
  var hist = !!(r && (r.source === 'hist' || (f && f.src === 'hist')));
  var att, perf;
  if (r && r.source === 'live') { att = r.peerCount; perf = r.peerCount; }
  else if (hist) { att = null; perf = null; }
  else if (f && typeof f.kindOther === 'number') { att = num(f.peerCount); perf = att; }
  else {
    var pc = num(f && f.peerCount), ac = num(f && f.attCount), pfc = num(f && f.perfCount);
    var selfRow = cache.self.filter(function (x) { return x.quarter === q && stfNormEmp_(x.emp_no) === p.emp; })[0];
    var sN = selfRow ? 1 : 0, spN = selfRow && evRowKind_(selfRow) === 'pt' ? 1 : 0;
    att = (pc === null || ac === null) ? null : Math.max(0, Math.min(pc, ac - sN));
    perf = (pc === null || pfc === null) ? null : Math.max(0, Math.min(pc, pfc - spN));
  }
  var less = function (n) { return n === null || n === undefined ? null : Math.max(0, n - (rated ? 1 : 0)); };
  att = less(att); perf = kind === 'pt' ? less(perf) : att;
  var others = (att === null || perf === null) ? null : Math.min(att, perf);
  return { rated: rated, kind: kind, hist: hist, att: att, perf: perf, others: others };
}
function evFew_(n) { return n === null || n === undefined || n < 2; }
/** 逐題（attItems／perfItems／同事逐題平均）與自評星等：扣掉看的人後該題組同事少於 2 位就拿掉；itemsHidden 給前端顯示說明 */
function evHideFewItems_(f, an) {
  if (!f) return false;
  var hideAtt = evFew_(an.att), hidePerf = an.kind === 'pt' ? evFew_(an.perf) : hideAtt;
  if (!hideAtt && !hidePerf) return false;
  if (hideAtt) { f.attItems = null; f.peerAttItems = null; f.selfAtt = null; }
  if (hidePerf) { f.perfItems = null; f.peerPerfItems = null; f.selfPerf = null; }
  f.itemsHidden = true;
  return true;
}
/**
 * 由星等算出的分數（態度、計時表現、小計、總分、等第、時薪落點）給不給（fx1223 #1，2026-12-24 驗收補強）：
 *   規則：實際算進分數的同事人數（扣掉正在看的人）少於 2 位 → 不給。人數不明（舊定稿沒存人數）也不給。
 *   例：三人店店長沒評、只有 1 位同事評 A、A 沒自評 → 態度＋表現就是那位同事的合計；店長、A 本人都看不到。
 *   套用對象：店長、品牌督導等主管（platform.eval-manage／eval-brand）。
 *   本人看自己另用 evHideSplit_（實際分數連著時薪，一定要給）：只有 1 位同事評 → 只給實際分數、等第、時薪落點，不拆態度／表現、不給逐題。
 *   例外：看全集團的人（platform.eval-all，預設人資與執行長）、評核管理者（platform.eval-admin）與系統管理者要定稿、算時薪 → 照看（自己也評了、扣掉只剩 1 位才遮）；
 *         舊系統匯入的成績（hist）早在舊系統公布過 → 照給分數（逐題照舊遮）。
 *   主管自己輸入的 KPI 評等（正職表現）與加減分不是星等，照給。
 */
function evFullView_(c) { return !!(c && (c.isAdmin || (c.scope && (c.scope.admin || c.scope.all)))); }
/**
 * 填寫期間不給主管看分數（第 4 輪 #6，主管定案）：每季第一個月 1～5 號（台北日界，evToday_），正在填的那一季（evQuarterNow_），
 * 店長、品牌督導（不是看全集團、不是評核管理者）只看得到誰送了／還沒送（peerDone、selfDone），看不到任何分數與份數；6 號起照一般規則。
 * 原因：填寫期間互評一份一份進來，逐次查看前後相減就能推出最新那一位給了幾分（驗收重現 p1f）。
 * 其他季度（已經不收評分、不會再變）照一般規則；本人看自己走 evMyScores，不受影響。
 */
function evWindowHidden_(c, q) { return evWindowOpen_(c.today) && q === evQuarterNow_(c.today) && !evFullView_(c); }
function evWindowResult_() {
  return { windowHidden: true, scoresHidden: true, itemsHidden: true, attitude: null, performance: null, adjAtt: null, adjPerf: null, subtotal: null, total: null,
    grade: null, bonusBase: null, wageIdx: -1, attCount: null, perfCount: null, peerCount: null, kindOther: 0, source: null };
}
/**
 * 哪幾個題組的分數不給（第 4 輪 B3：態度、計時表現各自守門）。回 null＝都給；{att, perf}＝該組要遮。
 * 任一組要遮 → 小計、總分、等第、時薪落點一起遮（總分−另一組−加減分＝這一組）。
 * live 與本版定稿兩組人數相同，結果與第 3 輪的「整筆遮」完全一樣；只有修正前的舊定稿可能只遮其中一組。
 */
function evScoreHide_(an, full) {
  var bad = full ? function (n) { return an.rated && (n === null || n === 1); } : function (n) { return !an.hist && evFew_(n); };
  var h = { att: bad(an.att), perf: an.kind === 'pt' ? bad(an.perf) : false };
  return (h.att || h.perf) ? h : null;
}
function evHideScores_(f, kind, h) {
  h = h || { att: true, perf: true };
  ['subtotal', 'total', 'grade', 'bonusBase'].forEach(function (k) { f[k] = null; });
  if (h.att || kind === 'ft') ['attitude', 'attItems', 'peerAttItems', 'selfAtt'].forEach(function (k) { f[k] = null; });
  if (h.perf || kind === 'ft') ['perfItems', 'peerPerfItems', 'selfPerf'].forEach(function (k) { f[k] = null; });   // 正職的 perfItems＝KPI 逐項，同第 3 輪一起拿掉
  if (kind !== 'ft' && h.perf) f.performance = null;   // 正職的表現＝主管 KPI，照給
  f.wageIdx = -1; f.itemsHidden = true; f.scoresHidden = true;
  return f;
}
/**
 * 本人看自己：只有 1 位同事評時，態度（與計時表現）平均×2−自評＝那一位給的合計（fx1223 #9，兩人店）。
 * 「扣掉自己只剩 1 位就不拆」：只給實際分數、等第、時薪落點（連著時薪、一定要給），不拆態度／表現小計。
 * 0 位同事（只有自評）照原本：只遮逐題。
 * 第 4 輪 B3：任一題組只有 1 位、或舊定稿人數不明（null）→ 也不拆（保守）；舊系統匯入（hist）照原本。
 */
function evSelfSplitHidden_(an) {
  if (an.hist) return false;
  var one = function (n) { return n === null || n === 1; };
  return one(an.att) || (an.kind === 'pt' && one(an.perf));
}
function evHideSplit_(f, kind) {
  f.attitude = null; f.subtotal = null;
  if (kind !== 'ft') f.performance = null;
  f.splitHidden = true;
  return f;
}
/**
 * 「解除公布」記號（2026-12-23 fx1223 #2）：ev_final 一列 kind='reopen'、emp_no 空白，表示人資把這一店這一季重新開放給主管改分、
 * 同仁暫時看不到（還沒定稿的人）。不另開分頁（新分頁要重按初始化才有）；evCache_ 把它跟真的定稿列分開，其他地方的 cache.fin 只有定稿列。
 * 人資按定稿（重新公布）會把記號拿掉。
 */
var EV_REOPEN_KIND = 'reopen';
function evIsReopenRow_(r) { return evStr_(r && r.kind) === EV_REOPEN_KIND; }
function evCache_() {
  var fin = evRows_('fin');
  return { peer: evRows_('peer'), self: evRows_('self'), sup: evRows_('sup'), fin: fin.filter(function (r) { return !evIsReopenRow_(r); }),
    reopen: fin.filter(evIsReopenRow_), hist: evRows_('hist'), msg: evRows_('msg'), newbie: evRows_('newbie') };
}
/**
 * 一人一季的「解除公布」歸哪一店（第 4 輪 B2）：有定稿列 → 定稿列那一店；沒有 → 現在所屬的店。
 * supLock、本人 paused、單位結果的 reopened、重新公布（定稿那一店拿掉記號）都用這一個判定：
 *   季中調店、還沒定稿的人 → 歸新店（新店店長管他、新店定稿會收他），原店解除公布不會解開他的分數鎖。
 */
function evHomeUnit_(cache, p, q) {
  var f = cache.fin.filter(function (x) { return x.quarter === q && stfNormEmp_(x.emp_no) === p.emp; })[0];
  return f ? evStr_(f.unit) : p.unit;
}
function evReopenedFor_(cache, p, q) {
  var home = evHomeUnit_(cache, p, q);
  return cache.reopen.some(function (r) { return r.quarter === q && evStr_(r.unit) === home; });
}
function evFinalizedFor_(cache, p, q) {
  return cache.fin.some(function (x) { return x.quarter === q && stfNormEmp_(x.emp_no) === p.emp; });
}
/** 有沒有算得出的實際分數（0 分也算；null、空白、非數字不算）——定稿只寫這種（第 4 輪 B4） */
function evHasTotal_(f) {
  if (!f) return false;
  var t = f.total;
  return typeof t === 'number' ? isFinite(t) : (typeof t === 'string' && t.trim() !== '' && isFinite(Number(t)));
}
/** 定稿會不會略過這個人：正職 KPI 沒評完（表現算不出來）→ 不鎖、不定稿（同舊站） */
function evIncomplete_(r) { return !!(r && r.source === 'live' && r.kind === 'ft' && r.agg.performance === null); }
/**
 * 這一季這個人能不能被改分：'final' 已定稿｜'published' 已公布（人資沒解除公布）｜'no_ratings' 舊季沒有任何評分｜'' 可以改。
 * 'published'（fx1223 #2；2026-12-24 驗收 #6 放寬）：只鎖「已經有一個公布出去的分數」的人——有互評或自評、而且不是正職 KPI 沒評完。
 *   公布前（10 號前）隨時可打 KPI、加減分（同原本）；正職 KPI 沒評完、定稿被略過的人，公布後仍可補打，
 *   補完那一刻起分數就對同仁顯示，之後要改一樣要先解除公布；要凍結進定稿請人資對那一店再按一次「定稿」（只會補上他，其他人原定稿列照舊）。
 */
function evSupLock_(c, cache, p, q) {
  if (evFinalizedFor_(cache, p, q)) return 'final';
  var rated = cache.peer.some(function (r) { return r.quarter === q && stfNormEmp_(r.ratee) === p.emp; }) ||
    cache.self.some(function (r) { return r.quarter === q && stfNormEmp_(r.emp_no) === p.emp; });
  if (!rated && q !== evQuarterNow_(c.today)) return 'no_ratings';
  if (rated && evResultVisible_(q, c.today) && !evReopenedFor_(cache, p, q) && !evIncomplete_(evPersonQuarter_(c, p, q, cache))) return 'published';
  return '';
}

function handleEvMyScores_(token) {
  var c = evEnter_(token);
  if (!c.ok) return c;
  if (!evReady_()) return evNotInited_();
  var me = c.me;
  if (!me) return { ok: true, data: { quarters: [] } };
  var cache = evCache_();
  var qs = {};
  ['peer', 'self', 'sup', 'fin', 'hist'].forEach(function (k) {
    cache[k].forEach(function (r) {
      var who = stfNormEmp_(k === 'peer' || k === 'sup' ? r.ratee : r.emp_no);
      if (who === me.emp && evValidQuarter_(r.quarter)) qs[r.quarter] = true;
    });
  });
  // 人資「解除公布」中、而且我還沒定稿 → 這一季先不給（修正中），只回季度代號讓畫面說明（fx1223 #2）
  var paused = function (q) { return !evFinalizedFor_(cache, me, q) && evReopenedFor_(cache, me, q); };
  var visibleQs = Object.keys(qs).sort().filter(function (q) { return evResultVisible_(q, c.today); });
  var pausedQs = visibleQs.filter(paused);
  var quarters = visibleQs.filter(function (q) { return !paused(q); })
    .map(function (q) {
      var r = evPersonQuarter_(c, me, q, cache);
      if (!r) return null;
      var f = evFreeze_(r);
      f.quarter = q; f.kind = r.kind; f.source = r.source;
      if (r.source === 'live') { f.selfAtt = r.selfAtt; f.selfPerf = r.selfPerf; f.peerAttItems = r.peerAttItems; f.peerPerfItems = r.peerPerfItems; }
      var an = evAnon_(r, f, cache, me, q, '');   // 本人不是自己的評分者 → others＝評我的同事人數
      evHideFewItems_(f, an);   // 本人也不能拿逐題＋自評反推唯一那位同事的分數（2026-10-28 #1）
      if (evSelfSplitHidden_(an)) evHideSplit_(f, r.kind);   // 只有 1 位同事（或舊定稿人數不明）：只給實際分數、不拆態度／表現（fx1223 #9、第 4 輪 B3）
      var sup = cache.sup.filter(function (x) { return x.quarter === q && stfNormEmp_(x.ratee) === me.emp; })[0];
      f.feedback = sup ? evStr_(sup.feedback) : '';
      return f;
    }).filter(Boolean);
  // 留言：夥伴給我（匿名不帶名字）、我寫給自己。給公司的話不回。三種留言不受 10 號閘門限制（同舊站）
  var nameOf = function (emp) { var p = c.byEmp[emp]; return p ? p.name : ''; };
  var msgs = cache.msg.filter(function (m) { return stfNormEmp_(m.to) === me.emp && (m.kind === 'peer' || (m.kind === 'self' && stfNormEmp_(m.from) === me.emp)); })
    .map(function (m) {
      var anon = String(m.anon).toUpperCase() !== 'FALSE';
      return { quarter: m.quarter, kind: m.kind, text: evStr_(m.text), from: m.kind === 'peer' && !anon ? nameOf(stfNormEmp_(m.from)) : '' };
    });
  var fb = cache.sup.filter(function (x) { return stfNormEmp_(x.ratee) === me.emp && evStr_(x.feedback) && evResultVisible_(x.quarter, c.today) && !paused(x.quarter); })
    .map(function (x) { return { quarter: x.quarter, text: evStr_(x.feedback) }; });
  var nb = cache.newbie.filter(function (r) { return stfNormEmp_(r.emp_no) === me.emp; })[0];
  return { ok: true, data: {
    kind: evKind_(me), brand: me.brand, quarters: quarters, paused: pausedQs, messages: msgs, feedback: fb,
    wageTiers: evWageOf_(me.brand), gradeTable: evGradeOf_(me.brand),
    newbie: nb ? Object.assign({ at: evStr_(nb.at).slice(0, 10), labels: evJson_(nb.labels, {}) }, evNewbieScore_(evJson_(nb.att, []), evJson_(nb.perf, []))) : null
  } };
}

// ============================================================
// 6. 主管
// ============================================================

function handleEvNewbieList_(token) {
  var c = evEnter_(token);
  if (!c.ok) return c;
  if (!evReady_()) return evNotInited_();
  if (!c.scope.manage && !c.isAdmin) return evFail_('forbidden', '沒有權限');
  var hire = evHireMap_();
  var done = {};
  evRows_('newbie').forEach(function (r) { done[stfNormEmp_(r.emp_no)] = true; });
  var list = c.people.filter(function (p) { return evEvaluable_(p, c.org) && c.scope.canManage(p); })
    .map(function (p) {
      var s = evNewbieStatus_(hire[p.emp] || '', c.today, !!done[p.emp], EV_NEWBIE_SINCE);
      return { emp: p.emp, name: p.name, unit: p.unit, brand: p.brand, unitName: (c.org.unit[p.unit] || {}).name || p.unit, state: s.state, hire: s.hire || '', dueOn: s.dueOn || '', overdueDays: s.overdueDays || 0, daysLeft: s.daysLeft || 0, late: !!s.late };
    }).filter(function (x) { return x.state === 'due' || x.state === 'waiting'; })
    .sort(function (a, b) { return (b.state === 'due') - (a.state === 'due') || b.overdueDays - a.overdueDays; });
  var banks = {};
  list.forEach(function (x) { if (!banks[x.brand]) { var b = evBankOf_(x.brand); banks[x.brand] = { pt_att: b.pt_att, pt_perf: b.pt_perf }; } });
  return { ok: true, data: { list: list, banks: banks } };
}

/** payload {emp, att, perf}：計時題目（同舊站，正職新人也用計時那套）；一人一次 */
function handleEvNewbieSubmit_(token, payload) {
  var c = evEnter_(token);
  if (!c.ok) return c;
  if (!evReady_()) return evNotInited_();
  payload = payload || {};
  var p = c.byEmp[stfNormEmp_(payload.emp)];
  if (!p || !evEvaluable_(p, c.org) || !c.scope.canManage(p)) return evFail_('forbidden', '你不能考核這位同仁');
  var s = evNewbieStatus_(evHireMap_()[p.emp] || '', c.today, false, EV_NEWBIE_SINCE);
  if (s.state !== 'due') return evFail_('bad_request', '這位同仁目前不是待考核狀態');
  var bank = evBankOf_(p.brand);
  if (!evStarsOk_(payload.att, bank.pt_att.length) || !evStarsOk_(payload.perf, bank.pt_perf.length)) return evFail_('bad_request', '題目沒評完');
  return evWithLock_(function () {
    if (evRows_('newbie').some(function (r) { return stfNormEmp_(r.emp_no) === p.emp; })) return evFail_('duplicate', '這位同仁已考核過');
    evAppend_('newbie', [{ emp_no: p.emp, unit: p.unit, hire_date: s.hire, rater: c.me ? c.me.emp : String(c.user.id),
      att: JSON.stringify(payload.att), perf: JSON.stringify(payload.perf), labels: JSON.stringify(evLabels_(bank, 'pt')), at: evNowText_() }]);
    return { ok: true, data: evNewbieScore_(payload.att, payload.perf) };
  });
}

/** 看得到的單位清單＋某單位某季的總覽與填寫進度。payload {unit?, quarter?} */
function handleEvUnitResults_(token, payload) {
  var c = evEnter_(token);
  if (!c.ok) return c;
  if (!evReady_()) return evNotInited_();
  payload = payload || {};
  var visible = c.people.filter(function (p) { return evEvaluable_(p, c.org) && c.scope.canView(p); });
  var unitSet = {};
  visible.forEach(function (p) { unitSet[p.unit] = true; });
  if (c.scope.all || c.isAdmin) Object.keys(c.org.unit).forEach(function (u) { var x = c.org.unit[u]; if (x.active !== false && EV_BRANDS.indexOf(x.parent) !== -1 && (x.ladder || 'store') === 'store') unitSet[u] = true; });
  Object.keys(c.scope.units).forEach(function (u) { var x = c.org.unit[u]; if (x && x.active !== false && (x.ladder || 'store') === 'store') unitSet[u] = true; });
  var units = Object.keys(unitSet).map(function (u) { return { unit: u, name: c.org.unit[u].name, brand: c.org.unit[u].parent }; });
  if (!units.length) return evFail_('no_scope', '你沒有可以查看的單位');
  var unit = evStr_(payload.unit) || units[0].unit;
  if (!unitSet[unit]) return evFail_('forbidden', '你不能查看這個單位');
  var q = evValidQuarter_(payload.quarter) ? payload.quarter : evQuarterNow_(c.today);
  var cache = evCache_();
  var sameUnit = c.me && c.me.unit === unit;
  var people = c.people.filter(function (p) { return p.unit === unit && evEvaluable_(p, c.org) && (sameUnit || c.scope.canView(p)); });
  var finalized = cache.fin.some(function (r) { return r.quarter === q && evStr_(r.unit) === unit; });   // 這一店這一季有定稿（個人是否鎖住看 rows[].locked）
  var full = evFullView_(c);
  var winHide = evWindowHidden_(c, q);
  var didPeer = function (p) { return cache.peer.some(function (x) { return x.quarter === q && stfNormEmp_(x.rater) === p.emp; }); };
  var rows = people.map(function (p) {
    var self = c.me && p.emp === c.me.emp;
    var view = !self && c.scope.canView(p);
    var r = view ? evPersonQuarter_(c, p, q, cache) : null;
    var f = r ? evFreeze_(r) : null;
    var kind = r ? r.kind : evKind_(p);
    var sh = f ? evScoreHide_(evAnon_(r, f, cache, p, q, c.me ? c.me.emp : ''), full) : null;
    if (sh) evHideScores_(f, kind, sh);   // 同事少於 2 位不給分數（fx1223 #1；第 4 輪 B3 態度／表現各自守門）
    return {
      emp: p.emp, name: p.name, title: p.title, titleName: (c.org.title[p.title] || {}).name || p.title, kind: kind, isMe: !!self,
      canManage: !self && c.scope.canManage(p), canView: view,
      locked: evFinalizedFor_(cache, p, q),
      // 誰送了互評（店長催填用，同原本）；匿名靠分數門檻守：評分同事不足 2 位時店長拿不到由星等算出的分數
      peerDone: didPeer(p),
      selfDone: cache.self.some(function (x) { return x.quarter === q && stfNormEmp_(x.emp_no) === p.emp; }),
      // 填寫期間（第 4 輪 #6）：店長、督導只看誰送了／還沒送，結果一律換成不含任何分數與份數的空殼
      result: (view && winHide) ? evWindowResult_() : (f ? { attitude: f.attitude, performance: f.performance, adjAtt: f.adjAtt, adjPerf: f.adjPerf, subtotal: f.subtotal, total: f.total, grade: f.grade, wageIdx: f.wageIdx, attCount: f.attCount, perfCount: f.perfCount, source: r.source,
        scoresHidden: !!f.scoresHidden, kindOther: f.kindOther || 0 } : null)
    };
  });
  var company = (c.scope.all || c.isAdmin || c.scope.units[unit]) ? cache.msg.filter(function (m) { return m.kind === 'company' && m.quarter === q && evStr_(m.to) === unit; }).map(function (m) { return evStr_(m.text); }) : [];
  var published = evResultVisible_(q, c.today);
  return { ok: true, data: { units: units, unit: unit, unitName: c.org.unit[unit].name, brand: c.org.unit[unit].parent, quarter: q, finalized: finalized,
    windowOpen: evWindowOpen_(c.today), rows: rows, company: company, wageTiers: evWageOf_(c.org.unit[unit].parent), gradeTable: evGradeOf_(c.org.unit[unit].parent), canFinalize: c.scope.admin,
    // 公布狀態（fx1223 #2）：published＝已過 10 號公布；reopened＝人資解除公布中（主管可改、同仁暫時看不到）；finalizeBlocked＝填寫期間不能定稿（fx1223 #5）
    published: published, reopened: cache.reopen.some(function (x) { return x.quarter === q && evStr_(x.unit) === unit; }),
    finalizeBlocked: evFinalizeBlocked_(c, q), windowHidden: winHide,
    // 解除公布後還沒重新定稿的店與季（只給有定稿權限的人；fx1223 驗收 #4：忘了重新定稿，同仁會一直看不到那季）
    reopenPending: c.scope.admin ? cache.reopen.map(function (x) { return { unit: evStr_(x.unit), unitName: (c.org.unit[evStr_(x.unit)] || {}).name || evStr_(x.unit), quarter: evStr_(x.quarter), at: evStr_(x.at).slice(0, 10) }; })
      .sort(function (a, b2) { return a.quarter < b2.quarter ? 1 : (a.quarter > b2.quarter ? -1 : (a.unitName < b2.unitName ? -1 : 1)); }) : [] } };
}

/** 一人一季明細（不含評分者身分）＋主管可編的欄位。payload {emp, quarter} */
function handleEvPersonDetail_(token, payload) {
  var c = evEnter_(token);
  if (!c.ok) return c;
  if (!evReady_()) return evNotInited_();
  payload = payload || {};
  var p = c.byEmp[stfNormEmp_(payload.emp)];
  if (!p || !c.scope.canView(p)) return evFail_('forbidden', '你不能查看這位同仁');
  var q = evValidQuarter_(payload.quarter) ? payload.quarter : evQuarterNow_(c.today);
  var cache = evCache_();
  var r = evPersonQuarter_(c, p, q, cache);
  var kind = r ? r.kind : evKind_(p);   // 受評當時的身分（fx1223 #4）
  var sup = cache.sup.filter(function (x) { return x.quarter === q && stfNormEmp_(x.ratee) === p.emp; })[0];
  var tpl = kind === 'ft' ? evTplFor_(p, sup) : { title: '', items: [] };
  var nb = cache.newbie.filter(function (x) { return stfNormEmp_(x.emp_no) === p.emp; })[0];
  var f = r ? evFreeze_(r) : null;
  if (f) {
    // 扣掉看的人自己，同事少於兩人：逐題平均＝自評＋那一位（或那一位＋看的人自己），回自評或逐題就能反推（審查 #4、fx1223 #1）；定稿、匯入也一樣
    if (r.source === 'live') { f.selfAtt = r.selfAtt; f.selfPerf = r.selfPerf; f.peerAttItems = r.peerAttItems; f.peerPerfItems = r.peerPerfItems; f.peerCount = r.peerCount; }
    var an = evAnon_(r, f, cache, p, q, c.me ? c.me.emp : '');
    evHideFewItems_(f, an);
    var sh = evScoreHide_(an, evFullView_(c));
    if (sh) evHideScores_(f, kind, sh);
  }
  // 填寫期間（第 4 輪 #6）：店長、督導看不到任何分數（含正職 KPI 表現、逐題、份數）；主管自己輸入的 KPI 評等、加減分在 sup 照給（打 KPI 用）
  var winHide = evWindowHidden_(c, q);
  if (winHide) f = evWindowResult_();
  var supLock = evSupLock_(c, cache, p, q);
  return { ok: true, data: {
    emp: p.emp, name: p.name, kind: kind, unit: p.unit, brand: p.brand, quarter: q,
    canManage: c.scope.canManage(p),
    finalized: supLock === 'final',   // 個人有定稿列才算鎖（KPI 沒評完被略過的人仍可補打，審查 #1）
    // 改分鎖（fx1223 #2）：final／published（只鎖分數，回饋仍可寫）／no_ratings（整筆不能存）／''
    supLock: supLock,
    result: f, source: (r && !winHide) ? r.source : null, windowHidden: winHide,
    sup: { kpi: sup ? evJson_(sup.kpi, {}) : {}, adjAtt: sup ? Number(sup.adj_att) || 0 : 0, adjPerf: sup ? Number(sup.adj_perf) || 0 : 0, adjReason: sup ? evStr_(sup.adj_reason) : '', feedback: sup ? evStr_(sup.feedback) : '' },
    tpl: tpl, tplTitles: evTplTitles_(p.brand),
    newbie: nb ? Object.assign({ at: evStr_(nb.at).slice(0, 10), labels: evJson_(nb.labels, {}), att: evJson_(nb.att, []), perf: evJson_(nb.perf, []) }, evNewbieScore_(evJson_(nb.att, []), evJson_(nb.perf, []))) : null
  } };
}

/** payload {emp, quarter, kpi?, tpl_title?, adj_att?, adj_perf?, adj_reason?, feedback?}：只改有帶的欄位 */
function handleEvSupSave_(token, payload) {
  var c = evEnter_(token);
  if (!c.ok) return c;
  if (!evReady_()) return evNotInited_();
  payload = payload || {};
  var p = c.byEmp[stfNormEmp_(payload.emp)];
  if (!p || !evEvaluable_(p, c.org) || !c.scope.canManage(p)) return evFail_('forbidden', '你不能替這位同仁打分');
  var q = evValidQuarter_(payload.quarter) ? payload.quarter : evQuarterNow_(c.today);
  if (evQuarterCmp_(q, evQuarterNow_(c.today)) > 0) return evFail_('bad_request', '還沒到的季度不能打分');
  var num = evAdjNum_;   // 與匯入成績共用（第 4 輪 B5）
  if ('adj_att' in payload && num(payload.adj_att) === null) return evFail_('bad_request', '態度調整要是 -100～100 的數字');
  if ('adj_perf' in payload && num(payload.adj_perf) === null) return evFail_('bad_request', '表現調整要是 -100～100 的數字');
  if ('kpi' in payload && (typeof payload.kpi !== 'object' || Array.isArray(payload.kpi) || !payload.kpi)) return evFail_('bad_request', 'KPI 格式錯誤');
  return evWithLock_(function () {
    var cache = evCache_();
    var lock = evSupLock_(c, cache, p, q);
    if (lock === 'final') return evFail_('finalized', '這位同仁這一季已定稿，要改請人資先解除定稿');
    if (lock === 'no_ratings') return evFail_('no_ratings', '這一季這位同仁沒有任何評分，不能打分或寫回饋');   // fx1223 #2：很久以前沒評過的季度不能憑空長出一季
    var cur = cache.sup.filter(function (x) { return x.quarter === q && stfNormEmp_(x.ratee) === p.emp; })[0] || {};
    var o = { quarter: q, ratee: p.emp, kpi: cur.kpi || '', tpl_title: cur.tpl_title || '', adj_att: cur.adj_att || 0, adj_perf: cur.adj_perf || 0,
      adj_reason: cur.adj_reason || '', feedback: cur.feedback || '', by: c.me ? c.me.emp : String(c.user.id), at: evNowText_() };
    if ('tpl_title' in payload) o.tpl_title = evStr_(payload.tpl_title).slice(0, 20);
    var clean = null;
    var tplKeys = evTplFor_(p, { tpl_title: o.tpl_title }).items.map(function (it) { return it.key; });   // 這次存完後實際用的範本
    if ('kpi' in payload) {
      // 第 4 輪 B1：只收範本裡的題目代碼（原樣比對、不修剪，避免兩個寫法對到同一題）；評等只收 A～D／完成／未完成／空白
      clean = {};
      var badSel = '', badKey = '';
      Object.keys(payload.kpi).forEach(function (k) {
        if (tplKeys.indexOf(k) === -1) { badKey = badKey || k; return; }
        var v = payload.kpi[k];
        v = (v && typeof v === 'object' && !Array.isArray(v)) ? v : {};
        var sel = evStr_(v.sel);
        if (['A', 'B', 'C', 'D', '完成', '未完成', ''].indexOf(sel) === -1) { badSel = sel; return; }
        clean[k] = { sel: sel, actual: evStr_(v.actual).slice(0, 200) };
      });
      if (badKey) return evFail_('bad_request', 'KPI 項目代碼不在這位同仁的範本裡：' + String(badKey).slice(0, 40));
      if (badSel) return evFail_('bad_request', 'KPI 評等只能是 A／B／C／D 或完成／未完成');
      o.kpi = JSON.stringify(clean);
    }
    if ('adj_att' in payload) o.adj_att = num(payload.adj_att);
    if ('adj_perf' in payload) o.adj_perf = num(payload.adj_perf);
    if ('adj_reason' in payload) o.adj_reason = evStr_(payload.adj_reason).slice(0, 500);
    if ('feedback' in payload) o.feedback = evStr_(payload.feedback).slice(0, 2000);
    // 已公布（每季第一個月 10 號起）、人資沒解除公布 → 分數不能再動（KPI 評等、範本、加減分）；
    // 第 4 輪 B1：公布後只更新明確允許的文字欄位（EV_SUP_TEXT_AFTER_PUBLISH＋KPI 的「實際值」），其他欄位一律沿用原值；
    //   帶了與原值不同的分數欄位 → published。KPI 逐題結構化比較（範本每一題的評等，沒帶＝空白）。
    if (lock === 'published') {
      var curK = evJson_(cur.kpi, {}) || {};
      var selOf = function (m, k) { return evStr_(((m || {})[k] || {}).sel); };
      var curTplKeys = evTplFor_(p, cur).items.map(function (it) { return it.key; });
      var changed = evStr_(o.tpl_title) !== evStr_(cur.tpl_title) ||
        (Number(o.adj_att) || 0) !== (Number(cur.adj_att) || 0) || (Number(o.adj_perf) || 0) !== (Number(cur.adj_perf) || 0) ||
        (clean !== null && curTplKeys.some(function (k) { return selOf(clean, k) !== selOf(curK, k); }));
      if (changed) return evFail_('published', '這一季成績已公布，不能再改分；要改請人資在「單位結果」按「解除公布」');
      var keep = { quarter: q, ratee: p.emp, kpi: cur.kpi || '', tpl_title: cur.tpl_title || '', adj_att: cur.adj_att || 0, adj_perf: cur.adj_perf || 0,
        adj_reason: cur.adj_reason || '', feedback: cur.feedback || '', by: o.by, at: o.at };
      EV_SUP_TEXT_AFTER_PUBLISH.forEach(function (k) { keep[k] = o[k]; });
      if (clean !== null) {
        var merged = JSON.parse(JSON.stringify(curK));
        Object.keys(clean).forEach(function (k) { merged[k] = { sel: selOf(curK, k), actual: clean[k].actual }; });
        keep.kpi = JSON.stringify(merged);
      }
      o = keep;
    }
    evRewrite_('sup', function (x) { return !(x.quarter === q && stfNormEmp_(x.ratee) === p.emp); }, [o]);
    return { ok: true, data: { saved: true } };
  });
}

// ============================================================
// 7. 設定（platform.eval-admin）
// ============================================================

function evAdminEnter_(token) {
  var c = evEnter_(token);
  if (!c.ok) return c;
  if (!c.scope.admin) return evFail_('forbidden', '只有評核管理者（預設人資總監）可以操作');
  if (!evReady_()) return evNotInited_();
  return c;
}
function evBrandOk_(b) { return EV_BRANDS.indexOf(evStr_(b)) !== -1; }

/** 建 12 張 ev_ 分頁（只補不覆蓋）、四品牌時薪與等第預設、perm_map 補預設規則。只有 role admin */
function setupEval(auth) {
  var ss = SpreadsheetApp.getActive();
  var wage = [], grade = [];
  EV_BRANDS.forEach(function (b) {
    EV_WAGE_DEFAULT.forEach(function (w, i) { wage.push([b, i + 1, w[0], w[1]]); });
    EV_GRADE_DEFAULT.forEach(function (g) { grade.push([b, g.grade, g.min, g.base]); });
  });
  Object.keys(EV_SH).forEach(function (k) {
    stfEnsureSheet_(ss, EV_SH[k], EV_H[k], k === 'wage' ? wage : (k === 'grade' ? grade : []));
  });
  return { ok: true, permAdded: evPermSeed_(auth) };
}
/** 同 StoreOps.gs storeopsPermSeed_：只補 perm_map 還沒有的同一條規則；perm 表沒初始化就略過 */
function evPermSeed_(auth) {
  var ss = SpreadsheetApp.getActive();
  var t = permReadTable_(ss, PERM_SHEET_MAP, PERM_MAP_HEADERS);
  if (t.missing || t.mismatch) return [];
  var have = {};
  t.rows.forEach(function (r) { have[[permStr_(r[1]), permStr_(r[2]), permStr_(r[3]), permStr_(r[4])].join('|')] = true; });
  var next = permAcNextId_(t.rows, 'R');
  var now = permNowText_(), by = permAuthId_(auth) || 'system';
  var rows = [], ids = [];
  EV_PERM_DEFAULT_RULES.forEach(function (r) {
    if (have[r.join('|')]) return;
    var id = next();
    ids.push(id);
    rows.push([id, r[0], r[1], r[2], r[3], 'TRUE', now, by]);
  });
  if (rows.length) {
    var sh = ss.getSheetByName(PERM_SHEET_MAP);
    sh.getRange(sh.getLastRow() + 1, 1, rows.length, PERM_MAP_HEADERS.length).setValues(rows);
    stfLog_('', 'perm_map_seed', by, ids.join(','));
  }
  return ids;
}
function handleEvSetup_(token) {
  var sess = authResolveSession_(token);
  if (!sess.ok) return evFail_('unauthorized', sess.error);
  if (String(sess.user.role) !== 'admin') return evFail_('forbidden', '只有系統管理者可以初始化');
  try { return { ok: true, data: setupEval(sess.user) }; } catch (e) { return evFail_('bad_request', String(e && e.message || e)); }
}

/** 題庫、範本、時薪、等第一次讀（設定頁）。payload {brand} */
function handleEvBankGet_(token, payload) {
  var c = evAdminEnter_(token);
  if (!c.ok) return c;
  var b = evStr_(payload && payload.brand);
  if (!evBrandOk_(b)) return evFail_('bad_request', '品牌代碼錯誤');
  var tpls = {};
  evTplTitles_(b).forEach(function (t) { tpls[t] = evTplOf_(b, t); });
  return { ok: true, data: { brand: b, bank: evBankOf_(b), tpls: tpls, wage: evWageOf_(b), grade: evGradeOf_(b) } };
}

/** payload {brand, set, items:[{key, label, levels:[5 句，5★→1★]}]}：整組取代 */
function handleEvBankSave_(token, payload) {
  var c = evAdminEnter_(token);
  if (!c.ok) return c;
  payload = payload || {};
  var b = evStr_(payload.brand), set = evStr_(payload.set);
  if (!evBrandOk_(b) || EV_SETS.indexOf(set) === -1) return evFail_('bad_request', '品牌或題組代碼錯誤');
  // 填寫期間改題目＝同一季前後送出的題數不同、會混在一起平均（審查 #3）→ 擋，請在 6 號以後改
  if (evWindowOpen_(c.today)) return evFail_('window_closed', '填寫期間（每季第一個月 1～5 號）不能改題目，請 6 號以後再改');
  var items = payload.items;
  if (!Array.isArray(items) || !items.length || items.length > 30) return evFail_('bad_request', '題目要 1～30 題');
  var keys = {}, rows = [], now = evNowText_(), by = c.me ? c.me.emp : String(c.user.id);
  for (var i = 0; i < items.length; i++) {
    var it = items[i] || {};
    var key = evStr_(it.key), label = evStr_(it.label);
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(key) || keys[key]) return evFail_('bad_request', '第 ' + (i + 1) + ' 題代碼錯誤或重複');
    if (!label || label.length > 100) return evFail_('bad_request', '第 ' + (i + 1) + ' 題題目空白或太長');
    if (!Array.isArray(it.levels) || it.levels.length !== 5 || it.levels.some(function (s) { return evStr_(s).length > 300; })) return evFail_('bad_request', '第 ' + (i + 1) + ' 題要有 5 級星等說明');
    keys[key] = true;
    rows.push({ brand: b, set: set, ord: i + 1, key: key, label: label, levels: JSON.stringify(it.levels.map(evStr_)), active: 'TRUE', updated_at: now, updated_by: by });
  }
  return evWithLock_(function () {
    evRewrite_('bank', function (r) { return !(evStr_(r.brand) === b && evStr_(r.set) === set); }, rows);
    return { ok: true, data: { count: rows.length } };
  });
}

/** payload {brand, title, items:[{key, type:'技能'|'執行力', label, target, a,b,c,d, weight}]}；items 空＝刪掉這張範本 */
function handleEvTplSave_(token, payload) {
  var c = evAdminEnter_(token);
  if (!c.ok) return c;
  payload = payload || {};
  var b = evStr_(payload.brand), title = evStr_(payload.title);
  if (!evBrandOk_(b) || !/^[a-z]{1,10}$/.test(title)) return evFail_('bad_request', '品牌或職稱代碼錯誤');
  var items = Array.isArray(payload.items) ? payload.items : null;
  if (!items || items.length > 20) return evFail_('bad_request', '項目要 0～20 項');
  var keys = {}, rows = [];
  for (var i = 0; i < items.length; i++) {
    var it = items[i] || {};
    var key = evStr_(it.key), type = evStr_(it.type), w = Number(it.weight);
    if (!/^[a-z0-9_]{1,40}$/.test(key) || keys[key]) return evFail_('bad_request', '第 ' + (i + 1) + ' 項代碼錯誤或重複');
    if (type !== '技能' && type !== '執行力') return evFail_('bad_request', '第 ' + (i + 1) + ' 項類型要是技能或執行力');
    if (isNaN(w) || w < 0 || w > 70) return evFail_('bad_request', '第 ' + (i + 1) + ' 項比重錯誤');
    keys[key] = true;
    rows.push({ brand: b, title: title, ord: i + 1, key: key, type: type, label: evStr_(it.label).slice(0, 200), target: evStr_(it.target).slice(0, 200),
      a: evStr_(it.a).slice(0, 200), b: evStr_(it.b).slice(0, 200), c: evStr_(it.c).slice(0, 200), d: evStr_(it.d).slice(0, 200), weight: w });
  }
  return evWithLock_(function () {
    evRewrite_('tpl', function (r) { return !(evStr_(r.brand) === b && evStr_(r.title) === title); }, rows);
    return { ok: true, data: { count: rows.length, total: rows.reduce(function (s, r) { return s + r.weight; }, 0) } };
  });
}

/** payload {brand, rows:[[區間文字, 時薪], …]} */
function handleEvWageSave_(token, payload) {
  var c = evAdminEnter_(token);
  if (!c.ok) return c;
  payload = payload || {};
  var b = evStr_(payload.brand);
  if (!evBrandOk_(b) || !Array.isArray(payload.rows) || !payload.rows.length || payload.rows.length > 20) return evFail_('bad_request', '時薪級距格式錯誤');
  var rows = payload.rows.map(function (r, i) { return { brand: b, ord: i + 1, range_text: evStr_(r && r[0]).slice(0, 40), wage: evStr_(r && r[1]).slice(0, 20) }; });
  if (rows.some(function (r) { return !r.range_text; })) return evFail_('bad_request', '每一列都要有分數區間');
  return evWithLock_(function () { evRewrite_('wage', function (r) { return evStr_(r.brand) !== b; }, rows); return { ok: true, data: { count: rows.length } }; });
}

/** payload {brand, rows:[{grade, min, base}]}：要有一列 min=0 */
function handleEvGradeSave_(token, payload) {
  var c = evAdminEnter_(token);
  if (!c.ok) return c;
  payload = payload || {};
  var b = evStr_(payload.brand);
  if (!evBrandOk_(b) || !Array.isArray(payload.rows) || !payload.rows.length || payload.rows.length > 10) return evFail_('bad_request', '等第表格式錯誤');
  var rows = [];
  for (var i = 0; i < payload.rows.length; i++) {
    var r = payload.rows[i] || {};
    var min = Number(r.min), base = Number(r.base);
    if (!evStr_(r.grade) || isNaN(min) || min < 0 || min > 100 || isNaN(base) || base < 0 || base > 10) return evFail_('bad_request', '第 ' + (i + 1) + ' 列格式錯誤');
    rows.push({ brand: b, grade: evStr_(r.grade).slice(0, 4), min_score: min, bonus_base: base });
  }
  if (!rows.some(function (r) { return r.min_score === 0; })) return evFail_('bad_request', '要有一列最低分是 0');
  return evWithLock_(function () { evRewrite_('grade', function (r) { return evStr_(r.brand) !== b; }, rows); return { ok: true, data: { count: rows.length } }; });
}

/** 填寫期間（本季的每季第一個月 1～5 號）還在收互評、自評，不能定稿（fx1223 #5）；回原因字串或 '' */
function evFinalizeBlocked_(c, q) {
  return (evWindowOpen_(c.today) && q === evQuarterNow_(c.today)) ? '填寫期間（每季第一個月 1～5 號）還在收互評與自評，6 號以後才能定稿' : '';
}
/**
 * 定稿：payload {unit, quarter}。把該單位該季每人的即時結果凍結進 ev_final（重按＝重新定稿，也＝把「解除公布」收回、重新公布）。
 * 重新定稿只覆蓋這次算得出新值的人；已離職、調店、這次被略過的人原本的定稿列保留（fx1223 #6：以前會整店刪掉重寫，離職者的定稿成績會不見）。
 */
function handleEvFinalize_(token, payload) {
  var c = evAdminEnter_(token);
  if (!c.ok) return c;
  payload = payload || {};
  var unit = evStr_(payload.unit), q = evStr_(payload.quarter);
  if (!c.org.unit[unit] || !evValidQuarter_(q)) return evFail_('bad_request', '單位或季度錯誤');
  if (evQuarterCmp_(q, evQuarterNow_(c.today)) > 0) return evFail_('bad_request', '還沒到的季度不能定稿');
  var blocked = evFinalizeBlocked_(c, q);
  if (blocked) return evFail_('window_open', blocked);
  return evWithLock_(function () {
    var cache = evCache_();
    var old = cache.fin.filter(function (r) { return r.quarter === q && evStr_(r.unit) === unit; });
    cache.fin = cache.fin.filter(function (r) { return !(r.quarter === q && evStr_(r.unit) === unit); });   // 重新定稿：以即時值為準
    // 同季同人只能有一列定稿（驗收 #2）：已在別店定稿（季中調店）→ 保留原店那一列，這店略過、回應註明；要改用新店算請先解除原店定稿
    var finElse = {};
    cache.fin.forEach(function (r) { if (r.quarter === q) finElse[stfNormEmp_(r.emp_no)] = evStr_(r.unit); });
    var now = evNowText_(), by = c.me ? c.me.emp : String(c.user.id);
    var rows = [], skippedP = [], noScoreP = [], fresh = {}, elsewhere = [];
    c.people.filter(function (p) { return p.unit === unit && evEvaluable_(p, c.org); }).forEach(function (p) {
      if (finElse[p.emp]) { elsewhere.push({ name: p.name, emp: p.emp, unit: finElse[p.emp], unitName: (c.org.unit[finElse[p.emp]] || {}).name || finElse[p.emp] }); return; }
      var r = evPersonQuarter_(c, p, q, cache);
      if (!r) return;
      if (evIncomplete_(r)) { skippedP.push(p); return; }   // 正職 KPI 沒評完不鎖（同舊站）
      var fz = evFreeze_(r);
      if (!evHasTotal_(fz)) { noScoreP.push(p); return; }   // 第 4 輪 B4：算不出實際分數（沒有互評與自評、只有主管資料）→ 略過，不寫空成績、不蓋掉舊定稿
      fresh[p.emp] = true;
      rows.push({ quarter: q, unit: unit, emp_no: p.emp, kind: r.kind, result: JSON.stringify(fz), by: by, at: now });
    });
    // 舊的空成績定稿列（total 不是數字，修正前會寫出來）不算有效定稿：這次也算不出分數的人，那一列拿掉（解開鎖），不沿用
    var noScoreEmp = {};
    noScoreP.forEach(function (p) { noScoreEmp[p.emp] = true; });
    var dropOld = function (r) { return noScoreEmp[stfNormEmp_(r.emp_no)] && !evHasTotal_(evJson_(r.result, {})); };
    var kept = old.filter(function (r) { return !fresh[stfNormEmp_(r.emp_no)] && !dropOld(r); });   // 沿用原定稿（離職、調店、這次 KPI 沒評完或算不出分數的人）
    var keptEmp = {};
    kept.forEach(function (r) { keptEmp[stfNormEmp_(r.emp_no)] = true; });
    var skipped = skippedP.filter(function (p) { return !keptEmp[p.emp]; }).map(function (p) { return p.name; });
    var noScore = noScoreP.map(function (p) { return { name: p.name, emp: p.emp, kept: !!keptEmp[p.emp] }; });
    // 留下：別店別季、這店這季這次沒重算到的舊定稿列；拿掉：這店這季要覆蓋的人、解除公布記號（＝重新公布）、算不出分數者的空成績舊列
    evRewrite_('fin', function (r) {
      if (!(r.quarter === q && evStr_(r.unit) === unit)) return true;
      if (evIsReopenRow_(r)) return false;
      if (dropOld(r)) return false;
      return !fresh[stfNormEmp_(r.emp_no)];
    }, rows);
    return { ok: true, data: { count: rows.length, skipped: skipped, kept: kept.length, elsewhere: elsewhere, noScore: noScore } };
  });
}
/**
 * 解除定稿：payload {unit, quarter}。拿掉這店這季的定稿列（回到即時值）。
 * payload.reopen＝true 是「解除公布」（fx1223 #2）：已公布的季度重新開放主管改分、還沒定稿的同仁暫時看不到這季；
 *   只加記號、不動定稿列（已定稿的人仍鎖住，要改他先解除定稿）。改完由人資按「定稿」重新公布。權限同定稿（platform.eval-admin）。
 */
function handleEvUnfinalize_(token, payload) {
  var c = evAdminEnter_(token);
  if (!c.ok) return c;
  payload = payload || {};
  var unit = evStr_(payload.unit), q = evStr_(payload.quarter);
  if (!c.org.unit[unit] || !evValidQuarter_(q)) return evFail_('bad_request', '單位或季度錯誤');
  // reopen 只收布林值：字串 "true"、1 之類回錯，不可以退化成整店「解除定稿」（驗收 #3）
  if ('reopen' in payload && typeof payload.reopen !== 'boolean') return evFail_('bad_request', 'reopen 只能是 true 或 false');
  if (payload.reopen === true) {
    if (!evResultVisible_(q, c.today)) return evFail_('bad_request', '這一季還沒公布，主管本來就可以改');
    return evWithLock_(function () {
      var cache = evCache_();
      if (cache.reopen.some(function (r) { return r.quarter === q && evStr_(r.unit) === unit; })) return { ok: true, data: { reopened: true } };
      evAppend_('fin', [{ quarter: q, unit: unit, emp_no: '', kind: EV_REOPEN_KIND, result: '', by: c.me ? c.me.emp : String(c.user.id), at: evNowText_() }]);
      return { ok: true, data: { reopened: true } };
    });
  }
  return evWithLock_(function () {
    evRewrite_('fin', function (r) { return !(r.quarter === q && evStr_(r.unit) === unit) || evIsReopenRow_(r); });
    return { ok: true, data: { done: true } };
  });
}

/** 舊成績匯入第一步：瀏覽器送姓名清單＋單位，回同名同仁的編號（同名多人全列，由人選）。payload {unit, names:[…]} */
function handleEvImportPreview_(token, payload) {
  var c = evAdminEnter_(token);
  if (!c.ok) return c;
  payload = payload || {};
  var unit = evStr_(payload.unit);
  var names = Array.isArray(payload.names) ? payload.names.slice(0, 200).map(evStr_) : [];
  return { ok: true, data: { matches: names.map(function (n) {
    var hits = c.people.filter(function (p) { return p.name === n && evBrandOk_(p.brand); })
      .map(function (p) { return { emp: p.emp, unit: p.unit, unitName: (c.org.unit[p.unit] || {}).name || p.unit, sameUnit: p.unit === unit }; });
    return { name: n, hits: hits };
  }) } };
}
/** 第二步：payload {rows:[{quarter, emp, kind, result:{attitude, performance, adjAtt, adjPerf, total, attItems?, perfItems?, attLabels?, perfLabels?}}]}；同季同人取代 */
function handleEvImportCommit_(token, payload) {
  var c = evAdminEnter_(token);
  if (!c.ok) return c;
  var list = payload && payload.rows;
  if (!Array.isArray(list) || !list.length || list.length > 2000) return evFail_('bad_request', '沒有要匯入的資料');
  var rows = [], now = evNowText_(), by = c.me ? c.me.emp : String(c.user.id), keyset = {};
  for (var i = 0; i < list.length; i++) {
    var r = list[i] || {};
    var p = c.byEmp[stfNormEmp_(r.emp)];
    if (!p || !evValidQuarter_(r.quarter) || (r.kind !== 'pt' && r.kind !== 'ft') || !r.result || typeof r.result !== 'object') return evFail_('bad_request', '第 ' + (i + 1) + ' 筆格式錯誤');
    var res = r.result;
    var bad = function (m) { return evFail_('bad_request', '第 ' + (i + 1) + ' 筆' + m); };
    // 第 4 輪 B5：先驗各分項（有限數字），調整值與主管加減分共用 evAdjNum_（單項 ±100），再驗總分上下限與一致性
    var blank = function (v) { return v === null || v === undefined || v === ''; };
    var att = blank(res.attitude) ? null : evFiniteNum_(res.attitude);
    var perf = blank(res.performance) ? null : evFiniteNum_(res.performance);
    if (!blank(res.attitude) && (att === null || att < 0 || att > 100)) return bad('態度分數錯誤');
    if (!blank(res.performance) && (perf === null || perf < 0 || perf > 100)) return bad('表現分數錯誤');
    var aAdj = blank(res.adjAtt) ? 0 : evAdjNum_(res.adjAtt), pAdj = blank(res.adjPerf) ? 0 : evAdjNum_(res.adjPerf);
    if (aAdj === null) return bad('態度調整要是 -100～100 的數字');
    if (pAdj === null) return bad('表現調整要是 -100～100 的數字');
    var tot = evFiniteNum_(res.total);
    if (tot === null || tot < 0 || tot > 100) return bad('總分錯誤');
    if (att !== null) {
      var expect = att + (perf || 0) + aAdj + pAdj;
      if (Math.abs(Math.max(0, Math.min(expect, 100)) - tot) > 0.15) return evFail_('bad_request', '第 ' + (i + 1) + ' 筆：態度＋表現＋調整（' + evRound1_(expect) + '）跟實際分數（' + tot + '）對不上');
    }
    var g = evGradeFor_(tot, evGradeOf_(p.brand));
    var frozen = { attitude: att, performance: perf,
      adjAtt: aAdj, adjPerf: pAdj, total: tot, grade: g ? g.grade : null, bonusBase: g ? g.base : null,
      wageIdx: evWageTierIndex_(evWageOf_(p.brand), tot), attItems: res.attItems || null, perfItems: res.perfItems || null,
      attLabels: res.attLabels || [], perfLabels: res.perfLabels || [] };
    frozen.subtotal = frozen.attitude === null ? null : evRound1_(frozen.attitude + (frozen.performance || 0));
    keyset[r.quarter + '|' + p.emp] = true;
    rows.push({ quarter: r.quarter, emp_no: p.emp, kind: r.kind, result: JSON.stringify(frozen), src: 'mala-eval', by: by, at: now });
  }
  return evWithLock_(function () {
    evRewrite_('hist', function (x) { return !keyset[x.quarter + '|' + stfNormEmp_(x.emp_no)]; }, rows);
    return { ok: true, data: { count: rows.length } };
  });
}
