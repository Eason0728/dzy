/**
 * EngRepair.gs — 工程部門第二批：報修派工（規格 docs/eng/spec-batch2.md 3.1、4.4、4.6、5.3）。
 *
 * 報修單五站：wait 待處理 → sent 已派廠商 → doing 廠商處理中 → check 完工待確認 → closed 結案；wait／sent／doing／check 可作廢；結案後只能補備註。
 * 8 支 action：engRepairList／Get（讀）、Create／Save／Step／Back／Note／Void（寫，engWithLock_ 自己上鎖）。
 * 全部第一步過 engExtEnter_(token,'repair')：營、財、沒權限＝forbidden；功能還沒開放的非管理者＝not_open；所有檢查都在第一個寫入之前。
 * 另提供 engRepairStats_（廠商派工次數、平均完工天數；純函式）、engRepairAlerts_（首頁提醒掛鉤，EngExt.gs 的 engExtAlerts 呼叫）。
 *
 * 約定（規格沒寫死、這裡定下來的地方）：
 * - 站點事件寫在 eng_events（type=repair_step，每跨一站一列）；一次跳多站時，中間的站記同一天、事件的 ref_id 填 'skip'（eng_events 沒有 skip 欄，不能加欄）。
 * - 換站時附的備註或照片另開一列 type=repair_note 的處理紀錄（綁定類型 repair_note）。
 * - 寫入成功回 {id, ver, repair, stations, timeline, vendor, docsLink}：repair 與其他三塊就是 engRepairGet 的樣子，前端直接整份換掉。
 * ⚠ dzy 是公開 repo：註解與測試一律假資料。
 */

var ENG_REPAIR_FLOW = ['wait', 'sent', 'doing', 'check', 'closed'];
var ENG_REPAIR_NAMES = { wait: '待處理', sent: '已派廠商', doing: '廠商處理中', check: '完工待確認', closed: '結案', 'void': '作廢' };
var ENG_REPAIR_DATE_COL = { sent: 'sent_on', doing: 'doing_on', check: 'check_on', closed: 'closed_on' };
var ENG_REPAIR_OPEN = ['wait', 'sent', 'doing', 'check'];
var ENG_REPAIR_TITLE_MAX = 60;
var ENG_REPAIR_DETAIL_MAX = 1000;
var ENG_REPAIR_REPORTER_MAX = 20;
var ENG_REPAIR_NOTE_MAX = 500;
var ENG_REPAIR_FILES_MAX = 12;
var ENG_REPAIR_VIDEO_MAX = 3;
var ENG_REPAIR_CLOSED_LIMIT = 200;
var ENG_REPAIR_ALL_LIMIT = 500;
var ENG_REPAIR_GONE_VENDOR = '（找不到這家廠商）';
var ENG_REPAIR_MSG_VOID = '這張報修單已作廢';
var ENG_REPAIR_MSG_CLOSED = '已結案，只能補備註';

// ============================================================
// 純函式：廠商統計（4.4）、提醒（4.6）
// ============================================================

/**
 * 一張已結案報修單的完工天數（日曆天）＝最後一次「待處理→已派廠商」（from=wait 且 to=sent，跳站寫的那筆也算）的 on，
 * 到最後一次 to=check 的 on。「處理中退回已派廠商」那筆 to 也是 sent，但不重算起點（from 不是 wait）。
 * 不是已結案、缺事件、日期不合法、或算出來小於 0（舊資料補登較早完工日）→ null（不進平均、不拋錯）。steps＝這張單的 repair_step 事件（依發生順序）
 */
function engRepairDays_(repair, steps) {
  if (!repair || repair.state !== 'closed') return null;
  var lastSent = null, lastCheck = null;
  (steps || []).forEach(function (e) {
    if (e.from_state === 'wait' && e.to_state === 'sent') lastSent = e;
    if (e.to_state === 'check') lastCheck = e;
  });
  if (!lastSent || !lastCheck) return null;
  var d = engDays_(lastSent.on, lastCheck.on);
  return (d === null || d < 0) ? null : d;
}

/** 事件依 parent_id 分組（只收沒作廢、沒被清的 repair_step），組內保持傳入順序（＝發生順序） */
function engRepairStepsByParent_(events) {
  var out = {};
  (events || []).forEach(function (e) {
    if (!e || e.type !== 'repair_step' || e.state === 'void' || engStr_(e.purged) !== '') return;
    (out[e.parent_id] = out[e.parent_id] || []).push(e);
  });
  return out;
}

/**
 * 廠商統計：回 {廠商編號: {dispatchN, doneN, avgDays, openN, lastSentOn}}（沒有任何紀錄的廠商不在裡面，呼叫端補零）。
 * 只看沒被清、沒作廢的報修單。派工次數＝曾經派給這家的報修單張數（同一張派兩次算 1；後來被退回換別家的也算）；
 * 完工天數只算給「結案時的廠商」；平均＝四捨五入到小數一位，沒有已結案的單＝null；未結案的不算，openN＝目前 sent／doing／check 且派給這家。
 */
function engRepairStats_(repairs, events) {
  var steps = engRepairStepsByParent_(events), out = {}, sums = {};
  var get = function (vid) { return out[vid] || (out[vid] = { dispatchN: 0, doneN: 0, avgDays: null, openN: 0, lastSentOn: '' }); };
  (repairs || []).forEach(function (r) {
    if (!r || r.state === 'void' || engStr_(r.purged) !== '') return;
    var ss = steps[r.id] || [], seen = {};
    ss.forEach(function (e) {
      if (e.to_state !== 'sent' || !e.vendor_id) return;
      var s = get(e.vendor_id);
      if (!seen[e.vendor_id]) { seen[e.vendor_id] = true; s.dispatchN++; }
      if (e.on > s.lastSentOn) s.lastSentOn = e.on;
    });
    if (r.vendor_id && (r.state === 'sent' || r.state === 'doing' || r.state === 'check')) get(r.vendor_id).openN++;
    if (r.state === 'closed' && r.vendor_id) {
      var d = engRepairDays_(r, ss);
      if (d !== null) { get(r.vendor_id).doneN++; sums[r.vendor_id] = (sums[r.vendor_id] || 0) + d; }
    }
  });
  Object.keys(out).forEach(function (vid) { out[vid].avgDays = out[vid].doneN ? engRound1_(sums[vid] / out[vid].doneN) : null; });
  return out;
}

/**
 * 首頁提醒的判斷（4.6；純函式）。rows＝[{id, store, title, state, urgent, reportedOn, sentOn, checkOn, vendorName}]（只看 wait／sent／doing／check）。
 * wait 每張一則（影響營業＝error，否則 warn），「第 N 天」＝max(1, 報修日到今天)；sent／doing 且派工日到今天 > slowDays 每張 warn；check 每張 warn「等你確認」。
 * badge＝error＋warn 的則數。回 {badge, items:[{level, when, text, sub, view, params}]}（error 在前，同級舊的在前）。
 */
function engRepairAlertItems_(rows, today, slowDays) {
  var list = [];
  (rows || []).forEach(function (r) {
    var head = r.store + '：' + r.title, it = null;
    if (r.state === 'wait') {
      var n = Math.max(1, engDays_(r.reportedOn, today) || 0), urgent = r.urgent === '1';
      it = { level: urgent ? 'error' : 'warn', when: 'today', text: head + ' 還沒派廠商（第 ' + n + ' 天）', sub: (urgent ? '影響營業・' : '') + engMD_(r.reportedOn) + ' 報修' };
    } else if (r.state === 'sent' || r.state === 'doing') {
      var d = engDays_(r.sentOn, today);
      if (d !== null && d > slowDays) it = { level: 'warn', when: 'today', text: head + ' 派給' + r.vendorName + ' ' + d + ' 天還沒修好', sub: ENG_REPAIR_NAMES[r.state] + '・' + engMD_(r.sentOn) + ' 派工' };
    } else if (r.state === 'check') {
      it = { level: 'warn', when: 'today', text: head + ' 完工了，等你確認', sub: (r.checkOn ? engMD_(r.checkOn) + ' ' : '') + '廠商回報完工' };
    }
    if (it) { it.view = 'tickets'; it.params = { id: r.id }; list.push({ it: it, k: r.reportedOn || '', i: list.length }); }
  });
  var rank = { error: 0, warn: 1 };
  list.sort(function (a, b) { return (rank[a.it.level] - rank[b.it.level]) || (a.k < b.k ? -1 : a.k > b.k ? 1 : 0) || (a.i - b.i); });
  var items = list.map(function (x) { return x.it; });
  return { badge: items.length, items: items };
}

/** 首頁提醒掛鉤（EngExt.gs engExtAlerts 呼叫；c.feat、c.st 已設）。廠商被清掉＝名字顯示「（找不到這家廠商）」，不拋錯 */
function engRepairAlerts_(c, st) {
  var rows = [];
  st.vis('eng_repairs').forEach(function (r) {
    if (ENG_REPAIR_OPEN.indexOf(r.state) === -1) return;
    var v = r.vendor_id ? st.find('eng_vendors', r.vendor_id) : null;
    rows.push({ id: r.id, store: engExtSiteName_(c, st, r.site), title: r.title, state: r.state, urgent: r.urgent, reportedOn: r.reported_on, sentOn: r.sent_on, checkOn: r.check_on,
      vendorName: r.vendor_id ? (v ? v.name : ENG_REPAIR_GONE_VENDOR) : '' });
  });
  return engRepairAlertItems_(rows, c.today, engExtNum_(st, 'repair_slow_days'));
}

// ============================================================
// 輸出組裝
// ============================================================

/** 查表小工具：一次請求內檔案索引、技能清單、事件分組只算一次。寫入後要重新 new（檔案綁定狀態會變） */
function engRepairLookups_(c, st) {
  var L = { c: c, st: st, skills: engExtList_(st, 'skills'), files: null, byParent: null, siteNames: {} };
  L.skillName = function (code) {
    var n = '';
    L.skills.forEach(function (s) { if (s.code === code) n = s.name; });
    return n || code;
  };
  L.file = function (id) {
    if (!L.files) { L.files = {}; engFilesRows_().forEach(function (f) { L.files[f.id] = f; }); }
    return L.files[id] || null;
  };
  L.filesOut = function (ids) {
    return (Array.isArray(ids) ? ids : []).map(function (id) {
      var f = L.file(id), kind = f ? f.kind : '', ext = f ? engStr_(f.ext).toLowerCase() : '';
      // type 值域：pdf（PDF 文件）／doc（其他文件，例：拍成 JPG、PNG 的報價單）／photo／video；前端把 pdf、doc 當文件、其他當照片
      return { id: id, kind: kind, type: kind === 'doc' ? (ext === 'pdf' ? 'pdf' : 'doc') : kind, bytes: f ? f.bytes : 0 };
    });
  };
  L.vendors = null;
  /** 廠商（含停用的；被清掉＝null）；整張表只掃一次 */
  L.vendor = function (id) {
    if (!id) return null;
    if (!L.vendors) { L.vendors = {}; st.vis('eng_vendors').forEach(function (v) { L.vendors[v.id] = v; }); }
    return L.vendors[id] || null;
  };
  L.vendorName = function (id) { var v = L.vendor(id); return id ? (v ? v.name : ENG_REPAIR_GONE_VENDOR) : ''; };
  L.siteName = function (site) { return Object.prototype.hasOwnProperty.call(L.siteNames, site) ? L.siteNames[site] : (L.siteNames[site] = engExtSiteName_(c, st, site)); };
  /** 這個父層（報修單）底下沒作廢的 repair_step／repair_note，依發生順序 */
  L.eventsOf = function (parentId) {
    if (!L.byParent) {
      L.byParent = {};
      st.vis('eng_events').forEach(function (e) { if (e.state !== 'void') (L.byParent[e.parent_id] = L.byParent[e.parent_id] || []).push(e); });
    }
    return L.byParent[parentId] || [];
  };
  return L;
}

function engRepairStateDate_(r) {
  if (r.state === 'wait') return r.reported_on;
  var col = ENG_REPAIR_DATE_COL[r.state];
  return col ? r[col] : '';
}

/** 列表上一列 */
function engRepairRow_(L, r) {
  var c = L.c, cur = engRepairStateDate_(r), isOpen = ENG_REPAIR_OPEN.indexOf(r.state) !== -1;
  var v = L.vendor(r.vendor_id);
  return {
    id: r.id, site: r.site, store: L.siteName(r.site), title: r.title, skill: r.skill, urgent: r.urgent,
    state: r.state, stateName: ENG_REPAIR_NAMES[r.state] || r.state,
    reportedOn: r.reported_on,
    ageDays: engDays_(r.reported_on, r.state === 'closed' && r.closed_on ? r.closed_on : c.today),
    stepOn: cur || '', stepDays: isOpen && cur ? engDays_(cur, c.today) : null,
    vendor: r.vendor_id ? { id: r.vendor_id, name: v ? v.name : ENG_REPAIR_GONE_VENDOR } : null,
    photoN: Array.isArray(r.photos) ? r.photos.length : 0, ver: r.ver
  };
}

/** 完整一張（engRepairGet 的 repair） */
function engRepairObj_(L, r) {
  var o = engRepairRow_(L, r), st = L.st, eq = null;
  if (r.equip_id) {
    var e = stfSheet_('eng_equip') ? st.find('eng_equip', r.equip_id) : null;
    eq = { id: r.equip_id, name: e ? e.name : '' };
  }
  o.detail = r.detail; o.reporter = r.reporter; o.skillName = r.skill ? L.skillName(r.skill) : '';
  o.vendorId = r.vendor_id; o.sentOn = r.sent_on; o.doingOn = r.doing_on; o.checkOn = r.check_on; o.closedOn = r.closed_on;
  o.photos = L.filesOut(r.photos); o.equip = eq; o.voidReason = r.void_reason;
  o.createdBy = L.c.nameOf(r.created_by); o.createdAt = r.created_at;
  return o;
}

function engRepairStations_(L, r) {
  var events = L.eventsOf(r.id);
  return ENG_REPAIR_FLOW.map(function (key) {
    var on = key === 'wait' ? r.reported_on : engStr_(r[ENG_REPAIR_DATE_COL[key]]), at = '', by = '';
    if (key === 'wait') { at = r.created_at; by = L.c.nameOf(r.created_by); }
    else if (on) {
      var hit = null;
      events.forEach(function (e) { if (e.type === 'repair_step' && e.to_state === key) hit = e; });
      if (hit) { at = hit.created_at; by = L.c.nameOf(hit.created_by); }
    }
    return { key: key, name: ENG_REPAIR_NAMES[key], on: on, at: at, by: by };
  });
}

/** 時間線：新的在上；換站、退回、作廢（repair_step）與處理紀錄（repair_note） */
function engRepairTimeline_(L, r) {
  var out = [];
  L.eventsOf(r.id).forEach(function (e) {
    if (e.type !== 'repair_step' && e.type !== 'repair_note') return;
    out.push({
      id: e.id, type: e.type, on: e.on, at: e.created_at, by: L.c.nameOf(e.created_by),
      from: e.from_state, to: e.to_state, fromName: ENG_REPAIR_NAMES[e.from_state] || '', toName: ENG_REPAIR_NAMES[e.to_state] || '',
      vendorId: e.vendor_id, vendor: e.vendor_id ? L.vendorName(e.vendor_id) : '',
      text: e.text, files: L.filesOut(e.files), skip: e.ref_id === 'skip'
    });
  });
  return out.reverse();
}

/** engRepairGet 的整包 data（寫入成功與 conflict 的 current 也用它） */
function engRepairBundle_(c, st, r) {
  var L = engRepairLookups_(c, st);
  var v = r.vendor_id ? st.find('eng_vendors', r.vendor_id) : null;
  return {
    id: r.id, ver: r.ver, repair: engRepairObj_(L, r), stations: engRepairStations_(L, r), timeline: engRepairTimeline_(L, r),
    vendor: v ? { id: v.id, name: v.name, contact: v.contact, phone: v.phone, state: v.state } : (r.vendor_id ? { id: r.vendor_id, name: ENG_REPAIR_GONE_VENDOR, contact: '', phone: '', state: 'gone' } : null),
    docsLink: { view: 'stores', params: { id: r.site } }
  };
}
function engRepairOkWrite_(c, st, r, extra) {
  var data = engRepairBundle_(c, st, r);
  if (extra) Object.keys(extra).forEach(function (k) { data[k] = extra[k]; });
  return { ok: true, data: data };
}

// ============================================================
// 共用小工具：驗證、檔案、ver 閘門
// ============================================================

function engRepairBad_(msg, field) { return engFail_('bad_request', msg, field ? { field: field } : null); }

/** ver 閘門（同 Eng.gs engVerGate_，但 conflict 附的 current 是整包報修單／廠商）。null＝通過；{replay:true}＝同一次請求重送；否則 conflict */
function engRepairVerGate_(c, row, p, currentFn) {
  var chk = engVerCheck_(row, p.ver, engStr_(p.req_id), c.actor);
  if (chk && chk.ok) return chk.replay ? { replay: true } : null;
  return engFail_('conflict', '剛被別人改過，已更新成最新的', { current: currentFn() });
}

/** 檔號清單先驗（唯讀）：去重、數量上限、本人上傳且未綁；回 {ok, ids, items, photoN, videoN} */
function engRepairFilesCheck_(c, ids, kinds, maxTotal, field) {
  if (ids === undefined || ids === null) ids = [];
  if (!Array.isArray(ids)) return engRepairBad_('檔案格式錯誤', field);
  var u = [], seen = {};
  ids.forEach(function (x) { x = engStr_(x); if (x && !seen[x]) { seen[x] = true; u.push(x); } });
  if (u.length > maxTotal) return engRepairBad_('最多 ' + maxTotal + ' 個檔案', field);
  var out = { ok: true, ids: u, items: [], photoN: 0, videoN: 0 };
  if (!u.length) return out;
  var chk = engFilesCheck_(u, c.actor, kinds);
  if (!chk || !chk.ok) return engFail_('file_invalid', (chk && chk.message) || '檔案不合法', { field: field });
  out.items = chk.items;
  chk.items.forEach(function (it) { if (it.o.kind === 'video') out.videoN++; else out.photoN++; });
  return out;
}
/** 綁檔（寫入）：沒有檔就略過；失敗回錯誤（整批不寫，EngFiles 保證） */
function engRepairBind_(st, chk, boundType, boundId) {
  if (!chk.items.length) return null;
  var b = engFilesBind_(chk.items, boundType, boundId, '', '');
  st.invalidate('eng_files');
  if (!b || b.ok === false) return engFail_(b && ENG_FILE_ERRORS[b.error] ? b.error : 'file_invalid', (b && b.message) || '檔案綁定失敗');
  return null;
}

function engRepairSkillOk_(st, code, current) {
  if (code === '') return true;
  var ok = false;
  engExtList_(st, 'skills').forEach(function (s) { if (s.code === code && (!s.off || code === current)) ok = true; });
  return ok;
}

/** 連到設備：第四批 EngEquip.gs 進來前（engEquipCheck_ 不存在）一律要空 */
function engRepairEquipGate_(st, equipId, site) {
  if (equipId === '') return null;
  if (typeof engEquipCheck_ !== 'function') return engRepairBad_('設備功能還沒開放，連到設備先留空', 'equip_id');
  if (!engEquipCheck_(st, equipId, site)) return engRepairBad_('找不到這台設備，或它不是這家店的', 'equip_id');
  return null;
}

/** 讀報修單；找不到（含被清）→ null */
function engRepairFind_(st, id) { return typeof id === 'string' && id ? st.find('eng_repairs', id) : null; }
var ENG_REPAIR_MSG_NOT_FOUND = '找不到這張報修單，或它已被清除';

/** 後端產生的事件編號（與現有事件編號不重複、含被清掉的） */
function engRepairEventIds_(st) {
  var taken = {};
  st.all('eng_events').forEach(function (e) { taken[e.id] = true; });
  return taken;
}
function engRepairNewEvent_(c, st, o) {
  var e = { id: o.id, type: o.type, parent_id: o.parent_id, on: o.on, from_state: o.from_state || '', to_state: o.to_state || '', vendor_id: o.vendor_id || '',
    text: o.text || '', amount: null, files: o.files || [], ref_id: o.ref_id || '', next_before: '', next_after: '', void_reason: '' };
  engExtStamp_(c, st, e, 'active', 'repair');
  st.add('eng_events', e);
  return e;
}

// ============================================================
// 讀取：engRepairList、engRepairGet
// ============================================================

function handleEngRepairList_(token, p) {
  var c = engExtEnter_(token, 'repair');
  if (!c.ok) return c;
  p = p || {};
  var st = c.st, filter = engStr_(p.filter) || 'open';
  if (['open', 'closed', 'void', 'all'].indexOf(filter) === -1) return engRepairBad_('篩選條件錯誤', 'filter');
  var siteKey = engStr_(p.site) ? engExtSiteKey_(st, engStr_(p.site)) : '', vendorId = engStr_(p.vendor_id), q = engStr_(p.q).toLowerCase();
  var L = engRepairLookups_(c, st), counts = { wait: 0, sent: 0, doing: 0, check: 0, closed: 0 }, picked = [];
  st.vis('eng_repairs').forEach(function (r) {
    if (counts[r.state] !== undefined) counts[r.state]++;
    var okState = filter === 'all' ? true : filter === 'open' ? ENG_REPAIR_OPEN.indexOf(r.state) !== -1 : r.state === filter;
    if (!okState) return;
    if (siteKey && engExtSiteKey_(st, r.site) !== siteKey) return;
    if (vendorId && r.vendor_id !== vendorId) return;
    if (q && L.siteName(r.site).toLowerCase().indexOf(q) === -1 && String(r.title).toLowerCase().indexOf(q) === -1) return;
    picked.push(r);
  });
  if (filter === 'open') {
    picked.sort(function (a, b) {
      return ((b.urgent === '1') - (a.urgent === '1')) || (a.reported_on < b.reported_on ? -1 : a.reported_on > b.reported_on ? 1 : 0) || (a.id < b.id ? -1 : 1);
    });
  } else {
    var key = filter === 'closed' ? function (r) { return r.closed_on || r.reported_on; } : function (r) { return r.reported_on; };
    picked.sort(function (a, b) { return (key(a) < key(b) ? 1 : key(a) > key(b) ? -1 : 0) || (a.id < b.id ? 1 : -1); });
    picked = picked.slice(0, filter === 'closed' ? ENG_REPAIR_CLOSED_LIMIT : ENG_REPAIR_ALL_LIMIT);
  }
  return { ok: true, data: { counts: counts, rows: picked.map(function (r) { return engRepairRow_(L, r); }) } };
}

function handleEngRepairGet_(token, p) {
  var c = engExtEnter_(token, 'repair');
  if (!c.ok) return c;
  var r = engRepairFind_(c.st, engStr_(p && p.id));
  if (!r) return engFail_('not_found', ENG_REPAIR_MSG_NOT_FOUND);
  return { ok: true, data: engRepairBundle_(c, c.st, r) };
}

// ============================================================
// 寫入：engRepairCreate
// ============================================================

/** 建單與存檔共用的欄位檢查。回 {ok:true, v:{…}} 或錯誤；has(k)＝這個欄位有送 */
function engRepairFieldsIn_(p, has, isNew, today) {
  var v = {};
  if (isNew || has('title')) {
    v.title = engStr_(p.title);
    if (!v.title || engTextLen_(v.title) > ENG_REPAIR_TITLE_MAX) return engRepairBad_('狀況要 1～' + ENG_REPAIR_TITLE_MAX + ' 字', 'title');
  }
  if (isNew || has('detail')) {
    v.detail = engStr_(p.detail);
    if (engTextLen_(v.detail) > ENG_REPAIR_DETAIL_MAX) return engRepairBad_('說明最多 ' + ENG_REPAIR_DETAIL_MAX + ' 字', 'detail');
  }
  if (isNew || has('skill')) {
    v.skill = engStr_(p.skill);
    if (engTextLen_(v.skill) > 20) return engRepairBad_('類別不合法', 'skill');
  }
  if (isNew || has('urgent')) v.urgent = (p.urgent === true || p.urgent === '1' || p.urgent === 1) ? '1' : '';
  if (isNew || has('reporter')) {
    v.reporter = engStr_(p.reporter);
    if (engTextLen_(v.reporter) > ENG_REPAIR_REPORTER_MAX) return engRepairBad_('報修人最多 ' + ENG_REPAIR_REPORTER_MAX + ' 字', 'reporter');
  }
  if (isNew || has('reported_on')) {
    v.reported_on = engStr_(p.reported_on);
    if (!engDateOk_(v.reported_on)) return engFail_('bad_date', '門市報修日期格式錯誤', { field: 'reported_on' });
    if (v.reported_on > today) return engFail_('bad_date', '門市報修日期不能晚於今天', { field: 'reported_on' });
  }
  if (isNew || has('equip_id')) {
    v.equip_id = engStr_(p.equip_id);
    if (v.equip_id !== '' && !engIdOk_('EQ', v.equip_id)) return engRepairBad_('設備編號格式錯誤', 'equip_id');
  }
  return { ok: true, v: v };
}

function handleEngRepairCreate_(token, p) {
  var c = engExtEnter_(token, 'repair');
  if (!c.ok) return c;
  p = p || {};
  var id = engStr_(p.id);
  if (!engIdOk_('ER', id)) return engRepairBad_('報修單編號格式錯誤', 'id');
  var f = engRepairFieldsIn_(p, function () { return true; }, true, c.today);
  if (!f.ok) return f;
  var v = f.v;
  return engWithLock_(function () {
    var st = engStore_();
    var ex = st.findAny('eng_repairs', id);
    if (ex) {
      if (ex.purged === '' && ex.created_by === c.actor) return engRepairOkWrite_(c, st, ex, { dup: true });
      return engFail_('conflict', '這個編號已被使用，請重新整理後再送一次');
    }
    var site = engExtSiteInfo_(c, st, p.site);
    if (!site) return engRepairBad_('請選一家店（或還沒對應門市的新店專案）', 'site');
    if (!engRepairSkillOk_(st, v.skill, '')) return engRepairBad_('找不到這個報修類別', 'skill');
    var eg = engRepairEquipGate_(st, v.equip_id, site.site);
    if (eg) return eg;
    var photos = Array.isArray(p.photos) ? p.photos : [];
    if (!photos.length) return engFail_('need_photo', '請至少附一張照片', { field: 'photos' });
    var chk = engRepairFilesCheck_(c, photos, ['photo', 'video'], ENG_REPAIR_FILES_MAX, 'photos');
    if (!chk.ok) return chk;
    if (chk.photoN < 1) return engFail_('need_photo', '請至少附一張照片（只有影片不行）', { field: 'photos' });
    if (chk.videoN > ENG_REPAIR_VIDEO_MAX) return engRepairBad_('影片最多 ' + ENG_REPAIR_VIDEO_MAX + ' 支', 'photos');
    var be = engRepairBind_(st, chk, 'repair', id);
    if (be) return be;
    var row = { id: id, site: site.site, title: v.title, detail: v.detail, skill: v.skill, urgent: v.urgent, reported_on: v.reported_on, reporter: v.reporter, equip_id: v.equip_id,
      vendor_id: '', photos: chk.ids, sent_on: '', doing_on: '', check_on: '', closed_on: '', void_reason: '' };
    engExtStamp_(c, st, row, 'wait', 'repair');
    st.add('eng_repairs', row);
    engLog_(st, c, 'engRepairCreate', '', id, '建報修單（' + (v.urgent === '1' ? '影響營業，' : '') + chk.ids.length + ' 個檔）');
    return engRepairOkWrite_(c, st, row);
  });
}

// ============================================================
// 寫入：engRepairSave（狀態不變，改欄位）
// ============================================================

function handleEngRepairSave_(token, p) {
  var c = engExtEnter_(token, 'repair');
  if (!c.ok) return c;
  p = p || {};
  var has = function (k) { return Object.prototype.hasOwnProperty.call(p, k) && p[k] !== undefined; };
  var f = engRepairFieldsIn_(p, has, false, c.today);
  if (!f.ok) return f;
  var v = f.v;
  return engWithLock_(function () {
    var st = engStore_();
    var r = engRepairFind_(st, engStr_(p.id));
    if (!r) return engFail_('not_found', ENG_REPAIR_MSG_NOT_FOUND);
    var g = engRepairVerGate_(c, r, p, function () { return engRepairBundle_(c, st, r); });
    if (g) return g.replay ? engRepairOkWrite_(c, st, r, { dup: true }) : g;
    if (ENG_REPAIR_OPEN.indexOf(r.state) === -1) return engFail_('bad_state', r.state === 'closed' ? ENG_REPAIR_MSG_CLOSED : ENG_REPAIR_MSG_VOID);
    var site = r.site;
    if (has('site') && engStr_(p.site) !== r.site) {
      if (r.state !== 'wait') return engFail_('bad_state', '已派廠商，不能改店，要先退回待處理', { field: 'site' });
      var info = engExtSiteInfo_(c, st, p.site);
      if (!info) return engRepairBad_('請選一家店（或還沒對應門市的新店專案）', 'site');
      site = info.site;
    }
    if (v.skill !== undefined && !engRepairSkillOk_(st, v.skill, r.skill)) return engRepairBad_('找不到這個報修類別', 'skill');
    var equipNow = v.equip_id !== undefined ? v.equip_id : r.equip_id;
    if ((v.equip_id !== undefined && v.equip_id !== r.equip_id) || (site !== r.site && equipNow !== '')) {   // 改了設備、或改了店而原本連著設備 → 要同一家店
      var eg = engRepairEquipGate_(st, equipNow, site);
      if (eg) return eg;
    }
    if (v.reported_on !== undefined) {
      var later = ['sent_on', 'doing_on', 'check_on', 'closed_on'].filter(function (k) { return r[k] && v.reported_on > r[k]; });
      if (later.length) return engFail_('bad_date', '門市報修日期不能晚於派工日', { field: 'reported_on' });
    }
    ['title', 'detail', 'skill', 'urgent', 'reporter', 'reported_on', 'equip_id'].forEach(function (k) { if (v[k] !== undefined) r[k] = v[k]; });
    r.site = site;
    engStampUpd_(c, r, p.req_id);
    st.save('eng_repairs', r);
    engLog_(st, c, 'engRepairSave', '', r.id, '改報修單');
    return engRepairOkWrite_(c, st, r);
  });
}

// ============================================================
// 寫入：engRepairStep（往後換站，可一次跳多站）
// ============================================================

function handleEngRepairStep_(token, p) {
  var c = engExtEnter_(token, 'repair');
  if (!c.ok) return c;
  p = p || {};
  var to = engStr_(p.to), toIdx = ENG_REPAIR_FLOW.indexOf(to);
  if (toIdx === -1) return engRepairBad_('要換到哪一站？', 'to');
  var note = engStr_(p.note);
  if (engTextLen_(note) > ENG_REPAIR_NOTE_MAX) return engRepairBad_('備註最多 ' + ENG_REPAIR_NOTE_MAX + ' 字', 'note');
  var onIn = p.on === undefined || p.on === null || p.on === '' ? '' : engStr_(p.on);
  return engWithLock_(function () {
    var st = engStore_();
    var r = engRepairFind_(st, engStr_(p.id));
    if (!r) return engFail_('not_found', ENG_REPAIR_MSG_NOT_FOUND);
    var g = engRepairVerGate_(c, r, p, function () { return engRepairBundle_(c, st, r); });
    if (g) return g.replay ? engRepairOkWrite_(c, st, r, { dup: true }) : g;
    if (ENG_REPAIR_OPEN.indexOf(r.state) === -1) return engFail_('bad_state', r.state === 'closed' ? ENG_REPAIR_MSG_CLOSED : ENG_REPAIR_MSG_VOID);
    var curIdx = ENG_REPAIR_FLOW.indexOf(r.state);
    if (toIdx <= curIdx) return engFail_('bad_state', '只能往後換站；要退回請用「退回上一站」', { field: 'to' });
    // 廠商：目前沒有廠商（待處理）→ 一定要一起給，且要是沒停用的廠商；已經有廠商的單不能順便換人
    var vendorId = engStr_(p.vendor_id);
    if (r.vendor_id === '') {
      if (vendorId === '') return engFail_('need_vendor', '請先選派工的廠商', { field: 'vendor_id' });
      var vd = st.find('eng_vendors', vendorId);
      if (!vd) return engRepairBad_('找不到這家廠商', 'vendor_id');
      if (vd.state !== 'active') return engFail_('vendor_off', '這家廠商已停用，請挑別家', { field: 'vendor_id' });
    } else {
      vendorId = r.vendor_id;
      if (engStr_(p.vendor_id) !== '' && engStr_(p.vendor_id) !== r.vendor_id) return engFail_('bad_state', '已派給廠商，要換廠商請先退回待處理', { field: 'vendor_id' });
    }
    var on = onIn || c.today, lo = engRepairStateDate_(r);
    if (!engDateOk_(on)) return engFail_('bad_date', '日期格式錯誤', { field: 'on' });
    if (on > c.today) return engFail_('bad_date', '日期不能晚於今天', { field: 'on' });
    // 下限＝目前這一站的日期、與這張單最後一筆換站／退回事件的日期，取較晚者（退回那筆固定記退回當天，之後補登不能比它早，時間線才不會倒序）
    var lastEv = '';
    st.vis('eng_events').forEach(function (e) {
      if (e.type === 'repair_step' && e.parent_id === r.id && e.state !== 'void' && engDateOk_(e.on) && e.on > lastEv) lastEv = e.on;
    });
    if (lastEv > (lo || '')) {
      if (on < lastEv) return engFail_('bad_date', '日期不能早於最近一次換站或退回的日期，最早可填 ' + engMD_(lastEv), { field: 'on' });
    } else if (lo && on < lo) {
      return engFail_('bad_date', '日期不能早於目前這一站的日期（' + engMD_(lo) + '），最早可填 ' + engMD_(lo), { field: 'on' });
    }
    var chk = engRepairFilesCheck_(c, p.photos, ['photo', 'video'], ENG_REPAIR_FILES_MAX, 'photos');
    if (!chk.ok) return chk;
    if (chk.videoN > ENG_REPAIR_VIDEO_MAX) return engRepairBad_('影片最多 ' + ENG_REPAIR_VIDEO_MAX + ' 支', 'photos');
    // ---- 檢查都過了，開始寫 ----
    var taken = engRepairEventIds_(st), noteId = '';
    var stepIds = [];
    for (var k = curIdx + 1; k <= toIdx; k++) stepIds.push(engNewId_('EN', taken));
    if (note || chk.items.length) {
      noteId = engNewId_('EN', taken);
      var be = engRepairBind_(st, chk, 'repair_note', noteId);
      if (be) return be;
    }
    for (var j = curIdx + 1; j <= toIdx; j++) {
      var key = ENG_REPAIR_FLOW[j];
      engRepairNewEvent_(c, st, { id: stepIds[j - curIdx - 1], type: 'repair_step', parent_id: r.id, on: on, from_state: ENG_REPAIR_FLOW[j - 1], to_state: key,
        vendor_id: key === 'sent' ? vendorId : '', ref_id: j < toIdx ? 'skip' : '' });
      r[ENG_REPAIR_DATE_COL[key]] = on;
    }
    if (noteId) engRepairNewEvent_(c, st, { id: noteId, type: 'repair_note', parent_id: r.id, on: on, text: note, files: chk.ids });
    r.vendor_id = vendorId;
    r.state = to;
    engStampUpd_(c, r, p.req_id);
    st.save('eng_repairs', r);
    engLog_(st, c, 'engRepairStep', '', r.id, ENG_REPAIR_NAMES[ENG_REPAIR_FLOW[curIdx]] + ' → ' + ENG_REPAIR_NAMES[to] + (toIdx - curIdx > 1 ? '（跳 ' + (toIdx - curIdx) + ' 站）' : ''));
    return engRepairOkWrite_(c, st, r);
  });
}

// ============================================================
// 寫入：engRepairBack（退回上一站，要寫原因）、engRepairVoid（作廢，要寫原因）
// ============================================================

function engRepairReasonIn_(p) {
  var reason = engStr_(p && p.reason);
  if (!reason) return engFail_('reason_required', '要寫原因', { field: 'reason' });
  if (engTextLen_(reason) > ENG_REASON_MAX) return engRepairBad_('原因最多 ' + ENG_REASON_MAX + ' 字', 'reason');
  return { ok: true, reason: reason };
}

function handleEngRepairBack_(token, p) {
  var c = engExtEnter_(token, 'repair');
  if (!c.ok) return c;
  p = p || {};
  return engWithLock_(function () {
    var st = engStore_();
    var r = engRepairFind_(st, engStr_(p.id));
    if (!r) return engFail_('not_found', ENG_REPAIR_MSG_NOT_FOUND);
    var g = engRepairVerGate_(c, r, p, function () { return engRepairBundle_(c, st, r); });
    if (g) return g.replay ? engRepairOkWrite_(c, st, r, { dup: true }) : g;
    if (['sent', 'doing', 'check'].indexOf(r.state) === -1) {
      return engFail_('bad_state', r.state === 'closed' ? ENG_REPAIR_MSG_CLOSED : r.state === 'void' ? ENG_REPAIR_MSG_VOID : '還沒派廠商，沒有上一站可以退回');
    }
    var rs = engRepairReasonIn_(p);
    if (!rs.ok) return rs;
    var idx = ENG_REPAIR_FLOW.indexOf(r.state), prev = ENG_REPAIR_FLOW[idx - 1];
    var taken = engRepairEventIds_(st);
    engRepairNewEvent_(c, st, { id: engNewId_('EN', taken), type: 'repair_step', parent_id: r.id, on: c.today, from_state: r.state, to_state: prev, text: rs.reason });
    r[ENG_REPAIR_DATE_COL[r.state]] = '';
    if (prev === 'wait') r.vendor_id = '';
    var from = r.state;
    r.state = prev;
    engStampUpd_(c, r, p.req_id);
    st.save('eng_repairs', r);
    engLog_(st, c, 'engRepairBack', '', r.id, '退回：' + ENG_REPAIR_NAMES[from] + ' → ' + ENG_REPAIR_NAMES[prev]);
    return engRepairOkWrite_(c, st, r);
  });
}

function handleEngRepairVoid_(token, p) {
  var c = engExtEnter_(token, 'repair');
  if (!c.ok) return c;
  p = p || {};
  return engWithLock_(function () {
    var st = engStore_();
    var r = engRepairFind_(st, engStr_(p.id));
    if (!r) return engFail_('not_found', ENG_REPAIR_MSG_NOT_FOUND);
    var g = engRepairVerGate_(c, r, p, function () { return engRepairBundle_(c, st, r); });
    if (g) return g.replay ? engRepairOkWrite_(c, st, r, { dup: true }) : g;
    if (ENG_REPAIR_OPEN.indexOf(r.state) === -1) return engFail_('bad_state', r.state === 'closed' ? '已結案不能作廢' : ENG_REPAIR_MSG_VOID);
    var rs = engRepairReasonIn_(p);
    if (!rs.ok) return rs;
    var taken = engRepairEventIds_(st);
    engRepairNewEvent_(c, st, { id: engNewId_('EN', taken), type: 'repair_step', parent_id: r.id, on: c.today, from_state: r.state, to_state: 'void', text: rs.reason });
    var from = r.state;
    r.state = 'void'; r.void_reason = rs.reason;
    engStampUpd_(c, r, p.req_id);
    st.save('eng_repairs', r);
    engLog_(st, c, 'engRepairVoid', '', r.id, '作廢報修單（原狀態：' + ENG_REPAIR_NAMES[from] + '）');
    return engRepairOkWrite_(c, st, r);
  });
}

// ============================================================
// 寫入：engRepairNote（補處理紀錄；結案後也可以；作廢的不行）
// ============================================================

function handleEngRepairNote_(token, p) {
  var c = engExtEnter_(token, 'repair');
  if (!c.ok) return c;
  p = p || {};
  var id = engStr_(p.id);
  if (!engIdOk_('EN', id)) return engRepairBad_('紀錄編號格式錯誤', 'id');
  var text = engStr_(p.text);
  if (engTextLen_(text) > ENG_REPAIR_NOTE_MAX) return engRepairBad_('內容最多 ' + ENG_REPAIR_NOTE_MAX + ' 字', 'text');
  return engWithLock_(function () {
    var st = engStore_();
    var r = engRepairFind_(st, engStr_(p.repair_id));
    if (!r) return engFail_('not_found', ENG_REPAIR_MSG_NOT_FOUND);
    var ex = st.findAny('eng_events', id);
    if (ex) {
      if (ex.purged === '' && ex.type === 'repair_note' && ex.parent_id === r.id && ex.created_by === c.actor) return engRepairOkWrite_(c, st, r, { dup: true });
      return engFail_('conflict', '這個編號已被使用，請重新整理後再送一次');
    }
    if (r.state === 'void') return engFail_('bad_state', ENG_REPAIR_MSG_VOID);
    var chk = engRepairFilesCheck_(c, p.photos, ['photo', 'video'], ENG_REPAIR_FILES_MAX, 'photos');
    if (!chk.ok) return chk;
    if (chk.videoN > ENG_REPAIR_VIDEO_MAX) return engRepairBad_('影片最多 ' + ENG_REPAIR_VIDEO_MAX + ' 支', 'photos');
    if (!text && !chk.ids.length) return engRepairBad_('請寫點內容，或附一張照片', 'text');
    var be = engRepairBind_(st, chk, 'repair_note', id);
    if (be) return be;
    engRepairNewEvent_(c, st, { id: id, type: 'repair_note', parent_id: r.id, on: c.today, text: text, files: chk.ids });
    engLog_(st, c, 'engRepairNote', '', r.id, '補處理紀錄（' + chk.ids.length + ' 個檔）');
    return engRepairOkWrite_(c, st, r);
  });
}
