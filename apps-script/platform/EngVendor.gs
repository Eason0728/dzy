/**
 * EngVendor.gs — 工程部門第二批：廠商管理（規格 docs/eng/spec-batch2.md 3.2、5.2）。
 *
 * 廠商資料卡（名稱、聯絡人、電話、專長、備註、停用）＋歷次報價（可附檔，綁定類型 vendor_quote）＋自動統計（派工次數、平均完工天數；算法在 EngRepair.gs engRepairStats_）。
 * 6 支 action：engVendorList／Get（讀）、Save／Off／QuoteAdd／QuoteVoid（寫，engWithLock_ 自己上鎖）。
 * 全部第一步過 engExtEnter_(token,'repair')：營、財、沒權限＝forbidden；功能還沒開放的非管理者＝not_open。電話與報價金額只出現在這些回應裡（只有工與管進得來）。
 * 廠商不作廢，只停用（state active／off）：停用的不能再被選，舊報修單照樣顯示名稱與電話。報價事件存在 eng_events（type=vendor_quote，只增不改，作廢＝state void）。
 *
 * 約定：報價的「備註」沒有獨立欄位 → 存在 text 欄「標題＋換行＋備註」，輸出時拆開（title／note）。
 * ⚠ dzy 是公開 repo：註解與測試一律假資料。
 */

var ENG_VENDOR_NAME_MAX = 40;
var ENG_VENDOR_CONTACT_MAX = 20;
var ENG_VENDOR_NOTE_MAX = 500;
var ENG_VENDOR_SKILLS_MAX = 10;
var ENG_VENDOR_QUOTE_TITLE_MAX = 60;
var ENG_VENDOR_QUOTE_NOTE_MAX = 200;
var ENG_VENDOR_QUOTE_FILES_MAX = 5;
var ENG_VENDOR_AMOUNT_MAX = 99999999;
var ENG_VENDOR_RECENT_REPAIRS = 50;
var ENG_VENDOR_MSG_NOT_FOUND = '找不到這家廠商，或它已被清除';

function engVendorZero_() { return { dispatchN: 0, doneN: 0, avgDays: null, openN: 0, lastSentOn: '' }; }

/** 廠商的專長 → [{code,name}]（停用的專長照樣顯示名稱；清單裡找不到的代號就顯示代號） */
function engVendorSkillsOut_(st, codes) {
  var list = engExtList_(st, 'skills');
  return (Array.isArray(codes) ? codes : []).map(function (cd) {
    var name = cd;
    list.forEach(function (s) { if (s.code === cd) name = s.name; });
    return { code: cd, name: name };
  });
}

/** 一家廠商（列表一列；Get 再加 offReason） */
function engVendorOut_(st, v, stats) {
  var s = stats || engVendorZero_();
  return {
    id: v.id, name: v.name, contact: v.contact, phone: v.phone, skills: engVendorSkillsOut_(st, v.skills), state: v.state, note: v.note, ver: v.ver,
    stats: { dispatchN: s.dispatchN, doneN: s.doneN, avgDays: s.avgDays, openN: s.openN, lastSentOn: s.lastSentOn }
  };
}
function engVendorFull_(st, v, statsMap) {
  var o = engVendorOut_(st, v, statsMap[v.id]);
  o.offReason = v.off_reason;
  return o;
}
function engVendorStatsMap_(st) { return engRepairStats_(st.vis('eng_repairs'), st.vis('eng_events')); }

/** 報價一筆；text＝標題＋換行＋備註 */
function engVendorQuoteOut_(L, e) {
  var i = String(e.text).indexOf('\n');
  return { id: e.id, on: e.on, title: i === -1 ? e.text : e.text.slice(0, i), note: i === -1 ? '' : e.text.slice(i + 1), amount: e.amount, files: L.filesOut(e.files),
    repairId: e.ref_id, state: e.state, voidReason: e.void_reason, ver: e.ver };
}

function engVendorFind_(st, id) { return typeof id === 'string' && id ? st.find('eng_vendors', id) : null; }
function engVendorNameKey_(s) { return String(s).replace(/\s+/g, '').toLowerCase(); }

// ============================================================
// 讀取：engVendorList、engVendorGet
// ============================================================

function handleEngVendorList_(token, p) {
  var c = engExtEnter_(token, 'repair');
  if (!c.ok) return c;
  p = p || {};
  var st = c.st, includeOff = p.include_off === true || p.include_off === '1' || p.include_off === 1, skill = engStr_(p.skill);
  var stats = engVendorStatsMap_(st), rows = [];
  st.vis('eng_vendors').forEach(function (v) {
    if (!includeOff && v.state !== 'active') return;
    if (skill && v.skills.indexOf(skill) === -1) return;
    rows.push(v);
  });
  rows.sort(function (a, b) {
    var ao = a.state === 'active' ? 0 : 1, bo = b.state === 'active' ? 0 : 1;
    return (ao - bo) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) || (a.id < b.id ? -1 : 1);
  });
  return { ok: true, data: { rows: rows.map(function (v) { return engVendorOut_(st, v, stats[v.id]); }) } };
}

function engVendorBundle_(c, st, v) {
  var L = engRepairLookups_(c, st), stats = engVendorStatsMap_(st), steps = engRepairStepsByParent_(st.vis('eng_events'));
  var quotes = st.vis('eng_events').filter(function (e) { return e.type === 'vendor_quote' && e.parent_id === v.id && e.state === 'active'; });
  quotes.sort(function (a, b) { return (a.on < b.on ? 1 : a.on > b.on ? -1 : 0) || (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0); });
  var list = [];
  st.vis('eng_repairs').forEach(function (r) {
    if (r.state === 'void') return;
    var sentOn = '', hit = r.vendor_id === v.id;
    (steps[r.id] || []).forEach(function (e) { if (e.to_state === 'sent' && e.vendor_id === v.id) { hit = true; sentOn = e.on; } });
    if (!hit) return;
    if (!sentOn && r.vendor_id === v.id) sentOn = r.sent_on;
    list.push({ r: r, sentOn: sentOn });
  });
  list.sort(function (a, b) { return (a.sentOn < b.sentOn ? 1 : a.sentOn > b.sentOn ? -1 : 0) || (a.r.id < b.r.id ? 1 : -1); });
  var repairs = list.slice(0, ENG_VENDOR_RECENT_REPAIRS).map(function (x) {
    var r = x.r, days = r.vendor_id === v.id ? engRepairDays_(r, steps[r.id] || []) : null;
    return { id: r.id, store: L.siteName(r.site), title: r.title, state: r.state, sentOn: x.sentOn, checkOn: r.check_on, days: days };
  });
  return { id: v.id, ver: v.ver, vendor: engVendorFull_(st, v, stats), quotes: quotes.map(function (e) { return engVendorQuoteOut_(L, e); }), repairs: repairs };
}

function handleEngVendorGet_(token, p) {
  var c = engExtEnter_(token, 'repair');
  if (!c.ok) return c;
  var v = engVendorFind_(c.st, engStr_(p && p.id));
  if (!v) return engFail_('not_found', ENG_VENDOR_MSG_NOT_FOUND);
  return { ok: true, data: engVendorBundle_(c, c.st, v) };
}

/** 寫入成功的回傳：{id, ver, vendor}（vendor＝engVendorGet 的 vendor，含統計）；另帶 quotes／repairs 讓前端整包換掉 */
function engVendorOkWrite_(c, st, v, extra) {
  var data = engVendorBundle_(c, st, v);
  if (extra) Object.keys(extra).forEach(function (k) { data[k] = extra[k]; });
  return { ok: true, data: data };
}

// ============================================================
// 寫入：engVendorSave（新增或改）
// ============================================================

function handleEngVendorSave_(token, p) {
  var c = engExtEnter_(token, 'repair');
  if (!c.ok) return c;
  p = p || {};
  var id = engStr_(p.id);
  if (!engIdOk_('EW', id)) return engRepairBad_('廠商編號格式錯誤', 'id');
  var name = engStr_(p.name), contact = engStr_(p.contact), phone = engStr_(p.phone), note = engStr_(p.note);
  if (!name || engTextLen_(name) > ENG_VENDOR_NAME_MAX) return engRepairBad_('廠商名稱要 1～' + ENG_VENDOR_NAME_MAX + ' 字', 'name');
  if (engTextLen_(contact) > ENG_VENDOR_CONTACT_MAX) return engRepairBad_('聯絡人最多 ' + ENG_VENDOR_CONTACT_MAX + ' 字', 'contact');
  if (phone !== '' && (!engPhoneOk_(phone) || engTextLen_(phone) > 20)) return engRepairBad_('電話格式不對（數字、+、-、括號、空格，6～20 字）', 'phone');
  if (engTextLen_(note) > ENG_VENDOR_NOTE_MAX) return engRepairBad_('備註最多 ' + ENG_VENDOR_NOTE_MAX + ' 字', 'note');
  var skillsIn = p.skills === undefined || p.skills === null ? [] : p.skills;
  if (!Array.isArray(skillsIn)) return engRepairBad_('專長格式錯誤', 'skills');
  var skills = [], seen = {};
  for (var i = 0; i < skillsIn.length; i++) {
    var cd = engStr_(skillsIn[i]);
    if (!cd) return engRepairBad_('專長格式錯誤', 'skills');
    if (!seen[cd]) { seen[cd] = true; skills.push(cd); }
  }
  if (skills.length > ENG_VENDOR_SKILLS_MAX) return engRepairBad_('專長最多 ' + ENG_VENDOR_SKILLS_MAX + ' 個', 'skills');
  var hasVer = p.ver !== undefined && p.ver !== null && p.ver !== '';
  return engWithLock_(function () {
    var st = engStore_();
    var ex = st.findAny('eng_vendors', id), v = null;
    if (ex && ex.purged !== '') return engFail_('conflict', '這個編號已被使用，請重新整理後再送一次');
    if (ex && !hasVer) {
      if (ex.created_by === c.actor) return engVendorOkWrite_(c, st, ex, { dup: true });   // 新增的重送（斷線重按）
      var rp = engVerCheck_(ex, undefined, engStr_(p.req_id), c.actor);
      if (rp && rp.replay) return engVendorOkWrite_(c, st, ex, { dup: true });
      return engFail_('conflict', '這個編號已被使用，請重新整理後再送一次');
    }
    if (!ex && hasVer) return engFail_('not_found', ENG_VENDOR_MSG_NOT_FOUND);
    if (ex) {
      var g = engRepairVerGate_(c, ex, p, function () { return engVendorBundle_(c, st, ex); });
      if (g) return g.replay ? engVendorOkWrite_(c, st, ex, { dup: true }) : g;
      v = ex;
    }
    var key = engVendorNameKey_(name), dup = false;
    st.vis('eng_vendors').forEach(function (o) { if (o.id !== id && engVendorNameKey_(o.name) === key) dup = true; });
    if (dup) return engFail_('dup_name', '已經有同名的廠商', { field: 'name' });
    var allowed = {};
    engExtList_(st, 'skills').forEach(function (s) { if (!s.off) allowed[s.code] = true; });
    if (v) v.skills.forEach(function (cd) { allowed[cd] = true; });   // 原本就有的專長（即使後來被停用）照樣可以留著
    for (var j = 0; j < skills.length; j++) if (!allowed[skills[j]]) return engRepairBad_('找不到這個專長類別：' + skills[j], 'skills');
    if (v) {
      v.name = name; v.contact = contact; v.phone = phone; v.skills = skills; v.note = note;
      engStampUpd_(c, v, p.req_id);
      st.save('eng_vendors', v);
      engLog_(st, c, 'engVendorSave', '', id, '改廠商資料');
    } else {
      v = { id: id, name: name, contact: contact, phone: phone, skills: skills, note: note, off_reason: '' };
      engExtStamp_(c, st, v, 'active', 'repair');
      st.add('eng_vendors', v);
      engLog_(st, c, 'engVendorSave', '', id, '新增廠商');
    }
    return engVendorOkWrite_(c, st, v);
  });
}

// ============================================================
// 寫入：engVendorOff（停用／恢復使用）
// ============================================================

function handleEngVendorOff_(token, p) {
  var c = engExtEnter_(token, 'repair');
  if (!c.ok) return c;
  p = p || {};
  if (p.off !== true && p.off !== false) return engRepairBad_('要停用還是恢復使用？', 'off');
  var reason = engStr_(p.reason);
  if (engTextLen_(reason) > ENG_REASON_MAX) return engRepairBad_('原因最多 ' + ENG_REASON_MAX + ' 字', 'reason');
  return engWithLock_(function () {
    var st = engStore_();
    var v = engVendorFind_(st, engStr_(p.id));
    if (!v) return engFail_('not_found', ENG_VENDOR_MSG_NOT_FOUND);
    var g = engRepairVerGate_(c, v, p, function () { return engVendorBundle_(c, st, v); });
    if (g) return g.replay ? engVendorOkWrite_(c, st, v, { dup: true }) : g;
    if (p.off) {
      if (v.state !== 'active') return engFail_('bad_state', '這家廠商已經停用了');
      v.state = 'off'; v.off_reason = reason;
    } else {
      if (v.state !== 'off') return engFail_('bad_state', '這家廠商沒有停用');
      v.state = 'active'; v.off_reason = '';
    }
    engStampUpd_(c, v, p.req_id);
    st.save('eng_vendors', v);
    engLog_(st, c, 'engVendorOff', '', v.id, p.off ? '停用廠商' : '恢復使用廠商');
    return engVendorOkWrite_(c, st, v);
  });
}

// ============================================================
// 寫入：engVendorQuoteAdd、engVendorQuoteVoid（歷次報價）
// ============================================================

function handleEngVendorQuoteAdd_(token, p) {
  var c = engExtEnter_(token, 'repair');
  if (!c.ok) return c;
  p = p || {};
  var id = engStr_(p.id);
  if (!engIdOk_('EN', id)) return engRepairBad_('報價編號格式錯誤', 'id');
  var title = engStr_(p.title).replace(/\s*[\r\n]+\s*/g, ' '), note = engStr_(p.note), on = engStr_(p.on), refId = engStr_(p.ref_id);
  if (!title || engTextLen_(title) > ENG_VENDOR_QUOTE_TITLE_MAX) return engRepairBad_('報價標題要 1～' + ENG_VENDOR_QUOTE_TITLE_MAX + ' 字', 'title');
  if (engTextLen_(note) > ENG_VENDOR_QUOTE_NOTE_MAX) return engRepairBad_('備註最多 ' + ENG_VENDOR_QUOTE_NOTE_MAX + ' 字', 'note');
  if (!engDateOk_(on)) return engFail_('bad_date', '報價日期格式錯誤', { field: 'on' });
  if (on > c.today) return engFail_('bad_date', '報價日期不能晚於今天', { field: 'on' });
  var amount = null;
  if (p.amount !== undefined && p.amount !== null && p.amount !== '') {
    amount = engInt_(p.amount);
    if (amount === null || amount < 0 || amount > ENG_VENDOR_AMOUNT_MAX) return engFail_('amount_invalid', '金額要是 0～99,999,999 的整數（不要逗號）', { field: 'amount' });
  }
  return engWithLock_(function () {
    var st = engStore_();
    var v = engVendorFind_(st, engStr_(p.vendor_id));
    if (!v) return engFail_('not_found', ENG_VENDOR_MSG_NOT_FOUND);
    var ex = st.findAny('eng_events', id);
    if (ex) {
      if (ex.purged === '' && ex.type === 'vendor_quote' && ex.parent_id === v.id && ex.created_by === c.actor) return engVendorOkWrite_(c, st, v, { id: ex.id, ver: ex.ver, quote: engVendorQuoteOut_(engRepairLookups_(c, st), ex), dup: true });
      return engFail_('conflict', '這個編號已被使用，請重新整理後再送一次');
    }
    if (refId !== '' && !engRepairFind_(st, refId)) return engRepairBad_('找不到要連的報修單', 'ref_id');
    var chk = engRepairFilesCheck_(c, p.files, ['photo', 'doc'], ENG_VENDOR_QUOTE_FILES_MAX, 'files');
    if (!chk.ok) return chk;
    var be = engRepairBind_(st, chk, 'vendor_quote', id);
    if (be) return be;
    var row = { id: id, type: 'vendor_quote', parent_id: v.id, on: on, from_state: '', to_state: '', vendor_id: '', text: note ? title + '\n' + note : title, amount: amount,
      files: chk.ids, ref_id: refId, next_before: '', next_after: '', void_reason: '' };
    engExtStamp_(c, st, row, 'active', 'repair');
    st.add('eng_events', row);
    engLog_(st, c, 'engVendorQuoteAdd', '', v.id, '加報價');
    return engVendorOkWrite_(c, st, v, { id: id, ver: row.ver, quote: engVendorQuoteOut_(engRepairLookups_(c, st), row) });
  });
}

function handleEngVendorQuoteVoid_(token, p) {
  var c = engExtEnter_(token, 'repair');
  if (!c.ok) return c;
  p = p || {};
  return engWithLock_(function () {
    var st = engStore_();
    var e = typeof p.id === 'string' && p.id ? st.find('eng_events', p.id) : null;
    if (!e || e.type !== 'vendor_quote') return engFail_('not_found', '找不到這筆報價，或它已被清除');
    var v = engVendorFind_(st, e.parent_id);
    var quoteOf = function () { return engVendorQuoteOut_(engRepairLookups_(c, st), e); };
    var done = function (extra) {
      var d = v ? engVendorBundle_(c, st, v) : {};
      d.id = e.id; d.ver = e.ver; d.quote = quoteOf();
      if (extra) Object.keys(extra).forEach(function (k) { d[k] = extra[k]; });
      return { ok: true, data: d };
    };
    var g = engRepairVerGate_(c, e, p, function () { return { id: e.id, ver: e.ver, quote: quoteOf() }; });
    if (g) return g.replay ? done({ dup: true }) : g;
    if (e.state !== 'active') return engFail_('bad_state', '這筆報價已經作廢了');
    var reason = engStr_(p.reason);
    if (!reason) return engFail_('reason_required', '要寫作廢原因', { field: 'reason' });
    if (engTextLen_(reason) > ENG_REASON_MAX) return engRepairBad_('原因最多 ' + ENG_REASON_MAX + ' 字', 'reason');
    e.state = 'void'; e.void_reason = reason;
    engStampUpd_(c, e, p.req_id);
    st.save('eng_events', e);
    engLog_(st, c, 'engVendorQuoteVoid', '', e.parent_id, '作廢報價');
    return done();
  });
}
