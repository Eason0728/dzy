/**
 * EngEquip.gs — 工程部門第四批：設備與保養（規格 docs/eng/spec-batch2.md 2.2 eng_equip、3.5、4.5、4.6、5.5、9.3）。
 *
 * 每家店登記設備（冷氣、冰箱、排煙、消防、濾水…），記每次保養，系統算「下次保養日」，快到期／逾期時在首頁提醒；
 * 報修單可以連到同一家店的設備（engEquipCheck_），設備頁看得到它的報修紀錄。
 * 6 支 action：engEquipList／engEquipGet（讀）、engEquipSave／engEquipRetire／engMaintAdd／engMaintVoid（寫，engWithLock_ 自己上鎖）。
 * 全部第一步過 engExtEnter_(token,'equip')：營、財、沒權限＝forbidden；功能還沒開放的非管理者＝not_open；所有檢查都在第一個寫入之前。
 * 另提供：engNextDue_（下次保養日；純函式）、engEquipDueInfo_／engEquipAlertItems_（到期判斷與提醒；純函式）、
 * engEquipAlerts_（首頁提醒掛鉤，EngExt.gs engExtAlerts 呼叫）、engEquipCheck_（報修單連設備用，EngRepair.gs 呼叫；底線函式，不進 Code.gs 白名單）。
 *
 * 約定（規格沒寫死、這裡定下來的地方）：
 * - 保養事件存 eng_events（type=maint，parent_id＝設備編號，text＝保養內容，vendor_id＝哪家保養，next_before／next_after＝這次保養前後的下次保養日）。
 * - 寫入成功回 engEquipGet 的整包（equip、maints、repairs、repairN365）＋ id、ver；engMaintAdd／engMaintVoid 的 id、ver 是那一筆保養紀錄的，另帶 maint。
 * - 保養紀錄的日期不可是未來；補登較早的保養（早於最近一次）只記歷史，不動 next_due、last_maint_on，也不能指定下次保養日；
 *   只有「最新一筆」保養能作廢，作廢後 last_maint_on＝剩下最新一筆有效保養的日期（沒有就空）；next_due 的算法見 engMaintVoidPlan_（有其他保養且有週期＝剩下最新一筆＋週期，那一筆若當初人工指定過下次日就沿用指定的；已沒有任何有效保養＝退回最早一筆保養（含已作廢）的 next_before；沒週期＝退回該筆的 next_before；有週期的設備不會變成沒有下次保養日）。
 * - 設備已正式使用時，不能挑試用期的測試廠商（設備的負責廠商、保養紀錄的廠商都一樣，vendor_off）；engEquipGet 的最新一筆保養另帶 voidNextDue／voidLastOn（作廢後的樣子，畫面二次確認用）。
 * - 停用（報廢）、作廢的設備：不進提醒、不能再加保養、不能被新的報修連結；舊保養紀錄與舊報修單照樣讀得到。
 * ⚠ dzy 是公開 repo：註解與測試一律假資料。
 */

var ENG_EQUIP_NAME_MAX = 40;
var ENG_EQUIP_BRAND_MAX = 60;
var ENG_EQUIP_NOTE_MAX = 500;
var ENG_EQUIP_PHOTOS_MAX = 12;
var ENG_EQUIP_CYCLE_MAX = 60;
var ENG_EQUIP_REPAIRS_LIMIT = 100;
var ENG_EQUIP_GONE_VENDOR = '（找不到這家廠商）';
var ENG_EQUIP_MSG_NOT_FOUND = '找不到這台設備，或它已被清除';
var ENG_EQUIP_STATE_NAMES = { active: '使用中', retired: '已報廢', 'void': '已作廢' };
var ENG_EQUIP_REPAIR_NAMES = { wait: '待處理', sent: '已派廠商', doing: '廠商處理中', check: '完工待確認', closed: '結案', 'void': '作廢' };

// ============================================================
// 純函式：下次保養日（4.5）、到期判斷與提醒（4.6）
// ============================================================

/** 保養週期檢查：空（undefined／null／''／空白字串）＝不定期 → {ok:true, months:null}；整數 1～60 → {ok:true, months:n}；其他（0、負數、小數、字串數字、超過 60）→ bad_request（field cycle_months） */
function engEquipCycle_(v) {
  if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) return { ok: true, months: null };
  if (typeof v !== 'number' || !isFinite(v) || v % 1 !== 0 || v < 1 || v > ENG_EQUIP_CYCLE_MAX) {
    return engFail_('bad_request', '保養週期要是 1～' + ENG_EQUIP_CYCLE_MAX + ' 個月的整數（不定期就留空）', { field: 'cycle_months' });
  }
  return { ok: true, months: v };
}

/**
 * 登錄一次保養後的下次保養日（M4：以實際保養日為基準）。純函式，日期一律台北日期字串（YYYY-MM-DD），不碰時區。
 * - override（選填）有給：要是合法日期且晚於 on，就用它（優先）；否則 bad_date（field next_due）。
 * - 沒給 override：cycleMonths 有值 → engAddMonths_(on, 週期)（月底、閏年照日曆：1/31 加 1 個月＝2/28；2/29 加 12 個月＝隔年 2/28）；週期空 → date 為空字串（呼叫端保留原本的 next_due）。
 * - 週期不是 1～60 的整數（0、負數、小數、字串、過大）→ bad_request（field cycle_months）；on 不是合法日期 → bad_date（field on）。
 * 回 {ok:true, date, source:'override'|'cycle'|'none'} 或 {ok:false, error, message, field}（跟 engFail_ 同形）。
 */
function engNextDue_(on, cycleMonths, override) {
  if (!engDateOk_(on)) return engFail_('bad_date', '保養日期格式錯誤', { field: 'on' });
  var cy = engEquipCycle_(cycleMonths);
  if (!cy.ok) return cy;
  var hasOv = !(override === undefined || override === null || (typeof override === 'string' && override.trim() === ''));
  if (hasOv) {
    if (!engDateOk_(override) || override <= on) return engFail_('bad_date', '下次保養日要晚於這次保養日', { field: 'next_due' });
    return { ok: true, date: override, source: 'override' };
  }
  if (cy.months === null) return { ok: true, date: '', source: 'none' };
  var d = engAddMonths_(on, cy.months);
  if (!d || !engDateOk_(d)) return engFail_('bad_date', '算出來的下次保養日超出範圍，請自己指定', { field: 'next_due' });
  return { ok: true, date: d, source: 'cycle' };
}

/**
 * 登錄一次保養後，設備的 next_due、last_maint_on 要變成什麼（純函式）。cur＝{next_due, last_maint_on}（這台設備現在的樣子）；on＝這次保養日。
 * - 補登較早的保養（on 早於 last_maint_on）：只記歷史，next_due、last_maint_on 都不動（N8）；這時不能指定下次保養日（bad_request，field next_due）。
 * - 其餘：照 engNextDue_（override 優先；有週期＝on＋週期；沒週期＝next_due 不變）；last_maint_on＝on。
 * 回 {ok:true, backdated, nextDue, lastMaintOn} 或 engNextDue_ 的錯誤。
 */
function engMaintPlan_(cur, cycleMonths, on, override) {
  var last = cur && cur.last_maint_on ? cur.last_maint_on : '', keep = cur && cur.next_due ? cur.next_due : '';
  var hasOv = !(override === undefined || override === null || (typeof override === 'string' && override.trim() === ''));
  if (last !== '' && engDateOk_(on) && on < last) {
    if (hasOv) return engFail_('bad_request', '補登較早的保養只記歷史，不能指定下次保養日', { field: 'next_due' });
    return { ok: true, backdated: true, nextDue: keep, lastMaintOn: last };
  }
  var nd = engNextDue_(on, cycleMonths, override);
  if (!nd.ok) return nd;
  return { ok: true, backdated: false, nextDue: nd.date !== '' ? nd.date : keep, lastMaintOn: on };
}

/**
 * 作廢「最新一筆」保養後，設備的 next_due、last_maint_on 要變成什麼（純函式）。cur＝現在的設備；ev＝被作廢那筆（next_before、next_after）；
 * prev＝前一筆（剩下最新一筆）有效保養：可以是日期字串（只知道日期＝當成「自動算的」），或整筆 {on, next_before, next_after}（沒有＝空）；
 * first＝這台設備最早建立的那筆保養紀錄（含已作廢；要有 next_before；不給＝當成被作廢的這一筆，舊呼叫方式）。
 * last_maint_on 改成「剩下最新一筆有效保養」的日期（沒有＝空）；next_due：
 *  ① 還有其他有效保養、設備有週期 → 剩下最新一筆的保養日＋週期（engNextDue_，月底照日曆）；
 *     但那一筆若當初是人工指定下次保養日（它的 next_after 不等於 next_before，也不等於「它的保養日＋現在的週期」）→ 用它的 next_after；
 *  ② 已經沒有任何有效保養 → 退回「這台設備最早建立的那筆保養紀錄（含已作廢）」的 next_before＝登任何保養之前的原始值；
 *  ③ 算出來是空字串、但設備有週期 → 保留作廢前的下次保養日（有週期的設備不可以沒有下次保養日）；
 *  ④ 還有其他保養但設備沒有週期 → 退回被作廢那筆的 next_before（沒改過 next_due 就不動；可為空）。
 * 判斷「人工指定」只看紀錄裡存的 next_before／next_after 與現在的週期（紀錄沒存當時的週期；登記後又改過週期的，視同指定，沿用當時存的日期）。
 */
function engMaintVoidPlan_(cur, ev, prev, first) {
  var keep = cur.next_due || '';
  var cyc = typeof cur.cycle_months === 'number' && isFinite(cur.cycle_months) && cur.cycle_months >= 1 ? cur.cycle_months : null;
  var pv = prev && typeof prev === 'object' ? prev : (prev ? { on: prev } : null);
  var prevOn = pv && pv.on ? pv.on : '';
  var nextDue = ev.next_before !== ev.next_after ? ev.next_before : keep;       // ④
  if (!prevOn && first && typeof first.next_before === 'string') nextDue = first.next_before;   // ②
  if (cyc !== null && prevOn) {                                                    // ①
    var nd = engNextDue_(prevOn, cyc, '');
    var picked = typeof pv.next_after === 'string' && pv.next_after !== '' && pv.next_after !== pv.next_before && pv.next_after !== (nd.ok ? nd.date : '');
    if (picked) nextDue = pv.next_after;
    else if (nd.ok && nd.date) nextDue = nd.date;
  }
  if (nextDue === '' && cyc !== null) nextDue = keep;                              // ③
  return { nextDue: nextDue, lastMaintOn: prevOn };
}

/**
 * 一台設備今天的到期狀態（只看 state active、有週期、next_due 是日期的）。remindDays＝到期前幾天提醒（equip_remind_days）。
 * left＝next_due − 今天（天；負數＝逾期），level：overdue（left<0）、today（0）、soon（1～remindDays）、ok（更遠）、none（不看：停用、沒週期、沒日期）。
 */
function engEquipDueInfo_(state, cycleMonths, nextDue, today, remindDays) {
  var none = { left: null, level: 'none' };
  if (state !== 'active') return none;
  if (typeof cycleMonths !== 'number' || !isFinite(cycleMonths) || cycleMonths < 1) return none;
  var left = engDays_(today, nextDue);
  if (left === null) return none;
  var n = typeof remindDays === 'number' && isFinite(remindDays) && remindDays >= 1 ? remindDays : 14;
  return { left: left, level: left < 0 ? 'overdue' : left === 0 ? 'today' : left <= n ? 'soon' : 'ok' };
}

/**
 * 首頁提醒的判斷（4.6；純函式）。rows＝[{id, siteKey, store, cat, catName, name, nextDue}]（呼叫端已濾成 active 且有週期的）。
 * 同一家店、同一類、同一種狀況合成一則（首頁件數＝行數）：逾期＝error／overdue「N 台保養逾期（最久 X 天）」、今天到期＝warn／today、
 * N 天內到期＝info（最近一台 ≤7 天 when＝week，否則 when＝info）。到期日比「今天＋remindDays」還遠的不提醒。
 * badge＝error＋warn 的則數（info 不算）。回 {badge, items:[{level, when, text, sub, view, params}]}（error → warn → info，同級最早到期的在前）。
 */
function engEquipAlertItems_(rows, today, remindDays) {
  var groups = {}, order = [];
  (rows || []).forEach(function (r) {
    var info = engEquipDueInfo_('active', 1, r.nextDue, today, remindDays);
    if (info.level === 'none' || info.level === 'ok') return;
    var key = r.siteKey + '|' + r.cat + '|' + info.level;
    if (!groups[key]) { groups[key] = { level: info.level, siteKey: r.siteKey, store: r.store, cat: r.cat, catName: r.catName, list: [] }; order.push(key); }
    groups[key].list.push({ id: r.id, name: r.name, nextDue: r.nextDue, left: info.left });
  });
  var rank = { overdue: 0, today: 1, soon: 2 }, out = [];
  order.forEach(function (key, i) {
    var g = groups[key], n = g.list.length, head = g.store + '：' + g.catName + ' ' + n + ' 台';
    g.list.sort(function (a, b) { return a.nextDue < b.nextDue ? -1 : a.nextDue > b.nextDue ? 1 : (a.id < b.id ? -1 : 1); });
    var names = g.list.slice(0, 3).map(function (x) { return x.name; }).join('、') + (n > 3 ? ' 等 ' + n + ' 台' : '');
    var first = g.list[0], text, level, when;
    if (g.level === 'overdue') {
      text = head + '保養逾期（最久 ' + (-first.left) + ' 天）'; level = 'error'; when = 'overdue';
    } else if (g.level === 'today') {
      text = head + '今天到期'; level = 'warn'; when = 'today';
    } else {
      var far = 0;
      g.list.forEach(function (x) { if (x.left > far) far = x.left; });
      text = head + ' ' + far + ' 天內到期'; level = 'info'; when = first.left <= 7 ? 'week' : 'info';
    }
    out.push({ rank: rank[g.level], first: first.nextDue, i: i, it: { level: level, when: when, text: text, sub: names + '・下次保養 ' + engMD_(first.nextDue),
      view: 'stores', params: n === 1 ? { id: first.id } : { site: g.siteKey } } });
  });
  out.sort(function (a, b) { return (a.rank - b.rank) || (a.first < b.first ? -1 : a.first > b.first ? 1 : 0) || (a.i - b.i); });
  var items = out.map(function (x) { return x.it; });
  return { badge: items.filter(function (x) { return x.level === 'error' || x.level === 'warn'; }).length, items: items };
}

// ============================================================
// 查表、輸出組裝
// ============================================================

function engEquipBad_(msg, field) { return engFail_('bad_request', msg, field ? { field: field } : null); }
function engEquipTruthy_(v) { return v === true || v === '1' || v === 1; }
function engEquipFind_(st, id) { return typeof id === 'string' && id ? st.find('eng_equip', id) : null; }

/** ver 閘門：null＝通過；{replay:true}＝同一次請求重送；否則 conflict（附 current＝最新的整包） */
function engEquipVerGate_(c, row, p, currentFn) {
  var chk = engVerCheck_(row, p.ver, engStr_(p.req_id), c.actor);
  if (chk && chk.ok) return chk.replay ? { replay: true } : null;
  return engFail_('conflict', '剛被別人改過，已更新成最新的', { current: currentFn() });
}

/** 一次請求內：類別、提醒天數、檔案索引、廠商、店名只算一次。廠商與報修在別的功能（repair）的表，沒初始化就當沒有（不拋錯） */
function engEquipLookups_(c, st) {
  var L = { c: c, st: st, cats: engExtList_(st, 'equip_cats'), remind: engExtNum_(st, 'equip_remind_days'), files: null, vendors: null, siteNames: {} };
  L.catName = function (code) {
    var n = '';
    L.cats.forEach(function (x) { if (x.code === code) n = x.name; });
    return n || code;
  };
  L.catIdx = function (code) {
    var at = 99;
    L.cats.forEach(function (x, i) { if (x.code === code) at = i; });
    return at;
  };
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
  L.vendorOut = function (id) {
    if (!id) return null;
    if (!L.vendors) { L.vendors = {}; if (stfSheet_('eng_vendors')) st.vis('eng_vendors').forEach(function (v) { L.vendors[v.id] = v; }); }
    var v = L.vendors[id];
    return { id: id, name: v ? v.name : ENG_EQUIP_GONE_VENDOR };
  };
  L.siteName = function (site) { return Object.prototype.hasOwnProperty.call(L.siteNames, site) ? L.siteNames[site] : (L.siteNames[site] = engExtSiteName_(c, st, site)); };
  return L;
}

/** 列表上一列 */
function engEquipRow_(L, r) {
  var due = engEquipDueInfo_(r.state, r.cycle_months, r.next_due, L.c.today, L.remind);
  return {
    id: r.id, site: r.site, siteKey: engExtSiteKey_(L.st, r.site), store: L.siteName(r.site), cat: r.cat, catName: L.catName(r.cat),
    name: r.name, brandModel: r.brand_model, installedOn: r.installed_on, cycleMonths: r.cycle_months, nextDue: r.next_due, lastMaintOn: r.last_maint_on,
    left: due.left, dueLevel: due.level, vendor: L.vendorOut(r.vendor_id),
    state: r.state, stateName: ENG_EQUIP_STATE_NAMES[r.state] || r.state, photoN: Array.isArray(r.photos) ? r.photos.length : 0, ver: r.ver
  };
}

/** 完整一台（engEquipGet 的 equip） */
function engEquipObj_(L, r) {
  var o = engEquipRow_(L, r);
  o.vendorId = r.vendor_id; o.photos = L.filesOut(r.photos); o.note = r.note; o.retireReason = r.retire_reason; o.voidReason = r.void_reason;
  o.createdBy = L.c.nameOf(r.created_by); o.createdAt = r.created_at; o.updatedAt = r.updated_at;
  return o;
}

/** 這台設備的保養事件（沒被清的），新的在前：保養日大到小，同日依建立時間 */
function engEquipMaintsOf_(st, equipId) {
  var list = st.vis('eng_events').filter(function (e) { return e.type === 'maint' && e.parent_id === equipId; });
  list.sort(function (a, b) {
    return (a.on < b.on ? 1 : a.on > b.on ? -1 : 0) || (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0) || (a.id < b.id ? 1 : -1);
  });
  return list;
}

/** 這台設備「最早建立」的那筆保養紀錄（含已作廢；ms＝engEquipMaintsOf_ 的結果）。沒有保養＝null。作廢規則②退回它的 next_before（登任何保養之前的原始值） */
function engEquipFirstMaint_(ms) {
  var first = null;
  (ms || []).forEach(function (e) {
    if (!first || e.created_at < first.created_at || (e.created_at === first.created_at && e.id < first.id)) first = e;
  });
  return first;
}

function engEquipMaintOut_(L, e, latest) {
  return {
    id: e.id, on: e.on, vendor: L.vendorOut(e.vendor_id), text: e.text, files: L.filesOut(e.files), nextBefore: e.next_before, nextAfter: e.next_after,
    state: e.state, voidReason: e.void_reason, latest: !!latest, by: L.c.nameOf(e.created_by), at: e.created_at, ver: e.ver
  };
}

/** 連到這台設備的報修單（沒被清、沒作廢）。報修功能還沒初始化＝空陣列（不拋錯）。回 {list, n365}；n365＝近 365 天（含）報修的張數 */
function engEquipRepairsOf_(c, st, equipId) {
  if (!stfSheet_('eng_repairs')) return { list: [], n365: 0 };
  var mine = st.vis('eng_repairs').filter(function (r) { return r.equip_id === equipId && r.state !== 'void'; });
  mine.sort(function (a, b) { return (a.reported_on < b.reported_on ? 1 : a.reported_on > b.reported_on ? -1 : 0) || (a.id < b.id ? 1 : -1); });
  var n365 = 0;
  mine.forEach(function (r) { var d = engDays_(r.reported_on, c.today); if (d !== null && d >= 0 && d <= 365) n365++; });
  return {
    n365: n365,
    list: mine.slice(0, ENG_EQUIP_REPAIRS_LIMIT).map(function (r) {
      return { id: r.id, title: r.title, state: r.state, stateName: ENG_EQUIP_REPAIR_NAMES[r.state] || r.state, reportedOn: r.reported_on, closedOn: r.closed_on };
    })
  };
}

/** engEquipGet 的整包 data（寫入成功與 conflict 的 current 也用它） */
function engEquipBundle_(c, st, r) {
  var L = engEquipLookups_(c, st), ms = engEquipMaintsOf_(st, r.id), latestId = '';
  ms.forEach(function (e) { if (!latestId && e.state === 'active') latestId = e.id; });
  var rep = engEquipRepairsOf_(c, st, r.id);
  var prevEv = null, seenLatest = false, firstEv = engEquipFirstMaint_(ms);
  ms.forEach(function (e) { if (e.state !== 'active') return; if (seenLatest && !prevEv) prevEv = e; if (e.id === latestId) seenLatest = true; });
  return { id: r.id, ver: r.ver, equip: engEquipObj_(L, r), maints: ms.map(function (e) {
    var o = engEquipMaintOut_(L, e, e.id === latestId);
    if (o.latest) { var back = engMaintVoidPlan_(r, e, prevEv, firstEv); o.voidNextDue = back.nextDue; o.voidLastOn = back.lastMaintOn; }   // 作廢這一筆之後設備的下次保養日與最近一次保養日（畫面的二次確認用）
    return o;
  }), repairs: rep.list, repairN365: rep.n365 };
}
function engEquipOkWrite_(c, st, r, extra) {
  var data = engEquipBundle_(c, st, r);
  if (extra) Object.keys(extra).forEach(function (k) { data[k] = extra[k]; });
  return { ok: true, data: data };
}

// ============================================================
// 掛鉤：首頁提醒、報修連設備
// ============================================================

/** 首頁提醒掛鉤（EngExt.gs engExtAlerts 呼叫；c.feat、c.st 已設）。只看沒被清、使用中、有週期的設備；廠商或報修被清掉不影響 */
function engEquipAlerts_(c, st) {
  if (!stfSheet_('eng_equip')) return { badge: 0, items: [] };   // 功能沒初始化＝空的一塊，不拋錯讓首頁整包提醒壞掉
  var L = engEquipLookups_(c, st), rows = [];
  st.vis('eng_equip').forEach(function (r) {
    if (r.state !== 'active' || typeof r.cycle_months !== 'number' || !(r.cycle_months >= 1) || !engIsDate_(r.next_due)) return;
    rows.push({ id: r.id, siteKey: engExtSiteKey_(st, r.site), store: L.siteName(r.site), cat: r.cat, catName: L.catName(r.cat), name: r.name, nextDue: r.next_due });
  });
  return engEquipAlertItems_(rows, c.today, L.remind);
}

/**
 * 報修單連設備用（EngRepair.gs engRepairEquipGate_ 呼叫；底線函式，不進 Code.gs 白名單）：
 * 設備存在（沒被清）、使用中（停用／報廢、作廢的不能被新報修連結）、跟報修單同一家店（歸戶後相同：新店專案對應門市後算同店）→ true；否則 false。
 * 設備功能沒初始化（沒有 eng_equip 表）→ false。
 */
function engEquipCheck_(st, equipId, site) {
  if (typeof equipId !== 'string' || !equipId || !stfSheet_('eng_equip')) return false;
  var e = st.find('eng_equip', equipId);
  if (!e || e.state !== 'active') return false;
  // 試用期的測試設備不能被「已正式使用」的報修單連結：之後清設備測試資料，正式報修單的 equip_id 會指向不存在
  if (e.test === true && engExtLive_(st, 'repair')) return false;
  return engExtSiteKey_(st, e.site) === engExtSiteKey_(st, engStr_(site));
}

// ============================================================
// 讀取：engEquipList、engEquipGet
// ============================================================

function handleEngEquipList_(token, p) {
  var c = engExtEnter_(token, 'equip');
  if (!c.ok) return c;
  p = p || {};
  var st = c.st, dueF = engStr_(p.due), catF = engStr_(p.cat), inc = engEquipTruthy_(p.include_retired);
  if (dueF && ['overdue', 'soon', 'due'].indexOf(dueF) === -1) return engEquipBad_('篩選條件錯誤', 'due');
  var siteKey = engStr_(p.site) ? engExtSiteKey_(st, engStr_(p.site)) : '';
  var L = engEquipLookups_(c, st), all = [];
  st.vis('eng_equip').forEach(function (r) {
    if (r.state === 'void' || (r.state === 'retired' && !inc)) return;
    if (catF && r.cat !== catF) return;
    var row = engEquipRow_(L, r), lv = row.dueLevel;
    if (dueF === 'overdue' && lv !== 'overdue') return;
    if (dueF === 'soon' && lv !== 'today' && lv !== 'soon') return;
    if (dueF === 'due' && lv !== 'overdue' && lv !== 'today' && lv !== 'soon') return;
    all.push(row);
  });
  var data = {};
  if (!siteKey) {
    var by = {}, order = [];
    all.forEach(function (r) {
      var s = by[r.siteKey] || (order.push(r.siteKey), by[r.siteKey] = { siteKey: r.siteKey, store: r.store, n: 0, overdueN: 0, soonN: 0 });
      s.n++;
      if (r.dueLevel === 'overdue') s.overdueN++;
      else if (r.dueLevel === 'today' || r.dueLevel === 'soon') s.soonN++;
    });
    data.stores = order.map(function (k) { return by[k]; }).sort(function (a, b) {
      return (b.overdueN - a.overdueN) || (b.soonN - a.soonN) || (a.store < b.store ? -1 : a.store > b.store ? 1 : 0) || (a.siteKey < b.siteKey ? -1 : 1);
    });
  }
  var rows = siteKey ? all.filter(function (r) { return r.siteKey === siteKey; }) : all;
  var nd = function (r) { return r.nextDue || '9999-99-99'; };
  rows.sort(function (a, b) {
    if (dueF) return (nd(a) < nd(b) ? -1 : nd(a) > nd(b) ? 1 : 0) || (a.store < b.store ? -1 : a.store > b.store ? 1 : 0) || (a.id < b.id ? -1 : 1);
    return (a.store < b.store ? -1 : a.store > b.store ? 1 : 0) || (L.catIdx(a.cat) - L.catIdx(b.cat)) || (nd(a) < nd(b) ? -1 : nd(a) > nd(b) ? 1 : 0) ||
      (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) || (a.id < b.id ? -1 : 1);
  });
  data.rows = rows;
  return { ok: true, data: data };
}

function handleEngEquipGet_(token, p) {
  var c = engExtEnter_(token, 'equip');
  if (!c.ok) return c;
  var r = engEquipFind_(c.st, engStr_(p && p.id));
  if (!r) return engFail_('not_found', ENG_EQUIP_MSG_NOT_FOUND);
  return { ok: true, data: engEquipBundle_(c, c.st, r) };
}

// ============================================================
// 檔案：照片檢查（唯讀）與綁定（寫入）
// ============================================================

/** 照片清單先驗：去重、數量上限；keep＝這台設備原本就綁著的檔（不再檢查）；新的要本人上傳、uploaded、未綁、是照片。回 {ok, ids, items} */
function engEquipFilesCheck_(c, ids, keep, field) {
  if (ids === undefined || ids === null) ids = [];
  if (!Array.isArray(ids)) return engEquipBad_('檔案格式錯誤', field);
  var u = [], seen = {}, fresh = [], kept = {};
  (keep || []).forEach(function (x) { kept[x] = true; });
  ids.forEach(function (x) { x = engStr_(x); if (x && !seen[x]) { seen[x] = true; u.push(x); if (!kept[x]) fresh.push(x); } });
  if (u.length > ENG_EQUIP_PHOTOS_MAX) return engEquipBad_('最多 ' + ENG_EQUIP_PHOTOS_MAX + ' 張照片', field);
  var out = { ok: true, ids: u, items: [] };
  if (!fresh.length) return out;
  var chk = engFilesCheck_(fresh, c.actor, ['photo']);
  if (!chk || !chk.ok) return engFail_('file_invalid', (chk && chk.message) || '檔案不合法', { field: field });
  out.items = chk.items;
  return out;
}
function engEquipBind_(st, chk, boundType, boundId) {
  if (!chk.items.length) return null;
  var b = engFilesBind_(chk.items, boundType, boundId, '', '');
  st.invalidate('eng_files');
  if (!b || b.ok === false) return engFail_(b && ENG_FILE_ERRORS[b.error] ? b.error : 'file_invalid', (b && b.message) || '檔案綁定失敗');
  return null;
}

/**
 * 廠商：空＝沒挑；要是沒被清、沒停用的廠商。廠商功能（repair）沒初始化＝找不到。
 * 設備功能已正式使用、而這家廠商是試用期的測試資料 → 不准挑（vendor_off，field 同上）：之後清廠商測試資料，正式的設備與保養紀錄會指向不存在的廠商。
 * 兩邊都還在試用、或兩邊都正式 → 可以。
 */
function engEquipVendorGate_(st, vendorId, field) {
  if (vendorId === '') return null;
  var v = stfSheet_('eng_vendors') ? st.find('eng_vendors', vendorId) : null;
  if (!v) return engEquipBad_('找不到這家廠商', field);
  if (v.state !== 'active') return engFail_('vendor_off', '這家廠商已停用，請挑別家', { field: field });
  if (v.test === true && engExtLive_(st, 'equip')) return engFail_('vendor_off', '這家廠商還是試用期的測試資料，設備已經正式使用，請挑別家', { field: field });
  return null;
}

// ============================================================
// 寫入：engEquipSave（新增或改）
// ============================================================

function handleEngEquipSave_(token, p) {
  var c = engExtEnter_(token, 'equip');
  if (!c.ok) return c;
  p = p || {};
  var has = function (k) { return Object.prototype.hasOwnProperty.call(p, k) && p[k] !== undefined; };
  var id = engStr_(p.id);
  if (!engIdOk_('EQ', id)) return engEquipBad_('設備編號格式錯誤', 'id');
  var hasVer = p.ver !== undefined && p.ver !== null && p.ver !== '';
  var v = {};   // 這次有送的欄位（改既有時沒送的欄位保留原值）
  if (!hasVer || has('name')) {
    v.name = engStr_(p.name);
    if (!v.name || engTextLen_(v.name) > ENG_EQUIP_NAME_MAX) return engEquipBad_('品項要 1～' + ENG_EQUIP_NAME_MAX + ' 字', 'name');
  }
  if (!hasVer || has('cat')) {
    v.cat = engStr_(p.cat);
    if (!v.cat || engTextLen_(v.cat) > 20) return engEquipBad_('請選設備類別', 'cat');
  }
  if (has('brand_model')) {
    v.brand_model = engStr_(p.brand_model);
    if (engTextLen_(v.brand_model) > ENG_EQUIP_BRAND_MAX) return engEquipBad_('廠牌型號最多 ' + ENG_EQUIP_BRAND_MAX + ' 字', 'brand_model');
  }
  if (has('note')) {
    v.note = engStr_(p.note);
    if (engTextLen_(v.note) > ENG_EQUIP_NOTE_MAX) return engEquipBad_('備註最多 ' + ENG_EQUIP_NOTE_MAX + ' 字', 'note');
  }
  if (has('installed_on')) {
    v.installed_on = p.installed_on === null ? '' : engStr_(p.installed_on);
    if (v.installed_on !== '') {
      if (!engDateOk_(v.installed_on)) return engFail_('bad_date', '裝設日期格式錯誤', { field: 'installed_on' });
      if (v.installed_on > c.today) return engFail_('bad_date', '裝設日期不能晚於今天', { field: 'installed_on' });
    }
  }
  if (has('cycle_months')) {
    var cy = engEquipCycle_(p.cycle_months);
    if (!cy.ok) return cy;
    v.cycle_months = cy.months;
  }
  if (has('next_due')) {
    v.next_due = p.next_due === null ? '' : engStr_(p.next_due);
    if (v.next_due !== '' && !engDateOk_(v.next_due)) return engFail_('bad_date', '下次保養日期格式錯誤', { field: 'next_due' });
  }
  if (has('vendor_id')) v.vendor_id = p.vendor_id === null ? '' : engStr_(p.vendor_id);
  if (has('photos') && !Array.isArray(p.photos) && p.photos !== null) return engEquipBad_('檔案格式錯誤', 'photos');
  return engWithLock_(function () {
    var st = engStore_();
    var ex = st.findAny('eng_equip', id), r = null;
    if (ex && ex.purged !== '') return hasVer ? engFail_('not_found', ENG_EQUIP_MSG_NOT_FOUND) : engFail_('conflict', '這個編號已被使用，請重新整理後再送一次');
    if (ex && !hasVer) {
      if (ex.created_by === c.actor) return engEquipOkWrite_(c, st, ex, { dup: true });   // 新增的重送（斷線重按）
      var rp = engVerCheck_(ex, undefined, engStr_(p.req_id), c.actor);
      if (rp && rp.replay) return engEquipOkWrite_(c, st, ex, { dup: true });
      return engFail_('conflict', '這個編號已被使用，請重新整理後再送一次');
    }
    if (!ex && hasVer) return engFail_('not_found', ENG_EQUIP_MSG_NOT_FOUND);
    if (ex) {
      var g = engEquipVerGate_(c, ex, p, function () { return engEquipBundle_(c, st, ex); });
      if (g) return g.replay ? engEquipOkWrite_(c, st, ex, { dup: true }) : g;
      r = ex;
      if (r.state !== 'active') return engFail_('bad_state', r.state === 'retired' ? '這台設備已報廢，要先恢復使用才能修改' : '這台設備已作廢，不能修改');
    }
    // ---- 店 ----
    var site;
    if (!r) {
      var info = engExtSiteInfo_(c, st, p.site);
      if (!info) return engEquipBad_('請選一家店（或還沒對應門市的新店專案）', 'site');
      site = info.site;
    } else {
      site = r.site;
      if (has('site') && engExtSiteKey_(st, engStr_(p.site)) !== engExtSiteKey_(st, r.site)) {
        var info2 = engExtSiteInfo_(c, st, p.site);
        if (!info2) return engEquipBad_('請選一家店（或還沒對應門市的新店專案）', 'site');
        if (engEquipRepairsOf_(c, st, r.id).list.length) return engFail_('bad_state', '這台設備已經有報修紀錄，不能換店', { field: 'site' });
        site = info2.site;
      }
    }
    // ---- 類別、廠商 ----
    var cat = v.cat !== undefined ? v.cat : r.cat, catOk = false;
    engExtList_(st, 'equip_cats').forEach(function (x) { if (x.code === cat && (!x.off || (r && r.cat === cat))) catOk = true; });
    if (!catOk) return engEquipBad_('找不到這個設備類別，或它已停用', 'cat');
    var vendorId = v.vendor_id !== undefined ? v.vendor_id : (r ? r.vendor_id : '');
    if (!(r && vendorId === r.vendor_id)) { var vg = engEquipVendorGate_(st, vendorId, 'vendor_id'); if (vg) return vg; }
    // ---- 週期與下次保養日（合併後要一致）----
    var cycle = v.cycle_months !== undefined ? v.cycle_months : (r ? r.cycle_months : null);
    var nextDue = v.next_due !== undefined ? v.next_due : (r ? r.next_due : '');
    if (cycle !== null && nextDue === '') return engEquipBad_('有保養週期就要填下次保養日', 'next_due');
    // ---- 照片 ----
    var keep = r && Array.isArray(r.photos) ? r.photos : [];
    var chk = engEquipFilesCheck_(c, has('photos') ? (p.photos === null ? [] : p.photos) : keep, keep, 'photos');
    if (!chk.ok) return chk;
    // ---- 檢查都過了，開始寫 ----
    var be = engEquipBind_(st, chk, 'equip', id);
    if (be) return be;
    if (r) {
      ['name', 'brand_model', 'note', 'installed_on'].forEach(function (k) { if (v[k] !== undefined) r[k] = v[k]; });
      r.site = site; r.cat = cat; r.vendor_id = vendorId; r.cycle_months = cycle; r.next_due = nextDue; r.photos = chk.ids;
      engStampUpd_(c, r, p.req_id);
      st.save('eng_equip', r);
      engLog_(st, c, 'engEquipSave', '', id, '改設備資料');
    } else {
      r = { id: id, site: site, cat: cat, name: v.name, brand_model: v.brand_model || '', installed_on: v.installed_on || '', cycle_months: cycle, next_due: nextDue, last_maint_on: '',
        vendor_id: vendorId, photos: chk.ids, note: v.note || '', retire_reason: '', void_reason: '' };
      engExtStamp_(c, st, r, 'active', 'equip');
      st.add('eng_equip', r);
      engLog_(st, c, 'engEquipSave', '', id, '新增設備（' + chk.ids.length + ' 張照片）');
    }
    return engEquipOkWrite_(c, st, r);
  });
}

// ============================================================
// 寫入：engEquipRetire（停用／報廢，或恢復使用）
// ============================================================

function handleEngEquipRetire_(token, p) {
  var c = engExtEnter_(token, 'equip');
  if (!c.ok) return c;
  p = p || {};
  if (p.back !== undefined && p.back !== null && p.back !== true && p.back !== false) return engEquipBad_('要報廢還是恢復使用？', 'back');
  var back = p.back === true, reason = engStr_(p.reason);
  if (engTextLen_(reason) > ENG_REASON_MAX) return engEquipBad_('原因最多 ' + ENG_REASON_MAX + ' 字', 'reason');
  return engWithLock_(function () {
    var st = engStore_();
    var r = engEquipFind_(st, engStr_(p.id));
    if (!r) return engFail_('not_found', ENG_EQUIP_MSG_NOT_FOUND);
    var g = engEquipVerGate_(c, r, p, function () { return engEquipBundle_(c, st, r); });
    if (g) return g.replay ? engEquipOkWrite_(c, st, r, { dup: true }) : g;
    if (back) {
      if (r.state !== 'retired') return engFail_('bad_state', r.state === 'void' ? '這台設備已作廢，不能恢復使用' : '這台設備沒有報廢');
      r.state = 'active'; r.retire_reason = '';
    } else {
      if (r.state !== 'active') return engFail_('bad_state', r.state === 'retired' ? '這台設備已經報廢了' : '這台設備已作廢');
      if (!reason) return engFail_('reason_required', '要寫報廢原因', { field: 'reason' });
      r.state = 'retired'; r.retire_reason = reason;
    }
    engStampUpd_(c, r, p.req_id);
    st.save('eng_equip', r);
    engLog_(st, c, 'engEquipRetire', '', r.id, back ? '恢復使用設備' : '報廢設備（不再提醒）');
    return engEquipOkWrite_(c, st, r);
  });
}

// ============================================================
// 寫入：engMaintAdd（登錄一次保養，自動算下次保養日）
// ============================================================

function handleEngMaintAdd_(token, p) {
  var c = engExtEnter_(token, 'equip');
  if (!c.ok) return c;
  p = p || {};
  var id = engStr_(p.id);
  if (!engIdOk_('EN', id)) return engEquipBad_('保養紀錄編號格式錯誤', 'id');
  var equipId = engStr_(p.equip_id);
  if (!engIdOk_('EQ', equipId)) return engEquipBad_('設備編號格式錯誤', 'equip_id');
  var on = engStr_(p.on);
  if (!engDateOk_(on)) return engFail_('bad_date', '保養日期格式錯誤', { field: 'on' });
  if (on > c.today) return engFail_('bad_date', '保養日期不能晚於今天', { field: 'on' });
  var note = engStr_(p.note);
  if (engTextLen_(note) > ENG_EQUIP_NOTE_MAX) return engEquipBad_('保養內容最多 ' + ENG_EQUIP_NOTE_MAX + ' 字', 'note');
  var vendorId = engStr_(p.vendor_id);
  var ov = p.next_due === undefined || p.next_due === null ? '' : engStr_(p.next_due);
  if (ov !== '' && !engDateOk_(ov)) return engFail_('bad_date', '下次保養日期格式錯誤', { field: 'next_due' });
  if (p.photos !== undefined && p.photos !== null && !Array.isArray(p.photos)) return engEquipBad_('檔案格式錯誤', 'photos');
  return engWithLock_(function () {
    var st = engStore_();
    var r = engEquipFind_(st, equipId);
    if (!r) return engFail_('not_found', ENG_EQUIP_MSG_NOT_FOUND);
    var ex = st.findAny('eng_events', id);
    if (ex) {
      if (ex.purged === '' && ex.type === 'maint' && ex.parent_id === r.id && ex.created_by === c.actor) {
        return engEquipOkWrite_(c, st, r, { id: ex.id, ver: ex.ver, maint: engEquipMaintOut_(engEquipLookups_(c, st), ex, false), dup: true });
      }
      return engFail_('conflict', '這個編號已被使用，請重新整理後再送一次');
    }
    if (r.state !== 'active') return engFail_('bad_state', r.state === 'retired' ? '這台設備已報廢，不能再加保養' : '這台設備已作廢，不能再加保養');
    var vg = engEquipVendorGate_(st, vendorId, 'vendor_id');
    if (vg) return vg;
    var chk = engEquipFilesCheck_(c, p.photos, [], 'photos');
    if (!chk.ok) return chk;
    // ---- 算下次保養日（4.5）----
    var cy = engEquipCycle_(r.cycle_months), months = cy.ok ? cy.months : null;
    var plan = engMaintPlan_(r, months, on, ov);
    if (!plan.ok) return plan;
    var backdated = plan.backdated, before = r.next_due, after = plan.nextDue;
    // ---- 檢查都過了，開始寫 ----
    var be = engEquipBind_(st, chk, 'maint', id);
    if (be) return be;
    var ev = { id: id, type: 'maint', parent_id: r.id, on: on, from_state: '', to_state: '', vendor_id: vendorId, text: note, amount: null, files: chk.ids, ref_id: '',
      next_before: before, next_after: after, void_reason: '' };
    engExtStamp_(c, st, ev, 'active', 'equip');
    st.add('eng_events', ev);
    if (!backdated) {
      r.next_due = plan.nextDue; r.last_maint_on = plan.lastMaintOn;
      engStampUpd_(c, r, '');
      st.save('eng_equip', r);
    }
    engLog_(st, c, 'engMaintAdd', '', r.id, '登錄保養（' + chk.ids.length + ' 張照片' + (backdated ? '，補登較早的' : '') + '）');
    var L = engEquipLookups_(c, st);
    return engEquipOkWrite_(c, st, r, { id: id, ver: ev.ver, maint: engEquipMaintOut_(L, ev, !backdated) });
  });
}

// ============================================================
// 寫入：engMaintVoid（作廢最近一次保養，還原下次保養日）
// ============================================================

function handleEngMaintVoid_(token, p) {
  var c = engExtEnter_(token, 'equip');
  if (!c.ok) return c;
  p = p || {};
  var reason = engStr_(p.reason);
  if (engTextLen_(reason) > ENG_REASON_MAX) return engEquipBad_('原因最多 ' + ENG_REASON_MAX + ' 字', 'reason');
  return engWithLock_(function () {
    var st = engStore_();
    var e = typeof p.id === 'string' && p.id ? st.find('eng_events', p.id) : null;
    if (!e || e.type !== 'maint') return engFail_('not_found', '找不到這筆保養紀錄，或它已被清除');
    var r = engEquipFind_(st, e.parent_id);
    if (!r) return engFail_('not_found', ENG_EQUIP_MSG_NOT_FOUND);
    var maintOf = function () { var ms = engEquipMaintsOf_(st, r.id), lid = ''; ms.forEach(function (m) { if (!lid && m.state === 'active') lid = m.id; }); return engEquipMaintOut_(engEquipLookups_(c, st), e, e.id === lid); };
    var done = function (extra) { return engEquipOkWrite_(c, st, r, Object.assign({ id: e.id, ver: e.ver, maint: maintOf() }, extra || {})); };
    var g = engEquipVerGate_(c, e, p, function () { return Object.assign(engEquipBundle_(c, st, r), { id: e.id, ver: e.ver, maint: maintOf() }); });
    if (g) return g.replay ? done({ dup: true }) : g;
    if (e.state !== 'active') return engFail_('bad_state', '這筆保養紀錄已經作廢了');
    var ms = engEquipMaintsOf_(st, r.id), latest = null;
    ms.forEach(function (m) { if (!latest && m.state === 'active') latest = m; });
    if (!latest || latest.id !== e.id) return engFail_('bad_state', '只能作廢最近一次保養');
    if (!reason) return engFail_('reason_required', '要寫作廢原因', { field: 'reason' });
    var prev = null;
    ms.forEach(function (m) { if (!prev && m.state === 'active' && m.id !== e.id) prev = m; });
    e.state = 'void'; e.void_reason = reason;
    engStampUpd_(c, e, p.req_id);
    st.save('eng_events', e);
    var back = engMaintVoidPlan_(r, e, prev, engEquipFirstMaint_(ms)), changed = false;
    if (r.next_due !== back.nextDue) { r.next_due = back.nextDue; changed = true; }
    if (r.last_maint_on !== back.lastMaintOn) { r.last_maint_on = back.lastMaintOn; changed = true; }
    if (changed) { engStampUpd_(c, r, ''); st.save('eng_equip', r); }
    engLog_(st, c, 'engMaintVoid', '', r.id, '作廢最近一次保養');
    return done();
  });
}
