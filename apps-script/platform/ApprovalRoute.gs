/**
 * 鼎兆元管理系統｜第三期表單簽核 — 路線與金額（純函式）
 * 正本規格：docs/approvals/spec.md（§14 設計審修正優先）＋ api.md ＋ plan.md「共用契約」。
 *
 * 本檔不讀、不寫任何試算表：所有輸入由 Approvals.gs 準備好再傳進來，方便單元測試。
 * 依賴 Staff.gs 的組織判斷（stfReviewNeed_／stfReviewScope_／stfScopeMeets_／STF_COL），只往上一層的既有規則重用，不改它們的行為。
 * ⚠ 本檔與 repo 任何地方都不得出現真實同仁資料（dzy 是 public repo）。
 */

var APV_ROLES = ['head', 'brand_dir', 'ceo', 'gm', 'chair'];   // 權限人代碼，由低到高（往上順序）
var APV_TYPES = ['purchase', 'expense', 'personnel', 'advance', 'unitpay', 'travel'];   // 2026-12-13 travel＝差旅餐費（docs/approvals/travel-spec.md）
// 2026-11-18 Eason（docs/remit/progress.md）：送單改三種＝個人代墊 advance、單位請款 unitpay、人事異動；請購 purchase、費用請款 expense 只留舊單顯示
var APV_PAY_TYPES = ['expense', 'advance', 'unitpay', 'travel'];    // 有金額、有類別、結案推損益的「請款類」
var APV_REMIT_TYPES = ['advance', 'unitpay', 'travel'];           // 核決權限 → 財務部主管 → 匯款清單出帳（個人代墊、差旅餐費走第 6 節核決表時不附加財務部主管）
var APV_HANDLER_DEPT = { purchase: 'purchase', expense: 'fin', personnel: 'hr', advance: 'fin', unitpay: 'fin', travel: 'fin' };   // 承辦部門代碼（org 正本，spec §14.8）
// 單位自己的 brand_dir（沒有品牌辦公室的單位）：中央工廠＝廚藝總監 rdd（docs/org/spec.md 第 15 節）
var APV_UNIT_DIR_TITLE = { ck: 'rdd' };
var APV_ROLE_LABEL = { fin_head: '財務部主管', unit_acct: '單位會計', head: '單位主管', brand_dir: '營運主管（品牌總監／廚藝總監）', ceo: '執行長', gm: '總經理', chair: '董事長', direct: '直屬主管', self_sign: '本人簽名' };
var APV_AMOUNT_MAX = 10000000;
var APV_TABLE_MAX_ROWS = 20;
var APV_STUCK_MS = 72 * 60 * 60 * 1000;

// ============================================================
// 1. 金額（spec §14.6 唯一式子；modules/approvals-shared/amount.js 有逐字相同的一份，測試比對）
// ============================================================

/**
 * 算金額。purchase：每列 subtotal＝Math.round(qty×price)，amount＝Σsubtotal；expense：amount 本身；personnel：沒有金額。
 * 回 {ok:true, amount, subtotals} 或 {ok:false, error:'bad_amount'|'bad_request'}。
 */
function apvCalcAmount_(type, body) {
  var bad = { ok: false, error: 'bad_amount' };
  if (type === 'purchase') {
    var items = body && body.items;
    if (!Array.isArray(items) || items.length < 1 || items.length > 30) return { ok: false, error: 'bad_request' };
    var total = 0;
    var subtotals = [];
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (!it || typeof it !== 'object') return { ok: false, error: 'bad_request' };
      var q = it.qty;
      var p = it.price;
      if (typeof q !== 'number' || typeof p !== 'number' || !isFinite(q) || !isFinite(p)) return bad;
      if (!(q > 0) || q > 9999 || Math.abs(q * 100 - Math.round(q * 100)) > 1e-7) return bad;
      if (!(p > 0) || p > 1000000 || Math.floor(p) !== p) return bad;
      var s = Math.round(q * p);
      subtotals.push(s);
      total += s;
    }
    if (!(total > 0) || total > 10000000) return bad;
    return { ok: true, amount: total, subtotals: subtotals };
  }
  if (type === 'expense' || type === 'advance' || type === 'unitpay') {
    var a = body && body.amount;
    if (typeof a !== 'number' || !isFinite(a) || Math.floor(a) !== a || a < 1 || a > 10000000) return bad;
    return { ok: true, amount: a, subtotals: [] };
  }
  return { ok: true, amount: null, subtotals: [] };
}

// ============================================================
// 2. 核決權限表（T1-1）
// ============================================================

function apvOpenMax_(m) { return m === null || m === undefined || m === ''; }

/** 金額落在哪一列：第一個 max 為空（以上全部）或 amount ≤ max 的列；表需先過 apvValidateTable_ */
function apvPickRow_(rows, amount) {
  if (!Array.isArray(rows) || typeof amount !== 'number' || !isFinite(amount)) return null;
  for (var i = 0; i < rows.length; i++) {
    if (apvOpenMax_(rows[i].max) || amount <= Number(rows[i].max)) return rows[i];
  }
  return null;
}

/** 整張表檢查：至少一列、金額嚴格遞增且為正整數、只有最後一列 max 空、權限人代碼合法 */
function apvValidateTable_(rows) {
  if (!Array.isArray(rows) || rows.length < 1) return { ok: false, error: '至少要有一列' };
  if (rows.length > APV_TABLE_MAX_ROWS) return { ok: false, error: '最多 ' + APV_TABLE_MAX_ROWS + ' 列' };
  var prev = 0;
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    var n = i + 1;
    if (!r || typeof r !== 'object') return { ok: false, error: '第 ' + n + ' 列格式錯誤' };
    if (APV_ROLES.indexOf(r.store_role) === -1) return { ok: false, error: '第 ' + n + ' 列門市權限人代碼不合法' };
    if (APV_ROLES.indexOf(r.hq_role) === -1) return { ok: false, error: '第 ' + n + ' 列總部權限人代碼不合法' };
    var last = i === rows.length - 1;
    if (last) {
      if (!apvOpenMax_(r.max)) return { ok: false, error: '最後一列必須是「以上全部」（金額留空）' };
    } else {
      if (apvOpenMax_(r.max)) return { ok: false, error: '只有最後一列可以留空金額' };
      var m = r.max;
      if (typeof m !== 'number' || !isFinite(m) || Math.floor(m) !== m || m < 1 || m > 1000000000) return { ok: false, error: '第 ' + n + ' 列金額要是正整數' };
      if (m <= prev) return { ok: false, error: '第 ' + n + ' 列金額必須比上一列大' };
      prev = m;
    }
  }
  return { ok: true };
}

// ============================================================
// 3. 人員目錄（Approvals.gs 讀表後交進來；這裡只做形狀轉換與查詢）
// ============================================================

/** staff 列 → 目錄人員。opened＝status active、有 users 帳號且帳號沒停用（「已開通」） */
function apvPerson_(values, org, extraCodes, userActive, extraRaw) {
  var unit = String(values[STF_COL.unit] === undefined || values[STF_COL.unit] === null ? '' : values[STF_COL.unit]).trim();
  var title = String(values[STF_COL.title] === undefined || values[STF_COL.title] === null ? '' : values[STF_COL.title]).trim();
  var dept = String(values[STF_COL.dept] === undefined || values[STF_COL.dept] === null ? '' : values[STF_COL.dept]).trim();
  var u = org.unit[unit];
  var t = org.title[title];
  var status = String(values[STF_COL.status] || '').trim();
  var uid = String(values[STF_COL.user_id] === undefined || values[STF_COL.user_id] === null ? '' : values[STF_COL.user_id]).trim();
  return {
    emp: String(values[STF_COL.emp_no] || '').trim().toUpperCase(),
    name: String(values[STF_COL.name] || '').trim(),
    uid: uid,
    status: status,
    unit: unit,
    dept: dept,
    title: title,
    brand: u ? u.parent : '',
    ladder: u ? (u.ladder || 'store') : '',
    rank: t ? t.rank : 0,
    extra: stfExtraCodes_(extraCodes || []),
    extraRaw: extraRaw !== undefined ? extraRaw : (extraCodes || []).join(','),
    // 兼任總監的部門（2026-11-02）：請購請款第一關 head 比照該部門總監
    extraHeads: stfExtraHeadDepts_(extraRaw !== undefined ? extraRaw : (extraCodes || []).join(','), title, org),
    // 兼任店長的門市（Perms.gs store.sm@<單位>，docs/att-hr-acting/spec.md §2.3）：請購請款第一關 head 比照該店店長
    acting: (typeof permActingUnitsOf_ === 'function' && status === 'active') ? permActingUnitsOf_(String(values[STF_COL.emp_no] || '').trim()) : [],
    opened: status === 'active' && uid !== '' && userActive !== false,
    values: values
  };
}

function apvFindPerson_(ctx, emp) {
  if (!emp) return null;
  var e = String(emp).toUpperCase();
  if (ctx.byEmp) return ctx.byEmp[e] || null;
  for (var i = 0; i < ctx.people.length; i++) if (ctx.people[i].emp === e) return ctx.people[i];
  return null;
}

function apvExcluded_(ctx, emp) { return !!ctx.exclude && ctx.exclude.indexOf(emp) !== -1; }

/** 財務部主管（2026-11-18）：已開通、總部財務部總監，或兼任財務部總監（stfExtraHeadDepts_）。請款類最後一關，不比職級 */
function apvIsFinHead_(p) {
  return !!p && p.opened && p.unit === 'dzy-hq' && ((p.dept === 'fin' && p.title === 'hm') || (p.extraHeads || []).indexOf('fin') !== -1);
}

/** 承辦部門的人：主要部門或兼任部門是該部門、已開通 */
function apvIsHandler_(person, dept) {
  return !!person && person.opened && !!dept && (person.dept === dept || person.extra.indexOf(dept) !== -1);
}

// ============================================================
// 4. 找「誰能簽」（T1-2）
// ============================================================

/**
 * 某一種權限人的成員。of＝組織脈絡人（請購請款＝送件人；人事＝對象同仁）。
 * head：門市＝同單位店長 sm（中央工廠＝廠長 fm；STF_STORE_HEAD_TITLES，區經理 am 不算）；總部＝同單位同主要部門 hm；品牌辦公室＝同辦公室區經理／區督導（rank 2）。
 * brand_dir：同品牌辦公室的總監 odir；中央工廠＝廚藝總監 rdd（APV_UNIT_DIR_TITLE）；總部沒有 → 空。ceo／gm／chair：全集團該職稱。
 * 預設要求「比 of 高」：同一個職稱階梯內，職級要大於 of（同級、較低一律不算）。opts.noRank＝改派用，不比職級。
 */
function apvRoleMembers_(role, of, ctx, opts) {
  var noRank = !!(opts && opts.noRank);
  var out = [];
  for (var i = 0; i < ctx.people.length; i++) {
    var p = ctx.people[i];
    if (!p.opened || apvExcluded_(ctx, p.emp)) continue;
    var hit = false;
    var actingHit = false;
    if (role === 'fin_head') {
      // 財務部主管：看的是財務把關，不是組織上下，所以不比職級（董事長送的單也給財務部主管看）
      if (apvIsFinHead_(p)) out.push(p);
      continue;
    }
    if (role === 'head') {
      if (of) {
        if (of.ladder === 'store') hit = p.unit === of.unit && STF_STORE_HEAD_TITLES.indexOf(p.title) !== -1;
        // 兼任店長：職級比照店長（同店店長以上送的單不給他簽；改派 noRank 也一樣，Codex 審查 4）。有效兼任已由 permActingUnitsOf_ 把關（在職、主要身分有效、試點）
        if (!hit && of.ladder === 'store' && p.acting && p.acting.indexOf(of.unit) !== -1) {
          var smT = ctx.org && ctx.org.title ? ctx.org.title.sm : null;
          actingHit = of.rank < (smT ? smT.rank : 3);
        }
        else if (of.ladder === 'hq') {
          hit = of.dept !== '' && p.unit === of.unit && p.dept === of.dept && p.title === 'hm';
          // 兼任總監（2026-11-02）：職級比照總監（同部門總監以上送的單不給他簽）
          if (!hit && of.dept !== '' && of.unit === 'dzy-hq' && p.extraHeads.indexOf(of.dept) !== -1) {
            var hmT = ctx.org && ctx.org.title ? ctx.org.title.hm : null;
            actingHit = of.rank < (hmT ? hmT.rank : 2);
          }
        }
        else if (of.ladder === 'office') hit = p.unit === of.unit && p.ladder === 'office' && p.rank === 2;
      }
    } else if (role === 'brand_dir') {
      if (of && APV_UNIT_DIR_TITLE.hasOwnProperty(of.unit)) hit = p.unit === of.unit && p.title === APV_UNIT_DIR_TITLE[of.unit];
      else hit = !!of && of.brand !== '' && p.title === 'odir' && p.ladder === 'office' && p.brand === of.brand;
    } else if (role === 'ceo' || role === 'gm' || role === 'chair') {
      hit = p.title === role;
    }
    if (actingHit) { out.push(p); continue; }
    if (!hit) continue;
    if (!noRank && of && p.ladder === of.ladder && p.rank <= of.rank) continue;
    out.push(p);
  }
  return out;
}

/** 直屬主管：對 of 用 stfReviewNeed_ 算出需要的審核者種類，再用 stfScopeMeets_ 比對每個人（只往上一層，不改既有規則） */
function apvDirectMembers_(of, ctx) {
  if (!of || !of.unit) return [];
  var need = stfReviewNeed_(ctx.org, of.unit, of.dept, of.title);
  if (!need) return [];
  // 區域（docs/regions/spec.md 第 5 節 Q2）：店長的直屬主管跟認領同一套限區判斷；ctx 沒帶就讀一次（請求內快取）
  var rctx = ctx.regionCtx !== undefined ? ctx.regionCtx : (typeof regionCtx_ === 'function' ? regionCtx_() : null);
  var out = [];
  for (var i = 0; i < ctx.people.length; i++) {
    var p = ctx.people[i];
    if (!p.opened || p.emp === of.emp || apvExcluded_(ctx, p.emp)) continue;
    if (stfScopeMeets_(stfReviewScope_(p.values, ctx.org, p.extraRaw), need, rctx)) out.push(p);
  }
  return out;
}

/**
 * 某一關現在能簽的人（person 陣列）。有改派（override）→ 只有 override.to；自己（ctx.exclude）永遠不能簽。
 * route：關卡所在的路線；單位請款固定三關（route.unitpay）與 APV_OVCHECK_TYPES 的單（ctx.ovCheck，apvRCtx_ 給）的改派要靠它每次重驗資格，其他單種不看。
 */
function apvCandidates_(step, ctx, route) {
  if (step.override && step.override.to) {
    if (route && (route.unitpay || ctx.ovCheck)) return apvOverrideLive_(route, step, ctx);
    var t = apvFindPerson_(ctx, step.override.to);
    return (t && t.opened && !apvExcluded_(ctx, t.emp)) ? [t] : [];
  }
  if (step.role === 'self_sign') {
    var s = apvFindPerson_(ctx, step.emp);
    return (s && s.opened) ? [s] : [];
  }
  var of = apvFindPerson_(ctx, step.of);
  if (step.gate) return apvUnitpayMembers_(step, of, ctx);   // 單位請款固定三關（第 7 節）的第 1、2 關
  if (step.mx) return apvAdvMembers_(step.role, of, ctx);   // 個人代墊核決表（第 6 節）：只看主要職稱，兼任不算
  if (step.role === 'direct') return apvDirectMembers_(of, ctx);
  return apvRoleMembers_(step.role, of, ctx, null);
}

/** 能簽的人的 DZY 編號陣列（plan.md 契約名） */
function apvResolveStep_(step, ctx) {
  return apvCandidates_(step, ctx).map(function (p) { return p.emp; });
}

/**
 * 改派的人現在還算不算數（單位請款固定三關、APV_OVCHECK_TYPES）：每次都用「改派當下允許選誰」的同一支 apvReassignMembers_ 重驗，不另寫一套。
 * override.ex＝改派當下是 exception（可選的人比較寬，handleApvReassign_ 記的），重驗時照同一個範圍，才不會改派一成立就失效。
 * 不算數 → 各路線的往前走把這一關標 skipped、補一關從原本的規則重新找人（skips 帶 lost），不會因為改派失效就少簽一關。
 */
function apvOverrideLive_(route, step, ctx) {
  return apvReassignMembers_(route, route.steps.indexOf(step), step.override.ex ? 'exception' : 'signing', ctx)
    .filter(function (p) { return p.emp === step.override.to; });
}

function apvScope_(role, of, ctx) {
  if (!of) return '';
  if (role === 'fin_head') return 'dzy-hq/fin';
  if (role === 'head' || role === 'direct') return of.unit + (of.ladder === 'hq' && of.dept ? '/' + of.dept : '');
  if (role === 'brand_dir') {
    var list = (ctx.org && ctx.org.list && ctx.org.list.unit) || [];
    for (var i = 0; i < list.length; i++) if (list[i].ladder === 'office' && list[i].parent === of.brand) return list[i].code;
    return of.brand;
  }
  return role === 'self_sign' ? '' : 'dzy';
}

function apvNewStep_(role, of, ctx) {
  return { role: role, scope: apvScope_(role, of, ctx), status: 'pending', of: of ? of.emp : '' };
}

/**
 * 送件人本人是不是 role 這一級或更高一級的權限人（請購／費用請款自核用）。
 * 用送件人自己的組織脈絡、不比職級、不排除本人；例：店長送店長級→是；品牌總監送店長級→品牌總監那一級命中→是。
 */
function apvSenderCovers_(sender, role, ctx) {
  if (!sender || !sender.opened) return false;
  var i = APV_ROLES.indexOf(role);
  if (i === -1) return false;
  var c0 = { org: ctx.org, people: ctx.people, byEmp: ctx.byEmp, regionCtx: ctx.regionCtx, exclude: [] };
  for (; i < APV_ROLES.length; i++) {
    var ms = apvRoleMembers_(APV_ROLES[i], sender, c0, { noRank: true });
    for (var j = 0; j < ms.length; j++) if (ms[j].emp === sender.emp) return true;
  }
  return false;
}

/** 找不到人時，下一個更高的權限人；direct 找不到 → 從品牌總監往上；董事長之後沒有 */
function apvNextRole_(role) {
  if (role === 'direct') return 'brand_dir';
  if (role === 'fin_head') return 'ceo';   // 財務部沒有在職主管 → 執行長以上
  var i = APV_ROLES.indexOf(role);
  return (i === -1 || i === APV_ROLES.length - 1) ? null : APV_ROLES[i + 1];
}

/** 對象同仁的組織鏈上，sender 是不是「直屬主管或更高」（spec §14.4）。不含對象本人 */
function apvChainAbove_(sender, subject, ctx) {
  if (!sender || !subject || !sender.opened || sender.emp === subject.emp) return false;
  if (subject.ladder === sender.ladder && sender.rank <= subject.rank) return false;
  if (sender.title === 'ceo' || sender.title === 'gm' || sender.title === 'chair') return true;
  if (sender.ladder === 'office' && sender.rank >= 2 && sender.brand !== '' && sender.brand === subject.brand) return true;
  // 同店主管（店長／廠長，及其上的區經理、廚藝總監；職級已在上面比過）
  if (sender.ladder === 'store' && sender.rank >= 3 && sender.unit !== '' && sender.unit === subject.unit) return true;
  if (sender.title === 'hm' && sender.unit === subject.unit && sender.dept !== '' && sender.dept === subject.dept) return true;
  var direct = apvDirectMembers_(subject, { org: ctx.org, people: ctx.people, byEmp: ctx.byEmp, exclude: [] });
  for (var i = 0; i < direct.length; i++) if (direct[i].emp === sender.emp) return true;
  return false;
}

/** 誰能送哪種人事單（spec §14.4）。isHr＝platform.staff／admin。回 true／false */
function apvCanSendPersonnel_(kind, sender, subject, ctx, isHr) {
  if (!sender || !subject) return false;
  if (kind === 'leave' && sender.emp === subject.emp) return true;
  if (isHr) return true;
  return apvChainAbove_(sender, subject, ctx);
}

// ============================================================
// 5. 建路線與往前走（T1-2）
// ============================================================

/**
 * 建路線快照（還沒找人）。input：{type, kind, amount, sender, subject, table:{ver,rows}, ctx, now, signedAtSubmit}
 * 請購／請款：只有一關（該列的權限人）。人事：見 spec §14.4 矩陣。回 {ok:true, route} 或 {ok:false, error}。
 */
function apvBuildRoute_(input) {
  if (input.type === 'advance' && input.advMatrix === true) return apvAdvBuild_(input);   // 2026-12-14 開關 APV_ADV_MATRIX_ON；關＝不進來，與原本逐字相同
  // 2026-12-15 第二版：差旅餐費也走核決表（Approvals.gs 只在 APV_ROUTE_V2_ON 開時給 travelMatrix＋matrixVer 2）；關＝不進來，與原本逐字相同
  if (input.type === 'travel' && input.travelMatrix === true) return apvAdvBuild_(input);
  if (input.type === 'unitpay' && input.unitpayV2 === true) return apvUnitpayBuild_(input);   // 2026-12-23 開關 APV_UNITPAY_V2_ON（第 7 節）；關＝不進來，與原本逐字相同
  var ctx = input.ctx;
  var sender = input.sender;
  var route = { v: 1, thr_ver: 0, row: null, steps: [], handler: APV_HANDLER_DEPT[input.type] || '' };
  if (input.type === 'purchase' || APV_PAY_TYPES.indexOf(input.type) !== -1) {
    var table = input.table;
    if (!table || !table.rows || !table.rows.length) return { ok: false, error: 'not_inited' };
    var row = apvPickRow_(table.rows, input.amount);
    if (!row) return { ok: false, error: 'bad_amount' };
    var role = sender.ladder === 'hq' ? row.hq_role : row.store_role;   // 總部各部門用 hq_role，其餘（門市、央廚、品牌辦公室）用 store_role
    route.thr_ver = table.ver || 0;
    route.row = { seq: row.seq, max: apvOpenMax_(row.max) ? null : Number(row.max), role: role };
    var st = apvNewStep_(role, sender, ctx);
    // 本人在核決權限內（2026-11-02 Eason）：送件人就是這一級（或更高一級）的權限人 → 送出即本人核准，直接交承辦
    if (apvSenderCovers_(sender, role, ctx)) { st.status = 'done'; st.by = sender.emp; st.at = input.now || 0; st.self = true; }
    route.steps.push(st);
    // 個人代墊／單位請款（2026-11-18）：最後一關一律財務部主管；送件人本人就是財務部主管 → 送出即本人核准（Eason 第 10 題 B）
    if (APV_REMIT_TYPES.indexOf(input.type) !== -1) {
      var fh = apvNewStep_('fin_head', sender, ctx);
      if (apvIsFinHead_(sender)) { fh.status = 'done'; fh.by = sender.emp; fh.at = input.now || 0; fh.self = true; }
      route.steps.push(fh);
    }
    return { ok: true, route: route };
  }
  if (input.type !== 'personnel') return { ok: false, error: 'bad_request' };
  var subject = input.subject;
  if (!subject) return { ok: false, error: 'bad_request' };
  if (input.kind === 'leave') {
    if (subject.opened) {
      var ss = { role: 'self_sign', scope: '', status: 'pending', of: subject.emp, emp: subject.emp };
      if (input.signedAtSubmit) { ss.status = 'done'; ss.by = subject.emp; ss.at = input.now || 0; }
      route.steps.push(ss);
    }
  }
  if (input.kind === 'leave' || input.kind === 'transfer') {
    // 直屬主管＝送件人本人（送件人是對象的直屬主管）→ 這關改成送件人的直屬主管
    var of = subject;
    var direct = apvDirectMembers_(subject, { org: ctx.org, people: ctx.people, byEmp: ctx.byEmp, exclude: [] });
    for (var i = 0; i < direct.length; i++) if (direct[i].emp === sender.emp) { of = sender; break; }
    route.steps.push(apvNewStep_('direct', of, ctx));
  } else if (input.kind === 'raise') {
    route.steps.push(apvNewStep_('gm', subject, ctx));   // 調薪一律總經理
  } else {
    return { ok: false, error: 'bad_request' };
  }
  return { ok: true, route: route };
}

/**
 * 往前走：從頭找第一個還沒完成的關，查現在能簽的人。
 * 空缺 → 該關標 skipped，往更高的下一個權限人（插在後面）；董事長之後也沒人 → exception（最後一關停在 skipped）。
 * 改派的人後來不能簽（ctx.ovCheck 的單）→ 補一關，從這一關最原本的權限人重新找起。其他單種照舊往上。
 * 本人簽名關沒人（對象帳號被停用）→ exception，不往上。route 以傳值方式複製，不改傳入物件。
 * 回 {route, status:'signing'|'handling'|'exception', index, candidates:[person], skips:[{role,next}]}
 */
function apvAdvance_(route0, ctx, signed) {   // signed＝剛有人簽完一關（只有單位請款固定三關會看，見 apvUnitpayAdvance_）
  if (route0 && route0.matrix) return apvAdvAdvance_(route0, ctx);   // 看路線快照、不看開關：關掉開關後，已送出的單照樣簽得完
  if (route0 && route0.unitpay) return apvUnitpayAdvance_(route0, ctx, signed === true);   // 同上，看路線快照、不看開關
  var route = JSON.parse(JSON.stringify(route0));
  var steps = route.steps;
  var skips = [];
  var i = 0;
  for (var guard = 0; guard < 40; guard++) {
    while (i < steps.length && (steps[i].status === 'done' || steps[i].status === 'skipped')) i++;
    if (i >= steps.length) return { route: route, status: 'handling', index: -1, candidates: [], skips: skips };
    var step = steps[i];
    var cands = apvCandidates_(step, ctx, route);
    if (cands.length) return { route: route, status: 'signing', index: i, candidates: cands, skips: skips };
    step.status = 'skipped';
    if (step.override && ctx.ovCheck) {
      var first = i;   // 這一關往上補過幾次，前面連著的略過都是同一關的；最前面那個就是原本的權限人
      while (first > 0 && steps[first - 1].status === 'skipped') first--;
      skips.push({ role: step.role, next: steps[first].role, lost: true });
      steps.splice(i + 1, 0, apvNewStep_(steps[first].role, apvFindPerson_(ctx, step.of), ctx));
      continue;
    }
    if (step.role === 'self_sign') return { route: route, status: 'exception', index: i, candidates: [], skips: skips };
    var next = apvNextRole_(step.role);
    skips.push({ role: step.role, next: next });
    if (!next) return { route: route, status: 'exception', index: i, candidates: [], skips: skips };
    var of = apvFindPerson_(ctx, step.of);
    steps.splice(i + 1, 0, apvNewStep_(next, of, ctx));
    i++;
  }
  return { route: route, status: 'exception', index: Math.max(0, steps.length - 1), candidates: [], skips: skips };
}

/** 路線預覽/檢視用：對每一個還沒完成的關附上目前的候選人（不影響走到哪） */
function apvAttachCandidates_(route, ctx) {
  route.steps.forEach(function (st) {
    if (st.status === 'pending') st.candidates = apvCandidates_(st, ctx, route).map(function (p) { return { emp: p.emp, name: p.name }; });
    if (st.gate === 'unit_acct' && st.candidates && !st.candidates.length) st.vacant_skip = true;   // 單位沒有有效會計：輪到時會略過（不往上找），畫面先講明
    if (st.mx && st.candidates && st.candidates.length > 1) st.warn = 'multi';   // 每關預期一位；查到兩位以上＝任一位可簽＋警示
  });
  return route;
}

/**
 * 改派的合格人選（spec §14.3）：該關 role 或更高的權限人（不比職級、排除送件人與對象）；
 * exception 時總經理、董事長一律可（董事長自己送單時由總經理接）。本人簽名關不能改派。
 */
function apvReassignMembers_(route, index, status, ctx) {
  var step = route.steps[index];
  if (!step || step.role === 'self_sign') return [];
  if (step.mx) return apvAdvReassign_(route, step, status, ctx);
  if (step.gate) return apvUnitpayReassign_(route, step, status, ctx);
  var of = apvFindPerson_(ctx, step.of);
  var roles = [];
  if (step.role === 'direct') {
    roles = ['direct'].concat(APV_ROLES.slice(1));
  } else if (step.role === 'fin_head') {
    roles = ['fin_head', 'ceo', 'gm', 'chair'];
  } else {
    roles = APV_ROLES.slice(Math.max(0, APV_ROLES.indexOf(step.role)));
  }
  if (status === 'exception') {
    if (roles.indexOf('gm') === -1) roles.push('gm');
    if (roles.indexOf('chair') === -1) roles.push('chair');
  }
  var seen = {};
  var out = [];
  roles.forEach(function (r) {
    var list = r === 'direct' ? apvDirectMembers_(of, ctx) : apvRoleMembers_(r, of, ctx, { noRank: true });
    list.forEach(function (p) { if (!seen[p.emp]) { seen[p.emp] = 1; out.push(p); } });
  });
  return out;
}

// ============================================================
// 6. 個人代墊核決表（2026-12-14 主管拍板；設計與決定 docs/approvals/adv-matrix.md）
//   只用於 type=advance 且開關 APV_ADV_MATRIX_ON＝'1' 時新送（含退回再送）的單，以及月底彙整清單（ApprovalAdvMonthly.gs）。
//   2026-12-15 新規則（第二版 APV_ADV_MATRIX2，docs/approvals/adv-matrix.md 第 10 節）：開關 APV_ROUTE_V2_ON＝'1' 時，
//   個人代墊與差旅餐費（type=travel）新送與退回再送的單都改走第二版；路線快照 route.matrix.v＝2。開關關＝與改版前逐字相同。
//   依「送件人職稱 × 單筆金額」，由低到高逐關都要簽；簽完直接待出帳，不再自動附加財務部主管。
//   找人一律只看主要單位／主要部門／主要職稱，兼任（extra_depts、store.sm@）不算。共用函式對其他單種的兼任行為不變。
//   辨識方式：route.matrix（整條路線）、step.mx（這一關用本節的規則找人）。
// ============================================================

/**
 * ★ 職稱對應與級距全部集中在這裡，換對應只改這一處。
 * roles：圖上的職稱 → 系統裡是誰（第一版、第二版共用；已送出的單的路線快照只存代碼，所以代碼不能刪也不能改意思）。
 *        by：region_head＝該店所屬區域的負責人（Regions.gs）；office_title＝同品牌辦公室的該職稱；
 *        dept_head＝總部該部門（可由 Script Property APV_ADV_HEADS 指定一位；沒指定＝主要部門是該部門且主要職稱 hm）；
 *        unit_title＝某單位的某職稱（中央工廠的廚藝總監）。
 *        不在 roles 的（ceo／gm／chair／head／brand_dir）沿用 APV_ROLES 的定義，但兼任不算。
 * tables.rows：[單筆金額上限（含）, 這一級要加的簽核人]；落在第 k 列＝第 1～k 列的人都要簽。最後一列 null＝以上全部。
 * senders：由上往下第一個符合的；都不符合＝圖上沒有 → 照現行核決權限表的級距。
 * topVacantUp：這張單金額所需的「最高一級」沒有人時，由表上更高一級補（true）；false＝低的關有人簽過就算。
 */
var APV_ADV_MATRIX = {
  ver: 1,
  topVacantUp: true,
  roles: {
    adv_area: { label: '區經理', by: 'region_head' },
    adv_ops: { label: '營運總監', by: 'office_title', title: 'odir' },
    adv_train: { label: '訓練部總監', by: 'dept_head', dept: 'training', title: 'hm' },
    adv_eng: { label: '工程部總監', by: 'dept_head', dept: 'eng', title: 'hm' },
    adv_fin: { label: '財務部總監', by: 'dept_head', dept: 'fin', title: 'hm' },
    // ↓ 第二版（2026-12-15）才用。adv_dept＝送件人「送出當時的主要部門」的總監（路線上的部門由 apvRCtx_ 固定成 matrix.dept），
    //   顯示名稱＝「<部門名稱>總監」（apvAdvRoleLabel_ 取 org 正本）；這裡的 label 只在不知道部門時用。adv_ck＝中央工廠的廚藝總監。
    adv_dept: { label: '部門總監', by: 'dept_head', title: 'hm' },
    adv_ck: { label: '廚藝總監', by: 'unit_title', unit: 'ck', title: 'rdd' }
  },
  tables: {
    store: { name: '店長', rows: [[2000, 'adv_area'], [5000, 'adv_ops'], [10000, 'ceo'], [null, 'gm']] },
    area: { name: '區經理、督導', rows: [[3000, 'adv_ops'], [8000, 'ceo'], [null, 'gm']] },
    trainer: { name: '訓練專員', rows: [[3000, 'adv_train'], [8000, 'ceo'], [null, 'gm']] },
    engineer: { name: '工程主任', rows: [[3000, 'adv_eng'], [8000, 'ceo'], [null, 'gm']] },
    pm: { name: '專案經理', rows: [[3000, 'adv_fin'], [8000, 'ceo'], [null, 'gm']] },
    director: { name: '總監', rows: [[9000, 'ceo'], [null, 'gm']] }
  },
  senders: [
    { title: 'sm', table: 'store' },
    { title: 'am', table: 'area' },
    { title: 'osv', table: 'area' },
    { title: 'hs', dept: 'training', table: 'trainer' },
    { title: 'hs', dept: 'eng', table: 'engineer' },
    { title: 'hs', table: 'pm' },
    { title: 'hm', table: 'director' },
    { title: 'odir', table: 'director' },
    { title: 'rdd', table: 'director' }
  ]
};

/**
 * 第二版（2026-12-15 主管看圖確認）：個人代墊＋差旅餐費，所有同仁同一套級距——
 *   2,000 以內簽到區經理／督導、5,000 以內簽到總監、10,000 以內簽到執行長、超過簽到總經理；
 *   從送件人的上一級開始由低到高每關都簽；送件人已在那一級或更高＝由上一級簽（至少一關）。下面每張表就是這句話對各身分展開的結果。
 *   總經理↔董事長互簽、執行長由總經理簽，都不分金額。
 * senders 多了 unit（只認這個單位）；同一個 title 先列有 unit 的。表的 key 跟第一版可能同名（store、area、director），靠 route.matrix.v 分。
 * chainTop：最後一關也沒人時接著找誰（apvAdvNext_ 用 route.matrix.chain；沒寫＝補到董事長）。2026-12-15 主管：總經理送單董事長空缺、董事長送單總經理空缺 → 由執行長代簽；執行長也空缺才例外。
 */
var APV_ADV_MATRIX2 = {
  ver: 2,
  tables: {
    store: { name: '門市同仁（計時、正職、店長）', rows: [[2000, 'adv_area'], [5000, 'adv_ops'], [10000, 'ceo'], [null, 'gm']] },
    area: { name: '區經理、督導、品牌辦公室同仁', rows: [[5000, 'adv_ops'], [10000, 'ceo'], [null, 'gm']] },
    dept: { name: '總部部門同仁', rows: [[5000, 'adv_dept'], [10000, 'ceo'], [null, 'gm']] },
    ck: { name: '央廚同仁', rows: [[5000, 'adv_ck'], [10000, 'ceo'], [null, 'gm']] },
    director: { name: '總監', rows: [[10000, 'ceo'], [null, 'gm']] },
    ceo: { name: '執行長', rows: [[null, 'gm']] },
    gm: { name: '總經理', rows: [[null, 'chair']], chainTop: ['ceo'] },     // 互簽的那位空缺 → 執行長代簽
    chair: { name: '董事長', rows: [[null, 'gm']], chainTop: ['ceo'] }
  },
  senders: [
    { unit: 'ck', title: 'rdd', table: 'director' },
    { unit: 'ck', table: 'ck' },                          // 央廚：計時、正職、廠長（及其他央廚職稱）
    { title: 'pt', table: 'store' },
    { title: 'ft', table: 'store' },
    { title: 'sm', table: 'store' },
    { title: 'am', table: 'area' },
    { title: 'sv', table: 'area' },                       // 門市督導（職稱已停用，保底）
    { title: 'osv', table: 'area' },
    { title: 'oam', table: 'area' },                      // 品牌辦公室區經理（職稱已停用，保底）
    { title: 'ofs', table: 'area' },
    { title: 'hs', table: 'dept' },
    { title: 'hm', table: 'director' },
    { title: 'odir', table: 'director' },
    { title: 'rdd', table: 'director' },
    { title: 'bd', table: 'director' },                   // 門市品牌總監（職稱已停用，保底）
    { title: 'ceo', table: 'ceo' },
    { title: 'gm', table: 'gm' },
    { title: 'chair', table: 'chair' }
  ]
};
/** 路線快照的版本 → 那一版的表（v 不是 2 一律第一版） */
function apvAdvSpec_(v) { return Number(v) === 2 ? APV_ADV_MATRIX2 : APV_ADV_MATRIX; }
/** 層級高低（月底彙整把多張單的簽核人排成由低到高用） */
var APV_ADV_LEVEL = { head: 10, adv_area: 20, adv_train: 20, adv_eng: 20, adv_fin: 20, adv_dept: 20, brand_dir: 30, adv_ops: 30, adv_ck: 30, ceo: 40, gm: 50, chair: 60 };
/** 整張只剩送件人本人核准時多留的那一關由誰看（由低到高）；順序見 apvAdvEyes_。個人代墊新規則任何情況都不再給財務部主管（fin_head） */
var APV_ADV_EYES = ['ceo', 'gm', 'chair'];

/**
 * 多留的那一關依序找誰：先找職級比送件人高的（由低到高）；都沒人才找「非本人的最高可用一位」（由高到低）。
 * 廠長等 → 執行長、總經理、董事長；執行長 → 總經理、董事長；總經理 → 董事長、執行長；董事長 → 總經理、執行長。
 * 同職稱另外還有一位時，他排在比送件人高的人之後、比送件人低的人之前。只看主要職稱。
 */
function apvAdvEyes_(sender, ctx) {
  var i = APV_ADV_EYES.indexOf(sender ? sender.title : '');
  if (i === -1) return APV_ADV_EYES.slice();
  var peer = ctx.people.some(function (p) { return p.opened && p.emp !== sender.emp && p.title === APV_ADV_EYES[i]; });
  return APV_ADV_EYES.slice(i + 1).concat(peer ? [APV_ADV_EYES[i]] : [], APV_ADV_EYES.slice(0, i).reverse());
}
/**
 * apvAdvEyes_ 的順序是送出時凍結的，那時沒有同職稱的另一位就不含「送件人自己的職稱」。這裡補回來：{own, chain}。
 * own＝缺的那個職稱（送件人送出當時的職稱；三個都在＝''），放在比它高的之後、比它低的之前。之後才到任的同職稱高層靠這個接手，已送出的舊單也適用。
 */
function apvAdvEyesFull_(chain) {
  var own = APV_ADV_EYES.filter(function (r) { return chain.indexOf(r) === -1; })[0] || '';
  if (!own) return { own: '', chain: chain.slice() };
  var up = function (r) { return APV_ADV_LEVEL[r] > APV_ADV_LEVEL[own]; };
  return { own: own, chain: chain.filter(up).concat([own], chain.filter(function (r) { return !up(r); })) };
}
/** 這條路線是不是「只剩本人核准、多留一位非本人」（matrix.chain 這時是 apvAdvEyes_ 的順序，不是由低到高） */
function apvAdvIsEyes_(route) { return !!(route && route.matrix) && (route.steps || []).some(function (s) { return !!s.self; }); }

/** 關卡的中文名。部門總監（adv_dept）有給部門與 org 時＝「<部門名稱>總監」（例：資訊部總監）；其餘照表上的 label */
function apvAdvRoleLabel_(role, dept, org) {
  if (role === 'adv_dept' && dept && org && org.dept && org.dept[dept]) return org.dept[dept].name + '總監';
  return APV_ADV_MATRIX.roles.hasOwnProperty(role) ? APV_ADV_MATRIX.roles[role].label : (APV_ROLE_LABEL[role] || role);
}

/** 送件人套哪張表：只看主要單位／主要職稱／主要部門。ver＝2 用第二版（APV_ADV_MATRIX2）。圖上沒有的回 ''（第一版：含央廚的 pt／ft／fm） */
function apvAdvTableOf_(sender, ver) {
  if (!sender) return '';
  var v2 = Number(ver) === 2;
  if (!v2 && sender.unit === 'ck' && sender.title !== 'rdd') return '';
  var list = apvAdvSpec_(ver).senders;
  for (var i = 0; i < list.length; i++) {
    var m = list[i];
    if ((m.unit === undefined || m.unit === sender.unit) && (m.title === undefined || m.title === sender.title) && (m.dept === undefined || m.dept === sender.dept)) return m.table;
  }
  return '';
}

/** 單筆金額落在第幾列（0 起）；金額不是數字回 -1 */
function apvAdvRowIndex_(rows, amount) {
  if (typeof amount !== 'number' || !isFinite(amount)) return -1;
  for (var i = 0; i < rows.length; i++) if (rows[i][0] === null || amount <= rows[i][0]) return i;
  return -1;
}

/**
 * APV_ADV_HEADS 可指定的部門代碼：org 正本裡啟用中的總部（dzy-hq）部門（2026-12-15 起，原本只有 training／eng／fin）。
 * 沒給 org（讀不到）＝舊三個鍵，跟改版前一樣。
 */
function apvAdvHeadDepts_(org) {
  if (!org || !org.list || !Array.isArray(org.list.dept)) {
    return Object.keys(APV_ADV_MATRIX.roles).map(function (r) { return APV_ADV_MATRIX.roles[r]; })
      .filter(function (x) { return x.by === 'dept_head' && !!x.dept; }).map(function (x) { return x.dept; });
  }
  return org.list.dept.filter(function (d) { return d.active && d.parent === 'dzy-hq'; }).map(function (d) { return d.code; });
}
/** dept 是不是啟用中的總部部門（部門總監 adv_dept 只在這種部門找人；空白、停用、查無＝這一關沒人，略過往上） */
function apvAdvHqDept_(org, dept) {
  var d = dept && org && org.dept ? org.dept[dept] : null;
  return !!d && d.active && d.parent === 'dzy-hq';
}
/** 部門主管關要找哪個部門：舊三關＝固定的部門；adv_dept＝送件人（of）的部門 */
function apvAdvDeptOf_(spec, of) {
  return spec.dept ? spec.dept : (of && of.dept ? of.dept : '');
}

/**
 * 解析 Script Property APV_ADV_HEADS：「<部門代碼>:<編號>,…」（例 training:DZY001,eng:DZY002,fin:DZY003,it:DZY004）。
 * depts＝可指定的部門代碼（apvAdvHeadDepts_(org)）；沒給＝舊三個鍵。
 * 回 {部門: {emp, error}}；沒指定的部門沒有鍵（＝找主要部門總監）。error 非空＝這一關視為沒人＋警示，不默默換人：
 * 編號格式錯、同部門寫兩次 → 該部門 bad_format；有整段看不懂的內容（不知道指的是哪個部門，含停用或打錯的部門代碼）→ 其餘沒正確指定的部門全部 bad_format。
 */
function apvAdvParseHeads_(raw, depts) {
  var out = {};
  depts = Array.isArray(depts) ? depts : apvAdvHeadDepts_();
  var junk = false;
  String(raw === undefined || raw === null ? '' : raw).split(',').forEach(function (tok) {
    var t = tok.trim();
    if (!t) return;
    var i = t.indexOf(':');
    var d = (i === -1 ? t : t.slice(0, i)).trim().toLowerCase();
    if (depts.indexOf(d) === -1) { junk = true; return; }
    var e = i === -1 ? '' : t.slice(i + 1).trim().toUpperCase();
    if (out[d] || !STF_EMP_RE.test(e)) out[d] = { emp: '', error: 'bad_format' };
    else out[d] = { emp: e, error: '' };
  });
  if (junk) depts.forEach(function (d) { if (!out[d]) out[d] = { emp: '', error: 'bad_format' }; });
  return out;
}

/** 某個部門主管關的指定狀況：null＝沒指定；否則 {emp, person, error}（error：bad_format／not_found／inactive） */
function apvAdvHeadOf_(dept, ctx) {
  var h = ctx.advHeads ? ctx.advHeads[dept] : null;
  if (!h) return null;
  if (h.error) return { emp: h.emp, person: null, error: h.error };
  var p = apvFindPerson_(ctx, h.emp);
  return { emp: h.emp, person: p, error: !p ? 'not_found' : (!p.opened ? 'inactive' : '') };
}

/** 兼任一律拿掉的脈絡（借用 apvRoleMembers_ 的職稱定義，不改它對其他單種的行為） */
function apvAdvPlainCtx_(ctx) {
  return { org: ctx.org, byEmp: ctx.byEmp, regionCtx: ctx.regionCtx, exclude: ctx.exclude, people: ctx.people.map(function (p) {
    return ((p.acting && p.acting.length) || (p.extraHeads && p.extraHeads.length)) ? Object.assign({}, p, { acting: [], extraHeads: [], plainOf: p }) : p;
  }) };
}

/** 這一關現在能簽的人（送件人本人永遠不算）。預期一位；兩位以上＝任一位可簽（警示另外帶） */
function apvAdvMembers_(role, of, ctx) {
  var ok = function (p) { return !!p && p.opened && !apvExcluded_(ctx, p.emp); };
  var spec = APV_ADV_MATRIX.roles.hasOwnProperty(role) ? APV_ADV_MATRIX.roles[role] : null;
  if (!spec) {
    return apvRoleMembers_(role, of, apvAdvPlainCtx_(ctx), { noRank: true }).map(function (p) { return p.plainOf || p; });
  }
  if (spec.by === 'region_head') {
    var rc = ctx.regionCtx !== undefined ? ctx.regionCtx : (typeof regionCtx_ === 'function' ? regionCtx_() : null);
    var idx = rc ? rc.idx : null;
    return ctx.people.filter(function (p) { return !!of && ok(p) && regionIsHead_(idx, of.unit, p.emp); });
  }
  if (spec.by === 'office_title') {
    return ctx.people.filter(function (p) { return !!of && of.brand !== '' && ok(p) && p.title === spec.title && p.ladder === 'office' && p.brand === of.brand; });
  }
  if (spec.by === 'unit_title') return ctx.people.filter(function (p) { return ok(p) && p.unit === spec.unit && p.title === spec.title; });
  var dept = apvAdvDeptOf_(spec, of);
  if (!spec.dept && !apvAdvHqDept_(ctx.org, dept)) return [];   // adv_dept：送件人沒有部門、部門停用或查無 → 沒人（略過往上）；不猜部門
  var h = apvAdvHeadOf_(dept, ctx);
  if (h) return !h.error && ok(h.person) ? [h.person] : [];
  return ctx.people.filter(function (p) { return ok(p) && p.unit === 'dzy-hq' && p.dept === dept && p.title === spec.title; });
}

function apvAdvNewStep_(role, of, ctx) {
  var st = apvNewStep_(role, of, ctx);
  if (role === 'adv_area') st.scope = of ? of.unit : '';
  else if (role === 'adv_ops') st.scope = apvScope_('brand_dir', of, ctx);
  else if (role === 'adv_ck') st.scope = APV_ADV_MATRIX.roles.adv_ck.unit;
  else if (APV_ADV_MATRIX.roles.hasOwnProperty(role)) st.scope = 'dzy-hq/' + apvAdvDeptOf_(APV_ADV_MATRIX.roles[role], of);
  st.mx = 1;
  st.label = apvAdvRoleLabel_(role, of ? of.dept : '', ctx && ctx.org);
  return st;
}

/**
 * 建路線（apvBuildRoute_ 在 advMatrix／travelMatrix 時轉來；個人代墊與差旅餐費同一套）。圖上有的＝逐關；圖上沒有的＝現行級距那一關，只剩本人核准才多留一位非本人（apvAdvEyes_）。
 * input.matrixVer＝2 用第二版（APV_ROUTE_V2_ON）；其餘＝第一版（與改版前相同）。不附加財務部主管；handler 照單種（兩種都是 fin）。
 */
function apvAdvBuild_(input) {   // matrix.dept＝送出當時的部門（apv_forms 只記單位）：逐關找人（apvRCtx_）與月底清單分張都用它，送件人後來調動也不變
  var ctx = input.ctx, sender = input.sender;
  var ver = input.matrixVer === 2 ? 2 : 1;
  var spec = apvAdvSpec_(ver);
  var route = { v: 1, thr_ver: 0, row: null, steps: [], handler: APV_HANDLER_DEPT[input.type] || '' };
  var key = apvAdvTableOf_(sender, ver);
  if (key) {
    var tb = spec.tables[key];
    var rows = tb.rows;
    var k = apvAdvRowIndex_(rows, input.amount);
    if (k === -1) return { ok: false, error: 'bad_amount' };
    route.row = { seq: k + 1, max: rows[k][0], role: rows[k][1] };
    var chain = rows.map(function (r) { return r[1]; });
    // 第一版：表上的人＋董事長（與改版前逐字相同）。第二版：表上的人之後補到董事長為止（總經理、董事長的表不往上補）
    if (ver === 2) chain = chain.concat((tb.chainTop || ['chair']).filter(function (r) { return chain.indexOf(r) === -1; }));
    else chain = chain.concat(['chair']);
    route.matrix = { v: spec.ver, table: key, name: tb.name, dept: sender.dept, chain: chain };
    for (var i = 0; i <= k; i++) route.steps.push(apvAdvNewStep_(rows[i][1], sender, ctx));
    return { ok: true, route: route };
  }
  var table = input.table;
  if (!table || !table.rows || !table.rows.length) return { ok: false, error: 'not_inited' };
  var row = apvPickRow_(table.rows, input.amount);
  if (!row) return { ok: false, error: 'bad_amount' };
  var role = sender.ladder === 'hq' ? row.hq_role : row.store_role;
  route.thr_ver = table.ver || 0;
  route.row = { seq: row.seq, max: apvOpenMax_(row.max) ? null : Number(row.max), role: role };
  route.matrix = { v: spec.ver, table: 'spend', name: '現行核決權限', dept: sender.dept, chain: APV_ROLES.slice(APV_ROLES.indexOf(role)) };
  var st = apvAdvNewStep_(role, sender, ctx);
  route.steps.push(st);
  if (apvSenderCovers_(sender, role, apvAdvPlainCtx_(ctx))) {
    st.status = 'done'; st.by = sender.emp; st.at = input.now || 0; st.self = true;
    route.matrix.chain = apvAdvEyes_(sender, ctx);
    route.steps.push(apvAdvNewStep_(route.matrix.chain[0], sender, ctx));
  }
  return { ok: true, route: route };
}

/**
 * 最後一關也沒人時，下一個找誰（沒有＝null）。一般路線與月底清單：chain 裡排在這一關後面的。
 * 只剩本人核准的單：整串高層裡還沒排過的第一位（ctx.ovCheck：改派失效後重新找起，失效以前排過的重算）。own（送件人自己的職稱）只有現在真的另有一位時才排進來，不會多出一關空的。
 */
function apvAdvNext_(route, step, ctx) {
  var m = route.matrix || {}, chain = m.chain || [], own = m.own || '', rest;
  if (apvAdvIsEyes_(route)) {
    var full = apvAdvEyesFull_(chain), from = 0;
    if (ctx.ovCheck) route.steps.forEach(function (s, k) { if (s.status === 'skipped' && s.override) from = k + 1; });
    own = full.own;
    rest = full.chain.filter(function (r) { return !route.steps.slice(from).some(function (s) { return !s.self && s.role === r; }); });
  } else {
    var i = chain.indexOf(step.role);
    rest = i === -1 ? [] : chain.slice(i + 1);
  }
  return rest.filter(function (r) {
    return r !== own || ctx.people.some(function (p) { return p.opened && p.title === own && !apvExcluded_(ctx, p.emp); });
  })[0] || null;
}

/** 改派失效後，從哪一級重新找起：表上要簽的關＝同一級；沒人往上補出來的關＝這筆金額所需的最高一級；只剩本人核准的單＝名單第一位 */
function apvAdvBackRole_(route, step) {
  var chain = route.matrix.chain || [];
  if (apvAdvIsEyes_(route)) return chain[0];
  return chain.indexOf(step.role) > chain.indexOf(route.row.role) ? route.row.role : step.role;
}

/**
 * 往前走（matrix 路線）。與 apvAdvance_ 回同樣形狀，另可能有 dups:[{index, role, by}]。
 * 1. 輪到的關，候選人裡有「這張單前面已經簽過的人」→ 自動完成（dup）；被改派的關不自動，要本人再按。
 * 1b. 第二版（matrix.v＝2，2026-12-15 主管）：輪到的關，現在能簽的人全都也是後面某一關（還沒簽、沒改派）的人 → 這一關合併到後面那一關
 *     （skipped＋merged＝後面那關的 role），同一人只在較高的那一關簽一次，金額級距仍簽到該級。第一版不做這件事（照舊 1. 的自動完成）。
 * 2. 沒人（含只有送件人本人、指定人失效）→ skipped；後面還有關就往後走。
 * 3. 最後一關也沒人 → 往表上更高一級補一關；補到董事長都沒人 → exception。
 *    topVacantUp=false 時，前面已有別人簽過就不補。
 * 4. 改派的人後來不能簽（ctx.ovCheck）→ 補一關重新找人（apvAdvBackRole_），再照 1～3。
 */
function apvAdvAdvance_(route0, ctx) {
  var route = JSON.parse(JSON.stringify(route0));
  var steps = route.steps;
  var skips = [], dups = [];
  var v2 = !!route.matrix && Number(route.matrix.v) === 2;
  var out = function (status, index, cands) {
    var r = { route: route, status: status, index: index, candidates: cands, skips: skips };
    if (dups.length) r.dups = dups;
    return r;
  };
  var i = 0;
  for (var guard = 0; guard < 40; guard++) {
    while (i < steps.length && (steps[i].status === 'done' || steps[i].status === 'skipped')) i++;
    if (i >= steps.length) return out('handling', -1, []);
    var step = steps[i];
    var cands = apvCandidates_(step, ctx, route);
    var prior = null, lastAt = 0, others = false;
    for (var j = 0; j < i; j++) {
      if (steps[j].status !== 'done' || steps[j].self || !steps[j].by) continue;
      others = true;
      if (Number(steps[j].at) > lastAt) lastAt = Number(steps[j].at);
      if (!prior && cands.some(function (p) { return p.emp === steps[j].by; })) prior = steps[j].by;
    }
    if (prior && !step.override) {
      step.status = 'done'; step.by = prior; step.at = lastAt; step.dup = true;
      dups.push(step.role === 'adv_dept' && step.label ? { index: i, role: step.role, by: prior, label: step.label } : { index: i, role: step.role, by: prior });
      continue;
    }
    if (cands.length && v2 && !step.override) {
      var into = -1;
      for (var k = i + 1; k < steps.length && into === -1; k++) {
        if (steps[k].status !== 'pending' || steps[k].override) continue;
        var later = apvCandidates_(steps[k], ctx);
        if (cands.every(function (p) { return later.some(function (q) { return q.emp === p.emp; }); })) into = k;
      }
      if (into !== -1) {
        step.status = 'skipped'; step.merged = steps[into].role;
        var mk = { role: step.role, next: steps[into].role, merged: true };
        if (step.role === 'adv_dept' && step.label) mk.label = step.label;
        skips.push(mk);
        continue;
      }
    }
    if (cands.length) return out('signing', i, cands);
    step.status = 'skipped';
    var sk = { role: step.role, next: null };
    if (step.override && ctx.ovCheck) {
      sk.next = apvAdvBackRole_(route, step);
      sk.lost = true;
      if (step.role === 'adv_dept' && step.label) sk.label = step.label;
      skips.push(sk);
      steps.splice(i + 1, 0, apvAdvNewStep_(sk.next, apvFindPerson_(ctx, step.of), ctx));
      continue;
    }
    if (!step.override) {
      var spec = APV_ADV_MATRIX.roles.hasOwnProperty(step.role) ? APV_ADV_MATRIX.roles[step.role] : null;
      var hd = spec && spec.by === 'dept_head' ? apvAdvHeadOf_(apvAdvDeptOf_(spec, apvFindPerson_(ctx, step.of)), ctx) : null;
      if (hd && hd.error) { step.warn = 'head_' + hd.error; sk.warn = step.warn; }
      else if (apvAdvMembers_(step.role, apvFindPerson_(ctx, step.of), Object.assign({}, ctx, { exclude: [] })).some(function (p) { return p.emp === step.of; })) { step.self_skip = true; sk.self = true; }
    }
    if (step.role === 'adv_dept' && step.label) sk.label = step.label;   // 事件文字寫「資訊部總監」而不是「部門總監」
    skips.push(sk);
    if (i + 1 < steps.length) { sk.next = steps[i + 1].role; continue; }
    if (others && !APV_ADV_MATRIX.topVacantUp) continue;
    sk.next = apvAdvNext_(route, step, ctx);
    if (!sk.next) return out('exception', i, []);
    steps.push(apvAdvNewStep_(sk.next, apvFindPerson_(ctx, step.of), ctx));
  }
  return out('exception', Math.max(0, steps.length - 1), []);
}

/**
 * 改派的合格人選：這一關、或表上更高一級的人（同樣只看主要；送件人除外）。
 * exception（往上補到底都沒人，停在最高那一關）→ 從「這張單金額所需的最高一級」起算，補到人就能接，不能降級。
 * 只剩本人核准的單：chain 不是由低到高，所以比層級；exception 時整串（都是非本人的高層，含後來才到任的同職稱那位）都可以。
 */
function apvAdvReassign_(route, step, status, ctx) {
  var chain = (route.matrix && route.matrix.chain) || [];
  var i = chain.indexOf(status === 'exception' ? route.row.role : step.role);
  var roles = i === -1 ? [step.role] : chain.slice(i);
  // 第二版：總經理、董事長的表在互簽那位之後接執行長（代簽）。簽核中只能改派給這一關或更高一級；例外時才可以給代簽的執行長
  if (route.matrix && Number(route.matrix.v) === 2 && status !== 'exception') roles = roles.filter(function (r) { return APV_ADV_LEVEL[r] >= APV_ADV_LEVEL[step.role]; });
  if (apvAdvIsEyes_(route)) roles = apvAdvEyesFull_(chain).chain.filter(function (r) { return status === 'exception' || APV_ADV_LEVEL[r] >= APV_ADV_LEVEL[step.role]; });
  var of = apvFindPerson_(ctx, step.of);
  var seen = {}, out = [];
  roles.forEach(function (r) {
    apvAdvMembers_(r, of, ctx).forEach(function (p) { if (!seen[p.emp]) { seen[p.emp] = 1; out.push(p); } });
  });
  return out;
}

/**
 * 核決權限頁的唯讀資料（apvThresholdGet 的 adv）：表、部門主管、警示。ctx：{org, people, byEmp, advHeads}；ver＝2 給第二版（APV_ROUTE_V2_ON 開時）。
 * heads：{dept, dept_name, role, label, emp_no, name, ok, source:'assigned'|'dept_head'|'none', error, people}
 *   第一版＝訓練、工程、財務三位（與改版前逐字相同）；第二版＝每個啟用中的總部部門一列（role:'adv_dept'、label:'<部門>總監'）。
 * warnings：{code:'multi'|'vacant'|'head_bad_format'|'head_not_found'|'head_inactive', role, label, scope, names}
 *   第二版的部門總監 multi／vacant 只在該部門有已開通的部門同仁（hs）時才提醒；第二版另查廚藝總監。指定人有問題一律提醒。
 */
function apvAdvInfo_(ctx0, ver) {
  var v2 = Number(ver) === 2;
  var ctx = Object.assign({}, ctx0, { exclude: [] });
  var warnings = [], heads = [];
  var view = function (p) { return { emp: p.emp, name: p.name }; };
  var check = function (role, scope, ms, label) {
    if (ms.length === 1) return;
    warnings.push({ code: ms.length ? 'multi' : 'vacant', role: role, label: label || apvAdvRoleLabel_(role), scope: scope, names: ms.map(function (p) { return p.name; }) });
  };
  Object.keys(APV_ADV_MATRIX.roles).forEach(function (role) {
    var s = APV_ADV_MATRIX.roles[role];
    if (s.by === 'dept_head' && s.dept && !v2) {
      var h = apvAdvHeadOf_(s.dept, ctx);
      var ms = apvAdvMembers_(role, null, ctx);
      var one = h ? h.person : (ms.length === 1 ? ms[0] : null);
      heads.push({ dept: s.dept, dept_name: ctx.org.dept[s.dept] ? ctx.org.dept[s.dept].name : s.dept, role: role, label: s.label,
        emp_no: h ? h.emp : (one ? one.emp : ''), name: one ? one.name : '', ok: ms.length > 0, source: h ? 'assigned' : (ms.length ? 'dept_head' : 'none'),
        error: h ? h.error : '', people: ms.map(view) });
      if (h && h.error) warnings.push({ code: 'head_' + h.error, role: role, label: s.label, scope: s.dept, names: one ? [one.name] : [] });
      else check(role, s.dept, ms);
    } else if (s.by === 'office_title') {
      ctx.org.list.unit.forEach(function (u) { if (u.active && u.ladder === 'office') check(role, u.name, apvAdvMembers_(role, { brand: u.parent }, ctx)); });
    } else if (s.by === 'unit_title' && v2) {
      check(role, ctx.org.unit[s.unit] ? ctx.org.unit[s.unit].name : s.unit, apvAdvMembers_(role, null, ctx));
    }
  });
  if (v2) {
    apvAdvHeadDepts_(ctx.org).forEach(function (dept) {
      var label = apvAdvRoleLabel_('adv_dept', dept, ctx.org);
      var dname = ctx.org.dept[dept] ? ctx.org.dept[dept].name : dept;
      var h = apvAdvHeadOf_(dept, ctx);
      var ms = apvAdvMembers_('adv_dept', { dept: dept }, ctx);
      var one = h ? h.person : (ms.length === 1 ? ms[0] : null);
      heads.push({ dept: dept, dept_name: dname, role: 'adv_dept', label: label,
        emp_no: h ? h.emp : (one ? one.emp : ''), name: one ? one.name : '', ok: ms.length > 0, source: h ? 'assigned' : (ms.length ? 'dept_head' : 'none'),
        error: h ? h.error : '', people: ms.map(view) });
      var staffed = ctx.people.some(function (p) { return p.opened && p.unit === 'dzy-hq' && p.dept === dept && p.title === 'hs'; });
      if (h && h.error) warnings.push({ code: 'head_' + h.error, role: 'adv_dept', label: label, scope: dept, names: one ? [one.name] : [] });
      else if (staffed) check('adv_dept', dname, ms, label);
    });
  }
  (v2 ? ['ceo', 'gm', 'chair'] : ['ceo', 'gm']).forEach(function (role) { check(role, '', apvAdvMembers_(role, null, ctx)); });
  var spec = apvAdvSpec_(v2 ? 2 : 1);
  var tables = Object.keys(spec.tables).map(function (k) {
    var t = spec.tables[k];
    return { key: k, name: t.name, rows: t.rows.map(function (r, i) {
      return { max: r[0], signers: t.rows.slice(0, i + 1).map(function (x) { return { role: x[1], label: apvAdvRoleLabel_(x[1]) }; }) };
    }) };
  });
  return { tables: tables, heads: heads, warnings: warnings };
}

// ============================================================
// 7. 單位請款固定三關（2026-12-23 主管定案；規則與退回條件 docs/approvals/spec.md 第 18 節）
//   只用於 type=unitpay 且開關 APV_UNITPAY_V2_ON＝'1' 時新送（含退回再送）的單。不分金額，依序：
//   單位主管（step.gate='unit_head'）→ 單位會計（step.gate='unit_acct'）→ 財務部主管（fin_head，完全沿用第 4、5 節的現行做法，沒有 gate）。
//   辨識方式：route.unitpay（整條路線）、step.gate（這一關用本節的規則找人）。已送出的單看快照、不看開關。
//   第 1 關只看主要單位／主要職稱（借用第 6 節 adv_ops、adv_ck、ceo、gm、chair 的找人規則），店長、區督導、部門總監與任何兼任都不算。
//   第 2 關的人由 ctx.unitAccts(單位) 即時查（Approvals.gs apvRCtx_ 給；＝匯款清單「單位會計」目前有效的人）。
//   費用算在別的單位（2027-01-02；docs/approvals/unitpay-cost-unit.md）：只有第 2 關改看歸屬單位，第 1、3 關不變。
//   歸屬單位凍結在 route.unitpay.cost_unit 與第 2 關的 scope；沒選別的單位＝沒有這個鍵，路線與改版前逐字相同。
// ============================================================

/** 第 2 關看哪個單位的會計：有歸屬單位看歸屬單位，沒有看送件人單位（up＝route.unitpay） */
function apvUnitpayAcctUnit_(up) { return up.cost_unit || up.unit; }

/** 第 1 關從誰開始找：總部→執行長；央廚→廚藝總監；門市、品牌辦公室→同品牌營運總監。本人就是總監這一級→執行長；執行長→總經理；總經理、董事長→執行長 */
function apvUnitpayHeadRole_(sender) {
  if (sender.title === 'ceo') return 'gm';
  if (sender.title === 'gm' || sender.title === 'chair') return 'ceo';
  if (sender.ladder === 'hq' || ['odir', 'rdd', 'bd'].indexOf(sender.title) !== -1) return 'ceo';   // bd＝門市品牌總監（職稱已停用，保底，同第二版核決表）
  return sender.unit === APV_ADV_MATRIX.roles.adv_ck.unit ? 'adv_ck' : 'adv_ops';
}

/** 第 1、2 關的新關卡。gate 1 的 role 會隨往上找而換，gate 不變 */
function apvUnitpayStep_(gate, role, unit, of, ctx) {
  var st = apvNewStep_(role, of, ctx);
  if (gate === 'unit_acct') st.scope = unit;
  else if (role === 'adv_ops') st.scope = apvScope_('brand_dir', of, ctx);
  else if (role === 'adv_ck') st.scope = APV_ADV_MATRIX.roles.adv_ck.unit;
  st.gate = gate;
  st.label = APV_ROLE_LABEL[role] || apvAdvRoleLabel_(role);
  return st;
}

/** 第 1、2 關現在能簽的人（送件人永遠不算） */
function apvUnitpayMembers_(step, of, ctx) {
  if (step.gate === 'unit_head') return apvAdvMembers_(step.role, of, ctx);
  return ctx.unitAccts(step.scope).map(function (e) { return apvFindPerson_(ctx, e); })
    .filter(function (p) { return !!p && p.opened && !apvExcluded_(ctx, p.emp); });
}

function apvUnitpayBuild_(input) {
  var ctx = input.ctx, sender = input.sender, now = input.now || 0;
  var self = function (st) { st.status = 'done'; st.by = sender.emp; st.at = now; st.self = true; return st; };
  var first = apvUnitpayHeadRole_(sender);
  var top = ['ceo', 'gm', 'chair'];
  // chain：第 1 關由誰開始、空缺依序往上找誰（送出當時凍結）；unit：送出當時的單位（第 1 關找總監用它；第 2 關找會計也用它，除非有 cost_unit），送件人後來調動不變
  var route = { v: 1, thr_ver: 0, row: null, steps: [], handler: APV_HANDLER_DEPT.unitpay,
    unitpay: { v: 2, unit: sender.unit, chain: top.indexOf(first) === -1 ? [first].concat(top) : top.slice(top.indexOf(first)) } };
  if (input.costUnit && input.costUnit !== sender.unit) route.unitpay.cost_unit = input.costUnit;   // 費用歸屬單位（呼叫端已驗過範圍）
  var acctUnit = apvUnitpayAcctUnit_(route.unitpay);
  route.steps.push(apvUnitpayStep_('unit_head', first, sender.unit, sender, ctx));
  var acct = apvUnitpayStep_('unit_acct', 'unit_acct', acctUnit, sender, ctx);
  route.steps.push(ctx.unitAccts(acctUnit).indexOf(sender.emp) !== -1 ? self(acct) : acct);   // 送件人就是這一關那個單位的會計 → 送出即通過；只是自己單位的會計、費用算別的單位 → 不算
  var fh = apvNewStep_('fin_head', sender, ctx);
  route.steps.push(apvIsFinHead_(sender) ? self(fh) : fh);   // 財務部主管本人送單＝視同核准（同第 5 節）
  return { ok: true, route: route };
}

/**
 * 往前走（固定三關）。與 apvAdvance_ 回同樣形狀，另可能有 dups:[{index, role, by}]（同 apvAdvAdvance_，事件由 apvPersistEff_ 寫）。
 * 1. 相鄰兩關同一人 → 簽一次一併完成（dup）：前一關「實際簽的那個人」在這一關現在能簽的名單裡才算，所以單位會計有兩位時，只有剛簽的那位自己算數。
 *    中間被略過（skipped）的關不算隔開；送件人自動通過（self）的關算隔開。被改派的關不自動完成。
 *    只在「剛走到這一關」時判斷（signed＝剛簽完一關，或這次有關被略過）：已經停在這一關等人簽時，後來改會計名單不會讓它自動通過。
 *    改派失效補出來的那一關也一樣不自動完成（2026-12-25）：被改派的關本來就是停著在等人簽，換人找不能少按一次。
 * 2. 第 1 關沒人 → 依 route.unitpay.chain 往上；都沒人＝exception。第 2 關沒人 → 略過，不往上、不 exception。第 3 關沒人 → 現行做法（執行長以上）。
 * 3. 改派的人後來不能簽（離職、停用，或不再是這一關的合格人選，見 apvOverrideLive_）→ 三關都一樣：回到這一關原本的規則重新找人，
 *    不因為改派失效就少簽一關。沒有改派的第 3 關沒人時，照現行做法往上。
 */
function apvUnitpayAdvance_(route0, ctx, signed) {
  var route = JSON.parse(JSON.stringify(route0));
  var steps = route.steps, up = route.unitpay;
  var skips = [], dups = [];
  var fresh = signed;
  var lapsedAt = -1;   // 這次改派失效補出來的那一關（不自動完成；只在本次計算，不寫進單子）
  var out = function (status, index, cands) {
    var r = { route: route, status: status, index: index, candidates: cands, skips: skips };
    if (dups.length) r.dups = dups;
    return r;
  };
  var i = 0;
  for (var guard = 0; guard < 40; guard++) {
    while (i < steps.length && (steps[i].status === 'done' || steps[i].status === 'skipped')) i++;
    if (i >= steps.length) return out('handling', -1, []);
    var step = steps[i];
    var cands = apvCandidates_(step, ctx, route);
    if (cands.length) {
      var j = i - 1;
      while (j >= 0 && steps[j].status === 'skipped') j--;
      var prev = fresh && !step.override && i !== lapsedAt && j >= 0 && !steps[j].self ? steps[j] : null;
      if (!prev || !cands.some(function (p) { return p.emp === prev.by; })) return out('signing', i, cands);
      step.status = 'done'; step.by = prev.by; step.at = prev.at; step.dup = true;
      dups.push({ index: i, role: step.role, by: prev.by });
      continue;
    }
    step.status = 'skipped';
    fresh = true;
    var of = apvFindPerson_(ctx, step.of);
    if (step.override) {
      var back = step.gate === 'unit_head' ? up.chain[0] : step.gate ? step.role : 'fin_head';
      skips.push({ role: step.role, next: back, lost: true });
      steps.splice(i + 1, 0, step.gate ? apvUnitpayStep_(step.gate, back, step.gate === 'unit_acct' ? apvUnitpayAcctUnit_(up) : up.unit, of, ctx) : apvNewStep_(back, of, ctx));
      lapsedAt = i + 1;
      continue;
    }
    var sk = { role: step.role, next: null };
    if (step.gate && apvUnitpayMembers_(step, of, Object.assign({}, ctx, { exclude: [] })).some(function (p) { return p.emp === step.of; })) { step.self_skip = true; sk.self = true; }
    if (step.gate === 'unit_acct' && up.cost_unit) sk.cost = true;   // 事件文字用：講明是歸屬單位沒有會計
    skips.push(sk);
    if (step.gate === 'unit_acct') continue;
    sk.next = step.gate ? (up.chain[up.chain.indexOf(step.role) + 1] || null) : apvNextRole_(step.role);
    if (!sk.next) return out('exception', i, []);
    steps.splice(i + 1, 0, step.gate ? apvUnitpayStep_(step.gate, sk.next, up.unit, of, ctx) : apvNewStep_(sk.next, of, ctx));
  }
  return out('exception', Math.max(0, steps.length - 1), []);
}

/** 改派的合格人選。第 1 關＝這一關或更高一級（exception＝整串）；第 2 關＝這一關 scope 那個單位（有歸屬單位＝歸屬單位）目前有效的會計＋財務部主管。送件人除外；第 3 關不進來（現行做法） */
function apvUnitpayReassign_(route, step, status, ctx) {
  var of = apvFindPerson_(ctx, step.of);
  var list = [];
  if (step.gate === 'unit_acct') list = apvUnitpayMembers_(step, of, ctx).concat(apvRoleMembers_('fin_head', of, ctx, null));
  else {
    var chain = route.unitpay.chain;
    (status === 'exception' ? chain : chain.slice(chain.indexOf(step.role))).forEach(function (r) { list = list.concat(apvAdvMembers_(r, of, ctx)); });
  }
  var seen = {};
  return list.filter(function (p) { if (seen[p.emp]) return false; seen[p.emp] = 1; return true; });
}
