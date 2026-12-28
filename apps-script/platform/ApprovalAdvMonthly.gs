/**
 * 鼎兆元管理系統｜表單簽核 — 個人代墊「月底彙整清單」
 * 設計、欄位、action 形狀：docs/approvals/adv-matrix.md（第 3～6 節）。開關 Script Property APV_ADV_MONTHLY_ON（恰好 '1' 才產生新清單；已產生的照常可簽）。
 *
 * 每位送件人每月一張（月中調動過＝依「送出當時的單位／部門」分張）：列出他當月送出的個人代墊（單筆），請這些單「依單筆金額實際需要的權限人」聯集再由低到高各簽一次。
 * 只是事後再看一次：不影響原單的簽核、出帳、損益與匯款清單。
 * 歸屬規則（不漏算、不重算）：以「單號＋版次」為一次送出。每次送出，在產生當下仍有效的版本，恰好進一張清單；產生當下還沒進任何清單的都收，
 *   所以產生後到午夜前才送的單，會進下個月的清單（畫面標 carry）。
 * 找人一律用「送出當時的單位／部門」（apvAdvmRCtx_），不用送件人現在的身分；人則是現任者。
 * 寫入順序固定：明細 → 事件 → 清單主列。主列是完成點：主列還沒寫＝這一版不存在，重做時原地覆寫（apvAdvmPutItems_），不會留下重複列。
 * 依賴：Approvals.gs（讀單、事件、脈絡）、ApprovalRoute.gs 第 6 節（找人、往前走）、Staff.gs。分頁第一次產生才建。
 * ⚠ 本檔不得出現真實同仁資料（dzy 是 public repo）。
 */

var APV_ADVM_PROP_ON = 'APV_ADV_MONTHLY_ON';
var APV_SHEET_ADVM = 'apv_adv_monthly';
var APV_SHEET_ADVM_ITEMS = 'apv_adv_monthly_items';
var APV_ADVM_HEADERS = ['id', 'month', 'emp', 'unit', 'dept', 'status', 'count', 'total', 'route_json', 'step', 'rev', 'sha256', 'created_at', 'updated_at'];
var APV_ADVM_ITEM_HEADERS = ['list_id', 'list_rev', 'seq', 'form_id', 'form_rev', 'submitted_at', 'spend_date', 'desc', 'category', 'amount', 'status', 'need', 'prev_list', 'moved'];
/** 算進清單的單據狀態：簽核中、待出帳、已匯款、找不到簽核人。退回未再送、撤回、作廢不算 */
var APV_ADVM_COUNTED = ['signing', 'handling', 'done', 'exception'];
/** 每月 1～7 號補產上個月（月底那天停機用）；更晚才恢復的不補，沒進清單的單會由下一張帶入 */
var APV_ADVM_BACKFILL_DAYS = 7;

// ============================================================
// 1. 純函式
// ============================================================

/** 台北時間某日 23:59:59.999 的毫秒 */
function apvAdvmDayEnd_(ymd) {
  return Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(5, 7)) - 1, Number(ymd.slice(8, 10)) + 1) - 8 * 60 * 60 * 1000 - 1;
}

/** 這個時刻該產生哪些月份：[{month, cutoff}]。當月最後一天（台北）＝當月、收到此刻為止；1～7 號＝補上個月、收到上個月最後一刻；其他日子＝[] */
function apvAdvmTargets_(ms) {
  var t = apvTaipei_(ms);
  var ym = t.y + '-' + t.m;
  if (Number(t.d) === apvLastDay_(ym)) return [{ month: ym, cutoff: ms }];
  if (Number(t.d) > APV_ADVM_BACKFILL_DAYS) return [];
  var prev = apvIdxMonth_(apvMonthIdx_(ym) - 1);
  return [{ month: prev, cutoff: apvAdvmDayEnd_(prev + '-' + apvLastDay_(prev)) }];
}

/**
 * 一張單依單筆金額實際需要的權限人：{roles, chain, eyes}。eyes＝只剩本人核准、多留一位非本人的單（chain 是 apvAdvEyes_ 的順序）。
 * 新規則的單＝圖上（或級距）那幾關；舊規則的單＝財務部主管「之前」那一關。跳過的關、本人核准的關、自動附加的財務部主管都不算。
 * 補到最高仍沒人（exception）→ 加上這筆金額原本所需的最高一級（清單簽核時現查，補到人就接得下去）。
 */
function apvAdvmNeed_(route) {
  var steps = (route && route.steps) || [];
  var own = [];
  for (var i = 0; i < steps.length; i++) {
    if (!route.matrix && steps[i].role === 'fin_head') break;
    own.push(steps[i]);
  }
  var roles = own.filter(function (s) { return s.status !== 'skipped' && !s.self; }).map(function (s) { return s.role; });
  var eyes = apvAdvIsEyes_(route);
  if (own.length && own[own.length - 1].status === 'skipped') {
    var top = eyes ? route.matrix.chain[0] : (route.row ? route.row.role : own[0].role);
    if (roles.indexOf(top) === -1) roles.push(top);
  }
  var chain = route && route.matrix ? (route.matrix.chain || []) : APV_ROLES.slice(Math.max(0, APV_ROLES.indexOf(roles[0])));
  return { roles: roles, chain: roles.length ? chain : [], eyes: eyes };
}

/** 清單的候補 r 對這一筆有沒有資格：只剩本人核准的＝任何一位非本人高層；其他＝不低於這筆金額所需的最高一級 */
function apvAdvmFits_(r, n) {
  if (n.eyes) return APV_ADV_EYES.indexOf(r) !== -1;
  return n.roles.every(function (x) { return APV_ADV_LEVEL[r] >= APV_ADV_LEVEL[x]; });
}

/**
 * 多張單的需要 → 清單路線：角色聯集、依層級由低到高。
 * 只剩本人核准的單，跟原單同一套：從 apvAdvEyes_ 的第一位重新找起（原單那時往後找到的人，不寫死在清單上）。整張清單都是本人核准（舊規則的單）→ 用 dfltEyes。
 * 最後一關沒人時的候補（chain 裡排在最後一關後面的）：只留對「每一筆」都有資格的；小額那筆可以往下找，不代表同一張的大額也可以。一個都沒有 → exception。
 */
function apvAdvmRoute_(needs, sender, ctx, dfltEyes) {
  var roles = [], more = [], eyes = null;
  var add = function (arr, r) { if (arr.indexOf(r) === -1) arr.push(r); };
  needs.forEach(function (n) {
    if (n.eyes) eyes = n.chain;
    (n.eyes ? [n.chain[0]] : n.roles).forEach(function (r) { add(roles, r); });
    n.chain.forEach(function (r) { add(more, r); });
  });
  if (!roles.length) { eyes = dfltEyes; roles = [eyes[0]]; }
  APV_ADV_EYES.concat(roles).forEach(function (r) { add(more, r); });
  var order = Object.keys(APV_ADV_LEVEL);
  var by = function (a, b) { return (APV_ADV_LEVEL[a] - APV_ADV_LEVEL[b]) || (order.indexOf(a) - order.indexOf(b)); };
  roles.sort(by);
  more.sort(by);
  var last = roles[roles.length - 1], full = eyes ? apvAdvEyesFull_(eyes) : null;      // 有只剩本人核准的單：候補照高層的順序，往上沒人還能往下找
  var tail = (full ? full.chain.filter(function (r) { return r !== last; }) : more.slice(more.indexOf(last) + 1))
    .filter(function (r) { return needs.every(function (n) { return apvAdvmFits_(r, n); }); });
  var m = { v: APV_ADV_MATRIX.ver, table: 'monthly', name: '月底彙整', chain: roles.filter(function (r) { return tail.indexOf(r) === -1; }).concat(tail) };
  if (full && full.own) m.own = full.own;      // 送件人自己的職稱：另有一位同職稱的人時才輪到（apvAdvNext_）
  return { v: 1, matrix: m, handler: '', steps: roles.map(function (r) { return apvAdvNewStep_(r, sender, ctx); }) };
}

// ============================================================
// 2. 讀寫
// ============================================================

function apvAdvMonthlyOn_() { return PropertiesService.getScriptProperties().getProperty(APV_ADVM_PROP_ON) === '1'; }

function apvAdvmLists_() {
  if (!stfSheet_(APV_SHEET_ADVM)) return [];
  return apvRows_(APV_SHEET_ADVM, APV_ADVM_HEADERS).map(function (r) {
    var o = r.o;
    return { row: r.row, o: { id: apvStr_(o.id), month: apvStr_(o.month), emp: apvStr_(o.emp).toUpperCase(), unit: apvStr_(o.unit), dept: apvStr_(o.dept), status: apvStr_(o.status),
      count: Number(o.count) || 0, total: Number(o.total) || 0, route: apvParseJson_(o.route_json, { v: 1, steps: [] }), step: apvNum_(o.step), rev: Number(o.rev) || 1,
      sha256: apvStr_(o.sha256), created_at: Number(o.created_at) || 0, updated_at: Number(o.updated_at) || 0 } };
  }).filter(function (r) { return r.o.id !== ''; });
}

/** 各清單「目前這一版」的明細（同一次送出只算一列）。回 {清單 id: [item]}。moved＝重送時原單已改成新版，只留著看、不計入 */
function apvAdvmItems_(lists) {
  var cur = {}, out = {}, dup = {};
  lists.forEach(function (x) { cur[x.o.id] = x.o.rev; out[x.o.id] = []; });
  if (!stfSheet_(APV_SHEET_ADVM_ITEMS)) return out;
  apvRows_(APV_SHEET_ADVM_ITEMS, APV_ADVM_ITEM_HEADERS).forEach(function (r) {
    var o = r.o, id = apvStr_(o.list_id);
    if (!cur.hasOwnProperty(id) || Number(o.list_rev) !== cur[id]) return;
    var k = id + '|' + apvAdvmKey_(o);
    if (dup[k]) return;
    dup[k] = true;
    out[id].push({ form_id: apvStr_(o.form_id), form_rev: Number(o.form_rev) || 1, submitted_at: Number(o.submitted_at) || 0, spend_date: apvStr_(o.spend_date), desc: apvStr_(o.desc),
      category: apvStr_(o.category), amount: Number(o.amount) || 0, status: apvStr_(o.status), need: apvStr_(o.need) ? apvStr_(o.need).split(',') : [], prev_list: apvStr_(o.prev_list), moved: apvStr_(o.moved) === '1', seq: Number(o.seq) || 0 });
  });
  Object.keys(out).forEach(function (k) { out[k].sort(function (a, b) { return a.seq - b.seq; }); });
  return out;
}

/** 一次送出的鍵：單號#版次 */
function apvAdvmKey_(o) { return apvStr_(o.form_id) + '#' + (Number(o.form_rev) || 1); }

/** 已進清單的送出：{listed: {'單號#版次': 清單 id}, last: {單號: 最後一張清單 id}} */
function apvAdvmListed_(lists, items) {
  var listed = {}, last = {}, rev = {};
  lists.forEach(function (x) {
    (items[x.o.id] || []).forEach(function (it) {
      listed[it.form_id + '#' + it.form_rev] = x.o.id;
      if (!rev[it.form_id] || it.form_rev > rev[it.form_id]) { rev[it.form_id] = it.form_rev; last[it.form_id] = x.o.id; }
    });
  });
  return { listed: listed, last: last };
}

function apvAdvmSave_(x) { apvPutRow_(APV_SHEET_ADVM, APV_ADVM_HEADERS, x.row, Object.assign({}, x.o, { route_json: JSON.stringify(x.o.route) })); }
function apvAdvmEvent_(o, actor, action, note, at) { apvAddEvent_({ id: o.id, rev: o.rev }, actor, action, note, o.sha256, at); }

/** 每一版的送出時間與送出當時凍結的路線（退回再送＝再送的那一版）：{'單號#版次': {at, route_json}} */
function apvAdvmRevs_() {
  var m = {};
  apvRows_(APV_SHEET_REVS, APV_REV_HEADERS).forEach(function (r) { m[apvStr_(r.o.form_id) + '#' + Number(r.o.rev)] = { at: Number(r.o.at) || 0, route_json: r.o.route_json }; });
  return m;
}
function apvAdvmAt_(revs, f) { var r = revs[f.id + '#' + f.rev]; return (r && r.at) || f.created_at; }

/**
 * 這張單是在哪個單位／部門送出的：{unit, dept, key}。一張清單只放同一個 key 的單，簽核與可見範圍就不會跨單位。
 * dept 只有總部各部門才有：新規則的單看 route.matrix.dept；舊規則的單看「單位主管」那關的範圍，沒有那關＝查不到送出時的部門，自成一張（不猜，免得給錯部門看）。
 */
function apvAdvmLine_(c, f) {
  var u = c.org.unit[f.unit], dept = '';
  if (u && u.ladder === 'hq') {
    if (f.route.matrix && f.route.matrix.dept !== undefined) dept = apvStr_(f.route.matrix.dept);
    else (f.route.steps || []).forEach(function (s) { if (s.role === 'head' && !dept) dept = apvStr_(s.scope).split('/')[1] || ''; });
  }
  return { unit: f.unit, dept: dept, key: f.unit + '/' + dept };
}

/**
 * 單據 → 清單明細（快照）與它需要的權限人。o＝清單（emp、unit、dept＝送出當時）。
 * 送件人送出後調動過：原單會照他「現在」的單位找人、略過關卡，不能拿來當清單的依據 → 改用送出當時凍結的路線＋送出當時的單位重算。
 */
function apvAdvmSnap_(c, f, revs, prevList, o) {
  var b = apvBodyOf_(f), eff = apvEffOf_(c, f), me = c.byEmp[f.sender];
  var route = eff ? eff.route : f.route;
  if (!me || me.unit !== o.unit || (me.ladder === 'hq' && me.dept !== o.dept)) {
    var r = revs[f.id + '#' + f.rev];
    route = apvAdvance_(apvParseJson_(r ? r.route_json : '', null) || f.route, apvAdvmRCtx_(c, o)).route;
  }
  var need = apvAdvmNeed_(route);
  return { need: need, item: { form_id: f.id, form_rev: f.rev, submitted_at: apvAdvmAt_(revs, f), spend_date: apvStr_(b.spend_date), desc: apvStr_(b.desc), category: apvCatNoteOf_(f.type, b) || apvStr_(b.category),
    amount: Number(f.amount) || 0, status: eff ? eff.status : f.status, need: need.roles.join(','), prev_list: prevList || '', moved: '' } };
}

/** 上次寫到一半留下的東西在哪（一次操作讀一次）：items {'清單#版次': [{row, key}]}、events {'清單#版次': row} */
function apvAdvmLeft_() {
  var left = { items: {}, events: {} };
  apvRows_(APV_SHEET_ADVM_ITEMS, APV_ADVM_ITEM_HEADERS).forEach(function (r) {
    var k = apvStr_(r.o.list_id) + '#' + Number(r.o.list_rev);
    (left.items[k] = left.items[k] || []).push({ row: r.row, key: apvAdvmKey_(r.o) });
  });
  apvRows_(APV_SHEET_EVENTS, APV_EVENT_HEADERS).forEach(function (r) {
    if (apvStr_(r.o.action) === 'submit' || apvStr_(r.o.action) === 'void') left.events[apvStr_(r.o.form_id) + '#' + Number(r.o.rev)] = r.row;
  });
  return left;
}

/** 寫一版的明細（冪等）：同清單、版次、單號、送件版次的列原地覆寫；上次中斷留下、這次不該有的列拿來用或清空。只能在主列寫入之前呼叫 */
function apvAdvmPutItems_(o, rows, left) {
  var old = left.items[o.id + '#' + o.rev] || [], used = {}, at = {};
  rows.forEach(function (r) {
    var k = apvAdvmKey_(r);
    old.forEach(function (x) { if (x.key === k && at[k] === undefined) { at[k] = x.row; used[x.row] = true; } });
  });
  var spare = old.filter(function (x) { return !used[x.row]; }).map(function (x) { return x.row; });
  rows.forEach(function (r) {
    var row = at[apvAdvmKey_(r)] || spare.shift();
    if (row) apvPutRow_(APV_SHEET_ADVM_ITEMS, APV_ADVM_ITEM_HEADERS, row, r);
    else apvAppendObj_(APV_SHEET_ADVM_ITEMS, APV_ADVM_ITEM_HEADERS, r);
  });
  spare.forEach(function (row) { apvPutRow_(APV_SHEET_ADVM_ITEMS, APV_ADVM_ITEM_HEADERS, row, {}); });
}

/**
 * 寫一版：明細 → 事件 → 主列（commit＝寫主列的函式，完成點）。snaps＝有效的單；moved＝已改成新版、只留著看的列。
 * 筆數、合計、簽核人只看 snaps；一筆有效的都沒有 → 清單結束 voided，不用再簽。
 */
function apvAdvmWrite_(c, o, snaps, moved, actor, note, commit) {
  var left = apvAdvmLeft_();
  var rows = snaps.map(function (s) { return s.item; }).concat(moved);
  rows.sort(function (a, b) { return (a.submitted_at - b.submitted_at) || apvCmp_(a.form_id, b.form_id); });
  rows = rows.map(function (r, i) { return Object.assign({ list_id: o.id, list_rev: o.rev, seq: i + 1 }, r); });
  o.count = snaps.length;
  o.total = snaps.reduce(function (t, s) { return t + s.item.amount; }, 0);
  o.sha256 = apvSha256Hex_(JSON.stringify(rows) + '|' + o.total);
  if (snaps.length) {
    var rc = apvAdvmRCtx_(c, o);
    o.route = apvAdvmRoute_(snaps.map(function (s) { return s.need; }), rc.byEmp[o.emp], rc, apvAdvEyes_(c.byEmp[o.emp], c));
  }
  o.status = snaps.length ? 'signing' : 'voided';
  o.step = snaps.length ? 0 : null;
  o.updated_at = c.now;
  apvAdvmPutItems_(o, rows, left);
  var ev = { at: c.now, form_id: o.id, rev: o.rev, actor: actor, action: snaps.length ? 'submit' : 'void', note: note, sha256: o.sha256 };
  var evRow = left.events[o.id + '#' + o.rev];
  if (evRow) apvPutRow_(APV_SHEET_EVENTS, APV_EVENT_HEADERS, evRow, ev);
  else apvAppendObj_(APV_SHEET_EVENTS, APV_EVENT_HEADERS, ev);
  commit();
}

/**
 * 找簽核人的脈絡：送件人不能簽自己的清單；查「送件人是誰」時，一律回他送出當時的單位／部門（o.unit、o.dept），不是現在的。
 * 其他人（區負責人、營運總監、部門總監…）仍是現任者：後來換人，還沒簽的關就找新的人。
 */
function apvAdvmRCtx_(c, o) {
  var u = c.org.unit[o.unit], by = Object.create(c.byEmp);
  by[o.emp] = Object.assign({}, c.byEmp[o.emp] || {}, { emp: o.emp, unit: o.unit, dept: o.dept, brand: u ? u.parent : '', ladder: u ? (u.ladder || 'store') : '', title: '', rank: 0 });
  return { org: c.org, people: c.people, byEmp: by, exclude: [o.emp], advHeads: apvAdvHeadsNow_(c) };
}
/** 簽核中的清單現在走到哪（只算不寫）；不是簽核中回 null */
function apvAdvmEff_(c, o) { return o.status === 'signing' ? apvAdvance_(o.route, apvAdvmRCtx_(c, o)) : null; }

// ============================================================
// 3. 產生（jobs 專用全域函式；絕不進 Code.gs 分派表）
// ============================================================

/**
 * mini 每天呼叫（月底那天產生當月；1～7 號補上個月；其他日子什麼都不做）。可重複呼叫：同一人、同月、同一個送出時單位只有一張。
 * when：不給＝現在；'YYYY-MM-DD'＝當成那天（今天＝此刻，過去的日子＝那天結束）；數字＝毫秒。未來的時間一律拒絕。
 * 回 {ok:true, off:true}（開關沒開）或 {ok:true, months:['2026-12'], created:[清單 id], existed:n} 或 {ok:false, error}。
 */
function apvAdvMonthlyRun_(when) {
  if (!apvAdvMonthlyOn_()) return { ok: true, off: true, months: [], created: [], existed: 0 };
  return apvWithLock_(function () {
    if (!apvReady_()) return apvNotInited_();
    var c = apvEnter_Anon_();
    var ms = c.now;
    if (typeof when === 'number') ms = when;
    else if (when !== undefined && when !== null && when !== '') {
      if (typeof when !== 'string' || !apvDateOk_(when)) return apvFail_('bad_request', '日期格式要是 YYYY-MM-DD');
      ms = when === apvTodayYmd_(c.now) ? c.now : apvAdvmDayEnd_(when);
    }
    if (!isFinite(ms) || ms > c.now) return apvFail_('bad_request', '不能產生未來的清單');
    var res = { ok: true, months: [], created: [], existed: 0 };
    apvAdvmTargets_(ms).forEach(function (t) {
      var r = apvAdvmGenerate_(c, t.month, t.cutoff);
      res.months.push(t.month);
      res.created = res.created.concat(r.created);
      res.existed += r.existed;
    });
    return res;
  });
}

/** 產生某月的清單（呼叫端要已拿到鎖）：cutoff 之前送出、還沒進任何清單、狀態算數的個人代墊，依「送件人＋送出當時的單位／部門」分張 */
function apvAdvmGenerate_(c, month, cutoff) {
  var lists = apvAdvmLists_().filter(function (x) { return x.o.emp !== ''; });
  var seen = apvAdvmListed_(lists, apvAdvmItems_(lists));
  var have = {}, ids = {}, existed = 0;
  lists.forEach(function (x) { ids[x.o.id] = true; if (x.o.month === month) { have[x.o.emp + '|' + x.o.unit + '/' + x.o.dept] = true; existed++; } });
  var revs = apvAdvmRevs_();
  var by = {};
  apvReadForms_().forEach(function (fr) {
    var f = fr.f;
    if (f.type !== 'advance' || APV_ADVM_COUNTED.indexOf(f.status) === -1 || seen.listed[f.id + '#' + f.rev]) return;
    var t = apvAdvmAt_(revs, f);
    if (t > cutoff) return;
    var line = apvAdvmLine_(c, f), k = f.sender + '|' + line.key;
    if (have[k]) return;        // 這個人在這個單位、這個月已有清單：這些單留到下個月的清單
    var g = by[k] = by[k] || { emp: f.sender, unit: line.unit, dept: line.dept, first: t, forms: [] };
    g.first = Math.min(g.first, t);
    g.forms.push(f);
  });
  var out = { created: [], existed: existed };
  var groups = Object.keys(by).map(function (k) { return by[k]; });
  groups.sort(function (a, b) { return apvCmp_(a.emp, b.emp) || (a.first - b.first) || apvCmp_(a.unit + '/' + a.dept, b.unit + '/' + b.dept); });
  groups.forEach(function (g) {
    apvRemitEnsure_(APV_SHEET_ADVM, APV_ADVM_HEADERS);
    apvRemitEnsure_(APV_SHEET_ADVM_ITEMS, APV_ADVM_ITEM_HEADERS);
    var base = 'ADM-' + month.replace('-', '') + '-' + g.emp, id = base;
    for (var n = 2; ids[id]; n++) id = base + '-' + n;      // 調動過、同月第二張起加 -2、-3
    ids[id] = true;
    var o = { id: id, month: month, emp: g.emp, unit: g.unit, dept: g.dept, rev: 1, created_at: c.now };
    var snaps = g.forms.map(function (f) { return apvAdvmSnap_(c, f, revs, seen.last[f.id], o); });
    apvAdvmWrite_(c, o, snaps, [], 'system', '產生 ' + month + ' 個人代墊彙整清單：' + snaps.length + ' 筆', function () {
      apvAppendObj_(APV_SHEET_ADVM, APV_ADVM_HEADERS, Object.assign({}, o, { route_json: JSON.stringify(o.route) }));
    });
    out.created.push(id);
  });
  return out;
}

// ============================================================
// 4. 誰看得到、畫面資料
// ============================================================

/** 看得到：送件人本人、這張清單的簽核人（待簽各關的候選人、簽過或退回過的人）、系統管理者、財務部主管。人資（platform.staff）不因此看得到 */
function apvAdvmCanView_(c, o, eff, events) {
  if (c.isAdmin) return true;
  if (!c.me) return false;
  var me = c.me.emp;
  if (o.emp === me || apvIsFinHead_(c.me)) return true;
  var rc = apvAdvmRCtx_(c, o);
  return (eff ? eff.route : o.route).steps.some(function (s) {
    return s.by === me || s.rej === me || (o.status === 'signing' && s.status === 'pending' && apvCandidates_(s, rc).some(function (p) { return p.emp === me; }));
  }) || events.some(function (e) { return e.form_id === o.id && e.actor === me && (e.action === 'approve' || e.action === 'reject'); });
}

/** 清單 → 畫面資料。eff＝apvAdvmEff_；rejNote＝最後一次退回 {note, by, at} 或 null */
function apvAdvmView_(c, o, eff, rejNote) {
  var status = eff ? (eff.status === 'handling' ? 'done' : eff.status) : o.status;
  var meEmp = c.me ? c.me.emp : '';
  var route = JSON.parse(JSON.stringify(eff ? eff.route : o.route));
  if (status === 'signing') apvAttachCandidates_(route, apvAdvmRCtx_(c, o));
  var un = c.org.unit[o.unit], br = un ? c.org.brand[un.parent] : null;      // 不同品牌的店可能同名（例：兩家「新竹光復」），分張後要靠品牌分
  var v = { id: o.id, month: o.month, status: status, rev: o.rev, step: status === 'signing' ? eff.index : null,
    sender: { emp: o.emp, name: apvName_(c, o.emp), unit_name: apvUnitName_(c, o.unit), brand_name: br ? br.name : '', dept_name: o.dept ? (c.org.dept[o.dept] ? c.org.dept[o.dept].name : o.dept) : '' }, count: o.count, total: o.total,
    steps: route.steps, created_at: o.created_at, updated_at: o.updated_at,
    can: { decide: status === 'signing' && !!meEmp && eff.candidates.some(function (p) { return p.emp === meEmp; }), resend: status === 'rejected' && o.emp === meEmp } };
  if (status === 'rejected' && rejNote) v.reject_note = rejNote;
  return v;
}

function apvAdvmRejNotes_(c, events) {
  var m = {};
  events.forEach(function (e) { if (e.action === 'reject' && e.form_id.indexOf('ADM-') === 0) m[e.form_id] = { note: e.note, by: apvName_(c, e.actor), at: e.at }; });
  return m;
}

/** apvTodo 用：data.monthly＝輪到我簽（act sign）、我的清單被退回要重新送簽（resend）、沒人可簽（exception，只給系統管理者）。開關沒開又沒有待辦＝不加這欄 */
function apvAdvmTodo_(c, data) {
  var out = [], notes = null;
  apvAdvmLists_().forEach(function (x) {
    var o = x.o;
    if (o.status !== 'signing' && o.status !== 'rejected') return;
    if (o.status === 'rejected' && !notes) notes = apvAdvmRejNotes_(c, apvReadEvents_(''));
    var v = apvAdvmView_(c, o, apvAdvmEff_(c, o), notes ? notes[o.id] : null);
    var act = v.can.decide ? 'sign' : v.can.resend ? 'resend' : (v.status === 'exception' && c.isAdmin ? 'exception' : '');
    if (act) { v.act = act; out.push(v); }
  });
  if (out.length || apvAdvMonthlyOn_()) data.monthly = out.sort(function (a, b) { return b.created_at - a.created_at; }).slice(0, APV_LIST_MAX);
}

function apvAdvmEnter_(token) {
  var c = apvEnter_(token);
  if (!c.ok) return c;
  return apvReady_() ? c : apvNotInited_();
}

/** action apvAdvMonthlyList {month?}：我看得到的清單（不含明細），新的在前 */
function handleApvAdvMonthlyList_(token, payload) {
  var c = apvAdvmEnter_(token);
  if (!c.ok) return c;
  var month = apvStr_((payload || {}).month);
  if (month && !apvMonthOk_(month)) return apvFail_('bad_request', 'month 格式要是 YYYY-MM');
  var ls = apvAdvmLists_().filter(function (x) { return !month || x.o.month === month; });
  var ev = ls.length ? apvReadEvents_('') : [];
  var notes = apvAdvmRejNotes_(c, ev);
  var out = [];
  ls.forEach(function (x) {
    var eff = apvAdvmEff_(c, x.o);
    if (apvAdvmCanView_(c, x.o, eff, ev)) out.push(apvAdvmView_(c, x.o, eff, notes[x.o.id]));
  });
  out.sort(function (a, b) { return apvCmp_(b.month, a.month) || apvCmp_(a.id, b.id); });
  return { ok: true, data: { on: apvAdvMonthlyOn_(), lists: out.slice(0, APV_LIST_MAX) } };
}

/** 找清單＋看得到才給（看不到與不存在同樣 not_found，不洩漏編號） */
function apvAdvmOpen_(token, payload) {
  var c = apvAdvmEnter_(token);
  if (!c.ok) return c;
  var id = apvStr_((payload || {}).id);
  var lists = apvAdvmLists_();
  var x = lists.filter(function (l) { return l.o.id === id; })[0];
  if (!x) return apvFail_('not_found', '找不到這張清單');
  var eff = apvAdvmEff_(c, x.o), ev = apvReadEvents_(id);
  if (!apvAdvmCanView_(c, x.o, eff, ev)) return apvFail_('not_found', '找不到這張清單');
  return { ok: true, c: c, x: x, o: x.o, eff: eff, events: ev, lists: lists };
}

/**
 * action apvAdvMonthlyGet {id}：清單＋明細（凍結的內容）＋簽核紀錄。
 * 每一列只給「該列凍結的那一版」的內容：原單已有新版時只標 superseded，now 給 null，新版的版次、金額、狀態、事由、單位一律不帶出（讀者不一定有權看新版）。
 * now＝那一版目前的狀態（現行版＝凍結版才有）；valid＝這次送出目前仍算數；moved_to／prev_list＝新版改列、之前列在哪張清單，讀者看得到那張清單才給編號，否則 ''。
 * total＝凍結的合計；total_valid＝仍算數的合計（各清單的 total_valid 相加不會重複算）。
 */
function handleApvAdvMonthlyGet_(token, payload) {
  var q = apvAdvmOpen_(token, payload);
  if (!q.ok) return q;
  var c = q.c, o = q.o;
  var items = apvAdvmItems_(q.lists);
  var last = apvAdvmListed_(q.lists, items).last;
  var forms = {};
  apvReadForms_().forEach(function (fr) { forms[fr.f.id] = fr.f; });
  var v = apvAdvmView_(c, o, q.eff, apvAdvmRejNotes_(c, q.events)[o.id]);
  var allEv = null, sees = {};
  var other = function (id) {                 // 別張清單的編號：這位讀者看得到那張才給
    if (!id || id === o.id) return '';
    if (!sees.hasOwnProperty(id)) {
      var y = q.lists.filter(function (l) { return l.o.id === id; })[0];
      if (y && !allEv) allEv = apvReadEvents_('');
      sees[id] = !!y && apvAdvmCanView_(c, y.o, apvAdvmEff_(c, y.o), allEv);
    }
    return sees[id] ? id : '';
  };
  v.total_valid = 0;
  var costs = apvCostUnitByRev_(), byUnit = {}, anyCost = false;      // 費用歸屬單位：看「該列凍結的那一版」（docs/approvals/adv-cost-unit.md）
  v.items = (items[o.id] || []).map(function (it) {
    var f = forms[it.form_id];
    var same = !!f && f.rev === it.form_rev, newer = !!f && f.rev > it.form_rev;
    var valid = same && APV_ADVM_COUNTED.indexOf(f.status) !== -1;
    if (valid) v.total_valid += it.amount;
    var cost = costs[apvAdvmKey_(it)] || '', cu = cost || o.unit;
    if (cost) anyCost = true;
    if (valid) { var g = byUnit[cu] = byUnit[cu] || Object.assign(apvCostUnitView_(c, cu), { count: 0, total: 0 }); g.count++; g.total += it.amount; }
    return Object.assign(cost ? { cost_unit: apvCostUnitView_(c, cost) } : {}, { form_id: it.form_id, form_rev: it.form_rev, submitted_at: it.submitted_at, date: it.spend_date, desc: it.desc, category: apvCatNameOf_(it.category),
      amount: it.amount, status: it.status, need: it.need.map(function (r) { return { role: r, label: r === 'adv_dept' ? apvAdvRoleLabel_(r, o.dept, c.org) : apvRoleLabel_(r) }; }), carry: apvMonth_(it.submitted_at) !== o.month,
      prev_list: other(it.prev_list), now: same ? { status: f.status, rev: f.rev, amount: f.amount } : null, valid: valid, superseded: newer, moved_to: newer ? other(last[it.form_id]) : '' });
  });
  // 依歸屬單位小計（仍算數的列；各組 total 相加＝total_valid）。整張都歸自己單位＝不加這欄。清單仍是每人每月一張、簽核人看送件人單位
  if (anyCost) v.by_unit = Object.keys(byUnit).sort(function (a, b) { return (a === o.unit ? 0 : 1) - (b === o.unit ? 0 : 1) || apvCmp_(a, b); }).map(function (k) { return byUnit[k]; });
  v.events = q.events.filter(function (e) { return e.rev <= o.rev; }).map(function (e) { return { at: e.at, rev: e.rev, actor: { emp: e.actor, name: apvName_(c, e.actor) }, action: e.action, note: e.note }; });
  return { ok: true, data: { list: v } };
}

// ============================================================
// 5. 簽核、退回、重新送簽
// ============================================================

/** action apvAdvMonthlyDecide {id, rev, step, decision:'approve'|'reject', note}（退回必填原因） */
function handleApvAdvMonthlyDecide_(token, payload) {
  var q = apvAdvmOpen_(token, payload);
  if (!q.ok) return q;
  var c = q.c, x = q.x, o = q.o, eff = q.eff;
  if (!eff || eff.status !== 'signing' || payload.rev !== o.rev || payload.step !== eff.index) return apvFail_('conflict', '這張清單剛被別人處理過，請重新整理');
  if (payload.decision !== 'approve' && payload.decision !== 'reject') return apvFail_('bad_request', 'decision 要是 approve 或 reject');
  if (!c.me || !eff.candidates.some(function (p) { return p.emp === c.me.emp; })) return apvForbidden_('你不是這一關的簽核人');
  var reject = payload.decision === 'reject';
  var note = reject ? apvText_(payload.note, 1, APV_NOTE_MAX) : apvStr_(payload.note).slice(0, APV_NOTE_MAX);
  if (note === null) return apvFail_('bad_request', '退回要寫原因（1～200 字）');
  var log = function (r) {
    r.skips.forEach(function (s) { apvAdvmEvent_(o, 'system', 'skip', apvSkipNote_(s), c.now); });
    (r.dups || []).forEach(function (d) { apvAdvmEvent_(o, d.by, 'approve', '前面的關已簽過，' + apvStepRoleLabel_(d) + '這一關自動完成', c.now); });
  };
  log(eff);                                    // 走到這一關之前略過／自動完成的關，這時才寫進紀錄
  o.route = eff.route;
  var st = o.route.steps[eff.index];
  if (reject) {
    st.rej = c.me.emp;
    o.status = 'rejected';
    o.step = null;
    apvAdvmEvent_(o, c.me.emp, 'reject', note, c.now);
  } else {
    st.status = 'done'; st.by = c.me.emp; st.at = c.now;
    apvAdvmEvent_(o, c.me.emp, 'approve', note, c.now);
    var next = apvAdvance_(o.route, apvAdvmRCtx_(c, o));
    if (next.status === 'handling') { log(next); o.route = next.route; o.status = 'done'; o.step = null; }
    else o.step = next.index;                  // 後面的關沒人：先不寫死，讀的時候再算（補上人就接得下去）
  }
  o.updated_at = c.now;
  apvAdvmSave_(x);
  return { ok: true, data: { status: o.status, step: o.step } };
}

/**
 * action apvAdvMonthlyResend {id, rev, note}：送件人把退回的清單重新送簽（note 必填＝說明怎麼處理）。
 * 版次＋1、每一關重簽。明細只從「原本這幾筆」來，不加新的單：
 *   原本那一版仍有效 → 重新凍結；已作廢／撤回／退回未再送 → 拿掉；
 *   原單已改成新版 → 新版是同一個月、同一個單位送出而且還沒進別張清單，就換成新版；否則舊版那一列留著看（moved，不計入），新版進它自己送出月份的清單。
 * 沒有任何有效的單 → 清單結束 voided，不用再簽，待辦消失。
 */
function handleApvAdvMonthlyResend_(token, payload) {
  var q = apvAdvmOpen_(token, payload);
  if (!q.ok) return q;
  var c = q.c, x = q.x, o = q.o;
  if (!c.me || o.emp !== c.me.emp) return apvForbidden_('只有送件人可以重新送簽');
  if (o.status !== 'rejected' || payload.rev !== o.rev) return apvFail_('conflict', '這張清單剛被別人處理過，請重新整理');
  var note = apvText_(payload.note, 1, APV_NOTE_MAX);
  if (note === null) return apvFail_('bad_request', '請說明處理情形（1～200 字）');
  var items = apvAdvmItems_(q.lists);
  var mine = items[o.id] || [];
  var others = apvAdvmListed_(q.lists.filter(function (l) { return l.o.id !== o.id; }), items);
  var revs = apvAdvmRevs_(), forms = {}, snaps = [], moved = [];
  apvReadForms_().forEach(function (fr) { forms[fr.f.id] = fr.f; });
  mine.forEach(function (it) {
    var f = forms[it.form_id];
    if (!f) return;
    var counted = APV_ADVM_COUNTED.indexOf(f.status) !== -1;
    var same = f.rev === it.form_rev;
    if (same && !counted) return;
    var take = same || (counted && !it.moved && !others.listed[f.id + '#' + f.rev] && apvMonth_(apvAdvmAt_(revs, f)) === o.month && apvAdvmLine_(c, f).key === o.unit + '/' + o.dept);
    if (take) snaps.push(apvAdvmSnap_(c, f, revs, it.prev_list, o));
    else moved.push({ form_id: it.form_id, form_rev: it.form_rev, submitted_at: it.submitted_at, spend_date: it.spend_date, desc: it.desc, category: it.category,
      amount: it.amount, status: it.status, need: it.need.join(','), prev_list: it.prev_list, moved: '1' });
  });
  o.rev += 1;
  apvAdvmWrite_(c, o, snaps, moved, c.actor, note, function () { apvAdvmSave_(x); });
  return { ok: true, data: { status: o.status, rev: o.rev, count: o.count, total: o.total } };
}
